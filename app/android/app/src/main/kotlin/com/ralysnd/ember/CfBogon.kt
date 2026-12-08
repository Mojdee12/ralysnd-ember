package com.ralysnd.ember

import java.net.InetAddress

/**
 * Build 2175 (component 2/5): which addresses are bogus or Cloudflare's.
 *
 * A verbatim port of the donor's `CfBogon` (scanner/engines/cfdoctor/
 * DoctorPlan.kt), only the package changed. It is the gate every
 * healthy-first route uses: a resolver answer in a private/reserved
 * range is the resolver lying (seen on Rightel and MTN Wi-Fi), and is
 * dropped before any probe.
 *
 * Donor: Ralysnd (MLM), GPL-3.0 — credited in Settings → Info →
 * Open Source Licenses.
 */
object CfBogon {
    fun isBogon(ip: String): Boolean {
        if (!ip.matches(Regex("[0-9a-fA-F:.]+"))) return true
        val b = runCatching { InetAddress.getByName(ip).address }.getOrNull() ?: return true
        val a = b[0].toInt() and 255
        val c = b[1].toInt() and 255
        if (b.size == 16) return a and 0xe0 != 0x20 || b.copyOfRange(0, 8).contentEquals(byteArrayOf(0x20, 0x01, 0x41, 0x88.toByte(), 0, 2, 6, 0))
        return a == 0 || a == 10 || a == 127 || a >= 224 || (a == 100 && c in 64..127) ||
            (a == 169 && c == 254) || (a == 172 && c in 16..31) || (a == 192 && c in listOf(0, 168)) ||
            (a == 198 && c in 18..19) || (a == 198 && c == 51) || (a == 203 && c == 0)
    }

    private val ranges = listOf(
        "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
        "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22",
        "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
    )

    fun isCloudflare(ip: String): Boolean {
        if (isBogon(ip)) return false
        if (ip.contains(':')) return ip.lowercase().startsWith("2606:4700:")
        fun number(s: String) = s.split('.').fold(0L) { a, v -> (a shl 8) or v.toLong() }
        return runCatching {
            ranges.any {
                val (base, bits) = it.split('/')
                val mask = (0xffffffffL shl (32 - bits.toInt())) and 0xffffffffL
                number(ip) and mask == number(base) and mask
            }
        }.getOrDefault(false)
    }
}
