package com.ralysnd.ember.bridgeplugin

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.util.Log
import java.net.InetAddress
import java.net.InetSocketAddress
import io.nekohasekai.libbox.BridgeOptions
import io.nekohasekai.libbox.BridgeSession
import io.nekohasekai.libbox.ConnectionOwner
import io.nekohasekai.libbox.ExchangeContext
import io.nekohasekai.libbox.InterfaceUpdateListener
import io.nekohasekai.libbox.LocalDNSTransport
import io.nekohasekai.libbox.NeighborUpdateListener
import io.nekohasekai.libbox.NetworkInterface
import io.nekohasekai.libbox.NetworkInterfaceIterator
import io.nekohasekai.libbox.Notification
import io.nekohasekai.libbox.PlatformInterface
import io.nekohasekai.libbox.PlatformUser
import io.nekohasekai.libbox.ShellSession
import io.nekohasekai.libbox.StringIterator
import io.nekohasekai.libbox.TunOptions
import io.nekohasekai.libbox.WIFIState
import java.net.NetworkInterface as JNetworkInterface

/**
 * Build 2181 (F9): the libbox PlatformInterface for the L3
 * bridge. The SFA split: this wrapper owns everything EXCEPT
 * OpenTun, which only the owning VpnService can perform — the
 * service supplies [openTun] and [protectFd] as lambdas.
 *
 * Build 2182: moved into the plugin dex
 * (com.ralysnd.ember.bridgeplugin, assets/libbox-bridge.dex)
 * — this file MUST NOT be compiled into the main dex (see
 * BridgeCore.kt). The openTun lambda now comes from
 * BridgeEngine, which owns the TUN state.
 *
 * Two methods carry the F9 design's verdicts (see
 * build2181-f9-design.md):
 * - usePlatformBridge() returns FALSE always: the `bridge`
 *   outbound is root-only on Android (design §5) and is
 *   never emitted by the Dart config (no `bridge` outbound,
 *   no `fd` field, ever). createBridge() therefore throws
 *   rather than pretending to work.
 * - TailscaleHostname() returns "" — libbox falls back to
 *   os.Hostname(), then "sing-box" (endpoint.go:141-151);
 *   no device identifier is volunteered.
 *
 * No method here logs traffic, destinations, or DNS names
 * (privacy law, 2026-12-01).
 */
class BridgePlatformInterface(
    private val context: Context,
    private val openTun: (TunOptions) -> Int,
    private val protectFd: (Int) -> Boolean,
) : PlatformInterface {

    companion object {
        private const val TAG = "BridgePlatform"
    }

    /** A StringIterator over a fixed list (gobind Java interfaces are plain interfaces). */
    internal class ListStringIterator(
        private val values: List<String>,
    ) : StringIterator {
        private var index = 0
        override fun hasNext(): Boolean = index < values.size
        override fun len(): Int = values.size
        override fun next(): String = values[index++]
    }

    private fun stringIterator(values: List<String>): StringIterator =
        ListStringIterator(values)

    // -- DNS / local transport ------------------------------------------------

    override fun localDNSTransport(): LocalDNSTransport? = null

    // -- Interface control ----------------------------------------------------

    override fun usePlatformAutoDetectInterfaceControl(): Boolean = true

    override fun autoDetectInterfaceControl(fd: Int) {
        if (!protectFd(fd)) {
            throw Exception("VpnService.protect($fd) refused")
        }
    }

    // -- TUN -------------------------------------------------------------------

    override fun openTun(options: TunOptions): Int = openTun(options)

    // -- Connection owner ------------------------------------------------------

    override fun findConnectionOwner(
        protocol: Int,
        localAddr: String,
        localPort: Int,
        remoteAddr: String,
        remotePort: Int,
    ): ConnectionOwner {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            throw Exception("connection owner lookup needs Android 10+")
        }
        val cm = context.getSystemService(ConnectivityManager::class.java)
            ?: throw Exception("no ConnectivityManager")
        val uid = try {
            val local = InetSocketAddress(InetAddress.getByName(localAddr), localPort)
            val remote = InetSocketAddress(InetAddress.getByName(remoteAddr), remotePort)
            cm.getConnectionOwnerUid(protocol, local, remote)
        } catch (e: Exception) {
            throw Exception("getConnectionOwnerUid failed", e)
        }
        if (uid < 0) throw Exception("no owner for this connection")
        val owner = ConnectionOwner()
        owner.userId = uid
        val names = try {
            context.packageManager.getPackagesForUid(uid)?.toList().orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
        owner.setAndroidPackageNames(stringIterator(names))
        return owner
    }

    // -- Default-interface monitor ---------------------------------------------

    private val monitorCallbacks = mutableMapOf<InterfaceUpdateListener, ConnectivityManager.NetworkCallback>()

    @Synchronized
    override fun startDefaultInterfaceMonitor(listener: InterfaceUpdateListener) {
        val cm = context.getSystemService(ConnectivityManager::class.java)
            ?: throw Exception("no ConnectivityManager")
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                publishDefaultInterface(cm, listener)
            }

            override fun onLost(network: Network) {
                publishDefaultInterface(cm, listener)
            }

            override fun onCapabilitiesChanged(
                network: Network,
                capabilities: NetworkCapabilities,
            ) {
                publishDefaultInterface(cm, listener)
            }

            override fun onLinkPropertiesChanged(
                network: Network,
                linkProperties: LinkProperties,
            ) {
                publishDefaultInterface(cm, listener)
            }
        }
        monitorCallbacks[listener] = callback
        cm.registerDefaultNetworkCallback(callback)
        publishDefaultInterface(cm, listener)
    }

    private fun publishDefaultInterface(
        cm: ConnectivityManager,
        listener: InterfaceUpdateListener,
    ) {
        try {
            val network = cm.activeNetwork ?: return
            val props = cm.getLinkProperties(network) ?: return
            val caps = cm.getNetworkCapabilities(network)
            val name = props.interfaceName ?: return
            val index = JNetworkInterface.getByName(name)?.index ?: 0
            val expensive = caps?.hasCapability(
                NetworkCapabilities.NET_CAPABILITY_NOT_METERED,
            ) == false
            val constrained = caps?.hasCapability(
                NetworkCapabilities.NET_CAPABILITY_VALIDATED,
            ) == false
            listener.updateDefaultInterface(name, index, expensive, constrained)
        } catch (e: Exception) {
            Log.w(TAG, "default-interface publish failed", e)
        }
    }

    @Synchronized
    override fun closeDefaultInterfaceMonitor(listener: InterfaceUpdateListener) {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return
        val callback = monitorCallbacks.remove(listener) ?: return
        try {
            cm.unregisterNetworkCallback(callback)
        } catch (_: Exception) {
            // Already unregistered; the monitor is gone either way.
        }
    }

    // -- Interface enumeration --------------------------------------------------

    override fun getInterfaces(): NetworkInterfaceIterator {
        val snapshot = try {
            JNetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
        } catch (_: Exception) {
            emptyList()
        }.map { iface ->
            NetworkInterface().apply {
                index = iface.index
                mtu = iface.mtu
                name = iface.name
                setAddresses(
                    stringIterator(
                        iface.inetAddresses.toList().map { it.hostAddress ?: "" },
                    ),
                )
                setDNSServer(stringIterator(emptyList()))
                setGateway(stringIterator(emptyList()))
                flags = 0
                type = when {
                    iface.name.startsWith("wlan") -> io.nekohasekai.libbox.Libbox.InterfaceTypeWIFI
                    iface.name.startsWith("rmnet") ||
                        iface.name.startsWith("ccmni") -> io.nekohasekai.libbox.Libbox.InterfaceTypeCellular
                    iface.name.startsWith("eth") -> io.nekohasekai.libbox.Libbox.InterfaceTypeEthernet
                    else -> io.nekohasekai.libbox.Libbox.InterfaceTypeOther
                }
                metered = false
            }
        }
        var index = 0
        return object : NetworkInterfaceIterator {
            override fun hasNext(): Boolean = index < snapshot.size
            override fun next(): NetworkInterface = snapshot[index++]
        }
    }

    // -- Misc platform surface ---------------------------------------------------

    override fun underNetworkExtension(): Boolean = false

    override fun includeAllNetworks(): Boolean = false

    override fun readWIFIState(): WIFIState {
        return try {
            val wifi = context.applicationContext
                .getSystemService(Context.WIFI_SERVICE) as? android.net.wifi.WifiManager
            val info = wifi?.connectionInfo
            WIFIState(info?.ssid?.trim('"') ?: "", info?.bssid ?: "")
        } catch (_: Exception) {
            WIFIState("", "")
        }
    }

    override fun clearDNSCache() {
        // No platform DNS cache is held by the bridge process.
    }

    override fun sendNotification(notification: Notification) {
        // Ember posts its own foreground notification; libbox's
        // notification channel is unused by the bridge.
    }

    override fun cancelNotification(identifier: String, id: Int) {
        // See sendNotification: nothing of libbox's to cancel.
    }

    override fun startNeighborMonitor(listener: NeighborUpdateListener) {
        // Neighbor resolution is unused by the bridge config.
    }

    override fun closeNeighborMonitor(listener: NeighborUpdateListener) {
        // See startNeighborMonitor.
    }

    override fun registerMyInterface(interfaceName: String) {
        // The :bridge process hosts no other consumer of the name.
    }

    override fun usePlatformShell(): Boolean = false

    override fun checkPlatformShell() {
        throw Exception("platform shell is not supported by the bridge")
    }

    override fun openShellSession(
        user: PlatformUser,
        command: String,
        arguments: StringIterator,
        workingDirectory: String,
        width: Int,
        height: Int,
    ): ShellSession {
        throw Exception("platform shell is not supported by the bridge")
    }

    override fun lookupUser(username: String): PlatformUser {
        throw Exception("user lookup is not supported by the bridge")
    }

    override fun lookupSFTPServer(): String {
        throw Exception("SFTP server lookup is not supported by the bridge")
    }

    override fun readSystemSSHHostKey(): String {
        throw Exception("SSH host keys are not supported by the bridge")
    }

    override fun tailscaleHostname(): String = ""

    // -- Bridge outbound: NEVER available (design §5) ----------------------------

    override fun usePlatformBridge(): Boolean = false

    override fun createBridge(options: BridgeOptions): BridgeSession {
        throw Exception(
            "L3 bridge outbound requires root on Android and is " +
                "not shipped (build 2181 F9 design §5)",
        )
    }
}
