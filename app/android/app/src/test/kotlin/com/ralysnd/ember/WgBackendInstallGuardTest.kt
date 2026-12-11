package com.ralysnd.ember

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2183 (item 4) — regression lock for the guarded
 * WG-backend install at process birth.
 *
 * WgTunnelEngine.install builds TunnelBackend
 * (BackendRuntime.install, file I/O, provider, network
 * monitor, always-on callback, plus a coroutine restoring
 * tunnels with a 15 s timeout) and any of those steps can
 * throw. Up to 2182 the call ran UNGUARDED in
 * Application.onCreate, so a throw killed the process
 * before the first frame — the 2181 crash class. The fix
 * wraps it in installWgBackendGuarded: the failure is
 * reported, the app keeps starting.
 *
 * The seam takes the install as a lambda (the IsRunningProbeTest
 * discipline), so the test drives the REAL guard without an
 * Application or a backend — a throwing install must return
 * false, report the error, and let the code after the call run
 * (the first-frame proxy: execution continues past the guard).
 * On the unguarded shape the throwing case kills the test.
 */
class WgBackendInstallGuardTest {

    @Test
    fun `throwing backend install returns false and reports instead of throwing`() {
        var reported: Throwable? = null
        var continued = false
        val installed = EmberApplication.installWgBackendGuarded(
            install = { throw IllegalStateException("BackendRuntime.install failed") },
            onFailure = { reported = it },
        )
        continued = true
        assertFalse(installed)
        assertTrue(reported is IllegalStateException)
        assertEquals("BackendRuntime.install failed", reported?.message)
        assertTrue(continued)
    }

    @Test
    fun `throwing backend install reports linkage failures too - the 2181 shape`() {
        var reported: Throwable? = null
        val installed = EmberApplication.installWgBackendGuarded(
            install = { throw UnsatisfiedLinkError("dlopen failed: libwg.so not found") },
            onFailure = { reported = it },
        )
        assertFalse(installed)
        assertTrue(reported is UnsatisfiedLinkError)
    }

    @Test
    fun `successful backend install returns true and reports nothing`() {
        var reported: Throwable? = null
        var ran = false
        val installed = EmberApplication.installWgBackendGuarded(
            install = { ran = true },
            onFailure = { reported = it },
        )
        assertTrue(installed)
        assertTrue(ran)
        assertEquals(null, reported)
    }
}
