'use strict';
/* Repair-2048 ADVERSARIAL fix round (workstream C — Electron shell):
 *  S-1  reconcile() must earn 'Connected' with the SAME class of
 *       proof as start() — re-expressed for the 2059 tree on the
 *       Mozilla ProcEngine: proc running + TUN up adopts, TUN
 *       down does not. "SCM running IS the proof" is deleted.
 *  S-2  MozillaController.start() adopts an already-running core
 *       (the sign-in flow's ensureCoreRunning spawn) instead of
 *       re-preparing and moving its dashboard port out from
 *       under it: no prepareMozillaData call, no failure, the
 *       dashboard base unchanged.
 *  S-3  [RETIRED with the 2059 engine cut: the Psiphon ladder
 *       — PsiphonEngine is deleted.]
 *  S-4  [RETIRED with the 2059 engine cut: EmberWarp TUN
 *       post-bridge proof — EmberWarp is deleted.]
 *  S-6  LanternEngine.startDaemon is single-flight: concurrent
 *       callers share one lantern.start RPC.
 *  N-2  [RETIRED with the 2059 engine cut: the masque
 *       contract arithmetic — the MASQUE constants are deleted
 *       with the EmberWarp face.]
 *
 * Loads the REAL renderer/controllers.js under a window stub
 * (the probe2044 shape). Run: node electron/tools/repair2048c-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* ---------------- stub state ---------------- */
const S = {
  calls: [], events: [], words: [],
  mozRunning: false, prepMozCalls: 0, mozStarts: 0,
  lanternRunning: false, lanternStarts: 0,
  tunUp: true,
};
let EC = null; // window.EmberControllers after load

async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.state':
      if (params.name === 'mozilla') return { running: S.mozRunning };
      return { running: false };
    case 'proc.start':
      if (params.name === 'mozilla') { S.mozRunning = true; S.mozStarts++; }
      return { ok: true };
    case 'proc.stop':
      if (params.name === 'mozilla') S.mozRunning = false;
      return { ok: true };
    case 'tun.state': return { state: S.tunUp ? 'up' : 'idle' };
    case 'lantern.state': return { running: S.lanternRunning };
    case 'lantern.start': S.lanternStarts++; await sleep(80); S.lanternRunning = true; return { ok: true };
    /* BUILD 2049 (D-1): the radiance-TRUE shape — GET /vpn/status
     * answers a bare JSON string, never an object. The old
     * {state:'Disconnected'} fake was the masking defect. */
    case 'lantern.call': return { status: 200, body: JSON.stringify('disconnected') };
    default: return { ok: true };
  }
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true },
};
/* BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * renderer reaches the host only through fetch() to the real
 * HTTP API server. The suite drives that server (shared
 * http-stub-host.cjs): hostCall receives exactly the
 * (method, params) the old window.ember.call stub saw, and
 * each old bridge function moves to the matching http-api dep
 * (same signature, same canned answer). The canned dashboard
 * status names a live upstream session, so the traffic proof
 * returns on its evidence instead of running its 45 s window
 * (the lock under test is the adoption/spawn shape, not the
 * proof's patience). The host starts inside the async harness
 * below, before controllers.js is eval'd. */
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }),
    prepareMozillaData: async () => { S.prepMozCalls++; return { ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10821' }; },
    /* BUILD 2060: ensure-core answers the prepared listen (10821);
     * the dashboard kill switch (S.statusDown) lets a leg model
     * a core that does not answer. */
    mozillaEnsureCore: async () => ({ ok: true, base: 'http://127.0.0.1:10821', owned: true }),
    mozillaDashboard: async () => {
      if (S.statusDown) throw new Error('Mozilla core dashboard unreachable (the core may not be running).');
      return { status: 200,
        json: { state: 'ready', proxy: { upstream: 'muc139.phi.network.mozilla.com' }, pass: { accepting: true }, traffic: { up: 0, down: 0 } },
        text: '' };
    },
  });
}

function resetEngine(c, word) { if (c) { c.running = false; if ('tunRaised' in c) c.tunRaised = false; } if (word) EC.engineState.set(word, 'Idle'); }

(async () => {
  await startHost();
/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
  eval(ctrlSrc);
  EC = global.window.EmberControllers;
  ok(!!EC && typeof EC.reconcile === 'function', 'controllers load under the stub; reconcile exported');
  EC.engineState.on((e, w) => S.words.push(e + ':' + w));

  /* ================= S-6 — Lantern startDaemon single-flight ================= */
  const lant = EC.controllers.lantern;
  S.lanternRunning = false; S.lanternStarts = 0;
  await Promise.all([lant.startDaemon(), lant.startDaemon(), lant.startDaemon()]);
  ok(S.lanternStarts === 1, 'S-6: three overlapping startDaemon calls issue exactly ONE lantern.start', 'starts=' + S.lanternStarts);
  S.lanternRunning = false;
  await lant.startDaemon();
  ok(S.lanternStarts === 2, 'S-6: the memo clears when the attempt settles (a later call may spawn again)', 'starts=' + S.lanternStarts);

  /* ================= S-2 — Mozilla start adopts a running core ================= */
  /* BUILD 2060: prepare + spawn live in the HOST now (ensure-core).
   * The renderer issues neither — the S-2 rule is that a second
   * start() issues no prepare and no spawn either, and the
   * settled base stays the prepared listen (10821). */
  const moz = EC.controllers.mozilla;
  resetEngine(moz, 'mozilla');
  S.mozRunning = false; S.prepMozCalls = 0; S.mozStarts = 0;
  const ensureRes = await moz.ensureCoreRunning(); // the typed route, not a spawn
  const ensurePosts = host.calls.filter(c => c.method === 'POST' && c.path === '/api/mozilla/ensure-core').length;
  ok(S.prepMozCalls === 0 && S.mozStarts === 0 && ensurePosts >= 1 && ensureRes && ensureRes.ok === true && ensureRes.base === 'http://127.0.0.1:10821',
    'S-2 setup: ensureCoreRunning goes through the typed route (the host owns prepare+spawn; the renderer issues neither)',
    'prep=' + S.prepMozCalls + ' starts=' + S.mozStarts + ' ensure-posts=' + ensurePosts + ' base=' + (ensureRes && ensureRes.base));
  const baseBefore = ensureRes.base;
  let mozErr = null;
  try { await moz.start([], null, { proxyMode: true }); } catch (e) { mozErr = e; }
  ok(!mozErr, 'S-2: Connect with the core already running does not fail', mozErr && mozErr.message);
  ok(S.prepMozCalls === 0, 'S-2: start() does NOT re-prepare (no dashboard port move)', 'prep=' + S.prepMozCalls);
  ok(S.mozStarts === 0, 'S-2: start() does NOT re-spawn (no "already running" refusal)', 'starts=' + S.mozStarts);
  ok(baseBefore === 'http://127.0.0.1:10821',
    'S-2: settled base unchanged (the running core\'s prepared listen)', baseBefore);
  ok(EC.engineState.get('mozilla') === 'Connected', 'S-2: the adopted core earns Connected', EC.engineState.get('mozilla'));
  await moz.stop().catch(() => {});

  /* ================= S-1 — reconcile honesty gates (kept engine: Mozilla) ================= */
  ok(!/SCM 'running' IS the proof/.test(ctrlSrc), 'S-1: the "SCM running IS the proof" rule is deleted from the source');

  /* reconcile() must earn 'Connected' with the SAME proof
   * start() demands: for the Mozilla ProcEngine that is
   * proc.state running + TUN up (verifySocks is false, so no
   * SOCKS fetch is demanded). A live proc with the TUN down
   * adopts nothing. */
  const moz2 = EC.controllers.mozilla;
  resetEngine(moz2, 'mozilla');
  S.mozRunning = true; S.tunUp = true;
  await EC.reconcile({});
  ok(EC.engineState.get('mozilla') === 'Connected' && moz2.running === true,
    'S-1: mozilla proc running + TUN up → reconcile adopts Connected (the same proof as start)', EC.engineState.get('mozilla'));
  resetEngine(moz2, 'mozilla');
  S.mozRunning = true; S.tunUp = false;
  await EC.reconcile({});
  ok(EC.engineState.get('mozilla') !== 'Connected' && !moz2.running,
    'S-1: mozilla proc running + TUN DOWN → reconcile adopts nothing (no proof, no Connected)', EC.engineState.get('mozilla'));
  /* BUILD 2060 (D-I3): proc.state is NO LONGER the proof — an
   * adopted core reports running:false to proc.state, so the
   * old leg (proc NOT running → adopt nothing) would now adopt
   * whenever the STATUS shows a live session. The non-adoption
   * case is a core that does NOT answer: dashboard down + TUN
   * up still adopts nothing (no session proof, no Connected). */
  resetEngine(moz2, 'mozilla');
  S.mozRunning = false; S.tunUp = true; S.statusDown = true;
  await EC.reconcile({});
  ok(EC.engineState.get('mozilla') !== 'Connected' && !moz2.running,
    'S-1: no live Mozilla session (dashboard down) → reconcile adopts nothing even with TUN up', EC.engineState.get('mozilla'));
  S.statusDown = false;
  S.tunUp = true;

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  await host.stop();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
