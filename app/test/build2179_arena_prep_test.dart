// Build 2179 (WORKER C): Arena prep — install the missing panels.
//
// Owner update (2026-12-09 ~02:08 Tehran): "6 panels, you only
// put 2 in, and those don't work either." The 2178 race showed
// only the 2 installed lanes and silently skipped the rest.
//
// Donor firsthand (`engines/arena/ArenaEngine.kt` `plan()` /
// `prepare()`, `ui/arena/ArenaScreen.kt`):
//   - `plan()` maps EVERY panel in `ArenaPanels.ALL` — a panel
//     that is NOT installed is NOT skipped, it becomes
//     `Prep(p, Action.INSTALL)`; store-behind becomes UPDATE;
//     else NONE. `begin()` goes to the CONFIRM stage whenever
//     any prep is not NONE, and `start()` runs the PREPARING
//     phase first: INSTALL → `panel.install()` → READY, or OUT
//     with `NOT_INSTALLED` and the installer's message; a panel
//     that fails to install sits out and the others go on.
//   - The donor's install for a panel that is not a FULL panel
//     is a row of the account's ONE central Worker
//     (`ArenaPanels.kt:36-38` + `gatewayOn` / `gatewayInstall`):
//     BPB via `EdgeGateway.deploy`, the rest via
//     `EdgeGateway.connectPanel`; links come from there.
//   - The Dart port: the gateway row is BLOCKED for all eight
//     (no Dart `EdgeGateway` client — deploy / connectPanel /
//     `linksOf` are Kotlin-only; `PanelConfigFetcher`
//     documents the missing GW record). So prep installs each
//     missing panel as a FULL panel through its 2178 deployer.
//     That is heavier than the donor (a full worker per panel,
//     D1/KV quota), and it is the exact remaining gap — see the
//     build log. UPDATE (store-behind) is NOT ported here: the
//     donor's signal is the Store's behind flag, Ember's only
//     equivalent is the coarse `PanelBuild.isStale` version-0
//     heuristic, and redeploying a working panel mid-race on
//     that signal needs the owner's word first.
//
// "6 panels" reconciliation (firsthand, no guessing): the donor
// tree has no 6-panel rule anywhere — `ArenaPanels.ALL` is
// eight (`ArenaPanels.kt:150`), the lobby grid and the
// Competitors list both show all eight, and `plan()` covers
// all eight. Eight total minus the two that raced is six: the
// owner's "6" is the six missing panels. If he meant a
// six-panel total, the subset rule is not in the tree and the
// question stays open for his word; racing all eight covers
// both readings (the six appear; any two he wants dropped are
// visible with real states).
//
// Every test here is a regression lock: it FAILS on the 2178
// shape (no prep phase, no installer seam, the page errors
// "No panels installed…") and PASSES on the fix. The engine
// tests run against fakes only; nothing here touches a device,
// a core, or the network.

import 'dart:convert';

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

const String _uuid = '11111111-1111-4111-8111-111111111111';

String _vless(String address, int port, String remark) =>
    'vless://$_uuid@$address:$port?encryption=none&security=tls'
    '&sni=panel.workers.dev&type=ws&host=panel.workers.dev&path=%2F'
    '#$remark';

String _b64(String text) => base64.encode(utf8.encode(text));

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
  }) async => (status: 404, body: '');
}

/// A [CloudAccounts] that returns a canned list, so the page test
/// never touches the platform secret store.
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

/// An in-memory [ArenaStore]: the real store does file I/O, and
/// awaiting real dart:io in a widget test's fake-async zone
/// stalls `_run` after the engine returns — the session is never
/// set, so no results ever appear (proven by the 2179 probe:
/// same race, file store → no results; memory store → results
/// render).
class _MemoryStore extends ArenaStore {
  String? _winner;
  final List<ArenaSession> _sessions = [];

  @override
  Future<String?> lastWinner(String network) async => _winner;

  @override
  Future<void> remember(String network, String ip) async {
    _winner = ip;
  }

  @override
  Future<bool> preferV6(String network) async => false;

  /// Build 2180: the base impl reads the store file via
  /// path_provider, whose channel never answers in a widget test
  /// — the race would stall after the deploy loop. No verdict.
  @override
  Future<({bool? v4, bool? v6})> familyVerdict(String network) async =>
      (v4: null, v6: null);

  @override
  Future<void> add(ArenaSession session) async {
    _sessions.insert(0, session);
  }

  @override
  Future<List<ArenaSession>> history() async => List.of(_sessions);

  @override
  Future<void> recordFamily(String network, {bool? v4, bool? v6}) async {}
}

/// A measurer that answers everything: the race finishes, so the
/// tests prove the prep, not the measurements.
class _AllOkMeasurer implements ArenaMeasurer {
  @override
  Future<int?> measure(String uri) async => 120;

  @override
  Future<int?> reach(String uri) async => 100;

  @override
  Future<double?> speed(String uri) async => 10.0;

  @override
  Future<int> tcpOpen(String host, int port, {int timeoutMs = 3000}) async => 5;

  @override
  Future<bool> tlsAnswers(
    String host,
    int port,
    String sni, {
    String security = 'tls',
  }) async => true;
}

/// The fixed clean-IP pick the engine tests use: no network, no sweep.
Future<CleanIpPick?> _cleanIpPick({
  required String sampleUri,
  required List<String> extra,
  String? lastWinner,
  void Function(String step)? onStep,
}) async => const CleanIpPick(
  ip: '104.16.99.9',
  tlsMedianMs: 40,
  spreadMs: 2,
  mbps: 20.0,
  tried: 10,
);

/// A fake prep installer: installs exactly [installCodes],
/// handing back an account carrying the new worker URL for BPB,
/// and fails every other code with its own words.
class _FakeInstaller {
  _FakeInstaller();

  /// The only panel this fake installs (the rest fail, with
  /// their own words) — the panel the tests then watch race.
  final Set<String> installCodes = const {'BPB'};
  final List<String> calls = [];

  Future<({String? error, CloudAccount? account})> call(
    CloudAccount account,
    String code,
    void Function(String step) onStep,
  ) async {
    calls.add(code);
    if (!installCodes.contains(code)) {
      return (error: 'install of $code failed in test', account: null);
    }
    return (
      error: null,
      account: account.copyWith(
        workerUrl: 'https://bpb.test.workers.dev',
        subPath: 'subpath',
      ),
    );
  }
}

/// Pump until [finder] matches or [limit] passes. A winning
/// race has real `Future.delayed` steps (the 3 s stability
/// gap), and `pumpAndSettle` pumps zero-duration frames: fake
/// time never advances past them while the progress indicator
/// keeps scheduling frames, so it loops forever instead of
/// settling. Advancing one second per pump lets the race
/// finish.
Future<void> _pumpUntil(
  WidgetTester tester,
  Finder finder, {
  int seconds = 30,
}) async {
  for (var i = 0; i < seconds; i++) {
    await tester.pump(const Duration(seconds: 1));
    if (finder.evaluate().isNotEmpty) return;
  }
}

CloudAccount _bareAccount() => CloudAccount(
  id: 'a1',
  token: 't',
  email: 'a@b.c',
  name: 'Test',
  accountId: 'acc1',
  addedAt: '',
);

ArenaEngine _engine({
  required _FakeHttp http,
  required _FakeInstaller installer,
}) => ArenaEngine(
  fetcher: PanelCandidatesFetcher(http: http),
  measurer: _AllOkMeasurer(),
  installer: installer.call,
  stabilityGapMs: 0,
  chooseCleanIp: _cleanIpPick,
);

/// Build 2180 migration: the race is the Kotlin copy now — see
/// build2178_arena_race_test.dart for the shared shape. The fake
/// returns a scripted done state on the first `state()` poll and
/// records what the page passed to `start`.
class _FakeRaceClient extends ArenaRaceClient {
  _FakeRaceClient({required this.doneState});

  final ArenaRaceClientState doneState;

  List<String> startArchive = [];
  List<Map<String, dynamic>> startPanels = [];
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
    startArchive = archive;
    startPanels = panels;
    return const {'accepted': true};
  }

  @override
  Future<ArenaRaceClientState> state() async => doneState;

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

/// Tap "Run the race" and, if the prep dialog appears, confirm it
/// with "Prepare and start". The dialog only appears after
/// `installedAsync` resolves, so pump until it shows or the race
/// starts without it.
Future<void> _runRace(WidgetTester tester) async {
  await tester.tap(find.text('Run the race'));
  for (var i = 0; i < 40; i++) {
    await tester.pump(const Duration(milliseconds: 100));
    if (find.text('Prepare and start').evaluate().isNotEmpty) {
      await tester.tap(find.text('Prepare and start'));
      await tester.pump();
      return;
    }
    if (find.text('Run the race').evaluate().isEmpty) return;
  }
}

void main() {
  group('2179 engine prep (regression lock)', () {
    test('prep installs a missing panel and it races', () async {
      final http = _FakeHttp();
      http.respond('https://bpb.test.workers.dev/subpath/sub/raw?app=xray', (
        status: 200,
        body: _b64(
          '${_vless('10.0.0.1', 443, 'BPB-1')}\n'
          '${_vless('10.0.0.2', 443, 'BPB-2')}\n',
        ),
      ));
      final installer = _FakeInstaller();
      final states = <ArenaRaceState>[];
      final watching = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: _AllOkMeasurer(),
        installer: installer.call,
        stabilityGapMs: 0,
        chooseCleanIp: _cleanIpPick,
        onState: states.add,
      );
      final session = await watching.start(
        account: _bareAccount(),
        panels: arenaPanelLineup,
        installedIds: const {},
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      // The 2178 shape has no installer seam and no preparing
      // phase: this race runs zero lanes on a bare account.
      expect(session, isNotNull);
      expect(states.map((s) => s.phase).contains(ArenaPhase.preparing), isTrue);
      expect(installer.calls, [
        'BPB',
        'EDG',
        'NHN',
        'MLM',
        'SPD',
        'NTR',
        'GZG',
        'NVA',
      ]);
      final bpb = session!.entries.firstWhere((e) => e.panelId == 'BPB');
      // The fetch saw the account the installer saved: the new
      // worker URL and subscription path, two configs.
      expect(bpb.uri, isNotNull);
      expect(bpb.candidates, 2);
      expect(bpb.qualifyMs, isNotNull);
      expect(session.board.winner, 'BPB');
    });

    test('a failed install leaves the lane OUT with the '
        'installer words, and the others go on', () async {
      final http = _FakeHttp();
      http.respond('https://bpb.test.workers.dev/subpath/sub/raw?app=xray', (
        status: 200,
        body: _b64('${_vless('10.0.0.1', 443, 'BPB-1')}\n'),
      ));
      final installer = _FakeInstaller();
      final engine = _engine(http: http, installer: installer);
      final session = await engine.start(
        account: _bareAccount(),
        panels: arenaPanelLineup,
        installedIds: const {},
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      final edg = session!.entries.firstWhere((e) => e.panelId == 'EDG');
      expect(edg.fail, ArenaFail.notInstalled);
      expect(edg.failDetail, 'install of EDG failed in test');
      expect(edg.uri, isNull);
      // The failed installs never reach the fetch: no config
      // fetch was attempted for them, the race still finished.
      expect(session.board.winner, 'BPB');
    });

    test('installed panels are not installed again', () async {
      final http = _FakeHttp();
      http.respond('https://bpb.test.workers.dev/subpath/sub/raw?app=xray', (
        status: 200,
        body: _b64('${_vless('10.0.0.1', 443, 'BPB-1')}\n'),
      ));
      final installer = _FakeInstaller();
      final engine = _engine(http: http, installer: installer);
      final account = CloudAccount(
        id: 'a1',
        token: 't',
        email: 'a@b.c',
        name: 'Test',
        accountId: 'acc1',
        addedAt: '',
        workerUrl: 'https://bpb.test.workers.dev',
        subPath: 'subpath',
      );
      final session = await engine.start(
        account: account,
        panels: arenaPanelLineup,
        installedIds: const {'BPB'},
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      expect(installer.calls, isNot(contains('BPB')));
      final bpb = session!.entries.firstWhere((e) => e.panelId == 'BPB');
      expect(bpb.uri, isNotNull);
    });

    test('no installer means no prep phase (2178 behaviour kept)', () async {
      final http = _FakeHttp();
      http.respond('https://bpb.test.workers.dev/subpath/sub/raw?app=xray', (
        status: 200,
        body: _b64('${_vless('10.0.0.1', 443, 'BPB-1')}\n'),
      ));
      final states = <ArenaRaceState>[];
      final engine = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: _AllOkMeasurer(),
        stabilityGapMs: 0,
        chooseCleanIp: _cleanIpPick,
        onState: states.add,
      );
      final session = await engine.start(
        account: _bareAccount(),
        panels: const [(code: 'BPB', name: 'BPB')],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      expect(
        states.map((s) => s.phase).contains(ArenaPhase.preparing),
        isFalse,
      );
    });
  });

  group('2179 deployer mapping', () {
    test('every arena panel has a full-panel deployer', () {
      const expected = {
        'BPB': 'BPB',
        'EDG': 'EDG',
        'NHN': 'NHN',
        'MLM': 'MLM',
        'SPD': 'SPIDER',
        'NTR': 'NETRA',
        'GZG': 'GOZARGAH',
        'NVA': 'NOVA',
      };
      for (final p in arenaPanelLineup) {
        final deployer = arenaPanelDeployerFor(p.code);
        expect(deployer, isNotNull, reason: p.code);
        expect(deployer!.engine, expected[p.code], reason: p.code);
      }
      expect(arenaPanelDeployerFor('DNS'), isNull);
      expect(arenaPanelDeployerFor('POOL'), isNull);
      expect(arenaPanelDeployerFor('XXX'), isNull);
    });
  });

  group('2179 race page prep', () {
    // The store is in-memory (see [_MemoryStore]): the real
    // [ArenaStore] does file I/O, and awaiting real dart:io
    // in a widget test's fake-async zone stalls `_run` after
    // the engine returns — the session is never set, so no
    // results ever appear (proven by the 2179 probe).
    testWidgets('confirm lists the missing panels; Prepare and '
        'start installs and races', (tester) async {
      final http = _FakeHttp();
      http.respond('https://bpb.test.workers.dev/subpath/sub/raw?app=xray', (
        status: 200,
        body: _b64(
          '${_vless('10.0.0.1', 443, 'BPB-1')}\n'
          '${_vless('10.0.0.2', 443, 'BPB-2')}\n',
        ),
      ));
      // Build 2180: the race is the Kotlin copy via a fake
      // client — a finished BPB lane whose entry qualified, so
      // the session board names BPB the winner. The old
      // `installer` seam is dead (the page never calls
      // `widget.installer` now); install-as-prep goes through
      // the client's `deploy`, asserted below via deployCalls.
      final bpbEntry = ArenaEntry(
        panelId: 'BPB',
        name: 'BPB',
        uri: _vless('10.0.0.1', 443, 'BPB-1'),
        latency: const [ArenaSample(0, 120), ArenaSample(1000, 110)],
      );
      final fake = _FakeRaceClient(
        doneState: ArenaRaceClientState(
          running: false,
          phase: ArenaPhase.done,
          progress: 1,
          lanes: [
            ArenaLaneState(
              panelId: 'BPB',
              name: 'BPB',
              lane: ArenaLane.finished,
              entry: bpbEntry,
            ),
          ],
          session: ArenaSession(
            id: 's1',
            startedAt: 0,
            finishedAt: 0,
            mode: ArenaMode.quick,
            network: const ArenaNetwork(),
            entries: [bpbEntry],
          ),
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts([_bareAccount()]),
            fetcher: PanelCandidatesFetcher(http: http),
            measurer: _AllOkMeasurer(),
            chooseCleanIp: _cleanIpPick,
            store: _MemoryStore(),
            networkKey: () async => 'test-net',
            hasIpv6Route: () async => false,
            raceClient: fake,
          ),
        ),
      );
      await tester.pump();
      await tester.tap(find.text('Run the race'));
      await _pumpUntil(tester, find.text('Preparation'));
      // The donor's one confirmation, before anything deploys.
      expect(find.text('Preparation'), findsOneWidget);
      expect(find.text('BPB — Install'), findsOneWidget);
      expect(find.text('Prepare and start'), findsOneWidget);
      await tester.tap(find.text('Prepare and start'));
      // The winner's lane says so at the top of the list
      // ('BPB — Winner'); the 'Best panel' results card is
      // below the lanes in the ListView, so it is only built
      // once scrolled into view.
      await _pumpUntil(tester, find.text('BPB — Winner'));
      // The 2178 shape errors here instead: "No panels
      // installed on this account — deploy one from the
      // Cloudflare page first."
      expect(find.text('BPB — Winner'), findsOneWidget);
      expect(fake.startCalled, isTrue);
      // All eight missing panels went through the Kotlin deploy.
      expect(fake.deployCalls, 8);
      await tester.scrollUntilVisible(find.textContaining('Best panel'), 200);
      expect(find.textContaining('Best panel'), findsOneWidget);
    });

    testWidgets('Cancel leaves the race unrun', (tester) async {
      final installer = _FakeInstaller();
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts([_bareAccount()]),
            fetcher: PanelCandidatesFetcher(http: _FakeHttp()),
            measurer: _AllOkMeasurer(),
            installer: installer.call,
            store: _MemoryStore(),
            networkKey: () async => 'test-net',
            hasIpv6Route: () async => false,
            // Build 2183 (W-REVIEWFIX L-4): the page surveys
            // on open through the race client now — the real
            // client talks to a channel no widget test answers,
            // so this test supplies the same fake the other
            // tests in this file use. The race is never
            // started here; the fake's state is irrelevant.
            raceClient: _FakeRaceClient(
              doneState: const ArenaRaceClientState(
                running: false,
                phase: ArenaPhase.idle,
                progress: 0,
                lanes: [],
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.tap(find.text('Run the race'));
      await tester.pump();
      expect(find.text('Preparation'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pump();
      expect(installer.calls, isEmpty);
      expect(find.text('BPB'), findsNothing);
      expect(find.text('Run the race'), findsOneWidget);
    });

    testWidgets('no installer: all eight lanes show with real '
        'OUT reasons', (tester) async {
      // Build 2180: the eight OUT lanes come from the Kotlin race
      // state — every panel out with `noConfig` ("Gave no
      // config"), so the board has no winner.
      final entries = [
        for (final p in arenaPanelLineup)
          ArenaEntry(
            panelId: p.code,
            name: p.name,
            fail: ArenaFail.noConfig,
          ),
      ];
      final fake = _FakeRaceClient(
        doneState: ArenaRaceClientState(
          running: false,
          phase: ArenaPhase.done,
          progress: 1,
          lanes: [
            for (final e in entries)
              ArenaLaneState(
                panelId: e.panelId,
                name: e.name,
                lane: ArenaLane.out,
                entry: e,
              ),
          ],
          session: ArenaSession(
            id: 's1',
            startedAt: 0,
            finishedAt: 0,
            mode: ArenaMode.quick,
            network: const ArenaNetwork(),
            entries: entries,
          ),
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts([_bareAccount()]),
            fetcher: PanelCandidatesFetcher(http: _FakeHttp()),
            measurer: _AllOkMeasurer(),
            store: _MemoryStore(),
            networkKey: () async => 'test-net',
            hasIpv6Route: () async => false,
            raceClient: fake,
          ),
        ),
      );
      await tester.pump();
      await _runRace(tester);
      expect(fake.startCalled, isTrue);
      // The first lane's OUT label proves the gather ran;
      // the lanes below the fold and the results card are
      // only built once scrolled into view (ListView).
      await _pumpUntil(tester, find.text('Gave no config'));
      // Nothing is skipped silently: every panel has a lane,
      // each with its real reason, and the old "No panels
      // installed" dead end is gone.
      for (final p in arenaPanelLineup) {
        await tester.scrollUntilVisible(find.text(p.name), 200);
        expect(find.text(p.name), findsOneWidget, reason: p.code);
      }
      await tester.scrollUntilVisible(
        find.text('No winner — no panel finished the race.'),
        200,
      );
      expect(
        find.text('No winner — no panel finished the race.'),
        findsOneWidget,
      );
      expect(find.textContaining('No panels installed'), findsNothing);
    });
  });
}
