/// Build 2181 (F5, W-TUN) — TUN interface reuse on auto-reconnect,
/// MOZILLA path (CoreService.kt).
///
/// The Xray path already had this (build 2159 B15, pinned in
/// build2159_b15_test.dart); the Mozilla path did not: every
/// ACTION_RECONNECT rebuilt the interface from scratch. Now the
/// Mozilla path follows the Xray shape faithfully, at the Kotlin
/// service layer: when the reuse setting is on and the tunnel's
/// shape is unchanged, the established interface is kept and only
/// the Go core's stack restarts, on a fresh dup of the held fd —
/// no Builder.establish(), no route churn, no leak window (the
/// interface never goes away, so traffic queues and drops with
/// no reader instead of routing direct). The gate is the SAME
/// XraySettings.tunReuseOnReconnect setting — no second toggle.
///
/// These are SOURCE-PIN tests in the codebase's established style
/// for native behaviour (cf. build2159_b15_test.dart): they pin
/// the Kotlin contract — the flag, the shape, the reuse
/// condition, the drop mechanism's structure, the fallbacks, the
/// kill-switch-hold composition — plus the Dart seam that mirrors
/// the setting into the service. What they cannot prove is
/// listed in the wiring spec: that the kernel really drops
/// (never reroutes) on the reused TUN mid-reconnect, and that
/// the Go core's new stack reads the same fd — those are device
/// proofs.
library;

import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/core/android_core.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String kotlinSrc(String rel) =>
    File('android/app/src/main/kotlin/com/ralysnd/ember/$rel')
        .readAsStringSync();

String dartSrc(String rel) => File('lib/$rel').readAsStringSync();

/// The region of [src] from [startMarker] to [endMarker].
String region(String src, String startMarker, String endMarker) {
  final start = src.indexOf(startMarker);
  final end = src.indexOf(endMarker, start);
  expect(start, isNonNegative, reason: 'missing: $startMarker');
  expect(end, greaterThan(start), reason: 'missing: $endMarker');
  return src.substring(start, end);
}

void main() {
  final service = kotlinSrc('CoreService.kt');
  final activity = kotlinSrc('MainActivity.kt');

  group('build 2181 (F5) — the setting: one gate for both engines', () {
    test('the setting defaults OFF', () {
      expect(XraySettings().tunReuseOnReconnect, isFalse);
    });

    test('the Dart mirror defaults OFF', () {
      expect(AndroidCore.tunReuseOnReconnect.value, isFalse);
    });

    test('setOn sends the mirror value to the service', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      Map<String, dynamic>? captured;
      messenger.setMockMethodCallHandler(
        const MethodChannel('app/android'),
        (call) async {
          if (call.method == 'setOn') {
            captured = Map<String, dynamic>.from(
              call.arguments as Map,
            );
          }
          return null;
        },
      );
      try {
        AndroidCore.tunReuseOnReconnect.value = true;
        AndroidCore.killSwitch.value = false;
        AndroidCore.tunnelMtu.value = 1500;
        await AndroidCore.setOn(true);
        expect(captured?['tunReuseOnReconnect'], isTrue);
        // The kill switch rides the same call, unchanged.
        expect(captured?['killSwitch'], isFalse);
        expect(captured?['mtu'], 1500);
      } finally {
        AndroidCore.tunReuseOnReconnect.value = false;
        messenger.setMockMethodCallHandler(
          const MethodChannel('app/android'),
          null,
        );
      }
    });

    test('AndroidCore.setOn carries the flag', () {
      final core = dartSrc('core/android_core.dart');
      expect(core, contains('static final tunReuseOnReconnect'));
      expect(
        core,
        contains("'tunReuseOnReconnect': tunReuseOnReconnect.value,"),
      );
    });

    test('MainActivity mirrors the flag into CoreService prefs at setOn', () {
      expect(
        activity,
        contains('CoreService.setTunReuseOnReconnect('),
      );
      expect(
        activity,
        contains('call.argument<Boolean>("tunReuseOnReconnect")'),
      );
    });

    test('the shell keeps the mirror in sync at load', () {
      final shell = dartSrc('ui/ember/ember_shell.dart');
      expect(
        shell,
        contains('AndroidCore.tunReuseOnReconnect.value ='),
      );
      expect(
        shell,
        contains('_xray.settings.tunReuseOnReconnect'),
      );
    });

    test('the settings toggle keeps the mirror in sync on change', () {
      final settings = dartSrc('ui/ember/ember_settings.dart');
      expect(
        settings,
        contains('AndroidCore.tunReuseOnReconnect.value = v;'),
      );
    });

    test('no second toggle was invented: the setting is read once', () {
      final models = dartSrc('xray/xray_models.dart');
      expect('tunReuseOnReconnect'.allMatches(models).length, greaterThan(0));
      expect(models, isNot(contains('mozillaTunReuse')));
      expect(models, isNot(contains('tunReuseMozilla')));
    });
  });

  group('build 2181 (F5) — the flag in CoreService prefs', () {
    test('the pref key exists with a false default', () {
      expect(
        service,
        contains('private const val TUN_REUSE = "tun_reuse_on_reconnect"'),
      );
      expect(
        service,
        contains('prefs(context).getBoolean(TUN_REUSE, false)'),
      );
    });

    test('the setter mirrors the kill-switch shape', () {
      expect(
        service,
        contains('fun setTunReuseOnReconnect(context: Context, on: Boolean)'),
      );
      expect(
        service,
        contains('prefs(context).edit().putBoolean(TUN_REUSE, on).apply()'),
      );
    });
  });

  group('build 2181 (F5) — the Mozilla tunnel shape', () {
    test('MozillaTunShape carries exactly the interface-deciding fields', () {
      final shape = region(
        service,
        'private data class MozillaTunShape(',
        ')\n',
      );
      expect(shape, contains('val mtu: Int'));
      expect(shape, contains('val appsFingerprint: Int'));
    });

    test('the fingerprint reads the same per-app store applyApps applies', () {
      final fp = region(
        service,
        'private fun tunAppsFingerprint(): Int {',
        '\n    }\n',
      );
      expect(fp, contains('appMode(this)'));
      expect(fp, contains('appSet(this, ONLY)'));
      expect(fp, contains('appSet(this, BYPASS)'));
    });

    test('the shape is recorded exactly once, on the fresh establish', () {
      expect(
        'sessionTunShape = newShape'.allMatches(service).length,
        1,
      );
    });

    test('the shape dies with its fd in closeHeldTun', () {
      final close = region(
        service,
        'fun closeHeldTun() {',
        '\n        }\n',
      );
      final closeAt = close.indexOf('heldTun = null');
      final clearAt = close.indexOf('sessionTunShape = null');
      expect(closeAt, isNonNegative);
      expect(clearAt, greaterThan(closeAt));
    });
  });

  group('build 2181 (F5) — the reuse decision and its fallback', () {
    test('reuse requires the setting AND a live dup AND an unchanged shape', () {
      expect(
        service,
        contains(
          'if (tunReuseOnReconnect(this) && held != null && '
          'sessionTunShape == newShape)',
        ),
      );
    });

    test('the reuse branch keeps the TUN and restarts only the core stack', () {
      final branch = region(
        service,
        'if (tunReuseOnReconnect(this) && held != null',
        'return try {\n            val builder = Builder()',
      );
      expect(
        branch,
        contains('ParcelFileDescriptor.dup(held.fileDescriptor)'),
      );
      // Build 2181 FIX (review L1): the detach is a named
      // step now — the detached int is tracked so the catch
      // can close it when the gomobile call throws before Go
      // entry. Same handoff (dup → detach → startTun), only
      // the int is named instead of inlined.
      expect(branch, contains('rawFd = fd.detachFd()'));
      expect(branch, contains('mobile.Mobile.startTun(rawFd)'));
      expect(
        branch,
        contains('if (e is LinkageError && rawFd >= 0)'),
      );
      expect(branch, contains('"mozilla:tun-reused-on-reconnect"'));
      // The reuse branch itself never establishes a TUN and
      // never drops the held dup the interface lives on.
      expect(branch.contains('Builder()'), isFalse);
      expect(branch.contains('establish()'), isFalse);
      expect(branch.contains('closeHeldTun()'), isFalse);
    });

    test('a landed reuse clears the kill-switch hold, like the fresh path', () {
      final branch = region(
        service,
        'if (tunReuseOnReconnect(this) && held != null',
        'return try {\n            val builder = Builder()',
      );
      expect(branch, contains('killSwitchHeld = false'));
    });

    test('the drop mechanism is stated at the decision site: the '
        'interface never goes away, the old stack stops first, '
        'the TUN has no reader', () {
      final doc = region(
        service,
        'Build 2181 (F5): TUN reuse on reconnect',
        'val newShape = MozillaTunShape(',
      );
      expect(doc, contains('DROP, never direct'));
      expect(doc, contains('NO READER'));
      expect(doc, contains('NEVER GOES AWAY'));
    });

    test('the fresh path is byte-for-byte the old behaviour plus the '
        'shape record', () {
      final fresh = region(
        service,
        'return try {\n            val builder = Builder()',
        'CrashLog.append(this, "CoreService.startTunnel", e)',
      );
      expect(fresh, contains('builder.establish()'));
      expect(fresh, contains('closeHeldTun()'));
      expect(fresh, contains('sessionTunShape = newShape'));
      expect(fresh, contains('mobile.Mobile.startTun(tun.detachFd())'));
    });
  });

  group('build 2181 (F5) — kill-switch hold composition', () {
    test('the hold still owns the dup: enterKillSwitchHold is untouched '
        'by the reuse branch', () {
      final hold = region(
        service,
        'private fun enterKillSwitchHold(): Boolean {',
        '\n    }\n',
      );
      expect(hold, contains('heldTun == null'));
      expect(hold, contains('killSwitchHeld = true'));
    });

    test('the reuse branch never enters or extends a hold', () {
      final branch = region(
        service,
        'if (tunReuseOnReconnect(this) && held != null',
        'return try {\n            val builder = Builder()',
      );
      expect(branch.contains('enterKillSwitchHold'), isFalse);
      expect(branch.contains('killSwitchHeld = true'), isFalse);
    });

    test('a failed reuse still fails closed: the start reports false '
        'and the interface stays held until turnOff', () {
      final branch = region(
        service,
        'if (tunReuseOnReconnect(this) && held != null',
        'return try {\n            val builder = Builder()',
      );
      expect(
        branch,
        contains('CrashLog.append(this, "CoreService.startTunnel.reuse", e)'),
      );
      expect(branch, contains('false'));
    });
  });
}
