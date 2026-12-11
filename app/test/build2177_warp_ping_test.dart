// Build 2177 — Warp ping regression tests (the 2176 defect).
//
// Root cause (owner device verdict 2026-12-08, build 2176): Ping-all
// returned NO ping at all. The Kotlin probe aborts the whole run
// before measuring any gateway when lane 0 holds no probe identity
// (`error("identity")` in `WarpCountryProbe.start`), and its only
// identity source was the binary's `--register` ECH ladder — the
// ladder the live path already proved filtered on this line
// (`IDENTITY_BLOCKED`, build 2175 fix H9), with no other route. The
// donor's `Nat64Probe.probeIdentity` tries
// `WarpIdRelay.registerStandalone` FIRST. The fix provisions the
// probe identity from Dart (donor route order, fresh registration,
// never the live identity) before `startPing`, and surfaces probe
// failures instead of swallowing them.
//
// The Kotlin side is simulated by the mock channel handler below: it
// enforces the SAME identity gate the real probe enforces (no valid
// lane-0 `tunnel.toml` → PlatformException `identity`), and it plays
// the probe's trace role against a LOCAL trace stub (a real
// HttpServer answering a canned `cdn-cgi/trace` body with
// `warp=on`): the first GET is the verdict, the second GET timed is
// the RTT — a real measurement over a real local socket, never the
// live network. The SOCKS hop itself is Kotlin-side and cannot run
// on the host; the mock channel stands in for it, and the seam is
// named here rather than hidden.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';
import 'package:firefox_vpn/cloudflare/warp_id_relay.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/warp_country_page.dart';
import 'package:firefox_vpn/warp_country/warp_country.dart';
import 'package:firefox_vpn/warp_country/warp_probe_identity.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';

const _gbPrefix = '2a00:1098:2c:0:0:5::';

/// A canned `cdn-cgi/trace` body, as the probe's stub answers it:
/// the tunnel carried WARP, exit GB / LHR.
const _traceBody = '''
fl=2177test
h=www.cloudflare.com
ip=203.0.113.7
ts=1796743874.000
visit_scheme=https
uag=test
colo=LHR
sliver=none
http=http/1.1
loc=GB
tls=TLSv1.3
sni=plaintext
warp=on
gateway=off
''';

/// A valid probe identity file (passes `identityFileValid`).
const _seededToml = '''
device_id = "11111111-2222-3333-4444-555555555555"
access_token = "seeded-token"
wg_private_key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
wg_peer_public_key = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="
''';

/// The canned WARP registration answer for POST `/v0a4471/reg`:
/// warp already enabled, so no PATCH follows.
const _regAnswer = '''
{
  "id": "22222222-3333-4444-5555-666666666666",
  "token": "fresh-token",
  "warp_enabled": true,
  "config": {
    "interface": {"addresses": {"v4": "172.16.0.2", "v6": "2606:4700:110:abcd::2"}},
    "peers": [{"public_key": "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC="}],
    "client_id": "AAAA"
  }
}
''';

/// A canned Cloudflare transport: per-URL canned answers, or 404
/// for anything unmapped (the all-routes-fail shape).
class _FakeHttp implements CloudflareHttp {
  _FakeHttp(this.answers);

  final Map<String, Object> answers;
  final List<String> requestedUrls = [];

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    requestedUrls.add(url.toString());
    final a = answers[url.toString()];
    if (a is (int, String)) return (status: a.$1, body: a.$2);
    return (status: 404, body: '{"success":false}');
  }

  @override
  Future<({int status, String body})> uploadMultipart(
    Uri url, {
    required Map<String, String> headers,
    required String metadataJson,
    required List<({String filename, String contentType, String content})>
        files,
    Duration timeout = const Duration(seconds: 30),
  }) async =>
      (status: 404, body: '{"success":false}');
}

/// The direct-route answers: the reachability probe + registration.
Map<String, Object> _directAnswers() => {
      'https://api.cloudflareclient.com/v0a4471/reg/probe': (200, '{}'),
      'https://api.cloudflareclient.com/v0a4471/reg': (200, _regAnswer),
    };

/// Mocks `AndroidCore.dataDir()` in the fix-C shape: `dataDir`
/// points INSIDE temp, so the app data dir (its parent) IS temp and
/// the probe lanes land in `<temp>/no_backup/warp/probe<i>`.
Directory _mockDataDir(TestDefaultBinaryMessenger messenger) {
  final temp = Directory.systemTemp.createTempSync('warp2177');
  addTearDown(() => temp.deleteSync(recursive: true));
  const android = MethodChannel('app/android');
  messenger.setMockMethodCallHandler(android, (call) async {
    if (call.method == 'dataDir') return '${temp.path}/aether';
    return null;
  });
  addTearDown(() => messenger.setMockMethodCallHandler(android, null));
  return temp;
}

File _laneFile(Directory appDir, int lane) => File(
      '${appDir.path}/no_backup/warp/probe$lane/tunnel.toml',
    );

WarpCountryGateway _gbGateway() => const WarpCountryGateway(
      prefix: _gbPrefix,
      country: 'GB',
      city: 'London',
      verified: true,
    );

/// Fetches the trace body from [stub] over a RAW socket: a plain
/// HTTP/1.1 GET, body after the blank line. The stub sets an
/// explicit Content-Length, so there is no chunked framing to
/// parse. (Raw on purpose — see the trace-role note in
/// [_installProbeChannel]: HttpClient is mocked in tests.)
Future<String> _fetchTraceBody(Uri stub) async {
  final sock = await Socket.connect(stub.host, stub.port);
  try {
    sock.write('GET ${stub.path} HTTP/1.1\r\n'
        'Host: ${stub.host}:${stub.port}\r\n'
        'Connection: close\r\n\r\n');
    final raw =
        await sock.cast<List<int>>().transform(utf8.decoder).join();
    final split = raw.indexOf('\r\n\r\n');
    return split >= 0 ? raw.substring(split + 4) : raw;
  } finally {
    await sock.close();
  }
}

/// The mock Kotlin probe: the catalogue, the identity gate, and the
/// trace role against [traceStub]. `forceError` makes `startPing`
/// throw a non-identity error AFTER the gate passes (the surfacing
/// test). When [traceStub] is null the probe map is canned (the page
/// tests — no real sockets under the FakeAsync zone).
void _installProbeChannel(
  TestDefaultBinaryMessenger messenger,
  Directory appDir, {
  Uri? traceStub,
  String? forceError,
}) {
  const channel = MethodChannel(kWarpCountryChannel);
  final probes = <String, Map<String, dynamic>>{};
  messenger.setMockMethodCallHandler(channel, (call) async {
    switch (call.method) {
      case 'hasIpv6Route':
        return true;
      case 'getSelection':
        return '';
      case 'getCountries':
        return <dynamic>['GB'];
      case 'getGateways':
        return <dynamic>[
          {
            'prefix': _gbPrefix,
            'country': 'GB',
            'city': 'London',
            'provider': 'nat64.net',
            'verified': true,
          },
        ];
      case 'getProbes':
        return Map<String, dynamic>.of(probes);
      case 'cancelPing':
        return null;
      case 'startPing':
        // The Kotlin probe's identity gate, verbatim in shape: no
        // valid lane-0 identity → the run aborts with `identity`
        // before any gateway is measured.
        final lane0 = _laneFile(appDir, 0);
        var valid = false;
        try {
          valid = lane0.existsSync() &&
              WarpIdRelay.identityFileValid(
                lane0.readAsStringSync(),
                masque: false,
              );
        } catch (_) {}
        if (!valid) throw PlatformException(code: 'identity');
        if (forceError != null) {
          throw PlatformException(code: forceError);
        }
        final gb = _gbGateway();
        final at = DateTime.now().millisecondsSinceEpoch;
        if (traceStub == null) {
          probes[gb.key] = {
            'ok': true,
            'rttMs': 120,
            'mbps': 7.4,
            'exitLoc': 'GB',
            'colo': 'LHR',
            'at': at,
          };
          return Map<String, dynamic>.of(probes);
        }
        // The trace role, against the LOCAL stub: first GET is the
        // verdict (`warp=on`, `loc`, `colo`); the second GET timed
        // is the round trip — a real measurement over a real local
        // socket, never the live network. A RAW socket, not
        // HttpClient: flutter_test installs `_MockHttpOverrides`,
        // so HttpClient in any test never touches a socket and
        // answers a canned 400 instead.
        final body = await _fetchTraceBody(traceStub);
        final warpOn = RegExp(r'^warp=(.*)$', multiLine: true)
                .firstMatch(body)
                ?.group(1)
                ?.trim()
                .startsWith('on') ==
            true;
        if (!warpOn) {
          probes[gb.key] = {'ok': false, 'at': at};
          return Map<String, dynamic>.of(probes);
        }
        final loc = RegExp(r'^loc=(.*)$', multiLine: true)
            .firstMatch(body)
            ?.group(1)
            ?.trim();
        final colo = RegExp(r'^colo=(.*)$', multiLine: true)
            .firstMatch(body)
            ?.group(1)
            ?.trim();
        final t0 = DateTime.now();
        await _fetchTraceBody(traceStub);
        final rtt = DateTime.now().difference(t0).inMilliseconds;
        probes[gb.key] = {
          'ok': true,
          'rttMs': rtt,
          'mbps': null,
          'exitLoc': loc,
          'colo': colo,
          'at': at,
        };
        return Map<String, dynamic>.of(probes);
    }
    return null;
  });
  addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
}

/// Lets real async file I/O finish inside a testWidgets body.
///
/// `ensureWarpProbeIdentity` reads the relay prefs through
/// `AtomicJsonStore.read()` — real dart:io file I/O, which never
/// completes under the testWidgets FakeAsync zone (the build
/// 2175 F-2 diagnosis). The tap starts the provisioning; this
/// drain runs the real event loop so the pending read lands, and
/// the next pump runs the continuation.
Future<void> _drainRealIo(WidgetTester tester) async {
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 500)),
  );
}

Future<void> _pumpCountryPage(
  WidgetTester tester,
  XrayController xray, {
  WarpIdRelay? relay,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: WarpCountryPage(xray: xray, relay: relay),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  group('2177 — probe identity provisioning', () {
    test('fresh registration writes a valid identity to all 4 lanes',
        () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final appDir = _mockDataDir(messenger);
      final http = _FakeHttp(_directAnswers());
      final relay = WarpIdRelay(http: http);
      await ensureWarpProbeIdentity(relay: relay);
      for (var i = 0; i < 4; i++) {
        final f = _laneFile(appDir, i);
        expect(f.existsSync(), isTrue, reason: 'lane $i');
        final text = f.readAsStringSync();
        expect(
          WarpIdRelay.identityFileValid(text, masque: false),
          isTrue,
          reason: 'lane $i',
        );
        expect(
          text,
          contains('device_id = "22222222-3333-4444-5555-666666666666"'),
        );
      }
      // One registration, on the direct route — no worker, no front.
      expect(
        http.requestedUrls,
        contains('https://api.cloudflareclient.com/v0a4471/reg'),
      );
    });

    test('a valid lane-0 identity is reused: no HTTP call at all',
        () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final appDir = _mockDataDir(messenger);
      final lane0 = _laneFile(appDir, 0);
      lane0.parent.createSync(recursive: true);
      lane0.writeAsStringSync(_seededToml);
      final http = _FakeHttp(const {});
      await ensureWarpProbeIdentity(relay: WarpIdRelay(http: http));
      expect(http.requestedUrls, isEmpty);
      for (var i = 1; i < 4; i++) {
        expect(
          _laneFile(appDir, i).readAsStringSync(),
          _seededToml,
          reason: 'lane $i gets the master copy',
        );
      }
    });

    test('an invalid lane-0 file is re-provisioned, never trusted',
        () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final appDir = _mockDataDir(messenger);
      final lane0 = _laneFile(appDir, 0);
      lane0.parent.createSync(recursive: true);
      lane0.writeAsStringSync('device_id = "truncated');
      final http = _FakeHttp(_directAnswers());
      await ensureWarpProbeIdentity(relay: WarpIdRelay(http: http));
      expect(http.requestedUrls, contains(contains('/v0a4471/reg')));
      expect(
        _laneFile(appDir, 0).readAsStringSync(),
        contains('device_id = "22222222-3333-4444-5555-666666666666"'),
      );
    });

    test('all routes failing throws a readable error, writes nothing',
        () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final appDir = _mockDataDir(messenger);
      final http = _FakeHttp(const {});
      await expectLater(
        ensureWarpProbeIdentity(relay: WarpIdRelay(http: http)),
        throwsA(
          isA<StateError>().having(
            (e) => e.message,
            'message',
            contains('ping identity could not be made'),
          ),
        ),
      );
      for (var i = 0; i < 4; i++) {
        expect(_laneFile(appDir, i).existsSync(), isFalse);
      }
    });

    test('the live identity is never read: a fresh probe device is '
        'made beside it', () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final appDir = _mockDataDir(messenger);
      // The LIVE cfwarp identity, present and valid (D-1: the probe
      // must never take the live session).
      final live = File('${appDir.path}/no_backup/cfwarp/tunnel.toml');
      live.parent.createSync(recursive: true);
      live.writeAsStringSync(_seededToml);
      await ensureWarpProbeIdentity(
        relay: WarpIdRelay(http: _FakeHttp(_directAnswers())),
      );
      // The probe lanes hold a DIFFERENT device id (fresh
      // registration), and the live file is untouched.
      expect(
        _laneFile(appDir, 0).readAsStringSync(),
        contains('device_id = "22222222-3333-4444-5555-666666666666"'),
      );
      expect(live.readAsStringSync(), _seededToml);
    });
  });

  group('2177 — the 2176 failure mode, before and after', () {
    testWidgets(
        '(b) regression-lock: without a probe identity the ping '
        'fails with `identity` — and the fixed page provisions it '
        'first, so real pings show', (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final appDir = _mockDataDir(messenger);
      _installProbeChannel(messenger, appDir);
      final relay = WarpIdRelay(http: _FakeHttp(_directAnswers()));
      final xray = XrayController();
      addTearDown(xray.dispose);

      // The failure mode itself: no identity anywhere, a bare
      // startPing dies with `identity` before any gateway is
      // measured — the 2176 defect, reproduced.
      await expectLater(
        WarpCountryClient().startPing(),
        throwsA(
          isA<PlatformException>().having(
            (e) => e.code,
            'code',
            'identity',
          ),
        ),
      );

      // The fixed page: the same tap provisions the identity
      // first, the gate passes, and real pings show.
      // Build 2183 (W-SCANZERO): M-4 removed Ping All — the
      // per-country ping action on the (only) GB row is the
      // tap now; `_pingCountry` provisions first, same as
      // the old sweep did.
      await _pumpCountryPage(tester, xray, relay: relay);
      expect(find.byTooltip('Ping'), findsOneWidget);
      await tester.tap(find.byTooltip('Ping'));
      await tester.pump();
      // The tap's provisioning reads the relay prefs (real file
      // I/O) — drain it before the result pumps.
      await _drainRealIo(tester);
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      expect(find.textContaining('120 ms'), findsWidgets);
      expect(find.textContaining('7.4 Mbit/s'), findsWidgets);
      expect(find.textContaining('GB / LHR'), findsWidgets);
      for (var i = 0; i < 4; i++) {
        expect(_laneFile(appDir, i).existsSync(), isTrue);
      }
    });

    testWidgets(
        '(a) probe returns a real RTT when the trace stub answers '
        'warp=on', (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final appDir = _mockDataDir(messenger);
      // The LOCAL trace stub — a real server, a canned body, never
      // the live network. Real sockets need the real async zone, so
      // the bind, the provision and the ping all run inside one
      // runAsync block.
      final relay = WarpIdRelay(http: _FakeHttp(_directAnswers()));
      late Map<String, WarpCountryProbe> probes;
      await tester.runAsync(() async {
        final stub = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
        addTearDown(() => stub.close(force: true));
        final stubUri =
            Uri.parse('http://127.0.0.1:${stub.port}/cdn-cgi/trace');
        stub.listen((req) async {
          // An explicit Content-Length, so the raw-socket fetch
          // reads a plain body (no chunked framing to parse).
          final bytes = utf8.encode(_traceBody);
          req.response.headers.contentType = ContentType.text;
          req.response.contentLength = bytes.length;
          req.response.add(bytes);
          await req.response.close();
        });
        _installProbeChannel(messenger, appDir, traceStub: stubUri);
        await ensureWarpProbeIdentity(relay: relay);
        probes = await WarpCountryClient().startPing();
      });
      final p = probes[_gbGateway().key]!;
      expect(p.ok, isTrue);
      // A real measured round trip of the second request — an int
      // the stub timing produced, not a canned constant.
      expect(p.rttMs, isNotNull);
      expect(p.rttMs!, greaterThanOrEqualTo(0));
      expect(p.exitLoc, 'GB');
      expect(p.colo, 'LHR');
    });
  });

  group('2177 — failures surface, never a silent no-ping', () {
    testWidgets('(c) an unprovisionable identity shows a readable '
        'error', (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final appDir = _mockDataDir(messenger);
      _installProbeChannel(messenger, appDir);
      final relay = WarpIdRelay(http: _FakeHttp(const {}));
      final xray = XrayController();
      addTearDown(xray.dispose);
      await _pumpCountryPage(tester, xray, relay: relay);
      // Build 2183 (W-SCANZERO): M-4 removed Ping All — the
      // per-country ping action on the GB row is the tap now.
      await tester.tap(find.byTooltip('Ping'));
      await tester.pump();
      await _drainRealIo(tester);
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      expect(find.textContaining('ping identity could not be made'),
          findsWidgets);
      expect(find.textContaining('ms'), findsNothing);
    });

    testWidgets('(c) a probe error after provisioning is shown, not '
        'swallowed', (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final appDir = _mockDataDir(messenger);
      _installProbeChannel(messenger, appDir, forceError: 'engine');
      final relay = WarpIdRelay(http: _FakeHttp(_directAnswers()));
      final xray = XrayController();
      addTearDown(xray.dispose);
      await _pumpCountryPage(tester, xray, relay: relay);
      // Build 2183 (W-SCANZERO): M-4 removed Ping All — the
      // per-country ping action on the GB row is the tap now.
      await tester.tap(find.byTooltip('Ping'));
      await tester.pump();
      await _drainRealIo(tester);
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      // The identity was provisioned (the gate passed), then the
      // probe itself failed — the page says so instead of going
      // quiet the way 2176 did.
      expect(_laneFile(appDir, 0).existsSync(), isTrue);
      expect(find.textContaining('engine'), findsWidgets);
      expect(find.textContaining('ms'), findsNothing);
    });
  });
}
