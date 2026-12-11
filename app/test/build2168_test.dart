// Build 2168 — the DPI Lab page fix (owner device verdict
// on 2167, 2026-12-04 20:11–20:15 Tehran: «تیک هم نمیشه
// برداشت» — the strategy ticks can't even be unticked;
// «کلا صفحه dpi بهینه نیست use نمیشه» — the whole page is
// unusable; a Run tests everything with no real selection.
// His order: «اینو فعلا درست کن بده»).
//
//   A. The tick's tap target was the 20 px icon alone
//      (~20×21 px). The toggle zone is now the row's whole
//      leading region at a 48 dp minimum height.
//   B. Select all / Select none above the list (the coarse
//      control beside the per-row ticks).
//   C. "Test only this" per row — a solo run through the
//      same discovery path with a run-scoped exclusion
//      override; the persisted tick selection is never
//      touched by a solo run.
//   D. The page body is a CustomScrollView; the candidate
//      rows are a lazy SliverList.builder — off-screen
//      rows are not built, and a streamed result mid-run
//      no longer rebuilds the whole list.
//
// The behavioural locks live in build2168_lab_page_test.dart
// (real page + real controller, only the platform channel
// mocked). This file is the build manifest: the version pin
// and the cross-cutting source invariants.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _read(String path) => File(path).readAsStringSync();

void main() {
  group('Build 2168 — manifest', () {
    test('pubspec is build 2168', () {
      // PIN UPDATED by build 2169: version pin re-pointed 2168 → 2169.
      // PIN UPDATED by build 2170: version pin re-pointed 2169 → 2170.
      // PIN UPDATED by build 2179: version pin re-pointed 2178 → 2179.
      // PIN UPDATED by build 2180: version pin re-pointed 2179 → 2180.
      // PIN UPDATED by build 2181: version pin re-pointed 2180 → 2181.
      // PIN UPDATED by build 2182: version pin re-pointed 2181 → 2182.
      expect(_read('pubspec.yaml'), contains('version: 2.2.0+2183'));
    });

    test('A: the tick zone is the leading region at 48 dp', () {
      final page = _read('lib/ui/ember/dpi_lab_page.dart');
      expect(
        page,
        contains('constraints: const BoxConstraints(minHeight: 48)'),
      );
      // The toggle still calls the 2120 controller method —
      // the plumbing was sound; only the target was wrong.
      expect(page, contains('setDpiLabCandidateExcluded'));
    });

    test('B: select all / none are wired page → controller', () {
      final page = _read('lib/ui/ember/dpi_lab_page.dart');
      final controller = _read('lib/xray/xray_controller.dart');
      expect(page, contains('emberDpiLabPageSelectAll'));
      expect(page, contains('emberDpiLabPageSelectNone'));
      expect(controller, contains('selectAllDpiLabCandidates'));
      expect(controller, contains('selectNoDpiLabCandidates'));
    });

    test('C: the solo override is run-scoped, never persisted', () {
      final page = _read('lib/ui/ember/dpi_lab_page.dart');
      final controller = _read('lib/xray/xray_controller.dart');
      expect(page, contains('emberDpiLabPageTestOnlyThis'));
      expect(page, contains('soloCandidateId: soloCandidateId'));
      expect(controller, contains('String? soloCandidateId'));
      // The discovery call reads the EFFECTIVE set; the
      // persisted set is the no-solo branch of the same
      // derivation, so a legacy run is byte-identical to
      // the pre-2168 sweep.
      expect(controller, contains('excludeIds: effectiveExcluded'));
      expect(controller, contains('? dpiLabSweepExcluded'));
      expect(controller, contains(r'only ${solo.label}.'));
    });

    test('D: the rows are lazy', () {
      final page = _read('lib/ui/ember/dpi_lab_page.dart');
      expect(page, contains('CustomScrollView('));
      expect(page, contains('SliverList.builder('));
      expect(
        page,
        contains('itemBuilder: (context, i) => _ResultRow('),
      );
    });

    test('the three new strings exist in en and fa', () {
      final en = _read('lib/l10n/app_en.arb');
      final fa = _read('lib/l10n/app_fa.arb');
      for (final key in [
        'emberDpiLabPageSelectAll',
        'emberDpiLabPageSelectNone',
        'emberDpiLabPageTestOnlyThis',
      ]) {
        expect(en, contains('"$key"'), reason: 'en missing $key');
        expect(fa, contains('"$key"'), reason: 'fa missing $key');
      }
      expect(en, contains('"emberDpiLabPageSelectAll": "Select all"'));
      expect(en, contains('"emberDpiLabPageSelectNone": "Select none"'));
      expect(
        en,
        contains('"emberDpiLabPageTestOnlyThis": "Test only this"'),
      );
    });

    test('adversarial fix: the solo verdict is scoped in journal + card', () {
      final controller = _read('lib/xray/xray_controller.dart');
      // The closing journal line branches on the solo run
      // and names the unprobed remainder — the full-sweep
      // negative wording is unreachable for a solo run.
      expect(controller, contains('DPI Lab solo test:'));
      expect(controller, contains('were not probed'));
      final page = _read('lib/ui/ember/dpi_lab_page.dart');
      expect(page, contains('soloRunLabel'));
      expect(page, contains('emberDpiLabPageSoloNoTrafficHeading'));
      expect(page, contains('emberDpiLabPageSoloNoTrafficBody'));
      final en = _read('lib/l10n/app_en.arb');
      final fa = _read('lib/l10n/app_fa.arb');
      for (final key in [
        'emberDpiLabPageSoloNoTrafficHeading',
        'emberDpiLabPageSoloNoTrafficBody',
      ]) {
        expect(en, contains('"$key"'), reason: 'en missing $key');
        expect(fa, contains('"$key"'), reason: 'fa missing $key');
      }
    });

    test('adversarial fix: select none unions, never replaces', () {
      final controller = _read('lib/xray/xray_controller.dart');
      expect(
        controller,
        contains('dpiLabSweepExcluded = {...dpiLabSweepExcluded, ...all}'),
      );
    });

    test('adversarial fix: the added controls are 48 dp targets', () {
      final page = _read('lib/ui/ember/dpi_lab_page.dart');
      // Tick zone + select actions + solo action: at least
      // three minHeight-48 constraints in the page (the
      // tick zone, the two select actions share the shape,
      // and the solo action).
      expect(
        'BoxConstraints(minHeight: 48)'.allMatches(page).length,
        greaterThanOrEqualTo(3),
      );
    });
  });
}
