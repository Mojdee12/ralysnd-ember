// Build 2177 (W-B): Cloud groups UI — Received-configs module +
// group page.
//
// Donor parity pinned here:
// - `scanner/ui/cloud/CloudReceivedModule.kt` — limit 8 + show-all,
//   empty hides the module, node count per row.
// - `scanner/ui/CloudScreens.kt:298-433` — send dedupes by URI,
//   pending drops to 0 after send, delete removes the group only.
// - `scanner/ui/CloudTab.kt:135-170` — send copies with a fresh
//   UUID + group title (via importLinks here); delete never
//   removes already-sent nodes.
//
// Dedupe-rule note (see cloud_group_page.dart): Ember compares a
// reconstructed (protocol, address, port, uuidOrPassword) key, not
// the donor's exact URI string — the query/fragment-gap test below
// pins that documented difference.
import 'dart:math' show Random;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloud_groups.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/cloud_group_page.dart';
import 'package:firefox_vpn/ui/ember/cloud_received_module.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

const _uuid1 = '11111111-1111-1111-1111-111111111111';
const _uuid2 = '22222222-2222-2222-2222-222222222222';
const _uuid3 = '33333333-3333-3333-3333-333333333333';

const _uri1 = 'vless://$_uuid1@node1.example.com:443#Node%20One';
const _uri2 = 'vless://$_uuid2@node2.example.com:443#Node%20Two';
const _uri3 = 'vless://$_uuid3@node3.example.com:443#Node%20Three';

CloudGroupNode _node(String id, String uri) => CloudGroupNode(
  id: id,
  name: groupNodeNameOf(uri),
  uri: uri,
  type: 'vless',
  engineType: 'NTR',
);

CloudGroup _group(
  String id, {
  List<CloudGroupNode>? nodes,
  String title = 'Rostam',
}) => CloudGroup(
  id: id,
  accountId: 'acct1',
  date: '2026-12-08 19:00',
  title: title,
  nodes: nodes ?? [_node('n1', _uri1), _node('n2', _uri2)],
);

CloudAccount _account(String id) => CloudAccount(
  id: id,
  token: 'tok-$id',
  email: '$id@example.com',
  name: 'Account $id',
  accountId: id,
  addedAt: '2026-12-08',
);

Widget _pumpable(Widget child) => MaterialApp(
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: child,
);

void main() {
  group('store round-trip (memory backend)', () {
    test('filePanelGroup files and load returns it, newest first', () async {
      final store = CloudGroupStore(storage: MemoryGroupStorage());
      final filed = await filePanelGroup(
        store,
        accountId: 'acct1',
        engine: 'NTR',
        label: 'Netra',
        links: [('Node One', _uri1), ('Node Two', _uri2)],
        now: DateTime(2026, 12, 8, 19, 0),
        random: _FixedRandom(),
      );
      expect(filed, isNotNull);
      expect(filed!.nodes.length, 2);
      expect(filed.title, 'Rostam');
      final loaded = await store.load();
      expect(loaded.length, 1);
      expect(loaded.single.id, filed.id);
      expect(loaded.single.nodes.map((n) => n.uri), [_uri1, _uri2]);
    });

    test('JSON round-trip preserves nodes; removeGroup drops one', () async {
      final store = CloudGroupStore(storage: MemoryGroupStorage());
      await store.insertGroup(_group('g1'));
      await store.insertGroup(_group('g2', title: 'Kaveh'));
      var loaded = await store.load();
      expect(loaded.map((g) => g.id), ['g2', 'g1']);
      loaded = await store.removeGroup('g2');
      expect(loaded.map((g) => g.id), ['g1']);
      expect(await store.load(), hasLength(1));
    });

    test('gateway fetch replaces the same panel group', () async {
      final store = CloudGroupStore(storage: MemoryGroupStorage());
      await fileGatewayGroup(
        store,
        accountId: 'acct1',
        code: 'NTR',
        links: [_uri1],
        now: DateTime(2026, 12, 8, 19, 0),
      );
      await fileGatewayGroup(
        store,
        accountId: 'acct1',
        code: 'NTR',
        links: [_uri2, _uri3],
        now: DateTime(2026, 12, 8, 19, 5),
      );
      final loaded = await store.load();
      expect(loaded, hasLength(1));
      expect(loaded.single.nodes.map((n) => n.uri), [_uri2, _uri3]);
    });
  });

  group('module row data (count / limit / show-all)', () {
    test('receivedGroupsShown caps at 8 until show-all', () {
      final groups = List.generate(
        10,
        (i) => _group('g$i', title: 'Group $i'),
      );
      expect(receivedGroupsShown(groups, false), hasLength(8));
      expect(receivedGroupsShown(groups, false).first.title, 'Group 0');
      expect(receivedGroupsShown(groups, true), hasLength(10));
      expect(receivedGroupsShown(groups, false).length, receivedGroupsLimit);
    });

    testWidgets('empty groups hide the module', (tester) async {
      await tester.pumpWidget(
        _pumpable(
          Scaffold(
            body: CloudReceivedModule(
              accounts: [_account('acct1')],
              groups: const [],
              onOpenGroup: (_) {},
            ),
          ),
        ),
      );
      expect(find.text('Received configs'), findsNothing);
    });

    testWidgets('10 groups show 8 rows, then all after "All (10)"', (
      tester,
    ) async {
      var opened = '';
      final groups = List.generate(
        10,
        (i) => _group('g$i', title: 'Group $i'),
      );
      await tester.pumpWidget(
        _pumpable(
          Scaffold(
            body: SingleChildScrollView(
              child: CloudReceivedModule(
                accounts: [_account('acct1')],
                groups: groups,
                onOpenGroup: (id) => opened = id,
              ),
            ),
          ),
        ),
      );
      expect(find.text('Received configs · 10'), findsOneWidget);
      expect(find.text('Group 7'), findsOneWidget);
      expect(find.text('Group 8'), findsNothing);
      expect(find.text('All (10)'), findsOneWidget);
      await tester.tap(find.text('All (10)'));
      await tester.pump();
      expect(find.text('Group 8'), findsOneWidget);
      expect(find.text('Group 9'), findsOneWidget);
      expect(find.text('Show less'), findsOneWidget);
      await tester.tap(find.text('Group 3'));
      expect(opened, 'g3');
    });

    testWidgets('row shows panel badge, LTR date and node count', (
      tester,
    ) async {
      await tester.pumpWidget(
        _pumpable(
          Scaffold(
            body: CloudReceivedModule(
              accounts: [_account('acct1')],
              groups: [_group('g1', title: 'Rostam')],
              onOpenGroup: (_) {},
            ),
          ),
        ),
      );
      expect(find.text('Rostam'), findsOneWidget);
      expect(find.text('Netra'), findsOneWidget);
      expect(find.text('2026-12-08 19:00'), findsOneWidget);
      expect(find.text('2'), findsOneWidget);
    });
  });

  group('send dedupe', () {
    test('already-present URI skipped, new ones imported, pending 0', () {
      final xray = XrayController();
      addTearDown(xray.dispose);
      xray.profiles = [
        Profile(
          id: 'existing',
          name: 'Node One',
          protocol: Protocol.vless,
          address: 'node1.example.com',
          port: 443,
          uuidOrPassword: _uuid1,
        ),
      ];
      final group = _group(
        'g1',
        nodes: [_node('n1', _uri1), _node('n2', _uri2), _node('n3', _uri3)],
      );
      expect(pendingCloudGroupNodeCount(group, xray.profiles), 2);
      final result = sendCloudGroupToV2Ray(xray, group);
      expect(result, (sent: 2, alreadyThere: 1, unreadable: 0));
      expect(xray.profiles, hasLength(3));
      expect(pendingCloudGroupNodeCount(group, xray.profiles), 0);
      // A second send sends nothing more.
      final again = sendCloudGroupToV2Ray(xray, group);
      expect(again, (sent: 0, alreadyThere: 3, unreadable: 0));
      expect(xray.profiles, hasLength(3));
    });

    test('same endpoint+uuid with different query dedupes (parity gap)', () {
      final xray = XrayController();
      addTearDown(xray.dispose);
      xray.profiles = [
        Profile(
          id: 'existing',
          name: 'Node One',
          protocol: Protocol.vless,
          address: 'node1.example.com',
          port: 443,
          uuidOrPassword: _uuid1,
          security: 'tls',
        ),
      ];
      // Same uuid@host:port as the stored profile, but a different
      // query string — the donor's exact-URI compare would treat
      // this as a NEW node; the reconstructed key treats it as a
      // duplicate. Pinned here so the gap is visible, not silent.
      final variant =
          'vless://$_uuid1@node1.example.com:443'
          '?encryption=none&security=reality&sni=other.example.com#Other';
      final group = _group('g1', nodes: [_node('n1', variant)]);
      expect(sendCloudGroupToV2Ray(xray, group).alreadyThere, 1);
      expect(xray.profiles, hasLength(1));
    });

    test('unreadable URI is reported, never sent, never crashes', () {
      final xray = XrayController();
      addTearDown(xray.dispose);
      final group = _group(
        'g1',
        nodes: [_node('n1', 'not-a-link'), _node('n2', _uri2)],
      );
      final result = sendCloudGroupToV2Ray(xray, group);
      expect(result, (sent: 1, alreadyThere: 0, unreadable: 1));
      expect(xray.profiles, hasLength(1));
    });
  });

  group('delete semantics', () {
    test('group removed, sent profiles untouched', () async {
      final store = CloudGroupStore(storage: MemoryGroupStorage());
      await store.insertGroup(_group('g1'));
      final xray = XrayController();
      addTearDown(xray.dispose);
      sendCloudGroupToV2Ray(xray, _group('g1'));
      expect(xray.profiles, hasLength(2));
      final remaining = await store.removeGroup('g1');
      expect(remaining, isEmpty);
      expect(xray.profiles, hasLength(2));
    });
  });

  group('copy-all text building', () {
    test('URIs newline-separated, in group order', () {
      final group = _group(
        'g1',
        nodes: [_node('n1', _uri1), _node('n2', _uri2), _node('n3', _uri3)],
      );
      expect(copyAllCloudGroupText(group), '$_uri1\n$_uri2\n$_uri3');
    });

    test('empty group copies nothing', () {
      expect(copyAllCloudGroupText(_group('g1', nodes: [])), '');
    });
  });

  group('group page', () {
    testWidgets('send row reports counts, then shows all-sent', (
      tester,
    ) async {
      final xray = XrayController();
      addTearDown(xray.dispose);
      xray.profiles = [
        Profile(
          id: 'existing',
          name: 'Node One',
          protocol: Protocol.vless,
          address: 'node1.example.com',
          port: 443,
          uuidOrPassword: _uuid1,
        ),
      ];
      final group = _group(
        'g1',
        nodes: [_node('n1', _uri1), _node('n2', _uri2), _node('n3', _uri3)],
      );
      await tester.pumpWidget(_pumpable(Scaffold(body: CloudGroupPage(group: group, xray: xray))));
      expect(
        find.text('Move 2 configs to the connection page'),
        findsOneWidget,
      );
      await tester.tap(find.text('Move 2 configs to the connection page'));
      await tester.pump();
      expect(find.text('2 sent, 1 already there'), findsOneWidget);
      expect(
        find.text('All of them are on the connection page'),
        findsOneWidget,
      );
      expect(xray.profiles, hasLength(3));
    });

    testWidgets('no xray hides send; no onCombine hides combine', (
      tester,
    ) async {
      await tester.pumpWidget(
        _pumpable(Scaffold(body: CloudGroupPage(group: _group('g1')))),
      );
      expect(find.text('Connection page'), findsNothing);
      expect(find.text('Speed boost'), findsNothing);
      expect(find.text('Configs'), findsWidgets);
    });

    testWidgets('onCombine shows the combine row', (tester) async {
      var combined = false;
      await tester.pumpWidget(
        _pumpable(
          Scaffold(
            body: CloudGroupPage(
              group: _group('g1'),
              onCombine: () => combined = true,
            ),
          ),
        ),
      );
      expect(find.text('Combine with a fixed IP'), findsOneWidget);
      await tester.tap(find.text('Combine with a fixed IP'));
      expect(combined, isTrue);
    });

    testWidgets('copy-all copies every URI, one tap each node too', (
      tester,
    ) async {
      var copied = '';
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, (call) async {
            if (call.method == 'Clipboard.setData') {
              copied = (call.arguments as Map)['text'] as String;
            }
            return null;
          });
      addTearDown(
        () => TestDefaultBinaryMessengerBinding
            .instance
            .defaultBinaryMessenger
            .setMockMethodCallHandler(SystemChannels.platform, null),
      );
      final group = _group(
        'g1',
        nodes: [_node('n1', _uri1), _node('n2', _uri2)],
      );
      await tester.pumpWidget(_pumpable(Scaffold(body: CloudGroupPage(group: group))));
      await tester.tap(find.text('Copy all'));
      await tester.pump();
      expect(copied, '$_uri1\n$_uri2');
      expect(find.text('Copied'), findsOneWidget);
    });

    testWidgets('delete needs two taps; second tap removes group only', (
      tester,
    ) async {
      final store = CloudGroupStore(storage: MemoryGroupStorage());
      await store.insertGroup(_group('g1'));
      final xray = XrayController();
      addTearDown(xray.dispose);
      sendCloudGroupToV2Ray(xray, _group('g1'));
      var deleted = false;
      // The page is PUSHED, as CloudflarePage does in the app —
      // a home-page pop would be a no-op, so the delete's pop
      // is only observable on a pushed route.
      await tester.pumpWidget(
        _pumpable(
          Builder(
            builder: (context) {
              WidgetsBinding.instance.addPostFrameCallback((_) {
                Navigator.of(context).push(
                  MaterialPageRoute(
                    builder: (_) => CloudGroupPage(
                      group: _group('g1'),
                      xray: xray,
                      store: store,
                      onDeleted: () => deleted = true,
                    ),
                  ),
                );
              });
              return const Scaffold(body: Text('home'));
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      // The Manage section sits below the fold: scroll it in.
      await tester.scrollUntilVisible(
        find.text('Delete this group'),
        300,
      );
      await tester.pump();
      await tester.tap(find.text('Delete this group'));
      await tester.pump();
      expect(find.text('Are you sure? Tap again to delete'), findsOneWidget);
      expect(find.textContaining('only clears this list'), findsOneWidget);
      expect(await store.load(), hasLength(1));
      await tester.tap(find.text('Are you sure? Tap again to delete'));
      await tester.pumpAndSettle();
      expect(deleted, isTrue);
      expect(find.byType(CloudGroupPage), findsNothing);
      expect(await store.load(), isEmpty);
      expect(xray.profiles, hasLength(2));
    });
  });
}

/// Deterministic random: always picks the first myth name ('Rostam').
class _FixedRandom implements Random {
  @override
  int nextInt(int max) => 0;

  @override
  double nextDouble() => 0;

  @override
  bool nextBool() => false;
}
