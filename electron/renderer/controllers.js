(function(){
'use strict';
/* Engine controllers — renderer side. Engine semantics mirror the Dart
 * backends in win-work/app/lib (xray/psiphon/openvpn/warp/lantern platform
 * _windows.dart); process + TUN ownership belongs to the Ember host —
 * this app's own elevated main process (BUILD 2050: the Go service and
 * its named pipe are retired) — reached through the HTTP API
 * (svc() in this file: one fetch() route per verb, the pipe verbs'
 * names/shapes unchanged).
 * The host is the single source of truth: no fake connected states.
 *
 * Repair 2042 changes:
 *  - B-1: config-fed processes use the service's real flow —
 *    proc.start{stdin:true} → proc.write{name,line} per line →
 *    proc.close-stdin{name}. Config text is never sent as `stdin`.
 *  - H-6: 'Connected' is earned, never assumed from a spawn. After the
 *    stdin close, proc.state must show the child running AND, for
 *    SOCKS-serving engines, POST /api/net/tcp-ping (127.0.0.1, socksPort)
 *    must answer within ~15 s. Mozilla is verified by proc.state only.
 *  - WireGuard + WARP run on the service's wg.* driver
 *    (wg.start{name, confText} / wg.stop{name} / wg.state{name}); a
 *    wg.state error (e.g. unknown method) is surfaced, never faked.
 *  - EmberWarp's core pick is read at CONNECT time from
 *    window.__emberSettings, not at construction.
 * Adversarial fix round (2042 review):
 *  - C4: 'Disconnected' never reads as connected — parseStage checks
 *    it first, and liveness is exact-word equality (isConnectedWord)
 *    everywhere; Lantern connect has no Connected-on-error fallback.
 *  - W2: a tun.start must be followed by tun.state reporting 'up'
 *    (waitTunUp) before 'Connected' is earned.
 *  - W3: reconcile() adopts service-held engines at boot, with the
 *    same proofs as a fresh connect.
 *  - W5: WireGuard tunnels carry the selected profile's sanitised
 *    name; wg.stop errors surface instead of being swallowed. */

/* BUILD 2050 (spec §2.4, D2): telemetry timers run through
 * mvEvery (renderer/mv-every.js — visibility-paused, with a
 * catch-up tick on return). The fallback keeps the plain
 * cadence when the helper was not loaded (stub harnesses load
 * this file standalone). Proof loops never use this — they are
 * deadline-bounded proof machinery, not telemetry. */
function telemetryEvery(fn, ms) {
  if (typeof window !== 'undefined' && typeof window.mvEvery === 'function') return window.mvEvery(fn, ms);
  const id = setInterval(fn, ms);
  return { stop() { clearInterval(id); } };
}

// Engine folder layout (packaging contract): in the packaged build the
// engine folders sit BESIDE the app exe under appRoot (core\, xray\, …);
// in dev appRoot is the win-work repo root. window.__appRoot is set from
// app:meta at boot; exe paths are resolved lazily at call time. Before
// boot completes, fall back to the appRoot-relative folder path.
function exePath(folder, exe) {
  const root = window.__appRoot;
  if (!root) return folder + '\\' + exe;
  const sep = root.includes('\\') ? '\\' : '/';
  return root.replace(/[\\/]+$/, '') + sep + folder + sep + exe;
}
function dirPath(folder) {
  const root = window.__appRoot;
  if (!root) return folder;
  const sep = root.includes('\\') ? '\\' : '/';
  return root.replace(/[\\/]+$/, '') + sep + folder;
}
let __metaCache = null;
async function appMeta() { if (!__metaCache) __metaCache = await apiGet('/api/meta'); return __metaCache; }
// Engine-private data (daemon state, usque's config.json with
// its device key) lives under the app's userData, never beside
// the binaries.
async function userDataJoin() {
  const m = await appMeta();
  const base = String(m.userData || '').replace(/[\\/]+$/, '');
  const sep = base.includes('\\') ? '\\' : '/';
  return [base, ...Array.from(arguments)].join(sep);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- BUILD 2059 (R-HTTP): the HTTP transport ----------
 * The preload bridge is retired: the renderer reaches the host
 * over same-origin fetch() against the main-process HTTP API
 * (R-HTTP §2.2 route table) and one WebSocket push channel
 * (/ws, §2.6). One shared helper unwraps the always-200
 * envelope {ok:true, result} | {ok:false, error}: a !ok body
 * throws the error string. The token is
 * window.__EMBER_API_TOKEN__ (injected by the server into
 * index.html) and rides as the x-ember-api-token header on EVERY
 * /api call. */
function emberApiToken() {
  return (typeof window !== 'undefined' && window.__EMBER_API_TOKEN__) || '';
}
function emberApiTimeoutSignal(timeoutMs) {
  if (!timeoutMs) return undefined;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  return undefined;
}
async function apiFetch(path, opts) {
  const o = opts || {};
  const init = { method: o.method || 'GET', headers: { 'x-ember-api-token': emberApiToken() } };
  if (o.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
  }
  const signal = emberApiTimeoutSignal(o.timeoutMs);
  if (signal) init.signal = signal;
  let res;
  try {
    res = await fetch(path, init);
  } catch (e) {
    const err = new Error('Ember host unreachable for ' + path + ': ' + (e && e.message ? e.message : String(e)));
    err.code = 'HOST_UNREACHABLE';
    throw err;
  }
  if (res.status === 204) return undefined; // e.g. POST /api/protection: no reply, by design
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  if (!body || body.ok !== true) {
    throw new Error((body && body.error) || ('Ember host error for ' + path + ' (HTTP ' + res.status + ')'));
  }
  return body.result;
}
async function apiGet(path, timeoutMs) { return apiFetch(path, { method: 'GET', timeoutMs }); }
async function apiPost(path, body, timeoutMs) { return apiFetch(path, { method: 'POST', body: body === undefined ? {} : body, timeoutMs }); }
async function apiPut(path, body) { return apiFetch(path, { method: 'PUT', body: body === undefined ? {} : body }); }
async function apiDelete(path) { return apiFetch(path, { method: 'DELETE' }); }
/* POST /api/shell/open (L2): returns the bare bool the old
 * shell:open invoke returned (a refused open is false). */
async function openExternalUrl(url) {
  const r = await apiPost('/api/shell/open', { url });
  return typeof r === 'boolean' ? r : !!(r && r.opened);
}
/* ---------- BUILD 2059 (R-HTTP §2.5 P-2): the dashboard stream ----------
 * POST /api/mozilla/dashboard-stream answers SSE, one data: event
 * per NDJSON line, in order, incremental, then a final answer as
 * a DISTINCT event type (`event: final`, M5). A non-200 answer is
 * a whole answer in exactly one `event: final`. Each fetch is its
 * own stream — per-request identity (pins L7) is inherent, no
 * shared channel id is needed.
 * WHOLE-ANSWER DISCRIMINATOR (host framing, M5): the event TYPE
 * decides — a `final` event is the whole/final answer, every
 * other data event is a stream line handed to onLine. No payload
 * field is ever sniffed (the old numeric `status` sniff is
 * retired: a location line could one day carry one).
 * H1: a validation refusal arrives as a JSON envelope on HTTP
 * 200 with content-type application/json, NOT text/event-stream
 * — the reader checks the Content-Type FIRST and parses such a
 * body as the whole answer (reported as a 400 whole answer so
 * callers treat it as the refusal it is, never as a stream),
 * instead of reading it as SSE and returning a fake-success
 * {status:200, streamed:true} with zero locations painted. */
async function apiDashboardStream(method, path, body, timeoutMs, onLine) {
  let res;
  try {
    res = await fetch('/api/mozilla/dashboard-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ember-api-token': emberApiToken() },
      body: JSON.stringify({ method, path, body: body === undefined ? {} : body, timeoutMs }),
      signal: emberApiTimeoutSignal(timeoutMs),
    });
  } catch (e) {
    const err = new Error('Ember host unreachable for /api/mozilla/dashboard-stream: ' + (e && e.message ? e.message : String(e)));
    err.code = 'HOST_UNREACHABLE';
    throw err;
  }
  if (res.status !== 200) {
    let json = null, text = '';
    try { text = await res.text(); try { json = JSON.parse(text); } catch { /* text only */ } } catch { /* unreadable */ }
    return { status: res.status, json, text };
  }
  /* H1: not an SSE body — the host refused the request before
   * any stream (a JSON envelope on HTTP 200). Parse it as the
   * whole answer, never as SSE: reading it as SSE skips every
   * non-data: line and returns a fake {status:200,
   * streamed:true} with no error and no locations. */
  const contentType = (res.headers && typeof res.headers.get === 'function')
    ? String(res.headers.get('content-type') || '') : '';
  if (!/text\/event-stream/i.test(contentType)) {
    let text = '';
    try { text = await res.text(); } catch { /* unreadable */ }
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    /* A host-side validation refusal ({ok:false, error}) — or
     * the same refusal inside the envelope's result
     * ({ok:true, result:{status:0, error}}) — has no core
     * status to carry. Report it as a 400 whole answer, the
     * shape every caller already treats as a refusal with
     * the host's own words. */
    if (parsed && typeof parsed === 'object') {
      if (parsed.ok === false) return { status: 400, json: parsed, text };
      const r = parsed.result;
      if (r && typeof r === 'object' && typeof r.status === 'number' && typeof r.error === 'string') {
        return { status: 400, json: r, text };
      }
    }
    return { status: 200, json: parsed, text };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let finalAnswer = null;
  /* SSE event assembly (M5): lines accumulate until a blank
   * line; an event's type comes from its `event:` line
   * (default 'message'), its payload from its `data:` lines.
   * A `final` event ends the read with the whole answer. */
  let eventType = 'message';
  let eventData = [];
  const flushEvent = () => {
    if (!eventData.length && eventType === 'message') { eventType = 'message'; return; }
    const payload = eventData.join('\n');
    eventData = [];
    const type = eventType;
    eventType = 'message';
    if (type === 'final') {
      try { finalAnswer = JSON.parse(payload); } catch { finalAnswer = { status: 0, error: payload }; }
      return;
    }
    if (typeof onLine === 'function') onLine(payload);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const raw = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!raw) { flushEvent(); continue; }
      if (raw.startsWith('event:')) eventType = raw.slice(6).trim() || 'message';
      else if (raw.startsWith('data:')) eventData.push(raw.slice(5).trim());
      /* Any other SSE field (id:, retry:, :) is ignored. */
    }
    if (finalAnswer) break;
  }
  if (!finalAnswer && (eventData.length || eventType !== 'message')) flushEvent();
  if (finalAnswer) return finalAnswer;
  return { status: 200, streamed: true };
}
/* ---------- BUILD 2059 (R-HTTP §2.6, P-5): the single push channel ----------
 * One WebSocket to /ws?token=<token>; messages are the existing
 * {v:1, event, data} envelopes (a {type, ...} shape is accepted
 * too, for the sign-in result message). Reconnect-on-drop with
 * backoff; on reconnect the engine states are fully re-read
 * (OQ-12) so a dropped socket can never leave a stale Connected.
 * tun.state arrives over this socket but the renderer does NOT
 * trust it — it is still polled (waitTunUp), as before. */
const __wsSubs = new Map(); // event -> Set<fn>
const __wsDropListeners = new Set();
let __ws = null;
let __wsWanted = false;
let __wsReconnectTimer = null;
let __wsReconnectDelayMs = 1000;
let __wsWasOpen = false;
function __wsUrl() {
  const proto = (typeof location !== 'undefined' && location.protocol === 'https:') ? 'wss:' : 'ws:';
  const host = (typeof location !== 'undefined' && location.host) ? location.host : '127.0.0.1:35281';
  return proto + '//' + host + '/ws?token=' + encodeURIComponent(emberApiToken());
}
function __wsNotifyDrop() { for (const fn of Array.from(__wsDropListeners)) { try { fn(); } catch { /* listener-only */ } } }
function __wsDispatch(msg) {
  if (!msg || typeof msg !== 'object') return;
  const type = msg.event || msg.type;
  if (!type) return;
  const data = msg.data !== undefined ? msg.data : msg;
  const subs = __wsSubs.get(type);
  if (!subs) return;
  for (const fn of Array.from(subs)) { try { fn(data); } catch { /* a subscriber must never take the socket down */ } }
}
function __wsConnect() {
  if (!__wsWanted || __ws) return;
  if (typeof WebSocket === 'undefined') return;
  let sock;
  try { sock = new WebSocket(__wsUrl()); } catch { __wsScheduleReconnect(); return; }
  __ws = sock;
  sock.onopen = () => {
    __wsReconnectDelayMs = 1000;
    const wasDrop = __wsWasOpen;
    __wsWasOpen = true;
    if (wasDrop) __wsRereadEngineStates();
  };
  sock.onmessage = ev => {
    let msg = null;
    try { msg = JSON.parse(ev.data); } catch { return; }
    __wsDispatch(msg);
  };
  const onGone = () => {
    if (__ws !== sock) return;
    __ws = null;
    const wasOpen = __wsWasOpen;
    __wsWasOpen = false;
    if (wasOpen) __wsNotifyDrop();
    __wsScheduleReconnect();
  };
  sock.onclose = onGone;
  sock.onerror = () => { try { sock.close(); } catch { /* already gone */ } };
}
function __wsScheduleReconnect() {
  if (!__wsWanted || __wsReconnectTimer || __ws) return;
  __wsReconnectTimer = setTimeout(() => {
    __wsReconnectTimer = null;
    __wsConnect();
  }, __wsReconnectDelayMs);
  __wsReconnectDelayMs = Math.min(__wsReconnectDelayMs * 2, 5000);
}
/* OQ-12: after a drop, re-read every engine's real state from its
 * own proof surface and demote a stale Connected — never promote
 * from here (boot adoption owns that). */
async function __wsRereadEngineStates() {
  for (const eng of ['v2ray', 'mozilla', 'lantern']) {
    try {
      const real = await readRealState(eng);
      if (!real || !real.word) continue;
      if (isConnectedWord(engineState.get(eng)) && !isConnectedWord(real.word)) {
        if (eng === 'lantern' && controllers.lantern) controllers.lantern.daemonRunning = false;
        engineState.set(eng, real.word);
      }
    } catch { /* a failed re-read leaves the word alone — the next poll owns it */ }
  }
}
function subscribePush(event, fn) {
  if (!__wsSubs.has(event)) __wsSubs.set(event, new Set());
  __wsSubs.get(event).add(fn);
  __wsWanted = true;
  __wsConnect();
  return () => {
    const s = __wsSubs.get(event);
    if (s) s.delete(fn);
  };
}
function onWsDrop(fn) { __wsDropListeners.add(fn); return () => __wsDropListeners.delete(fn); }
function isWsOpen() { return !!(__ws && __ws.readyState === WebSocket.OPEN); }
/* ---------- BUILD 2059 (R-HTTP §2.5 P-3): the Mozilla sign-in view ----------
 * POST /api/mozilla/signin-view {url} returns {viewId} at once;
 * the result ({code, state, error} / null on user close /
 * {superseded:true}) arrives over the WS as
 * {type:'mozilla.signinView', viewId, result} (or the {v:1,
 * event, data} envelope form). Fallback when the WS is down (or
 * drops mid-wait): long-poll GET
 * /api/mozilla/signin-view/:viewId/result until it carries a
 * settled result (a {pending:true} body means "still waiting").
 * The view id is tracked so the flow's settle close can name its
 * own window (pins L10). */
let __currentSignInViewId = null;
function mozillaSignInViewId() { return __currentSignInViewId; }
async function __longPollSignInViewResult(viewId) {
  const deadline = Date.now() + MOZILLA_SIGNIN_TIMEOUT_MS;
  for (;;) {
    let res = null;
    let transportDown = false;
    try { res = await apiGet('/api/mozilla/signin-view/' + encodeURIComponent(viewId) + '/result'); }
    /* H4: a TRANSPORT failure (the Ember host did not answer)
     * is retried until the deadline — the old code resolved
     * null on ANY throw, so a transient host blip read as
     * "the user closed the view". Any other failure (an
     * envelope refusal, e.g. an unknown/expired view id)
     * still resolves null at once: retrying a dead view for
     * fifteen minutes would be worse than the old behaviour. */
    catch (e) {
      if (e && e.code === 'HOST_UNREACHABLE') transportDown = true;
      else return null;
    }
    if (transportDown) {
      if (Date.now() >= deadline) return null;
      await sleep(Math.min(1000, Math.max(0, deadline - Date.now())));
      continue;
    }
    if (res && typeof res === 'object' && res.pending === true) {
      if (Date.now() >= deadline) return null;
      await sleep(Math.min(1000, Math.max(0, deadline - Date.now())));
      continue;
    }
    return res;
  }
}
async function mozillaSignInView(url) {
  const res = await apiPost('/api/mozilla/signin-view', { url });
  const viewId = (res && typeof res === 'object') ? res.viewId : res;
  if (typeof viewId !== 'number') throw new Error('The Mozilla sign-in view did not return a view id.');
  __currentSignInViewId = viewId;
  return await new Promise(resolve => {
    let done = false;
    let unsub = null, unsubDrop = null;
    const finish = v => {
      if (done) return;
      done = true;
      if (unsub) unsub();
      if (unsubDrop) unsubDrop();
      if (__currentSignInViewId === viewId) __currentSignInViewId = null;
      resolve(v);
    };
    /* H4: the settle can land BETWEEN the POST's return and
     * this subscribe — a supersede push emitted before any
     * subscriber exists is dispatched to nobody and lost
     * forever, and the promise below would never resolve.
     * After subscribing, re-check the CURRENT view id: if
     * this view is no longer current (superseded, or closed
     * while the subscribe was in flight), the settle is
     * already recorded — fall through to the long-poll,
     * which answers a settled view at once. A failed
     * re-check stays on the WS: the push may still arrive. */
    /* The long-poll answers the ROUTE shape {viewId, result}
     * (or {viewId, pending:true} while waiting) — the flow
     * consumes the BARE result (viewResult.superseded,
     * !viewResult on user close), exactly as the WS path
     * resolves it. Unwrap here, on every long-poll call
     * site: resolving the wrapper would read a supersede as
     * "not superseded" and a user close as a success-shaped
     * object. */
    const finishLongPoll = (r) => finish(r && typeof r === 'object' && 'result' in r ? r.result : r);
    const fallBackToLongPoll = () => {
      if (unsub) { unsub(); unsub = null; }
      if (unsubDrop) { unsubDrop(); unsubDrop = null; }
      __longPollSignInViewResult(viewId).then(finishLongPoll);
    };
    if (isWsOpen()) {
      unsub = subscribePush('mozilla.signinView', data => {
        const d = (data && typeof data === 'object') ? data : {};
        if (d.viewId === viewId) finish('result' in d ? d.result : d);
      });
      unsubDrop = onWsDrop(() => {
        if (unsub) { unsub(); unsub = null; }
        __longPollSignInViewResult(viewId).then(finishLongPoll);
      });
      apiGet('/api/mozilla/signin-view/current').then(cur => {
        if (done) return;
        if (cur && typeof cur === 'object' && cur.viewId !== viewId) fallBackToLongPoll();
      }).catch(() => { /* re-check failed: stay on the WS */ });
    } else {
      __longPollSignInViewResult(viewId).then(finishLongPoll);
    }
  });
}

// Exact flags live in this one config object (engine-build doc contract).
// folder = the engine folder beside the app exe; exe = the binary inside it.
// verifySocks: the engine serves SOCKS on socksPort, so 'Connected'
// requires a real TCP answer there. Mozilla serves no SOCKS we may
// claim — it is verified by proc.state only.
const ENGINE_CFG = {
  v2ray:    { proc: 'xray',       folder: 'xray',      exe: 'xray.exe',             args: ['run', '-config', 'stdin:'], socksPort: 10808, verifySocks: true },
  mozilla:  { proc: 'mozilla',    folder: 'core',      exe: 'firefox-vpn-core.exe', args: [],                          socksPort: 10810, verifySocks: false }, // args are built at start: ['-app','-data-dir',<mozillaDataDir>] (MozillaController.start)
  singbox:  { proc: 'singbox',    folder: 'singbox',   exe: 'sing-box.exe',         argsFn: SingboxArgs,              socksPort: 20862, verifySocks: true },
  lantern:  { proc: 'lanternd',   folder: 'lantern',   exe: 'lanternd.exe',         args: [],                          socksPort: 0, verifySocks: false },
};
/* sing-box takes its config from a FILE (no stdin mode): the args
 * are built at start time from the absolute path main.js wrote the
 * generated config to (ember:writeEngineConfig — see SingboxEngine). */
function SingboxArgs(opts) {
  const p = opts && opts.configPath;
  if (!p) throw new Error('sing-box start needs a config file path (SingboxEngine writes the config first).');
  return ['run', '-c', String(p)];
}
const TUN_EXE = 'ember-tun-bridge.exe'; // lives in core\ beside firefox-vpn-core.exe
const STAGES = ['starting', 'registering', 'connecting', 'connected', 'reconnecting', 'disconnected', 'failed'];
const VERIFY_TIMEOUT_MS = 15000;
const TUN_VERIFY_TIMEOUT_MS = 10000;

/* The ONLY test for "this engine is live": the state word must be
 * exactly 'Connected' (case-insensitive equality). A substring or
 * regex test is forbidden here — 'Disconnected' contains
 * 'connected' and must never read as live (audit C4). */
function isConnectedWord(word) {
  return String(word || '').trim().toLowerCase() === 'connected';
}

/* BUILD 2049 (Item 4, D-7): the shared connect-generation token
 * (Psiphon's S-3 pattern, generalised). start/stop both bump;
 * a connect captures its generation and re-checks it at every
 * await checkpoint — a superseded connect aborts as CANCELLED
 * (word → Idle, no dialog), never as a failure and never by
 * stamping Connected over a newer user intent. */
function connectCancelledError(label) {
  const e = new Error(label + ' connect cancelled (a newer start or a stop superseded it).');
  e.cancelled = true;
  return e;
}
class ConnectGeneration {
  constructor() { this.gen = 0; }
  bump() { return ++this.gen; }
  capture() { return this.gen; }
  stale(gen) { return gen !== this.gen; }
}
/* The honesty-gate fetch: a real HTTPS fetch through the engine's
 * own SOCKS, via the SAME speedTest bridge. */
const SOCKS_PROOF_URL = 'https://speed.cloudflare.com/__down?bytes=1000';
async function fetchThroughSocksProof(socksPort, label) {
  const r = await apiPost('/api/net/speed-test', { socksPort, url: SOCKS_PROOF_URL })
    .catch(e => ({ ok: false, error: String(e.message || e) }));
  if (!r || !r.ok) {
    throw new Error(label + ' reported its tunnel up, but a real HTTPS fetch through its SOCKS (127.0.0.1:' +
      socksPort + ') failed: ' + ((r && r.error) || 'unknown error'));
  }
  return r;
}
/* shell.log from the controllers (app.js's shellLog is the same
 * verb): fire-and-forget instrumentation into service.log. */
function shellLogSvc(line) {
  try {
    const p = svc('shell.log', { line: String(line) });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* instrumentation only */ }
}

class EngineState {
  constructor() { this.map = {}; this.listeners = []; }
  set(engine, word) {
    const w = String(word || 'Idle');
    if (this.map[engine] === w) return;
    this.map[engine] = w; this.listeners.forEach(f => f(engine, w));
  }
  get(engine) { return this.map[engine] || 'Idle'; }
  on(fn) { this.listeners.push(fn); }
  anyLive() { return Object.values(this.map).some(isConnectedWord); }
}
const engineState = new EngineState();

/* The svc:call family over HTTP (R-HTTP §2.2 A/B/F/H/I): one route
 * per verb — never a generic /api/call. */
async function svc(method, params) {
  const p = params || {};
  switch (method) {
    case 'proc.start': return apiPost('/api/proc/start', p);
    case 'proc.stop': return apiPost('/api/proc/stop', p);
    case 'proc.state': return apiGet('/api/proc/' + encodeURIComponent(p.name) + '/state');
    case 'proc.states': return apiGet('/api/proc/states');
    case 'proc.write': return apiPost('/api/proc/' + encodeURIComponent(p.name) + '/stdin', { line: p.line });
    case 'proc.close-stdin': return apiPost('/api/proc/' + encodeURIComponent(p.name) + '/stdin-close', {});
    case 'tun.start': return apiPost('/api/tun/start', p);
    case 'tun.stop': return apiPost('/api/tun/stop', p);
    case 'tun.state': return apiGet('/api/tun/state');
    case 'lantern.start': return apiPost('/api/lantern/start', p);
    case 'lantern.stop': return apiPost('/api/lantern/stop', p);
    case 'lantern.state': return apiGet('/api/lantern/state');
    case 'lantern.call': return apiPost('/api/lantern/call', p);
    case 'killswitch.arm': return apiPost('/api/killswitch/arm', p);
    case 'killswitch.disarm': return apiPost('/api/killswitch/disarm', p);
    case 'killswitch.state': return apiGet('/api/killswitch/state');
    /* BUILD 2060 (engine-2060-v2ray) — the v2ray family. The host side
     * (host/integration.js v2ray family → host/v2ray-manager.js) is
     * wired; the matching /api/v2ray/* routes in host/http-api.js are
     * a coordinator step (shared file) — until they land, these calls
     * answer HTTP 404 and renderer/v2ray-subs.js falls back to the
     * throwaway-core path over the existing proc.* verbs. */
    case 'v2ray.fetchSubscription': return apiPost('/api/v2ray/fetch-subscription', p);
    case 'v2ray.pingProfile': return apiPost('/api/v2ray/ping-profile', p);
    case 'v2ray.speedTest': return apiPost('/api/v2ray/speed-test', p);
    case 'v2ray.validateConfig': return apiPost('/api/v2ray/validate-config', p);
    case 'v2ray.readStats': return apiPost('/api/v2ray/stats', p);
    case 'shell.log': return apiPost('/api/shell/log', p);
    case 'shell.logTail': return apiGet('/api/shell/log-tail');
    default: throw new Error('Unknown service method: ' + method);
  }
}

/* Capture mode (FIX-ROUND4): the single source is the canonical
 * settings object app.js publishes as window.__emberSettings —
 * the same accessor WarpEngine.pickCfg, ByeDpiController and
 * RegionHopController already read. settings.tunMode defaults
 * TRUE (app.js SETTING_DEFAULTS), so Proxy mode is exactly
 * tunMode === false. An explicit opts.proxyMode (a boolean)
 * overrides the setting for that one call — app.js's
 * toggleConnect passes it from settingGet('tunMode'), and the
 * stub test drives it directly; when it is absent every path
 * (fresh connect, WarpEngine's internal start, boot adoption)
 * resolves the mode from the setting, so no call site can drift
 * from the setting the user picked. */
function captureProxyMode(opts) {
  if (opts && opts.proxyMode !== undefined) return !!opts.proxyMode;
  const s = window.__emberSettings || {};
  return s.tunMode === false;
}

/* Feed a config text to a just-started proc, line by line, then close
 * its stdin — the service's config-fed flow (B-1). */
async function feedConfig(name, configText) {
  const lines = String(configText).replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) await svc('proc.write', { name, line });
  await svc('proc.close-stdin', { name });
}

/* Poll proc.state until the child reports running — AND STAYS
 * running across a dwell (BUILD 2044, coordinator finding): the
 * service creates the record Running:true at spawn, so the first
 * running poll proves nothing about a child that dies within
 * milliseconds (the bare-spawned Psiphon ConsoleClient did exactly
 * that, and the connect then died later at waitTunUp with a
 * misleading TUN error). 'Running' is earned only when two polls
 * spanning >= PROC_RUNNING_DWELL_MS both report running; a child
 * that exits inside the dwell fails HERE, with its exit code. */
const PROC_RUNNING_DWELL_MS = 1500;
async function waitProcRunning(name, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  let firstRunningAt = 0;
  while (Date.now() < deadline) {
    last = await svc('proc.state', { name });
    if (last && last.running) {
      if (!firstRunningAt) firstRunningAt = Date.now();
      else if (Date.now() - firstRunningAt >= PROC_RUNNING_DWELL_MS) return last;
    } else {
      firstRunningAt = 0;
      if (last && last.running === false && (last.exitCode !== undefined && last.exitCode !== null)) {
        throw new Error('process exited during start (code ' + last.exitCode + ')');
      }
    }
    await sleep(400);
  }
  throw new Error('process did not report running within ' + Math.round(timeoutMs / 1000) + ' s');
}

/* Poll the loopback SOCKS port until something accepts a TCP
 * connection there. Uses the main-process bridge
 * POST /api/net/tcp-ping {host, port, timeoutMs} → {ok, ms|error}. */
async function waitSocksAnswer(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = 'no answer';
  let firstOkAt = 0;
  while (Date.now() < deadline) {
    const r = await apiPost('/api/net/tcp-ping', { host: '127.0.0.1', port, timeoutMs: 1500 }).catch(e => ({ ok: false, error: String(e.message || e) }));
    if (r && r.ok) {
      // BUILD 2044 dwell (same shape as waitProcRunning): one
      // answered ping can come from a child that is already dying;
      // the port must still answer ~750 ms later.
      if (!firstOkAt) firstOkAt = Date.now();
      else if (Date.now() - firstOkAt >= 750) return r;
    } else {
      firstOkAt = 0;
      if (r && r.error) lastErr = r.error;
    }
    await sleep(400);
  }
  throw new Error('SOCKS port ' + port + ' did not answer within ' + Math.round(timeoutMs / 1000) + ' s (' + lastErr + ')');
}

/* Poll tun.state until the bridge session reports 'up' (audit W2):
 * tun.start returning is not proof — the service reports the session
 * 'starting' first, and a bridge that fails to raise the adapter
 * never reaches 'up'. A 'down'/'failed' reading fails fast. */
async function waitTunUp(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await svc('tun.state', {});
    const st = String((last && last.state) || '').toLowerCase();
    if (st === 'up') return last;
    if (st === 'down' || st === 'failed') {
      throw new Error('TUN bridge failed to come up: ' + ((last && last.message) || st));
    }
    await sleep(400);
  }
  throw new Error('TUN bridge did not report up within ' + Math.round(timeoutMs / 1000) +
    ' s (last state: ' + (last ? String(last.state || 'unknown') : 'no answer') + ')');
}

class ProcEngine {
  constructor(engine, cfg) { this.engine = engine; this.cfg = cfg; this.running = false; this.tunRaised = false;
    /* BUILD 2049 (Item 4, D-7/D-8): the shared connect
     * generation + single-flight connect entry. _connectFlight
     * is the ONE in-flight start attempt — a second start()
     * caller (funnel or page) JOINS it instead of issuing a
     * competing proc.start the service would refuse. */
    this._gen = new ConnectGeneration();
    this._connectFlight = null;
  }
  /* D-8: single-flight wrapper around start(). The flight is
   * registered synchronously (before the first await), so
   * same-tick callers share it; it clears when the attempt
   * settles, so a later call starts afresh. */
  start(extraArgs, configText, opts) {
    if (this._connectFlight) return this._connectFlight;
    const p = this._startImpl(extraArgs, configText, opts);
    this._connectFlight = p;
    const clear = () => { if (this._connectFlight === p) this._connectFlight = null; };
    p.then(clear, clear);
    return p;
  }
  /* start(extraArgs, configText, opts): when configText is given the proc is
   * started with stdin:true and the text is fed via proc.write +
   * proc.close-stdin; without it, no stdin key is sent at all.
   * Capture mode (FIX-ROUND4): in Proxy mode (captureProxyMode —
   * opts.proxyMode, else settings.tunMode === false) the TUN
   * bridge is NOT raised: no tun.start, no waitTunUp; 'Connected'
   * is earned by proc.state running plus, when verifySocks, the
   * SOCKS proof alone. The TUN path below is otherwise unchanged. */
  async _startImpl(extraArgs, configText, opts) {
    const gen = this._gen.bump();
    engineState.set(this.engine, 'Starting');
    const proxyMode = captureProxyMode(opts);
    this.tunRaised = false;
    const baseArgs = typeof this.cfg.argsFn === 'function' ? this.cfg.argsFn(opts || {}) : (this.cfg.args || []);
    const params = { name: this.cfg.proc, exe: exePath(this.cfg.folder, this.cfg.exe),
      args: [...baseArgs, ...(extraArgs || [])] };
    // BUILD 2044: opts.env / opts.workDir pass through to the
    // service's procSpec (manager.go Env, merged over the service
    // environment by exec_launcher.go) — Aether's whole contract
    // is env-carried; no other engine sets them.
    if (opts && opts.env) params.env = opts.env;
    if (opts && opts.workDir) params.workDir = opts.workDir;
    if (configText !== undefined && configText !== null) params.stdin = true;
    // BUILD 2048 fix-round F: opts.stdin asks for a real stdin
    // pipe WITHOUT a config text to feed — Mozilla's core only
    // engages its parent-death watch + polite stop when its
    // stdin is a pipe (core/internal/desktop/app.go watchParent,
    // active when stdinIsPipe; the service's procSpec field is
    // the boolean `stdin`, manager.go — the 2041 mismatch was
    // sending this field in the wrong shape).
    if (opts && opts.stdin) params.stdin = true;
    await svc('proc.start', params);
    if (this._gen.stale(gen)) {
      // D-7: superseded while the spawn was in flight — tear
      // down what this attempt started and settle as cancelled.
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false; engineState.set(this.engine, 'Idle');
      throw connectCancelledError(this.engine);
    }
    if (params.stdin && configText !== undefined && configText !== null) await feedConfig(this.cfg.proc, configText);
    try {
      await waitProcRunning(this.cfg.proc, 8000);
      if (this.cfg.socksPort) {
        /* BUILD 2052 (W4): proof-before-TUN. The OLD (Flutter)
         * host raised Psiphon's TUN bridge ONLY after the tunnel
         * was proven ("only now is it CONNECTED" —
         * psiphon_platform_windows.dart _activateRouting). The
         * Electron order (bridge up, then proof) routed the whole
         * machine into a SOCKS with zero tunnels AND made the
         * core restart its own establishment under
         * networkType=VPN when the adapter appeared mid-dial
         * (owner's 2051 log, 15:09:03–15:09:06Z). An engine that
         * passes opts.proofBeforeTun runs its SOCKS + extra
         * proofs FIRST; the bridge rises only on a proven
         * tunnel. Every other engine keeps the original order. */
        const proofFirst = !!(opts && opts.proofBeforeTun && typeof opts.extraProof === 'function');
        if (proofFirst) {
          if (this.cfg.verifySocks) await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
          await opts.extraProof();
          if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
        }
        if (!proxyMode) {
          this.tunRaised = true;
          await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
            socksPort: this.cfg.socksPort, skip: [this.cfg.exe] });
          // The TUN session must prove itself up before 'Connected'
          // is earned (audit W2) — for every TUN user, Mozilla
          // included (its only other proof is proc.state).
          await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
        }
        if (!proofFirst) {
          if (this.cfg.verifySocks) await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
          // BUILD 2047 (item 8): an engine-specific extra proof,
          // run INSIDE the same try (its failure tears down exactly
          // like any other proof failure). Psiphon uses it for its
          // tunnel-count + real-fetch honesty gate: TUN-up + SOCKS
          // answers were never sufficient proof for Psiphon.
          if (opts && typeof opts.extraProof === 'function') await opts.extraProof();
        }
      }
      if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
    } catch (e) {
      // Verification failed: tear down what we started so a failed
      // connect never leaves a half-up engine behind, then report.
      // tun.stop only when this start actually raised (or tried to
      // raise) the bridge — stop mirrors start exactly.
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false;
      // D-7: a cancelled connect settles Idle, never Failed —
      // including a stop() that landed while a proof was still
      // pending (the generation went stale mid-flight): the
      // late failure is normalised to the cancelled error so
      // the funnel paints the cancel, not a failure.
      if ((e && e.cancelled) || this._gen.stale(gen)) {
        engineState.set(this.engine, 'Idle');
        throw (e && e.cancelled) ? e : connectCancelledError(this.engine);
      }
      engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.running = true; engineState.set(this.engine, 'Connected');
  }
  async stop() {
    // D-7: a stop supersedes any in-flight connect generation.
    this._gen.bump();
    /* BUILD 2049 WS-C (review Low): the stop clears the
     * single-flight connect entry — otherwise a stop during
     * the flight leaves the next tap JOINING the cancelled
     * attempt's promise (it would settle as that attempt did)
     * instead of starting a fresh connect. The in-flight
     * promise's own clear-guard (`=== p`) keeps it from
     * clobbering a newer flight when it settles. */
    this._connectFlight = null;
    engineState.set(this.engine, 'Stopping');
    // BUILD 2048 (scan F-15d): stop() honesty, the WgEngine
    // pattern — a stop the service REFUSES must not paint Idle
    // while the child/TUN may still be up. On error the engine
    // stays marked running, the word is 'Failed', and the error
    // RETHROWS to the caller. tun.stop only for a session this
    // engine actually raised (this.tunRaised, set by start): in
    // Proxy mode there is no TUN session to stop.
    try {
      if (this.tunRaised) { await svc('tun.stop', { name: this.cfg.proc }); this.tunRaised = false; }
      await svc('proc.stop', { name: this.cfg.proc });
    } catch (e) {
      this.running = true; engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.running = false; engineState.set(this.engine, 'Idle');
  }
  async toggle(extraArgs, configText, opts) { return this.running ? this.stop() : this.start(extraArgs, configText, opts); }
}


/* sing-box second core (repair 2042, SINGBOX): serves the profiles
 * Xray cannot speak (hysteria2 / tuic / naive / snell / anytls —
 * profiles.js buildSingboxConfig). sing-box reads a config FILE, so
 * startWithConfig writes the generated JSON through main's
 * ember:writeEngineConfig IPC (userData/engine-configs/) and starts
 * the proc with args ['run','-c',<path>] (ENGINE_CFG.singbox.argsFn).
 * The engine word is 'v2ray': a sing-box session IS the V2Ray page's
 * session (its connect pill, rail word and TUN/SOCKS proofs are the
 * ProcEngine ones). Traffic accounting is NOT available: the Xray
 * metrics poller reads 127.0.0.1:49201/debug/vars, which sing-box
 * does not serve — the session simply reports no counters. */
class SingboxEngine extends ProcEngine {
  constructor() { super('v2ray', ENGINE_CFG.singbox); }
  async startWithConfig(configText, opts) {
    const written = await apiPost('/api/engine-configs', { name: 'singbox-config.json', text: String(configText) });
    const configPath = typeof written === 'string' ? written : (written && written.path);
    if (!configPath) throw new Error('The sing-box config file was not written.');
    // Forward the caller's opts (proxyMode included) alongside the
    // config path ProcEngine's argsFn needs (FIX-ROUND4).
    return super.start([], null, { ...(opts || {}), configPath });
  }
}





// Lantern: radiance full-VPN owns its TUN — the service daemon driver
// (lantern.start/stop/state) + allow-listed lantern.call endpoints only:
// GET /vpn/status, POST /vpn/connect, POST /vpn/disconnect,
// GET /server/selected, POST /server/selected, GET /servers.
// lantern.call resolves to {status, body}; we surface the daemon's body.
/* BUILD 2049 (Item 4, D-1): radiance's GET /vpn/status answers
 * a BARE JSON STRING — the wire body is `"connected"`, not an
 * object (radiance ipc/server.go writeJSON over the string type
 * VPNStatus; its own client decodes a string). The word IS the
 * body. An object carrying the word is also accepted for
 * robustness, but the string is the contract. Returns the
 * lower-cased word, or '' when the body carries none. */
function lanternStatusWord(body) {
  if (typeof body === 'string') return body.trim().toLowerCase();
  if (body && typeof body === 'object') {
    const w = body.state || body.status;
    return typeof w === 'string' ? w.trim().toLowerCase() : '';
  }
  return '';
}
/* The daemon's status vocabulary painted in the shell's word
 * case (exact-word discipline, C4 — never substring). */
function lanternPaintWord(word) {
  switch (word) {
    case 'connected': return 'Connected';
    case 'connecting': return 'Connecting';
    case 'disconnecting': return 'Disconnecting';
    case 'disconnected': return 'Idle';
    case 'restarting': return 'Reconnecting';
    case 'error': return 'Failed';
    default: return '';
  }
}
const LANTERN_CONNECT_BUDGET_MS = 240000;
const LANTERN_DISCONNECT_BUDGET_MS = 30000;
class LanternEngine {
  constructor() { this.engine = 'lantern'; this.daemonRunning = false; this._daemonStartPromise = null;
    /* BUILD 2049 (Item 4): the truthful `running` accessor the
     * funnel's F-17 stop-honesty reads — derived from the LAST
     * DAEMON WORD (kept current by connect/disconnect/status
     * polls), never from a call's fate. daemonRunning stays the
     * daemon-PROCESS flag. Poll budgets are test seams (0 =
     * the D-4/D-6 defaults). */
    this._vpnWord = '';
    this._gen = new ConnectGeneration();
    this._connectFlight = null; this._disconnectFlight = null;
    this.connectBudgetMs = 0; this.disconnectBudgetMs = 0;
    this.pollPauseMs = 0;      // 0 = 1500 (inside the 1–2 s band)
  }
  get running() { return this._vpnWord === 'connected'; }
  /* The daemon's last known VPN word ('' = never read). */
  get vpnWord() { return this._vpnWord; }
  _noteStatusWord(word) {
    if (word) this._vpnWord = word;
    return word;
  }
  /* One status read through the REAL parser (D-1). */
  async _statusWord() {
    const st = await this.call('GET', '/vpn/status');
    return this._noteStatusWord(lanternStatusWord(st));
  }
  async call(method, path, body) {
    const r = await svc('lantern.call', { method, path, body: body || null });
    if (r && typeof r === 'object' && 'status' in r && 'body' in r) {
      if (r.status >= 400) throw new Error('Lantern daemon HTTP ' + r.status);
      return typeof r.body === 'string' ? safeJson(r.body) : r.body;
    }
    return r;
  }
  /* ADVERSARIAL FIX (2048 review S-6): single-flight — the
   * connect tap and the status/servers refresh can call
   * startDaemon concurrently; without a memo both see
   * not-running and both issue lantern.start, and the second
   * call's refusal paints a spurious Failed on a healthy
   * daemon. Concurrent callers share ONE in-flight attempt;
   * the memo clears when it settles, so a later call verifies
   * (and may spawn) afresh. */
  async startDaemon() {
    // The memo is assigned synchronously in this body (before
    // any await), so concurrent callers in the same tick still
    // share the one attempt.
    if (this._daemonStartPromise) return this._daemonStartPromise;
    const p = this._startDaemonOnce();
    this._daemonStartPromise = p;
    const clear = () => { if (this._daemonStartPromise === p) this._daemonStartPromise = null; };
    p.then(clear, clear);
    return p;
  }
  async _startDaemonOnce() {
    // BUILD 2048 (item 2): ensure-spawn — the SERVICE is the only
    // authority on whether the daemon runs, so verify with
    // lantern.state EVERY time. The 2047 shell short-circuited on
    // this renderer-local daemonRunning flag: the daemon died on
    // its own (dirsecurity exit), nothing cleared the flag, and
    // every later connect went straight to lantern.call →
    // "daemon is not running", even across a service restart.
    // Running per the service → adopt and return; not running →
    // spawn, regardless of the local flag or the engine's state
    // word (Failed included).
    let st = null;
    try { st = await this.daemonState(); } catch { st = null; }
    if (st && st.running) { this.daemonRunning = true; return; }
    this.daemonRunning = false;
    // Full-VPN radiance: it owns its TUN (no SOCKS env, no
    // bridge). The service adds _LANTERND_CHILD=1 and owns the
    // lifecycle. BUILD 2047 (item 7) + BUILD 2048 (item 1): the
    // data dir is radiance's OWN default, %ProgramData%\Lantern,
    // whose path the main bridge now merely COMPUTES
    // (ember:prepareLanternData performs no filesystem writes —
    // a user-owned dir there is exactly what radiance's
    // dirsecurity rejects); preparation/ownership belongs to
    // the SYSTEM service inside lantern.start. A bridge failure
    // surfaces honestly — the daemon is never spawned against
    // an unprepared dir.
    const prep = await apiGet('/api/lantern/data-dir');
    if (!prep || !prep.ok || !prep.dataDir) {
      throw new Error('Lantern data dir could not be prepared: ' + ((prep && prep.error) || 'unknown error'));
    }
    const dataDir = prep.dataDir;
    const sep = dataDir.includes('\\') ? '\\' : '/';
    await svc('lantern.start', { exe: exePath(ENGINE_CFG.lantern.folder, ENGINE_CFG.lantern.exe),
      args: ['run', '--data-path', dataDir, '--log-path', dataDir + sep + 'logs'],
      env: {}, workDir: dirPath(ENGINE_CFG.lantern.folder) });
    this.daemonRunning = true;
  }
  async daemonState() { return svc('lantern.state', {}); }
  /* BUILD 2049 WS-C (review Low): a page/status read refreshes
   * the controller's cached _vpnWord — the truthful `running`
   * accessor the funnel's stop-honesty reads must follow the
   * daemon's word wherever the shell last READ it, not only
   * where connect/disconnect polled it. */
  async status() {
    await this.startDaemon();
    const r = await this.call('GET', '/vpn/status');
    this._noteStatusWord(lanternStatusWord(r));
    return r;
  }
  async servers() { await this.startDaemon(); return this.call('GET', '/servers'); }
  async selected() { return this.call('GET', '/server/selected'); }
  /* D-8: single-flight connect/disconnect entries — any caller
   * (funnel or page) joins the in-flight attempt. */
  connect(serverId) {
    if (this._connectFlight) return this._connectFlight;
    const p = this._connectImpl(serverId);
    this._connectFlight = p;
    const clear = () => { if (this._connectFlight === p) this._connectFlight = null; };
    p.then(clear, clear);
    return p;
  }
  disconnect() {
    if (this._disconnectFlight) return this._disconnectFlight;
    const p = this._disconnectImpl();
    this._disconnectFlight = p;
    const clear = () => { if (this._disconnectFlight === p) this._disconnectFlight = null; };
    p.then(clear, clear);
    return p;
  }
  /* BUILD 2049 (Item 4, D-4): connect resolves by POLLING the
   * daemon's real status surface every 1–2 s under a 240 s
   * budget (MLMVPN's proven Lantern patience on this network
   * class). The connect CALL is only the attempt's trigger:
   * its return, error, or timeout all mean "attempt in
   * progress" and the poll decides. Terminal words: connected
   * → Connected; disconnected/error → Failed with the daemon's
   * word; budget expiry still connecting → Failed naming the
   * budget and the last word. (WS-A: the service's /vpn/connect
   * ctx is 300 s, so the service cannot cancel a daemon connect
   * inside this budget.) */
  async _connectImpl(serverId) {
    const gen = this._gen.bump();
    engineState.set('lantern', 'Connecting');
    const budget = this.connectBudgetMs || LANTERN_CONNECT_BUDGET_MS;
    const pause = this.pollPauseMs || 1500;
    const deadline = Date.now() + budget;
    let lastWord = '';
    try {
      await this.startDaemon();
      if (serverId) await this.call('POST', '/server/selected', { id: serverId });
      if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
      /* BUILD 2049 WS-C (review M-3): the connect POST is
       * ISSUED, not awaited — main caps lantern.call at 90 s,
       * so awaiting it (even with the D-4 catch) held the
       * status poll hostage for up to 90 s while the daemon
       * typically connects in ~20 s: the poll starts NOW, and
       * the call's late settlement is only logged/reconciled,
       * never gating the poll. Its rejection is caught on the
       * floating promise, so nothing escapes unhandled. */
      const connectCall = this.call('POST', '/vpn/connect', {});
      /* BUILD 2052 (W2): the verdict gate the 2049 shape missed.
       * While the connect POST is IN FLIGHT, a status read of
       * "disconnected" (or "error") is the daemon's PRE-connect
       * state, not a verdict — on the owner's PC the first poll
       * answered "disconnected" at +0.27 s while the POST was
       * still running, the loop resolved FAILED at +0.37 s, and
       * the call then settled ok at +14 s behind a "failed"
       * label. Terminal words are honoured ONLY after the call
       * settles; before that they paint Connecting and the poll
       * continues for the full budget. */
      let connectSettled = false;
      connectCall.then(
        () => { connectSettled = true; shellLogSvc('shell lantern connect call settled ok (the status poll owns the verdict)'); },
        e => {
          connectSettled = true;
          shellLogSvc('shell lantern connect call settled with an error (polling decides): ' +
            String((e && e.message) || e));
        });
      void connectCall;
      for (;;) {
        if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
        let word = '';
        try { word = await this._statusWord(); } catch { word = ''; }
        if (word) {
          lastWord = word;
          if (word === 'connected') {
            engineState.set('lantern', 'Connected');
            return { ok: true, word };
          }
          if ((word === 'disconnected' || word === 'error') && connectSettled) {
            engineState.set('lantern', 'Failed');
            throw new Error('Lantern daemon reported "' + word + '" — the connect did not come up.');
          }
          if (word === 'disconnected' || word === 'error') {
            // The connect call is still in flight: this word is
            // the pre-connect state — keep waiting (W2).
            engineState.set('lantern', 'Connecting');
            if (Date.now() >= deadline) break;
            await sleep(Math.min(pause, Math.max(0, deadline - Date.now())));
            continue;
          }
          const paint = lanternPaintWord(word);
          if (paint) engineState.set('lantern', paint);
        }
        if (Date.now() >= deadline) break;
        await sleep(Math.min(pause, Math.max(0, deadline - Date.now())));
      }
      engineState.set('lantern', 'Failed');
      throw new Error('Lantern did not connect within ' + Math.round(budget / 1000) +
        ' s (the daemon last reported "' + (lastWord || 'no status') + '").');
    } catch (e) {
      if (e && e.cancelled) { engineState.set('lantern', 'Idle'); throw e; }
      if (!isConnectedWord(engineState.get('lantern'))) engineState.set('lantern', 'Failed');
      throw e;
    }
  }
  /* BUILD 2049 (Item 4, D-6): disconnect resolves like connect —
   * issue the call, then poll status until 'disconnected' (or
   * the daemon reports not-running) within a bounded budget →
   * Idle. A call error does not settle it: the poll decides,
   * and a daemon still reporting 'connected' at budget expiry
   * keeps the word Connected with the stop failure surfaced —
   * never Failed-over-live. */
  async _disconnectImpl() {
    // A disconnect supersedes any in-flight connect (D-3/D-7).
    this._gen.bump();
    /* WS-C (review Low): the stop also clears the connect
     * single-flight entry — a stop during the flight frees the
     * next tap to start a NEW connect instead of joining the
     * cancelled attempt's promise. */
    this._connectFlight = null;
    engineState.set('lantern', 'Stopping');
    const budget = this.disconnectBudgetMs || LANTERN_DISCONNECT_BUDGET_MS;
    const pause = this.pollPauseMs || 1500;
    const deadline = Date.now() + budget;
    let callErr = null;
    await this.call('POST', '/vpn/disconnect', {}).catch(e => { callErr = e; return null; });
    for (;;) {
      let word = '';
      try { word = await this._statusWord(); } catch { word = ''; }
      if (word === 'disconnected') {
        this._vpnWord = 'disconnected';
        engineState.set('lantern', 'Idle');
        return { ok: true, word };
      }
      if (!word) {
        // No status answer: the daemon itself may be gone —
        // that IS disconnected, proven by its own state verb.
        const st = await this.daemonState().catch(() => null);
        if (st && !st.running) {
          this.daemonRunning = false; this._vpnWord = 'disconnected';
          engineState.set('lantern', 'Idle');
          return { ok: true, word: 'disconnected' };
        }
      }
      if (Date.now() >= deadline) break;
      await sleep(Math.min(pause, Math.max(0, deadline - Date.now())));
    }
    // Budget expired without a disconnected reading: re-read
    // once and paint the TRUTH — still connected stays
    // Connected (F-17 stop-honesty), anything else is Failed
    // with the daemon's word named.
    let word = '';
    try { word = await this._statusWord(); } catch { word = ''; }
    if (word === 'connected') {
      engineState.set('lantern', 'Connected');
      throw new Error('Lantern is still connected — the disconnect did not take effect' +
        (callErr ? ': ' + String((callErr && callErr.message) || callErr) : '.'));
    }
    if (word === 'disconnected') {
      this._vpnWord = 'disconnected';
      engineState.set('lantern', 'Idle');
      return { ok: true, word };
    }
    engineState.set('lantern', 'Failed');
    throw new Error('Lantern disconnect could not be confirmed (the daemon last reported "' +
      (word || 'no status') + '").');
  }
  async addPrivateServer() { throw new Error('Private servers are not in the host Lantern API allow-list yet.'); }
  async setSmartRouting() { throw new Error('Smart routing is not in the host Lantern API allow-list yet.'); }
}
function safeJson(s) { try { return JSON.parse(s); } catch { return s; } }

/* ---------- Logs (2042 Phase 3) ----------
 * The shell's ONLY log source is the host event stream the main
 * process forwards (the /ws push channel): the host emits
 * proc.output {name, line} for every child it spawns (proc-manager),
 * proc.exit and ovpn.state. There is no other log
 * plumbing — no engine writes a log file the shell can read, and
 * Lantern's daemon logs live under userData\lantern on disk, which
 * the sandboxed renderer cannot read. LogsController is a ring
 * buffer (500 lines per source) fed by wireServiceEvents below;
 * it contains exactly what the shell has actually received since
 * wireServiceEvents() ran — nothing is backfilled or invented.
 * Keys are proc names ('xray', 'ciadpi', …) plus 'openvpn';
 * lines(engineId) also accepts an engine id and maps it
 * through the controllers' proc names. */
const LOG_MAX_LINES = 500;
/* BUILD 2056 (WS-C, C3): problem-line retention — a second
 * per-source ring (cap LOG_PROBLEM_MAX_LINES) fed by the same
 * push() with the problem-class test, so a decisive line
 * survives the general ring's eviction by access spam (the
 * owner's 2055 report lost every decisive line that way). The
 * problem-class / access-class pair below is the renderer's ONE
 * shared definition; host-log.js carries the host side's mirror
 * for the service.log tail. proc.exit lines land here through
 * the 'exit' word of the class, as pushed by wireServiceEvents. */
const LOG_PROBLEM_MAX_LINES = 200;
const LOG_RECENT_CAP = 150;
const LOG_ACCESS_CAP = 10;
const LOG_PROBLEM_RE = /error|fail|exit|refused|timeout|timed out|panic|\b409\b|denied|fatal|crash/i;
const LOG_ACCESS_RE = /\baccepted\b.+\[[^\]]*->/;
/* BUILD 2056 (WS-E2): a proc.exit record the host itself
 * caused (cause=host-stop, the service.log line's form) is a
 * stop, not a problem — the class test carves it out so a
 * clean teardown never lands in a report Problems block. A
 * signal death (cause=signal) and numeric exits stay
 * problem-class via the 'exit' word, as before. Mirrored in
 * host-log.js, the host side's copy of this definition. */
const LOG_HOST_STOP_EXIT_RE = /proc\.exit\b.*\bcause=host-stop\b/;
function isProblemLogLine(line) {
  const text = String(line == null ? '' : line);
  if (LOG_HOST_STOP_EXIT_RE.test(text)) return false;
  return LOG_PROBLEM_RE.test(text);
}
function isAccessLogLine(line) { return LOG_ACCESS_RE.test(String(line == null ? '' : line)); }
class LogsController {
  constructor() { this.buffers = new Map(); this.problemBuffers = new Map(); }
  push(key, line) {
    if (!key) return;
    const text = String(line == null ? '' : line);
    const ts = Date.now();
    let b = this.buffers.get(key);
    if (!b) { b = []; this.buffers.set(key, b); }
    b.push({ ts, line: text });
    if (b.length > LOG_MAX_LINES) b.splice(0, b.length - LOG_MAX_LINES);
    if (isProblemLogLine(text)) {
      let pb = this.problemBuffers.get(key);
      if (!pb) { pb = []; this.problemBuffers.set(key, pb); }
      pb.push({ ts, line: text });
      if (pb.length > LOG_PROBLEM_MAX_LINES) pb.splice(0, pb.length - LOG_PROBLEM_MAX_LINES);
    }
  }
  keys() { return Array.from(this.buffers.keys()); }
  lines(key) {
    if (!key) {
      return Array.from(this.buffers.entries())
        .flatMap(([k, b]) => b.map(e => ({ key: k, ts: e.ts, line: e.line })))
        .sort((a, b) => a.ts - b.ts);
    }
    const direct = this.buffers.get(key);
    if (direct) return direct.slice();
    const c = controllers[key];
    if (c && c.cfg && c.cfg.proc) return (this.buffers.get(c.cfg.proc) || []).slice();
    return [];
  }
  /* BUILD 2056 (WS-C, C1/C3): the problem report's per-source
   * reads — the retained problem lines, and the general tail
   * with the access class capped (walked backwards so the cap
   * cannot starve the non-access lines behind the spam). */
  problemLines(key) { return (this.problemBuffers.get(key) || []).slice(); }
  recentLines(key, cap, accessCap) {
    const b = this.buffers.get(key) || [];
    const limit = cap || LOG_RECENT_CAP;
    const aCap = accessCap == null ? LOG_ACCESS_CAP : accessCap;
    const out = [];
    let access = 0;
    for (let i = b.length - 1; i >= 0 && out.length < limit; i--) {
      const e = b[i];
      if (isAccessLogLine(e.line)) { if (access >= aCap) continue; access++; }
      out.push(e);
    }
    return out.reverse();
  }
  clear(key) {
    if (key) { this.buffers.delete(key); this.problemBuffers.delete(key); }
    else { this.buffers.clear(); this.problemBuffers.clear(); }
  }
}
const logs = new LogsController();

/* ---------- DPI Lab: ByeDPI / ciadpi (2042 Phase 3) ----------
 * The one DPI sidecar that actually ships is ciadpi.exe (ByeDPI,
 * pinned in scripts/fetch-windows-sidecars.ps1, copied into the
 * zapret\ folder by scripts/build-windows.ps1). It is a userspace
 * SOCKS5 desync proxy: it serves loopback SOCKS on 20864 and needs
 * NO TUN session, so this controller is ProcEngine-shaped (service
 * proc.start/stop/state + SOCKS readiness proof) but deliberately
 * does not start the TUN bridge. Strategy ids/labels/flags are
 * Android's own, verbatim from src2/app/lib/xray/zapret_args.dart
 * (build 2127/2157) — the same six candidates the phone ships.
 * Gated on the canonical settings.dpiLabEnabled (DEFAULT OFF):
 * start() refuses while the Lab is off.
 * ciadpi.exe IS in the service's allowedExes
 * (core/cmd/ember-service/manager.go) and the entry is locked by
 * the service's allowlist reconciliation test
 * (allowlist_reconcile_test.go) — proc.start for it is a working
 * path, not a gap.
 * sudokubox.exe also ships, but it is a sing-box fork that runs
 * Sudoku PROTOCOL profiles from a config — it has no standalone
 * DPI-Lab mode, so it gets no controller here. */
const ZAPRET_PORT = 20864;
const ZAPRET_STRATEGIES = [
  { id: 'zap-split',    label: 'SNI split',        flags: ['--split', '2+s', '--split', '5+s'] },
  { id: 'zap-tlsrec',   label: 'TLS record split', flags: ['--tlsrec', '3+s'] },
  { id: 'zap-fake',     label: 'Fake first packet', flags: ['--fake', '-1', '--fake-sni', 'www.google.com', '--ttl', '4'] },
  { id: 'zap-disorder', label: 'Disorder',         flags: ['--disorder', '2+s'] },
  { id: 'zap-oob',      label: 'OOB byte',         flags: ['--oob', '2+s'] },
  { id: 'zap-disoob',   label: 'Disorder + OOB',   flags: ['--disoob', '2+s'] },
];
class ByeDpiController {
  constructor() { this.engine = 'byedpi'; this.proc = 'ciadpi'; this.socksPort = ZAPRET_PORT; this.running = false; this.strategy = null; this.hopOwned = false; }
  strategies() { return ZAPRET_STRATEGIES.map(s => ({ id: s.id, label: s.label })); }
  /* UI-S-B2 task 8: startForHop()/stopForHop() run ciadpi as the
   * Xray hop (settings.byedpiHop) — they bypass ONLY the DPI Lab
   * gate, never the honesty checks (unknown strategy, proc/SOCKS
   * proofs below still apply). The hop uses the Lab's currently
   * chosen strategy when one is set, else the first strategy. */
  async startForHop() {
    if (this.running) return;
    this.hopOwned = true;
    try { await this._start(this.strategy || ZAPRET_STRATEGIES[0].id, true); }
    catch (e) { this.hopOwned = false; throw e; }
  }
  async stopForHop() {
    if (!this.hopOwned) return;
    this.hopOwned = false;
    await this.stop();
  }
  async start(strategyId) { return this._start(strategyId, false); }
  async _start(strategyId, viaHop) {
    if (!viaHop && (!window.__emberSettings || window.__emberSettings.dpiLabEnabled !== true)) {
      throw new Error('The DPI Lab is off — enable it in Settings first (settings.dpiLabEnabled).');
    }
    const s = ZAPRET_STRATEGIES.find(x => x.id === strategyId);
    if (!s) throw new Error('Unknown DPI strategy: ' + strategyId + ' (known: ' + ZAPRET_STRATEGIES.map(x => x.id).join(', ') + ')');
    engineState.set(this.engine, 'Starting');
    try {
      await svc('proc.start', { name: this.proc, exe: exePath('zapret', 'ciadpi.exe'),
        args: ['-i', '127.0.0.1', '-p', String(ZAPRET_PORT), ...s.flags] });
      await waitProcRunning(this.proc, 8000);
      await waitSocksAnswer(ZAPRET_PORT, VERIFY_TIMEOUT_MS);
    } catch (e) {
      try { await svc('proc.stop', { name: this.proc }); } catch {}
      this.running = false; engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.strategy = s.id; this.running = true; engineState.set(this.engine, 'Connected');
  }
  async stop() {
    engineState.set(this.engine, 'Stopping');
    // BUILD 2048 (scan F-15d): the WgEngine pattern — a refused
    // stop keeps running=true (and the strategy), paints
    // 'Failed', and rethrows instead of painting Idle over a
    // ciadpi that may still be serving the shared SOCKS port.
    try { await svc('proc.stop', { name: this.proc }); }
    catch (e) { this.running = true; engineState.set(this.engine, 'Failed'); throw e; }
    this.running = false; this.strategy = null; engineState.set(this.engine, 'Idle');
  }
  /* Adversarial fix (2047 review H2): a surviving ciadpi would
   * poison the next strategy in the DPI scan (its SOCKS still
   * answers on the shared port — a false pass — or proc.start
   * refuses "already running" — a false fail). stopVerified
   * polls the service's own proc.state until the process is
   * really gone and reports whether that was proven. */
  async stopVerified(timeoutMs = 6000) {
    // BUILD 2048 (scan F-15d): stop() itself now RETHROWS a
    // service refusal (honesty for direct callers); this
    // verifier's contract is a boolean verdict, so a refusal is
    // folded into the poll below — proc.state will still read
    // running and the verdict comes back false, as designed.
    try { await this.stop(); } catch { /* refused — the poll decides */ }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const st = await this.state();
        if (!st || !st.running) { this.running = false; return true; }
      } catch { /* a state error mid-stop is not proof either way */ }
      await sleep(400);
    }
    try {
      const st = await this.state();
      return !(st && st.running);
    } catch { return false; }
  }
  async state() { return svc('proc.state', { name: this.proc }); }
  async toggle(strategyId) { return this.running ? this.stop() : this.start(strategyId); }
}

/* Mozilla Guardian / Prepare (UI-S-B2 task 1) — LIVE via the
 * core's OWN dashboard API: the running firefox-vpn-core serves
 * http://127.0.0.1:10820 (core/internal/service/dashboard.go +
 * bootstrap_api.go, coordinator-verified in tree):
 *   POST /api/bootstrap/prepare  → {ok, pass_expires_at}
 *   GET  /api/status             → {state, proxy, active_account,
 *                                   pass_expires_at, …}
 *   POST /api/proxy/restart, POST /api/location {country}
 * Reached only through main's loopback-only net:httpLocal bridge
 * (hard-coded base). Honesty rules: a 401 means the dashboard
 * login is set — surfaced verbatim, never faked; prepare without
 * a bootstrap egress answers 400 ("choose a bootstrap egress") —
 * when V2Ray is connected we retry once with its live SOCKS as
 * the donor egress, exactly the core's intended flow; any other
 * error surfaces as-is. When the core is not running the bridge
 * answers status:0 and callers show 'core not running'. */
const MOZILLA_DASHBOARD_BASE = 'http://127.0.0.1:10820';
/* BUILD 2048E: the old host's sign-in polling cadence
 * (app/lib/ui/signin_dialog.dart: Timer.periodic 1 s) and the
 * core's own whole-sign-in bound (core/internal/service/
 * signin_flow.go: signInTimeout = 15 min), mirrored locally so
 * a poll timeout fails with the core's last words at the same
 * moment the core itself gives up. */
const MOZILLA_SIGNIN_POLL_MS = 1000;
const MOZILLA_SIGNIN_TIMEOUT_MS = 15 * 60 * 1000;
/* BUILD 2048J (L1): the contract's timeout classes (arman shell;
 * mozilla-flow-contract §1) — 10 s normal, 60 s slow, 150 s for
 * ping. api() applies the normal class when a caller names none;
 * prepare names the slow class; pingLocations the slowest. */
const MOZILLA_API_TIMEOUT_MS = 10000;
const MOZILLA_API_SLOW_TIMEOUT_MS = 60000;
const MOZILLA_PING_TIMEOUT_MS = 150000;
/* BUILD 2049 (Item 1, D6): the connect-time freshness floor
 * (mobile freshPassMargin, build 2152: raised 60 s → 5 min
 * because core renewal fires at exp − 2 min). ONE predicate,
 * shared by the connect gate and the page copy. */
const MOZILLA_FRESH_PASS_MARGIN_MS = 5 * 60 * 1000;
function mozillaPassFreshEnough(passExpiresAt, nowMs) {
  const exp = Number(passExpiresAt) || 0;
  if (!exp) return false;
  return exp * 1000 >= (nowMs || Date.now()) + MOZILLA_FRESH_PASS_MARGIN_MS;
}
/* BUILD 2054 (F2): the traffic-proof window. After the TUN
 * rises, the core wakes on the first client connection and
 * establishes its session; the shell drives one real fetch
 * through the core's own proxy (the wake demand) and then
 * watches the core's OWN status counters for the session to
 * appear and carry bytes. 45 s is the bound — after it, the
 * failure is named from the core's status, never stamped
 * over (the owner's 2053 session sat at Connected with 0 B
 * up / 0 B down because nothing ever looked). */
const MOZILLA_TRAFFIC_PROOF_MS = 45000;
const MOZILLA_TRAFFIC_PROOF_POLL_MS = 1500;
/* The core's Mozilla-routed byte counters (StatusView
 * traffic: core/internal/proxy/traffic.go — `up`/`down` are
 * the Mozilla-routed bytes; direct_* are the client's own
 * direct routes and prove nothing about the session).
 * Returns null when the status carries no traffic block. */
function mozillaRoutedBytes(st) {
  if (!st || !st.traffic) return null;
  const up = Number(st.traffic.up) || 0;
  const down = Number(st.traffic.down) || 0;
  return up + down;
}
/* The core's affirmative session evidence in one status
 * read: a named upstream server AND a pass the core is
 * accepting tunnels on. A sleeping proxy (sleeping_since
 * set) is a live session at rest — it is NOT evidence of
 * absence, and callers must not demote on it. */
function mozillaSessionEvidence(st) {
  if (!st) return { upstream: '', accepting: false, sleeping: false };
  const proxy = st.proxy || {};
  const pass = st.pass || {};
  return {
    upstream: String(proxy.upstream || ''),
    accepting: pass.accepting !== false,
    sleeping: !!proxy.sleeping_since,
  };
}
/* The core's own failure words in one status read
 * (connect_failure / proxy.wake_error / pass.last_error —
 * all omitempty in the core's StatusView, so a non-empty
 * value is the core naming its last failed attempt). */
function mozillaStatusFailure(st) {
  if (!st) return '';
  return String(st.connect_failure || (st.proxy && st.proxy.wake_error) ||
    (st.pass && st.pass.last_error) || '');
}
/* The registered success page of the Firefox for Android OAuth
 * client (core/internal/fxa/oauth.go browserRedirectURI;
 * app/lib/ui/browser_signin_page.dart _successPrefix): a
 * navigation/address under it carries code+state (or error).
 * BUILD 2048J (H1): the prefix carries the FULL client id — a
 * different client's success address is not our sign-in answer. */
const MOZILLA_SIGNIN_SUCCESS_PREFIX = 'https://accounts.firefox.com/oauth/success/a2270f727f45f648';
/* Parses a pasted Mozilla sign-in success address into the
 * {code, state, error} hand-back for POST /api/signin/{id}/
 * browser — the old host's WebView intercept, by hand. Anything
 * that is not that success address, or carries neither a code
 * nor an error, is null (refused). */
function parseMozillaSignInRedirect(text) {
  const s = String(text || '').trim();
  /* BUILD 2053 fix round 2 (NC-2): PARSE-based, mirroring the
   * sign-in view gate (signin-view-gate.cjs
   * mozillaSignInSuccessResult) exactly — the raw startsWith
   * test accepted PREFIX + '.evil.example/?code=…&state=…',
   * the C3 spoof surviving in this sibling parser. The URL
   * must parse, protocol https:, hostname exactly
   * accounts.firefox.com, pathname exactly the success path
   * (derived from the shared prefix literal, so the W7 drift
   * lock still governs it), and no non-default port. */
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  if (u.hostname !== 'accounts.firefox.com') return null;
  if (u.pathname !== new URL(MOZILLA_SIGNIN_SUCCESS_PREFIX).pathname) return null;
  if (u.port !== '') return null;
  const q = u.searchParams;
  const code = q.get('code') || '';
  const state = q.get('state') || '';
  const error = q.get('error') || '';
  if (!code && !error) return null;
  return { code, state, error };
}
/* One location's measured ping, normalised across the two API
 * shapes: GET /api/locations names the failure ping_error, the
 * ping answer names it error (app/lib/core/models_more.dart
 * Location). {ms:0, error:''} = not measured yet. */
function mozillaLocationPing(loc) {
  if (!loc) return { ms: 0, error: '' };
  return { ms: Number(loc.ping_ms) || 0, error: String(loc.ping_error || loc.error || '') };
}
/* The old host's display sort after a ping run (models_more.dart
 * sortedLocationsByPing): measured fastest-first, then
 * unmeasured, failed last; stable; display only. */
function sortMozillaLocationsByPing(locations) {
  const rank = l => { const p = mozillaLocationPing(l); return p.ms > 0 ? 0 : (p.error ? 2 : 1); };
  return (locations || []).map((l, i) => [l, i]).sort((a, b) => {
    const ra = rank(a[0]), rb = rank(b[0]);
    if (ra !== rb) return ra - rb;
    if (ra === 0) {
      const byPing = mozillaLocationPing(a[0]).ms - mozillaLocationPing(b[0]).ms;
      if (byPing !== 0) return byPing;
    }
    return a[1] - b[1];
  }).map(d => d[0]);
}

class MozillaController extends ProcEngine {
  constructor() { super('mozilla', ENGINE_CFG.mozilla);
    /* BUILD 2048 fix-round F: the dashboard base follows the
     * listen main's prepareMozillaData ACTUALLY settled on
     * (it bind-tests the configured port and moves it when
     * taken, like the old host's _moveApi) — the hard-coded
     * 10820 above is only the pre-prepare default. Set by
     * start() / ensureCoreRunning() from prep.listen. */
    this.dashboardBase = MOZILLA_DASHBOARD_BASE;
    /* ADVERSARIAL FIX (2048 review S-2): set once this session
     * has prepared a core (start() or ensureCoreRunning()) —
     * the marker that a running core's dashboard listen and
     * data dir are OURS and known, so start() may adopt it
     * instead of re-preparing under it. */
    this._corePreparedSession = false;
    /* BUILD 2048J (H3): sign-in single-flight + per-flow session
     * state. _signInFlow is the ONE in-flight mozillaSignInFlow
     * promise (a second tap joins it); _signInCtx is that flow's
     * own {id, cancelled, deleteSent} — the session id lives
     * here, never in a shared global a paste box can cross-answer
     * after the flow has settled. */
    this._signInFlow = null;
    this._signInCtx = null;
    /* BUILD 2049 (Item 1): the bootstrap handoff's generation
     * (mozilla_bootstrap.dart _generation) + the donor-start
     * window the self-cascade exemption keys on (D9). */
    this._bootstrapGen = 0;
    this._startingDonor = false;
    this._prepareFlight = null;
    /* BUILD 2049 WS-C (review H-6): the donor hooks app.js
     * wires (donorStartHook returns the controller it actually
     * started; donorStopHook performs that face's own stop
     * cleanup) + the face the CURRENT handoff started, so the
     * donor wait's reported-up check and the donor stop name
     * the SAME object the start started (the sing-box face
     * included — it is not CTRLS.v2ray). */
    this.donorStartHook = null;
    this.donorStopHook = null;
    this._activeDonorFace = null;
    /* Test seams (0/null = the mobile defaults): the donor
     * wait budget + poll cadence, and the settings reader. */
    this.donorWaitMs = 0; this.donorPollMs = 0;
    this.bootstrapSettings = null;
    /* BUILD 2059 (Phase 3, Mozilla — arman core_process.dart
     * failedFast): _coreStartAt is the wall clock of the last
     * spawn (start()/ensureCoreRunning()); _failedFast names
     * a core that died within 15 s of it ({code, elapsedMs}),
     * and blocks auto-restart until an explicit user start()
     * clears it (= arman's retryNow()). */
    this._coreStartAt = 0;
    this._failedFast = null;
  }
  /* BUILD 2059 (Phase 3, Mozilla — arman failedFast): the
   * proc.exit hook wireServiceEvents calls (see the per-
   * controller loop). A core that died within 15 s of its
   * spawn — and not by a host stop — is a fast failure:
   * recorded with its exit code, and auto-restart (sign-in's
   * ensureCoreRunning) refuses until an explicit user
   * start() clears it. */
  onProcExit(ev) {
    if (!this._coreStartAt) return;
    const elapsedMs = Date.now() - this._coreStartAt;
    if (elapsedMs < 15000 && (!ev || ev.cause !== 'host-stop')) {
      this._failedFast = { code: ev ? ev.code : null, elapsedMs };
    }
  }
  /* Record the prepared listen ('127.0.0.1:<port>') as the
   * dashboard base; a listen in any other shape leaves the
   * current base alone. */
  notePreparedListen(prep) {
    this._corePreparedSession = true;
    const listen = prep && prep.listen;
    if (typeof listen === 'string' && /^127\.0\.0\.1:\d+$/.test(listen)) {
      this.dashboardBase = 'http://' + listen;
    }
    return prep;
  }
  /* S-2 adoption: is the service-held core OUR already-prepared
   * core? True when this session prepared it (the sign-in flow
   * ran ensureCoreRunning, which prepared + spawned it), or
   * when its dashboard answers on the base we would use — a
   * core we can talk to on its prepared listen. A bare
   * proc.state 'running' with neither is not adopted: its
   * listen/data-dir are unknown to us, and the normal
   * prepare+spawn path (which surfaces the service's real
   * answer) owns that case. */
  async _adoptableRunningCore() {
    if (this._corePreparedSession) return true;
    try { await this.guardianStatus(); return true; } catch { /* session base silent — try the recorded listen below */ }
    /* MINI FIX ROUND (2048 review, S-2 residual): the session
     * base is only the DEFAULT listen. If a PREVIOUS session's
     * prepare moved the dashboard port, config.json records the
     * moved listen and the still-running (service-owned) core
     * answers THERE, while this session's dashboardBase reset
     * to 10820 and no prepare has run — the probe above can
     * never succeed, and falling through to prepare would make
     * its bind test see the recorded port taken BY OUR OWN CORE
     * and move the config to yet another port, desyncing every
     * dashboard call from the live core.
     * BUILD 2048 G5 (N2): adoption itself now lives in MAIN —
     * the renderer's dashboardBase routes nothing; main's
     * currentMozillaListen decides where net:httpLocal goes.
     * The adopt verb (ember:mozillaAdoptRecordedListen) reads
     * the recorded listen, probes it WITH the core's local
     * token in main, and re-aims main's base ONLY on success;
     * on failure main's base is unchanged. This side follows
     * the base main settled on, then confirms with its own
     * guardianStatus before calling the core ours. */
    {
      let res = null;
      try { res = await apiPost('/api/mozilla/adopt-recorded-listen', {}); } catch { res = null; }
      if (!res || !res.ok || typeof res.base !== 'string') return false;
      if (res.base === this.dashboardBase) return false; // already probed above
      this.dashboardBase = res.base;
      try { await this.guardianStatus(); return true; }
      catch { return false; }
    }
    /* Legacy fallback (no adopt verb in the bridge): the
     * pre-G5 read-and-probe path over ember:mozillaRecordedListen. */
    let recorded = null;
    try {
      const rr = await apiGet('/api/mozilla/recorded-listen');
      recorded = typeof rr === 'string' ? rr : (rr && rr.listen);
    } catch { recorded = null; }
    if (typeof recorded !== 'string' || !/^127\.0\.0\.1:\d+$/.test(recorded)) return false;
    if ('http://' + recorded === this.dashboardBase) return false; // already probed above
    const prevBase = this.dashboardBase;
    this.dashboardBase = 'http://' + recorded;
    try { await this.guardianStatus(); return true; }
    catch { this.dashboardBase = prevBase; return false; }
  }
  /* The old host's spawn/stop shape (BUILD 2048 fix-round F;
   * app/lib/core/core_process.dart): the core is spawned with
   * a REAL stdin pipe — detachedWithStdio there, proc.start
   * stdin:true here — because the core's parent-death watch +
   * polite stop engage only when its stdin is a pipe
   * (core/internal/desktop/app.go watchParent / stdinIsPipe);
   * spawned with the null device (the pre-F shape) the watch
   * never armed. Stop mirrors the old host's stop(): close
   * stdin FIRST (the core exits politely and restores the
   * system proxy), then the service's grace/kill path runs. */
  mozillaSpawnOpts(opts) {
    const o = { ...(opts || {}), stdin: true, workDir: dirPath(this.cfg.folder) };
    /* BUILD 2054 (F2): the traffic proof rides ProcEngine's
     * extraProof seam — a fresh start earns Connected only
     * when the core's session demonstrably carries traffic.
     * A caller-supplied extraProof (none today) is chained
     * ahead of it, never replaced. */
    const prior = o.extraProof;
    o.extraProof = async () => {
      if (typeof prior === 'function') await prior();
      await this.mozillaTrafficProof();
    };
    return o;
  }
  async stop() {
    /* BUILD 2054 (F2): a stop supersedes an in-flight traffic
     * proof (D-7: it settles as a cancellation, not a proof
     * failure). */
    this._trafficProofFlight = (this._trafficProofFlight || 0) + 1;
    /* BUILD 2049 (Item 1, D9): a user stop cancels an in-flight
     * bootstrap handoff (its finally tears the donor down). */
    this.cancelPrepare();
    /* BUILD 2048J (M4) + BUILD 2053 (Mozilla, M4): stopping the
     * engine abandons an in-flight sign-in first (poll stops,
     * view closes) — a sign-in must never outlive the core it
     * is polling. Lifecycle teardown is NOT a deliberate user
     * cancel, so it settles LOCALLY without the core DELETE
     * (the reference cancels a session only on a deliberate
     * user act; the core's own 15-min bound ends abandoned
     * sessions). */
    await this.abandonSignInFlow().catch(() => {});
    /* BUILD 2056 (adversarial round 2, L2): NO renderer
     * proc.close-stdin before super.stop() any more. The
     * pre-close raced the host's exit-cause record: it closed
     * the core's stdin BEFORE proc.stop reached the host, so
     * a core that exited inside that window was recorded
     * before _stopRec could mark the record hostStopped —
     * and wireServiceEvents painted 'Failed' for a user stop
     * (WS-E2's marking race). The polite close is NOT lost:
     * proc.stop's own host path (_stopRec) closes stdin
     * FIRST, right after marking hostStopped, then waits the
     * grace — the core sees the same polite-stop sequence,
     * issued by the host in the order that records it
     * honestly. Marking hostStopped in the host's
     * close-stdin HANDLER instead was rejected on evidence:
     * the verb has a NON-stop caller — feedConfig closes a
     * just-started proc's stdin as the config-fed START flow
     * (ProcEngine._startImpl) — so a verb-level mark would
     * brand every config-fed proc's later genuine death a
     * host stop. (The 2048b/2048g "close-stdin precedes
     * proc.stop" locks are superseded by this paragraph;
     * the stdin:true spawn pipe they also lock is unmoved.) */
    return super.stop();
  }
  /* The proven spawn shape (BUILD 2044; app/lib/core/
   * core_process.dart): firefox-vpn-core.exe -app -data-dir
   * <dataDir>, where <dataDir> is the SAME <exeDir>\user-data the
   * 2040 app used — in this shell that is the packaged userData
   * beside the exe (main.js sets it so when packaged; dev runs
   * use Electron's userData), with config.json carrying
   * dashboard.listen (default 127.0.0.1:10820 — main's
   * ember:prepareMozillaData ensures it before every start).
   * The shell previously spawned the core BARE (args: []): no
   * -app, no data dir, no dashboard listen config. */
  async start(extraArgs, configText, opts) {
    /* BUILD 2059 (Phase 3, Mozilla — arman retryNow()): an
     * explicit user start clears a fast-failure record. */
    this._failedFast = null;
    /* ADVERSARIAL FIX (2048 review S-2): check proc.state FIRST
     * (mirroring ensureCoreRunning's guard). The reported flow:
     * sign-in starts the core via ensureCoreRunning; the user
     * then taps Connect, and the old start() re-prepared
     * unconditionally — the bind test saw the dashboard port
     * taken BY OUR OWN CORE, "moved" the config port, and every
     * dashboard call then aimed at a dead port while proc.start
     * refused "already running": a Failed paint with a healthy
     * core. A running, adoptable core is ADOPTED instead: no
     * prepare, no port move, no re-spawn — dashboardBase stays
     * the running core's prepared listen, and 'Connected' is
     * earned by the same proofs a fresh start runs (proc alive;
     * in TUN mode the bridge raised + up — Mozilla's only
     * proofs, per ENGINE_CFG). */
    const runningSt = await svc('proc.state', { name: ENGINE_CFG.mozilla.proc }).catch(() => null);
    if (runningSt && runningSt.running && await this._adoptableRunningCore()) {
      const proxyMode = captureProxyMode(opts);
      engineState.set(this.engine, 'Starting');
      this.tunRaised = false;
      try {
        if (!proxyMode) {
          this.tunRaised = true;
          await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
            socksPort: ENGINE_CFG.mozilla.socksPort, skip: [ENGINE_CFG.mozilla.exe] });
          await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
        }
        /* BUILD 2054 (F2): adoption earns Connected with the
         * same traffic proof as a fresh start, in both capture
         * modes — in 2053 TUN-up alone stamped the owner's
         * session Connected while the core carried 0 bytes. */
        await this.mozillaTrafficProof();
      } catch (e) {
        try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
        this.tunRaised = false;
        this.running = false; engineState.set(this.engine, (e && e.cancelled) ? 'Idle' : 'Failed');
        throw e;
      }
      this.running = true; engineState.set(this.engine, 'Connected');
      return;
    }
    const prep = await apiPost('/api/mozilla/prepare-data', {});
    if (!prep || !prep.ok || !prep.dataDir) {
      throw new Error('Mozilla core data dir could not be prepared: ' + ((prep && prep.error) || 'unknown error'));
    }
    this.notePreparedListen(prep);
    this.cfg = { ...ENGINE_CFG.mozilla, args: ['-app', '-data-dir', prep.dataDir] };
    /* BUILD 2059 (Phase 3, Mozilla — failedFast): the spawn
     * clock starts here, before super.start(). */
    this._coreStartAt = Date.now();
    return super.start([], null, this.mozillaSpawnOpts(opts));
  }
  async api(method, path, body, timeoutMs, label) {
    /* L1: an unnamed timeout is the contract's normal class,
     * applied HERE per call — not a bridge-side global clamp. */
    /* BUILD 2053 (Mozilla, M2): the old host's CoreApi._json
     * invariant — every non-GET carries a JSON body, {} when
     * the caller has none; the core 415s a bodiless non-GET
     * before any handler runs (the 2052 sign-in DELETE went
     * out bare and never landed). GET stays bodiless.
     * BUILD 2053 fix round (M2 tightening): the {} default
     * applies only to methods that may carry a body
     * (POST/PUT/PATCH/DELETE) — a HEAD with a body is a
     * latent trap (undici throws on it); no current caller
     * issues HEAD, and now none can trip over the default. */
    const BODY_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
    const sendBody = body === undefined && BODY_METHODS.includes(String(method).toUpperCase()) ? {} : body;
    let r;
    try {
      r = await apiPost('/api/mozilla/dashboard',
        { method, path, body: sendBody, timeoutMs: timeoutMs != null ? timeoutMs : MOZILLA_API_TIMEOUT_MS });
    } catch (e) {
      /* A fetch-level failure (host down / aborted) is the old
       * status:0 answer — the core may not be running. An
       * envelope rejection (a host-side refusal) rethrows.
       * L2: a dead EMBER HOST is not a dead Mozilla core — the
       * old message blamed the core for a fetch the host never
       * answered, sending the owner to restart a core that was
       * never reached. The host's own failure names the host. */
      if (e && e.code === 'HOST_UNREACHABLE') throw new Error('Ember host unreachable for the Mozilla dashboard (the app host did not answer) — the Mozilla core was never reached.');
      throw e;
    }
    /* BUILD 2052 (W5): the diagnosable trail — the 2043 lesson
     * is that SILENCE is the defect. Every Mozilla core API
     * call lands in service.log with method + path + status
     * (never the token, never bodies), so a sign-in attempt, a
     * locations fetch and a ping are provable from the log
     * alone — in the owner's 2051 log Mozilla vanished after
     * core start and nothing could be proven either way. */
    shellLogSvc('shell mozilla api ' + method + ' ' + path + ' -> ' + (r ? r.status : 'no-answer'));
    if (!r || r.status === 0) throw new Error('Mozilla core dashboard unreachable (the core may not be running).');
    if (r.status === 401) {
      /* L3: the wording is per-call and the core's own words
       * lead — never a fixed "Prepare unavailable" for a
       * sign-in / ping / location failure. */
      const words = (r.json && (r.json.error || r.json.message)) || r.text || '';
      const e = new Error(words
        ? 'Mozilla core dashboard: ' + words
        : 'Mozilla core dashboard: dashboard login is set (401) — ' +
          (label || 'this core call') + ' is unavailable until you sign in on the core panel.');
      e.status = 401;
      throw e;
    }
    if (r.status >= 400) {
      const msg = (r.json && (r.json.error || r.json.message)) || r.text || ('HTTP ' + r.status);
      const e = new Error('Mozilla core dashboard: ' + msg);
      e.status = r.status;
      throw e;
    }
    return r.json;
  }
  async guardianStatus() { return this.api('GET', '/api/status'); }
  /* ---------- BUILD 2049 (Item 1): the bootstrap handoff —
   * the Android host's contract (mozilla_bootstrap.dart),
   * adopted per delta2049-mozilla D1–D9. Guardian refuses
   * Iranian egress with HTTP 451; while a donor route is
   * briefly up, the core fetches + persists a fresh pass, and
   * Mozilla then connects directly on the stored pass. One
   * successful prepare also persists the egress in the core
   * config, arming the core's own renewal ladder (D8). ------ */
  /* The persisted donor choice: the canonical settings object
   * app.js publishes (window.__emberSettings.mozillaBootstrap),
   * one of off|v2ray|relay, default 'off'. The
   * bootstrapSettings seam overrides it in the stub suites. */
  bootstrapDonor() {
    const s = this.bootstrapSettings || window.__emberSettings || {};
    const d = String(s.mozillaBootstrap || 'off');
    return ['off', 'v2ray', 'relay'].includes(d) ? d : 'off';
  }
  /* The donor's loopback SOCKS, derived LIVE (never a typed
   * address) from the engine _donorController actually starts,
   * on THIS platform: the ports are the Windows engines' own
   * ENGINE_CFG constants. V2Ray's is the live
   * xray.settings.socksPort (the canonical settings' socksPort,
   * default 10808). */
  donorSocksAddress(donor) {
    const s = this.bootstrapSettings || window.__emberSettings || {};
    switch (donor || this.bootstrapDonor()) {
      case 'v2ray': return '127.0.0.1:' + (Number(s.socksPort) || 10808);
      default: return null;
    }
  }
  /* The ONE freshness predicate (mobile passFreshEnough): the
   * stored pass must have ≥ 5 minutes of life left. The
   * connect gate and the page copy both consult it, so they
   * can never disagree (D6). */
  passFreshEnough(passExpiresAt, nowMs) {
    return mozillaPassFreshEnough(passExpiresAt, nowMs);
  }
  async passReady() {
    try {
      const st = await this.guardianStatus();
      return mozillaPassFreshEnough(st && st.pass_expires_at, Date.now());
    } catch { return false; }
  }
  /* BUILD 2054 (F2): the traffic proof — the ONLY road to
   * the Connected word for Mozilla. The pre-2054 bar was
   * proc-alive + TUN-up (ENGINE_CFG verifySocks:false), so
   * the owner's 2053 session stamped Connected over a core
   * that never established a session (0 B up / 0 B down).
   * The proof: (1) drive ONE real HTTPS fetch through the
   * core's own proxy (127.0.0.1:10810) — the fetch is the
   * wake demand the lazy core establishes its session for,
   * and its success is itself traffic through the session;
   * (2) confirm on the core's OWN status: a named upstream,
   * a pass accepting tunnels, and the Mozilla-routed byte
   * counters past their baseline. A core failure word
   * (connect_failure / wake_error / pass.last_error) ends
   * the proof immediately, NAMED. The window is bounded
   * (MOZILLA_TRAFFIC_PROOF_MS); expiry throws a sentence
   * naming the last observed state. A user stop bumps
   * _trafficProofFlight (stop() below) and the proof exits
   * as a D-7 cancellation, never a failure. */
  async mozillaTrafficProof(opts) {
    const o = opts || {};
    const windowMs = o.windowMs || MOZILLA_TRAFFIC_PROOF_MS;
    const pollMs = o.pollMs || MOZILLA_TRAFFIC_PROOF_POLL_MS;
    const fetchProof = o.fetchProof || fetchThroughSocksProof;
    const flight = (this._trafficProofFlight || 0);
    const superseded = () => (this._trafficProofFlight || 0) !== flight;
    const cancelled = () => {
      const e = new Error('Mozilla traffic proof superseded by a stop.');
      e.cancelled = true;
      return e;
    };
    const t0 = Date.now();
    let base = null;
    try { base = mozillaRoutedBytes(await this.guardianStatus()); } catch { base = null; }
    let fetchOk = false, fetchErr = null;
    try { await fetchProof(ENGINE_CFG.mozilla.socksPort, 'Mozilla'); fetchOk = true; }
    catch (e) { fetchErr = e; }
    let lastStatus = null;
    for (;;) {
      if (superseded()) throw cancelled();
      let st = null;
      try { st = await this.guardianStatus(); } catch { st = null; }
      if (st) {
        lastStatus = st;
        const failure = mozillaStatusFailure(st);
        if (failure) {
          throw new Error('The Mozilla core reports its session is not carrying traffic: ' + failure);
        }
        const ev = mozillaSessionEvidence(st);
        const bytes = mozillaRoutedBytes(st);
        const moved = bytes !== null && (base === null ? bytes > 0 : bytes > base);
        if (ev.upstream && ev.accepting && (fetchOk || moved)) return st;
      } else if (fetchOk) {
        /* The fetch through the proxy passed — traffic is
         * proven even while the status API is unreachable. */
        return lastStatus;
      }
      if (Date.now() - t0 >= windowMs) break;
      await sleep(pollMs);
    }
    if (superseded()) throw cancelled();
    /* The fetch alone is a passed through-session proof
     * (the EmberWarp standard); the status confirmation may
     * simply lag the wake. */
    if (fetchOk) return lastStatus;
    const ev = mozillaSessionEvidence(lastStatus);
    let why;
    if (!lastStatus) why = 'the core did not answer its status API';
    else if (!ev.upstream) why = 'the core established no session (it names no upstream server)';
    else if (!ev.accepting) {
      why = 'the core is not accepting tunnels on its pass' +
        ((lastStatus.pass && lastStatus.pass.reason) ? ': ' + lastStatus.pass.reason : '');
    } else why = 'the core session carried no traffic';
    if (fetchErr) why += '; the proof fetch through the core proxy failed: ' + String((fetchErr && fetchErr.message) || fetchErr);
    throw new Error('Mozilla did not prove traffic within ' + Math.round(windowMs / 1000) + ' s — ' + why + '.');
  }
  /* Cancellation (D9): a direct user stop bumps the generation;
   * every await point in the handoff re-checks it. */
  cancelPrepare() { this._bootstrapGen++; }
  /* The self-cascade exemption (mobile cancelFromCascade, the
   * 2098 V-1 lesson): a stop cascade FROM THE DONOR ITSELF
   * during its own start (its connect stops "the other
   * engines", one of which is Mozilla) must not abort the
   * prepare; a cascade from any other engine, or a non-hook
   * caller (null), cancels. */
  cancelPrepareFromCascade(fromEngine) {
    if (this._startingDonor && fromEngine != null && fromEngine === this.bootstrapDonor()) return;
    this.cancelPrepare();
  }
  /* The donor lifecycle (D3): the shell starts the donor
   * engine itself, waits for it, and stops it in a finally.
   * Donor engines are the shell's own controllers: v2ray →
   * CTRLS.v2ray. */
  _donorController(donor) {
    switch (donor) {
      case 'v2ray': return controllers.v2ray;
      default: return null;
    }
  }
  /* The face the current handoff's donor runs on: the object
   * _startDonor actually started (the hook's return for v2ray —
   * CTRLS.v2ray or CTRLS.singbox), else the donor's nominal
   * controller. Wait and stop consult THIS, never a second
   * guess (review H-6). */
  _donorFace(donor) {
    return this._activeDonorFace || this._donorController(donor);
  }
  async _startDonor(donor) {
    const c = this._donorController(donor);
    if (!c) return 'Bootstrap via ' + donor + ' could not start.';
    this._startingDonor = true;
    this._activeDonorFace = null;
    /* BUILD 2054 (F2): OWNERSHIP, recorded before the start.
     * A donor face that is ALREADY RUNNING is the user's own
     * live session (startV2rayDonorFace returns it unchanged;
     * the other donors' start() is a no-op adoption) — the
     * handoff BORROWS it and _stopDonor must never stop it.
     * The pre-2054 finally killed the user's own V2Ray
     * connection after a Mozilla prepare (his 2053 session:
     * tun.stop + proc.stop on the xray he was using). Only a
     * face this handoff started itself is owned, and only an
     * owned face is ever stopped. */
    if (donor === 'v2ray') {
      const sb = controllers.singbox;
      this._donorBorrowed = !!((c && c.running) || (sb && sb.running));
    } else {
      this._donorBorrowed = !!(c && c.running);
    }
    try {
      if (donor === 'v2ray') {
        // The Xray donor needs a selected config — app.js hands
        // it through the controller seam before the handoff
        // (mozillaDonorStart hook) when it has one; the plain
        // start mirrors xray.connect() with the shell's current
        // selection prepared by the caller. WS-C (H-6): the hook
        // starts the v2ray FACE directly at controller level
        // (never the toggleConnect funnel) and RETURNS the
        // controller it started; its failure throws HERE, so
        // the handoff fails fast instead of burning the donor
        // wait on a failure the funnel already swallowed.
        if (typeof this.donorStartHook === 'function') {
          this._activeDonorFace = (await this.donorStartHook(donor)) || c;
        }
        else if (!c.running) throw new Error('no donor start hook');
      } else if (typeof c.start === 'function') {
        await c.start();
        this._activeDonorFace = c;
      } else if (typeof c.connect === 'function') {
        await c.connect();
        this._activeDonorFace = c;
      }
    } catch {
      return 'Bootstrap via ' + donor + ' could not start.';
    } finally {
      this._startingDonor = false;
    }
    return null;
  }
  async _stopDonor(donor) {
    /* BUILD 2054 (F2): a borrowed donor (the user's own live
     * session, see _startDonor) is left exactly as found —
     * the handoff never stops what it did not start. */
    if (this._donorBorrowed) {
      this._donorBorrowed = false;
      this._activeDonorFace = null;
      shellLogSvc('shell mozilla prepare: donor ' + donor +
        ' was already running before the handoff — borrowed, left running.');
      return;
    }
    const face = this._donorFace(donor);
    try {
      /* WS-C (H-6): the v2ray donor stops through app.js's
       * donorStopHook — the SAME cleanup the face's own funnel
       * stop performs (the started object, the ByeDPI hop, the
       * traffic session) — never a bare controller stop that
       * would leak the hop/session the direct start created. */
      if (donor === 'v2ray' && typeof this.donorStopHook === 'function') {
        await this.donorStopHook(donor, face);
        return;
      }
      if (!face) return;
      if (typeof face.stop === 'function') await face.stop();
      else if (typeof face.disconnect === 'function') await face.disconnect();
    } catch { /* cleanup only — a donor that will not stop must not mask the handoff's result */ }
    finally { this._activeDonorFace = null; }
  }
  /* Dual-proof donor wait (mobile _waitForDonor): up to 60 s,
   * polling every 600 ms, requiring BOTH the donor's own
   * reported-up state AND a successful TCP connect to its
   * SOCKS port. */
  async _waitForDonor(donor, gen) {
    const address = this.donorSocksAddress(donor);
    if (!address) return false;
    const port = Number(address.slice(address.lastIndexOf(':') + 1));
    /* WS-C (H-6): reported-up is read from the face that was
     * actually started (the sing-box face's running flag / the
     * shared 'v2ray' engineState word it paints), not from the
     * nominal donor controller — a sing-box donor leaves
     * CTRLS.v2ray.running false forever. */
    const c = this._donorFace(donor);
    const budget = this.donorWaitMs || 60000;
    const poll = this.donorPollMs || 600;
    const deadline = Date.now() + budget;
    while (Date.now() < deadline) {
      if (gen !== this._bootstrapGen) return false;
      const reportedUp = !!c && (c.running === true || isConnectedWord(engineState.get(c.engine)));
      if (reportedUp) {
        const r = await apiPost('/api/net/tcp-ping', { host: '127.0.0.1', port, timeoutMs: 2000 })
          .catch(e => ({ ok: false, error: String(e.message || e) }));
        if (r && r.ok) return true;
      }
      await sleep(poll);
    }
    return false;
  }
  /* prepareIfNeeded({force}) — the mobile gate, verdict-
   * returning: {proceed} | {failed, message} | {cancelled}.
   * 'off' or a fresh pass (≥5 min) proceeds at once; force
   * re-fetches even while fresh (the manual Prepare). A bare
   * prepare is NEVER sent: the only sends carry the arranged
   * egress ({socks} from a donor this shell started, or
   * {relay:true} against a saved relay). */
  async prepareIfNeeded(opts) {
    const force = !!(opts && opts.force);
    const donor = this.bootstrapDonor();
    /* BUILD 2049 WS-C (review B-1): the core is ENSURED at
     * entry, before ANY dashboard call — passReady()'s
     * guardianStatus() does not start a stopped core (api()
     * throws status 0), so without this every donor/relay
     * prepare against a stopped core failed deterministically
     * ("Bootstrap via relay failed.") and aborted the connect.
     * Mirrors D7's paint-path adoption (paintMozillaAccount).
     * A core that cannot be started does not change the
     * verdict shape: the handoff below fails honestly at its
     * own step, so the ensure failure is logged, not thrown. */
    try { await this.ensureCoreRunning(); }
    catch (e) {
      shellLogSvc('shell mozilla prepare: ensureCoreRunning failed: ' +
        String((e && e.message) || e));
    }
    if (donor === 'off') {
      /* BUILD 2049 WS-C (review Low): a MANUAL Prepare with no
       * donor chosen can only honestly report the pass that
       * already exists — with a stale pass it must say a donor
       * must be chosen, never paint a false "prepared". The
       * connect gate (no force) proceeds as before. */
      if (!force) return { verdict: 'proceed' };
      if (await this.passReady()) return { verdict: 'proceed' };
      return { verdict: 'failed', message: 'No bootstrap donor is chosen and the stored pass is not fresh — choose a donor (or the relay) in the Bootstrap card first, or Prepare again once the pass is fresh.' };
    }
    if (!force && await this.passReady()) return { verdict: 'proceed' };
    if (this._prepareFlight) return this._prepareFlight;
    const p = this._prepareIfNeededImpl(donor, force);
    this._prepareFlight = p;
    const clear = () => { if (this._prepareFlight === p) this._prepareFlight = null; };
    p.then(clear, clear);
    return p;
  }
  async _prepareIfNeededImpl(donor, force) {
    const gen = ++this._bootstrapGen;
    try {
      if (donor === 'relay') {
        await this.prepareRelay();
        if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
        /* BUILD 2054 (F2): prepare CONFIRMS (see the donor
         * path below) — a relay prepare that landed no fresh
         * pass fails here, not at the owner's next connect. */
        if (!(await this.passReady())) {
          return { verdict: 'failed', message: 'Bootstrap via the relay finished, but the core still reports no fresh pass — the connect stops here instead of stamping a session that cannot exist.' };
        }
        return { verdict: 'proceed' };
      }
      try {
        const startError = await this._startDonor(donor);
        if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
        if (startError) return { verdict: 'failed', message: startError };
        const up = await this._waitForDonor(donor, gen);
        if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
        if (!up) {
          return { verdict: 'failed', message: 'Bootstrap via ' + donor + ' timed out — the donor did not come up.' };
        }
        await this.prepare(this.donorSocksAddress(donor));
        if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
        /* BUILD 2054 (F2): prepare CONFIRMS. A 200 from the
         * core's prepare is a claim, not a fact — the connect
         * proceeds only when the core's own status reports
         * the fresh pass (the ONE freshness predicate,
         * passReady). Without it, Mozilla would wake to no
         * usable pass and the session could never exist;
         * failing HERE names the real step instead of
         * stamping a dead connect downstream. */
        if (!(await this.passReady())) {
          return { verdict: 'failed', message: 'Bootstrap via ' + donor + ' finished, but the core still reports no fresh pass — the connect stops here instead of stamping a session that cannot exist.' };
        }
        return { verdict: 'proceed' };
      } finally {
        await this._stopDonor(donor);
      }
    } catch (e) {
      // Mobile build 2074: a plain sentence — the core's raw
      // message stays in the core's own diagnostics. ONE
      // exception: the relay precondition (the core's 400 "no
      // Worker relay is saved…") is the sentence the user must
      // act on, so it surfaces (delta2049-mozilla §5 test).
      if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
      if (donor === 'relay' && e && e.status === 400) {
        return { verdict: 'failed', message: String(e.message || e) };
      }
      return { verdict: 'failed', message: 'Bootstrap via ' + donor + ' failed.' };
    }
  }
  /* prepare(socks) — the ONLY donor send: {socks}. The bare-{}
   * first attempt of the old shape is DELETED (D2): a bare
   * prepare is contract-bound to the core's 400 egress demand
   * and is never sent. */
  async prepare(donorSocks) {
    if (!donorSocks) {
      throw new Error('Mozilla bootstrap prepare needs an arranged egress (a donor SOCKS or the saved relay) — a bare prepare is never sent.');
    }
    return this.api('POST', '/api/bootstrap/prepare', { socks: donorSocks }, MOZILLA_API_SLOW_TIMEOUT_MS, 'Prepare');
  }
  /* The relay path (D5): save the pair in the core (its
   * owner-only config; status reports only relay_url +
   * relay_key_set), then prepare with {relay:true}. The core's
   * precondition 400 ("no Worker relay is saved…") surfaces
   * verbatim — it is the sentence the user must act on. */
  async saveRelay(url, key) {
    return this.api('POST', '/api/bootstrap/relay', { url: String(url || ''), key: String(key || '') }, MOZILLA_API_TIMEOUT_MS, 'Prepare');
  }
  async prepareRelay() {
    return this.api('POST', '/api/bootstrap/prepare', { relay: true }, MOZILLA_API_SLOW_TIMEOUT_MS, 'Prepare');
  }
  async restartProxy() { return this.api('POST', '/api/proxy/restart', {}); }
  /* Pick a location (POST /api/location {country}). BUILD 2048J
   * (M5): the core restarts its proxy on a pick — when the engine
   * word is Connected that word was earned by the OLD location's
   * proofs, so it drops to Connecting and Connected must be
   * RE-EARNED by a fresh proof (proc alive + the dashboard
   * answering, Mozilla's proofs per ENGINE_CFG); a failed
   * re-proof paints Failed and surfaces, never a stale Connected
   * over an unproven proxy. When not Connected the pick is the
   * plain API call, exactly as before. */
  async setLocation(country) {
    const wasConnected = isConnectedWord(engineState.get(this.engine));
    const r = await this.api('POST', '/api/location', { country });
    if (!wasConnected) return r;
    engineState.set(this.engine, 'Connecting');
    try {
      const st = await svc('proc.state', { name: ENGINE_CFG.mozilla.proc }).catch(() => null);
      if (!st || !st.running) throw new Error('The Mozilla core stopped during the location change.');
      const status = await this.guardianStatus();
      /* BUILD 2048 G5 (M5+): the re-proof ALSO fails when the
       * status the core returns carries a failure word — both
       * fields are in the core's real StatusView
       * (core/internal/service/dashboard_api.go: top-level
       * connect_failure, proxy.wake_error; both omitempty, so
       * non-empty means the last connect/wake attempt failed).
       * A dashboard that merely ANSWERS while reporting its
       * proxy dead has not re-earned Connected. */
      const cf = (status && status.connect_failure) || '';
      const we = (status && status.proxy && status.proxy.wake_error) || '';
      if (cf || we) throw new Error('The Mozilla core reports the new location is not carrying traffic: ' + (cf || we));
      /* BUILD 2054 (F2): the re-proof is the traffic proof —
       * the restarted proxy must demonstrably carry traffic
       * on the new location before Connected stands again
       * (the pre-2054 re-proof accepted a merely-answering
       * dashboard). */
      await this.mozillaTrafficProof();
    } catch (e) {
      if (e && e.cancelled) {
        if (!this.running) engineState.set(this.engine, 'Idle');
        throw e;
      }
      engineState.set(this.engine, 'Failed');
      throw e;
    }
    engineState.set(this.engine, 'Connected');
    return r;
  }
  /* Accounts on the core (mozilla-flow-contract §5): GET
   * /api/accounts -> {accounts:[AccountView]}; signed-in <=>
   * at least one account exists. */
  async accounts() {
    const r = await this.api('GET', '/api/accounts');
    return (r && Array.isArray(r.accounts)) ? r.accounts : [];
  }
  /* Sign out (BUILD 2048G): the contract's account-delete IS
   * the sign-out surface — DELETE /api/accounts/{id} removes
   * the account (and its device registration) from the core.
   * Every signed-in account is removed; the count removed is
   * returned so the page can say what happened. With no
   * account on the core there is nothing to sign out of and
   * the call fails honestly instead of painting success. */
  async signOut() {
    const accts = await this.accounts();
    if (!accts.length) throw new Error('No Mozilla account is signed in on the core — nothing to sign out of.');
    let removed = 0;
    for (const a of accts) {
      if (!a || !a.id) continue;
      await this.api('DELETE', '/api/accounts/' + encodeURIComponent(a.id));
      removed++;
    }
    if (!removed) throw new Error('The core reported accounts without ids — sign-out could not target any of them.');
    /* BUILD 2048 G5 (L5): sign-out also clears the sign-in
     * view's session partition in main — the FxA cookies that
     * signed this account in must not outlive it. Best-effort:
     * the accounts are already removed core-side. */
    try {
      await apiPost('/api/mozilla/clear-signin-storage', {});
    } catch { /* best-effort */ }
    return removed;
  }
  /* Sign-in link (dashboard.go handleLoginLink; core_api.dart
   * loginLink): POST /api/session/link is local-token only —
   * main's net:httpLocal attaches X-Local-Token from the data
   * dir's local-api.token — and answers {path: '/app/login/<code>',
   * expires_in}; the app opens base + path in the browser, which
   * is then signed in, once, within the link lifetime. */
  async sessionLink() {
    // The dashboard binds a moment after the process reports
    // running — retry the not-running answer for up to ~12 s.
    // FIX ROUND 1 (M2): the same cold-start window also covers
    // the token race — handleLoginLink rejects a missing/stale
    // local-api.token with HTTP 403 ("only the app on this
    // device…") while main has not yet read/written the token;
    // that 403 is transient in this window and must ride the
    // retry loop too, not fail the sign-in instantly.
    let lastErr = null;
    for (let i = 0; i < 12; i++) {
      try {
        const r = await this.api('POST', '/api/session/link', {});
        const p = r && r.path;
        if (!p || typeof p !== 'string') throw new Error('The core did not return a sign-in link.');
        return this.dashboardBase + (p.startsWith('/') ? p : '/' + p);
      } catch (e) {
        lastErr = e;
        const retryable = /not running|unreachable/i.test(String(e.message || e)) || e.status === 403;
        if (!retryable) throw e;
        await sleep(1000);
      }
    }
    throw lastErr || new Error('The core did not answer.');
  }
  /* ---------- BUILD 2048E: the in-app Mozilla flow (owner spec
   * 2026-11-30) — the old Flutter host's contract, NOT the core's
   * dashboard web panel. Sign-in: POST /api/signin {browser:true}
   * starts a browser sign-in (core/internal/service/dashboard_
   * api.go handleSignInStart -> signin_flow.go startBrowser); the
   * session waits at step need_browser with the FxA authorize URL
   * in auth_url (fxa.BrowserAuthURL — Mozilla's OWN site). The
   * user signs in there in the system browser; the APP verifies
   * by polling GET /api/signin/{id} at the old host's cadence
   * (signin_dialog.dart: Timer.periodic 1 s) until the core
   * reports a finished step; the core bounds the whole sign-in
   * at 15 min (signin_flow.go signInTimeout), which the poll
   * mirrors. A system browser cannot hand the OAuth code back
   * by itself — the old host's WebView intercepted the success
   * redirect (browser_signin_page.dart) and answered through
   * POST /api/signin/{id}/browser {code, state, error}; here the
   * same route is fed by parseMozillaSignInRedirect over the
   * success address the user pastes back into the app. Servers:
   * GET /api/locations; ping: POST /api/locations/ping {codes}
   * (the old host's core-API mechanism — core_api.dart
   * pingLocations, its slowest 150 s window); pick: POST
   * /api/location {country} (setLocation). ---------- */
  async signInStartBrowser() { return this.api('POST', '/api/signin', { browser: true }, undefined, 'Sign-in'); }
  async signInState(id) { return this.api('GET', '/api/signin/' + encodeURIComponent(id), undefined, undefined, 'Sign-in'); }
  async signInAnswerBrowser(id, result) {
    const body = { code: (result && result.code) || '', state: (result && result.state) || '' };
    if (result && result.error) body.error = result.error;
    return this.api('POST', '/api/signin/' + encodeURIComponent(id) + '/browser', body, undefined, 'Sign-in');
  }
  /* Answers a need_* step (email code / TOTP / unblock code /
   * CAPTCHA) with the value the user typed in-app:
   * POST /api/signin/{id} {value} (handleSignInAnswer; 409 when
   * the session is not waiting for an answer). */
  async signInAnswer(id, value) {
    return this.api('POST', '/api/signin/' + encodeURIComponent(id), { value }, undefined, 'Sign-in');
  }
  /* Cancels a sign-in session core-side (mozilla-flow-contract
   * §4: DELETE /api/signin/{id} -> {"cancelled": true}). BUILD
   * 2048J (M1): the contract's cancel, wired — main's
   * net:httpLocal allows DELETE for the sign-in session and
   * account routes only; this call uses the session route. */
  async signInCancel(id) {
    return this.api('DELETE', '/api/signin/' + encodeURIComponent(id), undefined, undefined, 'Sign-in');
  }
  /* The in-flight flow's core session id (H3) — per-flow state
   * for the page's paste hand-back; '' when no flow is running,
   * so a settled session can never be cross-answered. */
  activeSignInId() { return (this._signInCtx && this._signInCtx.id) || ''; }
  /* Best-effort core-side cancel of a flow context: exactly one
   * DELETE per flow (deleteSent), failures swallowed — the local
   * settle never depends on the core answering. */
  async _deleteSignInSession(ctx) {
    if (!ctx || !ctx.id || ctx.deleteSent) return;
    ctx.deleteSent = true;
    try { await this.signInCancel(ctx.id); } catch { /* best-effort */ }
  }
  /* BUILD 2048 G5 (N1): closes the sign-in VIEW in main —
   * the view's lifecycle belongs to the flow. Best-effort and
   * synchronous-safe: the bridge verb settles the view's
   * pending invoke as a user-close and closes the window.
   * Called on EVERY flow settle path (the _runSignInFlow
   * finally) and by abandonSignInFlow, so no outcome — success,
   * deadline, cancel, terminal failure — leaves a live
   * sign-in window behind. */
  /* BUILD 2048 (A-6): the close carries the FLOW's view id —
   * main no-ops a close whose id is not the current window's,
   * so a superseded flow's late settle can never close the
   * newer flow's window. With no id known (legacy bridge /
   * injected view stub) the close is sent without one and main
   * applies its legacy behaviour. */
  _closeSignInView(viewId) {
    /* BUILD 2059 (R-HTTP P-3): the close names the flow's view id
     * (POST /api/mozilla/signin-view/:viewId/close). With no id
     * known it falls back to the id the view helper tracked for
     * the live view; with neither it is a no-op — the view
     * settles on its own when the user closes it. */
    try {
      const id = (typeof viewId === 'number') ? viewId : mozillaSignInViewId();
      if (typeof id !== 'number') return;
      const r = apiPost('/api/mozilla/signin-view/' + encodeURIComponent(id) + '/close', {});
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch { /* best-effort */ }
  }
  /* BUILD 2053 (Mozilla, M4): the cancel semantics are SPLIT,
   * per the reference contract — a core sign-in session is
   * DELETE'd ONLY on a deliberate user act:
   *   (1) the user closes the sign-in view before completion
   *       (the flow's !viewResult branch),
   *   (2) a superseding newer sign-in (the flow's
   *       viewResult.superseded branch),
   *   plus an in-app answer-prompt DISMISSAL by the user.
   * EVERY other exit settles locally via abandonSignInFlow()
   * or by simply throwing out of the flow — no DELETE; the
   * core's own 15-min bound ends abandoned sessions.
   *
   * BUILD 2053 fix round (W7): the deliberate-cancel METHOD
   * that stood here (cancelSignInFlow) had zero callers —
   * the page has no user-facing sign-in cancel control; the
   * view's own close button IS the user cancel surface and
   * it lands in branch (1) inside the flow. The dead method
   * is REMOVED so no future maintainer can wire a control
   * to the wrong variant: the deliberate DELETE paths live
   * INSIDE _runSignInFlow (view close, supersede, prompt
   * dismissal — all via _deleteSignInSession directly), and
   * lifecycle teardown (engine stop / page-leave) uses
   * abandonSignInFlow below, which never DELETEs. */
  /* abandonSignInFlow() is LIFECYCLE TEARDOWN (page-leave in
   * app.js render(), engine stop() above): stop following the
   * flow — flag it so its poll loop / prompt race settles
   * locally within a tick, close the sign-in view — WITHOUT
   * the core DELETE. The core session is left for the core's
   * own 15-minute sign-in bound, exactly as the reference
   * client's dispose() leaves it. */
  async abandonSignInFlow() {
    const ctx = this._signInCtx;
    this._closeSignInView(ctx ? ctx.viewId : undefined);
    if (!ctx) return;
    ctx.cancelled = true;
  }
  /* Races an answer prompt against the flow deadline and the
   * cancel flag (M2): an unanswered prompt at the deadline ends
   * the flow instead of overrunning it. */
  async _raceSignInPrompt(answerPrompt, state, remainingMs, ctx) {
    return await new Promise(resolve => {
      let done = false;
      const finish = v => {
        if (done) return;
        done = true;
        clearTimeout(timer); clearInterval(watch);
        resolve(v);
      };
      const timer = setTimeout(() => finish({ kind: 'timeout' }), Math.max(0, remainingMs));
      const watch = setInterval(() => { if (ctx.cancelled) finish({ kind: 'cancelled' }); }, 25);
      Promise.resolve().then(() => answerPrompt(state)).then(
        v => finish({ kind: 'value', value: v }),
        () => finish({ kind: 'value', value: null }));
    });
  }
  /* BUILD 2048 G5 (N5): the standalone pollSignIn() helper is
   * DELETED — it had zero callers and a divergent contract
   * (its own deadline/return shape, no view phase, no cancel,
   * no session DELETE). _runSignInFlow's poll loop below is
   * the one sign-in poll; do not re-add a second one. */
  /* The whole sign-in (mozilla-flow-contract-2026-11-30.md §2):
   * start the core if needed, ask it for the sign-in link, open
   * Mozilla's page in the APP-CONTROLLED sign-in view (G6: a
   * pure system browser can never hand the OAuth code back —
   * main's ember:mozillaSignInView intercepts the success
   * navigation), hand the intercepted {code, state, error} to
   * the core via signInAnswerBrowser, then verify in-app by
   * polling GET /api/signin/{id} at 1 s until a terminal step.
   * Intermediate need_* steps are answered in-app through
   * opts.answerPrompt(state) -> signInAnswer {value};
   * need_email_link is wait-only (keep polling). When no view
   * bridge exists, the fallback opens the page externally and
   * the paste hand-back (signInAnswerBrowser) remains available
   * to the page. Resolves with the core's finished view (step
   * done, account_id set); any other outcome throws the core's
   * own error/message verbatim. */
  /* Single-flight entry (H3): a second call while a flow is in
   * flight JOINS that flow — it never starts a second
   * POST /api/signin, never paints a false failure from a
   * shared session id, and never orphans a core session. */
  async mozillaSignInFlow(opts) {
    if (this._signInFlow) return this._signInFlow;
    const p = this._runSignInFlow(opts || {});
    this._signInFlow = p;
    try { return await p; }
    finally { if (this._signInFlow === p) this._signInFlow = null; }
  }
  async _runSignInFlow(o) {
    const intervalMs = o.intervalMs != null ? o.intervalMs : MOZILLA_SIGNIN_POLL_MS;
    const timeoutMs = o.timeoutMs != null ? o.timeoutMs : MOZILLA_SIGNIN_TIMEOUT_MS;
    /* B1: ONE shell-side deadline — the core's own 15-min bound
     * — starts NOW and covers BOTH the view phase and the poll
     * phase. The pre-fix flow awaited the view before its poll
     * loop (and its deadline) even existed, so a view that never
     * answered hung forever. */
    const deadline = Date.now() + timeoutMs;
    await this.ensureCoreRunning();
    /* M3 (G5): the flow pins the dashboard base it started
     * with; a listen change under a live flow fails it honestly
     * (below) instead of silently polling a dead port. The pin
     * is MAIN's actual current base — the renderer's
     * dashboardBase routes nothing (net:httpLocal goes where
     * main's currentMozillaListen points), so the pin is read
     * through the ember:mozillaCurrentBase getter and re-read
     * at every pin check. Without the getter (legacy bridge)
     * the renderer variable is the fallback.
     * BUILD 2048 (A-7): a getter FAILURE is not a fallback —
     * the pre-fix catch silently returned dashboardBase (a
     * value that routes nothing), so the pin compared against
     * a dead value and the honest-failure protection was
     * silently disabled for that iteration. Now a failed or
     * empty getter read fails the pin check itself with a
     * listen-unverifiable error. (BUILD 2053, M4: that failure
     * settles the flow locally — no core DELETE; see the pin
     * check in the poll loop.) */
    const mainBaseGetter = async () => {
      const r = await apiGet('/api/mozilla/current-base');
      return typeof r === 'string' ? r : (r && r.base);
    };
    const mainBaseNow = async () => {
      if (mainBaseGetter) {
        let b = null;
        try { b = await mainBaseGetter(); } catch { b = null; }
        if (typeof b === 'string' && b) return b;
        throw new Error('The Mozilla core dashboard listen could not be verified — main did not report its current base, so the sign-in was cancelled rather than polling an unverified port.');
      }
      return this.dashboardBase;
    };
    const pinnedBase = await mainBaseNow();
    const start = await this.signInStartBrowser();
    if (!start || !start.id) throw new Error('The core did not start a sign-in.');
    const ctx = { id: start.id, cancelled: false, deleteSent: false, viewId: null };
    this._signInCtx = ctx;
    const emit = s => { if (typeof o.onState === 'function') { try { o.onState(s); } catch { /* painter only */ } } };
    try {
      emit(start);
      let current = start;
      let last = current;
      const timeoutError = () => new Error('Mozilla sign-in was not verified in time — the core last said: ' +
        ((last && (last.error || last.message)) || (last && last.step) || 'no answer from the core'));
      /* B1: the view phase runs CONCURRENTLY with the poll — the
       * core session exists from POST /api/signin and the old
       * Flutter host polled from the start. The view's outcome
       * is consumed by the poll loop when it settles; the poll
       * reaching a terminal step first (e.g. the paste
       * hand-back answered the session) also ends the flow. */
      let viewSettled = false, viewResult = null, viewError = null, viewHandled = false;
      if (current.step === 'need_browser') {
        const url = current.auth_url;
        /* BUILD 2053 (M4): no auth_url is NOT a deliberate user
         * act — settle locally, no DELETE (the core's 15-min
         * bound ends the abandoned session). Supersedes the
         * pre-2053 G5 (N4) delete-on-hand-off-failure shape. */
        if (!url) { throw new Error(current.message || 'The core returned no sign-in link.'); }
        const openSignInView = o.openSignInView || (u => mozillaSignInView(u));
        if (openSignInView) {
          Promise.resolve().then(() => openSignInView(url)).then(
            r => { viewSettled = true; viewResult = r; },
            e => { viewSettled = true; viewError = e; });
          /* BUILD 2048 (A-6): learn THIS flow's view id from
           * main while the view is open, so the flow's settle
           * close (finally, below) names its own window and can
           * never close a successor's. The settle result also
           * carries the id (adopted in the poll loop) as a
           * second source. A missing getter (legacy bridge /
           * injected stub) leaves the id unknown and the close
           * falls back to main's legacy no-id behaviour. */
          try {
            const rr = await apiGet('/api/mozilla/signin-view/current');
            const vid = (typeof rr === 'number') ? rr : (rr && rr.viewId);
            if (typeof vid === 'number') ctx.viewId = vid;
          } catch { /* id unknown — the close falls back to the helper-tracked id */ }
        } else {
          const openExternal = o.openExternal || (u => openExternalUrl(u));
          /* BUILD 2053 (M4): a bridge/open failure is not a
           * deliberate user act — settle locally, no DELETE. */
          if (!openExternal) { throw new Error('No sign-in view or browser bridge available — cannot open Mozilla\'s sign-in page.'); }
          const opened = await openExternal(url);
          if (opened === false) { throw new Error('Mozilla\'s sign-in page could not be opened in your browser.'); }
          viewHandled = true; // external browser: the paste hand-back + poll own the wait
        }
      } else {
        viewHandled = true;
      }
      const ANSWER_STEPS = ['need_email_code', 'need_totp', 'need_unblock_code', 'need_captcha'];
      let promptedKey = null;
      /* G5 (M2 variant): the step instance an answer was
       * submitted for, and the one that already spent its
       * single wrong-code re-prompt. */
      let answeredKey = null;
      let repromptUsedKey = null;
      if (!(current.step === 'done' || current.step === 'failed' || current.step === 'cancelled')) {
        for (;;) {
          if (ctx.cancelled) {
            /* BUILD 2053 (M4) + fix round (W7): the flag's
             * only setter is abandonSignInFlow() (lifecycle
             * teardown), which never sends a DELETE — the
             * deliberate DELETE acts are the flow-internal
             * branches below (view close, supersede, prompt
             * dismissal). This branch only settles. */
            throw new Error('Mozilla sign-in cancelled.');
          }
          /* BUILD 2048 (A-7) + BUILD 2053 (M4): an unverifiable
           * pin fails the flow with the getter's error, exactly
           * like a proven listen change — but NEITHER deletes
           * the core session: a listen-pin failure is not a
           * deliberate user act, so the flow settles locally
           * and the core's 15-min bound ends the session. */
          let baseNow;
          try { baseNow = await mainBaseNow(); }
          catch (e) { throw e; }
          if (baseNow !== pinnedBase) {
            throw new Error('The Mozilla core dashboard listen changed during sign-in (was ' + pinnedBase +
              ', now ' + baseNow + ') — the sign-in was cancelled rather than polling a dead port.');
          }
          if (!viewHandled && viewSettled) {
            viewHandled = true;
            if (viewResult && typeof viewResult.viewId === 'number') ctx.viewId = viewResult.viewId;
            /* BUILD 2053 (M4): a view BRIDGE error is not a
             * deliberate user act — settle locally, no DELETE. */
            if (viewError) { throw viewError; }
            if (viewResult && viewResult.superseded) {
              /* G5 (N1) + BUILD 2053 (M4) rule (3): a NEWER
               * sign-in invoke replaced this flow's window — a
               * superseding sign-in IS one of the three
               * deliberate DELETE acts. Hand the core session
               * back (DELETE) and say exactly what happened —
               * never the false "window was closed" cancel,
               * never a success. */
              await this._deleteSignInSession(ctx);
              throw new Error('This sign-in was replaced by a newer sign-in window — the newer one owns the sign-in now.');
            }
            if (!viewResult) {
              /* BUILD 2053 (M4) rule (1): the user closed the
               * view with no success — a deliberate user act:
               * DELETE the core session and settle honestly. */
              await this._deleteSignInSession(ctx);
              throw new Error('The sign-in window was closed before Mozilla verified the sign-in.');
            }
            /* BUILD 2053 (M4): an answer hand-off failure is
             * not a deliberate user act — settle locally, no
             * DELETE. */
            try { await this.signInAnswerBrowser(ctx.id, viewResult); }
            catch (e) { throw e; }
          }
          /* BUILD 2053 (M4): the deadline is the core's own
           * 15-min bound mirrored — timing out is NOT a
           * deliberate user act: settle locally, no DELETE. */
          if (Date.now() >= deadline) { throw timeoutError(); }
          try {
            last = await this.signInState(ctx.id);
            emit(last);
            if (last && (last.step === 'done' || last.step === 'failed' || last.step === 'cancelled')) { current = last; break; }
          } catch (e) {
            /* BUILD 2053 (M4): a poll error never deletes; at
             * the deadline it settles the flow locally. */
            if (Date.now() >= deadline) { throw e; }
          }
          if (last && ANSWER_STEPS.includes(last.step)) {
            /* M2: prompt ONCE per step instance (step + the
             * core's updated stamp); a dismissal cancels the
             * flow honestly instead of re-asking every tick,
             * and the deadline races the open prompt.
             * G5 (M2 variant): a WRONG answer leaves the core
             * re-waiting on the SAME step — sometimes with the
             * stamp bumped (a fresh instance: the key changes
             * and the normal path re-prompts), sometimes with
             * the stamp UNCHANGED (the key never changes, and
             * prompt-once would strand the user with no way to
             * retry). So after an answer was submitted for a
             * step instance, exactly ONE re-prompt for that
             * persisting instance is allowed (repromptUsedKey);
             * a second wrong answer ends the prompts and the
             * deadline owns the flow from there. */
            const key = last.step + '|' + (last.updated || '');
            const askStep = async () => {
              const outcome = await this._raceSignInPrompt(o.answerPrompt, last, deadline - Date.now(), ctx);
              /* BUILD 2053 (M4): a prompt TIMEOUT is not a
               * deliberate act — settle locally, no DELETE. */
              if (outcome.kind === 'timeout') { throw timeoutError(); }
              if (outcome.kind === 'cancelled') {
                /* The flag's only setter is abandonSignInFlow()
                 * (W7) — lifecycle teardown, no DELETE was or
                 * will be sent for this exit. This branch only
                 * settles. */
                throw new Error('Mozilla sign-in cancelled.');
              }
              const value = outcome.value;
              if (value == null || String(value).trim() === '') {
                /* BUILD 2053 (M4): an in-app answer-prompt
                 * DISMISSAL by the user IS a deliberate act —
                 * keep the DELETE here. */
                await this._deleteSignInSession(ctx);
                throw new Error('Mozilla sign-in cancelled — the code prompt was dismissed.');
              }
              /* BUILD 2053 (M4): a failed answer hand-off is
               * not a deliberate act — settle locally, no DELETE. */
              try { await this.signInAnswer(ctx.id, value); }
              catch (e) { throw e; }
              answeredKey = key;
            };
            if (typeof o.answerPrompt === 'function' && key !== promptedKey) {
              promptedKey = key;
              repromptUsedKey = null;
              await askStep();
            } else if (typeof o.answerPrompt === 'function' && answeredKey === key && repromptUsedKey !== key) {
              repromptUsedKey = key;
              await askStep();
            }
          } else if (last) {
            promptedKey = null;
            answeredKey = null;
            repromptUsedKey = null;
          }
          if (Date.now() >= deadline) { throw timeoutError(); }
          await sleep(Math.max(0, Math.min(intervalMs, deadline - Date.now())));
        }
      }
      if (current.step !== 'done') {
        throw new Error(current.error || current.message ||
          (current.step === 'cancelled' ? 'Sign-in cancelled' : 'Mozilla sign-in did not complete (' + current.step + ').'));
      }
      return current;
    } finally {
      /* G5 (N1): EVERY settle path out of this flow — poll
       * success (incl. a need_email_link completed elsewhere),
       * deadline, cancel, terminal failure — closes the
       * sign-in view; the view never outlives its flow.
       * BUILD 2048 (A-6): the close names THIS flow's view id —
       * if a newer flow's window has replaced it, main no-ops
       * the close instead of killing the successor's window. */
      this._closeSignInView(ctx.viewId);
      if (this._signInCtx === ctx) this._signInCtx = null;
    }
  }
  /* The server/country list, in-app (core_api.dart locations):
   * {locations:[{code,name,city,server,recommended,ping_ms?,
   * ping_error?}], pinged_at}. */
  async locations() { return this.api('GET', '/api/locations'); }
  /* In-app ping via the core API (core_api.dart pingLocations —
   * the core measures the real delay through each location; the
   * answer can take up to two minutes, so the bridge is given
   * the old host's 150 s-class window, not its 30 s default).
   * BUILD 2055 (WS1): the core now STREAMS the answer (NDJSON,
   * one LocationPing line per location as it completes, a
   * final {"done":true,...} line) and the shell renders each
   * row as its result lands via onPing(record) — the reference
   * client's shape, replacing the all-or-nothing blocking call
   * whose 409-or-2-minute silence was the 2054 defect. A pass
   * failure is a whole 409 JSON answer BEFORE any stream: it
   * throws with the core's own words (api()'s extraction) and
   * .status set, exactly as the batch path did. When the
   * stream bridge is unavailable (an older preload, the stub
   * suites), fall back to the batch api() call and feed its
   * locations through onPing in order. */
  async pingLocations(codes, onPing) {
    /* BUILD 2059 (Phase 3, Mozilla): an explicit ping measures
     * every location, also those slow lately (fresh: true —
     * upstream handleLocationPing reads Fresh + Stream, as
     * arman's core_api.dart sends {codes, fresh, stream:true}
     * for explicit pings). The batch fallback below is the
     * non-streaming shape, so it carries fresh without stream. */
    const body = { codes: codes || [], fresh: true, stream: true };
    const batchBody = { codes: codes || [], fresh: true };
    let done = null;
    let measured = 0;
    let r;
    try {
      r = await apiDashboardStream('POST', '/api/locations/ping', body, MOZILLA_PING_TIMEOUT_MS, line => {
      let rec = null;
      try { rec = JSON.parse(line); } catch { return; /* a partial/garbled line is skipped, never fatal */ }
      if (!rec) return;
      if (rec.done) { done = rec; return; }
      if (rec.code) {
        measured++;
        if (typeof onPing === 'function') onPing(rec);
      }
      });
    } catch (e) {
      /* The stream failed before delivering any line: fall back
       * to the batch POST (R-HTTP P-2), feeding its locations
       * through onPing in order, exactly as the old fallback
       * did. A failure AFTER lines landed rethrows — the batch
       * would double-deliver the rows already painted. */
      if (measured > 0 || done) throw e;
      const res = await this.api('POST', '/api/locations/ping', batchBody, MOZILLA_PING_TIMEOUT_MS, 'Ping');
      if (typeof onPing === 'function') {
        const list = Array.isArray(res) ? res : ((res && res.locations) || []);
        for (const rec of list) { if (rec && rec.code) onPing(rec); }
      }
      return res;
    }
    /* The diagnosable trail, same as api() (2052 W5): the ping
     * call lands in service.log with its final status. */
    shellLogSvc('shell mozilla api POST /api/locations/ping -> ' + (r ? r.status : 'no-answer'));
    if (!r || r.status === 0) throw new Error('Mozilla core dashboard unreachable (the core may not be running).');
    if (r.status !== 200) {
      const msg = (r.json && (r.json.error || r.json.message)) || r.text || ('HTTP ' + r.status);
      const e = new Error('Mozilla core dashboard: ' + msg);
      e.status = r.status;
      throw e;
    }
    /* BUILD 2055 (adversarial-review fix W1): a stream that
     * ends WITHOUT its {"done":true} line is truncated — the
     * core never said the measurement completed, so the
     * partial rows already painted via onPing stand as
     * partial, but the run itself is an ERROR, never a
     * fabricated success. (The batch fallback above is
     * unaffected: it has no stream to truncate.) */
    if (!done) {
      throw new Error('Mozilla ping stream ended before completion: the core closed the stream without its done line after ' +
        measured + ' location(s) — the results shown are partial.');
    }
    return done;
  }
  /* Start ONLY the core process (for the dashboard / sign-in),
   * without the connect flow's TUN + SOCKS proofs: sign-in must
   * stay reachable while the tunnel path is broken. Idempotent —
   * a core the service already holds is left alone. The full
   * connect (start()) remains the only path that earns
   * 'Connected'. */
  async ensureCoreRunning() {
    /* BUILD 2059 (Phase 3, Mozilla — arman failedFast): a core
     * that died within 15 s of its spawn is not restarted by
     * the sign-in flow's auto-path; only an explicit user
     * start() (which clears _failedFast) tries again. */
    if (this._failedFast) {
      throw new Error('The Mozilla core stopped within ' + Math.round(this._failedFast.elapsedMs / 1000) +
        ' s of starting (exit code ' + this._failedFast.code + ') — press Connect to try again.');
    }
    const st = await svc('proc.state', { name: ENGINE_CFG.mozilla.proc }).catch(() => null);
    if (st && st.running) {
      /* BUILD 2048J (H2): a running core is ADOPTED through the
       * same path start() uses (session base, then the recorded
       * listen) before any dashboard call — the pre-fix early
       * return left the base aimed at the session default, so
       * after an app restart with the core on a moved port the
       * sign-in called a dead 10820 and reported the FALSE
       * "core not running". A running core whose dashboard
       * answers nowhere is reported as exactly that — never as
       * "not running", and prepare is never run under it (its
       * bind test would move the live core's port, M3). */
      if (await this._adoptableRunningCore()) return;
      throw new Error('The Mozilla core is running, but its dashboard did not answer on the session or recorded listen — stop the Mozilla engine and try again.');
    }
    const prep = await apiPost('/api/mozilla/prepare-data', {});
    if (!prep || !prep.ok || !prep.dataDir) {
      throw new Error('Mozilla core data dir could not be prepared: ' + ((prep && prep.error) || 'unknown error'));
    }
    this.notePreparedListen(prep);
    this.cfg = { ...ENGINE_CFG.mozilla, args: ['-app', '-data-dir', prep.dataDir] };
    const spawnOpts = this.mozillaSpawnOpts(null);
    await svc('proc.start', { name: this.cfg.proc, exe: exePath(this.cfg.folder, this.cfg.exe), args: this.cfg.args,
      stdin: spawnOpts.stdin, workDir: spawnOpts.workDir });
    /* BUILD 2059 (Phase 3, Mozilla — failedFast): the spawn
     * clock starts here, as in start(). */
    this._coreStartAt = Date.now();
    await waitProcRunning(this.cfg.proc, 15000);
  }
}


/* ---------- V2Ray traffic accounting poller (UI-S-B2 task 2) ----
 * While v2ray is
 * Connected, poll the core's metrics endpoint
 * http://127.0.0.1:49201/debug/vars every 5 s — bounded to the
 * connected session only, stopped on disconnect. Parses BOTH
 * stats shapes the core emits: the nested
 * stats.outbound.<tag>.{uplink,downlink} (verified live against
 * the decoy core) and the flat expvar keys
 * "outbound>>><tag>>>>traffic>>>uplink". Totals exclude the
 * 'metrics' outbound itself (it carries these very polls).
 * Deltas go to window.EmberControllers.onTraffic({up, down}),
 * which app.js registers; a totals reset (core restart) REBASES
 * — the delta for that sample is 0 and the new totals become
 * the baseline (FIX-ADV M5: counting the full new totals would
 * double-count bytes already persisted and could trip the
 * session data budget on phantom traffic). */
const trafficPoller = {
  timer: null, last: null,
  parseTotals(text) {
    let up = 0, down = 0, found = false;
    let j = null;
    try { j = JSON.parse(text); } catch { /* fall through to regex */ }
    if (j && j.stats && j.stats.outbound) {
      for (const [tag, v] of Object.entries(j.stats.outbound)) {
        if (tag === 'metrics' || !v) continue;
        up += Number(v.uplink) || 0; down += Number(v.downlink) || 0; found = true;
      }
      return found ? { up, down } : null;
    }
    const re = /"outbound>>>(?!metrics>>>)([^"]+)>>>traffic>>>(uplink|downlink)":\s*(\d+)/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      found = true;
      if (m[2] === 'uplink') up += Number(m[3]); else down += Number(m[3]);
    }
    return found ? { up, down } : null;
  },
  async tick() {
    const r = await apiPost('/api/net/fetch-text', { url: 'http://127.0.0.1:49201/debug/vars' }).catch(() => null);
    if (!r || !r.ok) return;
    const totals = this.parseTotals(r.text);
    if (!totals) return;
    if (!this.last) { this.last = totals; return; } // first sample = baseline
    // Totals decrease = the core restarted and its counters
    // reset: rebase (delta 0 for this sample), never count the
    // full new totals (FIX-ADV M5).
    const up = totals.up >= this.last.up ? totals.up - this.last.up : 0;
    const down = totals.down >= this.last.down ? totals.down - this.last.down : 0;
    this.last = totals;
    if ((up || down) && typeof window.EmberControllers.onTraffic === 'function') {
      window.EmberControllers.onTraffic({ up, down });
    }
  },
  sync() {
    const live = isConnectedWord(engineState.get('v2ray'));
    if (live && !this.timer) {
      this.last = null;
      this.timer = telemetryEvery(() => { this.tick().catch(() => {}); }, 5000);
      this.tick().catch(() => {});
    } else if (!live && this.timer) {
      this.timer.stop(); this.timer = null; this.last = null;
    }
  },
};
engineState.on(() => trafficPoller.sync());

const controllers = {
  v2ray: new ProcEngine('v2ray', ENGINE_CFG.v2ray),
  mozilla: new MozillaController(),
  lantern: new LanternEngine(),
  singbox: new SingboxEngine(), // second core for hy2/tuic/naive/snell/anytls profiles (state word: 'v2ray')
};

/* Boot reconciliation (audit W3): the service and its children
 * survive an app restart, so at boot the shell adopts what the
 * service actually holds instead of assuming every engine is down.
 * Adoption requires the SAME proofs as a fresh connect — a running
 * proc alone never earns 'Connected'. A child whose proof fails is
 * left running and untouched; its engine simply stays 'Idle' here. */
/* BUILD 2049 WS-C (review H-5): the F-15a session-owner
 * discipline as ONE helper, shared by reconcile() and the
 * funnel's re-read. Several engines can be ProcEngines over
 * ONE service proc; the proc's
 * live session BELONGS to exactly one face — the one whose
 * connect started it. While a session is live that face is
 * the one marked running; with no live face (boot), the owner
 * is opts.sessionEngine when it is one of the proc's faces,
 * else the proc's first face — reconcile()'s exact rule. */
function procFaceInstances(proc) {
  const out = [];
  const seen = new Set();
  for (const c of Object.values(controllers)) {
    if (c instanceof ProcEngine && c.cfg && c.cfg.proc === proc && !seen.has(c)) {
      seen.add(c); out.push(c);
    }
  }
  return out;
}
function procSessionOwner(proc, opts) {
  const faces = procFaceInstances(proc);
  if (!faces.length) return null;
  if (faces.length === 1) return faces[0].engine;
  const running = faces.find(c => c.running);
  if (running) return running.engine;
  const want = opts && opts.sessionEngine;
  if (want && faces.some(c => c.engine === want)) return want;
  return faces[0].engine;
}
async function proveProcLive(c, opts) {
  /* WS-C (H-5): when the caller names a session context
   * (opts.sessionEngine — the funnel's re-read and reconcile
   * both do), a face that does not own the proc's session
   * proves NOTHING from it: the shared proc's TUN/SOCKS proofs
   * belong to the owner's session, never to a sibling face. */
  if (opts && opts.sessionEngine !== undefined) {
    const owner = procSessionOwner(c.cfg.proc, opts);
    if (owner && owner !== c.engine) return false;
  }
  const st = await svc('proc.state', { name: c.cfg.proc });
  if (!st || !st.running) return false;
  if (c.cfg.socksPort) {
    // Capture mode (FIX-ROUND4): in Proxy mode a session was
    // started WITHOUT the TUN bridge, so adoption must not demand
    // a TUN session either — the SOCKS proof alone adopts it, and
    // the adopted engine records that no TUN was raised so its
    // stop() mirrors its start.
    if (!captureProxyMode(opts)) {
      const tun = await svc('tun.state', {});
      if (!tun || String(tun.state || '').toLowerCase() !== 'up') return false;
      c.tunRaised = true;
    }
    if (c.cfg.verifySocks) await waitSocksAnswer(c.cfg.socksPort, 5000);
  }
  return true;
}
/* BUILD 2049 (Item 4, D-2): the per-engine REAL-STATE re-reads
 * — the same proof-grade functions reconcile() uses at boot,
 * factored so toggleConnect's post-failure resolution calls
 * the SAME code (one truth, two callers). Each returns
 * {word, running, detail?} painted from the engine's own state
 * surface, or null when no surface answered. 'Connected' is
 * returned only on the engine's own proof-grade reading. */
async function readProcRealState(c, opts) {
  const o = opts || {};
  try {
    /* WS-C (H-5): a face that does not own the proc's session
     * reads NOT-connected outright — not 'Connecting' off the
     * sibling's live-but-unproven proc either (that misreading
     * is what suppressed the failure dialog in the review's
     * repro: the dialog never opened for the failed face). */
    if (o.sessionEngine !== undefined) {
      const owner = procSessionOwner(c.cfg.proc, o);
      if (owner && owner !== c.engine) {
        return { word: 'Idle', running: false, detail: 'the live ' + c.cfg.proc + ' session belongs to ' + owner };
      }
    }
    if (await proveProcLive(c, o)) return { word: 'Connected', running: true };
    const st = await svc('proc.state', { name: c.cfg.proc }).catch(() => null);
    if (st && st.running) return { word: 'Connecting', running: false, detail: 'the process is running but its proofs did not pass' };
    return { word: 'Idle', running: false };
  } catch {
    // A proof threw (e.g. the SOCKS fetch failed): the proc may
    // still be alive — report its process truth, never a
    // fabricated Connected.
    const st = await svc('proc.state', { name: c.cfg.proc }).catch(() => null);
    if (st && st.running) return { word: 'Connecting', running: false, detail: 'the process is running but unproven' };
    if (st) return { word: 'Idle', running: false };
    return null;
  }
}
async function readLanternRealState() {
  const lantern = controllers.lantern;
  try {
    const word = await lantern._statusWord();
    if (word) {
      const paint = lanternPaintWord(word);
      return { word: paint || 'Connecting', running: word === 'connected', detail: 'daemon reported "' + word + '"' };
    }
  } catch { /* fall through to the daemon-process reading */ }
  const st = await lantern.daemonState().catch(() => null);
  if (st) return { word: st.running ? 'Connecting' : 'Idle', running: false, detail: 'daemon process ' + (st.running ? 'running, VPN word unknown' : 'not running') };
  return null;
}
async function readMozillaRealState(opts) {
  const moz = controllers.mozilla;
  const base = await readProcRealState(moz, opts);
  // D-9d: the re-read includes the dashboard's own session
  // word when the core answers.
  try {
    const st = await moz.guardianStatus();
    if (st && (st.connect_failure || (st.proxy && st.proxy.wake_error))) {
      return { word: 'Failed', running: false, detail: String(st.connect_failure || st.proxy.wake_error) };
    }
    /* BUILD 2054 (F2): a Connected re-read must be backed
     * by the core's own session evidence. The pre-2054 read
     * consulted the status only for failure fields, so a
     * core that answered while holding NO session (no
     * upstream named) still re-stamped Connected over the
     * owner's dead tunnel. An answered status naming no
     * upstream — and not merely asleep (a sleeping proxy is
     * a live session at rest; it wakes on the next
     * connection and its wake failure, if any, arrives as
     * wake_error above) — means there is no session,
     * whatever the proc/TUN proofs say. */
    if (base && isConnectedWord(base.word) && st) {
      const ev = mozillaSessionEvidence(st);
      if (!ev.upstream && !ev.sleeping) {
        return { word: 'Failed', running: false, detail: 'the Mozilla core reports no live session (it names no upstream server) — the tunnel was up but no session was established' };
      }
    }
    if (base && st) base.detail = ((base.detail || '') + ' core status answered').trim();
  } catch { /* dashboard silent — the proc reading stands */ }
  return base;
}
/* The funnel's one re-read entry (app.js resolveFromRealState
 * calls this): dispatch by engine to its §3 surface. */
async function readRealState(engine, opts) {
  const c = controllers[engine];
  if (!c) return null;
  if (engine === 'lantern') return readLanternRealState();
  if (engine === 'mozilla') return readMozillaRealState(opts);
  if (c instanceof ProcEngine) return readProcRealState(c, opts);
  return null;
}
async function reconcile(opts) {
  const o = opts || {};
  /* BUILD 2048 (scan F-15a): several engines can be ProcEngines
   * over ONE service proc, so proveProcLive's proofs (proc + TUN
   * + SOCKS) cannot tell the faces apart: one live Xray session
   * stamped BOTH pages Connected, and the engineState listener
   * then rewrote the persisted selectedEngine to whichever face
   * painted last.
   * Adoption now keys to the engine the session BELONGS to:
   * opts.sessionEngine (app.js passes the persisted/selected
   * engine — the one whose connect started the session) when it
   * is one of the proc's faces, else the proc's first face. The
   * unselected face is skipped entirely and stays 'Idle'. */
  /* WS-C (H-5): the owner table comes from the shared
   * procSessionOwner helper — the same keying the funnel's
   * re-read applies, so boot adoption and post-failure
   * resolution can never disagree about whose session a proc
   * is. (At boot no face is marked running, so the helper
   * reduces to the F-15a rule: sessionEngine if it is a face,
   * else the first face.) */
  const procOwner = {};
  for (const c of Object.values(controllers)) {
    if (c instanceof ProcEngine && c.cfg && c.cfg.proc && procOwner[c.cfg.proc] === undefined) {
      if (procFaceInstances(c.cfg.proc).length > 1) procOwner[c.cfg.proc] = procSessionOwner(c.cfg.proc, o);
    }
  }
  const seen = new Set();
  for (const c of Object.values(controllers)) {
    if (!(c instanceof ProcEngine) || c.running) continue;
    if (seen.has(c)) continue; // one instance under two keys — prove it once
    seen.add(c);
    try {
      if (c.cfg && procOwner[c.cfg.proc] && procOwner[c.cfg.proc] !== c.engine) continue; // F-15a: not this session's face
      if (await proveProcLive(c, o)) {
        c.running = true; engineState.set(c.engine, 'Connected');
        if (Array.isArray(c.faceEngines)) for (const f of c.faceEngines) if (f !== c.engine) engineState.set(f, 'Connected');
      }
    } catch { /* proof failed — leave 'Idle', do not touch the child */ }
  }
  // Lantern: adopt an already-running daemon instead of throwing
  // 'already running' at the user on the first startDaemon call.
  try {
    const lantern = controllers.lantern;
    const st = await lantern.daemonState();
    if (st && st.running) {
      lantern.daemonRunning = true;
      try {
        // BUILD 2049 (D-1): the REAL parser — the daemon's bare
        // string word, noted into the truthful running accessor.
        const word = lanternStatusWord(await lantern.call('GET', '/vpn/status'));
        lantern._noteStatusWord(word);
        const paint = lanternPaintWord(word);
        if (paint) engineState.set('lantern', paint);
      } catch { /* daemon up, VPN word unknown — engine stays 'Idle' */ }
    }
  } catch { /* no daemon state — nothing to adopt */ }
}

// Service event stream → engine state words + stage parsing + the
// LogsController ring buffer (the buffer is fed HERE, by this one
// existing subscription — see the LogsController comment).
function wireServiceEvents() {
  /* BUILD 2059 (R-HTTP P-5): the host event stream arrives over
   * the single /ws socket now — proc.output / proc.exit are WS
   * subscriptions on it; the handler body below is unchanged.
   * tun.state arrives over the same socket but the renderer does
   * NOT subscribe to it: it is still polled (waitTunUp). */
  const handleSvcEvent = ev => {
    if (!ev || !ev.event) return;
    if (ev.event === 'proc.output') {
      if (ev.data) logs.push(ev.data.name || 'proc', ev.data.line);
      for (const c of Object.values(controllers)) if (c && c.onOutput && ev.data && ev.data.name === (c.cfg || {}).proc) c.onOutput(ev.data.line);
    }
    if (ev.event === 'proc.exit') {
      /* BUILD 2056 (WS-E2, E2b): the exit renders by CAUSE
       * (E2a), not by the bare code. A host stop is a stop: it
       * pushes the named stopped line — never "[exit code -1]"
       * — and NEVER paints 'Failed' below (a deliberate
       * teardown is not a failure; the stopped line also
       * carries no problem-class word, so it stays out of the
       * report's Problems blocks). A signal death names the
       * signal, stays problem-class via 'exit', and paints as
       * today. Numeric exits render "[exit code N]" exactly as
       * before, and an event with no cause (an older host)
       * takes that same numeric path unchanged. */
      const exitCause = ev.data ? ev.data.cause : null;
      if (ev.data && exitCause === 'host-stop') {
        logs.push(ev.data.name || 'proc', '[stopped by the host]');
      } else if (ev.data && exitCause === 'signal') {
        logs.push(ev.data.name || 'proc', '[exit: terminated by signal ' + (ev.data.signal || 'unknown') + ']');
      } else if (ev.data) {
        logs.push(ev.data.name || 'proc', '[exit code ' + ev.data.code + ']');
      }
      // BUILD 2048 (item 2): LanternEngine is not a ProcEngine
      // (no cfg.proc), so the loop below never sees lanternd's
      // exit — handle it explicitly: the local daemonRunning
      // flag clears, and a daemon that died mid-session paints
      // the engine Failed instead of leaving a stale Connected.
      // BUILD 2056 (WS-E2): a HOST stop of the daemon is a stop,
      // not a death — the flag clears, no Failed paint.
      if (ev.data && ev.data.name === 'lanternd' && controllers.lantern) {
        const word = String(engineState.get('lantern') || '').trim().toLowerCase();
        controllers.lantern.daemonRunning = false;
        if (exitCause !== 'host-stop' && (word === 'connected' || word === 'connecting')) engineState.set('lantern', 'Failed');
      }
      const seenExit = new Set();
      for (const [name, c] of Object.entries(controllers)) {
        if (!c || seenExit.has(c)) continue; // dedupe: one instance under two keys — handle it once
        seenExit.add(c);
        if (c.cfg && ev.data && ev.data.name === c.cfg.proc && c.running) {
          c.running = false;
          const word = (exitCause === 'host-stop' || ev.data.code === 0) ? 'Idle' : 'Failed';
          engineState.set(name, word);
          if (Array.isArray(c.faceEngines)) for (const f of c.faceEngines) if (f !== name) engineState.set(f, word);
          /* BUILD 2059 (Phase 3, Mozilla — failedFast): the
           * controller hears its own proc's exit, so a fast
           * death is recorded even when the paint above says
           * Idle (code 0 within 15 s still counts). */
          if (typeof c.onProcExit === 'function') c.onProcExit(ev.data);
        }
      }
    }
    /* BUILD 2050 SCAN R2-02: no 'service.state' branch — the
     * host emits no such event in 2050 (in 2049 it fed the
     * problem report's service snapshot and boot reconciliation;
     * both now take the host truth directly). A stray event of
     * that name lands nowhere, by design. */
  };
  subscribePush('proc.output', data => handleSvcEvent({ event: 'proc.output', data }));
  subscribePush('proc.exit', data => handleSvcEvent({ event: 'proc.exit', data }));
}
window.EmberControllers = { controllers, engineState, wireServiceEvents, ENGINE_CFG, isConnectedWord, reconcile, captureProxyMode, exePath, dirPath, feedConfig, waitProcRunning, waitSocksAnswer, waitTunUp, ProcEngine,
  /* BUILD 2059 (R-HTTP): the shared HTTP transport + push channel. */
  apiGet, apiPost, apiPut, apiDelete, svc, subscribePush, onWsDrop, isWsOpen, mozillaSignInView, mozillaSignInViewId, __longPollSignInViewResult, openExternalUrl, apiDashboardStream,
  /* BUILD 2049: Item 1 (Mozilla bootstrap predicate), Item 4 (the real-state
   * re-read + the Lantern wire-shape parser). */
  MOZILLA_FRESH_PASS_MARGIN_MS, mozillaPassFreshEnough, lanternStatusWord, lanternPaintWord, readRealState,
  /* BUILD 2056: WS-C log-line classes (C3). */
  isProblemLogLine, isAccessLogLine,
  LANTERN_CONNECT_BUDGET_MS, LANTERN_DISCONNECT_BUDGET_MS,
  /* BUILD 2048E: the in-app Mozilla flow's pure helpers +
   * contract constants (see MozillaController's 2048E block). */
  MOZILLA_SIGNIN_POLL_MS, MOZILLA_SIGNIN_TIMEOUT_MS, MOZILLA_API_TIMEOUT_MS, MOZILLA_API_SLOW_TIMEOUT_MS, MOZILLA_PING_TIMEOUT_MS, parseMozillaSignInRedirect, mozillaLocationPing, sortMozillaLocationsByPing,
  /* 2042 Phase 3 foundations (app.js wiring lands later):
   * logs — LogsController over the real service event stream;
   * byedpi — DPI Lab ciadpi controller (ZAPRET_STRATEGIES lists
   * the six strategies). */
  logs, byedpi: new ByeDpiController(), ZAPRET_STRATEGIES, ZAPRET_PORT,
  /* onTraffic — callback slot app.js registers for traffic deltas
   * (task 2); trafficPoller exposed for the stub tests. */
  onTraffic: null, trafficPoller };

})();
