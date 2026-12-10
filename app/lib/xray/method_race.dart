/// Parallel method racing (build 2162, item 6 — the narrowed
/// honest form of Mullvad's parallel anti-censorship racing).
///
/// The literal form — several live tunnels at once — is
/// impossible here: there is one VPN slot, one XrayPlatform
/// session and singleton sidecars on fixed ports. What CAN be
/// raced honestly is the throwaway-core measurement the DPI
/// Lab already uses (build 2147's race precedent): up to
/// [methodRaceMaxCandidates] config-only candidates are probed
/// in parallel through throwaway cores, the first that answers
/// AND holds (the endurance qualification, not a bare answer)
/// wins, and the caller then runs the ONE normal connect with
/// the winner.
///
/// Candidates are the watchdog shapes for the profile
/// (shapes.dart) and the DPI Lab candidates for it
/// (dpi_lab.dart), de-duplicated by id in that order. Zapret
/// candidates are EXCLUDED: they need the desync proxy process
/// started per candidate, so they are not config-only and
/// cannot race in parallel chunks. Sidecar-served profiles
/// never reach this module (the caller gates them out): their
/// dialer is a sidecar process, not a config.
///
/// This file is pure: the measurement and endurance functions
/// are injected, so the bound and the winner rule are
/// unit-testable without a platform channel.

import 'dart:async';

import 'dpi_lab.dart';
import 'shapes.dart';
import 'xray_models.dart';
import 'zapret_args.dart';

/// The race bound (build 2162, OPT-4): at most this many
/// candidates, in ONE parallel chunk, once per connect
/// attempt. No retry loop lives here or in the caller.
const methodRaceMaxCandidates = 4;

/// One raceable candidate: [id] is the shape id (shapes.dart)
/// or the DPI Lab candidate id that produced [profile];
/// [isShape] says which namespace the id belongs to, so the
/// caller records the win in the right memory (shape cache
/// for shapes, Lab memory for Lab candidates). [ms] is the
/// winning quick-round delay, filled in by the race.
class MethodRaceCandidate {
  MethodRaceCandidate({
    required this.id,
    required this.isShape,
    required this.profile,
    this.ms = -1,
  });

  final String id;
  final bool isShape;
  final Profile profile;
  int ms;
}

/// The candidates worth racing for [p], in race order: the
/// watchdog shapes after stock (stock is what the normal
/// connect dials anyway — racing it would grade the baseline
/// twice), then the Lab candidates for [p] that are not
/// already in the list. Zapret candidates are excluded (see
/// the file header). Capped at [methodRaceMaxCandidates].
///
/// Build 2181 (W-XRAY): Lab candidates that ARE shape
/// transforms (s0–s3 — profileWithCandidate delegates to
/// profileWithShape for them) are skipped: racing them
/// would grade the identical config twice and file the win
/// in the wrong memory. The dedup key is namespaced
/// ('shape:' / 'lab:') so a future Lab id that happens to
/// equal a shape id is judged on its own namespace, not
/// dropped by the shape's entry.
///
/// Fix round (N-1): Lab candidates are included ONLY when
/// [includeLabCandidates] is true — the caller passes the
/// profile's DPI Lab gate (settings.dpiLabEnabled). Racing
/// Lab candidates while the Lab is off used to write wins
/// into dpiLabMemory for a feature the user never enabled,
/// which a later Lab opt-in would trust as if a Lab sweep
/// had produced them. Shapes race regardless: the shape
/// cache is the watchdog's own always-on machinery.
List<MethodRaceCandidate> methodRaceCandidates(
  Profile p, {
  bool includeLabCandidates = true,
}) {
  final out = <MethodRaceCandidate>[];
  // Build 2181 (W-XRAY): the dedup key is namespaced —
  // a Lab candidate id that happens to equal a shape id
  // (or the stock id) is a different candidate in a
  // different memory, and must not be dropped by the
  // shape's entry. Before this the single `seen` set
  // keyed on the bare id, so such a Lab candidate never
  // raced and a later Lab opt-in could never trust it.
  final seen = <String>{'shape:$shapeStock'};
  for (final shapeId in shapesFor(p)) {
    if (!seen.add('shape:$shapeId')) continue;
    out.add(
      MethodRaceCandidate(
        id: shapeId,
        isShape: true,
        profile: profileWithShape(p, shapeId),
      ),
    );
  }
  if (!includeLabCandidates) {
    return out.take(methodRaceMaxCandidates).toList();
  }
  for (final candidate in dpiLabCandidatesFor(p)) {
    if (isZapretCandidate(candidate.id)) continue;
    // Build 2181 (W-XRAY): a Lab candidate whose id is a
    // shape id (s0–s3) IS that shape's transform
    // (profileWithCandidate delegates to profileWithShape
    // for them) — racing it would grade the identical
    // config twice and file the win in the wrong memory.
    // The shape half of the race already covers it.
    if (seen.contains('shape:${candidate.id}')) continue;
    if (!seen.add('lab:${candidate.id}')) continue;
    out.add(
      MethodRaceCandidate(
        id: candidate.id,
        isShape: false,
        profile: profileWithCandidate(p, candidate.id),
      ),
    );
  }
  return out.take(methodRaceMaxCandidates).toList();
}

/// One candidate's quick measurement: the test config in, the
/// measureDelayEx-shaped verdict map out ({'ms': …}).
typedef MethodRaceMeasure = Future<Map<String, dynamic>> Function(String config);

/// One candidate's endurance qualification: the test config
/// in, the endurance map out ({'held': 1} when the session
/// held), or null when the check could not run.
typedef MethodRaceEndure = Future<Map<String, int>?> Function(String config);

/// Races [candidates] in ONE parallel chunk: every candidate
/// is measured at once, each that answers is endurance-checked
/// (the _escalateShape rule — a bare answer proves nothing on
/// a filtered network), and the FIRST candidate to answer and
/// hold wins. Returns null when no candidate holds (every
/// probe failed, froze, or could not be confirmed).
///
/// Loser bound (fix round W-2): there is NO platform seam to
/// cancel a throwaway-core measurement already in flight —
/// a MethodChannel call cannot be recalled, and the native
/// tester owns its process until its own timeout kills it
/// (XrayTester kills the instance in its finally; one
/// measure is bounded by its rounds × the caller's
/// per-request timeout). What Dart CAN and now DOES stop is
/// the escalation: once the race has settled, a loser that
/// answers late never proceeds into [endure] — no further
/// core work is spawned for a race that is already decided,
/// so losers cannot endurance-test into the real connect.
/// A loser still inside [measure] when the winner lands is
/// bounded by that one in-flight measurement's own timeout,
/// and nothing else.
Future<MethodRaceCandidate?> raceMethodCandidates(
  List<MethodRaceCandidate> candidates, {
  required String Function(MethodRaceCandidate candidate) configOf,
  required MethodRaceMeasure measure,
  required MethodRaceEndure endure,
}) async {
  if (candidates.isEmpty) return null;
  final completer = Completer<MethodRaceCandidate?>();
  var pending = candidates.length;
  void settle(MethodRaceCandidate? winner) {
    if (winner != null && !completer.isCompleted) {
      completer.complete(winner);
    }
    if (--pending == 0 && !completer.isCompleted) {
      completer.complete(null);
    }
  }

  for (final candidate in candidates) {
    unawaited(() async {
      MethodRaceCandidate? winner;
      try {
        final config = configOf(candidate);
        final measured = await measure(config);
        final msRaw = measured['ms'];
        final ms = msRaw is num && msRaw.isFinite ? msRaw.toInt() : -1;
        // W-2: the race already has a winner — this loser
        // must not spawn endurance core work after the
        // caller has moved on to the real connect.
        if (ms >= 0 && !completer.isCompleted) {
          final held = await endure(config);
          if (held != null && held['held'] == 1) {
            candidate.ms = ms;
            winner = candidate;
          }
        }
      } catch (_) {
        // A candidate whose probe throws grades as a loss;
        // it never aborts the race for the others.
        winner = null;
      }
      settle(winner);
    }());
  }
  return completer.future;
}
