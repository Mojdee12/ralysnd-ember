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
 *  2  Psiphon connectGen race: waitTunnelProof must re-check the
 *       generation AFTER the gate fetch awaits — a fetch that
 *       returns ok after stop() bumped the generation is stale
 *       and must NOT prove the tunnel; and the ladder wrapper's
 *       cancelled branches must clear `running` as well as the
 *       state word, so a torn-down engine never reports
 *       running=true.
 *  3  EmberWarp adoption S-4 parity: proveProcLive's EmberWarp
 *       branch earns Connected on the SOCKS fetch alone, but
 *       start() in TUN mode additionally requires the direct
 *       (post-bridge) fetch proof. Adoption in TUN mode must
 *       require directFetchProof too; proxy mode must not.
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
  psiRunning: false,
  fetchSocks: { ok: true, bytes: 1000, ms: 5 },
  fetchDirect: { ok: true, text: 'x' },
  speedTestFn: null, speedTestCalls: 0,
  storeData: { aetherRegistered: true },
};
let EC = null;

async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.state':
      if (params.name === 'mozilla') return { running: S.mozRunning };
      if (params.name === 'psiphon') return { running: S.psiRunning };
      if (params.name === 'aether' || params.name === 'usque') return { running: true };
      return { running: false };
    case 'proc.start':
      if (params.name === 'mozilla') { S.mozRunning = true; S.mozStarts++; }
      if (params.name === 'psiphon') {
        S.psiRunning = true;
        // start() resets tunnelCount per rung; the core's own
        // Tunnels notice is what re-arms it before the gate fetch.
        if (EC) setTimeout(() => EC.controllers.psiphon.onOutput('{"noticeType":"Tunnels","data":{"count":1}}'), 30);
      }
      return { ok: true };
    case 'proc.stop':
      if (params.name === 'mozilla') S.mozRunning = false;
      if (params.name === 'psiphon') S.psiRunning = false;
      return { ok: true };
    case 'tun.state': return { state: 'up' };
    case 'wg.state': return { running: false, state: 'stopped' };
    case 'lantern.state': return { running: false };
    case 'lantern.call': return { status: 200, body: JSON.stringify({ state: 'Disconnected' }) };
    default: return { ok: true };
  }
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true, emberwarpEngine: 'aether' },
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async k => (k in S.storeData ? S.storeData[k] : null), set: async (k, v) => { S.storeData[k] = v; } },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async opts => { S.calls.push(['speedTest', opts]); S.speedTestCalls++; return S.speedTestFn ? S.speedTestFn() : S.fetchSocks; },
    fetchText: async url => { S.calls.push(['fetchText', { url }]); return S.fetchDirect; },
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
    stagePsiphon: async () => ({ ok: true, dataDir: 'C:\\ud\\psiphon', configPath: 'C:\\ud\\psiphon\\psiphon.config', serverListPath: 'C:\\ud\\psiphon\\server_entries.txt' }),
    aetherIdentityExists: async () => true,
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

  /* ================= 2. Psiphon connectGen race ================= */
  const gateSlice = sliceOf(ctrlSrc, 'async waitTunnelProof', 'async stop()');
  const fetchIdx = gateSlice.indexOf('speedTest');
  ok(fetchIdx >= 0 && gateSlice.lastIndexOf('connectGen') > fetchIdx,
    'Psiphon race: waitTunnelProof re-checks connectGen AFTER the gate fetch await (static)',
    'fetchIdx=' + fetchIdx + ' lastGenIdx=' + gateSlice.lastIndexOf('connectGen'));

  const psi = EC.controllers.psiphon;
  resetEngine(psi, 'psiphon');
  psi.ladderRungs = [{ name: 'r1', protocols: null, budgetMs: 60000 }];
  psi.tunnelCount = 1; psi.tunnelLost = false;   // the gate goes straight to its fetch
  S.psiRunning = false; S.speedTestCalls = 0;
  let releaseFetch = null;
  S.speedTestFn = () => new Promise(res => { releaseFetch = () => res({ ok: true, bytes: 1000, ms: 5 }); });
  S.words.length = 0;
  let psiSettled = false, psiErr = null;
  const psiP = psi.start([], null, { proxyMode: true })
    .then(() => { psiSettled = true; }, e => { psiSettled = true; psiErr = e; });
  const waitDeadline = Date.now() + 10000;
  while (!releaseFetch && Date.now() < waitDeadline) await sleep(100);
  ok(!!releaseFetch, 'Psiphon race: the gate fetch is in flight', 'speedTestCalls=' + S.speedTestCalls);
  await psi.stop();                    // the owner disconnects mid-fetch: gen bumps, engine torn down
  if (releaseFetch) releaseFetch();    // …and only THEN does the fetch return ok
  await Promise.race([psiP, sleep(8000)]);
  ok(psiSettled, 'Psiphon race: the start settles after the mid-fetch stop()', psiErr && psiErr.message);
  ok(psi.running === false, 'Psiphon race: running === false after the stale fetch returned ok', 'running=' + psi.running);
  ok(EC.engineState.get('psiphon') !== 'Connected' && !S.words.includes('psiphon:Connected'),
    'Psiphon race: the stale fetch never earns Connected', EC.engineState.get('psiphon'));
  S.speedTestFn = null;
  psi.ladderRungs = null; psi.tunnelCount = 0;

  /* ================= 3. EmberWarp adoption S-4 parity ================= */
  const ew = EC.controllers.emberwarp, mq = EC.controllers.masque;
  global.window.__emberSettings = { tunMode: true, emberwarpEngine: 'aether' };
  resetEngine(ew, 'emberwarp'); resetEngine(mq, 'masque');
  S.fetchSocks = { ok: true, bytes: 1000, ms: 5 };
  S.fetchDirect = { ok: false, error: 'tun fetch boom' };
  await EC.reconcile({});
  ok(EC.engineState.get('emberwarp') !== 'Connected' && !ew.running,
    'S-4 parity: TUN adoption + SOCKS proof ok + direct fetch FAILS -> NOT Connected', EC.engineState.get('emberwarp'));
  S.fetchDirect = { ok: true, text: 'x' };
  await EC.reconcile({});
  ok(EC.engineState.get('emberwarp') === 'Connected' && ew.running === true,
    'S-4 parity: TUN adoption + SOCKS proof ok + direct fetch ok -> Connected', EC.engineState.get('emberwarp'));
  resetEngine(ew, 'emberwarp'); resetEngine(mq, 'masque');
  // Proxy mode: no TUN was raised by the adopted session, so no
  // direct-fetch proof may be demanded.
  global.window.__emberSettings = { tunMode: false, emberwarpEngine: 'aether' };
  S.fetchDirect = { ok: false, error: 'tun fetch boom' };
  await EC.reconcile({});
  ok(EC.engineState.get('emberwarp') === 'Connected' && ew.running === true,
    'S-4 parity: PROXY-mode adoption does NOT demand the direct fetch (SOCKS proof alone adopts)', EC.engineState.get('emberwarp'));
  resetEngine(ew, 'emberwarp'); resetEngine(mq, 'masque');
  global.window.__emberSettings = { tunMode: true, emberwarpEngine: 'aether' };

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
