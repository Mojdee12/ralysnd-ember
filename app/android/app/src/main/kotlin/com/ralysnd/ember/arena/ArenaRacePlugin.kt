package com.ralysnd.ember.arena

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.ralysnd.ember.XrayTester
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.net.InetSocketAddress
import java.net.Proxy
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject

/**
 * Build 2180 — the Arena (panel race) plugin on channel `com.ralysnd.ember/arena-race`.
 *
 * Owns the copied donor race (`ArenaEngine`, `ArenaCleanIp`, the panel deployers)
 * and the channel contract with the Dart Arena page (INV-2 §2b). The Dart page is
 * UI-only: it fetches candidate URIs + builds test configs, hands them over in
 * `arenaStart`, and polls `arenaState` (~750 ms) until the race is done.
 *
 * Threading (WarpCountryPlugin shape): method calls arrive on the platform
 * thread; deploys and the race run on background executors; every answer goes
 * back on the main thread, exactly once. `arenaStart` acks immediately — the
 * race runs async on `ArenaEngine`'s own scope and the page polls for it.
 *
 * TOKEN RULE (enforced here, not just prose): the `CloudAccount` built from a
 * call's args lives only in [currentAccount] for the duration of that call.
 * It is never written to SharedPreferences/files, never logged, and the
 * `account` echo in `arenaState` / `arenaDeploy` OMITS `token`, `email` and
 * `studioApiSecret` (Dart already holds them). The one donor behaviour kept
 * verbatim: `CloudManager.deployWorker` bakes the token into the BPB worker's
 * own `EMBEDED_SETTINGS` — the user's own worker needs it for its own
 * Cloudflare calls, same as the donor.
 *
 * Registration is MANUAL in MainActivity.configureFlutterEngine (same class
 * of minimal wiring edit as the 2175 WarpCountryPlugin line — see
 * build2180-copy-log.md §5). Do NOT re-add a `flutter: plugin:` block to
 * pubspec.yaml.
 */
class ArenaRacePlugin : FlutterPlugin, MethodChannel.MethodCallHandler {

    companion object {
        const val CHANNEL = "com.ralysnd.ember/arena-race"
        private const val TAG = "ArenaRace"
    }

    private var channel: MethodChannel? = null
    private var appContext: Context? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor { r ->
        Thread(r, "arena-race-plugin").apply { isDaemon = true }
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** The account of the running race / deploy, in memory only (see TOKEN RULE). */
    @Volatile private var currentAccount: CloudAccount? = null

    /** The per-panel `workerBroken` flags from the `arenaStart` panels arg. */
    @Volatile private var workerBrokenByPanel: Map<String, Boolean> = emptyMap()

    /** Set by `arenaStop` (donor `ArenaEngine.cancel()` resets state silently). */
    @Volatile private var cancelled = false

    /** Last collected `ArenaEngine.State`, for the poll. */
    @Volatile private var lastState: ArenaEngine.State = ArenaEngine.State()
    private var collectJob: Job? = null

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        appContext = binding.applicationContext
        channel = MethodChannel(binding.binaryMessenger, CHANNEL).apply {
            setMethodCallHandler(this@ArenaRacePlugin)
        }
        collectJob = scope.launch {
            ArenaEngine.state.collect { lastState = it }
        }
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        channel?.setMethodCallHandler(null)
        channel = null
        collectJob?.cancel()
        collectJob = null
        // NOTE: the scope and the io executor are deliberately NOT shut down
        // here — a re-attach must be able to collect state and run deploys
        // again on the same instance.
        currentAccount = null
        CombineEngine.measurer = null
    }

    // ── channel ───────────────────────────────────────────────────────────────────

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "arenaStart" -> arenaStart(call, result)
            "arenaStop" -> {
                cancelled = true
                ArenaEngine.cancel()
                answer(result, null)
            }
            "arenaState" -> answer(result, stateMap())
            "arenaDeploy" -> arenaDeploy(call, result)
            "arenaRefresh" -> arenaRefresh(call, result)
            else -> result.notImplemented()
        }
    }

    private fun answer(result: MethodChannel.Result, value: Any?) {
        mainHandler.post { result.success(value) }
    }

    private fun answerError(result: MethodChannel.Result, code: String, message: String) {
        mainHandler.post { result.error(code, message, null) }
    }

    // ── arenaStart ────────────────────────────────────────────────────────────────

    @Suppress("UNCHECKED_CAST")
    private fun arenaStart(call: MethodCall, result: MethodChannel.Result) {
        val ctx = appContext ?: run { answerError(result, "detached", "Plugin is detached."); return }
        val args = call.arguments as? Map<String, Any?> ?: run {
            answerError(result, "bad_args", "arenaStart needs a map of args."); return
        }
        if (ArenaEngine.state.value.running) {
            answerError(result, "already_running", "A race is already running."); return
        }
        val accountMap = args["account"] as? Map<String, Any?> ?: run {
            answerError(result, "bad_args", "arenaStart needs an account map."); return
        }
        val modeRaw = (args["mode"] as? String)?.uppercase() ?: "QUICK"
        val mode = try { ArenaMode.valueOf(modeRaw) } catch (_: Exception) {
            answerError(result, "bad_args", "Unknown mode: $modeRaw"); return
        }
        val panels = (args["panels"] as? List<*>)?.mapNotNull { it as? Map<String, Any?> } ?: emptyList()
        val urisByPanel = LinkedHashMap<String, List<String>>()
        val configsByUri = LinkedHashMap<String, String>()
        val broken = HashMap<String, Boolean>()
        for (p in panels) {
            val code = p["code"] as? String ?: continue
            val uris = (p["uris"] as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
            val cfgs = (p["testConfigs"] as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
            urisByPanel[code] = uris
            for (i in uris.indices) {
                if (i < cfgs.size) configsByUri[uris[i]] = cfgs[i]
            }
            broken[code] = p["workerBroken"] as? Boolean ?: false
        }
        val sampleUri = args["sampleUri"] as? String
        val sampleCfg = args["sampleTestConfig"] as? String
        if (sampleUri != null && sampleCfg != null) configsByUri.putIfAbsent(sampleUri, sampleCfg)

        val account = accountFromMap(accountMap)
        currentAccount = account
        workerBrokenByPanel = broken
        cancelled = false

        // Senpai archive (the donor's scanner-archive slot): newest first,
        // merged into the GroupManager unified archive before the race, so
        // ArenaCleanIp.candidates() reads them in its archive slot.
        val archive = (args["archive"] as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
        if (archive.isNotEmpty()) {
            runCatching { GroupManager(ctx).mergeIntoUnifiedArchive(archive) }
        }
        // Last winner: into the slot candidates() reads first.
        val lastWinner = args["lastWinner"] as? String
        if (!lastWinner.isNullOrBlank()) {
            runCatching { ArenaCleanIp.remember(ctx, lastWinner) }
        }
        // Family verdict seed: restores donor preferV6() inside choose().
        val familyV4 = args["familyV4"] as? Boolean
        val familyV6 = args["familyV6"] as? Boolean
        if (familyV4 != null || familyV6 != null) {
            runCatching { CfFamily.record(ctx, familyV4, familyV6) }
        }
        // Tunnel fallback for the deploy/fetch legs: the live Xray SOCKS port
        // when Dart says a tunnel is up, else direct-only (UpdateNet's
        // tunnelProxy is stubbed null in 2180 — see build2180-copy-log.md).
        val socksPort = (args["socksPort"] as? Number)?.toInt() ?: 0
        if (socksPort > 0) {
            CfTunnel.bindForTest {
                Proxy(Proxy.Type.SOCKS, InetSocketAddress("127.0.0.1", socksPort))
            }
        } else {
            CfTunnel.bind(ctx)
        }

        CombineEngine.measurer = XrayTesterMeasurer(ctx, configsByUri)
        ArenaEngine.seededCandidates = urisByPanel
        ArenaEngine.lastFamilyVerdict = null

        io.execute {
            try {
                // B-2183: the staleness survey, bounded, BEFORE planning — the donor runs it
                // when the race screen opens; here arenaStart is the first moment Kotlin
                // holds the account, so it runs here. A survey that fails or times out
                // leaves rows empty: plan() then yields NONE for installed panels and the
                // race proceeds on the live versions — never a false UPDATE, never a false
                // "Updated" stamp. The survey never blocks the race past the bound.
                // Build 2183 (W-REVIEWFIX L-5): the survey honours the user's cancel
                // (checked before every panel); a Stop mid-survey ends the start here,
                // before any planning — no race starts after the user cancelled.
                runBlocking {
                    withTimeoutOrNull(60_000) {
                        runCatching { ArenaUpdateCheck.refresh(ctx, account) { cancelled } }
                    }
                }
                if (cancelled) {
                    answer(result, mapOf("accepted" to false, "cancelled" to true))
                    return@execute
                }
                val preps = ArenaEngine.plan(ctx, account)
                ArenaEngine.start(ctx, account, mode, preps)
                answer(result, mapOf("accepted" to true))
            } catch (e: Exception) {
                answerError(result, "bad_args", e.message ?: "Could not start the race.")
            }
        }
    }

    // ── arenaRefresh ────────────────────────────────────────────────────────────────

    /**
     * Build 2183 (W-REVIEWFIX L-4): the staleness survey on demand — the donor refreshes
     * when the race screen opens, so Dart calls this on page open (and before the prep
     * confirm when the open-time survey has not landed). Bounded 60 s, on the io
     * executor, cancellable via `arenaStop` like the arenaStart survey (L-5). Answers
     * the last snapshot's rows (`storeId` → behind) — empty when no survey has run yet
     * or nothing is behind. Never throws for a survey failure: the snapshot simply
     * stays as it was.
     */
    @Suppress("UNCHECKED_CAST")
    private fun arenaRefresh(call: MethodCall, result: MethodChannel.Result) {
        val ctx = appContext ?: run { answerError(result, "detached", "Plugin is detached."); return }
        val args = call.arguments as? Map<String, Any?> ?: run {
            answerError(result, "bad_args", "arenaRefresh needs a map of args."); return
        }
        val accountMap = args["account"] as? Map<String, Any?> ?: run {
            answerError(result, "bad_args", "arenaRefresh needs an account map."); return
        }
        val account = runCatching { accountFromMap(accountMap) }.getOrElse {
            answerError(result, "bad_args", it.message ?: "bad account."); return
        }
        currentAccount = account
        cancelled = false
        io.execute {
            runBlocking {
                withTimeoutOrNull(60_000) {
                    runCatching { ArenaUpdateCheck.refresh(ctx, account) { cancelled } }
                }
            }
            val rows = ArenaUpdateCheck.rows(account.accountId)
            answer(
                result,
                mapOf(
                    "rows" to rows.map { mapOf("storeId" to it.storeId, "behind" to it.behind) },
                ),
            )
        }
    }

    // ── arenaState ────────────────────────────────────────────────────────────────

    @Suppress("UNCHECKED_CAST")
    private fun stateMap(): Map<String, Any?> {
        val s = lastState
        val lanes = s.lanes.map { lane ->
            val entry = lane.entry.toJson()
            // Donor Entry has no `wb`; Dart's ArenaEntry.fromJson reads it
            // (default false). Stamped from the panels arg (Dart's fetch
            // sets it via panelHttpIsBrokenWorker = HTTP 500) plus any
            // Kotlin-side 500 seen while fetching for that panel.
            entry.put("wb", workerBrokenByPanel[lane.panelId] == true)
            mapOf(
                "id" to lane.panelId,
                "name" to lane.name,
                "lane" to lane.lane.name.lowercase(),
                "note" to lane.note,
                "entry" to jsonToMap(entry),
            )
        }
        val session = s.session?.toJson()?.let { jsonToMap(it) }
        val (fv4, fv6) = ArenaEngine.lastFamilyVerdict ?: (null to null)
        return mapOf(
            "running" to s.running,
            "phase" to s.phase.name.lowercase(),
            "progress" to s.progress.toDouble(),
            "cleanIp" to s.cleanIp?.ip,
            "cleanNote" to s.cleanNote,
            "error" to s.error,
            "cancelled" to cancelled,
            "familyV4" to fv4,
            "familyV6" to fv6,
            "lanes" to lanes,
            "session" to session,
            "account" to currentAccount?.let { accountToMap(it) },
        )
    }

    // ── arenaDeploy ───────────────────────────────────────────────────────────────

    @Suppress("UNCHECKED_CAST")
    private fun arenaDeploy(call: MethodCall, result: MethodChannel.Result) {
        val ctx = appContext ?: run { answerError(result, "detached", "Plugin is detached."); return }
        val args = call.arguments as? Map<String, Any?> ?: run {
            answerError(result, "bad_args", "arenaDeploy needs a map of args."); return
        }
        val code = args["panel"] as? String ?: run {
            answerError(result, "bad_args", "arenaDeploy needs a panel code."); return
        }
        val accountMap = args["account"] as? Map<String, Any?> ?: run {
            answerError(result, "bad_args", "arenaDeploy needs an account map."); return
        }
        val socksPort = (args["socksPort"] as? Number)?.toInt() ?: 0
        if (socksPort > 0) {
            CfTunnel.bindForTest {
                Proxy(Proxy.Type.SOCKS, InetSocketAddress("127.0.0.1", socksPort))
            }
        } else {
            CfTunnel.bind(ctx)
        }
        val account = accountFromMap(accountMap)
        currentAccount = account
        // B2180: deployPanel is suspend (CloudManager deployers) — run it on
        // the plugin scope (Dispatchers.IO), not the plain io executor.
        scope.launch {
            val (ok, message) = try {
                deployPanel(ctx, code, account)
            } catch (e: Exception) {
                false to (e.message ?: e.toString())
            }
            val out = mapOf(
                "ok" to ok,
                "message" to message,
                "account" to accountToMap(account),
            )
            answer(result, out)
        }
    }

    /**
     * The FULL deployer per panel (build2180-copy-log.md §9) — never the
     * gateway-connect install: a panel that is not a full panel yet is
     * deployed as a full panel here, so the copied deploy can cure an
     * out-of-band upload (MLM D1 binding, Nahan stale script) by
     * re-uploading WITH the bindings. Post-conditions mirror
     * ArenaPanels.<panel>.install.
     */
    private suspend fun deployPanel(ctx: Context, code: String, account: CloudAccount): Pair<Boolean, String> {
        return when (code) {
            "BPB" -> {
                val (ok, msg) = CloudManager(ctx).deployWorker(account) { _, _ -> }
                if (ok) account.status = "DEPLOYED"
                ok to msg
            }
            "EDG" -> {
                val (ok, msg) = CloudManager(ctx).deployEdgWorker(account) { _, _ -> }
                if (ok) account.edgStatus = "DEPLOYED"
                ok to msg
            }
            "NHN" -> NahanDeployer(ctx).deployNahan(account) { _, _ -> }
            "MLM" -> {
                // Studio-managed MLM is NOT refused here (unlike Dart's
                // _defaultRedeploy): MlmDeployer delegates to
                // StudioDeployer.install for a studio-managed account.
                val (ok, msg) = MlmDeployer(ctx).deployMlm(account) { _, _ -> }
                if (ok) account.mlmStatus = "DEPLOYED"
                ok to msg
            }
            "SPD" -> SpiderPanel.deploy(ctx, account) { _ -> }.fold(
                onSuccess = { true to "Spider deployed." },
                onFailure = { false to (it.message ?: it.toString()) },
            )
            "NTR" -> NetraPanel.deploy(ctx, account) { _ -> }.fold(
                onSuccess = { true to "Netra deployed." },
                onFailure = { false to (it.message ?: it.toString()) },
            )
            "GZG" -> GozargahPanel.deploy(ctx, account) { _ -> }.fold(
                onSuccess = { true to "Gozargah deployed." },
                onFailure = { false to (it.message ?: it.toString()) },
            )
            "NVA" -> NovaPanel.deploy(ctx, account) { _ -> }.fold(
                onSuccess = { true to "Nova deployed." },
                onFailure = { false to (it.message ?: it.toString()) },
            )
            else -> false to "This panel cannot be redeployed from here."
        }
    }

    // ── account mapping ───────────────────────────────────────────────────────────

    /** Dart `CloudAccount.toJson` (donor fields) → Kotlin `CloudAccount`. */
    private fun accountFromMap(m: Map<String, Any?>): CloudAccount {
        fun s(k: String): String? = (m[k] as? String)?.takeIf { it.isNotEmpty() }
        fun str(k: String, def: String = ""): String = m[k] as? String ?: def
        fun n(k: String): Int = (m[k] as? Number)?.toInt() ?: 0
        fun b(k: String): Boolean = m[k] as? Boolean ?: false
        return CloudAccount(
            id = str("id"),
            token = str("token"),
            email = str("email"),
            name = str("name"),
            accountId = str("accountId"),
            status = str("status", "active"),
            addedAt = str("addedAt"),
            authScheme = s("authScheme"),
            workerUrl = s("workerUrl"),
            uuid = s("uuid"),
            trPass = s("trPass"),
            subPath = s("subPath"),
            kvNamespaceId = s("kvNamespaceId"),
            edgWorkerUrl = s("edgWorkerUrl"),
            edgUuid = s("edgUuid"),
            edgAdminPass = s("edgAdminPass"),
            edgKvNamespaceId = s("edgKvNamespaceId"),
            edgStatus = str("edgStatus", "idle"),
            nahanWorkerUrl = s("nahanWorkerUrl"),
            nahanDbId = s("nahanDbId"),
            nahanApiRoute = str("nahanApiRoute", "sync"),
            nahanMasterKey = s("nahanMasterKey"),
            nahanStatus = str("nahanStatus", "idle"),
            mlmWorkerUrl = s("mlmWorkerUrl"),
            mlmDbId = s("mlmDbId"),
            mlmAdminPassword = s("mlmAdminPassword"),
            mlmStatus = str("mlmStatus", "idle"),
            bpbVersion = n("bpbVersion"),
            edgVersion = n("edgVersion"),
            nahanVersion = n("nahanVersion"),
            mlmVersion = n("mlmVersion"),
            studioApiRoute = s("studioApiRoute"),
            studioKeyId = s("studioKeyId"),
            studioApiSecret = s("studioApiSecret"),
            studioKeyLabel = s("studioKeyLabel"),
            studioAdopted = b("studioAdopted"),
            studioDoTag = s("studioDoTag"),
            studioStatus = str("studioStatus", "idle"),
            studioVersion = n("studioVersion"),
            dnsVersion = n("dnsVersion"),
            relayVersion = n("relayVersion"),
            poolVersion = n("poolVersion"),
            dnsWorkerUrl = s("dnsWorkerUrl"),
            dnsKvNamespaceId = s("dnsKvNamespaceId"),
            dnsStatus = str("dnsStatus", "idle"),
            relayWorkerUrl = s("relayWorkerUrl"),
            relayStatus = str("relayStatus", "idle"),
            poolWorkerUrl = s("poolWorkerUrl"),
            poolDbId = s("poolDbId"),
            poolKvId = s("poolKvId"),
            poolStatus = str("poolStatus", "idle"),
            geminiExitUrl = s("geminiExitWorkerUrl"),
            geminiExitId = s("geminiExitId"),
            geminiExitPath = s("geminiExitPath"),
            geminiExitDoTag = s("geminiExitDoTag"),
            geminiExitVersion = n("geminiExitVersion"),
            geminiExitStatus = str("geminiExitStatus", "idle"),
            gstRelayWorkerUrl = s("gstRelayWorkerUrl"),
            gstRelayStatus = str("gstRelayStatus", "idle"),
            isEmailVerified = b("isEmailVerified"),
            hasSubdomain = b("hasSubdomain"),
        )
    }

    /**
     * Kotlin `CloudAccount` → Dart map for the merge (Dart `copyWith` +
     * persist). OMITS `token`, `email` and `studioApiSecret` — Dart already
     * holds them; Kotlin never echoes a secret back across the channel.
     */
    private fun accountToMap(a: CloudAccount): Map<String, Any?> = mapOf(
        "id" to a.id,
        "name" to a.name,
        "accountId" to a.accountId,
        "status" to a.status,
        "addedAt" to a.addedAt,
        "authScheme" to a.authScheme,
        "workerUrl" to a.workerUrl,
        "uuid" to a.uuid,
        "trPass" to a.trPass,
        "subPath" to a.subPath,
        "kvNamespaceId" to a.kvNamespaceId,
        "edgWorkerUrl" to a.edgWorkerUrl,
        "edgUuid" to a.edgUuid,
        "edgAdminPass" to a.edgAdminPass,
        "edgKvNamespaceId" to a.edgKvNamespaceId,
        "edgStatus" to a.edgStatus,
        "nahanWorkerUrl" to a.nahanWorkerUrl,
        "nahanDbId" to a.nahanDbId,
        "nahanApiRoute" to a.nahanApiRoute,
        "nahanMasterKey" to a.nahanMasterKey,
        "nahanStatus" to a.nahanStatus,
        "mlmWorkerUrl" to a.mlmWorkerUrl,
        "mlmDbId" to a.mlmDbId,
        "mlmAdminPassword" to a.mlmAdminPassword,
        "mlmStatus" to a.mlmStatus,
        "bpbVersion" to a.bpbVersion,
        "edgVersion" to a.edgVersion,
        "nahanVersion" to a.nahanVersion,
        "mlmVersion" to a.mlmVersion,
        "studioApiRoute" to a.studioApiRoute,
        "studioKeyId" to a.studioKeyId,
        "studioKeyLabel" to a.studioKeyLabel,
        "studioAdopted" to a.studioAdopted,
        "studioDoTag" to a.studioDoTag,
        "studioStatus" to a.studioStatus,
        "studioVersion" to a.studioVersion,
        "dnsVersion" to a.dnsVersion,
        "relayVersion" to a.relayVersion,
        "poolVersion" to a.poolVersion,
        "dnsWorkerUrl" to a.dnsWorkerUrl,
        "dnsKvNamespaceId" to a.dnsKvNamespaceId,
        "dnsStatus" to a.dnsStatus,
        "relayWorkerUrl" to a.relayWorkerUrl,
        "relayStatus" to a.relayStatus,
        "poolWorkerUrl" to a.poolWorkerUrl,
        "poolDbId" to a.poolDbId,
        "poolKvId" to a.poolKvId,
        "poolStatus" to a.poolStatus,
        "geminiExitWorkerUrl" to a.geminiExitUrl,
        "geminiExitId" to a.geminiExitId,
        "geminiExitPath" to a.geminiExitPath,
        "geminiExitDoTag" to a.geminiExitDoTag,
        "geminiExitVersion" to a.geminiExitVersion,
        "geminiExitStatus" to a.geminiExitStatus,
        "gstRelayWorkerUrl" to a.gstRelayWorkerUrl,
        "gstRelayStatus" to a.gstRelayStatus,
        "isEmailVerified" to a.isEmailVerified,
        "hasSubdomain" to a.hasSubdomain,
    )

    private fun jsonToMap(o: JSONObject): Map<String, Any?> {
        val out = LinkedHashMap<String, Any?>()
        val keys = o.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            out[k] = when (val v = o.opt(k)) {
                is JSONObject -> jsonToMap(v)
                is JSONArray -> (0 until v.length()).map { jsonValue(v.opt(it)) }
                JSONObject.NULL -> null
                else -> v
            }
        }
        return out
    }

    private fun jsonValue(v: Any?): Any? = when (v) {
        is JSONObject -> jsonToMap(v)
        is JSONArray -> (0 until v.length()).map { jsonValue(v.opt(it)) }
        JSONObject.NULL -> null
        else -> v
    }

    // ── measurer (XrayTester-backed) ─────────────────────────────────────────────

    /**
     * The measurement re-wire (build2180-copy-log.md §3): donor
     * `CombineEngine.measureUri` / `ArenaEngine.speed()` /
     * `VlessXrayInjector` (libv2ray AAR, not copyable) → Ember's in-process
     * `XrayTester`, on the test configs Dart built per candidate URI.
     *
     * The race measures REWRITTEN URIs too (every racing config is rewritten
     * onto the clean IP by `ArenaCleanIp.onto`, and the speed funnel rewrites
     * the sample onto each candidate IP). A rewritten URI has no handed test
     * config of its own, so [resolve] matches it by SHAPE: the handed URI
     * whose parsed config equals it in every field except `address` and
     * `name` (VpnConfig is a data class — equality is field equality), then
     * swaps the outbound address in that config's JSON to the rewritten
     * address (`vnext[].address` / `servers[].address` — the only two
     * shapes the builder emits). An unresolvable URI measures 0 / null:
     * the lane fails honestly, never on a fabricated number.
     */
    private inner class XrayTesterMeasurer(
        private val ctx: Context,
        private val configsByUri: Map<String, String>,
    ) : CombineEngine.ArenaMeasurer {

        override fun measure(uri: String, timeoutMs: Long): Long {
            val json = resolve(uri)?.let { CombineEngine.speedtestConfig(it) } ?: return 0L
            val r = runCatching {
                XrayTester.measureDelayEx(ctx, json, rounds = 1, budgetMs = timeoutMs, timeoutMs = timeoutMs.toInt())
            }.getOrNull() ?: return 0L
            return (r["ms"] as? Number)?.toLong()?.takeIf { it > 0 } ?: 0L
        }

        override fun reach(uri: String): Long {
            val json = resolve(uri)?.let { CombineEngine.speedtestConfig(it) } ?: return 0L
            val r = runCatching {
                XrayTester.serviceCheck(ctx, json, listOf("www.cloudflare.com"))
            }.getOrNull() ?: return 0L
            @Suppress("UNCHECKED_CAST")
            val results = r["results"] as? Map<String, Any?> ?: return 0L
            @Suppress("UNCHECKED_CAST")
            val first = results["www.cloudflare.com"] as? Map<String, Any?> ?: return 0L
            return (first["ms"] as? Number)?.toLong()?.takeIf { it > 0 } ?: 0L
        }

        override fun speed(uri: String): Double? {
            val json = resolve(uri) ?: return null
            val bytesPerSec = runCatching { XrayTester.speedTest(ctx, json, seconds = 8) }.getOrNull() ?: return null
            return if (bytesPerSec > 0) bytesPerSec * 8.0 / 1e6 else null
        }

        override fun testConfig(uri: String): String? = resolve(uri)

        /** Full test-config JSON for [uri], or null when nothing matches. */
        private fun resolve(uri: String): String? {
            configsByUri[uri]?.let { return it }
            val wanted = VpnConfig.parseUri(uri) ?: return null
            val shape = wanted.copy(address = "", name = "", rawUri = "")
            for ((handedUri, json) in configsByUri) {
                val handed = VpnConfig.parseUri(handedUri) ?: continue
                if (handed.copy(address = "", name = "", rawUri = "") != shape) continue
                return swapOutboundAddress(json, wanted.address)
            }
            return null
        }

        /** Rewrite the proxy outbound's server address inside a test config. */
        private fun swapOutboundAddress(json: String, address: String): String {
            if (address.isBlank()) return json
            return try {
                val root = JSONObject(json)
                val outbounds = root.optJSONArray("outbounds") ?: return json
                for (i in 0 until outbounds.length()) {
                    val ob = outbounds.optJSONObject(i) ?: continue
                    if (ob.optString("tag") != "proxy") continue
                    val settings = ob.optJSONObject("settings") ?: continue
                    val vnext = settings.optJSONArray("vnext")
                    if (vnext != null) {
                        for (j in 0 until vnext.length()) {
                            vnext.optJSONObject(j)?.put("address", address)
                        }
                    }
                    val servers = settings.optJSONArray("servers")
                    if (servers != null) {
                        for (j in 0 until servers.length()) {
                            servers.optJSONObject(j)?.put("address", address)
                        }
                    }
                }
                root.toString()
            } catch (_: Exception) {
                json
            }
        }
    }
}
