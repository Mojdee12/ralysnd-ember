package com.ralysnd.ember.arena

/**
 * B-2183 port of the standalone Arena app's `ArenaStoreCatalog`
 * (arena-kotlin-app `data/ArenaStoreCatalog.kt`): the 8 arena entries
 * of the donor store's WORKERS list, with only what the behind-check
 * needs — `detect`, `versionOf`, bundled asset name, `normalize`,
 * `bpbPrefix` flag. The donor catalog also carries APP/ENGINE items
 * and store UI metadata — none of it is carried.
 *
 * Order matters: classify() takes the first match, and Netra's code
 * also carries BPB's markers, so Netra is listed before BPB (donor
 * comment, StoreCatalog.kt WORKERS). Regexes are the donor's,
 * verbatim: BPB_VERSION (panelVersion:"…"), EDG_VERSION,
 * GOZARGAH_VERSION, nahan CURRENT_VERSION, studio STUDIO_API_VERSION.
 */
object ArenaStoreCatalog {

    data class Entry(
        /** ArenaPanels storeId (bpb/edg/nahan/studio/spider/netra/gozargah/nova). */
        val id: String,
        /** PanelRegistry code for the deployed record (BPB/EDG/NHN/MLM/SPD/NTR/GZG/NVA). */
        val registryCode: String,
        /** Bundled asset name, or null when the script is fetched from GitHub at deploy time. */
        val asset: String?,
        val detect: (String) -> Boolean,
        /** Version string when both sides carry one, else null (→ hash-compare). */
        val versionOf: (String) -> String?,
        /** Normalisation applied before hashing (spider: injected values back to placeholders). */
        val normalize: ((String) -> String)? = null,
        /** BPB: the live code carries an EMBEDED_SETTINGS prefix the target does not. */
        val bpbPrefix: Boolean = false,
    )

    private val BPB_VERSION = Regex("""panelVersion:"([0-9][^"]*)"""")
    private val GOZARGAH_VERSION = Regex("""VERSION\s*=\s*["']([0-9]+\.[0-9]+\.[0-9]+)["']""")
    private val EDG_VERSION = Regex("""const Version = '(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})'""")
    private val NAHAN_VERSION = Regex("""CURRENT_VERSION = "([0-9][0-9.]*)"""")
    private val STUDIO_VERSION = Regex("""STUDIO_API_VERSION\s*=\s*(\d+)""")

    private fun has(t: String, vararg needles: String) = needles.all { t.contains(it) }

    val ENTRIES: List<Entry> = listOf(
        Entry(
            id = "netra", registryCode = "NTR", asset = NetraPanel.ASSET,
            detect = { NetraPanel.looksLikeNetra(it) },
            versionOf = { null },
        ),
        Entry(
            id = "gozargah", registryCode = "GZG", asset = GozargahPanel.ASSET,
            detect = { GozargahPanel.looksLikeGozargah(it) && GOZARGAH_VERSION.containsMatchIn(it) },
            versionOf = { GOZARGAH_VERSION.find(it)?.groupValues?.get(1) },
        ),
        Entry(
            id = "bpb", registryCode = "BPB", asset = "worker.js",
            detect = { has(it, "EMBEDED_SETTINGS", "panelVersion:\"") && !NetraPanel.looksLikeNetra(it) },
            versionOf = { BPB_VERSION.find(it)?.groupValues?.get(1) },
            bpbPrefix = true,
        ),
        Entry(
            id = "edg", registryCode = "EDG", asset = "edg_worker.js",
            detect = { EDG_VERSION.containsMatchIn(it) && it.contains("config_JSON") },
            versionOf = { EDG_VERSION.find(it)?.groupValues?.get(1) },
        ),
        Entry(
            id = "spider", registryCode = "SPD", asset = SpiderPanel.ASSET,
            detect = { SpiderPanel.looksLikeSpider(it) },
            versionOf = { null },
            normalize = SpiderPanel::normalize,
        ),
        Entry(
            id = "nova", registryCode = "NVA", asset = NovaPanel.ASSET,
            detect = { NovaPanel.looksLikeNova(it) },
            versionOf = { null },
        ),
        Entry(
            id = "nahan", registryCode = "NHN", asset = "nahan_worker.js",
            detect = { has(it, "Project Nahan", "CURRENT_VERSION") },
            versionOf = { NAHAN_VERSION.find(it)?.groupValues?.get(1) },
        ),
        Entry(
            id = "studio", registryCode = "MLM", asset = "mlm_worker.js",
            detect = { has(it, "STUDIO_API_VERSION", "STUDIO_ROUTE") },
            versionOf = { STUDIO_VERSION.find(it)?.groupValues?.get(1) },
        ),
    )

    fun byId(id: String): Entry? = ENTRIES.firstOrNull { it.id == id }

    fun classify(code: String): Entry? = ENTRIES.firstOrNull { e ->
        runCatching { e.detect(code) }.getOrDefault(false)
    }

    /** Donor StoreModels.hashOf (StoreModels.kt:151): SHA-256 of the normalised code, BOM stripped. */
    fun hashOf(entry: Entry, code: String): String =
        StoreNet.sha256((entry.normalize?.invoke(code) ?: code).removePrefix("\uFEFF"))
}
