// Build 2163 — Psiphon chain fix, Dart second-layer pins
// (diagnosis-psiphon-chain-2162 §8: a source pin for §7.3
// is an acceptable SECOND layer — the behavioural lock is
// the Kotlin ChainClaimReplayTest, which drives the real
// claim decision and stop guards). These pins keep the
// wiring from silently regressing: the chain-aware claim
// call, the displacement origin on claim stops, the
// generation-scoped reap, the chained connect's marker
// hygiene, and the retry's stop-completion sequencing.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _read(String path) => File(path).readAsStringSync();

String _xrayService() => _read(
  'android/app/src/main/kotlin/com/ralysnd/ember/XrayVpnService.kt',
);

String _engineClaim() => _read(
  'android/app/src/main/kotlin/com/ralysnd/ember/EngineClaim.kt',
);

String _controller() => _read('lib/xray/xray_controller.dart');

void main() {
  group('2163 chain-aware claim (C1)', () {
    test('the Xray start claim names the psiphon underlay subordinate', () {
      final src = _xrayService();
      expect(
        src.contains('EngineClaim.claim(this, startClaim, subordinate)'),
        isTrue,
      );
      expect(
        src.contains(
          'intent.getStringExtra(EXTRA_UNDERLAY) == "psiphon"',
        ),
        isTrue,
      );
      expect(src.contains('EngineClaim.PSIPHON'), isTrue);
    });

    test('the claim decision hosts a subordinate instead of displacing', () {
      final src = _engineClaim();
      expect(src.contains('ClaimAction.HOST_SUBORDINATE'), isTrue);
      expect(
        src.contains('engine-claim: \$engine hosts '),
        isTrue,
      );
    });
  });

  group('2163 stop guards (C2 + C4)', () {
    test('claim displacements carry the displacement origin', () {
      final src = _engineClaim();
      expect(src.contains('PsiphonStopGuard.EXTRA_ORIGIN'), isTrue);
      expect(src.contains('PsiphonStopGuard.ORIGIN_DISPLACEMENT'), isTrue);
    });

    test('the underlay reap is generation-scoped', () {
      final src = _xrayService();
      expect(
        src.contains('PsiphonVpnService.stop(this, sessionUnderlaySinceMs)'),
        isTrue,
      );
      expect(src.contains('PsiphonVpnService.publishedSinceMs(this)'), isTrue);
    });
  });

  group('2163 marker hygiene + retry sequencing (C3 + C4)', () {
    test('the chained connect corrects a psiphon marker to the host', () {
      final src = _controller();
      final underlayAt = src.indexOf('chainParams = await _startUnderlay();');
      expect(underlayAt, greaterThanOrEqualTo(0));
      final hygieneAt = src.indexOf(
        "await EngineClaimChannel.owner() == 'psiphon'",
        underlayAt,
      );
      expect(hygieneAt, greaterThan(underlayAt));
      final rewriteAt = src.indexOf(
        "await EngineClaimChannel.setOwner('xray')",
        hygieneAt,
      );
      expect(rewriteAt, greaterThan(hygieneAt));
    });

    test('the retry rides the previous stop completion', () {
      final src = _controller();
      final attemptAt = src.indexOf('Future<void> _attemptReconnect(');
      expect(attemptAt, greaterThanOrEqualTo(0));
      final stopAt = src.indexOf(
        'if (state.running) await _stopTunnel();',
        attemptAt,
      );
      expect(stopAt, greaterThan(attemptAt));
      final connectAt = src.indexOf(
        'await connect(groupWalk: true);',
        stopAt,
      );
      expect(connectAt, greaterThan(stopAt));
    });
  });
}
