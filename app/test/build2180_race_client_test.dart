/// Build 2180 — CONTRACT tests for the Kotlin race copy.
///
/// The Dart side of channel `com.ralysnd.ember/arena-race`
/// ([ArenaRaceClient]) is driven two ways:
///
/// (a) DIRECT: Kotlin-shaped `Map<String, dynamic>` literals fed
/// straight into `ArenaRaceClientState.fromMap` /
/// `ArenaEntry.fromJson` / `ArenaSession.fromJson` — no channel, no
/// codec. These isolate the VALUE mapping (phase/fail/mode names).
///
/// (b) CHANNEL: a FAKE MethodChannel returning the same Kotlin-shaped
/// maps — the real channel + real Kotlin paths are proven on device
/// / in the Kotlin unit tests; what is proven HERE is the contract
/// itself: the exact args Dart sends (real donor-shaped payloads:
/// account + token per call, panels with candidate URIs + prebuilt
/// test-config JSON, sample URI/config, Senpai archive, family
/// verdict, last winner, live SOCKS port), and the exact state Dart
/// reads back (phase/lanes/session/account echo/family verdict).
///
/// Rules that must never break: the token is sent per call but NEVER
/// taken back from an echo; a 500 body surfaces on its lane; one
/// lane's failure never takes the race down; a deploy returns the
/// account Kotlin left.
///
/// Nothing here touches the network or any real credential: the
/// account token is the literal fake string below, the panel URIs
/// are donor-shaped fixtures, and the "Kotlin" side is the fake
/// channel. Live Cloudflare calls are the Kotlin tests' stub-server
/// + trace proofs (see build2180-test-log.md) and the device run.
library;

import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/arena/arena_engine.dart';
import 'package:firefox_vpn/arena/arena_models.dart';
import 'package:firefox_vpn/arena/arena_race_client.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';

const _channelName = 'com.ralysnd.ember/arena-race';

/// The fake credential. NOT a real token — a literal fixture string,
/// so no real account is ever involved in these tests.
const _fakeToken = 'FAKE-TOKEN-FOR-TESTS-NOT-A-REAL-CREDENTIAL';

CloudAccount _account() => CloudAccount(
      id: 'acc-test-1',
      token: _fakeToken,
      email: 'test@example.invalid',
      name: 'Test',
      accountId: '0123456789abcdef0123456789abcdef',
      status: 'DEPLOYED',
      addedAt: '2026-12-09T00:00:00.000Z',
      workerUrl: 'https://bpb-test-abc.sub.workers.dev',
      uuid: '11111111-2222-3333-4444-555555555555',
      trPass: 'fake-tr-pass',
      subPath: 'fake-sub-path',
      kvNamespaceId: 'fake-kv-namespace-id',
      edgStatus: 'DEPLOYED',
      edgWorkerUrl: 'https://edg-test-abc.sub.workers.dev',
      edgUuid: '22222222-3333-4444-5555-666666666666',
      nahanStatus: 'DEPLOYED',
      nahanWorkerUrl: 'https://nhn-test-abc.sub.workers.dev',
      nahanDbId: 'mlm_db_fake123',
      mlmStatus: 'DEPLOYED',
      mlmWorkerUrl: 'https://mlm-test-abc.sub.workers.dev',
      mlmDbId: 'mlm_db_fake456',
      mlmAdminPassword: 'fake-admin-password',
    );

/// An account with NOTHING deployed yet — so a deploy test cannot
/// pass vacuously off the base record's own values.
CloudAccount _undeployedAccount() => CloudAccount(
      id: 'acc-test-1',
      token: _fakeToken,
      email: 'test@example.invalid',
      name: 'Test',
      accountId: '0123456789abcdef0123456789abcdef',
      status: 'active',
      addedAt: '2026-12-09T00:00:00.000Z',
    );

/// A realistic vless URI, donor-shaped: UUID user, Cloudflare edge
/// address, TLS + WS, SNI = the worker host.
String _vlessUri(String address, String name) =>
    'vless://11111111-2222-3333-4444-555555555555@$address:443'
    '?encryption=none&security=tls&sni=bpb-test-abc.sub.workers.dev'
    '&type=ws&path=%2Fsub#$name';

/// A realistic prebuilt test-config JSON for [uri]: the shape
/// `XrayArenaMeasurer.testConfig` builds (full config — proxy
/// outbound + socks inbound + v2rayNG DNS section, which Kotlin
/// strips for delay/reach via `CombineEngine.speedtestConfig`).
String _testConfig(String address) => jsonEncode({
      'log': {'loglevel': 'warning'},
      'dns': {
        'servers': ['https://1.1.1.1/dns-query']
      },
      'inbounds': [
        {
          'tag': 'socks',
          'listen': '127.0.0.1',
          'port': 10808,
          'protocol': 'socks',
          'settings': {'udp': false},
        },
      ],
      'outbounds': [
        {
          'tag': 'proxy',
          'protocol': 'vless',
          'settings': {
            'vnext': [
              {
                'address': address,
                'port': 443,
                'users': [
                  {
                    'id': '11111111-2222-3333-4444-555555555555',
                    'encryption': 'none',
                  },
                ],
              },
            ],
          },
          'streamSettings': {
            'network': 'ws',
            'security': 'tls',
            'tlsSettings': {
              'serverName': 'bpb-test-abc.sub.workers.dev',
            },
            'wsSettings': {'path': '/sub'},
          },
        },
        {'tag': 'direct', 'protocol': 'freedom'},
      ],
      'routing': {
        'rules': [
          {'type': 'field', 'outboundTag': 'direct', 'domain': ['geosite:private']},
        ],
      },
    });

List<Map<String, dynamic>> _panels() {
  final bpbUris = [
    _vlessUri('104.16.113.28', 'BPB-1'),
    _vlessUri('172.67.109.119', 'BPB-2'),
    _vlessUri('104.24.112.7', 'BPB-3'),
  ];
  final edgUris = [_vlessUri('188.114.97.101', 'EDG-1')];
  return [
    {
      'code': 'BPB',
      'name': 'BPB',
      'uris': bpbUris,
      'testConfigs': [for (final _ in bpbUris) _testConfig('104.16.113.28')],
      'workerBroken': false,
    },
    {
      'code': 'EDG',
      'name': 'Edge',
      'uris': edgUris,
      'testConfigs': [for (final _ in edgUris) _testConfig('188.114.97.101')],
      'workerBroken': false,
    },
  ];
}

/// A Kotlin-shaped `arenaState` map (copy-log §5): phase, progress,
/// lanes with donor `Entry.toJson` + the `wb` stamp, clean IP,
/// family verdict, session when done, account echo WITHOUT secrets.
Map<String, dynamic> _kotlinState({
  required String phase,
  required double progress,
  required List<Map<String, dynamic>> lanes,
  String? cleanIp,
  String? cleanNote,
  String? error,
  bool cancelled = false,
  bool? familyV4,
  bool? familyV6,
  Map<String, dynamic>? session,
  Map<String, dynamic>? account,
}) =>
    {
      'running': phase != 'idle' && phase != 'done',
      'phase': phase,
      'progress': progress,
      'cleanIp': cleanIp,
      'cleanNote': cleanNote,
      'error': error ?? '',
      'cancelled': cancelled,
      'familyV4': familyV4,
      'familyV6': familyV6,
      'lanes': lanes,
      'session': session,
      'account': account,
    };

Map<String, dynamic> _kotlinEntry({
  required String id,
  required String name,
  String uri = '',
  int cand = 3,
  String fail = '',
  String failDetail = '',
  bool wb = false,
  int q = -1,
  List<Map<String, dynamic>> lat = const [],
  int reach = -1,
  bool reachTried = false,
  double mbps = -1,
  List<Map<String, dynamic>> stab = const [],
}) =>
    {
      'id': id,
      'name': name,
      'uri': uri,
      'cand': cand,
      'fail': fail,
      'failDetail': failDetail,
      'wb': wb,
      'q': q,
      'lat': lat,
      'reach': reach,
      'reachTried': reachTried,
      'mbps': mbps,
      'stab': stab,
    };

Map<String, dynamic> _kotlinLane(
  String id,
  String name,
  String lane,
  Map<String, dynamic> entry, {
  String? note,
}) =>
    {
      'id': id,
      'name': name,
      'lane': lane,
      'note': note,
      'entry': entry,
    };

Map<String, dynamic> _kotlinSession({String mode = 'QUICK'}) => {
      'id': 'arena-1796787000000',
      'start': 1796787000000,
      'end': 1796787120000,
      'mode': mode,
      'net': {'kind': 'wifi', 'op': ''},
      'entries': [
        _kotlinEntry(
          id: 'BPB',
          name: 'BPB',
          uri: _vlessUri('104.16.113.28', 'BPB-1'),
          q: 210,
          lat: [
            {'at': 1796787001000, 'ms': 205},
            {'at': 1796787002000, 'ms': 212},
            {'at': 1796787003000, 'ms': 198},
          ],
          reach: 180,
          reachTried: true,
        ),
        _kotlinEntry(
          id: 'EDG',
          name: 'Edge',
          uri: _vlessUri('188.114.97.101', 'EDG-1'),
          q: 340,
          lat: [
            {'at': 1796787001000, 'ms': 331},
            {'at': 1796787002000, 'ms': 348},
            {'at': 1796787003000, 'ms': 339},
          ],
          reach: 290,
          reachTried: true,
        ),
      ],
      'ip': '104.16.113.28',
    };

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel(_channelName);
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final calls = <MethodCall>[];

  setUp(() {
    calls.clear();
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      switch (call.method) {
        case 'arenaStart':
          return <String, dynamic>{'accepted': true, 'error': null};
        case 'arenaStop':
          return null;
        case 'arenaState':
          return _kotlinState(
            phase: 'qualify',
            progress: 0.4,
            lanes: [
              _kotlinLane('BPB', 'BPB', 'racing',
                  _kotlinEntry(id: 'BPB', name: 'BPB', q: 210)),
              _kotlinLane('EDG', 'Edge', 'racing',
                  _kotlinEntry(id: 'EDG', name: 'Edge', q: 340)),
            ],
            cleanIp: '104.16.113.28',
            cleanNote: 'Real test of 20 IPs with the base config…',
          );
        case 'arenaDeploy':
          return <String, dynamic>{
            'ok': true,
            'message': 'Deployed.',
            'account': <String, dynamic>{
              'status': 'DEPLOYED',
              'mlmDbId': 'mlm_db_fake456',
            },
          };
        default:
          return null;
      }
    });
  });

  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  group('2180 arenaStart — the real args cross the channel', () {
    test('panels, test configs, archive, verdict and token go over',
        () async {
      final client = ArenaRaceClient(channel);
      final panels = _panels();
      final bpbUris = panels[0]['uris'] as List;
      final bpbCfgs = panels[0]['testConfigs'] as List;
      final ack = await client.start(
        account: _account(),
        mode: 'quick',
        network: 'wifi|192.168.1.1',
        lastWinner: '104.16.113.28',
        familyV4: false,
        familyV6: true,
        includeV6: true,
        preferV6: true,
        panels: panels,
        sampleUri: bpbUris[0] as String,
        sampleTestConfig: bpbCfgs[0] as String,
        archive: const ['104.16.113.28', '172.67.109.119', '2606:4700:3031::1'],
        socksPort: 10808,
      );
      expect(ack['accepted'], isTrue);
      expect(calls, hasLength(1));
      final call = calls.single;
      expect(call.method, 'arenaStart');
      final args = call.arguments as Map<dynamic, dynamic>;
      // The token travels PER CALL (Kotlin holds it in memory only).
      expect((args['account'] as Map)['token'], _fakeToken);
      expect(args['mode'], 'quick');
      expect(args['network'], 'wifi|192.168.1.1');
      expect(args['lastWinner'], '104.16.113.28');
      expect(args['familyV4'], isFalse);
      expect(args['familyV6'], isTrue);
      expect(args['includeV6'], isTrue);
      expect(args['preferV6'], isTrue);
      expect(args['socksPort'], 10808);
      // Panels carry URIs + test configs, parallel, donor-shaped.
      final sentPanels = args['panels'] as List;
      expect(sentPanels, hasLength(2));
      final bpb = sentPanels[0] as Map;
      expect(bpb['code'], 'BPB');
      expect((bpb['uris'] as List), hasLength(3));
      expect((bpb['testConfigs'] as List), hasLength(3));
      final cfg =
          jsonDecode((bpb['testConfigs'] as List)[0] as String)
              as Map<String, dynamic>;
      expect(
        (cfg['outbounds'] as List).first['protocol'],
        'vless',
      );
      expect(
        ((cfg['outbounds'] as List).first['settings']['vnext'] as List)
            .first['address'],
        '104.16.113.28',
      );
      // Senpai archive: the donor's scanner-archive slot, newest first.
      expect(
        args['archive'],
        ['104.16.113.28', '172.67.109.119', '2606:4700:3031::1'],
      );
      // Sample URI + config are the BPB first candidate.
      expect(args['sampleUri'], _vlessUri('104.16.113.28', 'BPB-1'));
      expect(
        jsonDecode(args['sampleTestConfig'] as String),
        isA<Map<String, dynamic>>(),
      );
    });

    test('full mode crosses as full', () async {
      final client = ArenaRaceClient(channel);
      await client.start(
        account: _account(),
        mode: 'full',
        network: 'wifi|192.168.1.1',
        includeV6: false,
        preferV6: false,
        panels: _panels(),
        archive: const [],
        socksPort: 0,
      );
      final args = calls.single.arguments as Map<dynamic, dynamic>;
      expect(args['mode'], 'full');
      expect(args['socksPort'], 0);
      expect(args['archive'], isEmpty);
    });

    test('a Kotlin bad_args error propagates (unknown mode)', () async {
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call);
        throw PlatformException(
          code: 'bad_args',
          message: 'Unknown mode: TURBO',
        );
      });
      final client = ArenaRaceClient(channel);
      await expectLater(
        client.start(
          account: _account(),
          mode: 'turbo',
          network: 'wifi|192.168.1.1',
          includeV6: false,
          preferV6: false,
          panels: _panels(),
          archive: const [],
          socksPort: 0,
        ),
        throwsA(
          isA<PlatformException>().having(
            (e) => e.code,
            'code',
            'bad_args',
          ),
        ),
      );
    });

    test('already_running surfaces instead of a silent ack', () async {
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call);
        throw PlatformException(
          code: 'already_running',
          message: 'A race is already running.',
        );
      });
      final client = ArenaRaceClient(channel);
      await expectLater(
        client.start(
          account: _account(),
          mode: 'quick',
          network: 'wifi|192.168.1.1',
          includeV6: false,
          preferV6: false,
          panels: _panels(),
          archive: const [],
          socksPort: 0,
        ),
        throwsA(
          isA<PlatformException>().having(
            (e) => e.code,
            'code',
            'already_running',
          ),
        ),
      );
    });

    test('stop sends arenaStop and nothing else', () async {
      final client = ArenaRaceClient(channel);
      await client.stop();
      expect(calls, hasLength(1));
      expect(calls.single.method, 'arenaStop');
    });
  });

  group('2180 fromMap — direct Kotlin-shaped maps, no codec', () {
    test('top-level scalars, clean IP and family verdict map', () {
      final state = ArenaRaceClientState.fromMap(_kotlinState(
        phase: 'qualify',
        progress: 0.4,
        lanes: [
          _kotlinLane('BPB', 'BPB', 'racing',
              _kotlinEntry(id: 'BPB', name: 'BPB', q: 210)),
        ],
        cleanIp: '104.16.113.28',
        cleanNote: 'Real test of 20 IPs with the base config…',
        familyV4: false,
        familyV6: true,
      ));
      expect(state.running, isTrue);
      expect(state.phase, ArenaPhase.qualify);
      expect(state.progress, 0.4);
      expect(state.cleanIp?.ip, '104.16.113.28');
      expect(state.cleanNote, contains('Real test of 20 IPs'));
      expect(state.familyV4, isFalse);
      expect(state.familyV6, isTrue);
      expect(state.lanes, hasLength(1));
      expect(state.lanes.single.panelId, 'BPB');
      expect(state.lanes.single.lane, ArenaLane.racing);
      expect(state.lanes.single.entry.qualifyMs, 210);
    });

    test('done state carries the session and the board winner', () {
      final state = ArenaRaceClientState.fromMap(_kotlinState(
        phase: 'done',
        progress: 1.0,
        lanes: [
          _kotlinLane(
            'BPB',
            'BPB',
            'finished',
            _kotlinEntry(
              id: 'BPB',
              name: 'BPB',
              uri: _vlessUri('104.16.113.28', 'BPB-1'),
              q: 210,
              lat: [
                {'at': 1796787001000, 'ms': 205},
                {'at': 1796787002000, 'ms': 212},
                {'at': 1796787003000, 'ms': 198},
              ],
              reach: 180,
              reachTried: true,
            ),
          ),
          _kotlinLane(
            'EDG',
            'Edge',
            'finished',
            _kotlinEntry(
              id: 'EDG',
              name: 'Edge',
              uri: _vlessUri('188.114.97.101', 'EDG-1'),
              q: 340,
              lat: [
                {'at': 1796787001000, 'ms': 331},
                {'at': 1796787002000, 'ms': 348},
                {'at': 1796787003000, 'ms': 339},
              ],
              reach: 290,
              reachTried: true,
            ),
          ),
        ],
        cleanIp: '104.16.113.28',
        session: _kotlinSession(),
      ));
      expect(state.running, isFalse);
      expect(state.phase, ArenaPhase.done);
      expect(state.session, isNotNull);
      expect(state.session!.id, 'arena-1796787000000');
      expect(state.session!.cleanIp, '104.16.113.28');
      expect(state.session!.mode, ArenaMode.quick);
      // Winner selection is the scoreboard: BPB is faster everywhere.
      expect(state.session!.board.winner, 'BPB');
      expect(state.session!.entries, hasLength(2));
      expect(state.session!.entries.first.uri,
          _vlessUri('104.16.113.28', 'BPB-1'));
      // toRaceState carries the same lanes/session for the page.
      final race = state.toRaceState(ArenaMode.quick);
      expect(race.phase, ArenaPhase.done);
      expect(race.session?.board.winner, 'BPB');
      expect(race.cleanIp?.ip, '104.16.113.28');
    });

    test('per-lane failure isolation: one lane OUT, the race goes on',
        () {
      final state = ArenaRaceClientState.fromMap(_kotlinState(
        phase: 'latency',
        progress: 0.6,
        lanes: [
          _kotlinLane(
            'BPB',
            'BPB',
            'racing',
            _kotlinEntry(
              id: 'BPB',
              name: 'BPB',
              uri: _vlessUri('104.16.113.28', 'BPB-1'),
              q: 210,
              lat: [
                {'at': 1796787001000, 'ms': 205},
              ],
            ),
          ),
          _kotlinLane(
            'EDG',
            'Edge',
            'out',
            _kotlinEntry(
              id: 'EDG',
              name: 'Edge',
              fail: 'NO_RESPONSE',
              failDetail: 'No response through the tunnel',
            ),
            note: 'No response through the tunnel',
          ),
        ],
        cleanIp: '104.16.113.28',
      ));
      expect(state.running, isTrue);
      expect(state.error, '');
      final out = state.lanes[1];
      expect(out.lane, ArenaLane.out);
      expect(out.entry.failDetail, 'No response through the tunnel');
      expect(state.lanes[0].lane, ArenaLane.racing);
      // The fail ENUM itself is BLOCKER B-2180-2 (see below):
      // "NO_RESPONSE" does not map to Dart `noResponse` yet.
    });

    test('a 500 body surfaces on its lane (not swallowed)', () {
      final state = ArenaRaceClientState.fromMap(_kotlinState(
        phase: 'done',
        progress: 1.0,
        lanes: [
          _kotlinLane(
            'MLM',
            'MLM',
            'out',
            _kotlinEntry(
              id: 'MLM',
              name: 'MLM',
              fail: 'NO_CONFIG',
              failDetail:
                  'Database binding not found. Add a D1 binding in Settings → Bindings. (HTTP 500)',
              wb: true,
            ),
            note: 'Database binding not found. (HTTP 500)',
          ),
        ],
      ));
      final lane = state.lanes.single;
      expect(lane.entry.workerBroken, isTrue);
      expect(lane.entry.failDetail, contains('Database binding not found'));
      expect(lane.entry.failDetail, contains('HTTP 500'));
    });

    test('a mid-race failure surfaces via state.error', () {
      final state = ArenaRaceClientState.fromMap(_kotlinState(
        phase: 'done',
        progress: 1.0,
        lanes: [],
        error: 'Could not reach Cloudflare from this network.',
      ));
      expect(state.phase, ArenaPhase.done);
      expect(state.error, 'Could not reach Cloudflare from this network.');
    });

    test('a user stop is quiet: cancelled with no error', () {
      final state = ArenaRaceClientState.fromMap(_kotlinState(
        phase: 'done',
        progress: 0.2,
        lanes: [],
        error: '',
        cancelled: true,
      ));
      expect(state.cancelled, isTrue);
      expect(state.error, '');
    });

    test('unknown phase/lane names fall back instead of crashing', () {
      final state = ArenaRaceClientState.fromMap(_kotlinState(
        phase: 'warp_drive',
        progress: 0.1,
        lanes: [
          _kotlinLane('BPB', 'BPB', 'sideways',
              _kotlinEntry(id: 'BPB', name: 'BPB')),
        ],
      ));
      expect(state.phase, ArenaPhase.idle);
      expect(state.lanes.single.lane, ArenaLane.waiting);
    });
  });

  group('2180 COPY-CONTRACT BLOCKERS — value mapping', () {
    test(
        'BLOCKER B-2180-1: Kotlin phase clean_ip must map to cleanIp (not idle)',
        () {
      // Kotlin ArenaRacePlugin.stateMap: `"phase" to
      // s.phase.name.lowercase()` — donor Phase.CLEAN_IP lowercases
      // to "clean_ip", but Dart ArenaPhase's member is `cleanIp`
      // (arena_engine.dart:155) and ArenaRaceClientState.phaseOf
      // matches on `p.name` exactly. While the race is choosing
      // the clean IP the page would therefore show "Idle".
      final state = ArenaRaceClientState.fromMap(_kotlinState(
        phase: 'clean_ip',
        progress: 0.25,
        lanes: [
          _kotlinLane('BPB', 'BPB', 'ready',
              _kotlinEntry(id: 'BPB', name: 'BPB')),
        ],
        cleanNote: 'Pinging 50 Cloudflare IPs…',
      ));
      expect(state.running, isTrue);
      expect(state.phase, ArenaPhase.cleanIp);
    });

    test(
        'BLOCKER B-2180-2: Kotlin fail names must map to Dart ArenaFail',
        () {
      // Kotlin ArenaModels.Entry.toJson puts `fail?.name` — the
      // donor enum's SCREAMING_SNAKE names ("NO_RESPONSE",
      // "NOT_INSTALLED", …) — but Dart ArenaEntry.fromJson's
      // failOf matches on Dart's camelCase `.name`
      // ("noResponse", "notInstalled", …) and returns null for
      // every Kotlin value. The lane then shows no fail label at
      // all (arena_page.dart:950 shows `e.fail!.label` only when
      // `e.fail != null`) — the 2179 "page shows what failed" lock
      // breaks on the Kotlin path.
      const kotlinFails = {
        'NOT_INSTALLED': ArenaFail.notInstalled,
        'NO_CONFIG': ArenaFail.noConfig,
        'INVALID': ArenaFail.invalid,
        'UNREACHABLE': ArenaFail.unreachable,
        'TLS_REFUSED': ArenaFail.tlsRefused,
        'NO_RESPONSE': ArenaFail.noResponse,
      };
      for (final e in kotlinFails.entries) {
        final entry = ArenaEntry.fromJson(_kotlinEntry(
          id: 'EDG',
          name: 'Edge',
          fail: e.key,
          failDetail: 'detail for ${e.key}',
        ));
        expect(
          entry.fail,
          e.value,
          reason: 'Kotlin fail ${e.key} must map to ${e.value}',
        );
      }
    });

    test('BLOCKER B-2180-3: Kotlin session mode FULL must map to full',
        () {
      // Kotlin ArenaSession.toJson puts `mode.name` — "QUICK" /
      // "FULL" — but Dart ArenaSession.fromJson's modeOf matches
      // on Dart's lowercase `.name` ("quick"/"full") and falls
      // back to quick for both. A FULL race is therefore recorded
      // in history as a quick race.
      final session = ArenaSession.fromJson(_kotlinSession(mode: 'FULL'));
      expect(session.mode, ArenaMode.full);
    });
  });

  group('2180 channel round-trip — BLOCKER B-2180-0', () {
    test(
        'BLOCKER B-2180-0: lanes and session must survive the channel codec',
        () async {
      // The StandardMethodCodec decodes every nested map as
      // Map<Object?, Object?> (proven by probe: `lane is
      // Map<String, dynamic>` is false after a channel round-trip),
      // but ArenaRaceClientState.fromMap only accepts nested
      // `Map<String, dynamic>` (`if (e is! Map<String, dynamic>)
      // continue;`, `sessionRaw is Map<String, dynamic> ? …
      // : null`, same in ArenaEntry/ArenaSession.fromJson) — so on
      // the REAL channel every lane is skipped and the session is
      // null. The race page would show progress and the clean IP
      // (top-level scalars survive the cast) but NO lanes and NO
      // results. Fix (coordinator's COPY fix round, not here):
      // convert each nested map (e.g. `Map<String, dynamic>.from`
      // per level) instead of `is`-checking it.
      final client = ArenaRaceClient(channel);
      final state = await client.state();
      expect(state.running, isTrue);
      expect(state.phase, ArenaPhase.qualify);
      expect(state.cleanIp?.ip, '104.16.113.28');
      expect(state.lanes, hasLength(2));
      expect(state.lanes[0].entry.qualifyMs, 210);
    });

    test(
        'BLOCKER B-2180-0b: a done state must carry its session over the channel',
        () async {
      messenger.setMockMethodCallHandler(channel, (call) async {
        return _kotlinState(
          phase: 'done',
          progress: 1.0,
          lanes: [],
          session: _kotlinSession(),
        );
      });
      final client = ArenaRaceClient(channel);
      final state = await client.state();
      expect(state.session, isNotNull);
      expect(state.session!.board.winner, 'BPB');
    });

    test(
        'BLOCKER B-2180-0c: a deploy echo must merge over the channel',
        () async {
      // Non-vacuous: the base account has NO mlmDbId and status
      // 'active'; only the echo can supply them.
      final client = ArenaRaceClient(channel);
      final base = _undeployedAccount();
      expect(base.mlmDbId, isNull);
      expect(base.status, 'active');
      final (error: error, account: merged) = await client.deploy(
        base,
        'MLM',
        socksPort: 0,
      );
      expect(error, isNull);
      expect(merged, isNotNull);
      expect(merged!.mlmDbId, 'mlm_db_fake456');
      expect(merged.status, 'DEPLOYED');
      expect(merged.token, _fakeToken);
    });
  });

  group('2180 arenaDeploy — errors and ordering (no nested parse)', () {
    test('a failed deploy surfaces its message and no account', () async {
      messenger.setMockMethodCallHandler(channel, (call) async {
        return <String, dynamic>{
          'ok': false,
          'message': 'HTTP 500: Database binding not found.',
          'account': null,
        };
      });
      final client = ArenaRaceClient(channel);
      final (error: error, account: merged) =
          await client.deploy(_account(), 'MLM', socksPort: 0);
      expect(error, 'HTTP 500: Database binding not found.');
      expect(merged, isNull);
    });

    test('an unknown panel is refused with its reason', () async {
      messenger.setMockMethodCallHandler(channel, (call) async {
        return <String, dynamic>{
          'ok': false,
          'message': 'This panel cannot be redeployed from here.',
          'account': null,
        };
      });
      final client = ArenaRaceClient(channel);
      final (error: error, account: _) =
          await client.deploy(_account(), 'ZEU', socksPort: 0);
      expect(error, 'This panel cannot be redeployed from here.');
    });

    test('no answer from the plugin is an error, not a success',
        () async {
      messenger.setMockMethodCallHandler(channel, (call) async => null);
      final client = ArenaRaceClient(channel);
      final (error: error, account: merged) =
          await client.deploy(_account(), 'NHN', socksPort: 0);
      expect(error, 'No answer from the race plugin.');
      expect(merged, isNull);
    });

    test('deploy-all-first order is expressible: deploys then start',
        () async {
      final seen = <String>[];
      messenger.setMockMethodCallHandler(channel, (call) async {
        seen.add(call.method);
        if (call.method == 'arenaDeploy') {
          return <String, dynamic>{
            'ok': true,
            'message': 'Deployed.',
            'account': <String, dynamic>{'status': 'DEPLOYED'},
          };
        }
        return <String, dynamic>{'accepted': true};
      });
      final client = ArenaRaceClient(channel);
      final base = _account();
      for (final panel in ['BPB', 'NHN', 'MLM']) {
        final (error: error, account: _) =
            await client.deploy(base, panel, socksPort: 0);
        expect(error, isNull);
      }
      final ack = await client.start(
        account: base,
        mode: 'quick',
        network: 'wifi|192.168.1.1',
        includeV6: false,
        preferV6: false,
        panels: _panels(),
        archive: const [],
        socksPort: 0,
      );
      expect(ack['accepted'], isTrue);
      expect(seen, ['arenaDeploy', 'arenaDeploy', 'arenaDeploy', 'arenaStart']);
    });
  });

  group('2180 mergeAccount — secrets never come back over the channel',
      () {
    test('a hostile echo carrying token/email/secret is ignored',
        () async {
      final base = _account();
      final merged = ArenaRaceClient.mergeAccount(base, {
        'token': 'STOLEN-OR-LEAKED',
        'email': 'attacker@example.invalid',
        'studioApiSecret': 'LEAKED-SECRET',
        'status': 'DEPLOYED',
        'mlmDbId': 'mlm_db_merged',
      });
      expect(merged.token, _fakeToken);
      expect(merged.email, 'test@example.invalid');
      expect(merged.studioApiSecret, isNull);
      expect(merged.status, 'DEPLOYED');
      expect(merged.mlmDbId, 'mlm_db_merged');
    });

    test('keys the echo omits keep the base values', () {
      final base = _account();
      final merged = ArenaRaceClient.mergeAccount(base, {
        'status': 'DEPLOYED',
      });
      expect(merged.token, _fakeToken);
      expect(merged.workerUrl, 'https://bpb-test-abc.sub.workers.dev');
      expect(merged.mlmDbId, 'mlm_db_fake456');
      expect(merged.uuid, '11111111-2222-3333-4444-555555555555');
    });

    test('Dart-only fields survive the merge untouched', () {
      final base = _account();
      final merged = ArenaRaceClient.mergeAccount(base, {
        'status': 'DEPLOYED',
        'spiderWorkerUrl': 'https://spider.example.invalid',
        'novaWorkerUrl': 'https://nova.example.invalid',
      });
      // mergeAccount only takes keys it knows; Dart-only fields are
      // not in its list, so they stay as Dart left them.
      expect(merged.spiderWorkerUrl, isNull);
      expect(merged.novaWorkerUrl, isNull);
    });
  });
}
