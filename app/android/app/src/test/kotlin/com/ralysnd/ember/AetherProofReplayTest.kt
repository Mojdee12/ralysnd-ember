package com.ralysnd.ember

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2163 — the EmberWarp honesty regression lock
 * (diagnosis-emberwarp-2162 §9.2; the owner's
 * critical-fix regression-lock rule).
 *
 * Replays the 2026-12-02 device session (build 2162,
 * Aether WG face, endpoint 188.114.96.1:1701) against the
 * REAL seams dataProbe and handleLine use — the stage
 * parser's predicates, the validation ledger's line
 * transitions (AetherValidationLedger.onLine is the exact
 * function handleLine calls) and the override decision
 * (AetherProofDecision, the exact function dataProbe's
 * verdict calls). The transport is scripted at the
 * decision level (the failure KIND a probe run produced),
 * per the diagnosis's formulation.
 *
 * On the 2162 semantics (freshness-only verdict, no
 * death-line withdrawal) the replay and the refusal
 * variant FAIL; on the fixed semantics they pass. The
 * legitimate-2116 variant passes on BOTH — it pins the
 * override's reason to exist, so deleting the override
 * outright also goes red.
 */
class AetherProofReplayTest {

    // The session's lines, verbatim from the owner's
    // screenshot of the in-app Aether log (build 2162).
    private val candidateLine =
        "[2026-12-02T15:52:56.616Z INFO aether::wg_prober] " +
            "[+] wg candidate ok 188.114.96.1:1701 " +
            "rtt=1.111725846s"
    private val deathLine =
        "[2026-12-02T15:53:06.622Z WARN aether] " +
            "[-] WireGuard tunnel ended: other: tunnel " +
            "failed validation: other: dataplane timeout; " +
            "reconnecting"
    private val proofLine =
        "[2026-12-02T15:53:18.195Z INFO aether] " +
            "[+] wireguard tunnel validated (end-to-end " +
            "data confirmed); serving socks5"
    private val retryLine =
        "aether: found no data-plane endpoint, " +
            "trying next profile"

    private val freshMs = 180_000L
    private val t0 = 5_000_000L

    private fun decide(
        ledger: AetherValidationLedger,
        slotConnected: Boolean,
        kind: AetherProbeFailureKind,
        nowMs: Long,
    ): Boolean = AetherProofDecision.overrideApplies(
        stampFresh = ledger.fresh(nowMs) &&
            ledger.stampBelongsToCurrentGeneration(),
        slotConnected = slotConnected,
        stampGeneration = ledger.stampGeneration,
        currentGeneration = ledger.generation,
        failureKind = kind,
    )

    @Test
    fun rttSecondsFormParses() {
        // The WG prober's seconds form (item 6): the
        // adaptive probe budget was inert on the WG face
        // because only "rtt N ms" parsed.
        assertEquals(1111, AetherStageParser.rttMs(candidateLine))
        // The millisecond form still parses.
        assertEquals(
            250,
            AetherStageParser.rttMs("endpoint probe rtt 250 ms"),
        )
    }

    @Test
    fun tunnelDeathVocabulary() {
        assertTrue(AetherStageParser.isTunnelDeath(deathLine))
        assertTrue(
            AetherStageParser.isTunnelDeath("masque tunnel closed"),
        )
        assertTrue(
            AetherStageParser.isTunnelDeath("wg tunnel exited (code 1)"),
        )
        assertFalse(AetherStageParser.isTunnelDeath(proofLine))
        assertFalse(AetherStageParser.isTunnelDeath(candidateLine))
    }

    @Test
    fun screenshotSequenceReplay() {
        val ledger = AetherValidationLedger(freshMs)
        ledger.onRunStart()

        // 15:53:06 — validation #1 fails; the core's own
        // death line lands. No stamp may exist.
        ledger.onLine(deathLine, t0, stageConnected = false)
        assertEquals(0L, ledger.stampAtMs)
        assertFalse(ledger.fresh(t0))

        // 15:53:18 — validation #2 passes; the stamp lands
        // on the current generation.
        ledger.onLine(proofLine, t0 + 12_000, stageConnected = false)
        assertTrue(ledger.fresh(t0 + 12_000))
        assertTrue(ledger.stampBelongsToCurrentGeneration())

        // The tunnel dies again (the death vocabulary the
        // screenshot's session turns on). The stamp is
        // void from this line, however fresh.
        ledger.onLine(deathLine, t0 + 20_000, stageConnected = true)
        assertEquals(0L, ledger.stampAtMs)
        assertFalse(ledger.stampBelongsToCurrentGeneration())
        assertFalse(ledger.fresh(t0 + 25_000))

        // The app's data probe now times out (http204 read
        // timeout, as in the session). The verdict must be
        // FAIL — even if a reader still believed the slot
        // connected, a dead generation's stamp cannot
        // override the probe.
        assertFalse(
            decide(
                ledger,
                slotConnected = true,
                kind = AetherProbeFailureKind.TIMEOUT,
                nowMs = t0 + 25_000,
            ),
        )
        assertFalse(
            decide(
                ledger,
                slotConnected = false,
                kind = AetherProbeFailureKind.TIMEOUT,
                nowMs = t0 + 25_000,
            ),
        )
    }

    @Test
    fun refusalIsNeverOverridden() {
        // The session's second half: the SOCKS server
        // refused the trace (REP 1) while the stamp was
        // fresh. A refusal is the server stating, now,
        // that the tunnel is not there — it outranks any
        // stamp, as does any non-timeout failure shape.
        val ledger = AetherValidationLedger(freshMs)
        ledger.onRunStart()
        ledger.onLine(proofLine, t0, stageConnected = false)
        assertFalse(
            decide(
                ledger,
                slotConnected = true,
                kind = AetherProbeFailureKind.REFUSAL,
                nowMs = t0 + 5_000,
            ),
        )
        assertFalse(
            decide(
                ledger,
                slotConnected = true,
                kind = AetherProbeFailureKind.OTHER,
                nowMs = t0 + 5_000,
            ),
        )
    }

    @Test
    fun legitimate2116CaseStillOverrides() {
        // Variant C — the case B5-8 was built for
        // (2026-11-19): a genuinely-carrying tunnel the
        // engine just validated, whose app re-probe times
        // out once on a slow path. The connect must still
        // pass on the stamp. (If this goes red, the fix
        // deleted the override instead of bounding it.)
        val ledger = AetherValidationLedger(freshMs)
        ledger.onRunStart()
        ledger.onLine(proofLine, t0, stageConnected = false)
        assertTrue(
            decide(
                ledger,
                slotConnected = true,
                kind = AetherProbeFailureKind.TIMEOUT,
                nowMs = t0 + 30_000,
            ),
        )
    }

    @Test
    fun staleStampDoesNotOverride() {
        val ledger = AetherValidationLedger(freshMs)
        ledger.onRunStart()
        ledger.onLine(proofLine, t0, stageConnected = false)
        assertFalse(
            decide(
                ledger,
                slotConnected = true,
                kind = AetherProbeFailureKind.TIMEOUT,
                nowMs = t0 + freshMs + 1_000,
            ),
        )
    }

    @Test
    fun retryAfterConnectedWithdrawsStamp() {
        // The build-2116 withdrawal, kept: a data-plane
        // retry AFTER connected voids the stamp.
        val ledger = AetherValidationLedger(freshMs)
        ledger.onRunStart()
        ledger.onLine(proofLine, t0, stageConnected = false)
        ledger.onLine(retryLine, t0 + 5_000, stageConnected = true)
        assertEquals(0L, ledger.stampAtMs)
        assertFalse(
            decide(
                ledger,
                slotConnected = true,
                kind = AetherProbeFailureKind.TIMEOUT,
                nowMs = t0 + 6_000,
            ),
        )
        // The same retry line BEFORE connected is scan
        // progress, not a demotion — the stamp survives.
        val early = AetherValidationLedger(freshMs)
        early.onRunStart()
        early.onProof(t0)
        early.onLine(retryLine, t0 + 5_000, stageConnected = false)
        assertTrue(early.fresh(t0 + 5_000))
    }

    // ---------------------------------------------------------------
    // Build 2164 (WS-3(c)): the counter-corroboration truth
    // table, driving the REAL decision function dataProbe's
    // verdict calls (AetherProofDecision
    // .counterCorroborationApplies). The corroboration may
    // pass a failed probe ONLY when a leg already passed
    // through the tunnel AND the session counters moved by
    // a real transfer's worth — and never on a REFUSAL,
    // even with legs passed and counters flying (a refusal
    // during leg k means legs before k passed; the veto is
    // what keeps that case a failure).
    // RED on 2163 semantics: the decision did not exist —
    // the one-line flip is counterCorroborationApplies
    // returning false unconditionally, which fails the two
    // `true` rows below.
    // ---------------------------------------------------------------

    @Test
    fun counterCorroborationTruthTable() {
        // Timeout, one leg through, counters moved past a
        // handshake's worth → corroborated.
        assertTrue(
            AetherProofDecision.counterCorroborationApplies(
                AetherProbeFailureKind.TIMEOUT,
                legsPassed = 1,
                counterDeltaBytes = 2000,
            ),
        )
        // REFUSAL vetoes everything, however much moved.
        assertFalse(
            AetherProofDecision.counterCorroborationApplies(
                AetherProbeFailureKind.REFUSAL,
                legsPassed = 3,
                counterDeltaBytes = 999999,
            ),
        )
        // No leg through the tunnel: counters alone are
        // never sole evidence.
        assertFalse(
            AetherProofDecision.counterCorroborationApplies(
                AetherProbeFailureKind.TIMEOUT,
                legsPassed = 0,
                counterDeltaBytes = 5000,
            ),
        )
        // Keepalive-scale movement (~100 B) does not count.
        assertFalse(
            AetherProofDecision.counterCorroborationApplies(
                AetherProbeFailureKind.TIMEOUT,
                legsPassed = 2,
                counterDeltaBytes = 100,
            ),
        )
        // The threshold itself is inclusive: exactly one
        // handshake's worth, one leg, a non-refusal kind.
        assertTrue(
            AetherProofDecision.counterCorroborationApplies(
                AetherProbeFailureKind.OTHER,
                legsPassed = 1,
                counterDeltaBytes = 1500,
            ),
        )
        assertEquals(
            1500L,
            AetherProofDecision.PROBE_COUNTER_MOVE_MIN_BYTES,
        )
    }

    @Test
    fun newRunVoidsPreviousStamp() {
        val ledger = AetherValidationLedger(freshMs)
        ledger.onRunStart()
        ledger.onLine(proofLine, t0, stageConnected = false)
        ledger.onRunStart()
        assertFalse(ledger.fresh(t0 + 1_000))
        assertFalse(ledger.stampBelongsToCurrentGeneration())
        assertFalse(
            decide(
                ledger,
                slotConnected = true,
                kind = AetherProbeFailureKind.TIMEOUT,
                nowMs = t0 + 1_000,
            ),
        )
    }
}
