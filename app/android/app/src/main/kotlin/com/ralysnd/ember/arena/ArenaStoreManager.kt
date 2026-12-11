package com.ralysnd.ember.arena

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * B2180 stub (B-6): the donor store subsystem (StoreManager / StoreModels /
 * StoreCatalog / StoreWorkers) is NOT copied. Only the shapes ArenaEngine.plan
 * and prepare() read are kept, always empty — so the race's UPDATE prep never
 * fires (no Store in Ember); INSTALL / NONE work donor-verbatim.
 *
 * B-2183: SUPERSEDED for UPDATE — plan() now reads the ArenaUpdateCheck survey
 * snapshot and prepare() redeploys through ArenaUpdateCheck.install, so a stale
 * panel is actually updated and "Updated" is never stamped on a no-op. This
 * object is retained only so nothing that still references the shape breaks;
 * nothing in the race reads rows/jobs any more.
 */
data class StoreItem(val id: String)
data class StoreRow(
    val item: StoreItem,
    val deployments: List<Deployment> = emptyList()
) {
    data class Deployment(val accountId: String, val behind: Boolean)
}
data class StoreJob(val running: Boolean = false, val error: String? = null)

object StoreManager {
    private val _rows = MutableStateFlow<List<StoreRow>>(emptyList())
    val rows: StateFlow<List<StoreRow>> = _rows
    private val _jobs = MutableStateFlow<Map<String, StoreJob>>(emptyMap())
    val jobs: StateFlow<Map<String, StoreJob>> = _jobs

    fun install(context: Context, id: String) { /* no-op: no Store in Ember (B-6) */ }
}
