/// Build 2177 (W-C): clean-IP candidates — a Dart port of the donor's
/// `engines/github/GtCleanIp.kt` (`GtCleanIp`), the address half of the
/// combine flow.
///
/// Donor shape, kept:
///   - Candidates, best evidence first: this network's remembered
///     winners, then a fresh sample of Cloudflare's ranges
///     (`CF_RANGES`, verbatim — the same six ranges
///     `ArenaCleanIp.cfRanges` already carries, reused here rather
///     than restated, so the ranges have one Dart source of truth).
///   - `measure()`: every address through the REAL outbound, two
///     shots each, the better kept, ≤6 concurrent.
///   - `pick()`: up to `want` fastest, remembered per network
///     (network key = transport + gateway in the donor).
///
/// Divergences from the donor, recorded:
///   - IPv6 (`CfFamily` edge addresses) is DEFERRED: Ember has no
///     Dart-side v6 route check, no v6 prefix list, and no
///     `preferV6` verdict — see the build log. Only IPv4 is
///     sampled, measured and remembered here.
///   - The scanner IP archive is DEFERRED: Ember has no Dart-side
///     scanner archive (`GroupManager.ipArchivesFlow` in the
///     donor); nothing feeds the pool except remembered winners
///     and fresh range samples. Same divergence as
///     `ArenaCleanIp`, recorded in its header.
///   - Network key: the donor's is `kind|gateway`. Ember's
///     platform channel (`MainActivity.networkInfoMap`) exposes
///     transport + Wi-Fi SSID / mobile operator only — the
///     gateway (`MainActivity.defaultGatewayAddress`) is not on
///     the `networkInfo` channel, and touching MainActivity is
///     out of scope for this worker. So the key is
///     `NetworkIdentity.key` (transport, plus SSID/operator when
///     exposed); two networks behind the same SSID-less
///     transport share remembered winners. Recorded in the log.
///   - The measurement itself is injected (`delayFor`): the
///     donor builds an Xray outbound JSON per IP and calls
///     `CombineEngine.measureDelay` on it. Ember's equivalent is
///     `XrayController.testDelay` on a `Profile` built from the
///     candidate config (`parseLink(rewrite(baseUri, ip, …))`) —
///     the same real-outbound proof, one `testDelay` call per
///     shot (its 2-round default is the donor's two shots).
///     The 10 s donor timeout lives inside that call
///     (`settings.delayTestTimeoutMs` via `measureDelayEx`).
///   - Clean IPs are not secrets (the task states this), but the
///     winner store follows the `cloud_groups.dart` storage
///     pattern anyway: one sealed JSON value, memory backend
///     injectable for tests.
library;

import 'dart:convert';
import 'dart:math' show Random;

import '../arena/arena_clean_ip.dart';
import '../core/android_core.dart';
import '../net/network_info.dart';

/// The donor's `CF_RANGES`, verbatim — via `ArenaCleanIp`, the one
/// Dart source of truth for them (already verified against the
/// donor in the 2177 arena port).
List<String> get cfRanges => ArenaCleanIp.cfRanges;

/// Donor `GtCleanIp.isIpv4`.
bool isCleanIpv4(String s) => ArenaCleanIp.isIpv4(s);

/// Donor `GtCleanIp.networkKey`, Ember shape: the finest identity
/// the platform exposed. The donor appends `|gateway`; Ember's
/// `networkInfo` channel carries no gateway (see the header), so
/// the key degrades honestly to [NetworkIdentity.key].
String cleanIpNetworkKey(NetworkIdentity identity) => identity.key;

/// The current network's key, or `'unknown'` when the platform
/// does not answer (desktop, tests, wedged channel). Never
/// throws.
Future<String> currentCleanIpNetworkKey() async {
  try {
    return cleanIpNetworkKey(await NetworkInfoService.current());
  } catch (_) {
    return 'unknown';
  }
}

/// Injectable storage so tests can substitute a memory backend.
/// Production backend seals the whole winners JSON as one value
/// in the platform secret store — the same sealed-as-a-unit shape
/// as `CloudGroupStore` (`cloud_groups_v1`).
abstract class CleanIpStorage {
  Future<String?> load();
  Future<bool> save(String json);
}

class SecretStoreCleanIpStorage implements CleanIpStorage {
  @override
  Future<String?> load() => SecretStore.load(cleanIpsSecretKey);

  @override
  Future<bool> save(String json) => SecretStore.store(cleanIpsSecretKey, json);
}

class MemoryCleanIpStorage implements CleanIpStorage {
  String? _json;
  @override
  Future<String?> load() async => _json;
  @override
  Future<bool> save(String json) async {
    _json = json;
    return true;
  }
}

const String cleanIpsSecretKey = 'clean_ips_v1';

/// Donor `GtStore.cleanIps` / `rememberCleanIps`: the addresses
/// that carried this network to its Worker, per network. At most
/// 6 IPs per network, at most 12 networks (oldest dropped) —
/// the donor's caps, verbatim.
class CleanIpWinnerStore {
  CleanIpWinnerStore({CleanIpStorage? storage})
    : _storage = storage ?? SecretStoreCleanIpStorage();

  final CleanIpStorage _storage;

  static const int maxIpsPerNetwork = 6;
  static const int maxNetworks = 12;

  Future<Map<String, ({List<String> ips, int at})>> _loadAll() async {
    final raw = await _storage.load();
    if (raw == null || raw.isEmpty) return {};
    try {
      final parsed = jsonDecode(raw);
      if (parsed is Map<String, dynamic>) {
        final out = <String, ({List<String> ips, int at})>{};
        parsed.forEach((key, value) {
          if (value is Map<String, dynamic>) {
            final ips = (value['ips'] as List?)
                    ?.whereType<String>()
                    .where(isCleanIpv4)
                    .toList() ??
                const <String>[];
            out[key] = (
              ips: ips,
              at: (value['at'] as num?)?.toInt() ?? 0,
            );
          }
        });
        return out;
      }
    } catch (_) {}
    return {};
  }

  Future<bool> _saveAll(Map<String, ({List<String> ips, int at})> all) async {
    final json = <String, dynamic>{};
    all.forEach((key, value) {
      json[key] = {
        'ips': value.ips,
        'at': value.at,
      };
    });
    return _storage.save(jsonEncode(json));
  }

  Future<List<String>> remembered(String network) async {
    final all = await _loadAll();
    return all[network]?.ips ?? const <String>[];
  }

  Future<bool> remember(String network, List<String> ips) async {
    final all = await _loadAll();
    all[network] = (
      ips: ips.where(isCleanIpv4).take(maxIpsPerNetwork).toList(),
      at: DateTime.now().millisecondsSinceEpoch,
    );
    while (all.length > maxNetworks) {
      final oldest = all.entries
          .reduce((a, b) => a.value.at <= b.value.at ? a : b)
          .key;
      all.remove(oldest);
    }
    return _saveAll(all);
  }
}

/// Donor `GtCleanIp.candidates`, Ember shape: remembered winners
/// first, then a fresh sample of Cloudflare's ranges. The
/// donor's scanner-archive middle and its v6 addresses are
/// DEFERRED (see the header) — they have no Ember primitive.
/// [limit] is the donor's default 12; the result is capped at
/// `limit + remembered.length`, as the donor caps it.
List<String> cleanIpCandidates({
  required List<String> remembered,
  int limit = 12,
  Random? random,
}) {
  String clean(String a) {
    var s = a.trim();
    if (s.startsWith('[')) s = s.substring(1);
    if (s.endsWith(']')) s = s.substring(0, s.length - 1);
    // Donor `clean`: a dotted address loses a `:port` suffix.
    if (s.contains('.')) s = s.split(':').first;
    return s;
  }

  final seen = <String>{};
  final out = <String>[];
  void add(String ip) {
    final c = clean(ip);
    if (c.isEmpty || !isCleanIpv4(c)) return;
    if (seen.add(c)) out.add(c);
  }

  for (final ip in remembered) {
    add(ip);
  }
  for (final ip in ArenaCleanIp.sample(limit, random: random)) {
    add(ip);
  }
  return out.take(limit + remembered.length).toList();
}

/// One measured clean IP: the address and its best real delay.
class CleanIpResult {
  const CleanIpResult({required this.ip, required this.delayMs});

  final String ip;

  /// Best of the two shots, ms (> 0 — a non-answer never
  /// becomes a result).
  final int delayMs;
}

/// Donor `GtCleanIp.measure`: every address through the real
/// outbound, two shots each, the better kept, at most
/// [concurrency] (donor: 6) in flight. [delayFor] is ms for one
/// real request through the candidate config for [ip], ≤ 0 when
/// it never answered. Returns the addresses that answered,
/// fastest first. [onProgress] fires after each address settles.
Future<List<CleanIpResult>> measureCleanIps({
  required List<String> ips,
  required Future<int> Function(String ip) delayFor,
  int concurrency = 6,
  void Function(int done, int total)? onProgress,
}) async {
  final results = <CleanIpResult>[];
  var done = 0;
  final total = ips.length;
  for (var i = 0; i < ips.length; i += concurrency) {
    final batch = ips.sublist(
      i,
      (i + concurrency).clamp(0, ips.length),
    );
    final settled = await Future.wait(
      batch.map((ip) async {
        try {
          final a = await delayFor(ip);
          if (a <= 0) return null;
          final b = await delayFor(ip);
          return CleanIpResult(ip: ip, delayMs: b > 0 && b < a ? b : a);
        } catch (_) {
          return null;
        } finally {
          done++;
          onProgress?.call(done, total);
        }
      }),
    );
    results.addAll(settled.whereType<CleanIpResult>());
  }
  results.sort((a, b) => a.delayMs.compareTo(b.delayMs));
  return results;
}

/// Donor `GtCleanIp.pick`: the addresses to use now (up to
/// `want`, default 2), remembered for this network; empty when
/// nothing got through. [onLog] gets how many candidates are
/// being tried.
Future<List<CleanIpResult>> pickCleanIps({
  required CleanIpWinnerStore store,
  required String networkKey,
  required Future<int> Function(String ip) delayFor,
  int want = 2,
  int limit = 12,
  void Function(int tried)? onLog,
  void Function(int done, int total)? onProgress,
  Random? random,
}) async {
  final remembered = await store.remembered(networkKey);
  final list = cleanIpCandidates(
    remembered: remembered,
    limit: limit,
    random: random,
  );
  onLog?.call(list.length);
  final results = await measureCleanIps(
    ips: list,
    delayFor: delayFor,
    onProgress: onProgress,
  );
  if (results.isNotEmpty) {
    await store.remember(networkKey, results.map((r) => r.ip).toList());
  }
  return results.take(want < 1 ? 1 : want).toList();
}
