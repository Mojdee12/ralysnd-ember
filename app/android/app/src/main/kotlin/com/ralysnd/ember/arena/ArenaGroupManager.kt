package com.ralysnd.ember.arena

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONArray
import org.json.JSONObject

/**
 * B2180 extraction from donor data/GroupManager.kt (B-7): ONLY the IP-archive
 * members, logic verbatim. Prefs "group_manager_prefs", key "ip_archives".
 * The scanner-group / cloud-group surface is NOT copied.
 */
data class IpArchive(
    val id: String,
    val date: String,
    val ips: List<String>
)

class GroupManager private constructor(context: Context) {

    companion object {
        @Volatile private var instance: GroupManager? = null

        operator fun invoke(context: Context): GroupManager {
            return instance ?: synchronized(this) {
                instance ?: GroupManager(context.applicationContext).also { instance = it }
            }
        }

        /** The one archive this app keeps; everything older is folded into it on load. */
        const val UNIFIED_ARCHIVE = "unified_archive"
    }

    private val lock = Any()

    private val prefs: SharedPreferences =
        context.getSharedPreferences("group_manager_prefs", Context.MODE_PRIVATE)

    val ipArchives = mutableListOf<IpArchive>()

    private val _ipArchivesFlow = MutableStateFlow<List<IpArchive>>(emptyList())
    val ipArchivesFlow: StateFlow<List<IpArchive>> = _ipArchivesFlow

/**
     * Load the archive, folding any historical multi-archive file into the single unified one.
     *
     * The stored `date` is the one written when the archive last CHANGED, and it is read back
     * rather than regenerated. It used to be stamped with `Date()` on every load, so the card
     * always read "last updated: now" no matter how old the addresses were -- a timestamp that
     * could never be wrong because it never said anything.
     */
    fun loadIpArchives() = synchronized(lock) {
        val jsonStr = prefs.getString("ip_archives", "[]") ?: "[]"
        try {
            val arr = JSONArray(jsonStr)
            val list = mutableListOf<IpArchive>()
            val allIps = LinkedHashSet<String>()
            var storedDate = ""

            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                val ipsArr = obj.getJSONArray("ips")
                for (j in 0 until ipsArr.length()) {
                    allIps.add(ipsArr.getString(j))
                }
                if (storedDate.isBlank()) storedDate = obj.optString("date", "")
            }

            if (allIps.isNotEmpty()) {
                list.add(
                    IpArchive(
                        id = UNIFIED_ARCHIVE,
                        date = storedDate.ifBlank { stampNow() },
                        ips = allIps.toList()
                    )
                )
            }

            ipArchives.clear()
            ipArchives.addAll(list)

            // If the original json had multiple archives, save the unified one back immediately
            if (arr.length() > 1) {
                writeIpArchives()
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }
    }

    fun saveIpArchives() = synchronized(lock) { writeIpArchives() }

/**
     * Set the unified archive's contents, stamped with the time it actually changed.
     *
     * The one write path for the archive, so a caller cannot do read-modify-write across a lock
     * boundary. Both callers used to: the scan's teardown ran on a background thread and the
     * delete button on the main one, over the same plain `mutableListOf`, and an index captured
     * before the other side's `clear()` was how a save landed on the wrong element.
     */
    fun replaceUnifiedArchive(ips: List<String>) = synchronized(lock) {
        val distinct = ips.distinct()
        ipArchives.removeAll { it.id == UNIFIED_ARCHIVE }
        if (distinct.isNotEmpty()) {
            ipArchives.add(IpArchive(id = UNIFIED_ARCHIVE, date = stampNow(), ips = distinct))
        }
        writeIpArchives()
    }

/**
     * Add addresses to the unified archive, returning (new, duplicates).
     *
     * Load, merge and write in one critical section. The caller used to do the three steps itself
     * from a scan's teardown thread while the delete button did its own from the main thread, so
     * a merge could be computed against a list that had already been replaced underneath it.
     */
    fun mergeIntoUnifiedArchive(ips: List<String>): Pair<Int, Int> = synchronized(lock) {
        loadIpArchives()
        val existing = ipArchives.find { it.id == UNIFIED_ARCHIVE }?.ips ?: emptyList()
        val incoming = ips.distinct()
        val duplicates = incoming.count { it in existing }
        replaceUnifiedArchive(existing + incoming)
        (incoming.size - duplicates) to duplicates
    }

/** Drop the whole archive. */
    fun clearIpArchives() = synchronized(lock) {
        ipArchives.clear()
        writeIpArchives()
    }

    private fun stampNow(): String =
        "Last updated: " + java.text.SimpleDateFormat(
            "yyyy/MM/dd HH:mm", java.util.Locale.US
        ).format(java.util.Date())

/** Caller holds [lock]. */
    private fun writeIpArchives() {
        val arr = JSONArray()
        for (a in ipArchives) {
            val obj = JSONObject()
            obj.put("id", a.id)
            obj.put("date", a.date)
            val ipsArr = JSONArray()
            for (ip in a.ips) {
                ipsArr.put(ip)
            }
            obj.put("ips", ipsArr)
            arr.put(obj)
        }
        prefs.edit().putString("ip_archives", arr.toString()).apply()
        _ipArchivesFlow.value = ipArchives.toList()
    }
}
