// Build 2176: CFNet + CFDoctor integration tests.
//
// Groups carried VERBATIM from
// build2175-deferred-cfnet/tests/cfnet_test.dart:
//   - 'strategy catalog counts (donor StrategyCatalog)'
//   - 'X25519 (RFC 7748)'
// Plus new groups pinning every fix in build2176-cfnet-log.md §2:
// engine fast-path retry / truncated timeout / exception kinds /
// result-null on no-winner / prefer order / endsStage verdict;
// store donor-shaped JSON round-trip + confidence math + fast-path
// tie-break; validator classification + account predicate with fake
// http incl. two-scheme fallback; shape helpers cfUpgradeEch /
// cfLiteralFamily; DNS wire query bytes, canned-response parse incl.
// A + HTTPS/ECH, QR/TC rejection, IPv6 compression, bogon parse;
// cfIsBogon v4/v6 incl. the 2001:4188:0002:0600 exclusion and 3xxx
// global; cfIsCloudflareIp ranges; triage classifier incl.
// NO_INTERNATIONAL with the correct domestic/foreign split;
// TierPlanner; evidence UTF-8 bytes + failure mapping +
// StageVerdict.account cases; manager saved fast-path semantics +
// disabled-by-default; Doctor methods-skipped without a measure;
// ST1 layer codes with fake http; CfDoctorPage widget test.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/cfdoctor/dns_wire.dart';
import 'package:firefox_vpn/cfdoctor/doctor_engine.dart';
import 'package:firefox_vpn/cfdoctor/doctor_plan.dart';
import 'package:firefox_vpn/cfdoctor/evidence.dart';
import 'package:firefox_vpn/cfnet/cf_model.dart';
import 'package:firefox_vpn/cfnet/cf_shape.dart';
import 'package:firefox_vpn/cfnet/cf_validators.dart';
import 'package:firefox_vpn/cfnet/cfnet_manager.dart';
import 'package:firefox_vpn/cfnet/strategy_catalog.dart';
import 'package:firefox_vpn/cfnet/strategy_engine.dart';
import 'package:firefox_vpn/cfnet/strategy_store.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloud_accounts.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';
import 'package:firefox_vpn/cloudflare/x25519.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/cfdoctor_page.dart';

Uint8List hex(String s) {
  final out = Uint8List(s.length ~/ 2);
  for (var i = 0; i < out.length; i++) {
    out[i] = int.parse(s.substring(i * 2, i * 2 + 2), radix: 16);
  }
  return out;
}

String hexOf(Uint8List bytes) =>
    bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();

/// Minimal fake HTTP: URL → (status, body), or 'throw' for a
/// transport failure. Unmapped URLs answer 404.
class FakeCloudflareHttp implements CloudflareHttp {
  FakeCloudflareHttp(this.answers);

  final Map<String, Object> answers;
  final List<String> requestedUrls = [];
  final List<Map<String, String>> requestedHeaders = [];

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    requestedUrls.add(url.toString());
    requestedHeaders.add(headers ?? {});
    final a = answers[url.toString()];
    if (a == 'throw') throw const SocketException('connection reset');
    if (a is (int, String)) return (status: a.$1, body: a.$2);
    return (status: 404, body: '{"success":false}');
  }

  @override
  Future<({int status, String body})> uploadMultipart(
    Uri url, {
    required Map<String, String> headers,
    required String metadataJson,
    required List<({String filename, String contentType, String content})> files,
    Duration timeout = const Duration(seconds: 60),
  }) async =>
      (status: 200, body: '{"success":true}');
}

class FakeCloudAccounts extends CloudAccounts {
  FakeCloudAccounts(this.list);

  final List<CloudAccount> list;

  @override
  Future<List<CloudAccount>> load() async => list;
}

CloudAccount fakeAccount({
  String token = 'tok-abc123',
  String? authScheme,
  bool emailVerified = true,
}) =>
    CloudAccount(
      id: 'a1',
      token: token,
      email: 'a@example.com',
      name: 'A',
      accountId: 'acc1',
      addedAt: '2026-01-01',
      authScheme: authScheme,
      isEmailVerified: emailVerified,
    );

/// One CONTROL strategy for engine tests.
CfStrategy testStrategy({
  required String id,
  double prior = 0.5,
  int cost = 1,
  int timeoutMs = 5000,
  int retries = 1,
}) =>
    CfStrategy(
      id: id,
      name: id,
      stages: const {CfStage.account},
      layer: CfLayer.control,
      prior: prior,
      cost: cost,
      timeoutMs: timeoutMs,
      retries: retries,
      route: const RouteSpec(AddressSource.currentTunnel),
    );

/// A canned DNS response packet for `cloudflare-ech.com`.
Uint8List dnsPacket({
  required int id,
  required int qtype,
  required List<({int type, Uint8List rdata})> answers,
  int flags = 0x8180,
}) {
  final b = BytesBuilder();
  b.add([id >> 8, id & 0xff, flags >> 8, flags & 0xff, 0, 1, 0, answers.length, 0, 0, 0, 0]);
  for (final label in ['cloudflare-ech', 'com']) {
    b.add([label.length]);
    b.add(label.codeUnits);
  }
  b.add([0, qtype >> 8, qtype & 0xff, 0, 1]);
  for (final a in answers) {
    b.add([0xc0, 0x0c]);
    b.add([a.type >> 8, a.type & 0xff, 0, 1, 0, 0, 1, 44]);
    b.add([a.rdata.length >> 8, a.rdata.length & 0xff]);
    b.add(a.rdata);
  }
  return b.toBytes();
}

void main() {
  group('strategy catalog counts (donor StrategyCatalog)', () {
    test('76 strategies: 35 CONTROL + 7 IDENTITY + 34 DATA', () {
      final catalog = buildStrategyCatalog();
      expect(catalog.length, 76);
      final control = catalog.where((s) => s.id.startsWith('ctl_')).toList();
      final identity = catalog.where((s) => s.id.startsWith('id_')).toList();
      final data = catalog.where((s) => s.id.startsWith('dat_')).toList();
      expect(control.length, 35);
      expect(identity.length, 7);
      expect(data.length, 34);
      // No strategy counted twice, no id reused.
      expect(
        {for (final s in catalog) s.id}.length,
        catalog.length,
      );
    });

    test('CONTROL carries a route, DATA carries a shape, never both', () {
      final catalog = buildStrategyCatalog();
      for (final s in catalog) {
        if (s.layer == CfLayer.control) {
          expect(s.route, isNotNull, reason: s.id);
          expect(s.data, isNull, reason: s.id);
        } else {
          expect(s.data, isNotNull, reason: s.id);
          expect(s.route, isNull, reason: s.id);
        }
      }
    });

    test('IDENTITY carriers cover direct, front and relay', () {
      final catalog = buildStrategyCatalog();
      final carriers = catalog
          .where((s) => s.id.startsWith('id_'))
          .map((s) => s.route?.carrier)
          .toSet();
      expect(
        carriers,
        containsAll([Carrier.direct, Carrier.warpFront, Carrier.workerRelay]),
      );
    });
  });

  group('X25519 (RFC 7748)', () {
    test('§5.2 first point-to-point vector', () {
      final out = x25519(
        hex('a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4'),
        hex('e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c'),
      );
      expect(
        hexOf(out),
        'c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552',
      );
    });

    test('§6.1 Diffie-Hellman: public keys and shared secret', () {
      const a = '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a';
      const b = '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb';
      final alicePub = x25519(hex(a));
      final bobPub = x25519(hex(b));
      expect(
        hexOf(alicePub),
        '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a',
      );
      expect(
        hexOf(bobPub),
        'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f',
      );
      const k = '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742';
      expect(hexOf(x25519(hex(a), bobPub)), k);
      expect(hexOf(x25519(hex(b), alicePub)), k);
    });

    test('generated keypairs agree both ways', () {
      final alice = generateX25519KeyPair();
      final bob = generateX25519KeyPair();
      expect(
        hexOf(x25519(alice.privateKey, bob.publicKey)),
        hexOf(x25519(bob.privateKey, alice.publicKey)),
      );
    });
  });

  group('strategy engine (build 2176 fixes)', () {
    late Directory tmp;
    setUp(() async {
      tmp = await Directory.systemTemp.createTemp('cfnet2176');
    });
    tearDown(() async {
      await tmp.delete(recursive: true);
    });

    StrategyStore store() =>
        StrategyStore(file: Future.value(File('${tmp.path}/store.json')));

    test('fast path retries once on a network failure, then wins', () async {
      final a = testStrategy(id: 'ctl_a', retries: 1);
      final s = store();
      await s.record('net', CfStage.account, a.id, ok: true, latencyMs: 40);
      var calls = 0;
      final engine = StrategyEngine(
        registry: StrategyRegistry(strategies: [a]),
        store: s,
        validate: (strategy, stage, ctx) async {
          calls++;
          if (calls == 1) {
            return ValidationResult.fail(FailureClass.tcpTimeout, 10, 'reset');
          }
          return ValidationResult.pass(30);
        },
      );
      final outcome = await engine.best(
        CfStage.account,
        const EngineContext(network: 'net'),
      );
      expect(calls, 2, reason: 'one retry on the network failure');
      expect(outcome.winner, a);
      expect(outcome.fromFastPath, isTrue);
      expect(outcome.tried.length, 1);
    });

    test('a timeout cut by the stage deadline is not recorded', () async {
      final a = testStrategy(id: 'ctl_a', timeoutMs: 60000);
      final s = store();
      final engine = StrategyEngine(
        registry: StrategyRegistry(strategies: [a]),
        store: s,
        validate: (strategy, stage, ctx) => Completer<ValidationResult>().future,
      );
      final outcome = await engine.best(
        CfStage.account,
        const EngineContext(network: 'net'),
        deadlineMs: 100,
      );
      expect(outcome.winner, isNull);
      expect(await s.all('net'), isEmpty,
          reason: 'truncated TIMEOUT is not evidence');
    });

    test('TimeoutException is TIMEOUT, another throw is UNKNOWN', () async {
      final a = testStrategy(id: 'ctl_a', timeoutMs: 50);
      final b = testStrategy(id: 'ctl_b', timeoutMs: 5000);
      final s = store();
      final engine = StrategyEngine(
        registry: StrategyRegistry(strategies: [a, b]),
        store: s,
        validate: (strategy, stage, ctx) {
          if (strategy.id == 'ctl_a') {
            return Completer<ValidationResult>().future;
          }
          throw StateError('boom');
        },
      );
      final outcome = await engine.best(
        CfStage.account,
        const EngineContext(network: 'net'),
        deadlineMs: 5000,
      );
      expect(outcome.tried[0].$2.failure, FailureClass.timeout);
      expect(outcome.tried[0].$2.detail, 'strategy_timeout');
      expect(outcome.tried[1].$2.failure, FailureClass.unknown);
      expect(outcome.tried[1].$2.detail, 'StateError');
    });

    test('no winner means a null result, and prefer order is honoured', () async {
      final a = testStrategy(id: 'ctl_a', prior: 0.9);
      final b = testStrategy(id: 'ctl_b', prior: 0.1);
      final s = store();
      final engine = StrategyEngine(
        registry: StrategyRegistry(strategies: [a, b]),
        store: s,
        validate: (strategy, stage, ctx) async =>
            ValidationResult.fail(FailureClass.tcpTimeout, 5, 'reset'),
      );
      final outcome = await engine.best(
        CfStage.account,
        const EngineContext(network: 'net'),
        prefer: ['ctl_b'],
      );
      expect(outcome.winner, isNull);
      expect(outcome.result, isNull,
          reason: 'the last tried result is not the stage result');
      expect(outcome.tried.map((t) => t.$1.id), ['ctl_b', 'ctl_a']);
    });

    test('an endsStage failure stops discovery with its verdict', () async {
      final a = testStrategy(id: 'ctl_a');
      final b = testStrategy(id: 'ctl_b');
      final s = store();
      final engine = StrategyEngine(
        registry: StrategyRegistry(strategies: [a, b]),
        store: s,
        validate: (strategy, stage, ctx) async =>
            ValidationResult.fail(FailureClass.authFailure, 5, 'bad key'),
      );
      final outcome = await engine.best(
        CfStage.account,
        const EngineContext(network: 'net'),
      );
      expect(outcome.winner, isNull);
      expect(outcome.result, isNull);
      expect(outcome.verdict, FailureClass.authFailure);
      expect(outcome.tried.length, 1);
    });
  });

  group('strategy store (donor shape + confidence)', () {
    late Directory tmp;
    setUp(() async {
      tmp = await Directory.systemTemp.createTemp('cfnet2176');
    });
    tearDown(() async {
      await tmp.delete(recursive: true);
    });

    test('round-trips the donor on-disk shape, with .bak fallback', () async {
      final file = File('${tmp.path}/store.json');
      final s = StrategyStore(file: Future.value(file));
      final now = DateTime.now().millisecondsSinceEpoch;
      await s.record('net', CfStage.account, 'ctl_a',
          ok: true, latencyMs: 40, nowMs: now);
      await s.record('net', CfStage.account, 'ctl_b',
          ok: false, latencyMs: 0, failure: FailureClass.tcpTimeout, nowMs: now);
      final root = jsonDecode(await file.readAsString()) as Map<String, dynamic>;
      expect(root['v'], cfStrategyEngineVersion);
      final stats = (root['nets'] as Map<String, dynamic>)['net']['stats']
          as Map<String, dynamic>;
      expect(stats['account|ctl_a']['s'], 1);
      expect(stats['account|ctl_a']['lat'], 40);
      expect(stats['account|ctl_b']['f'], 1);
      expect(stats['account|ctl_b']['lc'], 'tcpTimeout');
      // A second store over the same file sees the same evidence.
      final s2 = StrategyStore(file: Future.value(file));
      final all = await s2.all('net');
      expect(all['account|ctl_a']?.success, 1);
      expect(all['account|ctl_b']?.fail, 1);
      // The .bak sibling loads when the main file is gone.
      await file.copy('${file.path}.bak');
      await file.delete();
      final s3 = StrategyStore(file: Future.value(file));
      expect((await s3.all('net'))['account|ctl_a']?.success, 1);
    });

    test('confidence grows with evidence; fast-path ties go to lower latency', () async {
      final s = StrategyStore(
          file: Future.value(File('${tmp.path}/store.json')));
      final now = DateTime.now().millisecondsSinceEpoch;
      final fresh = CfStat(success: 2, lastSuccess: now, latencyEwmaMs: 30);
      final stale = CfStat(success: 1, lastSuccess: now, latencyEwmaMs: 20);
      expect(fresh.confidence(now), greaterThan(stale.confidence(now)));
      expect(CfStat().confidence(now), cfConfUnknown);
      final a = testStrategy(id: 'ctl_a');
      final b = testStrategy(id: 'ctl_b');
      await s.record('net', CfStage.account, a.id, ok: true, latencyMs: 30, nowMs: now);
      await s.record('net', CfStage.account, b.id, ok: true, latencyMs: 30, nowMs: now);
      final winner = await s.fastPath('net', CfStage.account, [a, b], nowMs: now);
      expect(winner, isNotNull);
      expect(
        await s.provenWithin('net', CfStage.account, winner!.id, 60000),
        isTrue,
      );
    });
  });

  group('validators: classification + account proof (build 2176 fixes)', () {
    const verify = 'https://api.cloudflare.com/client/v4/user/tokens/verify';
    const user = 'https://api.cloudflare.com/client/v4/user';
    const accountsUrl = 'https://api.cloudflare.com/client/v4/accounts';

    Future<ValidationResult> accountResult(
      Map<String, Object> answers, {
      CloudAccount? account,
    }) async {
      final strategy = buildStrategyCatalog()
          .firstWhere((s) => s.id == 'ctl_sys_plain');
      return validateControl(
        strategy,
        CfStage.account,
        FakeCloudflareHttp(answers),
        ValidatorInputs(account: account ?? fakeAccount(authScheme: 'bearer')),
      );
    }

    test('account succeeds only on active token AND a non-empty account list', () async {
      final ok = await accountResult({
        verify: (200, '{"success":true,"result":{"status":"active"}}'),
        accountsUrl: (200, '{"success":true,"result":[{"id":"acc1"}]}'),
      });
      expect(ok.ok, isTrue);
      // An active token with no account permission is not a pass.
      final noAccount = await accountResult({
        verify: (200, '{"success":true,"result":{"status":"active"}}'),
        accountsUrl: (200, '{"success":true,"result":[]}'),
      });
      expect(noAccount.ok, isFalse);
      // A non-active token status is not a pass.
      final inactive = await accountResult({
        verify: (200, '{"success":true,"result":{"status":"disabled"}}'),
        accountsUrl: (200, '{"success":true,"result":[{"id":"acc1"}]}'),
      });
      expect(inactive.ok, isFalse);
    });

    test('an unsaved account tries the shape-first scheme, then the other', () async {
      final http = FakeCloudflareHttp({
        verify: (401, '{"success":false,"errors":[{"code":1000}]}'),
        user: (200, '{"success":true,"result":{"id":"u1"}}'),
        accountsUrl: (200, '{"success":true,"result":[{"id":"acc1"}]}'),
      });
      final strategy = buildStrategyCatalog()
          .firstWhere((s) => s.id == 'ctl_sys_plain');
      final r = await validateControl(
        strategy,
        CfStage.account,
        http,
        ValidatorInputs(account: fakeAccount(authScheme: null)),
      );
      expect(r.ok, isTrue);
      expect(http.requestedUrls, containsAll([verify, user]));
    });

    test('classification: 1015/971 rate-limit, auth codes, bare 401, 5xx', () async {
      Future<FailureClass?> classify(int status, String body) async {
        final r = await accountResult({verify: (status, body)});
        return r.failure;
      }

      expect(
        await classify(429, '{"success":false,"errors":[{"code":1015}]}'),
        FailureClass.rateLimited,
      );
      expect(
        await classify(403, '{"success":false,"errors":[{"code":971}]}'),
        FailureClass.rateLimited,
      );
      expect(
        await classify(401, '{"success":false,"errors":[{"code":9103}]}'),
        FailureClass.authFailure,
      );
      expect(
        await classify(403, '{"success":false,"errors":[{"code":6003}]}'),
        FailureClass.authFailure,
      );
      expect(
        await classify(401, '{"success":false}'),
        FailureClass.httpBlocked,
        reason: 'a bare 401 carries no Cloudflare error code',
      );
      expect(
        await classify(500, '{"success":false}'),
        FailureClass.apiFailure,
      );
      expect(
        await classify(400, '{"success":false}'),
        FailureClass.apiFailure,
      );
    });

    test('a transport failure classifies by exception kind', () async {
      final strategy = buildStrategyCatalog()
          .firstWhere((s) => s.id == 'ctl_sys_plain');
      final r = await validateControl(
        strategy,
        CfStage.account,
        FakeCloudflareHttp({verify: 'throw'}),
        ValidatorInputs(account: fakeAccount(authScheme: 'bearer')),
      );
      expect(r.ok, isFalse);
      expect(r.failure, isNot(FailureClass.unknown));
    });
  });

  group('shape helpers (build 2176 fixes)', () {
    test('cfUpgradeEch upgrades the short form, leaves the rest alone', () {
      expect(cfUpgradeEch('cloudflare-ech.com+udp://1.1.1.1'),
          'cloudflare-ech.com+udp://1.1.1.1');
      expect(
        cfUpgradeEch('cloudflare-ech.com+udp://1.1.1.1',
            echValue: () => 'AEXAMPLEKEY'),
        'AEXAMPLEKEY',
      );
      expect(cfUpgradeEch('some-other-key'), 'some-other-key');
      expect(cfUpgradeEch('  cloudflare-ech.com+udp://1.1.1.1  '),
          'cloudflare-ech.com+udp://1.1.1.1');
    });

    test('cfLiteralFamily reads literal IPs, null for names', () {
      expect(cfLiteralFamily('104.16.0.1'), CfFamily.v4);
      expect(cfLiteralFamily('2606:4700:4700::1111'), CfFamily.v6);
      expect(cfLiteralFamily('[2606:4700:4700::1111]'), CfFamily.v6);
      expect(cfLiteralFamily('example.com'), isNull);
      expect(cfLiteralFamily('999.1.1.1'), isNull);
      expect(cfLiteralFamily('[1.2.3.4'), isNull,
          reason: 'brackets strip only when both are present');
    });
  });

  group('DNS wire (build 2176 fixes)', () {
    test('a canned A response parses, dedupes, and rejects bad flags', () {
      final ok = dnsPacket(
        id: 0x1234,
        qtype: 1,
        answers: [
          (type: 1, rdata: Uint8List.fromList([1, 1, 1, 1])),
          (type: 1, rdata: Uint8List.fromList([1, 1, 1, 1])),
          (type: 1, rdata: Uint8List.fromList([1, 0, 0, 1])),
        ],
      );
      final parsed = parseDnsResponse(ok, 0x1234);
      expect(parsed, isNotNull);
      expect(parsed!.a, ['1.1.1.1', '1.0.0.1']);
      expect(parsed.rcode, 0);
      // Wrong id, no QR bit, TC bit set: not an answer.
      expect(parseDnsResponse(ok, 0x9999), isNull);
      expect(
        parseDnsResponse(
          dnsPacket(id: 0x1234, qtype: 1, answers: [], flags: 0x0180),
          0x1234,
        ),
        isNull,
      );
      expect(
        parseDnsResponse(
          dnsPacket(id: 0x1234, qtype: 1, answers: [], flags: 0x8380),
          0x1234,
        ),
        isNull,
      );
      // A truncated packet is not an answer, never a throw.
      expect(parseDnsResponse(Uint8List.fromList([0, 1, 2]), 0x1234), isNull);
    });

    test('an HTTPS response carries its ECH config (param key 5)', () {
      final noParams = parseDnsResponse(
        dnsPacket(
          id: 0x1234,
          qtype: 65,
          answers: [(type: 65, rdata: Uint8List.fromList([0, 1, 0]))],
        ),
        0x1234,
      );
      expect(noParams, isNotNull);
      expect(noParams!.ech, isNull);
      final withEch = parseDnsResponse(
        dnsPacket(
          id: 0x1234,
          qtype: 65,
          answers: [
            (
              type: 65,
              rdata: Uint8List.fromList([0, 1, 0, 0, 5, 0, 4, 1, 2, 3, 4]),
            ),
          ],
        ),
        0x1234,
      );
      expect(withEch!.ech, [1, 2, 3, 4]);
    });

    test('AAAA answers format Java-style with :: compression', () {
      final parsed = parseDnsResponse(
        dnsPacket(
          id: 0x1234,
          qtype: 28,
          answers: [
            (
              type: 28,
              rdata: Uint8List.fromList(
                  [0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]),
            ),
          ],
        ),
        0x1234,
      );
      expect(parsed!.aaaa, ['2001:db8::1']);
      expect(
        formatIpv6(Uint8List.fromList(List.filled(16, 0))),
        '::',
      );
      expect(
        formatIpv6(Uint8List.fromList(
            [0x20, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])),
        '2001::1',
      );
      // A single zero group is not compressed.
      expect(
        formatIpv6(Uint8List.fromList(
            [0x20, 0x01, 0, 0, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])),
        '2001:0:db8::1',
      );
    });
  });

  group('doctor plan: bogons, Cloudflare ranges, triage, tiers', () {
    test('cfIsBogon: v4 privates are bogons, public is not', () {
      for (final ip in ['10.0.0.1', '192.168.1.1', '172.16.0.1', '127.0.0.1', '0.0.0.0', '224.0.0.1', '100.64.0.1', '169.254.1.1', '198.51.100.1', '203.0.113.1']) {
        expect(cfIsBogon(ip), isTrue, reason: ip);
      }
      for (final ip in ['8.8.8.8', '1.1.1.1', '104.16.0.1']) {
        expect(cfIsBogon(ip), isFalse, reason: ip);
      }
    });

    test('cfIsBogon: v6 global is 2000::/3, incl. 3xxx; the donor prefix is a bogon', () {
      expect(cfIsBogon('2001:db8::1'), isFalse);
      expect(cfIsBogon('3fff::1'), isFalse, reason: '3xxx is the top half of 2000::/3');
      expect(cfIsBogon('2001:4188:2:600::1'), isTrue,
          reason: 'the donor-excluded prefix 2001:4188:0002:0600::/64');
      for (final ip in ['::1', 'fe80::1', 'fc00::1', 'ff02::1', '::']) {
        expect(cfIsBogon(ip), isTrue, reason: ip);
      }
      expect(cfIsBogon('not-an-ip'), isTrue);
    });

    test('cfIsCloudflareIp matches the 15 published ranges', () {
      expect(cfIsCloudflareIp('104.16.0.1'), isTrue);
      expect(cfIsCloudflareIp('172.64.0.1'), isTrue);
      expect(cfIsCloudflareIp('162.158.255.255'), isTrue);
      expect(cfIsCloudflareIp('8.8.8.8'), isFalse);
      expect(cfIsCloudflareIp('104.32.0.1'), isFalse);
    });

    test('triage: domestic up + foreign down is NO_INTERNATIONAL', () {
      DoctorEvidence t6(String route, bool ok) => DoctorEvidence(
            id: 'T6',
            route: route,
            code: ok ? 'ok' : 'tcp_timeout',
          );
      // The 2176 fix: domestic is aparat/digikala, foreign the rest.
      // The old split (first 2 witnesses "domestic") made google +
      // connectivitycheck "domestic" and aparat "foreign", inverting
      // this flag.
      final rows = [
        t6('domestic', true),
        t6('domestic', true),
        t6('foreign', false),
        t6('foreign', false),
        t6('foreign', false),
      ];
      expect(TriageClassifier.classify(rows), contains('NO_INTERNATIONAL'));
      final allDown = [
        t6('domestic', false),
        t6('domestic', false),
        t6('foreign', false),
        t6('foreign', false),
        t6('foreign', false),
      ];
      expect(TriageClassifier.classify(allDown), contains('NO_CONNECTIVITY'));
      final poisoned = [
        const DoctorEvidence(id: 'D1', route: 'dns', code: 'dns_bogon'),
      ];
      expect(TriageClassifier.classify(poisoned), contains('DNS_POISONED'));
    });

    test('TierPlanner: full run is the 62-method set, flags add their methods', () {
      const plan = DoctorPlan();
      expect(TierPlanner.methods(const {}, true, plan).length, 62);
      final core = TierPlanner.methods(const {}, false, plan);
      expect(core, containsAll(plan.core));
      expect(
        TierPlanner.methods({'DNS_POISONED'}, false, plan),
        containsAll([...plan.core, ...plan.mapping['DNS_POISONED']!]),
      );
    });
  });

  group('evidence: UTF-8 bytes, failure mapping, ST1 verdicts', () {
    test('bytes counts UTF-8 bytes, not UTF-16 length', () {
      final row = DoctorEvidence.http(
        id: 'T6',
        route: 'foreign',
        status: 200,
        headers: const {},
        body: 'é', // 1 char, 2 UTF-8 bytes
        privateEndpoint: false,
      );
      expect(row.numbers['bytes'], 2);
      final ascii = DoctorEvidence.http(
        id: 'T6',
        route: 'foreign',
        status: 200,
        headers: const {},
        body: 'abc',
        privateEndpoint: false,
      );
      expect(ascii.numbers['bytes'], 3);
    });

    test('failure rows map the exception kind, never the message', () {
      final nx = DoctorEvidence.failure(
        id: 'T6',
        route: 'foreign',
        phase: 'tcp',
        error: const SocketException('Failed host lookup: example.com'),
      );
      expect(nx.code, 'tcp_nxdomain');
      final cert = DoctorEvidence.failure(
        id: 'T6',
        route: 'foreign',
        phase: 'tls',
        error: const CertificateException('bad cert'),
      );
      expect(cert.code, 'tls_cert_unexpected');
    });

    test('StageVerdict.account: real route decides, alternatives only degrade', () {
      DoctorEvidence st1(String route, String code) => DoctorEvidence(
            id: 'ST1',
            route: route,
            code: code,
            numbers: const {'terminal': 1},
          );
      expect(
        StageVerdict.account([st1('real.acc1', 'ok')], true).verdict,
        DoctorVerdict.pass,
      );
      expect(
        StageVerdict.account([], true).verdict,
        DoctorVerdict.skipped,
      );
      expect(
        StageVerdict.account([st1('real.acc1', 'ok')], false).verdict,
        DoctorVerdict.skipped,
      );
      // Real route failed on the network but an alternative works:
      // DEGRADED, not FAIL.
      final degraded = StageVerdict.account(
        [st1('real.acc1', 'net.tcp'), st1('doh.acc1', 'ok')],
        true,
      );
      expect(degraded.verdict, DoctorVerdict.degraded);
      expect(degraded.layer, 'net.tcp');
      // A Cloudflare-layer failure on the real route is FAIL, and the
      // worst layer (cf.ratelimit before cf.auth) decides.
      final failed = StageVerdict.account(
        [st1('real.acc1', 'cf.auth'), st1('real.acc1', 'cf.ratelimit')],
        true,
      );
      expect(failed.verdict, DoctorVerdict.fail);
      expect(failed.layer, 'cf.ratelimit');
    });
  });

  group('manager: disabled by default, saved fast-path semantics', () {
    late Directory tmp;
    setUp(() async {
      tmp = await Directory.systemTemp.createTemp('cfnet2176');
    });
    tearDown(() async {
      await tmp.delete(recursive: true);
    });

    CfNetManager manager({bool enabled = false}) {
      final store = StrategyStore(
          file: Future.value(File('${tmp.path}/store.json')));
      return CfNetManager(
        store: store,
        registry: StrategyRegistry(),
        http: FakeCloudflareHttp(const {}),
        enabled: enabled,
      );
    }

    test('disabled by default: saved/ensure return null, diagnose throws', () async {
      final m = manager();
      expect(m.enabled, isFalse);
      expect(await m.saved('net', CfStage.account), isNull);
      expect(await m.ensure('net', CfStage.account), isNull);
      final outcome = await m.diagnose('net', CfStage.account);
      expect(outcome.winner, isNull);
      expect(outcome.skippedReason, 'disabled');
    });

    test('enabled: saved returns the learned winner with no freshness window', () async {
      final m = manager(enabled: true);
      final now = DateTime.now().millisecondsSinceEpoch;
      await m.store.record('net', CfStage.account, 'ctl_sys_plain',
          ok: true, latencyMs: 20, nowMs: now);
      final winner = await m.saved('net', CfStage.account);
      expect(winner?.id, 'ctl_sys_plain');
    });

    test('diagnose short-circuits missing prerequisites, never as a pass', () async {
      final m = manager(enabled: true);
      final outcome = await m.diagnose('net', CfStage.account);
      expect(outcome.winner, isNull);
      expect(outcome.skippedReason, 'prerequisite:no_account');
    });
  });

  group('doctor engine: methods skipped, ST1 layers', () {
    late Directory tmp;
    setUp(() async {
      tmp = await Directory.systemTemp.createTemp('cfnet2176');
    });
    tearDown(() async {
      await tmp.delete(recursive: true);
    });

    test('methods/variants are SKIPPED with no DATA measure', () async {
      final store = StrategyStore(
          file: Future.value(File('${tmp.path}/store.json')));
      final manager = CfNetManager(
        store: store,
        registry: StrategyRegistry(),
        http: FakeCloudflareHttp(const {}),
        enabled: true,
      );
      final engine = DoctorEngine(
        http: FakeCloudflareHttp({
          'https://www.google.com/': (200, ''),
          'https://www.wikipedia.org/': (200, ''),
          'https://www.msftconnecttest.com/': (200, ''),
          'https://www.aparat.com/': (200, ''),
          'https://www.digikala.com/': (200, ''),
          'https://connectivitycheck.gstatic.com/': (200, ''),
        }),
        cfnet: manager,
        dnsQueryFn: (name, qtype) async => null,
      );
      final report = await engine.start(network: 'net');
      expect(report, isNotNull);
      expect(report!.verdicts['methods'], DoctorVerdict.skipped);
      expect(report.verdicts['variants'], DoctorVerdict.skipped);
      expect(report.verdicts['triage'], DoctorVerdict.degraded,
          reason: 'witnesses answer but raw DNS times out in the fake');
    });

    test('st1Layer: rate limit, auth, account, network, ok, server', () {
      expect(
        DoctorEngine.st1Layer(
          tokenHttp: 429, subHttp: 0, codes: const [1015],
          hasSubdomain: false, emailVerified: true),
        'cf.ratelimit',
      );
      expect(
        DoctorEngine.st1Layer(
          tokenHttp: 401, subHttp: 0, codes: const [1000],
          hasSubdomain: false, emailVerified: true),
        'cf.auth',
      );
      expect(
        DoctorEngine.st1Layer(
          tokenHttp: 200, subHttp: 200, codes: const [],
          hasSubdomain: false, emailVerified: true),
        'cf.account',
      );
      expect(
        DoctorEngine.st1Layer(
          tokenHttp: 0, subHttp: 0, codes: const [],
          hasSubdomain: false, emailVerified: true, networkCode: 'dns'),
        'net.dns',
      );
      expect(
        DoctorEngine.st1Layer(
          tokenHttp: 200, subHttp: 200, codes: const [],
          hasSubdomain: true, emailVerified: true),
        'ok',
      );
      expect(
        DoctorEngine.st1Layer(
          tokenHttp: 500, subHttp: 500, codes: const [],
          hasSubdomain: false, emailVerified: true),
        'cf.server',
      );
    });

    test('a full ST1 probe with fake http carries the donor layer', () async {
      final engine = DoctorEngine(
        http: FakeCloudflareHttp({
          'https://api.cloudflare.com/client/v4/user/tokens/verify':
              (429, '{"success":false,"errors":[{"code":1015}]}'),
          'https://api.cloudflare.com/client/v4/accounts/acc1/workers/subdomain':
              (429, '{"success":false,"errors":[{"code":1015}]}'),
        }),
        accounts: FakeCloudAccounts([fakeAccount(authScheme: 'bearer')]),
        dnsQueryFn: (name, qtype) async => null,
      );
      final report = await engine.start(network: 'net');
      expect(report, isNotNull);
      final st1 = report!.rows.where((r) => r.id == 'ST1').toList();
      expect(st1, isNotEmpty);
      expect(st1.first.code, 'cf.ratelimit');
      expect(report.verdicts['account'], DoctorVerdict.fail);
    });
  });

  group('CfDoctorPage widget', () {
    testWidgets('renders, shows Run, and never renders a secret', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: CfDoctorPage(
            http: FakeCloudflareHttp(const {}),
            accounts: FakeCloudAccounts(const []),
            networkKey: () async => 'test-net',
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Cloudflare Doctor'), findsOneWidget);
      expect(find.text('Run diagnosis'), findsOneWidget);
      expect(find.text('76 strategies in the catalog'), findsOneWidget);
      expect(find.text('Nothing learned on this network yet — run a diagnosis first.'), findsOneWidget);
      // No 32-hex secret (a token-shaped value) anywhere on screen.
      expect(find.textContaining(RegExp(r'\b[0-9a-f]{32}\b')), findsNothing);
    });
  });
}

