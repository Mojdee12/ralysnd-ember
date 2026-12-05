package com.ralysnd.ember

import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Build 2169 (mobile analysis M-1): a VPN service's
 * single-thread work queue with a TERMINAL destroy.
 *
 * Until 2168 XrayVpnService queued its starts on a raw
 * single-thread executor and ended it in onDestroy with
 * shutdown() — whose own semantics (and the service's own
 * comment) are "queued tasks still run to completion". A
 * stop/destroy that landed while a start sat in the queue
 * therefore ran the cleanup first and then executed the
 * queued startTunnel on the destroyed service: orphan core
 * and bridge processes spawned after the VPN claim was
 * released, able to hold the port/TUN until process death,
 * with no live service left to reap them.
 *
 * This seam owns the discipline the service now follows:
 *
 *  - [execute] wraps every body with a liveness recheck at
 *    dequeue time: a body that reaches the head of the
 *    queue after [destroy] NEVER runs its body.
 *  - [destroy] flips liveness FIRST (a body dequeued in the
 *    race window still refuses), then shutdownNow() drops
 *    whatever is still queued instead of running it.
 *  - [busy] reports queued or in-flight work, so an
 *    invalid start intent can tell "this service hosts a
 *    session or a start" from "this service is idle"
 *    (build 2169, analysis L-7).
 *
 * Pure JVM (java.util.concurrent only) so the JVM replay
 * lock (StartQueueReplayTest) drives the REAL mechanism —
 * the same seam discipline as StartFailureReason (2164)
 * and EngineClaim (2116).
 */
class StartQueue(
    threadFactory: ThreadFactory = ThreadFactory { r -> Thread(r) },
) {
    private val executor = ThreadPoolExecutor(
        1,
        1,
        0L,
        TimeUnit.MILLISECONDS,
        LinkedBlockingQueue<Runnable>(),
        threadFactory,
    )
    private val destroyed = AtomicBoolean(false)
    private val inFlight = AtomicInteger(0)

    /** True once [destroy] has run. Terminal: never resets. */
    val isDestroyed: Boolean
        get() = destroyed.get()

    /** Queued or in-flight work exists on this queue. */
    val busy: Boolean
        get() = inFlight.get() > 0 || !executor.queue.isEmpty()

    /**
     * Queue [body]. Returns false when the queue is already
     * destroyed (or shut down in the race window), so the
     * caller can log the refusal. The body re-checks
     * liveness when it reaches the head of the queue: after
     * [destroy], a queued body is dropped, never run.
     */
    fun execute(body: () -> Unit): Boolean {
        if (destroyed.get()) return false
        return try {
            executor.execute {
                // Build 2169 (adversarial F-8): the count is
                // taken BEFORE the liveness check, so a body
                // that has been dequeued (queue empty) never
                // reads as idle to busy in the gap between
                // dequeue and the check.
                inFlight.incrementAndGet()
                try {
                    if (destroyed.get()) return@execute
                    body()
                } finally {
                    inFlight.decrementAndGet()
                }
            }
            true
        } catch (e: RejectedExecutionException) {
            false
        }
    }

    /**
     * Terminal teardown: liveness flips FIRST — a body
     * dequeued in the race window still refuses — then the
     * queue is dropped. shutdownNow() discards queued
     * bodies instead of running them to completion (the
     * pre-2169 shutdown() semantics this class replaces).
     */
    fun destroy() {
        destroyed.set(true)
        executor.shutdownNow()
    }
}
