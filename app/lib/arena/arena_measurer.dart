/// Build 2177: the race's real measurements — the [ArenaMeasurer]
/// over Ember's own throwaway-core probes. No engine file is
/// touched: every call below is an existing Dart-side platform
/// channel (`XrayPlatform`) or plain dart:io.
///
///   - qualify / latency / stability: `measureDelayEx` on the test
///     config (one real request through a throwaway core; the
///     native side times a 204 through the node).
///   - reach: `serviceCheck` HEAD to `www.cloudflare.com` through
///     the same throwaway core — the donor's reach round asks the
///     Cloudflare-hosted `cdn-cgi/trace` page; the channel takes
///     hosts, not URLs, so the root HEAD is the same question
///     (did a Cloudflare-hosted page answer through this config?).
///   - speed: `speedTest` (bytes/s through a throwaway core) as
///     Mbit/s — the donor's fixed 1 MB OVH file is the same shape
///     with a different fixture; Ember's native side uses the
///     Cloudflare speed endpoint.
///   - TCP / TLS pre-checks: plain dart:io (`DartArenaProbes`).
///
/// A config that does not parse, or whose test config cannot be
/// built, measures as "no answer" — never as a number.
library;

import 'dart:async';

import '../net/service_check.dart';
import '../xray/config_builder.dart';
import '../xray/link_parser.dart';
import '../xray/xray_models.dart';
import '../xray/xray_platform.dart';
import 'arena_engine.dart';

/// The Cloudflare-hosted page the reach round asks through each
/// config (donor `ArenaEngine.REACH_URL` is
/// `https://www.cloudflare.com/cdn-cgi/trace`; the channel takes a
/// host, so the root HEAD carries the same question).
const String arenaReachHost = 'www.cloudflare.com';

class XrayArenaMeasurer implements ArenaMeasurer {
  XrayArenaMeasurer(this.settings);

  final XraySettings settings;

  String? _testConfig(String uri) {
    final profile = parseLink(uri);
    if (profile == null) return null;
    try {
      return buildTestConfig(profile, settings);
    } catch (_) {
      return null;
    }
  }

  /// Build 2180: the full test config for [uri], for the Kotlin race
  /// (`arenaStart` hands one per candidate URI — the Kotlin measurer
  /// strips it for delay/reach and uses it whole for speed). Thin
  /// public wrapper over [_testConfig]; the race no longer calls
  /// the measurer directly.
  String? testConfig(String uri) => _testConfig(uri);

  @override
  Future<int?> measure(String uri) async {
    final config = _testConfig(uri);
    if (config == null) return null;
    try {
      final r = await XrayPlatform.measureDelayEx(
        config,
        rounds: 1,
        timeoutMs: settings.delayTestTimeoutMs,
      ).timeout(_measureCap);
      final ms = (r['ms'] as num?)?.toInt();
      return ms != null && ms > 0 ? ms : null;
    } catch (_) {
      return null;
    }
  }

  @override
  Future<int?> reach(String uri) async {
    final config = _testConfig(uri);
    if (config == null) return null;
    try {
      final m = await XrayPlatform.serviceCheck(
        config,
        [arenaReachHost],
      ).timeout(_reachCap);
      final result = ServiceCheckResult.fromMap(
        m,
        const [ServiceCheckTarget(arenaReachHost, 'Cloudflare')],
      );
      if (result.entries.isEmpty) return null;
      final entry = result.entries.first;
      return entry.reachable && entry.ms > 0 ? entry.ms : null;
    } catch (_) {
      return null;
    }
  }

  @override
  Future<double?> speed(String uri) async {
    final config = _testConfig(uri);
    if (config == null) return null;
    try {
      final bytesPerSec = await XrayPlatform.speedTest(config).timeout(
        _speedCap,
      );
      if (bytesPerSec <= 0) return null;
      return bytesPerSec * 8 / 1000000;
    } catch (_) {
      return null;
    }
  }

  @override
  Future<int> tcpOpen(String host, int port, {int timeoutMs = 3000}) =>
      DartArenaProbes.tcpOpen(host, port, timeoutMs: timeoutMs);

  @override
  Future<bool> tlsAnswers(
    String host,
    int port,
    String sni, {
    String security = 'tls',
  }) =>
      DartArenaProbes.tlsAnswers(host, port, sni, security: security);

  /// Build 2178: a Dart-side cap on every throwaway-core call, so
  /// a hung platform channel can never freeze the race forever
  /// with no error — the 2177 port awaited the native side
  /// unbounded. Each cap sits above the native side's own worst
  /// case (`XrayTester`: measure ~12 s port wait + the request
  /// timeout, reach ~12 s + 20 s, speed ~12 s + the 8 s window),
  /// so a live call is never cut short — only a dead one is.
  Duration get _measureCap => Duration(
        milliseconds: settings.delayTestTimeoutMs + 15000,
      );
  static const Duration _reachCap = Duration(seconds: 45);
  static const Duration _speedCap = Duration(seconds: 45);
}
