/// Build 2159 (A-1): the Home engine switcher's DISCONNECTED
/// arm restores the owner's ACCEPTED R2 composition — two
/// rows of filled chips (~78 dp) — superseding build 2150's
/// E49-12 deviation (one row of hairline chips toward the
/// pro5 sample), on the owner's explicit order for 2159.
///
/// The 2149 snapshot's chip is ported verbatim (filled
/// 0xFF141518 surface, pill radius 999, fontSmall, selected
/// engine in orange rim + text, every chip on _chipTap);
/// the one adaptation is the split: the order list has
/// NINE engines now (URnetwork mode 8 joined in build 2156,
/// after the 2149 snapshot), so it splits 5 / 4 across the
/// two rows — the split closest in total name length. Each
/// row keeps a scale-down FittedBox backstop (kept from the
/// 2150 arm) so a narrow width or large text scale shrinks
/// a row as one piece instead of overflowing or wrapping
/// into a third row. The CONNECTED arm (pro3's single quiet
/// text line with middle dots) is untouched.
///
/// These tests pin the source structure. A widget test
/// pumping the switcher was attempted (it is a private
/// method on the shell's State, reachable only by pumping
/// the full EmberShell): the structural assertions all
/// passed — two rows, all nine chips present at the
/// owner's 411x915, a Lantern chip tap turning its label
/// Ember orange — but the run cannot go green in this
/// harness for reasons unrelated to A-1: the full-shell
/// pump trips a pre-existing CoreController
/// notify-during-build artifact from the Servers page's
/// initState load, and the binding's pending-timer
/// invariant fails at teardown on a shell/controller
/// timer that survives disposal of the tree, the core
/// and the settings. No existing test pumps EmberShell,
/// for the same reason. The widget test is therefore not
/// kept; the pins below are the regression lock, and the
/// behavioural proof is the owner's device acceptance.
library;

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _shellSrc() =>
    File('lib/ui/ember/ember_shell.dart').readAsStringSync();

/// The _homeEngineSwitcher region: from its doc comment to
/// the _header that follows it.
String _switcherRegion(String src) {
  final start = src.indexOf("/// The Home tab's engine switcher");
  final end = src.indexOf('Widget _header()', start);
  expect(start, isNonNegative);
  expect(end, greaterThan(start));
  return src.substring(start, end);
}

/// The disconnected arm: everything in the region after the
/// connected arm's closing return block — located from the
/// 2159 restoration marker comment.
String _disconnectedArm(String region) {
  final start = region.indexOf('Build 2159 (A-1): the restored R2');
  expect(start, isNonNegative);
  return region.substring(start);
}

void main() {
  group('Build 2159 (A-1) source pins', () {
    test('doc comment keeps the history honest', () {
      final region = _switcherRegion(_shellSrc());
      // The accepted composition, the deviation, and the
      // restoration are all on the record.
      expect(region, contains("owner's ACCEPTED R2 composition"));
      expect(region, contains('E49-12'));
      expect(region, contains('Build 2159 (A-1, owner order)'));
      expect(region, contains('RESTORED'));
      expect(region, contains('superseding the 2150 E49-12 deviation'));
      expect(region, contains('The connected arm is untouched.'));
    });

    test('disconnected arm is a two-row split of the order list', () {
      final region = _switcherRegion(_shellSrc());
      final arm = _disconnectedArm(region);
      // Two explicit rows built by looping the split.
      expect(arm, contains('for (var r = 0; r < rows.length; r++)'));
      expect(arm, contains('Row('));
      // The 5 / 4 split of the nine-engine order list.
      expect(arm, contains('_homeEngineOrder.sublist(0, 5)'));
      expect(arm, contains('_homeEngineOrder.sublist(5)'));
      // Row gap from the 2149 Wrap's runSpacing.
      expect(arm, contains('const SizedBox(height: 6)'));
      // Scale-down backstop per row (kept from the 2150 arm).
      expect(arm, contains('FittedBox('));
      expect(arm, contains('BoxFit.scaleDown'));
      // The 2150 one-row flexed arm is gone.
      expect(arm, isNot(contains('Expanded(')));
      expect(arm, isNot(contains('flex:')));
    });

    test('the chip is the 2149 filled pill chip', () {
      final arm = _disconnectedArm(_switcherRegion(_shellSrc()));
      // Pill radius on both the InkWell and the decoration.
      expect('BorderRadius.circular(999)'.allMatches(arm).length,
          greaterThanOrEqualTo(2));
      // Filled surface, 2149 padding, fontSmall type.
      expect(arm, contains('color: const Color(0xFF141518)'));
      expect(
          arm,
          contains(
              'padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7)'));
      expect(arm, contains('fontSize: Ember.fontSmall'));
      // Selected = orange rim and orange text; unselected
      // wears the hairline and dim text.
      expect(arm, contains('i == mode ? Ember.orange : MapUi.line'));
      expect(arm, contains('i == mode ? Ember.orange : MapUi.dim'));
      // Unchanged arbitration: every chip taps _chipTap.
      expect(arm, contains('onTap: () => _chipTap(i)'));
    });

    test('connected arm keeps pro3\'s single quiet text line', () {
      final region = _switcherRegion(_shellSrc());
      final connected = region.substring(
        region.indexOf('if (anyRunning)'),
        region.indexOf('Build 2159 (A-1): the restored R2'),
      );
      expect(connected, contains('Wrap('));
      // Middle-dot separators at the micro size.
      expect(connected, contains("'·'"));
      expect(connected, contains('fontSize: Ember.fontMicro'));
      expect(connected, contains('letterSpacing: -0.4'));
      expect(connected, contains('FontWeight.w600'));
      expect(connected, contains('onTap: () => _chipTap(_homeEngineOrder[k])'));
    });

    test('the order list carries all nine engines', () {
      final src = _shellSrc();
      // PIN UPDATED (2172, Tor gate): the const list is now
      // _homeEngineOrderBase — the nine engines visible with
      // Tor's DEFAULT-OFF gate (AppSettings.torEngineEnabled)
      // off. The gated getter appends mode 9 (Tor) only when
      // the gate is on, so the source carries ten with Tor
      // gated and the visible list stays nine — the shape
      // build2172_tor_test pins from the other side.
      expect(
          src,
          contains(
              'static const _homeEngineOrderBase = [1, 0, 3, 5, 6, 2, 4, 7, 8];'));
      expect(
          src,
          contains(
              'widget.settings.torEngineEnabled\n      ? const [1, 0, 3, 5, 6, 2, 4, 7, 8, 9]\n      : _homeEngineOrderBase;'));
    });
  });

}
