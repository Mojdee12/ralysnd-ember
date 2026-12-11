// Build 2179 (WORKER C): Arena lanes — "every installed panel".
//
// Owner device verdict on 2178 (~01:57 Tehran, 2026-12-09): the
// Panel race ran with only TWO lanes — Nahan and MLM — and ended
// "No winner — no panel finished the race." The other panels
// (BPB, EDG, etc.) did not appear, although the account has them
// deployed.
//
// Root cause, firsthand (donor `engines/arena/ArenaPanels.kt` vs
// Dart `lib/arena/panel_candidates.dart`):
//   - Donor `ArenaPanel.installed()` reads the panel's own install
//     record, which the donor hydrates from the SHARED panel
//     registry via `*Panel.sync` (`NetraPanel.sync`: the account's
//     shared record → this phone). A panel another app installed
//     on the account (the donor, Windows) IS installed there.
//   - The 2178 race read ONLY the local account JSON
//     (`installed()` — worker-URL fields). The registry — the one
//     record per panel code shared across apps — was never
//     consulted for enumeration, so a panel deployed outside
//     Ember never got a lane. Its own header comment already
//     claimed "(or a live registry record for it)"; the code did
//     not do it.
//   - Worse, `_netra` read its subscription path from the
//     registry record ONLY, so a Netra deployed in Ember (local
//     fields set) went OUT whenever the registry read failed.
//   - The Cloudflare page shows the same gap (its rows read the
//     same local fields, `cloudflare_page.dart` via
//     `PanelBuild.workerUrl`), so the owner's screenshot —
//     NETRA/GOZARGAH/DNS/RELAY/GEMINI with no deployed URL, MLM /
//     POOL / GST relay with one — cannot distinguish "not
//     deployed" from "deployed elsewhere, local record missing".
//     DNS / RELAY / GEMINI / POOL / GST are not arena panels
//     (donor `ArenaPanels.ALL`: BPB, EDG, NHN, MLM, SPD, NTR,
//     GZG, NVA), so their absence from the race is correct
//     either way.
//
// Fix (this build, `lib/arena/panel_candidates.dart`):
//   - `installedAsync()`: the local record union the registry's
//     live records, in lineup order. A registry read that fails
//     or times out (20 s cap) leaves the panel out — the old
//     behaviour, never a race failure.
//   - Every fetch runs against the effective account: the local
//     record, filled from the live registry record when the local
//     fields are incomplete. Only empty fields are filled.
//   - `_netra` reads URL + subscription path from the effective
//     account, so a local-only Netra races without any registry
//     call.
//   - The gateway is still OUT (no Dart `EdgeGateway.linksOf`
//     client): a panel connected only through the central Worker
//     has no fetch in Dart, and the race does not invent one.
//
// Every test here is a regression lock: it FAILS on the 2178
// shape and PASSES on the fix. The 500 tests lock the reason
// strings the owner's lanes showed: they are built by the
// engine (`'Subscription answered HTTP ${r.status}.'`,
// `'The MLM panel answered HTTP ${r.status}.'`,
// `'Config Studio: http_${r.status}.'`) — no "500" string is
// hardcoded anywhere in the display path (the only literal 500
// is the `status == 500` classifier in `panel_error.dart`).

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
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloud_accounts.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';
import 'package:firefox_vpn/cloudflare/panel_config_fetch.dart';
import 'package:firefox_vpn/cloudflare/panel_registry.dart';
import 'package:firefox_vpn/ui/ember/arena_page.dart';

const String _uuid = '11111111-1111-4111-8111-111111111111';

String _vless(String address, int port, String remark) =>
    'vless://$_uuid@$address:$port?encryption=none&security=tls'
    '&sni=panel.workers.dev&type=ws&host=panel.workers.dev&path=%2F'
    '#$remark';

String _b64(String text) => base64.encode(utf8.encode(text));

/// A fake [CloudflareHttp] that answers the shared panel registry
/// (KV namespace list + per-code record + script check) and the
/// panels' own subscription endpoints. [throwRegistry] drops every
/// api.cloudflare.com call — the filtered-line shape.
class _RegistryHttp implements CloudflareHttp {
  _RegistryHttp({
    this.records = const {},
    this.panelBodies = const {},
    this.throwRegistry = false,
    this.onRequest,
  });

  /// Registry records by panel code, built with the real
  /// [PanelRecord] shape so the test cannot drift from it.
  final Map<String, PanelRecord> records;

  /// Exact panel URL → canned (status, body).
  final Map<String, ({int status, String body})> panelBodies;

  final bool throwRegistry;

  final void Function(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
  })?
  onRequest;

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    onRequest?.call(method, url, headers: headers, body: body);
    final u = url.toString();
    if (url.host == 'api.cloudflare.com') {
      if (throwRegistry) throw const SocketException('down');
      if (u.contains('/storage/kv/namespaces?')) {
        return (
          status: 200,
          body: jsonEncode({
            'success': true,
            'result': [
              {'id': 'ns-1', 'title': 'mlmvpn-panels'},
            ],
          }),
        );
      }
      if (u.contains('/storage/kv/namespaces/ns-1/values/')) {
        final code = u.split('/values/').last;
        final rec = records[code];
        if (rec == null) return (status: 404, body: '');
        return (status: 200, body: jsonEncode(rec.toJson()));
      }
      if (u.contains('/workers/scripts/') && u.endsWith('/settings')) {
        return (status: 200, body: '{}');
      }
      return (status: 404, body: '');
    }
    final hit = panelBodies[u];
    if (hit != null) return hit;
    return (status: 404, body: '');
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

/// The panel-API transport for SPD/GZG/NVA (W-A's
/// [PanelConfigFetcher]), answering the donor's login + users +
/// subscription calls for the registry-record installs.
Future<PanelFetchResponse> _panelHttp(
  String method,
  Uri url, {
  Map<String, String>? headers,
  String? body,
}) async {
  final u = url.toString();
  if (u.contains('abc-spd') && url.path == '/api/users') {
    return PanelFetchResponse(
      status: 200,
      body: jsonEncode({
        'users': [
          {
            'uuid': _uuid,
            'remark': 'alice',
            'expire': 0,
            'limit_bytes': 0,
            'used_bytes': 0,
          },
        ],
      }),
    );
  }
  if (u.contains('abc-gzg')) {
    if (method == 'POST' && url.path.endsWith('/api/login')) {
      return const PanelFetchResponse(
        status: 200,
        body: '{}',
        setCookies: ['session=abc'],
      );
    }
    if (method == 'GET' && url.path.endsWith('/api/users')) {
      return PanelFetchResponse(
        status: 200,
        body: jsonEncode({
          'users': [
            {'name': 'mlmvpn-arena', 'subToken': 'tok-1'},
          ],
        }),
      );
    }
    if (method == 'GET' && url.path.contains('/gzsub/tok-1')) {
      return PanelFetchResponse(
        status: 200,
        body: _b64('${_vless('10.9.9.9', 443, 'GZG-1')}\n'),
      );
    }
  }
  if (u.contains('abc-nva')) {
    if (method == 'POST' && url.path == '/login') {
      return const PanelFetchResponse(
        status: 200,
        body: '{"success": true}',
        setCookies: ['nva=1'],
      );
    }
    if (method == 'GET' && url.path == '/admin/config.json') {
      return PanelFetchResponse(
        status: 200,
        body: jsonEncode({
          'HOST': 'abc-nva.test.workers.dev',
          'UUID': _uuid,
          'LINK': _vless('10.8.8.8', 443, 'NVA-1'),
        }),
      );
    }
    // /sub?token=… → 404: the panel falls back to LINK.
  }
  return const PanelFetchResponse(status: 404, body: '');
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

/// A [PanelConfigFetcher] that counts `fetchPanelConfigs` calls:
/// the fast-OUT test proves the fetcher is never reached for a
/// panel with no install record.
class _CountingFetcher extends PanelConfigFetcher {
  _CountingFetcher() : super(http: _panelHttp, retryDelay: Duration.zero);

  int calls = 0;

  @override
  Future<List<(String, String)>> fetchPanelConfigs(
    CloudAccount account,
    String code,
  ) async {
    calls++;
    return super.fetchPanelConfigs(account, code);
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

/// The owner's phone shape: Nahan + MLM deployed in Ember (local
/// fields set), everything else only in the shared registry.
CloudAccount _ownerShapeAccount() => CloudAccount(
  id: 'a1',
  token: 't',
  email: 'a@b.c',
  name: 'Test',
  accountId: 'acc1',
  addedAt: '',
  nahanWorkerUrl: 'https://abc-nhn.test.workers.dev',
  nahanStatus: 'deployed',
  mlmWorkerUrl: 'https://abc-mlm.test.workers.dev',
  mlmStatus: 'deployed',
  mlmAdminPassword: 'pw-1',
);

Map<String, PanelRecord> _ownerShapeRecords() => {
  'BPB': const PanelRecord(
    code: 'BPB',
    script: 'abc-bpb',
    url: 'https://abc-bpb.test.workers.dev',
    secrets: {'uuid': _uuid, 'trPass': 'tr-1', 'subPath': 'subpath'},
  ),
  'EDG': const PanelRecord(
    code: 'EDG',
    script: 'abc-edg',
    url: 'https://abc-edg.test.workers.dev',
    secrets: {'uuid': _uuid},
  ),
  'SPD': const PanelRecord(
    code: 'SPD',
    script: 'abc-spd',
    url: 'https://abc-spd.test.workers.dev',
    secrets: {'token': 'tok-1'},
  ),
  'NTR': const PanelRecord(
    code: 'NTR',
    script: 'abc-ntr',
    url: 'https://abc-ntr.test.workers.dev',
    secrets: {'uuid': _uuid, 'trPass': 'tr-1', 'subPath': 'ntrsub'},
  ),
  'GZG': const PanelRecord(
    code: 'GZG',
    script: 'abc-gzg',
    url: 'https://abc-gzg.test.workers.dev',
    secrets: {'panelPath': 'gzpanel', 'subPath': 'gzsub', 'password': 'gz-pw'},
  ),
  'NVA': const PanelRecord(
    code: 'NVA',
    script: 'abc-nva',
    url: 'https://abc-nva.test.workers.dev',
    secrets: {'password': 'nva-pw'},
  ),
};

Map<String, ({int status, String body})> _ownerShapePanels() => {
  'https://abc-bpb.test.workers.dev/subpath/sub/raw?app=xray': (
    status: 200,
    body: _b64(
      '${_vless('10.0.0.1', 443, 'BPB-1')}\n'
      '${_vless('10.0.0.2', 443, 'BPB-2')}\n',
    ),
  ),
  'https://abc-nhn.test.workers.dev/sync?flag=a': (
    status: 200,
    body: _b64('${_vless('10.0.0.3', 443, 'NHN-1')}\n'),
  ),
  'https://abc-mlm.test.workers.dev/api/users': (
    status: 200,
    body: jsonEncode({
      'users': [
        {'username': 'mlmvpn-arena'},
      ],
    }),
  ),
  'https://abc-mlm.test.workers.dev/sub/mlmvpn-arena?txt=1': (
    status: 200,
    body: '${_vless('10.0.0.4', 443, 'MLM-1')}\n',
  ),
  'https://abc-ntr.test.workers.dev/ntrsub/sub/raw?app=xray': (
    status: 200,
    body: _b64('${_vless('10.0.0.5', 443, 'NTR-1')}\n'),
  ),
};

PanelCandidatesFetcher _fetcher({
  required _RegistryHttp http,
  PanelConfigFetcher? panelFetcher,
  MlmArenaLinks? mlmLinks,
}) => PanelCandidatesFetcher(
  http: http,
  panelFetcher:
      panelFetcher ??
      PanelConfigFetcher(http: _panelHttp, retryDelay: Duration.zero),
  mlmLinks: mlmLinks ?? MlmArenaLinks(http: http),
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
  group('2179 registry lanes (regression lock)', () {
    test('registry-only BPB appears in installedAsync and races', () async {
      final http = _RegistryHttp(
        records: {
          'BPB': const PanelRecord(
            code: 'BPB',
            script: 'abc-bpb',
            url: 'https://abc-bpb.test.workers.dev',
            secrets: {'uuid': _uuid, 'trPass': 'tr-1', 'subPath': 'subpath'},
          ),
        },
        panelBodies: {
          'https://abc-bpb.test.workers.dev/subpath/sub/raw?app=xray': (
            status: 200,
            body: _b64(
              '${_vless('10.0.0.1', 443, 'BPB-1')}\n'
              '${_vless('10.0.0.2', 443, 'BPB-2')}\n',
            ),
          ),
        },
      );
      final fetcher = _fetcher(http: http);
      final account = _bareAccount();
      // The 2178 shape sees nothing here: no local URL fields.
      expect(fetcher.installed(account), isEmpty);
      final lanes = await fetcher.installedAsync(account);
      expect(lanes.map((p) => p.code).toList(), ['BPB']);
      final got = await fetcher.fetch(account, 'BPB');
      // The 2178 shape returns OUT here: "No BPB worker or
      // subscription path on this account."
      expect(got.hasLinks, isTrue);
      expect(got.links, hasLength(2));
      expect(got.reason, isNull);
    });

    test('owner shape: local NHN+MLM plus registry records → all '
        'eight lanes, and every one fetches', () async {
      final http = _RegistryHttp(
        records: _ownerShapeRecords(),
        panelBodies: _ownerShapePanels(),
      );
      final fetcher = _fetcher(http: http);
      final account = _ownerShapeAccount();
      // The 2178 shape races two lanes: NHN + MLM.
      expect(fetcher.installed(account).map((p) => p.code).toList(), [
        'NHN',
        'MLM',
      ]);
      final lanes = await fetcher.installedAsync(account);
      expect(lanes.map((p) => p.code).toList(), [
        'BPB',
        'EDG',
        'NHN',
        'MLM',
        'SPD',
        'NTR',
        'GZG',
        'NVA',
      ]);
      for (final code in [
        'BPB',
        'EDG',
        'NHN',
        'MLM',
        'SPD',
        'NTR',
        'GZG',
        'NVA',
      ]) {
        final got = await fetcher.fetch(account, code);
        expect(got.hasLinks, isTrue, reason: code);
        expect(got.links, isNotEmpty, reason: code);
      }
      final edg = await fetcher.fetch(account, 'EDG');
      expect(edg.links, hasLength(3));
      expect(edg.links.first, contains(_uuid));
    });

    test('local-only Netra survives a dead registry', () async {
      final http = _RegistryHttp(
        throwRegistry: true,
        panelBodies: {
          'https://ntr.test.workers.dev/ntrsub/sub/raw?app=xray': (
            status: 200,
            body: _b64('${_vless('10.0.0.5', 443, 'NTR-1')}\n'),
          ),
        },
      );
      final fetcher = _fetcher(http: http);
      final account = CloudAccount(
        id: 'a1',
        token: 't',
        email: 'a@b.c',
        name: 'Test',
        accountId: 'acc1',
        addedAt: '',
        netraWorkerUrl: 'https://ntr.test.workers.dev',
        netraSubPath: 'ntrsub',
      );
      final got = await fetcher.fetch(account, 'NTR');
      // The 2178 shape read subPath from the registry record ONLY,
      // so this went OUT whenever the registry read failed.
      expect(got.hasLinks, isTrue);
      expect(got.links, hasLength(1));
    });

    test('a dead registry changes nothing: installedAsync == '
        'installed()', () async {
      final http = _RegistryHttp(throwRegistry: true);
      final fetcher = _fetcher(http: http);
      final account = _ownerShapeAccount();
      expect(
        (await fetcher.installedAsync(account)).map((p) => p.code).toList(),
        ['NHN', 'MLM'],
      );
    });

    test('registry-only MLM takes the legacy route with the '
        'record password', () async {
      String? seenCookie;
      final http = _RegistryHttp(
        records: {
          'MLM': const PanelRecord(
            code: 'MLM',
            script: 'abc-mlm',
            url: 'https://abc-mlm.test.workers.dev',
            secrets: {'password': 'record-pw-1'},
          ),
        },
        panelBodies: {
          'https://abc-mlm.test.workers.dev/api/users': (
            status: 200,
            body: jsonEncode({'users': []}),
          ),
          'https://abc-mlm.test.workers.dev/sub/mlmvpn-arena?txt=1': (
            status: 200,
            body: '${_vless('10.0.0.4', 443, 'MLM-1')}\n',
          ),
        },
        onRequest: (method, url, {headers, body}) {
          if (method == 'GET' &&
              url.toString() == 'https://abc-mlm.test.workers.dev/api/users') {
            seenCookie = headers?['Cookie'];
          }
        },
      );
      final fetcher = _fetcher(http: http);
      final account = _bareAccount();
      expect(fetcher.installed(account), isEmpty);
      expect(
        (await fetcher.installedAsync(account)).map((p) => p.code).toList(),
        ['MLM'],
      );
      final got = await fetcher.fetch(account, 'MLM');
      // The 2178 shape returns OUT here: "MLM is not deployed as
      // a full panel on this account."
      expect(got.hasLinks, isTrue);
      expect(got.links, hasLength(1));
      // The legacy route authenticates with the record's admin
      // password, SHA-256, as a panel_session cookie (donor
      // `MlmApiManager.buildRequest`).
      expect(
        seenCookie,
        'panel_session=${MlmArenaLinks.sha256Hex('record-pw-1')}',
      );
    });
  });

  group('2179 HTTP 500 provenance (regression lock)', () {
    test('Nahan HTTP 500: the reason is the engine status, the '
        'body is the detail', () async {
      final http = _RegistryHttp(
        panelBodies: {
          'https://nhn.test.workers.dev/sync?flag=a': (
            status: 500,
            body: 'boom',
          ),
        },
      );
      final fetcher = _fetcher(http: http);
      final got = await fetcher.fetch(
        CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          nahanWorkerUrl: 'https://nhn.test.workers.dev',
        ),
        'NHN',
      );
      expect(got.hasLinks, isFalse);
      expect(got.reason, 'Subscription answered HTTP 500.');
      expect(got.detail, 'boom');
      expect(got.workerBroken, isTrue);
    });

    test('MLM legacy HTTP 500: the reason is the engine status, '
        'the body is the detail', () async {
      const body =
          'Database binding not found. Add a D1 binding in Settings → Bindings.';
      final http = _RegistryHttp(
        panelBodies: {
          'https://mlm.test.workers.dev/api/users': (status: 500, body: body),
        },
      );
      final fetcher = _fetcher(http: http);
      final got = await fetcher.fetch(
        CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          mlmWorkerUrl: 'https://mlm.test.workers.dev',
          mlmStatus: 'deployed',
          mlmAdminPassword: 'pw-1',
        ),
        'MLM',
      );
      expect(got.hasLinks, isFalse);
      expect(got.reason, 'The MLM panel answered HTTP 500.');
      expect(got.detail, contains('Database binding not found'));
      expect(got.workerBroken, isTrue);
    });

    test('MLM Studio HTTP 500: the reason is the engine code, '
        'the body is the detail', () async {
      const body =
          'Database binding not found. Add a D1 binding in Settings → Bindings.';
      final http = _RegistryHttp(
        panelBodies: {
          'https://mlm.test.workers.dev/studio/v1/users?limit=10&q=mlmvpn-arena':
              (status: 500, body: body),
        },
      );
      final fetcher = _fetcher(http: http);
      final got = await fetcher.fetch(
        CloudAccount(
          id: 'a1',
          token: 't',
          email: 'a@b.c',
          name: 'Test',
          accountId: 'acc1',
          addedAt: '',
          mlmWorkerUrl: 'https://mlm.test.workers.dev',
          studioApiRoute: 'studio',
          studioKeyId: 'key1',
          studioApiSecret: 'sec1',
        ),
        'MLM',
      );
      expect(got.hasLinks, isFalse);
      expect(got.reason, 'Config Studio: http_500.');
      expect(got.detail, contains('Database binding not found'));
      expect(got.workerBroken, isTrue);
    });

    test('Spider HTTP 500: the body is the detail, the worker is '
        'broken (review L-4)', () async {
      // The fetcher's transport answers the Spider users call
      // with a 500 and the worker's own words. On the 2178
      // shape the body is dropped (`_throwHttp` throws only
      // `HTTP 500`) and `_viaPanelFetcher` swallows even that
      // as a bare "Config fetch failed." — no detail, no
      // redeploy offer. Gozargah and Nova share this path, so
      // one Spider lock covers all three.
      Future<PanelFetchResponse> failing(
        String method,
        Uri url, {
        Map<String, String>? headers,
        String? body,
      }) async =>
          const PanelFetchResponse(
            status: 500,
            body: 'Database binding not found.',
          );
      final http = _RegistryHttp(records: _ownerShapeRecords());
      final fetcher = _fetcher(
        http: http,
        panelFetcher: PanelConfigFetcher(
          http: failing,
          retryDelay: Duration.zero,
        ),
      );
      final got = await fetcher.fetch(_bareAccount(), 'SPD');
      expect(got.hasLinks, isFalse);
      expect(got.reason, 'Config fetch failed.');
      expect(got.detail, contains('Database binding not found'));
      expect(got.workerBroken, isTrue);
    });
  });

  group('2179 uninstalled panels fail fast', () {
    test('uninstalled Spider/Gozargah/Nova fail fast without a '
        'fetch', () async {
      final http = _RegistryHttp();
      final counting = _CountingFetcher();
      final fetcher = _fetcher(http: http, panelFetcher: counting);
      final account = _bareAccount();
      for (final (code, name) in [
        ('SPD', 'Spider'),
        ('GZG', 'Gozargah'),
        ('NVA', 'Nova'),
      ]) {
        final got = await fetcher.fetch(account, code);
        expect(got.links, isEmpty, reason: code);
        expect(got.reason, 'No $name worker on this account.', reason: code);
      }
      // The 2178 shape enters the donor retry loop here (4
      // attempts × 3 s per panel, doubled by the engine's own
      // retry): the fetcher IS called, the race stalls ~18 s
      // per missing panel, and the sibling's probe caught it
      // stuck at "Getting configs · 75%".
      expect(counting.calls, 0);
    });

    test('installed Spider/Gozargah/Nova still fetch through the '
        'fetcher', () async {
      final http = _RegistryHttp(records: _ownerShapeRecords());
      final counting = _CountingFetcher();
      final fetcher = _fetcher(http: http, panelFetcher: counting);
      final account = _bareAccount();
      for (final code in ['SPD', 'GZG', 'NVA']) {
        final got = await fetcher.fetch(account, code);
        expect(got.links, isNotEmpty, reason: code);
      }
      expect(counting.calls, 3);
    });
  });

  group('2179 race page lists registry-only panels', () {
    testWidgets('a registry-only BPB gets a lane', (tester) async {
      final http = _RegistryHttp(
        records: {
          'BPB': const PanelRecord(
            code: 'BPB',
            script: 'abc-bpb',
            url: 'https://abc-bpb.test.workers.dev',
            secrets: {'uuid': _uuid, 'trPass': 'tr-1', 'subPath': 'subpath'},
          ),
        },
        panelBodies: {
          'https://abc-bpb.test.workers.dev/subpath/sub/raw?app=xray': (
            status: 200,
            body: _b64(
              '${_vless('10.0.0.1', 443, 'BPB-1')}\n'
              '${_vless('10.0.0.2', 443, 'BPB-2')}\n',
            ),
          ),
        },
      );
      // The store is in-memory, not a file: the real
      // [ArenaStore] does file I/O, and awaiting real dart:io
      // in a widget test's fake-async zone stalls `_run`
      // after the engine returns — the session is never set,
      // so no results ever appear (proven by the 2179 probe:
      // same race, file store → no results; memory store →
      // results render).
      // Build 2180: the lane + winner come from the Kotlin race
      // state — a finished BPB lane whose entry qualified, so the
      // session board names BPB the winner.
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
            fetcher: _fetcher(http: http),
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
      await _runRace(tester);
      // The registry-only BPB races and wins: the lane says so
      // ('BPB — Winner'). With the file store this test only
      // ever saw the lane appear, because `_run` stalled at
      // the store write before the session — the memory store
      // lets the race finish, so the winner text is the lock.
      await _pumpUntil(tester, find.text('BPB — Winner'));
      // The 2178 shape shows "No panels installed on this
      // account" here: the page read installed(), not the
      // registry.
      expect(fake.startCalled, isTrue);
      expect(find.text('BPB — Winner'), findsOneWidget);
      expect(find.textContaining('No panels installed'), findsNothing);
    });

    testWidgets('a Nahan HTTP 500 shows its reason and its body '
        'on the lane', (tester) async {
      final http = _RegistryHttp(
        panelBodies: {
          'https://nhn.test.workers.dev/sync?flag=a': (
            status: 500,
            body: 'Database binding not found.',
          ),
        },
      );
      // Build 2180: the lane comes from the Kotlin race state —
      // the Nahan lane's note is the reason ("Subscription
      // answered HTTP 500") and its `failDetail` is the panel's
      // own body, the two texts the 2179 lock requires the page
      // to show.
      final nhnEntry = const ArenaEntry(
        panelId: 'NHN',
        name: 'Nahan',
        fail: ArenaFail.noConfig,
        failDetail: 'Database binding not found.',
      );
      final fake = _FakeRaceClient(
        doneState: ArenaRaceClientState(
          running: false,
          phase: ArenaPhase.done,
          progress: 1,
          lanes: [
            ArenaLaneState(
              panelId: 'NHN',
              name: 'Nahan',
              lane: ArenaLane.out,
              note: 'Subscription answered HTTP 500',
              entry: nhnEntry,
            ),
          ],
          session: ArenaSession(
            id: 's1',
            startedAt: 0,
            finishedAt: 0,
            mode: ArenaMode.quick,
            network: const ArenaNetwork(),
            entries: [nhnEntry],
          ),
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: ArenaPage(
            accounts: _FakeAccounts([
              CloudAccount(
                id: 'a1',
                token: 't',
                email: 'a@b.c',
                name: 'Test',
                accountId: 'acc1',
                addedAt: '',
                nahanWorkerUrl: 'https://nhn.test.workers.dev',
              ),
            ]),
            fetcher: _fetcher(http: http),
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
      await _pumpUntil(
        tester,
        find.textContaining('Subscription answered HTTP 500'),
      );
      // The reason (engine status) and the panel's own words
      // (failDetail) are two different texts on the lane.
      expect(fake.startCalled, isTrue);
      expect(
        find.textContaining('Subscription answered HTTP 500'),
        findsOneWidget,
      );
      expect(find.textContaining('Database binding not found'), findsOneWidget);
    });
  });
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

/// A measurer that answers everything: the race finishes, so the
/// page test proves the lane list, not the measurements.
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

/// The fixed clean-IP pick the page tests use: without it the
/// page runs the real `ArenaCleanIp.choose` sweep (live TCP
/// probes, minutes) whenever a panel actually races — the
/// 'registry-only BPB' test hung on it before this seam.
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
