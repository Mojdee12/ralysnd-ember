/// Build 2175 — Warp country list + real per-country ping (NAT64).
///
/// Dart side of the `WarpCountryPlugin` (Kotlin, new file — the plugin
/// owns the ported Nat64Exits / Nat64Probe logic, the gateway catalogue
/// and the SharedPreferences "nat64_exit" stores). This file is the
/// plugin client, the gateway/probe models, the pure NAT64 math
/// (prefix → endpoint, donor evidence/order/pick ranking) and the
/// country → live-Warp application through EXISTING PUBLIC APIs only.
///
/// Wiring (spec §3.2): a picked country resolves to one NAT64 endpoint
/// and is applied as a pinned peer on the cfwarp slot, on the masque
/// slot when it runs WG, and on `XrayController.warpProfile` (the
/// EmberWarpCore `--peer` path). Selection "" (Auto) clears every peer
/// and restores the 2174 behaviour (the engine scans as before).
/// Nothing here edits a controller: `setOptions(copyWith(...))` and
/// `saveWarpProfile()` are the controllers' own public entry points.
///
/// The donor is Ralysnd (MLM), GPL-3.0 — credited in Settings → Info →
/// Open Source Licenses. The 19 built-in gateways in 9 countries live
/// Kotlin-side (spec §0.1 corrected the brief's "23/10"); Dart keeps
/// only the pure math so the contract tests can pin it without a device.

import 'dart:async';

import 'package:flutter/services.dart';

import '../aether/aether_controller.dart';
import '../xray/xray_controller.dart';

/// Method channel of the new WarpCountryPlugin (Kotlin).
const String kWarpCountryChannel = 'com.ralysnd.ember/warp-country';

/// Selection values (donor Nat64Exits.DIRECT / FASTEST).
const String kWarpCountryDirect = '';
const String kWarpCountryFastest = 'fastest';

/// Cloudflare's own anycast endpoints, per protocol (donor Proto).
const String kWarpWgEndpointIp = '162.159.192.1';
const int kWarpWgEndpointPort = 2408;
const String kWarpMasqueEndpointIp = '162.159.198.1';
const int kWarpMasqueEndpointPort = 443;

/// Probe lanes (spec §2.2): the plugin's isolated AetherSlot lanes.
/// Kept here so the C-5 isolation test can pin them against the live
/// slots without an Android runtime.
const List<String> kWarpProbeDirs = [
  'warp/probe0',
  'warp/probe1',
  'warp/probe2',
  'warp/probe3',
];
const List<int> kWarpProbePorts = [20900, 20901, 20902, 20903];

/// Live slot data dirs / SOCKS ports the probe lanes must never touch.
const List<String> kWarpLiveDirs = ['cfwarp', 'aether-ralysnd', 'emberwarp'];
const List<int> kWarpLivePorts = [20870, 20810, 20850, 20851, 20853, 20854];

/// How long a probe still counts as what the gateway does now
/// (donor FRESH_MS: 6 h).
const int kWarpProbeFreshMs = 6 * 3600 * 1000;

// ── pure IPv6 math (donor Nat64Exits.keyOf / embed / endpoint) ──

List<int>? _parseIpv6Groups(List<String> parts) {
  if (parts.length != 8) return null;
  final out = <int>[];
  for (final p in parts) {
    if (p.isEmpty || p.length > 4) return null;
    final v = int.tryParse(p, radix: 16);
    if (v == null) return null;
    out.add(v);
  }
  return out;
}

/// The 8 groups of an IPv6 address, or null when it is not one.
/// Embedded-IPv4 forms are rejected: NAT64 prefixes are pure v6.
List<int>? parseIpv6Groups(String value) {
  var s = value.trim();
  if (s.startsWith('[') && s.endsWith(']')) {
    s = s.substring(1, s.length - 1);
  }
  if (s.contains('.')) return null;
  if (s.contains('::')) {
    final parts = s.split('::');
    if (parts.length != 2) return null;
    final left = parts[0].isEmpty ? <String>[] : parts[0].split(':');
    final right = parts[1].isEmpty ? <String>[] : parts[1].split(':');
    if (left.length + right.length > 7) return null;
    final missing = 8 - left.length - right.length;
    return _parseIpv6Groups([
      ...left,
      ...List<String>.filled(missing, '0'),
      ...right,
    ]);
  }
  return _parseIpv6Groups(s.split(':'));
}

/// Java-style rendering of an IPv6 address: groups in hex without
/// leading zeros, joined by ':', NO '::' compression — this is what
/// `InetAddress.getByAddress(...).hostAddress` returns Kotlin-side,
/// so Dart-computed endpoints must spell exactly the same string
/// the plugin's `pick()` returns.
String formatIpv6(List<int> groups) =>
    groups.map((g) => g.toRadixString(16)).join(':');

/// The 96 bits that identify a gateway, as hex; null when the prefix
/// is not an IPv6 prefix at all (donor keyOf).
String? warpGatewayKey(String prefix) {
  final groups = parseIpv6Groups(prefix);
  if (groups == null) return null;
  return groups
      .take(6)
      .map((g) => g.toRadixString(16).padLeft(4, '0'))
      .join();
}

/// The IPv4 address written into the gateway's prefix (donor embed):
/// `2a00:1098:2c:0:0:5::` + `162.159.192.1` →
/// `2a00:1098:2c:0:0:5:a29f:c001`. Null for a malformed prefix/IPv4.
String? embedWarpIpv4(String prefix, String ipv4) {
  final groups = parseIpv6Groups(prefix);
  if (groups == null) return null;
  final v4 = ipv4.split('.').map(int.tryParse).toList();
  if (v4.length != 4 || v4.any((o) => o == null || o < 0 || o > 255)) {
    return null;
  }
  final o = v4.map((e) => e ?? 0).toList();
  groups[6] = (o[0] << 8) | o[1];
  groups[7] = (o[2] << 8) | o[3];
  return formatIpv6(groups);
}

/// The address the core dials: `[…]:2408` (WG) or `[…]:443` (MASQUE).
String? warpGatewayEndpoint(
  String prefix, {
  String proto = 'wg',
}) {
  final isMasque = proto == 'masque';
  final embedded = embedWarpIpv4(
    prefix,
    isMasque ? kWarpMasqueEndpointIp : kWarpWgEndpointIp,
  );
  if (embedded == null) return null;
  return '[$embedded]:${isMasque ? kWarpMasqueEndpointPort : kWarpWgEndpointPort}';
}

// ── models ──

/// One NAT64 gateway (donor Nat64Exits.Gateway).
class WarpCountryGateway {
  const WarpCountryGateway({
    required this.prefix,
    required this.country,
    required this.city,
    this.provider = '',
    this.verified = false,
  });

  factory WarpCountryGateway.fromMap(Map<String, dynamic> m) =>
      WarpCountryGateway(
        prefix: (m['prefix'] as String?) ?? '',
        country: (m['country'] as String?) ?? '',
        city: (m['city'] as String?) ?? '',
        provider: (m['provider'] as String?) ?? '',
        verified: m['verified'] == true,
      );

  final String prefix;
  final String country;
  final String city;
  final String provider;
  final bool verified;

  /// The gateway's identity (donor keyOf, else the raw prefix).
  String get key => warpGatewayKey(prefix) ?? prefix;

  String? endpoint({String proto = 'wg'}) =>
      warpGatewayEndpoint(prefix, proto: proto);
}

/// One country on the picker list.
class WarpCountryInfo {
  const WarpCountryInfo({
    required this.code,
    this.verified = false,
    this.gatewayCount = 0,
  });

  factory WarpCountryInfo.fromMap(Map<String, dynamic> m) =>
      WarpCountryInfo(
        code: ((m['code'] ?? m['country']) as String?) ?? '',
        verified: m['verified'] == true,
        gatewayCount: (m['gateways'] as num?)?.toInt() ?? 0,
      );

  factory WarpCountryInfo.fromCode(String code) =>
      WarpCountryInfo(code: code);

  final String code;
  final bool verified;
  final int gatewayCount;
}

/// What the last ping found for one gateway (donor Nat64Exits.Probe).
class WarpCountryProbe {
  const WarpCountryProbe({
    this.ok = false,
    this.rttMs,
    this.mbps,
    this.exitLoc,
    this.colo,
    this.at = 0,
  });

  factory WarpCountryProbe.fromMap(Map<String, dynamic> m) =>
      WarpCountryProbe(
        ok: m['ok'] == true,
        rttMs: (m['rttMs'] as num?)?.toInt() ??
            (m['rtt'] as num?)?.toInt(),
        mbps: (m['mbps'] as num?)?.toDouble(),
        exitLoc: (m['exitLoc'] as String?) ?? (m['loc'] as String?),
        colo: m['colo'] as String?,
        at: (m['at'] as num?)?.toInt() ?? 0,
      );

  final bool ok;
  final int? rttMs;
  final double? mbps;
  final String? exitLoc;
  final String? colo;

  /// Epoch millis of the measurement.
  final int at;
}

// ── plugin client ──

/// Dart client for the WarpCountryPlugin. The [channel] is injectable
/// so tests can drive the client (and the page) without a platform.
class WarpCountryClient {
  WarpCountryClient({MethodChannel? channel})
      : channel = channel ?? const MethodChannel(kWarpCountryChannel);

  final MethodChannel channel;

  /// Countries with a gateway, verified ones first (donor countries()).
  Future<List<WarpCountryInfo>> getCountries() async {
    final list = await channel.invokeListMethod<dynamic>(
      'getCountries',
    );
    if (list == null) return const [];
    return list.map((e) {
      if (e is String) return WarpCountryInfo.fromCode(e);
      if (e is Map) {
        return WarpCountryInfo.fromMap(
          e.map((k, v) => MapEntry(k.toString(), v)),
        );
      }
      return WarpCountryInfo.fromCode(e.toString());
    }).toList();
  }

  Future<List<WarpCountryGateway>> getGateways(String country) async {
    final list = await channel.invokeListMethod<dynamic>(
      'getGateways',
      {'country': country},
    );
    if (list == null) return const [];
    return list.whereType<Map>().map((e) {
      return WarpCountryGateway.fromMap(
        e.map((k, v) => MapEntry(k.toString(), v)),
      );
    }).toList();
  }

  /// Last probes, keyed by gateway key.
  Future<Map<String, WarpCountryProbe>> getProbes() async {
    final m = await channel.invokeMapMethod<dynamic, dynamic>('getProbes');
    if (m == null) return const {};
    return m.map(
      (k, v) => MapEntry(
        k.toString(),
        v is Map
            ? WarpCountryProbe.fromMap(
                v.map((kk, vv) => MapEntry(kk.toString(), vv)),
              )
            : const WarpCountryProbe(),
      ),
    );
  }

  /// Starts a ping run (all countries, or one [country]); returns when
  /// the run finishes. Progress is observed by polling [getProbes]
  /// while this future is pending — the fixed method contract has no
  /// progress stream. Throws PlatformException with code `no_ipv6`
  /// when the device has no IPv6 route (donor no_ipv6 path).
  Future<Map<String, WarpCountryProbe>> startPing({String? country}) async {
    final m = await channel.invokeMapMethod<dynamic, dynamic>(
      'startPing',
      {'country': country},
    );
    if (m == null) return const {};
    return m.map(
      (k, v) => MapEntry(
        k.toString(),
        v is Map
            ? WarpCountryProbe.fromMap(
                v.map((kk, vv) => MapEntry(kk.toString(), vv)),
              )
            : const WarpCountryProbe(),
      ),
    );
  }

  Future<void> cancelPing() =>
      channel.invokeMethod<void>('cancelPing');

  Future<String> getSelection() async =>
      await channel.invokeMethod<String>('getSelection') ?? kWarpCountryDirect;

  Future<void> setSelection(String selection) =>
      channel.invokeMethod<void>('setSelection', {'selection': selection});

  /// The endpoint the next connection should dial for [selection]
  /// (`""` → null, `"fastest"` → best measured gateway, `"DE"` →
  /// that country's healthiest gateway). Null when nothing applies.
  Future<String?> resolveEndpoint({
    String? country,
    bool fastest = false,
    String proto = 'wg',
  }) async {
    final endpoint = await channel.invokeMethod<String>(
      'resolveEndpoint',
      {'country': country, 'fastest': fastest, 'proto': proto},
    );
    return endpoint?.isEmpty == true ? null : endpoint;
  }

  /// Whether the device has an IPv6 route (donor no_ipv6 gate).
  /// Null when the plugin does not answer (unknown — the gate stays
  /// open and a ping reports `no_ipv6` instead).
  Future<bool?> hasIpv6Route() async {
    try {
      return await channel.invokeMethod<bool>('hasIpv6Route');
    } on MissingPluginException {
      return null;
    }
  }

  /// Counts a connect outcome against the gateway the [endpoint]
  /// belongs to (donor reportOutcome / `fail_<key>`): a failed
  /// connect demotes that gateway one evidence step on the next pick.
  /// Best-effort — a plugin without the method is not an error.
  Future<void> reportOutcome({
    required String endpoint,
    required bool ok,
  }) async {
    try {
      await channel.invokeMethod<void>(
        'reportOutcome',
        {'endpoint': endpoint, 'ok': ok},
      );
    } on MissingPluginException {
      // The fail counting lives plugin-side; without it the pick
      // simply falls back to probe evidence alone.
    }
  }
}

// ── pure ranking (donor Nat64Exits.evidence / order / pick) ──

/// What the last ping says about a gateway, best first: it carried
/// the speed test (0), it answered the trace but not the download
/// (1), it was not measured lately (2), it did not answer (3).
int warpProbeEvidence(WarpCountryProbe? p, {required int nowMs}) {
  if (p == null || nowMs - p.at > kWarpProbeFreshMs) return 2;
  if (!p.ok) return 3;
  if (p.mbps != null) return 0;
  return 1;
}

/// The gateways to try, best first: probe evidence, each failed
/// connect counting as one step down, then the shortest round trip,
/// then the ones that carried WARP when the list was written.
List<WarpCountryGateway> orderWarpGateways(
  List<WarpCountryGateway> pool,
  Map<String, WarpCountryProbe> probes,
  Map<String, int> failures, {
  required int nowMs,
}) {
  final sorted = [...pool];
  sorted.sort((a, b) {
    final ea =
        warpProbeEvidence(probes[a.key], nowMs: nowMs) +
        (failures[a.key] ?? 0).clamp(0, 3);
    final eb =
        warpProbeEvidence(probes[b.key], nowMs: nowMs) +
        (failures[b.key] ?? 0).clamp(0, 3);
    if (ea != eb) return ea.compareTo(eb);
    final ra = probes[a.key]?.ok == true
        ? (probes[a.key]!.rttMs ?? _maxRtt)
        : _maxRtt;
    final rb = probes[b.key]?.ok == true
        ? (probes[b.key]!.rttMs ?? _maxRtt)
        : _maxRtt;
    if (ra != rb) return ra.compareTo(rb);
    if (a.verified != b.verified) return a.verified ? -1 : 1;
    return 0;
  });
  return sorted;
}

const int _maxRtt = 1 << 62;

/// The endpoint the next connection should dial for [selection], or
/// null for the direct (scanning) behaviour. Pure — no channel — so
/// the contract tests can pin it and the page can fall back to it
/// when the plugin cannot resolve.
String? pickWarpEndpoint({
  required String selection,
  required List<WarpCountryGateway> gateways,
  required Map<String, WarpCountryProbe> probes,
  Map<String, int> failures = const {},
  String proto = 'wg',
  required int nowMs,
}) {
  if (selection.isEmpty) return null;
  final List<WarpCountryGateway> pool;
  if (selection == kWarpCountryFastest) {
    pool = gateways.where((g) => probes[g.key]?.ok == true).toList();
    if (pool.isEmpty) {
      pool.addAll(gateways.where((g) => g.verified));
    }
    if (pool.isEmpty) pool.addAll(gateways);
  } else {
    pool = gateways
        .where((g) => g.country.toLowerCase() == selection.toLowerCase())
        .toList();
  }
  for (final g in orderWarpGateways(
    pool,
    probes,
    failures,
    nowMs: nowMs,
  )) {
    final endpoint = g.endpoint(proto: proto);
    if (endpoint != null) return endpoint;
  }
  return null;
}

/// Resolves [selection] to an endpoint: the plugin first, the pure
/// pick over the supplied catalogue when the plugin cannot answer.
Future<String?> resolveCountryEndpoint({
  required WarpCountryClient client,
  required String selection,
  required List<WarpCountryGateway> gateways,
  required Map<String, WarpCountryProbe> probes,
  String proto = 'wg',
}) async {
  if (selection.isEmpty) return null;
  try {
    final endpoint = await client.resolveEndpoint(
      country: selection == kWarpCountryFastest ? null : selection,
      fastest: selection == kWarpCountryFastest,
      proto: proto,
    );
    if (endpoint != null) return endpoint;
  } catch (_) {
    // Fall through to the pure pick below.
  }
  return pickWarpEndpoint(
    selection: selection,
    gateways: gateways,
    probes: probes,
    proto: proto,
    nowMs: DateTime.now().millisecondsSinceEpoch,
  );
}

/// Build 2175 fix C (L4): the gateway a country row reports on —
/// the best measured one, else the first listed (the catalogue's
/// verified-first order). Pure, so the contract tests can pin it.
/// A gateway beats the current best when it measured a speed the
/// best did not, a higher speed when both measured one (round trip
/// breaks the tie), or a shorter round trip when neither measured
/// a speed. Before the fix a gateway only beat the best when BOTH
/// had mbps AND rttMs, so a faster gateway without an rtt reading
/// never won the row. [gateways] must be non-empty (the page
/// guards that before calling).
WarpCountryGateway warpBestMeasuredGateway(
  List<WarpCountryGateway> gateways,
  Map<String, WarpCountryProbe> probes,
) {
  WarpCountryGateway? best;
  for (final g in gateways) {
    final p = probes[g.key];
    if (p == null || !p.ok) continue;
    if (best == null) {
      best = g;
      continue;
    }
    final bp = probes[best.key]!;
    final better = (p.mbps != null && bp.mbps == null) ||
        (p.mbps != null &&
            bp.mbps != null &&
            (p.mbps! > bp.mbps! ||
                (p.mbps == bp.mbps &&
                    p.rttMs != null &&
                    bp.rttMs != null &&
                    p.rttMs! < bp.rttMs!))) ||
        (p.mbps == null &&
            bp.mbps == null &&
            p.rttMs != null &&
            bp.rttMs != null &&
            p.rttMs! < bp.rttMs!);
    if (better) best = g;
  }
  return best ?? gateways.first;
}

// ── country → live Warp ──

/// Applies [selection] to every live Warp path through existing
/// public APIs only, and persists the selection plugin-side.
/// Returns the endpoint applied, or null for Auto (peers cleared).
///
/// - `""` (Auto): clears the peer on both slots and on the Warp
///   profile — the 2174 behaviour (the engine scans as before).
/// - `"fastest"`: the best measured gateway's endpoint.
/// - `"DE"`: that country's healthiest gateway's endpoint.
/// The masque slot takes the peer only when it runs WG (spec D-3:
/// a MASQUE-protocol run with a NAT64 peer is out of 2175 scope).
///
/// Build 2175 fix C (M2): when endpoint resolution fails for a
/// non-empty selection, this THROWS instead of silently falling
/// back to Auto — the previous peer stays in force, the selection
/// is left unpersisted (unapplied), and the caller shows the
/// error. Before the fix the `endpoint == null` branch cleared
/// the peer while the selection stayed persisted and the country
/// page kept showing the country as selected.
Future<String?> applyCountryToWarp({
  required AetherController cfwarp,
  required AetherController masque,
  required XrayController xray,
  required String selection,
  WarpCountryClient? client,
}) async {
  final c = client ?? WarpCountryClient();
  String? endpoint;
  if (selection.isNotEmpty) {
    try {
      final gateways = await c.getGateways(
        selection == kWarpCountryFastest ? '' : selection,
      );
      final probes = await c.getProbes();
      endpoint = await resolveCountryEndpoint(
        client: c,
        selection: selection,
        gateways: gateways,
        probes: probes,
      );
    } catch (_) {
      endpoint = null;
    }
    if (endpoint == null) {
      throw StateError(
        'Could not resolve an endpoint for $selection — the previous '
        'peer is still in force. Check the connection and try again.',
      );
    }
  }
  try {
    await c.setSelection(selection);
  } catch (_) {
    // Selection persistence is plugin-side; a missing plugin must
    // not block applying the peer the user just picked.
  }
  if (endpoint == null) {
    await cfwarp.setOptions(cfwarp.options.copyWith(clearPeer: true));
    if (masque.options.protocol == 'wg') {
      await masque.setOptions(masque.options.copyWith(clearPeer: true));
    }
    xray.warpProfile.peer = '';
  } else {
    await cfwarp.setOptions(cfwarp.options.copyWith(peer: endpoint));
    if (masque.options.protocol == 'wg') {
      await masque.setOptions(masque.options.copyWith(peer: endpoint));
    }
    xray.warpProfile.peer = endpoint;
  }
  await xray.saveWarpProfile();
  return endpoint;
}

/// Re-applies the stored country peer after a quick-start run:
/// `runWarpQuickStart2162` pins each slot's scan winner as `peer`,
/// overwriting a country peer (spec §3.2). Call this after any
/// quick-start run; `warp_quick_start.dart` itself is untouched.
///
/// Build 2175 fix C (H2): an Auto selection ("" — including an
/// unreadable one) is a NO-OP that returns null: there is no
/// country peer to re-apply, and applying Auto would CLEAR the
/// peers the quick-start just pinned. Throws when a stored
/// non-Auto selection cannot be resolved (see
/// [applyCountryToWarp]) — the caller reports it.
Future<String?> reapplyCountryAfterQuickStart({
  required AetherController cfwarp,
  required AetherController masque,
  required XrayController xray,
  WarpCountryClient? client,
}) async {
  final c = client ?? WarpCountryClient();
  String selection = kWarpCountryDirect;
  try {
    selection = await c.getSelection();
  } catch (_) {
    // Unknown selection reads as Auto: nothing to re-apply.
  }
  if (selection.isEmpty) return null;
  return applyCountryToWarp(
    cfwarp: cfwarp,
    masque: masque,
    xray: xray,
    selection: selection,
    client: c,
  );
}

/// The endpoint a failed connect should demote, or null when no
/// country peer was in force. Build 2175 fix C (H3): the gate for
/// [recordWarpConnectFailure] — pure, so the contract tests can
/// pin it without a channel. A country peer is in force only when
/// a non-Auto selection is stored AND a peer was attempted; the
/// plugin itself no-ops for an endpoint that belongs to no
/// gateway (donor Nat64Exits.reportOutcome returns early), so a
/// stale selection behind a hand-pinned peer is harmless.
String? warpConnectFailureEndpoint({
  required String? peer,
  required String selection,
}) {
  if (selection.isEmpty) return null;
  if (peer == null || peer.isEmpty) return null;
  return peer;
}

/// Records a connect failure while a country peer is in force, so
/// the next pick demotes that gateway (call-site knowledge only —
/// no controller edit). Call only when the connect this call site
/// triggered threw AND a country peer was in force.
Future<void> recordWarpConnectFailure({
  required WarpCountryClient client,
  required String endpoint,
}) =>
    client.reportOutcome(endpoint: endpoint, ok: false);
