package com.ralysnd.ember

/**
 * Build 2164 (diagnosis-round2-2163 §A.4): the start paths'
 * failure vocabulary — a pure seam mapping every start step
 * that can end a session to the (reason, breadcrumb tag) pair
 * its fail() site publishes.
 *
 * The defect this closes is the SILENCE, not any one step:
 * through build 2163 the establish / bridge / readiness /
 * handoff sites called fail() with no reason, so coreProblem
 * stayed empty, Dart's poll-end threw the bare 'start-failed',
 * and the problem report recorded the factually-wrong
 * constant "the core did not start" for sessions whose core
 * demonstrably HAD started (six chained attempts across
 * builds 2161–2163 died this way with no exported trace).
 * Every site now fails with one of these first-party,
 * user-safe sentences and writes the matching
 * "xray:start-failed:<tag>" breadcrumb BEFORE the fail, so
 * the next failure of this class names its own step in
 * crash.log.
 *
 * Pure and total: no Android types, so the JVM lock
 * (StartPathReplayTest) drives this exact object.
 */
object StartFailureReason {

    /** One step's published failure: the coreProblem sentence
     *  and the breadcrumb tag (the full breadcrumb is
     *  "xray:start-failed:<tag>", see [breadcrumb]). */
    data class Failure(val reason: String, val breadcrumbTag: String)

    // The single construction point for every step below.
    // (Lock demonstration: replacing this line's `reason`
    // argument with "" restores the 2163 silent semantics and
    // StartPathReplayTest goes RED — see that test's header.)
    private fun failure(reason: String, breadcrumbTag: String): Failure =
        Failure(reason, breadcrumbTag)

    /** VpnService.prepare() refused: no VPN permission. */
    val ESTABLISH_PERMISSION = failure(
        "the VPN permission was not granted, so the tunnel " +
            "could not be created",
        "establish-permission",
    )

    /** Builder.establish() returned null: no interface. */
    val ESTABLISH_NULL = failure(
        "the system did not provide a tunnel interface for " +
            "this session",
        "establish-null",
    )

    /** HevTunManager.start returned false (build 2164: the
     *  step the owner's 2026-12-02 A/B convicted in the
     *  chained path — see the hunt note at the call site). */
    val HEV_BRIDGE = failure(
        "the hev tunnel bridge did not start",
        "hev-bridge",
    )

    /** The tunlink helper never connected to accept the TUN
     *  fd handoff (startTunnel's legacy branch and the
     *  WARP / SOCKS starts' only bridge). */
    val TUNLINK_HANDOFF = failure(
        "the tunnel helper did not connect to hand over " +
            "the tunnel interface",
        "tunlink-handoff",
    )

    /** Listed for completeness of the lock's table:
     *  spawnCoreLocked's sites already carry their own
     *  reasons and do NOT route through this seam. */
    val SPAWN = failure(
        "the V2Ray core did not start",
        "spawn",
    )

    /** startWarpTunnel: the EmberWarp core was not running
     *  and ready when the TUN start arrived. */
    val WARP_CORE_NOT_READY = failure(
        "the EmberWarp core was not ready when the tunnel " +
            "started",
        "warp-core-not-ready",
    )

    /** startSocksTunnel: the Aether slot was not connected /
     *  did not answer its greeting when the TUN start
     *  arrived. */
    val SOCKS_ENGINE_NOT_READY = failure(
        "the engine was not ready when the tunnel started",
        "socks-engine-not-ready",
    )

    /** A start body (or the async start net, startFailed)
     *  escaped through its catch: the throwable itself is in
     *  crash.log; this is the user-safe sentence for it. */
    val START_EXCEPTION = failure(
        "the tunnel start failed unexpectedly",
        "start-exception",
    )

    /** Every step, for the lock's table test. */
    fun all(): List<Failure> = listOf(
        ESTABLISH_PERMISSION,
        ESTABLISH_NULL,
        HEV_BRIDGE,
        TUNLINK_HANDOFF,
        SPAWN,
        WARP_CORE_NOT_READY,
        SOCKS_ENGINE_NOT_READY,
        START_EXCEPTION,
    )

    /** The full crash.log breadcrumb for a step's failure. */
    fun breadcrumb(step: Failure): String =
        "xray:start-failed:${step.breadcrumbTag}"
}
