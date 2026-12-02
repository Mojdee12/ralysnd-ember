package com.ralysnd.ember

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2163 — the Psiphon-chain regression lock
 * (diagnosis-psiphon-chain-2162 §8; the owner's
 * critical-fix regression-lock rule).
 *
 * Replays the 2026-12-02 chained-session failure: a stale
 * `psiphon` claim marker (left by a standalone TUN-mode
 * session whose process was killed), a live proxy-only
 * underlay the chain just started, and the host's chained
 * ACTION_START claim. The drive goes through the REAL
 * decision seam (EngineClaimDecision — the exact function
 * EngineClaim.claim consults) and the REAL stop guards
 * (PsiphonStopGuard); the marker store is a plain variable
 * applying claim()'s own transition rules (the marker
 * moves to the claimant in every case; a stop is
 * delivered to the previous owner only on DISPLACE),
 * because the funnel's Android edges (Context, intents,
 * the marker file) cannot run on a host JVM — the same
 * seam discipline as the EmberWarp lock.
 *
 * On the 2162 semantics (no subordinate relation, no stop
 * guards) the replay and both guard variants FAIL; on the
 * fixed semantics they pass. Variant A passes on BOTH —
 * it pins legitimate displacement, so deleting
 * displacement wholesale also goes red.
 */
class ChainClaimReplayTest {

    /** claim()'s transition rules over a plain marker. */
    private class ClaimFunnel {
        var marker: String? = null
        val stopsDelivered = mutableListOf<String>()
        val journal = mutableListOf<String>()

        fun claim(engine: String, subordinate: String? = null): ClaimAction {
            val previous = marker
            val action =
                EngineClaimDecision.decide(previous, engine, subordinate)
            when (action) {
                ClaimAction.DISPLACE -> {
                    stopsDelivered.add(previous!!)
                    journal.add(
                        "engine-claim: $engine displaced $previous",
                    )
                }
                ClaimAction.HOST_SUBORDINATE ->
                    journal.add(
                        "engine-claim: $engine hosts $previous underlay",
                    )
                ClaimAction.TAKE_XRAY_HOSTED ->
                    journal.add(
                        "engine-claim: $engine takes the " +
                            "xray-hosted slot from $previous",
                    )
                ClaimAction.TAKE_CLEAN -> {}
            }
            marker = engine
            return action
        }
    }

    @Test
    fun tonightsSequence() {
        // 19:37:55 — the standalone TUN-mode session claimed.
        val funnel = ClaimFunnel()
        funnel.claim(EngineClaim.PSIPHON)
        assertEquals(EngineClaim.PSIPHON, funnel.marker)
        // The process died; no release ran. The marker stands.
        // 19:40:12 — the chain's host starts with its
        // underlay named as subordinate.
        val action = funnel.claim(
            EngineClaim.XRAY,
            subordinate = EngineClaim.PSIPHON,
        )
        // (a) the underlay is hosted, not displaced;
        assertEquals(ClaimAction.HOST_SUBORDINATE, action)
        // (b) no stop is delivered to PsiphonVpnService;
        assertTrue(funnel.stopsDelivered.isEmpty())
        // (c) the marker ends naming the host;
        assertEquals(EngineClaim.XRAY, funnel.marker)
        // (d) the displacement breadcrumb does not fire —
        // the hosting one does.
        assertFalse(
            funnel.journal.any { it.contains("displaced") },
        )
        assertTrue(
            funnel.journal.any {
                it == "engine-claim: xray hosts psiphon underlay"
            },
        )
    }

    @Test
    fun legitimateDisplacementIntact() {
        // Variant A — the single-engine law: a NON-chained
        // Xray start over a live TUN-mode Psiphon claim
        // still displaces it.
        val funnel = ClaimFunnel()
        funnel.claim(EngineClaim.PSIPHON)
        val action = funnel.claim(EngineClaim.XRAY)
        assertEquals(ClaimAction.DISPLACE, action)
        assertEquals(
            listOf(EngineClaim.PSIPHON),
            funnel.stopsDelivered,
        )
        assertEquals(EngineClaim.XRAY, funnel.marker)
        // And an unrelated engine is displaced as always.
        val other = ClaimFunnel()
        other.claim(EngineClaim.MOZILLA)
        assertEquals(
            ClaimAction.DISPLACE,
            other.claim(EngineClaim.XRAY),
        )
    }

    @Test
    fun xrayHostedPrecedentIntact() {
        // The 2119 relation the subordinate mirrors: hosted
        // kinds never stop each other; the marker still
        // moves.
        val funnel = ClaimFunnel()
        funnel.claim(EngineClaim.WARP)
        assertEquals(
            ClaimAction.TAKE_XRAY_HOSTED,
            funnel.claim(EngineClaim.AETHER),
        )
        assertTrue(funnel.stopsDelivered.isEmpty())
        assertEquals(EngineClaim.AETHER, funnel.marker)
        // A free slot and an own marker are clean takes.
        val clean = ClaimFunnel()
        assertEquals(
            ClaimAction.TAKE_CLEAN,
            clean.claim(EngineClaim.XRAY),
        )
        assertEquals(
            ClaimAction.TAKE_CLEAN,
            clean.claim(EngineClaim.XRAY),
        )
    }

    @Test
    fun displacementStopGuard() {
        // C2 — defence in depth at the stop funnel itself:
        // a claim displacement must not land on a
        // proxy-only instance, whatever the claim decided.
        assertTrue(
            PsiphonStopGuard.ignoresDisplacementStop(
                PsiphonStopGuard.ORIGIN_DISPLACEMENT,
                vpnMode = false,
            ),
        )
        // A TUN-mode instance is what displacement means.
        assertFalse(
            PsiphonStopGuard.ignoresDisplacementStop(
                PsiphonStopGuard.ORIGIN_DISPLACEMENT,
                vpnMode = true,
            ),
        )
        // Ordinary stops (the user's, the host's reap, the
        // Dart reaps) carry no origin and always land.
        assertFalse(
            PsiphonStopGuard.ignoresDisplacementStop(
                null,
                vpnMode = false,
            ),
        )
    }

    @Test
    fun lateReapCannotKillNewGeneration() {
        // Variant C — cycle 2's lead candidate: session 1's
        // reap, addressed to generation 1000, lands after
        // the retry's underlay (generation 2000) started.
        assertFalse(PsiphonStopGuard.reapApplies(1_000, 2_000))
        // The reap addressed to the live generation lands.
        assertTrue(PsiphonStopGuard.reapApplies(2_000, 2_000))
        // An unscoped reap (the user's stop, Dart's) lands
        // on any generation.
        assertTrue(PsiphonStopGuard.reapApplies(0, 2_000))
        assertTrue(PsiphonStopGuard.reapApplies(0, 0))
    }
}
