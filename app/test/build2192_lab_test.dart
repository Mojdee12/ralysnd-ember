// Build 2192 — owner device verdict on v2191: VPN opened
// by itself mid-Lab-test, all tests failed, selection
// broken, no ping ordering; plus a fresh session-proof
// failure on 2191. Pins:
//  - winner = fastest confirmed realMs, not first works;
//  - display order by ping, fresh before saved, blocked
//    last, untested last;
//  - real-check failure stage carried onto the result and
//    persisted ('rerr');
//  - progress callbacks: probing -> held -> real-check;
//  - source locks: Lab phase never opens/borrows TUN
//    (no setOn/_stopTunnel/connecting stamp in phase),
//    throwaway SOCKS fetch native+platform, proof
//    counter-evidence fallback, credential selection
//    mirrors config builder, checkbox-only tick + row
//    select + 48dp Use-this, immediate notify on tick.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/dpi_lab.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String _src(String path) => File(path).readAsStringSync();

Profile _profile() => Profile(
  id: 'lab-2192',
  name: 'Lab 2192',
  protocol: Protocol.vless,
  address: 'nl1.example.net',
  port: 443,
  uuidOrPassword: '00000000-0000-0000-0000-000000000000',
  network: 'tcp',
  security: 'tls',
  sni: 'nl1.example.net',
);

DpiLabResult _r(
  String id,
  DpiLabVerdict v, {
  int ms = -1,
  int realMs = -1,
  String realError = '',
}) => DpiLabResult(
  candidate: dpiLabCandidateById(id)!,
  verdict: v,
  ms: ms,
  exitCountry: '',
  p0: ms,
  p1: ms,
  p2: ms,
  realMs: realMs,
  realError: realError,
);

void main() {
  group('Build 2192 — ping ordering and fastest winner', () {
    test('winner is the fastest confirmed, not the first works', () {
      final results = [
        _r('s0', DpiLabVerdict.works, ms: 90, realMs: 900),
        _r('s1', DpiLabVerdict.works, ms: 120, realMs: 400),
        _r('s2', DpiLabVerdict.works, ms: 80, realMs: -1),
      ];
      expect(dpiLabWinner(results)?.candidate.id, 's1');
    });

    test('winner tie breaks by quick ms', () {
      final results = [
        _r('s0', DpiLabVerdict.works, ms: 200, realMs: 500),
        _r('s1', DpiLabVerdict.works, ms: 100, realMs: 500),
      ];
      expect(dpiLabWinner(results)?.candidate.id, 's1');
    });

    test('ordered candidates: fresh by ping, saved below, blocked '
        'and untested last', () {
      final candidates = dpiLabCandidatesFor(_profile());
      final ids = [for (final c in candidates) c.id];
      expect(ids.length, greaterThan(6));
      final fresh = [
        _r(ids[0], DpiLabVerdict.works, ms: 90, realMs: 900),
        _r(ids[1], DpiLabVerdict.works, ms: 120, realMs: 400),
        _r(ids[2], DpiLabVerdict.realFailed, ms: 70, realError: 'tls'),
        _r(ids[3], DpiLabVerdict.blocked),
        _r(ids[4], DpiLabVerdict.freezes, ms: 60),
      ];
      final saved = {
        ids[5]: DpiLabSavedResult.of(
          _r(ids[5], DpiLabVerdict.works, ms: 50, realMs: 100),
          measuredMs: 1000,
          networkFp: 'wifi:x',
        ),
      };
      final ordered = dpiLabOrderedCandidates(
        candidates: candidates,
        fresh: fresh,
        saved: saved,
      );
      final orderedIds = [for (final c in ordered) c.id];
      // Fastest fresh works first, then slower works, then
      // freezes (quick 60), realFailed (quick 70), blocked;
      // saved works (even though fastest) below ALL fresh;
      // untested after saved.
      expect(orderedIds.sublist(0, 6), [
        ids[1],
        ids[0],
        ids[4],
        ids[2],
        ids[3],
        ids[5],
      ]);
      expect(orderedIds.length, ids.length);
    });

    test('realError persists through the saved book', () {
      final live = _r(
        's0',
        DpiLabVerdict.realFailed,
        ms: 90,
        realError: 'short-body',
      );
      final saved = DpiLabSavedResult.of(
        live,
        measuredMs: 1234,
        networkFp: 'wifi:y',
      );
      expect(saved.toJson()['rerr'], 'short-body');
      final back = DpiLabSavedResult.fromJson('s0', saved.toJson());
      expect(back?.realError, 'short-body');
      expect(back!.toResult()!.realError, 'short-body');
    });
  });

  group('Build 2192 — progress and real-check stage', () {
    test('progress reports probing, held, real-check; failure '
        'stage lands on the result', () async {
      var mi = 0;
      final measures = [90];
      final progress = <String>[];
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: (config) async {
          final ms = mi < measures.length ? measures[mi++] : -1;
          return {'ms': ms, 'ip': '', 'countryCode': 'NL'};
        },
        endure: (config) async => {'p0': 90, 'p1': 95, 'p2': 92, 'held': 1},
        realCheck: (candidate, shaped) async =>
            const RealPathOutcome.fail('tls'),
        onProgress: (id, phase) => progress.add('$id:$phase'),
      );
      expect(results.first.verdict, DpiLabVerdict.realFailed);
      expect(results.first.realError, 'tls');
      expect(progress, contains('s0:probing'));
      expect(progress, contains('s0:held'));
      expect(progress, contains('s0:real-check'));
      expect(
        progress.indexOf('s0:held'),
        lessThan(progress.indexOf('s0:real-check')),
      );
    });
  });

  group('Build 2192 — source locks', () {
    test('pubspec is 2.2.0+2192', () {
      expect(_src('pubspec.yaml'), contains('version: 2.2.0+2192'));
    });

    test('Lab phase never opens or borrows the TUN', () {
      final controller = _src('lib/xray/xray_controller.dart');
      final begin = controller.indexOf('Future<bool> beginRealPathPhase');
      final end = controller.indexOf('Future<List<DpiLabResult>> runDpiLab');
      expect(begin, greaterThan(0));
      expect(end, greaterThan(begin));
      final phase = controller.substring(begin, end);
      expect(phase, isNot(contains('XrayPlatform.setOn')));
      expect(phase, isNot(contains('_stopTunnel')));
      expect(phase, isNot(contains('connecting = true')));
      expect(phase, contains('socksPathFetch'));
      expect(phase, contains("r.error == 'core'"));
    });

    test('native throwaway SOCKS fetch + proof fallback exist', () {
      final tester = _src(
        'android/app/src/main/kotlin/com/ralysnd/ember/XrayTester.kt',
      );
      expect(tester, contains('fun socksPathFetch'));
      expect(tester, contains('fun liveSocksFetch'));
      expect(tester, contains('ownerUid'));
      expect(tester, contains('attemptRemaining'));
      final platform = _src('lib/xray/xray_platform.dart');
      expect(platform, contains('xraySocksPathFetch'));
      expect(platform, contains('xrayLiveSocksFetch'));
      final controller = _src('lib/xray/xray_controller.dart');
      expect(controller, contains('counter-evidence fallback'));
      expect(controller, contains('if (after >= core.bytes + 65536)'));
      expect(controller, contains('liveSocksFetch'));
    });

    test('SOCKS credential selection mirrors the config builder', () {
      final controller = _src('lib/xray/xray_controller.dart');
      expect(controller, isNot(contains('_lanUser')));
      expect(controller, contains('settings.localProxyAuthReady'));
      expect(controller, contains('String get _socksUser'));
    });

    test('page: checkbox-only tick, row select, 48dp Use-this, '
        'ordered rows, phase banner', () {
      final page = _src('lib/ui/ember/dpi_lab_page.dart');
      expect(page, contains('dpiLabOrderedCandidates'));
      expect(page, contains('ValueKey(orderedCandidates[i].id)'));
      expect(page, contains('emberDpiLabPageRealCheckPhase'));
      expect(page, contains('emberDpiLabPageBlockedUseThis'));
      expect(page, contains('width: 84,\n                  height: 48'));
      expect(page, contains('dpiLabHeldCandidateIds'));
      expect(page, contains('_filedId'));
    });

    // PIN UPDATED 2192 (adversarial r4): the r4 guards
    // that had no pin — strategy refresh refuses
    // mid-run, row select refuses empty/aged saved
    // evidence, zapret start entry/catch stops are
    // ownership-guarded, begin refuses an empty run
    // fingerprint and the check re-validates it
    // after the fetch. PIN UPDATED 2192 (adversarial
    // r5): _sessionLanStamped adoption gate, post-fetch
    // transport sample + empty-fp null, connect-funnel
    // zap reap else-branch, synchronous zap claim,
    // Lab-direct zap start, refresh install-time
    // recheck, _connectNow filed-fp mismatch refusal.
    // PIN UPDATED 2192 (adversarial r6): LAN restamp
    // before every rotateConfig site, stamp cleared
    // in _stopTunnel, zap reap in connectWarp/
    // _connectBridge/_connectAwg, Lab zap recheck
    // before start + zapStarted early, _connectNow
    // fingerprint refresh before the filed-fp compare.
    test('adversarial r4/r5/r6 guards: refresh/selectRow/zap/'
        'fingerprint', () {
      final controller = _src('lib/xray/xray_controller.dart');
      // (5) refreshDpiStrategies refuses while a Lab
      // run is in flight, before any feed fetch — the
      // registry held candidates resolve against is
      // never replaced mid-run.
      final refreshAt = controller.indexOf(
        'Future<String> refreshDpiStrategies()',
      );
      expect(refreshAt, greaterThan(0));
      final refresh = controller.substring(
        refreshAt,
        controller.indexOf('fetchDpiStrategyFeedBody(', refreshAt),
      );
      expect(
        refresh,
        contains(
          'if (_dpiLabRunning) {\n'
          "      return 'Strategy updates wait until the Lab run '",
        ),
      );
      // PIN UPDATED 2192 (adversarial r5): install-time
      // _dpiLabRunning recheck — a run starting during
      // the feed fetch still blocks the registry swap.
      expect(
        controller,
        contains(
          '      if (_dpiLabRunning) {\n'
          "        return 'Strategy updates wait until the Lab run '\n"
          "            'finishes.';\n"
          '      }\n'
          '      dpiRemoteStrategies = '
          'installDpiRemoteStrategies(parsed);',
        ),
      );
      // (6) selectRow refuses empty/aged saved
      // evidence (and another network's), explaining
      // instead of filing, before onPickManually.
      final page = _src('lib/ui/ember/dpi_lab_page.dart');
      final selectAt = page.indexOf('void selectRow() {');
      expect(selectAt, greaterThan(0));
      final select = page.substring(
        selectAt,
        page.indexOf('onPickManually(', selectAt),
      );
      expect(select, contains('saved.networkFp.isEmpty'));
      expect(select, contains('xray.networkFp.isEmpty'));
      expect(select, contains('saved.networkFp != xray.networkFp'));
      expect(
        select,
        contains(
          'DateTime.now().millisecondsSinceEpoch - '
          'saved.measuredMs >\n'
          '                  DpiLabMemory.maxAgeMs',
        ),
      );
      expect(
        select,
        contains('onExplainMessage(l.emberDpiLabPageBlockedUseThis);'),
      );
      // (4) _startZapretForConnect: PIN UPDATED 2192
      // (adversarial r5) claims _sessionZapretStrategy
      // synchronously at entry (before any await), so
      // Lab guards see session ownership throughout
      // the start window; the sidecar-ready stop
      // callback and the catch stop stay
      // ownership-guarded (2 guards).
      final zapAt = controller.indexOf(
        'Future<void> _startZapretForConnect(String strategy)',
      );
      expect(zapAt, greaterThan(0));
      final zap = controller.substring(
        zapAt,
        controller.indexOf('Future<void> _startDnsCrypt()', zapAt),
      );
      expect('if (_sessionZapretStrategy.isEmpty) {'.allMatches(zap).length, 2);
      final claimAt = zap.indexOf('_sessionZapretStrategy = strategy;');
      expect(claimAt, greaterThan(0));
      // Claim is the entry statement, immediately
      // before the first awaited stop.
      expect(
        zap,
        contains(
          '    _sessionZapretStrategy = strategy;\n'
          '    await ZapretPlatform.stop();',
        ),
      );
      expect(claimAt, lessThan(zap.indexOf('await ZapretPlatform.stop();')));
      expect(
        zap.indexOf('await ZapretPlatform.stop();'),
        lessThan(zap.indexOf('await ZapretPlatform.start(')),
      );
      expect(zap, contains('throw StateError(\'zapret-start\');'));
      // (3) begin refuses an empty run fingerprint;
      // the check re-validates it after the fetch,
      // before judging the verdict.
      expect(
        controller,
        contains(
          'if (_dpiLabCancelRequested || '
          '_dpiLabRunFp.isEmpty) {',
        ),
      );
      final checkAt = controller.indexOf(
        'Future<RealPathOutcome?> realPathCheck(',
      );
      final check = controller.substring(
        checkAt,
        controller.indexOf('Future<List<DpiLabResult>> runDpiLab(', checkAt),
      );
      final fetchAt = check.indexOf('XrayPlatform.socksPathFetch(');
      final revalidateAt = check.indexOf(
        'await refreshNetworkFingerprint();',
        fetchAt,
      );
      expect(fetchAt, greaterThan(0));
      expect(revalidateAt, greaterThan(fetchAt));
      expect(
        check.indexOf("r.error == 'core'", fetchAt),
        greaterThan(revalidateAt),
      );
      expect(check, contains('ran across a network change'));
      // PIN UPDATED 2192 (adversarial r5): post-fetch
      // transport sample + empty-fp null, judged
      // after the fetch and before the core verdict.
      expect(check, contains('final postSample = await _labStateSample();'));
      expect(check, contains('if (networkFp.isEmpty ||'));
      expect(check, contains('_labSampleFailed(postSample)'));
      expect(check.indexOf('final postSample'), greaterThan(fetchAt));
      expect(
        check.indexOf('final postSample'),
        lessThan(check.indexOf("r.error == 'core'", fetchAt)),
      );
      // PIN UPDATED 2192 (adversarial r5): Lab realcheck
      // starts zap directly, refuses connecting, never
      // writes the session field.
      expect(check, contains('if (connecting) return null;'));
      expect(check, contains('await ZapretPlatform.stop();'));
      expect(
        check,
        contains(
          'await ZapretPlatform.start(\n'
          '            buildZapretArgs(shaped.zapretStrategy),',
        ),
      );
      expect(check, contains('await _awaitSidecarReady('));
      expect(check, isNot(contains('_startZapretForConnect')));
      expect(check, isNot(contains('_sessionZapretStrategy =')));
      // PIN UPDATED 2192 (adversarial r5):
      // _sessionLanStamped flag + adoption fallback
      // gate; both stamps land immediately before setOn.
      expect(controller, contains('bool _sessionLanStamped = false;'));
      expect(
        controller,
        contains(
          'if (!_sessionLanStamped || _sessionLanShare || '
          'settings.lanShareEnabled) {',
        ),
      );
      expect(
        controller,
        contains(
          '_sessionLanShare = settings.lanShareEnabled;\n'
          '      _sessionLanStamped = true;\n'
          '      await XrayPlatform.setOn(',
        ),
      );
      // PIN UPDATED 2192 (adversarial r5): connect-funnel
      // zap reap else-branch — a session without a zap
      // strategy reaps a Lab-orphaned proxy, but only
      // while no session owns it.
      expect(
        controller,
        contains(
          'await _startZapretForConnect(dialProfile.zapretStrategy);\n'
          '        checkAlive();\n'
          '      } else if (_sessionZapretStrategy.isEmpty) {',
        ),
      );
      final reapAt = controller.indexOf(
        '} else if (_sessionZapretStrategy.isEmpty) {',
      );
      expect(reapAt, greaterThan(0));
      expect(
        controller.substring(reapAt, reapAt + 400),
        contains('await ZapretPlatform.stop();'),
      );
      // PIN UPDATED 2192 (adversarial r5): _connectNow
      // filed-fp mismatch refusal — a filed pick from
      // another (or an empty) fingerprint is refused
      // before any connect/switch race check.
      final connectAt = page.indexOf('Future<void> _connectNow()');
      expect(connectAt, greaterThan(0));
      final connectNow = page.substring(
        connectAt,
        page.indexOf('if (xray.state.paused)', connectAt),
      );
      expect(
        connectNow,
        contains(
          'if (_filedId.isNotEmpty &&\n'
          '        (_filedFp.isEmpty || '
          '_filedFp != xray.networkFp)) {',
        ),
      );
      expect(
        connectNow.indexOf('_filedFp != xray.networkFp'),
        lessThan(connectNow.indexOf('if (xray.connecting')),
      );
      // PIN UPDATED 2192 (adversarial r6): _connectNow
      // refreshes the network fingerprint before the
      // filed-fp compare, so the compare never judges
      // against a stale fingerprint.
      expect(
        connectNow,
        contains(
          'await xray.refreshNetworkFingerprint();\n'
          '    if (!mounted) return;\n'
          '    if (_filedId.isNotEmpty &&\n'
          '        (_filedFp.isEmpty || '
          '_filedFp != xray.networkFp)) {',
        ),
      );
      expect(
        connectNow.indexOf('await xray.refreshNetworkFingerprint();'),
        lessThan(connectNow.indexOf('_filedFp != xray.networkFp')),
      );
      // PIN UPDATED 2192 (adversarial r6): Lab zap
      // ownership/connecting/cancel recheck after the
      // stop await, immediately before start;
      // zapStarted set right after a successful
      // start, before the readiness wait.
      expect(
        check,
        contains(
          'await ZapretPlatform.stop();\n'
          '          if (_sessionZapretStrategy.isNotEmpty ||\n'
          '              connecting ||\n'
          '              _dpiLabCancelRequested) {\n'
          '            return null;\n'
          '          }\n'
          '          final started = await ZapretPlatform.start(',
        ),
      );
      expect(
        check,
        contains(
          "if (!started) throw StateError('zapret-start');\n"
          '          zapStarted = true;\n'
          '          await _awaitSidecarReady(',
        ),
      );
      expect(
        check.indexOf('zapStarted = true;'),
        lessThan(check.indexOf('await _awaitSidecarReady(')),
      );
      // PIN UPDATED 2192 (adversarial r6): LAN restamp
      // before every rotateConfig site — both watchdog
      // rotations in _escalateShape and the seamless
      // switch — so a rotation never carries a stale
      // LAN-share stamp into the proof fallback gate.
      String region(String start, String end) {
        final s = controller.indexOf(start);
        expect(s, greaterThan(0), reason: start);
        final e = controller.indexOf(end, s);
        expect(e, greaterThan(s), reason: end);
        return controller.substring(s, e);
      }

      final escalate = region(
        'Future<void> _escalateShape()',
        'void _resetWatchdogBases()',
      );
      expect(
        'XrayPlatform.rotateConfig('.allMatches(escalate).length,
        2,
      );
      expect(
        '_sessionLanStamped = true;'.allMatches(escalate).length,
        2,
      );
      expect(
        '_sessionLanShare = settings.lanShareEnabled;'
            .allMatches(escalate)
            .length,
        2,
      );
      // Each restamp precedes its rotation: first
      // restamp before first rotate, last restamp
      // before last rotate.
      expect(
        escalate.indexOf('_sessionLanStamped = true;'),
        lessThan(escalate.indexOf('XrayPlatform.rotateConfig(')),
      );
      expect(
        escalate.lastIndexOf('_sessionLanStamped = true;'),
        lessThan(escalate.lastIndexOf('XrayPlatform.rotateConfig(')),
      );
      expect(
        escalate.lastIndexOf('_sessionLanStamped = true;'),
        greaterThan(escalate.indexOf('XrayPlatform.rotateConfig(')),
      );
      final switchServer = region(
        'Future<bool> switchServer(',
        'Future<void> _switchOrConnect(',
      );
      expect(
        'XrayPlatform.rotateConfig('.allMatches(switchServer).length,
        1,
      );
      expect(
        '_sessionLanStamped = true;'.allMatches(switchServer).length,
        1,
      );
      expect(
        switchServer.indexOf(
          '_sessionLanShare = settings.lanShareEnabled;',
        ),
        lessThan(switchServer.indexOf('_sessionLanStamped = true;')),
      );
      expect(
        switchServer.indexOf('_sessionLanStamped = true;'),
        lessThan(
          switchServer.indexOf('await XrayPlatform.rotateConfig(config);'),
        ),
      );
      // No rotateConfig site anywhere lacks a restamp:
      // 3 rotations, 4 stamps (the 4th is the setOn
      // connect stamp pinned above).
      expect(
        'XrayPlatform.rotateConfig('.allMatches(controller).length,
        3,
      );
      expect(
        '_sessionLanStamped = true;'.allMatches(controller).length,
        4,
      );
      // PIN UPDATED 2192 (adversarial r6): _stopTunnel
      // clears the LAN stamp as its first statement,
      // so an ended session never leaves a stamped
      // flag for an adopted/next session.
      expect(
        controller,
        contains(
          'Future<void> _stopTunnel() async {\n'
          '    _sessionLanStamped = false;',
        ),
      );
      // PIN UPDATED 2192 (adversarial r7): drop-path
      // clears beside both _clearLabDialState sites.
      expect(
        '_sessionLanStamped = false;'.allMatches(controller).length,
        4,
      );
      // PIN UPDATED 2192 (adversarial r6): zap reap in
      // connectWarp/_connectBridge/_connectAwg — a
      // Lab-orphaned proxy is stopped at connect entry
      // while no session owns it, before the other
      // engine is stopped / the tunnel funnel runs.
      const reap =
          'if (_sessionZapretStrategy.isEmpty) {\n'
          '      try {\n'
          '        await ZapretPlatform.stop();\n'
          '      } catch (_) {}\n'
          '    }';
      final warp = region(
        'Future<void> connectWarp(',
        'Future<bool> renewWarpIdentity()',
      );
      expect(warp, contains('connecting = true;\n    $reap'));
      expect(
        warp.indexOf(reap),
        lessThan(warp.indexOf('await stopOtherEngine?.call();')),
      );
      final bridge = region(
        'Future<bool> _connectBridge(Profile p)',
        'Future<void> connectWireGuardWithFallback(',
      );
      expect(
        bridge,
        contains('connecting = true;\n    notifyListeners();\n    $reap'),
      );
      expect(
        bridge.indexOf(reap),
        lessThan(bridge.indexOf('await stopOtherEngine?.call();')),
      );
      final awg = region(
        'Future<bool> _connectAwg(Profile p)',
        'Future<bool> switchServer(',
      );
      expect(awg, contains('connecting = true;\n    $reap'));
      expect(
        awg.indexOf(reap),
        lessThan(awg.indexOf('await stopOtherEngine?.call();')),
      );
    });

    test('tick notifies before the save completes', () {
      final controller = _src('lib/xray/xray_controller.dart');
      final at = controller.indexOf('setDpiLabCandidateExcluded');
      final body = controller.substring(at, at + 900);
      expect(
        body.indexOf('notifyListeners()'),
        lessThan(body.indexOf('await _save()')),
      );
    });
  });
}
