/// Build 2175 (component 7): the GST relay — the Cloudflare-Worker
/// half of the donor's GST (`scanner/engines/gst/`), the only half
/// that ports.
///
/// The relay worker (`assets/cloudflare/gst_relay_worker.js`, 117
/// lines) sits in front of the GST service and forwards the
/// `/v1/models` and `/v1/chat/completions` calls the app makes, so
/// the app never talks to the GST endpoint directly. Deploy =
/// upload the worker with the app's relay proxy key as a plain_text
/// `AUTH_KEY` binding + the `global_fetch_strictly_public` flag +
/// enable its workers.dev address; the relay URL is then saved in the
/// account prefs and offered wherever the app picks a GST relay.
/// The key is minted once by [getOrCreateRelayProxyKey] and reused —
/// the worker and the app must send the SAME key.
///
/// BLOCKED (recorded, not attempted): the Apps Script half (Google
/// OAuth — Ember has no Google sign-in) and the GST engine itself
/// (needs `libmhrv_rs.so`; jniLibs is protected).
library;

import 'dart:math' show Random;

import '../atomic_json_store.dart';
import '../cloudflare/cf_workers.dart';
import '../cloudflare/cloud_account.dart';
import '../cloudflare/warp_id_relay.dart' show generateSafeWorkerName;

/// The relay URLs the app knows, per account id.
class GstRelayPrefs {
  GstRelayPrefs(this.store);

  final AtomicJsonStore store;

  Future<Map<String, String>> load() async {
    final raw = await store.read();
    if (raw == null) return {};
    final out = <String, String>{};
    for (final e in raw.entries) {
      if (e.value is String) out[e.key] = e.value as String;
    }
    return out;
  }

  Future<void> save(Map<String, String> urls) async {
    await store.write(urls);
  }

  Future<void> put(String accountId, String url) async {
    final urls = await load();
    urls[accountId] = url;
    await save(urls);
  }

  Future<String?> get(String accountId) async => (await load())[accountId];
}

/// What deploying the relay leaves behind: the URL and the auth key
/// the worker was bound with — the app sends the same key on every
/// relay call, so the two must match.
class GstRelayDeployment {
  const GstRelayDeployment({required this.url, required this.authKey});

  final String url;
  final String authKey;
}

/// Deploy the GST relay worker on [account] and record its URL in
/// [prefs]. The script name is reused across redeploys (the same
/// name the account already has, else a fresh safe name + `-gst`).
///
/// Donor `CloudManager.kt:2211-2295` (`deployGstRelayWorker(account,
/// authKey, …)`): the auth key is a PARAMETER — "MUST match the GST
/// relay auth key in the app" — bound as `plain_text` (the donor's
/// explicit comment: `secret_text` bindings are NOT populated by the
/// multipart script-upload path, leaving `env.AUTH_KEY` empty), with
/// the `global_fetch_strictly_public` flag ("Required for the
/// deploy-proxy use"). [authKey] defaults to the app's own relay
/// proxy key ([getOrCreateRelayProxyKey]), minted once and kept in
/// [prefs] — never a fresh random key that is then discarded.
Future<GstRelayDeployment> deployGstRelayWorker(
  CloudAccount account, {
  required GstRelayPrefs prefs,
  required Future<String> Function(String path) loadAsset,
  CfWorkers? workers,
  Future<void> Function(CloudAccount account)? saveAccount,
  String? authKey,
}) async {
  final w = workers ?? CfWorkers();
  final prev = account.gstRelayWorkerUrl;
  final script = prev != null && prev.isNotEmpty
      ? (CloudAccount.scriptNameFor(prev) ?? '${generateSafeWorkerName()}-gst')
      : '${generateSafeWorkerName()}-gst';
  final code = await loadAsset('assets/cloudflare/gst_relay_worker.js');
  final key = authKey ?? await getOrCreateRelayProxyKey(prefs, account.accountId);
  await w.upload(
    account,
    script,
    code,
    [
      CfWorkers.plainTextBinding('AUTH_KEY', key),
    ],
    flags: const ['global_fetch_strictly_public'],
    compatibilityDate: '2024-09-23',
  );
  await w.enableWorkersDev(account, script);
  final sub = await w.subdomain(account);
  final url = 'https://$script.$sub.workers.dev';
  await prefs.put(account.accountId, url);
  if (saveAccount != null) {
    await saveAccount(account.copyWith(gstRelayWorkerUrl: url, gstRelayStatus: 'deployed'));
  }
  return GstRelayDeployment(url: url, authKey: key);
}

/// The relay URLs for [accountIds], in the order the caller gave
/// them; missing ones are skipped, never invented.
Future<List<String>> getRelayUrls(
  GstRelayPrefs prefs,
  List<String> accountIds,
) async {
  final urls = await prefs.load();
  return [for (final id in accountIds) if (urls[id] != null) urls[id]!];
}

/// One relay proxy key per account, made once and kept in the prefs
/// store (not in the account JSON — the key is only ever sent to the
/// relay itself).
Future<String> getOrCreateRelayProxyKey(
  GstRelayPrefs prefs,
  String accountId,
) async {
  final urls = await prefs.load();
  final key = 'gst-key:$accountId';
  final existing = urls[key];
  if (existing != null && existing.isNotEmpty) return existing;
  final fresh = _randomHex(16);
  urls[key] = fresh;
  await prefs.save(urls);
  return fresh;
}

String _randomHex(int bytes) {
  final rnd = Random.secure();
  return List.generate(bytes, (_) => rnd.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
}
