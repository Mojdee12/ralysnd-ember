package com.ralysnd.ember.arena

import android.content.Context
import java.io.InputStream
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

/**
 * B2180 extraction from donor store/StoreFiles.kt + store/StoreNet.kt (B-6):
 * ONLY the asset + GitHub reads the copied deployers use. Store-copy lookup
 * (StoreCatalog) dropped — assets come straight from context.assets.
 * StoreNet uses UpdateNet.client(..., directFirst = true): the donor default is
 * tunnel-first when a tunnel is on; direct-first-with-tunnel-fallback is the
 * donor's own shape for Cloudflare calls (tunnelProxy is stubbed anyway).
 */
object StoreFiles {

/**
     * Open an asset, preferring the store's newer copy.
     *
     * Every place that reads a worker's code or a data file the store can update goes through
     * this instead of `context.assets.open`, so an update reaches the next deploy and the next
     * connection without either of them knowing the store exists.
     */
    // B2180: store-copy lookup dropped (no store catalogue in Ember) —
    // straight context.assets.open, donor fallback behaviour.
    fun open(context: Context, asset: String): InputStream =
        context.assets.open(asset)

    fun readText(context: Context, asset: String): String =
        open(context, asset).bufferedReader().use { it.readText() }
}

object StoreNet {

    private const val API = "https://api.github.com"

    fun getText(context: Context, url: String, maxBytes: Int = 4 * 1024 * 1024): String {
        val req = Request.Builder().url(url)
            .header("User-Agent", "mlmvpn-android-store")
            .header("Accept", "application/vnd.github+json, */*")
            .build()
        UpdateNet.client(context, 10, 25, directFirst = true).newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw StoreError(
                    if (resp.code == 403 || resp.code == 429) {
                        tr("گیت‌هاب فعلاً درخواست بیشتری نمی‌پذیرد (محدودیت ساعتی). کمی بعد دوباره بزنید.",
                            "GitHub is rate-limiting requests right now. Try again a little later.")
                    } else "HTTP ${resp.code}"
                )
            }
            val body = resp.body ?: throw StoreError("empty response")
            val bytes = body.byteStream().use { it.readNBytesCompat(maxBytes + 1) }
            if (bytes.size > maxBytes) throw StoreError("response too large")
            return String(bytes, Charsets.UTF_8)
        }
    }

    fun latestRelease(context: Context, repo: String): Release {
        val j = JSONObject(getText(context, "$API/repos/$repo/releases/latest"))
        val assets = j.optJSONArray("assets") ?: JSONArray()
        return Release(
            tag = j.optString("tag_name"),
            name = j.optString("name"),
            body = j.optString("body"),
            publishedAt = j.optString("published_at").take(10),
            url = j.optString("html_url"),
            assets = (0 until assets.length()).map { i ->
                val a = assets.getJSONObject(i)
                Asset(
                    name = a.optString("name"),
                    url = a.optString("browser_download_url"),
                    size = a.optLong("size"),
                    // GitHub computes this at upload for every asset published since mid-2025.
                    sha256 = a.optString("digest").takeIf { it.startsWith("sha256:") }
                        ?.removePrefix("sha256:")?.lowercase(),
                )
            },
        )
    }

    fun latestCommit(context: Context, repo: String, branch: String, path: String): Commit {
        val arr = JSONArray(getText(context, "$API/repos/$repo/commits?sha=$branch&path=$path&per_page=1"))
        if (arr.length() == 0) throw StoreError("no commits for $path")
        val c = arr.getJSONObject(0)
        val commit = c.optJSONObject("commit")
        return Commit(
            sha = c.optString("sha"),
            date = commit?.optJSONObject("committer")?.optString("date").orEmpty().take(10),
            message = commit?.optString("message").orEmpty().lineSequence().firstOrNull().orEmpty(),
            url = c.optString("html_url"),
        )
    }

    private fun InputStream.readNBytesCompat(limit: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (out.size() < limit) {
            val n = read(buf, 0, minOf(buf.size, limit - out.size()))
            if (n < 0) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    data class Release(
        val tag: String,
        val name: String,
        val body: String,
        val publishedAt: String,
        val url: String,
        val assets: List<Asset>,
    )

    data class Commit(val sha: String, val date: String, val message: String, val url: String)

    data class Asset(val name: String, val url: String, val size: Long, val sha256: String?)

/** An error whose message is already a sentence for the user. */
class StoreError(message: String) : Exception(message)

/** Persian or English, following the language the user picked. */
fun tr(fa: String, en: String): String =
    if (AppLocaleManager.isFarsi()) fa else en
}
