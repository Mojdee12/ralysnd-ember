// Build 2183 (W-CLOCKLEAK) — the adoption-proof wait must
// not leak a pending Timer past teardown.
//
// The adoption proof (`_scheduleAdoptionProof` ->
// `awaitXrayCarries`) waited out its 12 s window on a bare
// `Future.delayed` 800 ms tick (plus a 5 s grace delay),
// fire-and-forget with no cancel handle. A controller
// disposed — or a session ended — mid-proof left that
// Timer pending: a widget test failed at teardown whenever
// the pixels happened to match (the home-connected goldens),
// and a disposed controller kept being polled. The waits
// are now cancellable (`_proofDelay` / `_cancelProofWait`,
// wired into `dispose()` and `_stopTunnel()`).
//
// Proof semantics are unchanged when nothing cancels: the
// same 12 s window + 5 s grace, the same outcomes, the
// same journaling — the O-6 lock (build2159_s1, exactly 2
// `proofUnverified` sources) is untouched by this file's
// change and still owns that pin.

import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('W-CLOCKLEAK — adoption-proof wait is cancellable', () {
    late XrayController controller;
    var stateRunning = true;

    setUp(() {
      controller = XrayController();
      controller.state = const XrayState(
        running: true,
        name: 'p',
        sinceMs: 4242,
        upBytes: 0,
        downBytes: 0,
      );
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), (
            call,
          ) async {
            switch (call.method) {
              case 'xrayState':
                return {
                  'running': stateRunning,
                  'name': 'p',
                  'sinceMs': 4242,
                  'up': 0,
                  'down': 0,
                };
              case 'xrayExitInfo':
                // The exit lookup never lands, so the proof
                // sits in its 800 ms poll delay.
                return null;
              case 'xrayTunnelCheck':
                return -1;
              case 'xrayRealPathFetch':
                return {
                  'ok': 0,
                  'ms': -1,
                  'bytes': 0,
                  'status': -1,
                  'error': 'io',
                };
              case 'xrayTrafficStats':
                return null;
              default:
                return null;
            }
          });
    });

    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), null);
    });

    test(
      'dispose mid-proof cancels the wait: the proof returns '
      'false at once and no Timer stays pending',
      () async {
        // Every Timer the proof creates, tracked in a child
        // zone — the same probe that convicted the leak.
        final timers = <Timer>[];
        var proofResult = true;
        await runZoned(
          () async {
            final proof = controller.awaitXrayCarries(() {});
            // Let the proof reach its 800 ms poll delay.
            await Future<void>.delayed(const Duration(milliseconds: 300));
            controller.dispose();
            // Without the cancel this takes the full 12 s
            // window; with it, it returns at once.
            proofResult = await proof.timeout(const Duration(seconds: 5));
          },
          zoneSpecification: ZoneSpecification(
            createTimer: (self, parent, zone, duration, f) {
              final t = parent.createTimer(zone, duration, f);
              timers.add(t);
              return t;
            },
            createPeriodicTimer: (self, parent, zone, period, f) {
              final t = parent.createPeriodicTimer(zone, period, f);
              timers.add(t);
              return t;
            },
          ),
        );
        expect(proofResult, isFalse);
        // The proof really did enter a wait (the 800 ms
        // poll delay), so the assertion below is not vacuous.
        expect(timers, isNotEmpty);
        expect(
          timers.every((t) => !t.isActive),
          isTrue,
          reason: 'a proof Timer was still pending after dispose',
        );
      },
      timeout: const Timeout(Duration(seconds: 30)),
    );

    test('source pins: the proof waits are cancellable', () {
      final src = File(
        'lib/xray/xray_controller.dart',
      ).readAsStringSync();
      final start = src.indexOf('Future<bool> awaitXrayCarries(');
      expect(start, greaterThanOrEqualTo(0));
      final end = src.indexOf('/// Build 2162 (item 6)', start);
      expect(end, greaterThan(start));
      final segment = src.substring(start, end);
      // No bare delayed future is left in the proof: both
      // waits go through the cancellable helper.
      expect(segment.contains('Future.delayed'), isFalse);
      expect(
        segment,
        contains('await _proofDelay(const Duration(milliseconds: 800))'),
      );
      expect(
        segment,
        contains('await _proofDelay(const Duration(seconds: 5))'),
      );
      // The cancel is wired into both teardown paths.
      final disposeAt = src.indexOf('void dispose() {');
      expect(disposeAt, greaterThanOrEqualTo(0));
      expect(
        src.substring(disposeAt, disposeAt + 800),
        contains('_cancelProofWait();'),
      );
      final stopAt = src.indexOf('Future<void> _stopTunnel() async {');
      expect(stopAt, greaterThanOrEqualTo(0));
      expect(
        src.substring(stopAt, stopAt + 1200),
        contains('_cancelProofWait();'),
      );
    });
  });
}
