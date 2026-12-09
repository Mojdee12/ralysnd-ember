package com.ralysnd.ember.arena

import android.content.Context
import android.net.Uri
import android.util.Base64
import org.json.JSONObject

/**
 * B2180 shim (B-2): object CombineEngine.
 * rewrite() + helpers are VERBATIM from donor data/CombineEngine.kt:40-292.
 * measureUri / measureDelay / reach / speedForUri delegate to the plugin-set
 * [measurer] (in-process XrayTester via Dart-handed test configs). The donor's
 * :xmeasure process + AwgHostClient + Libv2ray.initCoreEnv are NOT copied.
 */
object CombineEngine {

    /** Set by ArenaRacePlugin per race. Null -> measurements answer 0 / null. */
    @Volatile var measurer: ArenaMeasurer? = null

    /** The plugin-facing measurement contract (backed by XrayTester). */
    interface ArenaMeasurer {
        /** Delay in ms for the URI (0 = no answer). */
        fun measure(uri: String, timeoutMs: Long): Long
        /** Reach probe in ms for the URI (0 = no answer). */
        fun reach(uri: String): Long
        /** Speed in Mbit/s for the URI (null = no answer). */
        fun speed(uri: String): Double?
        /** Full Dart-built test-config JSON for the URI, or null. */
        fun testConfig(uri: String): String?
    }

    fun measureUri(context: Context, uri: String, timeoutMs: Long): Long =
        measurer?.measure(uri, timeoutMs) ?: 0L

    // B2180: measureDelay is NOT provided — no copied caller remains after the
    // reach re-wire (roundReach now uses reach()); the donor's version drove the
    // :xmeasure process + Libv2ray, which are not copied (B-3).

    fun reach(uri: String): Long = measurer?.reach(uri) ?: 0L

    fun speedForUri(context: Context, uri: String): Double? = measurer?.speed(uri)

    /** Port of Dart arenaSpeedtestConfig (lib/arena/arena_measurer.dart): drop
     * dns/fakedns/routing, keep only the `proxy` outbound + the `socks` inbound.
     * Any surgery failure falls back to the full config (the donor's own
     * fallback). Used to derive the stripped config from Dart's full test
     * config for delay/reach probes. */
    fun speedtestConfig(json: String): String {
        return try {
            val root = JSONObject(json)
            root.remove("dns")
            root.remove("fakedns")
            root.remove("routing")
            val rootOut = root.optJSONArray("outbounds")
            if (rootOut != null) {
                val keep = org.json.JSONArray()
                for (i in 0 until rootOut.length()) {
                    val ob = rootOut.optJSONObject(i) ?: continue
                    if (ob.optString("tag") == "proxy") keep.put(ob)
                }
                if (keep.length() == 0) return json
                root.put("outbounds", keep)
            }
            val rootIn = root.optJSONArray("inbounds")
            if (rootIn != null) {
                val keep = org.json.JSONArray()
                for (i in 0 until rootIn.length()) {
                    val ib = rootIn.optJSONObject(i) ?: continue
                    if (ib.optString("tag") == "socks") keep.put(ib)
                }
                if (keep.length() == 0) return json
                root.put("inbounds", keep)
            }
            root.toString()
        } catch (_: Exception) {
            json
        }
    }

/**
     * One config × one clean IP.
     *
     * The address is swapped for the IP and the ORIGINAL host is preserved as `sni=` and `host=`
     * so the TLS handshake still presents the name the server expects -- that pairing is the whole
     * trick, and dropping either half produces a config that connects to nothing.
     *
     * Two link shapes exist and only one has a `user@host:port` to edit. `vmess://` is a base64
     * JSON object and `ss://` in its legacy spelling is a base64 `method:password@host:port` blob;
     * neither contains a literal `@`, so the string surgery below found nothing to rewrite and
     * returned the link UNCHANGED. That failed silently and expensively: a combine produced N
     * copies of the original config, each renamed `[1.2.3.4]` as though it pointed there, and the
     * health test then reported every one of them dead. They get their own readers instead.
     */
    fun rewrite(uri: String, ip: String, newName: String, port: Int? = null): String {
        val trimmed = uri.trim()
        if (trimmed.startsWith("vmess://", ignoreCase = true)) {
            return rewriteVmess(trimmed, ip, newName, port) ?: uri
        }
        if (trimmed.startsWith("ss://", ignoreCase = true) && !hasPlainAuthority(trimmed)) {
            return rewriteLegacyShadowsocks(trimmed, ip, newName, port) ?: uri
        }

        var newUri = uri
        try {
            val schemeIndex = newUri.indexOf("://")
            if (schemeIndex == -1) return uri
            val atIndex = newUri.indexOf("@", schemeIndex)
            if (atIndex == -1) return uri

            val endOfHostPortIndex = listOf(
                newUri.indexOf("/", atIndex),
                newUri.indexOf("?", atIndex),
                newUri.indexOf("#", atIndex),
                newUri.length,
            ).filter { it != -1 }.minOrNull() ?: newUri.length

            val hostPort = newUri.substring(atIndex + 1, endOfHostPortIndex)
            val portIndex = hostPort.lastIndexOf(":")
            val originalHost = if (portIndex != -1) hostPort.substring(0, portIndex) else hostPort
            // The port the scan actually got through on wins over the config's own. Cloudflare
            // proxies all its TLS ports to the same origin, so an exit that only opened on 2053
            // still reaches this worker -- but only if the config asks for 2053.
            val effectivePort = port?.toString()
                ?: if (portIndex != -1) hostPort.substring(portIndex + 1) else "443"
            val newHostPort = if (ip.contains(":")) "[$ip]:$effectivePort" else "$ip:$effectivePort"

            newUri = newUri.substring(0, atIndex + 1) + newHostPort + newUri.substring(endOfHostPortIndex)

            fun insertParam(param: String) {
                val qIndex = newUri.indexOf("?")
                val hIndex = newUri.indexOf("#")
                val insertPos = if (qIndex != -1) qIndex + 1 else if (hIndex != -1) hIndex else newUri.length
                val prefix = if (qIndex == -1) "?" else ""
                val suffix = if (qIndex != -1) "&" else ""
                newUri = newUri.substring(0, insertPos) + prefix + param + suffix + newUri.substring(insertPos)
            }

            /**
             * Is this parameter already in the QUERY?
             *
             * A plain `contains("host=")` over the whole link also matches the `#remark`, which is
             * user-chosen text, and matches `xhost=`/`myhost=` in the query. Either way the
             * parameter is then not written, and the config connects to a clean IP while telling
             * the edge nothing about which name it wants -- which is the one thing this rewrite
             * exists to prevent.
             */
            fun hasQueryParam(name: String): Boolean {
                val q = newUri.indexOf('?')
                if (q == -1) return false
                val end = newUri.indexOf('#', q).let { if (it == -1) newUri.length else it }
                return newUri.substring(q + 1, end)
                    .split('&')
                    .any { it.substringBefore('=').trim().equals(name, ignoreCase = true) }
            }
            if (!hasQueryParam("sni")) insertParam("sni=$originalHost")
            if (!hasQueryParam("host")) insertParam("host=$originalHost")

            val hashIndex = newUri.indexOf("#")
            val encodedName = android.net.Uri.encode(newName)
            newUri = if (hashIndex != -1) {
                newUri.substring(0, hashIndex) + "#" + encodedName
            } else {
                newUri + "#" + encodedName
            }
        } catch (e: Exception) {
            return uri
        }
        return newUri
    }

/** True for the SIP002 spelling of `ss://`, whose host really is in the URI. */
    private fun hasPlainAuthority(uri: String): Boolean {
        val schemeEnd = uri.indexOf("://")
        if (schemeEnd == -1) return false
        val body = uri.substring(schemeEnd + 3).substringBefore('#')
        return body.contains('@')
    }

/**
     * `vmess://<base64 JSON>` -- rewritten as JSON, since there is no authority to edit.
     *
     * `add` becomes the clean IP and `port` the one that answered; `host` and `sni` take the
     * ORIGINAL address when they are empty, which is the same pairing the URI path writes into
     * `host=`/`sni=`. `ps` (the remark inside the blob) is updated too, because most clients show
     * that rather than the fragment.
     */
    private fun rewriteVmess(uri: String, ip: String, newName: String, port: Int?): String? = try {
        val body = uri.substringAfter("vmess://").substringBefore('#')
        val decoded = decodeB64(body)
        val json = if (decoded == null) null else org.json.JSONObject(decoded)
        if (json == null) {
            null
        } else {
            val originalHost = json.optString("add")
            if (originalHost.isBlank()) {
                null
            } else {
                json.put("add", ip)
                port?.let { json.put("port", it.toString()) }
                if (json.optString("host").isBlank()) json.put("host", originalHost)
                if (json.optString("sni").isBlank()) json.put("sni", originalHost)
                json.put("ps", newName)
                val encoded = android.util.Base64.encodeToString(
                    json.toString().toByteArray(),
                    android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING,
                )
                "vmess://$encoded#" + android.net.Uri.encode(newName)
            }
        }
    } catch (e: Exception) {
        null
    }

/**
     * Legacy `ss://<base64 of method:password@host:port>`.
     *
     * Re-encoded rather than upgraded to SIP002: some cores still only read this spelling, and a
     * combine is not the place to change a link's format under the user.
     */
    private fun rewriteLegacyShadowsocks(
        uri: String,
        ip: String,
        newName: String,
        port: Int?,
    ): String? = try {
        val body = uri.substringAfter("ss://").substringBefore('#').substringBefore('?')
        val decoded = decodeB64(body)
        val split = decoded?.lastIndexOf('@') ?: -1
        if (decoded == null || split == -1) {
            null
        } else {
            val credentials = decoded.substring(0, split)
            val endpoint = decoded.substring(split + 1)
            val portSep = endpoint.lastIndexOf(':')
            val originalPort = if (portSep != -1) endpoint.substring(portSep + 1) else "443"
            val effectivePort = port?.toString() ?: originalPort
            val encoded = android.util.Base64.encodeToString(
                "$credentials@$ip:$effectivePort".toByteArray(),
                android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING,
            )
            "ss://$encoded#" + android.net.Uri.encode(newName)
        }
    } catch (e: Exception) {
        null
    }

/** Tolerant base64: these links appear both padded and unpadded, URL-safe and not. */
    private fun decodeB64(raw: String): String? {
        val cleaned = raw.trim().replace("-", "+").replace("_", "/").replace(Regex("\\s"), "")
        if (cleaned.isEmpty()) return null
        val padded = cleaned.padEnd((cleaned.length + 3) / 4 * 4, '=')
        return try {
            String(android.util.Base64.decode(padded, android.util.Base64.DEFAULT))
        } catch (e: Exception) {
            null
        }
    }
}
