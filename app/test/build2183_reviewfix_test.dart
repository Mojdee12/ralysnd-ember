// Build 2183 (W-REVIEWFIX) — regression locks for the
// adversarial review's Blocker + Mediums + Lows.
//
// B-1: the subscription pipeline shared the manual scan's
// `_scanCancel` flag and never claimed `scanRunning`, so a
// Stop mid-pipeline still deleted with `testedIds` = all of
// `toTest` — profiles never re-tested this run but carrying
// a stale `delayFailed=true` were deleted as "dead". The
// pipeline now runs on its own flag, claims `scanRunning`,
// builds `testedIds` only from profiles `testDelay`
// actually completed, and deletes nothing when stopped.
// A starred duplicate's star also survives dedup on the
// kept copy.
// M-1: a failed `retryWithLoweredMtu` reconnect must leave
// no lowered-MTU override armed for the next connect.
// M-2: the freeze finding reports the freeze POINT
// (stall-since), not the session age at detection.
// M-3: verbose logs left ON by a previous run are OFF after
// app start / settings load, without opening Logs.
// M-5: the automatic live-tunnel probe runs at most once
// per session (the owner's manual Run Check still re-probes
// on every tap).
// L-2: Home reads days-left from the pinned clock, like
// Accounts; `quotaLowAt` is the same seam for the low
// warning.
// M-4 is pinned by source (the two global sweeps are gone,
// the automatic 2147 sweep still runs from its own tick);
// L-1/L-3/L-4/L-5/L-6/L-7/L-8 are pinned by source + the
// suites named in the progress entry.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/core/core_api.dart';
import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/ui/logs_page.dart';
import 'package:firefox_vpn/xray/session_freeze.dart';
import 'package:firefox_vpn/xray/sub_pipeline.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';

String _dartSrc(String rel) => File('lib/$rel').readAsStringSync();

Profile _profile({
  String id = 'p1',
  String sub = 's1',
  // IP-literal on purpose: the controller tests drive
  // `testDelay` / `connect`, whose config build does a
  // real DNS lookup for a hostname — a literal returns
  // at once, a name would burn 3 s + 6 s per profile.
  String address = '10.0.0.1',
  int delayMs = -1,
  bool delayFailed = false,
  bool starred = false,
}) => Profile(
  id: id,
  protocol: Protocol.vless,
  name: id,
  address: address,
  port: 443,
  uuidOrPassword: '00000000-0000-4000-8000-000000000000',
  network: 'tcp',
  security: 'tls',
  subscriptionId: sub,
  delayMs: delayMs,
  delayFailed: delayFailed,
  starred: starred,
);

XrayController _controllerWithMocks({
  int measureDelayMs = 0,
  int measureMs = -1,
}) {
  final controller = XrayController();
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), (call) async {
        switch (call.method) {
          case 'xrayMeasureDelayEx':
            if (measureDelayMs > 0) {
              await Future<void>.delayed(
                Duration(milliseconds: measureDelayMs),
              );
            }
            return {'ms': measureMs, 'ip': '', 'countryCode': ''};
          default:
            return null;
        }
      });
  return controller;
}

void _clearMocks() {
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), null);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('W-REVIEWFIX B-1 — pipeline never deletes untested or stopped profiles', () {
    tearDown(_clearMocks);

    test('pure: a stopped run (nothing tested) deletes nothing', () {
      final stale = _profile(id: 'stale', address: '10.0.0.1', delayFailed: true);
      final dead = _profile(id: 'dead', address: '10.0.0.2', delayFailed: true);
      // testedIds EMPTY — the funnel reached nobody (Stop
      // landed before the first completion).
      final plan = planSubscriptionPipeline(
        [stale, dead],
        testedIds: {},
        total: 2,
      );
      expect(plan.survivors.map((p) => p.id), ['stale', 'dead']);
      expect(plan.report.deletedDead, 0);
      expect(plan.report.line, contains('tested 0 of 2'));
    });

    test('pure: a stale failure never tested this run is NOT deleted', () {
      final testedDead = _profile(
        id: 'tested-dead',
        address: '10.0.0.1',
        delayFailed: true,
      );
      final staleDead = _profile(
        id: 'stale-dead',
        address: '10.0.0.2',
        delayFailed: true,
      );
      final alive = _profile(id: 'alive', address: '10.0.0.3', delayMs: 40);
      final plan = planSubscriptionPipeline(
        [testedDead, staleDead, alive],
        testedIds: {'tested-dead', 'alive'},
        // Build 2184 (Low 2): 'tested-dead' also failed
        // its confirmation retest; the stale one was
        // never tested, so it cannot be confirmed either.
        confirmedDeadIds: {'tested-dead'},
        total: 3,
      );
      expect(
        plan.survivors.map((p) => p.id),
        ['alive', 'stale-dead'],
      );
      expect(plan.report.deletedDead, 1);
    });

    test('pure: a starred duplicate keeps its star on the kept copy', () {
      final first = _profile(id: 'a', address: '10.0.0.1');
      final starredCopy = _profile(
        id: 'a2',
        address: '10.0.0.1',
        starred: true,
      );
      final result = dedupeProfiles([first, starredCopy]);
      expect(result.kept.map((p) => p.id), ['a']);
      expect(result.kept.first.starred, isTrue);
      expect(result.removed.map((p) => p.id), ['a2']);
    });

    test('pure: star transfer does not unstar a starred first copy', () {
      final first = _profile(
        id: 'a',
        address: '10.0.0.1',
        starred: true,
      );
      final copy = _profile(id: 'a2', address: '10.0.0.1');
      final result = dedupeProfiles([first, copy]);
      expect(result.kept.first.starred, isTrue);
    });

    test('wiring: pipeline owns its cancel flag and claims scanRunning', () {
      final src = _dartSrc('xray/xray_controller.dart');
      // Pipeline-owned flag (never the manual scan's
      // `_scanCancel`, which the pipeline used to reset).
      expect(src.contains('_pipelineCancel = false;'), isTrue);
      expect(src.contains('cancelled: () => _pipelineCancel'), isTrue);
      // The run claims scanRunning, so no manual scan can
      // start inside it.
      expect(
        src.contains('scanRunning = true;\n    final testedProfiles'),
        isTrue,
      );
      // Tested evidence is built ONLY from completions, and
      // holds the tested OBJECTS (build 2184, adversarial
      // M-c) — never an id set a same-id twin could inherit.
      expect(src.contains('testedProfiles.add(p);'), isTrue);
      expect(src.contains('final testedIds'), isFalse);
      expect(src.contains('confirmedDeadIds'), isFalse);
      // The run snapshots members at start and plans only
      // the snapshot intersection at apply time.
      expect(src.contains('final snapshot = profilesOf(sub);'), isTrue);
      expect(src.contains('pipelineSnapshotIntersection('), isTrue);
      expect(src.contains('applyPipelineSurvivors('), isTrue);
      // A stop mid-run returns before any deletion.
      expect(src.contains('if (_pipelineCancel) {'), isTrue);
      // The user's Stop cancels the pipeline too.
      expect(src.contains('_pipelineCancel = true;'), isTrue);
      // The pipeline never resets the manual scan's flag.
      expect(src.contains('_scanCancel = false;\n    await _funnelPool(toTest'), isFalse);
    });

    test('controller: Stop mid-pipeline deletes nothing', () async {
      final controller = _controllerWithMocks(measureDelayMs: 300);
      addTearDown(controller.dispose);
      final sub = Subscription(id: 's1');
      controller.subscriptions.add(sub);
      for (var i = 0; i < 6; i++) {
        controller.profiles.add(_profile(id: 'p$i', address: '10.0.0.${i + 1}'));
      }
      // A stale failure from an earlier run, never reached
      // before the Stop lands.
      controller.profiles.add(
        _profile(id: 'stale', address: '10.0.1.1', delayFailed: true),
      );
      final run = controller.runSubscriptionPipelineForTest(sub);
      // The funnel is 4 wide with 300 ms tests; stop well
      // before the first completion.
      await Future<void>.delayed(const Duration(milliseconds: 100));
      controller.stopTestAll();
      await run;
      expect(
        controller.profiles.map((p) => p.id),
        ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'stale'],
      );
      expect(controller.profiles.last.delayFailed, isTrue);
      expect(sub.lastPipelineReport, isEmpty);
    });

    test('controller: a stale failure past the 100-cap is NOT deleted', () async {
      final controller = _controllerWithMocks();
      addTearDown(controller.dispose);
      final sub = Subscription(id: 's1');
      controller.subscriptions.add(sub);
      for (var i = 0; i < 100; i++) {
        controller.profiles.add(_profile(id: 'p$i', address: '10.0.0.${i + 1}'));
      }
      // 101st profile: stale failure, never reached — the
      // cap is 100, so this run tests p0..p99 only.
      controller.profiles.add(
        _profile(id: 'stale', address: '10.0.1.1', delayFailed: true),
      );
      await controller.runSubscriptionPipelineForTest(sub);
      expect(controller.profiles.map((p) => p.id), ['stale']);
      expect(controller.profiles.first.delayFailed, isTrue);
      expect(sub.lastPipelineReport, contains('tested 100 of 101'));
      expect(sub.lastPipelineReport, contains('deleted 100 dead'));
    });
  });

  group('W-REVIEWFIX M-1 — lowered-MTU retry never leaks', () {
    tearDown(_clearMocks);

    test('a failed retryWithLoweredMtu reconnect leaves no override armed', () async {
      final controller = _controllerWithMocks();
      addTearDown(controller.dispose);
      final profile = _profile(id: 'p1');
      controller.profiles.add(profile);
      controller.select(profile);
      controller.state = const XrayState(
        running: true,
        name: 'p1',
        sinceMs: 1111,
        upBytes: 0,
        downBytes: 0,
      );
      // A live session for the retry to disconnect from:
      // the reconnect then fails (no core in the test env),
      // which used to leave the override armed for the next
      // unrelated connect.
      await expectLater(
        controller.retryWithLoweredMtu(),
        throwsA(anything),
      );
      expect(controller.mtuRetryOverrideForTest, 0);
    });

    test('wiring: connect takes the override into a local and clears it', () {
      final src = _dartSrc('xray/xray_controller.dart');
      expect(
        src.contains('final mtuRetryOverride = _mtuRetryOverride;'),
        isTrue,
      );
      expect(src.contains('if (mtuRetryOverride > 0) {'), isTrue);
    });
  });

  group('W-REVIEWFIX M-2 — freeze finding reports the freeze point', () {
    test('a session healthy for 10 min then frozen 6 s reports 606 s, not 612', () {
      final finding = diagnoseSessionFreeze(
        connectedAtMs: 0,
        // Downlink went flat 10 min in; detected 6 s later.
        stallSinceMs: 600000,
        uplinkAdvanced: true,
        downlinkFlat: true,
        stallSeconds: 6,
        currentMtu: 1500,
      );
      expect(finding, isNotNull);
      expect(finding!.frozeAfterSeconds, 600);
      expect(finding.title, 'Session froze after 600 s');
    });

    test('the call site feeds the stall clock, not the detection clock', () {
      final src = _dartSrc('xray/xray_controller.dart');
      expect(src.contains('stallSinceMs: _wdStallSinceMs'), isTrue);
      expect(src.contains('nowMs: nowMs,'), isFalse);
      // Real measured values, not hardcoded `true`.
      expect(src.contains('uplinkAdvanced: uplinkAdvanced'), isTrue);
      expect(src.contains('downlinkFlat: downlinkFlat'), isTrue);
    });
  });

  group('W-REVIEWFIX M-3 — verbose logs reset at app start', () {
    test('verbose ON from a previous run is OFF after the startup reset', () async {
      // `flutter_test` intercepts every HttpClient (all
      // requests answer 400); this test needs a REAL
      // loopback core, so the override is lifted. (Dart
      // 3.13 keeps only the `HttpOverrides.global` setter,
      // so it cannot be saved/restored — it stays lifted
      // for the rest of this file, which uses no other
      // HttpClient; test files run in separate processes,
      // so nothing else is affected.)
      HttpOverrides.global = null;
      // A fake loopback core: settings say verbose is ON;
      // the PUT is captured to prove the reset wrote OFF.
      var savedVerbose = true;
      var puts = 0;
      final server = await HttpServer.bind('127.0.0.1', 0);
      addTearDown(() => server.close(force: true));
      server.listen((request) async {
        final body = await utf8.decoder.bind(request).join();
        if (request.method == 'GET' &&
            request.uri.path == '/api/settings') {
          request.response
            ..statusCode = 200
            ..headers.contentType = ContentType.json
            ..write(jsonEncode({
              'config': {
                'logging': {'verbose': true},
              },
            }))
            ..close();
        } else if (request.method == 'PUT' &&
            request.uri.path == '/api/settings') {
          puts++;
          final decoded = jsonDecode(body) as Map<String, dynamic>;
          final config = decoded['config'] as Map<String, dynamic>;
          final logging = config['logging'] as Map<String, dynamic>;
          savedVerbose = logging['verbose'] as bool;
          request.response
            ..statusCode = 200
            ..headers.contentType = ContentType.json
            ..write('{}')
            ..close();
        } else {
          request.response
            ..statusCode = 200
            ..headers.contentType = ContentType.json
            ..write('{}')
            ..close();
        }
      });
      final core = CoreController(
        () async => CoreApi(
          CoreEndpoint(
            Uri.parse('http://127.0.0.1:${server.port}'),
            '',
          ),
        ),
      );
      addTearDown(core.dispose);
      // Connect the controller (the app-start path does this
      // via start() → refresh()).
      await core.refresh();
      // The app-start entry point — no Logs page is opened.
      expect(await LogsPage.resetVerboseLogsAtStartup(core), isTrue);
      expect(savedVerbose, isFalse);
      expect(puts, 1);
      // Once per run: a second call is a no-op.
      expect(await LogsPage.resetVerboseLogsAtStartup(core), isFalse);
      expect(puts, 1);
    });

    test('wiring: both app entries schedule the startup reset', () {
      final main = _dartSrc('main.dart');
      expect(
        main.contains('LogsPage.scheduleVerboseLogsResetAtStartup(core)'),
        isTrue,
      );
      expect(
        main.split('scheduleVerboseLogsResetAtStartup').length - 1,
        2,
      );
    });
  });

  group('W-REVIEWFIX M-5 — automatic probe runs once per session', () {
    test('wiring: the automatic call sites latch once per session', () {
      final src = _dartSrc('xray/xray_controller.dart');
      expect(src.contains('_liveProbeAutoRunFor'), isTrue);
      expect(
        src.contains('runLiveDomainProbe(oncePerSession: true)'),
        isTrue,
      );
      // Two automatic sites (re-proof + adoption-proof);
      // the owner's manual Run Check stays unlatch­ed.
      expect(
        'runLiveDomainProbe(oncePerSession: true)'.allMatches(src).length,
        2,
      );
    });

    test('controller: an automatic probe runs once per session, a manual one re-runs', () async {
      final controller = _controllerWithMocks();
      addTearDown(controller.dispose);
      // Build 2184 (Low-7): automatic diagnostics are
      // DEFAULT OFF now — this lock covers the ON
      // behaviour (the OFF gate is locked in
      // build2184_lows4578_test.dart).
      controller.settings.autoFreezeDiagnostics = true;
      controller.state = const XrayState(
        running: true,
        name: 'p1',
        sinceMs: 7777,
        upBytes: 0,
        downBytes: 0,
      );
      var probes = 0;
      Future<int> probe(int port, String host) async {
        probes++;
        return 40;
      }

      final first = await controller.runLiveDomainProbe(
        probe: probe,
        oncePerSession: true,
      );
      expect(first.length, 4);
      expect(probes, 4);
      // Same session, automatic again: no-op.
      final second = await controller.runLiveDomainProbe(
        probe: probe,
        oncePerSession: true,
      );
      expect(second, isEmpty);
      expect(probes, 4);
      // The owner's manual Run Check: re-probes.
      final manual = await controller.runLiveDomainProbe(probe: probe);
      expect(manual.length, 4);
      expect(probes, 8);
    });
  });

  group('W-REVIEWFIX M-4 — no Ping All / Test All anywhere', () {
    test('the Settings sweep row and the WARP Ping All are gone', () {
      final settings = _dartSrc('ui/ember/ember_settings.dart');
      expect(settings.contains('emberSettingsRunPingSweepNow'), isFalse);
      // The row's own call is gone; the automatic sweep's
      // driver (named in the comment left behind) is not
      // the row and stays.
      expect(settings.contains('await xray.runPingSweep()'), isFalse);
      final warp = _dartSrc('ui/ember/warp_country_page.dart');
      expect(warp.contains('_pingAll()'), isFalse);
      expect(warp.contains('warpCountryPingAll'), isFalse);
      // Per-country ping survives (single-item action).
      expect(warp.contains('_pingCountry('), isTrue);
      expect(warp.contains('startPing(country:'), isTrue);
    });

    test('the automatic 2147 sweep still runs from its own tick', () {
      final src = _dartSrc('xray/xray_controller.dart');
      // The housekeeping tick — NOT the removed Settings
      // row — drives the automatic sweep.
      expect(src.contains('await runPingSweep();'), isTrue);
      expect(src.contains('_housekeepingTick2147'), isTrue);
      expect(src.contains('settings.pingSweepEnabled'), isTrue);
    });

    test('the removed l10n keys are gone from every locale', () {
      final localizations = _dartSrc('l10n/app_localizations.dart');
      expect(localizations.contains('emberSettingsRunPingSweepNow'), isFalse);
      expect(
        localizations.contains('emberSettingsDelayTestsEveryConfig'),
        isFalse,
      );
      expect(localizations.contains('emberSettingsTestedAnsweredCut'), isFalse);
      expect(localizations.contains('warpCountryPingAll'), isFalse);
    });
  });

  group('W-REVIEWFIX L-2 — Home reads the pinned clock', () {
    test('days-left and the low warning use the explicit clock', () {
      final home = _dartSrc('ui/ember/ember_home.dart');
      expect(home.contains('sub.remainingDaysAt(xray.nowForUi())'), isTrue);
      // The old live-`now` reads are gone (the `At`
      // spelling above is the pinned one — the substring
      // check must exclude it).
      expect(home.contains('latDigits(sub.remainingDays))'), isFalse);
      expect(home.contains('sub.remainingDays >= 0'), isFalse);
      final models = _dartSrc('xray/xray_models.dart');
      expect(models.contains('bool quotaLowAt(DateTime now)'), isTrue);
      expect(models.contains('bool get quotaLow => quotaLowAt(DateTime.now());'), isTrue);
      // The pinned math: 20 days left at the pinned instant.
      final sub = Subscription(id: 's1')
        ..expireEpochSec =
            DateTime.utc(2027, 1, 1).millisecondsSinceEpoch ~/ 1000;
      expect(
        sub.remainingDaysAt(DateTime.utc(2026, 12, 12)),
        20,
      );
      expect(sub.quotaLowAt(DateTime.utc(2026, 12, 12)), isFalse);
      expect(sub.quotaLowAt(DateTime.utc(2026, 12, 30)), isTrue);
    });
  });

  group('W-REVIEWFIX residual — proof waits die with the session', () {
    test('the unexpected-death path cancels proof waits', () {
      final src = _dartSrc('xray/xray_controller.dart');
      // The refreshState dead branch (session ended on its
      // own) cancels the waits before clearing the
      // expectation — the proof no longer polls into the
      // next session until its window ends.
      final deadBranch = src.indexOf('The session ended on its own:');
      expect(deadBranch, isNot(-1));
      final cancel = src.indexOf('_cancelProofWait();', deadBranch);
      expect(cancel, isNot(-1));
      expect(cancel - deadBranch, lessThan(3000));
    });
  });

  group('W-REVIEWFIX L-8 — dead OpenVPN pingAll is gone', () {
    test('no pingAll method and no pinging field remain', () {
      final ctrl = _dartSrc('openvpn/openvpn_controller.dart');
      expect(ctrl.contains('pingAll()'), isFalse);
      expect(ctrl.contains('bool pinging'), isFalse);
      // Per-row ping survives.
      expect(ctrl.contains('pingProfile('), isTrue);
    });
  });

  group('W-REVIEWFIX L-1/L-3/L-6/L-7 — small pins', () {
    test('the uTLS dropdown label wraps instead of truncating', () {
      final editor = _dartSrc('ui/ember/profile_editor.dart');
      expect(editor.contains('maxLines: 2,'), isTrue);
    });

    test('the prep confirm lists planned UPDATEs', () {
      final arena = _dartSrc('ui/ember/arena_page.dart');
      expect(arena.contains("Text('\${p.name} — Update'"), isTrue);
      expect(arena.contains('_confirmPrep(missing, updates)'), isTrue);
      expect(arena.contains('if (missing.isNotEmpty || updates.isNotEmpty)'), isTrue);
    });

    test('the Arena page refreshes the survey on open', () {
      final arena = _dartSrc('ui/ember/arena_page.dart');
      expect(arena.contains('_refreshSurveyEarly()'), isTrue);
      final client = _dartSrc('arena/arena_race_client.dart');
      expect(client.contains("'arenaRefresh'"), isTrue);
    });

    test('the gate script names the 2183 AAR', () {
      final script = File('../scripts/check-2182-gomobile.sh')
          .readAsStringSync();
      expect(script.contains('recorded 2183 AAR'), isTrue);
      expect(script.contains('recorded 2182 AAR'), isFalse);
    });
  });
}
