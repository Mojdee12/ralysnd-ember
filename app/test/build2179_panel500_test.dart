// Build 2179: the HTTP-500 panels — Nahan + MLM, owner device
// verdict 2026-12-09 ~01:57 Tehran: the race RAN, but both lanes
// failed — "Subscription answered HTTP 500. Gave no config" /
// "The MLM panel answered HTTP 500. Gave no config". No winner.
//
// Every test here is a regression lock: it FAILS on the 2178
// shape and PASSES on the fix.
//   - The 2178 fetcher dropped the panel's error body and
//     reported only the status, so the lane could never say WHY
//     the worker refused — and for MLM the body IS the diagnosis:
//     the deployed worker answers every request with HTTP 500
//     `Database binding not found…` when it was uploaded with no
//     D1 binding (donor `worker-src/studio/03-entry.js:17-21`;
//     a script upload REPLACES the binding list). For Nahan the
//     current bundle has no 500 path on the subscription route at
//     all (top-level catch answers 404, D1 failures fall back to
//     defaults — donor `assets/nahan_worker.js`), so a 500 from
//     that URL means a stale or crashing deploy.
//   - The 2178 race treated a 500 as a silent OUT with no path
//     forward. The fix surfaces the panel's own words
//     (sanitised, truncated — no tokens in the UI or logs) and
//     offers a redeploy of the broken worker on its lane.
//
// The race engine runs against fakes only; nothing here touches
// a device, a core, or the network. No credentials, no keys:
// every token-shaped value below is an obvious fake.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/arena/arena_clean_ip.dart';
import 'package:firefox_vpn/arena/arena_engine.dart';
import 'package:firefox_vpn/arena/arena_models.dart';
import 'package:firefox_vpn/arena/arena_race_client.dart';
import 'package:firefox_vpn/arena/arena_store.dart';
import 'package:firefox_vpn/arena/arena_studio.dart';
import 'package:firefox_vpn/arena/panel_candidates.dart';
import 'package:firefox_vpn/arena/panel_error.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloud_accounts.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';
import 'package:firefox_vpn/ui/ember/arena_page.dart';

const String _uuid = '11111111-1111-4111-8111-111111111111';

String _vless(String address, int port, String remark) =>
    'vless://$_uuid@$address:$port?encryption=none&security=tls'
    '&sni=panel.workers.dev&type=ws&host=panel.workers.dev&path=%2F'
    '#$remark';

/// The worker's own words when it has no D1 binding (donor
/// `worker-src/studio/03-entry.js:20`) — the exact body the
/// owner's MLM panel answered with.
const String _noD1Body =
    'Database binding not found. Add a D1 binding in Settings → Bindings.';

/// Build 2180 migration: the race is the Kotlin copy now — see
/// build2178_arena_race_test.dart for the shared shape. The fake
/// returns a scripted done state on the first `state()` poll.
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

/// The eight-lane done state for the 500 tests: Nahan + MLM out
/// with `workerBroken` and the no-D1 body as `failDetail` (the
/// redeploy button shows exactly for those lanes); every other
/// panel out with `noConfig` and no broken worker.
ArenaRaceClientState _both500State() {
  final entries = [
    for (final p in arenaPanelLineup)
      ArenaEntry(
        panelId: p.code,
        name: p.name,
        fail: ArenaFail.noConfig,
        failDetail: (p.code == 'NHN' || p.code == 'MLM')
            ? _noD1Body
            : null,
        workerBroken: p.code == 'NHN' || p.code == 'MLM',
      ),
  ];
  return ArenaRaceClientState(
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
  );
}

void main() {
  group('2179 sanitizer (regression lock)', () {
    test('the no-D1-binding sentence survives verbatim', () {
      expect(sanitizePanelErrorBody(_noD1Body), _noD1Body);
    });

    test('a Studio key and a session cookie are redacted', () {
      const body =
          'boom cs_test_4f2a9c1e7b3d5f6a8c0e1a2b3c4d5e6f7a8b '
          'panel_session=8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918 '
          'Bearer abcdef0123456789abcdef0123456789';
      final clean = sanitizePanelErrorBody(body);
      expect(clean, contains('boom'));
      expect(clean, contains('cs_…'));
      expect(clean, contains('panel_session=…'));
      expect(clean, contains('Bearer …'));
      expect(clean, isNot(contains('cs_test_')));
      expect(clean, isNot(contains('8c6976e5b5410415')));
      expect(clean, isNot(contains('abcdef0123456789')));
    });

    test('HTML is stripped and long bodies truncate', () {
      final clean = sanitizePanelErrorBody(
        '<html><body><h1>Error 500</h1><p>${'x' * 300}</p></body></html>',
      );
      expect(clean, isNot(contains('<')));
      expect(clean, contains('Error 500'));
      expect(clean.length, lessThanOrEqualTo(201));
      expect(clean, endsWith('…'));
    });

    test('only 500 counts as a broken worker', () {
      expect(panelHttpIsBrokenWorker(500), isTrue);
      for (final s in [400, 401, 403, 404, 502, 503]) {
        expect(panelHttpIsBrokenWorker(s), isFalse, reason: 'HTTP $s');
      }
    });
  });

  group('2179 Nahan 500 (regression lock)', () {
    CloudAccount nhnAccount() => CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          nahanWorkerUrl: 'https://nhn.test.workers.dev',
        );

    test('a 500 marks the panel workerBroken and keeps its words',
        () async {
      final http = _FakeHttp();
      http.respond(
        'https://nhn.test.workers.dev/sync?flag=a',
        (status: 500, body: _noD1Body),
      );
      final got = await PanelCandidatesFetcher(http: http)
          .fetch(nhnAccount(), 'NHN');
      expect(got.links, isEmpty);
      expect(got.reason, 'Subscription answered HTTP 500.');
      expect(got.detail, contains('Database binding not found'));
      expect(got.workerBroken, isTrue);
    });

    test('a 403 is a config problem, not a broken worker', () async {
      final http = _FakeHttp();
      http.respond(
        'https://nhn.test.workers.dev/sync?flag=a',
        (
          status: 403,
          body: 'Error: Default profile sync is disabled when '
              'multi-user is active.',
        ),
      );
      final got = await PanelCandidatesFetcher(http: http)
          .fetch(nhnAccount(), 'NHN');
      expect(got.links, isEmpty);
      expect(got.reason, 'Subscription answered HTTP 403.');
      expect(got.detail, contains('multi-user is active'));
      expect(got.workerBroken, isFalse);
    });
  });

  group('2179 MLM legacy 500 (regression lock)', () {
    CloudAccount legacyAccount() => CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          mlmWorkerUrl: 'https://mlm.test.workers.dev',
          mlmStatus: 'deployed',
          mlmAdminPassword: 'test-admin',
        );

    const usersUrl = 'https://mlm.test.workers.dev/api/users';
    const subUrl =
        'https://mlm.test.workers.dev/sub/mlmvpn-arena?txt=1';

    test('the /api/users 500 keeps the no-D1-binding words',
        () async {
      final http = _FakeHttp();
      http.respond(usersUrl, (status: 500, body: _noD1Body));
      final got =
          await MlmArenaLinks(http: http).fetch(legacyAccount());
      expect(got.links, isEmpty);
      expect(got.reason, 'The MLM panel answered HTTP 500.');
      expect(got.detail, contains('Database binding not found'));
      expect(got.workerBroken, isTrue);
    });

    test('the /sub 500 is the same fault', () async {
      final http = _FakeHttp();
      http.respond(
        usersUrl,
        (
          status: 200,
          body: jsonEncode({
            'users': [
              {'username': 'mlmvpn-arena'},
            ],
          }),
        ),
      );
      http.respond(subUrl, (status: 500, body: _noD1Body));
      final got =
          await MlmArenaLinks(http: http).fetch(legacyAccount());
      expect(got.links, isEmpty);
      expect(got.reason, 'The MLM panel answered HTTP 500.');
      expect(got.detail, contains('Database binding not found'));
      expect(got.workerBroken, isTrue);
    });

    test('a 401 is an auth problem, not a broken worker', () async {
      final http = _FakeHttp();
      http.respond(
        usersUrl,
        (status: 401, body: '{"error": "Unauthorized"}'),
      );
      final got =
          await MlmArenaLinks(http: http).fetch(legacyAccount());
      expect(got.links, isEmpty);
      expect(got.reason, 'The MLM panel answered HTTP 401.');
      expect(got.workerBroken, isFalse);
    });
  });

  group('2179 MLM Studio 500 (regression lock)', () {
    CloudAccount studioAccount() => CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          mlmWorkerUrl: 'https://mlm.test.workers.dev',
          mlmStatus: 'DEPLOYED',
          studioApiRoute: 'studio',
          studioKeyId: 'key1',
          studioApiSecret: 'sec1',
        );

    const base = 'https://mlm.test.workers.dev/studio/v1';

    test('a Studio 500 with a plain-text body keeps the words',
        () async {
      final http = _FakeHttp();
      http.respond(
        '$base/users?limit=10&q=mlmvpn-arena',
        (status: 500, body: _noD1Body),
      );
      final got =
          await MlmArenaLinks(http: http).fetch(studioAccount());
      expect(got.links, isEmpty);
      expect(got.reason, 'Config Studio: http_500.');
      expect(got.detail, contains('Database binding not found'));
      expect(got.workerBroken, isTrue);
    });

    test('a Studio JSON refusal still surfaces its code', () async {
      final http = _FakeHttp();
      http.respond(
        '$base/users?limit=10&q=mlmvpn-arena',
        (status: 403, body: '{"error": {"code": "forbidden"}}'),
      );
      final got =
          await MlmArenaLinks(http: http).fetch(studioAccount());
      expect(got.links, isEmpty);
      expect(got.reason, 'Config Studio: forbidden.');
      expect(got.detail, isNull);
      expect(got.workerBroken, isFalse);
    });
  });

  group('2179 engine carries the flag (regression lock)', () {
    test('a 500 lane ends OUT with its words and workerBroken',
        () async {
      final http = _FakeHttp();
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (
          status: 200,
          body: base64.encode(utf8.encode(
            '${_vless('10.0.0.1', 443, 'BPB-1')}\n'
            '${_vless('10.0.0.2', 443, 'BPB-2')}\n'
            '${_vless('10.0.0.3', 443, 'BPB-3')}\n',
          )),
        ),
      );
      http.respond(
        'https://nhn.test.workers.dev/sync?flag=a',
        (status: 500, body: _noD1Body),
      );
      final account = CloudAccount(
        id: 'a1',
        token: 't',
        email: 'a@b.c',
        name: 'Test',
        accountId: 'acc1',
        addedAt: '',
        workerUrl: 'https://bpb.test.workers.dev',
        subPath: 'subpath',
        nahanWorkerUrl: 'https://nhn.test.workers.dev',
      );
      final engine = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: _CountingMeasurer(),
        stabilityGapMs: 0,
        chooseCleanIp: _cleanIpPick,
      );
      final session = await engine.start(
        account: account,
        panels: const [
          (code: 'BPB', name: 'BPB'),
          (code: 'NHN', name: 'Nahan'),
        ],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test-net'),
      );
      expect(session, isNotNull);
      final nhn =
          session!.entries.firstWhere((e) => e.panelId == 'NHN');
      expect(nhn.fail, ArenaFail.noConfig);
      expect(nhn.failDetail, contains('Database binding not found'));
      expect(nhn.workerBroken, isTrue);
      final bpb =
          session.entries.firstWhere((e) => e.panelId == 'BPB');
      expect(bpb.workerBroken, isFalse);
      expect(session.board.winner, 'BPB');
    });
  });

  group('2179 page offers the redeploy (regression lock)', () {
    late Directory pageDir;
    setUpAll(() async {
      pageDir = await Directory.systemTemp.createTemp('arena2179page');
    });
    tearDownAll(() async {
      await pageDir.delete(recursive: true);
    });

    ArenaStore store(String name) => ArenaStore(
          file: Future.value(File('${pageDir.path}/$name.json')),
        );

    CloudAccount both500Account() => CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          nahanWorkerUrl: 'https://nhn.test.workers.dev',
          mlmWorkerUrl: 'https://mlm.test.workers.dev',
          mlmStatus: 'deployed',
          mlmAdminPassword: 'test-admin',
        );

    _FakeHttp both500Http() {
      final http = _FakeHttp();
      http.respond(
        'https://nhn.test.workers.dev/sync?flag=a',
        (status: 500, body: _noD1Body),
      );
      http.respond(
        'https://mlm.test.workers.dev/api/users',
        (status: 500, body: _noD1Body),
      );
      return http;
    }

    testWidgets('both 500 lanes show the words and offer a redeploy',
        (tester) async {
      final redeployed = <String>[];
      // Build 2180: the lanes come from the Kotlin race state
      // (see `_both500State` above).
      final fake = _FakeRaceClient(doneState: _both500State());
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts([both500Account()]),
            fetcher: PanelCandidatesFetcher(http: both500Http()),
            measurer: _CountingMeasurer(),
            store: store('both500'),
            networkKey: () async => 'test-net',
            // The page's real IPv6-route probe never completes
            // under the widget test's fake-async clock (real
            // `NetworkInterface` I/O); the page exposes this seam
            // for tests, and the race itself does not need it.
            hasIpv6Route: () async => false,
            raceClient: fake,
            redeployPanel: (account, code) async {
              redeployed.add(code);
              return null;
            },
          ),
        ),
      );
      await tester.pump();
      await _runRace(tester);
      expect(fake.startCalled, isTrue);
      await tester.pumpAndSettle(const Duration(seconds: 10));
      // The race covers the full 8-panel lineup (a panel that
      // is not installed races too and goes OUT at gather), so
      // the MLM lane sits below the fold of the lazy list —
      // scroll it into view before asserting on it.
      await tester.scrollUntilVisible(find.text('Redeploy MLM'), 200);
      await tester.pumpAndSettle();
      // The owner's verdict, verbatim on the lanes: the words,
      // not just the status.
      expect(
        find.textContaining('Database binding not found'),
        findsNWidgets(2),
      );
      expect(find.text('Redeploy MLM'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Redeploy Nahan'), -200);
      await tester.pumpAndSettle();
      expect(find.text('Redeploy Nahan'), findsOneWidget);
      await tester.tap(find.text('Redeploy Nahan'));
      await tester.pumpAndSettle();
      expect(redeployed, ['NHN']);
      expect(
        find.text('Redeployed — run the race again.'),
        findsOneWidget,
      );
      // The other lane still offers its redeploy.
      await tester.scrollUntilVisible(find.text('Redeploy MLM'), 200);
      await tester.pumpAndSettle();
      expect(find.text('Redeploy MLM'), findsOneWidget);
    });

    testWidgets('a failed redeploy shows its error', (tester) async {
      // Build 2180: the lanes come from the Kotlin race state
      // (see `_both500State` above).
      final fake = _FakeRaceClient(doneState: _both500State());
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts([both500Account()]),
            fetcher: PanelCandidatesFetcher(http: both500Http()),
            measurer: _CountingMeasurer(),
            store: store('failredeploy'),
            networkKey: () async => 'test-net',
            // The page's real IPv6-route probe never completes
            // under the widget test's fake-async clock (real
            // `NetworkInterface` I/O); the page exposes this seam
            // for tests, and the race itself does not need it.
            hasIpv6Route: () async => false,
            raceClient: fake,
            redeployPanel: (account, code) async =>
                'Cloudflare refused the upload (HTTP 403).',
          ),
        ),
      );
      await tester.pump();
      await _runRace(tester);
      expect(fake.startCalled, isTrue);
      await tester.pumpAndSettle(const Duration(seconds: 10));
      await tester.scrollUntilVisible(find.text('Redeploy MLM'), 200);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Redeploy MLM'));
      await tester.pumpAndSettle();
      expect(
        find.text('Cloudflare refused the upload (HTTP 403).'),
        findsOneWidget,
      );
    });

    testWidgets('a non-500 failure offers no redeploy', (tester) async {
      final http = _FakeHttp();
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (
          status: 403,
          body: 'Error: Default profile sync is disabled.',
        ),
      );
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
      // Build 2180: the BPB lane comes from the Kotlin race
      // state — a 403 (not a broken worker, so no redeploy).
      final bpbEntry = const ArenaEntry(
        panelId: 'BPB',
        name: 'BPB',
        fail: ArenaFail.noConfig,
        failDetail: 'Error: Default profile sync is disabled.',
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
              lane: ArenaLane.out,
              note: 'HTTP 403',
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
            accounts: _FakeAccounts([account]),
            fetcher: PanelCandidatesFetcher(http: http),
            measurer: _CountingMeasurer(),
            store: store('no500'),
            networkKey: () async => 'test-net',
            // See above: the real IPv6-route probe stalls the
            // widget test's fake-async clock.
            hasIpv6Route: () async => false,
            raceClient: fake,
          ),
        ),
      );
      await tester.pump();
      await _runRace(tester);
      expect(fake.startCalled, isTrue);
      await tester.pumpAndSettle(const Duration(seconds: 10));
      expect(find.textContaining('HTTP 403'), findsOneWidget);
      expect(find.textContaining('Redeploy'), findsNothing);
    });
  });
}

/// A fake [CloudAccounts] returning one canned list.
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
    Duration timeout = const Duration(seconds: 60),
  }) async =>
      (status: 404, body: '');
}

/// The fixed clean-IP pick the engine tests use: no network, no sweep.
Future<CleanIpPick?> _cleanIpPick({
  required String sampleUri,
  required List<String> extra,
  String? lastWinner,
  void Function(String step)? onStep,
}) async =>
    const CleanIpPick(
      ip: '104.16.99.9',
      tlsMedianMs: 40,
      spreadMs: 2,
      mbps: 20.0,
      tried: 10,
    );

/// A measurer that answers from the config's remark.
class _CountingMeasurer implements ArenaMeasurer {
  int _msFor(String uri) {
    final fragment = Uri.parse(uri).fragment;
    if (fragment.startsWith('BPB')) return 120;
    if (fragment.startsWith('NHN')) return 200;
    if (fragment.startsWith('MLM')) return 100;
    return 150;
  }

  @override
  Future<int?> measure(String uri) async => _msFor(uri);

  @override
  Future<int?> reach(String uri) async => _msFor(uri) + 30;

  @override
  Future<double?> speed(String uri) async => 10.0;

  @override
  Future<int> tcpOpen(
    String host,
    int port, {
    int timeoutMs = 3000,
  }) async =>
      5;

  @override
  Future<bool> tlsAnswers(
    String host,
    int port,
    String sni, {
    String security = 'tls',
  }) async =>
      true;
}
