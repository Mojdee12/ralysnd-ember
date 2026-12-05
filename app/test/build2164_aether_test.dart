// Build 2164 — the Dart regression lock for WS-2
// (EmberWarp best-endpoint selection;
// diagnosis-round2-2163 §B.6).
//
// What is locked here, all against the REAL seams:
//  - WgEndpointMemory: winners are written only via
//    recordProof (a genuine data proof), a demoted
//    endpoint never surfaces as winner, a refusal demotes
//    AND clears the winner, the 30-minute cooldown's
//    expiry restores eligibility, and the JSON round-trip
//    is lossless.
//  - migrateWgScanMode: the one-time WG scan migration —
//    an unmarked stored 'turbo' on a wg run lands on
//    'ironclad'; an explicit pick, any other mode, and
//    any other protocol stand.
//  - aetherDataProofBudget: wg runs get the 240 s hunt
//    window, everything else the standing 90 s.
//  - Source pins for the wiring this file cannot drive
//    without a device: the AETHER_SCAN passthrough and
//    the AETHER_PEER pin in the native buildEnv, and both
//    aether-page scan pickers marking their picks
//    explicit.
//
// RED on 2163 semantics: the one-line flips are
// migrateWgScanMode → identity (the first migration row
// fails) and aetherDataProofBudget → always the standing
// budget (the wg row fails); WgEndpointMemory did not
// exist at all.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/aether/aether_controller.dart';
import 'package:firefox_vpn/aether/aether_platform.dart';
import 'package:firefox_vpn/aether/wg_endpoint_memory.dart';

String _read(String path) => File(path).readAsStringSync();

void main() {
  group('WgEndpointMemory', () {
    const key = 'net-a';
    const ep = '188.114.96.1:1701';
    const t0 = 1000000;

    test('no winner before any proof is recorded', () {
      final m = WgEndpointMemory();
      expect(m.winnerFor(key, t0), isNull);
      expect(m.isDemoted(ep, key, t0), isFalse);
    });

    test('recordProof makes the endpoint the winner', () {
      final m = WgEndpointMemory();
      m.recordProof(ep, key, t0);
      expect(m.winnerFor(key, t0), ep);
      // Winners are per-network: another key has none.
      expect(m.winnerFor('net-b', t0), isNull);
    });

    test('a later proof on the same network replaces the winner', () {
      final m = WgEndpointMemory();
      m.recordProof(ep, key, t0);
      m.recordProof('188.114.97.2:908', key, t0 + 1000);
      expect(m.winnerFor(key, t0 + 1000), '188.114.97.2:908');
    });

    test('winner is suppressed while its endpoint is demoted', () {
      // A memory carrying BOTH a winner and a live
      // demotion for the same endpoint (e.g. a store
      // written by two racing slots) never surfaces the
      // demoted endpoint as winner.
      final m = WgEndpointMemory(
        winners: [
          WgEndpointWinner(endpoint: ep, networkKey: key, provenAtMs: t0),
        ],
        demotions: [
          WgEndpointDemotion(
            endpoint: ep,
            networkKey: key,
            untilMs: t0 + 60000,
          ),
        ],
      );
      expect(m.winnerFor(key, t0 + 1000), isNull);
      // Once the demotion lapses the winner surfaces.
      expect(m.winnerFor(key, t0 + 60000), ep);
    });

    test('refusal demotes and clears the winner', () {
      final m = WgEndpointMemory();
      m.recordProof(ep, key, t0);
      m.recordRefusal(ep, key, t0 + 5000);
      expect(m.isDemoted(ep, key, t0 + 5000), isTrue);
      expect(m.winnerFor(key, t0 + 5000), isNull);
      // The demotion is per-network too.
      expect(m.isDemoted(ep, 'net-b', t0 + 5000), isFalse);
    });

    test('cooldown expiry restores eligibility', () {
      final m = WgEndpointMemory();
      m.recordRefusal(ep, key, t0);
      final until = t0 + WgEndpointMemory.demotionCooldownMs;
      expect(WgEndpointMemory.demotionCooldownMs, 30 * 60 * 1000);
      expect(m.isDemoted(ep, key, until - 1), isTrue);
      expect(m.isDemoted(ep, key, until), isFalse);
      // After the cooldown the endpoint can re-prove and
      // win again.
      m.recordProof(ep, key, until);
      expect(m.winnerFor(key, until), ep);
    });

    test('recordProof clears an existing demotion of that endpoint', () {
      final m = WgEndpointMemory();
      m.recordRefusal(ep, key, t0);
      m.recordProof(ep, key, t0 + 1000);
      expect(m.isDemoted(ep, key, t0 + 1000), isFalse);
      expect(m.winnerFor(key, t0 + 1000), ep);
    });

    test('empty endpoints are never recorded', () {
      final m = WgEndpointMemory();
      m.recordProof('', key, t0);
      m.recordRefusal('', key, t0);
      expect(m.winnerFor(key, t0), isNull);
      expect(m.isDemoted('', key, t0), isFalse);
    });

    test('JSON round-trip is lossless', () {
      final m = WgEndpointMemory();
      m.recordProof(ep, key, t0);
      m.recordRefusal('188.114.98.3:894', key, t0 + 2000);
      final back = WgEndpointMemory.fromJson(m.toJson());
      expect(back.winnerFor(key, t0 + 2000), ep);
      expect(back.isDemoted('188.114.98.3:894', key, t0 + 2000), isTrue);
      expect(back.toJson(), m.toJson());
    });
  });

  group('migrateWgScanMode', () {
    test('wg + turbo + unmarked → ironclad (the old shipped default)', () {
      const o = AetherOptions(protocol: 'wg', scan: 'turbo');
      final m = migrateWgScanMode(o);
      expect(m.scan, 'ironclad');
      expect(m.protocol, 'wg');
    });

    test('wg + turbo + explicit pick → turbo stands', () {
      const o = AetherOptions(protocol: 'wg', scan: 'turbo', scanExplicit: true);
      expect(identical(migrateWgScanMode(o), o), isTrue);
    });

    test('wg + balanced → balanced stands', () {
      const o = AetherOptions(protocol: 'wg', scan: 'balanced');
      expect(identical(migrateWgScanMode(o), o), isTrue);
    });

    test('masque + turbo → turbo stands (not a WG-face run)', () {
      const o = AetherOptions(protocol: 'masque', scan: 'turbo');
      expect(identical(migrateWgScanMode(o), o), isTrue);
    });

    test('scanExplicit round-trips through the options JSON', () {
      const o = AetherOptions(
        protocol: 'wg',
        scan: 'turbo',
        scanExplicit: true,
      );
      final back = AetherOptions.fromJson(o.toJson());
      expect(back.scanExplicit, isTrue);
      expect(back.scan, 'turbo');
      // And an unmarked document decodes unmarked.
      final legacy = AetherOptions.fromJson(const {
        'protocol': 'wg',
        'scan': 'turbo',
      });
      expect(legacy.scanExplicit, isFalse);
    });
  });

  group('aetherDataProofBudget', () {
    test('wg runs get the 240 s hunt window', () {
      expect(wgHuntWindowSeconds, 240);
      expect(
        aetherDataProofBudget(wgFace: true),
        const Duration(seconds: 240),
      );
    });

    test('other runs keep the standing 90 s budget', () {
      expect(
        aetherDataProofBudget(wgFace: false),
        const Duration(seconds: 90),
      );
    });
  });

  group('source pins', () {
    // AETHER_SCAN passthrough: the scan mode the Dart
    // migration lands on reaches the core unchanged —
    // buildEnv writes the run options' scan string into
    // the AETHER_SCAN env verbatim.
    test('AETHER_SCAN passthrough in AetherCore buildEnv', () {
      // PIN UPDATED (2172, re-pointed): the env contract
      // now lives in WarpPayloads.environment
      // (WarpPayloads.kt) — the scan mode reaches the core
      // as WARP_SCAN, mapped by WarpPayloads.scanWire
      // (locked by test/build2172_warp_test.dart).
      final kt = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/WarpPayloads.kt',
      );
      expect(kt.contains('put("WARP_SCAN", settings.scanMode)'), isTrue);
      expect(kt.contains('fun scanWire(emberScan: String, protocol: String)'), isTrue);
    });

    // AETHER_PEER env wiring: a pinned peer (where the
    // endpoint memory's winner lands) is handed to the
    // core under both peer env names.
    test('AETHER_PEER env wiring in AetherCore buildEnv', () {
      // PIN UPDATED (2172, re-pointed): the pinned peer is
      // handed to the core as WARP_PEER in
      // WarpPayloads.environment (only when a peer is
      // pinned — an empty variable would outlive the
      // session), and as --peer on the managed path. The
      // second AETHER_WG_PEER name is retired: the
      // transport is a payload field now, not a separate
      // WG env family.
      final kt = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/WarpPayloads.kt',
      );
      expect(
        kt.contains('if (settings.pinnedPeer.isNotBlank()) {\n            put("WARP_PEER", settings.pinnedPeer.trim())\n        }'),
        isTrue,
      );
      expect(kt.contains('add("--peer"); add(settings.pinnedPeer.trim())'), isTrue);
    });

    // All pickers marking scanExplicit: the WARP page's,
    // the MASQUE page's and the generic engine page's scan
    // chip rows mark a user pick explicit, so the migration
    // never overrides a deliberate choice. (Build 2164
    // integration re-point: A2 marked the two slot pickers;
    // the coordinator marked the third, generic-page picker
    // too — same principle, a deliberate pick is explicit
    // wherever it is made — so the count is 3.)
    test('all aether-page scan pickers mark picks explicit', () {
      final pages = _read('lib/ui/ember/aether_pages.dart');
      expect('scanExplicit: true'.allMatches(pages).length, 3);
      expect(
        pages.contains('warp.setOptions('),
        isTrue,
      );
      expect(
        pages.contains('masque.setOptions('),
        isTrue,
      );
    });
  });

  // Build 2164 adversarial-review fix round (B-1): a
  // counter-corroborated pass is NOT first-hand evidence.
  // It must count as an override for the connect's
  // anti-compounding gate and must never write an
  // endpoint-memory winner — exactly the treatment the
  // engine-validation override gets. (RED on the pre-fix
  // tree: neither helper existed and the corroborated
  // verdict compounded like a genuine pass.)
  group('2164 review B-1 — corroboration evidence class', () {
    Map<String, dynamic> verdict({bool ov = false, bool cor = false}) => {
      'ok': true,
      'viaEngineValidation': ov,
      'viaCounterCorroboration': cor,
    };

    test('aetherVerdictViaOverride truth table', () {
      expect(aetherVerdictViaOverride(verdict()), isFalse);
      expect(aetherVerdictViaOverride(verdict(ov: true)), isTrue);
      expect(aetherVerdictViaOverride(verdict(cor: true)), isTrue);
      expect(aetherVerdictViaOverride(verdict(ov: true, cor: true)), isTrue);
    });

    test('wgWinnerRecordable truth table', () {
      expect(wgWinnerRecordable(verdict()), isTrue);
      expect(wgWinnerRecordable(verdict(ov: true)), isFalse);
      expect(wgWinnerRecordable(verdict(cor: true)), isFalse);
      expect(wgWinnerRecordable(verdict(ov: true, cor: true)), isFalse);
    });

    test('the native ladder silent branch rejects corroboration too', () {
      // PIN UPDATED (2172, re-pointed): there is no
      // native corroboration branch left to reject —
      // WarpJniSlot.dataProbe (WarpJniCore.kt) hard-codes
      // viaCounterCorroboration false in every result map
      // (the JNI core's validation is the in-connect
      // proxy-ready gate + judge), so a corroborated pass
      // can never be minted natively; the Dart helpers
      // above keep rejecting it where it could appear.
      final core = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/WarpJniCore.kt',
      );
      expect(
        '"viaCounterCorroboration" to false'.allMatches(core).length,
        2,
      );
      expect(core.contains('"viaCounterCorroboration" to true'), isFalse);
    });

    // Review M-2: every dataProbe result map carries the
    // endpoint captured at probe entry (4 map sites: fail,
    // override pass, corroborated pass, genuine pass).
    test('every dataProbe map carries probedEndpoint', () {
      // PIN UPDATED (2172, re-pointed): WarpJniSlot
      // .dataProbe (WarpJniCore.kt) builds exactly two
      // result maps — the shared fail() map (every failure
      // return) and the genuine-pass map (the override /
      // corroborated passes no longer exist natively) —
      // and both carry the entry endpoint.
      final core = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/WarpJniCore.kt',
      );
      expect('"probedEndpoint" to probedEndpoint'.allMatches(core).length, 2);
    });
  });

  // Build 2164 adversarial-review fix round (M-1): the WG
  // engine-connected wait is ONE scan's bound, not the
  // 5-rung MASQUE ladder total (~31 min for ironclad).
  group('2164 review M-1 — wg engine-connected bound', () {
    test('wgEngineConnectedTimeout is one scan, not the ladder', () {
      expect(
        wgEngineConnectedTimeout('ironclad'),
        const Duration(seconds: 285),
      );
      expect(
        wgEngineConnectedTimeout('turbo'),
        const Duration(seconds: 150),
      );
      expect(
        wgEngineConnectedTimeout('ironclad') <
            masqueAutoConnectTimeout('ironclad'),
        isTrue,
      );
    });
  });
}
