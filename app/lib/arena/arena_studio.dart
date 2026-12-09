/// Build 2178: MLM's configs for the race — a Dart port of the
/// donor's `engines/arena/ArenaStudio.kt`, over the account fields
/// Ember already keeps (`CloudAccount.mlmWorkerUrl`,
/// `studioApiRoute`, `studioKeyId`, `studioApiSecret`,
/// `mlmAdminPassword`, `mlmStatus`, `isStudioManaged`).
///
/// The donor's rule (`ArenaPanels.MLM.candidates`):
///   - not deployed → the gateway (not ported; the race marks MLM
///     OUT with the reason instead of inventing configs);
///   - Studio-managed → Config Studio: the arena user
///     (`mlmvpn-arena`) is found or made through the Studio API,
///     given the "new user" defaults (VLESS + Trojan over
///     WebSocket, direct) when it has no config, and its `/s/`
///     subscription is read;
///   - deployed, not Studio-managed → the old panel API: the
///     arena user is found or made, and its `/sub/<user>?txt=1`
///     list is read.
///
/// What the port needs, and where it comes from in the donor:
///   - Studio base `{mlmWorkerUrl}/{studioApiRoute}/v1`, Bearer
///     `cs_{studioKeyId}_{studioApiSecret}` (donor
///     `StudioHttpApi`); the calls used here are `GET /users`,
///     `POST /users`, `GET /users/{id}/configs`,
///     `POST /configs`, `GET /users/{id}/subscription`.
///   - The two `uri_template` strings are the donor's
///     `StudioTemplates.templateFor` output for the default
///     drafts (`ConfigBuilder.buildUri` over VLESS_WS /
///     TROJAN_WS: TLS, SNI sentinel as `host`, fingerprint
///     `chrome`, root path) — derived firsthand, see the build
///     log; the engine renders `{{host}}`, `{{port}}`,
///     `{{sni}}`, `{{path}}`, `{{cred}}`, `{{remark}}`.
///   - The policy body is the donor's `SubscriptionPolicy()`
///     defaults through `StudioMappers.policyBody`:
///     `expiry_mode: absolute`, `reset: none`,
///     `enforcement: soft`.
///   - The Trojan `auth_hash` is SHA-224 of the credential
///     (donor `StudioCredentials.authHash`); VLESS sends none.
///   - The legacy panel authenticates with a cookie
///     `panel_session=SHA-256(admin password)` (donor
///     `MlmApiManager.buildRequest`); the subscription read
///     itself carries no auth.
///
/// Nothing here deploys, installs, or changes the account: the
/// race only reads (and, exactly as the donor does, makes the
/// arena user + its two default configs when the user has none).
/// No telemetry, no logging of user data.
library;

import 'dart:convert';
import 'dart:math' show Random;
import 'dart:typed_data';

import 'package:pointycastle/digests/sha224.dart';
import 'package:pointycastle/digests/sha256.dart';

import '../cloudflare/cloud_account.dart';
import '../cloudflare/cloudflare_http.dart';
import '../cloudflare/plugin_cloudflare_http.dart';
import 'panel_error.dart';

/// The arena user, shared with the donor
/// (`ArenaPanels.ARENA_USER`).
const String arenaStudioUser = 'mlmvpn-arena';

/// The note the donor puts on the arena user it makes
/// (`ArenaStudio.links`).
const String arenaStudioUserNote = 'MLMVPN «میدان کانفیگ»';

/// `StudioTemplates.templateFor` for the default VLESS-over-WS
/// draft (donor `ConfigBuilder.buildUri`: `encryption=none`,
/// `type=ws`, `path`/`host` sentinels, `security=tls`,
/// `sni` sentinel, `fp=chrome`, remark sentinel).
const String arenaStudioVlessTemplate =
    'vless://{{cred}}@{{host}}:{{port}}?encryption=none'
    '&type=ws&path={{path}}&host={{sni}}&security=tls'
    '&sni={{sni}}&fp=chrome#{{remark}}';

/// `StudioTemplates.templateFor` for the default Trojan-over-WS
/// draft — the same shape without `encryption=none`.
const String arenaStudioTrojanTemplate =
    'trojan://{{cred}}@{{host}}:{{port}}?type=ws'
    '&path={{path}}&host={{sni}}&security=tls'
    '&sni={{sni}}&fp=chrome#{{remark}}';

/// What one MLM fetch returned, or why it gave nothing.
class MlmArenaResult {
  const MlmArenaResult({
    required this.links,
    this.reason,
    this.detail,
    this.workerBroken = false,
  });

  final List<String> links;

  /// Plain-words reason when [links] is empty.
  final String? reason;

  /// The panel's own error words when it answered with one (the
  /// response body, sanitised — see `sanitizePanelErrorBody`).
  final String? detail;

  /// Build 2179: the panel answered HTTP 500 — its deployed
  /// worker failed (no D1 binding on the worker the race hit),
  /// so the race offers a redeploy instead of leaving the lane
  /// OUT with no path forward.
  final bool workerBroken;

  bool get hasLinks => links.isNotEmpty;
}

/// A plain-words failure from either MLM route, already worded
/// for the race screen.
class MlmArenaException implements Exception {
  MlmArenaException(this.message, {this.detail, this.workerBroken = false});

  final String message;

  /// The panel's own error words, when it sent any.
  final String? detail;

  /// True when the panel answered HTTP 500 (broken worker).
  final bool workerBroken;

  @override
  String toString() => message;
}

/// MLM's candidate configs for the race, Studio first, the old
/// panel API second — the donor's `ArenaStudio` in Dart.
class MlmArenaLinks {
  MlmArenaLinks({CloudflareHttp? http, Random? random})
      : _http = http ?? PluginCloudflareHttp(),
        _random = random ?? Random.secure();

  final CloudflareHttp _http;
  final Random _random;

  /// Test hook: the transport this client defaults to.
  CloudflareHttp get http => _http;

  // Build 2178 (review H1): the Studio calls go through the routed
  // transport like every other Cloudflare call in this build (R2 F1)
  // — the donor routes them through its routed client
  // (`StudioHttpApi.kt:92-103`, `MlmApiManager.kt:17-20`), and direct
  // works only intermittently on a filtered line.
  // Donor `StudioHttpApi` read timeout is 40 s (config creation
  // "tests that country's servers … takes longer than the old
  // limit"), so the per-phase timeout matches it.
  static const Duration _timeout = Duration(seconds: 40);

  /// The MLM candidates for [account], or why there are none.
  /// Never throws: every failure comes back as a reason.
  Future<MlmArenaResult> fetch(CloudAccount account) async {
    final workerUrl = account.mlmWorkerUrl;
    if (workerUrl == null || workerUrl.isEmpty) {
      return const MlmArenaResult(
        links: [],
        reason: 'No MLM worker on this account — deploy MLM first.',
      );
    }
    try {
      if (account.isStudioManaged) {
        return MlmArenaResult(links: await _studioLinks(account));
      }
      if (account.mlmStatus.toLowerCase() == 'deployed') {
        return MlmArenaResult(links: await _legacyLinks(account));
      }
      return const MlmArenaResult(
        links: [],
        reason: 'MLM is not deployed as a full panel on this account.',
      );
    } on MlmArenaException catch (e) {
      return MlmArenaResult(
        links: const [],
        reason: e.message,
        detail: e.detail,
        workerBroken: e.workerBroken,
      );
    } catch (_) {
      return const MlmArenaResult(
        links: [],
        reason: 'The MLM panel did not answer.',
      );
    }
  }

  // ---------------------------------------------------------- Studio

  Future<List<String>> _studioLinks(CloudAccount account) async {
    final base = _studioBase(account);
    final bearer = _studioBearer(account);
    if (base == null) {
      throw MlmArenaException(
        'Config Studio is not set up on this account.',
      );
    }
    if (bearer == null) {
      throw MlmArenaException(
        'Config Studio: not_configured — no API key on this account.',
      );
    }
    final headers = {
      'Authorization': 'Bearer $bearer',
      'Content-Type': 'application/json',
    };
    // The arena user, found or made (donor `ArenaStudio.links`).
    final users = await _studioGet(
      base,
      '/users?limit=10&q=$arenaStudioUser',
      headers,
    );
    final items = users['items'];
    Map<String, dynamic>? found;
    if (items is List) {
      for (final e in items) {
        if (e is Map<String, dynamic> &&
            e['username'] == arenaStudioUser) {
          found = e;
          break;
        }
      }
    }
    final user = found ?? await _studioCreateUser(base, headers);
    final userId = user['id'] as String?;
    if (userId == null || userId.isEmpty) {
      throw MlmArenaException('Config Studio: malformed_response.');
    }
    // A Studio user is born with NO configs: the donor gives it
    // the "new user" defaults right after making it (see
    // `ArenaStudio.links` — the first race on the phone read an
    // empty subscription otherwise).
    final configs = await _studioGet(
      base,
      '/users/${Uri.encodeComponent(userId)}/configs',
      headers,
    );
    final configItems = configs['items'];
    final hasConfigs = configItems is List && configItems.isNotEmpty;
    if (!hasConfigs) {
      final made = await _studioMakeDefaults(base, headers, user);
      if (made == 0) {
        throw MlmArenaException(
          'Config Studio: no config made for the arena user.',
        );
      }
    }
    final sub = await _studioGet(
      base,
      '/users/${Uri.encodeComponent(userId)}/subscription',
      headers,
    );
    final url = sub['url'] as String?;
    if (url == null || url.isEmpty) {
      throw MlmArenaException(
        'Config Studio: the arena user’s subscription had no config.',
      );
    }
    final links = await _studioFetchSubscription(url);
    if (links.isEmpty) {
      throw MlmArenaException(
        'Config Studio: the arena user’s subscription had no config.',
      );
    }
    return links;
  }

  String? _studioBase(CloudAccount account) {
    final url = account.mlmWorkerUrl?.replaceAll(RegExp(r'/+$'), '');
    final route = account.studioApiRoute;
    if (url == null ||
        url.isEmpty ||
        route == null ||
        route.isEmpty) {
      return null;
    }
    return '$url/$route/v1';
  }

  String? _studioBearer(CloudAccount account) {
    final id = account.studioKeyId;
    final secret = account.studioApiSecret;
    if (id == null ||
        id.isEmpty ||
        secret == null ||
        secret.isEmpty) {
      return null;
    }
    return 'cs_${id}_$secret';
  }

  Future<Map<String, dynamic>> _studioCreateUser(
    String base,
    Map<String, String> headers,
  ) async {
    final body = jsonEncode({
      'username': arenaStudioUser,
      'note': arenaStudioUserNote,
      // Donor `SubscriptionPolicy()` defaults through
      // `StudioMappers.policyBody`.
      'policy': {
        'expiry_mode': 'absolute',
        'reset': 'none',
        'enforcement': 'soft',
      },
    });
    final r = await _studioRequest(
      'POST',
      Uri.parse('$base/users'),
      headers,
      body,
    );
    final id = r['id'];
    if (id is! String || id.isEmpty) {
      throw MlmArenaException('Config Studio: malformed_response.');
    }
    return r;
  }

  /// The donor's `LocationConfigs.create` for the arena defaults
  /// (`DEFAULT` = VLESS_WS + TROJAN_WS, direct, no template):
  /// VLESS reuses the user's own credential when it has one,
  /// Trojan takes a fresh 32-hex credential with its SHA-224
  /// `auth_hash`. Returns how many configs were made.
  Future<int> _studioMakeDefaults(
    String base,
    Map<String, String> headers,
    Map<String, dynamic> user,
  ) async {
    var made = 0;
    final userCredential = user['credential'] as String?;
    final vlessCredential = (userCredential != null &&
            userCredential.isNotEmpty)
        ? userCredential
        : _uuidV4();
    if (await _studioCreateConfig(
      base,
      headers,
      userId: user['id'] as String,
      uriTemplate: arenaStudioVlessTemplate,
      label: 'VLESS',
      protocol: 'v',
      credential: vlessCredential,
      authHash: null,
    )) {
      made++;
    }
    final trojanCredential = _hexBytes(16);
    if (await _studioCreateConfig(
      base,
      headers,
      userId: user['id'] as String,
      uriTemplate: arenaStudioTrojanTemplate,
      label: 'Trojan',
      protocol: 't',
      credential: trojanCredential,
      authHash: sha224Hex(trojanCredential),
    )) {
      made++;
    }
    return made;
  }

  Future<bool> _studioCreateConfig(
    String base,
    Map<String, String> headers, {
    required String userId,
    required String uriTemplate,
    required String label,
    required String protocol,
    required String credential,
    required String? authHash,
  }) async {
    final body = <String, dynamic>{
      'user_id': userId,
      'uri_template': uriTemplate,
      'label': label,
      // Donor `LocationConfigs.create`: `shape.protocol.wire`
      // first letter (`vless` → `v`, `trojan` → `t`) and
      // `shape.transport.wire` (`ws`).
      'protocol': protocol,
      'transport_type': 'ws',
      'credential': credential,
      // Root path: the engine tells configs apart by credential
      // (donor `LocationConfigs.create`, `routeKey = null`).
    };
    if (authHash != null) body['auth_hash'] = authHash;
    try {
      await _studioRequest(
        'POST',
        Uri.parse('$base/configs'),
        headers,
        jsonEncode(body),
      );
      return true;
    } on MlmArenaException {
      return false;
    }
  }

  Future<List<String>> _studioFetchSubscription(String url) async {
    // Donor `ArenaStudio.fetchList`: `UpdateNet` 15 s connect /
    // 30 s read, direct first.
    final r = await _http.request(
      'GET',
      Uri.parse(url),
      timeout: _timeout,
    );
    if (r.status < 200 || r.status >= 300) {
      throw MlmArenaException(
        'Config Studio: http_${r.status}.',
        detail: sanitizePanelErrorBody(r.body),
        workerBroken: panelHttpIsBrokenWorker(r.status),
      );
    }
    return subscriptionLinks(r.body);
  }

  Future<Map<String, dynamic>> _studioGet(
    String base,
    String path,
    Map<String, String> headers,
  ) =>
      _studioRequest('GET', Uri.parse('$base$path'), headers, null);

  Future<Map<String, dynamic>> _studioRequest(
    String method,
    Uri url,
    Map<String, String> headers,
    String? body,
  ) async {
    Map<String, dynamic> parsed;
    int status;
    String rawBody = '';
    try {
      final r = await _http.request(
        method,
        url,
        headers: headers,
        body: body,
        timeout: _timeout,
      );
      status = r.status;
      rawBody = r.body;
      try {
        final decoded = jsonDecode(r.body);
        parsed = decoded is Map<String, dynamic> ? decoded : const {};
      } catch (_) {
        parsed = const {};
      }
    } catch (_) {
      throw MlmArenaException(
        'Config Studio: network — the worker did not answer.',
      );
    }
    if (status < 200 || status >= 300) {
      // The engine's own code wins when it sent one (donor
      // `StudioHttpApi.request`).
      final error = parsed['error'];
      final code = error is Map<String, dynamic>
          ? error['code'] as String?
          : null;
      // Build 2179: when the engine sent no JSON code, its body
      // IS the diagnosis — a worker with no D1 binding answers
      // every Studio call with HTTP 500 and the plain-text
      // `Database binding not found…`, and the 2178 shape threw
      // that away for a bare `http_500`.
      final detail = code == null && rawBody.trim().isNotEmpty
          ? sanitizePanelErrorBody(rawBody)
          : null;
      throw MlmArenaException(
        'Config Studio: ${code ?? 'http_$status'}.',
        detail: detail,
        workerBroken: panelHttpIsBrokenWorker(status),
      );
    }
    return parsed;
  }

  // ---------------------------------------------------------- legacy

  Future<List<String>> _legacyLinks(CloudAccount account) async {
    final workerUrl =
        account.mlmWorkerUrl!.replaceAll(RegExp(r'/+$'), '');
    // Donor `MlmApiManager.buildRequest`: the admin password's
    // SHA-256 hex as a `panel_session` cookie.
    final password = account.mlmAdminPassword ?? 'admin';
    final headers = {
      'Cookie': 'panel_session=${sha256Hex(password)}',
      'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
          '(KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36',
      'Content-Type': 'application/json',
    };
    List<dynamic>? users;
    try {
      final r = await _http.request(
        'GET',
        Uri.parse('$workerUrl/api/users'),
        headers: headers,
        timeout: _timeout,
      );
      if (r.status < 200 || r.status >= 300) {
        // Build 2179: this is the call the owner's race failed
        // on — the worker answers HTTP 500 with the plain-text
        // `Database binding not found…` when it was uploaded with
        // no D1 binding (donor `worker-src/studio/03-entry.js`).
        // The 2178 shape threw the body away for a bare status.
        throw MlmArenaException(
          'The MLM panel answered HTTP ${r.status}.',
          detail: sanitizePanelErrorBody(r.body),
          workerBroken: panelHttpIsBrokenWorker(r.status),
        );
      }
      final decoded = jsonDecode(r.body);
      users = decoded is Map<String, dynamic>
          ? decoded['users'] as List<dynamic>?
          : null;
    } catch (e) {
      if (e is MlmArenaException) rethrow;
      throw MlmArenaException('The MLM panel did not answer.');
    }
    final hasArena = users?.any(
          (u) => u is Map<String, dynamic> && u['username'] == arenaStudioUser,
        ) ??
        false;
    if (!hasArena) {
      // Donor `MlmApiManager.createUser` with
      // `MlmCreateUserRequest(arenaUser, null, null, null)` —
      // Gson omits the nulls, so only the set fields go out.
      final created = await _legacyCreateUser(workerUrl, headers);
      if (!created) {
        throw MlmArenaException(
          'The MLM panel refused the arena user.',
        );
      }
    }
    // Donor `MlmApiManager.getUserConfigs`: no auth on this one.
    try {
      final r = await _http.request(
        'GET',
        Uri.parse('$workerUrl/sub/$arenaStudioUser?txt=1'),
        timeout: _timeout,
      );
      if (r.status < 200 || r.status >= 300) {
        throw MlmArenaException(
          'The MLM panel answered HTTP ${r.status}.',
          detail: sanitizePanelErrorBody(r.body),
          workerBroken: panelHttpIsBrokenWorker(r.status),
        );
      }
      final links = legacyLinks(r.body);
      if (links.isEmpty) {
        throw MlmArenaException(
          'The MLM panel gave the arena user no config.',
        );
      }
      return links;
    } catch (e) {
      if (e is MlmArenaException) rethrow;
      throw MlmArenaException('The MLM panel did not answer.');
    }
  }

  Future<bool> _legacyCreateUser(
    String workerUrl,
    Map<String, String> headers,
  ) async {
    try {
      final r = await _http.request(
        'POST',
        Uri.parse('$workerUrl/api/users'),
        headers: headers,
        body: jsonEncode({
          'username': arenaStudioUser,
          'tls': 'tls',
          'port': '443',
          'fingerprint': 'chrome',
        }),
        timeout: _timeout,
      );
      return r.status >= 200 && r.status < 300;
    } catch (_) {
      return false;
    }
  }

  // ---------------------------------------------------------- parsing

  /// A base64 (or plain) link list, without the 127.0.0.1
  /// information entries (donor `ArenaStudio.fetchList`).
  static List<String> subscriptionLinks(String body) {
    final text = _decodedBody(body);
    return text
        .split('\n')
        .map((l) => l.trim())
        .where(
          (l) =>
              (l.startsWith('vless://') || l.startsWith('trojan://')) &&
              !l.contains('@127.0.0.1:'),
        )
        .toList();
  }

  /// The legacy panel's subscription: any link line, base64 or
  /// plain (donor `MlmApiManager.getUserConfigs`).
  static List<String> legacyLinks(String body) {
    final text = _decodedBody(body);
    return text
        .split('\n')
        .map((l) => l.trim())
        .where((l) => l.isNotEmpty && l.contains('://'))
        .toList();
  }

  static String _decodedBody(String body) {
    final text = body.trim();
    if (text.contains('://')) return text;
    try {
      var s = text.replaceAll(RegExp(r'\s+'), '');
      s = s.replaceAll('-', '+').replaceAll('_', '/');
      while (s.length % 4 != 0) {
        s += '=';
      }
      return utf8.decode(base64.decode(s));
    } catch (_) {
      return text;
    }
  }

  // ---------------------------------------------------------- crypto

  /// SHA-256 hex (donor `MlmApiManager.getAdminHash`).
  static String sha256Hex(String input) {
    final digest = SHA256Digest();
    final out = digest.process(Uint8List.fromList(utf8.encode(input)));
    return _hex(out);
  }

  /// SHA-224 hex (donor `StudioCredentials.authHash` for Trojan).
  static String sha224Hex(String input) {
    final digest = SHA224Digest();
    final out = digest.process(Uint8List.fromList(utf8.encode(input)));
    return _hex(out);
  }

  static String _hex(Uint8List bytes) => bytes
      .map((b) => b.toRadixString(16).padLeft(2, '0'))
      .join();

  String _hexBytes(int n) =>
      List<int>.generate(n, (_) => _random.nextInt(256))
          .map((b) => b.toRadixString(16).padLeft(2, '0'))
          .join();

  String _uuidV4() {
    final bytes = List<int>.generate(16, (_) => _random.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    final hex = bytes
        .map((b) => b.toRadixString(16).padLeft(2, '0'))
        .join();
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
        '${hex.substring(12, 16)}-${hex.substring(16, 20)}-'
        '${hex.substring(20)}';
  }
}
