// Build 2164 — the Dart regression locks for workstream
// D1 (WS-1a Dart half, WS-1b Dart half, WS-3a, WS-3b;
// spec: ~/workspace/ember-app/build2164-progress.md,
// diagnosis-round2-2163.md §A + §C.1).
//
// (i)   The V2Ray bridge DEFAULT is 'tunlink' again —
//       the owner's 2026-12-02 device A/B convicted the
//       hev start in the chained / Aether-hosted paths —
//       while a stored explicit 'hev' still round-trips
//       untouched.
// (ii)  startFailureProblemReason: a start failure that
//       carries the native path's own reason records THAT
//       reason; a bare one keeps the constant.
// (iii) ExitInfoBudget: six attempts per session, the
//       seventh refused, the verdict due exactly once.
// (iv)  adoptionProofDue: every guard vetoes; only the
//       all-clear case is due.
// (v)   Source pins: the XrayPlatform.setOn bridge
//       default, and XrayTester's exitInfo trying its
//       four HTTPS hosts in order.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String _read(String path) => File(path).readAsStringSync();
String _dart(String path) => _read('lib/$path');
String _kt(String name) =>
    _read('android/app/src/main/kotlin/com/ralysnd/ember/$name');

void main() {
  group('2164 WS-1a — bridge default is tunlink again', () {
    test('XraySettings() defaults v2rayBridge to tunlink', () {
      expect(XraySettings().v2rayBridge, 'tunlink');
      expect(XraySettings().toJson()['v2rayBridge'], 'tunlink');
      // An absent key decodes to the same default.
      expect(
        XraySettings.fromJson(<String, dynamic>{}).v2rayBridge,
        'tunlink',
      );
    });

    test("a stored explicit 'hev' round-trips untouched", () {
      final s = XraySettings.fromJson(<String, dynamic>{
        'v2rayBridge': 'hev',
      });
      expect(s.v2rayBridge, 'hev');
      expect(s.toJson()['v2rayBridge'], 'hev');
      expect(XraySettings.fromJson(s.toJson()).v2rayBridge, 'hev');
    });
  });

  group('2164 WS-1b — startFailureProblemReason truth table', () {
    test('a reason-carrying failure returns that reason', () {
      expect(
        startFailureProblemReason(
          'Bad state: start-failed: the hev bridge did not start',
        ),
        'the hev bridge did not start',
      );
      expect(
        startFailureProblemReason(
          'start-failed: the VPN has no permission',
        ),
        'the VPN has no permission',
      );
    });

    test('a bare start-failed keeps the constant', () {
      expect(
        startFailureProblemReason('Bad state: start-failed'),
        'the core did not start',
      );
      expect(
        startFailureProblemReason('start-failed:'),
        'the core did not start',
      );
      expect(
        startFailureProblemReason('start-failed:   '),
        'the core did not start',
      );
    });

    test('unrelated text keeps the constant', () {
      expect(startFailureProblemReason(''), 'the core did not start');
      expect(
        startFailureProblemReason('Bad state: warp-failed'),
        'the core did not start',
      );
      expect(
        startFailureProblemReason('the connect attempt failed'),
        'the core did not start',
      );
    });
  });

  group('2164 WS-3a — ExitInfoBudget', () {
    const budget = ExitInfoBudget();

    test('attempts 1..6 are allowed, the 7th is refused', () {
      expect(ExitInfoBudget.maxAttempts, 6);
      for (var failures = 0; failures < 6; failures++) {
        expect(
          budget.allowsAttempt(failures),
          isTrue,
          reason: 'attempt ${failures + 1} of 6 must be allowed',
        );
      }
      expect(
        budget.allowsAttempt(6),
        isFalse,
        reason: 'the 7th attempt must be refused',
      );
      expect(budget.allowsAttempt(7), isFalse);
    });

    test('the verdict is due exactly once, at the boundary', () {
      final dues = [
        for (var failures = 1; failures <= 8; failures++)
          budget.verdictDue(failures),
      ];
      expect(dues, [false, false, false, false, false, true, false, false]);
    });
  });

  group('2164 WS-3b — adoptionProofDue truth table', () {
    bool due({
      bool warpSession = false,
      bool awgSession = false,
      int sessionSinceMs = 100,
      int proofVerifiedSinceMs = 0,
      int adoptionProofFor = 0,
      bool profileFound = true,
      bool protocolIsWireguard = false,
    }) => adoptionProofDue(
      warpSession: warpSession,
      awgSession: awgSession,
      sessionSinceMs: sessionSinceMs,
      proofVerifiedSinceMs: proofVerifiedSinceMs,
      adoptionProofFor: adoptionProofFor,
      profileFound: profileFound,
      protocolIsWireguard: protocolIsWireguard,
    );

    test('the all-clear case is due', () {
      expect(due(), isTrue);
      // Latches naming a DIFFERENT (older) session do
      // not veto this session's first proof.
      expect(due(proofVerifiedSinceMs: 50), isTrue);
      expect(due(adoptionProofFor: 50), isTrue);
    });

    test('each guard vetoes on its own', () {
      expect(due(warpSession: true), isFalse, reason: 'warpSession');
      expect(due(awgSession: true), isFalse, reason: 'awgSession');
      expect(
        due(sessionSinceMs: 0),
        isFalse,
        reason: 'no session start',
      );
      expect(
        due(proofVerifiedSinceMs: 100),
        isFalse,
        reason: 'already verified this session',
      );
      expect(
        due(adoptionProofFor: 100),
        isFalse,
        reason: 'proof already fired for this session',
      );
      expect(due(profileFound: false), isFalse, reason: 'no profile');
      expect(
        due(protocolIsWireguard: true),
        isFalse,
        reason: 'WireGuard protocol leg is exempt',
      );
    });
  });

  group('2164 source pins', () {
    test('XrayPlatform.setOn bridge default is tunlink', () {
      final src = _dart('xray/xray_platform.dart');
      expect(
        src.contains("String bridge = 'tunlink',"),
        isTrue,
        reason: 'the platform default must match the '
            'settings default (2164 WS-1a)',
      );
    });

    test('XrayTester.exitInfo tries its four hosts in order', () {
      final src = _kt('XrayTester.kt');
      final start = src.indexOf('fun exitInfo(');
      assert(start >= 0, 'exitInfo missing');
      final end = src.indexOf('fun trafficStats(', start);
      assert(end > start, 'exitInfo body not bounded');
      final body = src.substring(start, end);
      final hosts = [
        'https://www.cloudflare.com/cdn-cgi/trace',
        'https://icanhazip.com',
        'https://api.ipify.org',
        'https://ifconfig.me/ip',
      ];
      var last = -1;
      for (final host in hosts) {
        final at = body.indexOf(host);
        expect(at, greaterThan(last), reason: '$host missing or out of order');
        last = at;
      }
      // The plain-IP bodies are validated as IP literals,
      // never trusted as-is.
      expect(body.contains('isIpLiteral(body)'), isTrue);
    });

    // Build 2164 adversarial-review fix round (M-3):
    // connectWarp's new problem entry is gated on the
    // thrown text classifying as 'start-failed' and
    // records the carried reason — pin both, so the entry
    // cannot silently vanish if the warp path's error
    // shape drifts (the silence class WS-1 exists to
    // kill). The pure-function table above locks the
    // reason extraction itself.
    test('connectWarp start failures record the carried reason', () {
      final c = _read('lib/xray/xray_controller.dart');
      expect(
        c.contains("problemCodeOf(warpProblemText) == 'start-failed'"),
        isTrue,
      );
      expect(
        c.contains('reason: startFailureProblemReason(warpProblemText)'),
        isTrue,
      );
    });
  });
}
