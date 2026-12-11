package com.ralysnd.ember.arena

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * B-2183 port of the standalone Arena app's `ArenaUpdateCheck`
 * (arena-kotlin-app `data/ArenaUpdateCheck.kt`): the cure for the
 * 2180 stub lie — `ArenaStoreManager` rows were always empty, so
 * `ArenaEngine.plan()` could never plan UPDATE and `prepare()` stamped
 * "Updated" after a no-op install.
 *
 * Fresh minimal Store replacement (donor INV-SA B-6): a "behind" check
 * plus a redeploy — NOT the donor Store subsystem (survey, downloads,
 * push-to-all-accounts, backups) and NOT `UPDATE → NONE` (stubbing
 * UPDATE to NONE would silently race stale panel code — the donor's
 * own 2178 verdicts, Nahan "stale script", are exactly this failure
 * mode).
 *
 * Shape: like the donor, the check is a survey snapshot. [refresh]
 * runs the survey for one account (live script per panel, compared
 * against the bundled/GitHub target using the donor's own rule from
 * StoreManager.pushWorker, StoreManager.kt:812-816: version-compare
 * when both versions are known, else hash-compare via `hashOf`);
 * [rows] reads the last snapshot synchronously, so
 * `ArenaEngine.plan()` stays synchronous exactly as it was against
 * `StoreManager.rows.value`. Call [refresh] before planning a race
 * (ArenaRacePlugin does so, bounded, at `arenaStart`).
 * [install] performs the UPDATE by re-running that panel's own
 * deployer (not StoreWorkers.putContent): a redeploy re-uploads the
 * current bundled asset with bindings intact — the same end state
 * the Store's putContent reaches.
 *
 * Deviation from the inventory text: `install` takes the account
 * explicitly (`install(ctx, storeId, account)`). The donor Store knew
 * its account from its own rows; the arena has no Store, so the
 * caller (ArenaEngine.prepare, which holds the account) passes it.
 * Behaviour is identical.
 *
 * Main-app adaptations (donor → Ember): `ArenaAccount` →
 * `CloudAccount`; `ArenaCloud` → `CloudManager` (same
 * `deployWorker`/`deployEdgWorker` `(account, onProgress)` shape);
 * panel deployers are the main app's own (`SpiderPanel.deploy` etc.
 * return `Result<Install>` and take an `onStep` callback).
 */
object ArenaUpdateCheck {

    data class Row(val storeId: String, val behind: Boolean)

    private val cache = ConcurrentHashMap<String, List<Row>>()

    /** Last survey snapshot for this account, or empty when no survey has run yet. */
    fun rows(accountId: String): List<Row> = cache[accountId].orEmpty()

    /** Test seam: seed the snapshot [rows] reads, without a network survey. */
    fun seedRowsForTest(accountId: String, rows: List<Row>) {
        cache[accountId] = rows
    }

    /** Test seam: drop the snapshot for one account. */
    fun clearRowsForTest(accountId: String) {
        cache.remove(accountId)
    }

    /**
     * The donor's behind rule, pure and unit-testable: version-compare
     * when both sides carry a version, else hash-compare of the
     * (normalised) code.
     */
    fun isBehind(entry: ArenaStoreCatalog.Entry, liveBody: String, targetBody: String): Boolean {
        val liveVersion = runCatching { entry.versionOf(liveBody) }.getOrNull()
        val targetVersion = runCatching { entry.versionOf(targetBody) }.getOrNull()
        return when {
            liveVersion != null && targetVersion != null ->
                StoreVersions.compare(liveVersion, targetVersion) == -1
            else -> ArenaStoreCatalog.hashOf(entry, liveBody) !=
                ArenaStoreCatalog.hashOf(entry, targetBody)
        }
    }

    /**
     * Survey one account: for each of the 8 arena panels, read the live script (via the
     * PanelRegistry record) and compare it with the target code. A panel with no registry
     * record (gateway-only install) or an unrecognised live script is left alone
     * (behind = false) — what is not positively recognised is never touched (donor
     * StoreWorkers.kt rule). Network failures leave the previous snapshot in place.
     *
     * Build 2183 (W-REVIEWFIX L-5): the survey is CANCELLABLE — [isCancelled] is
     * checked before every panel, so a user Stop during the up-to-60 s survey
     * window ends it at the next panel boundary instead of running it out
     * (the window runs on an executor thread, so there was never an ANR —
     * but the user's cancel was ignored until the survey finished). A
     * cancelled survey leaves the previous snapshot in place, exactly
     * like a network failure: no partial snapshot is ever published.
     */
    suspend fun refresh(
        context: Context,
        account: CloudAccount,
        isCancelled: () -> Boolean = { false },
    ) {
        val surveyed = withContext(Dispatchers.IO) {
            val rows = mutableListOf<Row>()
            for (entry in ArenaStoreCatalog.ENTRIES) {
                if (isCancelled()) return@withContext null
                val row = runCatching {
                    val live = PanelRegistry.live(account, entry.registryCode)
                        ?: return@runCatching null
                    val script = fetchScript(account, live.script) ?: return@runCatching null
                    if (ArenaStoreCatalog.classify(script.body)?.id != entry.id) return@runCatching null
                    val target = targetCode(context, entry) ?: return@runCatching null
                    Row(entry.id, isBehind(entry, script.body, target))
                }.getOrNull()
                if (row != null) rows.add(row)
            }
            rows
        } ?: return
        cache[account.accountId] = surveyed
    }

    /**
     * Perform the UPDATE for one panel by re-running its own deployer. Returns an error
     * message, or null when the redeploy succeeded. A studio deploy that would downgrade
     * surfaces WouldDowngrade as the error string. An unknown panel id is an error, never
     * a silent success — the "Updated" stamp in ArenaEngine.prepare is only reached on
     * a null return, so a no-op can never be stamped as an update.
     */
    suspend fun install(context: Context, storeId: String, account: CloudAccount): String? {
        val r = runCatching {
            when (storeId) {
                "studio" -> when (val r = StudioDeployer(context).install(account)) {
                    is StudioDeployer.Result.Ready -> null
                    is StudioDeployer.Result.WouldDowngrade ->
                        tr("نسخهٔ روی حساب جدیدتر است", "The account runs a newer build")
                    is StudioDeployer.Result.Failed -> r.message
                }
                "bpb" -> CloudManager(context).deployWorker(account) { _, _ -> }.let { (ok, msg) ->
                    if (ok) null else msg
                }
                "edg" -> CloudManager(context).deployEdgWorker(account) { _, _ -> }.let { (ok, msg) ->
                    if (ok) null else msg
                }
                "nahan" -> NahanDeployer(context).deployNahan(account) { _, _ -> }.let { (ok, msg) ->
                    if (ok) null else msg
                }
                "mlm" -> MlmDeployer(context).deployMlm(account) { _, _ -> }.let { (ok, msg) ->
                    if (ok) null else msg
                }
                "spider" -> SpiderPanel.deploy(context, account) {}.fold(
                    onSuccess = { null },
                    onFailure = { it.message ?: it.javaClass.simpleName },
                )
                "netra" -> NetraPanel.deploy(context, account) {}.fold(
                    onSuccess = { null },
                    onFailure = { it.message ?: it.javaClass.simpleName },
                )
                "gozargah" -> GozargahPanel.deploy(context, account) {}.fold(
                    onSuccess = { null },
                    onFailure = { it.message ?: it.javaClass.simpleName },
                )
                "nova" -> NovaPanel.deploy(context, account) {}.fold(
                    onSuccess = { null },
                    onFailure = { it.message ?: it.javaClass.simpleName },
                )
                else -> "Unknown panel: $storeId"
            }
        }.getOrElse { it.message ?: it.javaClass.simpleName }
        cache.remove(account.accountId)
        return r
    }

    // ── live-script fetch (donor store/StoreWorkers.fetchScript, verbatim) ──────────────

    private val fetchClient = OkHttpClient.Builder()
        .dns(WorkerRoute.dns())
        .socketFactory(WorkerRoute.cfSocketFactory())
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build()

    private const val API = "https://api.cloudflare.com/client/v4"

    data class Script(val mainModule: String, val body: String, val isModule: Boolean)

    /**
     * The main module of a deployed script. `/content/v2` answers multipart; the module is the
     * part whose name ends in .js/.mjs. Bytes are split as Latin-1 so no UTF-8 sequence is cut.
     */
    private fun fetchScript(account: CloudAccount, name: String): Script? {
        val req = Request.Builder().url("$API/accounts/${account.accountId}/workers/scripts/$name/content/v2")
            .headers(CloudAuth.headers(account)).get().build()
        fetchClient.newCall(req).execute().use { r ->
            if (!r.isSuccessful) return null
            val bytes = r.body?.bytes() ?: return null
            val ct = r.header("Content-Type").orEmpty()
            val boundary = Regex("""boundary=(\"?)([^\";]+)\1""").find(ct)?.groupValues?.get(2)
                ?: return Script("worker.js", String(bytes, Charsets.UTF_8), true)
            val raw = String(bytes, Charsets.ISO_8859_1)
            var first: Script? = null
            for (seg in raw.split("--$boundary")) {
                val i = seg.indexOf("\r\n\r\n")
                if (i < 0) continue
                val head = seg.substring(0, i)
                val nm = Regex("""name="([^"]+)"""").find(head)?.groupValues?.get(1) ?: continue
                var body = seg.substring(i + 4)
                if (body.endsWith("\r\n")) body = body.dropLast(2)
                val text = String(body.toByteArray(Charsets.ISO_8859_1), Charsets.UTF_8)
                val partType = Regex("""Content-Type:\s*([^\r\n]+)""", RegexOption.IGNORE_CASE)
                    .find(head)?.groupValues?.get(1)?.trim().orEmpty()
                val isModule = when {
                    partType.contains("module") -> true
                    partType.startsWith("application/javascript") -> false
                    else -> text.contains("export default")
                }
                val part = Script(nm, text, isModule)
                if (first == null) first = part
                if (nm.endsWith(".js") || nm.endsWith(".mjs")) return part
            }
            return first
        }
    }

    // ── target code: bundled asset first, else the panel's own GitHub fetch ─────────────

    private fun targetCode(context: Context, entry: ArenaStoreCatalog.Entry): String? {
        runCatching { StoreFiles.readText(context, entry.asset!!) }.getOrNull()?.let { return it }
        return when (entry.id) {
            "spider" -> runCatching {
                val commit = StoreNet.latestCommit(context, SpiderPanel.REPO, SpiderPanel.BRANCH, SpiderPanel.PATH)
                StoreNet.getText(context, "https://raw.githubusercontent.com/${SpiderPanel.REPO}/${commit.sha}/${SpiderPanel.PATH}", 4 * 1024 * 1024)
            }.getOrNull()
            "netra" -> runCatching {
                val rel = StoreNet.latestRelease(context, NetraPanel.REPO)
                val asset = rel.assets.firstOrNull { it.name == NetraPanel.RELEASE_ASSET } ?: return@runCatching null
                StoreNet.getText(context, asset.url, 8 * 1024 * 1024)
            }.getOrNull()
            "gozargah" -> runCatching {
                val rel = StoreNet.latestRelease(context, GozargahPanel.REPO)
                val asset = rel.assets.firstOrNull { it.name == GozargahPanel.RELEASE_ASSET } ?: return@runCatching null
                StoreNet.getText(context, asset.url, 8 * 1024 * 1024)
            }.getOrNull()
            // Nova's deploy also verifies the SHA-256 in version.json; the behind-check only
            // compares code, so the hash check is skipped here (a stale live script still
            // compares behind, and install re-runs the deployer with its own check).
            "nova" -> runCatching {
                val commit = StoreNet.latestCommit(context, NovaPanel.REPO, NovaPanel.BRANCH, NovaPanel.PATH)
                StoreNet.getText(context, "https://raw.githubusercontent.com/${NovaPanel.REPO}/${commit.sha}/${NovaPanel.PATH}", 8 * 1024 * 1024)
            }.getOrNull()
            else -> null
        }
    }
}
