// Build 2184 — strict-analysis Lows 2, 3 and 6.
//
// Low 2: the subscription pipeline deleted a profile on a
// SINGLE failed delay test. A first-pass failure is now
// only a candidate: it is confirmation-retested and
// deleted solely on a second consecutive failure (starred
// profiles are never deleted and never retested; the
// 100-cap, testedIds integrity and cancel-deletes-nothing
// semantics are unchanged).
//
// Low 3: a throw inside the pipeline funnel escaped the
// unawaited refresh-path call unjournaled. The funnel is
// now exception-wrapped (journal + subscription report,
// nothing deleted on partial evidence) and scanRunning /
// cancel / progress state reset in a finally on every
// path — no stuck scan.
//
// Adversarial M-c: the apply phase re-planned over the
// LIVE subscription list, so a profile arriving mid-run
// was deduped/sorted/deleted on evidence it never gave,
// and survivor removal by id set silently deleted a
// starred profile sharing the confirmed-dead twin's id.
// The run now snapshots member objects at start, plans
// only the snapshot intersection, slot-fills survivors
// around untouched arrivals, and all evidence/removal is
// object-identity based.
//
// Low 6: the per-subscription ping summary keyed solely
// on lastPingMs and could read "Not tested yet" over rows
// already showing latencies. It now derives from the same
// stored delayMs/delayFailed the rows render, scoped to
// the group (no global Ping All anywhere in this).
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/core/core_api.dart';
import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/ember_accounts.dart';
import 'package:firefox_vpn/xray/sub_pipeline.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

Profile _profile({
  required String id,
  String address = '10.9.1.1',
  int delayMs = -1,
  bool delayFailed = false,
  bool starred = false,
  String sub = 's1',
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

/// Scripts xrayMeasureDelayEx outcomes per profile address:
/// each address maps to a queue of ms results (-1 = fail),
/// consumed in call order; the last value repeats. [delays]
/// optionally slows a given (address, call-index) down, for
/// the cancel-during-retest lock.
class _Script {
  _Script(this.outcomes, {this.delays = const {}});
  final Map<String, List<int>> outcomes;
  final Map<String, Duration> delays;
  final Map<String, int> calls = {};

  void install() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('app/android'), (
          call,
        ) async {
          if (call.method != 'xrayMeasureDelayEx') return null;
          final config = (call.arguments as Map)['config'] as String;
          for (final address in outcomes.keys) {
            if (!config.contains(address)) continue;
            final index = calls[address] ?? 0;
            calls[address] = index + 1;
            final delay = delays['$address#$index'];
            if (delay != null) await Future<void>.delayed(delay);
            final queue = outcomes[address]!;
            final ms = queue[index < queue.length ? index : queue.length - 1];
            return {'ms': ms, 'ip': '', 'countryCode': ''};
          }
          return {'ms': -1, 'ip': '', 'countryCode': ''};
        });
  }
}

void _clearMocks() {
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), null);
}

/// A controller whose testDelay throws on demand — the
/// funnel-exception path (in production: testDelay's
/// sidecar teardown in its finally).
class _ThrowingXray extends XrayController {
  bool throwOnTest = true;

  @override
  Future<int> testDelay(Profile p, {bool bulk = false}) async {
    if (throwOnTest) {
      throw StateError('boom vless://secret@10.9.9.9');
    }
    p.delayMs = 25;
    p.delayFailed = false;
    p.delayStage = 'core';
    return 25;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Low 2 — pure plan: one failure never deletes', () {
    test('single failed test (no confirmation) survives', () {
      final flaky = _profile(id: 'flaky', delayFailed: true);
      final plan = planSubscriptionPipeline(
        [flaky],
        testedIds: {'flaky'},
        total: 1,
      );
      expect(plan.survivors.map((p) => p.id), ['flaky']);
      expect(plan.report.deletedDead, 0);
    });

    test('second consecutive failure deletes; starred survives', () {
      final dead = _profile(id: 'dead', address: '10.9.2.2', delayFailed: true);
      final starred = _profile(
        id: 'star',
        address: '10.9.3.3',
        delayFailed: true,
        starred: true,
      );
      final plan = planSubscriptionPipeline(
        [dead, starred],
        testedIds: {'dead', 'star'},
        confirmedDeadIds: {'dead', 'star'},
        confirmationRetests: 2,
        total: 2,
      );
      expect(plan.survivors.map((p) => p.id), ['star']);
      expect(plan.report.deletedDead, 1);
      expect(plan.report.line, contains('confirmation-retested 2 failed'));
      expect(plan.report.line, contains('deleted 1 dead'));
    });

    test('confirmed id never tested this run survives (stale evidence)', () {
      final stale = _profile(id: 'stale', delayFailed: true);
      final plan = planSubscriptionPipeline(
        [stale],
        testedIds: const {},
        confirmedDeadIds: {'stale'},
        total: 1,
      );
      expect(plan.survivors.map((p) => p.id), ['stale']);
      expect(plan.report.deletedDead, 0);
    });
  });

  group('Low 2 — controller: confirmation retest', () {
    tearDown(_clearMocks);

    test('fail then pass on retest: kept, with the retest delay', () async {
      final script = _Script({
        '10.9.1.1': [-1, 42],
        '10.9.2.2': [30],
      })..install();
      final controller = XrayController();
      addTearDown(controller.dispose);
      final sub = Subscription(id: 's1', name: 'Sub');
      controller.subscriptions.add(sub);
      controller.profiles.addAll([
        _profile(id: 'flaky', address: '10.9.1.1'),
        _profile(id: 'alive', address: '10.9.2.2'),
      ]);
      await controller.runSubscriptionPipelineForTest(sub);
      expect(
        controller.profiles.map((p) => p.id),
        containsAll(['flaky', 'alive']),
      );
      expect(
        controller.profiles.firstWhere((p) => p.id == 'flaky').delayMs,
        42,
      );
      expect(script.calls['10.9.1.1'], 2, reason: 'exactly one retest');
      expect(script.calls['10.9.2.2'], 1, reason: 'alive is not retested');
      expect(sub.lastPipelineReport, contains('confirmation-retested 1'));
      expect(sub.lastPipelineReport, isNot(contains('deleted')));
      expect(controller.scanRunning, isFalse);
    });

    test(
      'fail twice deletes; starred fails once, is kept, not retested',
      () async {
        final script = _Script({
          '10.9.1.1': [-1, -1],
          '10.9.2.2': [-1, -1],
          '10.9.3.3': [50],
        })..install();
        final controller = XrayController();
        addTearDown(controller.dispose);
        final sub = Subscription(id: 's1', name: 'Sub');
        controller.subscriptions.add(sub);
        controller.profiles.addAll([
          _profile(id: 'dead', address: '10.9.1.1'),
          _profile(id: 'star', address: '10.9.2.2', starred: true),
          _profile(id: 'alive', address: '10.9.3.3'),
        ]);
        await controller.runSubscriptionPipelineForTest(sub);
        expect(controller.profiles.map((p) => p.id), ['alive', 'star']);
        expect(script.calls['10.9.1.1'], 2);
        expect(script.calls['10.9.2.2'], 1, reason: 'starred never retested');
        expect(sub.lastPipelineReport, contains('tested 3'));
        expect(sub.lastPipelineReport, contains('deleted 1 dead'));
        expect(controller.scanRunning, isFalse);
        expect(controller.scanPhase, isEmpty);
        expect(controller.scanDone, 0);
        expect(controller.scanTotal, 0);
      },
    );

    test('stop during the confirmation retest deletes nothing', () async {
      final script = _Script(
        {
          '10.9.1.1': [-1, -1],
        },
        delays: {'10.9.1.1#1': const Duration(milliseconds: 400)},
      )..install();
      final controller = XrayController();
      addTearDown(controller.dispose);
      final sub = Subscription(id: 's1', name: 'Sub');
      controller.subscriptions.add(sub);
      controller.profiles.add(_profile(id: 'dead', address: '10.9.1.1'));
      final run = controller.runSubscriptionPipelineForTest(sub);
      // Wait until the retest is actually in flight, then stop.
      while ((script.calls['10.9.1.1'] ?? 0) < 2) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
      controller.stopTestAll();
      await run;
      expect(controller.profiles.map((p) => p.id), ['dead']);
      expect(controller.scanRunning, isFalse);
      expect(
        controller.diagnostics.entries.map((e) => e.text).join('\n'),
        contains('update pipeline stopped — nothing deleted'),
      );
    });
  });

  group('Low 3 — funnel exception: journaled, no delete, state reset', () {
    tearDown(_clearMocks);

    test('throw deletes nothing, journals type only, scan resets, '
        'next run works', () async {
      final controller = _ThrowingXray();
      addTearDown(controller.dispose);
      final sub = Subscription(id: 's1', name: 'Sub');
      controller.subscriptions.add(sub);
      // A stale failure riding along: partial evidence from
      // the throwing run must not delete it either.
      controller.profiles.addAll([
        _profile(id: 'a', address: '10.9.1.1'),
        _profile(id: 'stale', address: '10.9.2.2', delayFailed: true),
      ]);
      await controller.runSubscriptionPipelineForTest(sub);
      expect(controller.profiles.map((p) => p.id), ['a', 'stale']);
      expect(controller.scanRunning, isFalse);
      expect(controller.scanPhase, isEmpty);
      expect(controller.scanDone, 0);
      expect(controller.scanTotal, 0);
      expect(controller.scanAlive, 0);
      expect(
        sub.lastPipelineReport,
        'Update pipeline failed — nothing deleted.',
      );
      final journal = controller.diagnostics.entries
          .map((e) => e.text)
          .join('\n');
      expect(journal, contains('update pipeline failed (StateError)'));
      expect(journal, contains('nothing deleted'));
      expect(
        journal,
        isNot(contains('secret')),
        reason: 'exception messages can carry credentials',
      );
      // Cancel/scan state really reset: a fresh run proceeds.
      controller.throwOnTest = false;
      await controller.runSubscriptionPipelineForTest(sub);
      expect(controller.profiles.map((p) => p.id), containsAll(['a', 'stale']));
      expect(sub.lastPipelineReport, contains('tested 2'));
      expect(controller.scanRunning, isFalse);
    });
  });

  group('Low 6 — ping summary derives from the rows', () {
    final l = lookupAppLocalizations(const Locale('en'));

    test('tested rows, no recorded ping: Best from rows, not '
        '"Not tested yet"', () {
      final text = pingSummaryText(
        l,
        '',
        -1,
        0,
        profiles: [
          _profile(id: 'slow', address: '10.9.1.1', delayMs: 132),
          _profile(id: 'fast', address: '10.9.2.2', delayMs: 64),
          _profile(id: 'mid', address: '10.9.3.3', delayMs: 86),
        ],
      );
      expect(text, contains('Best: fast · 64 ms'));
      expect(text, contains('3 of 3 tested nodes working'));
      expect(text, isNot(contains('Not tested yet')));
      expect(text, isNot(contains('Last ping')));
    });

    test('only failed rows, no recorded ping: honest count', () {
      final text = pingSummaryText(
        l,
        '',
        -1,
        0,
        profiles: [
          _profile(id: 'a', delayFailed: true),
          _profile(id: 'b', address: '10.9.2.2', delayFailed: true),
        ],
      );
      expect(text, contains('0 of 2 tested nodes working'));
      expect(text, isNot(contains('Not tested yet')));
    });

    test('nothing tested anywhere: still "Not tested yet"', () {
      expect(
        pingSummaryText(l, '', -1, 0, profiles: [_profile(id: 'a')]),
        'Not tested yet',
      );
      expect(
        pingSummaryText(l, '', -1, 0, profiles: const []),
        'Not tested yet',
      );
    });

    test('recorded ping: Last ping kept, Best follows the rows, '
        'stale stored best dropped', () {
      final text = pingSummaryText(
        l,
        'gone-profile',
        10,
        DateTime.now().millisecondsSinceEpoch,
        profiles: [_profile(id: 'here', delayMs: 90)],
      );
      expect(text, contains('Best: here · 90 ms'));
      expect(text, contains('Last ping:'));
      expect(text, isNot(contains('gone-profile')));
    });

    test('recorded ping but rows cleared: Last ping only, no fake Best', () {
      final text = pingSummaryText(
        l,
        'gone-profile',
        10,
        DateTime.now().millisecondsSinceEpoch,
        profiles: [_profile(id: 'a')],
      );
      expect(text, contains('Last ping:'));
      expect(text, isNot(contains('Best:')));
      expect(text, isNot(contains('Not tested yet')));
    });

    test('wiring: both call sites pass their own group profiles', () {
      final accounts = File('lib/ui/ember/ember_accounts.dart')
          .readAsStringSync();
      final servers = File('lib/ui/ember/ember_servers.dart')
          .readAsStringSync();
      expect(accounts, contains('profiles: profiles,'));
      expect(servers, contains('profiles: xray.profilesOf(selSubF),'));
      expect(servers, contains('profiles: xray.looseProfiles,'));
    });

    testWidgets('Accounts band: summary matches tested rows '
        'with no recorded ping', (tester) async {
      tester.view.physicalSize = const Size(412, 915);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final xray = XrayController();
      addTearDown(xray.dispose);
      final sub = Subscription(
        id: 'sub-a',
        name: 'Alpha Sub',
        url: 'https://a.example.com/sub',
      );
      xray.subscriptions = [sub];
      xray.profiles = [
        _profile(id: 'a1', address: '10.9.1.1', delayMs: 86, sub: 'sub-a')
          ..name = 'Alpha One',
        _profile(id: 'a2', address: '10.9.2.2', delayMs: 64, sub: 'sub-a')
          ..name = 'Alpha Two',
        // Another subscription's faster row must not leak
        // into this group's summary.
        _profile(id: 'b1', address: '10.9.3.3', delayMs: 5, sub: 'sub-b')
          ..name = 'Beta One',
      ];
      xray.selectedProfileId = 'a1';
      final core = CoreController(
        () async => throw const CoreUnavailable(CoreProblem.refused, 'test'),
      );
      addTearDown(core.dispose);
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: EmberAccounts(core: core, xray: xray, v2ray: true),
          ),
        ),
      );
      await tester.pump();
      expect(find.text('Not tested yet'), findsNothing);
      expect(find.textContaining('Best: Alpha Two · 64 ms'), findsOneWidget);
      expect(find.textContaining('2 of 2 tested nodes working'), findsWidgets);
    });
  });

  group('M-c — snapshot apply, identity evidence/removal', () {
    tearDown(_clearMocks);

    test('pure: duplicate-id starred twin survives, dead twin removed', () {
      final dead = _profile(id: 'dup', address: '10.9.2.2', delayFailed: true);
      final starred = _profile(
        id: 'dup',
        address: '10.9.3.3',
        delayMs: 40,
        delayFailed: true,
        starred: true,
      );
      final plan = planSubscriptionPipeline(
        [dead, starred],
        testedProfiles: [dead, starred],
        confirmedDeadProfiles: [dead],
        confirmationRetests: 1,
        total: 2,
      );
      expect(plan.survivors, hasLength(1));
      expect(identical(plan.survivors.single, starred), isTrue);
      expect(plan.report.deletedDead, 1);
      // Two objects tested under one id report as two.
      expect(plan.report.tested, 2);
      expect(plan.report.kept, 1);
    });

    test('pure: untested same-id twin is not condemned by identity '
        'evidence', () {
      final dead = _profile(id: 'dup', address: '10.9.2.2', delayFailed: true);
      // Same id, stale failure, never tested this run.
      final twin = _profile(id: 'dup', address: '10.9.3.3', delayFailed: true);
      final plan = planSubscriptionPipeline(
        [dead, twin],
        testedProfiles: [dead],
        confirmedDeadProfiles: [dead],
        total: 2,
      );
      expect(plan.survivors, hasLength(1));
      expect(identical(plan.survivors.single, twin), isTrue);
      expect(plan.report.deletedDead, 1);
    });

    test('pure: intersection/apply leaves arrivals in place and '
        'never resurrects the gone', () {
      final slow = _profile(id: 'slow', address: '10.9.1.1', delayMs: 200);
      final gone = _profile(id: 'gone', address: '10.9.2.2', delayMs: 10);
      final fast = _profile(id: 'fast', address: '10.9.3.3', delayMs: 50);
      final arrival = _profile(id: 'arrival', address: '10.9.4.4', delayMs: 1);
      final other = _profile(
        id: 'other',
        address: '10.9.5.5',
        delayMs: 5,
        sub: 's2',
      );
      // Snapshot was [slow, gone, fast]; `gone` was removed
      // mid-run and `arrival` landed between slow and fast.
      final split = pipelineSnapshotIntersection(
        snapshot: [slow, gone, fast],
        current: [slow, arrival, fast],
      );
      expect(split.intersection.map((p) => p.id), ['slow', 'fast']);
      expect(split.arrived.map((p) => p.id), ['arrival']);
      expect(split.gone, 1);
      final plan = planSubscriptionPipeline(
        split.intersection,
        testedProfiles: [slow, fast],
        total: 3,
        arrivedMidRun: split.arrived.length,
        goneMidRun: split.gone,
      );
      final applied = applyPipelineSurvivors(
        all: [slow, arrival, other, fast],
        intersection: split.intersection,
        survivors: plan.survivors,
      );
      // Snapshot slots refilled sorted; arrival and the
      // other subscription's row keep object and place.
      expect(applied.map((p) => p.id), ['fast', 'arrival', 'other', 'slow']);
      expect(identical(applied[1], arrival), isTrue);
      expect(applied.any((p) => identical(p, gone)), isFalse);
      expect(plan.report.kept, 3, reason: 'survivors + untouched arrival');
      expect(
        plan.report.line,
        contains('1 arrived during the run and was left untouched'),
      );
      expect(
        plan.report.line,
        contains('1 from the start of the run was no longer'),
      );
    });

    test('pure: empty intersection (all replaced mid-run) claims '
        'no sort and keeps the arrivals', () {
      final tested = _profile(id: 'old', delayFailed: true);
      final plan = planSubscriptionPipeline(
        const [],
        testedProfiles: [tested],
        confirmedDeadProfiles: [tested],
        total: 1,
        arrivedMidRun: 1,
        goneMidRun: 1,
      );
      expect(plan.survivors, isEmpty);
      expect(plan.report.deletedDead, 0);
      expect(plan.report.kept, 1);
      expect(plan.report.sorted, isFalse);
      expect(plan.report.line, isNot(contains('sorted by delay')));
      expect(
        plan.report.line,
        contains('1 arrived during the run and was left untouched'),
      );
    });

    test('controller: mid-run arrivals untouched and in order — '
        'not deduped, sorted or deleted', () async {
      final script = _Script(
        {
          '10.9.1.1': [200],
          '10.9.2.2': [-1, -1],
          '10.9.3.3': [50],
        },
        // Hold the first test open so the arrivals below
        // genuinely land mid-run, before apply.
        delays: {'10.9.1.1#0': const Duration(milliseconds: 400)},
      )..install();
      final controller = XrayController();
      addTearDown(controller.dispose);
      final sub = Subscription(id: 's1', name: 'Sub');
      controller.subscriptions.add(sub);
      final slow = _profile(id: 'slow', address: '10.9.1.1');
      final dead = _profile(id: 'dead', address: '10.9.2.2');
      final fast = _profile(id: 'fast', address: '10.9.3.3');
      controller.profiles.addAll([slow, dead, fast]);
      final run = controller.runSubscriptionPipelineForTest(sub);
      while ((script.calls['10.9.1.1'] ?? 0) < 1) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
      // Arrivals engineered as victims of the old apply:
      // a duplicate of `fast` (old dedupe removed it), a
      // starred same-id twin of the confirmed-dead profile
      // (old id-set survivor filter removed it), and a
      // stale-fast row (old sort pulled it to the front).
      final arrDup = _profile(id: 'arr-dup', address: '10.9.3.3', delayMs: 1);
      final arrStarTwin = _profile(
        id: 'dead',
        address: '10.9.9.9',
        delayFailed: true,
        starred: true,
      );
      final arrPlain = _profile(
        id: 'arr-plain',
        address: '10.9.8.8',
        delayMs: 1,
      );
      controller.profiles.insertAll(1, [arrDup, arrStarTwin, arrPlain]);
      await run;
      // Snapshot slots [slow, dead, fast] refilled with
      // sorted survivors [fast, slow]; arrivals keep their
      // objects, order and place between them.
      expect(controller.profiles.map((p) => p.id), [
        'fast',
        'arr-dup',
        'dead',
        'arr-plain',
        'slow',
      ]);
      expect(identical(controller.profiles[1], arrDup), isTrue);
      expect(identical(controller.profiles[2], arrStarTwin), isTrue);
      expect(identical(controller.profiles[3], arrPlain), isTrue);
      expect(arrDup.delayMs, 1, reason: 'arrival never tested/sorted');
      expect(arrStarTwin.starred, isTrue);
      expect(arrStarTwin.delayFailed, isTrue);
      expect(controller.profiles.any((p) => identical(p, dead)), isFalse);
      expect(sub.profileCount, 5);
      expect(sub.lastPipelineReport, contains('tested 3'));
      expect(sub.lastPipelineReport, contains('deleted 1 dead'));
      expect(sub.lastPipelineReport, isNot(contains('duplicate')));
      expect(sub.lastPipelineReport, contains('kept 5'));
      expect(
        sub.lastPipelineReport,
        contains('3 arrived during the run and were left untouched'),
      );
      expect(controller.scanRunning, isFalse);
    });

    test('controller: duplicate-id starred survives while the '
        'confirmed-dead twin is removed', () async {
      final script = _Script({
        '10.9.1.1': [-1, -1],
        '10.9.2.2': [-1],
      })..install();
      final controller = XrayController();
      addTearDown(controller.dispose);
      final sub = Subscription(id: 's1', name: 'Sub');
      controller.subscriptions.add(sub);
      final dead = _profile(id: 'dup', address: '10.9.1.1');
      final starred = _profile(id: 'dup', address: '10.9.2.2', starred: true);
      controller.profiles.addAll([dead, starred]);
      await controller.runSubscriptionPipelineForTest(sub);
      expect(controller.profiles, hasLength(1));
      expect(identical(controller.profiles.single, starred), isTrue);
      expect(script.calls['10.9.1.1'], 2, reason: 'dead retested once');
      expect(script.calls['10.9.2.2'], 1, reason: 'starred not retested');
      expect(sub.lastPipelineReport, contains('tested 2'));
      expect(sub.lastPipelineReport, contains('deleted 1 dead'));
      expect(sub.lastPipelineReport, contains('kept 1'));
    });

    test('controller: snapshot member removed mid-run is not '
        'resurrected or counted as a pipeline deletion', () async {
      final script = _Script(
        {
          '10.9.1.1': [200],
          '10.9.2.2': [50],
        },
        delays: {'10.9.1.1#0': const Duration(milliseconds: 400)},
      )..install();
      final controller = XrayController();
      addTearDown(controller.dispose);
      final sub = Subscription(id: 's1', name: 'Sub');
      controller.subscriptions.add(sub);
      final slow = _profile(id: 'slow', address: '10.9.1.1');
      final removed = _profile(id: 'removed', address: '10.9.2.2');
      controller.profiles.addAll([slow, removed]);
      final run = controller.runSubscriptionPipelineForTest(sub);
      while ((script.calls['10.9.1.1'] ?? 0) < 1) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
      controller.profiles.removeWhere((p) => identical(p, removed));
      await run;
      expect(controller.profiles.map((p) => p.id), ['slow']);
      expect(sub.profileCount, 1);
      expect(sub.lastPipelineReport, contains('tested 2'));
      expect(sub.lastPipelineReport, isNot(contains('deleted')));
      expect(sub.lastPipelineReport, contains('kept 1'));
      expect(
        sub.lastPipelineReport,
        contains('1 from the start of the run was no longer'),
      );
    });
  });
}
