package com.ralysnd.ember

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Log
import java.net.Inet6Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket

/**
 * Build 2175 (component 2/5): which address family of Cloudflare's edge
 * carries traffic on THIS network, and a source of IPv6 edge addresses.
 *
 * A slim port of the donor's `CfFamily` (scanner/data/CfFamily.kt) —
 * only the pieces the healthy-first route and the front need:
 * [V6_PREFIXES] / [sampleV6] / [isV6] / [networkKey] /
 * [hasIpv6Route] / [hasIpv6RouteCached]. The scanner-only surface
 * (`measure`, `warpScanFamily`, `record`, `current`, `preferV6`) is
 * NOT ported: no consumer in 2175.
 *
 * Adaptations, all recorded:
 *  - `networkKey` is the donor `GtCleanIp.networkKey` logic ported
 *    inline (transport kind + default-route gateway); the donor
 *    delegates to that file, Ember has no equivalent to delegate to.
 *  - Report strings are English only (Ember's UI language; the donor
 *    renders fa/en via `tr()`).
 *
 * Donor: Ralysnd (MLM), GPL-3.0 — credited in Settings → Info →
 * Open Source Licenses.
 */
object CfFamily {

    private const val TAG = "CfFamily"
    private const val TTL_MS = 20 * 60_000L

    data class Verdict(val v4: Boolean?, val v6: Boolean?, val at: Long, val net: String)

    @Volatile private var last: Verdict? = null

    /**
     * Cloudflare's IPv6 prefixes that served Workers on the phone (2026-09-28), each a /48. Any
     * address inside one reaches the same edge -- the interface id is free -- which is why v6 needs
     * no scan in the v4 sense, only a pick and a check.
     */
    val V6_PREFIXES = listOf(
        "2606:4700:3030", "2606:4700:3031", "2606:4700:3032", "2606:4700:3033",
        "2606:4700:3034", "2606:4700:3035", "2606:4700:3036", "2606:4700:3037",
        "2606:4700:10", "2606:4700:20", "2606:4700:7", "2606:4700:4400",
        "2803:f800:50", "2a06:98c1:3120", "2a06:98c1:3121", "2400:cb00:2049",
    )

    /** [n] random edge addresses, spread across [V6_PREFIXES] (a prefix that is closed is simply skipped by the scan). */
    fun sampleV6(n: Int, prefixes: List<String> = V6_PREFIXES): List<String> {
        val rnd = java.security.SecureRandom()
        return (0 until n).map { i ->
            val p = prefixes[i % prefixes.size]
            p + ":" + (0 until 5).joinToString(":") { Integer.toHexString(rnd.nextInt(0x10000)) }
        }.shuffled()
    }

    fun isV6(ip: String) = ip.contains(':')

    /** "wifi|<gateway>" / "cell|<gateway>" — the network a verdict belongs to. */
    fun networkKey(context: Context): String = try {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val net = cm.activeNetwork
        val caps = net?.let { cm.getNetworkCapabilities(it) }
        val kind = when {
            caps == null -> "none"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cell"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
            else -> "other"
        }
        val link = net?.let { cm.getLinkProperties(it) }
        val gw = link?.routes?.firstOrNull { it.isDefaultRoute }?.gateway?.hostAddress.orEmpty()
        "$kind|$gw"
    } catch (_: Exception) {
        "unknown"
    }

    /** Debug labs only: behave as on a line without IPv6. */
    @Volatile var testNoV6 = false

    /** Does this phone have a global IPv6 address, and does it reach Cloudflare over it? */
    fun hasIpv6Route(): Boolean {
        if (testNoV6) return false
        val global = runCatching {
            NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }.flatMap { it.inetAddresses.toList() }
                .any { it is Inet6Address && !it.isLinkLocalAddress && !it.isSiteLocalAddress && !it.isLoopbackAddress &&
                    (it.address[0].toInt() and 0xfe) != 0xfc }
        }.getOrDefault(false)
        if (!global) return false
        // Android refuses a socket on the main thread, and that refusal is not "no IPv6": there the
        // address is all that can be known (the cached form never keeps such an answer).
        if (onMainThread()) return true
        return runCatching { Socket().use { it.connect(InetSocketAddress("2606:4700:4700::1111", 443), 2_500); true } }.getOrDefault(false)
    }

    private fun onMainThread(): Boolean =
        runCatching { android.os.Looper.myLooper() == android.os.Looper.getMainLooper() }.getOrDefault(false)

    @Volatile private var v6RouteAt = 0L
    @Volatile private var v6Route = false

    /**
     * [hasIpv6Route], remembered for a minute: cheap enough for every lookup. Only a real
     * measurement is remembered -- one taken on the main thread used to read "no IPv6" (the socket
     * was refused) and every connect for the next minute then scanned IPv4 alone.
     */
    fun hasIpv6RouteCached(): Boolean {
        if (testNoV6) return false
        val now = System.currentTimeMillis()
        if (now - v6RouteAt <= 60_000L) return v6Route
        if (onMainThread()) return hasIpv6Route()
        v6Route = hasIpv6Route(); v6RouteAt = now
        return v6Route
    }

    /** The current verdict for this network, when fresh. */
    fun current(context: Context): Verdict? =
        last?.takeIf { it.net == networkKey(context) && System.currentTimeMillis() - it.at < TTL_MS }

    fun record(context: Context, v4: Boolean?, v6: Boolean?) {
        val v = Verdict(v4, v6, System.currentTimeMillis(), networkKey(context))
        last = v
        Log.i(TAG, "verdict on ${v.net}: IPv4 ${v4 ?: "?"} , IPv6 ${v6 ?: "?"}")
    }
}
