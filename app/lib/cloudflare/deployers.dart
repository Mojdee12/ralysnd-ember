/// Build 2175 (component 6): the deployers — Dart ports of the
/// donor's panel deployers (scanner/engines/cloud/) and the
/// `CloudManager` deployers (scanner/data/CloudManager.kt).
///
/// Every deployer here reuses component 2's account store
/// ([CloudAccounts]) and the shared [CfWorkers] surface; none of
/// them keeps a second account store. Every deploy needs the owner's
/// Cloudflare account (component 2's in-app flow) — without one the
/// deploy throws, and the UI says so.
///
/// Worker sources: MLM, Nahan, SubGen, Edge Gateway, DNS, EDG,
/// Gemini exit, VPN Gate relay, MLM pool, GST relay and the Tg proxy
/// ship as bundled assets under `assets/cloudflare/`; BPB ships as
/// the bundled `assets/cloudflare/worker.js` (the donor's BPB v5
/// worker, byte-identical to the donor asset). Spider, Nova, Netra
/// and Gozargah are fetched from their GitHub repos at deploy time
/// (the donor does the same — their sources are not bundled), pinned
/// to a commit SHA or a latest-release asset and verified
/// ([GithubFetcher]) — never `main` unpinned.
///
/// Deploy semantics (donor, all deployers): a previous deploy on the
/// same account is found in the panel registry ([PanelRegistry.live])
/// and reused (same script name, same KV/D1, same credentials),
/// never duplicated; a redeploy re-uploads the same script and
/// re-binds the same ids. Each panel has its OWN URL field on the
/// account (BPB keeps the historic `workerUrl`); sharing one field
/// across panels orphaned installs, so it is gone.
library;

import 'dart:convert';
import 'dart:io';
import 'dart:math' show Random;
import 'dart:typed_data';

import 'package:pointycastle/digests/sha256.dart';

import '../cloudflare/cloud_account.dart';
import '../cloudflare/cloud_accounts.dart';
import '../cloudflare/cloudflare_http.dart';
import '../cloudflare/plugin_cloudflare_http.dart';
import '../cloudflare/warp_id_relay.dart' show generateSafeWorkerName;
import 'cf_workers.dart';
import 'panel_registry.dart';

/// What a deploy leaves behind.
class DeployedPanel {
  const DeployedPanel({
    required this.url,
    required this.script,
    this.kvId,
    this.d1Id,
    this.adminPassword,
    this.uuid,
  });

  final String url;
  final String script;
  final String? kvId;
  final String? d1Id;
  final String? adminPassword;
  final String? uuid;
}

/// The response of a plain HTTP call to a deployed panel (the claim
/// steps: Nova `/install/set`, Gozargah login/settings). `setCookie`
/// is the first `Set-Cookie` value's `name=value` part, or ''.
typedef PanelHttpResponse = ({int status, String body, String setCookie});

typedef PanelHttpFunction = Future<PanelHttpResponse> Function(
  String method,
  Uri url, {
  Map<String, String>? headers,
  String? body,
});

Future<PanelHttpResponse> _defaultPanelHttp(
  String method,
  Uri url, {
  Map<String, String>? headers,
  String? body,
}) async {
  final client = HttpClient();
  try {
    final req = await client.openUrl(method, url);
    req.followRedirects = false;
    headers?.forEach(req.headers.set);
    if (body != null) {
      req.headers.contentType = ContentType.json;
      req.write(body);
    }
    final resp = await req.close().timeout(const Duration(seconds: 30));
    final text = await resp.transform(utf8.decoder).join().timeout(const Duration(seconds: 30));
    var cookie = '';
    final raw = resp.headers[HttpHeaders.setCookieHeader];
    if (raw != null && raw.isNotEmpty) {
      cookie = raw.first.split(';').first.trim();
    }
    return (status: resp.statusCode, body: text, setCookie: cookie);
  } finally {
    client.close(force: true);
  }
}

/// SHA-256 of [text], lowercase hex (Nova's `version.json` check).
String sha256Hex(String text) {
  final digest = SHA256Digest();
  final out = digest.process(Uint8List.fromList(utf8.encode(text)));
  return out.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
}

/// GitHub fetches the way the donor's `StoreNet` does them: a commit
/// SHA is resolved first and the file is fetched at that SHA (Spider,
/// Nova), or the latest release's named asset is fetched (Netra,
/// Gozargah). Every fetch is size-capped — an uncapped `main`
/// fetch is never done.
class GithubFetcher {
  // Build 2178: GitHub fetches go through the routed transport too
  // (the Kotlin route tries every resolved address with a split
  // ClientHello) — the donor fetches through its tunnel-aware
  // client (`StoreNet` via `UpdateNet`), and the direct-only
  // default left Gozargah/Spider/Nova/Netra dying on filtered lines
  // before any Cloudflare call ran. The tunnel-proxy half itself is
  // Kotlin-only and stays out of Dart's reach (see the build log).
  GithubFetcher({CloudflareHttp? http}) : _http = http ?? PluginCloudflareHttp();

  final CloudflareHttp _http;

  static const _api = 'https://api.github.com';

  /// One GET, rejecting non-200 and any body over [maxBytes] (donor
  /// `StoreNet.getText`: read at most `maxBytes + 1` bytes, refuse
  /// when there is more).
  Future<String> fetchText(String url, int maxBytes) async {
    final r = await _http.request(
      'GET',
      Uri.parse(url),
      headers: {
        'User-Agent': 'ember-store',
        'Accept': 'application/vnd.github+json, */*',
      },
      timeout: const Duration(seconds: 30),
    );
    if (r.status != 200) {
      throw StateError('Could not fetch $url (HTTP ${r.status}).');
    }
    if (utf8.encode(r.body).length > maxBytes) {
      throw StateError('Response from $url is larger than the $maxBytes-byte cap.');
    }
    return r.body;
  }

  /// The latest commit touching [path] on [branch] (donor
  /// `StoreNet.latestCommit`).
  Future<String> latestCommitSha(
    String owner,
    String repo,
    String branch,
    String path,
  ) async {
    final text = await fetchText(
      '$_api/repos/$owner/$repo/commits?sha=$branch&path=${Uri.encodeComponent(path)}&per_page=1',
      64 * 1024,
    );
    final parsed = jsonDecode(text);
    if (parsed is List && parsed.isNotEmpty) {
      final first = parsed.first;
      if (first is Map<String, dynamic>) {
        final sha = first['sha'] as String?;
        if (sha != null && sha.isNotEmpty) return sha;
      }
    }
    throw StateError('No commits for $owner/$repo $path.');
  }

  /// The latest release's asset named [assetName] (donor
  /// `StoreNet.latestRelease`).
  Future<({String url, int size})> latestReleaseAsset(
    String owner,
    String repo,
    String assetName,
  ) async {
    final text = await fetchText('$_api/repos/$owner/$repo/releases/latest', 1024 * 1024);
    final parsed = jsonDecode(text);
    if (parsed is Map<String, dynamic>) {
      final assets = parsed['assets'];
      if (assets is List) {
        for (final a in assets) {
          if (a is Map<String, dynamic> && a['name'] == assetName) {
            final url = a['browser_download_url'] as String?;
            if (url != null && url.isNotEmpty) {
              return (url: url, size: (a['size'] as num?)?.toInt() ?? 0);
            }
          }
        }
      }
    }
    throw StateError("The latest $owner/$repo release has no $assetName.");
  }

  /// [path] at its latest commit's SHA (donor Spider/Nova `code()`).
  Future<String> fetchPinned(
    String owner,
    String repo,
    String path, {
    String branch = 'main',
    required int maxBytes,
  }) async {
    final sha = await latestCommitSha(owner, repo, branch, path);
    return fetchText(
      'https://raw.githubusercontent.com/$owner/$repo/$sha/$path',
      maxBytes,
    );
  }

  /// The latest release's asset named [assetName] (donor Netra/
  /// Gozargah `code()`).
  Future<String> fetchReleaseAsset(
    String owner,
    String repo,
    String assetName, {
    required int maxBytes,
  }) async {
    final asset = await latestReleaseAsset(owner, repo, assetName);
    return fetchText(asset.url, maxBytes);
  }
}

/// What a deployer needs: the account, the shared workers surface,
/// the panel registry, a way to persist the account, and a way to
/// read a bundled asset (rootBundle in the app, a fake in tests).
class DeployerContext {
  DeployerContext({
    required this.account,
    required this.saveAccount,
    CfWorkers? workers,
    PanelRegistry? registry,
    CloudflareHttp? http,
    GithubFetcher? github,
    this.loadAsset,
    PanelHttpFunction? panelHttp,
    this.claimRetryDelay = const Duration(seconds: 3),
  })  : http = http ?? PluginCloudflareHttp(),
        workers = workers ?? CfWorkers(http: http),
        github = github ?? GithubFetcher(http: http),
        panelHttp = panelHttp ?? _defaultPanelHttp,
        // Build 2175 fix C (sibling-fallout repair, not a finding):
        // `registry` is final, so it must be initialised in the
        // initializer list — the constructor body assignment did
        // not compile. The registry shares the context's workers
        // surface (or builds its own from the same http, exactly
        // as the body assignment did through the defaulted field).
        registry =
            registry ?? PanelRegistry(workers: workers, http: http);

  final CloudAccount account;
  final Future<void> Function(CloudAccount account) saveAccount;
  final CfWorkers workers;
  final PanelRegistry registry;
  final CloudflareHttp http;
  final GithubFetcher github;
  final Future<String> Function(String path)? loadAsset;
  final PanelHttpFunction panelHttp;

  /// Delay between claim retries (Nova `/install/set`, Gozargah
  /// login): 3 s in the app, zero in tests.
  final Duration claimRetryDelay;

  Future<String> asset(String path) async {
    final load = loadAsset;
    if (load == null) throw StateError('no asset loader for $path');
    return load(path);
  }

  Future<String> workerUrl(String script) async {
    final sub = await workers.subdomain(account);
    return 'https://$script.$sub.workers.dev';
  }

  /// The worker's URL, creating the account's workers.dev subdomain
  /// first when it has none — what the donor does for the MLM,
  /// Nahan, BPB, Edge, SubGen, DNS and Edge Gateway deploys (each
  /// creates the subdomain inline, or through
  /// `CfWorkers.ensureSubdomain`). The panels that go through the
  /// donor's `CfWorkers.subdomain` (Spider, Nova, Netra, Gozargah)
  /// and the Relay/Gemini/Pool deploys (the donor returns
  /// `ERR_ACCOUNT_HAS_SUBDOMAIN` there) keep [workerUrl]'s throw.
  Future<String> ensureWorkerUrl(String script) async {
    final sub = await workers.ensureSubdomain(account);
    return 'https://$script.$sub.workers.dev';
  }

  /// A plain HTTP call to a deployed panel (claim steps only — the
  /// Cloudflare API goes through [workers]/[http]).
  Future<PanelHttpResponse> callPanel(
    String method,
    String url, {
    Map<String, String>? headers,
    String? body,
  }) =>
      panelHttp(method, Uri.parse(url), headers: headers, body: body);
}

String _randomHex(int bytes) {
  final rnd = Random.secure();
  return List.generate(bytes, (_) => rnd.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
}

String _randomUuid() {
  final rnd = Random.secure();
  String h(int n) => List.generate(n, (_) => rnd.nextInt(16).toRadixString(16)).join();
  return '${h(8)}-${h(4)}-4${h(3)}-${'89ab'[rnd.nextInt(4)]}${h(3)}-${h(12)}';
}

/// The donor `AdminPassword` alphabet: 24 random chars, no lookalike
/// `l`, `I`, `O`, `0`, `1`. Used for the MLM admin password and the
/// Nova panel password (donor `AdminPassword.ensure` / Nova `random`).
String _randomAdminPassword() {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  final rnd = Random.secure();
  return List.generate(24, (_) => abc[rnd.nextInt(abc.length)]).join();
}

/// Random lowercase alphanumeric (Netra `random`, Gozargah `random`
/// without its `g` prefix).
String _randomLowerAlnum(int n) {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  final rnd = Random.secure();
  return List.generate(n, (_) => abc[rnd.nextInt(abc.length)]).join();
}

/// Create the D1 database [name], or — when Cloudflare refuses
/// because the account is at its 10-database free cap — the donor's
/// message naming the databases that use the cap
/// (`MlmDeployer`/`NahanDeployer`: "Your Cloudflare account has
/// reached its D1 database limit … Delete one you don't need at
/// dash.cloudflare.com -> Workers & Pages -> D1, then try deploying
/// again."), instead of the bare create error. Any other failure is
/// rethrown unchanged.
Future<String> _d1WithQuotaGuidance(
  DeployerContext ctx,
  String name,
  String ownerLabel,
) async {
  try {
    return await ctx.workers.d1(ctx.account, name);
  } on StateError catch (e) {
    final msg = e.message.toLowerCase();
    if (msg.contains('system limit reached') ||
        msg.contains('databases per account')) {
      final names = await ctx.workers.d1Names(ctx.account);
      throw StateError(
        // Build 2178 (review L2): "none of the existing ones
        // belong to $ownerLabel" is the donor's own assertion
        // (`MlmDeployer.kt:179-182`) — quoted verbatim, not a
        // verified fact; the list below lets the owner judge.
        "Your Cloudflare account has reached its D1 database limit (max 10 on the Free plan), and none of the existing ones belong to $ownerLabel, so a new one can't be created.\n\n"
        "Existing databases on this account:\n${names.map((n) => '- $n').join('\n')}\n\n"
        'Delete one you don\'t need at dash.cloudflare.com -> Workers & Pages -> D1, then try deploying again.',
      );
    }
    rethrow;
  }
}

/// The shared deploy shape: find the previous deploy in the registry
/// (same panel code), or make a fresh one; upload; enable; record.
abstract class PanelDeployer {
  String get engine;
  String get scriptSuffix;
  int get version;
  String get urlField;

  /// The donor `PanelRegistry` code, or null when the donor never
  /// publishes this panel to the registry (DNS, relay, pool, Gemini
  /// exit, SubGen, Edge Gateway).
  String? get registryCode => null;

  String scriptName(CloudAccount account) {
    final prev = CloudAccount.scriptNameFor(PanelBuild.workerUrl(account, engine));
    if (prev != null && prev.isNotEmpty) return prev;
    return '${generateSafeWorkerName()}$scriptSuffix';
  }

  Future<DeployedPanel> deploy(DeployerContext ctx);

  /// The account's live install of [code], or null (failures read as
  /// "none" — the deploy then goes on as a fresh install).
  Future<PanelRecord?> _live(DeployerContext ctx, String code) =>
      ctx.registry.live(ctx.account, code);

  Future<DeployedPanel> _finish(
    DeployerContext ctx,
    CloudAccount account,
    String script,
    String url, {
    String? kvId,
    String? d1Id,
    String? adminPassword,
    String? uuid,
    Map<String, String> secrets = const {},
    CloudAccount Function(CloudAccount a)? stamp,
  }) async {
    final code = registryCode;
    if (code != null) {
      await ctx.registry.publish(
        account,
        PanelRecord(
          code: code,
          script: script,
          url: url,
          kvId: kvId,
          d1Id: d1Id,
          secrets: secrets,
          at: DateTime.now().millisecondsSinceEpoch,
        ),
      );
    }
    var next = account;
    next = PanelSync.withField(next, urlField, url);
    if (stamp != null) next = stamp(next);
    await ctx.saveAccount(next);
    return DeployedPanel(
      url: url,
      script: script,
      kvId: kvId,
      d1Id: d1Id,
      adminPassword: adminPassword,
      uuid: uuid,
    );
  }
}

/// MLM panel (bundled `mlm_worker.js`, build 24, D1 schema 19).
///
/// Donor `MlmDeployer.kt:218-248`: D1 `DB`, plain_text
/// `ADMIN_PASSWORD` (donor `AdminPassword.ensure`: reuse the
/// account's unless blank or `admin`, else a fresh random 24), the
/// `SESSIONS` Durable Object (`SessionDO`, migration tag `v1`) —
/// "Build 23's XHTTP needs the SESSIONS Durable Object" — tried as
/// create, then binding-only, then replay, then without the object;
/// compat `2024-03-03`. No `DEBUG` binding (donor: it made the
/// engine write a database row per request).
class MlmPanelDeployer extends PanelDeployer {
  @override
  String get engine => 'MLM';
  @override
  String get scriptSuffix => '-mlm';
  @override
  int get version => PanelBuild.mlm;
  @override
  String get urlField => 'mlmWorkerUrl';
  @override
  String? get registryCode => 'MLM';

  static const String sessionsClass = 'SessionDO';
  static const String sessionsTag = 'v1';

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    var account = ctx.account;
    if (account.isStudioManaged) {
      // Donor `MlmDeployer`: a Studio-managed account deploys through
      // Config Studio's installer — uploading this short binding list
      // would drop Studio's route, key and device-limit object.
      throw StateError(
        'This MLM panel is managed by Config Studio; deploy it from Studio, not here.',
      );
    }
    final live = await _live(ctx, 'MLM');
    if (live != null) {
      account = account.copyWith(
        mlmWorkerUrl: live.url,
        mlmDbId: live.d1Id,
        mlmAdminPassword: live.secrets['password'],
      );
    }
    final script = scriptName(account);
    final code = await ctx.asset('assets/cloudflare/mlm_worker.js');
    // Build 2178: the created name carries the `mlm_db_` prefix the
    // lookup above searches (donor `MlmDeployer`: `mlm_db_ + UUID(6)`)
    // — the old `$script-db` name never matched the prefix, so every
    // failed deploy orphaned a database and walked the account to
    // its 10-D1 free cap, after which no D1 deploy could succeed.
    final dbId = account.mlmDbId ??
        await ctx.workers.d1IdByNamePrefix(account, 'mlm_db_') ??
        await _d1WithQuotaGuidance(ctx, 'mlm_db_${_randomHex(3)}', 'Ralysnd');
    final cur = account.mlmAdminPassword;
    final admin = (cur != null && cur.isNotEmpty && cur != 'admin')
        ? cur
        : _randomAdminPassword();
    final baseBindings = [
      CfWorkers.d1Binding('DB', dbId),
      CfWorkers.plainTextBinding('ADMIN_PASSWORD', admin),
    ];
    final doBinding = CfWorkers.doBinding('SESSIONS', sessionsClass);
    const create = {
      'new_tag': sessionsTag,
      'new_sqlite_classes': [sessionsClass],
    };
    const replay = {'old_tag': sessionsTag, 'new_tag': sessionsTag};
    var uploaded = false;
    for (final migration in <Map<String, dynamic>?>{create, null, replay}) {
      try {
        await ctx.workers.upload(
          account,
          script,
          code,
          [...baseBindings, doBinding],
          compatibilityDate: '2024-03-03',
          migrations: migration,
        );
        uploaded = true;
        break;
      } on CloudflareApiException {
        continue;
      }
    }
    if (!uploaded) {
      // A panel that deploys without XHTTP still beats a panel that
      // does not deploy (donor `MlmDeployer` fallback).
      await ctx.workers.upload(
        account,
        script,
        code,
        baseBindings,
        compatibilityDate: '2024-03-03',
      );
    }
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.ensureWorkerUrl(script);
    return _finish(ctx, account, script, url,
        d1Id: dbId,
        adminPassword: admin,
        secrets: {'password': admin},
        stamp: (a) => a.copyWith(
            mlmVersion: version,
            mlmDbId: dbId,
            mlmAdminPassword: admin,
            mlmStatus: 'deployed'));
  }
}

/// Nahan panel (bundled `nahan_worker.js`, build 2, D1).
///
/// Donor `NahanDeployer.kt:190-198`: D1 binding named `IOT_DB`, NO
/// `MASTER_KEY` binding (the key is app-side: the account's, else
/// the panel default `admin`; the route defaults to `sync`), compat
/// `2024-03-03`.
class NahanPanelDeployer extends PanelDeployer {
  @override
  String get engine => 'NHN';
  @override
  String get scriptSuffix => '-nhn';
  @override
  int get version => PanelBuild.nahan;
  @override
  String get urlField => 'nahanWorkerUrl';
  @override
  String? get registryCode => 'NHN';

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    var account = ctx.account;
    final live = await _live(ctx, 'NHN');
    if (live != null) {
      account = account.copyWith(
        nahanWorkerUrl: live.url,
        nahanDbId: live.d1Id,
        nahanMasterKey: live.secrets['masterKey'],
        nahanApiRoute: live.secrets['apiRoute'],
      );
    }
    final script = scriptName(account);
    final code = await ctx.asset('assets/cloudflare/nahan_worker.js');
    // Build 2178: the created name carries the `nhn_db_` prefix the
    // lookup above searches (donor `NahanDeployer`: `nhn_db_ + UUID(6)`)
    // — the old `$script-db` name never matched it, so every failed
    // Nahan deploy orphaned a database and walked the account to its
    // 10-D1 free cap, after which Nahan could never deploy again.
    final dbId = account.nahanDbId ??
        await ctx.workers.d1IdByNamePrefix(account, 'nhn_db_') ??
        await _d1WithQuotaGuidance(ctx, 'nhn_db_${_randomHex(3)}', 'Nahan');
    await ctx.workers.upload(
      account,
      script,
      code,
      [CfWorkers.d1Binding('IOT_DB', dbId)],
      compatibilityDate: '2024-03-03',
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.ensureWorkerUrl(script);
    final masterKey =
        (account.nahanMasterKey?.isNotEmpty ?? false) ? account.nahanMasterKey! : 'admin';
    final apiRoute = account.nahanApiRoute.isNotEmpty ? account.nahanApiRoute : 'sync';
    return _finish(ctx, account, script, url,
        d1Id: dbId,
        adminPassword: masterKey,
        secrets: {'masterKey': masterKey, 'apiRoute': apiRoute},
        stamp: (a) => a.copyWith(
            nahanVersion: version,
            nahanDbId: dbId,
            nahanMasterKey: masterKey,
            nahanApiRoute: apiRoute,
            nahanStatus: 'deployed'));
  }
}

/// SubGen panel (bundled `sub_worker.js`).
///
/// Donor `SubGenDeployer.kt:190-198`: KV binding `kv`, compat
/// `2024-03-03`, `main_module` `sub_worker.js`, KV namespace titled
/// `subgen_kv`, and a FRESH script name on every deploy
/// (`sub-generator-` + 6 chars — the donor never reuses one).
class SubGenPanelDeployer extends PanelDeployer {
  @override
  String get engine => 'SUBGEN';
  @override
  String get scriptSuffix => '';
  @override
  int get version => PanelBuild.subgen;
  @override
  String get urlField => 'subgenWorkerUrl';

  @override
  String scriptName(CloudAccount account) =>
      'sub-generator-${_randomHex(3)}';

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    final account = ctx.account;
    final script = scriptName(account);
    final code = await ctx.asset('assets/cloudflare/sub_worker.js');
    final kvId = await ctx.workers.kv(account, 'subgen_kv');
    await ctx.workers.upload(
      account,
      script,
      code,
      [CfWorkers.kvBinding('kv', kvId)],
      compatibilityDate: '2024-03-03',
      mainModule: 'sub_worker.js',
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.ensureWorkerUrl(script);
    return _finish(ctx, account, script, url,
        kvId: kvId,
        stamp: (a) => a.copyWith(subgenVersion: version, subgenKvId: kvId));
  }
}

/// Edge Gateway: the central Worker, seven modules under
/// `assets/cloudflare/edge_gateway/` (`worker.js` is the entry).
///
/// Donor `edge_gateway/config.js:4`: `UUID` is REQUIRED
/// (`secret_text`) — without a valid one the Worker is not a relay
/// at all. The UUID is generated once per install and kept on the
/// account, so a redeploy keeps the same users.
class EdgeGatewayDeployer extends PanelDeployer {
  @override
  String get engine => 'EDG-GW';
  @override
  String get scriptSuffix => '-gw';
  @override
  int get version => PanelBuild.edgeGateway;
  @override
  String get urlField => 'edgeGatewayWorkerUrl';

  static const List<String> modules = [
    'worker.js',
    'gateway.js',
    'session.js',
    'vless.js',
    'config.js',
    'dns.js',
    'bytes.js',
  ];

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    final account = ctx.account;
    final script = scriptName(account);
    final uuid = (account.edgeGatewayUuid?.isNotEmpty ?? false)
        ? account.edgeGatewayUuid!
        : _randomUuid();
    final files = <(String, String)>[];
    for (final m in modules) {
      files.add((m, await ctx.asset('assets/cloudflare/edge_gateway/$m')));
    }
    await ctx.workers.uploadModules(
      account,
      script,
      'worker.js',
      files,
      [CfWorkers.secretBinding('UUID', uuid)],
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.ensureWorkerUrl(script);
    return _finish(ctx, account, script, url,
        uuid: uuid,
        stamp: (a) => a.copyWith(
            edgeGatewayVersion: version, edgeGatewayUuid: uuid));
  }
}

/// Spider panel — source fetched from GitHub at deploy time
/// (`amirh00sain/SpiderPanel`, `worker/worker.js`); KV title
/// `$script-db`.
///
/// Donor `SpiderPanel.kt:116-117,182-210`: the file is fetched at the
/// latest commit SHA (cap 4 MB), checked with `looksLikeSpider`,
/// injected with `PANEL_TOKEN` / `PANEL_DOMAIN` / `WORKER_DOMAIN`
/// (JSON-quoted, as `const NAME = <value>;` placeholders), KV binding
/// `SPIDER_KV`, compat `2024-09-23`. The token is generated once per
/// install and kept (registry + account), never regenerated.
class SpiderPanelDeployer extends PanelDeployer {
  @override
  String get engine => 'SPIDER';
  @override
  String get scriptSuffix => '-spd';
  @override
  int get version => PanelBuild.spider;
  @override
  String get urlField => 'spiderWorkerUrl';
  @override
  String? get registryCode => 'SPD';

  static const String repoOwner = 'amirh00sain';
  static const String repoName = 'SpiderPanel';
  static const String repoPath = 'worker/worker.js';
  static const int maxBytes = 4 * 1024 * 1024;

  static bool looksLikeSpider(String code) =>
      code.contains('SpiderPanel') &&
      code.contains('SPIDER_KV') &&
      code.contains('/panel/config');

  /// Fill the `__PANEL_TOKEN__` / `__PANEL_DOMAIN__` /
  /// `__WORKER_DOMAIN__` placeholders (donor `SpiderPanel.inject`).
  static String injectSpiderCode(String template, String token, String host) {
    var out = template;
    final values = {
      'PANEL_TOKEN': jsonEncode(token),
      'PANEL_DOMAIN': jsonEncode('mlmvpn-app'),
      'WORKER_DOMAIN': jsonEncode(host),
    };
    for (final e in values.entries) {
      final placeholder = '__${e.key}__';
      if (!out.contains(placeholder)) {
        throw StateError(
          "Spider's new code no longer has a place for ${e.key} — not installed.",
        );
      }
      out = out.replaceAll(placeholder, e.value);
    }
    return out;
  }

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    var account = ctx.account;
    final live = await _live(ctx, 'SPD');
    if (live != null) {
      account = account.copyWith(
        spiderWorkerUrl: live.url,
        spiderPanelToken: live.secrets['token'],
        spiderKvId: live.kvId,
      );
    }
    final script = scriptName(account);
    final token = (account.spiderPanelToken?.isNotEmpty ?? false)
        ? account.spiderPanelToken!
        : _randomHex(24);
    final sub = await ctx.workers.subdomain(account);
    final host = '$script.$sub.workers.dev';
    final template = await ctx.github.fetchPinned(
      repoOwner,
      repoName,
      repoPath,
      maxBytes: maxBytes,
    );
    if (!looksLikeSpider(template)) {
      throw StateError("The code received is not Spider's Worker.");
    }
    final code = injectSpiderCode(template, token, host);
    final kvId = account.spiderKvId ?? await ctx.workers.kv(account, '$script-db');
    await ctx.workers.upload(
      account,
      script,
      code,
      [CfWorkers.kvBinding('SPIDER_KV', kvId)],
      compatibilityDate: '2024-09-23',
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = 'https://$host';
    return _finish(ctx, account, script, url,
        kvId: kvId,
        secrets: {'token': token},
        stamp: (a) => a.copyWith(
            spiderVersion: version,
            spiderPanelToken: token,
            spiderKvId: kvId));
  }
}

/// Nova panel — source fetched from GitHub at deploy time
/// (`IRNova/Nova-Proxy`, `worker.js`).
///
/// Donor `NovaPanel.kt:84-92,125-…`: the file is fetched at the
/// latest commit SHA (cap 8 MB) and verified against the SHA-256 the
/// same commit publishes in `version.json` (`worker_sha256`) — a
/// mismatch is refused, never deployed. Bindings: D1 `DB`, KV `KV`,
/// `nodejs_compat`, compat `2026-07-30`. A fresh deploy has no admin
/// password and `/install` is public, so the app sets a random one
/// IMMEDIATELY with `POST /install/set {password}` (up to 8 tries
/// while the new workers.dev name starts answering); a redeploy
/// keeps the password and never re-claims.
class NovaPanelDeployer extends PanelDeployer {
  @override
  String get engine => 'NOVA';
  @override
  String get scriptSuffix => '-nva';
  @override
  int get version => PanelBuild.nova;
  @override
  String get urlField => 'novaWorkerUrl';
  @override
  String? get registryCode => 'NVA';

  static const String repoOwner = 'IRNova';
  static const String repoName = 'Nova-Proxy';
  static const String repoPath = 'worker.js';
  static const int maxBytes = 8 * 1024 * 1024;
  static const String compatDate = '2026-07-30';

  static bool looksLikeNova(String code) =>
      code.contains('IRNova') &&
      code.contains('/install/set') &&
      code.contains('admin/sub-content');

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    var account = ctx.account;
    final live = await _live(ctx, 'NVA');
    if (live != null) {
      account = account.copyWith(
        novaWorkerUrl: live.url,
        novaAdminPassword: live.secrets['password'],
        novaDbId: live.d1Id,
        novaKvId: live.kvId,
      );
    }
    final prev = (account.novaWorkerUrl?.isNotEmpty ?? false) &&
        (account.novaAdminPassword?.isNotEmpty ?? false);
    final script = scriptName(account);
    final sub = await ctx.workers.subdomain(account);
    final url = 'https://$script.$sub.workers.dev';
    final code = await ctx.github.fetchPinned(
      repoOwner,
      repoName,
      repoPath,
      maxBytes: maxBytes,
    );
    if (!looksLikeNova(code)) {
      throw StateError('The code received is not Nova.');
    }
    final want = await _novaWantSha(ctx);
    if (want.isNotEmpty && want.toLowerCase() != sha256Hex(code)) {
      throw StateError(
        "Nova's code does not match the developer's own SHA-256; not installed.",
      );
    }
    final d1 = account.novaDbId ??
        await _d1WithQuotaGuidance(ctx, '$script-db', 'Nova');
    final kv = account.novaKvId ?? await ctx.workers.kv(account, '$script-kv');
    await ctx.workers.upload(
      account,
      script,
      code,
      [CfWorkers.d1Binding('DB', d1), CfWorkers.kvBinding('KV', kv)],
      flags: const ['nodejs_compat'],
      compatibilityDate: compatDate,
    );
    await ctx.workers.enableWorkersDev(account, script);
    final String password;
    if (prev) {
      password = account.novaAdminPassword!;
    } else {
      password = _randomAdminPassword();
      var claimed = false;
      var lastError = '';
      for (var attempt = 0; attempt < 8 && !claimed; attempt++) {
        if (attempt > 0) await Future.delayed(ctx.claimRetryDelay);
        try {
          final r = await ctx.callPanel(
            'POST',
            '$url/install/set',
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'password': password}),
          );
          final o = _jsonObject(r.body);
          if (r.status >= 200 &&
              r.status < 300 &&
              o?['success'] == true) {
            claimed = true;
          } else {
            lastError = _errorOf(o, r.status);
            if (lastError == 'already_configured') break;
          }
        } catch (e) {
          lastError = e.toString();
        }
      }
      if (!claimed) {
        throw StateError(
          'Nova did not take a password after the install ($lastError)',
        );
      }
    }
    return _finish(ctx, account, script, url,
        kvId: kv,
        d1Id: d1,
        adminPassword: password,
        secrets: {'password': password},
        stamp: (a) => a.copyWith(
            novaVersion: version,
            novaAdminPassword: password,
            novaDbId: d1,
            novaKvId: kv));
  }

  /// The `worker_sha256` the same commit publishes in `version.json`,
  /// or '' when the manifest is missing/unreadable (donor: the check
  /// is then skipped, not failed).
  Future<String> _novaWantSha(DeployerContext ctx) async {
    try {
      final text = await ctx.github.fetchPinned(
        repoOwner,
        repoName,
        'version.json',
        maxBytes: 64 * 1024,
      );
      final parsed = jsonDecode(text);
      if (parsed is Map<String, dynamic>) {
        return (parsed['worker_sha256'] as String?) ?? '';
      }
    } catch (_) {}
    return '';
  }
}

Map<String, dynamic>? _jsonObject(String body) {
  try {
    final parsed = jsonDecode(body);
    if (parsed is Map<String, dynamic>) return parsed;
  } catch (_) {}
  return null;
}

String _errorOf(Map<String, dynamic>? o, int status) {
  final e = o?['error'];
  if (e is String && e.isNotEmpty) return e;
  return 'HTTP $status';
}

/// Netra panel — source fetched from GitHub at deploy time
/// (`netrair/netra-panel`, latest release asset `worker.js`).
///
/// Donor `NetraPanel.kt:90-133`: latest-RELEASE asset (cap 8 MB),
/// `looksLikeNetra`, KV binding `kv` + secrets `UUID` / `TR_PASS` /
/// `SUB_PATH` (random, never the shipped defaults), `nodejs_compat`.
/// A redeploy replaces the code only; the secrets and KV stay.
class NetraPanelDeployer extends PanelDeployer {
  @override
  String get engine => 'NETRA';
  @override
  String get scriptSuffix => '-ntr';
  @override
  int get version => PanelBuild.netra;
  @override
  String get urlField => 'netraWorkerUrl';
  @override
  String? get registryCode => 'NTR';

  static const String repoOwner = 'netrair';
  static const String repoName = 'netra-panel';
  static const String releaseAsset = 'worker.js';
  static const int maxBytes = 8 * 1024 * 1024;

  static bool looksLikeNetra(String code) =>
      code.contains('_project_:"Netra"') && code.contains('SOURCE_CONTENT');

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    var account = ctx.account;
    final live = await _live(ctx, 'NTR');
    if (live != null) {
      account = account.copyWith(
        netraWorkerUrl: live.url,
        netraUuid: live.secrets['uuid'],
        netraTrPass: live.secrets['trPass'],
        netraSubPath: live.secrets['subPath'],
        netraKvId: live.kvId,
      );
    }
    final script = scriptName(account);
    final uuid = (account.netraUuid?.isNotEmpty ?? false)
        ? account.netraUuid!
        : _randomUuid();
    final trPass = (account.netraTrPass?.isNotEmpty ?? false)
        ? account.netraTrPass!
        : _randomLowerAlnum(16);
    final subPath = (account.netraSubPath?.isNotEmpty ?? false)
        ? account.netraSubPath!
        : _randomLowerAlnum(12);
    final code = await ctx.github.fetchReleaseAsset(
      repoOwner,
      repoName,
      releaseAsset,
      maxBytes: maxBytes,
    );
    if (!looksLikeNetra(code)) {
      throw StateError('The code received is not Netra.');
    }
    final kvId = account.netraKvId ?? await ctx.workers.kv(account, '$script-kv');
    await ctx.workers.upload(
      account,
      script,
      code,
      [
        CfWorkers.kvBinding('kv', kvId),
        CfWorkers.secretBinding('UUID', uuid),
        CfWorkers.secretBinding('TR_PASS', trPass),
        CfWorkers.secretBinding('SUB_PATH', subPath),
      ],
      flags: const ['nodejs_compat'],
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.workerUrl(script);
    return _finish(ctx, account, script, url,
        kvId: kvId,
        uuid: uuid,
        secrets: {'uuid': uuid, 'trPass': trPass, 'subPath': subPath},
        stamp: (a) => a.copyWith(
            netraVersion: version,
            netraUuid: uuid,
            netraTrPass: trPass,
            netraSubPath: subPath,
            netraKvId: kvId));
  }
}

/// Gozargah panel — source fetched from GitHub at deploy time
/// (`panelgozargah/gozargah`, latest release asset
/// `gozargah-worker.js`).
///
/// Donor `GozargahPanel.kt:82,119-…`: latest-RELEASE asset (cap
/// 8 MB), `looksLikeGozargah`, D1 binding `GZ_DB`, compat
/// `2025-01-15`. A fresh deploy answers at the shipped defaults
/// (panel `gozargah`, password `admin`, subscriptions under `sub`),
/// so the app logs in with those and immediately replaces all three
/// with random values it keeps (login retried up to 6 times while the
/// new workers.dev name starts answering). A panel already on its own
/// values is left alone.
class GozargahPanelDeployer extends PanelDeployer {
  @override
  String get engine => 'GOZARGAH';
  @override
  String get scriptSuffix => '-gzg';
  @override
  int get version => PanelBuild.gozargah;
  @override
  String get urlField => 'gozargahWorkerUrl';
  @override
  String? get registryCode => 'GZG';

  static const String repoOwner = 'panelgozargah';
  static const String repoName = 'gozargah';
  static const String releaseAsset = 'gozargah-worker.js';
  static const int maxBytes = 8 * 1024 * 1024;
  static const String defaultPanel = 'gozargah';
  static const String defaultPassword = 'admin';
  static const String defaultSub = 'sub';

  static bool looksLikeGozargah(String code) =>
      code.contains('GZ_DB') && code.contains('gozargah');

  /// Donor `GozargahPanel.random`: `g` + lowercase alphanumerics.
  static String randomGozargah(int n) => 'g${_randomLowerAlnum(n - 1)}';

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    var account = ctx.account;
    final live = await _live(ctx, 'GZG');
    if (live != null) {
      account = account.copyWith(
        gozargahWorkerUrl: live.url,
        gozargahPanelPath: live.secrets['panelPath'],
        gozargahSubPath: live.secrets['subPath'],
        gozargahAdminPassword: live.secrets['password'],
        gozargahDbId: live.d1Id,
      );
    }
    final script = scriptName(account);
    final sub = await ctx.workers.subdomain(account);
    final url = 'https://$script.$sub.workers.dev';
    final code = await ctx.github.fetchReleaseAsset(
      repoOwner,
      repoName,
      releaseAsset,
      maxBytes: maxBytes,
    );
    if (!looksLikeGozargah(code)) {
      throw StateError('The code received is not Gozargah.');
    }
    final d1 = account.gozargahDbId ??
        await _d1WithQuotaGuidance(ctx, '$script-db', 'Gozargah');
    await ctx.workers.upload(
      account,
      script,
      code,
      [CfWorkers.d1Binding('GZ_DB', d1)],
      compatibilityDate: '2025-01-15',
    );
    await ctx.workers.enableWorkersDev(account, script);
    final secured = (account.gozargahAdminPassword?.isNotEmpty ?? false) &&
        account.gozargahAdminPassword != defaultPassword;
    final String panelPath;
    final String subPath;
    final String password;
    if (secured) {
      panelPath = (account.gozargahPanelPath?.isNotEmpty ?? false)
          ? account.gozargahPanelPath!
          : defaultPanel;
      subPath = (account.gozargahSubPath?.isNotEmpty ?? false)
          ? account.gozargahSubPath!
          : defaultSub;
      password = account.gozargahAdminPassword!;
    } else {
      panelPath = randomGozargah(12);
      subPath = randomGozargah(10);
      password = randomGozargah(20);
      String? cookie;
      var lastError = '';
      for (var attempt = 0; attempt < 6 && cookie == null; attempt++) {
        if (attempt > 0) await Future.delayed(ctx.claimRetryDelay);
        try {
          final r = await ctx.callPanel(
            'POST',
            '$url/$defaultPanel/api/login',
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'password': defaultPassword}),
          );
          if (r.status >= 200 && r.status < 300 && r.setCookie.isNotEmpty) {
            cookie = r.setCookie;
          } else {
            lastError = 'HTTP ${r.status}';
          }
        } catch (e) {
          lastError = e.toString();
        }
      }
      if (cookie == null) {
        throw StateError(
          'Gozargah did not answer after the install. ($lastError)',
        );
      }
      final r = await ctx.callPanel(
        'POST',
        '$url/$defaultPanel/api/settings',
        headers: {'Content-Type': 'application/json', 'Cookie': cookie},
        body: jsonEncode({
          'newPassword': password,
          'panelPath': panelPath,
          'subPath': subPath,
        }),
      );
      if (r.status < 200 || r.status >= 300) {
        throw StateError(
          'Could not secure the Gozargah panel (HTTP ${r.status}).',
        );
      }
    }
    return _finish(ctx, account, script, url,
        d1Id: d1,
        adminPassword: password,
        secrets: {
          'panelPath': panelPath,
          'subPath': subPath,
          'password': password,
        },
        stamp: (a) => a.copyWith(
            gozargahVersion: version,
            gozargahPanelPath: panelPath,
            gozargahSubPath: subPath,
            gozargahAdminPassword: password,
            gozargahDbId: d1));
  }
}

/// BPB panel (CloudManager deployer, build 2): the BPB worker with a
/// KV namespace, a UUID and a Trojan password.
///
/// Donor `CloudManager.kt:1280,1296-1335`: the bundled BPB v5
/// `worker.js` (NOT the EDG worker), with `EMBEDED_SETTINGS`
/// prepended — `accID`, `accEmail` (lowercase), `apiToken`, `vlUUID`,
/// `trPass`, `securePath`, `proxyIpMode: proxyip`, `proxyIPs:
/// [bpb.yousef.isegaro.com]`, `prefixes: []`, `fallback: ''`,
/// `dohUrl: ''`, `mainDomain` — and ONLY the KV binding named `kv`
/// under the `nodejs_compat` flag, compat `2024-09-23`. v5 THROWS on
/// `UUID`/`TR_PASS` bindings, so none are sent. The panel password
/// is set to `Admin123!` in KV (`values/pwd`) after the upload. A
/// redeploy reuses the registry's UUID/password/path and the `mlmvpn`
/// KV namespace, so the configs handed out keep working.
class BpbDeployer extends PanelDeployer {
  @override
  String get engine => 'BPB';
  @override
  String get scriptSuffix => '-bpb';
  @override
  int get version => PanelBuild.bpb;
  @override
  String get urlField => 'workerUrl';
  @override
  String? get registryCode => 'BPB';

  static const String panelPassword = 'Admin123!';

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    var account = ctx.account;
    final live = await _live(ctx, 'BPB');
    if (live != null) {
      account = account.copyWith(
        workerUrl: live.url,
        uuid: live.secrets['uuid'],
        trPass: live.secrets['trPass'],
        subPath: live.secrets['subPath'],
        kvNamespaceId: live.kvId,
      );
    }
    final script = scriptName(account);
    // Build 2178: the subdomain is created when the account has
    // none (donor `CloudManager.deployWorker` creates it inline, up
    // to 3 tries) — the old throw here failed the whole BPB deploy
    // on any account without one.
    final sub = await ctx.workers.ensureSubdomain(account);
    final mainDomain = '$script.$sub.workers.dev';
    final workerScript = await ctx.asset('assets/cloudflare/worker.js');
    final keep = account.workerUrl?.isNotEmpty ?? false;
    final uuid = (keep && (account.uuid?.isNotEmpty ?? false))
        ? account.uuid!
        : _randomUuid();
    final trPass = (keep && (account.trPass?.isNotEmpty ?? false))
        ? account.trPass!
        : _randomUuid().replaceAll('-', '');
    final subPath = (keep && (account.subPath?.isNotEmpty ?? false))
        ? account.subPath!
        : _randomUuid().substring(0, 8);
    final kvId = account.kvNamespaceId ?? await ctx.workers.kv(account, 'mlmvpn');
    final settings = {
      'accID': account.accountId,
      'accEmail': account.email.toLowerCase(),
      'apiToken': account.token,
      'vlUUID': uuid,
      'trPass': trPass,
      'securePath': subPath,
      'proxyIpMode': 'proxyip',
      'proxyIPs': ['bpb.yousef.isegaro.com'],
      'prefixes': <String>[],
      'fallback': '',
      'dohUrl': '',
      'mainDomain': mainDomain,
    };
    final code =
        'Object.assign(globalThis,{"EMBEDED_SETTINGS":${jsonEncode(settings)}});$workerScript';
    await ctx.workers.upload(
      account,
      script,
      code,
      [CfWorkers.kvBinding('kv', kvId)],
      flags: const ['nodejs_compat'],
      compatibilityDate: '2024-09-23',
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = 'https://$mainDomain';
    try {
      await ctx.workers.kvPut(account, kvId, 'pwd', panelPassword);
    } catch (_) {
      // Best effort in the donor too (the response is ignored there).
    }
    return _finish(ctx, account, script, url,
        kvId: kvId,
        uuid: uuid,
        adminPassword: panelPassword,
        secrets: {'uuid': uuid, 'trPass': trPass, 'subPath': subPath},
        stamp: (a) => a.copyWith(
            bpbVersion: version,
            kvNamespaceId: kvId,
            uuid: uuid,
            trPass: trPass,
            subPath: subPath,
            status: 'deployed'));
  }
}

/// EDG (Edgetunnel) panel (CloudManager deployer, build 2).
///
/// Donor `CloudManager.kt:1808-1830`: plain_text `UUID`, `PROXYIP`
/// (`proxyip.cmliussss.net`), `ADMIN`, KV `KV`, compat `2025-11-04`.
/// A redeploy reuses the registry's UUID and KV namespace.
class EdgDeployer extends PanelDeployer {
  @override
  String get engine => 'EDG';
  @override
  String get scriptSuffix => '-edg';
  @override
  int get version => PanelBuild.edg;
  @override
  String get urlField => 'edgWorkerUrl';
  @override
  String? get registryCode => 'EDG';

  static const String proxyIp = 'proxyip.cmliussss.net';

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    var account = ctx.account;
    final live = await _live(ctx, 'EDG');
    if (live != null) {
      account = account.copyWith(
        edgWorkerUrl: live.url,
        edgUuid: live.secrets['uuid'],
        edgKvNamespaceId: live.kvId,
      );
    }
    final script = scriptName(account);
    final code = await ctx.asset('assets/cloudflare/edg_worker.js');
    final keep = account.edgWorkerUrl?.isNotEmpty ?? false;
    final uuid = (keep && (account.edgUuid?.isNotEmpty ?? false))
        ? account.edgUuid!
        : _randomUuid();
    final admin = (account.edgAdminPass?.isNotEmpty ?? false)
        ? account.edgAdminPass!
        : _randomUuid().substring(0, 8);
    final kvId = account.edgKvNamespaceId ??
        await ctx.workers.kvNamespaceIdByTitlePrefix(account, 'edg_') ??
        await ctx.workers.kv(account, 'edg_${_randomHex(4)}');
    await ctx.workers.upload(
      account,
      script,
      code,
      [
        CfWorkers.plainTextBinding('UUID', uuid),
        CfWorkers.plainTextBinding('PROXYIP', proxyIp),
        CfWorkers.plainTextBinding('ADMIN', admin),
        CfWorkers.kvBinding('KV', kvId),
      ],
      compatibilityDate: '2025-11-04',
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.ensureWorkerUrl(script);
    return _finish(ctx, account, script, url,
        kvId: kvId,
        uuid: uuid,
        adminPassword: admin,
        secrets: {'uuid': uuid},
        stamp: (a) => a.copyWith(
            edgVersion: version,
            edgKvNamespaceId: kvId,
            edgUuid: uuid,
            edgAdminPass: admin,
            edgStatus: 'deployed'));
  }
}

/// DNS worker (CloudManager deployer, build 1): the DNS-over-HTTPS
/// worker (bundled `dns_worker.js`).
///
/// Donor `CloudManager.kt:2039-…`: plain_text `DEFAULT_REGION`
/// (`AE`) + KV `KV`, compat `2024-03-03`. The KV namespace is titled
/// `dns_<8 hex>` on every deploy, as in the donor.
class DnsWorkerDeployer extends PanelDeployer {
  @override
  String get engine => 'DNS';
  @override
  String get scriptSuffix => '-dns';
  @override
  int get version => PanelBuild.dns;
  @override
  String get urlField => 'dnsWorkerUrl';

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    final account = ctx.account;
    final script = scriptName(account);
    final code = await ctx.asset('assets/cloudflare/dns_worker.js');
    final kvId = await ctx.workers.kv(account, 'dns_${_randomHex(4)}');
    await ctx.workers.upload(
      account,
      script,
      code,
      [
        CfWorkers.plainTextBinding('DEFAULT_REGION', 'AE'),
        CfWorkers.kvBinding('KV', kvId),
      ],
      compatibilityDate: '2024-03-03',
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.ensureWorkerUrl(script);
    return _finish(ctx, account, script, url,
        kvId: kvId,
        stamp: (a) => a.copyWith(
            dnsVersion: version,
            dnsKvNamespaceId: kvId,
            dnsStatus: 'deployed'));
  }
}

/// VPN Gate relay worker (CloudManager deployer, build 1): the
/// relay in front of the VPN Gate mirror list (bundled
/// `vpngate_relay_worker.js`).
///
/// Donor `CloudManager.kt:2837`: compat `2024-01-01`, no bindings.
class VpnGateRelayDeployer extends PanelDeployer {
  @override
  String get engine => 'RELAY';
  @override
  String get scriptSuffix => '-rly';
  @override
  int get version => PanelBuild.relay;
  @override
  String get urlField => 'relayWorkerUrl';

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    final account = ctx.account;
    final script = scriptName(account);
    final code = await ctx.asset('assets/cloudflare/vpngate_relay_worker.js');
    await ctx.workers.upload(
      account,
      script,
      code,
      const [],
      compatibilityDate: '2024-01-01',
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.workerUrl(script);
    return _finish(ctx, account, script, url,
        stamp: (a) => a.copyWith(relayVersion: version, relayStatus: 'deployed'));
  }
}

/// Gemini exit worker (CloudManager deployer): the exit in front of
/// the Gemini API (bundled `gemini_exit_worker.js`).
///
/// Donor `CloudManager.kt:2912-…`: DO namespace `EXIT`
/// (`GeminiExit`) + secret `EXIT_ID` + plain `EXIT_PATH` /
/// `EXIT_HINT` (`enam`) + migrations (tag `v1`: create, else keep —
/// the remembered form first, then the other), compat `2024-03-03`.
/// The id and path are kept across redeploys.
class GeminiExitDeployer extends PanelDeployer {
  @override
  String get engine => 'GEMINI';
  @override
  String get scriptSuffix => '';
  @override
  int get version => PanelBuild.geminiExit;
  @override
  String get urlField => 'geminiExitWorkerUrl';

  static const String exitClass = 'GeminiExit';
  static const String doTag = 'v1';
  static const String exitHint = 'enam';
  static const int exitVersion = 2;

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    final account = ctx.account;
    final exitId = (account.geminiExitId?.isNotEmpty ?? false)
        ? account.geminiExitId!
        : _randomUuid();
    final exitPath = (account.geminiExitPath?.isNotEmpty ?? false)
        ? account.geminiExitPath!
        : _randomExitPath();
    final script = scriptName(account);
    final code = await ctx.asset('assets/cloudflare/gemini_exit_worker.js');
    final bindings = [
      CfWorkers.doBinding('EXIT', exitClass),
      CfWorkers.secretBinding('EXIT_ID', exitId),
      CfWorkers.plainTextBinding('EXIT_PATH', exitPath),
      CfWorkers.plainTextBinding('EXIT_HINT', exitHint),
    ];
    const create = {
      'new_tag': doTag,
      'new_sqlite_classes': [exitClass],
    };
    const keep = {'old_tag': doTag, 'new_tag': doTag};
    final attempts = (account.geminiExitDoTag?.isEmpty ?? true)
        ? [create, keep]
        : [keep, create];
    var uploaded = false;
    // Build 2178: the last refusal is kept — the old code threw a
    // bare 'Could not upload the Gemini exit worker.' and the real
    // Cloudflare answer (a migration conflict, a scope refusal, a
    // rate limit) never reached the UI, so the deploy looked like a
    // silent nothing.
    String? lastError;
    for (final migration in attempts) {
      try {
        await ctx.workers.upload(
          account,
          script,
          code,
          bindings,
          compatibilityDate: '2024-03-03',
          migrations: migration,
        );
        uploaded = true;
        break;
      } on CloudflareApiException catch (e) {
        lastError = e.message;
        continue;
      }
    }
    if (!uploaded) {
      throw StateError(
        lastError == null
            ? 'Could not upload the Gemini exit worker.'
            : 'Could not upload the Gemini exit worker ($lastError).',
      );
    }
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.workerUrl(script);
    return _finish(ctx, account, script, url,
        stamp: (a) => a.copyWith(
            geminiExitStatus: 'deployed',
            geminiExitId: exitId,
            geminiExitPath: exitPath,
            geminiExitDoTag: doTag,
            geminiExitVersion: exitVersion));
  }
}

/// A path nobody guesses: the exit answers nothing anywhere else
/// (donor `CloudManager.randomExitPath`).
String _randomExitPath() {
  const chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  final rnd = Random.secure();
  return List.generate(24, (_) => chars[rnd.nextInt(chars.length)]).join();
}

/// MLM pool worker (CloudManager deployer, build 2): the shared
/// proxy pool (bundled `mlmvpn_pool_worker.js`).
///
/// Donor `CloudManager.kt:3111-…`: D1 `DB` + KV `POOL`, compat
/// `2024-03-03`, and `keep_bindings: [secret_text]` — a script upload
/// REPLACES the binding list, so without it any secret the
/// maintainer added by hand in the dashboard (`GH_TOKEN`, `GH_REPO`,
/// which is how a crash becomes a GitHub issue) would be silently
/// deleted by the next update. The app never sends the token itself:
/// an APK is readable by anyone who downloads it. The worker reads
/// `env.DB` / `env.POOL` / `env.GH_REPO` / `env.GH_TOKEN`; the first
/// two are bound here, the last two survive via `keep_bindings`.
class MlmPoolDeployer extends PanelDeployer {
  @override
  String get engine => 'POOL';
  @override
  String get scriptSuffix => '-pool';
  @override
  int get version => PanelBuild.pool;
  @override
  String get urlField => 'poolWorkerUrl';

  @override
  Future<DeployedPanel> deploy(DeployerContext ctx) async {
    final account = ctx.account;
    final script = scriptName(account);
    final code = await ctx.asset('assets/cloudflare/mlmvpn_pool_worker.js');
    final dbId = account.poolDbId ??
        await ctx.workers.d1IdByNamePrefix(account, 'mlmvpn_pool_') ??
        await ctx.workers.d1(account, 'mlmvpn_pool_${_randomHex(3)}');
    final kvId = account.poolKvId ??
        await ctx.workers.kv(account, 'mlmvpn_pool_cache');
    await ctx.workers.upload(
      account,
      script,
      code,
      [
        CfWorkers.d1Binding('DB', dbId),
        CfWorkers.kvBinding('POOL', kvId),
      ],
      compatibilityDate: '2024-03-03',
      keepBindings: const ['secret_text'],
    );
    await ctx.workers.enableWorkersDev(account, script);
    final url = await ctx.workerUrl(script);
    return _finish(ctx, account, script, url,
        kvId: kvId,
        d1Id: dbId,
        stamp: (a) => a.copyWith(
            poolVersion: version,
            poolStatus: 'deployed',
            poolDbId: dbId,
            poolKvId: kvId));
  }
}

/// The deployer registry: every panel/worker deployer the Cloud tab
/// offers, in the order the tab lists them.
const List<PanelDeployer Function()> allDeployers = [
  MlmPanelDeployer.new,
  NahanPanelDeployer.new,
  BpbDeployer.new,
  EdgDeployer.new,
  SubGenPanelDeployer.new,
  EdgeGatewayDeployer.new,
  SpiderPanelDeployer.new,
  NovaPanelDeployer.new,
  NetraPanelDeployer.new,
  GozargahPanelDeployer.new,
  DnsWorkerDeployer.new,
  VpnGateRelayDeployer.new,
  GeminiExitDeployer.new,
  MlmPoolDeployer.new,
];
