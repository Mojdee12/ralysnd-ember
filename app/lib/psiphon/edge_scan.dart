/// Build 2159 (B1): Psiphon CDN-edge scanning — the scan phase as
/// pure logic over an injectable probe seam.
///
/// Candidates are exactly the edges the Psiphon config can name:
/// the [CdnEdge] list owned by PsiphonSettings (built-ins from
/// `builtinCdnEdges()` in psiphon_strategy.dart — Akamai edge IPs
/// with SNI `a1014.dscg.akamai.net`, Fastly front hosts
/// `*.sni.global.fastly.net` and `pypi.org` — plus the owner's
/// custom entries). Those edges reach the stock core as
/// preresolved provider CIDRs (see PsiphonController._edgesForCore
/// / cdnEdgesForCore), so a reachable edge found here is directly
/// feedable to the core.
///
/// HONESTY RULE — the probe seam: this module NEVER performs a
/// TLS handshake itself and NEVER claims a Chrome fingerprint.
/// The wiring supplies [EdgeProbe]. Recon (build 2159) found NO
/// Chrome-fingerprint TLS handshake available to Dart: the only
/// in-tree Dart probe is `tlsProbe` in lib/net/probe.dart, a plain
/// `dart:io` SecureSocket handshake (stock Dart/BoringSSL
/// ClientHello, no uTLS, no Cronet binding in Dart). Chrome uTLS
/// exists only INSIDE the Xray/sing-box cores as a config field
/// (`tls['fingerprint'] = 'chrome'`, lib/xray/anti_filter.dart)
/// and inside the native Psiphon core's own built-in CDN scan
/// (SHIRO_FRONTED_MEEK_CDN_SCAN_USE_BUILT_IN_SPEC,
/// PsiphonConstants.kt) — neither is callable as a standalone
/// Dart handshake. So: wired with `tlsProbe`, results are
/// "reachable via a plain TLS handshake", NOT "reachable via a
/// Chrome handshake". If a native Chrome-fingerprint probe is
/// added later it drops in behind this seam with no logic change.
library;

import 'dart:async';

import 'psiphon_strategy.dart';

/// Build 2159 (B1): one scannable edge — address + SNI + provider,
/// the same triple a [CdnEdge] carries.
class EdgeScanCandidate {
  final String address;
  final String sni;
  final String provider; // 'akamai' | 'fastly' | 'custom'
  const EdgeScanCandidate({
    required this.address,
    required this.sni,
    required this.provider,
  });

  factory EdgeScanCandidate.fromCdnEdge(CdnEdge e) => EdgeScanCandidate(
        address: e.address,
        sni: e.sni,
        provider: e.provider,
      );

  String get id => '$address|$sni';

  @override
  bool operator ==(Object other) =>
      other is EdgeScanCandidate && other.id == id;
  @override
  int get hashCode => id.hashCode;
  @override
  String toString() => 'EdgeScanCandidate($id, $provider)';
}

/// Build 2159 (B1): the candidates the config can name, in the
/// caller's stored order. Pure projection of the settings list.
List<EdgeScanCandidate> edgeScanCandidates(List<CdnEdge> edges) =>
    [for (final e in edges) EdgeScanCandidate.fromCdnEdge(e)];

/// Build 2159 (B1): one probe outcome, as the seam reports it.
class EdgeProbeOutcome {
  final bool ok;

  /// Handshake latency in ms when [ok]; null otherwise.
  final int? ms;

  /// The IP actually reached (hostname candidates resolve), when known.
  final String? ip;

  /// Plain-words failure reason from the probe, when it has one.
  final String? error;

  const EdgeProbeOutcome({required this.ok, this.ms, this.ip, this.error});
  static const failed = EdgeProbeOutcome(ok: false);
}

/// Build 2159 (B1): the injectable probe seam. The wiring backs
/// this with a real TLS handshake (today: `tlsProbe` from
/// lib/net/probe.dart — plain Dart TLS, see the library doc).
/// Implementations must honour [timeout] as their own bound; the
/// scanner additionally stops LAUNCHING probes once its budget or
/// success target is met.
typedef EdgeProbe = Future<EdgeProbeOutcome> Function(
  EdgeScanCandidate candidate,
  Duration timeout,
);

/// Build 2159 (B1): scan knobs. Defaults mirror the existing
/// full-list test's shape (PsiphonController.testAllEdges: 4 in
/// flight) tightened for a pre-connect scan: a 10 s total budget
/// and early exit after 3 reachable edges — enough to feed
/// cdnEdgesForCore's per-provider picks without scanning blind.
class EdgeScanConfig {
  final Duration budget;
  final Duration perProbeTimeout;
  final int concurrency;
  final int successTarget;
  const EdgeScanConfig({
    this.budget = const Duration(seconds: 10),
    this.perProbeTimeout = const Duration(seconds: 3),
    this.concurrency = 4,
    this.successTarget = 3,
  });
}

/// Build 2159 (B1): why a scan ended, in plain words.
enum EdgeScanEnd {
  /// The success target was reached.
  targetReached,

  /// Every candidate was probed; fewer than the target answered.
  exhausted,

  /// The time budget ran out with probes still unlaunched.
  budgetExhausted,

  /// No candidates were supplied.
  noCandidates,
}

/// Build 2159 (B1): one reachable edge, with its measured latency.
class EdgeScanHit {
  final EdgeScanCandidate candidate;
  final int ms;
  final String? ip;
  const EdgeScanHit({required this.candidate, required this.ms, this.ip});
}

/// Build 2159 (B1): the scan result — reachable edges ordered
/// fastest-first, plus the honest accounting of what did not run.
class EdgeScanResult {
  /// Reachable edges, latency ascending; input order breaks ties.
  final List<EdgeScanHit> reachable;
  final int probedCount;
  final int failedCount;

  /// Candidates never launched (budget or early exit).
  final int skippedCount;
  final EdgeScanEnd end;
  final Duration elapsed;

  const EdgeScanResult({
    required this.reachable,
    required this.probedCount,
    required this.failedCount,
    required this.skippedCount,
    required this.end,
    required this.elapsed,
  });

  bool get isEmpty => reachable.isEmpty;

  /// Plain-language summary for the UI / logs.
  String get reason => switch (end) {
        EdgeScanEnd.targetReached =>
          'Found ${reachable.length} reachable edge(s).',
        EdgeScanEnd.exhausted when reachable.isEmpty =>
          'No CDN edge answered — every candidate failed its TLS handshake.',
        EdgeScanEnd.exhausted =>
          'Only ${reachable.length} edge(s) answered before the list ran out.',
        EdgeScanEnd.budgetExhausted when reachable.isEmpty =>
          'No CDN edge answered within the scan time budget.',
        EdgeScanEnd.budgetExhausted =>
          'Scan time budget ran out with ${reachable.length} reachable edge(s).',
        EdgeScanEnd.noCandidates => 'No CDN edges are configured to scan.',
      };
}

/// Build 2159 (B1): runs the scan. Pure logic: all I/O rides the
/// injected [probe]; the clock is injectable so budget behaviour
/// is testable without real waits.
///
/// Guarantees:
///  - at most [EdgeScanConfig.concurrency] probes in flight;
///  - no probe is LAUNCHED after the budget expires or after the
///    success target is met (probes already in flight settle and
///    their successes still count);
///  - [EdgeScanResult.reachable] is latency-ordered.
Future<EdgeScanResult> scanCdnEdges(
  List<EdgeScanCandidate> candidates, {
  required EdgeProbe probe,
  EdgeScanConfig config = const EdgeScanConfig(),
  DateTime Function()? now,
}) async {
  final clock = now ?? DateTime.now;
  final startedAt = clock();
  if (candidates.isEmpty) {
    return EdgeScanResult(
      reachable: const [],
      probedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      end: EdgeScanEnd.noCandidates,
      elapsed: Duration.zero,
    );
  }
  final hits = <(int, EdgeScanHit)>[]; // (input index, hit)
  var probed = 0;
  var failed = 0;
  var next = 0;
  var budgetHit = false;

  bool budgetLeft() => clock().difference(startedAt) < config.budget;
  bool done() => hits.length >= config.successTarget;

  Future<void> worker() async {
    while (next < candidates.length && !done()) {
      if (!budgetLeft()) {
        budgetHit = true;
        return;
      }
      final index = next++;
      final candidate = candidates[index];
      probed++;
      EdgeProbeOutcome outcome;
      try {
        outcome = await probe(candidate, config.perProbeTimeout);
      } catch (_) {
        outcome = EdgeProbeOutcome.failed;
      }
      if (outcome.ok && outcome.ms != null) {
        hits.add((index, EdgeScanHit(
          candidate: candidate,
          ms: outcome.ms!,
          ip: outcome.ip,
        )));
      } else {
        failed++;
      }
    }
  }

  final workers = config.concurrency < 1 ? 1 : config.concurrency;
  await Future.wait([for (var i = 0; i < workers; i++) worker()]);

  hits.sort((a, b) {
    final byMs = a.$2.ms.compareTo(b.$2.ms);
    return byMs != 0 ? byMs : a.$1.compareTo(b.$1);
  });
  final end = done()
      ? EdgeScanEnd.targetReached
      : (budgetHit || next < candidates.length)
          ? EdgeScanEnd.budgetExhausted
          : EdgeScanEnd.exhausted;
  return EdgeScanResult(
    reachable: [for (final h in hits) h.$2],
    probedCount: probed,
    failedCount: failed,
    skippedCount: candidates.length - probed,
    end: end,
    elapsed: clock().difference(startedAt),
  );
}
