/// Build 2177: the one clean IP — a Dart port of the donor's
/// `engines/arena/ArenaCleanIp.kt`.
///
/// «آی‌پی تمیز یکسان»: one clean IP, found as a fixed step of every
/// race and put on every competitor's config, so the race compares
/// panels rather than the addresses each panel happens to hand out.
/// The user's rule (donor, 2026-09-28): always, for every operator
/// — fairer that way — and the IP itself must be both fast and stable.
///
/// Chosen on the spot, on this network, by [ArenaCleanIp.choose].
/// Divergences from the donor, recorded (see the build log):
///   - No scanner archive feeds the pool (Ember has no Dart-side IP
///     archive); the pool is last winner + the panels' own config
///     addresses + a fresh sample of Cloudflare's ranges.
///   - The speed step rides Ember's own throwaway-core speed test
///     (`XrayPlatform.speedTest`, Cloudflare speed endpoint) rather
///     than the donor's fixed 1 MB OVH file.
///   - Build 2179: IPv6 IS ported now (donor `data/CfFamily.kt`:
///     `V6_PREFIXES`, `sampleV6`, `hasIpv6RouteCached`,
///     `preferV6`) — the 2177/2178 pool was IPv4-only, and on a
///     line where Cloudflare IPv4 completes TCP but carries no
///     tunnel data (donor-measured 2026-09-28) every IPv4
///     candidate failed the real test, so `choose` returned null
///     on every race. The family verdict lives in `ArenaStore`
///     (donor `CfFamily.record`/`current`); the scanner archive
///     stays the only missing pool source.
library;

import 'dart:io'
    show InternetAddress, InternetAddressType, NetworkInterface, Socket;
import 'dart:math' show Random;

import '../xray/link_parser.dart';
import '../xray/profile_codec.dart';

/// What [ArenaCleanIp.choose] found: [tlsMedianMs] is the slower of
/// two real requests through the base config, in ms.
class CleanIpPick {
  const CleanIpPick({
    required this.ip,
    required this.tlsMedianMs,
    required this.spreadMs,
    required this.mbps,
    required this.tried,
  });

  final String ip;
  final int tlsMedianMs;
  final int spreadMs;
  final double? mbps;
  final int tried;
}

class ArenaCleanIp {
  static const int archivePool = 30;
  static const int samplePool = 30;
  static const int tcpPool = 20;
  static const int realParallel = 5;
  static const int speedPool = 2;

  /// Build 2178: the clean-IP TCP sweep runs [tcpParallel] at a
  /// time (donor `ArenaCleanIp.choose`: `Semaphore(16)`), each
  /// probe capped at [tcpTimeoutMs] (donor
  /// `QuickScanner.tcpOpen(ip, 443, 1_200)`). The 2177 port swept
  /// the pool strictly one by one at 3_000 ms — up to ~150 s of
  /// silence on a filtered line. Callers bind the timeout into
  /// the [tcpOpen] they pass (see `ArenaPage`).
  static const int tcpParallel = 16;
  static const int tcpTimeoutMs = 1200;

  static const List<String> cfRanges = [
    '104.16.0.0/13',
    '104.24.0.0/14',
    '172.64.0.0/13',
    '162.158.0.0/15',
    '188.114.96.0/20',
    '141.101.64.0/18',
  ];

  static final RegExp _ipv4 = RegExp(
    r'^((25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9][0-9]|[0-9])\.){3}'
    r'(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9][0-9]|[0-9])$',
  );

  static bool isIpv4(String ip) => _ipv4.hasMatch(ip);

  /// Build 2179: the donor's `CfFamily.isV6` — an address is v6
  /// when it carries a colon. A bracketed literal (`[2606:…]`)
  /// is v6 too; [bare] strips the brackets first where needed.
  static bool isV6(String ip) => ip.contains(':');

  /// Build 2179: the donor's `CfFamily.V6_PREFIXES`, verbatim —
  /// Cloudflare's IPv6 prefixes that served Workers on the
  /// donor's phone (2026-09-28), each a /48. Any address inside
  /// one reaches the same edge — the interface id is free —
  /// which is why v6 needs no scan in the v4 sense, only a pick
  /// and a check.
  static const List<String> v6Prefixes = [
    '2606:4700:3030',
    '2606:4700:3031',
    '2606:4700:3032',
    '2606:4700:3033',
    '2606:4700:3034',
    '2606:4700:3035',
    '2606:4700:3036',
    '2606:4700:3037',
    '2606:4700:10',
    '2606:4700:20',
    '2606:4700:7',
    '2606:4700:4400',
    '2803:f800:50',
    '2a06:98c1:3120',
    '2a06:98c1:3121',
    '2400:cb00:2049',
  ];

  /// Build 2179: the donor's `CfFamily.sampleV6` — [n] random
  /// edge addresses, spread round-robin across [v6Prefixes] (a
  /// prefix that is closed is simply skipped by the scan).
  /// [random] is the shuffle + group source; tests pass a seed.
  static List<String> sampleV6(int n, {Random? random}) {
    final rnd = random ?? Random.secure();
    final out = <String>[
      for (var i = 0; i < n; i++)
        '${v6Prefixes[i % v6Prefixes.length]}:'
            '${List<String>.generate(5, (_) => rnd.nextInt(0x10000).toRadixString(16)).join(':')}',
    ];
    out.shuffle(rnd);
    return out;
  }

  /// Build 2179: the donor's `CfFamily.hasIpv6Route` — does this
  /// phone have a global IPv6 address, and does it reach
  /// Cloudflare over it? The address half is [hasGlobalIpv6Address]
  /// (pure, unit-tested); the socket half is one connect to
  /// 2606:4700:4700::1111:443 with the donor's 2_500 ms timeout.
  /// The donor's main-thread caveat (Android refuses a socket on
  /// the main thread) does not apply to dart:io, which connects
  /// from any isolate.
  static Future<bool> hasIpv6Route() async {
    try {
      final interfaces = await NetworkInterface.list(
        includeLoopback: false,
      );
      final addresses = interfaces.expand((i) => i.addresses);
      if (!hasGlobalIpv6Address(addresses)) return false;
      Socket? socket;
      try {
        socket = await Socket.connect(
          InternetAddress('2606:4700:4700::1111'),
          443,
          timeout: const Duration(milliseconds: 2500),
        );
        return true;
      } catch (_) {
        return false;
      } finally {
        socket?.destroy();
      }
    } catch (_) {
      return false;
    }
  }

  /// Build 2179: the global-address half of [hasIpv6Route] —
  /// a global IPv6 address on any interface: v6, not link-local,
  /// not site-local, not loopback, not unique-local
  /// (donor `CfFamily.hasIpv6Route`: `isLinkLocal`,
  /// `isSiteLocal`, `isLoopback`, `(address[0] & 0xfe) != 0xfc`).
  /// Pure, so tests can pass constructed [InternetAddress]es.
  static bool hasGlobalIpv6Address(
    Iterable<InternetAddress> addresses,
  ) {
    for (final a in addresses) {
      if (a.type != InternetAddressType.IPv6) continue;
      if (a.isLinkLocal || a.isLoopback) continue;
      final raw = a.rawAddress;
      if (raw.isEmpty) continue;
      // Site-local fec0::/10 (deprecated, still excluded by the
      // donor) and unique-local fc00::/7.
      if (raw[0] == 0xfe && (raw[1] & 0xc0) == 0xc0) continue;
      if ((raw[0] & 0xfe) == 0xfc) continue;
      return true;
    }
    return false;
  }

  static bool _v6Route = false;
  static int _v6RouteAt = 0;

  /// Build 2179: the donor's `CfFamily.hasIpv6RouteCached` —
  /// [hasIpv6Route], remembered for a minute: cheap enough for
  /// every lookup. Only a real measurement is remembered.
  static Future<bool> hasIpv6RouteCached() async {
    final now = DateTime.now().millisecondsSinceEpoch;
    if (now - _v6RouteAt <= 60000) return _v6Route;
    _v6Route = await hasIpv6Route();
    _v6RouteAt = DateTime.now().millisecondsSinceEpoch;
    return _v6Route;
  }

  /// A bare address: `[2606:…]` from a link's authority loses its
  /// brackets, or a rewrite doubles them.
  static String bare(String ip) =>
      ip.trim().replaceAll('[', '').replaceAll(']', '');

  /// Fresh random addresses out of Cloudflare's ranges.
  static List<String> sample(int n, {Random? random}) {
    final rnd = random ?? Random.secure();
    final out = <String>{};
    var guard = 0;
    while (out.length < n && guard++ < n * 4) {
      final range = cfRanges[rnd.nextInt(cfRanges.length)];
      final parts = range.split('/');
      final base = parts[0].split('.').map(int.parse).toList();
      final bits = int.parse(parts[1]);
      final start = (base[0] << 24) | (base[1] << 16) | (base[2] << 8) | base[3];
      final size = 1 << (32 - bits);
      final ip = start + 1 + (rnd.nextInt(1 << 31) % (size - 2));
      out.add(
        '${(ip >> 24) & 255}.${(ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}',
      );
    }
    return out.toList();
  }

  /// The candidate pool, best evidence first: the IP that won the
  /// last race on this network, the IPs the competitors' own configs
  /// already carry ([extra] — whichever wins still goes on
  /// everybody), then a fresh sample of Cloudflare's ranges.
  ///
  /// Build 2179 (donor `ArenaCleanIp.candidates` + `CfFamily`):
  /// the fresh sample is BOTH families — [samplePool] IPv4 plus
  /// [samplePool]~/2 IPv6 when [includeV6] (the donor adds the v6
  /// sample only when a v6 route is cached). IPv6 goes first when
  /// [preferV6] (the donor's verdict: IPv4 measured dead here);
  /// the real test decides either way. A v6 address from [extra]
  /// or [lastWinner] is always in the pool — the donor's `usable`
  /// filter keeps both families.
  static List<String> candidates({
    String? lastWinner,
    List<String> extra = const [],
    Random? random,
    bool includeV6 = false,
    bool preferV6 = false,
  }) {
    final v6 =
        includeV6 ? sampleV6(samplePool ~/ 2, random: random) : const <String>[];
    final v4 = sample(samplePool, random: random);
    final fresh = preferV6 ? [...v6, ...v4] : [...v4, ...v6];
    final raw = <String>[
      ...extra,
      ...fresh,
    ];
    if (lastWinner != null && lastWinner.isNotEmpty) {
      raw.insert(0, lastWinner);
    }
    final pool = raw.map(bare).where((ip) => isIpv4(ip) || isV6(ip)).toList();
    final seen = <String>{};
    return pool.where((ip) => seen.add(ip)).toList();
  }

  /// [uri] on [ip]: the address swapped, the worker's own name kept
  /// as SNI and host, the remark kept. The original URI back when
  /// it does not parse.
  static String onto(String uri, String ip) {
    final profile = parseLink(uri);
    if (profile == null) return uri;
    profile.address = bare(ip);
    return profileToLink(profile);
  }

  /// The best IP for [sampleUri], the base config (BPB's when it
  /// works — the user's rule): the way the scanner does it, fast
  /// and on real traffic.
  ///   1. up to [tcpPool] addresses that answer TCP 443 quickly
  ///      (proven ones always included), plus — when [includeV6]
  ///      — a per-family floor of 2 IPv6 survivors (donor
  ///      `CfFamily.measure`'s `perFamily = 2`: both families
  ///      are measured with the real test, so a v4-faster TCP
  ///      sort cannot crowd v6 out of the real-test set before
  ///      any verdict exists);
  ///   2. each one carries a real request through the base config,
  ///      twice, [realParallel] at a time; both must answer, and
  ///      the SLOWER of the two is its score, so a lucky shot
  ///      cannot win over a steady address;
  ///   3. the best [speedPool] carry the same download speed test,
  ///      one at a time, and the most Mbit/s wins; if neither
  ///      download finishes, the best real delay does.
  /// Null when no address carried the base config at all.
  ///
  /// Build 2179 (donor `ArenaCleanIp.choose`): when [preferV6]
  /// the TCP survivors are filtered to IPv6 first (the donor:
  /// "IPv4 measured dead here: its addresses would pass TCP and
  /// then carry nothing" — the filter falls back to the full
  /// list when no v6 answered). [onFamilyVerdict] reports which
  /// families the real test actually carried — `null` for a
  /// family that had no address in the real-test set, so an
  /// unmeasured family is never recorded as dead (donor
  /// `CfFamily.record`, per network, 20-minute TTL in
  /// `ArenaStore`).
  ///
  /// [measure] is ms for one real request through the rewritten
  /// config, null when it never answered; [speed] is Mbit/s through
  /// the rewritten config, null when the download never finished;
  /// [tcpOpen] is TCP-connect ms to the IP on 443, -1 when it never
  /// answered.
  static Future<CleanIpPick?> choose({
    required String sampleUri,
    required List<String> extra,
    String? lastWinner,
    required Future<int?> Function(String uri) measure,
    required Future<double?> Function(String uri) speed,
    required Future<int> Function(String ip) tcpOpen,
    void Function(String step)? onStep,
    Random? random,
    bool includeV6 = false,
    bool preferV6 = false,
    void Function({required bool? v4, required bool? v6})? onFamilyVerdict,
  }) async {
    final pool = candidates(
      lastWinner: lastWinner,
      extra: extra,
      random: random,
      includeV6: includeV6,
      preferV6: preferV6,
    );
    if (pool.isEmpty) return null;
    if (parseLink(sampleUri) == null) return null;

    onStep?.call('Pinging ${pool.length} Cloudflare IPs…');
    final answered = <({String ip, int ms})>[];
    // Build 2178: [tcpParallel] at a time, like the donor — the
    // 2177 sequential sweep is the single longest silence in
    // the race on a filtered line.
    for (var i = 0; i < pool.length; i += tcpParallel) {
      final batch = pool.sublist(
        i,
        (i + tcpParallel).clamp(0, pool.length),
      );
      final batchResults = await Future.wait(
        batch.map((ip) async {
          final ms = await tcpOpen(ip);
          return (ip: ip, ms: ms);
        }),
      );
      answered.addAll(
        batchResults.where((r) => r.ms >= 0),
      );
    }
    answered.sort((a, b) => a.ms.compareTo(b.ms));
    // Build 2179: the donor's preferV6 filter, verbatim — IPv4
    // measured dead here passes TCP and then carries nothing, so
    // its addresses would fill the real-test slots and crowd the
    // working family out. An empty v6 set falls back to all.
    var answeredIps = answered.map((e) => e.ip).toList();
    if (preferV6) {
      final v6Only = answeredIps.where(isV6).toList();
      if (v6Only.isNotEmpty) answeredIps = v6Only;
    }
    final provenSeeds = <String>[...extra];
    if (lastWinner != null) provenSeeds.insert(0, lastWinner);
    final proven =
        provenSeeds.where((ip) => answeredIps.contains(ip)).toList();
    final open = <String>{...proven, ...answeredIps}.toList().take(
          tcpPool > proven.length ? tcpPool : proven.length,
        ).toList();
    // Build 2179 (review M-1; donor `CfFamily.measure`,
    // `perFamily = 2`): with no stored verdict the top-20 TCP
    // sort can fill every real-test slot with dead v4, so v6 is
    // never measured and no verdict is ever recorded — the first
    // race and every race after it starve identically. Guarantee
    // a per-family floor: up to 2 v6 survivors join `open` even
    // outside the TCP top-20 (the fastest v6 that answered), so
    // a first race measures v6 and records the verdict.
    if (includeV6) {
      final v6InOpen = open.where(isV6).length;
      if (v6InOpen < 2) {
        open.addAll(
          answeredIps
              .where(isV6)
              .where((ip) => !open.contains(ip))
              .take(2 - v6InOpen),
        );
      }
    }
    if (open.isEmpty) return null;

    onStep?.call(
      'Real test of ${open.length} IPs with the base config…',
    );
    final real = <({String ip, int ms, int spread})>[];
    for (var i = 0; i < open.length; i += realParallel) {
      final batch = open.sublist(
        i,
        (i + realParallel).clamp(0, open.length),
      );
      final results = await Future.wait(
        batch.map((ip) async {
          final uri = onto(sampleUri, ip);
          final a = await measure(uri);
          if (a == null || a <= 0) return null;
          final b = await measure(uri);
          if (b == null || b <= 0) return null;
          return (
            ip: ip,
            ms: a > b ? a : b,
            spread: (a - b).abs(),
          );
        }),
      );
      real.addAll(results.whereType<({String ip, int ms, int spread})>());
    }
    real.sort((a, b) => a.ms.compareTo(b.ms));
    // Build 2179: report the family verdict for the families the
    // real test actually saw — before the empty check, so a race
    // where nothing carried still records both dead.
    onFamilyVerdict?.call(
      v4: open.any((ip) => !isV6(ip))
          ? real.any((r) => !isV6(r.ip))
          : null,
      v6: open.any(isV6) ? real.any((r) => isV6(r.ip)) : null,
    );
    if (real.isEmpty) return null;

    onStep?.call(
      'Speed of the top ${speedPool < real.length ? speedPool : real.length}…',
    );
    // One at a time: parallel downloads would share the line and
    // measure each other.
    final timed = <CleanIpPick>[];
    for (final entry in real.take(speedPool)) {
      final cfg = onto(sampleUri, entry.ip);
      final mbps = await speed(cfg);
      timed.add(
        CleanIpPick(
          ip: entry.ip,
          tlsMedianMs: entry.ms,
          spreadMs: entry.spread,
          mbps: mbps,
          tried: pool.length,
        ),
      );
    }
    final withSpeed = timed.where((p) => p.mbps != null).toList();
    if (withSpeed.isNotEmpty) {
      withSpeed.sort((a, b) {
        final bySpeed = b.mbps!.compareTo(a.mbps!);
        if (bySpeed != 0) return bySpeed;
        return a.tlsMedianMs.compareTo(b.tlsMedianMs);
      });
      return withSpeed.first;
    }
    return timed.first;
  }
}
