// Build 2185 — W-XRAY regression locks for the 2184 strict
// analysis findings M-A, M-B, Low3 and Low4 (L5 residual).
//
// M-A: L3 bridge include mode with an Only set solely of
// Smart Iran outside apps produced (include: [], exclude: [])
// — an all-apps TUN tunnelling the Iranian apps Smart Iran
// keeps out. The merge now falls through to
// exclude = own + Bypass + outside, mirroring Mozilla/Xray
// applyApps. Proven by effect through the pure helper the
// controller calls, and through buildBridgeConfig's TUN
// inbound.
// M-B: the 2159 balancer-pool base config omitted
// smartIranEnabled, so pool sessions silently lost the .ir /
// site-list / Iran-IP direct rules. Threaded through; locked
// by scoped source assertions (the pool builder is private)
// plus the base builder's ON/OFF effect.
// Low3: smart_iran.dart's stale "not called in production"
// comment corrected to the 2183 wiring truth.
// Low4: a throwing disconnect() inside retryWithLoweredMtu
// left _mtuRetryOverride set for the next unrelated connect
// to spend. Proven by effect with a throwing platform
// channel, like the 2184 Low-5 lock.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/smart_iran/smart_iran.dart';
import 'package:firefox_vpn/xray/bridge_config.dart';
import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';

String _src(String rel) => File(rel).readAsStringSync();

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

void _mockChannel(Future<Object?> Function(MethodCall) handler) {
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), handler);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('M-A — bridge Smart Iran merge fall-through', () {
    const installed = [
      'com.ralysnd.ember',
      'cab.snapp.passenger',
      'ir.mservices.market',
      'com.whatsapp',
    ];

    SmartIranPrefs prefsOn() =>
        SmartIranPrefs(store: MemorySmartIranStore())..enabled = true;

    test('Only={outside} falls through to exclude own+bypass+outside', () {
      final prefs = prefsOn();
      final lists = bridgePackageLists(
        onlyChosen: true,
        only: {'cab.snapp.passenger'},
        bypass: {'com.whatsapp'},
      );
      expect(lists.include, ['cab.snapp.passenger']);
      expect(lists.exclude, isEmpty);
      final outside = prefs.outsideApps(
        installed,
        ownPackage: 'com.ralysnd.ember',
      );
      expect(outside, ['cab.snapp.passenger', 'ir.mservices.market']);
      final merged = bridgeSmartIranPackageLists(
        lists: lists,
        bypass: {'com.whatsapp'},
        outside: outside,
        prefs: prefs,
      );
      // Never the pre-2185 (include: [], exclude: []) all-apps TUN.
      expect(merged.include, isEmpty);
      expect(merged.exclude, [
        'cab.snapp.passenger',
        'com.ralysnd.ember',
        'com.whatsapp',
        'ir.mservices.market',
      ]);
      // The emitted TUN inbound carries exactly that exclude
      // list and no include list.
      final config = buildBridgeConfig(
        _wgProfile(),
        includePackages: merged.include,
        excludePackages: merged.exclude,
        smartIranEnabled: true,
      );
      final tun = (config['inbounds'] as List).first as Map;
      expect(tun.containsKey('include_package'), isFalse);
      expect(tun['exclude_package'], merged.exclude);
    });

    test('normal include case unchanged: outside filtered, rest kept', () {
      final prefs = prefsOn();
      final lists = bridgePackageLists(
        onlyChosen: true,
        only: {'com.whatsapp', 'cab.snapp.passenger'},
        bypass: {'com.example.bypass'},
      );
      final merged = bridgeSmartIranPackageLists(
        lists: lists,
        bypass: {'com.example.bypass'},
        outside: prefs.outsideApps(installed, ownPackage: 'com.ralysnd.ember'),
        prefs: prefs,
      );
      expect(merged.include, ['com.whatsapp']);
      expect(merged.exclude, isEmpty);
    });

    test('exclude mode unchanged: outside joins own+bypass', () {
      final prefs = prefsOn();
      final lists = bridgePackageLists(
        onlyChosen: false,
        only: {},
        bypass: {'com.whatsapp'},
      );
      final merged = bridgeSmartIranPackageLists(
        lists: lists,
        bypass: {'com.whatsapp'},
        outside: prefs.outsideApps(installed, ownPackage: 'com.ralysnd.ember'),
        prefs: prefs,
      );
      expect(merged.include, isEmpty);
      expect(merged.exclude, [
        'cab.snapp.passenger',
        'com.ralysnd.ember',
        'com.whatsapp',
        'ir.mservices.market',
      ]);
    });

    test('OFF unchanged: stored lists pass through untouched', () {
      final prefs = SmartIranPrefs(store: MemorySmartIranStore());
      expect(prefs.enabled, isFalse);
      final lists = bridgePackageLists(
        onlyChosen: true,
        only: {'cab.snapp.passenger'},
        bypass: {'com.whatsapp'},
      );
      final merged = bridgeSmartIranPackageLists(
        lists: lists,
        bypass: {'com.whatsapp'},
        outside: const ['cab.snapp.passenger'],
        prefs: prefs,
      );
      expect(merged.include, ['cab.snapp.passenger']);
      expect(merged.exclude, isEmpty);
    });

    test('wiring: controller routes through the helper with Bypass', () {
      final src = _src('lib/xray/xray_controller.dart');
      final at = src.indexOf('Future<bool> _connectBridge');
      final body = src.substring(at, at + 6000);
      expect(body.contains('bridgeSmartIranPackageLists('), isTrue);
      expect(body.contains('bypass: routing.bypass'), isTrue);
      expect(body.contains('outside: outside'), isTrue);
    });
  });

  group('M-B — balancer-pool base config keeps Smart Iran', () {
    test('wiring: pool builder threads smartIranOn into the base', () {
      final src = _src('lib/xray/xray_controller.dart');
      final poolAt = src.indexOf('String? _buildBalancerPoolConfig2159(');
      expect(poolAt, greaterThan(0));
      final poolBody = src.substring(poolAt, poolAt + 9000);
      expect(poolBody.contains('bool smartIranOn = false'), isTrue);
      expect(poolBody.contains('smartIranEnabled: smartIranOn'), isTrue);
      // The one production caller passes the attempt's switch.
      expect(src.contains('smartIranOn: smartIranOn'), isTrue);
      // The pre-2185 false claim is gone.
      expect(
        src.contains('never silently drops the rules on the balancer path'),
        isFalse,
      );
    });

    test('effect: the pool base builder injects ON, omits OFF', () {
      final members = [
        _vlessProfile('m1')..subscriptionId = 'sub1',
        _vlessProfile('m2')..subscriptionId = 'sub1',
      ];
      final s = XraySettings();
      final on = buildBalancerTunnelConfig(members, s, smartIranEnabled: true);
      final onRules = jsonEncode(
        ((jsonDecode(on) as Map)['routing'] as Map)['rules'],
      );
      expect(onRules.contains('domain:ir'), isTrue);
      expect(onRules.contains('geoip:ir'), isTrue);
      final off = buildBalancerTunnelConfig(members, s);
      final offRules = jsonEncode(
        ((jsonDecode(off) as Map)['routing'] as Map)['rules'],
      );
      expect(offRules.contains('domain:ir'), isFalse);
      expect(offRules.contains('geoip:ir'), isFalse);
    });
  });

  group('Low3 — smart_iran comment tells the truth', () {
    test('no stale not-in-production claim; 2183 wiring stated', () {
      final src = _src('lib/smart_iran/smart_iran.dart');
      expect(src.contains('Nothing calls this in production'), isFalse);
      expect(src.contains('BLOCKED for this build'), isFalse);
      expect(src.contains('called in'), isTrue);
      expect(src.contains('production (since build 2183)'), isTrue);
      expect(src.contains('_applySmartIran'), isTrue);
    });
  });

  group('Low4 — throwing disconnect clears the MTU override', () {
    tearDown(() => _mockChannel((_) async => null));

    test('override and arming both cleared when disconnect throws', () async {
      var stopCalls = 0;
      _mockChannel((call) async {
        if (call.method == 'xrayStop' && stopCalls++ == 0) {
          throw PlatformException(code: 'stop-failed');
        }
        return null;
      });
      final controller = XrayController();
      addTearDown(controller.dispose);
      controller.profiles.add(_vlessProfile('p1'));
      controller.select(controller.profiles.first);
      controller.state = const XrayState(
        running: true,
        name: 'p1',
        sinceMs: 1111,
        upBytes: 0,
        downBytes: 0,
      );
      await expectLater(
        controller.retryWithLoweredMtu(),
        throwsA(isA<PlatformException>()),
      );
      // The L5 residual: before 2185 the override stayed set
      // here and the next unrelated connect spent it.
      expect(controller.mtuRetryOverrideForTest, 0);
      expect(controller.mtuRetryArmedForTest, isFalse);
    });

    test('wiring: stopped-tracked finally clears on throw only', () {
      final src = _src('lib/xray/xray_controller.dart');
      final at = src.indexOf('Future<void> retryWithLoweredMtu()');
      final body = src.substring(at, at + 2600);
      expect(body.contains('var stopped = false;'), isTrue);
      expect(body.contains('stopped = true;'), isTrue);
      expect(body.contains('if (!stopped) _mtuRetryOverride = 0;'), isTrue);
    });
  });
}
