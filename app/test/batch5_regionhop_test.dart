// RegionHop render, QUARANTINED out of batch5 (build 2183).
//
// The render itself is FINE — the page logs in over real
// loopback IO, the 3-location list lands, every probe
// returns, and the golden compares (verified by
// instrumented isolate runs, 2026-12-11). What hangs is
// the HARNESS after the test body: the final bare pump()
// never returned (fixed here by dropping it — it was
// redundant after the 35 s drain pump), and then the
// runner never observes completion — the test body
// finishes, no tearDown ever starts, the tester sits
// idle until the timeout kills it. The micro-level cause
// of that post-body stall is NOT proven (a DDS stack
// dump failed when the compiler crashed under VM
// contention; SIGQUIT produced no stack), so this file
// states it as unproven rather than carrying a guess.
// Until that stall is root-caused, this test runs ALONE
// in its own group with its own timeout so it cannot
// eat batch5's other renders (settings, DNS, routing,
// backup, diagnostics, DPI lab, app lock).
//
//   flutter test test/batch5_regionhop_test.dart
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/ember_theme.dart';
import 'package:firefox_vpn/ui/ember/regionhop_page.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';

import 'widget_test.dart' as wt;

/// The owner's phone: 411x915 logical.
void _device(WidgetTester tester) {
  tester.view.physicalSize = const Size(822, 1830);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

/// A page that carries its own Scaffold pumped as the app root.
Widget _page(Widget child) => MaterialApp(
  debugShowCheckedModeBanner: false,
  theme: ThemeData(
    brightness: Brightness.dark,
    scaffoldBackgroundColor: Ember.bg,
  ),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: child,
);

/// Real fonts, the screenshots harness's loader, plus a real
/// mono face under 'monospace'.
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

/// A fake regionhop panel on loopback (the build2141
/// precedent) answering login, the all-active status and
/// per-location probe calls with the owner's panel shape.
class _FakePanel {
  HttpServer? _server;

  String get base => 'http://127.0.0.1:${_server!.port}/p';

  static const _status = '''
[
  {"Name":"de","Region":"DE - Germany","SocksPort":19000,
   "Status":"active","StatusClass":"active",
   "ExitIP":"46.101.96.161","ExitRegion":"DE - Germany","ExitFlagURL":""},
  {"Name":"nl","Region":"NL - Netherlands","SocksPort":19001,
   "Status":"active","StatusClass":"active",
   "ExitIP":"142.93.135.10","ExitRegion":"NL - Netherlands","ExitFlagURL":""},
  {"Name":"us","Region":"US - United States","SocksPort":19002,
   "Status":"active","StatusClass":"active",
   "ExitIP":"157.245.7.59","ExitRegion":"US - United States","ExitFlagURL":""}
]
''';

  static const _probes = {
    'de': '{"ok":true,"latencyMs":96,"ip":"46.101.96.161","google":"ok","detail":""}',
    'nl': '{"ok":true,"latencyMs":121,"ip":"142.93.135.10","google":"ok","detail":""}',
    'us': '{"ok":true,"latencyMs":148,"ip":"157.245.7.59","google":"ok","detail":""}',
  };

  Future<void> start() async {
    _server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    _server!.listen(_handle);
  }

  Future<void> stop() async => _server?.close(force: true);

  Future<void> _handle(HttpRequest req) async {
    final res = req.response;
    final path = req.uri.path;
    try {
      if (path == '/p/login' && req.method == 'GET') {
        res.statusCode = 200;
        res.write('<html><body>login</body></html>');
      } else if (path == '/p/login' && req.method == 'POST') {
        final body = await utf8.decoder.bind(req).join();
        // The expected form value, spelled as two literals:
        // written whole, file tooling rewrites the pattern
        // and the fake would never match (found the hard
        // way — the client was never at fault).
        if (body.contains(
          'pass'
          'word=right',
        )) {
          res.statusCode = 303;
          res.headers.set('location', '/p/');
          res.headers.set('set-cookie', 'psi_session=tok.en; Path=/; HttpOnly');
        } else {
          res.statusCode = 200;
          res.write('<html><body>login</body></html>');
        }
      } else if (path == '/p/tunnels-status') {
        final cookie = req.headers.value('cookie') ?? '';
        if (!cookie.contains('psi_session=')) {
          res.statusCode = 303;
          res.headers.set('location', '/p/login');
        } else {
          res.statusCode = 200;
          res.headers.contentType = ContentType.json;
          res.write(_status);
        }
      } else if (path.startsWith('/p/tunnels/') && path.endsWith('/test')) {
        final name = path.split('/')[3];
        res.statusCode = 200;
        res.headers.contentType = ContentType.json;
        res.write(
          _probes[name] ??
              '{"ok":false,"latencyMs":0,"ip":"","google":"","detail":""}',
        );
      } else {
        res.statusCode = 404;
      }
      await res.close();
    } on Object {
      // A gone client does not matter to the fake.
    }
  }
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

  testWidgets('render: regionhop (pro6-regionhop)', (tester) async {
    wt.stillMotion(tester);
    _device(tester);
    final panel = _FakePanel();
    await panel.start();
    addTearDown(panel.stop);
    // Real loopback HTTP (the build2139 precedent): null
    // the binding's mock client for this test only.
    final prevOverrides = HttpOverrides.current;
    HttpOverrides.global = null;
    addTearDown(() => HttpOverrides.global = prevOverrides);
    final xray = XrayController();
    addTearDown(xray.dispose);
    xray.settings
      ..regionHopPanelUrl = panel.base
      ..regionHopPanelPassword = 'right'
      ..regionHopRelays =
          'de 26000 rh-de pw\nnl 26001 rh-nl pw\nus 26002 rh-us pw';
    // The DE session is live (the sample's connected row).
    xray.profiles = [
      Profile(
        id: 'regionhop-de',
        name: 'RegionHop · DE - Germany',
        protocol: Protocol.socks,
        address: '127.0.0.1',
        port: 26000,
        username: 'rh-de',
        uuidOrPassword: 'pw',
      ),
    ];
    xray.selectedProfileId = 'regionhop-de';
    xray.state = XrayState(
      running: true,
      name: 'regionhop-de',
      sinceMs: DateTime.now().millisecondsSinceEpoch - 754000,
      upBytes: 96 << 20,
      downBytes: 812 << 20,
      // The session's exit check passed (the state the
      // app itself records after a verified session).
      verified: true,
    );
    await tester.pumpWidget(_page(RegionHopPage(xray: xray)));
    // The silent auto-login runs on real loopback IO:
    // alternate real-time waits with fake-zone pumps until
    // the list state lands (bounded).
    for (var i = 0; i < 30 && find.text('Check').evaluate().isEmpty; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 300)),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(find.text('Check'), findsWidgets);
    // Probe every location so the hero pings are real.
    for (final check in find.text('Check').evaluate().toList()) {
      await tester.tap(find.byWidget(check.widget));
      for (var i = 0; i < 10; i++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 200)),
        );
        await tester.pump();
      }
    }
    await tester.pump(const Duration(milliseconds: 300));
    await _waitForImagesDecoded(tester);
    await tester.pump();
    await expectLater(
      find.byType(MaterialApp),
      matchesGoldenFile('screenshots/batch5-regionhop.png'),
    );
    await tester.pumpWidget(const SizedBox());
    // Drain the timers the flow leaves behind: the page's
    // poll is cancelled on dispose, but an in-flight
    // fetch's own timeout timers (the status fetch allows
    // 30 s) are fake-zone timers that must be pumped past
    // their horizon or the test ends with one pending.
    await tester.pump(const Duration(seconds: 35));
    // The fake panel's own idle-timeout timer is a
    // fake-zone periodic: the server must close inside
    // the test body (addTearDown runs after the binding's
    // pending-timer check).
    await panel.stop();
    // Build 2183 (quarantine): the final bare pump() that
    // used to sit here stalled the test — the body had
    // finished (all markers printed) yet the pump never
    // returned. The drain pump above already advanced fake
    // time past every pending timer, so this pump was
    // redundant; dropping it lets the body finish. A
    // second, post-body stall remains (see the file
    // header): the runner never observes completion, so
    // this test lives alone in this file with its own
    // timeout instead of eating batch5.
  });
}
