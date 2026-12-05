// Build 2170 — WS-1 subscription contract tests (F1–F3).
//
// The transport seam is HttpOverrides: the REAL
// fetchSubscription runs end to end (request headers,
// userinfo parsing, the real parseSubscription over the
// real payloads) — only the socket is scripted. The
// fixtures are byte-identical prefixes of the two built-in
// endpoints' live payloads, captured 2026-12-05 (darkpx:
// 200, 712,875 B, 2,943 links; ermao: 200, 75,604 B,
// 430 links — both endpoints re-verified live at capture).
// These are the providers' own published free lists, not
// the owner's credentials.
//
// Contracts proven:
//  - F1: the seed fetches both built-ins immediately
//    (configs land from the real payloads; autoUpdate stays
//    false); a dead network still seeds, stamps the failure
//    and never throws.
//  - F1: ensureBuiltInSubscriptions() re-adds a deleted
//    built-in by URL (not gated by the seeded flag), and
//    updateAllSubscriptions() then fetches it.
//  - F3: attempt stamping lives in updateSubscription — a
//    failed manual update counts (failedAttempts, the
//    widened AB-12 counter) and a success clears it.
//  - F2: on the V2Ray page, the ⋯ menu is enabled in the
//    zero-config state, 'Update subscriptions' drives
//    ensure → updateAll with the subs page's SnackBar
//    words, 'Update this subscription' appears for the
//    selected group and fetches only that group, and the
//    group chip states WHY it is empty (F3).

import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/ember_servers.dart';
import 'package:firefox_vpn/ui/ember/ember_theme.dart';
import 'package:firefox_vpn/xray/iran_features_2147.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

import 'widget_test.dart' as wt;

// ------------------------------------------------------------------
// Scripted transport (the build2098 fake shape, extended with
// response headers + per-host routing).

class _FakeNet {
  final bodies = <String, List<int>>{};
  final failing = <String>{};
  final requests = <Uri>[];

  int requestsTo(String host) => requests.where((u) => u.host == host).length;
}

class _FakeOverrides extends HttpOverrides {
  _FakeOverrides(this.net);
  final _FakeNet net;

  @override
  HttpClient createHttpClient(SecurityContext? context) =>
      _FakeHttpClient(net);
}

class _FakeHttpClient extends Fake implements HttpClient {
  _FakeHttpClient(this.net);
  final _FakeNet net;

  @override
  set findProxy(String Function(Uri)? f) {}

  @override
  set connectionTimeout(Duration? d) {}

  @override
  set userAgent(String? v) {}

  @override
  set badCertificateCallback(
    bool Function(X509Certificate cert, String host, int port)? cb,
  ) {}

  @override
  Future<HttpClientRequest> getUrl(Uri url) async {
    net.requests.add(url);
    if (net.failing.contains(url.host)) {
      throw const SocketException('no route to host (scripted)');
    }
    return _FakeHttpRequest(net, url);
  }

  @override
  void close({bool force = false}) {}
}

class _FakeHttpRequest extends Fake implements HttpClientRequest {
  _FakeHttpRequest(this.net, this.url);
  final _FakeNet net;
  final Uri url;

  @override
  HttpHeaders get headers => _FakeHeaders();

  @override
  Future<HttpClientResponse> close() async {
    final bytes = net.bodies[url.host];
    if (bytes == null) {
      return _FakeResponse(Stream<List<int>>.empty(), 404);
    }
    return _FakeResponse(Stream.value(bytes), 200);
  }
}

class _FakeHeaders extends Fake implements HttpHeaders {
  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) {}

  @override
  String? value(String name) => null;
}

class _FakeResponse extends Stream<List<int>> implements HttpClientResponse {
  _FakeResponse(this._stream, this.statusCode);

  final Stream<List<int>> _stream;

  @override
  final int statusCode;

  @override
  String get reasonPhrase => statusCode == 200 ? 'OK' : 'Not Found';

  @override
  int get contentLength => -1;

  @override
  HttpHeaders get headers => _FakeHeaders();

  @override
  StreamSubscription<List<int>> listen(
    void Function(List<int> event)? onData, {
    Function? onError,
    void Function()? onDone,
    bool? cancelOnError,
  }) => _stream.listen(
    onData,
    onError: onError,
    onDone: onDone,
    cancelOnError: cancelOnError,
  );

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

// ------------------------------------------------------------------

const _darkpxHost = 'sub.darkpx.workers.dev';
const _ermaoHost = 'www.ermao.net';

/// The screenshots_test _ground shape: the pages read
/// AppLocalizations.of, which a bare MaterialApp lacks.
Widget _ground2170(Widget child) => MaterialApp(
  debugShowCheckedModeBanner: false,
  theme: ThemeData(
    brightness: Brightness.dark,
    scaffoldBackgroundColor: Ember.bg,
  ),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(
    backgroundColor: Ember.bg,
    body: SafeArea(child: child),
  ),
);

_FakeNet _liveNet() {
  final net = _FakeNet();
  net.bodies[_darkpxHost] = File(
    'test/fixtures/sub_darkpx_prefix.txt',
  ).readAsBytesSync();
  net.bodies[_ermaoHost] = File(
    'test/fixtures/sub_ermao_prefix.txt',
  ).readAsBytesSync();
  return net;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late Directory tempDir;
  late Map<String, String> vault;
  HttpOverrides? previousOverrides;

  Future<XrayController> loadedController() async {
    final c = XrayController();
    await c.load();
    return c;
  }

  Future<void> settleDispose(XrayController c) async {
    await Future<void>.delayed(const Duration(milliseconds: 100));
    c.dispose();
  }

  setUp(() async {
    previousOverrides = HttpOverrides.current;
    tempDir = await Directory.systemTemp.createTemp('ember2170-');
    vault = {};
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('app/android'), (
          call,
        ) async {
          switch (call.method) {
            case 'dataDir':
              return '${tempDir.path}/core';
            case 'secretStore':
              final args = call.arguments as Map;
              vault[args['key'] as String] = args['value'] as String;
              return true;
            case 'secretLoad':
              final args = call.arguments as Map;
              return vault[args['key'] as String];
            case 'secretDelete':
              final args = call.arguments as Map;
              vault.remove(args['key'] as String);
              return null;
            default:
              return null;
          }
        });
  });

  tearDown(() async {
    HttpOverrides.global = previousOverrides;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('app/android'), null);
    for (var i = 0; i < 10; i++) {
      try {
        await tempDir.delete(recursive: true);
        break;
      } on FileSystemException {
        await Future<void>.delayed(const Duration(milliseconds: 100));
      }
    }
  });

  group('F1 — the seed fetches (real payloads, real fetcher)', () {
    test('both built-ins land configs from the real payloads', () async {
      final net = _liveNet();
      HttpOverrides.global = _FakeOverrides(net);
      final c = await loadedController();
      await c.seedDefaultSubscriptions2147();

      expect(c.subscriptions, hasLength(kDefaultSubscriptions2147.length));
      // Both real URLs were actually requested.
      expect(net.requestsTo(_darkpxHost), greaterThan(0));
      expect(net.requestsTo(_ermaoHost), greaterThan(0));
      for (final sub in c.subscriptions) {
        // The 2159 opt-in ruling stands for the automatic leg.
        expect(sub.autoUpdate, isFalse, reason: sub.name);
        // The first fetch landed: configs, stamp, count.
        expect(
          c.profilesOf(sub),
          isNotEmpty,
          reason: '${sub.name} brought no configs from its real payload',
        );
        expect(sub.lastUpdatedMs, greaterThan(0), reason: sub.name);
        expect(sub.lastAttemptMs, greaterThan(0), reason: sub.name);
        expect(sub.failedAttempts, 0, reason: sub.name);
        expect(
          sub.profileCount,
          c.profilesOf(sub).length,
          reason: sub.name,
        );
      }
      await settleDispose(c);
    });

    test('a dead network still seeds, stamps the failure, '
        'and never throws', () async {
      final net = _liveNet();
      net.failing.addAll([_darkpxHost, _ermaoHost]);
      HttpOverrides.global = _FakeOverrides(net);
      final c = await loadedController();
      await c.seedDefaultSubscriptions2147(); // must not throw

      expect(c.subscriptions, hasLength(2));
      for (final sub in c.subscriptions) {
        expect(sub.autoUpdate, isFalse, reason: sub.name);
        expect(c.profilesOf(sub), isEmpty, reason: sub.name);
        expect(sub.failedAttempts, 1, reason: sub.name);
        expect(sub.lastAttemptMs, greaterThan(0), reason: sub.name);
        expect(sub.lastUpdatedMs, 0, reason: sub.name);
      }
      // AB-12 widened (F3): a failed seed counts even though
      // its autoUpdate is off — pre-2170 this read 0 forever.
      expect(c.subAutoRefreshFailing, 2);
      await settleDispose(c);
    });
  });

  group('F1 — ensureBuiltInSubscriptions', () {
    test('a deleted built-in is re-added by URL and then '
        'updateAll fetches it', () async {
      final net = _liveNet();
      HttpOverrides.global = _FakeOverrides(net);
      final c = await loadedController();
      await c.seedDefaultSubscriptions2147();
      final darkpx = c.subscriptions.firstWhere(
        (s) => s.url.contains(_darkpxHost),
      );
      await c.deleteSubscription(darkpx);
      expect(c.subscriptions, hasLength(1));

      final added = await c.ensureBuiltInSubscriptions();
      expect(added, 1);
      expect(c.subscriptions, hasLength(2));
      final reAdded = c.subscriptions.firstWhere(
        (s) => s.url.contains(_darkpxHost),
      );
      expect(reAdded.autoUpdate, isFalse);
      expect(reAdded.lastUpdatedMs, 0);
      expect(c.profilesOf(reAdded), isEmpty);

      final r = await c.updateAllSubscriptions();
      expect(r.failed, 0);
      expect(r.updated, 2);
      expect(c.profilesOf(reAdded), isNotEmpty);
      expect(reAdded.lastUpdatedMs, greaterThan(0));

      // Idempotent: nothing missing, nothing re-added.
      expect(await c.ensureBuiltInSubscriptions(), 0);
      await settleDispose(c);
    });

    test('ensure is not gated by the seeded flag', () async {
      HttpOverrides.global = _FakeOverrides(_liveNet());
      final c = await loadedController();
      // An install whose one-time seed already ran (and
      // whose built-ins were deleted afterwards).
      c.settings.defaultSubsSeeded2147 = true;
      await c.seedDefaultSubscriptions2147();
      expect(c.subscriptions, isEmpty);
      expect(await c.ensureBuiltInSubscriptions(), 2);
      expect(c.subscriptions, hasLength(2));
      await settleDispose(c);
    });
  });

  group('F3 — stamping lives in updateSubscription', () {
    test('a failed manual update counts; a success clears it', () async {
      final net = _liveNet();
      HttpOverrides.global = _FakeOverrides(net);
      final c = await loadedController();
      final sub = Subscription(
        id: 's-manual',
        name: 'Manual',
        url: kDefaultSubscriptions2147[1].url,
        autoUpdate: false,
      );
      c.subscriptions.add(sub);

      net.failing.add(_ermaoHost);
      await expectLater(c.updateSubscription(sub), throwsA(anything));
      expect(sub.failedAttempts, 1);
      expect(sub.lastAttemptMs, greaterThan(0));
      expect(sub.lastUpdatedMs, 0);
      // The widened AB-12 counter sees a MANUAL failure on
      // an autoUpdate-off subscription.
      expect(c.subAutoRefreshFailing, 1);

      net.failing.clear();
      await c.updateSubscription(sub);
      expect(sub.failedAttempts, 0);
      expect(sub.lastUpdatedMs, greaterThan(0));
      expect(c.profilesOf(sub), isNotEmpty);
      expect(c.subAutoRefreshFailing, 0);
      await settleDispose(c);
    });
  });

  group('F2 — the V2Ray page menu drives the real path', () {
    Future<void> interleave(
      WidgetTester tester,
      bool Function() done,
    ) async {
      // The cap is generous: a successful update-all over
      // the real payloads saves a 71-profile store (with a
      // vault write per profile secret) before the
      // SnackBar lands.
      for (var i = 0; i < 48 && !done(); i++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 120)),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 60));
      }
    }

    testWidgets('zero-config state: menu enabled, chip states WHY, '
        'update-subscriptions repairs, per-sub update is scoped', (
      tester,
    ) async {
      final net = _liveNet();
      net.failing.addAll([_darkpxHost, _ermaoHost]);
      HttpOverrides.global = _FakeOverrides(net);

      late XrayController xray;
      await tester.runAsync(() async {
        xray = await loadedController();
        await xray.seedDefaultSubscriptions2147();
      });
      expect(xray.profiles, isEmpty);
      expect(xray.subscriptions, hasLength(2));

      final core = CoreController(
        () async => wt.FakeApi()..on = false,
        pollInterval: const Duration(hours: 1),
      );
      await tester.pumpWidget(
        _ground2170(
          EmberServers(
            core: core,
            xray: xray,
            v2ray: true,
            onOpenAccounts: () {},
          ),
        ),
      );
      await tester.pump();

      // F3 on the chip: the failed seed says so, with the
      // attempt count — not a bare 0.
      expect(find.textContaining('Update failed (1 attempt)'), findsWidgets);

      // The ⋯ menu is enabled in the zero-config state
      // (pre-2170 it disabled itself exactly here).
      final menuButton = find.byTooltip('Sort');
      expect(menuButton, findsOneWidget);
      await tester.tap(menuButton);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Update subscriptions'), findsOneWidget);
      expect(find.text('Manage subscriptions'), findsOneWidget);
      // No group is selected yet: no per-sub item.
      expect(find.text('Update this subscription'), findsNothing);
      await tester.tap(find.text('Update subscriptions'));
      await interleave(
        tester,
        () => find.text('0 updated, 2 failed').evaluate().isNotEmpty,
      );
      await tester.pump();
      // The network is still down: the run reports its
      // failures with the subs page's own words.
      expect(find.text('0 updated, 2 failed'), findsOneWidget);
      expect(
        xray.subscriptions.every((s) => s.failedAttempts == 2),
        isTrue,
      );
      expect(xray.profiles, isEmpty);
      // Dismiss the SnackBar with STEPPED pumps: its 4 s
      // timer only starts once the entrance animation
      // completes, so one big clock jump creates the timer
      // at the end of the jump and it never fires.
      for (var i = 0; i < 12; i++) {
        await tester.pump(const Duration(milliseconds: 500));
      }

      // The network recovers; the same action now repairs.
      net.failing.clear();
      await tester.tap(menuButton);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      await tester.tap(find.text('Update subscriptions'));
      await interleave(
        tester,
        () =>
            xray.profiles.isNotEmpty &&
            find
                .text('All 2 subscriptions updated')
                .evaluate()
                .isNotEmpty,
      );
      await tester.pump();
      expect(xray.profiles, isNotEmpty);
      expect(find.text('All 2 subscriptions updated'), findsOneWidget);
      for (final sub in xray.subscriptions) {
        expect(sub.failedAttempts, 0, reason: sub.name);
        expect(xray.profilesOf(sub), isNotEmpty, reason: sub.name);
      }
      // Dismiss the SnackBar with STEPPED pumps: its 4 s
      // timer only starts once the entrance animation
      // completes, so one big clock jump creates the timer
      // at the end of the jump and it never fires.
      for (var i = 0; i < 12; i++) {
        await tester.pump(const Duration(milliseconds: 500));
      }

      // Per-sub: select the ermao chip, delete its profiles
      // from the store, and prove 'Update this
      // subscription' fetches ermao only.
      final ermao = xray.subscriptions.firstWhere(
        (s) => s.url.contains(_ermaoHost),
      );
      final darkpxReqsBefore = net.requestsTo(_darkpxHost);
      final ermaoReqsBefore = net.requestsTo(_ermaoHost);
      await tester.runAsync(() async {
        xray.profiles.removeWhere((p) => p.subscriptionId == ermao.id);
        xray.notifyListeners();
      });
      await tester.pump();
      await tester.tap(find.textContaining(ermao.name).first);
      await tester.pump();
      await tester.tap(menuButton);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Update this subscription'), findsOneWidget);
      await tester.tap(find.text('Update this subscription'));
      await interleave(
        tester,
        () => xray.profilesOf(ermao).isNotEmpty,
      );
      expect(xray.profilesOf(ermao), isNotEmpty);
      expect(net.requestsTo(_ermaoHost), greaterThan(ermaoReqsBefore));
      expect(net.requestsTo(_darkpxHost), darkpxReqsBefore);

      await tester.pumpWidget(const SizedBox());
      xray.dispose();
      core.dispose();
    });

    testWidgets('a never-updated group chip reads Not updated yet', (
      tester,
    ) async {
      HttpOverrides.global = _FakeOverrides(_liveNet());
      late XrayController xray;
      await tester.runAsync(() async {
        xray = await loadedController();
        xray.subscriptions.add(
          Subscription(
            id: 's-fresh',
            name: 'FreshSub',
            url: kDefaultSubscriptions2147[0].url,
            autoUpdate: false,
          ),
        );
        xray.notifyListeners();
      });
      final core = CoreController(
        () async => wt.FakeApi()..on = false,
        pollInterval: const Duration(hours: 1),
      );
      await tester.pumpWidget(
        _ground2170(
          EmberServers(
            core: core,
            xray: xray,
            v2ray: true,
            onOpenAccounts: () {},
          ),
        ),
      );
      await tester.pump();
      expect(find.textContaining('Not updated yet'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
      xray.dispose();
      core.dispose();
    });
  });
}
