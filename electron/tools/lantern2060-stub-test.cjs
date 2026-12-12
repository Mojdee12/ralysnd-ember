'use strict';
/* BUILD 2060 — Lantern KEEP-VERBATIM contract suite (engine-2060-lantern).
 * Proves the radiance v10.0.5-beta.1 integration carried from v2059
 * (fe6979e) still connects / disconnects / reports status through the
 * REAL renderer code against the REAL host manager, with the REAL
 * radiance wire shapes (bare-string /vpn/status), and that the keep
 * is byte-identical to v2059 except for this file itself.
 *
 * Method (reverse_engineering skill): every kept line ties to a
 * concrete anchor (file + function/line); confirmed findings are
 * separated from inferences; live connect on the owner's PC and
 * real speed are UNPROVEN by definition and are listed as such in
 * build2060-lantern-log.md — never claimed here.
 *
 * Parts:
 *   A. Manager level — the real LanternManager with scripted seams
 *      (fake proc/adapter/transport, after lantern2050-stub-test).
 *   B. Renderer level — the real controllers.js LanternEngine under
 *      the stub host (repair2048g shape) with a scriptable daemon.
 *   C. Source locks — the fetch/build recipes, the route table, the
 *      wiring, and SHA-256 hash locks on the four Lantern-owned
 *      files (byte-identical to v2059 fe6979e).
 * BUILD 2067 fix ADV2-1/2/3 locks R40-R42: funnel cancelled
 * paint ownership (exact held-stats shape + genuine-cancel
 * negative + mutation), tracked cycle pick gating (+ direct
 * -call mutation), re-up inversion re-disconnect (+ no
 * -floating negative).
 * BUILD 2067 fix ADV3-4 locks R43: funnel disconnect/cancel
 * cleanup token recheck after the hop-stop await + session
 * identity end (stale disconnect/cancel after reconnect,
 * genuine negatives, failed-reconnect no-leak, mutation).
 * BUILD 2067 fix A2-H1 locks R22-R31: user cancel during
 * traffic proof (ok/inconclusive, proof read + adapterStats),
 * held terminal/non-terminal poll, budget expiry, start
 * failure/pick/entry — stale attempt settles cancelled and
 * paints nothing over the cancel's Idle; negative controls
 * R22b/R25b prove live proof/inconclusive still paint.
 * Run: node electron/tools/lantern2060-stub-test.cjs (exit 0 = gate). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const rootDir = path.join(__dirname, '..', '..');
const hostDir = path.join(__dirname, '..', 'host');
const rendererDir = path.join(__dirname, '..', 'renderer');
const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { LanternManager, ALLOWLIST, validateLanternDataPath, isLanternDataPath,
  lanternPrincipalsFor, directorySecurity } =
  require(path.join(hostDir, 'lantern-manager'));
const { startStubHost } = require('./http-stub-host.cjs');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (buf) => crypto.createHash('sha256').update(
  /* BUILD 2060 fix: hash the LF-normalized content, not the raw
   * bytes — a Windows checkout converts these text files to CRLF
   * and the raw hash then differs from the pinned LF hash even
   * though the content is identical (CI 48586245989 failed all
   * four S10 locks on CRLF bytes). The lock is about content. */
  buf.toString('utf8').replace(/\r\n/g, '\n')).digest('hex');
const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

/* ================= Part A: manager level ================= */
const HOST_SID = 'S-1-5-21-1111111111-2222222222-3333333333-1001';
const FOREIGN_SID = 'S-1-5-21-9999999999-8888888888-7777777777-1001';
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lan2060-')); }
function installRoot() {
  const r = tmpDir();
  fs.mkdirSync(path.join(r, 'lantern'), { recursive: true });
  fs.writeFileSync(path.join(r, 'lantern', 'lanternd.exe'), 'fake');
  return r;
}
function fakeAdapter(owner) {
  const state = { owner };
  return {
    enablePrivileges() { return null; },
    inspect(dir) {
      let st;
      try { st = fs.lstatSync(dir); } catch { return { exists: false }; }
      return { exists: true, isDir: st.isDirectory(), isReparse: st.isSymbolicLink(), owner: state.owner };
    },
    create(dir) { fs.mkdirSync(dir, { recursive: true }); return true; },
    repair() { state.owner = HOST_SID; return null; },
    owner() { return state.owner; },
  };
}
function fakeProc(running) {
  const rec = { starts: [], stops: [] };
  const state = { name: 'lanternd', running: !!running, pid: running ? 4242 : 0, exitCode: -1, exited: !running };
  return { rec,
    async start(spec) { rec.starts.push(spec); state.running = true; state.pid = 4242; state.exited = false; return Object.assign({}, state); },
    async stop(name) { rec.stops.push(name); state.running = false; state.exited = true; return Object.assign({}, state); },
    state(name) { return Object.assign({}, state, { name }); } };
}
function makeMgr(over) {
  over = over || {};
  const programData = tmpDir();
  const mgr = new LanternManager(Object.assign({
    corePaths: createCorePaths(installRoot()),
    log: { log: () => {} },
    procManager: fakeProc(false),
    env: { ProgramData: programData },
    platform: 'linux',
    dirAdapter: fakeAdapter(HOST_SID),
    currentPrincipal: () => ({ sid: HOST_SID, elevatedAdmin: true }),
    authenticate: async () => null,
    dialPipe: async () => ({ destroy() {} }),
    transportFactory: { send: async () => ({ status: 200, body: Buffer.from('"connected"', 'utf8') }) },
    budgets: { pipeWait: 1000, call: 20000, connect: 300000, cap: 90000, capConnect: 300000 },
  }, over));
  mgr.testProgramData = programData;
  return mgr;
}
const dataDirOf = (mgr) => path.join(mgr.testProgramData, 'Lantern');

async function partA() {
  /* A1 — B-LAN containment at the manager: the allowlist is EXACTLY
   * 2049's six endpoints. A 7th pair is refused before any transport. */
  ok(ALLOWLIST.size === 6 &&
     ['GET /vpn/status', 'POST /vpn/connect', 'POST /vpn/disconnect',
      'GET /server/selected', 'POST /server/selected', 'GET /servers']
      .every((e) => ALLOWLIST.has(e)),
    'L2060-M1 allowlist is exactly the six 2049 endpoints (B-LAN containment)');
  {
    const proc = fakeProc(true);
    const sends = [];
    const mgr = makeMgr({ procManager: proc,
      transportFactory: { send: async (req) => { sends.push(req); return { status: 200, body: Buffer.from('{}', 'utf8') }; } } });
    let errAdd = '';
    try { await mgr.call({ method: 'POST', path: '/servers/add', body: { tag: 'x' } }); } catch (e) { errAdd = e.message; }
    ok(/is not an allowed Lantern call/.test(errAdd) && sends.length === 0,
      'L2060-M1a POST /servers/add (private-server delivery) is refused by the allowlist — no transport send', errAdd);
    let errSse = '';
    try { await mgr.call({ method: 'GET', path: '/vpn/status/events' }); } catch (e) { errSse = e.message; }
    ok(/is not an allowed Lantern call/.test(errSse) && sends.length === 0,
      'L2060-M2 GET /vpn/status/events (SSE, not in the allowlist) is refused — no transport send', errSse);
  }
  /* A2 — no server-selection implementation exists on the manager. */
  {
    const mgr = makeMgr({});
    ok(typeof mgr.addPrivateServer === 'undefined' && typeof mgr.setSmartRouting === 'undefined',
      'L2060-M9 no addPrivateServer / setSmartRouting exists on the manager');
    const src = read('electron/host/lantern-manager.js');
    ok(!/(^|\n)\s*(async\s+)?addPrivateServer\s*\(/.test(src) &&
       !/(^|\n)\s*(async\s+)?setSmartRouting\s*\(/.test(src) &&
       !/addPrivate\s*\(/.test(src),
      'L2060-M9a the manager source defines no private-server / smart-routing method (the B-LAN comment names them only to forbid them)');
  }
  /* A3 — call() passes the radiance bare-string body through as a
   * string, and parses a JSON object body to an object. */
  {
    const mgr = makeMgr({ procManager: fakeProc(true),
      transportFactory: { send: async (req) => req.path === '/vpn/status'
        ? { status: 200, body: Buffer.from('"connected"', 'utf8') }
        : { status: 200, body: Buffer.from('{"id":"srv-a"}', 'utf8') } } });
    const st = await mgr.call({ method: 'GET', path: '/vpn/status' });
    ok(st.status === 200 && st.body === 'connected' && typeof st.body === 'string',
      'L2060-M6 call() passes the bare-string status body through as the string "connected"');
    const sel = await mgr.call({ method: 'GET', path: '/server/selected' });
    ok(sel.status === 200 && sel.body && sel.body.id === 'srv-a',
      'L2060-M6a call() parses a JSON object body to an object');
  }
  /* A4 — settleForQuit (R-27): disconnect FIRST, then stop; a
   * no-daemon quit is a no-op. This is the leaves-behind proof:
   * after quit there is no live tunnel and no live daemon. */
  {
    const order = [];
    const proc = fakeProc(true);
    const mgr = makeMgr({ procManager: proc,
      transportFactory: { send: async (req) => { order.push(req.method + ' ' + req.path); return { status: 200, body: Buffer.from('{}', 'utf8') }; } } });
    const r = await mgr.settleForQuit();
    ok(r.stopped === true && order[0] === 'POST /vpn/disconnect' && proc.rec.stops.length === 1 &&
       proc.state('lanternd').running === false,
      'L2060-M5 settleForQuit disconnects first, then stops the daemon (nothing left behind)', JSON.stringify(order));
    const idle = makeMgr({ procManager: fakeProc(false) });
    const r2 = await idle.settleForQuit();
    ok(r2.stopped === false, 'L2060-M5a settleForQuit with no daemon is a no-op');
  }
  /* A5 — leaf pin (2048 A-2), the 2060 re-lock: traversals that do
   * NOT land on the leaf are refused. */
  {
    const pd = 'C:\\ProgramData';
    let bad = 0;
    for (const p of ['C:\\ProgramData\\Lantern\\..\\Evil', 'C:\\Temp\\Lantern', 'C:\\ProgramData\\LanternX']) {
      try { validateLanternDataPath(p, { ProgramData: pd }); } catch { bad++; }
    }
    ok(bad === 3 && validateLanternDataPath('C:\\ProgramData\\Lantern', { ProgramData: pd }).endsWith('Lantern'),
      'L2060-M4 leaf pin refuses traversals / foreign paths and accepts the exact leaf');
    ok(isLanternDataPath('C:\\ProgramData\\Lantern\\logs', { ProgramData: pd }) === true,
      'L2060-M7 isLanternDataPath covers the logs subpath (R-07 exception)');
  }
}

/* ================= Part B: renderer level ================= */
const S = {
  calls: [], daemonRunning: true, vpnWord: 'disconnected',
  statusScript: null, holdConnect: false, connectRelease: null,
  connectPosts: 0, connectFlips: true, disconnectFlips: true, selected: null,
  /* BUILD 2066 (A-L1/A-L2/A-L3): scriptable failures —
   * statusScript entry 'FAIL' = that status read HTTP 500s;
   * disconnectFail = disconnect POST HTTP 500s;
   * adapterStatsQueue = scripted stats answers (fieldless /
   * idle / decreasing) before the moving-counter default;
   * exitDirect = exit IP stays direct despite 'connected'
   * (bypass); fetchLog records vendor reads vs connect. */
  disconnectPosts: 0, disconnectFail: false,
  adapterStatsQueue: null, exitDirect: false, fetchLog: [],
  /* BUILD 2066 fix LM-1: disconnectScript actions consumed per
   * disconnect POST ('hold-ok' / 'hold-fail' park the POST
   * until disconnectReleases.shift()() is called, modelling a
   * user disconnect racing the proof-fail teardown). */
  disconnectScript: null, disconnectReleases: [],
  /* BUILD 2066 fix L-3R: statusScript entry 'hold:<word>'
   * parks that status read until statusReleases.shift()()
   * is called, then answers the held snapshot word (the
   * daemon state at read start) without touching S.vpnWord —
   * modelling a stale read resolving after a newer one.
   * BUILD 2066 fix L-3R2: entry 'hold-fail' parks the read
   * the same way, then HTTP 500s on release — a newest read
   * that hangs and then fails. */
  statusReleases: [],
  /* BUILD 2067 fix A2-H1: held proof exit reads (capture the
   * tunnel IP at read start, release after a user cancel),
   * held adapterStats (hold calls after the Nth), and held
   * daemon start (hold-ok / hold-fail) — the cancel-during-
   * proof / terminal / start shapes. */
  holdProofExit: false, exitReleases: [],
  /* ADV-1 sibling: held /server/selected POST. */
  holdSelected: false, selectedReleases: [],
  adapterStatsCalls: 0, holdAdapterStatsAfter: -1, adapterStatsReleases: [],
  startScript: null, startReleases: [],
};
function resetLanternFake() {
  S.calls = []; S.daemonRunning = true; S.vpnWord = 'disconnected';
  S.statusScript = null; S.holdConnect = false; S.connectRelease = null;
  S.connectPosts = 0; S.connectFlips = true; S.disconnectFlips = true; S.selected = null;
  S.disconnectPosts = 0; S.disconnectFail = false;
  S.adapterStatsQueue = null; S.exitDirect = false; S.fetchLog = [];
  S.disconnectScript = null; S.disconnectReleases = [];
  S.statusReleases = [];
  S.holdProofExit = false; S.exitReleases = [];
  S.holdSelected = false; S.selectedReleases = [];
  S.adapterStatsCalls = 0; S.holdAdapterStatsAfter = -1;
  S.adapterStatsReleases = [];
  S.startScript = null; S.startReleases = [];
}
async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'lantern.state': return { running: S.daemonRunning, pid: 4242, exitCode: -1, exited: !S.daemonRunning };
    case 'lantern.start': {
      const action = (Array.isArray(S.startScript) &&
        S.startScript.length) ? S.startScript.shift() : null;
      if (action === 'hold-ok' || action === 'hold-fail') {
        await new Promise((resolve) => { S.startReleases.push(resolve); });
        if (action === 'hold-fail') throw new Error('daemon start failed');
      }
      S.daemonRunning = true; return { name: 'lanternd', running: true, pid: 4242 };
    }
    case 'lantern.stop': S.daemonRunning = false; return { name: 'lanternd', running: false, pid: 0 };
    /* BUILD 2065 F2b: adapter-counter proof lane — the fake
     * TUN adapter's counters move bulk-scale on every read,
     * modelling the 64 KiB counter fetch traversing it
     * (down delta 80000 >= 32768, up delta 40000 >= 512). */
    case 'lantern.adapterStats': {
      S.adapterStatsCalls++;
      let stats;
      if (Array.isArray(S.adapterStatsQueue) && S.adapterStatsQueue.length) {
        stats = S.adapterStatsQueue.shift();
      } else {
        S.adapterBytes = (S.adapterBytes || 0) + 40000;
        stats = { interfaceIndex: 7, upBytes: S.adapterBytes, downBytes: S.adapterBytes * 2 };
      }
      if (S.holdAdapterStatsAfter >= 0 &&
          S.adapterStatsCalls > S.holdAdapterStatsAfter) {
        await new Promise((resolve) => { S.adapterStatsReleases.push(resolve); });
      }
      return stats;
    }
    case 'lantern.call': {
      const p = params.path;
      if (p === '/vpn/status') {
        let w = S.vpnWord;
        if (Array.isArray(S.statusScript) && S.statusScript.length) w = S.statusScript.shift();
        if (w === 'FAIL') return { status: 500, body: JSON.stringify('status read failed') };
        if (typeof w === 'string' && w.startsWith('hold:')) {
          const held = w.slice(5);
          await new Promise((resolve) => { S.statusReleases.push(resolve); });
          return { status: 200, body: JSON.stringify(held) };
        }
        if (w === 'hold-fail') {
          await new Promise((resolve) => { S.statusReleases.push(resolve); });
          return { status: 500, body: JSON.stringify('status read failed') };
        }
        /* BUILD 2067 fix ADV-2: 'hold-live' parks the read,
         * then answers the LIVE daemon word at release —
         * a slow status read whose snapshot is taken after
         * a held POST lands during it. */
        if (w === 'hold-live') {
          await new Promise((resolve) => { S.statusReleases.push(resolve); });
          return { status: 200, body: JSON.stringify(S.vpnWord) };
        }
        S.vpnWord = w;
        return { status: 200, body: JSON.stringify(w) };
      }
      if (p === '/vpn/connect') {
        S.connectPosts++;
        if (S.holdConnect) {
          await new Promise((resolve) => { S.connectRelease = resolve; });
        }
        if (S.connectFlips) S.vpnWord = 'connected';
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      if (p === '/vpn/disconnect') {
        S.disconnectPosts++;
        const action = (Array.isArray(S.disconnectScript) &&
          S.disconnectScript.length) ? S.disconnectScript.shift() : null;
        if (action === 'hold-ok' || action === 'hold-fail') {
          await new Promise((resolve) => { S.disconnectReleases.push(resolve); });
          if (action === 'hold-fail') return { status: 500, body: JSON.stringify('disconnect failed') };
          if (S.disconnectFlips) S.vpnWord = 'disconnected';
          return { status: 200, body: JSON.stringify({ ok: true }) };
        }
        if (action === 'fail' || S.disconnectFail) return { status: 500, body: JSON.stringify('disconnect failed') };
        /* ADV2-3 locks: per-POST apply control — 'flip' /
         * 'noflip' override disconnectFlips for this POST
         * (the held first POST must not flip, the
         * re-disconnect must). */
        if (action === 'flip' || (action !== 'noflip' && S.disconnectFlips)) S.vpnWord = 'disconnected';
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      if (p === '/servers') return { status: 200, body: JSON.stringify([{ id: 'srv-a' }, { id: 'srv-b' }]) };
      if (p === '/server/selected' && params.method === 'GET') return { status: 200, body: JSON.stringify({ id: S.selected || 'srv-a' }) };
      if (p === '/server/selected' && params.method === 'POST') {
        if (S.holdSelected) await new Promise((resolve) => { S.selectedReleases.push(resolve); });
        S.selected = params.body && params.body.id; return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      return { status: 200, body: JSON.stringify({}) };
    }
    default: return { ok: true };
  }
}

let EC = null;
let wordHistory = [];
async function partB() {
  global.window = { __appRoot: 'C:\\app', __emberSettings: { tunMode: true } };
  const host = await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }),
    /* BUILD 2063 (H-6): the through-tunnel proof reads the
     * Cloudflare trace over the system route — the stub's exit
     * IP changes exactly when the daemon word is connected,
     * modelling routes captured by Lantern's TUN. */
    fetchText: async (opts) => {
      const url = String((opts && opts.url) || '');
      S.fetchLog.push({ url, posts: S.connectPosts, word: S.vpnWord });
      if (url.includes('__down')) return { ok: true, text: 'x'.repeat(65536) };
      /* Exit IP is the tunnel's when the daemon word is
       * connected (routes captured — a baseline read then
       * goes through the tunnel) or after the connect POST,
       * unless exitDirect models bypass. */
      const viaTunnel = !S.exitDirect &&
        (S.vpnWord === 'connected' || S.connectPosts > 0);
      const answer = { ok: true, text: 'ip=' + (viaTunnel ? '203.0.113.9' : '198.51.100.7') + '\n' };
      /* A2-H1: park the proof exit read AFTER capturing its
       * (tunnel) answer, so releasing it after a user cancel
       * models the stale proof settling ok over Idle. */
      if (S.holdProofExit && S.connectPosts > 0) {
        await new Promise((resolve) => { S.exitReleases.push(resolve); });
      }
      return answer;
    },
    mozillaDashboard: async () => ({ status: 404, json: {}, text: '' }),
  });
  try {
    const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
    eval(ctrlSrc); // eslint-disable-line no-eval
    EC = global.window.EmberControllers;
    ok(!!EC && EC.controllers && !!EC.controllers.lantern, 'L2060-R0 the real renderer controllers load under the stub host');
    const lan = EC.controllers.lantern;
    lan.connectBudgetMs = 4000; lan.disconnectBudgetMs = 2000; lan.pollPauseMs = 20;
    const word = (e) => EC.engineState.get(e);
    const origSet = EC.engineState.set.bind(EC.engineState);
    EC.engineState.set = (k, v) => { if (k === 'lantern') wordHistory.push(v); return origSet(k, v); };
    const reset = () => {
      resetLanternFake();
      wordHistory = [];
      lan._vpnWord = '';
      lan._statusPending = null;
      lan._statusInFlight.clear();
      /* ADV-1/ADV-2: each case models a fresh app — no
       * tracked daemon POST carries across cases (cases
       * still release their held POSTs in-case; the locks
       * assert settlement behaviour before reset). */
      if (lan._daemonPosts) lan._daemonPosts.clear();
      lan.proofAttempts = 0;
      lan._statsBase = null;
      lan.connectBudgetMs = 4000; lan.disconnectBudgetMs = 2000;
      lan.pollPauseMs = 20;
      EC.engineState.set('lantern', 'Idle');
      delete EC.unprovenAdoptions.lantern;
      wordHistory = [];
    };
    const vendorReadsBeforeConnect = () =>
      S.fetchLog.filter(f => !f.url.includes('__down') && f.posts === 0).length;

    /* R1 — D-1 regression lock at the renderer: the bare JSON
     * string "connected" IS the word; connect resolves Connected. */
    reset();
    S.statusScript = ['connecting', 'connected'];
    const r1 = await lan.connect();
    ok(r1 && r1.ok === true && r1.word === 'connected' && word('lantern') === 'Connected' && lan.running === true,
      'L2060-R1 (D-1 lock) bare-string "connected" resolves connect to Connected; running follows the daemon word');
    /* R1a — the parser itself, directly: object shape accepted for
     * robustness, but the string is the contract. */
    reset();
    S.statusScript = ['connected'];
    const w1 = await lan._statusWord();
    ok(w1 === 'connected', 'L2060-R1a _statusWord reads the bare-string body as the word "connected"');

    /* R2 — "disconnected" never paints Connected (exact-word
     * discipline, C4): the failure names the daemon's word. */
    reset();
    S.statusScript = null; S.vpnWord = 'disconnected'; S.connectFlips = false;
    let err2 = '';
    try { await lan.connect(); } catch (e) { err2 = e.message; }
    ok(!!err2 && /"disconnected"/.test(err2) && word('lantern') === 'Failed' &&
       !wordHistory.includes('Connected'),
      'L2060-R2 a daemon stuck on "disconnected" fails honestly naming the word; Connected is never painted', err2);

    /* R3 — W2 verdict gate: while POST /vpn/connect is IN FLIGHT,
     * a "disconnected" poll is the PRE-connect state, not a
     * verdict. No early Failed; resolves Connected once the
     * daemon flips. */
    reset();
    S.holdConnect = true;
    S.statusScript = ['disconnected', 'disconnected', 'disconnected', 'connected', 'connected'];
    const p3 = lan.connect();
    await sleep(120);
    ok(!wordHistory.includes('Failed'),
      'L2060-R3a (W2) pre-connect "disconnected" polls do not fail the connect while the POST is in flight', JSON.stringify(wordHistory));
    S.holdConnect = false;
    if (S.connectRelease) S.connectRelease();
    const r3 = await p3;
    ok(r3 && r3.ok === true && word('lantern') === 'Connected' && !wordHistory.includes('Failed'),
      'L2060-R3 (W2) the held connect resolves Connected once the daemon reports it; Failed never painted');

    /* R4 — slow connect: the POST holds 300 ms, status reads
     * "connecting" then "connected" — the poll owns the verdict. */
    reset();
    S.holdConnect = true;
    S.statusScript = ['connecting', 'connecting', 'connected'];
    const p4 = lan.connect();
    await sleep(300);
    S.holdConnect = false;
    if (S.connectRelease) S.connectRelease();
    const r4 = await p4;
    ok(r4 && r4.ok === true && word('lantern') === 'Connected',
      'L2060-R4 slow connect (300 ms held POST, connecting -> connected) resolves Connected by polling');

    /* R5 — disconnect honesty (F-17 for Lantern): the daemon
     * stays "connected" — the word stays Connected, never
     * Failed-over-live. */
    reset();
    S.vpnWord = 'connected'; S.disconnectFlips = false;
    lan._vpnWord = 'connected';
    EC.engineState.set('lantern', 'Connected'); wordHistory = [];
    let err5 = '';
    try { await lan.disconnect(); } catch (e) { err5 = e.message; }
    ok(/still connected/.test(err5) && word('lantern') === 'Connected' && !wordHistory.includes('Failed') &&
       !wordHistory.includes('Idle') && lan.running === true,
      'L2060-R5 disconnect that does not take effect keeps Connected (never Failed-over-live)', err5);

    /* R6 — disconnect success polls to Idle. */
    reset();
    S.vpnWord = 'connected'; S.disconnectFlips = true;
    lan._vpnWord = 'connected';
    const r6 = await lan.disconnect();
    ok(r6 && r6.ok === true && word('lantern') === 'Idle' && lan.running === false,
      'L2060-R6 disconnect polls the daemon to "disconnected" and idles the word; running clears');

    /* R7 — single-flight connect: two concurrent callers share ONE
     * POST /vpn/connect (D-8). */
    reset();
    S.statusScript = ['connected'];
    const [a7, b7] = await Promise.all([lan.connect(), lan.connect()]);
    ok(a7.ok === true && b7.ok === true && S.connectPosts === 1,
      'L2060-R7 single-flight: two concurrent connect() calls share one POST /vpn/connect', 'posts=' + S.connectPosts);

    /* R8 — cancel: disconnect() during an in-flight connect
     * supersedes it (generation) — Idle, no dialog, no Failed.
     * BUILD 2067 fix ADV-2 re-pin (stronger, not weaker): this
     * shape IS the ADV-2 probe — the connect POST is held, so
     * the disconnect must NOT settle Idle on its disconnected
     * reads while that POST floats (2066 settled Idle here and
     * the held POST then re-upped the tunnel under Idle). Now
     * it holds Stopping, the released connect re-ups, the
     * disconnect re-disconnects, and only then Idle. */
    reset();
    S.holdConnect = true;
    S.statusScript = ['connecting', 'connecting', 'connecting', 'disconnected', 'disconnected'];
    const p8 = lan.connect();
    await sleep(100);
    const d8P = lan.disconnect();
    await sleep(150);
    const mid8 = word('lantern');
    S.holdConnect = false;
    if (S.connectRelease) S.connectRelease();
    const d8 = await d8P;
    let err8 = null;
    try { await p8; } catch (e) { err8 = e; }
    ok(mid8 === 'Stopping' && !!err8 && err8.cancelled === true &&
       d8 && d8.ok === true && word('lantern') === 'Idle' &&
       S.vpnWord === 'disconnected' && S.disconnectPosts === 2 &&
       lan.running === false && !wordHistory.includes('Failed'),
      'L2060-R8 (ADV-2 re-pin) cancel during held connect: Stopping until the POST settles, re-up re-disconnected, then Idle; cancelled, never Failed',
      (err8 && err8.message) + ' mid=' + mid8 + ' posts=' + S.disconnectPosts);

    /* R9 — server cycle order (keep lock): the pick posts BEFORE
     * /vpn/connect. BUILD 2065 re-pin: one entry GET /vpn/status
     * (already-connected detection, mode C) sits between the pick
     * and the connect POST; pick-before-connect order unchanged. */
    reset();
    S.statusScript = ['connected'];
    S.calls = [];
    await lan.connect('srv-b');
    const verbs = S.calls.filter((c) => c[0] === 'lantern.call').map((c) => c[1].method + ' ' + c[1].path);
    ok(JSON.stringify(verbs) === '["POST /server/selected","GET /vpn/status","POST /vpn/connect","GET /vpn/status"]' &&
       S.selected === 'srv-b' && word('lantern') === 'Connected',
      'L2060-R9 connect(serverId) posts the pick before /vpn/connect and takes the word from /vpn/status', JSON.stringify(verbs));

    /* R10 — B-LAN containment at the renderer: private-server and
     * smart-routing entry points refuse with the allow-list reason. */
    let errA = '', errS = '';
    try { await lan.addPrivateServer(); } catch (e) { errA = e.message; }
    try { await lan.setSmartRouting(); } catch (e) { errS = e.message; }
    ok(/allow-list/.test(errA) && /allow-list/.test(errS),
      'L2060-R10 addPrivateServer / setSmartRouting refuse with the allow-list reason', errA + ' / ' + errS);

    /* R11 — BUILD 2066 A-L1: entry status read FAILS while the
     * daemon is actually connected. 2065 read the baseline
     * through the tunnel, exit == baseline, and disconnected
     * the working session. Now: no baseline read at all, the
     * counter lane proves carriage, no disconnect POST. */
    reset();
    S.vpnWord = 'connected';
    S.statusScript = ['FAIL'];
    const r11 = await lan.connect();
    ok(r11 && r11.ok === true && word('lantern') === 'Connected' &&
       S.disconnectPosts === 0 && vendorReadsBeforeConnect() === 0,
      'L2066-R11 (A-L1) entry status failure + already connected: no through-tunnel baseline, counter proof, session kept',
      JSON.stringify({ fetch: S.fetchLog, disc: S.disconnectPosts }));
    /* R11b — A-L1 + A-L3: entry unreadable AND adapter stats
     * fieldless => inconclusive keep, unproven record naming
     * the unreadable entry, no disconnect, no fabricated
     * stats base. */
    reset();
    S.vpnWord = 'connected';
    S.statusScript = ['FAIL'];
    S.adapterStatsQueue = [{}, {}];
    lan.proofAttempts = 1;
    const r11b = await lan.connect();
    ok(r11b && r11b.ok === true && r11b.unproven === true &&
       word('lantern') === 'Connected' && S.disconnectPosts === 0 &&
       vendorReadsBeforeConnect() === 0 && lan._statsBase === null &&
       EC.unprovenAdoptions.lantern &&
       /entry status was "unreadable"/.test(EC.unprovenAdoptions.lantern.reason),
      'L2066-R11b (A-L1+A-L3) entry unreadable + fieldless stats: inconclusive keep, unproven, never disconnected',
      JSON.stringify(EC.unprovenAdoptions.lantern));
    /* R11c — A-L1: entry 'connecting' (routes may already be
     * captured) also discards the baseline. */
    reset();
    S.statusScript = ['connecting', 'connected'];
    const r11c = await lan.connect();
    ok(r11c && r11c.ok === true && word('lantern') === 'Connected' &&
       S.disconnectPosts === 0 && vendorReadsBeforeConnect() === 0,
      'L2066-R11c (A-L1) entry connecting: baseline discarded, counter proof connects');
    /* R11d — NEGATIVE control: entry confirmed disconnected
     * DOES read the direct baseline before the connect POST. */
    reset();
    S.statusScript = ['disconnected', 'connected'];
    const r11d = await lan.connect();
    ok(r11d && r11d.ok === true && vendorReadsBeforeConnect() > 0,
      'L2066-R11d (A-L1 NEG) entry disconnected: direct baseline still read pre-connect',
      JSON.stringify(S.fetchLog));

    /* R12 — BUILD 2066 A-L2: proof fails (exit unchanged =
     * bypass) and the disconnect POST fails, daemon still
     * connected. Error must surface the disconnect failure
     * and the still-up session, never claim disconnected;
     * word paints Connected (never Failed-over-live). */
    reset();
    S.exitDirect = true;
    S.disconnectFail = true;
    lan.proofAttempts = 1;
    lan.disconnectBudgetMs = 400; // LM-1: teardown polls to budget expiry
    S.statusScript = ['disconnected', 'connected', 'connected'];
    let err12 = '';
    try { await lan.connect(); } catch (e) { err12 = e.message; }
    ok(/Disconnecting it FAILED/.test(err12) &&
       /still reports connected/.test(err12) &&
       /NOT verified/.test(err12) &&
       !/session was disconnected/.test(err12) &&
       word('lantern') === 'Connected' && lan.running === true &&
       S.disconnectPosts === 1,
      'L2066-R12 (A-L2) proof-fail + disconnect failure + still connected: truthful error, Connected-over-live',
      err12);
    /* R12b — disconnect POST fails but the daemon now reports
     * disconnected: Failed, and the error says exactly that. */
    reset();
    S.exitDirect = true;
    S.disconnectFail = true;
    lan.proofAttempts = 1;
    S.statusScript = ['disconnected', 'connected', 'disconnected'];
    let err12b = '';
    try { await lan.connect(); } catch (e) { err12b = e.message; }
    ok(/disconnect call failed/.test(err12b) &&
       /now reports disconnected/.test(err12b) &&
       word('lantern') === 'Failed' && lan.running === false,
      'L2066-R12b (A-L2) disconnect failure but daemon disconnected: Failed, truthfully named',
      err12b);
    /* R12c — disconnect POST fails AND status cannot be
     * re-read: may-still-be-up, NOT confirmed disconnected,
     * last known word kept. BUILD 2066 fix LM-1: the paint
     * is Connected (may-live, last known word), never the
     * old Failed-over-may-live. */
    reset();
    S.exitDirect = true;
    S.disconnectFail = true;
    lan.proofAttempts = 1;
    lan.disconnectBudgetMs = 400;
    S.statusScript = ['disconnected', 'connected',
      ...Array(100).fill('FAIL')];
    let err12c = '';
    try { await lan.connect(); } catch (e) { err12c = e.message; }
    ok(/Disconnecting it FAILED/.test(err12c) &&
       /could not be re-read/.test(err12c) &&
       /may still be up/.test(err12c) &&
       /NOT confirmed disconnected/.test(err12c) &&
       !/session was disconnected/.test(err12c) &&
       word('lantern') === 'Connected' && lan._vpnWord === 'connected' &&
       lan.running === true && !wordHistory.includes('Failed'),
      'L2066-R12c (A-L2+LM-1) disconnect failure + unreadable status: may-still-be-up, Connected may-live paint, no disconnected claim',
      err12c);

    /* R13 — BUILD 2066 A-L3: already connected + fieldless
     * adapter stats. 2065 read {} as an identified adapter
     * with 0 movement => bypass fail + disconnect. Now
     * counter-unavailable => inconclusive keep. */
    reset();
    S.vpnWord = 'connected';
    S.adapterStatsQueue = [{}, {}];
    lan.proofAttempts = 1;
    const r13 = await lan.connect();
    ok(r13 && r13.ok === true && r13.unproven === true &&
       word('lantern') === 'Connected' && S.disconnectPosts === 0,
      'L2066-R13 (A-L3) already-connected + fieldless stats: inconclusive keep, not bypass-fail');
    /* R13b — NEGATIVE control: valid stats, genuinely idle
     * across the bulk fetch, is still bypass evidence:
     * fail + disconnect, and the disconnected claim is true. */
    reset();
    S.vpnWord = 'connected';
    lan.proofAttempts = 1;
    S.adapterStatsQueue = [
      { interfaceIndex: 7, upBytes: 100, downBytes: 100 },
      { interfaceIndex: 7, upBytes: 100, downBytes: 100 }];
    let err13b = '';
    try { await lan.connect(); } catch (e) { err13b = e.message; }
    ok(/bypassing/.test(err13b) &&
       /session was disconnected/.test(err13b) &&
       word('lantern') === 'Failed' && S.disconnectPosts === 1 &&
       lan._vpnWord === 'disconnected' && lan.running === false,
      'L2066-R13b (A-L3 NEG) valid idle counters still bypass-fail + disconnect (claim true, daemon-confirmed)',
      err13b);
    /* R13c — decreasing counters (reset/wrap) are unavailable
     * evidence, not idle: inconclusive keep. */
    reset();
    S.vpnWord = 'connected';
    S.adapterStatsQueue = [
      { interfaceIndex: 7, upBytes: 1000, downBytes: 1000 },
      { interfaceIndex: 7, upBytes: 10, downBytes: 10 }, {}];
    lan.proofAttempts = 1;
    const r13c = await lan.connect();
    ok(r13c && r13c.ok === true && r13c.unproven === true &&
       S.disconnectPosts === 0,
      'L2066-R13c (A-L3) decreasing counters: inconclusive keep, not bypass-fail');
    /* R13d — partial stats (index only) likewise. */
    reset();
    S.vpnWord = 'connected';
    S.adapterStatsQueue = [{ interfaceIndex: 7 }, { interfaceIndex: 7 }];
    lan.proofAttempts = 1;
    const r13d = await lan.connect();
    ok(r13d && r13d.ok === true && r13d.unproven === true &&
       S.disconnectPosts === 0,
      'L2066-R13d (A-L3) partial stats: inconclusive keep, not bypass-fail');

    /* R14 — BUILD 2066 fix LM-1: proof fails, disconnect POST
     * RESOLVES, but the daemon stays connected. The old
     * success branch claimed "session was disconnected" and
     * painted Failed over the live tunnel with no re-read.
     * Now the teardown poll decides: still connected paints
     * Connected, error names the resolved-but-ineffective
     * disconnect, no disconnected claim. */
    reset();
    S.exitDirect = true;
    S.disconnectFlips = false;
    lan.proofAttempts = 1;
    lan.disconnectBudgetMs = 400;
    S.statusScript = ['disconnected', 'connected'];
    let err14 = '';
    try { await lan.connect(); } catch (e) { err14 = e.message; }
    ok(/did not take effect/.test(err14) &&
       /still reports connected/.test(err14) &&
       /NOT verified/.test(err14) &&
       !/session was disconnected/.test(err14) &&
       word('lantern') === 'Connected' && lan.running === true &&
       S.disconnectPosts === 1 && !wordHistory.includes('Failed'),
      'L2066-R14 (LM-1) disconnect resolves but daemon stays connected: no disconnected claim, Connected-over-live',
      err14);
    /* R14b — NEGATIVE control (false-fail guard): disconnect
     * resolves, daemon word lags 'connected' for one poll,
     * then 'disconnected'. Polling (not a single re-read)
     * confirms down: Failed + the disconnected claim, one
     * disconnect POST only (no re-disconnect on a stable
     * teardown). */
    reset();
    S.exitDirect = true;
    S.disconnectFlips = false;
    lan.proofAttempts = 1;
    S.statusScript = ['disconnected', 'connected',
      'connected', 'disconnected'];
    let err14b = '';
    try { await lan.connect(); } catch (e) { err14b = e.message; }
    ok(/session was disconnected/.test(err14b) &&
       word('lantern') === 'Failed' && lan.running === false &&
       lan._vpnWord === 'disconnected' && S.disconnectPosts === 1,
      'L2066-R14b (LM-1 NEG) lagging daemon word then disconnected: poll confirms, claim true, no false still-up',
      err14b);

    /* R15 — LM-1 floating connect re-up: the connect POST is
     * still in flight when proof fails and disconnect flips
     * the daemon down; the connect POST then settles and
     * re-ups the tunnel. Teardown must not paint Failed
     * before settlement, must see the re-up, disconnect
     * again, and only then claim disconnected. */
    reset();
    S.exitDirect = true;
    S.holdConnect = true;
    lan.proofAttempts = 1;
    lan.disconnectBudgetMs = 3000;
    S.statusScript = ['disconnected', 'connected'];
    const settled15 = lan.connect().then(() => null, (e) => e);
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    await sleep(100); // teardown polling 'disconnected', connect floating
    const mid15 = word('lantern');
    S.holdConnect = false;
    if (S.connectRelease) S.connectRelease(); // settles + re-ups
    const err15 = await settled15;
    ok(mid15 !== 'Failed' && !!err15 &&
       /session was disconnected/.test(err15.message) &&
       word('lantern') === 'Failed' && S.disconnectPosts === 2 &&
       S.vpnWord === 'disconnected' && lan.running === false,
      'L2066-R15 (LM-1) floating connect re-up after disconnect: re-disconnected, Failed only after daemon-confirmed down',
      (err15 && err15.message) + ' posts=' + S.disconnectPosts);
    /* R16 — floating connect never settles inside the
     * teardown budget, daemon down for now: NOT confirmed,
     * may-come-back-up, paint Connecting (outer catch must
     * not flatten it to Failed). */
    reset();
    S.exitDirect = true;
    S.holdConnect = true;
    lan.proofAttempts = 1;
    lan.disconnectBudgetMs = 400;
    S.statusScript = ['disconnected', 'connected'];
    let err16 = '';
    try { await lan.connect(); } catch (e) { err16 = e.message; }
    S.holdConnect = false;
    if (S.connectRelease) S.connectRelease();
    await sleep(50);
    ok(/still in flight/.test(err16) &&
       /may still come back up/.test(err16) &&
       /NOT confirmed disconnected/.test(err16) &&
       !/session was disconnected/.test(err16) &&
       word('lantern') === 'Connecting' && S.disconnectPosts === 1,
      'L2066-R16 (LM-1) connect call unsettled at budget expiry: unconfirmed Connecting paint, never Failed-over-may-re-up',
      err16);

    /* R17 — LM-1 gen guard, SUCCESS branch: user disconnect
     * lands while the proof-fail disconnect POST is held;
     * the held POST then resolves ok. The stale attempt
     * settles cancelled and must not overwrite the user's
     * Idle with Failed (nor the catch with Idle-over-newer
     * paint — Idle here is the user disconnect's own). */
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    S.disconnectScript = ['hold-ok'];
    S.statusScript = ['disconnected', 'connected'];
    const settled17 = lan.connect().then(() => null, (e) => e);
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    const d17 = await lan.disconnect();
    if (S.disconnectReleases.length) S.disconnectReleases.shift()();
    const err17 = await settled17;
    ok(!!err17 && err17.cancelled === true && d17 && d17.ok === true &&
       word('lantern') === 'Idle' && !wordHistory.includes('Failed'),
      'L2066-R17 (LM-1) user disconnect during held proof-fail disconnect (success): cancelled, Idle preserved, no Failed overwrite',
      err17 && err17.message);
    /* R18 — LM-1 gen guard, FAILURE branch: same race, the
     * held POST then fails. Still cancelled, Idle preserved,
     * no Connected/Failed overwrite from the stale branch. */
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    S.disconnectScript = ['hold-fail'];
    S.statusScript = ['disconnected', 'connected'];
    const settled18 = lan.connect().then(() => null, (e) => e);
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    const d18 = await lan.disconnect();
    if (S.disconnectReleases.length) S.disconnectReleases.shift()();
    const err18 = await settled18;
    ok(!!err18 && err18.cancelled === true && d18 && d18.ok === true &&
       word('lantern') === 'Idle' && !wordHistory.includes('Failed') &&
       !wordHistory.includes('Connected'),
      'L2066-R18 (LM-1) user disconnect during held proof-fail disconnect (failure): cancelled, Idle preserved, no overwrite',
      err18 && err18.message);

    /* R19 — LM-1 unknown-branch paints: 'connecting' paints
     * Connecting (keepLanternWord stops the catch flattening
     * it to Failed); an unknown daemon word paints Connected
     * may-live; only the daemon's own 'error' paints Failed.
     * All three: may-still-be-up, NOT confirmed. */
    reset();
    S.exitDirect = true;
    S.disconnectFail = true;
    lan.proofAttempts = 1;
    lan.disconnectBudgetMs = 400;
    S.statusScript = ['disconnected', 'connected',
      ...Array(100).fill('connecting')];
    let err19 = '';
    try { await lan.connect(); } catch (e) { err19 = e.message; }
    ok(/daemon reports "connecting"/.test(err19) &&
       /may still be up/.test(err19) &&
       /NOT confirmed disconnected/.test(err19) &&
       word('lantern') === 'Connecting',
      'L2066-R19 (LM-1) teardown word connecting: Connecting paint kept, may-still-be-up',
      err19);
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    lan.disconnectBudgetMs = 400;
    S.statusScript = ['disconnected', 'connected',
      ...Array(100).fill('weirdword')];
    let err19b = '';
    try { await lan.connect(); } catch (e) { err19b = e.message; }
    ok(/could not be confirmed/.test(err19b) &&
       /daemon reports "unknown"/.test(err19b) &&
       /may still be up/.test(err19b) &&
       !/session was disconnected/.test(err19b) &&
       word('lantern') === 'Connected' &&
       !wordHistory.includes('Failed'),
      'L2066-R19b (LM-1) teardown word unknown: Connected may-live paint, never Failed-over-may-live',
      err19b);
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    lan.disconnectBudgetMs = 400;
    S.statusScript = ['disconnected', 'connected',
      ...Array(100).fill('error')];
    let err19c = '';
    try { await lan.connect(); } catch (e) { err19c = e.message; }
    ok(/daemon reports "error"/.test(err19c) &&
       /may still be up/.test(err19c) &&
       /NOT confirmed disconnected/.test(err19c) &&
       word('lantern') === 'Failed',
      'L2066-R19c (LM-1 NEG) teardown word error: Failed is the daemon word paint, still NOT confirmed',
      err19c);

    /* R20 — BUILD 2066 fix L-3R (adversarial round 2): the
     * proof-fail teardown status read is HELD; a user
     * disconnect lands meanwhile and its own read notes
     * 'disconnected' under Idle; the held teardown read then
     * resolves its stale 'connected' snapshot. The note into
     * _vpnWord is gen/sequence-checked, so running must stay
     * false under Idle (pre-fix the unconditional note left
     * _vpnWord='connected'/running=true), and the stale
     * attempt still settles cancelled. */
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    S.statusScript = ['disconnected', 'connected', 'hold:connected'];
    const settled20 = lan.connect().then(() => null, (e) => e);
    for (let i = 0; i < 100 && S.statusReleases.length < 1; i++) await sleep(20);
    const d20 = await lan.disconnect();
    const idle20 = word('lantern') === 'Idle' && lan.running === false;
    if (S.statusReleases.length) S.statusReleases.shift()();
    const err20 = await settled20;
    ok(!!err20 && err20.cancelled === true && d20 && d20.ok === true &&
       idle20 && word('lantern') === 'Idle' &&
       lan._vpnWord === 'disconnected' && lan.running === false &&
       !wordHistory.includes('Failed'),
      'L2066-R20 (L-3R) stale teardown read resolving connected after user disconnect does not poison _vpnWord/running under Idle',
      (err20 && err20.message) + ' vpnWord=' + lan._vpnWord);
    /* R20b — NEGATIVE control (guard must not over-block): a
     * current-generation, newest read still notes its word. */
    reset();
    S.statusScript = ['connected'];
    const w20b = await lan._statusWord();
    ok(w20b === 'connected' && lan._vpnWord === 'connected' &&
       lan.running === true,
      'L2066-R20b (L-3R NEG) current-gen newest status read still notes connected; running follows');
    /* R20c — same-generation out-of-order pair: read A starts
     * first and resolves last with 'connected'; read B starts
     * second and notes 'disconnected'. A must not overwrite
     * B's note, but A still RETURNS its own word to its
     * caller (only the shared cache is protected). */
    reset();
    S.statusScript = ['hold:connected', 'disconnected'];
    const p20c = lan._statusWord();
    for (let i = 0; i < 100 && S.statusReleases.length < 1; i++) await sleep(20);
    const w20cB = await lan._statusWord();
    if (S.statusReleases.length) S.statusReleases.shift()();
    const w20cA = await p20c;
    ok(w20cB === 'disconnected' && w20cA === 'connected' &&
       lan._vpnWord === 'disconnected' && lan.running === false,
      'L2066-R20c (L-3R) same-gen older-started read resolving last returns its word but does not note over the newer read');
    /* R20d — external read started AFTER the disconnect's
     * gen bump (so generation alone would pass it) whose
     * snapshot predates the disconnect: it resolves
     * 'connected' after the disconnect's own disconnected
     * read/direct set. The sequence barrier must keep
     * _vpnWord/running disconnected under Idle, while the
     * external caller still receives its word. */
    reset();
    S.vpnWord = 'connected';
    lan._vpnWord = 'connected';
    S.disconnectScript = ['hold-ok'];
    const d20dP = lan.disconnect();
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    S.statusScript = ['hold:connected'];
    const p20d = lan._statusWord();
    for (let i = 0; i < 100 && S.statusReleases.length < 1; i++) await sleep(20);
    if (S.disconnectReleases.length) S.disconnectReleases.shift()();
    const d20d = await d20dP;
    if (S.statusReleases.length) S.statusReleases.shift()();
    const w20d = await p20d;
    ok(d20d && d20d.ok === true && w20d === 'connected' &&
       word('lantern') === 'Idle' &&
       lan._vpnWord === 'disconnected' && lan.running === false,
      'L2066-R20d (L-3R) post-bump external stale-snapshot read does not note over the disconnect barrier');
    /* R20e — the gen half on its own: a held read resolves
     * after the disconnect's gen bump but BEFORE any newer
     * read/direct set advances the sequence (disconnect POST
     * held). Sequence alone would still note it; the stale
     * generation must refuse the note. */
    reset();
    S.vpnWord = 'connected';
    lan._vpnWord = 'disconnected';
    S.statusScript = ['hold:connected'];
    const p20e = lan._statusWord();
    for (let i = 0; i < 100 && S.statusReleases.length < 1; i++) await sleep(20);
    S.disconnectScript = ['hold-ok'];
    const d20eP = lan.disconnect();
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    if (S.statusReleases.length) S.statusReleases.shift()();
    const w20e = await p20e;
    const mid20e = lan._vpnWord !== 'connected' && lan.running === false;
    if (S.disconnectReleases.length) S.disconnectReleases.shift()();
    const d20e = await d20eP;
    ok(w20e === 'connected' && mid20e && d20e && d20e.ok === true &&
       word('lantern') === 'Idle' && lan.running === false,
      'L2066-R20e (L-3R) stale-gen read resolving before any newer read does not note (gen half locked)');

    /* R21 — BUILD 2066 fix L-3R2 (adversarial round 3):
     * older read A (disconnected) resolves while newer read
     * B is hung; A must NOT note yet (interim L-3R poison
     * guard), but when B then FAILS, A's word is the newest
     * successful observation and settle-releases into
     * _vpnWord — pre-fix B's seq pinned _vpnWord='connected'
     * until the next successful read. */
    reset();
    lan._vpnWord = 'connected';
    S.statusScript = ['hold:disconnected', 'hold-fail'];
    const p21A = lan._statusWord();
    const p21B = lan._statusWord().then(() => null, (e) => e);
    for (let i = 0; i < 100 && S.statusReleases.length < 2; i++) await sleep(20);
    S.statusReleases.shift()(); // release A
    const w21A = await p21A;
    const mid21 = lan._vpnWord === 'connected' && lan.running === true;
    S.statusReleases.shift()(); // release B -> fails
    const err21B = await p21B;
    ok(w21A === 'disconnected' && mid21 && !!err21B &&
       lan._vpnWord === 'disconnected' && lan.running === false,
      'L2066-R21 (L-3R2) hung-then-failed newest read settle-releases older disconnected word; no interim note while hung',
      'vpnWord=' + lan._vpnWord);
    /* R21b — the adversarial order: B fails FIRST, then A
     * resolves. The failed newest read must not pin the
     * sequence against the older read either. */
    reset();
    lan._vpnWord = 'connected';
    S.statusScript = ['hold:disconnected', 'FAIL'];
    const p21bA = lan._statusWord();
    for (let i = 0; i < 100 && S.statusReleases.length < 1; i++) await sleep(20);
    let err21b = null;
    try { await lan._statusWord(); } catch (e) { err21b = e; }
    S.statusReleases.shift()();
    const w21bA = await p21bA;
    ok(!!err21b && w21bA === 'disconnected' &&
       lan._vpnWord === 'disconnected' && lan.running === false,
      'L2066-R21b (L-3R2) newest read failing before older disconnected read resolves does not pin _vpnWord');
    /* R21c — NEGATIVE: gen bump between A's suppression and
     * B's failure kills the pending word; the release must
     * not resurrect a stale-generation disconnected over
     * the newer owner's connected. A fresh read then notes
     * normally (guard does not over-block). */
    reset();
    lan._vpnWord = 'connected';
    S.statusScript = ['hold:disconnected', 'hold-fail'];
    const p21cA = lan._statusWord();
    const p21cB = lan._statusWord().then(() => null, (e) => e);
    for (let i = 0; i < 100 && S.statusReleases.length < 2; i++) await sleep(20);
    S.statusReleases.shift()();
    await p21cA;
    lan._gen.bump();
    S.statusReleases.shift()();
    await p21cB;
    const stale21c = lan._vpnWord === 'connected' && lan.running === true;
    S.statusScript = ['disconnected'];
    const w21c = await lan._statusWord();
    ok(stale21c && w21c === 'disconnected' &&
       lan._vpnWord === 'disconnected' && lan.running === false,
      'L2066-R21c (L-3R2 NEG) gen bump kills pending word — settle release stays gen-guarded; fresh read still notes');
    /* R21d — NEGATIVE: an authoritative barrier set after A
     * is pending kills it; B's failure must not release
     * the older disconnected over the barrier word. */
    reset();
    lan._vpnWord = 'disconnected';
    S.statusScript = ['hold:disconnected', 'hold-fail'];
    const p21dA = lan._statusWord();
    const p21dB = lan._statusWord().then(() => null, (e) => e);
    for (let i = 0; i < 100 && S.statusReleases.length < 2; i++) await sleep(20);
    S.statusReleases.shift()();
    await p21dA;
    lan._setVpnWord('connected');
    S.statusReleases.shift()();
    await p21dB;
    ok(lan._vpnWord === 'connected' && lan.running === true,
      'L2066-R21d (L-3R2 NEG) barrier set kills pending word; failed newest read does not resurrect it');
    /* R21e — NEGATIVE: a newer SUCCESSFUL read notes over
     * the pending word; the hung read failing afterwards
     * must not release the older disconnected over it. */
    reset();
    lan._vpnWord = 'connected';
    S.statusScript = ['hold:disconnected', 'hold-fail', 'connected'];
    const p21eA = lan._statusWord();
    const p21eB = lan._statusWord().then(() => null, (e) => e);
    for (let i = 0; i < 100 && S.statusReleases.length < 2; i++) await sleep(20);
    S.statusReleases.shift()();
    await p21eA;
    const w21eC = await lan._statusWord();
    S.statusReleases.shift()();
    await p21eB;
    ok(w21eC === 'connected' && lan._vpnWord === 'connected' &&
       lan.running === true,
      'L2066-R21e (L-3R2 NEG) newer successful read wins; later failure does not release older pending over it');
    /* R21f — several suppressed reads: the HIGHEST-seq
     * successful word is the pending candidate released on
     * the newest failure, not the first suppressed. */
    reset();
    lan._vpnWord = 'disconnected';
    S.statusScript = ['hold:disconnected', 'hold:connected', 'hold-fail'];
    const p21fA = lan._statusWord();
    const p21fB = lan._statusWord();
    const p21fC = lan._statusWord().then(() => null, (e) => e);
    for (let i = 0; i < 100 && S.statusReleases.length < 3; i++) await sleep(20);
    S.statusReleases.shift()(); await p21fA;
    S.statusReleases.shift()(); await p21fB;
    const mid21f = lan._vpnWord === 'disconnected';
    S.statusReleases.shift()(); await p21fC;
    ok(mid21f && lan._vpnWord === 'connected' && lan.running === true,
      'L2066-R21f (L-3R2) highest-seq suppressed word is the one settle-released');
    /* R21g — a wordless newest settle (empty daemon word)
     * also releases the pending older word; it notes
     * nothing itself. */
    reset();
    lan._vpnWord = 'connected';
    S.statusScript = ['hold:disconnected', 'hold:'];
    const p21gA = lan._statusWord();
    const p21gB = lan._statusWord();
    for (let i = 0; i < 100 && S.statusReleases.length < 2; i++) await sleep(20);
    S.statusReleases.shift()(); await p21gA;
    S.statusReleases.shift()();
    const w21gB = await p21gB;
    ok(w21gB === '' && lan._vpnWord === 'disconnected' &&
       lan.running === false,
      'L2066-R21g (L-3R2) wordless newest settle releases pending disconnected word');

    /* R22 — BUILD 2067 fix A2-H1 (2066 strict High): user
     * cancel DURING the traffic proof. The proof exit read
     * captured the tunnel IP and is held; disconnect()
     * completes (Stopping -> Idle, daemon disconnected);
     * releasing the held proof settles it ok. Pre-fix the
     * stale attempt painted Connected over Idle (durable:
     * no periodic repaint corrects it) and resolved ok,
     * firing word observers over a disconnected daemon.
     * Now: gen recheck after _trafficProof settles the
     * attempt cancelled and paints nothing. */
    reset();
    S.holdProofExit = true;
    S.statusScript = ['disconnected', 'connected'];
    const settled22 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.exitReleases.length < 3; i++) await sleep(20);
    const d22 = await lan.disconnect();
    const idle22 = word('lantern') === 'Idle' && lan.running === false;
    S.holdProofExit = false;
    while (S.exitReleases.length) S.exitReleases.shift()();
    const out22 = await settled22;
    ok(idle22 && d22 && d22.ok === true && !!out22.e &&
       out22.e.cancelled === true && word('lantern') === 'Idle' &&
       !wordHistory.includes('Connected') && lan.running === false &&
       lan._vpnWord === 'disconnected' && lan._statsBase === null,
      'L2067-R22 (A2-H1) cancel during proof-ok: stale proof settles cancelled, Idle preserved, Connected never painted',
      JSON.stringify(wordHistory) + ' ' + (out22.e && out22.e.message));
    /* R22b — NEGATIVE control: the same held proof released
     * WITHOUT a cancel still paints Connected and resolves
     * ok (the guard must not over-block a live proof). */
    reset();
    S.holdProofExit = true;
    S.statusScript = ['disconnected', 'connected'];
    const p22b = lan.connect();
    for (let i = 0; i < 100 && S.exitReleases.length < 3; i++) await sleep(20);
    S.holdProofExit = false;
    while (S.exitReleases.length) S.exitReleases.shift()();
    const r22b = await p22b;
    ok(r22b && r22b.ok === true && word('lantern') === 'Connected' &&
       lan.running === true && lan._statsBase !== null,
      'L2067-R22b (A2-H1 NEG) held proof released without cancel still paints Connected');
    /* R23 — A2-H1, one await further: proof ok, then the
     * post-proof adapterStats read is held; cancel lands
     * during it. The stats await needs its own recheck
     * before _statsBase/Connected/return. */
    reset();
    S.holdAdapterStatsAfter = 0;
    S.statusScript = ['disconnected', 'connected'];
    const settled23 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.adapterStatsReleases.length < 1; i++) await sleep(20);
    const d23 = await lan.disconnect();
    while (S.adapterStatsReleases.length) S.adapterStatsReleases.shift()();
    const out23 = await settled23;
    ok(d23 && d23.ok === true && !!out23.e && out23.e.cancelled === true &&
       word('lantern') === 'Idle' && !wordHistory.includes('Connected') &&
       lan._statsBase === null && lan.running === false,
      'L2067-R23 (A2-H1) cancel during proof-ok adapterStats: cancelled, no Connected, no stats base',
      JSON.stringify(wordHistory));
    /* R24 — A2-H1 inconclusive branch: entry unreadable +
     * fieldless counter stats = inconclusive keep. Cancel
     * during the held counter-lane stats read (the proof's
     * internal gen check sits BEFORE that lane, so the
     * inconclusive verdict still returns to the caller);
     * releasing it must not paint Connected nor record
     * unproven adoption. */
    reset();
    S.vpnWord = 'connected';
    S.statusScript = ['FAIL'];
    S.adapterStatsQueue = [{}];
    lan.proofAttempts = 1;
    S.holdAdapterStatsAfter = 0;
    const settled24 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.adapterStatsReleases.length < 1; i++) await sleep(20);
    const d24 = await lan.disconnect();
    S.holdAdapterStatsAfter = -1; // post-proof stats read must not park too
    while (S.adapterStatsReleases.length) S.adapterStatsReleases.shift()();
    const out24 = await settled24;
    ok(d24 && d24.ok === true && !!out24.e && out24.e.cancelled === true &&
       word('lantern') === 'Idle' && !wordHistory.includes('Connected') &&
       !EC.unprovenAdoptions.lantern && lan._statsBase === null,
      'L2067-R24 (A2-H1) cancel during inconclusive proof: cancelled, no Connected, no unproven record',
      JSON.stringify(wordHistory));
    /* R25 — inconclusive branch, post-proof adapterStats
     * held (2nd stats call; the 1st is the counter lane). */
    reset();
    S.vpnWord = 'connected';
    S.statusScript = ['FAIL'];
    S.adapterStatsQueue = [{}, {}];
    lan.proofAttempts = 1;
    S.holdAdapterStatsAfter = 1;
    const settled25 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.adapterStatsReleases.length < 1; i++) await sleep(20);
    const d25 = await lan.disconnect();
    while (S.adapterStatsReleases.length) S.adapterStatsReleases.shift()();
    const out25 = await settled25;
    ok(d25 && d25.ok === true && !!out25.e && out25.e.cancelled === true &&
       word('lantern') === 'Idle' && !wordHistory.includes('Connected') &&
       !EC.unprovenAdoptions.lantern && lan._statsBase === null,
      'L2067-R25 (A2-H1) cancel during inconclusive adapterStats: cancelled, no Connected, no unproven record',
      JSON.stringify(wordHistory));
    /* R25b — NEGATIVE control: inconclusive without cancel
     * still keeps the session up, Connected + unproven. */
    reset();
    S.vpnWord = 'connected';
    S.statusScript = ['FAIL'];
    S.adapterStatsQueue = [{}, {}];
    lan.proofAttempts = 1;
    const r25b = await lan.connect();
    ok(r25b && r25b.ok === true && r25b.unproven === true &&
       word('lantern') === 'Connected' && !!EC.unprovenAdoptions.lantern,
      'L2067-R25b (A2-H1 NEG) inconclusive without cancel still paints Connected + unproven record');
    /* R26 — A2-H1 sibling: held terminal poll read. The
     * connect call has settled; the held read returns
     * 'disconnected' after the user cancel completed Idle.
     * Pre-fix: Failed painted over Idle + non-cancelled
     * throw (funnel treats cancel as genuine failure). */
    reset();
    S.statusScript = ['disconnected', 'hold:disconnected'];
    const settled26 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.statusReleases.length < 1; i++) await sleep(20);
    const d26 = await lan.disconnect();
    const idle26 = word('lantern') === 'Idle';
    if (S.statusReleases.length) S.statusReleases.shift()();
    const out26 = await settled26;
    ok(idle26 && d26 && d26.ok === true && !!out26.e &&
       out26.e.cancelled === true && word('lantern') === 'Idle' &&
       !wordHistory.includes('Failed') && lan.running === false,
      'L2067-R26 (A2-H1) cancel during held terminal poll: cancelled, Idle preserved, Failed never painted',
      JSON.stringify(wordHistory) + ' ' + (out26.e && out26.e.message));
    /* R27 — same guard, non-terminal word: held 'connecting'
     * read released after cancel must not paint Connecting
     * over Idle (pre-fix it stood as the last writer). */
    reset();
    S.statusScript = ['disconnected', 'hold:connecting'];
    const settled27 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.statusReleases.length < 1; i++) await sleep(20);
    const d27 = await lan.disconnect();
    if (S.statusReleases.length) S.statusReleases.shift()();
    const out27 = await settled27;
    ok(d27 && d27.ok === true && !!out27.e && out27.e.cancelled === true &&
       word('lantern') === 'Idle' &&
       wordHistory.lastIndexOf('Connecting') < wordHistory.lastIndexOf('Idle'),
      'L2067-R27 (A2-H1) cancel during held connecting poll: cancelled, no Connecting over Idle',
      JSON.stringify(wordHistory));
    /* R28 — budget expiry: a word observer cancels
     * re-entrantly during the unsettled-word Connecting
     * paint with the deadline already passed, so the loop
     * breaks straight to the budget paint. The expiry
     * recheck settles cancelled instead of Failed. */
    reset();
    S.holdConnect = true;
    lan.connectBudgetMs = 1;
    S.statusScript = ['disconnected', 'disconnected'];
    const prevSet28 = EC.engineState.set;
    let bumped28 = false;
    EC.engineState.set = (k, v) => {
      const r = prevSet28(k, v);
      if (k === 'lantern' && v === 'Connecting' && S.connectPosts > 0 && !bumped28) {
        bumped28 = true; lan._gen.bump();
      }
      return r;
    };
    const settled28 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    const out28 = await settled28;
    EC.engineState.set = prevSet28;
    S.holdConnect = false;
    if (S.connectRelease) S.connectRelease();
    ok(bumped28 && !!out28.e && out28.e.cancelled === true &&
       !wordHistory.includes('Failed'),
      'L2067-R28 (A2-H1) cancel at budget expiry: cancelled, Failed never painted',
      JSON.stringify(wordHistory) + ' ' + (out28.e && out28.e.message));
    /* R29 — catch normalization: daemon start held, user
     * cancel completes Idle, the start then FAILS. The
     * stale attempt's non-cancelled error must settle as
     * cancelled with no Failed paint (D-7 shape). */
    reset();
    S.daemonRunning = false; // force the lantern.start path
    S.startScript = ['hold-fail'];
    const settled29 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.startReleases.length < 1; i++) await sleep(20);
    const d29 = await lan.disconnect();
    if (S.startReleases.length) S.startReleases.shift()();
    const out29 = await settled29;
    ok(d29 && d29.ok === true && !!out29.e && out29.e.cancelled === true &&
       word('lantern') === 'Idle' && !wordHistory.includes('Failed'),
      'L2067-R29 (A2-H1) start failure after cancel settles cancelled, Idle preserved, no Failed',
      JSON.stringify(wordHistory) + ' ' + (out29.e && out29.e.message));
    /* R30 — startDaemon -> server/selected: cancel during
     * held daemon start; releasing it must not fire the
     * server pick for the stale attempt. */
    reset();
    S.daemonRunning = false; // force the lantern.start path
    S.startScript = ['hold-ok'];
    const settled30 = lan.connect('srv-b').then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.startReleases.length < 1; i++) await sleep(20);
    const d30 = await lan.disconnect();
    if (S.startReleases.length) S.startReleases.shift()();
    const out30 = await settled30;
    ok(d30 && d30.ok === true && !!out30.e && out30.e.cancelled === true &&
       S.selected === null && S.connectPosts === 0 &&
       word('lantern') === 'Idle',
      'L2067-R30 (A2-H1) cancel during daemon start: no server pick, no connect POST, cancelled',
      'selected=' + S.selected + ' posts=' + S.connectPosts);
    /* R31 — entry read held, cancel, release 'disconnected':
     * no direct-baseline vendor reads and no connect POST
     * for the stale attempt. */
    reset();
    S.statusScript = ['hold:disconnected'];
    const settled31 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.statusReleases.length < 1; i++) await sleep(20);
    const d31 = await lan.disconnect();
    if (S.statusReleases.length) S.statusReleases.shift()();
    const out31 = await settled31;
    ok(d31 && d31.ok === true && !!out31.e && out31.e.cancelled === true &&
       vendorReadsBeforeConnect() === 0 && S.connectPosts === 0 &&
       word('lantern') === 'Idle',
      'L2067-R31 (A2-H1) cancel during entry read: no baseline reads, no connect POST, cancelled',
      JSON.stringify(S.fetchLog));
    /* R32 — A2-H1 proof-FAIL branch: cancel during a held
     * bypass proof (exit unchanged). Releasing it must not
     * let the stale attempt enter the proof-fail teardown
     * and fire its own disconnect POST (against a newer
     * session that would tear the new tunnel down); the
     * cancelling disconnect's POST is the only one. */
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    S.holdProofExit = true;
    S.statusScript = ['disconnected', 'connected'];
    const settled32 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.exitReleases.length < 3; i++) await sleep(20);
    const d32 = await lan.disconnect();
    S.holdProofExit = false;
    while (S.exitReleases.length) S.exitReleases.shift()();
    const out32 = await settled32;
    ok(d32 && d32.ok === true && !!out32.e && out32.e.cancelled === true &&
       S.disconnectPosts === 1 && word('lantern') === 'Idle' &&
       !wordHistory.includes('Failed') && !wordHistory.includes('Connected'),
      'L2067-R32 (A2-H1) cancel during proof-fail proof: no stale teardown disconnect, cancelled, Idle preserved',
      'disconnectPosts=' + S.disconnectPosts + ' ' + JSON.stringify(wordHistory));

    /* R33 — BUILD 2067 fix ADV-1 (adversarial High): the
     * proof-fail teardown disconnect POST is HELD in flight;
     * user cancel settles Idle; reconnect must NOT reach
     * Connected while that POST is unsettled (pre-fix it
     * did, and the held POST then disconnected the daemon
     * under the Connected word). The reconnect gates under
     * Connecting, issuing no connect POST, until the held
     * teardown lands; then it connects for real and the
     * final word matches the daemon. */
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    S.disconnectScript = ['hold-ok'];
    S.statusScript = ['disconnected', 'connected'];
    const settled33 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    const d33 = await lan.disconnect();
    const idle33 = word('lantern') === 'Idle' && S.vpnWord === 'disconnected';
    S.exitDirect = false;
    lan.proofAttempts = 0;
    S.connectPosts = 0; // stub exit-IP model keys on posts; fresh baseline is direct
    const reconnect33 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    await sleep(200);
    const gated33 = word('lantern') === 'Connecting' && S.connectPosts === 0;
    if (S.disconnectReleases.length) S.disconnectReleases.shift()();
    const out33 = await reconnect33;
    const first33 = await settled33;
    ok(d33 && d33.ok === true && idle33 && gated33 &&
       !!out33.r && out33.r.ok === true &&
       word('lantern') === 'Connected' && S.vpnWord === 'connected' &&
       lan.running === true && !!first33.e && first33.e.cancelled === true,
      'L2067-R33 (ADV-1) held teardown POST + cancel + reconnect: reconnect gates under Connecting, no Connected until it lands, final word matches daemon',
      'gated=' + gated33 + ' word=' + word('lantern') + ' daemon=' + S.vpnWord);
    /* R33b — NEGATIVE control: normal reconnect after a
     * SETTLED proof-fail teardown, and normal
     * disconnect/reconnect, are unaffected by the gate. */
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    S.statusScript = ['disconnected', 'connected'];
    let err33b = '';
    try { await lan.connect(); } catch (e) { err33b = e.message; }
    const failed33b = word('lantern') === 'Failed' && S.vpnWord === 'disconnected';
    S.exitDirect = false;
    lan.proofAttempts = 0;
    S.connectPosts = 0;
    const r33b = await lan.connect();
    const d33b = await lan.disconnect();
    S.connectPosts = 0;
    const r33c = await lan.connect();
    ok(/session was disconnected/.test(err33b) && failed33b &&
       r33b && r33b.ok === true && d33b && d33b.ok === true &&
       r33c && r33c.ok === true && word('lantern') === 'Connected' &&
       S.vpnWord === 'connected',
      'L2067-R33b (ADV-1 NEG) reconnect after settled teardown and normal disconnect/reconnect work ungated',
      err33b);

    /* R34 — BUILD 2067 fix ADV-2 (adversarial High): the
     * floating connect POST is HELD; user cancel must not
     * settle Idle on disconnected reads that began before
     * that POST settled (pre-fix Idle, then the POST landed
     * and the daemon was connected under Idle). Stopping
     * holds, the released POST re-ups, the disconnect
     * re-disconnects, and only then Idle — final word
     * matches the daemon, Idle painted exactly once. */
    reset();
    S.holdConnect = true;
    S.statusScript = ['disconnected'];
    const settled34 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.connectPosts < 1; i++) await sleep(20);
    await sleep(50);
    const d34P = lan.disconnect();
    await sleep(150);
    const mid34 = word('lantern');
    const midPosts34 = S.disconnectPosts;
    S.holdConnect = false;
    if (S.connectRelease) S.connectRelease();
    const d34 = await d34P;
    const out34 = await settled34;
    ok(mid34 === 'Stopping' && midPosts34 === 1 &&
       d34 && d34.ok === true && word('lantern') === 'Idle' &&
       S.vpnWord === 'disconnected' && S.disconnectPosts === 2 &&
       lan.running === false && !!out34.e && out34.e.cancelled === true &&
       wordHistory.filter(w => w === 'Idle').length === 1,
      'L2067-R34 (ADV-2) held connect POST + cancel: no Idle before settlement, re-up re-disconnected, final Idle matches daemon',
      'mid=' + mid34 + ' word=' + word('lantern') + ' daemon=' + S.vpnWord +
      ' posts=' + S.disconnectPosts);
    /* R35 — ADV-2 budget expiry: the connect POST never
     * settles inside the disconnect budget. Bounded honest
     * paint: Failed may-come-back-up, never Idle; when the
     * POST finally lands the daemon is connected under
     * Failed (may-live), not under a false Idle. A fresh
     * disconnect then settles Idle normally. */
    reset();
    S.holdConnect = true;
    lan.disconnectBudgetMs = 400;
    S.statusScript = ['disconnected'];
    const settled35 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.connectPosts < 1; i++) await sleep(20);
    let err35 = '';
    try { await lan.disconnect(); } catch (e) { err35 = e.message; }
    const failed35 = word('lantern') === 'Failed' &&
      !wordHistory.includes('Idle');
    S.holdConnect = false;
    if (S.connectRelease) S.connectRelease();
    await sleep(80);
    const landed35 = word('lantern') === 'Failed' && S.vpnWord === 'connected';
    const out35 = await settled35;
    lan.disconnectBudgetMs = 2000;
    const d35 = await lan.disconnect();
    ok(/still in flight/.test(err35) &&
       /may still come back up/.test(err35) && failed35 && landed35 &&
       !!out35.e && out35.e.cancelled === true &&
       d35 && d35.ok === true && word('lantern') === 'Idle' &&
       S.vpnWord === 'disconnected',
      'L2067-R35 (ADV-2) connect POST unsettled at disconnect budget expiry: Failed may-live, never Idle; later disconnect settles Idle',
      err35);
    /* R36 — ADV-1 gate timeout: the held teardown POST
     * outlasts the reconnect's gate budget. Bounded honest
     * paint: Failed may-live, NO connect POST issued; after
     * the teardown lands a retry connects normally. */
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    S.disconnectScript = ['hold-ok'];
    S.statusScript = ['disconnected', 'connected'];
    const settled36 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    const d36 = await lan.disconnect();
    S.exitDirect = false;
    lan.proofAttempts = 0;
    S.connectPosts = 0;
    lan.connectBudgetMs = 400;
    let err36 = '';
    try { await lan.connect(); } catch (e) { err36 = e.message; }
    const gated36 = word('lantern') === 'Failed' && S.connectPosts === 0 &&
      S.vpnWord === 'disconnected' && !wordHistory.includes('Connected');
    if (S.disconnectReleases.length) S.disconnectReleases.shift()();
    await sleep(50);
    lan.connectBudgetMs = 4000;
    const r36 = await lan.connect();
    const first36 = await settled36;
    ok(d36 && d36.ok === true && /still in flight/.test(err36) &&
       /may still be up or come up/.test(err36) && gated36 &&
       r36 && r36.ok === true && word('lantern') === 'Connected' &&
       S.vpnWord === 'connected' && !!first36.e &&
       first36.e.cancelled === true,
      'L2067-R36 (ADV-1) gate budget expiry: Failed may-live, no connect issued; retry after settlement connects',
      err36);
    /* R37 — ADV-2 variant: the floating connect lands
     * after our disconnect POST but before any disconnected
     * read observes the gap (the disconnect's status read
     * is slow and answers the live 'connected'). The
     * settlement ordering (connect settled after our
     * disconnect POST) triggers the re-disconnect; final
     * Idle matches the daemon. */
    reset();
    S.holdConnect = true;
    S.statusScript = ['disconnected', 'hold:disconnected'];
    const settled37 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.statusReleases.length < 1; i++) await sleep(20);
    S.statusScript = ['hold-live'];
    const d37P = lan.disconnect();
    for (let i = 0; i < 100 && S.statusReleases.length < 2; i++) await sleep(20);
    const mid37 = word('lantern') === 'Stopping' && S.disconnectPosts === 1;
    S.holdConnect = false;
    if (S.connectRelease) S.connectRelease();
    await sleep(30);
    while (S.statusReleases.length) S.statusReleases.shift()();
    const d37 = await d37P;
    const out37 = await settled37;
    ok(mid37 && d37 && d37.ok === true && word('lantern') === 'Idle' &&
       S.vpnWord === 'disconnected' && S.disconnectPosts === 2 &&
       lan.running === false && !!out37.e && out37.e.cancelled === true,
      'L2067-R37 (ADV-2) connect lands during slow disconnect read: settlement ordering re-disconnects, final Idle matches daemon',
      'word=' + word('lantern') + ' daemon=' + S.vpnWord +
      ' posts=' + S.disconnectPosts);
    /* R38 — cancel DURING the ADV-1 gate wait: the gated
     * reconnect settles cancelled, the disconnect settles
     * Idle, no connect POST is ever issued, and the held
     * teardown landing afterwards changes nothing. */
    reset();
    S.exitDirect = true;
    lan.proofAttempts = 1;
    S.disconnectScript = ['hold-ok'];
    S.statusScript = ['disconnected', 'connected'];
    const settled38 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    const d38a = await lan.disconnect();
    S.exitDirect = false;
    lan.proofAttempts = 0;
    S.connectPosts = 0;
    const reconnect38 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    await sleep(150);
    const gated38 = word('lantern') === 'Connecting' && S.connectPosts === 0;
    const d38 = await lan.disconnect();
    const out38 = await reconnect38;
    if (S.disconnectReleases.length) S.disconnectReleases.shift()();
    await sleep(80);
    const first38 = await settled38;
    ok(d38a && d38a.ok === true && gated38 &&
       d38 && d38.ok === true && !!out38.e && out38.e.cancelled === true &&
       word('lantern') === 'Idle' && S.vpnWord === 'disconnected' &&
       S.connectPosts === 0 && !!first38.e && first38.e.cancelled === true,
      'L2067-R38 (ADV-1) cancel during gate wait: reconnect cancelled, Idle owns the word, held teardown lands harmlessly',
      'word=' + word('lantern') + ' daemon=' + S.vpnWord +
      ' posts=' + S.connectPosts);
    /* R39 — ADV-1 sibling: a /server/selected POST held
     * across a cancel must not land under a newer session
     * and switch its server. The reconnect gates on its
     * settlement (Connecting, no connect POST) until the
     * pick lands, then connects. */
    reset();
    S.holdSelected = true;
    const settled39 = lan.connect('srv-b').then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.selectedReleases.length < 1; i++) await sleep(20);
    const d39 = await lan.disconnect();
    const reconnect39 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    await sleep(150);
    const gated39 = word('lantern') === 'Connecting' && S.connectPosts === 0 &&
      S.selected === null;
    S.holdSelected = false;
    while (S.selectedReleases.length) S.selectedReleases.shift()();
    const out39 = await reconnect39;
    const first39 = await settled39;
    ok(d39 && d39.ok === true && gated39 &&
       !!out39.r && out39.r.ok === true &&
       word('lantern') === 'Connected' && S.vpnWord === 'connected' &&
       S.selected === 'srv-b' && !!first39.e && first39.e.cancelled === true,
      'L2067-R39 (ADV-1 sibling) held server-pick POST + cancel + reconnect: reconnect gates until the pick lands, then connects',
      'gated=' + gated39 + ' word=' + word('lantern') +
      ' selected=' + S.selected);
    /* R40 — BUILD 2067 fix ADV2-3 (adversarial round-2 Low):
     * re-up response-order INVERSION. A connect was floating
     * at disconnect start; it SETTLES before our disconnect
     * POST settles (settledSeq lower) but APPLIES after it
     * in the daemon, so the poll reads 'connected' with no
     * disconnected read ever observed. Pre-fix the
     * settledSeq condition refused the re-disconnect and
     * the cancel was defeated until manual retry. Now any
     * up word with a connect floating at start
     * re-disconnects (capped 3); this daemon never goes
     * down, so the cap burns and expiry stays honest
     * Connected + still-connected throw, never Idle. */
    reset();
    S.vpnWord = 'connected'; S.disconnectFlips = false;
    lan._vpnWord = 'connected';
    lan.disconnectBudgetMs = 600;
    EC.engineState.set('lantern', 'Connected'); wordHistory = [];
    const floating40 = { kind: 'connect', seq: 9001,
      settled: false, settledSeq: 0, promise: null, settledPromise: null };
    lan._daemonPosts.add(floating40);
    S.disconnectScript = ['hold-ok'];
    const d40P = lan.disconnect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    /* The floating connect settles FIRST (lower settledSeq
     * than the disconnect POST will get) — the inversion. */
    floating40.settled = true;
    floating40.settledSeq = ++lan._daemonPostSettledSeq;
    lan._daemonPosts.delete(floating40);
    while (S.disconnectReleases.length) S.disconnectReleases.shift()();
    const out40 = await d40P;
    ok(!!out40.e && /still connected/.test(out40.e.message) &&
       S.disconnectPosts === 4 && word('lantern') === 'Connected' &&
       !wordHistory.includes('Idle') && lan.running === true,
      'L2067-R40 (ADV2-3) inversion: connect settled before disconnect POST but applied after — re-disconnects to the cap, honest Connected, never Idle',
      'posts=' + S.disconnectPosts + ' word=' + word('lantern'));
    /* R40b — NEGATIVE control: same daemon-never-down shape
     * with NO connect floating at disconnect start is the
     * normal disconnect-failure contract — exactly one
     * disconnect POST, no retry burn, Connected kept. */
    reset();
    S.vpnWord = 'connected'; S.disconnectFlips = false;
    lan._vpnWord = 'connected';
    lan.disconnectBudgetMs = 600;
    EC.engineState.set('lantern', 'Connected'); wordHistory = [];
    let err40b = '';
    try { await lan.disconnect(); } catch (e) { err40b = e.message; }
    ok(/still connected/.test(err40b) && S.disconnectPosts === 1 &&
       word('lantern') === 'Connected' && !wordHistory.includes('Idle'),
      'L2067-R40b (ADV2-3 NEG) no floating connect: normal disconnect failure does not retry, Connected kept',
      'posts=' + S.disconnectPosts);
    /* R40c — ADV2-3 positive settle: inversion shape, but
     * the re-disconnect takes effect — final Idle matches
     * the daemon (the cancel is honoured, not defeated). */
    reset();
    S.vpnWord = 'connected'; S.disconnectFlips = false;
    lan._vpnWord = 'connected';
    EC.engineState.set('lantern', 'Connected'); wordHistory = [];
    const floating40c = { kind: 'connect', seq: 9002,
      settled: false, settledSeq: 0, promise: null, settledPromise: null };
    lan._daemonPosts.add(floating40c);
    S.disconnectScript = ['hold-ok', 'flip'];
    const d40cP = lan.disconnect().then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.disconnectPosts < 1; i++) await sleep(20);
    floating40c.settled = true;
    floating40c.settledSeq = ++lan._daemonPostSettledSeq;
    lan._daemonPosts.delete(floating40c);
    while (S.disconnectReleases.length) S.disconnectReleases.shift()();
    const out40c = await d40cP;
    ok(!!out40c.r && out40c.r.ok === true && S.disconnectPosts === 2 &&
       word('lantern') === 'Idle' && S.vpnWord === 'disconnected' &&
       lan.running === false,
      'L2067-R40c (ADV2-3) inversion re-disconnect lands: cancel honoured, final Idle matches daemon',
      'posts=' + S.disconnectPosts + ' word=' + word('lantern'));

    /* R41 — BUILD 2067 fix ADV2-2 (adversarial round-2
     * Medium): the cycle-row server pick goes through the
     * tracked selectServer door. A held cycle pick gates a
     * reconnect exactly like the connect-path pick (R39):
     * Connecting, no connect POST, until the pick lands;
     * the pick never switches the server under a live
     * session. */
    reset();
    S.holdSelected = true;
    const pick41 = lan.selectServer('srv-b').then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.selectedReleases.length < 1; i++) await sleep(20);
    const tracked41 = lan._unsettledDaemonPosts('selected').length === 1;
    const d41 = await lan.disconnect();
    const reconnect41 = lan.connect().then((r) => ({ r }), (e) => ({ e }));
    await sleep(150);
    const gated41 = word('lantern') === 'Connecting' && S.connectPosts === 0 &&
      S.selected === null;
    S.holdSelected = false;
    while (S.selectedReleases.length) S.selectedReleases.shift()();
    const out41 = await reconnect41;
    const pickOut41 = await pick41;
    ok(tracked41 && d41 && d41.ok === true && gated41 &&
       !!pickOut41.r && !!out41.r && out41.r.ok === true &&
       word('lantern') === 'Connected' && S.vpnWord === 'connected' &&
       S.selected === 'srv-b',
      'L2067-R41 (ADV2-2) held cycle pick is tracked: reconnect gates until it lands, then connects',
      'tracked=' + tracked41 + ' gated=' + gated41 + ' selected=' + S.selected);
    /* R41b — NEGATIVE control: an unheld cycle pick resolves
     * normally and the next connect is ungated. */
    reset();
    await lan.selectServer('srv-b');
    const r41b = await lan.connect();
    ok(S.selected === 'srv-b' && r41b && r41b.ok === true &&
       word('lantern') === 'Connected' && S.connectPosts === 1,
      'L2067-R41b (ADV2-2 NEG) settled cycle pick: connect proceeds ungated');
    /* R41c — MUTATION control (the pre-fix shape): the same
     * held pick issued DIRECTLY via call('POST',...) is
     * untracked — the reconnect reaches Connected while it
     * floats and the pick then lands under the live
     * session. This proves R41 can actually fail if the
     * cycle row bypasses selectServer again. */
    reset();
    S.holdSelected = true;
    const pick41c = lan.call('POST', '/server/selected', { id: 'srv-b' })
      .then((r) => ({ r }), (e) => ({ e }));
    for (let i = 0; i < 100 && S.selectedReleases.length < 1; i++) await sleep(20);
    const untracked41c = lan._unsettledDaemonPosts('selected').length === 0;
    const d41c = await lan.disconnect();
    const out41c = await lan.connect().then((r) => ({ r }), (e) => ({ e }));
    const liveUnderPick41c = word('lantern') === 'Connected' &&
      S.selected === null;
    S.holdSelected = false;
    while (S.selectedReleases.length) S.selectedReleases.shift()();
    await pick41c;
    ok(untracked41c && d41c && d41c.ok === true && !!out41c.r &&
       liveUnderPick41c && S.selected === 'srv-b' &&
       word('lantern') === 'Connected',
      'L2067-R41c (ADV2-2 MUTATION) direct untracked pick lands under the live session — the pre-fix bug, proving R41 bites',
      'untracked=' + untracked41c + ' selected=' + S.selected);

    /* R42 — BUILD 2067 fix ADV2-1 (adversarial round-2
     * High): the REAL funnel (extracted from app.js) over
     * the REAL Lantern controller. Exact probe shape:
     * attempt A held at the proof-ok adapterStats read ->
     * cancel tap settles Idle/disconnected -> reconnect B
     * reaches Connected -> A's read released, A settles
     * cancelled -> the funnel must paint NOTHING (pre-fix
     * it painted Idle over the live tunnel). */
    const appSrc42 = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8')
      .replace(/\r\n/g, '\n');
    const funnelStart42 = appSrc42.indexOf('let toggleAttemptSeq');
    const funnelEnd42 = appSrc42.indexOf('/* ---------- note/error bar', funnelStart42);
    ok(funnelStart42 > 0 && funnelEnd42 > funnelStart42,
      'L2067-R42 harness: real funnel region located in app.js');
    const wordOfFace42 = appSrc42.slice(appSrc42.indexOf('function wordOfFace'),
      appSrc42.indexOf('\n', appSrc42.indexOf('function wordOfFace')));
    const funnelRegion42 = wordOfFace42 + '\n' + appSrc42.slice(funnelStart42, funnelEnd42);
    const makeFunnel42 = (region) => {
      const notices = { notes: [], errors: [], dialogs: [] };
      const CTRLS = { lantern: lan };
      const engineState = EC.engineState;
      const store = { profiles: [], lantern: {} };
      const ENGINE_LABEL = { lantern: 'Lantern', mozilla: 'Mozilla', v2ray: 'V2Ray' };
      const isConnectedWord = EC.isConnectedWord;
      const isInFlightWord = (w) =>
        ['starting', 'connecting', 'registering', 'reconnecting', 'stopping']
          .includes(String(w || '').trim().toLowerCase());
      const shellLog = () => {};
      const showSvcNote = (t) => notices.notes.push(String(t));
      const showSvcError = (e) => notices.errors.push(String((e && e.message) || e));
      const showEmergencyAlternatives = (eng, err) =>
        notices.dialogs.push(String((err && err.message) || err));
      const refreshRailStates = () => {}; const refreshConnectBar = () => {};
      const selectedProfileFor = () => null; const selectedProfile = () => null;
      const connectedProfileFor = () => null; // ADV11-1
      let v2rayAttemptProfile = null;
      const clearV2rayAttemptProfile = (t) => { if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null; };
      const settingGet = () => undefined;
      const killSwitchUserDisconnected = async () => {};
      const mozillaSigningOut = false;
      const mozillaPrepareTracked = async () => ({ verdict: 'proceed' });
      const userFacingFailureText = (eng, e) => String((e && e.message) || e);
      let funnelToggle = null;
      eval(region + '\n;funnelToggle = toggleConnect;'); // eslint-disable-line no-eval
      return { toggle: funnelToggle, notices };
    };
    {
      reset();
      const F = makeFunnel42(funnelRegion42);
      S.holdAdapterStatsAfter = 0;
      S.statusScript = ['disconnected', 'connected'];
      const a42 = F.toggle('lantern').then(() => ({ ok: true }), (e) => ({ e }));
      for (let i = 0; i < 100 && S.adapterStatsReleases.length < 1; i++) await sleep(20);
      await F.toggle('lantern'); // deliberate cancel tap
      const idle42 = word('lantern') === 'Idle' && S.vpnWord === 'disconnected';
      S.holdAdapterStatsAfter = -1;
      S.statusScript = ['disconnected', 'connected'];
      S.connectPosts = 0;
      await F.toggle('lantern'); // reconnect B
      const connected42 = word('lantern') === 'Connected' &&
        S.vpnWord === 'connected' && lan.running === true;
      const histBefore42 = wordHistory.length;
      while (S.adapterStatsReleases.length) S.adapterStatsReleases.shift()();
      const outA42 = await a42;
      await sleep(30);
      ok(idle42 && connected42 && !!outA42.ok &&
         word('lantern') === 'Connected' && S.vpnWord === 'connected' &&
         lan.running === true &&
         !wordHistory.slice(histBefore42).includes('Idle') &&
         F.notices.dialogs.length === 0 && F.notices.errors.length === 0,
        'L2067-R42 (ADV2-1) stale cancelled attempt settles after reconnect Connected: funnel paints nothing, word stays Connected',
        'word=' + word('lantern') + ' hist=' + JSON.stringify(wordHistory));
    }
    /* R42b — NEGATIVE control: a genuine cancel (no
     * reconnect) still resolves Idle with the cancelled
     * note, no dialog, no stuck Connecting. */
    {
      reset();
      const F = makeFunnel42(funnelRegion42);
      S.holdAdapterStatsAfter = 0;
      S.statusScript = ['disconnected', 'connected'];
      const a42b = F.toggle('lantern').then(() => ({ ok: true }), (e) => ({ e }));
      for (let i = 0; i < 100 && S.adapterStatsReleases.length < 1; i++) await sleep(20);
      await F.toggle('lantern'); // deliberate cancel
      S.holdAdapterStatsAfter = -1;
      while (S.adapterStatsReleases.length) S.adapterStatsReleases.shift()();
      await a42b;
      await sleep(30);
      ok(word('lantern') === 'Idle' && S.vpnWord === 'disconnected' &&
         lan.running === false &&
         F.notices.notes.some((t) => /connect cancelled/.test(t)) &&
         F.notices.dialogs.length === 0 && F.notices.errors.length === 0,
        'L2067-R42b (ADV2-1 NEG) genuine cancel still resolves Idle with the cancelled note, never stuck Connecting',
        'word=' + word('lantern') + ' notes=' + JSON.stringify(F.notices.notes));
    }
    /* R42c — stale A settles while B is still Connecting:
     * no false Idle over B's in-flight word either; B then
     * reaches Connected. */
    {
      reset();
      const F = makeFunnel42(funnelRegion42);
      S.holdAdapterStatsAfter = 0;
      S.statusScript = ['disconnected', 'connected'];
      const a42c = F.toggle('lantern').then(() => ({ ok: true }), (e) => ({ e }));
      for (let i = 0; i < 100 && S.adapterStatsReleases.length < 1; i++) await sleep(20);
      await F.toggle('lantern'); // cancel A
      S.statusScript = ['disconnected', 'connected'];
      S.connectPosts = 0;
      const b42c = F.toggle('lantern').then(() => ({ ok: true }), (e) => ({ e }));
      for (let i = 0; i < 100 && S.adapterStatsReleases.length < 2; i++) await sleep(20);
      const connecting42c = word('lantern') === 'Connecting';
      S.adapterStatsReleases.shift()(); // release A only
      await a42c;
      await sleep(30);
      const stillConnecting42c = word('lantern') === 'Connecting';
      S.holdAdapterStatsAfter = -1;
      while (S.adapterStatsReleases.length) S.adapterStatsReleases.shift()();
      await b42c;
      ok(connecting42c && stillConnecting42c &&
         word('lantern') === 'Connected' && S.vpnWord === 'connected' &&
         F.notices.dialogs.length === 0,
        'L2067-R42c (ADV2-1) stale cancelled attempt settles during reconnect Connecting: no false Idle, B reaches Connected',
        'word=' + word('lantern') + ' hist=' + JSON.stringify(wordHistory));
    }
    /* R42d — MUTATION control: the pre-fix funnel shape
     * (cancelled catch paints Idle unconditionally — both
     * ownership guards removed from the extracted region)
     * resurrects the false Idle over the live tunnel,
     * proving R42 bites. */
    {
      reset();
      const mutated42 = funnelRegion42
        .replace('if (!toggleAttemptCurrent(engine, token)) return false;',
          'if (false) return false;')
        .replaceAll('if (!toggleAttemptCurrent(engine, attemptToken)) {',
          'if (false) {')
        .replace("if (w && w !== 'idle' && !isInFlightWord(word)) return false;",
          'if (false) return false;');
      ok(mutated42 !== funnelRegion42,
        'L2067-R42d harness: mutation applied to the funnel region');
      const F = makeFunnel42(mutated42);
      S.holdAdapterStatsAfter = 0;
      S.statusScript = ['disconnected', 'connected'];
      const a42d = F.toggle('lantern').then(() => ({ ok: true }), (e) => ({ e }));
      for (let i = 0; i < 100 && S.adapterStatsReleases.length < 1; i++) await sleep(20);
      await F.toggle('lantern'); // cancel
      S.holdAdapterStatsAfter = -1;
      S.statusScript = ['disconnected', 'connected'];
      S.connectPosts = 0;
      await F.toggle('lantern'); // reconnect B -> Connected
      const connected42d = word('lantern') === 'Connected';
      while (S.adapterStatsReleases.length) S.adapterStatsReleases.shift()();
      await a42d;
      await sleep(30);
      ok(connected42d && word('lantern') === 'Idle' &&
         S.vpnWord === 'connected' && lan.running === true,
        'L2067-R42d (ADV2-1 MUTATION) unguarded cancelled paint resurrects Idle over the live tunnel — proving R42 bites',
        'word=' + word('lantern') + ' daemon=' + S.vpnWord);
    }

    /* R43 — BUILD 2067 fix ADV3-4 (adversarial round-3 Low):
     * funnel disconnect/cancel cleanup had no token recheck
     * after the hop-stop await, so a stale cleanup nulled the
     * reconnect's traffic session under its Connected word.
     * The REAL funnel region + the REAL endTrafficSession +
     * the REAL killSwitchUserDisconnected (extracted from
     * app.js) over a stub V2Ray controller/BYE-DPI hop whose
     * stop can be held; reconnect B goes through the real
     * funnel connect branch. */
    const extractFn43 = (src, sig) => {
      const i = src.indexOf(sig);
      if (i < 0) return '';
      const j = src.indexOf('\n}\n', i);
      return j < 0 ? '' : src.slice(i, j + 3);
    };
    const endFn43 = extractFn43(appSrc42, 'async function endTrafficSession');
    const ksFn43 = extractFn43(appSrc42, 'async function killSwitchUserDisconnected');
    ok(endFn43.includes('expectedSession') && ksFn43.includes('killSwitchAnyCoveredLive()'),
      'L2067-R43 harness: real endTrafficSession + killSwitchUserDisconnected extracted from app.js');
    const makeFunnel43 = (region, endFn) => {
      const notices = { notes: [], errors: [], dialogs: [] };
      const profile = { id: 'p1', engine: 'v2ray', protocol: 'vless', name: 'P1' };
      const engineState = EC.engineState;
      const v2 = {
        running: false, cfg: { socksPort: 10808 }, failStart: false,
        async stop() { this.running = false; engineState.set('v2ray', 'Idle'); },
        async start() {
          if (this.failStart) throw new Error('stub start refused');
          this.running = true; engineState.set('v2ray', 'Connected');
        },
      };
      /* BUILD 2067 IA: cancel/disconnect stop every active
       * V2Ray face — stub carries both faces with flights/ops. */
      v2._connectFlight = null; v2._unsettledOps = new Set();
      const sb43 = { running: false, _connectFlight: null, _unsettledOps: new Set(),
        async stop() { this.running = false; },
        async startWithConfig() { this.running = true; engineState.set('v2ray', 'Connected'); } };
      const CTRLS = { v2ray: v2, singbox: sb43 };
      const BYEDPI = {
        socksPort: 20864, startCalls: 0, stopCalls: 0,
        holdStop: false, stopReleases: [],
        async startForHop() { this.startCalls++; },
        async stopForHop() {
          this.stopCalls++;
          if (this.holdStop) await new Promise((r) => this.stopReleases.push(r));
        },
      };
      const store = { profiles: [profile], lantern: {} };
      const ENGINE_LABEL = { lantern: 'Lantern', mozilla: 'Mozilla', v2ray: 'V2Ray' };
      const isConnectedWord = EC.isConnectedWord;
      const isInFlightWord = (w) =>
        ['starting', 'connecting', 'registering', 'reconnecting', 'stopping']
          .includes(String(w || '').trim().toLowerCase());
      const shellLog = () => {};
      const showSvcNote = (t) => notices.notes.push(String(t));
      const showSvcError = (e) => notices.errors.push(String((e && e.message) || e));
      const showEmergencyAlternatives = (eng, err) =>
        notices.dialogs.push(String((err && err.message) || err));
      const refreshRailStates = () => {}; const refreshConnectBar = () => {};
      const selectedProfileFor = () => null;
      const selectedProfile = () => profile;
      const selectedProfileFromPicker = () => profile;
      const settings43 = { tunMode: true, byedpiHop: true, killSwitch: true,
        socksPort: 10808, tunnelMtu: 0, lanSharing: false };
      const settingGet = (k) => settings43[k];
      const KILLSWITCH_ENGINES = ['v2ray', 'mozilla', 'lantern'];
      const killSwitchCovered = (e) => KILLSWITCH_ENGINES.includes(e);
      const killSwitchAnyCoveredLive = () =>
        KILLSWITCH_ENGINES.some((e) => isConnectedWord(engineState.get(e)));
      let disarmCalls = 0;
      const killSwitchDisarm = async () => { disarmCalls++; };
      const persistProfiles = async () => {};
      const mozillaSigningOut = false;
      const mozillaPrepareTracked = async () => ({ verdict: 'proceed' });
      const userFacingFailureText = (eng, e) => String((e && e.message) || e);
      const EP = { CUSTOM_PROTOCOL: 'custom', CUSTOM_OUTBOUND_PROTOCOL: 'custom-outbound',
        isCustomProfile: () => false, buildXrayConfig: () => ({}),
        buildSingboxConfig: () => ({}) };
      const xrayConnectOpts = () => ({ metricsPort: 0, trafficAccounting: false });
      const noteMetricsPortConnected = () => {};
      const noteCustomConnected = () => {};
      const customConnectPlan = () => null;
      const perAppOpts = () => null;
      const v2rayProofOpts = () => ({});
      const newClashSecret = () => 'stub-secret';
      const secretsGet = async () => null;
      let trafficSession = null;
      let v2rayAttemptProfile = null; // ADV11-1
      const clearV2rayAttemptProfile = (t) => { if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null; };
      const connectedProfileFor = () => null;
      let v2rayHopActive = false;
      let funnelApi = null;
      eval(endFn + '\n' + ksFn43 + '\n' + region + // eslint-disable-line no-eval
        '\n;funnelApi = { toggle: toggleConnect,' +
        ' setSession: (s) => { trafficSession = s; },' +
        ' getSession: () => trafficSession,' +
        ' setHop: (v) => { v2rayHopActive = v; },' +
        ' getHop: () => v2rayHopActive };');
      return { ...funnelApi, notices, v2, BYEDPI,
        disarms: () => disarmCalls };
    };
    const presetConnected43 = (F) => {
      const sessionA = { engine: 'v2ray', profileId: 'p1', bytes: 0, down: 0 };
      F.setSession(sessionA); F.setHop(true);
      F.v2.running = true; EC.engineState.set('v2ray', 'Connected');
      return sessionA;
    };
    const waitHeldHop43 = async (F) => {
      for (let i = 0; i < 100 && F.BYEDPI.stopReleases.length < 1; i++) await sleep(10);
      return F.BYEDPI.stopReleases.length >= 1;
    };
    /* R43 exact probe: disconnect A held at hop stop ->
     * reconnect B Connected with its session -> A resumes:
     * B's session, hop flag and kill switch all survive. */
    {
      const F = makeFunnel43(funnelRegion42, endFn43);
      const sessionA = presetConnected43(F);
      F.BYEDPI.holdStop = true;
      const a43 = F.toggle('v2ray').then(() => ({ ok: true }), (e) => ({ e }));
      const held43 = await waitHeldHop43(F);
      const idle43 = word('v2ray') === 'Idle';
      F.BYEDPI.holdStop = false;
      await F.toggle('v2ray'); // reconnect B through the real funnel
      const sessionB = F.getSession();
      const connected43 = word('v2ray') === 'Connected' && F.v2.running === true &&
        sessionB && sessionB !== sessionA && F.getHop() === true;
      while (F.BYEDPI.stopReleases.length) F.BYEDPI.stopReleases.shift()();
      const outA43 = await a43;
      await sleep(20);
      ok(held43 && idle43 && connected43 && !!outA43.ok &&
         word('v2ray') === 'Connected' && F.getSession() === sessionB &&
         F.getHop() === true && F.disarms() === 0 &&
         F.notices.errors.length === 0 && F.notices.dialogs.length === 0,
        'L2067-R43 (ADV3-4) stale disconnect cleanup after reconnect: B session/hop/kill-switch survive under Connected',
        'word=' + word('v2ray') + ' sessionKept=' + (F.getSession() === sessionB) +
        ' hop=' + F.getHop() + ' disarms=' + F.disarms());
    }
    /* R43b — NEGATIVE control: a genuine disconnect (no
     * reconnect) still ends the session, stops the hop and
     * disarms the kill switch exactly once. */
    {
      const F = makeFunnel43(funnelRegion42, endFn43);
      presetConnected43(F);
      await F.toggle('v2ray');
      ok(word('v2ray') === 'Idle' && F.getSession() === null &&
         F.getHop() === false && F.BYEDPI.stopCalls === 1 && F.disarms() === 1 &&
         F.notices.errors.length === 0 && F.notices.dialogs.length === 0,
        'L2067-R43b (ADV3-4 NEG) genuine disconnect ends session, stops hop, disarms once',
        'word=' + word('v2ray') + ' disarms=' + F.disarms());
    }
    /* R43c — stale cancel: cancel A held at hop stop ->
     * reconnect B Connected -> A resumes: B's session
     * survives, no Idle paint, no cancelled note. */
    {
      const F = makeFunnel43(funnelRegion42, endFn43);
      const sessionA = { engine: 'v2ray', profileId: 'p1', bytes: 0, down: 0 };
      F.setSession(sessionA); F.setHop(true);
      F.v2.running = false; EC.engineState.set('v2ray', 'Connecting');
      F.BYEDPI.holdStop = true;
      const a43c = F.toggle('v2ray').then(() => ({ ok: true }), (e) => ({ e }));
      const held43c = await waitHeldHop43(F);
      F.BYEDPI.holdStop = false;
      await F.toggle('v2ray'); // reconnect B
      const sessionB = F.getSession();
      const connected43c = word('v2ray') === 'Connected' &&
        sessionB && sessionB !== sessionA && F.getHop() === true;
      while (F.BYEDPI.stopReleases.length) F.BYEDPI.stopReleases.shift()();
      const outA43c = await a43c;
      await sleep(20);
      ok(held43c && connected43c && !!outA43c.ok &&
         word('v2ray') === 'Connected' && F.getSession() === sessionB &&
         F.getHop() === true &&
         !F.notices.notes.some((t) => /connect cancelled/.test(t)) &&
         F.notices.errors.length === 0 && F.notices.dialogs.length === 0,
        'L2067-R43c (ADV3-4) stale cancel cleanup after reconnect: B session survives, no Idle, no cancelled note',
        'word=' + word('v2ray') + ' sessionKept=' + (F.getSession() === sessionB));
    }
    /* R43d — NEGATIVE control: a genuine cancel still ends
     * the session, stops the hop, paints Idle with the note. */
    {
      const F = makeFunnel43(funnelRegion42, endFn43);
      F.setSession({ engine: 'v2ray', profileId: 'p1', bytes: 0, down: 0 });
      F.setHop(true);
      F.v2.running = false; EC.engineState.set('v2ray', 'Connecting');
      await F.toggle('v2ray'); // deliberate cancel
      ok(word('v2ray') === 'Idle' && F.getSession() === null &&
         F.getHop() === false && F.BYEDPI.stopCalls === 1 &&
         F.notices.notes.some((t) => /connect cancelled/.test(t)) &&
         F.notices.dialogs.length === 0,
        'L2067-R43d (ADV3-4 NEG) genuine cancel ends session, stops hop, Idle + cancelled note',
        'word=' + word('v2ray'));
    }
    /* R43e — stale disconnect, reconnect B FAILS: nothing
     * leaks — A's unreplaced session is still ended by A's
     * identity cleanup, B's failure stops the hop, and the
     * kill-switch call disarms (no covered word live). */
    {
      const F = makeFunnel43(funnelRegion42, endFn43);
      presetConnected43(F);
      F.BYEDPI.holdStop = true;
      const a43e = F.toggle('v2ray').then(() => ({ ok: true }), (e) => ({ e }));
      const held43e = await waitHeldHop43(F);
      F.BYEDPI.holdStop = false;
      F.v2.failStart = true;
      const origRead43e = EC.readRealState;
      EC.readRealState = async () => ({ word: 'Failed', running: false, detail: 'stub' });
      try { await F.toggle('v2ray'); } finally { EC.readRealState = origRead43e; }
      const failed43e = word('v2ray') === 'Failed' && F.getHop() === false;
      while (F.BYEDPI.stopReleases.length) F.BYEDPI.stopReleases.shift()();
      const outA43e = await a43e;
      await sleep(20);
      ok(held43e && failed43e && !!outA43e.ok &&
         word('v2ray') === 'Failed' && F.getSession() === null &&
         F.getHop() === false && F.disarms() === 1,
        'L2067-R43e (ADV3-4) stale disconnect + failed reconnect: old session ended, hop stopped, kill switch released — no leak',
        'word=' + word('v2ray') + ' session=' + JSON.stringify(F.getSession()) +
        ' disarms=' + F.disarms());
    }
    /* R43f — MUTATION control: both belts removed (token
     * rechecks in the cleanup paths + the session identity
     * guard — the pre-fix shape) resurrects the nulling of
     * B's session under its Connected word. */
    {
      const mutatedRegion43 = funnelRegion42
        .replaceAll('if (!toggleAttemptCurrent(engine, attemptToken)) {',
          'if (false) {');
      const mutatedEnd43 = endFn43.replace(
        'if (expectedSession !== undefined && trafficSession !== expectedSession) return;',
        'if (false) return;');
      ok(mutatedRegion43 !== funnelRegion42 && mutatedEnd43 !== endFn43,
        'L2067-R43f harness: mutation applied to funnel region + endTrafficSession');
      const F = makeFunnel43(mutatedRegion43, mutatedEnd43);
      const sessionA = presetConnected43(F);
      F.BYEDPI.holdStop = true;
      const a43f = F.toggle('v2ray').then(() => ({ ok: true }), (e) => ({ e }));
      const held43f = await waitHeldHop43(F);
      F.BYEDPI.holdStop = false;
      await F.toggle('v2ray'); // reconnect B -> Connected, session B
      const sessionB = F.getSession();
      const connected43f = word('v2ray') === 'Connected' &&
        sessionB && sessionB !== sessionA;
      while (F.BYEDPI.stopReleases.length) F.BYEDPI.stopReleases.shift()();
      await a43f;
      await sleep(20);
      ok(held43f && connected43f && word('v2ray') === 'Connected' &&
         F.getSession() === null,
        'L2067-R43f (ADV3-4 MUTATION) unguarded stale cleanup nulls B session under Connected — proving R43 bites',
        'word=' + word('v2ray') + ' session=' + JSON.stringify(F.getSession()));
    }
  } finally {
    try { await host.stop(); } catch {}
    try { if (host.restore) host.restore(); } catch {}
  }
}

/* ================= Part C: source locks ================= */
function partC() {
  const fetchSrc = read('scripts/fetch-windows-sidecars.ps1');
  ok(/e28b97171b177fda824f06644c45a4c73df7782b/.test(fetchSrc),
    'L2060-S1 fetch pins radiance e28b97171b177fda824f06644c45a4c73df7782b');
  ok(/831f4190419979a0bab356c5d7acaa907dc638ba57ef228d6b49c9667fe2a4bf/.test(fetchSrc),
    'L2060-S1a fetch pins the radiance zip SHA-256');
  ok(/with_gvisor,with_quic,with_dhcp,with_wireguard,with_utls,with_acme,with_clash_api/.test(fetchSrc) &&
     !/tags '[^']*novpn/.test(fetchSrc),
    'L2060-S1b lanternd builds FULL-VPN tags — no novpn in the tag list');
  ok(/common\.Version=v10\.0\.5-beta\.1/.test(fetchSrc),
    'L2060-S1c fetch sets common.Version=v10.0.5-beta.1 (the binary self-identifies)');
  ok(/wintun\.dll/.test(fetchSrc) && /lanternd\.exe/.test(fetchSrc),
    'L2060-S1d fetch stages lanternd.exe with wintun.dll beside it');
  const buildSrc = read('scripts/build-windows.ps1');
  ok(/@\('lantern', 'lanternd\.exe', 'the Lantern engine will report unavailable', 'required'\)/.test(buildSrc),
    'L2060-S2 build stages lanternd.exe as REQUIRED (SCAN 2048 F-11 — a missing sidecar fails the build)');
  const apiSrc = read('electron/host/http-api.js');
  for (const r of ["pattern: ['api', 'lantern', 'start']", "pattern: ['api', 'lantern', 'stop']",
                   "pattern: ['api', 'lantern', 'state']", "pattern: ['api', 'lantern', 'call']",
                   "pattern: ['api', 'lantern', 'status']", "pattern: ['api', 'lantern', 'logs']",
                   "pattern: ['api', 'lantern', 'data-dir']"]) {
    ok(apiSrc.includes(r), 'L2060-S3 http-api carries the Lantern route ' + r);
  }
  const mainSrc = read('electron/main.js');
  ok(/new LanternManager\(\{ corePaths, log: hostLog, procManager \}\)/.test(mainSrc),
    'L2060-S4 main.js constructs the LanternManager on the host');
  /* BUILD 2062 FIX (H-3/H-7): QuitSettle also takes the killswitch
   * + sysproxy deps now (disarm + proxy restore are settle steps);
   * the Lantern wiring is unchanged — the exact-shape regex is
   * retired in favour of a shape pin that allows the two deps. */
  ok(/new QuitSettle\(\{ proc: procManager, lantern: lanternManager, log: hostLog,/.test(mainSrc)
    && /killswitch: \{ disarm:/.test(mainSrc) && /sysproxy: \{ restore:/.test(mainSrc),
    'L2060-S4a main.js wires the LanternManager into quit-settle (R-27) + the H-3/H-7 killswitch/sysproxy settle deps');
  ok(/app\.on\('before-quit'/.test(mainSrc) && /await quitSettle\.settleForQuit\(\)/.test(mainSrc),
    'L2060-S4b main.js holds before-quit while quitSettle.settleForQuit() runs (R-27 wired — the daemon is stopped at quit)');
  const intSrc = read('electron/host/integration.js');
  ok(/case 'lantern\.start'/.test(intSrc) && /case 'lantern\.stop'/.test(intSrc) &&
     /case 'lantern\.state'/.test(intSrc) && /case 'lantern\.call'/.test(intSrc),
    'L2060-S5 integration dispatches lantern.start/stop/state/call to the manager');
  const ctrlSrc = read('electron/renderer/controllers.js');
  ok(/function lanternStatusWord\(body\) \{\s*\n\s*if \(typeof body === 'string'\)/.test(ctrlSrc),
    'L2060-S6a lanternStatusWord takes the bare-string body as the contract (D-1)');
  ok(/const LANTERN_CONNECT_BUDGET_MS = 240000;/.test(ctrlSrc) &&
     /const LANTERN_DISCONNECT_BUDGET_MS = 30000;/.test(ctrlSrc),
    'L2060-S6b connect resolves by 240 s polling, disconnect by 30 s polling (D-4/D-6)');
  ok(/Smart routing is not in the host Lantern API allow-list yet/.test(ctrlSrc),
    'L2060-S6c setSmartRouting refusal text is the allow-list reason');
  /* BUILD 2067 fix ADV2-1/2/3 source locks. */
  const appSrc = read('electron/renderer/app.js');
  ok(!/\.call\('POST'/.test(appSrc) &&
     /await CTRLS\.lantern\.selectServer\(next\.id \|\| next\.serverId\);/.test(appSrc),
    'L2067-S11 (ADV2-2) app.js issues no direct mutating daemon POST; the cycle pick goes through selectServer');
  ok(/selectServer\(id\) \{\s*\n\s*return this\._trackedDaemonPost\('selected', '\/server\/selected', \{ id \}\)\.promise;/.test(ctrlSrc),
    'L2067-S11a (ADV2-2) selectServer is settlement-tracked via _trackedDaemonPost');
  ok(/function paintCancelledIdle\(engine, token\)/.test(appSrc) &&
     /if \(!toggleAttemptCurrent\(engine, attemptToken\)\) \{/.test(appSrc) &&
     !/if \(e && e\.cancelled\) \{[\s\S]{0,200}engineState\.set\(engine, 'Idle'\);/.test(appSrc),
    'L2067-S12 (ADV2-1) funnel cancelled paint is attempt-token owned; no unconditional Idle in the cancelled catch');
  ok(/\(sawDisconnected \|\| floatingConnects\.length > 0\)/.test(ctrlSrc) &&
     !/settledSeq > lastDisconnectPost\.settledSeq/.test(ctrlSrc),
    'L2067-S13 (ADV2-3) re-disconnect keys on a connect floating at disconnect start, never on settlement order');
  /* BUILD 2067 fix ADV3-4 source lock: disconnect/cancel
   * cleanup captures its session, rechecks the attempt token
   * after the hop-stop await, ends the session by identity,
   * and the kill-switch disarm still re-reads live covered
   * words (never token-skipped into a stranded arm). */
  ok(/const sessionAtDisconnect = trafficSession;/.test(appSrc) &&
     /const sessionAtCancel = trafficSession;/.test(appSrc) &&
     /async function endTrafficSession\(expectedSession\)/.test(appSrc) &&
     /if \(expectedSession !== undefined && trafficSession !== expectedSession\) return;/.test(appSrc) &&
     /await endTrafficSession\(sessionAtDisconnect\);/.test(appSrc) &&
     /await endTrafficSession\(sessionAtCancel\)/.test(appSrc) &&
     /async function killSwitchUserDisconnected\(engine\) \{[\s\S]{0,600}if \(killSwitchAnyCoveredLive\(\)\) return;/.test(appSrc),
    'L2067-S14 (ADV3-4) funnel cleanup token-rechecks after hop await, ends session by identity, kill-switch re-reads live words');
  /* The dead Q7 control is gone in the v2059 template: no
   * lantern:// chip, no private-server row on the Lantern page. */
  const tpl = JSON.parse(read('electron/renderer/templates.json'));
  ok(!/lantern:\/\//.test(tpl.lantern) && !/addPrivate/i.test(tpl.lantern) &&
     !/Private servers are not in/.test(tpl.lantern),
    'L2060-S7 the Lantern page carries no lantern:// chip and no private-server row (Q7 closed in v2059)');
  /* No forbidden name anywhere in the Lantern integration. The
   * needle is built from parts so this file itself never carries
   * the literal. */
  const lanternFiles = [
    'electron/host/lantern-manager.js', 'electron/host/http-api.js',
    'electron/host/integration.js', 'electron/host/quit-settle.js',
    'electron/host/converge.js', 'electron/main.js',
    'electron/renderer/controllers.js', 'electron/renderer/templates.json',
    'electron/renderer/app.js', 'scripts/fetch-windows-sidecars.ps1',
    'scripts/build-windows.ps1', 'electron/tools/lantern2050-stub-test.cjs',
    'electron/tools/repair2057-lantern-stub-test.cjs',
    'electron/tools/harness2050-lantern-leg.cjs',
    'electron/tools/lantern2060-stub-test.cjs',
  ];
  const forbiddenName = ['Rayan', ' Vakili'].join('');
  let nameHits = [];
  for (const f of lanternFiles) {
    if (fs.existsSync(path.join(rootDir, f)) && read(f).includes(forbiddenName)) nameHits.push(f);
  }
  ok(nameHits.length === 0, 'L2060-S8 the forbidden owner name appears in no Lantern file', nameHits.join(','));
  /* The legacy bridge is gone with the cut (its stale novpn header
   * with it) — Q1 from the Dec-9 proofs is moot, not open. */
  ok(!fs.existsSync(path.join(rootDir, 'lantern-bridge', 'main.go')),
    'L2060-S9 lantern-bridge/ is absent — the stale novpn header died with the cut (Q1 moot)');
  /* SHA-256 hash locks: the four Lantern-owned files are
   * content-identical to v2059 (fe6979e). A hash change here means
   * the keep was touched — it must carry a recorded reason.
   * BUILD 2060 fix: the hash is taken over LF-normalized content
   * (see the sha256 helper) so a Windows CRLF checkout does not
   * trip the lock — CI 48586245989 proved the raw-byte form fails
   * on CRLF bytes while the content is identical. */
  const v2059 = {
    'electron/host/lantern-manager.js': 'af33a97222e1e72703bcc38fc0bafe2fa4a7b516597453c98f680059b619b096',
    'electron/tools/lantern2050-stub-test.cjs': '645e3ef0c88dfbb1b7e813d76ccbed4306b4567ac8247567030b99c913e5ed5f',
    'electron/tools/repair2057-lantern-stub-test.cjs': 'fde2c96ceb35d7174582938b02ad0f3ced540131fb37de6c1f0513add51b00f2',
    'electron/tools/harness2050-lantern-leg.cjs': 'b26fcc483658a1852995191c094fca6edb360d4d1db6e4e4b1c3969702034b39',
  };
  for (const [f, h] of Object.entries(v2059)) {
    const actual = sha256(fs.readFileSync(path.join(rootDir, f)));
    ok(actual === h, 'L2060-S10 hash lock ' + f + ' == v2059 fe6979e', actual.slice(0, 16) + ' != ' + h.slice(0, 16));
  }
}

(async () => {
  await partA();
  await partB();
  partC();
  console.log('---');
  console.log('lantern2060: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
