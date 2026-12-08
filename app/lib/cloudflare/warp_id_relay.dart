/// Build 2175 (component 2): WARP identities through the user's own
/// Cloudflare Worker — a Dart port of the donor's `WarpIdRelay`
/// (core/warp/WarpIdRelay.kt, 723 lines), with the donor's in-app
/// account flow exactly (owner correction 2026-12-08 ~05:18):
///
///  1. The user adds his Cloudflare account IN THE APP (email + API
///     key/token — [CloudAccounts.addAccount]); once added, the app
///     does everything itself.
///  2. Deploy on tap ([deploy]): subdomain check, random script name +
///     `-wid`, 16-byte hex key sealed in prefs, multipart upload of
///     `assets/cloudflare/warp_id_worker.js`, enable subdomain, store
///     `https://{name}.{sub}.workers.dev`. No worker URL is ever
///     hardcoded or invented — it comes from the added account at
///     runtime.
///  3. [ensureForSlot] runs before a Warp transport starts (hooked in
///     `AetherController.connect`, step 1 Identity): for each missing
///     identity file the core would load, provision through the worker
///     and write the file in the core's own TOML
///     (`PersistedIdentity`: device_id, access_token, cert/key PEMs,
///     cert_issued_at, ipv4/v6, wg_private_key, wg_peer_public_key,
///     client_id, organization, gateway_proxy, assigned_endpoint).
///     An existing identity is NEVER touched.
///
/// Adaptations from the donor, all recorded:
///  - OkHttp → dart:io HttpClient throughout ([CloudflareHttp]).
///  - `WorkerRoute.dns()` healthy-first ordering has no Dart
///    equivalent (no IP pinning / SNI override in dart:io), so the
///    deploy call goes through the Kotlin `WorkerRoute` port
///    instead ([PluginCloudflareHttp], via the already-registered
///    `WarpCountryPlugin` channel), falling back to the direct Dart
///    transport when the plugin is missing. `CfFront.socketFactory`
///    (split ClientHello) is likewise Kotlin-only.
///  - `WarpApiFront` (hand-driven SSLEngine, split ClientHello) cannot
///    be done from Dart — there is no raw TLS control in dart:io.
///    `call()` therefore sends a `front:` base to the Kotlin port
///    ([WarpApiFrontClient], same plugin channel): route order
///    direct → worker → front (regression-locked by test — an
///    earlier revision ordered relay → front → direct; the donor
///    is direct → worker → front).
///  - ECH fallback maps to Ember's existing `AetherSlot.ensureIdentity`
///    ECH rungs (`AetherPlatform.ensureIdentity`, --ech auto ladder) —
///    no separate AetherRegister port. The ECH leg calls it and reads
///    the slot's own TOML file back.
///  - Sealed storage reuses the existing vault: the relay key lives in
///    [SecretStore] (OpenVpnVault, AES-256-GCM under the Android
///    Keystore); the relay prefs file holds only non-secret state.
///  - 429/1015 surfaced in the UI (donor behaviour). Zero Trust
///    `team` → return (kept). Existing identity never touched (kept).
library;

import 'dart:convert';
import 'dart:io';
import 'dart:math' show Random;

import 'package:flutter/services.dart' show rootBundle;

import '../aether/aether_platform.dart';
import '../atomic_json_store.dart';
import '../core/android_core.dart';
import 'cloud_account.dart';
import 'cloud_accounts.dart';
import 'cloud_auth.dart';
import 'cloudflare_http.dart';
import 'masque_cert.dart';
import 'plugin_cloudflare_http.dart';
import 'warp_api_front.dart';
import 'x25519.dart';

const String _apiVersion = 'v0a4471';
const String _warpUa = 'WARP for Android';
const String _clientVersion = 'a-6.35-4471';

/// Not a URL: [WarpIdRelay.provisionFull] sends a `front:` base over
/// the camouflaged front instead of the HTTP transport — the donor's
/// `WarpIdRelay.FRONT_BASE`, verbatim.
const String kFrontBase = 'front:';

/// The relay's build. Bump whenever assets/cloudflare/warp_id_worker.js
/// changes: a relay on an older build is offered the update, one on
/// this build is left alone.
const int warpRelayVersion = 1;

/// 'IDENTITY_BLOCKED|' — a failure message this class raised; the
/// part after the prefix is for the user.
const String identityBlockedPrefix = 'IDENTITY_BLOCKED|';

bool isIdentityBlocked(String? message) => message?.startsWith(identityBlockedPrefix) == true;

String? identityBlockedReadable(String? message) =>
    message?.startsWith(identityBlockedPrefix) == true
        ? message!.substring(identityBlockedPrefix.length)
        : null;

/// A safe worker name avoiding the donor's blacklisted keywords
/// (donor `AntiDpi.generateSafeWorkerName`): a neutral prefix + 6
/// hex chars.
String generateSafeWorkerName([Random? random]) {
  const prefixes = [
    'app-core', 'edge-relay', 'main-thunder', 'cloud-sync',
    'data-stream', 'net-bridge', 'api-hub', 'web-flow',
    'fast-route', 'smart-gate', 'node-link', 'micro-svc',
    'auto-scale', 'load-bal', 'cdn-edge', 'cache-opt',
    'log-svc', 'auth-api', 'user-svc', 'task-run',
    'event-bus', 'msg-queue', 'file-io', 'db-proxy',
  ];
  final r = random ?? Random.secure();
  final suffix = List.generate(6, (_) => '0123456789abcdef'[r.nextInt(16)]).join();
  return '${prefixes[r.nextInt(prefixes.length)]}-$suffix';
}

/// A safe subdomain (donor `AntiDpi.generateSafeSubdomain`).
String generateSafeSubdomain([Random? random]) {
  const prefixes = [
    'dev-team', 'eng-ops', 'platform', 'infra-core',
    'sre-tools', 'ci-runner', 'build-svc', 'deploy-agent',
    'monitor-hub', 'test-env', 'staging-api', 'prod-relay',
  ];
  final r = random ?? Random.secure();
  final suffix = List.generate(6, (_) => '0123456789abcdef'[r.nextInt(16)]).join();
  return '${prefixes[r.nextInt(prefixes.length)]}-$suffix';
}

/// The WARP registration `tos` timestamp in the donor's exact
/// format (WarpIdRelay.kt:522:
/// `SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US)`)
/// — local time, always 3-digit milliseconds, numeric zone offset
/// (`+03:30`, never `Z`). Dart's `toIso8601String()` differs twice
/// (a `Z` suffix on UTC, and milliseconds omitted when zero), so
/// the format is built by hand. Pure, so the contract tests can
/// pin it without a channel.
String formatWarpTos(DateTime now) {
  final t = now.toLocal();
  final off = t.timeZoneOffset;
  final sign = off.isNegative ? '-' : '+';
  final a = off.abs();
  String two(int n) => n.toString().padLeft(2, '0');
  String three(int n) => n.toString().padLeft(3, '0');
  return '${t.year.toString().padLeft(4, '0')}-${two(t.month)}-'
      '${two(t.day)}T${two(t.hour)}:${two(t.minute)}:${two(t.second)}'
      '.${three(t.millisecond)}$sign${two(a.inHours)}:${two(a.inMinutes % 60)}';
}

/// A TOML basic string: quotes, backslashes and newlines escaped
/// (the PEMs span lines) — donor `WarpIdRelay.tomlString`.
String tomlString(String s) {
  final out = StringBuffer()..write('"');
  for (final c in s.runes) {
    switch (c) {
      case 0x22:
        out.write('\\"');
      case 0x5c:
        out.write('\\\\');
      case 0x0a:
        out.write('\\n');
      case 0x0d:
        out.write('\\r');
      case 0x09:
        out.write('\\t');
      default:
        out.writeCharCode(c);
    }
  }
  out.write('"');
  return out.toString();
}

/// The deployed relay's address for [scriptName] on [subdomain]
/// (donor `WarpIdRelay.deploy`: `https://{name}.{sub}.workers.dev`).
/// Pure, so the contract test pins the shape without a deploy.
String relayScriptUrl(String scriptName, String subdomain) =>
    'https://$scriptName.$subdomain.workers.dev';

/// The relay base an exchange goes to: the deployed URL + the
/// sealed key as the first path segment (donor `WarpIdRelay.base`).
String relayBaseUrl(String url, String key) => '$url/$key';

/// The core's identity file in TOML — aether `config.rs`
/// `PersistedIdentity`, as `toml::to_string_pretty` writes it.
/// Pure (donor `WarpIdRelay.provisionFull`'s tail), so the
/// contract test pins the field order and the PEM escaping
/// without a registration.
String buildPersistedIdentityToml({
  required String deviceId,
  required String accessToken,
  required String certPem,
  required String keyPem,
  required int certIssuedAt,
  required String ipv4,
  required String ipv6,
  required String wgPrivateKey,
  required String wgPeerPublicKey,
  required String clientId,
  String organization = '',
  String gatewayProxy = '',
  String assignedEndpoint = '',
}) {
  String line(String key, String value) => '$key = ${tomlString(value)}\n';
  return (StringBuffer()
        ..write(line('device_id', deviceId))
        ..write(line('access_token', accessToken))
        ..write(line('cert_pem', certPem))
        ..write(line('key_pem', keyPem))
        ..write('cert_issued_at = $certIssuedAt\n')
        ..write(line('ipv4', ipv4))
        ..write(line('ipv6', ipv6))
        ..write(line('wg_private_key', wgPrivateKey))
        ..write(line('wg_peer_public_key', wgPeerPublicKey))
        ..write(line('client_id', clientId))
        ..write(line('organization', organization))
        ..write(line('gateway_proxy', gatewayProxy))
        ..write(line('assigned_endpoint', assignedEndpoint)))
      .toString();
}

/// The identity a transport uses, by protocol.
class RelayIdentityState {
  const RelayIdentityState({required this.made, this.via, this.atMs = 0});
  final bool made;
  final String? via;
  final int atMs;
}

/// A registration and what came of it.
class ProvisionedIdentity {
  ProvisionedIdentity({required this.toml, required this.deviceId, required this.warpEnabled});
  final String toml;
  final String deviceId;
  final bool warpEnabled;
}

/// Where «WARP»'s own identity was made, for its screen.
class StandaloneIdentity {
  StandaloneIdentity({required this.toml, required this.deviceId, required this.via});
  final String toml;
  final String deviceId;
  final String via; // 'worker' | 'direct' | 'front' | 'ech' | 'proxy'
}

/// The WARP identity relay (Dart side).
class WarpIdRelay {
  WarpIdRelay({
    CloudflareHttp? http,
    CloudAccounts? accounts,
    WarpApiFrontClient? front,
    CloudflareHttp? deployHttp,
  })  : _http = http ?? DartCloudflareHttp(),
        _accounts = accounts ?? CloudAccounts(http: http ?? DartCloudflareHttp()),
        _front = front ?? WarpApiFrontClient(),
        // Deploy goes through the Kotlin healthy-first route when
        // the plugin has it (WorkerRoute + CfFront), and falls back
        // to the direct Dart transport when it does not.
        _deployHttp = deployHttp ?? PluginCloudflareHttp();

  final CloudflareHttp _http;
  final CloudAccounts _accounts;
  final WarpApiFrontClient _front;
  final CloudflareHttp _deployHttp;

  static const String _relayKeySecret = 'warp_id_relay_key';

  Future<File> _prefsFile() async {
    final filesDir = File(await AndroidCore.dataDir()).parent.path;
    return File('$filesDir/warp/warp_id_relay.json');
  }

  Future<Map<String, dynamic>> _prefs() async {
    final store = AtomicJsonStore(await _prefsFile());
    return await store.read() ?? {};
  }

  Future<void> _savePrefs(Map<String, dynamic> doc) async {
    final store = AtomicJsonStore(await _prefsFile());
    await store.write(doc);
  }

  /// The relay's base address (`https://x.y.workers.dev/<key>`), or
  /// null when not set up.
  Future<String?> base() async {
    final p = await _prefs();
    final url = (p['url'] as String?)?.trim();
    if (url == null || url.isEmpty) return null;
    final key = await SecretStore.load(_relayKeySecret);
    if (key == null || key.isEmpty) return null;
    return relayBaseUrl(url, key);
  }

  /// The deployed relay's address WITHOUT the key — what screens
  /// show while they draw. This never loads the sealed key: the
  /// donor's `base()` opens it, and the donor's screens never
  /// display `base()` (they ask `isReady()` instead — opening the
  /// sealed key on the main thread froze the WireGuard tab,
  /// ANR #870). A build path must call this, never [base()].
  Future<String?> relayUrl() async {
    final p = await _prefs();
    final url = (p['url'] as String?)?.trim();
    return url == null || url.isEmpty ? null : url;
  }

  /// Set up at all. Only looks at what is stored — no Keystore call:
  /// screens ask this while they draw.
  Future<bool> isReady() async {
    final p = await _prefs();
    return (p['url'] as String?)?.isNotEmpty == true;
  }

  /// The build deployed, 0 when none.
  Future<int> deployedVersion() async {
    if (!await isReady()) return 0;
    final p = await _prefs();
    return (p['version'] as num?)?.toInt() ?? 1;
  }

  Future<bool> upToDate() async => await deployedVersion() >= warpRelayVersion;

  Future<String?> accountId() async {
    final p = await _prefs();
    return p['account'] as String?;
  }

  /// Deploy (or update) the relay on [account]. Returns (ok, message).
  /// A second deploy keeps the script name and the key, so it replaces
  /// the code in place. Throws nothing — failures return (false, ...).
  Future<({bool ok, String message})> deploy(
    CloudAccount account, {
    void Function(String step)? onStep,
  }) async {
    final headers = headersForAccount(
      authScheme: account.authScheme,
      token: account.token,
      email: account.email,
    );
    final api = 'https://api.cloudflare.com/client/v4/accounts/${account.accountId}';
    try {
      onStep?.call('Checking the subdomain…');
      final subResp = await cloudflareJson(
        _deployHttp,
        'GET',
        Uri.parse('$api/workers/subdomain'),
        headers: headers,
        timeout: const Duration(seconds: 15),
      );
      final sub = (subResp['result'] as Map<String, dynamic>?)?['subdomain'] as String? ?? '';
      if (sub.isEmpty) {
        return (ok: false, message: 'This account has no workers.dev subdomain yet.');
      }

      final p = await _prefs();
      final sameAccount = p['account'] == account.accountId;
      final name = (sameAccount ? p['script'] as String? : null) ??
          '${generateSafeWorkerName()}-wid';
      // The key is only SEALED after the upload + enable succeed
      // (below): sealing it here orphaned a sealed key in the vault
      // whenever the upload failed, and the next deploy then minted
      // a different key. The donor seals as part of its post-success
      // prefs write (WarpIdRelay.kt:195-205) — same shape here, the
      // in-memory key is all the upload needs.
      var key = sameAccount ? await SecretStore.load(_relayKeySecret) : null;
      key ??= List.generate(16, (_) => Random.secure().nextInt(256))
          .map((b) => b.toRadixString(16).padLeft(2, '0'))
          .join();

      onStep?.call('Uploading the worker…');
      final script = await rootBundle.loadString('assets/cloudflare/warp_id_worker.js');
      final meta = jsonEncode({
        'main_module': 'worker.js',
        'compatibility_date': '2024-09-23',
        'bindings': [
          {'type': 'secret_text', 'name': 'KEY', 'text': key},
        ],
      });
      final up = await _deployHttp.uploadMultipart(
        Uri.parse('$api/workers/scripts/$name'),
        headers: headers,
        metadataJson: meta,
        files: [
          (filename: 'worker.js', contentType: 'application/javascript+module', content: script),
        ],
      );
      if (up.status < 200 || up.status >= 300) {
        return (ok: false, message: 'Uploading the worker failed (HTTP ${up.status}).');
      }
      onStep?.call('Enabling the address…');
      final en = await _deployHttp.request(
        'POST',
        Uri.parse('$api/workers/scripts/$name/subdomain'),
        headers: headers,
        body: '{"enabled":true}',
        timeout: const Duration(seconds: 30),
      );
      if (en.status < 200 || en.status >= 300) {
        return (ok: false, message: 'Could not enable the worker address (HTTP ${en.status}).');
      }
      // Only now — upload + enable both succeeded — is the key
      // sealed (M7: the donor's post-success prefs write). A failed
      // seal leaves the deployed worker unusable to us, so it
      // reports failure and the next deploy re-uploads with a
      // fresh key rather than stranding a sealed orphan.
      final sealed = await SecretStore.store(_relayKeySecret, key);
      if (!sealed) {
        return (ok: false, message: 'Secure device storage is unavailable.');
      }
      p['url'] = relayScriptUrl(name, sub);
      p['script'] = name;
      p['account'] = account.accountId;
      p['version'] = warpRelayVersion;
      await _savePrefs(p);
      return (
        ok: true,
        message: 'Ready. From now on the WireGuard, WARP-in-WARP and MASQUE identity is made through your own worker.',
      );
    } on CloudflareApiException catch (e) {
      return (ok: false, message: e.isRateLimited
          ? 'Cloudflare rate-limited this request (HTTP ${e.status}). Try again in a minute.'
          : 'Worker setup failed (${e.message}).');
    } catch (_) {
      return (ok: false, message: 'Worker setup failed.');
    }
  }

  /// Pick the account the relay deploys on: the stored one, else the
  /// first account. Null when no account is added yet.
  Future<CloudAccount?> pickAccount() async {
    final accounts = await _accounts.load();
    if (accounts.isEmpty) return null;
    final stored = await accountId();
    if (stored != null) {
      for (final a in accounts) {
        if (a.accountId == stored) return a;
      }
    }
    return accounts.first;
  }

  // ── making the identity before the core needs it ─────────────────

  /// The slot's data directory: `noBackupFilesDir/<dirName>` — the
  /// core's own layout (AetherCore.kt: `AetherSlot.dataDir`).
  /// `cfwarp` → 'cfwarp', `masque` → 'aether-ralysnd'.
  static Future<Directory> slotDir(String slot) async {
    final filesDir = File(await AndroidCore.dataDir()).parent.path;
    final appDir = File(filesDir).parent.path;
    final dirName = slot == 'cfwarp' ? 'cfwarp' : 'aether-ralysnd';
    return Directory('$appDir/no_backup/$dirName');
  }

  static String _identityFileFor(String protocol) =>
      (protocol == 'masque' || protocol == 'gool' || protocol == 'mim')
          ? 'tunnel-masque.toml'
          : 'tunnel.toml';

  /// The donor's `identityValid` for one file (AetherCore.kt's checks,
  /// same shape): WG needs device_id + wg_private_key; MASQUE needs
  /// device_id + a complete cert/key PEM pair.
  static bool identityFileValid(String text, {required bool masque}) {
    if (!RegExp(r'^device_id = "\S+"', multiLine: true).hasMatch(text)) {
      return false;
    }
    if (!masque) {
      return RegExp(r'^wg_private_key = "\S+"', multiLine: true)
          .hasMatch(text);
    }
    return text.contains('-----BEGIN CERTIFICATE-----') &&
        text.contains('-----END CERTIFICATE-----') &&
        RegExp(r'^key_pem = "', multiLine: true).hasMatch(text) &&
        text.contains('PRIVATE KEY-----') &&
        text.contains('-----END');
  }

  /// The identity a transport uses, by protocol — the sealed copy
  /// counts too (between connects the identity is kept sealed; the
  /// plain file alone showed "not made yet" after every disconnect).
  Future<RelayIdentityState> identityState(String slot, String protocol) async {
    final dir = await slotDir(slot);
    final name = _identityFileFor(protocol);
    final plain = File('${dir.path}/$name');
    final sealed = await SecretStore.load('warp_identity_${slot}_$name');
    final kept = (await plain.exists() && await plain.length() > 0) ||
        (sealed != null && sealed.isNotEmpty);
    final p = await _prefs();
    return RelayIdentityState(
      made: kept,
      via: kept ? p['src_$name'] as String? : null,
      atMs: (p['at_$name'] as num?)?.toInt() ?? 0,
    );
  }

  /// The identity files the core is about to load for [protocol],
  /// by slot file name. Pure, so the target list is pinned by test.
  ///
  /// Donor mapping (`WarpIdRelay.ensure`): gool provisions a WG
  /// primary + a WG `-secondary` sibling. In Ember's slot layout
  /// the two gool legs are the outer MASQUE identity
  /// (`tunnel-masque.toml`) and its inner WireGuard identity —
  /// which the core derives as `<masque config>-gool.toml`
  /// (`AetherCore.kt:1184-1186`), i.e. `tunnel-masque-gool.toml`.
  /// `tunnel.toml` stays a gool target too: the core's own
  /// `--register gool` command passes it as `--config` /
  /// `--wg-config`. (The `mim` mapping is the donor's: the single
  /// shared MASQUE identity, no second file.)
  static List<({String name, bool masque})> identityTargets(
    String protocol,
  ) =>
      [
        if (protocol == 'gool')
          (name: 'tunnel.toml', masque: false)
        else if (protocol == 'masque' || protocol == 'mim')
          (name: 'tunnel-masque.toml', masque: true)
        else
          (name: 'tunnel.toml', masque: false),
        if (protocol == 'gool') (name: 'tunnel-masque.toml', masque: true),
        if (protocol == 'gool')
          (name: 'tunnel-masque-gool.toml', masque: false),
      ];

  /// Make sure every identity file the core is about to load for this
  /// slot exists. Returns true when all targets are present (or were
  /// just made); false when the core must try its own routes — the
  /// caller falls through to `AetherPlatform.ensureIdentity` exactly
  /// as today, so this can make things work but cannot make them
  /// worse. Never throws for a network failure; throws only the
  /// `IDENTITY_BLOCKED|` verdict when every route was tried and the
  /// API is proven filtered.
  ///
  /// Targets (Ember's slot layout — the donor's `-secondary` sibling
  /// maps to the second file the core's start passes): wg →
  /// [tunnel.toml]; masque/mim → [tunnel-masque.toml]; gool →
  /// [tunnel.toml] + [tunnel-masque.toml] +
  /// [tunnel-masque-gool.toml] (its outer MASQUE identity and its
  /// inner WireGuard identity).
  /// A Zero Trust `team` is not a Dart-side concept — the slot
  /// options carry no team, so there is nothing to return early on.
  Future<bool> ensureForSlot(String slot, String protocol) async {
    final dir = await slotDir(slot);
    final targets = identityTargets(protocol);
    final relay = await base();
    var missing = false;
    String? relayError;
    for (final target in targets) {
      final file = File('${dir.path}/${target.name}');
      // Restore the sealed copy first (the plain file is removed
      // when the core stops in the donor flow; Ember seals without
      // deleting — see sealSlotIdentities — so this is usually a
      // no-op, but it is the same restore order).
      if (!await file.exists()) {
        final sealed = await SecretStore.load('warp_identity_${slot}_${target.name}');
        if (sealed != null && sealed.isNotEmpty) {
          await file.parent.create(recursive: true);
          await AtomicJsonStore.writeText(file, sealed);
        }
      }
      if (await file.exists() && await file.length() > 0) {
        final text = await file.readAsString();
        if (identityFileValid(text, masque: target.masque)) continue;
      }
      if (relay == null) {
        missing = true;
        continue;
      }
      try {
        final provisioned = await _provision(relay, target.masque);
        await file.parent.create(recursive: true);
        await AtomicJsonStore.writeText(file, provisioned.toml);
        await SecretStore.store('warp_identity_${slot}_${target.name}', provisioned.toml);
        final p = await _prefs();
        p['src_${target.name}'] = 'worker';
        p['at_${target.name}'] = DateTime.now().millisecondsSinceEpoch;
        await _savePrefs(p);
      } catch (e) {
        relayError = e.toString();
        missing = true;
      }
    }
    if (!missing) return true;

    // Something still has no identity, so the core would go to the
    // WARP API itself — and on a filtered line it spends two minutes
    // there before failing without saying why. Ask the same question
    // in a few seconds instead.
    if (await directReachable()) return false; // core will register
    // Filtered by its name: the core registers with the name
    // encrypted (ECH), in its own format — run its ladder and read
    // the file it made back.
    if (await _provisionOverEch(slot, protocol, targets)) return true;
    throw StateError(
      '${identityBlockedPrefix}Making a WARP identity is filtered on this network'
      '${relay == null ? '.' : ' — the WARP identity could not be made directly or through the worker'
          '${relayError != null ? ' ($relayError)' : ''}'}',
    );
  }

  /// Run the core's own ECH registration ladder, then read back the
  /// files it made (the ladder writes the slot's TOML files itself).
  Future<bool> _provisionOverEch(
    String slot,
    String protocol,
    List<({String name, bool masque})> targets,
  ) async {
    try {
      await AetherPlatform.ensureIdentity(slot, protocol);
    } catch (_) {
      return false;
    }
    final dir = await slotDir(slot);
    var made = false;
    for (final target in targets) {
      final file = File('${dir.path}/${target.name}');
      if (await file.exists() && await file.length() > 0) {
        final text = await file.readAsString();
        if (identityFileValid(text, masque: target.masque)) {
          await SecretStore.store('warp_identity_${slot}_${target.name}', text);
          final p = await _prefs();
          p['src_${target.name}'] = 'ech';
          p['at_${target.name}'] = DateTime.now().millisecondsSinceEpoch;
          await _savePrefs(p);
          made = true;
        }
      }
    }
    return made;
  }

  /// Does `api.cloudflareclient.com` answer at all from here? Any HTTP
  /// status counts — only a connection or TLS failure means filtered.
  /// A few seconds, where the core takes two minutes.
  Future<bool> directReachable() async {
    try {
      final r = await _http.request(
        'GET',
        Uri.parse('https://api.cloudflareclient.com/$_apiVersion/reg/probe'),
        headers: {'User-Agent': _warpUa},
        timeout: const Duration(seconds: 9),
      );
      return r.status > 0;
    } catch (_) {
      return false;
    }
  }

  /// Register one device through [base] (a relay base
  /// `https://x.y.workers.dev/<key>` or the direct API base) and
  /// return the identity file's text.
  Future<ProvisionedIdentity> _provision(String base, bool masque) =>
      provisionFull(base, masque: masque, enableWarp: false);

  /// The full registration: POST /reg (WG key), PATCH warp_enabled
  /// when asked, PATCH MASQUE enrollment when [masque] — the donor's
  /// `provisionFull`. Its inner `call()` tries the learned CFNet
  /// route first (absent in 2175), then a `front:` base over the
  /// Kotlin `WarpApiFront` port, else the plain transport.
  Future<ProvisionedIdentity> provisionFull(
    String base, {
    required bool masque,
    required bool enableWarp,
  }) async {
    Future<Map<String, dynamic>> call(
      String method,
      String path,
      Map<String, dynamic> body,
      String? bearer,
    ) async {
      // The donor's `WarpIdRelay.call()` sends Content-Type in BOTH
      // branches (learned route and front): the `front:` branch
      // forwards these headers verbatim to Kotlin `WarpApiFront`,
      // so the header must be set here, not per branch.
      final headers = {
        'Content-Type': 'application/json; charset=UTF-8',
        'User-Agent': _warpUa,
        'CF-Client-Version': _clientVersion,
        'Accept': 'application/json',
        if (bearer != null) 'Authorization': 'Bearer $bearer',
      };
      // A `front:` base goes over the camouflaged front (Kotlin
      // WarpApiFront: random Cloudflare edge, split ClientHello)
      // instead of the plain transport — the donor's `call()` sends
      // FRONT_BASE over WarpApiFront. Null when the plugin has no
      // such method: the caller falls through to the next route.
      if (base == kFrontBase) {
        final a = await _front.exchange(
          method,
          path,
          headers,
          jsonEncode(body),
        );
        if (a == null) throw StateError('front_unavailable');
        if (a.status < 200 || a.status >= 300) {
          throw CloudflareApiException(
            'HTTP ${a.status}',
            status: a.status,
            cfCode: cfErrorCode(a.body),
          );
        }
        try {
          return jsonDecode(a.body) as Map<String, dynamic>;
        } catch (_) {
          throw StateError('Bad answer from the WARP API');
        }
      }
      final r = await _http.request(
        method,
        Uri.parse('$base$path'),
        headers: headers,
        body: jsonEncode(body),
        timeout: const Duration(seconds: 25),
      );
      if (r.status < 200 || r.status >= 300) {
        throw CloudflareApiException(
          'HTTP ${r.status}',
          status: r.status,
          cfCode: cfErrorCode(r.body),
        );
      }
      try {
        return jsonDecode(r.body) as Map<String, dynamic>;
      } catch (_) {
        throw StateError('Bad answer from the WARP API');
      }
    }

    final wg = generateX25519KeyPair();
    final reg = {
      'key': base64Encode(wg.publicKey),
      'install_id': '',
      'fcm_token': '',
      'tos': formatWarpTos(DateTime.now()),
      'model': 'PC',
      'serial_number': List.generate(8, (_) => Random.secure().nextInt(256))
          .map((b) => b.toRadixString(16).padLeft(2, '0'))
          .join(),
      'os_version': '',
      'key_type': 'curve25519',
      'tunnel_type': 'wireguard',
      'locale': 'en_US',
    };
    final account = await call('POST', '/$_apiVersion/reg', reg, null);
    final deviceId = (account['id'] as String?) ?? '';
    if (deviceId.isEmpty) throw StateError('no device id in the answer');
    final token = (account['token'] as String?) ?? '';
    if (token.isEmpty) throw StateError('no token in the answer');
    var warpEnabled = account['warp_enabled'] as bool? ?? false;
    if (enableWarp && !warpEnabled) {
      final patched = await call(
        'PATCH',
        '/$_apiVersion/reg/$deviceId',
        {'warp_enabled': true},
        token,
      );
      warpEnabled = patched['warp_enabled'] as bool? ?? false;
    }
    final config = account['config'] as Map<String, dynamic>?;
    if (config == null) throw StateError('no config in the answer');
    final addresses = (config['interface'] as Map<String, dynamic>?)?['addresses'] as Map<String, dynamic>?;
    final peers = config['peers'] as List?;
    String peer = '';
    if (peers != null && peers.isNotEmpty) {
      final first = peers.first;
      if (first is Map<String, dynamic>) {
        peer = first['public_key'] as String? ?? '';
      }
    }
    if (peer.isEmpty) throw StateError('no peer in the answer');
    final clientIdRaw = (config['client_id'] as String?) ?? '';
    String clientId = '';
    try {
      if (base64Decode(clientIdRaw).length == 3) clientId = clientIdRaw;
    } catch (_) {}

    var certPem = '';
    var keyPem = '';
    var issuedAt = 0;
    if (masque) {
      final material = generateMasqueKeyMaterial();
      await call(
        'PATCH',
        '/$_apiVersion/reg/$deviceId',
        {
          'key': material.publicKeySpkiBase64,
          'key_type': 'secp256r1',
          'tunnel_type': 'masque',
        },
        token,
      );
      keyPem = material.keyPem;
      certPem = material.certPem;
      issuedAt = material.issuedAtSeconds;
    }

    return ProvisionedIdentity(
      toml: buildPersistedIdentityToml(
        deviceId: deviceId,
        accessToken: token,
        certPem: certPem,
        keyPem: keyPem,
        certIssuedAt: issuedAt,
        ipv4: addresses?['v4'] as String? ?? '',
        ipv6: addresses?['v6'] as String? ?? '',
        wgPrivateKey: base64Encode(wg.privateKey),
        wgPeerPublicKey: peer,
        clientId: clientId,
      ),
      deviceId: deviceId,
      warpEnabled: warpEnabled,
    );
  }

  /// The standalone route list, donor order verbatim
  /// (`WarpIdRelay.registerStandalone`): direct first when reachable,
  /// then the user's own Worker, then the camouflaged front last.
  /// Pure, so the order is pinned by test. On the owner's filtered
  /// line `direct` is false and the tried routes are worker → front.
  static List<({String base, String via})> standaloneRoutes({
    required bool direct,
    required String? worker,
  }) =>
      [
        if (direct) (base: 'https://api.cloudflareclient.com', via: 'direct'),
        if (worker != null) (base: worker, via: 'worker'),
        (base: kFrontBase, via: 'front'),
      ];

  /// «WARP»'s own identity — separate from the core transports' —
  /// registered directly when Cloudflare's API answers from here and
  /// through the user's Worker when it is filtered. And switched ON:
  /// a fresh registration comes back with `warp_enabled: false`.
  Future<StandaloneIdentity> registerStandalone() async {
    final direct = await directReachable();
    // Filtered by name: the core registers with the name encrypted
    // (ECH) in seconds, where the worker needs setting up and the
    // camouflaged route costs ~50 s of timeouts.
    if (!direct) {
      try {
        await AetherPlatform.ensureIdentity('cfwarp', 'wg');
        final dir = await slotDir('cfwarp');
        final file = File('${dir.path}/tunnel.toml');
        if (await file.exists()) {
          final toml = await file.readAsString();
          final id = RegExp(r'^device_id = "([^"]+)"', multiLine: true)
              .firstMatch(toml)
              ?.group(1) ??
          '';
          if (id.isNotEmpty && identityFileValid(toml, masque: false)) {
            return StandaloneIdentity(toml: toml, deviceId: id, via: 'ech');
          }
        }
      } catch (_) {}
    }
    // Route order direct → worker → front: the donor's standalone
    // list, verbatim (WarpIdRelay.registerStandalone). Direct first
    // when reachable (already proven by the directReachable probe),
    // then the user's own Worker, then the camouflaged front last
    // (it costs ~50 s of timeouts when it fails). On the owner's
    // filtered line direct is false, so the tried routes are
    // worker → front — identical to the donor there.
    final worker = await base();
    final routes = standaloneRoutes(direct: direct, worker: worker);
    String? answered;
    Exception? last;
    for (final route in routes) {
      try {
        final p = await provisionFull(route.base, masque: false, enableWarp: true);
        if (!p.warpEnabled) {
          throw StateError('Cloudflare did not enable WARP for this account.');
        }
        return StandaloneIdentity(toml: p.toml, deviceId: p.deviceId, via: route.via);
      } catch (e) {
        last = e is Exception ? e : Exception(e.toString());
        if (answered == null && e.toString().contains('HTTP ')) {
          answered = RegExp(r'HTTP \d+').firstMatch(e.toString())?.group(0);
        }
      }
    }
    // The 429 is short-lived; one more ask through the worker is
    // worth it.
    if (worker != null && answered == 'HTTP 429') {
      try {
        final p = await provisionFull(worker, masque: false, enableWarp: true);
        if (p.warpEnabled) {
          return StandaloneIdentity(toml: p.toml, deviceId: p.deviceId, via: 'worker');
        }
      } catch (_) {}
    }
    final reason = answered == 'HTTP 429'
        ? 'Cloudflare rate-limits WARP registration through Workers (error 1015), and the direct route is filtered here'
        : 'The WARP identity could not be made${answered != null ? ' ($answered)' : last != null ? ' (${last.toString()})' : ''}';
    throw StateError('$identityBlockedPrefix$reason');
  }

  /// Seal this slot's identity files into the vault (donor
  /// `CfIdentityFiles.sealDirectory` / `WarpIdRelay.onCoreStop`).
  /// The plain files are KEPT (removePlain: false, like the donor's
  /// `afterPrepare` seal): the core reads them at its next start, and
  /// the sealed copy is the restore source. Deleting the plain file
  /// is deferred until a device test proves the restore path — a
  /// lost identity here would silently re-register the device.
  Future<void> sealSlotIdentities(String slot) async {
    try {
      final dir = await slotDir(slot);
      if (!await dir.exists()) return;
      await for (final f in dir.list()) {
        if (f is File && f.path.endsWith('.toml')) {
          final text = await f.readAsString();
          if (RegExp(
            r'^\s*(?:access_token|wg_private_key|key_pem|private_key)\s*=',
            multiLine: true,
          ).hasMatch(text)) {
            await SecretStore.store(
              'warp_identity_${slot}_${f.uri.pathSegments.last}',
              text,
            );
          }
        }
      }
    } catch (_) {}
  }
}
