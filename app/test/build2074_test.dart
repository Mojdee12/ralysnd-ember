// Build 2074 — the MASQUE rungs 5–6 port (full-review
// §9 item 7 / §4 row 16 / §1.6; progress-file scope note from
// build 2052).
//
// Ember's Aether stack shipped rungs 1–4 only (ECH ×3 + plain).
// This build ports ralysnd's two missing registration rungs
// into AetherCore.kt, from the on-disk ralysnd 1.2.45 source
// (~/workspace/new-panel/handover/Ralysnd-Handover/):
//   - rung 5 "semipy": the semi-python ClientHello (AetherTls
//     env table) with the fragment;
//   - rung 6 "tlshello": the same ClientHello dialled out
//     through a local Xray exit (AetherXrayExit) whose freedom
//     outbound cuts the hello into TLS records with the
//     tlshello-0-len finalmask.
// Plus the supporting pieces the review names: the rung winner
// remembered PER NETWORK (AetherRegisterMemory, hashed key,
// never an SSID) and MasqueCarrier h3/h2 learning for the
// "auto" transport (new chip on the MASQUE page).
//
// The bundled libaether.so IS Aether 2.4.0 (verified in its
// strings: "aether 2.4.0" plus every AETHER_TLS_* /
// AETHER_UPSTREAM / AETHER_MASQUE_H2_FRAGMENT name the port
// uses), so the env vars are live. The exit config's exact
// bytes were accepted by the host core binary under
// `run -test` ("Configuration OK.") and the exit's SOCKS port
// answered a real greeting in the gate run — see BUILD-LOG-2.
//
// These pins prove the wiring. What only the owner's phone can
// prove — a semipy/tlshello identity actually registering on
// a filtered network, and an auto session learning h2 — is
// NOT claimed here.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String ktSrc(String rel) =>
    File('android/app/src/main/kotlin/com/ralysnd/ember/$rel')
        .readAsStringSync();

String dartSrc(String rel) => File('lib/$rel').readAsStringSync();

int occurrences(String haystack, String needle) =>
    haystack.split(needle).length - 1;

void main() {
  // ── Build 2172 (G-1 adjudication): the five native
  // groups below pinned the retired subprocess engine's
  // identity-registration machinery in AetherCore.kt —
  // the AetherTls semi-python env table, the six-rung
  // registration ladder and its budgets, the per-network
  // rung/carrier memories, and the tlshello Xray exit.
  // In the JNI shape registration is ONE native call
  // inside the Freeport core (WarpNativeCore.openIdentity
  // -> nativeIdentityOpen); the core owns its ClientHello
  // (ECH is a payload field), there is no app-side rung
  // ladder, no AETHER_* env is written, and the
  // per-network memory lives on the Dart side
  // (WarpLearning). Each group is RETIRED with the
  // replacement truth pinned, so the old mechanisms
  // cannot creep back silently.
  group('AetherTls: the semi-python env table', () {
    test('SEMI_PYTHON carries the full ralysnd env table', () {
      // RETIRED (2172): no AETHER_TLS_* env is written
      // anywhere in the new stack; the environment map is
      // WarpPayloads' WARP_* family and the ClientHello
      // shaping is the core's own.
      final payloads = ktSrc('WarpPayloads.kt');
      expect(payloads, isNot(contains('AETHER_TLS')));
      expect(payloads, isNot(contains('AetherTls')));
      final env = payloads.substring(
        payloads.indexOf('fun environment('),
        payloads.indexOf('fun coreArguments('),
      );
      expect(env, contains('put("WARP_PROTOCOL", settings.transport)'));
    });

    test('CHROME sets nothing and byKey falls back to it', () {
      // RETIRED (2172): there is no TLS-variant table or
      // byKey fallback to pin — the one ClientHello
      // switch the app still owns is the ECH fetch flag
      // on the run settings.
      final payloads = ktSrc('WarpPayloads.kt');
      expect(payloads, contains('val fetchEch: Boolean'));
      expect(payloads, isNot(contains('byKey')));
    });
  });

  group('rung ladder: six rungs, same budgets', () {
    test('the ladder is ech-udp, ech-doh, ech-tcp, plain, semipy, tlshello', () {
      // RETIRED (2172): the registration ladder ceased —
      // identity_open is a single native step.
      final native = ktSrc('WarpNativeCore.kt');
      // PIN UPDATED (2172, F-1 / B-2): openIdentity gained
      // the onJobStarted callback — the slot tracks the
      // in-flight identity job so stop() can cancel it; the
      // single-native-step shape this pin protects is
      // unchanged.
      expect(native, contains('fun openIdentity('));
      expect(native, contains('onJobStarted: (Long) -> Unit'));
      expect(native, contains('nativeIdentityOpen(WarpPayloads.open(path, transport))'));
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, isNot(contains('Rung(')));
      expect(jni, isNot(contains('ech-udp')));
    });

    test('35 s per rung and 180 s total are unchanged', () {
      // RETIRED (2172): no app-side rung budgets exist;
      // the step API's own bounds in WarpJniCore are the
      // startup budgets that replaced them.
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, contains('private const val TUNNEL_STARTUP_MS = 45_000L'));
      expect(jni, contains('private const val MANAGED_STARTUP_MS = 90_000L'));
      expect(jni, isNot(contains('35_000')));
      expect(jni, isNot(contains('RUNG')));
    });

    test('the remembered rung still runs first, unknown keys cannot crash', () {
      // RETIRED (2172): no rung is remembered natively
      // (fresh scan every connect — see the 2083 pin);
      // the Dart learning winner only orders attempt
      // parameters and an unknown network simply has no
      // record (WarpLearning.recordFor returns null).
      final learning = dartSrc('warp/warp_learning.dart');
      expect(learning, contains('WarpNetworkRecord? recordFor(String networkKey)'));
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, isNot(contains('remembered')));
    });
  });

  group('per-network rung memory', () {
    test('RegisterMemory is per network + slot, hashed, never an SSID', () {
      // RETIRED (2172): AetherRegisterMemory /
      // AetherNetworkKey are gone with AetherCore.kt.
      // The per-network memory that replaced them is
      // Dart-side WarpLearning: one record per network
      // key, winners per attempt-parameter set. Its
      // network key comes from lib/net/network_info.dart
      // (documented there and in warp_learning.dart —
      // coarse transport/operator identity, no BSSID).
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, isNot(contains('AetherRegisterMemory')));
      expect(jni, isNot(contains('AetherNetworkKey')));
      final learning = dartSrc('warp/warp_learning.dart');
      expect(learning, contains('class WarpNetworkRecord'));
      expect(learning, contains('final String networkKey;'));
      expect(learning, contains('There is NO BSSID anywhere in-tree'));
    });

    test('ensureIdentity reads the legacy per-slot pref as a fallback', () {
      // RETIRED (2172): there is no rung pref to fall
      // back to — WarpJniSlot.ensureIdentity opens the
      // core identity directly and reports the outcome.
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, contains('fun ensureIdentity(context: Context, protocol: String): String'));
      expect(jni, isNot(contains('AetherRegisterMemory.get')));
      expect(jni, isNot(contains('rung-')));
    });
  });

  group('AetherXrayExit: the tlshello rung', () {
    test('the exit config is ralysnd\'s shape, byte for byte', () {
      // RETIRED (2172): the tlshello Xray exit ceased —
      // no libxray subprocess is spawned for a ClientHello
      // shape in the JNI stack.
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, isNot(contains('AetherXrayExit')));
      expect(jni, isNot(contains('tlshello')));
    });

    test('upstream() names the exit the way Aether expects', () {
      // RETIRED (2172): no AETHER_UPSTREAM is written —
      // the env family is WarpPayloads' WARP_* map.
      final payloads = ktSrc('WarpPayloads.kt');
      expect(payloads, isNot(contains('AETHER_UPSTREAM')));
      expect(payloads, isNot(contains('socks5://127.0.0.1')));
    });

    test('the exit is a throwaway libxray subprocess, killed with the shared kill', () {
      // RETIRED (2172): no exit process exists to kill;
      // the driver's only spawned work is the core's own
      // jobs, cancelled through WarpNativeCore.stopTunnel.
      final native = ktSrc('WarpNativeCore.kt');
      expect(native, contains('fun stopTunnel(job: Long)'));
      expect(native, contains('nativeJobCancel(job)'));
    });

    test('the tlshello rung never falls back to a direct dial', () {
      // RETIRED (2172): no tlshello rung exists; the
      // MASQUE ladder's rungs each fail honestly to the
      // next carrier (pinned in build2083_masque_test).
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, isNot(contains('AetherXrayExit.start')));
      expect(jni, contains('fun connectMasque('));
    });
  });

  group('MasqueCarrier: per-network rung memory', () {
    test('the carrier memory is per network and stores ladder rungs', () {
      // RETIRED (2172): MasqueCarrier is gone; carrier
      // choice per attempt is the Dart learning winner
      // (WarpAttemptParams carries the carrier) applied
      // to the attempt's parameters, never a native
      // stored rung.
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, isNot(contains('MasqueCarrier')));
      final learning = dartSrc('warp/warp_learning.dart');
      expect(learning, contains('transport'));
      expect(learning, contains('the MASQUE carrier'));
    });

    test('auto resolves at start; the ladder owns learning and forgetting', () {
      // RETIRED (2172): 'auto' resolution IS the native
      // ladder itself (connectMasque walks h3 -> h2 ->
      // wg); there is no remembered-rung startOn shortcut.
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, isNot(contains('startOn')));
      expect(jni, isNot(contains('autoStartedCarrier')));
      expect(jni, contains('"h3" to base.copy(isTcp = false)'));
    });
  });


  group('Dart: the Auto transport chip', () {
    test('the MASQUE page offers Auto alongside HTTP/3 and HTTP/2', () {
      final page = dartSrc('ui/ember/aether_pages.dart');
      expect(page.contains("values: const ['h3', 'h2', 'auto']"), isTrue,
          reason: 'auto joins the existing chip row — no new page, no new control family',
      );
      // PIN UPDATED by build 2167 (WS4): the chip label and
      // the caption are localized — ARB keys emberLabelAuto
      // ('Auto') and emberAetherPagesRemembersTheCarrierThat
      // (en text preserved in app_en.arb: 'Remembers the
      // carrier that worked on this network — …').
      expect(page.contains("'auto' => AppLocalizations.of(context).emberLabelAuto"), isTrue);
      expect(
        page.contains('emberAetherPagesRemembersTheCarrierThat'),
        isTrue,
        reason: 'the auto choice explains itself in the page\'s own caption style',
      );
    });

    test('AetherOptions documents auto; auto is the default (build 2083)', () {
      final platform = dartSrc('aether/aether_platform.dart');
      expect(platform.contains("/// h3 | h2 | auto — the MASQUE carrier transport"), isTrue);
      // Build 2083 supersedes the 2074 pin below it in history:
      // the default is 'auto' (the carrier ladder), and a
      // stored unmarked 'h3' migrates to it
      // (migrateMasqueTransport) — an explicit pick is marked
      // and honored instead.
      expect(platform.contains("this.transport = 'auto'"), isTrue,
          reason: 'build 2083: the ladder is the default route to MASQUE',
      );
      expect(platform.contains("this.transport = 'h3'"), isFalse,
          reason: 'build 2083: h3 is a rung of the ladder, not the default',
      );
    });
  });

  group('header: the non-port is gone', () {
    test('AetherCore.kt no longer states rungs 5–6 are unported', () {
      // PIN UPDATED (2172, RETIRED): the question is
      // moot — AetherCore.kt itself is deleted; the warp
      // stack's port record lives in WarpJniCore /
      // WarpNativeCore / WarpPayloads.
      expect(
        File('android/app/src/main/kotlin/com/ralysnd/ember/AetherCore.kt')
            .existsSync(),
        isFalse,
      );
      expect(
        File('android/app/src/main/kotlin/com/ralysnd/ember/WarpJniCore.kt')
            .existsSync(),
        isTrue,
      );
    });
  });
}
