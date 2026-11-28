package com.ralysnd.ember

import java.math.BigInteger
import java.net.InetAddress

/** One route for a VpnService.Builder: an address and a
 *  prefix length. */
data class UrRoute(val address: String, val prefixLength: Int)

/**
 * Capture-route arithmetic for the URnetwork engine's TUN
 * (build 2158, glue-delta item 5): the whole address space
 * minus the scopes that must stay on the native network,
 * tiled exactly. The scopes are the official URnetwork
 * client's exclusions; where its builder can use
 * excludeRoute (API 33+, IPv4) the service does too, and
 * everywhere else the capture is this split table. This is
 * Ember's own implementation of the subtraction.
 *
 * Pure (java.math / java.net only), so the tables are
 * verified host-side against an independent implementation
 * (gate/check_ur_routes.py): the IPv4 table must equal the
 * official client's hand-generated table route for route,
 * and both tables must tile the space with their exclusions
 * exactly once.
 */
object UrRoutes {

    /** IPv4 scopes that never enter the tunnel: the
     *  RFC1918 private ranges (LAN, router, carrier
     *  intranet). */
    val IPV4_EXCLUDED: List<UrRoute> = listOf(
        UrRoute("10.0.0.0", 8),
        UrRoute("172.16.0.0", 12),
        UrRoute("192.168.0.0", 16),
    )

    /** IPv6 scopes that never enter the tunnel: link-local
     *  (neighbour discovery, the router itself), unique
     *  local (a home or office network's own v6 space),
     *  multicast, loopback. */
    val IPV6_EXCLUDED: List<UrRoute> = listOf(
        UrRoute("fe80::", 10),
        UrRoute("fc00::", 7),
        UrRoute("ff00::", 8),
        UrRoute("::1", 128),
    )

    /** 0.0.0.0/0 minus [IPV4_EXCLUDED], tiled. */
    fun ipv4CaptureRoutes(): List<UrRoute> =
        captureRoutes(UrRoute("0.0.0.0", 0), IPV4_EXCLUDED, 32)

    /** ::/0 minus [IPV6_EXCLUDED], tiled. */
    fun ipv6CaptureRoutes(): List<UrRoute> =
        captureRoutes(UrRoute("::", 0), IPV6_EXCLUDED, 128)

    /** [all] minus every prefix in [exclusions], as the
     *  list of prefixes that tiles the remainder exactly. */
    fun captureRoutes(
        all: UrRoute,
        exclusions: List<UrRoute>,
        bits: Int,
    ): List<UrRoute> {
        var routes = listOf(Prefix.of(all, bits))
        for (exclusion in exclusions) {
            val excluded = Prefix.of(exclusion, bits)
            routes = routes.flatMap { it.minus(excluded) }
        }
        return routes.map { it.toRoute() }
    }

    /** A prefix as a [bits]-wide network number (host bits
     *  zeroed) and its length. */
    private class Prefix(
        val network: BigInteger,
        val length: Int,
        val bits: Int,
    ) {
        init {
            // An out-of-range length would otherwise
            // silently shift the wrong way and emit a
            // garbage table (build 2158, post-review).
            require(length in 0..bits) {
                "prefix length $length out of range for $bits bits"
            }
        }

        companion object {
            fun of(route: UrRoute, bits: Int): Prefix {
                val value = BigInteger(
                    1,
                    InetAddress.getByName(route.address).address,
                )
                val hostBits = bits - route.prefixLength
                val network = value.shiftRight(hostBits).shiftLeft(hostBits)
                return Prefix(network, route.prefixLength, bits)
            }
        }

        private fun containsAddress(address: BigInteger): Boolean {
            val hostBits = bits - length
            return address.shiftRight(hostBits) ==
                network.shiftRight(hostBits)
        }

        fun containsPrefix(other: Prefix): Boolean =
            length <= other.length && containsAddress(other.network)

        /** This prefix minus [excluded]: the halves on the
         *  way down that do not contain it. */
        fun minus(excluded: Prefix): List<Prefix> {
            if (!containsPrefix(excluded) &&
                !excluded.containsPrefix(this)
            ) {
                // Disjoint: nothing to carve.
                return listOf(this)
            }
            if (excluded.containsPrefix(this)) {
                // The exclusion covers this prefix entirely.
                return emptyList()
            }
            // The exclusion is strictly inside: keep the
            // half without it, descend into the other.
            val childLength = length + 1
            val low = Prefix(network, childLength, bits)
            val high = Prefix(
                network.setBit(bits - childLength),
                childLength,
                bits,
            )
            return if (low.containsPrefix(excluded)) {
                listOf(high) + low.minus(excluded)
            } else {
                listOf(low) + high.minus(excluded)
            }
        }

        fun toRoute(): UrRoute {
            val bytes = ByteArray(bits / 8)
            val raw = network.toByteArray()
            val copy = minOf(raw.size, bytes.size)
            System.arraycopy(
                raw,
                raw.size - copy,
                bytes,
                bytes.size - copy,
                copy,
            )
            return UrRoute(
                InetAddress.getByAddress(bytes).hostAddress,
                length,
            )
        }
    }
}
