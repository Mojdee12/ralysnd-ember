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

/// What one panel gave the race: its configs, or why it gave none.
class PanelCandidates {
  const PanelCandidates({
    required this.code,
    required this.name,
    required this.links,
    this.reason,
  });

  final String code;
  final String name;
  final List<String> links;

  /// Plain-words reason when [links] is empty.
  final String? reason;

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

  /// The installed panels on [account], in lineup order.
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
    try {
      final got = await _mlmLinks.fetch(account);
      if (got.links.isEmpty) {
        return PanelCandidates(
          code: 'MLM',
          name: 'MLM',
          links: const [],
          reason: got.reason ?? 'No configs came back.',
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
    } catch (_) {
      return PanelCandidates(
        code: code,
        name: name,
        links: const [],
        reason: 'Config fetch failed.',
      );
    }
  }

  Future<PanelCandidates> _bpb(CloudAccount account) async {
    const code = 'BPB';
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
    PanelRecord? record;
    try {
      record = await _registry.live(account, code);
    } catch (_) {
      record = null;
    }
    final url = record?.url ?? account.netraWorkerUrl;
    final subPath = record?.secrets['subPath'];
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
