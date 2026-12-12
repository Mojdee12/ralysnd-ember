// Build 2171 — regression locks + host contract tests for
// the M-1..M-5 / L-1..L-8 fix list. Behavioural tests use
// real payloads and local fake servers; the Kotlin and
// source-shape items are pinned at the source level (the
// Kotlin compile itself is proven by CI).

import 'dart:convert';
import 'dart:math';
import 'dart:io';

import 'package:firefox_vpn/ui/ember/ember_shell.dart';
import 'package:firefox_vpn/xray/cf_scanner.dart';
import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/fallback_groups.dart';
import 'package:firefox_vpn/xray/link_parser.dart';
import 'package:firefox_vpn/xray/tls_cert_pin.dart';
import 'package:firefox_vpn/xray/traffic_history.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:flutter_test/flutter_test.dart';

String _read(String path) => File(path).readAsStringSync();

Profile _p(String id, String sub, {String country = '', int delayMs = -1}) =>
    Profile(
      id: id,
      protocol: Protocol.vless,
      address: '$id.example.com',
      port: 443,
      uuidOrPassword: 'u-$id',
    )..subscriptionId = sub
      ..delayMs = delayMs
      ..exitCountryCode = country;

void main() {
  group('Build 2171 — manifest', () {
    test('pubspec is build 2171', () {
      // PIN UPDATED by build 2179: version pin re-pointed 2178 → 2179.
      // PIN UPDATED by build 2180: version pin re-pointed 2179 → 2180.
      // PIN UPDATED by build 2181: version pin re-pointed 2180 → 2181.
      // PIN UPDATED by build 2182: version pin re-pointed 2181 → 2182.
      expect(_read('pubspec.yaml'), contains('version: 2.2.0+2192'));
    });
  });

  group('M-2 — REALITY serverName falls back to the address', () {
    test('a REALITY link with NO sni emits serverName == address', () {
      final p = parseLink(
        'vless://11111111-1111-1111-1111-111111111111@reality.example.com:443'
        '?security=reality&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=abcd#R',
      );
      expect(p, isNotNull);
      expect(p!.sni, isEmpty);
      final out = buildOutbound(p, XraySettings());
      final reality = (out!['streamSettings'] as Map)['realitySettings'] as Map;
      expect(reality['serverName'], 'reality.example.com');
    });

    test('a REALITY link WITH sni keeps the sni verbatim', () {
      final p = parseLink(
        'vless://11111111-1111-1111-1111-111111111111@reality.example.com:443'
        '?security=reality&sni=cdn.example.org&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=abcd#R',
      );
      final out = buildOutbound(p!, XraySettings());
      final reality = (out!['streamSettings'] as Map)['realitySettings'] as Map;
      expect(reality['serverName'], 'cdn.example.org');
    });
  });

  group('M-4 — probeCfEdge sees a status line split across chunks', () {
    test('split HTTP/ status line still counts as an answer', () async {
      final ctx = SecurityContext()
        ..useCertificateChain('test/fixtures/build2171_tls_cert.pem')
        ..usePrivateKey('test/fixtures/build2171_tls_key.pem');
      final server = await SecureServerSocket.bind(
        '127.0.0.1',
        443,
        ctx,
        requestClientCertificate: false,
      );
      final sub = server.listen((socket) {
        socket.listen((_) async {
          // The status line arrives in two TCP chunks.
          socket.write('HT');
          await socket.flush();
          await Future<void>.delayed(const Duration(milliseconds: 250));
          socket.write('TP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n');
          await socket.flush();
          socket.destroy();
        });
      });
      try {
        final ms = await probeCfEdge(
          '127.0.0.1',
          'example.test',
          timeout: const Duration(seconds: 5),
        );
        expect(ms, greaterThanOrEqualTo(0),
            reason: 'a split status line must not drop a healthy edge');
      } finally {
        await sub.cancel();
        await server.close();
      }
    });
  });

  group('M-3 — fetchCurrentTlsCertPin honours serverName (SNI)', () {
    test('the ClientHello carries the requested SNI, not the host', () async {
      final server = await ServerSocket.bind('127.0.0.1', 0);
      final captured = <int>[];
      final sub = server.listen((socket) {
        socket.listen((data) {
          captured.addAll(data);
          socket.destroy();
        });
      });
      try {
        final pin = await fetchCurrentTlsCertPin(
          '127.0.0.1',
          server.port,
          serverName: 'sni.example.test',
          timeout: const Duration(seconds: 3),
        );
        // The fake server never completes a handshake, so no
        // cert is presented — the null contract holds…
        expect(pin, isNull);
        await Future<void>.delayed(const Duration(milliseconds: 100));
        // …but the ClientHello it received names the SNI.
        final hello = String.fromCharCodes(captured);
        expect(hello.contains('sni.example.test'), isTrue,
            reason: 'SNI must be the serverName argument');
      } finally {
        await sub.cancel();
        await server.close();
      }
    });

    test('against a real local TLS server the pin is captured', () async {
      final ctx = SecurityContext()
        ..useCertificateChain('test/fixtures/build2171_tls_cert.pem')
        ..usePrivateKey('test/fixtures/build2171_tls_key.pem');
      final server = await SecureServerSocket.bind('127.0.0.1', 0, ctx);
      final sub = server.listen((socket) => socket.drain<void>().then((_) {}));
      try {
        final pin = await fetchCurrentTlsCertPin(
          '127.0.0.1',
          server.port,
          serverName: 'example.test',
          timeout: const Duration(seconds: 5),
        );
        expect(pin, isNotNull);
        expect(pin, hasLength(64));
        // Same endpoint without an SNI override presents the
        // same certificate.
        final pin2 = await fetchCurrentTlsCertPin(
          '127.0.0.1',
          server.port,
          timeout: const Duration(seconds: 5),
        );
        expect(pin2, pin);
      } finally {
        await sub.cancel();
        await server.close();
      }
    });
  });

  group('L-3 — IPv4 octet validation', () {
    test('out-of-range octets are outside every CIDR', () {
      expect(ipInCidr('256.1.1.1', '0.0.0.0/0'), isFalse);
      expect(ipInCidr('104.16.0.256', '104.16.0.0/14'), isFalse);
      expect(ipInCidr('1.2.3', '0.0.0.0/0'), isFalse);
      expect(ipInCidr('1.2.3.4.5', '0.0.0.0/0'), isFalse);
    });

    test('legitimate addresses and sampling still work', () {
      expect(ipInCidr('104.16.0.1', '104.16.0.0/14'), isTrue);
      expect(ipInCidr('104.20.0.1', '104.16.0.0/14'), isFalse);
      final sampled = sampleIpInCidr('104.16.0.0/14', Random(7));
      expect(ipInCidr(sampled, '104.16.0.0/14'), isTrue);
    });
  });

  group('L-2 — excluded countries match case-insensitively', () {
    test('fallbackOrder + priorityEarlierMembers honour lowercase', () {
      final cur = _p('cur', 'g', country: 'NL');
      final ir = _p('ir', 'g', country: 'IR');
      final de = _p('de', 'g', country: 'DE');
      final all = [ir, de, cur];
      expect(
        fallbackOrder(all: all, current: cur, excludedCountryCodes: {'ir'})
            .map((p) => p.id),
        ['de'],
      );
      expect(
        priorityEarlierMembers(all, cur, excludedCountryCodes: {'ir'})
            .map((p) => p.id),
        ['de'],
      );
      expect(
        priorityHead2162(all: all, current: cur, excludedCountryCodes: {'ir'})?.id,
        'de',
      );
    });

    test('planFastestPrune honours lowercase exclusions', () {
      final ir = _p('ir', 'g', country: 'IR', delayMs: 10);
      final de = _p('de', 'g', country: 'DE', delayMs: 20);
      final fr = _p('fr', 'g', country: 'FR', delayMs: 30);
      final plan = planFastestPrune([ir, de, fr], 1,
          excludedCountries: {'ir'});
      expect(plan.keep.map((p) => p.id), ['de']);
    });
  });

  group('L-1 — relockDue bases the decision on monotonic elapsed', () {
    test('a backward wall-clock jump cannot extend the unlock', () {
      final t0 = DateTime(2026, 12, 5, 12);
      // Wall clock says only 5 s passed (clock moved back),
      // but the monotonic anchor says 10 minutes did.
      expect(
        relockDue(
          backgroundedAt: t0,
          resumedAt: t0.add(const Duration(seconds: 5)),
          monotonicElapsed: const Duration(minutes: 10),
        ),
        isTrue,
      );
      // And the converse: monotonic under grace stays unlocked
      // even if the wall clock leapt forward.
      expect(
        relockDue(
          backgroundedAt: t0,
          resumedAt: t0.add(const Duration(hours: 2)),
          monotonicElapsed: const Duration(seconds: 5),
        ),
        isFalse,
      );
      // No anchor: the historical wall-clock behaviour stands.
      expect(
        relockDue(
            backgroundedAt: t0,
            resumedAt: t0.add(const Duration(seconds: 29))),
        isFalse,
      );
    });

    test('the shell starts a Stopwatch at backgrounding', () {
      final shell = _read('lib/ui/ember/ember_shell.dart');
      expect(shell, contains('_backgroundedClock = Stopwatch()..start()'));
      expect(shell, contains('monotonicElapsed: bgClock?.elapsed'));
    });
  });

  group('L-7 — traffic history flush keeps a mid-write record dirty', () {
    test('record() during flush survives to the next flush', () async {
      final dir = await Directory.systemTemp.createTemp('th2171');
      addTearDown(() => dir.delete(recursive: true));
      final store = TrafficHistoryStore(
        file: File('${dir.path}/traffic-history.json'),
      );
      final now = DateTime.now().millisecondsSinceEpoch;
      store.record('p1', 10, 20, now);
      final flushing = store.flush();
      // Lands while the write is awaited.
      store.record('p1', 5, 5, now);
      await flushing;
      expect(store.dirty, isTrue,
          reason: 'the mid-write record must stay dirty');
      await store.flush();
      expect(store.dirty, isFalse);
      final doc = jsonDecode(
        await File('${dir.path}/traffic-history.json').readAsString(),
      ) as Map<String, dynamic>;
      final buckets = (doc['profiles'] as Map)['p1'] as List;
      expect(buckets.single[1], 15);
      expect(buckets.single[2], 25);
    });
  });

  group('M-1 / M-5 / L-4 / L-5 / L-6 / L-8 — source locks', () {
    test('M-1: clearLogs clears every file readLogs displays', () {
      final c = _read('lib/xray/xray_controller.dart');
      final body = c.substring(c.indexOf('Future<void> clearLogs()'));
      expect(body, contains("'awg-stderr.log.old'"));
    });

    test('M-5: the DNS test guards its sidecar save separately', () {
      final c = _read('lib/xray/xray_controller.dart');
      final start = c.indexOf('Future<Map<String, int>> testDnsPings');
      final body = c.substring(start, c.indexOf('testPresetDns', start));
      expect(body, contains('Persistence failed; the probe results stand.'));
      expect(body, contains("if (e.message == 'sidecar-busy') rethrow;"));
      // The guarded save still precedes the return of results.
      expect(body.indexOf('await _saveStatsSidecar()') <
          body.lastIndexOf('return results;'), isTrue);
    });

    test('L-4: the DoH body read is timeout-bounded', () {
      final s = _read('lib/xray/cf_scanner.dart');
      final start = s.indexOf('Future<List<String>> resolveViaDoh');
      final body = s.substring(start, s.indexOf('scanCfEdges', start));
      expect(body, contains('.timeout(const Duration(seconds: 6))'));
    });

    test('L-5: the aether dataProbe catch logs before failing', () {
      final k = _read(
          'android/app/src/main/kotlin/com/ralysnd/ember/XrayVpnService.kt');
      final i = k.indexOf('watchedSlot.dataProbe()');
      final slice = k.substring(i, i + 700);
      expect(slice, contains('Log.e(TAG, "aether dataProbe threw", e)'));
      expect(slice, contains('CrashLog.append'));
    });

    test('L-6: Psiphon onDestroy shuts the worker down', () {
      final k = _read(
          'android/app/src/main/kotlin/com/ralysnd/ember/PsiphonVpnService.kt');
      final body = k.substring(k.indexOf('override fun onDestroy()'));
      expect(body, contains('ladderScheduler.shutdownNow()'));
      expect(body, contains('worker.shutdownNow()'));
    });

    test('L-8: OpenVPN rotation counts UTF-8 bytes', () {
      final k = _read(
          'android/app/src/main/kotlin/com/ralysnd/ember/OpenVpnService.kt');
      expect(k, contains('line.toByteArray(Charsets.UTF_8).size + 1'));
      expect(k.contains('val n = line.length + 1'), isFalse);
    });
  });
}
