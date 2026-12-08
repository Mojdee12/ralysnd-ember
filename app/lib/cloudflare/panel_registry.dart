/// Build 2175 (component 6): WorkerRoute + PanelRegistry +
/// PanelSync — Dart ports of the donor's `WorkerRoute.kt`,
/// `PanelRegistry.kt`, `PanelSync.kt` (scanner/engines/cloud/).
///
/// WorkerRoute (Dart half): resolve-all + probe ordering metadata.
/// The healthy-first IP pinning is Kotlin-only (dart:io has no SNI
/// override), so the Dart route hands the ordered candidate list to
/// the caller and the plain hostname route is what Dart itself uses.
///
/// PanelRegistry (donor shape, verbatim): ONE install per panel per
/// Cloudflare account, shared by the phone and the Windows app. The
/// registry lives ON THE ACCOUNT: a KV namespace titled
/// `mlmvpn-panels`, one key per panel CODE (`BPB`, `EDG`, `NHN`,
/// `MLM`, `SPD`, `NVA`, `NTR`, `GZG`), value = the install record:
///
///     { "v": 1, "code": "NTR", "script": "…",
///       "url": "https://….workers.dev", "kv": "<id>" | null,
///       "d1": "<id>" | null, "s": { …credentials… },
///       "by": "android" | "windows", "at": <ms> }
///
/// `s` per code: NTR {uuid,trPass,subPath} · GZG
/// {panelPath,subPath,password} · NVA {password} · SPD {token} ·
/// NHN {masterKey,apiRoute} · MLM {password} · BPB {uuid,trPass,subPath}
/// · EDG {uuid}.
///
/// It is never bound to any Worker, so no panel code can read it;
/// only the account's own API credential can. Every panel's deploy
/// reads it first (the account's install wins over making another)
/// and writes it after. `live()` additionally checks the Worker is
/// still on the account; failures read as "none", never as a reason
/// to stop the deploy.
///
/// PanelSync: one account's panel state written back into the
/// account record after a deploy.
library;

import 'dart:convert';
import 'dart:io';

import '../cloudflare/cloud_account.dart';
import '../cloudflare/cloud_auth.dart';
import '../cloudflare/cloudflare_http.dart';
import '../cloudflare/plugin_cloudflare_http.dart';
import 'cf_workers.dart';

/// One route candidate for a Workers host.
class WorkerRouteCandidate {
  const WorkerRouteCandidate({
    required this.ip,
    required this.ipv6,
    required this.healthy,
    required this.latencyMs,
  });

  final String ip;
  final bool ipv6;
  final bool healthy;
  final int latencyMs;
}

/// Resolve [host] to its addresses and probe each on 443; IPv6 first
/// (the donor's order), healthy first inside each family. Dart can
/// order and report these; actually connecting to a pinned IP with
/// the hostname's SNI is the Kotlin port's job.
Future<List<WorkerRouteCandidate>> resolveWorkerRoute(String host) async {
  final addrs = await InternetAddress.lookup(host);
  final out = <WorkerRouteCandidate>[];
  for (final addr in addrs) {
    final started = DateTime.now();
    var healthy = false;
    try {
      final socket = await Socket.connect(addr, 443, timeout: const Duration(seconds: 3));
      socket.destroy();
      healthy = true;
    } catch (_) {}
    out.add(WorkerRouteCandidate(
      ip: addr.address,
      ipv6: addr.type == InternetAddressType.IPv6,
      healthy: healthy,
      latencyMs: DateTime.now().difference(started).inMilliseconds,
    ));
  }
  out.sort((a, b) {
    if (a.healthy != b.healthy) return a.healthy ? -1 : 1;
    if (a.ipv6 != b.ipv6) return a.ipv6 ? -1 : 1;
    return a.latencyMs.compareTo(b.latencyMs);
  });
  return out;
}

/// One panel record in the shared KV namespace — the donor's
/// `PanelRegistry.Record`, same JSON the Windows app writes.
class PanelRecord {
  const PanelRecord({
    required this.code,
    required this.script,
    required this.url,
    this.kvId,
    this.d1Id,
    this.secrets = const {},
    this.by = 'ember',
    this.at = 0,
  });

  final String code;
  final String script;
  final String url;
  final String? kvId;
  final String? d1Id;

  /// The panel's credentials (`s` per code — see the file doc).
  final Map<String, String> secrets;
  final String by;
  final int at;

  Map<String, dynamic> toJson() => {
        'v': 1,
        'code': code,
        'script': script,
        'url': url,
        'kv': kvId,
        'd1': d1Id,
        's': secrets,
        'by': by,
        'at': at,
      };

  factory PanelRecord.fromJson(Map<String, dynamic> j) {
    final s = <String, String>{};
    final raw = j['s'];
    if (raw is Map) {
      for (final e in raw.entries) {
        if (e.value is String) s[e.key.toString()] = e.value as String;
      }
    }
    String? opt(String k) {
      final v = j[k];
      if (v is String && v.isNotEmpty && v != 'null') return v;
      return null;
    }

    return PanelRecord(
      code: j['code'] as String? ?? '',
      script: j['script'] as String? ?? '',
      url: j['url'] as String? ?? '',
      kvId: opt('kv'),
      d1Id: opt('d1'),
      secrets: s,
      by: j['by'] as String? ?? '',
      at: (j['at'] as num?)?.toInt() ?? 0,
    );
  }
}

/// The shared panel registry: one KV namespace, keyed by panel CODE,
/// so every deployer finds the panel a previous run already deployed
/// instead of making a second copy.
class PanelRegistry {
  // Build 2178: the registry reads/writes go through the routed
  // transport like every other deploy call (see CfWorkers) — the
  // direct-only default left the `live()` pre-check dying on
  // filtered lines before a deploy even started.
  PanelRegistry({CfWorkers? workers, CloudflareHttp? http})
      : _workers = workers ?? CfWorkers(http: http),
        _http = http ?? PluginCloudflareHttp();

  final CfWorkers _workers;
  final CloudflareHttp _http;
  final Map<String, String> _namespaceCache = {};

  static const String namespaceTitle = 'mlmvpn-panels';

  /// The registry namespace's id; made only when [create] and it is
  /// not there yet (donor `PanelRegistry.namespace`).
  Future<String?> namespaceId(CloudAccount account, {bool create = false}) async {
    final cached = _namespaceCache[account.accountId];
    if (cached != null) return cached;
    var found = await _workers.kvNamespaceIdByTitle(account, namespaceTitle);
    if (found == null && create) {
      found = await _workers.kv(account, namespaceTitle);
    }
    if (found != null) _namespaceCache[account.accountId] = found;
    return found;
  }

  Map<String, String> _headers(CloudAccount account) => headersForAccount(
        authScheme: account.authScheme,
        token: account.token,
        email: account.email,
      );

  String _api(CloudAccount account) =>
      'https://api.cloudflare.com/client/v4/accounts/${account.accountId}';

  /// The account's install of panel [code], or null when the registry
  /// has none (donor `PanelRegistry.get`).
  Future<PanelRecord?> get(CloudAccount account, String code) async {
    final ns = await namespaceId(account);
    if (ns == null) return null;
    final r = await _http.request(
      'GET',
      Uri.parse(
        '${_api(account)}/storage/kv/namespaces/$ns/values/${Uri.encodeComponent(code)}',
      ),
      headers: _headers(account),
      timeout: const Duration(seconds: 30),
    );
    if (r.status == 404) return null;
    if (r.status < 200 || r.status >= 300) {
      throw CloudflareApiException(
        'Registry read failed (HTTP ${r.status}): ${cfMessage(r.body)}',
        status: r.status,
        cfCode: cfErrorCode(r.body),
      );
    }
    try {
      final parsed = jsonDecode(r.body);
      if (parsed is Map<String, dynamic>) {
        final record = PanelRecord.fromJson(parsed);
        if (record.script.isEmpty) return null;
        return record;
      }
    } catch (_) {}
    return null;
  }

  /// Write the account's install of [code] (donor `PanelRegistry.put`).
  Future<void> put(
    CloudAccount account,
    PanelRecord record,
  ) async {
    final ns = await namespaceId(account, create: true);
    if (ns == null) throw StateError('Could not create the panel registry namespace.');
    final headers = {..._headers(account), 'Content-Type': 'text/plain'};
    final r = await _http.request(
      'PUT',
      Uri.parse(
        '${_api(account)}/storage/kv/namespaces/$ns/values/${Uri.encodeComponent(record.code)}',
      ),
      headers: headers,
      body: jsonEncode(record.toJson()),
      timeout: const Duration(seconds: 30),
    );
    if (r.status < 200 || r.status >= 300) {
      throw CloudflareApiException(
        'Registry write failed (HTTP ${r.status}): ${cfMessage(r.body)}',
        status: r.status,
        cfCode: cfErrorCode(r.body),
      );
    }
  }

  /// [put], never throwing: the install works whether or not the
  /// account could be told (donor `PanelRegistry.publish`).
  Future<void> publish(CloudAccount account, PanelRecord record) async {
    try {
      await put(account, record);
    } catch (_) {}
  }

  /// Forget [code] (its Worker was removed), only when the record
  /// still points at [script] (donor `PanelRegistry.removeIf`).
  Future<void> removeIf(CloudAccount account, String code, String script) async {
    try {
      final cur = await get(account, code);
      if (cur == null || cur.script != script) return;
      final ns = await namespaceId(account);
      if (ns == null) return;
      await _http.request(
        'DELETE',
        Uri.parse(
          '${_api(account)}/storage/kv/namespaces/$ns/values/${Uri.encodeComponent(code)}',
        ),
        headers: _headers(account),
        timeout: const Duration(seconds: 30),
      );
    } catch (_) {}
  }

  /// Whether a Worker named [script] is on the account (donor
  /// `PanelRegistry.scriptExists`).
  Future<bool> scriptExists(CloudAccount account, String script) =>
      _workers.scriptExists(account, script);

  /// The account's install of [code] when there is one and its Worker
  /// is still there — what every deploy asks first. Failures read as
  /// "none", never as a reason to stop (donor `PanelRegistry.live`).
  Future<PanelRecord?> live(CloudAccount account, String code) async {
    try {
      final record = await get(account, code);
      if (record == null) return null;
      if (!await scriptExists(account, record.script)) return null;
      return record;
    } catch (_) {
      return null;
    }
  }

  /// `https://abc-ntr.sub.workers.dev` → `abc-ntr` (donor
  /// `PanelRegistry.scriptOf`).
  static String? scriptOf(String? url) {
    if (url == null || url.isEmpty) return null;
    final host = url.substringAfter('://').substringBefore('.');
    return host.isEmpty ? null : host;
  }
}

extension _Substring on String {
  String substringAfter(String sep) {
    final i = indexOf(sep);
    return i < 0 ? this : substring(i + sep.length);
  }

  String substringBefore(String sep) {
    final i = indexOf(sep);
    return i < 0 ? this : substring(0, i);
  }
}

/// After a deploy, write the panel's URL back into the account record
/// (the THREE PLACES rule: the account JSON, the registry, and the
/// deployer's own prefs all name the same URL).
class PanelSync {
  PanelSync({required this.saveAccount});

  final Future<void> Function(CloudAccount account) saveAccount;

  Future<CloudAccount> syncOnce(CloudAccount account, String field, String url) async {
    final next = withField(account, field, url);
    await saveAccount(next);
    return next;
  }

  Future<CloudAccount> syncAll(
    CloudAccount account,
    Map<String, String> fields,
  ) async {
    var next = account;
    for (final e in fields.entries) {
      next = withField(next, e.key, e.value);
    }
    await saveAccount(next);
    return next;
  }

  /// The account's URL fields, by the deployers' field name.
  static CloudAccount withField(CloudAccount a, String field, String url) {
    switch (field) {
      case 'workerUrl':
        return a.copyWith(workerUrl: url);
      case 'edgWorkerUrl':
        return a.copyWith(edgWorkerUrl: url);
      case 'edgeGatewayWorkerUrl':
        return a.copyWith(edgeGatewayWorkerUrl: url);
      case 'nahanWorkerUrl':
        return a.copyWith(nahanWorkerUrl: url);
      case 'mlmWorkerUrl':
        return a.copyWith(mlmWorkerUrl: url);
      case 'dnsWorkerUrl':
        return a.copyWith(dnsWorkerUrl: url);
      case 'relayWorkerUrl':
        return a.copyWith(relayWorkerUrl: url);
      case 'poolWorkerUrl':
        return a.copyWith(poolWorkerUrl: url);
      case 'geminiExitWorkerUrl':
        return a.copyWith(geminiExitWorkerUrl: url);
      case 'gstRelayWorkerUrl':
        return a.copyWith(gstRelayWorkerUrl: url);
      case 'spiderWorkerUrl':
        return a.copyWith(spiderWorkerUrl: url);
      case 'novaWorkerUrl':
        return a.copyWith(novaWorkerUrl: url);
      case 'netraWorkerUrl':
        return a.copyWith(netraWorkerUrl: url);
      case 'gozargahWorkerUrl':
        return a.copyWith(gozargahWorkerUrl: url);
      case 'subgenWorkerUrl':
        return a.copyWith(subgenWorkerUrl: url);
      default:
        throw ArgumentError('unknown account URL field: $field');
    }
  }
}
