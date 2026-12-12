// Build 2190 — LOW S-1 (build2189-strict-analysis.md):
// the 2189 proof/Lab resolver asked only for A records, so
// on an IPv6-only exit with the IPv6-route setting ON the
// proof/Lab fetch still false-failed a working tunnel (the
// AAAA half of build2189-proof-diagnosis.md §3(b) was
// dropped in implementation). Fix locked here (source
// shape, head-anchored and sequence-chained like the 2189
// lock): settings.ipv6Route is plumbed Dart -> channel ->
// MainActivity -> XrayTester.realPathFetch ->
// resolveViaCoreDoh; when ON, type=AAAA is also queried
// (same endpoints/budget/SOCKS auth), type==28 answers are
// validated as IPv6 literals and appended after the A
// answers, and the fetch tries them on the VPN-bound
// socket with SNI + HTTPS endpoint identification against
// the real host. When OFF there is no AAAA query and no v6
// attempt — exactly the 2189 behaviour. The verdict still
// requires the TUN-crossing authenticated fetch; DoH
// success alone stamps nothing.
//
// Review fix round (build2190-review.md R-1/R-2, still
// 2190): R-1 caps the optional AAAA phase at half of the
// budget remaining when it starts (a reserve subtracted
// from the shared budget, bounding its whole endpoint
// loop) so a stalled AAAA DoH cannot starve the primary
// fetch into a false "timeout"; R-2 pins the validator's
// groups() body and `val all = ...` construction, whose
// mutation to emptyList() previously slipped this lock
// and rejected every uncompressed AAAA answer. R-3
// (re-review): the R-1 anti-bypass counts also pin
// `val remainingMs` == 1, so an inner re-shadow of the
// capped lambda cannot uncap the endpoint loop.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _src(String rel) => File(rel).readAsStringSync();

const _testerPath =
    'android/app/src/main/kotlin/com/ralysnd/ember/XrayTester.kt';
const _mainPath =
    'android/app/src/main/kotlin/com/ralysnd/ember/MainActivity.kt';
const _controllerPath = 'lib/xray/xray_controller.dart';
const _platformPath = 'lib/xray/xray_platform.dart';
const _modelsPath = 'lib/xray/xray_models.dart';

/// Nesting-aware comment strip (2189 lock precedent):
/// commented-out code can never satisfy a shape lock.
String _code(String src) {
  final out = StringBuffer();
  var depth = 0;
  var i = 0;
  while (i < src.length) {
    if (depth > 0) {
      if (src.startsWith('/*', i)) {
        depth++;
        i += 2;
      } else if (src.startsWith('*/', i)) {
        depth--;
        i += 2;
      } else {
        if (src[i] == '\n') out.write('\n');
        i++;
      }
    } else if (src.startsWith('/*', i)) {
      depth = 1;
      i += 2;
    } else if (src.startsWith('//', i)) {
      while (i < src.length && src[i] != '\n') {
        i++;
      }
    } else if (src[i] == '"' || src[i] == "'") {
      final quote = src[i];
      final triple = src.startsWith(quote * 3, i);
      final end = triple ? quote * 3 : quote;
      var j = i + end.length;
      while (j < src.length) {
        if (!triple && src[j] == '\\') {
          j += 2;
          continue;
        }
        if (src.startsWith(end, j)) {
          j += end.length;
          break;
        }
        if (!triple && src[j] == '\n') break;
        j++;
      }
      out.write(src.substring(i, j));
      i = j;
    } else {
      out.write(src[i]);
      i++;
    }
  }
  return out.toString();
}

String _flat(String src) => _code(src).replaceAll(RegExp(r'\s+'), ' ');

String _region(String src, String start, String end) {
  final code = _code(src);
  final at = code.indexOf(start);
  if (at < 0) throw StateError('missing $start');
  final until = code.indexOf(end, at);
  if (until <= at) throw StateError('missing $end after $start');
  return code.substring(at, until).replaceAll(RegExp(r'\s+'), ' ');
}

int _count(String region, String needle) =>
    needle.allMatches(region).length;

void main() {
  group('2190 S-1 — ipv6Route plumbing Dart to Kotlin', () {
    final tester = _src(_testerPath);
    final fetch = _region(
      tester,
      'fun realPathFetch(',
      'private fun resolveViaCoreDoh(',
    );
    final resolve = _region(
      tester,
      'private fun resolveViaCoreDoh(',
      'fun exitInfo(',
    );

    test('both Dart call sites pass settings.ipv6Route', () {
      final controller = _flat(_src(_controllerPath));
      final calls = <String>[];
      var at = 0;
      while (true) {
        at = controller.indexOf('XrayPlatform.realPathFetch(', at);
        if (at < 0) break;
        final end = controller.indexOf(');', at);
        calls.add(controller.substring(at, end));
        at = end;
      }
      expect(calls.length, 2);
      for (final call in calls) {
        expect(call, contains('ipv6Route: settings.ipv6Route'));
        expect(call, contains('socksPort: settings.socksPort'));
      }
    });

    test('the platform channel carries ipv6Route, default OFF', () {
      final platform = _flat(_src(_platformPath));
      expect(
        platform,
        contains(
          "String socksPass = '', bool ipv6Route = false}) async {",
        ),
      );
      expect(platform, contains("'ipv6Route': ipv6Route"));
      // The setting itself still defaults OFF (defaults law).
      expect(_flat(_src(_modelsPath)),
          contains('bool ipv6Route = false;'));
    });

    test('MainActivity forwards ipv6Route, absent = OFF', () {
      final main = _region(
        _src(_mainPath),
        '"xrayRealPathFetch"',
        '"xrayMeasureDelayEx"',
      );
      expect(
        main,
        contains(
          'val ipv6Route = '
          'call.argument<Boolean>("ipv6Route") ?: false '
          'inBackground(result) { '
          'XrayTester.realPathFetch( this, url, minBytes, '
          'timeoutMs, socksPort, socksUser, socksPass, '
          'ipv6Route, ) }',
        ),
      );
    });

    test('Kotlin signatures carry ipv6Route, default OFF, '
        'chained into the resolve under the SOCKS auth', () {
      expect(
        fetch,
        contains(
          'fun realPathFetch( context: Context, url: String, '
          'minBytes: Int, timeoutMs: Int, socksPort: Int, '
          'socksUser: String = "", socksPass: String = "", '
          'ipv6Route: Boolean = false, '
          '): Map<String, Any> {',
        ),
      );
      expect(
        fetch,
        contains(
          'setSocksAuth(socksUser, socksPass, socksPort) '
          'resolveViaCoreDoh(host, socksPort, ipv6Route) { '
          'remaining() } '
          '} finally { setSocksAuth("", "", socksPort) }',
        ),
      );
      expect(
        resolve,
        contains(
          'private fun resolveViaCoreDoh( host: String, '
          'socksPort: Int, ipv6Route: Boolean, '
          'remainingMs: () -> Int, ): List<String> {',
        ),
      );
    });
  });

  group('2190 S-1 — AAAA gated on ipv6Route, A first', () {
    final tester = _src(_testerPath);
    final fetch = _region(
      tester,
      'fun realPathFetch(',
      'private fun resolveViaCoreDoh(',
    );
    final resolve = _region(
      tester,
      'private fun resolveViaCoreDoh(',
      'fun exitInfo(',
    );

    test('the query list is gated: ON = A then AAAA, '
        'OFF = A only (no AAAA query)', () {
      expect(
        resolve,
        contains(
          'val out = mutableListOf<String>() '
          'val queries = if (ipv6Route) { '
          'listOf("type=A", "type=AAAA") } else { '
          'listOf("type=A") } '
          'for (query in queries) { '
          'val sharedRemainingMs = remainingMs '
          'val aaaaReserveMs = if (query == "type=AAAA") { '
          'val remainingAtStart = sharedRemainingMs() '
          'remainingAtStart - remainingAtStart / 2 '
          '} else { 0 } '
          'val remainingMs: () -> Int = { '
          'sharedRemainingMs() - aaaaReserveMs } '
          'for (endpoint in listOf(',
        ),
      );
      // A is queried before AAAA (common path unchanged).
      expect(
        resolve.indexOf('listOf("type=A", "type=AAAA")'),
        greaterThanOrEqualTo(0),
      );
      // Exactly three type=AAAA mentions: the gated list,
      // the R-1 cap selector, and the answer-branch
      // selector. None in the fetch.
      expect(_count(resolve, 'type=AAAA'), 3);
      expect(_count(fetch, 'AAAA'), 0);
    });

    test('AAAA rides the same endpoints and shared budget', () {
      expect(
        resolve,
        contains(
          'for (endpoint in listOf( '
          '"https://cloudflare-dns.com/dns-query", '
          '"https://dns.google/resolve", )) { '
          'if (remainingMs() <= 0) return out '
          'try { val conn = openViaSocks( '
          r'URL("$endpoint?name=$host&$query"), socksPort, )',
        ),
      );
      // The fetch loop shares the same deadline across the
      // v4 and v6 attempts.
      expect(
        fetch,
        contains(
          'for (address in addresses) { '
          'if (remaining() <= 0) return fail("timeout")',
        ),
      );
      // Per-type answers append in query order: A answers
      // land in out before any AAAA answer can.
      expect(
        resolve,
        contains(
          'if (found.isNotEmpty()) { out.addAll(found) break }',
        ),
      );
    });

    test('R-1: AAAA phase capped at half the remaining '
        'budget, reserve kept for the fetch, cap bounds '
        'the whole endpoint loop', () {
      // The cap construction, chained from the query loop
      // head to the endpoint loop head: AAAA reserves
      // ceil(remaining/2) for connect/handshake/body and
      // may spend at most floor(remaining/2); A reserves
      // 0 (uncapped, 2189 behaviour). The shadowed
      // remainingMs subtracts the fixed reserve from the
      // shared budget, so the cap is one phase deadline
      // across cloudflare -> google, never a fresh
      // per-endpoint slice of the reserve.
      expect(
        resolve,
        contains(
          'for (query in queries) { '
          'val sharedRemainingMs = remainingMs '
          'val aaaaReserveMs = if (query == "type=AAAA") { '
          'val remainingAtStart = sharedRemainingMs() '
          'remainingAtStart - remainingAtStart / 2 '
          '} else { 0 } '
          'val remainingMs: () -> Int = { '
          'sharedRemainingMs() - aaaaReserveMs } '
          'for (endpoint in listOf(',
        ),
      );
      // No bypass: the shared (uncapped) budget is named
      // only at its capture, the at-start snapshot, and
      // inside the capped lambda; the reserve only at its
      // construction and inside the lambda. Any endpoint
      // code reaching for the uncapped budget breaks this.
      // R-3 (re-review): the shadow's own name is pinned
      // too — a second `val remainingMs` inside the
      // endpoint try would re-shadow the capped lambda
      // for every consumer below it (legal Kotlin
      // inner-scope shadowing) and silently restore the
      // R-1 starvation with the counts above still green.
      expect(_count(resolve, 'sharedRemainingMs'), 3);
      expect(_count(resolve, 'aaaaReserveMs'), 2);
      expect(_count(resolve, 'val remainingMs'), 1);
      // Every budget consumer in the endpoint loop reads
      // the shadowed (capped) remainingMs: endpoint entry
      // (a phase-expired fallback endpoint returns the A
      // answers at once instead of eating the reserve),
      // connect/read timeouts, the DoH watchdog, the
      // expired-budget re-check, and the body-read loop.
      for (final chain in [
        ')) { if (remainingMs() <= 0) return out '
            'try { val conn = openViaSocks(',
        'conn.connectTimeout = '
            'remainingMs().coerceAtLeast(1) '
            'conn.readTimeout = remainingMs().coerceAtLeast(1)',
        'val dohWatchdog = armWatchdog(remainingMs()) { '
            'conn.disconnect() } '
            'if (remainingMs() <= 0) {',
        'while (true) { if (remainingMs() <= 0) { '
            'capped = true break } '
            'conn.readTimeout = '
            'remainingMs().coerceAtLeast(1)',
      ]) {
        expect(resolve, contains(chain), reason: chain);
      }
    });

    test('type==28 answers only, validated as v6 literals', () {
      expect(
        resolve,
        contains(
          'if (query == "type=AAAA") { '
          'if (answer.optInt("type") != 28) { continue } '
          'if (isIpv6Literal(data)) { found.add(data) } '
          '} else { '
          'if (answer.optInt("type") != 1) { continue }',
        ),
      );
    });

    test('IPv6 literal validation is canonical and '
        'fail-closed (charset, no zone, structure, parse)', () {
      for (final chain in [
        'private fun isIpv6Literal(data: String): Boolean { '
            'if (!data.contains(":") || data.contains("%")) { '
            'return false }',
        "if (!data.all { it in '0'..'9' || it in 'a'..'f' || "
            "it in 'A'..'F' || it == ':' } ) { return false }",
        'val halves = data.split("::") '
            'if (halves.size > 2) return false',
        // R-2: the group construction itself is pinned —
        // groups() body and the `val all = ...` assembly
        // (mutating all to emptyList() previously slipped
        // this lock and rejected every uncompressed AAAA
        // answer while compressed ones still validated).
        'fun groups(part: String): List<String> = '
            'if (part.isEmpty()) emptyList() '
            'else part.split(":") '
            'val all = groups(halves[0]) +',
        'val all = groups(halves[0]) + '
            'if (halves.size == 2) groups(halves[1]) '
            'else emptyList() '
            'if (all.any { it.isEmpty() || it.length > 4 }) { '
            'return false }',
        'if (all.any { it.isEmpty() || it.length > 4 }) { '
            'return false }',
        'if (halves.size == 1 && all.size != 8) return false '
            'if (halves.size == 2 && all.size > 7) return false',
        'val parsed = try { '
            'java.net.InetAddress.getByName(data) '
            '} catch (e: Exception) { return false } '
            'return parsed is java.net.Inet6Address && '
            '!parsed.isAnyLocalAddress }',
      ]) {
        expect(resolve, contains(chain), reason: chain);
      }
    });

    test('no system-resolver fallback survives; getByName '
        'only ever sees a validated literal', () {
      for (final region in [fetch, resolve]) {
        expect(region, isNot(contains('openConnection')));
        expect(region, isNot(contains('getAllByName')));
        expect(region, isNot(contains('HostnameVerifier')));
        expect(region, isNot(contains('X509TrustManager')));
      }
      // One parse at connect (the validated address), one
      // in the v6 validator (the charset-checked data).
      expect(_count(fetch, 'InetAddress.getByName('), 1);
      expect(_count(resolve, 'InetAddress.getByName('), 1);
      expect(
        fetch,
        contains('java.net.InetAddress.getByName(address)'),
      );
      expect(
        resolve,
        contains('java.net.InetAddress.getByName(data)'),
      );
    });
  });

  group('2190 S-1 — v6 connect on the bound socket, '
      'honesty preserved', () {
    final tester = _src(_testerPath);
    final fetch = _region(
      tester,
      'fun realPathFetch(',
      'private fun resolveViaCoreDoh(',
    );

    test('bind before connect to the literal, SNI and '
        'endpoint identification against the real host', () {
      expect(
        fetch,
        contains(
          'network.bindSocket(socket) socket.connect( '
          'InetSocketAddress( '
          'java.net.InetAddress.getByName(address), port, ), '
          'remaining().coerceAtLeast(1), )',
        ),
      );
      expect(
        fetch,
        contains('factory.createSocket( socket, host, port,'),
      );
      expect(
        fetch,
        contains(
          'params.serverNames = '
          'listOf(javax.net.ssl.SNIHostName(host)) '
          'params.endpointIdentificationAlgorithm = "HTTPS" '
          'ssl.sslParameters = params',
        ),
      );
    });

    test('Host header bracketed for a v6-literal host, '
        'explicit port appended, common form unchanged', () {
      expect(
        fetch,
        contains(
          r'val bareHost = host.removePrefix("[") '
          r'.removeSuffix("]") '
          r'val hostHeader = if (bareHost.contains(":")) { '
          r'if (target.port > 0) { '
          r'"[$bareHost]:${target.port}" } else { '
          r'"[$bareHost]" } } else if (target.port > 0) { '
          r'"$bareHost:${target.port}" } else { bareHost }',
        ),
      );
      expect(fetch, contains(r'"Host: $hostHeader\r\n" +'));
    });

    test('the verdict still requires the TUN fetch: empty '
        'resolution fails dns, ok needs status 200 + bytes', () {
      expect(
        fetch,
        contains('if (addresses.isEmpty()) return fail("dns")'),
      );
      expect(
        fetch,
        contains(
          'if (total >= minBytes && status == 200) { '
          'return mapOf( "ok" to 1,',
        ),
      );
    });

    test('pubspec is 2.2.0+2190', () {
      expect(_src('pubspec.yaml'), contains('version: 2.2.0+2190'));
    });
  });
}
