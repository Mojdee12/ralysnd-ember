package com.ralysnd.ember

import android.content.Context
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.SSLSocket

/**
 * Build 2175 (component 2/6): a self-diagnosing route to
 * `*.workers.dev` (and the other Cloudflare names).
 *
 * A port of the donor's `WorkerRoute` (scanner/engines/cloud/
 * WorkerRoute.kt) with the OkHttp half replaced by `java.net` —
 * Ember Kotlin has no OkHttp. The donor wraps an OkHttp `Dns`
 * (healthy-first lookup) plus `CfFront.socketFactory`; here the
 * same two pieces are applied directly:
 *  - [ordered]: every address a name resolves to, plus every
 *    address already proven on this network, is checked with a
 *    real request (TCP, then TLS with the name as SNI, then
 *    `HEAD /` — any status line counts, silence does not); the
 *    healthy address goes first. The verdict is kept per IP for
 *    [TTL_MS] (IP health here is a property of the network, not
 *    of one Worker).
 *  - [request]: an HTTPS exchange to a Cloudflare host through
 *    the healthy-first address — the raw socket comes from
 *    [CfFront.socketFactory] (split ClientHello), TLS is layered
 *    over it with the real name as SNI, and the certificate and
 *    host name are checked in full. HTTP/1.1 only, by
 *    construction: the donor measured HTTP/2 requests to a
 *    healthy IP stalling until the read timeout, while the same
 *    request over HTTP/1.1 answered in 0.6-0.7 s.
 *
 * Measured on the donor's phone (2026-09-28): on some networks a
 * Cloudflare IP completes the TLS handshake for a Worker's name
 * and then never answers the HTTP request — 104.21.4.61 went
 * silent for 8 s while 172.67.154.11, handed out by the same DNS
 * for the same Worker, answered in 1.3 s. DNS picks between them
 * at random and a client that never moves on times out at random.
 *
 * Adaptations, all recorded:
 *  - OkHttp `Dns` → [ordered] returns `List<InetAddress>`
 *    directly; there is no client object to wrap.
 *  - `cfSocketFactory()` → [CfFront.socketFactory] used
 *    directly in [request].
 *  - Report strings are English only (Ember's UI language; the
 *    donor renders fa/en via `tr()`).
 *
 * Donor: Ralysnd (MLM), GPL-3.0 — credited in Settings → Info →
 * Open Source Licenses.
 */
object WorkerRoute {

    private const val TAG = "WorkerRoute"
    private const val TTL_MS = 10 * 60_000L
    private const val PROBE_MS = 3_500

    /** One HTTPS exchange's answer. */
    data class HttpAnswer(val status: Int, val body: String, val route: String)

    private data class Verdict(val ok: Boolean, val at: Long, val stage: String, val ms: Long)

    private val verdicts = ConcurrentHashMap<String, Verdict>()
    private val reports = ConcurrentHashMap<String, Pair<Long, String>>()
    private val pool = Executors.newCachedThreadPool { r -> Thread(r, "worker-route").apply { isDaemon = true } }

    @Volatile private var app: Context? = null

    /** So the route knows the network (and persists verdicts) without a Context per call. */
    fun init(context: Context) { app = context.applicationContext }

    /**
     * Names served by any Cloudflare edge, so any edge that answers on this network can carry them.
     * The account API and dashboard joined the Workers here after the Doctor reports (2026-10-03):
     * their DNS answer was dead or bogus on some lines while other edges carried them fine.
     */
    fun isCloudflareName(host: String): Boolean = host.lowercase().let {
        it.endsWith(".workers.dev") || it.endsWith(".pages.dev") ||
            it == "api.cloudflare.com" || it == "dash.cloudflare.com"
    }

    /** Forget every verdict, for a network change. */
    fun reset() { verdicts.clear() }

    /** What was found for [host] in the last few minutes, in words, or null. */
    fun report(host: String): String? = reports[host.lowercase()]?.takeIf { System.currentTimeMillis() - it.first < TTL_MS }?.second

    /** The most recent report for any Worker, for a caller that does not know which name failed. */
    fun latestReport(): String? = reports.values.filter { System.currentTimeMillis() - it.first < TTL_MS }.maxByOrNull { it.first }?.second

    /**
     * The healthy-first addresses for [host]: the resolver's answers
     * (bogus ones dropped), plus the edges proven on this network,
     * plus fresh IPv6 edge addresses when the line has IPv6 — each
     * checked with a real request, healthy first, IPv6 first among
     * the healthy. A name that did not resolve at all falls back to
     * edges found by [CfEdge.find]. Never empty when any address was
     * offered; empty only when nothing resolved and nothing was found.
     * Blocking (probes run in parallel, ~3.5 s); call it off the main
     * thread.
     */
    fun ordered(host: String): List<InetAddress> {
        // A private or reserved answer is the resolver lying (seen on Rightel and MTN Wi-Fi): dropped.
        val resolved = runCatching { InetAddress.getAllByName(host).toList() }.getOrElse { emptyList() }
            .filterNot { CfBogon.isBogon(it.hostAddress?.substringBefore('%').orEmpty()) }
        val now = System.currentTimeMillis()
        // Plus the edges proven on this network for anything Cloudflare: DNS hands out a dead
        // address about half the time, and then these are what carries the request.
        val proven = verdicts.filter { it.value.ok && now - it.value.at < TTL_MS }.keys + CfEdge.good(app, 3)
        // Cloudflare IPv6 too, whether or not the resolver returned it: any v6 edge address serves
        // any Worker name (2026-09-28: IPv4 carried no tunnel data at all while v6 did), so two
        // fresh edge addresses always join the check.
        val v6 = if (CfFamily.hasIpv6RouteCached()) CfFamily.sampleV6(2) else emptyList()
        val candidates = (resolved.mapNotNull { it.hostAddress?.substringBefore('%') } + proven + v6).distinct()
        if (candidates.isEmpty()) {
            // The name did not resolve at all (or only to a bogus address): any working edge serves it.
            val found = CfEdge.find(app, host, 3)
            note(
                host,
                if (found.isEmpty()) "$host did not resolve (DNS)."
                else "$host did not resolve; went through the working Cloudflare edge ${found.first()}.",
            )
            if (found.isEmpty()) return resolved
            return found.mapNotNull { runCatching { InetAddress.getByName(it) }.getOrNull() }
        }

        // Fresh verdicts are reused; the rest are probed together, not one after another.
        val unknown = candidates.filter { ip -> verdicts[ip]?.let { now - it.at >= TTL_MS } ?: true }
        if (unknown.isNotEmpty()) {
            val jobs = unknown.map { ip -> ip to pool.submit<Verdict> { probe(ip, host) } }
            for ((ip, f) in jobs) verdicts[ip] = runCatching { f.get(PROBE_MS + 1_500L, TimeUnit.MILLISECONDS) }
                .getOrElse { Verdict(false, System.currentTimeMillis(), "timeout", PROBE_MS.toLong()) }
        }

        // IPv6 first when it answered: on a filtered IPv4 the small requests pass and the larger
        // ones stall (MLM's config list hung 40 s while its user list answered in 1.5 s).
        var good = candidates.filter { verdicts[it]?.ok == true }
            .sortedWith(compareBy<String>({ if (it.contains(':')) 0 else 1 }, { verdicts[it]!!.ms }))
        // Nothing the resolver or the past offered answers: find edges that do, on this network.
        if (good.isEmpty()) {
            val found = CfEdge.find(app, host, 3)
            found.forEach { verdicts[it] = Verdict(true, System.currentTimeMillis(), "edge", 0) }
            if (found.isNotEmpty()) {
                note(
                    host,
                    "The DNS addresses for $host did not answer; went through the working Cloudflare edge ${found.first()}.",
                )
                good = found
            }
        }
        val bad = candidates.filter { verdicts[it]?.ok != true }
        val first = resolved.firstOrNull()?.hostAddress
        when {
            good.isEmpty() -> note(host, describe(host, candidates))
            first != null && good.first() != first -> {
                val v = verdicts[first]
                note(host, "$first for $host ${v?.stage ?: "failed"}; switched to ${good.first()}.")
            }
        }
        // Only the healthy ones when there are any. Returning the silent ones too, even last, let
        // a client coalesce onto an open HTTP/2 connection to a silent IP: every *.workers.dev name
        // of an account shares one certificate, and coalescing only asks that the IP be in this list.
        return (good.ifEmpty { bad }).mapNotNull { runCatching { InetAddress.getByName(it) }.getOrNull() }
    }

    /**
     * One HTTPS exchange with [url] (https only) through the
     * healthy-first route: the raw socket comes from
     * [CfFront.socketFactory], TLS is layered over it with the
     * URL's host as SNI, and the certificate and host name are
     * checked in full. Non-Cloudflare hosts resolve normally
     * (no healthy-first ordering) but still travel the split
     * ClientHello. Tries each healthy address in order within
     * [timeoutMs]; throws the last failure when none answers.
     * Blocking; call it off the main thread.
     */
    fun request(
        method: String,
        url: String,
        headers: Map<String, String>,
        body: ByteArray?,
        timeoutMs: Int = 30_000,
    ): HttpAnswer {
        val u = URL(url)
        require(u.protocol == "https") { "WorkerRoute.request is https-only" }
        val host = u.host
        val port = if (u.port != -1) u.port else 443
        val path = u.path.ifEmpty { "/" } + if (u.query != null) "?${u.query}" else ""
        val deadline = System.currentTimeMillis() + timeoutMs.coerceAtLeast(1)
        val addresses = if (isCloudflareName(host)) {
            ordered(host)
        } else {
            runCatching { InetAddress.getAllByName(host).toList() }.getOrElse { emptyList() }
        }
        var last: Exception? = null
        for (addr in addresses) {
            if (System.currentTimeMillis() >= deadline) break
            try {
                return once(addr, host, port, method, path, headers, body, deadline)
            } catch (e: Exception) {
                last = e
                Log.w(TAG, "$method $host via ${addr.hostAddress} failed: ${e.javaClass.simpleName}")
            }
        }
        throw last ?: IOException("no healthy route to $host")
    }

    private fun once(
        ip: InetAddress,
        host: String,
        port: Int,
        method: String,
        path: String,
        headers: Map<String, String>,
        body: ByteArray?,
        deadline: Long,
    ): HttpAnswer {
        val remaining = (deadline - System.currentTimeMillis()).coerceIn(1, Int.MAX_VALUE.toLong()).toInt()
        val raw = CfFront.socketFactory.createSocket()
        try {
            raw.connect(InetSocketAddress(ip, port), minOf(PROBE_MS, remaining))
            raw.soTimeout = minOf(PROBE_MS, remaining)
            val ctx = SSLContext.getInstance("TLS").apply { init(null, null, null) }
            val ssl = ctx.socketFactory.createSocket(raw, host, port, true) as SSLSocket
            try {
                ssl.sslParameters = ssl.sslParameters.apply {
                    serverNames = listOf(SNIHostName(host))
                    runCatching { endpointIdentificationAlgorithm = "HTTPS" }
                }
                ssl.soTimeout = minOf(PROBE_MS, remaining)
                ssl.startHandshake()
                if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ssl.session)) {
                    throw SSLException("certificate is not for $host")
                }
                val req = buildRequestBytes(method, path, host, headers, body)
                ssl.outputStream.write(req)
                ssl.outputStream.flush()
                val rawResp = readResponse(ssl.inputStream, deadline)
                return parse(rawResp, "$host via ${ip.hostAddress}")
            } finally {
                runCatching { ssl.close() }
            }
        } finally {
            runCatching { raw.close() }
        }
    }

    /** The request bytes for one HTTP/1.1 exchange (pure, so the JVM test pins it). */
    internal fun buildRequestBytes(
        method: String,
        path: String,
        host: String,
        headers: Map<String, String>,
        body: ByteArray?,
    ): ByteArray {
        val request = buildString {
            append(method).append(' ').append(path).append(" HTTP/1.1\r\n")
            append("Host: ").append(host).append("\r\n")
            headers.forEach { (k, v) -> append(k).append(": ").append(v).append("\r\n") }
            append("Content-Length: ").append(body?.size ?: 0).append("\r\n")
            append("Connection: close\r\n\r\n")
        }.toByteArray(Charsets.ISO_8859_1) + (body ?: ByteArray(0))
        return request
    }

    /** Everything the server sends until it closes or the HTTP answer is complete. */
    private fun readResponse(input: java.io.InputStream, deadline: Long): ByteArray {
        val all = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (true) {
            if (System.currentTimeMillis() >= deadline) throw IOException("read timed out")
            val n = input.read(buf)
            if (n < 0) return all.toByteArray()
            if (n > 0) {
                all.write(buf, 0, n)
                if (all.size() > 512 * 1024) throw SSLException("answer too large")
                if (complete(all.toByteArray())) return all.toByteArray()
            }
        }
    }

    private fun note(host: String, text: String) {
        Log.i(TAG, text)
        reports[host.lowercase()] = System.currentTimeMillis() to text
    }

    private fun stageWord(stage: String?) = when (stage) {
        "tcp" -> "did not connect"
        "tls" -> "did not complete the TLS handshake"
        "http" -> "completed the handshake but gave no HTTP answer"
        else -> "did not answer"
    }

    private fun describe(host: String, ips: List<String>): String {
        val parts = ips.joinToString(", ") { ip -> "$ip: " + stageWord(verdicts[ip]?.stage) }
        return "No healthy IP for $host ($parts)."
    }

    /** TCP, then TLS with [host] as SNI, then `HEAD /`: the first stage that fails names the fault. */
    private fun probe(ip: String, host: String): Verdict {
        val t0 = System.currentTimeMillis()
        fun v(ok: Boolean, stage: String) = Verdict(ok, System.currentTimeMillis(), stage, System.currentTimeMillis() - t0)
        val raw = java.net.Socket()
        try {
            try { raw.connect(InetSocketAddress(ip, 443), PROBE_MS) } catch (e: Exception) { return v(false, "tcp") }
            raw.soTimeout = PROBE_MS
            val ssl = try {
                val ctx = SSLContext.getInstance("TLS")
                ctx.init(null, null, null)
                (ctx.socketFactory.createSocket(raw, host, 443, true) as SSLSocket).also { s ->
                    runCatching { s.sslParameters = s.sslParameters.apply { serverNames = listOf(SNIHostName(host)) } }
                    s.startHandshake()
                }
            } catch (e: Exception) { return v(false, "tls") }
            return try {
                ssl.outputStream.apply { write("HEAD / HTTP/1.1\r\nHost: $host\r\nUser-Agent: mlmvpn\r\nConnection: close\r\n\r\n".toByteArray()); flush() }
                val line = ssl.inputStream.bufferedReader().readLine().orEmpty()
                v(line.startsWith("HTTP/"), "http")
            } catch (e: Exception) { v(false, "http") } finally { runCatching { ssl.close() } }
        } finally {
            runCatching { raw.close() }
        }
    }

    // ---- HTTP response reading (same shape as WarpApiFront's) --------------------------------------

    private fun headerEnd(raw: ByteArray): Int {
        for (i in 0..raw.size - 4) {
            if (raw[i] == '\r'.code.toByte() && raw[i + 1] == '\n'.code.toByte() &&
                raw[i + 2] == '\r'.code.toByte() && raw[i + 3] == '\n'.code.toByte()) return i + 4
        }
        return -1
    }

    private fun headersOf(raw: ByteArray, end: Int): Map<String, String> =
        String(raw, 0, end, Charsets.ISO_8859_1).split("\r\n").drop(1)
            .mapNotNull { l -> l.indexOf(':').takeIf { it > 0 }?.let { l.substring(0, it).trim().lowercase() to l.substring(it + 1).trim() } }
            .toMap()

    private fun complete(raw: ByteArray): Boolean {
        val end = headerEnd(raw).takeIf { it > 0 } ?: return false
        val h = headersOf(raw, end)
        h["content-length"]?.toIntOrNull()?.let { return raw.size - end >= it }
        if (h["transfer-encoding"]?.contains("chunked", ignoreCase = true) == true) {
            return String(raw, end, raw.size - end, Charsets.ISO_8859_1).endsWith("0\r\n\r\n")
        }
        return false
    }

    private fun parse(raw: ByteArray, route: String): HttpAnswer {
        val end = headerEnd(raw).takeIf { it > 0 } ?: throw SSLException("no HTTP answer (${raw.size} bytes)")
        val status = String(raw, 0, end, Charsets.ISO_8859_1).substringBefore("\r\n").split(' ')
            .getOrNull(1)?.toIntOrNull() ?: throw SSLException("bad status line")
        val h = headersOf(raw, end)
        var body = raw.copyOfRange(end, raw.size)
        if (h["transfer-encoding"]?.contains("chunked", ignoreCase = true) == true) body = dechunk(body)
        h["content-length"]?.toIntOrNull()?.let { if (body.size > it) body = body.copyOf(it) }
        return HttpAnswer(status, String(body, Charsets.UTF_8), route)
    }

    private fun dechunk(b: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        var at = 0
        while (at < b.size) {
            var lineEnd = at
            while (lineEnd + 1 < b.size && !(b[lineEnd] == '\r'.code.toByte() && b[lineEnd + 1] == '\n'.code.toByte())) lineEnd++
            val size = String(b, at, lineEnd - at, Charsets.ISO_8859_1).substringBefore(';').trim().toIntOrNull(16) ?: break
            if (size == 0) break
            val start = lineEnd + 2
            if (start + size > b.size) break
            out.write(b, start, size)
            at = start + size + 2
        }
        return out.toByteArray()
    }
}
