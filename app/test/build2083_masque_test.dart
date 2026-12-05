/// Build 2083 gates — the MASQUE carrier ladder.
///
/// The owner's build-2079 log (2026-11-15) is the defect:
/// MASQUE started pinned to HTTP/3 (the shipped default),
/// the core's prober scanned 2079 candidates for 45 s, found
/// no gateway, and rescanned the identical H3 scan forever
/// — the core does NOT fall back to HTTP/2 by itself during
/// the gateway hunt, and Ember's 2074 "auto" only ever picked
/// ONE carrier before the connect. In ralysnd (byte-identical
/// core) MASQUE connects on the same phone because the app
/// walks the carrier ladder in one connect.
///
/// This build ports that ladder (masque-scan-diagnosis-
/// 2026-11-15.md is the full record):
///  - MasqueRung (native): H3 → H2 → H2+fragment →
///    H2+semi-python+fragment → H2+semi-python+tlshello,
///    remembered-first; AetherSlot.connectMasque walks it,
///    each rung a real engine run proven by the warp trace
///    and the 2080 data proof before any TUN; a rung fails
///    after ONE full scan cycle (scanCycleFailed) and the
///    walk advances; the winner is remembered per network.
///  - 'auto' is the default transport; a stored unmarked
///    'h3' (the old default, indistinguishable from an
///    explicit pick) migrates to 'auto'; an unmarked 'h2'
///    is marked explicit and honored (migrateMasqueTransport).
///  - AETHER_IP resolves per network (AetherFamily, the
///    CfFamily port); AETHER_MASQUE_H2_FRAGMENT is always
///    written; the Dart connect is bounded by
///    masqueAutoConnectTimeout, the native walk by
///    ladderTotalMs — the same arithmetic.
///
/// These pins prove the wiring and the pure logic. What only
/// the owner's phone can prove — a rung actually carrying
/// MASQUE on his filtered line — is NOT claimed here.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/aether/aether_platform.dart';

String ktSrc(String rel) =>
    File('android/app/src/main/kotlin/com/ralysnd/ember/$rel')
        .readAsStringSync();

String dartSrc(String rel) => File('lib/$rel').readAsStringSync();

void main() {
  group('build 2083 — the ladder order (native source pins)', () {
    test('MasqueRung lists the five rungs in ralysnd order', () {
      // PIN UPDATED (2172, ladder re-pointed; two rungs
      // RETIRED by design): the MasqueRung enum is gone
      // with AetherCore.kt. The Freeport core's ladder —
      // WarpJniSlot.connectMasque in WarpJniCore.kt —
      // walks three carriers in order: h3, h2, wg. The
      // h2frag rung survives as a settings shape (the
      // H2 carrier with fragmentEnabled, written as
      // WARP_MASQUE_H2_FRAGMENT); the semipy and tlshello
      // rungs RETIRE — the core owns its ClientHello and
      // there is no Xray exit in the JNI shape.
      final kt = ktSrc('WarpJniCore.kt');
      final ladder = kt.substring(
        kt.indexOf('fun connectMasque('),
        kt.indexOf('private fun carrierLabel'),
      );
      final keys = [
        '"h3" to base.copy(isTcp = false)',
        '"h2" to base.copy(isTcp = true)',
        '"wg" to base.copy(',
      ];
      var last = -1;
      for (final k in keys) {
        final i = ladder.indexOf(k);
        expect(i, greaterThan(last), reason: '$k in ladder order');
        last = i;
      }
      final payloads = ktSrc('WarpPayloads.kt');
      expect(
        payloads,
        contains(
          'put("WARP_MASQUE_H2_FRAGMENT", if (settings.isTcp && settings.fragmentEnabled) "1" else "0")',
        ),
        reason: 'the fragment shape rides the H2 rung as env',
      );
      expect(kt, isNot(contains('AetherTls')));
      expect(kt, isNot(contains('tlsHelloExit')));
    });

    test('the ladder puts the remembered rung first, then the rest', () {
      // PIN UPDATED (2172, RETIRED by design — plan
      // \u00a71.4.3): the native remembered-rung-first walk is
      // gone. The Freeport adoption removes the shortcut:
      // every connect rescans fresh (the core's lastconn
      // cache is deleted in clearGatewayCache and
      // WARP_QUICK_RECONNECT is pinned "0"), the Dart
      // per-network learning winner only ORDERS the
      // attempt's parameters, and the native ladder walks
      // its fixed carrier order. The retirement is pinned
      // here so the old shape cannot creep back.
      final kt = ktSrc('WarpJniCore.kt');
      final ladder = kt.substring(
        kt.indexOf('fun connectMasque('),
        kt.indexOf('private fun carrierLabel'),
      );
      expect(ladder, isNot(contains('remembered')));
      expect(kt, contains('fun clearGatewayCache(context: Context)'));
      final payloads = ktSrc('WarpPayloads.kt');
      expect(payloads, contains('put("WARP_QUICK_RECONNECT", "0")'));
      final dart = dartSrc('aether/aether_controller.dart');
      expect(dart, contains('the remembered winner no'));
      expect(dart, contains('longer PINS the attempt'));
      expect(dart, contains('fresh scan'));
    });

    test('a rung is proven by the trace and the data proof before any TUN', () {
      // PIN UPDATED (2172, re-pointed): the proving moved
      // to WarpJniSlot.connectMasque — bringUp (with its
      // through-tunnel judge) runs first, then the
      // tri-state warpProofOutcome(), then the full
      // dataProbe(); every failure path tears the rung
      // down before the next is tried, and no TUN exists
      // until the Dart side raises it after the verdict.
      final kt = ktSrc('WarpJniCore.kt');
      final ladder = kt.substring(
        kt.indexOf('fun connectMasque('),
        kt.indexOf('private fun carrierLabel'),
      );
      // PIN UPDATED (2172, F-1): the ladder's bringUp call
      // now also threads the recorded-winner ordering input
      // (L-3), so the call spans lines; the judged bring-up
      // shape it pins is unchanged.
      expect(ladder, contains('bringUp('));
      expect(ladder, contains('judgeFirst = true'));
      // PIN UPDATED (2172 fix3, R3-1): the proof calls now
      // take the ladder's remaining aggregate budget
      // (warpProofOutcome(ladderRemainingMs()) /
      // dataProbe(ladderRemainingMs())); the ordering
      // property pinned here is unchanged.
      expect(ladder, contains('warpProofOutcome(ladderRemainingMs())'));
      expect(ladder, contains('dataProbe(ladderRemainingMs())'));
      expect(
        ladder.indexOf('bringUp('),
        lessThan(ladder.indexOf('warpProofOutcome(')),
        reason: 'the judged bring-up runs before the trace verdict',
      );
      expect(
        ladder.indexOf('warpProofOutcome('),
        lessThan(ladder.indexOf('dataProbe(')),
        reason: 'the full data proof closes the rung verdict',
      );
      // Every failure path stops the engine.
      // PIN UPDATED (2172, F-1): teardownLocked was renamed
      // teardown() (M-2 — the old name claimed a lock it
      // never took); the failure-path discipline is the same.
      expect('teardown()'.allMatches(ladder).length,
          greaterThanOrEqualTo(3));
    });

    test('a rung fails after ONE full scan cycle — the latch', () {
      // PIN UPDATED (2172, re-pointed; log-line latch
      // retired): scanCycleFailed survives in WarpJniCore
      // — reset at every bringUp, latched when the core's
      // scan returns its error (one full scan cycle), and
      // reported in the state map. The AetherStageParser
      // log-line latch ceased with the subprocess engine:
      // the JNI scan is a synchronous call whose Err IS
      // the cycle-failure signal.
      final kt = ktSrc('WarpJniCore.kt');
      expect(kt, contains('var scanCycleFailed: Boolean = false'));
      final bringUp = kt.substring(
        kt.indexOf('private fun bringUp('),
        kt.indexOf('private fun finishBringUp'),
      );
      expect(bringUp, contains('scanCycleFailed = false'));
      expect(bringUp, contains('scanCycleFailed = true'));
      expect(kt, contains('"scanCycleFailed" to scanCycleFailed'));
      expect(kt, isNot(contains('AetherStageParser')));
    });

    test('a user stop aborts the walk; internal stops do not', () {
      // PIN UPDATED (2172, RETIRED by design): the
      // ladderAbort flag is gone — the JNI step calls are
      // synchronous, so there are no in-walk waits left to
      // poll. A user stop lands at the call boundary: the
      // Dart connect's generation check right after the
      // ladder call tears the attempt down instead of
      // honouring its verdict (and the walk itself is
      // bounded to three carriers). Pinned in the new
      // shape so the boundary is the locked contract.
      final kt = ktSrc('WarpJniCore.kt');
      expect(kt, isNot(contains('ladderAbort')));
      final dart = dartSrc('aether/aether_controller.dart');
      final after = dart.substring(
        dart.indexOf('final verdict = await AetherPlatform.connectMasque('),
        dart.indexOf("if (verdict == null || verdict['ok'] != true)"),
      );
      expect(after, contains('if (gen != _connectGen)'));
      expect(after, contains('await _teardownIfOwned(busyToken);'));
    });
  });

  group('build 2083 — env writing (native source pins)', () {
    test('AETHER_MASQUE_H2_FRAGMENT is always written for masque/gool', () {
      // PIN UPDATED (2172, re-pointed): the env contract
      // now lives in WarpPayloads.environment — the H2
      // fragment switch is written BOTH ways on every run
      // (WARP_MASQUE_H2_FRAGMENT "1"/"0"), never left to
      // an unset default, exactly the old rule's intent.
      final kt = ktSrc('WarpPayloads.kt');
      expect(
        kt.contains(
          'put("WARP_MASQUE_H2_FRAGMENT", if (settings.isTcp && settings.fragmentEnabled) "1" else "0")',
        ),
        isTrue,
        reason: 'never an unset default on an H2 rung',
      );
    });

    test('AETHER_IP resolves per network via AetherFamily', () {
      // PIN UPDATED (2172, re-pointed; per-network
      // resolution RETIRED by design): AetherFamily is
      // gone — the JNI core takes the user's family pick
      // as its wire string via WarpPayloads.ipWire
      // (v6 -> "6", both -> "dual", else "4") and does its
      // own per-network scan; there is no app-side
      // measured route verdict (hasIpv6RouteCached /
      // 2606:4700:4700::1111 probe) left to pin.
      final kt = ktSrc('WarpPayloads.kt');
      expect(kt, contains('fun ipWire(emberIp: String): String'));
      expect(kt, contains('"v6" -> "6"'));
      expect(kt, contains('"both" -> "dual"'));
      expect(kt, contains('else -> "4"'));
      expect(kt, contains('put("WARP_IP", settings.ipVersion)'));
      expect(kt, isNot(contains('AetherFamily')));
    });

    test('the tlshello rung starts the Xray exit and never falls back', () {
      // PIN UPDATED (2172, RETIRED by design): the
      // tlshello rung and its throwaway Xray exit ceased
      // with the subprocess engine — the Freeport core
      // owns its ClientHello (ECH fetch is a settings
      // field, WarpRunSettings.fetchEch) and no
      // AetherXrayExit / AETHER_UPSTREAM exists in the
      // JNI shape. The retirement is pinned so the exit
      // cannot creep back.
      final jni = ktSrc('WarpJniCore.kt');
      expect(jni, isNot(contains('AetherXrayExit')));
      expect(jni, isNot(contains('tlsHelloExit')));
      final payloads = ktSrc('WarpPayloads.kt');
      expect(payloads, isNot(contains('AETHER_UPSTREAM')));
      expect(payloads, contains('val fetchEch: Boolean'));
    });

    test('the budgets are ralysnd\'s table, and the walk is bounded', () {
      // PIN UPDATED (2172, re-pointed): the native
      // ladderTotalMs table is gone with AetherCore; the
      // same budget arithmetic survives on the Dart side
      // (aether_platform.dart) as the platform-call
      // backstop — turbo 45 s / balanced 120 s /
      // thorough 300 s per scan, 45 s rung headroom,
      // 135 s proof allowance.
      final dart = dartSrc('aether/aether_platform.dart');
      expect(dart, contains("'turbo' => 45000"));
      expect(dart, contains("'balanced' => 120000"));
      expect(dart, contains("'thorough' => 300000"));
      expect(dart, contains('const int masqueRungHeadroomMs = 45000'));
      expect(dart, contains('const int masqueProofAllowanceMs = 135000'));
      expect(dart, contains('Duration masqueAutoConnectTimeout(String scan)'));
    });


    test('the channel exposes the ladder with auto as the fallback', () {
      final ma = ktSrc('MainActivity.kt');
      expect(ma.contains('"aetherConnectMasque"'), isTrue);
      expect(ma.contains('slot.connectMasque(this, options)'), isTrue);
      expect(
        ma.contains('call.argument<String>("transport") ?: "auto"'),
        isTrue,
        reason: 'a missing transport argument means auto, not h3',
      );
    });
  });

  group('build 2083 — Dart defaults and the migration', () {
    test('auto is the AetherOptions default, in code and in JSON', () {
      expect(const AetherOptions().transport, 'auto');
      expect(AetherOptions.fromJson(const {}).transport, 'auto');
      expect(const AetherOptions().transportExplicit, isFalse);
    });

    test('an unmarked stored h3 lands on auto (it was the old default)', () {
      final stored = AetherOptions.fromJson(const {'transport': 'h3'});
      final migrated = migrateMasqueTransport(stored);
      expect(migrated.transport, 'auto');
      expect(migrated.transportExplicit, isFalse,
          reason: 'auto is a default, not a pick — nothing is marked');
    });

    test('an unmarked stored h2 is an explicit pick and is honored', () {
      final stored = AetherOptions.fromJson(const {'transport': 'h2'});
      final migrated = migrateMasqueTransport(stored);
      expect(migrated.transport, 'h2');
      expect(migrated.transportExplicit, isTrue,
          reason: 'h2 was never a default — it can only be a pick');
    });

    test('a marked pick stands exactly as stored', () {
      for (final t in ['h3', 'h2', 'auto']) {
        final stored = AetherOptions.fromJson({
          'transport': t,
          'transportExplicit': true,
        });
        expect(identical(migrateMasqueTransport(stored), stored), isTrue,
            reason: 'marked $t is untouched');
      }
    });

    test('auto and fresh installs migrate to themselves', () {
      final stored = AetherOptions.fromJson(const {'transport': 'auto'});
      expect(identical(migrateMasqueTransport(stored), stored), isTrue);
      expect(
        identical(migrateMasqueTransport(const AetherOptions()),
            const AetherOptions()),
        isTrue,
      );
    });

    test('the marker round-trips through JSON and copyWith', () {
      final o = const AetherOptions().copyWith(
        transport: 'h3',
        transportExplicit: true,
      );
      final back = AetherOptions.fromJson(o.toJson());
      expect(back.transport, 'h3');
      expect(back.transportExplicit, isTrue);
    });

    test('the page marks a transport pick explicit', () {
      final page = dartSrc('ui/ember/aether_pages.dart');
      // PIN UPDATED by build 2145: the same copyWith call,
      // re-wrapped multi-line by the WARP page's
      // recomposition format pass.
      expect(
        page.contains(
          'o.copyWith(\n'
          '                                  transport: v,\n'
          '                                  transportExplicit: true,\n'
          '                                )',
        ),
        isTrue,
      );
    });

    test('the controller applies the migration at load', () {
      final c = dartSrc('aether/aether_controller.dart');
      expect(c.contains('migrateMasqueTransport(options)'), isTrue);
      expect(c.contains('AetherPlatform.connectMasque('), isTrue);
      // Build 2159 (B2) re-point: the ladder now runs on the
      // per-attempt options copy (the learning-ordered
      // attempt); with learning off the copy IS the stored
      // options, so the migration + ladder semantics are the
      // ones this pin has always guarded.
      expect(
          c.contains('masqueAutoConnectTimeout(attemptOptions.scan)'), isTrue);
      expect(c.contains("attemptOptions.transport == 'auto'"), isTrue,
          reason: 'only the auto route takes the ladder');
    });
  });

  group('build 2083 — the connect bound', () {
    test('the scan deadline table mirrors the native one', () {
      expect(masqueScanDeadlineMs('turbo'), 45000);
      expect(masqueScanDeadlineMs('balanced'), 120000);
      expect(masqueScanDeadlineMs('thorough'), 300000);
      expect(masqueScanDeadlineMs('stealth'), 180000);
      expect(masqueScanDeadlineMs('ironclad'), 180000);
      expect(masqueScanDeadlineMs('unknown'), 180000);
    });

    test('the Dart backstop covers the whole ladder, plus slack', () {
      // 5 rungs × (45 s scan + 45 s headroom + 135 s proofs)
      // + 60 s of channel slack, for the default turbo scan.
      expect(
        masqueAutoConnectTimeout('turbo'),
        const Duration(milliseconds: 5 * (45000 + 45000 + 135000) + 60000),
      );
      expect(masqueLadderRungCount, 5);
      expect(masqueRungHeadroomMs, 45000);
      expect(masqueProofAllowanceMs, 135000);
    });
  });
}
