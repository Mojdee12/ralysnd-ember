// Build 2178: the Arena race root cause + MLM Config Studio API.
//
// Every test here is a regression lock: it FAILS on the 2177
// shape and PASSES on the fix.
//   - REALITY gate: the 2177 port handshook every config, so a
//     REALITY panel died at qualify with "TLS handshake refused"
//     before any real request was tried (donor
//     `QuickScanner.tlsAnswers` lets non-`tls` through).
//   - Parallelism: the 2177 port ran the config fetch, the
//     test-config sample, the clean-IP TCP sweep and qualifying
//     strictly one after another; the donor runs each in
//     parallel (fetch per panel, sample `awaitAll`, TCP
//     `Semaphore(16)`, qualify `Semaphore(3)`). On a filtered
//     line the serial port took ~20 minutes of frozen UI.
//   - Error surfacing: the 2177 page swallowed the engine's own
//     failure (`start` returns null on its error path) and the
//     lane cards hid each panel's failure detail.
//   - MLM: the 2177 race left MLM OUT ("needs Config Studio
//     API"); the Studio + legacy-panel routes are ported here
//     (donor `ArenaStudio.kt`, `MlmApiManager.kt`).
//
// The race engine runs against fakes only; nothing here touches
// a device, a core, or the network — except the REALITY probe
// test, which talks to a local loopback socket that never
// speaks TLS.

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
import 'package:firefox_vpn/arena/arena_studio.dart';
import 'package:firefox_vpn/arena/panel_candidates.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloud_accounts.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';
import 'package:firefox_vpn/cloudflare/plugin_cloudflare_http.dart';
import 'package:firefox_vpn/ui/ember/arena_page.dart';

const String _uuid = '11111111-1111-4111-8111-111111111111';

String _vless(String address, int port, String remark, {String tls = 'tls'}) =>
    'vless://$_uuid@$address:$port?encryption=none&security=$tls'
    '&sni=panel.workers.dev&type=ws&host=panel.workers.dev&path=%2F'
    '#$remark';

/// Build 2180 migration: the race is the Kotlin copy now, so the
/// page races through [ArenaRaceClient], not the retired Dart
/// engine. The fake returns a scripted done state on the first
/// `state()` poll (no channel, no codec — B-2180-0 cannot bite a
/// fake built from Dart objects) and records what the page passed
/// to `start`. `deploy` always succeeds: install-as-prep is
/// exercised at the request-shape level elsewhere.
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

/// Tap "Run the race" and, if the prep dialog appears (panels
/// missing from the account), confirm it with "Prepare and start".
/// The dialog only appears after `installedAsync` resolves, so
/// pump until it shows or the race starts without it.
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
  group('2178 REALITY gate (regression lock)', () {
    test('a silent server: REALITY passes, TLS fails, empty SNI passes',
        () async {
      // A server that accepts TCP and then never speaks TLS —
      // exactly what a REALITY endpoint looks like to a plain
      // handshake. On the 2177 shape every one of these
      // handshakes (and so every REALITY panel) failed.
      final server = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((socket) {
        // Hold the connection open without speaking.
      });
      final port = server.port;
      try {
        expect(
          await DartArenaProbes.tlsAnswers(
            '127.0.0.1',
            port,
            'panel.workers.dev',
            security: 'reality',
          ),
          isTrue,
        );
        expect(
          await DartArenaProbes.tlsAnswers(
            '127.0.0.1',
            port,
            '',
            security: 'tls',
          ),
          isTrue,
        );
        expect(
          await DartArenaProbes.tlsAnswers(
            '127.0.0.1',
            port,
            'panel.workers.dev',
            security: 'tls',
          ),
          isFalse,
        );
      } finally {
        await server.close();
      }
    });

    test('the engine passes the config security to the TLS check',
        () async {
      final measurer = _CountingMeasurer();
      final http = _FakeHttp();
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (
          status: 200,
          body: base64.encode(utf8.encode(
            '${_vless('10.0.0.1', 443, 'BPB-1', tls: 'reality')}\n',
          )),
        ),
      );
      final engine = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: measurer,
        stabilityGapMs: 0,
        chooseCleanIp: ({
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
      // A REALITY-only panel: on the 2177 shape the engine never
      // told the probe the security, the handshake failed, and
      // the panel went OUT with tlsRefused.
      final session = await engine.start(
        account: account,
        panels: const [(code: 'BPB', name: 'BPB')],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      expect(measurer.tlsSecurities, contains('reality'));
      final entry =
          session!.entries.firstWhere((e) => e.panelId == 'BPB');
      expect(entry.qualified, isTrue);
    });

    test('a TLS panel whose handshake fails goes OUT with tlsRefused',
        () async {
      final http = _FakeHttp();
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (
          status: 200,
          body: base64.encode(utf8.encode(
            '${_vless('10.0.0.1', 443, 'BPB-1')}\n',
          )),
        ),
      );
      final engine = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: _CountingMeasurer(tlsOk: false),
        stabilityGapMs: 0,
        chooseCleanIp: ({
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
      final entry =
          session!.entries.firstWhere((e) => e.panelId == 'BPB');
      expect(entry.fail, ArenaFail.tlsRefused);
      expect(entry.qualified, isFalse);
    });
  });

  group('2178 clean-IP TCP sweep (regression lock)', () {
    test('the donor timeouts: 1200 ms probes, 16 at a time', () {
      expect(ArenaCleanIp.tcpTimeoutMs, 1200);
      expect(ArenaCleanIp.tcpParallel, 16);
    });

    test('the TCP sweep runs in parallel, not one by one', () async {
      var running = 0;
      var maxRunning = 0;
      final pick = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: ['1.1.1.1', '2.2.2.2'],
        measure: (uri) async {
          final address = Uri.parse(uri).host;
          return address == '1.1.1.1' ? 50 : 80;
        },
        speed: (_) async => null,
        tcpOpen: (ip) async {
          running++;
          if (running > maxRunning) maxRunning = running;
          await Future.delayed(const Duration(milliseconds: 100));
          running--;
          return 5;
        },
      );
      expect(pick, isNotNull);
      // The 2177 sequential sweep never has two probes in flight.
      expect(maxRunning, greaterThanOrEqualTo(8));
    });
  });

  group('2178 race parallelism (regression lock)', () {
    test('qualifying runs three candidates at once', () async {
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
      final measurer = _CountingMeasurer(
        tcpDelay: const Duration(milliseconds: 60),
        tlsDelay: const Duration(milliseconds: 60),
        measureDelay: const Duration(milliseconds: 100),
      );
      final engine = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: measurer,
        stabilityGapMs: 0,
        chooseCleanIp: ({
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
          edgWorkerUrl: 'https://edg.test.workers.dev',
          edgUuid: _uuid,
        ),
        panels: const [
          (code: 'BPB', name: 'BPB'),
          (code: 'EDG', name: 'Edge'),
        ],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      expect(session!.board.winner, isNotNull);
      // The 2177 serial qualify never has two TCP probes or two
      // measurements in flight at once.
      expect(measurer.maxConcurrentTcp, greaterThanOrEqualTo(2));
      expect(measurer.maxConcurrentMeasure, greaterThanOrEqualTo(2));
    });

    test('panel config fetches run in parallel', () async {
      final http = _CountingHttp(delay: const Duration(milliseconds: 150));
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (
          status: 200,
          body: base64.encode(utf8.encode(
            '${_vless('10.0.0.1', 443, 'BPB-1')}\n',
          )),
        ),
      );
      http.respond(
        'https://nhn.test.workers.dev/sync?flag=a',
        (
          status: 200,
          body: base64.encode(utf8.encode(
            '${_vless('10.0.0.9', 443, 'NHN-1')}\n',
          )),
        ),
      );
      final engine = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: _CountingMeasurer(),
        stabilityGapMs: 0,
        chooseCleanIp: ({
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
          nahanWorkerUrl: 'https://nhn.test.workers.dev',
        ),
        panels: const [
          (code: 'BPB', name: 'BPB'),
          (code: 'NHN', name: 'Nahan'),
        ],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      // The 2177 serial gather never has two fetches in flight.
      expect(http.maxConcurrent, greaterThanOrEqualTo(2));
    });
  });

  group('2178 page shows what failed (regression lock)', () {
    // Build 2179: the store is in-memory ([_MemoryStore]) — the
    // real [ArenaStore] does file I/O, and awaiting real dart:io
    // in a widget test's fake-async zone stalls `_run` after
    // the engine returns (the session is never set). The v6
    // check and the clean-IP sweep are injected too: the real
    // ones do live socket I/O that never completes in fake
    // async, so the race never starts.
    CloudAccount bpbAccount() => CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          workerUrl: 'https://bpb.test.workers.dev',
          subPath: 'subpath',
          edgWorkerUrl: 'https://edg.test.workers.dev',
          edgUuid: _uuid,
        );

    testWidgets('an engine failure is shown, not swallowed',
        (tester) async {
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
      // Build 2180: the failure now comes from the Kotlin race
      // state (its `error`), not from the retired Dart engine —
      // the page must still show it, not swallow it. On the 2177
      // shape the page returned silently.
      final fake = _FakeRaceClient(
        doneState: const ArenaRaceClientState(
          running: false,
          phase: ArenaPhase.done,
          progress: 1,
          lanes: [],
          error: 'core exploded',
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts([bpbAccount()]),
            fetcher: PanelCandidatesFetcher(http: http),
            measurer: _CountingMeasurer(failMeasureAfter: 4),
            store: _MemoryStore(),
            chooseCleanIp: _cleanIpPick,
            networkKey: () async => 'test-net',
            hasIpv6Route: () async => false,
            raceClient: fake,
          ),
        ),
      );
      await tester.pump();
      await _runRace(tester);
      await tester.pumpAndSettle(const Duration(seconds: 10));
      expect(fake.startCalled, isTrue);
      expect(find.textContaining('core exploded'), findsOneWidget);
    });

    testWidgets('a panel failure detail is shown on its lane',
        (tester) async {
      final http = _FakeHttp();
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (status: 500, body: 'boom'),
      );
      final measurer = _CountingMeasurer();
      final fake = _FakeRaceClient(
        doneState: ArenaRaceClientState(
          running: false,
          phase: ArenaPhase.done,
          progress: 1,
          lanes: const [
            ArenaLaneState(
              panelId: 'BPB',
              name: 'BPB',
              lane: ArenaLane.out,
              entry: ArenaEntry(
                panelId: 'BPB',
                name: 'BPB',
                fail: ArenaFail.noConfig,
                failDetail: 'HTTP 500: boom',
              ),
            ),
          ],
          session: const ArenaSession(
            id: 's1',
            startedAt: 0,
            finishedAt: 0,
            mode: ArenaMode.quick,
            network: ArenaNetwork(),
            entries: [
              ArenaEntry(
                panelId: 'BPB',
                name: 'BPB',
                fail: ArenaFail.noConfig,
                failDetail: 'HTTP 500: boom',
              ),
            ],
          ),
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts([bpbAccount()]),
            fetcher: PanelCandidatesFetcher(http: http),
            measurer: measurer,
            store: _MemoryStore(),
            networkKey: () async => 'test-net',
            hasIpv6Route: () async => false,
            // Build 2180: the lane comes from the Kotlin race
            // state — a BPB lane whose entry carries the HTTP 500
            // in `failDetail`, the shape the 2179 lock requires
            // the page to surface.
            raceClient: fake,
          ),
        ),
      );
      await tester.pump();
      await _runRace(tester);
      await tester.pumpAndSettle(const Duration(seconds: 10));
      // The lane used to show only "Gave no config"; the real
      // reason — the HTTP 500 — was hidden.
      expect(fake.startCalled, isTrue);
      expect(find.textContaining('HTTP 500'), findsOneWidget);
      // Build 2180: the `tcpTimeouts contains(1200)` assertion is
      // retired with the Dart engine — the clean-IP sweep and its
      // 1200 ms timeout live in Kotlin now (device-verification).
      expect(measurer.tcpTimeouts, isEmpty);
    });
  });
  group('2178 MLM Config Studio (donor ArenaStudio)', () {
    CloudAccount studioAccount({
      Object? studioKeyId = 'key1',
      Object? studioApiSecret = 'sec1',
    }) =>
        CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          mlmWorkerUrl: 'https://mlm.test.workers.dev',
          mlmStatus: 'DEPLOYED',
          studioApiRoute: 'studio',
          studioKeyId: studioKeyId as String?,
          studioApiSecret: studioApiSecret as String?,
        );

    const base = 'https://mlm.test.workers.dev/studio/v1';

    test('templates are the donor ConfigBuilder output, verbatim', () {
      expect(
        arenaStudioVlessTemplate,
        'vless://{{cred}}@{{host}}:{{port}}?encryption=none'
        '&type=ws&path={{path}}&host={{sni}}&security=tls'
        '&sni={{sni}}&fp=chrome#{{remark}}',
      );
      expect(
        arenaStudioTrojanTemplate,
        'trojan://{{cred}}@{{host}}:{{port}}?type=ws'
        '&path={{path}}&host={{sni}}&security=tls'
        '&sni={{sni}}&fp=chrome#{{remark}}',
      );
    });

    test('SHA vectors: admin cookie hash and Trojan auth hash', () {
      expect(
        MlmArenaLinks.sha256Hex('admin'),
        '8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918',
      );
      expect(
        MlmArenaLinks.sha256Hex('pw123'),
        '23d47445adfb8991789b459b6ba1b974d727d310aa9d80b7c2875b9430c0ba25',
      );
      expect(
        MlmArenaLinks.sha224Hex('0123456789abcdef0123456789abcdef'),
        'c0bca05808e5a85d77f3517d860dc844e0b00534f7dc01e36541449d',
      );
      expect(
        MlmArenaLinks.sha224Hex(''),
        'd14a028c2a3a2bc9476102bb288234c415a2b01f828ea62ac5b3e42f',
      );
    });

    test('subscription body: base64 decodes, 127.0.0.1 info dropped', () {
      final body = base64.encode(utf8.encode(
        '${_vless('10.0.0.1', 443, 'MLM-1')}\n'
        'vless://$_uuid@127.0.0.1:443?encryption=none&security=tls'
        '&sni=x&type=ws&host=x&path=%2F#info\n'
        'trojan://pw@10.0.0.2:443?security=tls&sni=x#MLM-2\n',
      ));
      final links = MlmArenaLinks.subscriptionLinks(body);
      expect(links.length, 2);
      expect(links[0], contains('#MLM-1'));
      expect(links[1], contains('#MLM-2'));
    });

    test('existing arena user with configs reads its subscription',
        () async {
      final http = _RecordingHttp();
      http.respond(
        'GET $base/users?limit=10&q=mlmvpn-arena',
        (
          status: 200,
          body: jsonEncode({
            'items': [
              {
                'id': 'u1',
                'username': 'mlmvpn-arena',
                'credential': 'user-uuid-1',
              },
            ],
          }),
        ),
      );
      http.respond(
        'GET $base/users/u1/configs',
        (status: 200, body: jsonEncode({'items': [{'id': 'c1'}]})),
      );
      http.respond(
        'GET $base/users/u1/subscription',
        (
          status: 200,
          body: jsonEncode({
            'id': 's1',
            'user_id': 'u1',
            'url': 'https://mlm.test.workers.dev/s/abc',
          }),
        ),
      );
      http.respond(
        'GET https://mlm.test.workers.dev/s/abc',
        (
          status: 200,
          body: base64.encode(utf8.encode(
            '${_vless('10.0.0.1', 443, 'MLM-1')}\n'
            '${_vless('10.0.0.2', 443, 'MLM-2')}\n',
          )),
        ),
      );
      final links = MlmArenaLinks(http: http, random: Random(7));
      final got = await links.fetch(studioAccount());
      expect(got.hasLinks, isTrue);
      expect(got.links.length, 2);
      expect(got.links[0], contains('#MLM-1'));
      // Bearer is cs_{keyId}_{secret} on every Studio call.
      for (final call in http.calls) {
        if (call.url.startsWith(base)) {
          expect(
            call.headers?['Authorization'],
            'Bearer cs_key1_sec1',
          );
        }
      }
      // No user or config was made: the arena user already had
      // configs.
      expect(
        http.calls.where((c) => c.method == 'POST').toList(),
        isEmpty,
      );
    });

    test('missing arena user is made, given defaults, then read',
        () async {
      final http = _RecordingHttp();
      http.respond(
        'GET $base/users?limit=10&q=mlmvpn-arena',
        (status: 200, body: jsonEncode({'items': []})),
      );
      http.respond(
        'POST $base/users',
        (
          status: 200,
          body: jsonEncode({
            'id': 'u2',
            'username': 'mlmvpn-arena',
            'credential': 'cred-u2',
          }),
        ),
      );
      http.respond(
        'GET $base/users/u2/configs',
        (status: 200, body: jsonEncode({'items': []})),
      );
      http.respond(
        'POST $base/configs',
        (status: 200, body: jsonEncode({'id': 'c9'})),
      );
      http.respond(
        'GET $base/users/u2/subscription',
        (
          status: 200,
          body: jsonEncode({
            'id': 's2',
            'user_id': 'u2',
            'url': 'https://mlm.test.workers.dev/s/def',
          }),
        ),
      );
      http.respond(
        'GET https://mlm.test.workers.dev/s/def',
        (
          status: 200,
          body:
              'trojan://pw@10.0.0.2:443?security=tls&sni=x#MLM-2\n',
        ),
      );
      final links = MlmArenaLinks(http: http, random: Random(7));
      final got = await links.fetch(studioAccount());
      expect(got.hasLinks, isTrue);
      expect(got.links.length, 1);
      expect(got.links[0], contains('#MLM-2'));

      final created = http.calls.firstWhere(
        (c) => c.method == 'POST' && c.url == '$base/users',
      );
      final userBody = jsonDecode(created.body!) as Map<String, dynamic>;
      expect(userBody['username'], 'mlmvpn-arena');
      expect(userBody['note'], arenaStudioUserNote);
      expect(userBody['policy'], {
        'expiry_mode': 'absolute',
        'reset': 'none',
        'enforcement': 'soft',
      });

      final configs = http.calls
          .where((c) => c.method == 'POST' && c.url == '$base/configs')
          .toList();
      expect(configs.length, 2);
      final vlessBody = jsonDecode(configs[0].body!) as Map<String, dynamic>;
      expect(vlessBody['uri_template'], arenaStudioVlessTemplate);
      // VLESS reuses the user's own credential, sends no hash.
      expect(vlessBody['credential'], 'cred-u2');
      expect(vlessBody['protocol'], 'v');
      expect(vlessBody['transport_type'], 'ws');
      expect(vlessBody.containsKey('auth_hash'), isFalse);
      final trojanBody =
          jsonDecode(configs[1].body!) as Map<String, dynamic>;
      expect(trojanBody['uri_template'], arenaStudioTrojanTemplate);
      expect(trojanBody['protocol'], 't');
      final trojanCred = trojanBody['credential'] as String;
      expect(trojanCred.length, 32);
      expect(RegExp(r'^[0-9a-f]{32}$').hasMatch(trojanCred), isTrue);
      expect(
        trojanBody['auth_hash'],
        MlmArenaLinks.sha224Hex(trojanCred),
      );
    });

    test('Studio refusal surfaces the engine code, not a bare HTTP',
        () async {
      final http = _RecordingHttp();
      http.respond(
        'GET $base/users?limit=10&q=mlmvpn-arena',
        (
          status: 401,
          body: jsonEncode({
            'error': {'code': 'unauthorized'},
          }),
        ),
      );
      final got = await MlmArenaLinks(http: http).fetch(studioAccount());
      expect(got.hasLinks, isFalse);
      expect(got.reason, contains('unauthorized'));
    });

    test('no Studio API key is reported, not retried silently',
        () async {
      final got = await MlmArenaLinks(http: _RecordingHttp()).fetch(
        studioAccount(studioKeyId: null, studioApiSecret: null),
      );
      expect(got.hasLinks, isFalse);
      expect(got.reason, contains('not_configured'));
    });

    test('an empty subscription is reported, not raced on', () async {
      final http = _RecordingHttp();
      http.respond(
        'GET $base/users?limit=10&q=mlmvpn-arena',
        (
          status: 200,
          body: jsonEncode({
            'items': [
              {'id': 'u1', 'username': 'mlmvpn-arena'},
            ],
          }),
        ),
      );
      http.respond(
        'GET $base/users/u1/configs',
        (status: 200, body: jsonEncode({'items': [{'id': 'c1'}]})),
      );
      http.respond(
        'GET $base/users/u1/subscription',
        (
          status: 200,
          body: jsonEncode({
            'id': 's1',
            'user_id': 'u1',
            'url': 'https://mlm.test.workers.dev/s/abc',
          }),
        ),
      );
      http.respond(
        'GET https://mlm.test.workers.dev/s/abc',
        (status: 200, body: 'nothing here\n'),
      );
      final got = await MlmArenaLinks(http: http).fetch(studioAccount());
      expect(got.hasLinks, isFalse);
      expect(got.reason, contains('no config'));
    });
  });

  group('2178 MLM legacy panel (donor MlmApiManager)', () {
    CloudAccount legacyAccount({String? mlmStatus}) => CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          mlmWorkerUrl: 'https://mlm.test.workers.dev',
          mlmStatus: mlmStatus ?? 'deployed',
          mlmAdminPassword: 'pw123',
        );

    const worker = 'https://mlm.test.workers.dev';

    test('missing arena user is made, then its subscription is read',
        () async {
      final http = _RecordingHttp();
      http.respond(
        'GET $worker/api/users',
        (
          status: 200,
          body: jsonEncode({
            'users': [
              {'id': 1, 'username': 'someone'},
            ],
          }),
        ),
      );
      http.respond('POST $worker/api/users', (status: 200, body: '{}'));
      http.respond(
        'GET $worker/sub/mlmvpn-arena?txt=1',
        (
          status: 200,
          body:
              'vless://$_uuid@10.0.0.1:443?encryption=none&security=tls&sni=x#MLM-1\n'
              'trojan://pw@10.0.0.2:443?security=tls&sni=x#MLM-2\n',
        ),
      );
      final got = await MlmArenaLinks(http: http).fetch(legacyAccount());
      expect(got.hasLinks, isTrue);
      expect(got.links.length, 2);

      final usersCall = http.calls.firstWhere(
        (c) => c.url == '$worker/api/users' && c.method == 'GET',
      );
      // The admin password's SHA-256 hex as a panel_session
      // cookie — the donor's only auth on this route.
      expect(
        usersCall.headers?['Cookie'],
        'panel_session='
        '23d47445adfb8991789b459b6ba1b974d727d310aa9d80b7c2875b9430c0ba25',
      );
      final createCall = http.calls.firstWhere(
        (c) => c.url == '$worker/api/users' && c.method == 'POST',
      );
      final createBody = jsonDecode(createCall.body!) as Map<String, dynamic>;
      // Gson omits the nulls: only the set fields go out.
      expect(createBody, {
        'username': 'mlmvpn-arena',
        'tls': 'tls',
        'port': '443',
        'fingerprint': 'chrome',
      });
    });

    test('an existing arena user is not made again', () async {
      final http = _RecordingHttp();
      http.respond(
        'GET $worker/api/users',
        (
          status: 200,
          body: jsonEncode({
            'users': [
              {'id': 1, 'username': 'mlmvpn-arena'},
            ],
          }),
        ),
      );
      http.respond(
        'GET $worker/sub/mlmvpn-arena?txt=1',
        (
          status: 200,
          body: 'vless://$_uuid@10.0.0.1:443?x=1#MLM-1\n',
        ),
      );
      final got = await MlmArenaLinks(http: http).fetch(legacyAccount());
      expect(got.links.length, 1);
      expect(
        http.calls.where((c) => c.method == 'POST').toList(),
        isEmpty,
      );
    });

    test('Studio-managed accounts take the Studio route, not legacy',
        () async {
      final http = _RecordingHttp();
      const base = 'https://mlm.test.workers.dev/studio/v1';
      http.respond(
        'GET $base/users?limit=10&q=mlmvpn-arena',
        (
          status: 200,
          body: jsonEncode({
            'items': [
              {'id': 'u1', 'username': 'mlmvpn-arena'},
            ],
          }),
        ),
      );
      http.respond(
        'GET $base/users/u1/configs',
        (status: 200, body: jsonEncode({'items': [{'id': 'c1'}]})),
      );
      http.respond(
        'GET $base/users/u1/subscription',
        (
          status: 200,
          body: jsonEncode({
            'url': 'https://mlm.test.workers.dev/s/abc',
          }),
        ),
      );
      http.respond(
        'GET https://mlm.test.workers.dev/s/abc',
        (
          status: 200,
          body: 'vless://$_uuid@10.0.0.1:443?x=1#MLM-1\n',
        ),
      );
      final account = CloudAccount(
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
      final got = await MlmArenaLinks(http: http).fetch(account);
      expect(got.links.length, 1);
      expect(
        http.calls.any((c) => c.url.contains('/api/users')),
        isFalse,
      );
    });

    test('a worker URL with no deployed status stays OUT', () async {
      final got = await MlmArenaLinks(http: _RecordingHttp()).fetch(
        legacyAccount(mlmStatus: 'idle'),
      );
      expect(got.hasLinks, isFalse);
      expect(got.reason, contains('not deployed'));
    });

    test('no worker URL stays OUT', () async {
      final got = await MlmArenaLinks(http: _RecordingHttp()).fetch(
        CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
        ),
      );
      expect(got.hasLinks, isFalse);
      expect(got.reason, contains('No MLM worker'));
    });

    test('MLM joins the race lineup through the fetcher', () async {
      final http = _RecordingHttp();
      http.respond(
        'GET $worker/api/users',
        (
          status: 200,
          body: jsonEncode({
            'users': [
              {'id': 1, 'username': 'mlmvpn-arena'},
            ],
          }),
        ),
      );
      http.respond(
        'GET $worker/sub/mlmvpn-arena?txt=1',
        (
          status: 200,
          body: 'vless://$_uuid@10.0.0.1:443?x=1#MLM-1\n',
        ),
      );
      final fetcher = PanelCandidatesFetcher(
        http: http,
        mlmLinks: MlmArenaLinks(http: http),
      );
      final got = await fetcher.fetch(legacyAccount(), 'MLM');
      expect(got.hasLinks, isTrue);
      expect(got.links.length, 1);
    });
  });

  group('2178 review fixes (H1/M1/M2)', () {
    test('H1: the race fetcher defaults to the routed transport', () {
      // The donor routes every panel fetch through its routed
      // client; the 2178 shape defaulted the fetcher (and the
      // Studio client) to plain direct dart:io, so on a filtered
      // line the race could still produce no result.
      expect(PanelCandidatesFetcher().http, isA<PluginCloudflareHttp>());
      expect(MlmArenaLinks().http, isA<PluginCloudflareHttp>());
    });

    test('H2: Studio config creation uses the donor 40 s read timeout',
        () async {
      // Donor `StudioHttpApi` read timeout is 40 s (config creation
      // "tests that country's servers … takes longer than the old
      // limit"); the 2178 shape used 30 s per phase.
      const base = 'https://mlm.test.workers.dev/studio/v1';
      final http = _RecordingHttp();
      http.respond(
        'GET $base/users?limit=10&q=mlmvpn-arena',
        (status: 200, body: jsonEncode({'items': []})),
      );
      http.respond(
        'POST $base/users',
        (
          status: 200,
          body: jsonEncode({
            'id': 'u2',
            'username': 'mlmvpn-arena',
            'credential': 'cred-u2',
          }),
        ),
      );
      http.respond(
        'GET $base/users/u2/configs',
        (status: 200, body: jsonEncode({'items': []})),
      );
      http.respond(
        'POST $base/configs',
        (status: 200, body: jsonEncode({'id': 'c9'})),
      );
      http.respond(
        'GET $base/users/u2/subscription',
        (
          status: 200,
          body: jsonEncode({
            'id': 's2',
            'user_id': 'u2',
            'url': 'https://mlm.test.workers.dev/s/def',
          }),
        ),
      );
      http.respond(
        'GET https://mlm.test.workers.dev/s/def',
        (
          status: 200,
          body:
              'trojan://pw@10.0.0.2:443?security=tls&sni=x#MLM-2\n',
        ),
      );
      final links = MlmArenaLinks(http: http, random: Random(7));
      final got = await links.fetch(
        CloudAccount(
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
        ),
      );
      expect(got.hasLinks, isTrue);
      final configCalls = http.calls
          .where((c) => c.method == 'POST' && c.url == '$base/configs')
          .toList();
      expect(configCalls.length, 2);
      for (final c in configCalls) {
        expect(c.timeout, const Duration(seconds: 40));
      }
    });

    test('M1: a throwing fetch is retried once, then the panel races',
        () async {
      final http = _ThrowOnceHttp();
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (
          status: 200,
          body: base64.encode(utf8.encode(
            '${_vless('10.0.0.1', 443, 'BPB-1')}\n',
          )),
        ),
      );
      final engine = _raceEngine(http);
      final session = await engine.start(
        account: _bpbAccount(),
        panels: const [(code: 'BPB', name: 'BPB')],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      // The race completes (the 2178 shape took the panel OUT on
      // the first throw); the fetch ran exactly twice — one retry.
      expect(session, isNotNull);
      expect(
        http.callsFor(
          'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        ),
        2,
      );
    });

    test('M1: a fetch throwing twice takes its panel OUT, never the race',
        () async {
      final http = _AlwaysThrowHttp();
      final engine = _raceEngine(http);
      final session = await engine.start(
        account: _bpbAccount(),
        panels: const [(code: 'BPB', name: 'BPB')],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      expect(
        http.callsFor(
          'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        ),
        2,
      );
    });

    test('M2: a TLS config with no SNI is handshook against its WS host',
        () async {
      final http = _FakeHttp();
      // No `sni` parameter, WS host present — the donor handshakes
      // against the WS host (`QuickScanner.kt:183`); the 2178 shape
      // passed '' and skipped the handshake entirely.
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (
          status: 200,
          body: base64.encode(utf8.encode(
            'vless://$_uuid@10.0.0.1:443?encryption=none&security=tls'
            '&type=ws&host=ws.example.com&path=%2F#BPB-1\n',
          )),
        ),
      );
      final measurer = _CountingMeasurer();
      final engine = ArenaEngine(
        fetcher: PanelCandidatesFetcher(http: http),
        measurer: measurer,
        stabilityGapMs: 0,
        chooseCleanIp: _cleanIpPick,
      );
      final session = await engine.start(
        account: _bpbAccount(),
        panels: const [(code: 'BPB', name: 'BPB')],
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'test'),
      );
      expect(session, isNotNull);
      expect(measurer.tlsSnis, contains('ws.example.com'));
    });
  });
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
  /// which never completes in a widget test, so the race would
  /// stall after the first deploy. Keep it in memory.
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
    Duration timeout = const Duration(seconds: 30),
  }) async =>
      (status: 404, body: '');
}

/// A [_FakeHttp] that drops the first request with a
/// [SocketException], then answers — the M1 retry lock: the engine
/// must retry the fetch once instead of taking the panel OUT.
class _ThrowOnceHttp extends _FakeHttp {
  var _thrown = false;
  final List<String> _calls = [];

  int callsFor(String url) => _calls.where((u) => u == url).length;

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    _calls.add(url.toString());
    if (!_thrown) {
      _thrown = true;
      throw const SocketException('dropped');
    }
    return super.request(
      method,
      url,
      headers: headers,
      body: body,
      timeout: timeout,
    );
  }
}

/// A [_FakeHttp] that drops every request — the M1 "exactly once"
/// bound: a fetch throwing twice runs exactly twice, then OUT.
class _AlwaysThrowHttp extends _FakeHttp {
  final List<String> _calls = [];

  int callsFor(String url) => _calls.where((u) => u == url).length;

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    _calls.add(url.toString());
    throw const SocketException('dropped');
  }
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

/// A BPB-only account for the engine tests (same shape as the
/// parallel-gather test's account).
CloudAccount _bpbAccount() => CloudAccount(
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

/// A race engine over [http] with the counting measurer and the
/// fixed clean-IP pick — the review-fix tests' harness.
ArenaEngine _raceEngine(CloudflareHttp http) => ArenaEngine(
      fetcher: PanelCandidatesFetcher(http: http),
      measurer: _CountingMeasurer(),
      stabilityGapMs: 0,
      chooseCleanIp: _cleanIpPick,
    );

/// A fake [CloudflareHttp] with a per-request delay, tracking how
/// many requests are in flight at once.
class _CountingHttp implements CloudflareHttp {
  _CountingHttp({required this.delay});

  final Duration delay;
  final Map<String, ({int status, String body})> _responses = {};
  var _running = 0;
  var maxConcurrent = 0;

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
    _running++;
    if (_running > maxConcurrent) maxConcurrent = _running;
    try {
      await Future.delayed(delay);
      return _responses[url.toString()] ?? (status: 404, body: '');
    } finally {
      _running--;
    }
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

/// A fake [CloudflareHttp] that records every call, answering
/// canned (status, body) pairs by `METHOD URL`.
class _RecordingHttp implements CloudflareHttp {
  final Map<String, ({int status, String body})> _responses = {};
  final List<
      ({
        String method,
        String url,
        Map<String, String>? headers,
        String? body,
        Duration timeout,
      })> calls = [];

  void respond(String key, ({int status, String body}) response) {
    _responses[key] = response;
  }

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    calls.add((
      method: method,
      url: url.toString(),
      headers: headers,
      body: body,
      timeout: timeout,
    ));
    return _responses['$method ${url.toString()}'] ??
        (status: 404, body: '');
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

/// A measurer that answers from the config's remark and tracks
/// how many probes run at once, which securities the TLS check
/// saw, and which TCP timeouts the page asked for.
/// Build 2179: an in-memory [ArenaStore] for the page tests (see
/// the group comment above).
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
  Future<void> recordFamily(
    String network, {
    bool? v4,
    bool? v6,
  }) async {}
}

class _CountingMeasurer implements ArenaMeasurer {
  _CountingMeasurer({
    this.tcpDelay = Duration.zero,
    this.tlsDelay = Duration.zero,
    this.measureDelay = Duration.zero,
    this.failMeasureAfter,
    this.tlsOk = true,
  });

  final Duration tcpDelay;
  final Duration tlsDelay;
  final Duration measureDelay;

  /// Throw from [measure] after this many successful calls
  /// (null = never). The error text is the lock for the page's
  /// error surfacing.
  final int? failMeasureAfter;

  /// Whether a plain `tls` handshake is answered (the donor
  /// rule answers every non-`tls` security regardless).
  final bool tlsOk;

  var _measureRunning = 0;
  var maxConcurrentMeasure = 0;
  var _tcpRunning = 0;
  var maxConcurrentTcp = 0;
  var _measureCalls = 0;
  final List<String> tlsSecurities = [];
  final List<String> tlsSnis = [];
  final List<int> tcpTimeouts = [];

  String _panel(String uri) {
    final fragment = Uri.parse(uri).fragment;
    for (final p in ['BPB', 'EDG', 'NHN', 'MLM']) {
      if (fragment.startsWith(p)) return p;
    }
    return '';
  }

  int _msFor(String uri) => switch (_panel(uri)) {
        'BPB' => 120,
        'EDG' => 80,
        'NHN' => 200,
        'MLM' => 100,
        _ => 150,
      };

  @override
  Future<int?> measure(String uri) async {
    _measureRunning++;
    if (_measureRunning > maxConcurrentMeasure) {
      maxConcurrentMeasure = _measureRunning;
    }
    try {
      _measureCalls++;
      if (failMeasureAfter != null && _measureCalls > failMeasureAfter!) {
        throw StateError('core exploded');
      }
      if (measureDelay != Duration.zero) {
        await Future.delayed(measureDelay);
      }
      return _msFor(uri);
    } finally {
      _measureRunning--;
    }
  }

  @override
  Future<int?> reach(String uri) async => _msFor(uri) + 30;

  @override
  Future<double?> speed(String uri) async => 10.0;

  @override
  Future<int> tcpOpen(
    String host,
    int port, {
    int timeoutMs = 3000,
  }) async {
    tcpTimeouts.add(timeoutMs);
    _tcpRunning++;
    if (_tcpRunning > maxConcurrentTcp) maxConcurrentTcp = _tcpRunning;
    try {
      if (tcpDelay != Duration.zero) {
        await Future.delayed(tcpDelay);
      }
      return 5;
    } finally {
      _tcpRunning--;
    }
  }

  @override
  Future<bool> tlsAnswers(
    String host,
    int port,
    String sni, {
    String security = 'tls',
  }) async {
    tlsSecurities.add(security);
    tlsSnis.add(sni);
    if (tlsDelay != Duration.zero) {
      await Future.delayed(tlsDelay);
    }
    // The donor rule, as the probe implements it: only `tls`
    // is really handshook.
    return security != 'tls' || tlsOk;
  }
}
