package com.ralysnd.ember.bridgeplugin

import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Log
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.RoutePrefix
import io.nekohasekai.libbox.RoutePrefixIterator
import io.nekohasekai.libbox.StringIterator
import io.nekohasekai.libbox.TunOptions
import java.io.File

/**
 * Build 2182: the plugin-dex facade for the L3 bridge — the
 * ONLY entry point the main dex ever touches, and only
 * through reflection (see BridgeVpnService.BridgeHandle).
 * Lives in assets/libbox-bridge.dex, loaded by the
 * child-first DexClassLoader in the :bridge process only.
 *
 * This class owns everything that used to live in
 * BridgeVpnService and touched a libbox type:
 * - the held TUN dup + shape fingerprint (F5 pattern),
 * - openTun (VpnService.Builder + dup to libbox),
 * - the BridgePlatformInterface + BridgeCore lifecycle.
 *
 * It references NO main-dex class: the TUN-reuse consent
 * arrives per start() call (the service reads
 * CoreService.tunReuseOnReconnect itself), the session
 * label arrives in the constructor (the service reads
 * R.string.app_name itself), and listener events cross
 * back to the service through BridgeCore.Listener, which
 * the service implements with a java.lang.reflect.Proxy
 * over the child-loaded interface. Only JDK/Android
 * types cross the reflective boundary (String, long,
 * boolean, ParcelFileDescriptor is never returned — the
 * fd stays inside this class).
 *
 * Native load (build 2182, GLM review of the plan):
 * initialize() first tries an explicit System.load() of
 * libbox.so from nativeLibraryDir — the load then binds
 * to THIS (child) loader, never to the parent's — and
 * then asserts go.Seq resolved to this same loader
 * before any libbox call. A failed explicit load is NOT
 * fatal: go.Seq's own loadLibrary("box") is the
 * fallback (DexClassLoader.findLibrary honors the
 * nativeLibraryDir search path). Both paths die inside
 * the :bridge process only; the main process never sees
 * a libbox class.
 */
class BridgeEngine(
    private val service: VpnService,
    private val sessionLabel: String,
    private val listener: BridgeCore.Listener,
) : BridgeCore.Listener {

    companion object {
        private const val TAG = "BridgeEngine"
    }

    /** The shape of this engine's TUN — MTU + per-app fingerprint (F5 pattern). */
    private data class BridgeTunShape(
        val mtu: Int,
        val appsFingerprint: Int,
    )

    private var heldTun: ParcelFileDescriptor? = null
    private var sessionTunShape: BridgeTunShape? = null

    @Volatile
    private var killSwitchHeld = false

    @Volatile
    private var tunReuseForSession = false

    private var core: BridgeCore? = null

    private val platformInterface by lazy {
        BridgePlatformInterface(
            context = service,
            openTun = { options -> openTun(options) },
            protectFd = { fd -> service.protect(fd) },
        )
    }

    /**
     * Binds libbox.so to this (child) loader and proves
     * go.Seq came from the same loader. Idempotent:
     * the second call is a no-op — the loader is a
     * process-wide singleton, so the native library can
     * only ever be loaded once per :bridge process.
     */
    @Synchronized
    fun initialize() {
        val nativeDir = service.applicationInfo.nativeLibraryDir
        try {
            System.load("$nativeDir/libbox.so")
            Log.i(TAG, "libbox.so loaded explicitly from $nativeDir")
        } catch (e: Throwable) {
            // Fallback: go.Seq's loadLibrary("box") below
            // resolves through the child loader's search
            // path (same directory). A failure there is
            // real and must surface, not be swallowed.
            Log.w(TAG, "explicit libbox.so load failed; relying on go.Seq", e)
        }
        val seq = Class.forName("go.Seq", true, javaClass.classLoader)
        check(seq.classLoader === javaClass.classLoader) {
            "go.Seq resolved to the wrong classloader: ${seq.classLoader}"
        }
        Log.i(TAG, "go.Seq verified on the plugin classloader")
    }

    @Throws(Exception::class)
    fun start(configJson: String, tunReuse: Boolean) {
        tunReuseForSession = tunReuse
        val created = BridgeCore(service, platformInterface, this)
        core = created
        created.start(configJson)
        // libbox accepted the config; the TUN inbound
        // calls openTun on its own thread. Proof comes
        // via onTrafficProven, never from this return.
    }

    @Throws(Exception::class)
    fun stop() {
        core?.stop()
    }

    fun close() {
        try {
            core?.close()
        } catch (_: Exception) {
        }
        core = null
    }

    /** True while the held TUN dup is open (kill-switch anchor / reuse source). */
    fun hasHeldTun(): Boolean = heldTun != null

    /** True while the interface is held open with no reader (blackhole). */
    fun isKillSwitchHeld(): Boolean = killSwitchHeld

    fun closeHeldTun() {
        try {
            heldTun?.close()
        } catch (_: Exception) {
        }
        heldTun = null
    }

    // -- BridgeCore.Listener: forward to the service's proxy listener ----------

    override fun onTrafficProven(upBytes: Long, downBytes: Long) {
        listener.onTrafficProven(upBytes, downBytes)
    }

    override fun onTrafficTotals(upBytes: Long, downBytes: Long) {
        listener.onTrafficTotals(upBytes, downBytes)
    }

    override fun onServiceStopRequested() {
        listener.onServiceStopRequested()
    }

    override fun onFatalError(message: String) {
        listener.onFatalError(message)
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
     *
     * Moved verbatim from BridgeVpnService (build 2181),
     * except the CrashLog breadcrumb is dropped: the
     * plugin dex references no main-dex class, and the
     * reuse is already logged below.
     */
    private fun openTun(options: TunOptions): Int {
        if (VpnService.prepare(service) != null) {
            throw Exception("no VPN permission")
        }
        val mtu = options.mtu.coerceIn(1280, 1500)
        val fingerprint = tunAppsFingerprint(options)
        val newShape = BridgeTunShape(mtu, fingerprint)
        val held = heldTun
        if (tunReuseForSession && held != null && sessionTunShape == newShape) {
            Log.i(TAG, "reusing the held TUN (unchanged shape)")
            killSwitchHeld = false
            return ParcelFileDescriptor.dup(held.fileDescriptor).detachFd()
        }
        // Builder is VpnService's INNER class: it needs the
        // service instance as its receiver (inside the old
        // VpnService subclass this was just Builder()).
        val builder = service.Builder()
            .setSession(sessionLabel)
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
        if (dnsMode == Libbox.DNSModeHijack || dnsMode == Libbox.DNSModeNative) {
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
}
