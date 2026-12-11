// Build 2184 — regression locks for M-3 + Lows 4, 5, 7, 8
// (build2183-strict-analysis.md).
//
// M-3: the batch4 wireguard-home golden raced the dotted
// map backdrop's decode under suite load (63.36% diff,
// map missing). Capture now waits for the actual image
// providers to decode (precacheImage), no fixed delay.
// Low-4: dead pingAll/testAllDelays ARB keys removed in
// every locale; "Test All parallelism" reworded to the
// per-subscription/group ping it actually controls. The
// M-2 Test-all surfaces (Psiphon / DNS presets / prune
// sheet) are deliberately untouched — owner decision
// pending.
// Low-5: retryWithLoweredMtu disarms in try/finally — a
// throwing disconnect cannot leave the arming flag set.
// Low-7: freeze finding + automatic live probe journal
// only behind autoFreezeDiagnostics, DEFAULT OFF, with a
// real Settings toggle. Manual probe / Share stay
// user-initiated.
// Low-8: editor header scrim fully opaque through the
// toolbar zone (scrolled labels struck through the title
// in the ember2149/2150 editor goldens).

import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';

String _src(String rel) => File(rel).readAsStringSync();

Profile _profile() => Profile(
  id: 'p1',
  protocol: Protocol.vless,
  name: 'p1',
  address: '10.0.0.1',
  port: 443,
  uuidOrPassword: '00000000-0000-4000-8000-000000000000',
  network: 'tcp',
  security: 'tls',
);

void _mockChannel(Future<Object?> Function(MethodCall) handler) {
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), handler);
}

void _clearChannel() => _mockChannel((_) async => null);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('M-3 — batch4 capture waits for the map decode', () {
    test('no fixed-delay settle; precache on the tree providers', () {
      final src = _src('test/batch4_render_test.dart');
      expect(src.contains('precacheImage(entry.key, entry.value)'), isTrue);
      expect(src.contains('find.byType(Image)'), isTrue);
      expect(src.contains('milliseconds: 600'), isFalse);
    });
  });

  group('Low-4 — dead ARB keys gone, parallelism label honest', () {
    test('pingAll/testAllDelays absent from every locale ARB', () {
      final arbs = Directory(
        'lib/l10n',
      ).listSync().whereType<File>().where((f) => f.path.endsWith('.arb'));
      expect(arbs.length, 15);
      for (final arb in arbs) {
        final text = arb.readAsStringSync();
        expect(text.contains('"pingAll":'), isFalse, reason: arb.path);
        expect(text.contains('"testAllDelays":'), isFalse, reason: arb.path);
        expect(
          text.contains('"emberSettingsTestAllParallelism":'),
          isFalse,
          reason: arb.path,
        );
      }
    });

    test('generated l10n has no dead getters, label is per-group', () {
      final generated = _src('lib/l10n/app_localizations.dart');
      expect(generated.contains('get pingAll'), isFalse);
      expect(generated.contains('get testAllDelays'), isFalse);
      expect(generated.contains('emberSettingsTestAllParallelism'), isFalse);
      final en = lookupAppLocalizations(const Locale('en'));
      expect(en.emberSettingsGroupPingParallelism, 'Group ping parallelism');
      expect(
        en.emberSettingsCoresTestingAtOnceWhen,
        contains('subscription or group'),
      );
      final fa = lookupAppLocalizations(const Locale('fa'));
      expect(fa.emberSettingsGroupPingParallelism, 'موازی‌سازی پینگ گروهی');
    });

    test('Settings row uses the honest label; M-2 surfaces untouched', () {
      final settings = _src('lib/ui/ember/ember_settings.dart');
      expect(settings.contains('emberSettingsGroupPingParallelism'), isTrue);
      expect(settings.contains('emberSettingsTestAllParallelism'), isFalse);
      // M-2 (owner decision pending) — not this build's scope.
      expect(
        _src('lib/ui/ember/psiphon_pages.dart')
            .contains('emberPsiphonPagesTestAll'),
        isTrue,
      );
      expect(
        _src('lib/ui/ember/dns_presets_page.dart')
            .contains('emberPsiphonPagesTestAll'),
        isTrue,
      );
      expect(
        _src('lib/ui/ember/fastest_prune_sheet.dart')
            .contains('emberFastestPruneSheetRunTestAll'),
        isTrue,
      );
    });
  });

  group('Low-5 — retryWithLoweredMtu disarms in finally', () {
    tearDown(_clearChannel);

    test('a throwing disconnect leaves the flag disarmed', () async {
      var stopCalls = 0;
      _mockChannel((call) async {
        if (call.method == 'xrayStop' && stopCalls++ == 0) {
          throw PlatformException(code: 'stop-failed');
        }
        return null;
      });
      final controller = XrayController();
      addTearDown(controller.dispose);
      controller.profiles.add(_profile());
      controller.select(controller.profiles.first);
      controller.state = const XrayState(
        running: true,
        name: 'p1',
        sinceMs: 1111,
        upBytes: 0,
        downBytes: 0,
      );
      await expectLater(
        controller.retryWithLoweredMtu(),
        throwsA(isA<PlatformException>()),
      );
      // The regression: before the fix the flag stayed
      // armed, so no later manual disconnect could clear
      // the override and it leaked into the next connect.
      expect(controller.mtuRetryArmedForTest, isFalse);
      // Build 2185 (L5 residual): the throwing disconnect
      // also clears the override itself — before, it stayed
      // set for the next unrelated connect to spend, and
      // only a later manual disconnect cleared it.
      expect(controller.mtuRetryOverrideForTest, 0);
      // A later manual disconnect keeps it cleared.
      await controller.disconnect();
      expect(controller.mtuRetryOverrideForTest, 0);
      expect(controller.mtuRetryArmedForTest, isFalse);
    });

    test('wiring: arm/disarm is try/finally around disconnect', () {
      final src = _src('lib/xray/xray_controller.dart');
      final at = src.indexOf('Future<void> retryWithLoweredMtu()');
      final body = src.substring(at, at + 1600);
      expect(body.contains('try {'), isTrue);
      expect(body.contains('await disconnect();'), isTrue);
      expect(body.contains('} finally {'), isTrue);
      expect(body.contains('_mtuRetryArmed = false;'), isTrue);
    });
  });

  group('Low-7 — automatic freeze/probe diagnostics default OFF', () {
    tearDown(_clearChannel);

    test('setting defaults OFF and round-trips', () {
      expect(XraySettings().autoFreezeDiagnostics, isFalse);
      final on = XraySettings()..autoFreezeDiagnostics = true;
      expect(on.toJson()['autoFreezeDiagnostics'], isTrue);
      expect(XraySettings.fromJson(on.toJson()).autoFreezeDiagnostics, isTrue);
      final absent = XraySettings().toJson()..remove('autoFreezeDiagnostics');
      expect(XraySettings.fromJson(absent).autoFreezeDiagnostics, isFalse);
    });

    test('OFF: automatic probe never runs or journals; manual does',
        () async {
      _clearChannel();
      final controller = XrayController();
      addTearDown(controller.dispose);
      controller.state = const XrayState(
        running: true,
        name: 'p1',
        sinceMs: 7777,
        upBytes: 0,
        downBytes: 0,
      );
      var probes = 0;
      Future<int> probe(int port, String host) async {
        probes++;
        return 40;
      }

      final automatic = await controller.runLiveDomainProbe(
        probe: probe,
        oncePerSession: true,
      );
      expect(automatic, isEmpty);
      expect(probes, 0);
      expect(
        controller.diagnostics.entries.any(
          (e) => e.text.contains('Live tunnel probe'),
        ),
        isFalse,
      );
      // The owner's manual Run Check is user-initiated and
      // still probes + journals with the switch OFF.
      final manual = await controller.runLiveDomainProbe(probe: probe);
      expect(manual.length, 4);
      expect(probes, 4);
      expect(
        controller.diagnostics.entries.any(
          (e) => e.text.contains('Live tunnel probe'),
        ),
        isTrue,
      );
    });

    test('OFF attempt does not consume the once-per-session latch',
        () async {
      _clearChannel();
      final controller = XrayController();
      addTearDown(controller.dispose);
      controller.state = const XrayState(
        running: true,
        name: 'p1',
        sinceMs: 8888,
        upBytes: 0,
        downBytes: 0,
      );
      var probes = 0;
      Future<int> probe(int port, String host) async {
        probes++;
        return 40;
      }

      await controller.runLiveDomainProbe(probe: probe, oncePerSession: true);
      expect(probes, 0);
      // Turning the switch ON mid-session allows that
      // session's one automatic run — then the latch holds.
      controller.settings.autoFreezeDiagnostics = true;
      final on = await controller.runLiveDomainProbe(
        probe: probe,
        oncePerSession: true,
      );
      expect(on.length, 4);
      expect(probes, 4);
      final again = await controller.runLiveDomainProbe(
        probe: probe,
        oncePerSession: true,
      );
      expect(again, isEmpty);
      expect(probes, 4);
    });

    test('wiring: freeze finding gated, real Settings toggle', () {
      final controller = _src('lib/xray/xray_controller.dart');
      expect(
        controller.contains(
          'if (freeze != null && settings.autoFreezeDiagnostics)',
        ),
        isTrue,
      );
      expect(
        controller.contains(
          'if (oncePerSession && !settings.autoFreezeDiagnostics)',
        ),
        isTrue,
      );
      final settings = _src('lib/ui/ember/ember_settings.dart');
      expect(settings.contains('value: s.autoFreezeDiagnostics'), isTrue);
      expect(settings.contains('emberSettingsAutoFreezeDiagnostics'), isTrue);
      expect(
        settings.contains('if (!v) xray.lastFreezeFinding = null;'),
        isTrue,
      );
      final en = lookupAppLocalizations(const Locale('en'));
      expect(
        en.emberSettingsAutoFreezeDiagnostics,
        'Automatic freeze & tunnel diagnostics',
      );
      expect(en.emberSettingsAutoFreezeDiagnosticsSub, contains('Off:'));
    });
  });

  group('Low-8 — editor header scrim opaque through the toolbar', () {
    test('no translucent stop over the title zone', () {
      final src = _src('lib/ui/ember/profile_editor.dart');
      expect(src.contains('Color(0xE6050607)'), isFalse);
      expect(src.contains('Color(0xC2050607)'), isFalse);
      expect(src.contains('Color(0xFF050607)'), isTrue);
    });
  });
}
