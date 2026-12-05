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
    // Build 2172 fix (L-3): the recorded endpoint winner for
    // this network (the Dart WgEndpointMemory ledger), as a
    // scan-ORDERING input only — among the fresh scan's
    // ranked results, the winner's endpoint is tried first.
    // It never pins or skips the scan (that was the retired
    // 2164 pin, removed by the 2172 adoption).
    val winnerPeer: String? = null,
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

    // Build 2172 fix (B-2): the slot's generation + in-flight
    // job discipline. Every stop() bumps [generation] and
    // cancels [inFlightJob] — whatever phase the bring-up is
    // in (identity, scan or tunnel) — and bringUp re-checks
    // its captured generation after EVERY blocking step,
    // aborting into teardown when stale, so a stopped slot
    // can never resurrect to Connected. [inFlightJob] is the
    // handle runJob reports via its onJobStarted callback
    // (identity/scan jobs) or the tunnel/managed job once
    // started; guarded by [lock].
    private val generation = java.util.concurrent.atomic.AtomicLong(0)

    @Volatile
    private var inFlightJob: Long? = null

    // Build 2116 (B5-9), restored in the 2172 fix: the last
    // endpoint RTT the scan measured this run, in ms — the
    // data probe scales its per-request read budget to the
    // measured path (see probeIoTimeoutMs). Set from the
    // winning endpoint's scan RTT at selection time.
    @Volatile
    var lastRttMs: Int = 0
        private set

    // Build 2172 fix (H-3): the probe-failure ledger behind
    // topProbeReason() — the new driver's probe bookkeeping:
    // every probe helper records its failure reason here
    // (the retired driver's core-log probe lines have no
    // equivalent in the JNI shape, so the reasons are the
    // probe checks' own failure tokens + error text).
    private val probeReasons = LinkedHashMap<String, Int>()

    private fun recordProbeReason(reason: String) {
        if (reason.isBlank()) return
        synchronized(probeReasons) {
            probeReasons[reason] = (probeReasons[reason] ?: 0) + 1
        }
    }

    /** The most common probe-failure reason this run, with
     *  its count (the retired driver's topProbeReason). */
    private fun topProbeReason(): String = synchronized(probeReasons) {
        probeReasons.maxByOrNull { it.value }
            ?.let { "${it.key} ×${it.value}" } ?: ""
    }

    private fun currentGen(): Long = generation.get()

    private fun isStale(gen: Long): Boolean = gen != generation.get()

    /** Registers [job] as the slot's in-flight job for
     *  generation [gen] (runJob's onJobStarted + the tunnel
     *  starts). A registration from a stale generation is
     *  cancelled on the spot — its bring-up is already dead. */
    private fun trackJob(gen: Long, job: Long) {
        if (gen == generation.get()) {
            inFlightJob = job
        } else {
            WarpNativeCore.cancelJob(job)
        }
    }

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

    /** Connected means: running, connected, and carrying no
     *  data-plane demotion (build 2080's semantics, restored
     *  in the 2172 fix, H-3 — the first 2172 port dropped the
     *  stale term, so a hollow session read Connected). */
    fun isConnected(): Boolean = running && connectedFlag && !dataPlaneStale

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
        WarpCoreLog.bindThread(id)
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

    /** One in-flight identity open (build 2172 fix2, NB-6):
     *  the owner thread runs the native open and publishes
     *  the result here; concurrent callers await the latch
     *  and share the SAME open instead of opening twice. */
    private class IdentityFlight {
        val done = java.util.concurrent.CountDownLatch(1)

        @Volatile
        var result: WarpResult<WarpIdentity>? = null
    }

    /** The current identity flight, or null. Guarded by
     *  [lock]; the flight itself is the synchronisation for
     *  everyone who arrives while it runs. */
    private var identityFlight: IdentityFlight? = null

    /**
     * Build 2172 fix (M-2) + fix2 (NB-6): SINGLE-FLIGHT
     * identity open. The slot [lock] is held only to check
     * the cached handle and check/install the in-flight
     * [IdentityFlight]; the native open itself runs OUTSIDE
     * the lock (the first fix held the lock across the whole
     * up-to-60 s open, so a racing stop()'s teardown blocked
     * behind it — stop latency was bounded by the open).
     * Concurrent callers await the same flight's latch and
     * share its result; no handle can be overwritten unfreed
     * (only the owner assigns, under the lock, once). A
     * FAILED open clears the flight, so the next caller
     * retries with a fresh open. [gen] is the caller's
     * bring-up generation: the native job is tracked as
     * in-flight so stop() can cancel it.
     */
    private fun openIdentityLocked(
        context: Context,
        settings: WarpRunSettings,
        gen: Long = -1L,
        // Build 2172 fix3 (R3-1): the caller's remaining
        // ladder budget caps the identity job's own deadline
        // (default: the identity budget alone).
        openDeadlineMs: Long = WarpNativeCore.IDENTITY_DEADLINE_MS,
    ): WarpResult<WarpIdentity> {
        val effectiveGen = if (gen >= 0) gen else currentGen()
        WarpCoreLog.bindThread(id)
        var flight: IdentityFlight? = null
        var owner = false
        synchronized(lock) {
            identity?.let { return WarpResult.Ok(it) }
            val existing = identityFlight
            if (existing != null) {
                flight = existing
            } else {
                val fresh = IdentityFlight()
                identityFlight = fresh
                flight = fresh
                owner = true
            }
        }
        val myFlight = flight!!
        if (!owner) {
            // Share the in-flight open. Build 2172 fix3
            // (R3-10): the wait is BOUNDED by the identity
            // budget — it no longer trusts the owner's
            // finally absolutely. A wedged owner (native
            // code past runJob's deadline discipline) must
            // not wedge every waiter with it: on expiry the
            // waiter clears the flight (so the next caller
            // retries fresh) and fails with a named error.
            // The owner's own completion still caches a
            // successful handle under the lock when it lands.
            val finished = myFlight.done.await(
                WarpNativeCore.IDENTITY_DEADLINE_MS,
                java.util.concurrent.TimeUnit.MILLISECONDS,
            )
            if (!finished) {
                synchronized(lock) {
                    if (identityFlight === myFlight) identityFlight = null
                }
                return WarpResult.Err(
                    "the identity open did not finish within " +
                        "${WarpNativeCore.IDENTITY_DEADLINE_MS / 1000}s",
                )
            }
            return myFlight.result
                ?: WarpResult.Err("the identity open ended without a result")
        }
        var opened: WarpResult<WarpIdentity>? = null
        try {
            WarpNativeCore.prepareLogging()
            WarpCoreLog.setSink(id) { line -> log(line) }
            WarpNativeCore.applyEnvironment(settings)
            opened = WarpNativeCore.openIdentity(
                identityPath(context),
                settings.transport,
                deadlineMs = openDeadlineMs,
            ) { job -> trackJob(effectiveGen, job) }
        } catch (e: Exception) {
            opened = WarpResult.Err(e.message ?: e.javaClass.simpleName)
        } catch (e: Error) {
            // Build 2172 fix3 (R3-10): a non-Exception Error
            // is converted to a NAMED Err here at the engine
            // boundary (the finally below publishes it to the
            // waiters) — it must not escape as, or be masked
            // by, a NullPointerException on `opened!!`.
            opened = WarpResult.Err(
                "the identity open failed: ${e.javaClass.simpleName}",
            )
        } finally {
            val result = opened
                ?: WarpResult.Err("the identity open ended without a result")
            synchronized(lock) {
                if (result is WarpResult.Ok) {
                    identity = result.value
                    log("identity open: ${result.value.assignedEndpoint}")
                } else if (result is WarpResult.Err) {
                    if (WarpJniCore.CONNECT_IP_REFUSED.containsMatchIn(result.message)) {
                        identityRefused = true
                    }
                    log("identity open failed: ${result.message}")
                }
                // Clear the flight BEFORE releasing waiters:
                // a failed open must let the next caller
                // retry; a successful one is served by the
                // cached handle above.
                if (identityFlight === myFlight) identityFlight = null
                myFlight.result = result
            }
            myFlight.done.countDown()
        }
        // Build 2172 fix3 (R3-10): return the FINALLY's
        // published result, never `opened!!` — on the Error
        // path the published Err is the honest outcome.
        return myFlight.result
            ?: WarpResult.Err("the identity open ended without a result")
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
        // Build 2172 fix3 (R3-7): capture the generation
        // BEFORE the entry stop, then verify the entry stop
        // advanced it by EXACTLY one. A user stop landing in
        // the microscopic window between stop() returning
        // and the old post-stop capture was adopted as the
        // walk's OWN generation and every isStale check then
        // passed despite the stop; now any extra bump in the
        // window aborts the start as stopped, and any later
        // stop moves the generation past entryGen.
        val genBefore = currentGen()
        stop()
        WarpCoreLog.bindThread(id)
        val entryGen = currentGen()
        if (entryGen != genBefore + 1) {
            lastError = "the connect was stopped"
            stage = "failed"
            stageLabel = lastError
            return false
        }
        if (!WarpNativeCore.loaded) {
            lastError = "the warp core is missing on this device " +
                "(${WarpNativeCore.loadError ?: "libwarp.so not loaded"})"
            stage = "failed"
            stageLabel = lastError
            log(lastError)
            return false
        }
        val settings = settingsFor(options)
        // Build 2172 fix3 (R3-1): ONE aggregate deadline for
        // this connect, minted at entry (a single bringUp —
        // the bring-up budget IS the connect budget here).
        val deadlineMs =
            SystemClock.elapsedRealtime() + bringUpBudgetMs(settings)
        return try {
            bringUp(
                context, settings, judgeFirst = true,
                winnerPeer = options.winnerPeer,
                deadlineMs = deadlineMs,
                expectedGen = entryGen,
            ) == null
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
        // Build 2172 fix3 (R3-7): the generation is captured
        // BEFORE the entry stop and the entry stop must have
        // advanced it by EXACTLY one — a user stop landing
        // in the microscopic window between stop() returning
        // and the old post-stop capture was adopted as the
        // ladder's OWN generation (every isStale check then
        // passed despite the stop). Any extra bump in the
        // window aborts the walk as stopped; any later stop
        // moves the generation past ladderGen.
        val genBefore = currentGen()
        stop()
        WarpCoreLog.bindThread(id)
        // Build 2172 fix2 (NB-1): the LADDER's generation.
        // Every rung boundary compares against THIS — never
        // a fresh currentGen() — so a user stop landing
        // anywhere in the walk (inside bringUp, or in the
        // proof phase below) ends the walk: no rung advance,
        // no resurrection through a later rung's
        // generation-gated finishBringUp.
        val ladderGen = currentGen()
        if (ladderGen != genBefore + 1) {
            lastError = "the connect was stopped"
            stage = "failed"
            return mapOf("ok" to false, "error" to lastError)
        }
        if (!WarpNativeCore.loaded) {
            val error = "the warp core is missing on this device " +
                "(${WarpNativeCore.loadError ?: "libwarp.so not loaded"})"
            lastError = error
            stage = "failed"
            return mapOf("ok" to false, "error" to error)
        }
        val base = settingsFor(options)
        // Build 2172 fix3 (R3-1): ONE LADDER-LEVEL aggregate
        // deadline, minted here at the connect's entry and
        // threaded through EVERY rung — bringUp (candidates,
        // judges, identity, scan), warpProofOutcome and
        // dataProbe all consume only the time REMAINING
        // under it. Fix2's budget was per-bringUp, so a
        // 3-rung ladder could mint it three times (~36 min
        // worst case on the single warpWorker thread). The
        // ladder budget (see ladderBudgetMs): the bring-up
        // budget (645 s worst, thorough scan) + one proof
        // phase per rung (3 × (30 s trace + 45 s data
        // proof)) = 870 s worst case for the WHOLE connect —
        // that is the final worst-case number.
        val ladderDeadlineMs =
            SystemClock.elapsedRealtime() + ladderBudgetMs(base)
        val ladderExpired =
            { SystemClock.elapsedRealtime() >= ladderDeadlineMs }
        val ladderRemainingMs =
            { (ladderDeadlineMs - SystemClock.elapsedRealtime()).coerceAtLeast(1L) }
        val ladderTimeoutReason =
            "the connect exceeded its aggregate budget"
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
            // R3-1: no rung starts once the LADDER budget is
            // spent — the walk stops with the honest timeout
            // reason instead of minting a fresh budget.
            if (ladderExpired()) {
                lastDetail = ladderTimeoutReason
                teardown()
                break
            }
            val failure = try {
                bringUp(
                    context, settings, judgeFirst = true,
                    winnerPeer = options.winnerPeer,
                    deadlineMs = ladderDeadlineMs,
                    expectedGen = ladderGen,
                )
            } catch (e: Exception) {
                e.message ?: e.javaClass.simpleName
            }
            if (failure != null) {
                lastDetail = failure
                log("rung $carrier failed: $failure")
                teardown()
                // B-2 + NB-1: a user stop aborts the whole
                // walk — the ladder must not advance to the
                // next rung and resurrect a stopped slot. The
                // check is the LADDER generation (and the
                // slot-stopped state), not only bringUp's own
                // stop string.
                if (failure == "the connect was stopped" || isStale(ladderGen)) {
                    break
                }
                // R3-1: a rung that consumed the rest of the
                // ladder budget ends the walk with the honest
                // timeout reason, not another rung.
                if (ladderExpired()) {
                    lastDetail = ladderTimeoutReason
                    break
                }
                continue
            }
            // NB-1: rung boundary after bringUp — a stop that
            // landed inside bringUp's last step (or between
            // rungs) breaks the ladder before any proof runs.
            if (isStale(ladderGen) || !running) {
                lastDetail = "the connect was stopped"
                teardown()
                break
            }
            // The rung carries (proxy-ready + judge). The warp
            // trace and the full data proof are this ladder's
            // Connected gate, as they were for the old one.
            val proof = warpProofOutcome(ladderRemainingMs())
            // NB-1: rung boundary after warpProofOutcome — a
            // stop during the (up to 30 s) trace walk breaks
            // the ladder; the old code fell through dataProbe
            // and CONTINUEd into the next rung, whose bringUp
            // captured the post-stop generation and could
            // finish into Connected.
            if (isStale(ladderGen) || !running) {
                lastDetail = "the connect was stopped"
                teardown()
                break
            }
            if (proof == WarpProof.OFF) {
                lastDetail = "the exit was not a WARP exit (warp=off)"
                teardown()
                continue
            }
            val data = dataProbe(ladderRemainingMs())
            // NB-1: rung boundary after dataProbe.
            if (isStale(ladderGen) || !running) {
                lastDetail = "the connect was stopped"
                teardown()
                break
            }
            if (data["ok"] != true) {
                lastDetail = "the rung carried no data (${data["detail"]})"
                teardown()
                // NB-1: the proof-failure path also breaks on
                // a stop — never `continue` past a moved
                // generation.
                if (isStale(ladderGen)) break
                continue
            }
            // B-2 + NB-1: a user stop that landed during the
            // proof / data probe must not let the ladder
            // report a Connected rung for a stopped slot —
            // BREAK, never continue (the next rung's bringUp
            // would capture the post-stop generation and its
            // finishBringUp would pass its gate).
            if (!running || !connectedFlag || isStale(ladderGen)) {
                lastDetail = "the connect was stopped"
                teardown()
                break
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
        winnerPeer: String? = null,
        // Build 2172 fix3 (R3-1): the CALLER's aggregate
        // deadline (elapsedRealtime) — minted ONCE at the
        // connect's entry (start / connectMasque, the gool
        // path included) and threaded through every rung.
        // This bring-up mints NOTHING: every step below
        // consumes only the time remaining under it.
        deadlineMs: Long,
        // Build 2172 fix3 (R3-7): the caller's entry
        // generation (already window-checked at the entry);
        // -1 = capture here (no entry check was possible).
        expectedGen: Long = -1L,
    ): String? {
        // Build 2172 fix (B-2): this bring-up's generation —
        // re-checked after EVERY blocking step below; a stop
        // that lands mid-bring-up bumps the slot generation
        // and this attempt aborts into teardown instead of
        // finishing into Connected.
        val gen = if (expectedGen >= 0) expectedGen else currentGen()
        // Build 2172 fix2 (NB-5) + fix3 (R3-1): the aggregate
        // deadline is the caller's — every candidate attempt,
        // judge and proof inside this call lives within the
        // time REMAINING under it, so a pathological rotation
        // (or a multi-rung ladder) can no longer serialise
        // the single warpWorker thread beyond the one
        // entry-minted budget (see bringUpBudgetMs /
        // ladderBudgetMs for the arithmetic).
        val bringUpDeadlineMs = deadlineMs
        val bringUpExpired =
            { SystemClock.elapsedRealtime() >= bringUpDeadlineMs }
        val bringUpRemainingMs =
            { (bringUpDeadlineMs - SystemClock.elapsedRealtime()).coerceAtLeast(1L) }
        startedAtMs = System.currentTimeMillis()
        lastError = ""
        scanCycleFailed = false
        dataPlaneStale = false
        socksRefusals = 0
        lastRttMs = 0
        synchronized(probeReasons) { probeReasons.clear() }
        profile = settings.noize
        stage = "identity"
        stageLabel = "identity"
        // Build 2172 fix (H-2): *-lastconn.toml is deleted at
        // the HEAD of EVERY bringUp — both slots, all
        // transports, cached-identity reconnects included.
        // (The first 2172 port deleted it only inside
        // openIdentityLocked's slow path, which the cached-
        // identity early return skipped on every reconnect.)
        clearGatewayCache(context)
        WarpCoreLog.setSink(id) { line -> log(line) }

        if (settings.protocol == "gool") {
            WarpNativeCore.prepareLogging()
            WarpNativeCore.applyEnvironment(settings)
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
            trackJob(gen, job)
            running = true
            stage = "tunnel"
            val readyError = WarpNativeCore.awaitProxyReady(
                job, socksPort,
                minOf(MANAGED_STARTUP_MS, bringUpRemainingMs()),
            )
            // B-2: generation re-check after the blocking
            // proxy-ready wait.
            if (isStale(gen)) {
                teardown()
                return "the connect was stopped"
            }
            if (readyError != null) {
                // Build 2172 fix (M-1): the managed job is
                // stopped on this failure path — it never
                // leaks holding the SOCKS port until some
                // later teardown happens to run.
                WarpNativeCore.stopTunnel(job)
                synchronized(lock) { if (tunnelJob == job) tunnelJob = null }
                running = false
                lastError = readyError
                stage = "failed"
                return readyError
            }
            server = settings.pinnedPeer
            // Build 2172 fix (M-1): gool gets the judge too —
            // the same no-data gate the ladder rungs get —
            // before finishBringUp may declare Connected.
            // Build 2172 fix3 (R3-2): the gool judge gets the
            // same aggregate-expiry check the candidate path
            // has, and the judge itself is deadline-threaded.
            if (judgeFirst) {
                if (bringUpExpired()) {
                    WarpNativeCore.stopTunnel(job)
                    synchronized(lock) { if (tunnelJob == job) tunnelJob = null }
                    running = false
                    lastError = "the bring-up exceeded its aggregate budget"
                    stage = "failed"
                    return lastError
                }
                val verdict = judge(bringUpDeadlineMs)
                // B-2: generation re-check after the judge.
                if (isStale(gen)) {
                    teardown()
                    return "the connect was stopped"
                }
                if (verdict != null) {
                    WarpNativeCore.stopTunnel(job)
                    synchronized(lock) { if (tunnelJob == job) tunnelJob = null }
                    running = false
                    lastError = verdict
                    stage = "failed"
                    return verdict
                }
            }
            return finishBringUp(settings, gen)
        }

        // R3-1: the identity job consumes only the remaining
        // aggregate budget (capped by its own 60 s deadline
        // inside openIdentity).
        val opened = openIdentityLocked(
            context, settings, gen,
            openDeadlineMs = minOf(
                WarpNativeCore.IDENTITY_DEADLINE_MS,
                bringUpRemainingMs(),
            ),
        )
        // B-2: generation re-check after the blocking
        // identity open.
        if (isStale(gen)) {
            teardown()
            return "the connect was stopped"
        }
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
        // Build 2172 fix (M-3): the judge-rotation exclusion
        // set is threaded INTO the scan — it starts empty on
        // the first scan of a bring-up and accumulates every
        // judged-dead edge, so any re-scan inside this
        // bring-up (the ECH retry in WarpNativeCore.scan)
        // actually excludes them.
        val excluded = mutableSetOf<String>()
        val runnersUp = mutableListOf<WarpEndpoint>()
        val scanned = WarpNativeCore.scan(
            identity, settings, excluded,
            onRunnersUp = { others -> runnersUp.addAll(others) },
            onJobStarted = { job -> trackJob(gen, job) },
            // R3-1: the scan consumes only the remaining
            // aggregate budget (on top of NB-5's shared
            // ECH-retry budget inside the scan itself).
            budgetCapMs = bringUpRemainingMs(),
        )
        // B-2: generation re-check after the blocking scan.
        if (isStale(gen)) {
            teardown()
            return "the connect was stopped"
        }
        if (scanned is WarpResult.Err) {
            scanCycleFailed = true
            lastError = scanned.message
            stage = "failed"
            return scanned.message
        }
        val winner = (scanned as WarpResult.Ok).value
        // Build 2172 fix (L-3): the recorded endpoint winner
        // (plan §1.4.3) ORDERS the fresh scan's results — when
        // it is among them, it is tried first; the scan still
        // ran fresh and every candidate still faces the
        // proxy-ready gate + judge.
        var candidates = (listOf(winner) + runnersUp).distinctBy { it.socket }
        val recordedWinner = winnerPeer?.trim().orEmpty()
        if (recordedWinner.isNotEmpty()) {
            val idx = candidates.indexOfFirst { it.socket == recordedWinner }
            if (idx > 0) {
                candidates = listOf(candidates[idx]) +
                    candidates.filterIndexed { i, _ -> i != idx }
                log("recorded winner $recordedWinner ordered first")
            }
        }
        // Build 2172 fix3 (R3-1): the candidate count is
        // CAPPED at the bound the budget arithmetic claims
        // (BRINGUP_CANDIDATE_ATTEMPTS) — fix2 iterated the
        // scan's whole also[] list, bounded only by the
        // loop-head expiry check, so the claimed 3-attempt
        // bound was not real. The recorded-winner reorder
        // above runs first, so the cap keeps the winner.
        candidates = candidates.take(BRINGUP_CANDIDATE_ATTEMPTS.toInt())
        var failure: String? = null
        for ((index, endpoint) in candidates.withIndex()) {
            // B-2: generation re-check before each tunnel
            // attempt of the rotation.
            if (isStale(gen)) {
                teardown()
                return "the connect was stopped"
            }
            // NB-5: the aggregate bring-up deadline bounds
            // the rotation — no candidate attempt starts once
            // the whole bring-up's budget is spent.
            if (bringUpExpired()) {
                failure = "the bring-up exceeded its aggregate budget"
                break
            }
            server = endpoint.socket
            rtt = if (endpoint.rttMs > 0) "${endpoint.rttMs}" else ""
            // B5-9: the scan's measured RTT for the selected
            // endpoint feeds the probe's read budget.
            if (endpoint.rttMs > 0) lastRttMs = endpoint.rttMs.toInt()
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
            trackJob(gen, job)
            running = true
            stage = "tunnel"
            stageLabel = "tunnel"
            val readyError = WarpNativeCore.awaitProxyReady(
                job, socksPort,
                minOf(TUNNEL_STARTUP_MS, bringUpRemainingMs()),
            )
            // B-2: generation re-check after the blocking
            // proxy-ready wait.
            if (isStale(gen)) {
                teardown()
                return "the connect was stopped"
            }
            if (readyError != null) {
                failure = readyError
                WarpNativeCore.stopTunnel(job)
                synchronized(lock) { if (tunnelJob == job) tunnelJob = null }
                running = false
                excluded += endpoint.socket
                continue
            }
            // NB-5: a judge that starts after the aggregate
            // deadline would spend outside the budget.
            if (bringUpExpired()) {
                failure = "the bring-up exceeded its aggregate budget"
                WarpNativeCore.stopTunnel(job)
                synchronized(lock) { if (tunnelJob == job) tunnelJob = null }
                running = false
                break
            }
            if (judgeFirst) {
                val verdict = judge(bringUpDeadlineMs)
                // B-2: generation re-check after the judge.
                if (isStale(gen)) {
                    teardown()
                    return "the connect was stopped"
                }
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
            return finishBringUp(settings, gen)
        }
        lastError = failure ?: "no endpoint carried a connection"
        stage = "failed"
        return lastError
    }

    /**
     * Build 2172 fix2 (NB-5): the aggregate bring-up budget.
     * Arithmetic, from the existing per-step tables (no new
     * magic numbers beyond the candidate cap):
     *   identity open   WarpNativeCore.IDENTITY_DEADLINE_MS (60 s)
     * + scan            WarpNativeCore.scanDeadlineMs (45/120/300 s
     *                   by scan mode — the ECH retry SHARES this
     *                   one budget, see WarpNativeCore.scan)
     * + candidates      BRINGUP_CANDIDATE_ATTEMPTS (3) ×
     *                   (TUNNEL_STARTUP_MS 45 s proxy-ready +
     *                   JUDGE_BUDGET_MS 50 s = two judge probe
     *                   requests at the 25 s probe ceiling)
     * Worst case (thorough scan): 60 + 300 + 3×95 = 645 s —
     * bounded, and every step inside still keeps its own
     * smaller deadline.
     */
    private fun bringUpBudgetMs(settings: WarpRunSettings): Long =
        WarpNativeCore.IDENTITY_DEADLINE_MS +
            WarpNativeCore.scanDeadlineMs(settings) +
            BRINGUP_CANDIDATE_ATTEMPTS *
            (TUNNEL_STARTUP_MS + JUDGE_BUDGET_MS)

    /**
     * Build 2172 fix3 (R3-1): the LADDER-level aggregate
     * budget — the ONE deadline a whole connectMasque walk
     * (the gool single-rung path included) lives under:
     *   bring-up budget   bringUpBudgetMs (645 s worst,
     *                     thorough scan — identity + scan +
     *                     3 capped candidates)
     * + proof phases      MAX_PROOF_PHASES (3) × (the trace
     *                     walk's 30 s + the data proof's
     *                     45 s ceiling)
     * Final worst case for one user-facing connect:
     * 645 + 3 × 75 = 870 s. Every rung, candidate, judge,
     * proof and probe consumes only the time remaining
     * under the single deadline minted in connectMasque.
     */
    private fun ladderBudgetMs(settings: WarpRunSettings): Long =
        bringUpBudgetMs(settings) +
            MAX_PROOF_PHASES * (WARP_PROOF_BUDGET_MS + DATA_PROBE_TOTAL_MS)

    private fun finishBringUp(settings: WarpRunSettings, gen: Long): String? {
        // B-2: the final gate — a slot stopped at any point
        // during bring-up NEVER reaches Connected.
        if (isStale(gen)) {
            teardown()
            return "the connect was stopped"
        }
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
    private fun judge(deadlineMs: Long): String? {
        // Build 2172 fix3 (R3-2): the judge is DEADLINE-
        // THREADED — [deadlineMs] is the caller's aggregate
        // (ladder) deadline, passed into probeRequest /
        // rawRequest as a TOTAL transfer deadline. Fix2 only
        // checked the budget before the judge STARTED; a
        // slow-drip edge (a byte before each per-read socket
        // timeout) could hold one judge call far beyond its
        // claimed 50 s, because the 25 s probe ceiling is a
        // per-READ timeout, not a per-transfer one.
        val started = SystemClock.elapsedRealtime()
        var bytes = 0L
        for (url in JUDGE_URLS) {
            if (SystemClock.elapsedRealtime() >= deadlineMs) break
            try {
                val resp = probeRequest(
                    "GET", url, null, null, JUDGE_MAX_BODY,
                    deadlineMs = deadlineMs,
                )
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
    private fun warpProofOutcome(budgetMs: Long = WARP_PROOF_BUDGET_MS): WarpProof {
        // Build 2172 fix3 (R3-1): the trace walk consumes
        // only the caller's remaining ladder budget, capped
        // by its own 30 s shape.
        val deadline = SystemClock.elapsedRealtime() +
            minOf(WARP_PROOF_BUDGET_MS, budgetMs.coerceAtLeast(1L))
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
     *  that ends on its own ends the session honestly.
     *  Build 2172 fix (M-7): the monitor CAPTURES its job
     *  handle and its generation, and refuses to act when the
     *  slot's current job differs (a stale monitor from a
     *  previous session must never mark a new session — whose
     *  core handle may even reuse the number — failed). */
    private fun startMonitor() {
        val job = synchronized(lock) { tunnelJob } ?: return
        val gen = currentGen()
        monitorThread = Thread({
            while (true) {
                Thread.sleep(1_000)
                val current = synchronized(lock) { tunnelJob }
                if (current == null || current != job || !running) break
                if (isStale(gen)) break
                val state = runCatching { WarpNativeCore.pollJob(job) }.getOrNull()
                if (state is WarpJobState.Done) {
                    // Re-check before acting: the session may
                    // have been replaced while we polled.
                    val stillMine = synchronized(lock) { tunnelJob } == job &&
                        !isStale(gen)
                    if (!stillMine) break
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

    /**
     * A user stop (build 2172 fix, B-2): bump the generation
     * FIRST, then cancel the CURRENT in-flight job — identity,
     * scan or tunnel, whatever phase the bring-up is in —
     * through the native cancel, then tear down. A bring-up
     * blocked in any step wakes to a cancelled job / a stale
     * generation and aborts into teardown; it can never finish
     * into Connected after this call.
     */
    fun stop() {
        generation.incrementAndGet()
        inFlightJob?.let { WarpNativeCore.cancelJob(it) }
        teardown()
        stage = "stopped"
        stageLabel = ""
    }

    /**
     * The teardown proper (renamed in the 2172 fix, M-2: the
     * old name teardownLocked claimed a lock it never took —
     * the handle snapshot/clear below DOES synchronize on
     * [lock], and the rest is volatile state + native calls).
     * Also joins the monitor thread (bounded, M-7) so no
     * monitor outlives its session.
     */
    private fun teardown() {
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
        val monitor = monitorThread
        monitorThread = null
        if (monitor != null && monitor !== Thread.currentThread()) {
            runCatching {
                monitor.interrupt()
                monitor.join(MONITOR_JOIN_MS)
            }
        }
        synchronized(lock) {
            if (inFlightJob == job) inFlightJob = null
        }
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
            "probeTopReason" to topProbeReason(),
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
    fun dataProbe(): Map<String, Any> = dataProbe(DATA_PROBE_TOTAL_MS)

    /**
     * Build 2172 fix3 (R3-1): the budgeted form — the
     * ladder passes its REMAINING aggregate budget, so the
     * proof consumes only the time left under the connect's
     * one deadline (still capped by its own 45 s ceiling).
     */
    fun dataProbe(budgetMs: Long): Map<String, Any> {
        val started = System.currentTimeMillis()
        val deadline = started +
            minOf(DATA_PROBE_TOTAL_MS, budgetMs.coerceAtLeast(1L))
        fun ms() = System.currentTimeMillis() - started
        val probedEndpoint = server
        val refusalsAtEntry = socksRefusals
        var lastFailureWasTimeout = false
        fun failureKind(e: Exception?): String = when {
            socksRefusals != refusalsAtEntry -> "REFUSAL"
            e is SocketTimeoutException || lastFailureWasTimeout -> "TIMEOUT"
            else -> "OTHER"
        }
        fun fail(reason: String, kind: String): Map<String, Any> {
            // Build 2172 fix (H-3): a post-connect data probe
            // that FAILS is the new driver's equivalent of the
            // retired driver's post-CONNECTED data-plane retry
            // line — the data plane is convicted dead, so the
            // stale flag is set (isConnected() then reads
            // false) until a later probe passes and clears it
            // (the success path below). The failure also feeds
            // the probe-reason ledger behind probeTopReason.
            if (running && connectedFlag) {
                if (!dataPlaneStale) {
                    log(
                        "data probe failed after CONNECTED — readiness " +
                            "withdrawn until the data plane re-proves",
                    )
                }
                dataPlaneStale = true
            }
            recordProbeReason(reason.substringBefore(" ["))
            return mapOf(
                "ok" to false,
                "detail" to reason,
                "ms" to ms(),
                "viaEngineValidation" to false,
                "viaCounterCorroboration" to false,
                "failureKind" to kind,
                "probedEndpoint" to probedEndpoint,
            )
        }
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
        // Build 2172 fix3 (R3-2): an optional TOTAL transfer
        // deadline (elapsedRealtime; 0 = none) threaded into
        // rawRequest — the judge passes the ladder deadline
        // so a slow-drip peer cannot overshoot it.
        deadlineMs: Long = 0L,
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
            ioTimeoutMs = probeIoTimeoutMs(),
            maxBody = maxBody,
            deadlineMs = deadlineMs,
        )
    }

    /** The per-request read budget for one probe transfer
     *  (build 2116, B5-9 — restored in the 2172 fix, it was
     *  lost in the first JNI port): ten times the endpoint
     *  RTT the scan measured for this run, bounded — a fixed
     *  budget is wrong in both directions (one dead endpoint
     *  eats the whole probe on a fast path; a slow path's
     *  honest transfers starve on a short one). Falls back
     *  to the standing budget before any RTT is known. */
    private fun probeIoTimeoutMs(): Int {
        val rtt = lastRttMs
        if (rtt <= 0) return PROBE_IO_TIMEOUT_MS
        return (rtt * 10).coerceIn(
            PROBE_IO_TIMEOUT_MIN_MS,
            PROBE_IO_TIMEOUT_MAX_MS,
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
        // Build 2172 fix3 (R3-2): an optional TOTAL transfer
        // deadline (elapsedRealtime; 0 = none). When set, the
        // effective per-read timeout is capped by the time
        // remaining and every read loop re-arms the socket
        // timeout against the deadline, so the WHOLE
        // transfer — not each read — is bounded by it.
        deadlineMs: Long = 0L,
    ): RawHttpResult {
        val effectiveIoTimeoutMs = if (deadlineMs > 0L) {
            val remainingMs = deadlineMs - SystemClock.elapsedRealtime()
            if (remainingMs <= 0L) {
                throw SocketTimeoutException(
                    "the probe exceeded its total transfer deadline",
                )
            }
            minOf(ioTimeoutMs.toLong(), remainingMs)
                .toInt().coerceAtLeast(1)
        } else {
            ioTimeoutMs
        }
        val socket = socksSocket(host, port, effectiveIoTimeoutMs)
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
            return readRawResponse(
                stream.getInputStream(), maxBody,
                deadlineMs = deadlineMs,
                socket = stream,
                ioTimeoutMs = effectiveIoTimeoutMs,
            )
        } finally {
            try {
                socket.close()
            } catch (_: Exception) {
            }
        }
    }

    /**
     * Build 2172 fix3 (R3-2): re-arms [socket]'s read
     * timeout against a TOTAL transfer deadline — called
     * before every read in the response readers below, so
     * no sequence of individually-in-time reads (a
     * slow-drip peer) can stretch one transfer past
     * [deadlineMs]. Throws once the deadline has passed.
     * A no-op when no deadline was threaded (deadlineMs 0).
     */
    private fun armTransferDeadline(
        socket: Socket?,
        ioTimeoutMs: Int,
        deadlineMs: Long,
    ) {
        if (deadlineMs <= 0L) return
        val remainingMs = deadlineMs - SystemClock.elapsedRealtime()
        if (remainingMs <= 0L) {
            throw SocketTimeoutException(
                "the probe exceeded its total transfer deadline",
            )
        }
        if (socket != null) {
            runCatching {
                socket.soTimeout = minOf(ioTimeoutMs.toLong(), remainingMs)
                    .toInt().coerceAtLeast(1)
            }
        }
    }

    private fun readRawResponse(
        input: InputStream,
        maxBody: Int,
        deadlineMs: Long = 0L,
        socket: Socket? = null,
        ioTimeoutMs: Int = 0,
    ): RawHttpResult {
        val headBytes = ByteArrayOutputStream()
        var matched = 0 // progress through the CRLFCRLF end mark
        while (headBytes.size() < RAW_HEADER_CAP) {
            armTransferDeadline(socket, ioTimeoutMs, deadlineMs)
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
            chunked -> readChunked(input, maxBody, deadlineMs, socket, ioTimeoutMs)
            contentLength >= 0 ->
                readN(
                    input, minOf(contentLength, maxBody.toLong()).toInt(),
                    deadlineMs, socket, ioTimeoutMs,
                )
            else -> readToEnd(input, maxBody, deadlineMs, socket, ioTimeoutMs)
        }
        return RawHttpResult(status, contentLength, body)
    }

    /** Up to [n] bytes (fewer only at end of stream). */
    private fun readN(
        input: InputStream,
        n: Int,
        deadlineMs: Long = 0L,
        socket: Socket? = null,
        ioTimeoutMs: Int = 0,
    ): ByteArray {
        if (n <= 0) return ByteArray(0)
        val buf = ByteArrayOutputStream(n)
        val chunk = ByteArray(8192)
        var left = n
        while (left > 0) {
            armTransferDeadline(socket, ioTimeoutMs, deadlineMs)
            val read = input.read(chunk, 0, minOf(chunk.size, left))
            if (read < 0) break
            buf.write(chunk, 0, read)
            left -= read
        }
        return buf.toByteArray()
    }

    /** To end of stream, capped at [maxBody] bytes. */
    private fun readToEnd(
        input: InputStream,
        maxBody: Int,
        deadlineMs: Long = 0L,
        socket: Socket? = null,
        ioTimeoutMs: Int = 0,
    ): ByteArray {
        val buf = ByteArrayOutputStream()
        val chunk = ByteArray(8192)
        while (buf.size() <= maxBody) {
            val want = minOf(chunk.size, maxBody + 1 - buf.size())
            if (want <= 0) break
            armTransferDeadline(socket, ioTimeoutMs, deadlineMs)
            val read = input.read(chunk, 0, want)
            if (read < 0) break
            buf.write(chunk, 0, read)
        }
        return buf.toByteArray()
    }

    /** One CRLF-terminated line (the CR is stripped). */
    private fun readChunkLine(
        input: InputStream,
        deadlineMs: Long = 0L,
        socket: Socket? = null,
        ioTimeoutMs: Int = 0,
    ): String {
        val buf = ByteArrayOutputStream()
        while (buf.size() < RAW_HEADER_CAP) {
            armTransferDeadline(socket, ioTimeoutMs, deadlineMs)
            val b = input.read()
            if (b < 0 || b == 0x0A) break
            if (b != 0x0D) buf.write(b)
        }
        return buf.toByteArray().toString(Charsets.ISO_8859_1)
    }

    /** A chunked body, stored up to [maxBody] bytes (the
     *  stream is still walked to the terminal chunk, so the
     *  framing stays honest for the caller's length check). */
    private fun readChunked(
        input: InputStream,
        maxBody: Int,
        deadlineMs: Long = 0L,
        socket: Socket? = null,
        ioTimeoutMs: Int = 0,
    ): ByteArray {
        val buf = ByteArrayOutputStream()
        while (true) {
            val size = readChunkLine(input, deadlineMs, socket, ioTimeoutMs)
                .split(';').first().trim().toIntOrNull(16)
                ?: throw IOException(
                    "the answer through the tunnel was malformed",
                )
            if (size == 0) {
                while (
                    readChunkLine(input, deadlineMs, socket, ioTimeoutMs)
                        .isNotEmpty()
                ) {
                    // Trailer lines are discarded.
                }
                break
            }
            var left = size
            while (left > 0) {
                val data = readN(
                    input, minOf(left, 8192), deadlineMs, socket, ioTimeoutMs,
                )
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
            readN(input, 2, deadlineMs, socket, ioTimeoutMs) // the CRLF after each chunk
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

        // Build 2116 (B5-9): the probe's RTT-scaled read
        // budget bounds — 10× the measured RTT, never below
        // 7.5 s (a fresh gateway's first transfers are slow
        // beyond the scan's RTT) and never above 25 s (one
        // dead endpoint must not eat the probe).
        private const val PROBE_IO_TIMEOUT_MIN_MS = 7_500
        private const val PROBE_IO_TIMEOUT_MAX_MS = 25_000

        // Build 2172 fix (M-7): the monitor thread is joined
        // on teardown, bounded so a wedged poll can never
        // stall a stop.
        private const val MONITOR_JOIN_MS = 2_000L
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

        // Build 2172 fix2 (NB-5): the aggregate bring-up
        // budget's candidate cap and per-candidate judge
        // allowance (two probe requests at the 25 s probe
        // ceiling, PROBE_IO_TIMEOUT_MAX_MS).
        private const val BRINGUP_CANDIDATE_ATTEMPTS = 3L
        private const val JUDGE_BUDGET_MS = 50_000L

        // Build 2172 fix3 (R3-1): the maximum number of
        // proof phases in one ladder walk (one per rung —
        // h3/h2/wg; gool and wg-protocol walks have one)
        // and the trace walk's own budget; both feed the
        // ladder-level aggregate (see ladderBudgetMs: worst
        // case 870 s for one whole connect).
        private const val MAX_PROOF_PHASES = 3L
        private const val WARP_PROOF_BUDGET_MS = 30_000L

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
