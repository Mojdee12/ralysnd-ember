// Build 2167 (WS1, scan finding A-H1) — the Connected
// proof must cross the TUN bridge.
//
// Up to 2166, awaitXrayCarries stamped the data-plane
// proof (_proofVerifiedSinceMs, the full-orange
// "verified" word) from XrayPlatform.tunnelCheck and the
// cached exitInfo — both ride the live service's loopback
// SOCKS port, and the app is excluded from its own TUN, so
// neither ever crosses the TUN bridge: a session whose
// bridge carried nothing could still be stamped verified.
// From 2167 every verdict in awaitXrayCarries (connect
// proof, freshProof re-proof, and — through those same two
// callers — the adoption proof) is decided by
// XrayPlatform.realPathFetch bound to the VPN network
// (the 2166 Lab real-check shape); tunnelCheck/exitInfo
// survive only as pre-checks, and a null fetch (the check
// could not run) is never a pass.
//
// What is pinned here:
//  - the pure verdict (bridgeFetchProves): null is not a
//    pass, a failed fetch is not a pass, only ok passes;
//  - the proof target constants (the connect path's own
//    exit-identity target family, on the VPN network);
//  - behavioural verdicts over a mocked platform channel:
//    SOCKS-side evidence alone (exit lookup lands, tunnel
//    check answers) no longer proves anything; the same
//    evidence WITH a passing bridge fetch proves; the
//    2135 grace re-check survives and is itself the
//    bridge-crossing fetch;
//  - source pins: no return-true path inside
//    awaitXrayCarries is decided by exitInfo/tunnelCheck.

import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';

String _src(String rel) => File('lib/$rel').readAsStringSync();

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('bridgeFetchProves — the pure verdict', () {
    test('a fetch that could not run (null) is NOT a pass', () {
      expect(bridgeFetchProves(null), isFalse);
    });

    test('a completed but failed fetch is NOT a pass', () {
      expect(
        bridgeFetchProves(
          const RealPathFetchResult(
            ok: false,
            ms: 900,
            bytes: 0,
            status: -1,
            error: 'timeout',
          ),
        ),
        isFalse,
      );
    });

    test('only a fetch that ran and answered ok passes', () {
      expect(
        bridgeFetchProves(
          const RealPathFetchResult(
            ok: true,
            ms: 210,
            bytes: 240,
            status: 200,
            error: '',
          ),
        ),
        isTrue,
      );
    });

    test('the proof target is the exit-identity family, bridge-grade', () {
      expect(proofBridgeFetchUrl, 'https://www.cloudflare.com/cdn-cgi/trace');
      expect(proofBridgeFetchMinBytes, 32);
      expect(proofBridgeFetchTimeoutMs, 12000);
    });
  });

  group('awaitXrayCarries — behavioural verdicts', () {
    late XrayController controller;
    var exitLands = false;
    var checkMs = -1;
    var stateRunning = true;
    var fetchRuns = false;
    var fetchOk = false;
    Map<String, int>? stats;

    setUp(() {
      exitLands = false;
      checkMs = -1;
      stateRunning = true;
      fetchRuns = false;
      fetchOk = false;
      stats = null;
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
                return exitLands
                    ? {'ip': '203.0.113.99', 'countryCode': 'NL'}
                    : null;
              case 'xrayTunnelCheck':
                return checkMs;
              case 'xrayRealPathFetch':
                // The bridge-crossing fetch: null when the
                // check could not run at all.
                if (!fetchRuns) return null;
                return {
                  'ok': fetchOk ? 1 : 0,
                  'ms': 210,
                  'bytes': fetchOk ? 240 : 0,
                  'status': fetchOk ? 200 : -1,
                  'error': fetchOk ? '' : 'timeout',
                };
              case 'xrayStats':
                return stats;
              default:
                return null;
            }
          });
    });

    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), null);
    });

    test('exit lookup + a passing bridge fetch proves the session', () async {
      exitLands = true;
      fetchRuns = true;
      fetchOk = true;
      expect(await controller.awaitXrayCarries(() {}), isTrue);
    });

    test('an exit lookup alone no longer proves anything', () async {
      exitLands = true;
      checkMs = -1;
      fetchRuns = true;
      fetchOk = false; // the bridge carries nothing
      expect(await controller.awaitXrayCarries(() {}), isFalse);
    }, timeout: const Timeout(Duration(minutes: 2)));

    test('a tunnel check alone no longer proves anything', () async {
      exitLands = false;
      checkMs = 42; // SOCKS answers…
      fetchRuns = true;
      fetchOk = false; // …but nothing crosses the bridge
      expect(await controller.awaitXrayCarries(() {}), isFalse);
    }, timeout: const Timeout(Duration(minutes: 2)));

    test('a bridge fetch that could not run (null) is not a pass', () async {
      exitLands = false;
      checkMs = 42;
      fetchRuns = false; // realPathFetch returns null
      expect(await controller.awaitXrayCarries(() {}), isFalse);
    }, timeout: const Timeout(Duration(minutes: 2)));

    test('the 2135 grace re-check survives — as the bridge fetch', () async {
      exitLands = false;
      checkMs = -1;
      stats = {'up': 5, 'down': 100}; // bytes came back
      fetchRuns = true;
      fetchOk = true;
      expect(await controller.awaitXrayCarries(() {}), isTrue);
    }, timeout: const Timeout(Duration(minutes: 2)));

    test('a session that stops mid-proof fails at once', () async {
      exitLands = false;
      stateRunning = false;
      expect(await controller.awaitXrayCarries(() {}), isFalse);
    });

    group('freshProof (the re-proof path)', () {
      test('tunnel check + bridge fetch passing re-proves', () async {
        checkMs = 42;
        fetchRuns = true;
        fetchOk = true;
        expect(
          await controller.awaitXrayCarries(() {}, freshProof: true),
          isTrue,
        );
      });

      test('a passing tunnel check cannot re-prove a dead bridge', () async {
        checkMs = 42;
        fetchRuns = true;
        fetchOk = false;
        expect(
          await controller.awaitXrayCarries(() {}, freshProof: true),
          isFalse,
        );
      });

      test('a failed tunnel check fails the fresh proof at once', () async {
        checkMs = -1;
        fetchRuns = true;
        fetchOk = true;
        expect(
          await controller.awaitXrayCarries(() {}, freshProof: true),
          isFalse,
        );
      });
    });
  });

  group('wiring (source pins)', () {
    final controller = _src('xray/xray_controller.dart');
    final start = controller.indexOf('Future<bool> awaitXrayCarries');
    final end = controller.indexOf(
      'Future<MethodRaceCandidate?> _raceMethodCandidates2162',
      start,
    );
    final seg = controller.substring(start, end);

    test('the proof segment is found', () {
      expect(start, greaterThanOrEqualTo(0));
      expect(end, greaterThan(start));
    });

    test('no verdict inside the proof is SOCKS-side evidence alone', () {
      expect(seg, isNot(contains('if (exitInfo != null) return true;')));
      expect(seg, isNot(contains('return ms >= 0;')));
      expect(seg, isNot(contains('return recheckMs >= 0;')));
    });

    test('every verdict routes through the bridge-crossing fetch', () {
      // freshProof, the window loop, the post-window exit
      // signal, the post-window tunnel check and the grace
      // re-check: five call sites, all with checkAlive.
      expect('_bridgeProofPass(checkAlive)'.allMatches(seg).length, 5);
      expect(controller, contains('XrayPlatform.realPathFetch('));
      // PIN UPDATED by build 2192: bridge fetch first; the
      // counter-evidence fallback runs only after it fails
      // and demands BOTH a live-core YouTube fetch AND
      // >=32768 downlink bytes during that fetch (LAN-share
      // disables it). No other return-true path.
      // PIN UPDATED 2192 (adversarial r4): LAN-share
      // gate = session stamp OR live setting (below).
      expect(controller, contains('if (bridgeFetchProves(r)) return true;'));
      // PIN UPDATED 2192 (adversarial r5): the gate is
      // NOT-stamped (adopted session — never stamped in
      // this process) OR the SESSION stamp OR the live
      // setting, and both stamps are taken immediately
      // before setOn — a mid-session toggle-off cannot
      // re-enable the fallback over LAN clients'
      // downlink, and an adopted session never runs it.
      expect(
        controller,
        contains(
          'if (!_sessionLanStamped || _sessionLanShare || '
          'settings.lanShareEnabled) {\n'
          '      return false;\n'
          '    }',
        ),
      );
      expect(
        controller,
        contains(
          '_sessionLanShare = settings.lanShareEnabled;\n'
          '      _sessionLanStamped = true;\n'
          '      await XrayPlatform.setOn(',
        ),
      );
      expect(controller, contains('if (after >= core.bytes + 65536)'));
    });

    test('the seamless-switch latch stamps only on a bridge pass', () {
      expect(controller, contains('bridged = await _bridgeProofPass(() {});'));
      // The switch's verified stamp sits inside the bridged
      // branch, after the fetch.
      final fetchAt = controller.indexOf(
        'bridged = await _bridgeProofPass(() {});',
      );
      final stampAt = controller.indexOf(
        '_proofVerifiedSinceMs = state.sinceMs;',
        fetchAt,
      );
      expect(stampAt, greaterThan(fetchAt));
    });
  });
}
