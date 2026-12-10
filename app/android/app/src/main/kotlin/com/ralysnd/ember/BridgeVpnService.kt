package com.ralysnd.ember

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Log
import io.nekohasekai.libbox.RoutePrefix
import io.nekohasekai.libbox.RoutePrefixIterator
import io.nekohasekai.libbox.StringIterator
import io.nekohasekai.libbox.TunOptions
import org.json.JSONObject
import java.io.File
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
        const val EXTRA_CONFIG_JSON = "config_json"
        const val EXTRA_NAME = "name"
        const val EXTRA_KIND = "kind"
        const val EXTRA_KILL_SWITCH = "kill_switch"
        const val EXTRA_INCLUDE_PACKAGES = "include_packages"
        const val EXTRA_EXCLUDE_PACKAGES = "exclude_packages"
        const val STATE_FILE = "bridge_state.json"
        const val STALE_SNAPSHOT_MS = 30_000L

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
            context.startService(intent)
        }

        private fun workDir(context: Context) = context.filesDir

        /**
         * The main process's view of the published snapshot —
         * the map shape MainActivity's bridgeState channel
         * returns. A missing or unreadable file reads as the
         * stopped defaults; a stale live claim is demoted
         * to stopped (Psiphon pattern, build 2073).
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
                )
            }
            return try {
                val json = JSONObject(raw)
                val running = json.optBoolean("running", false)
                val ready = json.optBoolean("ready", false)
                val publishedAt = json.optLong("publishedAtMs", 0L)
                val stale = running &&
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
                    "killSwitchHeld" to json.optBoolean("killSwitchHeld", false),
                )
            } catch (_: Exception) {
                parsePublishedState(null)
            }
        }

        fun clearStalePublishedState(context: Context): Boolean {
            return try {
                val file = File(workDir(context), STATE_FILE)
                if (!file.isFile) return false
                val json = JSONObject(file.readText())
                val claimsLive = json.optBoolean("running", false) ||
                    json.optBoolean("ready", false)
                val publishedAtMs = json.optLong("publishedAtMs", 0L)
                if (claimsLive &&
                    System.currentTimeMillis() - publishedAtMs > STALE_SNAPSHOT_MS
                ) {
                    file.delete()
                } else {
                    false
                }
            } catch (_: Throwable) {
                false
            }
        }
    }

    /** The shape of this service's TUN — MTU + per-app fingerprint (F5 pattern). */
    private data class BridgeTunShape(
        val mtu: Int,
        val appsFingerprint: Int,
    )

    private var heldTun: ParcelFileDescriptor? = null
    private var sessionTunShape: BridgeTunShape? = null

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
    private var core: BridgeCore? = null
    private val starting = AtomicBoolean(false)

    private val platformInterface by lazy {
        BridgePlatformInterface(
            context = this,
            openTun = { options -> openTun(options) },
            protectFd = { fd -> protect(fd) },
        )
    }

    private val coreListener = object : BridgeCore.Listener {
        override fun onTrafficProven(up: Long, down: Long) {
            trafficProven = true
            ready = true
            upBytes = up
            downBytes = down
            stage = "connected"
            publishState()
            updateNotification()
        }

        override fun onTrafficTotals(up: Long, down: Long) {
            upBytes = up
            downBytes = down
            publishState()
        }

        override fun onServiceStopRequested() {
            stopBridge()
        }

        override fun onFatalError(message: String) {
            error = message
            stage = "error"
            publishState()
            updateNotification()
        }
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
            ACTION_STOP -> stopBridge()
        }
        return START_STICKY
    }

    override fun onRevoke() {
        // The system tore the interface down; the held dup is
        // dead with it — close it and release the claim.
        closeHeldTun()
        killSwitchHeld = false
        EngineClaim.release(this, EngineClaim.BRIDGE)
        stopBridge()
        super.onRevoke()
    }

    override fun onDestroy() {
        try {
            core?.close()
        } catch (_: Exception) {
        }
        core = null
        closeHeldTun()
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
                val created = BridgeCore(this, platformInterface, coreListener)
                core = created
                created.start(configJson)
                // libbox accepted the config; the TUN inbound
                // calls openTun on its own thread. Proof comes
                // via onTrafficProven, never from this return.
                stage = "waiting-proof"
                publishState()
            } catch (e: Exception) {
                Log.e(TAG, "bridge start failed", e)
                CrashLog.append(this, "BridgeVpnService.start", e)
                error = e.message ?: "libbox start failed"
                stage = "error"
                publishState()
                updateNotification()
                stopBridge()
            } finally {
                starting.set(false)
            }
        }.apply { name = "bridge-start" }.start()
    }

    private fun stopBridge() {
        if (!running && core == null && !killSwitchHeld) {
            stopSelf()
            return
        }
        running = false
        ready = false
        trafficProven = false
        try {
            core?.stop()
        } catch (e: Exception) {
            Log.w(TAG, "bridge core stop failed", e)
        }
        try {
            core?.close()
        } catch (_: Exception) {
        }
        core = null
        // Kill-switch hold (2127 H4 shape): the core is gone
        // but the held dup keeps the interface up with no
        // reader — a blackhole, never a leak direct.
        if (sessionKillSwitch && heldTun != null) {
            killSwitchHeld = true
            stage = "kill-switch-held"
            publishState()
            updateNotification()
            EngineClaim.release(this, EngineClaim.BRIDGE)
            stopForeground(STOP_FOREGROUND_DETACH)
            return
        }
        closeHeldTun()
        sessionTunShape = null
        killSwitchHeld = false
        stage = ""
        error = ""
        publishState()
        EngineClaim.release(this, EngineClaim.BRIDGE)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun closeHeldTun() {
        try {
            heldTun?.close()
        } catch (_: Exception) {
        }
        heldTun = null
    }

    // -- OpenTun (called by libbox on its Go thread) ----------------------------

    /**
     * Establishes the VpnService TUN from libbox's TunOptions
     * and hands libbox a dup of the fd. The shape check is
     * F5's: an unchanged shape reuses the held interface —
     * the TUN never goes away on that path. The interface's
     * own ParcelFileDescriptor is kept as heldTun (the
     * kill-switch anchor and the next reuse's source); the
     * raw fd returned here is libbox's to own — the SFA
     * shape (detachFd), one fd per start, process-lifetime.
     */
    private fun openTun(options: TunOptions): Int {
        if (prepare(this) != null) {
            throw Exception("no VPN permission")
        }
        val mtu = options.mtu.coerceIn(1280, 1500)
        val fingerprint = tunAppsFingerprint(options)
        val newShape = BridgeTunShape(mtu, fingerprint)
        val held = heldTun
        if (CoreService.tunReuseOnReconnect(this) && held != null &&
            sessionTunShape == newShape
        ) {
            Log.i(TAG, "reusing the held TUN (unchanged shape)")
            CrashLog.breadcrumb(this, "bridge:tun-reused-on-reconnect")
            killSwitchHeld = false
            return ParcelFileDescriptor.dup(held.fileDescriptor).detachFd()
        }
        val builder = Builder()
            .setSession(getString(R.string.app_name))
            .setMtu(mtu)
        drainPrefixes(options.inet4Address).forEach { prefix ->
            builder.addAddress(prefix.address(), prefix.prefix())
        }
        drainPrefixes(options.inet6Address).forEach { prefix ->
            builder.addAddress(prefix.address(), prefix.prefix())
        }
        drainPrefixes(options.inet4RouteAddress).forEach { prefix ->
            builder.addRoute(prefix.address(), prefix.prefix())
        }
        drainPrefixes(options.inet6RouteAddress).forEach { prefix ->
            builder.addRoute(prefix.address(), prefix.prefix())
        }
        val dnsMode = try {
            options.dnsMode?.value
        } catch (_: Exception) {
            null
        }
        if (dnsMode == io.nekohasekai.libbox.Libbox.DNSModeHijack ||
            dnsMode == io.nekohasekai.libbox.Libbox.DNSModeNative
        ) {
            drainStrings(options.dnsServerAddress).forEach { server ->
                builder.addDnsServer(server)
            }
        }
        drainStrings(options.includePackage).forEach { pkg ->
            try {
                builder.addAllowedApplication(pkg)
            } catch (e: Exception) {
                Log.w(TAG, "cannot allow $pkg", e)
            }
        }
        drainStrings(options.excludePackage).forEach { pkg ->
            try {
                builder.addDisallowedApplication(pkg)
            } catch (e: Exception) {
                Log.w(TAG, "cannot disallow $pkg", e)
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            builder.setMetered(false)
        }
        val tun = builder.establish() ?: throw Exception("VpnService establish() returned null")
        closeHeldTun()
        killSwitchHeld = false
        heldTun = ParcelFileDescriptor.dup(tun.fileDescriptor)
        sessionTunShape = newShape
        // detachFd transfers the fd to libbox (SFA shape); the
        // held dup above keeps the interface alive.
        return tun.detachFd()
    }

    private fun tunAppsFingerprint(options: TunOptions): Int {
        val include = drainStrings(options.includePackage).sorted().joinToString(",")
        val exclude = drainStrings(options.excludePackage).sorted().joinToString(",")
        return listOf(include, exclude).hashCode()
    }

    /** gobind iterators are plain hasNext/next interfaces — drain them to lists. */
    private fun drainStrings(iterator: StringIterator): List<String> {
        val out = mutableListOf<String>()
        while (iterator.hasNext()) out.add(iterator.next())
        return out
    }

    private fun drainPrefixes(iterator: RoutePrefixIterator): List<RoutePrefix> {
        val out = mutableListOf<RoutePrefix>()
        while (iterator.hasNext()) out.add(iterator.next())
        return out
    }

    // -- State publication (Psiphon pattern) -------------------------------------

    private val statePublishLock = Any()

    private fun publishState() {
        try {
            synchronized(statePublishLock) {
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
                    .put("publishedAtMs", System.currentTimeMillis())
                AtomicFile.writeText(File(filesDir, STATE_FILE), json.toString())
            }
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
