/// Build 2180: the Dart side of the `com.ralysnd.ember/arena-race`
/// channel — the Kotlin race (`ArenaRacePlugin`) is the race engine
/// now; this page is UI-only.
///
/// The client hands the race everything it needs in one `arenaStart`
/// call (account + token per call, panels with candidate URIs +
/// prebuilt test-config JSON, sample URI/config, Senpai archive IPs,
/// family verdict, last winner, live SOCKS port) and polls
/// `arenaState` (~750 ms) until the race is done. The token travels
/// per call and is never persisted or echoed back by Kotlin (see
/// build2180-copy-log.md §5/§6).
library;

import 'dart:async';

import 'package:flutter/services.dart';

import '../cloudflare/cloud_account.dart';
import 'arena_models.dart';
import 'arena_engine.dart';
import 'arena_clean_ip.dart';

/// The Kotlin race's state, mapped onto the Dart models the page
/// already draws. `ArenaEntry.fromJson` / `ArenaSession.fromJson`
/// consume the lane/session JSON verbatim (donor `Entry.toJson` /
/// `ArenaSession.toJson` + the `wb` flag stamped per lane).
/// Boundary coercion (B-2180-0): `StandardMethodCodec` delivers every
/// nested map as `Map<Object?, Object?>`, which `is Map<String,
/// dynamic>` rejects. Coerce any map — at any nesting level, maps
/// inside lists included — to `Map<String, dynamic>` with its keys
/// stringified, before any `fromJson`/`fromMap` consumes it.
Object? _coerceChannelValue(Object? value) {
  if (value is Map) {
    return <String, dynamic>{
      for (final e in value.entries)
        e.key.toString(): _coerceChannelValue(e.value),
    };
  }
  if (value is List) {
    return [for (final e in value) _coerceChannelValue(e)];
  }
  return value;
}

Map<String, dynamic>? _coerceChannelMap(Object? value) {
  final coerced = _coerceChannelValue(value);
  return coerced is Map<String, dynamic> ? coerced : null;
}

/// Normalise a Kotlin enum spelling to a Dart enum member name:
/// strip underscores and compare case-insensitively, so
/// `clean_ip`, `cleanIp` and `CLEAN_IP` all match `cleanIp`
/// (B-2180-1), and likewise for lane names.
String _normaliseEnumName(String raw) =>
    raw.replaceAll('_', '').toLowerCase();

class ArenaRaceClientState {
  const ArenaRaceClientState({
    required this.running,
    required this.phase,
    required this.progress,
    required this.lanes,
    this.cleanIp,
    this.cleanNote,
    this.error,
    this.cancelled = false,
    this.familyV4,
    this.familyV6,
    this.session,
    this.account,
  });

  final bool running;
  final ArenaPhase phase;
  final double progress;
  final List<ArenaLaneState> lanes;
  final CleanIpPick? cleanIp;
  final String? cleanNote;
  final String? error;
  final bool cancelled;
  final bool? familyV4;
  final bool? familyV6;
  final ArenaSession? session;

  /// The account as Kotlin left it (donor fields, NO token/email/
  /// studioApiSecret — Dart already holds those). Merge with
  /// [CloudAccount.copyWith] and persist.
  final Map<String, dynamic>? account;

  factory ArenaRaceClientState.fromMap(Map<String, dynamic> m) {
    ArenaPhase phaseOf(String raw) {
      final key = _normaliseEnumName(raw);
      for (final p in ArenaPhase.values) {
        if (p.name.toLowerCase() == key) return p;
      }
      return ArenaPhase.idle;
    }

    ArenaLane laneOf(String raw) {
      final key = _normaliseEnumName(raw);
      for (final l in ArenaLane.values) {
        if (l.name.toLowerCase() == key) return l;
      }
      return ArenaLane.waiting;
    }

    CleanIpPick? pickOf(Object? raw) {
      if (raw is! String || raw.isEmpty) return null;
      return CleanIpPick(
        ip: raw,
        tlsMedianMs: 0,
        spreadMs: 0,
        mbps: null,
        tried: 0,
      );
    }

    final lanesRaw = m['lanes'];
    final lanes = <ArenaLaneState>[];
    if (lanesRaw is List) {
      for (final e in lanesRaw) {
        // B-2180-0: a lane arriving over the channel is
        // Map<Object?, Object?>, not Map<String, dynamic> — coerce
        // instead of skipping it.
        final laneMap = _coerceChannelMap(e);
        if (laneMap == null) continue;
        final entryJson = _coerceChannelMap(laneMap['entry']);
        final entry = entryJson != null
            ? ArenaEntry.fromJson(entryJson)
            : ArenaEntry(
                panelId: laneMap['id'] as String? ?? '',
                name: laneMap['name'] as String? ?? '',
              );
        lanes.add(
          ArenaLaneState(
            panelId: laneMap['id'] as String? ?? '',
            name: laneMap['name'] as String? ?? '',
            lane: laneOf(laneMap['lane'] as String? ?? ''),
            note: laneMap['note'] as String?,
            entry: entry,
          ),
        );
      }
    }
    final sessionMap = _coerceChannelMap(m['session']);
    final accountMap = _coerceChannelMap(m['account']);
    return ArenaRaceClientState(
      running: m['running'] as bool? ?? false,
      phase: phaseOf(m['phase'] as String? ?? ''),
      progress: (m['progress'] as num?)?.toDouble() ?? 0,
      lanes: lanes,
      cleanIp: pickOf(m['cleanIp']),
      cleanNote: m['cleanNote'] as String?,
      error: m['error'] as String?,
      cancelled: m['cancelled'] as bool? ?? false,
      familyV4: m['familyV4'] as bool?,
      familyV6: m['familyV6'] as bool?,
      session: sessionMap != null ? ArenaSession.fromJson(sessionMap) : null,
      account: accountMap,
    );
  }

  ArenaRaceState toRaceState(ArenaMode mode) => ArenaRaceState(
        phase: phase,
        mode: mode,
        lanes: lanes,
        progress: progress,
        session: session,
        error: error,
        cleanIp: cleanIp,
        cleanNote: cleanNote,
      );
}

class ArenaRaceClient {
  ArenaRaceClient([MethodChannel? channel])
      : _channel = channel ??
            const MethodChannel('com.ralysnd.ember/arena-race');

  final MethodChannel _channel;

  /// Start the Kotlin race. [panels] is one entry per panel:
  /// `{code, name, uris, testConfigs, workerBroken}` with
  /// `testConfigs` parallel to `uris` (full test-config JSON per
  /// URI, built by [XrayArenaMeasurer.testConfig]). Returns the
  /// immediate ack (`accepted: true`); the race itself is polled
  /// via [state].
  Future<Map<String, dynamic>> start({
    required CloudAccount account,
    required String mode,
    required String network,
    String? lastWinner,
    bool? familyV4,
    bool? familyV6,
    required bool includeV6,
    required bool preferV6,
    required List<Map<String, dynamic>> panels,
    String? sampleUri,
    String? sampleTestConfig,
    required List<String> archive,
    required int socksPort,
  }) async {
    final raw = await _channel.invokeMethod<Map<dynamic, dynamic>>(
      'arenaStart',
      {
        'account': account.toJson(),
        'mode': mode,
        'network': network,
        'lastWinner': lastWinner,
        'familyV4': familyV4,
        'familyV6': familyV6,
        'includeV6': includeV6,
        'preferV6': preferV6,
        'panels': panels,
        'sampleUri': sampleUri,
        'sampleTestConfig': sampleTestConfig,
        'archive': archive,
        'socksPort': socksPort,
      },
    );
    return raw == null
        ? const {'accepted': false}
        : raw.cast<String, dynamic>();
  }

  /// Stop the race between steps (quiet — the page treats a stop
  /// as a user cancel, not an error).
  Future<void> stop() async {
    await _channel.invokeMethod<void>('arenaStop');
  }

  /// Build 2183 (W-REVIEWFIX L-4): the staleness survey on
  /// demand — the donor refreshes when the race screen
  /// opens, so the page calls this on open (and before the
  /// prep confirm when the open-time survey has not
  /// landed). Bounded 60 s Kotlin-side, cancellable via
  /// `arenaStop` (L-5). Returns the last snapshot's rows
  /// (`storeId` → behind) — empty when no survey has run
  /// yet or nothing is behind. The Dart-side 60 s timeout
  /// matches the Kotlin bound: a missing or wedged plugin
  /// must never hang the page (or a widget test's channel)
  /// forever — a timeout reads as "no survey", and the
  /// race runs on the live versions.
  Future<List<({String storeId, bool behind})>> refresh({
    required CloudAccount account,
  }) async {
    final raw = await _channel
        .invokeMethod<Map<dynamic, dynamic>>(
          'arenaRefresh',
          {'account': account.toJson()},
        )
        .timeout(const Duration(seconds: 60));
    final map = _coerceChannelMap(raw) ?? const {};
    final rowsRaw = map['rows'];
    if (rowsRaw is! List) return const [];
    return [
      for (final e in rowsRaw)
        if (_coerceChannelMap(e) case final m?)
          (
            storeId: m['storeId'] as String? ?? '',
            behind: m['behind'] as bool? ?? false,
          ),
    ];
  }

  /// The polled full state (phase, progress, clean IP, lanes,
  /// session when done, account echo, family verdict).
  Future<ArenaRaceClientState> state() async {
    final raw = await _channel.invokeMethod<Map<dynamic, dynamic>>(
      'arenaState',
    );
    if (raw == null) {
      return const ArenaRaceClientState(
        running: false,
        phase: ArenaPhase.idle,
        progress: 0,
        lanes: [],
      );
    }
    // B-2180-0: coerce the whole channel map (nested maps arrive as
    // Map<Object?, Object?>) before fromMap consumes it.
    return ArenaRaceClientState.fromMap(
      _coerceChannelMap(raw) ?? const {},
    );
  }

  /// The FULL deployer for [panel] (Kotlin, build2180-copy-log.md
  /// §9): re-uploads the current bundle and rebinds the panel's
  /// bindings — the cure for an out-of-band upload (MLM D1) or a
  /// stale script (Nahan). Returns `(error, account)` — the
  /// account as Kotlin left it (merge via `copyWith` + persist).
  Future<({String? error, CloudAccount? account})> deploy(
    CloudAccount account,
    String panel, {
    required int socksPort,
  }) async {
    final raw = await _channel.invokeMethod<Map<dynamic, dynamic>>(
      'arenaDeploy',
      {
        'panel': panel,
        'account': account.toJson(),
        'socksPort': socksPort,
      },
    );
    if (raw == null) {
      return (error: 'No answer from the race plugin.', account: null);
    }
    // B-2180-0: the deploy echo arrives as Map<Object?, Object?> —
    // coerce it before the merge, or the echo never merges.
    final m = _coerceChannelMap(raw) ?? const {};
    final ok = m['ok'] as bool? ?? false;
    if (!ok) {
      return (error: m['message'] as String? ?? 'Deploy failed.', account: null);
    }
    final echo = _coerceChannelMap(m['account']);
    CloudAccount? merged;
    if (echo != null) {
      merged = mergeAccount(account, echo);
    }
    return (error: null, account: merged ?? account);
  }

  /// Merge Kotlin's account echo (donor fields, no secrets) onto
  /// the Dart record. Only keys Kotlin sent AND Dart already has
  /// a field for are merged — Dart-only fields (spider/nova/…)
  /// are untouched, and the token/email/studioApiSecret are never
  /// taken from the echo.
  static CloudAccount mergeAccount(
    CloudAccount base,
    Map<String, dynamic> echo,
  ) {
    String? s(String k) =>
        echo.containsKey(k) ? echo[k] as String? : null;
    int? n(String k) => echo.containsKey(k)
        ? (echo[k] as num?)?.toInt()
        : null;
    bool? b(String k) => echo.containsKey(k) ? echo[k] as bool? : null;
    return base.copyWith(
      status: s('status'),
      workerUrl: s('workerUrl'),
      uuid: s('uuid'),
      trPass: s('trPass'),
      subPath: s('subPath'),
      kvNamespaceId: s('kvNamespaceId'),
      edgWorkerUrl: s('edgWorkerUrl'),
      edgUuid: s('edgUuid'),
      edgAdminPass: s('edgAdminPass'),
      edgKvNamespaceId: s('edgKvNamespaceId'),
      edgStatus: s('edgStatus'),
      nahanWorkerUrl: s('nahanWorkerUrl'),
      nahanDbId: s('nahanDbId'),
      nahanApiRoute: s('nahanApiRoute'),
      nahanMasterKey: s('nahanMasterKey'),
      nahanStatus: s('nahanStatus'),
      mlmWorkerUrl: s('mlmWorkerUrl'),
      mlmDbId: s('mlmDbId'),
      mlmAdminPassword: s('mlmAdminPassword'),
      mlmStatus: s('mlmStatus'),
      bpbVersion: n('bpbVersion'),
      edgVersion: n('edgVersion'),
      nahanVersion: n('nahanVersion'),
      mlmVersion: n('mlmVersion'),
      studioApiRoute: s('studioApiRoute'),
      studioKeyId: s('studioKeyId'),
      studioKeyLabel: s('studioKeyLabel'),
      studioAdopted: b('studioAdopted'),
      studioDoTag: s('studioDoTag'),
      studioStatus: s('studioStatus'),
      studioVersion: n('studioVersion'),
      dnsVersion: n('dnsVersion'),
      relayVersion: n('relayVersion'),
      poolVersion: n('poolVersion'),
      dnsWorkerUrl: s('dnsWorkerUrl'),
      dnsKvNamespaceId: s('dnsKvNamespaceId'),
      dnsStatus: s('dnsStatus'),
      relayWorkerUrl: s('relayWorkerUrl'),
      relayStatus: s('relayStatus'),
      poolWorkerUrl: s('poolWorkerUrl'),
      poolDbId: s('poolDbId'),
      poolKvId: s('poolKvId'),
      poolStatus: s('poolStatus'),
      geminiExitWorkerUrl: s('geminiExitWorkerUrl'),
      geminiExitId: s('geminiExitId'),
      geminiExitPath: s('geminiExitPath'),
      geminiExitDoTag: s('geminiExitDoTag'),
      geminiExitVersion: n('geminiExitVersion'),
      geminiExitStatus: s('geminiExitStatus'),
      gstRelayWorkerUrl: s('gstRelayWorkerUrl'),
      gstRelayStatus: s('gstRelayStatus'),
      isEmailVerified: b('isEmailVerified'),
      hasSubdomain: b('hasSubdomain'),
    );
  }
}
