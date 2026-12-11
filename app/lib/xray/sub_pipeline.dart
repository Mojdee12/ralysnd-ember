/// Subscription update pipeline (build 2183, feature #7 —
/// source: v2rayNG 2.3.15).
///
/// After each refresh, one background task: auto-test the
/// refreshed profiles, confirmation-retest the failures,
/// auto-delete only the twice-failed dead ones,
/// auto-sort the survivors by delay, and dedupe the fetch
/// (keep one copy, count the rest). The whole pipeline is
/// gated by XraySettings.subPipelineEnabled — DEFAULT OFF.
/// Off, a refresh behaves exactly as before (duplicates
/// kept and journaled, dead profiles kept, list order
/// untouched).
///
/// Pure half: dedupe / sort / dead-pick / report. The
/// controller runs the delay tests (its own testDelay) and
/// applies the result; see
/// [XrayController.runSubscriptionPipeline].
library;

import 'profile_codec.dart';
import 'xray_models.dart';

/// What one pipeline run did, per subscription — journaled
/// once and kept on the subscription as its last report.
class SubPipelineReport {
  const SubPipelineReport({
    required this.tested,
    required this.deletedDead,
    required this.duplicatesRemoved,
    required this.kept,
    required this.sorted,
    this.total = -1,
    this.confirmationRetests = 0,
    this.arrivedMidRun = 0,
    this.goneMidRun = 0,
  });

  /// Profiles delay-tested in this run.
  final int tested;

  /// Dead profiles deleted (tested and failed).
  final int deletedDead;

  /// Duplicate copies removed (first copy kept).
  final int duplicatesRemoved;

  /// Profiles left in the subscription after the run,
  /// including any that arrived mid-run and were left
  /// untouched ([arrivedMidRun]) — the count the user
  /// actually sees, never just the pipeline's survivors.
  final int kept;

  /// Whether the survivors were sorted by delay.
  final bool sorted;

  /// First-pass failures that got a confirmation retest
  /// (build 2184, Low 2). A profile is deleted only when
  /// BOTH tests fail, so the report names the retests
  /// instead of letting "tested N" hide the second pass.
  final int confirmationRetests;

  /// Profiles in the subscription when the run started
  /// (-1 = the run covered all of them). The run tests at
  /// most [subPipelineTestCap] profiles per refresh, so a
  /// 5,000-config subscription reports "tested 100 of
  /// 5,000" instead of pretending it tested them all.
  final int total;

  /// Profiles that entered the subscription while the run
  /// was testing (build 2184, adversarial M-c). The run
  /// holds no evidence about them, so they are neither
  /// deduped, sorted nor deleted — and the report says so
  /// instead of letting [kept] silently outgrow [total].
  final int arrivedMidRun;

  /// Snapshot profiles no longer in the subscription when
  /// the run applied (removed, replaced or moved mid-run).
  /// They are not resurrected and not counted as deleted
  /// by the pipeline; the report names them so a kept
  /// count below [total] is never a silent removal.
  final int goneMidRun;

  /// The one-line report the journal and the subscription
  /// card show.
  String get line {
    final parts = <String>[
      total >= 0 && total != tested
          ? 'tested $tested of $total'
          : 'tested $tested',
      if (confirmationRetests > 0)
        'confirmation-retested $confirmationRetests failed',
      if (deletedDead > 0) 'deleted $deletedDead dead',
      if (duplicatesRemoved > 0)
        'removed $duplicatesRemoved duplicate${duplicatesRemoved == 1 ? '' : 's'}',
      'kept $kept',
    ];
    final notes = <String>[
      if (arrivedMidRun > 0)
        '$arrivedMidRun arrived during the run and '
            '${arrivedMidRun == 1 ? 'was' : 'were'} left untouched',
      if (goneMidRun > 0)
        '$goneMidRun from the start of the run '
            '${goneMidRun == 1 ? 'was' : 'were'} no longer '
            'in the subscription',
    ];
    return 'Update pipeline: ${parts.join(', ')}'
        '${sorted ? ', sorted by delay' : ''}'
        '${notes.isEmpty ? '' : '; ${notes.join('; ')}'}.';
  }
}

/// The per-refresh auto-test cap: a subscription refresh
/// must never turn into a full delay sweep of thousands of
/// configs. The first [subPipelineTestCap] profiles (list
/// order) are tested; the rest keep their last results and
/// are never deleted as dead.
const int subPipelineTestCap = 100;

/// Dedupe [profiles] by identity (protocol + server +
/// credentials — [profileIdentityLink]): the first copy of
/// each identity is kept, later copies are returned as the
/// removed set. The count is the report, never silent.
/// Build 2183 (W-REVIEWFIX B-1): a star on a LATER copy
/// survives on the kept copy — a starred duplicate is the
/// user's explicit keep, and dropping it because it is not
/// first in list order would delete a favourite's star.
({List<Profile> kept, List<Profile> removed}) dedupeProfiles(
  List<Profile> profiles,
) {
  final keptByIdentity = <String, Profile>{};
  final kept = <Profile>[];
  final removed = <Profile>[];
  for (final p in profiles) {
    final first = keptByIdentity[profileIdentityLink(p)];
    if (first == null) {
      keptByIdentity[profileIdentityLink(p)] = p;
      kept.add(p);
    } else {
      if (p.starred && !first.starred) first.starred = true;
      removed.add(p);
    }
  }
  return (kept: kept, removed: removed);
}

/// Sorts a copy of [profiles] by delay, fastest first.
/// Untested profiles (delayMs < 0) sort after every tested
/// one, in their existing relative order.
List<Profile> sortProfilesByDelay(List<Profile> profiles) {
  final sorted = List<Profile>.of(profiles);
  sorted.sort((a, b) {
    final ad = a.delayMs < 0 ? 1 << 30 : a.delayMs;
    final bd = b.delayMs < 0 ? 1 << 30 : b.delayMs;
    return ad.compareTo(bd);
  });
  return sorted;
}

/// Whether [profiles] holds the very object [p] — object
/// identity, never id equality. Two profiles can carry
/// the same id (a damaged or hand-edited subscription);
/// evidence about one twin is not evidence about the
/// other (build 2184, adversarial M-c).
bool _containsIdentical(List<Profile> profiles, Profile p) =>
    profiles.any((other) => identical(other, p));

/// The dead of [profiles]: delay-tested, failed, AND
/// confirmed by a second consecutive failure (build 2184,
/// Low 2 — one transient failure must never delete a
/// profile). Without confirmation evidence NOTHING is
/// dead here, so a caller that only ran one pass cannot
/// delete on single-test evidence. Starred profiles are
/// never dead here — a star is the user's explicit keep.
///
/// Evidence is object-identity based when
/// [testedProfiles] / [confirmedDeadProfiles] are given
/// (the controller's path): only the very objects this
/// run tested and confirmation-retested can be dead, so
/// a same-id twin — starred or merely untested — is
/// never condemned by its twin's failures. The id sets
/// remain for callers that only have ids; when both
/// forms are given, the identity form wins.
List<Profile> deadProfiles(
  List<Profile> profiles, {
  Set<String>? testedIds,
  Set<String>? confirmedDeadIds,
  List<Profile>? testedProfiles,
  List<Profile>? confirmedDeadProfiles,
}) => [
  for (final p in profiles)
    if (p.delayFailed &&
        !p.starred &&
        (confirmedDeadProfiles != null
            ? _containsIdentical(confirmedDeadProfiles, p)
            : (confirmedDeadIds?.contains(p.id) ?? false)) &&
        (testedProfiles != null
            ? _containsIdentical(testedProfiles, p)
            : (testedIds == null || testedIds.contains(p.id))))
      p,
];

/// The pipeline's pure decision over already-tested
/// profiles: dedupe, drop the dead, sort the survivors.
/// [dedupe] false keeps every copy (the pre-2183 refresh
/// behaviour) while still testing, deleting dead and
/// sorting. The tested/confirmed evidence bounds the
/// dead-pick to the profiles this run actually tested
/// and confirmation-retested (see [deadProfiles]) — a
/// single failed test deletes nothing.
///
/// [profiles] must be the run's snapshot intersection
/// (see [pipelineSnapshotIntersection]), never the live
/// subscription list: a profile that arrived mid-run
/// holds no evidence from this run and must not be
/// deduped, sorted or deleted here. [arrivedMidRun] /
/// [goneMidRun] only feed the report — [arrivedMidRun]
/// profiles stay in the subscription untouched, so they
/// count toward the report's kept total.
({List<Profile> survivors, SubPipelineReport report}) planSubscriptionPipeline(
  List<Profile> profiles, {
  bool dedupe = true,
  Set<String>? testedIds,
  Set<String>? confirmedDeadIds,
  List<Profile>? testedProfiles,
  List<Profile>? confirmedDeadProfiles,
  int confirmationRetests = 0,
  int total = -1,
  int arrivedMidRun = 0,
  int goneMidRun = 0,
}) {
  final deduped = dedupe
      ? dedupeProfiles(profiles)
      : (kept: List<Profile>.of(profiles), removed: <Profile>[]);
  final dead = deadProfiles(
    deduped.kept,
    testedIds: testedIds,
    confirmedDeadIds: confirmedDeadIds,
    testedProfiles: testedProfiles,
    confirmedDeadProfiles: confirmedDeadProfiles,
  );
  // Survivor removal is object-identity based, never an
  // id set (adversarial M-c): a starred profile sharing
  // the confirmed-dead twin's id was excluded from the
  // dead-pick by its star, and an id-set filter here
  // deleted it anyway — silently, uncounted.
  final survivors = sortProfilesByDelay([
    for (final p in deduped.kept)
      if (!_containsIdentical(dead, p)) p,
  ]);
  return (
    survivors: survivors,
    report: SubPipelineReport(
      // Identity evidence counts objects, so two tested
      // profiles sharing one id still report as two.
      tested: testedProfiles?.length ?? testedIds?.length ?? profiles.length,
      deletedDead: dead.length,
      duplicatesRemoved: deduped.removed.length,
      kept: survivors.length + arrivedMidRun,
      // With no survivors placed (empty intersection —
      // every snapshot profile replaced mid-run — or all
      // of them dead/deduped away) nothing the user can
      // see was sorted; the report must not claim it was.
      sorted: survivors.isNotEmpty,
      total: total,
      confirmationRetests: confirmationRetests,
      arrivedMidRun: arrivedMidRun,
      goneMidRun: goneMidRun,
    ),
  );
}

/// Splits the live subscription membership at apply time
/// against the run-start [snapshot] (build 2184,
/// adversarial M-c). Matching is by object identity with
/// multiplicity, never by id: a refresh landing mid-run
/// replaces profile objects under the same ids, and the
/// replacement is an arrival this run holds no evidence
/// about, not the tested profile.
///
/// - `intersection`: snapshot objects still in the
///   subscription, in snapshot order — the only profiles
///   the plan may dedupe, sort or delete.
/// - `arrived`: current members that were not in the
///   snapshot, in current order — left untouched.
/// - `gone`: snapshot occurrences no longer present —
///   never resurrected, never counted as pipeline
///   deletions.
({List<Profile> intersection, List<Profile> arrived, int gone})
pipelineSnapshotIntersection({
  required List<Profile> snapshot,
  required List<Profile> current,
}) {
  final remaining = List<Profile>.of(current);
  final intersection = <Profile>[];
  for (final p in snapshot) {
    final index = remaining.indexWhere((c) => identical(c, p));
    if (index < 0) continue;
    intersection.add(p);
    remaining.removeAt(index);
  }
  return (
    intersection: intersection,
    arrived: remaining,
    gone: snapshot.length - intersection.length,
  );
}

/// Applies [survivors] to the full profile list [all]
/// without touching anything outside the snapshot
/// [intersection] (adversarial M-c). The intersection's
/// slots in [all] are refilled with the survivors in
/// order and any leftover slots collapse; every other
/// profile — mid-run arrivals, other subscriptions,
/// loose profiles, snapshot members moved out mid-run —
/// keeps its object, its relative order and its place
/// among its neighbours. The old apply removed every
/// member of the subscription and reinserted the plan's
/// survivors as one block, which deduped/sorted/deleted
/// arrivals on stale evidence and destroyed interleaving.
List<Profile> applyPipelineSurvivors({
  required List<Profile> all,
  required List<Profile> intersection,
  required List<Profile> survivors,
}) {
  final slots = List<Profile>.of(intersection);
  final pending = List<Profile>.of(survivors);
  final next = <Profile>[];
  for (final p in all) {
    final slot = slots.indexWhere((s) => identical(s, p));
    if (slot < 0) {
      next.add(p);
      continue;
    }
    slots.removeAt(slot);
    if (pending.isNotEmpty) next.add(pending.removeAt(0));
  }
  // Defensive: a survivor whose slot vanished between the
  // intersection and here (no await separates them in the
  // controller) is appended rather than lost.
  next.addAll(pending);
  return next;
}
