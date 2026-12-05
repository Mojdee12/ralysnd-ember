package com.ralysnd.ember

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Build 2169 — the queued-start-after-destroy regression
 * lock (mobile analysis M-1; the owner's critical-fix
 * regression-lock rule).
 *
 * Replays the convicted scenario against the REAL seam
 * (StartQueue — the exact class XrayVpnService's worker
 * and actionWorker now are): a start sits QUEUED behind a
 * running body when the service is destroyed; pre-2169 the
 * raw executor's shutdown() ran that queued start to
 * completion on the dead service and orphan core/bridge
 * processes spawned. The queue below must drop it.
 *
 * RED demonstration (coordinator): in StartQueue.kt,
 * change destroy() to call executor.shutdown() instead of
 * shutdownNow() AND remove the dequeue recheck in
 * execute() (the pre-2169 semantics) — the queued start
 * then runs and queuedStartNeverRunsAfterDestroy goes
 * RED. Restore for GREEN.
 */
class StartQueueReplayTest {

    @Test
    fun queuedStartNeverRunsAfterDestroy() {
        val queue = StartQueue()
        val blockerEntered = CountDownLatch(1)
        val releaseBlocker = CountDownLatch(1)
        val startRuns = AtomicInteger(0)

        // Occupy the single thread, so the start below is
        // genuinely QUEUED (not running) at destroy time —
        // the convicted interleaving.
        assertTrue(
            queue.execute {
                blockerEntered.countDown()
                releaseBlocker.await(10, TimeUnit.SECONDS)
            },
        )
        assertTrue(blockerEntered.await(10, TimeUnit.SECONDS))
        assertTrue(queue.execute { startRuns.incrementAndGet() })
        assertTrue(queue.busy)

        // The service dies while the start is still queued.
        queue.destroy()
        assertTrue(queue.isDestroyed)
        releaseBlocker.countDown()

        // Give the worker thread every chance to misbehave:
        // with the pre-2169 semantics the queued body runs
        // as soon as the blocker returns.
        Thread.sleep(500)
        assertEquals(0, startRuns.get())
    }

    @Test
    fun executeAfterDestroyIsRefused() {
        val queue = StartQueue()
        queue.destroy()
        val runs = AtomicInteger(0)
        assertFalse(queue.execute { runs.incrementAndGet() })
        Thread.sleep(200)
        assertEquals(0, runs.get())
        assertFalse(queue.busy)
    }

    @Test
    fun destroyDuringRunningBodyIsVisibleToTheBody() {
        // The F-1 seam contract (adversarial review): the
        // seam cannot stop a body already running — the
        // service's start bodies recheck isDestroyed after
        // their blocking steps and refuse to complete. What
        // the seam guarantees is that the flag is visible
        // to the in-flight body the moment destroy() lands.
        // (destroy() also interrupts the worker; a body in
        // a non-interruptible wait — the service's coreLock
        // and socket waits — proceeds to its recheck when
        // the wait ends, exactly as this body does after
        // catching the interrupt.)
        val queue = StartQueue()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val sawDestroyed = AtomicBoolean(false)
        assertTrue(
            queue.execute {
                entered.countDown()
                try {
                    release.await(10, TimeUnit.SECONDS)
                } catch (e: InterruptedException) {
                    // shutdownNow()'s interrupt: the wait
                    // ends early; the recheck still runs.
                }
                sawDestroyed.set(queue.isDestroyed)
            },
        )
        assertTrue(entered.await(10, TimeUnit.SECONDS))
        queue.destroy()
        release.countDown()
        val deadline = System.currentTimeMillis() + 5000
        while (!sawDestroyed.get() && System.currentTimeMillis() < deadline) {
            Thread.sleep(10)
        }
        assertTrue(sawDestroyed.get())
    }

    @Test
    fun destroyIsIdempotent() {
        val queue = StartQueue()
        queue.destroy()
        queue.destroy()
        assertTrue(queue.isDestroyed)
        assertFalse(queue.execute { })
    }

    @Test
    fun bodyRunsNormallyWhileAlive() {
        val queue = StartQueue()
        val ran = CountDownLatch(1)
        assertTrue(queue.execute { ran.countDown() })
        assertTrue(ran.await(10, TimeUnit.SECONDS))
        // Drained: nothing queued, nothing in flight.
        val deadline = System.currentTimeMillis() + 5000
        while (queue.busy && System.currentTimeMillis() < deadline) {
            Thread.sleep(10)
        }
        assertFalse(queue.busy)
        queue.destroy()
    }
}
