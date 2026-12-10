package com.ralysnd.ember.bridgeplugin

import android.content.Context
import android.util.Log
import io.nekohasekai.libbox.CommandClient
import io.nekohasekai.libbox.CommandClientHandler
import io.nekohasekai.libbox.CommandClientOptions
import io.nekohasekai.libbox.CommandServer
import io.nekohasekai.libbox.CommandServerHandler
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.LogIterator
import io.nekohasekai.libbox.OutboundGroupItemIterator
import io.nekohasekai.libbox.OutboundGroupIterator
import io.nekohasekai.libbox.PlatformInterface
import io.nekohasekai.libbox.SetupOptions
import io.nekohasekai.libbox.StatusMessage
import io.nekohasekai.libbox.StringIterator
import io.nekohasekai.libbox.SystemProxyStatus
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Build 2181 (F9): the in-process libbox lifecycle for the L3
 * bridge, living in the :bridge process (see BridgeVpnService).
 *
 * Build 2182: moved into the plugin dex
 * (com.ralysnd.ember.bridgeplugin, assets/libbox-bridge.dex)
 * — this file MUST NOT be compiled into the main dex: its
 * libbox imports would put libbox's go.* back on the main
 * classpath and kill Mozilla's core at startup (2182 cause).
 * The main dex reaches it only through BridgeEngine, via
 * reflection from BridgeVpnService.
 *
 * API note — the design §6.2 sketch named `Libbox.setup`,
 * `new Service(...)`, `start()`, `stop()`, `close()`; the
 * 1.14.4 source has no `Service` type. The real API is
 * `Libbox.setup(SetupOptions)` +
 * `Libbox.newCommandServer(handler, platformInterface)` +
 * `CommandServer.start()` /
 * `startOrReloadService(config, null)` /
 * `closeService()` / `close()`, with a `CommandClient`
 * subscribed to `CommandStatus` for the proof signal. All
 * calls below are against the generated Java API of the AAR
 * built from the pinned 1.14.4 source (javap-verified
 * 2026-12-10; see build2181-wf9-log.md).
 *
 * The proof signal: the client's writeStatus() reports
 * uplinkTotal/downlinkTotal; the session is PROVEN only
 * when either total is > 0 — process start alone never
 * proves traffic (same honesty rule as connect).
 */
class BridgeCore(
    private val context: Context,
    private val platformInterface: PlatformInterface,
    private val listener: Listener,
) {

    interface Listener {
        /** Real traffic flowed through the bridge (totals in bytes). */
        fun onTrafficProven(upBytes: Long, downBytes: Long)

        /** Traffic totals moved (proven or not); for the state snapshot. */
        fun onTrafficTotals(upBytes: Long, downBytes: Long)

        /** libbox asked the service to stop (e.g. command-client close). */
        fun onServiceStopRequested()

        /** A libbox-side error that ends the session. */
        fun onFatalError(message: String)
    }

    companion object {
        private const val TAG = "BridgeCore"

        /** Libbox.setup is once-per-process; the :bridge process restarts with the service. */
        private val setupDone = AtomicBoolean(false)

        fun baseDir(context: Context): File =
            File(context.filesDir, "bridge").apply { mkdirs() }
    }

    @Volatile
    var trafficProven = false
        private set

    @Volatile
    var upBytes: Long = 0
        private set

    @Volatile
    var downBytes: Long = 0
        private set

    private var server: CommandServer? = null
    private var client: CommandClient? = null
    private var lastConfig: String? = null

    private val serverHandler = object : CommandServerHandler {
        override fun connectSSHAgent(): Int {
            throw Exception("SSH agent is not supported by the bridge")
        }

        override fun getSystemProxyStatus(): SystemProxyStatus? = null

        override fun serviceReload() {
            // A reload re-applies the last config; the bridge
            // session is single-config, so this is a restart.
            try {
                lastConfig?.let { server?.startOrReloadService(it, null) }
            } catch (e: Exception) {
                Log.w(TAG, "serviceReload failed", e)
                listener.onFatalError("libbox reload failed: ${e.message}")
            }
        }

        override fun serviceStop() {
            listener.onServiceStopRequested()
        }

        override fun setSystemProxyEnabled(enabled: Boolean) {
            // The bridge never touches the system proxy.
        }

        override fun triggerNativeCrash() {
            throw Exception("native crash trigger is not supported by the bridge")
        }

        override fun writeDebugMessage(message: String) {
            Log.d(TAG, message)
        }
    }

    private val clientHandler = object : CommandClientHandler {
        override fun clearLogs() {}

        override fun connected() {}

        override fun disconnected(message: String) {
            if (message.isNotEmpty()) {
                Log.w(TAG, "command client disconnected: $message")
            }
        }

        override fun initializeClashMode(
            groups: StringIterator,
            selected: String,
        ) {
        }

        override fun setDefaultLogLevel(level: Int) {}

        override fun updateClashMode(mode: String) {}

        override fun writeConnectionEvents(events: io.nekohasekai.libbox.ConnectionEvents) {}

        override fun writeGroups(groups: OutboundGroupIterator) {}

        override fun writeLogs(logs: LogIterator) {
            // Log lines are NOT retained (privacy law: no
            // activity/destination logging); they are dropped.
        }

        override fun writeOutbounds(outbounds: OutboundGroupItemIterator) {}

        override fun writeStatus(status: StatusMessage) {
            val up = status.uplinkTotal
            val down = status.downlinkTotal
            upBytes = up
            downBytes = down
            listener.onTrafficTotals(up, down)
            // Build 2181 FIX (review H1): the proof needs a
            // REPLY through the tunnel — downlink bytes. Uplink
            // alone proves nothing: a peer that completes the
            // handshake but returns nothing (no egress, return
            // traffic dropped) still sends bytes into the
            // tunnel (e.g. DNS queries), which used to stamp
            // the session verified and skip the normal
            // WireGuard fallback. The uplink total is still
            // recorded above; only the proof requires down > 0.
            if (!trafficProven && status.trafficAvailable && down > 0) {
                trafficProven = true
                listener.onTrafficProven(up, down)
            }
        }
    }

    /**
     * One-time libbox setup for this process. With
     * CommandServerListenPort unset (0) the command server
     * listens on a unix socket at <basePath>/command.sock and
     * the in-process client dials it — no TCP port is opened
     * (setup.go / command_client.go, 1.14.4 source).
     */
    @Throws(Exception::class)
    fun ensureSetup() {
        if (setupDone.get()) return
        val base = baseDir(context)
        val options = SetupOptions().apply {
            basePath = base.absolutePath
            workingPath = File(base, "work").apply { mkdirs() }.absolutePath
            tempPath = File(base, "tmp").apply { mkdirs() }.absolutePath
            fixAndroidStack = true
            commandServerListenPort = 0
            commandServerSecret = UUID.randomUUID().toString()
            logMaxLines = 1000
            appVersion = try {
                context.packageManager.getPackageInfo(
                    context.packageName, 0,
                ).versionName ?: "2182"
            } catch (_: Exception) {
                "2182"
            }
        }
        Libbox.setup(options)
        setupDone.set(true)
        Log.i(TAG, "libbox ${Libbox.version()} setup done (base=${base.absolutePath})")
    }

    @Throws(Exception::class)
    fun start(configJson: String) {
        ensureSetup()
        lastConfig = configJson
        trafficProven = false
        upBytes = 0
        downBytes = 0
        if (server == null) {
            val created = Libbox.newCommandServer(serverHandler, platformInterface)
            created.start()
            server = created
            val options = CommandClientOptions().apply {
                addCommand(Libbox.CommandStatus)
                statusInterval = 1000L
            }
            val createdClient = Libbox.newCommandClient(clientHandler, options)
            createdClient.connect()
            client = createdClient
        }
        server?.startOrReloadService(configJson, null)
    }

    @Throws(Exception::class)
    fun stop() {
        try {
            server?.closeService()
        } finally {
            lastConfig = null
        }
    }

    fun close() {
        try {
            client?.disconnect()
        } catch (_: Exception) {
        }
        try {
            server?.close()
        } catch (_: Exception) {
        }
        client = null
        server = null
    }
}
