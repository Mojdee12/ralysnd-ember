// Build 2177 (W-A): per-panel config fetch tests.
//
// A fake HTTP layer stands in for the panels (no network): happy
// paths, base64 vs raw bodies, empty → null/no group, retry counts,
// filing id shapes + gateway replace semantics, nameOf.
//
// Donor references: NetraPanel.kt:140-164, GozargahPanel.kt:103-112
// +173-217, NovaPanel.kt:137-146+189-250, SpiderPanel.kt:294-331
// +397-403, SpiderConfigs.kt:58-68, GatewayLinks.kt:55-101,
// PanelRows.kt (PanelConfigs.file), GatewayRows.kt:226-252.

import 'dart:convert';
import 'dart:math' show Random;

import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloud_groups.dart';
import 'package:firefox_vpn/cloudflare/panel_config_fetch.dart';

class _Call {
  _Call(this.method, this.url, this.headers, this.body);

  final String method;
  final Uri url;
  final Map<String, String>? headers;
  final String? body;
}

class _FakePanelHttp {
  _FakePanelHttp(this.handler);

  final Future<PanelFetchResponse> Function(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
  })
  handler;

  final List<_Call> calls = [];

  Future<PanelFetchResponse> call(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
  }) async {
    calls.add(_Call(method, url, headers, body));
    return handler(method, url, headers: headers, body: body);
  }
}

CloudAccount _account() => CloudAccount(
  id: 'acc1',
  token: 'tok',
  email: 'a@b.c',
  name: 'A',
  accountId: 'cf-acc-1',
  addedAt: '2026-12-08',
);

const String _vless =
    'vless://11111111-2222-3333-4444-555555555555@host.example:443'
    '?encryption=none&security=tls&sni=host.example&type=ws'
    '&host=host.example&path=%2Fws#Test-One';
const String _trojan =
    'trojan://trpass@host.example:443?security=tls&sni=host.example#Test-Two';

String _b64(String s) => base64Encode(utf8.encode(s));

void main() {
  final fixedNow = DateTime.utc(2026, 12, 8, 12, 0, 0);
  final nowSec = fixedNow.millisecondsSinceEpoch ~/ 1000;

  PanelConfigFetcher fetcher(_FakePanelHttp fake) => PanelConfigFetcher(
    http: fake.call,
    retryDelay: Duration.zero,
    now: () => fixedNow,
  );

  group('decodeSubscriptionBody + subscriptionLinks', () {
    test('base64 body decodes, raw body passes through', () {
      expect(
        decodeSubscriptionBody(_b64('$_vless\n$_trojan\n')),
        contains('vless://'),
      );
      expect(decodeSubscriptionBody('$_vless\n$_trojan\n'), contains('vless://'));
      // A body that is not base64 at all is kept raw.
      expect(decodeSubscriptionBody('not base64 !!!'), 'not base64 !!!');
    });

    test('links keep vless + trojan only, trimmed', () {
      expect(
        subscriptionLinks('  $_vless \n junk line\n$_trojan\n'),
        [_vless, _trojan],
      );
      expect(subscriptionLinks(''), isEmpty);
    });

    test('nova links exclude the loopback placeholder', () {
      expect(
        novaSubscriptionLinks(
          '$_vless\nvless://u@127.0.0.1:1234?x=1#Loop\n$_trojan\n',
        ),
        [_vless, _trojan],
      );
    });
  });

  group('applySniCamouflage', () {
    test('no query, other scheme, empty pass through', () {
      expect(applySniCamouflage('vless://u@h:443'), 'vless://u@h:443');
      expect(applySniCamouflage('https://example.com/?sni=x'), 'https://example.com/?sni=x');
      expect(applySniCamouflage(''), '');
    });

    test('seeded: sni/host mixed-case, rest byte-identical, fragment kept', () {
      final out = applySniCamouflage(_vless, Random(1));
      final inQ = _vless.split('?')[1].split('#')[0];
      final outQ = out.split('?')[1].split('#')[0];
      final inParams = Map.fromEntries(
        inQ.split('&').map((p) {
          final i = p.indexOf('=');
          return MapEntry(p.substring(0, i), p.substring(i + 1));
        }),
      );
      final outParams = Map.fromEntries(
        outQ.split('&').map((p) {
          final i = p.indexOf('=');
          return MapEntry(p.substring(0, i), p.substring(i + 1));
        }),
      );
      for (final k in ['encryption', 'security', 'type', 'path']) {
        expect(outParams[k], inParams[k]);
      }
      for (final k in ['sni', 'host']) {
        expect(outParams[k]!.toLowerCase(), inParams[k]!.toLowerCase());
      }
      expect(out.split('#')[1], 'Test-One');
      expect(out.startsWith('vless://11111111-2222-3333-4444-555555555555@'), isTrue);
    });
  });

  group('novaSubToken', () {
    test('md5(md5(host+uuid)[7..27]) vector', () {
      expect(
        novaSubToken(
          'abc-nva.test.workers.dev',
          '11111111-2222-3333-4444-555555555555',
        ),
        '4d6a44871eb7423a58cf45b36c73f1c9',
      );
    });
  });

  group('Netra fetch', () {
    test('base64 happy path, camouflage applied, names from fragments', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async {
        expect(method, 'GET');
        expect(
          url.toString(),
          'https://ntr-1.test.workers.dev/abc123/sub/raw?app=xray',
        );
        return PanelFetchResponse(
          status: 200,
          body: _b64('$_vless\n$_trojan\njunk\n'),
        );
      });
      final account = _account().copyWith(
        netraWorkerUrl: 'https://ntr-1.test.workers.dev',
        netraSubPath: 'abc123',
      );
      final links = await fetcher(fake).fetchPanelConfigs(account, 'NTR');
      expect(links.length, 2);
      expect(links[0].$1, 'Test-One');
      expect(links[1].$1, 'Test-Two');
      // Camouflage: sni/host values equal case-insensitively.
      for (final (_, uri) in links) {
        expect(uri.toLowerCase(), contains('sni=host.example'));
      }
      expect(fake.calls.length, 1);
    });

    test('raw (non-base64) body parses', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          PanelFetchResponse(status: 200, body: '$_vless\n'));
      final account = _account().copyWith(
        netraWorkerUrl: 'https://ntr-1.test.workers.dev/',
        netraSubPath: 'abc123',
      );
      final links = await fetcher(fake).fetchPanelConfigs(account, 'ntr');
      expect(links.length, 1);
      expect(links[0].$1, 'Test-One');
    });

    test('empty subscription throws after 4 attempts', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          PanelFetchResponse(status: 200, body: _b64('nothing here\n')));
      final account = _account().copyWith(
        netraWorkerUrl: 'https://ntr-1.test.workers.dev',
        netraSubPath: 'abc123',
      );
      await expectLater(
        fetcher(fake).fetchPanelConfigs(account, 'NTR'),
        throwsA(isA<StateError>()),
      );
      expect(fake.calls.length, 4);
    });

    test('HTTP 500 throws after 4 attempts', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          const PanelFetchResponse(status: 500, body: 'boom'));
      final account = _account().copyWith(
        netraWorkerUrl: 'https://ntr-1.test.workers.dev',
        netraSubPath: 'abc123',
      );
      await expectLater(
        fetcher(fake).fetchPanelConfigs(account, 'NTR'),
        throwsA(isA<StateError>()),
      );
      expect(fake.calls.length, 4);
    });

    test('not installed throws without any HTTP call', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          const PanelFetchResponse(status: 200, body: ''));
      await expectLater(
        fetcher(fake).fetchPanelConfigs(_account(), 'NTR'),
        throwsA(isA<StateError>()),
      );
      expect(fake.calls, isEmpty);
    });
  });

  group('Gozargah fetch', () {
    const usersBody =
        '{"users":[{"name":"someone","subToken":"tok-other"},'
        '{"name":"mlmvpn-arena","subToken":"tok-arena-1"}]}';

    test('login + find arena user + sub', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async {
        final u = url.toString();
        if (u.endsWith('/goz/api/login')) {
          expect(method, 'POST');
          expect(body, '{"password":"pw-gzg"}');
          return const PanelFetchResponse(
            status: 200,
            body: '{}',
            setCookies: ['session=abc123'],
          );
        }
        if (u.endsWith('/goz/api/users')) {
          expect(headers?['Cookie'], 'session=abc123');
          return const PanelFetchResponse(status: 200, body: usersBody);
        }
        if (u.contains('/sub1/tok-arena-1?app=v2ray')) {
          return PanelFetchResponse(status: 200, body: _b64('$_vless\n'));
        }
        throw StateError('unexpected $method $u');
      });
      final account = _account().copyWith(
        gozargahWorkerUrl: 'https://gzg-1.test.workers.dev',
        gozargahPanelPath: 'goz',
        gozargahSubPath: 'sub1',
        gozargahAdminPassword: 'pw-gzg',
      );
      final links = await fetcher(fake).fetchPanelConfigs(account, 'GZG');
      expect(links.length, 1);
      expect(links[0].$1, 'Test-One');
      expect(
        fake.calls.map((c) => '${c.method} ${c.url}').toList(),
        [
          'POST https://gzg-1.test.workers.dev/goz/api/login',
          'GET https://gzg-1.test.workers.dev/goz/api/users',
          'GET https://gzg-1.test.workers.dev/sub1/tok-arena-1?app=v2ray',
        ],
      );
    });

    test('missing arena user is created, then found', () async {
      var usersCalls = 0;
      final fake = _FakePanelHttp((method, url, {headers, body}) async {
        final u = url.toString();
        if (u.endsWith('/goz/api/login')) {
          return const PanelFetchResponse(
            status: 200,
            body: '{}',
            setCookies: ['session=s1'],
          );
        }
        if (u.endsWith('/goz/api/users') && method == 'GET') {
          usersCalls++;
          if (usersCalls == 1) {
            return const PanelFetchResponse(
              status: 200,
              body: '{"users":[]}',
            );
          }
          return const PanelFetchResponse(status: 200, body: usersBody);
        }
        if (u.endsWith('/goz/api/users') && method == 'POST') {
          expect(body, '{"name":"mlmvpn-arena"}');
          return const PanelFetchResponse(status: 200, body: '{}');
        }
        if (u.contains('/sub1/tok-arena-1?app=v2ray')) {
          return PanelFetchResponse(status: 200, body: '$_trojan\n');
        }
        throw StateError('unexpected $method $u');
      });
      final account = _account().copyWith(
        gozargahWorkerUrl: 'https://gzg-1.test.workers.dev',
        gozargahPanelPath: 'goz',
        gozargahSubPath: 'sub1',
        gozargahAdminPassword: 'pw-gzg',
      );
      final links = await fetcher(fake).fetchPanelConfigs(account, 'GZG');
      expect(links.length, 1);
      expect(links[0].$1, 'Test-Two');
      expect(usersCalls, 2);
    });

    test('login without a session cookie throws after 4 attempts', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          const PanelFetchResponse(status: 200, body: '{}'));
      final account = _account().copyWith(
        gozargahWorkerUrl: 'https://gzg-1.test.workers.dev',
        gozargahPanelPath: 'goz',
        gozargahSubPath: 'sub1',
        gozargahAdminPassword: 'pw-gzg',
      );
      await expectLater(
        fetcher(fake).fetchPanelConfigs(account, 'GZG'),
        throwsA(isA<StateError>()),
      );
      expect(
        fake.calls.where((c) => c.url.toString().endsWith('/goz/api/login')).length,
        4,
      );
    });
  });

  group('Nova fetch', () {
    const uuid = '11111111-2222-3333-4444-555555555555';
    const token = '4d6a44871eb7423a58cf45b36c73f1c9';

    Future<PanelFetchResponse> novaHandler(
      String method,
      Uri url, {
      Map<String, String>? headers,
      String? body,
      String subBody = '',
      String link = '',
    }) async {
      final u = url.toString();
      if (u.endsWith('/login')) {
        expect(method, 'POST');
        expect(headers?['Content-Type'], 'application/x-www-form-urlencoded');
        expect(body, 'password=pw-nva');
        return const PanelFetchResponse(
          status: 200,
          body: '{"success":true}',
          setCookies: ['a=1', 'b=2'],
        );
      }
      if (u.endsWith('/admin/config.json')) {
        expect(headers?['Cookie'], 'a=1; b=2');
        return PanelFetchResponse(
          status: 200,
          body:
              '{"HOST":"abc-nva.test.workers.dev","UUID":"$uuid","LINK":"$link"}',
        );
      }
      if (u.contains('/sub?token=$token&b64')) {
        return PanelFetchResponse(status: 200, body: subBody);
      }
      throw StateError('unexpected $method $u');
    }

    test('login + config + sub token, base64 sub', () async {
      final fake = _FakePanelHttp(
        (method, url, {headers, body}) async => novaHandler(
          method,
          url,
          headers: headers,
          body: body,
          subBody: _b64('$_vless\n$_trojan\n'),
        ),
      );
      final account = _account().copyWith(
        novaWorkerUrl: 'https://nva-1.test.workers.dev',
        novaAdminPassword: 'pw-nva',
      );
      final links = await fetcher(fake).fetchPanelConfigs(account, 'NVA');
      expect(links.map((l) => l.$1).toList(), ['Test-One', 'Test-Two']);
      expect(
        fake.calls
            .map((c) => c.url.toString())
            .any((u) => u.contains('/sub?token=$token&b64')),
        isTrue,
      );
    });

    test('sub body already containing :// is used raw', () async {
      final fake = _FakePanelHttp(
        (method, url, {headers, body}) async => novaHandler(
          method,
          url,
          headers: headers,
          body: body,
          subBody: '$_vless\n',
        ),
      );
      final account = _account().copyWith(
        novaWorkerUrl: 'https://nva-1.test.workers.dev',
        novaAdminPassword: 'pw-nva',
      );
      final links = await fetcher(fake).fetchPanelConfigs(account, 'NVA');
      expect(links.length, 1);
    });

    test('empty sub falls back to the LINK field', () async {
      final fake = _FakePanelHttp(
        (method, url, {headers, body}) async => novaHandler(
          method,
          url,
          headers: headers,
          body: body,
          subBody: _b64('nothing\n'),
          link: _trojan,
        ),
      );
      final account = _account().copyWith(
        novaWorkerUrl: 'https://nva-1.test.workers.dev',
        novaAdminPassword: 'pw-nva',
      );
      final links = await fetcher(fake).fetchPanelConfigs(account, 'NVA');
      expect(links.length, 1);
      expect(links[0].$1, 'Test-Two');
    });

    test('empty sub and empty LINK throws after 4 attempts', () async {
      final fake = _FakePanelHttp(
        (method, url, {headers, body}) async => novaHandler(
          method,
          url,
          headers: headers,
          body: body,
          subBody: _b64('nothing\n'),
        ),
      );
      final account = _account().copyWith(
        novaWorkerUrl: 'https://nva-1.test.workers.dev',
        novaAdminPassword: 'pw-nva',
      );
      await expectLater(
        fetcher(fake).fetchPanelConfigs(account, 'NVA'),
        throwsA(isA<StateError>()),
      );
      expect(fake.calls.length, 4 * 3); // login + config + sub, ×4
    });
  });

  group('Spider fetch', () {
    test('active users only, exact link shape, Bearer auth', () async {
      const uuid = '11111111-2222-3333-4444-555555555555';
      final fake = _FakePanelHttp((method, url, {headers, body}) async {
        expect(method, 'GET');
        expect(url.toString(), 'https://spd-1.test.workers.dev/api/users');
        expect(headers?['Authorization'], 'Bearer tok-spider');
        return PanelFetchResponse(
          status: 200,
          body:
              '{"users":['
              '{"uuid":"$uuid-a","remark":"Alice Smith","limit_bytes":0,"used_bytes":0,"expire":0},'
              '{"uuid":"$uuid-b","remark":"Expired","limit_bytes":0,"used_bytes":0,"expire":${nowSec - 100}},'
              '{"uuid":"$uuid-c","remark":"Capped","limit_bytes":100,"used_bytes":100,"expire":0},'
              '{"uuid":"","remark":"NoUuid","limit_bytes":0,"used_bytes":0,"expire":0}'
              ']}',
        );
      });
      final account = _account().copyWith(
        spiderWorkerUrl: 'https://spd-1.test.workers.dev',
        spiderPanelToken: 'tok-spider',
      );
      final links = await fetcher(fake).fetchPanelConfigs(account, 'SPD');
      expect(links.length, 1);
      expect(links[0].$1, 'Alice Smith');
      expect(
        links[0].$2,
        'vless://$uuid-a@spd-1.test.workers.dev:443?encryption=none'
        '&security=tls&sni=spd-1.test.workers.dev&fp=chrome&type=ws'
        '&host=spd-1.test.workers.dev&path=%2Fws%2F$uuid-a'
        '#Spider-Alice%20Smith',
      );
      expect(fake.calls.length, 1); // donor: no retry for Spider
    });

    test('empty user list returns empty (no throw)', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          const PanelFetchResponse(status: 200, body: '{"users":[]}'));
      final account = _account().copyWith(
        spiderWorkerUrl: 'https://spd-1.test.workers.dev',
        spiderPanelToken: 'tok-spider',
      );
      expect(await fetcher(fake).fetchPanelConfigs(account, 'SPD'), isEmpty);
    });

    test('panel error field is the thrown message', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          const PanelFetchResponse(
            status: 401,
            body: '{"error":"bad token"}',
          ));
      final account = _account().copyWith(
        spiderWorkerUrl: 'https://spd-1.test.workers.dev',
        spiderPanelToken: 'tok-spider',
      );
      await expectLater(
        fetcher(fake).fetchPanelConfigs(account, 'SPD'),
        throwsA(
          isA<StateError>().having((e) => e.message, 'message', 'bad token'),
        ),
      );
    });
  });

  group('unsupported / blocked', () {
    test('ZEU has no deployer and throws', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          const PanelFetchResponse(status: 200, body: ''));
      await expectLater(
        fetcher(fake).fetchPanelConfigs(_account(), 'ZEU'),
        throwsA(isA<StateError>()),
      );
      expect(fake.calls, isEmpty);
    });

    test('unknown code throws', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          const PanelFetchResponse(status: 200, body: ''));
      await expectLater(
        fetcher(fake).fetchPanelConfigs(_account(), 'XXX'),
        throwsA(isA<StateError>()),
      );
    });

    test('gateway fetch is BLOCKED (no GW record in Ember)', () async {
      final fake = _FakePanelHttp((method, url, {headers, body}) async =>
          const PanelFetchResponse(status: 200, body: ''));
      await expectLater(
        fetcher(fake).fetchGatewayConfigs(_account(), 'BPB'),
        throwsA(
          isA<StateError>().having(
            (e) => e.message,
            'message',
            contains('no shared gateway record'),
          ),
        ),
      );
      expect(fake.calls, isEmpty);
    });
  });

  group('groupNodeNameOf', () {
    test('fragment decoded, else host part', () {
      expect(
        groupNodeNameOf('vless://u@h.example:443?x=1#Hello%20World'),
        'Hello World',
      );
      expect(groupNodeNameOf('vless://u@h.example:443?x=1'), 'h.example:443');
      expect(groupNodeNameOf('vless://u@h.example:443'), 'h.example:443');
    });
  });

  group('filePanelGroup', () {
    test('id shapes, names, types, myth title; empty → null', () async {
      final store = CloudGroupStore(storage: MemoryGroupStorage());
      final now = DateTime(2026, 12, 8, 10, 30);
      final group = await filePanelGroup(
        store,
        accountId: 'acc1',
        engine: 'NTR',
        label: 'Netra',
        links: [('Test-One', _vless), ('Test-Two', _trojan)],
        now: now,
        random: Random(7),
      );
      expect(group, isNotNull);
      final stamp = now.millisecondsSinceEpoch;
      expect(group!.id, 'ntr_acc1_$stamp');
      expect(group.accountId, 'acc1');
      expect(group.date, '2026-12-08 10:30');
      expect(mythNames, contains(group.title));
      expect(group.nodes[0].id, 'ntr_acc1_${stamp}_0');
      expect(group.nodes[0].name, 'Netra · Test-One');
      expect(group.nodes[0].type, 'vless');
      expect(group.nodes[0].engineType, 'NTR');
      expect(group.nodes[1].type, 'trojan');
      final stored = await store.load();
      expect(stored.length, 1);

      final none = await filePanelGroup(
        store,
        accountId: 'acc1',
        engine: 'NTR',
        label: 'Netra',
        links: const [],
        now: now,
      );
      expect(none, isNull);
      expect((await store.load()).length, 1);
    });
  });

  group('fileGatewayGroup', () {
    test('replace semantics: a new fetch drops the old group', () async {
      final store = CloudGroupStore(storage: MemoryGroupStorage());
      final first = await fileGatewayGroup(
        store,
        accountId: 'acc1',
        code: 'NVA',
        links: [_vless],
        now: DateTime(2026, 12, 8, 10, 30),
        random: Random(1),
      );
      final second = await fileGatewayGroup(
        store,
        accountId: 'acc1',
        code: 'NVA',
        links: [_vless, _trojan],
        now: DateTime(2026, 12, 8, 10, 31),
        random: Random(2),
      );
      final stored = await store.load();
      expect(stored.length, 1);
      expect(stored.first.id, second.id);
      expect(stored.first.id.startsWith('gw_nva_acc1_'), isTrue);
      expect(stored.first.nodes.length, 2);
      // Nodes are always vless-typed with the code as engineType,
      // even for a trojan:// URI (donor GatewayConfigs.file).
      expect(stored.first.nodes[1].type, 'vless');
      expect(stored.first.nodes[1].engineType, 'NVA');
      expect(stored.first.nodes[0].id, startsWith('gw_nva_acc1_'));
      expect(first.id, isNot(second.id));
      // Another code's group survives the replace.
      await fileGatewayGroup(
        store,
        accountId: 'acc1',
        code: 'SPD',
        links: [_vless],
        now: DateTime(2026, 12, 8, 10, 32),
        random: Random(3),
      );
      expect((await store.load()).length, 2);
    });
  });

  group('gateway link builders (pure, donor GatewayLinks)', () {
    const uuid = '11111111-2222-3333-4444-555555555555';

    test('vlessLink exact shape: query order, ed=2560, alpn', () {
      expect(
        gatewayVlessLink(
          uuid: uuid,
          host: 'gw-1.test.workers.dev',
          wsPath: '/ab12cd34ef56ab78',
          name: 'BPB-gw-1-Domain',
        ),
        'vless://$uuid@gw-1.test.workers.dev:443'
        '?encryption=none&security=tls&type=ws'
        '&host=gw-1.test.workers.dev&sni=gw-1.test.workers.dev'
        '&fp=chrome&alpn=http%2F1.1'
        '&path=%2Fab12cd34ef56ab78%3Fed%3D2560'
        '#BPB-gw-1-Domain',
      );
    });

    test('IPv6 dial address is bracketed', () {
      final link = gatewayVlessLink(
        uuid: uuid,
        host: 'gw-1.test.workers.dev',
        wsPath: '/ab12cd34ef56ab78',
        address: '2a06:98c1:3121::7',
      );
      expect(link, contains('@[2a06:98c1:3121::7]:443?'));
      expect(link, contains('sni=gw-1.test.workers.dev'));
    });

    test('invalid uuid/host/path/port throw', () {
      expect(
        () => gatewayVlessLink(
          uuid: 'nope',
          host: 'gw-1.test.workers.dev',
          wsPath: '/x',
        ),
        throwsA(isA<StateError>()),
      );
      expect(
        () => gatewayVlessLink(
          uuid: uuid,
          host: 'not a host',
          wsPath: '/x',
        ),
        throwsA(isA<StateError>()),
      );
      expect(
        () => gatewayVlessLink(
          uuid: uuid,
          host: 'gw-1.test.workers.dev',
          wsPath: 'no-slash',
        ),
        throwsA(isA<StateError>()),
      );
    });

    test('buildGatewayConfigs: addresses × TLS ports, names, dedupe', () {
      final links = buildGatewayConfigs(
        host: 'gw-1.test.workers.dev',
        uuid: uuid,
        wsPath: '/ab12cd34ef56ab78',
        ports: const [443, 8443, 9999],
        addresses: const [
          GatewayAddress('gw-1.test.workers.dev', 'domain'),
          GatewayAddress('188.114.98.0', 'ipv4'),
          GatewayAddress('www.speedtest.net', 'clean'),
          GatewayAddress('188.114.98.0', 'ipv4'),
        ],
      );
      // 9999 is not a TLS port; the duplicated IPv4 counts once.
      expect(links.length, 3 * 2);
      expect(links[0], contains('#BPB-gw-1-Domain-443'));
      expect(links[1], contains('#BPB-gw-1-Domain-8443'));
      expect(links[2], contains('#BPB-gw-1-IPv4-188.114.98.0-443'));
      expect(links[4], contains('#BPB-gw-1-Clean-www.speedtest.net-443'));
      expect(links[4], contains('@www.speedtest.net:443?'));
    });

    test('buildGatewayConfigs: single port has no port tail', () {
      final links = buildGatewayConfigs(
        host: 'gw-1.test.workers.dev',
        uuid: uuid,
        wsPath: '/ab12cd34ef56ab78',
      );
      expect(links.length, 1);
      expect(links[0], contains('#BPB-gw-1-Domain'));
      expect(links[0], isNot(contains('-443')));
    });
  });
}
