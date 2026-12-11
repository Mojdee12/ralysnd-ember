/// The build-2181 (F9) L3 bridge config: sing-box as a libbox
/// library (not the loopback-SOCKS sidecar) carrying a WireGuard
/// or Tailscale profile at L3 — TUN inbound fed by the
/// VpnService fd, pre-match `route` straight to the
/// WireGuard/Tailscale endpoint, no SOCKS hop, no L3→L4
/// translation, no `bridge` outbound (root-only on Android,
/// design §5 — never emitted here).
///
/// Every shape here was validated against the real sing-box
/// 1.14.4 binary during design (`sing-box check`, design
/// §3: shapes A/B/F/I/J pass): the TUN inbound + WireGuard
/// endpoint + DNS-via-endpoint + pre-match route. The one
/// deliberate deviation from design §3.3's shape I is the
/// TUN stack: design §1.7 directs the implementer to emit
/// `system` (verified on device; `gvisor` is the fallback),
/// and shape J (I with `stack: system`) passes `check` too.
///
/// Bridge mode has no Xray core, so its DNS is sing-box's
/// own `dns` block routed THROUGH the WireGuard/Tailscale
/// endpoint (design §1.7) — this is a new path's DNS, not a
/// change to v2rayNG's DNS on the Xray path, which this file
/// never touches. The WG private key travels the in-memory
/// Profile (vault-overlaid by the controller, store_secrets
/// S-1) — this file writes no secret anywhere; the emitted
/// map is handed to the bridge service over the platform
/// channel only, never to disk.
///
/// Default-off law: nothing here runs unless the controller's
/// bridge dispatch (XraySettings.l3BridgeEnabled) routes a
/// WireGuard/Tailscale connect through it; gate OFF = the
/// Xray pipeline byte-identical to 2180.

import '../smart_iran/smart_iran.dart';
import 'xray_models.dart';

/// The TUN interface the bridge service establishes — the
/// same constants CoreService.startTunnel uses, so the two
/// paths present one interface to the system.
const bridgeTunAddressV4 = '172.19.0.1/30';
const bridgeTunAddressV6 = 'fdfe:dcba:9876::1/126';
const bridgeTunDnsAddress = '172.19.0.2';

/// The bridge-mode DNS server, reached through the endpoint
/// (design §3.3 shape F/I).
const bridgeDnsServer = '8.8.8.8';

/// The WireGuard endpoint's MTU (design §3.3 — the profile
/// MTU feeds the TUN inbound instead, clamped 1280..1500).
const bridgeWireGuardEndpointMtu = 1408;

/// True when this profile can run the bridge path at all:
/// WireGuard or Tailscale only. Every other protocol runs
/// the normal Xray path with the gate on (inert + honest —
/// the controller journals the reason; see
/// [bridgeConfigError] for the unservable cases within the
/// two bridgeable protocols).
bool isBridgeProfile(Profile p) =>
    p.protocol == Protocol.wireguard || p.protocol == Protocol.tailscale;

/// The libbox endpoint tag this profile bridges through.
String bridgeEndpointTag(Profile p) =>
    p.protocol == Protocol.tailscale ? 'ts-ep' : 'wg-ep';

/// Plain-language reason this profile cannot be served by
/// the L3 bridge, or null when the config can be built.
/// Checked before any service starts, so the user hears the
/// real reason instead of a dead tunnel — the
/// `singBoxConfigError()` pattern (singbox_config.dart:79).
String? bridgeConfigError(Profile p) {
  if (!isBridgeProfile(p)) {
    return 'L3 bridge applies only to WireGuard / Tailscale '
        'profiles — ${p.name} runs on the normal path.';
  }
  if (p.protocol == Protocol.wireguard) {
    if (p.secretKey.isEmpty) {
      return 'The WireGuard profile ${p.name} has no private '
          'key, so the L3 bridge cannot start it.';
    }
    if (p.localAddress.trim().isEmpty) {
      return 'The WireGuard profile ${p.name} has no assigned '
          'address, so the L3 bridge cannot start it.';
    }
    if (p.address.trim().isEmpty || p.peerPublicKey.isEmpty) {
      return 'The WireGuard profile ${p.name} has no peer, so '
          'the L3 bridge cannot start it.';
    }
    if (p.port < 1 || p.port > 65535) {
      return 'The WireGuard profile ${p.name} has no valid peer '
          'port, so the L3 bridge cannot start it.';
    }
  } else {
    if (p.tailscaleAuthKey.isEmpty) {
      return 'The Tailscale profile ${p.name} has no auth key, '
          'so the L3 bridge cannot start it.';
    }
  }
  return null;
}

/// The TUN inbound's per-app lists, resolved from the
/// stored routing choice with CoreService.applyApps'
/// semantics (the same store, the same fall-through): only
/// mode with a non-empty Only set → include_package; only
/// mode with an empty Only set → all apps (the Builder
/// fall-through, journaled natively — never an empty allow
/// list, which would loop the app into its own VPN);
/// exclude mode → exclude_package = this app + the Bypass
/// set. Exactly one of the two lists is ever populated.
({List<String> include, List<String> exclude}) bridgePackageLists({
  required bool onlyChosen,
  required Set<String> only,
  required Set<String> bypass,
  String ownPackage = 'com.ralysnd.ember',
}) {
  if (onlyChosen) {
    final included =
        only.where((p) => p.isNotEmpty && p != ownPackage).toList()..sort();
    if (included.isNotEmpty) {
      return (include: included, exclude: const []);
    }
    // Empty Only set: fall through to all apps, like
    // CoreService.applyApps — the exclude list still
    // keeps this app out of its own tunnel.
    return (include: const [], exclude: [ownPackage]);
  }
  final excluded = {
    ownPackage,
    ...bypass.where((p) => p.isNotEmpty),
  }.toList()
    ..sort();
  return (include: const [], exclude: excluded);
}

/// Build 2185 (M-A): the Smart Iran per-app merge on the
/// bridge connect path, as a pure function so the exact
/// composition the controller ships is regression-tested by
/// effect. [lists] is [bridgePackageLists]' output for the
/// stored routing, [bypass] the stored Bypass set, [outside]
/// the installed outside apps for this attempt.
///
/// OFF (or no outside apps): [lists] unchanged — the stored
/// routing rides exactly as before Smart Iran existed.
/// Exclude mode: outside apps join the exclude list.
/// Include mode: outside apps are filtered out of the
/// include list — and when that filtering empties it (the
/// Only set was solely outside apps), the merge falls
/// through to exclude mode with own + Bypass + outside,
/// mirroring CoreService/XrayVpnService `applyApps` (whose
/// effective exclude set is bypass + outside, own package
/// always disallowed). Before 2185 this case produced
/// `(include: [], exclude: [])` — an all-apps TUN that
/// tunnelled the very Iranian apps Smart Iran keeps out.
({List<String> include, List<String> exclude}) bridgeSmartIranPackageLists({
  required ({List<String> include, List<String> exclude}) lists,
  required Set<String> bypass,
  required List<String> outside,
  required SmartIranPrefs prefs,
  String ownPackage = 'com.ralysnd.ember',
}) {
  if (!prefs.enabled || outside.isEmpty) return lists;
  if (lists.include.isNotEmpty) {
    final filtered = prefs.allowedFilter(lists.include);
    if (filtered.isNotEmpty) {
      return (include: filtered, exclude: lists.exclude);
    }
    // M-A fall-through: never an empty include AND empty
    // exclude (all-apps TUN). Mirror the native paths.
    final excluded = {
      ownPackage,
      ...bypass.where((p) => p.isNotEmpty),
      ...outside.where((p) => p.isNotEmpty),
    }.toList()
      ..sort();
    return (include: const [], exclude: excluded);
  }
  final excluded = {
    ...lists.exclude,
    ...bypass.where((p) => p.isNotEmpty),
    ...outside.where((p) => p.isNotEmpty),
  }.toList()
    ..sort();
  return (include: lists.include, exclude: excluded);
}

/// Builds the bridge-mode sing-box config (design §3.3
/// shape I, Tailscale variant = shape B with the endpoint
/// swapped and the same TUN/route/DNS blocks). Throws
/// [StateError] with [bridgeConfigError]'s message for an
/// unservable profile — callers check [bridgeConfigError]
/// first and surface the reason instead.
Map<String, dynamic> buildBridgeConfig(
  Profile p, {
  int mtu = 1500,
  List<String> includePackages = const [],
  List<String> excludePackages = const [],
  // Build 2183 (Smart Iran wiring): the saved switch
  // (default false — OFF, the config is byte-identical to
  // 2182's). ON, the transport's own direct list —
  // [smartIranTransportDirect] — rides the sing-box route
  // rules as a domain_suffix rule to a direct outbound.
  bool smartIranEnabled = false,
}) {
  final error = bridgeConfigError(p);
  if (error != null) throw StateError(error);
  final tunMtu = XraySettings.clampTunnelMtu(mtu);
  final endpointTag = bridgeEndpointTag(p);
  // Build 2183 (Smart Iran wiring): '*.ir' becomes the
  // domain_suffix 'ir' — the bare-domain form the other
  // sing-box emitters in this codebase use
  // (singbox_config.dart, rule_builder_model.dart); sing-box
  // suffix matching covers *.ir (and the bare TLD).
  final smartIranDirect = smartIranTransportDirect(
    enabled: smartIranEnabled,
  );
  final smartIranSuffixes = smartIranDirect
      .map((d) => d.startsWith('*.') ? d.substring(2) : d)
      .toList();
  // The include/exclude lists arrive already resolved by the
  // caller through [bridgePackageLists] (from
  // AndroidCore.appRouting()); exactly one is populated.
  final inbound = <String, dynamic>{
    'type': 'tun',
    'tag': 'tun-in',
    'interface_name': 'tun0',
    'mtu': tunMtu,
    'address': [bridgeTunAddressV4, bridgeTunAddressV6],
    'route_address': ['0.0.0.0/0', '::/0'],
    if (includePackages.isNotEmpty) 'include_package': includePackages,
    if (includePackages.isEmpty) 'exclude_package': excludePackages,
    'dns_mode': 'hijack',
    'dns_address': [bridgeTunDnsAddress],
    'auto_route': false,
    'strict_route': true,
    // Design §1.7: the system stack is the default (shape
    // J passes `sing-box check`); gvisor is the fallback.
    'stack': 'system',
  };
  final endpoint = p.protocol == Protocol.tailscale
      ? <String, dynamic>{
          'type': 'tailscale',
          'tag': endpointTag,
          'auth_key': p.tailscaleAuthKey,
        }
      : _wireGuardEndpoint(p);
  return {
    'log': {'level': 'warn', 'timestamp': true},
    'inbounds': [inbound],
    'endpoints': [endpoint],
    'dns': {
      'servers': [
        {
          'type': 'udp',
          'tag': 'dns-remote',
          'server': bridgeDnsServer,
          'server_port': 53,
          'detour': endpointTag,
        },
      ],
      'rules': [
        {'action': 'route', 'server': 'dns-remote'},
      ],
      'final': 'dns-remote',
    },
    'route': {
      'rules': [
        // Build 2183 (Smart Iran wiring): the .ir rule rides
        // before the catch-all, so Iranian names leave
        // through the direct outbound instead of the endpoint.
        if (smartIranSuffixes.isNotEmpty)
          {
            'action': 'route',
            'domain_suffix': smartIranSuffixes,
            'outbound': 'direct',
          },
        {'action': 'route', 'outbound': endpointTag},
      ],
      'final': endpointTag,
    },
    // Build 2183 (Smart Iran wiring): the direct outbound the
    // rule above names — it must exist in the outbounds array
    // or sing-box fails the config at startup. OFF, the key
    // is absent entirely.
    if (smartIranSuffixes.isNotEmpty)
      'outbounds': [
        {'type': 'direct', 'tag': 'direct'},
      ],
  };
}

/// The WireGuard endpoint (design §3.3 shape I): userspace
/// (`system: false` pinned — the kernel interface needs
/// privilege; the userspace wireguard-go endpoint does
/// not), the profile's assigned address, its vaulted
/// private key, and the one peer. Field names are
/// sing-box 1.14.4's own (option/wireguard.go:
/// WireGuardEndpointOptions / WireGuardPeer) — `address` +
/// `port` separate (never Xray's combined `endpoint`
/// string), `pre_shared_key`, `persistent_keepalive_interval`,
/// `reserved` as three bytes.
Map<String, dynamic> _wireGuardEndpoint(Profile p) {
  final addresses = p.localAddress
      .split(',')
      .map((e) => e.trim())
      .where((e) => e.isNotEmpty)
      .toList();
  final allowed = p.wgAllowedIPs
      .split(',')
      .map((e) => e.trim())
      .where((e) => e.isNotEmpty)
      .toList();
  final reserved = p.reserved
      .split(',')
      .map((e) => int.tryParse(e.trim()))
      .whereType<int>()
      .toList();
  final peer = <String, dynamic>{
    'address': p.address,
    'port': p.port,
    'public_key': p.peerPublicKey,
    if (p.preSharedKey.isNotEmpty) 'pre_shared_key': p.preSharedKey,
    'allowed_ips': allowed.isEmpty ? ['0.0.0.0/0', '::/0'] : allowed,
    if (p.keepAlive > 0) 'persistent_keepalive_interval': p.keepAlive,
    if (reserved.length == 3) 'reserved': reserved,
  };
  return {
    'type': 'wireguard',
    'tag': 'wg-ep',
    'system': false,
    'mtu': bridgeWireGuardEndpointMtu,
    'address': addresses,
    'private_key': p.secretKey,
    'peers': [peer],
    'workers': 1,
  };
}
