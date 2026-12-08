// Build 2178 contract tests — worker deploy/upload failures.
//
// The owner's 2177 device verdict ("workers don't upload"): only MLM,
// POOL, GST and the identity relay showed deployed URLs; NHN, BPB,
// EDG, SUBGEN, GOZARGAH, DNS, RELAY and GEMINI showed none. These
// tests pin the fixes, per deployer, against a fake Cloudflare API:
// the routed transport default, the D1 name/prefix repair, the
// paginated KV/D1 lists, the real-error surfacing (create errors,
// quota guidance, migration failures), the subdomain creation, the
// transport retry, and the deploy error reaching the Cloud tab row.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/cloudflare/cf_workers.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';
import 'package:firefox_vpn/cloudflare/deployers.dart';
import 'package:firefox_vpn/cloudflare/panel_registry.dart';
import 'package:firefox_vpn/cloudflare/plugin_cloudflare_http.dart';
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
  /// or 404. PUT `…/workers/subdomain` → 200 (subdomain creation).
  final bool apiFallbacks;

  final List<String> requestedUrls = [];

  /// Every request, in order.
  final List<({String method, String url, String? body})> requests = [];

  /// The KV values written through this fake, by key.
  final Map<String, String> kvValues = {};

  /// Every multipart upload's decoded metadata, in order.
  final List<Map<String, dynamic>> uploadMetas = [];

  /// Every multipart upload's URL, in order.
  final List<String> uploadedUrls = [];

  /// Upload statuses served in order (default 200 once exhausted).
  final List<int> uploadStatuses = [];

  /// Upload bodies served in order (default '{"success":true}').
  final List<String> uploadBodies = [];

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    requestedUrls.add(url.toString());
    requests.add((method: method, url: url.toString(), body: body));
    final a = answers[url.toString()];
    if (a == 'throw') throw const SocketException('fake transport failure');
    if (a is (int, String)) return (status: a.$1, body: a.$2);
    if (apiFallbacks) {
      final u = url.toString();
      if (method == 'POST' &&
          u.contains('/workers/scripts/') &&
          u.endsWith('/subdomain')) {
        return (status: 200, body: '{"success":true}');
      }
      if (method == 'PUT' && u.endsWith('/workers/subdomain')) {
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
    final status = uploadStatuses.isNotEmpty ? uploadStatuses.removeAt(0) : 200;
    final body = uploadBodies.isNotEmpty ? uploadBodies.removeAt(0) : '{"success":true}';
    return (status: status, body: body);
  }
}

/// A canned GitHub fetcher: pinned files and release assets by
/// `owner/repo/path` (or `owner/repo/asset`).
class FakeGithubFetcher extends GithubFetcher {
  FakeGithubFetcher({this.pinned = const {}, this.releaseAssets = const {}});

  final Map<String, String> pinned;
  final Map<String, String> releaseAssets;

  @override
  Future<String> fetchPinned(
    String owner,
    String repo,
    String path, {
    String branch = 'main',
    required int maxBytes,
  }) async {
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
    final code = releaseAssets['$owner/$repo/$assetName'];
    if (code == null) {
      throw StateError('no canned release asset for $owner/$repo/$assetName');
    }
    return code;
  }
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
};

class _Harness {
  _Harness({
    Map<String, Object>? answers,
    Map<String, String>? assets,
    FakeGithubFetcher? github,
    PanelHttpFunction? panelHttp,
    CloudAccount? account,
  })  : fake = FakeCloudflareHttp(answers ?? _cfAnswers(), apiFallbacks: true),
        assets = assets ?? _testAssets,
        github = github ?? FakeGithubFetcher(),
        panelHttp = panelHttp ??
            ((_, _, {headers, body}) async =>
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
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('deploy transport default (build 2178 F1)', () {
    test('DeployerContext defaults to the routed transport', () {
      final ctx = DeployerContext(
        account: _testAccount(),
        saveAccount: (_) async {},
        loadAsset: (p) async => _testAssets[p]!,
      );
      expect(ctx.http, isA<PluginCloudflareHttp>());
    });

    testWidgets('BPB deploy goes through the plugin channel when no http is given',
        (tester) async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final seen = <String>[];
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        const MethodChannel(kWarpCountryChannel),
        (call) async {
          final args = call.arguments as Map?;
          final method = args?['method'] as String? ?? '';
          final url = args?['url'] as String? ?? '';
          seen.add('$method $url');
          if (url.endsWith('/workers/subdomain') && method == 'GET') {
            return {
              'status': 200,
              'body': '{"success":true,"result":{"subdomain":"testsub"}}',
            };
          }
          if (url.contains('/storage/kv/namespaces') &&
              url.contains('per_page=100')) {
            return {'status': 200, 'body': '{"success":true,"result":[]}'};
          }
          if (method == 'POST' && url.endsWith('/storage/kv/namespaces')) {
            return {
              'status': 200,
              'body': '{"success":true,"result":{"id":"kv-1"}}',
            };
          }
          if (method == 'PUT' && url.contains('/workers/scripts/')) {
            return {'status': 200, 'body': '{"success":true}'};
          }
          if (method == 'POST' && url.endsWith('/subdomain')) {
            return {'status': 200, 'body': '{"success":true}'};
          }
          if (url.contains('/values/')) {
            return {'status': 200, 'body': '{"success":true}'};
          }
          return {'status': 404, 'body': '{"success":false}'};
        },
      );
      addTearDown(() => messenger.setMockMethodCallHandler(
            const MethodChannel(kWarpCountryChannel),
            null,
          ));
      CloudAccount? saved;
      final ctx = DeployerContext(
        account: _testAccount(),
        saveAccount: (a) async {
          saved = a;
        },
        loadAsset: (p) async => _testAssets[p]!,
      );
      final deployed = await BpbDeployer().deploy(ctx);
      expect(deployed.url, startsWith('https://'));
      expect(deployed.url, endsWith('.testsub.workers.dev'));
      expect(saved?.workerUrl, deployed.url);
      // The upload itself went through the plugin channel, not direct.
      expect(
        seen.any((s) => s.startsWith('PUT $base/workers/scripts/')),
        isTrue,
      );
      expect(
        seen.any((s) => s.startsWith('GET $base/workers/subdomain')),
        isTrue,
      );
    });

    testWidgets('plugin transport falls back to direct on a Kotlin error',
        (tester) async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        const MethodChannel(kWarpCountryChannel),
        (call) async {
          throw PlatformException(code: 'ERR', message: 'no healthy route');
        },
      );
      addTearDown(() => messenger.setMockMethodCallHandler(
            const MethodChannel(kWarpCountryChannel),
            null,
          ));
      final fake = FakeCloudflareHttp({
        'https://api.cloudflare.com/client/v4/accounts/acct-1/workers/subdomain':
            (200, '{"success":true,"result":{"subdomain":"testsub"}}'),
      });
      final transport = PluginCloudflareHttp(fallback: fake);
      final r = await transport.request(
        'GET',
        Uri.parse(
          'https://api.cloudflare.com/client/v4/accounts/acct-1/workers/subdomain',
        ),
      );
      expect(r.status, 200);
      expect(r.body, contains('testsub'));
    });
  });

  group('D1 names carry their lookup prefix (build 2178 F2)', () {
    test('NHN creates nhn_db_* and reuses an orphaned one on retry', () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final answers = _cfAnswers();
      answers['$base/d1/database?per_page=100&page=1'] = (200,
          '{"success":true,"result":[{"name":"nhn_db_a1b2c3","uuid":"d1-orphan"}]}');
      final h = _Harness(answers: answers);
      final deployed = await NahanPanelDeployer().deploy(h.ctx());
      expect(deployed.d1Id, 'd1-orphan');
      expect(deployed.url, startsWith('https://'));
      // No second D1 was created: the orphan was found and reused.
      expect(
        h.fake.requests.any((r) =>
            r.method == 'POST' && r.url == '$base/d1/database'),
        isFalse,
      );
    });

    test('NHN creates a fresh database under the nhn_db_ prefix', () async {
      final h = _Harness();
      await NahanPanelDeployer().deploy(h.ctx());
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final create = h.fake.requests.firstWhere(
        (r) => r.method == 'POST' && r.url == '$base/d1/database',
      );
      final name = (jsonDecode(create.body!) as Map)['name'] as String;
      expect(name, matches(RegExp(r'^nhn_db_[0-9a-f]{6}$')));
    });

    test('MLM creates mlm_db_* and reuses an orphaned one on retry', () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final answers = _cfAnswers();
      answers['$base/d1/database?per_page=100&page=1'] = (200,
          '{"success":true,"result":[{"name":"mlm_db_c3d4e5","uuid":"d1-mlm-orphan"}]}');
      final h = _Harness(answers: answers);
      final deployed = await MlmPanelDeployer().deploy(h.ctx());
      expect(deployed.d1Id, 'd1-mlm-orphan');
      expect(
        h.fake.requests.any((r) =>
            r.method == 'POST' && r.url == '$base/d1/database'),
        isFalse,
      );
    });

    test('MLM creates a fresh database under the mlm_db_ prefix', () async {
      final h = _Harness();
      await MlmPanelDeployer().deploy(h.ctx());
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final create = h.fake.requests.firstWhere(
        (r) => r.method == 'POST' && r.url == '$base/d1/database',
      );
      final name = (jsonDecode(create.body!) as Map)['name'] as String;
      expect(name, matches(RegExp(r'^mlm_db_[0-9a-f]{6}$')));
    });
  });

  group('KV/D1 list pagination + real create errors (build 2178 F3)', () {
    test('BPB finds the mlmvpn namespace on page 2', () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final page1 = List.generate(
        100,
        (i) => {'title': 'ns-$i', 'id': 'id-$i'},
      );
      final answers = _cfAnswers();
      answers['$base/storage/kv/namespaces'] = (400,
          '{"success":false,"errors":[{"code":10014,"message":"a namespace with this title already exists"}]}');
      answers['$base/storage/kv/namespaces?per_page=100&page=1'] =
          (200, jsonEncode({'success': true, 'result': page1}));
      answers['$base/storage/kv/namespaces?per_page=100&page=2'] = (200,
          '{"success":true,"result":[{"title":"mlmvpn","id":"kv-mlm"}]}');
      final h = _Harness(answers: answers);
      final deployed = await BpbDeployer().deploy(h.ctx());
      expect(deployed.kvId, 'kv-mlm');
      expect(deployed.url, startsWith('https://'));
      expect(
        h.fake.requestedUrls,
        contains('$base/storage/kv/namespaces?per_page=100&page=2'),
      );
    });

    test('create-or-find keeps the real Cloudflare error when truly missing',
        () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final answers = _cfAnswers();
      answers['$base/storage/kv/namespaces'] = (400,
          '{"success":false,"errors":[{"code":10000,"message":"KV namespace limit reached for this account"}]}');
      final h = _Harness(answers: answers);
      await expectLater(
        BpbDeployer().deploy(h.ctx()),
        throwsA(
          isA<StateError>().having(
            (e) => e.message,
            'message',
            contains('KV namespace limit reached for this account'),
          ),
        ),
      );
    });
  });

  group('D1 quota guidance (build 2178 F3)', () {
    test('NHN at the D1 cap names the databases using it', () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final existing = List.generate(
        10,
        (i) => {'name': 'mlm_db_000$i', 'uuid': 'uuid-$i'},
      );
      final answers = _cfAnswers();
      answers['$base/d1/database?per_page=100&page=1'] =
          (200, jsonEncode({'success': true, 'result': existing}));
      answers['$base/d1/database'] = (400,
          '{"success":false,"errors":[{"code":10000,"message":"System limit reached: maximum number of databases per account"}]}');
      final h = _Harness(answers: answers);
      await expectLater(
        NahanPanelDeployer().deploy(h.ctx()),
        throwsA(
          isA<StateError>().having((e) => e.message, 'message', allOf([
                contains('D1 database limit'),
                contains('mlm_db_0001'),
                contains('dash.cloudflare.com'),
              ])),
        ),
      );
    });
  });

  group('migration failures keep the real error (build 2178 F3)', () {
    test('Gemini exit reports the real upload refusal', () async {
      final h = _Harness();
      h.fake.uploadStatuses.addAll([400, 400]);
      h.fake.uploadBodies.addAll([
        '{"success":false,"errors":[{"code":10021,"message":"Durable Object class GeminiExit already exists under a different tag"}]}',
        '{"success":false,"errors":[{"code":10021,"message":"Durable Object class GeminiExit already exists under a different tag"}]}',
      ]);
      await expectLater(
        GeminiExitDeployer().deploy(h.ctx()),
        throwsA(
          isA<StateError>().having(
            (e) => e.message,
            'message',
            contains('already exists under a different tag'),
          ),
        ),
      );
    });

    test('Gemini exit still deploys when the keep migration answers', () async {
      final h = _Harness();
      h.fake.uploadStatuses.addAll([400, 200]);
      h.fake.uploadBodies.addAll([
        '{"success":false,"errors":[{"code":10021,"message":"class already exists"}]}',
        '{"success":true}',
      ]);
      final deployed = await GeminiExitDeployer().deploy(h.ctx());
      expect(deployed.url, startsWith('https://'));
      expect(h.fake.uploadMetas.length, 2);
    });
  });

  group('subdomain creation (build 2178 F4)', () {
    test('BPB creates the subdomain when the account has none', () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final answers = _cfAnswers();
      answers['$base/workers/subdomain'] = (200, '{"success":true}');
      final h = _Harness(answers: answers);
      final deployed = await BpbDeployer().deploy(h.ctx());
      expect(deployed.url, startsWith('https://'));
      expect(deployed.url, endsWith('.workers.dev'));
      expect(
        h.fake.requests.any((r) =>
            r.method == 'PUT' && r.url == '$base/workers/subdomain'),
        isTrue,
      );
    });

    test('MLM creates the subdomain when the account has none', () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final answers = _cfAnswers();
      answers['$base/workers/subdomain'] = (200, '{"success":true}');
      final h = _Harness(answers: answers);
      final deployed = await MlmPanelDeployer().deploy(h.ctx());
      expect(deployed.url, startsWith('https://'));
      expect(
        h.fake.requests.any((r) =>
            r.method == 'PUT' && r.url == '$base/workers/subdomain'),
        isTrue,
      );
    });

    test('Relay still refuses without a subdomain (donor parity)', () async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final answers = _cfAnswers();
      answers['$base/workers/subdomain'] = (200, '{"success":true}');
      final h = _Harness(answers: answers);
      await expectLater(
        VpnGateRelayDeployer().deploy(h.ctx()),
        throwsA(
          isA<StateError>().having(
            (e) => e.message,
            'message',
            contains('no workers.dev subdomain'),
          ),
        ),
      );
    });
  });

  group('transport retry (build 2178 F5)', () {
    test('withTransportRetry retries a dropped connection then succeeds',
        () async {
      var attempts = 0;
      final value = await withTransportRetry(
        () async {
          attempts++;
          if (attempts < 3) throw const SocketException('dropped');
          return 7;
        },
        delay: (_) => Duration.zero,
      );
      expect(value, 7);
      expect(attempts, 3);
    });

    test('withTransportRetry gives up after three attempts', () async {
      var attempts = 0;
      await expectLater(
        withTransportRetry(
          () async {
            attempts++;
            throw const SocketException('dropped');
          },
          delay: (_) => Duration.zero,
        ),
        throwsA(isA<SocketException>()),
      );
      expect(attempts, 3);
    });

    test('withTransportRetry never retries an API refusal', () async {
      var attempts = 0;
      await expectLater(
        withTransportRetry(
          () async {
            attempts++;
            throw CloudflareApiException('HTTP 403: no', status: 403);
          },
          delay: (_) => Duration.zero,
        ),
        throwsA(isA<CloudflareApiException>()),
      );
      expect(attempts, 1);
    });

    test('review H2: a POST runs exactly once, even on a dropped line',
        () async {
      // A POST retried after a timeout that landed after the server
      // committed would duplicate the resource (second POST /users
      // fails username_taken though the user was created).
      var attempts = 0;
      await expectLater(
        withTransportRetry(
          () async {
            attempts++;
            throw const SocketException('dropped');
          },
          method: 'POST',
          delay: (_) => Duration.zero,
        ),
        throwsA(isA<SocketException>()),
      );
      expect(attempts, 1);
    });

    test('review H2: a GET is still retried up to three times', () async {
      var attempts = 0;
      final value = await withTransportRetry(
        () async {
          attempts++;
          if (attempts < 3) throw const SocketException('dropped');
          return 7;
        },
        method: 'GET',
        delay: (_) => Duration.zero,
      );
      expect(value, 7);
      expect(attempts, 3);
    });

    test('review H2: a PUT upload is still retried up to three times',
        () async {
      var attempts = 0;
      await expectLater(
        withTransportRetry(
          () async {
            attempts++;
            throw const SocketException('dropped');
          },
          method: 'PUT',
          delay: (_) => Duration.zero,
        ),
        throwsA(isA<SocketException>()),
      );
      expect(attempts, 3);
    });
  });

  group('deploy failure reaches the row (build 2178 F6)', () {
    testWidgets('a refused BPB upload shows the real error on the BPB row',
        (tester) async {
      const base = 'https://api.cloudflare.com/client/v4/accounts/acct-1';
      final temp = Directory.systemTemp.createTempSync('b2178-row-');
      addTearDown(() {
        if (temp.existsSync()) temp.deleteSync(recursive: true);
      });
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(
        const MethodChannel('app/android'),
        (call) async {
          if (call.method == 'dataDir') return '${temp.path}/files';
          if (call.method == 'secretLoad') {
            final args = call.arguments as Map?;
            if (args?['key'] == 'cloudflare_accounts_v1') {
              return jsonEncode([_testAccount().toJson()]);
            }
            return null;
          }
          if (call.method == 'secretStore') return true;
          return null;
        },
      );
      addTearDown(() => messenger.setMockMethodCallHandler(
            const MethodChannel('app/android'),
            null,
          ));
      messenger.setMockMethodCallHandler(
        const MethodChannel(kWarpCountryChannel),
        (call) async {
          final args = call.arguments as Map?;
          final method = args?['method'] as String? ?? '';
          final url = args?['url'] as String? ?? '';
          if (method == 'GET' && url.endsWith('/workers/subdomain')) {
            return {
              'status': 200,
              'body': '{"success":true,"result":{"subdomain":"testsub"}}',
            };
          }
          if (url.contains('/storage/kv/namespaces') &&
              url.contains('per_page=100')) {
            return {'status': 200, 'body': '{"success":true,"result":[]}'};
          }
          if (method == 'POST' && url.endsWith('/storage/kv/namespaces')) {
            return {
              'status': 200,
              'body': '{"success":true,"result":{"id":"kv-1"}}',
            };
          }
          if (method == 'PUT' && url.contains('/workers/scripts/')) {
            return {
              'status': 403,
              'body':
                  '{"success":false,"errors":[{"code":10037,"message":"Authentication error: the token cannot access this account"}]}',
            };
          }
          if (method == 'POST' && url.endsWith('/subdomain')) {
            return {'status': 200, 'body': '{"success":true}'};
          }
          if (url.contains('/values/')) {
            return {'status': 200, 'body': '{"success":true}'};
          }
          return {'status': 404, 'body': '{"success":false}'};
        },
      );
      addTearDown(() => messenger.setMockMethodCallHandler(
            const MethodChannel(kWarpCountryChannel),
            null,
          ));
      // The page's usage + account-status probes go direct (dart:io);
      // answer them without a network.
      HttpOverrides.global = _FakeHttpOverrides({
        'GET $base/workers/subdomain': (200,
            '{"success":true,"result":{"subdomain":"testsub"}}'),
        'POST https://api.cloudflare.com/client/v4/graphql': (200,
            '{"data":{"viewer":{"accounts":[]}}}'),
      });
      addTearDown(() => HttpOverrides.global = null);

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
      expect(find.text('BPB'), findsOneWidget);
      await tester.ensureVisible(find.text('BPB'));
      await tester.pump();
      await tester.tap(find.text('BPB'));
      await tester.pump();
      expect(find.text('Install on Cloudflare'), findsOneWidget);
      await tester.ensureVisible(find.text('Install on Cloudflare'));
      await tester.runAsync(() async {
        await tester.tap(find.text('Install on Cloudflare'));
        await Future<void>.delayed(const Duration(seconds: 1));
      });
      await tester.pump();
      // The real Cloudflare refusal, on the BPB row that failed —
      // never a silent nothing. (The top banner carries the same
      // text; the ListView builds lazily, so the two are never
      // mounted at once — each is checked in turn.)
      expect(
        find.textContaining('Authentication error'),
        findsOneWidget,
      );
      expect(find.textContaining('HTTP 403'), findsOneWidget);
      // Scroll back to the top: the banner carries the same error.
      await tester.drag(find.byType(ListView).first, const Offset(0, 3000));
      await tester.pump();
      expect(
        find.textContaining('Authentication error'),
        findsWidgets,
      );
    });
  });
}

/// [HttpOverrides] answering the page's direct calls without a network.
class _FakeHttpOverrides extends HttpOverrides {
  _FakeHttpOverrides(this.answers);

  final Map<String, (int, String)> answers;

  @override
  HttpClient createHttpClient(SecurityContext? context) =>
      _FakeHttpClient(answers);
}

class _FakeHttpClient implements HttpClient {
  _FakeHttpClient(this.answers);

  final Map<String, (int, String)> answers;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);

  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) async {
    final a = answers['$method $url'] ?? (404, '{"success":false}');
    return _FakeHttpClientRequest(a.$1, a.$2);
  }

  @override
  void close({bool force = false}) {}
}

class _FakeHttpClientRequest implements HttpClientRequest {
  _FakeHttpClientRequest(this.status, this.body);

  final int status;
  final String body;
  final _headers = _FakeHttpHeaders();

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);

  @override
  HttpHeaders get headers => _headers;

  @override
  void write(Object? obj) {}

  @override
  void add(List<int> data) {}

  @override
  Future<HttpClientResponse> close() async =>
      _FakeHttpClientResponse(status, body);
}

class _FakeHttpHeaders implements HttpHeaders {
  final _values = <String, List<String>>{};

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);

  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) {
    _values[name.toLowerCase()] = [value.toString()];
  }

  @override
  set contentType(ContentType? value) {
    if (value != null) _values['content-type'] = [value.value];
  }

  @override
  ContentType? get contentType {
    final v = _values['content-type']?.first;
    return v == null ? null : ContentType.parse(v);
  }
}

class _FakeHttpClientResponse extends Stream<List<int>>
    implements HttpClientResponse {
  _FakeHttpClientResponse(this.statusCode, String body)
      : _body = utf8.encode(body);

  @override
  final int statusCode;
  final List<int> _body;

  @override
  StreamSubscription<List<int>> listen(
    void Function(List<int> event)? onData, {
    Function? onError,
    void Function()? onDone,
    bool? cancelOnError,
  }) =>
      Stream<List<int>>.fromIterable([_body]).listen(
        onData,
        onError: onError,
        onDone: onDone,
        cancelOnError: cancelOnError,
      );

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
