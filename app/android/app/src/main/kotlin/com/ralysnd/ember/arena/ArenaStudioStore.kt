package com.ralysnd.ember.arena

import android.content.Context

/**
 * B2180 stub (B-8): donor data/studio/StudioStore.kt (1,602 lines) NOT copied.
 * apiFor() ALWAYS returns StudioHttpApi — central-Worker Studio accounts
 * (StudioCentralApi) are unsupported in 2180; their calls fail with the HTTP
 * API's error, surfaced, never silent.
 * ConfigPayload is extracted VERBATIM from donor StudioStore.kt:1561 (needed
 * by TemplateShapes.payloadFor).
 */
class StudioStore private constructor(private val context: Context) {

    companion object {
        @Volatile private var INSTANCE: StudioStore? = null
        fun get(context: Context): StudioStore =
            INSTANCE ?: synchronized(this) {
                INSTANCE ?: StudioStore(context.applicationContext).also { INSTANCE = it }
            }
    }

    fun apiFor(account: CloudAccount): StudioApi = StudioHttpApi(context, account)
}

data class ConfigPayload(
    val uriTemplate: String,
    val credential: String?,
    val protocol: String?,
    val transportType: String?,
    val routeKey: String?,
    val authHash: String?,
)
