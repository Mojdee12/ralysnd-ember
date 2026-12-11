// Build 2169 — the mobile bansos-analysis fix build (owner
// approval 2026-12-05 05:29 Tehran: «بیلد 2169 رو با همین
// فیکس‌ها بساز»). Scope frozen to the 9 verified findings
// of ember-mobile-bansos-analysis-2026-12-05-fa.md:
//
//   M-1  A start queued on XrayVpnService's worker ran to
//        completion AFTER onDestroy's cleanup (shutdown()
//        semantics) and spawned orphan core/bridge
//        processes on the destroyed service. The queue is
//        now a StartQueue: destroy() is terminal, queued
//        bodies are dropped, every body re-checks liveness
//        at dequeue, and the three start functions refuse
//        on a destroyed service.
//   M-2  Lantern + URnetwork settings saves swallowed
//        write errors silently. Both controllers now keep
//        the build-2071 storeError surface, folded into
//        lastError like every other store-backed
//        controller.
//   L-1  Aether's _saveStamp was the one unchecked store
//        write left in its controller; it reads
//        lastWriteError like the main save path.
//   L-2  AtomicJsonStore._quarantine deleted the previous
//        corruption evidence; it now rotates to
//        `.corrupt.1` — two generations survive.
//   L-3  The resilient subscription download surfaced the
//        via-tunnel "no tunnel" PRECONDITION error over
//        the real failure (a 403 read as "no tunnel").
//   L-4  viaTunnelSubTransport restored the fetch proxy
//        directive unconditionally, clobbering fresher
//        session-sync values; it compare-and-restores.
//   L-5  Corrupt lines of SUPPORTED schemes vanished from
//        subscription bodies with no trace; the fetcher
//        now accounts them (corruptSchemes) and the
//        refresh journals count + scheme tally.
//   L-6  buildFromReleaseTag accepted any 'junk+3000'
//        tag; the '+' prefix must now be a semver core.
//   L-7  A malformed ACTION_START (empty config / invalid
//        SOCKS extras) stopped the service even while it
//        hosted a live session; stopSelf() is now guarded
//        by hostingSessionOrStart().
//
// The behavioural locks live in build2169_fixes_test.dart
// and in the JVM StartQueueReplayTest (android unit tests).
// This file is the build manifest: the version pin and the
// cross-cutting source invariants.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _read(String path) => File(path).readAsStringSync();

String _kt(String name) => _read(
  'android/app/src/main/kotlin/com/ralysnd/ember/$name',
);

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
  group('Build 2169 — manifest', () {
    test('pubspec is build 2169', () {
      // PIN UPDATED by build 2179: version pin re-pointed 2178 → 2179.
      // PIN UPDATED by build 2180: version pin re-pointed 2179 → 2180.
      // PIN UPDATED by build 2181: version pin re-pointed 2180 → 2181.
      // PIN UPDATED by build 2182: version pin re-pointed 2181 → 2182.
      expect(_read('pubspec.yaml'), contains('version: 2.2.0+2183'));
    });

    test('M-1: the StartQueue seam owns the terminal destroy', () {
      final seam = _kt('StartQueue.kt');
      expect(seam, contains('class StartQueue'));
      expect(seam, contains('executor.shutdownNow()'));
      expect(seam, contains('val isDestroyed'));
      expect(seam, contains('val busy'));
      final svc = _kt('XrayVpnService.kt');
      expect(svc, contains('private val worker = StartQueue()'));
      expect(svc, contains('worker.destroy()'));
      expect(svc, contains('actionWorker.destroy()'));
      // No raw-executor shutdown semantics survive in the
      // service: the pre-2169 tail calls are gone.
      expect(svc, isNot(contains('worker.shutdown()')));
      expect(svc, isNot(contains('actionWorker.shutdown()')));
      // All three start functions refuse on a destroyed
      // service (one shared breadcrumb).
      expect('xray:start-after-destroy'.allMatches(svc).length, 3);
    });

    test('L-7: invalid starts stop only an idle service', () {
      final svc = _kt('XrayVpnService.kt');
      // The predicate covers every hosted state (adversarial
      // F-2: the paused session and the kill-switch
      // blackhole hold both read running == false; R2-1:
      // an in-flight resume runs on the action queue).
      expect(
        svc,
        contains('running || paused || blackholeHeld || worker.busy'),
      );
      expect(svc, contains('actionWorker.busy'));
      // Branch structure, not just presence (adversarial
      // F-3): exactly two guarded sites; at each, the
      // hosting branch only logs the refusal, and the
      // block's only stopSelf() sits in the idle else.
      final guards = 'if (hostingSessionOrStart())'.allMatches(svc).toList();
      expect(guards.length, 2);
      for (final g in guards) {
        final region = svc.substring(g.start, g.start + 900);
        expect(region, contains('keeping the session'));
        expect(
          'stopSelf()'.allMatches(region).length,
          1,
          reason: 'one stopSelf per invalid-start block',
        );
        expect(
          region.indexOf('stopSelf()') > region.indexOf('} else {'),
          isTrue,
          reason: 'the stopSelf sits in the idle-service else',
        );
        expect(
          region.indexOf('stopSelf()') <
              region.indexOf('return START_NOT_STICKY'),
          isTrue,
          reason: 'the stopSelf is inside the block, not after it '
              '(adversarial R2-6)',
        );
      }
    });

    test('F-1: a start overtaken by a stop never completes', () {
      final svc = _kt('XrayVpnService.kt');
      // One recheck per start function, immediately before
      // its running = true write — placement, not just
      // counts (adversarial R2-6): each breadcrumb sits
      // inside its recheck block, and running = true
      // follows the block's stopTunnel() within the block.
      expect('xray:start-late-after-stop'.allMatches(svc).length, 3);
      expect(
        'if (worker.isDestroyed || stopping.get())'.allMatches(svc).length,
        3,
      );
      for (final m in 'xray:start-late-after-stop'.allMatches(svc)) {
        final before = svc.substring(m.start - 500, m.start);
        expect(
          before,
          contains('if (worker.isDestroyed || stopping.get())'),
          reason: 'the breadcrumb is inside its recheck block',
        );
        final after = svc.substring(m.start, m.start + 250);
        expect(after, contains('stopTunnel()'));
        expect(
          after.indexOf('running = true') > after.indexOf('stopTunnel()'),
          isTrue,
          reason: 'running = true is the write the recheck guards',
        );
      }
    });

    test('F-7: pause refuses on a destroyed action queue', () {
      final svc = _kt('XrayVpnService.kt');
      final at = svc.indexOf('private fun pauseTunnel()');
      expect(at, isNot(-1));
      final body = svc.substring(at, at + 2600);
      // The head guard (dequeue window) AND the second
      // check after the blocking teardown (R2-2).
      expect(body, contains('if (actionWorker.isDestroyed) return'));
      expect(body, contains('pause superseded by service destroy'));
    });

    test('M-2: lantern + ur controllers keep the 2071 surface', () {
      for (final path in [
        'lib/lantern/lantern_controller.dart',
        'lib/urnetwork/ur_engine_controller.dart',
      ]) {
        final src = _read(path);
        expect(src, contains('String? storeError'), reason: path);
        expect(
          src,
          contains('_lastError ?? storeError'),
          reason: '$path folds storeError into its error surface',
        );
        expect(src, contains('storeSaveFailedMessage'), reason: path);
        expect(src, contains('store.lastWriteError'), reason: path);
      }
    });

    test('L-1: _saveStamp reads its write outcome', () {
      final aether = _read('lib/aether/aether_controller.dart');
      final stamp = _region(
        aether,
        'Future<void> _saveStamp()',
        'Future<void> load()',
      );
      expect(stamp, contains('store.lastWriteError'));
      expect(stamp, contains('storeSaveFailedMessage'));
    });

    test('L-2: quarantine rotates instead of deleting', () {
      final store = _read('lib/atomic_json_store.dart');
      expect(store, contains('.corrupt.1'));
      final quarantine = _region(
        store,
        'Future<void> _quarantine()',
        '/// Serialized atomic write',
      );
      expect(quarantine, contains('corrupt.rename(prior.path)'));
      expect(quarantine, isNot(contains('corrupt.delete()')));
    });

    test('L-3 + L-4: the resilient fetch tells precondition from failure',
        () {
      final fetch = _read('lib/xray/sub_fetch.dart');
      expect(fetch, contains('noTunnelPreconditionMessage'));
      expect(fetch, contains('_isNoTunnelPrecondition'));
      // Compare-and-restore: the wrapper hands its snapshot
      // back only while the directive still holds its value.
      expect(fetch, contains('subFetchProxyDirective == mine'));
    });

    test('L-5: corrupt supported lines are accounted + journaled', () {
      final fetcher = _read('lib/xray/sub_fetcher.dart');
      expect(fetcher, contains('final List<String> corruptSchemes'));
      expect(fetcher, contains('corruptSupportedSchemesInBody'));
      final controller = _read('lib/xray/xray_controller.dart');
      expect(controller, contains('result.corruptSchemes.isNotEmpty'));
    });

    test('L-6: the tag parser validates the + prefix', () {
      final updater = _read('lib/ui/ember/ember_updater.dart');
      final parser = _region(
        updater,
        'int? buildFromReleaseTag(String tag)',
        'String? semverFromReleaseTag(String tag)',
      );
      expect(parser, contains(r'^\d+\.\d+\.\d+$'));
      expect(parser, contains('t.substring(0, plus)'));
    });
  });
}
