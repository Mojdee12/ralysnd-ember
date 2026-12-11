package com.ralysnd.ember

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Build 2183 (Smart Iran, Layer 1 — Xray path): contract
 * tests for the native per-app exclusion
 * ([SmartIranNative], consumed by
 * [XrayVpnService.applyApps]).
 *
 * Pure seams only, no Android runtime: the prefs-document
 * parse, the Iranian-app rule, the outside-apps rule, and
 * the merge into the effective per-app sets. The
 * Context-backed read ([SmartIranNative.loadOutsideApps]:
 * file + PackageManager) is pinned by the Dart regression
 * lock's source assertions instead — plain JUnit has no
 * Context — and its contract is "never throws, never
 * writes, empty on any failure".
 *
 * The headline proof, in both modes: Smart Iran ON with
 * app X in the outside list puts X in the effective
 * exclusion set; Smart Iran OFF leaves the set exactly
 * the user's own BYPASS set.
 */
class SmartIranNativeTest {

    private val ownPackage = "com.ralysnd.ember"

    private val installed = listOf(
        ownPackage,
        "ir.mservices.market",
        "cab.snapp.passenger",
        "com.whatsapp",
        "com.example.custom",
        "ir.example.bank",
    )

    // ── prefs-document parse ─────────────────────────────────────────────────────────

    @Test
    fun `parse loads the full document`() {
        val prefs = SmartIranNative.parsePrefsJson(
            """{"enabled":true,"addedApps":["com.example.custom"],"removedApps":["ir.mservices.market"]}""",
        )
        assertTrue(prefs.enabled)
        assertEquals(setOf("com.example.custom"), prefs.addedApps)
        assertEquals(setOf("ir.mservices.market"), prefs.removedApps)
    }

    @Test
    fun `parse of a missing blank or damaged document is defaults OFF`() {
        val def = SmartIranNative.Prefs.DEFAULT
        assertEquals(def, SmartIranNative.parsePrefsJson(null))
        assertEquals(def, SmartIranNative.parsePrefsJson(""))
        assertEquals(def, SmartIranNative.parsePrefsJson("   "))
        assertEquals(def, SmartIranNative.parsePrefsJson("{not json"))
        assertEquals(def, SmartIranNative.parsePrefsJson("""{"enabled":true,"addedApps":["x""""))
        assertEquals(def, SmartIranNative.parsePrefsJson("null"))
    }

    @Test
    fun `parse of a document without the keys is defaults OFF`() {
        assertEquals(
            SmartIranNative.Prefs.DEFAULT,
            SmartIranNative.parsePrefsJson("{}"),
        )
    }

    @Test
    fun `parse keeps the good fields when one field has the wrong type`() {
        val prefs = SmartIranNative.parsePrefsJson(
            """{"enabled":true,"addedApps":"nope","removedApps":["ir.mservices.market", 7, "  "]}""",
        )
        assertTrue(prefs.enabled)
        assertEquals(emptySet<String>(), prefs.addedApps)
        assertEquals(setOf("ir.mservices.market"), prefs.removedApps)
    }

    @Test
    fun `parse trims entries and drops empties`() {
        val prefs = SmartIranNative.parsePrefsJson(
            """{"enabled":true,"addedApps":["  com.example.custom  ",""]}""",
        )
        assertEquals(setOf("com.example.custom"), prefs.addedApps)
    }

    // ── the Iranian-app rule (the Dart looksIranian, verbatim) ─────────────────────

    @Test
    fun `looksIranian matches the known list the ir convention and nothing else`() {
        assertTrue(SmartIranNative.looksIranian("cab.snapp.passenger"))
        assertTrue(SmartIranNative.looksIranian("com.farsitel.bazaar"))
        assertTrue(SmartIranNative.looksIranian("ir.example.bank"))
        assertTrue(SmartIranNative.looksIranian("com.example.ir"))
        assertTrue(SmartIranNative.looksIranian("com.bank.ir.app"))
        assertTrue(SmartIranNative.looksIranian("IR.EXAMPLE.BANK"))
        assertFalse(SmartIranNative.looksIranian("com.whatsapp"))
        assertFalse(SmartIranNative.looksIranian("com.example.custom"))
        // "pir" is not the ".ir." segment.
        assertFalse(SmartIranNative.looksIranian("com.pir.app"))
    }

    @Test
    fun `the known list is the Dart list verbatim`() {
        assertEquals(25, SmartIranNative.KNOWN_APPS.size)
        assertTrue(SmartIranNative.KNOWN_APPS.contains("cab.snapp.passenger"))
        assertTrue(SmartIranNative.KNOWN_APPS.contains("ir.mservices.market"))
        assertTrue(SmartIranNative.KNOWN_APPS.contains("com.sabaidea.aparat"))
    }

    // ── the outside-apps rule ────────────────────────────────────────────────────────

    @Test
    fun `outsideApps ON is the known plus ir plus added minus removed minus self`() {
        val prefs = SmartIranNative.Prefs(
            enabled = true,
            addedApps = setOf("com.example.custom"),
            removedApps = setOf("ir.mservices.market"),
        )
        assertEquals(
            setOf(
                "cab.snapp.passenger",
                "com.example.custom",
                "ir.example.bank",
            ),
            SmartIranNative.outsideApps(installed, ownPackage, prefs),
        )
    }

    @Test
    fun `outsideApps OFF is empty whatever is installed`() {
        val prefs = SmartIranNative.Prefs(
            enabled = false,
            addedApps = setOf("com.example.custom"),
            removedApps = emptySet(),
        )
        assertEquals(
            emptySet<String>(),
            SmartIranNative.outsideApps(installed, ownPackage, prefs),
        )
    }

    // ── the merge into the effective per-app sets ────────────────────────────────────

    @Test
    fun `exclude mode ON puts the outside apps in the exclusion set`() {
        val prefs = SmartIranNative.Prefs(
            enabled = true,
            addedApps = setOf("com.example.custom"),
            removedApps = emptySet(),
        )
        val outside = SmartIranNative.outsideApps(installed, ownPackage, prefs)
        val bypass = setOf("com.whatsapp")
        val sets = SmartIranNative.effectiveSets(
            CoreService.MODE_EXCLUDE,
            only = emptySet(),
            bypass = bypass,
            outside = outside,
        )
        assertTrue(sets.include.isEmpty())
        // The headline proof: app X (Snapp) is in the
        // effective exclusion set with Smart Iran ON.
        assertTrue(sets.exclude.contains("cab.snapp.passenger"))
        assertTrue(sets.exclude.contains("com.example.custom"))
        assertTrue(sets.exclude.contains("ir.example.bank"))
        assertTrue(sets.exclude.contains("com.whatsapp"))
        assertFalse(sets.exclude.contains(ownPackage))
    }

    @Test
    fun `exclude mode OFF leaves the set exactly the users own BYPASS set`() {
        val prefs = SmartIranNative.Prefs(
            enabled = false,
            addedApps = setOf("com.example.custom"),
            removedApps = emptySet(),
        )
        val outside = SmartIranNative.outsideApps(installed, ownPackage, prefs)
        assertEquals(emptySet<String>(), outside)
        val bypass = setOf("com.whatsapp")
        val sets = SmartIranNative.effectiveSets(
            CoreService.MODE_EXCLUDE,
            only = emptySet(),
            bypass = bypass,
            outside = outside,
        )
        assertEquals(bypass, sets.exclude)
        assertTrue(sets.include.isEmpty())
    }

    @Test
    fun `include mode ON filters the outside apps out of the allow list`() {
        val prefs = SmartIranNative.Prefs(
            enabled = true,
            addedApps = emptySet(),
            removedApps = emptySet(),
        )
        val outside = SmartIranNative.outsideApps(installed, ownPackage, prefs)
        val sets = SmartIranNative.effectiveSets(
            CoreService.MODE_INCLUDE,
            only = setOf("com.whatsapp", "ir.mservices.market", "cab.snapp.passenger"),
            bypass = setOf("com.whatsapp"),
            outside = outside,
        )
        assertEquals(setOf("com.whatsapp"), sets.include)
        // The include-mode fall-through still excludes them.
        assertTrue(sets.exclude.contains("ir.mservices.market"))
        assertTrue(sets.exclude.contains("cab.snapp.passenger"))
    }

    @Test
    fun `include mode OFF leaves the allow list untouched`() {
        val prefs = SmartIranNative.Prefs(
            enabled = false,
            addedApps = emptySet(),
            removedApps = emptySet(),
        )
        val outside = SmartIranNative.outsideApps(installed, ownPackage, prefs)
        val only = setOf("com.whatsapp", "ir.mservices.market")
        val sets = SmartIranNative.effectiveSets(
            CoreService.MODE_INCLUDE,
            only = only,
            bypass = emptySet(),
            outside = outside,
        )
        assertEquals(only, sets.include)
    }
}
