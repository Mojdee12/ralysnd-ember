package com.ralysnd.ember

import android.content.Context
import android.content.Intent
import android.util.Log
import IPtProxy.Controller
import IPtProxy.IPtProxy
import IPtProxy.OnTransportEvents
import java.io.File
import java.net.ServerSocket
import java.util.concurrent.ConcurrentLinkedDeque
import net.freehaven.tor.control.RawEventListener
import org.json.JSONArray
import org.json.JSONObject
import org.torproject.jni.TorService

/**
 * The Tor engine (build 2172, mode 9, DEFAULT OFF — the face
 * does not exist until the owner enables it in Settings).
 *
 * Shape (plan §3, Orbot-proven): Guardian Project's
 * tor-android 0.4.9.18.1 AAR provides [TorService] (tor
 * 0.4.9.18 in-process via JNI — nothing is exec'd, so the
 * Android 10+ W^X rule is satisfied by construction), and
 * IPtProxy 5.9.0 (shaded go->tg, see
 * engine-provenance/tor/README.md) provides the pluggable
 * transports in-process. Tor runs in its OWN process
 * (:tor, [TorHostService]) per the Psiphon/Lantern/UR
 * gomobile-isolation precedent; all main-process interaction
 * is file-based (request.json in, state.json out), exactly
 * like PsiphonVpnService's published state file.
 *
 * Verified TorService contract (javap on the shipped AAR's
 * classes.jar; recorded in build2172-tor-progress.md):
 *  - torrc lives at TorService.getTorrc(context)
 *    (= getDir("TorService")/torrc); the service's command
 *    line fixes DataDirectory to that dir's data/ child,
 *    CacheDirectory to cacheDir/TorService, control to a
 *    unix ControlSocket in the data dir, and
 *    CookieAuthentication to 0 for that socket. A torrc
 *    DataDirectory/CookieAuthentication line cannot override
 *    command-line values — the torrc below states them for
 *    the TCP ControlPort listener and for the record.
 *  - The defaults-torrc the service writes each start puts
 *    SOCKSPort at 9050 (or auto); OUR torrc SocksPort line
 *    overrides it, so the SOCKS port is the dynamic loopback
 *    port allocated per start in [TorCore.start].
 *  - Control from inside the :tor process uses the service's
 *    own already-authenticated TorControlConnection
 *    (getTorControlConnection()): SETEVENTS STATUS_CLIENT,
 *    GETINFO status/bootstrap-phase, SIGNAL SHUTDOWN.
 *
 * Honesty: this side reports bootstrap PROGRESS and the
 * SOCKS port only. "Connected" is decided on the Dart side
 * and requires PROGRESS=100 AND a proven through-tunnel
 * transfer (plan §3.4) — never bootstrap alone.
 *
 * Privacy (plan §3.5): bridge lines are SECRETS. They are
 * carried in request.json (app-private, backup-excluded —
 * noBackupFilesDir) and in the generated torrc (TorService's
 * app-private dir, excluded in backup_rules.xml), never in
 * the state file, never in CrashLog, never in the log ring
 * beyond tor's own notice lines (which the Dart side
 * redacts before display; the ring here is bounded and
 * local-only).
 */

/** The generated torrc (plan §3.2, research §7.5). The Dart
 * mirror (lib/tor/tor_torrc.dart buildTorrc) produces the
 * same lines for the same inputs; both are contract-tested. */
object TorTorrc {
    fun build(
        dataDir: String,
        socksPort: Int,
        controlPort: Int,
        dnsPort: Int,
        cookieAuthFile: String,
        pidFile: String,
        geoipFile: String?,
        transport: String,
        pluginPorts: Map<String, Int>,
        bridgeLines: List<String>,
    ): String {
        val b = StringBuilder()
        b.append("# Ember Tor engine torrc — generated per start (build 2172)\n")
        b.append("DataDirectory $dataDir\n")
        b.append("SocksPort 127.0.0.1:$socksPort\n")
        b.append("ControlPort 127.0.0.1:$controlPort\n")
        b.append("CookieAuthentication 1\n")
        b.append("CookieAuthFile $cookieAuthFile\n")
        b.append("PidFile $pidFile\n")
        b.append("ClientOnly 1\n")
        b.append("DormantCanceledByStartup 1\n")
        b.append("AvoidDiskWrites 1\n")
        b.append("Log notice stdout\n")
        if (!geoipFile.isNullOrEmpty()) {
            b.append("GeoIPFile $geoipFile\n")
        }
        // No GeoIPv6File line, ever: geoip6 is not shipped
        // (plan §3.6, trim record in engine-provenance/tor).
        b.append("DNSPort 127.0.0.1:$dnsPort\n")
        b.append("AutomapHostsOnResolve 1\n")
        b.append("AutomapHostsSuffixes .onion\n")
        if (transport != "direct" && bridgeLines.isNotEmpty()) {
            b.append("UseBridges 1\n")
            val plugins = bridgeLines.map { pluginName(transportOf(it)) }.distinct()
            for (plugin in plugins) {
                val port = pluginPorts[plugin] ?: 0
                if (port > 0) {
                    b.append("ClientTransportPlugin $plugin socks5 127.0.0.1:$port\n")
                }
            }
            for (line in bridgeLines) {
                b.append("Bridge $line\n")
            }
        }
        return b.toString()
    }

    /** The transport token of a bridge line, normalised to
     * the fallback-order vocabulary (meek_lite groups under
     * meek; the plugin name stays meek_lite). */
    fun transportOf(line: String): String {
        val first = line.trim().split(Regex("\\s+")).firstOrNull()
            ?.lowercase() ?: ""
        return when (first) {
            "meek_lite", "meek-azure" -> "meek"
            else -> first
        }
    }

    fun pluginName(transport: String): String =
        if (transport == "meek") "meek_lite" else transport

    /** The IPtProxy transport constant for a plugin name. */
    fun iptProxyTransport(plugin: String): String = when (plugin) {
        "obfs4" -> IPtProxy.Obfs4
        "snowflake" -> IPtProxy.Snowflake
        "webtunnel" -> IPtProxy.Webtunnel
        "meek_lite" -> IPtProxy.MeekLite
        else -> plugin
    }
}

/**
 * Build 2172 fix (M-5): the Kotlin-side log redactor — the
 * FIRST layer (the Dart redactTorLogLine stays as the second).
 * Tor NOTICE/WARN/ERR text routinely names the chosen guard
 * (IPv4/IPv6 literal) and relay fingerprints (40-hex); plan
 * §3.5 forbids guard/relay identifiers in any persisted or
 * displayed log, and state.json is on disk. Every line that
 * enters the host's ring passes through here BEFORE it can
 * reach state.json.
 */
object TorLogRedact {
    private val IPV4 = Regex("""\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b""")

    // Build 2172 fix2 (NB-8): the IPv6 pattern is tightened
    // so an HH:MM:SS timestamp (three 1–2-digit groups, e.g.
    // tor's own "12:34:56.789" log prefix) is NOT masked.
    // A candidate matches only with a shape a timestamp
    // cannot have — one of:
    //  (a) a "::" compression (timestamps never double a
    //      colon),
    //  (b) at least FOUR colon-separated groups (a timestamp
    //      has exactly three),
    //  (c) a 3–4-hex-digit group among the groups (timestamp
    //      fields are at most 2 digits).
    // Fixture lines (pinned in build2172_fix_test):
    //   "Nov 12 12:34:56.789 [notice] Bootstrapped 100%" —
    //       the timestamp SURVIVES masking;
    //   "guard [2001:db8:85a3::8a2e:370:7334]:443" — masked.
    private val IPV6 = Regex(
        """\b(?:[0-9a-fA-F]{1,4}:){3,}[0-9a-fA-F]{1,4}\b""" +
            """|\b[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4})*::(?:[0-9a-fA-F]{0,4}:)*[0-9a-fA-F]{0,4}\b""" +
            """|\b(?:[0-9a-fA-F]{1,4}:){1,}[0-9a-fA-F]{3,4}(?::[0-9a-fA-F]{1,4})*\b""",
    )
    private val FINGERPRINT = Regex("""\b[0-9a-fA-F]{40}\b""")

    fun mask(line: String): String =
        line
            .replace(FINGERPRINT, "[fingerprint]")
            .replace(IPV4, "[address]")
            .replace(IPV6, "[address]")
}

/**
 * Build 2172 fix2 (NB-2/NB-9): the Tor death-gate decision,
 * as a PURE function so the whole table is pinnable: given
 * only (marker present?, heartbeat age) it decides whether
 * a new start may proceed or must wait for the previous
 * host's confirmed death. The table:
 *   marker absent                     -> PROCEED
 *   marker present, age null (torn)   -> PROCEED (no live
 *                                        heartbeat = stale)
 *   marker present, age >= FRESH_MS   -> PROCEED (stale:
 *                                        host gone/wedged)
 *   marker present, age <  FRESH_MS   -> WAIT (host alive)
 * The bounded wait + refusal live in TorCore.passDeathGate;
 * state.json plays NO part in any row.
 */
object TorDeathGate {
    /** A heartbeat younger than this means the host lives
     *  (its heartbeat ticks every ~2 s). */
    const val FRESH_MS = 10_000L

    /** How long a start waits for a live host's marker to
     *  disappear before the start is refused. */
    const val WAIT_MS = 15_000L

    enum class Decision { PROCEED, WAIT }

    fun decide(markerPresent: Boolean, heartbeatAgeMs: Long?): Decision = when {
        !markerPresent -> Decision.PROCEED
        heartbeatAgeMs == null -> Decision.PROCEED
        heartbeatAgeMs >= FRESH_MS -> Decision.PROCEED
        else -> Decision.WAIT
    }
}

/** Main-process facade: writes the start request, starts /
 * stops the :tor host service, reads its published state. */
object TorCore {
    private const val TAG = "TorCore"

    /** TCP-only engine (research §3.5): the Dart controller
     * declares the same fact (TorController.carriesUdp). */
    const val CARRIES_UDP = false

    fun dir(context: Context): File =
        File(context.noBackupFilesDir, "tor").apply { mkdirs() }

    fun requestFile(context: Context): File = File(dir(context), "request.json")

    fun stateFile(context: Context): File = File(dir(context), "state.json")

    private fun freePort(): Int = ServerSocket(0).use { it.localPort }

    /** Extracts the AAR's geoip (kept in the trim) to the
     * path GeoipUtils expects (filesDir/geoip) on first run.
     * GeoipUtils.overwriteGeoIPFiles is NOT used: it also
     * copies geoip6, which the trimmed AAR does not carry.
     * Returns the file, or null when the resource is absent
     * (x86_64 start path — tor then runs without GeoIP). */
    private fun ensureGeoip(context: Context): File? {
        val out = File(context.filesDir, "geoip")
        if (out.exists() && out.length() > 0) return out
        val id = context.resources.getIdentifier(
            "geoip", "raw", context.packageName,
        )
        if (id == 0) return null
        return try {
            context.resources.openRawResource(id).use { input ->
                out.outputStream().use { input.copyTo(it) }
            }
            if (out.length() > 0) out else null
        } catch (e: Exception) {
            Log.w(TAG, "geoip extract failed: ${e.message}")
            null
        }
    }

    /**
     * Queues a Tor start. [transport] is direct | webtunnel |
     * obfs4 | snowflake | meek | custom; [bridgeLines] are
     * the lines for this attempt (built-in or user-supplied —
     * never logged). Returns the state map shape torState
     * answers with, with running=true once the request is
     * written and the service start is issued. ABI honesty:
     * on an ABI without libtor.so the service cannot load
     * its native library and the state file will report the
     * failure the host publishes; a missing geoip resource
     * alone never blocks the start.
     */
    /** The named failure when a previous :tor instance does
     *  not confirm its death in time (B-3): the start is
     *  REFUSED with this error rather than racing the dying
     *  instance. */
    const val STOP_TIMEOUT_ERROR =
        "torStopTimeout: the previous Tor instance did not stop " +
            "in time; the start was refused rather than raced"

    // ── Host liveness marker (build 2172 fix2, NB-2/NB-9) ──
    //
    // The death-gate's ONLY evidence is now a marker file
    // the :tor HOST owns end-to-end: TorHostService writes
    // it in onCreate (its instance token + a heartbeat
    // timestamp), a heartbeat thread re-stamps it every
    // ~2 s from onCreate until onDestroy — independent of
    // the control connection, so a slow-starting host (the
    // up-to-30 s control wait publishes nothing) still reads
    // ALIVE — and onDestroy deletes it. It is NOT the
    // request file and NOT state.json: TorCore.stop()
    // deletes the request file on every stop (including the
    // Dart fallback walk's stop-between-attempts), which is
    // exactly how the first fix's gate was bypassed, and an
    // absent state.json proved nothing (a just-started host
    // deletes it and republishes only once its control
    // connection is up). stop() must NEVER delete the
    // marker — only the host's onDestroy does.

    /** The host-alive marker, beside request/state in the
     *  same noBackupFilesDir/tor/ directory. */
    fun markerFile(context: Context): File = File(dir(context), "host-alive.marker")

    /** Writes/refreshes the marker: "<token> <heartbeatMs>".
     *  Called ONLY by TorHostService (onCreate + heartbeat). */
    fun writeMarker(context: Context, token: String) {
        try {
            AtomicFile.writeText(
                markerFile(context),
                "$token ${System.currentTimeMillis()}",
            )
        } catch (_: Exception) {
        }
    }

    /** The marker's owning instance token, or null when
     *  the marker is absent or unparseable. (Build 2172
     *  fix3, R3-6: read for the owner-checked delete in
     *  [deleteMarkerIfOwned] — the gate itself still keys
     *  on presence + heartbeat age only.) */
    fun markerToken(context: Context): String? {
        val f = markerFile(context)
        if (!f.exists()) return null
        return try {
            f.readText().trim().split(Regex("\\s+"))
                .firstOrNull()?.ifEmpty { null }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Build 2172 fix3 (R3-6): deletes the marker ONLY when
     * it still carries [token] — the deleting instance must
     * own the file it removes. An unconditional delete
     * could remove a SUCCESSOR host's fresh marker (its
     * death-gate evidence) in a cross-process edge.
     * Returns whether the file was deleted.
     */
    fun deleteMarkerIfOwned(context: Context, token: String): Boolean {
        return try {
            if (token.isNotEmpty() && markerToken(context) == token) {
                markerFile(context).delete()
            } else {
                false
            }
        } catch (_: Exception) {
            false
        }
    }

    /** The marker's heartbeat age in ms, or null when the
     *  marker is absent or unparseable (both read as "no
     *  live heartbeat" by the gate). */
    fun markerHeartbeatAgeMs(context: Context): Long? {
        val f = markerFile(context)
        if (!f.exists()) return null
        return try {
            val stamp = f.readText().trim().split(Regex("\\s+"))
                .lastOrNull()?.toLongOrNull() ?: return null
            System.currentTimeMillis() - stamp
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Build 2172 fix2 (NB-2/NB-9): the death gate, keyed on
     * the host marker ONLY. Decision table (the pure
     * [TorDeathGate.decide]):
     *  - marker absent → proceed immediately;
     *  - marker present, heartbeat FRESH (<10 s) → wait for
     *    the marker to disappear, bounded ~15 s, then REFUSE
     *    (false — the caller answers STOP_TIMEOUT_ERROR and
     *    writes nothing);
     *  - marker present, heartbeat STALE (≥10 s — the host
     *    process is gone or wedged; its heartbeat thread
     *    ticks every ~2 s) → proceed (a hygiene stopService
     *    is issued for the wedged case).
     * Absent state.json is NEVER consulted — it is not death
     * evidence in any arm.
     */
    fun passDeathGate(context: Context): Boolean {
        val deadline = System.currentTimeMillis() + TorDeathGate.WAIT_MS
        while (true) {
            val present = markerFile(context).exists()
            val age = if (present) markerHeartbeatAgeMs(context) else null
            when (TorDeathGate.decide(present, age)) {
                TorDeathGate.Decision.PROCEED -> {
                    if (present) {
                        // Stale arm: a wedged host may still
                        // hold the service record — stop it
                        // for hygiene before the new start.
                        try {
                            context.stopService(
                                Intent(context, TorHostService::class.java),
                            )
                        } catch (_: Exception) {
                        }
                    }
                    return true
                }
                TorDeathGate.Decision.WAIT -> {
                    if (System.currentTimeMillis() >= deadline) return false
                    try {
                        Thread.sleep(100)
                    } catch (_: InterruptedException) {
                        return false
                    }
                }
            }
        }
    }

    fun start(
        context: Context,
        transport: String,
        bridgeLines: List<String>,
    ): Map<String, Any?> {
        // B-3 + NB-2: deterministic restart — stop the
        // previous instance and pass the MARKER death-gate
        // (passDeathGate) before writing the new request.
        // The gate keys on the host's own alive-marker, which
        // stop() does NOT delete, so it engages on EVERY
        // restart — including the Dart fallback walk's
        // stop-between-attempts, which deletes the request
        // file and bypassed the first fix's gate entirely.
        // On refusal the start fails honestly with
        // STOP_TIMEOUT_ERROR and nothing is written, so the
        // old session's torrc/bridges/ports can never be
        // silently inherited by the new attempt.
        stop(context, hard = false)
        if (!passDeathGate(context)) {
            return state(context) + mapOf(
                "running" to false,
                "phase" to "error",
                "error" to STOP_TIMEOUT_ERROR,
            )
        }
        stateFile(context).delete()
        val socksPort = freePort()
        val controlPort = freePort()
        val dnsPort = freePort()
        val geoip = ensureGeoip(context)
        val request = JSONObject()
            .put("transport", transport)
            .put("socksPort", socksPort)
            .put("controlPort", controlPort)
            .put("dnsPort", dnsPort)
            .put("geoipPath", geoip?.absolutePath ?: "")
            .put("bridges", JSONArray(bridgeLines))
            .put("startedMs", System.currentTimeMillis())
        AtomicFile.writeText(requestFile(context), request.toString())
        // A stale state from a previous run must not read as
        // this run's progress.
        stateFile(context).delete()
        val intent = Intent(context, TorHostService::class.java)
            .setAction(TorService.ACTION_START)
        context.startService(intent)
        CrashLog.breadcrumb(context, "tor:start:$transport")
        return state(context) + mapOf(
            "running" to true,
            "socksPort" to socksPort,
            "controlPort" to controlPort,
            "dnsPort" to dnsPort,
            "transport" to transport,
        )
    }

    /** Stops Tor: SIGNAL SHUTDOWN is attempted by the host
     * on its ACTION_STOP path; [hard] (a superseding start)
     * only stops the service. The state file is left to the
     * host's final publish; readers treat a stopped service
     * + old file as stopped via the request's absence. */
    fun stop(context: Context, hard: Boolean = false) {
        // Only signal a live service: startService on a
        // stopped service would CREATE it (starting tor)
        // just to stop it. The request file is the record
        // that a start was ever issued.
        val hadRequest = requestFile(context).exists()
        if (hadRequest) {
            try {
                val intent = Intent(context, TorHostService::class.java)
                    .setAction(TorService.ACTION_STOP)
                context.startService(intent)
            } catch (_: Exception) {
                // Service not running / not startable — the
                // stopService below is the operative call.
            }
        }
        try {
            context.stopService(Intent(context, TorHostService::class.java))
        } catch (_: Exception) {
        }
        requestFile(context).delete()
        if (hard) stateFile(context).delete()
        // NB-2: the host-alive marker is NEVER deleted here —
        // it is the death-gate's evidence and only the host's
        // own onDestroy may remove it. (Deleting it here is
        // what let a stop-then-start bypass the gate.)
        CrashLog.breadcrumb(context, "tor:stop")
    }

    /** The published state (the :tor host's state.json) plus
     * the live request facts. Missing file = stopped. */
    fun state(context: Context): Map<String, Any?> {
        val out = mutableMapOf<String, Any?>(
            "running" to false,
            "bootstrap" to 0,
            "socksPort" to 0,
            "controlPort" to 0,
            "dnsPort" to 0,
            "transport" to "direct",
            "phase" to "off",
            "error" to "",
            "log" to "",
            "carriesUdp" to CARRIES_UDP,
        )
        val req = try {
            val f = requestFile(context)
            if (f.exists()) JSONObject(f.readText()) else null
        } catch (_: Exception) {
            null
        }
        if (req != null) {
            out["running"] = true
            out["phase"] = "starting"
            out["socksPort"] = req.optInt("socksPort", 0)
            out["controlPort"] = req.optInt("controlPort", 0)
            out["dnsPort"] = req.optInt("dnsPort", 0)
            out["transport"] = req.optString("transport", "direct")
        }
        try {
            val f = stateFile(context)
            if (f.exists()) {
                val s = JSONObject(f.readText())
                out["bootstrap"] = s.optInt("bootstrap", 0)
                val socks = s.optInt("socksPort", 0)
                if (socks > 0) out["socksPort"] = socks
                out["phase"] = s.optString("phase", out["phase"] as String)
                out["error"] = s.optString("error", "")
                out["log"] = s.optString("log", "")
                if (s.optBoolean("stopped", false)) {
                    out["running"] = false
                    out["phase"] = "off"
                }
            }
        } catch (_: Exception) {
            // A torn read races the host's atomic write
            // rarely; the next poll reads the whole file.
        }
        return out
    }
}

/**
 * The :tor-process host: Guardian's TorService with the
 * IPtProxy transports started first and a bootstrap monitor
 * publishing state.json. Declared in the manifest with
 * android:process=":tor" (the Psiphon service shape, minus
 * the VPN permission — this service owns no TUN; the TUN is
 * XrayVpnService's SOCKS seam, raised by the Dart side).
 */
class TorHostService : TorService() {
    private var controller: Controller? = null
    private var monitor: Thread? = null
    private var heartbeat: Thread? = null
    private val logRing = ConcurrentLinkedDeque<String>()
    @Volatile private var bootstrap = 0
    @Volatile private var phase = "starting"
    @Volatile private var lastError = ""
    @Volatile private var stopped = false

    /** Build 2172 fix3 (R3-6): set FIRST in onDestroy —
     *  the heartbeat checks it before every stamp, so a
     *  heartbeat write already in flight when onDestroy
     *  runs can never resurrect the marker after the
     *  owner-checked delete. */
    @Volatile private var destroyed = false

    /** This instance's marker token (NB-2): written into
     *  the host-alive marker at onCreate and re-stamped by
     *  the heartbeat until onDestroy deletes the marker. */
    private var instanceToken: String = ""

    override fun onCreate() {
        // NB-2: the host-alive marker is written FIRST, in
        // onCreate, before any slow work — and the heartbeat
        // below keeps it fresh independently of the control
        // connection, so even a host still inside its
        // up-to-30 s control wait reads ALIVE to the gate.
        instanceToken = java.util.UUID.randomUUID().toString()
        TorCore.writeMarker(this, instanceToken)
        heartbeat = Thread {
            while (!stopped && !destroyed) {
                try {
                    Thread.sleep(2_000)
                } catch (_: InterruptedException) {
                    break
                }
                if (stopped) break
                // R3-6: re-check the destroyed flag
                // immediately before each stamp — a stamp
                // that lands after onDestroy's delete would
                // resurrect a marker whose heartbeat is
                // already dead.
                if (destroyed) break
                TorCore.writeMarker(this, instanceToken)
            }
        }.apply {
            isDaemon = true
            name = "tor-host-heartbeat"
            start()
        }
        // IPtProxy BEFORE tor: the transports' SOCKS
        // listeners must exist (with their real ports) before
        // the torrc that names them is written and tor starts.
        // A PT failure is recorded, not fatal to the service:
        // tor's own bootstrap failure for that transport is
        // the honest surface, and the Dart side falls back to
        // the next transport in the order.
        val pluginPorts = startTransports()
        writeTorrc(pluginPorts)
        super.onCreate()
        startMonitor()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == TorService.ACTION_STOP) {
            try {
                torControlConnection?.signal("SHUTDOWN")
            } catch (_: Exception) {
            }
            stopped = true
            publishState()
            // Build 2172 fix (H-5): release the EngineClaim.
            EngineClaim.release(this, EngineClaim.TOR)
            stopSelf()
            return START_NOT_STICKY
        }
        // Build 2172 fix (H-5): Tor joins the native
        // EngineClaim arbitration like every other
        // own-process engine — claim on start (a different
        // previous owner is displaced through its own stop
        // entry point; see EngineClaim.stopEngine's TOR arm,
        // which a claimant uses to stop US).
        EngineClaim.claim(this, EngineClaim.TOR)
        return super.onStartCommand(intent, flags, startId)
    }

    override fun onDestroy() {
        // R3-6: the destroyed flag goes up FIRST — every
        // heartbeat stamp checks it before writing, so no
        // in-flight tick can resurrect the marker after the
        // delete below.
        destroyed = true
        stopped = true
        phase = "off"
        // NB-2: onDestroy is the ONLY place the host-alive
        // marker is deleted — it is the gate's confirmed-
        // death signal. The heartbeat stops first so no tick
        // can resurrect the marker after this delete.
        // Build 2172 fix3 (R3-6): the delete is TOKEN-
        // CHECKED — it removes the file only when it still
        // carries THIS instance's token, never a successor
        // host's marker.
        try {
            heartbeat?.interrupt()
        } catch (_: Exception) {
        }
        heartbeat = null
        TorCore.deleteMarkerIfOwned(this, instanceToken)
        publishState()
        // H-5: release on stop/destroy (owner-checked, so a
        // displaced instance's late teardown never clears the
        // new owner's claim).
        EngineClaim.release(this, EngineClaim.TOR)
        try {
            monitor?.interrupt()
        } catch (_: Exception) {
        }
        stopTransports()
        super.onDestroy()
    }

    private fun request(): JSONObject? = try {
        val f = TorCore.requestFile(this)
        if (f.exists()) JSONObject(f.readText()) else null
    } catch (_: Exception) {
        null
    }

    private fun startTransports(): Map<String, Int> {
        val req = request() ?: return emptyMap()
        val transport = req.optString("transport", "direct")
        if (transport == "direct") return emptyMap()
        val bridges = req.optJSONArray("bridges") ?: return emptyMap()
        val lines = (0 until bridges.length()).map { bridges.optString(it) }
        val plugins = lines.map { TorTorrc.pluginName(TorTorrc.transportOf(it)) }
            .distinct()
        if (plugins.isEmpty()) return emptyMap()
        val stateDir = File(TorCore.dir(this), "iptproxy").apply { mkdirs() }
        val events = object : OnTransportEvents {
            override fun connected(name: String) {
                ring("pt connected: $name")
            }

            override fun error(name: String, e: Exception?) {
                ring("pt error: $name ${e?.message ?: ""}")
            }

            override fun stopped(name: String, e: Exception?) {
                ring("pt stopped: $name")
            }
        }
        val ctl = try {
            IPtProxy.newController(
                stateDir.absolutePath, false, false, "", events,
            )
        } catch (e: Throwable) {
            lastError = "IPtProxy controller failed: ${e.message}"
            Log.e("TorHostService", lastError)
            return emptyMap()
        }
        controller = ctl
        val ports = mutableMapOf<String, Int>()
        for (plugin in plugins) {
            try {
                // Second argument: the upstream-proxy string
                // (empty = none) — the shape other IPtProxy
                // consumers use (start(transport, "")).
                ctl.start(TorTorrc.iptProxyTransport(plugin), "")
                val port = ctl.port(TorTorrc.iptProxyTransport(plugin)).toInt()
                if (port > 0) ports[plugin] = port
                ring("pt started: $plugin port $port")
            } catch (e: Throwable) {
                lastError = "transport $plugin failed: ${e.message}"
                ring("pt start failed: $plugin ${e.message}")
            }
        }
        return ports
    }

    private fun stopTransports() {
        val ctl = controller ?: return
        controller = null
        for (plugin in listOf("obfs4", "snowflake", "webtunnel", "meek_lite")) {
            try {
                ctl.stop(TorTorrc.iptProxyTransport(plugin))
            } catch (_: Throwable) {
            }
        }
    }

    private fun writeTorrc(pluginPorts: Map<String, Int>) {
        val req = request() ?: return
        val torrc = TorService.getTorrc(this)
        val dataDir = File(torrc.parentFile, "data").apply { mkdirs() }
        val bridges = req.optJSONArray("bridges")
        val lines = if (bridges == null) {
            emptyList()
        } else {
            (0 until bridges.length()).map { bridges.optString(it) }
        }
        val text = TorTorrc.build(
            dataDir = dataDir.absolutePath,
            socksPort = req.optInt("socksPort", 0),
            controlPort = req.optInt("controlPort", 0),
            dnsPort = req.optInt("dnsPort", 0),
            cookieAuthFile = File(dataDir, "control_auth_cookie").absolutePath,
            pidFile = File(dataDir, "tor.pid").absolutePath,
            geoipFile = req.optString("geoipPath", "").ifEmpty { null },
            transport = req.optString("transport", "direct"),
            pluginPorts = pluginPorts,
            bridgeLines = lines,
        )
        torrc.writeText(text)
    }

    private fun ring(line: String) {
        // M-5: mask guard/relay identifiers BEFORE the line
        // enters the ring (and therefore state.json).
        val clean = TorLogRedact.mask(line).trim()
        if (clean.isEmpty()) return
        logRing.addLast(clean)
        while (logRing.size > 200) logRing.pollFirst()
    }

    private fun startMonitor() {
        monitor = Thread {
            // Wait for TorService's control thread to bring
            // the connection up (it watches for the
            // ControlSocket file itself, up to ~10 s).
            var conn = torControlConnection
            var waited = 0
            while (conn == null && !stopped && waited < 30_000) {
                try {
                    Thread.sleep(500)
                } catch (_: InterruptedException) {
                    return@Thread
                }
                waited += 500
                conn = torControlConnection
            }
            if (conn == null) {
                phase = "error"
                lastError = "tor control connection never came up"
                publishState()
                return@Thread
            }
            try {
                conn.addRawEventListener(RawEventListener { type, message ->
                    if (type == "STATUS_CLIENT" &&
                        message.contains("BOOTSTRAP")
                    ) {
                        val m = Regex("PROGRESS=(\\d{1,3})").find(message)
                        val v = m?.groupValues?.get(1)?.toIntOrNull()
                        if (v != null) {
                            bootstrap = v
                            phase = if (v >= 100) "bootstrapped" else "starting"
                            publishState()
                        }
                    } else if (type == "NOTICE" || type == "WARN" ||
                        type == "ERR"
                    ) {
                        ring("$type $message")
                    }
                })
                conn.setEvents(
                    listOf("STATUS_CLIENT", "NOTICE", "WARN", "ERR"),
                )
            } catch (e: Exception) {
                ring("control subscribe failed: ${e.message}")
            }
            // Poll GETINFO too: the event listener is the
            // fast path, the poll is the floor truth if an
            // event was missed before subscription. Early
            // polls can race the control thread's own
            // authenticate() (tor answers 514) — tolerate a
            // few failures; only a sustained failure means
            // the connection is gone.
            var failures = 0
            while (!stopped) {
                try {
                    Thread.sleep(2_000)
                } catch (_: InterruptedException) {
                    break
                }
                try {
                    val info = conn.getInfo("status/bootstrap-phase")
                    failures = 0
                    val m = Regex("PROGRESS=(\\d{1,3})").find(info ?: "")
                    val v = m?.groupValues?.get(1)?.toIntOrNull()
                    if (v != null && v != bootstrap) {
                        bootstrap = v
                        phase = if (v >= 100) "bootstrapped" else "starting"
                    }
                    val socks = socksPort
                    if (socks > 0) publishState(socks)
                    else publishState()
                } catch (_: Exception) {
                    if (++failures >= 5) break
                }
            }
        }.apply {
            isDaemon = true
            name = "tor-bootstrap-monitor"
            start()
        }
    }

    private fun publishState(socks: Int = -1) {
        try {
            val req = request()
            val state = JSONObject()
                .put("bootstrap", bootstrap)
                .put("phase", phase)
                // NB-8: lastError (e.g. IPtProxy failure text)
                // passes through the SAME redactor as ring()
                // lines before it enters state.json — it was
                // an unmasked channel into the file M-5
                // protects.
                .put("error", TorLogRedact.mask(lastError))
                .put("stopped", stopped)
                .put(
                    "socksPort",
                    if (socks > 0) socks else (req?.optInt("socksPort", 0) ?: 0),
                )
                .put("log", logRing.joinToString("\n"))
                .put("updatedMs", System.currentTimeMillis())
            AtomicFile.writeText(TorCore.stateFile(this), state.toString())
        } catch (_: Exception) {
        }
    }
}
