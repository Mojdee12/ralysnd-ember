package com.ralysnd.ember

import java.lang.reflect.InvocationTargetException
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2183 (L1) — the sticky bridge-init classifier.
 *
 * A go/Seq static-init failure in the :bridge process is
 * sticky: the plugin loader is process-wide
 * (BridgeHandle.sharedLoader), so the JVM caches the failed
 * init and a retry in the same process fails identically.
 * Only the poisoned-process exit in BridgeVpnService's start
 * catch recovers it, and only for failures this classifier
 * names — a non-linkage failure must keep the process (the
 * engine may still be startable, and a restart loop on a
 * deterministic config failure helps nobody).
 */
class BridgeStickyInitFailureTest {

    @Test
    fun `direct UnsatisfiedLinkError is sticky`() {
        assertTrue(
            BridgeVpnService.isStickyBridgeInitFailure(
                UnsatisfiedLinkError("dlopen failed: libgojni.so not found"),
            ),
        )
    }

    @Test
    fun `static-init failure wrapped as ExceptionInInitializerError is sticky`() {
        // The real 2181 shape at the call site: the JVM wraps
        // the UnsatisfiedLinkError before it reaches the caller.
        assertTrue(
            BridgeVpnService.isStickyBridgeInitFailure(
                ExceptionInInitializerError(
                    UnsatisfiedLinkError("Native method not found: go.Seq._init"),
                ),
            ),
        )
    }

    @Test
    fun `reflective wrap still classifies - InvocationTargetException over the init error`() {
        assertTrue(
            BridgeVpnService.isStickyBridgeInitFailure(
                InvocationTargetException(
                    ExceptionInInitializerError(
                        NoClassDefFoundError("go/Seq"),
                    ),
                ),
            ),
        )
    }

    @Test
    fun `NoClassDefFoundError on a later touch is sticky`() {
        assertTrue(
            BridgeVpnService.isStickyBridgeInitFailure(
                NoClassDefFoundError("go/Seq"),
            ),
        )
    }

    @Test
    fun `a plain config or state failure is not sticky`() {
        assertFalse(
            BridgeVpnService.isStickyBridgeInitFailure(
                IllegalStateException("Bridge is not initialized"),
            ),
        )
        assertFalse(
            BridgeVpnService.isStickyBridgeInitFailure(
                IllegalArgumentException("config is blank"),
            ),
        )
    }
}
