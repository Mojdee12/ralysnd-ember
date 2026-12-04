import 'dart:convert';
import 'dart:io';

import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/diagnostics.dart';
import 'package:firefox_vpn/xray/diagnostics_qr.dart';
import 'package:firefox_vpn/xray/warp_quick_start.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

// Build 2162, workstream C — items 2, 3, 10.
//
// Item 2 (STUN / NAT): the classification truth table, the
// STUN test-config variant pin (udp:true ONLY there), the
// platform + native wiring pins, and the gate.
// Item 3 (WARP quick start): orchestration source pins —
// the button calls ensureIdentity for both slots, scans,
// and pins (AetherOptions.peer + WarpProfile.peer).
// Item 10 (diagnostics pull by QR): token shape, the
// token-path/404 behaviour over a REAL HttpServer, and
// the gate. Privacy pin: the dialog serves
// oneTapReportText, never raw logs.

String _read(String path) => File(path).readAsStringSync();

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('2162 item 2 — NAT classification truth table', () {
    test('same mapped port across servers → cone', () {
      expect(
        classifyNat2162({
          'stun.l.google.com:19302': '203.0.113.7:40000',
          'stun.cloudflare.com:3478': '203.0.113.7:40000',
        }),
        NatKind2162.cone,
      );
      // Same port, different mapped IP (multi-homed exit):
      // the classification keys on the PORT, per spec.
      expect(
        classifyNat2162({
          'a': '203.0.113.7:40000',
          'b': '198.51.100.9:40000',
        }),
        NatKind2162.cone,
      );
    });

    test('different mapped ports → symmetric', () {
      expect(
        classifyNat2162({
          'a': '203.0.113.7:40000',
          'b': '203.0.113.7:40001',
        }),
        NatKind2162.symmetric,
      );
    });

    test('no UDP response from any server → UDP-blocked', () {
      expect(
        classifyNat2162({'a': '', 'b': ''}),
        NatKind2162.udpBlocked,
      );
      expect(classifyNat2162(const {}), NatKind2162.udpBlocked);
      expect(
        classifyNat2162({'a': 'not-an-address', 'b': ''}),
        NatKind2162.udpBlocked,
      );
    });

    test('a single answer → unknown (cannot distinguish)', () {
      expect(
        classifyNat2162({'a': '203.0.113.7:40000', 'b': ''}),
        NatKind2162.unknown,
      );
    });

    test('the verdict text never promises RFC 3489 labels', () {
      for (final kind in [
        {'a': '1.2.3.4:5000', 'b': '1.2.3.4:5000'},
        {'a': '1.2.3.4:5000', 'b': '1.2.3.4:6000'},
        {'a': '', 'b': ''},
        {'a': '1.2.3.4:5000', 'b': ''},
      ]) {
        final text = natVerdictText2162(kind);
        expect(text.contains('restricted'), isFalse, reason: text);
        expect(text.contains('full-cone'), isFalse, reason: text);
      }
      expect(
        natVerdictText2162({'a': '', 'b': ''}).contains('UDP'),
        isTrue,
      );
    });
  });

  group('2162 item 2 — STUN wiring', () {
    test('the gate defaults OFF and round-trips', () {
      final s = XraySettings();
      expect(s.stunNatTest, isFalse);
      s.stunNatTest = true;
      expect(XraySettings.fromJson(s.toJson()).stunNatTest, isTrue);
      expect(XraySettings.fromJson(const {}).stunNatTest, isFalse);
    });

    test('STUN config variant: udp:true ONLY for the STUN variant', () {
      final p = Profile(
        id: 'p1',
        protocol: Protocol.vless,
        address: 'example.com',
        port: 443,
        uuidOrPassword: 'b831381d-6324-4d53-ad4f-8cda48b30811',
      );
      Map<String, dynamic> inboundOf(String config) =>
          (((jsonDecode(config) as Map).cast<String, dynamic>()['inbounds']
                      as List)
                  .first as Map)
              .cast<String, dynamic>();
      final dnsVariant = inboundOf(buildTestConfig(p, XraySettings()));
      expect(
        (dnsVariant['settings'] as Map)['udp'],
        isFalse,
        reason: 'the existing DNS test config must stay udp:false',
      );
      final stunVariant = inboundOf(buildStunTestConfig(p, XraySettings()));
      expect((stunVariant['settings'] as Map)['udp'], isTrue);
      expect(stunVariant['protocol'], 'socks');
    });

    test('Dart wrapper, checker stage and controller gate are wired', () {
      final platform = _read('lib/xray/xray_platform.dart');
      // N-5: the wrapper is nullable — null means the test
      // could not run (unknown), never a UDP-blocked verdict.
      expect(platform.contains("static Future<Map<String, String>?> stunTest("), isTrue);
      expect(platform.contains("'xrayStunTest'"), isTrue);
      final controller = _read('lib/xray/xray_controller.dart');
      expect(controller.contains('settings.stunNatTest'), isTrue);
      expect(controller.contains('buildStunTestConfig(p, settings)'), isTrue);
      expect(controller.contains('stunServers2162'), isTrue);
      // At least two public STUN servers are asked.
      expect(stunServers2162.length, greaterThanOrEqualTo(2));
    });

    test('Kotlin mirrors dnsPingViaConfig (compile gate is CI)', () {
      final kt = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/XrayTester.kt',
      );
      expect(kt.contains('fun stunTestViaConfig('), isTrue);
      expect(kt.contains('private fun stunViaSocks('), isTrue);
      expect(kt.contains('parseStunMappedAddress'), isTrue);
      // RFC 5389 magic cookie + XOR-MAPPED-ADDRESS attr.
      expect(kt.contains('0x2112'), isTrue);
      expect(kt.contains('0x0020'), isTrue);
      final main = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/MainActivity.kt',
      );
      expect(main.contains('"xrayStunTest" ->'), isTrue);
      expect(main.contains('XrayTester.stunTestViaConfig('), isTrue);
    });

    test('the checker adds the STUN stage only with a probe', () async {
      final p = Profile(id: 'p1', protocol: Protocol.vless);
      final withStun = ConnectionChecker(
        tcp: (_, _) async => -1,
        stun: (_) async => {
          'a': '203.0.113.7:40000',
          'b': '203.0.113.7:40000',
        },
      );
      final stages = await withStun.checkProfile(p);
      final stun = stages.where((s) => s.title == 'NAT type (STUN)');
      expect(stun, hasLength(1));
      expect(stun.single.ok, isTrue);
      expect(stun.single.detail.contains('Cone NAT'), isTrue);
      final without = ConnectionChecker(tcp: (_, _) async => -1);
      final plain = await without.checkProfile(p);
      expect(plain.any((s) => s.title == 'NAT type (STUN)'), isFalse);
    });

    test('N-5: a channel failure classifies unknown, never UDP-blocked',
        () async {
      final p = Profile(id: 'p1', protocol: Protocol.vless);
      final broken = ConnectionChecker(
        tcp: (_, _) async => -1,
        stun: (_) async => null, // the test could not run
      );
      final stages = await broken.checkProfile(p);
      final stun = stages.singleWhere((s) => s.title == 'NAT type (STUN)');
      expect(stun.detail, stunChannelFailureText2162());
      expect(stun.detail.contains('unknown'), isTrue);
      expect(stun.detail.contains('appears blocked'), isFalse);
      // Silence from a test that RAN is still UDP-blocked —
      // the two shapes stay distinct.
      expect(
        classifyNat2162({'a': '', 'b': ''}),
        NatKind2162.udpBlocked,
      );
    });

    test('N-5: the platform wrapper returns null on channel failure',
        () async {
      void mock(Future<Object?> Function(MethodCall call)? handler) {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(
              const MethodChannel('app/android'),
              handler,
            );
        addTearDown(
          () => TestDefaultBinaryMessengerBinding
              .instance
              .defaultBinaryMessenger
              .setMockMethodCallHandler(
                const MethodChannel('app/android'),
                null,
              ),
        );
      }

      // A throwing channel → null (could not run).
      mock((call) async => throw PlatformException(code: 'x'));
      expect(await XrayPlatform.stunTest('{}', ['a:1', 'b:2']), isNull);
      // A null reply → null.
      mock((call) async => null);
      expect(await XrayPlatform.stunTest('{}', ['a:1', 'b:2']), isNull);
      // A real answer with silence → the all-'' map (the
      // test ran; UDP-blocked is then an honest verdict).
      mock(
        (call) async => {
          'results': {'a:1': '203.0.113.7:40000'},
        },
      );
      expect(await XrayPlatform.stunTest('{}', ['a:1', 'b:2']), {
        'a:1': '203.0.113.7:40000',
        'b:2': '',
      });
    });

    test('W-7: the Kotlin STUN parser is hardened (source pins)', () {
      final kt = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/XrayTester.kt',
      );
      // The message-length field bounds the attribute walk.
      expect(kt.contains('val declaredEnd = 20 + u16(2)'), isTrue);
      // A non-IPv4 mapped attribute is skipped, not fatal:
      // the family check no longer returns "" for the parse.
      expect(kt.contains('payload[v + 1] != 0x01.toByte()) return ""'), isFalse);
      // The SOCKS UDP FRAG byte is checked before stripping.
      expect(kt.contains('buffer[2] != 0.toByte()'), isTrue);
      // Cookie + transaction checks stay.
      expect(kt.contains('0x2112'), isTrue);
      expect(kt.contains('payload[8 + i] != txn[i]'), isTrue);
      // W-3: the gateway lookup prefers non-VPN networks.
      final main = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/MainActivity.kt',
      );
      expect(main.contains('TRANSPORT_VPN'), isTrue);
      expect(main.contains('cm.allNetworks'), isTrue);
    });
  });

  group('2162 item 3 — WARP quick start', () {
    test('the gate defaults OFF and round-trips', () {
      final s = XraySettings();
      expect(s.warpQuickStart, isFalse);
      s.warpQuickStart = true;
      expect(XraySettings.fromJson(s.toJson()).warpQuickStart, isTrue);
      expect(XraySettings.fromJson(const {}).warpQuickStart, isFalse);
    });

    test('orchestration pins: both slots, scan, pin', () {
      final src = _read('lib/xray/warp_quick_start.dart');
      // (a) ensureIdentity for BOTH Aether slots.
      expect(
        src.contains("AetherPlatform.ensureIdentity('cfwarp'"),
        isTrue,
      );
      expect(
        src.contains("AetherPlatform.ensureIdentity('masque'"),
        isTrue,
      );
      // (b) the existing endpoint scan for each slot.
      expect(src.contains('await slot.scanEndpoints();'), isTrue);
      // (b) the Xray-chain WG leg: scanner over ≤10 candidates.
      expect(src.contains('WgEndpointScanner().scan('), isTrue);
      expect(src.contains('warpScanCandidates(p).take(10)'), isTrue);
      // (c) pins: AetherOptions.peer for the slots,
      // WarpProfile.peer for the WG leg.
      expect(src.contains('slot.options.copyWith(peer: scan.server)'), isTrue);
      expect(src.contains('xray.warpProfile.peer = results.first.endpoint'), isTrue);
      expect(src.contains('await xray.saveWarpProfile();'), isTrue);
    });

    test('W-5: scan freshness — only this run\'s result may be pinned', () {
      final runStart = DateTime(2026, 12, 2, 12, 0, 0);
      expect(
        warpScanIsFresh2162(runStart.add(const Duration(seconds: 30)), runStart),
        isTrue,
      );
      // A result from a previous run (the superseded-scan
      // shape: lastScan kept its old value) is stale.
      expect(
        warpScanIsFresh2162(
          runStart.subtract(const Duration(days: 2)),
          runStart,
        ),
        isFalse,
      );
      expect(
        warpScanIsFresh2162(
          runStart.subtract(const Duration(minutes: 5)),
          runStart,
        ),
        isFalse,
      );
      final src = _read('lib/xray/warp_quick_start.dart');
      expect(src.contains('warpScanIsFresh2162(scan.at, runStartedAt)'), isTrue);
      expect(src.contains('was not pinned'), isTrue);
      // Each slot's ensureIdentity is wrapped on its own and
      // its failure is surfaced in that slot's notes.
      expect(src.contains('cfwarpIdentityFailed'), isTrue);
      expect(src.contains('masqueIdentityFailed'), isTrue);
      expect(src.contains('preparing its identity failed'), isTrue);
    });

    test('the button is gated on the WARP page and wired by the shell', () {
      final page = _read('lib/ui/ember/aether_pages.dart');
      expect(page.contains('xray!.settings.warpQuickStart'), isTrue);
      expect(page.contains('runWarpQuickStart2162('), isTrue);
      // PIN UPDATED by build 2167 (WS4): the button label
      // is localized now — the page reads it from the ARB
      // key emberAetherPagesQuickStart (en text preserved
      // in app_en.arb).
      expect(page.contains('emberAetherPagesQuickStart'), isTrue);
      final home = _read('lib/ui/ember/ember_home.dart');
      expect(
        home.contains('WarpHomePage(warp: warp, masque: masque, xray: xray)'),
        isTrue,
      );
    });
  });

  group('2162 item 10 — diagnostics pull by QR', () {
    test('the gate defaults OFF and round-trips', () {
      final s = XraySettings();
      expect(s.diagnosticsQrPull, isFalse);
      s.diagnosticsQrPull = true;
      expect(XraySettings.fromJson(s.toJson()).diagnosticsQrPull, isTrue);
      expect(XraySettings.fromJson(const {}).diagnosticsQrPull, isFalse);
    });

    test('the token is 256-bit hex and the path is exact', () {
      final token = newDiagnosticsQrToken();
      expect(token.length, 64);
      expect(RegExp(r'^[0-9a-f]{64}$').hasMatch(token), isTrue);
      expect(newDiagnosticsQrToken(), isNot(token));
      expect(diagnosticsQrPath(token), '/$token');
      expect(
        diagnosticsQrUrl('192.168.1.5', 8080, token),
        'http://192.168.1.5:8080/$token',
      );
      // The pure seam: only the exact token path serves.
      expect(diagnosticsQrPayloadFor('/$token', token, 'PAYLOAD'), 'PAYLOAD');
      expect(diagnosticsQrPayloadFor('/', token, 'PAYLOAD'), isNull);
      expect(diagnosticsQrPayloadFor('/logs', token, 'PAYLOAD'), isNull);
      expect(diagnosticsQrPayloadFor('/$token/x', token, 'PAYLOAD'), isNull);
    });

    test('a real server serves the payload ONLY at the token path', () async {
      // The binding (needed for the channel-mock tests)
      // installs a mock HttpClient — restore the real one
      // for the real-server tests.
      HttpOverrides.global = null;
      final server = await startDiagnosticsQrServer(
        host: '127.0.0.1',
        payload: 'REPORT-PAYLOAD',
      );
      addTearDown(() => server.close());
      final client = HttpClient();
      addTearDown(client.close);
      Future<(int, String)> get(String url) async {
        final req = await client.getUrl(Uri.parse(url));
        final resp = await req.close();
        final body = await resp.transform(utf8.decoder).join();
        return (resp.statusCode, body);
      }

      final ok = await get(server.url);
      expect(ok.$1, 200);
      expect(ok.$2, 'REPORT-PAYLOAD');
      for (final path in ['/', '/logs', '/favicon.ico', '/${server.token}x']) {
        final miss = await get('http://127.0.0.1:${server.port}$path');
        expect(miss.$1, 404, reason: path);
        expect(miss.$2.contains('REPORT-PAYLOAD'), isFalse);
      }
    });

    test('W-6: the budget rule — 4 downloads or 10 minutes', () {
      expect(diagnosticsQrMaxDownloads2162, 4);
      expect(diagnosticsQrMaxLifetime2162, const Duration(minutes: 10));
      expect(
        diagnosticsQrBudgetSpent2162(
          downloads: 3,
          elapsed: const Duration(minutes: 9),
        ),
        isFalse,
      );
      expect(
        diagnosticsQrBudgetSpent2162(
          downloads: 4,
          elapsed: const Duration(seconds: 5),
        ),
        isTrue,
      );
      expect(
        diagnosticsQrBudgetSpent2162(
          downloads: 0,
          elapsed: const Duration(minutes: 10),
        ),
        isTrue,
      );
    });

    test('W-6: a real server stops serving after the download budget',
        () async {
      HttpOverrides.global = null; // real HttpClient (see above)
      final server = await startDiagnosticsQrServer(
        host: '127.0.0.1',
        payload: 'REPORT-PAYLOAD',
      );
      addTearDown(() => server.close());
      final client = HttpClient();
      addTearDown(client.close);
      Future<int> get() async {
        final req = await client.getUrl(Uri.parse(server.url));
        final resp = await req.close();
        await resp.drain<void>();
        return resp.statusCode;
      }

      for (var i = 0; i < diagnosticsQrMaxDownloads2162; i++) {
        expect(await get(), 200, reason: 'download ${i + 1}');
      }
      // The budget is spent: the server closes itself even
      // though nobody closed the "dialog".
      await Future<void>.delayed(const Duration(milliseconds: 300));
      await expectLater(get(), throwsA(anything));
    });

    test('W-6: the dialog copy does not overclaim anonymity (pin)', () {
      final dialog = _read('lib/ui/ember/diagnostics_qr_dialog.dart');
      // PIN UPDATED by build 2167 (WS4): the disclosure
      // copy is localized now — the dialog reads it from
      // the ARB key emberDiagnosticsQrDialogScanThisCodeFrom;
      // the honesty phrases themselves are pinned in
      // app_en.arb, where the en text is preserved.
      expect(
        dialog.contains('emberDiagnosticsQrDialogScanThisCodeFrom'),
        isTrue,
      );
      final en = _read('lib/l10n/app_en.arb');
      expect(en.contains('profile names'), isTrue);
      expect(en.contains('in clear text'), isTrue);
      expect(en.contains('4 downloads or 10 minutes'), isTrue);
    });

    test('privacy + lifetime pins: report only, dialog-owned server', () {
      final dialog = _read('lib/ui/ember/diagnostics_qr_dialog.dart');
      // The served payload is oneTapReportText — and the
      // raw-log reader is never referenced by the feature.
      expect(dialog.contains('oneTapReportText('), isTrue);
      expect(dialog.contains('readLogs'), isFalse);
      expect(dialog.contains('lanAddress()'), isTrue);
      expect(dialog.contains('QrImageView('), isTrue);
      // The server closes when the dialog is dismissed.
      expect(dialog.contains('server.close()'), isTrue);
      final qr = _read('lib/xray/diagnostics_qr.dart');
      expect(qr.contains('HttpServer.bind(host, 0)'), isTrue);
      expect(qr.contains('HttpStatus.notFound'), isTrue);
      // The Logs-page row exists only under the gate.
      final logs = _read('lib/ui/ember/ember_logs_page.dart');
      expect(logs.contains('xray.settings.diagnosticsQrPull'), isTrue);
      expect(logs.contains('showDiagnosticsQrPullDialog(context, xray)'), isTrue);
    });
  });

  group('2162 workstream C — settings toggles', () {
    test('all three gates have a Settings toggle in the 2161 style', () {
      final settings = _read('lib/ui/ember/ember_settings.dart');
      expect(settings.contains('s.stunNatTest'), isTrue);
      expect(settings.contains('s.warpQuickStart'), isTrue);
      expect(settings.contains('s.diagnosticsQrPull'), isTrue);
    });
  });
}
