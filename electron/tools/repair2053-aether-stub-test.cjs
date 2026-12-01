'use strict';
/* BUILD 2053 (Aether) — the repair locks for A1–A4.
 *
 *   A1  register-ladder single-flight: two concurrent ladder
 *       entries spawn ONE 'aether-register' proc and resolve
 *       with the same outcome (the host's REFUSED 'already
 *       running' can never surface from a join); a
 *       disconnect/stop during registration stops the
 *       'aether-register' proc by name.
 *   A2  no raw transport text on user surfaces: the shared
 *       stripTransportText helper in app.js peels IPC
 *       wrappers / 'svc:call' / verb plumbing; showSvcError
 *       and the endpoint-scan note route through it; the
 *       toggleConnect FAILED log line keeps the RAW text.
 *   A3  ladder economics: AETHER_REGISTER_RUNG_BUDGET_MS
 *       holds ≥ 2 full core API attempts (2 × 20 s) + ECH
 *       headroom (≥ 50 s); AETHER_REGISTER_BUDGET_MS holds
 *       the honest 6-rung sum; per-network DEAD-rung memory
 *       (timeout class only) deprioritises dead rungs on
 *       later connects on the same network — order
 *       [winner, plain, …live, …dead]; an unknown network
 *       keeps the canonical AETHER_REGISTER_RUNGS order.
 *   A4  banked registration wins: a registration that
 *       succeeded while its connect was superseded settles
 *       the connect Idle (no throw, word not Failed), the
 *       identity stays banked, and the next connect skips
 *       registration. Sibling sites: waitAetherStage's
 *       reached-'connected' beats a mid-wait cancel; the
 *       data-probe settle retry keys on the reached stage.
 *
 * Harness mirrors repair2053-warp-stub-test.cjs: controllers
 * .js is eval'd over a stubbed window.ember bridge whose
 * proc.start REFUSES a duplicate live proc name exactly like
 * electron/host/proc-manager.js:180-181.
 *
 * RED/GREEN: tree-relative — copy into a 47bfe0b (2052)
 * worktree's electron/tools/ and it runs against the 2052
 * sources, where every A1–A4 check fails on the convicted
 * behaviour. Run: node electron/tools/repair2053-aether-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const toolsDir = __dirname;
const electronDir = path.join(toolsDir, '..');
const rendererDir = path.join(electronDir, 'renderer');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VALID_IDENTITY = [
  'device_id = "395d2dba-1fe0-4ef5-9de2-a84c005c4d31"',
  'cert_pem = "-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----"',
  'key_pem = "-----BEGIN PRIVATE KEY-----\nMIIBfake\n-----END PRIVATE KEY-----"',
].join('\n');
const DIR = 'C:\\ud\\aether-ralysnd', SEP = '\\', EXE = 'C:\\app\\aether\\aether.exe';

/* ================= shared stub bridge ================= */
const S = {
  svcCalls: [], shellLogs: [], store: new Map(), refusals: [],
  procs: new Map(), identityValid: false,
  registerStarts: 0, registerPlan: null, onRegisterStart: null,
  tunnelState: 'running',           // proc.state shape for 'aether'
  probeRequests: 0, probeFailFirst: 0, onFirstProbe: null,
};
async function svcStub(method, params) {
  S.svcCalls.push({ method, params });
  if (method === 'shell.log') { S.shellLogs.push(String(params.line)); return { ok: true }; }
  if (method === 'proc.start') {
    const name = params.name;
    const existing = S.procs.get(name);
    if (existing && existing.running) {
      /* electron/host/proc-manager.js:180-181, verbatim shape. */
      const e = new Error(name + ' is already running');
      S.refusals.push(e.message);
      throw e;
    }
    if (name === 'aether-register') {
      S.registerStarts++;
      const plan = (typeof S.registerPlan === 'function')
        ? (S.registerPlan(S.registerStarts) || {}) : {};
      S.procs.set(name, {
        running: true, stopped: false,
        exitAt: plan.neverExit ? Infinity : Date.now() + (plan.exitAfterMs || 0),
        exitCode: plan.exitCode === undefined ? 0 : plan.exitCode,
        makeIdentity: !!plan.makeIdentity,
      });
      if (typeof S.onRegisterStart === 'function') S.onRegisterStart(S.registerStarts);
    } else {
      S.procs.set(name, { running: true, stopped: false, exitAt: Infinity, exitCode: 0 });
    }
    return { ok: true };
  }
  if (method === 'proc.state') {
    const name = params.name;
    if (name === 'aether' && S.tunnelState === 'exited1') return { running: false, exitCode: 1 };
    const rec = S.procs.get(name);
    if (!rec) return { running: false };
    if (rec.running && Date.now() >= rec.exitAt) {
      rec.running = false;
      if (rec.makeIdentity) S.identityValid = true;
      return { running: false, exitCode: rec.exitCode };
    }
    if (!rec.running) return { running: false, exitCode: rec.exitCode === undefined ? -1 : rec.exitCode };
    return { running: true };
  }
  if (method === 'proc.stop') {
    const rec = S.procs.get(params.name);
    if (rec) { rec.running = false; rec.stopped = true; if (rec.exitCode === 0 && rec.exitAt === Infinity) rec.exitCode = -1; }
    return { ok: true };
  }
  if (method === 'tun.state') return { state: 'up' };
  return { ok: true };
}
function resetS() {
  S.svcCalls = []; S.shellLogs = []; S.store = new Map(); S.refusals = [];
  S.procs = new Map(); S.identityValid = false;
  S.registerStarts = 0; S.registerPlan = null; S.onRegisterStart = null;
  S.tunnelState = 'running';
  S.probeRequests = 0; S.probeFailFirst = 0; S.onFirstProbe = null;
}
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: {},
  ember: {
    call: svcStub,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: {
      get: async (k) => (S.store.has(k) ? S.store.get(k) : null),
      set: async (k, v) => { S.store.set(k, v); },
    },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    aetherNetworkInfo: async () => ({ key: 'netA', hasIpv6Route: false }),
    aetherReadIdentity: async () => (S.identityValid ? VALID_IDENTITY : null),
    aetherProbe: async (opts) => {
      S.probeRequests++;
      if (S.probeRequests === 1 && typeof S.onFirstProbe === 'function') S.onFirstProbe();
      if (S.probeRequests <= S.probeFailFirst) return { ok: false, error: 'probe boom' };
      const url = String((opts && opts.url) || '');
      if (url.includes('cdn-cgi/trace')) return { ok: true, status: 200, text: 'fl=1\nwarp=on\n' };
      if (opts && opts.method === 'POST') return { ok: true, status: 200, text: String(opts.body || '') };
      if (url.includes('__down')) return { ok: true, status: 200, bytes: 65536 };
      return { ok: true, status: 204 };
    },
    onEvent: () => {},
  },
};
eval(ctlSrc);
const EC = global.window.EmberControllers;
const CTRLS = EC && EC.controllers;
const face = CTRLS && CTRLS.emberwarp;
function freshFace() {
  face.cfg = { ...EC.ENGINE_CFG.aether };
  face._aetherGen = face._gen.capture();
  face.registerRungBudgetMs = 0;
  face.aetherStageBudgetMs = 0;
  face.probeRetryDelayMs = 0;
  face.traceBudgetMs = 0; face.tracePauseMs = 0;
  face.aetherStage = 'idle';
  EC.engineState.set('emberwarp', 'Idle');
  EC.engineState.set('masque', 'Idle');
  return face;
}
const regStarts = () => S.svcCalls.filter((c) => c.method === 'proc.start' && c.params.name === 'aether-register').length;

/* ================= A2 — stripTransportText (app.js) ================= */
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return null;
  let depth = 0, j = src.indexOf('{', i);
  const start = j;
  for (; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (!depth) return src.slice(i, j + 1); }
  }
  return null;
}
{
  global.ENGINE_LABEL = { emberwarp: 'EmberWarp' };
  const stripSrc = extractFn(appSrc, 'stripTransportText');
  ok(!!stripSrc, 'A2: app.js defines the shared stripTransportText helper');
  let strip = null, ufft = null;
  if (stripSrc) {
    strip = eval('(' + stripSrc + ')');
    const uSrc = extractFn(appSrc, 'userFacingFailureText');
    if (uSrc) ufft = eval('(function (stripTransportText) { return (' + uSrc + '); })')(strip);
  }
  if (strip) {
    const raw = "Error invoking remote method 'svc:call': Error: aether-register is already running";
    const out = strip(raw);
    ok(out === 'aether-register is already running',
      'A2: the convicted raw IPC text renders peeled', JSON.stringify(out));
    ok(!/svc:call|invoking remote method/.test(out),
      'A2: no svc:call / invoking-remote-method plumbing survives');
    ok(strip('Aether identity could not be made on this network.') ===
      'Aether identity could not be made on this network.',
      'A2: a plain engine sentence passes through untouched');
    const mid = strip("proc.start failed: Error invoking remote method 'svc:call': Error: boom");
    ok(!/svc:call|invoking remote method/.test(mid) && /boom/.test(mid),
      'A2: a wrapper carried mid-string is peeled too', JSON.stringify(mid));
  }
  if (ufft) {
    const out = ufft('emberwarp',
      new Error("Error invoking remote method 'svc:call': Error: aether-register is already running"), null);
    ok(!/svc:call|invoking remote method|already running/.test(out) && /did not answer in time/.test(out),
      'A2: userFacingFailureText still answers transport text with the plain sentence', JSON.stringify(out));
  }
  const svcErr = extractFn(appSrc, 'showSvcError') || '';
  ok(/stripTransportText\(/.test(svcErr),
    'A2: showSvcError normalises centrally (every caller benefits without individual edits)');
  ok(/note\(stripTransportText\(/.test(appSrc),
    'A2: the endpoint-scan note routes through stripTransportText');
  const failedLine = (appSrc.split('\n').find((l) => l.includes("shellLog('shell toggleConnect FAILED")) || '');
  ok(/e\.message \? e\.message : String\(e\)/.test(failedLine) && !/stripTransportText/.test(failedLine),
    'A2: the toggleConnect FAILED log line keeps the RAW e.message (logs keep raw)');
}

/* ================= A3 — constants + ordering (pure) ================= */
{
  ok(typeof EC.AETHER_REGISTER_RUNG_BUDGET_MS === 'number',
    'A3: AETHER_REGISTER_RUNG_BUDGET_MS is exported for the lock');
  ok(EC.AETHER_REGISTER_RUNG_BUDGET_MS >= 50000,
    'A3: rung budget ≥ 50 s (was 35 s — less than two core attempts)',
    'got ' + EC.AETHER_REGISTER_RUNG_BUDGET_MS);
  ok(EC.AETHER_REGISTER_RUNG_BUDGET_MS >= 2 * 20000 + 10000,
    'A3: rung budget holds ≥ 2 full core API attempts (2 × 20 s) + ≥ 10 s ECH/spawn headroom');
  ok(EC.AETHER_REGISTER_BUDGET_MS >= EC.AETHER_REGISTER_RUNGS.length * EC.AETHER_REGISTER_RUNG_BUDGET_MS,
    'A3: total budget holds the honest ladder sum (6 rungs × rung budget)',
    'total=' + EC.AETHER_REGISTER_BUDGET_MS + ' sum=' +
      (EC.AETHER_REGISTER_RUNGS.length * EC.AETHER_REGISTER_RUNG_BUDGET_MS));
  const keys = (rungs) => rungs.map((r) => r.key);
  const canonical = EC.AETHER_REGISTER_RUNGS.map((r) => r.key);
  ok(JSON.stringify(keys(EC.aetherRegisterLadder(null))) === JSON.stringify(canonical),
    'A3: an unknown network keeps the canonical AETHER_REGISTER_RUNGS order');
  ok(JSON.stringify(keys(EC.aetherRegisterLadder('ech-tcp', ['ech-udp', 'semipy']))) ===
    JSON.stringify(['ech-tcp', 'plain', 'ech-doh', 'tlshello', 'ech-udp', 'semipy']),
    'A3: with a dead set, order = [winner, plain, …live, …dead last]');
  ok(JSON.stringify(keys(EC.aetherRegisterLadder(null, ['ech-udp', 'ech-doh']))) ===
    JSON.stringify(['plain', 'ech-tcp', 'semipy', 'tlshello', 'ech-udp', 'ech-doh']),
    'A3: with a dead set and no winner, plain leads and dead rungs go last');
}

/* ================= A1/A3/A4 — behavioural drives ================= */
async function drives() {
  ok(!!face, 'harness: controllers load with the emberwarp face');
  if (!face) return;

  /* --- A1: two concurrent ladder entries → ONE proc --- */
  {
    resetS(); freshFace();
    S.registerPlan = () => ({ exitAfterMs: 1300, exitCode: 0, makeIdentity: true });
    let rejection = null;
    const both = Promise.all([
      face._aetherRegisterLadder(DIR, SEP, EXE, 'netA'),
      face._aetherRegisterLadder(DIR, SEP, EXE, 'netA'),
    ]).then((r) => r, (e) => { rejection = e; return null; });
    const res = await both;
    ok(!rejection && Array.isArray(res) && res[0] === true && res[1] === true,
      'A1: two concurrent ladder entries JOIN — both resolve with the same outcome (true)',
      rejection ? String(rejection.message || rejection) : JSON.stringify(res));
    ok(regStarts() === 1,
      'A1: exactly ONE proc.start \'aether-register\' for two concurrent entries', 'starts=' + regStarts());
    ok(S.refusals.length === 0,
      'A1: the host REFUSED error never surfaces from a join', S.refusals.join(' | '));
  }

  /* --- A1: disconnect during registration stops the register proc --- */
  {
    resetS(); freshFace();
    S.registerPlan = () => ({ neverExit: true });
    const lp = face._aetherRegisterLadder(DIR, SEP, EXE, 'netA');
    lp.catch(() => {});
    await sleep(250);
    await face.stop().catch(() => {});
    ok(S.svcCalls.some((c) => c.method === 'proc.stop' && c.params.name === 'aether-register'),
      'A1: disconnect/stop during registration calls proc.stop with \'aether-register\'');
    await Promise.race([lp.catch(() => {}), sleep(3000)]);
  }

  /* --- A3: a budget-exhausted rung is remembered dead; the winner is stored --- */
  {
    resetS(); freshFace();
    face.registerRungBudgetMs = 600;   // the per-rung test seam
    S.registerPlan = (n) => (n === 1 ? { neverExit: true } : { exitAfterMs: 50, exitCode: 0, makeIdentity: true });
    const made = await face._aetherRegisterLadder(DIR, SEP, EXE, 'netA');
    ok(made === true, 'A3: the ladder still succeeds on the next rung after a timeout');
    const dead = S.store.get(EC.AETHER_REGISTER_DEAD_KEY + 'netA');
    ok(!!dead && typeof dead['ech-udp'] === 'number' && dead['ech-udp'] > 0,
      'A3: the budget-exhausted rung (ech-udp) is remembered dead, timestamped, per network',
      JSON.stringify(dead));
    ok(S.store.get('aetherRegisterRung:netA') === 'ech-doh',
      'A3: the winning rung (ech-doh) is remembered as before');
    ok(!!dead && !('ech-doh' in dead),
      'A3: the winning rung is NOT in the dead set');
  }

  /* --- A3: a FAST failure is not a timeout — not remembered dead --- */
  {
    resetS(); freshFace();
    face.registerRungBudgetMs = 600;
    S.registerPlan = (n) => (n === 1 ? { exitAfterMs: 50, exitCode: 1 } : { exitAfterMs: 50, exitCode: 0, makeIdentity: true });
    const made = await face._aetherRegisterLadder(DIR, SEP, EXE, 'netA');
    const dead = S.store.get(EC.AETHER_REGISTER_DEAD_KEY + 'netA');
    ok(made === true && (!dead || !('ech-udp' in dead)),
      'A3: a fast nonzero exit (ECH killed quickly) is NOT remembered dead — timeout class only',
      JSON.stringify(dead));
  }

  /* --- A4: waitAetherStage — reached 'connected' beats a mid-wait cancel --- */
  {
    resetS(); freshFace();
    face.aetherStage = 'connected';
    const gen = face._gen.capture();
    face._gen.bump();   // the cancel lands mid-wait, after the stage was reached
    let threw = null;
    await face.waitAetherStage('turbo', gen).then(() => {}, (e) => { threw = e; });
    ok(!threw, 'A4: waitAetherStage returns on a REACHED \'connected\' stage despite a stale generation',
      threw && threw.message);
    face.aetherStage = 'starting';
    let threw2 = null;
    await face.waitAetherStage('turbo', gen).then(() => {}, (e) => { threw2 = e; });
    ok(!!threw2 && threw2.cancelled === true,
      'A4: the stale guard still fires BEFORE any success (stage short of connected)');
  }

  /* --- A4: the settle retry keys on the reached stage (believe site) --- */
  {
    resetS(); freshFace();
    face.probeRetryDelayMs = 10;
    const gen = face._gen.bump(); face._aetherGen = gen;
    S.probeFailFirst = 2;   // the first data probe fails on both 204 URLs
    S.onFirstProbe = () => { face._gen.bump(); };   // the cancel lands DURING that probe
    S.tunnelState = 'running';
    /* Drive the rung the way _aetherBringUpRung's caller does:
     * the core's stage reaches 'connected' as its proc starts. */
    const origStart = svcStub;
    void origStart;
    const rung = EC.MASQUE_RUNGS[0];
    const p = (async () => {
      /* stage reaches connected while the rung's proc starts */
      const iv = setInterval(() => {
        if (S.procs.has('aether')) { face.aetherStage = 'connected'; clearInterval(iv); }
      }, 25);
      try { return await face._aetherBringUpRung(DIR, SEP, EXE, 'turbo', rung, true, gen); }
      finally { clearInterval(iv); }
    })();
    const outcome = await p;
    ok(!!outcome && outcome.error === null,
      'A4: a rung whose stage reached \'connected\' earns its settle retry despite a mid-probe cancel — rung succeeds',
      outcome && outcome.error);
  }

  /* --- A4: banked registration — superseded connect settles Idle --- */
  {
    resetS(); freshFace();
    S.tunnelState = 'exited1';   // any later carrier rung fails fast; none should be reached
    S.registerPlan = () => ({ exitAfterMs: 300, exitCode: 0, makeIdentity: true });
    S.onRegisterStart = () => { setTimeout(() => { face._gen.bump(); }, 120); };
    let rejection = null;
    await face.start([], null, { proxyMode: true }).then(() => {}, (e) => { rejection = e; });
    ok(!rejection,
      'A4: registration banked by a superseded connect — the connect RESOLVES (no error thrown to the user)',
      rejection && rejection.message);
    ok(EC.engineState.get('emberwarp') === 'Idle',
      'A4: the superseded connect settles word Idle, NOT Failed',
      'word=' + EC.engineState.get('emberwarp'));
    ok(S.store.get('aetherRegistered') === true && S.identityValid === true,
      'A4: the registration is BANKED (aetherRegistered set, identity valid)');
    ok(S.shellLogs.some((l) => /identity banked by a superseded connect/.test(l)),
      'A4: the banked settle is logged');
    /* The newest connect intent proceeds and finds the identity valid. */
    const before = regStarts();
    await face.start([], null, { proxyMode: true }).then(() => {}, () => {});
    ok(regStarts() === before,
      'A4: a subsequent connect SKIPS registration (identity already valid)',
      'register starts before=' + before + ' after=' + regStarts());
    await face.stop().catch(() => {});
  }
}

(async () => {
  await drives();
  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('suite crashed: ' + (e && e.stack || e)); process.exit(2); });
