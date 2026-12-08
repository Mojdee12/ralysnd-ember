package com.ralysnd.ember

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2175 (components 2/6): JVM tests for the pure parts of the
 * Kotlin Cloudflare front legs — the bogon gate, the Cloudflare-name
 * gate, the IPv6 edge sampler and the request bytes. Everything that
 * touches the network (CfEdge.find, WorkerRoute.ordered/request,
 * WarpApiFront.exchange) is a device/CI proof, not a unit test.
 */
class CfFrontRouteTest {

    // ── CfBogon ─────────────────────────────────────────────────────

    @Test
    fun `bogon gate drops private, loopback and reserved ranges`() {
        assertTrue(CfBogon.isBogon("10.0.0.5"))
        assertTrue(CfBogon.isBogon("192.168.1.1"))
        assertTrue(CfBogon.isBogon("172.16.0.1"))
        assertTrue(CfBogon.isBogon("127.0.0.1"))
        assertTrue(CfBogon.isBogon("169.254.1.1"))
        assertTrue(CfBogon.isBogon("100.64.0.1"))
        assertTrue(CfBogon.isBogon("0.0.0.0"))
        assertTrue(CfBogon.isBogon("224.0.0.1"))
        assertTrue(CfBogon.isBogon("not-an-ip"))
        assertTrue(CfBogon.isBogon("::1"))
        assertTrue(CfBogon.isBogon("fe80::1"))
    }

    @Test
    fun `bogon gate passes public and Cloudflare edge addresses`() {
        assertFalse(CfBogon.isBogon("8.8.8.8"))
        assertFalse(CfBogon.isBogon("104.16.0.1"))
        assertFalse(CfBogon.isBogon("172.67.109.119"))
        assertFalse(CfBogon.isBogon("2606:4700:4700::1111"))
    }

    @Test
    fun `isCloudflare matches the edge ranges and the v6 prefix`() {
        assertTrue(CfBogon.isCloudflare("104.16.0.5"))
        assertTrue(CfBogon.isCloudflare("104.23.255.255"))
        assertTrue(CfBogon.isCloudflare("172.67.109.119"))
        assertTrue(CfBogon.isCloudflare("188.114.97.101"))
        assertTrue(CfBogon.isCloudflare("2606:4700:4700::1111"))
        assertFalse(CfBogon.isCloudflare("8.8.8.8"))
        assertFalse(CfBogon.isCloudflare("1.1.1.1"))
        assertFalse(CfBogon.isCloudflare("2001:db8::1"))
        assertFalse(CfBogon.isCloudflare("192.168.1.1"))
    }

    // ── CfFamily ────────────────────────────────────────────────────

    @Test
    fun `sampleV6 draws from the known prefixes`() {
        val addrs = CfFamily.sampleV6(4)
        assertEquals(4, addrs.size)
        for (a in addrs) {
            assertTrue(a, CfFamily.V6_PREFIXES.any { a.startsWith("$it:") })
            assertTrue(a, a.count { it == ':' } >= 5)
        }
    }

    // ── WorkerRoute ─────────────────────────────────────────────────

    @Test
    fun `isCloudflareName covers workers, pages and the account API`() {
        assertTrue(WorkerRoute.isCloudflareName("x.workers.dev"))
        assertTrue(WorkerRoute.isCloudflareName("x.pages.dev"))
        assertTrue(WorkerRoute.isCloudflareName("api.cloudflare.com"))
        assertTrue(WorkerRoute.isCloudflareName("dash.cloudflare.com"))
        assertTrue(WorkerRoute.isCloudflareName("X.WORKERS.DEV"))
        assertFalse(WorkerRoute.isCloudflareName("api.cloudflareclient.com"))
        assertFalse(WorkerRoute.isCloudflareName("example.com"))
        assertFalse(WorkerRoute.isCloudflareName("workers.dev.evil.com"))
        assertFalse(WorkerRoute.isCloudflareName("workers.dev"))
    }

    @Test
    fun `buildRequestBytes writes a well-formed HTTP 1-1 request`() {
        val bytes = WorkerRoute.buildRequestBytes(
            "POST",
            "/v0a4471/reg",
            "api.cloudflareclient.com",
            mapOf("User-Agent" to "WARP for Android", "Accept" to "application/json"),
            "{\"key\":\"x\"}".toByteArray(Charsets.UTF_8),
        )
        val text = String(bytes, Charsets.ISO_8859_1)
        assertTrue(text.startsWith("POST /v0a4471/reg HTTP/1.1\r\n"))
        assertTrue(text.contains("Host: api.cloudflareclient.com\r\n"))
        assertTrue(text.contains("User-Agent: WARP for Android\r\n"))
        assertTrue(text.contains("Content-Length: 11\r\n"))
        assertTrue(text.contains("Connection: close\r\n\r\n"))
        assertTrue(text.endsWith("{\"key\":\"x\"}"))
    }

    @Test
    fun `buildRequestBytes with no body sends Content-Length 0`() {
        val bytes = WorkerRoute.buildRequestBytes(
            "GET",
            "/client/v4/user",
            "api.cloudflare.com",
            emptyMap(),
            null,
        )
        val text = String(bytes, Charsets.ISO_8859_1)
        assertEquals(
            "GET /client/v4/user HTTP/1.1\r\n" +
                "Host: api.cloudflare.com\r\n" +
                "Content-Length: 0\r\n" +
                "Connection: close\r\n\r\n",
            text,
        )
    }
}
