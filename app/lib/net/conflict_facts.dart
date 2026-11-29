/// Build 2159 (B13): the Dart side of the native conflict
/// gatherer — invokes the 'conflictFacts' method on the
/// 'app/android' channel (MainActivity) and maps its answer
/// onto the pure detector's [ConflictFacts].
///
/// The channel is injectable so tests can back it with a
/// mock handler on the same channel name. The native map:
/// {installedKnown: [packageIds], otherVpnActive: bool,
/// alwaysOnOther: bool, lockdown: bool}. The last two are
/// always false from the native side — Android exposes no
/// public API for another app's always-on/lockdown state
/// (build 2159 C9 finding) — and map onto the detector's
/// always-on fields as-is.
library;

import 'package:flutter/services.dart';

import '../xray/conflict_check.dart';

/// The channel the gatherer rides (MainActivity's channel).
const MethodChannel conflictFactsChannel = MethodChannel('app/android');

/// Build 2159 (B13): maps one native 'conflictFacts' answer
/// onto [ConflictFacts]. Pure, so the mapping is testable
/// without a channel. A null/foreign answer is no facts.
ConflictFacts conflictFactsFromNativeMap(Map<dynamic, dynamic>? m) {
  if (m == null) return ConflictFacts.empty;
  final installed = m['installedKnown'];
  return ConflictFacts(
    installedPackages: {
      if (installed is List)
        for (final e in installed)
          if (e is String) e,
    },
    otherVpnTransportActive: m['otherVpnActive'] == true,
    // The native side reports a VPN transport owned by
    // another UID only, so an active transport here is
    // never Ember's own.
    emberOwnsActiveVpn: false,
    alwaysOnVpnEnabled: m['alwaysOnOther'] == true,
    alwaysOnLockdownEnabled: m['lockdown'] == true,
  );
}

/// Build 2159 (B13): gathers the facts and runs the real
/// detector over them. Never throws: a channel failure is
/// no facts, hence no warnings — the warnings are advisory
/// and must never block or break a connect.
Future<List<ConflictWarning>> gatherConflictWarnings({
  MethodChannel channel = conflictFactsChannel,
}) async => detectConflicts(await gatherConflictFacts(channel: channel));

/// Build 2159 (B13): the facts alone, for callers that want
/// them. Never throws (see [gatherConflictWarnings]).
Future<ConflictFacts> gatherConflictFacts({
  MethodChannel channel = conflictFactsChannel,
}) async {
  try {
    final m = await channel.invokeMapMethod<dynamic, dynamic>(
      'conflictFacts',
    );
    return conflictFactsFromNativeMap(m);
  } catch (_) {
    return ConflictFacts.empty;
  }
}
