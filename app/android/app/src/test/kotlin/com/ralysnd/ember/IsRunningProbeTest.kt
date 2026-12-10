package com.ralysnd.ember

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2182 — regression lock for the launch crash.
 *
 * The 2181 app died at startup because the FIRST touch of
 * mobile.Mobile threw an UnsatisfiedLinkError (via
 * ExceptionInInitializerError) out of the `isRunning`
 * channel handler, with no try/catch. The real fix is the
 * libbox plugin-dex move; this test locks the
 * defense-in-depth half: the probe the handler uses must
 * return a failure Result — never throw — for every
 * flavour of core-init failure, so the Dart side gets a
 * channel error instead of a silent death.
 *
 * The probe takes the core call as a lambda, so the test
 * drives the REAL seam (MobileRunning.probe, the exact
 * function MainActivity's handler calls) without an
 * Activity or the native library — the same seam
 * discipline as the ChainClaimReplayTest.
 *
 * On the 2181 shape (a bare mobile.Mobile.running() call
 * in the handler) every "failure" case below throws out
 * of the handler; on the fixed shape all three pass.
 */
class IsRunningProbeTest {

    @Test
    fun `probe returns failure instead of throwing on UnsatisfiedLinkError`() {
        val result = MobileRunning.probe {
            throw UnsatisfiedLinkError("dlopen failed: libgojni.so not found")
        }
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull() is UnsatisfiedLinkError)
    }

    @Test
    fun `probe returns failure on ExceptionInInitializerError - the real 2181 shape`() {
        // This is what a static-initializer failure actually
        // looks like at the call site: the UnsatisfiedLinkError
        // is wrapped by the JVM before it reaches the caller.
        val result = MobileRunning.probe {
            throw ExceptionInInitializerError(
                UnsatisfiedLinkError("Native method not found: mobile.Mobile._init"),
            )
        }
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull() is ExceptionInInitializerError)
    }

    @Test
    fun `probe returns failure on a plain Exception too`() {
        val result = MobileRunning.probe {
            throw IllegalStateException("core not started")
        }
        assertTrue(result.isFailure)
    }

    @Test
    fun `probe passes a healthy core value through`() {
        assertEquals(true, MobileRunning.probe { true }.getOrNull())
        assertEquals(false, MobileRunning.probe { false }.getOrNull())
    }

    @Test
    fun `probe failure still carries the message the channel error reports`() {
        val result = MobileRunning.probe {
            throw UnsatisfiedLinkError("already opened by another classloader")
        }
        assertFalse(result.exceptionOrNull()?.message.isNullOrBlank())
    }
}
