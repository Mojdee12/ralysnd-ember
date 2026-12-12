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

        /** The app-lock marker Dart maintains (channel
         * "setWidgetLock" in MainActivity). */
        fun appLockEnabled(context: Context): Boolean =
            context.getSharedPreferences("ember_widget", Context.MODE_PRIVATE)
                .getBoolean("lock_enabled", false)

        // Build 2190 (LC4-1): the Lab marker and the
        // shade-stop sequence live in FILES in filesDir,
        // the EngineClaim precedent — Psiphon, Lantern,
        // URnetwork and Bridge run in their own processes
        // (:psiphon/:lantern/:urnetwork/:bridge in the
        // manifest), so an in-memory counter (LC3-2's
        // shape) advanced a copy MainActivity never read,
        // and a SharedPreferences marker read could serve
        // that process's stale cache. A file is read fresh
        // by every process; AtomicFile writes never tear.
        private const val LAB_MARKER_FILE = "dpi_lab_running"
        private const val LAB_STOP_SEQ_FILE = "lab_user_stop_seq"

        private fun labMarkerFile(context: Context) =
            File(context.filesDir, LAB_MARKER_FILE)

        private fun labStopSeqFile(context: Context) =
            File(context.filesDir, LAB_STOP_SEQ_FILE)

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
         * engine process reads; the SharedPreferences
         * pair is kept beside it for the main-process
         * readers that predate the file. Never throws:
         * a failed marker write must not break the
         * channel call that carries it.
         */
        fun setDpiLabRunning(context: Context, on: Boolean) {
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
                .putBoolean("dpi_lab_running", on)
                .putLong("dpi_lab_running_at", now)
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

        fun noteLabNotificationStop(context: Context) {
            if (!dpiLabRunning(context)) return
            try {
                synchronized(labStopSeqMonitor) {
                    val lockFile = File(
                        context.filesDir,
                        "$LAB_STOP_SEQ_FILE.lock",
                    )
                    java.io.RandomAccessFile(lockFile, "rw")
                        .use { raf ->
                            val lock = try {
                                raf.channel.lock()
                            } catch (e: Exception) {
                                // Fail open like EngineClaim:
                                // the increment proceeds
                                // unguarded rather than not
                                // landing at all.
                                null
                            }
                            try {
                                val next =
                                    labUserStopSeq(context)
                                        .coerceAtLeast(0L) + 1L
                                AtomicFile.writeText(
                                    labStopSeqFile(context),
                                    next.toString(),
                                )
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
            }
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
