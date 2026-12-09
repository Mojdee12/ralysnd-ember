/// Build 2177: one panel's configs, right now — the Dart port of
/// the donor's `ArenaPanel.candidates()` adapters
/// (`engines/arena/ArenaPanels.kt`), over the account fields and
/// panel registry Ember already keeps.
///
/// The lineup, in grid order (donor `ArenaPanels.ALL`):
/// BPB, EDG, NAHAN, MLM, SPIDER, NETRA, GOZARGAH, NOVA.
///
/// Ported in this build — the subscription is one plain HTTPS GET
/// the app already knows how to make:
///   - BPB: `{workerUrl}/{subPath}/sub/raw?app=xray`, base64 body
///     (donor `CloudManager.fetchCloudConfigs`).
///   - EDG: three VLESS links built from the worker host + UUID
///     (donor `CloudManager.fetchEdgConfigs`); the KV `config.json`
///     proxy-IP is read best-effort and skipped when unreadable.
///   - NHN: `{nahanWorkerUrl}/{apiRoute}?flag=a`, base64 body
///     (donor `NahanDeployer.fetchNahanNodes`); the multi-user
///     403 fallback (settings + per-user nodes) is not ported.
///   - NTR: `{url}/{subPath}/sub/raw?app=xray` from the live
///     registry record, base64-or-plain (donor
///     `NetraPanel.configs`).
///
/// NOT ported — each needs a panel API client that does not exist
/// in Dart yet, so the race marks the panel OUT with the reason
/// instead of inventing configs (see the build log, BLOCKED):
///   - (none: MLM was ported in build 2178 — see
///     `arena_studio.dart` — and SPD/GZG/NVA delegate to
///     W-A's `PanelConfigFetcher`.)
///
/// Build 2179: "installed" is the LOCAL record OR the shared
/// panel registry. A panel another app installed on this account
/// (the donor, Windows) lives in the registry (`PanelRegistry`,
/// one record per panel code, shared across apps) but not in the
/// local account JSON — the 2178 race never looked there, so it
/// raced only the panels Ember itself had deployed.
/// `installed()` is the local record only; `installedAsync()`
/// unions it with the registry's live records, and every fetch
/// resolves its URL + secrets the same way. A registry read that
/// fails or times out leaves the panel out — exactly the old
/// behaviour. The gateway is still OUT (no Dart
/// `EdgeGateway.linksOf` client — see the build log, BLOCKED).
///
/// The donor's `AntiDpi` SNI camouflage is NOT applied to fetched
/// links (no Dart equivalent); configs race exactly as the panel
/// served them.
///
/// The multi-user 403 fallback for NHN (settings + per-user
/// nodes) is still not ported.
library;

import 'dart:convert';

import '../cloudflare/cloud_account.dart';
import '../cloudflare/cloud_auth.dart';
import '../cloudflare/cloudflare_http.dart';
import '../cloudflare/panel_config_fetch.dart';
import '../cloudflare/panel_registry.dart';
import '../cloudflare/plugin_cloudflare_http.dart';
import 'arena_studio.dart';
import 'panel_error.dart';

/// What one panel gave the race: its configs, or why it gave none.
class PanelCandidates {
  const PanelCandidates({
    required this.code,
    required this.name,
    required this.links,
    this.reason,
    this.detail,
    this.workerBroken = false,
  });

  final String code;
  final String name;
  final List<String> links;

  /// Plain-words reason when [links] is empty.
  final String? reason;

  /// The panel's own error words when it answered with one (the
  /// subscription body, sanitised — see `sanitizePanelErrorBody`).
  /// Shown on the lane next to [reason]; null when the panel said
  /// nothing beyond its status.
  final String? detail;

  /// Build 2179: the panel answered HTTP 500 — its deployed
  /// worker failed (MLM: no D1 binding; Nahan: a stale or crashing
  /// deploy), so the race offers a redeploy instead of leaving
  /// the lane OUT with no path forward.
  final bool workerBroken;

  bool get hasLinks => links.isNotEmpty;
}

/// The eight-panel lineup, in the donor's grid order.
const List<({String code, String name})> arenaPanelLineup = [
  (code: 'BPB', name: 'BPB'),
  (code: 'EDG', name: 'Edge'),
  (code: 'NHN', name: 'Nahan'),
  (code: 'MLM', name: 'MLM'),
  (code: 'SPD', name: 'Spider'),
  (code: 'NTR', name: 'Netra'),
  (code: 'GZG', name: 'Gozargah'),
  (code: 'NVA', name: 'Nova'),
];

String arenaPanelName(String code) {
  for (final p in arenaPanelLineup) {
    if (p.code == code) return p.name;
  }
  return code;
}

/// Fetches each installed panel's configs for the race. A panel
/// counts as installed when the account carries its worker URL (or
/// a live registry record for it); anything else is skipped, never
/// installed by the race — the race measures, it never deploys.
///
/// Build 2178 (review H1): the transport defaults to the routed
/// one (`PluginCloudflareHttp`) — the donor routes every panel
/// fetch through its routed client, and direct works only
/// intermittently on a filtered line. The registry and the MLM
/// client take the same default when no `http` is given.
class PanelCandidatesFetcher {
  PanelCandidatesFetcher({
    CloudflareHttp? http,
    PanelRegistry? registry,
    PanelConfigFetcher? panelFetcher,
    MlmArenaLinks? mlmLinks,
  })  : _http = http ?? PluginCloudflareHttp(),
        _registry = registry ?? PanelRegistry(http: http),
        _panelFetcher = panelFetcher ?? PanelConfigFetcher(),
        _mlmLinks = mlmLinks ?? MlmArenaLinks(http: http);

  final CloudflareHttp _http;

  /// Test hook: the transport this fetcher defaults to.
  CloudflareHttp get http => _http;
  final PanelRegistry _registry;

  /// W-A's per-panel fetch (login + users + sub for GZG/NVA, Bearer
  /// users list for SPD). Injected for tests; the race never deploys.
  final PanelConfigFetcher _panelFetcher;

  /// MLM's Config Studio / legacy-panel fetch (build 2178).
  /// Injected for tests; the race never deploys.
  final MlmArenaLinks _mlmLinks;

  /// The installed panels on [account], in lineup order, from the
  /// local record only — a panel another app installed on this
  /// account is not here. `installedAsync()` is the race's list:
  /// this plus the shared registry's live records.
  List<({String code, String name})> installed(CloudAccount account) {
    bool has(String? url) => url != null && url.isNotEmpty;
    return [
      if (has(account.workerUrl)) (code: 'BPB', name: 'BPB'),
      if (has(account.edgWorkerUrl)) (code: 'EDG', name: 'Edge'),
      if (has(account.nahanWorkerUrl)) (code: 'NHN', name: 'Nahan'),
      if (has(account.mlmWorkerUrl)) (code: 'MLM', name: 'MLM'),
      if (has(account.spiderWorkerUrl)) (code: 'SPD', name: 'Spider'),
      if (has(account.netraWorkerUrl)) (code: 'NTR', name: 'Netra'),
      if (has(account.gozargahWorkerUrl)) (code: 'GZG', name: 'Gozargah'),
      if (has(account.novaWorkerUrl)) (code: 'NVA', name: 'Nova'),
    ];
  }

  /// The installed panels on [account], in lineup order — the
  /// local record first, then the shared panel registry for
  /// anything the local record does not name (donor
  /// `ArenaPanels.installed`: the panel's own install record,
  /// which the donor hydrates from the registry via
  /// `*Panel.sync` — `NetraPanel.sync`, same rule for the rest).
  ///
  /// A registry read that fails or times out leaves the panel
  /// out — exactly what `installed()` does — it never fails the
  /// race. The gateway is still not consulted: a panel connected
  /// only through the central Worker has no Dart client (see the
  /// build log, BLOCKED).
  Future<List<({String code, String name})>> installedAsync(
    CloudAccount account,
  ) async {
    _registryCache.clear();
    final local = installed(account);
    final have = local.map((p) => p.code).toSet();
    final missing = arenaPanelLineup
        .where((p) => !have.contains(p.code))
        .toList();
    if (missing.isEmpty) return local;
    final live = await Future.wait([
      for (final p in missing)
        _liveRecord(account, p.code).then((r) => r != null),
    ]);
    final liveSet = <String>{
      for (var i = 0; i < missing.length; i++)
        if (live[i]) missing[i].code,
    };
    return [
      for (final p in arenaPanelLineup)
        if (have.contains(p.code) || liveSet.contains(p.code)) p,
    ];
  }

  /// One registry read, capped: the live record for [code], or
  /// null when there is none or the read fails or times out.
  /// Cached per account + code for one race's enumeration and
  /// fetch, so the two share a single read; `installedAsync`
  /// clears the cache, so the next race re-reads.
  static const Duration registryTimeout = Duration(seconds: 20);

  final Map<String, PanelRecord?> _registryCache = {};

  Future<PanelRecord?> _liveRecord(
    CloudAccount account,
    String code,
  ) async {
    final key = '${account.accountId}:$code';
    if (_registryCache.containsKey(key)) return _registryCache[key];
    PanelRecord? record;
    try {
      record = await _registry.live(account, code).timeout(registryTimeout);
    } catch (_) {
      record = null;
    }
    _registryCache[key] = record;
    return record;
  }

  /// Whether the local record already has everything [code]'s
  /// fetch needs — then no registry read happens at all. A local
  /// URL alone is not enough: BPB needs its subscription path,
  /// EDG its UUID, Netra its subscription path, Spider its token,
  /// Gozargah its panel path + subscription path + password, Nova
  /// its password. MLM is ready when its worker URL is set and
  /// the fetch has a branch — Studio-managed, or `mlmStatus`
  /// `deployed` for the legacy panel.
  bool _localReady(CloudAccount account, String code) {
    bool has(String? v) => v != null && v.isNotEmpty;
    switch (code) {
      case 'BPB':
        return has(account.workerUrl) && has(account.subPath);
      case 'EDG':
        return has(account.edgWorkerUrl) && has(account.edgUuid);
      case 'NHN':
        return has(account.nahanWorkerUrl);
      case 'MLM':
        return has(account.mlmWorkerUrl) &&
            (account.isStudioManaged ||
                account.mlmStatus.toLowerCase() == 'deployed');
      case 'SPD':
        return has(account.spiderWorkerUrl) &&
            has(account.spiderPanelToken);
      case 'NTR':
        return has(account.netraWorkerUrl) && has(account.netraSubPath);
      case 'GZG':
        return has(account.gozargahWorkerUrl) &&
            has(account.gozargahPanelPath) &&
            has(account.gozargahSubPath) &&
            has(account.gozargahAdminPassword);
      case 'NVA':
        return has(account.novaWorkerUrl) &&
            has(account.novaAdminPassword);
      default:
        return false;
    }
  }

  /// The account [code]'s fetch runs against: the local record
  /// when it is ready, else the local record filled from the
  /// panel's live registry record (donor `PanelRegistry.live`,
  /// adopted by every deployer via `_live`). Only empty fields
  /// are filled — a local deploy is never overridden by a record.
  /// A live record proves the panel is deployed, so an MLM
  /// record also stamps `mlmStatus` `deployed` on the effective
  /// copy (never saved back), which is what takes the legacy
  /// branch in `MlmArenaLinks`.
  Future<CloudAccount> _effectiveAccount(
    CloudAccount account,
    String code,
  ) async {
    if (_localReady(account, code)) return account;
    final record = await _liveRecord(account, code);
    if (record == null || record.url.isEmpty) return account;
    final s = record.secrets;
    String? sec(String k) {
      final v = s[k];
      return (v == null || v.isEmpty) ? null : v;
    }

    String? or(String? local, String? fallback) =>
        (local != null && local.isNotEmpty) ? local : fallback;
    switch (code) {
      case 'BPB':
        return account.copyWith(
          workerUrl: or(account.workerUrl, record.url),
          subPath: or(account.subPath, sec('subPath')),
        );
      case 'EDG':
        return account.copyWith(
          edgWorkerUrl: or(account.edgWorkerUrl, record.url),
          edgUuid: or(account.edgUuid, sec('uuid')),
        );
      case 'NHN':
        // The local route is the constructor default ('sync')
        // when the URL is empty, so the record's route wins
        // when it has one.
        return account.copyWith(
          nahanWorkerUrl: or(account.nahanWorkerUrl, record.url),
          nahanApiRoute: sec('apiRoute') ?? account.nahanApiRoute,
        );
      case 'MLM':
        return account.copyWith(
          mlmWorkerUrl: or(account.mlmWorkerUrl, record.url),
          mlmAdminPassword:
              or(account.mlmAdminPassword, sec('password')),
          mlmStatus: 'deployed',
        );
      case 'SPD':
        return account.copyWith(
          spiderWorkerUrl: or(account.spiderWorkerUrl, record.url),
          spiderPanelToken: or(account.spiderPanelToken, sec('token')),
        );
      case 'NTR':
        return account.copyWith(
          netraWorkerUrl: or(account.netraWorkerUrl, record.url),
          netraSubPath: or(account.netraSubPath, sec('subPath')),
        );
      case 'GZG':
        return account.copyWith(
          gozargahWorkerUrl: or(account.gozargahWorkerUrl, record.url),
          gozargahPanelPath:
              or(account.gozargahPanelPath, sec('panelPath')),
          gozargahSubPath: or(account.gozargahSubPath, sec('subPath')),
          gozargahAdminPassword:
              or(account.gozargahAdminPassword, sec('password')),
        );
      case 'NVA':
        return account.copyWith(
          novaWorkerUrl: or(account.novaWorkerUrl, record.url),
          novaAdminPassword:
              or(account.novaAdminPassword, sec('password')),
        );
      default:
        return account;
    }
  }

  Future<PanelCandidates> fetch(
    CloudAccount account,
    String code,
  ) async {
    switch (code) {
      case 'BPB':
        return _bpb(account);
      case 'EDG':
        return _edg(account);
      case 'NHN':
        return _nahan(account);
      case 'NTR':
        return _netra(account);
      case 'MLM':
        return _mlm(account);
      case 'SPD':
        return _viaPanelFetcher(account, 'SPD', 'Spider');
      case 'GZG':
        return _viaPanelFetcher(account, 'GZG', 'Gozargah');
      case 'NVA':
        return _viaPanelFetcher(account, 'NVA', 'Nova');
      default:
        return PanelCandidates(
          code: code,
          name: arenaPanelName(code),
          links: const [],
          reason: 'Unknown panel.',
        );
    }
  }

  /// MLM via the Config Studio / legacy-panel client (build
  /// 2178, donor `ArenaStudio` + `ArenaPanels.MLM.candidates`).
  /// A throw or an empty list marks the panel OUT with a
  /// plain-words reason — the race never crashes on one panel.
  Future<PanelCandidates> _mlm(CloudAccount account) async {
    account = await _effectiveAccount(account, 'MLM');
    try {
      final got = await _mlmLinks.fetch(account);
      if (got.links.isEmpty) {
        return PanelCandidates(
          code: 'MLM',
          name: 'MLM',
          links: const [],
          reason: got.reason ?? 'No configs came back.',
          detail: got.detail,
          workerBroken: got.workerBroken,
        );
      }
      return PanelCandidates(code: 'MLM', name: 'MLM', links: got.links);
    } catch (_) {
      return const PanelCandidates(
        code: 'MLM',
        name: 'MLM',
        links: [],
        reason: 'Config fetch failed.',
      );
    }
  }

  /// SPD/GZG/NVA via W-A's [PanelConfigFetcher]: the panel's own
  /// fetch (login + users + sub where the donor has them), mapped to
  /// bare URIs. A throw or an empty list marks the panel OUT with a
  /// plain-words reason — the race never crashes on one panel.
  Future<PanelCandidates> _viaPanelFetcher(
    CloudAccount account,
    String code,
    String name,
  ) async {
    account = await _effectiveAccount(account, code);
    // Build 2179: no install record, no fetch — the donor only
    // ever fetches installed panels (its prep installs the rest
    // first), and `_gozargah` / `_nova` / `_spider` throw "not
    // installed" before any I/O. Entering the donor retry loop
    // (4 attempts × 3 s, doubled by the engine's own retry)
    // would stall the whole race ~18 s per missing panel for a
    // fetch that cannot succeed — the sibling's probe caught
    // the race stuck at "Getting configs · 75%" on exactly
    // this. The other panels already fast-OUT the same way
    // (`_bpb` / `_edg` / `_nahan` return when their URL is
    // missing).
    if (!_localReady(account, code)) {
      return PanelCandidates(
        code: code,
        name: name,
        links: const [],
        reason: 'No $name worker on this account.',
      );
    }
    try {
      final pairs = await _panelFetcher.fetchPanelConfigs(account, code);
      final links = pairs.map((p) => p.$2).toList();
      if (links.isEmpty) {
        return PanelCandidates(
          code: code,
          name: name,
          links: const [],
          reason: 'No configs came back.',
        );
      }
      return PanelCandidates(code: code, name: name, links: links);
    } catch (e) {
      // Build 2179 review L-4: the fetcher carries the panel's
      // own HTTP words on the error (`HTTP <status>: <body>`,
      // sanitised) — surface them like the direct fetchers do
      // (`_bpb` / `_nahan` / `_netra`), instead of swallowing a
      // 500 as a bare "Config fetch failed." A 500 marks the
      // worker broken, so the lane offers a redeploy.
      final raw = e is StateError ? e.message : e.toString();
      final m = RegExp(r'^HTTP (\d+)(?:: (.*))?$', dotAll: true)
          .firstMatch(raw.trim());
      final status = m == null ? null : int.tryParse(m.group(1)!);
      final detail = (m?.group(2) ?? '').trim();
      return PanelCandidates(
        code: code,
        name: name,
        links: const [],
        reason: 'Config fetch failed.',
        detail: detail.isEmpty ? null : detail,
        workerBroken:
            status != null && panelHttpIsBrokenWorker(status),
      );
    }
  }

  Future<PanelCandidates> _bpb(CloudAccount account) async {
    const code = 'BPB';
    account = await _effectiveAccount(account, code);
    final workerUrl = account.workerUrl;
    final subPath = account.subPath;
    if (workerUrl == null ||
        workerUrl.isEmpty ||
        subPath == null ||
        subPath.isEmpty) {
      return const PanelCandidates(
        code: code,
        name: 'BPB',
        links: [],
        reason: 'No BPB worker or subscription path on this account.',
      );
    }
    try {
      final url = '${_noTrailingSlash(workerUrl)}/$subPath/sub/raw?app=xray';
      final r = await _http.request(
        'GET',
        Uri.parse(url),
        timeout: const Duration(seconds: 15),
      );
      if (r.status < 200 || r.status >= 300) {
        return PanelCandidates(
          code: code,
          name: 'BPB',
          links: const [],
          reason: 'Subscription answered HTTP ${r.status}.',
          detail: sanitizePanelErrorBody(r.body),
          workerBroken: panelHttpIsBrokenWorker(r.status),
        );
      }
      return PanelCandidates(
        code: code,
        name: 'BPB',
        links: _linksFromBody(r.body),
      );
    } catch (e) {
      return PanelCandidates(
        code: code,
        name: 'BPB',
        links: const [],
        reason: 'Subscription fetch failed.',
      );
    }
  }

  Future<PanelCandidates> _edg(CloudAccount account) async {
    const code = 'EDG';
    account = await _effectiveAccount(account, code);
    final workerUrl = account.edgWorkerUrl;
    final uuid = account.edgUuid;
    if (workerUrl == null ||
        workerUrl.isEmpty ||
        uuid == null ||
        uuid.isEmpty) {
      return const PanelCandidates(
        code: code,
        name: 'Edge',
        links: [],
        reason: 'No Edge worker or UUID on this account.',
      );
    }
    // The KV `config.json` proxy-IP, best-effort (donor
    // `fetchEdgConfigs`); unreadable means no proxyip, never a
    // failed race.
    var proxyIp = '';
    final kvNs = account.edgKvNamespaceId;
    if (kvNs != null && kvNs.isNotEmpty) {
      try {
        final r = await _http.request(
          'GET',
          Uri.parse(
            'https://api.cloudflare.com/client/v4/accounts/'
            '${account.accountId}/storage/kv/namespaces/$kvNs/'
            'values/config.json',
          ),
          headers: headersForAccount(
            authScheme: account.authScheme,
            token: account.token,
            email: account.email,
          ),
          timeout: const Duration(seconds: 15),
        );
        if (r.status >= 200 && r.status < 300) {
          final parsed = jsonDecode(r.body);
          if (parsed is Map<String, dynamic>) {
            final fanDai = parsed['反代'];
            if (fanDai is Map<String, dynamic>) {
              final ip = fanDai['PROXYIP'] as String? ?? '';
              if (ip.isNotEmpty && ip != 'auto') proxyIp = 'proxyip=$ip&';
            }
          }
        }
      } catch (_) {}
    }
    final host = workerUrl
        .replaceFirst('https://', '')
        .replaceFirst('http://', '')
        .replaceAll(RegExp(r'/+$'), '');
    final query = proxyIp.isNotEmpty ? '?${proxyIp}ed=2560' : '?ed=2560';
    final path = Uri.encodeComponent('/$query');
    String link(String address, String remark) =>
        'vless://$uuid@$address:443?encryption=none&security=tls'
        '&sni=$host&type=ws&host=$host&path=$path#$remark';
    return PanelCandidates(
      code: code,
      name: 'Edge',
      links: [
        link(host, 'EDG-Auto'),
        link('104.21.5.155', 'EDG-CF1'),
        link('172.67.13.12', 'EDG-CF2'),
      ],
    );
  }

  Future<PanelCandidates> _nahan(CloudAccount account) async {
    const code = 'NHN';
    account = await _effectiveAccount(account, code);
    final workerUrl = account.nahanWorkerUrl;
    if (workerUrl == null || workerUrl.isEmpty) {
      return const PanelCandidates(
        code: code,
        name: 'Nahan',
        links: [],
        reason: 'No Nahan worker on this account.',
      );
    }
    try {
      final route = account.nahanApiRoute.isEmpty
          ? 'sync'
          : account.nahanApiRoute;
      final url = '${_noTrailingSlash(workerUrl)}/$route?flag=a';
      final r = await _http.request(
        'GET',
        Uri.parse(url),
        timeout: const Duration(seconds: 15),
      );
      if (r.status < 200 || r.status >= 300) {
        return PanelCandidates(
          code: code,
          name: 'Nahan',
          links: const [],
          reason: 'Subscription answered HTTP ${r.status}.',
          detail: sanitizePanelErrorBody(r.body),
          workerBroken: panelHttpIsBrokenWorker(r.status),
        );
      }
      return PanelCandidates(
        code: code,
        name: 'Nahan',
        links: _linksFromBody(r.body),
      );
    } catch (_) {
      return const PanelCandidates(
        code: code,
        name: 'Nahan',
        links: [],
        reason: 'Subscription fetch failed.',
      );
    }
  }

  Future<PanelCandidates> _netra(CloudAccount account) async {
    const code = 'NTR';
    // Build 2179: the URL and the subscription path come from the
    // effective account — local first, registry record second.
    // The 2178 shape read `subPath` from the registry record ONLY,
    // so a Netra deployed in Ember (local fields set) went OUT
    // whenever the registry read failed.
    account = await _effectiveAccount(account, code);
    final url = account.netraWorkerUrl;
    final subPath = account.netraSubPath;
    if (url == null || url.isEmpty || subPath == null || subPath.isEmpty) {
      return const PanelCandidates(
        code: code,
        name: 'Netra',
        links: [],
        reason: 'No Netra worker or subscription path on this account.',
      );
    }
    try {
      final r = await _http.request(
        'GET',
        Uri.parse('${_noTrailingSlash(url)}/$subPath/sub/raw?app=xray'),
        timeout: const Duration(seconds: 15),
      );
      if (r.status < 200 || r.status >= 300) {
        return PanelCandidates(
          code: code,
          name: 'Netra',
          links: const [],
          reason: 'Subscription answered HTTP ${r.status}.',
          detail: sanitizePanelErrorBody(r.body),
          workerBroken: panelHttpIsBrokenWorker(r.status),
        );
      }
      return PanelCandidates(
        code: code,
        name: 'Netra',
        links: _linksFromBody(r.body, base64Optional: true),
      );
    } catch (_) {
      return const PanelCandidates(
        code: code,
        name: 'Netra',
        links: [],
        reason: 'Subscription fetch failed.',
      );
    }
  }

  /// A URL without its trailing slashes.
String _noTrailingSlash(String url) =>
    url.replaceAll(RegExp(r'/+$'), '');

/// A subscription body into links: base64 when it decodes as
  /// one, plain text otherwise; vless:// and trojan:// lines only.
  static List<String> _linksFromBody(
    String body, {
    bool base64Optional = false,
  }) {
    final text = body.trim();
    var decoded = text;
    if (!base64Optional || !text.contains('://')) {
      try {
        var s = text.replaceAll(RegExp(r'\s+'), '');
        s = s.replaceAll('-', '+').replaceAll('_', '/');
        while (s.length % 4 != 0) {
          s += '=';
        }
        decoded = utf8.decode(base64.decode(s));
      } catch (_) {
        if (!base64Optional) return const [];
        decoded = text;
      }
    }
    return decoded
        .split('\n')
        .map((l) => l.trim())
        .where(
          (l) => l.startsWith('vless://') || l.startsWith('trojan://'),
        )
        .toList();
  }
}
