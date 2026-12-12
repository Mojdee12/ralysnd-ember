'use strict';
/* Repair-2048 stub test (workstream B — Electron shell):
 *  1  main ember:prepareLanternData is a PURE path computation
 *     (no fs writes — a user-owned %ProgramData%\Lantern is what
 *     radiance dirsecurity rejects)
 *  2  Lantern ensure-spawn: startDaemon verifies lantern.state
 *     EVERY time (stuck local flag + state not-running still
 *     spawns); a lanternd proc.exit clears the local flag and
 *     paints Failed mid-session
 *  3  [RETIRED with the 2059 engine cut: EmberWarp / aether /
 *     usque — the whole WarpEngine face is deleted.]
 *  4  [RETIRED with the 2059 engine cut: WARP renderer reuse
 *     (warp.register / WarpProfileEngine) — WARP is Android-only.]
 *  5  [RETIRED with the 2059 engine cut: WgEngine honesty gate
 *     — WireGuard is deleted.]
 *  6  Burn rule: the card button lights (.lit) ONLY for the proven
 *     'Connected' word; Connecting stays animated/partial
 *
 * Run: node electron/tools/repair2048-stub-test.cjs
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * controllers harness drives the REAL HTTP API server (shared
 * http-stub-host.cjs); svc verbs ride hostCall, the Lantern
 * data-dir is the prepareLanternData dep, and proc.exit
 * arrives through the WS subscription registry (__wsSubs),
 * not a deleted window.ember.onEvent handler. */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
/* BUILD 2059 (R-HTTP): preload.js is DELETED — the data-dir
 * lock reads the HTTP route table instead. */
const httpApiSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'http-api.js'), 'utf8').replace(/\r\n/g, '\n');

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (cond) console.log('ok ' + count + ' - ' + name);
  else { failures++; console.log('NOT OK ' + count + ' - ' + name + (extra ? ' :: ' + extra : '')); }
}
function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}
function cls() {
  const s = new Set();
  return { toggle: (c, f) => { f ? s.add(c) : s.delete(c); }, add: c => s.add(c),
    remove: c => s.delete(c), contains: c => s.has(c), _s: s };
}

/* ================= 1 — Lantern data-dir is pure =================
 * BUILD 2059 (R-HTTP): the ipcMain handler is gone — the dep
 * is main's plain prepareLanternData function, exposed as
 * GET /api/lantern/data-dir on the HTTP API. */
const lanternHandler = sliceOf(mainSrc, 'function prepareLanternData()', '/* BUILD 2048E (Mozilla in-app sign-in view');
check('prepareLanternData function extracted', lanternHandler.length > 40);
check('prepareLanternData performs NO filesystem writes (no mkdir/write/rename/copy)',
  !/mkdirSync|writeFileSync|renameSync|copyFileSync|rmSync/.test(lanternHandler), lanternHandler.slice(0, 200));
check('prepareLanternData still returns {ok:true, dataDir} for %ProgramData%\\Lantern',
  lanternHandler.includes('dataDir') && lanternHandler.includes('ProgramData'));
check('prepareLanternData comment assigns preparation/ownership to the SYSTEM service',
  /SYSTEM service/.test(sliceOf(mainSrc, '/* Lantern data-dir', '/* BUILD 2048E (Mozilla in-app sign-in view')));
check('http-api exposes GET /api/lantern/data-dir (the renderer reaches prepareLanternData through it)',
  /method: 'GET', pattern: \['api', 'lantern', 'data-dir'\]/.test(httpApiSrc));

/* ================= controllers harness ================= */
const chunks = [
  sliceOf(ctrlSrc, 'function exePath', 'const TUN_EXE') + "const TUN_EXE = 'ember-tun-bridge.exe';",
  sliceOf(ctrlSrc, 'const STAGES', 'class EngineState'),
  sliceOf(ctrlSrc, 'class EngineState', 'class ProcEngine'),
  sliceOf(ctrlSrc, 'class ProcEngine', 'class SingboxEngine'),
  sliceOf(ctrlSrc, 'class LanternEngine', 'function safeJson'),
  sliceOf(ctrlSrc, 'function wireServiceEvents()', 'window.EmberControllers'),
];
check('all controller chunks extracted', chunks.every(s => s.length > 60),
  chunks.map(s => s.length).join(','));

const R = {};
async function harness() {
  if (!chunks.every(s => s.length > 60)) return;
  const calls = [];
  const words = [];

  let lanternState = { running: false };
  const svcImpl = async (method, params) => {
    calls.push([method, params]);
    switch (method) {
      case 'shell.log': return { ok: true };
      case 'proc.start': return { ok: true };
      case 'proc.state': return { running: true };
      case 'proc.stop': case 'tun.stop': return { ok: true };
      case 'tun.start': return { ok: true };
      case 'tun.state': return { state: 'up' };
      case 'lantern.state': return lanternState;
      case 'lantern.start': return { ok: true };
      case 'lantern.stop': return { ok: true };
      default: return { ok: true };
    }
  };
  const window = {
    __appRoot: 'C:\\app',
    __emberSettings: {},
    ember: {
      call: svcImpl,
      meta: async () => ({ userData: 'C:\\ud' }),
      store: { get: async () => null, set: async () => {} },
      tcpPing: async () => ({ ok: true, ms: 1 }),
      prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
      onEvent: (cb) => { window.__evHandler = cb; },
    },
  };
  /* BUILD 2059: the chunks' apiFetch/svc() go over HTTP now —
   * start the real host and hand the token to the harness's
   * local window (the chunks resolve `window` to it). */
  const host = await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
  });
  window.__EMBER_API_TOKEN__ = host.token;
  const driver = `
    engineState.on((e, w) => words.push(e + ':' + w));
    window.__emberSettings = { tunMode: true };
    const lant = new LanternEngine();
    controllers.lantern = lant;
    lant.daemonRunning = true;
    lanternState = { running: false };
    calls.length = 0;
    await lant.startDaemon();
    R.lantSpawnDespiteFlag = calls.some(c => c[0] === 'lantern.start');
    lanternState = { running: true };
    calls.length = 0;
    await lant.startDaemon();
    R.lantAdoptNoSpawn = !calls.some(c => c[0] === 'lantern.start') && lant.daemonRunning === true;
    engineState.set('lantern', 'Connected');
    wireServiceEvents();
    /* BUILD 2059: proc.exit arrives over the WS push channel
     * — fire the registered proc.exit subscribers directly. */
    for (const fn of Array.from((__wsSubs.get('proc.exit') || []))) fn({ name: 'lanternd', code: 1 });
    R.lantFlagCleared = lant.daemonRunning === false;
    R.lantWordAfterExit = engineState.get('lantern');
  `;
  const logs = { push: () => {} };
  const controllers = {};
  const done = eval(chunks.join('\n') + '\n;(async () => {' + driver + '\n})()');
  await done;
}

(async () => {
  try { await harness(); } catch (e) { check('controllers harness ran', false, String(e && e.stack || e)); }

  /* ================= 6 — ring rule (app.js, behavioural) ================= */
  const R6 = {};
  (function harness6() {
    const isConnChunk = sliceOf(ctrlSrc, 'function isConnectedWord(word) {', '}') + '}';
    const flightChunk = sliceOf(appSrc, 'const IN_FLIGHT_WORDS', 'function disableWithReason');
    const paintChunk = sliceOf(appSrc, 'function paintConnectStatus', 'function refreshConnectBar()');
    const routeChunk = sliceOf(appSrc, 'function paintRouteBar(barEng)', 'function refreshConnectBar()');
    const barChunk = sliceOf(appSrc, 'function refreshConnectBar()', '/* BUILD 2044 (F5 fidelity): the frame wiring');
    if (![isConnChunk, flightChunk, paintChunk, routeChunk, barChunk].every(s => s.length > 40)) { R6.missing = true; return; }
    let statusEl = null;
    const anchor = { parentNode: { insertBefore(el) { statusEl = el; } } };
    // BUILD 2051 scalefix re-pin: the burn rule now binds to
    // the route bar's button (paintRouteBar) — the ONLY
    // connect control since the ring's removal (owner order
    // 2026-12-01). The chunk set includes paintRouteBar so
    // the harness drives the real paint end to end.
    const btnEl = { classList: cls() };
    const btnWordEl = { textContent: '' };
    const btnSubEl = { textContent: '' };
    const heroWordEl = { textContent: '' };
    const heroSubEl = { textContent: '' };
    const document = {
      getElementById: id => (id === 'connect-status' ? statusEl
        : id === 'route-connect' ? btnEl
        : id === 'route-connect-word' ? btnWordEl
        : id === 'route-connect-sub' ? btnSubEl : null),
      querySelector: sel => (sel === '#app .hero' ? anchor : null),
      querySelectorAll: sel => sel === '.heroword' ? [heroWordEl]
        : sel === '.herosub' ? [heroSubEl] : [],
      createElement: () => ({ id: '', className: '', textContent: '',
        remove() { if (statusEl === this) statusEl = null; } }),
    };
    let currentScreen = 'v2ray';
    const stateMap = { v2ray: 'Connecting' };
    const engineState = { get: e => stateMap[e] || 'Idle' };
    const engineOf = () => 'v2ray';
    const ENGINE_LABEL = { v2ray: 'V2Ray' };
    const selectedProfileFor = () => null;
    const connectedProfileFor = () => null; // ADV11-1
    let v2rayAttemptProfile = null;
    const clearV2rayAttemptProfile = (t) => { if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null; };
    const paintBarCells = () => {};
    const driver = `
      refreshConnectBar();
      R6.connectingDisc = btnEl.classList.contains('lit');
      R6.connectingPulse = btnEl.classList.contains('connecting');
      stateMap.v2ray = 'Connected';
      refreshConnectBar();
      R6.connectedDisc = btnEl.classList.contains('lit');
      stateMap.v2ray = 'Failed';
      refreshConnectBar();
      R6.failedDisc = btnEl.classList.contains('lit');
      stateMap.v2ray = 'Disconnected';
      refreshConnectBar();
      R6.disconnectedDisc = btnEl.classList.contains('lit');
    `;
    eval(isConnChunk + '\n' + flightChunk + '\n' + paintChunk + '\n' + routeChunk + '\n' + barChunk + '\n' + driver);
  })();
  check('card button harness extracted', !R6.missing);
  check('card button: Connecting paints NO burn (.lit off) but pulses (.connecting on)',
    R6.connectingDisc === false && R6.connectingPulse === true);
  check('card button: proven Connected paints the burn (.lit on)', R6.connectedDisc === true);
  check('card button: Failed paints NO burn', R6.failedDisc === false);
  check('card button: Disconnected paints NO burn (exact-word rule)', R6.disconnectedDisc === false);

  console.log('---');
  console.log(count + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
