/// Build 2177: Cloud groups — the donor's `CloudGroup` filing shape.
///
/// Donor sources (verified firsthand):
/// - `scanner/ui/cloud/PanelRows.kt` `PanelConfigs.file` (one group per fetch)
/// - `scanner/ui/cloud/GatewayRows.kt` `GatewayConfigs.file` (fetch REPLACES
///   that panel's group on the account)
/// - `scanner/data/CloudGroup.kt` / `GroupManager.cloudGroups` (model + store)
/// - `scanner/utils/NamingHelper.kt` `generateMythName` (random myth name title)
/// - `scanner/engines/gateway/GatewayModel.kt` `PANEL_TITLE` / `PANEL_CODES`
///
/// Contract file owned by the 2177 coordinator. Workers W-A (fetch), W-B
/// (groups UI) and W-C (combine) all build against this file as-is. Do not
/// rewrite it; if it needs a change, keep it minimal and say so in the log.
library;

import 'dart:convert';
import 'dart:math' show Random;

import '../core/android_core.dart';

/// Donor `GatewayModel.PANEL_TITLE`, verbatim (order = Cloud screen order).
/// BPB is the central Worker's own row; every other panel is an id on it.
const Map<String, String> panelTitles = <String, String>{
  'BPB': 'BPB',
  'EDG': 'Edge',
  'ZEU': 'Zeus',
  'SPD': 'Spider',
  'NTR': 'Netra',
  'GZG': 'Gozargah',
  'NVA': 'Nova',
  'NHN': 'Nahan',
  'MLM': 'MLM',
};

/// Donor `GatewayModel.PANEL_CODES` = all titles except BPB.
const List<String> panelCodes = <String>[
  'EDG',
  'ZEU',
  'SPD',
  'NTR',
  'GZG',
  'NVA',
  'NHN',
  'MLM',
];

/// Donor `NamingHelper.mythNames`, verbatim (Latin names; the donor reads them
/// through localized string resources, same names).
const List<String> mythNames = <String>[
  'Rostam',
  'Sohrab',
  'Kaveh',
  'Arash',
  'Siavash',
  'Fereydoun',
  'Esfandiar',
  'Jamshid',
  'Keykhosrow',
  'Garshasp',
  'Bahram',
  'Zal',
  'Tahmineh',
  'Gordafarid',
  'Rudabeh',
  'Gordiyeh',
  'Anahita',
  'Pasargad',
  'Youtab',
  'Zarbanou',
  'Artemis',
  'Atossa',
  'Artadokht',
  'Azaranahid',
  'Kassandane',
];

String generateMythName([Random? random]) {
  final r = random ?? Random();
  return mythNames[r.nextInt(mythNames.length)];
}

/// One config inside a Cloud group. Donor: `VpnNode` (id, name, uri, type,
/// engineType) as filed by `PanelConfigs.file` / `GatewayConfigs.file`.
class CloudGroupNode {
  CloudGroupNode({
    required this.id,
    required this.name,
    required this.uri,
    required this.type,
    required this.engineType,
  });

  final String id;
  final String name;
  final String uri;

  /// 'vless' or 'trojan' (donor: by URI scheme).
  final String type;

  /// Panel code, e.g. 'NTR', 'SPD', 'BPB'.
  final String engineType;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'name': name,
    'uri': uri,
    'type': type,
    'engineType': engineType,
  };

  factory CloudGroupNode.fromJson(Map<String, dynamic> json) => CloudGroupNode(
    id: json['id'] as String? ?? '',
    name: json['name'] as String? ?? '',
    uri: json['uri'] as String? ?? '',
    type: json['type'] as String? ?? 'vless',
    engineType: json['engineType'] as String? ?? '',
  );
}

/// One fetched batch of configs. Donor: `CloudGroup` (id, accountId, date,
/// title, nodes). Date format is the donor's `yyyy-MM-dd HH:mm` (US locale).
class CloudGroup {
  CloudGroup({
    required this.id,
    required this.accountId,
    required this.date,
    required this.title,
    required this.nodes,
  });

  final String id;
  final String accountId;
  final String date;
  final String title;
  final List<CloudGroupNode> nodes;

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'accountId': accountId,
    'date': date,
    'title': title,
    'nodes': nodes.map((n) => n.toJson()).toList(),
  };

  factory CloudGroup.fromJson(Map<String, dynamic> json) => CloudGroup(
    id: json['id'] as String? ?? '',
    accountId: json['accountId'] as String? ?? '',
    date: json['date'] as String? ?? '',
    title: json['title'] as String? ?? '',
    nodes:
        (json['nodes'] as List?)
            ?.whereType<Map<String, dynamic>>()
            .map(CloudGroupNode.fromJson)
            .toList() ??
        const <CloudGroupNode>[],
  );
}

String formatGroupDate(DateTime when) {
  String two(int n) => n.toString().padLeft(2, '0');
  return '${when.year}-${two(when.month)}-${two(when.day)} '
      '${two(when.hour)}:${two(when.minute)}';
}

/// Donor `PanelConfigs.nameOf`: the link's own name (fragment after '#',
/// URL-decoded); fallback is the host part after '@' before '?'.
String groupNodeNameOf(String uri) {
  final frag = uri.contains('#') ? uri.substring(uri.lastIndexOf('#') + 1) : '';
  if (frag.isNotEmpty) {
    try {
      final decoded = Uri.decodeComponent(frag);
      if (decoded.isNotEmpty) return decoded;
    } catch (_) {}
    return frag;
  }
  final afterScheme = uri.contains('://') ? uri.substring(uri.indexOf('://') + 3) : uri;
  final afterAt = afterScheme.contains('@')
      ? afterScheme.substring(afterScheme.indexOf('@') + 1)
      : afterScheme;
  return afterAt.split('?').first;
}

/// Injectable storage so tests can substitute a memory backend.
/// Production backend seals the whole groups JSON as one value in the
/// platform secret store — the same sealed-as-a-unit shape as
/// `CloudAccounts` (`cloudflare_accounts_v1`): group URIs carry the user's
/// panel UUIDs, so they are never stored in plaintext.
abstract class GroupStorage {
  Future<String?> load();
  Future<bool> save(String json);
}

class SecretStoreGroupStorage implements GroupStorage {
  @override
  Future<String?> load() => SecretStore.load(cloudGroupsSecretKey);

  @override
  Future<bool> save(String json) => SecretStore.store(cloudGroupsSecretKey, json);
}

class MemoryGroupStorage implements GroupStorage {
  String? _json;
  @override
  Future<String?> load() async => _json;
  @override
  Future<bool> save(String json) async {
    _json = json;
    return true;
  }
}

const String cloudGroupsSecretKey = 'cloud_groups_v1';

/// The Cloud-groups store. Donor: `GroupManager.cloudGroups` + save/load.
/// Newest group first (donor prepends with `add(0, group)`).
class CloudGroupStore {
  CloudGroupStore({GroupStorage? storage})
    : _storage = storage ?? SecretStoreGroupStorage();

  final GroupStorage _storage;

  Future<List<CloudGroup>> load() async {
    final raw = await _storage.load();
    if (raw == null || raw.isEmpty) return <CloudGroup>[];
    try {
      final parsed = jsonDecode(raw);
      if (parsed is List) {
        return parsed
            .whereType<Map<String, dynamic>>()
            .map(CloudGroup.fromJson)
            .toList();
      }
    } catch (_) {}
    return <CloudGroup>[];
  }

  Future<bool> save(List<CloudGroup> groups) async {
    return _storage.save(jsonEncode(groups.map((g) => g.toJson()).toList()));
  }

  /// Prepend a group (newest first) and persist. Returns the saved list.
  Future<List<CloudGroup>> insertGroup(CloudGroup group) async {
    final groups = await load();
    groups.insert(0, group);
    await save(groups);
    return groups;
  }

  /// Remove every group whose id starts with [prefix], then prepend [group].
  /// Donor `GatewayConfigs.file`: a new central-Worker fetch REPLACES that
  /// panel's group on the account.
  Future<List<CloudGroup>> replaceGroupsByPrefix(
    String prefix,
    CloudGroup group,
  ) async {
    final groups = await load();
    groups.removeWhere((g) => g.id.startsWith(prefix));
    groups.insert(0, group);
    await save(groups);
    return groups;
  }

  Future<List<CloudGroup>> removeGroup(String groupId) async {
    final groups = await load();
    groups.removeWhere((g) => g.id == groupId);
    await save(groups);
    return groups;
  }
}

/// Donor `PanelConfigs.file`: one group per fetch, filed from (name, uri)
/// links. Node ids `{engine}_{account}_{stamp}_{index}`, group id
/// `{engine}_{account}_{stamp}` (engine lowercased). Returns null when
/// [links] is empty (donor: no group is filed, "No configs came back").
/// The combine offer is the CALLER's job (donor: `CombineCoach.offer`
/// after filing) — this function only files.
Future<CloudGroup?> filePanelGroup(
  CloudGroupStore store, {
  required String accountId,
  required String engine,
  required String label,
  required List<(String, String)> links,
  DateTime? now,
  Random? random,
}) async {
  if (links.isEmpty) return null;
  final stamp = (now ?? DateTime.now()).millisecondsSinceEpoch;
  final lower = engine.toLowerCase();
  final nodes = <CloudGroupNode>[];
  for (var i = 0; i < links.length; i++) {
    final (name, uri) = links[i];
    nodes.add(
      CloudGroupNode(
        id: '${lower}_${accountId}_${stamp}_$i',
        name: '$label · $name',
        uri: uri,
        type: uri.startsWith('trojan://') ? 'trojan' : 'vless',
        engineType: engine,
      ),
    );
  }
  final group = CloudGroup(
    id: '${lower}_${accountId}_$stamp',
    accountId: accountId,
    date: formatGroupDate(now ?? DateTime.now()),
    title: generateMythName(random),
    nodes: nodes,
  );
  await store.insertGroup(group);
  return group;
}

/// Donor `GatewayConfigs.file`: central-Worker fetch. Group ids
/// `gw_<code>_<account>_<stamp>`; a new fetch replaces the panel's group.
/// Nodes are always type 'vless', engineType = code.
Future<CloudGroup> fileGatewayGroup(
  CloudGroupStore store, {
  required String accountId,
  required String code,
  required List<String> links,
  DateTime? now,
  Random? random,
}) async {
  final label = panelTitles[code] ?? code;
  final stamp = (now ?? DateTime.now()).millisecondsSinceEpoch;
  final prefix = 'gw_${code.toLowerCase()}_${accountId}_';
  final nodes = <CloudGroupNode>[];
  for (var i = 0; i < links.length; i++) {
    final uri = links[i];
    nodes.add(
      CloudGroupNode(
        id: '$prefix${stamp}_$i',
        name: '$label · ${groupNodeNameOf(uri)}',
        uri: uri,
        type: 'vless',
        engineType: code,
      ),
    );
  }
  final group = CloudGroup(
    id: '$prefix$stamp',
    accountId: accountId,
    date: formatGroupDate(now ?? DateTime.now()),
    title: generateMythName(random),
    nodes: nodes,
  );
  await store.replaceGroupsByPrefix(prefix, group);
  return group;
}
