package com.ralysnd.ember

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.net.VpnService
import android.util.Log
import android.widget.RemoteViews
import java.io.File

/**
 * The home-screen widget: one round button showing the
 * ACTUAL tunnel state and acting within its scope.
 *
 * Build 2095 (feature 5 + third-pass audit 7-1): the
 * upstream widget read and drove CoreService (Mozilla)
 * only — it showed OFF while any other engine carried the
 * tunnel, and its tap started Mozilla natively, bypassing
 * the app's single-tunnel arbitration and the app lock.
 * Now:
 *  - state: Mozilla's own state when Mozilla runs; any
 *    other engine's live VPN transport reads as CONNECTED;
 *  - tap: Mozilla up → stop Mozilla (its own scope, like
 *    the QS tile); another engine up → open the app (the
 *    widget never toggles another engine natively); a PIN
 *    lock set → open the app (the lock gates the tap);
 *    otherwise → start Mozilla, the widget's engine.
 */
class ConnectWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val shown = current(context)
        synchronized(Companion) { last = shown }
        manager.updateAppWidget(ids, views(context, shown))
    }

    /**
     * The button's tap. Not exported (unlike the provider, which receives
     * the system's broadcasts), so other apps cannot turn the VPN on or off.
     */
    class Toggle : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != ACTION_TOGGLE) return
            when {
                // App lock set: the tap only opens the app —
                // the PIN gates any connect (feature 5).
                appLockEnabled(context) -> openApp(context)
                // Build 2190 (LC2-1): a DPI Lab run is
                // active — the tap opens the app instead of
                // landing a Mozilla start/stop mid-run
                // (this entry never reaches Dart). In the
                // app, a connect/stop cancels the run
                // honestly through the Dart gate.
                dpiLabRunning(context) -> openApp(context)
                CoreService.on -> CoreService.turnOff(context)
                // Another engine holds the tunnel: never
                // start Mozilla over it (arbitration) — the
                // app owns switching.
                vpnTransportUp(context) -> openApp(context)
                CoreService.usesVpn(context) && VpnService.prepare(context) != null -> {
                    // The VPN permission is asked in the app.
                    openApp(context)
                }
                else -> {
                    try {
                        CoreService.turnOn(context)
                    } catch (e: Exception) {
                        // Android refused to start the service from here: the app
                        // opens, and its button turns it on.
                        Log.w(TAG, "starting the service failed; opening the app", e)
                        openApp(context)
                    }
                }
            }
            updateAll(context)
        }

        private fun openApp(context: Context) =
            ConnectWidget.openApp(context)
    }

    /** What the button shows; [needsApp]: a tap opens the app (no VPN permission). */
    private data class Shown(val state: Int, val needsApp: Boolean)

    companion object {
        private const val TAG = "ConnectWidget"
        // Build 2095: renamed from the upstream
        // com.arman.firefoxvpn.* to the app's own prefix.
        private const val ACTION_TOGGLE = "com.ralysnd.ember.WIDGET_TOGGLE"

        private const val OFF = 0
        private const val CONNECTING = 1
        private const val CONNECTED = 2

        /** What the widgets show now, so unchanged states are not sent again. */
        private var last: Shown? = null

        /** True while any network carries the VPN transport. */
        fun vpnTransportUp(context: Context): Boolean {
            val cm = context.getSystemService(ConnectivityManager::class.java)
                ?: return false
            return try {
                cm.allNetworks.any { network ->
                    cm.getNetworkCapabilities(network)
                        ?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
                }
            } catch (e: Exception) {
                false
            }
        }

        /**
         * Build 2191 (R2191-1 round 10): the VPN
         * transport's owner/session identity — one
         * entry per VPN-transport network (the network
         * handle, the owner uid where the platform
         * exposes it, the transport-info string where
         * it exposes that (the VPN session identity
         * rides its toString; the class itself is not
         * public API), and the link
         * properties that name the session: interface,
         * MTU, DNS servers, routes, link addresses,
         * domains), sorted and joined; "" when no VPN
         * transport is up, "unreadable" when the read
         * itself failed. The boolean above saturated
         * under a borrowed foreign baseline: another
         * app's VPN dying and a second foreign tunnel
         * (or the same app on a different
         * profile/exit) rising between Lab probes kept
         * transport up and moved no leg, so verdicts
         * recorded across the egress change. The Lab
         * baselines this string at run start and
         * cancels per probe on any change. Volatile
         * capability figures (bandwidth estimates,
         * signal) are deliberately excluded — they move
         * inside one session and prove nothing. The
         * string is compared in memory only: never
         * journaled, persisted or sent anywhere (the
         * privacy law — it can name another app's uid
         * and its tunnel's DNS/routes).
         *
         * Build 2191 (R2191-1 round 11): the identity
         * also carries the UNDERLYING physical path —
         * the default (active) network's handle plus
         * every validated non-VPN internet network
         * (handle / transports / interface) — appended
         * only while a VPN transport is up, so a
         * SET-CHANGING Wi-Fi<->cellular handover the
         * foreign VPN absorbs without a
         * link-properties update (one that drops or
         * replaces a validated network, or moves the
         * default network) still moves the identity
         * per probe. Round 12 scope, stated exactly:
         * the segment names the validated SET, not
         * the underlay in use — a roam between two
         * already-validated networks keeps the same
         * sorted set and moves no leg, and a handover
         * over unvalidated underlays is likewise
         * invisible. Unvalidated internet networks
         * are deliberately NOT included (round-12
         * decision): a standby unvalidated cellular
         * network routinely appears/disappears beside
         * validated Wi-Fi and captive-portal networks
         * come and go, so including them would move
         * the identity — and false-cancel a borrowed
         * run — on appearance alone, while the gain
         * is only set-changing unvalidated handovers
         * (roam-in-set stays invisible either way).
         * The residual is named in the Lab journal
         * when a foreign transport is borrowed.
         * Observable limit, stated plainly: the
         * platform exposes NO underlying-network or
         * egress identity for another app's VPN (no
         * getter beside the owner-only
         * VpnService.setUnderlyingNetworks;
         * LinkProperties and NetworkCapabilities carry
         * no underlying-network field in the public
         * API), so an in-session foreign egress
         * switch reusing the same TUN over the same
         * underlying path (persist-tun reconnect,
         * MOBIKE / endpoint roaming to a different
         * exit) remains invisible to every leg — the
         * underlying set above is the best signal the
         * platform offers, not proof of the far end.
         */
        fun vpnTransportIdentity(context: Context): String {
            val cm = context.getSystemService(ConnectivityManager::class.java)
                ?: return "unreadable"
            return try {
                val networks = cm.allNetworks
                val vpnEntries = networks.mapNotNull { network ->
                    val caps = cm.getNetworkCapabilities(network)
                        ?: return@mapNotNull null
                    if (!caps.hasTransport(
                            NetworkCapabilities.TRANSPORT_VPN,
                        )
                    ) {
                        return@mapNotNull null
                    }
                    val ownerUid =
                        if (Build.VERSION.SDK_INT >=
                            Build.VERSION_CODES.Q
                        ) {
                            caps.ownerUid
                        } else {
                            -1
                        }
                    val transportInfo =
                        if (Build.VERSION.SDK_INT >=
                            Build.VERSION_CODES.S
                        ) {
                            caps.transportInfo?.toString() ?: ""
                        } else {
                            ""
                        }
                    val link = cm.getLinkProperties(network)
                    listOf(
                        network.toString(),
                        ownerUid.toString(),
                        transportInfo,
                        link?.interfaceName ?: "",
                        (link?.mtu ?: 0).toString(),
                        link?.dnsServers
                            ?.map { it.hostAddress ?: "" }
                            ?.sorted()
                            ?.joinToString(",") ?: "",
                        link?.routes
                            ?.map {
                                "${it.destination}/" +
                                    "${it.gateway?.hostAddress}/" +
                                    "${it.`interface`}"
                            }
                            ?.sorted()
                            ?.joinToString(",") ?: "",
                        link?.linkAddresses
                            ?.map { it.toString() }
                            ?.sorted()
                            ?.joinToString(",") ?: "",
                        link?.domains ?: "",
                    ).joinToString("|")
                }
                if (vpnEntries.isEmpty()) {
                    ""
                } else {
                    // Round 11: the underlying physical
                    // path beside the TUN identity (see
                    // the observable limit above) —
                    // validated non-VPN internet
                    // networks only, so a standby
                    // cellular network appearing beside
                    // the validated Wi-Fi does not
                    // false-cancel, while the
                    // set-changing handover that
                    // drops/replaces the validated
                    // set (or moves the default
                    // network) does move it. A roam
                    // inside the validated set does
                    // not (round 12, see above).
                    val underlying = networks.mapNotNull { network ->
                        val caps = cm.getNetworkCapabilities(network)
                            ?: return@mapNotNull null
                        if (caps.hasTransport(
                                NetworkCapabilities.TRANSPORT_VPN,
                            ) ||
                            !caps.hasCapability(
                                NetworkCapabilities
                                    .NET_CAPABILITY_INTERNET,
                            ) ||
                            !caps.hasCapability(
                                NetworkCapabilities
                                    .NET_CAPABILITY_VALIDATED,
                            )
                        ) {
                            return@mapNotNull null
                        }
                        val transports = listOf(
                            NetworkCapabilities.TRANSPORT_WIFI,
                            NetworkCapabilities.TRANSPORT_CELLULAR,
                            NetworkCapabilities.TRANSPORT_ETHERNET,
                            NetworkCapabilities.TRANSPORT_BLUETOOTH,
                        ).filter { caps.hasTransport(it) }
                            .joinToString(",")
                        listOf(
                            network.toString(),
                            transports,
                            cm.getLinkProperties(network)
                                ?.interfaceName ?: "",
                        ).joinToString("|")
                    }.sorted().joinToString(";")
                    vpnEntries.sorted().joinToString(";") +
                        "#under:" +
                        (cm.activeNetwork?.toString() ?: "") +
                        "/" + underlying
                }
            } catch (e: Exception) {
                "unreadable"
            }
        }

        /** The app-lock marker Dart maintains (channel
         * "setWidgetLock" in MainActivity). */
        fun appLockEnabled(context: Context): Boolean =
            context.getSharedPreferences("ember_widget", Context.MODE_PRIVATE)
                .getBoolean("lock_enabled", false)

        // Build 2190 (LC4-1): the Lab marker and the
        // shade-stop sequence live in FILES, the
        // EngineClaim precedent — Psiphon, Lantern,
        // URnetwork and Bridge run in their own processes
        // (:psiphon/:lantern/:urnetwork/:bridge in the
        // manifest), so an in-memory counter (LC3-2's
        // shape) advanced a copy MainActivity never read,
        // and a SharedPreferences marker read could serve
        // that process's stale cache. A file is read fresh
        // by every process; AtomicFile writes never tear.
        // Build 2191 (SA-5): the files live in
        // noBackupFilesDir, not filesDir. The backup XML
        // excludes name the marker/sequence/lock exactly,
        // but an Auto Backup exclude `path` does not
        // support wildcards, so the AtomicFile temp-orphan
        // excludes (dpi_lab_running.<pid>.<tid>.tmp) may
        // be inert on-platform and an orphan could ride a
        // backup / device transfer. noBackupFilesDir is
        // excluded from both by construction, and
        // AtomicFile puts its temp beside the target, so
        // marker, sequence, lock and temps are all out.
        // The XML excludes stay as defence in depth for
        // the legacy filesDir copies below (a backup taken
        // before the first post-update access, or restored
        // onto a new phone, can still carry them).
        private const val LAB_MARKER_FILE = "dpi_lab_running"
        private const val LAB_STOP_SEQ_FILE = "lab_user_stop_seq"

        private fun labMarkerFile(context: Context): File {
            purgeLegacyLabFiles(context)
            return File(context.noBackupFilesDir, LAB_MARKER_FILE)
        }

        private fun labStopSeqFile(context: Context): File {
            purgeLegacyLabFiles(context)
            return File(context.noBackupFilesDir, LAB_STOP_SEQ_FILE)
        }

        private fun labStopSeqLockFile(context: Context): File {
            purgeLegacyLabFiles(context)
            return File(
                context.noBackupFilesDir,
                "$LAB_STOP_SEQ_FILE.lock",
            )
        }

        /**
         * Build 2191 (SA-5): migration off filesDir. On
         * first access in each process the legacy copies
         * 2190 wrote — marker, sequence, sequence lock and
         * their AtomicFile temp orphans — are deleted,
         * never read: the noBackupFilesDir file is the
         * only authority, so a legacy (or backup-restored)
         * marker can never gate and a legacy sequence can
         * never be mistaken for an advance. Discarding
         * both is safe across the update: installing it
         * kills every app process, which ends any Lab run
         * (the run, its Dart sequence snapshot and its
         * heartbeat all live in those processes), so there
         * is no live run for a reset sequence to confuse —
         * the next run snapshots the fresh sequence at its
         * start — and a surviving marker would only be a
         * stale gate for up to its 30-minute bound with no
         * run behind it. Best effort and idempotent across
         * processes (concurrent deletes of the same legacy
         * names are harmless, and the purge never touches
         * the live noBackupFilesDir files).
         * Build 2191 (R2191-2): File.delete() reports
         * failure by returning false, not by throwing, so
         * the purged flag is set only when every legacy
         * file is proven absent after its delete attempt
         * (delete() true, or the file no longer exists —
         * including a concurrent process winning the
         * delete). Any file still present, or a directory
         * listing that fails on an existing legacy dir
         * (tmp orphans then unproven), leaves the flag
         * unset so the next access — and every later
         * process — retries.
         */
        @Volatile
        private var legacyLabFilesPurged = false
        private val legacyLabPurgeMonitor = Any()

        private fun deleteLegacyLabFile(file: File): Boolean =
            file.delete() || !file.exists()

        private fun purgeLegacyLabFiles(context: Context) {
            if (legacyLabFilesPurged) return
            synchronized(legacyLabPurgeMonitor) {
                if (legacyLabFilesPurged) return
                try {
                    val legacyDir = context.filesDir
                    var allGone = true
                    listOf(
                        File(legacyDir, LAB_MARKER_FILE),
                        File(legacyDir, LAB_STOP_SEQ_FILE),
                        File(legacyDir, "$LAB_STOP_SEQ_FILE.lock"),
                    ).forEach { f ->
                        if (!deleteLegacyLabFile(f)) allGone = false
                    }
                    val legacyFiles = legacyDir.listFiles()
                    if (legacyFiles == null) {
                        if (legacyDir.exists()) allGone = false
                    } else {
                        legacyFiles.forEach { f ->
                            if ((f.name.startsWith(
                                    "$LAB_MARKER_FILE.",
                                ) || f.name.startsWith(
                                    "$LAB_STOP_SEQ_FILE.",
                                )) && f.name.endsWith(".tmp")
                            ) {
                                if (!deleteLegacyLabFile(f)) {
                                    allGone = false
                                }
                            }
                        }
                    }
                    if (allGone) legacyLabFilesPurged = true
                } catch (e: Exception) {
                    Log.w(TAG, "purging legacy Lab files failed", e)
                }
            }
        }

        /**
         * Build 2190 (LC2-1): the DPI Lab marker Dart
         * maintains (channel "setDpiLabRunning" in
         * MainActivity, written by [setDpiLabRunning]).
         * A marker older than 30 minutes is stale
         * (process killed mid-run; the shell also clears
         * it at start) and no longer gates.
         * Build 2190 (LC3-5): the age is bounded on BOTH
         * sides — a future timestamp (clock rollback)
         * is stale too, never a gate that outlives the
         * 30 minutes by the size of the rollback.
         * Build 2190 (LC4-1): read from the marker file
         * fresh on every call — no per-process cache can
         * hide a marker set after this process started.
         * The file holds the set/heartbeat timestamp in
         * ms, or 0 when no run is active.
         */
        fun dpiLabRunning(context: Context): Boolean {
            val at = try {
                val f = labMarkerFile(context)
                if (f.exists()) {
                    f.readText().trim().toLongOrNull() ?: 0L
                } else {
                    0L
                }
            } catch (e: Exception) {
                0L
            }
            if (at == 0L) return false
            val ageMs = System.currentTimeMillis() - at
            return ageMs in 0 until 30 * 60 * 1000L
        }

        /**
         * Build 2190 (LC4-1): writes the Lab marker —
         * the file is the cross-process authority every
         * engine process reads. Never throws: a failed
         * marker write must not break the channel call
         * that carries it.
         *
         * Build 2191 (SA-5): the SharedPreferences copy
         * 2190 also wrote beside the file is gone. No
         * reader ever read it (the file is the
         * authority), but "ember_widget" rides backup /
         * device transfer — its other key, the app-lock
         * marker "lock_enabled", is user-meaningful, so
         * the whole prefs file cannot be excluded — and
         * the marker pair rode with it. The copy is no
         * longer written, and the keys 2190 left on
         * existing installs are removed here so they
         * stop riding backups too; "lock_enabled" is
         * untouched.
         */
        /**
         * Build 2191 (R2191-1 round 3): the on-since of
         * the Mozilla session that was already up when
         * the current Lab marker was set (0 = none was).
         * Snapshotted by the run-start set below — never
         * by a heartbeat refresh — in this process,
         * which is also CoreService's and MainActivity's:
         * the marker set, the widget/QS receivers and
         * the service commands all run on the platform
         * thread, so the snapshot is serialized against
         * every turnOn. CoreService's stand-down reads
         * it to tell a pre-marker session (adopted by
         * the run as borrowed; its delayed service
         * command must complete, not be undone) from a
         * start that transitioned after the marker
         * (undone, as round 2 shipped). A process death
         * clears it with the session itself.
         */
        @Volatile
        var labMarkerOnSinceAtSet: Long = 0L
            private set

        fun setDpiLabRunning(
            context: Context,
            on: Boolean,
            heartbeat: Boolean = false,
        ) {
            // Round 3: only the run-start set snapshots
            // the pre-marker session; a heartbeat set
            // refreshes freshness and must never
            // re-snapshot over the capture (a session
            // started mid-run would then read as
            // pre-marker). Clearing drops the capture
            // with the marker.
            if (on && !heartbeat) {
                labMarkerOnSinceAtSet =
                    if (CoreService.on) CoreService.onSinceMs else 0L
                // Build 2191 (R2191-1 round 6): repair a
                // corrupt / exhausted stop sequence BEFORE
                // the marker lands — and therefore before
                // Dart's baseline snapshot, which is taken
                // after this set returns. Only with no
                // fresh marker up: a fresh marker means a
                // run may hold a baseline, and resetting
                // under it could hide an advance (or fake
                // one). This handler, the receivers and
                // the service commands are platform-thread
                // serialized, and a cross-process note
                // seeing no fresh marker stands down
                // without writing, so no advance can race
                // the repair.
                if (!dpiLabRunning(context)) {
                    repairLabStopSeq(context)
                }
            } else if (!on) {
                labMarkerOnSinceAtSet = 0L
                // Round 6: the shell-start clear (no
                // fresh marker — a dead process's marker
                // is absent or stale by the time the
                // shell re-inits, and a fresh one is
                // cleared below and repaired at the next
                // run-start set instead) repairs too, so
                // a corrupt sequence is healed at launch,
                // not only at the next run. The run-end
                // clear finds its own marker still fresh
                // and never repairs under the baseline
                // that just ended.
                if (!dpiLabRunning(context)) {
                    repairLabStopSeq(context)
                }
            }
            val now = System.currentTimeMillis()
            try {
                AtomicFile.writeText(
                    labMarkerFile(context),
                    if (on) now.toString() else "0",
                )
            } catch (e: Exception) {
                Log.w(TAG, "writing the Lab marker failed", e)
            }
            context.getSharedPreferences(
                "ember_widget", Context.MODE_PRIVATE,
            ).edit()
                .remove("dpi_lab_running")
                .remove("dpi_lab_running_at")
                .apply()
        }

        /**
         * Build 2190 (LC3-2): the shared other-engine
         * shade-stop sequence. A Psiphon/Lantern/OpenVPN/
         * UR/Bridge notification Disconnect (no origin
         * extra; app and claim-displacement stops carry
         * one) advances it ONLY while the Lab marker is
         * active — Dart snapshots it at run start and
         * cancels the run honestly when it advances,
         * instead of recording the post-stop network as
         * verdicts. Reported in xrayState (MainActivity).
         * Build 2190 (LC4-1): file-based and monotonic
         * across processes (see LAB_MARKER_FILE above);
         * the increment runs under the EngineClaim
         * two-level lock shape (in-process monitor plus
         * a FileLock on a sibling lock file) so two
         * engine processes noting at once cannot lose
         * an advance. A failed/corrupt read reports -1
         * (LC4-2) — distinguishable from a real 0, so
         * Dart never reads it as an advance.
         */
        private val labStopSeqMonitor = Any()

        fun labUserStopSeq(context: Context): Long = try {
            val f = labStopSeqFile(context)
            if (f.exists()) {
                f.readText().trim().toLongOrNull() ?: -1L
            } else {
                0L
            }
        } catch (e: Exception) {
            -1L
        }

        /**
         * Build 2191 (R2191-1 round 6): repairs an
         * unreadable or exhausted stop sequence to the
         * sane baseline 0. Round 5 made a corrupt
         * previous value write NOTHING (never coerced
         * down to an invisible advance) — honest
         * mid-run, but permanent: nothing ever rewrote
         * the file, so one corruption (or a sequence
         * reaching Long.MAX_VALUE, which likewise
         * cannot advance) bricked every later Lab run
         * at its start sample and stood down every
         * adopted landing, clear-data the only
         * recovery. The repair runs ONLY from
         * [setDpiLabRunning] with no fresh marker up
         * (run-start set before the marker lands, or
         * the shell-start clear) — outside any run, so
         * no Dart baseline can be confused by the
         * reset, and before the next baseline snapshot
         * is taken. A readable, advanceable value is
         * left exactly as it is (monotonicity across
         * runs is preserved). Same two-level lock as
         * the note, so a cross-process note cannot
         * interleave; a failed repair write leaves the
         * file unreadable, the run-start sample fails
         * and aborts honestly, and the next set/clear
         * retries — never a silent pass.
         */
        private fun repairLabStopSeq(context: Context) {
            try {
                synchronized(labStopSeqMonitor) {
                    val lockFile = labStopSeqLockFile(context)
                    java.io.RandomAccessFile(lockFile, "rw")
                        .use { raf ->
                            val lock = try {
                                raf.channel.lock()
                            } catch (e: Exception) {
                                null
                            }
                            try {
                                val previous =
                                    labUserStopSeq(context)
                                if (previous < 0L ||
                                    previous == Long.MAX_VALUE
                                ) {
                                    AtomicFile.writeText(
                                        labStopSeqFile(context),
                                        "0",
                                    )
                                }
                            } finally {
                                try {
                                    lock?.release()
                                } catch (e: Exception) {
                                    // Released by the
                                    // channel close anyway.
                                }
                            }
                        }
                }
            } catch (e: Exception) {
                Log.w(TAG, "repairing the Lab stop sequence failed", e)
            }
        }

        /**
         * Build 2191 (R2191-1 round 5): returns
         * PROVEN advance — the write landed and a
         * re-read under the same lock shows a value
         * strictly greater than the readable value
         * before it. The old Unit shape swallowed
         * every failure and the adopted landing
         * claimed regardless: a corrupt seq file
         * read -1, was coerced to 0 and wrote 1 —
         * at or below any baseline >= 1, so the
         * advance was invisible and later samples
         * read a healthy-looking 1 (no sample-failed
         * cancel either); a failed AtomicFile write
         * left the seq unmoved. Either way the
         * claim/TUN landed mid-sweep with no cancel.
         * Now an unreadable previous value (corrupt
         * / negative / failed read, or a value that
         * cannot advance) writes NOTHING — never
         * coerced down to an invisible value; the
         * file stays unreadable, so Dart's sample
         * fails and cancels honestly — and reports
         * unproven, as do a stale/absent marker, a
         * failed write and a re-read that does not
         * prove the advance. Shade-stop / revoke
         * callers ignore the result (the stop is
         * already landing; there is nothing to undo
         * toward) — round 6: Dart's per-probe
         * external-disappearance leg is their
         * discriminator when this write fails, so an
         * unproven advance no longer lands invisibly;
         * the adopted landing stands down instead of
         * claiming when unproven.
         */
        fun noteLabNotificationStop(context: Context): Boolean {
            if (!dpiLabRunning(context)) return false
            return try {
                synchronized(labStopSeqMonitor) {
                    val lockFile = labStopSeqLockFile(context)
                    java.io.RandomAccessFile(lockFile, "rw")
                        .use { raf ->
                            val lock = try {
                                raf.channel.lock()
                            } catch (e: Exception) {
                                // Fail open like EngineClaim:
                                // the increment proceeds
                                // unguarded rather than not
                                // landing at all. The re-read
                                // below still has to prove
                                // the advance.
                                null
                            }
                            try {
                                val previous =
                                    labUserStopSeq(context)
                                if (previous < 0L ||
                                    previous == Long.MAX_VALUE
                                ) {
                                    false
                                } else {
                                    val next = previous + 1L
                                    AtomicFile.writeText(
                                        labStopSeqFile(context),
                                        next.toString(),
                                    )
                                    labUserStopSeq(context) > previous
                                }
                            } finally {
                                try {
                                    lock?.release()
                                } catch (e: Exception) {
                                    // Released by the
                                    // channel close anyway.
                                }
                            }
                        }
                }
            } catch (e: Exception) {
                Log.w(TAG, "noting a Lab shade stop failed", e)
                false
            }
        }

        /**
         * Build 2191 (R2191-1 round 4): a user connect
         * LANDING during a Lab run advances the same
         * sequence a shade stop does. The one landing
         * Dart cannot see coming is CoreService's
         * adopted fall-through: a pre-marker widget/QS
         * tap whose service command was still
         * undelivered when the run took its baseline
         * completes the normal path (claim, TUN) when
         * delivery finally executes — mid-sweep, it
         * churns every later probe and its claim can
         * displace a second borrowed session (Xray)
         * with origin=app, so no stop sequence moved
         * and nothing cancelled. That landing is a
         * user connect landing, so it cancels the run
         * honestly exactly as a shade stop does: Dart's
         * per-probe / poll / phase checks see the
         * advance past the run-start snapshot, cancel,
         * and drop the verdicts measured across it.
         * Delivery BEFORE the run-start reads is
         * absorbed harmlessly — both reads and the
         * baseline snapshot carry the advanced value,
         * so no spurious cancel fires (delivery
         * between the two reads aborts the start
         * honestly on the seq change, and the user
         * reruns over the now-stable borrowed
         * session). A second advance (a shade stop
         * racing the landing) is harmless: the
         * discriminator is strictly-greater, and the
         * cancel latch fires once. The already-adopted
         * duplicate leg never calls this — a stable
         * borrowed session stays borrowed.
         */
        fun noteLabUserConnectLanding(context: Context): Boolean =
            noteLabNotificationStop(context)

        /**
         * Build 2191 (R2191-1 round 5): a revoke-class
         * session death advances the same sequence. A
         * borrowed session ended by system revoke —
         * user disconnect in the system VPN dialog,
         * another app's prepare(), a successor TUN
         * revoking this interface — ran onRevoke ->
         * turnOff/stopTunnel with no advance, and no
         * Dart leg watches external disappearance:
         * probes before and after measured
         * through-tunnel then direct/other-tunnel and
         * every verdict recorded, no cancel. Every
         * VpnService's onRevoke notes here first
         * (marker-gated inside, so a revoke outside a
         * run writes nothing; a revoke caused by a
         * Dart connect that already cancelled the run
         * advances harmlessly — the latch fires
         * once). Dart's per-probe / poll / phase
         * checks then cancel and drop the verdicts
         * measured across the death, exactly as for
         * a shade stop.
         */
        fun noteLabRevokeStop(context: Context) {
            noteLabNotificationStop(context)
        }

        /**
         * Build 2190 (LC3-5): a notification action that
         * stands down for a Lab run (Mozilla Disconnect,
         * Xray Resume) opens the app instead of silently
         * doing nothing — in the app the same action
         * cancels the run honestly through the Dart gate,
         * so the tap is never a dead button.
         */
        fun openApp(context: Context) {
            try {
                context.startActivity(
                    appIntent(context)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            } catch (e: Exception) {
                Log.w(TAG, "opening the app failed", e)
            }
        }

        /**
         * Shows the current state on every widget. Cheap when nothing
         * changed, so CoreService may call it on every poll.
         */
        fun updateAll(context: Context) {
            val app = context.applicationContext
            val shown = current(app)
            synchronized(this) {
                if (shown == last) return
                last = shown
            }
            try {
                val manager = AppWidgetManager.getInstance(app) ?: return
                val ids = manager.getAppWidgetIds(ComponentName(app, ConnectWidget::class.java))
                if (ids.isNotEmpty()) manager.updateAppWidget(ids, views(app, shown))
            } catch (e: Exception) {
                Log.w(TAG, "updating the widgets failed", e)
            }
        }

        private fun current(context: Context): Shown {
            val state = when {
                CoreService.on && CoreService.connected -> CONNECTED
                CoreService.on -> CONNECTING
                // Build 2095 (audit 7-1): another engine's
                // tunnel is a connection, not "off".
                vpnTransportUp(context) -> CONNECTED
                else -> OFF
            }
            // Asked only while off: a tap then turns it on.
            val needsApp = state == OFF && CoreService.usesVpn(context) && VpnService.prepare(context) != null
            return Shown(state, needsApp)
        }

        private fun views(context: Context, shown: Shown): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_connect)
            views.setImageViewResource(
                R.id.widget_button,
                when (shown.state) {
                    CONNECTED -> R.drawable.widget_button_on
                    CONNECTING -> R.drawable.widget_button_connecting
                    else -> R.drawable.widget_button_off
                },
            )
            views.setContentDescription(
                R.id.widget_button,
                context.getString(if (shown.state == OFF) R.string.widget_connect else R.string.widget_disconnect),
            )
            // Without the VPN permission the tap opens the app directly (an
            // activity started from a broadcast may be blocked); otherwise
            // it toggles in the background.
            val tap = if (shown.needsApp) {
                PendingIntent.getActivity(
                    context, 0, appIntent(context),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
            } else {
                PendingIntent.getBroadcast(
                    context, 0, Intent(context, Toggle::class.java).setAction(ACTION_TOGGLE),
                    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
            }
            views.setOnClickPendingIntent(R.id.widget_button, tap)
            return views
        }

        private fun appIntent(context: Context) =
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
}
