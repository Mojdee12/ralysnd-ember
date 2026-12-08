/// Build 2177 (W-C): combine tests — rewrite cases (vless / trojan
/// / vmess / SS; sni/host preservation incl. already-present
/// params; port default 443; remark rename), combine cross-product
/// counts + names, measure filtering with an injected fake delay
/// function (healthy kept, failed dropped), pick() ordering with
/// fake measurement. Pure-Dart units + the UI-free pipeline with
/// fakes; nothing here touches the platform (SecretStore, the
/// plugin channel) — the pipeline's delay/transfer functions are
/// injected, the stores are the memory backends.
library;

import 'dart:convert';
import 'dart:math' show Random;

import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/cloudflare/clean_ip.dart';
import 'package:firefox_vpn/cloudflare/cloud_groups.dart';
import 'package:firefox_vpn/cloudflare/combine_engine.dart';
import 'package:firefox_vpn/cloudflare/combine_flow.dart';
import 'package:firefox_vpn/net/network_info.dart';

const String _vless =
    'vless://11111111-2222-3333-4444-555555555555@worker.example.com:443'
    '?encryption=none&security=tls&type=ws&path=%2F#Old%20Name';

const String _trojan =
    'trojan://secret@worker.example.com:2053?security=tls#Trojan%20Old';

String _vmessLink(Map<String, dynamic> json) {
  final encoded = base64
      .encode(utf8.encode(jsonEncode(json)))
      .replaceAll('=', '');
  return 'vmess://$encoded#Old';
}

Map<String, dynamic> _vmessJson(String body) {
  final raw = body.substring('vmess://'.length).split('#').first;
  final padded = raw.padRight((raw.length + 3) ~/ 4 * 4, '=');
  return jsonDecode(utf8.decode(base64.decode(padded)))
      as Map<String, dynamic>;
}

String _legacySsLink(String plain) {
  final encoded = base64
      .encode(utf8.encode(plain))
      .replaceAll('=', '');
  return 'ss://$encoded#Old';
}

CloudGroupNode _node(String id, String name, String uri) => CloudGroupNode(
  id: id,
  name: name,
  uri: uri,
  type: uri.startsWith('trojan://') ? 'trojan' : 'vless',
  engineType: 'NTR',
);

CloudGroup _group(String id, List<CloudGroupNode> nodes) => CloudGroup(
  id: id,
  accountId: 'acct1',
  date: '2026-12-08 19:00',
  title: 'Rostam',
  nodes: nodes,
);

void main() {
  group('rewrite (vless/trojan)', () {
    test('swaps the address, keeps the port, preserves the host as sni/host, renames', () {
      final out = rewrite(_vless, '104.16.1.2', 'New Name');
      expect(out.startsWith('vless://11111111-2222-3333-4444-555555555555@104.16.1.2:443'), isTrue);
      expect(out.contains('sni=worker.example.com'), isTrue);
      expect(out.contains('host=worker.example.com'), isTrue);
      expect(out.endsWith('#New%20Name'), isTrue);
      // The original query survives, untouched.
      expect(out.contains('encryption=none'), isTrue);
      expect(out.contains('security=tls'), isTrue);
      expect(out.contains('type=ws'), isTrue);
    });

    test('the answering port wins over the config port', () {
      final out = rewrite(_vless, '104.16.1.2', 'N', port: 2053);
      expect(out.contains('@104.16.1.2:2053'), isTrue);
    });

    test('no port in the config defaults to 443', () {
      const noPort =
          'vless://11111111-2222-3333-4444-555555555555@worker.example.com'
          '?encryption=none#Old';
      final out = rewrite(noPort, '104.16.1.2', 'N');
      expect(out.contains('@104.16.1.2:443'), isTrue);
    });

    test('trojan: same surgery', () {
      final out = rewrite(_trojan, '172.64.9.9', 'T2');
      expect(out.startsWith('trojan://secret@172.64.9.9:2053'), isTrue);
      expect(out.contains('sni=worker.example.com'), isTrue);
      expect(out.contains('host=worker.example.com'), isTrue);
      expect(out.endsWith('#T2'), isTrue);
    });

    test('an existing sni is never overwritten; a missing host is still added', () {
      const withSni =
          'vless://11111111-2222-3333-4444-555555555555@worker.example.com:443'
          '?encryption=none&sni=other.example.com#Old';
      final out = rewrite(withSni, '104.16.1.2', 'N');
      expect(out.contains('sni=other.example.com'), isTrue);
      expect(out.contains('sni=worker.example.com'), isFalse);
      expect(out.contains('host=worker.example.com'), isTrue);
    });

    test('param matching is strict on the name: xhost does not count as host', () {
      const withXhost =
          'vless://11111111-2222-3333-4444-555555555555@worker.example.com:443'
          '?encryption=none&xhost=foo#Old';
      final out = rewrite(withXhost, '104.16.1.2', 'N');
      expect(out.contains('xhost=foo'), isTrue);
      expect(out.contains('host=worker.example.com'), isTrue);
    });

    test('host= in the remark does not count as the query param', () {
      const remarkHost =
          'vless://11111111-2222-3333-4444-555555555555@worker.example.com:443'
          '?encryption=none#myhost%3D1';
      final out = rewrite(remarkHost, '104.16.1.2', 'N');
      expect(out.contains('host=worker.example.com'), isTrue);
    });

    test('an unparseable link comes back unchanged', () {
      expect(rewrite('not a link', '1.2.3.4', 'N'), 'not a link');
      expect(rewrite('vless://no-at-sign', '1.2.3.4', 'N'), 'vless://no-at-sign');
    });
  });

  group('rewriteVmess', () {
    test('add becomes the IP, host/sni fill from the original add, ps renames', () {
      final link = _vmessLink({
        'v': '2',
        'ps': 'old',
        'add': 'worker.example.com',
        'port': '443',
        'id': '11111111-2222-3333-4444-555555555555',
        'aid': '0',
        'net': 'ws',
        'type': 'none',
        'host': '',
        'tls': 'tls',
        'sni': '',
      });
      final out = rewriteVmess(link, '104.16.1.2', 'New Name');
      expect(out, isNotNull);
      final json = _vmessJson(out!);
      expect(json['add'], '104.16.1.2');
      expect(json['port'], '443');
      expect(json['host'], 'worker.example.com');
      expect(json['sni'], 'worker.example.com');
      expect(json['ps'], 'New Name');
      expect(out.endsWith('#New%20Name'), isTrue);
    });

    test('the answering port wins; an existing host/sni is kept', () {
      final link = _vmessLink({
        'v': '2',
        'ps': 'old',
        'add': 'worker.example.com',
        'port': '443',
        'id': '11111111-2222-3333-4444-555555555555',
        'host': 'kept.example.com',
        'sni': 'kept.example.com',
      });
      final out = rewriteVmess(link, '104.16.1.2', 'N', port: 2053);
      expect(out, isNotNull);
      final json = _vmessJson(out!);
      expect(json['port'], '2053');
      expect(json['host'], 'kept.example.com');
      expect(json['sni'], 'kept.example.com');
    });

    test('bad base64 returns null (the caller keeps the original URI)', () {
      expect(rewriteVmess('vmess://!!!not-base64!!!#x', '1.2.3.4', 'N'), isNull);
    });
  });

  group('rewriteLegacyShadowsocks', () {
    test('re-encodes method:password@IP:port and renames', () {
      final link = _legacySsLink('aes-256-gcm:pass@worker.example.com:8388');
      final out = rewriteLegacyShadowsocks(link, '1.2.3.4', 'New');
      expect(out, isNotNull);
      final body = out!.substring('ss://'.length).split('#').first;
      final padded = body.padRight((body.length + 3) ~/ 4 * 4, '=');
      expect(utf8.decode(base64.decode(padded)), 'aes-256-gcm:pass@1.2.3.4:8388');
      expect(out.endsWith('#New'), isTrue);
    });

    test('the answering port wins; no port in the blob defaults to 443', () {
      final withPort = _legacySsLink('aes-256-gcm:pass@h.example.com:8388');
      final out = rewriteLegacyShadowsocks(withPort, '1.2.3.4', 'N', port: 443);
      final body = out!.substring('ss://'.length).split('#').first;
      final padded = body.padRight((body.length + 3) ~/ 4 * 4, '=');
      expect(utf8.decode(base64.decode(padded)), 'aes-256-gcm:pass@1.2.3.4:443');

      final noPort = _legacySsLink('aes-256-gcm:pass@h.example.com');
      final out2 = rewriteLegacyShadowsocks(noPort, '1.2.3.4', 'N');
      final body2 = out2!.substring('ss://'.length).split('#').first;
      final padded2 = body2.padRight((body2.length + 3) ~/ 4 * 4, '=');
      expect(utf8.decode(base64.decode(padded2)), 'aes-256-gcm:pass@1.2.3.4:443');
    });

    test('a SIP002 ss:// link takes the generic path (address swapped)', () {
      const sip002 = 'ss://YWVzLTI1Ni1nY206cGFzcw@worker.example.com:8388#Old';
      final out = rewrite(sip002, '1.2.3.4', 'N');
      expect(out.contains('@1.2.3.4:8388'), isTrue);
      expect(out.contains('sni=worker.example.com'), isTrue);
    });
  });

  group('withParams', () {
    test('sets, replaces and removes query params; the rest is untouched', () {
      final out = withParams(_vless, {
        'sni': 'edge.example.com',
        'encryption': 'none',
        'type': null,
      });
      expect(out.contains('sni=edge.example.com'), isTrue);
      expect(out.contains('type=ws'), isFalse);
      expect(out.contains('security=tls'), isTrue);
      expect(out.endsWith('#Old%20Name'), isTrue);
    });

    test('a value with + is percent-encoded, not read back as a space', () {
      final out = withParams(_vless, {
        'ech': 'cloudflare-ech.com+udp://1.1.1.1',
      });
      expect(out.contains('ech=cloudflare-ech.com%2Budp%3A%2F%2F1.1.1.1'), isTrue);
    });

    test('vmess params edit the JSON', () {
      final link = _vmessLink({
        'v': '2',
        'ps': 'old',
        'add': 'worker.example.com',
        'port': '443',
        'id': 'x',
      });
      final out = withParams(link, {'sni': 'edge.example.com'});
      final json = _vmessJson(out);
      expect(json['sni'], 'edge.example.com');
      expect(json['add'], 'worker.example.com');
    });

    test('other schemes come back unchanged', () {
      expect(withParams('ss://abc#x', {'sni': 'y'}), 'ss://abc#x');
      expect(withParams(_vless, {}), _vless);
    });
  });

  group('combine', () {
    test('full cross product, names "<node> [<ip>]", fresh unique ids', () {
      final nodes = [_node('a', 'Alpha', _vless), _node('b', 'Beta', _trojan)];
      final out = combine(nodes, ['1.1.1.1', '2.2.2.2'], 'Rostam', random: Random(3));
      expect(out.length, 4);
      expect(
        out.map((n) => n.name).toList(),
        ['Alpha [1.1.1.1]', 'Alpha [2.2.2.2]', 'Beta [1.1.1.1]', 'Beta [2.2.2.2]'],
      );
      expect(out.map((n) => n.id).toSet().length, 4);
      expect(out[0].type, 'vless');
      expect(out[0].engineType, 'NTR');
      expect(out[2].type, 'trojan');
      expect(out[0].uri.contains('@1.1.1.1:443'), isTrue);
      expect(out[2].uri.contains('@1.1.1.1:2053'), isTrue);
      // The original host rides as sni/host on every combination.
      expect(out.every((n) => n.uri.contains('sni=worker.example.com')), isTrue);
    });

    test('handshake params ride into the query per IP', () {
      final nodes = [_node('a', 'Alpha', _vless)];
      final out = combine(
        nodes,
        ['1.1.1.1'],
        'Rostam',
        handshakeFor: (node, ip) => {'ech': 'cloudflare-ech.com'},
      );
      expect(out.single.uri.contains('ech=cloudflare-ech.com'), isTrue);
    });
  });

  group('portsOf', () {
    test('most-used first; [443] when nothing is known', () {
      final nodes = [
        _node('a', 'A', _vless), // 443
        _node('b', 'B', _trojan), // 2053
        _node('c', 'C', _vless.replaceAll(':443', ':2053')),
      ];
      expect(portsOf(nodes), [2053, 443]);
      expect(portsOf([]), [443]);
    });
  });

  group('measureHealthy', () {
    test('keeps delay > 0, drops failures, keeps input order', () async {
      final nodes = [
        _node('a', 'A', _vless),
        _node('b', 'B', _trojan),
        // Same shape as A but a distinct URI, so the fake can
        // tell them apart (A and C must not share one).
        _node('c', 'C', _vless.replaceAll(':443', ':8443')),
      ];
      final delays = {'A': 100, 'B': -1, 'C': 50};
      final progress = <int>[];
      final healthy = await measureHealthy(
        nodes,
        delayFor: (uri) async => delays[nodes.firstWhere((n) => n.uri == uri).name] ?? -1,
        onProgress: (done, total) => progress.add(done),
      );
      expect(healthy.map((h) => h.node.name).toList(), ['A', 'C']);
      expect(healthy.map((h) => h.delayMs).toList(), [100, 50]);
      expect(progress, [1, 2, 3]);
    });

    test('a throwing delay function counts as a failure, not a crash', () async {
      final nodes = [_node('a', 'A', _vless)];
      final healthy = await measureHealthy(
        nodes,
        delayFor: (_) async => throw StateError('boom'),
      );
      expect(healthy, isEmpty);
    });
  });

  group('dedupeUris', () {
    test('drops URIs already on the list and duplicates within the batch', () {
      expect(
        dedupeUris(['a', 'b', 'a', 'c'], {'b'}),
        ['a', 'c'],
      );
    });
  });

  group('diagnoseCombine', () {
    test('each branch names the observable condition', () {
      expect(
        diagnoseCombine(baseConfig: '', testedCount: 0, foundCount: 0, combinedCount: 0, healthyCount: 0),
        contains('empty'),
      );
      expect(
        diagnoseCombine(baseConfig: 'not a link', testedCount: 0, foundCount: 0, combinedCount: 0, healthyCount: 0),
        contains('could not be parsed'),
      );
      expect(
        diagnoseCombine(baseConfig: 'vless://u@127.0.0.1:443?encryption=none#x', testedCount: 0, foundCount: 0, combinedCount: 0, healthyCount: 0),
        contains('127.0.0.1'),
      );
      expect(
        diagnoseCombine(baseConfig: _vless, testedCount: 0, foundCount: 0, combinedCount: 0, healthyCount: 0),
        contains('No IP was tested'),
      );
      expect(
        diagnoseCombine(baseConfig: _vless, testedCount: 5, foundCount: 0, combinedCount: 0, healthyCount: 0),
        contains('None of the 5 IPs'),
      );
      expect(
        diagnoseCombine(baseConfig: _vless, testedCount: 5, foundCount: 2, combinedCount: 0, healthyCount: 0),
        contains('no combination could be built'),
      );
      expect(
        diagnoseCombine(baseConfig: _vless, testedCount: 5, foundCount: 2, combinedCount: 4, healthyCount: 0),
        contains('4 combinations were built, but none answered'),
      );
    });
  });

  group('fileCombinedGroup', () {
    test('id cmb_<sourceId>_<stamp>, source title, newest first; null on empty', () async {
      final store = CloudGroupStore(storage: MemoryGroupStorage());
      final source = _group('ntr_acct1_1', [_node('a', 'A', _vless)]);
      final combined = combine(source.nodes, ['1.1.1.1'], 'Rostam', random: Random(1));
      final filed = await fileCombinedGroup(
        store,
        source: source,
        nodes: combined,
        now: DateTime(2026, 12, 8, 19, 30),
      );
      expect(filed, isNotNull);
      expect(filed!.id, startsWith('cmb_ntr_acct1_1_'));
      expect(filed.title, 'Rostam');
      expect(filed.accountId, 'acct1');
      expect(filed.nodes.length, 1);
      final all = await store.load();
      expect(all.first.id, filed.id);
      expect(
        await fileCombinedGroup(store, source: source, nodes: []),
        isNull,
      );
    });
  });

  group('clean_ip', () {
    test('network key is the platform identity (transport + ssid/operator)', () {
      expect(
        cleanIpNetworkKey(const NetworkIdentity(transport: 'wifi', ssid: 'Home')),
        'wifi:Home',
      );
      expect(cleanIpNetworkKey(NetworkIdentity.none), 'none');
      expect(
        cleanIpNetworkKey(const NetworkIdentity(transport: 'mobile', operatorName: 'Irancell')),
        'mobile:Irancell',
      );
    });

    test('candidates put remembered winners first, then fresh range samples, deduped', () {
      final list = cleanIpCandidates(
        remembered: ['104.16.1.2', '104.16.1.2', 'not-an-ip'],
        random: Random(11),
      );
      expect(list.first, '104.16.1.2');
      expect(list.toSet().length, list.length);
      expect(list.every(isCleanIpv4), isTrue);
      expect(list.length, greaterThan(1));
    });

    test('measure: two shots, better kept; failures dropped; fastest first', () async {
      final shots = <String, List<int>>{
        '1.1.1.1': [200, 150],
        '2.2.2.2': [-1, -1],
        '3.3.3.3': [300, -1],
      };
      final results = await measureCleanIps(
        ips: ['1.1.1.1', '2.2.2.2', '3.3.3.3'],
        delayFor: (ip) async => shots[ip]!.removeAt(0),
        concurrency: 2,
      );
      expect(results.map((r) => r.ip).toList(), ['1.1.1.1', '3.3.3.3']);
      expect(results.map((r) => r.delayMs).toList(), [150, 300]);
    });

    test('pick: up to want fastest, remembered per network', () async {
      final store = CleanIpWinnerStore(storage: MemoryCleanIpStorage());
      final picked = await pickCleanIps(
        store: store,
        networkKey: 'wifi:Home',
        delayFor: (_) async => 100,
        want: 2,
        random: Random(7),
      );
      expect(picked.length, 2);
      expect(picked.map((r) => r.delayMs).toList(), [100, 100]);
      // Donor `rememberCleanIps`: ALL measured winners are
      // remembered (capped at 6 per network), not just the `want`
      // that were picked — the next run's candidates start from
      // the full winner list.
      final remembered = await store.remembered('wifi:Home');
      expect(remembered.length, 6);
      expect(
        remembered.take(2).toList(),
        picked.map((r) => r.ip).toList(),
      );
    });

    test('pick: empty when nothing answers, and nothing is remembered', () async {
      final store = CleanIpWinnerStore(storage: MemoryCleanIpStorage());
      final picked = await pickCleanIps(
        store: store,
        networkKey: 'wifi:Home',
        delayFor: (_) async => -1,
        want: 2,
        random: Random(7),
      );
      expect(picked, isEmpty);
      expect(await store.remembered('wifi:Home'), isEmpty);
    });
  });

  group('runCombinePipeline', () {
    test('success: files the combined group and transfers the healthy nodes', () async {
      final groupStore = CloudGroupStore(storage: MemoryGroupStorage());
      final winnerStore = CleanIpWinnerStore(storage: MemoryCleanIpStorage());
      final source = _group('ntr_acct1_1', [
        _node('a', 'Alpha', _vless),
        _node('b', 'Beta', _trojan),
      ]);
      final transferred = <CloudGroupNode>[];
      final outcome = await runCombinePipeline(
        source: source,
        wantIps: 2,
        groupStore: groupStore,
        winnerStore: winnerStore,
        networkKey: 'wifi:Home',
        delayForCleanIp: (_) async => 100,
        delayForCombined: (_) async => 150,
        transfer: (healthy) async {
          transferred.addAll(healthy);
          return healthy.length;
        },
      );
      expect(outcome.status, CombineStatus.done);
      expect(outcome.failureReason, isNull);
      expect(outcome.triedIps, greaterThan(0));
      expect(outcome.cleanIps.length, 2);
      expect(outcome.combinedCount, 4); // 2 nodes x 2 IPs
      expect(outcome.healthy.length, 4);
      expect(outcome.transferred, 4);
      expect(transferred.length, 4);
      expect(outcome.combinedGroup, isNotNull);
      expect(outcome.combinedGroup!.id, startsWith('cmb_ntr_acct1_1_'));
      final all = await groupStore.load();
      expect(all.first.id, outcome.combinedGroup!.id);
      expect(all.first.nodes.length, 4);
    });

    test('no clean IP answers: failed, with the observable reason, nothing filed', () async {
      final groupStore = CloudGroupStore(storage: MemoryGroupStorage());
      final outcome = await runCombinePipeline(
        source: _group('ntr_acct1_1', [_node('a', 'Alpha', _vless)]),
        wantIps: 2,
        groupStore: groupStore,
        winnerStore: CleanIpWinnerStore(storage: MemoryCleanIpStorage()),
        networkKey: 'wifi:Home',
        delayForCleanIp: (_) async => -1,
        delayForCombined: (_) async => 150,
        transfer: (_) async => 0,
      );
      expect(outcome.status, CombineStatus.failed);
      expect(outcome.failureReason, contains('None of the'));
      expect(outcome.combinedGroup, isNull);
      expect(outcome.transferred, 0);
      expect(await groupStore.load(), isEmpty);
    });

    test('combinations built but none answer: failed with that reason', () async {
      final groupStore = CloudGroupStore(storage: MemoryGroupStorage());
      final outcome = await runCombinePipeline(
        source: _group('ntr_acct1_1', [_node('a', 'Alpha', _vless)]),
        wantIps: 1,
        groupStore: groupStore,
        winnerStore: CleanIpWinnerStore(storage: MemoryCleanIpStorage()),
        networkKey: 'wifi:Home',
        delayForCleanIp: (_) async => 100,
        delayForCombined: (_) async => -1,
        transfer: (_) async => 0,
      );
      expect(outcome.status, CombineStatus.failed);
      expect(outcome.failureReason, contains('none answered'));
      expect(await groupStore.load(), isEmpty);
    });

    test('empty group: failed, nothing filed', () async {
      final groupStore = CloudGroupStore(storage: MemoryGroupStorage());
      final outcome = await runCombinePipeline(
        source: _group('ntr_acct1_1', []),
        wantIps: 2,
        groupStore: groupStore,
        winnerStore: CleanIpWinnerStore(storage: MemoryCleanIpStorage()),
        networkKey: 'wifi:Home',
        delayForCleanIp: (_) async => 100,
        delayForCombined: (_) async => 100,
        transfer: (_) async => 0,
      );
      expect(outcome.status, CombineStatus.failed);
      expect(outcome.failureReason, contains('empty'));
      expect(await groupStore.load(), isEmpty);
    });

    test('no network affirmed: failed before any IP is tried', () async {
      var tried = 0;
      final outcome = await runCombinePipeline(
        source: _group('ntr_acct1_1', [_node('a', 'Alpha', _vless)]),
        wantIps: 2,
        groupStore: CloudGroupStore(storage: MemoryGroupStorage()),
        winnerStore: CleanIpWinnerStore(storage: MemoryCleanIpStorage()),
        networkKey: 'none',
        noNetworkCheck: () async => true,
        delayForCleanIp: (_) async {
          tried++;
          return 100;
        },
        delayForCombined: (_) async => 100,
        transfer: (_) async => 0,
      );
      expect(outcome.status, CombineStatus.failed);
      expect(outcome.failureReason, contains('No network'));
      expect(tried, 0);
    });
  });
}
