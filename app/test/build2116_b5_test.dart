// Build 2116, batch B5 (Aether) — proving tests.
//
// B5-1: the native MASQUE ladder now proves data FIRST and
// treats the trace as advisory (an answered warp=off stays
// fatal; a silent trace leaves the rung standing with its
// exit unverified) — the verdict reaches Dart and stamps
// the session. B5-2: the ECH option the Kotlin side always
// accepted is carried end to end. B5-3: identity validity
// demands the complete MASQUE pair and a refusal surfaces
// by name. B5-7: the exit-unverified stamp persists.
// B5-8/B5-9 (device-proven on build 2115): the engine's
// fresh end-to-end validation outranks a cold re-probe,
// and the probe's read budget scales to the measured RTT.
// Kotlin has no unit harness in this tree — its rows are
// pinned at the source, the established pattern here.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/aether/aether_controller.dart';
import 'package:firefox_vpn/aether/aether_platform.dart';

// PIN UPDATED (2172, re-pointed): the Kotlin pins read
// WarpJniCore.kt — AetherCore.kt is retired and the
// slot's machinery lives in WarpJniSlot there.
String _kotlin() => File(
  'android/app/src/main/kotlin/com/ralysnd/ember/WarpJniCore.kt',
).readAsStringSync();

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

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('B5-2 ECH option', () {
    test('defaults empty and rides toMap/toJson both ways', () {
      const o = AetherOptions();
      expect(o.ech, '');
      expect(o.toMap('aether-ralysnd')['ech'], '');
      final custom = o.copyWith(ech: 'config-bytes');
      expect(custom.toMap('aether-ralysnd')['ech'], 'config-bytes');
      final back = AetherOptions.fromJson(custom.toJson());
      expect(back.ech, 'config-bytes');
      // A store written before 2116 has no ech key at all.
      expect(AetherOptions.fromJson(const {'protocol': 'wg'}).ech, '');
    });
  });

  group('B5 state fields', () {
    test('engineValidated and identityRefused parse from the map', () {
      final s = AetherState.fromMap(const {
        'running': true,
        'engineValidated': true,
        'identityRefused': true,
      });
      expect(s.engineValidated, isTrue);
      expect(s.identityRefused, isTrue);
      final plain = AetherState.fromMap(const {'running': true});
      expect(plain.engineValidated, isFalse);
      expect(plain.identityRefused, isFalse);
    });
  });

  group('B5-7 exit stamp persistence', () {
    test('a stored stamp loads back; saves carry the key', () async {
      final tmp = await Directory.systemTemp.createTemp('ember2116b5');
      addTearDown(() => tmp.delete(recursive: true));
      // The options file lives in the PARENT of the core
      // data dir (AetherController._optionsFile).
      final coreDir = await Directory('${tmp.path}/core').create();
      _mockAndroidChannel({
        'dataDir': (_) => coreDir.path,
        'aetherState': (_) => {'running': false},
        'xrayState': (_) => {'running': false},
      });
      final storeFile = File('${tmp.path}/aether_cfwarp_options.json');
      await storeFile.writeAsString(
        jsonEncode({
          'schemaVersion': 1,
          'protocol': 'wg',
          'scan': 'turbo',
          'exitUnverified': true,
        }),
      );
      final c = AetherController('cfwarp');
      addTearDown(c.dispose);
      await c.load();
      expect(c.exitUnverified, isTrue);
      await c.setOptions(c.options.copyWith(scan: 'balanced'));
      final doc =
          jsonDecode(await storeFile.readAsString()) as Map<String, dynamic>;
      expect(doc['exitUnverified'], isTrue);
      expect(doc['scan'], 'balanced');
    });
  });

  group('B5 Kotlin pins', () {
    test('B5-1: bringUp proves data before the trace verdict', () {
      // PIN UPDATED (2172, re-pointed): the ladder is
      // WarpJniSlot.connectMasque — bringUp runs the
      // through-tunnel judge (data first) before the
      // trace verdict is consulted, the full dataProbe
      // follows it, OFF stays fatal for the rung, and the
      // verdict map reports exitUnverified to the caller.
      final src = _kotlin();
      final ladder = src.substring(
        src.indexOf('fun connectMasque('),
        src.indexOf('private fun carrierLabel'),
      );
      final bringAt = ladder.indexOf('bringUp(');
      // PIN UPDATED (2172 fix3, R3-1): the proof calls now
      // take the ladder's remaining aggregate budget —
      // indexOf on the call names (the ordering property
      // pinned here is unchanged).
      final traceAt = ladder.indexOf('warpProofOutcome(');
      final dataAt = ladder.indexOf('dataProbe(');
      expect(bringAt, greaterThan(0));
      expect(traceAt, greaterThan(bringAt));
      expect(dataAt, greaterThan(traceAt));
      // The judge inside bringUp is the data-first proof.
      final bringUp = src.substring(
        src.indexOf('private fun bringUp('),
        src.indexOf('private fun finishBringUp'),
      );
      // PIN UPDATED (2172 fix3, R3-2): the judge now takes
      // the aggregate deadline (judge(bringUpDeadlineMs)).
      expect(bringUp, contains('val verdict = judge(bringUpDeadlineMs)'));
      // The three honest outcomes exist and OFF stays fatal.
      expect(src, contains('WarpProof.OFF'));
      expect(ladder, contains('proof == WarpProof.OFF'));
      expect(ladder, contains('the exit was not a WARP exit (warp=off)'));
      // The verdict reaches the platform caller.
      expect(
        ladder,
        contains('"exitUnverified" to (proof == WarpProof.SILENT)'),
      );
      // And the Dart-side trace gate keeps its fatal line.
      final dart = File('lib/aether/aether_controller.dart')
          .readAsStringSync();
      expect(dart, contains('the tunnel answered, but not through WARP (warp=off)'));
    });

    test('B5-8 (2163 shape): the override is a disciplined '
        'decision, reported to Dart — never a clock-only '
        'stamp of trust', () {
      // PIN UPDATED (2172, mechanism retired by design,
      // property re-pinned): the AetherProofDecision
      // override is gone — WarpJniSlot.dataProbe NEVER
      // mints an override pass (both via* flags are
      // hard-false in its maps, stated in its own doc
      // comment), because validation now happens inside
      // the connect itself (proxy-ready gate + judge)
      // before Connected is ever declared. The freshness
      // stamp that remains (engineValidationFresh) is set
      // only in finishBringUp, after that validation —
      // never by the clock alone. The Dart side still
      // consumes the flag contract.
      final src = _kotlin();
      final probe = src.substring(
        src.indexOf('fun dataProbe()'),
        src.indexOf('private fun probeRequest('),
      );
      expect(probe, contains('"viaEngineValidation" to false'));
      expect(probe, contains('"viaCounterCorroboration" to false'));
      expect(src, isNot(contains('AetherProofDecision')));
      expect(src, contains('fun engineValidationFresh(): Boolean'));
      final finish = src.substring(
        src.indexOf('private fun finishBringUp'),
        // PIN UPDATED (2172 fix3, R3-2): judge's signature
        // now carries the deadline parameter.
        src.indexOf('private fun judge('),
      );
      expect(finish, contains('validatedAtMs = SystemClock.elapsedRealtime()'));
      // The Dart controller consumes the flag.
      final dart = File('lib/aether/aether_controller.dart')
          .readAsStringSync();
      expect(dart, contains("verdict['viaEngineValidation'] == true"));
      expect(dart, contains('dataProofViaOverride'));
    });

    test('B5-9: the probe budget scales with the measured RTT', () {
      // G-1 (2172) CONVICTED REGRESSION — left failing on
      // purpose: probeIoTimeoutMs/lastRttMs exist nowhere
      // in the 2172 tree; WarpJniCore uses the fixed
      // PROBE_IO_TIMEOUT_MS. See
      // build2172-pin-adjudication.md. Do not re-point
      // this pin until the RTT scaling is restored.
      final src = _kotlin();
      expect(src, contains('fun probeIoTimeoutMs()'));
      expect(src, contains('ioTimeoutMs = probeIoTimeoutMs()'));
      expect(src, contains('lastRttMs'));
    });

    test('B5-3: identity validity demands the complete pair', () {
      // PIN UPDATED (2172, re-pointed + pair check
      // retired): identity is the core's own warp.toml,
      // opened by the native identity_open — there is no
      // Kotlin-side PEM pair to validate (the retired
      // driver's identityValid/END CERTIFICATE/key_pem
      // check ceased with the file format). What the pin
      // protected still holds in the new shape: a refused
      // identity surfaces BY NAME — openIdentityLocked
      // matches the core's connect-ip refusal contract
      // and sets the flag the state map reports.
      final src = _kotlin();
      final open = src.substring(
        src.indexOf('private fun openIdentityLocked('),
        src.indexOf('// ── settings'),
      );
      expect(open, contains('WarpJniCore.CONNECT_IP_REFUSED'));
      expect(open, contains('identityRefused = true'));
      expect(src, contains('"identityRefused" to identityRefused'));
      expect(src, contains('val CONNECT_IP_REFUSED = Regex('));
    });

    test('B5-1 Dart: the ladder verdict stamps the session', () {
      final src = File('lib/aether/aether_controller.dart').readAsStringSync();
      expect(src, contains("exitUnverified = verdict['exitUnverified'] == true"));
      expect(src, contains('_saveStamp()'));
    });
  });
}
