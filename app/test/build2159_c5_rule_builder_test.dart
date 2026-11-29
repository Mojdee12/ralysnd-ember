// Build 2159 (B6+B9) — the visual rule builder's model,
// compiler and JSON round-trip, and the per-rule HTTPS/SVCB
// flag's compiled fragments.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/rule_builder_model.dart';

BuilderRule rule(
  ConditionGroup root, {
  String outbound = 'direct',
  bool blockHttpsSvcb = false,
}) => BuilderRule(
  id: 'r1',
  name: 'test',
  outboundTag: outbound,
  blockHttpsSvcb: blockHttpsSvcb,
  root: root,
);

RuleCondition cond(RuleConditionKind kind, List<String> values) =>
    RuleCondition(kind: kind, values: values);

void main() {
  group('Build 2159 (B6): compiler', () {
    test('AND group merges fields into one field rule', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            logic: GroupLogic.all,
            conditions: [
              cond(RuleConditionKind.domain, ['example.com']),
              cond(RuleConditionKind.port, ['443']),
            ],
          ),
        ),
      );
      expect(result.issues, isEmpty);
      expect(result.rules, [
        {
          'type': 'field',
          'domain': ['example.com'],
          'port': '443',
          'outboundTag': 'direct',
        },
      ]);
    });

    test('OR group emits one rule per branch', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            logic: GroupLogic.any,
            conditions: [
              cond(RuleConditionKind.domain, ['a.com']),
              cond(RuleConditionKind.ip, ['10.0.0.0/8']),
            ],
          ),
          outbound: 'proxy',
        ),
      );
      expect(result.issues, isEmpty);
      expect(result.rules, [
        {
          'type': 'field',
          'domain': ['a.com'],
          'outboundTag': 'proxy',
        },
        {
          'type': 'field',
          'ip': ['10.0.0.0/8'],
          'outboundTag': 'proxy',
        },
      ]);
    });

    test('NOT port compiles to the complement range', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            logic: GroupLogic.all,
            negated: true,
            conditions: [cond(RuleConditionKind.port, ['443'])],
          ),
        ),
      );
      expect(result.issues, isEmpty);
      expect(result.rules, [
        {
          'type': 'field',
          'port': '1-442,444-65535',
          'outboundTag': 'direct',
        },
      ]);
    });

    test('NOT ip compiles to the complement CIDR set', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            logic: GroupLogic.any,
            negated: true,
            conditions: [
              cond(RuleConditionKind.ip, ['10.0.0.0/8']),
            ],
          ),
        ),
      );
      expect(result.issues, isEmpty);
      expect(result.rules, [
        {
          'type': 'field',
          'ip': [
            '0.0.0.0/5',
            '8.0.0.0/7',
            '11.0.0.0/8',
            '12.0.0.0/6',
            '16.0.0.0/4',
            '32.0.0.0/3',
            '64.0.0.0/2',
            '128.0.0.0/1',
          ],
          'outboundTag': 'direct',
        },
      ]);
    });

    test('NOT domain cannot be expressed and is reported, not faked', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            logic: GroupLogic.all,
            negated: true,
            conditions: [
              cond(RuleConditionKind.domain, ['example.com']),
            ],
          ),
        ),
      );
      expect(result.rules, isEmpty);
      expect(result.issues, hasLength(1));
      expect(result.issues.single, contains('NOT domain'));
    });

    test('nested OR inside AND distributes', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            logic: GroupLogic.all,
            conditions: [cond(RuleConditionKind.domain, ['example.com'])],
            groups: [
              ConditionGroup(
                logic: GroupLogic.any,
                conditions: [
                  cond(RuleConditionKind.port, ['80']),
                  cond(RuleConditionKind.port, ['443']),
                ],
              ),
            ],
          ),
        ),
      );
      expect(result.issues, isEmpty);
      expect(result.rules, [
        {
          'type': 'field',
          'domain': ['example.com'],
          'port': '80',
          'outboundTag': 'direct',
        },
        {
          'type': 'field',
          'domain': ['example.com'],
          'port': '443',
          'outboundTag': 'direct',
        },
      ]);
    });

    test('a group nested deeper than one level is dropped with an issue', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            logic: GroupLogic.all,
            groups: [
              ConditionGroup(
                logic: GroupLogic.all,
                groups: [
                  ConditionGroup(
                    conditions: [
                      cond(RuleConditionKind.domain, ['deep.com']),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ),
      );
      expect(result.rules, isEmpty);
      expect(result.issues.join(' '), contains('deeper than one level'));
    });

    test('disabled and empty rules compile to nothing', () {
      final disabled = rule(
        ConditionGroup(
          conditions: [cond(RuleConditionKind.domain, ['a.com'])],
        ),
      )..enabled = false;
      expect(compileBuilderRule(disabled).rules, isEmpty);
      expect(compileBuilderRule(rule(ConditionGroup())).rules, isEmpty);
    });

    test('network and protocol ride in the existing shape', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            conditions: [
              cond(RuleConditionKind.network, ['udp']),
              cond(RuleConditionKind.protocol, ['tls']),
              cond(RuleConditionKind.inboundTag, ['socks']),
            ],
          ),
          outbound: 'block',
        ),
      );
      expect(result.rules, [
        {
          'type': 'field',
          'network': 'udp',
          'protocol': ['tls'],
          'inboundTag': ['socks'],
          'outboundTag': 'block',
        },
      ]);
    });
  });

  group('Build 2159 (B6): JSON round-trip', () {
    test('a rule set survives encode/decode unchanged', () {
      final set = BuilderRuleSet(
        rules: [
          BuilderRule(
            id: 'r1',
            name: 'nested',
            outboundTag: 'proxy',
            blockHttpsSvcb: true,
            root: ConditionGroup(
              logic: GroupLogic.all,
              conditions: [cond(RuleConditionKind.domain, ['example.com'])],
              groups: [
                ConditionGroup(
                  logic: GroupLogic.any,
                  negated: true,
                  conditions: [cond(RuleConditionKind.port, ['443'])],
                ),
              ],
            ),
          ),
          BuilderRule(id: 'r2', name: 'plain'),
        ],
      );
      final decoded = BuilderRuleSet.fromJson(
        jsonDecode(jsonEncode(set.toJson())) as Map<String, dynamic>,
      );
      expect(decoded.rules, set.rules);
      expect(jsonEncode(decoded.toJson()), jsonEncode(set.toJson()));
    });
  });

  group('Build 2159 (B9): HTTPS/SVCB blocking', () {
    test('a flagged rule compiles the EMPTY sing-box DNS fragment', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            conditions: [
              cond(RuleConditionKind.domain, ['example.com', 'full:exact.org']),
            ],
          ),
          blockHttpsSvcb: true,
        ),
      );
      // The routing compile is unchanged by the flag.
      expect(result.rules, [
        {
          'type': 'field',
          'domain': ['example.com', 'full:exact.org'],
          'outboundTag': 'direct',
        },
      ]);
      expect(result.singBoxDnsRules, [
        {
          'domain_suffix': ['example.com'],
          'query_type': [64, 65],
          'action': 'predefined',
          'rcode': 'NOERROR',
          'answer': <dynamic>[],
        },
        {
          'domain': ['exact.org'],
          'query_type': [64, 65],
          'action': 'predefined',
          'rcode': 'NOERROR',
          'answer': <dynamic>[],
        },
      ]);
      // The Xray boundary is stated, never hidden.
      expect(result.issues.join(' '), contains('Xray path'));
    });

    test('an unflagged rule emits no DNS fragment and no gap issue', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            conditions: [cond(RuleConditionKind.domain, ['example.com'])],
          ),
        ),
      );
      expect(result.singBoxDnsRules, isEmpty);
      expect(result.issues, isEmpty);
    });

    test('geosite values are skipped with an issue, not expanded', () {
      final result = compileBuilderRule(
        rule(
          ConditionGroup(
            conditions: [cond(RuleConditionKind.domain, ['geosite:ir'])],
          ),
          blockHttpsSvcb: true,
        ),
      );
      expect(result.singBoxDnsRules, isEmpty);
      expect(result.issues.join(' '), contains('geosite:ir'));
    });
  });
}
