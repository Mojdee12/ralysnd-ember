'use strict';
/* BUILD 2059 Phase 3 — Mozilla acceptance locks (F1/F2/F3), tier-a.
 * Re-expressed from repair2054 (deleted in the Phase 3 rebase;
 * H1 guard restoration — the traffic-proof locks F2c/F3 were
 * dropped with the suite, and the M3 failedFast + host-stop
 * locks below are new in this re-expression).
 *
 * Drives the REAL renderer/controllers.js + the REAL app.js
 * painters/sweeps (extracted verbatim) + the REAL host
 * tun-manager against stub bridges/cores. Every lock was RED
 * against the 2053 tree:
 *
 *  F1a the locations panel's Ping all chip is born wired by
 *      paintMozillaLocations but the 2 s status-poll chip sweep
 *      (wireChipbtns) stubs it — and the Verify chip and the
 *      bootstrap donor pills — via the Mozilla catch-all
 *      "This Mozilla control is not wired in this build". The
 *      sweep must never touch a data-ember-wired control, and
 *      the panel's Ping all + per-row Ping must issue the real
 *      POST /api/locations/ping with the listed codes.
 *  F1b the stub copy cannot ship (source scan), and the panel
 *      is no longer a squeezed .krow (layout classes + CSS).
 *  F2a the bootstrap donor teardown was ownership-blind: a
 *      donor that was the user's ALREADY-RUNNING engine face
 *      got proc.stop'ed by prepare's finally (the owner's
 *      00:58:55Z xray kill). A borrowed donor is never stopped;
 *      an owned donor still is, exactly once.
 *  F2b prepare() returning 200 with NO fresh pass on the core
 *      must fail the handoff instead of proceeding to a
 *      session that cannot exist.
 *  F2c the Connected verdict is traffic-proven:
 *      mozillaTrafficProof — TUN-up + a core-named failure
 *      (wake_error) throws naming it; TUN-up + no upstream +
 *      zero bytes times out naming the state, never Connected;
 *      upstream + accepting pass + a through-proxy fetch OR
 *      routed-counter growth proves it; a stop() supersedes
 *      an in-flight proof as CANCELLED, never Failed.
 *  F2d readMozillaRealState: a Connected re-read whose core
 *      status names NO upstream (and is not sleeping) demotes
 *      to Failed — the 2053 "tunnel up, no session, Connected"
 *      stamp cannot recur through the re-read path either.
 *  F3  the TUN bridge skip list for a mozilla session gains
 *      the app executable itself (the Electron sign-in view's
 *      own traffic was captured by the TUN and died with
 *      ERR_FAILED); other engines' sessions do not; main.js
 *      passes appExeName and the view's did-fail-load line
 *      logs the error only, never the URL.
 * Exit code is the gate: 0 = all green.
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * suite drives the REAL HTTP API server (shared
 * http-stub-host.cjs); svc verbs ride hostCall unchanged, the
 * stub core is the mozillaDashboard dep, and the ping stream
 * is the mozillaDashboardStream dep (it converts the core's
 * batch {locations} / {results} answer into NDJSON lines
 * ending with the {"done":true} line the ping gate needs). */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const electronDir = path.join(__dirname, '..');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(rendererDir, 'app.css'), 'utf8');
const mainSrc = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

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

/* ---------------- stub bridge + stub core ---------------- */
const S = {
  svcCalls: [], httpCalls: [], procRunning: {},
  statusScript: null, statusCalls: 0,
  speedTestCalls: [],
};
function svcCalls(m, name) { return S.svcCalls.filter(c => c[0] === m && (name === undefined || (c[1] && c[1].name === name))); }
function httpCalls(m, p) { return S.httpCalls.filter(c => c[0] === m && c[1] === p); }
function freshStatus(extra) {
  return Object.assign({
    accounts: { total: 1 }, active_account: { id: 'a1', email_masked: 'ku****@gmail.com' },
    pass_expires_at: nowSec() + 3600,
    proxy: { upstream: 'muc139.phi.network.mozilla.com', started_at: '2026-12-03T00:59:21Z' },
    pass: { accepting: true, reason: '', last_error: '' },
    traffic: { up: 1200, down: 3400, direct_up: 0, direct_down: 0 },
  }, extra || {});
}
async function svcImpl(method, params) {
  S.svcCalls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.start': S.procRunning[params.name] = true; return { ok: true };
    case 'proc.state': return { running: !!S.procRunning[params.name] };
    case 'proc.stop': S.procRunning[params.name] = false; return { ok: true };
    case 'proc.close-stdin': return { ok: true };
    case 'tun.state': return { state: 'up', name: params && params.name };
    case 'tun.start': return { ok: true };
    case 'tun.stop': return { ok: true };
    default: return { ok: true };
  }
}
async function httpLocalImpl(method, p, body) {
  S.httpCalls.push([method, p, body]);
  const json = (status, obj) => ({ status, json: obj, text: '' });
  if (p === '/api/status') {
    S.statusCalls++;
    const st = S.statusScript ? S.statusScript(S.statusCalls) : freshStatus();
    return json(200, st);
  }
  if (p === '/api/locations' && method === 'GET') {
    return json(200, { locations: [
      { code: 'DE', name: 'Germany', servers: ['a', 'b'] },
      { code: 'NL', name: 'Netherlands', servers: ['c'] },
    ] });
  }
  if (p === '/api/locations/ping' && method === 'POST') return json(200, { results: { DE: 12, NL: 34 } });
  if (p === '/api/location' && method === 'POST') return json(200, {});
  if (p === '/api/bootstrap/prepare' && method === 'POST') return json(200, {});
  if (p === '/api/accounts/sign-in' && method === 'POST') return json(200, { session: 's1', step: 'need_browser', auth_url: 'https://accounts.firefox.com/authorization?client_id=x' });
  return json(200, {});
}
function resetSvc() {
  S.svcCalls = []; S.httpCalls = []; S.statusCalls = 0;
  S.statusScript = null; S.speedTestCalls = [];
  S.procRunning = { mozilla: true };
  global.window.__emberSettings = {};
}

global.window = {
  __emberSettings: {},
  addEventListener: () => {},
  setTimeout, clearTimeout,
};
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.window.dispatchEvent = () => {};
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async (url) => { S.speedTestCalls.push(url); return { ok: true, ms: 5, bytes: 1000, url }; },
    fetchText: async () => ({ ok: true, text: 'x' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    mozillaDashboard: async (opts) => httpLocalImpl(opts.method, opts.path, opts.body),
    mozillaDashboardStream: async (opts, onLine) => {
      const r = await httpLocalImpl(opts.method, opts.path, opts.body);
      if (!r || r.status !== 200) return r;
      const locs = (r.json && r.json.locations) || [];
      for (const loc of locs) onLine(JSON.stringify(loc));
      const results = (r.json && r.json.results) || null;
      if (results) for (const [code, ms] of Object.entries(results)) onLine(JSON.stringify({ code, ping_ms: ms }));
      onLine(JSON.stringify({ done: true }));
      return { status: 200, streamed: true };
    },
    storeGet: async () => undefined,
    storeSet: async () => ({ ok: true }),
  });
}
let EC = null, CTRLS = null, moz = null;

(async () => {
  await startHost();
  eval(ctlSrc);
  EC = global.window.EmberControllers;
  CTRLS = EC.controllers;
  moz = CTRLS.mozilla;
  ok(!!EC && !!moz, 'harness: controllers load under the stub');
  moz.donorWaitMs = 2500;

  /* ================= F2a: borrowed donor is never stopped ================= */
  resetSvc();
  global.window.__emberSettings = { mozillaBootstrap: 'v2ray' };
  CTRLS.v2ray.running = true;                       // the user's own live V2Ray session
  /* stale pass until the prepare POST lands, fresh after —
   * the donor path genuinely runs. */
  S.statusScript = () => httpCalls('POST', '/api/bootstrap/prepare').length
    ? freshStatus() : freshStatus({ pass_expires_at: nowSec() - 60 });
  const vBorrowed = await moz.prepareIfNeeded({ force: true });
  ok(vBorrowed.verdict === 'proceed' &&
     httpCalls('POST', '/api/bootstrap/prepare').length === 1 &&
     svcCalls('proc.stop').length === 0,
    'F2a: borrowed donor (user V2Ray already running) — prepare proceeds, the donor process is NEVER stopped',
    'verdict=' + JSON.stringify(vBorrowed) + ' procStops=' + svcCalls('proc.stop').length);
  CTRLS.v2ray.running = false;

  /* owned donor: started by the handoff, stopped exactly once */
  resetSvc();
  global.window.__emberSettings = { mozillaBootstrap: 'v2ray' };
  let ownedStops = 0;
  const fakeFace = { running: true, stop: async () => { ownedStops++; } };
  moz.donorStartHook = async () => fakeFace;
  moz.donorStopHook = async (d, face) => { await face.stop(); };
  S.statusScript = () => httpCalls('POST', '/api/bootstrap/prepare').length
    ? freshStatus() : freshStatus({ pass_expires_at: nowSec() - 60 });
  const vOwned = await moz.prepareIfNeeded({ force: true });
  ok(vOwned.verdict === 'proceed' && ownedStops === 1,
    'F2a: owned donor — started by the handoff and stopped exactly once after prepare',
    'verdict=' + JSON.stringify(vOwned) + ' ownedStops=' + ownedStops);
  delete moz.donorStartHook; delete moz.donorStopHook;

  /* v2ray face: _stopDonor with the borrowed mark never calls stop */
  let v2Stops = 0;
  const origV2Stop = CTRLS.v2ray.stop;
  CTRLS.v2ray.stop = async () => { v2Stops++; };
  moz._donorBorrowed = true; moz._activeDonorFace = CTRLS.v2ray; moz._activeDonor = 'v2ray';
  await moz._stopDonor('v2ray');
  CTRLS.v2ray.stop = origV2Stop;
  ok(v2Stops === 0 && moz._donorBorrowed === false,
    'F2a: _stopDonor honours the borrowed mark for a direct face too (v2ray)');

  /* ================= F2b: prepare 200 + no fresh pass = failed ================= */
  resetSvc();
  global.window.__emberSettings = { mozillaBootstrap: 'v2ray' };
  ownedStops = 0;
  moz.donorStartHook = async () => fakeFace;
  moz.donorStopHook = async (d, face) => { await face.stop(); };
  S.statusScript = () => freshStatus({ pass_expires_at: nowSec() - 60 });   // prepare "succeeds", no pass lands
  const vStale = await moz.prepareIfNeeded({ force: true });
  ok(vStale.verdict === 'failed' && /no fresh pass/.test(vStale.message || '') && ownedStops === 1,
    'F2b: donor prepare answered 200 but the core holds no fresh pass — the handoff FAILS instead of proceeding',
    'verdict=' + JSON.stringify(vStale));
  delete moz.donorStartHook; delete moz.donorStopHook;

  resetSvc();
  global.window.__emberSettings = { mozillaBootstrap: 'relay' };
  S.statusScript = () => freshStatus({ pass_expires_at: nowSec() - 60 });
  const vRelayStale = await moz.prepareIfNeeded({ force: true });
  ok(vRelayStale.verdict === 'failed' && /no fresh pass/.test(vRelayStale.message || ''),
    'F2b: relay prepare with no fresh pass on the core fails the same way',
    'verdict=' + JSON.stringify(vRelayStale));

  /* ================= F2c: the traffic proof ================= */
  const proofOpts = (fetchProof, extra) => Object.assign({ fetchProof, windowMs: 900, pollMs: 60 }, extra || {});

  resetSvc();
  S.statusScript = () => freshStatus({
    proxy: { upstream: '', wake_error: 'wake exploded (fixture)' },
    pass: { accepting: false, reason: '', last_error: '' },
    traffic: { up: 0, down: 0 },
  });
  let eWake = null;
  try { await moz.mozillaTrafficProof(proofOpts(async () => { throw new Error('fetch refused'); })); }
  catch (e) { eWake = e; }
  ok(!!eWake && /wake exploded/.test(eWake.message),
    'F2c: TUN-up + the core naming a wake failure — the proof fails NAMING it, never Connected',
    eWake && eWake.message);

  resetSvc();
  S.statusScript = () => freshStatus({
    proxy: { upstream: '' }, pass: { accepting: true, reason: '', last_error: '' },
    traffic: { up: 0, down: 0 },
  });
  let eNone = null;
  try { await moz.mozillaTrafficProof(proofOpts(async () => { throw new Error('fetch refused'); })); }
  catch (e) { eNone = e; }
  ok(!!eNone && /did not prove traffic/.test(eNone.message) && /no upstream/.test(eNone.message),
    'F2c: TUN-up + zero bytes + no upstream — the bounded window ends in an honest failure naming the state',
    eNone && eNone.message);

  resetSvc();
  S.statusScript = () => freshStatus();           // upstream + accepting; fetch carries the proof
  const stFetch = await moz.mozillaTrafficProof(proofOpts(async () => ({ ok: true })));
  ok(!!stFetch && mozillaHasUpstream(stFetch),
    'F2c: upstream + accepting pass + a through-proxy fetch through 10810 proves the session');
  function mozillaHasUpstream(st) { return !!(st && st.proxy && st.proxy.upstream); }

  resetSvc();
  S.statusScript = (n) => n <= 1
    ? freshStatus({ proxy: { upstream: '' }, traffic: { up: 0, down: 0 } })
    : freshStatus({ traffic: { up: 900, down: 1500 } });
  const stMoved = await moz.mozillaTrafficProof(proofOpts(async () => { throw new Error('fetch refused'); }));
  ok(!!stMoved && stMoved.traffic.down === 1500,
    'F2c: routed-counter growth alone (fetch refused) also proves the session — counters are Mozilla-routed bytes');

  resetSvc();
  S.statusScript = () => freshStatus({ proxy: { upstream: '' }, traffic: { up: 0, down: 0 } });
  let eCancel = null;
  const pCancel = moz.mozillaTrafficProof({ windowMs: 6000, pollMs: 60, fetchProof: async () => { throw new Error('x'); } })
    .catch((e) => { eCancel = e; });
  await sleep(150);
  moz._trafficProofFlight = (moz._trafficProofFlight || 0) + 1;   // exactly what stop() does
  await pCancel;
  ok(!!eCancel && eCancel.cancelled === true,
    'F2c: a stop() superseding the proof settles it CANCELLED, never Failed',
    eCancel && eCancel.message);
  const spawnRegion = ctlSrc.slice(ctlSrc.indexOf('mozillaSpawnOpts(opts)'), ctlSrc.indexOf('mozillaSpawnOpts(opts)') + 4500);
  ok(/_trafficProofFlight = \(this\._trafficProofFlight \|\| 0\) \+ 1/.test(spawnRegion),
    'F2c: MozillaController.stop() bumps the proof flight token (source)');

  /* verdict wiring: both connect paths + the pick path carry the proof */
  const proofUses = (ctlSrc.match(/mozillaTrafficProof\(/g) || []).length;
  ok(proofUses >= 4 && /extraProof/.test(spawnRegion) && /mozillaTrafficProof\(\)/.test(spawnRegion),
    'F2c: the proof is wired into the fresh-start extraProof, the adopt path and setLocation (source)',
    'uses=' + proofUses);

  /* ================= F2d: the re-read demotion ================= */
  resetSvc();
  S.procRunning = { mozilla: true };
  S.statusScript = () => freshStatus({ proxy: { upstream: '' } });
  const rrDead = await EC.readRealState('mozilla', {});
  ok(!!rrDead && rrDead.word === 'Failed' && rrDead.running === false && /no live session/.test(rrDead.detail || ''),
    'F2d: re-read — proc+TUN up but the core names no upstream: Failed, not Connected',
    JSON.stringify(rrDead));

  resetSvc();
  S.procRunning = { mozilla: true };
  S.statusScript = () => freshStatus({ proxy: { upstream: '', sleeping_since: '2026-12-03T01:05:00Z' } });
  const rrSleep = await EC.readRealState('mozilla', {});
  ok(!!rrSleep && rrSleep.word === 'Connected',
    'F2d: a SLEEPING session (upstream legitimately empty) is not demoted',
    JSON.stringify(rrSleep));

  resetSvc();
  S.procRunning = { mozilla: true };
  S.statusScript = () => freshStatus();
  const rrLive = await EC.readRealState('mozilla', {});
  ok(!!rrLive && rrLive.word === 'Connected' && rrLive.running === true,
    'F2d: a live session (upstream named) re-reads Connected',
    JSON.stringify(rrLive));

  /* ================= M3 (BUILD 2059 Phase 3): failedFast =================
   * The Phase 3 rebase added arman's failedFast guard to
   * controllers.js but no surviving suite referenced it: a core
   * that dies within 15 s of its spawn must be recorded and must
   * refuse the sign-in flow's auto-restart until an explicit user
   * start() clears it. These locks pin the guard, the refusal,
   * and the clear. */
  {
    moz._coreStartAt = Date.now() - 5000;
    moz._failedFast = null;
    moz.onProcExit({ code: 1 });
    ok(!!moz._failedFast && moz._failedFast.code === 1 && moz._failedFast.elapsedMs >= 4000 && moz._failedFast.elapsedMs < 15000,
      'M3: a core exit 5 s after spawn records _failedFast with its exit code',
      JSON.stringify(moz._failedFast));
    resetSvc();
    let refused = null;
    try { await moz.ensureCoreRunning(); } catch (e) { refused = e; }
    ok(!!refused && /press Connect/.test(refused.message) && /exit code 1/.test(refused.message) && S.svcCalls.length === 0,
      'M3: ensureCoreRunning refuses a failedFast core naming the exit code, issuing NO svc call',
      (refused && refused.message) + ' svc=' + S.svcCalls.length);
    moz._coreStartAt = Date.now() - 16000;
    moz._failedFast = null;
    moz.onProcExit({ code: 2 });
    ok(moz._failedFast === null,
      'M3: a core exit 16 s after spawn is NOT a fast failure',
      JSON.stringify(moz._failedFast));
    moz._coreStartAt = Date.now() - 2000;
    moz.onProcExit({ code: 3, cause: 'host-stop' });
    ok(moz._failedFast === null,
      'M3: a host-stop exit is NOT a fast failure, however quick',
      JSON.stringify(moz._failedFast));
    moz._coreStartAt = 0;
    moz.onProcExit({ code: 4 });
    ok(moz._failedFast === null,
      'M3: an exit with no recorded spawn clock is NOT a fast failure',
      JSON.stringify(moz._failedFast));
    const startHead = ctlSrc.slice(ctlSrc.indexOf('async start(extraArgs'), ctlSrc.indexOf('async start(extraArgs') + 600);
    ok(/this\._failedFast = null;/.test(startHead),
      'M3 (source): an explicit user start() clears _failedFast',
      startHead.slice(0, 120));
    moz._failedFast = null;
    moz._coreStartAt = 0;
  }

  /* ============ M3 (host half): the Mozilla stop intercept ============
   * main.js procCall: stopping mozilla POSTs /api/app/exit (3 s)
   * FIRST, then the service stop runs even if the POST fails;
   * stopping any other engine issues no exit POST. The arrow is
   * extracted verbatim from main.js and driven against stubbed
   * mozillaDashboard / procManager. */
  {
    const procArrow = extractFn(mainSrc, 'async (method, params) => {');
    let procCallFn = null;
    eval('procCallFn = ' + procArrow);
    ok(typeof procCallFn === 'function', 'M3 (host): procCall extracts from main.js', '');
    const hostCalls = [];
    let exitFails = false;
    const mozillaDashboard = async (req) => {
      hostCalls.push(['exit', req.method, req.path, req.timeoutMs]);
      if (exitFails) throw new Error('core already gone');
      return { status: 200, json: {}, text: '' };
    };
    const procManager = {
      async stop(name) { hostCalls.push(['stop', name]); return { stopped: name }; },
      async state(name) { return { running: false, name }; },
      async states() { return {}; },
    };
    let stopped = await procCallFn('proc.stop', { name: 'mozilla' });
    ok(JSON.stringify(hostCalls) === JSON.stringify([['exit', 'POST', '/api/app/exit', 3000], ['stop', 'mozilla']]) && stopped && stopped.stopped === 'mozilla',
      'M3 (host): mozilla stop POSTs /api/app/exit (3 s) BEFORE procManager.stop',
      JSON.stringify(hostCalls));
    exitFails = true;
    hostCalls.length = 0;
    stopped = await procCallFn('proc.stop', { name: 'mozilla' });
    ok(JSON.stringify(hostCalls) === JSON.stringify([['exit', 'POST', '/api/app/exit', 3000], ['stop', 'mozilla']]),
      'M3 (host): a failed exit POST still runs the service stop',
      JSON.stringify(hostCalls));
    exitFails = false;
    hostCalls.length = 0;
    stopped = await procCallFn('proc.stop', { name: 'xray' });
    ok(JSON.stringify(hostCalls) === JSON.stringify([['stop', 'xray']]),
      'M3 (host): a non-mozilla stop issues NO exit POST',
      JSON.stringify(hostCalls));
    let unknownErr = null;
    try { await procCallFn('proc.bogus', {}); } catch (e) { unknownErr = e; }
    ok(!!unknownErr && /unknown proc method/.test(unknownErr.message),
      'M3 (host): an unknown proc method throws', unknownErr && unknownErr.message);
  }

  /* ============ L1 (BUILD 2059 Phase 3): lanternLogs() counts ============
   * main.js lanternLogs(): lines counts the lines actually
   * returned and truncated covers BOTH cuts — the 200-line tail
   * and the 64 KiB slice. Extracted verbatim from main.js and
   * driven against a stubbed fs (the real process/path). */
  {
    const fnSrc = extractFn(mainSrc, 'async function lanternLogs() {');
    let lanternLogsFn = null;
    eval('lanternLogsFn = ' + fnSrc);
    ok(typeof lanternLogsFn === 'function', 'L1: lanternLogs extracts from main.js', '');
    const path = { join: (...parts) => parts.join('/') };
    let fileText = '';
    const fs = { promises: {
      readdir: async () => ['lantern.log'],
      stat: async () => ({ mtimeMs: 2 }),
      readFile: async () => fileText,
    } };
    fileText = Array.from({ length: 250 }, (_, i) => 'line ' + i).join('\n');
    let r = await lanternLogsFn();
    ok(r.lines === 200 && r.truncated === true && r.logs.split('\n').length === 200,
      'L1: a 250-line log returns 200 lines, truncated:true',
      'lines=' + r.lines + ' truncated=' + r.truncated);
    fileText = Array.from({ length: 10 }, (_, i) => 'x'.repeat(10240) + '-' + i).join('\n');
    r = await lanternLogsFn();
    ok(r.logs.length === 65536 && r.truncated === true && r.lines === r.logs.split('\n').length,
      'L1: a 100 KiB log is sliced to 64 KiB, lines counts the returned lines, truncated:true',
      'len=' + r.logs.length + ' lines=' + r.lines + ' truncated=' + r.truncated);
    fileText = 'one\ntwo\nthree';
    r = await lanternLogsFn();
    ok(r.lines === 3 && r.truncated === false && r.logs === 'one\ntwo\nthree',
      'L1: a small log returns all its lines, truncated:false',
      JSON.stringify(r));
  }

  console.log('--- part 1 done: ' + count + ' checks, ' + fails + ' failures');
  global.__p1 = { fails, count };
  require('./repair2059-mozilla-acceptance-part2.cjs')({ ok, sleep, extractFn, appSrc, appCss, mainSrc, ctlSrc, EC, CTRLS, moz, S, resetSvc, httpCalls, freshStatus, nowSec })
    .then((r) => { process.exit((fails + ((r && r.fails) || 0)) ? 1 : 0); })
    .catch((e) => { console.error('part2 harness error: ' + (e && e.stack || e)); process.exit(1); });
})();
