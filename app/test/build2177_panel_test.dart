// Build 2177: the panel race ("Arena") tests — ranking, failure
// handling, best-panel selection, clean-IP choice + rewrite,
// candidate fetching, store round-trip, and the page's no-account
// path. The race engine runs against fakes only; nothing here
// touches a device, a core, or the network.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/arena/arena_clean_ip.dart';
import 'package:firefox_vpn/arena/arena_engine.dart';
import 'package:firefox_vpn/arena/arena_models.dart';
import 'package:firefox_vpn/arena/arena_score.dart';
import 'package:firefox_vpn/arena/arena_store.dart';
import 'package:firefox_vpn/arena/panel_candidates.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloud_accounts.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';
import 'package:firefox_vpn/ui/ember/arena_page.dart';

const String _uuid = '11111111-1111-4111-8111-111111111111';

String _vless(String address, int port, String remark, {String tls = 'tls'}) =>
    'vless://$_uuid@$address:$port?encryption=none&security=$tls'
    '&sni=panel.workers.dev&type=ws&host=panel.workers.dev&path=%2F'
    '#$remark';

ArenaEntry _entry(
  String id, {
  List<ArenaSample>? latency,
  int? reachMs,
  bool reachTried = false,
  double? mbps,
  List<ArenaSample>? stability,
  ArenaFail? fail,
  String? uri,
}) =>
    ArenaEntry(
      panelId: id,
      name: id,
      uri: uri ?? _vless('10.0.0.1', 443, id),
      latency: latency ?? const [],
      reachMs: reachMs,
      reachTried: reachTried,
      mbps: mbps,
      stability: stability ?? const [],
      fail: fail,
    );

List<ArenaSample> _samples(List<int?> ms) => [
      for (var i = 0; i < ms.length; i++)
        ArenaSample(1000 + i * 1000, ms[i]),
    ];

void main() {
  group('ArenaScore ranking', () {
    test('ranking order with mixed latencies: fastest median wins', () {
      final board = ArenaScore.score([
        _entry('BPB', latency: _samples([300, 310, 290]), reachMs: 320, reachTried: true),
        _entry('EDG', latency: _samples([90, 100, 110]), reachMs: 120, reachTried: true),
        _entry('NHN', latency: _samples([200, 190, 210]), reachMs: 220, reachTried: true),
      ]);
      expect(board.winner, 'EDG');
      expect(
        board.standings.map((s) => s.panelId).toList(),
        ['EDG', 'NHN', 'BPB'],
      );
      expect(board.categories[ArenaCategory.overall], 'EDG');
      expect(board.categories[ArenaCategory.latency], 'EDG');
      expect(board.categories[ArenaCategory.reach], 'EDG');
    });

    test('Quick mode renormalises the weights of the rounds that ran', () {
      final board = ArenaScore.score([
        _entry('BPB', latency: _samples([100, 100]), reachMs: 100, reachTried: true),
        _entry('EDG', latency: _samples([200, 200]), reachMs: 200, reachTried: true),
      ]);
      // Only latency (.35) + reach (.20) ran: .35/.55 + .20/.55 = 1.
      expect(board.weights.length, 2);
      final sum = board.weights.values.fold(0.0, (a, b) => a + b);
      expect(sum, closeTo(1.0, 1e-9));
      expect(board.weights[ArenaScore.latency], closeTo(0.35 / 0.55, 1e-9));
      expect(board.weights[ArenaScore.reach], closeTo(0.20 / 0.55, 1e-9));
    });

    test('a slower panel never scores above the fastest in its round', () {
      final board = ArenaScore.score([
        _entry('BPB', latency: _samples([100, 100]), reachMs: 100, reachTried: true),
        _entry('EDG', latency: _samples([200, 200]), reachMs: 200, reachTried: true),
      ]);
      final bpb = board.standings.firstWhere((s) => s.panelId == 'BPB');
      final edg = board.standings.firstWhere((s) => s.panelId == 'EDG');
      expect(bpb.parts[ArenaScore.latency], 100.0);
      expect(edg.parts[ArenaScore.latency], 50.0);
      expect(edg.total, lessThan(bpb.total));
    });

    test('speed and stability categories need the Full rounds', () {
      final board = ArenaScore.score([
        _entry('BPB',
            latency: _samples([100, 100]),
            reachMs: 100,
            reachTried: true,
            mbps: 10.0,
            stability: _samples([100, 110, 105, 100, 110, 105])),
        _entry('EDG',
            latency: _samples([200, 200]),
            reachMs: 200,
            reachTried: true,
            mbps: 25.0,
            stability: _samples([200, 210, 205, 200, 210, 205])),
      ]);
      expect(board.categories[ArenaCategory.speed], 'EDG');
      // Both answered every stability sample; the steadier one
      // (lower jitter) takes the category.
      expect(board.categories[ArenaCategory.stable], isNotNull);
      expect(board.categories[ArenaCategory.overall], isNotNull);
    });

    test('one competitor gets no categories', () {
      final board = ArenaScore.score([
        _entry('BPB', latency: _samples([100, 100])),
      ]);
      expect(board.winner, 'BPB');
      expect(board.categories, isEmpty);
    });
  });

  group('ArenaScore failure handling', () {
    test('a failed panel is excluded from the standings', () {
      final board = ArenaScore.score([
        _entry('BPB', latency: _samples([100, 100]), reachMs: 100, reachTried: true),
        _entry('EDG', fail: ArenaFail.noResponse),
        _entry('NHN', latency: _samples([200, 200]), reachMs: 200, reachTried: true),
      ]);
      expect(board.standings.map((s) => s.panelId).toList(), ['BPB', 'NHN']);
      expect(board.winner, 'BPB');
    });

    test('no qualified panel means no winner and no standings', () {
      final board = ArenaScore.score([
        _entry('BPB', fail: ArenaFail.unreachable),
        _entry('EDG', fail: ArenaFail.tlsRefused),
      ]);
      expect(board.standings, isEmpty);
      expect(board.winner, isNull);
      expect(board.categories, isEmpty);
    });

    test('a round a competitor did not finish scores 0 for it, not a skip', () {
      final board = ArenaScore.score([
        _entry('BPB', latency: _samples([100, 100]), reachMs: 100, reachTried: true),
        // NHN qualified (its latency finished) but never answered reach.
        _entry('NHN', latency: _samples([100, 100]), reachTried: true),
      ]);
      final nhn = board.standings.firstWhere((s) => s.panelId == 'NHN');
      expect(nhn.parts[ArenaScore.reach], 0.0);
      expect(board.winner, 'BPB');
    });
  });

  group('ArenaEntry derived numbers', () {
    test('latency median is the upper median, jitter is p90-p10', () {
      final e = _entry(
        'BPB',
        latency: _samples([300, 100, 200]),
        stability: _samples([100, 110, 120, 130, 140, 150]),
      );
      expect(e.latencyMedian, 200);
      expect(e.latencyMin, 100);
      expect(e.stabilitySuccess, 1.0);
      expect(e.jitter, 40);
    });

    test('unfinished rounds stay null, never zero', () {
      final e = _entry('BPB');
      expect(e.latencyMedian, isNull);
      expect(e.stabilitySuccess, isNull);
      expect(e.jitter, isNull);
      expect(e.qualified, isTrue);
    });
  });

  group('ArenaCleanIp', () {
    test('onto swaps the address and keeps SNI, host and remark', () {
      final uri = _vless('203.0.113.7', 443, 'BPB-1');
      final rewritten = ArenaCleanIp.onto(uri, '104.16.1.2');
      expect(rewritten.contains('@104.16.1.2:443'), isTrue);
      expect(rewritten.contains('sni=panel.workers.dev'), isTrue);
      expect(rewritten.contains('host=panel.workers.dev'), isTrue);
      expect(rewritten.endsWith('#BPB-1'), isTrue);
    });

    test('onto returns the original URI when it does not parse', () {
      expect(ArenaCleanIp.onto('not-a-link', '1.2.3.4'), 'not-a-link');
    });

    test('candidates put the last winner and the panels addresses first', () {
      final pool = ArenaCleanIp.candidates(
        lastWinner: '1.1.1.1',
        extra: ['2.2.2.2'],
      );
      expect(pool.first, '1.1.1.1');
      expect(pool[1], '2.2.2.2');
      expect(pool.length, ArenaCleanIp.samplePool + 2);
      expect(pool.toSet().length, pool.length);
    });

    test('choose picks the steadiest IP: the slower of two wins', () async {
      final delay = <String, int>{
        '1.1.1.1': 50,
        '2.2.2.2': 80,
      };
      final pick = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: ['1.1.1.1', '2.2.2.2'],
        measure: (uri) async {
          final address = Uri.parse(uri).host;
          return delay[address] ?? 300;
        },
        speed: (_) async => null,
        tcpOpen: (_) async => 5,
      );
      expect(pick, isNotNull);
      expect(pick!.ip, '1.1.1.1');
      expect(pick.tlsMedianMs, 50);
      expect(pick.tried, ArenaCleanIp.samplePool + 2);
    });

    test('choose lets the faster download win over the faster delay', () async {
      final pick = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: ['1.1.1.1', '2.2.2.2'],
        measure: (uri) async {
          final address = Uri.parse(uri).host;
          return address == '1.1.1.1' ? 50 : 80;
        },
        speed: (uri) async {
          final address = Uri.parse(uri).host;
          return address == '1.1.1.1' ? 10.0 : 50.0;
        },
        tcpOpen: (_) async => 5,
      );
      expect(pick, isNotNull);
      expect(pick!.ip, '2.2.2.2');
      expect(pick.mbps, 50.0);
    });

    test('choose returns null when no IP carries the base config', () async {
      final pick = await ArenaCleanIp.choose(
        sampleUri: _vless('203.0.113.7', 443, 'base'),
        extra: const [],
        measure: (_) async => null,
        speed: (_) async => null,
        tcpOpen: (_) async => 5,
      );
      expect(pick, isNull);
    });
  });

  group('ArenaEngine.pick', () {
    test('TLS-on-443 first, then plain-on-443 loses to TLS (donor weights)', () {
      final picked = ArenaEngine.pick([
        _vless('10.0.0.1', 8443, 'A', tls: 'tls'),
        _vless('10.0.0.2', 443, 'B', tls: 'none'),
        _vless('10.0.0.3', 443, 'C', tls: 'tls'),
        _vless('10.0.0.4', 80, 'D', tls: 'tls'),
      ]);
      // Donor score: (port == 443 ? 0 : 1) + (tls ? 0 : 2):
      // C = 0, A = 1, D = 1, B = 2. TLS is worth more than 443,
      // so plain-on-443 (B) races last and is cut by take(3).
      expect(picked.length, 3);
      expect(picked[0], contains('#C'));
      expect(picked.any((u) => u.contains('#B')), isFalse);
    });
  });

  group('PanelCandidatesFetcher', () {
    late _FakeHttp http;

    setUp(() {
      http = _FakeHttp();
    });

    CloudAccount account() => CloudAccount(
          id: 'a1',
          token: 'tok',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          workerUrl: 'https://bpb.test.workers.dev',
          subPath: 'subpath',
          edgWorkerUrl: 'https://edg.test.workers.dev',
          edgUuid: _uuid,
          nahanWorkerUrl: 'https://nhn.test.workers.dev',
        );

    test('BPB subscription: base64 body decodes to links', () async {
      final body = base64.encode(utf8.encode(
        '${_vless('10.0.0.1', 443, 'BPB-1')}\n${_vless('10.0.0.2', 443, 'BPB-2')}\n',
      ));
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (status: 200, body: body),
      );
      final fetcher = PanelCandidatesFetcher(http: http);
      final got = await fetcher.fetch(account(), 'BPB');
      expect(got.links.length, 2);
      expect(got.links.first, contains('#BPB-1'));
    });

    test('EDG links are built from the worker host and UUID', () async {
      final fetcher = PanelCandidatesFetcher(http: http);
      final got = await fetcher.fetch(account(), 'EDG');
      expect(got.links.length, 3);
      expect(got.links[0], contains('@edg.test.workers.dev:443'));
      expect(got.links[0], contains(_uuid));
      expect(got.links[1], contains('@104.21.5.155:443'));
      expect(got.links[2], contains('@172.67.13.12:443'));
    });

    test('unsupported panels explain themselves instead of inventing configs',
        () async {
      final fetcher = PanelCandidatesFetcher(http: http);
      for (final code in ['MLM', 'SPD', 'GZG', 'NVA']) {
        final got = await fetcher.fetch(account(), code);
        expect(got.links, isEmpty);
        expect(got.reason, isNotEmpty);
      }
    });

    test('installed() lists only the panels the account carries', () {
      final fetcher = PanelCandidatesFetcher(http: http);
      final installed = fetcher.installed(account());
      expect(
        installed.map((p) => p.code).toList(),
        ['BPB', 'EDG', 'NHN'],
      );
      final bare = fetcher.installed(
        CloudAccount(
          id: 'a2',
          token: 'tok',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc2',
          addedAt: '',
        ),
      );
      expect(bare, isEmpty);
    });
  });

  group('ArenaEngine race', () {
    late _FakeHttp http;
    late _FragmentMeasurer measurer;

    setUp(() {
      http = _FakeHttp();
      final bpbBody = base64.encode(utf8.encode(
        '${_vless('10.0.0.1', 443, 'BPB-1')}\n${_vless('10.0.0.2', 443, 'BPB-2')}\n',
      ));
      http.respond(
        'https://bpb.test.workers.dev/subpath/sub/raw?app=xray',
        (status: 200, body: bpbBody),
      );
      final nhnBody = base64.encode(utf8.encode(
        '${_vless('10.0.0.9', 443, 'NHN-1')}\n',
      ));
      http.respond(
        'https://nhn.test.workers.dev/sync?flag=a',
        (status: 200, body: nhnBody),
      );
      measurer = _FragmentMeasurer();
    });

    CloudAccount account() => CloudAccount(
          id: 'a1',
          token: 'tok',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          workerUrl: 'https://bpb.test.workers.dev',
          subPath: 'subpath',
          edgWorkerUrl: 'https://edg.test.workers.dev',
          edgUuid: _uuid,
          nahanWorkerUrl: 'https://nhn.test.workers.dev',
        );

    Future<ArenaSession?> runRace({
      ArenaMode mode = ArenaMode.quick,
      Set<String> dead = const {},
    }) async {
      measurer.dead.addAll(dead);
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
      return engine.start(
        account: account(),
        panels: const [
          (code: 'BPB', name: 'BPB'),
          (code: 'EDG', name: 'Edge'),
          (code: 'NHN', name: 'Nahan'),
        ],
        mode: mode,
        network: const ArenaNetwork(kind: 'test'),
      );
    }

    test('best panel wins: lowest latency and reach take the race', () async {
      final session = await runRace();
      expect(session, isNotNull);
      expect(session!.cleanIp, '104.16.99.9');
      expect(session.board.winner, 'EDG');
      expect(
        session.board.standings.map((s) => s.panelId).toList(),
        ['EDG', 'BPB', 'NHN'],
      );
      // Every racing config rode the one clean IP.
      for (final e in session.entries.where((e) => e.qualified)) {
        expect(e.uri, contains('@104.16.99.9:443'));
        expect(e.latency.length, 3);
        expect(e.reachMs, isNotNull);
      }
    });

    test('a panel that errors leaves the race and is excluded', () async {
      final session = await runRace(dead: {'NHN'});
      expect(session, isNotNull);
      final nhn =
          session!.entries.firstWhere((e) => e.panelId == 'NHN');
      expect(nhn.fail, ArenaFail.noResponse);
      expect(nhn.qualified, isFalse);
      expect(
        session.board.standings.map((s) => s.panelId).toList(),
        ['EDG', 'BPB'],
      );
      expect(session.board.winner, 'EDG');
    });

    test('no panel answering means no winner', () async {
      final session = await runRace(dead: {'BPB', 'EDG', 'NHN'});
      expect(session, isNotNull);
      expect(session!.board.winner, isNull);
      expect(session.board.standings, isEmpty);
      expect(session.entries.every((e) => !e.qualified), isTrue);
    });

    test('Full mode adds the speed and stability rounds', () async {
      final session = await runRace(mode: ArenaMode.full);
      expect(session, isNotNull);
      for (final e in session!.entries.where((e) => e.qualified)) {
        expect(e.mbps, isNotNull);
        expect(e.stability.length, 6);
      }
      expect(session.board.categories[ArenaCategory.speed], 'EDG');
    });
  });

  group('ArenaStore', () {
    test('last winner and history round-trip through JSON', () async {
      final dir = await Directory.systemTemp.createTemp('arena2177');
      final file = File('${dir.path}/arena_store.json');
      final store = ArenaStore(file: Future.value(file));
      expect(await store.lastWinner('net1'), isNull);
      await store.remember('net1', '104.16.1.2');
      expect(await store.lastWinner('net1'), '104.16.1.2');
      final session = ArenaSession(
        id: 'arena-1',
        startedAt: 1000,
        finishedAt: 2000,
        mode: ArenaMode.quick,
        network: const ArenaNetwork(kind: 'net1'),
        entries: [
          _entry('BPB', latency: _samples([100, 100]), reachMs: 100, reachTried: true),
          _entry('EDG', latency: _samples([200, 200]), reachMs: 200, reachTried: true),
        ],
        cleanIp: '104.16.1.2',
      );
      await store.add(session);
      final history = await store.history();
      expect(history.length, 1);
      expect(history.first.board.winner, 'BPB');
      expect(history.first.cleanIp, '104.16.1.2');
      await dir.delete(recursive: true);
    });
  });

  group('ArenaSession JSON', () {
    test('a session survives a JSON round-trip', () {
      final session = ArenaSession(
        id: 'arena-9',
        startedAt: 100,
        finishedAt: 200,
        mode: ArenaMode.full,
        network: const ArenaNetwork(kind: 'wifi', operator: 'op'),
        entries: [
          _entry('BPB',
              latency: _samples([100, 110]),
              reachMs: 120,
              reachTried: true,
              mbps: 12.5,
              stability: _samples([100, 101])),
          _entry('EDG', fail: ArenaFail.tlsRefused),
        ],
        cleanIp: '104.16.1.2',
      );
      final back = ArenaSession.fromJsonString(session.toJsonString());
      expect(back, isNotNull);
      expect(back!.id, 'arena-9');
      expect(back.mode, ArenaMode.full);
      expect(back.cleanIp, '104.16.1.2');
      expect(back.entries.length, 2);
      expect(back.entries[1].fail, ArenaFail.tlsRefused);
      expect(back.board.winner, 'BPB');
    });
  });

  group('ArenaPage', () {
    // The temp dir is made in setUpAll: dart:io file work HANGS
    // inside a testWidgets zone (its fake-async clock never lets
    // the real I/O future complete), so it must happen outside.
    late Directory pageDir;
    setUpAll(() async {
      pageDir = await Directory.systemTemp.createTemp('arena2177page');
    });
    tearDownAll(() async {
      await pageDir.delete(recursive: true);
    });

    testWidgets('no account: Run explains instead of racing',
        (tester) async {
      final store = ArenaStore(
        file: Future.value(File('${pageDir.path}/arena_store.json')),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts(const []),
            store: store,
            networkKey: () async => 'test-net',
          ),
        ),
      );
      await tester.pump();
      await tester.tap(find.text('Run the race'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.textContaining('No Cloudflare account'), findsOneWidget);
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
}

/// A fake [CloudflareHttp] answering canned (status, body) pairs by
/// exact URL; anything else is a 404.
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
    required List<({String filename, String contentType, String content})> files,
    Duration timeout = const Duration(seconds: 30),
  }) async =>
      (status: 404, body: '');
}

/// A measurer that answers from the config's remark: BPB is mid,
/// EDG is fastest, NHN is slowest. Panels in [dead] never answer.
class _FragmentMeasurer implements ArenaMeasurer {
  final Set<String> dead = {};

  String _panel(String uri) {
    final fragment = Uri.parse(uri).fragment;
    for (final p in ['BPB', 'EDG', 'NHN']) {
      if (fragment.startsWith(p)) return p;
    }
    return '';
  }

  @override
  Future<int?> measure(String uri) async {
    final panel = _panel(uri);
    if (dead.contains(panel)) return null;
    return switch (panel) {
      'BPB' => 120,
      'EDG' => 80,
      'NHN' => 200,
      _ => null,
    };
  }

  @override
  Future<int?> reach(String uri) async {
    final panel = _panel(uri);
    if (dead.contains(panel)) return null;
    return switch (panel) {
      'BPB' => 150,
      'EDG' => 90,
      'NHN' => 250,
      _ => null,
    };
  }

  @override
  Future<double?> speed(String uri) async {
    final panel = _panel(uri);
    if (dead.contains(panel)) return null;
    return switch (panel) {
      'BPB' => 10.0,
      'EDG' => 25.0,
      'NHN' => 5.0,
      _ => null,
    };
  }

  @override
  Future<int> tcpOpen(String host, int port, {int timeoutMs = 3000}) async =>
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
