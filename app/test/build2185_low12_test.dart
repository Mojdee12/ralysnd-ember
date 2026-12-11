// Build 2185 — Low 1 + Low 2 (2184 strict analysis).
//
// Low 1: the Smart Iran page rendered English literals for
// every locale, so the fa ARB copy (truthful tiers since
// 2184) was dead. The page now renders the generated
// smartIran* l10n getters; pinned here by rendering the
// page in fa and en, plus a source lock that no tier
// literal crept back in.
//
// Low 2: the updater never checked deltaSize — a delta as
// large as (or larger than) the whole APK, or a zero-size
// one, was downloaded and applied anyway. The manifest
// figure is now gated before any byte is fetched and the
// actual downloaded length again before apply; every
// violation falls back to the whole download and never
// installs from the delta. Pinned here behaviourally
// against a local server (hit counts prove which path
// ran), plus the pure size predicate.

import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/smart_iran/smart_iran.dart';
import 'package:firefox_vpn/ui/ember/ember_updater.dart';
import 'package:firefox_vpn/ui/ember/smart_iran_page.dart';
import 'package:firefox_vpn/xray/delta_update.dart';
import 'package:firefox_vpn/xray/sha256.dart';

String _sha(List<int> bytes) => (Sha256()..add(bytes)).hex();

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Low 1 — Smart Iran page renders l10n, fa copy live', () {
    const channel = MethodChannel('app/android');

    Future<void> pumpPage(WidgetTester tester, Locale locale) async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            if (call.method == 'installedApps') {
              return [
                {
                  'package': 'cab.snapp.passenger',
                  'label': 'Snapp',
                  'launcher': true,
                },
              ];
            }
            return null;
          });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(channel, null);
      });
      final prefs = SmartIranPrefs(store: MemorySmartIranStore());
      await tester.pumpWidget(
        MaterialApp(
          locale: locale,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: SmartIranPage(prefs: prefs),
        ),
      );
      await tester.pumpAndSettle();
    }

    testWidgets('fa locale shows the fa title, subtitle and tiers', (
      tester,
    ) async {
      await pumpPage(tester, const Locale('fa'));
      expect(find.text('مسیریابی هوشمند ایران'), findsWidgets);
      expect(
        find.textContaining('برنامه‌ها و سایت‌های ایرانی'),
        findsOneWidget,
      );
      // The truthful-tier explain, in fa, with Latin digits.
      expect(
        find.textContaining('پوشش به روش اتصال بستگی دارد'),
        findsOneWidget,
      );
      expect(find.textContaining('فقط مورد (1)'), findsOneWidget);
      expect(find.textContaining('پوشش داده نمی‌شوند'), findsOneWidget);
      // The dead-English page is gone.
      expect(find.text('Smart Iran Routing'), findsNothing);
      expect(
        find.textContaining('Coverage depends on the connection method'),
        findsNothing,
      );
    });

    testWidgets('en locale is unchanged', (tester) async {
      await pumpPage(tester, const Locale('en'));
      expect(find.text('Smart Iran Routing'), findsWidgets);
      expect(
        find.text('Iranian apps and sites go direct on covered methods'),
        findsOneWidget,
      );
      expect(
        find.textContaining('Coverage depends on the connection method'),
        findsOneWidget,
      );
      expect(
        find.textContaining('On Mozilla, WARP and MASQUE, only (1)'),
        findsOneWidget,
      );
    });

    test('page source uses l10n getters, no hard-coded tier literals', () {
      final page = File('lib/ui/ember/smart_iran_page.dart').readAsStringSync();
      for (final getter in [
        'smartIranTitle',
        'smartIranSubtitle',
        'smartIranExplain',
        'smartIranLists',
        'smartIranIpRanges',
        'smartIranIpRangesValue',
        'smartIranDomains',
        'smartIranDomainsValue',
        'smartIranListsNote',
        'smartIranAppsOutside',
        'smartIranNoApps',
        'smartIranNoIranianApp',
        'smartIranShowAll',
        'smartIranIranianOnly',
        'smartIranSuggested',
        'smartIranOutsideCount',
        'smartIranAppsNote',
      ]) {
        expect(page, contains('.$getter'), reason: getter);
      }
      for (final literal in [
        "'Smart Iran Routing'",
        "'Iranian apps and sites go direct on covered methods'",
        'Coverage depends on the connection method. On V2Ray',
        "'Lists'",
        "'Iranian domains'",
        'bridge: .ir only',
        "'Apps that stay outside on covered methods'",
        "'Could not list installed apps.'",
        "'No Iranian app found'",
        "'Show every app to add'",
        "'Iranian apps only'",
        "'Suggested'",
        'app(s) will stay outside',
      ]) {
        expect(page, isNot(contains(literal)), reason: literal);
      }
    });

    test('new count/value keys: fa present, Latin digits only', () {
      final fa = lookupAppLocalizations(const Locale('fa'));
      final en = lookupAppLocalizations(const Locale('en'));
      expect(en.smartIranOutsideCount('3'), contains('3 app(s)'));
      expect(fa.smartIranOutsideCount('3'), contains('3 برنامه'));
      expect(
        fa.smartIranIpRangesValue('2225', '714'),
        'آی‌پی نسخه 4: 2225 · آی‌پی نسخه 6: 714',
      );
      for (final text in [
        fa.smartIranOutsideCount('3'),
        fa.smartIranIpRangesValue('2225', '714'),
      ]) {
        expect(RegExp(r'[٠-٩۰-۹]').hasMatch(text), isFalse, reason: text);
      }
    });
  });

  group('Low 2 — delta size sanity (0 < delta < APK)', () {
    test('predicate boundaries', () {
      expect(emberDeltaSizeAcceptable(1, 100), isTrue);
      expect(emberDeltaSizeAcceptable(99, 100), isTrue);
      expect(emberDeltaSizeAcceptable(100, 100), isFalse); // equal: no saving
      expect(emberDeltaSizeAcceptable(101, 100), isFalse); // oversize
      expect(emberDeltaSizeAcceptable(0, 100), isFalse); // zero / unpublished
      expect(emberDeltaSizeAcceptable(-5, 100), isFalse);
      expect(emberDeltaSizeAcceptable(10, 0), isFalse); // APK size unknown
      expect(emberDeltaSizeAcceptable(10, -1), isFalse);
    });

    // Behavioural harness: a local server counting hits per
    // path, a kept base APK in updates/, delta updates ON
    // (the feature itself still defaults OFF — pinned in
    // build2183_features_test; here it is switched on by
    // hand, as the owner would).
    late Directory dir;
    late HttpServer server;
    late Uint8List base;
    late Uint8List target;
    late Uint8List delta;
    var apkHits = 0;
    var deltaHits = 0;
    List<int> servedDelta = const [];

    setUp(() async {
      dir = Directory.systemTemp.createTempSync('ember2185low2_');
      HttpOverrides.global = null;
      base = Uint8List.fromList(List<int>.generate(20000, (i) => i % 251));
      target = Uint8List.fromList(base);
      for (var i = 100; i < 200; i++) {
        target[i] = 255 - target[i];
      }
      delta = buildEmberDelta(base, target);
      expect(delta.length, lessThan(target.length));
      servedDelta = delta;
      apkHits = 0;
      deltaHits = 0;
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((req) async {
        final isDelta = req.uri.path.endsWith('.delta');
        if (isDelta) {
          deltaHits++;
        } else {
          apkHits++;
        }
        final bytes = isDelta ? servedDelta : target;
        req.response.headers.contentLength = bytes.length;
        req.response.add(bytes);
        await req.response.close();
      });
      final updates = Directory('${dir.path}/updates')
        ..createSync(recursive: true);
      File('${updates.path}/RalysndEmber2-v2184.apk').writeAsBytesSync(base);
    });

    tearDown(() async {
      await server.close(force: true);
      dir.deleteSync(recursive: true);
    });

    Future<EmberUpdater> updater({
      required int manifestDeltaSize,
      String deltaDigest = '',
    }) async {
      final settings = await AppSettings.load(dir.path);
      settings.deltaUpdatesEnabled = true;
      final u = EmberUpdater(settings: settings, dataDir: dir.path)
        ..packageBuild = 2184;
      u.urlPolicyOverride = (_) => true;
      u.certCheckOverride = (_) async => true;
      u.release = EmberRelease(
        tag: 'v2185',
        build: 2185,
        name: 'Build 2185',
        notes: '',
        apkUrl: 'http://127.0.0.1:${server.port}/RalysndEmber2.apk',
        apkSize: target.length,
        apkDigest: _sha(target),
        deltaUrl:
            'http://127.0.0.1:${server.port}/RalysndEmber2-v2184-to-v2185.delta',
        deltaSize: manifestDeltaSize,
        deltaDigest: deltaDigest,
      );
      return u;
    }

    void expectFullFallback(EmberUpdater u) {
      expect(u.state, EmberUpdateState.downloaded);
      expect(u.deltaUsed, isFalse);
      expect(u.lastDeltaFallback, contains('size'));
      expect(apkHits, 1, reason: 'the whole download is the path');
      expect(File(u.downloadedPath!).readAsBytesSync(), target);
    }

    test('oversize manifest deltaSize: never fetched, full fallback', () async {
      final u = await updater(manifestDeltaSize: target.length);
      await u.download();
      expect(deltaHits, 0, reason: 'gated before any byte is fetched');
      expectFullFallback(u);
    });

    test('zero manifest deltaSize: never fetched, full fallback', () async {
      final u = await updater(manifestDeltaSize: 0);
      await u.download();
      expect(deltaHits, 0);
      expectFullFallback(u);
    });

    test('actual oversize delta behind a small manifest figure: '
        'rejected before apply, full fallback', () async {
      servedDelta = Uint8List(target.length); // >= APK, manifest lies small
      final u = await updater(manifestDeltaSize: delta.length);
      await u.download();
      expect(deltaHits, 1);
      expectFullFallback(u);
    });

    test('normal delta still accepted, no whole download', () async {
      final u = await updater(
        manifestDeltaSize: delta.length,
        deltaDigest: _sha(delta),
      );
      await u.download();
      expect(u.state, EmberUpdateState.downloaded);
      expect(u.deltaUsed, isTrue);
      expect(u.lastDeltaFallback, isEmpty);
      expect(deltaHits, 1);
      expect(apkHits, 0);
      expect(File(u.downloadedPath!).readAsBytesSync(), target);
    });
  });
}
