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
async function apiDashboardStream(method, path, body, timeoutMs, onLine, opts) {
  /* BUILD 2065 F2c (Moz-4): opts.signal is the caller's Stop —
   * combined with the timeout so aborting closes the host
   * request, the host cancels the driver, and the core ctx
   * ends the measurement (Stop used to only bump a run-id
   * while the core kept measuring under pingMu). */
  const callerSignal = opts && opts.signal ? opts.signal : null;
  let res;
  try {
    res = await fetch('/api/mozilla/dashboard-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ember-api-token': emberApiToken() },
      body: JSON.stringify({ method, path, body: body === undefined ? {} : body, timeoutMs }),
      signal: callerSignal
        ? (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function'
          ? AbortSignal.any([callerSignal, emberApiTimeoutSignal(timeoutMs)].filter(Boolean))
          : callerSignal)
        : emberApiTimeoutSignal(timeoutMs),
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
 * from here (boot adoption owns that).
 * BUILD 2067 fix ADV7-2 (adversarial round-7 Medium): the read
 * had no token. A stale Idle/Failed snapshot held across a
 * disconnect + reconnect painted over session B's earned
 * Connected (word observers fired on the false demotion). The
 * word string cannot tell A-Connected from B-Connected, and a
 * controller _gen cannot either (the v2ray word may belong to
 * the singbox face, which carries its own generation) — so
 * capture the engine word's transition sequence
 * (EngineState.wordSeq) before the read and demote only if it
 * is unchanged at settle: any transition during the read
 * (disconnect, reconnect, proc.exit paint, pick re-proof)
 * makes the snapshot another session's. A stale demotion
 * candidate against a still-Connected word is resolved from
 * real state instead: ONE fresh re-read under a fresh seq
 * capture, demoting only if that seq also holds — B's own
 * proof is fresher than the stale snapshot, but if B has
 * since died silently the fresh read still demotes it. */
async function __wsRereadEngineStates() {
  for (const eng of ['v2ray', 'mozilla', 'lantern']) {
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const seq = engineState.wordSeq(eng);
        const real = await readRealState(eng);
        if (!real || !real.word) break;
        if (!isConnectedWord(engineState.get(eng)) ||
            isConnectedWord(real.word)) break;
        if (engineState.wordSeq(eng) !== seq) continue;
        if (eng === 'lantern' && controllers.lantern) controllers.lantern.daemonRunning = false;
        /* ADV8-1: a genuine demotion also clears each V2Ray
         * face's stale `running` from the merged reading's
         * per-face truth — a dead sing-box session must not
         * leave sb.running=true behind the demoted word. A
         * face with a connect flight/op owns its flag (its
         * attempt sets it on settle), so it is never written
         * mid-connect. */
        if (eng === 'v2ray' && real.faces) {
          for (const key of Object.keys(real.faces)) {
            const face = controllers[key];
            if (face && !face._connectFlight &&
                !(face._unsettledOps && [...face._unsettledOps]
                  .some(op => op.kind === 'connect'))) {
              face.running = !!real.faces[key];
            }
          }
        }
        engineState.set(eng, real.word);
        break;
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
// BUILD 2062 (B-2): verifySocks alone is NOT the V2Ray proof any
// more. Every V2Ray/sing-box connect site in app.js passes
// proofBeforeTun + extraProof (v2rayProofOpts): one real HTTPS fetch
// through the engine's own SOCKS must succeed BEFORE the TUN bridge
// rises and before 'Connected' is stamped — the same proof class
// Mozilla's _trafficProof already required. A SOCKS port answering
// proves only that xray is alive locally; the fetch proves bytes
// actually flow through the remote server.
const ENGINE_CFG = {
  v2ray:    { proc: 'xray',       folder: 'xray',      exe: 'xray.exe',             args: ['run', '-config', 'stdin:'], socksPort: 10808, verifySocks: true },
  mozilla:  { proc: 'mozilla',    folder: 'core',      exe: 'firefox-vpn-core.exe', args: [],                          socksPort: 10810, verifySocks: false }, // BUILD 2060: the driver owns the spawn (args ['-app','-data-dir'] are the driver's, in host/mozilla-arman-driver.js); the renderer never builds them.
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
/* BUILD 2065 fix F2b (adversarial2 L-1): the Lantern counter
 * lane brackets ONE bulk fetch of known size over the system
 * route — the same speed.cloudflare.com destination class as
 * the SOCKS proof above, 64 KiB instead of 1 KB — so the
 * adapter-counter delta is correlated with a fetch that must
 * move tens of KB down if it rides the TUN. */
const LANTERN_COUNTER_FETCH_URL = 'https://speed.cloudflare.com/__down?bytes=65536';
const SOCKS_PROOF_FALLBACK_URL = 'https://www.google.com/generate_204';
const EXIT_IP_TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace';
/* BUILD 2062 FIX (scan L-NEW-1): generation for the fire-and-
 * forget exit-IP trace. Every fetchThroughSocksProof call bumps
 * the generation and its trace captures the value; a late trace
 * from session N bails when a newer session has started, so it
 * can never overwrite session N+1's exit IP or repaint the strip
 * with a stale IP. (Capturing window.__emberV2rayProof at launch
 * would NOT work: for V2Ray the proof object is assigned only
 * after the proof returns, so at launch it is still the previous
 * session's object.) */
let socksProofGeneration = 0;
/* BUILD 2062 FIX (review R3-W2 / scan L-NEW-3): the generation is
 * also bumped on disconnect — otherwise a trace landing AFTER
 * disconnect passes the stale check (nothing bumped it) and
 * resurrects window.__emberExitIp with the dead session's IP,
 * which the next connect then paints until its own trace lands.
 * Exported so the boot engineState listener (app.js) expires the
 * generation in the same branch that deletes the proof globals. */
function bumpSocksProofGeneration() { socksProofGeneration++; }
async function fetchThroughSocksProof(socksPort, label) {
  const traceGen = ++socksProofGeneration;
  /* BUILD 2062 FIX (review W-8): the proof fetch is bounded to
   * 10 s (a 1 KB download through a live tunnel; the 60 s
   * default belongs to real speed tests, not the proof). */
  let r = await apiPost('/api/net/speed-test', { socksPort, url: SOCKS_PROOF_URL, timeoutMs: 10000 })
    .catch(e => ({ ok: false, error: String(e.message || e) }));
  if (!r || !r.ok) {
    /* BUILD 2062 FIX (review W-1): the proof was single-vendor —
     * a Cloudflare outage or block failed the proof even with a
     * working tunnel, and the 60 s bound was spent on one host.
     * Before declaring the tunnel unproven, try a second vendor's
     * generate_204 through the SAME SOCKS port (a real HTTPS
     * round-trip, 15 s bound via fetch-text-via-socks). Only when
     * BOTH vendors fail is the tunnel unproven. */
    const started = Date.now();
    const f = await apiPost('/api/net/fetch-text-via-socks', { socksPort, url: SOCKS_PROOF_FALLBACK_URL })
      .catch(() => null);
    if (f && f.ok) r = { ok: true, bytes: 0, ms: Date.now() - started, mbps: 0, via: 'fallback' };
  }
  if (!r || !r.ok) {
    throw new Error(label + ' reported its tunnel up, but a real HTTPS fetch through its SOCKS (127.0.0.1:' +
      socksPort + ') failed on both proof hosts (Cloudflare, Google): ' + ((r && r.error) || 'unknown error'));
  }
  /* BUILD 2062 (appearance, B-2): the proof also learns the exit IP —
   * a second small fetch through the SAME SOCKS port, to Cloudflare's
   * trace endpoint (same provider family as the proof URL, no new
   * destination class). The IP is informational only: a failed probe
   * leaves exitIp null and the proof still passes — the tunnel is
   * proven by the download above, not by this lookup.
   * BUILD 2062 FIX (review W-8): the trace fetch NO LONGER blocks
   * the proof — it ran inline with its own 15 s bound, so a slow
   * trace alone could push a connect toward ~108 s. It now runs
   * in the background: the proof returns as soon as the download
   * proves the tunnel, and the IP lands later into the same
   * globals the strip reads (window.__emberExitIp +
   * __emberV2rayProof.exitIp) plus an onExitIp repaint, so the
   * strip shows it on arrival instead of at the next render. */
  r.exitIp = null;
  apiPost('/api/net/fetch-text-via-socks', { socksPort, url: EXIT_IP_TRACE_URL })
    .catch(() => null)
    .then(t => {
      const m = t && t.ok && typeof t.text === 'string' ? /^ip=(.+)$/m.exec(t.text) : null;
      if (!m) return;
      /* BUILD 2062 FIX (scan L-NEW-1): a newer proof has started
       * since this trace was launched — this IP belongs to the old
       * session; drop it instead of overwriting the new one. */
      if (traceGen !== socksProofGeneration) return;
      r.exitIp = m[1].trim();
      try { window.__emberExitIp = r.exitIp; } catch {}
      try { if (window.__emberV2rayProof) window.__emberV2rayProof.exitIp = r.exitIp; } catch {}
      try { if (typeof window !== 'undefined' && window.EmberControllers && typeof window.EmberControllers.onExitIp === 'function') window.EmberControllers.onExitIp(r.exitIp); } catch {}
    });
  return r;
}
/* BUILD 2063 (K-2): through-TUN proof. The B-2 proof fetches
 * through the engine SOCKS BEFORE the bridge rises; a bridge that
 * reports 'up' but blackholes (or routes around the tunnel) still
 * painted Connected. After waitTunUp, one real HTTPS fetch over
 * the SYSTEM route (main-process fetch-text, no SOCKS) must
 * succeed — with the TUN up that fetch rides the bridge. Two
 * vendors, same as the SOCKS proof; both failing throws, and the
 * ProcEngine catch tears down TUN + proc and stamps Failed,
 * never Connected. */
/* BUILD 2063 fix (H-R6): the TUN proof must not pass on
 * DIRECT traffic. Fetch success over the system route proves
 * nothing if the shell bypasses the TUN (per-app include with
 * Ember unlisted, or exclude listing Ember) or routes silently
 * fail to capture. The system-route exit IP is compared with
 * the through-SOCKS exit IP fetched at proof time: mismatch =
 * the system route is NOT exiting via the tunnel = fail.
 * When per-app routing deliberately sends the shell direct,
 * the system fetch is not run as proof at all — Connected
 * rests on the SOCKS proof + bridge-up, and the result says
 * so (via 'socks+bridge'), never on direct traffic. */
function tunProofVerdict(v) {
  const o = v || {};
  if (o.shellDirect) {
    return o.socksIp
      ? { ok: true, via: 'socks+bridge', exitIp: o.socksIp }
      : { ok: false, reason: 'per-app routing sends Ember itself direct, so the system route cannot prove the TUN, and the through-SOCKS exit IP could not be read' };
  }
  if (!o.systemOk) return { ok: false, reason: o.systemError || 'system-route fetch failed' };
  if (o.systemIp && o.socksIp) {
    return o.systemIp === o.socksIp
      ? { ok: true, via: 'tun', exitIp: o.systemIp }
      : { ok: false, reason: 'the system route exits at a different IP than the tunnel SOCKS — traffic is bypassing the TUN (direct), so Connected would be a lie' };
  }
  if (o.systemIp && !o.socksIp) {
    return { ok: false, reason: 'the system route answered but the through-SOCKS exit IP could not be read, so the TUN route cannot be verified against the tunnel' };
  }
  /* BUILD 2063 fix2 (RR-5): NO pass without an IP comparison.
   * The old tun-fallback stamped Connected when the trace was
   * blocked but Google answered — exactly the direct-traffic
   * lie H-R6 exists to prevent (TUN captures nothing, trace
   * DPI-blocked direct, generate_204 answers direct). A second
   * IP vendor is tried first (fetchThroughTunProof); if no
   * system exit IP can be read at all, the proof FAILS with
   * the reason named — availability cost is a retry, never a
   * silent Connected on unverified traffic. */
  return { ok: false, reason: 'the system-route exit IP could not be read from either IP vendor' +
    (o.socksIp ? ' (the tunnel SOCKS exits at ' + o.socksIp + ')' : '') +
    ', so the TUN route cannot be verified against the tunnel — Connected would be a guess. Try connecting again' };
}
const EXIT_IP_FALLBACK_URL = 'https://api.ipify.org';
async function fetchThroughTunProof(label, opts) {
  const o = opts || {};
  const started = Date.now();
  const traceIp = (r) => {
    if (!r || !r.ok || typeof r.text !== 'string') return null;
    const m = /^ip=(.+)$/m.exec(r.text);
    if (m) return m[1].trim();
    const bare = r.text.trim();
    return (/^\d+\.\d+\.\d+\.\d+$/.test(bare) || /^[0-9a-fA-F:]+$/.test(bare) && bare.includes(':')) ? bare : null;
  };
  /* RR-5: exit IP from vendor 1 (Cloudflare trace), then
   * vendor 2 (ipify) — on BOTH routes, so a blocked trace
   * still yields a comparable IP instead of a fallback pass. */
  const socksExitIp = async () => {
    for (const url of [EXIT_IP_TRACE_URL, EXIT_IP_FALLBACK_URL]) {
      const t = await apiPost('/api/net/fetch-text-via-socks', { socksPort: o.socksPort, url })
        .catch(() => null);
      const ip = traceIp(t);
      if (ip) return ip;
    }
    return null;
  };
  let socksIp = null;
  if (o.socksPort) socksIp = await socksExitIp();
  if (o.shellDirect) {
    const verdict = tunProofVerdict({ shellDirect: true, socksIp });
    if (!verdict.ok) throw new Error(label + ' TUN proof failed: ' + verdict.reason + '.');
    return { ok: true, ms: Date.now() - started, exitIp: verdict.exitIp, via: verdict.via };
  }
  let systemIp = null;
  let systemOk = false;
  let systemError = '';
  for (const url of [EXIT_IP_TRACE_URL, EXIT_IP_FALLBACK_URL]) {
    const r = await apiPost('/api/net/fetch-text', { url })
      .catch(e => ({ ok: false, error: String(e.message || e) }));
    if (r && r.ok) systemOk = true;
    else if (r && r.error) systemError = (systemError ? systemError + '; ' : '') + r.error;
    systemIp = traceIp(r);
    if (systemIp) break;
  }
  const verdict = tunProofVerdict({ systemOk, systemIp, socksIp, systemError });
  if (!verdict.ok) {
    throw new Error(label + ' TUN bridge reported up, but the through-TUN proof failed: ' + verdict.reason + '.');
  }
  return { ok: true, ms: Date.now() - started, exitIp: verdict.exitIp, via: verdict.via };
}
/* shell.log from the controllers (app.js's shellLog is the same
 * verb): fire-and-forget instrumentation into service.log. */
function shellLogSvc(line) {
  try {
    const p = svc('shell.log', { line: String(line) });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* instrumentation only */ }
}

/* BUILD 2062 (M-4): boot adoption can leave a running engine
 * painted Idle with no explanation — the child IS running but
 * a proof failed (TUN down, SOCKS silent, Lantern word
 * unknown). The record is the shell's memory of that state:
 * engine word → { at, ctrl, reason }. The engine page paints
 * a banner from it (app.js) with a Disconnect action; any
 * engine transition clears it (EngineState.set below), so the
 * banner never outlives the state. Never persisted — a reboot
 * re-proves from scratch. */
const unprovenAdoptions = {};
function ctrlKeyOf(c) {
  for (const [k, v] of Object.entries(controllers)) if (v === c) return k;
  return c.engine;
}
function recordUnprovenAdoption(engine, ctrl, reason) {
  unprovenAdoptions[engine] = { at: Date.now(), ctrl: String(ctrl || engine), reason: String(reason || 'the tunnel did not re-verify') };
}
function clearUnprovenAdoption(engine) { delete unprovenAdoptions[engine]; }
class EngineState {
  constructor() { this.map = {}; this.listeners = []; this.seqs = {}; }
  set(engine, word) {
    const w = String(word || 'Idle');
    if (this.map[engine] === w) return;
    this.map[engine] = w;
    /* BUILD 2067 fix ADV7-2 (adversarial round-7 Medium):
     * a per-engine transition sequence — the word's identity,
     * not just its text. Connected -> Stopping -> Idle ->
     * Starting -> Connected ends on the same string but is a
     * different session; an async reader that captured the
     * seq before its read can tell its snapshot is stale
     * (the WS re-read below). Same-word sets are no-ops and
     * do not bump: the identity genuinely did not change. */
    this.seqs[engine] = (this.seqs[engine] || 0) + 1;
    this.listeners.forEach(f => f(engine, w));
    /* BUILD 2062 (M-4): any transition means the state is now
     * known — an unproven-adoption flag for this engine clears. */
    if (unprovenAdoptions[engine]) delete unprovenAdoptions[engine];
  }
  get(engine) { return this.map[engine] || 'Idle'; }
  /* ADV7-2: the transition sequence captured by async
   * readers before a read and rechecked at settle. */
  wordSeq(engine) { return this.seqs[engine] || 0; }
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
    case 'lantern.adapterStats': return apiGet('/api/lantern/adapter-stats'); // BUILD 2063 (H-6)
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
    /* BUILD 2064 (L-1): geo data update verbs. */
    case 'geo.status': return apiGet('/api/geo/status');
    case 'geo.update': return apiPost('/api/geo/update', p);
    case 'geo.reset': return apiPost('/api/geo/reset', p);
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

/* BUILD 2067 fix ADV3-1/ADV3-2/ADV3-3 (adversarial round 3):
 * settlement tracking for shared-resource operations, the
 * Lantern ADV-1 shape generalized. A superseded attempt's
 * catch tears down by SHARED name (proc.stop/tun.stop by
 * cfg.proc, Mozilla inner disconnect) — the teardown cannot
 * prove the proc/TUN/proxy it stops is its own, and simply
 * skipping it leaks: a spawn or proxy-on can land AFTER the
 * cancelling stop()'s own teardown, and the stale catch is
 * the only cleanup left. So the teardown stays, and the
 * RECONNECT gates instead: every connect attempt, stop()
 * and Mozilla location pick registers here synchronously at
 * issue and leaves on settle; a new start() issues no
 * spawn/connect and resets no shared field until every
 * prior operation has settled, so a stale teardown can
 * only ever land BEFORE the newer attempt issues anything.
 * The gate is bounded (expiry = Failed may-live, nothing
 * issued, a retry re-gates on whatever is still unsettled)
 * and gen-checked on every wake (a cancel during the wait
 * settles cancelled and paints nothing; stop() never waits
 * on the gate, so there is no circular wait). */
function registerUnsettledOp(set, kind) {
  /* ADV4-1/ADV4-2 FIFO seq (on the function object so
   * slice-extracting harnesses carry it with the helper). */
  registerUnsettledOp.seq = (registerUnsettledOp.seq || 0) + 1;
  const entry = { kind, seq: registerUnsettledOp.seq, settled: false, settledPromise: null, _resolve: null };
  entry.settledPromise = new Promise((resolve) => { entry._resolve = resolve; });
  entry.settle = () => {
    if (entry.settled) return;
    entry.settled = true;
    set.delete(entry);
    entry._resolve();
  };
  set.add(entry);
  return entry;
}
async function awaitPriorUnsettledOps(set, exclude, gate) {
  const budget = gate.budgetMs || 240000;
  const pause = gate.pollMs || 250;
  const deadline = Date.now() + budget;
  let logged = false;
  for (;;) {
    if (gate.stale()) throw connectCancelledError(gate.label);
    /* BUILD 2067 fix ADV4-1/ADV4-2/ADV4-3 (round 4): the
     * gate waits only on operations registered BEFORE this
     * attempt — gate.beforeSeq (FIFO seq horizon; later
     * attempts gate on earlier ones, never the reverse, so
     * double startWithConfig / pick-vs-connect cannot
     * deadlock) and/or gate.only (Set snapshot at issue;
     * ByeDPI hop start vs later Lab start). gate.kinds
     * optionally narrows waited kinds (pick serialization). */
    const pending = [...set].filter(e => !exclude.includes(e) &&
      (gate.beforeSeq === undefined || e.seq < gate.beforeSeq) &&
      (!gate.only || gate.only.has(e)) &&
      (!gate.kinds || gate.kinds.includes(e.kind)));
    if (!pending.length) return;
    if (!logged) {
      logged = true;
      shellLogSvc('shell ' + gate.logLabel + ' ' + (gate.action || 'connect') + ' waiting for ' +
        pending.length + ' earlier operation(s) (' +
        pending.map(e => e.kind).join('/') +
        ') to settle before ' + (gate.action ? 'proceeding' : 'connecting'));
    }
    if (Date.now() >= deadline) {
      throw new Error(gate.label + ' did not start ' + (gate.action || 'connecting') + ': an earlier ' +
        pending.map(e => e.kind).join('/') +
        ' operation is still in flight after ' +
        Math.round(budget / 1000) +
        ' s, so the shared process/tunnel state may still change ' +
        'and the session may still be up or come up. Wait a moment ' +
        'and try again; disconnect first if you want it off.');
    }
    await Promise.race([
      ...pending.map(e => e.settledPromise),
      sleep(Math.min(pause, Math.max(0, deadline - Date.now()))),
    ]);
  }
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
    /* ADV3-1/2/3 settlement set + gate seams (0 = defaults:
     * 240 s budget, the Lantern connect-budget class — a held
     * Mozilla inner connect races 45 s and ensure-core 15 s,
     * Proc proofs are 15 s + 10 s class, host caps sit above
     * those; 250 ms wake poll). */
    this._unsettledOps = new Set();
    this._gateBudgetMs = 0;
    this._gatePollMs = 0;
  }
  _registerOp(kind) { return registerUnsettledOp(this._unsettledOps, kind); }
  async _awaitPriorOps(gen, exclude, extra) {
    return awaitPriorUnsettledOps(this._unsettledOps, exclude, {
      stale: () => this._gen.stale(gen),
      label: this.engine, logLabel: this.engine,
      budgetMs: this._gateBudgetMs, pollMs: this._gatePollMs,
      /* ADV4-2 FIFO gate: this attempt's own op is the newest
       * excluded entry (ancestors excluded via _gateExclude
       * are older), so its seq is the wait horizon. */
      beforeSeq: Math.max(...exclude.map(e => e.seq || 0)),
      ...(extra || {}),
    });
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
    /* BUILD 2067 fix ADV4-2: sing-box startWithConfig passes
     * the generation it bumped before its config write
     * (_adoptGen) instead of this start bumping a fresh one
     * — a stop during the write bumped past it, and the
     * fresh bump overrode that stop, spawning and painting
     * Connected after the user's cancel. An adopted stale
     * generation settles cancelled painting NOTHING (the
     * stop already painted Idle; a Starting paint here
     * would strand the word). */
    const adoptGen = (opts && Number.isInteger(opts._adoptGen)) ? opts._adoptGen : null;
    if (adoptGen !== null && this._gen.stale(adoptGen)) {
      throw connectCancelledError(this.engine);
    }
    const gen = adoptGen !== null ? adoptGen : this._gen.bump();
    engineState.set(this.engine, 'Starting');
    /* ADV3-2: register this attempt and gate on every prior
     * unsettled operation (a superseded attempt incl. its
     * stale teardown, a stop, a location pick) before
     * issuing the spawn or resetting shared fields — the
     * stale catch's shared-name teardown then lands before
     * this attempt owns anything, never under its Connected.
     * Gate expiry paints Failed may-live and issues nothing;
     * a cancel during the wait settles cancelled, painting
     * nothing (the cancelling stop owns the word). */
    const op = this._registerOp('connect');
    try {
      try {
        await this._awaitPriorOps(gen,
          [op, ...((opts && opts._gateExclude) || [])]);
      } catch (e) {
        if ((e && e.cancelled) || this._gen.stale(gen)) {
          throw (e && e.cancelled) ? e : connectCancelledError(this.engine);
        }
        engineState.set(this.engine, 'Failed');
        throw e;
      }
      try {
        return await this._startAttempt(gen, extraArgs, configText, opts);
      } catch (e) {
        /* ADV10-4 audit sibling: _startAttempt's proc.start
         * and feedConfig awaits sit OUTSIDE its verification
         * try, so a spawn refusal stranded the word at
         * Starting with no attempt behind it — invisible
         * before, but the donor now (correctly) treats an
         * in-flight word as a pre-controller attempt and
         * would wait the bound and refuse every prepare
         * after one failed donor spawn. A current attempt's
         * failure settles the word here (Failed, or Idle
         * for a cancel); a stale attempt paints nothing —
         * the newer session/stop owns the word. The
         * verification catch's own paint is simply repeated
         * with the same value. */
        if (!this._gen.stale(gen)) {
          engineState.set(this.engine, (e && e.cancelled) ? 'Idle' : 'Failed');
        }
        throw e;
      }
    } finally { op.settle(); }
  }
  async _startAttempt(gen, extraArgs, configText, opts) {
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
      // down and settle as cancelled. The proc.stop is by
      // SHARED name: it cannot prove the proc it stops is
      // this attempt's spawn, and skipping it would leak a
      // spawn that landed after the cancelling stop()'s own
      // teardown. It is safe only because ADV3-2 settlement
      // gating keeps any newer attempt from issuing its own
      // spawn until this attempt (incl. this teardown) has
      // settled. BUILD 2062 FIX (review R3-W3): do NOT set
      // Idle here — a newer start or stop() owns the word.
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false;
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
          // BUILD 2062 (B-1): forward the user's Tunnel MTU choice
          // (opts.mtu, 0 = Automatic → service default 1400) to the
          // bridge; the service validates it and never returns 9000.
          await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
            socksPort: this.cfg.socksPort, skip: [this.cfg.exe],
            // BUILD 2063 (W-E, O-2): per-app rule (null = off,
            // the default) — host-validated in tun-manager.
            perApp: (opts && opts.perApp) || null,
            mtu: (opts && Number.isInteger(opts.mtu)) ? opts.mtu : 0 });
          // The TUN session must prove itself up before 'Connected'
          // is earned (audit W2) — for every TUN user, Mozilla
          // included (its only other proof is proc.state).
          await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
          /* BUILD 2063 (K-2): through-TUN proof after the bridge
           * rises (opts.tunProof, v2rayProofOpts). Failure throws
           * into the teardown catch below — Connected is never
           * stamped on a blackholing bridge. */
          if (opts && typeof opts.tunProof === 'function') {
            await opts.tunProof();
            if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
          }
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
      // Verification failed: tear down so a failed connect
      // never leaves a half-up engine behind, then report.
      // tun.stop only when this start actually raised (or tried
      // to raise) the bridge — stop mirrors start exactly.
      // BUILD 2067 fix ADV3-2: when this generation is STALE
      // the teardown is by shared name and cannot prove the
      // proc/TUN is this attempt's — it is nevertheless kept
      // (a spawn/proxy that landed after the cancelling
      // stop()'s teardown would otherwise leak), and it is
      // safe only because settlement gating (_startImpl)
      // keeps a newer attempt from issuing anything until
      // this attempt has settled. The running/tunRaised
      // clears below likewise land before any newer attempt
      // can set them.
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false;
      // D-7: a cancelled connect settles Idle, never Failed —
      // including a stop() that landed while a proof was still
      // pending (the generation went stale mid-flight): the
      // late failure is normalised to the cancelled error so
      // the funnel paints the cancel, not a failure.
      // BUILD 2062 FIX (review R3-W3): a SUPERSEDED start must
      // not clobber the live session's word — this catch used to
      // set Idle unconditionally, and the boot listener then
      // deleted the live session's proof globals + session start
      // on that stale Connected → Idle transition. Skip the set
      // when this generation is stale: the newer session (or
      // stop(), which sets Stopping then Idle itself) owns the
      // word now. The cancelled error still throws so the caller
      // settles correctly.
      if ((e && e.cancelled) || this._gen.stale(gen)) {
        if (!this._gen.stale(gen)) engineState.set(this.engine, 'Idle');
        throw (e && e.cancelled) ? e : connectCancelledError(this.engine);
      }
      engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.running = true; engineState.set(this.engine, 'Connected');
  }
  async stop() {
    /* ADV3-2 audit sibling: the stop's own teardown is a
     * shared-name operation too — register it so a newer
     * start gates on its settlement instead of issuing a
     * spawn the held proc.stop/tun.stop then kills. The
     * stop itself never waits on the gate. */
    const op = this._registerOp('stop');
    try { return await this._stopBody(); } finally { op.settle(); }
  }
  async _stopBody() {
    // D-7: a stop supersedes any in-flight connect generation.
    const gen = this._gen.bump();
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
      /* ADV3-2: a newer start may already be gating on this
       * stop — it owns the word/running now; the refusal
       * still rethrows to this stop's caller. */
      if (!this._gen.stale(gen)) {
        this.running = true; engineState.set(this.engine, 'Failed');
      }
      throw e;
    }
    if (!this._gen.stale(gen)) {
      this.running = false; engineState.set(this.engine, 'Idle');
    }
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
 * ProcEngine ones). Traffic accounting comes from the per-session
 * clash API (BUILD 2062 M-3): buildSingboxConfig emits
 * experimental.clash_api on 127.0.0.1:49202 with a per-session
 * secret, and the traffic poller reads its /connections snapshot. */
class SingboxEngine extends ProcEngine {
  constructor() { super('v2ray', ENGINE_CFG.singbox); }
  /* BUILD 2062 (B-3) + BUILD 2063 (NEW-6): the sing-box config file
   * carries the profile's credentials in plaintext under
   * userData/engine-configs/, so a stop deletes it — a stopped
   * session leaves no credential file behind. ORDER (NEW-6): the
   * engine stops FIRST and the config is deleted only after the
   * stop succeeds — deleting first left a still-running core
   * config-less when the stop then failed, and the swallowed
   * delete error hid a credential file left on disk. Now: a stop
   * failure propagates with the config still in place (the boot
   * sweep covers crash residue); a delete failure after a good
   * stop is logged loudly AND thrown, never silent — the caller
   * learns a credential file remains. A missing file is already
   * gone (host returns deleted:false, not an error). */
  async stop() {
    /* ADV3-2 audit sibling: the config delete after
     * super.stop() is part of this stop's settlement — a
     * newer startWithConfig gates on the whole stop, so the
     * delete can never land after its config write. */
    const op = this._registerOp('stop');
    try { return await this._singboxStopBody(); } finally { op.settle(); }
  }
  async _singboxStopBody() {
    const result = await super.stop();
    /* BUILD 2062 (M-3): the per-session clash API secret dies
     * with the session — a later poll never reuses a stale one. */
    this.clashSecret = null;
    try {
      await apiDelete('/api/engine-configs/singbox-config.json');
    } catch (e) {
      const msg = 'sing-box stopped, but its credential config file could not be deleted (' +
        String((e && e.message) || e) + ') — it remains in the engine-configs folder and will be removed on the next launch.';
      shellLogSvc('shell singbox config DELETE FAILED after stop: ' + String((e && e.message) || e));
      throw new Error(msg);
    }
    return result;
  }
  async startWithConfig(configText, opts) {
    /* ADV3-2 audit sibling: register the whole start
     * (config write + connect + failed-start config delete)
     * and gate BEFORE the write — a prior stop's held
     * delete, or a prior failed start's held delete, must
     * settle before this write, or it deletes this
     * attempt's config from under its spawn. The connect
     * gate inside super.start excludes this op via
     * _gateExclude (it is this attempt's own ancestor). */
    const op = this._registerOp('connect');
    try {
      const gen = this._gen.bump();
      engineState.set(this.engine, 'Starting');
      try {
        await this._awaitPriorOps(gen, [op]);
      } catch (e) {
        if ((e && e.cancelled) || this._gen.stale(gen)) {
          throw (e && e.cancelled) ? e : connectCancelledError(this.engine);
        }
        engineState.set(this.engine, 'Failed');
        throw e;
      }
      try {
        return await this._startWithConfigBody(configText, opts, op, gen);
      } catch (e) {
        /* ADV10-4 audit sibling: the config-write await in
         * _startWithConfigBody sits outside its try, so a
         * write refusal stranded Starting with no attempt
         * behind it (the donor's in-flight-word guard would
         * then refuse every later prepare). Current attempt
         * settles the word; stale paints nothing. */
        if (!this._gen.stale(gen)) {
          engineState.set(this.engine, (e && e.cancelled) ? 'Idle' : 'Failed');
        }
        throw e;
      }
    } finally { op.settle(); }
  }
  async _startWithConfigBody(configText, opts, op, gen) {
    const written = await apiPost('/api/engine-configs', { name: 'singbox-config.json', text: String(configText) });
    const configPath = typeof written === 'string' ? written : (written && written.path);
    if (!configPath) throw new Error('The sing-box config file was not written.');
    /* ADV4-2: a stop (funnel cancel/disconnect routing to
     * this face) during the config write superseded this
     * attempt — settle cancelled, spawn nothing, and let
     * the catch below delete the credential config the
     * write just landed (the stop's own delete may have run
     * before the file existed). A newer startWithConfig
     * gates on this whole op, so the delete cannot land
     * under its write; an Xray-face reconnect is a separate
     * controller and is untouched. */
    // Forward the caller's opts (proxyMode included) alongside the
    // config path ProcEngine's argsFn needs (FIX-ROUND4).
    try {
      if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
      return await super.start([], null, { ...(opts || {}), configPath, _gateExclude: [op], _adoptGen: gen });
    } catch (e) {
      /* BUILD 2063 (NEW-6 sibling): a FAILED connect tears the proc
       * down inside ProcEngine.start, bypassing stop() — without
       * this, the plaintext credential config outlived every
       * failed sing-box connect until the next boot sweep. The
       * proc is already down here, so delete now; a delete failure
       * is logged and named in the thrown error, never swallowed,
       * and never masks the original connect failure. */
      /* ADV4-2: a superseded attempt must not null a newer
       * attempt's clash secret (the funnel stamps it before
       * startWithConfig gates) — only the current attempt
       * owns the field. The config delete stays: a newer
       * write is gated on this op. */
      if (!this._gen.stale(gen)) this.clashSecret = null;
      try { await apiDelete('/api/engine-configs/singbox-config.json'); }
      catch (delErr) {
        shellLogSvc('shell singbox config DELETE FAILED after failed start: ' + String((delErr && delErr.message) || delErr));
        throw new Error(String((e && e.message) || e) +
          ' (Also: the sing-box credential config file could not be deleted and remains in the engine-configs folder until the next launch.)');
      }
      throw e;
    }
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
/* BUILD 2063 (W-E, H-6): Lantern through-tunnel proof. The
 * daemon's "connected" word alone is the proof class that
 * failed V2Ray (B-2) — Connected now requires traffic proof:
 * a real HTTPS fetch over the SYSTEM route (which Lantern's
 * TUN captures; radiance exposes no SOCKS) to Cloudflare's
 * trace endpoint, AND a DIFFERENT exit IP after connect than
 * the pre-connect direct baseline (BUILD 2064 L-10: no
 * baseline, no Connected). The exit
 * change is what distinguishes "tunnel carries traffic" from
 * "daemon says connected but routes never captured and the
 * fetch went direct". Same provider family as the V2Ray/
 * Mozilla proof; no new destination class, nothing recorded
 * beyond the session's exit name (the IPs themselves are
 * never persisted — privacy law). */
/* BUILD 2064 fix F2 (adversarial M-1): canonicalise an exit-IP
 * read before comparing. The two vendors do not speak the same
 * family — Cloudflare trace is dual-stack (may answer IPv6),
 * ipify is IPv4-only — so a baseline read as this host's IPv6
 * and a post-connect read as the SAME host's IPv4 compared
 * unequal as strings and passed as "exit changed" on traffic
 * that never left direct. IPv6 textual forms (compression,
 * case, leading zeros, embedded IPv4 tail) likewise compare
 * unequal for one address. Returns { family: 4|6, canonical }
 * or null for anything unparseable (never guessed). */
function normalizeExitIp(ip) {
  let s = String(ip == null ? '' : ip).trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) {
    const octets = s.split('.').map(Number);
    if (octets.some(o => !Number.isInteger(o) || o < 0 || o > 255)) return null;
    return { family: 4, canonical: octets.join('.') };
  }
  if (!s.includes(':') || !/^[0-9a-f:.]+$/.test(s)) return null;
  let tail = [];
  if (s.includes('.')) {
    const cut = s.lastIndexOf(':');
    const v4 = normalizeExitIp(s.slice(cut + 1));
    if (!v4 || v4.family !== 4) return null;
    const o = v4.canonical.split('.').map(Number);
    tail = [(o[0] << 8) | o[1], (o[2] << 8) | o[3]];
    s = s.slice(0, cut);
    if (s.endsWith(':')) s += ':'; // '::v4' / '1::v4': restore the compression
    if (!s) s = '::';
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const groupsOf = (part) => part === '' ? [] : part.split(':');
  let groups;
  if (halves.length === 2) {
    const left = groupsOf(halves[0]);
    const right = groupsOf(halves[1]);
    const missing = 8 - tail.length - left.length - right.length;
    if (missing < 1) return null;
    groups = left.concat(Array(missing).fill('0'), right);
  } else {
    groups = groupsOf(s);
    if (groups.length + tail.length !== 8) return null;
  }
  const values = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    values.push(parseInt(g, 16));
  }
  return { family: 6, canonical: values.concat(tail).map(n => n.toString(16)).join(':') };
}
/* BUILD 2065 fix F2b (adversarial2 L-1/L-2): ONE bound for
 * baseline and exit reads, so a family that answers direct
 * within the bound is baselined and a family missing from the
 * baseline was not merely slower than a shorter baseline
 * bound (2065 shipped 6 s baseline vs 12 s exit). Counter
 * thresholds: the bulk fetch is 65536 bytes; through the TUN
 * the adapter must count at least half of it down (headers
 * add, so this already allows heavy loss/compression slack)
 * plus a real request/ACK stream up, inside a 9 s window
 * (8 s fetch race + stats reads). */
const LANTERN_PROBE_BOUND_MS = 10000;
const LANTERN_COUNTER_MIN_DOWN_BYTES = 32768;
const LANTERN_COUNTER_MIN_UP_BYTES = 512;
const LANTERN_COUNTER_MAX_WINDOW_MS = 9000;
/* BUILD 2066 (strict A-L3): an adapter-stats answer is only
 * evidence when it carries the full host shape — integer
 * interface index and integer byte counters. A truthy but
 * fieldless answer ({}, partial fields, NaN/negative/float
 * counters) is an UNIDENTIFIED adapter, not an identified
 * adapter with zero movement: reading it as 0/0 turned
 * missing data into bypass evidence and disconnected a
 * working already-connected session. Callers treat an
 * unusable answer as counter-unavailable (inconclusive on
 * the already-connected path), never as idle counters. */
function lanternAdapterStatsUsable(s) {
  return !!(s && typeof s === 'object' &&
    Number.isInteger(s.interfaceIndex) && s.interfaceIndex > 0 &&
    Number.isInteger(s.upBytes) && s.upBytes >= 0 &&
    Number.isInteger(s.downBytes) && s.downBytes >= 0);
}
function lanternProofVerdict(v) {
  const o = v || {};
  if (!o.fetchOk) return { ok: false, reason: 'a real HTTPS fetch over the system route failed' };
  /* BUILD 2064 (L-10): NO pass without an exit comparison. The
   * old fetch-only pass (baseline fetch failed pre-connect,
   * post-connect fetch succeeded) stamped Connected on traffic
   * that may have gone direct — the exact lie RR-5 removed
   * from the TUN proof. The baseline is now retried once and
   * read from a second vendor pre-connect (systemExitIps); if
   * no baseline can be learned at all, the proof FAILS by
   * name and the user retries, never a silent Connected on
   * unverified direct traffic.
   * BUILD 2064 fix F4 (adversarial M-2R): the baseline and
   * the exit are learned PER FAMILY ({4, 6} maps from
   * systemExitIps: trace is dual-stack, ipify is IPv4-only),
   * and each exit family is compared only against the
   * same-family baseline. F2's single-read compare
   * false-failed systematically when the baseline read was
   * IPv6 (trace) and the Lantern exit was IPv4 (ipify) —
   * retry could never fix a systematic family split. Now:
   * every family present on BOTH sides must have changed
   * (one unchanged family is direct traffic for that
   * family — fail); a BASELINE family with no exit read
   * is simply not compared (the M-2R systematic-split
   * fix); NO family present on both sides is unverified,
   * never "changed" (F2 M-1).
   * BUILD 2064 fix F5 (adversarial M-2R2): the asymmetry
   * matters — an EXIT family with NO baseline is
   * unverified and FAILS even when the other family
   * paired and changed (baseline {4}, exit {4 changed,
   * 6 unbaselined} passed under F4: if Lantern tunnels
   * v4 only, the uncompared v6 exit is a direct leak
   * stamped Connected). Baseline acquisition reaches it:
   * trace answering v4 pre-connect learns no v6 baseline,
   * trace answering v6 post-connect supplies the
   * uncompared family. The singular baselineIp/exitIp
   * shape still works (one-entry maps). */
  const collect = (map, singular) => {
    const out = {};
    const put = (raw) => {
      if (!raw) return;
      const n = normalizeExitIp(raw);
      if (!n) { out.bad = true; return; }
      out[n.family] = n.canonical;
    };
    if (map && typeof map === 'object') { put(map[4]); put(map[6]); }
    put(singular);
    return out;
  };
  const baseline = collect(o.baselineIps, o.baselineIp);
  const exit = collect(o.exitIps, o.exitIp);
  const baselineFamilies = [4, 6].filter(f => baseline[f]);
  const exitFamilies = [4, 6].filter(f => exit[f]);
  /* BUILD 2065 (owner PC: Lantern connected before, now only
   * errors): the 2064 proof false-failed WORKING tunnels
   * systematically on a filtered network — (A) baseline
   * vendors unreachable/filtered DIRECT while the tunnel
   * works; (B) direct IPv6 absent/dead, tunnel exit
   * dual-stack; (C) daemon already connected at entry, so a
   * "baseline" read goes through the tunnel.
   * BUILD 2065 fix F2b (adversarial2 L-1/L-2/L-3) tightens
   * the 2065 lanes, whose first shape overclaimed:
   * - probed is stamped by systemExitIps ONLY for a family
   *   whose dedicated vendor (api.ipify.org / api6.ipify.org)
   *   SETTLED within the same bound the exit read gets — a
   *   timed-out probe, a host-route error, or a family never
   *   asked stamps nothing. A probed-unreachable family only
   *   passes when that SAME dedicated vendor answers
   *   post-connect (exitIps.dedicated): settled-failed direct
   *   at bound B, answering after connect at bound B, is
   *   tunnel-provided; a trace-only exit read for that family
   *   is not comparable-vendor evidence and needs the
   *   counter lane. Residual, named: a vendor-specific
   *   direct filter that lifts exactly at connect, or a
   *   transient direct failure in both baseline rounds,
   *   reads the same as tunnel-provided.
   * - the counter lane no longer brackets the up-to-12 s
   *   three-vendor exit read at 2048 bytes total (background
   *   keepalives cleared that). It brackets ONE 64 KiB bulk
   *   fetch and requires >=32768 bytes down AND >=512 up on
   *   the identified TUN adapter inside 9 s. Honest bound:
   *   this proves the TUN carried >=32 KiB down in the fetch
   *   window, not socket-level binding of the fetch itself;
   *   a false pass needs that much background TUN traffic in
   *   the window while the bulk fetch went direct AND no
   *   paired family showed an unchanged (direct) exit — the
   *   counter lane still NEVER overrides an unchanged pair
   *   and never rescues a failed fetch / missing exit read.
   * - pairs-empty consults probed evidence too (L-3a):
   *   baseline {4} + exit {6 probed-unreachable}, or no
   *   baseline + exit {6} likewise, passes on the
   *   tunnel-provided family instead of false-failing.
   * - already-connected entry (L-3b): baseline is
   *   {alreadyConnected:true} with NO probed stamp (nothing
   *   was probed direct). If the counter evidence is
   *   unavailable (adapter unidentified) or the bulk fetch
   *   itself failed, but the exit fetch succeeded, the
   *   verdict is inconclusive — the caller leaves the
   *   pre-existing session up and paints it unverified
   *   instead of disconnecting a working session on an
   *   error text that lied about the baseline. A bulk fetch
   *   that succeeds with insufficient counter movement IS
   *   positive bypass evidence and still fails. */
  const counter = (o.counter && typeof o.counter === 'object') ? o.counter : null;
  const counterProven = !!(counter && counter.fetchOk === true &&
    Number.isFinite(counter.downBytes) &&
    counter.downBytes >= LANTERN_COUNTER_MIN_DOWN_BYTES &&
    Number.isFinite(counter.upBytes) &&
    counter.upBytes >= LANTERN_COUNTER_MIN_UP_BYTES &&
    Number.isFinite(counter.windowMs) && counter.windowMs >= 0 &&
    counter.windowMs <= LANTERN_COUNTER_MAX_WINDOW_MS);
  const counterUnavailable = !!(counter && counter.unavailable === true);
  const counterFetchFailed = !!(counter && !counter.unavailable &&
    counter.fetchOk === false);
  const famList = (x) => (Array.isArray(x) ? [4, 6].filter(f => x.includes(f)) : []);
  const probed = famList(o.baselineIps && o.baselineIps.probed);
  const dedicated = famList(o.exitIps && o.exitIps.dedicated);
  const alreadyConnected = o.alreadyConnected === true ||
    !!(o.baselineIps && o.baselineIps.alreadyConnected === true);
  /* BUILD 2066 (strict A-L1): the discarded-baseline path is
   * also taken when the entry status was never confirmed
   * disconnected (read failure / connecting / unknown word)
   * — the reason must name that, not claim the daemon was
   * already connected when that was never read. */
  const entryWord = (o.baselineIps &&
    typeof o.baselineIps.entryWord === 'string')
    ? o.baselineIps.entryWord : '';
  const entryClause = (entryWord && entryWord !== 'connected')
    ? 'Lantern entry status was "' + entryWord + '" (not confirmed ' +
      'disconnected), so no direct baseline was read'
    : 'Lantern was already connected before this attempt, so no ' +
      'direct baseline exists';
  const tunnelProvided = (f) => !baseline[f] && probed.includes(f) &&
    dedicated.includes(f);
  const counterClause = counterUnavailable
    ? ' and the Lantern adapter counters are unavailable (adapter unidentified), so the counter lane cannot verify it either'
    : counterFetchFailed
      ? ' and the bulk counter fetch failed, so the counter lane cannot verify it either'
      : counter
        ? ' and the adapter counters moved only ' + counter.downBytes +
          ' bytes down / ' + counter.upBytes + ' up across the bulk fetch'
        : '';
  if (!exitFamilies.length && !exit.bad) {
    return { ok: false, reason: 'the exit IP after connecting could not be read, so the Lantern exit cannot be verified' };
  }
  if (baseline.bad || exit.bad) {
    return { ok: false, reason: 'an exit IP read could not be parsed, so the Lantern exit is unverified — Connected would be a guess. Try connecting again' };
  }
  const pairs = baselineFamilies.filter(f => exit[f]);
  for (const f of pairs) {
    if (baseline[f] === exit[f]) {
      return { ok: false, reason: 'the exit IP did not change — traffic is not going through Lantern' };
    }
  }
  if (!pairs.length) {
    if (exitFamilies.every(tunnelProvided)) {
      return { ok: true, reason: 'the IPv' + exitFamilies.join('/IPv') +
        ' exit vendor was unreachable direct before connecting and answers ' +
        'after connecting at the same bound — that family is tunnel-provided' };
    }
    if (counterProven) {
      return { ok: true, reason: 'fetch succeeded and the Lantern adapter counters moved ' +
        counter.downBytes + ' bytes down / ' + counter.upBytes + ' up in ' +
        counter.windowMs + ' ms across the 64 KiB bulk fetch (no direct baseline to compare)' };
    }
    if (alreadyConnected && (!counter || counterUnavailable || counterFetchFailed)) {
      return { ok: false, inconclusive: true, counterRescuable: !counter,
        reason: entryClause + ', and ' + (counterFetchFailed
            ? 'the bulk counter fetch failed'
            : 'the Lantern adapter counters are unavailable (adapter unidentified)') +
          ' — the exit fetch succeeded but tunnel carriage could not be ' +
          're-verified, so the existing session was left up unverified ' +
          'instead of being disconnected' };
    }
    if (alreadyConnected) {
      return { ok: false, counterRescuable: !counter,
        reason: entryClause + ', but the bulk fetch succeeded ' +
          'while the adapter counters moved only ' + counter.downBytes +
          ' bytes down / ' + counter.upBytes + ' up — traffic is bypassing ' +
          'the Lantern tunnel' };
    }
    if (!baselineFamilies.length) {
      return { ok: false, counterRescuable: !counter,
        reason: 'the direct exit IP could not be read before connecting (both IP vendors, retried), so the Lantern exit cannot be verified against it' +
          counterClause + ' — Connected would be a guess. Try connecting again' };
    }
    return { ok: false, counterRescuable: !counter,
      reason: 'the exit IP reads are different IP families (IPv' +
        baselineFamilies.join('/IPv') + ' before, IPv' + exitFamilies.join('/IPv') +
        ' after), so the Lantern exit is unverified, not changed — ' +
        'the two reads may be the same host going direct' + counterClause +
        '. Try connecting again' };
  }
  const unbaselined = exitFamilies.filter(f => !baseline[f] &&
    !tunnelProvided(f));
  if (unbaselined.length && !counterProven) {
    return { ok: false, counterRescuable: !counter,
      reason: 'the IPv' + unbaselined.join('/IPv') +
        ' exit IP has no IPv' + unbaselined.join('/IPv') +
        ' baseline to compare against, so that family is unverified — ' +
        'it may be going direct while the other family rides Lantern' +
        counterClause + '. Try connecting again' };
  }
  if (unbaselined.length) {
    return { ok: true, reason: 'exit IP changed, fetch succeeded, and the ' +
      'adapter counters moved ' + counter.downBytes + ' bytes down / ' +
      counter.upBytes + ' up across the bulk fetch' };
  }
  return { ok: true, reason: 'exit IP changed and fetch succeeded' };
}
/* BUILD 2064 (L-10) + fix F4 (adversarial M-2R):
 * system-route exit IPs per family — BOTH vendors
 * (Cloudflare trace + ipify, the TUN proof's two-vendor
 * shape), in parallel, each bounded by
 * boundMs. Trace (dual-stack) may answer IPv6 while ipify
 * answers the same host's IPv4; learning both families
 * pre-connect lets the proof compare a v4 Lantern exit
 * against the v4 baseline instead of false-failing against
 * a v6-only baseline. Returns { 4?: ip, 6?: ip } (first
 * vendor wins per family, so baseline and exit prefer the
 * same vendor); {} when neither vendor answers parseably.
 * IPs are compared in memory only, never persisted. */
async function systemExitIps(boundMs) {
  const parseIp = (t) => {
    if (!t || !t.ok || typeof t.text !== 'string') return null;
    const m = /^ip=(.+)$/m.exec(t.text);
    if (m) return m[1].trim();
    const bare = t.text.trim();
    return (/^\d+\.\d+\.\d+\.\d+$/.test(bare) ||
      (bare.includes(':') && /^[0-9a-fA-F:]+$/.test(bare))) ? bare : null;
  };
  /* BUILD 2065: api6.ipify.org is the IPv6-only sibling of
   * the IPv4-only api.ipify.org — each family is probed
   * EXPLICITLY. Same vendor family as the existing
   * fallback; no new destination class.
   * BUILD 2065 fix F2b (adversarial2 L-2): the outcome of
   * each dedicated probe is tracked. A family is stamped
   * .probed ONLY when its dedicated vendor SETTLED within
   * boundMs — the host fetch returned a result, success or
   * fetch-level failure (DNS/connect/TLS/HTTP). A probe
   * that merely exceeded the bound (still in flight when
   * the race was lost) or never reached the host fetch
   * (bridge route error / null result) stamps NOTHING:
   * 2065 stamped [4, 6] unconditionally, so a slow direct
   * IPv6 (7-12 s against a 6 s baseline bound) read as
   * "unreachable direct" and its direct exit was stamped
   * Connected. .dedicated lists families whose dedicated
   * vendor returned a parseable IP of that family — the
   * comparable-vendor half of the probed evidence. */
  const vendors = [
    { url: EXIT_IP_TRACE_URL, family: 0 },
    { url: EXIT_IP_FALLBACK_URL, family: 4 },
    { url: 'https://api6.ipify.org', family: 6 },
  ];
  const reads = await Promise.all(vendors.map(async (vendor) => {
    const fetchP = apiPost('/api/net/fetch-text', { url: vendor.url })
      .then(r => ({ settled: !!(r && typeof r === 'object'), r }))
      .catch(() => ({ settled: false, r: null }));
    const res = boundMs
      ? await Promise.race([fetchP,
          sleep(boundMs).then(() => ({ settled: false, r: null }))])
      : await fetchP;
    return { family: vendor.family, settled: res.settled,
      ip: res.settled ? parseIp(res.r) : null };
  }));
  const out = {};
  const probed = [];
  const dedicated = [];
  for (const read of reads) {
    const n = read.ip ? normalizeExitIp(read.ip) : null;
    if (n && !out[n.family]) out[n.family] = read.ip;
    if (read.family && read.settled) probed.push(read.family);
    if (read.family && n && n.family === read.family) dedicated.push(read.family);
  }
  out.probed = probed;
  out.dedicated = dedicated;
  return out;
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
    /* BUILD 2066 fix L-3R (adversarial round 2): monotonic
     * status-read sequence. A read notes its word into
     * _vpnWord only if no newer read is still in flight
     * AND its generation is still current when it resolves;
     * authoritative direct sets advance the sequence as a
     * barrier. BUILD 2066 fix L-3R2 (round 3): newest-
     * started-wins alone pinned _vpnWord when the newest
     * read failed/hung — an older 'disconnected' read could
     * never note over the stale 'connected'. Reads now
     * register in an in-flight set; a successful read
     * suppressed only by a newer in-flight read is kept as
     * the pending candidate and settle-released when that
     * newer read fails (or settles wordless) — gen and
     * barrier watermark still guard the release.
     * See _statusRead. */
    this._statusSeq = 0;
    this._statusInFlight = new Set();
    this._statusNotedSeq = 0;
    this._statusPending = null;
    this._connectFlight = null; this._disconnectFlight = null;
    /* BUILD 2067 fix ADV-1/ADV-2 (2067 adversarial Highs):
     * settlement tracking for issued daemon POSTs. A gen
     * recheck cannot recall a POST already in flight, and
     * the host manager serializes nothing (connect cap
     * 300 s, disconnect cap 90 s), so a held proof-fail
     * teardown disconnect could land AFTER a reconnect
     * reached Connected (daemon disconnected under the
     * Connected word), and a held floating connect could
     * land after a user cancel settled Idle (live tunnel
     * under Idle). Every renderer-issued mutating daemon
     * POST (/vpn/connect, /vpn/disconnect, /server/selected)
     * is registered here synchronously at issue and removed
     * on settle; connect attempts gate
     * on prior POSTs settling (_awaitPriorDaemonPosts) and
     * user disconnect settles Idle only on a read that
     * began after every floating connect POST settled
     * (the LM-1 settledAtReadStart shape, generalized).
     * Host-side quit-settle disconnect is terminal (app
     * quitting) and outside this tracking. */
    this._daemonPosts = new Set();
    this._daemonPostSeq = 0;
    this._connectPostSeq = 0;
    this._daemonPostSettledSeq = 0;
    this.connectBudgetMs = 0; this.disconnectBudgetMs = 0;
    this.pollPauseMs = 0;      // 0 = 1500 (inside the 1–2 s band)
    this.proofAttempts = 0;    // BUILD 2063 (H-6): 0 = 3 proof attempts (test seam)
    this._statsBase = null;    // adapter counters at proof time (session bytes)
    this.lastSessionBytes = null; // {upBytes, downBytes} of the last closed session, or null
  }
  get running() { return this._vpnWord === 'connected'; }
  /* The daemon's last known VPN word ('' = never read). */
  get vpnWord() { return this._vpnWord; }
  /* BUILD 2066 fix L-3R (adversarial round 2): the note into
   * _vpnWord (the `running` accessor's source) is gen- AND
   * sequence-checked. _statusWord used to note unconditionally
   * before returning, so a proof-fail teardown read started
   * before a user disconnect, resolving 'connected' AFTER the
   * disconnect's own 'disconnected' read, poisoned
   * _vpnWord/running=true under the Idle paint until the next
   * read — the teardown gen check ran after the note. The
   * same shape held for any overlapping poll pair, including
   * same-generation pairs and an external read started after
   * the disconnect's gen bump whose daemon snapshot predates
   * the disconnect: generation alone cannot order those, so
   * the read also captures a monotonic sequence at start and
   * notes only while no newer read is still in flight.
   * The caller still receives its own word either way (the
   * teardown's gen guard then settles it cancelled); only
   * the shared cache is protected.
   * BUILD 2066 fix L-3R2 (adversarial round 3): a read
   * suppressed ONLY by a newer in-flight read becomes the
   * pending candidate (highest seq kept). When the newer
   * read settles without noting — it failed, hung to the
   * manager cap and failed, or answered wordless — the
   * pending word is the newest successful observation and
   * is released into _vpnWord, provided its generation is
   * still current and no barrier/newer note has passed it
   * (seq > _statusNotedSeq). A newer read that succeeds
   * notes over it and kills it; a barrier kills it; a gen
   * bump kills it. The pending word is NOT noted while the
   * newer read is still in flight: that interim note is
   * exactly the L-3R poison (stale 'connected' under a
   * disconnect whose own read has not landed yet). */
  _noteStatusWord(word, gen, seq) {
    if (word && seq > this._statusNotedSeq &&
        !this._gen.stale(gen)) {
      let newerInFlight = false;
      for (const s of this._statusInFlight) {
        if (s > seq) { newerInFlight = true; break; }
      }
      if (newerInFlight) {
        if (!this._statusPending || seq > this._statusPending.seq) {
          this._statusPending = { word, gen, seq };
        }
      } else {
        this._vpnWord = word;
        this._statusNotedSeq = seq;
        if (this._statusPending && this._statusPending.seq <= seq) {
          this._statusPending = null;
        }
      }
    }
    return word;
  }
  /* L-3R2 settle release: after any status read settles,
   * promote the pending candidate if nothing newer is
   * still in flight and it is still gen-current and past
   * the noted watermark; a dead candidate (stale gen or
   * passed by a barrier/newer note) is dropped, never
   * resurrected. */
  _releasePendingStatusWord() {
    const p = this._statusPending;
    if (!p) return;
    if (p.seq <= this._statusNotedSeq || this._gen.stale(p.gen)) {
      this._statusPending = null;
      return;
    }
    for (const s of this._statusInFlight) {
      if (s > p.seq) return; // a newer read may still note over it
    }
    this._statusPending = null;
    this._vpnWord = p.word;
    this._statusNotedSeq = p.seq;
  }
  /* An authoritative direct set (observed disconnected /
   * daemon gone) is a barrier: advancing the sequence and
   * the noted watermark means no read started before it
   * can note (or be settle-released) over it afterwards. */
  _setVpnWord(word) {
    this._statusSeq++;
    this._statusNotedSeq = this._statusSeq;
    this._statusPending = null;
    this._vpnWord = word;
  }
  /* One status read through the REAL parser (D-1), with the
   * L-3R gen/sequence capture taken before the call. The
   * read registers in the in-flight set before the call
   * and leaves it on EVERY settle (success, wordless,
   * failure — a hung read settles when the manager cap
   * rejects it), releasing any pending older word the
   * settle unblocks. Failure still throws to the caller. */
  async _statusRead() {
    const gen = this._gen.capture();
    const seq = ++this._statusSeq;
    this._statusInFlight.add(seq);
    try {
      const st = await this.call('GET', '/vpn/status');
      const word = lanternStatusWord(st);
      this._statusInFlight.delete(seq);
      this._noteStatusWord(word, gen, seq);
      this._releasePendingStatusWord();
      return { st, word };
    } catch (e) {
      this._statusInFlight.delete(seq);
      this._releasePendingStatusWord();
      throw e;
    }
  }
  async _statusWord() {
    const { word } = await this._statusRead();
    return word;
  }
  async call(method, path, body) {
    const r = await svc('lantern.call', { method, path, body: body || null });
    if (r && typeof r === 'object' && 'status' in r && 'body' in r) {
      if (r.status >= 400) throw new Error('Lantern daemon HTTP ' + r.status);
      return typeof r.body === 'string' ? safeJson(r.body) : r.body;
    }
    return r;
  }
  /* ADV-1/ADV-2: issue a mutating daemon POST and register
   * it in the unsettled set in the SAME tick (no await
   * between the caller's gen check, registration, and the
   * svc invocation inside call()), so no cancel/reconnect
   * can slip between issue and tracking. The entry leaves
   * the set on every settle (ok, HTTP error, host cap);
   * settledSeq records settlement order for diagnostics
   * only — ADV2-3: it is NOT daemon apply order and no
   * decision keys on it. Returns the entry; entry.promise
   * is the call's own promise. */
  _trackedDaemonPost(kind, path, body) {
    const entry = { kind, seq: ++this._daemonPostSeq,
      settled: false, settledSeq: 0, promise: null, settledPromise: null };
    if (kind === 'connect') this._connectPostSeq++;
    this._daemonPosts.add(entry);
    entry.promise = this.call('POST', path, body || {});
    entry.settledPromise = entry.promise.then(() => {}, () => {});
    const done = () => {
      entry.settled = true;
      entry.settledSeq = ++this._daemonPostSettledSeq;
      this._daemonPosts.delete(entry);
    };
    entry.promise.then(done, done);
    return entry;
  }
  _unsettledDaemonPosts(kind) {
    return [...this._daemonPosts].filter(e => !kind || e.kind === kind);
  }
  /* ADV-1: a connect attempt must not proceed — and so
   * cannot reach Connected — while a prior attempt's
   * teardown/user disconnect POST (or a prior floating
   * connect POST) is still unsettled: that POST landing
   * mid-session would flip the daemon under the new
   * session's word. Wait for settlement under the
   * Connecting paint, gen-checked on every wake (a user
   * cancel during the wait settles this attempt cancelled
   * and the disconnect owns the word; the disconnect path
   * never waits on this gate, so there is no circular
   * wait — the held POST settles on its own or at the
   * host cap). Bounded by the connect budget: on expiry
   * NO connect POST has been issued and the attempt fails
   * may-live (Failed, never a false Connected/Idle); a
   * retry gates again on whatever is still unsettled.
   * The live set is re-read on every wake, so POSTs
   * issued while waiting (e.g. the cancelling disconnect)
   * are waited on too before the gen check settles the
   * attempt. Normal connect (nothing unsettled) returns
   * immediately. Renderer-side gating is chosen over host
   * call serialization: status polls must run while a
   * connect POST floats (W2), and serializing mutating
   * POSTs would queue a user disconnect — and the
   * proof-fail teardown — behind a connect POST held to
   * its 300 s cap instead of letting them land and
   * reconciling by settlement. */
  async _awaitPriorDaemonPosts(gen, budget, pause) {
    const gateDeadline = Date.now() + budget;
    let logged = false;
    for (;;) {
      if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
      const pending = this._unsettledDaemonPosts();
      if (!pending.length) return;
      if (!logged) {
        logged = true;
        shellLogSvc('shell lantern connect waiting for ' + pending.length +
          ' earlier daemon call(s) to settle before connecting');
      }
      if (Date.now() >= gateDeadline) {
        throw new Error('Lantern did not start connecting: an earlier ' +
          'Lantern ' + pending.map(e => e.kind).join('/') +
          ' call is still in flight after ' + Math.round(budget / 1000) +
          ' s, so the daemon state may still change and the session ' +
          'may still be up or come up. Wait a moment and try again; ' +
          'disconnect first if you want it off.');
      }
      await Promise.race([
        ...pending.map(e => e.settledPromise),
        sleep(Math.min(pause, Math.max(0, gateDeadline - Date.now()))),
      ]);
    }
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
    // L-3R: capture gen/sequence at the read itself (after
    // startDaemon), through the same guarded note.
    const { st } = await this._statusRead();
    return st;
  }
  async servers() { await this.startDaemon(); return this.call('GET', '/servers'); }
  async selected() { return this.call('GET', '/server/selected'); }
  /* BUILD 2067 fix ADV2-2 (adversarial round-2 Medium): the
   * ONE door for a server pick. Every mutating daemon POST
   * is settlement-tracked (ADV-1) so a reconnect gates on
   * it; the cycle row in app.js issued this POST directly,
   * untracked, and a held pick landed under a newer
   * session, switching its server. Both pick sites (the
   * connect path and the cycle row) go through here. */
  selectServer(id) {
    return this._trackedDaemonPost('selected', '/server/selected', { id }).promise;
  }
  /* BUILD 2067 fix ADV7-3 (adversarial round-7 Medium): the
   * cycle pick's server choice is computed from untracked
   * servers()/selected() reads BEFORE the tracked POST
   * exists, so settlement tracking cannot see it — tap
   * cycle while Idle, the reads hold (servers() starts the
   * daemon on first use), connect B reaches Connected, and
   * the stale computation then switches the daemon's
   * server under B. The cycle captures this guard
   * synchronously at tap time and rechecks it in the same
   * synchronous block that issues selectServer (no await
   * between check and issue, so no connect can slip in).
   * Generation alone is not the whole signal: connect and
   * disconnect bump it synchronously at entry (catching
   * disconnect+reconnect back to the same word), but boot
   * reconcile adoption and a Connecting attempt completing
   * change the word without a bump — so the word must also
   * be unchanged, and an in-flight word at issue
   * (Connecting/Stopping/…) refuses: cycling while
   * Connected stays intended, cycling into a session that
   * started or finished starting after the tap does not. */
  cycleGuard() {
    return { gen: this._gen.capture(), word: engineState.get('lantern') };
  }
  cycleGuardStale(guard) {
    const word = engineState.get('lantern');
    return !guard || this._gen.stale(guard.gen) || word !== guard.word ||
      /^(connecting|stopping|starting|registering|reconnecting)$/i
        .test(String(word || '').trim());
  }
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
    let lastWord = '';
    try {
      /* ADV-1: settlement gate first — no daemon POST of
       * this attempt (server pick, connect) is issued while
       * a prior attempt's POST is unsettled. The connect
       * budget clock starts after the gate, so a slow prior
       * teardown does not starve the connect itself; the
       * gate is separately bounded by the same budget. */
      await this._awaitPriorDaemonPosts(gen, budget, pause);
      const deadline = Date.now() + budget;
      await this.startDaemon();
      /* BUILD 2067 fix A2-H1 (2066 strict High): gen recheck
       * after EVERY await in this attempt, before any paint,
       * return, throw, or state mutation. The proof-fail
       * teardown was gen-guarded exhaustively (LM-1) but the
       * proof-ok / inconclusive / terminal-word / budget
       * paints were not: a user cancel during the traffic
       * proof completed Stopping -> Idle over a disconnected
       * daemon, then the stale proof settled ok and painted
       * Connected as the last writer (no periodic repaint
       * corrects it), firing word observers (kill-switch arm,
       * session start) over direct traffic. A stale attempt
       * now settles cancelled at the first await boundary it
       * crosses and paints/mutates nothing; the cancelling
       * disconnect (or newer connect) owns the word. */
      if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
      /* ADV-1 sibling: the server pick is tracked too — a
       * pick POST held across a cancel must not land under
       * a newer session and switch its server; the next
       * connect gates on its settlement like any other
       * daemon POST. (It does not gate disconnect's Idle:
       * it cannot re-up the tunnel.) */
      if (serverId) await this.selectServer(serverId);
      if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
      /* BUILD 2049 WS-C (review M-3): the connect POST is
       * ISSUED, not awaited — main caps lantern.call at 90 s,
       * so awaiting it (even with the D-4 catch) held the
       * status poll hostage for up to 90 s while the daemon
       * typically connects in ~20 s: the poll starts NOW, and
       * the call's late settlement is only logged/reconciled,
       * never gating the poll. Its rejection is caught on the
       * floating promise, so nothing escapes unhandled. */
      /* BUILD 2063 (H-6): learn the direct exit IP BEFORE the
       * tunnel captures routes. BUILD 2064 (L-10): bounded per
       * vendor and retried — the proof refuses Connected
       * without evidence, so a single transient vendor
       * failure must not fail an otherwise good connect.
       * BUILD 2065 fix F2b (adversarial2 L-2/L-3): baseline
       * and exit reads share ONE bound
       * (LANTERN_PROBE_BOUND_MS); the retry fires when no
       * family was learned OR a missing family's probe never
       * settled (2064/2065 retried only when NO family was
       * learned, so a learned IPv4 meant a timed-out IPv6
       * probe was never re-asked; a settled-failed missing
       * family is genuine evidence and is not re-asked, so
       * a v4-only network pays no second round) and merges
       * fill-missing,
       * with .probed intersected across rounds — a family
       * counts as genuinely probed only if its dedicated
       * vendor settled within the bound in EVERY round.
       * Already connected at entry (mode C): no baseline
       * read at all (it would go through the tunnel) and NO
       * probed stamp — nothing was probed direct; the proof
       * rests on the counter lane, or inconclusive (L-3b).
       * BUILD 2066 (strict A-L1): ONLY a confirmed
       * 'disconnected' entry word permits the baseline read.
       * 2065 fell through to the baseline on a status-read
       * FAILURE (and on 'connecting' with routes possibly
       * already captured): if the daemon was in fact already
       * connected, the "baseline" was read through the
       * tunnel, exit == baseline read as direct traffic,
       * and a working session was disconnected — mode C
       * reopened by one transient read. Any other entry
       * word (connected / connecting / disconnecting /
       * restarting / error / unknown / unreadable) discards
       * the baseline into the already-connected path: the
       * counter lane proves carriage, or the verdict is
       * inconclusive and the session is left up unverified
       * — never disconnected on an unreadable baseline. */
      let entryWord = '';
      try { entryWord = await this._statusWord(); } catch { entryWord = ''; }
      // A2-H1: outside the try/catch (a cancelled throw inside
      // it would be swallowed as an unreadable entry word).
      if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
      let baselineIps;
      if (entryWord !== 'disconnected') {
        /* Only the daemon's known vocabulary is named in
         * reasons/logs; anything else is 'unknown' (never
         * interpolate an arbitrary daemon string). */
        const namedEntry = ['connected', 'connecting', 'disconnecting',
          'restarting', 'error'].includes(entryWord)
          ? entryWord : (entryWord ? 'unknown' : 'unreadable');
        baselineIps = { alreadyConnected: true, entryWord: namedEntry };
        shellLogSvc('shell lantern entry status "' + namedEntry +
          '" is not confirmed disconnected — direct baseline ' +
          'discarded, proof rests on the counter lane or inconclusive');
      } else {
        baselineIps = await systemExitIps(LANTERN_PROBE_BOUND_MS);
        const missingUnsettled = [4, 6].some(f => !baselineIps[f] &&
          !baselineIps.probed.includes(f));
        if (((!baselineIps[4] && !baselineIps[6]) || missingUnsettled) &&
            !this._gen.stale(gen)) {
          const retryIps = await systemExitIps(LANTERN_PROBE_BOUND_MS);
          const merged = {
            probed: [4, 6].filter(f => baselineIps.probed.includes(f) &&
              retryIps.probed.includes(f)),
            dedicated: [4, 6].filter(f => baselineIps.dedicated.includes(f) ||
              retryIps.dedicated.includes(f)),
          };
          for (const f of [4, 6]) {
            const ip = baselineIps[f] || retryIps[f];
            if (ip) merged[f] = ip;
          }
          baselineIps = merged;
        }
      }
      if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
      /* ADV-2: tracked from issue — a user cancel's
       * disconnect must not settle Idle until this floating
       * POST has settled (see _disconnectImpl). */
      const connectCall = this._trackedDaemonPost('connect', '/vpn/connect').promise;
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
        /* A2-H1: recheck before ANY branch paint/throw — a
         * held terminal read released after a user cancel
         * painted Failed over Idle and threw non-cancelled,
         * and a held 'connecting' read painted Connecting
         * over Idle as the last writer. */
        if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
        if (word) {
          lastWord = word;
          if (word === 'connected') {
            /* BUILD 2063 (H-6): daemon word is necessary, not
             * sufficient — prove traffic before Connected. */
            const proof = await this._trafficProof(baselineIps, gen);
            /* A2-H1: _trafficProof checks gen at attempt start
             * and before the counter lane, but an exit/stats
             * read in flight inside an attempt is not rechecked
             * on return — the caller rechecks here, before the
             * inconclusive/ok paints AND before the proof-fail
             * teardown, so a stale attempt never ISSUES a
             * teardown disconnect against a newer session (the
             * cancelling disconnect already owns teardown).
             * ADV-1 correction: this recheck cannot recall a
             * teardown POST already issued and held in flight
             * when the cancel landed — that POST is tracked
             * (_trackedDaemonPost) and the reconnect gates on
             * its settlement (_awaitPriorDaemonPosts), which
             * is what keeps it from landing under a newer
             * session's Connected word. */
            if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
            if (!proof.ok && proof.inconclusive) {
              /* F2b L-3b: pre-existing session, proof
               * inconclusive (no counter evidence) — leave it
               * up, paint the daemon word, record unverified.
               * Record AFTER the set (set clears the flag). */
              shellLogSvc('shell lantern proof INCONCLUSIVE: ' + proof.reason);
              const inconclusiveStats = await svc('lantern.adapterStats', {}).catch(() => null);
              // A2-H1: cancel during this await — no stats base,
              // no Connected paint, no unproven record.
              if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
              this._statsBase = lanternAdapterStatsUsable(inconclusiveStats)
                ? inconclusiveStats : null;
              this.lastSessionBytes = null;
              engineState.set('lantern', 'Connected');
              recordUnprovenAdoption('lantern', 'lantern', proof.reason);
              return { ok: true, word, proof, unproven: true };
            }
            if (!proof.ok) {
              shellLogSvc('shell lantern proof FAILED: ' + proof.reason + ' — disconnecting, not stamping Connected');
              /* BUILD 2066 (strict A-L2): a failed disconnect
               * is surfaced, never swallowed behind a claim
               * that "the session was disconnected" (2065
               * caught the POST failure to null, forced the
               * word to disconnected and painted Failed while
               * the tunnel could still be up). On disconnect
               * failure the daemon word is re-read and the
               * report follows it: still connected paints
               * Connected (F-17 stop-honesty — never
               * Failed-over-live) with the proof failure and
               * the disconnect failure both named; unknown
               * keeps the last known word and says the
               * session may still be up.
               * BUILD 2066 fix LM-1 (adversarial): the SUCCESS
               * branch had the same hole — a disconnect POST
               * resolving set the word to disconnected and
               * painted Failed with no re-read, while the
               * daemon could stay connected or the still-
               * floating connect POST could settle afterwards
               * and re-up the tunnel under Failed. Both
               * branches now share the daemon's own disconnect
               * contract (_disconnectImpl: the poll decides,
               * a call's fate does not): poll the daemon word
               * within the disconnect budget and claim
               * disconnected ONLY on an observed 'disconnected'
               * read that STARTED after the floating connect
               * call had settled (a read begun before
               * settlement may predate its re-up). A re-up
               * (connected/connecting/restarting after a
               * disconnected read) is disconnected again
               * (capped) and polling continues, so Failed is
               * never painted over a session this attempt can
               * still see coming back. Every await is
               * gen-guarded in BOTH branches: a user
               * disconnect (gen bump) during teardown owns
               * the paint and this attempt settles cancelled
               * without overwriting it. Unconfirmed outcomes
               * paint the may-live truth (Connected for
               * unreadable/unknown — the last known word was
               * connected; Connecting/Disconnecting/
               * Reconnecting for those daemon words; Failed
               * only for the daemon's own 'error'), never
               * Failed-over-may-live, and keepLanternWord
               * stops the outer catch flattening that paint
               * back to Failed. */
              // The budget clock starts before the POST, as in
              // _disconnectImpl — a slow disconnect call eats
              // the same budget the poll then spends.
              const teardownDeadline = Date.now() +
                (this.disconnectBudgetMs || LANTERN_DISCONNECT_BUDGET_MS);
              let disconnectErr = null;
              // ADV-1: tracked — if this POST is held while a
              // user cancel settles Idle, the reconnect gates
              // on its settlement instead of reaching
              // Connected over a daemon it then disconnects.
              await this._trackedDaemonPost('disconnect', '/vpn/disconnect').promise
                .catch(e => { disconnectErr = e; });
              if (disconnectErr) {
                shellLogSvc('shell lantern proof-fail disconnect FAILED: ' +
                  String((disconnectErr && disconnectErr.message) || disconnectErr));
              }
              let afterWord = '';
              let sawDisconnected = false;
              let redisconnects = 0;
              let confirmedDown = false;
              for (;;) {
                if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
                const settledAtReadStart = connectSettled;
                try { afterWord = await this._statusWord(); } catch { afterWord = ''; }
                if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
                if (afterWord === 'disconnected') {
                  sawDisconnected = true;
                  if (settledAtReadStart) { confirmedDown = true; break; }
                  // The floating connect call may still re-up
                  // the tunnel: keep polling until it settles
                  // (a fresh disconnected read then confirms)
                  // or the budget expires unconfirmed.
                } else if (sawDisconnected && redisconnects < 3 &&
                    (afterWord === 'connected' || afterWord === 'connecting' ||
                     afterWord === 'restarting')) {
                  // Re-up after a disconnected read: disconnect
                  // again rather than painting Failed over it.
                  redisconnects++;
                  sawDisconnected = false;
                  shellLogSvc('shell lantern proof-fail teardown: daemon ' +
                    're-upped to "' + afterWord + '" after a disconnected ' +
                    'read — disconnecting again (' + redisconnects + ')');
                  if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
                  let reErr = null;
                  await this._trackedDaemonPost('disconnect', '/vpn/disconnect').promise
                    .catch(e => { reErr = e; });
                  if (reErr) {
                    shellLogSvc('shell lantern proof-fail re-disconnect FAILED: ' +
                      String((reErr && reErr.message) || reErr));
                    if (!disconnectErr) disconnectErr = reErr;
                  }
                  if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
                }
                if (Date.now() >= teardownDeadline) break;
                await sleep(Math.min(pause,
                  Math.max(0, teardownDeadline - Date.now())));
              }
              if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
              const disconnectMsg = disconnectErr ? String(
                (disconnectErr && disconnectErr.message) || disconnectErr) : '';
              const proofClause = 'Lantern reported connected, but traffic ' +
                'was not proven through its tunnel (' + proof.reason + '). ';
              if (confirmedDown) {
                // Observed 'disconnected', connect call settled:
                // the disconnected claim is daemon-sourced.
                this._setVpnWord('disconnected');
                engineState.set('lantern', 'Failed');
                throw new Error(proofClause + (disconnectErr
                  ? 'The disconnect call failed (' + disconnectMsg +
                    '), but the daemon now reports disconnected, so ' +
                    'the session is down.'
                  : 'The session was disconnected instead of showing Connected.'));
              }
              if (afterWord === 'connected') {
                engineState.set('lantern', 'Connected');
                throw new Error(proofClause + (disconnectErr
                  ? 'Disconnecting it FAILED (' + disconnectMsg + ') and ' +
                    'the daemon still reports connected'
                  : 'Disconnecting it did not take effect: the disconnect ' +
                    'call resolved, but the daemon still reports connected') +
                  ' — the session is still up and its traffic is NOT ' +
                  'verified. Disconnect it before relying on it.');
              }
              // Unconfirmed: paint the may-live truth, never
              // Failed-over-may-live (the daemon's own 'error'
              // word excepted — Failed IS its paint).
              let paint, stateClause, mayClause;
              if (afterWord === 'disconnected') {
                // Down for now, but the floating connect call
                // never settled inside the budget.
                paint = 'Connecting';
                stateClause = 'the daemon reports disconnected, but the ' +
                  'original connect call is still in flight';
                mayClause = 'the session may still come back up';
              } else if (afterWord === 'connecting' ||
                  afterWord === 'disconnecting' || afterWord === 'restarting') {
                paint = lanternPaintWord(afterWord);
                stateClause = 'the daemon reports "' + afterWord + '"';
                mayClause = 'the session may still be up';
              } else if (afterWord === 'error') {
                paint = 'Failed';
                stateClause = 'the daemon reports "error"';
                mayClause = 'the session may still be up';
              } else {
                // Unreadable / unknown word: the last known
                // daemon word was 'connected', so Connected is
                // the honest may-live paint (F-17).
                paint = 'Connected';
                stateClause = afterWord
                  ? 'the daemon reports "unknown"'
                  : 'its status could not be re-read';
                mayClause = 'the session may still be up';
              }
              engineState.set('lantern', paint);
              const unconfirmed = new Error(proofClause + (disconnectErr
                ? 'Disconnecting it FAILED (' + disconnectMsg + ') and '
                : 'Disconnecting it could not be confirmed: the ' +
                  'disconnect call resolved, but ') +
                stateClause + ', so ' + mayClause + ' — it was NOT ' +
                'confirmed disconnected. Disconnect it before relying on it.');
              unconfirmed.keepLanternWord = true;
              throw unconfirmed;
            }
            shellLogSvc('shell lantern proof ok: ' + proof.reason);
            const proofStats = await svc('lantern.adapterStats', {}).catch(() => null);
            // A2-H1: cancel during this await — no stats base,
            // no Connected paint, no ok return.
            if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
            this._statsBase = lanternAdapterStatsUsable(proofStats)
              ? proofStats : null;
            this.lastSessionBytes = null;
            engineState.set('lantern', 'Connected');
            return { ok: true, word, proof };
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
      /* A2-H1: budget expiry rechecks too — the breaks above
       * bypass the loop-top guard, and a cancel landing at
       * expiry (incl. re-entrantly from a word observer
       * during the last paint) settles cancelled, never
       * Failed over the cancel's word. */
      if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
      engineState.set('lantern', 'Failed');
      throw new Error('Lantern did not connect within ' + Math.round(budget / 1000) +
        ' s (the daemon last reported "' + (lastWord || 'no status') + '").');
    } catch (e) {
      /* BUILD 2066 fix LM-1: a cancelled attempt is stale by
       * construction (a user disconnect or a newer connect
       * bumped the gen and owns the paint) — painting Idle
       * here overwrote Stopping/Connecting/Connected with a
       * word this generation no longer owns. Idle only if
       * this generation is somehow still current. Likewise
       * keepLanternWord (proof-fail teardown's honest
       * may-live paint) must not be flattened to Failed. */
      /* A2-H1: a stale attempt's ANY error settles cancelled
       * (the D-7 shape the other engines already carry) — a
       * daemon-start failure landing after a user cancel
       * painted Failed over Idle and threw non-cancelled, so
       * the funnel treated the cancel as a genuine failure.
       * keepLanternWord is untouched: it is thrown
       * synchronously after its paint under a current gen,
       * so it never reaches here stale. */
      if ((e && e.cancelled) || this._gen.stale(gen)) {
        if (!this._gen.stale(gen)) engineState.set('lantern', 'Idle');
        throw (e && e.cancelled) ? e : connectCancelledError('Lantern');
      }
      if (!(e && e.keepLanternWord) &&
          !isConnectedWord(engineState.get('lantern'))) {
        engineState.set('lantern', 'Failed');
      }
      throw e;
    }
  }
  /* BUILD 2063 (H-6): up to 3 proof attempts (routes may
   * settle a moment after the daemon word flips). */
  async _trafficProof(baselineIps, gen) {
    const attempts = this.proofAttempts || 3;
    let verdict = { ok: false, reason: 'no proof attempt ran' };
    for (let i = 0; i < attempts; i++) {
      if (gen !== undefined && this._gen.stale(gen)) throw connectCancelledError('Lantern');
      /* F4 M-2R: per-family exit reads, compared same-family.
       * F2b L-2: same bound as the baseline read. */
      const exitIps = await systemExitIps(LANTERN_PROBE_BOUND_MS);
      const base = { fetchOk: !!(exitIps[4] || exitIps[6]),
        baselineIps, exitIps };
      verdict = lanternProofVerdict(base);
      if (verdict.ok) return verdict;
      /* F2b L-1: the counter lane runs ONLY when the exit
       * comparison cannot decide (counterRescuable) — never
       * to override an unchanged pair, a failed fetch, or a
       * missing exit read. It brackets ONE 64 KiB bulk fetch
       * with identified-TUN-adapter counters; unidentified
       * adapter / mismatched interface is unavailable
       * evidence, never guessed bytes.
       * BUILD 2066 (strict A-L3): both stats answers must
       * carry the full host shape (lanternAdapterStatsUsable)
       * on the SAME interface with non-decreasing counters.
       * A fieldless/partial answer, an interface change, or
       * a counter decrease (reset/wrap) is unavailable
       * evidence — inconclusive on the already-connected
       * path — never an identified adapter that moved
       * 0 bytes (the 2065 bypass-fail reading). */
      if (verdict.counterRescuable) {
        if (gen !== undefined && this._gen.stale(gen)) throw connectCancelledError('Lantern');
        const statsBefore = await svc('lantern.adapterStats', {}).catch(() => null);
        let counter;
        if (!lanternAdapterStatsUsable(statsBefore)) {
          counter = { unavailable: true };
        } else {
          const t0 = Date.now();
          const bulkP = apiPost('/api/net/fetch-text',
            { url: LANTERN_COUNTER_FETCH_URL }).catch(() => null);
          const bulk = await Promise.race([bulkP,
            sleep(LANTERN_COUNTER_MAX_WINDOW_MS - 1000).then(() => null)]);
          const statsAfter = await svc('lantern.adapterStats', {}).catch(() => null);
          if (!lanternAdapterStatsUsable(statsAfter) ||
              statsAfter.interfaceIndex !== statsBefore.interfaceIndex ||
              statsAfter.downBytes < statsBefore.downBytes ||
              statsAfter.upBytes < statsBefore.upBytes) {
            counter = { unavailable: true };
          } else {
            counter = {
              fetchOk: !!(bulk && bulk.ok && typeof bulk.text === 'string' &&
                bulk.text.length >= LANTERN_COUNTER_MIN_DOWN_BYTES),
              downBytes: statsAfter.downBytes - statsBefore.downBytes,
              upBytes: statsAfter.upBytes - statsBefore.upBytes,
              windowMs: Date.now() - t0,
            };
          }
        }
        verdict = lanternProofVerdict({ ...base, counter });
        if (verdict.ok) return verdict;
      }
      if (i + 1 < attempts) await sleep(this.pollPauseMs || 1500);
    }
    return verdict;
  }
  /* BUILD 2049 (Item 4, D-6): disconnect resolves like connect —
   * issue the call, then poll status until 'disconnected' (or
   * the daemon reports not-running) within a bounded budget →
   * Idle. A call error does not settle it: the poll decides,
   * and a daemon still reporting 'connected' at budget expiry
   * keeps the word Connected with the stop failure surfaced —
   * never Failed-over-live.
   * BUILD 2067 fix ADV-2: Idle additionally requires that no
   * floating connect POST was unsettled when the confirming
   * read began and none was issued since (the LM-1
   * settledAtReadStart shape): a held connect POST landing
   * after Idle re-upped the tunnel under the Idle word. A
   * re-up observed while polling is disconnected again
   * (capped, as in the LM-1 teardown); budget expiry with a
   * connect POST still floating paints Failed may-live,
   * never Idle. Bounded by the disconnect budget plus the
   * awaited POSTs' host caps — no deadlock: the floating
   * connect settles on its own or at its cap, and this path
   * never waits on the connect gate. */
  async _disconnectImpl() {
    // A disconnect supersedes any in-flight connect (D-3/D-7).
    this._gen.bump();
    /* WS-C (review Low): the stop also clears the connect
     * single-flight entry — a stop during the flight frees the
     * next tap to start a NEW connect instead of joining the
     * cancelled attempt's promise. */
    this._connectFlight = null;
    engineState.set('lantern', 'Stopping');
    /* ADV-2/ADV2-3: connect POSTs floating when this
     * disconnect starts — the cancelled attempt's held
     * connect call. Captured at disconnect start, before
     * the stats await below, so the re-up rule keys on
     * exactly the connects that were floating when the
     * user asked for off. */
    const floatingConnects = this._unsettledDaemonPosts('connect');
    const budget = this.disconnectBudgetMs || LANTERN_DISCONNECT_BUDGET_MS;
    const pause = this.pollPauseMs || 1500;
    const deadline = Date.now() + budget;
    let callErr = null;
    /* BUILD 2063 (H-6): session bytes from the adapter counters
     * BEFORE disconnect tears the adapter down. Unidentified
     * adapter / unavailable counters leave lastSessionBytes
     * null — the session record then honestly shows no bytes. */
    if (this._statsBase) {
      const nowStats = await svc('lantern.adapterStats', {}).catch(() => null);
      /* BUILD 2066 (A-L3, same class): only a full-shape,
       * same-interface, non-decreasing pair yields session
       * bytes — a fieldless answer (undefined ===
       * undefined) must not record a fabricated 0/0. */
      if (lanternAdapterStatsUsable(nowStats) &&
          lanternAdapterStatsUsable(this._statsBase) &&
          nowStats.interfaceIndex === this._statsBase.interfaceIndex &&
          nowStats.upBytes >= this._statsBase.upBytes &&
          nowStats.downBytes >= this._statsBase.downBytes) {
        this.lastSessionBytes = {
          upBytes: nowStats.upBytes - this._statsBase.upBytes,
          downBytes: nowStats.downBytes - this._statsBase.downBytes,
        };
      }
      this._statsBase = null;
    }
    let lastDisconnectPost = this._trackedDaemonPost('disconnect', '/vpn/disconnect');
    await lastDisconnectPost.promise.catch(e => { callErr = e; return null; });
    let sawDisconnected = false;
    let redisconnects = 0;
    for (;;) {
      /* ADV-2 gate, captured at read start (LM-1 shape):
       * this read can settle Idle only if no connect POST
       * was unsettled when it began and none is issued
       * while it is in flight. */
      const connectSeqAtReadStart = this._connectPostSeq;
      const connectUnsettledAtReadStart =
        this._unsettledDaemonPosts('connect').length > 0;
      const idleGateClear = () => !connectUnsettledAtReadStart &&
        this._connectPostSeq === connectSeqAtReadStart;
      let word = '';
      try { word = await this._statusWord(); } catch { word = ''; }
      if (word === 'disconnected' && idleGateClear()) {
        this._setVpnWord('disconnected');
        engineState.set('lantern', 'Idle');
        return { ok: true, word };
      }
      if (word === 'disconnected') {
        // Down for now, but a floating connect POST may
        // still re-up the tunnel: keep polling (Stopping)
        // until it settles and a fresh read confirms.
        sawDisconnected = true;
      } else if (redisconnects < 3 &&
          (word === 'connected' || word === 'connecting' ||
           word === 'restarting') &&
          (sawDisconnected || floatingConnects.length > 0)) {
        /* Re-up: observed after a disconnected read, or ANY
         * up word while a connect was floating at disconnect
         * start. BUILD 2067 fix ADV2-3 (adversarial round-2
         * Low): the old condition also required the floating
         * connect to have SETTLED after our disconnect POST,
         * but settlement order is not daemon apply order —
         * a connect that settled first yet applied after our
         * disconnect re-upped the tunnel with no disconnected
         * read observed, no re-disconnect fired, and the
         * cancel was defeated until a manual retry. The
         * disconnect POST is awaited before polling, so an
         * up word here with a connect floating at start is
         * disconnected again (capped at 3; cap expiry keeps
         * the honest Connected paint below) regardless of
         * settlement order. A merely lagging 'connected'
         * with NO floating connect (normal disconnect
         * failure) does NOT retry here — the budget-expiry
         * Connected paint below remains its contract. */
        redisconnects++;
        sawDisconnected = false;
        shellLogSvc('shell lantern disconnect: daemon re-upped to "' +
          word + '" while a connect call was in flight — ' +
          'disconnecting again (' + redisconnects + ')');
        lastDisconnectPost = this._trackedDaemonPost('disconnect', '/vpn/disconnect');
        await lastDisconnectPost.promise.catch(e => {
          shellLogSvc('shell lantern re-disconnect FAILED: ' +
            String((e && e.message) || e));
          if (!callErr) callErr = e;
          return null;
        });
      }
      if (!word) {
        // No status answer: the daemon itself may be gone —
        // that IS disconnected, proven by its own state verb.
        // ADV-2: still gated on the floating connect POST —
        // Idle is claimed only once it has settled.
        const st = await this.daemonState().catch(() => null);
        if (st && !st.running && idleGateClear()) {
          this.daemonRunning = false; this._setVpnWord('disconnected');
          engineState.set('lantern', 'Idle');
          return { ok: true, word: 'disconnected' };
        }
      }
      if (Date.now() >= deadline) break;
      await sleep(Math.min(pause, Math.max(0, deadline - Date.now())));
    }
    // Budget expired without a confirmed disconnected
    // reading: re-read once and paint the TRUTH — still
    // connected stays Connected (F-17 stop-honesty),
    // anything else is Failed with the daemon's word named.
    const connectSeqAtReadStart = this._connectPostSeq;
    const connectUnsettledAtReadStart =
      this._unsettledDaemonPosts('connect').length > 0;
    let word = '';
    try { word = await this._statusWord(); } catch { word = ''; }
    if (word === 'connected') {
      engineState.set('lantern', 'Connected');
      throw new Error('Lantern is still connected — the disconnect did not take effect' +
        (callErr ? ': ' + String((callErr && callErr.message) || callErr) : '.'));
    }
    if (word === 'disconnected' && !connectUnsettledAtReadStart &&
        this._connectPostSeq === connectSeqAtReadStart) {
      this._setVpnWord('disconnected');
      engineState.set('lantern', 'Idle');
      return { ok: true, word };
    }
    engineState.set('lantern', 'Failed');
    if (word === 'disconnected') {
      // ADV-2: down for now, but the floating connect call
      // never settled inside the budget — NOT confirmed
      // disconnected, never Idle over a may-re-up tunnel.
      throw new Error('Lantern disconnect could not be confirmed: the ' +
        'daemon reports disconnected, but an earlier connect call is ' +
        'still in flight, so the session may still come back up. ' +
        'Disconnect it again before relying on it being off.');
    }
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
  constructor() { this.engine = 'byedpi'; this.proc = 'ciadpi'; this.socksPort = ZAPRET_PORT; this.running = false; this.strategy = null; this.hopOwned = false;
    /* BUILD 2067 fix ADV3-2 audit sibling: ByeDpi had no
     * generation, no single-flight and an unconditional
     * shared-name catch teardown + Connected/Failed paints
     * — the ProcEngine stale-attempt shape exactly (a held
     * start settling after stop+reconnect killed the newer
     * ciadpi and painted over it). Same settlement gate. */
    this._gen = new ConnectGeneration();
    this._connectFlight = null;
    this._unsettledOps = new Set();
    this._gateBudgetMs = 0;
    this._gatePollMs = 0;
    /* BUILD 2067 fix ADV4-3 (adversarial round 4): the hop
     * start/stop pair joins settlement tracking. _hopFlight
     * single-flights startForHop across its gate phase (the
     * old code only flighted the inner _start, and the
     * running early-return bypassed the gate entirely);
     * _stopEpoch lets a stop issued DURING the hop gate
     * cancel it (the prior held stop incremented the epoch
     * before the gate captured it, so only a newer stop
     * reads stale). */
    this._hopFlight = null;
    this._stopEpoch = 0;
    /* BUILD 2067 fix ADV7-4 (adversarial round-7 Low): the
     * DPI strategy scan and the ByeDPI hop share one ciadpi
     * and checked each other only at scan entry. A hop
     * adopting the scan's running ciadpi restored
     * hopOwned=false (Lab sharing), so the scan's next
     * stopVerified killed ciadpi under the live V2Ray
     * session; symmetrically a scan starting after a hop
     * adopted a Lab ciadpi saw hopOwned=false and ran.
     * _dpiScanActive is claimed synchronously by
     * beginDpiScan (released by endDpiScan after the scan's
     * restore); _hopShared marks an adopted/shared ciadpi
     * a live hop session rides, cleared by stopForHop
     * without killing the Lab proc. One V2Ray session
     * consumes the hop at a time (startForHop is
     * single-flight), so a boolean share is exact. */
    this._dpiScanActive = false;
    this._hopShared = false;
  }
  /* ADV7-4: a hop session rides ciadpi when it owns it OR
   * shares the Lab's — the scan must refuse/stop for both. */
  get hopInUse() { return this.hopOwned || this._hopShared; }
  /* ADV8-2: public read of the scan claim for the Lab card
   * (disable-with-reason at render, incl. a re-render that
   * lands mid-scan) — the claim itself stays controller-
   * owned (begin/endDpiScan). */
  get dpiScanActive() { return this._dpiScanActive; }
  /* ADV7-4: claim the scan synchronously at entry (the
   * scan's first await comes later, so no hop claim can
   * interleave), refusing a second scan and any hop in
   * use. A refused begin claims nothing, so the caller's
   * endDpiScan pairing can never clear another scan. */
  beginDpiScan() {
    if (this._dpiScanActive) {
      throw new Error('A DPI strategy scan is already running.');
    }
    if (this.hopInUse) {
      throw new Error('ciadpi is currently the V2Ray ByeDPI hop — disconnect V2Ray before running the strategy scan.');
    }
    this._dpiScanActive = true;
  }
  endDpiScan() { this._dpiScanActive = false; }
  strategies() { return ZAPRET_STRATEGIES.map(s => ({ id: s.id, label: s.label })); }
  /* UI-S-B2 task 8: startForHop()/stopForHop() run ciadpi as the
   * Xray hop (settings.byedpiHop, DEFAULT OFF) — they bypass
   * ONLY the DPI Lab gate, never the honesty checks (unknown
   * strategy, proc/SOCKS proofs below still apply). The hop
   * uses the Lab's currently chosen strategy when one is set,
   * else the first strategy.
   *
   * ADV4-3: an issued stopForHop held at proc.stop left
   * running=true with hopOwned already cleared, and the old
   * `if (this.running) return` let the next startForHop
   * return ok owning nothing — the held stop then landed
   * and killed ciadpi under the newer session (fail-closed,
   * opt-in feature, hence Medium). The early return is gone:
   * every hop start registers a 'hop-start' op synchronously
   * and gates (bounded, the ADV3-2 budget) on the operations
   * registered before it — an unsettled stop/hop-stop above
   * all — before it may adopt a running ciadpi or spawn a
   * fresh one. Gate expiry is the honest may-live failure
   * (Failed, nothing issued, retry re-gates); a stop issued
   * during the gate settles it cancelled, painting nothing
   * (the stop owns the word). */
  startForHop() {
    if (this._hopFlight) return this._hopFlight;
    const p = this._startForHopImpl();
    this._hopFlight = p;
    /* Lab start() during the hop gate joins this flight
     * instead of issuing a competing _start (pre-fix it
     * joined the inner _start flight the same way). A Lab
     * flight already in progress is left in place — the hop
     * gates on its connect op and takes the slot only when
     * it spawns fresh below. */
    if (!this._connectFlight) this._connectFlight = p;
    const clear = () => {
      if (this._hopFlight === p) this._hopFlight = null;
      if (this._connectFlight === p) this._connectFlight = null;
    };
    p.then(clear, clear);
    return p;
  }
  async _startForHopImpl() {
    /* ADV7-4: refuse fast, before registering/claiming —
     * adopting or spawning ciadpi mid-scan is what let the
     * scan's next stopVerified kill it under the session.
     * Synchronous refusal: no claim is ever observable, so
     * a stopForHop in this window cannot stop the scan's
     * ciadpi either. The scan flag is rechecked after the
     * gate below as belt-and-braces (beginDpiScan refuses
     * while the hop claim below is held, so a scan cannot
     * legitimately start during the gate). */
    if (this._dpiScanActive) {
      throw new Error('ciadpi is busy with the DPI strategy scan — wait for the scan to finish (or cancel it) before connecting V2Ray with the ByeDPI hop.');
    }
    const hopOwnedAtEntry = this.hopOwned;
    const stopEpochAtEntry = this._stopEpoch;
    /* Snapshot BEFORE registering: the gate waits on what
     * preceded this attempt, never on later operations (a
     * later Lab start gates on this hop-start op; waiting
     * on it here would deadlock the pair). */
    const priorOps = new Set(this._unsettledOps);
    const op = registerUnsettledOp(this._unsettledOps, 'hop-start');
    /* Claim ownership for the attempt's duration: the DPI
     * scan refuses while a hop is coming up, and a
     * stopForHop during the gate acts (cancelling via the
     * stop epoch) instead of early-returning past it. The
     * adopt/share return below restores the entry value, so
     * a Lab-owned ciadpi is never stolen. */
    this.hopOwned = true;
    try {
      try {
        await awaitPriorUnsettledOps(this._unsettledOps, [op], {
          only: priorOps,
          stale: () => this._stopEpoch !== stopEpochAtEntry,
          label: this.engine, logLabel: this.engine,
          budgetMs: this._gateBudgetMs, pollMs: this._gatePollMs,
        });
      } catch (e) {
        if ((e && e.cancelled) ||
            this._stopEpoch !== stopEpochAtEntry) {
          throw (e && e.cancelled) ? e
            : connectCancelledError(this.engine);
        }
        engineState.set(this.engine, 'Failed');
        throw e;
      }
      /* ADV7-4 belt-and-braces recheck after the gate, in
       * the same synchronous block as the adopt/spawn
       * decision below. */
      if (this._dpiScanActive) {
        throw new Error('ciadpi is busy with the DPI strategy scan — wait for the scan to finish (or cancel it) before connecting V2Ray with the ByeDPI hop.');
      }
      if (this.running) {
        /* Adopt/share only AFTER every prior operation has
         * settled, so no held stop can land under the
         * session this return vouches for. Ownership is the
         * entry value: an already hop-owned ciadpi stays
         * owned; a Lab ciadpi (or one that survived a
         * refused stop) is shared, never stolen —
         * stopForHop still will not kill the Lab's proc.
         * ADV7-4: the share is marked in the same block, so
         * a later scan refuses instead of stopping ciadpi
         * under this session. */
        this.hopOwned = hopOwnedAtEntry;
        if (!hopOwnedAtEntry) this._hopShared = true;
        return;
      }
      this.hopOwned = true;
      this._hopShared = false;
      if (this._hopFlight) this._connectFlight = this._hopFlight;
      await this._start(this.strategy || ZAPRET_STRATEGIES[0].id,
        true, [op]);
    } catch (e) {
      /* Clear ownership only when this attempt claimed it —
       * a gate failure over an already hop-owned ciadpi
       * must not orphan it (stopForHop would no-op). */
      if (!hopOwnedAtEntry) this.hopOwned = false;
      throw e;
    } finally { op.settle(); }
  }
  async stopForHop() {
    /* Nothing owned and no hop start in flight: no
     * shared-name teardown is issued, so there is nothing
     * to settlement-track (a prior unsettled stopForHop is
     * already registered and the next hop start gates on
     * it). Otherwise register 'hop-stop' synchronously at
     * issue — including during a hop-start gate, where the
     * stop() below bumps the stop epoch + generation and
     * settles the gate cancelled instead of letting the
     * hop resurrect after this stop. ADV7-4: a shared
     * (Lab-owned) ciadpi is released by clearing the share
     * only — never by stopping the Lab's proc — so the
     * scan may run again once the hop session is gone. */
    if (!this.hopOwned && !this._hopFlight) { this._hopShared = false; return; }
    this.hopOwned = false;
    this._hopShared = false;
    const op = registerUnsettledOp(this._unsettledOps, 'hop-stop');
    try { await this.stop(); } finally { op.settle(); }
  }
  async start(strategyId) {
    if (this._connectFlight) return this._connectFlight;
    const p = this._start(strategyId, false);
    this._connectFlight = p;
    const clear = () => { if (this._connectFlight === p) this._connectFlight = null; };
    p.then(clear, clear);
    return p;
  }
  async _start(strategyId, viaHop, gateExclude) {
    if (!viaHop && (!window.__emberSettings || window.__emberSettings.dpiLabEnabled !== true)) {
      throw new Error('The DPI Lab is off — enable it in Settings first (settings.dpiLabEnabled).');
    }
    const s = ZAPRET_STRATEGIES.find(x => x.id === strategyId);
    if (!s) throw new Error('Unknown DPI strategy: ' + strategyId + ' (known: ' + ZAPRET_STRATEGIES.map(x => x.id).join(', ') + ')');
    const gen = this._gen.bump();
    engineState.set(this.engine, 'Starting');
    const op = registerUnsettledOp(this._unsettledOps, 'connect');
    try {
      try {
        /* gateExclude carries the hop-start op when _start
         * runs inside startForHop — the hop attempt already
         * gated on everything prior, and waiting on its own
         * still-registered op here would deadlock. */
        await awaitPriorUnsettledOps(this._unsettledOps,
          [op, ...(gateExclude || [])], {
          stale: () => this._gen.stale(gen),
          beforeSeq: op.seq,
          label: this.engine, logLabel: this.engine,
          budgetMs: this._gateBudgetMs, pollMs: this._gatePollMs,
        });
      } catch (e) {
        if ((e && e.cancelled) || this._gen.stale(gen)) {
          throw (e && e.cancelled) ? e : connectCancelledError(this.engine);
        }
        engineState.set(this.engine, 'Failed');
        throw e;
      }
      try {
        await svc('proc.start', { name: this.proc, exe: exePath('zapret', 'ciadpi.exe'),
          args: ['-i', '127.0.0.1', '-p', String(ZAPRET_PORT), ...s.flags] });
        await waitProcRunning(this.proc, 8000);
        await waitSocksAnswer(ZAPRET_PORT, VERIFY_TIMEOUT_MS);
        if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
      } catch (e) {
        /* Shared-name teardown kept (a spawn landing after
         * the cancelling stop would leak); settlement gating
         * keeps a newer start from issuing until this
         * attempt settles. A stale attempt paints nothing. */
        try { await svc('proc.stop', { name: this.proc }); } catch {}
        this.running = false;
        if ((e && e.cancelled) || this._gen.stale(gen)) {
          if (!this._gen.stale(gen)) engineState.set(this.engine, 'Idle');
          throw (e && e.cancelled) ? e : connectCancelledError(this.engine);
        }
        engineState.set(this.engine, 'Failed');
        throw e;
      }
      this.strategy = s.id; this.running = true; engineState.set(this.engine, 'Connected');
    } finally { op.settle(); }
  }
  async stop() {
    /* ADV4-3: bump the stop epoch at issue (every stop
     * path — stopForHop, Lab toggle, stopVerified) so a
     * hop start gating on an earlier stop settles cancelled
     * instead of resurrecting ciadpi after this newer stop. */
    this._stopEpoch++;
    const op = registerUnsettledOp(this._unsettledOps, 'stop');
    try { return await this._stopBody(); } finally { op.settle(); }
  }
  async _stopBody() {
    const gen = this._gen.bump();
    this._connectFlight = null;
    engineState.set(this.engine, 'Stopping');
    // BUILD 2048 (scan F-15d): the WgEngine pattern — a refused
    // stop keeps running=true (and the strategy), paints
    // 'Failed', and rethrows instead of painting Idle over a
    // ciadpi that may still be serving the shared SOCKS port.
    try { await svc('proc.stop', { name: this.proc }); }
    catch (e) {
      if (!this._gen.stale(gen)) {
        this.running = true; engineState.set(this.engine, 'Failed');
      }
      throw e;
    }
    if (!this._gen.stale(gen)) {
      this.running = false; this.strategy = null; engineState.set(this.engine, 'Idle');
    }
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
  /* BUILD 2067 fix ADV8-2 (adversarial round-8 Low): the Lab
   * Start/Stop toggle consulted neither ownership flag
   * ADV7-4 added — Stop killed ciadpi under a live V2Ray hop
   * session (fail-closed, ownership flag left true over a
   * dead proc), and a Stop during the strategy scan landed
   * (running=false) only for the scan to start the remaining
   * strategies anyway, overriding the user's stop. The
   * toggle now refuses synchronously, before issuing
   * anything, while a hop rides ciadpi (owned or shared —
   * disconnect V2Ray first) or a scan is active (the scan's
   * own Cancel button is the honoured stop; a toggle Start
   * between strategies would equally compete with the
   * scan). The card disables the button with the same
   * reason; this refusal is the door itself, so no caller
   * shape can bypass it. Direct stop() callers are
   * stopForHop and the scan's stopVerified only — both are
   * the owners, deliberately unguarded. */
  async toggle(strategyId) {
    if (this.hopInUse) {
      throw new Error('ciadpi is currently the V2Ray ByeDPI hop — disconnect V2Ray before starting or stopping the DPI Lab.');
    }
    /* stopForHop clears the ownership flags at issue, before
     * its stop settles — a toggle in that window would race
     * the hop teardown, so an unsettled hop-stop refuses
     * too (the hop session is ending; retry once it lands). */
    for (const op of this._unsettledOps) {
      if (op.kind === 'hop-stop') {
        throw new Error('The V2Ray ByeDPI hop is stopping — wait for it to finish before starting or stopping the DPI Lab.');
      }
    }
    if (this._dpiScanActive) {
      throw new Error('The DPI strategy scan is running — cancel the scan before starting or stopping the DPI Lab.');
    }
    return this.running ? this.stop() : this.start(strategyId);
  }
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
 * shared by the connect gate and the page copy. BUILD 2060:
 * re-exported from the arman module (same ≥5-minute rule —
 * its PASS_FRESH_MS is the same 5 min); the local rule below
 * runs only when the module never loaded (a stub suite that
 * evals controllers.js alone), so the predicate can never
 * disagree with the controller. */
const MOZILLA_FRESH_PASS_MARGIN_MS = 5 * 60 * 1000;
function mozillaPassFreshEnough(passExpiresAt, nowMs) {
  const f = (typeof window !== 'undefined' && window.mozillaPassFreshEnough);
  if (typeof f === 'function') return f(passExpiresAt, nowMs);
  const exp = Number(passExpiresAt) || 0;
  if (!exp) return false;
  return exp * 1000 >= (nowMs || Date.now()) + MOZILLA_FRESH_PASS_MARGIN_MS;
}
/* BUILD 2060: the arman module's DERIVED proxy-on getter
 * (models.dart CoreStatus.proxyOn — the status JSON has no
 * proxy_on field; proxyOn is derived from connect_pending /
 * connect_failure / state.phase) and its test-confirmation
 * predicate, re-exported with the same local fallback. */
function mozillaProxyOn(status) {
  const f = (typeof window !== 'undefined' && window.mozillaProxyOn);
  if (typeof f === 'function') return f(status);
  if (!status || typeof status !== 'object') return false;
  if (status.connect_pending === true) return true;
  const failure = typeof status.connect_failure === 'string' ? status.connect_failure : '';
  const phase = status.state && typeof status.state.phase === 'string' ? status.state.phase : '';
  return failure === '' && phase !== 'off';
}
function mozillaConfirmedBy(status, test) {
  const f = (typeof window !== 'undefined' && window.mozillaConfirmedBy);
  if (typeof f === 'function') return f(status, test);
  /* Local fallback (module never loaded): the same arman rule
   * (models.dart CoreStatus.confirmedBy / isCurrentTest). */
  if (!status || !test) return false;
  if (status.connect_pending === true) return false;
  if (!mozillaProxyOn(status)) return false;
  const phase = status.state && typeof status.state.phase === 'string' ? status.state.phase : '';
  if (phase !== 'running') return false;
  const proxy = status.proxy;
  if (!proxy || typeof proxy !== 'object') return false;
  const at = test.at ? Date.parse(test.at) : NaN;
  if (Number.isNaN(at)) return false;
  if (test.ok !== true) return false;
  if (status.no_network === true) return false;
  const started = proxy.started_at ? Date.parse(proxy.started_at) : NaN;
  if (!Number.isNaN(started) && at < started) return false;
  const changed = status.network_changed_at ? Date.parse(status.network_changed_at) : NaN;
  if (!Number.isNaN(changed) && at < changed) return false;
  const wakeError = typeof proxy.wake_error === 'string' ? proxy.wake_error : '';
  const failedAt = proxy.wake_failed_at ? Date.parse(proxy.wake_failed_at) : NaN;
  if (wakeError !== '' && !Number.isNaN(failedAt) && failedAt > at) return false;
  return true;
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
/* BUILD 2065 (Mozilla full copy): arman's display sort verbatim
 * (servers_page.dart _countries): answered fastest-first, every
 * unanswered location (unmeasured OR failed — arman does not rank
 * failed below unmeasured) after them, ties by name. Display only;
 * the caller excludes the REC place from the country list. */
function sortMozillaLocationsByPing(locations) {
  const delay = l => { const ms = mozillaLocationPing(l).ms; return ms > 0 ? ms : (1 << 30); };
  const name = l => String((l && (l.name || l.code)) || '');
  return (locations || []).slice().sort((a, b) => {
    const da = delay(a), db = delay(b);
    if (da !== db) return da - db;
    return name(a).localeCompare(name(b));
  });
}

/* BUILD 2060 (engine phase): MozillaController is now a thin
 * Ember adapter around window.MozillaArmanController (the
 * armanlife/firefox-vpn-client port,
 * electron/renderer/mozilla-arman-controller.js, loaded by
 * index.html before this file). The OLD MozillaController
 * (ProcEngine spawn + tailer + dashboard-base routing) is
 * DELETED — the driver owns the core's lifecycle (D-I1), the
 * typed /api/mozilla/* routes own the API transport (D-I2),
 * and the core's log API owns the logs. This adapter keeps
 * the EXACT public surface app.js + the contract suite call:
 *   start/stop/toggle (ProcEngine single-flight, via
 *     _startImpl/_stop below), api() (the old generic
 *     dashboard transport — the suite's T9 L2 leg pins it),
 *   ensureCoreRunning, guardianStatus, prepareIfNeeded
 *     (returns the OLD {verdict, message} shape),
 *   mozillaSignInFlow (old throw/resolve contract),
 *   activeSignInId, signInAnswerBrowser (D-I6 paste hand-back),
 *   pingLocations (old positional + batch fallback — T9 pins
 *     it; NOT the inner controller's pingLocations, which has
 *     neither), locations, setLocation (Connected re-proof),
 *   sessionLink (12x1 s retry), signOut (removed count),
 *   saveRelay, passFreshEnough, bootstrapDonor,
 *   bootstrapStatusLine, cancelPrepare,
 *   cancelPrepareFromCascade, abandonSignInFlow,
 *   donorStartHook/donorStopHook (app.js wires them),
 *   startStatusPolling/stopStatusPolling, dispose,
 *   + one-line delegations for the inner controller's
 *     remaining public methods.
 * The inner controller is built LAZILY (_arman): suites that
 * eval controllers.js without the arman file (capture-mode)
 * still load, and a Mozilla action without it throws
 * honestly instead of failing at import. */
class MozillaController extends ProcEngine {
  constructor() { super('mozilla', ENGINE_CFG.mozilla);
    /* BUILD 2049 WS-C (review H-6): the donor hooks app.js
     * wires (donorStartHook returns the controller it actually
     * started; donorStopHook performs that face's own stop
     * cleanup). The inner controller reaches them through
     * deps.donorStart/donorStop below. */
    this.donorStartHook = null;
    this.donorStopHook = null;
    /* BUILD 2060: the status-poll repaint hook app.js wires
     * (onStatusHook(status, accounts) — the page repaint).
     * The inner controller calls it after each poll. */
    this.onStatusHook = null;
    /* Test seams (0 = the defaults): the donor wait budget;
     * the settings reader the bootstrap choice consults. */
    this.donorWaitMs = 0; this.donorPollMs = 0;
    this.bootstrapSettings = null;
    this._inner = null; // lazily built MozillaArmanController
    this._api = null; // cached HTTP bridge for the inner controller
    this._trafficProofFlight = 0;
    /* D-I6: the ONE pending sign-in view promise (the paste
     * hand-back's target). {resolve} while a view opened by
     * _openSignInView is waiting for its result; null
     * otherwise — a pasted address can only ever answer the
     * live flow's own session, never a settled one. */
    this._viewPaste = null;
    /* The funnel's capture mode for the in-flight connect
     * (read by _trafficProofConnect): the TUN bridge rises
     * only in TUN mode. */
    this._connectProxyMode = false;
    /* The prompt the in-flight sign-in flow answers need_*
     * steps with (set by mozillaSignInFlow, cleared on
     * settle). The inner controller calls it as
     * promptAnswer(step, state); app.js's prompt takes the
     * STATE object alone. */
    this._flowAnswerPrompt = null;
  }

  /* The inner arman controller, built once, lazily — its
   * deps are this adapter's Ember-side implementations. */
  _arman() {
    if (this._inner) return this._inner;
    const Cls = (typeof window !== 'undefined' && window.MozillaArmanController) || null;
    if (!Cls) throw new Error('The Mozilla engine is not available in this build (the arman controller did not load).');
    const self = this;
    this._api = this._apiBridge();
    this._inner = new Cls({
      api: this._api,
      ensureCoreRunning: () => self.ensureCoreRunning(),
      openSignInView: (url) => self._openSignInView(url),
      promptAnswer: (step, state) => self._promptAnswer(step, state),
      getBootstrapChoice: () => self._bootstrapChoice(),
      donorStart: (donor) => self._donorStart(donor),
      donorStop: (donor, face) => self._donorStop(donor, face),
      donorSocksAddress: (donor, face) => self.donorSocksAddress(donor, face),
      tcpProbe: (host, port) => self._tcpProbe(host, port),
      trafficProof: () => self._trafficProofConnect(),
      clearSignInStorage: () => apiPost('/api/mozilla/clear-signin-storage', {}),
      onStatus: (status, accounts) => {
        if (typeof self.onStatusHook === 'function') {
          try { self.onStatusHook(status, accounts); } catch { /* paint must not break the poll */ }
        }
      },
      /* BUILD 2060: a getter, not a snapshot — the inner reads
       * deps.donorWaitMs fresh on every donor wait, and the old
       * controller honoured per-prepare changes to the seam
       * (a build-time snapshot would pin the first value for
       * the inner's whole life). */
      get donorWaitMs() { return (typeof self.donorWaitMs === 'number' && self.donorWaitMs > 0) ? self.donorWaitMs : undefined; },
    });
    return this._inner;
  }

  /* deps.api — the host HTTP bridge with the driver's
   * methods: each typed route returns the OLD {status, json,
   * text} shape, and this bridge re-throws it as the
   * driver's own error classes (MozillaCoreApiError with
   * .statusCode, MozillaCoreUnavailable as statusCode 0), so
   * the inner controller's error handling is unchanged.
   * pingLocationsLive rides the dashboard-stream route
   * (the driver's stream, re-emitted as SSE by the host). */
  _apiBridge() {
    const call = async (route, body) => {
      const r = await apiPost('/api/mozilla/' + route, body === undefined ? {} : body);
      if (!r || r.status === 0) {
        const e = new Error((r && r.error) || 'Mozilla core did not answer.');
        e.statusCode = 0;
        throw e;
      }
      if (r.status >= 400) {
        const e = new Error((r.json && (r.json.error || r.json.message)) || r.error || ('HTTP ' + r.status));
        e.statusCode = r.status;
        throw e;
      }
      return r.json;
    };
    const self = this;
    return {
      status: () => call('status'),
      accounts: () => call('accounts'),
      test: () => call('test'),
      retry: () => call('retry'),
      restartProxy: () => call('restart-proxy'),
      setPower: (on) => call('set-power', { on: !!on }),
      setSystemProxy: (mode) => call('set-system-proxy', { mode }),
      activateAccount: (id) => call('activate-account', { id }),
      setAccountEnabled: (id, enabled) => call('set-account-enabled', { id, enabled: !!enabled }),
      refreshAccount: (id) => call('refresh-account', { id }),
      removeAccount: (id) => call('remove-account', { id }),
      setAccountOrder: (ids) => call('set-account-order', { ids }),
      startSignInPassword: (email, password) => call('start-signin-password', { email, password }),
      startSignInAgain: (accountId) => call('start-signin-again', { accountId }),
      startBrowserSignInPKCE: () => call('start-browser-signin-pkce'),
      signInState: (id) => call('signin-state', { id }),
      answerSignIn: (id, value) => call('answer-signin', { id, value }),
      answerBrowserSignIn: (id, result) => call('answer-browser-signin', { id, result }),
      cancelSignIn: (id) => call('cancel-signin', { id }),
      loginLink: () => call('login-link'),
      locations: () => call('locations'),
      settings: () => call('settings'),
      setLocation: (country) => call('set-location', { country }),
      prepareBootstrap: (body) => call('prepare-bootstrap', body),
      saveBootstrapRelay: (url, key) => call('save-bootstrap-relay', { url, key }),
      pingLocationsLive: (codes, opts) => self._pingLocationsLive(codes, opts),
    };
  }

  /* The inner controller's pingLocationsLive over the
   * dashboard-stream route (the same stream the adapter's
   * own pingLocations uses, without its batch fallback —
   * the inner controller's pingLocations has its own gate
   * and no fallback by design). cancel() is a no-op: the
   * stream has no abort handle, and the inner controller's
   * run-id guard makes a late result harmless. */
  _pingLocationsLive(codes, opts) {
    const o = opts || {};
    const onEvent = o.onEvent;
    const promise = (async () => {
      let done = null;
      let measured = 0;
      const r = await apiDashboardStream('POST', '/api/locations/ping',
        { codes: codes || [], fresh: !!o.fresh, stream: true }, MOZILLA_PING_TIMEOUT_MS, line => {
          let rec = null;
          try { rec = JSON.parse(line); } catch { return; /* a partial/garbled line is skipped, never fatal */ }
          if (!rec) return;
          if (rec.done) { done = rec; return; }
          if (rec.code) {
            measured++;
            if (typeof onEvent === 'function') onEvent(rec);
          }
        });
      shellLogSvc('shell mozilla api POST /api/locations/ping -> ' + (r ? r.status : 'no-answer'));
      if (!r || r.status === 0) throw new Error('Mozilla core dashboard unreachable (the core may not be running).');
      if (r.status !== 200) {
        const msg = (r.json && (r.json.error || r.json.message)) || r.text || ('HTTP ' + r.status);
        const e = new Error('Mozilla core dashboard: ' + msg);
        e.status = r.status; e.statusCode = r.status;
        throw e;
      }
      if (!done) {
        throw new Error('Mozilla ping stream ended before completion: the core closed the stream without its done line after ' +
          measured + ' location(s).');
      }
      return { done: true, pingedAt: done.pinged_at || null, measured: done.measured || measured };
    })();
    return { promise, cancel: () => {} };
  }

  /* A status read that NEVER starts the core — the state
   * re-read (readMozillaRealState) and the setLocation
   * re-proof use it. A state read must never start anything. */
  async _statusNow() {
    if (!this._api) this._arman();
    return this._api.status();
  }

  /* Start ONLY the core process (for the dashboard / sign-in),
   * without the connect flow's TUN + SOCKS proofs: sign-in must
   * stay reachable while the tunnel path is broken. The
   * driver's connect() throws 'starting' while the core comes
   * up — this polls the ensure-core route until ok or a
   * terminal problem (15 s bound, the old waitProcRunning
   * bound). opts.retry clears a fast-failure record: only an
   * explicit user connect (_startImpl) passes it, exactly as
   * the old start() cleared _failedFast. */
  async ensureCoreRunning(opts) {
    const t0 = Date.now();
    for (;;) {
      let r = null;
      try {
        r = await apiPost('/api/mozilla/ensure-core', (opts && opts.retry) ? { retry: true } : {});
      } catch (e) {
        throw new Error('Ember host unreachable for the Mozilla core start: ' + String((e && e.message) || e));
      }
      if (r && r.ok) return r;
      const problem = (r && r.problem) || 'notAnswering';
      if (problem === 'starting') {
        if (Date.now() - t0 > 15000) throw new Error('The Mozilla core did not answer within 15 s of starting.');
        await sleep(250);
        continue;
      }
      throw new Error('The Mozilla core could not be started: ' + ((r && r.error) || problem));
    }
  }

  async guardianStatus() { return this._arman().guardianStatus(); }

  /* The old generic dashboard transport, VERBATIM (the
   * suite's T9 L2 leg pins it: a dead EMBER HOST names the
   * host, never the Mozilla core). The adapter's own
   * pingLocations batch fallback rides it, as before. */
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

  /* ---------- bootstrap (BUILD 2049 Item 1, via the inner controller) ---------- */
  /* The persisted donor choice: the canonical settings object
   * app.js publishes (window.__emberSettings.mozillaBootstrap),
   * one of off|v2ray|relay, default 'off'. The
   * bootstrapSettings seam overrides it in the stub suites. */
  _bootstrapChoice() {
    const s = this.bootstrapSettings || (typeof window !== 'undefined' ? window.__emberSettings : {}) || {};
    const d = String(s.mozillaBootstrap || 'off');
    return ['off', 'v2ray', 'relay'].includes(d) ? d : 'off';
  }
  bootstrapDonor() { return this._arman().bootstrapDonor(); }
  bootstrapStatusLine(status) { return this._arman().bootstrapStatusLine(status); }
  /* The ONE freshness predicate (mobile passFreshEnough): the
   * stored pass must have ≥ 5 minutes of life left. The
   * connect gate and the page copy both consult it, so they
   * can never disagree (D6). */
  passFreshEnough(passExpiresAt, nowMs) { return this._arman().passFreshEnough(passExpiresAt, nowMs); }
  /* The donor's loopback SOCKS, derived LIVE (never a typed
   * address) from the engine the handoff actually starts.
   * V2Ray's is the live xray.settings.socksPort (the canonical
   * settings' socksPort, default 10808). */
  donorSocksAddress(donor, face) {
    const s = this.bootstrapSettings || (typeof window !== 'undefined' ? window.__emberSettings : {}) || {};
    switch (donor || this._bootstrapChoice()) {
      case 'v2ray': {
        /* ADV8-1 audit sibling: the donor face may be
         * sing-box, whose SOCKS is 20862 — always answering
         * the Xray port made the donor wait probe a dead
         * port for a sing-box donor and bootstrap always
         * timed out. The started face's own cfg port wins;
         * the Xray face keeps the settings-derived port. */
        if (face && face.cfg && face.cfg.proc === 'singbox' && face.cfg.socksPort) {
          return '127.0.0.1:' + face.cfg.socksPort;
        }
        return '127.0.0.1:' + (Number(s.socksPort) || 10808);
      }
      default: return null;
    }
  }
  async _tcpProbe(host, port) {
    const r = await apiPost('/api/net/tcp-ping', { host, port, timeoutMs: 2000 }).catch(() => null);
    return !!(r && r.ok);
  }
  /* The donor start, through app.js's hook — with the 2054 F2
   * borrowed marking the OLD _startDonor recorded BEFORE the
   * start: a donor face that is ALREADY RUNNING is the user's
   * own live session, and the handoff BORROWS it (the inner
   * controller never stops it). The flag is ASSIGNED (not just
   * set when true) so a stale flag from an earlier handoff
   * cannot leak into a fresh start and strand a donor running. */
  async _donorStart(donor) {
    if (donor !== 'v2ray') throw new Error('Bootstrap via ' + donor + ' failed.');
    const wasRunning = !!((typeof controllers !== 'undefined' && controllers.v2ray && controllers.v2ray.running) ||
      (typeof controllers !== 'undefined' && controllers.singbox && controllers.singbox.running));
    let face = null;
    if (typeof this.donorStartHook === 'function') face = await this.donorStartHook(donor);
    if (!face) throw new Error('Bootstrap via ' + donor + ' failed.');
    /* BUILD 2060 (Blocker): the inner controller's donor wait
     * requires face.isUp(), but Ember's controllers expose
     * `running`, never isUp() — without this bridge the wait
     * ALWAYS times out and bootstrap via donor ALWAYS fails.
     * Attach the live isUp() (the face's own running flag) to
     * a face that lacks it. Regression lock: repair2049's
     * ordering leg (donor start -> prepare {socks} -> stop). */
    if (typeof face.isUp !== 'function') face.isUp = () => !!(face && face.running === true);
    /* ADV8-1 audit sibling: a face that was CONNECTING (not
     * yet running) when the donor start began is the user's
     * own attempt — the hook marks it borrowed when it
     * returns that pre-existing face, and that mark must
     * survive: overwriting it with wasRunning=false made
     * the handoff OWN (and stop) the user's session. The
     * hook assigns borrowed on every return path (fresh
     * spawn = false), so no stale mark can leak. */
    face.borrowed = wasRunning || face.borrowed === true;
    return face;
  }
  async _donorStop(donor, face) {
    if (donor === 'v2ray' && typeof this.donorStopHook === 'function') {
      await this.donorStopHook(donor, face);
      return;
    }
    if (!face) return;
    if (typeof face.stop === 'function') await face.stop();
    else if (typeof face.disconnect === 'function') await face.disconnect();
  }
  /* The relay path (D5): save the pair in the core (its
   * owner-only config; status reports only relay_url +
   * relay_key_set). The key goes straight to the core and is
   * never echoed back. */
  async saveRelay(url, key) { return this._arman().saveRelay(url, key); }

  /* ---------- traffic proof (BUILD 2054 F2, verbatim) ---------- */
  /* The traffic proof — the ONLY road to the Connected word
   * for Mozilla. The proof: (1) drive ONE real HTTPS fetch
   * through the core's own proxy (127.0.0.1:10810) — the fetch
   * is the wake demand the lazy core establishes its session
   * for, and its success is itself traffic through the session;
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
  /* D-I4: the connect-time traffic proof — the TUN bridge
   * rises HERE, after setOn(true), before the proof fetch:
   * exactly the old order (the old _startImpl raised the
   * bridge, then ran the extraProof). In Proxy mode no
   * bridge rises. The inner controller's 45 s race bounds
   * the raise + the proof together. */
  /* The inner controller's _trafficProof requires proof.ok ===
   * true (its contract: the host performs the fetch, this
   * controller only requires it). The old mozillaTrafficProof
   * returns the StatusView (or null when the fetch alone
   * proves it) — a bare StatusView has no .ok, so returning
   * it directly would fail EVERY connect with 'Traffic proof
   * failed.'. Wrap it: {ok:true} + the status for diagnostics.
   * REGRESSION LOCK: repair2048b drives the full connect and
   * calls _trafficProofConnect directly for its shape. */
  async _trafficProofConnect() {
    if (!this._connectProxyMode) {
      this.tunRaised = true;
      await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
        socksPort: this.cfg.socksPort, skip: [this.cfg.exe],
        perApp: this._connectPerApp || null, mtu: this._connectMtu || 0 });
      await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
    }
    const st = await this.mozillaTrafficProof();
    return { ok: true, status: st };
  }

  /* ---------- funnel start/stop (ProcEngine single-flight) ---------- */
  /* _startImpl — the driver-owned connect. The core is ensured
   * (an explicit user connect clears a fast-failure record
   * first), the inner controller runs prepare → setOn(true) →
   * traffic proof (which raises TUN), and Connected is earned
   * only on the proof. A superseded connect turns the proxy
   * back off (setOn(false)) and settles Idle — the core
   * process itself is NEVER stopped here (D-I4: arman
   * semantics, it stays running across disconnects; only
   * quit stops it). A failed connect never stops the core
   * either — the old _startImpl's proc.stop teardown is
   * retired with the proc-manager spawn. */
  async _startImpl(extraArgs, configText, opts) {
    const gen = this._gen.bump();
    engineState.set(this.engine, 'Starting');
    /* BUILD 2067 fix ADV3-1/ADV3-3: register this attempt
     * and gate on every prior unsettled operation (a
     * superseded attempt incl. its stale teardown, a stop,
     * a held location pick) before issuing ensure-core /
     * inner connect or resetting the shared connect fields
     * — a stale attempt's tun.stop + inner disconnect, or
     * a held pick's proxy restart, then lands before this
     * attempt owns anything, never under its Connected.
     * Gate expiry paints Failed may-live and issues
     * nothing; a cancel during the wait settles cancelled,
     * painting nothing. */
    const op = this._registerOp('connect');
    try {
      try {
        await this._awaitPriorOps(gen,
          [op, ...((opts && opts._gateExclude) || [])]);
      } catch (e) {
        if ((e && e.cancelled) || this._gen.stale(gen)) {
          throw (e && e.cancelled) ? e : connectCancelledError(this.engine);
        }
        engineState.set(this.engine, 'Failed');
        throw e;
      }
      return await this._startAttempt(gen, extraArgs, configText, opts);
    } finally { op.settle(); }
  }
  async _startAttempt(gen, extraArgs, configText, opts) {
    const proxyMode = captureProxyMode(opts);
    this._connectProxyMode = proxyMode;
    /* BUILD 2063 (W-E, O-2 + B-1): the TUN bridge raised inside
     * _trafficProofConnect must carry the same per-app rule and
     * MTU the connect site chose — neither was forwarded. */
    this._connectPerApp = (opts && opts.perApp) || null;
    this._connectMtu = (opts && Number.isInteger(opts.mtu)) ? opts.mtu : 0;
    this.tunRaised = false;
    try {
      await this.ensureCoreRunning({ retry: true });
      const res = await this._arman().connect();
      if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
      if (res && res.cancelled) {
        this.running = false; engineState.set(this.engine, 'Idle');
        throw connectCancelledError(this.engine);
      }
      if (!proxyMode) this.tunRaised = true; // raised inside _trafficProofConnect
    } catch (e) {
      if (this._gen.stale(gen)) {
        // Superseded while connecting: proxy off, bridge down,
        // settle as a cancellation — never a failure, never a
        // stale Connected over a newer user intent.
        /* BUILD 2067 fix ADV3-1: this teardown is by shared
         * resource (tun.stop by name, inner disconnect) and
         * cannot prove the TUN/proxy it stops is this
         * attempt's. The ADV2-1 comment here claimed this
         * shape was safe because the paint/running clears
         * were removed — that was false: the teardown itself
         * killed a reconnected session under its Connected
         * word (round-3 probe), and ProcEngine had the
         * identical shape. The teardown is nevertheless
         * kept (a proxy-on landing after the cancelling
         * stop()'s disconnect would otherwise leak), and it
         * is safe only because settlement gating
         * (_startImpl) keeps a newer attempt from issuing
         * anything until this attempt has settled. This
         * generation still paints nothing and clears no
         * running flag (ADV2-1). */
        try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
        this.tunRaised = false;
        try { await this._arman().disconnect().catch(() => {}); } catch {}
        throw (e && e.cancelled) ? e : connectCancelledError(this.engine);
      }
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      /* ADV3-1 audit sibling: a genuine failure after the
       * inner connect turned the proxy on (proof failure)
       * left the proxy up under Failed — only the stale
       * branch disconnected. Current-attempt failure tears
       * down fully: proxy off too (core process stays). */
      try { await this._arman().disconnect().catch(() => {}); } catch {}
      this.running = false;
      /* BUILD 2067 fix ADV6-1 (adversarial round 6 Low): the
       * staleness check at catch entry is not enough — the
       * teardown awaits above are a window in which a user
       * stop settles Idle (or a reconnect gates under
       * Starting), and the unconditional Failed paint then
       * landed over it, firing the failure observer /
       * auto-reconnect scheduling for an attempt the user
       * already superseded. Recheck after the teardown,
       * mirroring ProcEngine's catch: superseded settles
       * cancelled and paints nothing (the running clear
       * above is safe unconditional — settlement gating
       * keeps a newer attempt from issuing until this op
       * settles, and a stop clears running itself). A
       * current-generation cancelled error settles Idle,
       * never Failed (the res.cancelled / ProcEngine
       * shape). Genuine current failure still paints
       * Failed and rethrows. */
      if (this._gen.stale(gen)) { /* ADV6-1 connect recheck */
        throw connectCancelledError(this.engine);
      }
      if (e && e.cancelled) {
        engineState.set(this.engine, 'Idle');
        throw e;
      }
      engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.running = true; engineState.set(this.engine, 'Connected');
  }
  async stop() {
    /* ADV3-1 audit sibling: register the stop so a newer
     * start gates on its teardown settlement; the stop
     * itself never waits on the gate. */
    const op = this._registerOp('stop');
    try { return await this._mozillaStopBody(); } finally { op.settle(); }
  }
  async _mozillaStopBody() {
    /* D-7 + ADV3-1: supersede the in-flight generation
     * FIRST, synchronously — the abandon-sign-in await
     * below used to precede the bump, so a start issued in
     * that window was made stale by this stop's own bump. */
    const gen = this._gen.bump();
    this._connectFlight = null;
    /* BUILD 2054 (F2): a stop supersedes an in-flight traffic
     * proof (D-7: it settles as a cancellation, not a proof
     * failure). */
    this._trafficProofFlight = (this._trafficProofFlight || 0) + 1;
    /* BUILD 2049 (Item 1, D9): a user stop cancels an in-flight
     * bootstrap handoff (its finally tears the donor down). */
    this.cancelPrepare();
    /* BUILD 2048J (M4) + BUILD 2053 (Mozilla, M4): stopping the
     * engine abandons an in-flight sign-in first (the view
     * closes) — a sign-in must never outlive the core it is
     * polling. (BUILD 2060: the new flow's view-close IS its
     * cancel path — closing the view resolves the flow's view
     * promise with null and the flow DELETEs its session once.
     * The old lifecycle-no-DELETE distinction is retired with
     * the old flow; see abandonSignInFlow.) */
    await this.abandonSignInFlow().catch(() => {});
    /* Nothing started yet (the arman module never loaded and
     * the engine never ran): a stop is a no-op Idle, never a
     * Failed paint over a missing module. */
    if (!this._inner && !this.running) {
      if (!this._gen.stale(gen)) {
        this.running = false; engineState.set(this.engine, 'Idle');
      }
      return;
    }
    if (!this._gen.stale(gen)) engineState.set(this.engine, 'Stopping');
    // BUILD 2048 (scan F-15d): stop() honesty — a stop the
    // core REFUSES must not paint Idle while the proxy may
    // still be up. On error the engine stays marked running,
    // the word is 'Failed', and the error RETHROWS. tun.stop
    // only for a session this engine actually raised.
    try {
      if (this.tunRaised) { await svc('tun.stop', { name: this.cfg.proc }); this.tunRaised = false; }
      /* D-I4: disconnect = setOn(false) ONLY — the core
       * process STAYS RUNNING across disconnects (arman
       * semantics); quit stops it. A core that is already
       * down (statusCode 0) has nothing to switch off, so
       * the stop still succeeds. */
      try {
        await this._arman().disconnect();
      } catch (e) {
        if (!(e && e.statusCode === 0)) throw e;
      }
    } catch (e) {
      if (!this._gen.stale(gen)) {
        this.running = true; engineState.set(this.engine, 'Failed');
      }
      throw e;
    }
    if (!this._gen.stale(gen)) {
      this.running = false; engineState.set(this.engine, 'Idle');
    }
  }

  /* ---------- prepare (verdict shape translated) ---------- */
  /* prepareIfNeeded({force}) — the inner controller returns
   * {status:'proceed'|'failed'|'cancelled', message}; app.js
   * reads the OLD {verdict, message} shape at three sites
   * (:2087 pingGate, :2263 mozillaPrepare, :4224 funnel) —
   * translated here so app.js is unchanged. */
  async prepareIfNeeded(opts) {
    const res = await this._arman().prepareIfNeeded(opts || {});
    return { verdict: res.status, message: res.message };
  }
  /* Cancellation (D9): a direct user stop bumps the inner
   * generation; every await point in the handoff re-checks
   * it. No inner yet (never started): a no-op, never a throw. */
  cancelPrepare() { if (this._inner) this._inner.cancelPrepare(); }
  /* The self-cascade exemption (the 2098 V-1 lesson): a stop
   * cascade FROM THE DONOR ITSELF during its own start must
   * not abort the prepare; a cascade from any other engine,
   * or a non-hook caller (null), cancels. */
  cancelPrepareFromCascade(fromEngine) {
    if (this._inner) this._inner.cancelPrepareFromCascade(fromEngine);
  }

  /* ---------- sign-in flow (old throw/resolve contract) ---------- */
  /* The whole sign-in (mozilla-flow-contract §2): the inner
   * controller runs the arman flow (one session, 1 s poll,
   * view intercept, need_* prompts in place). The OLD
   * contract is preserved for app.js: resolves with the
   * core's finished view {step:'done', account_id, email};
   * any other outcome THROWS (cancel → 'Mozilla sign-in
   * cancelled.', failure → the core's message). The
   * app.js answerPrompt takes the STATE object alone
   * (s.message/s.step/s.captcha) — translated in
   * _promptAnswer. The external-browser fallback is RETIRED:
   * the app-controlled view is always present in the shipped
   * app; a view that cannot open throws honestly. */
  async mozillaSignInFlow(opts) {
    const o = opts || {};
    this._flowAnswerPrompt = typeof o.answerPrompt === 'function' ? o.answerPrompt : null;
    try {
      const res = await this._arman().mozillaSignInFlow({
        openSignInView: (url) => this._openSignInView(url),
        answerPrompt: (step, state) => this._promptAnswer(step, state),
        onState: o.onState,
      });
      if (!res || res.status === 'cancelled') throw new Error('Mozilla sign-in cancelled.');
      if (res.status === 'failed') throw new Error(res.message || res.error || 'Mozilla sign-in failed.');
      if (res.status === 'done') return { step: 'done', account_id: res.accountId || '', email: res.email || '' };
      throw new Error('Mozilla sign-in did not complete (' + (res.status || 'unknown') + ').');
    } finally {
      this._flowAnswerPrompt = null;
      /* G5 (N1): EVERY settle path out of this flow closes
       * the sign-in view; the view never outlives its flow. */
      this._closeSignInView();
      this._viewPaste = null;
    }
  }
  /* The inner controller's promptAnswer(step, state) — the
   * app.js prompt takes the state object alone. */
  _promptAnswer(step, state) {
    const fn = this._flowAnswerPrompt;
    if (typeof fn !== 'function') throw new Error('Mozilla sign-in needs an answer prompt, but none was supplied.');
    return fn(state);
  }
  /* The app-controlled sign-in view, wrapped for the paste
   * hand-back (D-I6): the inner flow consumes the returned
   * promise as the view result; a pasted success address
   * (signInAnswerBrowser) resolves the SAME promise, so the
   * paste answers the live flow's own session. Single-flight:
   * exactly one pending view promise at a time. A paste win
   * closes the now-redundant view window at once. */
  async _openSignInView(authUrl) {
    let pasteResolve;
    let pasteWon = false;
    const pastePromise = new Promise((resolve) => { pasteResolve = (v) => { pasteWon = true; resolve(v); }; });
    this._viewPaste = { resolve: pasteResolve };
    const viewPromise = mozillaSignInView(authUrl);
    const result = await Promise.race([viewPromise, pastePromise]);
    if (pasteWon) this._closeSignInView();
    this._viewPaste = null;
    return result;
  }
  /* The in-flight flow's view marker (D-I6) — a non-empty
   * marker while a view promise is pending, '' otherwise, so
   * a settled session can never be cross-answered. The marker
   * is opaque: the session id lives in the inner flow. */
  activeSignInId() { return this._viewPaste ? 'view' : ''; }
  /* The paste hand-back: injects the parsed success address
   * into the pending view promise (D-I6). Consumed exactly
   * once — a second paste cannot re-answer. With no view
   * pending there is nothing to answer: throws honestly. */
  async signInAnswerBrowser(id, parsed) {
    if (this._viewPaste) {
      const resolve = this._viewPaste.resolve;
      this._viewPaste = null;
      resolve(parsed);
      return;
    }
    throw new Error('No sign-in is waiting — tap Sign in first.');
  }
  /* BUILD 2048 G5 (N1): closes the sign-in VIEW in main —
   * the view's lifecycle belongs to the flow. Best-effort and
   * synchronous-safe. With no id known the close falls back
   * to the id the view helper tracked for the live view; with
   * neither it is a no-op — the view settles on its own when
   * the user closes it. */
  _closeSignInView(viewId) {
    try {
      const id = (typeof viewId === 'number') ? viewId : mozillaSignInViewId();
      if (typeof id !== 'number') return;
      const r = apiPost('/api/mozilla/signin-view/' + encodeURIComponent(id) + '/close', {});
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch { /* best-effort */ }
  }
  /* abandonSignInFlow() is LIFECYCLE TEARDOWN (page-leave in
   * app.js render(), engine stop() above): close the sign-in
   * view so no sign-in window outlives the page. BUILD 2060
   * NOTE: the new flow's view-close IS its cancel path —
   * closing the view resolves the flow's view promise with
   * null and the flow DELETEs its session exactly once. The
   * old lifecycle-no-DELETE distinction is retired with the
   * old flow (the new controller's abandonSignInFlow is a
   * no-op by the same design: the view close drives the
   * cancel). The core session is ended, never left to the
   * core's 15-min bound. */
  async abandonSignInFlow() {
    this._closeSignInView();
    return Promise.resolve();
  }
  /* Password sign-in through the same poll/answer machinery
   * (the inner controller's flow; the prompt translation
   * above applies). */
  async signInWithPassword(email, password, opts) {
    const o = opts || {};
    this._flowAnswerPrompt = typeof o.answerPrompt === 'function' ? o.answerPrompt : null;
    try {
      return await this._arman().signInWithPassword(email, password, {
        answerPrompt: (step, state) => this._promptAnswer(step, state),
        onState: o.onState,
      });
    } finally { this._flowAnswerPrompt = null; }
  }
  /* Re-sign-in with the stored password; 409 when the core
   * has none. */
  async signInAgain(accountId, opts) {
    const o = opts || {};
    this._flowAnswerPrompt = typeof o.answerPrompt === 'function' ? o.answerPrompt : null;
    try {
      return await this._arman().signInAgain(accountId, {
        answerPrompt: (step, state) => this._promptAnswer(step, state),
        onState: o.onState,
      });
    } finally { this._flowAnswerPrompt = null; }
  }

  /* ---------- accounts ---------- */
  /* Accounts on the core (mozilla-flow-contract §5): GET
   * /api/accounts -> {accounts:[AccountView]}; signed-in <=>
   * at least one account exists. */
  async accounts() {
    if (!this._api) this._arman();
    const v = await this._api.accounts();
    return (v && Array.isArray(v.accounts)) ? v.accounts : [];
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
    const withIds = accts.filter((a) => a && a.id);
    if (!withIds.length) throw new Error('The core reported accounts without ids — sign-out could not target any of them.');
    await this._arman().signOut();
    return withIds.length;
  }
  async activateAccount(id) { await this._arman().activateAccount(id); }
  async setAccountEnabled(id, enabled) { await this._arman().setAccountEnabled(id, enabled); }
  async refreshAccount(id) { await this._arman().refreshAccount(id); }
  async removeAccount(id) { await this._arman().removeAccount(id); }
  async setAccountOrder(ids) { await this._arman().setAccountOrder(ids); }
  /* Sign-in link (dashboard.go handleLoginLink; core_api.dart
   * loginLink): the driver returns the full URL (base +
   * path); the app opens it in the browser, which is then
   * signed in, once, within the link lifetime. The dashboard
   * binds a moment after the process reports running — retry
   * the not-running answer for up to ~12 s (the old loop:
   * the same cold-start window also covers the token race —
   * a 403 while main has not yet read the token is transient
   * here, not a failure). */
  async sessionLink() {
    let lastErr = null;
    for (let i = 0; i < 12; i++) {
      try {
        const url = await this._arman().sessionLink();
        if (!url || typeof url !== 'string') throw new Error('The core did not return a sign-in link.');
        return url;
      } catch (e) {
        lastErr = e;
        const retryable = /not running|unreachable|notAnswering/i.test(String(e.message || e)) || e.statusCode === 403 || e.statusCode === 0;
        if (!retryable) throw e;
        await sleep(1000);
      }
    }
    throw lastErr || new Error('The core did not answer.');
  }

  /* ---------- locations + ping ---------- */
  /* The server/country list, in-app (core_api.dart locations):
   * {locations:[{code,name,city,server,recommended,ping_ms?,
   * ping_error?}], pinged_at}. */
  async locations() { return this._arman().locations(); }
  /* BUILD 2065 (arman servers_page _load): the chosen country from
   * the core settings (proxy.country: '' recommended, 'fastest', or
   * a code). The host route returns ONLY that field — the raw
   * config can carry relay secrets and never reaches the renderer
   * (privacy law). BUILD 2065 F2c (Moz-3): unreadable/malformed →
   * null (UNKNOWN), never '' — '' is the real Recommended choice,
   * and faking it marked Recommended chosen and made it
   * unchoosable (same-country no-op) when the core held another
   * country. The panel paints no marker for null. */
  async settingsCountry() {
    try {
      const s = await this._apiBridgeSettings();
      if (!s || !s.proxy || typeof s.proxy.country !== 'string') return null;
      return s.proxy.country;
    } catch { return null; }
  }
  async _apiBridgeSettings() {
    if (!this._api) this._arman();
    return this._api.settings();
  }
  /* In-app ping via the core API (core_api.dart pingLocations —
   * the core measures the real delay through each location; the
   * answer can take up to two minutes, so the bridge is given
   * the old host's 150 s-class window, not its 30 s default).
   * BUILD 2055 (WS1): the core now STREAMS the answer (NDJSON,
   * one LocationPing line per location as it completes, a
   * final {"done":true,...} line) and the shell renders each
   * row as its result lands via onPing(record). The stream
   * route now runs through the DRIVER (host-side D-I2), but
   * this renderer-side shape is VERBATIM — T9 pins it
   * (positional (codes, onPing), resolves with the done line,
   * batch fallback when the stream fails before any line).
   * Deliberately NOT the inner controller's pingLocations
   * (object args, {status:'done'} result, no batch fallback). */
  async pingLocations(codes, onPing, opts) {
    /* BUILD 2065 (arman servers_page _test): fresh is the caller's
     * word — a test the page starts by itself (auto on open) sends
     * fresh:false so slow locations keep their last figure; a
     * button press sends fresh:true and measures every location.
     * Default stays fresh:true (the explicit-ping shape T9 pins).
     * The batch fallback is the non-streaming shape, same fresh. */
    const fresh = !opts || opts.fresh !== false;
    const stopSignal = opts && opts.signal ? opts.signal : null;
    const body = { codes: codes || [], fresh, stream: true };
    const batchBody = { codes: codes || [], fresh };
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
      }, { signal: stopSignal });
    } catch (e) {
      /* The stream failed before delivering any line: fall back
       * to the batch POST (R-HTTP P-2), feeding its locations
       * through onPing in order, exactly as the old fallback
       * did. A failure AFTER lines landed rethrows — the batch
       * would double-deliver the rows already painted. */
      /* Moz-4: a user Stop is NOT a stream failure — never fall
       * back to the batch POST (that would restart the very
       * measurement Stop cancelled, behind pingMu). */
      if (stopSignal && stopSignal.aborted) {
        const stopped = new Error('Ping stopped.');
        stopped.code = 'PING_STOPPED';
        throw stopped;
      }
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
  /* Pick a location (POST /api/location {country}). BUILD 2048J
   * (M5): the core restarts its proxy on a pick — when the engine
   * word is Connected that word was earned by the OLD location's
   * proofs, so it drops to Connecting and Connected must be
   * RE-EARNED by a fresh proof (the traffic proof — the restarted
   * proxy must demonstrably carry traffic on the new location
   * before Connected stands again). When not Connected the pick
   * is the plain API call, exactly as before. (BUILD 2060: the
   * proc.state liveness check is retired with the proc-manager
   * spawn — the status read below is the liveness check now.) */
  async setLocation(country) {
    /* BUILD 2067 fix ADV3-3 (adversarial round 3 Medium):
     * the pick was untracked — a held pick landed under a
     * disconnect+reconnect, restarted the proxy under the
     * newer session, and its stale re-proof painted
     * Connecting/Failed over the word the newer session's
     * own proof had earned (the ADV2-2 untracked-POST
     * class on the Mozilla door). The flight is now
     * settlement-tracked like Lantern's selected pick: a
     * reconnect gates on it (_startImpl), and a pick
     * superseded by stop/start paints nothing, re-proves
     * nothing, disconnects the proxy its restart may have
     * raised (the newer attempt is still gated, so the
     * disconnect cannot kill it), and settles cancelled.
     * BUILD 2067 fix ADV4-1 (round 4 High): that was not
     * enough for a pick issued DURING an in-flight stop —
     * the stop bumps the generation at its start, so the
     * pick captured the post-bump generation, landed
     * "current", and either re-proved into Connected with
     * running=false/TUN down or left the restarted proxy
     * on under Idle. The pick now also carries a
     * word/state guard at issue and a truly-live
     * settlement check (see _setLocationImpl). */
    const op = this._registerOp('location');
    try { return await this._setLocationImpl(country, op); }
    finally { op.settle(); }
  }
  async _setLocationImpl(country, op) {
    /* ADV4-1 pick serialization: controller-level double
     * picks (the locations choose-busy guard covers the UI
     * path) must not issue concurrent POSTs whose landing
     * order inverts the user's choice — queue behind the
     * prior pick only. A stop/start during the queue wait
     * supersedes this pick before it issues anything. */
    const queueGen = this._gen.capture();
    await this._awaitPriorOps(queueGen, [op],
      { kinds: ['location'], action: 'location pick' });
    const gen = this._gen.capture();
    const wordAtPick = engineState.get(this.engine);
    const wasConnected = isConnectedWord(wordAtPick);
    /* ADV4-1 word/state guard at issue: a pick during
     * Connecting/Stopping (or with a stop op unsettled —
     * the abandon-sign-in window still paints Connected)
     * must not issue the POST at all: the core restarts
     * its proxy on a pick, and that restart must never
     * land under a session being torn down or still being
     * earned. Settle cancelled; the locations choose()
     * guard refuses the same words with a note, this is
     * the controller-level defence for every caller.
     * Connected (live pick, re-proved below) and
     * Idle/Failed (choose-before-Connect, settled below)
     * proceed. */
    const stopUnsettledAtPick =
      [...this._unsettledOps].some(e => e.kind === 'stop');
    const inFlightAtPick = ['starting', 'connecting', 'registering',
      'reconnecting', 'stopping']
      .includes(String(wordAtPick || '').trim().toLowerCase());
    if (stopUnsettledAtPick || inFlightAtPick) {
      throw connectCancelledError(this.engine);
    }
    const r = await this._arman().setLocation(country);
    /* ADV4-1 settlement: wait (bounded, gate budget) for
     * the operations this pick must not race — any stop
     * (issued before the pick: the session it targeted is
     * being torn down; issued after: its disconnect must
     * land before ours so the final proxy state is off)
     * and any connect registered before the pick (the
     * session's own start settling). A connect registered
     * AFTER the pick gates on this pick op, so waiting on
     * it would deadlock — it is excluded by seq. Stop
     * never waits on the pick, so there is no cycle;
     * expiry falls through to the disconnect below. */
    {
      const deadline = Date.now() + (this._gateBudgetMs || 240000);
      for (;;) {
        const pending = [...this._unsettledOps].filter(e => e !== op &&
          (e.kind === 'stop' || (e.kind === 'connect' && e.seq < op.seq)));
        if (!pending.length || Date.now() >= deadline) break;
        await Promise.race([
          ...pending.map(e => e.settledPromise),
          sleep(Math.min(this._gatePollMs || 250,
            Math.max(0, deadline - Date.now()))),
        ]);
      }
    }
    /* Truly live at settle is the ONLY road to the
     * re-proof and a Connected paint: generation current,
     * word exactly Connected, the session actually running
     * (a Connected word with running=false is the ADV4-1
     * false state, never re-earned by a pick), and no stop
     * still in flight. */
    const wordAtSettle = engineState.get(this.engine);
    const trulyLive = !this._gen.stale(gen) &&
      isConnectedWord(wordAtSettle) && this.running === true &&
      ![...this._unsettledOps].some(e => e.kind === 'stop');
    if (!trulyLive) {
      /* The pick's proxy restart may have raised the proxy
       * under a session that is not live (Idle/Stopping/
       * Connecting/Failed, or superseded) — disconnect it.
       * A newer start is still gated on this pick op, so
       * the disconnect cannot kill it; a stop that was in
       * flight has settled above (or the budget expired
       * and off is still the honest direction). */
      let disconnectError = null;
      try { await this._arman().disconnect(); }
      catch (e) { disconnectError = e; }
      if (!disconnectError) this.running = false;
      /* Demote a false Connected (word Connected, session
       * not running, no newer attempt owning the word —
       * a gating reconnect paints Starting, a stop paints
       * Stopping/Idle, so an exact Connected here is the
       * stale paint itself). */
      if (isConnectedWord(engineState.get(this.engine)) && !this.running) {
        engineState.set(this.engine, 'Idle');
      }
      /* A genuine Idle/Failed pick (choose before Connect)
       * saved the location and the proxy is restored off:
       * return ok. Anything else — was Connected, or
       * superseded by a stop/start — settles cancelled
       * and paints nothing further. */
      if (!wasConnected && !this._gen.stale(gen) &&
          !isConnectedWord(engineState.get(this.engine))) {
        if (disconnectError) throw disconnectError;
        return r;
      }
      throw connectCancelledError(this.engine);
    }
    /* Live pick: Connected was earned by the OLD
     * location's proof, so it drops to Connecting and must
     * be re-earned exactly as before. */
    engineState.set(this.engine, 'Connecting');
    try {
      const status = await this._statusNow();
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
       * on the new location before Connected stands again. */
      await this.mozillaTrafficProof();
    } catch (e) {
      /* Superseded during the re-proof (stop/start bumped
       * the generation, a stop is in flight, or the session
       * stopped running): paint nothing over the newer
       * attempt (still gated on this flight), disconnect
       * the restarted proxy, settle cancelled. */
      if (this._gen.stale(gen) || !this.running ||
          [...this._unsettledOps].some(x => x.kind === 'stop')) {
        try { await this._arman().disconnect().catch(() => {}); } catch {}
        throw connectCancelledError(this.engine);
      }
      if (e && e.cancelled) {
        try { await this._arman().disconnect().catch(() => {}); } catch {}
        try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
        this.tunRaised = false;
        this.running = false;
        /* ADV6-1 audit sibling: same post-teardown recheck
         * as the genuine branch below — a stop/reconnect
         * landing in the teardown window owns the word
         * (Idle / gated Starting); this branch must not
         * paint Idle over it. */
        if (this._gen.stale(gen)) { /* ADV6-1 pick-cancelled recheck */
          throw connectCancelledError(this.engine);
        }
        engineState.set(this.engine, 'Idle');
        throw e;
      }
      /* ADV4-1: a failed re-proof means the restarted
       * proxy is not carrying traffic — disconnect it
       * rather than leaving it on under Failed (the
       * genuine-failure teardown shape). If the disconnect
       * itself is refused, running stays true under Failed
       * so the funnel disconnect branch can still stop it. */
      let disconnectOk = true;
      try { await this._arman().disconnect(); }
      catch { disconnectOk = false; }
      /* The TUN bridge this session raised comes down too
       * (the genuine-failure shape) — never leave it
       * routing into a disconnected proxy under Failed. */
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      if (disconnectOk) this.running = false;
      /* BUILD 2067 fix ADV6-1 (round 6 Low, pick door): the
       * entry check above cannot see a stop landing during
       * the teardown awaits — it settles Idle, then this
       * Failed painted over it and the genuine error
       * rethrew into choose()'s error toast for a pick the
       * user superseded (reconnect variant: Failed over
       * gated Starting + auto-reconnect timer risk).
       * Recheck after the teardown: superseded settles
       * cancelled (choose stays silent) and paints
       * nothing. Generation alone is the exact signal —
       * stop/start bump it synchronously before mutating
       * state, and !running cannot be repeated here (the
       * disconnectOk clear above just made it true on the
       * genuine path too). Genuine current failure still
       * paints Failed and rethrows. */
      if (this._gen.stale(gen)) { /* ADV6-1 pick recheck */
        throw connectCancelledError(this.engine);
      }
      engineState.set(this.engine, 'Failed');
      throw e;
    }
    /* Final paint guard: superseded or demoted during the
     * proof — never stamp Connected over it. */
    if (this._gen.stale(gen) || !this.running ||
        [...this._unsettledOps].some(x => x.kind === 'stop') ||
        !['connecting', 'connected']
          .includes(String(engineState.get(this.engine) || '').trim().toLowerCase())) {
      try { await this._arman().disconnect().catch(() => {}); } catch {}
      throw connectCancelledError(this.engine);
    }
    engineState.set(this.engine, 'Connected');
    return r;
  }

  /* ---------- remaining inner-controller delegations ---------- */
  async runTest() { return this._arman().runTest(); }
  async retryNow() { return this._arman().retryNow(); }
  async restartProxy() { return this._arman().restartProxy(); }
  async setSystemProxy(mode) { return this._arman().setSystemProxy(mode); }
  creditLine() { return this._arman().creditLine(); }
  creditData() { return this._arman().creditData(); }
  /* Status polling (arman: core_controller.dart start/refresh,
   * 2 s): the inner controller polls and calls onStatus after
   * each tick — app.js's start/stopMozillaStatusPolling
   * delegate here, so the page has ONE poll, not two. */
  startStatusPolling() { this._arman().startStatusPolling(); }
  stopStatusPolling() { if (this._inner) this._inner.stopStatusPolling(); }
  dispose() { if (this._inner) this._inner.dispose(); }
}

/* ---------- V2Ray traffic accounting poller (UI-S-B2 task 2) ----
 * While v2ray is
 * Connected, poll the core's metrics endpoint
 * http://127.0.0.1:<per-session metrics port>/debug/vars every 5 s — bounded to the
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
  timer: null, last: null, failStreak: 0, failReason: null, metricsDeadNoted: false,
  /* BUILD 2062 (M-8): a dead metrics endpoint used to freeze the
   * session counters silently while the tunnel stayed live — the
   * Home "Session time" kept running but the traffic deltas
   * stopped, with no surfacing. Two consecutive failed probes
   * (the same threshold as the blocked-watcher's persisted-
   * counter fallback) raise onMetricsDead once; the next good
   * sample clears it. Reasons: 'endpoint' (the loopback metrics
   * fetch failed or returned garbage) and 'adopted' (a sing-box
   * session adopted at boot — its per-session clash secret was
   * never set this boot, so there is no key to poll with). */
  noteFailure(reason) {
    this.failStreak = (this.failStreak || 0) + 1;
    this.failReason = reason;
    if (this.failStreak >= 2 && !this.metricsDeadNoted) {
      this.metricsDeadNoted = true;
      try {
        if (typeof window !== 'undefined' && window.EmberControllers && typeof window.EmberControllers.onMetricsDead === 'function') window.EmberControllers.onMetricsDead(true, reason);
      } catch {}
    }
  },
  noteSuccess() {
    this.failStreak = 0;
    if (this.metricsDeadNoted) {
      this.metricsDeadNoted = false;
      try {
        if (typeof window !== 'undefined' && window.EmberControllers && typeof window.EmberControllers.onMetricsDead === 'function') window.EmberControllers.onMetricsDead(false);
      } catch {}
    }
  },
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
  /* BUILD 2062 (M-3): the sing-box clash API snapshot — GET
   * /connections returns one-shot JSON with cumulative
   * downloadTotal/uploadTotal (the mihomo/Clash field names;
   * the Download/Upload spellings are accepted too, in case a
   * build serialises the Go struct names). Same {up, down}
   * shape as parseTotals, so the baseline/delta logic below is
   * shared. */
  parseClashTotals(text) {
    let j = null;
    try { j = JSON.parse(text); } catch { return null; }
    if (!j || typeof j !== 'object') return null;
    const up = Number(j.uploadTotal != null ? j.uploadTotal : j.Upload);
    const down = Number(j.downloadTotal != null ? j.downloadTotal : j.Download);
    if (!Number.isFinite(up) || !Number.isFinite(down)) return null;
    return { up, down };
  },
  async tick() {
    /* BUILD 2062 (M-3): the live core decides the endpoint. The
     * sing-box face stamps the same 'v2ray' word as Xray (its
     * constructor is super('v2ray', ...)), so sync() above cannot
     * tell them apart — the running controller can. sing-box
     * serves no /debug/vars, so a sing-box tick reads its clash
     * API snapshot on 127.0.0.1:49202 with the per-session secret
     * (controllers.singbox.clashSecret, set at connect, cleared
     * on stop). No secret → no clash API was configured for this
     * session → no counters (as before, never invented). A
     * missing clash API in the shipped binary degrades the same
     * way (fetch fails → return), so this never breaks an Xray
     * session.
     * BUILD 2062 FIX (review W-6): a REFUSED clash fetch is a
     * CAPABILITY fact, not a transient fault — nothing listens
     * on 49202, so this binary has no clash API (the
     * with_clash_api build tag is unverified from this VM and
     * the fix does not depend on it). The old code fed every
     * refusal through noteFailure('endpoint'), so after 2 ticks
     * the 'Traffic counters are not updating' alarm stood for
     * the WHOLE session and told the user to reconnect — which
     * can never fix a missing API. A refused fetch now records
     * clashApiAbsent for this session and returns quietly: no
     * counters, no alarm, no failStreak. An HTTP answer (401 /
     * 404) or a garbage body still means the endpoint EXISTS
     * but is unhealthy → noteFailure('endpoint') as before. */
    const sbLive = typeof controllers !== 'undefined' && controllers.singbox && controllers.singbox.running;
    let r = null, totals = null;
    if (sbLive) {
      const secret = controllers.singbox.clashSecret;
      if (!secret) { this.noteFailure('adopted'); return; }
      if (this.clashApiAbsent) return; // probed absent this session — no counters, no alarm
      r = await apiPost('/api/net/fetch-text', { url: 'http://127.0.0.1:49202/connections', headers: { authorization: 'Bearer ' + secret } }).catch(() => null);
      if (!r || !r.ok) {
        if (r && !r.ok && /ECONNREFUSED|fetch failed|refused/i.test(String(r.error || ''))) { this.clashApiAbsent = true; return; }
        this.noteFailure('endpoint'); return;
      }
      totals = this.parseClashTotals(r.text);
    } else {
      /* BUILD 2063 (PattNG low): the session's metrics port is
       * allocated per connect (app.js allocateMetricsPort);
       * 49201 is only the pre-allocation fallback.
       * BUILD 2064 (M-1): an explicit 0 means counters are
       * honestly unavailable this session (custom config
       * without stats/metrics, or accounting off) — stay
       * quiet, never poll a stale port or raise the alarm. */
      if (typeof window !== 'undefined' && window.__emberMetricsPort === 0) return;
      const metricsPort = (typeof window !== 'undefined' && Number(window.__emberMetricsPort)) || 49201;
      r = await apiPost('/api/net/fetch-text', { url: 'http://127.0.0.1:' + metricsPort + '/debug/vars' }).catch(() => null);
      if (!r || !r.ok) { this.noteFailure('endpoint'); return; }
      totals = this.parseTotals(r.text);
    }
    if (!totals) { this.noteFailure('endpoint'); return; }
    this.noteSuccess();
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
      this.clashApiAbsent = false; // a new session re-probes the capability
      this.failStreak = 0; this.failReason = null;
      this.timer = telemetryEvery(() => { this.tick().catch(() => {}); }, 5000);
      this.tick().catch(() => {});
    } else if (!live && this.timer) {
      this.timer.stop(); this.timer = null; this.last = null;
      this.clashApiAbsent = false;
      /* BUILD 2062 (M-8): a disconnect ends the session — a
       * standing dead-metrics note clears with it, never
       * outliving the session it described. */
      this.failStreak = 0;
      if (this.metricsDeadNoted) { this.metricsDeadNoted = false; try { if (typeof window !== 'undefined' && window.EmberControllers && typeof window.EmberControllers.onMetricsDead === 'function') window.EmberControllers.onMetricsDead(false); } catch {} }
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
  /* BUILD 2060 (D-I3): the core is driver-owned — there is
   * NO proc.state to consult (an adopted core reports
   * running:false to proc.state; the old readProcRealState
   * below would call it Idle over a live session). The proof
   * is the driver's status — read WITHOUT ensuring the core
   * (a state read must never start anything) — plus the TUN
   * bridge state in TUN mode. The failure-word and
   * no-session demotions are the old ones, unchanged. */
  let st = null;
  try { st = await moz._statusNow(); } catch { st = null; }
  // D-9d: the re-read includes the dashboard's own session
  // word when the core answers.
  if (st && (st.connect_failure || (st.proxy && st.proxy.wake_error))) {
    return { word: 'Failed', running: false, detail: String(st.connect_failure || st.proxy.wake_error) };
  }
  const proxyMode = captureProxyMode(opts);
  let tunUp = proxyMode; // Proxy mode raises no bridge: the status proof alone decides
  if (!proxyMode) {
    const tun = await svc('tun.state', {}).catch(() => null);
    tunUp = !!tun && String(tun.state || '').toLowerCase() === 'up';
  }
  if (st && mozillaProxyOn(st)) {
    const ev = mozillaSessionEvidence(st);
    if (ev.upstream || ev.sleeping) {
      if (tunUp) return { word: 'Connected', running: true, detail: 'core status answered' };
      return { word: 'Connecting', running: false, detail: 'the core session is up but the TUN bridge is not' };
    }
    /* BUILD 2054 (F2): a Connected re-read must be backed
     * by the core's own session evidence. An answered status
     * naming no upstream — and not merely asleep (a sleeping
     * proxy is a live session at rest) — means there is no
     * session. A TUN that is up with no session is a dead
     * tunnel (the old demotion to Failed); otherwise the
     * proxy is still coming up. */
    if (tunUp) {
      return { word: 'Failed', running: false, detail: 'the Mozilla core reports no live session (it names no upstream server) — the tunnel was up but no session was established' };
    }
    return { word: 'Connecting', running: false, detail: 'the core proxy is on but names no live session yet' };
  }
  if (st) return { word: 'Idle', running: false, detail: 'the core answers but the proxy is off' };
  return { word: 'Idle', running: false };
}
/* BUILD 2067 fix ADV8-1 (adversarial round-8 Medium): the
 * 'v2ray' word has TWO faces — Xray (controllers.v2ray) and
 * sing-box (controllers.singbox) — and the re-read dispatch
 * always read the Xray face. A live sing-box session read
 * back as the idle Xray face: the WS-reconnect re-read
 * demoted Connected to Idle over the live tunnel (observers
 * fired: sysproxy restore, session close) on every socket
 * drop, and the funnel's failure resolution painted the
 * Xray reading over the sing-box session and wrote
 * `running` on the wrong face. The dispatch is face-aware
 * now: BOTH faces are read (the active face first — running,
 * a connect flight, or an unsettled connect/stop op, the
 * app.js v2rayFaceActive predicate), and the merged reading
 * is Connected when EITHER face proves Connected, else
 * Connecting when either reads Connecting, else null
 * (unconfirmed) when either surface did not answer, else
 * Idle — a genuine demotion requires both faces dead. The
 * reading names its owning face (`face`, the controller
 * key) and carries each face's proved-running truth
 * (`faces`) so the funnel writes `running` on the face it
 * belongs to, never on CTRLS[engine] blindly. */
function procFaceActive(c) {
  return !!(c && (c.running || c._connectFlight ||
    (c._unsettledOps && [...c._unsettledOps]
      .some(op => op.kind === 'connect' || op.kind === 'stop'))));
}
async function readV2rayRealState(opts) {
  const entries = [['v2ray', controllers.v2ray], ['singbox', controllers.singbox]]
    .filter(([, c]) => c instanceof ProcEngine);
  if (!entries.length) return null;
  /* Active face(s) first: the reading's detail/attribution
   * then names the session's own face, and a future
   * short-circuit can never read the idle sibling first. */
  const ordered = [...entries.filter(([, c]) => procFaceActive(c)),
    ...entries.filter(([, c]) => !procFaceActive(c))];
  const readings = [];
  for (const [key, c] of ordered) {
    readings.push({ key, rs: await readProcRealState(c, opts) });
  }
  const faces = {};
  for (const [key] of entries) faces[key] = false;
  for (const { key, rs } of readings) {
    if (rs && rs.word === 'Connected') faces[key] = true;
  }
  const pick = word => readings.find(({ rs }) => rs && rs.word === word);
  const connected = pick('Connected');
  if (connected) {
    return { word: 'Connected', running: true, face: connected.key, faces,
      detail: 'the ' + connected.key + ' face proved Connected' };
  }
  const connecting = pick('Connecting');
  if (connecting) {
    return { word: 'Connecting', running: false, face: connecting.key, faces,
      detail: 'the ' + connecting.key + ' face: ' +
        (connecting.rs.detail || 'the process is running but unproven') };
  }
  if (readings.some(({ rs }) => !rs)) return null;
  const active = ordered.find(([, c]) => procFaceActive(c));
  return { word: 'Idle', running: false,
    face: active ? active[0] : 'v2ray', faces,
    detail: 'both V2Ray faces read Idle' };
}
/* The funnel's one re-read entry (app.js resolveFromRealState
 * calls this): dispatch by engine to its §3 surface. */
async function readRealState(engine, opts) {
  const c = controllers[engine];
  if (!c) return null;
  if (engine === 'lantern') return readLanternRealState();
  if (engine === 'mozilla') return readMozillaRealState(opts);
  if (engine === 'v2ray') return readV2rayRealState(opts);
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
      /* BUILD 2060: the Mozilla core is driver-owned — boot
       * adoption reads the driver's status + TUN (its
       * readMozillaRealState), not proc.state: an adopted
       * core reports running:false to proc.state, so
       * proveProcLive below would leave a live session Idle. */
      if (c.engine === 'mozilla') {
        const rs = await readMozillaRealState(o).catch(() => null);
        if (rs && rs.word === 'Connected') {
          c.running = true; engineState.set('mozilla', 'Connected');
        }
        continue;
      }
      if (await proveProcLive(c, o)) {
        c.running = true; engineState.set(c.engine, 'Connected');
        if (Array.isArray(c.faceEngines)) for (const f of c.faceEngines) if (f !== c.engine) engineState.set(f, 'Connected');
      } else {
        /* BUILD 2062 (M-4): proveProcLive returned false. When the
         * proc itself is NOT running, Idle is correct and nothing
         * is recorded. When it IS running, the session is live
         * but unproven — record it so the engine page can say so
         * instead of painting a silent Idle. */
        const st = await svc('proc.state', { name: c.cfg.proc }).catch(() => null);
        if (st && st.running) recordUnprovenAdoption(c.engine, ctrlKeyOf(c), 'the process is running but the tunnel (TUN/SOCKS) did not re-verify at boot');
      }
    } catch {
      /* BUILD 2062 (M-4): a proof step threw (e.g. the SOCKS
       * wait timed out) while the proc runs — the same unproven
       * record, never a silent Idle. The proc.state guard keeps
       * a dead proc's Idle honest (and keeps the Mozilla branch,
       * whose adopted core reports running:false, unrecorded). */
      const st = await svc('proc.state', { name: c.cfg.proc }).catch(() => null);
      if (st && st.running) recordUnprovenAdoption(c.engine, ctrlKeyOf(c), 'the process is running but the tunnel did not re-verify at boot');
    }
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
        // string word, noted into the truthful running accessor
        // (L-3R: through the gen/sequence-guarded read).
        const word = await lantern._statusWord();
        const paint = lanternPaintWord(word);
        if (paint) engineState.set('lantern', paint);
      } catch {
        /* BUILD 2062 (M-4): the daemon is up but its VPN word
         * could not be read — the session may be live; record it
         * instead of a silent Idle. */
        recordUnprovenAdoption('lantern', 'lantern', 'the daemon is running but its VPN state could not be read at boot');
      }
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
          /* ADV8-1 audit sibling: the paint key is the
           * controller's ENGINE word, never its registry key
           * — the sing-box face is registered as 'singbox'
           * but paints 'v2ray', so its core dying mid-session
           * painted a phantom 'singbox' word and left the
           * stale v2ray Connected standing. And the paint is
           * skipped while a SIBLING face of the same word is
           * active (running, connecting, or stopping): that
           * face owns the word — a zombie core's exit must
           * not paint Failed over the live/connecting
           * session. Own `running` clears first, so two
           * near-simultaneous exits still paint on the
           * second handler. */
          const siblingActive = Object.values(controllers).some(other =>
            other && other !== c && other.engine === c.engine && procFaceActive(other));
          if (!siblingActive) {
            const word = (exitCause === 'host-stop' || ev.data.code === 0) ? 'Idle' : 'Failed';
            engineState.set(c.engine, word);
            if (Array.isArray(c.faceEngines)) for (const f of c.faceEngines) if (f !== c.engine) engineState.set(f, word);
          }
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
window.EmberControllers = { controllers, engineState, wireServiceEvents, ENGINE_CFG, isConnectedWord, reconcile, captureProxyMode, exePath, dirPath, feedConfig, waitProcRunning, waitSocksAnswer, waitTunUp, ProcEngine, fetchThroughSocksProof, fetchThroughTunProof, tunProofVerdict, bumpSocksProofGeneration,
  /* BUILD 2062 (M-4): boot adoption left a running engine painted
   * Idle with no explanation — the record + its banner in app.js. */
  unprovenAdoptions, recordUnprovenAdoption, clearUnprovenAdoption,
  /* BUILD 2059 (R-HTTP): the shared HTTP transport + push channel. */
  apiGet, apiPost, apiPut, apiDelete, svc, subscribePush, onWsDrop, isWsOpen, mozillaSignInView, mozillaSignInViewId, __longPollSignInViewResult, openExternalUrl, apiDashboardStream,
  /* BUILD 2049: Item 1 (Mozilla bootstrap predicate), Item 4 (the real-state
   * re-read + the Lantern wire-shape parser). */
  MOZILLA_FRESH_PASS_MARGIN_MS, mozillaPassFreshEnough, mozillaProxyOn, mozillaConfirmedBy, lanternStatusWord, lanternPaintWord, lanternProofVerdict, lanternAdapterStatsUsable, normalizeExitIp, readRealState,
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
