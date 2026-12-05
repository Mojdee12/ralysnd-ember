package com.ralysnd.ember

import android.content.Context
import android.os.SystemClock
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URL
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * Build 2172: the WARP / MASQUE faces' engine driver — the
 * Freeport warp core (libwarp.so, JNI job API via
 * [WarpNativeCore]) behind the SAME platform-channel surface
 * the retired subprocess driver (AetherCore.kt, deleted in
 * this build) exposed:
 *
 *   MainActivity: aetherStart / aetherConnectMasque /
 *   aetherStop / aetherState / aetherEnsureIdentity /
 *   aetherResetIdentity / aetherTrace / aetherDataProbe
 *   (method names, arguments and the state map's keys are
 *   unchanged, so the Dart controller and pages did not move)
 *   XrayVpnService: slot.isConnected() / slot.dataProbe() /
 *   slot.stop() for the SOCKS-mode session supervision.
 *
 * Two slots, as before: cfwarp (standalone WARP, SOCKS 20870)
 * and masque (MASQUE / WG / WARP-in-WARP, SOCKS 20810). The
 * TUN seam is unchanged: the core exposes a local SOCKS and
 * Dart raises the device TUN against it (socksTunSetOn ->
 * XrayVpnService.startSocksTunnel -> tunlink).
 *
 * Behaviours carried from Freeport (plan §1.4, all mandatory):
 *  1. Up only on a granted SOCKS CONNECT through the tunnel
 *     (WarpNativeCore.awaitProxyReady) — plus the judge below
 *     and Ember's outer trace + data-proof gates on the Dart
 *     side, which stay.
 *  2. A no-data tunnel is dropped by the judge and the next
 *     ranked endpoint (the scan's also[]) or the next ladder
 *     rung is tried — never held as Connected. A user-pinned
 *     dead edge is dropped too (Ember's honesty law outranks
 *     the pin; the pin orders preference, it does not certify
 *     life).
 *  3. Fresh scan every connect: *-lastconn.toml is deleted
 *     before EVERY attempt and WARP_QUICK_RECONNECT=0 is set
 *     (WarpPayloads.environment). Remembered winners on the
 *     Dart side only ORDER a connect's options; they never
 *     skip the scan or its proofs.
 *  4. Real-handshake-only: the core's probers verify the
 *     handshake plus data round trips before an endpoint is
 *     ever returned by a scan.
 *
 * Stop = job cancel/free + a wait for the SOCKS port to close.
 * While running, the tunnel job is polled once a second; a job
 * that ends on its own drops the slot to failed/stopped, never
 * a hollow Connected.
 *
 * x86/x86_64 ship no libwarp.so: [WarpNativeCore.loaded] is
 * false there and every start path fails with the linker's
 * "core is missing" message — the same honest failure the
 * subprocess driver produced for a missing binary.
 */

/** The run options, exactly as MainActivity's aether* handlers
 *  read them off the channel (the retired AetherRunOptions
 *  shape; the Dart AetherOptions.toMap is the other side). */
data class WarpRunOptions(
    val protocol: String = "masque", // masque | wg | gool | mim
    val scan: String = "turbo", // turbo|balanced|thorough|stealth|ironclad
    val ip: String = "v4", // v4 | v6 | both
    val transport: String = "auto", // h3 | h2 | auto (MASQUE carrier)
    val ech: String = "",
    val fragment: Boolean = false,
    val noize: String = "",
    val keepalive: Int = 25,
    val peer: String? = null,
)

class WarpJniSlot(
    val id: String,
    val socksPort: Int,
    private val dirName: String,
) {
    @Volatile
    var running: Boolean = false
        private set

    @Volatile
    private var connectedFlag: Boolean = false

    @Volatile
    private var stage: String = "idle"

    @Volatile
    private var stageLabel: String = ""

    @Volatile
    private var server: String = ""

    @Volatile
    private var rtt: String = ""

    @Volatile
    private var profile: String = ""

    @Volatile
    private var lastError: String = ""

    @Volatile
    private var startedAtMs: Long = 0

    @Volatile
    private var dataPlaneStale: Boolean = false

    @Volatile
    private var scanCycleFailed: Boolean = false

    @Volatile
    private var identityRefused: Boolean = false

    @Volatile
    private var lastTraceError: String? = null

    @Volatile
    private var validatedAtMs: Long = 0

    @Volatile
    private var socksRefusals: Int = 0

    private val lock = Object()
    private var identity: WarpIdentity? = null
    private var tunnelJob: Long? = null
    private var monitorThread: Thread? = null

    private val logRing = ArrayDeque<String>()

    private fun log(line: String) {
        synchronized(logRing) {
            logRing.addLast(line)
            while (logRing.size > 200) logRing.removeFirst()
        }
    }

    fun logTail(maxLines: Int = 60): List<String> = synchronized(logRing) {
        logRing.takeLast(maxLines)
    }

    fun isConnected(): Boolean = running && connectedFlag

    /** The engine validated this run's tunnel end-to-end (the
     *  proxy-ready gate + the judge) and the validation is
     *  still fresh — the same 3-minute freshness the retired
     *  driver's data probe trusted. */
    fun engineValidationFresh(): Boolean =
        validatedAtMs > 0 &&
            SystemClock.elapsedRealtime() - validatedAtMs < ENGINE_VALIDATION_FRESH_MS

    // ── identity ─────────────────────────────────────────────

    fun dataDir(context: Context): File =
        File(context.noBackupFilesDir, "warp-jni/$dirName").apply { mkdirs() }

    private fun identityPath(context: Context): String =
        File(dataDir(context), "warp.toml").absolutePath

    fun identityPresent(context: Context): Boolean =
        identity != null || File(dataDir(context), "warp.toml").isFile

    /**
     * Deletes the core's own `*-lastconn.toml` before every
     * attempt (Freeport WarpEngine.clearGatewayCache).
     *
     * Reusing the last working gateway made the first
     * connection instant but pinned the session to whatever
     * edge happened to answer first, which on warp-in-warp
     * was regularly a slow one. Scanning every time costs a
     * few seconds and picks the route on merit instead.
     */
    internal fun clearGatewayCache(context: Context) {
        dataDir(context).listFiles()
            ?.filter { it.isFile && it.name.contains("lastconn") }
            ?.forEach { it.delete() }
    }

    fun resetIdentity(context: Context) {
        stop()
        synchronized(lock) {
            identity?.let { runCatching { WarpNativeCore.closeIdentity(it) } }
            identity = null
        }
        dataDir(context).listFiles()?.forEach { it.delete() }
        identityRefused = false
        log("identity reset")
    }

    /** The registration step: identity_open IS the core's
     *  provisioning (it creates the WARP identity on first
     *  open). Returns the outcome line for the channel. */
    fun ensureIdentity(context: Context, protocol: String): String {
        if (!WarpNativeCore.loaded) {
            return "the warp core is missing on this device " +
                "(${WarpNativeCore.loadError ?: "libwarp.so not loaded"})"
        }
        val settings = settingsFor(WarpRunOptions(protocol = protocol))
        return when (val opened = openIdentityLocked(context, settings)) {
            is WarpResult.Ok ->
                "identity ready (${opened.value.deviceId.ifEmpty { "warp" }})"
            is WarpResult.Err -> opened.message
        }
    }

    private fun openIdentityLocked(
        context: Context,
        settings: WarpRunSettings,
    ): WarpResult<WarpIdentity> {
        identity?.let { return WarpResult.Ok(it) }
        WarpNativeCore.prepareLogging()
        WarpCoreLog.sink = { line -> log(line) }
        WarpNativeCore.applyEnvironment(settings)
        clearGatewayCache(context)
        val opened = WarpNativeCore.openIdentity(
            identityPath(context),
            settings.transport,
        )
        if (opened is WarpResult.Ok) {
            synchronized(lock) { identity = opened.value }
            log("identity open: ${opened.value.assignedEndpoint}")
        } else if (opened is WarpResult.Err) {
            if (WarpJniCore.CONNECT_IP_REFUSED.containsMatchIn(opened.message)) {
                identityRefused = true
            }
            log("identity open failed: ${opened.message}")
        }
        return opened
    }

    // ── settings ─────────────────────────────────────────────

    internal fun settingsFor(options: WarpRunOptions): WarpRunSettings {
        // The cfwarp slot always runs the WireGuard protocol.
        val protocol = if (id == "cfwarp") "wg" else options.protocol
        val transport = WarpPayloads.transportOf(protocol)
        val isTcp = WarpPayloads.isTcpCarrier(protocol, options.transport)
        return WarpRunSettings(
            protocol = protocol,
            transport = transport,
            scanMode = WarpPayloads.scanWire(options.scan, protocol),
            ipVersion = WarpPayloads.ipWire(options.ip),
            noize = WarpPayloads.noizeWire(protocol, transport, options.noize),
            // '' = the core's own default (ECH on); an explicit
            // off/0/false turns it off.
            fetchEch = options.ech != "off" && options.ech != "0" &&
                options.ech != "false",
            isTcp = isTcp,
            fragmentEnabled = options.fragment,
            socksPort = socksPort,
            keepaliveSeconds = options.keepalive.coerceIn(5, 120),
            pinnedPeer = options.peer?.trim().orEmpty(),
        )
    }

    // ── start / connect ──────────────────────────────────────

    /**
     * One engine start (the aetherStart contract): identity ->
     * fresh scan -> tunnel -> proxy-ready gate -> judge. On
     * success the slot is running AND connected (the stage the
     * Dart flow waits for); the Dart side still runs its own
     * trace + data proof before raising the TUN. Returns false
     * with [lastError] set on any failure.
     */
    fun start(context: Context, options: WarpRunOptions): Boolean {
        stop()
        if (!WarpNativeCore.loaded) {
            lastError = "the warp core is missing on this device " +
                "(${WarpNativeCore.loadError ?: "libwarp.so not loaded"})"
            stage = "failed"
            stageLabel = lastError
            log(lastError)
            return false
        }
        val settings = settingsFor(options)
        return try {
            bringUp(context, settings, judgeFirst = true) == null
        } catch (e: Exception) {
            lastError = e.message ?: e.javaClass.simpleName
            stage = "failed"
            false
        }
    }

    /**
     * The MASQUE carrier ladder (the aetherConnectMasque
     * contract): ONE call that walks the rungs until one
     * carries data, each rung proven by the proxy-ready gate,
     * the judge, the warp trace and the data proof before any
     * TUN exists. Returns the verdict map ({ok, carrier,
     * label, exitUnverified} or {ok: false, error}).
     *
     * The retired binary's ladder walked five userspace
     * carrier variants of one engine; the JNI core internalises
     * carrier fallback, so the rungs here are the core's own
     * transports in Freeport's deliberate order: MASQUE H3 ->
     * MASQUE H2 (the QUIC-dropped case goes to a different
     * carrier, not the other MASQUE first) -> WireGuard; gool
     * runs as its own single managed rung.
     */
    fun connectMasque(context: Context, options: WarpRunOptions): Map<String, Any> {
        stop()
        if (!WarpNativeCore.loaded) {
            val error = "the warp core is missing on this device " +
                "(${WarpNativeCore.loadError ?: "libwarp.so not loaded"})"
            lastError = error
            stage = "failed"
            return mapOf("ok" to false, "error" to error)
        }
        val base = settingsFor(options)
        val rungs: List<Pair<String, WarpRunSettings>> = when {
            base.protocol == "gool" -> listOf("gool" to base)
            base.protocol == "wg" -> listOf("wg" to base)
            else -> listOf(
                "h3" to base.copy(isTcp = false),
                "h2" to base.copy(isTcp = true),
                "wg" to base.copy(
                    protocol = "wg",
                    transport = "wg",
                    isTcp = false,
                    noize = WarpPayloads.noizeWire("wg", "wg", options.noize),
                ),
            )
        }
        var lastDetail = ""
        for ((carrier, settings) in rungs) {
            val failure = try {
                bringUp(context, settings, judgeFirst = true)
            } catch (e: Exception) {
                e.message ?: e.javaClass.simpleName
            }
            if (failure != null) {
                lastDetail = failure
                log("rung $carrier failed: $failure")
                teardownLocked()
                continue
            }
            // The rung carries (proxy-ready + judge). The warp
            // trace and the full data proof are this ladder's
            // Connected gate, as they were for the old one.
            val proof = warpProofOutcome()
            if (proof == WarpProof.OFF) {
                lastDetail = "the exit was not a WARP exit (warp=off)"
                teardownLocked()
                continue
            }
            val data = dataProbe()
            if (data["ok"] != true) {
                lastDetail = "the rung carried no data (${data["detail"]})"
                teardownLocked()
                continue
            }
            return mapOf(
                "ok" to true,
                "carrier" to carrier,
                "label" to carrierLabel(carrier),
                "exitUnverified" to (proof == WarpProof.SILENT),
            )
        }
        lastError = lastDetail.ifEmpty { "the engine did not connect" }
        stage = "failed"
        return mapOf("ok" to false, "error" to lastError)
    }

    private fun carrierLabel(carrier: String): String = when (carrier) {
        "h3" -> "MASQUE (HTTP/3)"
        "h2" -> "MASQUE (HTTP/2)"
        "wg" -> "WireGuard"
        "gool" -> "WARP in WARP"
        else -> carrier
    }

    /**
     * The shared bring-up: returns null on success (slot
     * running + connected), else the failure line. Gool goes
     * through warp_core_start; every other protocol through
     * the step API (identity -> scan -> tunnel), with the
     * judge rotating across the scan's ranked runners-up.
     */
    private fun bringUp(
        context: Context,
        settings: WarpRunSettings,
        judgeFirst: Boolean,
    ): String? {
        startedAtMs = System.currentTimeMillis()
        lastError = ""
        scanCycleFailed = false
        dataPlaneStale = false
        socksRefusals = 0
        profile = settings.noize
        stage = "identity"
        stageLabel = "identity"

        if (settings.protocol == "gool") {
            WarpNativeCore.prepareLogging()
            WarpCoreLog.sink = { line -> log(line) }
            WarpNativeCore.applyEnvironment(settings)
            clearGatewayCache(context)
            stage = "scan"
            stageLabel = "scanning"
            val started = WarpNativeCore.startManaged(settings, dataDir(context).absolutePath)
            if (started is WarpResult.Err) {
                lastError = started.message
                stage = "failed"
                return started.message
            }
            val job = (started as WarpResult.Ok).value
            synchronized(lock) { tunnelJob = job }
            running = true
            stage = "tunnel"
            val readyError = WarpNativeCore.awaitProxyReady(
                job, socksPort, MANAGED_STARTUP_MS,
            )
            if (readyError != null) {
                lastError = readyError
                stage = "failed"
                return readyError
            }
            server = settings.pinnedPeer
            return finishBringUp(settings)
        }

        val opened = openIdentityLocked(context, settings)
        if (opened is WarpResult.Err) {
            lastError = opened.message
            stage = "failed"
            return opened.message
        }
        val identity = (opened as WarpResult.Ok).value
        // Patch 004's longer stale deadline for WG runs (the
        // retired driver's 120 s rule): an idle tunnel looks
        // identical to a dead one at the core's short default.
        if (settings.transport == "wg") {
            WarpNativeCore.setEnv("WARP_WG_STALE_SECS", "120")
        }
        WarpNativeCore.applyEnvironment(settings)

        stage = "scan"
        stageLabel = "scanning"
        val runnersUp = mutableListOf<WarpEndpoint>()
        val scanned = WarpNativeCore.scan(identity, settings) { others ->
            runnersUp.addAll(others)
        }
        if (scanned is WarpResult.Err) {
            scanCycleFailed = true
            lastError = scanned.message
            stage = "failed"
            return scanned.message
        }
        val winner = (scanned as WarpResult.Ok).value
        val candidates = (listOf(winner) + runnersUp).distinctBy { it.socket }
        val excluded = mutableSetOf<String>()
        var failure: String? = null
        for ((index, endpoint) in candidates.withIndex()) {
            server = endpoint.socket
            rtt = if (endpoint.rttMs > 0) "${endpoint.rttMs}" else ""
            stage = "selected"
            stageLabel = "selected ${endpoint.socket}"
            val started = WarpNativeCore.startTunnel(identity, endpoint, settings)
            if (started is WarpResult.Err) {
                failure = started.message
                excluded += endpoint.socket
                continue
            }
            val job = (started as WarpResult.Ok).value
            synchronized(lock) { tunnelJob = job }
            running = true
            stage = "tunnel"
            stageLabel = "tunnel"
            val readyError = WarpNativeCore.awaitProxyReady(
                job, socksPort, TUNNEL_STARTUP_MS,
            )
            if (readyError != null) {
                failure = readyError
                WarpNativeCore.stopTunnel(job)
                synchronized(lock) { if (tunnelJob == job) tunnelJob = null }
                running = false
                excluded += endpoint.socket
                continue
            }
            if (judgeFirst) {
                val verdict = judge()
                if (verdict != null) {
                    // The judge dropped this edge (plan §1.4.2):
                    // a tunnel that carries no data is never
                    // held as Connected — the next ranked edge
                    // is tried, pin or no pin.
                    failure = verdict
                    log("judge dropped ${endpoint.socket}: $verdict")
                    WarpNativeCore.stopTunnel(job)
                    synchronized(lock) { if (tunnelJob == job) tunnelJob = null }
                    running = false
                    excluded += endpoint.socket
                    continue
                }
            }
            if (index > 0) {
                log("settled on runner-up ${endpoint.socket}")
            }
            return finishBringUp(settings)
        }
        lastError = failure ?: "no endpoint carried a connection"
        stage = "failed"
        return lastError
    }

    private fun finishBringUp(settings: WarpRunSettings): String? {
        connectedFlag = true
        validatedAtMs = SystemClock.elapsedRealtime()
        stage = "connected"
        stageLabel = "connected"
        startMonitor()
        log("connected via ${settings.transport} on ${server.ifEmpty { "managed" }}")
        return null
    }

    /**
     * The pre-Connected judge (Freeport WarpEngine.judge,
     * ported in shape): a bounded through-tunnel download over
     * the slot's own SOCKS. Null = the tunnel carries; a line
     * = it opened but carried no (or too little) data, and the
     * caller drops it for the next edge/rung.
     */
    private fun judge(): String? {
        val started = SystemClock.elapsedRealtime()
        var bytes = 0L
        for (url in JUDGE_URLS) {
            try {
                val resp = probeRequest("GET", url, null, null, JUDGE_MAX_BODY)
                if (resp.status == 200) {
                    bytes = resp.body.size.toLong()
                    break
                }
            } catch (e: Exception) {
                lastProbeError = probeErrorText(e)
            }
        }
        val elapsedMs = (SystemClock.elapsedRealtime() - started).coerceAtLeast(1)
        if (bytes <= 0L) {
            return "opened but carried no data"
        }
        val kbps = bytes * 1000 / elapsedMs / 1024
        if (kbps < SLOW_KBPS) {
            return "carries only $kbps KB/s, moving to a faster edge"
        }
        return null
    }

    private enum class WarpProof { VERIFIED, OFF, SILENT }

    /** The trace gate for the ladder: warp=on is a pass, an
     *  answered warp=off is fatal, a trace that never lands is
     *  SILENT (the session may connect exit-unverified once
     *  the data proof has passed — the standing 2115 rule). */
    private fun warpProofOutcome(): WarpProof {
        val deadline = SystemClock.elapsedRealtime() + 30_000
        var sawOff = false
        while (SystemClock.elapsedRealtime() < deadline) {
            val t = trace()
            if (t != null) {
                if (t["warp"] == "on") return WarpProof.VERIFIED
                if (t["warp"] == "off") sawOff = true
            }
            Thread.sleep(2_000)
        }
        return if (sawOff) WarpProof.OFF else WarpProof.SILENT
    }

    /** While running: poll the tunnel job once a second; a job
     *  that ends on its own ends the session honestly. */
    private fun startMonitor() {
        val job = synchronized(lock) { tunnelJob } ?: return
        monitorThread = Thread({
            while (true) {
                Thread.sleep(1_000)
                val current = synchronized(lock) { tunnelJob }
                if (current == null || current != job || !running) break
                val state = runCatching { WarpNativeCore.pollJob(job) }.getOrNull()
                if (state is WarpJobState.Done) {
                    connectedFlag = false
                    running = false
                    stage = if (state.ok) "stopped" else "failed"
                    if (!state.ok && state.detail.isNotEmpty()) {
                        lastError = state.detail
                    }
                    log("tunnel job ended: ${state.detail}")
                    break
                }
            }
        }, "warp-jni-$id-poll").apply { isDaemon = true; start() }
    }

    // ── stop / state ─────────────────────────────────────────

    fun stop() {
        teardownLocked()
        stage = "stopped"
        stageLabel = ""
    }

    private fun teardownLocked() {
        val job = synchronized(lock) {
            val j = tunnelJob
            tunnelJob = null
            j
        }
        if (job != null) {
            runCatching { WarpNativeCore.stopTunnel(job) }
            // Wait for the SOCKS port to actually close, so the
            // next attempt never inherits a half-dead listener.
            runCatching {
                WarpNativeCore.awaitProxyClosed(socksPort, PORT_RELEASE_MS)
            }
        }
        monitorThread = null
        running = false
        connectedFlag = false
    }

    fun state(context: Context): Map<String, Any> {
        return mapOf(
            "engine" to id,
            "running" to running,
            "stage" to stage,
            "stageLabel" to stageLabel,
            "connected" to isConnected(),
            "dataPlaneStale" to dataPlaneStale,
            "scanCycleFailed" to scanCycleFailed,
            "server" to server,
            "rtt" to rtt,
            "profile" to profile,
            "socksPort" to socksPort,
            "sinceMs" to startedAtMs,
            "error" to lastError,
            "identity" to identityPresent(context),
            "engineValidated" to engineValidationFresh(),
            "identityRefused" to identityRefused,
            "probeTopReason" to "",
            "traceError" to (lastTraceError ?: ""),
            "log" to logTail(60).joinToString("\n"),
        )
    }

    /** No subprocess orphans exist under the JNI driver; the
     *  call site (EmberApplication) keeps its sweep shape. */
    fun reapOrphan(context: Context) = Unit

    // ── trace + data proof (ported from the retired driver) ──
    //
    // One Cloudflare trace and the four-transfer data proof
    // through this slot's SOCKS, over the raw SOCKS socket
    // transport below. The Dart connect flow's outer gates
    // (trace warp=on, dataProbe, the demotion ledger) read
    // exactly these results, unchanged.

    private var lastProbeError: String? = null

    private fun recordTraceError(text: String) {
        lastTraceError = text
        log("trace failed: $text")
    }

    /** One trace fetch through this slot's SOCKS. Null on
     *  failure — with the reason kept in [lastTraceError]. */
    fun trace(): Map<String, String>? {
        return try {
            val resp = rawRequest(
                method = "GET",
                tls = true,
                host = "www.cloudflare.com",
                port = 443,
                path = "/cdn-cgi/trace",
                body = null,
                contentType = null,
                ioTimeoutMs = TRACE_IO_TIMEOUT_MS,
                maxBody = TRACE_MAX_BODY_BYTES,
            )
            if (resp.status != 200) {
                recordTraceError(
                    "the trace endpoint answered HTTP ${resp.status}",
                )
                return null
            }
            val out = LinkedHashMap<String, String>()
            for (line in resp.body.toString(Charsets.UTF_8).lineSequence()) {
                val i = line.indexOf('=')
                if (i > 0) {
                    out[line.substring(0, i).trim()] =
                        line.substring(i + 1).trim()
                }
            }
            if (out.isEmpty()) {
                recordTraceError("the trace answer was empty")
                null
            } else {
                lastTraceError = null
                out
            }
        } catch (e: Exception) {
            recordTraceError(probeErrorText(e))
            null
        }
    }

    /**
     * The data-plane proof: plain HTTP 204, HTTPS 204 with the
     * TLS handshake completed, a download of exactly
     * [DATA_PROBE_DOWN_BYTES] (the length is the check, so a
     * block page cannot pass), and an upload the far end
     * echoes back. Each check has more than one independent
     * endpoint. Blocking (one 45 s ceiling): call off the main
     * thread. The result map's keys are the standing contract
     * the Dart side reads ({ok, detail, ms, viaEngineValidation,
     * viaCounterCorroboration, failureKind, probedEndpoint});
     * the JNI core's own validation is the proxy-ready gate +
     * judge inside the connect, so a cold re-probe here reports
     * its own verdict plainly (both via* flags false).
     */
    fun dataProbe(): Map<String, Any> {
        val started = System.currentTimeMillis()
        val deadline = started + DATA_PROBE_TOTAL_MS
        fun ms() = System.currentTimeMillis() - started
        val probedEndpoint = server
        val refusalsAtEntry = socksRefusals
        var lastFailureWasTimeout = false
        fun failureKind(e: Exception?): String = when {
            socksRefusals != refusalsAtEntry -> "REFUSAL"
            e is SocketTimeoutException || lastFailureWasTimeout -> "TIMEOUT"
            else -> "OTHER"
        }
        fun fail(reason: String, kind: String): Map<String, Any> = mapOf(
            "ok" to false,
            "detail" to reason,
            "ms" to ms(),
            "viaEngineValidation" to false,
            "viaCounterCorroboration" to false,
            "failureKind" to kind,
            "probedEndpoint" to probedEndpoint,
        )
        try {
            if (!probe204(http204Urls, deadline) { lastFailureWasTimeout = it }) {
                return fail(
                    probeFailDetail("http204=no", lastProbeError),
                    failureKind(null),
                )
            }
            if (!probe204(https204Urls, deadline) { lastFailureWasTimeout = it }) {
                return fail(
                    probeFailDetail("https204=no", lastProbeError),
                    failureKind(null),
                )
            }
            val down = probeDownload(deadline) { lastFailureWasTimeout = it }
            if (down != DATA_PROBE_DOWN_BYTES.toLong()) {
                return fail(
                    probeFailDetail("down=$down", lastProbeError),
                    failureKind(null),
                )
            }
            if (!probeUploadEcho(deadline) { lastFailureWasTimeout = it }) {
                return fail(
                    probeFailDetail("up=0", lastProbeError),
                    failureKind(null),
                )
            }
            dataPlaneStale = false
            return mapOf(
                "ok" to true,
                "detail" to "http=204 https=204 down=$down " +
                    "up=$DATA_PROBE_UP_BYTES",
                "ms" to ms(),
                "viaEngineValidation" to false,
                "viaCounterCorroboration" to false,
                "failureKind" to "NONE",
                "probedEndpoint" to probedEndpoint,
            )
        } catch (e: Exception) {
            return fail("error=${e.javaClass.simpleName}", failureKind(e))
        }
    }

    private val http204Urls = listOf(
        "http://www.gstatic.com/generate_204",
        "http://connectivitycheck.gstatic.com/generate_204",
    )
    private val https204Urls = listOf(
        "https://www.gstatic.com/generate_204",
        "https://www.google.com/generate_204",
    )
    private val downloadUrls = listOf(
        "https://httpbin.org/bytes/$DATA_PROBE_DOWN_BYTES",
        "https://nghttp2.org/httpbin/bytes/$DATA_PROBE_DOWN_BYTES",
        "https://speed.cloudflare.com/__down?bytes=$DATA_PROBE_DOWN_BYTES",
    )
    private val echoUrls = listOf(
        "https://httpbin.org/post",
        "https://postman-echo.com/post",
        "https://nghttp2.org/httpbin/post",
    )

    /** One probe request through the SOCKS on the raw
     *  transport. java.net.URL only PARSES the constant
     *  endpoint here; it never opens a connection. */
    private fun probeRequest(
        method: String,
        url: String,
        body: ByteArray?,
        contentType: String?,
        maxBody: Int,
    ): RawHttpResult {
        val u = URL(url)
        val tls = u.protocol == "https"
        val port = if (u.port >= 0) u.port else u.defaultPort
        val path = u.file.ifEmpty { "/" }
        return rawRequest(
            method = method,
            tls = tls,
            host = u.host,
            port = port,
            path = path,
            body = body,
            contentType = contentType,
            ioTimeoutMs = PROBE_IO_TIMEOUT_MS,
            maxBody = maxBody,
        )
    }

    private fun probe204(
        urls: List<String>,
        deadline: Long,
        onTimeout: (Boolean) -> Unit,
    ): Boolean {
        lastProbeError = null
        for (url in urls) {
            if (System.currentTimeMillis() > deadline) break
            try {
                val resp = probeRequest("GET", url, null, null, 0)
                if (resp.status == 204) return true
            } catch (e: Exception) {
                lastProbeError = probeErrorText(e)
                onTimeout(e is SocketTimeoutException)
            }
        }
        return false
    }

    /** Exactly [DATA_PROBE_DOWN_BYTES] bytes or failure — a
     *  block page's body is the wrong length by construction. */
    private fun probeDownload(
        deadline: Long,
        onTimeout: (Boolean) -> Unit,
    ): Long {
        lastProbeError = null
        for (url in downloadUrls) {
            if (System.currentTimeMillis() > deadline) break
            try {
                val resp = probeRequest(
                    "GET", url, null, null, DATA_PROBE_DOWN_BYTES + 1,
                )
                if (resp.status != 200) continue
                val announced = resp.contentLength
                if (announced >= 0 &&
                    announced != DATA_PROBE_DOWN_BYTES.toLong()
                ) {
                    continue
                }
                val n = resp.body.size.toLong()
                if (n == DATA_PROBE_DOWN_BYTES.toLong()) return n
            } catch (e: Exception) {
                lastProbeError = probeErrorText(e)
                onTimeout(e is SocketTimeoutException)
            }
        }
        return 0L
    }

    /** A [DATA_PROBE_UP_BYTES] upload the far end echoes back
     *  in its JSON answer: the payload appearing in the
     *  response body is the acknowledgement. */
    private fun probeUploadEcho(
        deadline: Long,
        onTimeout: (Boolean) -> Unit,
    ): Boolean {
        lastProbeError = null
        val payload = "ember-transfer-check:" +
            "x".repeat(DATA_PROBE_UP_BYTES - 21)
        val bytes = payload.toByteArray(Charsets.UTF_8)
        for (url in echoUrls) {
            if (System.currentTimeMillis() > deadline) break
            try {
                val resp = probeRequest(
                    "POST", url, bytes, "text/plain", PROBE_ECHO_MAX_BODY_BYTES,
                )
                if (resp.status != 200) continue
                val body = resp.body.toString(Charsets.UTF_8)
                if (body.contains(payload)) {
                    return true
                }
            } catch (e: Exception) {
                lastProbeError = probeErrorText(e)
                onTimeout(e is SocketTimeoutException)
            }
        }
        return false
    }

    // ── raw SOCKS transport (ported) ─────────────────────────

    private fun socksSocket(host: String, port: Int, ioTimeoutMs: Int): Socket {
        val socket = Socket()
        try {
            socket.connect(InetSocketAddress("127.0.0.1", socksPort), 5_000)
            socket.soTimeout = ioTimeoutMs
            val out = socket.getOutputStream()
            val input = socket.getInputStream()
            out.write(byteArrayOf(0x05, 0x01, 0x00))
            out.flush()
            val greeting = readN(input, 2)
            if (greeting.size != 2 ||
                greeting[0] != 0x05.toByte() ||
                greeting[1] != 0x00.toByte()
            ) {
                throw IOException("the SOCKS proxy refused the connection")
            }
            val hostBytes = host.toByteArray(Charsets.US_ASCII)
            val req = ByteArrayOutputStream()
            req.write(0x05)
            req.write(0x01)
            req.write(0x00)
            req.write(0x03)
            req.write(hostBytes.size)
            req.write(hostBytes)
            req.write((port ushr 8) and 0xFF)
            req.write(port and 0xFF)
            out.write(req.toByteArray())
            out.flush()
            val head = readN(input, 4)
            if (head.size != 4 || head[0] != 0x05.toByte()) {
                throw IOException("the SOCKS proxy answered out of protocol")
            }
            if (head[1] != 0x00.toByte()) {
                // A refusal is recorded as it happens — the
                // data probe's verdict treats any refusal
                // during its run as decisive.
                socksRefusals++
                throw IOException(
                    "the SOCKS proxy refused the tunnel connection " +
                        "(code ${head[1].toInt() and 0xFF})",
                )
            }
            val skip = when (head[3].toInt() and 0xFF) {
                0x01 -> 6
                0x03 -> {
                    val len = readN(input, 1)
                    if (len.size != 1) {
                        throw IOException("the SOCKS answer ended early")
                    }
                    (len[0].toInt() and 0xFF) + 2
                }
                0x04 -> 18
                else -> throw IOException(
                    "the SOCKS proxy answered out of protocol",
                )
            }
            if (readN(input, skip).size != skip) {
                throw IOException("the SOCKS answer ended early")
            }
            return socket
        } catch (e: Exception) {
            try {
                socket.close()
            } catch (_: Exception) {
            }
            throw e
        }
    }

    private class RawHttpResult(
        val status: Int,
        val contentLength: Long,
        val body: ByteArray,
    )

    /** One HTTP/1.1 exchange through the tunnel: SOCKS5 to
     *  [host]:[port], TLS over it when [tls], then the request
     *  and the full answer. The body is capped at [maxBody]
     *  bytes. Throws on transport and protocol failures; an
     *  HTTP error status is a RESULT, not an exception. */
    private fun rawRequest(
        method: String,
        tls: Boolean,
        host: String,
        port: Int,
        path: String,
        body: ByteArray?,
        contentType: String?,
        ioTimeoutMs: Int,
        maxBody: Int,
    ): RawHttpResult {
        val socket = socksSocket(host, port, ioTimeoutMs)
        try {
            val stream: Socket = if (tls) {
                val tlsSocket =
                    (SSLSocketFactory.getDefault() as SSLSocketFactory)
                        .createSocket(socket, host, port, true) as SSLSocket
                tlsSocket.startHandshake()
                tlsSocket
            } else {
                socket
            }
            val out = stream.getOutputStream()
            val head = StringBuilder()
            head.append(method).append(' ').append(path)
                .append(" HTTP/1.1\r\n")
            head.append("Host: ").append(host).append("\r\n")
            head.append("User-Agent: Mozilla/5.0\r\n")
            head.append("Cache-Control: no-cache\r\n")
            if (contentType != null) {
                head.append("Content-Type: ").append(contentType)
                    .append("\r\n")
            }
            if (body != null) {
                head.append("Content-Length: ").append(body.size)
                    .append("\r\n")
            }
            head.append("Connection: close\r\n\r\n")
            out.write(head.toString().toByteArray(Charsets.US_ASCII))
            if (body != null) out.write(body)
            out.flush()
            return readRawResponse(stream.getInputStream(), maxBody)
        } finally {
            try {
                socket.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun readRawResponse(
        input: InputStream,
        maxBody: Int,
    ): RawHttpResult {
        val headBytes = ByteArrayOutputStream()
        var matched = 0 // progress through the CRLFCRLF end mark
        while (headBytes.size() < RAW_HEADER_CAP) {
            val b = input.read()
            if (b < 0) break
            headBytes.write(b)
            matched = when {
                (matched == 0 || matched == 2) && b == 0x0D -> matched + 1
                (matched == 1 || matched == 3) && b == 0x0A -> matched + 1
                b == 0x0D -> 1
                else -> 0
            }
            if (matched == 4) break
        }
        val lines = headBytes.toByteArray()
            .toString(Charsets.ISO_8859_1)
            .split("\r\n")
        val status = lines.firstOrNull()
            ?.split(' ')
            ?.getOrNull(1)
            ?.toIntOrNull()
            ?: throw IOException("the answer through the tunnel was not HTTP")
        var contentLength = -1L
        var chunked = false
        for (line in lines.drop(1)) {
            val i = line.indexOf(':')
            if (i <= 0) continue
            val name = line.substring(0, i).trim().lowercase()
            val value = line.substring(i + 1).trim()
            when (name) {
                "content-length" ->
                    contentLength = value.toLongOrNull() ?: -1L
                "transfer-encoding" ->
                    if (value.lowercase().contains("chunked")) {
                        chunked = true
                    }
            }
        }
        val noBody = status in 100..199 || status == 204 || status == 304
        val body = when {
            noBody -> ByteArray(0)
            chunked -> readChunked(input, maxBody)
            contentLength >= 0 ->
                readN(input, minOf(contentLength, maxBody.toLong()).toInt())
            else -> readToEnd(input, maxBody)
        }
        return RawHttpResult(status, contentLength, body)
    }

    /** Up to [n] bytes (fewer only at end of stream). */
    private fun readN(input: InputStream, n: Int): ByteArray {
        if (n <= 0) return ByteArray(0)
        val buf = ByteArrayOutputStream(n)
        val chunk = ByteArray(8192)
        var left = n
        while (left > 0) {
            val read = input.read(chunk, 0, minOf(chunk.size, left))
            if (read < 0) break
            buf.write(chunk, 0, read)
            left -= read
        }
        return buf.toByteArray()
    }

    /** To end of stream, capped at [maxBody] bytes. */
    private fun readToEnd(input: InputStream, maxBody: Int): ByteArray {
        val buf = ByteArrayOutputStream()
        val chunk = ByteArray(8192)
        while (buf.size() <= maxBody) {
            val want = minOf(chunk.size, maxBody + 1 - buf.size())
            if (want <= 0) break
            val read = input.read(chunk, 0, want)
            if (read < 0) break
            buf.write(chunk, 0, read)
        }
        return buf.toByteArray()
    }

    /** One CRLF-terminated line (the CR is stripped). */
    private fun readChunkLine(input: InputStream): String {
        val buf = ByteArrayOutputStream()
        while (buf.size() < RAW_HEADER_CAP) {
            val b = input.read()
            if (b < 0 || b == 0x0A) break
            if (b != 0x0D) buf.write(b)
        }
        return buf.toByteArray().toString(Charsets.ISO_8859_1)
    }

    /** A chunked body, stored up to [maxBody] bytes (the
     *  stream is still walked to the terminal chunk, so the
     *  framing stays honest for the caller's length check). */
    private fun readChunked(input: InputStream, maxBody: Int): ByteArray {
        val buf = ByteArrayOutputStream()
        while (true) {
            val size = readChunkLine(input)
                .split(';').first().trim().toIntOrNull(16)
                ?: throw IOException(
                    "the answer through the tunnel was malformed",
                )
            if (size == 0) {
                while (readChunkLine(input).isNotEmpty()) {
                    // Trailer lines are discarded.
                }
                break
            }
            var left = size
            while (left > 0) {
                val data = readN(input, minOf(left, 8192))
                if (data.isEmpty()) {
                    throw IOException(
                        "the answer through the tunnel ended early",
                    )
                }
                if (buf.size() < maxBody) {
                    buf.write(
                        data,
                        0,
                        minOf(data.size, maxBody - buf.size()),
                    )
                }
                left -= data.size
            }
            readN(input, 2) // the CRLF after each chunk
            if (buf.size() >= maxBody && maxBody > 0) break
        }
        return buf.toByteArray()
    }

    companion object {
        // The data probe's shape: a 64 KiB download whose
        // length is the check, a 16 KiB echoed upload, one
        // 45 s ceiling for all four transfers.
        private const val DATA_PROBE_DOWN_BYTES = 65_536
        private const val DATA_PROBE_UP_BYTES = 16_384
        private const val DATA_PROBE_TOTAL_MS = 45_000L
        private const val TRACE_IO_TIMEOUT_MS = 15_000
        private const val PROBE_IO_TIMEOUT_MS = 10_000
        private const val TRACE_MAX_BODY_BYTES = 16_384
        private const val PROBE_ECHO_MAX_BODY_BYTES = 1_048_576
        private const val RAW_HEADER_CAP = 32_768

        // Freeport's startup budgets: the step API gets 45 s
        // to carry its first CONNECT, the managed (gool) path
        // 90 s; a stopped tunnel's port must be gone within
        // 1.5 s of the stop.
        private const val TUNNEL_STARTUP_MS = 45_000L
        private const val MANAGED_STARTUP_MS = 90_000L
        private const val PORT_RELEASE_MS = 1_500L

        // The judge's bar (Freeport WarpEngine): below this a
        // live-but-slow edge is rotated for a faster one.
        private const val SLOW_KBPS = 300L
        private const val ENGINE_VALIDATION_FRESH_MS = 180_000L

        private val JUDGE_URLS = listOf(
            "https://speed.cloudflare.com/__down?bytes=262144",
            "https://httpbin.org/bytes/262144",
        )
        private const val JUDGE_MAX_BODY = 262_144 + 1

        /** Build 2084, carried over from the retired
         *  AetherCore (2172): one swallowed probe exception,
         *  compactly — the class simple-name plus its message
         *  when it has one ("IOException: Cleartext HTTP
         *  traffic to www.gstatic.com not permitted"). */
        fun probeErrorText(e: Exception): String {
            val msg = e.message?.trim().orEmpty()
            return if (msg.isEmpty()) {
                e.javaClass.simpleName
            } else {
                "${e.javaClass.simpleName}: $msg"
            }
        }

        /** Build 2084, carried over from the retired
         *  AetherCore (2172): a probe fail detail — the
         *  standing reason token, with the recorded exception
         *  appended in brackets when the check died on one.
         *  No exception (a wrong status code, a short body)
         *  leaves the detail exactly as it was before. */
        fun probeFailDetail(reason: String, error: String?): String =
            if (error.isNullOrBlank()) reason else "$reason [$error]"
    }
}

object WarpJniCore {
    val cfwarp = WarpJniSlot("cfwarp", 20870, "cfwarp")
    val masque = WarpJniSlot("masque", 20810, "masque")

    fun slot(id: String): WarpJniSlot = when (id) {
        "cfwarp" -> cfwarp
        else -> masque
    }

    fun stopAll() {
        cfwarp.stop()
        masque.stop()
    }

    /** The process-birth sweep (EmberApplication calls it):
     *  the JNI driver spawns no subprocesses, so there is
     *  nothing to reap — the call keeps its shape. */
    fun reapOrphans(context: Context) {
        cfwarp.reapOrphan(context)
        masque.reapOrphan(context)
    }

    /** The connect-ip refusal contract (Freeport WarpEngine's
     *  REFUSED): core lines like "connect-ip status: 403" /
     *  "h2 connect-ip status 451" mark an identity the edge
     *  refused. String-matched core messages are contracts —
     *  the Dart regression locks pin this pattern. */
    val CONNECT_IP_REFUSED = Regex("connect-ip status:? [45]\\d\\d")
}
