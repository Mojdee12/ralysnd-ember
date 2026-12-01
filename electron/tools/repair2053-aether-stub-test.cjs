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

/* ============ fix round — W3 / W4 / C2 ============
 * W3  dead-rung marking precision + TTL.
 * W4  ladder join keyed by networkKey + own-generation
 *     stale checks + finally-cleared flights.
 * C2  settle semantics on the WarpEngine faces (aether +
 *     usque): a stop signalled during a proof is sequenced
 *     AFTER the flight — the flight may settle Connected
 *     (W2/A4 unchanged inside it), then the stop's teardown
 *     is the last word; a stop completed pre-proof means
 *     the connect starts nothing further and settles Idle. */
function freshFace2() {
  const f = freshFace();
  f.registerBudgetMs = 0;
  f._registerFlights = null; f._registerTail = null; f._registerFlight = null;
  f._connectFlight = null;
  window.__emberSettings = {};
  return f;
}
const svcIdx = (pred) => S.svcCalls.findIndex(pred);

async function fixRoundDrives() {
  /* --- W3: total-deadline truncation does NOT mark; a genuine
   * own-budget timeout DOES --- */
  {
    resetS(); const f = freshFace2();
    f.registerRungBudgetMs = 350;      // per-rung seam
    f.registerBudgetMs = 800;          // total seam: rung 2 is truncated by it
    S.registerPlan = () => ({ neverExit: true });
    const made = await f._aetherRegisterLadder(DIR, SEP, EXE, 'netA');
    ok(made === false, 'W3: a ladder of never-exiting rungs exhausts and returns false');
    ok(regStarts() === 2, 'W3: exactly two rungs ran before the total deadline', 'starts=' + regStarts());
    const dead = S.store.get(EC.AETHER_REGISTER_DEAD_KEY + 'netA') || {};
    ok(typeof dead['ech-udp'] === 'number',
      'W3: rung 1 (its OWN 350 ms budget expired, proc still running, polls healthy) IS remembered dead',
      JSON.stringify(dead));
    ok(!('ech-doh' in dead),
      'W3: rung 2 (cut short by the ladder TOTAL deadline, not its own budget) is NOT remembered dead',
      JSON.stringify(dead));
  }

  /* --- W3: a proc.state poll failure does NOT mark --- */
  {
    resetS(); const f = freshFace2();
    f.registerRungBudgetMs = 350;
    const origCall = window.ember.call;
    let failPolls = 1;
    window.ember.call = async (m, p) => {
      if (m === 'proc.state' && p && p.name === 'aether-register' && failPolls > 0) {
        failPolls--;
        throw new Error('stub state boom');
      }
      return origCall(m, p);
    };
    S.registerPlan = (n) => (n === 1 ? { neverExit: true } : { exitAfterMs: 50, exitCode: 0, makeIdentity: true });
    let made = null;
    try { made = await f._aetherRegisterLadder(DIR, SEP, EXE, 'netA'); }
    finally { window.ember.call = origCall; }
    const dead = S.store.get(EC.AETHER_REGISTER_DEAD_KEY + 'netA') || {};
    ok(made === true, 'W3: the ladder still succeeds on the next rung after a poll-failed rung');
    ok(!('ech-udp' in dead),
      'W3: a rung whose proc.state poll FAILED (state unknown ≠ timeout) is NOT remembered dead',
      JSON.stringify(dead));
  }

  /* --- W3: TTL — an entry older than the TTL does not
   * deprioritise and is cleaned from the store --- */
  {
    resetS(); const f = freshFace2();
    ok(EC.AETHER_REGISTER_DEAD_TTL_MS === 24 * 60 * 60 * 1000,
      'W3: the dead-rung TTL is 24 h (deprioritisation is never permanent)');
    S.store.set(EC.AETHER_REGISTER_DEAD_KEY + 'netA',
      { 'ech-udp': Date.now() - (EC.AETHER_REGISTER_DEAD_TTL_MS + 60000) });
    S.registerPlan = () => ({ exitAfterMs: 50, exitCode: 0, makeIdentity: true });
    const made = await f._aetherRegisterLadder(DIR, SEP, EXE, 'netA');
    const firstStart = S.svcCalls.find((c) => c.method === 'proc.start' && c.params.name === 'aether-register');
    ok(made === true && !!firstStart && (firstStart.params.args || []).includes('udp://1.1.1.1'),
      'W3: an entry older than the TTL does NOT deprioritise — ech-udp (canonical first) is tried first',
      firstStart ? JSON.stringify(firstStart.params.args) : 'no register start');
    const deadAfter = S.store.get(EC.AETHER_REGISTER_DEAD_KEY + 'netA') || {};
    ok(!('ech-udp' in deadAfter), 'W3: the stale entry is cleaned from the store on read',
      JSON.stringify(deadAfter));
  }

  /* --- W4: different networkKeys do NOT share one ladder run --- */
  {
    resetS(); const f = freshFace2();
    S.registerPlan = () => ({ exitAfterMs: 300, exitCode: 0, makeIdentity: true });
    let aSettled = false, bStartedAfterA = false;
    S.onRegisterStart = (n) => { if (n === 2) bStartedAfterA = aSettled; };
    const pA = f._aetherRegisterLadder(DIR, SEP, EXE, 'netA');
    const pB = f._aetherRegisterLadder(DIR, SEP, EXE, 'netB');
    ok(pA !== pB, 'W4: entries with different networkKeys do NOT share one ladder promise');
    pA.then(() => { aSettled = true; });
    const [rA, rB] = await Promise.all([pA, pB]);
    ok(rA === true && rB === true, 'W4: both keyed ladders complete with their own runs');
    ok(regStarts() === 2, 'W4: total register proc starts = one per ladder (2 keys → 2 starts)',
      'starts=' + regStarts());
    ok(bStartedAfterA, 'W4: the second key\'s ladder starts only AFTER the first settles (chained, never concurrent)');
    ok(S.store.get('aetherRegisterRung:netB') != null,
      'W4: the second ladder wrote its remembered rung under its OWN networkKey');
  }

  /* --- W4: a newer caller overwriting the shared _aetherGen
   * slot does not cancel caller A's joined ladder --- */
  {
    resetS(); const f = freshFace2();
    f._aetherGen = f._gen.capture();   // caller A's connect context
    S.registerPlan = (n) => (n === 1 ? { exitAfterMs: 50, exitCode: 1 } : { exitAfterMs: 50, exitCode: 0, makeIdentity: true });
    const lp = f._aetherRegisterLadder(DIR, SEP, EXE, 'netA');
    lp.catch(() => {});
    await sleep(200);
    /* Caller B's arrival overwrites the shared slot with a
     * foreign generation token (what a newer connect does to
     * this._aetherGen). A's ladder must judge by the
     * generation captured at ITS OWN start — still current,
     * because the engine generation itself never moved. */
    f._aetherGen = f._gen.capture() + 999;
    let err = null;
    const made = await lp.then((v) => v, (e) => { err = e; return null; });
    ok(!err && made === true,
      'W4: a supersede writing the shared _aetherGen slot does NOT cancel caller A\'s joined ladder (own captured generation governs)',
      err && err.message);
    ok(regStarts() === 2, 'W4: the joined ladder ran both rungs to its own success', 'starts=' + regStarts());
  }

  /* --- W4: a settled (rejected) flight never wedges the key --- */
  {
    resetS(); const f = freshFace2();
    S.registerPlan = () => ({ exitAfterMs: 50, exitCode: 0, makeIdentity: true });
    const lp = f._aetherRegisterLadder(DIR, SEP, EXE, 'netA');
    lp.catch(() => {});
    f._gen.bump();   // supersede the ladder's own generation → it settles cancelled
    let err = null;
    await lp.then(() => {}, (e) => { err = e; });
    ok(!!err && err.cancelled === true, 'W4: a ladder whose OWN generation was superseded settles cancelled',
      err && err.message);
    let again = null, againErr = null;
    await f._aetherRegisterLadder(DIR, SEP, EXE, 'netA').then((v) => { again = v; }, (e) => { againErr = e; });
    ok(again === true && regStarts() === 1,
      'W4: after the rejected flight the entry is cleared (finally) — a fresh same-key ladder runs',
      'starts=' + regStarts() + (againErr ? ' err=' + againErr.message : ''));
  }

  /* --- C2(a) Aether face: stop signalled DURING the carrier
   * proof → flight settles, THEN teardown; final Idle --- */
  {
    resetS(); const f = freshFace2();
    S.identityValid = true;            // registration skipped; the carrier proof is the flight
    S.tunnelState = 'running';
    window.ember.fetchText = async () => ({ ok: true, text: 'x' });
    let stopP = null;
    S.onFirstProbe = () => { if (!stopP) { stopP = f.stop(); stopP.catch(() => {}); } };
    const rung = EC.MASQUE_RUNGS[0];
    void rung;
    const iv = setInterval(() => {
      if (S.procs.has('aether')) f.aetherStage = 'connected';
    }, 25);
    let startErr = null;
    try {
      await f.start([], null, { proxyMode: false }).then(() => {}, (e) => { startErr = e; });
    } finally { clearInterval(iv); }
    ok(!startErr, 'C2(a) aether: inside the flight the proven carrier rung still wins (A4) — the connect settles',
      startErr && startErr.message);
    ok(!!stopP, 'C2(a) aether: the stop was signalled during the data proof');
    if (stopP) await stopP;
    const provenIdx = svcIdx((c) => c.method === 'shell.log' && /gate aether result=proven/.test(String(c.params.line || '')));
    const tunStartIdx = svcIdx((c) => c.method === 'tun.start');
    const tunStopIdx = svcIdx((c) => c.method === 'tun.stop');
    const procStopIdx = svcIdx((c) => c.method === 'proc.stop' && c.params.name === 'aether');
    ok(provenIdx >= 0 && tunStartIdx >= 0,
      'C2(a) aether: the flight completed its gate and raised the TUN after its proof (overtake, as before)');
    ok(tunStopIdx > tunStartIdx && procStopIdx > tunStartIdx,
      'C2(a) aether: the stop\'s teardown (tun.stop + proc.stop) executed AFTER the flight raised the TUN — the stop is the last word');
    ok(EC.engineState.get('emberwarp') === 'Idle' && f.running === false,
      'C2(a) aether: final state Idle, core stopped — never Connected-at-rest',
      'word=' + EC.engineState.get('emberwarp') + ' running=' + f.running);
    delete window.ember.fetchText;
  }

  /* --- C2(a) usque face: same sequencing through the same
   * WarpEngine.stop --- */
  {
    resetS(); const f = freshFace2();
    window.__emberSettings = { emberwarpEngine: 'usque' };
    S.store.set('usqueRegistered', true);
    window.ember.fetchText = async () => ({ ok: true, text: 'x' });
    let stopP = null;
    window.ember.speedTest = async () => {
      if (!stopP) { stopP = f.stop(); stopP.catch(() => {}); }
      f.usqueTunnelOk = true;
      return { ok: true };
    };
    let startErr = null;
    await f.start([], null, { proxyMode: false }).then(() => {}, (e) => { startErr = e; });
    ok(!startErr, 'C2(a) usque: inside the flight the passing tunnel proof still wins (W2) — the connect settles',
      startErr && startErr.message);
    ok(!!stopP, 'C2(a) usque: the stop was signalled during the tunnel proof');
    if (stopP) await stopP;
    const provenIdx = svcIdx((c) => c.method === 'shell.log' && /gate usque result=proven/.test(String(c.params.line || '')));
    const tunStopIdx = svcIdx((c) => c.method === 'tun.stop');
    const procStopIdx = svcIdx((c) => c.method === 'proc.stop' && c.params.name === 'usque');
    ok(provenIdx >= 0 && tunStopIdx >= 0 && procStopIdx > provenIdx,
      'C2(a) usque: the stop\'s teardown executed AFTER the proof — the stop is the last word');
    ok(EC.engineState.get('emberwarp') === 'Idle' && f.running === false,
      'C2(a) usque: final state Idle — never Connected-at-rest',
      'word=' + EC.engineState.get('emberwarp') + ' running=' + f.running);
    delete window.ember.fetchText;
    delete window.ember.speedTest;
    window.__emberSettings = {};
  }

  /* --- C2(b) Aether face: a stop that completes while the
   * connect is still pre-proof (register phase) → nothing
   * further is started, the connect settles Idle --- */
  {
    resetS(); const f = freshFace2();
    S.identityValid = false;
    S.registerPlan = () => ({ exitAfterMs: 50, exitCode: 0, makeIdentity: true });
    const sp = f.start([], null, { proxyMode: false });
    sp.catch(() => {});
    await sleep(150);   // the register ladder is mid-flight; no carrier proof has begun
    await f.stop();     // completes FIRST (the flight settles from its banked registration)
    let startErr = null;
    await sp.then(() => {}, (e) => { startErr = e; });
    ok(!S.svcCalls.some((c) => c.method === 'proc.start' && c.params.name === 'aether'),
      'C2(b) aether: after the completed stop the connect starts NOTHING further (no carrier proc.start)');
    ok(!S.svcCalls.some((c) => c.method === 'tun.start'),
      'C2(b) aether: no TUN is raised after the completed stop');
    ok(EC.engineState.get('emberwarp') === 'Idle' && f.running === false,
      'C2(b) aether: the connect settles Idle (banked registration, no Connected)',
      'word=' + EC.engineState.get('emberwarp') + (startErr ? ' err=' + startErr.message : ''));
  }
}

/* ============ NC-1 fix round 2 — the stopping fence (WarpEngine faces) ============
 * A start issued DURING WarpEngine.stop's teardown window must
 * not begin its first proc.start until the stop has fully
 * settled (including the finally's register/exit stops, which
 * therefore can never land on the new flight's procs), the
 * final state must be the start's (Connected), and no
 * proc.stop for the tunnel proc may land after the start. */
async function nc1Drives() {
  resetS(); const f = freshFace2();
  f._stopFlight = null;
  S.identityValid = true;            // registration skipped; the carrier start is the flight
  S.tunnelState = 'running';
  window.ember.fetchText = async () => ({ ok: true, text: 'x' });
  const aetherStarts = () => S.svcCalls.filter((c) => c.method === 'proc.start' && c.params.name === 'aether').length;
  /* The carrier stage reaches 'connected' as its proc starts
   * (the C2(a) aether drive's discipline). */
  const iv = setInterval(() => {
    if (S.procs.has('aether')) f.aetherStage = 'connected';
  }, 25);
  let startErr = null;
  try {
    await f.start([], null, { proxyMode: true }).then(() => {}, (e) => { startErr = e; });
  } finally { clearInterval(iv); }
  ok(!startErr && f.running === true,
    'NC-1 aether: the initial start connects', startErr && startErr.message);
  ok(aetherStarts() === 1, 'NC-1 aether: exactly one carrier proc.start so far', 'starts=' + aetherStarts());
  let releaseStop = null, stopGateArmed = true;
  const gateP = new Promise((r) => { releaseStop = r; });
  const origCall = window.ember.call;
  window.ember.call = async (m, p) => {
    if (m === 'proc.stop' && p && p.name === 'aether' && stopGateArmed) await gateP;
    return origCall(m, p);
  };
  let stopSettled = false;
  const stopP = f.stop();
  stopP.then(() => { stopSettled = true; }, () => { stopSettled = true; });
  await sleep(40);   // the stop is inside its teardown window (proc.stop 'aether' gated)
  const startP = f.start([], null, { proxyMode: true });
  startP.catch(() => {});
  await sleep(80);
  ok(aetherStarts() === 1 && !stopSettled,
    'NC-1 aether: a start issued DURING the stop window does not begin (no proc.start) until the stop settles',
    'starts during window=' + aetherStarts() + ' stopSettled=' + stopSettled);
  const iv2 = setInterval(() => {
    if (S.procs.has('aether')) f.aetherStage = 'connected';
  }, 25);
  releaseStop();
  await stopP;
  startErr = null;
  try {
    await startP.then(() => {}, (e) => { startErr = e; });
  } finally { clearInterval(iv2); }
  window.ember.call = origCall; stopGateArmed = false;
  ok(!startErr, 'NC-1 aether: the chained start completes without error', startErr && startErr.message);
  const idx = S.svcCalls.map((c, i) => [c, i]);
  const lastStartIdx = idx.filter(([c]) => c.method === 'proc.start' && c.params.name === 'aether').pop();
  const stopsAfter = lastStartIdx
    ? idx.filter(([c, i]) => i > lastStartIdx[1] && c.method === 'proc.stop' && c.params.name === 'aether') : [1];
  ok(!!lastStartIdx && stopsAfter.length === 0,
    'NC-1 aether: no proc.stop for the tunnel proc lands after the chained start\'s proc.start');
  ok(f.running === true && EC.engineState.get('emberwarp') === 'Connected',
    'NC-1 aether: the final state is the start\'s (Connected)',
    'word=' + EC.engineState.get('emberwarp') + ' running=' + f.running);
  await f.stop().catch(() => {});
  delete window.ember.fetchText;
}

(async () => {
  await drives();
  await fixRoundDrives();
  await nc1Drives();
  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('suite crashed: ' + (e && e.stack || e)); process.exit(2); });
