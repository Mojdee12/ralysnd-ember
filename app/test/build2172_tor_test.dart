// Build 2172 — W-2 Tor face (mode 9, DEFAULT OFF) locks.
//
// Pins: the generated torrc's exact lines per transport
// (incl. ClientTransportPlugin socks5 lines with IPtProxy
// ports, cookie auth, and NO geoip6 line ever), the
// built-in bridge parsing + Tor Project fallback order,
// bridge-line REDACTION, the DEFAULT-OFF settings gate
// (torEngineEnabled defaults false; the chip is absent
// with the gate off; the emberMode clamp accepts 9 and
// never defaults to it), the bootstrap state machine
// (PROGRESS <100 never Connected; 100 without a data proof
// never Connected), and the Tor home's offset-0 layout
// matrix (411×914 + 360×740, font 1.0 + 1.3,
// disconnected/connecting/connected).

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/tor/tor_bridges.dart';
import 'package:firefox_vpn/tor/tor_controller.dart';
import 'package:firefox_vpn/tor/tor_platform.dart';
import 'package:firefox_vpn/tor/tor_torrc.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/app.dart';
import 'package:firefox_vpn/ui/ember/ember_home.dart';
import 'package:firefox_vpn/ui/ember/tor_pages.dart';
import 'package:firefox_vpn/xray/iran_features_2147.dart';

import 'widget_test.dart' as wt;

const _obfs4Line =
    'obfs4 146.57.248.225:22 10A6CD36A537FCE513A322361547444B393989F0 '
    'cert=K1gDtDAIcUfeLqbstggjIw2rtgIKqdIhUlHp82XRqNSq/mtAjp1BIC9vHKJ2FAEpGssTPw iat-mode=0';
const _snowflakeLine =
    'snowflake 192.0.2.3:80 2B280B23E1107BB62ABFC40DDCC8824814F80A72 '
    'fingerprint=2B280B23E1107BB62ABFC40DDCC8824814F80A72 '
    'url=https://1098762253.rsc.cdn77.org/ fronts=app.datapacket.com ice=stun:stun.example.com:3478';
const _webtunnelLine =
    'webtunnel 192.0.2.5:443 0123456789ABCDEF0123456789ABCDEF01234567 '
    'url=https://example.org/secret ver=0.0.7';
const _meekLine =
    'meek_lite 192.0.2.20:80 url=https://1603026938.rsc.cdn77.org '
    'front=www.phpmyadmin.net utls=HelloRandomizedALPN';

String _torrc({
  String transport = 'direct',
  Map<String, int> pluginPorts = const {},
  List<String> bridgeLines = const [],
}) => buildTorrc(
  dataDir: '/data/app_TorService/data',
  socksPort: 41001,
  controlPort: 41002,
  dnsPort: 41003,
  cookieAuthFile: '/data/app_TorService/data/control_auth_cookie',
  pidFile: '/data/app_TorService/data/tor.pid',
  geoipFile: '/data/geoip',
  transport: transport,
  pluginPorts: pluginPorts,
  bridgeLines: bridgeLines,
);

void main() {
  group('2172 torrc generation', () {
    test('direct: exact core lines, cookie auth, no geoip6, no bridges', () {
      final torrc = _torrc();
      expect(torrc, contains('DataDirectory /data/app_TorService/data\n'));
      expect(torrc, contains('SocksPort 127.0.0.1:41001\n'));
      expect(torrc, contains('ControlPort 127.0.0.1:41002\n'));
      expect(torrc, contains('CookieAuthentication 1\n'));
      expect(
        torrc,
        contains(
          'CookieAuthFile /data/app_TorService/data/control_auth_cookie\n',
        ),
      );
      expect(torrc, contains('ClientOnly 1\n'));
      expect(torrc, contains('AvoidDiskWrites 1\n'));
      expect(torrc, contains('GeoIPFile /data/geoip\n'));
      expect(torrc, contains('DNSPort 127.0.0.1:41003\n'));
      expect(torrc, isNot(contains('GeoIPv6File')));
      expect(torrc, isNot(contains('geoip6')));
      expect(torrc, isNot(contains('UseBridges')));
      expect(torrc, isNot(contains('ClientTransportPlugin')));
    });

    test('obfs4: plugin line carries the IPtProxy port + Bridge line', () {
      final torrc = _torrc(
        transport: 'obfs4',
        pluginPorts: {'obfs4': 42001},
        bridgeLines: [_obfs4Line],
      );
      expect(torrc, contains('UseBridges 1\n'));
      expect(
        torrc,
        contains('ClientTransportPlugin obfs4 socks5 127.0.0.1:42001\n'),
      );
      expect(torrc, contains('Bridge $_obfs4Line\n'));
    });

    test('snowflake: plugin line + Bridge line', () {
      final torrc = _torrc(
        transport: 'snowflake',
        pluginPorts: {'snowflake': 42002},
        bridgeLines: [_snowflakeLine],
      );
      expect(
        torrc,
        contains('ClientTransportPlugin snowflake socks5 127.0.0.1:42002\n'),
      );
      expect(torrc, contains('Bridge $_snowflakeLine\n'));
    });

    test('webtunnel (custom lines): plugin line + Bridge line', () {
      final torrc = _torrc(
        transport: 'custom',
        pluginPorts: {'webtunnel': 42003},
        bridgeLines: [_webtunnelLine],
      );
      expect(
        torrc,
        contains('ClientTransportPlugin webtunnel socks5 127.0.0.1:42003\n'),
      );
      expect(torrc, contains('Bridge $_webtunnelLine\n'));
    });

    test('meek: the plugin name is meek_lite', () {
      final torrc = _torrc(
        transport: 'meek',
        pluginPorts: {'meek_lite': 42004},
        bridgeLines: [_meekLine],
      );
      expect(
        torrc,
        contains('ClientTransportPlugin meek_lite socks5 127.0.0.1:42004\n'),
      );
      expect(torrc, contains('Bridge $_meekLine\n'));
    });

    test('a bridge transport with no IPtProxy port gets no plugin line', () {
      // A plugin that failed to start must not be named in
      // the torrc — tor would stall on a dead proxy.
      final torrc = _torrc(
        transport: 'obfs4',
        pluginPorts: const {},
        bridgeLines: [_obfs4Line],
      );
      expect(torrc, isNot(contains('ClientTransportPlugin')));
      expect(torrc, contains('Bridge $_obfs4Line\n'));
    });
  });

  group('2172 bridges: parsing + fallback order', () {
    test('the shipped builtin asset parses into obfs4/snowflake/meek', () {
      final text = File('assets/tor/builtin-bridges.json').readAsStringSync();
      final parsed = parseBuiltinBridges(text);
      expect(parsed['obfs4']!.length, 7);
      expect(parsed['snowflake']!.length, 2);
      // meek + meek-azure are the same line, grouped once.
      expect(parsed['meek']!.length, 2);
      expect(parsed.containsKey('webtunnel'), isFalse);
      for (final line in parsed['obfs4']!) {
        expect(torBridgeTransport(line), 'obfs4');
      }
    });

    test('malformed JSON reads as empty, never throws', () {
      expect(parseBuiltinBridges('not json'), isEmpty);
      expect(parseBuiltinBridges('[]'), isEmpty);
    });

    test('fallback order: WebTunnel → obfs4 → Snowflake → meek', () {
      expect(torTransportOrder, [
        'webtunnel',
        'obfs4',
        'snowflake',
        'meek',
      ]);
      expect(torAttemptOrder('webtunnel'), torTransportOrder);
      expect(torAttemptOrder('obfs4'), ['obfs4', 'snowflake', 'meek']);
      expect(torAttemptOrder('snowflake'), ['snowflake', 'meek']);
      expect(torAttemptOrder('direct'), ['direct']);
      expect(torAttemptOrder('custom'), ['custom']);
    });

    test('paste parsing strips Bridge prefixes and blanks', () {
      final lines = parseBridgeLines(
        'Bridge $_obfs4Line\n\n  $_snowflakeLine  \n# comment\n',
      );
      expect(lines, [_obfs4Line, _snowflakeLine]);
    });

    test('attempt plan skips transports with no lines', () {
      final c = TorController();
      c.builtinBridges = {
        'obfs4': [_obfs4Line],
        'snowflake': [_snowflakeLine],
      };
      c.transport = 'obfs4';
      expect(c.attemptPlan(), ['obfs4', 'snowflake']);
      // WebTunnel selected with no custom lines stays in
      // the plan so the failure can name the remedy, then
      // falls back through what exists.
      c.transport = 'webtunnel';
      expect(c.attemptPlan(), ['webtunnel', 'obfs4', 'snowflake']);
      c.transport = 'direct';
      expect(c.attemptPlan(), ['direct']);
    });
  });

  group('2172 bridge-line redaction', () {
    test('a log line containing a bridge line comes out redacted', () {
      const notice =
          'notice: new bridge descriptor: $_obfs4Line (fresh)';
      final out = redactTorLogLine(notice, [_obfs4Line]);
      expect(out, isNot(contains('146.57.248.225')));
      expect(out, isNot(contains('cert=')));
      expect(out, contains('[bridge redacted]'));
    });

    test('cert material alone is redacted even without the full line', () {
      const fragment =
          'warn: bridge cert=K1gDtDAIcUfeLqbstggjIw2rtgIKqdIhUlHp82XRqNSq/'
          'mtAjp1BIC9vHKJ2FAEpGssTPw was rejected';
      final out = redactTorLogLine(fragment, [_obfs4Line]);
      expect(out, isNot(contains('K1gDtDAIcUfeLqbstggj')));
    });

    test('an unlisted bridge-shaped line is redacted wholesale', () {
      const unknown =
          'obfs4 203.0.113.9:443 AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA '
          'cert=someSecretValue iat-mode=0';
      final out = redactTorLogLine(unknown, const []);
      expect(out, '[bridge redacted]');
    });

    test('ordinary tor notices pass through untouched', () {
      const line = 'notice: Bootstrapped 45%: Asking for relay descriptors';
      expect(redactTorLogLine(line, [_obfs4Line]), line);
    });
  });

  group('2172 settings: DEFAULT OFF + clamp', () {
    test('torEngineEnabled defaults false; emberMode defaults 0', () {
      final s = AppSettings();
      expect(s.torEngineEnabled, isFalse);
      expect(s.emberMode, 0);
    });

    test('a stored document: clamp accepts 9, gate reads true only', () async {
      final tmp = Directory.systemTemp.createTempSync('ember2172s-');
      try {
        File('${tmp.path}/app-settings.json').writeAsStringSync(
          jsonEncode({'ember_mode': 9, 'tor_engine_enabled': true}),
        );
        final s = await AppSettings.load(tmp.path);
        expect(s.emberMode, 9);
        expect(s.torEngineEnabled, isTrue);
      } finally {
        tmp.deleteSync(recursive: true);
      }
    });

    test('a stored 9 without the gate key keeps the gate OFF', () async {
      final tmp = Directory.systemTemp.createTempSync('ember2172s-');
      try {
        File(
          '${tmp.path}/app-settings.json',
        ).writeAsStringSync(jsonEncode({'ember_mode': 9}));
        final s = await AppSettings.load(tmp.path);
        expect(s.emberMode, 9);
        expect(s.torEngineEnabled, isFalse);
      } finally {
        tmp.deleteSync(recursive: true);
      }
    });

    test('an out-of-range stored mode still falls back to 0', () async {
      final tmp = Directory.systemTemp.createTempSync('ember2172s-');
      try {
        File(
          '${tmp.path}/app-settings.json',
        ).writeAsStringSync(jsonEncode({'ember_mode': 42}));
        final s = await AppSettings.load(tmp.path);
        expect(s.emberMode, 0);
      } finally {
        tmp.deleteSync(recursive: true);
      }
    });

    test('Tor settings document defaults (decodeTorSettings)', () {
      final d = decodeTorSettings(null);
      expect(d.transport, 'direct');
      expect(d.vpnMode, isTrue);
      expect(d.customBridges, isEmpty);
      expect(TorController.carriesUdp, isFalse);
    });
  });

  group('2172 bootstrap state machine', () {
    test('PROGRESS parsing from event + GETINFO shapes', () {
      expect(
        parseBootstrapProgress(
          '650 STATUS_CLIENT NOTICE BOOTSTRAP PROGRESS=45 TAG=loading',
        ),
        45,
      );
      expect(
        parseBootstrapProgress('PROGRESS=100 TAG=done SUMMARY="Done"'),
        100,
      );
      expect(parseBootstrapProgress('no progress here'), -1);
    });

    test('<100 is never Connected, even with a data proof', () {
      expect(
        torConnectedVerdict(bootstrapProgress: 99, dataProven: true),
        isFalse,
      );
      expect(
        torConnectedVerdict(bootstrapProgress: 0, dataProven: true),
        isFalse,
      );
    });

    test('100 without a data proof is never Connected', () {
      expect(
        torConnectedVerdict(bootstrapProgress: 100, dataProven: false),
        isFalse,
      );
      expect(
        torConnectedVerdict(bootstrapProgress: 100, dataProven: true),
        isTrue,
      );
    });

    test('the controller Connected getter follows the same gate', () {
      final c = TorController();
      c.debugSetState(
        const TorState(running: true, bootstrap: 100, socksPort: 41001),
        proven: false,
      );
      expect(c.connected, isFalse);
      c.debugSetState(
        const TorState(running: true, bootstrap: 100, socksPort: 41001),
        proven: true,
      );
      expect(c.connected, isTrue);
      c.debugSetState(
        const TorState(running: true, bootstrap: 80, socksPort: 41001),
        proven: true,
      );
      expect(c.connected, isFalse);
    });
  });

  _torLayoutTests();
}

/// The offset-0 layout matrix for the Tor home (the 2170
/// harness style): the REAL shell for disconnected +
/// connecting (mocked torState), a real EmberHome with a
/// proven controller for connected. Surfaces 411×914 +
/// 360×740 at font 1.0 + 1.3, offset 0, no scrolling.
Future<void> _loadFonts() async {
  Future<void> load(String family, List<String> files) async {
    if (!files.every((f) => File(f).existsSync())) return;
    final loader = FontLoader(family);
    for (final f in files) {
      final bytes = await File(f).readAsBytes();
      loader.addFont(Future.value(ByteData.view(Uint8List.fromList(bytes).buffer)));
    }
    await loader.load();
  }

  final dir =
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

void _torLayoutTests() {
  // Fonts load in setUpAll (the REAL zone): file IO
  // awaited inside a testWidgets body (fake zone) never
  // completes — the build2170 harness shape.
  setUpAll(() async {
    await _loadFonts();
    // Prime the asset cache in the real zone: after the
    // first testWidgets, a fresh rootBundle load of this
    // asset stalls in the fake zone (the binding's asset
    // channel is spent) — with the cache primed, the Tor
    // controller's load() reads it synchronously-cached in
    // every cell.
    await rootBundle.loadString('assets/tor/builtin-bridges.json');
  });
  const surfaces = <(String, Size)>[
    ('411x914', Size(411, 914)),
    ('360x740', Size(360, 740)),
  ];
  const scales = <double>[1.0, 1.3];
  const states = <String>['off', 'boot', 'on'];

  for (final (slabel, size) in surfaces) {
    for (final scale in scales) {
      for (final state in states) {
        final label = '$slabel font$scale $state';
        testWidgets('2172 Tor home fits at offset 0: $label', (tester) async {
          tester.view.physicalSize = Size(size.width * 2, size.height * 2);
          tester.view.devicePixelRatio = 2.0;
          tester.platformDispatcher.textScaleFactorTestValue = scale;
          wt.stillMotion(tester);

          if (state == 'on') {
            // The proven state lives in the controller, so
            // this cell pumps the real TorHomePage directly
            // with a controller seeded through the test
            // seam — the shell cells below cover the real
            // VpnApp for the other two states.
            final tor = TorController();
            tor.debugSetState(
              const TorState(
                running: true,
                bootstrap: 100,
                socksPort: 41001,
                transport: 'obfs4',
              ),
              proven: true,
            );
            await tester.pumpWidget(
              MaterialApp(
                theme: ThemeData.dark(),
                localizationsDelegates:
                    AppLocalizations.localizationsDelegates,
                supportedLocales: AppLocalizations.supportedLocales,
                home: Scaffold(body: TorHomePage(tor: tor, onPowerTap: () {})),
              ),
            );
            await tester.pump();
            _checkTorHome(tester, state);
            await tester.pumpWidget(const SizedBox());
            await tester.pump(const Duration(milliseconds: 50));
            return;
          }

          final settings = AppSettings()
            ..emberMode = 9
            ..torEngineEnabled = true;
          final shell = await _pumpTorShell(
            tester,
            settings: settings,
            torState: <String, Object?>{
              'running': state != 'off',
              'bootstrap': state == 'boot' ? 40 : 0,
              'socksPort': state == 'off' ? 0 : 41001,
              'controlPort': 0,
              'dnsPort': 0,
              'transport': 'obfs4',
              'phase': '',
              'error': '',
              'log': '',
              'carriesUdp': false,
            },
          );
          try {
            expect(tester.takeException(), isNull, reason: label);
            _checkTorHome(tester, state);
          } finally {
            await _teardownTorShell(tester, shell);
          }
        });
      }
    }
  }

  testWidgets('2172 gate OFF: stored mode 9 renders Mozilla, no Tor chip', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(822, 1828);
    tester.view.devicePixelRatio = 2.0;
    wt.stillMotion(tester);
    final settings = AppSettings()
      ..emberMode = 9
      ..torEngineEnabled = false;
    final shell = await _pumpTorShell(
      tester,
      settings: settings,
      torState: const <String, Object?>{
        'running': false,
        'bootstrap': 0,
        'socksPort': 0,
        'transport': 'direct',
        'log': '',
        'carriesUdp': false,
      },
    );
    try {
      expect(tester.takeException(), isNull);
      final home = tester.widget<EmberHome>(find.byType(EmberHome));
      expect(home.mode, 0);
      // The Tor chip must not appear in the switcher.
      expect(find.widgetWithText(GestureDetector, 'Tor'), findsNothing);
    } finally {
      await _teardownTorShell(tester, shell);
    }
  });
}

void _checkTorHome(WidgetTester tester, String state) {
  final view = tester.view.physicalSize / tester.view.devicePixelRatio;
  bool inside(Offset topLeft, Size sz) =>
      topLeft.dx >= -0.5 &&
      topLeft.dy >= -0.5 &&
      topLeft.dx + sz.width <= view.width + 0.5 &&
      topLeft.dy + sz.height <= view.height + 0.5;

  final hero = state == 'on'
      ? 'Connected'
      : state == 'boot'
      ? 'Connecting'
      : 'Disconnected';
  final heroFinder = find.text(hero);
  expect(heroFinder, findsWidgets, reason: 'hero "$hero"');
  final hr = tester.getRect(heroFinder.first);
  expect(inside(hr.topLeft, hr.size), isTrue, reason: 'hero rect $hr');
  for (final essential in [
    'TOR',
    'Transport',
    state == 'off' ? 'Connect' : 'Disconnect',
  ]) {
    final f = find.text(essential);
    expect(f, findsWidgets, reason: '"$essential"');
    final r = tester.getRect(f.first);
    expect(inside(r.topLeft, r.size), isTrue, reason: '"$essential" rect $r');
  }
  if (state == 'boot') {
    expect(find.textContaining('Bootstrap'), findsWidgets);
  }
  if (state == 'on') {
    expect(find.textContaining('Connected via'), findsWidgets);
  }
}

class _TorShell {
  _TorShell(this.core, this.tmp);
  final CoreController core;
  final Directory tmp;
}

/// The build2170 harness shape, verbatim in structure:
/// pumpWidget OUTSIDE runAsync, core.start(), interleaved
/// settle rounds, then the builtin-subscription settle —
/// the seed's fetch tail must land before teardown.
Future<_TorShell> _pumpTorShell(
  WidgetTester tester, {
  required AppSettings settings,
  required Map<String, Object?> torState,
}) async {
  final tmp = Directory.systemTemp.createTempSync('ember2172t-');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(const MethodChannel('app/android'), (
    call,
  ) async {
    switch (call.method) {
      case 'dataDir':
        return tmp.path;
      case 'torState':
        return torState;
      case 'xrayState':
        return const <String, Object?>{
          'running': false,
          'engine': '',
          'tunFd': -1,
        };
      case 'batteryLevel':
        return -1;
      default:
        return null;
    }
  });

  final core = CoreController(
    () async => wt.FakeApi()..on = false,
    pollInterval: const Duration(hours: 1),
  );
  await tester.pumpWidget(VpnApp(core: core, settings: settings));
  core.start();
  for (var i = 0; i < 14; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 150)),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
  }
  var settledRounds = 0;
  for (var i = 0; i < 40 && settledRounds < 3; i++) {
    final home = tester.widget<EmberHome>(find.byType(EmberHome));
    final builtins = home.xray.subscriptions
        .where((s) => kDefaultSubscriptions2147.any((d) => d.url == s.url))
        .toList();
    final settled =
        builtins.length == 2 &&
        builtins.every((s) => s.failedAttempts > 0 || s.lastUpdatedMs > 0);
    settledRounds = settled ? settledRounds + 1 : 0;
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 120)),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
  }
  return _TorShell(core, tmp);
}

Future<void> _teardownTorShell(WidgetTester tester, _TorShell shell) async {
  for (var i = 0; i < 6; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 150)),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
  }
  await tester.pumpWidget(const SizedBox());
  shell.core.dispose();
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), null);
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(seconds: 30));
  }
  tester.platformDispatcher.clearTextScaleFactorTestValue();
  tester.view.reset();
  try {
    shell.tmp.deleteSync(recursive: true);
  } catch (_) {}
}
