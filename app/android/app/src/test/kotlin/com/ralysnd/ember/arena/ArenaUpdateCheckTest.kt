package com.ralysnd.ember.arena

import android.content.ContextWrapper
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2183 — REGRESSION-LOCK tests for the Arena stale-panel update lie
 * (full Android analysis [Blocker], 2026-12-11).
 *
 * The 2180 shape: `ArenaStoreManager.rows` was always empty, so
 * `ArenaEngine.plan()` could never plan UPDATE, and `prepare()` called the
 * no-op `StoreManager.install`, waited on a job that never ran, read a null
 * error, and stamped the lane "Updated" with nothing done. The fix ports
 * the standalone Arena app's `ArenaUpdateCheck` (survey snapshot +
 * per-panel redeploy) into `plan()`/`prepare()`.
 *
 * Plain JVM JUnit, same shape as Arena2180ContractTest: no Android runtime
 * is exercised, no network is touched (the survey itself is
 * device/CI-verification — it needs the Cloudflare API + GitHub). What is
 * locked here runs on the real copied code: the version/hash behind rule,
 * the catalog classification, the plan decision from a seeded snapshot,
 * and the stamp rule that "Updated" is only ever written on a null error.
 * No real credential is used anywhere: the account token is the literal
 * fake string.
 */
class ArenaUpdateCheckTest {

    private fun fakeAccount() = CloudAccount(
        id = "acc-test-1",
        token = "FAKE-TOKEN-FOR-TESTS-NOT-A-REAL-CREDENTIAL",
        email = "test@example.invalid",
        name = "Test",
        accountId = "0123456789abcdef0123456789abcdef",
        status = "DEPLOYED",
        addedAt = "2026-12-09T00:00:00.000Z",
        workerUrl = "https://bpb-test-abc.sub.workers.dev",
        uuid = "11111111-2222-3333-4444-555555555555",
        trPass = "fake-tr-pass",
        subPath = "fake-sub-path",
        kvNamespaceId = "fake-kv-namespace-id",
        edgWorkerUrl = "https://edg-test-abc.sub.workers.dev",
        edgUuid = "22222222-3333-4444-5555-666666666666",
        edgStatus = "DEPLOYED",
        nahanWorkerUrl = "https://nhn-test-abc.sub.workers.dev",
        nahanDbId = "mlm_db_fake123",
        nahanStatus = "DEPLOYED",
        mlmWorkerUrl = "https://mlm-test-abc.sub.workers.dev",
        mlmDbId = "mlm_db_fake456",
        mlmAdminPassword = "fake-admin-password",
        mlmStatus = "DEPLOYED",
    )

    /** The four panels whose installed() short-circuits on DEPLOYED status without touching Context. */
    private val safePanels = listOf(ArenaPanels.BPB, ArenaPanels.EDG, ArenaPanels.NAHAN, ArenaPanels.MLM)

    @After
    fun tearDown() {
        ArenaUpdateCheck.clearRowsForTest(fakeAccount().accountId)
    }

    // ── StoreVersions: the donor's numeric version compare ──────────

    @Test
    fun `versions compare numerically not lexicographically`() {
        assertEquals(-1, StoreVersions.compare("1.2.3", "1.2.4"))
        assertEquals(0, StoreVersions.compare("1.2.3", "1.2.3"))
        assertEquals(1, StoreVersions.compare("2.0", "1.9.9"))
        assertEquals(-1, StoreVersions.compare("1.9", "1.10"))
        assertEquals(1, StoreVersions.compare("2026-01-02 03:04:05", "2026-01-01 03:04:05"))
        assertEquals(-1, StoreVersions.compare("7", "24"))
        assertNull(StoreVersions.compare(null, "1.0"))
        assertNull(StoreVersions.compare("1.0", ""))
        assertNull(StoreVersions.compare("no-digits", "also-none"))
        assertTrue(StoreVersions.newer("1.2.4", "1.2.3"))
        assertFalse(StoreVersions.newer("1.2.3", "1.2.4"))
        assertEquals(2L, StoreVersions.major("2.3.4"))
    }

    // ── ArenaStoreCatalog: the 8 entries, classification, versions ──

    @Test
    fun `catalog is the eight arena panels with the donor store ids`() {
        assertEquals(
            listOf("netra", "gozargah", "bpb", "edg", "spider", "nova", "nahan", "studio"),
            ArenaStoreCatalog.ENTRIES.map { it.id },
        )
        assertEquals(
            listOf("NTR", "GZG", "BPB", "EDG", "SPD", "NVA", "NHN", "MLM"),
            ArenaStoreCatalog.ENTRIES.map { it.registryCode },
        )
        assertEquals("bpb", ArenaStoreCatalog.byId("bpb")?.id)
        assertNull(ArenaStoreCatalog.byId("nope"))
    }

    @Test
    fun `classify recognises each panel and netra wins over bpb`() {
        val bpb = """Object.assign(globalThis,{"EMBEDED_SETTINGS":{"vlUUID":"u"}}); const x = {panelVersion:"2.1"};"""
        assertEquals("bpb", ArenaStoreCatalog.classify(bpb)?.id)
        assertEquals("2.1", ArenaStoreCatalog.byId("bpb")?.versionOf?.invoke(bpb))
        val nahan = """// Project Nahan
const CURRENT_VERSION = "2.3.4";"""
        assertEquals("nahan", ArenaStoreCatalog.classify(nahan)?.id)
        assertEquals("2.3.4", ArenaStoreCatalog.byId("nahan")?.versionOf?.invoke(nahan))
        val edg = """const Version = '2026-01-02 03:04:05'; const config_JSON = {};"""
        assertEquals("edg", ArenaStoreCatalog.classify(edg)?.id)
        assertEquals("2026-01-02 03:04:05", ArenaStoreCatalog.byId("edg")?.versionOf?.invoke(edg))
        val studio = """const STUDIO_API_VERSION = 7; const STUDIO_ROUTE = "abc";"""
        assertEquals("studio", ArenaStoreCatalog.classify(studio)?.id)
        assertEquals("7", ArenaStoreCatalog.byId("studio")?.versionOf?.invoke(studio))
        val gozargah = """// gozargah panel
const GZ_DB = {}; const VERSION = "1.2.3";"""
        assertEquals("gozargah", ArenaStoreCatalog.classify(gozargah)?.id)
        assertEquals("1.2.3", ArenaStoreCatalog.byId("gozargah")?.versionOf?.invoke(gozargah))
        // Netra's code also carries BPB's markers (donor comment): Netra is
        // listed first, so classify must still say netra.
        val netraAlsoBpb = """_project_:"Netra" SOURCE_CONTENT EMBEDED_SETTINGS panelVersion:"9.9";"""
        assertEquals("netra", ArenaStoreCatalog.classify(netraAlsoBpb)?.id)
        assertNull(ArenaStoreCatalog.classify("nothing recognisable here"))
    }

    @Test
    fun `hashOf is deterministic and spider normalisation hides injected values`() {
        val spider = ArenaStoreCatalog.byId("spider")!!
        val a = """// SpiderPanel SPIDER_KV /panel/config
const PANEL_TOKEN = "tok-a";
const PANEL_DOMAIN = "d-a";
const WORKER_DOMAIN = "w-a";
export default {};"""
        val b = a.replace("tok-a", "tok-b").replace("d-a", "d-b").replace("w-a", "w-b")
        // Same code except the three injected values: the same hash.
        assertEquals(ArenaStoreCatalog.hashOf(spider, a), ArenaStoreCatalog.hashOf(spider, b))
        // A real code change: a different hash.
        assertNotEquals(
            ArenaStoreCatalog.hashOf(spider, a),
            ArenaStoreCatalog.hashOf(spider, "$a\n// new line"),
        )
        assertEquals(64, ArenaStoreCatalog.hashOf(spider, a).length)
        assertTrue(ArenaStoreCatalog.hashOf(spider, a).all { it in '0'..'9' || it in 'a'..'f' })
    }

    // ── ArenaUpdateCheck.isBehind: the donor's behind rule ─────────

    @Test
    fun `isBehind version-compares when both sides carry a version`() {
        val nahan = ArenaStoreCatalog.byId("nahan")!!
        val live = { v: String -> """// Project Nahan
const CURRENT_VERSION = "$v";""" }
        assertTrue(ArenaUpdateCheck.isBehind(nahan, live("2.3.3"), live("2.3.4")))
        assertFalse(ArenaUpdateCheck.isBehind(nahan, live("2.3.4"), live("2.3.4")))
        // Live NEWER than target is not behind — never downgraded by an update.
        assertFalse(ArenaUpdateCheck.isBehind(nahan, live("2.3.5"), live("2.3.4")))
    }

    @Test
    fun `isBehind hash-compares when no version exists`() {
        val netra = ArenaStoreCatalog.byId("netra")!!
        val live = """_project_:"Netra" SOURCE_CONTENT v1"""
        assertFalse(ArenaUpdateCheck.isBehind(netra, live, live))
        assertTrue(ArenaUpdateCheck.isBehind(netra, live, """_project_:"Netra" SOURCE_CONTENT v2"""))
    }

    // ── rows / plan: the snapshot drives UPDATE ─────────────────────

    @Test
    fun `no survey means no update is ever planned`() {
        val ctx = ContextWrapper(null)
        val preps = ArenaEngine.plan(ctx, fakeAccount(), safePanels)
        assertTrue(ArenaUpdateCheck.rows(fakeAccount().accountId).isEmpty())
        assertTrue(preps.all { it.action == ArenaEngine.Action.NONE })
    }

    @Test
    fun `a stale snapshot plans UPDATE for that panel only`() {
        val ctx = ContextWrapper(null)
        val account = fakeAccount()
        ArenaUpdateCheck.seedRowsForTest(
            account.accountId,
            listOf(
                ArenaUpdateCheck.Row("nahan", behind = true),
                ArenaUpdateCheck.Row("bpb", behind = false),
            ),
        )
        val preps = ArenaEngine.plan(ctx, account, safePanels)
        assertEquals(ArenaEngine.Action.UPDATE, preps.first { it.panel.id == "NHN" }.action)
        assertEquals(ArenaEngine.Action.NONE, preps.first { it.panel.id == "BPB" }.action)
        assertEquals(ArenaEngine.Action.NONE, preps.first { it.panel.id == "EDG" }.action)
        assertEquals(ArenaEngine.Action.NONE, preps.first { it.panel.id == "MLM" }.action)
    }

    @Test
    fun `a fresh snapshot plans no update`() {
        val ctx = ContextWrapper(null)
        val account = fakeAccount()
        ArenaUpdateCheck.seedRowsForTest(
            account.accountId,
            listOf(ArenaUpdateCheck.Row("nahan", behind = false)),
        )
        val preps = ArenaEngine.plan(ctx, account, safePanels)
        assertTrue(preps.all { it.action == ArenaEngine.Action.NONE })
    }

    // ── install / updateNote: no silent success ─────────────────────

    @Test
    fun `install of an unknown panel is an error never a silent success`() {
        val err = runBlocking {
            ArenaUpdateCheck.install(ContextWrapper(null), "no-such-panel", fakeAccount())
        }
        assertNotNull(err)
        assertTrue(err!!.contains("no-such-panel"))
    }

    @Test
    fun `updateNote stamps Updated only on success`() {
        // Locale-proof: tr() follows Locale.getDefault() in the JVM test.
        val ok = ArenaEngine.updateNote(null)
        assertTrue(ok == "Updated" || ok == "به‌روز شد")
        val failed = ArenaEngine.updateNote("boom")
        assertTrue(failed.contains("Not updated") || failed.contains("به‌روز نشد"))
        assertTrue(failed.contains("boom"))
        assertNotEquals(ok, failed)
    }

    // ── LOCK: the stale-panel lie, end to end at the decision layer ─

    @Test
    fun `LOCK stale panel is planned UPDATE and a failed update is never stamped Updated`() {
        // The 2180 lie, replayed against the fixed code: a stale Nahan must
        // reach the UPDATE branch, and if its redeploy then fails, the lane
        // note must read "Not updated", never "Updated".
        val ctx = ContextWrapper(null)
        val account = fakeAccount()
        ArenaUpdateCheck.seedRowsForTest(
            account.accountId,
            listOf(ArenaUpdateCheck.Row("nahan", behind = true)),
        )
        val preps = ArenaEngine.plan(ctx, account, safePanels)
        assertEquals(ArenaEngine.Action.UPDATE, preps.first { it.panel.id == "NHN" }.action)
        // The 2180 shape: install was a no-op returning no error, so the
        // note was always "Updated". The fixed shape: a failing install
        // returns its error, and updateNote refuses the Updated stamp.
        val failedNote = ArenaEngine.updateNote("deploy failed: HTTP 500")
        assertNotEquals(ArenaEngine.updateNote(null), failedNote)
        assertTrue(failedNote.contains("Not updated") || failedNote.contains("به‌روز نشد"))
        // And install itself never silently succeeds on an unknown id.
        val err = runBlocking {
            ArenaUpdateCheck.install(ContextWrapper(null), "no-such-panel", account)
        }
        assertNotNull(err)
        assertNotEquals(ArenaEngine.updateNote(null), ArenaEngine.updateNote(err))
    }

    // ── W-REVIEWFIX L-5: the survey honours cancel ──────────

    @Test
    fun `a cancelled survey leaves the previous snapshot in place`() = runBlocking {
        // The survey used to ignore the user's cancel for its
        // whole up-to-60 s window. Cancelled before the first
        // panel, it must touch no network and publish no
        // partial snapshot: the seeded rows survive untouched.
        val account = fakeAccount()
        ArenaUpdateCheck.seedRowsForTest(
            account.accountId,
            listOf(ArenaUpdateCheck.Row("bpb", behind = true)),
        )
        ArenaUpdateCheck.refresh(ContextWrapper(null), account) { true }
        assertEquals(
            listOf(ArenaUpdateCheck.Row("bpb", behind = true)),
            ArenaUpdateCheck.rows(account.accountId),
        )
    }
}
