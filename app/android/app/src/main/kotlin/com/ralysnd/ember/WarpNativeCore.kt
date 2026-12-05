package com.ralysnd.ember

import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetSocketAddress
import java.net.Socket

/**
 * Build 2172: ported from Freeport's `NativeWarpCore.kt`
 * (io.github.mhammaddawudi.freeport.core.NativeWarpCore,
 * AGPL-3.0 — see engine-provenance/warp/). The [WarpCore] seam
 * over the real `libwarp.so`, through the thin C shim in
 * `src/main/cpp/warp_jni.c`, recompiled with Ember's JNI class
 * name (this object).
 *
 * Every native call returns the core's JSON reply as a string.
 * Replies always carry `ok`; on failure they carry `error`,
 * which is passed through verbatim because the core's messages
 * are written for people.
 *
 * Ember's driver call sites are blocking (platform-channel
 * background threads), so where Freeport's driver suspends, this
 * port blocks: [runJob] polls with the same 40 ms -> 250 ms
 * backoff and frees the job in a finally block. The job is also
 * the cancellation channel: [stopTunnel] cancel+frees a running
 * tunnel job, and a scan/open job whose handle is freed answers
 * its next poll with ok=false.
 */

/** The shim's log sink: core stderr lines land here
 *  (warp_jni.c nativeCaptureLogs -> CoreLog.fromCore upstream).
 *  Build 2172 fix (L-2): the sink is PER SLOT — each slot
 *  registers its own ring under its id and the core's lines
 *  go to the slot whose bring-up is currently active
 *  ([activeSlot], set by the driver at every bring-up head),
 *  so cfwarp and masque bring-ups no longer overwrite one
 *  global sink and cross-contaminate each other's log tails. */
object WarpCoreLog {
    private val sinks =
        java.util.concurrent.ConcurrentHashMap<String, (String) -> Unit>()

    /**
     * Build 2172 fix2 (NB-7) + fix3 (NB-7, honest re-scope):
     * the routing key is a THREAD-LOCAL slot, set at every
     * WarpJniCore / WarpNativeCore entry point (bringUp head
     * via setSink, start / connectMasque / ensureIdentity /
     * identity open via [bindThread], and by MainActivity's
     * aetherEnsureIdentity handler for its call). That routes
     * lines emitted SYNCHRONOUSLY on a caller thread (e.g.
     * the library-load failure in [WarpNativeCore.loaded]).
     *
     * It does NOT — and in this architecture CANNOT — route
     * the core's own log lines per slot. Evidence (fix3
     * investigation, build2172-fix3-progress.md): the core
     * logs via env_logger to the process stderr; warp_jni.c
     * redirects that ONE stream into ONE pipe and spawns ONE
     * native pump thread (g_log_thread / pump_core_log,
     * started at most once per process) which attaches to
     * the JVM and calls [fromCore] with the raw line. There
     * is a single libwarp instance in the process — both
     * slots are handles/jobs inside it — and its log lines
     * carry no slot, identity or job tag the shim could key
     * on. The pump thread is native-owned and never runs a
     * Kotlin entry point, so no [bindThread] can ever reach
     * it and its threadSlot is permanently null: pump lines
     * fall back to [activeSlot] (the most recently
     * registered slot). Per-slot attribution of core lines
     * would require the core itself to tag lines per
     * identity/job — an upstream core change. Until then
     * NB-7 stays open at Low: the two slots' diagnostic log
     * tails can cross-contaminate. Do not claim otherwise.
     */
    private val threadSlot = ThreadLocal<String?>()

    /** The fallback when no thread slot is set — in
     *  practice the native log-pump thread, which belongs to
     *  no caller (see the NB-7 note above): the most
     *  recently registered slot. */
    @Volatile
    var activeSlot: String? = null

    fun setSink(slot: String, sink: (String) -> Unit) {
        sinks[slot] = sink
        activeSlot = slot
        threadSlot.set(slot)
    }

    /** Binds the CALLING thread's log routing to [slot]
     *  without touching the sink registry. */
    fun bindThread(slot: String) {
        threadSlot.set(slot)
    }

    @JvmStatic
    fun fromCore(line: String) {
        val slot = threadSlot.get() ?: activeSlot ?: return
        sinks[slot]?.invoke(line)
    }
}

object WarpNativeCore {

    fun applyEnvironment(settings: WarpRunSettings) {
        WarpPayloads.environment(settings).forEach { (name, value) -> setEnv(name, value) }
    }

    fun version(): String? {
        if (!loaded) return null
        return JSONObject(nativeVersion()).optString("version").ifEmpty { null }
    }

    fun openIdentity(
        path: String,
        transport: String,
        // Build 2172 fix3 (R3-1): a caller with an aggregate
        // (ladder) deadline passes its REMAINING budget; the
        // identity job then lives within both budgets.
        deadlineMs: Long = IDENTITY_DEADLINE_MS,
        onJobStarted: (Long) -> Unit = {},
    ): WarpResult<WarpIdentity> =
        runJob(
            nativeIdentityOpen(WarpPayloads.open(path, transport)),
            deadlineMs = deadlineMs.coerceIn(1L, IDENTITY_DEADLINE_MS),
            jobKind = "identity",
            onJobStarted = onJobStarted,
        ) { result ->
            val summary = result.getJSONObject("summary")
            WarpIdentity(
                handle = result.getLong("identity"),
                deviceId = summary.optString("device_id"),
                ipv4 = summary.optString("ipv4"),
                ipv6 = summary.optString("ipv6"),
                organization = summary.optString("organization"),
                assignedEndpoint = summary.optString("assigned_endpoint"),
            )
        }

    fun scan(
        identity: WarpIdentity,
        settings: WarpRunSettings,
        excluded: Set<String> = emptySet(),
        onRunnersUp: (List<WarpEndpoint>) -> Unit = {},
        onJobStarted: (Long) -> Unit = {},
        // Build 2172 fix3 (R3-1): the caller's aggregate
        // (ladder) remaining budget caps the scan budget —
        // the scan lives within BOTH budgets.
        budgetCapMs: Long = Long.MAX_VALUE,
    ): WarpResult<WarpEndpoint> {
        // A pinned peer skips the scan entirely, the same way
        // `--peer` does.
        WarpPayloads.parsePeer(settings.pinnedPeer)?.let { (host, port) ->
            return WarpResult.Ok(WarpEndpoint(host, port, rttMs = 0))
        }

        // Build 2172 fix2 (NB-5): ONE scan budget shared by
        // both passes — the ECH retry gets only the time the
        // first pass left over, its deadline shrinks
        // accordingly (before this fix each scanOnce took the
        // full scan-mode table, so a long first pass could
        // double the scan's cost). Build 2172 fix3 (R3-1):
        // that budget is additionally capped by the caller's
        // remaining LADDER budget.
        val scanBudgetMs =
            minOf(scanDeadlineMs(settings), budgetCapMs).coerceAtLeast(1L)
        val scanStartedMs = SystemClock.elapsedRealtime()
        val first = scanOnce(
            identity, echable(settings), excluded, onRunnersUp, onJobStarted,
            deadlineMs = scanBudgetMs,
        )
        // A network that blocks the ECH lookup should not cost
        // the whole protocol: go on without ECH, as the desktop
        // app does.
        return if (first is WarpResult.Err && first.message.contains(NO_ECH_KEY)) {
            echMissingAt = SystemClock.elapsedRealtime()
            val remainingMs =
                scanBudgetMs - (SystemClock.elapsedRealtime() - scanStartedMs)
            if (remainingMs <= 0L) {
                first
            } else {
                scanOnce(
                    identity,
                    settings.copy(fetchEch = false),
                    excluded,
                    onRunnersUp,
                    onJobStarted,
                    deadlineMs = remainingMs,
                )
            }
        } else {
            first
        }
    }

    /** The hard scan deadline for a run, by scan-mode wire
     *  string — the same table the Dart side bounds the
     *  MASQUE ladder with (aether_platform's
     *  masqueScanDeadlineMs: turbo 45 s / balanced 120 s /
     *  thorough 300 s); the remaining wire modes take the
     *  thorough bound. */
    fun scanDeadlineMs(settings: WarpRunSettings): Long = when (settings.scanMode) {
        "turbo", "swift" -> 45_000L
        "balanced", "smart" -> 120_000L
        else -> 300_000L
    }

    /** When the ECH key was last found missing; for a while ECH
     *  is not asked for. */
    @Volatile
    private var echMissingAt = 0L

    private fun echable(settings: WarpRunSettings): WarpRunSettings {
        val missing = echMissingAt != 0L &&
            SystemClock.elapsedRealtime() - echMissingAt < ECH_RETRY_MS
        return if (missing && settings.fetchEch) {
            settings.copy(fetchEch = false)
        } else {
            settings
        }
    }

    private fun scanOnce(
        identity: WarpIdentity,
        settings: WarpRunSettings,
        excluded: Set<String>,
        onRunnersUp: (List<WarpEndpoint>) -> Unit,
        onJobStarted: (Long) -> Unit = {},
        deadlineMs: Long = scanDeadlineMs(settings),
    ): WarpResult<WarpEndpoint> =
        runJob(
            nativeScanStart(identity.handle, WarpPayloads.scan(settings, excluded)),
            deadlineMs = deadlineMs,
            jobKind = "scan",
            onJobStarted = onJobStarted,
        ) { reply ->
            // Older cores send no `also`; the scan then simply
            // has no runners-up.
            reply.optJSONArray("also")?.let { also ->
                val others = (0 until also.length()).mapNotNull { index ->
                    also.optJSONObject(index)?.let(::endpointOf)
                }
                if (others.isNotEmpty()) onRunnersUp(others)
            }
            endpointOf(reply.getJSONObject("endpoint"))
        }

    private fun endpointOf(json: JSONObject): WarpEndpoint = WarpEndpoint(
        ip = json.getString("ip"),
        port = json.getInt("port"),
        rttMs = json.optLong("rtt_ms"),
    )

    fun startTunnel(
        identity: WarpIdentity,
        endpoint: WarpEndpoint,
        settings: WarpRunSettings,
    ): WarpResult<Long> {
        val reply = JSONObject(
            nativeTunnelStart(
                identity.handle,
                WarpPayloads.tunnel(endpoint, echable(settings)),
            ),
        )
        return if (!reply.optBoolean("ok")) {
            WarpResult.Err(
                reply.optString("error", "the core refused to start the tunnel"),
            )
        } else {
            WarpResult.Ok(reply.getLong("job"))
        }
    }

    fun attachTun(job: Long, fd: Int): Boolean =
        JSONObject(nativeAttachTun(job, fd)).optBoolean("ok")

    /** Gool (and only gool) rides this entry point: the step API
     *  has no way to express it. [WarpPayloads.coreArguments]
     *  assembles the CLI array, always with
     *  `--no-quick-reconnect`. */
    fun startManaged(settings: WarpRunSettings, configDir: String): WarpResult<Long> {
        val arguments = JSONArray(WarpPayloads.coreArguments(settings, configDir)).toString()
        val reply = JSONObject(nativeCoreStart(arguments))
        return if (!reply.optBoolean("ok")) {
            WarpResult.Err(reply.optString("error", "the core refused to start"))
        } else {
            WarpResult.Ok(reply.getLong("job"))
        }
    }

    /**
     * Null when the tunnel carries, else the failure line.
     * A granted CONNECT, not a listener: the core holds its
     * port from the start, and tun2socks pointed at a proxy
     * that cannot reach anything yet gives a tunnel that
     * reports success and carries nothing.
     */
    fun awaitProxyReady(job: Long, socksPort: Int, timeoutMs: Long): String? {
        val deadline = SystemClock.elapsedRealtime() + timeoutMs
        while (SystemClock.elapsedRealtime() < deadline) {
            val state = pollJob(job)
            if (state is WarpJobState.Done) {
                return state.detail.ifEmpty {
                    "the core exited before the tunnel came up"
                }
            }
            val remaining = (deadline - SystemClock.elapsedRealtime())
                .coerceAtLeast(1).toInt()
            if (WarpSocksProbe.carries(
                    socksPort,
                    timeoutMs = minOf(WarpSocksProbe.TIMEOUT_MS, remaining),
                )
            ) {
                return null
            }
            // Short: every poll here is time the person spends
            // watching the button, and a refused loopback
            // connect costs next to nothing.
            Thread.sleep(250)
        }
        return "the tunnel did not carry a connection within ${timeoutMs / 1000}s"
    }

    fun awaitProxyClosed(socksPort: Int, timeoutMs: Long): Boolean {
        val deadline = SystemClock.elapsedRealtime() + timeoutMs
        while (SystemClock.elapsedRealtime() < deadline) {
            val open = runCatching {
                Socket().use {
                    it.connect(InetSocketAddress("127.0.0.1", socksPort), 200)
                }
            }.isSuccess
            if (!open) return true
            Thread.sleep(200)
        }
        return false
    }

    fun carries(port: Int): Boolean = WarpSocksProbe.carries(port)

    fun stopTunnel(job: Long) {
        nativeJobCancel(job)
        nativeJobFree(job)
    }

    /** Cancels a running job WITHOUT freeing it (build 2172
     *  fix, B-2): a slot's stop() cancels whatever job is in
     *  flight — identity, scan or tunnel — through here; the
     *  job's owner (runJob's finally, or the tunnel teardown)
     *  still frees the handle exactly once. */
    fun cancelJob(job: Long) {
        runCatching { nativeJobCancel(job) }
    }

    fun pollJob(job: Long): WarpJobState {
        val reply = JSONObject(nativeJobPoll(job))
        return when {
            !reply.optBoolean("ok") ->
                WarpJobState.Done(false, reply.optString("error"))
            reply.optString("state") == "running" -> WarpJobState.Running
            else -> {
                val result = reply.optJSONObject("result") ?: JSONObject()
                WarpJobState.Done(
                    ok = result.optBoolean("ok"),
                    detail = result.optString("error")
                        .ifEmpty { result.optString("state") },
                )
            }
        }
    }

    fun closeIdentity(identity: WarpIdentity) {
        nativeIdentityFree(identity.handle)
    }

    /**
     * Takes the reply of a `*_start` call, polls the job it
     * names until it is done, frees it, and maps the result.
     *
     * The poll interval backs off from 40 ms to 250 ms:
     * identity and tunnel setup usually finish in well under a
     * second, while a thorough scan can run for a minute and
     * gains nothing from being asked more often.
     *
     * Build 2172 fix (B-1): the poll has a HARD DEADLINE,
     * [deadlineMs] per job type ([jobKind] names it in the
     * failure). Before this fix the loop exited only when the
     * core answered — a job that never completes (a stuck scan
     * on a hostile network, a core-side hang) looped forever
     * on the platform channel's worker thread and starved
     * every stop/state call queued behind it. On expiry the
     * job is cancelled and a failure returned; the finally
     * still frees the handle. [onJobStarted] hands the handle
     * to the caller the moment it exists (B-2: the owning slot
     * tracks it so stop() can cancel the in-flight job).
     */
    private fun <T> runJob(
        startReply: String,
        deadlineMs: Long,
        jobKind: String,
        onJobStarted: (Long) -> Unit = {},
        transform: (JSONObject) -> T,
    ): WarpResult<T> {
        val started = JSONObject(startReply)
        if (!started.optBoolean("ok")) {
            return WarpResult.Err(
                started.optString("error", "the core refused the request"),
            )
        }
        val id = started.getLong("job")
        onJobStarted(id)
        var interval = 40L
        val deadline = SystemClock.elapsedRealtime() + deadlineMs
        try {
            while (true) {
                val polled = JSONObject(nativeJobPoll(id))
                if (!polled.optBoolean("ok")) {
                    return WarpResult.Err(polled.optString("error"))
                }
                if (polled.optString("state") == "done") {
                    val result = polled.getJSONObject("result")
                    return if (result.optBoolean("ok")) {
                        WarpResult.Ok(transform(result))
                    } else {
                        WarpResult.Err(
                            result.optString("error", "the core reported a failure"),
                        )
                    }
                }
                if (SystemClock.elapsedRealtime() >= deadline) {
                    runCatching { nativeJobCancel(id) }
                    return WarpResult.Err(
                        "the $jobKind job did not finish within " +
                            "${deadlineMs / 1000}s and was cancelled",
                    )
                }
                Thread.sleep(interval)
                interval = (interval * 3 / 2).coerceAtMost(250)
            }
        } finally {
            // Freeing also cancels, so a caller that stops
            // waiting mid-scan stops the scan in the core
            // rather than leaving it probing.
            nativeJobFree(id)
        }
        // Unreachable: the loop above only exits by returning
        // (a stop frees the job, whose next poll answers
        // ok=false). Kept so the function's end is explicit.
        @Suppress("UNREACHABLE_CODE")
        return WarpResult.Err("the job ended without a result")
    }

    /** The identity job's hard deadline (B-1): identity_open
     *  is a registration round trip — a minute is generous;
     *  the tunnel/managed deadlines live with the driver's
     *  startup budgets (WarpJniCore's TUNNEL_STARTUP_MS /
     *  MANAGED_STARTUP_MS, enforced by awaitProxyReady). */
    const val IDENTITY_DEADLINE_MS = 60_000L

    // --- JNI -----------------------------------------------------
    // Each returns the JSON the C function returned, already
    // copied into a Java string and with the native buffer
    // released by the shim. This declaration set is locked 1:1
    // against libwarp_jni.so's exports by
    // engine-provenance/warp/check-jni-exports.sh.

    private external fun nativeVersion(): String
    private external fun nativeIdentityOpen(payload: String): String
    private external fun nativeIdentityFree(identity: Long): String
    private external fun nativeScanStart(identity: Long, payload: String): String
    private external fun nativeTunnelStart(identity: Long, payload: String): String
    private external fun nativeAttachTun(job: Long, fd: Int): String
    private external fun nativeJobPoll(job: Long): String
    private external fun nativeJobCancel(job: Long): String
    private external fun nativeJobFree(job: Long): String
    private external fun nativeCoreStart(argumentsJson: String): String
    private external fun nativeCaptureLogs(): String
    private external fun nativeSetEnv(name: String, value: String): String

    /** Makes the core talk at the level we want, and sends it
     *  to the log. */
    fun prepareLogging(level: String = "info") {
        runCatching {
            nativeSetEnv("WARP_LOG_LEVEL", level)
            nativeSetEnv("RUST_LOG", "info,warp=$level")
            nativeCaptureLogs()
        }
    }

    /** Sets one of the core's `WARP_*` switches for this process. */
    fun setEnv(name: String, value: String) {
        runCatching { nativeSetEnv(name, value) }
    }

    /** How the core says the ECH key could not be had
     *  (`tls::NO_ECH_KEY`). A substring of the core's own line
     *  ("ECH is on but there is no ECH key to offer") — the
     *  regression locks pin it that way. */
    const val NO_ECH_KEY = "there is no ECH key to offer"

    /** How long a network that hid the ECH key goes without
     *  asking again. */
    private const val ECH_RETRY_MS = 10 * 60_000L

    /**
     * Whether both `libwarp.so` and the JNI shim loaded.
     *
     * A failure here is the honest "core is missing" path (the
     * x86/x86_64 ABIs ship no libwarp.so): the start path fails
     * with the linker's own message rather than a hollow
     * success, and the reason goes into the log rather than
     * being swallowed — on a device it is nearly always a
     * missing ABI or a page-size mismatch.
     */
    val loaded: Boolean by lazy {
        runCatching {
            System.loadLibrary("warp")
            System.loadLibrary("warp_jni")
        }.onFailure { failure ->
            WarpCoreLog.fromCore(
                "[!] the warp core could not be loaded: ${failure.message}",
            )
        }.isSuccess
    }

    /** The load failure's text, for the start path's error. */
    val loadError: String? by lazy {
        runCatching {
            System.loadLibrary("warp")
            System.loadLibrary("warp_jni")
            null
        }.getOrElse { failure -> failure.message ?: failure.javaClass.simpleName }
    }
}
