package com.ralysnd.ember

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.util.Log
import dalvik.system.DexClassLoader
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.lang.reflect.InvocationHandler
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Proxy
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Build 2181 (F9): the VpnService hosting the sing-box libbox
 * L3 bridge — TUN traffic forwarded at L3 directly to a
 * WireGuard or Tailscale endpoint (pre-match `route` action,
 * design §3.3 shape I). NO `bridge` outbound, NO `fd` field
 * in the config: the fd handoff exists only in libbox
 * (PlatformInterface.OpenTun → libbox dups the fd into
 * sing-tun; design §3.2).
 *
 * Own process (`:bridge`, see AndroidManifest): a libbox Go
 * runtime cannot share a process with Mozilla's Go runtime
 * — the same reason Psiphon and Lantern run in their own
 * processes. The main process talks to it by intent (start /
 * stop) and reads the published state file (bridgeState).
 *
 * Build 2182: libbox NO LONGER lives in the main dex.
 * The 2181 build shipped libbox.aar on the main classpath,
 * so the main dex's go.Seq was libbox's copy (loading
 * "box"), and Mozilla's core died at startup with an
 * UnsatisfiedLinkError in a static initializer — the app
 * opened on a black screen and closed, with no error.
 * The fix mirrors the Lantern plugin-dex pattern
 * (LanternVpnService): the libbox bindings ship as
 * assets/libbox-plugin.dex and Ember's bridge code
 * (BridgeCore, BridgePlatformInterface, BridgeEngine) as
 * assets/libbox-bridge.dex, both loaded ONLY here, in
 * the :bridge process, through a process-wide singleton
 * child-first DexClassLoader (BridgeHandle below). This
 * file — the only bridge class in the main dex — holds
 * NO libbox reference at all: no import, no type in any
 * signature, no string naming a libbox class except the
 * two asset filenames and the BridgeEngine class name
 * used for the reflective load. libbox.so ships under
 * jniLibs/arm64-v8a (arm64-only, as the 2181 APK was)
 * so the child loader's nativeLibraryDir search path
 * resolves it.
 *
 * FD handling copies F5's settled state machine from
 * CoreService.startTunnel: a held dup of the TUN fd plus a
 * shape fingerprint (MTU + per-app fingerprint). A restart
 * with an unchanged shape reuses the interface — the TUN
 * never goes away, so nothing reroutes direct during the
 * reconnect. fds are never carried across services; one VPN
 * at a time (EngineClaim.BRIDGE).
 *
 * Kill-switch hold (F5 / 2127 H4 shape): on stop with the
 * switch on, the held dup stays open with no reader — the
 * interface exists but forwards nothing (blackhole) until
 * the next start or an explicit off.
 *
 * Proof honesty: `ready` (and the Dart shell's Connected)
 * requires a libbox traffic proof — uplinkTotal or
 * downlinkTotal > 0 from the command client — never mere
 * process start.
 */
class BridgeVpnService : VpnService() {

    companion object {
        const val TAG = "BridgeVpnService"
        const val ACTION_START = "com.ralysnd.ember.BRIDGE_START"
        const val ACTION_STOP = "com.ralysnd.ember.BRIDGE_STOP"
        private const val EXTRA_STOP_ORIGIN = "stopOrigin"
        const val EXTRA_CONFIG_JSON = "config_json"
        const val EXTRA_NAME = "name"
        const val EXTRA_KIND = "kind"
        const val EXTRA_KILL_SWITCH = "kill_switch"
        const val EXTRA_INCLUDE_PACKAGES = "include_packages"
        const val EXTRA_EXCLUDE_PACKAGES = "exclude_packages"
        const val STATE_FILE = "bridge_state.json"
        const val STALE_SNAPSHOT_MS = 30_000L

        /** Build 2191 (R2191-1 round 7): how often a
         *  running (or kill-switch-held) session
         *  republishes its snapshot unchanged — the
         *  Psiphon/Lantern/UR republish shape Bridge
         *  never had, so its snapshot age meant
         *  "idle", not "process gone", and a live
         *  hold aged out of its own snapshot in
         *  30 s. A third of the stale bound: two
         *  missed cycles still read fresh. */
        private const val REPUBLISH_MS = 10_000L

        private const val NOTIFICATION_ID = 7
        private const val CHANNEL_ID = "ember_bridge"

        /** The bridge TUN addresses — constants of the config (design §3.3 shape I). */
        const val TUN_ADDRESS_V4 = "172.19.0.1"
        const val TUN_PREFIX_V4 = 30
        const val TUN_ADDRESS_V6 = "fdfe:dcba:9876::1"
        const val TUN_PREFIX_V6 = 126
        const val TUN_DNS = "172.19.0.2"

        fun start(
            context: Context,
            configJson: String,
            name: String,
            kind: String,
            killSwitch: Boolean,
            includePackages: List<String>,
            excludePackages: List<String>,
        ) {
            val intent = Intent(context, BridgeVpnService::class.java)
                .setAction(ACTION_START)
                .putExtra(EXTRA_CONFIG_JSON, configJson)
                .putExtra(EXTRA_NAME, name)
                .putExtra(EXTRA_KIND, kind)
                .putExtra(EXTRA_KILL_SWITCH, killSwitch)
                .putStringArrayListExtra(
                    EXTRA_INCLUDE_PACKAGES,
                    ArrayList(includePackages),
                )
                .putStringArrayListExtra(
                    EXTRA_EXCLUDE_PACKAGES,
                    ArrayList(excludePackages),
                )
            context.startForegroundService(intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, BridgeVpnService::class.java)
                .setAction(ACTION_STOP)
                // Build 2190 (LC3-2): an app stop never
                // advances the Lab shade-stop sequence.
                .putExtra(EXTRA_STOP_ORIGIN, "app")
            context.startService(intent)
        }

        /**
         * Build 2183 (L1): whether a bridge start failure is a
         * STICKY init failure — a linkage failure in the
         * plugin boundary (go/Seq static init, a missing
         * native library). The plugin loader is process-wide
         * (BridgeHandle.sharedLoader), so the JVM caches the
         * failed init and a retry in this process fails
         * identically; only a fresh process recovers. Walks
         * the cause chain: a static-init failure arrives
         * wrapped (ExceptionInInitializerError over the
         * UnsatisfiedLinkError), and a reflective call wraps
         * it once more (InvocationTargetException).
         */
        internal fun isStickyBridgeInitFailure(e: Throwable): Boolean {
            var cur: Throwable? = e
            while (cur != null) {
                if (cur is UnsatisfiedLinkError ||
                    cur is NoClassDefFoundError ||
                    cur is ExceptionInInitializerError
                ) {
                    return true
                }
                cur = cur.cause
            }
            return false
        }

        private fun workDir(context: Context) = context.filesDir

        /**
         * The main process's view of the published snapshot —
         * the map shape MainActivity's bridgeState channel
         * returns. A missing or unreadable file reads as the
         * stopped defaults; a stale claim — running, ready,
         * trafficProven, or a kill-switch hold — is demoted
         * to stopped (Psiphon pattern, build 2073; M2: the
         * hold demotes too, because a hold file claims
         * running=false and the old running-gated staleness
         * could never catch it).
         */
        fun publishedState(context: Context): Map<String, Any?> {
            val file = File(workDir(context), STATE_FILE)
            if (!file.isFile) return parsePublishedState(null)
            return try {
                parsePublishedState(file.readText())
            } catch (_: Throwable) {
                parsePublishedState(null)
            }
        }

        fun parsePublishedState(raw: String?): Map<String, Any?> {
            if (raw.isNullOrBlank()) {
                return mapOf(
                    "available" to true,
                    "running" to false,
                    "ready" to false,
                    "trafficProven" to false,
                    "up" to 0L,
                    "down" to 0L,
                    "name" to "",
                    "kind" to "",
                    "stage" to "",
                    "error" to "",
                    "killSwitchHeld" to false,
                    "connectGen" to 0L,
                    // Build 2191 (R2191-1 round 7):
                    // identity + age for the Lab's
                    // per-probe snapshot judge.
                    "sinceMs" to 0L,
                    "publishedAtMs" to 0L,
                )
            }
            return try {
                val json = JSONObject(raw)
                val running = json.optBoolean("running", false)
                val ready = json.optBoolean("ready", false)
                val publishedAt = json.optLong("publishedAtMs", 0L)
                // Build 2182 (M2): staleness is purely the
                // snapshot's age — NOT gated on `running`.
                // The 2181 shape gated it on running, so a
                // published kill-switch hold (running=false,
                // killSwitchHeld=true) could never go stale
                // and the review's literal `&& !stale`
                // demotion was a no-op for exactly the file
                // M2 is about (verified firsthand: the hold
                // branch of stopBridge() publishes with
                // running=false). A hold is only valid while
                // the :bridge process is alive to own the TUN
                // dup; a snapshot older than
                // STALE_SNAPSHOT_MS is a dead process's
                // leavings, whatever it claims — including
                // the hold. Fail-safe direction: a LIVE hold
                // also ages out after 30 s (the service
                // publishes the hold once and never refreshes
                // it), so the map under-claims protection
                // rather than over-claiming it. The fuller
                // fix — a republish heartbeat while held
                // (Psiphon B10-1 shape) so a live hold stays
                // fresh — is carried as follow-up, not
                // smuggled into this fix.
                val stale =
                    System.currentTimeMillis() - publishedAt > STALE_SNAPSHOT_MS
                mapOf(
                    "available" to true,
                    "running" to (running && !stale),
                    "ready" to (ready && !stale),
                    "trafficProven" to (json.optBoolean("trafficProven", false) && !stale),
                    "up" to json.optLong("up", 0L),
                    "down" to json.optLong("down", 0L),
                    "name" to json.optString("name", ""),
                    "kind" to json.optString("kind", ""),
                    "stage" to json.optString("stage", ""),
                    "error" to json.optString("error", ""),
                    "killSwitchHeld" to (json.optBoolean("killSwitchHeld", false) && !stale),
                    "connectGen" to json.optLong("connectGen", 0L),
                    "sinceMs" to json.optLong("sinceMs", 0L),
                    "publishedAtMs" to publishedAt,
                )
            } catch (_: Exception) {
                parsePublishedState(null)
            }
        }

    }

    /** The shape of this service's TUN — MTU + per-app fingerprint (F5 pattern).
     *  Build 2182: the shape and the held fd live in
     *  BridgeEngine (plugin dex); this service only asks
     *  the handle whether a held TUN exists. */

    @Volatile
    private var running = false

    @Volatile
    private var ready = false

    @Volatile
    private var trafficProven = false

    @Volatile
    private var upBytes: Long = 0

    @Volatile
    private var downBytes: Long = 0

    @Volatile
    private var stage: String = ""

    @Volatile
    private var error: String = ""

    @Volatile
    private var killSwitchHeld = false

    private var sessionName: String = ""
    private var sessionKind: String = ""
    private var sessionKillSwitch: Boolean = false
    private var startedAtMs: Long = 0L
    /** Created on the first start, in the :bridge process
     *  only — never in the main process, never before a
     *  start. Null until then, so onDestroy/onRevoke on a
     *  never-started service touch no classloader. */
    private var bridgeHandle: BridgeHandle? = null
    private val starting = AtomicBoolean(false)

    // -- BridgeEngine listener events (via the Proxy below) ---------------------

    private fun onBridgeTrafficProven(up: Long, down: Long) {
        trafficProven = true
        ready = true
        upBytes = up
        downBytes = down
        stage = "connected"
        publishState()
        updateNotification()
    }

    private fun onBridgeTrafficTotals(up: Long, down: Long) {
        upBytes = up
        downBytes = down
        publishState()
    }

    private fun onBridgeServiceStopRequested() {
        stopBridge()
    }

    private fun onBridgeFatalError(message: String) {
        error = message
        stage = "error"
        publishState()
        updateNotification()
    }

    /**
     * The listener the plugin dex calls back on: a
     * java.lang.reflect.Proxy over the child-loaded
     * BridgeCore.Listener interface. Only primitives and
     * String cross the boundary, so no libbox type is
     * ever cast on this side. Built here (not in the
     * handle) so the handler can call the service's own
     * private methods.
     */
    private fun createListenerProxy(): Any {
        val loader = BridgeHandle.loaderFor(this)
        val iface = loader.loadClass(
            "com.ralysnd.ember.bridgeplugin.BridgeCore\$Listener",
        )
        return Proxy.newProxyInstance(
            loader,
            arrayOf(iface),
            InvocationHandler { proxy, method, args ->
                when (method.name) {
                    // Build 2183 (L2): the Object methods must
                    // not fall through to null — a null
                    // hashCode/equals breaks any map or set
                    // holding the listener, and a null toString
                    // breaks logging. Identity semantics: the
                    // proxy equals only itself.
                    "hashCode" ->
                        return@InvocationHandler System.identityHashCode(proxy)
                    "equals" ->
                        return@InvocationHandler (proxy === args?.getOrNull(0))
                    "toString" -> return@InvocationHandler (
                        "BridgeListenerProxy@" +
                            Integer.toHexString(System.identityHashCode(proxy))
                        )
                    "onTrafficProven" -> onBridgeTrafficProven(
                        (args?.getOrNull(0) as? Long) ?: 0L,
                        (args?.getOrNull(1) as? Long) ?: 0L,
                    )
                    "onTrafficTotals" -> onBridgeTrafficTotals(
                        (args?.getOrNull(0) as? Long) ?: 0L,
                        (args?.getOrNull(1) as? Long) ?: 0L,
                    )
                    "onServiceStopRequested" -> onBridgeServiceStopRequested()
                    "onFatalError" -> onBridgeFatalError(
                        (args?.getOrNull(0) as? String) ?: "",
                    )
                }
                null
            },
        )
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                val config = intent.getStringExtra(EXTRA_CONFIG_JSON).orEmpty()
                if (config.isBlank()) {
                    Log.w(TAG, "start with no config; ignoring")
                    return START_NOT_STICKY
                }
                sessionName = intent.getStringExtra(EXTRA_NAME).orEmpty()
                sessionKind = intent.getStringExtra(EXTRA_KIND).orEmpty()
                sessionKillSwitch = intent.getBooleanExtra(EXTRA_KILL_SWITCH, false)
                startBridge(config)
            }
            ACTION_STOP -> {
                // Build 2190 (LC3-2): a shade Disconnect
                // (no origin extra) during a DPI Lab run
                // advances the shared stop sequence Dart
                // watches — the stop lands, and the run
                // cancels honestly instead of recording
                // the post-stop network as verdicts.
                if (intent.getStringExtra(EXTRA_STOP_ORIGIN) == null) {
                    ConnectWidget.noteLabNotificationStop(this)
                }
                stopBridge()
            }
        }
        return START_STICKY
    }

    override fun onRevoke() {
        ConnectWidget.noteLabRevokeStop(this)
        // The system tore the interface down; the held dup is
        // dead with it — close it and release the claim.
        try {
            bridgeHandle?.closeHeldTun()
        } catch (_: Throwable) {
        }
        killSwitchHeld = false
        EngineClaim.release(this, EngineClaim.BRIDGE)
        stopBridge()
        super.onRevoke()
    }

    override fun onDestroy() {
        val handle = bridgeHandle
        bridgeHandle = null
        try {
            handle?.close()
        } catch (_: Throwable) {
        }
        try {
            handle?.closeHeldTun()
        } catch (_: Throwable) {
        }
        EngineClaim.release(this, EngineClaim.BRIDGE)
        super.onDestroy()
    }

    // -- Start / stop ----------------------------------------------------------

    private fun startBridge(configJson: String) {
        if (running || !starting.compareAndSet(false, true)) return
        EngineClaim.claim(this, EngineClaim.BRIDGE)
        startedAtMs = System.currentTimeMillis()
        running = true
        ready = false
        trafficProven = false
        error = ""
        stage = "starting"
        killSwitchHeld = false
        startForeground(NOTIFICATION_ID, notification())
        publishState()
        Thread {
            try {
                // Build 2182: the engine lives in the plugin
                // dexes — created (and its native library
                // bound) here, in the :bridge process only.
                // initialize() installs the dexes, asserts
                // go.Seq came from the child loader, and only
                // then is start() called.
                val handle = bridgeHandle ?: BridgeHandle(this).also {
                    bridgeHandle = it
                }
                handle.initialize(createListenerProxy())
                // Build 2182 (M3): a stop landing inside
                // initialize() must not resurrect the engine.
                // stopBridge() already ran: running is false
                // and the handle was stopped/closed (or kept
                // for a kill-switch hold). Do not start libbox
                // with running=false. close() here only nulls
                // the core — start() never ran, so there is
                // none — and it never touches the held TUN
                // dup. The field reference is dropped unless
                // a hold is using this handle.
                if (!running) {
                    try {
                        handle.close()
                    } catch (_: Throwable) {
                    }
                    if (bridgeHandle === handle && !killSwitchHeld) bridgeHandle = null
                    return@Thread
                }
                handle.start(
                    configJson,
                    CoreService.tunReuseOnReconnect(this),
                )
                // A stop can also land inside start() — after
                // the check above, before the engine exists
                // for stopBridge() to stop again. stopBridge()
                // already ran and will not revisit this handle,
                // so stop the just-started core here instead of
                // leaking a live engine with no field reference
                // (the pre-start check alone leaves this TOCTOU
                // open). Same hold guard: the held TUN dup
                // survives close() by design.
                if (!running) {
                    try {
                        handle.stop()
                    } catch (_: Throwable) {
                    }
                    try {
                        handle.close()
                    } catch (_: Throwable) {
                    }
                    if (bridgeHandle === handle && !killSwitchHeld) bridgeHandle = null
                    return@Thread
                }
                // libbox accepted the config; the TUN inbound
                // calls openTun on its own thread. Proof comes
                // via onTrafficProven, never from this return.
                // Build 2183 (M3): the guard and the publish
                // happen under statePublishLock, the same lock
                // stopBridge() clears `running` under — a stop
                // landing between the check above and this
                // publish must not overwrite stopBridge()'s
                // final snapshot with stage="waiting-proof".
                // (synchronized is re-entrant: publishState()
                // takes the same lock again below.)
                synchronized(statePublishLock) {
                    if (running) {
                        stage = "waiting-proof"
                        publishState()
                    }
                }
            } catch (e: Throwable) {
                // Throwable, not Exception: a linkage failure
                // at the plugin boundary is evidence, not
                // silence (2070 pattern) — the session must
                // land in stage=error, never hang on
                // "starting".
                Log.e(TAG, "bridge start failed", e)
                CrashLog.append(this, "BridgeVpnService.start", e)
                error = e.message ?: "libbox start failed"
                stage = "error"
                publishState()
                updateNotification()
                stopBridge()
                // Build 2183 (L1): a linkage/init failure is
                // STICKY — the plugin loader is process-wide
                // (BridgeHandle.sharedLoader), so a retry in
                // this process fails identically. Drop the
                // poisoned process so the next start builds a
                // fresh loader; the error is re-published
                // first (stopBridge clears the state below),
                // so it stays surfaced in the state file and
                // the diagnostics bundle, never silent. Never
                // while a kill-switch hold is live: killing
                // the process would close the held TUN dup and
                // drop the blackhole. A non-linkage failure
                // keeps the process — the engine may still be
                // startable, and a restart loop on a
                // deterministic config failure helps nobody.
                if (!killSwitchHeld && isStickyBridgeInitFailure(e)) {
                    stage = "error"
                    publishState()
                    CrashLog.breadcrumb(
                        this,
                        "bridge: poisoned-process exit after sticky init failure",
                    )
                    Process.killProcess(Process.myPid())
                }
            } finally {
                starting.set(false)
            }
        }.apply { name = "bridge-start" }.start()
    }

    private fun stopBridge() {
        if (!running && bridgeHandle == null && !killSwitchHeld) {
            stopSelf()
            return
        }
        // Build 2183 (M3): the flag clear happens under
        // statePublishLock, the same lock the start thread's
        // guarded waiting-proof publish takes (see
        // startBridge) — the two are one atomic pair with
        // the final publish below, so no interleaving can
        // leave a stale stage="waiting-proof" over the
        // stopped snapshot.
        synchronized(statePublishLock) {
            running = false
            ready = false
            trafficProven = false
        }
        val handle = bridgeHandle
        try {
            handle?.stop()
        } catch (e: Exception) {
            Log.w(TAG, "bridge core stop failed", e)
        }
        try {
            handle?.close()
        } catch (_: Exception) {
        }
        // Kill-switch hold (2127 H4 shape): the core is gone
        // but the held dup keeps the interface up with no
        // reader — a blackhole, never a leak direct.
        if (sessionKillSwitch && handle?.hasHeldTun() == true) {
            killSwitchHeld = true
            stage = "kill-switch-held"
            publishState()
            updateNotification()
            EngineClaim.release(this, EngineClaim.BRIDGE)
            stopForeground(STOP_FOREGROUND_DETACH)
            return
        }
        try {
            handle?.closeHeldTun()
        } catch (_: Exception) {
        }
        bridgeHandle = null
        killSwitchHeld = false
        synchronized(statePublishLock) {
            stage = ""
            error = ""
            publishState()
        }
        EngineClaim.release(this, EngineClaim.BRIDGE)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    // -- State publication (Psiphon pattern) -------------------------------------

    private val statePublishLock = Any()

    // Build 2191 (R2191-1 round 7): the republication
    // loop (Psiphon B10-1 shape). Armed by every publish
    // while running or held; stops itself at the first
    // firing that finds neither. The Handler lives in
    // the :bridge process, so a dead process takes the
    // loop with it — which is what makes the snapshot
    // age a death discriminator for the Lab.
    private val republishHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var republishArmed = false

    private val republishRunnable = object : Runnable {
        override fun run() {
            if (!running && !killSwitchHeld) {
                republishArmed = false
                return
            }
            publishState()
            republishHandler.postDelayed(this, REPUBLISH_MS)
        }
    }

    private fun armRepublish() {
        if (republishArmed) return
        republishArmed = true
        republishHandler.postDelayed(republishRunnable, REPUBLISH_MS)
    }

    // Build 2191 (R2191-1 round 8): reconnect
    // generation over ready transitions (the
    // Psiphon/Lantern/UR connected shape).
    private var connectGen = 0L
    private var lastPublishedReady = false

    private fun publishState() {
        try {
            synchronized(statePublishLock) {
                if (ready != lastPublishedReady) {
                    connectGen++
                    lastPublishedReady = ready
                }
                val json = JSONObject()
                    .put("running", running)
                    .put("ready", ready)
                    .put("trafficProven", trafficProven)
                    .put("up", upBytes)
                    .put("down", downBytes)
                    .put("name", sessionName)
                    .put("kind", sessionKind)
                    .put("sinceMs", startedAtMs)
                    .put("stage", stage)
                    .put("error", error)
                    .put("killSwitchHeld", killSwitchHeld)
                    .put("connectGen", connectGen)
                    .put("publishedAtMs", System.currentTimeMillis())
                AtomicFile.writeText(File(filesDir, STATE_FILE), json.toString())
            }
            if (running || killSwitchHeld) armRepublish()
        } catch (_: Throwable) {
            // Best-effort: the previous snapshot stays in place.
        }
    }

    // -- Foreground notification ---------------------------------------------------

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_bridge_channel),
            NotificationManager.IMPORTANCE_LOW,
        )
        manager.createNotificationChannel(channel)
    }

    private fun notification(): Notification {
        // Build 2181 (gate S1): notification text comes from resources,
        // the same pattern as CoreService — no hardcoded user-facing text.
        val text = when {
            killSwitchHeld -> getString(R.string.notification_kill_switch_held)
            error.isNotEmpty() -> error
            ready -> getString(R.string.notification_bridge_connected, sessionName)
            running -> getString(R.string.notification_bridge_connecting, sessionName)
            else -> getString(R.string.notification_bridge_channel)
        }
        val stopIntent = PendingIntent.getService(
            this,
            0,
            Intent(this, BridgeVpnService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_logo)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setOngoing(true)
            .addAction(0, getString(R.string.notification_stop), stopIntent)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        return builder.build()
    }

    private fun updateNotification() {
        try {
            getSystemService(NotificationManager::class.java)
                ?.notify(NOTIFICATION_ID, notification())
        } catch (_: Exception) {
        }
    }
}

/**
 * The reflective handle on the plugin dexes' BridgeEngine —
 * the main dex has no compile-time dependency on libbox or
 * on any bridge-plugin class (the Lantern shape, cf.
 * LanternVpnService.LanternBridge). All calls run on the
 * service's bridge-start thread or its stop path; the
 * engine's libbox calls can block on the network.
 *
 * The classloader is a PROCESS-WIDE SINGLETON (2130
 * lesson, Lantern): the :bridge process outlives service
 * instances, and Android allows a native library to be
 * loaded by only ONE classloader per process — a second
 * DexClassLoader over the same dexes would make go.Seq's
 * loadLibrary throw UnsatisfiedLinkError ("already opened
 * by ClassLoader…") for every later bridge operation.
 * The loader retains no service reference — the
 * DexClassLoader's parent is the app classloader.
 */
private class BridgeHandle(private val service: VpnService) {
    private var engine: Any? = null

    private fun classLoader(): ClassLoader = sharedClassLoader(service)

    companion object {
        @Volatile
        private var sharedLoader: ClassLoader? = null

        /** The process-wide plugin loader (see class doc). */
        fun loaderFor(service: VpnService): ClassLoader = sharedClassLoader(service)

        @Synchronized
        private fun sharedClassLoader(service: VpnService): ClassLoader {
            sharedLoader?.let { return it }
            val dir = service.getDir("libbox-code", Context.MODE_PRIVATE)
            val paths = mutableListOf<String>()
            for (asset in listOf("libbox-plugin.dex", "libbox-bridge.dex")) {
                val target = File(dir, asset)
                installDex(service, asset, target)
                paths += target.absolutePath
            }
            val created = ChildLoader(
                paths.joinToString(":"),
                service.getDir("libbox-opt", Context.MODE_PRIVATE).absolutePath,
                service.applicationInfo.nativeLibraryDir,
                service.classLoader,
            )
            sharedLoader = created
            return created
        }

        /** Copies one dex asset to app-private read-only storage
         *  (LML's install discipline, as in LanternBridge):
         *  tmp file, sync, rename, read-only. A byte-identical
         *  existing copy is kept. */
        private fun installDex(service: VpnService, asset: String, target: File) {
            val bytes = service.assets.open(asset).use { it.readBytes() }
            if (target.isFile && target.readBytes().contentEquals(bytes)) return
            val tmp = File(target.parentFile, "$asset.tmp")
            if (tmp.exists()) tmp.delete()
            FileOutputStream(tmp).use { output ->
                output.write(bytes)
                output.fd.sync()
            }
            if (target.exists()) target.delete()
            check(tmp.renameTo(target)) { "Cannot install libbox code" }
            if (target.canWrite()) target.setReadOnly()
        }
    }

    private fun invoke(name: String, types: Array<Class<*>>, vararg args: Any?): Any? {
        val target = engine ?: throw IllegalStateException("Bridge is not initialized")
        try {
            return target.javaClass.getMethod(name, *types).invoke(target, *args)
        } catch (e: InvocationTargetException) {
            val cause = e.cause
            if (cause is Exception) throw cause
            throw IllegalStateException("Bridge native operation failed", cause)
        }
    }

    /** Loads BridgeEngine and runs its initialize()
     *  (idempotent inside the engine: native bind +
     *  go.Seq loader self-check). The [listener] is the
     *  Proxy the service built over the child-loaded
     *  BridgeCore.Listener interface. */
    @Synchronized
    fun initialize(listener: Any) {
        if (engine == null) {
            val cls = classLoader().loadClass(
                "com.ralysnd.ember.bridgeplugin.BridgeEngine",
            )
            val listenerIface = classLoader().loadClass(
                "com.ralysnd.ember.bridgeplugin.BridgeCore\$Listener",
            )
            engine = cls.getConstructor(
                VpnService::class.java,
                String::class.java,
                listenerIface,
            ).newInstance(
                service,
                service.getString(R.string.app_name),
                listener,
            )
        }
        invoke("initialize", emptyArray())
    }

    fun start(configJson: String, tunReuse: Boolean) {
        invoke(
            "start",
            arrayOf(String::class.java, Boolean::class.java),
            configJson, tunReuse,
        )
    }

    fun stop() {
        invoke("stop", emptyArray())
    }

    /**
     * Closes the libbox core (command client + server).
     * Unlike LanternBridge.close(), this deliberately does
     * NOT drop the engine: the held TUN dup lives inside
     * the engine, and stopBridge() must still ask it
     * hasHeldTun() after the close (the 2181 order was
     * stop → close → hold check). The handle itself is
     * dropped by the service when the session is fully
     * over; a later start() on the same engine builds a
     * fresh BridgeCore.
     */
    fun close() {
        try {
            invoke("close", emptyArray())
        } catch (_: Throwable) {
            // Closing is best-effort; the process is the
            // core's container either way.
        }
    }

    fun hasHeldTun(): Boolean =
        try {
            invoke("hasHeldTun", emptyArray()) as? Boolean ?: false
        } catch (_: Throwable) {
            // Not initialized (or the engine died): no held
            // TUN to keep, so the hold branch must not run.
            false
        }

    fun isKillSwitchHeld(): Boolean =
        try {
            invoke("isKillSwitchHeld", emptyArray()) as? Boolean ?: false
        } catch (_: Throwable) {
            false
        }

    fun closeHeldTun() {
        try {
            invoke("closeHeldTun", emptyArray())
        } catch (_: Throwable) {
            // Best-effort; a dead engine holds no fd.
        }
    }

    /** Child-first for the plugin's own packages, so the
     *  bindings' go.* never resolves to the main dex's
     *  Mozilla copies (LML's ChildLoader, verbatim shape).
     *
     *  Build 2183 (L5): the prefix list is FIXED, not
     *  derived from the dex at build time — deriving it
     *  would need a codegen task parsing the plugin dexes,
     *  but the dexes are assembled AFTER Kotlin compiles
     *  (from the AARs), so the derivation would have to
     *  read the AARs' classes instead: a fragile build-time
     *  dependency for a set that is fixed by the
     *  gomobile/libbox packaging, not by app code. It
     *  changes only when the plugin packaging changes, and
     *  that is exactly what scripts/check-2182-gomobile.sh
     *  gates (class counts, plus the recorded AAR sha256
     *  since 2183) — a packaging change fails the gate
     *  before this list can silently go stale. */
    private class ChildLoader(
        dexPath: String,
        optimizedDirectory: String,
        librarySearchPath: String?,
        parent: ClassLoader,
    ) : DexClassLoader(dexPath, optimizedDirectory, librarySearchPath, parent) {
        override fun loadClass(name: String, resolve: Boolean): Class<*> {
            if (name.startsWith("go.") || name.startsWith("io.nekohasekai.libbox.") ||
                name.startsWith("com.ralysnd.ember.bridgeplugin.")
            ) {
                findLoadedClass(name)?.let {
                    if (resolve) resolveClass(it)
                    return it
                }
                try {
                    val found = findClass(name)
                    if (resolve) resolveClass(found)
                    return found
                } catch (_: ClassNotFoundException) {
                    // Fall through to the parent.
                }
            }
            return super.loadClass(name, resolve)
        }
    }
}
