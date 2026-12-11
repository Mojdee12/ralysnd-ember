/// Build 2158 — the URnetwork engine glue fix
/// (urnetwork-glue-delta-2026-11-28: our glue vs the
/// official URnetwork client, ranked with file:line
/// evidence). The 2157 engine connected but underperformed
/// the official app on the same phone/account/network:
/// at the shipped MTU 1500 only Telegram loaded, and at
/// 1280 the rest was slow with many providers failing.
///
/// 1. MTU: the TUN now takes Sdk.getDefaultTunnelMtu()
///    inside the service. The Xray TUN MTU inheritance
///    (Dart tunnelMtu -> urSetOn 'mtu' -> EXTRA_MTU) is
///    removed on BOTH sides of every boundary.
/// 2. Memory target: the device is built with
///    Sdk.newDeviceLocalWithMemoryTarget at the official
///    64 MiB — the target sizes the H3 carrier window,
///    the packet-pressure drop gate and the queue budgets;
///    the plain constructor's 24 MiB platform default
///    starved all three.
/// 3. TUN addresses come from the device
///    (tunnelLocalAddress at /32, tunnelLocalAddressIpv6
///    at the SDK prefix length); the invented addresses
///    of 2156–2157 are gone, and dual-stack follows the
///    device, not the v6 DNS list.
/// 4. The empty-DNS fallback is the SDK mask identity
///    (getDefaultTunnelDnsAddressIpv4/Ipv6), not 1.1.1.1;
///    DNS entries equal to the bound TUN address are
///    dropped, as the official client filters them.
/// 5. Capture routes exclude the official local scopes
///    (excludeRoute on API 33+, the UrRoutes split tables
///    elsewhere; the tables are verified host-side by
///    gate/check_ur_routes.py against the official
///    client's own table).
/// 6. ONE warm device per :urnetwork process
///    (UrDeviceHolder): a disconnect clears the
///    destination and closes only the packet flow; the
///    device closes only when the session is replaced.
///    An unexpected packet-flow death earns ONE TUN
///    rebuild on the same device before the session is
///    declared dead.
///
/// These tests pin the contract shapes and the wiring.
/// The behavioural proof (speed, provider success) is
/// the owner's device acceptance; nothing here claims
/// traffic flows.
library;

import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/urnetwork/ur_engine_controller.dart';
import 'package:firefox_vpn/urnetwork/urnetwork_client.dart';

String dartSrc(String rel) => File('lib/$rel').readAsStringSync();
String kotlinSrc(String rel) =>
    File('android/app/src/main/kotlin/com/ralysnd/ember/$rel')
        .readAsStringSync();

String fixtureJwt(int expSeconds) {
  String b64(Object? json) =>
      base64Url.encode(utf8.encode(jsonEncode(json))).replaceAll('=', '');
  return '${b64({'alg': 'none'})}.${b64({'exp': expSeconds, 'pro': true})}.sig';
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('build 2158 — item 1: the MTU contract is SDK-owned', () {
    final service = kotlinSrc('UrVpnService.kt');

    test('the TUN MTU is the SDK getter, never a carried value', () {
      expect(service, contains('.setMtu(Sdk.getDefaultTunnelMtu())'));
      expect(service.contains('EXTRA_MTU'), isFalse);
      expect(service.contains('clampMtu'), isFalse);
      expect(service.contains('MTU = 1500'), isFalse);
    });

    test('no MTU crosses the Dart boundaries', () {
      final controller = dartSrc('urnetwork/ur_engine_controller.dart');
      final platform = dartSrc('urnetwork/ur_platform.dart');
      final shell = dartSrc('ui/ember/ember_shell.dart');
      final main = kotlinSrc('MainActivity.kt');
      expect(controller.contains('tunnelMtu'), isFalse);
      expect(platform.contains("'mtu'"), isFalse);
      expect(shell.contains('_ur.tunnelMtu'), isFalse);
      // Scoped to the urSetOn case: the other engines'
      // handlers keep their own mtu reads — untouched.
      final urCase = main.substring(
        main.indexOf('"urSetOn"'),
        main.indexOf('"urStop"'),
      );
      expect(urCase.contains('"mtu"'), isFalse);
      expect(urCase, contains('UrVpnService.start('));
      // The other engines keep their MTU wiring — untouched.
      expect(shell, contains('_psiphon.tunnelMtu'));
      expect(shell, contains('_lantern.tunnelMtu'));
    });
  });

  group('build 2158 — item 2: the official memory target', () {
    final service = kotlinSrc('UrVpnService.kt');

    test('the device is built with the 64 MiB memory-target factory', () {
      expect(service, contains('Sdk.newDeviceLocalWithMemoryTarget('));
      expect(service, contains('64L * 1024 * 1024'));
      expect(service, contains('DEVICE_MEMORY_TARGET_BYTES'));
      // The plain constructor (24 MiB platform default) is
      // no longer the session device's construction.
      expect(service.contains('val dev = DeviceLocal('), isFalse);
      expect(service.contains('= DeviceLocal('), isFalse);
    });
  });

  group('build 2158 — items 3+4: device addresses and DNS', () {
    final service = kotlinSrc('UrVpnService.kt');
    final tun = service.substring(
      service.indexOf('private fun establishTun'),
      service.indexOf('private fun loadOrMintInstanceId'),
    );

    test('the TUN addresses are the device\'s own', () {
      expect(service, contains('dev.tunnelLocalAddress()'));
      expect(service, contains('dev.tunnelLocalAddressIpv6()'));
      expect(tun, contains('addAddress(localV4, 32)'));
      expect(
        tun,
        contains('Sdk.getTunnelLocalPrefixLengthIpv6().toInt()'),
      );
      // The invented addresses are gone from code AND prose.
      expect(service.contains('10.10.14.1'), isFalse);
      expect(service.contains('fdfe:dcba:9876::1'), isFalse);
      expect(tun.contains('addAddress("'), isFalse);
    });

    test('dual-stack follows the device, not the v6 DNS list', () {
      expect(tun, contains('if (!localV6.isNullOrEmpty())'));
      expect(tun.contains('if (dnsV6.isNotEmpty())'), isFalse);
    });

    test('the DNS fallback is the SDK mask identity, never 1.1.1.1', () {
      expect(tun, contains('Sdk.getDefaultTunnelDnsAddressIpv4()'));
      expect(tun, contains('Sdk.getDefaultTunnelDnsAddressIpv6()'));
      expect(service.contains('1.1.1.1'), isFalse);
    });

    test('DNS entries equal to the bound TUN address are dropped', () {
      expect(service, contains('.filter { it != localV4 }'));
      expect(service, contains('.filter { it != localV6 }'));
    });
  });

  group('build 2158 — item 5: the official route exclusions', () {
    final service = kotlinSrc('UrVpnService.kt');
    final routes = kotlinSrc('UrRoutes.kt');

    test('API 33+ excludes the RFC1918 scopes on the builder', () {
      expect(service, contains('Build.VERSION_CODES.TIRAMISU'));
      expect(service, contains('builder.excludeRoute('));
      expect(service, contains('IpPrefix(InetAddress.getByName("10.0.0.0"), 8)'));
      expect(
        service,
        contains('IpPrefix(InetAddress.getByName("172.16.0.0"), 12)'),
      );
      expect(
        service,
        contains('IpPrefix(InetAddress.getByName("192.168.0.0"), 16)'),
      );
    });

    test('the split tables carry the same exclusions', () {
      expect(service, contains('UrRoutes.ipv4CaptureRoutes()'));
      expect(service, contains('UrRoutes.ipv6CaptureRoutes()'));
      expect(routes, contains('UrRoute("10.0.0.0", 8)'));
      expect(routes, contains('UrRoute("172.16.0.0", 12)'));
      expect(routes, contains('UrRoute("192.168.0.0", 16)'));
      expect(routes, contains('UrRoute("fe80::", 10)'));
      expect(routes, contains('UrRoute("fc00::", 7)'));
      expect(routes, contains('UrRoute("ff00::", 8)'));
      expect(routes, contains('UrRoute("::1", 128)'));
    });
  });

  group('build 2158 — item 6: the warm device and the rebuild', () {
    final service = kotlinSrc('UrVpnService.kt');

    test('one holder owns the device for the process', () {
      expect(service, contains('object UrDeviceHolder'));
      expect(service, contains('UrDeviceHolder.sessionJwt == jwt'));
      // The device closes in exactly one place: the
      // holder, on a session replacement.
      expect('UrDeviceHolder.closeDevice()'.allMatches(service).length, 1);
      expect(
        'runCatching { device?.close() }'.allMatches(service).length,
        1,
      );
    });

    test('a disconnect clears the destination, not the device', () {
      final stop = service.substring(
        service.indexOf('private fun stopTunnel'),
        service.indexOf('override fun onRevoke'),
      );
      expect(stop, contains('clearDeviceDestination()'));
      expect(stop.contains('closeDevice'), isFalse);
      expect(stop, contains('closePacketFlow()'));
      // The helper is the one place the SDK call lives.
      final helper = service.substring(
        service.indexOf('private fun clearDeviceDestination'),
        service.indexOf('private fun fail()'),
      );
      expect(helper, contains('setConnectLocation(null)'));
    });

    test('a death earns one rebuild before teardown', () {
      expect(service, contains('MAX_SESSION_REBUILDS = 1'));
      expect(service, contains('sessionRebuilds < MAX_SESSION_REBUILDS'));
      expect(service, contains('rebuildPending'));
      expect(service, contains('rebuilding the tunnel'));
      // Stale pump callbacks stay silent: the generation
      // is captured per flow and bumped on every close.
      expect(service, contains('generation == ioLoopGeneration'));
      expect(service, contains('ioLoopGeneration++'));
    });

    test('providing stays pinned on the warm path too', () {
      // The per-connect pin in startTunnel (the 2156 test
      // counts the literal across the file; here the warm
      // reuse must not skip it).
      final start = service.substring(
        service.indexOf('private fun startTunnel'),
        service.indexOf('private fun connectLocation'),
      );
      expect(start, contains('dev.setProvideMode(Sdk.ProvideModeNone)'));
      expect(start, contains('dev.setRouteLocal(!inKillSwitch)'));
      expect(start, contains('ensureDevice(jwt)'));
    });
  });

  group('build 2158 — post-review locks (adversarial pass)', () {
    final service = kotlinSrc('UrVpnService.kt');

    test('B1: the watch loop owns a thread, never the worker', () {
      expect(
        service,
        contains('private fun watchStatus(dev: DeviceLocal, generation: Int)'),
      );
      expect(service, contains('thread.name = "ur-watch"'));
      expect(service.contains('private fun watchStatus()'), isFalse);
      // The watch polls ITS device and exits when its
      // generation is replaced.
      final watch = service.substring(
        service.indexOf('private fun watchStatus'),
        service.indexOf('private fun refreshExit'),
      );
      expect(watch, contains('dev.connectedProviderLocations'));
      expect(watch, contains('generation == ioLoopGeneration'));
    });

    test('H1: running is true before the packet flow opens', () {
      final start = service.substring(
        service.indexOf('private fun startTunnel'),
        service.indexOf('private fun connectLocation'),
      );
      expect(
        start.indexOf('UrStateStore.running = true'),
        lessThan(start.indexOf('openPacketFlow(dev)')),
      );
    });

    test('H2+M1: the rebuild is guarded and closes the flow first', () {
      final died = service.substring(
        service.indexOf('private fun onSessionDied'),
        service.indexOf('private fun closePacketFlow'),
      );
      expect(died, contains('catch (t: Throwable)'));
      final task = died.substring(died.indexOf('worker.execute'));
      expect(
        task.indexOf('closePacketFlow()'),
        lessThan(task.indexOf('rebuildPending.set(false)')),
      );
      // The claim itself is atomic: two signals for one
      // death can never queue two rebuilds.
      expect(died, contains('rebuildPending.compareAndSet(false, true)'));
      // Death signals are generation-scoped.
      expect(died, contains('if (generation != ioLoopGeneration) return'));
      expect(service, contains('private fun onSessionDied(generation: Int'));
    });

    test('H3: every teardown path clears the device destination', () {
      // Definition + fail + stopTunnel + onDestroy.
      expect('clearDeviceDestination()'.allMatches(service).length, 4);
      final fail = service.substring(
        service.indexOf('private fun fail()'),
        service.indexOf('private fun onSessionDied'),
      );
      expect(fail, contains('clearDeviceDestination()'));
      final destroy = service.substring(
        service.indexOf('override fun onDestroy'),
        service.indexOf('// Notifications.'),
      );
      expect(destroy, contains('clearDeviceDestination()'));
    });

    test('H4/M2: the state machine serializes on one lock', () {
      // startTunnel, fail, the rebuild, stopTunnel,
      // onDestroy.
      expect('synchronized(sessionLock)'.allMatches(service).length, 5);
      expect(service, contains('private val sessionLock = Any()'));
    });

    test('L6: the device addresses are read exactly once', () {
      expect('dev.tunnelLocalAddress()'.allMatches(service).length, 1);
      expect('dev.tunnelLocalAddressIpv6()'.allMatches(service).length, 1);
      final tun = service.substring(
        service.indexOf('private fun establishTun'),
        service.indexOf('private fun loadOrMintInstanceId'),
      );
      expect(tun.contains('tunnelLocalAddress'), isFalse);
      expect(tun, contains('localV4: String?'));
    });
  });

  group('build 2158 — the live channel contract', () {
    late Directory tempDir;
    late Map<String, String> vault;
    late List<MethodCall> channelCalls;
    late Map<String, Object> stateMap;
    late UrEngineController controller;
    final account = UrAccount(id: 'u1x0', label: 'Main');

    setUp(() async {
      tempDir = await Directory.systemTemp.createTemp('ember2158-');
      vault = {urNetworkVaultKey(account.id): 'urn_fixture 2158'};
      channelCalls = [];
      stateMap = {'available': true, 'running': false, 'connected': false};
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'),
              (call) async {
        channelCalls.add(call);
        switch (call.method) {
          case 'dataDir':
            return '${tempDir.path}/core';
          case 'urState':
            return stateMap;
          case 'urSetOn':
            stateMap = {
              'available': true,
              'running': true,
              'connected': true,
              'stage': 'up',
              'exitCountry': 'United States',
              'exitCode': 'US',
              'up': 10,
              'down': 20,
            };
            return null;
          case 'urStop':
            stateMap = {'available': true, 'running': false};
            return null;
          default:
            return null;
        }
      });
      controller = UrEngineController();
      controller.accountsProvider = () => [account];
      controller.clientFactory = (_) => UrNetworkClient(
        apiKey: 'urn_fixture 2158',
        transport: (method, uri, {headers = const {}, jsonBody}) async {
          final exp = DateTime.now().millisecondsSinceEpoch ~/ 1000 +
              30 * 24 * 3600;
          return UrHttpResponse(
            200,
            jsonEncode({
              'by_client_jwt': fixtureJwt(exp),
              'client_id': 'client-1',
            }),
          );
        },
      );
      controller.secretLoad = (k) async => vault[k];
      controller.secretStore = (k, v) async {
        vault[k] = v;
        return true;
      };
      controller.secretDelete = (k) async {
        vault.remove(k);
      };
    });

    tearDown(() async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), null);
      await controller.disconnect().catchError((_) {});
      controller.dispose();
      for (var i = 0; i < 10; i++) {
        try {
          await tempDir.delete(recursive: true);
          break;
        } on FileSystemException {
          await Future<void>.delayed(const Duration(milliseconds: 100));
        }
      }
    });

    test('a connect sends no mtu key at all', () async {
      await controller.connect();
      final setOn = channelCalls.singleWhere((c) => c.method == 'urSetOn');
      final args = setOn.arguments as Map;
      expect(args.containsKey('mtu'), isFalse);
      expect(args['on'], isTrue);
      expect(args['locationId'], '');
      expect((args['jwt'] as String), isNotEmpty);
      expect(controller.state.connected, isTrue);
    });
  });

  test('pubspec is 2.2.0+2158', () {
    expect(
      File('pubspec.yaml').readAsStringSync(),
      // PIN UPDATED by build 2169: version pin re-pointed 2168 → 2169.
      // PIN UPDATED by build 2170: version pin re-pointed 2169 → 2170.
      // PIN UPDATED by build 2179: version pin re-pointed 2178 → 2179.
      // PIN UPDATED by build 2180: version pin re-pointed 2179 → 2180.
      // PIN UPDATED by build 2181: version pin re-pointed 2180 → 2181.
      // PIN UPDATED by build 2182: version pin re-pointed 2181 → 2182.
      contains('version: 2.2.0+2188'),
    );
  });
}
