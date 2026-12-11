// Build 2183 — per-subscription ping (High 3 from the full
// Android analysis, 2026-12-11).
//
// The per-sub Best/Last summary was written since build 2133
// and never read by any UI, so a per-sub run looked like
// nothing happened (against the approved 2026-11-22 v5 design:
// "results under its own card"). This build renders it under
// the Accounts band and under the Servers group header, surfaces
// "Ping this group" as a visible action whenever a group is
// selected, says "stopping previous scan, tap again" instead of
// silently swallowing a tap during a running scan, and removes
// the global Ping All / Test All buttons (owner order —
// per-subscription ping only):
//
// - Accounts band: pingSummaryText under the actions row.
// - Servers: summary + Ping this group / Stop row under the
//   group chip strip; the Sort menu's buried 'Ping this group'
//   and the global 'Ping sweep all configs' items are gone.
// - Mozilla locations Ping all (ember_servers _pingAll) and the
//   OpenVPN Ping all are gone; OpenVPN keeps its per-row ping.
// - The scheduled sub-health check is scoped to the selected
//   profile's subscription (no more no-arg testAllDelays()).
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/core/core_api.dart';
import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/openvpn/openvpn_controller.dart';
import 'package:firefox_vpn/ui/ember/ember_accounts.dart';
import 'package:firefox_vpn/ui/ember/ember_servers.dart';
import 'package:firefox_vpn/ui/ember/openvpn_pages.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String read(String rel) => File(rel).readAsStringSync();

class _FakeXray extends XrayController {
  final List<String> updatedSubIds = [];
  final List<List<String>> testedScopes = [];
  int saveCount = 0;

  @override
  Future<void> updateSubscription(Subscription sub) async {
    updatedSubIds.add(sub.id);
  }

  @override
  Future<bool> testAllDelays({List<Profile>? only}) async {
    testedScopes.add((only ?? []).map((p) => p.id).toList());
    for (final p in only ?? []) {
      p.delayMs = 50;
    }
    return false; // completed, not cancelled
  }

  @override
  Future<void> save() async {
    saveCount++;
  }
}

Profile _prof(String id, String name, String subId, {int delayMs = -1}) =>
    Profile(
        id: id,
        name: name,
        protocol: Protocol.vless,
        address: 's.example.com',
        port: 443,
        uuidOrPassword: '00000000-0000-4000-8000-000000000000',
        security: 'tls',
        network: 'ws',
      )
      ..subscriptionId = subId
      ..delayMs = delayMs;

Subscription _sub(String id, String name) =>
    Subscription(id: id, name: name, url: 'https://$id.example.com/sub');

_FakeXray _seed() {
  final x = _FakeXray();
  x.subscriptions = [_sub('sub-a', 'Alpha Sub'), _sub('sub-b', 'Beta Sub')];
  x.profiles = [
    _prof('a1', 'Alpha One', 'sub-a'),
    _prof('a2', 'Alpha Two', 'sub-a'),
    _prof('b1', 'Beta One', 'sub-b'),
  ];
  x.selectedProfileId = 'a1';
  return x;
}

/// Real Roboto metrics (the batch2 render harness's loader):
/// the default test font's square glyphs inflate every text
/// width, which overflows the band's actions row and pushes
/// the chip strips' later chips off-screen.
Future<void> _loadRealFonts() async {
  Future<void> load(String family, List<String> files) async {
    if (!files.every((f) => File(f).existsSync())) return;
    final loader = FontLoader(family);
    for (final f in files) {
      final bytes = await File(f).readAsBytes();
      loader.addFont(
        Future.value(ByteData.view(Uint8List.fromList(bytes).buffer)),
      );
    }
    await loader.load();
  }

  const dir =
      '/home/hatch/workspace/ember-app/toolchain/flutter/bin/cache/artifacts/material_fonts';
  await load('Roboto', [
    '$dir/Roboto-Regular.ttf',
    '$dir/Roboto-Medium.ttf',
    '$dir/Roboto-Bold.ttf',
    '$dir/Roboto-Italic.ttf',
    '$dir/Roboto-BoldItalic.ttf',
  ]);
  await load('MaterialIcons', ['$dir/MaterialIcons-Regular.otf']);
}

void main() {
  setUpAll(_loadRealFonts);

  late Directory tempDir;

  setUp(() async {
    tempDir = await Directory.systemTemp.createTemp('ember2183-ping-');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('app/android'), (
          call,
        ) async {
          if (call.method == 'dataDir') return '${tempDir.path}/core';
          return null;
        });
  });

  tearDown(() async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('app/android'), null);
    await tempDir.delete(recursive: true);
  });

  CoreController core() {
    final c = CoreController(
      () async => throw const CoreUnavailable(CoreProblem.refused, 'test'),
    );
    addTearDown(c.dispose);
    return c;
  }

  void bigView(WidgetTester tester) {
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
  }

  Widget app(Widget home) => MaterialApp(
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    home: Scaffold(body: home),
  );

  group('2183 per-sub ping renders under its own card', () {
    testWidgets('Accounts band: Not tested yet, then Best / Last after Ping',
        (tester) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
      final subA = xray.subscriptions[0];
      await tester.pumpWidget(
        app(EmberAccounts(core: core(), xray: xray, v2ray: true)),
      );
      await tester.pump();
      // Default selection: the first subscription, never pinged.
      expect(find.text('Alpha Sub'), findsOneWidget);
      expect(find.text('Not tested yet'), findsOneWidget);
      await tester.tap(find.text('Ping'));
      await tester.pump();
      await tester.pump();
      // Third pump: the record + save each cost a microtask
      // hop, and the band's rebuild rides the finally's
      // setState after them.
      await tester.pump();
      expect(xray.testedScopes, [
        ['a1', 'a2'],
      ]);
      expect(subA.bestPingMs, 50);
      expect(subA.lastPingMs, greaterThan(0));
      // The band renders ONE joined line — Best + Last —
      // so the finds are substring matches, not whole-text.
      expect(find.textContaining('Best: Alpha One · 50 ms'), findsOneWidget);
      expect(find.textContaining('Last ping:'), findsOneWidget);
      expect(find.text('Not tested yet'), findsNothing);
    });

    testWidgets('Servers: Ping this group is visible on group select, '
        'summary renders after the run', (tester) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
      final subB = xray.subscriptions[1];
      await tester.pumpWidget(
        app(
          EmberServers(
            core: core(),
            xray: xray,
            v2ray: true,
            onOpenAccounts: () {},
          ),
        ),
      );
      await tester.pump();
      // All scope: no group ping, no summary.
      expect(find.text('Ping this group'), findsNothing);
      expect(find.text('Not tested yet'), findsNothing);
      await tester.tap(find.text('Beta Sub · 1'));
      await tester.pump();
      expect(find.text('Ping this group'), findsOneWidget);
      expect(find.text('Not tested yet'), findsOneWidget);
      await tester.tap(find.text('Ping this group'));
      await tester.pump();
      await tester.pump();
      // Third pump: same microtask-hop shape as the band's
      // Ping — the record + save settle before the rebuild.
      await tester.pump();
      expect(xray.testedScopes, [
        ['b1'],
      ]);
      expect(subB.bestPingMs, 50);
      expect(subB.bestPingName, 'Beta One');
      expect(subB.lastPingMs, greaterThan(0));
      // One joined line — substring finds, as on the band.
      expect(find.textContaining('Best: Beta One · 50 ms'), findsOneWidget);
      expect(find.textContaining('Last ping:'), findsOneWidget);
    });

    testWidgets('Servers: a tap during another scan says so, runs nothing',
        (tester) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
      // Simulate the 2147 housekeeping sweep in flight.
      xray.scanRunning = true;
      await tester.pumpWidget(
        app(EmberAccounts(core: core(), xray: xray, v2ray: true)),
      );
      await tester.pump();
      await tester.tap(find.text('Ping'));
      await tester.pump();
      expect(
        find.text('Stopping the previous scan — tap again to ping'),
        findsOneWidget,
      );
      expect(xray.testedScopes, isEmpty);
    });
  });

  group('2183 no global Ping All / Test All affordance', () {
    testWidgets('Servers pages show no Ping all anywhere', (tester) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
      // V2Ray tab.
      await tester.pumpWidget(
        app(
          EmberServers(
            core: core(),
            xray: xray,
            v2ray: true,
            onOpenAccounts: () {},
          ),
        ),
      );
      await tester.pump();
      expect(find.text('Ping all'), findsNothing);
      expect(find.text('Ping sweep — all configs'), findsNothing);
      expect(find.text('Test all'), findsNothing);
      // Mozilla locations tab (dead core: load fails, but the
      // header renders — and carries no Ping all anymore).
      await tester.pumpWidget(
        app(
          EmberServers(
            core: core(),
            xray: xray,
            v2ray: false,
            onOpenAccounts: () {},
          ),
        ),
      );
      await tester.pump();
      expect(find.text('Ping all'), findsNothing);
    });

    testWidgets('OpenVPN view shows no Ping all', (tester) async {
      bigView(tester);
      final openvpn = OpenVpnController();
      addTearDown(openvpn.dispose);
      await tester.pumpWidget(app(OpenVpnServersView(openvpn: openvpn)));
      await tester.pump();
      expect(find.text('Ping all'), findsNothing);
    });

    testWidgets('Accounts page shows no Ping all', (tester) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
      await tester.pumpWidget(
        app(EmberAccounts(core: core(), xray: xray, v2ray: true)),
      );
      await tester.pump();
      expect(find.text('Ping all'), findsNothing);
      expect(find.text('Test all'), findsNothing);
    });

    test('source: the global buttons and sweep trigger are gone', () {
      final servers = read('lib/ui/ember/ember_servers.dart');
      final openvpn = read('lib/ui/ember/openvpn_pages.dart');
      // Mozilla locations Ping all.
      expect(servers.contains('Future<void> _pingAll()'), isFalse);
      expect(servers.contains('label: l.pingAll'), isFalse);
      // The Sort menu's buried group ping and the global sweep.
      expect(servers.contains("value: 'pingGroup'"), isFalse);
      expect(servers.contains("value: 'pingSweep'"), isFalse);
      expect(servers.contains('_runPingSweep2147'), isFalse);
      expect(servers.contains('_sweeping2147'), isFalse);
      // The visible group action calls the same scoped funnel.
      expect(servers.contains('emberServersPingThisGroup'), isTrue);
      expect(servers.contains('_pingGroup('), isTrue);
      // OpenVPN Ping all.
      expect(openvpn.contains('label: l.pingAll'), isFalse);
      expect(openvpn.contains('openvpn.pingAll()'), isFalse);
      // Per-row OpenVPN ping survives (the button was not the
      // only way to refresh a profile's delay).
      expect(openvpn.contains('openvpn.pingProfile('), isTrue);
    });

    test('source: the tap-during-scan guard says so instead of '
        'silently returning', () {
      final accounts = read('lib/ui/ember/ember_accounts.dart');
      final servers = read('lib/ui/ember/ember_servers.dart');
      final subAt = accounts.indexOf(
        'Future<void> _pingSub(Subscription sub)',
      );
      expect(subAt, greaterThanOrEqualTo(0));
      expect(
        accounts.substring(subAt, subAt + 1400),
        contains('emberServersStoppingPreviousScanTapAgain'),
      );
      final groupAt = servers.indexOf('Future<void> _pingGroup({');
      expect(groupAt, greaterThanOrEqualTo(0));
      final groupBody = servers.substring(groupAt, groupAt + 1600);
      expect(
        groupBody,
        contains('emberServersStoppingPreviousScanTapAgain'),
      );
      // The 2133 pin survives: a second tap on the running
      // card still stops the funnel.
      expect(
        groupBody,
        contains('if (_pingGroupKey == key) xray.stopTestAll();'),
      );
    });

    test('source: the scheduled health check is scoped, never global', () {
      final ctl = read('lib/xray/xray_controller.dart');
      final at = ctl.indexOf('Future<bool> maybeRunScheduledHealth()');
      expect(at, greaterThanOrEqualTo(0));
      final body = ctl.substring(at, at + 2200);
      expect(body, contains('selected?.subscriptionId'));
      expect(body, contains('testAllDelays(only: members)'));
      expect(body.contains('unawaited(testAllDelays());'), isFalse);
      // The scoped funnel itself is untouched.
      expect(
        ctl,
        contains('Future<bool> testAllDelays({List<Profile>? only})'),
      );
    });

    test('source: the new strings exist in en and fa', () {
      final en = read('lib/l10n/app_en.arb');
      final fa = read('lib/l10n/app_fa.arb');
      expect(
        en,
        contains(
          '"emberServersStoppingPreviousScanTapAgain": '
          '"Stopping the previous scan — tap again to ping"',
        ),
      );
      expect(
        fa,
        contains('"emberServersStoppingPreviousScanTapAgain": '),
      );
      expect(
        en,
        contains(
          '"emberSettingsReTestEveryConfig": "Re-test the selected '
          'subscription with the real delay test on a schedule '
          'while the app runs"',
        ),
      );
    });
  });

  group('2183 scheduled health is scoped to the selected subscription', () {
    test('a due run tests only the selected sub and records Best/Last',
        () async {
      final xray = _seed();
      addTearDown(xray.dispose);
      final subA = xray.subscriptions[0];
      final subB = xray.subscriptions[1];
      xray.settings.subHealthEnabled = true;
      xray.settings.lastSubHealthAtMs = 0;
      xray.selectedProfileId = 'a1';
      expect(await xray.maybeRunScheduledHealth(), isTrue);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(xray.testedScopes, [
        ['a1', 'a2'],
      ]);
      expect(subA.bestPingMs, 50);
      expect(subA.lastPingMs, greaterThan(0));
      expect(subB.bestPingMs, -1);
      expect(subB.lastPingMs, 0);
    });

    test('no selection scope means no run', () async {
      final xray = _seed();
      addTearDown(xray.dispose);
      xray.settings.subHealthEnabled = true;
      xray.settings.lastSubHealthAtMs = 0;
      // A loose selected profile has no subscription to scope to.
      xray.profiles.add(_prof('loose1', 'Loose One', ''));
      xray.selectedProfileId = 'loose1';
      expect(await xray.maybeRunScheduledHealth(), isFalse);
      await Future<void>.delayed(const Duration(milliseconds: 20));
      expect(xray.testedScopes, isEmpty);
    });

    test('disabled means no run', () async {
      final xray = _seed();
      addTearDown(xray.dispose);
      xray.settings.subHealthEnabled = false;
      xray.settings.lastSubHealthAtMs = 0;
      xray.selectedProfileId = 'a1';
      expect(await xray.maybeRunScheduledHealth(), isFalse);
      expect(xray.testedScopes, isEmpty);
    });
  });
}
