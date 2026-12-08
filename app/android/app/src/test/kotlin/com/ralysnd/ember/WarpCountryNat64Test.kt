package com.ralysnd.ember

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2175 — contract tests C-1..C-5 for the ported Nat64 pair
 * (spec §5.1). Pure seams only, real payloads — no Android runtime:
 * the gateway math, the catalogue, the trace verdict, the ranking, and
 * the probe/lane isolation. The `Context`-backed stores (selection,
 * probes, failures) are exercised through the same pure overloads
 * (`candidatesFor` / `pickFor`) with canned stores.
 *
 * Donor parity: every expected value below is the donor
 * (`Nat64Exits` / `Nat64Probe`) behaviour on the same input — the
 * port must behave identically, only the face is Ember's.
 */
class WarpCountryNat64Test {

    // ── C-1: gateway embed / endpoint ─────────────────────────────────────────────────────────

    @Test
    fun `C-1 embed writes the Cloudflare IPv4 into the gateway prefix`() {
        assertEquals(
            "2a00:1098:2c:0:0:5:a29f:c001",
            WarpCountryExits.embed("2a00:1098:2c:0:0:5::", "162.159.192.1"),
        )
    }

    @Test
    fun `C-1 endpoint is the bracketed address with the protocol port`() {
        val gw = WarpCountryExits.Gateway(
            "2a00:1098:2c:0:0:5::", "GB", "London", "nat64.net",
            WarpCountryExits.Source.BUILT_IN, verified = true,
        )
        assertEquals(
            "[2a00:1098:2c:0:0:5:a29f:c001]:2408",
            WarpCountryExits.endpoint(gw, WarpCountryExits.Proto.WG),
        )
        assertEquals(
            "[2a00:1098:2c:0:0:5:a29f:c601]:443",
            WarpCountryExits.endpoint(gw, WarpCountryExits.Proto.MASQUE),
        )
    }

    @Test
    fun `C-1 malformed prefix or IPv4 embeds to null`() {
        assertNull(WarpCountryExits.embed("not-an-ip", "162.159.192.1"))
        assertNull(WarpCountryExits.embed("2a00:1098:2c:0:0:5::", "162.159.192"))
        assertNull(WarpCountryExits.embed("2a00:1098:2c:0:0:5::", "a.b.c.d"))
        assertNull(WarpCountryExits.keyOf("not-an-ip"))
        // Donor-faithful quirk (donor `embed` has no 0..255 check — an
        // out-of-range octet wraps through `toByte()`, exactly as the
        // donor does). Unreachable in practice: `embed` is only ever
        // called with the two Proto constants (162.159.192.1 /
        // 162.159.198.1). The Dart side is stricter (rejects 999);
        // the two agree on every real input.
        assertEquals(
            "2a00:1098:2c:0:0:5:e701:101",
            WarpCountryExits.embed("2a00:1098:2c:0:0:5::", "999.1.1.1"),
        )
    }

    @Test
    fun `C-1 keyOf is the 96-bit prefix as hex, spelling-insensitive`() {
        // `2a01:4f9:c010:3f02:64::` and `…:64:0::` are ONE gateway (donor).
        val a = WarpCountryExits.keyOf("2a01:4f9:c010:3f02:64::")
        val b = WarpCountryExits.keyOf("2a01:4f9:c010:3f02:64:0::")
        assertEquals(a, b)
        assertEquals("2a0104f9c0103f0200640000", a)
    }

    // ── C-2: catalogue ────────────────────────────────────────────────────────────────────────

    @Test
    fun `C-2 built-in catalogue is 19 gateways in 9 countries`() {
        val all = WarpCountryExits.builtInGateways
        assertEquals(19, all.size)
        assertEquals(
            setOf("AU", "DE", "FI", "GB", "HK", "LT", "NL", "SI", "US"),
            all.map { it.country }.toSet(),
        )
    }

    @Test
    fun `C-2 onePerCountry returns exactly one gateway per country`() {
        val one = WarpCountryExits.onePerCountryOf(WarpCountryExits.builtInGateways)
        assertEquals(9, one.size)
        assertEquals(9, one.map { it.country }.toSet().size)
    }

    @Test
    fun `C-2 countries puts verified countries first`() {
        val countries = WarpCountryExits.countriesOf(WarpCountryExits.builtInGateways)
        assertEquals(9, countries.size)
        // Every country with a verified gateway sorts before every
        // country without one (donor `countries()`).
        val verified = WarpCountryExits.builtInGateways
            .filter { it.verified }.map { it.country }.toSet()
        val firstUnverified = countries.indexOfFirst { it !in verified }
        val lastVerified = countries.indexOfLast { it in verified }
        assertTrue(lastVerified < firstUnverified)
        // GB/NL/DE/FI all have a verified gateway; AU/HK/LT/SI do not.
        assertTrue(countries.subList(0, 4).toSet() == setOf("GB", "NL", "DE", "FI"))
    }

    // ── C-3: trace parser (the probe's verdict) ───────────────────────────────────────────────

    private val traceOk = "fl=1\nwarp=on\nloc=DE\ncolo=FRA\nip=2a00:1098:2c:0:0:5:a29f:c001\n"

    @Test
    fun `C-3 trace with warp=on is a carried tunnel with its exit loc and colo`() {
        val v = WarpCountryProbe.verdictOfTrace(traceOk)
        assertTrue(v.ok)
        assertEquals("DE", v.exitLoc)
        assertEquals("FRA", v.colo)
    }

    @Test
    fun `C-3 trace with warp=off is not a carried tunnel`() {
        val v = WarpCountryProbe.verdictOfTrace(traceOk.replace("warp=on", "warp=off"))
        assertFalse(v.ok)
    }

    @Test
    fun `C-3 empty or unparsable trace is not a carried tunnel`() {
        assertFalse(WarpCountryProbe.verdictOfTrace(null).ok)
        assertFalse(WarpCountryProbe.verdictOfTrace("").ok)
        assertFalse(WarpCountryProbe.verdictOfTrace("fl=1\nloc=DE\n").ok)
    }

    // ── C-4: ranking ──────────────────────────────────────────────────────────────────────────

    private fun probe(ok: Boolean, rtt: Long?, mbps: Double?, at: Long) =
        WarpCountryExits.Probe(ok = ok, rttMs = rtt, mbps = mbps, at = at)

    @Test
    fun `C-4 evidence ranks speed-carried, trace-only, unmeasured, dead`() {
        val now = 1_000_000_000L
        val carried = probe(ok = true, rtt = 300, mbps = 7.4, at = now - 1000)
        val traceOnly = probe(ok = true, rtt = 220, mbps = null, at = now - 1000)
        val dead = probe(ok = false, rtt = null, mbps = null, at = now - 1000)
        val stale = probe(ok = true, rtt = 100, mbps = 9.9, at = now - WarpCountryExits.FRESH_MS - 1)
        assertEquals(0, WarpCountryExits.evidence(carried, now))
        assertEquals(1, WarpCountryExits.evidence(traceOnly, now))
        assertEquals(2, WarpCountryExits.evidence(null, now))
        assertEquals(2, WarpCountryExits.evidence(stale, now))
        assertEquals(3, WarpCountryExits.evidence(dead, now))
    }

    @Test
    fun `C-4 order is evidence, then RTT, then verified — and one failure demotes one step`() {
        val now = 1_000_000_000L
        fun gw(prefix: String, country: String, verified: Boolean = false) =
            WarpCountryExits.Gateway(prefix, country, "", "t", WarpCountryExits.Source.BUILT_IN, verified)
        val carried = gw("2a00:1098:2c:0:0:5::", "GB", verified = true)
        val traceOnly = gw("2a00:1098:2b:0:0:1::", "NL", verified = true)
        val unmeasured = gw("2a01:4f8:c2c:123f:64:5::", "DE", verified = true)
        val dead = gw("2a01:4f9:c010:3f02:64:0::", "FI")
        val probes = mapOf(
            carried.key to probe(ok = true, rtt = 328, mbps = 7.4, at = now - 1000),
            traceOnly.key to probe(ok = true, rtt = 220, mbps = null, at = now - 1000),
            dead.key to probe(ok = false, rtt = null, mbps = null, at = now - 1000),
        )
        val ordered = WarpCountryExits.order(
            listOf(dead, unmeasured, traceOnly, carried), probes, { 0 }, now,
        )
        assertEquals(listOf(carried, traceOnly, unmeasured, dead), ordered)
        // One recorded failure demotes exactly one evidence step: the
        // carried gateway (0 + 1) now ties the trace-only one (1 + 0) and
        // loses the tie on RTT (328 > 220) — but still beats unmeasured.
        val demoted = WarpCountryExits.order(
            listOf(dead, unmeasured, traceOnly, carried), probes,
            { if (it == carried) 1 else 0 }, now,
        )
        assertEquals(listOf(traceOnly, carried, unmeasured, dead), demoted)
    }

    @Test
    fun `C-4 pickFor resolves a country, fastest, and direct`() {
        val now = 1_000_000_000L
        val all = WarpCountryExits.builtInGateways
        val probes = mapOf(
            WarpCountryExits.keyOf("2a00:1098:2c:0:0:5::")!! to
                probe(ok = true, rtt = 328, mbps = 7.4, at = now - 1000),
        )
        // No DE probe: all three DE gateways are unmeasured (evidence 2),
        // all verified — stable order keeps the catalogue's first, Nuremberg.
        val de = WarpCountryExits.pickFor("DE", all, probes, { 0 }, now, WarpCountryExits.Proto.WG)
        assertEquals("[2a01:4f8:c2c:123f:64:5:a29f:c001]:2408", de)
        val fastest = WarpCountryExits.pickFor("fastest", all, probes, { 0 }, now, WarpCountryExits.Proto.WG)
        assertEquals("[2a00:1098:2c:0:0:5:a29f:c001]:2408", fastest)
        assertNull(WarpCountryExits.pickFor("", all, probes, { 0 }, now, WarpCountryExits.Proto.WG))
        assertNull(WarpCountryExits.pickFor("XX", all, probes, { 0 }, now, WarpCountryExits.Proto.WG))
    }

    // ── fetched-list parsing (donor parseTable / countryCode) ───────────────────────────────

    @Test
    fun `parseTable reads prefixes from markdown rows and skips resolver addresses`() {
        val md = """
            | Country | NAT64 prefix | DNS64 resolver |
            | Germany | 2a01:4f8:c2c:123f:64:5::/96 | 2a01:4f8:c2c:123f:64:5::1 |
            | Netherlands | 2a00:1098:2b:0:0:1:: | 2a00:1098:2b:0:0:1 |
            | United States | 2602:fc59:b0:64:: | |
            | Not a country | 2001:db8::/96 | |
            """.trimIndent()
        val rows = WarpCountryExits.parseTable(md)
        assertEquals(
            listOf(
                "2a01:4f8:c2c:123f:64:5::" to "DE",
                "2a00:1098:2b:0:0:1::" to "NL",
                "2602:fc59:b0:64::" to "US",
            ),
            rows,
        )
        assertEquals("GB", WarpCountryExits.countryCode("United Kingdom"))
        assertEquals("US", WarpCountryExits.countryCode("USA"))
        assertNull(WarpCountryExits.countryCode("Not a country"))
    }

    // ── C-5: identity isolation ───────────────────────────────────────────────────────────────

    @Test
    fun `C-5 probe lanes touch no live dir and no live port`() {
        assertTrue(WarpCountryProbe.PROBE_DIRS.none { it in WarpCountryProbe.LIVE_DIRS })
        assertTrue(WarpCountryProbe.PROBE_PORTS.none { it in WarpCountryProbe.LIVE_PORTS })
        assertEquals(4, WarpCountryProbe.PROBE_DIRS.size)
        assertEquals(4, WarpCountryProbe.PROBE_PORTS.size)
        assertEquals(listOf(20900, 20901, 20902, 20903), WarpCountryProbe.PROBE_PORTS)
        assertEquals(
            listOf("warp/probe0", "warp/probe1", "warp/probe2", "warp/probe3"),
            WarpCountryProbe.PROBE_DIRS,
        )
        // The Dart side pins the same constants (warp_country.dart
        // kWarpProbeDirs / kWarpProbePorts vs kWarpLiveDirs /
        // kWarpLivePorts) — the two sides must agree.
        assertTrue(WarpCountryProbe.LIVE_DIRS.containsAll(listOf("cfwarp", "aether-ralysnd", "emberwarp")))
        assertTrue(WarpCountryProbe.LIVE_PORTS.containsAll(listOf(20870, 20810, 20850, 20851, 20853, 20854)))
    }

    // ── speed seam (donor Nat64Probe.speed arithmetic) ────────────────────────────────────────

    @Test
    fun `speedMbps is null under the 32 KiB floor and megabits above it`() {
        assertNull(WarpCountryProbe.speedMbps(31 * 1024, 1000))
        assertEquals(16.0, WarpCountryProbe.speedMbps(2_000_000, 1000)!!, 0.001)
        // 2 MB in 3.5 s (the donor's Frankfurt number) is ~4.57 Mbit/s.
        assertEquals(4.571, WarpCountryProbe.speedMbps(2_000_000, 3500)!!, 0.001)
    }
}
