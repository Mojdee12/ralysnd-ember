// Build 2170 — the two convicted 2168 device verdicts
// (owner reports 2026-12-05 06:04–06:07 Tehran):
//
//   WS-1 SUBSCRIPTIONS (diagnosis
//   2168-builtin-subs-diagnosis.md, fix shapes F1–F3): the
//   two built-in subscriptions were seeded WITHOUT a fetch
//   and (since 2159) with autoUpdate:false, so no trigger
//   ever fetched them and their groups sat empty forever;
//   the V2Ray page had no update action at all. Now: the
//   seed best-effort-fetches what it adds; a public
//   ensureBuiltInSubscriptions() re-adds either built-in
//   by URL whenever one is missing (the owner's explicit
//   order); updateSubscription stamps the attempt and
//   counts failures itself, so every caller (seed, sweep,
//   manual, update-all) leaves the same truth; the V2Ray
//   ⋯ menu carries "Update subscriptions" (ensure THEN
//   update-all, the accounts page's own feedback words),
//   "Update this subscription" for the selected group, and
//   "Manage subscriptions"; a zero-config group states WHY
//   from the model fields — "Not updated yet" / "Update
//   failed (n attempts)" — on the group chip and the
//   accounts empty state; the AB-12 failure counter counts
//   any subscription with failed attempts.
//
//   WS-2 HOME LAYOUT (diagnoses
//   2168-home-layout-diagnosis.md +
//   full-layout-audit-2168.md, findings F-01…F-05 + F-11):
//   the disconnected/connecting home compositions
//   overflowed their region and the essential block sat
//   below the fold at scroll offset 0 — the hero word
//   clipped at the fold on the owner's phone. The fix is
//   FIT BY CONSTRUCTION, not new constants: the top gap is
//   capped by the composition's own height
//   (emberHomeFitGap), the disconnected hero rides a
//   scale-down box when the region cannot hold it, the
//   connected drop yields so its word always lands inside,
//   OpenVPN's engine name drops to the tracked label tier
//   (status word = the single hero), and the Psiphon home
//   panel drops its duplicate hero header in compact mode
//   and pins the SELECTED region row first.
//
// The behavioural locks live in build2170_subs_test.dart
// (real-payload contract tests) and
// build2170_layout_matrix_test.dart (the offset-0 render
// matrix, RED on the pre-fix tree). This file is the build
// manifest: the version pin and the cross-cutting source
// invariants.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _read(String path) => File(path).readAsStringSync();

/// The slice of [src] starting at [startMarker] and ending
/// just before [endMarker] — for pinning a shape INSIDE one
/// function rather than anywhere in its file.
String _region(String src, String startMarker, String endMarker) {
  final start = src.indexOf(startMarker);
  expect(start, greaterThanOrEqualTo(0), reason: 'marker: $startMarker');
  final end = src.indexOf(endMarker, start);
  expect(end, greaterThan(start), reason: 'marker: $endMarker');
  return src.substring(start, end);
}

void main() {
  group('Build 2170 — manifest', () {
    test('pubspec is build 2170', () {
      // PIN UPDATED by build 2179: version pin re-pointed 2178 → 2179.
      // PIN UPDATED by build 2180: version pin re-pointed 2179 → 2180.
      // PIN UPDATED by build 2181: version pin re-pointed 2180 → 2181.
      // PIN UPDATED by build 2182: version pin re-pointed 2181 → 2182.
      expect(_read('pubspec.yaml'), contains('version: 2.2.0+2187'));
    });

    test('WS-1 F1: updateSubscription owns the attempt stamps', () {
      final c = _read('lib/xray/xray_controller.dart');
      final body = _region(
        c,
        'Future<void> updateSubscription(Subscription sub)',
        'Future<({int updated, int failed})> updateAllSubscriptions()',
      );
      // The attempt stamp precedes the fetch; the failure
      // count moves in the fetch's own catch; success
      // clears it beside lastUpdatedMs.
      expect(
        body,
        contains('sub.lastAttemptMs = DateTime.now().millisecondsSinceEpoch'),
      );
      expect(
        body.indexOf('sub.lastAttemptMs = DateTime.now()') <
            body.indexOf('subscriptionFetcher('),
        isTrue,
        reason: 'the stamp lands before the fetch runs',
      );
      expect(body, contains('sub.failedAttempts += 1'));
      expect(body, contains('..failedAttempts = 0'));
    });

    test('WS-1 F1: the seed fetches what it adds; ensure re-adds by URL',
        () {
      final c = _read('lib/xray/xray_controller.dart');
      expect(c, contains('List<Subscription> _addMissingBuiltIns()'));
      expect(c, contains('Future<int> ensureBuiltInSubscriptions()'));
      final seed = _region(
        c,
        'Future<void> seedDefaultSubscriptions2147()',
        'Future<int> ensureBuiltInSubscriptions()',
      );
      expect(seed, contains('_addMissingBuiltIns()'));
      expect(seed, contains('await updateSubscription(sub)'));
      // The 2159 opt-in ruling stands: seeds stay
      // autoUpdate:false — the seed's own fetch is the
      // first-fetch trigger, not the automatic leg.
      final helper = _region(
        c,
        'List<Subscription> _addMissingBuiltIns()',
        'Future<void> seedDefaultSubscriptions2147()',
      );
      expect(helper, contains('autoUpdate: false'));
    });

    test('WS-1 F3: the AB-12 counter counts any failing subscription', () {
      final c = _read('lib/xray/xray_controller.dart');
      final getter = _region(
        c,
        'int get subAutoRefreshFailing',
        'Future<void> _autoUpdateStaleInner()',
      );
      expect(getter, contains('s.failedAttempts > 0'));
      expect(getter, isNot(contains('s.autoUpdate')));
    });

    test('WS-1 F2: the V2Ray menu carries the update actions', () {
      final s = _read('lib/ui/ember/ember_servers.dart');
      expect(s, contains("value: 'updateSubs'"));
      expect(s, contains("value: 'updateThisSub'"));
      expect(s, contains("value: 'manageSubs'"));
      // The handler order is the owner's rule: ensure the
      // built-ins exist FIRST, then update everything.
      final handler = _region(
        s,
        'Future<void> _updateAllSubs2170()',
        'Future<void> _updateOneSub2170(',
      );
      expect(
        handler.indexOf('ensureBuiltInSubscriptions()') <
            handler.indexOf('updateAllSubscriptions()'),
        isTrue,
        reason: 'ensure runs before update-all',
      );
      // No dead control: the accounts bridge is wired by
      // the Manage item.
      expect(s, contains('onOpenAccounts()'));
    });

    test('WS-1 F3: the empty-state reason reads the model fields', () {
      final a = _read('lib/ui/ember/ember_accounts.dart');
      final helper = _region(
        a,
        'String? subEmptyStateText2170(',
        'class _SubBand extends StatefulWidget',
      );
      expect(helper, contains('sub.failedAttempts'));
      expect(helper, contains('l.subUpdateFailedAttempts'));
      expect(helper, contains('l.subNotUpdatedYet'));
    });

    test('WS-1: the new strings exist in BOTH en and fa ARB', () {
      for (final arb in ['lib/l10n/app_en.arb', 'lib/l10n/app_fa.arb']) {
        final src = _read(arb);
        for (final key in [
          '"updateSubscriptions"',
          '"updateThisSubscription"',
          '"manageSubscriptions"',
          '"subNotUpdatedYet"',
          '"subUpdateFailedAttempts"',
        ]) {
          expect(src, contains(key), reason: '$arb misses $key');
        }
      }
    });

    test('WS-2: the fit gap is shared and the V2Ray home uses it', () {
      final map = _read('lib/ui/ember/map_widgets.dart');
      expect(map, contains('double emberHomeFitGap(double pageHeight'));
      final home = _read('lib/ui/ember/ember_home.dart');
      expect(home, contains('emberHomeFitGap(h, 12 + ladderNat + 16 + 12)'));
      expect(home, contains('emberHomeFitGap(h, 12 + heroNat + 18 + blockBudget)'));
      // The hero's scale-down ride and the connected drop's
      // fit cap are part of the construction.
      expect(home, contains('BoxFit.scaleDown'));
      expect(home, contains('SizedBox(height: connectDrop)'));
    });

    test('WS-2 F-04: OpenVPN — one hero, fit-capped gap', () {
      final o = _read('lib/ui/ember/openvpn_pages.dart');
      expect(o, contains('emberHomeFitGap(constraints.maxHeight, rest)'));
      expect(
        o,
        contains(
          'emberOpenvpnPagesOpenvpn, style: Ember.microLabelOrange',
        ),
      );
    });

    test('WS-2 F-05: the compact Psiphon panel pins the selected row', () {
      final p = _read('lib/ui/ember/psiphon_pages.dart');
      expect(p, contains('if (!compact) ...['));
      // The pin requires membership in the live choices —
      // a stale persisted code must not conjure a phantom
      // row (adversarial review minor, fixed in-round).
      expect(p, contains('psiphon.regionChoices.contains(selected)'));
      final home = _read('lib/ui/ember/ember_home.dart');
      expect(home, contains('PsiphonRegionsPanel(psiphon: psiphon, compact: true)'));
    });
  });
}
