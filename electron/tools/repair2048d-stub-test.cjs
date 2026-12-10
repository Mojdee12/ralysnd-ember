'use strict';
/* Repair-2048 MINI FIX ROUND (workstream D — Electron shell):
 *  1  S-2 residual: app restart + a dashboard port moved in a
 *       PREVIOUS session. The core still runs (service-owned) on
 *       the listen recorded in config.json (e.g. 127.0.0.1:10821)
 *       while this session's dashboardBase reset to 10820 and no
 *       prepare happened. MozillaController.start's adoption path
 *       must ALSO probe the recorded listen (via main's READ-ONLY
 *       ember:mozillaRecordedListen bridge — no bind test, no
 *       port move, no config write) before concluding the core
 *       is not adoptable and falling into prepareMozillaData,
 *       whose bind test would see OUR OWN core's port taken and
 *       move the config away from the live core.
 *  2  [RETIRED with the 2059 engine cut: the Psiphon
 *       connectGen race — PsiphonEngine is deleted.]
 *  3  [RETIRED with the 2059 engine cut: EmberWarp adoption
 *       S-4 parity — EmberWarp is deleted.]
 *
 * Loads the REAL renderer/controllers.js under a window stub
 * (the probe2044 / repair2048c shape) and extracts main.js's
 * Mozilla port-helpers chunk for the read-only bridge lock.
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * controllers drive the REAL HTTP API server (shared
 * http-stub-host.cjs); the recorded-listen read is GET
 * /api/mozilla/recorded-listen and adoption is POST
 * /api/mozilla/adopt-recorded-listen, both modelled by deps
 * that emulate main (pure read; adopt probes + re-aims only
 * on success).
 * Run: node electron/tools/repair2048d-stub-test.cjs */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const httpApiSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'http-api.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}

/* ---------------- stub state ---------------- */
const S = {
  calls: [], words: [],
  mozRunning: false, mozStarts: 0, prepMozCalls: 0,
  corePort: 0,            // the port the (stub) core actually answers on
  dashboardLivePort: 10820, // the port main's httpLocal currently aims at
  recordedListen: null, recordedCalls: 0,
};
let EC = null;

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
    case 'tun.state': return { state: 'up' };
    case 'lantern.state': return { running: false };
    case 'lantern.call': return { status: 200, body: JSON.stringify({ state: 'Disconnected' }) };
    default: return { ok: true };
  }
}

/* The fake core behind the REAL HTTP API server (started in
 * the IIFE, before controllers load). The dashboard dep answers
 * only when main's base (S.dashboardLivePort) is the port the
 * stub core actually answers on; the StatusView carries a live
 * upstream + accepting pass + growing traffic so the 2054
 * traffic proof returns fast. The recorded-listen read is PURE
 * (BUILD 2048 G5/N2); the adopt verb emulates main — it reads
 * the recorded listen, probes it, and re-aims main's base ONLY
 * on success. */
let mozTraffic = 0;
async function startHost() {
  await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    storeGet: async () => null,
    storeSet: async () => {},
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => { S.prepMozCalls++; return { ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10822' }; },
    mozillaRecordedListen: async () => { S.recordedCalls++; return S.recordedListen; },
    /* BUILD 2060: the adoption lives in ensure-core now (main.js
     * mozillaEnsureCore → prepareMozillaData's live probe + the
     * driver connect). This override emulates it: read the
     * recorded listen, probe it (live = the stub core's port),
     * re-aim the dashboard at it ONLY on success, and report
     * adoption (owned:false) or notAnswering. prepareMozillaData
     * is never consulted by the adapter — the S-2 rule (never
     * bind-test/move under a live core) holds by construction. */
    mozillaEnsureCore: async () => {
      S.recordedCalls++;
      const rec = S.recordedListen;
      const port = typeof rec === 'string' ? Number(String(rec).split(':').pop()) : NaN;
      if (rec && port === S.corePort) {
        S.dashboardLivePort = port;
        S.ensureBase = 'http://' + rec;
        return { ok: true, base: S.ensureBase, owned: false };
      }
      return { ok: false, problem: 'notAnswering', error: 'no Mozilla core answers at the recorded listen' };
    },
    mozillaAdoptRecordedListen: async () => {
      S.recordedCalls++;
      const rec = S.recordedListen;
      if (typeof rec !== 'string') return { ok: false };
      const p = Number(String(rec).split(':').pop());
      if (p === S.corePort) { S.dashboardLivePort = p; return { ok: true, base: 'http://' + rec }; }
      return { ok: false };
    },
    mozillaDashboard: async (opts) => {
      if (opts.path === '/api/status') {
        if (S.dashboardLivePort !== S.corePort) return { status: 0, error: 'dashboard unreachable', json: null };
        mozTraffic += 500;
        return { status: 200, json: {
          accounts: { total: 1 }, active_account: { id: 'a1' },
          pass_expires_at: Math.floor(Date.now() / 1000) + 3600,
          proxy: { upstream: 'muc139.phi.network.mozilla.com' },
          pass: { accepting: true, reason: '', last_error: '' },
          traffic: { up: mozTraffic, down: mozTraffic * 2, direct_up: 0, direct_down: 0 },
        } };
      }
      return { status: 200, json: { path: '/app/login/abc123' } };
    },
  });
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true },
};

function resetEngine(c, word) { if (c) { c.running = false; if ('tunRaised' in c) c.tunRaised = false; } if (word) EC.engineState.set(word, 'Idle'); }

(async () => {
  /* ================= main: the read-only bridge ================= */
  ok(/pattern: \['api', 'mozilla', 'recorded-listen'\]/.test(httpApiSrc) &&
     /pattern: \['api', 'mozilla', 'adopt-recorded-listen'\]/.test(httpApiSrc) &&
     /mozillaRecordedListen, mozillaAdoptRecordedListen,/.test(mainSrc),
    'main: GET /api/mozilla/recorded-listen + POST /api/mozilla/adopt-recorded-listen are HTTP routes wired to main\'s reader + adopt verb');
  const helpersChunk = sliceOf(mainSrc, '/* Mozilla dashboard port helpers (BUILD 2048 fix-round F)',
    '/* Mozilla data-dir preparation');
  const readerSlice = sliceOf(helpersChunk, 'function mozillaRecordedListen', '/* Mozilla data-dir preparation');
  ok(readerSlice.length > 80, 'main: mozillaRecordedListen reader extracted from the port-helpers chunk', 'len=' + readerSlice.length);
  ok(/readFileSync/.test(readerSlice) && /config\.json/.test(readerSlice) && /dashboard/.test(readerSlice),
    'main: the reader reads config.json\'s dashboard.listen');
  ok(!/mozillaChooseListen|mozillaPortIsFree|writeFileSync|mkdirSync|renameSync|copyFileSync/.test(readerSlice),
    'main: the reader is READ-ONLY — no bind test, no port move, no filesystem write');

  // Behavioural: drive the real reader against a temp data dir.
  const MH = { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ember-moz-rec-')) };
  let recResult = '__unset__', recDead = '__unset__', recAbsent = '__unset__', fileAfter = null, dirAfter = null;
  try {
    const cfgText = JSON.stringify({ dashboard: { listen: '127.0.0.1:10821' }, other: 1 }, null, 2);
    fs.writeFileSync(path.join(MH.dir, 'config.json'), cfgText);
    const driver = `
      MH.result = mozillaRecordedListen();
      MH.aimedAt = currentMozillaListen;
    `;
    await eval('(async () => { let currentMozillaListen = \'127.0.0.1:10820\'; const mozillaDataDir = () => MH.dir;\n' +
      helpersChunk + '\n' + driver + '\n})()');
    recResult = MH.result;
    fileAfter = fs.readFileSync(path.join(MH.dir, 'config.json'), 'utf8');
    dirAfter = fs.readdirSync(MH.dir).sort().join(',');
    ok(recResult === '127.0.0.1:10821', 'main: recorded listen 10821 is returned verbatim', String(recResult));
    /* BUILD 2048 G5 (N2) SUPERSEDES the original aimedAt lock:
     * the read used to re-aim main's base unconditionally —
     * that side effect WAS the defect (a dead recorded listen
     * stranded every dashboard call, nothing restored it).
     * The read is now PURE; re-aiming belongs to main's adopt
     * verb, which probes first (locked in repair2048l). */
    ok(MH.aimedAt === '127.0.0.1:10820',
      'main: after reading, main\'s dashboard base is UNCHANGED (the read is pure — adoption probes in main, G5/N2)', String(MH.aimedAt));
    ok(fileAfter === cfgText && dirAfter === 'config.json',
      'main: reading the recorded listen leaves config.json byte-identical and creates nothing', dirAfter);
    // No listen configured -> null; missing file -> null.
    fs.writeFileSync(path.join(MH.dir, 'config.json'), JSON.stringify({ dashboard: {} }));
    await eval('(async () => { let currentMozillaListen = \'127.0.0.1:10820\'; const mozillaDataDir = () => MH.dir;\n' +
      helpersChunk + '\nMH.dead = mozillaRecordedListen();\n})()');
    recDead = MH.dead;
    fs.rmSync(path.join(MH.dir, 'config.json'));
    await eval('(async () => { let currentMozillaListen = \'127.0.0.1:10820\'; const mozillaDataDir = () => MH.dir;\n' +
      helpersChunk + '\nMH.absent = mozillaRecordedListen();\n})()');
    recAbsent = MH.absent;
  } catch (e) { ok(false, 'main: recorded-listen reader harness ran', String(e && e.stack || e)); }
  ok(recDead === null, 'main: no dashboard.listen in config -> null (nothing invented)', String(recDead));
  ok(recAbsent === null, 'main: missing config.json -> null (no creation, no throw)', String(recAbsent));
  try { fs.rmSync(MH.dir, { recursive: true, force: true }); } catch {}

  /* ================= controllers load ================= */
  await startHost();
/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
  eval(ctrlSrc);
  EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers && EC.controllers.mozilla, 'controllers load under the stub');
  EC.engineState.on((e, w) => S.words.push(e + ':' + w));

  /* ================= 1. S-2 residual — recorded-listen adoption ================= */
  const moz = EC.controllers.mozilla;
  resetEngine(moz, 'mozilla');
  S.mozRunning = true;              // the service still holds our core
  S.corePort = 10821;               // …on the port a previous session moved it to
  S.dashboardLivePort = 10820;      // this session (and main) still aim at the default
  S.recordedListen = '127.0.0.1:10821';
  S.prepMozCalls = 0; S.mozStarts = 0; S.recordedCalls = 0; S.ensureBase = null;

  /* BUILD 2060: _adoptableRunningCore is retired with the old
   * controller — adoption is ensure-core's job now (the
   * override above emulates main.js). The negative control
   * drives the adapter's ensureCoreRunning: a recorded listen
   * where NOTHING answers fails fast (notAnswering is terminal
   * — no 15 s poll), and the session base is unchanged. */
  S.recordedListen = '127.0.0.1:10829';
  let adoptDead = '__unset__';
  try { await moz.ensureCoreRunning(); adoptDead = 'no-throw'; } catch (e) { adoptDead = 'threw: ' + e.message; }
  ok(String(adoptDead).startsWith('threw:'), 'S-2r: a recorded listen with no dashboard answering is NOT adoptable (ensure-core fails)', String(adoptDead));
  ok(S.dashboardLivePort === 10820 && S.ensureBase === null,
    'S-2r: a failed recorded-listen probe leaves the session dashboard base unchanged (10820)', 'live=' + S.dashboardLivePort);

  // The owner's scenario: recorded listen answers -> adopt it.
  S.recordedListen = '127.0.0.1:10821';
  S.dashboardLivePort = 10820;
  let mozErr = null;
  try { await moz.start([], null, { proxyMode: true }); } catch (e) { mozErr = e; }
  ok(!mozErr, 'S-2r: start() adopts the still-running core on the recorded listen (no failure)', mozErr && mozErr.message);
  ok(S.recordedCalls >= 1, 'S-2r: the recorded listen was probed during adoption', 'calls=' + S.recordedCalls);
  ok(S.ensureBase === 'http://127.0.0.1:10821',
    'S-2r: the settled base becomes the recorded listen 10821', String(S.ensureBase));
  ok(S.prepMozCalls === 0, 'S-2r: prepareMozillaData is NEVER called by the adapter (its bind test would move our own core\'s port)', 'prep=' + S.prepMozCalls);
  ok(S.mozStarts === 0, 'S-2r: no new spawn (proc.start for mozilla never issued)', 'starts=' + S.mozStarts);
  ok(moz.running === true && EC.engineState.get('mozilla') === 'Connected',
    'S-2r: the adopted core earns Connected', EC.engineState.get('mozilla'));
  S.mozRunning = false;
  await moz.stop().catch(() => {});
  resetEngine(moz, 'mozilla');

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
