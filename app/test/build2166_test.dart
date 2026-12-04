// Build 2166 — the DPI Lab's real-traffic verdict (owner's
// order 2026-12-04: «مثلا یوتوب چک کنه باش اگه باژ میشه پینگ
// بده» — check YouTube; if it opens, THEN give ping; if it
// fails, NO ping).
//
// What is pinned here:
//  - a pre-filter pass (the loopback quick test + endurance
//    hold) is NOT a confirmation any more when a real check
//    is wired: the candidate is HELD during the sweep and
//    graded afterwards by the real-path check;
//  - real-check FAIL ⇒ verdict realFailed, realMs -1,
//    displayMs -1 (no ping number exists to show), never
//    the run's winner, never auto-remembered — the owner's
//    manual pick may still file it, under its honest
//    verdict;
//  - real-check COULD-NOT-RUN (null outcome, a throwing
//    check, a phase that refuses to open) ⇒ unverified —
//    never confirmed, never failed;
//  - real-check PASS ⇒ works, and the ONLY delay the UI
//    may present is the real check's ms (displayMs ==
//    realMs); the pre-filter's quick ms stays on the
//    result as evidence but never surfaces as the ping —
//    not even on the legacy no-real-check path;
//  - the phase bracket: begin runs exactly once before
//    the first check, end exactly once after the last,
//    even when begin throws or the run is cancelled
//    mid-post-pass; a run cancelled during the sweep never
//    opens the phase at all (the phase borrows the user's
//    tunnel — it is not bounced for grades of "never
//    checked");
//  - probe order is preserved in the returned list: a
//    held result slots back into its probe position;
//  - the saved book persists the real delay under 'rms',
//    and a pre-2166 book (no 'rms' key) reads back with
//    realMs -1 — a legacy works row shows NO number rather
//    than resurrecting its quick-test ms as a ping.

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/dpi_lab.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

Profile _profile() => Profile(
  id: 'lab-2166',
  name: 'Lab 2166',
  protocol: Protocol.vless,
  address: 'nl1.example.net',
  port: 443,
  uuidOrPassword: '00000000-0000-0000-0000-000000000000',
  network: 'tcp',
  security: 'tls',
  sni: 'nl1.example.net',
);

/// Queue-driven probers in the build 2115 pattern: each
/// measure consumes one queued answer (-1 past the queue);
/// endurance consumes one queued hold map per ANSWERED
/// candidate (null past the queue).
({DpiLabMeasure measure, DpiLabEndure endure, List<String> probed}) _probers(
  List<int> measures,
  List<Map<String, int>?> holds,
) {
  final probed = <String>[];
  var mi = 0;
  var hi = 0;
  return (
    measure: (config) async {
      probed.add(config);
      final ms = mi < measures.length ? measures[mi++] : -1;
      return {'ms': ms, 'ip': '', 'countryCode': ms >= 0 ? 'NL' : ''};
    },
    endure: (config) async => hi < holds.length ? holds[hi++] : null,
    probed: probed,
  );
}

Map<String, int> _heldHold(int ms) => {'p0': ms, 'p1': ms + 5, 'p2': ms + 2, 'held': 1};

void main() {
  group('Build 2166 — the real check grades the pre-filter pass', () {
    test('a real-check FAIL is failed: no ping, no win, not remembered',
        () async {
      final f = _probers([90], [_heldHold(90)]);
      final seen = <DpiLabResult>[];
      var checksAtFirstRealCall = -1;
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: f.measure,
        endure: f.endure,
        onResult: seen.add,
        realCheck: (candidate, shaped) async {
          // The held candidate must NOT have been reported
          // during the sweep: at the moment the real check
          // first runs, no emitted result is the passer.
          checksAtFirstRealCall = seen
              .where((r) => r.candidate.id == candidate.id)
              .length;
          return const RealPathOutcome.fail();
        },
      );
      final r = results.first;
      expect(r.candidate.id, 's0');
      expect(r.verdict, DpiLabVerdict.realFailed);
      // The quick evidence survives as evidence…
      expect(r.ms, 90);
      // …but there is NO ping: neither the real delay nor
      // the displayable delay exists.
      expect(r.realMs, -1);
      expect(r.displayMs, -1);
      // Not a win, never auto-filed; the owner's own tap
      // may still file it as a pick.
      expect(dpiLabWinner(results), isNull);
      expect(dpiLabCanRemember(r, manual: false), isFalse);
      expect(dpiLabCanRemember(r, manual: true), isTrue);
      // The held result was emitted exactly once — graded,
      // in the post-pass, never as a sweep-time works.
      expect(checksAtFirstRealCall, 0);
      expect(seen.where((x) => x.candidate.id == 's0').length, 1);
      expect(
        seen.any((x) => x.verdict == DpiLabVerdict.works),
        isFalse,
      );
      // The emitted stream and the returned list carry the
      // SAME result instances, each exactly once — but not
      // in the same order: emissions land as they are graded
      // (the held passer is emitted last, in the post-pass),
      // while the returned list is probe-ordered (design
      // D3). Identity-set equality is the lock; ordering of
      // the returned list is pinned by the probe-order test
      // below.
      expect(seen.length, results.length);
      expect(seen.toSet().length, seen.length);
      expect(seen.toSet(), results.toSet());
    });

    test('a real check that could not run grades unverified, never '
        'confirmed', () async {
      final f = _probers([90], [_heldHold(90)]);
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: f.measure,
        endure: f.endure,
        realCheck: (candidate, shaped) async => null,
      );
      final r = results.first;
      expect(r.verdict, DpiLabVerdict.unverified);
      expect(r.realMs, -1);
      expect(r.displayMs, -1);
      expect(dpiLabWinner(results), isNull);
      expect(dpiLabCanRemember(r, manual: false), isFalse);
      expect(dpiLabCanRemember(r, manual: true), isTrue);
    });

    test('a throwing real check is a check that could not run', () async {
      final f = _probers([90], [_heldHold(90)]);
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: f.measure,
        endure: f.endure,
        realCheck: (candidate, shaped) async =>
            throw StateError('session would not start'),
      );
      expect(results.first.verdict, DpiLabVerdict.unverified);
      expect(results.first.displayMs, -1);
    });

    test('a real-check PASS confirms, and the displayed ping is the '
        'real delay — never the quick ms', () async {
      final f = _probers([90], [_heldHold(90)]);
      final events = <String>[];
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: f.measure,
        endure: f.endure,
        beginRealChecks: () async => events.add('begin'),
        endRealChecks: () async => events.add('end'),
        realCheck: (candidate, shaped) async {
          events.add('check:${candidate.id}');
          return const RealPathOutcome.pass(812);
        },
      );
      final r = results.first;
      expect(r.verdict, DpiLabVerdict.works);
      expect(r.ms, 90, reason: 'quick evidence stays on the result');
      expect(r.realMs, 812);
      expect(r.displayMs, 812, reason: 'the ONLY ping shown is real');
      expect(dpiLabWinner(results)?.candidate.id, 's0');
      expect(dpiLabCanRemember(r, manual: false), isTrue);
      // The phase bracketed the checks exactly once.
      expect(events, ['begin', 'check:s0', 'end']);
    });

    test('probe order is preserved: an early real-fail does not move '
        'the later real-pass out of its slot', () async {
      final f = _probers([90, 100], [_heldHold(90), _heldHold(100)]);
      final outcomes = <RealPathOutcome?>[
        const RealPathOutcome.fail(),
        const RealPathOutcome.pass(640),
      ];
      var oi = 0;
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: f.measure,
        endure: f.endure,
        realCheck: (candidate, shaped) async => outcomes[oi++],
      );
      expect(results[0].candidate.id, 's0');
      expect(results[0].verdict, DpiLabVerdict.realFailed);
      expect(results[0].displayMs, -1);
      expect(results[1].verdict, DpiLabVerdict.works);
      expect(results[1].realMs, 640);
      expect(results[1].displayMs, 640);
      expect(dpiLabWinner(results)?.candidate.id, results[1].candidate.id);
    });

    test('a phase that refuses to open grades every held candidate '
        'unverified — and still closes', () async {
      final f = _probers([90, 100], [_heldHold(90), _heldHold(100)]);
      var checkCalls = 0;
      var endCalls = 0;
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: f.measure,
        endure: f.endure,
        beginRealChecks: () async =>
            throw StateError('real-phase-refused'),
        endRealChecks: () async => endCalls++,
        realCheck: (candidate, shaped) async {
          checkCalls++;
          return const RealPathOutcome.pass(500);
        },
      );
      expect(checkCalls, 0);
      expect(endCalls, 1);
      expect(results[0].verdict, DpiLabVerdict.unverified);
      expect(results[1].verdict, DpiLabVerdict.unverified);
      expect(dpiLabWinner(results), isNull);
    });

    test('cancel during the sweep never opens the phase at all',
        () async {
      final f = _probers([90], [_heldHold(90)]);
      var beginCalls = 0;
      var endCalls = 0;
      var checkCalls = 0;
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: f.measure,
        endure: f.endure,
        // Cancel lands as soon as the first candidate has
        // been probed: the sweep stops, and the held pass
        // must grade unverified WITHOUT borrowing the
        // tunnel (no begin, no check, no end).
        isCancelled: () => f.probed.isNotEmpty,
        beginRealChecks: () async => beginCalls++,
        endRealChecks: () async => endCalls++,
        realCheck: (candidate, shaped) async {
          checkCalls++;
          return const RealPathOutcome.pass(500);
        },
      );
      expect(beginCalls, 0);
      expect(checkCalls, 0);
      expect(endCalls, 0);
      expect(results.length, 1);
      expect(results.single.verdict, DpiLabVerdict.unverified);
      expect(results.single.displayMs, -1);
    });

    test('cancel mid-post-pass: checked candidates keep their grade, '
        'the rest grade unverified, the phase still closes', () async {
      final f = _probers([90, 100], [_heldHold(90), _heldHold(100)]);
      var cancelled = false;
      var endCalls = 0;
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: f.measure,
        endure: f.endure,
        isCancelled: () => cancelled,
        endRealChecks: () async => endCalls++,
        realCheck: (candidate, shaped) async {
          cancelled = true; // the owner's stop lands here
          return const RealPathOutcome.pass(700);
        },
      );
      expect(results[0].verdict, DpiLabVerdict.works);
      expect(results[0].realMs, 700);
      expect(results[1].verdict, DpiLabVerdict.unverified);
      expect(results[1].displayMs, -1);
      expect(endCalls, 1);
    });

    test('without a real check the sweep is the pre-2166 behaviour — '
        'and even then the quick ms is not a displayable ping', () async {
      final f = _probers([90], [_heldHold(90)]);
      final results = await runDpiLabDiscovery(
        profile: _profile(),
        settings: XraySettings(),
        measure: f.measure,
        endure: f.endure,
      );
      final r = results.first;
      expect(r.verdict, DpiLabVerdict.works);
      expect(r.realMs, -1);
      expect(r.displayMs, -1,
          reason: 'a loopback number is never presented as ping');
      expect(dpiLabWinner(results)?.candidate.id, 's0');
    });
  });

  group('Build 2166 — the saved book keeps the real delay', () {
    test("'rms' round-trips: a saved works row keeps its real ping",
        () {
      final live = DpiLabResult(
        candidate: dpiLabCandidateById('s0')!,
        verdict: DpiLabVerdict.works,
        ms: 90,
        exitCountry: 'NL',
        p0: 90,
        p1: 95,
        p2: 92,
        realMs: 812,
      );
      final saved = DpiLabSavedResult.of(
        live,
        measuredMs: 1700000000000,
        networkFp: 'fp-2166',
      );
      expect(saved.toJson()['rms'], 812);
      final back = DpiLabSavedResult.fromJson('s0', saved.toJson());
      expect(back, isNotNull);
      expect(back!.realMs, 812);
      expect(back.toResult()!.displayMs, 812);
    });

    test('a pre-2166 book row (no rms key) reads back with no real '
        'delay — its quick ms never resurfaces as a ping', () {
      final legacy = <String, dynamic>{
        'v': 'works',
        'ms': 90,
        'cc': 'NL',
        'p0': 90,
        'p1': 95,
        'p2': 92,
        'at': 1700000000000,
        'net': 'fp-legacy',
      };
      final back = DpiLabSavedResult.fromJson('s0', legacy);
      expect(back, isNotNull);
      expect(back!.verdict, DpiLabVerdict.works);
      expect(back.realMs, -1);
      expect(back.toResult()!.displayMs, -1);
    });

    test('the new verdicts round-trip by name', () {
      for (final v in [DpiLabVerdict.realFailed, DpiLabVerdict.unverified]) {
        final saved = DpiLabSavedResult(
          candidateId: 's0',
          verdict: v,
          ms: 90,
          exitCountry: 'NL',
          p0: 90,
          p1: 95,
          p2: 92,
          measuredMs: 1700000000000,
          networkFp: 'fp-2166',
        );
        final back = DpiLabSavedResult.fromJson('s0', saved.toJson());
        expect(back, isNotNull);
        expect(back!.verdict, v);
        expect(back.toResult()!.displayMs, -1);
      }
    });
  });
}
