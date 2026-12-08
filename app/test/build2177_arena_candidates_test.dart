// Build 2177 (coordinator): Arena candidate delegation to W-A's fetcher.
//
// SPD/GZG/NVA were OUT in the first W-PANELTEST draft (no panel API
// client in Dart yet). W-A's PanelConfigFetcher IS that client, so the
// race delegates to it here. Covered: SPD happy path (Bearer users
// list → local links), empty → OUT, throw → OUT, MLM still OUT.
//
// Donor references: ArenaPanels.kt, NetraPanel.kt / GozargahPanel.kt /
// NovaPanel.kt configs(), SpiderPanel.kt users + link.

import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/arena/panel_candidates.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/panel_config_fetch.dart';

class _FakePanelHttp {
  _FakePanelHttp(this.handler);

  final Future<PanelFetchResponse> Function(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
  })
  handler;

  Future<PanelFetchResponse> call(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
  }) async => handler(method, url, headers: headers, body: body);
}

CloudAccount _account({
  String? spiderWorkerUrl,
  String? spiderPanelToken,
  String? gozargahWorkerUrl,
  String? gozargahPanelPath,
  String? gozargahSubPath,
  String? gozargahAdminPassword,
  String? novaWorkerUrl,
  String? novaAdminPassword,
}) => CloudAccount(
  id: 'acc1',
  token: 'test-token',
  email: 'a@b.c',
  name: 'A',
  accountId: 'cf-acc-1',
  addedAt: '2026-12-08',
  spiderWorkerUrl: spiderWorkerUrl,
  spiderPanelToken: spiderPanelToken,
  gozargahWorkerUrl: gozargahWorkerUrl,
  gozargahPanelPath: gozargahPanelPath,
  gozargahSubPath: gozargahSubPath,
  gozargahAdminPassword: gozargahAdminPassword,
  novaWorkerUrl: novaWorkerUrl,
  novaAdminPassword: novaAdminPassword,
);

void main() {
  test('SPD delegates to the panel fetcher: one active user → one link', () async {
    final http = _FakePanelHttp((method, url, {headers, body}) async {
      expect(method, 'GET');
      expect(url.path, '/api/users');
      expect(headers?['Authorization'], 'Bearer tok-1');
      return PanelFetchResponse(
        status: 200,
        body: jsonEncode({
          'users': [
            {
              'uuid': '11111111-2222-3333-4444-555555555555',
              'remark': 'alice',
              'expire': 0,
              'limit_bytes': 0,
              'used_bytes': 0,
            },
          ],
        }),
      );
    });
    final fetcher = PanelCandidatesFetcher(
      panelFetcher: PanelConfigFetcher(
        http: http.call,
        retryDelay: Duration.zero,
      ),
    );
    final got = await fetcher.fetch(
      _account(
        spiderWorkerUrl: 'https://spider.example.workers.dev',
        spiderPanelToken: 'tok-1',
      ),
      'SPD',
    );
    expect(got.code, 'SPD');
    expect(got.hasLinks, isTrue);
    expect(got.links, hasLength(1));
    expect(got.links.first, contains('11111111-2222-3333-4444-555555555555'));
    expect(got.links.first, contains('Spider-alice'));
    expect(got.reason, isNull);
  });

  test('SPD with no users → OUT with a plain-words reason', () async {
    final http = _FakePanelHttp((method, url, {headers, body}) async {
      return const PanelFetchResponse(status: 200, body: '{"users": []}');
    });
    final fetcher = PanelCandidatesFetcher(
      panelFetcher: PanelConfigFetcher(
        http: http.call,
        retryDelay: Duration.zero,
      ),
    );
    final got = await fetcher.fetch(
      _account(
        spiderWorkerUrl: 'https://spider.example.workers.dev',
        spiderPanelToken: 'tok-1',
      ),
      'SPD',
    );
    expect(got.hasLinks, isFalse);
    expect(got.reason, 'No configs came back.');
  });

  test('Nova fetch throwing → OUT, never a crash', () async {
    final http = _FakePanelHttp((method, url, {headers, body}) async {
      throw StateError('network down');
    });
    final fetcher = PanelCandidatesFetcher(
      panelFetcher: PanelConfigFetcher(
        http: http.call,
        retryDelay: Duration.zero,
      ),
    );
    final got = await fetcher.fetch(
      _account(
        novaWorkerUrl: 'https://nova.example.workers.dev',
        novaAdminPassword: 'pw',
      ),
      'NVA',
    );
    expect(got.hasLinks, isFalse);
    expect(got.reason, 'Config fetch failed.');
  });

  test('Gozargah fetch throwing → OUT, never a crash', () async {
    final http = _FakePanelHttp((method, url, {headers, body}) async {
      throw StateError('network down');
    });
    final fetcher = PanelCandidatesFetcher(
      panelFetcher: PanelConfigFetcher(
        http: http.call,
        retryDelay: Duration.zero,
      ),
    );
    final got = await fetcher.fetch(
      _account(
        gozargahWorkerUrl: 'https://goz.example.workers.dev',
        gozargahPanelPath: 'panel',
        gozargahSubPath: 'sub',
        gozargahAdminPassword: 'pw',
      ),
      'GZG',
    );
    expect(got.hasLinks, isFalse);
    expect(got.reason, 'Config fetch failed.');
  });

  test('MLM without a worker URL stays OUT (build 2178: Studio and '
      'legacy routes live in arena_studio.dart)', () async {
    final fetcher = PanelCandidatesFetcher(
      panelFetcher: PanelConfigFetcher(retryDelay: Duration.zero),
    );
    final got = await fetcher.fetch(_account(), 'MLM');
    expect(got.hasLinks, isFalse);
    expect(got.reason, contains('No MLM worker'));
  });
}
