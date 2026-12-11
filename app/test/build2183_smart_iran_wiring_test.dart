// Build 2183 wiring gates — Smart Iran end-to-end (Dart side).
//
// These tests prove the toggle actually reaches the connect path
// through the REAL builder path — not by calling the pure
// transforms directly (those are pinned by build2176):
//
//  * buildTunnelConfig with Smart Iran ON contains the injected
//    Iran rules routing to the direct outbound; OFF it is
//    byte-identical to the baseline build (default OFF law).
//  * buildBalancerTunnelConfig carries the same contract.
//  * buildBridgeConfig with Smart Iran ON carries the transport
//    direct list (smartIranTransportDirect) as a sing-box
//    domain_suffix rule to a direct outbound; OFF byte-identical.
//  * The per-app merge the bridge connect performs (outside apps
//    into the TUN exclude list, or filtered out of the include
//    list) is pinned through the same pure helpers the
//    controller calls.
//  * Regression lock: the wiring call sites themselves are
//    asserted present in source — if a later rebuild drops the
//    injection/transport calls from the builders or the
//    controller, this file fails loudly instead of the feature
//    going silently inert again (the 2176 device verdict).

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/smart_iran/smart_iran.dart';
import 'package:firefox_vpn/xray/bridge_config.dart';
import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

Profile _vlessProfile(String id) => Profile(
  id: id,
  name: 't-$id',
  protocol: Protocol.vless,
  address: 'example.com',
  port: 443,
  uuidOrPassword: 'b831381d-6324-4d53-ad4f-8cda48b30811',
  security: 'tls',
  sni: 'example.com',
  fingerprint: 'chrome',
);

Profile _wgProfile() => Profile(
  id: 'wg1',
  name: 'wg',
  protocol: Protocol.wireguard,
  address: '10.0.0.1',
  port: 51820,
  secretKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  peerPublicKey: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
  localAddress: '172.16.0.2/32',
);

Map<String, dynamic> _decode(String config) =>
    (jsonDecode(config) as Map).cast<String, dynamic>();

List<Map<String, dynamic>> _rules(Map<String, dynamic> c) =>
    ((c['routing'] as Map)['rules'] as List)
        .map((e) => (e as Map).cast<String, dynamic>())
        .toList();

List<Map<String, dynamic>> _outbounds(Map<String, dynamic> c) =>
    (c['outbounds'] as List)
        .map((e) => (e as Map).cast<String, dynamic>())
        .toList();

/// The Iran rules the injection adds, in built-config order
/// (after the stats-API rule, before everything else).
void _expectIranRules(Map<String, dynamic> c, {bool geoFiles = false}) {
  final rules = _rules(c);
  expect(rules.length, greaterThanOrEqualTo(3));
  // The stats-API rule stays first — the injection must never
  // displace it.
  expect(rules[0]['inboundTag'], ['api']);
  expect(rules[0]['outboundTag'], 'api');
  // Domain rule: .ir + the Iranian geosite list, to direct.
  expect(rules[1]['domain'], [
    'domain:ir',
    geoFiles ? 'ext:iran_geosite.dat:ir' : 'geosite:category-ir',
  ]);
  expect(rules[1]['outboundTag'], 'direct');
  // IP rule: the Iranian geoip list, to direct.
  expect(rules[2]['ip'], [
    geoFiles ? 'ext:iran_geoip.dat:ir' : 'geoip:ir',
  ]);
  expect(rules[2]['outboundTag'], 'direct');
  // The smart part: names in no list are resolved, and an
  // Iranian address goes direct.
  expect((c['routing'] as Map)['domainStrategy'], 'IPIfNonMatch');
  // The direct outbound the rules name actually exists, once.
  final directs = _outbounds(c)
      .where((o) => o['tag'] == 'direct' && o['protocol'] == 'freedom')
      .toList();
  expect(directs.length, 1);
}

void main() {
  group('buildTunnelConfig Smart Iran wiring (real builder path)', () {
    test('OFF is byte-identical to the baseline build', () {
      final p = _vlessProfile('p1');
      final s = XraySettings();
      expect(
        buildTunnelConfig(p, s, smartIranEnabled: false),
        buildTunnelConfig(p, s),
      );
      expect(
        buildTunnelConfig(p, s, smartIranEnabled: false),
        buildTunnelConfig(p, s, smartIranEnabled: false),
      );
    });

    test('ON injects the Iran rules to direct, api rule first', () {
      final p = _vlessProfile('p1');
      final s = XraySettings();
      final on = buildTunnelConfig(p, s, smartIranEnabled: true);
      expect(on, isNot(buildTunnelConfig(p, s)));
      _expectIranRules(_decode(on));
    });

    test('ON with iran geo files uses the ext: sources', () {
      final p = _vlessProfile('p1');
      final s = XraySettings();
      final on = buildTunnelConfig(
        p,
        s,
        smartIranEnabled: true,
        smartIranGeoFiles: true,
      );
      _expectIranRules(_decode(on), geoFiles: true);
    });

    test('default is OFF: no flag, no Iran rules', () {
      final p = _vlessProfile('p1');
      final s = XraySettings();
      final c = _decode(buildTunnelConfig(p, s));
      final rulesJson = jsonEncode(_rules(c));
      expect(rulesJson.contains('domain:ir'), isFalse);
      expect(rulesJson.contains('geoip:ir'), isFalse);
      expect((c['routing'] as Map)['domainStrategy'], 'AsIs');
    });
  });

  group('buildBalancerTunnelConfig Smart Iran wiring', () {
    List<Profile> members() => [
      _vlessProfile('m1')..subscriptionId = 'sub1',
      _vlessProfile('m2')..subscriptionId = 'sub1',
    ];

    test('OFF is byte-identical to the baseline build', () {
      final s = XraySettings();
      expect(
        buildBalancerTunnelConfig(members(), s, smartIranEnabled: false),
        buildBalancerTunnelConfig(members(), s),
      );
    });

    test('ON injects the Iran rules to direct, api rule first', () {
      final s = XraySettings();
      final on = buildBalancerTunnelConfig(
        members(),
        s,
        smartIranEnabled: true,
      );
      expect(on, isNot(buildBalancerTunnelConfig(members(), s)));
      _expectIranRules(_decode(on));
    });
  });

  group('buildBridgeConfig Smart Iran transport wiring', () {
    test('OFF is byte-identical to the baseline build', () {
      final p = _wgProfile();
      expect(
        jsonEncode(buildBridgeConfig(p, smartIranEnabled: false)),
        jsonEncode(buildBridgeConfig(p)),
      );
      final c = buildBridgeConfig(p);
      expect(c.containsKey('outbounds'), isFalse);
      expect((c['route'] as Map)['rules'], [
        {'action': 'route', 'outbound': 'wg-ep'},
      ]);
    });

    test('ON routes .ir direct via the transport direct list', () {
      final p = _wgProfile();
      // The transport list itself: the builder consumes exactly
      // this contract — '*.ir' when on, empty when off.
      expect(smartIranTransportDirect(enabled: true), ['*.ir']);
      expect(smartIranTransportDirect(enabled: false), isEmpty);
      final c = buildBridgeConfig(p, smartIranEnabled: true);
      final rules =
          ((c['route'] as Map)['rules'] as List)
              .map((e) => (e as Map).cast<String, dynamic>())
              .toList();
      expect(rules.length, 2);
      expect(rules[0]['action'], 'route');
      expect(rules[0]['domain_suffix'], ['ir']);
      expect(rules[0]['outbound'], 'direct');
      // The catch-all still sends the rest to the endpoint.
      expect(rules[1], {'action': 'route', 'outbound': 'wg-ep'});
      // The direct outbound the rule names exists.
      expect(c['outbounds'], [
        {'type': 'direct', 'tag': 'direct'},
      ]);
    });
  });

  group('bridge per-app merge (the composition the connect uses)', () {
    final installed = [
      'com.ralysnd.ember',
      'ir.mservices.market',
      'cab.snapp.passenger',
      'com.whatsapp',
      'com.example.custom',
    ];

    test('exclude mode: outside apps join the exclude list', () {
      final prefs = SmartIranPrefs(store: MemorySmartIranStore());
      prefs.enabled = true;
      final lists = bridgePackageLists(
        onlyChosen: false,
        only: {},
        bypass: {'com.whatsapp'},
      );
      expect(lists.include, isEmpty);
      final outside = prefs.outsideApps(
        installed,
        ownPackage: 'com.ralysnd.ember',
      );
      expect(outside, ['ir.mservices.market', 'cab.snapp.passenger']);
      final merged = {...lists.exclude, ...outside}.toList()..sort();
      expect(merged, [
        'cab.snapp.passenger',
        'com.ralysnd.ember',
        'com.whatsapp',
        'ir.mservices.market',
      ]);
    });

    test('include mode: outside apps are filtered out of include', () {
      final prefs = SmartIranPrefs(store: MemorySmartIranStore());
      prefs.enabled = true;
      final lists = bridgePackageLists(
        onlyChosen: true,
        only: {'com.whatsapp', 'ir.mservices.market'},
        bypass: {},
      );
      expect(prefs.allowedFilter(lists.include), ['com.whatsapp']);
    });

    test('OFF: the stored lists pass through untouched', () {
      final prefs = SmartIranPrefs(store: MemorySmartIranStore());
      prefs.enabled = false;
      // outsideApps is the raw membership rule; the enabled
      // gate lives in isOutside / allowedFilter (the 2176
      // contract) — OFF, no app counts as outside and the
      // include list passes through unchanged.
      expect(prefs.isOutside('ir.mservices.market'), isFalse);
      expect(prefs.isOutside('cab.snapp.passenger'), isFalse);
      expect(
        prefs.allowedFilter(['com.whatsapp', 'ir.mservices.market']),
        ['com.whatsapp', 'ir.mservices.market'],
      );
    });
  });

  group('regression lock: the wiring call sites exist in source', () {
    String readSource(String relative) {
      final direct = File(relative);
      if (direct.existsSync()) return direct.readAsStringSync();
      final fromScript =
          File(
            '${File(Platform.script.toFilePath()).parent.parent.path}/$relative',
          );
      return fromScript.readAsStringSync();
    }

    test('smartIranInjectXray is called from the config builder', () {
      final src = readSource('lib/xray/config_builder.dart');
      expect(src.contains('smartIranInjectXray('), isTrue);
      expect(src.contains('_applySmartIran('), isTrue);
      expect(src.contains('smartIranEnabled'), isTrue);
      // Both live-config builders carry the flag.
      expect('smartIranEnabled'.allMatches(src).length, greaterThan(2));
    });

    test('smartIranTransportDirect is called from the bridge builder', () {
      final src = readSource('lib/xray/bridge_config.dart');
      expect(src.contains('smartIranTransportDirect('), isTrue);
      expect(src.contains("domain_suffix"), isTrue);
      expect(src.contains("'outbound': 'direct'"), isTrue);
    });

    test('the controller loads the prefs and passes the flag', () {
      final src = readSource('lib/xray/xray_controller.dart');
      expect(src.contains('_loadSmartIranPrefs'), isTrue);
      expect(src.contains('smartIranEnabled: smartIranOn'), isTrue);
      expect(src.contains('smartIranEnabled: bridgeSmartIran'), isTrue);
      expect(src.contains('smartIranEnabled: (await _loadSmartIranPrefs())'), isTrue);
      // The per-app merge lives on the bridge connect path.
      expect(src.contains('smartIranPrefs.outsideApps('), isTrue);
      // Build 2185 (M-A): the merge moved into the pure
      // bridgeSmartIranPackageLists helper (which calls the
      // prefs' allowedFilter) so the empty-include
      // fall-through is effect-tested; the controller must
      // route through it with the stored Bypass set.
      expect(src.contains('bridgeSmartIranPackageLists('), isTrue);
      expect(src.contains('bypass: routing.bypass'), isTrue);
    });

    test('Layer 1 native hook: the Xray TUN merges Smart Iran outside apps in memory only', () {
      // The Xray path's per-app exclusion lives in
      // XrayVpnService.applyApps (CoreService.applyApps is
      // the Mozilla path) — it reads the SAME
      // <filesDir>/smart_iran.json the Dart side writes, at
      // VPN-builder time, and merges the outside list into
      // the effective sets without ever writing the user's
      // BYPASS / ONLY sets. If a later rebuild drops the
      // hook, this fails loudly instead of the layer going
      // silently inert again.
      final native = readSource(
        'android/app/src/main/kotlin/com/ralysnd/ember/SmartIranNative.kt',
      );
      expect(native.contains('"smart_iran.json"'), isTrue);
      expect(native.contains('fun loadOutsideApps('), isTrue);
      expect(native.contains('fun outsideApps('), isTrue);
      expect(native.contains('fun effectiveSets('), isTrue);
      expect(native.contains('fun looksIranian('), isTrue);
      // The merge is in-memory only: the native file must
      // never write SharedPreferences — a crash mid-connect
      // must not leave the user's BYPASS set polluted.
      expect(native.contains('putStringSet'), isFalse);
      expect(native.contains('.edit()'), isFalse);
      expect(native.contains('getSharedPreferences'), isFalse);
      // Damaged store means OFF, never a crash.
      expect(native.contains('Prefs.DEFAULT'), isTrue);
      expect(native.contains('catch (_: Throwable)'), isTrue);

      final service = readSource(
        'android/app/src/main/kotlin/com/ralysnd/ember/XrayVpnService.kt',
      );
      expect(service.contains('SmartIranNative.loadOutsideApps(this)'), isTrue);
      expect(service.contains('SmartIranNative.effectiveSets('), isTrue);
      // The TUN-reuse fingerprint includes the outside list,
      // so toggling Smart Iran re-establishes the TUN instead
      // of reusing an interface built for the other set.
      expect(service.contains('SmartIranNative.loadOutsideApps(this)'), isTrue);
      expect(service.contains('smartIran'), isTrue);

      // The native unit test pins the merge itself (ON puts
      // app X in the exclusion set, OFF leaves the user's
      // own BYPASS set untouched).
      final nativeTest = readSource(
        'android/app/src/test/kotlin/com/ralysnd/ember/SmartIranNativeTest.kt',
      );
      expect(nativeTest.contains('class SmartIranNativeTest'), isTrue);
      expect(
        nativeTest.contains('exclude mode ON puts the outside apps'),
        isTrue,
      );
      expect(
        nativeTest.contains('exclude mode OFF leaves the set exactly'),
        isTrue,
      );
      expect(
        nativeTest.contains('include mode ON filters the outside apps'),
        isTrue,
      );
    });

    test('the native known-apps list is the Dart list, not a second copy', () {
      // SmartIranNative.KNOWN_APPS duplicates the Dart
      // kSmartIranKnownApps data (the native hook needs it
      // without a channel round-trip, and there is no shared
      // asset to read it from) — so this lock fails the
      // moment the two drift apart, instead of the native
      // rule quietly going stale after a Dart-side edit.
      Set<String> dartKnown(String src) {
        final block =
            RegExp(
              r'kSmartIranKnownApps = \{(.*?)\};',
              dotAll: true,
            ).firstMatch(src)!.group(1)!;
        return RegExp(
          r"'([^']+)'",
        ).allMatches(block).map((m) => m.group(1)!).toSet();
      }

      Set<String> ktKnown(String src) {
        final block =
            RegExp(
              r'KNOWN_APPS: Set<String> = setOf\((.*?)\)',
              dotAll: true,
            ).firstMatch(src)!.group(1)!;
        return RegExp(
          r'"([^"]+)"',
        ).allMatches(block).map((m) => m.group(1)!).toSet();
      }

      expect(
        ktKnown(
          readSource(
            'android/app/src/main/kotlin/com/ralysnd/ember/SmartIranNative.kt',
          ),
        ),
        dartKnown(readSource('lib/smart_iran/smart_iran.dart')),
      );
    });
  });
}
