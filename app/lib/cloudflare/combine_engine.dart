/// Build 2177 (W-C): combining a config with clean IPs — a Dart
/// port of the donor's `data/CombineEngine.kt` (`CombineEngine`),
/// as a library rather than a button's onClick.
///
/// The build rule, donor-verbatim (CombineEngine.kt:30-35): the
/// address is swapped for the clean IP and the ORIGINAL host is
/// preserved as `sni=` and `host=` so the TLS handshake still
/// presents the name the server expects — that pairing is the
/// whole trick, and dropping either half produces a config that
/// connects to nothing. The path is NOT rewritten.
///
/// Ported, function for function:
///   - `rewrite` (:48-125) — vless/trojan string surgery:
///     address → clean IP, port → the port that answered (or the
///     config's own, default 443), `sni=`/`host=` inserted ONLY
///     if absent, matched strictly on param name (a plain
///     `contains("host=")` would also match the `#remark` and
///     `xhost=`/`myhost=`), remark `#` → new name.
///   - `rewriteVmess` (:131-160) — base64 JSON: `add` → IP,
///     `port`, `host`/`sni` filled from the original `add` when
///     blank, `ps` → name.
///   - `rewriteLegacyShadowsocks` (:166-191) — re-encode
///     `method:password@IP:port`, format unchanged.
///   - `combine` (:215-244) — FULL cross product node × IP,
///     name `"<node> [<ip>]"`, fresh UUID, `withParams(...)`
///     writes per-IP handshake params into the query.
///   - `measureHealthy` (:296-337) — semaphore 3, keep delay > 0,
///     stamp `"<ms>ms"` (here: the ms rides [MeasuredNode]).
///   - `portsOf` — probe exactly the ports the configs ask for,
///     most-used first, `[443]` when none is known.
///   - `diagnose` — why a run produced nothing, from observable
///     conditions only, in plain words.
///
/// Divergences from the donor, recorded:
///   - `handshakeFor` (donor: `CfNetManager.handshakeParams` —
///     the ECH/fragment handshake the scan proved for an
///     address) defaults to no params: Ember has no CfNet
///     equivalent, so nothing is written. A combine therefore
///     measures with whatever the config already carries.
///   - `portFor` defaults to null (the config's own port): the
///     Ember clean-IP probe does not discover per-IP ports the
///     way the donor scanner does — `testDelay` dials the
///     config's own port.
///   - The combined group is filed AFTER measuring, not before:
///     the donor files first so a killed run resumes measuring
///     the filed group; this flow is one foreground run, so only
///     healthy nodes are filed at all (filing a group of dead
///     combinations would be the lie the donor's coach rule
///     forbids). Group id `cmb_<sourceGroupId>_<stamp>`,
///     title = the source group's title (donor ScannerTab.kt:835
///     `title = sourceTitle`).
///   - `CloudGroupNode` has no `groupTitle` field (the donor's
///     `VpnNode.groupTitle` lives on the filed group here) and
///     no `delay` field (the delay rides [MeasuredNode]).
///   - Percent-encoding uses Dart's `Uri.encodeComponent`
///     where the donor uses `android.net.Uri.encode`: strictly
///     encoded, decodes identically.
///   - Transfer (donor ScannerTab.kt:862-897: healthy nodes → the
///     connection list) lives in `combine_flow.dart`; the pure
///     part — exact-URI dedupe — is [dedupeUris] here.
///   - No telemetry, no activity logging; nothing here logs a
///     full URI (credentials ride in them). Counts + IPs only.
library;

import 'dart:convert';
import 'dart:math' show Random;

import 'cloud_groups.dart';

/// A combined config that answered, with the delay that proved
/// it. The donor stamps the delay on the node (`"<ms>ms"`);
/// Ember's [CloudGroupNode] carries no delay field, so it rides
/// alongside instead. [node] is the filed node; [delayMs] > 0.
class MeasuredNode {
  const MeasuredNode({required this.node, required this.delayMs});

  final CloudGroupNode node;
  final int delayMs;
}

/// Donor `CombineEngine.rewrite`: one config on one clean IP.
String rewrite(String uri, String ip, String newName, {int? port}) {
  final trimmed = uri.trim();
  if (trimmed.toLowerCase().startsWith('vmess://')) {
    return rewriteVmess(trimmed, ip, newName, port: port) ?? uri;
  }
  if (trimmed.toLowerCase().startsWith('ss://') &&
      !_hasPlainAuthority(trimmed)) {
    return rewriteLegacyShadowsocks(trimmed, ip, newName, port: port) ?? uri;
  }

  var newUri = trimmed;
  try {
    final schemeIndex = newUri.indexOf('://');
    if (schemeIndex == -1) return uri;
    final atIndex = newUri.indexOf('@', schemeIndex);
    if (atIndex == -1) return uri;

    final endOfHostPortIndex = <int>[
      newUri.indexOf('/', atIndex),
      newUri.indexOf('?', atIndex),
      newUri.indexOf('#', atIndex),
      newUri.length,
    ].where((i) => i != -1).reduce((a, b) => a < b ? a : b);

    final hostPort = newUri.substring(atIndex + 1, endOfHostPortIndex);
    final portIndex = hostPort.lastIndexOf(':');
    final originalHost = portIndex != -1
        ? hostPort.substring(0, portIndex)
        : hostPort;
    // The port the scan actually got through on wins over the
    // config's own. Cloudflare proxies all its TLS ports to the
    // same origin, so an exit that only opened on 2053 still
    // reaches this worker — but only if the config asks for 2053.
    final effectivePort = port?.toString() ??
        (portIndex != -1 ? hostPort.substring(portIndex + 1) : '443');
    final newHostPort = ip.contains(':')
        ? '[$ip]:$effectivePort'
        : '$ip:$effectivePort';

    newUri = newUri.substring(0, atIndex + 1) +
        newHostPort +
        newUri.substring(endOfHostPortIndex);

    void insertParam(String param) {
      final qIndex = newUri.indexOf('?');
      final hIndex = newUri.indexOf('#');
      final insertPos = qIndex != -1
          ? qIndex + 1
          : (hIndex != -1 ? hIndex : newUri.length);
      final prefix = qIndex == -1 ? '?' : '';
      final suffix = qIndex != -1 ? '&' : '';
      newUri = newUri.substring(0, insertPos) +
          prefix +
          param +
          suffix +
          newUri.substring(insertPos);
    }

    /// Is this parameter already in the QUERY? A plain
    /// `contains("host=")` over the whole link also matches the
    /// `#remark` and `xhost=`/`myhost=` in the query — either
    /// way the parameter is then not written, and the config
    /// connects to a clean IP while telling the edge nothing
    /// about which name it wants.
    bool hasQueryParam(String name) {
      final q = newUri.indexOf('?');
      if (q == -1) return false;
      final end = newUri.indexOf('#', q);
      final queryEnd = end == -1 ? newUri.length : end;
      return newUri
          .substring(q + 1, queryEnd)
          .split('&')
          .any(
            (part) =>
                part.split('=').first.trim().toLowerCase() ==
                name.toLowerCase(),
          );
    }

    if (!hasQueryParam('sni')) insertParam('sni=$originalHost');
    if (!hasQueryParam('host')) insertParam('host=$originalHost');

    final hashIndex = newUri.indexOf('#');
    final encodedName = Uri.encodeComponent(newName);
    newUri = hashIndex != -1
        ? '${newUri.substring(0, hashIndex)}#$encodedName'
        : '$newUri#$encodedName';
  } catch (_) {
    return uri;
  }
  return newUri;
}

/// True for the SIP002 spelling of `ss://`, whose host really is
/// in the URI. Donor `CombineEngine.hasPlainAuthority`.
bool _hasPlainAuthority(String uri) {
  final schemeEnd = uri.indexOf('://');
  if (schemeEnd == -1) return false;
  final body = uri.substring(schemeEnd + 3).split('#').first;
  return body.contains('@');
}

/// Tolerant base64: these links appear both padded and unpadded,
/// URL-safe and not. Donor `CombineEngine.decodeB64`.
String? _decodeB64(String raw) {
  final cleaned = raw
      .trim()
      .replaceAll('-', '+')
      .replaceAll('_', '/')
      .replaceAll(RegExp(r'\s'), '');
  if (cleaned.isEmpty) return null;
  final padded = cleaned.padRight((cleaned.length + 3) ~/ 4 * 4, '=');
  try {
    return utf8.decode(base64.decode(padded));
  } catch (_) {
    return null;
  }
}

/// Base64 without padding or wrapping. Donor: `Base64.NO_WRAP or
/// Base64.NO_PADDING`.
String _encodeB64NoPad(String text) =>
    base64.encode(utf8.encode(text)).replaceAll('=', '');

/// Donor `CombineEngine.rewriteVmess`: `vmess://<base64 JSON>` —
/// rewritten as JSON, since there is no authority to edit.
/// `add` becomes the clean IP and `port` the one that answered;
/// `host` and `sni` take the ORIGINAL address when they are
/// empty; `ps` is updated too. Null when the link does not parse
/// (the caller then returns the original URI).
String? rewriteVmess(
  String uri,
  String ip,
  String newName, {
  int? port,
}) {
  try {
    final body = uri.substring('vmess://'.length).split('#').first;
    final decoded = _decodeB64(body);
    if (decoded == null) return null;
    final json = jsonDecode(decoded);
    if (json is! Map<String, dynamic>) return null;
    final originalHost = (json['add'] as String?) ?? '';
    if (originalHost.isEmpty) return null;
    json['add'] = ip;
    if (port != null) json['port'] = port.toString();
    if ((json['host'] as String? ?? '').isEmpty) {
      json['host'] = originalHost;
    }
    if ((json['sni'] as String? ?? '').isEmpty) {
      json['sni'] = originalHost;
    }
    json['ps'] = newName;
    return 'vmess://${_encodeB64NoPad(jsonEncode(json))}#'
        '${Uri.encodeComponent(newName)}';
  } catch (_) {
    return null;
  }
}

/// Donor `CombineEngine.rewriteLegacyShadowsocks`: legacy
/// `ss://<base64 of method:password@host:port>`. Re-encoded
/// rather than upgraded to SIP002: some cores still only read
/// this spelling, and a combine is not the place to change a
/// link's format under the user. Null when it does not parse.
String? rewriteLegacyShadowsocks(
  String uri,
  String ip,
  String newName, {
  int? port,
}) {
  try {
    final body = uri
        .substring('ss://'.length)
        .split('#')
        .first
        .split('?')
        .first;
    final decoded = _decodeB64(body);
    final split = decoded?.lastIndexOf('@') ?? -1;
    if (decoded == null || split == -1) return null;
    final credentials = decoded.substring(0, split);
    final endpoint = decoded.substring(split + 1);
    final portSep = endpoint.lastIndexOf(':');
    final originalPort =
        portSep != -1 ? endpoint.substring(portSep + 1) : '443';
    final effectivePort = port?.toString() ?? originalPort;
    return 'ss://${_encodeB64NoPad('$credentials@$ip:$effectivePort')}#'
        '${Uri.encodeComponent(newName)}';
  } catch (_) {
    return null;
  }
}

/// Donor `CombineEngine.withParams`: [uri] with [params] set in
/// its query (a null value removes the parameter), everything
/// else — the order of the other parameters, their spelling, the
/// remark — exactly as it was. Values are percent-encoded: a raw
/// `+` in `ech=cloudflare-ech.com+udp://1.1.1.1` would read back
/// as a space. `vmess://` is edited as its JSON. Any other link
/// comes back unchanged.
String withParams(String uri, Map<String, String?> params) {
  if (params.isEmpty) return uri;
  final trimmed = uri.trim();
  if (trimmed.toLowerCase().startsWith('vmess://')) {
    return _withVmessParams(trimmed, params) ?? uri;
  }
  final lower = trimmed.toLowerCase();
  if (!lower.startsWith('vless://') && !lower.startsWith('trojan://')) {
    return uri;
  }
  final hash = trimmed.indexOf('#');
  final hashIndex = hash == -1 ? trimmed.length : hash;
  final head = trimmed.substring(0, hashIndex);
  final remark = trimmed.substring(hashIndex);
  final q = head.indexOf('?');
  final base = q == -1 ? head : head.substring(0, q);
  final names = params.keys.map((k) => k.toLowerCase()).toSet();
  final kept = (q == -1 ? <String>[] : head.substring(q + 1).split('&'))
      .where(
        (part) =>
            part.isNotEmpty &&
            !names.contains(part.split('=').first.toLowerCase()),
      )
      .toList();
  final added = <String>[];
  params.forEach((key, value) {
    if (value != null) added.add('$key=${Uri.encodeComponent(value)}');
  });
  final query = [...kept, ...added].join('&');
  return base + (query.isEmpty ? '' : '?$query') + remark;
}

String? _withVmessParams(String uri, Map<String, String?> params) {
  try {
    final body = uri.substring('vmess://'.length).split('#').first;
    final decoded = _decodeB64(body);
    if (decoded == null) return null;
    final json = jsonDecode(decoded);
    if (json is! Map<String, dynamic>) return null;
    params.forEach((key, value) {
      if (value == null) {
        json.remove(key);
      } else {
        json[key] = value;
      }
    });
    final remark = uri.contains('#')
        ? uri.substring(uri.indexOf('#'))
        : '';
    return 'vmess://${_encodeB64NoPad(jsonEncode(json))}$remark';
  } catch (_) {
    return null;
  }
}

String _newUuidV4([Random? random]) {
  final r = random ?? Random.secure();
  final bytes = List<int>.generate(16, (_) => r.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = bytes
      .map((b) => b.toRadixString(16).padLeft(2, '0'))
      .join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
      '${hex.substring(12, 16)}-${hex.substring(16, 20)}-'
      '${hex.substring(20)}';
}

/// Donor `CombineEngine.combine`: every source config against
/// every IP, named so the pairing is readable in the list.
/// [groupTitle] is carried by the filed group, not the node —
/// Ember's [CloudGroupNode] has no group title field.
List<CloudGroupNode> combine(
  List<CloudGroupNode> sourceNodes,
  List<String> ips,
  String groupTitle, {
  int? Function(String ip)? portFor,
  Map<String, String?> Function(CloudGroupNode node, String ip)?
  handshakeFor,
  Random? random,
}) {
  final out = <CloudGroupNode>[];
  for (final node in sourceNodes) {
    for (final ip in ips) {
      final newName = '${node.name} [$ip]';
      final rewritten = rewrite(
        node.uri,
        ip,
        newName,
        port: portFor?.call(ip),
      );
      final withHandshake = handshakeFor == null
          ? rewritten
          : withParams(rewritten, handshakeFor(node, ip));
      out.add(
        CloudGroupNode(
          id: _newUuidV4(random),
          name: newName,
          uri: withHandshake,
          type: node.type,
          engineType: node.engineType,
        ),
      );
    }
  }
  return out;
}

/// The dial port a URI asks for, or null when it names none.
/// Used by [portsOf] and [diagnoseCombine]; the VMess / legacy-SS
/// branches decode the blob the same way their rewriters do.
int? _portOf(String uri) {
  try {
    final trimmed = uri.trim();
    final lower = trimmed.toLowerCase();
    if (lower.startsWith('vmess://')) {
      final decoded = _decodeB64(
        trimmed.substring('vmess://'.length).split('#').first,
      );
      if (decoded == null) return null;
      final json = jsonDecode(decoded);
      if (json is! Map<String, dynamic>) return null;
      final raw = json['port'];
      if (raw is int) return raw;
      return int.tryParse((raw as String?) ?? '');
    }
    if (lower.startsWith('ss://') && !_hasPlainAuthority(trimmed)) {
      final decoded = _decodeB64(
        trimmed.substring('ss://'.length).split('#').first.split('?').first,
      );
      final split = decoded?.lastIndexOf('@') ?? -1;
      if (decoded == null || split == -1) return null;
      final endpoint = decoded.substring(split + 1);
      final sep = endpoint.lastIndexOf(':');
      if (sep == -1) return null;
      return int.tryParse(endpoint.substring(sep + 1));
    }
    final at = trimmed.indexOf('@');
    if (at == -1) return null;
    final end = <int>[
      trimmed.indexOf('/', at),
      trimmed.indexOf('?', at),
      trimmed.indexOf('#', at),
      trimmed.length,
    ].where((i) => i != -1).reduce((a, b) => a < b ? a : b);
    final hostPort = trimmed.substring(at + 1, end);
    final sep = hostPort.lastIndexOf(':');
    if (sep == -1) return null;
    return int.tryParse(hostPort.substring(sep + 1));
  } catch (_) {
    return null;
  }
}

/// The address a URI dials, or '' when it names none (VMess
/// `add`, otherwise the authority host). Used by
/// [diagnoseCombine] only.
String _addressOf(String uri) {
  try {
    final trimmed = uri.trim();
    if (trimmed.toLowerCase().startsWith('vmess://')) {
      final decoded = _decodeB64(
        trimmed.substring('vmess://'.length).split('#').first,
      );
      if (decoded == null) return '';
      final json = jsonDecode(decoded);
      if (json is! Map<String, dynamic>) return '';
      return (json['add'] as String?) ?? '';
    }
    if (trimmed.toLowerCase().startsWith('ss://') &&
        !_hasPlainAuthority(trimmed)) {
      final decoded = _decodeB64(
        trimmed.substring('ss://'.length).split('#').first.split('?').first,
      );
      final split = decoded?.lastIndexOf('@') ?? -1;
      if (decoded == null || split == -1) return '';
      final endpoint = decoded.substring(split + 1);
      final sep = endpoint.lastIndexOf(':');
      return sep == -1 ? endpoint : endpoint.substring(0, sep);
    }
    final at = trimmed.indexOf('@');
    if (at == -1) return '';
    final end = <int>[
      trimmed.indexOf('/', at),
      trimmed.indexOf('?', at),
      trimmed.indexOf('#', at),
      trimmed.length,
    ].where((i) => i != -1).reduce((a, b) => a < b ? a : b);
    final hostPort = trimmed.substring(at + 1, end);
    final sep = hostPort.lastIndexOf(':');
    return sep == -1 ? hostPort : hostPort.substring(0, sep);
  } catch (_) {
    return '';
  }
}

/// Donor `CombineEngine.portsOf`: which ports a group of configs
/// uses. A scan that only ever probes 443 is useless to a group
/// whose workers answer on 2053 — so probe exactly what the
/// configs ask for, most-used first. `[443]` when none is known.
List<int> portsOf(List<CloudGroupNode> nodes) {
  final counted = <int, int>{};
  for (final node in nodes) {
    final port = _portOf(node.uri);
    if (port != null && port >= 1 && port <= 65535) {
      counted[port] = (counted[port] ?? 0) + 1;
    }
  }
  if (counted.isEmpty) return const [443];
  final entries = counted.entries.toList()
    ..sort((a, b) => b.value.compareTo(a.value));
  return entries.map((e) => e.key).toList();
}

/// Donor `CombineEngine.measureHealthy`: measures every combined
/// config through a real proxied request and keeps the ones that
/// answer. [delayFor] is ms for one real request through [uri]
/// (> 0 = answered; ≤ 0 = no answer — the production function is
/// `testDelay` on a `Profile` built from the URI). At most
/// [concurrency] (donor: 3) in flight — these are real
/// handshakes against the same edge, and more than that reads as
/// concurrent-connection abuse and comes back as inflated
/// numbers. Returns the healthy ones in input order, with the
/// delay that proved each. [onProgress] fires after each node
/// settles.
Future<List<MeasuredNode>> measureHealthy(
  List<CloudGroupNode> nodes, {
  required Future<int> Function(String uri) delayFor,
  int concurrency = 3,
  void Function(int done, int total)? onProgress,
}) async {
  final healthy = <MeasuredNode>[];
  var done = 0;
  final total = nodes.length;
  for (var i = 0; i < nodes.length; i += concurrency) {
    final batch = nodes.sublist(
      i,
      (i + concurrency).clamp(0, nodes.length),
    );
    final settled = await Future.wait(
      batch.map((node) async {
        try {
          final ms = await delayFor(node.uri);
          if (ms > 0) return MeasuredNode(node: node, delayMs: ms);
          return null;
        } catch (_) {
          return null;
        } finally {
          done++;
          onProgress?.call(done, total);
        }
      }),
    );
    healthy.addAll(settled.whereType<MeasuredNode>());
  }
  return healthy;
}

/// File the healthy combined nodes as a new Cloud group, newest
/// first. Group id `cmb_<sourceGroupId>_<stamp>` (the `cmb_`
/// prefix the 2177 contract reserves for combined groups);
/// node ids are the UUIDs [combine] assigned. The title is the
/// source group's (donor ScannerTab.kt:835). Returns null when
/// there is nothing to file — no group is filed for zero nodes,
/// the same rule as `filePanelGroup` on empty links.
Future<CloudGroup?> fileCombinedGroup(
  CloudGroupStore store, {
  required CloudGroup source,
  required List<CloudGroupNode> nodes,
  DateTime? now,
}) async {
  if (nodes.isEmpty) return null;
  final when = now ?? DateTime.now();
  final stamp = when.millisecondsSinceEpoch;
  final group = CloudGroup(
    id: 'cmb_${source.id}_$stamp',
    accountId: source.accountId,
    date: formatGroupDate(when),
    title: source.title,
    nodes: nodes,
  );
  await store.insertGroup(group);
  return group;
}

/// Donor `CombineEngine.diagnose`: why a scan or a combine
/// produced nothing, in one sentence the user can act on.
/// Guessing is worse than silence, so each branch is a condition
/// the app can actually observe. The last one is the honest "we
/// do not know", and it still names the next move.
String diagnoseCombine({
  required String baseConfig,
  required int testedCount,
  required int foundCount,
  required int combinedCount,
  required int healthyCount,
  bool tunnelRunning = false,
}) {
  if (baseConfig.trim().isEmpty) {
    return 'The base config is empty — pick a config first.';
  }
  final address = _addressOf(baseConfig);
  if (address.isEmpty) {
    return 'The base config could not be parsed.';
  }
  if (address == '127.0.0.1') {
    return 'This config already points at the local machine '
        '(127.0.0.1) — combining it makes no sense. '
        'Pick a direct config.';
  }
  if (tunnelRunning) {
    return 'A tunnel is up, and scanning from inside it measures '
        'the tunnel, not the line. Disconnect and scan again.';
  }
  if (testedCount == 0) {
    return 'No IP was tested — check the device connection and try again.';
  }
  if (foundCount == 0) {
    return 'None of the $testedCount IPs tested answered. The line '
        'may have just blocked the Cloudflare range — try again, '
        'or raise the count so a working address is found.';
  }
  if (combinedCount == 0) {
    return 'Working IPs were found, but no combination could be '
        'built — the group had no configs to combine.';
  }
  if (healthyCount == 0) {
    return '$combinedCount combinations were built, but none '
        'answered. The base config itself probably does not work '
        'on this line — check it, then try again.';
  }
  return 'Nothing was built — try once more.';
}

/// The pure half of the transfer (donor ScannerTab.kt:862-897):
/// drop every candidate URI that is already on the connection
/// list, by EXACT string compare — the same dedupe rule as the
/// group page. [existingUris] is the connection list's URIs
/// (`profileToLink` per stored profile). Candidates are also
/// deduped against each other, first occurrence kept.
List<String> dedupeUris(
  List<String> candidates,
  Set<String> existingUris,
) {
  final seen = <String>{};
  final out = <String>[];
  for (final uri in candidates) {
    if (existingUris.contains(uri)) continue;
    if (seen.add(uri)) out.add(uri);
  }
  return out;
}
