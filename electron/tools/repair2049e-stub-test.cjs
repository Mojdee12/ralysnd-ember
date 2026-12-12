'use strict';
/* BUILD 2049 — FIX ROUND WS-C stub locks (2049 adversarial
 * review: B-1, H-4, H-5, H-6, M-3, M-4 + the three Lows).
 * The REAL renderer/controllers.js
 * is loaded under a window stub; the app.js locks (H-4/H-6/M-4)
 * extract the REAL functions from renderer/app.js and eval
 * them against the real controllers, repair2049d-style; the
 *
 * Every lock here was RED against the pre-WS-C tree:
 *  B-1  prepareIfNeeded never called ensureCoreRunning — a
 *       stopped core failed every donor/relay prepare.
 *  H-4  paintMozillaBootstrapCard rebuilt the relay inputs
 *       empty on every 2 s poll repaint (value + focus lost).
 *  H-5  readRealState had no session-owner keying — a sibling
 *       face's live xray session resolved Connected for the
 *       tapped face.
 *  H-6  the V2Ray donor rode toggleConnect's funnel (failure
 *       swallowed into a dialog, handoff burned its 60 s wait;
 *       the sing-box face was never the object waited/stopped).
 *  M-3  Lantern connect awaited the /vpn/connect POST under
 *       main's 90 s cap before its status poll could start.
 *  M-4  a funnel re-read of Connecting opened the "did not
 *       connect" dialog over a still-connecting engine.
 *  Lows single-flight flights survived stop(); Lantern
 *       status() never refreshed the cached _vpnWord; a manual
 *       Prepare with donor 'off' + a stale pass claimed success.
 * Exit code is the gate: 0 = all green.
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * suite drives the REAL HTTP API server (shared
 * http-stub-host.cjs); svc verbs ride hostCall unchanged and
 * the scripted core is the mozillaDashboard dep. */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const electronDir = path.join(__dirname, '..');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

const S = {
  calls: [], order: [], storeData: {},
  procRunning: {}, procStateFn: null, procStartHangFor: null, procStartRelease: null, procStartErrorFor: null,
  passExp: 0, prepareBodies: [],
  lanWord: 'disconnected', lanStatusScript: null, lanStatusGets: 0, lanConnectDelayMs: 0,
  hopStarts: 0, hopStops: 0, endTrafficCalls: 0,
};
function svcCalls(m, name) { return S.calls.filter(c => c[0] === m && (name === undefined || (c[1] && c[1].name === name))); }
function lanCalls(p) { return S.calls.filter(c => c[0] === 'lantern.call' && c[1] && c[1].path === p); }

async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.start': {
      if (S.procStartErrorFor && params.name === S.procStartErrorFor) throw new Error(params.name + ' spawn refused (fixture)');
      if (S.procStartHangFor && params.name === S.procStartHangFor) {
        return new Promise(res => { S.procStartRelease = () => res({ ok: true }); });
      }
      S.procRunning[params.name] = true;
      if (params.name === 'mozilla') S.order.push('proc.start:mozilla');
      return { ok: true };
    }
    case 'proc.state': {
      if (S.procStateFn) { const r = S.procStateFn(params.name); if (r) return r; }
      return { running: !!S.procRunning[params.name] };
    }
    case 'proc.stop':
      S.procRunning[params.name] = false;
      if (S.procStartRelease) { const r = S.procStartRelease; S.procStartRelease = null; r(); }
      return { ok: true };
    case 'proc.close-stdin': return { ok: true };
    case 'tun.state': return { state: 'up' };
    case 'tun.start': return { ok: true };
    case 'tun.stop': return { ok: true };
    case 'lantern.state': return { running: true };
    case 'lantern.start': return { ok: true };
    case 'lantern.call': {
      const p = params.path;
      if (p === '/vpn/status') {
        S.lanStatusGets++;
        const w = S.lanStatusScript ? S.lanStatusScript(S.lanStatusGets) : S.lanWord;
        return { status: 200, body: JSON.stringify(w) };
      }
      if (p === '/vpn/connect') {
        if (S.lanConnectDelayMs) { await sleep(S.lanConnectDelayMs); return { status: 200, body: '{}' }; }
        return { status: 200, body: '{}' };
      }
      if (p === '/vpn/disconnect') { S.lanWord = 'disconnected'; return { status: 200, body: '{}' }; }
      return { status: 200, body: '{}' };
    }
    default: return { ok: true };
  }
}
/* The Mozilla dashboard fake: like the review's repro, a
 * stopped core answers the status-0 shape main returns. */
async function httpLocal(method, p, body) {
  if (!S.procRunning['mozilla']) return { status: 0, json: null, text: '' };
  if (p === '/api/status') return { status: 200, json: { pass_expires_at: S.passExp }, text: '' };
  if (p === '/api/bootstrap/prepare') {
    S.order.push('prepare'); S.prepareBodies.push(body);
    S.passExp = nowSec() + 3600;
    return { status: 200, json: { ok: true }, text: '' };
  }
  if (p === '/api/bootstrap/relay') return { status: 200, json: { ok: true }, text: '' };
  return { status: 200, json: {}, text: '' };
}
function speedTestFake(opts) {
  const url = String((opts && opts.url) || '');
  if (/generate_204/.test(url)) return { ok: true, status: 204, bytes: 0, ms: 1 };
  if (/__down\?bytes=/.test(url)) return { ok: true, status: 200, bytes: 65536, ms: 1 };
  if (url.includes('/post')) return { ok: true, status: 200, bytes: 10, ms: 1, text: String((opts && opts.body) || '') };
  if (/cdn-cgi\/trace/.test(url)) return { ok: true, status: 200, bytes: 60, ms: 1, text: 'fl=1\nwarp=on\n' };
  return { ok: true, bytes: 1000, ms: 5 };
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { mozillaBootstrap: 'relay' },
};
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async opts => speedTestFake(opts),
    fetchText: (() => { let traceCalls = 0; return async (opts) => {
      const url = String((opts && opts.url) || '');
      if (/cdn-cgi\/trace/.test(url)) {
        traceCalls++;
        return { ok: true, text: 'ip=' + (traceCalls % 2 ? '198.51.100.10' : '203.0.113.20') + '\n' };
      }
      return { ok: true, text: 'x' };
    }; })(), /* H-6 trace-aware: baseline IP != exit IP */
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10821' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    mozillaDashboard: async (opts) => httpLocal(opts.method, opts.path, opts.body),
    /* BUILD 2060 (B-1): ensure-core is the HOST's job now —
     * the stub host's default claims a live core without
     * starting one, so a stopped core would answer status 0
     * to every call. This override emulates main.js: a
     * stopped core is STARTED (proc.start:mozilla in the
     * order log) before the prepare runs. */
    mozillaEnsureCore: async () => {
      if (!S.procRunning['mozilla']) { S.procRunning['mozilla'] = true; S.order.push('proc.start:mozilla'); }
      return { ok: true, base: 'http://127.0.0.1:10821', owned: true };
    },
    storeGet: async k => (k in S.storeData ? S.storeData[k] : null),
    storeSet: async (k, v) => { S.storeData[k] = v; },
  });
}
let EC = null;
const word = e => EC.engineState.get(e);
let moz = null;

function resetSvc() {
  S.calls = []; S.order = []; S.procStateFn = null; S.procStartHangFor = null;
  S.procStartErrorFor = null;
  S.lanStatusScript = null; S.lanStatusGets = 0; S.lanConnectDelayMs = 0; S.lanWord = 'disconnected';
}

/* ---------- app.js extraction (H-4 / H-6 / M-4) ---------- */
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

(async () => {
  await startHost();
/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
  eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
  EC = global.window.EmberControllers;
  moz = EC.controllers.mozilla;
  moz.donorPollMs = 40;
  ok(!!EC && !!moz, 'harness: controllers load under the stub');

  /* ================= B-1: prepare with a STOPPED core starts it ================= */
  resetSvc();
  S.procRunning['mozilla'] = false;               // the owner's 2048 state: core stopped
  S.passExp = nowSec() - 10;                      // stale pass
  global.window.__emberSettings = { mozillaBootstrap: 'relay' };
  const vB1 = await moz.prepareIfNeeded();
  ok(vB1.verdict === 'proceed' &&
     S.order.indexOf('proc.start:mozilla') >= 0 &&
     S.order.indexOf('proc.start:mozilla') < S.order.indexOf('prepare'),
    'B-1: relay prepare with a stopped core STARTS the core first, then proceeds',
    'verdict=' + JSON.stringify(vB1) + ' order=' + JSON.stringify(S.order));

  /* B-1 (donor form): the Settings Prepare row shape — force:true,
   * a v2ray donor, core stopped again. */
  resetSvc();
  S.procRunning['mozilla'] = false;
  S.passExp = nowSec() - 10;
  global.window.__emberSettings = { mozillaBootstrap: 'v2ray' };
  const fakeDonor = {
    engine: 'v2ray', running: false,
    async start() { this.running = true; },
    async stop() { this.running = false; },
  };
  const realV2ray = EC.controllers.v2ray;
  EC.controllers.v2ray = fakeDonor;
  /* Production wires moz.donorStartHook in app.js
   * (wireMozillaDonorHooks) — without it _startDonor throws
   * 'no donor start hook' for a stopped v2ray donor. The
   * fixture never wired it (stale since before the cut,
   * verified against HEAD); mirror the production hook here. */
  moz.donorStartHook = async (d) => { const c = EC.controllers[d]; await c.start(); return c; };
  const vB1b = await moz.prepareIfNeeded({ force: true });
  moz.donorStartHook = null;
  EC.controllers.v2ray = realV2ray;
  ok(vB1b.verdict === 'proceed' && S.order.includes('proc.start:mozilla'),
    'B-1b: force Prepare (Settings row) with a stopped core starts it and proceeds', JSON.stringify(vB1b));

  /* ================= Low-3: manual Prepare, donor 'off', stale pass = honest ================= */
  resetSvc();
  S.passExp = nowSec() - 10;
  global.window.__emberSettings = { mozillaBootstrap: 'off' };
  const vL3 = await moz.prepareIfNeeded({ force: true });
  ok(vL3.verdict === 'failed' && /donor/i.test(vL3.message || ''),
    'Low-3: manual Prepare with donor off and no fresh pass FAILS honestly (names the donor choice), never a false "prepared"',
    JSON.stringify(vL3));
  S.passExp = nowSec() + 3600;
  const vL3b = await moz.prepareIfNeeded({ force: true });
  ok(vL3b.verdict === 'proceed', 'Low-3b: manual Prepare with donor off but a FRESH pass proceeds (the pass is already fresh)');
  const vL3c = await moz.prepareIfNeeded();
  ok(vL3c.verdict === 'proceed', 'Low-3c: the connect gate with donor off still proceeds without a handoff');

  /* ================= H-5: the re-read keys proof to the session owner ================= */
  resetSvc();
  S.procRunning['xray'] = true;
  EC.controllers.v2ray.running = true;            // a live V2RAY session owns the shared xray proc
  const rsV = await EC.readRealState('v2ray', { sessionEngine: 'v2ray' });
  ok(!!rsV && rsV.running === true && rsV.word === 'Connected',
    'H-5b: the owning face\'s own re-read still resolves Connected', JSON.stringify(rsV));
  EC.controllers.v2ray.running = false;

  /* ================= M-3: Lantern connect polls immediately ================= */
  resetSvc();
  const lanM3 = new EC.controllers.lantern.constructor();
  lanM3.pollPauseMs = 20; lanM3.connectBudgetMs = 8000;
  S.lanConnectDelayMs = 3000;                     // the POST answers at (compressed) 120 s scale
  S.lanStatusScript = n => (n <= 8 ? 'connecting' : 'connected'); // status turns connected early
  const tM3 = Date.now();
  await lanM3.connect();
  const elapsedM3 = Date.now() - tM3;
  ok(word('lantern') === 'Connected' && elapsedM3 < 2500,
    'M-3: connect resolves from the status poll at "connected" — the slow /vpn/connect POST never gates the poll',
    'elapsed=' + elapsedM3 + 'ms word=' + word('lantern'));
  S.lanStatusScript = null; S.lanConnectDelayMs = 0;

  /* ================= Low: Lantern status() refreshes the cached word ================= */
  resetSvc();
  const lanLow = new EC.controllers.lantern.constructor();
  S.lanWord = 'connected';
  await lanLow.status();
  ok(lanLow.vpnWord === 'connected' && lanLow.running === true,
    'Low-Lantern: a page status() read refreshes the controller\'s cached _vpnWord (running follows the daemon word)',
    'vpnWord=' + lanLow.vpnWord);

  /* ================= Lows: stop() clears the single-flight entries ================= */
  resetSvc();
  S.procStartHangFor = 'xray';
  const v2Low = EC.controllers.v2ray;
  const f1 = v2Low.start([], null, { proxyMode: true });
  await sleep(40);
  const flightDuring = v2Low._connectFlight;
  await v2Low.stop();
  const f2 = v2Low.start([], null, { proxyMode: true });
  ok(!!flightDuring && flightDuring === f1 && v2Low._connectFlight === f2 && f2 !== f1,
    'Low-flight: ProcEngine.stop() clears the connect flight — the next tap starts a NEW attempt, never joins the cancelled one');
  S.procStartHangFor = null;
  await v2Low.stop(); await Promise.allSettled([f1, f2]);

  resetSvc();
  const lanLow2 = new EC.controllers.lantern.constructor();
  lanLow2.pollPauseMs = 20; lanLow2.connectBudgetMs = 60000;
  S.lanWord = 'connecting';
  const pLan = lanLow2.connect();
  await sleep(40);
  await lanLow2.disconnect();
  ok(lanLow2._connectFlight === null,
    'Low-flight: LanternEngine.disconnect() clears the connect flight (a stop during the flight frees the next tap)');
  await pLan.catch(() => {});

  /* ================= H-6: the V2Ray donor starts the FACE directly ================= */
  let donorHooks = null;
  try {
    const donorSrc = [
      /* BUILD 2062 FIX (M-3/B-2): the donor face now builds its
       * proof opts (v2rayProofOpts) and, on the sing-box branch, a
       * fresh per-session clash secret (newClashSecret) — both
       * live outside the donor chunk, so pull them verbatim too
       * (H-6b/H-6c died with "Bootstrap via v2ray failed" without
       * them). */
      extractFn(appSrc, 'function perAppOpts'),
      extractFn(appSrc, 'function perAppShellDirect'),
      extractFn(appSrc, 'function customRulesList'),
      extractFn(appSrc, 'function poolProfilesForConnect'),
      extractFn(appSrc, 'function chainProfileForConnect'),
      extractFn(appSrc, 'function allocateMetricsPort'),
      extractFn(appSrc, 'function noteMetricsPortConnected'),
      extractFn(appSrc, 'function xrayConnectOpts'),
      extractFn(appSrc, 'function singboxConnectOpts'),
      /* BUILD 2064 (M-1): startV2rayDonorFace now routes custom
       * profiles through customConnectPlan (named refusals before
       * anything starts) and notes the connect via
       * noteCustomConnected — both live outside the donor chunk,
       * so pull them verbatim too (H-6c died with "Bootstrap via
       * v2ray failed", hop 0/0, without them: EP.isCustomProfile
       * was undefined on the harness stub below). */
      extractFn(appSrc, 'function customConnectPlan'),
      extractFn(appSrc, 'function noteCustomConnected'),
      extractFn(appSrc, 'function v2rayProofOpts'),
      extractFn(appSrc, 'function newClashSecret'),
      /* BUILD 2067 MA (ADV8-1 audit): the donor start now
       * waits on a connecting face via v2rayFaceActive +
       * the v2rayDonorFaceWaitMs seam (declared below) —
       * pull the predicate verbatim too (H-6b/H-6c died
       * with "Bootstrap via v2ray failed" without it). */
      extractFn(appSrc, 'function v2rayFaceActive'),
      /* ADV10-4 (OB): the donor also reads the v2ray word
       * (in-flight word, no active face = toggle in its
       * pre-controller window) — pull the predicate
       * verbatim; engineState is the real controllers'
       * word store, declared below. */
      appSrc.match(/const IN_FLIGHT_WORDS = \[[^\]]*\];/)[0],
      extractFn(appSrc, 'function isInFlightWord'),
      extractFn(appSrc, 'async function startV2rayDonorFace'),
      extractFn(appSrc, 'async function stopV2rayDonorFace'),
      extractFn(appSrc, 'function wireMozillaDonorHooks'),
    ].join('\n');
    const CTRLS = EC.controllers;
    /* BUILD 2062 FIX (B-2): the donor face now runs the through-
     * tunnel proof (v2rayProofOpts) inside the face start — the
     * harness's CTRLS is the engine map, which lacks the
     * fetchThroughSocksProof the proof calls on the full
     * EmberControllers surface. Stub the proof here (its own
     * correctness is locked by the B-2 locks in
     * build2062-stub-test); this section tests the donor
     * ordering, not the proof. */
    CTRLS.fetchThroughSocksProof = async () => ({ ok: true, ms: 1, exitIp: '1.2.3.4' });
    CTRLS.fetchThroughTunProof = async () => ({ ok: true, ms: 1, exitIp: '1.2.3.4', via: 'tun' });
    const EP = {
      buildXrayConfig: () => ({}),
      buildSingboxConfig: () => ({}),
      /* BUILD 2064 (M-1): the custom-profile surface the donor
       * face now consults — constants + predicate mirror
       * profiles.js verbatim (CUSTOM_PROTOCOL='custom',
       * CUSTOM_OUTBOUND_PROTOCOL='custom-outbound'); the builder
       * stub is never reached by H-6b/H-6c's regular profiles. */
      CUSTOM_PROTOCOL: 'custom',
      CUSTOM_OUTBOUND_PROTOCOL: 'custom-outbound',
      isCustomProfile: p => !!p && (p.protocol === 'custom' || p.protocol === 'custom-outbound'),
      buildCustomXrayConfig: () => { throw new Error('harness: custom builder not stubbed'); },
      EMBER_PROOF_INBOUND_TAG: 'ember-proof-socks',
    };
    const BYEDPI = { socksPort: 12345, startForHop: async () => { S.hopStarts++; }, stopForHop: async () => { S.hopStops++; } };
    const appSettings = { tunMode: false };       // proxyMode for the donor faces
    const settingGet = k => appSettings[k];
    let selectedProf = null;
    const selectedProfile = () => selectedProf;
    const selectedProfileFor = () => selectedProf;
    const connectedProfileFor = selectedProfileFor; // ADV11-1
    let trafficSession = null;
    let v2rayAttemptProfile = null;
    const clearV2rayAttemptProfile = (t) => { if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null; };
    let v2rayDonorScaffolding = null; // SB re-pin (ADV14-3 spawn token)
    const clearV2rayDonorScaffolding = (t) => { if (!t || v2rayDonorScaffolding === t) v2rayDonorScaffolding = null; };
    let v2rayHopActive = false;
    let v2rayDonorFaceWaitMs = 65000; // BUILD 2067 MA donor-wait seam
    const engineState = EC.engineState; // ADV10-4 (OB) donor word read
  /* BUILD 2062 FIX (appearance/H-4): the funnel reads/writes the
   * auto-reconnect state (userStoppedEngine set on deliberate
   * disconnect/cancel, autoReconnectState timer cleared on
   * connect) — the declarations live outside the extracted funnel
   * chunk, so the harness owns them here. */
  let autoReconnectState = { timer: null, attempts: 0, engine: null };
  let autoReconnectWasLive = {};
  let userStoppedEngine = {};
    const endTrafficSession = async () => { S.endTrafficCalls++; trafficSession = null; };
    let toggleConnectCalls = 0;
    const toggleConnect = async () => { toggleConnectCalls++; };  // the funnel: must NEVER be used by the donor
    eval(donorSrc + '\n;donorHooks = { wireMozillaDonorHooks, setProfile: p => { selectedProf = p; }, ' +
      'setSetting: (k, v) => { appSettings[k] = v; }, toggleCalls: () => toggleConnectCalls, traffic: () => trafficSession };');
    donorHooks.wireMozillaDonorHooks();
  } catch (e) { /* RED: the direct-face donor functions do not exist yet */ }
  ok(!!donorHooks && typeof moz.donorStartHook === 'function' && typeof moz.donorStopHook === 'function',
    'H-6: app.js wires donorStartHook/donorStopHook to direct face starters (no toggleConnect funnel)');

  if (donorHooks) {
    /* H-6a: a donor failure surfaces FAST as a handoff failure. */
    resetSvc();
    S.procRunning['mozilla'] = true; S.passExp = nowSec() - 10;
    global.window.__emberSettings = { mozillaBootstrap: 'v2ray' };
    donorHooks.setProfile({ id: 'px', engine: 'v2ray', protocol: 'vless', name: 'X1' });
    donorHooks.setSetting('byedpiHop', false);
    S.procStartErrorFor = 'xray';
    moz.donorWaitMs = 1500;                       // bound the RED run (pre-fix this wait is what burned)
    const tH6 = Date.now();
    const vH6 = await moz.prepareIfNeeded({ force: true });
    const elapsedH6 = Date.now() - tH6;
    moz.donorWaitMs = 0;
    ok(vH6.verdict === 'failed' && donorHooks.toggleCalls() === 0 && elapsedH6 < 10000,
      'H-6a: a v2ray donor failure is a fast handoff failure — the funnel is never invoked, no 60 s donor wait',
      'verdict=' + JSON.stringify(vH6) + ' funnelCalls=' + donorHooks.toggleCalls() + ' elapsed=' + elapsedH6);
    /* ADV10-4 audit (OB): the failed spawn's proc.start
     * refusal sat outside _startAttempt's verification
     * try and stranded the word at Starting with no
     * attempt behind it — the donor's in-flight-word
     * guard then waited the bound and refused H-6b/H-6c.
     * A current attempt's failure settles Failed. */
    ok(word('v2ray') === 'Failed',
      'H-6a2 (ADV10-4 audit) failed donor spawn settles the word Failed, never stranded Starting',
      'word=' + word('v2ray'));
    S.procStartErrorFor = null;

    /* H-6b: a sing-box-profile donor reaches reported-up through
     * the SING-BOX face (start/wait/stop name the same object). */
    resetSvc();
    S.procRunning['mozilla'] = true; S.passExp = nowSec() - 10; S.prepareBodies = [];
    donorHooks.setProfile({ id: 'ps', engine: 'singbox', protocol: 'hysteria2', name: 'SB1' });
    const vH6b = await moz.prepareIfNeeded({ force: true });
    /* BUILD 2067 MA (ADV8-1 audit): prepare must send the
     * SING-BOX face's SOCKS (20862) — this lock previously
     * asserted the Xray port 10808 for a sing-box donor,
     * which was the face-blind bug itself. */
    ok(vH6b.verdict === 'proceed' && svcCalls('proc.start', 'singbox').length === 1 &&
       svcCalls('proc.stop', 'singbox').length >= 1 &&
       JSON.stringify(S.prepareBodies[S.prepareBodies.length - 1]) === JSON.stringify({ socks: '127.0.0.1:20862' }),
      'H-6b: sing-box donor — the sing-box face starts, the wait reads THAT face up, prepare sends its SOCKS, the stop stops it',
      'verdict=' + JSON.stringify(vH6b) + ' sbStarts=' + svcCalls('proc.start', 'singbox').length);

    /* H-6c: donor stop runs the face's own cleanup (hop + traffic). */
    resetSvc();
    S.procRunning['mozilla'] = true; S.passExp = nowSec() - 10;
    S.hopStarts = 0; S.hopStops = 0; S.endTrafficCalls = 0;
    donorHooks.setProfile({ id: 'px', engine: 'v2ray', protocol: 'vless', name: 'X1' });
    donorHooks.setSetting('byedpiHop', true);
    const vH6c = await moz.prepareIfNeeded({ force: true });
    ok(vH6c.verdict === 'proceed' && S.hopStarts === 1 && S.hopStops === 1 && S.endTrafficCalls >= 1 &&
       svcCalls('proc.stop', 'xray').length >= 1,
      'H-6c: the xray donor stop performs the face cleanup — ByeDPI hop torn down, traffic session ended, xray stopped',
      'verdict=' + JSON.stringify(vH6c) + ' hop=' + S.hopStarts + '/' + S.hopStops + ' endTraffic=' + S.endTrafficCalls);
    donorHooks.setSetting('byedpiHop', false);
  }

  /* ================= H-4: the relay card repaint preserves value + focus ================= */
  let cardPaint = null;
  try {
    class FakeEl {
      constructor(tag) {
        this.tagName = tag; this.className = ''; this.dataset = {}; this.style = {};
        this.value = ''; this._kids = []; this.onclick = null; this.parentNode = null;
      }
      set innerHTML(html) {
        this._html = html; this._kids = [];
        const re = /<(input|span)[^>]*class="([^"]*)"[^>]*>/g; let m;
        while ((m = re.exec(html))) {
          const el = new FakeEl(m[1]); el.className = m[2];
          const dm = /data-donor="([^"]*)"/.exec(m[0]); if (dm) el.dataset.donor = dm[1];
          el.parentNode = this; this._kids.push(el);
        }
      }
      get innerHTML() { return this._html || ''; }
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
      querySelectorAll(sel) {
        const cls = sel.replace(/^\./, '');
        return this._kids.filter(k => k.className.split(/\s+/).includes(cls));
      }
      appendChild(c) { this._kids.push(c); c.parentNode = this; return c; }
      focus() { fakeDocument.activeElement = this; }
      get classList() { const self = this; return { contains: c => self.className.split(/\s+/).includes(c) }; }
    }
    const fakeDocument = {
      activeElement: null,
      createElement: tag => new FakeEl(tag),
    };
    let capturedHost = null;
    const fakeCard = {
      querySelector: sel => (sel === '.mozilla-bootstrap' ? capturedHost : null),
      appendChild: c => { capturedHost = c; },
    };
    const cardSrc = [
      extractFn(appSrc, 'function esc'),
      extractFn(appSrc, 'function paintMozillaBootstrapCard'),
    ].join('\n');
    const CTRLS = EC.controllers;
    const MOZILLA_DONORS = [['off', 'Off'], ['v2ray', 'V2Ray'], ['relay', 'Relay']];
    const document = fakeDocument;
    const cardByHead = () => fakeCard;
    const settingGet = k => (k === 'mozillaBootstrap' ? 'relay' : undefined);
    const persistSetting = async () => {};
    const showSvcNote = () => {}; const showSvcError = () => {}; const paintMozillaError = () => {};
    eval(cardSrc + '\n;cardPaint = paintMozillaBootstrapCard;');
    cardPaint.__host = () => capturedHost; cardPaint.__doc = fakeDocument;
  } catch (e) { /* RED harness failure counts as a failed lock below */ }
  ok(!!cardPaint, 'H-4 harness: paintMozillaBootstrapCard extracted');
  if (cardPaint) {
    const doc = cardPaint.__doc;
    cardPaint({ pass_expires_at: 0 });
    const host = cardPaint.__host();
    const urlIn1 = host.querySelector('.mozilla-relay-url');
    const keyIn1 = host.querySelector('.mozilla-relay-key');
    urlIn1.value = 'https://relay.example.dev';
    keyIn1.value = 'SECRETKEY';
    keyIn1.focus();
    cardPaint({ pass_expires_at: 0 });            // poll tick 1
    cardPaint({ pass_expires_at: 0 });            // poll tick 2
    const urlIn2 = host.querySelector('.mozilla-relay-url');
    const keyIn2 = host.querySelector('.mozilla-relay-key');
    ok(!!urlIn2 && urlIn2.value === 'https://relay.example.dev' &&
       !!keyIn2 && keyIn2.value === 'SECRETKEY' && doc.activeElement === keyIn2,
      'H-4: typed relay URL + key AND focus survive two 2 s poll repaints',
      'url=' + (urlIn2 && urlIn2.value) + ' key=' + (keyIn2 && keyIn2.value) +
      ' focus=' + (doc.activeElement && doc.activeElement.className));
  }

  /* ================= M-4: a Connecting re-read never opens the dialog ================= */
  let funnel = null;
  try {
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
    const CTRLS = EC.controllers;
    const engineState = EC.engineState;
    const store = { profiles: [] };
    const ENGINE_LABEL = { lantern: 'Lantern' };
    const engineLabel = e => ENGINE_LABEL[e] || e;
    const isConnectedWord = EC.isConnectedWord;
    const isInFlightWord = w => /connecting|starting|registering|stopping|disconnecting/i.test(String(w || ''));
    const shellLog = () => {};
    const notices = { notes: [], errors: [], dialogs: [] };
    const showSvcNote = t => notices.notes.push(String(t));
    const showSvcError = e => notices.errors.push(String((e && e.message) || e));
    const showEmergencyAlternatives = (engine, err) => notices.dialogs.push(String((err && err.message) || err));
    const refreshRailStates = () => {}; const refreshConnectBar = () => {};
    const selectedProfileFor = () => null; const selectedProfile = () => null;
    const connectedProfileFor = () => null; // ADV11-1
    let v2rayAttemptProfile = null;
    const clearV2rayAttemptProfile = (t) => { if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null; };
    let v2rayDonorScaffolding = null; // SB re-pin (ADV14-3 spawn token)
    const clearV2rayDonorScaffolding = (t) => { if (!t || v2rayDonorScaffolding === t) v2rayDonorScaffolding = null; };
    const settingGet = () => undefined;
    const EP = { buildXrayConfig: () => '' };
    const BYEDPI = { stopForHop: async () => {} };
    const endTrafficSession = async () => {};
    let v2rayHopActive = false;
    /* BUILD 2062 FIX (appearance/H-4): same as repair2049d — the
     * M-4 funnel reads/writes the auto-reconnect state. */
    let autoReconnectState = { timer: null, attempts: 0, engine: null };
    let autoReconnectWasLive = {};
    let userStoppedEngine = {};
    eval(funnelSrc + '\n;funnel = { toggleConnect, notices };');
  } catch (e) { /* extraction failure = failed lock below */ }
  ok(!!funnel, 'M-4 harness: the real funnel extracted');
  if (funnel) {
    resetSvc();
    const lan = EC.controllers.lantern;
    lan.pollPauseMs = 20; lan.connectBudgetMs = 300;   // the connect attempt itself fails fast…
    const m4Start = Date.now();
    S.lanStatusScript = () => (Date.now() - m4Start > 900 ? 'connected' : 'connecting'); // …the daemon lands at ~0.9 s
    EC.engineState.set('lantern', 'Idle');
    await funnel.toggleConnect('lantern');
    ok(word('lantern') === 'Connected' && funnel.notices.dialogs.length === 0,
      'M-4: re-read Connecting → the funnel keeps re-reading → Connected painted, ZERO "did not connect" dialogs',
      'word=' + word('lantern') + ' dialogs=' + JSON.stringify(funnel.notices.dialogs));
    lan.connectBudgetMs = 0; S.lanStatusScript = null;
    await lan.disconnect().catch(() => {});
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
