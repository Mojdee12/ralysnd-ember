/// Build 2176 — Smart Iran routing: the pure decision logic.
///
/// A pure-Dart port of the donor's `core/tunnel/SmartIranRoute.kt`
/// (Ralysnd 1.2.45, `com.mlmvpn.core.tunnel.SmartIranRoute`),
/// kept free of Android and of every engine so it is
/// unit-testable without a device. The wiring — the VPN builder
/// hooks (`routeAllV4` / `routeAllV6` / `excludeApps`), the live
/// Xray injection call sites and the per-engine split-tunnel
/// hooks — lives in the platform service and the Xray
/// controller, both protected files this build does NOT touch:
/// those hooks are recorded BLOCKED in the build log, and this
/// file exposes the pure transforms they will call, so the
/// behaviour is pinned now and the hook is a one-line call
/// later.
///
/// The donor's three layers, because no single one is enough:
///
///  1. Apps. Iranian apps (banks, Snapp, Divar, Bale, Rubika,
///     the operators' apps, the app stores, ...) are left out of
///     the VPN entirely. This is the only layer a banking app
///     that refuses to run under a VPN cannot see through: a
///     left-out app does not see the VPN at all. Found from a
///     hand-kept list, the `ir.` package convention, and the
///     user's own choices (added or removed by hand).
///  2. Addresses. Iran's IP ranges are taken out of the tunnel
///     at the system level: Android 13+ `excludeRoute` for the
///     whole list; older versions route the complement instead
///     (see [IranCidr.complementV4] → [complementIranV4]).
///     Works for every engine — Xray, WireGuard/Amnezia,
///     OpenVPN, Psiphon, Tor, Geph, SoftEther — whatever it
///     speaks.
///  3. Names (the Xray engines). A routing rule sends every
///     `.ir` name, the ~57,000 Iranian domains of the daily list
///     (also those hosted abroad or behind a CDN) and Iranian
///     addresses to the `direct` outbound, before anything else
///     can carry them.
///
/// The lists come from Chocolate4U/Iran-v2ray-rules, rebuilt
/// daily; copies from the day the app was built ship in the APK
/// (here: the embedded seed in `iran_seed.dart`).
///
/// DEFAULT OFF — the standing law for every Ember-added
/// feature, and the 2026-11-21 verdict (packet capture,
/// decisive) behind it: with Smart Routing ON, only some
/// traffic (e.g. Telegram-class) goes via the private server;
/// OFF, the private server opens everything. A fresh install
/// has the switch off and this module changes nothing until
/// the owner turns it on.
///
/// The donor is Ralysnd (MLM), GPL-3.0 — credited in Settings →
/// Info → Open Source Licenses.
///
/// Privacy: no telemetry, no activity or destination logging,
/// no third-party identifiers. The stored document holds only
/// the on/off switch and the user's own per-app choices
/// (package names the user added or removed by hand). The
/// refresh that downloads the daily lists is NOT in this build
/// (no hardcoded download URLs — see the build log); the
/// shipped seed is the whole list source.
library;

import 'dart:convert';
import 'dart:io';

import '../atomic_json_store.dart';
import 'iran_cidr.dart';
import 'iran_seed.dart';

// ------------------------------------------------------------------
// Thresholds (donor SmartIranRoute, verbatim).
// ------------------------------------------------------------------

/// Older Android: only Iranian ranges this large are routed
/// around (see [complementIranV4]).
///
/// Only Iran's large ranges become VPN routes; the small ones
/// are left to the Xray layer (geoip ir direct). Every route is
/// an entry Android's own network stack keeps and re-checks:
/// with all ~2,900 of them (2,225 IPv4 + 714 IPv6 on Android
/// 13+) a tester's whole phone ran hot, System UI stopped
/// responding, and switching the route off made it well again
/// (donor note, 2026-10-11).
const int kSmartIranLegacyMaxPrefix = 16;

/// Android 13+: IPv4 /19 and larger — 207 ranges, 84% of
/// Iran's addresses.
const int kSmartIranModernMaxPrefixV4 = 19;

/// Android 13+: IPv6 /28 and larger.
const int kSmartIranModernMaxPrefixV6 = 28;

/// The Xray file names (in the core's asset dir, filesDir) of
/// the daily Iran-only geo data.
const String kSmartIranGeositeFile = 'iran_geosite.dat';
const String kSmartIranGeoipFile = 'iran_geoip.dat';

/// Iranian domains in the donor's daily geosite list
/// (~57,000; the page shows this as an approximation).
const int kSmartIranDomainCountApprox = 57000;

/// The store file name, beside the other engine stores.
const String kSmartIranStoreFile = 'smart_iran.json';

// ------------------------------------------------------------------
// Layer 1: apps.
// ------------------------------------------------------------------

/// Iranian apps whose package names do not carry the `ir.`
/// mark. Kept short and sure (donor note): a wrong entry here
/// would take an app out of the VPN that needs it. The user
/// adds the rest by hand.
const Set<String> kSmartIranKnownApps = {
  // App stores
  'com.farsitel.bazaar',
  'ir.mservices.market',
  // Ride-hailing, delivery, shopping, travel
  'cab.snapp.passenger',
  'cab.snapp.driver',
  'com.zoodfood.android',
  'com.digikala',
  'com.digikala.seller',
  'taxi.tapsi.pack.passenger',
  'com.snapptrip.android',
  'com.alibaba.ir',
  'com.basalam.app',
  // Messengers
  'mobi.mmdt.ottplus',
  'mobi.mmdt.ott',
  // Payments and wallets
  'com.sibche.aspardproject.app',
  'com.mydigipay.app.android',
  'com.adpdigital.mbs.ayande',
  'com.isc.bsinew',
  'com.tosan.dara.mellat',
  'com.parsmobapp',
  // Operators
  'com.myirancell',
  'com.rightel.myrightel',
  // Maps and media
  'org.rajman.neshan.traffic.tehran',
  'com.aparat',
  'com.sabaidea.filimo',
  'com.sabaidea.aparat',
};

/// An `ir.` package or one with `.ir` as a segment: Iran's own
/// convention for its apps.
bool looksIranian(String pkg) {
  final p = pkg.toLowerCase();
  return kSmartIranKnownApps.contains(p) ||
      p.startsWith('ir.') ||
      p.endsWith('.ir') ||
      p.contains('.ir.');
}

/// The installers that mark an app as Iranian-store installed
/// (donor `fromIranianStore`): Bazaar and Myket.
const Set<String> kSmartIranIranianStores = {
  'com.farsitel.bazaar',
  'ir.mservices.market',
};

// ------------------------------------------------------------------
// Settings document (the switch + the user's per-app choices).
// ------------------------------------------------------------------

/// The persistence seam — injectable read/write of the whole
/// settings document as one JSON string. The wiring backs it
/// with a file beside the other engine stores (via
/// AtomicJsonStore); tests back it with memory.
abstract interface class SmartIranStore {
  Future<String?> read();
  Future<void> write(String json);
}

/// In-memory store (tests, previews).
class MemorySmartIranStore implements SmartIranStore {
  String? value;
  MemorySmartIranStore([this.value]);

  @override
  Future<String?> read() async => value;

  @override
  Future<void> write(String json) async => value = json;
}

/// File-backed store (production wiring).
class FileSmartIranStore implements SmartIranStore {
  FileSmartIranStore(this.file);

  final File file;

  @override
  Future<String?> read() async {
    final doc = await AtomicJsonStore(file).read();
    return doc == null ? null : jsonEncode(doc);
  }

  @override
  Future<void> write(String json) async {
    final doc = jsonDecode(json);
    if (doc is Map<String, dynamic>) {
      await AtomicJsonStore(file).write(doc);
    }
  }
}

/// The Smart Iran settings: the switch (DEFAULT OFF) and the
/// user's per-app choices. Pure data; [SmartIranPrefs] owns the
/// load/save and the decision helpers.
class SmartIranPrefs {
  SmartIranPrefs({required this.store});

  final SmartIranStore store;

  /// The switch. DEFAULT OFF — a fresh document has it off,
  /// and a document that never stored it reads off.
  bool enabled = false;

  /// Packages the user added by hand (not Iranian by
  /// convention, but to be left outside the VPN).
  Set<String> addedApps = {};

  /// Packages the user removed by hand (Iranian by convention,
  /// but to stay inside the VPN).
  Set<String> removedApps = {};

  bool _loaded = false;

  /// Loads the stored document; a missing or damaged document
  /// means defaults (OFF, no choices) — never a throw.
  Future<void> load() async {
    enabled = false;
    addedApps = {};
    removedApps = {};
    try {
      final raw = await store.read();
      if (raw == null || raw.trim().isEmpty) return;
      final j = jsonDecode(raw);
      if (j is! Map) return;
      if (j['enabled'] is bool) enabled = j['enabled'] as bool;
      if (j['addedApps'] is List) {
        addedApps = (j['addedApps'] as List)
            .whereType<String>()
            .map((s) => s.trim())
            .where((s) => s.isNotEmpty)
            .toSet();
      }
      if (j['removedApps'] is List) {
        removedApps = (j['removedApps'] as List)
            .whereType<String>()
            .map((s) => s.trim())
            .where((s) => s.isNotEmpty)
            .toSet();
      }
    } catch (_) {
      // Damaged store: defaults stand.
    }
    _loaded = true;
  }

  bool get loaded => _loaded;

  Map<String, Object?> toJson() => {
    'enabled': enabled,
    'addedApps': addedApps.toList()..sort(),
    'removedApps': removedApps.toList()..sort(),
  };

  /// Persists the current document; never throws.
  Future<void> save() async {
    try {
      await store.write(jsonEncode(toJson()));
    } catch (_) {
      // A persistence failure must not take the UI down; the
      // in-memory values stand until the next save.
    }
  }

  /// The user ticks or unticks one app on the Smart Iran page
  /// (donor `setApp`, verbatim): adding an Iranian-by-
  /// convention app is a no-op (it is outside already);
  /// removing one records it; the mirror holds the other way.
  void setApp(String pkg, bool outside) {
    if (outside) {
      removedApps.remove(pkg);
      if (!looksIranian(pkg)) addedApps.add(pkg);
    } else {
      addedApps.remove(pkg);
      if (looksIranian(pkg)) removedApps.add(pkg);
    }
  }

  /// True when [pkg] is left outside the VPN right now, given
  /// the user's choices (donor `outsideApps` membership rule).
  bool isOutside(String pkg) =>
      enabled &&
      !removedApps.contains(pkg) &&
      (addedApps.contains(pkg) || looksIranian(pkg));

  /// Installed apps the route leaves outside the VPN right now
  /// (donor `outsideApps`): every installed package except this
  /// app itself, minus the user's removals, that is added by
  /// hand or looks Iranian.
  List<String> outsideApps(
    Iterable<String> installed, {
    required String ownPackage,
  }) => installed
      .where(
        (pkg) =>
            pkg != ownPackage &&
            !removedApps.contains(pkg) &&
            (addedApps.contains(pkg) || looksIranian(pkg)),
      )
      .toList();

  /// For "only these apps" split-tunnel mode (donor
  /// `allowedFilter`): the user's allowed list without the
  /// Iranian apps the route leaves outside. Disabled → the
  /// list unchanged.
  List<String> allowedFilter(Iterable<String> allowed) {
    if (!enabled) return allowed.toList();
    final outside = outsideApps(allowed, ownPackage: '').toSet();
    return allowed.where((pkg) => !outside.contains(pkg)).toList();
  }
}

// ------------------------------------------------------------------
// Layer 2: addresses.
// ------------------------------------------------------------------

/// The parsed shipped seed (cached): the donor's 2,225 IPv4 +
/// 714 IPv6 ranges.
({List<IranV4> v4, List<IranV6> v6}) smartIranSeedLists() =>
    parseIranCidr(kSmartIranSeedCidr);

/// (IPv4 range count, IPv6 range count) of the shipped seed —
/// the settings page's list row.
(int, int) smartIranSeedStats() {
  final lists = smartIranSeedLists();
  return (lists.v4.length, lists.v6.length);
}

/// The Android 13+ exclusion set: Iran's IPv4 ranges of /19
/// and larger (donor `routeAllV4`, modern branch) — 207 ranges,
/// 84% of Iran's addresses — minus any range holding a [keep]
/// address (a resolver that must stay inside).
List<IranV4> smartIranModernExcludedV4(
  List<IranV4> v4, [
  List<int> keep = const [],
]) => v4
    .where(
      (r) =>
          r.prefix <= kSmartIranModernMaxPrefixV4 &&
          keep.every((k) => k < r.start || k > r.end),
    )
    .toList();

/// The Android 13+ exclusion set for IPv6: ranges of /28 and
/// larger (donor `routeAllV6`).
List<IranV6> smartIranModernExcludedV6(List<IranV6> v6) =>
    v6.where((r) => r.prefix <= kSmartIranModernMaxPrefixV6).toList();

/// The pre-Android-13 complement: everything except Iran's
/// large ranges (donor `routeAllV4`, legacy branch), as the
/// fewest CIDR blocks. [keep] addresses always stay inside.
List<IranV4> smartIranLegacyRoutesV4(
  List<IranV4> v4, [
  List<int> keep = const [],
]) => complementIranV4(v4, kSmartIranLegacyMaxPrefix, keep);

/// For a WireGuard config (donor `wireGuardAllowedIps`):
/// `AllowedIPs = 0.0.0.0/0` becomes the complement of Iran's
/// large ranges (the Go backend turns AllowedIPs into routes;
/// it has no exclusions of its own). A config that does not
/// route everything is left as it is. Disabled → unchanged.
String smartIranWireGuardAllowedIps(
  String config, {
  required bool enabled,
  List<IranV4>? v4,
}) {
  if (!enabled) return config;
  final lists = v4 ?? smartIranSeedLists().v4;
  final routes = complementIranV4(
    lists,
    kSmartIranLegacyMaxPrefix,
  ).map((r) => r.toString()).toList();
  final re = RegExp(
    r'^([ \t]*AllowedIPs[ \t]*=[ \t]*)(.*)$',
    multiLine: true,
    caseSensitive: false,
  );
  return config.replaceAllMapped(re, (m) {
    final parts = m
        .group(2)!
        .split(',')
        .map((s) => s.trim())
        .where((s) => s.isNotEmpty)
        .toList();
    if (!parts.contains('0.0.0.0/0')) return m.group(0)!;
    final kept = parts.where((p) => p != '0.0.0.0/0').toList();
    return '${m.group(1)}${[...kept, ...routes].join(', ')}';
  });
}

// ------------------------------------------------------------------
// Layer 3: names (Xray).
// ------------------------------------------------------------------

/// Puts the Iran rules into an Xray config document (donor
/// `injectXray`, verbatim shape): after any rule that names a
/// source (blocked LAN devices stay blocked) and before
/// everything else, so nothing later can carry Iranian traffic
/// through the proxy. Needs an outbound tagged `direct`; one is
/// added when missing.
///
/// [hasIranGeoFiles] is true when the core's asset dir holds
/// the donor's `iran_geosite.dat` / `iran_geoip.dat`; otherwise
/// the bundled v2fly files' `geosite:category-ir` /
/// `geoip:ir` are used (the donor's own fallback).
///
/// Returns a NEW map; the input is never mutated. Disabled →
/// the input returned unchanged.
///
/// NOTE: this is the pure transform, and it IS called in
/// production (since build 2183): the config builder's
/// `_applySmartIran` runs it over the finished tunnel and
/// balancer configs whenever the saved Smart Iran switch is
/// on (the controller reads the switch per connect attempt
/// and passes `smartIranEnabled` into `buildTunnelConfig` /
/// `buildBalancerTunnelConfig`, including the balancer-pool
/// base config since 2185). Default OFF: disabled, the
/// builders return their config unchanged. (This note
/// replaces a stale pre-2183 claim, corrected in 2185,
/// that nothing called this in production.)
Map<String, Object?> smartIranInjectXray(
  Map<String, Object?> config, {
  required bool enabled,
  bool hasIranGeoFiles = false,
}) {
  if (!enabled) return config;
  // Deep-copy via JSON so the caller's document is untouched.
  final json = jsonDecode(jsonEncode(config)) as Map<String, Object?>;
  final outbounds = json['outbounds'];
  if (outbounds is! List) return config;
  String? directTag;
  for (final o in outbounds) {
    if (o is Map &&
        o['protocol'] == 'freedom' &&
        o['tag'] is String &&
        (o['tag'] as String).isNotEmpty) {
      directTag = o['tag'] as String;
      break;
    }
  }
  directTag ??= 'direct';
  if (!outbounds.any((o) => o is Map && o['tag'] == directTag)) {
    outbounds.add({'protocol': 'freedom', 'tag': 'direct'});
  }
  final routing = json['routing'] is Map<String, Object?>
      ? json['routing'] as Map<String, Object?>
      : <String, Object?>{};
  json['routing'] = routing;
  final rules = routing['rules'] is List
      ? List<Object?>.of(routing['rules'] as List)
      : <Object?>[];
  final domains = <Object?>['domain:ir'];
  if (hasIranGeoFiles) {
    domains.add('ext:$kSmartIranGeositeFile:ir');
  } else {
    domains.add('geosite:category-ir');
  }
  final ips = <Object?>[];
  if (hasIranGeoFiles) {
    ips.add('ext:$kSmartIranGeoipFile:ir');
  } else {
    ips.add('geoip:ir');
  }
  final mine = <Map<String, Object?>>[
    {'type': 'field', 'domain': domains, 'outboundTag': directTag},
    if (ips.isNotEmpty) {'type': 'field', 'ip': ips, 'outboundTag': directTag},
  ];
  var at = 0;
  while (at < rules.length &&
      rules[at] is Map &&
      (rules[at] as Map).containsKey('source')) {
    at++;
  }
  final out = <Object?>[...rules.sublist(0, at), ...mine, ...rules.sublist(at)];
  routing['rules'] = out;
  // The smart part: a name in no list is looked up, and where
  // its address is Iranian the connection goes straight — so
  // any site hosted on an Iranian server is found by where it
  // lives, not by a list of names. Only when the config left
  // it at AsIs: a config that chose its own strategy keeps it.
  final strategy = routing['domainStrategy'];
  if (ips.isNotEmpty &&
      (strategy == null ||
          (strategy is String && (strategy.isEmpty || strategy == 'AsIs')))) {
    routing['domainStrategy'] = 'IPIfNonMatch';
  }
  // Sniffing must name the connection for a domain rule to
  // match on the TUN path.
  final inbounds = json['inbounds'];
  if (inbounds is List) {
    for (final inb in inbounds) {
      if (inb is! Map) continue;
      if (!{'tun', 'socks', 'mixed', 'http'}.contains(inb['protocol'])) {
        continue;
      }
      if (!inb.containsKey('sniffing')) {
        inb['sniffing'] = {
          'enabled': true,
          'destOverride': ['http', 'tls'],
        };
      }
    }
  }
  return json;
}

/// Domain patterns for the transport stack's own direct list
/// (donor `transportDirect`: its core matches `*.suffix`).
/// Disabled → empty.
List<String> smartIranTransportDirect({required bool enabled}) =>
    enabled ? ['*.ir'] : [];
