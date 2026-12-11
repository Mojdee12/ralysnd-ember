/// Subscription update pipeline (build 2183, feature #7 —
/// source: v2rayNG 2.3.15).
///
/// After each refresh, one background task: auto-test the
/// refreshed profiles, auto-delete the dead ones,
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
  });

  /// Profiles delay-tested in this run.
  final int tested;

  /// Dead profiles deleted (tested and failed).
  final int deletedDead;

  /// Duplicate copies removed (first copy kept).
  final int duplicatesRemoved;

  /// Profiles left in the subscription.
  final int kept;

  /// Whether the survivors were sorted by delay.
  final bool sorted;

  /// Profiles in the subscription when the run started
  /// (-1 = the run covered all of them). The run tests at
  /// most [subPipelineTestCap] profiles per refresh, so a
  /// 5,000-config subscription reports "tested 100 of
  /// 5,000" instead of pretending it tested them all.
  final int total;

  /// The one-line report the journal and the subscription
  /// card show.
  String get line {
    final parts = <String>[
      total >= 0 && total != tested
          ? 'tested $tested of $total'
          : 'tested $tested',
      if (deletedDead > 0)
        'deleted $deletedDead dead',
      if (duplicatesRemoved > 0)
        'removed $duplicatesRemoved duplicate${duplicatesRemoved == 1 ? '' : 's'}',
      'kept $kept',
    ];
    return 'Update pipeline: ${parts.join(', ')}'
        '${sorted ? ', sorted by delay' : ''}.';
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

/// The dead of [profiles]: delay-tested and failed
/// ([delayFailed] true). Starred profiles are never dead
/// here — a star is the user's explicit keep, and the
/// pipeline reports them as kept instead of deleting a
/// favourite on one bad test. When [testedIds] is given,
/// only profiles in it count: a stale failure from an
/// earlier run must not delete a profile this run never
/// tested.
List<Profile> deadProfiles(
  List<Profile> profiles, {
  Set<String>? testedIds,
}) => [
  for (final p in profiles)
    if (p.delayFailed &&
        !p.starred &&
        (testedIds == null || testedIds.contains(p.id)))
      p,
];

/// The pipeline's pure decision over already-tested
/// profiles: dedupe, drop the dead, sort the survivors.
/// [dedupe] false keeps every copy (the pre-2183 refresh
/// behaviour) while still testing, deleting dead and
/// sorting. [testedIds] bounds the dead-pick to the
/// profiles this run actually tested (see [deadProfiles]).
({List<Profile> survivors, SubPipelineReport report})
planSubscriptionPipeline(
  List<Profile> profiles, {
  bool dedupe = true,
  Set<String>? testedIds,
  int total = -1,
}) {
  final deduped = dedupe
      ? dedupeProfiles(profiles)
      : (kept: List<Profile>.of(profiles), removed: <Profile>[]);
  final dead = deadProfiles(deduped.kept, testedIds: testedIds);
  final deadIds = {for (final p in dead) p.id};
  final survivors = sortProfilesByDelay([
    for (final p in deduped.kept)
      if (!deadIds.contains(p.id)) p,
  ]);
  return (
    survivors: survivors,
    report: SubPipelineReport(
      tested: testedIds?.length ?? profiles.length,
      deletedDead: dead.length,
      duplicatesRemoved: deduped.removed.length,
      kept: survivors.length,
      sorted: true,
      total: total,
    ),
  );
}
