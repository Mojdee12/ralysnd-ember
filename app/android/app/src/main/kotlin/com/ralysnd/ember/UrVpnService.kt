package com.ralysnd.ember

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.IpPrefix
import android.net.TrafficStats
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Log
import com.bringyour.sdk.ConnectLocation
import com.bringyour.sdk.ConnectLocationId
import com.bringyour.sdk.ConnectedProviderLocationChangeListener
import com.bringyour.sdk.DeviceLocal
import com.bringyour.sdk.IoLoop
import com.bringyour.sdk.IoLoopDoneCallback
import com.bringyour.sdk.NetworkSpace
import com.bringyour.sdk.NetworkSpaceUpdate
import com.bringyour.sdk.Sdk
import com.bringyour.sdk.Sub
import java.io.File
import java.net.InetAddress
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

/**
 * The URnetwork engine host (build 2156).
 *
 * Drives the URnetwork SDK (com.bringyour.sdk, vendor AAR
 * v2026.11.22, MPL-2.0) in-process: the SDK's DeviceLocal
 * API — Ember's VpnService establishes the TUN and hands
 * the SDK a DUPLICATE of its fd through Sdk.newIoLoop,
 * which pumps packets inside the core (the hev lesson: a
 * core may close the fd it is handed; the original stays
 * ours — it is also the kill-switch hold).
 *
 * The vendor AAR is shaded so its gomobile runtime
 * coexists with Ember's other Go cores: classes go/ ->
 * ur/, libgojni.so -> liburcore.so, and the six shared
 * Java_go_* JNI exports renamed to Java_ur_* with rebuilt
 * hash tables (the build-2007 Psiphon fix, re-applied —
 * build2156-progress.md). The vendor's ConnectViewController
 * is NEVER used: its Connect() forces ProvideModePublic
 * (the phone would become an exit for strangers). The
 * provide mode is pinned to None on the device AND the
 * local state before any connect.
 *
 * The service runs in its OWN process (:urnetwork,
 * manifest), mirroring the :lantern / :psiphon precedent:
 * two gomobile Go runtimes in one process are unsupported,
 * and Mozilla's already lives in the main process. All
 * main-process interaction is intent- and file-based: the
 * service publishes a JSON state snapshot to
 * filesDir/urnetwork/urnetwork_state.json on every change,
 * and MainActivity's ur* channels read it through
 * [UrStateStore.publishedState].
 *
 * Auth: no login UI. The Dart side exchanges the owner's
 * URnetwork API key (build 2154, SecretStore vault) for a
 * client JWT at the auth-client endpoint and caches it in
 * the vault; the JWT arrives here as a start-intent extra
 * and is held in memory only — never written to disk,
 * never logged. The service journal (service.log) carries
 * lifecycle lines: stages and location names only.
 *
 * Build 2158 (urnetwork-glue-delta-2026-11-28) aligns the
 * glue with the official client's shape: the TUN carries
 * the SDK's own MTU (never an Ember setting — the Xray
 * TUN MTU inheritance of 2156–2157 is removed), the
 * device is built with the official 64 MiB memory target,
 * the TUN's local addresses are assigned by the device,
 * the empty-DNS fallback is the SDK mask identity, the
 * capture routes exclude the official local scopes, and
 * ONE warm device lives in [UrDeviceHolder] for the
 * process — a disconnect clears its destination and
 * closes only the packet flow, and an unexpected packet
 * flow death earns one TUN rebuild on the same device
 * before the session is declared dead.
 *
 * Threading discipline (2158 post-review): the status
 * watch polls on its own thread, never on the worker the
 * rebuild is queued on; a death signal names its flow
 * generation and a stale one is ignored; start, stop,
 * fail and the rebuild serialize on one lock; and every
 * teardown path leaves the warm device with its
 * destination cleared.
 */
object UrStateStore {
    const val STATE_FILE = "urnetwork_state.json"

    /** A live-claiming snapshot older than this reads as
     *  stopped — the :urnetwork process is gone. */
    const val STALE_SNAPSHOT_MS = 120_000L

    private const val REPUBLISH_MS = 30_000L

    fun workDir(context: Context): File = File(context.filesDir, "urnetwork")

    @Volatile
    var running = false
        internal set(value) {
            field = value
            publish()
        }

    /** The SDK device's own connected verdict (its
     *  connected-provider list is non-empty), polled by
     *  the service — never a local guess. */
    @Volatile
    var connected = false
        internal set(value) {
            field = value
            publish()
        }

    @Volatile
    var killSwitchHeld = false
        internal set(value) {
            field = value
            publish()
        }

    /** idle | starting | up | error */
    @Volatile
    var stage: String = "idle"
        internal set(value) {
            field = value
            publish()
        }

    @Volatile
    var exitCity: String = ""
        internal set(value) {
            field = value
            publish()
        }

    @Volatile
    var exitCountry: String = ""
        internal set(value) {
            field = value
            publish()
        }

    @Volatile
    var exitCode: String = ""
        internal set(value) {
            field = value
            publish()
        }

    @Volatile
    var exitRegion: String = ""
        internal set(value) {
            field = value
            publish()
        }

    /** Providers in the device's connected window. */
    @Volatile
    var providers: Int = 0
        internal set(value) {
            field = value
            publish()
        }

    /** The location this session was asked for ("" name =
     *  Best Available), echoed for display. */
    @Volatile
    var reqName: String = ""
        internal set(value) {
            field = value
            publish()
        }

    @Volatile
    var reqCode: String = ""
        internal set(value) {
            field = value
            publish()
        }

    @Volatile
    var startedAtMs: Long = 0L
        internal set(value) {
            field = value
            publish()
        }

    @Volatile
    var serviceError: String? = null
        internal set(value) {
            field = value
            publish()
        }

    @Volatile
    private var baseTx = -1L

    @Volatile
    private var baseRx = -1L

    fun markTrafficBase() {
        val uid = android.os.Process.myUid()
        baseTx = TrafficStats.getUidTxBytes(uid)
        baseRx = TrafficStats.getUidRxBytes(uid)
    }

    /** Session traffic of this app's UID since the tunnel
     *  started (approximate) — the Lantern accounting,
     *  unchanged. */
    fun sessionTraffic(): Pair<Long, Long> {
        if (!running) return 0L to 0L
        val uid = android.os.Process.myUid()
        val tx = TrafficStats.getUidTxBytes(uid)
        val rx = TrafficStats.getUidRxBytes(uid)
        val up = if (tx < 0 || baseTx < 0) 0 else (tx - baseTx).coerceAtLeast(0)
        val down = if (rx < 0 || baseRx < 0) 0 else (rx - baseRx).coerceAtLeast(0)
        return up to down
    }

    // -- publishing (service process side) --

    @Volatile
    private var appContext: Context? = null

    private val publishLock = Any()

    private val republishHandler =
        android.os.Handler(android.os.Looper.getMainLooper())

    @Volatile
    private var republishArmed = false

    private val republishRunnable = object : Runnable {
        override fun run() {
            // Build 2191 (R2191-1 round 8):
            // republish while held too (Bridge
            // shape) — a live hold is baselined
            // by the Lab now and must not
            // age-stale at the 45 s threshold.
            if (!running && !killSwitchHeld) {
                republishArmed = false
                return
            }
            publish()
            republishHandler.postDelayed(this, REPUBLISH_MS)
        }
    }

    fun bindAppContext(context: Context) {
        appContext = context.applicationContext ?: context
    }

    private fun armRepublish() {
        if (republishArmed) return
        republishArmed = true
        republishHandler.postDelayed(republishRunnable, REPUBLISH_MS)
    }

    // Build 2191 (R2191-1 round 8): reconnect
    // generation — bumped on every connected
    // transition observed at publish, so an
    // internal reconnect/switch between two
    // Lab probes (connected flip-flop, sinceMs
    // unmoved) still moves the identity.
    private var connectGen = 0L
    private var lastPublishedConnected = false

    private fun publish() {
        try {
            val context = appContext ?: return
            synchronized(publishLock) {
                if (connected != lastPublishedConnected) {
                    connectGen++
                    lastPublishedConnected = connected
                }
                val traffic = sessionTraffic()
                val json = JSONObject()
                    .put("running", running)
                    .put("connected", connected)
                    .put("killSwitchHeld", killSwitchHeld)
                    .put("connectGen", connectGen)
                    .put("stage", stage)
                    .put("exitCity", exitCity)
                    .put("exitCountry", exitCountry)
                    .put("exitCode", exitCode)
                    .put("exitRegion", exitRegion)
                    .put("providers", providers)
                    .put("reqName", reqName)
                    .put("reqCode", reqCode)
                    .put("sinceMs", startedAtMs)
                    .put("up", traffic.first)
                    .put("down", traffic.second)
                    .apply {
                        serviceError?.let { put("error", it) }
                    }
                    .put("publishedAtMs", System.currentTimeMillis())
                AtomicFile.writeText(
                    File(workDir(context), STATE_FILE),
                    json.toString(),
                )
            }
            if (running || killSwitchHeld) armRepublish()
        } catch (_: Throwable) {
            // Best-effort: state publishing is evidence
            // plumbing, never behaviour.
        }
    }

    /** Forces a snapshot now (traffic counters move without
     *  a state change to trigger one). */
    fun republish() = publish()

    // -- reading (any process) --

    /**
     * The main process's view of the state above — the
     * published snapshot, in the map shape MainActivity's
     * urState channel returns. A missing, unreadable or
     * stale snapshot reads as the stopped defaults.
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

    internal fun parsePublishedState(
        text: String?,
        nowMs: Long = System.currentTimeMillis(),
    ): Map<String, Any?> {
        val defaults: Map<String, Any?> = mapOf(
            "running" to false,
            "connected" to false,
            "killSwitchHeld" to false,
            "connectGen" to 0L,
            "stage" to "idle",
            "exitCity" to "",
            "exitCountry" to "",
            "exitCode" to "",
            "exitRegion" to "",
            "providers" to 0,
            "reqName" to "",
            "reqCode" to "",
            "sinceMs" to 0L,
            "up" to 0L,
            "down" to 0L,
            "error" to null,
            // Build 2191 (R2191-1 round 7): see
            // LanternStateStore — snapshot age for
            // the Lab's per-probe judge.
            "publishedAtMs" to 0L,
        )
        if (text == null) return defaults
        return try {
            val json = JSONObject(text)
            val claimsLive = json.optBoolean("running", false) ||
                json.optBoolean("connected", false) ||
                json.optBoolean("killSwitchHeld", false)
            val publishedAtMs = json.optLong("publishedAtMs", 0L)
            if (claimsLive && nowMs - publishedAtMs > STALE_SNAPSHOT_MS) {
                return defaults + ("publishedAtMs" to publishedAtMs)
            }
            mapOf(
                "running" to json.optBoolean("running", false),
                "connected" to json.optBoolean("connected", false),
                "killSwitchHeld" to json.optBoolean("killSwitchHeld", false),
                "connectGen" to json.optLong("connectGen", 0L),
                "stage" to json.optString("stage", "idle"),
                "exitCity" to json.optString("exitCity", ""),
                "exitCountry" to json.optString("exitCountry", ""),
                "exitCode" to json.optString("exitCode", ""),
                "exitRegion" to json.optString("exitRegion", ""),
                "providers" to json.optInt("providers", 0),
                "reqName" to json.optString("reqName", ""),
                "reqCode" to json.optString("reqCode", ""),
                "sinceMs" to json.optLong("sinceMs", 0L),
                "up" to json.optLong("up", 0L),
                "down" to json.optLong("down", 0L),
                "error" to json.optString("error", "").ifEmpty { null },
                "publishedAtMs" to publishedAtMs,
            )
        } catch (_: Throwable) {
            defaults
        }
    }
}

/** The service's own journal: lifecycle lines (stages and
 *  location names only — never a credential) at
 *  filesDir/urnetwork/service.log, read by the engine's
 *  log page. Appends are best-effort and capped. */
object UrJournal {
    private const val FILE_NAME = "service.log"
    private const val MAX_BYTES = 256 * 1024

    private val lock = Any()
    private val format = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)

    fun log(context: Context, line: String) {
        try {
            synchronized(lock) {
                val dir = UrStateStore.workDir(context)
                dir.mkdirs()
                val file = File(dir, FILE_NAME)
                if (file.exists() && file.length() > MAX_BYTES) {
                    file.writeText("")
                }
                file.appendText("${format.format(Date())} $line\n")
            }
        } catch (_: Throwable) {
            // The journal is evidence plumbing, never behaviour.
        }
    }
}

/**
 * The warm SDK device (build 2158, glue-delta items 3+7):
 * ONE DeviceLocal per :urnetwork process, owned here
 * rather than by a service instance so it survives the
 * service's stop/start cycle while the process lives. The
 * platform session, the provider-performance history and
 * the name caches the official app keeps for its whole
 * life then survive our reconnects too, instead of every
 * connect paying a cold grid. The device is closed only
 * when the session it was built for is replaced (a
 * different client session is handed in); process death
 * reclaims it, as with every gomobile object.
 */
object UrDeviceHolder {
    @Volatile
    var space: NetworkSpace? = null

    @Volatile
    var device: DeviceLocal? = null

    /** The session the live device was built with — held
     *  in memory only: compared, never persisted, never
     *  logged. */
    @Volatile
    var sessionJwt: String = ""

    /** Kept reachable for the device's life: the SDK calls
     *  back into it when the connected window changes. */
    @Volatile
    var listener: ConnectedProviderLocationChangeListener? = null

    @Volatile
    var listenerSub: Sub? = null

    /** Closes the held device and its listener
     *  subscription. The caller is replacing the session;
     *  the packet flow must already be closed. */
    fun closeDevice() {
        runCatching { listenerSub?.close() }
        listenerSub = null
        listener = null
        runCatching { device?.close() }
        device = null
        space = null
        sessionJwt = ""
    }
}

class UrVpnService : VpnService() {

    private val worker = Executors.newSingleThreadExecutor()
    private val stopping = AtomicBoolean(false)

    /** The underlying-network watch, as in the other
     *  engines — the SDK re-dials per connection once the
     *  TUN points at a live network. */
    private val underlyingWatch =
        UnderlyingNetworkWatch(this, "UrVpnService") {
            CrashLog.breadcrumb(this, "urnetwork:underlying-network-changed")
        }

    /** Our half of the TUN: the io loop pumps a DUPLICATE;
     *  this original stays open for the session's life —
     *  and past an unexpected death when the kill switch
     *  holds it as a blackhole. */
    private var tunPfd: ParcelFileDescriptor? = null

    @Volatile
    private var ioLoop: IoLoop? = null

    /** Bumped before every io-loop close and at every new
     *  io loop (build 2158): a done callback from a flow we
     *  closed or replaced ourselves sees a stale generation
     *  and stays silent. */
    @Volatile
    private var ioLoopGeneration = 0

    /** Automatic TUN rebuilds already spent on this
     *  session (build 2158): one, then a death is real. */
    @Volatile
    private var sessionRebuilds = 0

    /** A rebuild claim (build 2158): the two death-signal
     *  sources (the pump callback on a Go thread, the
     *  watch poll) can fire for the same death at the same
     *  moment, so the claim is an atomic compare-and-set —
     *  exactly one signal queues the rebuild; the other
     *  returns instead of falling through to teardown. */
    private val rebuildPending = AtomicBoolean(false)

    @Volatile
    private var inKillSwitch = false

    /** Serializes the session state machine (build 2158,
     *  post-review): start, stop, fail and the rebuild run
     *  on different threads (main, the worker, Go callback
     *  threads) against the same TUN state and the same
     *  warm device; their critical sections hold this lock.
     *  The watch loop never holds it (it polls volatile
     *  state and posts work), so a stop can never deadlock
     *  behind a poll. Kotlin's synchronized is reentrant,
     *  so fail() inside a locked start is safe. */
    private val sessionLock = Any()

    override fun onCreate() {
        super.onCreate()
        UrStateStore.bindAppContext(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // The start net, same shape as the other engines' —
        // a Throwable escaping the guarded body is recorded
        // in crash.log and the service stops gracefully.
        return try {
            onStartCommandGuarded(intent)
        } catch (e: Throwable) {
            CrashLog.append(this, "UrVpnService.onStartCommand", e)
            stopSelf()
            START_NOT_STICKY
        }
    }

    private fun onStartCommandGuarded(intent: Intent?): Int {
        underlyingWatch.start()
        when (intent?.action) {
            ACTION_STOP -> {
                // Build 2190 (LC3-2): a shade Disconnect
                // (no origin extra) during a DPI Lab run
                // advances the shared stop sequence Dart
                // watches — the stop lands, and the run
                // cancels honestly instead of recording
                // the post-stop network as verdicts. App
                // and claim stops carry the origin extra.
                if (intent.getStringExtra(EXTRA_STOP_ORIGIN) == null) {
                    ConnectWidget.noteLabNotificationStop(this)
                }
                stopTunnel()
                EngineClaim.release(this, EngineClaim.URNETWORK)
                return START_NOT_STICKY
            }
            ACTION_START -> {
                EngineClaim.claim(this, EngineClaim.URNETWORK)
                startInForeground()
                if (UrStateStore.running) return START_STICKY
                stopping.set(false)
                val jwt = intent.getStringExtra(EXTRA_JWT) ?: ""
                val locationId = intent.getStringExtra(EXTRA_LOCATION_ID) ?: ""
                val locationName = intent.getStringExtra(EXTRA_LOCATION_NAME) ?: ""
                val locationCode = intent.getStringExtra(EXTRA_LOCATION_CODE) ?: ""
                inKillSwitch = intent.getBooleanExtra(EXTRA_KILL_SWITCH, false)
                // A fresh start over a kill-switch hold:
                // close the held TUN and clear the hold
                // before this start establishes its own.
                if (UrStateStore.killSwitchHeld) {
                    UrStateStore.killSwitchHeld = false
                    closeTun()
                }
                if (jwt.isEmpty()) {
                    UrStateStore.serviceError =
                        "No device session was handed to the engine."
                    UrJournal.log(this, "start refused: no session")
                    fail()
                    return START_NOT_STICKY
                }
                worker.execute {
                    try {
                        startTunnel(jwt, locationId, locationName, locationCode)
                    } catch (e: Throwable) {
                        CrashLog.append(this, "UrVpnService.startTunnel", e)
                        Log.e(TAG, "the URnetwork tunnel did not start", e)
                        if (UrStateStore.serviceError == null) {
                            UrStateStore.serviceError =
                                e.message ?: e.toString()
                        }
                        UrJournal.log(
                            this,
                            "start failed: ${e.message ?: e.toString()}",
                        )
                        fail()
                    }
                }
                return START_STICKY
            }
        }
        return START_NOT_STICKY
    }

    private fun startTunnel(
        jwt: String,
        locationId: String,
        locationName: String,
        locationCode: String,
    ) {
        synchronized(sessionLock) {
            UrStateStore.serviceError = null
            UrStateStore.stage = "starting"
            UrStateStore.reqName = locationName
            UrStateStore.reqCode = locationCode
            UrJournal.log(
                this,
                "start: ${if (locationId.isEmpty()) "best available" else locationName}",
            )

            val dev = ensureDevice(jwt)
            // PROVIDING OFF — the hard pin (class doc),
            // applied on every connect, warm device or
            // fresh: the device's live mode, before any
            // connect. The vendor view controllers are
            // never instantiated.
            dev.setProvideMode(Sdk.ProvideModeNone)
            // The kill switch: with it on, traffic must
            // stop rather than fall back to local routes.
            dev.setRouteLocal(!inKillSwitch)
            dev.setConnectLocation(
                connectLocation(locationId, locationName, locationCode),
            )

            sessionRebuilds = 0
            // running goes true BEFORE the packet flow
            // opens (build 2158, post-review): a pump that
            // dies inside openPacketFlow fires its done
            // callback while the start is still on this
            // thread, and onSessionDied reads running —
            // set afterwards, the death was discarded as
            // stale and the session zombied as "connected"
            // on provider count alone.
            UrStateStore.running = true
            UrStateStore.startedAtMs = System.currentTimeMillis()
            UrStateStore.markTrafficBase()
            if (!openPacketFlow(dev)) return

            UrJournal.log(this, "tunnel up; waiting for a provider")
            updateNotification()
            watchStatus(dev, ioLoopGeneration)
        }
    }

    /** The connect location: Best Available, or the picked
     *  country (the provider-locations row the Dart side
     *  chose). */
    private fun connectLocation(
        locationId: String,
        locationName: String,
        locationCode: String,
    ): ConnectLocation {
        return if (locationId.isEmpty()) {
            val id = ConnectLocationId()
            id.bestAvailable = true
            val loc = ConnectLocation()
            loc.connectLocationId = id
            loc
        } else {
            val loc = ConnectLocation()
            // Build 2157 (item 5, diagnosis 2026-11-27
            // Gap 2): the SDK selects through
            // ConnectLocationId — CountryLocationId is
            // display metadata only, and a null
            // ConnectLocationId is rejected as an invalid
            // connect location (silently, by
            // SetConnectLocation). The picked row's
            // location_id therefore goes into
            // ConnectLocationId.locationId; the country
            // fields stay as display metadata.
            val id = ConnectLocationId()
            id.locationId = Sdk.parseId(locationId)
            loc.connectLocationId = id
            loc.countryLocationId = Sdk.parseId(locationId)
            loc.countryCode = locationCode
            loc.country = locationName
            loc.name = locationName
            loc
        }
    }

    /**
     * The warm device for this start's session (glue-delta
     * item 3): the holder's device when it was built for
     * the same session, else a fresh one — closing the
     * previous device first, since a different session is
     * a different account shape to the grid. A fresh device
     * is built with the official client's memory target
     * (item 2): the target sizes the connect window's H3
     * carrier limit, the packet-pressure drop gate and the
     * transfer queue budgets, and the plain constructor's
     * platform default (24 MiB) starved all three where
     * the official 64 MiB does not.
     */
    private fun ensureDevice(jwt: String): DeviceLocal {
        val held = UrDeviceHolder.device
        if (held != null && UrDeviceHolder.sessionJwt == jwt) {
            UrJournal.log(this, "device: warm reuse")
            return held
        }
        if (held != null) {
            UrJournal.log(this, "device: the session changed; rebuilding")
            closePacketFlow()
            UrDeviceHolder.closeDevice()
        }

        // The production network space ("ur.network"/"main";
        // the migration host is what makes its API URLs
        // resolve — the getting-started contract).
        val storageDir = UrStateStore.workDir(this)
        storageDir.mkdirs()
        val manager = Sdk.newNetworkSpaceManager(storageDir.absolutePath)
        val key = Sdk.newNetworkSpaceKey("ur.network", "main")
        val space = manager.updateNetworkSpace(
            key,
            NetworkSpaceUpdate { values ->
                values.migrationHostName = "bringyour.com"
            },
        ) ?: throw IllegalStateException("The network space did not open.")
        space.api.setByJwt(jwt)

        // PROVIDING OFF — the hard pin (class doc): the
        // local state's persisted mode, before any connect.
        // The vendor view controllers are never instantiated.
        val localState = space.asyncLocalState.localState
        runCatching { localState.setProvideMode(Sdk.ProvideModeNone) }

        // The device instance id: minted once for the
        // install and reused — a fresh id every launch
        // would add a phantom device entry each time.
        val instanceId = loadOrMintInstanceId()

        val appVersion = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: ""
        } catch (_: Throwable) {
            ""
        }
        val dev = Sdk.newDeviceLocalWithMemoryTarget(
            space,
            jwt,
            "Ralysnd Ember (Android)",
            "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
            appVersion,
            instanceId,
            false,
            null,
            DEVICE_MEMORY_TARGET_BYTES,
        )
        val listener = ConnectedProviderLocationChangeListener {
            refreshExit(dev)
        }
        UrDeviceHolder.space = space
        UrDeviceHolder.device = dev
        UrDeviceHolder.sessionJwt = jwt
        UrDeviceHolder.listener = listener
        UrDeviceHolder.listenerSub =
            runCatching {
                dev.addConnectedProviderLocationChangeListener(listener)
            }.getOrNull()
        return dev
    }

    /**
     * Opens the packet flow on [dev]: reads the device's
     * DNS, builds the TUN (establishTun) and hands the SDK
     * a duplicate of its fd through a fresh io loop. On a
     * TUN failure the start has already failed via fail()
     * and this returns false.
     */
    private fun openPacketFlow(dev: DeviceLocal): Boolean {
        // DNS comes from the device object (its tunnel DNS
        // addresses); an entry equal to the bound TUN
        // address is dropped — Android locally terminates
        // those before the packet pump can hand them to the
        // device's resolver (the official client's filter).
        val localV4 = dev.tunnelLocalAddress()
        val localV6 = dev.tunnelLocalAddressIpv6()
        val dnsV4 = readStringList { dev.tunnelDnsAddressesIpv4() }
            .filter { it != localV4 }
        val dnsV6 = readStringList { dev.tunnelDnsAddressesIpv6() }
            .filter { it != localV6 }
        if (dnsV4.isEmpty()) {
            UrJournal.log(
                this,
                "device returned no IPv4 DNS; using the SDK mask address",
            )
        }
        if (!establishTun(dev, localV4, localV6, dnsV4, dnsV6)) return false

        // Hand the SDK a DUPLICATE of the TUN fd: the io
        // loop takes ownership of the detached duplicate;
        // the original stays ours (kill-switch hold).
        val pfd = tunPfd ?: throw IllegalStateException("The TUN did not establish.")
        val dup = pfd.dup()
        val ioFd = dup.detachFd()
        val generation = ++ioLoopGeneration
        ioLoop = Sdk.newIoLoop(dev, ioFd, IoLoopDoneCallback {
            // The packet pump ended. An end we did not ask
            // for, mid-session, is a death. (Our own closes
            // bump the generation first, so a stale callback
            // from a flow we closed or replaced stays
            // silent.)
            if (generation == ioLoopGeneration &&
                !stopping.get() && UrStateStore.running
            ) {
                onSessionDied(generation, "the packet pump stopped")
            }
        })
        return true
    }

    private fun readStringList(block: () -> com.bringyour.sdk.StringList): List<String> {
        return try {
            val list = block()
            val out = ArrayList<String>()
            var i = 0L
            while (i < list.len()) {
                val value = list.get(i)
                if (!value.isNullOrEmpty()) out.add(value)
                i++
            }
            out
        } catch (_: Throwable) {
            emptyList()
        }
    }

    /** Builds and establishes the session's TUN. The shape
     *  mirrors the official client's builder (glue-delta
     *  items 1, 4, 5, 6): the SDK's own MTU, the device's
     *  own local addresses, the device's DNS with the SDK
     *  mask identity as the empty-list fallback, and the
     *  official route exclusions. Any previous TUN — the
     *  kill switch's held blackhole — is closed only after
     *  the new one is up. On failure the start fails via
     *  fail(), which holds the new TUN as the blackhole
     *  when the kill switch is on. */
    private fun establishTun(
        dev: DeviceLocal,
        localV4: String?,
        localV6: String?,
        dnsV4: List<String>,
        dnsV6: List<String>,
    ): Boolean {
        if (prepare(this) != null) {
            Log.w(TAG, "the VPN has no permission")
            UrStateStore.serviceError = "The VPN permission was not granted."
            fail()
            return false
        }
        // The device assigns the TUN's local addresses
        // (item 4): the v4 at /32, the v6 at the SDK's own
        // prefix length. The invented addresses of builds
        // 2156–2157 are gone — the device's NAT works with
        // its own locals, and its DNS collision guard
        // filters against them. The addresses arrive as
        // parameters, read ONCE by openPacketFlow, so the
        // DNS filter and the bound address can never
        // disagree (build 2158, post-review).
        if (localV4.isNullOrEmpty()) {
            Log.e(TAG, "the device assigned no tunnel address")
            UrStateStore.serviceError =
                "The device did not assign a tunnel address."
            fail()
            return false
        }
        val builder = Builder()
            .setSession(getString(R.string.app_name))
            // The SDK's own MTU (item 1): it matches the
            // provider packetizer and keeps one encrypted
            // packet inside H3's single-DATAGRAM ceiling.
            // Never an Ember setting again.
            .setMtu(Sdk.getDefaultTunnelMtu())
            .addAddress(localV4, 32)
        for (dns in dnsV4) builder.addDnsServer(dns)
        if (dnsV4.isEmpty()) {
            // The empty-list fallback is the SDK's upgrade
            // mask identity (item 6), not a real resolver:
            // the device claims plain :53 to it and resolves
            // over DoH.
            builder.addDnsServer(Sdk.getDefaultTunnelDnsAddressIpv4())
        }
        // Capture routes (item 5): everything except the
        // scopes that must stay on the native network. On
        // API 33+ the builder excludes them directly;
        // below, the split table tiles the same remainder
        // (UrRoutes).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            builder.addRoute("0.0.0.0", 0)
            builder.excludeRoute(
                IpPrefix(InetAddress.getByName("10.0.0.0"), 8),
            )
            builder.excludeRoute(
                IpPrefix(InetAddress.getByName("172.16.0.0"), 12),
            )
            builder.excludeRoute(
                IpPrefix(InetAddress.getByName("192.168.0.0"), 16),
            )
        } else {
            for (route in UrRoutes.ipv4CaptureRoutes()) {
                builder.addRoute(route.address, route.prefixLength)
            }
        }
        // Dual-stack follows the device (item 4): the v6
        // half exists whenever the device assigns a v6
        // local — no longer gated on the v6 DNS list.
        if (!localV6.isNullOrEmpty()) {
            builder.addAddress(
                localV6,
                Sdk.getTunnelLocalPrefixLengthIpv6().toInt(),
            )
            for (dns in dnsV6) builder.addDnsServer(dns)
            if (dnsV6.isEmpty()) {
                builder.addDnsServer(
                    Sdk.getDefaultTunnelDnsAddressIpv6(),
                )
            }
            // The v6 capture is a split table on every API
            // level: excludeRoute rejects ::1/128.
            for (route in UrRoutes.ipv6CaptureRoutes()) {
                builder.addRoute(route.address, route.prefixLength)
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            builder.setMetered(false)
        }
        // Build 2157 (item 5, diagnosis 2026-11-27 Gap 1 —
        // the "waiting for a provider" root cause): exclude
        // Ember itself from its own TUN. The SDK has no
        // VpnService.protect() bridge; its egress (provider
        // discovery, the platform session, the provider
        // transports) is dialed from this app's UID, so
        // without the exclusion the TUN captures the SDK's
        // own traffic and drops it as user traffic for
        // providers that do not exist yet — the connect
        // grid retries into the blackhole forever. Every
        // other Ember engine excludes the app in exactly
        // this spot (XrayVpnService, CoreService,
        // PsiphonVpnService), and so does the official
        // URnetwork app. This service is all-apps only (no
        // per-app mode), so the self-exclusion is the
        // whole handling.
        builder.addDisallowedApplication(packageName)
        val heldPfd = tunPfd
        val pfd = builder.establish()
        if (pfd == null) {
            Log.e(TAG, "establish() returned null")
            UrStateStore.serviceError = "The tunnel could not be established."
            fail()
            return false
        }
        tunPfd = pfd
        if (heldPfd != null) {
            try {
                heldPfd.close()
            } catch (e: Exception) {
                // Already closed.
            }
        }
        return true
    }

    /** The device instance id, persisted in the engine's
     *  work dir (an id string — not a credential). */
    private fun loadOrMintInstanceId(): com.bringyour.sdk.Id {
        val file = File(UrStateStore.workDir(this), "instance_id.txt")
        try {
            if (file.isFile) {
                val text = file.readText().trim()
                if (text.isNotEmpty()) return Sdk.parseId(text)
            }
        } catch (_: Throwable) {
            // Mint below.
        }
        val id = Sdk.newId()
        try {
            AtomicFile.writeText(file, id.string())
        } catch (_: Throwable) {
            // A lost write only means the next start mints
            // again — never a start failure.
        }
        return id
    }

    /**
     * Polls the device's connected-provider list: the
     * connected verdict and the exit identity come only
     * from it. A session that was connected and stops
     * reporting providers, while no stop was requested, is
     * a death: the kill switch decides hold vs teardown.
     *
     * The loop runs on its OWN thread (build 2158,
     * post-review): it used to run as a task on the
     * single-thread worker — the same worker the TUN
     * rebuild is queued on — so a pump death before the
     * first connect, or with the provider grid still up,
     * queued a rebuild behind a loop that only the
     * rebuild could end, and the session hung or sat
     * falsely "connected" forever. The watch now polls
     * the device and the generation it was started for;
     * a rebuild replaces both and this loop exits.
     */
    private fun watchStatus(dev: DeviceLocal, generation: Int) {
        val thread = Thread {
            var wasConnected = false
            var missedPolls = 0
            while (!stopping.get() && UrStateStore.running &&
                generation == ioLoopGeneration
            ) {
                val providers =
                    runCatching { dev.connectedProviderLocations }
                val count = try {
                    providers.getOrNull()?.len()?.toInt() ?: 0
                } catch (_: Throwable) {
                    0
                }
                if (count > 0) {
                    missedPolls = 0
                    if (!wasConnected) {
                        wasConnected = true
                        UrStateStore.connected = true
                        UrStateStore.stage = "up"
                        UrJournal.log(this, "connected")
                        updateNotification()
                    }
                    refreshExit(dev)
                } else if (wasConnected) {
                    missedPolls++
                    if (missedPolls >= 2) {
                        onSessionDied(
                            generation,
                            "the device stopped reporting providers",
                        )
                        return@Thread
                    }
                }
                UrStateStore.republish()
                try {
                    Thread.sleep(STATUS_POLL_MS)
                } catch (e: InterruptedException) {
                    return@Thread
                }
            }
        }
        thread.name = "ur-watch"
        thread.isDaemon = true
        thread.start()
    }

    /** The exit identity, from the device's first connected
     *  provider location. An unreadable or empty readback
     *  leaves the previous identity in place. */
    private fun refreshExit(dev: DeviceLocal) {
        try {
            val list = dev.connectedProviderLocations
            val count = list.len().toInt()
            UrStateStore.providers = count
            if (count <= 0) return
            val first = list.get(0)
            val city = first.city ?: ""
            val country = first.country ?: ""
            val code = first.countryCode ?: ""
            val region = first.region ?: ""
            if (city.isNotEmpty()) UrStateStore.exitCity = city
            if (country.isNotEmpty()) UrStateStore.exitCountry = country
            if (code.isNotEmpty()) UrStateStore.exitCode = code
            if (region.isNotEmpty()) UrStateStore.exitRegion = region
            UrStateStore.republish()
        } catch (_: Throwable) {
            // The readback is display only.
        }
    }

    /** Clears the warm device's destination (build 2158,
     *  post-review): every teardown path — disconnect,
     *  failure, destroy — leaves the device in the SAME
     *  end state, warm but not dialing. Without this, a
     *  failed start left the SDK grid session live in the
     *  cached process, burning data and writing exit state
     *  for a session the UI called stopped. */
    private fun clearDeviceDestination() {
        runCatching { UrDeviceHolder.device?.setConnectLocation(null) }
    }

    private fun fail() {
        synchronized(sessionLock) {
            // The packet flow closes; the device stays warm
            // in the holder (build 2158) for the next start
            // — with its destination cleared, like every
            // teardown path.
            closePacketFlow()
            clearDeviceDestination()
            if (inKillSwitch && tunPfd != null) {
                // The kill switch holds the failed TUN as a
                // blackhole until the user disconnects or a
                // fresh start replaces it.
                UrStateStore.killSwitchHeld = true
            } else {
                closeTun()
            }
            UrStateStore.running = false
            UrStateStore.connected = false
            UrStateStore.stage = "error"
            UrStateStore.republish()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    /**
     * An unexpected mid-session death. With the kill switch
     * on, the TUN stays established and unread (traffic
     * blackholes) and the service stays in the foreground
     * saying so, until the user disconnects or a fresh
     * start replaces it. Otherwise the session first earns
     * ONE rebuild of the TUN on the same warm device
     * (build 2158, glue-delta item 7 — the official app
     * rebuilds its packet flow instead of ending the
     * session); a second death is real and tears down.
     * (If the :urnetwork process itself dies, no hold is
     * possible — the TUN closes with the process; that is
     * the gomobile shape's limit, as with Lantern.)
     */
    private fun onSessionDied(generation: Int, reason: String) {
        // A death signal names the flow it belongs to
        // (build 2158, post-review): a signal for a flow
        // already replaced — by a rebuild, a stop, a fresh
        // start — is not this session's death and must not
        // touch the live one.
        if (generation != ioLoopGeneration) return
        if (inKillSwitch && tunPfd != null) {
            stopping.set(true)
            CrashLog.breadcrumb(this, "urnetwork:kill-switch-hold ($reason)")
            UrJournal.log(this, "session died; kill switch holding ($reason)")
            closePacketFlow()
            UrStateStore.killSwitchHeld = true
            UrStateStore.running = false
            UrStateStore.connected = false
            UrStateStore.republish()
            updateNotification()
            return
        }
        if (!stopping.get() && UrStateStore.running &&
            sessionRebuilds < MAX_SESSION_REBUILDS &&
            UrDeviceHolder.device != null
        ) {
            if (!rebuildPending.compareAndSet(false, true)) return
            sessionRebuilds++
            CrashLog.breadcrumb(this, "urnetwork:tun-rebuild ($reason)")
            UrJournal.log(
                this,
                "session interrupted ($reason); rebuilding the tunnel",
            )
            worker.execute {
                try {
                    synchronized(sessionLock) {
                        // The flow closes FIRST: the
                        // generation bump silences the dead
                        // flow's own callbacks before the
                        // pending flag drops, so a second
                        // signal for the same death reads as
                        // stale, never as a fresh death.
                        closePacketFlow()
                        rebuildPending.set(false)
                        if (!stopping.get() && UrStateStore.running) {
                            val dev = UrDeviceHolder.device
                            if (dev != null) {
                                closeTun()
                                UrStateStore.connected = false
                                UrStateStore.stage = "starting"
                                UrStateStore.republish()
                                if (openPacketFlow(dev)) {
                                    UrJournal.log(
                                        this,
                                        "tunnel rebuilt; waiting for a provider",
                                    )
                                    watchStatus(dev, ioLoopGeneration)
                                }
                                // A false return has already
                                // run fail() inside.
                            }
                        }
                    }
                } catch (t: Throwable) {
                    // A throwing rebuild must end like a
                    // failed one (build 2158, post-review):
                    // never a zombie foreground session
                    // stuck at "starting" with no flow. A
                    // stop that already landed owns the end
                    // state — never overwrite its clean
                    // "idle" with "error".
                    Log.e(TAG, "the tunnel rebuild failed", t)
                    if (!stopping.get() && UrStateStore.running) {
                        fail()
                    }
                }
            }
            return
        }
        UrJournal.log(this, "session died ($reason)")
        stopTunnel()
    }

    /** Closes the packet flow: the io loop only. The
     *  device stays warm in [UrDeviceHolder] (build 2158)
     *  — it is closed there, on a session change, never on
     *  a disconnect or a death. The generation bump comes
     *  first, so the closing loop's own done callback sees
     *  a stale generation and stays silent. */
    private fun closePacketFlow() {
        ioLoopGeneration++
        runCatching { ioLoop?.close() }
        ioLoop = null
    }

    private fun closeTun() {
        try {
            tunPfd?.close()
        } catch (e: Exception) {
            // Already closed.
        }
        tunPfd = null
    }

    private fun stopTunnel() {
        stopping.set(true)
        synchronized(sessionLock) {
            UrStateStore.killSwitchHeld = false
            closePacketFlow()
            // A disconnect clears the device's destination;
            // the device itself stays warm in the holder
            // (build 2158) for the next start in this process.
            clearDeviceDestination()
            closeTun()
            UrStateStore.running = false
            UrStateStore.connected = false
            UrStateStore.stage = "idle"
            UrStateStore.exitCity = ""
            UrStateStore.exitCountry = ""
            UrStateStore.exitCode = ""
            UrStateStore.exitRegion = ""
            UrStateStore.providers = 0
            UrStateStore.republish()
            UrJournal.log(this, "stopped")
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    override fun onRevoke() {
        ConnectWidget.noteLabRevokeStop(this)
        stopTunnel()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopping.set(true)
        underlyingWatch.stop()
        EngineClaim.release(this, EngineClaim.URNETWORK)
        // The teardown holds the session lock (build 2158,
        // post-review): a start or rebuild mid-flight on
        // the worker finishes first, so nothing can assign
        // a TUN or set running=true behind the destroy.
        synchronized(sessionLock) {
            closePacketFlow()
            // The holder's device is NOT closed here: it
            // is process-scoped and stays warm for the
            // next service instance; the process's own
            // death reclaims it. Its destination IS
            // cleared, like every teardown path, so a
            // destroyed service never leaves the grid
            // session dialing.
            clearDeviceDestination()
            closeTun()
            UrStateStore.running = false
        }
        worker.shutdownNow()
        super.onDestroy()
    }

    // Notifications.

    private fun startInForeground() {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, getString(R.string.notification_channel), NotificationManager.IMPORTANCE_LOW)
                    .apply { setShowBadge(false) },
            )
        }
        val notification = notification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun updateNotification() {
        getSystemService(NotificationManager::class.java)
            .notify(NOTIFICATION_ID, notification())
    }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this, 60, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            this, 61, Intent(this, UrVpnService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val exit = when {
            UrStateStore.exitCity.isNotEmpty() && UrStateStore.exitCountry.isNotEmpty() ->
                "${UrStateStore.exitCity}, ${UrStateStore.exitCountry}"
            UrStateStore.exitCountry.isNotEmpty() -> UrStateStore.exitCountry
            else -> ""
        }
        val text = when {
            UrStateStore.killSwitchHeld ->
                "URnetwork · kill switch holding — traffic is blocked"
            UrStateStore.connected && exit.isNotEmpty() -> "URnetwork · $exit"
            UrStateStore.connected -> "URnetwork"
            else -> getString(R.string.notification_connecting)
        }
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setSmallIcon(R.drawable.ic_stat_logo)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(Notification.Action.Builder(null, getString(R.string.notification_stop), stop).build())
            .build()
    }

    companion object {
        const val ACTION_START = "com.ralysnd.ember.URNETWORK_START"
        private const val EXTRA_STOP_ORIGIN = "stopOrigin"
        const val ACTION_STOP = "com.ralysnd.ember.URNETWORK_STOP"
        private const val EXTRA_JWT = "jwt"
        private const val EXTRA_LOCATION_ID = "locationId"
        private const val EXTRA_LOCATION_NAME = "locationName"
        private const val EXTRA_LOCATION_CODE = "locationCode"
        private const val EXTRA_KILL_SWITCH = "killSwitch"

        private const val CHANNEL = "urnetwork_status"
        private const val NOTIFICATION_ID = 6
        private const val TAG = "UrVpnService"
        private const val STATUS_POLL_MS = 3_500L

        /** The official client's per-device memory target
         *  (build 2158, glue-delta item 2): 64 MiB. */
        private const val DEVICE_MEMORY_TARGET_BYTES = 64L * 1024 * 1024

        /** Automatic TUN rebuilds per session before a
         *  death is treated as real (build 2158). */
        private const val MAX_SESSION_REBUILDS = 1

        fun start(
            context: Context,
            jwt: String,
            locationId: String = "",
            locationName: String = "",
            locationCode: String = "",
            killSwitch: Boolean = false,
        ) {
            val intent = Intent(context, UrVpnService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_JWT, jwt)
                putExtra(EXTRA_LOCATION_ID, locationId)
                putExtra(EXTRA_LOCATION_NAME, locationName)
                putExtra(EXTRA_LOCATION_CODE, locationCode)
                putExtra(EXTRA_KILL_SWITCH, killSwitch)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.startService(
                Intent(context, UrVpnService::class.java).apply {
                    action = ACTION_STOP
                    // Build 2190 (LC3-2): an app stop never
                    // advances the Lab shade-stop sequence.
                    putExtra(EXTRA_STOP_ORIGIN, "app")
                },
            )
        }
    }
}
