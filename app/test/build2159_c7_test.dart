// Build 2159 (B1/B2/B5) — workstream C7 engine-search cluster:
// Psiphon CDN-edge scan logic, WARP per-network learning +
// deep-search offer, dynamic protocol selection. All fakes, no
// network, no platform channels.
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/psiphon/edge_scan.dart';
import 'package:firefox_vpn/psiphon/psiphon_strategy.dart';
import 'package:firefox_vpn/warp/warp_learning.dart';
import 'package:firefox_vpn/xray/dynamic_selection.dart';

EdgeScanCandidate cand(String a, [String provider = 'akamai']) =>
    EdgeScanCandidate(address: a, sni: 'sni.$a', provider: provider);

void main() {
  group('B1 edge scan', () {
    test('candidates project the config-named edges (builtins)', () {
      final cs = edgeScanCandidates(builtinCdnEdges());
      expect(cs.length, builtinCdnEdges().length);
      expect(cs.where((c) => c.provider == 'akamai').length, 9);
      expect(cs.where((c) => c.provider == 'fastly').length, 5);
      expect(cs.first.sni, 'a1014.dscg.akamai.net');
    });

    test('reachable edges come back latency-ordered; early exit at K', () async {
      var launched = 0;
      Future<EdgeProbeOutcome> probe(EdgeScanCandidate c, Duration t) async {
        launched++;
        const lat = {'a': 90, 'b': 30, 'c': 60, 'd': 10, 'e': 5};
        return EdgeProbeOutcome(ok: true, ms: lat[c.address], ip: '1.2.3.4');
      }

      final r = await scanCdnEdges(
        [cand('a'), cand('b'), cand('c'), cand('d'), cand('e')],
        probe: probe,
        config: const EdgeScanConfig(
          concurrency: 1,
          successTarget: 3,
          budget: Duration(minutes: 1),
        ),
      );
      expect(r.end, EdgeScanEnd.targetReached);
      expect(r.reachable.map((h) => h.candidate.address), ['b', 'c', 'a']);
      expect(r.reachable.map((h) => h.ms), [30, 60, 90]);
      expect(launched, 3, reason: 'early exit: d and e never probed');
      expect(r.skippedCount, 2);
    });

    test('budget cut-off: no probe launches after the budget', () async {
      var fakeNow = DateTime.fromMillisecondsSinceEpoch(0);
      var launched = 0;
      Future<EdgeProbeOutcome> probe(EdgeScanCandidate c, Duration t) async {
        launched++;
        fakeNow = fakeNow.add(const Duration(seconds: 4));
        return const EdgeProbeOutcome(ok: true, ms: 50);
      }

      final r = await scanCdnEdges(
        [cand('a'), cand('b'), cand('c'), cand('d')],
        probe: probe,
        config: const EdgeScanConfig(
          concurrency: 1,
          successTarget: 99,
          budget: Duration(seconds: 10),
        ),
        now: () => fakeNow,
      );
      // t=0 launch a (now 4), t=4 launch b (now 8), t=8 launch c
      // (now 12), t=12 >= budget -> d never launches.
      expect(launched, 3);
      expect(r.end, EdgeScanEnd.budgetExhausted);
      expect(r.skippedCount, 1);
      expect(r.reachable.length, 3);
    });

    test('all-fail -> empty + honest reason', () async {
      Future<EdgeProbeOutcome> probe(EdgeScanCandidate c, Duration t) async =>
          EdgeProbeOutcome.failed;
      final r = await scanCdnEdges([cand('a'), cand('b')], probe: probe);
      expect(r.isEmpty, isTrue);
      expect(r.end, EdgeScanEnd.exhausted);
      expect(r.failedCount, 2);
      expect(r.reason, contains('No CDN edge answered'));
    });

    test('empty candidate list -> noCandidates', () async {
      final r = await scanCdnEdges(
        const [],
        probe: (c, t) async => EdgeProbeOutcome.failed,
      );
      expect(r.end, EdgeScanEnd.noCandidates);
      expect(r.isEmpty, isTrue);
    });

    test('a throwing probe counts as a failure, not a crash', () async {
      Future<EdgeProbeOutcome> probe(EdgeScanCandidate c, Duration t) async {
        if (c.address == 'bad') throw StateError('boom');
        return const EdgeProbeOutcome(ok: true, ms: 42);
      }

      final r = await scanCdnEdges([cand('bad'), cand('good')], probe: probe);
      expect(r.reachable.single.candidate.address, 'good');
      expect(r.failedCount, 1);
    });
  });

  group('B2 warp learning', () {
    const pMasque = WarpAttemptParams(
      noiseMode: 'firewall',
      protocol: 'masque',
      transport: 'h3',
      scan: 'turbo',
      ipVersion: 'v4',
    );
    const pWg = WarpAttemptParams(
      noiseMode: '',
      protocol: 'wg',
      transport: '',
      scan: 'balanced',
      ipVersion: 'v4',
    );
    var nowMs = 1000000;
    DateTime fakeNow() => DateTime.fromMillisecondsSinceEpoch(nowMs);

    test('record -> persist -> reload round-trip keeps the winner', () async {
      final store = MemoryWarpLearningStore();
      final book = WarpLearning(store: store, now: fakeNow);
      await book.load();
      await book.recordOutcome('wifi:Home', pMasque, success: true);
      await book.recordOutcome('wifi:Home', pWg, success: false);
      expect(store.value, isNotNull);

      final book2 = WarpLearning(store: store, now: fakeNow);
      await book2.load();
      final w = book2.winnerFor('wifi:Home');
      expect(w?.params, pMasque);
      expect(w?.successes, 1);
      expect(book2.recordFor('wifi:Home')!.byParams[pWg.key]!.failures, 1);
      expect(book2.winnerFor('mobile:IR-MCI'), isNull);
    });

    test('winner-first ordering; unknown network keeps caller order', () async {
      final book = WarpLearning(store: MemoryWarpLearningStore(), now: fakeNow);
      await book.load();
      await book.recordOutcome('wifi', pWg, success: true);
      await book.recordOutcome('wifi', pWg, success: true);
      final ordered = book.orderCandidates('wifi', [pMasque, pWg]);
      expect(ordered.first, pWg);
      final untouched = book.orderCandidates('ethernet', [pMasque, pWg]);
      expect(untouched, [pMasque, pWg]);
    });

    test('failed-only shapes sort after never-tried shapes', () async {
      final book = WarpLearning(store: MemoryWarpLearningStore(), now: fakeNow);
      await book.load();
      await book.recordOutcome('wifi', pMasque, success: false);
      final ordered = book.orderCandidates('wifi', [pMasque, pWg]);
      expect(ordered, [pWg, pMasque]);
    });

    test('stale winner loses winner-first privilege after 30 days', () async {
      final book = WarpLearning(store: MemoryWarpLearningStore(), now: fakeNow);
      await book.load();
      await book.recordOutcome('wifi', pWg, success: true);
      expect(book.winnerFor('wifi'), isNotNull);
      nowMs += const Duration(days: 31).inMilliseconds;
      expect(book.winnerFor('wifi'), isNull);
      expect(book.isStaleWinner('wifi'), isTrue);
      nowMs -= const Duration(days: 31).inMilliseconds; // restore for others
    });

    test('deep-search offer logic', () {
      expect(
        decideDeepSearchOffer(const WarpNormalSearchOutcome(
          succeeded: true,
          candidatesFound: 0,
          elapsed: Duration(seconds: 5),
        )).offer,
        isFalse,
        reason: 'no offer after a success',
      );
      final empty = decideDeepSearchOffer(const WarpNormalSearchOutcome(
        succeeded: false,
        candidatesFound: 0,
        elapsed: WarpSearchBudgets.normal,
      ));
      expect(empty.offer, isTrue, reason: 'offer after an empty normal search');
      expect(empty.reason, contains('3 minutes'));
      expect(
        decideDeepSearchOffer(const WarpNormalSearchOutcome(
          succeeded: false,
          candidatesFound: 2,
          elapsed: Duration(seconds: 30),
        )).offer,
        isFalse,
        reason: 'candidates found but not connecting is not a search-depth problem',
      );
      expect(
        decideDeepSearchOffer(const WarpNormalSearchOutcome(
          succeeded: false,
          candidatesFound: 0,
          elapsed: Duration(seconds: 30),
          deepAlreadyTried: true,
        )).offer,
        isFalse,
      );
      expect(WarpSearchBudgets.deep, const Duration(minutes: 3));
    });
  });

  group('B5 dynamic selection', () {
    DelayOutcome ok(int ms) => DelayOutcome(delayMs: ms, failed: false);
    DelayOutcome bad() => const DelayOutcome(delayMs: -1, failed: true);
    ProfileDelayHistory hist(String name, List<DelayOutcome> o,
            {String protocol = 'vless', String engine = 'xray'}) =>
        ProfileDelayHistory(
          profileId: name,
          profileName: name,
          protocol: protocol,
          engine: engine,
          outcomes: o,
        );

    test('clear winner is chosen with the stable reason', () {
      final r = selectDynamically([
        hist('slow', [ok(400), ok(420), ok(390)]),
        hist('fast', [ok(80), ok(85), ok(78)]),
      ]);
      expect(r.chosen?.profileName, 'fast');
      expect(r.reason, contains('fastest stable on this network'));
    });

    test('flaky-fast does not beat consistently-good', () {
      final r = selectDynamically([
        hist('flaky', [ok(25), bad(), ok(30), bad()]),
        hist('stable', [ok(90), ok(95), ok(88), ok(92)]),
      ]);
      expect(r.chosen?.profileName, 'stable');
    });

    test('a single fast sample does not beat a consistently-good profile', () {
      final r = selectDynamically([
        hist('one-hit', [ok(20)]),
        hist('proven', [ok(70), ok(72), ok(68), ok(71)]),
      ]);
      expect(r.chosen?.profileName, 'proven');
    });

    test('failed-last-time profile is demoted', () {
      final r = selectDynamically([
        hist('was-fast', [ok(50), ok(55), ok(52), bad()]),
        hist('steady', [ok(90), ok(92), ok(88)]),
      ]);
      expect(r.chosen?.profileName, 'steady');
      expect(r.ranked.firstWhere((s) => s.history.profileName == 'was-fast').failedLast, isTrue);
    });

    test('all-failed -> no choice + reason', () {
      final r = selectDynamically([
        hist('a', [bad(), bad()]),
        hist('b', [bad()]),
      ]);
      expect(r.chosen, isNull);
      expect(r.reason, contains('failed'));
    });

    test('empty input -> no choice + reason', () {
      final r = selectDynamically(const []);
      expect(r.chosen, isNull);
      expect(r.reason, contains('No profiles'));
      final r2 = selectDynamically([hist('untested', const [])]);
      expect(r2.chosen, isNull);
      expect(r2.reason, contains('No delay-test results'));
    });

    test('sidecar-busy outcomes are inconclusive, not failures', () {
      final r = selectDynamically([
        hist('busy', [
          const DelayOutcome(delayMs: -1, failed: false, stage: 'sidecar-busy'),
        ]),
        hist('real', [ok(120), ok(118), ok(121)], engine: 'sing-box'),
      ]);
      expect(r.chosen?.profileName, 'real');
    });
  });
}
