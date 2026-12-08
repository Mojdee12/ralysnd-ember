// Build 2175 contract tests — Cloudflare components 2–7 (Dart side).
//
// Real payloads, no platform channel: every unit under test is pure
// Dart (auth scheme selection, deploy URL building, TOML identity
// building, trace-verdict mapping).
// Anything that needs the platform (SecretStore, the plugin channel,
// the asset bundle) is out of scope here — deploy() itself and
// registerStandalone() are device/CI proofs, not unit tests.
//
// Build 2175 fix C (H4): the cfnet/cfdoctor libraries were REMOVED
// (zero production callers); their tests — the strategy-catalog
// group and the X25519 group — moved with them to
// ~/workspace/ember-app/build2175-deferred-cfnet/tests/cfnet_test.dart
// for the later device-verified integration build.
// lib/cloudflare/x25519.dart itself STAYS (WarpIdRelay uses it).
//
// The raw `cdn-cgi/trace` TEXT parse (warp=on/loc/colo gate) lives in
// Kotlin (`WarpCountryProbe.verdictOfTrace`) and is pinned by the JVM
// test (C-3); the Dart side only ever sees the parsed verdict map, so
// this file pins that map's reading instead.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/atomic_json_store.dart';
import 'package:firefox_vpn/cloudflare/cf_workers.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloud_auth.dart';
import 'package:firefox_vpn/cloudflare/cloud_accounts.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';
import 'package:firefox_vpn/cloudflare/deployers.dart';
import 'package:firefox_vpn/cloudflare/panel_registry.dart';
import 'package:firefox_vpn/cloudflare/plugin_cloudflare_http.dart';
import 'package:firefox_vpn/cloudflare/warp_api_front.dart';
import 'package:firefox_vpn/cloudflare/warp_id_relay.dart';
import 'package:firefox_vpn/cloudflare/warp_ladder.dart';
import 'package:firefox_vpn/gst/gst_relay.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/cloudflare_page.dart';
import 'package:firefox_vpn/warp_country/warp_country.dart';

/// A canned Cloudflare transport: per-URL canned answers, in call
/// order, with optional transport failure (throw) per URL.
class FakeCloudflareHttp implements CloudflareHttp {
  FakeCloudflareHttp(this.answers, {this.apiFallbacks = false});

  /// URL → (status, body), or the string 'throw' for a transport failure.
  final Map<String, Object> answers;

  /// When true, unmapped Cloudflare API calls get pattern answers:
  /// POST `…/workers/scripts/<script>/subdomain` → 200 (enablement),
  /// GET `…/workers/scripts/<script>/settings` → 200 (script exists),
  /// KV value PUT/DELETE → 200 (and stored), GET → the stored value
  /// or 404. Deployer tests use this; the older tests keep the exact
  /// 404-for-unmapped behaviour.
  final bool apiFallbacks;

  final List<String> requestedUrls = [];
  final List<Map<String, String>> requestedHeaders = [];

  /// Every request, in order (deployer tests assert KV/registry writes).
  final List<({String method, String url, String? body})> requests = [];

  /// The KV values written through this fake, by key.
  final Map<String, String> kvValues = {};

  /// Every multipart upload's decoded metadata, in order.
  final List<Map<String, dynamic>> uploadMetas = [];

  /// Every multipart upload's files, in order.
  final List<List<({String filename, String contentType, String content})>>
      uploadFiles = [];

  /// Every multipart upload's URL, in order.
  final List<String> uploadedUrls = [];

  /// Upload statuses served in order (default 200 once exhausted).
  final List<int> uploadStatuses = [];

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
    requests.add((method: method, url: url.toString(), body: body));
    final a = answers[url.toString()];
    if (a == 'throw') throw const SocketExceptionClosed();
    if (a is (int, String)) return (status: a.$1, body: a.$2);
    if (apiFallbacks) {
      final u = url.toString();
      if (method == 'POST' &&
          u.contains('/workers/scripts/') &&
          u.endsWith('/subdomain')) {
        return (status: 200, body: '{"success":true}');
      }
      if (method == 'GET' &&
          u.contains('/workers/scripts/') &&
          u.endsWith('/settings')) {
        return (status: 200, body: '{"success":true}');
      }
      if (u.contains('/storage/kv/namespaces/') && u.contains('/values/')) {
        final key = Uri.decodeComponent(u.split('/values/').last);
        if (method == 'GET') {
          final v = kvValues[key];
          if (v == null) return (status: 404, body: '{"success":false}');
          return (status: 200, body: v);
        }
        if (method == 'PUT') {
          kvValues[key] = body ?? '';
          return (status: 200, body: '{"success":true}');
        }
        if (method == 'DELETE') {
          kvValues.remove(key);
          return (status: 200, body: '{"success":true}');
        }
      }
    }
    return (status: 404, body: '{"success":false}');
  }

  @override
  Future<({int status, String body})> uploadMultipart(
    Uri url, {
    required Map<String, String> headers,
    required String metadataJson,
    required List<({String filename, String contentType, String content})> files,
    Duration timeout = const Duration(seconds: 60),
  }) async {
    uploadedUrls.add(url.toString());
    uploadMetas.add(jsonDecode(metadataJson) as Map<String, dynamic>);
    uploadFiles.add(files);
    final status = uploadStatuses.isNotEmpty ? uploadStatuses.removeAt(0) : 200;
    return (status: status, body: '{"success":true}');
  }
}

class SocketExceptionClosed implements Exception {
  const SocketExceptionClosed();
  @override
  String toString() => 'SocketExceptionClosed';
}

void main() {
  group('account scheme probe selection (donor CloudAuth + addAccount probe)', () {
    // A 37-char lowercase-hex Global API Key.
    const globalKey = 'abcdef0123456789abcdef0123456789abcde';
    // The donor-documented edge (cloud_auth.dart): a working
    // 52-character Global Key has been observed on a real account.
    // The 37-hex shape check alone misclassifies it as a token.
    const globalKey52 =
        'abcdef0123456789abcdef0123456789abcdef0123456789abcd';
    const token = 'v1.0f995c2a3b4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1';
    const email = 'owner@example.com';

    test('isGlobalKey: the 37-hex shape, and only with an email', () {
      expect(isGlobalKey(globalKey, email), isTrue);
      expect(isGlobalKey(globalKey, ''), isFalse);
      expect(isGlobalKey(globalKey, '   '), isFalse);
      expect(isGlobalKey(token, email), isFalse);
      expect(isGlobalKey(globalKey.toUpperCase(), email), isFalse);
      expect(isGlobalKey('${globalKey}x', email), isFalse);
    });

    test('isGlobalKey: the 52-char global-key edge fails the shape check', () {
      // Shape alone would call this a token. Only the add-time probe
      // (below) can prove it is a Global Key — never guess from shape.
      expect(globalKey52.length, 52);
      expect(isGlobalKey(globalKey52, email), isFalse);
    });

    test('headersFor: global shape sends the X-Auth pair, token sends Bearer', () {
      final g = headersFor(globalKey, email);
      expect(g['X-Auth-Email'], email);
      expect(g['X-Auth-Key'], globalKey);
      expect(g.containsKey('Authorization'), isFalse);
      final t = headersFor(token, email);
      expect(t['Authorization'], 'Bearer $token');
      expect(t.containsKey('X-Auth-Key'), isFalse);
    });

    test('useBearer: what the probe proved wins over the shape', () {
      // A 52-char Global Key, proven 'global' by the probe: X-Auth.
      expect(
        useBearer(authScheme: 'global', token: globalKey52, email: email),
        isFalse,
      );
      // A 37-hex credential, proven 'bearer' by the probe: Bearer.
      expect(
        useBearer(authScheme: 'bearer', token: globalKey, email: email),
        isTrue,
      );
      // Unproven: the shape decides.
      expect(useBearer(authScheme: null, token: globalKey, email: email), isFalse);
      expect(useBearer(authScheme: null, token: token, email: email), isTrue);
    });

    test('headersForAccount follows the proven scheme', () {
      final g = headersForAccount(
        authScheme: 'global',
        token: globalKey52,
        email: email,
      );
      expect(g['X-Auth-Key'], globalKey52);
      final b = headersForAccount(
        authScheme: 'bearer',
        token: globalKey,
        email: email,
      );
      expect(b['Authorization'], 'Bearer $globalKey');
    });

    test('probeScheme: 37-hex key tries /user first, proves global', () async {
      final http = FakeCloudflareHttp({
        'https://api.cloudflare.com/client/v4/user': (200, '{"success":true}'),
      });
      final accounts = CloudAccounts(http: http);
      final probe = await accounts.probeScheme(globalKey, email);
      expect(probe.scheme, 'global');
      expect(probe.transportFailed, isFalse);
      expect(http.requestedUrls, [
        'https://api.cloudflare.com/client/v4/user',
      ]);
      expect(
        http.requestedHeaders.single['X-Auth-Key'],
        globalKey,
      );
    });

    test('probeScheme: token tries /user/tokens/verify first, proves bearer',
        () async {
      final http = FakeCloudflareHttp({
        'https://api.cloudflare.com/client/v4/user/tokens/verify':
            (200, '{"success":true}'),
      });
      final accounts = CloudAccounts(http: http);
      final probe = await accounts.probeScheme(token, email);
      expect(probe.scheme, 'bearer');
      expect(http.requestedUrls, [
        'https://api.cloudflare.com/client/v4/user/tokens/verify',
      ]);
      expect(
        http.requestedHeaders.single['Authorization'],
        'Bearer $token',
      );
    });

    test('probeScheme: 52-char global key falls through bearer to global',
        () async {
      final http = FakeCloudflareHttp({
        'https://api.cloudflare.com/client/v4/user/tokens/verify':
            (403, '{"success":false}'),
        'https://api.cloudflare.com/client/v4/user':
            (200, '{"success":true}'),
      });
      final accounts = CloudAccounts(http: http);
      final probe = await accounts.probeScheme(globalKey52, email);
      expect(probe.scheme, 'global');
      expect(http.requestedUrls, [
        'https://api.cloudflare.com/client/v4/user/tokens/verify',
        'https://api.cloudflare.com/client/v4/user',
      ]);
    });

    test('probeScheme: bearer 403 then global 200 proves global', () async {
      final http = FakeCloudflareHttp({
        'https://api.cloudflare.com/client/v4/user/tokens/verify':
            (403, '{"success":false}'),
        'https://api.cloudflare.com/client/v4/user':
            (200, '{"success":true}'),
      });
      final accounts = CloudAccounts(http: http);
      final probe = await accounts.probeScheme(token, email);
      expect(probe.scheme, 'global');
      expect(probe.transportFailed, isFalse);
    });

    test('probeScheme: global-shaped key with no email skips the global probe',
        () async {
      final http = FakeCloudflareHttp({
        'https://api.cloudflare.com/client/v4/user/tokens/verify':
            (200, '{"success":true}'),
      });
      final accounts = CloudAccounts(http: http);
      final probe = await accounts.probeScheme(globalKey, '');
      expect(probe.scheme, 'bearer');
      expect(http.requestedUrls, [
        'https://api.cloudflare.com/client/v4/user/tokens/verify',
      ]);
    });

    test('probeScheme: refusals on both schemes prove nothing, no transport failure',
        () async {
      final http = FakeCloudflareHttp({
        'https://api.cloudflare.com/client/v4/user/tokens/verify':
            (403, '{"success":false}'),
        'https://api.cloudflare.com/client/v4/user':
            (403, '{"success":false}'),
      });
      final accounts = CloudAccounts(http: http);
      final probe = await accounts.probeScheme(token, email);
      expect(probe.scheme, isNull);
      expect(probe.transportFailed, isFalse);
    });

    test('probeScheme: transport failure on both marks transportFailed',
        () async {
      final http = FakeCloudflareHttp({
        'https://api.cloudflare.com/client/v4/user/tokens/verify': 'throw',
        'https://api.cloudflare.com/client/v4/user': 'throw',
      });
      final accounts = CloudAccounts(http: http);
      final probe = await accounts.probeScheme(token, email);
      expect(probe.scheme, isNull);
      expect(probe.transportFailed, isTrue);
    });
  });

  group('deploy URL building (donor WarpIdRelay.deploy/base)', () {
    test('relayScriptUrl: https://{name}.{sub}.workers.dev', () {
      expect(
        relayScriptUrl('app-core-1a2b3c-wid', 'my-subdomain'),
        'https://app-core-1a2b3c-wid.my-subdomain.workers.dev',
      );
    });

    test('relayBaseUrl: the sealed key is the first path segment', () {
      expect(
        relayBaseUrl(
          'https://app-core-1a2b3c-wid.my-subdomain.workers.dev',
          '0123456789abcdef0123456789abcdef',
        ),
        'https://app-core-1a2b3c-wid.my-subdomain.workers.dev/'
        '0123456789abcdef0123456789abcdef',
      );
    });

    test('generateSafeWorkerName: neutral prefix + 6 hex chars + -wid shape', () {
      final name = generateSafeWorkerName();
      expect(name, matches(RegExp(r'^[a-z]+-[a-z]+-[0-9a-f]{6}$')));
      expect(name.contains('warp'), isFalse);
      expect(name.contains('vpn'), isFalse);
    });
  });

  group('gool identity targets (donor WarpIdRelay.ensure, Ember slot layout)', () {
    // H6 regression lock: gool used to provision only tunnel.toml
    // + tunnel-masque.toml, but the core derives gool's inner
    // WireGuard identity as <masque config>-gool.toml
    // (AetherCore.kt:1184-1186) — tunnel-masque-gool.toml — which
    // was never provisioned.
    test('gool provisions the inner WG identity tunnel-masque-gool.toml', () {
      final targets = WarpIdRelay.identityTargets('gool');
      expect(
        targets.map((t) => t.name).toList(),
        ['tunnel.toml', 'tunnel-masque.toml', 'tunnel-masque-gool.toml'],
      );
      // Outer MASQUE identity is a MASQUE file; the -gool inner
      // identity is a plain WireGuard identity.
      expect(targets[1].masque, isTrue);
      expect(targets[2].masque, isFalse);
    });

    test('masque and mim provision only the shared MASQUE identity', () {
      expect(
        WarpIdRelay.identityTargets('masque').map((t) => t.name).toList(),
        ['tunnel-masque.toml'],
      );
      expect(WarpIdRelay.identityTargets('masque').single.masque, isTrue);
      expect(
        WarpIdRelay.identityTargets('mim').map((t) => t.name).toList(),
        ['tunnel-masque.toml'],
      );
      expect(WarpIdRelay.identityTargets('mim').single.masque, isTrue);
    });

    test('wg provisions only the WireGuard identity', () {
      expect(
        WarpIdRelay.identityTargets('wg').map((t) => t.name).toList(),
        ['tunnel.toml'],
      );
      expect(WarpIdRelay.identityTargets('wg').single.masque, isFalse);
    });
  });

  group('standalone route order (donor registerStandalone, verbatim)', () {
    // Regression lock for the 2175 parity fix: an earlier revision
    // ordered relay → front → direct; the donor is direct → worker
    // → front. The order is the behaviour on a reachable line.
    test('direct first when reachable, then worker, then front', () {
      final routes = WarpIdRelay.standaloneRoutes(
        direct: true,
        worker: 'https://app-core-1a2b3c-wid.my-subdomain.workers.dev/abc123',
      );
      expect(routes.map((r) => r.via).toList(),
          ['direct', 'worker', 'front']);
    });

    test('filtered line (owner): worker then front, no direct', () {
      final routes = WarpIdRelay.standaloneRoutes(
        direct: false,
        worker: 'https://app-core-1a2b3c-wid.my-subdomain.workers.dev/abc123',
      );
      expect(routes.map((r) => r.via).toList(), ['worker', 'front']);
    });

    test('no worker deployed: direct then front only', () {
      final routes =
          WarpIdRelay.standaloneRoutes(direct: true, worker: null);
      expect(routes.map((r) => r.via).toList(), ['direct', 'front']);
    });
  });

  group('TOML identity building (donor PersistedIdentity shape)', () {
    test('tomlString escapes quotes, backslashes and newlines', () {
      expect(tomlString('a"b\\c\nd\re\tf'), r'"a\"b\\c\nd\re\tf"');
      expect(tomlString('plain'), '"plain"');
    });

    test('buildPersistedIdentityToml: field order and PEM escaping', () {
      const cert = '-----BEGIN CERTIFICATE-----\nMIIB\n"quoted" \\ back\n-----END CERTIFICATE-----\n';
      const key = '-----BEGIN EC PRIVATE KEY-----\nMHc=\n-----END EC PRIVATE KEY-----\n';
      final toml = buildPersistedIdentityToml(
        deviceId: 'device-123',
        accessToken: 'tok-456',
        certPem: cert,
        keyPem: key,
        certIssuedAt: 1780000000,
        ipv4: '172.16.0.2',
        ipv6: '2606:4700:110:abcd::2',
        wgPrivateKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        wgPeerPublicKey: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
        clientId: 'Y2xpZW50',
      );
      final lines = toml.split('\n');
      expect(lines.first, 'device_id = "device-123"');
      expect(lines.last, '');
      expect(toml, contains('access_token = "tok-456"'));
      expect(toml, contains('cert_issued_at = 1780000000'));
      expect(toml, contains('ipv4 = "172.16.0.2"'));
      expect(toml, contains('ipv6 = "2606:4700:110:abcd::2"'));
      expect(
        toml,
        contains('wg_private_key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="'),
      );
      expect(
        toml,
        contains('wg_peer_public_key = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="'),
      );
      expect(toml, contains('client_id = "Y2xpZW50"'));
      expect(toml, contains('organization = ""'));
      expect(toml, contains('gateway_proxy = ""'));
      expect(toml, contains('assigned_endpoint = ""'));
      // The PEMs span lines: newlines are \n escapes, the embedded
      // quote and backslash are escaped — one TOML line per field.
      expect(
        toml,
        contains(
          r'cert_pem = "-----BEGIN CERTIFICATE-----\nMIIB\n\"quoted\" \\ back\n-----END CERTIFICATE-----\n"',
        ),
      );
      expect(
        toml,
        contains(
          r'key_pem = "-----BEGIN EC PRIVATE KEY-----\nMHc=\n-----END EC PRIVATE KEY-----\n"',
        ),
      );
      expect(toml.split('\n').where((l) => l.startsWith('cert_pem')).length, 1);
      expect(toml.split('\n').where((l) => l.startsWith('key_pem')).length, 1);
    });

    test('buildPersistedIdentityToml: WG identity has empty PEMs', () {
      final toml = buildPersistedIdentityToml(
        deviceId: 'd',
        accessToken: 't',
        certPem: '',
        keyPem: '',
        certIssuedAt: 0,
        ipv4: '',
        ipv6: '',
        wgPrivateKey: 'k',
        wgPeerPublicKey: 'p',
        clientId: '',
      );
      expect(toml, contains('cert_pem = ""'));
      expect(toml, contains('key_pem = ""'));
      expect(toml, contains('cert_issued_at = 0'));
    });
  });

  group('trace parsing (warp=on/loc/colo gate, Dart-side verdict map)', () {
    test('warp=on trace verdict maps to an ok probe with exit loc/colo', () {
      final probe = WarpCountryProbe.fromMap({
        'ok': true,
        'rttMs': 87,
        'mbps': 12.5,
        'loc': 'DE',
        'colo': 'FRA',
        'at': 1780000000000,
      });
      expect(probe.ok, isTrue);
      expect(probe.exitLoc, 'DE');
      expect(probe.colo, 'FRA');
      expect(probe.rttMs, 87);
      expect(probe.mbps, 12.5);
    });

    test('warp=off trace verdict is not ok, but loc/colo are still read', () {
      final probe = WarpCountryProbe.fromMap({
        'ok': false,
        'loc': 'IR',
        'colo': 'THR',
      });
      expect(probe.ok, isFalse);
      expect(probe.exitLoc, 'IR');
      expect(probe.colo, 'THR');
    });

    test('missing trace fields read as null, never crash', () {
      final probe = WarpCountryProbe.fromMap({});
      expect(probe.ok, isFalse);
      expect(probe.rttMs, isNull);
      expect(probe.mbps, isNull);
      expect(probe.exitLoc, isNull);
      expect(probe.colo, isNull);
    });

    test('rtt falls back to the legacy key', () {
      expect(WarpCountryProbe.fromMap({'rtt': 42}).rttMs, 42);
      expect(WarpCountryProbe.fromMap({'rttMs': 42}).rttMs, 42);
    });
  });

  group('front leg + plugin transport (Kotlin WarpApiFront / WorkerRoute)', () {
    const channel = MethodChannel('com.ralysnd.ember/warp-country');

    testWidgets('WarpApiFrontClient returns the canned exchange',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      Map<String, dynamic>? seen;
      messenger.setMockMethodCallHandler(channel, (call) async {
        seen = {'method': call.method, 'args': call.arguments};
        return {'status': 200, 'body': '{"ok":true}', 'route': '141.101.113.5 split'};
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final front = WarpApiFrontClient();
      final a = await front.exchange('POST', '/v0a4471/reg', {
        'User-Agent': 'WARP for Android',
      }, '{"key":"x"}');
      expect(a, isNotNull);
      expect(a!.status, 200);
      expect(a.body, '{"ok":true}');
      expect(a.route, '141.101.113.5 split');
      expect(seen!['method'], 'frontExchange');
      final args = seen!['args'] as Map;
      expect(args['method'], 'POST');
      expect(args['path'], '/v0a4471/reg');
      expect(
        utf8.decode(base64Decode(args['bodyBase64'] as String)),
        '{"key":"x"}',
      );
    });

    testWidgets('WarpApiFrontClient returns null with no plugin',
        (tester) async {
      // No plugin: the mock throws exactly what the engine throws
      // for an unimplemented channel. (An unmocked invoke never
      // completes under the tester's fake clock — never rely on it.)
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (call) async {
        throw MissingPluginException();
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final front = WarpApiFrontClient();
      final a = await front.exchange('POST', '/v0a4471/reg', {}, '{}');
      expect(a, isNull);
    });

    testWidgets('provisionFull through the front registers the device',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final calls = <String>[];
      messenger.setMockMethodCallHandler(channel, (call) async {
        final args = call.arguments as Map;
        final path = args['path'] as String;
        calls.add('${args['method']} $path');
        if (path == '/v0a4471/reg') {
          return {
            'status': 200,
            'body': jsonEncode({
              'id': 'dev-1',
              'token': 'tok-1',
              'warp_enabled': false,
              'config': {
                'interface': {
                  'addresses': {'v4': '172.16.0.2', 'v6': '2606:4700:110::2'},
                },
                'peers': [
                  {'public_key': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='},
                ],
                'client_id': 'QUJD',
              },
            }),
            'route': '141.101.113.5 split',
          };
        }
        // PATCH warp_enabled.
        return {
          'status': 200,
          'body': '{"warp_enabled":true}',
          'route': '141.101.113.5 split',
        };
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final relay = WarpIdRelay(http: FakeCloudflareHttp({}));
      final p = await relay.provisionFull(
        kFrontBase,
        masque: false,
        enableWarp: true,
      );
      expect(p.deviceId, 'dev-1');
      expect(p.warpEnabled, isTrue);
      expect(p.toml, contains('device_id = "dev-1"'));
      expect(p.toml, contains('access_token = "tok-1"'));
      expect(p.toml, contains('client_id = "QUJD"'));
      expect(calls, ['POST /v0a4471/reg', 'PATCH /v0a4471/reg/dev-1']);
    });

    testWidgets('provisionFull through a missing front throws front_unavailable',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (call) async {
        throw MissingPluginException();
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final relay = WarpIdRelay(http: FakeCloudflareHttp({}));
      await expectLater(
        relay.provisionFull(kFrontBase, masque: false, enableWarp: false),
        throwsA(
          isA<StateError>().having(
            (e) => e.message,
            'message',
            'front_unavailable',
          ),
        ),
      );
    });

    testWidgets('PluginCloudflareHttp uses the plugin when present',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      Map<String, dynamic>? seen;
      messenger.setMockMethodCallHandler(channel, (call) async {
        seen = {'method': call.method, 'args': call.arguments};
        return {'status': 200, 'body': '{"success":true}', 'route': 'x via 104.16.0.1'};
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final transport = PluginCloudflareHttp(
        fallback: FakeCloudflareHttp({}),
      );
      final r = await transport.request(
        'GET',
        Uri.parse('https://api.cloudflare.com/client/v4/user'),
        headers: {'X-Auth-Email': 'a@b.c'},
      );
      expect(r.status, 200);
      expect(r.body, '{"success":true}');
      expect(seen!['method'], 'cloudflareRequest');
      final args = seen!['args'] as Map;
      expect(args['method'], 'GET');
      expect(args['url'], 'https://api.cloudflare.com/client/v4/user');
    });

    testWidgets('PluginCloudflareHttp falls back to Dart with no plugin',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (call) async {
        throw MissingPluginException();
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final transport = PluginCloudflareHttp(
        fallback: FakeCloudflareHttp({
          'https://api.cloudflare.com/client/v4/user': (200, '{"fallback":true}'),
        }),
      );
      final r = await transport.request(
        'GET',
        Uri.parse('https://api.cloudflare.com/client/v4/user'),
      );
      expect(r.status, 200);
      expect(r.body, '{"fallback":true}');
    });

    test('buildMultipartBody: metadata first, boundary in the content type', () {
      final built = buildMultipartBody(
        metadataJson: '{"main_module":"worker.js"}',
        files: [
          (
            filename: 'worker.js',
            contentType: 'application/javascript+module',
            content: 'export default {};',
          ),
        ],
      );
      expect(built.contentType, startsWith('multipart/form-data; boundary='));
      final text = utf8.decode(built.bytes);
      expect(text, contains('Content-Disposition: form-data; name="metadata"; filename="metadata.json"'));
      expect(text, contains('{"main_module":"worker.js"}'));
      expect(text, contains('Content-Disposition: form-data; name="worker.js"; filename="worker.js"'));
      expect(text, contains('export default {};'));
      expect(text.indexOf('metadata'), lessThan(text.indexOf('worker.js')));
    });
  });

  group('provisionFull front-leg headers (donor WarpIdRelay.call, both branches)', () {
    // M1 regression lock: the front-leg `call()` built its headers
    // without Content-Type, and the `front:` branch forwards them
    // verbatim to Kotlin WarpApiFront. The donor sends
    // `Content-Type: application/json; charset=UTF-8` in BOTH
    // branches (WarpIdRelay.kt:590-620).
    const regAnswer = {
      'id': 'dev-1',
      'token': 'tok-1',
      'warp_enabled': false,
      'config': {
        'interface': {
          'addresses': {'v4': '172.16.0.2', 'v6': '2606:4700:110::2'},
        },
        'peers': [
          {'public_key': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='},
        ],
        'client_id': 'QUJD',
      },
    };

    test('direct branch sends Content-Type: application/json; charset=UTF-8', () async {
      final http = FakeCloudflareHttp({
        'https://api.cloudflareclient.com/v0a4471/reg': (200, jsonEncode(regAnswer)),
      });
      final relay = WarpIdRelay(http: http);
      final p = await relay.provisionFull(
        'https://api.cloudflareclient.com',
        masque: false,
        enableWarp: false,
      );
      expect(p.deviceId, 'dev-1');
      expect(http.requestedUrls, ['https://api.cloudflareclient.com/v0a4471/reg']);
      expect(
        http.requestedHeaders.single['Content-Type'],
        'application/json; charset=UTF-8',
      );
      expect(http.requestedHeaders.single['User-Agent'], 'WARP for Android');
      expect(http.requestedHeaders.single['Accept'], 'application/json');
    });

    testWidgets('front branch forwards Content-Type verbatim to WarpApiFront',
        (tester) async {
      const frontChannel =
          MethodChannel('com.ralysnd.ember/warp-country');
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      Map<String, String>? seenHeaders;
      messenger.setMockMethodCallHandler(frontChannel, (call) async {
        final args = call.arguments as Map;
        seenHeaders = Map<String, String>.from(args['headers'] as Map);
        return {
          'status': 200,
          'body': jsonEncode(regAnswer),
          'route': '141.101.113.5 split',
        };
      });
      addTearDown(() => messenger.setMockMethodCallHandler(frontChannel, null));
      final relay = WarpIdRelay(http: FakeCloudflareHttp({}));
      final p = await relay.provisionFull(
        kFrontBase,
        masque: false,
        enableWarp: false,
      );
      expect(p.deviceId, 'dev-1');
      expect(
        seenHeaders!['Content-Type'],
        'application/json; charset=UTF-8',
      );
      expect(seenHeaders!['User-Agent'], 'WARP for Android');
      expect(seenHeaders!['Accept'], 'application/json');
    });
  });

  group('relay URL on the Cloud tab (B1: the sealed key is never displayed)', () {
    // The page used to render `WarpIdRelay.base()` — the full
    // `https://<name>.<sub>.workers.dev/<32-hex-key>`. It must show
    // only the stored URL (`relayUrl()`), never the key.
    testWidgets('relay text shows the URL with no 32-hex key segment',
        (tester) async {
      const relayKey = '0123456789abcdef0123456789abcdef';
      const relayUrl =
          'https://app-core-1a2b3c-wid.my-subdomain.workers.dev';
      final temp = Directory.systemTemp.createTempSync('b1-relay-');
      addTearDown(() {
        if (temp.existsSync()) temp.deleteSync(recursive: true);
      });
      // WarpIdRelay._prefsFile() is <dataDir-parent>/warp/
      // warp_id_relay.json: point dataDir at <temp>/files.
      final warpDir = Directory('${temp.path}/warp')..createSync();
      File('${warpDir.path}/warp_id_relay.json')
          .writeAsStringSync(jsonEncode({'url': relayUrl}));
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        const MethodChannel('app/android'),
        (call) async {
          if (call.method == 'dataDir') return '${temp.path}/files';
          if (call.method == 'secretLoad') {
            final args = call.arguments as Map?;
            if (args?['key'] == 'warp_id_relay_key') return relayKey;
            return null;
          }
          return null;
        },
      );
      addTearDown(() => messenger.setMockMethodCallHandler(
            const MethodChannel('app/android'),
            null,
          ));
      // The page's _refresh() loads the relay URL through async file
      // I/O (AtomicJsonStore.read), which never completes under the
      // testWidgets FakeAsync zone — the pump must run inside runAsync
      // so the read is issued in the real zone and lands, then a pump
      // renders the setState.
      await tester.runAsync(() async {
        await tester.pumpWidget(
          MaterialApp(
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: const CloudflarePage(),
          ),
        );
        await Future<void>.delayed(const Duration(seconds: 1));
      });
      await tester.pump();
      expect(find.text(relayUrl), findsOneWidget);
      final hex32 = RegExp(r'[0-9a-f]{32}');
      for (final text in tester.widgetList<Text>(find.byType(Text))) {
        final data = text.data ?? '';
        expect(data, isNot(matches(hex32)), reason: 'relay text leaked the key: $data');
      }
    });
  });

  group('deployer upload contracts (build 2175 fix B, donor-pinned)', () {
    test('sha256Hex: the FIPS 180-4 "abc" vector', () {
      expect(
        sha256Hex('abc'),
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      );
    });

    test('MLM: D1 DB + plain ADMIN_PASSWORD + SESSIONS DO, create migration', () async {
      final h = _Harness();
      final result = await MlmPanelDeployer().deploy(h.ctx());
      expect(result.url, startsWith('https://'));
      expect(result.url, endsWith('.testsub.workers.dev'));
      final meta = h.lastMeta;
      expect(meta['main_module'], 'worker.js');
      expect(meta['compatibility_date'], '2024-03-03');
      expect(meta.containsKey('compatibility_flags'), isFalse);
      final admin = h.binding('ADMIN_PASSWORD')!;
      expect(admin['type'], 'plain_text');
      final text = admin['text'] as String;
      expect(text.length, 24);
      expect(text, isNot('admin'));
      expect(h.binding('DB'), {'type': 'd1', 'name': 'DB', 'id': 'd1-1'});
      final sessions = h.binding('SESSIONS')!;
      expect(sessions, {
        'type': 'durable_object_namespace',
        'name': 'SESSIONS',
        'class_name': 'SessionDO',
      });
      expect(meta['migrations'], {
        'new_tag': 'v1',
        'new_sqlite_classes': ['SessionDO'],
      });
      expect(h.saved.mlmDbId, 'd1-1');
      expect(h.saved.mlmAdminPassword, text);
      expect(h.saved.mlmStatus, 'deployed');
      expect(h.saved.mlmVersion, PanelBuild.mlm);
      expect(
        h.fake.requests.any((r) =>
            r.method == 'PUT' && r.url.contains('/values/MLM')),
        isTrue,
        reason: 'MLM install published to the registry under MLM',
      );
    });

    test('MLM: reuses the account admin password, replaces "admin"', () async {
      final h = _Harness(
        account: _testAccount().copyWith(mlmAdminPassword: 'keep-me-secret-1'),
      );
      await MlmPanelDeployer().deploy(h.ctx());
      expect(h.binding('ADMIN_PASSWORD')!['text'], 'keep-me-secret-1');
      final h2 = _Harness(
        account: _testAccount().copyWith(mlmAdminPassword: 'admin'),
      );
      await MlmPanelDeployer().deploy(h2.ctx());
      final fresh = h2.binding('ADMIN_PASSWORD')!['text'] as String;
      expect(fresh.length, 24);
      expect(fresh, isNot('admin'));
    });

    test('MLM: migration fallback create → binding-only → replay → no-DO', () async {
      final h = _Harness();
      h.fake.uploadStatuses.addAll([500, 500, 500, 200]);
      await MlmPanelDeployer().deploy(h.ctx());
      expect(h.fake.uploadMetas.length, 4);
      expect(h.fake.uploadMetas[0]['migrations'], {
        'new_tag': 'v1',
        'new_sqlite_classes': ['SessionDO'],
      });
      expect(h.fake.uploadMetas[1].containsKey('migrations'), isFalse);
      // Dart Map == is identity, so contains({...}) can never match
      // a binding map — check the binding field-wise instead.
      expect(
        (h.fake.uploadMetas[1]['bindings'] as List).any((b) =>
            b is Map &&
            b['type'] == 'durable_object_namespace' &&
            b['name'] == 'SESSIONS' &&
            b['class_name'] == 'SessionDO'),
        isTrue,
      );
      expect(h.fake.uploadMetas[2]['migrations'], {
        'old_tag': 'v1',
        'new_tag': 'v1',
      });
      final last = h.fake.uploadMetas[3];
      expect(last.containsKey('migrations'), isFalse);
      expect(
        (last['bindings'] as List)
            .where((b) => (b as Map)['name'] == 'SESSIONS'),
        isEmpty,
      );
    });

    test('MLM: a Studio-managed account refuses the short upload', () async {
      final h = _Harness(
        account: _testAccount().copyWith(
          mlmWorkerUrl: 'https://x-mlm.testsub.workers.dev',
          studioApiRoute: 'studio-route',
        ),
      );
      await expectLater(
        MlmPanelDeployer().deploy(h.ctx()),
        throwsA(isA<StateError>()),
      );
      expect(h.fake.uploadMetas, isEmpty);
    });

    test('Nahan: D1 IOT_DB only, no MASTER_KEY binding, admin default', () async {
      final h = _Harness();
      await NahanPanelDeployer().deploy(h.ctx());
      final meta = h.lastMeta;
      expect(meta['compatibility_date'], '2024-03-03');
      expect(h.bindings(), [
        {'type': 'd1', 'name': 'IOT_DB', 'id': 'd1-1'},
      ]);
      expect(h.saved.nahanDbId, 'd1-1');
      expect(h.saved.nahanMasterKey, 'admin');
      expect(h.saved.nahanApiRoute, 'sync');
      expect(h.saved.nahanStatus, 'deployed');
    });

    test('BPB: EMBEDED_SETTINGS prepended, only KV kv, nodejs_compat, pwd in KV', () async {
      final h = _Harness();
      final result = await BpbDeployer().deploy(h.ctx());
      final uploaded = h.fake.uploadFiles.last.single.content;
      expect(
        uploaded,
        startsWith('Object.assign(globalThis,{"EMBEDED_SETTINGS":'),
      );
      expect(uploaded, contains('"accID":"acct-1"'));
      expect(uploaded, contains('"accEmail":"owner@example.com"'));
      expect(uploaded, contains('"apiToken":"tok-1"'));
      expect(uploaded, contains('"vlUUID"'));
      expect(uploaded, contains('"trPass"'));
      expect(uploaded, contains('"securePath"'));
      expect(uploaded, contains('"proxyIpMode":"proxyip"'));
      expect(uploaded, contains('"proxyIPs":["bpb.yousef.isegaro.com"]'));
      expect(uploaded, contains('"mainDomain":"${result.script}.testsub.workers.dev"'));
      expect(uploaded, endsWith('/* bpb v5 */ export default {};'));
      final meta = h.lastMeta;
      expect(meta['compatibility_date'], '2024-09-23');
      expect(meta['compatibility_flags'], ['nodejs_compat']);
      expect(h.bindings(), [
        {'type': 'kv_namespace', 'name': 'kv', 'namespace_id': 'kv-1'},
      ]);
      expect(
        h.fake.requests.any((r) =>
            r.method == 'PUT' &&
            r.url.contains('/values/pwd') &&
            r.body == 'Admin123!'),
        isTrue,
        reason: 'BPB panel password set in KV',
      );
      expect(h.saved.uuid, isNotEmpty);
      expect(h.saved.trPass, isNotEmpty);
      expect(h.saved.subPath, isNotEmpty);
      expect(h.saved.kvNamespaceId, 'kv-1');
      expect(h.saved.status, 'deployed');
      expect(result.adminPassword, 'Admin123!');
    });

    test('BPB: redeploy reuses the UUID, password and path', () async {
      final h = _Harness();
      await BpbDeployer().deploy(h.ctx());
      final firstUuid = h.saved.uuid!;
      final firstTr = h.saved.trPass!;
      final firstSub = h.saved.subPath!;
      await BpbDeployer().deploy(h.ctx());
      final uploaded = h.fake.uploadFiles.last.single.content;
      expect(uploaded, contains('"vlUUID":"$firstUuid"'));
      expect(uploaded, contains('"trPass":"$firstTr"'));
      expect(uploaded, contains('"securePath":"$firstSub"'));
      expect(h.fake.uploadedUrls[0], h.fake.uploadedUrls[1]);
    });

    test('EDG: plain UUID + PROXYIP + ADMIN + KV, compat 2025-11-04', () async {
      final h = _Harness();
      await EdgDeployer().deploy(h.ctx());
      final meta = h.lastMeta;
      expect(meta['compatibility_date'], '2025-11-04');
      expect(meta.containsKey('compatibility_flags'), isFalse);
      expect(h.binding('UUID')!['type'], 'plain_text');
      expect(h.binding('PROXYIP'), {
        'type': 'plain_text',
        'name': 'PROXYIP',
        'text': 'proxyip.cmliussss.net',
      });
      expect(h.binding('ADMIN')!['type'], 'plain_text');
      expect(h.binding('KV'), {
        'type': 'kv_namespace',
        'name': 'KV',
        'namespace_id': 'kv-1',
      });
      expect(h.saved.edgUuid, h.binding('UUID')!['text']);
      expect(h.saved.edgAdminPass, h.binding('ADMIN')!['text']);
      expect(h.saved.edgStatus, 'deployed');
    });

    test('Spider: pinned fetch, looksLike check, injection, SPIDER_KV', () async {
      const code =
          '/* SpiderPanel SPIDER_KV /panel/config */ const PANEL_TOKEN = __PANEL_TOKEN__; const PANEL_DOMAIN = __PANEL_DOMAIN__; const WORKER_DOMAIN = __WORKER_DOMAIN__;';
      final github = FakeGithubFetcher(pinned: {
        'amirh00sain/SpiderPanel/worker/worker.js': code,
      });
      final h = _Harness(github: github);
      final result = await SpiderPanelDeployer().deploy(h.ctx());
      expect(github.fetchedPinned,
          ['amirh00sain/SpiderPanel/worker/worker.js']);
      final uploaded = h.fake.uploadFiles.last.single.content;
      expect(uploaded, contains('"${h.saved.spiderPanelToken}"'));
      expect(uploaded, contains('"mlmvpn-app"'));
      expect(uploaded, contains('"${result.script}.testsub.workers.dev"'));
      expect(uploaded.contains('__PANEL_TOKEN__'), isFalse);
      expect(h.lastMeta['compatibility_date'], '2024-09-23');
      expect(h.bindings(), [
        {'type': 'kv_namespace', 'name': 'SPIDER_KV', 'namespace_id': 'kv-1'},
      ]);
      expect(h.saved.spiderPanelToken, matches(RegExp(r'^[0-9a-f]{48}$')));
      expect(h.saved.spiderKvId, 'kv-1');
      expect(h.saved.spiderWorkerUrl, result.url);
      expect(
        h.fake.requests.any((r) =>
            r.method == 'PUT' && r.url.contains('/values/SPD')),
        isTrue,
      );
    });

    test('Spider: code that is not Spider is refused', () async {
      final github = FakeGithubFetcher(pinned: {
        'amirh00sain/SpiderPanel/worker/worker.js': 'export default {};',
      });
      final h = _Harness(github: github);
      await expectLater(
        SpiderPanelDeployer().deploy(h.ctx()),
        throwsA(isA<StateError>()),
      );
      expect(h.fake.uploadMetas, isEmpty);
    });

    test('Spider: redeploy reuses the token and the script', () async {
      const code =
          '/* SpiderPanel SPIDER_KV /panel/config */ const PANEL_TOKEN = __PANEL_TOKEN__; const PANEL_DOMAIN = __PANEL_DOMAIN__; const WORKER_DOMAIN = __WORKER_DOMAIN__;';
      final github = FakeGithubFetcher(pinned: {
        'amirh00sain/SpiderPanel/worker/worker.js': code,
      });
      final h = _Harness(github: github);
      final first = await SpiderPanelDeployer().deploy(h.ctx());
      final token = h.saved.spiderPanelToken!;
      await SpiderPanelDeployer().deploy(h.ctx());
      expect(h.saved.spiderPanelToken, token);
      expect(h.fake.uploadedUrls[0], h.fake.uploadedUrls[1]);
      expect(CloudAccount.scriptNameFor(h.saved.spiderWorkerUrl), first.script);
    });

    test('Nova: SHA-256 verified, D1 DB + KV KV, nodejs_compat, claim sets the password', () async {
      const code = '/* IRNova /install/set admin/sub-content */ export default {};';
      final want = sha256Hex(code);
      final github = FakeGithubFetcher(
        pinned: {'IRNova/Nova-Proxy/worker.js': code},
        versionJson: '{"worker_sha256":"$want"}',
      );
      final panelCalls = <({String method, String url, String? body})>[];
      final h = _Harness(
        github: github,
        panelHttp: (method, url, {headers, body}) async {
          panelCalls.add((method: method, url: url.toString(), body: body));
          return (status: 200, body: '{"success":true}', setCookie: '');
        },
      );
      final result = await NovaPanelDeployer().deploy(h.ctx());
      expect(github.fetchedPinned, contains('IRNova/Nova-Proxy/worker.js'));
      expect(github.fetchedPinned, contains('IRNova/Nova-Proxy/version.json'));
      expect(h.lastMeta['compatibility_date'], '2026-07-30');
      expect(h.lastMeta['compatibility_flags'], ['nodejs_compat']);
      expect(h.binding('DB'), {'type': 'd1', 'name': 'DB', 'id': 'd1-1'});
      expect(h.binding('KV'), {
        'type': 'kv_namespace',
        'name': 'KV',
        'namespace_id': 'kv-1',
      });
      expect(panelCalls.length, 1);
      expect(panelCalls.single.method, 'POST');
      expect(panelCalls.single.url, '${result.url}/install/set');
      final claimed = (jsonDecode(panelCalls.single.body!) as Map)['password'] as String;
      expect(claimed.length, 24);
      expect(h.saved.novaAdminPassword, claimed);
      expect(result.adminPassword, claimed);
      expect(h.saved.novaDbId, 'd1-1');
      expect(h.saved.novaKvId, 'kv-1');
    });

    test('Nova: a SHA-256 mismatch is refused, never deployed', () async {
      const code = '/* IRNova /install/set admin/sub-content */ export default {};';
      final github = FakeGithubFetcher(
        pinned: {'IRNova/Nova-Proxy/worker.js': code},
        versionJson: '{"worker_sha256":"0000000000000000000000000000000000000000000000000000000000000000"}',
      );
      final h = _Harness(github: github);
      await expectLater(
        NovaPanelDeployer().deploy(h.ctx()),
        throwsA(isA<StateError>()),
      );
      expect(h.fake.uploadMetas, isEmpty);
    });

    test('Nova: redeploy keeps the password and never re-claims', () async {
      const code = '/* IRNova /install/set admin/sub-content */ export default {};';
      final github = FakeGithubFetcher(
        pinned: {'IRNova/Nova-Proxy/worker.js': code},
        versionJson: '{"worker_sha256":"${sha256Hex(code)}"}',
      );
      var claims = 0;
      final h = _Harness(
        github: github,
        panelHttp: (method, url, {headers, body}) async {
          claims++;
          return (status: 200, body: '{"success":true}', setCookie: '');
        },
      );
      await NovaPanelDeployer().deploy(h.ctx());
      expect(claims, 1);
      final password = h.saved.novaAdminPassword!;
      await NovaPanelDeployer().deploy(h.ctx());
      expect(claims, 1);
      expect(h.saved.novaAdminPassword, password);
    });

    test('Netra: release asset, KV kv + UUID/TR_PASS/SUB_PATH secrets', () async {
      const code = '/* _project_:"Netra" SOURCE_CONTENT */ export default {};';
      final github = FakeGithubFetcher(releaseAssets: {
        'netrair/netra-panel/worker.js': code,
      });
      final h = _Harness(github: github);
      await NetraPanelDeployer().deploy(h.ctx());
      expect(github.fetchedRelease, ['netrair/netra-panel/worker.js']);
      expect(h.lastMeta['compatibility_flags'], ['nodejs_compat']);
      expect(h.binding('kv'), {
        'type': 'kv_namespace',
        'name': 'kv',
        'namespace_id': 'kv-1',
      });
      expect(h.binding('UUID')!['type'], 'secret_text');
      expect(h.binding('TR_PASS')!['type'], 'secret_text');
      expect(h.binding('SUB_PATH')!['type'], 'secret_text');
      expect((h.binding('TR_PASS')!['text'] as String).length, 16);
      expect((h.binding('SUB_PATH')!['text'] as String).length, 12);
      expect(h.saved.netraUuid, h.binding('UUID')!['text']);
      expect(h.saved.netraTrPass, h.binding('TR_PASS')!['text']);
      expect(h.saved.netraSubPath, h.binding('SUB_PATH')!['text']);
      expect(h.saved.netraKvId, 'kv-1');
    });

    test('Gozargah: release asset, D1 GZ_DB, login with defaults then secure', () async {
      const code = '/* GZ_DB gozargah */ export default {};';
      final github = FakeGithubFetcher(releaseAssets: {
        'panelgozargah/gozargah/gozargah-worker.js': code,
      });
      final panelCalls = <({String method, String url, Map<String, String>? headers, String? body})>[];
      final h = _Harness(
        github: github,
        panelHttp: (method, url, {headers, body}) async {
          panelCalls.add((
            method: method,
            url: url.toString(),
            headers: headers,
            body: body,
          ));
          return (status: 200, body: '{}', setCookie: 'session=xyz');
        },
      );
      final result = await GozargahPanelDeployer().deploy(h.ctx());
      expect(github.fetchedRelease, ['panelgozargah/gozargah/gozargah-worker.js']);
      expect(h.lastMeta['compatibility_date'], '2025-01-15');
      expect(h.binding('GZ_DB'), {'type': 'd1', 'name': 'GZ_DB', 'id': 'd1-1'});
      expect(panelCalls.length, 2);
      expect(panelCalls[0].url, '${result.url}/gozargah/api/login');
      expect(panelCalls[0].body, '{"password":"admin"}');
      expect(panelCalls[1].url, '${result.url}/gozargah/api/settings');
      expect(panelCalls[1].headers?['Cookie'], 'session=xyz');
      final settings = jsonDecode(panelCalls[1].body!) as Map<String, dynamic>;
      expect((settings['newPassword'] as String).startsWith('g'), isTrue);
      expect((settings['panelPath'] as String).startsWith('g'), isTrue);
      expect((settings['subPath'] as String).startsWith('g'), isTrue);
      expect(h.saved.gozargahAdminPassword, settings['newPassword']);
      expect(h.saved.gozargahPanelPath, settings['panelPath']);
      expect(h.saved.gozargahSubPath, settings['subPath']);
      expect(h.saved.gozargahDbId, 'd1-1');
    });

    test('Gozargah: a secured panel is left alone on redeploy', () async {
      const code = '/* GZ_DB gozargah */ export default {};';
      final github = FakeGithubFetcher(releaseAssets: {
        'panelgozargah/gozargah/gozargah-worker.js': code,
      });
      var panelCalls = 0;
      final h = _Harness(
        github: github,
        panelHttp: (method, url, {headers, body}) async {
          panelCalls++;
          return (status: 200, body: '{}', setCookie: 'session=xyz');
        },
      );
      await GozargahPanelDeployer().deploy(h.ctx());
      expect(panelCalls, 2);
      await GozargahPanelDeployer().deploy(h.ctx());
      expect(panelCalls, 2);
    });

    test('SubGen: KV kv, main_module sub_worker.js, fresh name every deploy', () async {
      final h = _Harness();
      final first = await SubGenPanelDeployer().deploy(h.ctx());
      expect(h.lastMeta['compatibility_date'], '2024-03-03');
      expect(h.lastMeta['main_module'], 'sub_worker.js');
      expect(h.fake.uploadFiles.last.single.filename, 'sub_worker.js');
      expect(h.bindings(), [
        {'type': 'kv_namespace', 'name': 'kv', 'namespace_id': 'kv-1'},
      ]);
      expect(first.script, matches(RegExp(r'^sub-generator-[0-9a-f]{6}$')));
      expect(h.saved.subgenWorkerUrl, first.url);
      expect(h.saved.subgenKvId, 'kv-1');
      expect(h.saved.workerUrl, isNull);
      final second = await SubGenPanelDeployer().deploy(h.ctx());
      expect(second.script, isNot(first.script));
    });

    test('DNS: plain DEFAULT_REGION AE + KV KV', () async {
      final h = _Harness();
      await DnsWorkerDeployer().deploy(h.ctx());
      expect(h.lastMeta['compatibility_date'], '2024-03-03');
      expect(h.binding('DEFAULT_REGION'), {
        'type': 'plain_text',
        'name': 'DEFAULT_REGION',
        'text': 'AE',
      });
      expect(h.binding('KV')!['type'], 'kv_namespace');
      expect(h.saved.dnsKvNamespaceId, 'kv-1');
      expect(h.saved.dnsStatus, 'deployed');
    });

    test('Gemini exit: DO EXIT + secret EXIT_ID + plain EXIT_PATH/HINT, create migration', () async {
      final h = _Harness();
      await GeminiExitDeployer().deploy(h.ctx());
      final meta = h.lastMeta;
      expect(meta['compatibility_date'], '2024-03-03');
      expect(h.binding('EXIT'), {
        'type': 'durable_object_namespace',
        'name': 'EXIT',
        'class_name': 'GeminiExit',
      });
      expect(h.binding('EXIT_ID')!['type'], 'secret_text');
      expect(h.binding('EXIT_PATH'), {
        'type': 'plain_text',
        'name': 'EXIT_PATH',
        'text': h.saved.geminiExitPath,
      });
      expect(h.binding('EXIT_HINT'), {
        'type': 'plain_text',
        'name': 'EXIT_HINT',
        'text': 'enam',
      });
      expect(meta['migrations'], {
        'new_tag': 'v1',
        'new_sqlite_classes': ['GeminiExit'],
      });
      expect(h.saved.geminiExitId, h.binding('EXIT_ID')!['text']);
      expect(h.saved.geminiExitDoTag, 'v1');
      expect(h.saved.geminiExitVersion, 2);
      expect(h.saved.geminiExitStatus, 'deployed');
    });

    test('Gemini exit: a failed create falls back to the keep migration', () async {
      final h = _Harness();
      h.fake.uploadStatuses.addAll([500, 200]);
      await GeminiExitDeployer().deploy(h.ctx());
      expect(h.fake.uploadMetas.length, 2);
      expect(h.fake.uploadMetas[1]['migrations'], {
        'old_tag': 'v1',
        'new_tag': 'v1',
      });
    });

    test('Gemini exit: redeploy keeps the id and path', () async {
      final h = _Harness();
      await GeminiExitDeployer().deploy(h.ctx());
      final id = h.saved.geminiExitId!;
      final path = h.saved.geminiExitPath!;
      await GeminiExitDeployer().deploy(h.ctx());
      expect(h.saved.geminiExitId, id);
      expect(h.saved.geminiExitPath, path);
    });

    test('Pool: D1 DB + KV POOL + keep_bindings secret_text', () async {
      final h = _Harness();
      await MlmPoolDeployer().deploy(h.ctx());
      final meta = h.lastMeta;
      expect(meta['compatibility_date'], '2024-03-03');
      expect(h.binding('DB'), {'type': 'd1', 'name': 'DB', 'id': 'd1-1'});
      expect(h.binding('POOL'), {
        'type': 'kv_namespace',
        'name': 'POOL',
        'namespace_id': 'kv-1',
      });
      expect(meta['keep_bindings'], ['secret_text']);
      expect(h.saved.poolDbId, 'd1-1');
      expect(h.saved.poolKvId, 'kv-1');
      expect(h.saved.poolStatus, 'deployed');
    });

    test('VPN Gate relay: compat 2024-01-01, no bindings, -rly suffix', () async {
      final h = _Harness();
      await VpnGateRelayDeployer().deploy(h.ctx());
      expect(h.lastMeta['compatibility_date'], '2024-01-01');
      expect(h.bindings(), isEmpty);
      expect(h.fake.uploadedUrls.single, contains('-rly'));
      expect(h.saved.relayStatus, 'deployed');
    });

    test('Edge Gateway: seven modules, secret UUID kept on the account', () async {
      final h = _Harness();
      await EdgeGatewayDeployer().deploy(h.ctx());
      final files = h.fake.uploadFiles.last;
      expect(
        files.map((f) => f.filename).toList(),
        ['worker.js', 'gateway.js', 'session.js', 'vless.js', 'config.js', 'dns.js', 'bytes.js'],
      );
      expect(h.lastMeta['main_module'], 'worker.js');
      final uuid = h.binding('UUID')!;
      expect(uuid['type'], 'secret_text');
      expect(uuid['text'], matches(RegExp(
          r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')));
      expect(h.saved.edgeGatewayUuid, uuid['text']);
      expect(h.saved.edgeGatewayWorkerUrl, isNotEmpty);
      expect(h.saved.edgWorkerUrl, isNull);
      await EdgeGatewayDeployer().deploy(h.ctx());
      expect(h.binding('UUID')!['text'], uuid['text']);
    });

    test('structural: Spider then Nova keep their own URLs; BPB workerUrl untouched', () async {
      const spiderCode =
          '/* SpiderPanel SPIDER_KV /panel/config */ const PANEL_TOKEN = __PANEL_TOKEN__; const PANEL_DOMAIN = __PANEL_DOMAIN__; const WORKER_DOMAIN = __WORKER_DOMAIN__;';
      const novaCode = '/* IRNova /install/set admin/sub-content */ export default {};';
      final github = FakeGithubFetcher(
        pinned: {
          'amirh00sain/SpiderPanel/worker/worker.js': spiderCode,
          'IRNova/Nova-Proxy/worker.js': novaCode,
        },
        versionJson: '{"worker_sha256":"${sha256Hex(novaCode)}"}',
      );
      // Nova's claim loop requires a success:true panel answer (as
      // in the dedicated Nova test); the harness default '{}' makes
      // it throw "Nova did not take a password".
      final h = _Harness(
        github: github,
        panelHttp: (_, __, {headers, body}) async =>
            (status: 200, body: '{"success":true}', setCookie: ''),
      );
      final spider = await SpiderPanelDeployer().deploy(h.ctx());
      final afterSpider = h.saved;
      await NovaPanelDeployer().deploy(h.ctx(afterSpider));
      expect(h.saved.spiderWorkerUrl, spider.url);
      expect(h.saved.novaWorkerUrl, isNot(spider.url));
      expect(h.saved.workerUrl, isNull);
      expect(PanelBuild.workerUrl(h.saved, 'SPIDER'), spider.url);
      expect(PanelBuild.workerUrl(h.saved, 'NOVA'), h.saved.novaWorkerUrl);
      expect(PanelBuild.workerUrl(h.saved, 'BPB'), isNull);
    });
  });

  group('gst relay auth key (build 2175 fix B3)', () {
    Future<GstRelayPrefs> _prefs() async {
      final dir = await Directory.systemTemp.createTemp('gst-test-');
      addTearDown(() => dir.delete(recursive: true));
      return GstRelayPrefs(AtomicJsonStore(File('${dir.path}/gst.json')));
    }

    test('deploy binds the app key as plain_text with the public-fetch flag', () async {
      final prefs = await _prefs();
      final fake = FakeCloudflareHttp(_cfAnswers(), apiFallbacks: true);
      CloudAccount? saved;
      final deployment = await deployGstRelayWorker(
        _testAccount(),
        prefs: prefs,
        loadAsset: (p) async => _testAssets[p]!,
        workers: CfWorkers(http: fake),
        saveAccount: (a) async {
          saved = a;
        },
      );
      final meta = fake.uploadMetas.single;
      expect(meta['compatibility_date'], '2024-09-23');
      expect(meta['compatibility_flags'], ['global_fetch_strictly_public']);
      expect(meta['bindings'], [
        {'type': 'plain_text', 'name': 'AUTH_KEY', 'text': deployment.authKey},
      ]);
      expect(deployment.authKey, isNotEmpty);
      expect(deployment.url, startsWith('https://'));
      expect(saved!.gstRelayWorkerUrl, deployment.url);
      expect(saved!.gstRelayStatus, 'deployed');
      // The key the app sends is the key the worker was bound with.
      expect(
        await getOrCreateRelayProxyKey(prefs, 'acct-1'),
        deployment.authKey,
      );
    });

    test('a redeploy reuses the same key; an explicit key is honoured', () async {
      final prefs = await _prefs();
      final fake = FakeCloudflareHttp(_cfAnswers(), apiFallbacks: true);
      final first = await deployGstRelayWorker(
        _testAccount(),
        prefs: prefs,
        loadAsset: (p) async => _testAssets[p]!,
        workers: CfWorkers(http: fake),
      );
      final second = await deployGstRelayWorker(
        _testAccount().copyWith(gstRelayWorkerUrl: first.url),
        prefs: prefs,
        loadAsset: (p) async => _testAssets[p]!,
        workers: CfWorkers(http: fake),
      );
      expect(second.authKey, first.authKey);
      final third = await deployGstRelayWorker(
        _testAccount(),
        prefs: prefs,
        loadAsset: (p) async => _testAssets[p]!,
        workers: CfWorkers(http: fake),
        authKey: 'explicit-key-123',
      );
      expect(third.authKey, 'explicit-key-123');
      expect(fake.uploadMetas.last['bindings'], [
        {'type': 'plain_text', 'name': 'AUTH_KEY', 'text': 'explicit-key-123'},
      ]);
    });
  });

  group('pinned GitHub fetching (build 2175 fix H5)', () {
    test('fetchPinned resolves the commit first, then fetches at that SHA', () async {
      const base = 'https://api.github.com';
      final fake = FakeCloudflareHttp({
        '$base/repos/o/r/commits?sha=main&path=worker%2Fworker.js&per_page=1':
            (200, '[{"sha":"deadbeef1234"}]'),
        'https://raw.githubusercontent.com/o/r/deadbeef1234/worker/worker.js':
            (200, 'pinned-code'),
      });
      final fetcher = GithubFetcher(http: fake);
      final code = await fetcher.fetchPinned('o', 'r', 'worker/worker.js', maxBytes: 1024);
      expect(code, 'pinned-code');
      expect(
        fake.requestedUrls,
        contains('https://raw.githubusercontent.com/o/r/deadbeef1234/worker/worker.js'),
      );
      expect(fake.requestedUrls.any((u) => u.contains('/main/')), isFalse);
    });

    test('fetchText enforces the size cap', () async {
      final fake = FakeCloudflareHttp({
        'https://example.com/big.js': (200, '01234567890'),
      });
      final fetcher = GithubFetcher(http: fake);
      await expectLater(
        fetcher.fetchText('https://example.com/big.js', 10),
        throwsA(isA<StateError>()),
      );
    });

    test('latestReleaseAsset picks the named asset and refuses a missing one', () async {
      const base = 'https://api.github.com';
      final fake = FakeCloudflareHttp({
        '$base/repos/o/r/releases/latest': (200,
            '{"tag_name":"v1","assets":[{"name":"worker.js","browser_download_url":"https://example.com/w.js","size":42},{"name":"other.txt","browser_download_url":"https://example.com/o.txt","size":1}]}'),
        'https://example.com/w.js': (200, 'release-code'),
      });
      final fetcher = GithubFetcher(http: fake);
      expect(
        await fetcher.fetchReleaseAsset('o', 'r', 'worker.js', maxBytes: 1024),
        'release-code',
      );
      await expectLater(
        fetcher.fetchReleaseAsset('o', 'r', 'missing.js', maxBytes: 1024),
        throwsA(isA<StateError>()),
      );
    });
  });

  group('panel registry, donor shape (build 2175 fix B2)', () {
    test('PanelRecord round-trips the donor JSON shape, null kv/d1 stay null', () {
      const json = {
        'v': 1,
        'code': 'NTR',
        'script': 'abc-ntr',
        'url': 'https://abc-ntr.testsub.workers.dev',
        'kv': 'kv-9',
        'd1': null,
        's': {'uuid': 'u-1', 'trPass': 't-1', 'subPath': 's-1'},
        'by': 'windows',
        'at': 123,
      };
      final record = PanelRecord.fromJson(json);
      expect(record.code, 'NTR');
      expect(record.kvId, 'kv-9');
      expect(record.d1Id, isNull);
      expect(record.secrets, {'uuid': 'u-1', 'trPass': 't-1', 'subPath': 's-1'});
      expect(record.by, 'windows');
      expect(PanelRecord.fromJson(record.toJson()).secrets, record.secrets);
    });

    test('put then get round-trips through the fake KV', () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final fake = FakeCloudflareHttp({
        '$base/storage/kv/namespaces?per_page=100&page=1': (200,
            '{"success":true,"result":[{"title":"mlmvpn-panels","id":"ns-1"}]}'),
      }, apiFallbacks: true);
      final registry = PanelRegistry(workers: CfWorkers(http: fake), http: fake);
      const record = PanelRecord(
        code: 'SPD',
        script: 'abc-spd',
        url: 'https://abc-spd.testsub.workers.dev',
        kvId: 'kv-9',
        secrets: {'token': 'tok-9'},
      );
      await registry.put(_testAccount(), record);
      final back = await registry.get(_testAccount(), 'SPD');
      expect(back?.script, 'abc-spd');
      expect(back?.secrets['token'], 'tok-9');
      expect(back?.kvId, 'kv-9');
    });

    test('live() returns the record only while its Worker still exists', () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      const recordJson =
          '{"v":1,"code":"SPD","script":"abc-spd","url":"https://abc-spd.testsub.workers.dev","kv":"kv-9","d1":null,"s":{"token":"tok-9"},"by":"windows","at":123}';
      final liveFake = FakeCloudflareHttp({
        '$base/storage/kv/namespaces?per_page=100&page=1': (200,
            '{"success":true,"result":[{"title":"mlmvpn-panels","id":"ns-1"}]}'),
        '$base/workers/scripts/abc-spd/settings': (200, '{"success":true}'),
      }, apiFallbacks: true);
      liveFake.kvValues['SPD'] = recordJson;
      final liveRegistry =
          PanelRegistry(workers: CfWorkers(http: liveFake), http: liveFake);
      final live = await liveRegistry.live(_testAccount(), 'SPD');
      expect(live?.secrets['token'], 'tok-9');

      final goneFake = FakeCloudflareHttp({
        '$base/storage/kv/namespaces?per_page=100&page=1': (200,
            '{"success":true,"result":[{"title":"mlmvpn-panels","id":"ns-1"}]}'),
        '$base/workers/scripts/abc-spd/settings': (404, '{"success":false}'),
      }, apiFallbacks: true);
      goneFake.kvValues['SPD'] = recordJson;
      final goneRegistry =
          PanelRegistry(workers: CfWorkers(http: goneFake), http: goneFake);
      expect(await goneRegistry.live(_testAccount(), 'SPD'), isNull);
    });
  });

  group('per-panel account fields (build 2175 fix B2)', () {
    test('new fields survive a JSON round-trip', () {
      final a = _testAccount().copyWith(
        spiderWorkerUrl: 'https://a-spd.testsub.workers.dev',
        spiderPanelToken: 'tok-spd',
        spiderKvId: 'kv-spd',
        spiderVersion: 1,
        novaWorkerUrl: 'https://a-nva.testsub.workers.dev',
        novaAdminPassword: 'pw-nva',
        novaDbId: 'd1-nva',
        novaKvId: 'kv-nva',
        netraWorkerUrl: 'https://a-ntr.testsub.workers.dev',
        netraUuid: 'u-ntr',
        netraTrPass: 't-ntr',
        netraSubPath: 's-ntr',
        gozargahWorkerUrl: 'https://a-gzg.testsub.workers.dev',
        gozargahPanelPath: 'p-gzg',
        gozargahSubPath: 's-gzg',
        gozargahAdminPassword: 'pw-gzg',
        gozargahDbId: 'd1-gzg',
        subgenWorkerUrl: 'https://sub-generator-abcdef.testsub.workers.dev',
        subgenKvId: 'kv-sub',
        dnsKvNamespaceId: 'kv-dns',
        dnsStatus: 'deployed',
        poolDbId: 'd1-pool',
        poolKvId: 'kv-pool',
        geminiExitId: 'id-gem',
        geminiExitPath: 'path-gem',
        geminiExitDoTag: 'v1',
        geminiExitVersion: 2,
        edgeGatewayWorkerUrl: 'https://a-gw.testsub.workers.dev',
        edgeGatewayUuid: 'u-gw',
        edgeGatewayVersion: 1,
      );
      final back = CloudAccount.fromJson(a.toJson());
      expect(back.spiderWorkerUrl, a.spiderWorkerUrl);
      expect(back.spiderPanelToken, 'tok-spd');
      expect(back.novaAdminPassword, 'pw-nva');
      expect(back.novaDbId, 'd1-nva');
      expect(back.netraUuid, 'u-ntr');
      expect(back.netraTrPass, 't-ntr');
      expect(back.netraSubPath, 's-ntr');
      expect(back.gozargahPanelPath, 'p-gzg');
      expect(back.gozargahSubPath, 's-gzg');
      expect(back.gozargahAdminPassword, 'pw-gzg');
      expect(back.subgenWorkerUrl, a.subgenWorkerUrl);
      expect(back.dnsKvNamespaceId, 'kv-dns');
      expect(back.dnsStatus, 'deployed');
      expect(back.poolDbId, 'd1-pool');
      expect(back.poolKvId, 'kv-pool');
      expect(back.geminiExitId, 'id-gem');
      expect(back.geminiExitPath, 'path-gem');
      expect(back.geminiExitDoTag, 'v1');
      expect(back.geminiExitVersion, 2);
      expect(back.edgeGatewayWorkerUrl, a.edgeGatewayWorkerUrl);
      expect(back.edgeGatewayUuid, 'u-gw');
      expect(back.edgeGatewayVersion, 1);
    });

    test('PanelBuild maps every engine to its own URL field', () {
      final a = _testAccount().copyWith(
        spiderWorkerUrl: 'https://s-spd.x',
        novaWorkerUrl: 'https://s-nva.x',
        netraWorkerUrl: 'https://s-ntr.x',
        gozargahWorkerUrl: 'https://s-gzg.x',
        subgenWorkerUrl: 'https://s-sub.x',
        edgeGatewayWorkerUrl: 'https://s-gw.x',
        geminiExitWorkerUrl: 'https://s-gem.x',
        edgWorkerUrl: 'https://s-edg.x',
      );
      expect(PanelBuild.workerUrl(a, 'SPIDER'), 'https://s-spd.x');
      expect(PanelBuild.workerUrl(a, 'NOVA'), 'https://s-nva.x');
      expect(PanelBuild.workerUrl(a, 'NETRA'), 'https://s-ntr.x');
      expect(PanelBuild.workerUrl(a, 'GOZARGAH'), 'https://s-gzg.x');
      expect(PanelBuild.workerUrl(a, 'SUBGEN'), 'https://s-sub.x');
      expect(PanelBuild.workerUrl(a, 'EDG-GW'), 'https://s-gw.x');
      expect(PanelBuild.workerUrl(a, 'EDG'), 'https://s-edg.x');
      expect(PanelBuild.workerUrl(a, 'GEMINI'), 'https://s-gem.x');
      expect(CloudAccount.scriptNameFor('https://abc-nva.sub.workers.dev'), 'abc-nva');
    });
  });

  group('worker env reads are all bound (build 2175 fix B2)', () {
    test('every env.* a bundled worker reads is bound by its deployer', () {
      const bound = {
        'mlm_worker.js': {'DB', 'ADMIN_PASSWORD', 'SESSIONS'},
        'nahan_worker.js': {'IOT_DB'},
        'sub_worker.js': {'kv'},
        'dns_worker.js': {'DEFAULT_REGION', 'KV'},
        'edg_worker.js': {'UUID', 'PROXYIP', 'ADMIN', 'KV'},
        'gemini_exit_worker.js': {'EXIT', 'EXIT_ID', 'EXIT_PATH', 'EXIT_HINT'},
        'mlmvpn_pool_worker.js': {'DB', 'POOL'},
        'gst_relay_worker.js': {'AUTH_KEY'},
      };
      // Reads that are optional by design (defaults in the worker, or
      // dashboard secrets preserved via keep_bindings, never invented
      // by the app): GH_REPO/GH_TOKEN survive a pool redeploy through
      // keep_bindings [secret_text]; DEBUG/STUDIO_* are deliberately
      // never sent (donor MlmDeployer); the rest are worker-internal
      // optionals with in-code defaults.
      const allowedUnbound = {
        'mlm_worker.js': {'DEBUG', 'STUDIO_BOOTSTRAP_HASH', 'STUDIO_ROUTE'},
        'nahan_worker.js': {
          'DASHBOARD_URL',
          'IOT_DB_INITIALIZED',
          'RELAY_IP',
          'SUBSCRIPTION_URL',
        },
        'sub_worker.js': <String>{},
        'dns_worker.js': <String>{},
        'edg_worker.js': {
          'BEST_SUB',
          'DEBUG',
          'GO2SOCKS5',
          'HOST',
          'KEY',
          'OFF_LOG',
          'PASSWORD',
          'PATH',
          'PRELOAD_RACE_DIAL',
          'PROXY_CONCURRENT_DIAL',
          'TCP_CONCURRENT_DIAL',
          'TOKEN',
          'URL',
          'admin',
          'password',
          'pswd',
          'uuid',
        },
        'gemini_exit_worker.js': <String>{},
        'mlmvpn_pool_worker.js': {'GH_REPO', 'GH_TOKEN'},
        'gst_relay_worker.js': <String>{},
      };
      final envRe = RegExp(r'env\.([A-Za-z_][A-Za-z0-9_]*)');
      for (final entry in bound.entries) {
        final file = File('assets/cloudflare/${entry.key}');
        expect(file.existsSync(), isTrue, reason: entry.key);
        final reads = envRe
            .allMatches(file.readAsStringSync())
            .map((m) => m.group(1)!)
            .toSet();
        expect(reads, isNotEmpty, reason: entry.key);
        for (final name in reads) {
          expect(
            entry.value.contains(name) || allowedUnbound[entry.key]!.contains(name),
            isTrue,
            reason: '${entry.key} reads env.$name but no deployer binds it',
          );
        }
        for (final name in entry.value) {
          expect(reads.contains(name), isTrue,
              reason: '${entry.key} is bound as $name but never reads it');
        }
      }
      // The Edge Gateway reads env.UUID (required, config.js) — bound
      // as a secret by the gateway deployer; the BPB v5 worker reads
      // its config from the prepended EMBEDED_SETTINGS global and
      // throws on env UUID/TR_PASS bindings, so it binds only `kv`.
      final gwConfig = File('assets/cloudflare/edge_gateway/config.js').readAsStringSync();
      expect(gwConfig, contains('env.UUID'));
      final bpb = File('assets/cloudflare/worker.js').readAsStringSync();
      expect(bpb, contains('EMBEDED_SETTINGS'));
      expect(bpb, contains('BPB Panel v5 can only be installed'));
    });
  });

  group('fix C — ladder key + tos format (adversarial review)', () {
    test('M4: warpLadderNetworkKey hashes the identity (donor '
        'NetworkProfile.hashKey) and folds the family in', () {
      // SHA-256, first 16 hex — pinned against hashlib, not
      // against the implementation itself.
      expect(
        warpLadderNetworkKey('MyHomeWiFi', hasIpv6: true),
        'bcb95308992d38c2|v6',
      );
      expect(
        warpLadderNetworkKey('MyHomeWiFi', hasIpv6: false),
        'bcb95308992d38c2|v4',
      );
      // The raw SSID never appears in the key.
      expect(
        warpLadderNetworkKey('MyHomeWiFi', hasIpv6: true),
        isNot(contains('MyHomeWiFi')),
      );
      // Same network, same family → same key; a family change
      // starts with a clean slate.
      expect(
        warpLadderNetworkKey('MyHomeWiFi', hasIpv6: true),
        warpLadderNetworkKey('MyHomeWiFi', hasIpv6: true),
      );
      expect(
        warpLadderNetworkKey('MyHomeWiFi', hasIpv6: true),
        isNot(warpLadderNetworkKey('MyHomeWiFi', hasIpv6: false)),
      );
      // 'unknown' hashes differently from 'none'.
      expect(
        warpLadderNetworkKey('unknown', hasIpv6: false),
        'b23a6a8439c0dde5|v4',
      );
    });

    test('M4/H1: the ladder learns per hashed network key — a blocked '
        'member is skipped, a working one is cleared', () async {
      final store = MemoryWarpLadderStore();
      final ladder = WarpLadder(
        networkKey: warpLadderNetworkKey('MyHomeWiFi', hasIpv6: true),
        store: store,
      );
      // Nothing learned yet: the requested member starts.
      expect(await ladder.pick('masque'), 'masque');
      // A failed connect marks it blocked; the next tap hands
      // over to the successor instead of scanning a closed door.
      await ladder.markBlocked('masque');
      expect(await ladder.pick('masque'), 'wireguard');
      expect(await ladder.allClosedRecently('masque'), isFalse);
      // A data-proven connect clears the block: the member
      // starts again.
      await ladder.markWorks('masque');
      expect(await ladder.pick('masque'), 'masque');
      // The store holds hashes, never the SSID.
      final dump = await ladder.dump();
      expect(dump, isNot(contains('MyHomeWiFi')));
    });

    test('L3: formatWarpTos matches the donor format '
        '(yyyy-MM-dd\'T\'HH:mm:ss.SSSXXX, never Z)', () {
      // Timezone-agnostic pin: the offset is the input's own
      // local offset, so the test holds in any zone (UTC on
      // this runner, +03:30 on the owner's phone).
      final at = DateTime(2026, 12, 8, 10, 30, 5, 123);
      final out = formatWarpTos(at);
      final off = at.timeZoneOffset;
      final sign = off.isNegative ? '-' : '+';
      final a = off.abs();
      String two(int n) => n.toString().padLeft(2, '0');
      final expected =
          '2026-12-08T10:30:05.123$sign${two(a.inHours)}:${two(a.inMinutes % 60)}';
      expect(out, expected);
      // Shape: always 3-digit milliseconds, numeric offset.
      expect(
        out,
        matches(
          RegExp(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$'),
        ),
      );
      expect(out.endsWith('Z'), isFalse);
      // Zero milliseconds are still written as .000 (Dart's
      // toIso8601String would omit them).
      expect(formatWarpTos(DateTime(2026, 1, 2, 3, 4, 5)), contains('.000'));
    });
  });
}

/// The account every deployer test deploys onto.
CloudAccount _testAccount() => CloudAccount(
      id: 'a1',
      token: 'tok-1',
      email: 'owner@example.com',
      name: 'Test',
      accountId: 'acct-1',
      addedAt: '2026-12-08',
    );

Map<String, Object> _cfAnswers() {
  const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
  return {
    '$base/workers/subdomain': (200, '{"success":true,"result":{"subdomain":"testsub"}}'),
    '$base/storage/kv/namespaces': (200, '{"success":true,"result":{"id":"kv-1"}}'),
    '$base/d1/database': (200, '{"success":true,"result":{"uuid":"d1-1"}}'),
    '$base/storage/kv/namespaces?per_page=100&page=1': (200, '{"success":true,"result":[]}'),
    '$base/d1/database?per_page=100&page=1': (200, '{"success":true,"result":[]}'),
  };
}

const Map<String, String> _testAssets = {
  'assets/cloudflare/mlm_worker.js': 'export default { /* mlm */ };',
  'assets/cloudflare/nahan_worker.js': 'export default { /* nahan */ };',
  'assets/cloudflare/sub_worker.js': 'export default { /* sub */ };',
  'assets/cloudflare/dns_worker.js': 'export default { /* dns */ };',
  'assets/cloudflare/edg_worker.js': 'export default { /* edg */ };',
  'assets/cloudflare/gemini_exit_worker.js': 'export default { /* gemini */ };',
  'assets/cloudflare/mlmvpn_pool_worker.js': 'export default { /* pool */ };',
  'assets/cloudflare/vpngate_relay_worker.js': 'export default { /* relay */ };',
  'assets/cloudflare/worker.js': '/* bpb v5 */ export default {};',
  'assets/cloudflare/edge_gateway/worker.js': 'export default {};',
  'assets/cloudflare/edge_gateway/gateway.js': 'export default {};',
  'assets/cloudflare/edge_gateway/session.js': 'export default {};',
  'assets/cloudflare/edge_gateway/vless.js': 'export default {};',
  'assets/cloudflare/edge_gateway/config.js': 'export default {};',
  'assets/cloudflare/edge_gateway/dns.js': 'export default {};',
  'assets/cloudflare/edge_gateway/bytes.js': 'export default {};',
  'assets/cloudflare/gst_relay_worker.js': 'export default { /* gst */ };',
};

/// A canned GitHub fetcher: pinned files and release assets by
/// `owner/repo/path` (or `owner/repo/asset`), recording what was asked.
class FakeGithubFetcher extends GithubFetcher {
  FakeGithubFetcher({this.pinned = const {}, this.releaseAssets = const {}, this.versionJson});

  final Map<String, String> pinned;
  final Map<String, String> releaseAssets;
  final String? versionJson;
  final List<String> fetchedPinned = [];
  final List<String> fetchedRelease = [];

  @override
  Future<String> fetchPinned(
    String owner,
    String repo,
    String path, {
    String branch = 'main',
    required int maxBytes,
  }) async {
    fetchedPinned.add('$owner/$repo/$path');
    if (path == 'version.json' && versionJson != null) return versionJson!;
    final code = pinned['$owner/$repo/$path'];
    if (code == null) throw StateError('no canned pinned code for $owner/$repo/$path');
    return code;
  }

  @override
  Future<String> fetchReleaseAsset(
    String owner,
    String repo,
    String assetName, {
    required int maxBytes,
  }) async {
    fetchedRelease.add('$owner/$repo/$assetName');
    final code = releaseAssets['$owner/$repo/$assetName'];
    if (code == null) {
      throw StateError('no canned release asset for $owner/$repo/$assetName');
    }
    return code;
  }
}

class _Harness {
  _Harness({
    Map<String, String>? assets,
    FakeGithubFetcher? github,
    PanelHttpFunction? panelHttp,
    CloudAccount? account,
  })  : fake = FakeCloudflareHttp(_cfAnswers(), apiFallbacks: true),
        assets = assets ?? _testAssets,
        github = github ?? FakeGithubFetcher(),
        panelHttp = panelHttp ??
            ((_, __, {headers, body}) async =>
                (status: 200, body: '{}', setCookie: '')),
        saved = account ?? _testAccount();

  final FakeCloudflareHttp fake;
  final Map<String, String> assets;
  final FakeGithubFetcher github;
  final PanelHttpFunction panelHttp;
  CloudAccount saved;

  DeployerContext ctx([CloudAccount? account]) => DeployerContext(
        account: account ?? saved,
        saveAccount: (a) async {
          saved = a;
        },
        workers: CfWorkers(http: fake),
        registry: PanelRegistry(workers: CfWorkers(http: fake), http: fake),
        http: fake,
        github: github,
        loadAsset: (p) async => assets[p] ?? (throw StateError('no asset $p')),
        panelHttp: panelHttp,
        claimRetryDelay: Duration.zero,
      );

  Map<String, dynamic> get lastMeta => fake.uploadMetas.last;

  List<Map<String, dynamic>> bindings([Map<String, dynamic>? meta]) {
    final m = meta ?? lastMeta;
    return (m['bindings'] as List).cast<Map<String, dynamic>>();
  }

  Map<String, dynamic>? binding(String name, [Map<String, dynamic>? meta]) {
    for (final b in bindings(meta)) {
      if (b['name'] == name) return b;
    }
    return null;
  }
}
