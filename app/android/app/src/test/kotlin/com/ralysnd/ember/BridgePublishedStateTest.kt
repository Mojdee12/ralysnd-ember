package com.ralysnd.ember

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2182 — regression lock for adversarial-review
 * finding M2 (stale killSwitchHeld never demoted).
 *
 * The 2181 shape demoted stale running / ready /
 * trafficProven but returned killSwitchHeld verbatim — and
 * the review's literal fix (`&& !stale`) was itself a
 * no-op for the M2 file: staleness was gated on `running`,
 * and the hold branch of stopBridge() publishes with
 * running=false, so a dead :bridge process's hold file
 * could never go stale. The fix makes staleness purely
 * the snapshot's age and demotes the hold with it.
 *
 * These tests drive the REAL seam
 * (BridgeVpnService.parsePublishedState, the exact
 * function the bridgeState channel reads through) with
 * hand-built snapshots — no service, no file, no native
 * library. The M2 test below FAILS on the 2181 code and
 * on the review's literal one-liner, and passes only on
 * the age-based fix.
 *
 * Note the fail-safe direction the fix takes: a LIVE hold
 * also ages out after STALE_SNAPSHOT_MS (the service
 * publishes the hold once and never refreshes it), so the
 * map under-claims protection rather than over-claiming
 * it. The fuller fix — a republish heartbeat while held
 * (Psiphon B10-1 shape) so a live hold stays fresh — is
 * carried as follow-up. No Dart consumer reads the
 * bridge map's killSwitchHeld today (BridgeState in
 * bridge_platform.dart ignores the key; the hold is
 * surfaced by the native notification), so the aging
 * changes no on-screen state yet — it fixes the
 * published contract a future reader would trust.
 */
class BridgePublishedStateTest {

    private fun snapshot(
        running: Boolean = false,
        ready: Boolean = false,
        trafficProven: Boolean = false,
        killSwitchHeld: Boolean = false,
        publishedAtMs: Long = System.currentTimeMillis(),
        withTimestamp: Boolean = true,
    ): String {
        val json = JSONObject()
            .put("running", running)
            .put("ready", ready)
            .put("trafficProven", trafficProven)
            .put("up", 0L)
            .put("down", 0L)
            .put("name", "")
            .put("kind", "")
            .put("stage", if (killSwitchHeld) "kill-switch-held" else "")
            .put("error", "")
            .put("killSwitchHeld", killSwitchHeld)
        if (withTimestamp) json.put("publishedAtMs", publishedAtMs)
        return json.toString()
    }

    @Test
    fun `stale hold demotes to false - the M2 shape`() {
        // The exact M2 file: the :bridge process died while
        // a kill-switch hold was published (running=false,
        // killSwitchHeld=true, timestamp frozen at the hold).
        // 60 s old: past the 30 s staleness line.
        val raw = snapshot(
            killSwitchHeld = true,
            publishedAtMs = System.currentTimeMillis() - 60_000L,
        )
        val parsed = BridgeVpnService.parsePublishedState(raw)
        assertFalse(parsed["killSwitchHeld"] as Boolean)
        assertFalse(parsed["running"] as Boolean)
    }

    @Test
    fun `fresh hold stays held`() {
        val raw = snapshot(killSwitchHeld = true)
        val parsed = BridgeVpnService.parsePublishedState(raw)
        assertTrue(parsed["killSwitchHeld"] as Boolean)
        assertFalse(parsed["running"] as Boolean)
    }

    @Test
    fun `stale running session demotes running ready and trafficProven`() {
        // Pre-existing 2181 behaviour, locked: a live claim
        // older than the staleness line reads as stopped.
        val raw = snapshot(
            running = true,
            ready = true,
            trafficProven = true,
            publishedAtMs = System.currentTimeMillis() - 60_000L,
        )
        val parsed = BridgeVpnService.parsePublishedState(raw)
        assertFalse(parsed["running"] as Boolean)
        assertFalse(parsed["ready"] as Boolean)
        assertFalse(parsed["trafficProven"] as Boolean)
    }

    @Test
    fun `fresh running session is unchanged`() {
        val raw = snapshot(
            running = true,
            ready = true,
            trafficProven = true,
        )
        val parsed = BridgeVpnService.parsePublishedState(raw)
        assertTrue(parsed["running"] as Boolean)
        assertTrue(parsed["ready"] as Boolean)
        assertTrue(parsed["trafficProven"] as Boolean)
    }

    @Test
    fun `hold without a timestamp demotes - fail-safe on a corrupt file`() {
        // publishState always writes publishedAtMs; a file
        // without one is corrupt or legacy, and its age
        // reads as unbounded — the hold must not survive it.
        val raw = snapshot(killSwitchHeld = true, withTimestamp = false)
        val parsed = BridgeVpnService.parsePublishedState(raw)
        assertFalse(parsed["killSwitchHeld"] as Boolean)
    }

    @Test
    fun `missing blank and malformed snapshots read as stopped defaults`() {
        for (raw in listOf(null, "", "   ", "not json")) {
            val parsed = BridgeVpnService.parsePublishedState(raw)
            assertFalse(parsed["running"] as Boolean)
            assertFalse(parsed["ready"] as Boolean)
            assertFalse(parsed["trafficProven"] as Boolean)
            assertFalse(parsed["killSwitchHeld"] as Boolean)
            assertEquals(true, parsed["available"])
        }
    }
}
