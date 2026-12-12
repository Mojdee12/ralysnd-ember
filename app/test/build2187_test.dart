// Build 2187 — owner-ordered mobile ping-16 (2026-12-11
// ~20:10 Tehran: told mobile ping is 8-at-a-time, «اره»
// make it 16 like PattNG; Windows proven 16-concurrent in
// 2063) + the C-1 golden-lock fix lives in
// build2185_golden_precache_test.dart.
//
// Locks: default 16, clamp 1..16, Settings chips include
// 16, stored-8 one-time migration (explicit lower values
// kept, re-entered 8 after migration kept), and the funnel
// pool really runs 16 jobs at once by effect (maxConc
// observed = 16, every result lands, cancel stops taking
// new work).

import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/scan_probes.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String _src(String rel) => File(rel).readAsStringSync();

void main() {
  group('build 2187 — ping-16', () {
    test('pubspec is 2.2.0+2192', () {
      expect(_src('pubspec.yaml'), contains('version: 2.2.0+2192'));
    });

    test('the shipped default is 16, effective width 16', () {
      final s = XraySettings();
      expect(s.testAllConcurrency, 16);
      expect(s.effectiveTestAllConcurrency, 16);
      // Fresh install: nothing to migrate (in-memory-true
      // doctrine, like defaultsMigrated2111).
      expect(s.defaultsMigrated2187, isTrue);
    });

    test('effective width clamps 1..16', () {
      final s = XraySettings();
      s.testAllConcurrency = 0;
      expect(s.effectiveTestAllConcurrency, 1);
      s.testAllConcurrency = 99;
      expect(s.effectiveTestAllConcurrency, 16);
      s.testAllConcurrency = 12;
      expect(s.effectiveTestAllConcurrency, 12);
    });

    test('stored old default 8 migrates to 16 exactly once', () {
      final migrated = XraySettings.fromJson({'testAllConcurrency': 8});
      expect(migrated.testAllConcurrency, 16);
      expect(migrated.toJson()['defaultsMigrated2187'], isTrue);

      // An 8 re-entered after the migration is deliberate.
      final kept = XraySettings.fromJson({
        'testAllConcurrency': 8,
        'defaultsMigrated2187': true,
      });
      expect(kept.testAllConcurrency, 8);

      // Explicit lower choices are respected.
      for (final n in [2, 6]) {
        expect(
          XraySettings.fromJson({'testAllConcurrency': n}).testAllConcurrency,
          n,
        );
      }

      // A pre-2101 store chains 4 -> 8 -> 16 in one load.
      expect(
        XraySettings.fromJson({'testAllConcurrency': 4}).testAllConcurrency,
        16,
      );

      // Already 16 stays 16.
      expect(
        XraySettings.fromJson({'testAllConcurrency': 16}).testAllConcurrency,
        16,
      );
    });

    test('funnel pool runs 16 at once by effect', () async {
      final width = XraySettings().effectiveTestAllConcurrency;
      var running = 0;
      var maxConc = 0;
      final done = <int>[];
      final gate = Completer<void>();
      final run = runFunnelPool<int>(List.generate(48, (i) => i), width, (
        i,
      ) async {
        running++;
        if (running > maxConc) maxConc = running;
        await gate.future;
        running--;
        done.add(i);
      }, cancelled: () => false);
      // Let the first wave start, then release everyone.
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(maxConc, 16, reason: 'first wave must be 16 wide');
      gate.complete();
      await run;
      expect(done.length, 48);
      expect(done.toSet().length, 48);
      expect(maxConc, 16);
    });

    test('cancel stops taking new work (Stop stays instant)', () async {
      var cancelled = false;
      var started = 0;
      final gate = Completer<void>();
      final run = runFunnelPool<int>(List.generate(48, (i) => i), 16, (
        i,
      ) async {
        started++;
        await gate.future;
      }, cancelled: () => cancelled);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(started, 16);
      cancelled = true;
      gate.complete();
      await run;
      expect(started, 16, reason: 'no new items after cancel');
    });

    test('restore-shaped decodes (review M-1/L-4)', () {
      // Pre-2187 backup doc (stored 8, no flag) restored
      // onto a fresh install migrates to 16.
      expect(
        XraySettings.fromJson({'testAllConcurrency': 8})
            .testAllConcurrency,
        16,
      );
      // Post-migration backup carrying flag + re-entered 8
      // keeps 8.
      expect(
        XraySettings.fromJson({
          'testAllConcurrency': 8,
          'defaultsMigrated2187': true,
        }).testAllConcurrency,
        8,
      );
      // Explicit 4 chosen after the 2101 migration is kept
      // (only the untouched-default chain moves).
      expect(
        XraySettings.fromJson({
          'testAllConcurrency': 4,
          'defaultsMigrated2101': true,
        }).testAllConcurrency,
        4,
      );
    });

    test('native ping pool: 16 threads, branches routed (B-1)', () {
      final main = _src(
        'android/app/src/main/kotlin/com/ralysnd/ember/MainActivity.kt',
      );
      expect(
        main.contains('pingPool = Executors.newFixedThreadPool(16)'),
        isTrue,
        reason: 'dedicated 16-thread ping pool must exist',
      );
      // Review R-1: both pools shut down in onDestroy.
      expect(main.contains('pingPool.shutdown()'), isTrue);
      expect(main.contains('worker.shutdown()'), isTrue);
      // The delay branches must not dispatch on the single
      // worker (that serialised ping natively).
      final measureAt = main.indexOf('"xrayMeasureDelayEx"');
      expect(measureAt, greaterThanOrEqualTo(0));
      final measureBranch = main.substring(measureAt, measureAt + 900);
      expect(measureBranch.contains('inPingPool(result)'), isTrue);
      expect(measureBranch.contains('inBackground(result)'), isFalse);
      final enduranceAt = main.indexOf('"xrayEndurance"');
      final enduranceBranch =
          main.substring(enduranceAt, enduranceAt + 400);
      expect(enduranceBranch.contains('inPingPool(result)'), isTrue);
      // SocksAuth is a per-port registry, not a global triple.
      final tester = _src(
        'android/app/src/main/kotlin/com/ralysnd/ember/XrayTester.kt',
      );
      expect(tester.contains('ConcurrentHashMap<Int, Pair<String, String>>'),
          isTrue);
      expect(tester.contains('SocksAuth.user'), isFalse);
      // Review R-2: clear-after-probe at the public entries
      // (dnsPingViaPort, tunnelCheck, exitInfo).
      expect(
        'setSocksAuth("", "", port)'.allMatches(tester).length,
        greaterThanOrEqualTo(3),
      );
    });

    test('wiring: stage 3, Settings chips, no overlay', () {
      final controller = _src('lib/xray/xray_controller.dart');
      expect(
        controller.contains(
          '_funnelPool(feed, settings.effectiveTestAllConcurrency',
        ),
        isTrue,
        reason: 'stage 3 must use the clamped 1..16 width',
      );
      expect(controller.contains('clamp(1, 8)'), isFalse);
      // Review M-1: NO restore overlay for 2187 — stamping
      // the always-true in-memory flag over a pre-2187
      // backup would defeat the migration on fresh installs.
      expect(
        RegExp(r"m\[\s*'defaultsMigrated2187'\s*\]\s*=").hasMatch(controller),
        isFalse,
      );
      // Review R-3: confirmation retest capped at 4.
      expect(
        controller.contains('settings.effectiveTestAllConcurrency < 4'),
        isTrue,
      );
      // Pipeline pools follow the same setting (review L-1).
      expect(
        'settings.effectiveTestAllConcurrency'.allMatches(controller).length,
        greaterThanOrEqualTo(3),
      );

      final settings = _src('lib/ui/ember/ember_settings.dart');
      final labelAt = settings.indexOf('emberSettingsGroupPingParallelism');
      expect(labelAt, greaterThanOrEqualTo(0));
      final row = settings.substring(labelAt, labelAt + 700);
      expect(
        row.contains('const [2, 4, 6, 8, 16]'),
        isTrue,
        reason: 'Group ping parallelism chips must offer 16',
      );
    });
  });
}
