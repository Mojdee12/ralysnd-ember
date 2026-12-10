/// Build 2181 (F4): Sniff guard — adaptive first-packet hiding
/// for TLS + QUIC handshakes, learning per path which relays
/// need it.
///
/// Upstream shape: LxBox 2.25.22-rc.2 / sing-box-lx
/// (`lx.sniff_guard`): the core hides the first handshake
/// packet of TLS and QUIC nodes from a relay that redirects
/// by SNI, and learns from connection outcomes which paths
/// need it. Paths through direct, SSH and SOCKS start
/// unprotected; other relays start protected. The decoy byte
/// is never sent through a SOCKS relay. TLS method: record
/// fragment by default. QUIC method: decoy byte by default.
/// Only nodes with a masked SNI; remember relays across
/// restarts is off by default.
///
/// Ember adaptation (Xray-native — there is no
/// `lx.sniff_guard` block in Xray, and the sing-box sidecar
/// only dials a minority of flows, so the guard lives in
/// the Xray config emission):
/// - TLS hiding = the tree's existing `fragment` outbound
///   (dialerProxy `frag`, TCP packet splitting — the
///   Xray-native equivalent of a record fragment; stock Xray
///   has no TLS record-fragment field inside `tlsSettings`,
///   confirmed by the Qwen second-opinion lane and by the
///   tree's own `_fragmentOutbound`, whose streamSettings is
///   TCP-only). It reuses the global fragment geometry
///   (packets / length / interval); no separate geometry.
/// - QUIC hiding = the Hysteria2 finalmask `noise` decoy
///   (the existing `hy2NoiseDecoy` primitive). Other QUIC
///   transports (network `quic`, KCP) have NO hiding
///   primitive in this core, so the guard reports them
///   not-applicable and emits nothing for them — never fake
///   protection.
/// - The decoy/fragment is never applied through a SOCKS
///   relay path: a sidecar-served profile (its dialer is the
///   sidecar's SOCKS hop) is not guardable, matching the
///   upstream "decoy byte is never sent through a SOCKS
///   relay" rule.
///
/// Honesty contract: a path with no learning data behaves
/// exactly as its initial state (relay → protected, direct /
/// SOCKS → unprotected); the guard never claims protection
/// for a profile whose config carries no hiding emission.
/// The store is pure and clock-free; the controller owns
/// persistence (only when `sniffGuardRememberRelays` is on).
library;

/// Build 2181 (F4): what kind of path a connect takes, in
/// the upstream learning rule's terms. SSH profiles are
/// sidecar-served, so they land in [socks] like every other
/// sidecar dial.
enum SniffGuardRelayKind {
  /// No underlay, no sidecar: the core dials direct.
  direct,

  /// The dialer is a SOCKS hop (sing-box / Mieru / Sudoku
  /// sidecar). Starts unprotected; the hiding is never
  /// applied through it.
  socks,

  /// Any relay in front of the proxy: Psiphon / WARP /
  /// DNSTT / OLCRTC underlay, or a Zapret/ByeDPI desync
  /// hop. Starts protected.
  relay,
}

/// Build 2181 (F4): one learned path — a profile id plus
/// the relay kind it was dialed through. A profile dialed
/// direct and the same profile dialed through a relay are
/// different paths with independent learning.
class SniffGuardPath {
  const SniffGuardPath({required this.profileId, required this.kind});

  final String profileId;
  final SniffGuardRelayKind kind;

  String get key => '$profileId|${kind.name}';

  @override
  bool operator ==(Object other) =>
      other is SniffGuardPath &&
      other.profileId == profileId &&
      other.kind == kind;

  @override
  int get hashCode => Object.hash(profileId, kind);
}

/// Build 2181 (F4): the per-path learning store.
///
/// Initial state (upstream rule, verbatim): relay paths
/// start protected, direct and SOCKS paths start
/// unprotected. Learning:
/// - a failure while unguarded → the path needs the guard;
/// - three consecutive successes while guarded → the guard
///   is re-probed off (one unguarded attempt decides again);
/// - a success while unguarded → stays unguarded.
class SniffGuardStore {
  SniffGuardStore({Map<String, bool>? needsGuard})
    : _needsGuard = Map.of(needsGuard ?? const {});

  /// Successes in a row while guarded, per path key.
  final Map<String, int> _guardedSuccesses = {};

  final Map<String, bool> _needsGuard;

  /// Consecutive guarded successes before the guard is
  /// re-probed off.
  static const int guardedSuccessesToReprobe = 3;

  bool _initialNeedsGuard(SniffGuardRelayKind kind) =>
      kind == SniffGuardRelayKind.relay;

  /// Whether [path] needs the guard now: learned state
  /// when present, the upstream initial state otherwise.
  bool needsGuardFor(SniffGuardPath path) =>
      _needsGuard[path.key] ?? _initialNeedsGuard(path.kind);

  /// Whether [path] has any learned state (false = the
  /// initial rule is deciding, not a past outcome).
  bool hasLearned(SniffGuardPath path) => _needsGuard.containsKey(path.key);

  /// Record one connect outcome for [path].
  /// [guarded] says whether hiding was actually emitted
  /// for this attempt (a guarded attempt that failed does
  /// not teach "needs guard" — it already had it; an
  /// unguarded attempt that failed does).
  void recordOutcome(
    SniffGuardPath path, {
    required bool success,
    required bool guarded,
  }) {
    if (!guarded && !success) {
      _needsGuard[path.key] = true;
      _guardedSuccesses.remove(path.key);
      return;
    }
    if (guarded && success) {
      final n = (_guardedSuccesses[path.key] ?? 0) + 1;
      if (n >= guardedSuccessesToReprobe) {
        _needsGuard[path.key] = false;
        _guardedSuccesses.remove(path.key);
      } else {
        _guardedSuccesses[path.key] = n;
      }
      return;
    }
    if (!guarded && success) {
      _guardedSuccesses.remove(path.key);
      return;
    }
    // Guarded failure: the guard was already on; nothing
    // to learn about whether it is needed.
  }

  /// Learned state only (initial-rule paths are not
  /// persisted — a fresh store decides them identically).
  Map<String, dynamic> toJson() => {
    'needsGuard': Map.of(_needsGuard),
  };

  factory SniffGuardStore.fromJson(dynamic json) {
    if (json is! Map) return SniffGuardStore();
    final raw = json['needsGuard'];
    if (raw is! Map) return SniffGuardStore();
    return SniffGuardStore(
      needsGuard: {
        for (final e in raw.entries)
          if (e.value is bool) e.key.toString(): e.value as bool,
      },
    );
  }
}

/// Build 2181 (F4): a node has a masked SNI when its SNI
/// is set and differs from the server address — the SNI
/// the filter sees is not the server's own name. The
/// upstream "Only nodes with a masked SNI" sub-switch is
/// on by default; with it off the guard applies to every
/// TLS/QUIC node instead.
bool hasMaskedSni({required String sni, required String address}) =>
    sni.isNotEmpty && sni != address;

/// Build 2181 (F4): whether the TLS hiding primitive
/// applies to a profile: a TLS/REALITY handshake over a
/// TCP-family transport. QUIC/KCP networks have no
/// fragment primitive (the fragment outbound is TCP-only),
/// Hysteria2 rides QUIC (its hiding is the noise decoy,
/// not the fragment), WireGuard has no TLS handshake,
/// sidecar-served profiles are dialed by the sidecar,
/// not the core.
bool tlsGuardApplicable({
  required String security,
  required String network,
  required bool sidecarServed,
  required bool isWireguard,
  required bool isHysteria2,
}) =>
    !sidecarServed &&
    !isWireguard &&
    !isHysteria2 &&
    (security == 'tls' || security == 'reality') &&
    network != 'quic' &&
    network != 'kcp';

/// Build 2181 (F4): whether the QUIC hiding primitive
/// applies: Hysteria2 only — the finalmask noise decoy is
/// the tree's only QUIC first-packet primitive. Any other
/// QUIC transport reports not-applicable.
bool quicGuardApplicable({
  required bool isHysteria2,
  required bool sidecarServed,
}) =>
    isHysteria2 && !sidecarServed;

/// Build 2181 (F4): the guard decision for one connect
/// attempt — everything the config builder and the
/// learning recorder need, computed once per attempt.
class SniffGuardDecision {
  const SniffGuardDecision({
    required this.path,
    required this.applies,
    required this.guarded,
    required this.tlsFragment,
    required this.quicDecoy,
  });

  /// The learned path this attempt is filed under.
  final SniffGuardPath path;

  /// The gate is on and this profile can carry hiding at
  /// all (masked-SNI rule + a hiding primitive exists for
  /// its transport). False = the attempt is an ordinary
  /// connect and nothing is recorded for it.
  final bool applies;

  /// Hiding is actually emitted for this attempt.
  final bool guarded;

  /// Route the outbound through the fragment outbound
  /// (TLS first-packet hiding).
  final bool tlsFragment;

  /// Emit the Hysteria2 noise decoy (QUIC first-packet
  /// hiding).
  final bool quicDecoy;

  static const SniffGuardDecision none = SniffGuardDecision(
    path: SniffGuardPath(profileId: '', kind: SniffGuardRelayKind.direct),
    applies: false,
    guarded: false,
    tlsFragment: false,
    quicDecoy: false,
  );
}

/// Build 2181 (F4): decide the guard for one attempt.
/// [maskedSniOnly] is the upstream sub-switch (on by
/// default): with it on, a node without a masked SNI never
/// gets hiding. [guardEnabled] is the master gate
/// (default OFF — off, this returns [SniffGuardDecision.none]
/// and the connect is byte-identical to 2180's).
SniffGuardDecision decideSniffGuard({
  required bool guardEnabled,
  required bool maskedSniOnly,
  required SniffGuardStore store,
  required SniffGuardPath path,
  required String sni,
  required String address,
  required String security,
  required String network,
  required bool sidecarServed,
  required bool isWireguard,
  required bool isHysteria2,
}) {
  if (!guardEnabled) return SniffGuardDecision.none;
  if (maskedSniOnly && !hasMaskedSni(sni: sni, address: address)) {
    return SniffGuardDecision(
      path: path,
      applies: false,
      guarded: false,
      tlsFragment: false,
      quicDecoy: false,
    );
  }
  final tls = tlsGuardApplicable(
    security: security,
    network: network,
    sidecarServed: sidecarServed,
    isWireguard: isWireguard,
    isHysteria2: isHysteria2,
  );
  final quic = quicGuardApplicable(
    isHysteria2: isHysteria2,
    sidecarServed: sidecarServed,
  );
  if (!tls && !quic) {
    return SniffGuardDecision(
      path: path,
      applies: false,
      guarded: false,
      tlsFragment: false,
      quicDecoy: false,
    );
  }
  // The SOCKS rule: a sidecar-served profile never reaches
  // here (both applicability checks exclude it), so a
  // guarded decision can never route hiding through SOCKS.
  final guarded = store.needsGuardFor(path);
  return SniffGuardDecision(
    path: path,
    applies: true,
    guarded: guarded,
    tlsFragment: guarded && tls,
    quicDecoy: guarded && quic,
  );
}
