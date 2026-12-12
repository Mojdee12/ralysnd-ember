import 'dart:async';
import 'dart:io';

import 'package:firefox_vpn/net/network_info.dart';
import 'package:firefox_vpn/xray/fallback_groups.dart';
import 'package:firefox_vpn/xray/method_race.dart';
import 'package:firefox_vpn/xray/shapes.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

// Build 2162 gates — workstream A (items 1, 6, 9).
//
// Item 1 (priority failover): a per-group gate (default off,
// following balancerGroupIds); candidates in STORE LIST ORDER
// via the new ordering functions in fallback_groups.dart —
// _memberOrder's delay order for every other path untouched;
// recovery probes ride the existing state poll (no new Timer).
// Item 6 (parallel method racing): a default-off connect gate;
// at most 4 config-only candidates (watchdog shapes and/or
// Lab candidates), Zapret excluded, winner must answer AND
// hold, one race per connect attempt.
// Item 9 (URL-test "Unknown"): with no network transport,
// testDelay / testAllDelays stamp delayStage='no-network',
// delayFailed=false, start no core and record no outcome.

String _read(String path) => File(path).readAsStringSync();

Profile _p(
  String id,
  String sub, {
  int delayMs = -1,
  String country = '',
}) => Profile(
  id: id,
  protocol: Protocol.vless,
  address: '$id.example.com',
  port: 443,
  uuidOrPassword: 'u-$id',
)..subscriptionId = sub
  ..delayMs = delayMs
  ..exitCountryCode = country;

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('2162 item 1 — priority failover settings', () {
    test('the gate defaults OFF (empty) and round-trips', () {
      final s = XraySettings();
      expect(s.priorityFailoverGroupIds, isEmpty);
      s.priorityFailoverGroupIds = ['sub-a', 'sub-b'];
      final restored = XraySettings.fromJson(s.toJson());
      expect(restored.priorityFailoverGroupIds, ['sub-a', 'sub-b']);
      // A pre-2162 store (no key) keeps the gate off.
      expect(XraySettings.fromJson(const {}).priorityFailoverGroupIds, isEmpty);
    });

    test('the controller gate reads the profile group', () {
      final c = XrayController();
      final p = _p('a', 'sub-a');
      expect(c.priorityFailoverOnFor(p), isFalse);
      c.settings.priorityFailoverGroupIds = ['sub-a'];
      expect(c.priorityFailoverOnFor(p), isTrue);
      expect(c.priorityFailoverOnFor(_p('b', 'sub-b')), isFalse);
    });
  });

  group('2162 item 1 — list-order candidate ordering', () {
    test('priorityFallbackOrder keeps STORE LIST order, not delay order', () {
      // Listed worst-delay first on purpose: delay order
      // would put 'fast' first; list order must not.
      final slow = _p('slow', 'g', delayMs: 900);
      final fast = _p('fast', 'g', delayMs: 10);
      final mid = _p('mid', 'g', delayMs: 100);
      final other = _p('other', 'h', delayMs: 1);
      final all = [slow, fast, mid, other];
      final ordered = priorityFallbackOrder(all: all, current: slow);
      expect(ordered.map((p) => p.id), ['fast', 'mid', 'other']);
      // The pre-2162 ordering of the same set is delay order —
      // _memberOrder's behaviour is unchanged for other paths.
      final legacy = fallbackOrder(all: all, current: slow);
      expect(legacy.map((p) => p.id), ['fast', 'mid', 'other']);
      final legacyMembers = fallbackGroupMembersOf(all, slow);
      expect(legacyMembers.map((p) => p.id), ['fast', 'mid', 'slow']);
    });

    test('priorityFallbackOrder honours cooldown + country exclusion', () {
      final a = _p('a', 'g');
      final b = _p('b', 'g', country: 'IR');
      final c = _p('c', 'g');
      final ordered = priorityFallbackOrder(
        all: [a, b, c],
        current: a,
        coolingDownIds: {'c'},
        excludedCountryCodes: {'IR'},
      );
      expect(ordered, isEmpty);
    });

    test('priorityEarlierMembers: only earlier same-group members, in order', () {
      final a = _p('a', 'g');
      final x = _p('x', 'h');
      final b = _p('b', 'g');
      final cur = _p('cur', 'g');
      final d = _p('d', 'g');
      final all = [a, x, b, cur, d];
      expect(
        priorityEarlierMembers(all, cur).map((p) => p.id),
        ['a', 'b'],
      );
      // The head of the list has nobody to recover to.
      expect(priorityEarlierMembers(all, a), isEmpty);
      // Cooling-down members are never probed for recovery.
      expect(
        priorityEarlierMembers(all, cur, coolingDownIds: {'a'}).map(
          (p) => p.id,
        ),
        ['b'],
      );
      // A profile not in the list has no earlier members.
      expect(priorityEarlierMembers(all, _p('ghost', 'g')), isEmpty);
    });

    test('priorityCandidates on the controller mirrors the pure order', () {
      final c = XrayController();
      final slow = _p('slow', 'g', delayMs: 900);
      final fast = _p('fast', 'g', delayMs: 10);
      c.profiles.addAll([slow, fast]);
      expect(
        c.priorityCandidates(slow).map((p) => p.id),
        ['fast'],
      );
    });

    test('C-2: priorityHead2162 honours the country exclusion', () {
      final excluded = _p('excluded', 'g', country: 'IR');
      final next = _p('next', 'g', country: 'NL');
      final cur = _p('cur', 'g');
      // The excluded member stands FIRST in list order: the
      // original head pick would have made it the head.
      final head = priorityHead2162(
        all: [excluded, next, cur],
        current: cur,
        excludedCountryCodes: {'IR'},
      );
      expect(head?.id, 'next');
      // Without the exclusion the first member is the head.
      expect(
        priorityHead2162(all: [excluded, next, cur], current: cur)?.id,
        'excluded',
      );
      // Cooldown and quarantine are honoured the same way.
      expect(
        priorityHead2162(
          all: [excluded, next, cur],
          current: cur,
          coolingDownIds: {'excluded'},
        )?.id,
        'next',
      );
      final q = _p('q', 'g')..quarantined = true;
      expect(
        priorityHead2162(all: [q, next, cur], current: cur)?.id,
        'next',
      );
      // The current profile may be its own head; other
      // groups never supply one; nobody eligible → null.
      expect(
        priorityHead2162(all: [cur, next], current: cur)?.id,
        'cur',
      );
      expect(
        priorityHead2162(
          all: [next],
          current: cur,
          excludedCountryCodes: {'NL'},
        ),
        isNull,
      );
    });

    test('C-2: the head substitution is gated to the walk path (pins)', () {
      final c = _read('lib/xray/xray_controller.dart');
      // Manual connects (groupWalk false) never substitute.
      expect(
        c.contains('if (groupWalk && p != null && priorityFailoverOnFor(p))'),
        isTrue,
      );
      expect(c.contains('priorityHead2162('), isTrue);
      expect(
        c.contains('excludedCountryCodes: settings.excludedCountries.toSet(),'),
        isTrue,
      );
      // The 2087 contract doc and the head block no longer
      // contradict each other.
      expect(c.contains('NEVER has its tapped profile'), isTrue);
    });
  });

  group('2162 item 1 — recovery tick wiring (source pins)', () {
    test('the recovery probe rides the existing poll; no new Timer', () {
      final c = _read('lib/xray/xray_controller.dart');
      expect(c.contains('unawaited(_priorityRecoveryTick2162());'), isTrue);
      final tickStart = c.indexOf(
        'priority-failover recovery. While a',
      );
      final tickEnd = c.indexOf('Feature #1: keep the fetch proxy', tickStart);
      final tick = c.substring(tickStart, tickEnd);
      expect(tick.contains('Timer('), isFalse);
      expect(tick.contains('priorityEarlierMembers('), isTrue);
      expect(tick.contains('await testDelay(member);'), isTrue);
      // PIN UPDATED by build 2190: the recovery switch is an
      // automatic origin now (stands down during a Lab run).
      expect(
        tick.contains('switchServer(member, automatic: true)'),
        isTrue,
      );
      // The sidecar-busy caveat is stated in the code.
      expect(tick.contains('sidecar-busy'), isTrue);
      // The walk uses list order only in priority mode, and
      // dial racing must not reorder a priority walk.
      expect(c.contains('priorityOn\n          ? priorityCandidates(first)'), isTrue);
      expect(
        c.contains('settings.smartDialRacing && !priorityOn'),
        isTrue,
      );
    });

    test('W-1: the recovery tick is guarded, capped and stands down', () {
      final c = _read('lib/xray/xray_controller.dart');
      final tickStart = c.indexOf('priority-failover recovery. While a');
      final tickEnd = c.indexOf('Feature #1: keep the fetch proxy', tickStart);
      final tick = c.substring(tickStart, tickEnd);
      // The switchServer-refusal fallback cannot throw out
      // of the unawaited tick, and a failed recovery restores
      // the selection to the profile that was connected.
      expect(tick.contains('await _connectSelected();'), isTrue);
      expect(tick.contains('selectedProfileId = current.id;'), isTrue);
      expect(tick.contains('catch (_)'), isTrue);
      // Per-session switch cap, in line with the adaptive
      // watcher's cap of 3.
      expect(tick.contains('_priorityRecoverySwitches2162 >= 3'), isTrue);
      expect(tick.contains('_priorityRecoverySwitches2162++;'), isTrue);
      // The adaptive tick's stand-down conditions are
      // respected: its master switch and a pending
      // auto-reconnect handover both stand recovery down.
      expect(tick.contains('!settings.adaptiveFailover'), isTrue);
      expect(tick.contains('_reconnectTimer != null'), isTrue);
      // The cap budget resets with a new session.
      expect(c.contains('_priorityRecoverySwitches2162 = 0;'), isTrue);
    });

    test('the settings UI carries one priority toggle per group', () {
      final settings = _read('lib/ui/ember/ember_settings.dart');
      // PIN UPDATED by build 2167 (WS4): the toggle label is
      // localized — ARB key emberSettingsPriorityFailover
      // (en 'Priority failover: {name}'), fed sub.name at its
      // call site in ember_settings.dart.
      expect(settings.contains('emberSettingsPriorityFailover'), isTrue);
      expect(settings.contains('(sub.name).toString()'), isTrue);
      expect(settings.contains('s.priorityFailoverGroupIds'), isTrue);
    });
  });

  group('2162 item 6 — parallel method racing', () {
    test('the gate defaults OFF and round-trips', () {
      final s = XraySettings();
      expect(s.methodRacing, isFalse);
      s.methodRacing = true;
      expect(XraySettings.fromJson(s.toJson()).methodRacing, isTrue);
      expect(XraySettings.fromJson(const {}).methodRacing, isFalse);
    });

    test('candidates: shapes first, Lab next, capped at 4, no Zapret', () {
      final p = Profile(
        id: 't',
        protocol: Protocol.vless,
        address: 't.example.com',
        port: 443,
        uuidOrPassword: 'u',
        security: 'tls',
        sni: 't.example.com',
      );
      final candidates = methodRaceCandidates(p);
      expect(candidates.length, methodRaceMaxCandidates);
      expect(methodRaceMaxCandidates, 4);
      expect(
        candidates.map((c) => c.id),
        [shapeFragment, shapeUnsafeCiphers, shapeDialMode, 'af-mirage'],
      );
      expect(candidates.map((c) => c.isShape), [true, true, true, false]);
      expect(
        candidates.any((c) => c.id.startsWith('zap-')),
        isFalse,
        reason: 'Zapret candidates are excluded from parallel chunks',
      );
      // Stock is never raced — the normal connect dials it.
      expect(candidates.any((c) => c.id == shapeStock), isFalse);
    });

    test('the race keeps the first that answers AND holds', () async {
      MethodRaceCandidate cand(String id) => MethodRaceCandidate(
        id: id,
        isShape: true,
        profile: _p(id, 'g'),
      );
      final candidates = [cand('a'), cand('b'), cand('c')];
      final measured = <String>[];
      final winner = await raceMethodCandidates(
        candidates,
        configOf: (c) => c.id,
        measure: (config) async {
          measured.add(config);
          // 'a' never answers; 'b' and 'c' both answer.
          return {'ms': config == 'a' ? -1 : 42};
        },
        endure: (config) async {
          // 'b' answers but does not hold; 'c' holds.
          return config == 'c' ? {'held': 1, 'p0': 42} : {'held': 0};
        },
      );
      expect(winner?.id, 'c');
      expect(winner?.ms, 42);
      // Every candidate was measured exactly once (one chunk,
      // no retry loop).
      expect(measured, ['a', 'b', 'c']);
    });

    test('the race returns null when nothing holds, and for no candidates',
        () async {
      final candidates = [
        MethodRaceCandidate(id: 'a', isShape: true, profile: _p('a', 'g')),
      ];
      expect(
        await raceMethodCandidates(
          candidates,
          configOf: (c) => c.id,
          measure: (config) async => {'ms': 10},
          endure: (config) async => null, // could not confirm
        ),
        isNull,
      );
      expect(
        await raceMethodCandidates(
          const [],
          configOf: (c) => c.id,
          measure: (config) async => {'ms': 10},
          endure: (config) async => {'held': 1},
        ),
        isNull,
      );
    });

    test('the connect fast path is gated (source pins)', () {
      final c = _read('lib/xray/xray_controller.dart');
      expect(c.contains('settings.methodRacing &&'), isTrue);
      expect(c.contains('await _raceMethodCandidates2162(p);'), isTrue);
      expect(c.contains('shapeCache.record(p.id, networkFp, winner.id'), isTrue);
      expect(c.contains('dpiLabMemory.record('), isTrue);
      // Sidecar-served profiles never race.
      expect(c.contains('!servedViaSidecar(p))'), isTrue);
      final settings = _read('lib/ui/ember/ember_settings.dart');
      // PIN UPDATED by build 2167 (WS4): localized — ARB key
      // emberSettingsParallelMethodRacing (en 'Parallel
      // method racing'), used in ember_settings.dart.
      expect(settings.contains('emberSettingsParallelMethodRacing'), isTrue);
      expect(settings.contains('s.methodRacing'), isTrue);
    });

    test('W-2: a loser answering after the win never endurance-runs',
        () async {
      MethodRaceCandidate cand(String id) => MethodRaceCandidate(
        id: id,
        isShape: true,
        profile: _p(id, 'g'),
      );
      final slowMeasure = Completer<Map<String, dynamic>>();
      final endured = <String>[];
      final race = raceMethodCandidates(
        [cand('fast'), cand('slow')],
        configOf: (c) => c.id,
        measure: (config) => config == 'slow'
            ? slowMeasure.future
            : Future.value({'ms': 10}),
        endure: (config) async {
          endured.add(config);
          return {'held': 1};
        },
      );
      final winner = await race;
      expect(winner?.id, 'fast');
      // The loser answers only now — after the race settled.
      slowMeasure.complete({'ms': 5});
      // Let the loser's continuation run.
      await Future<void>.delayed(Duration.zero);
      await Future<void>.delayed(Duration.zero);
      expect(
        endured,
        ['fast'],
        reason:
            'a settled race must not spawn endurance core work '
            'for its losers into the real connect',
      );
    });

    test('N-1: Lab candidates race only when the Lab gate is passed', () {
      final p = Profile(
        id: 't',
        protocol: Protocol.vless,
        address: 't.example.com',
        port: 443,
        uuidOrPassword: 'u',
        security: 'tls',
        sni: 't.example.com',
      );
      final withLab = methodRaceCandidates(p);
      expect(withLab.any((c) => !c.isShape), isTrue);
      final withoutLab = methodRaceCandidates(p, includeLabCandidates: false);
      expect(withoutLab.any((c) => !c.isShape), isFalse);
      expect(withoutLab, isNotEmpty); // shapes still race
      final c = _read('lib/xray/xray_controller.dart');
      expect(
        c.contains('includeLabCandidates: settings.dpiLabEnabled'),
        isTrue,
      );
    });

    test('W-2: the win is recorded at adoption, not before the connect', () {
      final c = _read('lib/xray/xray_controller.dart');
      final raceStart = c.indexOf('_raceMethodCandidates2162(Profile p)');
      final recordStart = c.indexOf(
        'void _recordMethodRaceWin2162',
        raceStart,
      );
      final raceBody = c.substring(raceStart, recordStart);
      expect(
        raceBody.contains('shapeCache.record'),
        isFalse,
        reason: 'recording before the connect poisons the cache on failure',
      );
      expect(raceBody.contains('dpiLabMemory.record'), isFalse);
      // The adoption site records it, inside _connectSelected
      // after the connected id is set.
      expect(c.contains('_recordMethodRaceWin2162(p, racedWin2162);'), isTrue);
      final adoption = c.indexOf('_connectedProfileId = p.id;');
      final recordCall = c.indexOf(
        '_recordMethodRaceWin2162(p, racedWin2162);',
      );
      expect(recordCall, greaterThan(adoption));
    });
  });

  group('2162 item 9 — URL tests while the network is down', () {
    test('networkIsDown2162 claims only the none transport', () {
      expect(networkIsDown2162(NetworkIdentity.none), isTrue);
      expect(
        networkIsDown2162(const NetworkIdentity(transport: 'wifi')),
        isFalse,
      );
      expect(
        networkIsDown2162(const NetworkIdentity(transport: 'mobile')),
        isFalse,
      );
    });

    // C-1 helpers: install a mock 'app/android' handler for
    // the duration of a test.
    void mockChannel(Future<Object?> Function(MethodCall call) handler) {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(
            const MethodChannel('app/android'),
            handler,
          );
      addTearDown(
        () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(const MethodChannel('app/android'), null),
      );
    }

    test('C-1: affirmativeNoNetwork2162 needs an affirmative none', () {
      expect(affirmativeNoNetwork2162({'transport': 'none'}), isTrue);
      expect(affirmativeNoNetwork2162({'transport': 'wifi'}), isFalse);
      expect(affirmativeNoNetwork2162({'ssid': 'Home'}), isFalse);
      expect(affirmativeNoNetwork2162(const {}), isFalse);
      expect(affirmativeNoNetwork2162(null), isFalse);
    });

    test('testDelay stamps no-network on an AFFIRMATIVE none answer',
        () async {
      mockChannel((call) async {
        if (call.method == 'networkInfo') return {'transport': 'none'};
        return null;
      });
      final c = XrayController();
      final p = _p('a', 'g', delayMs: 55);
      final ms = await c.testDelay(p);
      expect(ms, -1);
      expect(p.delayMs, -1);
      expect(p.delayFailed, isFalse);
      expect(p.delayStage, 'no-network');
    });

    test('testAllDelays stamps the whole run no-network at its head',
        () async {
      mockChannel((call) async {
        if (call.method == 'networkInfo') return {'transport': 'none'};
        return null;
      });
      final c = XrayController();
      final a = _p('a', 'g');
      final b = _p('b', 'g');
      c.profiles.addAll([a, b]);
      final cancelled = await c.testAllDelays();
      expect(cancelled, isFalse);
      for (final p in [a, b]) {
        expect(p.delayStage, 'no-network');
        expect(p.delayFailed, isFalse);
        expect(p.delayMs, -1);
      }
      expect(c.scanRunning, isFalse);
    });

    test('C-1: a channel ERROR fails open — the normal test runs', () async {
      mockChannel((call) async {
        throw PlatformException(code: 'broken', message: 'channel down');
      });
      final c = XrayController();
      final p = _p('a', 'g');
      await c.testDelay(p);
      // Not stamped no-network: the measurement path ran and
      // failed honestly against the broken channel.
      expect(p.delayStage, 'core');
      expect(p.delayFailed, isTrue);
    });

    test('C-1: a missing transport key fails open', () async {
      mockChannel((call) async {
        if (call.method == 'networkInfo') return {'ssid': 'Home'};
        return null;
      });
      final c = XrayController();
      final p = _p('a', 'g');
      await c.testDelay(p);
      expect(p.delayStage, 'core');
    });

    test('C-1: a null reply (no handler) fails open', () async {
      // No mock handler at all: the channel answers null —
      // the exact shape that used to stamp everyone Unknown.
      final c = XrayController();
      final p = _p('a', 'g');
      await c.testDelay(p);
      expect(p.delayStage, 'core');
      expect(p.delayFailed, isTrue);
    });

    test('with a transport present the no-network branch stays out',
        () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), (
            call,
          ) async {
            if (call.method == 'networkInfo') {
              return {'transport': 'wifi'};
            }
            return null;
          });
      addTearDown(
        () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(const MethodChannel('app/android'), null),
      );
      final c = XrayController();
      final p = _p('a', 'g');
      await c.testDelay(p);
      // The measurement path ran (and failed honestly against
      // the absent native core) — it was NOT short-circuited
      // as no-network.
      expect(p.delayStage, 'core');
      expect(p.delayFailed, isTrue);
    });

    test('the outcome recorder skips the inconclusive stages (pin)', () {
      final c = _read('lib/xray/xray_controller.dart');
      expect(c.contains("p.delayStage == 'sidecar-busy'"), isTrue);
      expect(c.contains("p.delayStage == 'no-network'"), isTrue);
      // W-4: gateway profiles accrue no evidence either.
      expect(c.contains("p.delayStage == 'gateway-unresolved'"), isTrue);
      // C-1: both delay paths use the fail-open affirmative
      // check, never the raw identity.
      expect(
        c.contains('await NetworkInfoService.noNetworkAffirmed2162()'),
        isTrue,
      );
      expect(c.contains('networkIsDown2162(await'), isFalse);
    });

    test('the row UI renders Unknown beside Failed (source pins)', () {
      // PIN UPDATED by build 2165: the row moved to the
      // shared row file; its state pill is _DensePill.
      final servers = _read('lib/ui/ember/profile_row.dart');
      expect(servers.contains("profile.delayStage == 'no-network'"), isTrue);
      expect(servers.contains("'Unknown'"), isTrue);
      // PIN UPDATED by build 2167 (WS4): the pill text is
      // localized — the _DensePill call now carries ARB key
      // emberProfileRowUnknown (en 'Unknown') in
      // profile_row.dart; the "'Unknown'" pin above still
      // matches the key name itself.
      expect(
        servers.contains(
            '_DensePill(text: AppLocalizations.of(context).emberProfileRowUnknown, color: MapUi.dim)'),
        isTrue,
      );
      final models = _read('lib/xray/xray_models.dart');
      expect(models.contains("'no-network' = the"), isTrue);
    });
  });
}
