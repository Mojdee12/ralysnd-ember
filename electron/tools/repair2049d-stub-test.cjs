'use strict';
/* BUILD 2049 — Item 4 (shared machinery + Lantern) stub locks
 * (delta2049-lantern.md). The REAL renderer/controllers.js is
 * loaded under a window stub; the Lantern daemon fake answers
 * GET /vpn/status with the radiance-TRUE bare JSON string.
 * The funnel locks (L-3/L-4/L-5, O-1) run the REAL app.js
 * toggleConnect + resolveFromRealState + cancelInFlightConnect,
 * extracted verbatim and eval'd against the real controllers.
 *
 * RED evidence for L-1: against the pre-2049 parser
 * (st.state || st.status on a bare string) this scenario threw
 * "no VPN status" on every poll — the exact 2048 device
 * failure. The fake here returns the true shape, so the lock
 * only passes with the fixed parser.
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const path = require('path');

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
  wgRunning: false,
  ovpnState: { state: 'disconnected', connected: false },
  urState: 'idle',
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
    case 'wg.state': return { running: S.wgRunning, state: S.wgRunning ? 'running' : 'stopped' };
    case 'wg.start': S.wgRunning = true; return { ok: true };
    case 'wg.stop': S.wgRunning = false; return { ok: true };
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
    case 'ovpn.start': S.ovpnState = { state: 'connecting', connected: false }; return { ok: true };
    case 'ovpn.state': return { ...S.ovpnState };
    case 'ovpn.stop': S.ovpnState = { state: 'disconnected', connected: false }; return { ok: true };
    case 'ur.status': return { available: true, connected: S.urState === 'connected', state: S.urState };
    case 'ur.connect': S.urState = 'connecting'; return { available: true, connected: false, state: 'connecting' };
    case 'ur.disconnect': S.urState = 'idle'; return { available: true, connected: false, state: 'idle' };
    case 'warp.register': throw new Error('service call timed out: warp.register');
    case 'warp.profile': return { privateKey: 'PK', addressV4: '172.16.0.2', peerPublicKey: 'PP', endpoint: '162.159.192.1:2408' };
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
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async k => (k in S.storeData ? S.storeData[k] : null), set: async (k, v) => { S.storeData[k] = v; } },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 1 }),
    fetchText: async () => (S.fetchOk ? { ok: true, text: 'x' } : { ok: false, error: 'HTTP 503' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10821' }),
    stagePsiphon: async () => ({ ok: true, dataDir: 'C:\\ud\\psiphon', configPath: 'C:\\ud\\psiphon\\psiphon.config', serverListPath: 'C:\\ud\\psiphon\\server_entries.txt' }),
    aetherIdentityExists: async () => true,
    httpLocal: async () => ({ status: 200, json: { state: { phase: 'off' } }, text: '' }),
    onEvent: () => {},
  },
};
eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
const EC = global.window.EmberControllers;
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
  extractFn(appSrc, 'async function resolveFromRealState'),
  extractFn(appSrc, 'async function cancelInFlightConnect'),
  extractFn(appSrc, 'async function toggleConnect'),
  extractFn(appSrc, 'function userFacingFailureText'),
].join('\n');
const notices = { notes: [], errors: [], dialogs: [] };

(async () => {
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

  /* ================= funnel: L-3 / L-4 / L-5 / O-1 ================= */
  const CTRLS = EC.controllers;
  const engineState = EC.engineState;
  const store = { profiles: [] };
  const ENGINE_LABEL = { lantern: 'Lantern', openvpn: 'OpenVPN' };
  const engineLabel = e => ENGINE_LABEL[e] || e;
  const isConnectedWord = EC.isConnectedWord;
  const isInFlightWord = w => /connecting|starting|registering|stopping|disconnecting/i.test(String(w || ''));
  const shellLog = () => {};
  const showSvcNote = t => notices.notes.push(String(t));
  const showSvcError = e => notices.errors.push(String((e && e.message) || e));
  const showEmergencyAlternatives = (engine, err) => notices.dialogs.push(String((err && err.message) || err));
  const refreshRailStates = () => {}; const refreshConnectBar = () => {};
  const selectedProfileFor = () => ({ id: 'p1', configPath: 'C:\\fixture.ovpn', configText: 'client\n' });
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
   * settled OpenVPN disconnect surfaced as "disconnect
   * failed" — O-1b caught it.) */
  const killSwitchUserDisconnected = async () => {};
  let v2rayHopActive = false;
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

  /* ---------- O-1: anti-2046 OpenVPN lock — cancel only while Connecting ---------- */
  notices.dialogs = []; notices.errors = [];
  S.calls = [];
  S.ovpnState = { state: 'connecting', connected: false };
  CTRLS.openvpn.stateBudgetMs = 60000; CTRLS.openvpn.statePollMs = 20;
  engineState.set('openvpn', 'Idle');
  const o1 = toggleConnect('openvpn');
  await sleep(80);
  await toggleConnect('openvpn'); // deliberate cancel during Connecting
  await o1.catch(() => {});
  ok(svcCalls('ovpn.stop').length === 1 && word('openvpn') === 'Idle' && notices.dialogs.length === 0,
    'O-1: second tap during Connecting cancels the in-flight OpenVPN connect (one ovpn.stop, Idle, no dialog)',
    'stops=' + svcCalls('ovpn.stop').length + ' word=' + word('openvpn'));
  // A SETTLED, proven session: the next tap is its normal disconnect.
  S.ovpnState = { state: 'connected', connected: true };
  engineState.set('openvpn', 'Connected');
  CTRLS.openvpn.running = true;
  await toggleConnect('openvpn');
  ok(word('openvpn') === 'Idle' && notices.dialogs.length === 0 && notices.errors.length === 0,
    'O-1b: a settled Connected session second-tap is the ordinary disconnect — never misread as a cancel of a live proof');
  CTRLS.openvpn.stateBudgetMs = 0; CTRLS.openvpn.statePollMs = 0;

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

  /* ================= W-1: WG re-read + warp.register timeout re-read ================= */
  S.wgRunning = true; S.fetchOk = true;
  const rr2 = await EC.readRealState('wireguard');
  ok(!!rr2 && rr2.running === true && rr2.word === 'Connected',
    'W-1: readRealState(wireguard) — wg.state running + fetch proof = Connected', JSON.stringify(rr2));
  const wp = new CTRLS.warp.constructor();
  const reg = await wp.register(false);
  ok(!!reg.profile && reg.profile.privateKey === 'PK' && reg.source === null,
    'W-1b: a warp.register TIMEOUT re-reads warp.profile and proceeds with the stored identity (D-9a)',
    JSON.stringify(reg));

  /* ================= S-1: Psiphon ladder cancel + single-flight ================= */
  S.calls = []; S.procRunning = {};
  const psi = CTRLS.psiphon;
  const psiP = psi.start(undefined, undefined, { proxyMode: true });
  await sleep(120);
  const spawnsBefore = svcCalls('proc.start', c => c.name === 'psiphon').length;
  await psi.stop();
  await psiP.catch(() => {});
  await sleep(60);
  const spawnsAfter = svcCalls('proc.start', c => c.name === 'psiphon').length;
  ok(spawnsBefore === 1 && spawnsAfter === 1 && word('psiphon') === 'Idle',
    'S-1: stop() during the Psiphon ladder cancels it — no further rung spawns, word Idle',
    'spawns=' + spawnsBefore + '→' + spawnsAfter + ' word=' + word('psiphon'));
  const f1 = psi.start(undefined, undefined, { proxyMode: true });
  const f2 = psi.start(undefined, undefined, { proxyMode: true });
  ok(f1 === f2, 'S-1b: a double start() joins the same ladder flight (D-8 single-flight)');
  await psi.stop(); await f1.catch(() => {});

  /* ================= E-1: EmberWarp cancel during the stage wait ================= */
  S.calls = [];
  const ew = CTRLS.emberwarp;
  ew.aetherStageBudgetMs = 60000;
  const ewP = ew.start([], null, { proxyMode: true });
  await sleep(150);
  await ew.stop();
  let ewErr = null;
  try { await ewP; } catch (e) { ewErr = e; }
  ok(!!ewErr && ewErr.cancelled === true && word('emberwarp') === 'Idle',
    'E-1: stop() during waitAetherStage settles cancelled → Idle', (ewErr && ewErr.message) + ' word=' + word('emberwarp'));
  ew.onOutput('socks5 listening on 127.0.0.1:20810');
  await sleep(60);
  ok(word('emberwarp') === 'Idle',
    'E-1b: a late stage line after the cancel does NOT stamp Connected');
  ew.aetherStageBudgetMs = 0;
  const g1 = ew.start([], null, { proxyMode: true });
  const g2 = ew.start([], null, { proxyMode: true });
  ok(g1 === g2, 'E-1c: a double start() on the warp face joins one flight (D-8)');
  await ew.stop(); await g1.catch(() => {});

  /* ================= U-1: UR status machine — connecting→connected; disconnect wins ================= */
  S.urState = 'idle';
  const ur = EC.ur;
  const c1 = await ur.connect('urn_KEY', 'DE');
  ok(c1.state === 'connecting', 'U-1: ur.connect returns the connecting word at once (async contract)');
  S.urState = 'connected';
  const st1 = await ur.status();
  ok(st1.state === 'connected' && st1.connected === true, 'U-1: ur.status resolves the outcome to connected');
  S.urState = 'connecting';
  const d1 = await ur.disconnect();
  ok(d1.state === 'idle' && (await ur.status()).state === 'idle',
    'U-1: ur.disconnect during connecting wins — the machine settles idle');

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
