package com.ralysnd.ember.arena

import android.content.Context
import android.content.SharedPreferences
import android.content.res.Configuration
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.util.Locale

object AppLocaleManager {
    private const val PREFS_NAME = "app_locale_prefs"
    private const val KEY_LANGUAGE = "selected_language"

    private val _currentLanguage = MutableStateFlow("auto")
    val currentLanguage: StateFlow<String> = _currentLanguage

    fun init(context: Context) {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        // EMBER-PRO: the app's UI language is English. A device that has never made an explicit
        // choice in Settings therefore starts in English instead of following the system locale.
        // An explicit choice -- including "auto" picked by hand -- is honoured exactly as before.
        _currentLanguage.value = prefs.getString(KEY_LANGUAGE, "en") ?: "en"
    }

    fun setLanguage(context: Context, languageCode: String) {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        // commit, not apply: Gereh (the :chat process) reads this file as soon as it is told below.
        prefs.edit().putString(KEY_LANGUAGE, languageCode).commit()
        _currentLanguage.value = languageCode
        // Loc caches a Resources pinned to the old locale; without this the activity would be
        // recreated correctly and every non-composable string would still be in the old language.
        // B2180: Loc.bind dropped — donor utils/Loc.kt is not copied;
        // the arena path never reads a Loc-cached string.
        // Gereh follows MLMVPN's language unless its own setting says otherwise (GerehLocale).
        // B2180: GerehService dropped — the donor's :chat process does not
        // exist in Ember; language changes stay inside this process.
    }

    /**
     * Whether the app is currently showing Persian.
     *
     * "auto" resolves through [Locale.getDefault], which is the device's language -- that is what
     * "auto" means. Anything else is the user's explicit choice and overrides the device.
     */
    fun isFarsi(): Boolean = getResolvedLocale().language == "fa"

    fun getResolvedLocale(): Locale {
        val selected = _currentLanguage.value
        if (selected == "auto") {
            return Locale.getDefault()
        }
        return Locale(selected)
    }

    fun wrapContext(context: Context): Context {
        val res = context.resources
        val configuration = Configuration(res.configuration)
        val newLocale = getResolvedLocale()
        configuration.setLocale(newLocale)
        configuration.setLayoutDirection(newLocale)
        return context.createConfigurationContext(configuration)
    }
}

