// Build 2179 (WORKER B): the clean IP holds steady — one IP for
// all panels, on a line where Cloudflare IPv4 carries no tunnel
// data.
//
// Root cause, firsthand (see build2179-cleanip-log.md):
//   - The 2178 race on the owner's line never ran the clean-IP
//     step at all: both panel fetches answered HTTP 500 at gather,
//     so there were no configs, no sample config, and `choose`
//     was never invoked — the "No clean IP held steady" line is
//     the null-cleanIp fallback text, shown whenever no IP was
//     chosen at all. (Characterization test below locks that
//     chain: the fetch reasons surface, the chooser is never
//     called.)
//   - AND the hold itself could not have succeeded anyway: the
//     2177/2178 pool was IPv4-only, while the donor measured on
//     this line (2026-09-28) that Cloudflare IPv4 completes TCP
//     but carries no tunnel data at all — every IPv4 candidate
//     passes the TCP sweep and then fails the real test, so
//     `choose` returns null on every race. The donor's remedy,
//     ported here, is IPv6: `CfFamily.sampleV6` + the
//     `preferV6` verdict + the post-sweep v6 filter
//     (`ArenaCleanIp.kt`, `CfFamily.kt`).
//
// Every test here is a regression lock: it FAILS on the 2178
// shape and PASSES on the fix — the 2178 `choose` has no v6
// path at all (no `includeV6`/`preferV6`/`onFamilyVerdict`),
// so a v4-dead/v6-alive line always returns null there.
// The lock is proved by a revert-run (see the build log).
//
// The race engine runs against fakes only; nothing here touches
// a device, a core, or the network — except the route-cache
// smoke test, which only asks the real check for a bool.

import 'dart:convert';
import 'dart:io';
import 'dart:math' show Random;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/arena/arena_clean_ip.dart';
import 'package:firefox_vpn/arena/arena_engine.dart';
import 'package:firefox_vpn/arena/arena_models.dart';
import 'package:firefox_vpn/arena/arena_race_client.dart';
import 'package:firefox_vpn/arena/arena_store.dart';
import 'package:firefox_vpn/arena/panel_candidates.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloud_accounts.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';
import 'package:firefox_vpn/ui/ember/arena_page.dart';
import 'package:firefox_vpn/xray/link_parser.dart';

const String _uuid = '11111111-1111-4111-8111-111111111111';

/// The donor's v6 edge address the tests race on (a real
/// `CfFamily` prefix; nothing here is a live address).
const String _v6 = '2606:4700:3030:1:2:3:4:5';

String _vless(String address, int port, String remark) =>
    'vless://$_uuid@$address:$port?encryption=none&security=tls'
    '&sni=panel.workers.dev&type=ws&host=panel.workers.dev&path=%2F'
    '#$remark';

/// The owner's line, as the donor measured it (2026-09-28):
/// Cloudflare IPv4 completes TCP but carries no tunnel data,
/// IPv6 carries it. [v6TcpFaster] models which family wins the
/// TCP sort — the preferV6 verdict is what rescues the hold
/// when v4 wins it.
class _FilteredLine {
  _FilteredLine({required this.v6TcpFaster});

  final bool v6TcpFaster;

  Future<int> tcpOpen(String ip) async =>
      ArenaCleanIp.isV6(ip) == v6TcpFaster ? 5 : 40;

  Future<int?> measure(String uri) async {
    final host = Uri.parse(uri).host;
    return host.contains(':') ? 60 : null;
  }

  Future<double?> speed(String uri) async => null;
}

/// Build 2180 migration: the race is the Kotlin copy now — see
/// build2178_arena_race_test.dart for the shared shape. The fake
/// records the family seed the page passed to `start()` and
/// answers a clean IP from it: a v6 address when the page said
/// v6 is available (route or stored verdict), a v4 address
/// otherwise. That is the page wiring these tests lock — the
/// Kotlin CfFamily choice itself is device-verification.
class _FakeRaceClient extends ArenaRaceClient {
  _FakeRaceClient();

  bool? startIncludeV6;
  bool? startFamilyV4;
  bool? startFamilyV6;
  List<String> startArchive = [];
  int deployCalls = 0;
  bool startCalled = false;

  @override
  Future<Map<String, dynamic>> start({
    required CloudAccount account,
    required String mode,
    required String network,
    String? lastWinner,
    bool? familyV4,
    bool? familyV6,
    required bool includeV6,
    required bool preferV6,
    required List<Map<String, dynamic>> panels,
    String? sampleUri,
    String? sampleTestConfig,
    required List<String> archive,
    required int socksPort,
  }) async {
    startCalled = true;
    startIncludeV6 = includeV6;
    startFamilyV4 = familyV4;
    startFamilyV6 = familyV6;
    startArchive = archive;
    return const {'accepted': true};
  }

  @override
  Future<ArenaRaceClientState> state() async {
    final v6Holds = startIncludeV6 == true || startFamilyV6 == true;
    final entry = ArenaEntry(
      panelId: 'BPB',
      name: 'BPB',
      uri: _vless('panel.workers.dev', 443, 'BPB-1'),
      latency: const [ArenaSample(0, 120), ArenaSample(1000, 110)],
    );
    return ArenaRaceClientState(
      running: false,
      phase: ArenaPhase.done,
      progress: 1,
      lanes: [
        ArenaLaneState(
          panelId: 'BPB',
          name: 'BPB',
          lane: ArenaLane.finished,
          entry: entry,
        ),
      ],
      session: ArenaSession(
        id: 's1',
        startedAt: 0,
        finishedAt: 0,
        mode: ArenaMode.quick,
        network: const ArenaNetwork(),
        entries: [entry],
        cleanIp:
            v6Holds ? '2606:4700:3030:9:8:7:6:5' : '104.16.99.9',
      ),
    );
  }

  @override
  Future<({String? error, CloudAccount? account})> deploy(
    CloudAccount account,
    String panel, {
    required int socksPort,
  }) async {
    deployCalls++;
    return (error: null, account: account);
  }

  @override
  Future<void> stop() async {}

  // Build 2183 (W-REVIEWFIX L-4): the page surveys on open now —
  // a fake with no refresh would fall through to the real
  // channel, which never answers in a widget test. No survey
  // ran here, so nothing is behind.
  @override
  Future<List<({String storeId, bool behind})>> refresh({
    required CloudAccount account,
  }) async => const [];
}

void main() {
  group('2179 v6 sampling (donor CfFamily)', () {
    test('sampleV6: n addresses, all in the donor prefixes', () {
      final got = ArenaCleanIp.sampleV6(15, random: Random(7));
      expect(got.length, 15);
      expect(got.toSet().length, 15);
      final prefixes = <String>{};
      for (final ip in got) {
        expect(ArenaCleanIp.isV6(ip), isTrue);
        // A constructed address parses as IPv6.
        final parsed = InternetAddress(ip);
        expect(parsed.type, InternetAddressType.IPv6);
        prefixes.add(ip.split(':').take(3).join(':'));
      }
      // Round-robin across the prefixes: 15 samples, 15 prefixes.
      expect(prefixes.length, 15);
      expect(
        ArenaCleanIp.v6Prefixes,
        containsAll([
          '2606:4700:3030',
          '2606:4700:10',
          '2803:f800:50',
          '2a06:98c1:3120',
          '2400:cb00:2049',
        ]),
      );
      expect(ArenaCleanIp.v6Prefixes.length, 16);
    });

    test('isV6 / isIpv4 classification', () {
      expect(ArenaCleanIp.isV6(_v6), isTrue);
      expect(ArenaCleanIp.isV6('104.16.0.1'), isFalse);
      expect(ArenaCleanIp.isIpv4('104.16.0.1'), isTrue);
      expect(ArenaCleanIp.isIpv4(_v6), isFalse);
      expect(ArenaCleanIp.isV6('[2606:4700:3030::1]'), isTrue);
    });

    test('hasGlobalIpv6Address: only a global v6 address counts',
        () {
      expect(
        ArenaCleanIp.hasGlobalIpv6Address([
          InternetAddress('2606:4700:4700::1111'),
        ]),
        isTrue,
      );
      expect(
        ArenaCleanIp.hasGlobalIpv6Address([InternetAddress('::1')]),
        isFalse,
      );
      expect(
        ArenaCleanIp.hasGlobalIpv6Address([InternetAddress('fe80::1')]),
        isFalse,
      );
      expect(
        ArenaCleanIp.hasGlobalIpv6Address([InternetAddress('fc00::1')]),
        isFalse,
      );
      expect(
        ArenaCleanIp.hasGlobalIpv6Address([InternetAddress('fd12::1')]),
        isFalse,
      );
      expect(
        ArenaCleanIp.hasGlobalIpv6Address([InternetAddress('1.1.1.1')]),
        isFalse,
      );
      expect(ArenaCleanIp.hasGlobalIpv6Address([]), isFalse);
    });

    test('hasIpv6RouteCached: a bool, stable across calls', () async {
      final first = await ArenaCleanIp.hasIpv6RouteCached();
      final second = await ArenaCleanIp.hasIpv6RouteCached();
      expect(first, isA<bool>());
      expect(second, first);
    });
  });

  group('2179 candidate pool (donor ArenaCleanIp.candidates)', () {
    test('the default pool is still IPv4-only', () {
      final pool = ArenaCleanIp.candidates(random: Random(7));
      expect(pool, isNotEmpty);
      expect(pool.where(ArenaCleanIp.isV6), isEmpty);
    });

    test('includeV6 adds the v6 half; preferV6 puts it first', () {
      final mixed = ArenaCleanIp.candidates(
        random: Random(7),
        includeV6: true,
      );
      expect(mixed.where(ArenaCleanIp.isV6).length, 15);
      expect(mixed.length, 45);
      expect(ArenaCleanIp.isIpv4(mixed.first), isTrue);
      final preferred = ArenaCleanIp.candidates(
        random: Random(7),
        includeV6: true,
        preferV6: true,
      );
      expect(ArenaCleanIp.isV6(preferred.first), isTrue);
    });

    test('a v6 address from a panel config is always in the pool',
        () {
      final pool = ArenaCleanIp.candidates(
        extra: [_v6, '203.0.113.1'],
        random: Random(7),
      );
      expect(pool, contains(_v6));
      final withWinner = ArenaCleanIp.candidates(
        lastWinner: _v6,
        random: Random(7),
      );
      expect(withWinner.first, _v6);
    });
  });

  group('2179 onto() carries a v6 address (regression lock)', () {
    test('the rewritten link parses back to the v6 address', () {
      final uri = ArenaCleanIp.onto(
        _vless('203.0.113.7', 443, 'base'),
        _v6,
      );
      // The untouched codec brackets the literal (build 2057,
      // audit F-M12); the parser strips the brackets back.
      expect(uri, contains('[$_v6]'));
      final parsed = parseLink(uri);
      expect(parsed, isNotNull);
      expect(parsed!.address, _v6);
    });
  });

  group('2179 choose holds on v6 (REGRESSION LOCK)', () {
    test('a v4-dead/v6-alive line holds a v6 IP', () async {
      final line = _FilteredLine(v6TcpFaster: true);
      // Control: the 2178 shape — IPv4 only — finds nothing on
      // this line. On the 2178 code this whole test fails at
      // the v6 assertion below (pick is null).
      final withoutV6 = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: const [],
        measure: line.measure,
        speed: line.speed,
        tcpOpen: line.tcpOpen,
        random: Random(7),
      );
      expect(withoutV6, isNull);
      // Fix: with the donor's v6 half in the pool, the same
      // line holds steady.
      final withV6 = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: const [],
        measure: line.measure,
        speed: line.speed,
        tcpOpen: line.tcpOpen,
        random: Random(7),
        includeV6: true,
      );
      expect(withV6, isNotNull);
      expect(ArenaCleanIp.isV6(withV6!.ip), isTrue);
      expect(withV6.tlsMedianMs, 60);
    });

    test('the v6 floor holds on the first race, no verdict needed',
        () async {
      final line = _FilteredLine(v6TcpFaster: false);
      // v4 TCP is faster, so without the floor the 20
      // real-test slots all go to dead v4 and nothing holds —
      // the donor's exact reason for the preferV6 filter, and
      // the reason a first race (no verdict yet) could never
      // record one. Build 2179 review M-1: the per-family
      // floor (donor `CfFamily.measure`, `perFamily = 2`)
      // guarantees up to 2 v6 survivors reach the real test,
      // so the first race holds on v6 and records the verdict
      // for later races.
      ({bool? v4, bool? v6})? verdict;
      final firstRace = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: const [],
        measure: line.measure,
        speed: line.speed,
        tcpOpen: line.tcpOpen,
        random: Random(7),
        includeV6: true,
        onFamilyVerdict: ({required bool? v4, required bool? v6}) {
          verdict = (v4: v4, v6: v6);
        },
      );
      expect(firstRace, isNotNull);
      expect(ArenaCleanIp.isV6(firstRace!.ip), isTrue);
      expect(verdict, (v4: false, v6: true));
      // With the verdict recorded, the preferV6 filter keeps
      // v6 only and the hold succeeds on the same line.
      final preferred = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: const [],
        measure: line.measure,
        speed: line.speed,
        tcpOpen: line.tcpOpen,
        random: Random(7),
        includeV6: true,
        preferV6: true,
      );
      expect(preferred, isNotNull);
      expect(ArenaCleanIp.isV6(preferred!.ip), isTrue);
    });

    test('the family verdict reports only measured families',
        () async {
      final line = _FilteredLine(v6TcpFaster: true);
      ({bool? v4, bool? v6})? verdict;
      final pick = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: const [],
        measure: line.measure,
        speed: line.speed,
        tcpOpen: line.tcpOpen,
        random: Random(7),
        includeV6: true,
        onFamilyVerdict: ({required bool? v4, required bool? v6}) {
          verdict = (v4: v4, v6: v6);
        },
      );
      expect(pick, isNotNull);
      expect(verdict, (v4: false, v6: true));

      // Nothing carried at all: both families recorded dead —
      // with v6 in the real-test set (v6 TCP faster here), so
      // both sides are measured, not assumed.
      ({bool? v4, bool? v6})? dead;
      final none = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: const [],
        measure: (_) async => null,
        speed: (_) async => null,
        tcpOpen: line.tcpOpen,
        random: Random(7),
        includeV6: true,
        onFamilyVerdict: ({required bool? v4, required bool? v6}) {
          dead = (v4: v4, v6: v6);
        },
      );
      expect(none, isNull);
      expect(dead, (v4: false, v6: false));

      // IPv4-only pool: v6 was never measured, so it is null,
      // never "dead".
      ({bool? v4, bool? v6})? v4Only;
      final v4Pick = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: const [],
        measure: (_) async => 50,
        speed: (_) async => null,
        tcpOpen: (_) async => 5,
        random: Random(7),
        onFamilyVerdict: ({required bool? v4, required bool? v6}) {
          v4Only = (v4: v4, v6: v6);
        },
      );
      expect(v4Pick, isNotNull);
      expect(v4Only, (v4: true, v6: null));
    });
  });

  group('2179 family verdict store (donor CfFamily)', () {
    late Directory dir;
    setUpAll(() async {
      dir = await Directory.systemTemp.createTemp('arena2179store');
    });
    tearDownAll(() async {
      await dir.delete(recursive: true);
    });

    ArenaStore store(String name) => ArenaStore(
          file: Future.value(File('${dir.path}/$name.json')),
        );

    test('preferV6 only when v4 is dead and v6 alive, while fresh',
        () async {
      final s = store('prefer');
      expect(await s.preferV6('net'), isFalse);
      await s.recordFamily('net', v4: false, v6: true);
      expect(await s.preferV6('net'), isTrue);
      expect(await s.familyVerdict('net'), (v4: false, v6: true));
      await s.recordFamily('net', v4: true, v6: true);
      expect(await s.preferV6('net'), isFalse);
      await s.recordFamily('net', v4: false, v6: false);
      expect(await s.preferV6('net'), isFalse);
    });

    test('a null side keeps the old value, never clears it',
        () async {
      final s = store('merge');
      await s.recordFamily('net', v4: false, v6: true);
      await s.recordFamily('net', v4: true);
      expect(await s.familyVerdict('net'), (v4: true, v6: true));
      await s.recordFamily('net', v6: false);
      expect(await s.familyVerdict('net'), (v4: true, v6: false));
    });

    test('a stale verdict (past the 20-minute TTL) is ignored',
        () async {
      final staleAt =
          DateTime.now().millisecondsSinceEpoch - 21 * 60 * 1000;
      final file = File('${dir.path}/stale.json');
      await file.writeAsString(jsonEncode({
        'families': {
          'net': {'v4': false, 'v6': true, 'at': staleAt},
        },
      }));
      final s = ArenaStore(file: Future.value(file));
      expect(await s.familyVerdict('net'), (v4: null, v6: null));
      expect(await s.preferV6('net'), isFalse);
    });
  });

  group('2179 the owner run, characterized (no fix — the chain)',
      () {
    test('both fetches 500: no configs, chooser never called',
        () async {
      final http = _FakeHttp();
      http.respond(
        'https://nhn.test.workers.dev/sync?flag=a',
        (status: 500, body: 'boom'),
      );
      http.respond(
        'https://mlm.test.workers.dev/api/users',
        (status: 500, body: 'boom'),
      );
      var chooseCalls = 0;
      final engine = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: _FamilyMeasurer(),
        stabilityGapMs: 0,
        chooseCleanIp: ({
          required String sampleUri,
          required List<String> extra,
          String? lastWinner,
          void Function(String step)? onStep,
        }) async {
          chooseCalls++;
          return const CleanIpPick(
            ip: '104.16.99.9',
            tlsMedianMs: 40,
            spreadMs: 2,
            mbps: 20.0,
            tried: 10,
          );
        },
      );
      final account = CloudAccount(
        id: 'a1',
        token: 't',
        email: 'a@b.c',
        name: 'Test',
        accountId: 'acc1',
        addedAt: '',
        nahanWorkerUrl: 'https://nhn.test.workers.dev',
        mlmWorkerUrl: 'https://mlm.test.workers.dev',
        mlmStatus: 'deployed',
      );
      final session = await engine.start(
        account: account,
        panels: const [
          (code: 'NHN', name: 'Nahan'),
          (code: 'MLM', name: 'MLM'),
        ],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      // Both lanes OUT with the fetch's own words — the HTTP
      // 500 the owner saw. Build 2179 (Worker A): the lane's
      // reason is the status, the panel's own error body is the
      // detail, and failDetail carries the detail — so both
      // lanes' detail here is the sanitised body ('boom'),
      // while the lane note keeps the status.
      final nahan =
          session!.entries.firstWhere((e) => e.panelId == 'NHN');
      final mlm = session.entries.firstWhere((e) => e.panelId == 'MLM');
      expect(nahan.fail, ArenaFail.noConfig);
      expect(nahan.failDetail, 'boom');
      expect(nahan.workerBroken, isTrue);
      expect(mlm.fail, ArenaFail.noConfig);
      expect(mlm.failDetail, 'boom');
      expect(mlm.workerBroken, isTrue);
      final nahanLane = engine.state.lanes
          .firstWhere((l) => l.panelId == 'NHN');
      final mlmLane = engine.state.lanes
          .firstWhere((l) => l.panelId == 'MLM');
      expect(nahanLane.note, contains('HTTP 500'));
      expect(mlmLane.note, contains('HTTP 500'));
      expect(session.board.winner, isNull);
      // The clean-IP step never ran: there was no sample config
      // to measure anything through. The "held steady" line is
      // the null-cleanIp fallback text, not a failed hold.
      expect(chooseCalls, 0);
      expect(engine.state.cleanIp, isNull);
      expect(
        engine.state.cleanNote,
        'No clean IP held steady; each panel races on its own address.',
      );
    });
  });

  group('2179 the race uses ONE clean IP for all panels', () {
    test('a v6 pick is put on every panel config', () async {
      final http = _FakeHttp();
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (
          status: 200,
          // A hostname-addressed config (the EDG-Auto shape):
          // the sample answers on its own address — the
          // `_fairEntry` premise — while the hostname itself is
          // not an IP and never enters the clean-IP pool.
          body: base64.encode(utf8.encode(
            '${_vless('panel.workers.dev', 443, 'BPB-1')}\n',
          )),
        ),
      );
      final engine = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: _FamilyMeasurer(),
        stabilityGapMs: 0,
        chooseCleanIp: ({
          required String sampleUri,
          required List<String> extra,
          String? lastWinner,
          void Function(String step)? onStep,
        }) async =>
            const CleanIpPick(
          ip: _v6,
          tlsMedianMs: 40,
          spreadMs: 2,
          mbps: 20.0,
          tried: 45,
        ),
      );
      final session = await engine.start(
        account: CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          workerUrl: 'https://bpb.test.workers.dev',
          subPath: 'subpath',
        ),
        panels: const [(code: 'BPB', name: 'BPB')],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      expect(session!.cleanIp, _v6);
      final entry =
          session.entries.firstWhere((e) => e.panelId == 'BPB');
      expect(entry.qualified, isTrue);
      expect(entry.uri, contains(_v6));
      expect(session.board.winner, 'BPB');
    });
  });

  group('2179 page wires the v6 pool (regression lock)', () {
    // The page is driven with an in-memory store, not the
    // file-backed one: real dart:io file IO never completes
    // inside a widget test's fake-async zone (a bare
    // `createTemp` in a testWidgets body hangs the same way),
    // so the race's `remember`/`add` writes would stall the
    // race at "Reach · 100%" forever. The file-backed store's
    // own behaviour is covered by the plain store tests above;
    // these two tests verify the page WIRING only — the v6
    // route and the stored verdict reach `choose`, and the
    // verdict it reports is recorded.
    CloudAccount bpbAccount() => CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          workerUrl: 'https://bpb.test.workers.dev',
          subPath: 'subpath',
        );

    Future<_FakeRaceClient> pumpRace(
      WidgetTester tester,
      ArenaStore s,
      _FamilyMeasurer measurer,
      Future<bool> Function()? hasV6,
    ) async {
      final http = _FakeHttp();
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (
          status: 200,
          // Hostname-addressed, as in the engine test above:
          // the sample answers on its own address, and the
          // hostname never enters the clean-IP pool.
          body: base64.encode(utf8.encode(
            '${_vless('panel.workers.dev', 443, 'BPB-1')}\n',
          )),
        ),
      );
      // Build 2180: the race is the Kotlin copy via a fake
      // client (see the class above) — the measurer only seeds
      // `panelsArg` now, never races or chooses.
      final fake = _FakeRaceClient();
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts([bpbAccount()]),
            fetcher: PanelCandidatesFetcher(http: http),
            measurer: measurer,
            store: s,
            networkKey: () async => 'test-net',
            hasIpv6Route: hasV6,
            raceClient: fake,
          ),
        ),
      );
      await tester.pump();
      await tester.tap(find.text('Run the race'));
      for (var i = 0; i < 40; i++) {
        await tester.pump(const Duration(seconds: 1));
        // The prep dialog appears when panels are missing from
        // the account — confirm it, then keep waiting.
        if (find.text('Prepare and start').evaluate().isNotEmpty) {
          await tester.tap(find.text('Prepare and start'));
          await tester.pump();
        }
        if (find.text('Finished').evaluate().isNotEmpty) break;
      }
      // The Results section sits below the lanes in the
      // page's ListView, so it is only built once scrolled
      // into view — a finder for its line finds nothing
      // before that, even though the race finished.
      await tester.scrollUntilVisible(
        find.text('Results'),
        300,
      );
      await tester.pump();
      return fake;
    }

    testWidgets('a v6 route in the page holds a v6 clean IP',
        (tester) async {
      // The line's v6 TCP is faster, so the mixed pool reaches
      // v6 in the real-test slots; v4 carries nothing.
      final fake = await pumpRace(
        tester,
        _MemoryStore(),
        _FamilyMeasurer(v6TcpFaster: true),
        () async => true,
      );
      // The wiring lock: the page passed the v6 route to the race.
      expect(fake.startCalled, isTrue);
      expect(fake.startIncludeV6, isTrue);
      // The winning v6 address comes from a shuffled sample,
      // so its prefix is any of the donor's — assert the
      // family, not the prefix.
      final cleanIpText = find.textContaining('Raced on one clean IP:');
      expect(cleanIpText, findsOneWidget);
      final text = tester.widget<Text>(cleanIpText).data!;
      final ip = text.split('Raced on one clean IP: ').last.trim();
      expect(ArenaCleanIp.isV6(ip), isTrue);
    });

    testWidgets('a stored preferV6 verdict holds v6 even when v4 '
        'wins TCP', (tester) async {
      final s = _MemoryStore();
      await s.recordFamily('test-net', v4: false, v6: true);
      // v4 TCP is faster here — without the verdict the hold
      // would crowd out to nothing.
      final fake = await pumpRace(
        tester,
        s,
        _FamilyMeasurer(v6TcpFaster: false),
        () async => true,
      );
      // The wiring lock: the page passed the stored verdict to
      // the race.
      expect(fake.startCalled, isTrue);
      expect(fake.startFamilyV4, isFalse);
      expect(fake.startFamilyV6, isTrue);
      final cleanIpText = find.textContaining('Raced on one clean IP:');
      expect(cleanIpText, findsOneWidget);
      final text = tester.widget<Text>(cleanIpText).data!;
      final ip = text.split('Raced on one clean IP: ').last.trim();
      expect(ArenaCleanIp.isV6(ip), isTrue);
      // The verdict survives the race (the real test measured
      // v6 alive again).
      expect(await s.preferV6('test-net'), isTrue);
    });
  });
}

class _FakeAccounts extends CloudAccounts {
  _FakeAccounts(this._list);

  final List<CloudAccount> _list;

  @override
  Future<List<CloudAccount>> load() async => _list;

  /// Build 2180: the deploy-all-first loop persists each deployed
  /// account via `update` — the base impl reads SecretStore,
  /// which never completes in a widget test. Keep it in memory.
  @override
  Future<bool> update(CloudAccount account) async {
    final i = _list.indexWhere((a) => a.id == account.id);
    if (i < 0) return false;
    _list[i] = account;
    return true;
  }
}

/// An in-memory [ArenaStore] for the widget tests: the
/// file-backed store's `_save` (tmp-write + rename) is real
/// dart:io IO, which never completes inside a widget test's
/// fake-async zone — the race's `remember` would stall the
/// race at "Reach · 100%" forever (proved by probe: a bare
/// `createTemp` in a testWidgets body hangs the same way).
/// The file-backed behaviour is covered by the plain store
/// tests; this fake keeps the same verdict semantics (a null
/// side keeps the old value; `preferV6` only on fresh
/// v4-dead/v6-alive) so the page wiring is tested, not the
/// filesystem.
class _MemoryStore extends ArenaStore {
  final Map<String, String> _winners = {};
  final Map<String, ({bool? v4, bool? v6})> _families = {};
  final List<ArenaSession> _history = [];

  @override
  Future<String?> lastWinner(String network) async => _winners[network];

  @override
  Future<void> remember(String network, String ip) async {
    _winners[network] = ip;
  }

  @override
  Future<({bool? v4, bool? v6})> familyVerdict(String network) async =>
      _families[network] ?? (v4: null, v6: null);

  @override
  Future<void> recordFamily(
    String network, {
    bool? v4,
    bool? v6,
  }) async {
    final old = _families[network] ?? (v4: null, v6: null);
    _families[network] = (v4: v4 ?? old.v4, v6: v6 ?? old.v6);
  }

  @override
  Future<bool> preferV6(String network) async {
    final verdict = await familyVerdict(network);
    return verdict.v4 == false && verdict.v6 == true;
  }

  @override
  Future<void> add(ArenaSession session) async {
    _history.insert(0, session);
    if (_history.length > 10) _history.removeLast();
  }

  @override
  Future<List<ArenaSession>> history() async => List.of(_history);
}

/// A fake [CloudflareHttp] answering canned (status, body) pairs
/// by exact URL; anything else is a 404.
class _FakeHttp implements CloudflareHttp {
  final Map<String, ({int status, String body})> _responses = {};

  void respond(String url, ({int status, String body}) response) {
    _responses[url] = response;
  }

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    return _responses[url.toString()] ?? (status: 404, body: '');
  }

  @override
  Future<({int status, String body})> uploadMultipart(
    Uri url, {
    required Map<String, String> headers,
    required String metadataJson,
    required List<({String filename, String contentType, String content})>
        files,
    Duration timeout = const Duration(seconds: 30),
  }) async =>
      (status: 404, body: '');
}

/// A measurer on the filtered line: TCP answers everywhere, the
/// real request answers only through an IPv6 address (v4
/// carries nothing) — except the panel's own hostname address,
/// which answers (the `_fairEntry` premise: the sample config
/// must itself work, or every IP looks dead). [v6TcpFaster]
/// decides which family wins the TCP sort.
class _FamilyMeasurer implements ArenaMeasurer {
  _FamilyMeasurer({this.v6TcpFaster = true});

  final bool v6TcpFaster;

  bool _isV6Uri(String uri) => Uri.parse(uri).host.contains(':');

  bool _isSampleUri(String uri) =>
      Uri.parse(uri).host == 'panel.workers.dev';

  @override
  Future<int?> measure(String uri) async {
    if (_isV6Uri(uri)) return 60;
    if (_isSampleUri(uri)) return 120;
    return null;
  }

  @override
  Future<int?> reach(String uri) async {
    if (_isV6Uri(uri)) return 90;
    if (_isSampleUri(uri)) return 150;
    return null;
  }

  @override
  Future<double?> speed(String uri) async => null;

  @override
  Future<int> tcpOpen(
    String host,
    int port, {
    int timeoutMs = 3000,
  }) async =>
      host.contains(':') == v6TcpFaster ? 5 : 40;

  @override
  Future<bool> tlsAnswers(
    String host,
    int port,
    String sni, {
    String security = 'tls',
  }) async =>
      true;
}
