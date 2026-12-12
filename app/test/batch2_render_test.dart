// Fidelity rollout batch 2 renders (owner order 2026-11-23:
// the same strictness as Home R1/R2 on every screen).
//
// These pump the REAL Servers tab (EmberServers, V2Ray mode)
// and the REAL Subscriptions page (EmberAccounts, V2Ray mode)
// at the owner's device size — 411x915 logical (POCO X6 Pro) —
// on the banded ground the shell gives them, with the
// screenshots harness's sample state (six configs across two
// subscriptions, the first selected). Iteration captures, not
// regression goldens:
//
//   flutter test --update-goldens test/batch2_render_test.dart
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
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

import 'widget_test.dart' as wt;

/// The owner's phone: 411x915 logical.
void _device(WidgetTester tester) {
  tester.view.physicalSize = const Size(822, 1830);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

CoreController _deadCore() {
  final core = CoreController(
    () async => throw const CoreUnavailable(CoreProblem.refused, 'shots'),
  );
  addTearDown(core.dispose);
  return core;
}

/// The screenshots harness's sample state, verbatim: six
/// configs across two subscriptions, a spread of delays,
/// the Frankfurt config selected.
XrayController _sampleXray() {
  final xray = XrayController();
  addTearDown(xray.dispose);
  // Build 2190: pin the seed instant itself, not just the
  // UI clock — the band also renders the absolute expiry
  // date ("expires 2027-01-01"), which rolled daily off
  // DateTime.now() and broke the golden every midnight.
  // 2026-12-11 + 21 days = 2027-01-01, the golden's date.
  // "Updated N h ago" reads the real clock, so lastUpdatedMs
  // below stays relative to DateTime.now(), not to `now`.
  final now = DateTime(2026, 12, 11, 12);
  final realNow = DateTime.now();
  // Build 2183 (W-SCANZERO): pin the UI clock to the seed
  // instant — the Subscriptions band renders "N days left"
  // from `remainingDaysAt(nowForUi())`, and the seed expiry
  // is exactly `now + 21 days`, so a live clock renders 20
  // (floor of 20.99…) whenever the render lands a second
  // past the seed, and 21 only when both share a second.
  // The golden pins 21; without this the test is a coin
  // flip on the wall-clock second boundary.
  xray.nowForUi = () => now;
  xray.profiles = [
    Profile(
      id: 'p1',
      name: 'Frankfurt · Reality',
      protocol: Protocol.vless,
      address: 'de1.example.net',
      port: 443,
      security: 'reality',
      network: 'tcp',
      delayMs: 86,
      subscriptionId: 'sub1',
    ),
    Profile(
      id: 'p2',
      name: 'Amsterdam · XHTTP',
      protocol: Protocol.vless,
      address: 'nl2.example.net',
      port: 443,
      security: 'tls',
      network: 'xhttp',
      delayMs: 132,
      subscriptionId: 'sub1',
    ),
    Profile(
      id: 'p3',
      name: 'Istanbul · Hysteria2',
      protocol: Protocol.hysteria2,
      address: 'tr1.example.net',
      port: 443,
      delayMs: 64,
      subscriptionId: 'sub1',
    ),
    Profile(
      id: 'p4',
      name: 'London · Trojan',
      protocol: Protocol.trojan,
      address: 'uk1.example.net',
      port: 443,
      security: 'tls',
      delayMs: 210,
      subscriptionId: 'sub2',
    ),
    Profile(
      id: 'p5',
      name: 'Tokyo · Shadowsocks',
      protocol: Protocol.shadowsocks,
      address: 'jp3.example.net',
      port: 8388,
      method: 'aes-256-gcm',
      delayMs: 318,
      subscriptionId: 'sub2',
    ),
    Profile(
      id: 'p6',
      name: 'Warsaw · VMess',
      protocol: Protocol.vmess,
      address: 'pl1.example.net',
      port: 443,
      security: 'tls',
      network: 'ws',
      subscriptionId: 'sub2',
    ),
  ];
  xray.selectedProfileId = 'p1';
  xray.subscriptions = [
    Subscription(
      id: 'sub1',
      name: 'My Panel',
      url: 'https://panel.example.net/sub/rayan',
      uploadBytes: 12 << 30,
      downloadBytes: 30 << 30,
      totalBytes: 100 << 30,
      expireEpochSec:
          now.add(const Duration(days: 21)).millisecondsSinceEpoch ~/ 1000,
      lastUpdatedMs: realNow
          .subtract(const Duration(hours: 3))
          .millisecondsSinceEpoch,
      profileCount: 24,
    ),
    Subscription(
      id: 'sub2',
      name: 'Backup Provider',
      url: 'https://backup.example.net/link/token',
      uploadBytes: 9 << 30,
      downloadBytes: 31 << 30,
      totalBytes: 50 << 30,
      expireEpochSec:
          now.add(const Duration(days: 6)).millisecondsSinceEpoch ~/ 1000,
      lastUpdatedMs: realNow
          .subtract(const Duration(days: 1))
          .millisecondsSinceEpoch,
      profileCount: 9,
    ),
  ];
  return xray;
}

/// A page on the app's own ground, composed exactly as the
/// screenshots harness composes the pushed pages: the banded
/// backdrop inside a Scaffold body over Ember.bg.
Widget _ground(Widget child) => MaterialApp(
  debugShowCheckedModeBanner: false,
  theme: ThemeData(
    brightness: Brightness.dark,
    scaffoldBackgroundColor: Ember.bg,
  ),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(
    backgroundColor: Ember.bg,
    body: EmberBackground(banded: true, child: SafeArea(child: child)),
  ),
);

/// Real fonts, the screenshots harness's loader, plus a real
/// mono face under 'monospace' (the rows' meta line).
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

  final sdkFonts = [
    if (Platform.environment['FLUTTER_ROOT'] != null)
      '${Platform.environment['FLUTTER_ROOT']}/bin/cache/artifacts/material_fonts',
    '/home/hatch/workspace/ember-app/toolchain/flutter/bin/cache/artifacts/material_fonts',
  ];
  for (final dir in sdkFonts) {
    await load('Roboto', [
      '$dir/Roboto-Regular.ttf',
      '$dir/Roboto-Medium.ttf',
      '$dir/Roboto-Bold.ttf',
      '$dir/Roboto-Italic.ttf',
      '$dir/Roboto-BoldItalic.ttf',
    ]);
    await load('MaterialIcons', ['$dir/MaterialIcons-Regular.otf']);
  }
  await load('monospace', const [
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
  ]);
}

Future<void> _settle(WidgetTester tester) async {
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 300));
  await _waitForImagesDecoded(tester);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 300));
}

/// Build 2185 (F-1): deterministic capture, the batch4
/// shape (build 2184 M-3) — wait until every [Image] in
/// the tree (the dotted map backdrop WebP above all) has
/// actually decoded its first frame, instead of hoping a
/// fixed delay outlasts the decode. Under suite load a
/// fixed-delay settle loses that race (the ui-subscriptions
/// master was captured backdrop-less and then failed
/// deterministically at 39.65% against warm-cache renders).
/// [precacheImage] on the very providers the widgets hold
/// completes only when the frame is in the image cache the
/// paint reads. No timeout-and-continue: a decode that
/// never lands fails the test loudly instead of capturing
/// a map-less frame.
Future<void> _waitForImagesDecoded(WidgetTester tester) async {
  final providers = <ImageProvider<Object>, BuildContext>{};
  for (final element in find.byType(Image).evaluate()) {
    final image = element.widget as Image;
    providers.putIfAbsent(image.image, () => element);
  }
  expect(
    providers,
    isNotEmpty,
    reason: 'the map backdrop image must be in the tree',
  );
  await tester.runAsync(
    () => Future.wait([
      for (final entry in providers.entries)
        precacheImage(entry.key, entry.value),
    ]),
  );
}

void main() {
  setUpAll(_loadRealFonts);

  testWidgets('render: servers (pro6-servers)', (tester) async {
    wt.stillMotion(tester);
    _device(tester);
    final xray = _sampleXray();
    await tester.pumpWidget(
      _ground(
        EmberServers(
          core: _deadCore(),
          xray: xray,
          v2ray: true,
          onOpenAccounts: () {},
        ),
      ),
    );
    await _settle(tester);
    await expectLater(
      find.byType(MaterialApp),
      matchesGoldenFile('screenshots/batch2-servers.png'),
    );
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('render: subscriptions (pro6 language)', (tester) async {
    wt.stillMotion(tester);
    _device(tester);
    final xray = _sampleXray();
    await tester.pumpWidget(
      _ground(EmberAccounts(core: _deadCore(), xray: xray, v2ray: true)),
    );
    await _settle(tester);
    await expectLater(
      find.byType(MaterialApp),
      matchesGoldenFile('screenshots/batch2-subscriptions.png'),
    );
    await tester.pumpWidget(const SizedBox());
  });
}
