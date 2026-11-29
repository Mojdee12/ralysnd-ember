// Build 2159 (B16) — rule-from-a-log-line extraction over
// real-shaped lines from the tree's log formats.
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/log_rule.dart';
import 'package:firefox_vpn/xray/rule_builder_model.dart';

void main() {
  group('Build 2159 (B16): extraction', () {
    test('dispatcher sniffed-domain line yields the domain', () {
      final target = extractLogTarget(
        '2026/11/29 07:12:03 [Info] [386294736] app/dispatcher: '
        'sniffed domain: www.example.com',
      );
      expect(target, isNotNull);
      expect(target!.domain, 'www.example.com');
      expect(target.ip, isNull);
      expect(target.port, isNull);
    });

    test('outbound tunneling line yields domain, port and network', () {
      final target = extractLogTarget(
        '2026/11/29 07:12:03 [Info] [386294736] proxy/vless/outbound: '
        'tunneling request to tcp:api.example.com:8443 via 203.0.113.7:443',
      );
      expect(target!.domain, 'api.example.com');
      expect(target.port, 8443);
      expect(target.network, 'tcp');
    });

    test('accepted line yields the target IP, not the client address', () {
      final target = extractLogTarget(
        '2026/11/29 07:12:03 127.0.0.1:54321 accepted '
        'udp:203.0.113.9:53 [socks -> direct]',
      );
      expect(target!.ip, '203.0.113.9');
      expect(target.domain, isNull);
      expect(target.port, 53);
      expect(target.network, 'udp');
    });

    test('sing-box inbound line yields domain and port', () {
      final target = extractLogTarget(
        '+0300 2026-11-29 07:12:03 INFO [12345678 0ms] '
        'inbound/mixed[in]: inbound connection to cdn.example.net:443',
      );
      expect(target!.domain, 'cdn.example.net');
      expect(target.port, 443);
    });

    test('a bare connection target parses', () {
      final target = extractLogTarget('example.org:8080');
      expect(target!.domain, 'example.org');
      expect(target.port, 8080);
    });

    test('lines with no target return null', () {
      for (final line in const [
        '',
        '2026/11/29 07:12:03 [Info] core: Xray started',
        '2026/11/29 07:12:03 [Warning] app/dns: failed to '
            'initialize DNS client',
        'proxy/socks: listening on 127.0.0.1:10808',
        'a perfectly ordinary sentence with no target at all',
      ]) {
        expect(extractLogTarget(line), isNull, reason: line);
        expect(draftRuleFromLogLine(line), isNull, reason: line);
      }
    });
  });

  group('Build 2159 (B16): draft rule', () {
    test('a sniffed line drafts a domain-only builder rule', () {
      final draft = draftRuleFromLogLine(
        '2026/11/29 07:12:03 [Info] [386294736] app/dispatcher: '
        'sniffed domain: www.example.com',
      );
      expect(draft, isNotNull);
      final result = compileBuilderRule(draft!);
      expect(result.rules, [
        {
          'type': 'field',
          'domain': ['www.example.com'],
          'outboundTag': 'direct',
        },
      ]);
    });

    test('a tunneling line drafts domain + port + network conditions', () {
      final draft = draftRuleFromLogLine(
        '2026/11/29 07:12:03 [Info] [386294736] proxy/vless/outbound: '
        'tunneling request to tcp:api.example.com:8443 via 203.0.113.7:443',
        outboundTag: 'proxy',
      );
      final kinds = [
        for (final c in draft!.root.conditions) c.kind,
      ];
      expect(kinds, [
        RuleConditionKind.domain,
        RuleConditionKind.port,
        RuleConditionKind.network,
      ]);
      final result = compileBuilderRule(draft);
      expect(result.rules, [
        {
          'type': 'field',
          'domain': ['api.example.com'],
          'port': '8443',
          'network': 'tcp',
          'outboundTag': 'proxy',
        },
      ]);
    });

    test('an IP line drafts an ip condition', () {
      final draft = draftRuleFromLogLine(
        '2026/11/29 07:12:03 127.0.0.1:54321 accepted '
        'udp:203.0.113.9:53 [socks -> direct]',
      );
      final result = compileBuilderRule(draft!);
      expect(result.rules.single['ip'], ['203.0.113.9']);
      expect(result.rules.single.containsKey('domain'), isFalse);
    });
  });
}
