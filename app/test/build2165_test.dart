// Build 2165 — widget tests for the appearance restructure
// of the V2Ray servers page and the Subscriptions page
// (spec: ~/workspace/ember-app/build2165-progress.md):
//
// (1) The V2Ray page's group chip strip scopes the flat
//     dense-row list (All / subscription / Manual).
// (2) DenseProfileRow renders name + protocol segment +
//     ping, and its ⋮ menu carries the profile actions.
// (3) The Subscriptions page's chip strip switches the
//     summary band AND the server list to the tapped sub.
// (4) The band's Update / Ping / Prune / Balancer act on
//     the SELECTED subscription only (fake controller
//     seams, the build2055 harness pattern).

import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/core/core_api.dart';
import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/ember_accounts.dart';
import 'package:firefox_vpn/ui/ember/ember_servers.dart';
import 'package:firefox_vpn/ui/ember/ember_theme.dart';
import 'package:firefox_vpn/ui/ember/profile_row.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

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
    tempDir = await Directory.systemTemp.createTemp('ember2165-');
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

  group('2165 V2Ray page group chips', () {
    testWidgets('tapping a group chip switches the listed scope', (
      tester,
    ) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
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
      // All scope: every profile is listed.
      expect(find.text('Alpha One'), findsOneWidget);
      expect(find.text('Beta One'), findsOneWidget);
      // The Beta Sub chip scopes the list to that sub only.
      await tester.tap(find.text('Beta Sub · 1'));
      await tester.pump();
      expect(find.text('Beta One'), findsOneWidget);
      expect(find.text('Alpha One'), findsNothing);
      expect(find.text('Alpha Two'), findsNothing);
      // Back to All.
      await tester.tap(find.text('All · 3'));
      await tester.pump();
      expect(find.text('Alpha One'), findsOneWidget);
      expect(find.text('Beta One'), findsOneWidget);
    });

    // Regression lock (2165 adversarial review): entering
    // By-country mode clears the group-chip scope — the
    // country view groups ALL profiles, so a still-lit
    // subscription chip would lie about the scope.
    testWidgets('By country clears the group chip selection', (tester) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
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
      await tester.tap(find.text('Beta Sub · 1'));
      await tester.pump();
      EmberChip chipOf(String label) => tester.widget<EmberChip>(
        find.ancestor(of: find.text(label), matching: find.byType(EmberChip)),
      );
      expect(chipOf('Beta Sub · 1').selected, isTrue);
      // The chip rides at the end of the scrolling
      // protocol strip — bring it on screen first.
      await tester.ensureVisible(find.text('By country'));
      await tester.pump();
      await tester.tap(find.text('By country'));
      await tester.pump();
      expect(chipOf('By country').selected, isTrue);
      expect(chipOf('Beta Sub · 1').selected, isFalse);
      expect(chipOf('All · 3').selected, isTrue);
      // The country view lists every profile again.
      expect(find.text('Alpha One'), findsOneWidget);
      expect(find.text('Beta One'), findsOneWidget);
    });
  });

  group('2165 DenseProfileRow', () {
    testWidgets('renders name, protocol segment and ping; menu has actions', (
      tester,
    ) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
      final p = _prof('a1', 'Alpha One', 'sub-a', delayMs: 84);
      await tester.pumpWidget(
        app(DenseProfileRow(xray: xray, profile: p)),
      );
      await tester.pump();
      expect(find.text('Alpha One'), findsOneWidget);
      expect(find.text('VLESS · TLS · WS'), findsOneWidget);
      expect(find.text('84'), findsOneWidget);
      expect(find.text('ms'), findsOneWidget);
      await tester.tap(find.byIcon(Icons.more_vert_rounded));
      await tester.pumpAndSettle();
      expect(find.text('Sandbox test'), findsOneWidget);
      expect(find.text('Check services'), findsOneWidget);
      expect(find.text('TCP ping'), findsOneWidget);
      expect(find.text('Rename\u2026'), findsOneWidget);
      expect(find.text('Add to favorites'), findsOneWidget);
      expect(find.text('Copy protected link\u2026'), findsOneWidget);
    });
  });

  group('2165 Subscriptions page', () {
    testWidgets('tapping a subscription chip switches band + server list', (
      tester,
    ) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
      await tester.pumpWidget(
        app(EmberAccounts(core: core(), xray: xray, v2ray: true)),
      );
      await tester.pump();
      // Default selection: the first subscription.
      expect(find.text('Alpha Sub'), findsOneWidget);
      expect(find.text('Alpha One'), findsOneWidget);
      expect(find.text('Beta One'), findsNothing);
      await tester.tap(find.text('Beta Sub · 1'));
      await tester.pump();
      expect(find.text('Beta Sub'), findsOneWidget);
      expect(find.text('Beta One'), findsOneWidget);
      expect(find.text('Alpha One'), findsNothing);
    });

    testWidgets('band Update/Ping/Prune/Balancer act on the selected sub only', (
      tester,
    ) async {
      bigView(tester);
      final xray = _seed();
      addTearDown(xray.dispose);
      final subA = xray.subscriptions[0];
      final subB = xray.subscriptions[1];
      await tester.pumpWidget(
        app(EmberAccounts(core: core(), xray: xray, v2ray: true)),
      );
      await tester.pump();
      await tester.tap(find.text('Beta Sub · 1'));
      await tester.pump();

      // Update refreshes Beta only.
      await tester.tap(find.text('Update'));
      await tester.pump();
      expect(xray.updatedSubIds, ['sub-b']);

      // Ping tests Beta's profiles only and records the
      // best into Beta's fields; Alpha stays untouched.
      await tester.tap(find.text('Ping'));
      await tester.pump();
      await tester.pump();
      expect(xray.testedScopes, [
        ['b1'],
      ]);
      expect(subB.bestPingMs, 50);
      expect(subB.lastPingMs, greaterThan(0));
      expect(subA.lastPingMs, 0);
      expect(subA.bestPingMs, -1);

      // Balancer opts Beta in only.
      await tester.tap(find.byType(EmberToggle));
      await tester.pump();
      expect(xray.settings.balancerGroupIds, contains('sub-b'));
      expect(xray.settings.balancerGroupIds, isNot(contains('sub-a')));

      // Prune opens the fastest-prune sheet scoped to Beta.
      await tester.tap(find.text('Prune'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Beta Sub · 1 configs'), findsOneWidget);
      await tester.tapAt(const Offset(20, 20));
      await tester.pumpAndSettle();
    });
  });
}
