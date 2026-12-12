'use strict';
/* BUILD 2049 — Item 4 (shared machinery + Lantern) stub locks
 * (delta2049-lantern.md). The REAL renderer/controllers.js is
 * loaded under a window stub; the Lantern daemon fake answers
 * GET /vpn/status with the radiance-TRUE bare JSON string.
 * The funnel locks (L-3/L-4/L-5) run the REAL app.js
 * toggleConnect + resolveFromRealState + cancelInFlightConnect,
 * extracted verbatim and eval'd against the real controllers.
 *
 * RED evidence for L-1: against the pre-2049 parser
 * (st.state || st.status on a bare string) this scenario threw
 * "no VPN status" on every poll — the exact 2048 device
 * failure. The fake here returns the true shape, so the lock
 * only passes with the fixed parser.
 * Exit code is the gate: 0 = all green.
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * suite drives the REAL HTTP API server (shared
 * http-stub-host.cjs); svc verbs ride hostCall unchanged, the
 * Lantern data-dir verb is the prepareLanternData dep, and
 * the Mozilla dashboard fake is the mozillaDashboard dep. */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const S = {
  calls: [],
  storeData: {},
  lanWord: 'disconnected',     // the daemon's current VPN word
  lanConnectThrows: false,     // POST /vpn/connect rejects (timeout text)
  lanConnectSetsWord: true,    // POST /vpn/connect flips the word
  lanDisconnectThrows: false,
  lanStatusScript: null,       // optional fn(getCount) -> word
  lanStatusGets: 0,
  procRunning: {},             // proc.state by name
  procStartHang: false,
  fetchOk: true,
};
function svcCalls(m, pred) { return S.calls.filter(c => c[0] === m && (!pred || pred(c[1]))); }
async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.start':
      if (S.procStartHang) return new Promise(res => { S.procStartRelease = () => res({ ok: true }); });
      S.procRunning[params.name] = true;
      return { ok: true };
    case 'proc.state': return { running: !!S.procRunning[params.name] };
    case 'proc.stop':
      S.procRunning[params.name] = false;
      if (S.procStartRelease) { const r = S.procStartRelease; S.procStartRelease = null; r(); }
      return { ok: true };
    case 'tun.state': return { state: 'up' };
    case 'tun.start': return { ok: true };
    case 'tun.stop': return { ok: true };
    case 'lantern.state': return { running: true };
    case 'lantern.start': return { ok: true };
    case 'lantern.stop': return { ok: true };
    case 'lantern.call': {
      const p = params.path;
      if (p === '/vpn/status') {
        S.lanStatusGets++;
        const w = S.lanStatusScript ? S.lanStatusScript(S.lanStatusGets) : S.lanWord;
        return { status: 200, body: JSON.stringify(w) }; // radiance-true: bare JSON string
      }
      if (p === '/vpn/connect') {
        if (S.lanConnectSetsWord) S.lanWord = 'connected';
        if (S.lanConnectThrows) throw new Error('service call timed out: lantern.call');
        return { status: 200, body: '{}' };
      }
      if (p === '/vpn/disconnect') {
        if (S.lanDisconnectThrows) throw new Error('service call timed out: lantern.call');
        S.lanWord = 'disconnected'; S.lanDisconnectedFlag = true;
        return { status: 200, body: '{}' };
      }
      return { status: 200, body: '{}' };
    }
    default: return { ok: true };
  }
}
function resetLan() {
  S.lanWord = 'disconnected'; S.lanDisconnectedFlag = false; S.lanConnectThrows = false; S.lanConnectSetsWord = true;
  S.lanDisconnectThrows = false; S.lanStatusScript = null; S.lanStatusGets = 0;
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: {},
};
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 1 }),
    fetchText: (() => { let traceCalls = 0; return async (opts) => {
      if (!S.fetchOk) return { ok: false, error: 'HTTP 503' };
      const url = String((opts && opts.url) || '');
      if (/cdn-cgi\/trace/.test(url)) {
        traceCalls++;
        return { ok: true, text: 'ip=' + (traceCalls % 2 ? '198.51.100.10' : '203.0.113.20') + '\n' };
      }
      return { ok: true, text: 'x' };
    }; })(), /* H-6 trace-aware */
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10821' }),
    mozillaDashboard: async () => ({ status: 200, json: { state: { phase: 'off' } }, text: '' }),
    storeGet: async (k) => (k in S.storeData ? S.storeData[k] : null),
    storeSet: async (k, v) => { S.storeData[k] = v; },
  });
}
let EC = null;
const word = e => EC.engineState.get(e);
function newLantern() {
  const lan = new EC.controllers.lantern.constructor();
  lan.pollPauseMs = 20;
  return lan;
}

/* ---------- funnel harness: the REAL app.js functions ---------- */
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
function extractFn(src, marker) {
  const a = src.indexOf(marker);
  if (a < 0) throw new Error('extract: marker not found: ' + marker);
  let depth = 0, end = -1;
  for (let i = src.indexOf('{', a); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) throw new Error('extract: no end for ' + marker);
  return src.slice(a, end);
}
const funnelSrc = [
  /* BUILD 2067 ADV2-1: funnel attempt-token state + helpers */
  extractFn(appSrc, 'function wordOfFace'),
  'let toggleAttemptSeq = {};',
  extractFn(appSrc, 'function claimToggleAttempt'),
  extractFn(appSrc, 'function toggleAttemptCurrent'),
  extractFn(appSrc, 'function paintCancelledIdle'),
  extractFn(appSrc, 'async function resolveFromRealState'),
  extractFn(appSrc, 'async function cancelInFlightConnect'),
  extractFn(appSrc, 'async function toggleConnect'),
  extractFn(appSrc, 'function userFacingFailureText'),
].join('\n');
const notices = { notes: [], errors: [], dialogs: [] };

(async () => {
  await startHost();
  eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
  EC = global.window.EmberControllers;
  ok(!!EC && typeof EC.lanternStatusWord === 'function' && typeof EC.readRealState === 'function',
    'harness: controllers load; lanternStatusWord + readRealState exported');
  ok(EC.lanternStatusWord('connected') === 'connected' &&
     EC.lanternPaintWord(EC.lanternStatusWord('"connected"')) === '' &&
     EC.lanternStatusWord({ state: 'Connected' }) === 'connected',
    'parser unit: a bare string passes through as the word; a still-quoted string paints nothing (call() owns the JSON decode); the object form still reads state');

  /* ================= L-1: bare-string "connected" through the REAL parser ================= */
  resetLan();
  const lan1 = newLantern();
  await lan1.connect();
  ok(word('lantern') === 'Connected' && lan1.running === true,
    'L-1: GET /vpn/status answering the bare string "connected" resolves Connected (RED on the pre-2049 parser)');
  resetLan(); S.lanConnectSetsWord = false; // connect POST accepted, daemon never comes up
  const lan1b = newLantern(); lan1b.connectBudgetMs = 500;
  let err1b = null;
  try { await lan1b.connect(); } catch (e) { err1b = e; }
  ok(!!err1b && word('lantern') === 'Failed' && lan1b.running === false,
    'L-1b: a daemon stuck at "disconnected" never paints Connected — budget expiry fails honestly');

  /* ================= L-2: slow connects at ~20 s and ~200 s resolve Connected ================= */
  for (const [label, polls] of [['~20 s', 14], ['~200 s', 134]]) {
    resetLan();
    // pollPauseMs=20 in the fixture; at the production 1.5 s
    // cadence these counts are ≈20 s and ≈200 s of 'connecting'.
    S.lanStatusScript = n => (n <= polls ? 'connecting' : 'connected');
    const lan = newLantern();
    await lan.connect();
    ok(word('lantern') === 'Connected' && lan.running === true,
      'L-2: a connect that takes ' + label + ' of daemon-side work still resolves Connected (no 15 s cliff)');
    S.lanStatusScript = null;
  }

  /* ================= L-6: failed disconnect stays Connected ================= */
  resetLan();
  const lan6 = newLantern();
  await lan6.connect();
  S.lanDisconnectThrows = true; S.lanWord = 'connected'; // disconnect call dies; daemon still connected
  lan6.disconnectBudgetMs = 400;
  let err6 = null;
  try { await lan6.disconnect(); } catch (e) { err6 = e; }
  ok(!!err6 && /still connected/.test(err6.message) && word('lantern') === 'Connected' && lan6.running === true,
    'L-6: a disconnect the daemon does not honour keeps Connected (+ the surfaced failure), never Failed-over-live',
    (err6 && err6.message) + ' word=' + word('lantern'));

  /* ================= funnel: L-3 / L-4 / L-5 ================= */
  const CTRLS = EC.controllers;
  const engineState = EC.engineState;
  const store = { profiles: [] };
  const ENGINE_LABEL = { lantern: 'Lantern' };
  const engineLabel = e => ENGINE_LABEL[e] || e;
  const isConnectedWord = EC.isConnectedWord;
  const isInFlightWord = w => /connecting|starting|registering|stopping|disconnecting/i.test(String(w || ''));
  const shellLog = () => {};
  const showSvcNote = t => notices.notes.push(String(t));
  const showSvcError = e => notices.errors.push(String((e && e.message) || e));
  const showEmergencyAlternatives = (engine, err) => notices.dialogs.push(String((err && err.message) || err));
  const refreshRailStates = () => {}; const refreshConnectBar = () => {};
  const selectedProfileFor = () => ({ id: 'p1', configPath: 'C:\\fixture.json', configText: '{}' });
  const connectedProfileFor = selectedProfileFor; // ADV11-1
  let v2rayAttemptProfile = null;
  const clearV2rayAttemptProfile = (t) => { if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null; };
  const selectedLanternServerId = () => null;
  const settingGet = () => undefined;
  const EP = { buildXrayConfig: async () => '' };
  const BYEDPI = { stopForHop: async () => {} };
  const trafficProfilesForSession = () => [];
  const startTrafficSession = async () => {}; const endTrafficSession = async () => {};
  /* BUILD 2055 (WS3): toggleConnect's kill-switch hook is a
   * side-effecting leaf like endTrafficSession — stubbed here;
   * the real driver is locked by repair2055-killswitch. (Its
   * absence threw ReferenceError inside the funnel and a
   * settled disconnect surfaced as "disconnect failed" —
   * L-3 caught it.) */
  const killSwitchUserDisconnected = async () => {};
  let v2rayHopActive = false;
  /* BUILD 2062 FIX (appearance/H-4): the funnel reads/writes the
   * auto-reconnect state (userStoppedEngine set on deliberate
   * disconnect/cancel, autoReconnectState timer cleared on
   * connect) — the declarations live outside the extracted funnel
   * chunk, so the harness owns them here. */
  let autoReconnectState = { timer: null, attempts: 0, engine: null };
  let autoReconnectWasLive = {};
  let userStoppedEngine = {};
  eval(funnelSrc + '\n;global.__funnel = { toggleConnect, resolveFromRealState, cancelInFlightConnect, userFacingFailureText };');
  const toggleConnect = global.__funnel.toggleConnect;

  /* ---------- L-3: connect call times out, the tunnel is live → Connected, no dialog ---------- */
  resetLan(); notices.dialogs = []; notices.errors = [];
  CTRLS.lantern.pollPauseMs = 20; CTRLS.lantern.connectBudgetMs = 0; CTRLS.lantern.disconnectBudgetMs = 0;
  S.lanConnectThrows = true; // the POST rejects with timeout text; the daemon connects anyway
  engineState.set('lantern', 'Idle');
  await toggleConnect('lantern');
  ok(word('lantern') === 'Connected' && notices.dialogs.length === 0 && notices.errors.length === 0,
    'L-3: a timed-out lantern.call with a live tunnel resolves Connected — no failure dialog, no sticky error',
    'word=' + word('lantern') + ' dialogs=' + JSON.stringify(notices.dialogs) + ' errors=' + JSON.stringify(notices.errors));
  await CTRLS.lantern.disconnect();

  /* ---------- L-3b: the connect itself rejects (budget), the re-read finds the tunnel ---------- */
  resetLan(); notices.dialogs = []; notices.errors = [];
  CTRLS.lantern.connectBudgetMs = 400;
  S.lanStatusScript = n => (n <= 9 ? 'connecting' : 'connected'); // comes up just after the poll budget dies
  engineState.set('lantern', 'Idle');
  await toggleConnect('lantern');
  ok(word('lantern') === 'Connected' && notices.dialogs.length === 0,
    'L-3b: connect rejection → resolveFromRealState re-reads "connected" → Connected painted, dialog suppressed',
    'word=' + word('lantern') + ' dialogs=' + JSON.stringify(notices.dialogs));
  CTRLS.lantern.connectBudgetMs = 0; S.lanStatusScript = null;
  await CTRLS.lantern.disconnect();

  /* ---------- L-4: second tap during Connecting = deliberate cancel ---------- */
  resetLan(); notices.dialogs = []; notices.errors = [];
  S.calls = [];
  S.lanStatusScript = () => (S.lanDisconnectedFlag ? 'disconnected' : 'connecting'); // the daemon never finishes on its own
  CTRLS.lantern.connectBudgetMs = 60000;
  engineState.set('lantern', 'Idle');
  const p1 = toggleConnect('lantern');
  await sleep(80);
  await toggleConnect('lantern'); // the deliberate cancel
  await p1.catch(() => {});
  const lanConnects = svcCalls('lantern.call', c => c.path === '/vpn/connect').length;
  const lanDisconnects = svcCalls('lantern.call', c => c.path === '/vpn/disconnect').length;
  ok(lanConnects === 1 && lanDisconnects === 1 && word('lantern') === 'Idle' &&
     notices.dialogs.length === 0 && notices.errors.length === 0,
    'L-4: tap during Connecting cancels — one connect POST, one disconnect POST, word Idle, no dialog',
    'connects=' + lanConnects + ' disconnects=' + lanDisconnects + ' word=' + word('lantern'));
  CTRLS.lantern.connectBudgetMs = 0; S.lanStatusScript = null;

  /* ---------- L-5: double-tap = exactly one connect POST (single-flight) ---------- */
  resetLan(); notices.dialogs = []; notices.errors = [];
  S.calls = [];
  engineState.set('lantern', 'Idle');
  const q1 = toggleConnect('lantern');
  const q2 = toggleConnect('lantern');
  await Promise.allSettled([q1, q2]);
  const lanConnects5 = svcCalls('lantern.call', c => c.path === '/vpn/connect').length;
  ok(lanConnects5 <= 1 && notices.dialogs.length === 0 && word('lantern') === 'Idle',
    'L-5: a same-tick double-tap dials AT MOST once (the second tap is the D-3 cancel, never a second dial) and settles Idle',
    'connects=' + lanConnects5 + ' word=' + word('lantern'));
  await CTRLS.lantern.disconnect().catch(() => {});

  /* ================= P-1: ProcEngine re-read + cancel ================= */
  S.procRunning = { xray: true }; S.fetchOk = true;
  const rr1 = await EC.readRealState('v2ray', { sessionEngine: 'v2ray' });
  ok(!!rr1 && rr1.connected === undefined && rr1.running === true && rr1.word === 'Connected',
    'P-1: readRealState(v2ray) with the proc up + proofs passing resolves Connected', JSON.stringify(rr1));
  S.procStartHang = true; S.procRunning = {};
  const v2 = CTRLS.v2ray;
  const pStart = v2.start([], null, { proxyMode: true });
  await sleep(60);
  await v2.stop();
  let pErr = null;
  try { await pStart; } catch (e) { pErr = e; }
  ok(!!pErr && pErr.cancelled === true && word('v2ray') === 'Idle',
    'P-1b: stop() during a hung proc.start settles the connect as cancelled → Idle (when the start unwinds)',
    (pErr && pErr.message) + ' word=' + word('v2ray'));
  S.procStartHang = false;

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
