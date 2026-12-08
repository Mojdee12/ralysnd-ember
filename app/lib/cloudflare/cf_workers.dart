/// Build 2175 (component 6): the Workers API — a Dart port of the
/// donor's `CfWorkers` (scanner/engines/cloud/CfWorkers.kt), on
/// dart:io HttpClient (the donor's is OkHttp-bound).
///
/// The shared deploy surface every panel/worker deployer stands on:
/// subdomain, KV namespaces, D1 databases, script upload (single
/// module or multi-module), workers.dev enablement, removal.
library;

import 'dart:convert';

import '../cloudflare/cloud_account.dart';
import '../cloudflare/cloud_auth.dart';
import '../cloudflare/cloudflare_http.dart';
import '../cloudflare/plugin_cloudflare_http.dart';
import '../cloudflare/warp_id_relay.dart' show generateSafeSubdomain;

class CfWorkers {
  // Build 2178: the deploy path goes through the Kotlin healthy-first
  // route (WorkerRoute: ordered addresses, split ClientHello, tunnel
  // fallback) exactly like the identity relay already does — the
  // plain direct transport is only the fallback when the plugin has
  // no such method (tests, desktop). The donor routes every deploy
  // call through its routed client the same way; the direct-only
  // default is what left deploys dying on filtered lines while the
  // relay (plugin route) worked.
  CfWorkers({CloudflareHttp? http}) : _http = http ?? PluginCloudflareHttp();

  final CloudflareHttp _http;

  String _api(CloudAccount account) =>
      'https://api.cloudflare.com/client/v4/accounts/${account.accountId}';

  Map<String, String> _headers(CloudAccount account) => headersForAccount(
        authScheme: account.authScheme,
        token: account.token,
        email: account.email,
      );

  /// The account's `<sub>.workers.dev` name; throws when the account
  /// has none yet.
  Future<String> subdomain(CloudAccount account) async {
    final r = await cloudflareJson(
      _http,
      'GET',
      Uri.parse('${_api(account)}/workers/subdomain'),
      headers: _headers(account),
    );
    final sub = (r['result'] as Map<String, dynamic>?)?['subdomain'] as String? ?? '';
    if (sub.isEmpty) {
      throw StateError('This account has no workers.dev subdomain yet.');
    }
    return sub;
  }

  /// The account's `<sub>.workers.dev` name, made with a neutral one
  /// when the account has none yet (what the BPB and Edge deploys do).
  /// A refusal because the account already has one reads it instead.
  Future<String> ensureSubdomain(CloudAccount account) async {
    try {
      return await subdomain(account);
    } catch (_) {}
    final headers = _headers(account);
    for (var i = 0; i < 3; i++) {
      final name = generateSafeSubdomain();
      try {
        await cloudflareJson(
          _http,
          'PUT',
          Uri.parse('${_api(account)}/workers/subdomain'),
          headers: headers,
          body: jsonEncode({'subdomain': name}),
        );
        return name;
      } on CloudflareApiException catch (e) {
        if (e.message.contains('10007')) return subdomain(account);
      }
    }
    throw StateError(
      'Could not create a workers.dev subdomain. Create one in the Cloudflare dashboard.',
    );
  }

  /// A KV namespace titled [title]: made, or found when a namespace
  /// of that title exists.
  Future<String> kv(CloudAccount account, String title) => _createOrFind(
        account,
        'storage/kv/namespaces',
        {'title': title},
        'title',
        title,
        'id',
        'Could not create the KV namespace',
      );

  /// A D1 database named [name]: made, or found when one of that name
  /// exists.
  Future<String> d1(CloudAccount account, String name) => _createOrFind(
        account,
        'd1/database',
        {'name': name},
        'name',
        name,
        'uuid',
        'Could not create the D1 database',
      );

  Future<String> _createOrFind(
    CloudAccount account,
    String path,
    Map<String, dynamic> body,
    String key,
    String value,
    String idField,
    String failure,
  ) async {
    final headers = _headers(account);
    // Build 2178: the create error is kept — the old code threw a
    // bare "Could not create …" and the real answer (a quota limit,
    // a scope refusal, an already-exists) never reached the UI, so a
    // deploy that Cloudflare had refused looked like a silent
    // nothing. The donor's createOrFind reports HTTP code + message.
    String? createError;
    try {
      final r = await cloudflareJson(
        _http,
        'POST',
        Uri.parse('${_api(account)}/$path'),
        headers: headers,
        body: jsonEncode(body),
      );
      final id = (r['result'] as Map<String, dynamic>?)?[idField] as String?;
      if (id != null && id.isNotEmpty) return id;
    } on CloudflareApiException catch (e) {
      // Made by an earlier, interrupted deploy: find it by name
      // rather than fail.
      createError = e.message;
    }
    // Build 2178: the list is paginated (donor BPB lists pages 1..20,
    // donor PanelRegistry.namespace the same) — a single first page
    // missed an existing namespace on any account past 100 of them,
    // and the deploy then died reporting the create error as if it
    // were the failure.
    for (final item in await _listResults(account, path)) {
      if (item[key] == value) {
        final id = item[idField] as String?;
        if (id != null && id.isNotEmpty) return id;
      }
    }
    throw StateError(
      createError == null
          ? '$failure for "$value".'
          : '$failure for "$value" ($createError).',
    );
  }

  static Map<String, dynamic> kvBinding(String name, String id) =>
      {'type': 'kv_namespace', 'name': name, 'namespace_id': id};

  static Map<String, dynamic> d1Binding(String name, String id) =>
      {'type': 'd1', 'name': name, 'id': id};

  static Map<String, dynamic> secretBinding(String name, String value) =>
      {'type': 'secret_text', 'name': name, 'text': value};

  static Map<String, dynamic> plainTextBinding(String name, String text) =>
      {'type': 'plain_text', 'name': name, 'text': text};

  /// A Durable Object namespace binding (donor `CfWorkers` callers
  /// build the same object inline: MLM `SESSIONS`/`SessionDO`,
  /// Gemini exit `EXIT`/`GeminiExit`).
  static Map<String, dynamic> doBinding(String name, String className) =>
      {'type': 'durable_object_namespace', 'name': name, 'class_name': className};

  /// The JSON-decoded `result` list of a Cloudflare list endpoint, or
  /// an empty list when the call fails (callers treat "not listed" as
  /// "not found" and create).
  ///
  /// Build 2178: paginated, pages 1..20 at 100 a page (donor
  /// `PanelRegistry.namespace` and the BPB KV list) — the old single
  /// first page missed anything past 100 namespaces/databases, so a
  /// namespace the account already had read as missing and the
  /// deploy died on its own create error. A short page is the last
  /// page, as in the donor.
  Future<List<Map<String, dynamic>>> _listResults(
    CloudAccount account,
    String path,
  ) async {
    final out = <Map<String, dynamic>>[];
    for (var page = 1; page <= 20; page++) {
      List<Map<String, dynamic>> items;
      try {
        final list = await cloudflareJson(
          _http,
          'GET',
          Uri.parse('${_api(account)}/$path?per_page=100&page=$page'),
          headers: _headers(account),
        );
        final arr = list['result'];
        if (arr is! List) return out;
        items = [
          for (final item in arr)
            if (item is Map<String, dynamic>) item
        ];
      } on CloudflareApiException {
        // Not listed: the caller creates.
        return out;
      }
      out.addAll(items);
      if (items.length < 100) break;
    }
    return out;
  }

  /// The id of the KV namespace titled [title], or null when the
  /// account has none (donor `PanelRegistry.namespace(create=false)`:
  /// list first, never create on a read).
  Future<String?> kvNamespaceIdByTitle(CloudAccount account, String title) async {
    for (final item in await _listResults(account, 'storage/kv/namespaces')) {
      if (item['title'] == title) {
        final id = item['id'] as String?;
        if (id != null && id.isNotEmpty) return id;
      }
    }
    return null;
  }

  /// The id of the first KV namespace whose title starts with
  /// [prefix], or null (donor EDG deploy: list for `edg_*` before
  /// creating a second namespace on a retry).
  Future<String?> kvNamespaceIdByTitlePrefix(
    CloudAccount account,
    String prefix,
  ) async {
    for (final item in await _listResults(account, 'storage/kv/namespaces')) {
      final title = item['title'] as String? ?? '';
      if (title.startsWith(prefix)) {
        final id = item['id'] as String?;
        if (id != null && id.isNotEmpty) return id;
      }
    }
    return null;
  }

  /// The uuid of the first D1 database whose name starts with
  /// [prefix], or null (donor pool deploy: list for `mlmvpn_pool_*`
  /// before creating a second database on a retry).
  Future<String?> d1IdByNamePrefix(CloudAccount account, String prefix) async {
    for (final item in await _listResults(account, 'd1/database')) {
      final name = item['name'] as String? ?? '';
      if (name.startsWith(prefix)) {
        final id = item['uuid'] as String?;
        if (id != null && id.isNotEmpty) return id;
      }
    }
    return null;
  }

  /// Every D1 database name on the account (the quota message's
  /// list, donor `MlmDeployer`/`NahanDeployer`: when the account is
  /// at its 10-database free cap, the user is told what is using
  /// it instead of a bare create error).
  Future<List<String>> d1Names(CloudAccount account) async {
    final out = <String>[];
    for (final item in await _listResults(account, 'd1/database')) {
      final name = item['name'] as String?;
      if (name?.isNotEmpty == true) out.add(name!);
    }
    return out;
  }

  /// Whether a Worker named [script] is on the account (donor
  /// `PanelRegistry.scriptExists`: GET its settings, 200 means yes).
  Future<bool> scriptExists(CloudAccount account, String script) async {
    try {
      final r = await _http.request(
        'GET',
        Uri.parse('${_api(account)}/workers/scripts/$script/settings'),
        headers: _headers(account),
        timeout: const Duration(seconds: 30),
      );
      return r.status == 200;
    } catch (_) {
      return false;
    }
  }

  /// Write one plain-text value into a KV namespace (donor BPB
  /// deploy: PUT `values/pwd` = `Admin123!` after the upload).
  Future<void> kvPut(
    CloudAccount account,
    String namespaceId,
    String key,
    String value,
  ) async {
    final headers = {..._headers(account), 'Content-Type': 'text/plain'};
    final r = await _http.request(
      'PUT',
      Uri.parse(
        '${_api(account)}/storage/kv/namespaces/$namespaceId/values/${Uri.encodeComponent(key)}',
      ),
      headers: headers,
      body: value,
      timeout: const Duration(seconds: 30),
    );
    if (r.status < 200 || r.status >= 300) {
      throw CloudflareApiException(
        'Could not write the KV value (HTTP ${r.status}): ${cfMessage(r.body)}',
        status: r.status,
        cfCode: cfErrorCode(r.body),
      );
    }
  }

  /// Upload [code] as the ES module [mainModule] of [script], with
  /// [bindings]. [migrations] is the Durable Object migration object
  /// (MLM `SESSIONS`, Gemini exit `EXIT`); [keepBindings] lists the
  /// binding types a re-upload must NOT delete (pool: `secret_text`,
  /// so dashboard-set `GH_TOKEN`/`GH_REPO` survive a redeploy).
  Future<void> upload(
    CloudAccount account,
    String script,
    String code,
    List<Map<String, dynamic>> bindings, {
    List<String> flags = const [],
    String compatibilityDate = '2024-09-23',
    String mainModule = 'worker.js',
    Map<String, dynamic>? migrations,
    List<String>? keepBindings,
  }) async {
    final meta = {
      'main_module': mainModule,
      'compatibility_date': compatibilityDate,
      if (flags.isNotEmpty) 'compatibility_flags': flags,
      'bindings': bindings,
      if (migrations != null) 'migrations': migrations,
      if (keepBindings != null) 'keep_bindings': keepBindings,
    };
    final r = await _http.uploadMultipart(
      Uri.parse('${_api(account)}/workers/scripts/$script'),
      headers: _headers(account),
      metadataJson: jsonEncode(meta),
      files: [
        (filename: mainModule, contentType: 'application/javascript+module', content: code),
      ],
    );
    if (r.status < 200 || r.status >= 300) {
      throw CloudflareApiException(
        'Uploading the Worker failed (HTTP ${r.status}): ${cfMessage(r.body)}',
        status: r.status,
        cfCode: cfErrorCode(r.body),
      );
    }
  }

  /// Upload several ES modules as one Worker: each part is named by
  /// its module path, as `wrangler` does, and [mainModule] is the one
  /// the Worker starts from. The central Worker
  /// (assets/cloudflare/edge_gateway/) is seven modules.
  Future<void> uploadModules(
    CloudAccount account,
    String script,
    String mainModule,
    List<(String, String)> files,
    List<Map<String, dynamic>> bindings, {
    String compatibilityDate = '2024-09-23',
    List<String> flags = const [],
  }) async {
    final meta = {
      'main_module': mainModule,
      'compatibility_date': compatibilityDate,
      if (flags.isNotEmpty) 'compatibility_flags': flags,
      'bindings': bindings,
    };
    final r = await _http.uploadMultipart(
      Uri.parse('${_api(account)}/workers/scripts/$script'),
      headers: _headers(account),
      metadataJson: jsonEncode(meta),
      files: [
        for (final (name, content) in files)
          (filename: name, contentType: 'application/javascript+module', content: content),
      ],
    );
    if (r.status < 200 || r.status >= 300) {
      throw CloudflareApiException(
        'Uploading the Worker failed (HTTP ${r.status}): ${cfMessage(r.body)}',
        status: r.status,
        cfCode: cfErrorCode(r.body),
      );
    }
  }

  /// Turn on `<script>.<sub>.workers.dev`.
  Future<void> enableWorkersDev(CloudAccount account, String script) async {
    final r = await _http.request(
      'POST',
      Uri.parse('${_api(account)}/workers/scripts/$script/subdomain'),
      headers: _headers(account),
      body: '{"enabled":true}',
      timeout: const Duration(seconds: 30),
    );
    if (r.status < 200 || r.status >= 300) {
      throw CloudflareApiException(
        'Could not enable the Worker address (HTTP ${r.status})',
        status: r.status,
        cfCode: cfErrorCode(r.body),
      );
    }
  }

  /// Delete the script (404 counts as gone) and, best effort, its KV
  /// namespace / D1 database.
  Future<void> remove(
    CloudAccount account,
    String script, {
    String? kvId,
    String? d1Id,
  }) async {
    final headers = _headers(account);
    final r = await _http.request(
      'DELETE',
      Uri.parse('${_api(account)}/workers/scripts/$script?force=true'),
      headers: headers,
      timeout: const Duration(seconds: 30),
    );
    if ((r.status < 200 || r.status >= 300) && r.status != 404) {
      throw CloudflareApiException(
        'HTTP ${r.status}: ${cfMessage(r.body)}',
        status: r.status,
        cfCode: cfErrorCode(r.body),
      );
    }
    if (kvId != null && kvId.isNotEmpty) {
      try {
        await _http.request(
          'DELETE',
          Uri.parse('${_api(account)}/storage/kv/namespaces/$kvId'),
          headers: headers,
        );
      } catch (_) {}
    }
    if (d1Id != null && d1Id.isNotEmpty) {
      try {
        await _http.request(
          'DELETE',
          Uri.parse('${_api(account)}/d1/database/$d1Id'),
          headers: headers,
        );
      } catch (_) {}
    }
  }
}
