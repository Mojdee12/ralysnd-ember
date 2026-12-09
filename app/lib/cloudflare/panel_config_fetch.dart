/// Build 2177 (worker W-A): per-panel config fetch — Dart ports of
/// the donor's panel `configs()` functions and `GatewayLinks`.
///
/// Donor sources (verified firsthand):
/// - `scanner/engines/netra/NetraPanel.kt:140-164` — `configs()`
/// - `scanner/engines/gozargah/GozargahPanel.kt:103-112,173-217` — login + `configs()`
/// - `scanner/engines/nova/NovaPanel.kt:137-146,189-250` — login, `subToken`, `configs()`
/// - `scanner/engines/spider/SpiderPanel.kt:294-331,397-403` — `users()` + `link()`
/// - `scanner/ui/spider/SpiderConfigs.kt:58-68` — `links()` (filter + link)
/// - `scanner/engines/gateway/GatewayLinks.kt:55-101` — `vlessLink()` + `buildConfigs()`
/// - `scanner/engines/gateway/GatewayEngine.kt:421-446` — `configs()` (pull + local build)
/// - `scanner/utils/AntiDpi.kt:35-50,73-110` — `applySniCamouflage()`
/// - `scanner/ui/cloud/PanelRows.kt` — `PanelConfigs.file` + the "Get configs" row
/// - `scanner/ui/cloud/GatewayRows.kt:226-252` — `GatewayConfigs.fetch` / `file`
///
/// What is ported here: the four per-panel fetches (NTR/GZG/NVA/SPD),
/// the SNI camouflage (plain URI surgery), the Spider link builder,
/// and the gateway link builders as pure functions. What is NOT
/// ported: the gateway fetch itself — see [PanelConfigFetcher.fetchGatewayConfigs]
/// (BLOCKED: Ember holds no shared GW record to pull).
///
/// Filing is the caller's job, via `filePanelGroup` /
/// `fileGatewayGroup` in `cloud_groups.dart`. No combine offer is
/// made here (the coordinator wires the offer after W-C lands).
///
/// Secrets rule: nothing in this file logs a token, password, UUID
/// or a full URI carrying credentials — errors name the panel and
/// the HTTP status only.
library;

import 'dart:convert';
import 'dart:io';
import 'dart:math' show Random;
import 'dart:typed_data';

import 'package:pointycastle/digests/md5.dart';

import 'cloud_account.dart';
import 'cloud_groups.dart';
import '../arena/panel_error.dart';

/// One panel HTTP answer. [setCookies] holds every `Set-Cookie`
/// header's `name=value` part (donor Nova joins all of them; donor
/// Gozargah takes the first).
class PanelFetchResponse {
  const PanelFetchResponse({
    required this.status,
    required this.body,
    this.setCookies = const [],
  });

  final int status;
  final String body;
  final List<String> setCookies;
}

/// A panel HTTP call: method + URL, headers, optional body. The
/// caller sets `Content-Type` itself (JSON for Gozargah, form for
/// Nova) — the transport never guesses.
typedef PanelFetchHttp =
    Future<PanelFetchResponse> Function(
      String method,
      Uri url, {
      Map<String, String>? headers,
      String? body,
    });

/// The real transport: dart:io HttpClient, one client per call
/// (donor: per-call OkHttp clients on the panel path; connect 15 s,
/// read 30 s — the donor `UpdateNet.client(context, 15, 30)`).
Future<PanelFetchResponse> defaultPanelFetchHttp(
  String method,
  Uri url, {
  Map<String, String>? headers,
  String? body,
}) async {
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
  try {
    final req = await client.openUrl(method, url).timeout(const Duration(seconds: 15));
    headers?.forEach(req.headers.set);
    if (body != null) req.write(body);
    final resp = await req.close().timeout(const Duration(seconds: 30));
    final text = await resp.transform(utf8.decoder).join().timeout(const Duration(seconds: 30));
    final cookies = <String>[];
    final raw = resp.headers[HttpHeaders.setCookieHeader];
    if (raw != null) {
      for (final c in raw) {
        final pair = c.split(';').first.trim();
        if (pair.isNotEmpty) cookies.add(pair);
      }
    }
    return PanelFetchResponse(status: resp.statusCode, body: text, setCookies: cookies);
  } finally {
    client.close(force: true);
  }
}

/// Donor `Gateway.TLS_PORTS` (GatewayModel.kt) — the only ports
/// gateway links are built on; 443 is the one that is always right.
const List<int> gatewayTlsPorts = <int>[443, 8443, 2053, 2083, 2087, 2096];

/// Donor `Gateway.EARLY_DATA` — WebSocket early data (0-RTT), the
/// `?ed=` on the link's path.
const int gatewayEarlyData = 2560;

/// One dial address for [buildGatewayConfigs]: the address and its
/// kind (`domain` | `ipv4` | `ipv6` | `clean`).
class GatewayAddress {
  const GatewayAddress(this.address, this.kind);

  final String address;
  final String kind;
}

/// JavaScript's `encodeURIComponent`: everything but A-Z a-z 0-9
/// `- _ . ! ~ * ' ( )` is %XX (UTF-8, upper-case hex).
/// Donor `GatewayLinks.encodeURIComponent`.
String gatewayEncodeURIComponent(String s) {
  final out = StringBuffer();
  for (final b in utf8.encode(s)) {
    final c = b & 0xff;
    final ch = String.fromCharCode(c);
    if (c < 0x80 &&
        ((c >= 0x30 && c <= 0x39) ||
            (c >= 0x41 && c <= 0x5a) ||
            (c >= 0x61 && c <= 0x7a) ||
            '-_.!~*\'()'.contains(ch))) {
      out.write(ch);
    } else {
      out.write('%${c.toRadixString(16).toUpperCase().padLeft(2, '0')}');
    }
  }
  return out.toString();
}

/// The WHATWG `application/x-www-form-urlencoded` encoder
/// `URLSearchParams.toString()` uses. Donor `GatewayLinks.formEncode`.
String _gatewayFormEncode(String s) {
  final out = StringBuffer();
  for (final b in utf8.encode(s)) {
    final c = b & 0xff;
    final ch = String.fromCharCode(c);
    if (c < 0x80 &&
        ((c >= 0x30 && c <= 0x39) ||
            (c >= 0x41 && c <= 0x5a) ||
            (c >= 0x61 && c <= 0x7a) ||
            '*-._'.contains(ch))) {
      out.write(ch);
    } else if (c == 0x20) {
      out.write('+');
    } else {
      out.write('%${c.toRadixString(16).toUpperCase().padLeft(2, '0')}');
    }
  }
  return out.toString();
}

final _gatewayUuidRe = RegExp(
  r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  caseSensitive: false,
);
final _gatewayHostRe = RegExp(
  r'^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$',
);
final _gatewayWsPathRe = RegExp(r'^/[A-Za-z0-9._~/\-]*$');

/// One vless:// link, the shape every CF-fronted VLESS-over-WebSocket
/// link has. Donor `GatewayLinks.vlessLink`: [host] is the Worker's
/// workers.dev name (SNI and Host header); [address] is where to dial
/// (the host itself unless a clean IP or an edge is chosen).
/// Query order is the donor's verbatim: encryption, security, type,
/// host, sni, fp, alpn (`http/1.1` — WebSocket speaks only HTTP/1.1),
/// path (`$wsPath?ed=$early` when early data is on).
String gatewayVlessLink({
  required String uuid,
  required String host,
  required String wsPath,
  String name = 'gateway',
  int port = 443,
  String? address,
  int early = gatewayEarlyData,
  String fp = 'chrome',
}) {
  if (!_gatewayUuidRe.hasMatch(uuid)) {
    throw StateError('The gateway id is not valid.');
  }
  if (!_gatewayHostRe.hasMatch(host)) {
    throw StateError('The Worker address is not valid.');
  }
  if (!_gatewayWsPathRe.hasMatch(wsPath)) {
    throw StateError('The tunnel path is not valid.');
  }
  if (port < 1 || port > 65535) {
    throw StateError('The port is not valid.');
  }
  final dial = (address?.isNotEmpty ?? false) ? address! : host;
  final target = dial.contains(':') && !dial.startsWith('[') ? '[$dial]' : dial;
  final pathValue = early > 0 ? '$wsPath?ed=$early' : wsPath;
  final q = <(String, String)>[
    ('encryption', 'none'),
    ('security', 'tls'),
    ('type', 'ws'),
    ('host', host),
    ('sni', host),
    ('fp', fp),
    ('alpn', 'http/1.1'),
    ('path', pathValue),
  ].map((e) => '${_gatewayFormEncode(e.$1)}=${_gatewayFormEncode(e.$2)}').join('&');
  return 'vless://$uuid@$target:$port?$q#${gatewayEncodeURIComponent(name)}';
}

const Map<String, String> _gatewayKindNames = <String, String>{
  'domain': 'Domain',
  'ipv4': 'IPv4',
  'ipv6': 'IPv6',
  'clean': 'Clean',
};

/// The links for one install, the way BPB's own subscription lists
/// them: the Worker's name, then the addresses that name resolves
/// to, then the clean IPs/domains — every address on every chosen
/// port. Donor `GatewayLinks.buildConfigs`.
List<String> buildGatewayConfigs({
  required String host,
  required String uuid,
  required String wsPath,
  List<int> ports = const <int>[443],
  List<GatewayAddress>? addresses,
  String label = 'BPB',
}) {
  if (host.isEmpty || uuid.isEmpty || wsPath.isEmpty) {
    throw StateError('The gateway is not installed on this account.');
  }
  final list = ports.toSet().where(gatewayTlsPorts.contains).toList();
  final usePorts = list.isEmpty ? <int>[443] : list;
  final short = host.split('.').first;
  final addrs = (addresses?.isNotEmpty ?? false)
      ? addresses!
      : <GatewayAddress>[GatewayAddress(host, 'domain')];
  final out = <String>[];
  final seen = <String>{};
  for (final a in addrs) {
    final same = a.address.toLowerCase() == host.toLowerCase();
    for (final port in usePorts) {
      if (!seen.add('${a.address}|$port')) continue;
      final kind = _gatewayKindNames[a.kind] ?? 'Domain';
      final tail =
          (same ? '' : '-${a.address}') +
          (usePorts.length > 1 ? '-$port' : '');
      out.add(
        gatewayVlessLink(
          uuid: uuid,
          host: host,
          wsPath: wsPath,
          name: '$label-$short-${same ? 'Domain' : kind}$tail',
          port: port,
          address: same ? null : a.address,
        ),
      );
    }
  }
  return out;
}

/// MD5, lowercase hex. Nova's token is two MD5s (see [novaSubToken]).
String _md5Hex(String s) {
  final digest = MD5Digest();
  final out = digest.process(Uint8List.fromList(utf8.encode(s)));
  return out.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
}

/// Nova's subscription token for a host and UUID: md5 of characters
/// 7..27 of md5(host + uuid) (the panel's own `He`).
/// Donor `NovaPanel.subToken` (NovaPanel.kt:202-204).
String novaSubToken(String host, String uuid) {
  final inner = _md5Hex(host + uuid);
  return _md5Hex(inner.substring(7, 27));
}

/// Donor `AntiDpi.generateMixedCaseSNI`: each letter of [domain]
/// randomly upper- or lower-cased. [random] is injectable so tests
/// can pin the output.
String _mixedCaseSni(String domain, Random random) {
  final out = StringBuffer();
  for (var i = 0; i < domain.length; i++) {
    final c = domain[i];
    final isLetter = RegExp(r'[A-Za-z]').hasMatch(c);
    if (isLetter) {
      out.write(random.nextBool() ? c.toUpperCase() : c.toLowerCase());
    } else {
      out.write(c);
    }
  }
  return out.toString();
}

/// Donor `AntiDpi.applySniCamouflage` (AntiDpi.kt:73-110): plain URI
/// surgery — the `sni` and `host` query values of a vless:// or
/// trojan:// link get mixed-case values (SNI case is insignificant
/// to TLS but breaks naive DPI matching). Links without a query, or
/// of another scheme, pass through unchanged; the fragment is kept.
/// The donor applies it to Netra links only; the randomness is the
/// donor's (one fresh coin flip per letter per fetch).
String applySniCamouflage(String uri, [Random? random]) {
  if (uri.isEmpty) return '';
  if (!uri.startsWith('vless://') && !uri.startsWith('trojan://')) {
    return uri;
  }
  final hashIdx = uri.indexOf('#');
  final fragment = hashIdx == -1 ? '' : uri.substring(hashIdx);
  final withoutHash = hashIdx == -1 ? uri : uri.substring(0, hashIdx);
  final queryIdx = withoutHash.indexOf('?');
  if (queryIdx == -1) return uri;
  final base = withoutHash.substring(0, queryIdx);
  final query = withoutHash.substring(queryIdx + 1);
  final rnd = random ?? Random();
  final params = query.split('&').map((param) {
    final eq = param.indexOf('=');
    if (eq == -1) return param;
    final key = param.substring(0, eq);
    final value = param.substring(eq + 1);
    if (key == 'sni' || key == 'host') {
      return '$key=${_mixedCaseSni(value, rnd)}';
    }
    return param;
  }).join('&');
  return '$base?$params$fragment';
}

/// A subscription body that may be base64 or raw: decode when it
/// decodes, else keep it as-is. Donor Netra/Gozargah:
/// `runCatching { Base64.decode(body) }.getOrDefault(body)`.
String decodeSubscriptionBody(String body) {
  final trimmed = body.trim();
  try {
    return utf8.decode(base64.decode(base64.normalize(trimmed)));
  } catch (_) {
    return trimmed;
  }
}

/// One line per link, trimmed, keeping vless:// + trojan:// only.
/// Donor: `text.split("\n").map { it.trim() }.filter {
/// it.startsWith("vless://") || it.startsWith("trojan://") }`.
List<String> subscriptionLinks(String text) => text
    .split('\n')
    .map((l) => l.trim())
    .where((l) => l.startsWith('vless://') || l.startsWith('trojan://'))
    .toList();

/// Nova's link filter: vless/trojan, excluding the panel's own
/// loopback placeholder. Donor `NovaPanel.links`.
List<String> novaSubscriptionLinks(String text) => text
    .split('\n')
    .map((l) => l.trim())
    .where(
      (l) =>
          (l.startsWith('vless://') || l.startsWith('trojan://')) &&
          !l.contains('@127.0.0.1:'),
    )
    .toList();

/// The user's VLESS link, the shape the Spider Worker serves: TLS
/// WebSocket at /ws/{uuid}. Donor `SpiderPanel.link`
/// (SpiderPanel.kt:397-403): the path is URL-encoded (`%2Fws%2F…`)
/// and the name is `Spider-<remark>` with spaces as `%20`.
String spiderLink(String host, String uuid, String remark) {
  final path = Uri.encodeQueryComponent('/ws/$uuid');
  final name = Uri.encodeQueryComponent(
    'Spider-$remark',
  ).replaceAll('+', '%20');
  return 'vless://$uuid@$host:443?encryption=none&security=tls&sni=$host'
      '&fp=chrome&type=ws&host=$host&path=$path#$name';
}

/// The four panels Ember can fetch configs from, by code.
/// ZEU has no Ember deployer (see [PanelConfigFetcher.fetchPanelConfigs]).
const Map<String, String> fetchablePanelLabels = <String, String>{
  'NTR': 'Netra',
  'GZG': 'Gozargah',
  'NVA': 'Nova',
  'SPD': 'Spider',
};

/// The donor's per-panel `configs()` functions, against Ember's
/// stored install records (account fields + registry secrets, the
/// same records the deployers write).
class PanelConfigFetcher {
  PanelConfigFetcher({
    PanelFetchHttp? http,
    this.retryDelay = const Duration(seconds: 3),
    DateTime Function()? now,
  }) : _http = http ?? defaultPanelFetchHttp,
       _now = now ?? DateTime.now;

  final PanelFetchHttp _http;

  /// Delay between retries (donor: 3 s; zero in tests).
  final Duration retryDelay;

  final DateTime Function() _now;

  /// Donor retry shape (Netra/Gozargah/Nova `configs()`): 4 attempts,
  /// 3 s between them, the last error thrown.
  static const int maxAttempts = 4;

  /// Donor `GozargahPanel.ARENA_USER`: the arena user, so the
  /// operator's own users are never touched.
  static const String arenaUser = 'mlmvpn-arena';

  /// Fetch [code]'s configs as (name, uri) pairs, the shape
  /// `filePanelGroup` files. Names come from
  /// [groupNodeNameOf] (donor `PanelConfigs.nameOf`).
  ///
  /// - NTR/GZG/NVA throw when the subscription comes back empty
  ///   (donor `configs()` throws); SPD returns the possibly-empty
  ///   list (donor `SpiderConfigs.links` has no empty error — the
  ///   row toasts instead).
  /// - ZEU throws: no Ember deployer exists, so there is no install
  ///   record to fetch from; nothing is invented.
  Future<List<(String, String)>> fetchPanelConfigs(
    CloudAccount account,
    String code,
  ) async {
    switch (code.toUpperCase()) {
      case 'NTR':
        return _withRetries(() => _netra(account));
      case 'GZG':
        return _withRetries(() => _gozargah(account));
      case 'NVA':
        return _withRetries(() => _nova(account));
      case 'SPD':
        return _spider(account);
      case 'ZEU':
        throw StateError(
          'Zeus has no deployer in Ember, so there is no install to fetch configs from.',
        );
      default:
        throw StateError('No config fetch for panel $code.');
    }
  }

  /// The gateway fetch — BLOCKED, by design, not by omission.
  ///
  /// The donor's `GatewayEngine.configs()` (GatewayEngine.kt:421-446)
  /// does no HTTP to the Worker: it `pull()`s the account's shared
  /// record from the panel registry (key `GW`, 60 s TTL) and builds
  /// links locally from that record's `uuid`/`wsPath`/`panels`
  /// (per-panel UUIDs) + DoH-resolved addresses + configured clean
  /// IPs × TLS ports.
  ///
  /// Ember cannot do that pull: `EdgeGatewayDeployer` has no
  /// `registryCode`, so no `GW` record is ever published to the
  /// shared registry; the account stores no `wsPath` and no
  /// connected-panel UUIDs (the deployer binds only the `UUID`
  /// secret), and there is no gateway settings record (clean IPs /
  /// ports / IPv6 / methods) anywhere in Ember. The pure link
  /// builders ([gatewayVlessLink], [buildGatewayConfigs]) are ported
  /// and tested above, so this fetch can land as soon as a GW record
  /// exists — but until then no wsPath may be invented, and no
  /// gateway "Get configs" row is offered.
  Future<List<String>> fetchGatewayConfigs(
    CloudAccount account,
    String code,
  ) async {
    throw StateError(
      'Gateway fetch is blocked: Ember holds no shared gateway record '
      '(no registry key GW, no wsPath, no connected-panel ids), so the '
      'donor pull that builds $code links has nothing to read.',
    );
  }

  Future<T> _withRetries<T>(Future<T> Function() attempt) async {
    Object? lastError;
    for (var i = 0; i < maxAttempts; i++) {
      try {
        return await attempt();
      } catch (e) {
        lastError = e;
        if (i < maxAttempts - 1 && retryDelay > Duration.zero) {
          await Future.delayed(retryDelay);
        }
      }
    }
    // ignore: only_throw_errors
    throw lastError ?? StateError('No configs came back.');
  }

  Map<String, dynamic>? _jsonObject(String body) {
    try {
      final parsed = jsonDecode(body);
      if (parsed is Map<String, dynamic>) return parsed;
    } catch (_) {}
    return null;
  }

  Never _throwHttp(int status, String body) {
    final o = _jsonObject(body);
    final err = o?['error'];
    if (err is String && err.isNotEmpty) throw StateError(err);
    // Build 2179 review L-4: the body is the diagnosis (a 500
    // from a broken worker names its fault there) — carry it
    // sanitised on the error, so the race can show it instead
    // of a bare status. The Cloud tab shows the same words.
    final detail = sanitizePanelErrorBody(body);
    throw StateError(
      detail.isEmpty ? 'HTTP $status' : 'HTTP $status: $detail',
    );
  }

  String _trimUrl(String url) =>
      url.endsWith('/') ? url.substring(0, url.length - 1) : url;

  List<(String, String)> _named(List<String> uris) => uris
      .map((u) => (groupNodeNameOf(u), u))
      .toList();

  /// Donor `NetraPanel.configs`: GET `{url}/{subPath}/sub/raw?app=xray`,
  /// no auth, base64-decode if possible else raw, keep vless + trojan,
  /// `AntiDpi.applySniCamouflage` per link. Empty → error. 4×3 s.
  Future<List<(String, String)>> _netra(CloudAccount account) async {
    final url = account.netraWorkerUrl;
    final subPath = account.netraSubPath;
    if (url == null || url.isEmpty || subPath == null || subPath.isEmpty) {
      throw StateError('The Netra panel is not installed on this account.');
    }
    final r = await _http(
      'GET',
      Uri.parse('${_trimUrl(url)}/$subPath/sub/raw?app=xray'),
    );
    if (r.status < 200 || r.status >= 300) _throwHttp(r.status, r.body);
    final links = subscriptionLinks(decodeSubscriptionBody(r.body));
    if (links.isEmpty) {
      throw StateError("Netra's subscription was empty.");
    }
    return _named(links.map((u) => applySniCamouflage(u)).toList());
  }

  /// Donor `GozargahPanel.login`: POST `{url}/{panel}/api/login`
  /// `{"password"}` → the first `Set-Cookie` name=value, or an error.
  Future<String> _gozargahLogin(
    String url,
    String panelPath,
    String password,
  ) async {
    final r = await _http(
      'POST',
      Uri.parse('${_trimUrl(url)}/$panelPath/api/login'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'password': password}),
    );
    if (r.status < 200 || r.status >= 300) {
      _throwHttp(r.status, r.body);
    }
    final cookie = r.setCookies.isNotEmpty ? r.setCookies.first : '';
    if (cookie.isEmpty) {
      throw StateError('Gozargah returned no session cookie.');
    }
    return cookie;
  }

  /// Donor `GozargahPanel.call`: an authed panel-API call; non-2xx
  /// throws the panel's own `error` field, else `HTTP <status>`.
  Future<Map<String, dynamic>> _gozargahCall(
    String url,
    String cookie,
    String method, {
    Map<String, dynamic>? body,
  }) async {
    final r = await _http(
      method,
      Uri.parse(url),
      headers: {
        'Content-Type': 'application/json',
        'Cookie': cookie,
      },
      body: body == null ? null : jsonEncode(body),
    );
    if (r.status < 200 || r.status >= 300) _throwHttp(r.status, r.body);
    return _jsonObject(r.body) ?? <String, dynamic>{};
  }

  /// Donor `GozargahPanel.configs` / `configsOnce`: log in, find (or
  /// create) the arena user `mlmvpn-arena`, read its `subToken`,
  /// GET `{url}/{subPath}/{token}?app=v2ray`, base64-decode if
  /// possible else raw, keep vless + trojan. Empty → error. 4×3 s.
  Future<List<(String, String)>> _gozargah(CloudAccount account) async {
    final url = account.gozargahWorkerUrl;
    final panelPath = account.gozargahPanelPath;
    final subPath = account.gozargahSubPath;
    final password = account.gozargahAdminPassword;
    if (url == null ||
        url.isEmpty ||
        panelPath == null ||
        panelPath.isEmpty ||
        subPath == null ||
        subPath.isEmpty ||
        password == null ||
        password.isEmpty) {
      throw StateError(
        'The Gozargah panel is not installed on this account.',
      );
    }
    final base = _trimUrl(url);
    final cookie = await _gozargahLogin(base, panelPath, password);
    final usersUrl = '$base/$panelPath/api/users';
    Future<Map<String, dynamic>?> findArena() async {
      final o = await _gozargahCall(usersUrl, cookie, 'GET');
      final arr = o['users'];
      if (arr is List) {
        for (final u in arr) {
          if (u is Map<String, dynamic> && u['name'] == arenaUser) return u;
        }
      }
      return null;
    }

    var user = await findArena();
    if (user == null) {
      await _gozargahCall(usersUrl, cookie, 'POST', body: {'name': arenaUser});
      user = await findArena();
    }
    if (user == null) {
      throw StateError('The arena user could not be made in Gozargah.');
    }
    final token = (user['subToken'] as String?) ?? '';
    if (token.isEmpty) throw StateError('Gozargah gave no subscription token.');
    final r = await _http(
      'GET',
      Uri.parse('$base/$subPath/$token?app=v2ray'),
    );
    if (r.status < 200 || r.status >= 300) _throwHttp(r.status, r.body);
    final links = subscriptionLinks(decodeSubscriptionBody(r.body));
    if (links.isEmpty) {
      throw StateError("Gozargah's subscription was empty.");
    }
    return _named(links);
  }

  /// Donor `NovaPanel.login`: POST `/login`, form `password=…`;
  /// the session cookies as one `Cookie` header value. Non-2xx or a
  /// body without `"success": true`, or no cookies, is an error.
  Future<String> _novaLogin(String url, String password) async {
    final r = await _http(
      'POST',
      Uri.parse('${_trimUrl(url)}/login'),
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: 'password=${Uri.encodeQueryComponent(password)}',
    );
    final ok = _jsonObject(r.body)?['success'] == true;
    final cookies = r.setCookies.where((c) => c.contains('=')).toList();
    if (!ok || cookies.isEmpty) {
      throw StateError('Could not sign in to Nova (HTTP ${r.status}).');
    }
    return cookies.join('; ');
  }

  /// Donor `NovaPanel.configs` / `configsOnce`: log in, GET
  /// `/admin/config.json` (HOST, UUID), compute the token exactly as
  /// the panel does, GET `/sub?token=<token>&b64` (raw when the body
  /// already contains `://`, else base64-decoded); the config's own
  /// `LINK` field is the fallback. Empty → error. 4×3 s.
  ///
  /// A failed `/sub` read falls through to the `LINK` fallback
  /// (donor: `runCatching { … }.getOrNull().orEmpty()`), it does not
  /// throw — only a failed login or config read does.
  Future<List<(String, String)>> _nova(CloudAccount account) async {
    final url = account.novaWorkerUrl;
    final password = account.novaAdminPassword;
    if (url == null || url.isEmpty || password == null || password.isEmpty) {
      throw StateError('The Nova panel is not installed on this account.');
    }
    final base = _trimUrl(url);
    final cookie = await _novaLogin(base, password);
    final cfgResp = await _http(
      'GET',
      Uri.parse('$base/admin/config.json'),
      headers: {'Cookie': cookie},
    );
    if (cfgResp.status < 200 || cfgResp.status >= 300) {
      _throwHttp(cfgResp.status, cfgResp.body);
    }
    final cfg = _jsonObject(cfgResp.body) ?? <String, dynamic>{};
    final host = (cfg['HOST'] as String?)?.isNotEmpty ?? false
        ? cfg['HOST'] as String
        : Uri.parse(base).host;
    final uuid = (cfg['UUID'] as String?) ?? '';
    if (uuid.isNotEmpty) {
      List<String> sub = const [];
      try {
        final r = await _http(
          'GET',
          Uri.parse('$base/sub?token=${novaSubToken(host, uuid)}&b64'),
        );
        if (r.status >= 200 && r.status < 300) {
          final body = r.body.trim();
          final text = body.contains('://')
              ? body
              : decodeSubscriptionBody(body);
          sub = novaSubscriptionLinks(text);
        }
      } catch (_) {
        sub = const [];
      }
      if (sub.isNotEmpty) return _named(sub);
    }
    final fallback = novaSubscriptionLinks((cfg['LINK'] as String?) ?? '');
    if (fallback.isEmpty) {
      throw StateError("Nova's subscription was empty.");
    }
    return _named(fallback);
  }

  /// Donor `SpiderConfigs.links` + `SpiderPanel.users` / `link`:
  /// GET `/api/users` with `Authorization: Bearer <token>`, keep
  /// users that are neither expired nor over quota, build each
  /// user's link locally. No retry (donor: a single attempt).
  /// Returns the possibly-empty list — the row toasts on empty.
  Future<List<(String, String)>> _spider(CloudAccount account) async {
    final url = account.spiderWorkerUrl;
    final token = account.spiderPanelToken;
    if (url == null || url.isEmpty || token == null || token.isEmpty) {
      throw StateError('The Spider panel is not installed on this account.');
    }
    final host = _trimUrl(url).replaceFirst('https://', '').replaceFirst('http://', '');
    final r = await _http(
      'GET',
      Uri.parse('${_trimUrl(url)}/api/users'),
      headers: {'Authorization': 'Bearer $token'},
    );
    if (r.status < 200 || r.status >= 300) _throwHttp(r.status, r.body);
    final o = _jsonObject(r.body) ?? <String, dynamic>{};
    final arr = o['users'];
    if (arr is! List) return const [];
    final nowSec = _now().millisecondsSinceEpoch ~/ 1000;
    final out = <(String, String)>[];
    for (final entry in arr) {
      if (entry is! Map<String, dynamic>) continue;
      final uuid = (entry['uuid'] as String?) ?? '';
      final remark = (entry['remark'] as String?) ?? 'user';
      if (uuid.isEmpty) continue;
      // Donor `User.expired` / `User.overQuota` (SpiderPanel.kt).
      final expire = (entry['expire'] as num?)?.toInt() ?? 0;
      final limit = (entry['limit_bytes'] as num?)?.toInt() ?? 0;
      final used = (entry['used_bytes'] as num?)?.toInt() ?? 0;
      if (expire > 0 && nowSec >= expire) continue;
      if (limit > 0 && used >= limit) continue;
      final link = spiderLink(host, uuid, remark);
      out.add((remark, link));
    }
    return out;
  }
}
