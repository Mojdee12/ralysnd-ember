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
 * Run: node electron/tools/repair2048d-stub-test.cjs */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');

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

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true },
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async () => null, set: async () => {} },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    /* Plain proof fetch: Mozilla start() proves traffic through
     * the core proxy via speedTest. */
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => { S.prepMozCalls++; return { ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10822' }; },
    /* The read-only recorded-listen bridge (main.js
     * ember:mozillaRecordedListen): returns config.json's
     * dashboard.listen; main then aims its own dashboard calls
     * at that listen (its local token travels with them, as in
     * guardianStatus). NO bind test, NO move, NO write. */
    mozillaRecordedListen: async () => {
      S.recordedCalls++;
      if (S.recordedListen) {
        const p = Number(String(S.recordedListen).split(':').pop());
        if (Number.isInteger(p)) S.dashboardLivePort = p;
      }
      return S.recordedListen;
    },
    httpLocal: async () => (S.dashboardLivePort === S.corePort
      ? { status: 200, json: { state: 'ready' }, text: '' }
      : { status: 0, error: 'dashboard unreachable', json: null }),
    onEvent: () => {},
  },
};

function resetEngine(c, word) { if (c) { c.running = false; if ('tunRaised' in c) c.tunRaised = false; } if (word) EC.engineState.set(word, 'Idle'); }

(async () => {
  /* ================= main: the read-only bridge ================= */
  const recHandler = sliceOf(mainSrc, "ipcMain.handle('ember:mozillaRecordedListen'", '/* Lantern data-dir');
  ok(recHandler.length > 40, 'main: ember:mozillaRecordedListen IPC handler exists', 'len=' + recHandler.length);
  ok(/mozillaRecordedListen/.test(recHandler), 'main: the handler is backed by the mozillaRecordedListen reader');
  const helpersChunk = sliceOf(mainSrc, '/* Mozilla dashboard port helpers (BUILD 2048 fix-round F)',
    "ipcMain.handle('ember:prepareMozillaData'");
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
  eval(ctrlSrc);
  EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers && EC.controllers.mozilla, 'controllers load under the stub');
  EC.engineState.on((e, w) => S.words.push(e + ':' + w));

  /* ================= 1. S-2 residual — recorded-listen adoption ================= */
  const moz = EC.controllers.mozilla;
  resetEngine(moz, 'mozilla');
  moz._corePreparedSession = false;
  moz.dashboardBase = 'http://127.0.0.1:10820';
  S.mozRunning = true;              // the service still holds our core
  S.corePort = 10821;               // …on the port a previous session moved it to
  S.dashboardLivePort = 10820;      // this session (and main) still aim at the default
  S.recordedListen = '127.0.0.1:10821';
  S.prepMozCalls = 0; S.mozStarts = 0; S.recordedCalls = 0;

  // Negative control first: a recorded listen where NOTHING
  // answers is not adoptable, and the probe restores the base.
  S.recordedListen = '127.0.0.1:10829';
  let adoptDead = '__unset__';
  try { adoptDead = await moz._adoptableRunningCore(); } catch (e) { adoptDead = 'threw: ' + e.message; }
  ok(adoptDead === false, 'S-2r: a recorded listen with no dashboard answering is NOT adoptable', String(adoptDead));
  ok(moz.dashboardBase === 'http://127.0.0.1:10820',
    'S-2r: a failed recorded-listen probe restores the session dashboard base', moz.dashboardBase);

  // The owner's scenario: recorded listen answers -> adopt it.
  S.recordedListen = '127.0.0.1:10821';
  S.dashboardLivePort = 10820;
  let mozErr = null;
  try { await moz.start([], null, { proxyMode: true }); } catch (e) { mozErr = e; }
  ok(!mozErr, 'S-2r: start() adopts the still-running core on the recorded listen (no failure)', mozErr && mozErr.message);
  ok(S.recordedCalls >= 1, 'S-2r: the recorded listen was probed during adoption', 'calls=' + S.recordedCalls);
  ok(moz.dashboardBase === 'http://127.0.0.1:10821',
    'S-2r: dashboardBase becomes the recorded listen 10821', moz.dashboardBase);
  ok(S.prepMozCalls === 0, 'S-2r: prepareMozillaData is NEVER called (its bind test would move our own core\'s port)', 'prep=' + S.prepMozCalls);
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
