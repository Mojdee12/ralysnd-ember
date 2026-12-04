// Build 2159 (B7/B8) — workstream C6, config-builder
// feature cluster (Scope B). Evidence for:
//  - B7 balancer_pool.dart: the pool-health state machine
//    (fail → suspect → next selection skips; fail×N in the
//    window → quarantine + problem address; reserve
//    promotion; sticky re-home recorded; recovery after
//    the window) and the fragment compiler's shape, matched
//    against the tree's existing balancer emission
//    (observatory + leastPing, config_builder.dart:2485+).
//  - B8 effective_json.dart: field-level diff (added /
//    changed / nested / removed), reason labelling for the
//    top builder transforms, 'builder output' for unknown
//    changes, empty diff for identical inputs — plus an
//    end-to-end pass over a REAL buildTunnelConfig output,
//    proving the effective config is obtainable without
//    connecting (the build 2149 diagnostics route).
//  - B8 effective_json_page.dart: renders, and the
//    Effective/Original switch swaps the JSON pane.

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/effective_json_page.dart';
import 'package:firefox_vpn/xray/balancer_pool.dart';
import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/effective_json.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

BalancerPool _pool({int threshold = 3}) => BalancerPool(
  const BalancerPoolDefinition(
    memberIds: ['a', 'b'],
    reserveIds: ['r'],
  ),
  nodes: const [
    PoolNode(id: 'a', address: 'a.example.com:443'),
    PoolNode(id: 'b', address: 'b.example.com:443'),
    PoolNode(id: 'r', address: 'r.example.com:443'),
  ],
  failureThreshold: threshold,
  failureWindow: const Duration(seconds: 60),
  quarantineDuration: const Duration(minutes: 2),
);

// HARNESS UPDATED by build 2167 (WS4): EffectiveJsonPage
// reads AppLocalizations now, so the widget harness below
// carries the same localization delegates and supported
// locales the production app wires in lib/ui/app.dart —
// without them AppLocalizations.of throws and the page
// renders empty.
const _l10nDelegates = [
  AppLocalizations.delegate,
  GlobalMaterialLocalizations.delegate,
  GlobalWidgetsLocalizations.delegate,
  GlobalCupertinoLocalizations.delegate,
];

void main() {
  group('Build 2159 (B7): pool-health state machine', () {
    test('a failure marks the node suspect and the next selection skips it', () {
      final pool = _pool();
      pool.recordProbe('a', success: true, latencyMs: 50, nowMs: 0);
      pool.recordProbe('b', success: true, latencyMs: 80, nowMs: 0);
      expect(pool.select(nowMs: 1), 'a'); // lowest latency while both live
      pool.recordProbe('a', success: false, nowMs: 2);
      final snap = pool.snapshot(nowMs: 3);
      expect(snap.states['a'], PoolNodeState.suspect);
      expect(pool.select(nowMs: 3), 'b'); // immediate retry via another slot
    });

    test('fail xN inside the window quarantines and marks the address', () {
      final pool = _pool();
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('a', success: false, nowMs: i * 1000);
      }
      final snap = pool.snapshot(nowMs: 3000);
      expect(snap.states['a'], PoolNodeState.quarantined);
      expect(snap.quarantinedNodeIds, ['a']);
      expect(snap.problemAddresses, ['a.example.com:443']);
      expect(pool.select(nowMs: 3000), 'b');
    });

    test('failures spread beyond the window never reach quarantine', () {
      final pool = _pool();
      pool.recordProbe('a', success: false, nowMs: 0);
      pool.recordProbe('a', success: false, nowMs: 61000);
      pool.recordProbe('a', success: false, nowMs: 62000);
      final snap = pool.snapshot(nowMs: 63000);
      expect(snap.states['a'], PoolNodeState.suspect);
      expect(snap.quarantinedNodeIds, isEmpty);
    });

    test('a dead member is replaced by a live reserve', () {
      final pool = _pool();
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('a', success: false, nowMs: i * 1000);
      }
      final snap = pool.snapshot(nowMs: 3000);
      expect(snap.promotedReserveIds, ['r']);
      expect(snap.reserveIds, isEmpty);
      expect(snap.activeMemberIds, ['a', 'b', 'r']);
      expect(snap.needsRebuild, isTrue);
      pool.acknowledgeRebuild();
      expect(pool.snapshot(nowMs: 3001).needsRebuild, isFalse);
    });

    test('sticky keys are re-homed when their node dies, and it is recorded', () {
      final pool = _pool();
      pool.recordProbe('a', success: true, latencyMs: 40, nowMs: 0);
      pool.recordProbe('b', success: true, latencyMs: 90, nowMs: 0);
      pool.assignSticky('example.com', 'a');
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('a', success: false, nowMs: 1000 + i * 1000);
      }
      final snap = pool.snapshot(nowMs: 4000);
      expect(snap.stickyAssignments['example.com'], 'b');
      expect(snap.stickyMoves, hasLength(1));
      final move = snap.stickyMoves.single;
      expect(move.key, 'example.com');
      expect(move.fromNodeId, 'a');
      expect(move.toNodeId, 'b');
      expect(move.reason, contains('quarantined'));
      // And selection honours the new home.
      expect(pool.select(stickyKey: 'example.com', nowMs: 4000), 'b');
    });

    test('recovery: quarantine expiry returns suspect, a success clears it', () {
      final pool = _pool();
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('a', success: false, nowMs: i * 1000);
      }
      expect(
        pool.snapshot(nowMs: 3000).states['a'],
        PoolNodeState.quarantined,
      );
      // Two minutes later the quarantine has expired.
      final after = pool.snapshot(nowMs: 3000 + 120000);
      expect(after.states['a'], PoolNodeState.suspect);
      pool.recordProbe('a', success: true, latencyMs: 30, nowMs: 123001);
      expect(pool.snapshot(nowMs: 123002).states['a'], PoolNodeState.live);
      expect(pool.select(nowMs: 123002), 'a');
    });

    test('a successful probe revives a quarantined node at once', () {
      final pool = _pool();
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('b', success: false, nowMs: i * 1000);
      }
      pool.recordProbe('b', success: true, latencyMs: 20, nowMs: 5000);
      expect(pool.snapshot(nowMs: 5001).states['b'], PoolNodeState.live);
      expect(pool.snapshot(nowMs: 5001).problemAddresses, isEmpty);
    });
  });

  group('Build 2159 (B7): balancer fragment compiler', () {
    Map<String, Map<String, dynamic>> outbounds() => {
      'a': {'tag': 'proxy', 'protocol': 'vless', 'settings': {}},
      'b': {'tag': 'proxy', 'protocol': 'trojan', 'settings': {}},
      'r': {'tag': 'proxy', 'protocol': 'vmess', 'settings': {}},
    };

    test('fragment matches the tree balancer shape (observatory + leastPing)', () {
      final frag = compileBalancerFragment(
        const BalancerPoolDefinition(memberIds: ['a', 'b'], reserveIds: ['r']),
        outboundsByProfileId: outbounds(),
      );
      final observatory = frag['observatory'] as Map;
      expect(observatory['subjectSelector'], ['proxy-']);
      expect(observatory['probeURL'], 'https://www.google.com/generate_204');
      expect(observatory['probeInterval'], '30s');
      final routing = frag['routing'] as Map;
      final balancers = routing['balancers'] as List;
      expect(balancers.single['tag'], 'proxy-balancer');
      expect(balancers.single['selector'], ['proxy-']);
      expect(balancers.single['strategy'], {'type': 'leastPing'});
      final rules = routing['rules'] as List;
      expect(rules.single['balancerTag'], 'proxy-balancer');
      // Members re-tagged proxy-N; the unpromoted reserve is NOT emitted.
      final outs = frag['outbounds'] as List;
      expect(outs[0]['tag'], 'proxy-0');
      expect(outs[1]['tag'], 'proxy-1');
      expect(outs.map((o) => o['tag']), ['proxy-0', 'proxy-1', 'direct', 'block']);
    });

    test('snapshot-aware compile drops the quarantined and seats the reserve', () {
      final pool = _pool();
      for (var i = 0; i < 3; i++) {
        pool.recordProbe('a', success: false, nowMs: i * 1000);
      }
      final frag = compileBalancerFragment(
        pool.definition,
        outboundsByProfileId: outbounds(),
        snapshot: pool.snapshot(nowMs: 3000),
      );
      final outs = frag['outbounds'] as List;
      // b and the promoted reserve r form the pool now.
      expect(outs[0]['protocol'], 'trojan');
      expect(outs[1]['protocol'], 'vmess');
      expect(outs[0]['tag'], 'proxy-0');
      expect(outs[1]['tag'], 'proxy-1');
    });

    test('fewer than two servable members throws, like the builder', () {
      expect(
        () => compileBalancerFragment(
          const BalancerPoolDefinition(memberIds: ['a', 'b']),
          outboundsByProfileId: {
            'a': {'tag': 'proxy', 'protocol': 'vless'},
          },
        ),
        throwsStateError,
      );
    });
  });

  group('Build 2159 (B8): effective JSON diff', () {
    test('identical inputs produce an empty diff', () {
      final value = {
        'a': 1,
        'b': {'c': [1, 2, {'d': 'x'}]},
      };
      expect(diffEffectiveJson(value, value), isEmpty);
      expect(
        diffEffectiveJson(value, {
          'b': {'c': [1, 2, {'d': 'x'}]},
          'a': 1,
        }),
        isEmpty,
      );
    });

    test('added, changed, nested and removed fields are all reported', () {
      final original = {
        'address': 'a.example.com',
        'port': 443,
        'legacy': true,
        'streamSettings': {
          'network': 'tcp',
          'tlsSettings': {'serverName': 'a.example.com'},
        },
      };
      final effective = {
        'address': 'a.example.com',
        'port': 8443,
        'streamSettings': {
          'network': 'tcp',
          'security': 'tls',
          'tlsSettings': {'serverName': 'cdn.example.com'},
        },
        'mux': {'enabled': true, 'concurrency': 8},
      };
      final changes = diffEffectiveJson(original, effective);
      EffectiveChange at(String path) =>
          changes.singleWhere((c) => c.path == path);
      expect(at('port').kind, EffectiveChangeKind.changed);
      expect(at('port').from, 443);
      expect(at('port').to, 8443);
      expect(at('legacy').kind, EffectiveChangeKind.removed);
      expect(at('mux').kind, EffectiveChangeKind.added);
      expect(
        at('streamSettings.tlsSettings.serverName').kind,
        EffectiveChangeKind.changed,
      );
      expect(at('streamSettings.tlsSettings.serverName').to, 'cdn.example.com');
      expect(at('streamSettings.security').kind, EffectiveChangeKind.added);
    });

    test('top transforms carry their reasons; unknown changes do not invent one', () {
      // Parent containers exist on BOTH sides so the walk
      // descends to the transform paths (a wholly added
      // subtree is reported once, at its root — see the
      // differ's contract).
      final changes = diffEffectiveJson(
        {
          'name': 'n',
          'routing': <String, dynamic>{},
          'inbounds': [<String, dynamic>{}],
          'outbounds': [
            {
              'streamSettings': {'sockopt': <String, dynamic>{}},
            },
            {
              'streamSettings': {'sockopt': <String, dynamic>{}},
            },
          ],
        },
        {
          'name': 'n',
          'dns': {'servers': ['https://cloudflare-dns.com/dns-query']},
          'stats': <String, dynamic>{},
          'observatory': {'subjectSelector': ['proxy-']},
          'routing': {
            'balancers': [
              {'tag': 'proxy-balancer'},
            ],
          },
          'inbounds': [
            {'sniffing': {'enabled': true}},
          ],
          'outbounds': [
            {
              'mux': {'enabled': true},
              'streamSettings': {
                'network': 'ws',
                'sockopt': {'dialerProxy': 'frag'},
              },
            },
            {
              'streamSettings': {
                'sockopt': {'dialerProxy': 'psiphon-underlay'},
              },
            },
          ],
          'somethingUnknown': 42,
        },
      );
      String reasonAt(String path) =>
          changes.singleWhere((c) => c.path == path).reason;
      expect(reasonAt('dns'), reasonDnsInjection);
      expect(reasonAt('stats'), reasonStats);
      expect(reasonAt('observatory'), reasonBalancerWrap);
      expect(reasonAt('routing.balancers'), reasonBalancerWrap);
      expect(reasonAt('inbounds[0].sniffing'), reasonSniffing);
      expect(reasonAt('outbounds[0].mux'), reasonMux);
      expect(
        reasonAt('outbounds[0].streamSettings.sockopt.dialerProxy'),
        reasonFragment,
      );
      expect(
        reasonAt('outbounds[1].streamSettings.sockopt.dialerProxy'),
        reasonUnderlayChain,
      );
      expect(reasonAt('somethingUnknown'), reasonBuilderOutput);
      // A nested stream-settings change is stream completion.
      final streamChange = diffEffectiveJson(
        {'streamSettings': {'network': 'tcp'}},
        {'streamSettings': {'network': 'ws', 'wsSettings': {'path': '/'}}},
      );
      expect(
        streamChange.singleWhere((c) => c.path == 'streamSettings.network').reason,
        reasonStreamSettings,
      );
    });

    test('end-to-end over a real generated config, without connecting', () {
      final profile = Profile(
        id: 'p1',
        name: 'Node 1',
        protocol: Protocol.vless,
        address: 'a.example.com',
        port: 443,
        uuidOrPassword: '00000000-0000-0000-0000-000000000001',
        network: 'ws',
        path: '/ws',
        security: 'tls',
        sni: 'cdn.example.com',
      );
      final settings = XraySettings();
      // The pure builder call — the exact route the build
      // 2149 diagnostics use in profile_editor.dart.
      final effective = decodeEffectiveConfig(
        buildTunnelConfig(profile, settings),
      );
      expect(effective, isNotNull);
      final outbound = effectiveOutboundOf(effective!);
      expect(outbound, isNotNull);
      expect(outbound!['tag'], 'proxy');
      expect(outbound['protocol'], 'vless');
      final changes = diffEffectiveJson(profile.toJson(), effective);
      expect(changes, isNotEmpty);
      // The injected DNS section is labelled as such.
      expect(
        changes.singleWhere((c) => c.path == 'dns').reason,
        reasonDnsInjection,
      );
      // The generated stats section is labelled as such.
      expect(
        changes.singleWhere((c) => c.path == 'stats').reason,
        reasonStats,
      );
    });

    test('decodeEffectiveConfig never throws on bad input', () {
      expect(decodeEffectiveConfig('not json'), isNull);
      expect(decodeEffectiveConfig('[1,2]'), isNull);
    });
  });

  group('Build 2159 (B8): effective JSON page', () {
    testWidgets('renders the change list and switches Effective/Original', (
      tester,
    ) async {
      final profile = Profile(
        id: 'p1',
        name: 'Node 1',
        protocol: Protocol.vless,
        address: 'a.example.com',
      );
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: _l10nDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: EffectiveJsonPage(
            profile: profile,
            effectiveConfig: const {
              'log': {'loglevel': 'warning'},
              'dns': {'servers': ['8.8.8.8']},
              'outbounds': [
                {'tag': 'proxy', 'protocol': 'vless'},
              ],
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Effective JSON'), findsOneWidget);
      expect(find.text('Effective'), findsOneWidget);
      expect(find.text('Original'), findsOneWidget);
      // Change list above the JSON: the DNS injection is
      // listed (scroll it into view — the list is lazy).
      await tester.scrollUntilVisible(find.text('dns'), 120);
      await tester.pumpAndSettle();
      expect(find.text('dns'), findsWidgets);
      expect(find.text('reason: $reasonDnsInjection'), findsOneWidget);
      // Effective JSON pane: scroll its heading into view,
      // then read the JSON straight off the SelectableText.
      await tester.scrollUntilVisible(find.text('Effective config'), 200);
      await tester.pumpAndSettle();
      final effectiveJson = tester
          .widget<SelectableText>(find.byType(SelectableText))
          .data!;
      expect(effectiveJson, contains('"loglevel": "warning"'));
      expect(effectiveJson, contains('"dns"'));
      // Switch to Original: jump back to the top first so
      // the chip is built and tappable, then tap it.
      tester
          .state<ScrollableState>(find.byType(Scrollable).first)
          .position
          .jumpTo(0);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Original'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('Stored profile JSON'),
        200,
      );
      await tester.pumpAndSettle();
      expect(find.text('Stored profile JSON'), findsOneWidget);
      final originalJson = tester
          .widget<SelectableText>(find.byType(SelectableText))
          .data!;
      expect(originalJson, contains('"uuidOrPassword"'));
      expect(originalJson, isNot(contains('"loglevel"')));
    });
  });
}
