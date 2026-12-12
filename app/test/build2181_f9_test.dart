/// Build 2181 (F9) — L3 bridge outbound, non-root.
///
/// Contract tests for the libbox bridge path (design
/// build2181-f9-design.md §6.4):
///   (a) buildBridgeConfig emits the design §3.3 shape I
///       for a WireGuard profile and the shape-B variant
///       for Tailscale;
///   (b) unservable profiles return the plain-language
///       reason (no key / no peer / no address / no auth
///       key);
///   (c) gate OFF → the Xray pipeline is byte-identical
///       (the new setting changes no emitted Xray config);
///   (d) gate ON + a non-WG/Tailscale profile → refusal,
///       no bridge start attempted (source-pinned: the
///       dispatch guards on isBridgeProfile and
///       _connectBridge checks bridgeConfigError before
///       any BridgePlatform.start);
///   (e) the emitted JSON matches the design-validated
///       shapes — the exact fixture below is what the
///       implementer ran through `sing-box check` against
///       the real 1.14.4 binary (see build2181-wf9-log.md;
///       `check` validates schema only — a real tunnel on
///       the owner's phone is the remaining proof, and is
///       NOT claimed here).
///
/// What only the owner's phone can prove — a real WG peer
/// answering through the bridge, Tailscale connecting,
/// kill-switch hold, per-app behaviour, reconnect reuse —
/// is NOT claimed here: the host check validates the
/// config shape, the gate and the dispatch only.
library;

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/bridge_config.dart';
import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String _dart(String rel) => File('lib/$rel').readAsStringSync();

Profile _wg({
  String secretKey = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  String localAddress = '10.0.0.2/32',
  String address = '203.0.113.10',
  int port = 51820,
  String peerPublicKey = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
  String preSharedKey = '',
  String wgAllowedIPs = '',
  String reserved = '',
  int mtu = 0,
  int keepAlive = 0,
}) => Profile(
  id: 'wg1',
  protocol: Protocol.wireguard,
  name: 'wg-test',
  address: address,
  port: port,
  secretKey: secretKey,
  localAddress: localAddress,
  peerPublicKey: peerPublicKey,
  preSharedKey: preSharedKey,
  wgAllowedIPs: wgAllowedIPs,
  reserved: reserved,
  mtu: mtu,
  keepAlive: keepAlive,
);

Profile _tailscale({String authKey = 'tskey-auth-test'}) => Profile(
  id: 'ts1',
  protocol: Protocol.tailscale,
  name: 'ts-test',
  tailscaleAuthKey: authKey,
);

Profile _vless() => Profile(
  id: 'vl1',
  protocol: Protocol.vless,
  name: 'vless-test',
  address: '203.0.113.20',
  port: 443,
  uuidOrPassword: '11111111-2222-3333-4444-555555555555',
);

void main() {
  group('build 2181 (F9) — bridge config shape (design §3.3 I)', () {
    test('WireGuard profile emits the full shape-I config', () {
      final cfg = buildBridgeConfig(
        _wg(),
        mtu: 1500,
        excludePackages: ['com.ralysnd.ember'],
      );
      expect(cfg['log'], {'level': 'warn', 'timestamp': true});
      final inbound = (cfg['inbounds'] as List).single as Map;
      expect(inbound, {
        'type': 'tun',
        'tag': 'tun-in',
        'interface_name': 'tun0',
        'mtu': 1500,
        'address': ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'],
        'route_address': ['0.0.0.0/0', '::/0'],
        'exclude_package': ['com.ralysnd.ember'],
        'dns_mode': 'hijack',
        'dns_address': ['172.19.0.2'],
        'auto_route': false,
        'strict_route': true,
        'stack': 'system',
      });
      final endpoint = (cfg['endpoints'] as List).single as Map;
      expect(endpoint, {
        'type': 'wireguard',
        'tag': 'wg-ep',
        'system': false,
        'mtu': 1408,
        'address': ['10.0.0.2/32'],
        'private_key': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        'peers': [
          {
            'address': '203.0.113.10',
            'port': 51820,
            'public_key': 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
            'allowed_ips': ['0.0.0.0/0', '::/0'],
          },
        ],
        'workers': 1,
      });
      final dns = cfg['dns'] as Map;
      expect(dns['servers'], [
        {
          'type': 'udp',
          'tag': 'dns-remote',
          'server': '8.8.8.8',
          'server_port': 53,
          'detour': 'wg-ep',
        },
      ]);
      expect(dns['final'], 'dns-remote');
      final route = cfg['route'] as Map;
      expect(route['rules'], [
        {'action': 'route', 'outbound': 'wg-ep'},
      ]);
      expect(route['final'], 'wg-ep');
    });

    test('Tailscale variant swaps the endpoint, keeps TUN/route/DNS', () {
      final cfg = buildBridgeConfig(
        _tailscale(),
        excludePackages: ['com.ralysnd.ember'],
      );
      final endpoint = (cfg['endpoints'] as List).single as Map;
      expect(endpoint, {
        'type': 'tailscale',
        'tag': 'ts-ep',
        'auth_key': 'tskey-auth-test',
      });
      final dns = cfg['dns'] as Map;
      expect(
        (dns['servers'] as List).single['detour'],
        'ts-ep',
      );
      final route = cfg['route'] as Map;
      expect(route['final'], 'ts-ep');
      expect(route['rules'], [
        {'action': 'route', 'outbound': 'ts-ep'},
      ]);
      final inbound = (cfg['inbounds'] as List).single as Map;
      expect(inbound['type'], 'tun');
    });

    test('no bridge outbound and no fd field are ever emitted', () {
      for (final cfg in [
        buildBridgeConfig(_wg(), excludePackages: ['com.ralysnd.ember']),
        buildBridgeConfig(
          _tailscale(),
          excludePackages: ['com.ralysnd.ember'],
        ),
      ]) {
        final text = jsonEncode(cfg);
        expect(text.contains('"type":"bridge"'), isFalse);
        expect(text.contains('"fd"'), isFalse);
        expect(text.contains('bridge'), isFalse);
      }
    });

    test('peer extras ride only when the profile carries them', () {
      final cfg = buildBridgeConfig(
        _wg(
          preSharedKey: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=',
          wgAllowedIPs: '10.0.0.0/8, 192.168.0.0/16',
          reserved: '1,2,3',
          keepAlive: 25,
        ),
        excludePackages: ['com.ralysnd.ember'],
      );
      final endpoint = (cfg['endpoints'] as List).single as Map;
      final peer = (endpoint['peers'] as List).single as Map;
      expect(
        peer['pre_shared_key'],
        'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=',
      );
      expect(peer['allowed_ips'], ['10.0.0.0/8', '192.168.0.0/16']);
      expect(peer['reserved'], [1, 2, 3]);
      expect(peer['persistent_keepalive_interval'], 25);
    });

    test('TUN MTU is clamped to the app range, never verbatim', () {
      final low = buildBridgeConfig(
        _wg(),
        mtu: 576,
        excludePackages: ['com.ralysnd.ember'],
      );
      final high = buildBridgeConfig(
        _wg(),
        mtu: 9000,
        excludePackages: ['com.ralysnd.ember'],
      );
      expect(
        ((low['inbounds'] as List).single as Map)['mtu'],
        1280,
      );
      expect(
        ((high['inbounds'] as List).single as Map)['mtu'],
        1500,
      );
    });

    test('include-package mode emits include_package, never both lists', () {
      final cfg = buildBridgeConfig(
        _wg(),
        includePackages: ['org.telegram.messenger'],
      );
      final inbound = (cfg['inbounds'] as List).single as Map;
      expect(inbound['include_package'], ['org.telegram.messenger']);
      expect(inbound.containsKey('exclude_package'), isFalse);
    });
  });

  group('build 2181 (F9) — per-app lists (CoreService.applyApps rule)', () {
    test('exclude mode: this app + the bypass set, sorted', () {
      final lists = bridgePackageLists(
        onlyChosen: false,
        only: {},
        bypass: {'com.example.b', 'com.example.a'},
      );
      expect(lists.include, isEmpty);
      expect(
        lists.exclude,
        ['com.example.a', 'com.example.b', 'com.ralysnd.ember'],
      );
    });

    test('only mode with a chosen set: include_package, own app out', () {
      final lists = bridgePackageLists(
        onlyChosen: true,
        only: {'org.telegram.messenger', 'com.ralysnd.ember'},
        bypass: {},
      );
      expect(lists.include, ['org.telegram.messenger']);
      expect(lists.exclude, isEmpty);
    });

    test('only mode with an empty set falls through to all apps', () {
      // The Builder fall-through (CoreService.applyApps):
      // an empty allow list would loop the app into its own
      // VPN, so the choice reads as all-apps with this app
      // still excluded from its own tunnel.
      final lists = bridgePackageLists(
        onlyChosen: true,
        only: {},
        bypass: {},
      );
      expect(lists.include, isEmpty);
      expect(lists.exclude, ['com.ralysnd.ember']);
    });
  });

  group('build 2181 (F9) — unservable profiles, plain language', () {
    test('non-WG/Tailscale profiles are refused as not bridgeable', () {
      expect(isBridgeProfile(_vless()), isFalse);
      expect(
        bridgeConfigError(_vless()),
        contains('L3 bridge applies only to WireGuard / Tailscale'),
      );
    });

    test('WireGuard without a private key / address / peer is refused', () {
      expect(
        bridgeConfigError(_wg(secretKey: '')),
        contains('no private key'),
      );
      expect(
        bridgeConfigError(_wg(localAddress: '')),
        contains('no assigned address'),
      );
      expect(
        bridgeConfigError(_wg(peerPublicKey: '')),
        contains('no peer'),
      );
      expect(
        bridgeConfigError(_wg(port: 0)),
        contains('no valid peer port'),
      );
      for (final p in [
        _wg(secretKey: ''),
        _wg(localAddress: ''),
        _wg(peerPublicKey: ''),
        _wg(port: 0),
      ]) {
        expect(() => buildBridgeConfig(p), throwsStateError);
      }
    });

    test('Tailscale without an auth key is refused', () {
      expect(
        bridgeConfigError(_tailscale(authKey: '')),
        contains('no auth key'),
      );
      expect(
        () => buildBridgeConfig(_tailscale(authKey: '')),
        throwsStateError,
      );
    });

    test('bridgeable profiles report no error', () {
      expect(bridgeConfigError(_wg()), isNull);
      expect(bridgeConfigError(_tailscale()), isNull);
      expect(isBridgeProfile(_wg()), isTrue);
      expect(isBridgeProfile(_tailscale()), isTrue);
      expect(bridgeEndpointTag(_wg()), 'wg-ep');
      expect(bridgeEndpointTag(_tailscale()), 'ts-ep');
    });
  });

  group('build 2181 (F9) — gate OFF = Xray pipeline byte-identical', () {
    test('l3BridgeEnabled defaults OFF and round-trips', () {
      final s = XraySettings();
      expect(s.l3BridgeEnabled, isFalse);
      final restored = XraySettings.fromJson(s.toJson());
      expect(restored.l3BridgeEnabled, isFalse);
      final on = XraySettings();
      on.l3BridgeEnabled = true;
      expect(XraySettings.fromJson(on.toJson()).l3BridgeEnabled, isTrue);
    });

    test('the flag changes no emitted Xray config, on or off', () {
      // The bridge path lives in its own emitter; nothing in
      // config_builder.dart reads the flag, so a VLESS and a
      // WireGuard profile build byte-identical configs with
      // the flag on or off (the 2159 OFF-byte-identity pin
      // pattern).
      final off = XraySettings();
      final on = XraySettings()..l3BridgeEnabled = true;
      expect(
        buildTunnelConfig(_vless(), on),
        buildTunnelConfig(_vless(), off),
      );
      expect(
        buildTunnelConfig(_wg(), on),
        buildTunnelConfig(_wg(), off),
      );
    });
  });

  group('build 2181 (F9) — dispatch pins (source-pinned)', () {
    test('connect() tries the bridge before the WG fallback', () {
      final src = _dart('xray/xray_controller.dart');
      final method = src.substring(
        src.indexOf('Future<void> connect({\n    bool groupWalk = false,\n    bool labRestoreDial = false,\n    Object? labInternalStopToken,\n  })'),
      );
      final bridgeAt = method.indexOf('if (await _connectBridge(p)) return;');
      // PIN UPDATED by build 2190: the WG fallback call
      // carries the Lab restore/token arguments, split
      // across lines; bridge-before-WG order stands.
      final wgAt = method.indexOf(
        'await connectWireGuardWithFallback(\n'
        '        p,\n'
        '        labRestoreDial: labRestoreDial,\n'
        '        labInternalStopToken: labInternalStopToken,\n'
        '      );',
      );
      expect(bridgeAt, isNot(-1));
      expect(wgAt, isNot(-1));
      expect(bridgeAt, lessThan(wgAt));
      expect(src.contains('settings.l3BridgeEnabled'), isTrue);
    });

    test('_connectBridge refuses before any bridge start', () {
      final src = _dart('xray/xray_controller.dart');
      final method = src.substring(src.indexOf('Future<bool> _connectBridge'));
      final checkAt = method.indexOf('bridgeConfigError(p)');
      final startAt = method.indexOf('BridgePlatform.start(');
      expect(checkAt, isNot(-1));
      expect(startAt, isNot(-1));
      expect(checkAt, lessThan(startAt));
      // A failed bridge never leaves a half-started service:
      // the unproven path stops the service before false.
      expect(method.contains('await BridgePlatform.stop();'), isTrue);
    });

    test('Connected requires the proof signal, never process start', () {
      final src = _dart('xray/xray_controller.dart');
      final method = src.substring(src.indexOf('Future<bool> _connectBridge'));
      expect(method.contains('st.trafficProven'), isTrue);
      // The session is stamped verified only on the proven
      // path — the unproven path returns false above it.
      expect(method.contains('verified: true'), isTrue);
    });

    test('the session-end funnel stops a bridge session', () {
      final src = _dart('xray/xray_controller.dart');
      final funnel = src.substring(src.indexOf('Future<void> _stopTunnel()'));
      expect(funnel.contains('bridgeSessionActive'), isTrue);
      expect(funnel.contains('await BridgePlatform.stop();'), isTrue);
    });

    test('no bridge outbound is ever emitted by the controller path', () {
      final bridge = _dart('xray/bridge_config.dart');
      expect(bridge.contains('"bridge"'), isFalse);
      expect(bridge.contains("'bridge'"), isFalse);
    });
  });

  group('build 2181 FIX (review H1) — proof needs downlink, not uplink', () {
    // Build 2182: BridgeCore.kt moved into the plugin dex
    // (libbox-plugin-src); the proof rule below is unchanged.
    String bridgeCore() => File(
      'android/libbox-plugin-src/com/ralysnd/ember/bridgeplugin/BridgeCore.kt',
    ).readAsStringSync();

    test('uplink-only bytes do NOT prove the session', () {
      final src = bridgeCore();
      final write = src.substring(src.indexOf('override fun writeStatus'));
      final proofAt = write.indexOf('trafficProven = true');
      expect(proofAt, isNot(-1));
      // The proof condition is the line guarding that
      // assignment: it must require downlink bytes. A peer
      // that completes the handshake but returns nothing
      // still sends bytes INTO the tunnel (DNS queries), so
      // uplink alone must never stamp the session verified.
      final cond = write.substring(0, proofAt);
      expect(cond, contains('down > 0'));
      expect(cond, isNot(contains('up > 0 || down > 0')));
      expect(cond, isNot(contains('up > 0')));
    });

    test('downlink bytes DO prove the session, totals unchanged', () {
      final src = bridgeCore();
      final write = src.substring(src.indexOf('override fun writeStatus'));
      // The uplink/downlink totals are still recorded and
      // reported as-is — only the proof narrowed, not the
      // accounting.
      expect(write, contains('upBytes = up'));
      expect(write, contains('downBytes = down'));
      expect(write, contains('listener.onTrafficTotals(up, down)'));
      expect(write, contains('listener.onTrafficProven(up, down)'));
    });
  });
}
