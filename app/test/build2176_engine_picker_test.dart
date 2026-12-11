// Build 2176 (Worker E) — Warp country picker on the WARP engine
// main page, plus (owner order 2026-12-08 ~17:11) the Cloudflare
// card on the same page.
//
// The cards live on WarpHomePage (the engine page, not Settings):
// pump it, find the "Warp country" card, tap it, land on the
// EXISTING WarpCountryPage with the live slot controllers threaded
// through (the F-2 pattern), and confirm Ping-all is reachable
// from there with the page's own ping flow. The Cloudflare card
// opens the EXISTING CloudflarePage (account add + relay +
// deployers) and — unlike the country card — needs no controller,
// so it renders even without Xray.

import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/aether/aether_controller.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/aether_pages.dart';
import 'package:firefox_vpn/ui/ember/cloudflare_page.dart';
import 'package:firefox_vpn/ui/ember/warp_country_page.dart';
import 'package:firefox_vpn/warp_country/warp_country.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';

const _dePrefix = '2a01:4f8:c2c:123f:64:5::';
const _gbPrefix = '2a00:1098:2c:0:0:5::';

void main() {
  group('2176 engine picker — Warp country card on WarpHomePage', () {
    /// Mocks the platform side the card and the country page talk
    /// to: a temp data dir + the warp-country channel. The stored
    /// selection is [selection]; probes appear only after a ping
    /// run, so the Ping-all tap is what puts them on screen.
    Directory mockPlatform(
      TestDefaultBinaryMessenger messenger, {
      String selection = 'DE',
    }) {
      final temp = Directory.systemTemp.createTempSync('warp2176-picker');
      addTearDown(() => temp.deleteSync(recursive: true));
      const android = MethodChannel('app/android');
      const channel = MethodChannel(kWarpCountryChannel);
      var pinged = false;
      Map<String, dynamic> cannedProbe() => {
            warpGatewayKey(_dePrefix)!: {
              'ok': true,
              'rttMs': 120,
              'mbps': 7.4,
              'loc': 'DE',
              'colo': 'FRA',
              'at': DateTime.now().millisecondsSinceEpoch,
            },
          };
      messenger.setMockMethodCallHandler(android, (call) async {
        if (call.method == 'dataDir') return temp.path;
        return null;
      });
      messenger.setMockMethodCallHandler(channel, (call) async {
        switch (call.method) {
          case 'hasIpv6Route':
            return true;
          case 'getSelection':
            return selection;
          case 'getCountries':
            return <dynamic>['DE', 'GB'];
          case 'getGateways':
            final country =
                (call.arguments as Map?)?['country']?.toString() ?? '';
            if (country == 'GB') {
              return <dynamic>[
                {
                  'prefix': _gbPrefix,
                  'country': 'GB',
                  'city': 'London',
                  'verified': true,
                },
              ];
            }
            return <dynamic>[
              {
                'prefix': _dePrefix,
                'country': 'DE',
                'city': 'Nuremberg',
                'verified': true,
              },
            ];
          case 'getProbes':
            return pinged ? cannedProbe() : <String, dynamic>{};
          case 'startPing':
            pinged = true;
            return cannedProbe();
        }
        return null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(android, null));
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      return temp;
    }

    Future<void> pumpHome(
      WidgetTester tester, {
      required AetherController cfwarp,
      AetherController? masque,
      XrayController? xray,
    }) async {
      // Tall viewport: the engine page is long; make the whole
      // page fit so the card needs no scrolling to be found.
      tester.view.physicalSize = const Size(800, 3000);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          // A Scaffold, as in the real shell: the card's InkWell
          // needs a Material ancestor (the engine page itself
          // has none — it renders inside the shell's Scaffold).
          home: Scaffold(
            body: WarpHomePage(warp: cfwarp, masque: masque, xray: xray),
          ),
        ),
      );
      // Bounded pumps, not pumpAndSettle: the live controllers
      // keep frames coming (poll timers), so settle never returns.
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pump(const Duration(milliseconds: 100));
    }

    testWidgets('card shows the live selection and opens the country page',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockPlatform(messenger, selection: 'DE');
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        masque.dispose();
        xray.dispose();
      });
      await pumpHome(tester, cfwarp: cfwarp, masque: masque, xray: xray);

      expect(find.text('Warp country'), findsOneWidget);
      // The stored selection reads as the card's summary.
      expect(find.text('DE'), findsOneWidget);

      await tester.tap(find.text('Warp country'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.byType(WarpCountryPage), findsOneWidget);
      final page =
          tester.widget<WarpCountryPage>(find.byType(WarpCountryPage));
      // The SAME live instances — a country picked here applies
      // to the live WARP slot the same session (F-2 pattern).
      expect(identical(page.cfwarp, cfwarp), isTrue);
      expect(identical(page.masque, masque), isTrue);
      expect(identical(page.xray, xray), isTrue);
    });

    testWidgets('Per-country ping is reachable from the engine page',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockPlatform(messenger, selection: 'DE');
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        masque.dispose();
        xray.dispose();
      });
      await pumpHome(tester, cfwarp: cfwarp, masque: masque, xray: xray);
      await tester.tap(find.text('Warp country'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.byType(WarpCountryPage), findsOneWidget);
      // Build 2183 (W-SCANZERO): M-4 removed the Ping All
      // button — the per-country ping action (the speed
      // icon on a row) is the ping entry now. DE is the
      // first row in the mock catalogue.
      expect(find.byTooltip('Ping'), findsWidgets);
      await tester.tap(find.byTooltip('Ping').first);
      await tester.pump();
      // Build 2177: the tap provisions the probe identity first,
      // which reads the relay prefs through real file I/O — that
      // never completes under the testWidgets FakeAsync zone, so
      // drain the real event loop before the result pumps (same
      // drain as build2177_warp_ping_test.dart test (b)). No
      // assertion below changed: the canned ping values must still
      // show after the tap.
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 500)),
      );
      await tester.pump(const Duration(seconds: 2));
      await tester.pump(const Duration(milliseconds: 100));
      // The canned DE probe from the ping run, shown on the
      // country row: 120 ms, 7.4 Mbit/s, exit DE / FRA.
      expect(find.textContaining('120 ms'), findsWidgets);
      expect(find.textContaining('7.4 Mbit/s'), findsWidgets);
      expect(find.textContaining('DE / FRA'), findsWidgets);
    });

    testWidgets('Auto selection reads as "Auto (nearest)" on the card',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockPlatform(messenger, selection: '');
      final cfwarp = AetherController('cfwarp');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        xray.dispose();
      });
      await pumpHome(tester, cfwarp: cfwarp, xray: xray);

      expect(find.text('Warp country'), findsOneWidget);
      expect(find.text('Auto (nearest)'), findsOneWidget);
    });

    testWidgets('no Xray controller → no card (the country page '
        'needs one)', (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockPlatform(messenger, selection: 'DE');
      final cfwarp = AetherController('cfwarp');
      addTearDown(cfwarp.dispose);
      await pumpHome(tester, cfwarp: cfwarp);

      expect(find.text('Warp country'), findsNothing);
    });

    testWidgets('Cloudflare card opens the Cloudflare page',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockPlatform(messenger, selection: 'DE');
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        masque.dispose();
        xray.dispose();
      });
      await pumpHome(tester, cfwarp: cfwarp, masque: masque, xray: xray);

      // The engine page's own status card says "Cloudflare WARP";
      // the card itself is the exact label "Cloudflare".
      expect(find.text('Cloudflare'), findsOneWidget);

      await tester.tap(find.text('Cloudflare'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump(const Duration(milliseconds: 100));

      expect(find.byType(CloudflarePage), findsOneWidget);
    });

    testWidgets('Cloudflare card renders without an Xray controller',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockPlatform(messenger, selection: 'DE');
      final cfwarp = AetherController('cfwarp');
      addTearDown(cfwarp.dispose);
      await pumpHome(tester, cfwarp: cfwarp);

      // The country card needs Xray; the Cloudflare card needs
      // no controller, so it is always here.
      expect(find.text('Warp country'), findsNothing);
      expect(find.text('Cloudflare'), findsOneWidget);
    });
  });
}
