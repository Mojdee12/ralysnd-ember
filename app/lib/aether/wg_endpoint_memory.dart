/// Build 2164 (WS-2(b/c)): the app-side per-network
/// memory of EmberWarp WireGuard endpoints —
/// diagnosis-round2-2163 §B.6(4)'s shape, all through
/// seams the shipped core already exposes.
///
/// The core's own `lastconn` ledger is written at
/// SELECTION time, before its tunnel validation, so a
/// data-refusing endpoint is remembered as "last
/// connection" and re-verified first next run; its
/// failure cooldown is in-memory per run and dies with
/// the process. This memory is the persistent,
/// proof-based counterpart:
///
///  - A winner is recorded ONLY on a genuine through-
///    tunnel data proof (the controller writes it when
///    the native dataProbe passes on the app's own
///    transfers — never on selection, never on an
///    engine-validation override).
///  - A data-REFUSAL (the core's SOCKS stating the
///    tunnel is not there) demotes that endpoint for
///    [demotionCooldownMs] and clears it as winner.
///  - At connect, the remembered winner for the current
///    network is handed to the core through the existing
///    peer pin (AETHER_PEER); the core's forced-peer path
///    verifies it and falls back to its scan if the pin
///    fails — the fall-through already exists core-side.
///
/// Pure Dart + JSON, like the seams it locks in tests.
/// Keys are the WarpLearning network fingerprint
/// (WarpLearningRuntime.networkKey) — a hash, never an
/// SSID.
library;

/// One proven winner: [endpoint] carried real data on
/// the network named by [networkKey] at [provenAtMs].
class WgEndpointWinner {
  const WgEndpointWinner({
    required this.endpoint,
    required this.networkKey,
    required this.provenAtMs,
  });

  final String endpoint;
  final String networkKey;
  final int provenAtMs;

  Map<String, dynamic> toJson() => {
    'endpoint': endpoint,
    'networkKey': networkKey,
    'provenAtMs': provenAtMs,
  };

  factory WgEndpointWinner.fromJson(Map<String, dynamic> j) =>
      WgEndpointWinner(
        endpoint: (j['endpoint'] as String?) ?? '',
        networkKey: (j['networkKey'] as String?) ?? '',
        provenAtMs: (j['provenAtMs'] as num?)?.toInt() ?? 0,
      );
}

/// One demotion: [endpoint] refused data on the network
/// named by [networkKey] and stays demoted until
/// [untilMs].
class WgEndpointDemotion {
  const WgEndpointDemotion({
    required this.endpoint,
    required this.networkKey,
    required this.untilMs,
  });

  final String endpoint;
  final String networkKey;
  final int untilMs;

  Map<String, dynamic> toJson() => {
    'endpoint': endpoint,
    'networkKey': networkKey,
    'untilMs': untilMs,
  };

  factory WgEndpointDemotion.fromJson(Map<String, dynamic> j) =>
      WgEndpointDemotion(
        endpoint: (j['endpoint'] as String?) ?? '',
        networkKey: (j['networkKey'] as String?) ?? '',
        untilMs: (j['untilMs'] as num?)?.toInt() ?? 0,
      );
}

class WgEndpointMemory {
  WgEndpointMemory({
    List<WgEndpointWinner>? winners,
    List<WgEndpointDemotion>? demotions,
  }) : winners = winners ?? <WgEndpointWinner>[],
       demotions = demotions ?? <WgEndpointDemotion>[];

  /// Build 2164 (WS-2(c)): how long a data-refusing
  /// endpoint stays demoted — 30 minutes, persistent
  /// across restarts (the core's own in-run cooldown is
  /// 300 s and in-memory only).
  static const int demotionCooldownMs = 30 * 60 * 1000;

  /// At most one winner per network key: the endpoint
  /// most recently proven on that network.
  final List<WgEndpointWinner> winners;
  final List<WgEndpointDemotion> demotions;

  bool isDemoted(String endpoint, String networkKey, int nowMs) =>
      demotions.any(
        (d) =>
            d.endpoint == endpoint &&
            d.networkKey == networkKey &&
            d.untilMs > nowMs,
      );

  /// The proven winner for [networkKey], or null when
  /// none is recorded or the winner is currently
  /// demoted.
  String? winnerFor(String networkKey, int nowMs) {
    WgEndpointWinner? best;
    for (final w in winners) {
      if (w.networkKey != networkKey || w.endpoint.isEmpty) continue;
      if (best == null || w.provenAtMs >= best.provenAtMs) best = w;
    }
    if (best == null) return null;
    if (isDemoted(best.endpoint, networkKey, nowMs)) return null;
    return best.endpoint;
  }

  /// Records a genuine data proof: [endpoint] becomes
  /// the winner for [networkKey], and any demotion of
  /// that endpoint on that network clears — it just
  /// re-proved itself.
  void recordProof(String endpoint, String networkKey, int nowMs) {
    if (endpoint.isEmpty) return;
    winners.removeWhere((w) => w.networkKey == networkKey);
    winners.add(
      WgEndpointWinner(
        endpoint: endpoint,
        networkKey: networkKey,
        provenAtMs: nowMs,
      ),
    );
    demotions.removeWhere(
      (d) => d.endpoint == endpoint && d.networkKey == networkKey,
    );
  }

  /// Records a data refusal: [endpoint] is demoted on
  /// [networkKey] until now + [demotionCooldownMs], and
  /// stops being that network's winner if it was.
  void recordRefusal(String endpoint, String networkKey, int nowMs) {
    if (endpoint.isEmpty) return;
    demotions.removeWhere(
      (d) => d.endpoint == endpoint && d.networkKey == networkKey,
    );
    demotions.add(
      WgEndpointDemotion(
        endpoint: endpoint,
        networkKey: networkKey,
        untilMs: nowMs + demotionCooldownMs,
      ),
    );
    winners.removeWhere(
      (w) => w.endpoint == endpoint && w.networkKey == networkKey,
    );
  }

  Map<String, dynamic> toJson() => {
    'winners': winners.map((w) => w.toJson()).toList(),
    'demotions': demotions.map((d) => d.toJson()).toList(),
  };

  factory WgEndpointMemory.fromJson(Map<String, dynamic> j) {
    WgEndpointWinner? winner(Object? e) {
      if (e is! Map) return null;
      final w = WgEndpointWinner.fromJson(
        e.map((k, v) => MapEntry(k.toString(), v)),
      );
      return w.endpoint.isEmpty ? null : w;
    }

    WgEndpointDemotion? demotion(Object? e) {
      if (e is! Map) return null;
      final d = WgEndpointDemotion.fromJson(
        e.map((k, v) => MapEntry(k.toString(), v)),
      );
      return d.endpoint.isEmpty ? null : d;
    }

    return WgEndpointMemory(
      winners: [
        for (final e in (j['winners'] as List?) ?? const [])
          if (winner(e) != null) winner(e)!,
      ],
      demotions: [
        for (final e in (j['demotions'] as List?) ?? const [])
          if (demotion(e) != null) demotion(e)!,
      ],
    );
  }
}
