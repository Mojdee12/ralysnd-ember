/// Build 2159 (B5): dynamic protocol selection — a pure policy
/// that picks the profile most likely to work well on the
/// CURRENT network from recent delay-test outcomes.
///
/// INPUT SHAPE (from the tree's delay machinery, recon build
/// 2159): the delay test is `XrayController.testDelay`
/// (lib/xray/xray_controller.dart) — a real proxied request
/// through a throwaway core — and its verdict lives on the
/// Profile as exactly three fields (lib/xray/xray_models.dart):
/// `delayMs` (int, -1 = unknown/failed), `delayFailed` (bool)
/// and `delayStage` ('' | 'core' | 'sidecar-busy' | …). Profiles
/// carry a `Protocol` enum whose `.name` is the protocol and
/// whose engine is derivable (ProtocolSidecar: Xray core vs
/// sing-box / Mieru / Sudoku sidecars).
///
/// The tree stores only the LAST outcome per profile, so a
/// history must be accumulated by the wiring (one
/// [DelayOutcome] appended per testDelay run, newest last, kept
/// per network key — see the wiring spec). This module defines
/// that history shape and the selection rules over it; it does
/// no I/O and reads no Profile directly.
library;

import 'dart:math' as math;

/// Build 2159 (B5): one delay-test outcome for one profile.
/// Mirrors the Profile fields 1:1: [delayMs] < 0 means the test
/// produced no number; [failed] is Profile.delayFailed;
/// [stage] is Profile.delayStage ('sidecar-busy' is NOT a
/// failure — the test never ran — and callers should not record
/// it as an outcome at all; if one slips in it is ignored here).
class DelayOutcome {
  final int delayMs;
  final bool failed;
  final String stage;
  final int atMs; // epoch ms the test finished
  const DelayOutcome({
    required this.delayMs,
    required this.failed,
    this.stage = 'core',
    this.atMs = 0,
  });

  bool get isSuccess => !failed && delayMs >= 0;
  bool get isFailure => failed;
  bool get isInconclusive => !isSuccess && !isFailure;
}

/// Build 2159 (B5): one profile's recent outcomes on one network,
/// grouped with the engine/protocol identity the pick reports.
class ProfileDelayHistory {
  final String profileId;
  final String profileName;

  /// Protocol name (Profile.protocol.name, e.g. 'vless').
  final String protocol;

  /// Carrying engine label (e.g. 'xray', 'sing-box', 'mieru').
  final String engine;

  /// Recent outcomes, oldest first, newest last.
  final List<DelayOutcome> outcomes;

  const ProfileDelayHistory({
    required this.profileId,
    required this.profileName,
    required this.protocol,
    required this.engine,
    required this.outcomes,
  });
}

/// Build 2159 (B5): policy knobs.
class DynamicSelectionConfig {
  /// Successes needed before a profile counts as "proven" — a
  /// profile with fewer pays [thinEvidencePenaltyMs] per missing
  /// sample, so one lucky fast sample cannot beat a
  /// consistently-good profile.
  final int minSamplesForFullTrust;

  /// Score penalty per missing sample below
  /// [minSamplesForFullTrust].
  final double thinEvidencePenaltyMs;

  /// Score penalty scaled by the failure fraction — flaky-fast
  /// (fast when it works, often dead) loses to stable.
  final double failurePenaltyMs;

  /// Extra demotion when the MOST RECENT outcome is a failure:
  /// whatever changed, it changed against this profile.
  final double failedLastPenaltyMs;

  /// Score penalty per ms of standard deviation across the
  /// successful samples (jitter is instability).
  final double jitterPenaltyFactor;

  const DynamicSelectionConfig({
    this.minSamplesForFullTrust = 3,
    this.thinEvidencePenaltyMs = 60,
    this.failurePenaltyMs = 300,
    this.failedLastPenaltyMs = 100,
    this.jitterPenaltyFactor = 0.5,
  });
}

/// Build 2159 (B5): one scored profile in the ranking.
class ScoredProfile {
  final ProfileDelayHistory history;

  /// Lower is better: mean success latency + stability penalties.
  final double scoreMs;
  final int successes;
  final int failures;
  final double meanMs;
  final bool failedLast;
  const ScoredProfile({
    required this.history,
    required this.scoreMs,
    required this.successes,
    required this.failures,
    required this.meanMs,
    required this.failedLast,
  });
}

/// Build 2159 (B5): the policy's answer.
class DynamicSelection {
  /// The chosen history, or null when nothing qualifies.
  final ProfileDelayHistory? chosen;

  /// Every profile that had at least one success, best first.
  final List<ScoredProfile> ranked;

  /// Plain-language reason, safe to show verbatim.
  final String reason;

  const DynamicSelection({
    required this.chosen,
    required this.ranked,
    required this.reason,
  });
}

/// Build 2159 (B5): scores one history; null when it has no
/// successful outcome at all (it cannot be chosen).
ScoredProfile? scoreProfile(
  ProfileDelayHistory h, {
  DynamicSelectionConfig config = const DynamicSelectionConfig(),
}) {
  final usable = h.outcomes.where((o) => !o.isInconclusive).toList();
  final wins = usable.where((o) => o.isSuccess).toList();
  if (wins.isEmpty) return null;
  final failures = usable.length - wins.length;
  final mean = wins.fold<int>(0, (a, o) => a + o.delayMs) / wins.length;
  var variance = 0.0;
  for (final o in wins) {
    variance += (o.delayMs - mean) * (o.delayMs - mean);
  }
  final stddev = wins.length > 1 ? math.sqrt(variance / wins.length) : 0.0;
  final failureFraction = usable.isEmpty ? 0.0 : failures / usable.length;
  final failedLast = usable.isNotEmpty && usable.last.isFailure;
  final missing = math.max(0, config.minSamplesForFullTrust - wins.length);
  final score = mean +
      stddev * config.jitterPenaltyFactor +
      failureFraction * config.failurePenaltyMs +
      (failedLast ? config.failedLastPenaltyMs : 0) +
      missing * config.thinEvidencePenaltyMs;
  return ScoredProfile(
    history: h,
    scoreMs: score,
    successes: wins.length,
    failures: failures,
    meanMs: mean,
    failedLast: failedLast,
  );
}

/// Build 2159 (B5): picks the profile for this network.
///
/// Rules (all covered by tests):
///  - empty input / no outcomes anywhere → no choice;
///  - every profile failed its tests → no choice (choosing a
///    known-dead profile would be a lie);
///  - otherwise the lowest score wins: mean latency disciplined
///    by jitter, failure fraction, a failed-last demotion and a
///    thin-evidence penalty — a single fast sample must not
///    beat a consistently-good profile, and flaky-fast must not
///    beat stable.
DynamicSelection selectDynamically(
  List<ProfileDelayHistory> histories, {
  DynamicSelectionConfig config = const DynamicSelectionConfig(),
}) {
  if (histories.isEmpty) {
    return const DynamicSelection(
      chosen: null,
      ranked: [],
      reason: 'No profiles to choose from.',
    );
  }
  final anyOutcomes = histories.any(
    (h) => h.outcomes.any((o) => !o.isInconclusive),
  );
  if (!anyOutcomes) {
    return const DynamicSelection(
      chosen: null,
      ranked: [],
      reason: 'No delay-test results on this network yet — run a delay test first.',
    );
  }
  final ranked = <ScoredProfile>[
    for (final h in histories) ?scoreProfile(h, config: config),
  ]..sort((a, b) {
      final byScore = a.scoreMs.compareTo(b.scoreMs);
      if (byScore != 0) return byScore;
      // Deterministic tie-break: more successes, then name.
      final byWins = b.successes.compareTo(a.successes);
      return byWins != 0
          ? byWins
          : a.history.profileName.compareTo(b.history.profileName);
    });
  if (ranked.isEmpty) {
    return const DynamicSelection(
      chosen: null,
      ranked: [],
      reason: 'Every tested profile failed its last delay tests on this network — no safe pick.',
    );
  }
  final best = ranked.first;
  final h = best.history;
  final reason = best.failures == 0 && best.successes >= config.minSamplesForFullTrust
      ? '${h.profileName} (${h.protocol}/${h.engine}) is the fastest stable on '
          'this network — ${best.successes} good tests, '
          'about ${best.meanMs.round()} ms.'
      : '${h.profileName} (${h.protocol}/${h.engine}) is the best available '
          'on this network — about ${best.meanMs.round()} ms across '
          '${best.successes} good test(s)'
          '${best.failures > 0 ? ', with ${best.failures} failed test(s) counted against it' : ''}.';
  return DynamicSelection(chosen: h, ranked: ranked, reason: reason);
}
