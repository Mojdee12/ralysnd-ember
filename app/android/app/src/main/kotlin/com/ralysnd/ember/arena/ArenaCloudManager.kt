package com.ralysnd.ember.arena

import android.content.Context
import android.util.Log
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

/**
 * B2180 extraction from donor data/CloudManager.kt (3,216 lines): ONLY the
 * arena path's members (see build2180-copy-log.md §2 B-1). Function bodies are
 * verbatim except: stageClient() -> plain OkHttp client (B-12), CfNetManager.ensure
 * calls dropped (B-12), S(R.string) -> English literals (B-10), saveAccounts()
 * is a deliberate no-op (Dart owns the account store, B-5).
 */
class CloudManager(private val context: Context) {

    // Plain OkHttp client: WorkerRoute DNS (healthy-first) + CfFront split
    // ClientHello socket factory + HTTP/1.1 + CfTunnel selector (direct first,
    // tunnel fallback when bound). This is the donor's stageClient fallback shape.
    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .dns(WorkerRoute.dns())
            .socketFactory(CfFront.socketFactory)
            .protocols(listOf(Protocol.HTTP_1_1))
            .proxySelector(CfTunnel.selector())
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .build()
    }

    // B2180: accounts are per-call in Ember (Dart owns the store). Never populated.
    val accounts: List<CloudAccount> = emptyList()

    // B2180: deliberate no-op — Dart (SecretStore-sealed store) is the single
    // account writer; Kotlin must not write a second account file.
    fun saveAccounts() { /* no-op by design, see build2180-copy-log.md §2 B-1/B-5 */ }

/**
     * One worker with the numbers that say whether it is doing anything.
     *
     * A bare list of script names -- which is all this screen used to fetch -- cannot answer the
     * question the workers screen exists to answer: which of these is live, which is failing, and
     * which is a leftover safe to delete. The desktop app has shown requests/errors/CPU per worker
     * since it had the screen at all; these are the same four fields it renders.
     */
    data class WorkerInfo(
        val name: String,
        /** Invocations over the last 24 hours. */
        val requests: Long = 0L,
        /** Of those, the ones that threw. */
        val errors: Long = 0L,
        /** p99 CPU time, in milliseconds, as Cloudflare's GraphQL reports it. */
        val cpu: Double = 0.0,
        /** ISO-8601 from `modified_on`, or blank. The last time the script was deployed. */
        val modifiedOn: String = "",
        /** `standard` or `bundled`, from `usage_model`. Blank when Cloudflare omits it. */
        val usageModel: String = "",
        /**
         * The Durable Object migration tag Cloudflare last applied to this script: blank for a
         * script that never had one, null when the listing did not carry the field at all. The
         * Config Studio deployer needs to know which, because re-sending a migration that already
         * ran is refused -- and that refusal is what used to remove device limits on redeploy.
         */
        val migrationTag: String? = null,
    )

/**
     * The three numbers GraphQL returns per script, before they are merged onto the REST entry.
     *
     * Separate from [WorkerInfo] because the two halves come from different APIs: the REST list
     * knows a script's name and when it was deployed, GraphQL knows what it has been doing, and
     * neither knows the other's fields.
     */
    private data class WorkerStats(
        val requests: Long = 0L,
        val errors: Long = 0L,
        val cpu: Double = 0.0,
    )

/**
     * A whole account's workers, plus the `*.workers.dev` subdomain they are addressed under.
     *
     * The subdomain is account-level rather than per-worker, which is why it is here and not on
     * [WorkerInfo]: a worker's public address is `<name>.<subdomain>.workers.dev`, and without it
     * the screen can only show a bare script name that does not resolve to anything.
     */
    data class WorkersSnapshot(
        val workers: List<WorkerInfo> = emptyList(),
        val subdomain: String = "",
        /**
         * Whether the analytics half succeeded. The script list and the numbers come from two
         * different APIs (REST and GraphQL) with different permissions -- an API token scoped to
         * Workers Scripts but not Account Analytics lists every worker and returns nothing at all
         * for the stats. That is not a failure of the screen, so the list still renders; this flag
         * is what lets it say "no stats" instead of silently showing zeros that look like an idle
         * worker.
         */
        val statsAvailable: Boolean = false,
    )

/**
     * The workers screen's fetch, in the same three calls the desktop's `/api/cloudflare/list-workers`
     * makes: the subdomain, the script list, then one GraphQL query for 24h analytics across every
     * script at once.
     *
     * The analytics query is deliberately NOT per-worker. `workersInvocationsAdaptive` grouped by
     * `dimensions { scriptName }` returns every script in one round trip; asking per script would
     * be N requests against an endpoint that rate-limits, on a screen that opens with all of them
     * visible.
     *
     * Only the script list is fatal. A missing subdomain (an account that never created one) and
     * missing analytics (a token without the Analytics scope, or an account with no traffic yet)
     * both leave the list perfectly usable, so they degrade rather than fail.
     */
    suspend fun getWorkersDetailed(account: CloudAccount): Pair<Boolean, WorkersSnapshot> =
        withContext(Dispatchers.IO) {
            val authHeaders = Headers.Builder().apply {
                if (CloudAuth.useBearer(account)) {
                    add("Authorization", "Bearer ${account.token}")
                } else {
                    add("X-Auth-Email", account.email)
                    add("X-Auth-Key", account.token)
                }
            }.build()

            // ---- 1. the subdomain ------------------------------------------------------------
            //
            // `name` before `subdomain`: Cloudflare has answered this endpoint with both keys over
            // the years, and the desktop reads them in that order. Failing here is not fatal.
            var subdomain = ""
            try {
                val subReq = Request.Builder()
                    .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/subdomain")
                    .headers(authHeaders)
                    .get()
                    .build()
                client.newCall(subReq).execute().use { response ->
                    if (response.isSuccessful) {
                        val result = JSONObject(response.body?.string() ?: "").optJSONObject("result")
                        subdomain = result?.optString("name", "").orEmpty()
                            .ifEmpty { result?.optString("subdomain", "").orEmpty() }
                    }
                }
            } catch (e: Exception) {
                Log.w("CloudManager", "subdomain fetch failed: ${e.message}")
            }

            // ---- 2. the scripts --------------------------------------------------------------
            val scripts = mutableListOf<WorkerInfo>()
            try {
                val listReq = Request.Builder()
                    .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/scripts")
                    .headers(authHeaders)
                    .get()
                    .build()
                client.newCall(listReq).execute().use { response ->
                    val body = response.body?.string() ?: ""
                    if (!response.isSuccessful) {
                        return@withContext Pair(false, WorkersSnapshot(subdomain = subdomain))
                    }
                    val json = JSONObject(body)
                    if (!json.optBoolean("success", false)) {
                        return@withContext Pair(false, WorkersSnapshot(subdomain = subdomain))
                    }
                    val arr = json.optJSONArray("result")
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            val item = arr.optJSONObject(i) ?: continue
                            val id = item.optString("id").takeIf { it.isNotEmpty() } ?: continue
                            scripts.add(
                                WorkerInfo(
                                    name = id,
                                    modifiedOn = item.optString("modified_on"),
                                    usageModel = item.optString("usage_model"),
                                    migrationTag = if (item.has("migration_tag")) {
                                        item.optString("migration_tag").takeIf { it != "null" }.orEmpty()
                                    } else null,
                                )
                            )
                        }
                    }
                }
            } catch (e: Exception) {
                return@withContext Pair(false, WorkersSnapshot(subdomain = subdomain))
            }

            // ---- 3. 24h analytics, all scripts in one query ----------------------------------
            val stats = mutableMapOf<String, WorkerStats>()
            var statsAvailable = false
            try {
                val sdf = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US)
                sdf.timeZone = java.util.TimeZone.getTimeZone("UTC")
                val now = System.currentTimeMillis()
                val endStr = sdf.format(java.util.Date(now))
                val startStr = sdf.format(java.util.Date(now - 24L * 60L * 60L * 1000L))

                // Built through JSONObject rather than string-interpolated, so a subdomain or
                // account id carrying a quote cannot break out of the query body.
                val gql = """
                    query GetWorkersAnalytics(${'$'}accountTag: String!, ${'$'}datetimeStart: String!, ${'$'}datetimeEnd: String!) {
                      viewer {
                        accounts(filter: {accountTag: ${'$'}accountTag}) {
                          workersInvocationsAdaptive(limit: 10000, filter: {datetime_geq: ${'$'}datetimeStart, datetime_leq: ${'$'}datetimeEnd}) {
                            sum { requests, errors }
                            quantiles { cpuTimeP99 }
                            dimensions { scriptName }
                          }
                        }
                      }
                    }
                """.trimIndent()
                val payload = JSONObject().apply {
                    put("query", gql)
                    put(
                        "variables",
                        JSONObject().apply {
                            put("accountTag", account.accountId)
                            put("datetimeStart", startStr)
                            put("datetimeEnd", endStr)
                        },
                    )
                }

                val gqlReq = Request.Builder()
                    .url("https://api.cloudflare.com/client/v4/graphql")
                    .headers(authHeaders)
                    .post(payload.toString().toRequestBody("application/json".toMediaTypeOrNull()))
                    .build()

                client.newCall(gqlReq).execute().use { response ->
                    if (response.isSuccessful) {
                        val json = JSONObject(response.body?.string() ?: "")
                        val hasErrors = json.has("errors") && !json.isNull("errors")
                        val rows = json.optJSONObject("data")
                            ?.optJSONObject("viewer")
                            ?.optJSONArray("accounts")
                            ?.optJSONObject(0)
                            ?.optJSONArray("workersInvocationsAdaptive")
                        if (!hasErrors && rows != null) {
                            statsAvailable = true
                            for (i in 0 until rows.length()) {
                                val row = rows.optJSONObject(i) ?: continue
                                val script = row.optJSONObject("dimensions")?.optString("scriptName")
                                    ?.takeIf { it.isNotEmpty() } ?: continue
                                val sum = row.optJSONObject("sum")
                                stats[script] = WorkerStats(
                                    requests = sum?.optLong("requests", 0L) ?: 0L,
                                    errors = sum?.optLong("errors", 0L) ?: 0L,
                                    cpu = row.optJSONObject("quantiles")?.optDouble("cpuTimeP99", 0.0)
                                        ?.takeIf { !it.isNaN() } ?: 0.0,
                                )
                            }
                        } else if (hasErrors) {
                            Log.w("CloudManager", "workers analytics: ${json.optJSONArray("errors")}")
                        }
                    }
                }
            } catch (e: Exception) {
                Log.w("CloudManager", "workers analytics failed: ${e.message}")
            }

            Pair(
                true,
                WorkersSnapshot(
                    workers = scripts.map { script ->
                        val n = stats[script.name] ?: return@map script
                        script.copy(requests = n.requests, errors = n.errors, cpu = n.cpu)
                    },
                    subdomain = subdomain,
                    statsAvailable = statsAvailable,
                ),
            )
        }

/**
     * The auth headers every Cloudflare v4 call in this class builds by hand.
     *
     * Written out once here because the resource listings below are three near-identical GETs,
     * and a fourth copy of the bearer-versus-global-key branch is a fourth place for it to drift.
     *
     * Public rather than private for the same reason: Config Studio's discovery scan
     * ([StudioDiscovery]) reads worker settings off the same API and
     * would otherwise be that fourth copy.
     */
    fun authHeadersFor(account: CloudAccount): Headers = Headers.Builder().apply {
        if (CloudAuth.useBearer(account)) {
            add("Authorization", "Bearer ${account.token}")
        } else {
            add("X-Auth-Email", account.email)
            add("X-Auth-Key", account.token)
        }
    }.build()

/**
     * Cloudflare's error envelope, reduced to something a user can act on.
     *
     * Every v4 endpoint answers failures as `{"success":false,"errors":[{"code":N,"message":"..."}]}`.
     * Pasting that whole body into a toast is why a KV failure read as a wall of JSON. The codes
     * that matter here are called out by name, because each one has a different fix and none of
     * them is obvious from Cloudflare's own wording.
     */
    private fun cfError(body: String, httpCode: Int): String {
        val err = try {
            org.json.JSONObject(body).optJSONArray("errors")?.optJSONObject(0)
        } catch (e: Exception) { null }
        val code = err?.optInt("code") ?: 0
        val message = err?.optString("message").orEmpty()
        // Logged in full as well as summarised. Every one of these failures used to reach the
        // user as a toast and nothing else, so a report of "it says error 10037" could not be
        // traced any further -- the response body that would have explained it was gone.
        Log.e("CloudflareApi", "cloudflare HTTP $httpCode code=$code: <response omitted>")
        return when {
            // The API token was made from a template that does not include Workers KV. This is by
            // far the most common cause, and the raw message ("Authentication error") does not
            // hint at it at all.
            code == 10000 || httpCode == 403 ->
                "The token has no Workers KV permission. Edit the token in Cloudflare and add " +
                    "Workers KV Storage: Edit to it. (%1${'$'}s)".format(code)
            code == 10014 -> "This KV namespace already exists but could not be found. (%1${'$'}s)".format(code)
            // Nothing in the app can clear this; the user has to delete a namespace in the
            // dashboard. Saying so beats a generic failure.
            code == 10026 || message.contains("limit", ignoreCase = true) ->
                "This Cloudflare account has reached its KV namespace limit. " +
                    "Delete an unused namespace in the Cloudflare dashboard and try again. (%1${'$'}s)".format(code)
            // 10037 is Cloudflare refusing the resource rather than the request: the
            // credentials authenticated, but they are not allowed to touch this. It shows up
            // identically for Workers KV and for D1, which is why EDG and the MLM panel fail with
            // the same number on completely different resources. A Global API Key never hits it;
            // a scoped token built from a template that omits these permissions always does.
            code == 10037 ->
                "Cloudflare refused access to this resource (10037). " +
                    "Your token needs these permissions: Workers Scripts: Edit, " +
                    "Workers KV Storage: Edit and D1: Edit. " +
                    "The simplest route is to use a Global API Key instead of a scoped token. " +
                    (if (message.isNotBlank()) "Cloudflare's message: %1${'$'}s".format(message) else "")
            httpCode == 429 -> "Cloudflare is rate limiting requests. Try again a little later."
            message.isNotBlank() -> "$message ($code)"
            else -> "HTTP $httpCode"
        }
    }

/**
     * Whether a KV namespace is still there.
     *
     * Cloudflare has no "get namespace" endpoint, but listing its keys with a limit of one is
     * cheap and answers 404 for a namespace that has been deleted -- which is the case that
     * matters, because a stale recorded id would otherwise be bound to a worker that then fails
     * at runtime with no KV behind it.
     */
    private fun kvNamespaceExists(
        account: CloudAccount,
        authHeaders: okhttp3.Headers,
        namespaceId: String,
    ): Boolean = try {
        val req = Request.Builder()
            .url(
                "https://api.cloudflare.com/client/v4/accounts/${account.accountId}" +
                    "/storage/kv/namespaces/$namespaceId/keys?limit=10"
            )
            .headers(authHeaders)
            .get().build()
        client.newCall(req).execute().use { it.isSuccessful }
    } catch (e: Exception) {
        // A network failure is not evidence the namespace is gone. Saying "yes" here keeps the
        // deploy on the namespace it already had rather than creating a duplicate on a bad line.
        true
    }

    suspend fun deployWorker(account: CloudAccount, onProgress: (Int, String) -> Unit): Pair<Boolean, String> = withContext(Dispatchers.IO) {
        // B2180 (B-12): cfnet stage routing dropped — the body below uses
        // the class-level plain client (WorkerRoute healthy-first DNS +
        // CfFront split ClientHello); the donor's ensure() selected the
        // proven DEPLOY route per stage.
        try {
            val isCfat = CloudAuth.useBearer(account)
            val authHeaders = Headers.Builder().apply {
                if (isCfat) add("Authorization", "Bearer ${account.token}")
                else {
                    add("X-Auth-Email", account.email)
                    add("X-Auth-Key", account.token)
                }
            }.build()

            // 1. Check Subdomain
            onProgress(5, "Checking subdomain...")
            var subdomain = ""
            val subReq = Request.Builder()
                .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/subdomain")
                .headers(authHeaders)
                .get().build()
            
            client.newCall(subReq).execute().use { response ->
                if (response.isSuccessful) {
                    val json = JSONObject(response.body?.string() ?: "")
                    if (json.optBoolean("success")) {
                        subdomain = json.optJSONObject("result")?.optString("subdomain", "") ?: ""
                    }
                }
            }

            if (subdomain.isEmpty()) {
                onProgress(10, "Creating new subdomain...")
                var created = false
                var attempts = 0
                while (!created && attempts < 3) {
                    val randomSub = AntiDpi.generateSafeSubdomain()
                    val createReq = Request.Builder()
                        .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/subdomain")
                        .headers(authHeaders)
                        .put("{\"subdomain\":\"$randomSub\"}".toRequestBody("application/json".toMediaTypeOrNull()))
                        .build()
                    client.newCall(createReq).execute().use { response ->
                        val body = response.body?.string() ?: ""
                        if (response.isSuccessful) {
                            subdomain = randomSub
                            created = true
                        } else {
                            try {
                                val json = org.json.JSONObject(body)
                                val errors = json.optJSONArray("errors")
                                if (errors != null && errors.length() > 0) {
                                    val errorCode = errors.getJSONObject(0).optInt("code")
                                    if (errorCode == 10007) {
                                        return@withContext Pair(false, "ERR_ACCOUNT_HAS_SUBDOMAIN")
                                    }
                                }
                            } catch (e: Exception) { }
                        }
                    }
                    attempts++
                }
                if (!created) {
                    return@withContext Pair(false, "Failed to create a workers subdomain. Please create one manually in Cloudflare dashboard.")
                }
            }

            // 2. The account's own BPB first (PanelRegistry): the one Windows or this phone already
            // installed, with ITS UUID, password and path -- never a second Worker beside it. A
            // redeploy of the same Worker keeps its credentials, so the configs handed out keep working.
            PanelRegistry.live(account, "BPB")?.let { g ->
                if (!g.s.optString("uuid").isNullOrBlank()) {
                    account.workerUrl = g.url
                    account.uuid = g.s.optString("uuid")
                    account.trPass = g.s.optString("trPass").ifBlank { account.trPass }
                    account.subPath = g.s.optString("subPath").ifBlank { account.subPath }
                    g.kv?.let { account.kvNamespaceId = it }
                }
            }
            val keep = !account.workerUrl.isNullOrBlank()
            val workerUuid = account.uuid?.takeIf { keep && it.isNotBlank() } ?: java.util.UUID.randomUUID().toString()
            val trPass = account.trPass?.takeIf { keep && it.isNotBlank() } ?: java.util.UUID.randomUUID().toString().replace("-", "")
            val subPath = account.subPath?.takeIf { keep && it.isNotBlank() } ?: java.util.UUID.randomUUID().toString().substring(0, 8)

            // 3. KV namespace: find it, and only create it if it is genuinely not there.
            //
            // This used to create first and fall back to listing when Cloudflare answered 10014
            // ("a namespace with this title already exists"). Two things went wrong with that.
            // The title is the fixed string "mlmvpn", so EVERY redeploy after the first took the
            // fallback path -- and that path listed namespaces without `per_page`, which
            // Cloudflare defaults to 20. An account with more than twenty namespaces simply did
            // not have "mlmvpn" on the first page, so the id came back empty and the deploy died
            // reporting the CREATE error -- "already exists" -- as if that were the failure.
            //
            // Listing first is also what the EDG path here already does, and it is the reason
            // that one does not have this bug.
            onProgress(20, "Creating KV Namespace...")
            // The one this account was bound to last time, if it is still there. Checked by id
            // rather than by title, so renaming it in the Cloudflare dashboard does not orphan it.
            var namespaceId = account.kvNamespaceId?.takeIf { it.isNotBlank() }
                ?.let { id -> if (kvNamespaceExists(account, authHeaders, id)) id else "" }
                .orEmpty()
            var kvError = ""

            if (namespaceId.isEmpty()) run {
                var page = 1
                while (page <= 20 && namespaceId.isEmpty()) {
                    val listReq = Request.Builder()
                        .url(
                            "https://api.cloudflare.com/client/v4/accounts/${account.accountId}" +
                                "/storage/kv/namespaces?per_page=100&page=$page"
                        )
                        .headers(authHeaders)
                        .get().build()
                    val more = try {
                        client.newCall(listReq).execute().use { listRes ->
                            val body = listRes.body?.string() ?: ""
                            val listJson = try { JSONObject(body) } catch (e: Exception) { null }
                            if (listJson?.optBoolean("success") != true) {
                                kvError = cfError(body, listRes.code)
                                return@use false
                            }
                            val results = listJson.optJSONArray("result")
                            if (results == null || results.length() == 0) return@use false
                            for (i in 0 until results.length()) {
                                val item = results.getJSONObject(i)
                                if (item.optString("title") == "mlmvpn") {
                                    namespaceId = item.optString("id")
                                    break
                                }
                            }
                            // A short page is the last page.
                            results.length() >= 100
                        }
                    } catch (e: Exception) {
                        kvError = e.message ?: "network error"
                        false
                    }
                    if (!more) break
                    page++
                }
            }

            if (namespaceId.isEmpty()) {
                val kvReq = Request.Builder()
                    .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/storage/kv/namespaces")
                    .headers(authHeaders)
                    .post("{\"title\":\"mlmvpn\"}".toRequestBody("application/json".toMediaTypeOrNull()))
                    .build()
                try {
                    client.newCall(kvReq).execute().use { response ->
                        val body = response.body?.string() ?: ""
                        val json = try { JSONObject(body) } catch (e: Exception) { null }
                        if (response.isSuccessful && json?.optBoolean("success") == true) {
                            namespaceId = json.getJSONObject("result").optString("id")
                        } else {
                            kvError = cfError(body, response.code)
                        }
                    }
                } catch (e: Exception) {
                    kvError = e.message ?: "network error"
                }
            }

            if (namespaceId.isEmpty()) {
                val detail = kvError.ifBlank { "an unclear response from Cloudflare" }
                return@withContext Pair(false, "Could not create KV: %1${'$'}s".format(detail))
            }
            // Remembered for the next deploy, which then rebinds this exact namespace and never
            // asks Cloudflare for another one.
            account.kvNamespaceId = namespaceId
            saveAccounts()

            // 4. Upload Worker
            onProgress(40, "Uploading Worker...")
            var workerScript = ""
            try {
                StoreFiles.open(context, "worker.js").bufferedReader().use {
                    workerScript = it.readText()
                }
            } catch (e: Exception) {
                return@withContext Pair(false, "Failed to read worker.js from assets: ${e.message}")
            }

            // Worker name/domain must be known before building EMBEDED_SETTINGS below -- v5's own
            // config generator (src/cores/xray/configs.ts getXrCustomConfigs) uses EMBEDED_SETTINGS's
            // "mainDomain" as THE domain for every config's Host/SNI. Leaving it blank doesn't just
            // omit a field: every generated config gets an empty host/sni and Xray falls back to
            // connecting straight to whatever's in cleanIPs (BPB's own stock default,
            // "www.speedtest.net") with no TLS SNI at all, which is a dead, non-functional config.
            val workerName = PanelBuild.scriptName(account, "BPB")
                ?: AntiDpi.generateSafeWorkerName()
            val mainDomain = "$workerName.$subdomain.workers.dev"

            // BPB Worker Panel v5.x reads its per-account config from a runtime global named
            // EMBEDED_SETTINGS (see src/settings/settings.ts init()) instead of Cloudflare secret
            // bindings -- it actively THROWS if it sees env.UUID/env.TR_PASS bindings without that
            // global also being present. Upstream's own "BPB Wizard" tool builds this by prepending
            // an `Object.assign(globalThis, {EMBEDED_SETTINGS: {...}})` call before the bundled
            // script; we do the same here at upload time so each deploy gets its own UUID/pass/path
            // baked into the JS text itself.
            val embededSettings = JSONObject().apply {
                put("accID", account.accountId)
                put("accEmail", account.email.lowercase())
                put("apiToken", account.token)
                put("vlUUID", workerUuid)
                put("trPass", trPass)
                put("securePath", subPath)
                put("proxyIpMode", "proxyip")
                put("proxyIPs", org.json.JSONArray().apply { put("bpb.yousef.isegaro.com") })
                put("prefixes", org.json.JSONArray())
                put("fallback", "")
                put("dohUrl", "")
                put("mainDomain", mainDomain)
            }
            workerScript = "Object.assign(globalThis,{\"EMBEDED_SETTINGS\":$embededSettings});$workerScript"

            val metadata = JSONObject().apply {
                put("main_module", "worker.js")
                // BPB v5 imports `node:crypto` (src/protocols/trojan.ts, src/api/warp.ts), which only
                // exists under the nodejs_compat flag; Cloudflare rejects the upload otherwise with
                // error 10021 "No such module node:crypto". Upstream's own self-redeploy route
                // (src/api/workers.ts) always pairs this flag with a recent compatibility_date.
                put("compatibility_date", "2024-09-23")
                put("compatibility_flags", org.json.JSONArray().apply { put("nodejs_compat") })
                // No UUID/TR_PASS/SUB_PATH bindings anymore -- v5's settings.ts init() throws if it
                // sees them (see the EMBEDED_SETTINGS injection above). Only the KV binding remains.
                val bindings = org.json.JSONArray().apply {
                    put(JSONObject().apply {
                        put("type", "kv_namespace")
                        put("name", "kv")
                        put("namespace_id", namespaceId)
                    })
                }
                put("bindings", bindings)
            }

            val multipartBody = MultipartBody.Builder()
                .setType(MultipartBody.FORM)
                .addFormDataPart("metadata", "metadata.json", metadata.toString().toRequestBody("application/json".toMediaTypeOrNull()))
                .addFormDataPart("worker.js", "worker.js", workerScript.toRequestBody("application/javascript+module".toMediaTypeOrNull()))
                .build()

            val uploadReq = Request.Builder()
                .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/scripts/$workerName")
                .headers(authHeaders)
                .put(multipartBody)
                .build()

            client.newCall(uploadReq).execute().use { response ->
                val body = response.body?.string()
                if (!response.isSuccessful) return@withContext Pair(false, "Failed to upload worker: $body")
            }

            // 5. Proxy settings are intentionally NOT pre-seeded here. BPB v5's KvSettings schema is
            // dozens of fields and changes across releases; the worker's own getDataset() already
            // writes correct in-code defaults to KV on its first request when no `proxySettings` key
            // exists yet, so we just let it self-initialize instead of hand-maintaining a schema copy
            // here that would silently drift out of sync on every upstream update.

            // 6. Enable Subdomain
            onProgress(80, "Enabling subdomain routing...")
            val enableReq = Request.Builder()
                .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/scripts/$workerName/subdomain")
                .headers(authHeaders)
                .post("{\"enabled\":true}".toRequestBody("application/json".toMediaTypeOrNull()))
                .build()
            
            client.newCall(enableReq).execute().use { response ->
                if (!response.isSuccessful) return@withContext Pair(false, "Failed to enable subdomain: ${response.body?.string()}")
            }

            // 7. Setup BPB panel password via KV directly
            onProgress(95, "Setting up panel...")
            val finalUrl = "https://$workerName.$subdomain.workers.dev"
            val setPassReq = Request.Builder()
                .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/storage/kv/namespaces/$namespaceId/values/pwd")
                .headers(authHeaders)
                .put("Admin123!".toRequestBody("text/plain".toMediaTypeOrNull()))
                .build()
            client.newCall(setPassReq).execute().use {}
            
            // Save to account model
            account.status = "deployed"
            account.bpbVersion = PanelBuild.BPB
            account.workerUrl = finalUrl
            account.uuid = workerUuid
            account.trPass = trPass
            account.subPath = subPath
            // And to the account, for the Windows app: this is THE BPB of this account now.
            PanelRegistry.publish(account, "BPB", workerName, finalUrl, namespaceId, null,
                JSONObject().put("uuid", workerUuid).put("trPass", trPass).put("subPath", subPath))
            
            // Save to shared preferences
            saveAccounts()
            
            onProgress(100, "Done!")

            Pair(true, "Deployment Successful! URL: $finalUrl")

        } catch (e: Exception) {
            Pair(false, "Error: ${e.message}")
        }
    }

    suspend fun fetchCloudConfigs(account: CloudAccount, probeClient: OkHttpClient = client): Pair<Boolean, List<String>> = kotlinx.coroutines.runInterruptible(Dispatchers.IO) {
        val client = probeClient
        try {
            if (account.workerUrl.isNullOrEmpty() || account.subPath.isNullOrEmpty() || account.trPass.isNullOrEmpty()) {
                return@runInterruptible Pair(false, emptyList())
            }

            // Fetch subscription data using the stored workerUrl, subPath, and trPass.
            // BPB v5: subPath now doubles as the route-obfuscation "securePath" prefix -- the URL
            // shape moved from /sub/raw/{subPath}?app=xray to /{subPath}/sub/raw?app=xray.
            val subUrl = "${account.workerUrl}/${account.subPath}/sub/raw?app=xray"
            val fetchReq = Request.Builder()
                .url(subUrl)
                .get().build()

            val configs = mutableListOf<String>()
            client.newCall(fetchReq).execute().use { res ->
                if (!res.isSuccessful) return@runInterruptible Pair(false, emptyList())
                val base64Data = res.body?.string() ?: ""
                try {
                    val decoded = String(android.util.Base64.decode(base64Data.trim(), android.util.Base64.DEFAULT))
                    configs.addAll(decoded.split("\n").map { it.trim().replace("💦", "mlmvpn") }.filter { it.isNotEmpty() }.map { AntiDpi.applySniCamouflage(it) })
                } catch (e: Exception) {
                    return@runInterruptible Pair(false, emptyList())
                }
            }

            Pair(true, configs)
        } catch (e: javax.net.ssl.SSLException) {
            Pair(false, emptyList())
        } catch (e: Exception) {
            Pair(false, emptyList())
        }
    }

    suspend fun deployEdgWorker(account: CloudAccount, onProgress: (Int, String) -> Unit): Pair<Boolean, String> = withContext(Dispatchers.IO) {
        // B2180 (B-12): cfnet stage routing dropped — the body below uses
        // the class-level plain client (WorkerRoute healthy-first DNS +
        // CfFront split ClientHello); the donor's ensure() selected the
        // proven DEPLOY route per stage.
        try {
            val isCfat = CloudAuth.useBearer(account)
            val authHeaders = Headers.Builder().apply {
                if (isCfat) add("Authorization", "Bearer ${account.token}")
                else {
                    add("X-Auth-Email", account.email)
                    add("X-Auth-Key", account.token)
                }
            }.build()

            // 1. Check Subdomain
            onProgress(10, "Checking subdomain...")
            var subdomain = ""
            val subReq = Request.Builder()
                .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/subdomain")
                .headers(authHeaders)
                .get().build()
            
            client.newCall(subReq).execute().use { response ->
                if (response.isSuccessful) {
                    val json = JSONObject(response.body?.string() ?: "")
                    if (json.optBoolean("success")) {
                        subdomain = json.optJSONObject("result")?.optString("subdomain", "") ?: ""
                    }
                }
            }

            if (subdomain.isEmpty()) {
                onProgress(20, "Creating new subdomain...")
                var created = false
                var attempts = 0
                while (!created && attempts < 3) {
                    val randomSub = AntiDpi.generateSafeSubdomain()
                    val createReq = Request.Builder()
                        .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/subdomain")
                        .headers(authHeaders)
                        .put("{\"subdomain\":\"$randomSub\"}".toRequestBody("application/json".toMediaTypeOrNull()))
                        .build()
                    client.newCall(createReq).execute().use { response ->
                        val body = response.body?.string() ?: ""
                        if (response.isSuccessful) {
                            subdomain = randomSub
                            created = true
                        } else {
                            try {
                                val json = org.json.JSONObject(body)
                                val errors = json.optJSONArray("errors")
                                if (errors != null && errors.length() > 0) {
                                    val errorCode = errors.getJSONObject(0).optInt("code")
                                    if (errorCode == 10007) {
                                        return@withContext Pair(false, "ERR_ACCOUNT_HAS_SUBDOMAIN")
                                    }
                                }
                            } catch (e: Exception) { }
                        }
                    }
                    attempts++
                }
                if (!created) {
                    return@withContext Pair(false, "Failed to create a workers subdomain. Please create one manually in Cloudflare dashboard.")
                }
            }

            // 2. Setup Variables
            // The account's own Edge first (PanelRegistry), with its UUID -- and a redeploy of the same
            // Worker keeps its UUID, so its configs keep working.
            PanelRegistry.live(account, "EDG")?.let { g ->
                if (!g.s.optString("uuid").isNullOrBlank()) {
                    account.edgWorkerUrl = g.url
                    account.edgUuid = g.s.optString("uuid")
                    g.kv?.let { account.edgKvNamespaceId = it }
                }
            }
            val edgUuid = account.edgUuid?.takeIf { !account.edgWorkerUrl.isNullOrBlank() && it.isNotBlank() } ?: java.util.UUID.randomUUID().toString()
            val edgAdminPass = account.edgAdminPass.takeIf { !it.isNullOrEmpty() } ?: java.util.UUID.randomUUID().toString().substring(0, 8)
            val proxyIp = "proxyip.cmliussss.net"

            // 3. Reuse the existing KV namespace if this account was already deployed before,
            // instead of always provisioning a new one on every deploy/retry (same quota-leak
            // pattern found and fixed for MLM/Nahan's D1 databases: unbounded retries would
            // otherwise silently create a new orphaned namespace every time).
            onProgress(40, "Setting up KV Namespace...")
            var kvId = account.edgKvNamespaceId?.takeIf { it.isNotEmpty() } ?: ""
            var kvErrorInfo = ""

            // The one this account was bound to last time, if it is still there. Same reason
            // as the BPB path: a Cloudflare account caps how many KV namespaces it may hold, and
            // asking for a new one on every deploy is what walks an account into that cap.
            if (kvId.isEmpty()) {
                kvId = account.edgKvNamespaceId?.takeIf { it.isNotBlank() }
                    ?.let { id -> if (kvNamespaceExists(account, authHeaders, id)) id else null }
                    .orEmpty()
            }

            if (kvId.isEmpty()) {
                val listReq = Request.Builder()
                    .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/storage/kv/namespaces?per_page=100")
                    .headers(authHeaders)
                    .get().build()
                try {
                    client.newCall(listReq).execute().use { listRes ->
                        val listJson = org.json.JSONObject(listRes.body?.string() ?: "")
                        if (listJson.optBoolean("success")) {
                            val results = listJson.getJSONArray("result")
                            for (i in 0 until results.length()) {
                                val entry = results.getJSONObject(i)
                                if (entry.optString("title").startsWith("edg_")) {
                                    kvId = entry.getString("id")
                                    break
                                }
                            }
                        }
                    }
                } catch (e: Exception) { }
            }

            if (kvId.isEmpty()) {
                val kvTitle = "edg_${java.util.UUID.randomUUID().toString().substring(0, 8).replace("-", "")}"
                val createKvReq = Request.Builder()
                    .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/storage/kv/namespaces")
                    .headers(authHeaders)
                    .post("{\"title\":\"$kvTitle\"}".toRequestBody("application/json".toMediaTypeOrNull()))
                    .build()

                try {
                    val kvRes = client.newCall(createKvReq).execute()
                    val kvBody = kvRes.body?.string() ?: ""
                    val kvJson = org.json.JSONObject(kvBody)
                    if (kvRes.isSuccessful && kvJson.optBoolean("success", false)) {
                        kvId = kvJson.getJSONObject("result").getString("id")
                    } else {
                        kvErrorInfo = cfError(kvBody, kvRes.code)
                    }
                } catch (e: Exception) {
                    kvErrorInfo = e.message ?: "unknown error"
                }
            }

            if (kvId.isEmpty()) {
                return@withContext Pair(false, "Could not create KV for EDG: %1${'$'}s".format(kvErrorInfo))
            }

            // Save KV namespace ID to account for EDG Settings
            account.edgKvNamespaceId = kvId
            saveAccounts()

            // 4. Upload Worker
            onProgress(50, "Uploading EDG Worker...")
            var workerScript = ""
            try {
                StoreFiles.open(context, "edg_worker.js").bufferedReader().use {
                    workerScript = it.readText()
                }
            } catch (e: Exception) {
                return@withContext Pair(false, "Failed to read edg_worker.js from assets: ${e.message}")
            }

            val metadata = JSONObject().apply {
                put("main_module", "worker.js")
                put("compatibility_date", "2025-11-04")
                val bindings = org.json.JSONArray().apply {
                    put(JSONObject().apply {
                        put("type", "plain_text")
                        put("name", "UUID")
                        put("text", edgUuid)
                    })
                    put(JSONObject().apply {
                        put("type", "plain_text")
                        put("name", "PROXYIP")
                        put("text", proxyIp)
                    })
                    put(JSONObject().apply {
                        put("type", "plain_text")
                        put("name", "ADMIN")
                        put("text", edgAdminPass)
                    })
                    put(JSONObject().apply {
                        put("type", "kv_namespace")
                        put("name", "KV")
                        put("namespace_id", kvId)
                    })
                }
                put("bindings", bindings)
            }

            val multipartBody = MultipartBody.Builder()
                .setType(MultipartBody.FORM)
                .addFormDataPart("metadata", "metadata.json", metadata.toString().toRequestBody("application/json".toMediaTypeOrNull()))
                .addFormDataPart("worker.js", "worker.js", workerScript.toRequestBody("application/javascript+module".toMediaTypeOrNull()))
                .build()

            val workerName = PanelBuild.scriptName(account, "EDG")
                ?: (AntiDpi.generateSafeWorkerName() + "-edg")
            val uploadReq = Request.Builder()
                .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/scripts/$workerName")
                .headers(authHeaders)
                .put(multipartBody)
                .build()

            client.newCall(uploadReq).execute().use { response ->
                val body = response.body?.string()
                if (!response.isSuccessful) return@withContext Pair(false, "Failed to upload EDG worker: $body")
            }

            // 4. Enable Subdomain
            onProgress(80, "Enabling subdomain routing...")
            val enableReq = Request.Builder()
                .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/scripts/$workerName/subdomain")
                .headers(authHeaders)
                .post("{\"enabled\":true}".toRequestBody("application/json".toMediaTypeOrNull()))
                .build()
            
            client.newCall(enableReq).execute().use { response ->
                if (!response.isSuccessful) return@withContext Pair(false, "Failed to enable subdomain: ${response.body?.string()}")
            }

            // 5. Finalize
            onProgress(100, "Done!")
            val finalUrl = "https://$workerName.$subdomain.workers.dev"
            
            account.edgStatus = "deployed"
            account.edgVersion = PanelBuild.EDG
            account.edgWorkerUrl = finalUrl
            account.edgUuid = edgUuid
            account.edgAdminPass = edgAdminPass
            PanelRegistry.publish(account, "EDG", workerName, finalUrl, kvId, null, JSONObject().put("uuid", edgUuid))
            
            saveAccounts()

            Pair(true, "EDG Deployment Successful! URL: $finalUrl")

        } catch (e: Exception) {
            Pair(false, "Error: ${e.message}")
        }
    }

/** Authenticated subscription from our bundled EDG worker; local links are not network evidence. */
    suspend fun fetchEdgRemoteConfigs(account: CloudAccount, probeClient: OkHttpClient = client): Pair<Boolean, List<String>> = kotlinx.coroutines.runInterruptible(Dispatchers.IO) {
        val base = account.edgWorkerUrl?.trimEnd('/') ?: return@runInterruptible false to emptyList()
        val uuid = account.edgUuid?.lowercase() ?: return@runInterruptible false to emptyList()
        try {
            val host = base.toHttpUrl().host
            fun md5(value: String) = java.security.MessageDigest.getInstance("MD5").digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
            val token = md5(md5(host + uuid).substring(7, 27))
            probeClient.newCall(Request.Builder().url("$base/sub?target=mixed&token=$token").get().build()).execute().use { r ->
                if (!r.isSuccessful) return@runInterruptible false to emptyList()
                val text = r.body?.string().orEmpty()
                val decoded = runCatching { String(android.util.Base64.decode(text.trim(), android.util.Base64.DEFAULT), Charsets.UTF_8) }.getOrDefault(text)
                val links = decoded.lineSequence().map(String::trim).filter { VpnConfig.parseUri(it) != null }.toList()
                links.isNotEmpty() to links
            }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            false to emptyList()
        }
    }

    suspend fun fetchEdgConfigs(account: CloudAccount, probeClient: OkHttpClient = client): Pair<Boolean, List<String>> = withContext(Dispatchers.IO) {
        val client = probeClient
        try {
            if (account.edgWorkerUrl.isNullOrEmpty() || account.edgUuid.isNullOrEmpty()) {
                return@withContext Pair(false, emptyList())
            }

            val workerHost = account.edgWorkerUrl!!.replace("https://", "").replace("http://", "").trimEnd('/')
            val uuid = account.edgUuid!!

            // Fetch proxy IP from KV if available
            var proxyIpStr = ""
            if (!account.edgKvNamespaceId.isNullOrEmpty() && account.accountId.isNotEmpty()) {
                try {
                    val isCfat = CloudAuth.useBearer(account)
                    val authHeaders = okhttp3.Headers.Builder().apply {
                        if (isCfat) add("Authorization", "Bearer ${account.token}")
                        else {
                            add("X-Auth-Email", account.email)
                            add("X-Auth-Key", account.token)
                        }
                        add("Content-Type", "application/json")
                    }.build()
                    val req = okhttp3.Request.Builder()
                        .url("https://api.cloudflare.com/client/v4/accounts/${account.accountId}/storage/kv/namespaces/${account.edgKvNamespaceId}/values/config.json")
                        .headers(authHeaders)
                        .get()
                        .build()
                    val res = client.newCall(req).execute()
                    if (res.isSuccessful) {
                        val body = res.body?.string() ?: ""
                        val json = org.json.JSONObject(body)
                        val fanDai = json.optJSONObject("反代")
                        if (fanDai != null) {
                            val ip = fanDai.optString("PROXYIP", "")
                            if (ip.isNotBlank() && ip != "auto") {
                                proxyIpStr = "proxyip=$ip&"
                            }
                        }
                    }
                } catch (e: Exception) {
                    // Ignore, use default path
                }
            }

            // Encode the path query part. edg_worker parses searchParams.get('proxyip').
            val queryParam = if (proxyIpStr.isNotEmpty()) "?${proxyIpStr}ed=2560" else "?ed=2560"
            val encodedPath = java.net.URLEncoder.encode("/$queryParam", "UTF-8")

            val vlessMain = "vless://$uuid@$workerHost:443?encryption=none&security=tls&sni=$workerHost&type=ws&host=$workerHost&path=$encodedPath#EDG-Auto"
            val vlessCF1 = "vless://$uuid@104.21.5.155:443?encryption=none&security=tls&sni=$workerHost&type=ws&host=$workerHost&path=$encodedPath#EDG-CF1"
            val vlessCF2 = "vless://$uuid@172.67.13.12:443?encryption=none&security=tls&sni=$workerHost&type=ws&host=$workerHost&path=$encodedPath#EDG-CF2"
            
            val configs = listOf(vlessMain, vlessCF1, vlessCF2).map { 
                AntiDpi.applySniCamouflage(it) 
            }

            Pair(true, configs)
        } catch (e: Exception) {
            Pair(false, emptyList())
        }
    }
}
