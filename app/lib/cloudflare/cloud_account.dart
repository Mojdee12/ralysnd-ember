/// Build 2175 (component 2/6): the Cloudflare account model — a port
/// of the donor's `CloudAccount` (scanner/models/CloudAccount.kt).
///
/// The account carries every deploy's state (worker URLs, KV/D1 ids,
/// versions per engine) — the donor's "THREE PLACES" rule: a field
/// added here must appear in [toJson] AND [fromJson] as well, or it
/// vanishes on the next app restart with no error at all. Grep for a
/// field name before adding another and make sure it appears three
/// times in this file.
library;

/// The Cloudflare account model (donor `CloudAccount`, field-for-field
/// for every field Ember's deployers read or write).
class CloudAccount {
  CloudAccount({
    required this.id,
    required this.token,
    required this.email,
    required this.name,
    required this.accountId,
    this.status = 'active',
    required this.addedAt,
    this.authScheme,
    this.workerUrl,
    this.uuid,
    this.trPass,
    this.subPath,
    this.kvNamespaceId,
    this.edgWorkerUrl,
    this.edgUuid,
    this.edgAdminPass,
    this.edgKvNamespaceId,
    this.edgStatus = 'idle',
    this.nahanWorkerUrl,
    this.nahanDbId,
    this.nahanApiRoute = 'sync',
    this.nahanMasterKey,
    this.nahanStatus = 'idle',
    this.mlmWorkerUrl,
    this.mlmDbId,
    this.mlmAdminPassword,
    this.mlmStatus = 'idle',
    this.bpbVersion = 0,
    this.edgVersion = 0,
    this.nahanVersion = 0,
    this.mlmVersion = 0,
    this.studioApiRoute,
    this.studioKeyId,
    this.studioApiSecret,
    this.studioKeyLabel,
    this.studioAdopted = false,
    this.studioDoTag,
    this.studioStatus = 'idle',
    this.studioVersion = 0,
    this.dnsVersion = 0,
    this.relayVersion = 0,
    this.poolVersion = 0,
    this.dnsWorkerUrl,
    this.dnsKvNamespaceId,
    this.dnsStatus = 'idle',
    this.relayWorkerUrl,
    this.relayStatus = 'idle',
    this.poolWorkerUrl,
    this.poolDbId,
    this.poolKvId,
    this.poolStatus = 'idle',
    this.geminiExitWorkerUrl,
    this.geminiExitId,
    this.geminiExitPath,
    this.geminiExitDoTag,
    this.geminiExitVersion = 0,
    this.geminiExitStatus = 'idle',
    this.gstRelayWorkerUrl,
    this.gstRelayStatus = 'idle',
    this.spiderWorkerUrl,
    this.spiderPanelToken,
    this.spiderKvId,
    this.spiderVersion = 0,
    this.novaWorkerUrl,
    this.novaAdminPassword,
    this.novaDbId,
    this.novaKvId,
    this.novaVersion = 0,
    this.netraWorkerUrl,
    this.netraUuid,
    this.netraTrPass,
    this.netraSubPath,
    this.netraKvId,
    this.netraVersion = 0,
    this.gozargahWorkerUrl,
    this.gozargahPanelPath,
    this.gozargahSubPath,
    this.gozargahAdminPassword,
    this.gozargahDbId,
    this.gozargahVersion = 0,
    this.subgenWorkerUrl,
    this.subgenKvId,
    this.subgenVersion = 0,
    this.edgeGatewayWorkerUrl,
    this.edgeGatewayUuid,
    this.edgeGatewayVersion = 0,
    this.isEmailVerified = false,
    this.hasSubdomain = false,
  });

  factory CloudAccount.fromJson(Map<String, dynamic> json) {
    String? s(String k) => (json[k] as String?)?.isEmpty == true ? null : json[k] as String?;
    String str(String k, [String def = '']) => json[k] as String? ?? def;
    int n(String k) => (json[k] as num?)?.toInt() ?? 0;
    bool b(String k) => json[k] as bool? ?? false;
    return CloudAccount(
      id: str('id'),
      token: str('token'),
      email: str('email'),
      name: str('name'),
      accountId: str('accountId'),
      status: str('status', 'active'),
      addedAt: str('addedAt'),
      authScheme: s('authScheme'),
      workerUrl: s('workerUrl'),
      uuid: s('uuid'),
      trPass: s('trPass'),
      subPath: s('subPath'),
      kvNamespaceId: s('kvNamespaceId'),
      edgWorkerUrl: s('edgWorkerUrl'),
      edgUuid: s('edgUuid'),
      edgAdminPass: s('edgAdminPass'),
      edgKvNamespaceId: s('edgKvNamespaceId'),
      edgStatus: str('edgStatus', 'idle'),
      nahanWorkerUrl: s('nahanWorkerUrl'),
      nahanDbId: s('nahanDbId'),
      nahanApiRoute: str('nahanApiRoute', 'sync'),
      nahanMasterKey: s('nahanMasterKey'),
      nahanStatus: str('nahanStatus', 'idle'),
      mlmWorkerUrl: s('mlmWorkerUrl'),
      mlmDbId: s('mlmDbId'),
      mlmAdminPassword: s('mlmAdminPassword'),
      mlmStatus: str('mlmStatus', 'idle'),
      bpbVersion: n('bpbVersion'),
      edgVersion: n('edgVersion'),
      nahanVersion: n('nahanVersion'),
      mlmVersion: n('mlmVersion'),
      studioApiRoute: s('studioApiRoute'),
      studioKeyId: s('studioKeyId'),
      studioApiSecret: s('studioApiSecret'),
      studioKeyLabel: s('studioKeyLabel'),
      studioAdopted: b('studioAdopted'),
      studioDoTag: s('studioDoTag'),
      studioStatus: str('studioStatus', 'idle'),
      studioVersion: n('studioVersion'),
      dnsVersion: n('dnsVersion'),
      relayVersion: n('relayVersion'),
      poolVersion: n('poolVersion'),
      dnsWorkerUrl: s('dnsWorkerUrl'),
      dnsKvNamespaceId: s('dnsKvNamespaceId'),
      dnsStatus: str('dnsStatus', 'idle'),
      relayWorkerUrl: s('relayWorkerUrl'),
      relayStatus: str('relayStatus', 'idle'),
      poolWorkerUrl: s('poolWorkerUrl'),
      poolDbId: s('poolDbId'),
      poolKvId: s('poolKvId'),
      poolStatus: str('poolStatus', 'idle'),
      geminiExitWorkerUrl: s('geminiExitWorkerUrl'),
      geminiExitId: s('geminiExitId'),
      geminiExitPath: s('geminiExitPath'),
      geminiExitDoTag: s('geminiExitDoTag'),
      geminiExitVersion: n('geminiExitVersion'),
      geminiExitStatus: str('geminiExitStatus', 'idle'),
      gstRelayWorkerUrl: s('gstRelayWorkerUrl'),
      gstRelayStatus: str('gstRelayStatus', 'idle'),
      spiderWorkerUrl: s('spiderWorkerUrl'),
      spiderPanelToken: s('spiderPanelToken'),
      spiderKvId: s('spiderKvId'),
      spiderVersion: n('spiderVersion'),
      novaWorkerUrl: s('novaWorkerUrl'),
      novaAdminPassword: s('novaAdminPassword'),
      novaDbId: s('novaDbId'),
      novaKvId: s('novaKvId'),
      novaVersion: n('novaVersion'),
      netraWorkerUrl: s('netraWorkerUrl'),
      netraUuid: s('netraUuid'),
      netraTrPass: s('netraTrPass'),
      netraSubPath: s('netraSubPath'),
      netraKvId: s('netraKvId'),
      netraVersion: n('netraVersion'),
      gozargahWorkerUrl: s('gozargahWorkerUrl'),
      gozargahPanelPath: s('gozargahPanelPath'),
      gozargahSubPath: s('gozargahSubPath'),
      gozargahAdminPassword: s('gozargahAdminPassword'),
      gozargahDbId: s('gozargahDbId'),
      gozargahVersion: n('gozargahVersion'),
      subgenWorkerUrl: s('subgenWorkerUrl'),
      subgenKvId: s('subgenKvId'),
      subgenVersion: n('subgenVersion'),
      edgeGatewayWorkerUrl: s('edgeGatewayWorkerUrl'),
      edgeGatewayUuid: s('edgeGatewayUuid'),
      edgeGatewayVersion: n('edgeGatewayVersion'),
      isEmailVerified: b('isEmailVerified'),
      hasSubdomain: b('hasSubdomain'),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'token': token,
        'email': email,
        'name': name,
        'accountId': accountId,
        'status': status,
        'addedAt': addedAt,
        'authScheme': authScheme,
        'workerUrl': workerUrl,
        'uuid': uuid,
        'trPass': trPass,
        'subPath': subPath,
        'kvNamespaceId': kvNamespaceId,
        'edgWorkerUrl': edgWorkerUrl,
        'edgUuid': edgUuid,
        'edgAdminPass': edgAdminPass,
        'edgKvNamespaceId': edgKvNamespaceId,
        'edgStatus': edgStatus,
        'nahanWorkerUrl': nahanWorkerUrl,
        'nahanDbId': nahanDbId,
        'nahanApiRoute': nahanApiRoute,
        'nahanMasterKey': nahanMasterKey,
        'nahanStatus': nahanStatus,
        'mlmWorkerUrl': mlmWorkerUrl,
        'mlmDbId': mlmDbId,
        'mlmAdminPassword': mlmAdminPassword,
        'mlmStatus': mlmStatus,
        'bpbVersion': bpbVersion,
        'edgVersion': edgVersion,
        'nahanVersion': nahanVersion,
        'mlmVersion': mlmVersion,
        'studioApiRoute': studioApiRoute,
        'studioKeyId': studioKeyId,
        'studioApiSecret': studioApiSecret,
        'studioKeyLabel': studioKeyLabel,
        'studioAdopted': studioAdopted,
        'studioDoTag': studioDoTag,
        'studioStatus': studioStatus,
        'studioVersion': studioVersion,
        'dnsVersion': dnsVersion,
        'relayVersion': relayVersion,
        'poolVersion': poolVersion,
        'dnsWorkerUrl': dnsWorkerUrl,
        'dnsKvNamespaceId': dnsKvNamespaceId,
        'dnsStatus': dnsStatus,
        'relayWorkerUrl': relayWorkerUrl,
        'relayStatus': relayStatus,
        'poolWorkerUrl': poolWorkerUrl,
        'poolDbId': poolDbId,
        'poolKvId': poolKvId,
        'poolStatus': poolStatus,
        'geminiExitWorkerUrl': geminiExitWorkerUrl,
        'geminiExitId': geminiExitId,
        'geminiExitPath': geminiExitPath,
        'geminiExitDoTag': geminiExitDoTag,
        'geminiExitVersion': geminiExitVersion,
        'geminiExitStatus': geminiExitStatus,
        'gstRelayWorkerUrl': gstRelayWorkerUrl,
        'gstRelayStatus': gstRelayStatus,
        'spiderWorkerUrl': spiderWorkerUrl,
        'spiderPanelToken': spiderPanelToken,
        'spiderKvId': spiderKvId,
        'spiderVersion': spiderVersion,
        'novaWorkerUrl': novaWorkerUrl,
        'novaAdminPassword': novaAdminPassword,
        'novaDbId': novaDbId,
        'novaKvId': novaKvId,
        'novaVersion': novaVersion,
        'netraWorkerUrl': netraWorkerUrl,
        'netraUuid': netraUuid,
        'netraTrPass': netraTrPass,
        'netraSubPath': netraSubPath,
        'netraKvId': netraKvId,
        'netraVersion': netraVersion,
        'gozargahWorkerUrl': gozargahWorkerUrl,
        'gozargahPanelPath': gozargahPanelPath,
        'gozargahSubPath': gozargahSubPath,
        'gozargahAdminPassword': gozargahAdminPassword,
        'gozargahDbId': gozargahDbId,
        'gozargahVersion': gozargahVersion,
        'subgenWorkerUrl': subgenWorkerUrl,
        'subgenKvId': subgenKvId,
        'subgenVersion': subgenVersion,
        'edgeGatewayWorkerUrl': edgeGatewayWorkerUrl,
        'edgeGatewayUuid': edgeGatewayUuid,
        'edgeGatewayVersion': edgeGatewayVersion,
        'isEmailVerified': isEmailVerified,
        'hasSubdomain': hasSubdomain,
      };

  final String id;
  final String token;
  final String email;
  final String name;
  final String accountId;

  /// 'active' | 'deployed'.
  String status;
  final String addedAt;

  /// Which auth scheme the add-time probe PROVED: 'bearer' | 'global'.
  /// Null on accounts saved before probing existed (shape fallback).
  String? authScheme;

  // BPB fields.
  String? workerUrl;
  String? uuid;
  String? trPass;
  String? subPath;

  /// The KV namespace this account's BPB worker is bound to — recorded
  /// so a redeploy rebinds the same namespace rather than asking
  /// Cloudflare for another one (an account caps how many KV
  /// namespaces it may hold).
  String? kvNamespaceId;

  // EDG (Edgetunnel) fields.
  String? edgWorkerUrl;
  String? edgUuid;
  String? edgAdminPass;
  String? edgKvNamespaceId;
  String edgStatus; // 'idle' | 'deployed'

  // Nahan fields.
  String? nahanWorkerUrl;
  String? nahanDbId;
  String nahanApiRoute;
  String? nahanMasterKey;
  String nahanStatus; // 'idle' | 'deployed'

  // MLM fields.
  String? mlmWorkerUrl;
  String? mlmDbId;
  String? mlmAdminPassword;
  String mlmStatus; // 'idle' | 'deployed'

  /// Which build of each panel is actually deployed on this account.
  /// 0 means "deployed before the app recorded this" (stale).
  int bpbVersion;
  int edgVersion;
  int nahanVersion;
  int mlmVersion;

  // Config Studio (extends the MLM installation: same worker + D1).
  String? studioApiRoute;
  String? studioKeyId;
  String? studioApiSecret;
  String? studioKeyLabel;
  bool studioAdopted;
  String? studioDoTag;
  String studioStatus; // idle | deployed | adopted | broken
  int studioVersion;
  int dnsVersion;
  int relayVersion;
  int poolVersion;

  // DNS worker / VPN Gate relay / MLM pool / Gemini exit / GST relay.
  String? dnsWorkerUrl;
  String? dnsKvNamespaceId;
  String dnsStatus; // 'idle' | 'deployed'
  String? relayWorkerUrl;
  String relayStatus;
  String? poolWorkerUrl;
  String? poolDbId;
  String? poolKvId;
  String poolStatus;
  String? geminiExitWorkerUrl;
  String? geminiExitId;
  String? geminiExitPath;
  String? geminiExitDoTag;
  int geminiExitVersion;
  String geminiExitStatus;
  String? gstRelayWorkerUrl;
  String gstRelayStatus;

  // GitHub panels: each has its OWN URL field — sharing the single
  // `workerUrl` (BPB's) meant deploying one overwrote another's URL
  // and `scriptName()` read the wrong script on redeploy. Each panel
  // also keeps its own credentials here, so a redeploy reuses them
  // instead of orphaning the install (donor `PanelRegistry.live()`).
  String? spiderWorkerUrl;
  String? spiderPanelToken;
  String? spiderKvId;
  int spiderVersion;
  String? novaWorkerUrl;
  String? novaAdminPassword;
  String? novaDbId;
  String? novaKvId;
  int novaVersion;
  String? netraWorkerUrl;
  String? netraUuid;
  String? netraTrPass;
  String? netraSubPath;
  String? netraKvId;
  int netraVersion;
  String? gozargahWorkerUrl;
  String? gozargahPanelPath;
  String? gozargahSubPath;
  String? gozargahAdminPassword;
  String? gozargahDbId;
  int gozargahVersion;
  String? subgenWorkerUrl;
  String? subgenKvId;
  int subgenVersion;

  /// The Edge Gateway's own worker URL (it used to share EDG's
  /// `edgWorkerUrl`, so deploying one overwrote the other's URL).
  String? edgeGatewayWorkerUrl;

  /// The Edge Gateway's VLESS UUID (secret_text binding, required by
  /// `assets/cloudflare/edge_gateway/config.js`).
  String? edgeGatewayUuid;
  int edgeGatewayVersion;

  /// Whether this account's MLM engine is the one Config Studio
  /// manages (donor `CloudAccount.isStudioManaged`): the MLM
  /// deployer must not upload its short binding list over Studio's
  /// installation.
  bool get isStudioManaged =>
      (mlmWorkerUrl?.isNotEmpty ?? false) &&
      (studioApiRoute?.isNotEmpty ?? false);

  bool isEmailVerified;
  bool hasSubdomain;

  CloudAccount copyWith({
    String? status,
    String? authScheme,
    String? workerUrl,
    String? uuid,
    String? trPass,
    String? subPath,
    String? kvNamespaceId,
    String? edgWorkerUrl,
    String? edgUuid,
    String? edgAdminPass,
    String? edgKvNamespaceId,
    String? edgStatus,
    String? nahanWorkerUrl,
    String? nahanDbId,
    String? nahanApiRoute,
    String? nahanMasterKey,
    String? nahanStatus,
    String? mlmWorkerUrl,
    String? mlmDbId,
    String? mlmAdminPassword,
    String? mlmStatus,
    int? bpbVersion,
    int? edgVersion,
    int? nahanVersion,
    int? mlmVersion,
    String? studioApiRoute,
    String? studioKeyId,
    String? studioApiSecret,
    String? studioKeyLabel,
    bool? studioAdopted,
    String? studioDoTag,
    String? studioStatus,
    int? studioVersion,
    int? dnsVersion,
    int? relayVersion,
    int? poolVersion,
    String? dnsWorkerUrl,
    String? dnsKvNamespaceId,
    String? dnsStatus,
    String? relayWorkerUrl,
    String? relayStatus,
    String? poolWorkerUrl,
    String? poolDbId,
    String? poolKvId,
    String? poolStatus,
    String? geminiExitWorkerUrl,
    String? geminiExitId,
    String? geminiExitPath,
    String? geminiExitDoTag,
    int? geminiExitVersion,
    String? geminiExitStatus,
    String? gstRelayWorkerUrl,
    String? gstRelayStatus,
    String? spiderWorkerUrl,
    String? spiderPanelToken,
    String? spiderKvId,
    int? spiderVersion,
    String? novaWorkerUrl,
    String? novaAdminPassword,
    String? novaDbId,
    String? novaKvId,
    int? novaVersion,
    String? netraWorkerUrl,
    String? netraUuid,
    String? netraTrPass,
    String? netraSubPath,
    String? netraKvId,
    int? netraVersion,
    String? gozargahWorkerUrl,
    String? gozargahPanelPath,
    String? gozargahSubPath,
    String? gozargahAdminPassword,
    String? gozargahDbId,
    int? gozargahVersion,
    String? subgenWorkerUrl,
    String? subgenKvId,
    int? subgenVersion,
    String? edgeGatewayWorkerUrl,
    String? edgeGatewayUuid,
    int? edgeGatewayVersion,
    bool? isEmailVerified,
    bool? hasSubdomain,
  }) =>
      CloudAccount(
        id: id,
        token: token,
        email: email,
        name: name,
        accountId: accountId,
        status: status ?? this.status,
        addedAt: addedAt,
        authScheme: authScheme ?? this.authScheme,
        workerUrl: workerUrl ?? this.workerUrl,
        uuid: uuid ?? this.uuid,
        trPass: trPass ?? this.trPass,
        subPath: subPath ?? this.subPath,
        kvNamespaceId: kvNamespaceId ?? this.kvNamespaceId,
        edgWorkerUrl: edgWorkerUrl ?? this.edgWorkerUrl,
        edgUuid: edgUuid ?? this.edgUuid,
        edgAdminPass: edgAdminPass ?? this.edgAdminPass,
        edgKvNamespaceId: edgKvNamespaceId ?? this.edgKvNamespaceId,
        edgStatus: edgStatus ?? this.edgStatus,
        nahanWorkerUrl: nahanWorkerUrl ?? this.nahanWorkerUrl,
        nahanDbId: nahanDbId ?? this.nahanDbId,
        nahanApiRoute: nahanApiRoute ?? this.nahanApiRoute,
        nahanMasterKey: nahanMasterKey ?? this.nahanMasterKey,
        nahanStatus: nahanStatus ?? this.nahanStatus,
        mlmWorkerUrl: mlmWorkerUrl ?? this.mlmWorkerUrl,
        mlmDbId: mlmDbId ?? this.mlmDbId,
        mlmAdminPassword: mlmAdminPassword ?? this.mlmAdminPassword,
        mlmStatus: mlmStatus ?? this.mlmStatus,
        bpbVersion: bpbVersion ?? this.bpbVersion,
        edgVersion: edgVersion ?? this.edgVersion,
        nahanVersion: nahanVersion ?? this.nahanVersion,
        mlmVersion: mlmVersion ?? this.mlmVersion,
        studioApiRoute: studioApiRoute ?? this.studioApiRoute,
        studioKeyId: studioKeyId ?? this.studioKeyId,
        studioApiSecret: studioApiSecret ?? this.studioApiSecret,
        studioKeyLabel: studioKeyLabel ?? this.studioKeyLabel,
        studioAdopted: studioAdopted ?? this.studioAdopted,
        studioDoTag: studioDoTag ?? this.studioDoTag,
        studioStatus: studioStatus ?? this.studioStatus,
        studioVersion: studioVersion ?? this.studioVersion,
        dnsVersion: dnsVersion ?? this.dnsVersion,
        relayVersion: relayVersion ?? this.relayVersion,
        poolVersion: poolVersion ?? this.poolVersion,
        dnsWorkerUrl: dnsWorkerUrl ?? this.dnsWorkerUrl,
        dnsKvNamespaceId: dnsKvNamespaceId ?? this.dnsKvNamespaceId,
        dnsStatus: dnsStatus ?? this.dnsStatus,
        relayWorkerUrl: relayWorkerUrl ?? this.relayWorkerUrl,
        relayStatus: relayStatus ?? this.relayStatus,
        poolWorkerUrl: poolWorkerUrl ?? this.poolWorkerUrl,
        poolDbId: poolDbId ?? this.poolDbId,
        poolKvId: poolKvId ?? this.poolKvId,
        poolStatus: poolStatus ?? this.poolStatus,
        geminiExitWorkerUrl: geminiExitWorkerUrl ?? this.geminiExitWorkerUrl,
        geminiExitId: geminiExitId ?? this.geminiExitId,
        geminiExitPath: geminiExitPath ?? this.geminiExitPath,
        geminiExitDoTag: geminiExitDoTag ?? this.geminiExitDoTag,
        geminiExitVersion: geminiExitVersion ?? this.geminiExitVersion,
        geminiExitStatus: geminiExitStatus ?? this.geminiExitStatus,
        gstRelayWorkerUrl: gstRelayWorkerUrl ?? this.gstRelayWorkerUrl,
        gstRelayStatus: gstRelayStatus ?? this.gstRelayStatus,
        spiderWorkerUrl: spiderWorkerUrl ?? this.spiderWorkerUrl,
        spiderPanelToken: spiderPanelToken ?? this.spiderPanelToken,
        spiderKvId: spiderKvId ?? this.spiderKvId,
        spiderVersion: spiderVersion ?? this.spiderVersion,
        novaWorkerUrl: novaWorkerUrl ?? this.novaWorkerUrl,
        novaAdminPassword: novaAdminPassword ?? this.novaAdminPassword,
        novaDbId: novaDbId ?? this.novaDbId,
        novaKvId: novaKvId ?? this.novaKvId,
        novaVersion: novaVersion ?? this.novaVersion,
        netraWorkerUrl: netraWorkerUrl ?? this.netraWorkerUrl,
        netraUuid: netraUuid ?? this.netraUuid,
        netraTrPass: netraTrPass ?? this.netraTrPass,
        netraSubPath: netraSubPath ?? this.netraSubPath,
        netraKvId: netraKvId ?? this.netraKvId,
        netraVersion: netraVersion ?? this.netraVersion,
        gozargahWorkerUrl: gozargahWorkerUrl ?? this.gozargahWorkerUrl,
        gozargahPanelPath: gozargahPanelPath ?? this.gozargahPanelPath,
        gozargahSubPath: gozargahSubPath ?? this.gozargahSubPath,
        gozargahAdminPassword:
            gozargahAdminPassword ?? this.gozargahAdminPassword,
        gozargahDbId: gozargahDbId ?? this.gozargahDbId,
        gozargahVersion: gozargahVersion ?? this.gozargahVersion,
        subgenWorkerUrl: subgenWorkerUrl ?? this.subgenWorkerUrl,
        subgenKvId: subgenKvId ?? this.subgenKvId,
        subgenVersion: subgenVersion ?? this.subgenVersion,
        edgeGatewayWorkerUrl: edgeGatewayWorkerUrl ?? this.edgeGatewayWorkerUrl,
        edgeGatewayUuid: edgeGatewayUuid ?? this.edgeGatewayUuid,
        edgeGatewayVersion: edgeGatewayVersion ?? this.edgeGatewayVersion,
        isEmailVerified: isEmailVerified ?? this.isEmailVerified,
        hasSubdomain: hasSubdomain ?? this.hasSubdomain,
      );

  /// The script name behind a deployed panel, derived from its URL
  /// (donor `PanelBuild.scriptName`): `https://abc123-edg.sub...`
  /// is script `abc123-edg`. Null when the engine has no URL.
  static String? scriptNameFor(String? url) {
    if (url == null || url.isEmpty) return null;
    final host = Uri.tryParse(url)?.host ?? '';
    if (host.isEmpty) return null;
    final name = host.split('.').first;
    return name.isEmpty ? null : name;
  }
}

/// Build numbers the deployers stamp (donor `PanelBuild.current`):
/// BPB 2, EDG 2, NHN 2, MLM 24 (schema 19), DNS 1, RELAY 1, POOL 2.
class PanelBuild {
  static const int bpb = 2;
  static const int edg = 2;
  static const int nahan = 2;
  static const int mlm = 24;
  static const int mlmSchema = 19;
  static const int dns = 1;
  static const int relay = 1;
  static const int pool = 2;
  // The GitHub panels ship as build 1 (their code is fetched at
  // deploy time; the number only marks "installed by this app").
  static const int spider = 1;
  static const int nova = 1;
  static const int netra = 1;
  static const int gozargah = 1;
  static const int subgen = 1;
  static const int edgeGateway = 1;
  static const int geminiExit = 2;

  static int current(String engine) {
    switch (engine.toUpperCase()) {
      case 'BPB':
        return bpb;
      case 'EDG':
        return edg;
      case 'NHN':
      case 'NAHAN':
        return nahan;
      case 'MLM':
        return mlm;
      case 'DNS':
        return dns;
      case 'RELAY':
        return relay;
      case 'POOL':
        return pool;
      case 'SPIDER':
      case 'SPD':
        return spider;
      case 'NOVA':
      case 'NVA':
        return nova;
      case 'NETRA':
      case 'NTR':
        return netra;
      case 'GOZARGAH':
      case 'GZG':
        return gozargah;
      case 'SUBGEN':
        return subgen;
      case 'EDG-GW':
        return edgeGateway;
      case 'GEMINI':
        return geminiExit;
      default:
        return 0;
    }
  }

  static int deployed(CloudAccount a, String engine) {
    switch (engine.toUpperCase()) {
      case 'BPB':
        return a.bpbVersion;
      case 'EDG':
        return a.edgVersion;
      case 'NHN':
      case 'NAHAN':
        return a.nahanVersion;
      case 'MLM':
        return a.mlmVersion;
      case 'DNS':
        return a.dnsVersion;
      case 'RELAY':
        return a.relayVersion;
      case 'POOL':
        return a.poolVersion;
      case 'SPIDER':
      case 'SPD':
        return a.spiderVersion;
      case 'NOVA':
      case 'NVA':
        return a.novaVersion;
      case 'NETRA':
      case 'NTR':
        return a.netraVersion;
      case 'GOZARGAH':
      case 'GZG':
        return a.gozargahVersion;
      case 'SUBGEN':
        return a.subgenVersion;
      case 'EDG-GW':
        return a.edgeGatewayVersion;
      case 'GEMINI':
        return a.geminiExitVersion;
      default:
        return 0;
    }
  }

  /// A panel is deployed but out of date (0 = deployed before the app
  /// tracked builds, which counts as stale, not unknown).
  static bool isStale(CloudAccount a, String engine) {
    final url = workerUrl(a, engine);
    if (url == null || url.isEmpty) return false;
    return deployed(a, engine) < current(engine);
  }

  static String? workerUrl(CloudAccount a, String engine) {
    switch (engine.toUpperCase()) {
      case 'BPB':
        return a.workerUrl;
      case 'EDG':
        return a.edgWorkerUrl;
      case 'NHN':
      case 'NAHAN':
        return a.nahanWorkerUrl;
      case 'MLM':
        return a.mlmWorkerUrl;
      case 'DNS':
        return a.dnsWorkerUrl;
      case 'RELAY':
        return a.relayWorkerUrl;
      case 'POOL':
        return a.poolWorkerUrl;
      case 'SPIDER':
      case 'SPD':
        return a.spiderWorkerUrl;
      case 'NOVA':
      case 'NVA':
        return a.novaWorkerUrl;
      case 'NETRA':
      case 'NTR':
        return a.netraWorkerUrl;
      case 'GOZARGAH':
      case 'GZG':
        return a.gozargahWorkerUrl;
      case 'SUBGEN':
        return a.subgenWorkerUrl;
      case 'EDG-GW':
        return a.edgeGatewayWorkerUrl;
      case 'GEMINI':
        return a.geminiExitWorkerUrl;
      default:
        return null;
    }
  }
}
