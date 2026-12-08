/// Build 2175 (component 2): the Cloudflare account store — a slim
/// port of the donor's `CloudManager` account half
/// (scanner/data/CloudManager.kt `addAccount` + load/save), with the
/// donor's in-app account flow exactly:
///
///  1. The user types email + API key/token in the app.
///  2. The probe PROVES which auth scheme the credential works with
///     (`GET /user/tokens/verify` with Bearer vs `GET /user` with the
///     X-Auth pair; shape picks the order tried, the answer picks the
///     scheme) — never guessed.
///  3. Re-verify, then `GET /client/v4/accounts` → first account
///     (name + id); a duplicate `accountId` is rejected.
///  4. The whole accounts JSON is sealed with the platform secret
///     store ([SecretStore] → OpenVpnVault, AES-256-GCM under the
///     Android Keystore) — the raw token is NEVER stored in plaintext.
///     That is the donor `SecureStore` shape, reusing Ember's existing
///     vault instead of a new Keystore alias (recorded choice: the
///     `OpenVpnVault.saveSecret/loadSecret` shape fits).
///
/// No account is ever invented: without the owner's own Cloudflare
/// account added here, no deploy runs — the UI says so.
library;

import 'dart:convert';
import 'dart:math' show Random;

import '../core/android_core.dart';
import 'cloud_account.dart';
import 'cloud_auth.dart';
import 'cloudflare_http.dart';

/// The sealed key holding the whole accounts JSON (one value, sealed
/// as a unit — the donor's shape).
const String cloudAccountsSecretKey = 'cloudflare_accounts_v1';

const String _apiBase = 'https://api.cloudflare.com/client/v4';

String _newId() {
  final r = Random.secure();
  final hex = List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}'
      '-${hex.substring(16, 20)}-${hex.substring(20)}';
}

/// The sealed account store. [SecretStore] returns null on a missing
/// channel (desktop, tests) — callers treat that as "no accounts"
/// and fail closed rather than writing plaintext.
class CloudAccounts {
  CloudAccounts({CloudflareHttp? http}) : _http = http ?? DartCloudflareHttp();

  final CloudflareHttp _http;

  Future<List<CloudAccount>> load() async {
    final sealed = await SecretStore.load(cloudAccountsSecretKey);
    if (sealed == null || sealed.isEmpty) return [];
    try {
      final parsed = jsonDecode(sealed);
      if (parsed is List) {
        return parsed
            .whereType<Map<String, dynamic>>()
            .map(CloudAccount.fromJson)
            .toList();
      }
    } catch (_) {}
    return [];
  }

  Future<bool> save(List<CloudAccount> accounts) async {
    final json = jsonEncode(accounts.map((a) => a.toJson()).toList());
    return SecretStore.store(cloudAccountsSecretKey, json);
  }

  Future<bool> remove(String id) async {
    final accounts = await load();
    accounts.removeWhere((a) => a.id == id);
    return save(accounts);
  }

  Future<bool> update(CloudAccount account) async {
    final accounts = await load();
    final i = accounts.indexWhere((a) => a.id == account.id);
    if (i < 0) return false;
    accounts[i] = account;
    return save(accounts);
  }

  /// Probe which auth scheme [token]/[email] proves, in the donor's
  /// order (shape first, the other on failure). Returns 'bearer' /
  /// 'global', or null when neither answered. [transportFailed] is
  /// set when a probe died on the network rather than on a refusal —
  /// the caller reports "could not be reached", not "rejected".
  Future<({String? scheme, bool transportFailed})> probeScheme(
    String token,
    String email,
  ) async {
    final shapeSaysGlobal = isGlobalKey(token, email);
    final order = shapeSaysGlobal ? ['global', 'bearer'] : ['bearer', 'global'];
    var transportFailed = false;
    for (final scheme in order) {
      if (scheme == 'global' && email.trim().isEmpty) continue;
      final url = scheme == 'bearer'
          ? Uri.parse('$_apiBase/user/tokens/verify')
          : Uri.parse('$_apiBase/user');
      final headers = scheme == 'bearer'
          ? {'Authorization': 'Bearer ${token.trim()}', 'Content-Type': 'application/json'}
          : {
              'X-Auth-Email': email.trim(),
              'X-Auth-Key': token.trim(),
              'Content-Type': 'application/json',
            };
      try {
        final r = await _http.request('GET', url, headers: headers, timeout: const Duration(seconds: 15));
        if (r.status >= 200 && r.status < 300) {
          return (scheme: scheme, transportFailed: transportFailed);
        }
      } catch (_) {
        transportFailed = true;
      }
    }
    return (scheme: null, transportFailed: transportFailed);
  }

  /// Add an account, the donor's flow exactly. Returns the saved
  /// account on success, or throws [CloudflareApiException] /
  /// [StateError] with a user-readable reason.
  ///
  /// Build 2175 fix C (L2): the token IS mutated before probing —
  /// every character outside `[A-Za-z0-9_-]` is stripped, then it
  /// is trimmed. That is the donor's own line (CloudManager.kt
  /// :314: `rawToken.replace(Regex("[^a-zA-Z0-9_-]"), "").trim()`),
  /// kept verbatim: Cloudflare API tokens and Global keys only
  /// ever contain those characters, so anything else in a paste
  /// is cruft (whitespace, newlines, quotes from the dashboard
  /// copy button) — and a token that is wrong after the strip
  /// still fails the probe below, so the strip can never turn a
  /// wrong credential into a right one. The stripped token is
  /// what is stored and sent, so what the user pasted and what
  /// the account holds differ exactly by that strip.
  Future<CloudAccount> addAccount(String rawToken, String rawEmail) async {
    final token = rawToken.replaceAll(RegExp(r'[^a-zA-Z0-9_-]'), '').trim();
    final email = rawEmail.trim();
    if (token.isEmpty) throw StateError('Token is empty');
    final accounts = await load();

    final probe = await probeScheme(token, email);
    final proven = probe.scheme;
    if (proven == null) {
      if (probe.transportFailed) {
        throw StateError(
          'Cloudflare could not be reached reliably. This network may be blocked or slow.',
        );
      }
      if (email.isEmpty) {
        throw StateError(
          'The credentials were rejected. If you entered a Global API Key, add the account email too.',
        );
      }
      throw StateError('The credentials were rejected. Check the token and try again.');
    }
    final headers = headersForAccount(authScheme: proven, token: token, email: email);

    // Re-verify, then fetch the accounts (donor keeps the original
    // flow's shape for the account fetch).
    final verifyUrl = proven == 'global'
        ? Uri.parse('$_apiBase/user')
        : Uri.parse('$_apiBase/user/tokens/verify');
    final verify = await _http.request('GET', verifyUrl, headers: headers, timeout: const Duration(seconds: 15));
    if (verify.status < 200 || verify.status >= 300) {
      throw CloudflareApiException(
        'HTTP ${verify.status}: ${cfMessage(verify.body)}',
        status: verify.status,
        cfCode: cfErrorCode(verify.body),
      );
    }
    final list = await cloudflareJson(
      _http,
      'GET',
      Uri.parse('$_apiBase/accounts'),
      headers: headers,
    );
    final result = list['result'];
    Map<String, dynamic>? first;
    if (result is List && result.isNotEmpty) {
      final item = result.first;
      if (item is Map<String, dynamic>) first = item;
    }
    if (first == null) {
      throw StateError('No Cloudflare account was found for these credentials.');
    }
    final accountId = (first['id'] as String?) ?? '';
    final name = (first['name'] as String?) ?? '';
    if (accountId.isEmpty) {
      throw StateError('No Cloudflare account was found for these credentials.');
    }
    if (accounts.any((a) => a.accountId == accountId)) {
      throw StateError('This Cloudflare account is already added.');
    }
    final account = CloudAccount(
      id: _newId(),
      token: token,
      email: email,
      name: name,
      accountId: accountId,
      addedAt: DateTime.now().toIso8601String(),
      authScheme: proven,
    );
    accounts.add(account);
    final saved = await save(accounts);
    if (!saved) {
      throw StateError('Secure device storage is unavailable.');
    }
    return account;
  }

  /// Whether the account has a workers.dev subdomain — the donor's
  /// status probe (a subdomain proves verification; `/user` carries
  /// no email_verified field). Updates and saves the account.
  Future<bool> checkAccountStatus(CloudAccount account) async {
    final headers = headersForAccount(
      authScheme: account.authScheme,
      token: account.token,
      email: account.email,
    );
    try {
      final r = await cloudflareJson(
        _http,
        'GET',
        Uri.parse('$_apiBase/accounts/${account.accountId}/workers/subdomain'),
        headers: headers,
      );
      final sub = (r['result'] as Map<String, dynamic>?)?['subdomain'] as String? ?? '';
      // A subdomain proves verification (`/user` carries no
      // email_verified field), so the probe updates BOTH flags:
      // the Cloud tab renders `isEmailVerified`, and it read
      // "Unverified" forever while only `hasSubdomain` moved.
      final updated = account.copyWith(
        hasSubdomain: sub.isNotEmpty,
        isEmailVerified: sub.isNotEmpty,
      );
      await update(updated);
      return sub.isNotEmpty;
    } catch (_) {
      return false;
    }
  }
}
