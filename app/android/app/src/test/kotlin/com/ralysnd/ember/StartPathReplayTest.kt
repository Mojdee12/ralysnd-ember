package com.ralysnd.ember

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2164 — the no-silent-start-deaths regression lock
 * (diagnosis-round2-2163 §A.4; the owner's critical-fix
 * regression-lock rule).
 *
 * Replays the 2026-12-02 chained-session failure at the
 * seam it died in: across builds 2161–2163, every chained
 * startTunnel attempt passed the core spawn and then died
 * at one of the two steps between the spawn and
 * `running = true` — establishTun or the hev bridge start —
 * both of which called fail() with an EMPTY reason, so
 * coreProblem stayed empty, Dart threw the bare
 * 'start-failed', and no adoption, proof or verdict line
 * was ever written. The drive goes through the REAL seam
 * (StartFailureReason — the exact object every start-path
 * fail site in XrayVpnService now consults); the funnel
 * below applies fail()'s own publication rule (a non-empty
 * reason becomes coreProblem) over a plain variable,
 * because fail() itself is Android-bound — the same seam
 * discipline as the chain-claim and EmberWarp locks.
 *
 * RED demonstration (coordinator): in
 * StartFailureReason.kt, change the single construction
 * line in `failure(...)` from `Failure(reason,
 * breadcrumbTag)` to `Failure("", breadcrumbTag)` — the
 * 2163 semantics, every step silent — and this suite goes
 * RED (the table test's non-empty assertion and the exact
 * hev/establish string assertions all fail). Restore the
 * line for GREEN.
 */
class StartPathReplayTest {

    /**
     * fail()'s publication rule over plain state: a start
     * step's failure records its breadcrumb and, when the
     * reason is non-empty, publishes it as coreProblem.
     */
    private class StartFunnel {
        var coreProblem = ""
        val breadcrumbs = mutableListOf<String>()

        fun failAt(step: StartFailureReason.Failure) {
            breadcrumbs.add(StartFailureReason.breadcrumb(step))
            if (step.reason.isNotEmpty()) coreProblem = step.reason
        }
    }

    @Test
    fun everyStepPublishesAReasonAndBreadcrumb() {
        // The lock's table: every step in the contract —
        // including SPAWN, listed for completeness though
        // spawnCoreLocked keeps its own reasons — maps to a
        // non-empty, user-safe reason and a breadcrumb tag,
        // and no two steps share a tag (a shared tag would
        // make crash.log name the wrong step).
        val steps = StartFailureReason.all()
        assertEquals(8, steps.size)
        val tags = mutableSetOf<String>()
        for (step in steps) {
            assertTrue(step.reason.isNotEmpty())
            assertTrue(step.breadcrumbTag.isNotEmpty())
            assertTrue(tags.add(step.breadcrumbTag))
            assertEquals(
                "xray:start-failed:${step.breadcrumbTag}",
                StartFailureReason.breadcrumb(step),
            )
        }
    }

    @Test
    fun hevAndEstablishReasonsAreExact() {
        // The two steps diagnosis §A.4 convicted of silence
        // get their exact sentences pinned — a paraphrase
        // drift here is a different problem report reaching
        // the owner.
        assertEquals(
            "the hev tunnel bridge did not start",
            StartFailureReason.HEV_BRIDGE.reason,
        )
        assertEquals(
            "hev-bridge",
            StartFailureReason.HEV_BRIDGE.breadcrumbTag,
        )
        assertEquals(
            "the VPN permission was not granted, so the " +
                "tunnel could not be created",
            StartFailureReason.ESTABLISH_PERMISSION.reason,
        )
        assertEquals(
            "establish-permission",
            StartFailureReason.ESTABLISH_PERMISSION.breadcrumbTag,
        )
        assertEquals(
            "the system did not provide a tunnel interface " +
                "for this session",
            StartFailureReason.ESTABLISH_NULL.reason,
        )
        assertEquals(
            "establish-null",
            StartFailureReason.ESTABLISH_NULL.breadcrumbTag,
        )
    }

    @Test
    fun tonightsChainedAttemptReplay() {
        // The 2163 chained attempt, replayed at the seam:
        // the core spawned (spawnCoreLocked's own reasoned
        // sites were never the death — no 'Start failed'
        // journal line exists), so the death was one of the
        // two silent steps. Whichever it was, the session
        // must now END with that step's sentence published
        // as coreProblem and its breadcrumb on record —
        // in 2163 both funnels below ended with coreProblem
        // still "" and no breadcrumb, which is the whole
        // defect.
        val hevDeath = StartFunnel()
        hevDeath.failAt(StartFailureReason.HEV_BRIDGE)
        assertEquals(
            "the hev tunnel bridge did not start",
            hevDeath.coreProblem,
        )
        assertEquals(
            listOf("xray:start-failed:hev-bridge"),
            hevDeath.breadcrumbs,
        )

        val establishDeath = StartFunnel()
        establishDeath.failAt(StartFailureReason.ESTABLISH_NULL)
        assertEquals(
            StartFailureReason.ESTABLISH_NULL.reason,
            establishDeath.coreProblem,
        )
        assertEquals(
            listOf("xray:start-failed:establish-null"),
            establishDeath.breadcrumbs,
        )

        // The kill-switch order flip (diagnosis §A.4): with
        // the switch ON, establishTun runs BEFORE the spawn,
        // so its permission step is the other candidate —
        // it publishes too.
        val permissionDeath = StartFunnel()
        permissionDeath.failAt(StartFailureReason.ESTABLISH_PERMISSION)
        assertEquals(
            StartFailureReason.ESTABLISH_PERMISSION.reason,
            permissionDeath.coreProblem,
        )
        assertEquals(
            listOf("xray:start-failed:establish-permission"),
            permissionDeath.breadcrumbs,
        )
    }

    @Test
    fun warpAndSocksStartsPublishToo() {
        // The WARP / SOCKS starts inline their own
        // prepare/establish code (they never call
        // establishTun): their readiness and handoff steps
        // were equally silent in 2163 and publish now.
        val warp = StartFunnel()
        warp.failAt(StartFailureReason.WARP_CORE_NOT_READY)
        assertEquals(
            StartFailureReason.WARP_CORE_NOT_READY.reason,
            warp.coreProblem,
        )
        assertEquals(
            listOf("xray:start-failed:warp-core-not-ready"),
            warp.breadcrumbs,
        )

        val socks = StartFunnel()
        socks.failAt(StartFailureReason.SOCKS_ENGINE_NOT_READY)
        assertEquals(
            StartFailureReason.SOCKS_ENGINE_NOT_READY.reason,
            socks.coreProblem,
        )
        assertEquals(
            listOf("xray:start-failed:socks-engine-not-ready"),
            socks.breadcrumbs,
        )

        val handoff = StartFunnel()
        handoff.failAt(StartFailureReason.TUNLINK_HANDOFF)
        assertEquals(
            StartFailureReason.TUNLINK_HANDOFF.reason,
            handoff.coreProblem,
        )
        assertEquals(
            listOf("xray:start-failed:tunlink-handoff"),
            handoff.breadcrumbs,
        )

        // And a start that escapes through a body's catch
        // (or the startFailed net) publishes the exception
        // step instead of nothing.
        val escaped = StartFunnel()
        escaped.failAt(StartFailureReason.START_EXCEPTION)
        assertEquals(
            StartFailureReason.START_EXCEPTION.reason,
            escaped.coreProblem,
        )
        assertEquals(
            listOf("xray:start-failed:start-exception"),
            escaped.breadcrumbs,
        )
    }
}
