// Build 2190 — owner device report (v2189, POCO X6 Pro):
// «وسط dpi موبایل یهو خود امبر وصل میشه همه failed میشه»
// — mid-DPI-Lab-run Ember connected by itself and every
// remaining strategy then failed.
//
// Diagnosis (source, pre-fix): the Lab stand-down covered
// only the real-check phase (_labRealCheckActive). During
// the sweep the poll tick's supervision (watchdog,
// adaptive/stall/priority failover, drop handling),
// refreshState adoption, a pre-armed auto-reconnect
// countdown, and the shell's network-change auto-connect
// (the real-check sessions themselves flip the network
// identity) all stayed live — any could land a connect
// mid-run, after which remaining candidates measured the
// churn (tunnel stop/start, zapret/sidecar reaping) and
// graded failed. The real-check phase's own brief
// per-candidate connects were also unannounced, and a
// user connect during the phase silently no-oped against
// the phase's `connecting` flag.
//
// Fix locked here (source shape, head-anchored and
// sequence-chained like the 2189/2190 proof locks): the
// stand-down covers the WHOLE run (_dpiLabRunning) at the
// poll/refresh/tick entry points; auto-reconnect defers
// (re-arms, attempt unspent); shell auto-connect and
// pause-resume stand down/defer; an explicit user
// connect/switch cancels the run cleanly (journal line,
// remaining strategies not-tested, a verdict landing
// after the cancel dropped — never recorded as failed,
// unverified not-run grades kept); a cancelled run's
// closing line is a stopped line, never a network
// verdict.
//
// Build 2192 (owner device verdict): the real check no
// longer borrows/opens TUN at all — each candidate is
// graded by a throwaway-core socksPathFetch, the phase
// stamps no `connecting`, disconnects nothing and
// restores nothing, and a foreign VPN transport refuses
// the phase. Locks that pinned the borrow/restore/
// test-session mechanics are REPLACED below (each marked
// 'PIN REPLACED/UPDATED by build 2192') with locks
// pinning that guarantee; the sweep stand-down fortress
// (marker, cancel-on-user-connect, adoption/supervision
// guards) is unchanged and stays at full strictness.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _src(String rel) => File(rel).readAsStringSync();

const _controllerPath = 'lib/xray/xray_controller.dart';
const _shellPath = 'lib/ui/ember/ember_shell.dart';
const _pagePath = 'lib/ui/ember/dpi_lab_page.dart';

/// Nesting-aware comment strip (2189 lock precedent):
/// commented-out code can never satisfy a shape lock.
String _code(String src) {
  final out = StringBuffer();
  var depth = 0;
  var i = 0;
  while (i < src.length) {
    if (depth > 0) {
      if (src.startsWith('/*', i)) {
        depth++;
        i += 2;
      } else if (src.startsWith('*/', i)) {
        depth--;
        i += 2;
      } else {
        if (src[i] == '\n') out.write('\n');
        i++;
      }
    } else if (src.startsWith('/*', i)) {
      depth = 1;
      i += 2;
    } else if (src.startsWith('//', i)) {
      while (i < src.length && src[i] != '\n') {
        i++;
      }
    } else if (src[i] == '"' || src[i] == "'") {
      final quote = src[i];
      final triple = src.startsWith(quote * 3, i);
      final end = triple ? quote * 3 : quote;
      var j = i + end.length;
      while (j < src.length) {
        if (!triple && src[j] == '\\') {
          j += 2;
          continue;
        }
        if (src.startsWith(end, j)) {
          j += end.length;
          break;
        }
        if (!triple && src[j] == '\n') break;
        j++;
      }
      out.write(src.substring(i, j));
      i = j;
    } else {
      out.write(src[i]);
      i++;
    }
  }
  return out.toString();
}

String _flat(String src) => _code(src).replaceAll(RegExp(r'\s+'), ' ');

String _region(String src, String start, String end) {
  final code = _code(src);
  final at = code.indexOf(start);
  if (at < 0) throw StateError('missing $start');
  final until = code.indexOf(end, at);
  if (until <= at) throw StateError('missing $end after $start');
  return code.substring(at, until).replaceAll(RegExp(r'\s+'), ' ');
}

int _count(String region, String needle) => needle.allMatches(region).length;

void _before(String region, String first, String second) {
  final a = region.indexOf(first);
  final b = region.indexOf(second);
  expect(a, greaterThanOrEqualTo(0), reason: 'missing: $first');
  expect(b, greaterThan(a), reason: '$first must precede $second');
}

void main() {
  final controller = _src(_controllerPath);
  final flat = _flat(controller);

  group('2190 Lab-connect — whole-run stand-down', () {
    test('the run-active flag and cancel latch are exposed', () {
      expect(flat, contains('bool get dpiLabRunActive => _dpiLabRunning;'));
      expect(
        flat,
        contains(
          'bool get dpiLabRunCancelledByConnect => '
          '_dpiLabCancelRequested;',
        ),
      );
    });

    test('poll tick stands down for the whole run, before '
        'any supervision', () {
      final poll = _region(
        controller,
        'Future<void> _pollTick()',
        'Future<void> _adaptiveTick(',
      );
      expect(
        poll,
        contains(
          'if (_dpiLabRunning || _labRealCheckActive) { '
          'if (_dpiLabRunning && !_labRealPhaseOpen &&',
        ),
      );
      // LC-2/LC-4/LC2-2: head guard + sweep and phase
      // notification-stop detection + two sidecar
      // post-await re-checks —
      // deleting any fails the count.
      // LC2-2: + phase native-stop detection;
      // LC3-2: + shade-stop sequence discriminator.
      // LC4-2: + failed-snapshot adoption.
      // Build 2191 (SA-1): the LC2-1 marker heartbeat
      // LEFT the poll (it never ticks during a
      // disconnected sweep) for the run-owned timer —
      // count drops by its one guard, and the poll
      // must never re-acquire the heartbeat.
      expect(_count(poll, '_dpiLabRunning'), 7);
      expect(poll, isNot(contains('AndroidCore.setDpiLabRunning')));
      expect(poll, isNot(contains('_labMarkerHeartbeat')));
      _before(
        poll,
        'if (_dpiLabRunning || _labRealCheckActive)',
        'unawaited(_watchdogTick(sample));',
      );
      _before(
        poll,
        'if (_dpiLabRunning || _labRealCheckActive)',
        '_onUnexpectedDrop(droppedId);',
      );
    });

    test('refreshState adoption stands down for the whole '
        'run, before proof scheduling', () {
      final refresh = _region(
        controller,
        'Future<void> refreshState()',
        'Future<void> _pollStats()',
      );
      expect(
        refresh,
        contains(
          'if (_dpiLabRunning || _labRealCheckActive) { '
          'notifyListeners(); return; }',
        ),
      );
      _before(
        refresh,
        'if (_dpiLabRunning || _labRealCheckActive)',
        '_scheduleAdoptionProof();',
      );
    });

    test('every watcher tick guards on the run flag at '
        'its head', () {
      final adaptive = _region(
        controller,
        'Future<void> _adaptiveTick(',
        'void _handOverToReconnect(',
      );
      expect(
        adaptive,
        contains(
          'if (!settings.adaptiveFailover || _dpiLabRunning || '
          '!state.running ||',
        ),
      );
      final watchdog = _region(
        controller,
        'Future<void> _watchdogTick(',
        'void _resetWatchdogBases()',
      );
      expect(
        watchdog,
        contains(
          'if (!settings.stallWatchdog) return; '
          'if (_dpiLabRunning) return;',
        ),
      );
      final stall = _region(
        controller,
        'Future<void> _stallFailoverTick(',
        'Future<void> _priorityRecoveryTick2162()',
      );
      expect(
        stall,
        contains(
          'if (_dpiLabRunning) return; '
          'if (!sample.running || connecting || _switchBusy) '
          'return;',
        ),
      );
      final priority = _region(
        controller,
        'Future<void> _priorityRecoveryTick2162()',
        'Future<void> _watchdogTick(',
      );
      expect(
        priority,
        contains(
          'if (!settings.adaptiveFailover || _dpiLabRunning || '
          '!state.running ||',
        ),
      );
      final handover = _region(
        controller,
        'void _handOverToReconnect(',
        'void _cancelReconnectTimer()',
      );
      expect(
        handover,
        contains(
          'void _handOverToReconnect(String profileId, '
          'String giveUpNotice) { '
          'if (_dpiLabRunning) return;',
        ),
      );
      final drop = _region(
        controller,
        'void _onUnexpectedDrop(',
        'void _scheduleReconnect()',
      );
      expect(
        drop,
        contains(
          'void _onUnexpectedDrop(String droppedProfileId) { '
          'if (_dpiLabRunning) return; '
          'if (connecting || _switchBusy) return;',
        ),
      );
    });

    test('auto-reconnect defers during a run: countdown '
        're-arms, attempt unspent, journaled once', () {
      final attempt = _region(
        controller,
        'Future<void> _attemptReconnect(',
        'void _noteRetryFailed()',
      );
      expect(
        attempt,
        contains(
          'Future<void> _attemptReconnect(int gen) async { '
          'if (_dpiLabRunning) { '
          '_deferReconnectForLabRun(); return; }',
        ),
      );
      // The deferral returns before the attempt is charged.
      _before(
        attempt,
        '_deferReconnectForLabRun(); return; }',
        '_reconnectAttempts++;',
      );
      final defer = _region(
        controller,
        'void _deferReconnectForLabRun()',
        'Future<void> _attemptReconnect(',
      );
      expect(
        defer,
        contains(
          'if (!_labReconnectDeferJournaled) { '
          '_labReconnectDeferJournaled = true;',
        ),
      );
      expect(
        defer,
        contains(
          "'Auto-reconnect is waiting for the DPI Lab run ' "
          "'to finish — it will retry after the run.'",
        ),
      );
      _before(
        defer,
        '_labReconnectDeferJournaled = true;',
        '_scheduleReconnect();',
      );
    });

    test('shell auto-connect and pause-resume stand down '
        'or defer during a run', () {
      final shell = _src(_shellPath);
      final network = _region(
        shell,
        'Future<void> _handleNetworkInner(',
        'Future<void> _autoConnect()',
      );
      expect(
        network,
        contains(
          'if (!s.emberAutoConnect || _xray.dpiLabRunActive || '
          '_anyEngineActive ||',
        ),
      );
      final auto = _region(
        shell,
        'Future<void> _autoConnectInner()',
        'Future<void> _notificationRotate()',
      );
      expect(
        auto,
        contains(
          'if (!mounted || _xray.dpiLabRunActive || '
          '_anyEngineActive ||',
        ),
      );
      final pause = _region(
        shell,
        'void _onPauseTimer()',
        'void _resumePause(',
      );
      expect(
        pause,
        contains(
          'void _onPauseTimer() { '
          'if (_xray.dpiLabRunActive) { '
          '_resumeAt = DateTime.now()'
          '.add(const Duration(seconds: 30)); '
          '_pauseTimer = Timer(const Duration(seconds: 30), '
          '_onPauseTimer); return; }',
        ),
      );
    });
  });

  group('2190 Lab-connect — user connect cancels cleanly', () {
    test('the cancel helper is idempotent per run and '
        'journals the not-tested honesty line', () {
      final helper = _region(
        controller,
        'void _cancelDpiLabRunForConnect({',
        'String get connectedProfileId',
      );
      expect(
        helper,
        contains(
          'if (!_dpiLabRunning || _dpiLabCancelRequested) { '
          'return; } _dpiLabCancelRequested = true;',
        ),
      );
      expect(
        helper,
        contains(
          "'DPI Lab run cancelled — a connect or stop was ' "
          "'started while it was running. The strategies ' "
          "'not yet tested were not tested; nothing after ' "
          "'this point is a verdict.'",
        ),
      );
    });

    test('connect(): auto walk suppressed, user connect '
        'cancels and takes over the phase flag, before the '
        're-entry guard', () {
      final connect = _region(
        controller,
        'Future<void> connect({',
        'Future<void> rememberWinnerForNetwork(',
      );
      expect(
        connect,
        contains(
          'if (_dpiLabRunning && !labRestoreDial) { '
          'if (groupWalk) return; '
          'await cancelDpiLabRunForUserAction(); }',
        ),
      );
      _before(
        connect,
        'await cancelDpiLabRunForUserAction();',
        'if (connecting) return;',
      );
    });

    test('connectWarp and connectWireGuard cancel the run '
        'the same way', () {
      final warp = _region(
        controller,
        'Future<void> connectWarp({',
        'Future<void> connectWireGuardWithFallback(',
      );
      expect(
        warp,
        contains(
          'if (_dpiLabRunning) { '
          "if (automatic) throw StateError('lab-stand-down'); "
          'await cancelDpiLabRunForUserAction(); }',
        ),
      );
      _before(
        warp,
        'await cancelDpiLabRunForUserAction();',
        'if (connecting) return;',
      );
      final wg = _region(
        controller,
        'Future<void> connectWireGuardWithFallback(',
        'Future<bool> switchServer(',
      );
      expect(
        wg,
        contains(
          'if (_dpiLabRunning && !labRestoreDial) { '
          "if (automatic) throw StateError('lab-stand-down'); "
          'await cancelDpiLabRunForUserAction(); }',
        ),
      );
      _before(
        wg,
        'await cancelDpiLabRunForUserAction();',
        'if (connecting) return;',
      );
    });

    test('a user switch cancels only when it will run; '
        'select cancels before switching', () {
      final switchServer = _region(
        controller,
        'Future<bool> switchServer(',
        'Future<void> _switchOrConnect(',
      );
      // LC-5: the cancel sits at the rotation, below
      // every refusal (busy / connectable / sidecar /
      // live-session / seamless / gateway / zapret).
      _before(
        switchServer,
        "_noteSwitchRefusal('A switch is already in progress.');",
        '_cancelDpiLabRunForConnect();',
      );
      _before(
        switchServer,
        "'The switch needs a different ByeDPI hop — a full '",
        '_cancelDpiLabRunForConnect();',
      );
      // PIN UPDATED 2192 (adversarial r6): the LAN
      // restamp now sits between the cancel and the
      // rotation; the cancel still precedes the
      // rotateConfig call itself.
      _before(
        switchServer,
        '_cancelDpiLabRunForConnect();',
        'await XrayPlatform.rotateConfig(config);',
      );
      _before(
        switchServer,
        '_sessionLanStamped = true;',
        'await XrayPlatform.rotateConfig(config);',
      );
      // LC-2: an automatic switch stands down instead.
      expect(
        switchServer,
        contains(
          'if (_dpiLabRunning) { if (automatic) { '
          '_noteSwitchRefusal(',
        ),
      );
      final select = _region(
        controller,
        'void select(Profile p',
        'void sortProfilesByDelay()',
      );
      expect(
        select,
        contains(
          '_cancelDpiLabRunForConnect(); '
          'unawaited(_switchOrConnect(p));',
        ),
      );
    });

    test('the run cancellation is stop OR user-connect, '
        'latched per run', () {
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      // PIN UPDATED by build 2192: progress/held state
      // resets at run start; the borrow-era latches
      // (_labCancelWasStop, _labRestoreStopRequested)
      // are deleted with the TUN borrow.
      expect(
        run,
        contains(
          '_dpiLabRunning = true; '
          "_labProgressCandidateId = ''; "
          "_labProgressPhase = ''; "
          '_labHeldCandidateIds.clear(); '
          '_labMarkerHeartbeat?.cancel(); '
          '_labMarkerHeartbeat = Timer.periodic('
          'const Duration(seconds: 60), (_) { '
          'if (!_dpiLabRunning) return; '
          'unawaited(AndroidCore.setDpiLabRunning(true, heartbeat: true)); '
          '}); '
          '_dpiLabCancelRequested = false; '
          '_labRealPhaseRefused = false; '
          '_labXrayStopSeqAtRunStart = -1; '
          '_labOtherStopSeqAtRunStart = -1; '
          '_labAwgStopSeqAtRunStart = -1; '
          '_labBridgeRunningAtRunStart = false; '
          '_labExternalActiveAtRunStart = false; '
          '_labExternalOnAtRunStart = false; '
          '_labVpnTransportAtRunStart = false; '
          '_labRunningAtRunStart = false; '
          '_labPausedAtRunStart = false; '
          '_labSinceMsAtRunStart = 0; '
          '_labForeignTransportAtRunStart = false; '
          // Round 10 identity baselines reset too.
          "_labTransportIdentityAtRunStart = ''; "
          "_labExternalOnIdentityAtRunStart = ''; "
          '_labExternalStatesAtRunStart = const {}; '
          '_labKillSwitchHeldAtRunStart = false; '
          '_labEngineBaseline.clear(); '
          '_labReconnectDeferJournaled = false; '
          'try { final freshDeadline = ',
        ),
      );
      // PIN REPLACED by build 2192: the deleted
      // borrow/restore/test-session fields stay deleted
      // controller-wide — resurrecting any of them (the
      // borrow machinery's state) breaks here.
      for (final deleted in [
        '_labBorrowDisconnect',
        '_labCancelWasStop',
        '_labRestoreStopRequested',
        '_labTestSessionSinceMs',
        '_labTestSessionGen',
        '_labRealRestoreProfileId',
        '_labRealPhaseGen',
        '_labSnapshotEnginePresent',
      ]) {
        expect(flat, isNot(contains(deleted)), reason: deleted);
      }
      expect(
        run,
        contains(
          'isCancelled: () => _dpiLabCancelRequested || '
          '(isCancelled?.call() ?? false),',
        ),
      );
    });

    test('a verdict landing after the cancel is dropped, '
        'never recorded; unverified not-run grades kept', () {
      final guarded = _region(
        controller,
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
        'Map<String, DpiLabSavedResult> dpiLabSavedFor(',
      );
      // LC-4: effective cancellation (owner stop OR
      // connect/stop latch), not the latch alone.
      expect(
        guarded,
        contains(
          'if ((isCancelled?.call() ?? false) && '
          'r.verdict != DpiLabVerdict.unverified) { '
          'droppedAfterCancel.add(r.candidate.id); return; }',
        ),
      );
      // The drop precedes the book record and the journal.
      _before(
        guarded,
        'droppedAfterCancel.add(r.candidate.id); return; }',
        'dpiLabResults.record(',
      );
      // The returned list is filtered the same way.
      expect(
        guarded,
        contains(
          'final results = [ for (final r in rawResults) '
          'if (!droppedAfterCancel.contains(r.candidate.id)) '
          'r, ];',
        ),
      );
    });

    test('a cancelled run closes with a stopped line, '
        'never a network verdict', () {
      final guarded = _region(
        controller,
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
        'Map<String, DpiLabSavedResult> dpiLabSavedFor(',
      );
      // LC-6: unverified (never-ran) grades do not count
      // as tested; a cancel during the final check still
      // closes stopped at full result count.
      expect(
        guarded,
        contains(
          'final testedCount = results '
          '.where((r) => r.verdict != '
          'DpiLabVerdict.unverified) .length; '
          'if ((cancelled || phaseRefused) && '
          'testedCount < sweepCount) {',
        ),
      );
      expect(
        guarded,
        contains(
          "'DPI Lab run stopped: \$testedCount of ' "
          "'\$sweepCount strategies were tested; the ' "
          "'rest were not tested.'",
        ),
      );
      _before(
        guarded,
        'if ((cancelled || phaseRefused) && '
            'testedCount < sweepCount)',
        "'DPI Lab: no strategy carried traffic on this '",
      );
    });

    test('the Lab page marks a connect-cancelled run '
        'stopped, not complete', () {
      final page = _flat(_src(_pagePath));
      // LC-6: full count + an unverified grade is stopped.
      // PIN UPDATED by build 2192: the page's any()
      // calls lost their trailing-comma formatting;
      // the stopped semantics are unchanged.
      expect(
        page,
        contains(
          '_stoppedRun = ((_stop || '
          'xray.dpiLabRunCancelledByConnect || '
          'xray.dpiLabRealPhaseRefused) && '
          '(results.length < _runOrder.length || '
          'results.any( (r) => r.verdict == '
          'DpiLabVerdict.unverified, ))) || '
          '(results.any((r) => r.verdict == '
          'DpiLabVerdict.unverified) && '
          '!results.any((r) => r.verdict == '
          'DpiLabVerdict.works));',
        ),
      );
    });
  });

  group('2190 Lab-connect — real-check phase never '
      'borrows TUN (2192)', () {
    // PIN REPLACED by build 2192: there are no brief
    // connects to announce — the phase opens no TUN,
    // stamps no `connecting`, disconnects nothing, and
    // journals that the VPN stays exactly as it is.
    test('the real-check phase announces the VPN stays '
        'exactly as it is and stamps nothing', () {
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      expect(
        begin,
        contains(
          '_labRealPhaseOpen = true; '
          '_labRealCheckActive = true; diagnostics.add( '
          "'dpilab', 'DPI Lab real checks: each strategy "
          "that passed will ' 'now load a real page "
          "through its own test core. ' 'The VPN stays "
          "exactly as it is.', ); notifyListeners(); "
          'return true;',
        ),
      );
      for (final banned in [
        'connecting',
        'disconnect(',
        '_stopTunnel',
        'XrayPlatform.setOn',
        'connect(',
      ]) {
        expect(begin, isNot(contains(banned)), reason: banned);
      }
    });

    // PIN REPLACED by build 2192: nothing was borrowed,
    // so endRealPathPhase restores nothing — its whole
    // body is the no-op guard, stopping the zapret
    // proxy only while no live session owns it (before
    // the flags clear, so no orphaned desync proxy
    // outlives the phase), then clearing the phase
    // flags/progress/held set. Any dial, tunnel stop
    // or `connecting` touch reappearing here breaks
    // the exact-body pin and the banned-shape pins;
    // the zapret stop is the body's one await.
    // PIN UPDATED 2192 (adversarial r4): the stop is
    // ownership AND not-connecting guarded
    // (_sessionZapretStrategy.isEmpty &&
    // !connecting) — a session mid-connect
    // through the proxy keeps it; `connecting` is
    // read, never stamped, so the banned shapes are
    // the stamps.
    test('end phase restores nothing: stops unowned '
        'zapret, clears flags, progress and held', () {
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      expect(
        end,
        contains(
          'Future<void> endRealPathPhase() async { '
          'if (!_labRealPhaseOpen) return; '
          'if (_sessionZapretStrategy.isEmpty && '
          '!connecting) { try { '
          'await ZapretPlatform.stop(); } catch (_) { '
          '} } '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false; '
          "_labProgressCandidateId = ''; "
          "_labProgressPhase = ''; "
          '_labHeldCandidateIds.clear(); '
          'notifyListeners(); }',
        ),
      );
      expect(_count(end, 'await '), 1);
      expect(_count(end, 'ZapretPlatform.stop()'), 1);
      for (final banned in [
        'select(',
        'connect(',
        'disconnect(',
        '_stopTunnel',
        'XrayPlatform.setOn',
        '_labRestoreDial',
        'connecting = true',
        'connecting = false',
      ]) {
        expect(end, isNot(contains(banned)), reason: banned);
      }
    });

    // PIN REPLACED by build 2192: a cancelled check
    // tears down nothing (there is no test session) —
    // it drops its verdict at every cancel check, and
    // a throwaway core that would not start grades
    // could-not-run (null), never a candidate failure.
    // PIN UPDATED 2192 (adversarial r4): after the
    // fetch the run fingerprint is re-validated
    // before judging (a network switch during the
    // fetch grades unverified), and the finally zap
    // release is ownership AND not-connecting
    // guarded; `connecting` is read, never stamped.
    test('a cancelled check drops its verdict and tears '
        'down no session; core-start failure is '
        'unverified', () {
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      expect(
        check,
        contains(
          'Future<RealPathOutcome?> realPathCheck('
          'Profile shaped) async { '
          'if (!_labRealPhaseOpen || '
          '_dpiLabCancelRequested) return null;',
        ),
      );
      // Cancel after the pin awaits, before the config
      // is built or any fetch runs.
      expect(
        check,
        contains(
          'if (_dpiLabCancelRequested) return null; '
          'final String config;',
        ),
      );
      // Cancel after the fetch drops the verdict before
      // it is judged; PIN UPDATED 2192 (adversarial
      // r4): fingerprint re-validated post-fetch, then
      // core-start failure is null.
      expect(
        check,
        contains(
          'if (_dpiLabCancelRequested) return null; '
          'await refreshNetworkFingerprint(); '
          // PIN UPDATED 2192 (adversarial r5): post-fetch
          // transport sample + empty-fp null — a foreign
          // VPN landing (or unreadable sample / empty
          // fingerprint) during the fetch grades
          // unverified, never a verdict.
          'final postSample = await _labStateSample(); '
          'if (networkFp.isEmpty || '
          'networkFp != _dpiLabRunFp || '
          '_labSampleFailed(postSample) || '
          '(postSample.vpnTransportUp && '
          '!postSample.running && '
          '!postSample.bridgeRunning)) { '
          "diagnostics.add( 'dpilab', 'The real check "
          "ran across a network change, so ' "
          "'the candidate stays unverified.', "
          'ok: false, ); return null; } '
          "if (r == null || r.error == 'core') { "
          "diagnostics.add( 'dpilab', 'The real check "
          "could not run: the test core ' 'did not "
          "start.', ok: false, ); return null; }",
        ),
      );
      // A fetch failure journals its stage and fails;
      // only a completed fetch passes.
      expect(
        check,
        contains(
          'if (!r.ok) { diagnostics.add( '
          "'dpilab', 'The real check fetch failed at "
          "the \${r.error} ' 'stage (\${r.bytes} bytes, "
          "status \${r.status}).', ok: false, ); "
          'return RealPathOutcome.fail(r.error); } '
          'return RealPathOutcome.pass(r.ms);',
        ),
      );
      expect(_count(check, 'XrayPlatform.socksPathFetch('), 1);
      for (final banned in [
        '_stopTunnel',
        'XrayPlatform.setOn',
        'XrayPlatform.realPathFetch',
        'disconnect(',
        'connecting = true',
        'connecting = false',
      ]) {
        expect(check, isNot(contains(banned)), reason: banned);
      }
    });

    test('pubspec is 2.2.0+2192', () {
      expect(_src('pubspec.yaml'), contains('version: 2.2.0+2192'));
    });
  });

  group('2190 Lab-connect round 2 — LC-1..LC-8', () {
    final shell = _src(_shellPath);
    final shellFlat = _flat(shell);

    test('LC-1: one shell gate for every engine toggle; '
        'automatic stands down, user cancels', () {
      final gate = _region(
        shell,
        'Future<bool> _labGateForEngineAction(',
        'Future<void> _toggleForMode(',
      );
      expect(
        gate,
        contains(
          'if (!_xray.dpiLabRunActive) return true; '
          'if (automatic) return false; '
          'await _xray.cancelDpiLabRunForUserAction(); '
          'return true;',
        ),
      );
      final toggle = _region(
        shell,
        'Future<void> _toggleForMode(',
        'bool get _anyEngineActive',
      );
      _before(
        toggle,
        'if (!await _labGateForEngineAction(automatic: automatic)) return;',
        'switch (m) {',
      );
      // Every mode dispatches behind the gate.
      for (final call in [
        'return _toggleMozilla(context);',
        'return _toggleXray(context);',
        'return _togglePsiphon(context);',
        'return _toggleLantern(context);',
        'return _toggleOpenVpn(context);',
        'return _toggleWireGuard(context);',
        'return _toggleAether(context, _warp);',
        'return _toggleAether(context, _masque);',
        'return _toggleUr(context);',
      ]) {
        expect(toggle, contains(call), reason: call);
      }
    });

    test('LC-1: chain, emergency, resume, unlock replay '
        'pass the gate with the right automatic flag', () {
      final chain = _region(
        shell,
        'Future<void> _connectWithChain(',
        'Future<void> _recordXrayWinnerDelayed()',
      );
      // Entry gate + per-step re-gate.
      expect(
        _count(
          chain,
          'if (!await _labGateForEngineAction(automatic: automatic)) return;',
        ),
        2,
      );
      _before(
        chain,
        '_labGateForEngineAction(automatic: automatic)',
        'await _tryConnectMode(m, automatic: automatic);',
      );
      final emergency = _region(
        shell,
        'Future<void> _runEmergencyInner()',
        'Future<bool> _labGateForEngineAction(',
      );
      _before(
        emergency,
        'await _xray.cancelDpiLabRunForUserAction();',
        'final winner = await runEmergencyWalk(',
      );
      // Automatic origins are marked automatic.
      expect(
        shellFlat,
        contains('await _connectWithChain(context, automatic: true);'),
      );
      expect(
        shellFlat,
        contains('await _toggleForMode(context, mode, automatic: true);'),
      );
      expect(
        shellFlat,
        contains('_ensureModeOn(context, resumeMode, automatic: true)'),
      );
      expect(shellFlat, contains('_ensureModeOn(context, m, automatic: true)'));
      // Scheduled resume defers during a run (re-arms).
      final ensure = _region(
        shell,
        'Future<void> _ensureModeOn(',
        'Future<void> _ensureModeOff(',
      );
      expect(
        ensure,
        contains(
          'if (automatic && _xray.dpiLabRunActive) { '
          '_pausedMode = m;',
        ),
      );
      _before(
        ensure,
        'if (automatic && _xray.dpiLabRunActive)',
        'await _toggleForMode(context, m, automatic: automatic);',
      );
      // User Resume-now is not swallowed by the phase.
      final resume = _region(
        shell,
        'void _resumePause(',
        'void _cancelPause()',
      );
      expect(
        resume,
        contains(
          'if ((_anyEngineActive || _anyEngineConnecting) && '
          '!_xray.dpiLabRunActive) { return; }',
        ),
      );
    });

    test('LC-1/LC-4: stopXray and disconnectMode cancel; '
        'the controller hook vetoes and waits out restore', () {
      final stopXray = _region(
        shell,
        'Future<void> stopXray()',
        'bool _showVpnDenied(',
      );
      _before(
        stopXray,
        'await _xray.cancelDpiLabRunForUserAction();',
        'await _xray.disconnect();',
      );
      final disconnectMode = _region(
        shell,
        'Future<bool> _disconnectMode(',
        'Future<void> _connectWithChain(',
      );
      _before(
        disconnectMode,
        'await _xray.cancelDpiLabRunForUserAction('
            'stopOrigin: true);',
        'switch (m) {',
      );
      final hook = _region(
        controller,
        'Future<void> cancelDpiLabRunForUserAction({',
        'String get connectedProfileId',
      );
      expect(
        hook,
        contains(
          'if (!_dpiLabRunning) return; '
          '_cancelDpiLabRunForConnect(stopOrigin: stopOrigin);',
        ),
      );
      expect(
        hook,
        contains(
          '_releaseLabPhaseConnecting(); '
          'while (_labRestoreDial) {',
        ),
      );
      expect(hook, contains('await done.future;'));
    });

    test('LC-2: watcher post-await re-checks before acting', () {
      final adaptive = _region(
        controller,
        'Future<void> _adaptiveTick(',
        'void _handOverToReconnect(',
      );
      // Probe await -> re-check -> judgement; switch
      // refusal -> re-check -> fallback connect.
      expect(_count(adaptive, 'if (_dpiLabRunning) return;'), 2);
      _before(adaptive, 'if (_dpiLabRunning) return;', '_adaptiveFails++;');
      expect(adaptive, contains('await switchServer(best, automatic: true)'));
      final watchdog = _region(
        controller,
        'Future<void> _watchdogTick(',
        'void _resetWatchdogBases()',
      );
      _before(watchdog, 'if (_dpiLabRunning) return;', '_wdProbeFails++;');
      // Escalate head (recursive post-await) + prefs await.
      expect(
        _count(watchdog, 'if (_dpiLabRunning) return;'),
        greaterThanOrEqualTo(3),
      );
      final priority = _region(
        controller,
        'Future<void> _priorityRecoveryTick2162()',
        'Future<void> _housekeepingTick2147()',
      );
      expect(
        priority,
        contains(
          'final ms = await testDelay(member); '
          'if (_dpiLabRunning) return;',
        ),
      );
      expect(priority, contains('await switchServer(member, automatic: true)'));
      expect(
        priority,
        contains('} else if (_tunnelGen == gen && !_dpiLabRunning) {'),
      );
      final stall = _region(
        controller,
        'Future<void> _stallFailoverTick(',
        'Future<void> _priorityRecoveryTick2162()',
      );
      expect(stall, contains('await switchServer(next, automatic: true);'));
      // Reconnect: stop await window defers un-charged.
      final attempt = _region(
        controller,
        'Future<void> _attemptReconnect(',
        'void _noteRetryFailed()',
      );
      expect(
        attempt,
        contains(
          'if (state.running) await _stopTunnel(); '
          'if (_dpiLabRunning) { _reconnectAttempts--; '
          '_deferReconnectForLabRun(); return; }',
        ),
      );
      _before(
        attempt,
        '_deferReconnectForLabRun(); return; }',
        'await connect(groupWalk: true);',
      );
    });

    // PIN REPLACED by build 2192: begin no longer
    // borrows, so there is no post-borrow abort chain
    // and no `connecting` stamp to own — every refusal
    // (already open/cancelled, unreadable state, native
    // stop advanced, foreign VPN transport, cancel
    // landing during the sample) returns false with
    // the refused flag set, before the phase opens.
    test('LC-3: begin-phase refusals, no connecting '
        'stamp; restore-dial user actions wait, never '
        'swallow', () {
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      expect(
        begin,
        contains(
          'Future<bool> beginRealPathPhase() async { '
          'if (_labRealPhaseOpen || '
          '_dpiLabCancelRequested) { '
          '_labRealPhaseRefused = true; '
          'return false; } '
          'final sample = await _labStateSample(); '
          'if (_labSampleFailed(sample)) { '
          '_labRealPhaseRefused = true;',
        ),
      );
      expect(
        begin,
        contains(
          'if (_labNativeStopAdvanced(sample)) { '
          '_cancelDpiLabRunForConnect(stopOrigin: true); '
          '_labRealPhaseRefused = true; '
          'return false; }',
        ),
      );
      // Foreign VPN: transport up with no Ember Xray/
      // Bridge session owning it — probes would ride
      // it and grade the wrong network. No external-
      // engine or baseline exemption: any such
      // transport is foreign for grading.
      expect(
        begin,
        contains(
          'if (sample.vpnTransportUp && '
          '!sample.running && '
          '!sample.bridgeRunning) { '
          '_labRealPhaseRefused = true;',
        ),
      );
      _before(
        begin,
        'if (sample.vpnTransportUp &&',
        '_labRealPhaseOpen = true;',
      );
      // PIN UPDATED 2192 (adversarial r4): the final
      // re-check also refuses an EMPTY run fingerprint.
      expect(
        begin,
        contains(
          'if (_dpiLabCancelRequested || '
          '_dpiLabRunFp.isEmpty) { '
          '_labRealPhaseRefused = true; '
          'return false; } '
          '_labRealPhaseOpen = true; '
          '_labRealCheckActive = true;',
        ),
      );
      for (final banned in [
        'connecting',
        'disconnect(',
        '_stopTunnel',
        'XrayPlatform.setOn',
        '_labBorrowDisconnect',
        'externalActive',
        'labExternalEngineActive',
        '_labEngineBaseline',
      ]) {
        expect(begin, isNot(contains(banned)), reason: banned);
      }
      final release = _region(
        controller,
        'void _releaseLabPhaseConnecting()',
        'Future<void> cancelDpiLabRunForUserAction({',
      );
      expect(
        release,
        contains(
          'if (_labPhaseOwnsConnecting) { '
          '_labPhaseOwnsConnecting = false; '
          'connecting = false; }',
        ),
      );
      final select = _region(
        controller,
        'void select(Profile p',
        'void sortProfilesByDelay()',
      );
      expect(
        select,
        contains(
          'if (!labRestoreDial && _labRestoreDial && '
          '_dpiLabRunning) {',
        ),
      );
      expect(
        select,
        contains('unawaited(done.future.then((_) => select(p)));'),
      );
      // Phase tap takeover.
      expect(
        select,
        contains(
          'if (_dpiLabRunning && _labRealPhaseOpen && '
          '!_labRestoreDial && '
          'p.id != _connectedProfileId) { '
          '_cancelDpiLabRunForConnect(); '
          '_releaseLabPhaseConnecting(); '
          'unawaited(_switchOrConnect(p)); return; }',
        ),
      );
      final switchOrConnect = _region(
        controller,
        'Future<void> _switchOrConnect(',
        'Future<void> connect({',
      );
      expect(
        switchOrConnect,
        contains(
          'if (_labRestoreDial && _dpiLabRunning) { '
          'await cancelDpiLabRunForUserAction(); '
          'gen = _tunnelGen;',
        ),
      );
    });

    test('LC-4: disconnect is a cancel; notification stop '
        'and zap release ownership', () {
      final disconnect = _region(
        controller,
        'Future<void> disconnect({',
        'void _consumePendingChainExit()',
      );
      // LC2-2: origin token, not the global flags.
      expect(
        disconnect,
        contains(
          'final labInternalStop = '
          'labInternalStopToken != null && '
          'identical(labInternalStopToken, '
          '_labInternalStopToken);',
        ),
      );
      expect(
        disconnect,
        contains(
          'if (_dpiLabRunning && !labInternalStop && '
          '!labAutomatic) { '
          '_cancelDpiLabRunForConnect(stopOrigin: true);',
        ),
      );
      _before(
        disconnect,
        '_cancelDpiLabRunForConnect(stopOrigin: true);',
        'await _stopTunnel();',
      );
      final poll = _region(
        controller,
        'Future<void> _pollTick()',
        'Future<void> _adaptiveTick(',
      );
      expect(
        poll,
        contains(
          'if (_dpiLabRunning && !_labRealPhaseOpen && '
          '_expectRunning && !sample.running && '
          '(sample.userStopped || sample.paused)) { '
          '_cancelDpiLabRunForConnect(stopOrigin: true); }',
        ),
      );
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      // PIN REPLACED by build 2192: the check stops no
      // tunnel — cancel drops the verdict, and the
      // only release is the zapret proxy the check
      // itself started, released even on cancel; only
      // a live session re-stamping the strategy owns
      // it and stands the release down.
      // PIN UPDATED 2192 (adversarial r4): post-fetch
      // fingerprint re-validation before judging, and
      // the finally release also stands down while a
      // session is connecting.
      expect(
        check,
        contains(
          'if (_dpiLabCancelRequested) return null; '
          'await refreshNetworkFingerprint(); '
          // PIN UPDATED 2192 (adversarial r5): post-fetch
          // transport sample + empty-fp null — a foreign
          // VPN landing (or unreadable sample / empty
          // fingerprint) during the fetch grades
          // unverified, never a verdict.
          'final postSample = await _labStateSample(); '
          'if (networkFp.isEmpty || '
          'networkFp != _dpiLabRunFp || '
          '_labSampleFailed(postSample) || '
          '(postSample.vpnTransportUp && '
          '!postSample.running && '
          '!postSample.bridgeRunning)) { '
          "diagnostics.add( 'dpilab', 'The real check "
          "ran across a network change, so ' "
          "'the candidate stays unverified.', "
          'ok: false, ); return null; } '
          "if (r == null || r.error == 'core') {",
        ),
      );
      expect(
        check,
        contains(
          '} finally { if (zapStarted && '
          '_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) { try { '
          'await ZapretPlatform.stop(); } catch (_) { '
          '} } }',
        ),
      );
      expect(check, isNot(contains('_stopTunnel')));
      expect(check, isNot(contains('XrayPlatform.setOn')));
      final guarded = _region(
        controller,
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
        'Map<String, DpiLabSavedResult> dpiLabSavedFor(',
      );
      // A pre-existing non-zap session running
      // throughout does not orphan the proxy: only
      // cancel/connecting/session-ownership stand the
      // release down (no state.running term).
      expect(
        guarded,
        contains(
          'if (_dpiLabCancelRequested || connecting || '
          '_sessionZapretStrategy.isNotEmpty) { return; } '
          'await ZapretPlatform.stop();',
        ),
      );
    });

    test('LC-7: measurement churn stands down', () {
      final network = _region(
        shell,
        'Future<void> _handleNetworkInner(',
        'Future<void> _autoConnect()',
      );
      expect(
        network,
        contains(
          'if (!_xray.dpiLabRunActive) { '
          '_xray.preselectForNetwork(id.key);',
        ),
      );
      _before(
        network,
        'if (!_xray.dpiLabRunActive)',
        'unawaited(_xray.maybeRunScheduledHealth());',
      );
      final health = _region(
        controller,
        'Future<bool> maybeRunScheduledHealth()',
        'Future<void> _runScopedHealth(',
      );
      expect(_count(health, 'if (_dpiLabRunning) return false;'), 2);
      final housekeeping = _region(
        controller,
        'Future<void> _housekeepingTick2147()',
        'Future<void> _watchdogTick(',
      );
      expect(
        housekeeping,
        contains(
          'Future<void> _housekeepingTick2147() async { '
          'if (_dpiLabRunning) return;',
        ),
      );
      expect(housekeeping, contains('if (_dpiLabRunning) break;'));
      expect(
        housekeeping,
        contains('if (!_dpiLabRunning && settings.pingSweepEnabled &&'),
      );
      final preselect = _region(
        controller,
        'bool preselectForNetwork(',
        'Future<bool> maybeRunScheduledHealth()',
      );
      expect(
        preselect,
        contains(
          '_lastNetworkKey2159 = networkKey; '
          'if (_dpiLabRunning) return false;',
        ),
      );
      final routing = _region(
        controller,
        'Future<void> applyRoutingForNetwork(',
        'Future<bool> _proofSawDownlink()',
      );
      expect(
        routing,
        contains(
          'if (!settings.routingByNetwork) return; '
          'if (_dpiLabRunning) return;',
        ),
      );
    });

    test('LC-8: finally-clears are pinned', () {
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      // PIN UPDATED by build 2192: the run finally
      // also clears the phase flags (never stuck past
      // the run, whatever threw) and progress/held.
      expect(
        run,
        contains(
          '} finally { _labMarkerHeartbeat?.cancel(); '
          '_labMarkerHeartbeat = null; '
          '_labEngineBaseline.clear(); '
          '_labExternalStatesAtRunStart = const {}; '
          '_dpiLabRunning = false; '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false; '
          "_labProgressCandidateId = ''; "
          "_labProgressPhase = ''; "
          '_labHeldCandidateIds.clear(); '
          // PIN UPDATED 2192 (adversarial r4): the
          // finally reaps the Lab's desync proxy (a
          // sweep-cancel never opens the real phase),
          // ownership AND not-connecting guarded.
          'if (_sessionZapretStrategy.isEmpty && '
          '!connecting) { try { '
          'await ZapretPlatform.stop(); } catch (_) {} } '
          'await AndroidCore.setDpiLabRunning(false); }',
        ),
      );
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      // PIN REPLACED by build 2192: end has no finally
      // (no restore to protect) — after the no-op
      // guard the unowned-zapret stop precedes the
      // clears, so the flags never clear over a live
      // orphaned proxy.
      expect(
        end,
        contains(
          'if (!_labRealPhaseOpen) return; '
          'if (_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) { try { '
          'await ZapretPlatform.stop(); } catch (_) { '
          '} } '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false; '
          "_labProgressCandidateId = ''; "
          "_labProgressPhase = ''; "
          '_labHeldCandidateIds.clear(); '
          'notifyListeners(); }',
        ),
      );
      expect(end, isNot(contains('finally')));
    });
  });

  group('2190 Lab-connect round 3 — LC2-1..LC2-7', () {
    final shell = _src(_shellPath);
    final shellFlat = _flat(shell);

    test('LC2-1: run start refuses while a connect is in '
        'flight; native marker gates widget/QS/Resume', () {
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      expect(
        run,
        contains(
          'if (connecting || _switchBusy || '
          '_reconnectAttemptInFlight || '
          '(labExternalConnectInFlight?.call() ?? false)) {',
        ),
      );
      _before(run, 'labExternalConnectInFlight', '_dpiLabRunning = true;');
      expect(run, contains('await AndroidCore.setDpiLabRunning(true);'));
      expect(run, contains('await AndroidCore.setDpiLabRunning(false);'));
      // Build 2191 (R2191-1 round 2): the external
      // legs judge a FRESH core status, forced
      // before the capture and again after the
      // settle (full chains in build2191_labgate).
      _before(
        run,
        'await AndroidCore.setDpiLabRunning(true);',
        'final freshBeforeRead = await _labBoundedRead( '
            'labFreshExternalStatus, true, freshDeadline,',
      );
      _before(
        run,
        'const Duration(milliseconds: 500));',
        'final freshAfterRead = await _labBoundedRead( '
            'labFreshExternalStatus, true, freshDeadline,',
      );
      expect(
        shellFlat,
        contains(
          '_xray.labFreshExternalStatus = '
          '() => core.refreshFresh();',
        ),
      );
      // Shell wiring: chain/emergency/bootstrap count.
      expect(
        shellFlat,
        contains(
          '_xray.labExternalConnectInFlight = () => '
          '_anyEngineConnecting || _chainRunning || '
          '_emergencyRunning || '
          'AndroidCore.automaticSetModeInFlight;',
        ),
      );
      expect(shellFlat, contains('_xray.labExternalEngineActive = () =>'));
      // Native entries stand down on the marker.
      final widget = _flat(
        _src(
          'android/app/src/main/kotlin/com/ralysnd/ember/'
          'ConnectWidget.kt',
        ),
      );
      expect(widget, contains('dpiLabRunning(context) -> openApp(context)'));
      expect(widget, contains('fun dpiLabRunning(context: Context): Boolean'));
      final tile = _flat(
        _src(
          'android/app/src/main/kotlin/com/ralysnd/ember/'
          'QuickTile.kt',
        ),
      );
      expect(tile, contains('else if (ConnectWidget.dpiLabRunning(this)) {'));
      final svc = _flat(
        _src(
          'android/app/src/main/kotlin/com/ralysnd/ember/'
          'XrayVpnService.kt',
        ),
      );
      expect(
        svc,
        contains(
          'if (ConnectWidget.dpiLabRunning(this)) { '
          'CrashLog.breadcrumb(',
        ),
      );
      expect(svc, contains('!ConnectWidget.dpiLabRunning(this)'));
      final main = _flat(
        _src(
          'android/app/src/main/kotlin/com/ralysnd/ember/'
          'MainActivity.kt',
        ),
      );
      final coreSvc = _flat(
        _src(
          'android/app/src/main/kotlin/com/ralysnd/ember/'
          'CoreService.kt',
        ),
      );
      expect(coreSvc, contains('if (ConnectWidget.dpiLabRunning(this)) {'));
      expect(main, contains('"setDpiLabRunning" -> {'));
      expect(main, contains('"xrayUserStopSeq" to'));
    });

    test('LC2-1: landing re-checks — chain attempt, '
        'bootstrap donor, warp backup, WG walk, reconnect', () {
      final tryMode = _region(
        shell,
        'Future<bool> _tryConnectMode(',
        'Future<bool> _disconnectMode(',
      );
      expect(tryMode, contains('if (_labRunStartedAfterAction) {'));
      expect(
        tryMode,
        contains(
          'if (automatic) { '
          'await _disconnectMode(m, automatic: true); '
          'return false; }',
        ),
      );
      _before(tryMode, 'if (_labRunStartedAfterAction)', 'return true;');
      final chain = _region(
        shell,
        'Future<void> _connectWithChain(',
        'Future<void> _recordXrayWinnerDelayed()',
      );
      expect(
        chain,
        contains(
          'final ok = await _tryConnectMode(m, '
          'automatic: automatic);',
        ),
      );
      final mozilla = _region(
        shell,
        'Future<void> _toggleMozilla(',
        'Future<void> _toggleMozillaWithWarpBackup(',
      );
      _before(
        mozilla,
        'await _bootstrap.prepareIfNeeded(',
        'if (_labRunStartedAfterAction) {',
      );
      _before(mozilla, 'if (_labRunStartedAfterAction) {', 'await stopXray();');
      final backup = _region(
        shell,
        'Future<void> _toggleMozillaWithWarpBackup(',
        'Future<void> _maybeShowConflictWarnings(',
      );
      // Re-gate after the budget AND after warp lands.
      // LC3-1: + Mozilla-landed cancel + post-disconnect
      // re-gate (the warp-landed compound is separate).
      expect(_count(backup, 'if (_labRunStartedAfterAction)'), 3);
      expect(
        backup,
        contains(
          'if (warpConnected && _labRunStartedAfterAction) { '
          'await _disconnectMode(6, automatic: true);',
        ),
      );
      _before(backup, 'if (_labRunStartedAfterAction)', '_warp.connect(),');
      final wg = _region(
        controller,
        'Future<void> connectWireGuardWithFallback(',
        'Future<bool> switchServer(',
      );
      expect(
        wg,
        contains(
          'for (final candidate in ordered) { '
          'if (gen != _tunnelGen) return; '
          'if (_dpiLabRunning && !labRestoreDial) { '
          "if (automatic) throw StateError('lab-stand-down');",
        ),
      );
      final attempt = _region(
        controller,
        'Future<void> _attemptReconnect(',
        'void _noteRetryFailed()',
      );
      expect(attempt, contains('_reconnectAttemptInFlight = true;'));
      expect(attempt, contains('await connectWarp(automatic: true);'));
      expect(
        attempt,
        contains(
          'await connectWireGuardWithFallback(p, '
          'automatic: true);',
        ),
      );
      expect(
        attempt,
        contains(
          'if (_dpiLabRunning) throw '
          "StateError('lab-stand-down');",
        ),
      );
      expect(
        attempt,
        contains('} finally { _reconnectAttemptInFlight = false; }'),
      );
      // PIN REPLACED by build 2192: there is no restore
      // for a foreign landed session to veto — end
      // judges no landed sample and dials nothing, so a
      // session that landed during the phase is simply
      // left exactly as it is; only the zapret proxy
      // stops, and only while no session owns it.
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      expect(
        end,
        contains(
          'if (!_labRealPhaseOpen) return; '
          'if (_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) { try { '
          'await ZapretPlatform.stop(); } catch (_) { '
          '} } '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false;',
        ),
      );
      for (final banned in [
        'landed',
        'foreignSession',
        '_labStateSample',
        '_labEngineBaseline',
        'select(',
        'connect(',
        '_labRestoreDial',
      ]) {
        expect(end, isNot(contains(banned)), reason: banned);
      }
    });

    // PIN REPLACED by build 2192: borrow/settle/restore
    // windows no longer exist. Begin refuses (unreadable
    // state, native stop, foreign VPN, cancel) before
    // opening and touches no tunnel; the check grades
    // through a throwaway core with zapret-singleton
    // ownership, cancel drops verdicts, core-start
    // failure is could-not-run; end clears and dials
    // nothing. The disconnect restore-wait and native
    // sequence pins below are unchanged.
    test('LC2-2: origin-token stops; phase opens no TUN, '
        'check cancel drops verdicts, no resurrection', () {
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      _before(
        begin,
        'final sample = await _labStateSample();',
        'if (_labSampleFailed(sample)) {',
      );
      _before(
        begin,
        'if (_labSampleFailed(sample)) {',
        'if (_labNativeStopAdvanced(sample)) {',
      );
      expect(
        begin,
        contains(
          'if (_labNativeStopAdvanced(sample)) { '
          '_cancelDpiLabRunForConnect(stopOrigin: true); '
          '_labRealPhaseRefused = true; '
          'return false; }',
        ),
      );
      _before(
        begin,
        'if (_labNativeStopAdvanced(sample)) {',
        'if (sample.vpnTransportUp &&',
      );
      expect(
        begin,
        contains(
          'if (sample.vpnTransportUp && '
          '!sample.running && '
          '!sample.bridgeRunning) { '
          '_labRealPhaseRefused = true; '
          "diagnostics.add( 'dpilab', 'The real check "
          "could not run: another app",
        ),
      );
      _before(
        begin,
        'if (sample.vpnTransportUp &&',
        '_labRealPhaseOpen = true;',
      );
      for (final banned in [
        'disconnect(',
        'connecting',
        '_stopTunnel',
        'XrayPlatform.setOn',
        'borrowToken',
      ]) {
        expect(begin, isNot(contains(banned)), reason: banned);
      }
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      // Head re-validation before EVERY candidate: a
      // shade stop, a network switch away from the
      // run fingerprint, or a failed/foreign sample
      // refuses (null) before any zapret start, config
      // or fetch — later candidates never grade on the
      // wrong network under the run's fingerprint.
      expect(
        check,
        contains(
          'if (!_labRealPhaseOpen || '
          '_dpiLabCancelRequested) return null; '
          'await _checkLabNativeStopSeq(); '
          'if (_dpiLabCancelRequested) return null; '
          'await refreshNetworkFingerprint(); '
          'if (_dpiLabRunFp.isNotEmpty && '
          'networkFp.isNotEmpty && '
          'networkFp != _dpiLabRunFp) { '
          "diagnostics.add( 'dpilab', 'The real check "
          "stopped: the network changed ' 'during the "
          "run, so the remaining strategies ' 'stay "
          "unverified.', ok: false, ); return null; } "
          'final phaseSample = await _labStateSample(); '
          'if (_labSampleFailed(phaseSample) || '
          '(phaseSample.vpnTransportUp && '
          '!phaseSample.running && '
          '!phaseSample.bridgeRunning)) { '
          "diagnostics.add( 'dpilab', 'The real check "
          "could not run: another app\\'s VPN ' 'is "
          "holding the tunnel, so the candidates stay ' "
          "'unverified.', ok: false, ); return null; } "
          'var zapStarted = false; try {',
        ),
      );
      // Zapret singleton: a live session owns it — the
      // check grades could-not-run (null), never stops
      // it from under the session; a start failure is a
      // real candidate failure. PIN UPDATED 2192
      // (adversarial r5): the Lab starts the proxy
      // DIRECTLY (stop/start/_awaitSidecarReady),
      // refuses while a session is connecting, and
      // never writes the session field. PIN UPDATED
      // 2192 (adversarial r6): ownership/connecting/
      // cancel are re-checked after the stop await,
      // immediately before start, and zapStarted is
      // set right after a successful start — before
      // _awaitSidecarReady — so the finally release
      // owns a proxy whose readiness wait throws.
      expect(
        check,
        contains(
          'if (shaped.zapretStrategy.isNotEmpty) { '
          'if (_sessionZapretStrategy.isNotEmpty) { '
          "diagnostics.add( 'dpilab', 'The real check "
          "could not run: the Zapret proxy ' 'is in use "
          "by your session.', ok: false, ); "
          'return null; } '
          'if (connecting) return null; '
          'try { '
          'await ZapretPlatform.stop(); '
          'if (_sessionZapretStrategy.isNotEmpty || '
          'connecting || _dpiLabCancelRequested) { '
          'return null; } '
          'final started = await ZapretPlatform.start( '
          'buildZapretArgs(shaped.zapretStrategy), ); '
          "if (!started) throw StateError('zapret-start'); "
          'zapStarted = true; '
          'await _awaitSidecarReady( '
          'ZapretPlatform.state, '
          "'Zapret desync proxy', "
          'stop: () async { '
          'if (_sessionZapretStrategy.isEmpty && '
          '!connecting) { '
          'await ZapretPlatform.stop(); '
          '} }, ); '
          '} on StateError { '
          "return const RealPathOutcome.fail('zapret'); "
          '} }',
        ),
      );
      expect(check, isNot(contains('_startZapretForConnect')));
      expect(check, isNot(contains('_sessionZapretStrategy =')));
      // Shaped test config through the throwaway core's
      // loopback SOCKS — the only fetch, sequenced
      // after the pre-fetch cancel check.
      _before(
        check,
        'if (_dpiLabCancelRequested) return null; '
            'final String config;',
        'final r = await XrayPlatform.socksPathFetch(',
      );
      expect(
        check,
        contains(
          'config = buildTestConfig(shaped, settings, '
          'serverHostPins: pins);',
        ),
      );
      expect(
        check,
        contains(
          'final r = await XrayPlatform.socksPathFetch( '
          'config: config, url: dpiLabRealCheckUrl, '
          'minBytes: dpiLabRealCheckMinBytes, '
          'timeoutMs: dpiLabRealCheckTimeoutMs, );',
        ),
      );
      // Post-fetch cancel drops the verdict; PIN
      // UPDATED 2192 (adversarial r4): the fingerprint
      // is then re-validated (network switch during
      // the fetch = unverified) before core-start
      // failure grades could-not-run; any other throw
      // too. The finally release is ownership AND
      // not-connecting guarded.
      expect(
        check,
        contains(
          'if (_dpiLabCancelRequested) return null; '
          'await refreshNetworkFingerprint(); '
          // PIN UPDATED 2192 (adversarial r5): post-fetch
          // transport sample + empty-fp null — a foreign
          // VPN landing (or unreadable sample / empty
          // fingerprint) during the fetch grades
          // unverified, never a verdict.
          'final postSample = await _labStateSample(); '
          'if (networkFp.isEmpty || '
          'networkFp != _dpiLabRunFp || '
          '_labSampleFailed(postSample) || '
          '(postSample.vpnTransportUp && '
          '!postSample.running && '
          '!postSample.bridgeRunning)) { '
          "diagnostics.add( 'dpilab', 'The real check "
          "ran across a network change, so ' "
          "'the candidate stays unverified.', "
          'ok: false, ); return null; } '
          "if (r == null || r.error == 'core') {",
        ),
      );
      expect(
        check,
        contains(
          '} catch (_) { return null; } finally { '
          'if (zapStarted && '
          '_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) {',
        ),
      );
      for (final banned in [
        'XrayPlatform.setOn',
        'XrayPlatform.realPathFetch',
        '_stopTunnel',
        'disconnect(',
        'XrayPlatform.state()',
      ]) {
        expect(check, isNot(contains(banned)), reason: banned);
      }
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      expect(
        end,
        contains(
          'if (_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) { try { '
          'await ZapretPlatform.stop(); } catch (_) { '
          '} } '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false; '
          "_labProgressCandidateId = ''; "
          "_labProgressPhase = ''; "
          '_labHeldCandidateIds.clear(); '
          'notifyListeners(); }',
        ),
      );
      // The unowned-zapret stop is end's one await.
      expect(_count(end, 'await '), 1);
      // Disconnect waits the restore dial out, then stops.
      final disconnect = _region(
        controller,
        'Future<void> disconnect({',
        'void _consumePendingChainExit()',
      );
      expect(
        disconnect,
        contains(
          'if (restoreInFlightAtEntry) { '
          'while (_labRestoreDial) {',
        ),
      );
      expect(
        disconnect,
        contains(
          'final genAtSample = _tunnelGen; '
          'final after = await _labStateSample(); '
          'if (_tunnelGen == genAtSample && '
          '(after.running || _labSampleFailed(after))) { '
          'await _stopTunnel(); }',
        ),
      );
      // Native seq: only notification stops advance it.
      final svc = _flat(
        _src(
          'android/app/src/main/kotlin/com/ralysnd/ember/'
          'XrayVpnService.kt',
        ),
      );
      expect(
        svc,
        contains(
          'if (intent.getStringExtra(EXTRA_STOP_ORIGIN) '
          '== null) { userStopSeqCounter.incrementAndGet() }',
        ),
      );
      expect(svc, contains('.putExtra(EXTRA_STOP_ORIGIN, "app")'));
    });

    test('LC2-3: automatic cleanups never cancel; user '
        'stop does; budget/screen-off stand down', () {
      final disconnectMode = _region(
        shell,
        'Future<bool> _disconnectMode(',
        'Future<void> _connectWithChain(',
      );
      expect(
        disconnectMode,
        contains(
          'Future<bool> _disconnectMode( int m, '
          '{ bool automatic = false, '
          'bool labStandDown = false, }) async { '
          'if (automatic && labStandDown && '
          '_xray.dpiLabRunActive) {',
        ),
      );
      expect(disconnectMode, contains("'without cancelling the DPI Lab run.'"));
      expect(
        disconnectMode,
        contains('await _xray.disconnect(labAutomatic: automatic);'),
      );
      // Automatic callers are marked; user callers are not.
      expect(shellFlat, contains('await _disconnectMode(m, automatic: true);'));
      // LC3-4: EXACT per-caller origins — flipping any
      // one automatic caller to user origin (or the
      // reverse) breaks a shape count. Automatic: chain
      // cleanup/landing/budget (m ×3) + emergency
      // lambdas (m ×2) + warp-backup (0, 6) + budget
      // tick (mode) + screen-off (running), those two
      // labStandDown since 2191 (SA-3) = 9. User:
      // chip/power (running ×2) + ensure-off (m) = 3.
      // Plus the definition = 13 call sites in all.
      expect(_count(shellFlat, '_disconnectMode(m, automatic: true)'), 5);
      expect(_count(shellFlat, '_disconnectMode(0, automatic: true)'), 1);
      expect(_count(shellFlat, '_disconnectMode(6, automatic: true)'), 1);
      expect(
        _count(
          shellFlat,
          '_disconnectMode( mode, automatic: true, '
          'labStandDown: true,',
        ),
        1,
      );
      expect(
        _count(
          shellFlat,
          '_disconnectMode(running, automatic: true, '
          'labStandDown: true)',
        ),
        1,
      );
      expect(_count(shellFlat, '_disconnectMode(running)'), 2);
      expect(_count(shellFlat, '_disconnectMode(m)'), 1);
      expect(_count(shellFlat, '_disconnectMode('), 13);
      expect(
        shellFlat,
        contains(
          'disconnectMode: (m) => '
          '_disconnectMode(m, automatic: true),',
        ),
      );
      expect(shellFlat, contains('await _disconnectMode(running);'));
      final budget = _region(
        shell,
        'void _budgetTick()',
        'void _offerAlternative(',
      );
      expect(
        budget,
        contains(
          'case BudgetVerdict.exceeded: '
          'if (_xray.dpiLabRunActive) return;',
        ),
      );
      final screenOff = _region(
        shell,
        '_screenOffSub = NetworkInfoService.screenOffRequests',
        '_ovpnFileSub =',
      );
      _before(
        screenOff,
        'if (_xray.dpiLabRunActive) {',
        '_disconnectMode(running, automatic: true, '
            'labStandDown: true)',
      );
      // Controller: automatic disconnect exemption.
      final disconnect = _region(
        controller,
        'Future<void> disconnect({',
        'void _consumePendingChainExit()',
      );
      expect(
        disconnect,
        contains(
          'if (_dpiLabRunning && !labInternalStop && '
          '!labAutomatic) {',
        ),
      );
    });

    test('LC2-4: resume-now gates first, phase flag does '
        'not swallow it, schedule preserved on deferral', () {
      final ensure = _region(
        shell,
        'Future<void> _ensureModeOn(',
        'Future<void> _ensureModeOff(',
      );
      _before(
        ensure,
        'if (!automatic && _xray.dpiLabRunActive) {',
        'if (_engineActive(m) || _engineConnecting(m)) return;',
      );
      expect(
        ensure,
        contains(
          'final wasPhase = _xray.dpiLabPhaseOpen; '
          'await _xray.cancelDpiLabRunForUserAction(); '
          'if ((m == 1 || m == 5) && wasPhase) { '
          'await _xray.connect(); return; }',
        ),
      );
      // Automatic deferral re-arms the pause strip.
      expect(
        ensure,
        contains(
          'if (automatic && _xray.dpiLabRunActive) { '
          '_pausedMode = m;',
        ),
      );
    });

    test('LC2-5: in-flight sweep/health stand down, no '
        'churn quarantine or health record', () {
      final sweep = _region(
        controller,
        'Future<({int tested, int answered, int cut})> '
            'runPingSweep()',
        'Future<void> updateSubscription(',
      );
      expect(
        sweep,
        contains(
          'if (_dpiLabRunning) '
          'return (tested: 0, answered: 0, cut: 0);',
        ),
      );
      expect(sweep, contains('if (_dpiLabRunning) break;'));
      expect(
        sweep,
        contains(
          'final ms = await testDelay(p); '
          'if (_dpiLabRunning) return; tested++;',
        ),
      );
      final health = _region(
        controller,
        'Future<void> _runScopedHealth(',
        'Future<void> _connectWithFallbackGroup(',
      );
      expect(health, contains('if (cancelled || _dpiLabRunning) return;'));
      final testAll = _region(
        controller,
        'Future<bool> testAllDelays(',
        'Future<SandboxTestResult> sandboxTest(',
      );
      expect(testAll, contains('if (_dpiLabRunning) return true;'));
      expect(testAll, contains('if (!_scanCancel && !_dpiLabRunning) {'));
      expect(testAll, contains('return _scanCancel || _dpiLabRunning;'));
      final pool = _region(
        controller,
        'Future<void> _funnelPool(',
        'Future<SandboxTestResult> sandboxTest(',
      );
      expect(
        pool,
        contains(
          'cancelled: cancelled ?? '
          '() => _scanCancel || _dpiLabRunning,',
        ),
      );
    });

    test('LC2-6: begin-refused unverified grades close '
        'incomplete, page not complete', () {
      final guarded = _region(
        controller,
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
        'Map<String, DpiLabSavedResult> dpiLabSavedFor(',
      );
      expect(
        guarded,
        contains(
          'final phaseRefused = winner == null && '
          'results.any((r) => '
          'r.verdict == DpiLabVerdict.unverified);',
        ),
      );
      expect(guarded, contains("'DPI Lab real checks could not run: '"));
      _before(
        guarded,
        "'DPI Lab real checks could not run: '",
        "'DPI Lab: no strategy carried traffic on this '",
      );
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      // PIN UPDATED by build 2192: begin shrank to five
      // refusal sites — head (already open/cancelled) +
      // failed sample + native-stop advanced + foreign
      // VPN transport + cancel landing during the
      // sample = 5. Deleting any refusal (or adding a
      // silent one) breaks the count.
      expect(_count(begin, '_labRealPhaseRefused = true;'), 5);
      final page = _flat(_src(_pagePath));
      expect(page, contains('xray.dpiLabRealPhaseRefused'));
    });
  });

  group('2190 Lab-connect round 4 — LC3-1..LC3-5', () {
    final shell = _src(_shellPath);
    final shellFlat = _flat(shell);
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('LC3-1/LC3-4: _engineConnecting composition is '
        'pinned per engine, _mozBusy counted for Mozilla', () {
      final connecting = _region(
        shell,
        'bool _engineConnecting(int m) {',
        'void _chipTap(int m) {',
      );
      // The exact composition — dropping _mozBusy (the
      // LC3-1 hole: toggle invisible to the run-start
      // refusal in its stopXray window) fails here.
      expect(
        connecting,
        contains(
          'case 0: return _mozBusy || core.switchingProxy || '
          'core.status?.state.phase == Phase.starting || '
          '_bootstrap.busy;',
        ),
      );
      expect(
        connecting,
        contains(
          'case 2: return _psiphon.connecting || '
          '(_psiphon.state.running && '
          '!_psiphon.state.connected);',
        ),
      );
      expect(
        connecting,
        contains(
          'case 3: return _lantern.connecting || '
          '((_lantern.state.running || '
          '_lantern.state.coreRunning) && '
          '!_lantern.state.connected);',
        ),
      );
      expect(
        connecting,
        contains(
          'case 4: return _openvpn.connecting || '
          '(_openvpn.state.running && '
          '!_openvpn.state.connected);',
        ),
      );
      expect(
        connecting,
        contains(
          'case 6: return _warp.connecting || '
          '(_warp.state.running && !_warp.connected);',
        ),
      );
      expect(
        connecting,
        contains(
          'case 7: return _masque.connecting || '
          '(_masque.state.running && !_masque.connected);',
        ),
      );
      expect(
        connecting,
        contains(
          'case 8: return _ur.connecting || '
          '(_ur.state.running && !_ur.state.connected);',
        ),
      );
      // The refusal reads it through the shell callback.
      expect(
        shellFlat,
        contains(
          '_xray.labExternalConnectInFlight = () => '
          '_anyEngineConnecting || _chainRunning || '
          '_emergencyRunning || '
          'AndroidCore.automaticSetModeInFlight;',
        ),
      );
    });

    test('LC3-1: Mozilla landing re-checks after stopXray '
        'and setOn; warp-backup after disconnectMode', () {
      final mozilla = _region(
        shell,
        'Future<void> _toggleMozilla(',
        'Future<void> _toggleMozillaWithWarpBackup(',
      );
      // prepare re-check + stopXray re-check + setOn
      // landing cancel = 3.
      expect(_count(mozilla, 'if (_labRunStartedAfterAction)'), 3);
      _before(
        mozilla,
        'await stopXray();',
        "'started while the previous session was '",
      );
      _before(
        mozilla,
        "'started while the previous session was '",
        'await core.setOn(true);',
      );
      expect(
        mozilla,
        contains(
          'await core.setOn(true); '
          'if (_labRunStartedAfterAction) { '
          'await _xray.cancelDpiLabRunForUserAction(); }',
        ),
      );
      final backup = _region(
        shell,
        'Future<void> _toggleMozillaWithWarpBackup(',
        'Future<void> _maybeShowConflictWarnings(',
      );
      _before(
        backup,
        'await _disconnectMode(0, automatic: true);',
        "'WARP backup stood down: a DPI Lab run started ' "
            "'while Mozilla was stopping.'",
      );
      _before(backup, "'while Mozilla was stopping.'", '_warp.connect(),');
      // Mozilla-landed cancel in the backup shape too.
      expect(
        backup,
        contains(
          'if (running) { if (_labRunStartedAfterAction) { '
          'await _xray.cancelDpiLabRunForUserAction(); } '
          'return; }',
        ),
      );
    });

    // PIN REPLACED by build 2192: with no borrow and
    // no restore, an external engine merely connecting
    // vetoes nothing at begin/end — what begin judges
    // is external-ACTIVE as a leg of the foreign-VPN
    // refusal (Ember's own engine exempts the transport;
    // a transport nobody owns refuses). End judges no
    // external state at all.
    test('LC3-1: foreign-VPN refusal has no external/'
        'baseline exemption; external-connecting '
        'vetoes nothing', () {
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      // Any VPN transport not owned by an Ember Xray/
      // Bridge session refuses — external engines and
      // the run baseline exempt nothing.
      expect(
        begin,
        contains(
          'if (sample.vpnTransportUp && '
          '!sample.running && '
          '!sample.bridgeRunning) { '
          '_labRealPhaseRefused = true;',
        ),
      );
      _before(
        begin,
        'if (sample.vpnTransportUp &&',
        '_labRealPhaseOpen = true;',
      );
      expect(begin, isNot(contains('externalActive')));
      expect(begin, isNot(contains('labExternalEngineActive')));
      expect(begin, isNot(contains('_labEngineBaseline')));
      expect(begin, isNot(contains('labExternalConnectInFlight')));
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      expect(end, isNot(contains('labExternalConnectInFlight')));
      expect(end, isNot(contains('labExternalEngineActive')));
      expect(end, isNot(contains('foreignSession')));
    });

    test('LC3-2: shade stops advance a Dart-visible '
        'sequence; app/claim stops never do', () {
      // The shared sequence is marker-gated native-side.
      final widget = kt('ConnectWidget.kt');
      // LC4-1: file-based, marker-gated, locked
      // increment (full chains in the round-5 group).
      expect(
        widget,
        contains(
          // 2191 round 5: proven-advance Boolean.
          'fun noteLabNotificationStop(context: Context): '
          'Boolean { if (!dpiLabRunning(context)) '
          'return false ',
        ),
      );
      expect(widget, contains('fun labUserStopSeq(context: Context): Long'));
      // Every other-engine shade Disconnect notes it;
      // every app stop funnel carries the origin extra.
      for (final name in [
        'PsiphonVpnService.kt',
        'LanternVpnService.kt',
        'OpenVpnService.kt',
        'UrVpnService.kt',
        'BridgeVpnService.kt',
      ]) {
        final svc = kt(name);
        expect(
          svc,
          contains('ConnectWidget.noteLabNotificationStop(this)'),
          reason: name,
        );
        expect(_count(svc, 'noteLabNotificationStop'), 1, reason: name);
      }
      expect(
        kt('PsiphonVpnService.kt'),
        contains('.putExtra(PsiphonStopGuard.EXTRA_ORIGIN, "app")'),
      );
      for (final name in [
        'LanternVpnService.kt',
        'OpenVpnService.kt',
        'UrVpnService.kt',
        'BridgeVpnService.kt',
      ]) {
        expect(
          kt(name),
          contains('putExtra(EXTRA_STOP_ORIGIN, "app")'),
          reason: name,
        );
        expect(
          kt(name),
          contains(
            'if (intent.getStringExtra(EXTRA_STOP_ORIGIN) '
            '== null) { '
            'ConnectWidget.noteLabNotificationStop(this) }',
          ),
          reason: name,
        );
      }
      // Claim displacements are not shade stops: exact
      // origin count (Lantern/OpenVPN/UR/Bridge).
      expect(_count(kt('EngineClaim.kt'), '.putExtra("stopOrigin", "app")'), 4);
      // Reported to Dart and parsed.
      expect(kt('MainActivity.kt'), contains('"labUserStopSeq" to'));
      expect(
        _flat(_src('lib/xray/xray_platform.dart')),
        contains(
          "labUserStopSeq: (m['labUserStopSeq'] as num?)"
          '?.toInt() ?? -1,',
        ),
      );
    });

    test('LC3-2: run snapshot, poll discriminator and '
        'per-probe check cancel on a shade stop', () {
      // Build 2191 (SA-2 + R2191-1): marker FIRST
      // (awaited, before any sample), then two
      // post-marker reads across a settle, verified
      // stable — the baseline assignment lands only
      // after that (the 2190 snapshot-first order left
      // the snapshot await ungated, and SA-2's
      // pre-marker read could itself be poisoned).
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      _before(
        run,
        'await AndroidCore.setDpiLabRunning(true);',
        'final firstReadRead = await _labBoundedRead(',
      );
      _before(
        run,
        'final firstReadRead = await _labBoundedRead(',
        'final atStartRead = await _labBoundedRead(',
      );
      _before(
        run,
        'final atStartRead = await _labBoundedRead(',
        '_labOtherStopSeqAtRunStart = atStart.labUserStopSeq;',
      );
      // The discriminator covers Xray/Aether (no
      // _expectRunning), other engines and AWG.
      expect(
        flat,
        contains(
          'bool _labNativeStopAdvanced(XrayState sample) => '
          '_labSeqAdvanced(sample.xrayUserStopSeq, '
          '_labXrayStopSeqAtRunStart) || '
          '_labSeqAdvanced(sample.labUserStopSeq, '
          '_labOtherStopSeqAtRunStart) || '
          '_labSeqAdvanced(sample.awgUserStopSeq, '
          '_labAwgStopSeqAtRunStart) || '
          '(_labBridgeRunningAtRunStart && '
          'sample.labUserStopSeq >= 0 && '
          '!sample.bridgeRunning);',
        ),
      );
      // The per-probe helper's own cancel, chained.
      expect(
        flat,
        contains(
          'final sample = await _labStateSample(); '
          'if (_labSampleFailed(sample)) { '
          'if (_dpiLabRunning && '
          '!_dpiLabCancelRequested) { diagnostics.add(',
        ),
      );
      final poll = _region(
        controller,
        'Future<void> _pollTick()',
        'Future<void> _adaptiveTick(',
      );
      expect(
        poll,
        contains(
          'if (_dpiLabRunning && '
          '_labNativeStopAdvanced(sample)) { '
          '_cancelDpiLabRunForConnect(stopOrigin: true);',
        ),
      );
      // Per-probe check: definition + measure + endure
      // + realPathCheck head re-validation.
      expect(_count(flat, '_checkLabNativeStopSeq'), 4);
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      expect(_count(check, 'await _checkLabNativeStopSeq();'), 1);
      final guarded = _region(
        controller,
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
        'Map<String, DpiLabSavedResult> dpiLabSavedFor(',
      );
      expect(_count(guarded, 'await _checkLabNativeStopSeq();'), 2);
      _before(
        guarded,
        'await _checkLabNativeStopSeq();',
        'droppedAfterCancel.add(r.candidate.id);',
      );
      // Begin refuses over a shade stop too.
      // PIN UPDATED by build 2192: the judged sample is
      // begin's one sampler read (`sample`, was the
      // borrow-era `state`).
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      expect(
        begin,
        contains(
          'if (_labNativeStopAdvanced(sample)) { '
          '_cancelDpiLabRunForConnect(stopOrigin: true); '
          '_labRealPhaseRefused = true; return false; }',
        ),
      );
    });

    // PIN REPLACED by build 2192: begin has no inner
    // wrapper to throw through — every refusal returns
    // false with the refused flag set, the guarded run
    // turns that into the phase-refused throw, and
    // all-unverified grades derive the same incomplete
    // close from the grades themselves.
    test('LC3-3: begin refusal closes incomplete; '
        'all-unverified derives the same', () {
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      expect(begin, isNot(contains('_beginRealPathPhaseInner')));
      expect(begin, isNot(contains('rethrow')));
      expect(
        begin,
        contains(
          'if (_labSampleFailed(sample)) { '
          '_labRealPhaseRefused = true;',
        ),
      );
      expect(
        begin,
        contains(
          'if (sample.vpnTransportUp && '
          '!sample.running && '
          '!sample.bridgeRunning) { '
          '_labRealPhaseRefused = true;',
        ),
      );
      final guarded = _region(
        controller,
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
        'Map<String, DpiLabSavedResult> dpiLabSavedFor(',
      );
      expect(
        guarded,
        contains(
          'beginRealChecks: () async { '
          'if (!await beginRealPathPhase()) { '
          "throw StateError('real-phase-refused'); } }, "
          'endRealChecks: () async { '
          'await endRealPathPhase(); },',
        ),
      );
      // Derived from grades + no winner, before the
      // network verdict line.
      _before(
        guarded,
        'final phaseRefused = winner == null &&',
        "'DPI Lab: no strategy carried traffic on this '",
      );
      final page = _flat(_src(_pagePath));
      // PIN UPDATED by build 2192: any() formatting.
      expect(
        page,
        contains(
          '!results.any((r) => r.verdict == '
          'DpiLabVerdict.works)',
        ),
      );
    });

    test('LC3-4/LC3-5: marker expiry arithmetic, shell-'
        'start heal, no silent dead notification actions', () {
      final widget = kt('ConnectWidget.kt');
      // Bounded both sides: a future timestamp (clock
      // rollback) is stale, never an extended gate.
      expect(
        widget,
        contains(
          'val ageMs = System.currentTimeMillis() - at '
          'return ageMs in 0 until 30 * 60 * 1000L',
        ),
      );
      // Shell-start heal: exactly one clear in the shell,
      // chained at init before the network application.
      expect(_count(shellFlat, 'AndroidCore.setDpiLabRunning(false)'), 1);
      expect(
        shellFlat,
        contains(
          'unawaited(AndroidCore.setDpiLabRunning(false)); '
          'unawaited( NetworkInfoService.current()',
        ),
      );
      // Stand-downs open the app and breadcrumb, never
      // silently no-op.
      final coreSvc = kt('CoreService.kt');
      expect(
        coreSvc,
        contains(
          'if (ConnectWidget.dpiLabRunning(this)) { '
          'CrashLog.breadcrumb( this, '
          '"mozilla:notification-stop-lab-stand-down", ) '
          'ConnectWidget.openApp(this) '
          'return START_STICKY }',
        ),
      );
      final svc = kt('XrayVpnService.kt');
      expect(
        svc,
        contains(
          'if (ConnectWidget.dpiLabRunning(this)) { '
          'CrashLog.breadcrumb( this, '
          '"xray:notification-resume-lab-stand-down", ) '
          'ConnectWidget.openApp(this) return }',
        ),
      );
    });
  });

  group('2190 Lab-connect round 5 — LC4-1..LC4-4', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('LC4-1: shade-stop sequence and Lab marker are '
        'file-based cross-process; Bridge state visible', () {
      final widget = kt('ConnectWidget.kt');
      // No in-memory counter can come back: the sequence
      // is a filesDir file every process reads fresh.
      expect(widget, isNot(contains('AtomicInteger')));
      expect(
        widget,
        contains(
          'private const val LAB_MARKER_FILE = '
          '"dpi_lab_running" '
          'private const val LAB_STOP_SEQ_FILE = '
          '"lab_user_stop_seq"',
        ),
      );
      // Marker read: fresh file read, no prefs cache.
      expect(
        widget,
        contains(
          'fun dpiLabRunning(context: Context): Boolean { '
          'val at = try { val f = labMarkerFile(context) '
          'if (f.exists()) { '
          'f.readText().trim().toLongOrNull() ?: 0L } '
          'else { 0L } } catch (e: Exception) { 0L } '
          'if (at == 0L) return false ',
        ),
      );
      // Marker write: AtomicFile (EngineClaim precedent).
      expect(
        widget,
        contains(
          'fun setDpiLabRunning( context: Context, '
          'on: Boolean, heartbeat: Boolean = false, ) { '
          'if (on && !heartbeat) { '
          'labMarkerOnSinceAtSet = '
          'if (CoreService.on) CoreService.onSinceMs '
          'else 0L '
          'if (!dpiLabRunning(context)) { '
          'repairLabStopSeq(context) } '
          '} else if (!on) { '
          'labMarkerOnSinceAtSet = 0L '
          'if (!dpiLabRunning(context)) { '
          'repairLabStopSeq(context) } } '
          'val now = System.currentTimeMillis() try { '
          'AtomicFile.writeText( labMarkerFile(context), '
          'if (on) now.toString() else "0", ) }',
        ),
      );
      // Sequence read: file, -1 on failure (LC4-2).
      expect(
        widget,
        contains(
          'fun labUserStopSeq(context: Context): Long = '
          'try { val f = labStopSeqFile(context) '
          'if (f.exists()) { '
          'f.readText().trim().toLongOrNull() ?: -1L } '
          'else { 0L } } catch (e: Exception) { -1L }',
        ),
      );
      // Increment: marker-gated, monitor + FileLock,
      // read-modify-write through AtomicFile.
      expect(
        widget,
        contains(
          'fun noteLabNotificationStop(context: Context): '
          'Boolean { if (!dpiLabRunning(context)) '
          'return false return try { '
          'synchronized(labStopSeqMonitor) {',
        ),
      );
      expect(widget, contains('raf.channel.lock()'));
      expect(
        widget,
        contains(
          // 2191 round 5: unreadable previous writes
          // nothing (never coerced); re-read proves.
          'val previous = labUserStopSeq(context) '
          'if (previous < 0L || '
          'previous == Long.MAX_VALUE ) { false } else { '
          'val next = previous + 1L '
          'AtomicFile.writeText( '
          'labStopSeqFile(context), next.toString(), ) '
          'labUserStopSeq(context) > previous }',
        ),
      );
      expect(_count(widget, 'AtomicFile.writeText('), 3);
      // MainActivity writes the marker through the file
      // writer and reads the sequence from the file.
      final main = kt('MainActivity.kt');
      expect(
        main,
        contains('ConnectWidget.setDpiLabRunning(this, on, heartbeat)'),
      );
      expect(
        main,
        contains(
          '"labUserStopSeq" to '
          'ConnectWidget.labUserStopSeq(this),',
        ),
      );
      // Bridge running visibility in xrayState, parsed
      // in Dart, snapshotted at run start.
      // PIN REPLACED by build 2192: bridgeRunning no
      // longer refuses a borrow or vetoes a restore —
      // with running it is the only ownership exempting
      // a transport from the foreign-VPN refusal at
      // begin (no external/baseline exemption), and
      // end judges no bridge state at all.
      expect(
        main,
        contains(
          '"bridgeRunning" to (EngineClaim.owner(this) == '
          'EngineClaim.BRIDGE),',
        ),
      );
      final platform = _flat(_src('lib/xray/xray_platform.dart'));
      expect(
        platform,
        contains(
          "bridgeRunning: m['bridgeRunning'] as bool? "
          '?? false,',
        ),
      );
      expect(
        flat,
        contains(
          '_labBridgeRunningAtRunStart = '
          'atStart.bridgeRunning;',
        ),
      );
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      expect(
        begin,
        contains(
          'if (sample.vpnTransportUp && '
          '!sample.running && '
          '!sample.bridgeRunning) {',
        ),
      );
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      expect(end, isNot(contains('bridgeRunning')));
      expect(end, isNot(contains('landed')));
      expect(end, isNot(contains('beforeDial')));
    });

    test('LC4-1: manifest process map pinned beside the '
        'file sequence', () {
      // The hole shipped because no pin read the
      // manifest: which services run in their own
      // process decides whether an in-memory sequence
      // can ever reach Dart. Any process change fails
      // here and forces the cross-process re-check.
      final manifest = _src('android/app/src/main/AndroidManifest.xml');
      String serviceTag(String name) {
        final at = manifest.indexOf('android:name=".$name"');
        expect(at, greaterThanOrEqualTo(0), reason: name);
        return manifest.substring(at, manifest.indexOf('>', at));
      }

      expect(
        serviceTag('PsiphonVpnService'),
        contains('android:process=":psiphon"'),
      );
      expect(
        serviceTag('LanternVpnService'),
        contains('android:process=":lantern"'),
      );
      expect(
        serviceTag('UrVpnService'),
        contains('android:process=":urnetwork"'),
      );
      expect(
        serviceTag('BridgeVpnService'),
        contains('android:process=":bridge"'),
      );
      for (final name in ['CoreService', 'XrayVpnService', 'OpenVpnService']) {
        expect(
          serviceTag(name),
          isNot(contains('android:process')),
          reason: name,
        );
      }
      expect(_count(manifest, 'android:process='), 4);
    });

    test('LC4-2: failed samples are -1 and every Lab '
        'comparison is strictly-greater', () {
      final platform = _flat(_src('lib/xray/xray_platform.dart'));
      expect(
        platform,
        contains(
          'awgUserStopSeq: -1, xrayUserStopSeq: -1, '
          'labUserStopSeq: -1,',
        ),
      );
      for (final key in [
        'awgUserStopSeq',
        'xrayUserStopSeq',
        'labUserStopSeq',
      ]) {
        expect(
          platform,
          contains("$key: (m['$key'] as num?)?.toInt() ?? -1,"),
          reason: key,
        );
      }
      // The one comparison shape, chained.
      expect(
        flat,
        contains(
          'bool _labSeqAdvanced(int sampleSeq, '
          'int snapshotSeq) => snapshotSeq >= 0 && '
          'sampleSeq > snapshotSeq;',
        ),
      );
      // PIN UPDATED by build 2192: the borrow/restore/
      // prep/settle/fetch judge sites are deleted with
      // the TUN borrow — definition + discriminator x3
      // + phase poll = 5 sites. A new advance judge
      // anywhere breaks the count.
      expect(_count(flat, '_labSeqAdvanced('), 5);
      // No Lab advance comparison may return to != —
      // the WG peer walk's two fail-safe teardown
      // checks (a failed read there ends the walk
      // rather than reconnecting over a possible user
      // stop) plus, since 2191 (SA-2), the run-start
      // identity compare's three: ANY sequence move
      // across the marker aborts the start, which is
      // an identity check, not an advance check.
      expect(_count(flat, 'StopSeq !='), 5);
      // Failed run-start sample: retry through the
      // sampler, then abort honestly before the sweep
      // (SA-2); adoption covers only the start window.
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      // LC6-2: the one sampler, not a hand-rolled copy.
      expect(run, contains('final atStart = atStartRead.value;'));
      expect(
        flat,
        contains(
          'void _adoptLabStopSeqSnapshot(XrayState sample) { '
          'if (_labXrayStopSeqAtRunStart < 0 && '
          'sample.xrayUserStopSeq >= 0) { '
          '_labXrayStopSeqAtRunStart = '
          'sample.xrayUserStopSeq; } '
          'if (_labOtherStopSeqAtRunStart < 0 && '
          'sample.labUserStopSeq >= 0) { '
          '_labOtherStopSeqAtRunStart = '
          'sample.labUserStopSeq; '
          '_labBridgeRunningAtRunStart = '
          'sample.bridgeRunning; } '
          'if (_labAwgStopSeqAtRunStart < 0 && '
          'sample.awgUserStopSeq >= 0) { '
          '_labAwgStopSeqAtRunStart = '
          'sample.awgUserStopSeq; } }',
        ),
      );
      // Definition + poll + per-probe helper.
      expect(_count(flat, '_adoptLabStopSeqSnapshot('), 3);
      // Begin refuses a failed sample outright.
      // PIN UPDATED by build 2192: `sample`, not the
      // borrow-era `state`.
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      expect(
        begin,
        contains(
          'if (_labSampleFailed(sample)) { '
          '_labRealPhaseRefused = true;',
        ),
      );
    });

    // PIN REPLACED by build 2192: there are no borrow
    // or restore awaits to re-check after. Begin's one
    // await is the sampler read; the foreign-VPN
    // refusal judges that sample, and the cancel latch
    // is re-checked immediately before the phase flags
    // open, with nothing awaited between. End awaits
    // nothing and dials nothing.
    test('LC4-3: begin re-checks cancel after its sample '
        'await, immediately before opening; end awaits '
        'only the unowned-zapret stop', () {
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      _before(
        begin,
        'final sample = await _labStateSample();',
        'if (sample.vpnTransportUp &&',
      );
      // PIN UPDATED 2192 (adversarial r4): the final
      // re-check is cancel OR empty run fingerprint
      // — a phase with no network identity to grade
      // against never opens.
      _before(
        begin,
        'if (sample.vpnTransportUp &&',
        'if (_dpiLabCancelRequested || '
            '_dpiLabRunFp.isEmpty) { '
            '_labRealPhaseRefused = true; '
            'return false; } '
            '_labRealPhaseOpen = true;',
      );
      // Adjacency: final cancel/empty-fingerprint
      // re-check, then the flags open — no await can
      // slip between.
      expect(
        begin,
        contains(
          'if (_dpiLabCancelRequested || '
          '_dpiLabRunFp.isEmpty) { '
          '_labRealPhaseRefused = true; '
          'return false; } '
          '_labRealPhaseOpen = true; '
          '_labRealCheckActive = true;',
        ),
      );
      expect(_count(begin, 'await '), 1);
      for (final banned in [
        'disconnect(',
        'connecting',
        'XrayPlatform.setOn',
        '_stopTunnel',
      ]) {
        expect(begin, isNot(contains(banned)), reason: banned);
      }
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      // End's one await is the unowned-zapret stop,
      // before the flags clear; it dials nothing.
      expect(_count(end, 'await '), 1);
      expect(end, isNot(contains('select(')));
      expect(end, isNot(contains('connect(')));
      expect(
        end,
        contains(
          'if (_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) { try { '
          'await ZapretPlatform.stop(); } catch (_) { '
          '} } '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false;',
        ),
      );
    });

    test('LC4-4: Psiphon note chain, claim displacement '
        'extra, origin-less shade PendingIntents', () {
      // Psiphon's note is chained INSIDE the origin-null
      // if, like the other four — moving it out so app
      // stops false-cancel breaks this.
      expect(
        kt('PsiphonVpnService.kt'),
        contains(
          'if (intent.getStringExtra( '
          'PsiphonStopGuard.EXTRA_ORIGIN, ) == null ) { '
          'ConnectWidget.noteLabNotificationStop(this) }',
        ),
      );
      // EngineClaim's Psiphon displacement carries its
      // origin extra — deleting it makes claim
      // displacements note as shade stops.
      expect(
        kt('EngineClaim.kt'),
        contains(
          'PSIPHON -> stopByIntent( context, '
          'Intent(context, PsiphonVpnService::class.java) '
          '.setAction(PsiphonVpnService.ACTION_STOP) '
          '.putExtra( PsiphonStopGuard.EXTRA_ORIGIN, '
          'PsiphonStopGuard.ORIGIN_DISPLACEMENT, ), )',
        ),
      );
      // Every shade Disconnect PendingIntent is
      // origin-less, chained to its request code and
      // FLAG_IMMUTABLE — adding a stopOrigin extra to
      // any of them silently disables that engine's
      // Lab cancel and breaks the chain.
      final shadeIntents = <String, String>{
        'PsiphonVpnService.kt':
            'val stop = PendingIntent.getService( this, 21, '
            'Intent(this, PsiphonVpnService::class.java)'
            '.setAction(ACTION_STOP), '
            'PendingIntent.FLAG_IMMUTABLE, )',
        'LanternVpnService.kt':
            'val stop = PendingIntent.getService( this, 41, '
            'Intent(this, LanternVpnService::class.java)'
            '.setAction(ACTION_STOP), '
            'PendingIntent.FLAG_IMMUTABLE, )',
        'OpenVpnService.kt':
            'val stop = PendingIntent.getService( this, 51, '
            'Intent(this, OpenVpnService::class.java)'
            '.setAction(ACTION_STOP), '
            'PendingIntent.FLAG_IMMUTABLE, )',
        'UrVpnService.kt':
            'val stop = PendingIntent.getService( this, 61, '
            'Intent(this, UrVpnService::class.java)'
            '.setAction(ACTION_STOP), '
            'PendingIntent.FLAG_IMMUTABLE, )',
        'XrayVpnService.kt':
            'val stop = PendingIntent.getService( this, 11, '
            'Intent(this, XrayVpnService::class.java)'
            '.setAction(ACTION_STOP), '
            'PendingIntent.FLAG_IMMUTABLE, )',
        'CoreService.kt':
            'val stop = PendingIntent.getService( this, 1, '
            'Intent(this, CoreService::class.java)'
            '.setAction(ACTION_STOP), '
            'PendingIntent.FLAG_IMMUTABLE, )',
        'BridgeVpnService.kt':
            'val stopIntent = PendingIntent.getService( '
            'this, 0, '
            'Intent(this, BridgeVpnService::class.java)'
            '.setAction(ACTION_STOP), '
            'PendingIntent.FLAG_UPDATE_CURRENT or '
            'PendingIntent.FLAG_IMMUTABLE, )',
      };
      shadeIntents.forEach((name, chain) {
        expect(kt(name), contains(chain), reason: name);
      });
    });
  });

  group('2190 Lab-connect round 6 — LC5-1..LC5-3', () {
    final shell = _src(_shellPath);
    final shellFlat = _flat(shell);
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('LC5-1/LC5-3: re-arbitration knows the bridge '
        'family; live-name and Lab-active name it', () {
      // The families map EXACT — every claim name the
      // native side can write, with its modes. Bridge
      // is the V2Ray/WireGuard sections' session
      // (WireGuard profile = mode 5, Tailscale = mode
      // 1); dropping or renumbering any entry clears a
      // live claim on resume (LC5-1: bridgeRunning went
      // blind, the phase displaced the Bridge TUN, a
      // resume mid-run false-cancelled).
      final rearbitrate = _region(
        shell,
        'Future<void> _reArbitrateFromClaim()',
        'String? get _liveClaimName',
      );
      expect(
        rearbitrate,
        contains(
          'const families = <String, Set<int>>{ '
          "'mozilla': {0}, 'xray': {1, 5, 6, 7}, "
          "'warp': {6}, 'aether': {6, 7}, "
          "'wireguard': {5}, 'psiphon': {2}, "
          "'lantern': {3}, 'openvpn': {4}, "
          "'urnetwork': {8}, 'bridge': {1, 5}, }; "
          'final family = families[owner]; '
          'if (family == null) { '
          'await EngineClaimChannel.clear(); return; }',
        ),
      );
      // The live-name arm, chained BEFORE the Xray arm
      // it would otherwise be rewritten by (a Bridge
      // session reports through the Xray state).
      final liveName = _region(
        shell,
        'String? get _liveClaimName',
        'static bool _sameXraySection',
      );
      expect(
        liveName,
        contains(
          "if (_engineActive(7)) return 'aether'; "
          'if (_xray.bridgeSessionActive && '
          "_xray.state.running) { return 'bridge'; } "
          'if (_xray.state.running) { '
          "if (_xray.awgSession) return 'wireguard';",
        ),
      );
      // Lab external-active counts the adopted Bridge
      // session beside the native claim evidence, exact
      // composition (modes 1/5 themselves are the
      // borrowable Xray session and must not appear).
      expect(
        shellFlat,
        contains(
          '_xray.labExternalEngineActive = () => '
          '_xray.bridgeSessionActive || '
          '_engineActive(0) || _engineActive(2) || '
          '_engineActive(3) || _engineActive(4) || '
          '_engineActive(6) || _engineActive(7) || '
          '_engineActive(8);',
        ),
      );
    });

    // PIN REPLACED by build 2192: failed-sample judges
    // at borrow/pre-dial/check-start are gone with the
    // TUN borrow; begin is the phase's one judge.
    test('LC5-2: failed sample refuses at begin and at '
        'check head; end judges no sample', () {
      // The one failed-sample predicate: ANY of the
      // three sequences at -1 (channel failure or a
      // corrupt sequence file) fails the sample.
      // Round 18 (2191): an unreadable transport
      // identity fails it too, regardless of the
      // vpnTransportUp catch-default false — every
      // judge through this predicate refuses /
      // vetoes / cancels on the marker alone.
      expect(
        flat,
        contains(
          'bool _labSampleFailed(XrayState sample) => '
          'sample.xrayUserStopSeq < 0 || '
          'sample.labUserStopSeq < 0 || '
          'sample.awgUserStopSeq < 0 || '
          "sample.vpnTransportIdentity == 'unreadable';",
        ),
      );
      // The retrying sampler every judge-before-acting
      // point reads through (3 x 200 ms, then the
      // caller refuses/vetoes on still-failed).
      expect(
        flat,
        contains(
          'Future<XrayState> _labStateSample() async { '
          'var sample = await XrayPlatform.state(); '
          'for (var attempt = 0; '
          'attempt < 3 && _labSampleFailed(sample); '
          'attempt++) { await Future<void>.delayed('
          'const Duration(milliseconds: 200)); '
          'sample = await XrayPlatform.state(); } '
          'return sample; }',
        ),
      );
      // PIN UPDATED by build 2192: the borrow/landed/
      // pre-dial/post-dial/prep/judge/settle/fetch/
      // teardown judge sites are deleted with the TUN
      // borrow; the check-head re-validation is the
      // one surviving in-check judge. PIN UPDATED 2192
      // (adversarial r5): the post-fetch transport
      // sample is the second in-check judge.
      // _labSampleFailed sites: definition + retry
      // loop + per-probe + begin + check head +
      // check post-fetch + run-start preMarker/
      // firstRead/atStart + disconnect = 10.
      // _labStateSample sites: definition + per-probe
      // + begin + check head + check post-fetch +
      // disconnect = 6 (run-start rides it as a
      // tear-off). The raw count pin in round 7
      // catches a NEW acting point on a raw sample
      // (LC6-3).
      expect(_count(flat, '_labSampleFailed('), 10);
      expect(_count(flat, '_labStateSample('), 6);
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      // PIN REPLACED by build 2192: begin entry is the
      // one failed-sample judge — retrying sample, then
      // refusal before the phase can open (a corrupt
      // other-engine sequence alone refuses).
      expect(
        begin,
        contains(
          'final sample = await _labStateSample(); '
          'if (_labSampleFailed(sample)) { '
          '_labRealPhaseRefused = true;',
        ),
      );
      _before(
        begin,
        'if (_labSampleFailed(sample)) {',
        '_labRealPhaseOpen = true;',
      );
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      // No pre-dial veto or post-dial stop: end samples
      // nothing and stops no tunnel (only the unowned
      // zapret proxy, pinned in LC4-3).
      expect(end, isNot(contains('_labStateSample')));
      expect(end, isNot(contains('_labSampleFailed')));
      expect(end, isNot(contains('_stopTunnel')));
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      // The check re-validates at its head through the
      // sampler (never a raw read): native-stop check,
      // fingerprint against the run's, then a failed
      // or foreign phase sample refuses — all before
      // the zapret ownership judge. Its could-not-run
      // returns are cancel, network change, foreign
      // VPN, zapret ownership and core-start failure,
      // all null (unverified).
      expect(
        check,
        contains(
          'await _checkLabNativeStopSeq(); '
          'if (_dpiLabCancelRequested) return null; '
          'await refreshNetworkFingerprint(); '
          'if (_dpiLabRunFp.isNotEmpty && '
          'networkFp.isNotEmpty && '
          'networkFp != _dpiLabRunFp) {',
        ),
      );
      expect(
        check,
        contains(
          'final phaseSample = await _labStateSample(); '
          'if (_labSampleFailed(phaseSample) || '
          '(phaseSample.vpnTransportUp && '
          '!phaseSample.running && '
          '!phaseSample.bridgeRunning)) {',
        ),
      );
      _before(
        check,
        'final phaseSample = await _labStateSample();',
        'if (_sessionZapretStrategy.isNotEmpty) {',
      );
      // PIN UPDATED 2192 (adversarial r5): head +
      // post-fetch samples.
      expect(_count(check, '_labStateSample('), 2);
      expect(check, isNot(contains('XrayPlatform.state()')));
      expect(check, contains('if (_sessionZapretStrategy.isNotEmpty) {'));
      expect(
        check,
        contains(
          "if (r == null || r.error == 'core') { "
          "diagnostics.add( 'dpilab', 'The real check "
          "could not run: the test core ' 'did not "
          "start.', ok: false, ); return null; }",
        ),
      );
    });

    test('LC5-3: FileLock read-modify-write inside the '
        'lock, lock filename and claim read pinned', () {
      final widget = kt('ConnectWidget.kt');
      // The increment chained INSIDE the lock block,
      // from the lock file's name through the release:
      // moving the read-modify-write outside the
      // FileLock, or making the lock filename
      // per-process (each process then locks its own
      // file and advances are lost), breaks the chain.
      expect(
        widget,
        contains(
          'synchronized(labStopSeqMonitor) { '
          'val lockFile = labStopSeqLockFile(context) '
          'java.io.RandomAccessFile(lockFile, "rw") '
          '.use { raf -> val lock = try { '
          'raf.channel.lock() } '
          'catch (e: Exception) { null } '
          'try { val previous = labUserStopSeq(context) '
          'if (previous < 0L || '
          'previous == Long.MAX_VALUE ) { false } else { '
          'val next = previous + 1L '
          'AtomicFile.writeText( '
          'labStopSeqFile(context), next.toString(), ) '
          'labUserStopSeq(context) > previous } '
          '} finally { try { lock?.release()',
        ),
      );
      expect(_count(widget, 'raf.channel.lock()'), 2);
      // 2 = lock helper construction + legacy-purge delete (2191 SA-5).
      expect(_count(widget, r'"$LAB_STOP_SEQ_FILE.lock"'), 2);
      // EngineClaim.owner's claim-file read behind
      // bridgeRunning, pinned with the file it reads:
      // a renamed claim file or a gutted read blinds
      // Bridge visibility exactly as LC5-1 did.
      final claim = kt('EngineClaim.kt');
      expect(claim, contains('const val BRIDGE = "bridge"'));
      expect(
        claim,
        contains(
          'private const val FILE_NAME = "engine_claim" '
          'private fun file(context: Context) = '
          'File(context.filesDir, FILE_NAME)',
        ),
      );
      expect(
        claim,
        contains(
          'fun owner(context: Context): String? = try { '
          'val f = file(context) '
          'if (f.exists()) f.readText().trim()'
          '.ifEmpty { null } else null } '
          'catch (e: Exception) { null }',
        ),
      );
    });
  });
  group('2190 Lab-connect round 7 — LC6-1..LC6-3', () {
    final shell = _src(_shellPath);

    test('LC6-1/LC6-3: re-arbitration full body — bridge '
        'claim never cleared blind, session re-adopted', () {
      // The WHOLE body, exact (LC6-3: round 6 pinned
      // only through family.contains(mode), so an
      // unconditional clear inserted after it, or a
      // gutted adopt/correct branch, slipped green).
      // Bridge is the family Dart cannot positively see
      // dead (process-state flag + Xray running flag);
      // only a stopped publish clears it, anything else
      // preserves the claim and re-adopts the session.
      final rearbitrate = _region(
        shell,
        'Future<void> _reArbitrateFromClaim()',
        'String? get _liveClaimName',
      );
      expect(
        rearbitrate,
        contains(
          'Future<void> _reArbitrateFromClaim() async { '
          'final owner = await EngineClaimChannel.owner(); '
          'if (owner == null || !mounted) return; '
          'const families = <String, Set<int>>{ '
          "'mozilla': {0}, 'xray': {1, 5, 6, 7}, "
          "'warp': {6}, 'aether': {6, 7}, "
          "'wireguard': {5}, 'psiphon': {2}, "
          "'lantern': {3}, 'openvpn': {4}, "
          "'urnetwork': {8}, 'bridge': {1, 5}, }; "
          'final family = families[owner]; '
          'if (family == null) { '
          'await EngineClaimChannel.clear(); return; } '
          'var bridgePositivelyDead = false; '
          "var bridgeKind = ''; "
          "if (owner == 'bridge') { "
          'final bridge = await BridgePlatform.state(); '
          'if (!mounted) return; '
          'bridgeKind = bridge.kind; '
          'bridgePositivelyDead = bridge.available && '
          '!bridge.running && !bridge.ready && '
          '!bridge.killSwitchHeld && '
          'bridge.stage.isEmpty; '
          'if (!bridgePositivelyDead) { '
          '_xray.bridgeSessionActive = true; '
          'if (bridge.kind.isNotEmpty) { '
          '_xray.bridgeSessionKind = bridge.kind; } } } '
          'if (family.contains(mode)) return; '
          'final running = _runningMode; '
          'if (running != null && '
          'family.contains(running)) { '
          'setState(() => mode = running); } '
          'else if (running == null) { '
          "if (owner == 'bridge' && "
          '!bridgePositivelyDead) { '
          "if (bridgeKind == 'tailscale') { "
          'setState(() => mode = 1); } '
          "else if (bridgeKind == 'wireguard') { "
          'setState(() => mode = 5); } return; } '
          'await EngineClaimChannel.clear(); } else { '
          "if (owner == 'bridge') { "
          '_xray.bridgeSessionActive = false; '
          "_xray.bridgeSessionKind = ''; } "
          'final liveName = _liveClaimName; '
          'if (liveName != null && liveName != owner) { '
          'await EngineClaimChannel.setOwner(liveName); '
          '} } }',
        ),
      );
      // The snapshot fields re-adoption reads are parsed
      // from the native map, and preserved across the
      // start-error wrap.
      final bridgePlatform = _flat(_src('lib/xray/bridge_platform.dart'));
      expect(
        bridgePlatform,
        contains(
          "name: m['name'] as String? ?? '', "
          "kind: m['kind'] as String? ?? '', "
          "killSwitchHeld: m['killSwitchHeld'] as bool? "
          '?? false,',
        ),
      );
      expect(
        bridgePlatform,
        contains(
          'name: s.name, kind: s.kind, '
          'killSwitchHeld: s.killSwitchHeld,',
        ),
      );
    });

    test('LC6-2: per-probe samples judge through the '
        'sampler; in-check cancel/core/zapret drop to '
        'unverified', () {
      // Per-probe: failed sample cancels before the
      // verdict can be emitted.
      final perProbe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      expect(
        perProbe,
        contains(
          'final sample = await _labStateSample(); '
          'if (_labSampleFailed(sample)) { '
          'if (_dpiLabRunning && '
          '!_dpiLabCancelRequested) { diagnostics.add(',
        ),
      );
      expect(
        perProbe,
        contains(
          '_cancelDpiLabRunForConnect(stopOrigin: true); '
          '} return; } _adoptLabStopSeqSnapshot(sample);',
        ),
      );
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      // PIN REPLACED by build 2192: in-check samples
      // (prep/judge/settle/fetch/teardown) are deleted
      // with the test session — the one surviving
      // in-check sample is the head re-validation
      // (native-stop, run fingerprint, failed/foreign
      // phase sample), through the sampler only; the
      // check opens no TUN and stops no tunnel. Cancel
      // still drops the verdict at the head, pre-fetch
      // and post-fetch checks; zapret ownership and
      // core-start failure grade could-not-run (null),
      // never a failure.
      expect(
        check,
        contains(
          'await _checkLabNativeStopSeq(); '
          'if (_dpiLabCancelRequested) return null; '
          'await refreshNetworkFingerprint(); '
          'if (_dpiLabRunFp.isNotEmpty && '
          'networkFp.isNotEmpty && '
          'networkFp != _dpiLabRunFp) {',
        ),
      );
      expect(
        check,
        contains(
          'final phaseSample = await _labStateSample(); '
          'if (_labSampleFailed(phaseSample) || '
          '(phaseSample.vpnTransportUp && '
          '!phaseSample.running && '
          '!phaseSample.bridgeRunning)) {',
        ),
      );
      _before(
        check,
        'final phaseSample = await _labStateSample();',
        'final r = await XrayPlatform.socksPathFetch(',
      );
      // PIN UPDATED 2192 (adversarial r5): head +
      // post-fetch samples.
      expect(_count(check, '_labStateSample('), 2);
      expect(check, isNot(contains('XrayPlatform.state()')));
      expect(
        check,
        contains(
          'if (!_labRealPhaseOpen || '
          '_dpiLabCancelRequested) return null;',
        ),
      );
      expect(
        check,
        contains(
          'if (_sessionZapretStrategy.isNotEmpty) { '
          "diagnostics.add( 'dpilab', 'The real check "
          "could not run: the Zapret proxy ' 'is in use "
          "by your session.', ok: false, ); "
          'return null; }',
        ),
      );
      // PIN UPDATED 2192 (adversarial r5): Lab-direct
      // zap start, never the connect funnel's starter.
      _before(
        check,
        'if (_sessionZapretStrategy.isNotEmpty) {',
        'await ZapretPlatform.start(',
      );
      expect(check, isNot(contains('_startZapretForConnect')));
      expect(check, isNot(contains('_sessionZapretStrategy =')));
      _before(
        check,
        'if (_dpiLabCancelRequested) return null; '
            'final String config;',
        'final r = await XrayPlatform.socksPathFetch(',
      );
      expect(
        check,
        contains(
          'if (_dpiLabCancelRequested) return null; '
          'await refreshNetworkFingerprint(); '
          // PIN UPDATED 2192 (adversarial r5): post-fetch
          // transport sample + empty-fp null — a foreign
          // VPN landing (or unreadable sample / empty
          // fingerprint) during the fetch grades
          // unverified, never a verdict.
          'final postSample = await _labStateSample(); '
          'if (networkFp.isEmpty || '
          'networkFp != _dpiLabRunFp || '
          '_labSampleFailed(postSample) || '
          '(postSample.vpnTransportUp && '
          '!postSample.running && '
          '!postSample.bridgeRunning)) { '
          "diagnostics.add( 'dpilab', 'The real check "
          "ran across a network change, so ' "
          "'the candidate stays unverified.', "
          'ok: false, ); return null; } '
          "if (r == null || r.error == 'core') { "
          "diagnostics.add( 'dpilab', 'The real check "
          "could not run: the test core ' 'did not "
          "start.', ok: false, ); return null; }",
        ),
      );
      expect(
        check,
        contains(
          '} finally { if (zapStarted && '
          '_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) { try { '
          'await ZapretPlatform.stop(); }',
        ),
      );
      for (final banned in [
        'XrayPlatform.setOn',
        'XrayPlatform.realPathFetch',
        '_stopTunnel',
        'disconnect(',
      ]) {
        expect(check, isNot(contains(banned)), reason: banned);
      }
      // End-phase: no landed gate, no restore — stops
      // only the unowned zapret proxy, then clears;
      // samples nothing.
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      expect(end, isNot(contains('_labStateSample')));
      expect(end, isNot(contains('landed')));
      expect(end, isNot(contains('foreignSession')));
      expect(
        end,
        contains(
          'if (_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) { try { '
          'await ZapretPlatform.stop(); } catch (_) { '
          '} } '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false;',
        ),
      );
      final disconnect = _region(
        controller,
        'Future<void> disconnect({',
        'void _consumePendingChainExit()',
      );
      expect(
        disconnect,
        contains(
          'final genAtSample = _tunnelGen; '
          'final after = await _labStateSample(); '
          'if (_tunnelGen == genAtSample && '
          '(after.running || _labSampleFailed(after))) { '
          'await _stopTunnel(); }',
        ),
      );
    });

    test('LC6-3: raw state() site counts catch new '
        'acting points', () {
      // Every Lab judge point reads through the sampler;
      // the ONLY raw read left in Lab regions is the
      // poll tick's sample (its discriminators act only
      // on positive evidence: userStopped/paused flags
      // and seq-guarded advances, both false/-1 on a
      // failed read). A new acting point on a raw
      // sample anywhere in the controller breaks the
      // total; one inside a Lab region breaks its
      // region count too.
      // PIN UPDATED by build 2192: realPathCheck's setOn
      // wait loop is deleted with the TUN borrow, so
      // the check region drops to zero raw reads and
      // the controller total drops by one.
      expect(_count(flat, 'XrayPlatform.state()'), 16);
      final regions = <String, (String, String, int)>{
        'per-probe': (
          'Future<void> _checkLabNativeStopSeq()',
          'void _releaseLabPhaseConnecting()',
          0,
        ),
        'begin': (
          'Future<bool> beginRealPathPhase()',
          'Future<void> endRealPathPhase()',
          0,
        ),
        'end': (
          'Future<void> endRealPathPhase()',
          'Future<RealPathOutcome?> realPathCheck(',
          0,
        ),
        'check': (
          'Future<RealPathOutcome?> realPathCheck(',
          'Future<List<DpiLabResult>> runDpiLab(',
          0,
        ),
        'run-start': (
          'Future<List<DpiLabResult>> runDpiLab(',
          'Future<List<DpiLabResult>> _runDpiLabGuarded(',
          0,
        ),
        'disconnect': (
          'Future<void> disconnect({',
          'void _consumePendingChainExit()',
          0,
        ),
        'poll': ('Future<void> _pollTick()', 'Future<void> _adaptiveTick(', 1),
      };
      regions.forEach((name, spec) {
        final region = _region(controller, spec.$1, spec.$2);
        expect(_count(region, 'XrayPlatform.state()'), spec.$3, reason: name);
      });
      // PIN REPLACED by build 2192: the poll tick's is
      // the sole surviving raw read in a Lab region,
      // exactly the named shape; the check reads no
      // state at all.
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      expect(check, isNot(contains('XrayPlatform.state()')));
      expect(check, isNot(contains('XrayPlatform.setOn')));
      final poll = _region(
        controller,
        'Future<void> _pollTick()',
        'Future<void> _adaptiveTick(',
      );
      expect(poll, contains('final sample = await XrayPlatform.state();'));
    });
  });

  group('2190 Lab-connect round 8 — LC7-1', () {
    test('LC7-1: Dart parses the Bridge snapshot fields '
        'the positively-dead test reads', () {
      // LC6-1's positively-dead test reads available /
      // running / ready / killSwitchHeld / stage. Round 7
      // pinned only name/kind/killSwitchHeld, so dropping
      // the stage parse (stage falls back to the 'idle'
      // default, never empty) or any of available /
      // running / ready slipped green while the dead test
      // silently changed meaning. The whole _stateFrom
      // body, exact, in field order.
      final bridgePlatform = _src('lib/xray/bridge_platform.dart');
      final stateFrom = _region(
        bridgePlatform,
        'BridgeState _stateFrom(',
        'BridgeState _withStartError(',
      );
      expect(
        stateFrom,
        contains(
          'BridgeState _stateFrom(Map<String, dynamic>? m) { '
          'if (m == null) return const BridgeState(); '
          'return BridgeState( '
          "available: m['available'] as bool? ?? false, "
          "running: m['running'] as bool? ?? false, "
          "ready: m['ready'] as bool? ?? false, "
          "stage: m['stage'] as String? ?? 'idle', "
          "error: m['error'] as String? ?? '', "
          "logTail: m['logTail'] as String? ?? '', "
          "trafficProven: m['trafficProven'] as bool? "
          '?? false, '
          "upBytes: m['upBytes'] as int? ?? 0, "
          "downBytes: m['downBytes'] as int? ?? 0, "
          "name: m['name'] as String? ?? '', "
          "kind: m['kind'] as String? ?? '', "
          "killSwitchHeld: m['killSwitchHeld'] as bool? "
          '?? false, ); }',
        ),
      );
    });

    test('LC7-1: native stale demotion preserves stage, '
        'demotes running/ready/proven/held', () {
      // The native half LC6-1 stands on: Bridge has no
      // republish heartbeat, so an idle live session's
      // snapshot ages past 30 s and running / ready /
      // trafficProven / killSwitchHeld demote — the
      // preserved stage ('connected' / 'waiting-proof')
      // is then the ONLY term keeping it from reading
      // positively dead. Aligning Bridge with the other
      // own-process engines (stale = stopped defaults,
      // stage included) reintroduces LC6-1 exactly. The
      // whole parsePublishedState body, exact: stopped
      // defaults (stage ''), the >30 s stale test, the
      // four demoted terms, stage verbatim.
      final bridgeKt = _src(
        'android/app/src/main/kotlin/com/ralysnd/ember/'
        'BridgeVpnService.kt',
      );
      expect(
        _flat(bridgeKt),
        contains('const val STALE_SNAPSHOT_MS = 30_000L'),
      );
      final parse = _region(bridgeKt, 'fun parsePublishedState(', '@Volatile');
      expect(
        parse,
        contains(
          'fun parsePublishedState(raw: String?): '
          'Map<String, Any?> { '
          'if (raw.isNullOrBlank()) { return mapOf( '
          '"available" to true, '
          '"running" to false, '
          '"ready" to false, '
          '"trafficProven" to false, '
          '"up" to 0L, '
          '"down" to 0L, '
          '"name" to "", '
          '"kind" to "", '
          '"stage" to "", '
          '"error" to "", '
          '"killSwitchHeld" to false, '
          '"connectGen" to 0L, '
          '"sinceMs" to 0L, '
          '"publishedAtMs" to 0L, ) } '
          'return try { '
          'val json = JSONObject(raw) '
          'val running = json.optBoolean("running", false) '
          'val ready = json.optBoolean("ready", false) '
          'val publishedAt = '
          'json.optLong("publishedAtMs", 0L) '
          'val stale = System.currentTimeMillis() - '
          'publishedAt > STALE_SNAPSHOT_MS '
          'mapOf( '
          '"available" to true, '
          '"running" to (running && !stale), '
          '"ready" to (ready && !stale), '
          '"trafficProven" to '
          '(json.optBoolean("trafficProven", false) '
          '&& !stale), '
          '"up" to json.optLong("up", 0L), '
          '"down" to json.optLong("down", 0L), '
          '"name" to json.optString("name", ""), '
          '"kind" to json.optString("kind", ""), '
          '"stage" to json.optString("stage", ""), '
          '"error" to json.optString("error", ""), '
          '"killSwitchHeld" to '
          '(json.optBoolean("killSwitchHeld", false) '
          '&& !stale), '
          '"connectGen" to json.optLong("connectGen", 0L), '
          '"sinceMs" to json.optLong("sinceMs", 0L), '
          '"publishedAtMs" to publishedAt, ) '
          '} catch (_: Exception) { '
          'parsePublishedState(null) } }',
        ),
      );
      // Exactly the four demoted terms carry !stale, and
      // stage is written exactly twice (stopped default +
      // preserved) — a duplicate stage entry later in the
      // map (which would win) breaks the count even if
      // the chain above still matched.
      expect(_count(parse, '&& !stale'), 4);
      expect(_count(parse, '"stage" to'), 2);
    });
  });

  group('2190 Lab-connect round 9 — LC8-1', () {
    test('LC8-1: native writer and wrapper carry the '
        'snapshot whole, stage literals live/stopped', () {
      // Round 8 pinned the two ends of the snapshot
      // contract (_stateFrom, parsePublishedState) but
      // not the links between them. Gutting the wrapper
      // to parsePublishedState(null), dropping the stage
      // put, or emptying a live stage assignment each
      // read an idle live Bridge as positively dead once
      // the snapshot aged out — LC6-1 exactly, lock
      // green. The whole chain, exact: stage assignment
      // -> publishState JSON -> state file ->
      // publishedState wrapper -> parse.
      final bridgeKt = _src(
        'android/app/src/main/kotlin/com/ralysnd/ember/'
        'BridgeVpnService.kt',
      );
      final flatKt = _flat(bridgeKt);
      // Writer and reader name the same file in the same
      // directory: one shared constant, exactly its
      // definition plus the two uses, and the wrapper's
      // workDir is the filesDir the writer writes to.
      expect(flatKt, contains('const val STATE_FILE = "bridge_state.json"'));
      expect(_count(flatKt, 'STATE_FILE'), 3);
      expect(
        flatKt,
        contains(
          'private fun workDir(context: Context) = '
          'context.filesDir',
        ),
      );
      // Live stage literals are non-empty and published;
      // the stopped stage is cleared and published.
      // Each in its assignment context, so emptying or
      // unpublishing one breaks its chain.
      expect(
        flatKt,
        contains(
          'error = "" stage = "starting" '
          'killSwitchHeld = false '
          'startForeground(NOTIFICATION_ID, notification()) '
          'publishState()',
        ),
      );
      expect(
        flatKt,
        contains(
          'private fun onBridgeTrafficProven('
          'up: Long, down: Long) { '
          'trafficProven = true ready = true '
          'upBytes = up downBytes = down '
          'stage = "connected" publishState() '
          'updateNotification() }',
        ),
      );
      expect(
        flatKt,
        contains(
          'synchronized(statePublishLock) { '
          'if (running) { stage = "waiting-proof" '
          'publishState() } }',
        ),
      );
      expect(
        flatKt,
        contains(
          'killSwitchHeld = true '
          'stage = "kill-switch-held" publishState() '
          'updateNotification()',
        ),
      );
      expect(
        flatKt,
        contains(
          'synchronized(statePublishLock) { '
          'stage = "" error = "" publishState() }',
        ),
      );
      // publishState whole body: every put, stage and
      // publishedAtMs included, written atomically to
      // the shared state file under the publish lock.
      final publish = _region(
        bridgeKt,
        'private fun publishState()',
        'private fun createNotificationChannel()',
      );
      expect(
        publish,
        contains(
          'private fun publishState() { try { '
          'synchronized(statePublishLock) { '
          'if (ready != lastPublishedReady) { '
          'connectGen++ lastPublishedReady = ready } '
          'val json = JSONObject() '
          '.put("running", running) '
          '.put("ready", ready) '
          '.put("trafficProven", trafficProven) '
          '.put("up", upBytes) '
          '.put("down", downBytes) '
          '.put("name", sessionName) '
          '.put("kind", sessionKind) '
          '.put("sinceMs", startedAtMs) '
          '.put("stage", stage) '
          '.put("error", error) '
          '.put("killSwitchHeld", killSwitchHeld) '
          '.put("connectGen", connectGen) '
          '.put("publishedAtMs", System.currentTimeMillis()) '
          'AtomicFile.writeText('
          'File(filesDir, STATE_FILE), json.toString()) '
          '} if (running || killSwitchHeld) '
          'armRepublish() } catch (_: Throwable) { } }',
        ),
      );
      expect(_count(publish, '.put("stage", stage)'), 1);
      // publishedState wrapper whole body: the file's
      // text reaches parsePublishedState; only a missing
      // or unreadable file reads the stopped defaults.
      final wrapper = _region(
        bridgeKt,
        'fun publishedState(context: Context)',
        'fun parsePublishedState(',
      );
      expect(
        wrapper,
        contains(
          'fun publishedState(context: Context): '
          'Map<String, Any?> { '
          'val file = File(workDir(context), STATE_FILE) '
          'if (!file.isFile) return parsePublishedState(null) '
          'return try { '
          'parsePublishedState(file.readText()) '
          '} catch (_: Throwable) { '
          'parsePublishedState(null) } }',
        ),
      );
    });

    test('LC8-1: bridgeState handler and Dart state() '
        'carry the snapshot whole', () {
      // The channel links between the wrapper and
      // _stateFrom: the MainActivity handler must return
      // publishedState itself (a stopped-defaults map
      // reintroduces LC6-1), and BridgePlatform.state()
      // must feed that reply through _stateFrom and
      // _withStartError whole — no field, stage above
      // all, dropped or defaulted on the way.
      final mainKt = _src(
        'android/app/src/main/kotlin/com/ralysnd/ember/'
        'MainActivity.kt',
      );
      final flatMain = _flat(mainKt);
      expect(
        flatMain,
        contains(
          'val channel = MethodChannel('
          'flutterEngine.dartExecutor.binaryMessenger, '
          '"app/android")',
        ),
      );
      expect(
        flatMain,
        contains(
          '"bridgeState" -> { result.success('
          'BridgeVpnService.publishedState(this)) }',
        ),
      );
      expect(_count(flatMain, '"bridgeState"'), 1);
      final bridgePlatform = _src('lib/xray/bridge_platform.dart');
      final flatDart = _flat(bridgePlatform);
      expect(
        flatDart,
        contains(
          "static const _channel = "
          "MethodChannel('app/android');",
        ),
      );
      expect(_count(flatDart, "'bridgeState'"), 1);
      // state() whole body.
      expect(
        flatDart,
        contains(
          'static Future<BridgeState> state() async { '
          'try { return _withStartError( _stateFrom( '
          'await _channel.invokeMapMethod<String, dynamic>'
          "('bridgeState'), ), lastStartError, ); "
          '} catch (e) { '
          "return BridgeState(stage: 'error', error: '\$e'); "
          '} }',
        ),
      );
      // _withStartError whole body: the start-error wrap
      // preserves every snapshot field, stage included
      // (only an idle stage is renamed to error).
      final withStartError = _region(
        bridgePlatform,
        'BridgeState _withStartError(',
        'class BridgePlatform',
      );
      expect(
        withStartError,
        contains(
          'BridgeState _withStartError('
          'BridgeState s, String startError) { '
          'if (s.running || s.error.isNotEmpty || '
          'startError.isEmpty) return s; '
          'return BridgeState( '
          'available: s.available, '
          'running: s.running, '
          'ready: s.ready, '
          "stage: s.stage == 'idle' ? 'error' : s.stage, "
          'error: startError, '
          'logTail: s.logTail, '
          'trafficProven: s.trafficProven, '
          'upBytes: s.upBytes, '
          'downBytes: s.downBytes, '
          'name: s.name, '
          'kind: s.kind, '
          'killSwitchHeld: s.killSwitchHeld, ); }',
        ),
      );
    });
  });
}
