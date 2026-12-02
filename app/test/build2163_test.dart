// Build 2163 — the Dart companion regression lock for the
// 2162 EmberWarp honesty defect (diagnosis
// ~/workspace/ember-app/diagnosis-emberwarp-2162.md §8
// item 4, §9.2 item 8).
//
// The 2115 trace leniency ("a trace that never lands is
// not fatal; the session connects with its exit
// unverified") may stand only when the data proof passed
// on its own transfers. When the data proof passed via
// the native engine-validation override (the dataProbe
// result map's 'viaEngineValidation'), a never-landing
// trace must FAIL the connect and the TUN must never be
// raised — on the 2162 tree this exact sequence connected
// with exitUnverified over a tunnel that carried nothing
// (the screenshot session: CONNECTED + PROTECTED, EXIT
// IP —, UP —, DOWN —).
//
// These tests drive the REAL AetherController.connect()
// for the cfwarp slot (the Dart-side, non-ladder flow)
// over a mocked 'app/android' channel, following the
// _mockAndroidChannel pattern of build2116_b5_test.dart.

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/aether/aether_controller.dart';

void _mockAndroidChannel(
  Map<String, Object? Function(MethodCall)> handlers,
) {
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), (
        call,
      ) async {
        final h = handlers[call.method];
        if (h != null) return h(call);
        return null;
      });
  addTearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('app/android'), null);
  });
}

/// One mocked platform for a connect drive: the engine is
/// already identified and reports CONNECTED as soon as it
/// is polled; the TUN state follows the last socksTunSetOn
/// call, exactly as the shared XrayVpnService session does.
class _Rig {
  _Rig({required this.probeVerdict, required this.traceResult});

  /// The aetherDataProbe verdict map for this drive.
  final Map<String, dynamic> probeVerdict;

  /// The aetherTrace result; null means the trace never
  /// lands (the 2162 symptom), on every call.
  final Map<String, String>? traceResult;

  bool _tunOn = false;

  /// Every 'on' value passed to socksTunSetOn, in order —
  /// a `true` entry is the TUN being raised.
  final List<bool> tunCalls = [];

  bool get tunRaised => tunCalls.contains(true);

  Map<String, Object? Function(MethodCall)> get handlers => {
    'aetherState': (_) => {
      'engine': 'cfwarp',
      'running': true,
      'stage': 'connected',
      'stageLabel': 'Connected',
      'connected': true,
      'server': '188.114.96.1:1701',
      'rtt': '1.11s',
      'identity': true,
      'error': '',
      'traceError': traceResult == null
          ? 'the SOCKS proxy refused the tunnel connection (code 1)'
          : '',
    },
    'xrayState': (_) => {
      'running': _tunOn,
      'name': _tunOn ? 'WARP' : '',
      'sinceMs': 0,
      'up': 0,
      'down': 0,
    },
    'aetherStart': (_) => true,
    'aetherStop': (_) => null,
    'aetherEnsureIdentity': (_) => '',
    'aetherDataProbe': (_) => probeVerdict,
    'aetherTrace': (_) => traceResult,
    'socksTunSetOn': (call) {
      final on = (call.arguments as Map)['on'] == true;
      tunCalls.add(on);
      _tunOn = on;
      return null;
    },
  };

  AetherController controller() {
    final c = AetherController('cfwarp');
    // Shrink only the trace budget: the proof's own 2 s
    // retry delay still runs once, so a never-landing
    // trace resolves in ~2 s instead of the shipped 45 s.
    // The data proof passes on its first verdict in every
    // case here, so its budget never binds.
    c.warpProofBudget = const Duration(milliseconds: 50);
    addTearDown(c.dispose);
    return c;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('2163 §8.4 — override + silent trace must not compound', () {
    test(
      'case 1 (the 2162 symptom): data proof via override, '
      'trace never lands — connect fails, TUN never raised',
      () async {
        final rig = _Rig(
          probeVerdict: const {
            'ok': true,
            'viaEngineValidation': true,
            'detail': 'engine-validated (re-check said: http204=no)',
          },
          traceResult: null,
        );
        _mockAndroidChannel(rig.handlers);
        final c = rig.controller();

        await expectLater(
          c.connect(),
          throwsA(isA<StateError>()),
        );
        expect(
          rig.tunRaised,
          isFalse,
          reason: 'the TUN-on platform call must never fire '
              'on an overridden data proof with no trace',
        );
        expect(c.connected, isFalse);
        expect(c.tunRunning, isFalse);
      },
    );

    test(
      'case 2 (counter-case): genuine data pass, trace '
      'never lands — connects with exit unverified (2115)',
      () async {
        final rig = _Rig(
          probeVerdict: const {'ok': true, 'viaEngineValidation': false},
          traceResult: null,
        );
        _mockAndroidChannel(rig.handlers);
        final c = rig.controller();

        await c.connect();
        expect(rig.tunRaised, isTrue);
        expect(c.connected, isTrue);
        expect(c.exitUnverified, isTrue);
      },
    );

    test(
      'case 3: data proof via override, trace lands '
      'warp=on — connects, exit verified',
      () async {
        final rig = _Rig(
          probeVerdict: const {
            'ok': true,
            'viaEngineValidation': true,
            'detail': 'engine-validated (re-check said: http204=no)',
          },
          traceResult: const {'warp': 'on', 'ip': '104.28.0.1', 'loc': 'NL'},
        );
        _mockAndroidChannel(rig.handlers);
        final c = rig.controller();

        await c.connect();
        expect(rig.tunRaised, isTrue);
        expect(c.connected, isTrue);
        expect(c.exitUnverified, isFalse);
      },
    );
  });
}
