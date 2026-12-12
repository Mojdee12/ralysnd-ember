'use strict';
/* Repair-2048F (BUILD 2048, scan-fix workstream P2 — Electron shell
 * honesty batch; scan2048-obsessive-progress.md F-8/F-10/F-15/F-17):
 *  F-8  Lantern can never disconnect: toggleConnect pre-paints
 *       'Stopping' BEFORE the lantern branch tests === 'Connected',
 *       and LanternEngine has no `running` — wasConnected must be
 *       captured before the pre-paint and the branch must use it.
 *  F-10 svc:install shell timeout (120 s) < the installer's own
 *       150 s budget — one documented 180 s constant, and on
 *       timeout a re-check of install-result.json / svc:status
 *       before failure is reported.
 *  F-15a reconcile() keys Xray adoption to the session's engine
 *       (opts.sessionEngine) — the v2ray face adopts the live
 *       Xray session.
 *  F-15d stop() honesty: ProcEngine / ByeDpiController stop
 *       errors keep running=true, paint 'Failed', and rethrow
 *       (the WgEngine pattern).
 *  F-15e systemProxy is write-only — both writers removed, the
 *       dead key removed from both DEFAULT copies, no copy may
 *       claim a system-proxy effect.
 *  F-17 updater discovers via the releases LIST (not
 *       /releases/latest); app checkUpdate has try/catch with
 *       visible feedback; Servers inspector CONNECT flips to
 *       DISCONNECT; the toggleConnect catch restores 'Connected'
 *       when the engine is still running; dead code
 *       (LanternEngine.stopDaemon, store keys sessionBudget /
 *       batteryReport / leakTestOnConnect) removed after a
 *       conclusive full-tree grep (zero callers/readers).
 *
 * Loads the REAL renderer/controllers.js under a window stub
 * (the repair2048e shape) and source-locks app.js / main.js.
 * Run: node electron/tools/repair2048f-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* BUILD 2049: URL-aware probe responder — the D6 data
 * probe (generate_204 / 64 KiB download / echo upload / trace)
 * rides the same speedTest bridge in these fixtures; answer its
 * endpoint families with the shapes the probe judges whenever
 * the fixture's base fetch succeeds, and pass everything else
 * (incl. all failures) through untouched. */
function probeAware(opts, base) {
  if (!base || !base.ok) return base;
  const url = String((opts && opts.url) || '');
  if (/generate_204/.test(url)) return { ok: true, status: 204, bytes: 0, ms: 1 };
  if (/__down\?bytes=/.test(url)) return { ok: true, status: 200, bytes: 65536, ms: 1 };
  if (/\/(post)$/.test(url) || url.includes('/post')) return { ok: true, status: 200, bytes: 10, ms: 1, text: String((opts && opts.body) || '') };
  if (/cdn-cgi\/trace/.test(url)) return { ok: true, status: 200, bytes: 60, ms: 1, text: 'fl=1\nwarp=on\n' };
  return base;
}

function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}

/* ---------------- stub state ---------------- */
const S = {
  calls: [],
  procRunning: {},            // proc name -> bool
  tunUp: true,
  failProcStopFor: new Set(), // proc names whose proc.stop throws
  fetchSocks: { ok: true, bytes: 1000, ms: 5 },
  speedTestFn: null,
  storeData: {},
};
let EC = null;

async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.state': return { running: !!S.procRunning[params.name] };
    case 'proc.start':
      S.procRunning[params.name] = true;
      return { ok: true };
    case 'proc.stop':
      if (S.failProcStopFor.has(params.name)) throw new Error('service refused proc.stop for ' + params.name);
      S.procRunning[params.name] = false;
      return { ok: true };
    case 'tun.state': return { state: S.tunUp ? 'up' : 'down' };
    case 'tun.start': return { ok: true };
    case 'tun.stop': return { ok: true };
    case 'wg.state': return { running: false, state: 'stopped' };
    case 'lantern.state': return { running: false };
    case 'lantern.call': return { status: 200, body: JSON.stringify({ state: 'Disconnected' }) };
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
 * (same signature, same canned answer). The host starts
 * inside the async harness below, before controllers.js is
 * eval'd. */
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcImpl,
    storeData: S.storeData,
    meta: async () => ({ userData: 'C:\\ud' }),
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async (opts) => probeAware(opts, S.speedTestFn ? S.speedTestFn(opts) : S.fetchSocks),
    fetchText: async () => ({ ok: true, text: 'x' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    mozillaRecordedListen: async () => null,
    writeEngineConfig: (body) => 'C:\\ud\\engine-configs\\' + (typeof body === 'string' ? body : ((body && body.name) || 'config')),
    mozillaDashboard: async () => ({ status: 200, json: { state: 'ready' }, text: '' }),
  });
}

function resetWord(e) { EC.engineState.set(e, 'Idle'); }

(async () => {
  await startHost();
  eval(ctrlSrc);
  EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers, 'controllers load under the stub');

  /* ================= F-15a — reconcile keys Xray adoption to its engine ================= */
  const v2 = EC.controllers.v2ray;
  v2.running = false; resetWord('v2ray');
  S.procRunning = { xray: true }; S.tunUp = true;
  await EC.reconcile({ sessionEngine: 'v2ray' });
  ok(EC.engineState.get('v2ray') === 'Connected' && v2.running === true,
    'F-15a: the session engine (v2ray) adopts the live Xray session', EC.engineState.get('v2ray'));
  v2.running = false; resetWord('v2ray');
  S.procRunning = {};

  /* ================= F-15d — stop() honesty ================= */
  // ProcEngine (v2ray face): proc.stop refusal keeps running + Failed + rethrows.
  v2.running = true; v2.tunRaised = false; EC.engineState.set('v2ray', 'Connected');
  S.failProcStopFor.add('xray');
  let stopThrown = null;
  try { await v2.stop(); } catch (e) { stopThrown = e; }
  ok(!!stopThrown && v2.running === true && EC.engineState.get('v2ray') === 'Failed',
    'F-15d: ProcEngine.stop rethrows, keeps running=true, paints Failed on a service refusal',
    'thrown=' + !!stopThrown + ' running=' + v2.running + ' word=' + EC.engineState.get('v2ray'));
  S.failProcStopFor.clear(); v2.running = false; resetWord('v2ray');
  // ByeDpiController.stop: same pattern.
  const bd = EC.byedpi;
  bd.running = true; EC.engineState.set('byedpi', 'Connected');
  S.failProcStopFor.add('ciadpi'); stopThrown = null;
  try { await bd.stop(); } catch (e) { stopThrown = e; }
  ok(!!stopThrown && bd.running === true && EC.engineState.get('byedpi') === 'Failed',
    'F-15d: ByeDpiController.stop rethrows, keeps running=true, paints Failed on a service refusal',
    'thrown=' + !!stopThrown + ' running=' + bd.running + ' word=' + EC.engineState.get('byedpi'));
  S.failProcStopFor.clear(); bd.running = false; resetWord('byedpi');

  /* ================= F-8 — Lantern disconnect branch (app.js source) ================= */
  const toggleSlice = sliceOf(appSrc, 'async function toggleConnect(engine)', '/* ---------- service bar');
  ok(toggleSlice.length > 100, 'F-8: toggleConnect located in app.js');
  const idxCapture = toggleSlice.indexOf('wasConnected');
  const idxPaint = toggleSlice.indexOf("'Stopping' : 'Connecting'");
  ok(idxCapture >= 0 && idxPaint >= 0 && idxCapture < idxPaint,
    'F-8: wasConnected is captured BEFORE the synchronous pre-paint overwrites the word',
    'capture=' + idxCapture + ' paint=' + idxPaint);
  ok(/if \(wasConnected\) \{\s*await c\.disconnect\(\);[\s\S]{0,300}?await killSwitchUserDisconnected\(engine\);/.test(toggleSlice),
    'F-8: the lantern branch disconnects on the captured wasConnected, not the pre-painted word');

  /* ================= F-17 — toggleConnect catch resolves from real state =================
   * BUILD 2049 (Item 4, D-2) SUPERSEDES the F-17 local-flag
   * rule: the catch re-reads the engine's real state through
   * resolveFromRealState before painting anything; the
   * stillRunning flag read is gone. */
  /* BUILD 2067 ADV2-1 re-pin: the resolve is additionally
   * attempt-token guarded (stale attempts paint nothing). */
  ok(/resolveFromRealState\(engine, togglePhase,/.test(toggleSlice) &&
     /toggleAttemptCurrent\(engine, attemptToken\)/.test(toggleSlice) &&
     !/stillRunning/.test(toggleSlice),
    'F-17→2049-D2: the toggleConnect catch resolves via resolveFromRealState (re-read), never a local running flag');

  /* ================= F-10 — svc:install timeout (main.js source) ================= */
  ok(!/SVC_INSTALL_TIMEOUT_MS/.test(mainSrc),
    'F-10→2050: svc:install is retired with the pipe (R-04) — no shell install-timeout constant remains in main.js');
  ok(!mainSrc.includes("ipcMain.handle('svc:install'"),
    'F-10→2050: the svc:install handler itself is gone — the host IS the app, nothing installs a service');
  ok(!mainSrc.includes('install-result.json') && !mainSrc.includes('ember-service.exe'),
    'F-10→2050: the install-result channel and the retired ember-service binary have no reader left in main.js');

  /* ================= F-15e — systemProxy write-only key gone ================= */
  ok(!appSrc.includes('systemProxy'), 'F-15e: app.js carries no systemProxy write or default any more');
  ok(!mainSrc.includes('systemProxy'), 'F-15e: main.js DEFAULT_STATE carries no systemProxy key any more');
  ok(!ctrlSrc.includes('systemProxy'), 'F-15e: controllers.js carries no systemProxy reference');

  /* ================= F-17 — copy / updater / inspector / dead code ================= */
  const checkUpdatesSlice = sliceOf(mainSrc, 'function checkUpdates()', '/* ---------- settings side effects');
  ok(checkUpdatesSlice.includes('/releases?per_page') && !checkUpdatesSlice.includes('/releases/latest'),
    'F-17: the updater discovers Windows releases via the releases LIST, not /releases/latest');
  ok(/windowsAssetVersion/.test(mainSrc) && /isNewerVersion\(rel\.tag_name, app\.getVersion\(\)\)/.test(checkUpdatesSlice),
    'F-17: windows-tag releases are judged by their Setup asset version under the pinned isNewerVersion guard');
  const checkUpdateFn = sliceOf(appSrc, 'async function checkUpdate()', 'async function boot()');
  ok(/try\s*\{/.test(checkUpdateFn) && /catch/.test(checkUpdateFn) && /showSvcNote|word\.textContent/.test(checkUpdateFn.slice(checkUpdateFn.indexOf('catch'))),
    'F-17: app checkUpdate wraps the bridge call in try/catch with user-visible failure feedback');
  /* BUILD 2062 FIX2 (renderInspector removal): the dead inspector is
   * gone — its CONNECT/DISCONNECT flip lives in the row kebab now. */
  ok(!/function renderInspector\(\)/.test(appSrc) && !/\.insp/.test(appSrc) && !/insp-ping|insp-dnsping|insp-reset|insp-speed/.test(appSrc),
    'F-17 (FIX2): renderInspector() is removed — dead code since the B-5 grouped view (zero callers, no .insp element, no insp-* buttons)');
  ok(/label: liveConnected \? 'Disconnect' : 'Connect'/.test(appSrc) && /const liveConnected = isConnectedWord\(engineState\.get\(word\)\)/.test(appSrc) && /const word = profileWord\(p\)/.test(appSrc),
    'F-17 (FIX2) [2067 OA re-pin: face->word]: the row kebab Connect item flips to Disconnect while its engine is connected (the inspector behaviour, kept)');
  ok(!/stopDaemon/.test(ctrlSrc), 'F-17 dead code: LanternEngine.stopDaemon removed (full-tree grep: zero callers)');
  ok(!/sessionBudget\s*:/.test(appSrc) && !/sessionBudget\s*:/.test(mainSrc) &&
     !/batteryReport\s*:/.test(appSrc) && !/batteryReport\s*:/.test(mainSrc) &&
     !/leakTestOnConnect\s*:/.test(appSrc) && !/leakTestOnConnect\s*:/.test(mainSrc),
    'F-17 dead code: store keys sessionBudget/batteryReport/leakTestOnConnect removed from both DEFAULT copies (zero readers)');

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  await host.stop();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
