// Build 2189 — owner device report 2026-12-12 (v2188):
// the session proof never landed and every DPI Lab real
// check failed in ~1 s while YouTube played through the
// same tunnel. Root cause (build2189-proof-diagnosis.md):
// the bridge-crossing fetch used
// Network.openConnection(URL), whose DNS half is
// access-checked per UID in netd. Ember is disallowed
// from its own VPN, so resolving the proof/Lab host on
// the VPN netId silently fell back to the carrier
// resolver, which answers blocked names with the DPI
// block-page address (10.10.34.35 accepts in xray.log);
// the bound socket crossed the TUN carrying a poisoned
// destination and failed fast, every session, every Lab
// candidate. Allowed apps use tunnel DNS and browse
// fine; SOCKS probes carry the domain to the core.
//
// Fix locked here (source shape): the name resolves
// through the live core (DoH JSON over the loopback
// SOCKS), the fetch connects by IP literal on a socket
// bound to the VPN network, TLS carries SNI + HTTPS
// endpoint identification against the real host, and no
// system-resolver lookup (openConnection/getAllByName)
// or trust-all override survives in the fetch path.
// Failure stages are named (dns/connect/tls/http-N/
// short-body/timeout/no-vpn) and journaled at both Dart
// call sites instead of one blanket fail.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _src(String rel) => File(rel).readAsStringSync();

const _testerPath =
    'android/app/src/main/kotlin/com/ralysnd/ember/XrayTester.kt';
const _mainPath =
    'android/app/src/main/kotlin/com/ralysnd/ember/MainActivity.kt';
const _controllerPath = 'lib/xray/xray_controller.dart';
const _platformPath = 'lib/xray/xray_platform.dart';

/// Nesting-aware comment strip (2189 review L-2/L-5
/// precedent): commented-out code can never satisfy a
/// shape lock.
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
      // String literal: copy verbatim (a // inside
      // "https://..." is not a comment).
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

/// The Kotlin region from [start] marker to [end] marker
/// (exclusive), comment-stripped and whitespace-flattened.
String _region(String src, String start, String end) {
  final code = _code(src);
  final at = code.indexOf(start);
  if (at < 0) throw StateError('missing $start');
  final until = code.indexOf(end, at);
  if (until <= at) throw StateError('missing $end after $start');
  return code.substring(at, until).replaceAll(RegExp(r'\s+'), ' ');
}

void main() {
  group('2189 proof fetch — resolve via core, connect by IP', () {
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

    test('the fetch binds its socket to the VPN network and '
        'connects to the resolved IP literal', () {
      expect(fetch, contains('network.bindSocket(socket)'));
      // Build 2190 (S-1): the validated literal (v4 or v6)
      // is parsed via getByName — never a hostname.
      expect(
        fetch,
        contains(
          'InetSocketAddress( '
          'java.net.InetAddress.getByName(address), port, )',
        ),
      );
      expect(fetch, contains('resolveViaCoreDoh(host, socksPort, ipv6Route)'));
    });

    test('no system-resolver lookup survives in the fetch path', () {
      for (final region in [fetch, resolve]) {
        expect(region, isNot(contains('openConnection')));
        expect(region, isNot(contains('getAllByName')));
      }
    });

    test('TLS carries SNI and HTTPS endpoint identification '
        'against the real host, with no trust-all override', () {
      expect(fetch, contains('SNIHostName(host)'));
      expect(fetch, contains('endpointIdentificationAlgorithm = "HTTPS"'));
      for (final region in [fetch, resolve]) {
        expect(region, isNot(contains('HostnameVerifier')));
        expect(region, isNot(contains('X509TrustManager')));
        expect(region, isNot(contains('checkServerTrusted')));
      }
    });

    test('resolution is DoH over the loopback SOCKS', () {
      expect(resolve, contains('cloudflare-dns.com/dns-query'));
      expect(resolve, contains('dns.google/resolve'));
      expect(resolve, contains('openViaSocks('));
      expect(resolve, contains('application/dns-json'));
    });

    test('failure stages are named, not one blanket io', () {
      for (final token in [
        '"dns"',
        '"connect"',
        '"tls"',
        '"short-body"',
        '"timeout"',
        '"no-vpn"',
      ]) {
        expect(fetch, contains(token), reason: 'missing $token');
      }
      expect(fetch, contains(r'"http-$status"'));
      expect(fetch, isNot(contains('"io"')));
    });

    test('the verdict sequence is chained, not just present '
        '(2189 review L-15)', () {
      // bind BEFORE connect, to the resolved literal.
      // PIN UPDATED by build 2192 (adversarial): the
      // per-address connect cap (4 s / half-remaining when
      // several addresses remain, full remaining for a sole
      // address) sits between bind and connect and is the
      // connect timeout — a blackholed first address can no
      // longer eat the whole budget.
      // PIN UPDATED 2192 (adversarial r4): immediately
      // after connect, ONE per-address deadline is built —
      // addressCapMs = minOf(6000, remaining() / 2) with
      // several addresses, full remaining alone;
      // addressDeadline = elapsedRealtime() + addressCapMs;
      // addressRemaining() = the lesser of remaining() and
      // the time to that deadline — and the plain socket's
      // soTimeout is addressCapMs, so an accept-then-stall
      // address cannot eat the whole budget either. The
      // old shape (soTimeout capped, then overwritten by
      // remaining() for handshake/reads) must not return.
      expect(
        fetch,
        contains(
          'network.bindSocket(socket) '
          'val connectCap = if (addresses.size > 1) { '
          'minOf(4000, remaining() / 2).coerceAtLeast(1) '
          '} else { remaining().coerceAtLeast(1) } '
          'socket.connect( '
          'InetSocketAddress( '
          'java.net.InetAddress.getByName(address), port, ), '
          'connectCap, ) '
          'val addressCapMs = if (addresses.size > 1) { '
          'minOf(6000, remaining() / 2).coerceAtLeast(1) '
          '} else { remaining().coerceAtLeast(1) } '
          'val addressDeadline = '
          'SystemClock.elapsedRealtime() + addressCapMs '
          'fun addressRemaining(): Int = minOf( '
          'remaining(), '
          '(addressDeadline - '
          'SystemClock.elapsedRealtime()).toInt(), ) '
          'socket.soTimeout = addressCapMs',
        ),
      );
      // PIN UPDATED 2192 (adversarial r4): handshake and
      // reads ride addressRemaining(), never the uncapped
      // remaining() — exactly the definition + handshake
      // soTimeout + handshake watchdog + read-loop check +
      // read soTimeout use it in this region.
      expect('addressRemaining()'.allMatches(fetch).length, 5);
      expect(fetch, isNot(contains('ssl.soTimeout = remaining()')));
      expect(
        fetch,
        isNot(contains('armWatchdog(remaining()) { socket.close() }')),
      );
      // SNI + endpoint identification actually applied.
      expect(
        fetch,
        contains(
          'params.endpointIdentificationAlgorithm = "HTTPS" '
          'ssl.sslParameters = params',
        ),
      );
      expect(fetch, contains('if (addresses.isEmpty()) return fail("dns")'));
      expect(
        fetch,
        contains(
          'if (total >= minBytes && status == 200) { '
          'return mapOf( "ok" to 1,',
        ),
      );
      expect(fetch, contains('if (status != 200) {'));
      expect(fetch, contains(r'return fail( "http-$status",'));
    });

    test('the DoH query shape is pinned (2189 review L-16)', () {
      // Build 2190 (S-1): the query suffix is selected by
      // the ipv6Route gate (A first, AAAA fallback); the
      // A filter is unchanged.
      expect(resolve, contains(r'URL("$endpoint?name=$host&$query")'));
      expect(resolve, contains('if (answer.optInt("type") != 1) { continue }'));
    });

    test('reads are deadline- and size-bounded '
        '(2189 review M-1/L-11)', () {
      expect(resolve, contains('body.size() + read > 65536'));
      // PIN UPDATED by build 2192: each DoH endpoint gets
      // its own 3 s attempt cap (attemptRemaining, the
      // lesser of the phase budget and 3 s from the attempt
      // start) so a stalled first endpoint reaches the
      // fallback; the read timeout rides that cap, never
      // the uncapped phase budget.
      expect(
        resolve,
        contains(
          'val attemptStart = SystemClock.elapsedRealtime() '
          'fun attemptRemaining(): Int = minOf( '
          'remainingMs(), '
          '(3000 - (SystemClock.elapsedRealtime() - '
          'attemptStart)).toInt(), )',
        ),
      );
      expect(
        resolve,
        contains('conn.readTimeout = attemptRemaining().coerceAtLeast(1)'),
      );
      expect(resolve, isNot(contains('readText()')));
      // PIN UPDATED 2192 (adversarial r4): the TLS socket
      // timeout rides the per-address deadline
      // (addressRemaining), not the whole remaining budget.
      expect(
        fetch,
        contains('ssl.soTimeout = addressRemaining().coerceAtLeast(1)'),
      );
      expect(fetch, isNot(contains('ssl.soTimeout = remaining()')));
      expect(fetch, contains('head.length > 16384'));
    });

    test('redirects are followed, bounded, https-only '
        '(2189 review L-12)', () {
      expect(fetch, contains('if (redirects >= 3)'));
      expect(fetch, contains('target.protocol != "https"'));
      expect(fetch, contains('"Location:"'));
    });

    test('answers are canonical dotted quads '
        '(2189 review L-13)', () {
      expect(resolve, contains('octets.size == 4'));
      expect(resolve, contains('<= 255'));
    });

    test('reachability is anchored head-to-loop '
        '(2189 review L-19)', () {
      expect(
        fetch,
        contains(
          'fun realPathFetch( context: Context, url: String, '
          'minBytes: Int, timeoutMs: Int, socksPort: Int, '
          'socksUser: String = "", socksPass: String = "", '
          'ipv6Route: Boolean = false, '
          '): Map<String, Any> { val start = '
          'SystemClock.elapsedRealtime()',
        ),
      );
      expect(
        fetch,
        contains(
          'if (addresses.isEmpty()) return fail("dns") '
          'var lastError = "connect" '
          'var redirectTo: String? = null '
          'for (address in addresses) {',
        ),
      );
      expect(
        resolve,
        contains(
          'private fun resolveViaCoreDoh( host: String, '
          'socksPort: Int, ipv6Route: Boolean, '
          'remainingMs: () -> Int, '
          // Build 2191 (SA-4): a validated literal host
          // short-circuits before the DoH machinery
          // (pinned in full by the 2190 lock's SA-4
          // group); re-pointed, not loosened.
          '): List<String> { '
          'val bareHost = host.removePrefix("[") '
          '.removeSuffix("]") '
          'if (isIpv4Literal(bareHost) || '
          'isIpv6Literal(bareHost)) { '
          'return listOf(bareHost) } '
          'val out = mutableListOf<String>() '
          'val queries = if (ipv6Route) { '
          'listOf("type=A", "type=AAAA") } else { '
          'listOf("type=A") } for (query in queries) { '
          // Build 2190 review R-1: the AAAA phase cap
          // construction sits between the query loop head
          // and the endpoint loop (pinned in full by the
          // 2190 lock); re-pointed, not loosened.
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
      expect(resolve, contains('optString("data")'));
      expect(
        resolve,
        contains('if (found.isNotEmpty()) { out.addAll(found) break }'),
      );
    });

    test('fix code is sequence-locked, caps delimited '
        '(2189 review L-20)', () {
      // Read loops: deadline check -> refresh -> read.
      // PIN UPDATED 2192 (adversarial r4): the read loop
      // checks the PER-ADDRESS deadline; expiry with
      // sibling addresses and budget left breaks to the
      // next address (lastError timeout), only a sole/
      // exhausted budget returns the timeout fail; the
      // refreshed soTimeout rides addressRemaining().
      expect(
        fetch,
        contains(
          'if (addressRemaining() <= 0) { '
          'if (addresses.size > 1 && remaining() > 0) { '
          'lastError = "timeout" break } '
          'return fail("timeout", total, status) } '
          'ssl.soTimeout = '
          'addressRemaining().coerceAtLeast(1) '
          'val read = input.read(buffer)',
        ),
      );
      // PIN UPDATED by build 2192: the DoH read refresh
      // rides the per-endpoint attemptRemaining cap (3 s),
      // not the whole phase budget.
      expect(
        resolve,
        contains(
          'conn.readTimeout = attemptRemaining().coerceAtLeast(1) '
          'val read = input.read(buffer) '
          'if (read == -1) break '
          'if (body.size() + read > 65536) { '
          'capped = true',
        ),
      );
      expect(fetch, contains('head.length > 16384) {'));
      expect(resolve, contains('octets.size == 4 &&'));
      expect(resolve, contains('<= 255 }'));
      // Redirect tail chained.
      expect(fetch, contains('redirects++ target = try { URL(target, next) }'));
      expect(
        fetch,
        contains(
          '.substringBefore("\\r\\n\\r\\n") '
          '.lineSequence()',
        ),
      );
      expect(fetch, contains('?.substringAfter(":")'));
      // Quad predicate whole, ASCII digits only (L-18).
      expect(resolve, contains("it in '0'..'9'"));
      expect(resolve, contains('!part.startsWith("0")'));
      // TLS peer name is the real host; status token index.
      expect(fetch, contains('factory.createSocket( socket, bareHost, port,'));
      expect(fetch, contains('.getOrNull(1)'));
      expect(fetch, isNot(contains('"http--1"')));
      // Watchdogs armed for handshake + DoH headers (M-2).
      // PIN UPDATED 2192 (adversarial r4): the handshake
      // watchdog is armed on addressRemaining(), the
      // per-address deadline, not remaining().
      expect(
        fetch,
        contains(
          'val handshakeWatchdog = '
          'armWatchdog(addressRemaining()) { '
          'socket.close() }',
        ),
      );
      // PIN UPDATED by build 2192: the DoH watchdog is
      // armed on the per-endpoint attemptRemaining cap.
      expect(
        resolve,
        contains(
          'val dohWatchdog = armWatchdog(attemptRemaining()) { '
          'conn.disconnect() }',
        ),
      );
    });

    test('watchdog chained to blocking calls + implementation '
        '(2189 review L-23)', () {
      // PIN UPDATED 2192 (adversarial r4): watchdog armed
      // on the per-address deadline (addressRemaining).
      expect(
        fetch,
        contains(
          'val handshakeWatchdog = '
          'armWatchdog(addressRemaining()) { '
          'socket.close() } try { ssl.startHandshake() } '
          'catch (e: Exception) { lastError = "tls" continue } '
          'finally { handshakeWatchdog.cancel(false) }',
        ),
      );
      // PIN UPDATED by build 2192: watchdog and the
      // expired-budget gate both ride attemptRemaining.
      expect(
        resolve,
        contains(
          'val dohWatchdog = armWatchdog(attemptRemaining()) { '
          'conn.disconnect() } if (attemptRemaining() <= 0) {',
        ),
      );
      expect(
        resolve,
        contains(
          'val responseCode = try { conn.responseCode } '
          'finally { dohWatchdog.cancel(false) } '
          'if (responseCode != 200) {',
        ),
      );
      final watchdog = _region(
        tester,
        'private val watchdog =',
        'private val cumulativeSeen',
      );
      expect(watchdog, contains('newSingleThreadScheduledExecutor'));
      expect(watchdog, contains('isDaemon = true'));
      expect(
        watchdog,
        contains(
          'watchdog.schedule( { runCatching { action() } }, '
          'delayMs.coerceAtLeast(1).toLong(),',
        ),
      );
    });

    test('remaining fix tokens chained (2189 review L-24)', () {
      expect(fetch, contains('.firstOrNull { it.isNotBlank() }'));
      expect(fetch, contains('?.toIntOrNull() ?: 0'));
      expect(
        fetch,
        contains('it.startsWith( "Location:", ignoreCase = true, )'),
      );
      expect(fetch, contains('if (redirectTo.isNullOrEmpty()) {'));
      expect(
        resolve,
        contains(
          // Build 2191 (SA-4): the predicate moved
          // verbatim into isIpv4Literal (shared with the
          // literal-host short-circuit); the A branch
          // calls it. Re-pointed, not loosened.
          'private fun isIpv4Literal(data: String): Boolean { '
          'val octets = data.split(".") '
          'return octets.size == 4 && octets.all { part -> '
          'part.isNotEmpty() && '
          "part.all { it in '0'..'9' } && "
          '(part.length == 1 || !part.startsWith("0")) && '
          '(part.toIntOrNull() ?: 256) <= 255 } }',
        ),
      );
      expect(resolve, contains('body.write(buffer, 0, read)'));
      expect(resolve, contains('if (capped) continue'));
      // Middles anchored: no stray return between the head
      // anchor and the resolve, nor in the endpoint loop
      // head (L-10 style segment checks).
      final fetchMiddle = fetch.substring(
        fetch.indexOf('var redirects = 0'),
        fetch.indexOf('val addresses = try {'),
      );
      expect(fetchMiddle, isNot(contains('return')));
      final resolveMiddle = resolve.substring(
        resolve.indexOf('for (endpoint in listOf('),
        resolve.indexOf('if (remainingMs() <= 0) return out'),
      );
      expect(resolveMiddle, isNot(contains('return')));
    });

    test('fix bodies + watchdog unit pinned '
        '(2189 review L-25)', () {
      expect(
        fetch,
        contains(
          r'if (status in 300..399) { "http-$status" } '
          'else { "short-body" }',
        ),
      );
      // PIN UPDATED by build 2192: the expired-budget
      // body checks attemptRemaining (per-endpoint cap).
      expect(
        resolve,
        contains(
          'if (attemptRemaining() <= 0) { '
          'dohWatchdog.cancel(false) conn.disconnect() '
          'continue }',
        ),
      );
      final watchdog = _region(
        tester,
        'private val watchdog =',
        'private val cumulativeSeen',
      );
      expect(
        watchdog,
        contains(
          'delayMs.coerceAtLeast(1).toLong(), '
          'java.util.concurrent.TimeUnit.MILLISECONDS,',
        ),
      );
    });

    test('whole-region exit counts (2189 review L-26)', () {
      int count(String region, String word) =>
          RegExp('\\b$word\\b').allMatches(region).length;
      // PIN UPDATED by build 2192: the fetch region now
      // also spans socksPathFetch/liveSocksFetch/
      // fetchViaSocks (they sit between realPathFetch and
      // resolveViaCoreDoh). realPathFetch alone is still
      // 16/1/3; the SOCKS trio adds exactly 7 returns
      // (2 core-start fails + 2 fetchViaSocks delegations
      // + http-status/timeout returns + the try-expression
      // return) and 1 break (its read loop), no continue.
      // PIN UPDATED 2192 (adversarial r4): the per-address
      // read deadline adds exactly 1 break (expiry with
      // siblings left breaks to the next address instead
      // of returning) — recomputed from the actual code:
      // return 23, continue 1, break 5.
      expect(count(fetch, 'return'), 23);
      expect(count(fetch, 'continue'), 1);
      expect(count(fetch, 'break'), 5);
      // Build 2190 (S-1): resolve gains the AAAA branch +
      // isIpv6Literal helper in this region.
      // Build 2191 (SA-4): + the literal short-circuit
      // return and the extracted isIpv4Literal return.
      // PIN UPDATED by build 2192: attemptRemaining adds
      // no exit — resolve counts recomputed unchanged.
      expect(count(resolve, 'return'), 12);
      expect(count(resolve, 'continue'), 7);
      expect(count(resolve, 'break'), 4);
    });

    test('honesty tokens chained (2189 review L-27)', () {
      expect(
        fetch,
        contains(
          'hasTransport(NetworkCapabilities.TRANSPORT_VPN) '
          '== true',
        ),
      );
      expect(
        fetch,
        contains(
          'val port = if (target.port > 0) target.port '
          'else 443',
        ),
      );
      expect(
        fetch,
        contains(
          'status = firstLine.split(" ") .getOrNull(1) '
          '?.toIntOrNull() ?: 0',
        ),
      );
      expect(fetch, contains('?.substringAfter(":") ?.trim()'));
    });

    test('sweep chains: every honesty token contiguous '
        '(2189 review L-28/L-29)', () {
      for (final chain in [
        'fun fail(error: String, bytes: Int = 0, '
            'status: Int = -1) = mapOf( "ok" to 0, '
            '"ms" to -1, "bytes" to bytes, '
            '"status" to status, "error" to error, )',
        'fun remaining(): Int = (timeoutMs - '
            '(SystemClock.elapsedRealtime() - start)).toInt()',
        // PIN UPDATED by build 2192 (adversarial): VPN
        // networks are collected first; on API 31+ ONLY our
        // ownerUid network is picked — no own-UID network
        // means no-vpn, never a foreign first-VPN fallback;
        // pre-31 (ownerUid unavailable) keeps first-VPN.
        'val vpnNetworks = cm?.allNetworks?.filter '
            '{ candidate -> '
            'cm.getNetworkCapabilities(candidate) '
            '?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) '
            '== true } ?: emptyList() '
            'val network = if '
            '(android.os.Build.VERSION.SDK_INT >= 31) { '
            'vpnNetworks.firstOrNull { candidate -> '
            'cm?.getNetworkCapabilities(candidate)?.ownerUid == '
            'android.os.Process.myUid() } '
            '} else { vpnNetworks.firstOrNull() } '
            '?: return fail("no-vpn")',
        'val host = target.host val port = '
            'if (target.port > 0) target.port else 443 '
            'val path = target.file.ifEmpty { "/" }',
        // PIN UPDATED by build 2192 (adversarial):
        // connectCap (4 s / half-remaining with several
        // addresses, full remaining alone) is computed after
        // bind and is the connect timeout.
        // PIN UPDATED 2192 (adversarial r4): then the one
        // per-address deadline (addressCapMs/addressDeadline/
        // addressRemaining) is built and the plain socket's
        // soTimeout is addressCapMs.
        'if (remaining() <= 0) return fail("timeout") '
            'var plain: Socket? = null '
            'var tls: javax.net.ssl.SSLSocket? = null '
            'try { val socket = Socket() plain = socket '
            'network.bindSocket(socket) '
            'val connectCap = if (addresses.size > 1) { '
            'minOf(4000, remaining() / 2).coerceAtLeast(1) '
            '} else { remaining().coerceAtLeast(1) } '
            'socket.connect( '
            'InetSocketAddress( '
            'java.net.InetAddress.getByName(address), port, ), '
            'connectCap, ) '
            'val addressCapMs = if (addresses.size > 1) { '
            'minOf(6000, remaining() / 2).coerceAtLeast(1) '
            '} else { remaining().coerceAtLeast(1) } '
            'val addressDeadline = '
            'SystemClock.elapsedRealtime() + addressCapMs '
            'fun addressRemaining(): Int = minOf( '
            'remaining(), '
            '(addressDeadline - '
            'SystemClock.elapsedRealtime()).toInt(), ) '
            'socket.soTimeout = addressCapMs',
        // Build 2191 (SA-4): SNI is hostname-only; a
        // literal target sends no server_name.
        'true, ) as javax.net.ssl.SSLSocket tls = ssl '
            'val params = ssl.sslParameters '
            'params.serverNames = if (hostIsLiteral) { '
            'emptyList() } else { '
            'listOf(javax.net.ssl.SNIHostName(host)) }',
        // PIN UPDATED 2192 (adversarial r4): handshake
        // soTimeout + watchdog ride addressRemaining().
        'ssl.soTimeout = addressRemaining().coerceAtLeast(1) '
            'val handshakeWatchdog = '
            'armWatchdog(addressRemaining())',
        r'val request = "GET $path HTTP/1.1\r\n" + '
            r'"Host: $hostHeader\r\n" +',
        'ssl.outputStream.write( '
            'request.toByteArray(Charsets.US_ASCII), ) '
            'ssl.outputStream.flush() '
            'val input = ssl.inputStream',
        'var total = 0 var status = -1 var head = "" '
            'var headDone = false while (true) {',
        'val read = input.read(buffer) '
            'if (read == -1) break total += read '
            'if (!headDone) { head += String( buffer, 0, '
            'read, Charsets.US_ASCII, )',
        'if (status == -1) { val firstLine = '
            'head.lineSequence() '
            '.firstOrNull { it.isNotBlank() } '
            'if (firstLine != null && '
            r'head.contains("\r\n") ) { '
            'status = firstLine.split(" ") .getOrNull(1) '
            '?.toIntOrNull() ?: 0 if (status == 0) { '
            'return fail("http-0", total, 0) }',
        r'if (head.contains("\r\n\r\n")) { '
            'headDone = true if (status == -1) { '
            'return fail("http-0", total, 0) } '
            'if (status in 300..399) { redirectTo = head',
        'if (redirectTo != null) break return fail(',
        '"ok" to 1, "ms" to '
            '(SystemClock.elapsedRealtime() - start).toInt(), '
            '"bytes" to total, "status" to status, '
            '"error" to "", )',
        // PIN UPDATED by build 2192: the fetch region now
        // also spans the SOCKS trio — pin their honesty
        // tokens contiguously too, so the region expansion
        // dilutes no guarantee: a throwaway core that
        // will not start is "core" (could-not-run), its
        // SOCKS auth is cleared before the fetch and the
        // core is killed + config deleted in finally.
        'fun socksPathFetch( context: Context, '
            'configJson: String, url: String, '
            'minBytes: Int, timeoutMs: Int, '
            '): Map<String, Any> { val port = takeFreePort() '
            'if (port < 0) { return mapOf( '
            '"ok" to 0, "ms" to -1, "bytes" to 0, '
            '"status" to -1, "error" to "core", ) }',
        'val instance = startInstance(context, config, port) '
            '?: return mapOf( '
            '"ok" to 0, "ms" to -1, "bytes" to 0, '
            '"status" to -1, "error" to "core", ) '
            'try { setSocksAuth("", "", port) '
            'return fetchViaSocks(port, url, minBytes, timeoutMs) '
            '} finally { try { kill(instance.proc) } '
            'finally { deleteQuietly(instance.configFile) } }',
        // liveSocksFetch: auth set, fetch, cleared after.
        'fun liveSocksFetch( port: Int, url: String, '
            'minBytes: Int, timeoutMs: Int, '
            'user: String = "", pass: String = "", '
            '): Map<String, Any> { try { '
            'setSocksAuth(user, pass, port) '
            'return fetchViaSocks(port, url, minBytes, timeoutMs) '
            '} finally { setSocksAuth("", "", port) } }',
        // fetchViaSocks: deadline-bounded timeouts, the
        // watchdog disconnects at the deadline, non-200
        // never passes, the read loop is deadline-checked
        // and minBytes-gated.
        'val c = openViaSocks(URL(url), port) conn = c '
            'c.connectTimeout = remaining().coerceAtLeast(1) '
            'c.readTimeout = remaining().coerceAtLeast(1) '
            'c.instanceFollowRedirects = true',
        'val watchdog = armWatchdog(remaining()) '
            '{ c.disconnect() } val status = try { '
            'c.responseCode } finally { '
            'watchdog.cancel(false) } '
            r'if (status != 200) return fail("http-$status", 0, status)',
        'while (total < minBytes) { '
            'if (remaining() <= 0) '
            'return fail("timeout", total, status) '
            'c.readTimeout = remaining().coerceAtLeast(1) '
            'val read = input.read(buffer) '
            'if (read == -1) break total += read } '
            'if (total >= minBytes) {',
      ]) {
        expect(fetch, contains(chain), reason: chain);
      }
      for (final chain in [
        // PIN UPDATED by build 2192: connect/read timeouts
        // and the body-loop deadline all ride the
        // per-endpoint attemptRemaining cap (3 s).
        'conn.connectTimeout = attemptRemaining().coerceAtLeast(1) '
            'conn.readTimeout = attemptRemaining().coerceAtLeast(1) '
            'conn.setRequestProperty( "Accept", '
            '"application/dns-json", )',
        'var capped = false while (true) { '
            'if (attemptRemaining() <= 0) { capped = true break } '
            'conn.readTimeout = attemptRemaining().coerceAtLeast(1)',
        'val text = body.toString("UTF-8") '
            'val answers = org.json.JSONObject(text) '
            '.optJSONArray("Answer") ?: continue '
            'val found = mutableListOf<String>() '
            'for (i in 0 until answers.length()) { '
            'val answer = answers.optJSONObject(i) ?: continue '
            'val data = answer.optString("data")',
        'val octets = data.split(".") '
            'return octets.size == 4 &&',
      ]) {
        expect(resolve, contains(chain), reason: chain);
      }
      final watchdog = _region(
        tester,
        'private val watchdog =',
        'private val cumulativeSeen',
      );
      expect(
        watchdog,
        contains(
          'private fun armWatchdog( delayMs: Int, '
          'action: () -> Unit, '
          '): java.util.concurrent.ScheduledFuture<*> = '
          'watchdog.schedule(',
        ),
      );
    });

    test('SOCKS auth for the DoH query is clear-after-probe', () {
      // PIN UPDATED by build 2192 (adversarial):
      // resolution is capped per hop at half of what
      // remains (resolveDeadline = elapsedRealtime() +
      // remaining() / 2, recomputed each redirect hop —
      // not an absolute deadline from the first hop) and
      // the budget lambda is the lesser of remaining() and
      // the time to that deadline — a stalled DoH can no
      // longer starve the fetch. Auth set/clear shape
      // unchanged.
      expect(
        fetch,
        contains(
          'val resolveDeadline = '
          'SystemClock.elapsedRealtime() + remaining() / 2 '
          'val addresses = try { '
          'setSocksAuth(socksUser, socksPass, socksPort) '
          'resolveViaCoreDoh(host, socksPort, ipv6Route) { '
          'minOf( remaining(), '
          '(resolveDeadline - '
          'SystemClock.elapsedRealtime()).toInt(), ) } '
          '} finally { setSocksAuth("", "", socksPort) }',
        ),
      );
    });
  });

  group('2189 proof fetch — Dart wiring', () {
    test('both call sites pass the live SOCKS port and SOCKS auth', () {
      // PIN UPDATED by build 2192: the LAN-auth getters
      // were renamed _socksUser/_socksPass with a
      // local-proxy fallback (LAN login when sharing auth
      // is ready, else the local-proxy login when ready
      // and sharing is off, else noauth — the same
      // selection the config builder emits), and the
      // second realPathFetch call site (DPI Lab) moved to
      // the throwaway-core socksPathFetch, leaving ONE
      // bridge realPathFetch call. The second proof call
      // site is now the counter-evidence liveSocksFetch
      // fallback in _bridgeProofPass. Both proof calls
      // still pass the live SOCKS port + SOCKS auth.
      final controller = _flat(_src(_controllerPath));
      expect(
        controller,
        contains(
          'String get _socksUser => settings.lanShareAuthReady '
          '? settings.lanShareUser '
          ': (!settings.lanShareEnabled && '
          'settings.localProxyAuthReady) '
          "? settings.localProxyUser : '';",
        ),
      );
      expect(
        controller,
        contains(
          'String get _socksPass => settings.lanShareAuthReady '
          '? settings.lanSharePass '
          ': (!settings.lanShareEnabled && '
          'settings.localProxyAuthReady) '
          "? settings.localProxyPass : '';",
        ),
      );
      List<String> callsTo(String marker) {
        final calls = <String>[];
        var at = 0;
        while (true) {
          at = controller.indexOf(marker, at);
          if (at < 0) break;
          final end = controller.indexOf(');', at);
          calls.add(controller.substring(at, end));
          at = end;
        }
        return calls;
      }

      final bridgeCalls = callsTo('XrayPlatform.realPathFetch(');
      expect(bridgeCalls.length, 1);
      final coreCalls = callsTo('XrayPlatform.liveSocksFetch(');
      expect(coreCalls.length, 1);
      for (final call in [...bridgeCalls, ...coreCalls]) {
        expect(call, contains('socksPort: settings.socksPort'));
        expect(call, contains('socksUser: _socksUser'));
        expect(call, contains('socksPass: _socksPass'));
      }
      // PIN UPDATED by build 2192: the counter-evidence
      // fallback is sequence-locked — it runs only after
      // the bridge fetch fails to prove, demands the live
      // core fetch the proof page AND >= 32768 bytes of
      // real downlink across the proof window, and every
      // other path still returns false.
      // PIN UPDATED 2192 (adversarial r5): the LAN-share
      // gate is NOT-stamped (adopted session) OR the
      // SESSION stamp OR the live setting — so toggling
      // sharing off mid-session cannot re-enable the
      // fallback while LAN clients' downlink still
      // rides the counters, and an adopted session
      // (never stamped in this process) never runs it.
      expect(
        controller,
        contains(
          'if (bridgeFetchProves(r)) return true; '
          'if (!_sessionLanStamped || _sessionLanShare || '
          'settings.lanShareEnabled) { return false; } '
          'await _proofDownlinkDelta(); '
          'checkAlive(); '
          'final core = await XrayPlatform.liveSocksFetch( '
          'socksPort: settings.socksPort, '
          'url: dpiLabRealCheckUrl, '
          'minBytes: dpiLabRealCheckMinBytes, '
          'timeoutMs: 8000, '
          'socksUser: _socksUser, '
          'socksPass: _socksPass, ); '
          'checkAlive(); '
          'if (core == null || !core.ok) return false; '
          'final after = await _proofDownlinkDelta(); '
          'checkAlive(); '
          'if (after >= core.bytes + 65536) { '
          "diagnostics.add( 'connect',",
        ),
      );
      expect(
        controller,
        contains(
          "_lastProofFetchError = ''; return true; } "
          'return false; }',
        ),
      );
      // PIN UPDATED 2192 (adversarial r5): the session
      // LAN-share stamp and its stamped flag are taken
      // from the setting immediately before setOn, so
      // the fallback gate above judges the session
      // that actually dialed (adoption never stamps).
      expect(
        controller,
        contains(
          '_sessionLanShare = settings.lanShareEnabled; '
          '_sessionLanStamped = true; '
          'await XrayPlatform.setOn(',
        ),
      );
    });

    test('the platform channel carries the SOCKS arguments', () {
      final platform = _flat(_src(_platformPath));
      expect(platform, contains("'socksPort': socksPort"));
      expect(platform, contains("'socksUser': socksUser"));
      expect(platform, contains("'socksPass': socksPass"));
    });

    test('MainActivity forwards the SOCKS arguments', () {
      final main = _region(
        _src(_mainPath),
        '"xrayRealPathFetch"',
        '"xrayMeasureDelayEx"',
      );
      expect(main, contains('call.argument<Int>("socksPort")'));
      expect(main, contains('socksPort, socksUser, socksPass'));
    });

    test('the journaled stage is cleared per proof run '
        '(2189 review L-14)', () {
      final controller = _flat(_src(_controllerPath));
      expect(
        controller,
        contains(
          "bool freshProof = false, }) async { "
          "_lastProofFetchError = ''; if (freshProof) {",
        ),
      );
    });

    test('failure stages are journaled at both call sites', () {
      final controller = _flat(_src(_controllerPath));
      expect(controller, contains('The real check fetch failed at the'));
      expect(controller, contains('_lastProofFetchError'));
      expect(controller, contains('proof fetch failed at the'));
    });
  });
}
