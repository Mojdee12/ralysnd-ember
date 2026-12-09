package com.ralysnd.ember.arena

import android.content.Context
import com.ralysnd.ember.arena.VpnConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.InetSocketAddress
import java.net.Socket
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager
import java.security.cert.X509Certificate

/**
 * B2180 extraction from donor quick/QuickScanner.kt (B-4): ONLY tcpOpen +
 * tlsAnswers (+ private TrustEverything), verbatim. measure / measureRaw /
 * measureAll NOT copied (need FreeConfigEngine + MlmPoolClient + XrayJsonGenerator).
 */
object QuickScanner {

    private const val TLS_TIMEOUT_MS = 3_000

    internal suspend fun tcpOpen(host: String, port: Int, timeoutMs: Int): Int = withContext(Dispatchers.IO) {
        val started = System.currentTimeMillis()
        try {
            Socket().use { s ->
                s.connect(InetSocketAddress(host, port), timeoutMs)
                (System.currentTimeMillis() - started).toInt()
            }
        } catch (e: Exception) {
            -1
        }
    }

/**
     * Does anything actually answer TLS for this config's server name?
     *
     * Measured against a 300-server sample of the live catalogue: 36% of the list opens a TCP
     * port, but a sixth of those never complete a handshake for the name the config asks for.
     * Almost all of that class is Cloudflare-fronted: the address is a shared Cloudflare IP, so
     * the TCP probe always succeeds no matter what, and the config only turns out to be dead when
     * the edge refuses the SNI because that domain is no longer served. Catching it here costs
     * one round trip; catching it in the real test costs a whole Xray instance and up to ten
     * seconds, and those seconds are the scan's entire budget.
     *
     * Deliberately does NOT verify the certificate. The question is "is there a live endpoint for
     * this name", not "is it trusted" -- a self-signed or mismatched certificate is completely
     * normal for these servers and says nothing about whether the proxy works.
     *
     * Returns true when TLS is not expected at all, so plain configs pass straight through.
     */
    internal fun tlsAnswers(config: VpnConfig): Boolean {
        val security = config.tls.lowercase()
        // REALITY does not present an ordinary certificate to an ordinary client, so a plain
        // handshake proves nothing either way; let those through untouched.
        if (security != "tls") return true
        val serverName = config.sni.ifEmpty { config.wsHost }.ifEmpty { config.address }
        if (serverName.isEmpty()) return true

        return try {
            java.net.Socket().use { raw ->
                raw.connect(java.net.InetSocketAddress(config.address, config.port), TLS_TIMEOUT_MS)
                raw.soTimeout = TLS_TIMEOUT_MS
                val ctx = javax.net.ssl.SSLContext.getInstance("TLS")
                ctx.init(null, arrayOf<javax.net.ssl.TrustManager>(TrustEverything), java.security.SecureRandom())
                val ssl = ctx.socketFactory.createSocket(raw, serverName, config.port, false)
                        as javax.net.ssl.SSLSocket
                // The name has to travel as SNI, which is the whole point of this check.
                runCatching {
                    val params = ssl.sslParameters
                    params.serverNames = listOf(javax.net.ssl.SNIHostName(serverName))
                    ssl.sslParameters = params
                }
                ssl.use { it.startHandshake() }
            }
            true
        } catch (e: Exception) {
            false
        }
    }

/** Certificates are irrelevant here -- see [tlsAnswers]. */
    private object TrustEverything : javax.net.ssl.X509TrustManager {
        override fun checkClientTrusted(chain: Array<out java.security.cert.X509Certificate>?, authType: String?) {}
        override fun checkServerTrusted(chain: Array<out java.security.cert.X509Certificate>?, authType: String?) {}
        override fun getAcceptedIssuers(): Array<java.security.cert.X509Certificate> = emptyArray()
    }
}
