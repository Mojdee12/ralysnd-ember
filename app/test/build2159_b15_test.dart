/// Build 2159 (B15) — TUN interface reuse on reconnect,
/// in XrayVpnService (native ownership).
///
/// Before this build every startTunnel re-established the
/// TUN (Builder.establish()): a Dart-driven reconnect paid
/// a fresh interface, a leak window while routes churned,
/// and a new fd handoff — even when nothing about the
/// tunnel's shape had changed. Now, when the start carries
/// the Dart-supplied reuseTun flag (default OFF) and the
/// shape is UNCHANGED, the service keeps the live TUN
/// fd/interface and restarts only the data plane (core +
/// bridge). Any shape change falls back to the full
/// re-establish.
///
/// These are SOURCE-PIN tests in the codebase's established
/// style for native behaviour (cf. build2158_test.dart):
/// they pin the Kotlin contract — the flag, the shape, the
/// reuse condition, the drop mechanism's structure, the
/// fallbacks. What they cannot prove is listed in the
/// wiring spec: that the kernel really drops (never
/// reroutes) on the reused TUN mid-reconnect, and that the
/// hev/tunlink bridges re-attach to the same fd — those
/// are device proofs.
library;

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String kotlinSrc(String rel) =>
    File('android/app/src/main/kotlin/com/ralysnd/ember/$rel')
        .readAsStringSync();

/// The region of [src] from [startMarker] to [endMarker].
String region(String src, String startMarker, String endMarker) {
  final start = src.indexOf(startMarker);
  final end = src.indexOf(endMarker, start);
  expect(start, isNonNegative, reason: 'missing: $startMarker');
  expect(end, greaterThan(start), reason: 'missing: $endMarker');
  return src.substring(start, end);
}

void main() {
  final service = kotlinSrc('XrayVpnService.kt');

  group('build 2159 (B15) — the flag: Dart-supplied, default off', () {
    test('the intent extra exists and reads with a false default', () {
      expect(
        service,
        contains('private const val EXTRA_REUSE_TUN = "reuseTun"'),
      );
      expect(
        service,
        contains('intent.getBooleanExtra(EXTRA_REUSE_TUN, false)'),
      );
    });

    test('the companion start() carries it, default false, onto '
        'the intent', () {
      expect(service, contains('reuseTun: Boolean = false'));
      expect(service, contains('putExtra(EXTRA_REUSE_TUN, reuseTun)'));
    });

    test('startTunnel takes it with a false default', () {
      final sig = region(
        service,
        'private fun startTunnel(',
        ') {\n        // Build 2068 breadcrumb',
      );
      expect(sig, contains('reuseTun: Boolean = false'));
    });
  });

  group('build 2159 (B15) — the session shape', () {
    test('TunShape carries exactly the interface-deciding fields', () {
      final shape = region(
        service,
        'private data class TunShape(',
        ')\n',
      );
      expect(shape, contains('val dns: String'));
      expect(shape, contains('val ipv6: Boolean'));
      expect(shape, contains('val mtu: Int'));
      expect(shape, contains('val bridge: String'));
      expect(shape, contains('val appsFingerprint: Int'));
    });

    test('the fingerprint reads the same per-app store applyApps '
        'applies', () {
      final fp = region(
        service,
        'private fun tunAppsFingerprint(): Int {',
        '\n    }\n',
      );
      expect(fp, contains('CoreService.appMode(this)'));
      expect(fp, contains('CoreService.appSet(this, CoreService.ONLY)'));
      expect(fp, contains('CoreService.appSet(this, CoreService.BYPASS)'));
    });

    test('the shape is recorded on every successful establish in '
        'startTunnel — both orders', () {
      // Kill-switch order (establish before the core spawn)
      // and the classic order (establish after it).
      expect(
        'sessionTunShape = newShape'.allMatches(service).length,
        greaterThanOrEqualTo(2),
      );
    });

    test('the shape dies with its fd in stopProcessesLocked', () {
      final stop = region(
        service,
        'private fun stopProcessesLocked(',
        '\n    }\n',
      );
      final closeAt = stop.indexOf('tunPfd = null');
      final clearAt = stop.indexOf('sessionTunShape = null');
      expect(closeAt, isNonNegative);
      expect(clearAt, greaterThan(closeAt));
      // …and only on the close branch (keepTun keeps both).
      final keepBranch = stop.substring(0, closeAt);
      expect(keepBranch, contains('if (!keepTun)'));
    });

    test('the WARP and SOCKS starts clear the shape (their TUNs '
        'are not reuse candidates)', () {
      expect(
        'sessionTunShape = null'.allMatches(service).length,
        greaterThanOrEqualTo(3), // stopProcessesLocked + both starts
      );
    });
  });

  group('build 2159 (B15) — the reuse decision and its fallback', () {
    test('reuse requires the flag AND a live fd AND an unchanged '
        'shape', () {
      expect(
        service,
        contains(
          'val reuseTunNow = reuseTun && tunPfd != null &&\n'
          '                sessionTunShape == newShape',
        ),
      );
    });

    test('the reuse branch keeps the TUN and restarts only the '
        'data plane', () {
      final branch = region(
        service,
        'if (reuseTunNow) {',
        '} else if (killSwitch) {',
      );
      expect(branch, contains('stopProcesses(keepTun = true)'));
      expect(branch, contains('"xray:tun-reused-on-reconnect"'));
      // The reuse branch itself never establishes a TUN.
      expect(branch.contains('establishTun('), isFalse);
    });

    test('the re-establish is skipped only on the reuse path', () {
      expect(
        service,
        contains('if (!reuseTunNow && !killSwitch) {'),
      );
    });

    test('a landed reuse of a held blackhole clears the hold', () {
      expect(
        service,
        contains('if (reuseTunNow) blackholeHeld = false'),
      );
    });

    test('the drop mechanism is stated at the decision site: the '
        'interface never goes away, the bridge stops first, the '
        'TUN has no reader', () {
      final doc = region(
        service,
        'Build 2159 (B15): TUN reuse on reconnect. The',
        'val newShape = TunShape(',
      );
      expect(doc, contains('DROP, never direct'));
      expect(doc, contains('NO READER'));
      expect(doc, contains('never torn down'));
    });
  });

  group('build 2159 (B15) — the flag survives a Resume', () {
    test('startTunnel retains the flag with the session args', () {
      expect(service, contains('sessionReuseTun = reuseTun'));
    });

    test('resumeTunnel re-runs the start with the retained flag', () {
      final resume = region(
        service,
        'private fun resumeTunnel() {',
        '\n    }\n',
      );
      expect(
        resume,
        contains('sessionOlcrtcArgs, sessionBridge, sessionReuseTun,'),
      );
    });
  });
}
