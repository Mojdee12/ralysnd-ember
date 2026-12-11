// Build 2176 contract tests — Smart Iran routing (Dart side).
//
// Pure Dart only: the CIDR math (a line-for-line port of the
// donor's IranCidrTest.kt cases), the app-layer decisions, the
// WireGuard transform, the Xray JSON injection, the
// default-OFF law, and the shipped seed's counts. Anything
// that needs the platform (the VPN builder hooks, the live
// Xray injection call sites, the installed-apps channel) is
// out of scope here — those hooks are BLOCKED for this build
// (protected files) and are device/CI proofs, not unit tests.

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/smart_iran/iran_cidr.dart';
import 'package:firefox_vpn/smart_iran/iran_seed.dart';
import 'package:firefox_vpn/smart_iran/smart_iran.dart';
import 'package:firefox_vpn/ui/ember/smart_iran_page.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';

void main() {
  // ---------------------------------------------------------- IranCidr
  // Mirrors the donor's IranCidrTest.kt, case for case.
  group('IranCidr (donor IranCidrTest.kt parity)', () {
    IranV4 v4(String s) => parseIranV4(s)!;

    test('parsing', () {
      expect(v4('2.144.0.0/14').toString(), '2.144.0.0/14');
      expect(v4('5.6.7.8/8').toString(), '5.0.0.0/8'); // host bits masked
      expect(parseIranV4('2001:db8::/32'), isNull);
      expect(parseIranV4('300.1.1.1/8'), isNull);
      final parsed = parseIranCidr(
        '2.144.0.0/14\n# note\n2a01:5ec0::/29\n\nnonsense\n',
      );
      expect(parsed.v4.length, 1);
      expect(parsed.v6.length, 1);
    });

    test('collapseMergesBuddiesAndDropsNested', () {
      final c = collapseIranV4([
        v4('10.0.1.0/24'),
        v4('10.0.0.0/24'),
        v4('10.0.0.128/25'),
      ]);
      expect(c.map((r) => r.toString()).toList(), ['10.0.0.0/23']);
    });

    test('complementCoversEverythingButTheHoles', () {
      final holes = [v4('2.144.0.0/14'), v4('5.0.0.0/8'), v4('100.0.0.0/30')];
      final comp = complementIranV4(holes, 18);
      final total = comp.fold<int>(0, (sum, r) => sum + r.size);
      // The /30 is smaller than /18, so it stays inside the tunnel.
      expect(total, (1 << 32) - (1 << 18) - (1 << 24));
      expect(iranContains(comp, iranIpv4Value('2.145.1.1')!), isFalse);
      expect(iranContains(comp, iranIpv4Value('5.200.0.1')!), isFalse);
      expect(iranContains(comp, iranIpv4Value('100.0.0.1')!), isTrue);
      expect(iranContains(comp, iranIpv4Value('8.8.8.8')!), isTrue);
      // No overlaps: sorted and disjoint.
      for (var i = 0; i + 1 < comp.length; i++) {
        expect(comp[i].end < comp[i + 1].start, isTrue);
      }
    });

    test('keptAddressesStayInside', () {
      final comp = complementIranV4(
        [v4('178.22.0.0/16')],
        18,
        [iranIpv4Value('178.22.122.100')!],
      );
      expect(iranContains(comp, iranIpv4Value('178.22.122.100')!), isTrue);
      expect(comp.fold<int>(0, (sum, r) => sum + r.size), 1 << 32);
    });

    test('blocksAreExact', () {
      final b = iranBlocks(
        iranIpv4Value('10.0.0.1')!,
        iranIpv4Value('10.0.0.6')!,
      );
      expect(b.map((r) => r.toString()).toList(), [
        '10.0.0.1/32',
        '10.0.0.2/31',
        '10.0.0.4/31',
        '10.0.0.6/32',
      ]);
    });

    test('emptyHolesIsTheWholeSpace', () {
      expect(complementIranV4([], 18).map((r) => r.toString()).toList(), [
        '0.0.0.0/0',
      ]);
    });

    test('ipv6 parsing', () {
      expect(parseIranV6('2a01:5ec0::/29')?.toString(), '2a01:5ec0::/29');
      expect(parseIranV6('2.144.0.0/14'), isNull);
      expect(parseIranV6('not an address'), isNull);
    });
  });

  // ---------------------------------------------------------- seed
  group('shipped seed (donor ir_cidr.txt)', () {
    test('counts match the donor build-day list', () {
      final lists = smartIranSeedLists();
      expect(lists.v4.length, kSmartIranSeedV4Count);
      expect(lists.v6.length, kSmartIranSeedV6Count);
      expect(lists.v4.length, 2225);
      expect(lists.v6.length, 714);
      expect(smartIranSeedStats(), (2225, 714));
    });

    test('modern exclusions are 207 IPv4 ranges', () {
      // Donor comment: Android 13+ /19 and larger, 207 ranges,
      // 84% of Iran's addresses.
      final lists = smartIranSeedLists();
      final excluded = smartIranModernExcludedV4(lists.v4);
      expect(excluded.length, 207);
      expect(excluded.every((r) => r.prefix <= 19), isTrue);
      final covered = excluded.fold<int>(0, (s, r) => s + r.size);
      final total = lists.v4.fold<int>(0, (s, r) => s + r.size);
      expect(covered / total, greaterThan(0.8));
    });

    test('legacy complement covers the space minus large holes', () {
      final lists = smartIranSeedLists();
      final routes = smartIranLegacyRoutesV4(lists.v4);
      expect(routes.length, greaterThan(0));
      expect(routes.length, lessThan(400)); // donor: 253 routes at /16
      for (var i = 0; i + 1 < routes.length; i++) {
        expect(routes[i].end < routes[i + 1].start, isTrue);
      }
      // A known Iranian address is NOT in the complement.
      expect(iranContains(routes, iranIpv4Value('2.144.1.1')!), isFalse);
      expect(iranContains(routes, iranIpv4Value('8.8.8.8')!), isTrue);
    });
  });

  // ---------------------------------------------------------- layer 1
  group('app layer (donor SmartIranRoute)', () {
    test('looksIranian follows the ir. convention', () {
      expect(looksIranian('ir.mservices.market'), isTrue);
      expect(looksIranian('com.example.ir'), isTrue);
      expect(looksIranian('com.foo.ir.bar'), isTrue);
      expect(looksIranian('cab.snapp.passenger'), isTrue); // known app
      expect(looksIranian('com.whatsapp'), isFalse);
      expect(looksIranian('com.google.android.gms'), isFalse);
      expect(looksIranian('IR.BANK.APP'), isTrue); // case-insensitive
    });

    test('known apps list is the donor set', () {
      expect(kSmartIranKnownApps.length, 25);
      expect(kSmartIranKnownApps.contains('com.farsitel.bazaar'), isTrue);
      expect(kSmartIranKnownApps.contains('com.digikala'), isTrue);
      expect(kSmartIranKnownApps.contains('mobi.mmdt.ott'), isTrue);
    });

    test('outsideApps: convention + hand-added, minus hand-removed', () {
      final prefs = SmartIranPrefs(store: MemorySmartIranStore());
      prefs.enabled = true;
      final installed = [
        'com.ralysnd.ember',
        'ir.mservices.market',
        'com.whatsapp',
        'com.example.custom',
        'cab.snapp.passenger',
      ];
      expect(prefs.outsideApps(installed, ownPackage: 'com.ralysnd.ember'), [
        'ir.mservices.market',
        'cab.snapp.passenger',
      ]);
      // Hand-add a non-Iranian app; hand-remove an Iranian one.
      prefs.setApp('com.example.custom', true);
      prefs.setApp('cab.snapp.passenger', false);
      expect(prefs.outsideApps(installed, ownPackage: 'com.ralysnd.ember'), [
        'ir.mservices.market',
        'com.example.custom',
      ]);
    });

    test('setApp is a no-op for already-matching membership', () {
      final prefs = SmartIranPrefs(store: MemorySmartIranStore());
      prefs.setApp('ir.mservices.market', true); // Iranian already
      expect(prefs.addedApps, isEmpty);
      expect(prefs.removedApps, isEmpty);
      prefs.setApp('com.whatsapp', false); // non-Iranian already inside
      expect(prefs.addedApps, isEmpty);
      expect(prefs.removedApps, isEmpty);
    });

    test('allowedFilter removes outside apps in INCLUDE mode only', () {
      final prefs = SmartIranPrefs(store: MemorySmartIranStore());
      prefs.enabled = true;
      expect(prefs.allowedFilter(['com.whatsapp', 'ir.mservices.market']), [
        'com.whatsapp',
      ]);
      prefs.enabled = false;
      expect(prefs.allowedFilter(['com.whatsapp', 'ir.mservices.market']), [
        'com.whatsapp',
        'ir.mservices.market',
      ]);
    });
  });

  // ---------------------------------------------------------- prefs
  group('settings document', () {
    test('default is OFF and round-trips', () async {
      final store = MemorySmartIranStore();
      final prefs = SmartIranPrefs(store: store);
      await prefs.load();
      expect(prefs.enabled, isFalse);
      expect(prefs.addedApps, isEmpty);
      expect(prefs.removedApps, isEmpty);
      prefs.enabled = true;
      prefs.setApp('com.example.custom', true);
      await prefs.save();
      final reloaded = SmartIranPrefs(store: store);
      await reloaded.load();
      expect(reloaded.enabled, isTrue);
      expect(reloaded.addedApps, {'com.example.custom'});
    });

    test('damaged store means defaults, never a throw', () async {
      final store = MemorySmartIranStore('not json at all');
      final prefs = SmartIranPrefs(store: store);
      await prefs.load();
      expect(prefs.enabled, isFalse);
    });

    test('missing keys default OFF', () async {
      final store = MemorySmartIranStore('{}');
      final prefs = SmartIranPrefs(store: store);
      await prefs.load();
      expect(prefs.enabled, isFalse);
    });
  });

  // ---------------------------------------------------------- layer 2
  group('WireGuard transform (donor wireGuardAllowedIps)', () {
    const config =
        '[Interface]\nPrivateKey = AAA\n\n[Peer]\nAllowedIPs = 0.0.0.0/0, ::/0\nEndpoint = 1.2.3.4:51820\n';

    test('disabled leaves the config untouched', () {
      expect(smartIranWireGuardAllowedIps(config, enabled: false), config);
    });

    test('enabled replaces 0.0.0.0/0 with the complement', () {
      final out = smartIranWireGuardAllowedIps(config, enabled: true);
      expect(out.contains('0.0.0.0/0'), isFalse);
      expect(out.contains('::/0'), isTrue); // v6 untouched
      expect(out.contains('AllowedIPs = '), isTrue);
      // The complement of the seed at /16 is 253 routes.
      final m = RegExp(r'AllowedIPs = (.*)').firstMatch(out)!;
      expect(m.group(1)!.split(',').length, 253 + 1); // + ::/0
    });

    test('a config that does not route everything is untouched', () {
      const partial = '[Peer]\nAllowedIPs = 10.0.0.0/8\n';
      expect(smartIranWireGuardAllowedIps(partial, enabled: true), partial);
    });
  });

  // ---------------------------------------------------------- layer 3
  group('Xray injection (donor injectXray)', () {
    Map<String, Object?> base() => jsonDecode(
      jsonEncode({
        'inbounds': [
          {'protocol': 'tun', 'tag': 'tun-in'},
          {'protocol': 'socks', 'tag': 'socks-in', 'port': 10808},
        ],
        'outbounds': [
          {'protocol': 'vless', 'tag': 'proxy'},
        ],
        'routing': {
          'rules': [
            {
              'type': 'field',
              'source': ['192.168.0.0/16'],
              'outboundTag': 'block',
            },
            {
              'type': 'field',
              'domain': ['geosite:category-ads-all'],
              'outboundTag': 'block',
            },
          ],
        },
      }),
    ) as Map<String, Object?>;

    test('disabled returns the config unchanged', () {
      final config = base();
      final out = smartIranInjectXray(config, enabled: false);
      expect(identical(out, config), isTrue);
    });

    test('adds direct outbound and Iran rules after source rules', () {
      final out = smartIranInjectXray(base(), enabled: true);
      final outbounds = out['outbounds'] as List;
      expect(
        outbounds.any(
          (o) => o is Map && o['protocol'] == 'freedom' && o['tag'] == 'direct',
        ),
        isTrue,
      );
      final rules = (out['routing'] as Map)['rules'] as List;
      // Source rule stays first; the two Iran rules follow it.
      expect((rules[0] as Map)['source'], ['192.168.0.0/16']);
      expect((rules[1] as Map)['domain'], ['domain:ir', 'geosite:category-ir']);
      expect((rules[1] as Map)['outboundTag'], 'direct');
      expect((rules[2] as Map)['ip'], ['geoip:ir']);
      expect((rules[2] as Map)['outboundTag'], 'direct');
      // The old ads rule is pushed after, not dropped.
      expect((rules[3] as Map)['domain'], ['geosite:category-ads-all']);
      // IPIfNonMatch: the smart part.
      expect((out['routing'] as Map)['domainStrategy'], 'IPIfNonMatch');
    });

    test('reuses an existing freedom outbound instead of adding one', () {
      final config = base();
      (config['outbounds'] as List).add({
        'protocol': 'freedom',
        'tag': 'my-direct',
      });
      final out = smartIranInjectXray(config, enabled: true);
      final outbounds = out['outbounds'] as List;
      expect(outbounds.length, 2); // no extra 'direct' added
      final rules = (out['routing'] as Map)['rules'] as List;
      expect((rules[1] as Map)['outboundTag'], 'my-direct');
    });

    test('a chosen domainStrategy is kept', () {
      final config = base();
      (config['routing'] as Map)['domainStrategy'] = 'IPOnDemand';
      final out = smartIranInjectXray(config, enabled: true);
      expect((out['routing'] as Map)['domainStrategy'], 'IPOnDemand');
    });

    test('AsIs becomes IPIfNonMatch', () {
      final config = base();
      (config['routing'] as Map)['domainStrategy'] = 'AsIs';
      final out = smartIranInjectXray(config, enabled: true);
      expect((out['routing'] as Map)['domainStrategy'], 'IPIfNonMatch');
    });

    test('sniffing is added to tun/socks inbounds, never clobbered', () {
      final config = base();
      (config['inbounds'] as List).add({
        'protocol': 'socks',
        'tag': 'socks-2',
        'sniffing': {'enabled': false, 'destOverride': <String>[]},
      });
      final out = smartIranInjectXray(config, enabled: true);
      final inbounds = out['inbounds'] as List;
      expect((inbounds[0] as Map)['sniffing'], {
        'enabled': true,
        'destOverride': ['http', 'tls'],
      });
      expect((inbounds[1] as Map)['sniffing'], {
        'enabled': true,
        'destOverride': ['http', 'tls'],
      });
      // An existing sniffing block is left alone.
      expect((inbounds[2] as Map)['sniffing'], {
        'enabled': false,
        'destOverride': <String>[],
      });
    });

    test('iran geo files switch the rule sources to ext:', () {
      final out = smartIranInjectXray(
        base(),
        enabled: true,
        hasIranGeoFiles: true,
      );
      final rules = (out['routing'] as Map)['rules'] as List;
      expect((rules[1] as Map)['domain'], [
        'domain:ir',
        'ext:iran_geosite.dat:ir',
      ]);
      expect((rules[2] as Map)['ip'], ['ext:iran_geoip.dat:ir']);
    });

    test('input document is never mutated', () {
      final config = base();
      final before = jsonEncode(config);
      smartIranInjectXray(config, enabled: true);
      expect(jsonEncode(config), before);
    });

    test('transportDirect is *.ir only when enabled', () {
      expect(smartIranTransportDirect(enabled: true), ['*.ir']);
      expect(smartIranTransportDirect(enabled: false), isEmpty);
    });
  });

  // ---------------------------------------------------------- page
  // Widget test with the platform channel mocked: the toggle
  // starts OFF (the law), flips ON and persists, and the
  // Iranian app row starts outside.
  group('SmartIranPage (mocked channel)', () {
    const channel = MethodChannel('app/android');

    Future<void> pumpPage(WidgetTester tester, SmartIranPrefs prefs) async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            if (call.method == 'installedApps') {
              return [
                {
                  'package': 'ir.mservices.market',
                  'label': 'Myket',
                  'launcher': true,
                },
                {
                  'package': 'com.whatsapp',
                  'label': 'WhatsApp',
                  'launcher': true,
                },
                {
                  'package': 'cab.snapp.passenger',
                  'label': 'Snapp',
                  'launcher': true,
                },
              ];
            }
            if (call.method == 'appIcon') return null;
            return null;
          });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(channel, null);
      });
      // Build 2185 (Low 1): the page reads AppLocalizations,
      // so the harness supplies the delegates (en here; the
      // fa rendering is pinned in build2185_low12_test).
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('en'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: SmartIranPage(prefs: prefs),
        ),
      );
      await tester.pumpAndSettle();
    }

    testWidgets('toggle starts OFF and flips ON, persisting', (tester) async {
      final store = MemorySmartIranStore();
      final prefs = SmartIranPrefs(store: store);
      await pumpPage(tester, prefs);
      expect(prefs.enabled, isFalse);
      expect(find.text('Smart Iran Routing'), findsWidgets);
      expect(find.text('Myket'), findsOneWidget);
      // OFF: the other Iranian apps stay hidden until the
      // switch is on.
      expect(find.text('Snapp'), findsNothing);
      // The main switch is the first EmberToggle on the page.
      final toggles = find.byWidgetPredicate(
        (w) => w.runtimeType.toString() == 'EmberToggle',
      );
      expect(toggles, findsWidgets);
      await tester.tap(toggles.first);
      await tester.pumpAndSettle();
      expect(prefs.enabled, isTrue);
      expect(jsonDecode(store.value!)['enabled'], isTrue);
      expect(find.text('Snapp'), findsOneWidget);
    });

    testWidgets('Iranian apps start outside, WhatsApp does not', (
      tester,
    ) async {
      // Pre-seed the store ON: the page loads it on init.
      final store = MemorySmartIranStore(
        '{"enabled":true,"addedApps":[],"removedApps":[]}',
      );
      final prefs = SmartIranPrefs(store: store);
      await pumpPage(tester, prefs);
      expect(prefs.enabled, isTrue);
      expect(prefs.isOutside('ir.mservices.market'), isTrue);
      expect(prefs.isOutside('cab.snapp.passenger'), isTrue);
      expect(prefs.isOutside('com.whatsapp'), isFalse);
      // The per-app toggle for Snapp is ON: tapping its row
      // takes it inside the VPN. (ensureVisible: the row sits
      // below the fold in the test viewport.)
      await tester.ensureVisible(find.text('Snapp'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Snapp'));
      await tester.pumpAndSettle();
      expect(prefs.isOutside('cab.snapp.passenger'), isFalse);
      expect(prefs.removedApps, contains('cab.snapp.passenger'));
    });
  });
}
