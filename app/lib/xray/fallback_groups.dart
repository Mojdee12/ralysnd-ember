/// Fallback groups (build 2035, Iran-priority queue item 2a).
///
/// A group is the set of profiles that came from one subscription;
/// hand-added profiles (no subscription) form one group of their
/// own. The servers page already groups by subscription, so the
/// fallback group is the group the user already sees — no separate
/// group management to learn, and a subscription refresh keeps the
/// group in sync for free (new profiles join, deleted ones leave).
///
/// The rule, Hiddify's semantics: when a config dies or fails to
/// connect, try the group's members in order and skip one that
/// failed for a while. Tested members go first (fastest first),
/// untested members are last-resort candidates (they may work —
/// the old adaptive failover never tried them at all), and once
/// the group is exhausted the rest of the list is tried in the
/// same order. This file is pure (no platform, no I/O) so the
/// ordering is unit-testable without a device or a core.

import 'wg_conf.dart' show wgGroupKey;
import 'xray_models.dart';

/// A member that failed is skipped for this long: long enough to
/// stop the flapping the old failover could do (straight back onto
/// the config that just died), short enough that a member that
/// recovers rejoins the group on its own.
const fallbackCooldown = Duration(minutes: 10);


/// The members of [current]'s group, in display order: tested
/// members first by delay (fastest first), then untested members
/// in list order. Includes [current] itself and members the core
/// cannot run (the card shows them as unavailable, not hidden).
List<Profile> fallbackGroupMembersOf(List<Profile> all, Profile current) {
  final members = all
      .where((p) => p.subscriptionId == current.subscriptionId)
      .toList();
  members.sort(_memberOrder);
  return members;
}

/// Ordered failover candidates for [current]: its group first,
/// then every other profile, each section tested-by-delay first
/// and untested last. Excludes [current] itself, profiles no
/// engine can run (none today — every parsed protocol is
/// served: the sidecar protocols became connectable in build
/// 2075, AnyTLS in build 2089), members in [coolingDownIds],
/// 2075, feature item 16 — profiles whose observed exit
/// country is in [excludedCountryCodes] (automatic selection
/// never picks them; a manual tap still can).
/// Build 2171 (L-2): the excluded-country comparison
/// normalizes BOTH sides — the profile's country is
/// uppercased at each site, so the excluded set is too
/// (imported settings may carry lowercase entries).
Set<String> upperCountrySet(Set<String> codes) =>
    {for (final c in codes) c.toUpperCase()};

List<Profile> fallbackOrder({
  required List<Profile> all,
  required Profile current,
  Set<String> coolingDownIds = const {},
  Set<String> excludedCountryCodes = const {},
}) {
  final excludedCountryCodes2171 = upperCountrySet(excludedCountryCodes);
  bool eligible(Profile p) =>
      p.id != current.id &&
      p.protocol.connectable &&
      !coolingDownIds.contains(p.id) &&
      !(p.exitCountryCode.isNotEmpty &&
          excludedCountryCodes2171.contains(p.exitCountryCode.toUpperCase()));
  final group = all
      .where((p) => p.subscriptionId == current.subscriptionId && eligible(p))
      .toList()
    ..sort(_memberOrder);
  final rest = all
      .where((p) => p.subscriptionId != current.subscriptionId && eligible(p))
      .toList()
    ..sort(_memberOrder);
  return [...group, ...rest];
}

/// Build 2162 (item 1): priority failover candidates for
/// [current] — the same eligibility as [fallbackOrder] (group
/// first, then the rest; current itself, unconnectable,
/// cooling-down and excluded-country members out) but ordered
/// by STORE LIST ORDER (the order of [all]) in both sections,
/// never by measured delay. [_memberOrder] is deliberately
/// untouched: every pre-2162 path keeps its delay order, and
/// this ordering applies only where the priority-failover
/// gate names [current]'s group.
List<Profile> priorityFallbackOrder({
  required List<Profile> all,
  required Profile current,
  Set<String> coolingDownIds = const {},
  Set<String> excludedCountryCodes = const {},
}) {
  final excludedCountryCodes2171 = upperCountrySet(excludedCountryCodes);
  bool eligible(Profile p) =>
      p.id != current.id &&
      p.protocol.connectable &&
      !coolingDownIds.contains(p.id) &&
      !(p.exitCountryCode.isNotEmpty &&
          excludedCountryCodes2171.contains(p.exitCountryCode.toUpperCase()));
  // `where` preserves the store order of [all]; no sort runs.
  final group = all
      .where((p) => p.subscriptionId == current.subscriptionId && eligible(p))
      .toList();
  final rest = all
      .where((p) => p.subscriptionId != current.subscriptionId && eligible(p))
      .toList();
  return [...group, ...rest];
}

/// Build 2162 (item 1), fix round (C-2): the priority HEAD
/// for [current]'s group — the first member in store list
/// order that may be connected to automatically. Eligibility
/// is EXACTLY [priorityFallbackOrder]'s (connectable, not
/// quarantined, not cooling down, and — the fix — NOT in
/// [excludedCountryCodes]: the original head pick skipped the
/// country exclusion its sibling functions honour, so a
/// member whose exit country the user excluded could be made
/// the head and connected to). [current] itself is eligible
/// (it may BE the head); null when no member qualifies.
Profile? priorityHead2162({
  required List<Profile> all,
  required Profile current,
  Set<String> coolingDownIds = const {},
  Set<String> excludedCountryCodes = const {},
}) {
  final excludedCountryCodes2171 = upperCountrySet(excludedCountryCodes);
  for (final p in all) {
    if (p.subscriptionId != current.subscriptionId) continue;
    if (!p.protocol.connectable) continue;
    if (p.quarantined) continue;
    if (coolingDownIds.contains(p.id)) continue;
    if (p.exitCountryCode.isNotEmpty &&
        excludedCountryCodes2171.contains(p.exitCountryCode.toUpperCase())) {
      continue;
    }
    return p;
  }
  return null;
}

/// Build 2162 (item 1): the members of [current]'s own group
/// that stand EARLIER than [current] in store list order, in
/// that order — the recovery probe set for priority failover:
/// while a later member carries the session, only these can
/// win the session back. Eligibility mirrors
/// [priorityFallbackOrder]'s group section (connectable, not
/// cooling down, not country-excluded); [current] itself is
/// never in the result.
List<Profile> priorityEarlierMembers(
  List<Profile> all,
  Profile current, {
  Set<String> coolingDownIds = const {},
  Set<String> excludedCountryCodes = const {},
}) {
  final currentIndex = all.indexWhere((p) => p.id == current.id);
  final excludedCountryCodes2171 = upperCountrySet(excludedCountryCodes);
  if (currentIndex < 0) return const [];
  return all
      .take(currentIndex)
      .where(
        (p) =>
            p.subscriptionId == current.subscriptionId &&
            p.protocol.connectable &&
            !coolingDownIds.contains(p.id) &&
            !(p.exitCountryCode.isNotEmpty &&
                excludedCountryCodes2171.contains(p.exitCountryCode.toUpperCase())),
      )
      .toList();
}

/// The WireGuard peer group of [current]: every WireGuard
/// profile sharing its group key (the peers of one imported
/// .conf — see wgGroupKey), in list order, [current]
/// included (build 2106, journey audit F-03).
List<Profile> wgPeerGroupOf(List<Profile> all, Profile current) => all
    .where(
      (p) =>
          p.protocol == Protocol.wireguard &&
          wgGroupKey(p) == wgGroupKey(current),
    )
    .toList();

/// The peer a "switch server" step takes from [current]:
/// the NEXT member of its WireGuard peer group, cyclically
/// — repeated switches walk the whole group instead of
/// oscillating between the first two peers (build 2106,
/// verification iteration 1, L3: taking the first candidate
/// every time cycles A↔B in any group of three or more).
/// Null when the group has no other member.
Profile? nextWgPeer(List<Profile> all, Profile current) {
  final group = wgPeerGroupOf(all, current);
  if (group.length < 2) return null;
  final i = group.indexWhere((p) => p.id == current.id);
  if (i < 0) return null;
  return group[(i + 1) % group.length];
}

/// Tested members sort by delay; untested members (delayMs < 0)
/// sort after every tested one, in list order (a stable sort
/// keeps their relative order). A member whose last test failed
/// still has delayMs < 0, so it lands here too — it is a
/// last-resort candidate, not a first pick.
int _memberOrder(Profile a, Profile b) {
  final ad = a.delayMs < 0 ? 1 << 30 : a.delayMs;
  final bd = b.delayMs < 0 ? 1 << 30 : b.delayMs;
  return ad.compareTo(bd);
}
