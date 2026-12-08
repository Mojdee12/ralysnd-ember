package com.ralysnd.ember

import android.content.Context
import android.os.Handler
import android.os.Looper
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.util.concurrent.Executors

/**
 * Build 2175 — Warp country list + real per-country ping (NAT64).
 *
 * Flutter plugin on channel `com.ralysnd.ember/warp-country`, owning the
 * ported donor logic: [WarpCountryExits] (the 19-gateway / 9-country
 * catalogue, selection + probe stores in SharedPreferences "nat64_exit")
 * and [WarpCountryProbe] (the real per-country ping through isolated
 * AetherSlot lanes). Donor: Ralysnd (MLM), GPL-3.0 — credited in
 * Settings → Info → Open Source Licenses.
 *
 * Registration is MANUAL in MainActivity.configureFlutterEngine (owner
 * amendment (b)): `flutter pub get` does NOT auto-register an app-local
 * plugin under Flutter 3.47.7 (the `isPlugin` early return in the tool;
 * see build2175-progress.md, bridge gate). Do NOT re-add a `flutter:
 * plugin:` block to pubspec.yaml — it reclassifies the app itself as a
 * plugin project and the tool then skips the whole plugin-list refresh.
 *
 * Threading: method calls arrive on the platform thread. Everything
 * that touches the network or the probe runs on one background thread
 * and answers back on the main thread (`MethodChannel.Result` is
 * answered exactly once, on the main thread). `startPing` returns when
 * the run finishes; the page polls `getProbes` for progress meanwhile.
 * F-1: `hasIpv6Route` (via public `AetherFamily.hasIpv6RouteCached()`)
 * and `reportOutcome` (failure counting, `fail_<key>`) are implemented
 * — the Dart client already calls both.
 *
 * Build 2175 (components 2/6): the same channel also carries the
 * Cloudflare front legs — `frontExchange` (WarpApiFront, the
 * camouflaged WARP-API route), `cloudflareRequest` (WorkerRoute, the
 * healthy-first route for the app's own Cloudflare calls) and
 * `workerRouteReport`. Those run on a separate cached pool (`net`):
 * a front exchange may take the full 45 s deadline, and it must not
 * stall the single-thread probe executor. No new MainActivity edit:
 * this plugin is already registered (amendment (b)).
 */
class WarpCountryPlugin : FlutterPlugin, MethodChannel.MethodCallHandler {

    private var channel: MethodChannel? = null
    private var probe: WarpCountryProbe? = null
    private var appContext: Context? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor { r ->
        Thread(r, "warp-country-plugin").apply { isDaemon = true }
    }
    // Build 2175 (components 2/6): the Cloudflare front legs run
    // here, not on `io` — a front exchange may take the full 45 s
    // deadline, and it must not stall the probe executor.
    private val net = Executors.newCachedThreadPool { r ->
        Thread(r, "warp-country-net").apply { isDaemon = true }
    }

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        val context = binding.applicationContext
        appContext = context
        CfEdge.init(context)
        WorkerRoute.init(context)
        probe = WarpCountryProbe(context)
        // Reap any probe-slot orphan cores left by a previous process
        // (AetherCore.stopAll covers only the two live slots).
        probe?.reapOrphans()
        channel = MethodChannel(binding.binaryMessenger, CHANNEL).apply {
            setMethodCallHandler(this@WarpCountryPlugin)
        }
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        channel?.setMethodCallHandler(null)
        channel = null
        // Stop all probe lanes: the probe slots are ours alone, no live
        // slot is ever touched (AetherCore.stopAll covers only cfwarp /
        // masque, so this is the only place the lanes stop).
        probe?.stopAll()
        probe = null
        appContext = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        val ctx = appContext
        val p = probe
        if (ctx == null || p == null) {
            result.error("detached", "WarpCountryPlugin is not attached", null)
            return
        }
        // `startPing` answers from the probe's own completion callback,
        // not from this thread — it must not go through the shared
        // one-shot answer below.
        if (call.method == "startPing") {
            val country = call.argument<String>("country")
            val noize = call.argument<String>("noize").orEmpty()
            val keepalive = call.argument<Int>("keepalive") ?: 25
            p.start(country, noize, keepalive) { err ->
                mainHandler.post {
                    if (err != null) result.error(err, null, null)
                    else result.success(WarpCountryExits.probesMap(ctx))
                }
            }
            return
        }
        // Build 2175 (components 2/6): the Cloudflare front legs —
        // blocking network calls with their own deadlines, on the
        // cached pool so they never stall the probe executor.
        if (call.method == "frontExchange" || call.method == "cloudflareRequest") {
            net.execute {
                val answer: Answer = try {
                    when (call.method) {
                        "frontExchange" -> {
                            val method = call.argument<String>("method").orEmpty()
                            val path = call.argument<String>("path").orEmpty()
                            val headers = stringMap(call.argument<Any>("headers"))
                                .map { (k, v) -> k to v }
                            val body = call.argument<String>("bodyBase64")?.let {
                                android.util.Base64.decode(it, android.util.Base64.DEFAULT)
                            }
                            val a = WarpApiFront.exchange(method, path, headers, body)
                            Answer.Ok(
                                mapOf(
                                    "status" to a.status,
                                    "body" to a.body,
                                    "route" to a.route,
                                ),
                            )
                        }
                        else -> {
                            val method = call.argument<String>("method").orEmpty()
                            val url = call.argument<String>("url").orEmpty()
                            val headers = stringMap(call.argument<Any>("headers"))
                            val body = call.argument<String>("bodyBase64")?.let {
                                android.util.Base64.decode(it, android.util.Base64.DEFAULT)
                            }
                            val timeoutMs = call.argument<Int>("timeoutMs") ?: 30_000
                            val a = WorkerRoute.request(method, url, headers, body, timeoutMs)
                            Answer.Ok(
                                mapOf(
                                    "status" to a.status,
                                    "body" to a.body,
                                    "route" to a.route,
                                ),
                            )
                        }
                    }
                } catch (e: Exception) {
                    Answer.Err(e.message ?: e.javaClass.simpleName)
                }
                mainHandler.post {
                    when (answer) {
                        is Answer.Ok -> result.success(answer.value)
                        is Answer.Err -> result.error(answer.message, null, null)
                        Answer.NotImplemented -> result.notImplemented()
                    }
                }
            }
            return
        }
        if (call.method == "workerRouteReport") {
            val host = call.argument<String>("host").orEmpty()
            result.success(WorkerRoute.report(host) ?: WorkerRoute.latestReport())
            return
        }
        io.execute {
            val answer: Answer = try {
                when (call.method) {
                    // The daily fetched-list refresh happens when the
                    // country page is opened (donor `refreshIfStale`
                    // semantics) — off the main thread: it fetches.
                    "getCountries" -> {
                        WarpCountryExits.refreshIfStale(ctx)
                        Answer.Ok(WarpCountryExits.countries(ctx))
                    }
                    // Blank country = every gateway (the Dart
                    // `applyCountryToWarp` fastest path asks for "").
                    "getGateways" -> {
                        val country = call.argument<String>("country").orEmpty()
                        val list = if (country.isBlank()) {
                            WarpCountryExits.gateways(ctx)
                        } else {
                            WarpCountryExits.gatewaysOf(ctx, country)
                        }
                        Answer.Ok(list.map { it.toMap() })
                    }
                    "getProbes" -> Answer.Ok(WarpCountryExits.probesMap(ctx))
                    "cancelPing" -> {
                        p.cancel()
                        Answer.Ok(null)
                    }
                    "getSelection" -> Answer.Ok(WarpCountryExits.selection(ctx))
                    "setSelection" -> {
                        WarpCountryExits.setSelection(
                            ctx,
                            call.argument<String>("selection").orEmpty(),
                        )
                        Answer.Ok(null)
                    }
                    "resolveEndpoint" -> {
                        val country = call.argument<String>("country")
                        val fastest = call.argument<Boolean>("fastest") == true
                        val proto = call.argument<String>("proto") ?: "wg"
                        val selection = when {
                            fastest -> WarpCountryExits.FASTEST
                            !country.isNullOrBlank() -> country
                            else -> WarpCountryExits.selection(ctx)
                        }
                        Answer.Ok(
                            WarpCountryExits.pick(ctx, selection, WarpCountryExits.protoOf(proto)),
                        )
                    }
                    "hasIpv6Route" -> Answer.Ok(AetherFamily.hasIpv6RouteCached())
                    "reportOutcome" -> {
                        WarpCountryExits.reportOutcome(
                            ctx,
                            call.argument<String>("endpoint"),
                            call.argument<Boolean>("ok") == true,
                        )
                        Answer.Ok(null)
                    }
                    else -> Answer.NotImplemented
                }
            } catch (e: Exception) {
                Answer.Err(e.message ?: e.javaClass.simpleName)
            }
            mainHandler.post {
                when (answer) {
                    is Answer.Ok -> result.success(answer.value)
                    is Answer.Err -> result.error(answer.message, null, null)
                    Answer.NotImplemented -> result.notImplemented()
                }
            }
        }
    }

    /** A method-call map argument as string→string (headers); anything else reads as empty. */
    private fun stringMap(value: Any?): Map<String, String> {
        val map = value as? Map<*, *> ?: return emptyMap()
        return map.entries.mapNotNull { (k, v) ->
            val key = k?.toString() ?: return@mapNotNull null
            key to (v?.toString().orEmpty())
        }.toMap()
    }

    private sealed interface Answer {
        data class Ok(val value: Any?) : Answer
        data class Err(val message: String) : Answer
        data object NotImplemented : Answer
    }

    companion object {
        const val CHANNEL = "com.ralysnd.ember/warp-country"
    }
}
