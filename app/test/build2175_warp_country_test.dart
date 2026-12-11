// Build 2175 contract tests — Warp country list + per-country ping.
//
// C-5: channel-level — the mocked platform side returns a canned
// probe map for startPing and the client parses it; the page state
// shows it (widget test with a fake client). Plus the probe-slot
// isolation pins: probe dirs/ports differ from every live dir/port.
// C-6: selection → peer mapping — canned selection "DE" + canned
// candidates → endpoint equals pick("DE"); "" → no peer key in
// AetherOptions.toMap; "fastest" → endpoint of the best measured
// gateway. The full apply path (applyCountryToWarp) is exercised
// against real controllers with a mocked dataDir.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/aether/aether_controller.dart';
import 'package:firefox_vpn/aether/aether_platform.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/warp_country_page.dart';
import 'package:firefox_vpn/ui/ember/warp_settings_page.dart';
import 'package:firefox_vpn/warp_country/warp_country.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';

const _dePrefix = '2a01:4f8:c2c:123f:64:5::';
const _dePrefix2 = '2001:67c:2960:6464::';
const _gbPrefix = '2a00:1098:2c:0:0:5::';
const _now = 1780000000000;

WarpCountryGateway gw(
  String prefix,
  String country,
  String city, {
  bool verified = false,
}) =>
    WarpCountryGateway(
      prefix: prefix,
      country: country,
      city: city,
      verified: verified,
    );

WarpCountryProbe probe({
  bool ok = true,
  int? rttMs,
  double? mbps,
  String? exitLoc,
  String? colo,
  int at = _now,
}) =>
    WarpCountryProbe(
      ok: ok,
      rttMs: rttMs,
      mbps: mbps,
      exitLoc: exitLoc,
      colo: colo,
      at: at,
    );

void main() {
  group('C-1 mirror — NAT64 endpoint math (donor embed/endpoint)', () {
    test('canned prefix + WG anycast → the spec endpoint', () {
      expect(
        warpGatewayEndpoint(_gbPrefix),
        '[2a00:1098:2c:0:0:5:a29f:c001]:2408',
      );
    });

    test('MASQUE proto → 443 with the MASQUE anycast', () {
      expect(
        warpGatewayEndpoint(_gbPrefix, proto: 'masque'),
        '[2a00:1098:2c:0:0:5:a29f:c601]:443',
      );
    });

    test('malformed prefix → null', () {
      expect(warpGatewayEndpoint('not-an-address'), isNull);
      expect(warpGatewayEndpoint('1.2.3.4'), isNull);
      expect(embedWarpIpv4(_gbPrefix, '999.1.1.1'), isNull);
    });

    test('gateway key is the 96-bit prefix hex', () {
      expect(warpGatewayKey(_gbPrefix), '2a001098002c000000000005');
      expect(warpGatewayKey('bogus'), isNull);
    });
  });

  group('C-5 — probe isolation + channel-level startPing', () {
    test('probe dirs differ from every live dir', () {
      for (final d in kWarpProbeDirs) {
        expect(kWarpLiveDirs, isNot(contains(d)));
      }
      expect(kWarpProbeDirs.toSet().length, 4);
    });

    test('probe ports differ from every live port', () {
      for (final p in kWarpProbePorts) {
        expect(kWarpLivePorts, isNot(contains(p)));
      }
      expect(kWarpProbePorts.toSet().length, 4);
    });

    testWidgets('mocked startPing returns a canned probe map',
        (tester) async {
      const channel = MethodChannel(kWarpCountryChannel);
      final messenger = TestDefaultBinaryMessengerBinding.instance
          .defaultBinaryMessenger;
      final de = gw(_dePrefix, 'DE', 'Nuremberg', verified: true);
      messenger.setMockMethodCallHandler(channel, (call) async {
        if (call.method == 'startPing') {
          return {
            de.key: {
              'ok': true,
              'rttMs': 120,
              'mbps': 7.4,
              'loc': 'DE',
              'colo': 'FRA',
              'at': _now,
            },
          };
        }
        return null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final probes = await WarpCountryClient().startPing();
      final p = probes[de.key]!;
      expect(p.ok, isTrue);
      expect(p.rttMs, 120);
      expect(p.mbps, 7.4);
      expect(p.exitLoc, 'DE');
      expect(p.colo, 'FRA');
    });

    testWidgets('page state shows the canned probe after a per-country ping',
        (tester) async {
      // Build 2183 (W-SCANZERO): M-4 removed Ping All — the
      // per-row ping action provisions the probe identity
      // first (same `_pingCountry` path), which needs
      // `dataDir` — seed a valid lane-0 identity so the page
      // takes the sync reuse path (no registration, no real
      // I/O under the FakeAsync zone). Without the mock the
      // unanswered channel call hangs the provisioning step.
      final messenger = TestDefaultBinaryMessengerBinding.instance
          .defaultBinaryMessenger;
      final temp = Directory.systemTemp.createTempSync('warp2175-c5');
      addTearDown(() => temp.deleteSync(recursive: true));
      const android = MethodChannel('app/android');
      messenger.setMockMethodCallHandler(android, (call) async {
        if (call.method == 'dataDir') return '${temp.path}/aether';
        return null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(android, null));
      final lane0 = File('${temp.path}/no_backup/warp/probe0/tunnel.toml');
      lane0.parent.createSync(recursive: true);
      lane0.writeAsStringSync('device_id = '
          '"11111111-2222-3333-4444-555555555555"\n'
          'access_token = "seeded-token"\n'
          'wg_private_key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="\n'
          'wg_peer_public_key = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="\n');
      final fake = _FakeClient();
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: WarpCountryPage(xray: XrayController(), client: fake),
        ),
      );
      await tester.pumpAndSettle();
      // Build 2183 (W-SCANZERO): M-4 removed the Ping All
      // button — the per-country ping action (the speed
      // icon on a row) is the ping entry now. DE is the
      // first row, and the fake returns the canned DE probe
      // for it.
      expect(find.byTooltip('Ping'), findsWidgets);
      await tester.tap(find.byTooltip('Ping').first);
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      // The canned DE probe: 120 ms, 7.4 Mbit/s, exit DE / FRA.
      expect(find.textContaining('120 ms'), findsWidgets);
      expect(find.textContaining('7.4 Mbit/s'), findsWidgets);
      expect(find.textContaining('DE / FRA'), findsWidgets);
    });
  });

  group('C-6 — selection → peer mapping', () {
    final gateways = [
      gw(_dePrefix, 'DE', 'Nuremberg', verified: true),
      gw(_dePrefix2, 'DE', 'Frankfurt', verified: true),
      gw(_gbPrefix, 'GB', 'London', verified: true),
    ];
    final de = gateways[0];
    final de2 = gateways[1];
    final gb = gateways[2];

    test('"DE" → endpoint equals pick("DE")', () {
      final endpoint = pickWarpEndpoint(
        selection: 'DE',
        gateways: gateways,
        probes: {
          de.key: probe(rttMs: 328, mbps: 7.4),
          de2.key: probe(rttMs: 120),
        },
        nowMs: _now,
      );
      // Trace-only (120 ms, no speed) outranks… no: the gateway that
      // carried the speed test (evidence 0) wins over trace-only (1).
      expect(endpoint, de.endpoint());
    });

    test('"" → no peer key in AetherOptions.toMap', () {
      final options = const AetherOptions();
      expect(options.toMap('cfwarp').containsKey('peer'), isFalse);
      expect(
        pickWarpEndpoint(
          selection: '',
          gateways: gateways,
          probes: const {},
          nowMs: _now,
        ),
        isNull,
      );
    });

    test('"fastest" → endpoint of the best measured gateway', () {
      final endpoint = pickWarpEndpoint(
        selection: 'fastest',
        gateways: gateways,
        probes: {
          gb.key: probe(rttMs: 220, mbps: 1.0, exitLoc: 'GB'),
          de.key: probe(rttMs: 328, mbps: 7.4, exitLoc: 'DE'),
        },
        nowMs: _now,
      );
      // Both carried the speed test; the shorter RTT wins — but
      // evidence ties, so RTT breaks it: GB 220 ms beats DE 328 ms.
      expect(endpoint, gb.endpoint());
    });

    test('one recorded failure demotes exactly one evidence step', () {
      final clean = pickWarpEndpoint(
        selection: 'DE',
        gateways: gateways,
        probes: {de.key: probe(rttMs: 100, mbps: 9.0)},
        nowMs: _now,
      );
      final demoted = pickWarpEndpoint(
        selection: 'DE',
        gateways: gateways,
        probes: {de.key: probe(rttMs: 100, mbps: 9.0)},
        failures: {de.key: 1},
        nowMs: _now,
      );
      expect(clean, de.endpoint());
      // Evidence 0 + 1 failure = 1 (trace-only tier) still beats the
      // unmeasured Frankfurt gateway (evidence 2).
      expect(demoted, de.endpoint());
      final twice = pickWarpEndpoint(
        selection: 'DE',
        gateways: gateways,
        probes: {de.key: probe(rttMs: 100, mbps: 9.0)},
        failures: {de.key: 2},
        nowMs: _now,
      );
      // Evidence 0 + 2 = 2, tied with unmeasured; the measured RTT
      // breaks the tie, so DE still wins — the demotion is one step
      // per failure, not a ban.
      expect(twice, de.endpoint());
    });

    test('stale probes (> 6 h) count as unmeasured', () {
      expect(
        warpProbeEvidence(
          probe(rttMs: 50, mbps: 9.0, at: _now - kWarpProbeFreshMs - 1),
          nowMs: _now,
        ),
        2,
      );
      expect(
        warpProbeEvidence(probe(rttMs: 50, mbps: 9.0, at: _now), nowMs: _now),
        0,
      );
    });

    test('applyCountryToWarp pins the peer on every live path',
        () async {
      final temp = await Directory.systemTemp.createTemp('warp2175');
      addTearDown(() => temp.delete(recursive: true));
      const android = MethodChannel('app/android');
      final messenger = TestDefaultBinaryMessengerBinding.instance
          .defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(android, (call) async {
        if (call.method == 'dataDir') return temp.path;
        return null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(android, null));
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      final fake = _FakeClient();
      final endpoint = await applyCountryToWarp(
        cfwarp: cfwarp,
        masque: masque,
        xray: xray,
        selection: 'DE',
        client: fake,
      );
      expect(endpoint, isNotNull);
      expect(cfwarp.options.peer, endpoint);
      expect(
        cfwarp.options.toMap('cfwarp')['peer'],
        endpoint,
      );
      expect(xray.warpProfile.peer, endpoint);
      // Auto clears every peer again.
      final cleared = await applyCountryToWarp(
        cfwarp: cfwarp,
        masque: masque,
        xray: xray,
        selection: '',
        client: fake,
      );
      expect(cleared, isNull);
      expect(cfwarp.options.peer, isNull);
      expect(
        cfwarp.options.toMap('cfwarp').containsKey('peer'),
        isFalse,
      );
      expect(xray.warpProfile.peer, '');
      cfwarp.dispose();
      masque.dispose();
      xray.dispose();
    });
  });

  group('F-2 — live controller threading (same-session country application)', () {
    // Sync temp dir: async file I/O never completes under the
    // testWidgets FakeAsync zone (build 2175, F-2 diagnosis).
    Directory mockPlatform(TestDefaultBinaryMessenger messenger) {
      final temp = Directory.systemTemp.createTempSync('warp2175-f2');
      addTearDown(() => temp.deleteSync(recursive: true));
      const android = MethodChannel('app/android');
      const channel = MethodChannel(kWarpCountryChannel);
      messenger.setMockMethodCallHandler(android, (call) async {
        if (call.method == 'dataDir') return temp.path;
        return null;
      });
      messenger.setMockMethodCallHandler(channel, (call) async {
        switch (call.method) {
          case 'hasIpv6Route':
            return true;
          case 'getSelection':
            return '';
          case 'getCountries':
            return <dynamic>[];
          case 'getGateways':
            return <dynamic>[];
          case 'getProbes':
            return <String, dynamic>{};
        }
        return null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(android, null));
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      return temp;
    }

    testWidgets('openWarpSettings carries the live controllers',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockPlatform(messenger);
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => openWarpSettings(
                  context,
                  xray,
                  cfwarp: cfwarp,
                  masque: masque,
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      // Bounded pumps, not pumpAndSettle: the shell's live
      // controllers keep frames coming (poll timers), so settle
      // never returns. The pushed page's fields are set at
      // construction — a few pumped frames are enough.
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump(const Duration(milliseconds: 100));
      final page = tester.widget<WarpSettingsPage>(
        find.byType(WarpSettingsPage),
      );
      expect(identical(page.cfwarp, cfwarp), isTrue);
      expect(identical(page.masque, masque), isTrue);
      cfwarp.dispose();
      masque.dispose();
      xray.dispose();
    });

    testWidgets(
        'WarpSettingsPage forwards the live controllers to the country page',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockPlatform(messenger);
      // Tall viewport: the settings page is long and its text
      // fields each own a Scrollable, so scrolling to the row
      // by finder is ambiguous — make the whole page fit.
      tester.view.physicalSize = const Size(800, 3000);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: WarpSettingsPage(xray: xray, cfwarp: cfwarp, masque: masque),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      await tester.tap(find.text('Warp country'));
      // Bounded pumps, not pumpAndSettle (see the test above).
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump(const Duration(milliseconds: 100));
      final page = tester.widget<WarpCountryPage>(
        find.byType(WarpCountryPage),
      );
      // The SAME instances — the country page applies the peer to
      // these, so a same-session connect sees the picked country
      // without a restart.
      expect(identical(page.cfwarp, cfwarp), isTrue);
      expect(identical(page.masque, masque), isTrue);
      cfwarp.dispose();
      masque.dispose();
      xray.dispose();
    });
  });

  group('fix C — ladder/country/cleanup (adversarial review)', () {
    Directory mockDataDir(TestDefaultBinaryMessenger messenger) {
      final temp = Directory.systemTemp.createTempSync('warp2175-fixc');
      addTearDown(() => temp.deleteSync(recursive: true));
      const android = MethodChannel('app/android');
      // dataDir points INSIDE temp: the stores file under
      // dataDir().parent, so the ladder/options files land in
      // temp itself (not the shared system-temp parent).
      messenger.setMockMethodCallHandler(android, (call) async {
        if (call.method == 'dataDir') return '${temp.path}/aether';
        return null;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(android, null));
      return temp;
    }

    test('M2: resolution failure throws, keeps the previous peer, '
        'leaves the selection unapplied', () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockDataDir(messenger);
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        masque.dispose();
        xray.dispose();
      });
      final client = _FlakyClient();
      final pinned = await applyCountryToWarp(
        cfwarp: cfwarp,
        masque: masque,
        xray: xray,
        selection: 'DE',
        client: client,
      );
      expect(pinned, isNotNull);
      expect(cfwarp.options.peer, pinned);
      expect(xray.warpProfile.peer, pinned);
      expect(client.selection, 'DE');
      // The catalogue goes away: the same selection must now
      // throw, keep the peer, and leave the stored selection.
      client.failResolve = true;
      await expectLater(
        applyCountryToWarp(
          cfwarp: cfwarp,
          masque: masque,
          xray: xray,
          selection: 'DE',
          client: client,
        ),
        throwsA(isA<StateError>()),
      );
      expect(cfwarp.options.peer, pinned);
      expect(xray.warpProfile.peer, pinned);
      expect(client.selection, 'DE');
    });

    test('H2: reapply is a no-op for Auto — the quick-start pins stand',
        () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockDataDir(messenger);
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        masque.dispose();
        xray.dispose();
      });
      final fake = _FakeClient();
      const winner = '[2a01:4f8:c2c:123f:64:5::]:2408';
      await cfwarp.setOptions(cfwarp.options.copyWith(peer: winner));
      xray.warpProfile.peer = winner;
      await xray.saveWarpProfile();
      final out = await reapplyCountryAfterQuickStart(
        cfwarp: cfwarp,
        masque: masque,
        xray: xray,
        client: fake,
      );
      expect(out, isNull);
      expect(cfwarp.options.peer, winner);
      expect(xray.warpProfile.peer, winner);
    });

    test('H2: reapply re-pins the stored country after a quick-start',
        () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockDataDir(messenger);
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        masque.dispose();
        xray.dispose();
      });
      final fake = _FakeClient();
      await fake.setSelection('DE');
      await cfwarp.setOptions(
        cfwarp.options.copyWith(peer: 'winner-scan:2408'),
      );
      final out = await reapplyCountryAfterQuickStart(
        cfwarp: cfwarp,
        masque: masque,
        xray: xray,
        client: fake,
      );
      expect(out, isNotNull);
      expect(out, isNot('winner-scan:2408'));
      expect(cfwarp.options.peer, out);
      expect(xray.warpProfile.peer, out);
    });

    test('H2: reapply throws when the stored country cannot be '
        'resolved', () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockDataDir(messenger);
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        masque.dispose();
        xray.dispose();
      });
      final client = _FlakyClient();
      await client.setSelection('DE');
      client.failResolve = true;
      await expectLater(
        reapplyCountryAfterQuickStart(
          cfwarp: cfwarp,
          masque: masque,
          xray: xray,
          client: client,
        ),
        throwsA(isA<StateError>()),
      );
    });

    test('H3: warpConnectFailureEndpoint gates on a stored non-Auto '
        'selection and an attempted peer', () {
      expect(
        warpConnectFailureEndpoint(peer: 'p:2408', selection: 'DE'),
        'p:2408',
      );
      expect(
        warpConnectFailureEndpoint(peer: 'p:2408', selection: 'fastest'),
        'p:2408',
      );
      expect(warpConnectFailureEndpoint(peer: 'p:2408', selection: ''), isNull);
      expect(warpConnectFailureEndpoint(peer: '', selection: 'DE'), isNull);
      expect(warpConnectFailureEndpoint(peer: null, selection: 'DE'), isNull);
    });

    test('H3: recordWarpConnectFailure reports the endpoint as a '
        'failure', () async {
      final client = _CapturingClient();
      await recordWarpConnectFailure(
        client: client,
        endpoint: '[2a01:4f8:c2c:123f:64:5::]:2408',
      );
      expect(client.lastReportEndpoint, '[2a01:4f8:c2c:123f:64:5::]:2408');
      expect(client.lastReportOk, isFalse);
    });

    test('H3: a failed connect calls onConnectFailure with the country '
        'peer in force', () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockDataDir(messenger);
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        masque.dispose();
        xray.dispose();
      });
      final fake = _FakeClient();
      final pinned = await applyCountryToWarp(
        cfwarp: cfwarp,
        masque: masque,
        xray: xray,
        selection: 'DE',
        client: fake,
      );
      expect(pinned, isNotNull);
      final reported = <String>[];
      cfwarp.onConnectFailure = (peer) async {
        reported.add(peer);
      };
      // No engine on the other side of the channel: the identity
      // cannot be made, so the connect throws — and the hook
      // must have run with the country peer first.
      await expectLater(cfwarp.connect(), throwsA(isA<StateError>()));
      expect(reported, [pinned]);
    });

    test('H3: a failed connect with no peer reports nothing', () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      mockDataDir(messenger);
      final cfwarp = AetherController('cfwarp');
      addTearDown(cfwarp.dispose);
      final reported = <String>[];
      cfwarp.onConnectFailure = (peer) async {
        reported.add(peer);
      };
      await expectLater(cfwarp.connect(), throwsA(isA<StateError>()));
      expect(reported, isEmpty);
    });

    test('H1: a failed connect with no pinned peer marks the attempted '
        'protocol blocked on this network', () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final temp = mockDataDir(messenger);
      final cfwarp = AetherController('cfwarp');
      addTearDown(cfwarp.dispose);
      await expectLater(cfwarp.connect(), throwsA(isA<StateError>()));
      // The channel mock answers nothing, so the network files
      // under 'none' (SHA-256("none")[:16] = 140bedbf9c3f6d56,
      // v4 — no IPv6 route is reported) and the default protocol
      // is masque.
      final ladderFile = File('${temp.path}/warp/ladder.json');
      expect(await ladderFile.exists(), isTrue);
      final doc = jsonDecode(await ladderFile.readAsString())
          as Map<String, dynamic>;
      expect(doc.containsKey('140bedbf9c3f6d56|v4|masque'), isTrue);
    });

    test('H1: a failed connect with a pinned peer marks nothing — the '
        'ladder stops at a user pin', () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final temp = mockDataDir(messenger);
      final cfwarp = AetherController('cfwarp');
      final masque = AetherController('masque');
      final xray = XrayController();
      addTearDown(() {
        cfwarp.dispose();
        masque.dispose();
        xray.dispose();
      });
      final fake = _FakeClient();
      final pinned = await applyCountryToWarp(
        cfwarp: cfwarp,
        masque: masque,
        xray: xray,
        selection: 'DE',
        client: fake,
      );
      expect(pinned, isNotNull);
      await expectLater(cfwarp.connect(), throwsA(isA<StateError>()));
      final ladderFile = File('${temp.path}/warp/ladder.json');
      expect(await ladderFile.exists(), isFalse);
    });

    test('L4: warpBestMeasuredGateway — a faster gateway wins without '
        'an rtt reading', () {
      final a = gw(_dePrefix, 'DE', 'Nuremberg', verified: true);
      final b = gw(_dePrefix2, 'DE', 'Frankfurt', verified: true);
      // The old rule needed BOTH mbps and rttMs on both sides:
      // Frankfurt's 40 Mbit/s with no rtt reading never won.
      expect(
        warpBestMeasuredGateway([a, b], {
          a.key: probe(rttMs: 50, mbps: 5.0, at: _now),
          b.key: probe(mbps: 40.0, at: _now),
        }),
        b,
      );
      // Higher speed wins when both measured one; rtt breaks the tie.
      expect(
        warpBestMeasuredGateway([a, b], {
          a.key: probe(rttMs: 200, mbps: 40.0, at: _now),
          b.key: probe(rttMs: 60, mbps: 40.0, at: _now),
        }),
        b,
      );
      // Shorter rtt wins when neither measured a speed.
      expect(
        warpBestMeasuredGateway([a, b], {
          a.key: probe(rttMs: 120, at: _now),
          b.key: probe(rttMs: 60, at: _now),
        }),
        b,
      );
      // Nothing measured → first listed; dead gateways are skipped.
      expect(warpBestMeasuredGateway([a, b], {}), a);
      expect(
        warpBestMeasuredGateway([a, b], {
          a.key: probe(ok: false, at: _now),
          b.key: probe(rttMs: 90, at: _now),
        }),
        b,
      );
    });
  });
}

/// Fake plugin client: canned catalogue + probes, no platform.
class _FakeClient extends WarpCountryClient {
  String _selection = '';

  /// The selection the client last persisted (the plugin store).
  String get selection => _selection;

  final Map<String, WarpCountryProbe> _probes = {};

  @override
  Future<bool?> hasIpv6Route() async => true;

  @override
  Future<String> getSelection() async => _selection;

  @override
  Future<void> setSelection(String selection) async {
    _selection = selection;
  }

  @override
  Future<List<WarpCountryInfo>> getCountries() async => const [
        WarpCountryInfo(code: 'DE', verified: true, gatewayCount: 2),
        WarpCountryInfo(code: 'GB', verified: true, gatewayCount: 1),
      ];

  @override
  Future<List<WarpCountryGateway>> getGateways(String country) async {
    if (country.isEmpty) {
      return [
        gw(_dePrefix, 'DE', 'Nuremberg', verified: true),
        gw(_dePrefix2, 'DE', 'Frankfurt', verified: true),
        gw(_gbPrefix, 'GB', 'London', verified: true),
      ];
    }
    if (country.toUpperCase() == 'DE') {
      return [
        gw(_dePrefix, 'DE', 'Nuremberg', verified: true),
        gw(_dePrefix2, 'DE', 'Frankfurt', verified: true),
      ];
    }
    return [gw(_gbPrefix, 'GB', 'London', verified: true)];
  }

  @override
  Future<Map<String, WarpCountryProbe>> getProbes() async =>
      Map.of(_probes);

  @override
  Future<Map<String, WarpCountryProbe>> startPing({String? country}) async {
    final de = gw(_dePrefix, 'DE', 'Nuremberg', verified: true);
    _probes[de.key] = probe(
      rttMs: 120,
      mbps: 7.4,
      exitLoc: 'DE',
      colo: 'FRA',
      at: DateTime.now().millisecondsSinceEpoch,
    );
    return Map.of(_probes);
  }

  @override
  Future<String?> resolveEndpoint({
    String? country,
    bool fastest = false,
    String proto = 'wg',
  }) async {
    final gateways = await getGateways(country ?? '');
    return pickWarpEndpoint(
      selection: fastest ? kWarpCountryFastest : (country ?? ''),
      gateways: gateways,
      probes: _probes,
      nowMs: _now,
    );
  }
}

/// A fake whose catalogue disappears on demand (the M2/H2
/// resolution-failure path), sharing the same stored selection.
class _FlakyClient extends _FakeClient {
  bool failResolve = false;

  @override
  Future<List<WarpCountryGateway>> getGateways(String country) async {
    if (failResolve) throw StateError('no gateways');
    return super.getGateways(country);
  }
}

/// A fake that captures outcome reports instead of sending them
/// down the channel (the H3 demotion path).
class _CapturingClient extends _FakeClient {
  String? lastReportEndpoint;
  bool? lastReportOk;

  @override
  Future<void> reportOutcome({
    required String endpoint,
    required bool ok,
  }) async {
    lastReportEndpoint = endpoint;
    lastReportOk = ok;
  }
}
