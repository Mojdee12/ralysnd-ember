/// Build 2159 (B3/B14/B4) — workstream C8: subscription /
/// import feature cluster (Scope B). New modules only:
/// lib/xray/sub_fetch.dart (B3), lib/xray/sub_preresolve.dart
/// (B14), lib/xray/ruleset_import.dart (B4). All features
/// DEFAULT OFF behind the wiring spec's settings gates.
import 'dart:async';
import 'dart:io';

import 'package:firefox_vpn/xray/ruleset_import.dart';
import 'package:firefox_vpn/xray/sub_fetch.dart' as b3;
import 'package:firefox_vpn/xray/sub_fetcher.dart';
import 'package:firefox_vpn/xray/sub_preresolve.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:flutter_test/flutter_test.dart';

Profile prof(
  String id,
  Protocol protocol, {
  String address = 'example.com',
  int port = 443,
  String network = 'tcp',
  String security = '',
  String sni = '',
  String host = '',
}) => Profile(
  id: id,
  name: id,
  protocol: protocol,
  address: address,
  port: port,
  network: network,
  security: security,
  sni: sni,
  host: host,
);

void main() {
  group('Build 2159 (B3): failure classifier table', () {
    test('DNS socket failure → dns reason', () {
      final e = b3.explainSubFailure(
        const SocketException('Failed host lookup: panel.example.com'),
        host: 'panel.example.com',
      );
      expect(e.reason, b3.SubFailReason.dns);
      expect(e.headline, contains('could not be found'));
      expect(e.advice, contains('Custom DNS hosts'));
    });

    test('generic socket failure → unreachable, tunnel advice', () {
      final e = b3.explainSubFailure(
        const SocketException('Connection refused'),
        host: 'panel.example.com',
      );
      expect(e.reason, b3.SubFailReason.unreachable);
      expect(e.headline, contains('could not be reached'));
      expect(e.advice, contains('resilient download'));
    });

    test('TLS handshake failure → certificate reason', () {
      final e = b3.explainSubFailure(
        const HandshakeException('CERTIFICATE_VERIFY_FAILED'),
        host: 'panel.example.com',
      );
      expect(e.reason, b3.SubFailReason.certificate);
      expect(e.advice, contains('trust this certificate'));
    });

    test('timeout → timeout reason', () {
      final e = b3.explainSubFailure(
        TimeoutException('slow'),
        host: 'panel.example.com',
      );
      expect(e.reason, b3.SubFailReason.timeout);
    });

    test('typed HTTP 403 → client-error reason (link words)', () {
      final e = b3.explainSubFailure(
        const SubFetchException(
          kind: SubFetchErrorKind.http,
          message: 'The server answered HTTP 403 for panel.example.com',
          statusCode: 403,
        ),
        host: 'panel.example.com',
      );
      expect(e.reason, b3.SubFailReason.httpClientError);
      expect(e.headline, contains('403'));
      expect(e.advice, contains('fresh subscription link'));
    });

    test('typed HTTP 503 → server-error reason', () {
      final e = b3.explainSubFailure(
        const SubFetchException(
          kind: SubFetchErrorKind.http,
          message: 'The server answered HTTP 503',
          statusCode: 503,
        ),
      );
      expect(e.reason, b3.SubFailReason.httpServerError);
      expect(e.advice, contains('Wait a little'));
    });

    test('typed format failure → unreadable body', () {
      final e = b3.explainSubFailure(
        const SubFetchException(
          kind: SubFetchErrorKind.format,
          message: 'The server returned a web page',
        ),
      );
      expect(e.reason, b3.SubFailReason.unreadableBody);
      expect(e.technical, contains('web page'));
    });

    test('typed invalid URL → invalidUrl reason', () {
      final e = b3.explainSubFailure(
        const SubFetchException(
          kind: SubFetchErrorKind.invalidUrl,
          message: 'That is not a subscription URL',
        ),
      );
      expect(e.reason, b3.SubFailReason.invalidUrl);
    });

    test('HttpException → unreachable via the 2050 classifier', () {
      final e = b3.explainSubFailure(
        const HttpException('Proxy failed'),
        host: 'panel.example.com',
      );
      expect(e.reason, b3.SubFailReason.unreachable);
    });
  });

  group('Build 2159 (B3): resilient wrapper fallback order', () {
    SubscriptionFetcher failing(String msg) =>
        (
          String url, {
          String certPin = '',
          String hwid = '',
          Map<String, String> headers = const {},
          String fallbackUrl = '',
          Map<String, String> hosts = const {},
        }) async => throw SubFetchException(
          kind: SubFetchErrorKind.network,
          message: msg,
        );

    SubscriptionFetcher ok() =>
        (
          String url, {
          String certPin = '',
          String hwid = '',
          Map<String, String> headers = const {},
          String fallbackUrl = '',
          Map<String, String> hosts = const {},
        }) async => SubResult(profiles: [prof('p1', Protocol.vless)]);

    test('A fails → B tried and serves', () async {
      var bCalls = 0;
      final bFetcher =
          (
            String url, {
            String certPin = '',
            String hwid = '',
            Map<String, String> headers = const {},
            String fallbackUrl = '',
            Map<String, String> hosts = const {},
          }) async {
            bCalls++;
            return SubResult(profiles: [prof('p1', Protocol.vless)]);
          };
      final out = await b3.fetchSubscriptionResilient(
        'https://panel.example.com/sub/x',
        transports: [
          b3.SubFetchTransport(name: 'direct', fetcher: failing('down')),
          b3.SubFetchTransport(name: 'via-tunnel', fetcher: bFetcher),
        ],
      );
      expect(bCalls, 1);
      expect(out.transportUsed, 'via-tunnel');
      expect(out.attempts.length, 2);
      expect(out.attempts.first.succeeded, isFalse);
      expect(out.attempts.last.succeeded, isTrue);
      expect(out.result.profiles.single.id, 'p1');
    });

    test('A succeeds → B untouched', () async {
      var bCalls = 0;
      final bFetcher =
          (
            String url, {
            String certPin = '',
            String hwid = '',
            Map<String, String> headers = const {},
            String fallbackUrl = '',
            Map<String, String> hosts = const {},
          }) async {
            bCalls++;
            return SubResult(profiles: const []);
          };
      final out = await b3.fetchSubscriptionResilient(
        'https://panel.example.com/sub/x',
        transports: [
          b3.SubFetchTransport(name: 'direct', fetcher: ok()),
          b3.SubFetchTransport(name: 'via-tunnel', fetcher: bFetcher),
        ],
      );
      expect(bCalls, 0);
      expect(out.transportUsed, 'direct');
      expect(out.attempts.length, 1);
    });

    test('all fail → the LAST error is thrown', () async {
      await expectLater(
        b3.fetchSubscriptionResilient(
          'https://panel.example.com/sub/x',
          transports: [
            b3.SubFetchTransport(name: 'direct', fetcher: failing('first')),
            b3.SubFetchTransport(name: 'via-tunnel', fetcher: failing('last')),
          ],
        ),
        throwsA(
          isA<SubFetchException>().having(
            (e) => e.message,
            'message',
            'last',
          ),
        ),
      );
    });

    test('via-tunnel transport fails fast with no tunnel up', () async {
      final t = b3.viaTunnelSubTransport(tunnelSocksPort: () => null);
      await expectLater(
        t.fetcher('https://panel.example.com/sub/x'),
        throwsA(isA<SubFetchException>()),
      );
    });

    test('via-tunnel transport sets and restores the directive', () async {
      String? seenDirective;
      final t = b3.viaTunnelSubTransport(
        tunnelSocksPort: () => 10808,
        fetcher:
            (
              String url, {
              String certPin = '',
              String hwid = '',
              Map<String, String> headers = const {},
              String fallbackUrl = '',
              Map<String, String> hosts = const {},
            }) async {
              seenDirective = subFetchProxyDirective;
              return SubResult(profiles: [prof('p1', Protocol.vless)]);
            },
      );
      await t.fetcher('https://panel.example.com/sub/x');
      expect(seenDirective, 'SOCKS 127.0.0.1:10808');
      expect(subFetchProxyDirective, '');
    });

    test('default transports are direct then via-tunnel', () {
      final ts = b3.defaultResilientTransports(tunnelSocksPort: () => null);
      expect(ts.map((t) => t.name), ['direct', 'via-tunnel']);
    });
  });

  group('Build 2159 (B14): subscription domain pre-resolution', () {
    Future<List<String>> table(String host) async =>
        <String, List<String>>{
          'example.com': ['203.0.113.7'],
          'wg.example.com': ['198.51.100.9'],
        }[host] ??
        const [];

    test('vless+tls: address → IP, empty SNI ← hostname', () async {
      final p = prof('a', Protocol.vless, security: 'tls');
      final out = await preresolveProfiles([p], resolver: table);
      final r = out.profiles.single;
      expect(r.address, '203.0.113.7');
      expect(r.sni, 'example.com');
      expect(p.address, 'example.com', reason: 'input never mutated');
      expect(out.report.resolved, 1);
    });

    test('vless+reality: link SNI kept, address → IP', () async {
      final p = prof(
        'a',
        Protocol.vless,
        security: 'reality',
        sni: 'cdn.example.net',
      );
      final out = await preresolveProfiles([p], resolver: table);
      expect(out.profiles.single.address, '203.0.113.7');
      expect(out.profiles.single.sni, 'cdn.example.net');
    });

    test('vless+reality with empty SNI: SNI ← hostname', () async {
      final p = prof('a', Protocol.vless, security: 'reality');
      final out = await preresolveProfiles([p], resolver: table);
      expect(out.profiles.single.sni, 'example.com');
    });

    test('vmess ws: host header ← hostname when empty', () async {
      final p = prof('a', Protocol.vmess, network: 'ws', security: 'tls');
      final out = await preresolveProfiles([p], resolver: table);
      final r = out.profiles.single;
      expect(r.address, '203.0.113.7');
      expect(r.host, 'example.com');
      expect(r.sni, 'example.com');
    });

    test('vmess ws: link-provided host header kept', () async {
      final p = prof(
        'a',
        Protocol.vmess,
        network: 'ws',
        host: 'front.example.net',
      );
      final out = await preresolveProfiles([p], resolver: table);
      expect(out.profiles.single.host, 'front.example.net');
    });

    test('trojan: SNI ← hostname', () async {
      final p = prof('a', Protocol.trojan, security: 'tls');
      final out = await preresolveProfiles([p], resolver: table);
      expect(out.profiles.single.address, '203.0.113.7');
      expect(out.profiles.single.sni, 'example.com');
    });

    test('shadowsocks: address only, NO SNI change', () async {
      final p = prof('a', Protocol.shadowsocks);
      final out = await preresolveProfiles([p], resolver: table);
      final r = out.profiles.single;
      expect(r.address, '203.0.113.7');
      expect(r.sni, '');
      expect(r.host, '');
    });

    test('wireguard: endpoint host → IP, port untouched', () async {
      final p = prof(
        'a',
        Protocol.wireguard,
        address: 'wg.example.com',
        port: 51820,
      );
      final out = await preresolveProfiles([p], resolver: table);
      final r = out.profiles.single;
      expect(r.address, '198.51.100.9');
      expect(r.port, 51820);
      expect(r.sni, '');
    });

    test('hysteria2: SNI ← hostname (builder falls back to address)', () async {
      final p = prof('a', Protocol.hysteria2);
      final out = await preresolveProfiles([p], resolver: table);
      expect(out.profiles.single.address, '203.0.113.7');
      expect(out.profiles.single.sni, 'example.com');
    });

    test('unresolvable hostname: original kept + note recorded', () async {
      final p = prof('a', Protocol.vless, address: 'dead.example.org');
      final out = await preresolveProfiles([p], resolver: table);
      expect(out.profiles.single, same(p));
      expect(out.report.unresolved, 1);
      expect(out.report.notes.single, contains('dead.example.org'));
    });

    test('IP literal passes through, resolver never called', () async {
      var calls = 0;
      final p = prof('a', Protocol.vless, address: '192.0.2.55');
      final out = await preresolveProfiles(
        [p],
        resolver: (h) async {
          calls++;
          return const ['203.0.113.1'];
        },
      );
      expect(calls, 0);
      expect(out.profiles.single, same(p));
      expect(out.report.alreadyIp, 1);
    });

    test('same hostname resolves once across profiles', () async {
      var calls = 0;
      final out = await preresolveProfiles(
        [prof('a', Protocol.vless), prof('b', Protocol.trojan)],
        resolver: (h) async {
          calls++;
          return const ['203.0.113.7'];
        },
      );
      expect(calls, 1);
      expect(out.report.resolved, 2);
    });
  });

  group('Build 2159 (B4): remote routing rule-set import', () {
    const doc = {
      'name': 'exported',
      'rules': [
        {
          'type': 'field',
          'outboundTag': 'direct',
          'domain': ['geosite:ir', 'example.ir'],
        },
        {
          'type': 'field',
          'outboundTag': 'proxy',
          'domain': ['domain:youtube.com'],
        },
        {'type': 'field', 'outboundTag': 'block', 'domain': ['ads.example.com']},
        {'type': 'field', 'outboundTag': 'direct', 'ip': ['geoip:private']},
        // Skips: ip→proxy, port condition, unknown outbound, mixed.
        {'type': 'field', 'outboundTag': 'proxy', 'ip': ['1.2.3.0/24']},
        {'type': 'field', 'outboundTag': 'direct', 'port': '443', 'domain': ['x.com']},
        {'type': 'field', 'outboundTag': 'freedom', 'domain': ['y.com']},
        {
          'type': 'field',
          'outboundTag': 'direct',
          'domain': ['z.com'],
          'ip': ['5.6.7.8'],
        },
      ],
    };

    test('full document conversion into Ember lists', () {
      final r = convertRulesetDocument(doc);
      expect(r.directDomains, ['geosite:ir', 'example.ir']);
      expect(r.proxyDomains, ['domain:youtube.com']);
      expect(r.blockDomains, ['ads.example.com']);
      expect(r.directIps, ['geoip:private']);
      expect(r.totalEntries, 8);
      expect(r.convertedEntries, 4);
    });

    test('partial-skip accounting: every skip named with a reason', () {
      final r = convertRulesetDocument(doc);
      expect(r.skipped.length, 4);
      expect(r.skipped.map((s) => s.index), [4, 5, 6, 7]);
      expect(r.skipped[0].reason, contains('IP rules can only target direct'));
      expect(r.skipped[1].reason, contains('port'));
      expect(r.skipped[2].reason, contains('freedom'));
      expect(r.skipped[3].reason, contains('mixes domains and IPs'));
    });

    test('bare JSON array accepted', () {
      final r = parseRulesetBody(
        '[{"type":"field","outboundTag":"block","domain":["a.com"]}]',
      );
      expect(r.blockDomains, ['a.com']);
      expect(r.skipped, isEmpty);
    });

    test('routing.rules nesting accepted', () {
      final r = convertRulesetDocument({
        'routing': {
          'rules': [
            {'outboundTag': 'direct', 'domain': ['n.com']},
          ],
        },
      });
      expect(r.directDomains, ['n.com']);
    });

    test('document without a rule list is one named skip', () {
      final r = convertRulesetDocument({'outbounds': []});
      expect(r.isEmpty, isTrue);
      expect(r.skipped.single.index, -1);
    });

    test('non-JSON body throws a user-ready FormatException', () {
      expect(
        () => parseRulesetBody('<html>nope</html>'),
        throwsA(isA<FormatException>()),
      );
    });

    test('remote import goes through the injectable fetcher', () async {
      String? seenUrl;
      final r = await importRemoteRuleset(
        'https://example.com/rules.json',
        fetcher: (url) async {
          seenUrl = url;
          return '[{"outboundTag":"proxy","domain":["p.com"]}]';
        },
      );
      expect(seenUrl, 'https://example.com/rules.json');
      expect(r.proxyDomains, ['p.com']);
    });

    test('applyTo merges into XraySettings lists, de-duplicated', () {
      final s = XraySettings();
      s.customDirectDomains.add('geosite:ir');
      convertRulesetDocument(doc).applyTo(s);
      expect(s.customDirectDomains, ['geosite:ir', 'example.ir']);
      expect(s.customProxyDomains, ['domain:youtube.com']);
      expect(s.customBlockDomains, ['ads.example.com']);
      expect(s.customDirectIps, ['geoip:private']);
    });
  });

  group('Build 2159 (B4): clipboard detector table', () {
    test('rule-set URL → url', () {
      final d = detectRulesetClipboard('https://example.com/rules.json');
      expect(d.kind, RulesetClipboardKind.url);
      expect(d.url, 'https://example.com/rules.json');
    });

    test('inline rules JSON → inlineJson', () {
      final d = detectRulesetClipboard(
        '{"rules":[{"outboundTag":"direct","domain":["a.com"]}]}',
      );
      expect(d.kind, RulesetClipboardKind.inlineJson);
    });

    test('bare-array JSON → inlineJson', () {
      final d = detectRulesetClipboard(
        '[{"outboundTag":"block","domain":["a.com"]}]',
      );
      expect(d.kind, RulesetClipboardKind.inlineJson);
    });

    test('http proxy share link (no path/query) → neither', () {
      final d = detectRulesetClipboard('http://user:pass@1.2.3.4:8080');
      expect(d.kind, RulesetClipboardKind.neither);
    });

    test('share link → neither', () {
      final d = detectRulesetClipboard('vless://uuid@example.com:443#x');
      expect(d.kind, RulesetClipboardKind.neither);
    });

    test('non-rule JSON (single config) → neither', () {
      final d = detectRulesetClipboard('{"outbounds":[{"protocol":"vless"}]}');
      expect(d.kind, RulesetClipboardKind.neither);
    });

    test('plain text / empty → neither', () {
      expect(
        detectRulesetClipboard('hello world').kind,
        RulesetClipboardKind.neither,
      );
      expect(detectRulesetClipboard('').kind, RulesetClipboardKind.neither);
    });
  });
}
