// Build 2167 — the fix-all build (owner's sequence
// 2166 → 2055 → 2167): the Connected proof crosses the
// TUN bridge (WS1, scan finding A-H1), the Mozilla core
// dials stepped IPv4-first (WS2, finding A-H2 — Go side,
// locked by the core's own TestSteppedDial* tests), a
// remembered DPI strategy may shape only the profile /
// server class it was earned on (WS3 — the convicted
// 2026-12-04 leak), the Ember UI is fully Persian when fa
// is selected (WS4), and the owner's name is out of the
// app (WS5).
//
// The behavioural locks live in the workstream files
// (build2167_proof_test.dart, build2167_strategy_scope_
// test.dart, build2167_l10n_audit_test.dart,
// build2167_ws5_namegate_test.dart). This file is the
// build manifest: the version pin and the cross-cutting
// invariants that must survive every later edit.

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _read(String path) => File(path).readAsStringSync();

void main() {
  group('Build 2167 — manifest', () {
    test('pubspec is build 2167', () {
      // PIN UPDATED by build 2169: version pin re-pointed 2168 → 2169.
      // PIN UPDATED by build 2170: version pin re-pointed 2169 → 2170.
      // PIN UPDATED by build 2179: version pin re-pointed 2178 → 2179.
      // PIN UPDATED by build 2180: version pin re-pointed 2179 → 2180.
      // PIN UPDATED by build 2181: version pin re-pointed 2180 → 2181.
      // PIN UPDATED by build 2182: version pin re-pointed 2181 → 2182.
      expect(_read('pubspec.yaml'), contains('version: 2.2.0+2192'));
    });

    test('WS1: the bridge fetch is the only proof verdict', () {
      final controller = _read('lib/xray/xray_controller.dart');
      // The proof constants name the connect path's own
      // exit-identity target, fetched across the bridge.
      expect(
        controller,
        contains(
          "const proofBridgeFetchUrl = "
          "'https://www.cloudflare.com/cdn-cgi/trace';",
        ),
      );
      expect(controller, contains('const proofBridgeFetchMinBytes = 32;'));
      expect(
        controller,
        contains('const proofBridgeFetchTimeoutMs = 12000;'),
      );
      // The pure verdict: null (could not run) never passes.
      expect(
        controller,
        contains('bool bridgeFetchProves(RealPathFetchResult? r)'),
      );
      // awaitXrayCarries contains no SOCKS-only verdict:
      // every return-true in it is the bridge fetch's.
      final start = controller.indexOf('Future<bool> awaitXrayCarries');
      final end = controller.indexOf(
        'Future<MethodRaceCandidate?> _raceMethodCandidates2162',
        start,
      );
      expect(start, isNonNegative);
      expect(end, greaterThan(start));
      final seg = controller.substring(start, end);
      expect(seg, contains('return _bridgeProofPass(checkAlive);'));
      expect(seg, isNot(contains('if (ms >= 0) return true;')));
    });

    test('WS3: wins carry their class and the gates read it', () {
      final lab = _read('lib/xray/dpi_lab.dart');
      expect(lab, contains('String dpiLabClassKey(Profile p)'));
      expect(lab, contains('bool dpiLabWinAppliesTo(DpiLabWin win, Profile p)'));
      expect(lab, contains("'cls': classKey"));
      final controller = _read('lib/xray/xray_controller.dart');
      // Filed at both record sites.
      expect(
        'classKey: dpiLabClassKey(p)'.allMatches(controller).length,
        greaterThanOrEqualTo(2),
      );
      // The dial gate reads the class before it dials.
      expect(controller, contains('dpiLabWinAppliesTo(win, p)'));
    });

    test('WS4: en and fa ARB key sets are identical', () {
      Map<String, dynamic> arb(String path) =>
          jsonDecode(_read(path)) as Map<String, dynamic>;
      final en = arb('lib/l10n/app_en.arb');
      final fa = arb('lib/l10n/app_fa.arb');
      final enKeys = en.keys.where((k) => !k.startsWith('@')).toSet();
      final faKeys = fa.keys.where((k) => !k.startsWith('@')).toSet();
      expect(faKeys, enKeys);
      // The Ember surface is actually in the table (the
      // pre-2167 skeleton held 598 keys; WS4 took it past
      // two thousand).
      expect(enKeys.length, greaterThan(2000));
      // The credit line carries no name in either locale
      // (WS5 rides the same key); its fa value is the same
      // brand mark — 'Ralysnd' is a proper noun, not copy.
      expect(en['emberBuiltBy'], 'Built by Ralysnd');
      expect(fa['emberBuiltBy'], 'Built by Ralysnd');
    });

    test('WS4 regression: no mangled unicode escapes in en values', () {
      // Scan round 1 (repair worker R3's find): WS4's
      // extraction wrote 34 en values with literal 'u2019' /
      // 'u2026' / 'u2014' / 'u22ef' / 'u25b4' / 'u25be'
      // where the original copy carries ’, …, —, ⋯, ▴, ▾
      // ('Renameu2026' was user-visible). The values are
      // fixed; this lock keeps the class out.
      final en = jsonDecode(_read('lib/l10n/app_en.arb')) as Map<String, dynamic>;
      final mangled = RegExp(r'u(?:2019|2026|2014|22ef|25b4|25be)');
      for (final e in en.entries) {
        if (e.key.startsWith('@') || e.value is! String) continue;
        expect(
          mangled.hasMatch(e.value as String),
          isFalse,
          reason: '${e.key} = ${e.value}',
        );
      }
    });

    test('WS5: no name in the app surface', () {
      // The full sweep is build2167_ws5_namegate_test.dart;
      // this is the manifest-level spot check on the three
      // sites the owner named.
      for (final path in [
        'lib/ui/about_page.dart',
        'lib/ui/ember/ember_info.dart',
        'lib/ui/ember/ember_settings.dart',
      ]) {
        final src = _read(path);
        expect(src, isNot(contains('Rayan Vakili')), reason: path);
        expect(src, isNot(contains('Vakili')), reason: path);
        expect(src, contains('emberBuiltBy'), reason: path);
      }
    });
  });
}
