/// Build 2159 (B2): WARP per-network learning + deep-search policy.
///
/// WHAT THE WARP PATH ACTUALLY VARIES (recon, build 2159) — the
/// record below stores only parameters that really reach a core:
///
///  - Aether engines (lib/aether/aether_platform.dart,
///    AetherOptions): `protocol` (masque|wg|gool|mim — the tunnel
///    flavour), `transport` (auto|h3|h2 — the MASQUE carrier),
///    `noize` (the noise/obfuscation profile; '' = engine default,
///    "firewall for MASQUE, balanced else"), `scan`
///    (turbo|balanced|thorough|stealth|ironclad), `ip`
///    (v4|v6|both), `fragment`, `ech`, `keepalive`, `peer`.
///  - EmberWarp core (WarpProfile, lib/xray/xray_models.dart;
///    argv in lib/xray/warp_args.dart): `protocol`
///    (masque|wg|gool|mim), `transport` (h2|h3), `scan`
///    (balanced|performance|random), `ipVersion` (v4|v6|dual),
///    `obfuscation` (auto|off|quic|http — its noise mode),
///    `masqueSni`, `fragment`, `ech`, `peer`.
///
/// [WarpAttemptParams] is the union that matters for learning:
/// noise mode + tunnel flavour (protocol × carrier transport) +
/// scan + IP family + obfuscation. SNI/DNS/exit-loc are user
/// choices, not search variables, so they are NOT learned.
///
/// NETWORK KEY: the tree's own identity — `NetworkIdentity.key`
/// (lib/net/network_info.dart): `wifi:<ssid>` when Android hands
/// out the SSID, else coarse `wifi` / `mobile:<operator>` /
/// `mobile` / transport. There is NO BSSID anywhere in-tree and
/// no finer fingerprint; records keyed `wifi` therefore lump all
/// SSID-less Wi-Fi together. That is the honest best available
/// (same doctrine as the existing per-network winner memories:
/// PsiphonSettings.lastMethodByNetwork, XraySettings
/// .lastProfileByNetwork).
library;

import 'dart:convert';

/// Build 2159 (B2): one concrete WARP attempt shape — the values
/// a connect actually varied. All strings are the cores' own
/// vocabularies (see the library doc); '' means "core default".
class WarpAttemptParams {
  /// Noise mode: AetherOptions.noize, or WarpProfile.obfuscation
  /// on the EmberWarp path. '' = the core's default.
  final String noiseMode;

  /// Tunnel flavour, part 1: masque | wg | gool | mim.
  final String protocol;

  /// Tunnel flavour, part 2: the carrier — auto | h3 | h2
  /// (Aether) / h2 | h3 (EmberWarp).
  final String transport;

  /// Gateway scan strategy (either core's vocabulary).
  final String scan;

  /// v4 | v6 | both | dual (either core's vocabulary).
  final String ipVersion;

  const WarpAttemptParams({
    this.noiseMode = '',
    required this.protocol,
    this.transport = '',
    this.scan = '',
    this.ipVersion = '',
  });

  /// Stable identity of this shape inside a record.
  String get key => [noiseMode, protocol, transport, scan, ipVersion].join('|');

  Map<String, dynamic> toJson() => {
        'noiseMode': noiseMode,
        'protocol': protocol,
        'transport': transport,
        'scan': scan,
        'ipVersion': ipVersion,
      };

  factory WarpAttemptParams.fromJson(Map<String, dynamic> j) =>
      WarpAttemptParams(
        noiseMode: j['noiseMode'] is String ? j['noiseMode'] as String : '',
        protocol: j['protocol'] is String ? j['protocol'] as String : '',
        transport: j['transport'] is String ? j['transport'] as String : '',
        scan: j['scan'] is String ? j['scan'] as String : '',
        ipVersion: j['ipVersion'] is String ? j['ipVersion'] as String : '',
      );

  @override
  bool operator ==(Object other) =>
      other is WarpAttemptParams && other.key == key;
  @override
  int get hashCode => key.hashCode;
  @override
  String toString() => 'WarpAttemptParams($key)';
}

/// Build 2159 (B2): accumulated outcomes for one params shape on
/// one network.
class WarpParamStats {
  final WarpAttemptParams params;
  int successes;
  int failures;
  int lastWinMs; // epoch ms of the most recent success; 0 = never
  int lastAttemptMs;
  WarpParamStats({
    required this.params,
    this.successes = 0,
    this.failures = 0,
    this.lastWinMs = 0,
    this.lastAttemptMs = 0,
  });

  int get attempts => successes + failures;
  double get successRate => attempts == 0 ? 0 : successes / attempts;

  Map<String, dynamic> toJson() => {
        'params': params.toJson(),
        'successes': successes,
        'failures': failures,
        'lastWinMs': lastWinMs,
        'lastAttemptMs': lastAttemptMs,
      };

  factory WarpParamStats.fromJson(Map<String, dynamic> j) => WarpParamStats(
        params: WarpAttemptParams.fromJson(
          (j['params'] is Map)
              ? (j['params'] as Map).cast<String, dynamic>()
              : const {},
        ),
        successes: j['successes'] is num ? (j['successes'] as num).toInt() : 0,
        failures: j['failures'] is num ? (j['failures'] as num).toInt() : 0,
        lastWinMs: j['lastWinMs'] is num ? (j['lastWinMs'] as num).toInt() : 0,
        lastAttemptMs:
            j['lastAttemptMs'] is num ? (j['lastAttemptMs'] as num).toInt() : 0,
      );
}

/// Build 2159 (B2): everything learned about one network.
class WarpNetworkRecord {
  final String networkKey;
  final Map<String, WarpParamStats> byParams; // params.key -> stats
  const WarpNetworkRecord({required this.networkKey, required this.byParams});

  /// The recorded winner: the shape with a success, ranked by
  /// success rate, then successes, then most recent win. Null
  /// when nothing has ever succeeded here.
  WarpParamStats? get winner {
    WarpParamStats? best;
    for (final s in byParams.values) {
      if (s.successes == 0) continue;
      if (best == null ||
          s.successRate > best.successRate ||
          (s.successRate == best.successRate &&
              (s.successes > best.successes ||
                  (s.successes == best.successes &&
                      s.lastWinMs > best.lastWinMs)))) {
        best = s;
      }
    }
    return best;
  }

  Map<String, dynamic> toJson() => {
        'networkKey': networkKey,
        'entries': [for (final s in byParams.values) s.toJson()],
      };

  factory WarpNetworkRecord.fromJson(Map<String, dynamic> j) {
    final map = <String, WarpParamStats>{};
    final entries = j['entries'];
    if (entries is List) {
      for ( final e in entries.whereType<Map>()) {
        final s = WarpParamStats.fromJson(e.cast<String, dynamic>());
        if (s.params.protocol.isNotEmpty) map[s.params.key] = s;
      }
    }
    return WarpNetworkRecord(
      networkKey: j['networkKey'] is String ? j['networkKey'] as String : '',
      byParams: map,
    );
  }
}

/// Build 2159 (B2): the persistence seam — injectable read/write
/// of the whole learning document as one JSON string. The wiring
/// backs it with a file beside the Aether/WARP stores (via
/// AtomicJsonStore); tests back it with memory.
abstract interface class WarpLearningStore {
  Future<String?> read();
  Future<void> write(String json);
}

/// Build 2159 (B2): in-memory store (tests, previews).
class MemoryWarpLearningStore implements WarpLearningStore {
  String? value;
  MemoryWarpLearningStore([this.value]);
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String json) async => value = json;
}

/// Build 2159 (B2): the learning book — load, record outcomes,
/// answer "what do we try first on this network?".
///
/// STALE EXPIRY: a winner whose last win is older than
/// [staleAfter] (default 30 days) is treated as EXPLORATION, not
/// exploitation. Justification: the thing being learned is how a
/// specific access network's filtering treats a shape; ISPs and
/// hotspot filters change on that timescale, and an ancient
/// winner pinned first forever would silently freeze the search.
/// Stats are kept (they still inform exploration order); only
/// the winner-first privilege expires.
class WarpLearning {
  final WarpLearningStore store;
  final Duration staleAfter;
  final DateTime Function() _now;
  final Map<String, WarpNetworkRecord> _records = {};

  WarpLearning({
    required this.store,
    this.staleAfter = const Duration(days: 30),
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  bool _loaded = false;

  Future<void> load() async {
    _records.clear();
    try {
      final raw = await store.read();
      if (raw != null && raw.isNotEmpty) {
        final doc = jsonDecode(raw);
        if (doc is Map && doc['networks'] is List) {
          for (final e in (doc['networks'] as List).whereType<Map>()) {
            final r = WarpNetworkRecord.fromJson(e.cast<String, dynamic>());
            if (r.networkKey.isNotEmpty) _records[r.networkKey] = r;
          }
        }
      }
    } catch (_) {
      // A damaged learning file starts empty — learned hints are
      // an optimisation, never state the connect depends on.
    }
    _loaded = true;
  }

  Future<void> _save() async {
    if (!_loaded) return;
    await store.write(jsonEncode({
      'version': 1,
      'networks': [for (final r in _records.values) r.toJson()],
    }));
  }

  WarpNetworkRecord? recordFor(String networkKey) => _records[networkKey];

  /// The non-stale winner for [networkKey], or null (unknown
  /// network, nothing ever won, or the win has gone stale).
  WarpParamStats? winnerFor(String networkKey) {
    final w = _records[networkKey]?.winner;
    if (w == null) return null;
    final ageMs = _now().millisecondsSinceEpoch - w.lastWinMs;
    if (ageMs > staleAfter.inMilliseconds) return null;
    return w;
  }

  bool isStaleWinner(String networkKey) {
    final w = _records[networkKey]?.winner;
    return w != null && winnerFor(networkKey) == null;
  }

  Future<void> recordOutcome(
    String networkKey,
    WarpAttemptParams params, {
    required bool success,
  }) async {
    if (!_loaded) await load();
    final record = _records.putIfAbsent(
      networkKey,
      () => WarpNetworkRecord(networkKey: networkKey, byParams: {}),
    );
    final stats = record.byParams.putIfAbsent(
      params.key,
      () => WarpParamStats(params: params),
    );
    final nowMs = _now().millisecondsSinceEpoch;
    if (success) {
      stats.successes++;
      stats.lastWinMs = nowMs;
    } else {
      stats.failures++;
    }
    stats.lastAttemptMs = nowMs;
    await _save();
  }

  /// Build 2159 (B2): the lookup policy — exploit first, explore
  /// otherwise. Returns [candidates] reordered:
  ///  1. the recorded (non-stale) winner, when it is among them;
  ///  2. shapes with any past success on this network (best rate
  ///     first) — partial knowledge still beats blind order;
  ///  3. never-tried shapes, in the caller's order;
  ///  4. shapes that only ever failed here, fewest failures first.
  /// On an unknown network the caller's order is returned as-is.
  List<WarpAttemptParams> orderCandidates(
    String networkKey,
    List<WarpAttemptParams> candidates,
  ) {
    final record = _records[networkKey];
    if (record == null || candidates.length < 2) return List.of(candidates);
    final winner = winnerFor(networkKey);
    int rank(WarpAttemptParams p) {
      if (winner != null && p.key == winner.params.key) return 0;
      final s = record.byParams[p.key];
      if (s == null) return 2;
      if (s.successes > 0) return 1;
      return 3;
    }

    final indexed = candidates.asMap().entries.toList();
    indexed.sort((a, b) {
      final ra = rank(a.value), rb = rank(b.value);
      if (ra != rb) return ra - rb;
      final sa = record.byParams[a.value.key];
      final sb = record.byParams[b.value.key];
      if (ra == 1 && sa != null && sb != null) {
        final byRate = sb.successRate.compareTo(sa.successRate);
        if (byRate != 0) return byRate;
      }
      if (ra == 3 && sa != null && sb != null) {
        final byFail = sa.failures.compareTo(sb.failures);
        if (byFail != 0) return byFail;
      }
      return a.key.compareTo(b.key); // stable: original order
    });
    return [for (final e in indexed) e.value];
  }
}

/// Build 2159 (B2): the search budgets. NORMAL mirrors what a
/// search costs today (recon): the Aether scan deadlines are
/// turbo 45 s / balanced 120 s / thorough 300 s
/// (masqueScanDeadlineMs, lib/aether/aether_platform.dart) and
/// the EmberWarp readiness wait is ~45 s (WarpPlatform.start) —
/// a normal user-initiated search is capped at the balanced
/// scale, 120 s. DEEP is the feature pick's ceiling: up to
/// 3 minutes (180 s).
class WarpSearchBudgets {
  static const Duration normal = Duration(seconds: 120);
  static const Duration deep = Duration(seconds: 180);
  const WarpSearchBudgets();
}

/// Build 2159 (B2): the outcome of one finished normal search,
/// as the offer logic consumes it.
class WarpNormalSearchOutcome {
  final bool succeeded;

  /// Candidates the normal search actually found/tried (0 = the
  /// search came back empty-handed).
  final int candidatesFound;
  final Duration elapsed;
  final bool deepAlreadyTried;
  const WarpNormalSearchOutcome({
    required this.succeeded,
    required this.candidatesFound,
    required this.elapsed,
    this.deepAlreadyTried = false,
  });
}

/// Build 2159 (B2): should the user be OFFERED a deep search?
/// Pure decision; showing the prompt is the wiring's job.
class DeepSearchOffer {
  final bool offer;
  final String reason;
  const DeepSearchOffer(this.offer, this.reason);
}

/// Build 2159 (B2): the offer rule — offer deep search only when
/// a normal search genuinely failed empty: it did not succeed,
/// it found nothing, and deep has not already been tried for
/// this attempt. A success never offers (nothing to fix); a
/// partial result (candidates found but none connected) does not
/// offer either — re-trying known candidates is a connect
/// problem, not a search-depth problem.
DeepSearchOffer decideDeepSearchOffer(WarpNormalSearchOutcome outcome) {
  if (outcome.succeeded) {
    return const DeepSearchOffer(false, 'The normal search connected — no deep search needed.');
  }
  if (outcome.deepAlreadyTried) {
    return const DeepSearchOffer(false, 'A deep search already ran for this attempt.');
  }
  if (outcome.candidatesFound > 0) {
    return const DeepSearchOffer(
      false,
      'The normal search found candidates but none connected — a longer search would find the same candidates.',
    );
  }
  return const DeepSearchOffer(
    true,
    'The normal search found nothing — a deep search (up to 3 minutes) scans more endpoints.',
  );
}
