package com.ralysnd.ember

import android.content.Context
import org.json.JSONObject
import java.io.File

/**
 * Build 2183 (Smart Iran, Layer 1 — Xray path; build 2184
 * H-1 adds the Mozilla path): the native
 * per-app exclusion, read from the SAME store the Dart side
 * owns (`<filesDir>/smart_iran.json`, written only by the
 * Smart Iran page through [FileSmartIranStore] on the Dart
 * side — see `lib/smart_iran/smart_iran.dart`).
 *
 * Shape (a): [XrayVpnService.applyApps] and
 * [CoreService.applyApps] read this file
 * natively at VPN-builder time and merges the outside-apps
 * list into the effective per-app sets IN MEMORY ONLY. The
 * user's own BYPASS / ONLY SharedPreferences sets are never
 * written here — this file performs no SharedPreferences
 * mutation of any kind — so a crash mid-connect can never
 * leave user state polluted with Smart Iran's list.
 *
 * Semantics are the Dart side's, verbatim (one source of
 * truth, not a second copy):
 *  * the document is `{enabled, addedApps, removedApps}`
 *    ([SmartIranPrefs.toJson]); a missing or damaged file
 *    reads as defaults — OFF, no choices — never a throw.
 *  * an app is outside when it is added by hand or looks
 *    Iranian ([looksIranian]: the known list, the `ir.`
 *    package convention) and was not removed by hand
 *    ([outsideApps] — the Dart `outsideApps` rule, with
 *    the enabled gate folded in: OFF means empty).
 *  * exclude mode (the user's [CoreService.MODE_EXCLUDE]):
 *    outside apps join the disallowed set; include mode
 *    ([CoreService.MODE_INCLUDE]): they are filtered OUT
 *    of the allowed set ([effectiveSets] — the Dart bridge
 *    merge's `allowedFilter` / exclude-join, same shape).
 *
 * Smart Iran OFF means the effective sets are exactly the
 * user's own sets: byte-identical behaviour to the
 * no-Smart-Iran build. Both TUN-reuse fingerprints
 * ([XrayVpnService.tunAppsFingerprint] and CoreService's)
 * include the outside list, so toggling Smart Iran
 * re-establishes the TUN instead of reusing an interface
 * built for the other set.
 */
object SmartIranNative {

    /** The store file name, beside the other engine stores. */
    const val STORE_FILE = "smart_iran.json"

    /**
     * Iranian apps whose package names do not carry the `ir.`
     * mark — the Dart [kSmartIranKnownApps] list, verbatim.
     * A wrong entry here would take an app out of the VPN
     * that needs it, so the list stays short and sure.
     */
    val KNOWN_APPS: Set<String> = setOf(
        // App stores
        "com.farsitel.bazaar",
        "ir.mservices.market",
        // Ride-hailing, delivery, shopping, travel
        "cab.snapp.passenger",
        "cab.snapp.driver",
        "com.zoodfood.android",
        "com.digikala",
        "com.digikala.seller",
        "taxi.tapsi.pack.passenger",
        "com.snapptrip.android",
        "com.alibaba.ir",
        "com.basalam.app",
        // Messengers
        "mobi.mmdt.ottplus",
        "mobi.mmdt.ott",
        // Payments and wallets
        "com.sibche.aspardproject.app",
        "com.mydigipay.app.android",
        "com.adpdigital.mbs.ayande",
        "com.isc.bsinew",
        "com.tosan.dara.mellat",
        "com.parsmobapp",
        // Operators
        "com.myirancell",
        "com.rightel.myrightel",
        // Maps and media
        "org.rajman.neshan.traffic.tehran",
        "com.aparat",
        "com.sabaidea.filimo",
        "com.sabaidea.aparat",
    )

    /** An `ir.` package or one with `.ir` as a segment. */
    fun looksIranian(pkg: String): Boolean {
        val p = pkg.lowercase()
        return KNOWN_APPS.contains(p) ||
            p.startsWith("ir.") ||
            p.endsWith(".ir") ||
            p.contains(".ir.")
    }

    /** The parsed settings document (the Dart SmartIranPrefs). */
    data class Prefs(
        val enabled: Boolean,
        val addedApps: Set<String>,
        val removedApps: Set<String>,
    ) {
        companion object {
            /** Defaults: OFF, no choices. */
            val DEFAULT = Prefs(enabled = false, addedApps = emptySet(), removedApps = emptySet())
        }
    }

    /**
     * Parses the stored document. A missing, blank or
     * damaged document means [Prefs.DEFAULT] — never a
     * throw. A field of the wrong type falls back to that
     * field's default while the other fields still load
     * (the Dart `load()` contract).
     */
    fun parsePrefsJson(raw: String?): Prefs {
        if (raw.isNullOrBlank()) return Prefs.DEFAULT
        return try {
            val json = JSONObject(raw)
            val enabled = json.optBoolean("enabled", false)
            val added = json.optJSONArray("addedApps")
                ?.let { arr ->
                    (0 until arr.length())
                        // whereType<String>: a non-string entry
                        // is dropped, not stringified (the Dart
                        // load() contract — optString would
                        // turn a 7 into "7").
                        .mapNotNull { arr.opt(it) as? String }
                        .map { it.trim() }
                        .filter { it.isNotEmpty() }
                        .toSet()
                } ?: emptySet()
            val removed = json.optJSONArray("removedApps")
                ?.let { arr ->
                    (0 until arr.length())
                        .mapNotNull { arr.opt(it) as? String }
                        .map { it.trim() }
                        .filter { it.isNotEmpty() }
                        .toSet()
                } ?: emptySet()
            Prefs(enabled = enabled, addedApps = added, removedApps = removed)
        } catch (_: Throwable) {
            // Damaged store: defaults stand.
            Prefs.DEFAULT
        }
    }

    /**
     * Installed apps the route leaves outside the VPN right
     * now (the Dart `outsideApps` rule): every installed
     * package except this app itself, minus the user's
     * removals, that is added by hand or looks Iranian.
     * Disabled → empty: OFF, no app counts as outside.
     */
    fun outsideApps(
        installed: Iterable<String>,
        ownPackage: String,
        prefs: Prefs,
    ): Set<String> {
        if (!prefs.enabled) return emptySet()
        return installed
            .filter { pkg ->
                pkg != ownPackage &&
                    !prefs.removedApps.contains(pkg) &&
                    (prefs.addedApps.contains(pkg) || looksIranian(pkg))
            }
            .toSet()
    }

    /** The two sets the applyApps hooks consume. */
    data class EffectiveSets(
        /** Apps allowed into the VPN (include mode only). */
        val include: Set<String>,
        /** Apps kept out of the VPN (exclude mode, and the
         *  include-mode fall-through when [include] resolves
         *  to nothing installed). */
        val exclude: Set<String>,
    )

    /**
     * The effective per-app sets for one builder call: the
     * user's own ONLY / BYPASS sets merged with the Smart
     * Iran outside list, in memory only. Include mode
     * filters the outside apps OUT of the allow list;
     * exclude mode joins them onto the disallow list. With
     * an empty outside list (Smart Iran OFF) the result is
     * exactly the user's own sets.
     */
    fun effectiveSets(
        mode: String,
        only: Set<String>,
        bypass: Set<String>,
        outside: Set<String>,
    ): EffectiveSets {
        return if (mode == CoreService.MODE_INCLUDE) {
            EffectiveSets(include = only - outside, exclude = bypass + outside)
        } else {
            EffectiveSets(include = emptySet(), exclude = bypass + outside)
        }
    }

    /**
     * The outside-apps list for this connect, read from the
     * Dart side's store file at builder time. Never throws
     * (missing / unreadable / damaged file, no PackageManager
     * answer: empty — Smart Iran off for this attempt, the
     * connect proceeds on the user's own sets) and never
     * writes anything: no SharedPreferences edit, no file
     * write. The file lives at `<filesDir>/smart_iran.json`
     * ([CoreService.dataDir] is `<filesDir>/core`, so the
     * Dart `File('${filesDir.path}/smart_iran.json')` and
     * this read name the same file).
     */
    fun loadOutsideApps(context: Context): Set<String> {
        return try {
            val file = File(context.filesDir, STORE_FILE)
            if (!file.isFile) return emptySet()
            val prefs = parsePrefsJson(file.readText())
            if (!prefs.enabled) return emptySet()
            @Suppress("DEPRECATION")
            val installed = context.packageManager
                .getInstalledApplications(0)
                .map { it.packageName }
            outsideApps(installed, context.packageName, prefs)
        } catch (_: Throwable) {
            emptySet()
        }
    }
}
