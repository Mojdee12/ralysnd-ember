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
///   - IPv4 only in this build (the donor also samples IPv6 when a
///     v6 route is cached); the pool filter keeps v4 addresses.
///   - The speed step rides Ember's own throwaway-core speed test
///     (`XrayPlatform.speedTest`, Cloudflare speed endpoint) rather
///     than the donor's fixed 1 MB OVH file.
library;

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
  static List<String> candidates({
    String? lastWinner,
    List<String> extra = const [],
    Random? random,
  }) {
    final raw = <String>[
      ...extra,
      ...sample(samplePool, random: random),
    ];
    if (lastWinner != null && lastWinner.isNotEmpty) {
      raw.insert(0, lastWinner);
    }
    final pool = raw.map(bare).where(isIpv4).toList();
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
  ///      (proven ones always included);
  ///   2. each one carries a real request through the base config,
  ///      twice, [realParallel] at a time; both must answer, and
  ///      the SLOWER of the two is its score, so a lucky shot
  ///      cannot win over a steady address;
  ///   3. the best [speedPool] carry the same download speed test,
  ///      one at a time, and the most Mbit/s wins; if neither
  ///      download finishes, the best real delay does.
  /// Null when no address carried the base config at all.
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
  }) async {
    final pool = candidates(
      lastWinner: lastWinner,
      extra: extra,
      random: random,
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
    final answeredIps = answered.map((e) => e.ip).toList();
    final provenSeeds = <String>[...extra];
    if (lastWinner != null) provenSeeds.insert(0, lastWinner);
    final proven =
        provenSeeds.where((ip) => answeredIps.contains(ip)).toList();
    final open = <String>{...proven, ...answeredIps}.toList().take(
          tcpPool > proven.length ? tcpPool : proven.length,
        ).toList();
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
