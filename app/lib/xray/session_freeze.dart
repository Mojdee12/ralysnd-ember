/// Session-freeze diagnosis (build 2183, feature #3 —
/// source: LxBox 2.25.18-rc.3 URL Check, plus the owner's
/// 2026-12-11 phone evidence).
///
/// The owner's sessions freeze within seconds while small
/// traffic passes: uplink bytes keep advancing, downlink
/// bytes stay flat, and a probe through the tunnel fails.
/// The stall watchdog already journals that signature; this
/// file turns it into a user-facing finding with a number
/// ("session froze after N seconds") and a next step (retry
/// with a lowered MTU / fragment on), distinct from a
/// generic "connection failed".
///
/// Pure: the controller feeds it the stall counters it
/// already tracks, and the Diagnosis page renders the
/// finding with its one-tap retry
/// ([XrayController.retryWithLoweredMtu]).
library;

import 'iran_features_2147.dart';

/// One confirmed freeze: when it happened, and the MTU the
/// retry should use.
class SessionFreezeFinding {
  const SessionFreezeFinding({
    required this.frozeAfterSeconds,
    required this.loweredMtu,
    required this.currentMtu,
  });

  /// Seconds from session start until the downlink went
  /// flat (the stall clock's own measure).
  final int frozeAfterSeconds;

  /// The MTU the one-tap retry uses — the next step down
  /// from the session's MTU on the discovery walk.
  final int loweredMtu;

  /// The MTU the frozen session ran on.
  final int currentMtu;

  /// The plain-language finding the Diagnosis page shows.
  String get title =>
      'Session froze after $frozeAfterSeconds s';

  /// The plain-language next step.
  String get detail =>
      'Small traffic passed, then nothing came back — the '
      'classic MTU black-hole sign. Retry with a lowered '
      'MTU ($loweredMtu instead of $currentMtu).';
}

/// The next MTU down from [current] on the discovery walk
/// ([kMtuWalkCandidates]: 1500, 1472, 1400, 1380, 1280).
/// Already at the floor stays at the floor; an unknown
/// value steps to the largest candidate below it; below
/// the floor stays at the floor.
int loweredMtuFor(int current) {
  var lowered = kMtuWalkCandidates.last;
  for (final candidate in kMtuWalkCandidates) {
    if (candidate < current) return candidate;
  }
  return lowered;
}

/// Diagnoses one stall sample. Returns a finding only for
/// the freeze signature: uplink advanced while downlink
/// stayed flat for at least [stallSeconds] (the watchdog's
/// 6 s floor). An idle tunnel (uplink flat too) is not a
/// freeze; a flowing downlink is not a freeze; a shorter
/// stall is still settling, not a verdict.
/// [stallSinceMs] is when the downlink went flat — the
/// freeze point. Build 2183 (W-REVIEWFIX M-2): the finding
/// reports the freeze point, not the session age at
/// detection — `nowMs - connectedAtMs` was the age, so a
/// session freezing after 10 min of health was reported
/// as "froze after ~612 s".
SessionFreezeFinding? diagnoseSessionFreeze({
  required int connectedAtMs,
  required int stallSinceMs,
  required bool uplinkAdvanced,
  required bool downlinkFlat,
  required int stallSeconds,
  required int currentMtu,
}) {
  if (!uplinkAdvanced || !downlinkFlat) return null;
  if (stallSeconds < 6) return null;
  final frozeAfter = (stallSinceMs - connectedAtMs) ~/ 1000;
  return SessionFreezeFinding(
    frozeAfterSeconds: frozeAfter < 0 ? 0 : frozeAfter,
    loweredMtu: loweredMtuFor(currentMtu),
    currentMtu: currentMtu,
  );
}
