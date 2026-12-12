package com.ralysnd.ember

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.util.Log
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The Go core (core/mobile, built into libs/core.aar by gomobile) runs in
 * this process. While the UI is open it runs with the proxy off, so the
 * settings and the accounts work. Turned on (the app's button, the Quick
 * Settings tile), this service keeps the core running in the foreground.
 * In VPN mode it is also the phone's VPN: it hands the core the VPN's TUN
 * device, so every app's TCP traffic goes through the proxy; the app
 * itself is left out of the VPN, so the core's own connections go straight
 * out. In proxy mode there is no VPN: only apps set up to use the local
 * proxy (127.0.0.1 and the proxy port) go through it. The notification's
 * Stop action turns it off.
 */
class CoreService : VpnService() {
    private val main = Handler(Looper.getMainLooper())

    /** The country the notification shows; "" for "Connecting…", NO_NETWORK for none. */
    private var shownCountry: String? = null

    /** The local proxy the notification names (proxy mode); "" for none. */
    private var shownProxy = ""

    /** The speed the notification shows (the user's choice); "" for none. */
    private var shownSpeed = ""

    /** Android reported that no network is connected (no Wi-Fi, no mobile data). */
    @Volatile
    private var offline = false

    /** onDestroy ran: a network callback still in flight must not post again. */
    @Volatile
    private var destroyed = false

    /**
     * Keeps the notification on the country the traffic leaves from, and
     * the routing region's apps among the bypassed ones (checkSuggested).
     */
    private val watchCountry = object : Runnable {
        override fun run() {
            if (destroyed) return
            // Turned off: the notification goes with the service. Posting it
            // now, between Android removing it and onDestroy, would leave it
            // behind with no service.
            if (!on) return
            if (!mobile.Mobile.running()) {
                // Build 2127 (H4): the kill switch may hold
                // the tunnel instead of tearing it down.
                if (enterKillSwitchHold()) return
                Log.e(TAG, "the core stopped; turning the VPN off")
                turnOff(this@CoreService)
                return
            }
            // The core gave the connect up (no connection to Mozilla within
            // a minute): the VPN and its notification go too.
            if (!mobile.Mobile.isOn()) {
                if (enterKillSwitchHold()) return
                Log.w(TAG, "the connect was given up; turning the VPN off")
                turnOff(this@CoreService)
                return
            }
            val code = when {
                offline -> NO_NETWORK
                mobile.Mobile.running() -> mobile.Mobile.exitCountry()
                else -> ""
            }
            connected = on && code.length == 2
            ConnectWidget.updateAll(this@CoreService)
            // Proxy mode names the address apps connect to; the VPN needs none.
            val proxy = if (usesVpn(this@CoreService) || !mobile.Mobile.running()) "" else mobile.Mobile.proxyAddress()
            val speed = if (showSpeed(this@CoreService) && !offline && mobile.Mobile.running()) speedText(mobile.Mobile.speed()) else ""
            if (code != shownCountry || proxy != shownProxy || speed != shownSpeed) {
                shownCountry = code
                shownProxy = proxy
                shownSpeed = speed
                getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(code))
            }
            if (on && usesVpn(this@CoreService) && appMode(this@CoreService) == MODE_EXCLUDE) {
                checkSuggested()
            }
            // The speed changes all the time: shown, it is read more often.
            main.postDelayed(this, if (showSpeed(this@CoreService)) SPEED_POLL_MS else COUNTRY_POLL_MS)
        }
    }

    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    /**
     * Tells the core about the phone's network (apps may not read the route
     * table): lost, and back or another one, so the core reconnects to
     * Mozilla at once, and the app and the notification say at once when
     * there is none. The VPN follows it as its underlying network.
     *
     * The network watched is the best one that is not a VPN. This app's own
     * default network is no good for that on Android 12 and later: it can be
     * this VPN, whatever the app list says, and then a switch from Wi-Fi to
     * mobile data reached no one, the VPN stayed on the Wi-Fi that was gone,
     * and apps said "Waiting for network".
     */
    private fun watchNetwork() {
        if (networkCallback != null) return
        val callback = object : ConnectivityManager.NetworkCallback() {
            private var current: Network? = null
            private var lost = false

            override fun onAvailable(network: Network) {
                // This VPN's own network is no underlying one.
                val caps = getSystemService(ConnectivityManager::class.java).getNetworkCapabilities(network)
                if (caps?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true) return
                // A "no network" report from an earlier run of the VPN is
                // taken back too, or the core would wait for a network.
                val changed = (current != null && current != network) || (current == null && lost) || reportedDown
                current = network
                lost = false
                setUnderlyingNetworks(arrayOf(network))
                if (changed) {
                    mobile.Mobile.networkChanged(true)
                    reportedDown = false
                }
                if (offline) {
                    offline = false
                    refreshNotification()
                }
            }

            override fun onLost(network: Network) {
                if (network != current) return // another one took over already
                current = null
                lost = true
                setUnderlyingNetworks(null)
                mobile.Mobile.networkChanged(false)
                reportedDown = true
                offline = true
                refreshNotification()
            }
        }
        try {
            val connectivity = getSystemService(ConnectivityManager::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val request = NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                    .build()
                connectivity.registerBestMatchingNetworkCallback(request, callback, main)
            } else {
                connectivity.registerDefaultNetworkCallback(callback)
            }
            networkCallback = callback
            // With no network at all the callback reports nothing: say so now.
            if (!hasNetwork(connectivity)) {
                mobile.Mobile.networkChanged(false)
                reportedDown = true
                offline = true
                refreshNotification()
            }
        } catch (e: Exception) {
            Log.w(TAG, "watching the network failed", e)
        }
    }

    /** Whether a network other than a VPN can reach the internet. */
    @Suppress("DEPRECATION") // allNetworks: the one way to list them all
    private fun hasNetwork(connectivity: ConnectivityManager): Boolean =
        connectivity.allNetworks.any { network ->
            val caps = connectivity.getNetworkCapabilities(network)
            caps != null &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
        }

    /** Shows the network state in the notification now, not at the next poll. */
    private fun refreshNotification() {
        if (destroyed) return
        main.removeCallbacks(watchCountry)
        main.post(watchCountry)
    }

    private fun stopWatchingNetwork() {
        val callback = networkCallback ?: return
        networkCallback = null
        try {
            getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(callback)
        } catch (e: Exception) {
            // Not registered.
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Build 2070 (review §5.1): the start net, same shape as
        // the other engines' — the whole command body runs in
        // onStartCommandGuarded below; a Throwable escaping it
        // (above all an Error from the gomobile boundary: the
        // `mobile` class's static init, isOn/setOn, stopTun) is
        // recorded in crash.log and the service stops gracefully,
        // instead of an uncaught main-thread death. This was the
        // least protected start path in the app — onStartCommand
        // had no catch at all and startTunnel caught Exception
        // only — in the owner's most-used engine. crash.log only:
        // this service's own log is the Go core's, inside its
        // data folder, written by the core itself once it runs;
        // there is no host session log to append into here.
        return try {
            onStartCommandGuarded(intent, flags, startId)
        } catch (e: Throwable) {
            CrashLog.append(this, "CoreService.onStartCommand", e)
            try {
                turnOff(this)
            } catch (e2: Throwable) {
                CrashLog.append(this, "CoreService.onStartCommand.stop", e2)
            }
            stopSelf()
            START_NOT_STICKY
        }
    }

    private fun onStartCommandGuarded(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            // Build 2190 (LC2-1): the notification's
            // Disconnect stands down during a DPI Lab run
            // (Dart-initiated stops call turnOff directly
            // and are unaffected) — the session stays up
            // and the action stays offered after the run.
            if (ConnectWidget.dpiLabRunning(this)) {
                // Build 2190 (LC3-5): never a silent dead
                // action — open the app, where the same
                // stop cancels the run honestly through
                // the Dart gate.
                CrashLog.breadcrumb(
                    this,
                    "mozilla:notification-stop-lab-stand-down",
                )
                ConnectWidget.openApp(this)
                return START_STICKY
            }
            turnOff(this)
            // Build 2116 (B7-1): a stopped engine releases
            // the VPN-slot claim.
            EngineClaim.release(this, EngineClaim.MOZILLA)
            return START_NOT_STICKY
        }
        // Build 2191 (R2191-1 round 2): the start path
        // re-checks the Lab marker at EXECUTION. A
        // widget / QS tap that passed its own marker
        // check just before the marker landed ran
        // turnOn synchronously, but this command is
        // delivered asynchronously — it can execute
        // after the marker, and up to now it then
        // claimed the slot, started the core and
        // raised the tunnel mid-sweep, invisible to
        // Dart's poll-cached phase. A non-Dart start
        // (widget, QS, a system restart of the sticky
        // service: no origin extra — the service is
        // not exported, so the extra cannot be forged
        // from outside) stands down here exactly as
        // the widget/QS/notification-Stop gates do:
        // open the app, where a connect cancels the
        // run honestly through the Dart gate. The
        // foreground call satisfies the
        // startForegroundService deadline turnOn
        // armed; turnOff undoes that same turnOn
        // (core connect included), so nothing lands
        // and no claim displaces a borrowed session.
        // A Dart-initiated start carries the origin
        // extra: Dart already cancelled the run (user
        // action) or stood down (automatic) before
        // setOn, and the marker outlives the cancel
        // until the run's finally — gating it here
        // would silently eat that connect.
        // ACTION_RECONNECT is not a start: reconnect()
        // only fires while a session is already up
        // (a borrowed session's settings re-apply),
        // and its only callers are Dart's.
        if (intent?.action != ACTION_RECONNECT &&
            intent?.getBooleanExtra(EXTRA_DART_START, false) != true &&
            ConnectWidget.dpiLabRunning(this)
        ) {
            // Build 2191 (R2191-1 round 3, the mirror
            // leg): the undo below must not kill a
            // session that was already up before the
            // marker. A pre-marker tap can reach stable
            // phase-running across the run start's fresh
            // reads — adopted there as borrowed — while
            // this command is still undelivered; the
            // round-2 undo then killed the adopted
            // session mid-sweep and foregrounded the app
            // over the Lab page. The marker's run-start
            // set snapshotted the then-live session's
            // on-since (ConnectWidget
            // .labMarkerOnSinceAtSet, platform-thread
            // serialized against turnOn), so:
            //  - on-since still equals the snapshot and
            //    the service has not adopted it yet:
            //    this IS that pre-marker start's first
            //    delivery — fall through to the normal
            //    path and adopt it (claim, foreground,
            //    TUN), exactly the borrowed session the
            //    run start judged. Build 2191
            //    (R2191-1 round 4): that fall-through is
            //    a user connect LANDING, and when
            //    delivery lags past the run's baseline
            //    it lands mid-sweep — TUN up between
            //    probes, claim displacing a second
            //    borrowed session — with nothing
            //    cancelling the run. So the adoption
            //    advances the Lab user-stop sequence
            //    BEFORE the claim below: delivery
            //    before the run-start reads is absorbed
            //    in their baseline snapshot (no spurious
            //    cancel), delivery after it cancels the
            //    run honestly through Dart's per-probe
            //    checks and its verdicts drop. The
            //    duplicate leg above does not advance:
            //    a stable already-adopted borrowed
            //    session is not a landing;
            //  - on-since equals the snapshot and the
            //    service already adopted it: a queued
            //    duplicate over the borrowed session —
            //    foreground (the deadline turnOn armed),
            //    then stand down sticky with no undo,
            //    no TUN churn and no app foregrounding;
            //  - anything else (transitioned after the
            //    marker, off, a system restart with no
            //    snapshot): the round-2 undo.
            val preMarkerOnSince = ConnectWidget.labMarkerOnSinceAtSet
            if (on && preMarkerOnSince != 0L &&
                onSinceMs == preMarkerOnSince
            ) {
                if (serviceAdoptedOnSinceMs == onSinceMs) {
                    startInForeground()
                    CrashLog.breadcrumb(
                        this,
                        "mozilla:service-start-lab-duplicate",
                    )
                    return START_STICKY
                }
                CrashLog.breadcrumb(
                    this,
                    "mozilla:service-start-lab-adopted",
                )
                // Build 2191 (R2191-1 round 5): the
                // landing claims only on a PROVEN seq
                // advance. Unproven (corrupt seq file,
                // failed write, stale marker) the
                // advance Dart cancels on does not
                // exist, so claiming would land the
                // TUN mid-sweep invisibly — stand down
                // with the same undo the post-marker
                // leg uses (foreground for the deadline
                // turnOn armed, open the app where a
                // connect cancels the run honestly,
                // turnOff) instead of claiming.
                if (!ConnectWidget.noteLabUserConnectLanding(this)) {
                    startInForeground()
                    CrashLog.breadcrumb(
                        this,
                        "mozilla:service-start-lab-adopted-unproven",
                    )
                    ConnectWidget.openApp(this)
                    turnOff(this)
                    return START_NOT_STICKY
                }
            } else {
                startInForeground()
                CrashLog.breadcrumb(
                    this,
                    "mozilla:service-start-lab-stand-down",
                )
                ConnectWidget.openApp(this)
                turnOff(this)
                return START_NOT_STICKY
            }
        }
        // Build 2191 (R2191-3 round 4): an AUTOMATIC
        // reconnect (the first-run defaults' mode
        // change, stamped by setConnectionMode) stands
        // down at execution while a Lab run is active
        // — before the claim, so it can neither
        // displace a borrowed session nor churn its
        // TUN mid-run. Dart serializes the defaults
        // call against run starts and re-checks after
        // each await, but this command is delivered
        // asynchronously and can execute after both;
        // the marker is the execution-side truth. A
        // user reconnect (Settings mode / app routing,
        // no stamp) is untouched: Dart already
        // cancelled the run for it. The mode pref
        // itself already landed; only the live
        // session's re-apply stands down, and the
        // next connect uses the new mode.
        if (intent?.action == ACTION_RECONNECT &&
            intent.getBooleanExtra(
                EXTRA_AUTOMATIC_RECONNECT,
                false,
            ) &&
            ConnectWidget.dpiLabRunning(this)
        ) {
            CrashLog.breadcrumb(
                this,
                "mozilla:reconnect-lab-stand-down",
            )
            return START_STICKY
        }
        // Build 2116 (B7-1, AB-08): every start of this
        // service — Dart, the QS tile, a system restart of
        // the sticky service — claims the VPN slot through
        // the native single-writer claim, displacing any
        // other engine that held it.
        EngineClaim.claim(this, EngineClaim.MOZILLA)
        if (intent?.action == ACTION_RECONNECT) {
            // New settings: the apps left out of the VPN, or the mode.
            if (on) {
                // Round 10: an executed re-apply churns
                // the TUN (startTunnel/stopTun below) —
                // a new connect generation for the Lab
                // identity, even though on/onSince hold.
                connectGen++
                if (usesVpn(this)) {
                    if (!startTunnel()) turnOff(this)
                } else {
                    mobile.Mobile.stopTun()
                }
            }
            return START_STICKY
        }
        startInForeground()
        // Started by turnOn, or again by the system after it ended the
        // process: either way the VPN is on.
        startCore(this, on = true)
        // On already after the button (Connect, which a SetOn would cancel);
        // this turns it on after the system restarted the service.
        if (!mobile.Mobile.isOn()) mobile.Mobile.setOn(true)
        if (usesVpn(this) && !startTunnel()) {
            turnOff(this)
            return START_NOT_STICKY
        }
        // Round 3: a system restart reaches here with
        // on still false — its on-state begins now. A
        // turnOn-started session keeps the on-since
        // turnOn stamped. Either way this command
        // adopts the session (see
        // serviceAdoptedOnSinceMs).
        if (!on) {
            onSinceMs = System.currentTimeMillis()
            connectGen++
        }
        on = true
        serviceAdoptedOnSinceMs = onSinceMs
        offline = reportedDown
        QuickTile.refresh(this)
        ConnectWidget.updateAll(this)
        main.removeCallbacks(watchCountry)
        main.post(watchCountry)
        watchNetwork()
        return START_STICKY
    }

    /** Another VPN took over, or the user ended this one in the settings. */
    override fun onRevoke() {
        // Build 2191 (R2191-1 round 5): a revoke-class
        // death of a borrowed session advances the Lab
        // sequence (marker-gated) so the run cancels
        // instead of recording across it.
        ConnectWidget.noteLabRevokeStop(this)
        turnOff(this)
    }

    override fun onDestroy() {
        destroyed = true
        // Build 2116 (B7-1): teardown releases the claim
        // (owner-checked — a displaced engine's late destroy
        // never clears its successor's claim).
        EngineClaim.release(this, EngineClaim.MOZILLA)
        main.removeCallbacks(watchCountry)
        // A notification posted at the last moment goes too.
        getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
        stopWatchingNetwork()
        mobile.Mobile.stopTun()
        // Build 2127 (H4): the hold's dup goes with the
        // service — no interface outlives its owner.
        closeHeldTun()
        killSwitchHeld = false
        if (on) connectGen++
        on = false
        onSinceMs = 0L
        serviceAdoptedOnSinceMs = 0L
        connected = false
        QuickTile.refresh(this)
        ConnectWidget.updateAll(this)
        super.onDestroy()
    }

    /**
     * Build 2127 (H4, audit A26-03): the kill-switch hold.
     * The core died (or gave the connect up) mid-session:
     * with the switch on, in VPN mode, and a TUN dup in
     * hand, the session's interface is HELD as a blackhole
     * instead of being torn down to direct traffic — the
     * core side is put down exactly as turnOff puts it
     * down, but the service, its notification and the dup
     * stay, and only the user's own stop (the
     * notification's Disconnect included) or a fresh start
     * releases them. Returns false when the hold does not
     * apply and the caller tears down as before.
     */
    private fun enterKillSwitchHold(): Boolean {
        if (killSwitchHeld) return true
        if (!killSwitch(this) || !usesVpn(this) || heldTun == null) {
            return false
        }
        Log.w(TAG, "the core is gone; the kill switch holds the tunnel")
        if (mobile.Mobile.running()) {
            mobile.Mobile.stopTun()
            mobile.Mobile.setOn(false)
        }
        killSwitchHeld = true
        connected = false
        shownProxy = ""
        shownSpeed = ""
        shownCountry = KILL_SWITCH_HELD
        getSystemService(NotificationManager::class.java)
            .notify(NOTIFICATION_ID, notification(KILL_SWITCH_HELD))
        ConnectWidget.updateAll(this)
        return true
    }

    /**
     * Build 2181 (F5): the shape of a startTunnel TUN —
     * everything about this service's Builder call that
     * decides the interface itself and is not a constant:
     * the interface MTU, and a fingerprint of the per-app
     * routing the Builder applies (CoreService's stored
     * mode + Only/Bypass sets + the Smart Iran outside
     * list — applyApps reads the same stores). The
     * addresses, routes and DNS server are
     * constants of startTunnel (172.19.0.1/30, 0.0.0.0/0,
     * fdfe:dcba:9876::1/126, ::/0, 172.19.0.2), so equality
     * here IS "same addresses/routes/MTU/apps". A reconnect
     * whose shape differs in ANY field re-establishes —
     * the Karing v1.2.27.3000 condition, verbatim.
     */
    private data class MozillaTunShape(
        val mtu: Int,
        val appsFingerprint: Int,
    )

    /** The per-app fingerprint [MozillaTunShape] compares:
     *  the stored mode and both sets, order-free (the store
     *  is a Set; sorted before hashing so an unchanged
     *  choice fingerprints identically across starts).
     *  The same shape as XrayVpnService's
     *  tunAppsFingerprint, over this service's own store. */
    private fun tunAppsFingerprint(): Int {
        val mode = appMode(this)
        val only = appSet(this, ONLY)
            .sorted().joinToString(",")
        val bypass = appSet(this, BYPASS)
            .sorted().joinToString(",")
        // Build 2184 (H-1, Smart Iran on the Mozilla path):
        // the outside list is part of the interface's shape
        // — without it a Smart Iran toggle would reuse a TUN
        // built for the other set (the Xray fingerprint's
        // 2183 rule, mirrored). OFF it reads empty, a
        // constant, so the reuse decision is unchanged.
        val smartIran = SmartIranNative.loadOutsideApps(this)
            .sorted().joinToString(",")
        return listOf(mode, only, bypass, smartIran).hashCode()
    }

    /** Sets up the VPN interface and gives its device to the core. */
    private fun startTunnel(): Boolean {
        if (prepare(this) != null) {
            // No permission (revoked since): the app asks again.
            Log.w(TAG, "the VPN has no permission")
            return false
        }
        // The tunnel MTU (build 2038, queue 2f): the user's
        // Settings choice, read from prefs so a service
        // restarted by the system keeps it. The core's stack
        // is told the same value before it takes the fd — the
        // interface and the stack must agree.
        val mtu = tunnelMtu(this)
        // Build 2181 (F5): TUN reuse on reconnect — the
        // Karing shape at the Kotlin service layer (Karing's
        // core owns its TUN; Ember's is owned by this
        // VpnService and handed to the Go core as a detached
        // fd). Reuse needs ALL of: the Dart-supplied setting
        // on, a live held dup, and an UNCHANGED shape.
        //
        // DROP, never direct, while the stack restarts: the
        // mechanism is that the TUN INTERFACE NEVER GOES AWAY
        // on this path. The Go core's StartTun stops
        // the old stack first, then starts the new one on
        // the given fd (mobile.go) — from that moment until
        // the new stack starts, the interface has NO READER:
        // the kernel queues packets written to it and drops
        // them when the queue fills. Nothing reroutes direct,
        // because the route that captures the traffic — the
        // TUN itself — is never torn down. (The same
        // no-reader blackhole the kill switch's hold relies
        // on, build 2127 H4, here bounded to the reconnect
        // instead of the retry wait.) The old stack closes
        // the fd it owned; the service's held dup keeps the
        // interface alive, and the fresh dup below is what
        // the new stack owns and closes on its own Stop.
        // Anything else — setting off, no dup, any shape
        // field different — falls through to the full
        // re-establish below, byte-for-byte the ≤2180
        // behaviour.
        val newShape = MozillaTunShape(mtu, tunAppsFingerprint())
        val held = heldTun
        if (tunReuseOnReconnect(this) && held != null && sessionTunShape == newShape) {
            // Build 2181 FIX (review L1): the detached fd's int
            // is tracked so the catch below can close it when
            // the gomobile call throws before Go entry (-1 =
            // never detached — the dup still owns it then).
            var rawFd = -1
            return try {
                CrashLog.breadcrumb(this, "mozilla:tun-reused-on-reconnect")
                Log.i(TAG, "reconnect with an unchanged TUN shape; " +
                    "keeping the TUN and restarting the core stack only")
                val fd = ParcelFileDescriptor.dup(held.fileDescriptor)
                mobile.Mobile.setTunMTU(mtu)
                rawFd = fd.detachFd()
                mobile.Mobile.startTun(rawFd)
                // The core runs again on the kept interface:
                // the kill-switch hold is over. The held dup
                // itself stays — it is the interface's anchor
                // and the next reconnect's reuse source, and
                // its shape still describes it.
                killSwitchHeld = false
                tunnelUpAt = System.currentTimeMillis()
                true
            } catch (e: Throwable) {
                // Build 2181 FIX (review L1): the detached fd
                // has no owner when the gomobile call throws
                // BEFORE Go entry — close it, but ONLY on a
                // LinkageError (UnsatisfiedLinkError /
                // ExceptionInInitializerError: the JVM linker
                // threw before any native code ran, so Go never
                // took the fd). Any Go-side failure arrives as
                // an ordinary exception AFTER Go's own error
                // defer already closed the fd (mobile.go
                // StartTun) — closing it again here could close
                // a reused fd number.
                if (e is LinkageError && rawFd >= 0) {
                    runCatching { ParcelFileDescriptor.adoptFd(rawFd).close() }
                }
                // Same net as the establish path below
                // (build 2070): record it, the start fails,
                // and the caller turns the engine off — the
                // interface stays up through the held dup
                // until turnOff closes it, so a failed
                // restart can never leak direct either.
                CrashLog.append(this, "CoreService.startTunnel.reuse", e)
                Log.e(TAG, "the VPN did not restart on the kept tunnel", e)
                false
            }
        }
        return try {
            val builder = Builder()
                .setSession(getString(R.string.app_name))
                .setMtu(mtu)
                .addAddress("172.19.0.1", 30)
                .addRoute("0.0.0.0", 0)
                // The core answers DNS sent to any address.
                .addDnsServer("172.19.0.2")
                .addAddress("fdfe:dcba:9876::1", 126)
                .addRoute("::", 0)
            applyApps(builder)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) builder.setMetered(false)
            val tun = builder.establish() ?: return false
            // Build 2127 (H4): keep a dup of the TUN fd
            // (closing any previous session's) before the
            // fd is handed to the core — the kill-switch
            // hold keeps the interface up through it after
            // the core's own copy is gone.
            closeHeldTun()
            killSwitchHeld = false
            heldTun = ParcelFileDescriptor.dup(tun.fileDescriptor)
            // Build 2181 (F5): the fresh interface's shape
            // — the reuse branch above compares against it.
            sessionTunShape = newShape
            mobile.Mobile.setTunMTU(mtu)
            mobile.Mobile.startTun(tun.detachFd())
            tunnelUpAt = System.currentTimeMillis()
            true
        } catch (e: Throwable) {
            // Build 2070 (review §5.1): Throwable, not Exception —
            // an UnsatisfiedLinkError / ExceptionInInitializerError
            // from the gomobile calls above escaped this catch and
            // the service died with it. The failure is recorded in
            // crash.log and the start simply fails (the caller
            // turns the engine off; the UI shows the off state) —
            // the raw exception Toast that used to fire here is
            // gone: technical detail belongs in the log, not on
            // the user's screen.
            CrashLog.append(this, "CoreService.startTunnel", e)
            Log.e(TAG, "the VPN did not start", e)
            false
        }
    }

    /**
     * Which apps use the VPN (Routing in the settings): only the chosen
     * ones (Proxy selected apps), or all but this app and the chosen ones
     * (Bypass selected apps). Apps no longer installed are skipped.
     * Build 2184 (H-1, Smart Iran on the Mozilla path): the
     * outside-apps list joins the effective sets — in memory
     * only, from [SmartIranNative.loadOutsideApps] (the Dart
     * side's `<filesDir>/smart_iran.json`, read at builder
     * time), exactly as [XrayVpnService.applyApps] has done
     * since 2183. Exclude mode: outside apps are disallowed
     * with the user's BYPASS set. Include mode: they are
     * filtered OUT of the allow list (an allowed list already
     * keeps every unlisted app, this one included, out of
     * the VPN), and if that leaves nothing installed the
     * fall-through below disallows them with the BYPASS set,
     * as before. Smart Iran OFF, missing or damaged: the
     * outside list is empty and this is byte-for-byte the
     * pre-2184 behaviour. The user's BYPASS / ONLY sets are
     * never written here.
     */
    private fun applyApps(builder: Builder) {
        fun each(packages: Set<String>, add: (String) -> Unit) {
            for (pkg in packages) {
                try {
                    add(pkg)
                } catch (e: PackageManager.NameNotFoundException) {
                    // Uninstalled since.
                }
            }
        }
        val mode = appMode(this)
        val sets = SmartIranNative.effectiveSets(
            mode,
            appSet(this, ONLY),
            appSet(this, BYPASS),
            SmartIranNative.loadOutsideApps(this),
        )
        if (mode == MODE_INCLUDE) {
            var added = 0
            each(sets.include - packageName) {
                builder.addAllowedApplication(it)
                added++
            }
            if (added > 0) return
            // Build 2125 (audit A25-36 / P-41): the Only
            // set resolved to nothing installed, so the
            // builder falls through to all-apps semantics
            // below (an empty allow-list would tunnel this
            // app too — a loop). The inversion is journaled,
            // never silent.
            CrashLog.breadcrumb(
                this,
                "mozilla:per-app Only set empty — all apps use the tunnel",
            )
        }
        builder.addDisallowedApplication(packageName)
        each(sets.exclude - packageName) {
            builder.addDisallowedApplication(it)
        }
    }

    /** When the VPN interface last came up. */
    @Volatile
    private var tunnelUpAt = 0L

    /** A look at the region's apps runs in the background (checkSuggested). */
    private val suggesting = AtomicBoolean(false)

    /**
     * Keeps the region's apps up to date (suggest), off the UI's thread and
     * never while the VPN connects. The first time, before the user chose
     * any app, as soon as the region's list is there, and the VPN takes
     * them at once; after that every 3 days, once the VPN has run a while,
     * and the next connect takes the change: the running VPN is not cut.
     */
    private fun checkSuggested() {
        val first = !hasAppChoice(this)
        if (!first && (!suggestDue(this) || System.currentTimeMillis() - tunnelUpAt < SUGGEST_SETTLE_MS)) return
        if (!suggesting.compareAndSet(false, true)) return
        worker.execute {
            try {
                if (suggest(this) && first) {
                    main.post { if (on && !startTunnel()) turnOff(this) }
                }
            } finally {
                suggesting.set(false)
            }
        }
    }

    private fun startInForeground() {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // No badge on the app icon: the notification is a state, not a
            // message (Samsung showed a "1"). A channel's badge setting is
            // fixed once created, so the old channel gives way to a new one.
            manager.deleteNotificationChannel(OLD_CHANNEL)
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, getString(R.string.notification_channel), NotificationManager.IMPORTANCE_LOW)
                    .apply { setShowBadge(false) },
            )
        }
        shownCountry = ""
        shownProxy = ""
        shownSpeed = ""
        val notification = notification("")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    /**
     * The VPN's notification: the flag and name (in the phone's language) of
     * the country [code] the traffic leaves from, or "Connecting…" while it
     * is unknown; a Stop action.
     */
    private fun notification(code: String): Notification {
        val state = when {
            code == KILL_SWITCH_HELD -> getString(R.string.notification_kill_switch_held)
            code == NO_NETWORK -> getString(R.string.notification_no_network)
            code.length == 2 -> "${flag(code)}  ${Locale.Builder().setRegion(code).build().displayCountry}"
            else -> getString(R.string.notification_connecting)
        }
        // The speed beside the place, on the line shown when collapsed; the
        // proxy address (proxy mode) also while connecting, so the user sees
        // it is the proxy, not the VPN.
        val first = if (shownSpeed.isEmpty()) state else "$state  ·  $shownSpeed"
        val text = if (shownProxy.isEmpty()) first else "$first\n${getString(R.string.notification_proxy, shownProxy)}"
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, CoreService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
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
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(Notification.Action.Builder(null, getString(R.string.notification_stop), stop).build())
            .build()
    }

    companion object {
        // Build 2095 (third-pass audit 7-1): the app's own
        // prefix — these were upstream leftovers naming
        // another app.
        const val ACTION_STOP = "com.ralysnd.ember.STOP"
        private const val ACTION_RECONNECT = "com.ralysnd.ember.RECONNECT"
        // Build 2191 (R2191-1 round 2): stamped only by
        // a Dart-initiated turnOn (MainActivity's setOn
        // branch, behind the Dart Lab gate) so the
        // service-start marker re-check can tell it
        // from a widget / QS / system-restart start.
        private const val EXTRA_DART_START =
            "com.ralysnd.ember.DART_START"
        // Build 2191 (R2191-3 round 4): stamped only
        // by an automatic (first-run defaults) mode
        // change's reconnect, so its execution-side
        // marker gate can stand it down without
        // eating a user reconnect Dart already
        // cancelled the run for.
        private const val EXTRA_AUTOMATIC_RECONNECT =
            "com.ralysnd.ember.AUTOMATIC_RECONNECT"
        private const val PREFS = "vpn"
        private const val MODE = "app_mode"
        const val MODE_EXCLUDE = "exclude"
        const val MODE_INCLUDE = "include"

        private const val CONNECTION = "connection_mode"

        /** The whole phone goes through the VPN. */
        const val MODE_VPN = "vpn"

        /** No VPN: only apps set up to use the local proxy. */
        const val MODE_PROXY = "proxy"

        private const val NO_NETWORK = "-"

        // Build 2127 (H4): the notification's held-state
        // marker, in the country code's slot.
        private const val KILL_SWITCH_HELD = "!"

        private const val SHOW_SPEED = "show_speed"

        /** Whether the notification shows the speed (off unless chosen). */
        fun showSpeed(context: Context) = prefs(context).getBoolean(SHOW_SPEED, false)

        fun setShowSpeed(context: Context, on: Boolean) {
            prefs(context).edit().putBoolean(SHOW_SPEED, on).apply()
        }

        private const val KILL_SWITCH = "kill_switch"

        /** The kill switch for this engine (build 2127,
         *  H4): the global Settings switch, mirrored here
         *  by MainActivity at each Mozilla connect (the
         *  setTunnelMtu pattern). Off when never set. */
        fun killSwitch(context: Context) =
            prefs(context).getBoolean(KILL_SWITCH, false)

        fun setKillSwitch(context: Context, on: Boolean) {
            prefs(context).edit().putBoolean(KILL_SWITCH, on).apply()
        }

        private const val TUN_REUSE = "tun_reuse_on_reconnect"

        /** TUN reuse on reconnect (build 2181, F5): the
         *  XraySettings.tunReuseOnReconnect value, mirrored
         *  here by MainActivity at each Mozilla connect
         *  (the kill-switch pattern) — the SAME setting
         *  gates the Xray path, no second toggle. Off when
         *  never set: every reconnect re-establishes, as
         *  before. */
        fun tunReuseOnReconnect(context: Context) =
            prefs(context).getBoolean(TUN_REUSE, false)

        fun setTunReuseOnReconnect(context: Context, on: Boolean) {
            prefs(context).edit().putBoolean(TUN_REUSE, on).apply()
        }

        private const val TUNNEL_MTU = "tunnel_mtu"

        /** The tunnel MTU (build 2038, queue 2f): the user's Settings
         *  choice, mirrored here by MainActivity at each Mozilla
         *  connect (and by the shell at load through
         *  AndroidCore.tunnelMtu). 1500 when never set. Clamped
         *  1280..1500 — 1280 is the IPv6 minimum MTU, the floor —
         *  so a corrupt stored value can never break a connect. */
        fun tunnelMtu(context: Context) =
            prefs(context).getInt(TUNNEL_MTU, MTU).coerceIn(1280, 1500)

        fun setTunnelMtu(context: Context, mtu: Int) {
            prefs(context).edit().putInt(TUNNEL_MTU, mtu.coerceIn(1280, 1500)).apply()
        }

        /** "↓ 1.2 MB/s  ↑ 35 KB/s" from the core's "down,up" in bytes per second. */
        fun speedText(downUp: String): String {
            val parts = downUp.split(",")
            val down = parts.getOrNull(0)?.toLongOrNull() ?: 0
            val up = parts.getOrNull(1)?.toLongOrNull() ?: 0
            return "↓ ${rate(down)}  ↑ ${rate(up)}"
        }

        private fun rate(bytes: Long): String = when {
            bytes >= 1024 * 1024 -> String.format(Locale.US, "%.1f MB/s", bytes / 1048576.0)
            bytes >= 1024 -> "${bytes / 1024} KB/s"
            else -> "$bytes B/s"
        }

        fun connectionMode(context: Context): String =
            prefs(context).getString(CONNECTION, MODE_VPN) ?: MODE_VPN

        fun usesVpn(context: Context) = connectionMode(context) != MODE_PROXY

        /** Keeps the mode; a running service switches to it at once. */
        fun setConnectionMode(
            context: Context,
            mode: String,
            automatic: Boolean = false,
        ) {
            prefs(context).edit().putString(CONNECTION, if (mode == MODE_PROXY) MODE_PROXY else MODE_VPN).apply()
            reconnect(context, automatic)
        }

        /** Apps left out of the VPN, by the user. */
        const val BYPASS = "bypass_apps"

        /** In MODE_INCLUDE, the only apps that use the VPN. */
        const val ONLY = "only_apps"

        /** The routing region's apps the user unchecked: never added again by themselves. */
        const val DECLINED = "declined_apps"

        /** When suggest last looked at the installed apps. */
        private const val SUGGESTED_AT = "suggested_at"

        /** How often suggest looks for newly installed apps of the region's list. */
        private const val SUGGEST_EVERY_MS = 3L * 24 * 60 * 60 * 1000

        /** How long the VPN runs before a later look (checkSuggested). */
        private const val SUGGEST_SETTLE_MS = 2L * 60 * 1000

        /** Where the looks at the installed apps run. */
        private val worker = Executors.newSingleThreadExecutor()

        /** The user has a choice of bypassed apps (or the first look made one). */
        fun hasAppChoice(context: Context) = prefs(context).contains(BYPASS)

        /** suggest would look now. */
        fun suggestDue(context: Context) =
            System.currentTimeMillis() - prefs(context).getLong(SUGGESTED_AT, 0) >= SUGGEST_EVERY_MS

        private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        fun appMode(context: Context): String = prefs(context).getString(MODE, MODE_EXCLUDE) ?: MODE_EXCLUDE

        fun appSet(context: Context, key: String): Set<String> = prefs(context).getStringSet(key, emptySet()) ?: emptySet()

        /** Keeps the app choice: the mode and the sets. */
        fun setAppRouting(context: Context, mode: String, sets: Map<String, Set<String>>) {
            val edit = prefs(context).edit().putString(MODE, mode)
            for ((key, packages) in sets) edit.putStringSet(key, packages)
            edit.apply()
        }

        /**
         * Keeps the routing region's suggested apps (core/routing) among the
         * bypassed ones: those installed are added, unless the user
         * unchecked them (DECLINED), and those no longer installed leave the
         * list. It looks at most every 3 days, unless [force] (the routing
         * page opens). Reports whether the bypassed apps changed.
         */
        fun suggest(context: Context, force: Boolean = false): Boolean {
            val p = prefs(context)
            val now = System.currentTimeMillis()
            if (!force && now - p.getLong(SUGGESTED_AT, 0) < SUGGEST_EVERY_MS) return false
            val region = regionAppList().toSet()
            // The list comes with the core: look again once it is there.
            if (region.isEmpty()) return false
            val installed = installedPackages(context)
            val before = appSet(context, BYPASS)
            var declined = appSet(context, DECLINED)
            if (!p.contains(SUGGESTED_AT) && p.contains(BYPASS)) {
                // From a version that suggested the whole list once: what
                // the user unchecked then stays out.
                declined = declined + (region intersect installed) - before
            }
            val after = before - (region - installed) + ((region intersect installed) - declined)
            p.edit()
                .putStringSet(BYPASS, after)
                .putStringSet(DECLINED, declined)
                .putLong(SUGGESTED_AT, now)
                .apply()
            return after != before
        }

        /** The packages installed on the phone. */
        private fun installedPackages(context: Context): Set<String> {
            @Suppress("DEPRECATION")
            return context.packageManager.getInstalledApplications(0).map { it.packageName }.toSet()
        }

        /** The routing region's suggested apps (core/routing). */
        fun regionAppList(): List<String> =
            if (mobile.Mobile.running()) mobile.Mobile.directApps().lines().filter { it.isNotBlank() } else emptyList()

        /** Sets the VPN interface up again, if on, with the current settings. */
        fun reconnect(
            context: Context,
            automatic: Boolean = false,
        ) {
            if (!on) return
            context.startService(
                Intent(context, CoreService::class.java)
                    .setAction(ACTION_RECONNECT)
                    .putExtra(EXTRA_AUTOMATIC_RECONNECT, automatic),
            )
        }
        private const val CHANNEL = "status"
        private const val OLD_CHANNEL = "core"
        private const val NOTIFICATION_ID = 1
        private const val TAG = "CoreService"

        // Build 2183: the Mozilla routing lists bundled in the APK's
        // Flutter assets (assets/mozilla-geo/), with their exact byte
        // counts — the seed installs a list only when the one on disk
        // is missing, empty, or shorter than the bundled copy, and
        // refuses a copy whose size does not match. Keep in sync with
        // assets/mozilla-geo/README.md.
        private val routingListSeeds = listOf(
            "geosite.dat" to 8391762L,
            "geoip.dat" to 16652205L,
            "iran.dat" to 3544781L,
        )

        // Build 2055 (audit B-H5): country at 10 s, speed at
        // 5 s — the speed is a 3 s-averaged value already, and
        // the country changes rarely; the notification still
        // re-posts only on change, so nothing visible moves.
        // The core-stopped / given-up checks ride the same
        // tick, so a dead core is noticed within 10 s.
        private const val COUNTRY_POLL_MS = 10000L
        private const val SPEED_POLL_MS = 5000L

        /** A country's flag emoji: its code in regional indicator letters. */
        fun flag(code: String): String =
            code.uppercase().filter { it in 'A'..'Z' }
                .map { String(Character.toChars(0x1F1E6 + (it - 'A'))) }
                .joinToString("")

        /** The VPN interface's MTU; the core's stack uses the same. */
        private const val MTU = 1500

        /** The core was last told that no network is connected. */
        @Volatile
        private var reportedDown = false

        /** The VPN is on: the service runs. */
        @Volatile
        var on = false
            private set

        /**
         * Build 2191 (R2191-1 round 3): when the current
         * on-state began (the off-to-on transition inside
         * turnOn, or the service's own start after a
         * system restart); 0 while off. A duplicate
         * turnOn over a live session preserves it, so it
         * names the session, not the latest start
         * attempt. ConnectWidget snapshots it at the
         * Lab marker's run-start set; the stand-down
         * below compares against that snapshot.
         */
        @Volatile
        var onSinceMs: Long = 0L
            private set

        /**
         * Build 2191 (R2191-1 round 10): the Mozilla
         * connect generation — bumped on every on-state
         * transition (turnOn's off-to-on, the service
         * start's system-restart on, turnOff/onDestroy
         * on-to-off) and on an executed reconnect
         * re-apply, never on a duplicate turnOn over a
         * live session. Beside onSinceMs it names the
         * session for the Lab: a turnOff+turnOn
         * flip-flop between probes that preserves the
         * phase (and even lands in the same
         * millisecond on-since) still moves the
         * generation. In-memory only, like onSinceMs.
         */
        @Volatile
        var connectGen: Long = 0L
            private set

        /**
         * Build 2191 (R2191-1 round 3): the on-since of
         * the session this service has already adopted
         * (a start command completed the normal path:
         * claim, foreground, TUN); 0 while none. It
         * separates the first delivery of a pre-marker
         * start (not yet adopted — fall through and
         * adopt it) from a queued duplicate over an
         * adopted borrowed session (stand down without
         * undo or TUN churn).
         */
        @Volatile
        private var serviceAdoptedOnSinceMs: Long = 0L

        /**
         * On and through: the exit country is known (the notification shows
         * it). On but not [connected] is "Connecting…", for the widget.
         */
        @Volatile
        var connected = false
            private set

        // Build 2127 (H4): the kill-switch hold's state —
        // the retained TUN dup and whether a hold is in
        // place. The dup keeps the TUN device alive after
        // the core closes its own fd: the interface stays
        // up with no reader, a blackhole. Build 2181 (F5):
        // the same dup is the reconnect-reuse source — a
        // fresh dup of it re-hands the kept interface to
        // the core — and [sessionTunShape] records the
        // interface it describes, so a reuse only happens
        // when nothing about the tunnel changed.
        @Volatile
        var heldTun: ParcelFileDescriptor? = null
            internal set

        @Volatile
        var killSwitchHeld = false
            internal set

        /** Build 2181 (F5): the shape of the TUN [heldTun]
         *  describes — the MTU and the per-app routing
         *  fingerprint (the two things about this service's
         *  Builder call that are not constants). Written
         *  when a fresh interface is established, cleared
         *  wherever the dup closes, so a non-null shape
         *  always describes the live held interface. */
        @Volatile
        private var sessionTunShape: MozillaTunShape? = null

        fun closeHeldTun() {
            try {
                heldTun?.close()
            } catch (e: Exception) {
                // Already closed.
            }
            heldTun = null
            // Build 2181 (F5): the shape dies with its fd.
            sessionTunShape = null
        }

        /** The core's data folder: accounts, settings, logs, the local token. */
        fun dataDir(context: Context): File = File(context.filesDir, "core")

        /**
         * Turns the proxy on, and in VPN mode the VPN. For the VPN the user
         * must have given the permission ([VpnService.prepare] returns
         * null). It throws when Android does
         * not let the service start now (from the background on Android 12
         * and later).
         */
        fun turnOn(context: Context, dartInitiated: Boolean = false) {
            // Build 2191 (R2191-1 round 2): the marker
            // re-check at turnOn EXECUTION, beside the
            // one in onStartCommandGuarded (which covers
            // a tap whose turnOn ran before the marker
            // but whose service command lands after
            // it). A non-Dart caller — the widget and
            // the QS tile are the only ones, and both
            // already gate on the marker — stands down
            // here too, so no present or future native
            // entry can start Mozilla mid-run by
            // reaching turnOn directly: open the app,
            // start nothing, stop nothing (a borrowed
            // session stays up). Dart's setOn passes
            // dartInitiated: it already cancelled the
            // run or stood down in Dart, and the marker
            // outlives the cancel until the run's
            // finally. The origin is stamped on the
            // service intent for the execution-side
            // re-check there.
            if (!dartInitiated &&
                ConnectWidget.dpiLabRunning(context)
            ) {
                CrashLog.breadcrumb(
                    context,
                    "mozilla:turn-on-lab-stand-down",
                )
                ConnectWidget.openApp(context)
                return
            }
            // Build 2070 (review §5.1): record-and-rethrow. The
            // gomobile connect() below ran unguarded — an Error
            // from it (or from the service start) reached the
            // caller with no record anywhere. The throwable is
            // appended to crash.log and then rethrown unchanged:
            // the caller's own guard (MainActivity's startVpnGuarded
            // since build 2070) answers the refusal exactly as
            // before, so success- and failure-path behaviour are
            // both untouched; only the evidence is new.
            try {
                val intent = Intent(context, CoreService::class.java)
                    .putExtra(EXTRA_DART_START, dartInitiated)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
                startCore(context, on = true)
                // Given up by the core if it does not reach Mozilla in a minute.
                mobile.Mobile.connect()
                // Round 3: stamp the transition only — a
                // duplicate turnOn over a live session
                // preserves the session's on-since.
                // Round 10: the connect generation moves
                // with the same transition.
                if (!on) {
                    onSinceMs = System.currentTimeMillis()
                    connectGen++
                }
                on = true
                connected = false
                QuickTile.refresh(context)
                ConnectWidget.updateAll(context)
            } catch (e: Throwable) {
                CrashLog.append(context, "CoreService.turnOn", e)
                throw e
            }
        }

        /** Turns the VPN and the proxy off; the core keeps its API. */
        fun turnOff(context: Context) {
            if (mobile.Mobile.running()) {
                mobile.Mobile.stopTun()
                mobile.Mobile.setOn(false)
            }
            // Build 2127 (H4): a user stop releases the
            // kill-switch hold — the dup closes and the
            // held interface goes with the service.
            closeHeldTun()
            killSwitchHeld = false
            if (on) connectGen++
            on = false
            onSinceMs = 0L
            serviceAdoptedOnSinceMs = 0L
            connected = false
            context.stopService(Intent(context, CoreService::class.java))
            QuickTile.refresh(context)
            ConnectWidget.updateAll(context)
        }

        /**
         * Starts the core, with the proxy [on] or off, if it does not run.
         * Build 2095 (third-pass audit 3-4): returns the start
         * failure's message, or null when the core runs (or was
         * already running) — the failure used to be swallowed
         * into CrashLog only, so the Dart side waited on a
         * "starting" state that could never resolve.
         */
        @Synchronized
        fun startCore(context: Context, on: Boolean): String? {
            // Build 2070 (review §5.1): the running() probe itself
            // touches the gomobile class — if its static init is
            // the thing that fails, the Error lands here, before
            // any try in the old shape. It is recorded and the
            // start is skipped, exactly as a failed start below.
            val alreadyRunning = try {
                mobile.Mobile.running()
            } catch (e: Throwable) {
                CrashLog.append(context, "CoreService.startCore", e)
                return e.message ?: "the core did not start"
            }
            if (alreadyRunning) return null
            if ((context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
                importFromComputer(context)
            } else {
                // Shared storage is writable by other apps on older Android:
                // a release build never takes data from there.
                File(context.getExternalFilesDir(null), "import").takeIf { it.exists() }?.deleteRecursively()
            }
            try {
                // Build 2183: seed the Mozilla routing lists before the
                // core starts, so routing can load on first run without
                // the download the owner's network cannot complete (the
                // lists never arrived; routing stayed off with
                // everything through the proxy). A failure here never
                // stops the start — the core's own download ladder
                // remains the fallback, and the missing lists stay
                // visible in Settings with a retry.
                seedRoutingLists(context)
                mobile.Mobile.start(dataDir(context).absolutePath, on)
            } catch (e: Throwable) {
                // Build 2070: Throwable + crash.log (was Exception
                // + logcat only) — a linkage failure at the
                // gomobile boundary is now evidence, not silence.
                CrashLog.append(context, "CoreService.startCore", e)
                Log.e(TAG, "the core did not start", e)
                return e.message ?: "the core did not start"
            }
            return null
        }

        /**
         * Seeds the Mozilla core's routing lists (`files/core/routing/`)
         * from the bundled copies in the APK's Flutter assets, when a
         * list is missing, empty, or shorter than the bundled copy.
         * Build 2183: the core downloads these lists on first run from
         * the URLs pinned in its own defaults, but that download fails
         * on networks where the list hosts are unreachable — the lists
         * then never exist and routing never activates, with everything
         * through the proxy. The bundled files are the lists the core's
         * defaults name (Chocolate4U, plus iran.dat for the default
         * Iran preset's ext:iran.dat:ir rule); the Xray v2fly files in
         * assets/geo do NOT work here — their geosite.dat has no ir
         * tag, so the core's router refuses them. Only absence is
         * filled: a downloaded list is never overwritten, and a
         * failed refresh keeps the seeded copy (the core replaces a
         * file only after a complete, readable download). Each copy
         * goes through a temp file + rename, so a kill mid-copy
         * leaves the previous file, never a torn one; a failure is
         * logged and never stops the core start.
         */
        private fun seedRoutingLists(context: Context) {
            val routingDir = File(dataDir(context), "routing").apply { mkdirs() }
            for ((name, expectedBytes) in routingListSeeds) {
                val target = File(routingDir, name)
                if (target.isFile && target.length() >= expectedBytes) continue
                try {
                    val tmp = File(routingDir, "$name.tmp")
                    context.assets.open("flutter_assets/assets/mozilla-geo/$name").use { input ->
                        tmp.outputStream().use { output -> input.copyTo(output) }
                    }
                    val copied = tmp.length()
                    if (copied != expectedBytes) {
                        tmp.delete()
                        Log.w(TAG, "bundled routing list $name is $copied bytes, expected $expectedBytes; not installed")
                        continue
                    }
                    if (!tmp.renameTo(target)) {
                        tmp.delete()
                        Log.w(TAG, "could not install the bundled routing list $name")
                        continue
                    }
                    Log.i(TAG, "installed the bundled routing list $name ($expectedBytes bytes)")
                } catch (e: Exception) {
                    Log.w(TAG, "seeding the bundled routing list $name failed", e)
                }
            }
        }

        /**
         * Takes a data folder copied from the computer (adb push to the
         * app's external files dir, `import/`): the accounts and the core's
         * settings, so the phone needs no new sign-in. A development aid in
         * debug builds only, until the app has its own export and import;
         * the copy is deleted.
         */
        private fun importFromComputer(context: Context) {
            val source = File(context.getExternalFilesDir(null), "import")
            if (!source.isDirectory) return
            val target = dataDir(context).apply { mkdirs() }
            try {
                for (name in listOf("config.json", "state.json", "selection.json")) {
                    val file = File(source, name)
                    if (file.isFile) file.copyTo(File(target, name), overwrite = true)
                }
                File(source, "accounts").takeIf { it.isDirectory }
                    ?.copyRecursively(File(target, "accounts"), overwrite = true)
                Log.i(TAG, "imported the data copied from the computer")
            } catch (e: Exception) {
                Log.e(TAG, "the import failed", e)
            } finally {
                source.deleteRecursively()
            }
        }

        @Synchronized
        fun stopCore() {
            if (mobile.Mobile.running()) mobile.Mobile.stop()
        }
    }
}
