package com.ralysnd.ember

import org.json.JSONArray
import org.json.JSONObject

/**
 * Build 2172: ported from Freeport's `CorePayloads.kt` +
 * the wire vocabulary of its `data/Options.kt`
 * (io.github.mhammaddawudi.freeport, AGPL-3.0 — see
 * engine-provenance/warp/). Builds the JSON payloads the warp
 * core's `ffi.rs` deserialises.
 *
 * Field names match the `#[derive(Deserialize)]` structs exactly:
 * `OpenPayload`, `ScanPayload` and `TunnelPayload`. Serde is
 * strict about types but tolerant about missing fields — every
 * optional one is `#[serde(default)]` — so anything left alone is
 * simply left out and the core's own default applies.
 *
 * The wire strings are a hard contract: `Transport::parse`,
 * `ScanMode::parse`, `noize::from_profile` and `IpScan::parse`
 * all take free-form text and fall back to a default on mismatch,
 * so a renamed wire string silently changes behaviour rather
 * than failing. The Dart regression locks (test/build2172_warp_
 * test.dart) pin these values.
 */

/** One run's settings, in Ember's face vocabulary, resolved by
 *  the driver (WarpJniCore) from a [WarpRunOptions]. */
data class WarpRunSettings(
    /** masque | wg | gool | mim (the Ember protocol row). */
    val protocol: String,
    /** The core `transport` payload field: masque | wg. */
    val transport: String,
    /** Core scan-mode wire string (see [WarpPayloads.scanWire]). */
    val scanMode: String,
    /** Core IpScan wire string: 4 | 6 | dual. */
    val ipVersion: String,
    /** Core noize profile wire string. */
    val noize: String,
    /** Whether the core should fetch ECH (never for TCP carriers). */
    val fetchEch: Boolean,
    /** True when the carrier rides TCP (MASQUE H2). */
    val isTcp: Boolean,
    /** TLS ClientHello fragmentation for the H2 carrier. */
    val fragmentEnabled: Boolean,
    val fragmentSize: Int = 120,
    val fragmentDelayMs: Int = 30,
    /** The slot's local SOCKS port. */
    val socksPort: Int,
    val keepaliveSeconds: Int = 25,
    /** A user-pinned endpoint "host:port", or "" for none. */
    val pinnedPeer: String = "",
    /** 0 = the core's own MASQUE MTU default. */
    val masqueMtu: Int = 0,
    /** 0 = no local HTTP proxy in the tunnel payload. */
    val httpProxyPort: Int = 0,
)

object WarpPayloads {

    // ── Wire vocabulary (Options.kt contract) ────────────────────

    /** Ember protocol row -> the core's `transport` field.
     *  The core's Transport enum has only two members; gool is
     *  expressed through [coreArguments], and mim (the retired
     *  subprocess binary's MASQUE-in-MASQUE) has no core
     *  equivalent and rides the masque transport. */
    fun transportOf(protocol: String): String = when (protocol) {
        "wg", "gool" -> "wg"
        else -> "masque"
    }

    /** Extra CLI arguments when the core is driven through
     *  `warp_core_start` (Options.kt Protocol.coreArguments).
     *  Gool is ONLY expressible this way: the step API's
     *  Transport knows only masque and wireguard, and the
     *  nested session is assembled inside `run_with`. */
    fun protocolArguments(protocol: String): List<String> = when (protocol) {
        "gool" -> listOf("--gool-classic")
        "wg" -> listOf("--wg")
        else -> listOf("--masque")
    }

    fun isTcpCarrier(protocol: String, transport: String): Boolean =
        protocol == "masque" && transport == "h2"

    /**
     * Ember's scan-mode set (turbo/balanced/thorough/stealth/
     * ironclad) mapped onto the core's `ScanMode::parse`
     * vocabulary (turbo|swift|balanced|thorough|stealth|
     * ironclad|smart — swift and smart exist only via the
     * shipped core's patches 001/005). Ember's five map 1:1;
     * swift/smart pass through when a caller already speaks
     * the core vocabulary; anything unknown lands on balanced,
     * the core-side default class.
     *
     * Gool keeps the balanced scan it has always had when a
     * swift scan is picked: its two hops are chosen by the core
     * in one go, and picking the first hop on a two-second
     * window gave it noticeably slower routes (Freeport's
     * scanWire rule).
     */
    fun scanWire(emberScan: String, protocol: String): String {
        val wire = when (emberScan) {
            "turbo" -> "turbo"
            "swift" -> "swift"
            "balanced" -> "balanced"
            "thorough" -> "thorough"
            "stealth" -> "stealth"
            "ironclad" -> "ironclad"
            "smart" -> "smart"
            else -> "balanced"
        }
        return if (protocol == "gool" && wire == "swift") "balanced" else wire
    }

    /** Ember's ip row (v4|v6|both) -> the core's IpScan wire
     *  string ("4"|"6"|"dual"). */
    fun ipWire(emberIp: String): String = when (emberIp) {
        "v6" -> "6"
        "both" -> "dual"
        else -> "4"
    }

    /** The `-4`/`-6`/`--dual` CLI form of [ipWire]. */
    fun ipArgument(ipWire: String): String = when (ipWire) {
        "6" -> "-6"
        "dual" -> "--dual"
        else -> "-4"
    }

    /** The noize profile for a run: the caller's pick when it
     *  is in the transport's vocabulary, else the transport's
     *  Freeport default (firewall for MASQUE, amnezia for WG,
     *  balanced for gool). */
    fun noizeWire(protocol: String, transport: String, picked: String): String {
        val profiles = if (transport == "wg") {
            listOf("amnezia", "off", "light", "balanced", "aggressive")
        } else {
            listOf("off", "light", "firewall", "gfw")
        }
        if (picked.isNotEmpty() && picked in profiles) return picked
        return when {
            protocol == "gool" -> "balanced"
            transport == "wg" -> "amnezia"
            else -> "firewall"
        }
    }

    // ── Payloads (CorePayloads.kt, byte-for-byte field shape) ───

    fun open(path: String, transport: String): String = JSONObject()
        .put("path", path)
        .put("transport", transport)
        .toString()

    fun scan(settings: WarpRunSettings, excluded: Set<String> = emptySet()): String {
        val payload = JSONObject()
            .put("transport", settings.transport)
            .put("mode", settings.scanMode)
            .put("ip", settings.ipVersion)
            .put("profile", settings.noize)
            .put("ech", settings.fetchEch && !settings.isTcp)

        // A pinned peer means the user does not want a scan at
        // all; the core takes the port list as the only
        // candidate set, so narrow it to one.
        val pinned = parsePeer(settings.pinnedPeer)
        if (pinned != null) {
            payload.put("ports", JSONArray().put(pinned.second))
        }
        if (excluded.isNotEmpty()) {
            payload.put("excluded", JSONArray(excluded.toList()))
        }
        return payload.toString()
    }

    fun tunnel(endpoint: WarpEndpoint, settings: WarpRunSettings): String {
        val payload = JSONObject()
            .put("peer", endpoint.socket)
            .put("transport", settings.transport)
            .put("socks", "127.0.0.1:${settings.socksPort}")
            .put("profile", settings.noize)
            .put("keepalive", settings.keepaliveSeconds)
            .put("ech", settings.fetchEch && !settings.isTcp)
            // Packet mode (patch 003) is NOT adopted in 2172:
            // Ember's TUN seam is the SOCKS bridge, so the
            // payload always carries packet:false.
            .put("packet", false)

        if (settings.httpProxyPort > 0) {
            payload.put("http", "127.0.0.1:${settings.httpProxyPort}")
        }
        return payload.toString()
    }

    /**
     * The environment the core reads for the switches that have
     * no payload field — the HTTP/2 transport, ClientHello
     * fragmenting and quick reconnect all come from `WARP_*`
     * variables rather than from JSON (CorePayloads.environment).
     */
    fun environment(settings: WarpRunSettings): Map<String, String> = buildMap {
        put("WARP_PROTOCOL", settings.transport)
        put("WARP_SOCKS", "127.0.0.1:${settings.socksPort}")
        put("WARP_SCAN", settings.scanMode)
        put("WARP_NOIZE", settings.noize)
        put("WARP_IP", settings.ipVersion)
        // Always set: the variable outlives the session, and an
        // empty one keeps the core's default.
        put("WARP_MASQUE_MTU", if (settings.masqueMtu > 0) settings.masqueMtu.toString() else "")
        // Always rescan: see WarpJniSlot.clearGatewayCache.
        put("WARP_QUICK_RECONNECT", "0")
        // QUIC stalls inside the tunnel and apps such as
        // Instagram wait on it; dropped, they use TCP at once.
        put("WARP_BLOCK_QUIC", "1")

        // Written both ways every time: a variable is only ever
        // overwritten, never removed, so an "on" left by an
        // earlier MASQUE H2 session would otherwise turn the
        // next plain MASQUE one into H2 as well.
        put("WARP_MASQUE_HTTP2", if (settings.isTcp) "1" else "0")
        put("WARP_MASQUE_H2_FRAGMENT", if (settings.isTcp && settings.fragmentEnabled) "1" else "0")
        if (settings.isTcp && settings.fragmentEnabled) {
            put("WARP_MASQUE_H2_FRAGMENT_SIZE", settings.fragmentSize.toString())
            put("WARP_MASQUE_H2_FRAGMENT_DELAY", settings.fragmentDelayMs.toString())
        }
        if (!settings.isTcp) {
            put("WARP_WG_KEEPALIVE", settings.keepaliveSeconds.toString())
        }

        if (settings.pinnedPeer.isNotBlank()) {
            put("WARP_PEER", settings.pinnedPeer.trim())
        }
    }

    /**
     * The full argument list for `warp_core_start`, for the
     * path where the app hands the whole connection to the core
     * rather than driving scan and tunnel itself (gool). Order
     * follows `cli.rs`. `--no-quick-reconnect` is always present.
     */
    fun coreArguments(settings: WarpRunSettings, configDir: String): List<String> = buildList {
        addAll(protocolArguments(settings.protocol))
        add("--scan"); add(settings.scanMode)
        add("--noize"); add(settings.noize)
        add(ipArgument(settings.ipVersion))
        add("--bind"); add("127.0.0.1:${settings.socksPort}")
        if (!settings.transport.startsWith("masque")) {
            add("--keepalive"); add(settings.keepaliveSeconds.toString())
        }
        add("--config"); add("$configDir/warp.toml")

        add("--no-quick-reconnect")
        if (settings.pinnedPeer.isNotBlank()) {
            add("--peer"); add(settings.pinnedPeer.trim())
        }
        if (settings.isTcp && settings.fragmentEnabled) {
            add("--fragment")
            add("--fragment-size"); add(settings.fragmentSize.toString())
            add("--fragment-delay"); add(settings.fragmentDelayMs.toString())
        }
    }

    /** Splits `1.2.3.4:443` or `[2606:4700::1]:443` into host and port. */
    fun parsePeer(raw: String): Pair<String, Int>? {
        val text = raw.trim()
        if (text.isEmpty()) return null
        val separator = text.lastIndexOf(':')
        if (separator <= 0 || separator == text.length - 1) return null
        val host = text.substring(0, separator).removeSurrounding("[", "]")
        val port = text.substring(separator + 1).toIntOrNull() ?: return null
        if (port !in 1..65535 || host.isEmpty()) return null
        return host to port
    }
}

/** A scan result endpoint (WarpCore.kt's Endpoint). */
data class WarpEndpoint(val ip: String, val port: Int, val rttMs: Long = 0) {
    val socket: String get() = if (ip.contains(':')) "[$ip]:$port" else "$ip:$port"
}

/** An opened identity (WarpCore.kt's Identity). */
data class WarpIdentity(
    val handle: Long,
    val deviceId: String = "",
    val ipv4: String = "",
    val ipv6: String = "",
    val organization: String = "",
    val assignedEndpoint: String = "",
)

/** The job API's result shape (WarpCore.kt's CoreResult). */
sealed class WarpResult<out T> {
    data class Ok<T>(val value: T) : WarpResult<T>()
    data class Err(val message: String) : WarpResult<Nothing>()
}

/** One poll of a core job (WarpCore.kt's JobState). The job-state
 *  vocabulary is the core's own: "running" / "done". */
sealed class WarpJobState {
    object Running : WarpJobState()
    data class Done(val ok: Boolean, val detail: String) : WarpJobState()
}
