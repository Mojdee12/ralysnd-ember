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
 *     through throwaway core instances running the profile's own
 *     config on scratch SOCKS ports, with a real HTTP fetch through
 *     it. BUILD 2063 (P-1): a bounded-concurrency pool of reusable
 *     slots (default 16, PattNG's shape) with a 1 s TCP pre-filter
 *     and instant Stop replaces the sequential 50-capped loop; the
 *     whole subscription is measured in one pass. There is
 *     deliberately NO sweep control here: the approved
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
 * Leaves-behind: none. A ping run spawns at most `concurrency`
 * throwaway cores at once and the host kills each child before the
 * verb resolves (or proc.stop runs in the finally, per slot);
 * stopping mid-run kills the run's in-flight children at once via
 * the host cancel verb, with SIGKILL escalation in the manager so
 * no stray xray.exe survives. No firewall rule, no service, no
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
  /* BUILD 2063 (P-1): the 2062 cap (50 profiles / 5 min, sequential)
   * measured ~4% of a DarkPX-size subscription per pass. The run is
   * now PattNG's shape adapted to Windows subprocess cores
   * (RealPingWorkerService: fixed pool, batch cancel; libv2ray_delay:
   * shared instance — here a bounded pool of reusable slots, each
   * slot owning one scratch SOCKS port and at most one throwaway
   * core at a time, because the shipped xray.exe cannot be verified
   * to accept per-profile outbound swaps over its API from this
   * tree and no gRPC dependency ships). Concurrency defaults to 16
   * (PattNG's default), clamped 1..32 — 32 concurrent xray.exe
   * spawns is the sane Windows ceiling. No count cap and no wall
   * budget: a full subscription is measured in one pass, fastest-
   * known first, and the user's Stop cancels instantly (host kills
   * the run's children; see requestStop). A 1 s TCP pre-filter
   * (PattNG socketConnectTime 1000 ms) fails unreachable servers
   * before a core is spawned. Measurement stays a single cold
   * attempt — PattNG's min-of-2 warm number is NOT copied. */
  var PING_CONCURRENCY_DEFAULT = 16;
  var PING_CONCURRENCY_MIN = 1;
  var PING_CONCURRENCY_MAX = 32;
  var TCP_PREFILTER_TIMEOUT_MS = 1000;
  var POOL_PORT_BASE = 10950; // slot ports 10950..10981, clear of scratchPort()'s 10900..10939
  var pingRun = null;         // {runId, subId, done, total, measured, failed} while running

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
        /* BUILD 2064 (L-2): quota from the host fetch's header. */
        return { text: vtext, quota: P && P.parseSubscriptionUserinfo ? P.parseSubscriptionUserinfo(vr.subscriptionUserinfo) : null };
      } catch (e) {
        if (!isMissingRouteError(e)) throw e;
        throw new Error(sub.name + ': certificate pin / fallback URL cannot be checked — the host fetch is not available in this build');
      }
    }
    var r = await apiPost('/api/net/fetch-text', { url: url });
    var text = (r && (r.text || r.body)) || '';
    if (!text) throw new Error(sub.name + ': subscription fetch returned no text');
    /* BUILD 2064 (L-2): quota from the fetch-text headers (main
     * surfaces only subscription-userinfo). */
    var hdr = r && r.headers && (r.headers['subscription-userinfo'] || r.headers['Subscription-Userinfo']);
    return { text: text, quota: P && P.parseSubscriptionUserinfo ? P.parseSubscriptionUserinfo(hdr) : null };
  }

  async function updateSubscription(id) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    var sub = findSubscription(id);
    if (!sub) throw new Error('No such subscription: ' + String(id));
    var fetched;
    try {
      fetched = await fetchBody(sub);
    } catch (e) {
      /* BUILD 2064 fix F2 (adversarial L-b): a failed fetch
       * leaves the previous profiles/quota in place, but they
       * are now LABELLED stale and the error rides the group —
       * old quota beside an error must not read as current. */
      var prev = members[sub.id];
      if (prev) {
        prev.error = String((e && e.message) || e);
        if (prev.quota) prev.quotaStale = true;
      } else {
        members[sub.id] = { profiles: [], updatedAt: null,
          error: String((e && e.message) || e), quota: null, quotaStale: false };
      }
      throw e;
    }
    var body = fetched.text;
    var parsed = P.parseSubscriptionBody(body);
    var profiles = parsed.profiles.map(function (p) {
      p.subId = sub.id;
      p.group = sub.name;
      return p;
    });
    members[sub.id] = { profiles: profiles, updatedAt: now(), error: parsed.errors.length ? parsed.errors.join('; ') : null, totalLines: parsed.profiles.length + parsed.errors.length + (parsed.duplicates || 0), duplicates: parsed.duplicates || 0, quota: fetched.quota || null, quotaAt: now(), quotaStale: false }; // BUILD 2064 (L-2) + F2 L-b
    /* BUILD 2062 (H-10): the fetched body's byte size rides the
     * result — the Update button's progress callback reports it
     * ("DarkPX: 1.2 MB → 2,143 configs"), so the first-run fetch
     * is visible instead of a bare "Updating…". */
    return { sub: sub, count: profiles.length, errors: parsed.errors, duplicates: parsed.duplicates || 0, bytes: body.length, quota: fetched.quota || null, quotaAt: now(), quotaStale: false }; // BUILD 2064 (L-2) + F2 L-b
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

  /* BUILD 2063 (STRICTC-1): hydrate members from the persisted store
   * at boot. Members used to be populated ONLY on fetch, while the
   * V2Ray cards painted persisted store profiles as a fallback — so
   * at boot the cards showed "12 servers" with a PING button that
   * measured an empty member list and silently did nothing. The
   * app hands its store profiles + subscription records here on
   * every paint (cheap, idempotent): a subscription with live
   * fetched members keeps them untouched; one without adopts the
   * persisted profiles the card is already displaying (same object
   * references, so ping results land on the store copies), with the
   * persisted updatedAt. A subscription with nothing persisted
   * stays empty and the card paints its honest no-servers note. */
  function hydrateFromStore(profiles, subscriptions) {
    var list = Array.isArray(profiles) ? profiles : [];
    var recs = Array.isArray(subscriptions) ? subscriptions : [];
    var hydrated = 0;
    /* ADV16-1: adoption dedupes by profile id (identity
     * too) — a store already holding duplicate copies
     * (pre-fix failed Update-alls) adopted every copy,
     * so counts/ping doubled and the next sync doubled
     * again. The adopted set spans subscriptions: one
     * id is one profile, so a second sub sharing the
     * group name (or a live member with that id) does
     * not adopt it again. Distinct id-less profiles
     * are never collapsed. */
    var adoptedIds = new Set(), adoptedRefs = new Set();
    Object.keys(members).forEach(function (k) {
      ((members[k] && members[k].profiles) || []).forEach(function (p) {
        if (!p) return;
        adoptedRefs.add(p);
        if (p.id) adoptedIds.add(p.id);
      });
    });
    allSubscriptions().forEach(function (sub) {
      var m = members[sub.id];
      if (m && m.profiles && m.profiles.length) return; // live fetch wins
      var mine = list.filter(function (p) {
        if (!p || adoptedRefs.has(p) || (p.id && adoptedIds.has(p.id))) return false;
        if (!(p.subId === sub.id || (!p.subId && p.group === sub.name))) return false;
        adoptedRefs.add(p);
        if (p.id) adoptedIds.add(p.id);
        return true;
      });
      if (!mine.length) return;
      var rec = null;
      for (var i = 0; i < recs.length; i++) {
        if (recs[i] && (recs[i].id === sub.id || recs[i].name === sub.name)) { rec = recs[i]; break; }
      }
      mine.forEach(function (p) {
        if (typeof p.lastPingMs !== 'number' && typeof p.ping === 'number') p.lastPingMs = p.ping;
      });
      members[sub.id] = {
        profiles: mine.slice(),
        updatedAt: (rec && (rec.updatedAt || rec.lastFetchedAt)) || null,
        error: null,
        hydrated: true,
        quota: (rec && rec.quota && typeof rec.quota === 'object') ? rec.quota : null, // BUILD 2064 (L-2)
        quotaAt: (rec && (Number(rec.quotaAt) || Number(rec.updatedAt) || Number(rec.lastFetchedAt))) || null, // F2 L-b
        quotaStale: false,
      };
      hydrated += mine.length;
    });
    return hydrated;
  }

  /* ADV16-1 delete sibling: a profile deleted from the
   * store must leave the member lists too, or the next
   * failed Update-all sync pushes it back (resurrection
   * with its credential already deleted). */
  function forgetProfile(id) {
    if (!id) return 0;
    var removed = 0;
    Object.keys(members).forEach(function (k) {
      var m = members[k];
      if (!m || !Array.isArray(m.profiles)) return;
      var before = m.profiles.length;
      m.profiles = m.profiles.filter(function (p) { return !p || p.id !== id; });
      removed += before - m.profiles.length;
    });
    return removed;
  }

  /* ADV17-1: forget by identity too. Hydrate adopts
   * id-less legacy profiles as members (same object
   * ref), but forgetProfile(id) is a no-op for them —
   * Delete removed store+disk+credential while the
   * member ref survived, so the next failed Update-all
   * sync pushed it back and re-vaulted it: undeletable
   * while fetches kept failing. Exact ref only:
   * distinct id-less profiles are never touched, and
   * a same-id member copy of a surviving duplicate
   * stays (id-based forgetProfile runs separately,
   * only when the last same-id copy is deleted). */
  function forgetProfileRef(profile) {
    if (!profile) return 0;
    var removed = 0;
    Object.keys(members).forEach(function (k) {
      var m = members[k];
      if (!m || !Array.isArray(m.profiles)) return;
      var before = m.profiles.length;
      m.profiles = m.profiles.filter(function (p) {
        return !p || p !== profile;
      });
      removed += before - m.profiles.length;
    });
    return removed;
  }

  /* ADV17-1 sibling: the profile editor replaces the
   * store object with an edited copy; a member entry
   * still referencing the original would paint/ping
   * its stale fields. Swap the member ref in place —
   * forgetting instead would open a window where a
   * sync before the next paint drops the edited
   * registry member from the store.
   * ADV18-2: the editor's store map replaces EVERY
   * same-id copy, so the swap mirrors it by id too —
   * editing the non-member duplicate copy (store
   * A/B same id, member A, edit B) swapped nothing,
   * the card painted/pinged stale A, and a failed
   * Update-all sync pushed A back over the edit and
   * re-vaulted A's credential. A falsy id never
   * matches (distinct id-less members stay), and
   * duplicate entries collapse to one edited member
   * per list, mirroring the store dedupe on save. */
  function swapProfileRef(oldProfile, newProfile) {
    if (!oldProfile || !newProfile || oldProfile === newProfile) return 0;
    var swapped = 0;
    Object.keys(members).forEach(function (k) {
      var m = members[k];
      if (!m || !Array.isArray(m.profiles)) return;
      var keptNew = false;
      m.profiles = m.profiles.map(function (p) {
        if (p !== oldProfile &&
            !(newProfile.id && p && p.id === newProfile.id)) return p;
        swapped++;
        return newProfile;
      }).filter(function (p) {
        if (p !== newProfile) return true;
        if (keptNew) return false;
        keptNew = true;
        return true;
      });
    });
    return swapped;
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
    /* BUILD 2064 (M-1): a full custom config probes verbatim
     * (+ the named proof SOCKS on the scratch port) — ping,
     * speed, DNS-probe and validate all measure the config
     * as written, privacy/conflict refusals included. */
    if (profile.protocol === 'custom') {
      text = JSON.stringify(P.buildCustomXrayConfig(profile,
        { socksPort: socksPort, proofUdp: false }).config);
    } else if (profile.engine === 'singbox') {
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
  async function waitForSocks(port, timeoutMs, procName) {
    var deadline = Date.now() + timeoutMs;
    for (;;) {
      var state = null;
      try { state = await svc('proc.state', { name: procName || PING_PROC_NAME }); } catch (e) { /* state unreadable: keep polling the port */ }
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
  /* H-R2: sing-box takes `run -c <file>`, xray takes stdin:.
   * The fallback writes an ephemeral engine-config file for
   * sing-box and deletes it after stop. */
  async function startThrowawayCore(profile, configText, name) {
    var exeKey = profile.engine === 'singbox' ? 'singbox' : 'xray';
    await svc('proc.stop', { name: name }).catch(function () { /* nothing running: fine */ });
    if (exeKey === 'singbox') {
      var fileName = 'singbox-ping-' + name + '.json';
      var written = await apiPost('/api/engine-configs', { name: fileName, text: configText });
      await svc('proc.start', { name: name, exe: exeKey, args: ['run', '-c', written.path] });
      return fileName;
    }
    await svc('proc.start', { name: name, exe: exeKey, args: ['run', '-config', 'stdin:'], stdin: true });
    await feedConfig(name, configText);
    return null;
  }
  async function stopThrowawayCore(name, fileName) {
    await svc('proc.stop', { name: name }).catch(function () { /* already gone */ });
    if (fileName && CTRLS && typeof CTRLS.apiDelete === 'function') {
      try { await CTRLS.apiDelete('/api/engine-configs/' + fileName); }
      catch (e) { /* ephemeral file; next start overwrites */ }
    }
  }
  async function pingViaThrowawayCore(profile, configText, socksPort, procName) {
    var name = procName || PING_PROC_NAME;
    var fileName = await startThrowawayCore(profile, configText, name);
    try {
      await waitForSocks(socksPort, 10000, name);
      var r = await apiPost('/api/net/speed-test', { socksPort: socksPort, url: DELAY_TEST_URL });
      if (!r || r.ok === false) throw new Error((r && r.error) || 'no response through the tunnel');
      return { ms: Number(r.ms), viaTunnel: true };
    } finally {
      await stopThrowawayCore(name, fileName);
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
    var result = null;
    var directMissing = false;
    var fail = function (msg, viaTunnel) {
      profile.lastPingMs = null;
      profile.ping = null;
      profile.failStreak = (profile.failStreak || 0) + 1;
      profile.lastPingError = String(msg);
      profile.viaTunnel = viaTunnel === true;
      return { ms: null, error: String(msg), viaTunnel: viaTunnel === true };
    };
    var configText;
    try {
      configText = buildProbeConfig(profile, port);
    } catch (e) {
      /* BUILD 2064 (M-1): a build refusal (custom privacy /
       * conflict gate) is a named measurement failure, never
       * a throw that aborts the run. */
      return fail(String((e && e.message) || e), true);
    }
    try {
      var r = await svc('v2ray.pingProfile', { configText: configText, socksPort: port, runId: o.runId || '', engine: profile.engine === 'singbox' ? 'singbox' : 'xray' }); // H-R2
      result = { ms: Number(r.ms), status: r.status || 0, viaTunnel: true };
    } catch (e) {
      var msg0 = String((e && e.message) || e);
      /* BUILD 2063 (P-1): a user Stop is not a measurement failure —
       * the profile keeps its previous state, no fail streak. */
      if (/ping cancelled/i.test(msg0)) return { ms: null, error: 'ping cancelled', cancelled: true, viaTunnel: true };
      if (isMissingRouteError(e)) directMissing = true;
      else return fail(msg0, true);
    }
    if (!result) {
      try {
        result = await pingViaThrowawayCore(profile, configText, port, o.procName);
      } catch (e2) {
        var msg2 = String((e2 && e2.message) || e2);
        if (stopRequested && o.runId) return { ms: null, error: 'ping cancelled', cancelled: true, viaTunnel: true };
        /* Spawn-level failure only (the binary is missing or the spawn
         * was refused): fall back to a plain TCP connect, labelled
         * honestly as NOT through the tunnel. A core that started and
         * then died or failed the fetch is a real failure. */
        if (directMissing && (profile.protocol === 'custom' || profile.protocol === 'custom-outbound')) {
          /* BUILD 2064 (M-1): no TCP fallback number for a
           * custom profile — it would measure only the first
           * outbound's server, not the config. Named failure. */
          return fail('The Xray core could not start, so this custom profile cannot be measured (' + msg2 + ')', false);
        } else if (directMissing && /ENOENT|spawn|could not (start|spawn)|executable|unknown binary/i.test(msg2)) {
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
    profile.ping = Number(result.ms);
    profile.failStreak = 0;
    profile.lastPingError = null;
    profile.viaTunnel = result.viaTunnel === true;
    return result;
  }

  function pingConcurrency(opts) {
    var o = opts || {};
    /* BUILD 2063 fix (L-R4 + owner order): 16-concurrent is
     * the fixed PattNG shape — no hidden settings knob. Only
     * an explicit caller option (tests) may override. */
    var n = Number(o.concurrency != null ? o.concurrency : PING_CONCURRENCY_DEFAULT);
    if (!Number.isFinite(n) || n <= 0) n = PING_CONCURRENCY_DEFAULT;
    return Math.max(PING_CONCURRENCY_MIN, Math.min(PING_CONCURRENCY_MAX, Math.floor(n)));
  }

  /* BUILD 2063 (P-1) TCP pre-filter, PattNG's shape: a 1 s TCP
   * connect to the server first; unreachable fails the profile
   * without spawning a core. Skipped where a TCP connect proves
   * nothing — sing-box protocols (Hysteria2/TUIC/Naive/Snell are
   * UDP or HTTP/3 shaped), UDP transports (kcp/quic), ALPN h3 —
   * exactly PattNG's exclusions. Returns null to proceed, or the
   * failure result (profile already marked). */
  function needsTcpPrefilter(profile) {
    var params = profile.params || {};
    var network = String(params.network || '').toLowerCase();
    var alpn = String(params.alpn || '');
    /* BUILD 2064 (M-1): no TCP pre-filter for custom
     * profiles — the first outbound is not necessarily the
     * exit the routing picks, so a TCP failure there would
     * mislabel the whole config. The real through-tunnel
     * measurement decides. */
    return !(profile.protocol === 'custom' || profile.protocol === 'custom-outbound' ||
        profile.engine === 'singbox' || network === 'kcp' || network === 'quic' ||
        /(^|,)\s*h3\s*(,|$)/.test(alpn) || !profile.address || !profile.port);
  }
  async function tcpPrefilter(profile) {
    if (!needsTcpPrefilter(profile)) return null;
    var tcp = null;
    try {
      tcp = await apiPost('/api/net/tcp-ping', { host: profile.address, port: profile.port, timeoutMs: TCP_PREFILTER_TIMEOUT_MS });
    } catch (e) {
      /* The pre-filter endpoint itself failing is not evidence the
       * server is dead — proceed to the real measurement. */
      return null;
    }
    if (tcp && tcp.ok === true) return null;
    var msg = 'TCP connect to ' + profile.address + ':' + profile.port + ' failed' +
      ((tcp && (tcp.error || tcp.message)) ? ' — ' + (tcp.error || tcp.message) : '');
    profile.lastPingMs = null;
    profile.ping = null;
    profile.failStreak = (profile.failStreak || 0) + 1;
    profile.lastPingError = msg;
    profile.viaTunnel = false;
    return { ms: null, error: msg, viaTunnel: false, prefiltered: true };
  }

  /* BUILD 2063 (P-1): host batch path. The renderer dispatches the
   * subscription's ready-built configs in chunks and polls state;
   * the host pool does the measuring (see host/v2ray-manager.js —
   * a renderer pool is capped by Chromium's 6-connections-per-host
   * and its cancel fetch queues behind in-flight pings). Returns
   * null ONLY when the host has no batch verb (missing route), so
   * the caller falls back to the renderer slot pool; a real batch
   * failure throws honestly after cancelling the run. */
  var PING_BATCH_CHUNK = 256;
  async function pingViaHostBatch(ordered, runId, concurrency, onProgress, tally) {
    var items = [];
    ordered.forEach(function (profile, i) {
      try {
        items.push({ key: i, profile: profile, configText: buildProbeConfig(profile, POOL_PORT_BASE),
          address: profile.address, port: profile.port, prefilter: needsTcpPrefilter(profile),
          engine: profile.engine === 'singbox' ? 'singbox' : 'xray' }); // H-R2
      } catch (e) {
        tally.apply(profile, { ms: null, error: String((e && e.message) || e), viaTunnel: true });
      }
    });
    if (!items.length) return { concurrency: concurrency };
    var byKey = {};
    items.forEach(function (it) { byKey[it.key] = it.profile; });
    var dispatched = 0;
    for (var off = 0; off < items.length; off += PING_BATCH_CHUNK) {
      if (stopRequested) break;
      var chunk = items.slice(off, off + PING_BATCH_CHUNK).map(function (it) {
        return { key: it.key, configText: it.configText, address: it.address, port: it.port, prefilter: it.prefilter, engine: it.engine };
      });
      var last = off + PING_BATCH_CHUNK >= items.length;
      try {
        await apiPost('/api/v2ray/ping-batch', { runId: runId, concurrency: concurrency, items: chunk, final: last });
      } catch (e) {
        /* H-R3: a just-stopped run may still be draining its
         * killed cores — one short retry, then honest error. */
        if (dispatched === 0 && /another ping run is already running/.test(String((e && e.message) || e))) {
          await sleep(700);
          await apiPost('/api/v2ray/ping-batch', { runId: runId, concurrency: concurrency, items: chunk, final: last });
          dispatched += chunk.length;
          continue;
        }
        if (dispatched === 0 && isMissingRouteError(e)) return null;
        if (/ping cancelled/i.test(String((e && e.message) || e))) break;
        throw e;
      }
      dispatched += chunk.length;
    }
    if (!dispatched) return { concurrency: concurrency };
    if (stopRequested) {
      /* Stopped mid-dispatch: close the run host-side so workers
       * settle instead of waiting for chunks that will never come. */
      try { await apiPost('/api/v2ray/cancel-ping-run', { runId: runId }); } catch (e) { /* flag already set */ }
    }
    var since = 0;
    var pollFailures = 0;
    for (;;) {
      var state;
      try {
        state = await apiPost('/api/v2ray/ping-batch-state', { runId: runId, since: since });
        pollFailures = 0;
      } catch (e) {
        if (++pollFailures >= 5) throw new Error('ping progress could not be read from the host: ' + String((e && e.message) || e));
        await sleep(300);
        continue;
      }
      (state.results || []).forEach(function (r) {
        var profile = byKey[r.key];
        if (profile) tally.apply(profile, r);
      });
      since = state.next;
      if (state.finished) break;
      /* Stop is instant in the UI too: once the host confirms the
       * run is cancelled, settle locally — host workers drain on
       * their own (children already killed by the cancel verb). */
      if (stopRequested && state.cancelled) break;
      await sleep(200);
    }
    return { concurrency: concurrency };
  }

  /* Fallback for a host without the batch verb: the renderer slot
   * pool. Effective concurrency is capped at 5 here — Chromium
   * allows 6 connections per host, and the sixth must stay free so
   * Stop's cancel/proc.stop fetches are never queued behind
   * in-flight ping fetches. */
  async function pingViaRendererPool(ordered, runId, concurrency, onProgress, tally) {
    var effective = Math.min(concurrency, 5, ordered.length);
    pingRun.concurrency = effective;
    var next = 0;
    async function worker(slot) {
      var socksPort = POOL_PORT_BASE + slot;
      var procName = PING_PROC_NAME + '-' + slot;
      for (;;) {
        if (stopRequested) return;
        var i = next++;
        if (i >= ordered.length) return;
        var profile = ordered[i];
        var r;
        try {
          r = await tcpPrefilter(profile);
          if (!r) {
            if (stopRequested) return;
            r = await pingProfile(profile, { socksPort: socksPort, procName: procName, runId: runId });
          }
        } catch (e) {
          r = { ms: null, error: String((e && e.message) || e), viaTunnel: true };
          profile.lastPingMs = null;
          profile.ping = null;
          profile.lastPingError = r.error;
        }
        if (r && r.cancelled) return;
        tally.count(profile, r);
      }
    }
    var workers = [];
    for (var slot = 0; slot < effective; slot++) workers.push(worker(slot));
    await Promise.all(workers);
    return { concurrency: effective };
  }

  /* Measure every config of ONE subscription (BUILD 2063, P-1).
   * Order is fastest-known first, then untested in list order. No
   * count cap, no wall budget: the whole subscription is measured
   * in one pass by the host batch pool (default 16 concurrent
   * slots, clamp 1..32). requestStop() cancels instantly — the
   * host kills the run's in-flight cores and queued profiles never
   * start; cancelled profiles are not marked failed.
   * onProgress({done, total, measured, failed, profile, result})
   * fires per settled profile. A zero-profile subscription returns
   * empty:true with an honest note instead of silence (STRICTC-1). */
  async function pingSubscription(id, onProgress, opts) {
    var sub = findSubscription(id);
    if (!sub) throw new Error('No such subscription: ' + String(id));
    if (pingInFlight) throw new Error('A subscription ping is already running (' + pingInFlight + ')');
    var all = profilesOf(id);
    if (!all.length) {
      return { sub: sub, measured: 0, failed: 0, stopped: false, capped: false,
        total: 0, budgetStopped: false, best: null, empty: true,
        note: sub.name + ' has no servers yet \u2014 tap Update to fetch this subscription, then Ping.' };
    }
    var ordered = all.slice().sort(function (a, b) {
      var am = (typeof a.lastPingMs === 'number') ? a.lastPingMs : Infinity;
      var bm = (typeof b.lastPingMs === 'number') ? b.lastPingMs : Infinity;
      return am - bm;
    });
    var concurrency = pingConcurrency(opts);
    var runId = 'ping-' + now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    stopRequested = false;
    pingInFlight = id;
    pingRun = { runId: runId, subId: id, done: 0, total: ordered.length, measured: 0, failed: 0, concurrency: concurrency };
    var best = null;
    var tally = {
      /* Batch path: mark the profile from the host result, then count. */
      apply: function (profile, r) {
        if (typeof r.ms === 'number') {
          profile.lastPingMs = Number(r.ms);
          profile.ping = Number(r.ms);
          profile.failStreak = 0;
          profile.lastPingError = null;
          profile.viaTunnel = r.viaTunnel !== false;
        } else {
          profile.lastPingMs = null;
          profile.ping = null;
          profile.failStreak = (profile.failStreak || 0) + 1;
          profile.lastPingError = String(r.error || 'ping failed');
          profile.viaTunnel = r.viaTunnel === true;
        }
        tally.count(profile, r);
      },
      /* Fallback path: pingProfile/tcpPrefilter already marked it. */
      count: function (profile, r) {
        pingRun.done++;
        if (typeof r.ms === 'number') {
          pingRun.measured++;
          if (!best || r.ms < best.ms) best = { profile: profile, ms: r.ms };
        } else pingRun.failed++;
        if (typeof onProgress === 'function') {
          try {
            onProgress({ done: pingRun.done, total: pingRun.total, measured: pingRun.measured,
              failed: pingRun.failed, profile: profile, result: r });
          } catch (e) { /* progress handler must never break the run */ }
        }
      },
    };
    var outcome = null;
    var runError = null;
    try {
      outcome = await pingViaHostBatch(ordered, runId, concurrency, onProgress, tally);
      if (!outcome) outcome = await pingViaRendererPool(ordered, runId, concurrency, onProgress, tally);
    } catch (e) { runError = e; }
    var finished = pingRun;
    pingInFlight = null;
    pingRun = null;
    var m = members[id];
    if (m) m.lastPingAt = now();
    var stopped = stopRequested;
    stopRequested = false;
    if (runError) throw runError;
    return { sub: sub, measured: finished.measured, failed: finished.failed,
      stopped: stopped, capped: false, total: all.length, budgetStopped: false,
      best: best, empty: false, concurrency: outcome ? outcome.concurrency : concurrency };
  }
  /* BUILD 2063 (P-1/NEW-4): instant stop. The flag stops queued
   * profiles; the host verb kills the run's in-flight cores NOW
   * (their pingProfile calls settle as 'ping cancelled'); the
   * slot proc.stop calls cover the throwaway-core fallback path.
   * Fire-and-forget with every failure swallowed — the flag alone
   * still bounds the run to the in-flight measurements. */
  function requestStop() {
    stopRequested = true;
    var run = pingRun;
    if (!run) return Promise.resolve({ cancelled: 0 });
    var jobs = [];
    try {
      jobs.push(Promise.resolve(apiPost('/api/v2ray/cancel-ping-run', { runId: run.runId })).catch(function () { return null; }));
    } catch (e) { /* host surface without apiPost: flag + proc.stop still apply */ }
    for (var slot = 0; slot < run.concurrency; slot++) {
      jobs.push(svc('proc.stop', { name: PING_PROC_NAME + '-' + slot }).catch(function () { return null; }));
    }
    return Promise.all(jobs).then(function () { return { cancelled: run.concurrency }; });
  }
  function pingState() {
    if (!pingRun) return { running: false, subId: null, done: 0, total: 0, measured: 0, failed: 0 };
    return { running: true, subId: pingRun.subId, done: pingRun.done, total: pingRun.total,
      measured: pingRun.measured, failed: pingRun.failed, concurrency: pingRun.concurrency };
  }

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
        quota: m.quota || null, // BUILD 2064 (L-2)
        quotaAt: m.quotaAt || null, quotaStale: m.quotaStale === true, // F2 L-b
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

  /* Import: a pasted block. Raw Xray JSON (a full config, a
   * single outbound, or an array of either) → verbatim
   * custom profile(s), BUILD 2064 (M-1); otherwise every
   * line is tried as a share link / JSON line (bad lines are
   * reported, never fatal). Returns {profiles, errors}. */
  function importFromText(text) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    var t = String(text || '').trim();
    if (!t) throw new Error('Nothing to import');
    if (/^proxies\s*:/m.test(t)) return P.parseClashYaml(t); // BUILD 2062 (O-5): Clash YAML
    if (t[0] === '{' || t[0] === '[') {
      var jsonParsed = P.parseCustomJsonList(t);
      /* JSON-lines also starts with '{': a whole-text syntax
       * failure falls through to per-line parsing. */
      if (jsonParsed.profiles.length || !/valid JSON/.test(jsonParsed.errors[0] || '')) {
        return jsonParsed;
      }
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
      try {
        var share = shareProfile(p);
        /* BUILD 2064 (M-1): a custom profile exports as ONE
         * compact JSON line, which the JSON-lines import
         * reads back verbatim — never a multi-line block
         * that would shatter the line format. */
        if (p.protocol === 'custom' || p.protocol === 'custom-outbound') {
          return JSON.stringify(JSON.parse(share));
        }
        return share;
      } catch (e) { return ''; }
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
      return await svc('v2ray.speedTest', { configText: configText, socksPort: port, url: String(url), engine: profile.engine === 'singbox' ? 'singbox' : 'xray' });
    } catch (e) {
      if (!isMissingRouteError(e)) throw e;
    }
    var fileName = await startThrowawayCore(profile, configText, PING_PROC_NAME);
    try {
      await waitForSocks(port, 10000);
      var r = await apiPost('/api/net/speed-test', { socksPort: port, url: String(url) });
      if (!r || r.ok === false) throw new Error((r && r.error) || 'no response through the tunnel');
      return r;
    } finally {
      await stopThrowawayCore(PING_PROC_NAME, fileName);
    }
  }

  /* Validate one profile's ready-built config with the real core
   * (`xray run -test`, exit 0 = valid). Direct verb first, else the
   * throwaway-core path over proc.* verbs. */
  async function validateProfile(profile) {
    if (!P) throw new Error('v2ray subscriptions: profile support is not loaded');
    var configText = buildProbeConfig(profile, scratchPort());
    try {
      return await svc('v2ray.validateConfig', { configText: configText, engine: profile.engine === 'singbox' ? 'singbox' : 'xray' });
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

  /* BUILD 2063 (F-4): per-subscription periodic auto-update
   * scheduling — pure helpers, locked by the build2063-wf
   * suite. A record carries {autoUpdate, autoIntervalHours,
   * lastAutoAt, nextAutoAt, autoFailures, lastAutoError}.
   * Default OFF (owner law): due only when autoUpdate is
   * exactly true. Success: next = now + interval + jitter
   * (0..10 min, so subs sharing an interval never fetch in a
   * burst). Failure: exponential backoff 15m * 2^failures,
   * capped at 6 h, plus jitter. A manual update resets the
   * failure count (app.js). */
  var SUB_AUTO_INTERVALS_H = [1, 3, 6, 12, 24, 48];
  function subAutoIntervalMs(rec) {
    var h = Number(rec && rec.autoIntervalHours);
    if (!SUB_AUTO_INTERVALS_H.includes(h)) h = 24;
    return h * 3600 * 1000;
  }
  function subAutoDue(rec, at) {
    if (!rec || rec.autoUpdate !== true) return false;
    var next = Number(rec.nextAutoAt) || 0;
    if (!next) {
      var last = Number(rec.lastAutoAt || rec.lastFetchedAt || rec.updatedAt) || 0;
      return !last || (at - last) >= subAutoIntervalMs(rec);
    }
    return at >= next;
  }
  function subAutoNextAfter(rec, at, ok, rand) {
    var r = typeof rand === 'function' ? rand() : Math.random();
    var jitter = Math.floor(r * 10 * 60 * 1000);
    if (ok) return at + subAutoIntervalMs(rec) + jitter;
    var failures = Math.max(1, Number(rec && rec.autoFailures) || 1);
    var backoff = Math.min(6 * 3600 * 1000, 15 * 60 * 1000 * Math.pow(2, failures - 1));
    return at + backoff + jitter;
  }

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
    hydrateFromStore: hydrateFromStore,
    forgetProfile: forgetProfile,
    forgetProfileRef: forgetProfileRef,
    swapProfileRef: swapProfileRef,
    pingProfile: pingProfile,
    pingSubscription: pingSubscription,
    requestStop: requestStop,
    pingInFlight: function () { return pingInFlight; },
    pingState: pingState,
    pingConcurrency: pingConcurrency,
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
    SUB_AUTO_INTERVALS_H: SUB_AUTO_INTERVALS_H,
    subAutoIntervalMs: subAutoIntervalMs,
    subAutoDue: subAutoDue,
    subAutoNextAfter: subAutoNextAfter,
  };
})();
