import 'dart:io';

import 'package:firefox_vpn/ui/ember/mozilla_bootstrap.dart';
import 'package:flutter_test/flutter_test.dart';

// Build 2183 (W-PRIVACY-STARTUP) — privacy + startup pins.
//
// 1. Lantern geo lookup is GONE (privacy law): no automatic
//    geo.getiantem.org call disclosing the private-server IP
//    for a display-only label; the VIP label stays plain "VIP".
// 2. Verbose logs carry the destination-recording warning and
//    auto-reset to OFF once per app run.
// 3. Leak check says "no baseline yet" instead of silently
//    returning, and captures a baseline at gate-enable time.
// 5. L3: core_init_failed maps to CoreUnavailable in
//    AndroidCore.connect; L4: the gate script pins the AARs
//    by sha256.
// 6. Dead chainTor is gone (Tor removed 2026-12-07).
// 9. F1: 'shared' says no relay host is configured; F8: the
//    dynamic-selection setting is labelled V2Ray-only.
// (4, M3, L1, L2, L5 are Kotlin-side, locked by
// WgBackendInstallGuardTest / BridgeStickyInitFailureTest;
// 8 is the android.yml gate step, committed in the repo.)

String dartSrc(String rel) => File('lib/$rel').readAsStringSync();
String ktSrc(String rel) =>
    File('android/app/src/main/kotlin/com/ralysnd/ember/$rel')
        .readAsStringSync();

void main() {
  group('2183 item 1 — Lantern geo lookup dropped', () {
    test('no geo lookup call or host anywhere in the app', () {
      final priv = dartSrc('lantern/lantern_private.dart');
      // The removal comments name the dropped host (that is
      // the record of what was removed); what must be gone is
      // the live call: no lookup function, no HttpClient, no
      // lookup URL construction in either file.
      expect(priv.contains('geolocateLanternServer'), isFalse);
      expect(priv.contains('HttpClient'), isFalse);
      expect(priv.contains("Uri.parse('https://geo"), isFalse);
      final ctrl = dartSrc('lantern/lantern_controller.dart');
      expect(ctrl.contains('geolocateLanternServer'), isFalse);
      expect(ctrl.contains("Uri.parse('https://geo"), isFalse);
    });

    test('the VIP label stays plain VIP', () {
      final ctrl = dartSrc('lantern/lantern_controller.dart');
      expect(ctrl.contains("? 'VIP · \$privateCountry' : 'VIP'"), isTrue);
    });
  });

  group('2183 item 2 — verbose logs warning + auto-reset', () {
    test('the warning text names destination recording', () {
      final logs = dartSrc('ui/logs_page.dart');
      expect(logs.contains('verboseLogsWarning'), isTrue);
      final en = dartSrc('l10n/app_en.arb');
      expect(
        en.contains('Detailed logs record every destination you connect to.'),
        isTrue,
      );
    });

    test('the first read of a run resets a sticky ON back to OFF', () {
      final logs = dartSrc('ui/logs_page.dart');
      expect(logs.contains('_verboseAutoResetDone2183'), isTrue);
      expect(logs.contains("logging['verbose'] = false"), isTrue);
    });
  });

  group('2183 item 3 — leak baseline honesty', () {
    test('a missing baseline surfaces a note, never a silent return', () {
      final ctrl = dartSrc('xray/xray_controller.dart');
      expect(ctrl.contains('leakBaselineNote'), isTrue);
      expect(ctrl.contains('No direct baseline yet'), isTrue);
      expect(ctrl.contains('captureLeakBaselineNow'), isTrue);
    });

    test('gate-enable captures a baseline; the Home card shows the note', () {
      final settings = dartSrc('ui/ember/ember_settings.dart');
      expect(settings.contains('captureLeakBaselineNow'), isTrue);
      final home = dartSrc('ui/ember/ember_home.dart');
      expect(home.contains('leakBaselineNote'), isTrue);
    });
  });

  group('2183 item 5 — L3/L4', () {
    test('AndroidCore maps core_init_failed to CoreUnavailable', () {
      final core = dartSrc('core/android_core.dart');
      expect(core.contains("e.code == 'core_init_failed'"), isTrue);
      expect(core.contains('_probeRunning'), isTrue);
    });

    test('the gate script pins the recorded AARs by sha256', () {
      final script =
          File('../scripts/check-2182-gomobile.sh').readAsStringSync();
      expect(script.contains('EXPECTED_AARS'), isTrue);
      expect(
        script.contains(
          'c85408d9e53fa8e6a9b41329aeb611cc2271a10697a06bc03bcf1d1dd441935e',
        ),
        isTrue,
      );
      expect(
        script.contains(
          '9a519f119768380794eb30c69bb084df946175867411b30e07030b8850330e1b',
        ),
        isTrue,
      );
    });
  });

  group('2183 item 6 — dead chainTor gone', () {
    test('no chainTor / chain_tor / CHAIN_TOR reference remains', () {
      for (final f in [
        'cfnet/cf_model.dart',
        'cfnet/cf_shape.dart',
      ]) {
        final src = dartSrc(f);
        expect(src.contains('chainTor'), isFalse);
        expect(src.contains('chain_tor'), isFalse);
      }
      for (final f in [
        'arena/ArenaCfModel.kt',
        'arena/CfShape.kt',
      ]) {
        final src = ktSrc(f);
        expect(src.contains('CHAIN_TOR'), isFalse);
        expect(src.contains('chain_tor'), isFalse);
      }
    });
  });

  group('2183 item 9 — honest labels', () {
    test("F1: 'shared' says no relay host is configured", () {
      final line = MozillaBootstrap.statusLine(
        donor: 'shared',
        connected: false,
        busy: false,
        busyLabel: '',
        passExpiresAt: 0,
        now: DateTime.fromMillisecondsSinceEpoch(0),
      );
      expect(
        line,
        'Shared relay: no relay host configured — the pool has no nodes yet.',
      );
    });

    test('F8: the dynamic-selection label says V2Ray-only', () {
      final en = dartSrc('l10n/app_en.arb');
      expect(
        en.contains(
          '"emberSettingsDynamicProtocolSelection": '
          '"Dynamic protocol selection (V2Ray only)"',
        ),
        isTrue,
      );
    });
  });

  group('2183 item 4/5 — Kotlin guards exist', () {
    test('EmberApplication guards the eager backend install', () {
      final app = ktSrc('EmberApplication.kt');
      expect(app.contains('installWgBackendGuarded'), isTrue);
    });

    test('MainActivity guards both stopFromNotification paths', () {
      final main = ktSrc('MainActivity.kt');
      expect(
        'stopFromNotification'.allMatches(main).length,
        greaterThanOrEqualTo(2),
      );
      expect(main.contains('stopFromNotification failed at birth'), isTrue);
      expect(
        main.contains('stopFromNotification failed on new intent'),
        isTrue,
      );
    });

    test('bridge start/stop publish under one lock (M3)', () {
      final bridge = ktSrc('BridgeVpnService.kt');
      expect(bridge.contains('isStickyBridgeInitFailure'), isTrue);
      expect(bridge.contains('BridgeListenerProxy@'), isTrue);
      // The ChildLoader comment records why the prefix list
      // is not derived from the dex at build time (L5).
      expect(bridge.contains('Build 2183 (L5)'), isTrue);
    });
  });
}
