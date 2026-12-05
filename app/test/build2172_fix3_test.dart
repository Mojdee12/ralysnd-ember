// Build 2172 fix3 (F-3) — regression locks for the
// adversarial round-3 findings (build2172-adversarial-r3.md:
// R3-1..R3-4, R3-6..R3-10, NB-7).
//
// Kotlin has no unit harness in this tree, so native-behaviour
// locks are SOURCE locks over WarpJniCore / WarpNativeCore /
// TorCore / XrayVpnService / warp_jni.c (the established
// pattern — each test says so). The Dart-side lock (R3-8) is
// a source lock over TorController.connect's walk.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _kt(String name) => File(
  'android/app/src/main/kotlin/com/ralysnd/ember/$name',
).readAsStringSync();

String _c(String name) =>
    File('android/app/src/main/cpp/$name').readAsStringSync();

String _dart(String path) => File(path).readAsStringSync();

String _region(String src, String from, String to) =>
    src.substring(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

void main() {
  group('build2172_fix3 R3-1 ladder-level aggregate deadline (source locks)',
      () {
    test('ONE deadline minted at the connect entry, threaded to every rung',
        () {
      final jc = _kt('WarpJniCore.kt');
      final ladder = _region(jc, 'fun connectMasque(', 'private fun carrierLabel');
      // Minted once, in connectMasque, from the ladder budget.
      expect(ladder, contains('val ladderDeadlineMs ='));
      expect(ladder, contains('SystemClock.elapsedRealtime() + ladderBudgetMs(base)'));
      expect('ladderBudgetMs('.allMatches(ladder).length, 1);
      // Threaded INTO bringUp — bringUp mints nothing itself.
      expect(ladder, contains('deadlineMs = ladderDeadlineMs'));
      final bringUp = _region(jc, 'private fun bringUp(', 'private fun bringUpBudgetMs');
      expect(bringUp, contains('deadlineMs: Long'));
      expect(bringUp, isNot(contains('elapsedRealtime() + bringUpBudgetMs')));
      // The gool path's entry (start) mints the same way.
      final start = _region(jc, 'fun start(context: Context', 'fun connectMasque(');
      expect(start, contains('SystemClock.elapsedRealtime() + bringUpBudgetMs(settings)'));
      expect(start, contains('deadlineMs = deadlineMs'));
      // Proof phases consume only the remaining budget.
      expect(ladder, contains('warpProofOutcome(ladderRemainingMs())'));
      expect(ladder, contains('dataProbe(ladderRemainingMs())'));
      // Expiry mid-ladder stops the walk with the honest
      // timeout reason (rung head + post-failure check).
      expect(ladder, contains('if (ladderExpired())'));
      expect(ladder, contains('"the connect exceeded its aggregate budget"'));
      expect('ladderExpired()'.allMatches(ladder).length,
          greaterThanOrEqualTo(2)); // rung head + post-failure
    });

    test('the ladder budget arithmetic states the final worst case: 870 s',
        () {
      final jc = _kt('WarpJniCore.kt');
      final budget = _region(
          jc, 'Build 2172 fix3 (R3-1): the LADDER-level aggregate',
          'private fun finishBringUp');
      expect(budget, contains('bringUpBudgetMs(settings)'));
      expect(budget, contains('MAX_PROOF_PHASES * (WARP_PROOF_BUDGET_MS + DATA_PROBE_TOTAL_MS)'));
      expect(budget, contains('870 s'));
      expect(jc, contains('private const val MAX_PROOF_PHASES = 3L'));
      expect(jc, contains('private const val WARP_PROOF_BUDGET_MS = 30_000L'));
      // bringUpBudgetMs worst case (thorough): 60 + 300 +
      // 3 x (45 + 50) = 645; ladder: 645 + 3 x (30 + 45)
      // = 870 — the whole connect, not per bring-up.
      expect(budget, contains('645'));
    });

    test('identity and scan consume only the remaining budget', () {
      final jc = _kt('WarpJniCore.kt');
      final bringUp = _region(jc, 'private fun bringUp(', 'private fun bringUpBudgetMs');
      expect(bringUp, contains('openDeadlineMs = minOf('));
      expect(bringUp, contains('budgetCapMs = bringUpRemainingMs()'));
      final nc = _kt('WarpNativeCore.kt');
      expect(nc, contains('budgetCapMs: Long = Long.MAX_VALUE'));
      expect(nc, contains('minOf(scanDeadlineMs(settings), budgetCapMs)'));
      expect(nc, contains('deadlineMs.coerceIn(1L, IDENTITY_DEADLINE_MS)'));
    });

    test('the candidate count is capped at the claimed bound (3)', () {
      final jc = _kt('WarpJniCore.kt');
      final bringUp = _region(jc, 'private fun bringUp(', 'private fun bringUpBudgetMs');
      expect(
        bringUp,
        contains('candidates = candidates.take(BRINGUP_CANDIDATE_ATTEMPTS.toInt())'),
      );
      // The cap lands BEFORE the rotation loop, AFTER the
      // recorded-winner reorder (the winner survives the cap).
      expect(
        bringUp.indexOf('candidates.take(BRINGUP_CANDIDATE_ATTEMPTS.toInt())'),
        lessThan(bringUp.indexOf('for ((index, endpoint) in candidates.withIndex())')),
      );
      expect(
        bringUp.indexOf('candidates.take(BRINGUP_CANDIDATE_ATTEMPTS.toInt())'),
        greaterThan(bringUp.indexOf('ordered first')),
      );
      expect(jc, contains('private const val BRINGUP_CANDIDATE_ATTEMPTS = 3L'));
    });
  });

  group('build2172_fix3 R3-2 judge total-transfer deadline (source locks)',
      () {
    test('judge takes the aggregate deadline and threads it to the reads',
        () {
      final jc = _kt('WarpJniCore.kt');
      expect(jc, contains('private fun judge(deadlineMs: Long): String?'));
      final judge = _region(jc, 'private fun judge(deadlineMs: Long)', 'private enum class WarpProof');
      expect(judge, contains('if (SystemClock.elapsedRealtime() >= deadlineMs) break'));
      expect(judge, contains('deadlineMs = deadlineMs'));
      // Both call sites pass the bring-up (ladder) deadline.
      expect('judge(bringUpDeadlineMs)'.allMatches(jc).length, 2);
      // The transfer itself is deadline-armed: probeRequest
      // threads it into rawRequest, which caps the effective
      // per-read timeout by the remaining time, and every
      // response reader re-arms before each read — a
      // slow-drip peer cannot overshoot the total.
      expect(jc, contains('private fun armTransferDeadline('));
      expect(jc, contains('"the probe exceeded its total transfer deadline"'));
      expect('armTransferDeadline(socket, ioTimeoutMs, deadlineMs)'
          .allMatches(jc)
          .length, greaterThanOrEqualTo(4)); // header + readN + readToEnd + chunkLine
      final raw = _region(jc, 'private fun rawRequest(', 'private fun armTransferDeadline');
      expect(raw, contains('minOf(ioTimeoutMs.toLong(), remainingMs)'));
    });

    test('the gool judge gets the same expiry check', () {
      final jc = _kt('WarpJniCore.kt');
      final gool = _region(jc, 'if (settings.protocol == "gool")', 'val opened = openIdentityLocked');
      // Expiry is checked BEFORE the gool judge runs, and a
      // spent budget stops the managed job (no port leak).
      expect(gool, contains('if (bringUpExpired())'));
      expect(
        gool.indexOf('if (bringUpExpired())'),
        lessThan(gool.indexOf('val verdict = judge(bringUpDeadlineMs)')),
      );
      expect(gool, contains('"the bring-up exceeded its aggregate budget"'));
    });
  });

  group('build2172_fix3 R3-3 forwarder bounded pool (source locks)', () {
    test('a bounded pool + bounded queue replaces thread-per-query', () {
      final svc = _kt('XrayVpnService.kt');
      final fwd = _region(svc, 'class TorDnsForwarder', 'class XrayVpnService');
      expect(fwd, contains('ThreadPoolExecutor('));
      expect(fwd, contains('ArrayBlockingQueue(RELAY_QUEUE)'));
      expect(fwd, contains('AbortPolicy()'));
      expect(fwd, contains('const val RELAY_THREADS = 4'));
      expect(fwd, contains('const val RELAY_QUEUE = 16'));
      // Saturation drops the query (resolver retries) —
      // the rejection is caught at the listener.
      expect(fwd, contains('catch (_: java.util.concurrent.RejectedExecutionException)'));
      expect(fwd, contains('relayPool.execute { relay(server, query, asker, askerPort) }'));
      // The unbounded shape is gone.
      expect(fwd, isNot(contains('Thread { relay(server, query, asker, askerPort) }')));
      // The pool dies with the forwarder; no query logging.
      expect(fwd, contains('relayPool.shutdownNow()'));
      expect(fwd, isNot(contains('Log.')));
    });
  });

  group('build2172_fix3 R3-4 forwarder lifecycle (source locks)', () {
    test('holdBlackhole releases the forwarder explicitly', () {
      final svc = _kt('XrayVpnService.kt');
      final hold = _region(svc, 'private fun holdBlackhole(', 'private fun onSessionDied');
      expect(hold, contains('torDnsForwarder?.stop()'));
      expect(hold, contains('torDnsForwarder = null'));
      // The release is at the head of the hold, before the
      // keepTun stopProcesses funnel it no longer relies on.
      expect(
        hold.indexOf('torDnsForwarder?.stop()'),
        lessThan(hold.indexOf('stopProcesses(keepTun = true)')),
      );
    });

    test('startSocksTunnel defensively stops any predecessor forwarder', () {
      final svc = _kt('XrayVpnService.kt');
      final start = _region(
          svc, 'private fun startSocksTunnel(', 'private fun applyApps');
      // The defensive stop sits at the head of the start —
      // before the new forwarder is bound further down.
      expect(start, contains('torDnsForwarder?.stop()'));
      expect(
        start.indexOf('torDnsForwarder?.stop()'),
        lessThan(start.indexOf('val forwarder = TorDnsForwarder(dnsPlan.port)')),
      );
      expect(
        start.indexOf('torDnsForwarder?.stop()'),
        lessThan(start.indexOf('stopping.set(false)')),
      );
    });
  });

  group('build2172_fix3 NB-7 honest re-scope (source locks)', () {
    test('the pump thread evidence is recorded; no fake routing is claimed',
        () {
      final nc = _kt('WarpNativeCore.kt');
      final log = _region(nc, 'object WarpCoreLog', 'object WarpNativeCore');
      // The honest statement: pump-delivered lines fall back
      // to activeSlot; per-slot attribution is impossible in
      // this architecture (single core, single stderr pipe).
      expect(log, contains('CANNOT'));
      expect(log, contains('attribution of core lines'));
      expect(log, contains('NB-7 stays open at Low'));
      // The shim evidence the verdict rests on: ONE native
      // pump thread calling fromCore with the raw line.
      final c = _c('warp_jni.c');
      expect(c, contains('pump_core_log'));
      expect(c, contains('g_log_thread'));
      expect(c, contains('AttachCurrentThread'));
      // The ThreadLocal still routes caller-thread lines —
      // that part of fix2 was true and stays.
      expect(log, contains('threadSlot.get() ?: activeSlot'));
    });
  });

  group('build2172_fix3 R3-6 token-checked marker delete (source locks)', () {
    test('the delete verifies ownership; the heartbeat cannot resurrect', () {
      final tor = _kt('TorCore.kt');
      expect(tor, contains('fun markerToken(context: Context): String?'));
      expect(tor, contains('fun deleteMarkerIfOwned(context: Context, token: String): Boolean'));
      final del = _region(tor, 'fun deleteMarkerIfOwned', 'fun markerHeartbeatAgeMs');
      expect(del, contains('markerToken(context) == token'));
      // Host: destroyed flag set FIRST in onDestroy, the
      // delete is the token-checked one, and the heartbeat
      // re-checks the flag immediately before each stamp.
      final host = _region(tor, 'class TorHostService', 'private fun request()');
      expect(host, contains('@Volatile private var destroyed = false'));
      final onDestroy = _region(tor, 'override fun onDestroy()', 'private fun request()');
      expect(onDestroy.indexOf('destroyed = true'),
          lessThan(onDestroy.indexOf('TorCore.deleteMarkerIfOwned')));
      expect(onDestroy, contains('TorCore.deleteMarkerIfOwned(this, instanceToken)'));
      expect(host, contains('if (destroyed) break'));
      expect(
        host.indexOf('if (destroyed) break'),
        lessThan(host.indexOf('TorCore.writeMarker(this, instanceToken)', host.indexOf('heartbeat = Thread'))),
      );
    });
  });

  group('build2172_fix3 R3-7 entry stop/generation window (source locks)', () {
    test('capture-before-stop, expect exactly +1, in both entries', () {
      final jc = _kt('WarpJniCore.kt');
      for (final entry in ['fun start(context: Context', 'fun connectMasque(']) {
        final region = _region(
            jc, entry, entry.startsWith('fun start') ? 'fun connectMasque(' : 'private fun carrierLabel');
        expect(region, contains('val genBefore = currentGen()'));
        expect(
          region.indexOf('val genBefore = currentGen()'),
          // The entry stop CALL (not the word in comments):
          // a line whose only content is the call.
          lessThan(region.indexOf('\n        stop()\n')),
          reason: '$entry captures before its entry stop',
        );
        expect(region, contains('!= genBefore + 1'));
        expect(region, contains('"the connect was stopped"'));
      }
      // bringUp runs on the caller's verified generation.
      final ladder = _region(jc, 'fun connectMasque(', 'private fun carrierLabel');
      expect(ladder, contains('expectedGen = ladderGen'));
      final bringUp = _region(jc, 'private fun bringUp(', 'private fun bringUpBudgetMs');
      expect(bringUp, contains('val gen = if (expectedGen >= 0) expectedGen else currentGen()'));
    });
  });

  group('build2172_fix3 R3-8 refusal is walk-fatal (source lock)', () {
    test('connect() breaks on the refusal instead of advancing attempts', () {
      final controller = _dart('lib/tor/tor_controller.dart');
      final walk = _region(controller, 'Future<void> connect() async', 'Future<void> _attempt(');
      expect(walk, contains('e.message.contains(torStopTimeoutToken)'));
      // The break is inside the per-attempt catch, BEFORE
      // the stop-and-advance tail.
      final catchAt = walk.indexOf('e.message.contains(torStopTimeoutToken)');
      expect(walk.indexOf('break;', catchAt),
          lessThan(walk.indexOf('await TorPlatform.stop();', catchAt)));
      // The refusal still surfaces end-to-end: the walk's
      // failure is thrown after the loop and lands in
      // _lastError via the StateError arm.
      expect(walk, contains("throw failure ?? StateError('Tor did not connect.')"));
      expect(walk, contains('_lastError = e.message'));
    });
  });

  group('build2172_fix3 R3-9 TunDns tightened shapes (source locks)', () {
    test('"::" and leading-zero IPv4 are rejected; the claim names its seam',
        () {
      final svc = _kt('XrayVpnService.kt');
      final tun = _region(svc, 'object TunDns', 'class TorDnsForwarder');
      expect(tun, contains('if (s == "::") return false'));
      expect(tun, contains('(part.length == 1 || !part.startsWith("0"))'));
      // The header no longer claims a file-wide invariant:
      // it names the guarded seam (startSocksTunnel) and
      // states startTunnel/startWarpTunnel are NOT guarded
      // by this plan (their behaviour unchanged this round).
      final header = _region(svc, 'Build 2172 fix2 (NB-3/NB-10) + fix3 (R3-9)', 'object TunDns');
      expect(header, contains('startSocksTunnel'));
      expect(header, contains('startWarpTunnel'));
      expect(header, contains('does\n * NOT guard them'));
    });
  });

  group('build2172_fix3 R3-10 IdentityFlight bounds (source locks)', () {
    test('waiters await with the identity budget; the owner returns the '
        'published result', () {
      final jc = _kt('WarpJniCore.kt');
      final open = _region(jc, 'private fun openIdentityLocked(', '// ── settings');
      // Bounded waiter await + flight-clearing fallback.
      expect(open, contains('val finished = myFlight.done.await('));
      expect(open, contains('java.util.concurrent.TimeUnit.MILLISECONDS'));
      expect(open, contains('"the identity open did not finish within "'));
      // A non-Exception Error becomes a NAMED Err, and the
      // return is the finally-published result — opened!!
      // (the NPE mask) is gone.
      expect(open, contains('catch (e: Error)'));
      expect(open, contains('"the identity open failed: \${e.javaClass.simpleName}"'));
      expect(open, isNot(contains('return opened!!')));
      expect(open, contains('return myFlight.result'));
    });
  });
}
