// Build 2186 — regression locks for the 2185 strict
// analysis findings H-1 and L-1.
//
// H-1: CI dispatched app_build=2184 for build 2185
// (android.yml defaulted the input and nothing validated
// it against pubspec), so the delta was named
// v2182-to-v2184 (picker-inert under a v2185 tag) and the
// installed app displayed "build 2184". The workflow now
// derives APP_VERSION/APP_BUILD from pubspec via
// scripts/check-app-build.py — one source of truth, no
// dispatch input to mistype — and the same script
// verifies the packaged APK's displayed build string.
// The script's mismatch failure is proven by negative
// control at build time (recorded in
// build2186-progress.md); this lock pins the script's
// contract so the guard cannot silently hollow out.
//
// L-1: retryWithLoweredMtu could disconnect cleanly and
// then connect() early-return on the re-entry guard (or
// exit via bridge/WireGuard) without consuming
// _mtuRetryOverride, leaving the lowered MTU for a later
// unrelated session. Proven by effect below with
// `connecting` forced true.

import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';

String _src(String rel) => File(rel).readAsStringSync();

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('H-1 — build number derives from pubspec', () {
    test('pubspec is 2.2.0+2188', () {
      expect(_src('pubspec.yaml'), contains('version: 2.2.0+2188'));
    });

    test('guard script parses pubspec and fails on mismatch', () {
      final script = _src('../scripts/check-app-build.py');
      // Parses the pubspec version line (single source).
      expect(script.contains('version:'), isTrue);
      expect(script.contains('--expect-build'), isTrue);
      // Mismatch is a hard failure, not a warning.
      expect(script.contains('does not match pubspec'), isTrue);
      expect(script.contains('return 1'), isTrue);
      // Derived values reach the workflow outputs.
      expect(script.contains('app_build='), isTrue);
      expect(script.contains('app_version='), isTrue);
      // Packaged-APK displayed-build verification: the
      // full appLine needle, so copy mentioning "(build N)"
      // alone cannot false-positive the gate.
      expect(script.contains('--apk'), isTrue);
      expect(script.contains('App {version} (build {build})'), isTrue);
    });

    test('workflow has no build inputs and consumes the derive step', () {
      // Build 2186 review R-1: the lock must read the
      // workflow itself — re-adding an app_build input,
      // rewiring a dart-define to it, or deleting the
      // displayed-build gate must fail here. In the repo
      // tree this is the real workflow; src2 carries a
      // byte-identical mirror (synced with the repo copy
      // every build) so the lock runs in both trees.
      final wf = _src('../.github/workflows/android.yml');
      expect(wf.contains('inputs.app_build'), isFalse);
      expect(wf.contains('inputs.app_version'), isFalse);
      expect(wf.contains('id: version'), isTrue);
      expect(wf.contains('scripts/check-app-build.py'), isTrue);
      expect(
        wf.contains(
          '--dart-define=APP_VERSION='
          '\${{ steps.version.outputs.app_version }}',
        ),
        isTrue,
      );
      expect(
        wf.contains(
          '--dart-define=APP_BUILD='
          '\${{ steps.version.outputs.app_build }}',
        ),
        isTrue,
      );
      expect(
        wf.contains('APP_BUILD: \${{ steps.version.outputs.app_build }}'),
        isTrue,
      );
      // Displayed-build gate step present, after Package.
      expect(wf.contains('--apk pkg/RalysndEmber2.apk'), isTrue);
      expect(
        wf.indexOf('--apk pkg/RalysndEmber2.apk'),
        greaterThan(wf.indexOf('Gate (2182 gomobile packaging)')),
      );
      // Derive step runs before anything builds.
      expect(
        wf.indexOf('id: version'),
        lessThan(wf.indexOf('Build release APK')),
      );
    });
  });

  group('L-1 — MTU override cleared when connect() early-returns', () {
    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), null);
    });

    test('connecting forced true: override does not survive retry', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(
            const MethodChannel('app/android'),
            (_) async => null,
          );
      final controller = XrayController();
      addTearDown(controller.dispose);
      controller.profiles.add(
        Profile(
          id: 'p1',
          name: 't-p1',
          protocol: Protocol.vless,
          address: 'example.com',
          port: 443,
          uuidOrPassword: 'b831381d-6324-4d53-ad4f-8cda48b30811',
          security: 'tls',
          sni: 'example.com',
          fingerprint: 'chrome',
        ),
      );
      controller.select(controller.profiles.first);
      controller.state = const XrayState(
        running: true,
        name: 'p1',
        sinceMs: 1111,
        upBytes: 0,
        downBytes: 0,
      );
      // Another connect already in flight: retry's connect()
      // hits the re-entry guard and returns without ever
      // reaching _connectSelected, the override's consumer.
      controller.connecting = true;
      await controller.retryWithLoweredMtu();
      expect(controller.mtuRetryOverrideForTest, 0);
      expect(controller.mtuRetryArmedForTest, isFalse);
    });

    test('wiring: connect() wrapped in finally-clear', () {
      final src = _src('lib/xray/xray_controller.dart');
      final at = src.indexOf('Future<void> retryWithLoweredMtu()');
      final body = src.substring(at, at + 3200);
      expect(body.contains('await connect();'), isTrue);
      expect(body.contains('_mtuRetryOverride = 0;'), isTrue);
      // The clear sits in a finally AFTER the connect call.
      final connectAt = body.indexOf('await connect();');
      final finallyAt = body.indexOf('} finally {', connectAt);
      expect(finallyAt, greaterThan(connectAt));
      expect(
        body.substring(finallyAt).contains('_mtuRetryOverride = 0;'),
        isTrue,
      );
    });
  });
}
