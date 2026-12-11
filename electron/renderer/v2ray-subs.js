'use strict';
/* BUILD 2060 (engine-2060-v2ray) — V2Ray subscriptions, renderer side.
 *
 * This is the rewritten V2Ray subscription layer. The v2059 integration
 * shipped zero subscriptions (the built-in DarkPX/Ermao lists were
 * absent from the artifact) and only a global sweep control; this module
 * replaces both with the approved subs2 content:
 *   - built-in DarkPX + Ermao, baked in via EmberProfiles
 *     (BUILTIN_SUBSCRIPTIONS) — they ship in the artifact, they can
 *     never be deleted or renamed, and the regression-lock test fails
 *     the build if they go missing again;
 *   - per-subscription Ping: each subscription's configs are measured
 *     one by one through a throwaway core instance running the
 *     profile's own config on a scratch SOCKS port, with a real HTTP
 *     fetch through it (the src2 xray_platform.dart measureDelayEx
 *     shape). There is deliberately NO sweep control here: the approved
 *     subs2 sample carries none, and a global sweep is what hid the
 *     per-subscription failures on Android (only the global test ran
 *     on device).
 *   - subscription picker (All subscriptions / DarkPX / Ermao / …) +
 *     UPDATE per subscription and for all lists.
 *
 * Two host paths, in order — the first that exists wins, and a real
 * measurement failure is NEVER hidden by falling through to the other:
 *   (a) the direct v2ray.* verbs (host/integration.js v2ray family →
 *       host/v2ray-manager.js). The renderer svc() cases are wired in
 *       controllers.js; the /api/v2ray/* routes in host/http-api.js are
 *       a coordinator step (shared file). Until those routes land, the
 *       call answers HTTP 404 and the module uses (b).
 *   (b) the throwaway-core path over the EXISTING proc.* verbs only:
 *       proc.start (xray/sing-box key) + feed the ready-built config
 *       over stdin + wait for the scratch SOCKS port + a real fetch
 *       through it via /api/net/speed-test (the host measures the
 *       through-tunnel fetch time) + proc.stop in a finally.
 *   (c) a plain TCP connect to the server is used ONLY when the core
 *       itself cannot start (missing binary) — real latency, but NOT
 *       through the tunnel, and the result says so (viaTunnel: false).
 * A tunnel fetch that fails is reported with the real error text; a
 * number is never invented.
 *
 * Wiring (coordinator step — the shared files): index.html already
 * loads this file before app.js; app.js needs exactly two things to
 * light it up (recorded verbatim in build2060-v2ray-log.md §Integration):
 *   (1) the V2Ray/servers templates render subscriptionGroups() rows
 *       with per-group Ping + picker + UPDATE;
 *   (2) the connect path reads the selected profile from
 *       visibleProfiles() when the picker has a selection.
 * Until then this module is fully usable from the console and from the
 * stub test: every function below is exercised in
 * electron/tools/v2ray2060-stub-test.cjs with stubbed host verbs.
 *
 * Persistence: the user-list registry lives in localStorage under
 * EMBER_V2RAY_SUBS_KEY (built-ins are code, not storage). Fetched
 * profiles live in memory on this module AND are handed to the app
 * store by the coordinator wiring (app.js owns store.profiles); the
 * module keeps its own member map so the subscription groups render
 * even before that wiring lands. Per-profile delay results are written
 * back onto the profile objects (lastPingMs / failStreak / quarantined
 * / lastPingError / viaTunnel), the same fields profiles.js
 * normalizeProfile backfills.
 *
 * Leaves-behind: none. A ping run spawns one throwaway core per
 * profile and the host kills each child before the verb resolves (or
 * proc.stop runs in the finally); stopping mid-run kills the
 * in-flight child the same way. No firewall rule, no service, no
 * tunnel, no auto-connect. */

(function () {
  var P = window.EmberProfiles || null;
  var CTRLS = window.EmberControllers || null;

  var SUBS_KEY = 'ember.v2ray.subscriptions.v1';
  var PICKER_KEY = 'ember.v2ray.picker.v1';
  var DELAY_TEST_URL = 'https://www.google.com/generate_204';
  var PING_PROC_NAME = 'v2ray-ping';
  var SCRATCH_PORT_BASE = 10900;
  var scratchCounter = 0;

  var userSubs = [];          // [{id, name, url, builtin:false}]
  var members = {};           // subId -> { profiles: [], updatedAt: ms|null, error: string|null }
  var picker = 'all';         // 'all' or a sub id
  var stopRequested = false;
  var pingInFlight = null;    // subId currently being measured, or null
  /* BUILD 2062 (B-4): a per-subscription ping run is CAPPED — at most
   * PING_CAP profiles and PING_BUDGET_MS of wall time. DarkPX carries
   * ~5,215 configs; an uncapped sequential run is hours of throwaway
   * xray spawns and an unusable Ping button. Order is fastest-known
   * first (measured ms ascending), then untested in list order, so a
   * capped run still finds the subscription's best configs. The
   * result reports capped/total/stopped so the UI can say exactly
   * how much of the subscription was measured. */
  var PING_CAP = 50;
  var PING_BUDGET_MS = 5 * 60 * 1000;

  function now() { return Date.now(); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function newSubId() { return 'sub-' + now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }

  function svc(method, params) {
    if (!CTRLS || typeof CTRLS.svc !== 'function') throw new Error('v2ray subscriptions: the host call surface is not loaded');
    return CTRLS.svc(method, params);
  }
  function apiPost(path, body) {
    if (!CTRLS || typeof CTRLS.apiPost !== 'function') throw new Error('v2ray subscriptions: the host API surface is not loaded');
    return CTRLS.apiPost(path, body);
  }
  /* A missing-route signal (the /api/v2ray/* routes are a coordinator
   * step and may not exist yet): ONLY these fall through to the
   * throwaway-core path. Any other error is a real failure and is
   * reported, never masked. */
  function isMissingRouteError(e) {
    var m = String((e && e.message) || e);
    return /Unknown service method|HTTP 404|HTTP 405|Cannot POST|not found/i.test(m);
  }

  /* BUILD 2062 (B-3): subscription URLs may carry tokens, so they
   * live in the DPAPI vault under 'suburl:<id>' and NOT in
   * localStorage. The registry keeps {id, name, vaulted:true}; the
   * URL itself is held in memory only for the session. Legacy
   * registry entries that still carry a url inline are migrated on
   * load (vaulted, then stripped from the registry once the vault
   * write confirms — a failed vault write keeps the legacy entry
   * untouched, never loses the URL). All vault access is guarded:
   * a host surface without apiPut/apiGet (e.g. the stub test)
   * simply keeps the legacy behaviour. */
  function vaultGet(key) {
    if (!CTRLS || typeof CTRLS.apiGet !== 'function') return Promise.resolve(null);
    return Promise.resolve().then(function () { return CTRLS.apiGet('/api/secrets/' + encodeURIComponent(key)); }).catch(function () { return null; });
  }
  function vaultPut(key, value) {
    if (!CTRLS || typeof CTRLS.apiPut !== 'function') return Promise.resolve(false);
    return Promise.resolve().then(function () { return CTRLS.apiPut('/api/secrets/' + encodeURIComponent(key), { value: value }); }).then(function () { return true; }).catch(function () { return false; });
  }
  function vaultDelete(key) {
    if (!CTRLS || typeof CTRLS.apiDelete !== 'function') return Promise.resolve(false);
    return Promise.resolve().then(function () { return CTRLS.apiDelete('/api/secrets/' + encodeURIComponent(key)); }).then(function () { return true; }).catch(function () { return false; });
  }
  /* BUILD 2063 (NEW-1 sibling): a subscription NAME must never be
   * its URL — the URL is a credential and the name persists in the
   * localStorage registry. URL-shaped names become the host. */
  function safeSubName(name, url) {
    var n = String(name || '').trim();
    var candidate = /^https?:\/\//i.test(n) ? n : (n ? '' : String(url || ''));
    if (!candidate) return n || 'Subscription';
    try { return new URL(candidate).hostname || 'Subscription'; }
    catch (e) { return 'Subscription'; }
  }
  function subscriptionUrl(sub) {
    if (!sub) return Promise.resolve('');
    if (typeof sub.url === 'string' && sub.url) return Promise.resolve(sub.url);
    return vaultGet('suburl:' + String(sub.id || '')).then(function (v) { return (typeof v === 'string' && v) ? v : ''; });
  }
  function loadRegistry() {
    userSubs = [];
    try {
      var raw = window.localStorage.getItem(SUBS_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) {
        userSubs = arr.filter(function (s) {
          return s && !s.builtin && (s.vaulted === true ||
            (typeof s.url === 'string' && /^https?:\/\//i.test(s.url)));
        }).map(function (s) {
          return s.vaulted === true
            ? { id: String(s.id || newSubId()), name: safeSubName(s.name || s.id || 'Subscription', ''), vaulted: true, builtin: false }
            : { id: String(s.id || newSubId()), name: safeSubName(s.name || '', s.url), url: s.url, builtin: false };
        });
      }
    } catch (e) { userSubs = []; }
    try {
      var pk = window.localStorage.getItem(PICKER_KEY);
      if (pk) picker = pk;
    } catch (e) { /* picker stays 'all' */ }
  }
  function saveRegistry() {
    try { window.localStorage.setItem(SUBS_KEY, JSON.stringify(userSubs)); } catch (e) { /* storage unavailable: registry stays in memory */ }
  }
  function savePicker() {
    try { window.localStorage.setItem(PICKER_KEY, picker); } catch (e) { /* ignore */ }
  }

  function allSubscriptions() {
    var builtins = P ? P.getBuiltinSubscriptions() : [];
    return builtins.concat(userSubs.map(function (s) { return { id: s.id, name: s.name, url: s.url, vaulted: !!s.vaulted, builtin: false }; }));
  }
  function findSubscription(id) {
    var all = allSubscriptions();
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    return null;
  }

  async function addSubscription(name, url) {
    var u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) throw new Error('Subscription URL must start with http(s)://');
    /* BUILD 2062 FIX (scan M-3): the duplicate check must see
     * VAULTED urls too. After a reload a vaulted sub carries no
     * in-memory url (loadRegistry strips it), so the old
     * in-memory-only check let the same URL be re-added every
     * time. Resolve each vaulted entry from the vault before
     * comparing (async — the only caller in the tree is the
     * v2ray2060 stub test, updated to await). */
    var all = allSubscriptions();
    for (var i = 0; i < all.length; i++) {
      var s = all[i];
      var su = s.url || (s.vaulted ? await subscriptionUrl(s) : '');
      if (su === u) throw new Error('This subscription URL is already added');
    }
    var sub = { id: newSubId(), name: safeSubName(name || '', u).slice(0, 80), url: u, builtin: false };
    userSubs.push(sub);
    saveRegistry();
    /* Vault the URL, then strip it from the registry once the vault
     * confirms (B-3). The in-memory copy stays for this session. */
    vaultPut('suburl:' + sub.id, u).then(function (ok) {
      if (!ok) return;
      sub.vaulted = true;
      delete sub.url;
      saveRegistry();
    });
    return sub;
  }
  function removeSubscription(id) {
    if (P && P.isBuiltinSubscription(id)) throw new Error('A built-in subscription cannot be removed');
    var before = userSubs.length;
    userSubs = userSubs.filter(function (s) { return s.id !== id; });
    if (userSubs.length === before) throw new Error('No such subscription: ' + String(id));
    vaultDelete('suburl:' + String(id));
    delete members[id];
    if (picker === id) { picker = 'all'; savePicker(); }
    saveRegistry();
  }
  function renameSubscription(id, name) {
    if (P && P.isBuiltinSubscription(id)) throw new Error('A built-in subscription cannot be renamed');
    var sub = null;
    for (var i = 0; i < userSubs.length; i++) if (userSubs[i].id === id) sub = userSubs[i];
    if (!sub) throw new Error('No such subscription: ' + String(id));
    sub.name = String(name || sub.name).slice(0, 80);
    saveRegistry();
    return sub;
  }

  /* Fetch one subscription's body over the existing /api/net/fetch-text
   * endpoint (20 s timeout, redirect follow, 8 MB cap — the same
   * endpoint app.js already uses for subscription fetches). The
   * failure text is the real one. */
  /* BUILD 2062 (O-3): the fetch honours the subscription's pin +
   * fallback URL through the host verb when they are set; the plain
   * fetch-text path is used only when neither is set (a pin that
   * cannot be checked is a refusal, never a silent unpinned fetch). */
  function subscriptionFallbackUrl(sub) {
    if (!sub) return Promise.resolve('');
    if (typeof sub.fallbackUrl === 'string' && sub.fallbackUrl) return Promise.resolve(sub.fallbackUrl);
    return vaultGet('suburlfb:' + String(sub.id || '')).then(function (v) { return (typeof v === 'string' && v) ? v : ''; });
  }
  async function fetchBody(sub) {
    var url = await subscriptionUrl(sub);
    if (!url) throw new Error(sub.name + ': no subscription URL stored — add it again');
    var pin = (sub && sub.pin) || '';
    var fallbackUrl = await subscriptionFallbackUrl(sub);
    if (pin || fallbackUrl) {
      try {
        var vr = await svc('v2ray.fetchSubscription', { url: url, pin: pin, fallbackUrl: fallbackUrl, fallbackPin: (sub && sub.fallbackPin) || '' });
        var vtext = (vr && vr.text) || '';
        if (!vtext) throw new Error(sub.name + ': subscription fetch returned no text');
        return vtext;
      } catch (e) {
        if (!isMissingRouteError(e)) throw e;
        throw new Error(sub.name + ': certificate pin / fallback URL cannot be checked — the host fetch is not available in this build');
      }
    }
    var r = await apiPost('/api/net/fetch-text', { url: url });
    var text = (r && (r.text || r.body)) || '';
    if (!text) throw new Error(sub.name + ': subscription fetch returned no text');
    return text;
  }

  async function updateSubscription(id) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    var sub = findSubscription(id);
    if (!sub) throw new Error('No such subscription: ' + String(id));
    var body = await fetchBody(sub);
    var parsed = P.parseSubscriptionBody(body);
    var profiles = parsed.profiles.map(function (p) {
      p.subId = sub.id;
      p.group = sub.name;
      return p;
    });
    members[sub.id] = { profiles: profiles, updatedAt: now(), error: parsed.errors.length ? parsed.errors.join('; ') : null, totalLines: parsed.profiles.length + parsed.errors.length + (parsed.duplicates || 0), duplicates: parsed.duplicates || 0 };
    /* BUILD 2062 (H-10): the fetched body's byte size rides the
     * result — the Update button's progress callback reports it
     * ("DarkPX: 1.2 MB → 2,143 configs"), so the first-run fetch
     * is visible instead of a bare "Updating…". */
    return { sub: sub, count: profiles.length, errors: parsed.errors, duplicates: parsed.duplicates || 0, bytes: body.length };
  }

  /* BUILD 2062 (H-10): onProgress (optional) is called per
   * subscription — { sub, phase: 'fetching' | 'done' | 'failed',
   * index, total, count?, bytes?, errors? } — so the caller can
   * show WHICH subscription is fetching and what it yielded.
   * A failure still reports (phase 'failed') and the run
   * continues with the next subscription; the result carries the
   * error like the pre-progress shape did. */
  async function updateAllSubscriptions(onProgress) {
    var results = [];
    var all = allSubscriptions();
    for (var i = 0; i < all.length; i++) {
      var sub = all[i];
      if (typeof onProgress === 'function') { try { onProgress({ sub: sub, phase: 'fetching', index: i, total: all.length }); } catch (e) {} }
      try {
        var r = await updateSubscription(sub.id);
        results.push(r);
        if (typeof onProgress === 'function') { try { onProgress({ sub: sub, phase: 'done', index: i, total: all.length, count: r.count, bytes: r.bytes, errors: r.errors }); } catch (e) {} }
      } catch (e) {
        var err = String((e && e.message) || e);
        results.push({ sub: sub, count: 0, errors: [err] });
        if (typeof onProgress === 'function') { try { onProgress({ sub: sub, phase: 'failed', index: i, total: all.length, errors: [err] }); } catch (e2) {} }
      }
    }
    return results;
  }

  function profilesOf(subId) {
    if (subId === 'all') {
      var out = [];
      Object.keys(members).forEach(function (k) { out = out.concat(members[k].profiles || []); });
      return out;
    }
    var m = members[subId];
    return m ? m.profiles.slice() : [];
  }

  function scratchPort() {
    var port = SCRATCH_PORT_BASE + (scratchCounter % 40);
    scratchCounter++;
    return port;
  }

  function settingsForPing() {
    var s = window.__emberSettings || {};
    return {
      routingPreset: s.routingPreset || 'global',
      dnsPreset: s.dnsPreset || 'google',
      dnsTransport: s.dnsTransport || 'doh',
      localDns: s.localDns || '',
      remoteDns: s.remoteDns || '',
      domainStrategy: s.domainStrategy || 'AsIs', // BUILD 2063 (C-1)
      sniffing: s.sniffing !== false,
      fakeDns: s.fakeDns === true,
      dnsHosts: (s.dnsHosts || []), // BUILD 2062 (O-4): probes honour custom DNS hosts
      trafficAccounting: false, // a throwaway probe core needs no stats
      logLevel: 'error',
    };
  }

  function buildProbeConfig(profile, socksPort) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    var text;
    if (profile.engine === 'singbox') {
      text = JSON.stringify(P.buildSingboxConfig(profile, settingsForPing(), { socksPort: socksPort }));
    } else {
      text = JSON.stringify(P.buildXrayConfig(profile, Object.assign(settingsForPing(), { socksPort: socksPort })));
    }
    return text;
  }

  async function feedConfig(name, configText) {
    var lines = String(configText).replace(/\r\n/g, '\n').split('\n');
    for (var i = 0; i < lines.length; i++) await svc('proc.write', { name: name, line: lines[i] });
    await svc('proc.close-stdin', { name: name });
  }

  /* Wait until the scratch SOCKS port accepts TCP, or throw with the
   * real reason (the probe core died — its exit code when known — or
   * the port never opened). */
  async function waitForSocks(port, timeoutMs) {
    var deadline = Date.now() + timeoutMs;
    for (;;) {
      var state = null;
      try { state = await svc('proc.state', { name: PING_PROC_NAME }); } catch (e) { /* state unreadable: keep polling the port */ }
      /* proc.state: exitCode -1 is the "no exit recorded" sentinel
       * (unknown proc, or still running) — only a real exit (exited
       * true, or a non-negative exit code) proves the core died. */
      if (state && state.running === false && (state.exited === true || (typeof state.exitCode === 'number' && state.exitCode >= 0))) {
        throw new Error('probe core exited during start (code ' + (typeof state.exitCode === 'number' ? state.exitCode : 'unknown') + ')');
      }
      var tcp = await apiPost('/api/net/tcp-ping', { host: '127.0.0.1', port: port, timeoutMs: 800 });
      if (tcp && tcp.ok === true) return;
      if (Date.now() > deadline) throw new Error('probe core SOCKS port ' + port + ' did not open within ' + Math.round(timeoutMs / 1000) + ' s');
      await sleep(200);
    }
  }

  /* The throwaway-core path (existing verbs only): start the probe
   * core, feed the ready-built config, fetch the delay-test URL
   * through its SOCKS (the host measures the through-tunnel fetch
   * time), stop the core in a finally. Returns {ms, viaTunnel:true}
   * or throws with the real error. */
  async function pingViaThrowawayCore(profile, configText, socksPort) {
    var exeKey = profile.engine === 'singbox' ? 'singbox' : 'xray';
    await svc('proc.stop', { name: PING_PROC_NAME }).catch(function () { /* nothing running: fine */ });
    await svc('proc.start', { name: PING_PROC_NAME, exe: exeKey, args: ['run', '-config', 'stdin:'], stdin: true });
    try {
      await feedConfig(PING_PROC_NAME, configText);
      await waitForSocks(socksPort, 10000);
      var r = await apiPost('/api/net/speed-test', { socksPort: socksPort, url: DELAY_TEST_URL });
      if (!r || r.ok === false) throw new Error((r && r.error) || 'no response through the tunnel');
      return { ms: Number(r.ms), viaTunnel: true };
    } finally {
      await svc('proc.stop', { name: PING_PROC_NAME }).catch(function () { /* already gone */ });
    }
  }

  /* Measure ONE profile's real through-tunnel delay. Tries the direct
   * host verb first; a missing-route error falls through to the
   * throwaway-core path; a real failure from either path is returned
   * as {ms: null, error} — this function never throws for a
   * measurement failure, so a subscription run measures every config
   * instead of aborting on the first bad one. Only when the core
   * itself cannot be spawned at all (binary missing / spawn refused)
   * does the TCP fallback run — real latency, but NOT through the
   * tunnel, and the result says so (viaTunnel: false). A core that
   * started but failed the tunnel fetch is a real failure and is
   * reported as one; a failure stores the real error text on the
   * profile; a number is never invented. */
  async function pingProfile(profile, opts) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    var o = opts || {};
    var port = o.socksPort || scratchPort();
    var configText = buildProbeConfig(profile, port);
    var result = null;
    var directMissing = false;
    var fail = function (msg, viaTunnel) {
      profile.lastPingMs = null;
      profile.failStreak = (profile.failStreak || 0) + 1;
      profile.lastPingError = String(msg);
      profile.viaTunnel = viaTunnel === true;
      return { ms: null, error: String(msg), viaTunnel: viaTunnel === true };
    };
    try {
      var r = await svc('v2ray.pingProfile', { configText: configText, socksPort: port });
      result = { ms: Number(r.ms), status: r.status || 0, viaTunnel: true };
    } catch (e) {
      if (isMissingRouteError(e)) directMissing = true;
      else return fail(String((e && e.message) || e), true);
    }
    if (!result) {
      try {
        result = await pingViaThrowawayCore(profile, configText, port);
      } catch (e2) {
        var msg2 = String((e2 && e2.message) || e2);
        /* Spawn-level failure only (the binary is missing or the spawn
         * was refused): fall back to a plain TCP connect, labelled
         * honestly as NOT through the tunnel. A core that started and
         * then died or failed the fetch is a real failure. */
        if (directMissing && /ENOENT|spawn|could not (start|spawn)|executable|unknown binary/i.test(msg2)) {
          var tcp = await apiPost('/api/net/tcp-ping', { host: profile.address, port: profile.port, timeoutMs: 8000 });
          if (tcp && tcp.ok === true && typeof tcp.ms === 'number') {
            result = { ms: Number(tcp.ms), viaTunnel: false };
          } else {
            return fail((tcp && (tcp.error || tcp.message)) || msg2, false);
          }
        } else {
          return fail(msg2, true);
        }
      }
    }
    profile.lastPingMs = Number(result.ms);
    profile.failStreak = 0;
    profile.lastPingError = null;
    profile.viaTunnel = result.viaTunnel === true;
    return result;
  }

  /* Measure every config of ONE subscription, sequentially, in list
   * order. Stops early when requestStop() is called; the in-flight
   * profile's throwaway core is still killed by the finally.
   * onProgress({done, total, profile, result}) fires per profile.
   * Returns {measured, failed, best} where best is the fastest
   * measured profile or null. */
  async function pingSubscription(id, onProgress) {
    var sub = findSubscription(id);
    if (!sub) throw new Error('No such subscription: ' + String(id));
    if (pingInFlight) throw new Error('A subscription ping is already running (' + pingInFlight + ')');
    var all = profilesOf(id);
    /* Fastest-known first, then untested in list order; capped. */
    var ordered = all.slice().sort(function (a, b) {
      var am = (typeof a.lastPingMs === 'number') ? a.lastPingMs : Infinity;
      var bm = (typeof b.lastPingMs === 'number') ? b.lastPingMs : Infinity;
      return am - bm;
    });
    var list = ordered.slice(0, PING_CAP);
    var capped = all.length > list.length;
    var deadline = Date.now() + PING_BUDGET_MS;
    var budgetStopped = false;
    stopRequested = false;
    pingInFlight = id;
    var measured = 0, failed = 0, best = null;
    try {
      for (var i = 0; i < list.length; i++) {
        if (stopRequested) break;
        if (Date.now() > deadline) { budgetStopped = true; break; }
        var r;
        try { r = await pingProfile(list[i]); }
        catch (e) {
          /* An unbuildable profile (no UUID, no server) fails the
           * measurement like any other failure — it never aborts
           * the run for the configs after it. */
          r = { ms: null, error: String((e && e.message) || e), viaTunnel: true };
          list[i].lastPingMs = null;
          list[i].lastPingError = r.error;
        }
        if (typeof r.ms === 'number') {
          measured++;
          if (!best || r.ms < best.ms) best = { profile: list[i], ms: r.ms };
        } else failed++;
        if (typeof onProgress === 'function') {
          try { onProgress({ done: i + 1, total: list.length, profile: list[i], result: r }); } catch (e) { /* progress handler must never break the run */ }
        }
      }
    } finally {
      pingInFlight = null;
    }
    var m = members[id];
    if (m) m.lastPingAt = now();
    return { sub: sub, measured: measured, failed: failed, stopped: stopRequested || budgetStopped,
      capped: capped, total: all.length, budgetStopped: budgetStopped, best: best };
  }
  function requestStop() { stopRequested = true; }

  function bestOf(subId) {
    var list = profilesOf(subId).filter(function (p) { return typeof p.lastPingMs === 'number'; });
    if (!list.length) return null;
    list.sort(function (a, b) { return a.lastPingMs - b.lastPingMs; });
    return { profile: list[0], ms: list[0].lastPingMs };
  }

  /* The picker: 'all' or one subscription id. The V2Ray page renders
   * the picker row from subscriptionGroups(); the connect path reads
   * the selection through visibleProfiles(). */
  function setPicker(id) {
    if (id !== 'all' && !findSubscription(id)) throw new Error('No such subscription: ' + String(id));
    picker = id;
    savePicker();
    return picker;
  }
  function getPicker() { return picker; }
  function visibleProfiles() { return profilesOf(picker); }

  /* The data the V2Ray page renders (approved subs2 sample): one group
   * per subscription — name, built-in flag, server count, last update,
   * per-config rows, best config + ms. Rows carry the real measured ms,
   * the real error text, or null when untested — never a placeholder. */
  function subscriptionGroups() {
    return allSubscriptions().map(function (sub) {
      var m = members[sub.id] || { profiles: [], updatedAt: null, error: null };
      var best = bestOf(sub.id);
      return {
        id: sub.id, name: sub.name, builtin: !!sub.builtin, url: sub.url,
        count: (m.profiles || []).length,
        updatedAt: m.updatedAt || null, error: m.error || null,
        lastPingAt: m.lastPingAt || null,
        best: best ? { name: best.profile.name, ms: best.ms } : null,
        profiles: (m.profiles || []).map(function (p) {
          return {
            id: p.id, name: p.name, protocol: p.protocol, security: p.security,
            address: p.address, port: p.port,
            ms: (typeof p.lastPingMs === 'number') ? p.lastPingMs : null,
            error: p.lastPingError || null,
            viaTunnel: p.viaTunnel === true,
            selected: false,
          };
        }),
      };
    });
  }

  /* Import: a pasted block. Raw Xray JSON → one profile; otherwise
   * every line is tried as a share link (bad lines are reported, never
   * fatal). Returns {profiles, errors}. */
  function importFromText(text) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    var t = String(text || '').trim();
    if (!t) throw new Error('Nothing to import');
    if (/^proxies\s*:/m.test(t)) return P.parseClashYaml(t); // BUILD 2062 (O-5): Clash YAML
    if (t[0] === '{') {
      try { return { profiles: [P.parseConfigJson(t)], errors: [] }; }
      catch (e) { return { profiles: [], errors: [String((e && e.message) || e)] }; }
    }
    var parsed = P.parseSubscriptionBody(t);
    return { profiles: parsed.profiles, errors: parsed.errors };
  }

  function shareProfile(profile) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    return P.buildShareLink(profile);
  }

  async function copyProfileLink(profile) {
    var link = shareProfile(profile);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(link);
      return link;
    }
    var ta = document.createElement('textarea');
    ta.value = link;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return link;
  }

  function exportSubscriptionText(id) {
    var list = profilesOf(id);
    var lines = list.map(function (p) {
      try { return shareProfile(p); } catch (e) { return ''; }
    }).filter(Boolean);
    return lines.join('\n');
  }

  /* Real through-tunnel download rate for one profile (same two
   * paths as pingProfile: direct verb, else throwaway core + the
   * existing speed-test endpoint). The caller supplies the test URL. */
  async function speedTestProfile(profile, url) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    if (!url || !/^https?:\/\//i.test(String(url))) throw new Error('speed test needs a valid test URL');
    var port = scratchPort();
    var configText = buildProbeConfig(profile, port);
    try {
      return await svc('v2ray.speedTest', { configText: configText, socksPort: port, url: String(url) });
    } catch (e) {
      if (!isMissingRouteError(e)) throw e;
    }
    var exeKey = profile.engine === 'singbox' ? 'singbox' : 'xray';
    await svc('proc.stop', { name: PING_PROC_NAME }).catch(function () { /* nothing running */ });
    await svc('proc.start', { name: PING_PROC_NAME, exe: exeKey, args: ['run', '-config', 'stdin:'], stdin: true });
    try {
      await feedConfig(PING_PROC_NAME, configText);
      await waitForSocks(port, 10000);
      var r = await apiPost('/api/net/speed-test', { socksPort: port, url: String(url) });
      if (!r || r.ok === false) throw new Error((r && r.error) || 'no response through the tunnel');
      return r;
    } finally {
      await svc('proc.stop', { name: PING_PROC_NAME }).catch(function () { /* already gone */ });
    }
  }

  /* Validate one profile's ready-built config with the real core
   * (`xray run -test`, exit 0 = valid). Direct verb first, else the
   * throwaway-core path over proc.* verbs. */
  async function validateProfile(profile) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    var configText = buildProbeConfig(profile, scratchPort());
    try {
      return await svc('v2ray.validateConfig', { configText: configText });
    } catch (e) {
      if (!isMissingRouteError(e)) throw e;
    }
    await svc('proc.stop', { name: PING_PROC_NAME }).catch(function () { /* nothing running */ });
    await svc('proc.start', { name: PING_PROC_NAME, exe: 'xray', args: ['run', '-test', '-config', 'stdin:'], stdin: true });
    try {
      await feedConfig(PING_PROC_NAME, configText);
      var deadline = Date.now() + 15000;
      for (;;) {
        var state = await svc('proc.state', { name: PING_PROC_NAME });
        if (state && state.running === false) {
          if (state.exitCode === 0) return { valid: true };
          throw new Error('xray rejected the config (exit ' + (typeof state.exitCode === 'number' && state.exitCode >= 0 ? state.exitCode : 'unknown') + ')');
        }
        if (Date.now() > deadline) throw new Error('xray config test timed out');
        await sleep(300);
      }
    } finally {
      await svc('proc.stop', { name: PING_PROC_NAME }).catch(function () { /* already gone */ });
    }
  }

  /* Live per-config traffic counters from the running core's metrics
   * endpoint (the accounting block buildXrayConfig emits). The
   * renderer cannot read the loopback metrics port directly (CORS),
   * so it goes through the existing fetch-text endpoint; the direct
   * verb is tried first and the same missing-route rule applies. */
  async function readTraffic(port) {
    var metricsPort = Number(port) || 49201;
    var url = 'http://127.0.0.1:' + metricsPort + '/debug/vars';
    var text = null;
    try {
      var r = await svc('v2ray.readStats', { port: metricsPort });
      return r;
    } catch (e) {
      if (!isMissingRouteError(e)) throw e;
    }
    var r2 = await apiPost('/api/net/fetch-text', { url: url });
    text = (r2 && (r2.text || r2.body)) || '';
    if (!text) throw new Error('metrics endpoint returned no text');
    var parsed = P ? P.parseMetricsVars(text) : null;
    if (!parsed) throw new Error('metrics endpoint did not return Xray stats');
    return parsed;
  }

  loadRegistry();
  /* Migrate legacy inline registry URLs to the vault (B-3): each
   * legacy entry is vaulted, then stripped from the registry only
   * after the vault write confirms. */
  userSubs.forEach(function (sub) {
    if (sub.url && !sub.vaulted) {
      vaultPut('suburl:' + sub.id, sub.url).then(function (ok) {
        if (!ok) return;
        sub.vaulted = true;
        delete sub.url;
        saveRegistry();
      });
    }
  });

  window.EmberV2raySubs = {
    subscriptionUrl: subscriptionUrl,
    allSubscriptions: allSubscriptions,
    findSubscription: findSubscription,
    addSubscription: addSubscription,
    removeSubscription: removeSubscription,
    renameSubscription: renameSubscription,
    updateSubscription: updateSubscription,
    updateAllSubscriptions: updateAllSubscriptions,
    profilesOf: profilesOf,
    pingProfile: pingProfile,
    pingSubscription: pingSubscription,
    requestStop: requestStop,
    pingInFlight: function () { return pingInFlight; },
    bestOf: bestOf,
    setPicker: setPicker,
    getPicker: getPicker,
    visibleProfiles: visibleProfiles,
    subscriptionGroups: subscriptionGroups,
    importFromText: importFromText,
    shareProfile: shareProfile,
    copyProfileLink: copyProfileLink,
    exportSubscriptionText: exportSubscriptionText,
    speedTestProfile: speedTestProfile,
    validateProfile: validateProfile,
    readTraffic: readTraffic,
  };
})();
