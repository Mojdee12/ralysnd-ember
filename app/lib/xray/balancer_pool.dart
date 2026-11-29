/// Build 2159 (B7): Self-healing balancer pools — a pure
/// pool-health state machine plus a compiler that turns a
/// pool definition into the balancer + observatory fragment
/// in the shape this tree's config builder already emits.
///
/// NOT WIRED IN 2159: nothing in the connect path constructs
/// a [BalancerPool] yet (see the C6 wiring spec). The feature
/// defaults OFF; the existing build-2147 group balancer
/// (`buildBalancerTunnelConfig`, observatory + leastPing) is
/// untouched and remains the only live balancer until the
/// coordinator wires this module behind its own setting.
///
/// Shape note (recon, config_builder.dart:2485-2517): this
/// tree emits a plain `observatory` (subjectSelector
/// `['proxy-']`, probeURL generate_204, probeInterval `30s`)
/// and a `leastPing` balancer strategy — there is NO
/// `burstObservatory` and NO `round_robin` anywhere in the
/// tree. The compiler below matches the tree's real shape
/// verbatim rather than inventing a second dialect the
/// bundled core may not accept in this position.
library;

/// Build 2159 (B7): one node in a pool. [id] is the member
/// profile's id; [address] is its server address as stored
/// on the profile (`address:port` is composed by callers
/// that have both) — it is what the snapshot reports as the
/// problem address when the node is quarantined.
class PoolNode {
  const PoolNode({required this.id, required this.address});

  final String id;
  final String address;
}

/// Build 2159 (B7): a pool definition — the ordered member
/// profile ids that form the active pool, plus reserve ids
/// held back to replace a dead member. Reserves are NOT
/// part of the compiled balancer until promoted (see
/// [compileBalancerFragment]).
class BalancerPoolDefinition {
  const BalancerPoolDefinition({
    required this.memberIds,
    this.reserveIds = const [],
    this.tag = 'proxy-balancer',
  });

  final List<String> memberIds;
  final List<String> reserveIds;

  /// The balancer tag; the tree's existing balancer uses
  /// `proxy-balancer` (config_builder.dart:2511).
  final String tag;
}

/// Build 2159 (B7): lifecycle of one node inside the pool.
enum PoolNodeState {
  /// No recent failure; eligible for selection.
  live,

  /// Failed at least once and not yet cleared by a success
  /// or by the failure window expiring. Skipped by the next
  /// selection — this is the model of "a failed connection
  /// retries through another slot immediately": the failure
  /// marks the node suspect, and selection moves on.
  suspect,

  /// Failed [BalancerPool.failureThreshold] times inside
  /// [BalancerPool.failureWindow]; out of rotation until
  /// the quarantine expires or a probe succeeds.
  quarantined,
}

/// Build 2159 (B7): one recorded sticky-key re-home: the
/// key, the node it left, the node it moved to, when, and
/// why (currently always the source node's quarantine).
class StickyMove {
  const StickyMove({
    required this.key,
    required this.fromNodeId,
    required this.toNodeId,
    required this.atMs,
    required this.reason,
  });

  final String key;
  final String fromNodeId;
  final String toNodeId;
  final int atMs;
  final String reason;

  Map<String, dynamic> toJson() => {
    'key': key,
    'from': fromNodeId,
    'to': toNodeId,
    'atMs': atMs,
    'reason': reason,
  };
}

/// Build 2159 (B7): an immutable view of the pool at one
/// moment — everything a diagnostics surface or a rebuild
/// decision needs, nothing mutable.
class PoolSnapshot {
  const PoolSnapshot({
    required this.states,
    required this.activeMemberIds,
    required this.reserveIds,
    required this.promotedReserveIds,
    required this.quarantinedNodeIds,
    required this.problemAddresses,
    required this.stickyAssignments,
    required this.stickyMoves,
    required this.lastLatencyMs,
    required this.needsRebuild,
  });

  /// Node id → state, for every known node (members,
  /// reserves, promoted reserves).
  final Map<String, PoolNodeState> states;

  /// The members currently forming the pool, in definition
  /// order with promoted reserves appended in promotion
  /// order. Quarantined members stay listed here (they are
  /// still members) — [quarantinedNodeIds] says which are
  /// out of rotation.
  final List<String> activeMemberIds;

  /// Reserves not yet promoted.
  final List<String> reserveIds;

  /// Reserves promoted into the pool so far, in order.
  final List<String> promotedReserveIds;

  /// Nodes currently quarantined.
  final List<String> quarantinedNodeIds;

  /// The server addresses marked as the problem — one per
  /// quarantined node, in quarantine order. This is the
  /// "addresses marked as the problem" surface: when a pool
  /// degrades, these are the endpoints to blame first.
  final List<String> problemAddresses;

  /// Sticky key → node id it is currently homed on.
  final Map<String, String> stickyAssignments;

  /// Every sticky re-home so far, in order.
  final List<StickyMove> stickyMoves;

  /// Node id → last successful probe latency (ms); absent
  /// when the node has never probed successfully.
  final Map<String, int> lastLatencyMs;

  /// True when membership changed since the last compiled
  /// fragment the caller acknowledged (a quarantine with a
  /// reserve promotion, or a recovery) — i.e. the running
  /// core config no longer matches the pool and the
  /// coordinator should rebuild it at the next safe point.
  /// Purely advisory: this machine never rebuilds anything.
  final bool needsRebuild;
}

class _NodeHealth {
  _NodeHealth(this.node);

  final PoolNode node;
  PoolNodeState state = PoolNodeState.live;

  /// Failure timestamps (ms) inside the current window.
  final List<int> failureTimesMs = [];
  int quarantinedUntilMs = 0;
  int? lastLatencyMs;
}

/// Build 2159 (B7): the pool-health state machine.
///
/// Pure and clock-injected: every mutating call takes
/// `nowMs`, so behaviour is fully deterministic in tests
/// and the coordinator can feed it real probe outcomes
/// (delay tests / observatory results) without this module
/// owning a timer, a socket, or a core.
///
/// Behaviour:
/// - A failure marks the node [PoolNodeState.suspect]; the
///   NEXT [select] skips it (the immediate-retry model).
/// - [failureThreshold] failures inside [failureWindow]
///   quarantine the node for [quarantineDuration]; its
///   address joins the snapshot's problem addresses.
/// - On quarantine, the first unpromoted reserve is
///   promoted into the pool (when one exists) and every
///   sticky key homed on the dead node is re-homed to the
///   best remaining live node; each move is recorded.
/// - A success clears the node's failure history and
///   restores it to live — including out of quarantine
///   (a probe that succeeds is proof of life).
/// - Quarantine and suspect windows expire lazily: state
///   is re-evaluated on every call that carries a clock.
class BalancerPool {
  BalancerPool(
    this.definition, {
    required List<PoolNode> nodes,
    this.failureThreshold = 3,
    this.failureWindow = const Duration(seconds: 60),
    this.quarantineDuration = const Duration(minutes: 2),
  }) : _health = {for (final n in nodes) n.id: _NodeHealth(n)} {
    for (final id in [...definition.memberIds, ...definition.reserveIds]) {
      if (!_health.containsKey(id)) {
        throw ArgumentError('pool definition names unknown node: $id');
      }
    }
  }

  final BalancerPoolDefinition definition;

  /// Failures inside [failureWindow] that quarantine a node.
  final int failureThreshold;

  /// The sliding window failures are counted in.
  final Duration failureWindow;

  /// How long a quarantined node stays out of rotation
  /// (absent a successful probe, which revives it at once).
  final Duration quarantineDuration;

  final Map<String, _NodeHealth> _health;
  final List<String> _promotedReserveIds = [];
  final Map<String, String> _sticky = {};
  final List<StickyMove> _stickyMoves = [];
  bool _needsRebuild = false;

  _NodeHealth _of(String nodeId) {
    final h = _health[nodeId];
    if (h == null) throw ArgumentError('unknown pool node: $nodeId');
    return h;
  }

  bool _isActiveMember(String id) =>
      definition.memberIds.contains(id) || _promotedReserveIds.contains(id);

  /// Lazily expire quarantine / suspect state at [nowMs].
  void _refresh(_NodeHealth h, int nowMs) {
    if (h.state == PoolNodeState.quarantined &&
        nowMs >= h.quarantinedUntilMs) {
      // Recovery after the window: the node returns as
      // suspect (one success fully clears it) with a clean
      // failure history, and membership changed — a config
      // compiled while it was out should be rebuilt.
      h.state = PoolNodeState.suspect;
      h.failureTimesMs.clear();
      _needsRebuild = true;
      // Probation is observable for this observation: the
      // suspect → live promotion below applies from the
      // NEXT refresh, not this one.
      return;
    }
    if (h.state == PoolNodeState.suspect) {
      h.failureTimesMs.removeWhere(
        (t) => nowMs - t >= failureWindow.inMilliseconds,
      );
      if (h.failureTimesMs.isEmpty) h.state = PoolNodeState.live;
    }
  }

  void _refreshAll(int nowMs) {
    for (final h in _health.values) {
      _refresh(h, nowMs);
    }
  }

  /// Build 2159 (B7): record one probe outcome for [nodeId].
  /// [latencyMs] is recorded on success only. Unknown ids
  /// throw — a probe for a node outside the pool is a
  /// caller bug, never data to swallow.
  void recordProbe(
    String nodeId, {
    required bool success,
    int? latencyMs,
    required int nowMs,
  }) {
    final h = _of(nodeId);
    _refresh(h, nowMs);
    if (success) {
      h.state = PoolNodeState.live;
      h.failureTimesMs.clear();
      h.quarantinedUntilMs = 0;
      if (latencyMs != null) h.lastLatencyMs = latencyMs;
      return;
    }
    h.failureTimesMs.removeWhere(
      (t) => nowMs - t >= failureWindow.inMilliseconds,
    );
    h.failureTimesMs.add(nowMs);
    if (h.state == PoolNodeState.quarantined) return;
    if (h.failureTimesMs.length >= failureThreshold) {
      _quarantine(h, nowMs);
    } else {
      h.state = PoolNodeState.suspect;
    }
  }

  void _quarantine(_NodeHealth h, int nowMs) {
    h.state = PoolNodeState.quarantined;
    h.quarantinedUntilMs = nowMs + quarantineDuration.inMilliseconds;
    _needsRebuild = true;
    // A reserve of live nodes replaces a dead pool member:
    // promote the first reserve that is not itself dead.
    if (_isActiveMember(h.node.id)) {
      for (final reserveId in definition.reserveIds) {
        if (_promotedReserveIds.contains(reserveId)) continue;
        final r = _of(reserveId);
        _refresh(r, nowMs);
        if (r.state == PoolNodeState.quarantined) continue;
        _promotedReserveIds.add(reserveId);
        break;
      }
    }
    // Sticky keys homed on the dead node are re-homed to
    // the best remaining live node, and every move is
    // recorded — affinity is a hint, never a death pact.
    final stranded = [
      for (final e in _sticky.entries)
        if (e.value == h.node.id) e.key,
    ];
    if (stranded.isEmpty) return;
    final target = _bestLiveNode(nowMs, exclude: h.node.id);
    for (final key in stranded) {
      if (target == null) {
        // No live node at all: the key stays recorded
        // against the dead node (selection will fail
        // honestly) — a move to nowhere is not recorded
        // as a move.
        continue;
      }
      _sticky[key] = target;
      _stickyMoves.add(
        StickyMove(
          key: key,
          fromNodeId: h.node.id,
          toNodeId: target,
          atMs: nowMs,
          reason: 'node quarantined',
        ),
      );
    }
  }

  /// The live active member with the lowest last-known
  /// latency (unprobed nodes sort after probed ones, in
  /// pool order); null when no active member is live.
  String? _bestLiveNode(int nowMs, {String? exclude}) {
    String? best;
    var bestLatency = 1 << 62;
    for (final id in _activeMemberIds()) {
      if (id == exclude) continue;
      final h = _of(id);
      _refresh(h, nowMs);
      if (h.state != PoolNodeState.live) continue;
      final lat = h.lastLatencyMs ?? (1 << 61);
      if (lat < bestLatency) {
        bestLatency = lat;
        best = id;
      }
    }
    return best;
  }

  List<String> _activeMemberIds() => [
    ...definition.memberIds,
    ..._promotedReserveIds,
  ];

  /// Build 2159 (B7): pin [key] (a destination, a domain —
  /// the affinity key is the caller's) to [nodeId]. The
  /// assignment holds until the node is quarantined, at
  /// which point the key is re-homed (see [recordProbe]).
  void assignSticky(String key, String nodeId) {
    _of(nodeId);
    _sticky[key] = nodeId;
  }

  /// Build 2159 (B7): pick the node the next connection
  /// should use. With [stickyKey], a live homed node wins;
  /// a key with no (or a dead) home is homed on the pick
  /// and the assignment sticks. Suspect and quarantined
  /// nodes are skipped — after a failure, the next
  /// selection lands on another slot. Returns null when no
  /// active member is live.
  String? select({String? stickyKey, required int nowMs}) {
    _refreshAll(nowMs);
    if (stickyKey != null) {
      final homed = _sticky[stickyKey];
      if (homed != null) {
        final h = _of(homed);
        if (h.state == PoolNodeState.live && _isActiveMember(homed)) {
          return homed;
        }
      }
    }
    final pick = _bestLiveNode(nowMs);
    if (pick != null && stickyKey != null) _sticky[stickyKey] = pick;
    return pick;
  }

  /// Build 2159 (B7): the current snapshot. [nowMs] drives
  /// lazy expiry, so a snapshot is always as-of its clock.
  PoolSnapshot snapshot({required int nowMs}) {
    _refreshAll(nowMs);
    final quarantined = [
      for (final id in _health.keys)
        if (_health[id]!.state == PoolNodeState.quarantined) id,
    ];
    return PoolSnapshot(
      states: {for (final e in _health.entries) e.key: e.value.state},
      activeMemberIds: _activeMemberIds(),
      reserveIds: [
        for (final id in definition.reserveIds)
          if (!_promotedReserveIds.contains(id)) id,
      ],
      promotedReserveIds: List.of(_promotedReserveIds),
      quarantinedNodeIds: quarantined,
      problemAddresses: [for (final id in quarantined) _of(id).node.address],
      stickyAssignments: Map.of(_sticky),
      stickyMoves: List.of(_stickyMoves),
      lastLatencyMs: {
        for (final e in _health.entries)
          if (e.value.lastLatencyMs != null) e.key: e.value.lastLatencyMs!,
      },
      needsRebuild: _needsRebuild,
    );
  }

  /// Build 2159 (B7): the caller has rebuilt the core
  /// config from a fresh fragment; clear the advisory flag.
  void acknowledgeRebuild() => _needsRebuild = false;
}

/// Build 2159 (B7): compile [definition] into the balancer
/// fragment in the exact shape `buildBalancerTunnelConfig`
/// emits (config_builder.dart:2485-2517):
///
/// - `observatory`: subjectSelector `['proxy-']`, the
///   generate_204 probe URL, a `30s` probe interval;
/// - outbounds: the members' already-built outbound maps
///   (from `buildOutbound`, supplied by the caller so this
///   compiler stays pure), re-tagged `proxy-0`, `proxy-1`, …
///   in pool order, followed by the tree's direct + block
///   tail outbounds — supplied by the caller as [tailOutbounds]
///   or defaulted to the same shapes the builder emits;
/// - `routing.balancers`: one balancer, tag from the
///   definition, selector `['proxy-']`, strategy `leastPing`;
/// - `routing.rules`: the catch-all balancer rule the
///   builder appends.
///
/// When [snapshot] is given, quarantined members are left
/// out and promoted reserves take pool slots — the fragment
/// then describes the pool as it is NOW, not as defined.
/// Unpromoted reserves are never emitted: the `proxy-`
/// selector would claim them, and a reserve the state
/// machine has not promoted must not silently join.
///
/// Throws [StateError] when fewer than two servable
/// outbounds remain — the same guard the builder's balancer
/// carries (config_builder.dart:2440-2442).
Map<String, dynamic> compileBalancerFragment(
  BalancerPoolDefinition definition, {
  required Map<String, Map<String, dynamic>> outboundsByProfileId,
  PoolSnapshot? snapshot,
  List<Map<String, dynamic>>? tailOutbounds,
}) {
  final memberIds = snapshot?.activeMemberIds ?? definition.memberIds;
  final quarantined = snapshot?.quarantinedNodeIds.toSet() ?? const <String>{};
  final outbounds = <Map<String, dynamic>>[];
  for (final id in memberIds) {
    if (quarantined.contains(id)) continue;
    final built = outboundsByProfileId[id];
    if (built == null) continue; // Not core-servable: skipped, as the builder skips null outbounds.
    outbounds.add({...built, 'tag': 'proxy-${outbounds.length}'});
  }
  if (outbounds.length < 2) {
    throw StateError('balancer needs at least two servable members');
  }
  return {
    'observatory': {
      'subjectSelector': ['proxy-'],
      'probeURL': 'https://www.google.com/generate_204',
      'probeInterval': '30s',
    },
    'outbounds': [
      ...outbounds,
      ...tailOutbounds ??
          [
            {
              'tag': 'direct',
              'protocol': 'freedom',
              'streamSettings': {
                'network': 'tcp',
                'sockopt': {
                  'domainStrategy': 'UseIP',
                  'happyEyeballs': {
                    'maxConcurrentTry': 4,
                    'tryDelayMs': 250,
                    'interleave': 2,
                  },
                },
              },
            },
            {
              'tag': 'block',
              'protocol': 'blackhole',
              'settings': {
                'response': {'type': 'http'},
              },
            },
          ],
    ],
    'routing': {
      'balancers': [
        {
          'tag': definition.tag,
          'selector': ['proxy-'],
          'strategy': {'type': 'leastPing'},
        },
      ],
      'rules': [
        {'type': 'field', 'network': 'tcp,udp', 'balancerTag': definition.tag},
      ],
    },
  };
}
