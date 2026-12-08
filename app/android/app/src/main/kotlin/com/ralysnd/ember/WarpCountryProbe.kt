package com.ralysnd.ember

import android.content.Context
import android.os.SystemClock
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import java.io.File
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.URL
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * Build 2175 — Warp country list + real per-country ping (NAT64).
 *
 * Port of donor `Nat64Probe.kt` (Ralysnd v1.2.45, GPL-3.0; credited in
 * Settings → Info → Open Source Licenses). The ping on the country list:
 * a real, short WARP connection per gateway — not ICMP/TCP (the US
 * gateway refused TCP yet carried WARP). Per gateway: the Aether engine
 * with its endpoint pinned to that gateway, Cloudflare's trace (proof
 * data crosses, and the exit country it really gives), the round trip of
 * a second request on the open connection, and a short download for the
 * speed.
 *
 * ADAPTATIONS vs the donor (spec §2.2 — nothing else changed):
 * - Spawn: one `AetherSlot` per parallel lane (4 slots, ports
 *   20900–20903, dirs `warp/probe0`…`warp/probe3`), driven through the
 *   public `start(context, AetherRunOptions(...))` / `stop()` /
 *   `isConnected()` — never a raw `ProcessBuilder`, never a live slot
 *   (`AetherCore.slot()` maps every non-live id to `masque`, so the
 *   probe constructs its own slots directly). Readiness is polled via
 *   `isConnected()` under the same 22 s budget (the slot drains stdout
 *   internally, so there is no `socks5 server listening` line to scrape).
 * - HTTP: `java.net` throughout (Ember Kotlin has no OkHttp). The trace
 *   + 2nd-request RTT ride ONE raw socket through the lane's SOCKS
 *   (SOCKS5 greeting + CONNECT + TLS, following the in-tree
 *   `EmberWarpCore.dataProofThroughSocks` pattern); the speed test is an
 *   `HttpsURLConnection` through the same SOCKS proxy. The 2 MB / 5 s /
 *   32 KiB-floor shape is the donor's.
 * - Identity: the probe slot's own public `ensureIdentity(context,
 *   "wg")` on lane 0, copied as `tunnel.toml` into lanes 1–3 (spec D-2).
 *   D-1 FAIL-CLOSED: a probe-identity failure reports `identity` and
 *   the run stops — the live identity is NEVER copied.
 * - IPv6 gate: the public `AetherFamily.hasIpv6RouteCached()`.
 * - Per-run data dir: the donor deletes `run$port` after each
 *   measurement; the Ember slot dirs persist (they hold the identity).
 *   Orphan safety: the plugin reaps the probe slots' pid files on
 *   attach (`AetherSlot.reapOrphan`, module-visible) and stops all probe
 *   slots on detach, because `AetherCore.stopAll()` covers only the two
 *   live slots.
 */
class WarpCountryProbe(val context: Context) {

    data class State(
        val running: Boolean = false,
        val done: Int = 0,
        val total: Int = 0,
        /** Gateway keys being measured right now. */
        val testing: Set<String> = emptySet(),
        val error: String? = null,
    )

    /** What `cdn-cgi/trace` through the tunnel says, plus the 2nd-request RTT. */
    data class TraceVerdict(
        val ok: Boolean,
        val exitLoc: String?,
        val colo: String?,
        val rttMs: Long? = null,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    @Volatile private var job: Job? = null

    /** The four isolated probe lanes. Never a live slot. */
    val lanes: List<AetherSlot> =
        PROBE_DIRS.mapIndexed { i, dir -> AetherSlot("warp-probe-$i", BASE_PORT + i, dir) }

    fun cancel() {
        job?.cancel()
        lanes.forEach { runCatching { it.stop() } }
        _state.value = _state.value.copy(running = false, testing = emptySet())
    }

    /** Detach: stop every probe lane (the live slots are never touched). */
    fun stopAll() = cancel()

    /** Reap probe-slot orphan cores left by a previous process. */
    fun reapOrphans() {
        lanes.forEach { runCatching { it.reapOrphan(context) } }
    }

    /**
     * Pings [country]'s gateways, or every gateway when [country] is null
     * or blank (the donor UI's ping-all is `start(ctx)` with no `only` —
     * all gateways). [onDone] is invoked exactly once, with the error
     * string or null; the plugin answers the `startPing` method call from
     * it. A run already in progress is left alone and [onDone] is answered
     * immediately with null (donor: `start` returns early when active).
     */
    fun start(
        country: String?,
        noize: String = "",
        keepalive: Int = 25,
        onDone: (String?) -> Unit,
    ) {
        if (job?.isActive == true) {
            onDone(null)
            return
        }
        val app = context.applicationContext
        job = scope.launch {
            var err: String? = null
            try {
                val list = if (country.isNullOrBlank()) {
                    WarpCountryExits.gateways(app)
                } else {
                    WarpCountryExits.gatewaysOf(app, country)
                }
                _state.value = State(running = true, total = list.size)
                if (!AetherFamily.hasIpv6RouteCached()) error("no_ipv6")
                if (!ensureProbeIdentity()) error("identity")
                val gate = Semaphore(PARALLEL)
                list.mapIndexed { i, gw ->
                    async {
                        gate.withPermit {
                            if (!isActive) return@withPermit
                            _state.value = _state.value.let { it.copy(testing = it.testing + gw.key) }
                            val r = measure(gw, lanes[i % PARALLEL], noize, keepalive)
                            WarpCountryExits.recordProbe(app, gw, r)
                            _state.value = _state.value.let { it.copy(testing = it.testing - gw.key, done = it.done + 1) }
                        }
                    }
                }.awaitAll()
                _state.value = _state.value.copy(running = false, testing = emptySet())
            } catch (e: kotlinx.coroutines.CancellationException) {
                _state.value = _state.value.copy(running = false, testing = emptySet())
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "ping failed: ${e.message}")
                err = e.message
                _state.value = _state.value.copy(running = false, testing = emptySet(), error = e.message)
            } finally {
                lanes.forEach { runCatching { it.stop() } }
            }
            onDone(err)
        }
    }

    // ── the identity ────────────────────────────────────────────────────────────────────────────

    /**
     * The measurements' own WARP identity, made once by lane 0 and shared
     * with lanes 1–3 as `tunnel.toml` (spec D-2). D-1 FAIL-CLOSED: when no
     * probe identity can be made, this returns false and the run reports
     * `identity` — the live identity is never copied, never read.
     */
    private fun ensureProbeIdentity(): Boolean {
        val lane0 = lanes[0]
        lane0.ensureIdentity(context, "wg")
        if (!lane0.identityPresent(context)) return false
        val master = File(lane0.dataDir(context), "tunnel.toml")
        if (!master.isFile || master.length() == 0L) return false
        for (i in 1 until lanes.size) {
            // Never overwrite a lane that already holds a valid identity
            // of its own, and never touch a live dir (lane dirs are
            // probe-only by construction — see PROBE_DIRS).
            if (!lanes[i].identityPresent(context)) {
                runCatching { master.copyTo(File(lanes[i].dataDir(context), "tunnel.toml"), overwrite = true) }
            }
        }
        return true
    }

    // ── one gateway ─────────────────────────────────────────────────────────────────────────────

    private fun measure(
        gw: WarpCountryExits.Gateway,
        lane: AetherSlot,
        noize: String,
        keepalive: Int,
    ): WarpCountryExits.Probe {
        val endpoint = WarpCountryExits.endpoint(gw, WarpCountryExits.Proto.WG)
            ?: return WarpCountryExits.Probe(ok = false)
        val started = lane.start(
            context,
            AetherRunOptions(
                protocol = "wg",
                scan = "turbo",
                ip = "v6",
                noize = noize,
                keepalive = keepalive,
                peer = endpoint,
            ),
        )
        if (!started) return WarpCountryExits.Probe(ok = false)
        try {
            val upSince = SystemClock.elapsedRealtime()
            while (!lane.isConnected() && lane.stage != AetherStage.FAILED &&
                SystemClock.elapsedRealtime() - upSince < UP_BUDGET_MS
            ) {
                if (job?.isActive != true) return WarpCountryExits.Probe(ok = false)
                Thread.sleep(200)
            }
            if (!lane.isConnected()) return WarpCountryExits.Probe(ok = false)
            val verdict = traceAndRtt(lane.socksPort) ?: return WarpCountryExits.Probe(ok = false)
            if (!verdict.ok) return WarpCountryExits.Probe(ok = false)
            return WarpCountryExits.Probe(
                ok = true, rttMs = verdict.rttMs, mbps = speedThroughSocks(lane.socksPort),
                exitLoc = verdict.exitLoc, colo = verdict.colo,
            )
        } finally {
            runCatching { lane.stop() }
        }
    }

    // ── trace + 2nd-request RTT through one lane's SOCKS ────────────────────────────────────────

    /**
     * One TLS connection through the lane's SOCKS to
     * `www.cloudflare.com/cdn-cgi/trace`, read twice: the first body is
     * the verdict (`warp=on`, `loc`, `colo`); the second request rides the
     * connection the first one opened, so its time is the round trip, not
     * a TLS handshake (donor `Nat64Probe.measure`, same shape).
     */
    private fun traceAndRtt(port: Int): TraceVerdict? {
        val host = "www.cloudflare.com"
        val raw = socksConnect(port, host, 443) ?: return null
        val tls = try {
            (SSLSocketFactory.getDefault() as SSLSocketFactory)
                .createSocket(raw, host, 443, true) as SSLSocket
        } catch (_: Exception) {
            runCatching { raw.close() }
            return null
        }
        try {
            tls.soTimeout = TRACE_IO_TIMEOUT_MS
            val out = tls.outputStream
            val input = tls.inputStream
            fun get(path: String) {
                out.write(
                    (
                        "GET $path HTTP/1.1\r\n" +
                            "Host: $host\r\n" +
                            "User-Agent: Mozilla/5.0\r\n" +
                            "Connection: keep-alive\r\n\r\n"
                        ).toByteArray(Charsets.US_ASCII),
                )
                out.flush()
            }
            get("/cdn-cgi/trace")
            val first = readHttpResponse(input) ?: return null
            if (first.status != 200) return TraceVerdict(ok = false, exitLoc = null, colo = null)
            val verdict = verdictOfTrace(first.body.toString(Charsets.UTF_8))
            if (!verdict.ok) return verdict
            // The second request rides the connection the first one opened.
            val t0 = SystemClock.elapsedRealtime()
            val rtt = try {
                get("/cdn-cgi/trace")
                val second = readHttpResponse(input) ?: return verdict
                if (second.status != 200) null else SystemClock.elapsedRealtime() - t0
            } catch (_: Exception) {
                null
            }
            return verdict.copy(rttMs = rtt)
        } catch (_: Exception) {
            return null
        } finally {
            runCatching { tls.close() }
        }
    }

    /** SOCKS5 no-auth greeting + domain-form CONNECT, as in `EmberWarpCore`. */
    private fun socksConnect(port: Int, host: String, targetPort: Int): Socket? {
        return try {
            val socket = Socket()
            socket.connect(InetSocketAddress("127.0.0.1", port), SOCKS_CONNECT_TIMEOUT_MS)
            socket.soTimeout = TRACE_IO_TIMEOUT_MS
            val out = socket.getOutputStream()
            val input = socket.getInputStream()
            out.write(byteArrayOf(5, 1, 0))
            out.flush()
            val greeting = readExactly(input, 2) ?: run { socket.close(); return null }
            if (greeting[0].toInt() != 5 || greeting[1].toInt() != 0) {
                socket.close()
                return null
            }
            val hostBytes = host.toByteArray(Charsets.US_ASCII)
            val connect = ByteArray(5 + hostBytes.size + 2)
            connect[0] = 5
            connect[1] = 1
            connect[2] = 0
            connect[3] = 3
            connect[4] = hostBytes.size.toByte()
            hostBytes.copyInto(connect, 5)
            connect[5 + hostBytes.size] = ((targetPort shr 8) and 0xFF).toByte()
            connect[6 + hostBytes.size] = (targetPort and 0xFF).toByte()
            out.write(connect)
            out.flush()
            val head = readExactly(input, 4) ?: run { socket.close(); return null }
            if (head[0].toInt() != 5 || head[1].toInt() != 0) {
                socket.close()
                return null
            }
            val skip = when (head[3].toInt()) {
                1 -> 4 + 2
                3 -> {
                    val len = input.read()
                    if (len < 0) {
                        socket.close()
                        return null
                    }
                    len + 2
                }
                4 -> 16 + 2
                else -> {
                    socket.close()
                    return null
                }
            }
            if (readExactly(input, skip) == null) {
                socket.close()
                return null
            }
            socket
        } catch (_: Exception) {
            null
        }
    }

    private data class HttpResponse(val status: Int, val body: ByteArray)

    /**
     * One HTTP/1.1 response off a keep-alive connection: status line +
     * headers, then exactly the body `Content-Length` names (or a chunked
     * body). A response naming neither fails the read — on a keep-alive
     * connection there is no other way to know where the body ends, and
     * guessing would corrupt the second request.
     */
    private fun readHttpResponse(input: InputStream): HttpResponse? {
        val headBytes = java.io.ByteArrayOutputStream()
        var matched = 0 // progress through the CRLFCRLF end mark
        while (headBytes.size() < RAW_HEADER_CAP) {
            val b = input.read()
            if (b < 0) return null
            headBytes.write(b)
            matched = when {
                (matched == 0 || matched == 2) && b == 0x0D -> matched + 1
                (matched == 1 || matched == 3) && b == 0x0A -> matched + 1
                b == 0x0D -> 1
                else -> 0
            }
            if (matched == 4) break
        }
        val lines = headBytes.toByteArray().toString(Charsets.ISO_8859_1).split("\r\n")
        val status = lines.firstOrNull()?.split(' ')?.getOrNull(1)?.toIntOrNull() ?: return null
        var contentLength = -1L
        var chunked = false
        for (line in lines.drop(1)) {
            val i = line.indexOf(':')
            if (i <= 0) continue
            val name = line.substring(0, i).trim().lowercase()
            val value = line.substring(i + 1).trim()
            if (name == "content-length") contentLength = value.toLongOrNull() ?: -1
            if (name == "transfer-encoding" && value.contains("chunked")) chunked = true
        }
        val body = when {
            contentLength >= 0 -> {
                if (contentLength > MAX_TRACE_BODY) return null
                readExactly(input, contentLength.toInt()) ?: return null
            }
            chunked -> readChunked(input) ?: return null
            else -> return null
        }
        return HttpResponse(status, body)
    }

    private fun readChunked(input: InputStream): ByteArray? {
        val out = java.io.ByteArrayOutputStream()
        while (true) {
            val sizeLine = readLine(input, MAX_CHUNK_LINE) ?: return null
            val size = sizeLine.trim().substringBefore(';').toLongOrNull(16) ?: return null
            if (size == 0L) {
                // Trailer + final CRLF: read one more line and stop.
                readLine(input, MAX_CHUNK_LINE) ?: return null
                break
            }
            if (out.size() + size > MAX_TRACE_BODY) return null
            val chunk = readExactly(input, size.toInt()) ?: return null
            out.write(chunk)
            if (readExactly(input, 2) == null) return null // chunk CRLF
        }
        return out.toByteArray()
    }

    /** One CRLF-terminated line, byte-wise, capped. Null on EOF / overrun. */
    private fun readLine(input: InputStream, cap: Int): String? {
        val sb = StringBuilder()
        while (sb.length < cap) {
            val b = input.read()
            if (b < 0) return null
            if (b == '\n'.code) break
            if (b != '\r'.code) sb.append(b.toChar())
        }
        return sb.toString()
    }

    private fun readExactly(input: InputStream, n: Int): ByteArray? {
        val buf = ByteArray(n)
        var got = 0
        while (got < n) {
            val r = input.read(buf, got, n - got)
            if (r < 0) return null
            got += r
        }
        return buf
    }

    // ── speed ───────────────────────────────────────────────────────────────────────────────────

    /** Megabits per second over at most five seconds of a 2 MB download. */
    private fun speedThroughSocks(port: Int): Double? = runCatching {
        val conn = URL("https://speed.cloudflare.com/__down?bytes=2000000")
            .openConnection(Proxy(Proxy.Type.SOCKS, InetSocketAddress("127.0.0.1", port)))
            as java.net.HttpURLConnection
        conn.connectTimeout = SPEED_CONNECT_TIMEOUT_MS
        conn.readTimeout = SPEED_READ_TIMEOUT_MS
        conn.connect()
        if (conn.responseCode != 200) return@runCatching null
        val start = SystemClock.elapsedRealtime()
        var got = 0L
        conn.inputStream.use { src ->
            val buf = ByteArray(16 * 1024)
            while (SystemClock.elapsedRealtime() - start < SPEED_BUDGET_MS) {
                val n = src.read(buf)
                if (n < 0) break
                got += n
            }
        }
        speedMbps(got, SystemClock.elapsedRealtime() - start)
    }.getOrNull()

    companion object {
        private const val TAG = "WarpCountryProbe"

        const val BASE_PORT = 20900
        const val PARALLEL = 4
        const val UP_BUDGET_MS = 22_000L

        /** Probe-lane data dirs (under `noBackupFilesDir`) — never a live dir. */
        val PROBE_DIRS = listOf("warp/probe0", "warp/probe1", "warp/probe2", "warp/probe3")

        /** Probe-lane SOCKS ports — collide with no live port. */
        val PROBE_PORTS = listOf(20900, 20901, 20902, 20903)

        /** Live slot data dirs the probe lanes must never touch (C-5 seam). */
        val LIVE_DIRS = listOf("cfwarp", "aether-ralysnd", "emberwarp")

        /** Live SOCKS ports the probe lanes must never touch (C-5 seam). */
        val LIVE_PORTS = listOf(20870, 20810, 20850, 20851, 20853, 20854)

        private const val SOCKS_CONNECT_TIMEOUT_MS = 8_000
        private const val TRACE_IO_TIMEOUT_MS = 15_000
        private const val SPEED_CONNECT_TIMEOUT_MS = 8_000
        private const val SPEED_READ_TIMEOUT_MS = 8_000
        private const val SPEED_BUDGET_MS = 5_000L
        private const val RAW_HEADER_CAP = 16 * 1024
        private const val MAX_TRACE_BODY = 64 * 1024
        private const val MAX_CHUNK_LINE = 256
        private const val SPEED_MIN_BYTES = 32 * 1024L

        /**
         * The probe's verdict on a `cdn-cgi/trace` body (donor
         * `Nat64Probe.measure`'s gate, pure so C-3 pins it): `warp=on` plus
         * the real exit `loc` / `colo`; anything else — `warp=off`,
         * empty, unparsable — is not a carried tunnel.
         */
        fun verdictOfTrace(body: String?): TraceVerdict {
            if (body.isNullOrBlank()) return TraceVerdict(ok = false, exitLoc = null, colo = null)
            fun field(k: String) = Regex("(?m)^$k=(.*)$").find(body)?.groupValues?.get(1)?.trim()
            val warpOn = field("warp")?.startsWith("on") == true
            if (!warpOn) return TraceVerdict(ok = false, exitLoc = field("loc"), colo = field("colo"))
            return TraceVerdict(ok = true, exitLoc = field("loc"), colo = field("colo"))
        }

        /**
         * Megabits per second for [bytes] moved in [elapsedMs] (donor
         * `Nat64Probe.speed`'s arithmetic): null under the 32 KiB floor —
         * a gateway that answers the trace but moves almost nothing has
         * not carried the tunnel.
         */
        fun speedMbps(bytes: Long, elapsedMs: Long): Double? {
            if (bytes < SPEED_MIN_BYTES) return null
            val secs = elapsedMs.coerceAtLeast(1) / 1000.0
            return bytes * 8 / secs / 1_000_000
        }
    }
}
