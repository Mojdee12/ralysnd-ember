'use strict';
/* BUILD 2049 — FIX ROUND WS-C stub locks (2049 adversarial
 * review: B-1, H-1, H-3, H-4, H-5, H-6, M-1, M-2, M-3, M-4,
 * M-5, M-7 + the three Lows). The REAL renderer/controllers.js
 * is loaded under a window stub; the app.js locks (H-4/H-6/M-4)
 * extract the REAL functions from renderer/app.js and eval
 * them against the real controllers, repair2049d-style; the
 * M-7 key-material lock extracts the REAL pure helpers from
 * main.js.
 *
 * Every lock here was RED against the pre-WS-C tree:
 *  B-1  prepareIfNeeded never called ensureCoreRunning — a
 *       stopped core failed every donor/relay prepare.
 *  H-1  WarpProfileEngine had no generation token — a cancel
 *       during Registering was erased by the later wg.start.
 *  H-3  WarpEngine.stop() never stopped the tlshello Xray exit.
 *  H-4  paintMozillaBootstrapCard rebuilt the relay inputs
 *       empty on every 2 s poll repaint (value + focus lost).
 *  H-5  readRealState had no session-owner keying — a sibling
 *       face's live xray session resolved Connected for the
 *       tapped face.
 *  H-6  the V2Ray donor rode toggleConnect's funnel (failure
 *       swallowed into a dialog, handoff burned its 60 s wait;
 *       the sing-box face was never the object waited/stopped).
 *  M-1  donorSocksAddress('warp') ignored the live core pick.
 *  M-2  waitAetherStage never noticed a dead core proc.
 *  M-3  Lantern connect awaited the /vpn/connect POST under
 *       main's 90 s cap before its status poll could start.
 *  M-4  a funnel re-read of Connecting opened the "did not
 *       connect" dialog over a still-connecting engine.
 *  M-5  a null-provenance (register-timeout re-read) identity
 *       could fire the Item-2 replace.
 *  M-7  aetherNetworkInfo was re-computed per rung, and main's
 *       winner-memory key material included Ember's own TUN
 *       adapters.
 *  Lows single-flight flights survived stop(); Lantern
 *       status() never refreshed the cached _vpnWord; a manual
 *       Prepare with donor 'off' + a stale pass claimed success.
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const path = require('path');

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

const VALID_TOML = 'device_id = "dev-123"\n' +
  'key_pem = "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----"\n' +
  'cert_pem = "-----BEGIN CERTIFICATE-----\nDEF\n-----END CERTIFICATE-----\n';
const P1 = { privateKey: 'PK-ONE', addressV4: '172.16.0.2', addressV6: 'fd01::2', peerPublicKey: 'PP', endpoint: '162.159.192.1:2408' };

const S = {
  calls: [], order: [], storeData: {},
  procRunning: {}, procStateFn: null, procStartHangFor: null, procStartRelease: null, procStartErrorFor: null,
  lineScript: () => [], currentEw: null,
  passExp: 0, prepareBodies: [],
  registerDelayMs: 0, registerMode: 'ok', warpSource: 'verified',
  fetchOk: true, wgRunning: false,
  lanWord: 'disconnected', lanStatusScript: null, lanStatusGets: 0, lanConnectDelayMs: 0,
  netInfoCalls: 0,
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
      if (params.name === 'aether' && S.currentEw) {
        const lines = S.lineScript(S.aetherSpawns = (S.aetherSpawns || 0) + 1) || [];
        const ewRef = S.currentEw;
        lines.forEach((l, i) => setTimeout(() => ewRef.onOutput(l), 30 + i * 20));
      }
      return { ok: true };
    }
    case 'proc.state': {
      if (S.procStateFn) { const r = S.procStateFn(params.name); if (r) return r; }
      if (params.name === 'aether-register') return { running: false, exitCode: 0 };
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
    case 'wg.start': S.wgRunning = true; return { ok: true };
    case 'wg.state': return { running: S.wgRunning, state: S.wgRunning ? 'running' : 'stopped' };
    case 'wg.stop': S.wgRunning = false; return { ok: true };
    case 'warp.register': {
      if (S.registerDelayMs) await sleep(S.registerDelayMs);
      if (S.registerMode === 'timeout') throw new Error('service call timed out: warp.register');
      if (params && params.replace) return { ...P1, privateKey: 'PK-TWO', identitySource: 'reminted' };
      return { ...P1, identitySource: S.warpSource };
    }
    case 'warp.profile': return { ...P1 };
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
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async k => (k in S.storeData ? S.storeData[k] : null), set: async (k, v) => { S.storeData[k] = v; } },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async opts => speedTestFake(opts),
    fetchText: async () => (S.fetchOk ? { ok: true, text: 'x' } : { ok: false, error: 'HTTP 503 via tunnel' }),
    writeEngineConfig: async name => 'C:\\ud\\engine-configs\\' + name,
    aetherReadIdentity: async () => VALID_TOML,
    aetherNetworkInfo: async () => { S.netInfoCalls++; return { key: 'netkey-1', hasIpv6Route: false }; },
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10821' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    httpLocal,
    secrets: { get: async () => null },
    onEvent: () => {},
  },
};
eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
const EC = global.window.EmberControllers;
const word = e => EC.engineState.get(e);
const moz = EC.controllers.mozilla;
moz.donorPollMs = 40;

function resetSvc() {
  S.calls = []; S.order = []; S.procStateFn = null; S.procStartHangFor = null;
  S.procStartErrorFor = null; S.registerDelayMs = 0; S.registerMode = 'ok'; S.warpSource = 'verified';
  S.fetchOk = true; S.lanStatusScript = null; S.lanStatusGets = 0; S.lanConnectDelayMs = 0; S.lanWord = 'disconnected';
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
   * a psiphon donor, core stopped again. */
  resetSvc();
  S.procRunning['mozilla'] = false;
  S.passExp = nowSec() - 10;
  global.window.__emberSettings = { mozillaBootstrap: 'psiphon' };
  const fakeDonor = {
    engine: 'psiphon', running: false,
    async start() { this.running = true; },
    async stop() { this.running = false; },
  };
  const realPsiphon = EC.controllers.psiphon;
  EC.controllers.psiphon = fakeDonor;
  const vB1b = await moz.prepareIfNeeded({ force: true });
  EC.controllers.psiphon = realPsiphon;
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

  /* ================= M-1: donorSocksAddress('warp') follows the LIVE pick ================= */
  global.window.__emberSettings = { emberwarpEngine: 'usque' };
  ok(moz.donorSocksAddress('warp') === '127.0.0.1:10812',
    'M-1: pick=usque → the warp donor address is usque\'s SOCKS 10812 (the engine _startDonor actually starts)',
    moz.donorSocksAddress('warp'));
  global.window.__emberSettings = { emberwarpEngine: 'aether' };
  ok(moz.donorSocksAddress('warp') === '127.0.0.1:20810',
    'M-1b: pick=aether → the warp donor address is aether\'s SOCKS 20810', moz.donorSocksAddress('warp'));

  /* ================= H-1: cancel during Registering ends Idle, never Connected ================= */
  resetSvc();
  S.registerDelayMs = 300;                        // the review's repro: a slow mint/heal
  const wH1 = new EC.controllers.warp.constructor();
  wH1.wg.proofRetryMs = 300; wH1.wg.proofRetryPauseMs = 40;
  const pH1 = wH1.connect();
  await sleep(50);
  await wH1.disconnect();                          // exactly the funnel's deliberate cancel
  let errH1 = null;
  try { await pH1; } catch (e) { errH1 = e; }
  ok(svcCalls('wg.start').length === 0 && word('warp') === 'Idle' && !!errH1 && errH1.cancelled === true,
    'H-1: disconnect mid-register → no wg.start after the cancel point, final word Idle, connect settles cancelled',
    'wg.start=' + svcCalls('wg.start').length + ' word=' + word('warp') + ' err=' + (errH1 && errH1.message));

  /* ================= M-5: null provenance never fires the replace ================= */
  resetSvc();
  S.registerMode = 'timeout';                     // register times out → D-9a re-read → source null
  S.fetchOk = false;                              // the tunnel proof then fails
  const wM5 = new EC.controllers.warp.constructor();
  wM5.wg.proofRetryMs = 300; wM5.wg.proofRetryPauseMs = 40;
  let errM5 = null;
  try { await wM5.connect(); } catch (e) { errM5 = e; }
  ok(!!errM5 && errM5.proofFailed === true && svcCalls('warp.register').length === 1 && word('warp') === 'Failed',
    'M-5: proof failure after a register-timeout re-read (provenance null) → ZERO replace calls, the proof error surfaces honestly',
    'regs=' + svcCalls('warp.register').length + ' err=' + (errM5 && errM5.message));

  /* ================= H-3: stop() stops the tlshello Xray exit ================= */
  resetSvc();
  S.aetherSpawns = 0;
  S.lineScript = n => (n <= 4 ? ['no usable masque gateway found'] : ['socks5 listening on 127.0.0.1:20810']);
  const ewH3 = new EC.controllers.emberwarp.constructor('emberwarp');
  S.currentEw = ewH3;
  ewH3.aetherNetworkKeyOverride = 'net-h3'; ewH3.probeRetryDelayMs = 10; ewH3.tracePauseMs = 10; ewH3.traceBudgetMs = 800;
  await ewH3.start([], null, { proxyMode: true });
  ok(word('emberwarp') === 'Connected' && svcCalls('proc.start', 'aether-exit').length >= 1,
    'H-3 setup: the session was won via the tlshello rung (the Xray exit is running)',
    'word=' + word('emberwarp') + ' exits=' + svcCalls('proc.start', 'aether-exit').length);
  S.calls = [];
  await ewH3.stop();
  ok(svcCalls('proc.stop', 'aether-exit').length >= 1,
    'H-3: a normal stop() stops the aether-exit proc (no orphaned Xray left listening)',
    'exit stops=' + svcCalls('proc.stop', 'aether-exit').length);
  S.currentEw = null;

  /* ================= M-2: waitAetherStage ends promptly on proc death ================= */
  resetSvc();
  S.aetherSpawns = 0;
  let aetherStateCalls = 0;
  S.procStateFn = name => {
    if (name === 'aether') { aetherStateCalls++; return aetherStateCalls <= 5 ? { running: true } : { running: false, exitCode: 1 }; }
    return null;
  };
  S.lineScript = () => [];                        // a silent core
  const ewM2 = new EC.controllers.emberwarp.constructor('emberwarp');
  S.currentEw = ewM2;
  ewM2.aetherNetworkKeyOverride = 'net-m2'; ewM2.aetherStageBudgetMs = 9000; ewM2.probeRetryDelayMs = 10;
  const tM2 = Date.now();
  let errM2 = null;
  try { await ewM2.start([], null, { proxyMode: true }); } catch (e) { errM2 = e; }
  const elapsedM2 = Date.now() - tM2;
  ok(!!errM2 && elapsedM2 < 6000,
    'M-2: the core dying mid-rung ends the stage wait promptly (no full 9 s rung burn)',
    'elapsed=' + elapsedM2 + 'ms err=' + (errM2 && errM2.message));
  S.procStateFn = null; S.currentEw = null;

  /* ================= M-7: network info computed ONCE per connect ================= */
  resetSvc();
  S.aetherSpawns = 0; S.netInfoCalls = 0;
  S.lineScript = n => (n <= 2 ? ['no usable masque gateway found'] : ['socks5 listening on 127.0.0.1:20810']);
  const ewM7 = new EC.controllers.emberwarp.constructor('emberwarp');
  S.currentEw = ewM7;
  ewM7.probeRetryDelayMs = 10; ewM7.tracePauseMs = 10; ewM7.traceBudgetMs = 800;
  await ewM7.start([], null, { proxyMode: true });
  ok(word('emberwarp') === 'Connected' && S.netInfoCalls === 1 &&
     S.storeData['aetherCarrierRung:netkey-1'] === 'h2frag',
    'M-7: aetherNetworkInfo is called ONCE across a 3-rung ladder (key + family share the one reading)',
    'calls=' + S.netInfoCalls + ' winner=' + String(S.storeData['aetherCarrierRung:netkey-1']));
  await ewM7.stop(); S.currentEw = null;

  /* M-7 (main side): Ember's own tunnel adapters are excluded
   * from the winner-memory key material — the key is identical
   * before and after Ember's TUN adapter appears. */
  let keyNamesFn = null, keyRawFn = null;
  try {
    /* FIX ROUND 1 (DEV-11): the helpers moved verbatim from
     * main.js to host/aether-network.js — the extraction
     * follows their home (WS-E pin-adaptation precedent). */
    const mainSrc = fs.readFileSync(path.join(electronDir, 'host', 'aether-network.js'), 'utf8').replace(/\r\n/g, '\n');
    eval(extractFn(mainSrc, 'function aetherKeyInterfaceNames') + '\n' +
         extractFn(mainSrc, 'function aetherNetworkKeyRaw') +
         '\n;keyNamesFn = aetherKeyInterfaceNames; keyRawFn = aetherNetworkKeyRaw;');
  } catch { /* RED: the helpers do not exist yet */ }
  ok(typeof keyNamesFn === 'function' && typeof keyRawFn === 'function' &&
     keyRawFn('10.0.0.1', keyNamesFn({ Ethernet: [], 'Wi-Fi': [] }), 'ssid') ===
     keyRawFn('10.0.0.1', keyNamesFn({ Ethernet: [], 'Wi-Fi': [], 'Ralysnd Ember': [], 'Ember TUN': [] }), 'ssid'),
    'M-7b: the network key material excludes Ember\'s own tunnel adapters (key stable as Ember\'s TUN rises)');

  /* ================= H-5: the re-read keys proof to the session owner ================= */
  resetSvc();
  S.procRunning['xray'] = true;
  EC.controllers.v2ray.running = true;            // a live V2RAY session owns the shared xray proc
  EC.controllers.urnetwork.running = false;
  const rsUr = await EC.readRealState('urnetwork', { sessionEngine: 'urnetwork' });
  ok(!!rsUr && rsUr.running === false && rsUr.word !== 'Connected',
    'H-5: urnetwork re-read does NOT resolve Connected from the sibling v2ray session\'s live proc/TUN/SOCKS',
    JSON.stringify(rsUr));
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

  resetSvc(); S.registerDelayMs = 200;
  const wLow = new EC.controllers.warp.constructor();
  const pw = wLow.connect();
  await sleep(30);
  await wLow.disconnect();
  ok(wLow._connectFlight === null,
    'Low-flight: WarpProfileEngine.disconnect() clears its connect flight');
  await pw.catch(() => {});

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
      extractFn(appSrc, 'async function startV2rayDonorFace'),
      extractFn(appSrc, 'async function stopV2rayDonorFace'),
      extractFn(appSrc, 'function wireMozillaDonorHooks'),
    ].join('\n');
    const CTRLS = EC.controllers;
    const EP = {
      buildXrayConfig: () => ({}),
      buildSingboxConfig: () => ({}),
    };
    const BYEDPI = { socksPort: 12345, startForHop: async () => { S.hopStarts++; }, stopForHop: async () => { S.hopStops++; } };
    const appSettings = { tunMode: false };       // proxyMode for the donor faces
    const settingGet = k => appSettings[k];
    let selectedProf = null;
    const selectedProfile = () => selectedProf;
    const selectedProfileFor = () => selectedProf;
    let trafficSession = null;
    let v2rayHopActive = false;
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
    S.procStartErrorFor = null;

    /* H-6b: a sing-box-profile donor reaches reported-up through
     * the SING-BOX face (start/wait/stop name the same object). */
    resetSvc();
    S.procRunning['mozilla'] = true; S.passExp = nowSec() - 10; S.prepareBodies = [];
    donorHooks.setProfile({ id: 'ps', engine: 'singbox', protocol: 'hysteria2', name: 'SB1' });
    const vH6b = await moz.prepareIfNeeded({ force: true });
    ok(vH6b.verdict === 'proceed' && svcCalls('proc.start', 'singbox').length === 1 &&
       svcCalls('proc.stop', 'singbox').length >= 1 &&
       JSON.stringify(S.prepareBodies[S.prepareBodies.length - 1]) === JSON.stringify({ socks: '127.0.0.1:10808' }),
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
    const MOZILLA_DONORS = [['off', 'Off'], ['psiphon', 'Psiphon'], ['v2ray', 'V2Ray'], ['warp', 'WARP'], ['relay', 'Relay']];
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
    const settingGet = () => undefined;
    const EP = { buildXrayConfig: () => '' };
    const BYEDPI = { stopForHop: async () => {} };
    const endTrafficSession = async () => {};
    let v2rayHopActive = false;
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
