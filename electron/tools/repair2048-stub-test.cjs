'use strict';
/* Repair-2048 stub test (workstream B — Electron shell):
 *  1  main ember:prepareLanternData is a PURE path computation
 *     (no fs writes — a user-owned %ProgramData%\Lantern is what
 *     radiance dirsecurity rejects)
 *  2  Lantern ensure-spawn: startDaemon verifies lantern.state
 *     EVERY time (stuck local flag + state not-running still
 *     spawns); a lanternd proc.exit clears the local flag and
 *     paints Failed mid-session
 *  3  EmberWarp = Android contract: default pick aether (stored
 *     explicit usque honoured), Dart stage parser, Dart env +
 *     register-ladder budget (180 s total), sequencing (stage /
 *     tunnel line BEFORE the TUN bridge) + fetch-through-SOCKS
 *     honesty gate on BOTH faces; usque "Failed to connect
 *     tunnel" surfaces as the failure, never Connected
 *  4  WARP renderer reuse: connect() reuses the persisted
 *     profile with NO warp.register call
 *  5  WgEngine honesty gate: wg running + direct HTTPS fetch
 *     fails → stop + Failed, never Connected
 *  6  Burn rule: the bar button lights (.lit) ONLY for the proven
 *     'Connected' word; Connecting stays animated/partial
 *
 * Run: node electron/tools/repair2048-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8').replace(/\r\n/g, '\n');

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

/* ================= 1 — Lantern bridge is pure ================= */
const lanternHandler = sliceOf(mainSrc, "ipcMain.handle('ember:prepareLanternData'", '/* Psiphon staging');
check('prepareLanternData handler extracted', lanternHandler.length > 40);
check('prepareLanternData performs NO filesystem writes (no mkdir/write/rename/copy)',
  !/mkdirSync|writeFileSync|renameSync|copyFileSync|rmSync/.test(lanternHandler), lanternHandler.slice(0, 200));
check('prepareLanternData still returns {ok:true, dataDir} for %ProgramData%\\Lantern',
  lanternHandler.includes('dataDir') && lanternHandler.includes('ProgramData'));
check('prepareLanternData comment assigns preparation/ownership to the SYSTEM service',
  /SYSTEM service/.test(sliceOf(mainSrc, '/* Lantern data-dir', '/* Psiphon staging')));
check('preload bridge shape unchanged (prepareLanternData)', preloadSrc.includes('prepareLanternData'));

/* ================= static defaults ================= */
check('main DEFAULT_STATE emberwarpEngine defaults to aether',
  /emberwarpEngine:\s*'aether'/.test(mainSrc));
check('app.js SETTING_DEFAULTS emberwarpEngine defaults to aether',
  /emberwarpEngine:\s*'aether'/.test(appSrc));
check('app.js engine-page pick fallback is aether', appSrc.includes("settingGet('emberwarpEngine') || 'aether'"));

/* ================= controllers harness ================= */
const chunks = [
  sliceOf(ctrlSrc, 'function exePath', 'const TUN_EXE') + "const TUN_EXE = 'ember-tun-bridge.exe';",
  sliceOf(ctrlSrc, 'const STAGES', 'class EngineState'),
  sliceOf(ctrlSrc, 'class EngineState', 'class ProcEngine'),
  sliceOf(ctrlSrc, 'class ProcEngine', '/* ---------- Psiphon'),
  sliceOf(ctrlSrc, '/* Mirror of the service', '// MASQUE / EmberWarp'),
  sliceOf(ctrlSrc, '// MASQUE / EmberWarp', '// OpenVPN:'),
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

/* BUILD 2049: URL-aware Aether-probe responder (see repair2048c). */
function probeAware(opts, base) {
  if (!base || !base.ok) return base;
  const url = String((opts && opts.url) || '');
  if (/generate_204/.test(url)) return { ok: true, status: 204, bytes: 0, ms: 1 };
  if (/__down\?bytes=/.test(url)) return { ok: true, status: 200, bytes: 65536, ms: 1 };
  if (url.includes('/post')) return { ok: true, status: 200, bytes: 10, ms: 1, text: String((opts && opts.body) || '') };
  if (/cdn-cgi\/trace/.test(url)) return { ok: true, status: 200, bytes: 60, ms: 1, text: 'fl=1\nwarp=on\n' };
  return base;
}
  const storeData = { usqueRegistered: true, aetherRegistered: false, warpProfile: null };
  let lanternState = { running: false };
  let fetchSocks = { ok: true, bytes: 1000, ms: 5 };
  let fetchDirect = { ok: true, text: 'x' };
  let aetherLines = [];
  let usqueLines = [];
  let warpEng = null;
  const svcImpl = async (method, params) => {
    calls.push([method, params]);
    switch (method) {
      case 'shell.log': return { ok: true };
      case 'proc.start':
        if (params.name === 'aether') aetherLines.forEach((l, i) => setTimeout(() => { if (warpEng) warpEng.onOutput(l); }, 20 + i * 15));
        if (params.name === 'usque') usqueLines.forEach((l, i) => setTimeout(() => { if (warpEng) warpEng.onOutput(l); }, 20 + i * 15));
        return { ok: true };
      case 'proc.state':
        if (params.name === 'aether-register') return { running: false, exitCode: 0 };
        return { running: true };
      case 'proc.stop': case 'tun.stop': case 'wg.stop': return { ok: true };
      case 'tun.start': return { ok: true };
      case 'tun.state': return { state: 'up' };
      case 'wg.start': return { ok: true };
      case 'wg.state': return { running: true, state: 'running' };
      case 'lantern.state': return lanternState;
      case 'lantern.start': return { ok: true };
      case 'lantern.stop': return { ok: true };
      /* BUILD 2049 (Item 2, D3): connect goes through the service on
       * EVERY connect — register answers the stored identity with
       * its provenance; warp.profile re-reads the same profile. */
      case 'warp.register': return { privateKey: 'PK', addressV4: '172.16.0.2', peerPublicKey: 'PP', endpoint: '162.159.192.1:2408', identitySource: 'verified' };
      case 'warp.profile': return { privateKey: 'PK', addressV4: '172.16.0.2', peerPublicKey: 'PP', endpoint: '162.159.192.1:2408' };
      default: return { ok: true };
    }
  };
  const window = {
    __appRoot: 'C:\\app',
    __emberSettings: {},
    ember: {
      call: svcImpl,
      meta: async () => ({ userData: 'C:\\ud' }),
      store: { get: async k => storeData[k], set: async (k, v) => { storeData[k] = v; } },
      tcpPing: async () => ({ ok: true, ms: 1 }),
      speedTest: async (opts) => { calls.push(['speedTest', opts]); return probeAware(opts, fetchSocks); },
      fetchText: async (url) => { calls.push(['fetchText', { url }]); return fetchDirect; },
      fetchDirect: async (url) => { calls.push(['fetchDirect', { url }]); return fetchDirect; },
      writeEngineConfig: async (name) => 'C:\\ud\\engine-configs\\' + name, // BUILD 2049: the tlshello rung's Xray exit config
      prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
      /* BUILD 2049 (D4): existence follows the suite's own
       * aetherRegistered flag OR a register spawn that has run
       * (the spawn is what creates the file) — flag=false still
       * forces the ladder on the first connect. */
      aetherIdentityExists: async () => !!storeData.aetherRegistered ||
        calls.some(c => c[0] === 'proc.start' && c[1].name === 'aether-register'),
      onEvent: (cb) => { window.__evHandler = cb; },
    },
  };
  const driver = `
    engineState.on((e, w) => words.push(e + ':' + w));
    R.stageSocks = typeof parseAetherStage === 'function' ? parseAetherStage('socks5 listening on 127.0.0.1:20810') : 'missing';
    R.stageSelected = typeof parseAetherStage === 'function' ? parseAetherStage('selected masque gateway 162.159.1.1:443 (rtt 42ms)') : 'missing';
    R.stageScan = typeof parseAetherStage === 'function' ? parseAetherStage('hunting for a working masque gateway') : 'missing';
    R.stageHandshake = typeof parseAetherStage === 'function' ? parseAetherStage('handshake successful') : 'missing';
    R.stageFailed = typeof parseAetherStage === 'function' ? parseAetherStage('prober: no clean endpoint found') : 'missing';
    R.stageIdentity = typeof parseAetherStage === 'function' ? parseAetherStage('identity ready: device=abc123') : 'missing';
    R.stageGenericConnected = typeof parseAetherStage === 'function' ? parseAetherStage('Connected to MASQUE server') : 'missing';
    R.scanDeadlineTurbo = typeof masqueScanDeadlineMs === 'function' ? masqueScanDeadlineMs('turbo') : 'missing';
    /* BUILD 2048 (A-10, suite change flagged): masqueAutoConnectTimeout
     * was DEAD code (zero production callers) and is deleted. The live
     * invariant it carried — the shell's single-rung stage budget is
     * scan deadline + rung headroom — is re-expressed below. */
    R.autoTimeoutGone = typeof masqueAutoConnectTimeout === 'undefined';
    R.singleRungBudgetTurbo = (typeof masqueScanDeadlineMs === 'function' && typeof MASQUE_RUNG_HEADROOM_MS === 'number')
      ? masqueScanDeadlineMs('turbo') + MASQUE_RUNG_HEADROOM_MS : 'missing';
    R.parseStageDisconnected = parseStage('Disconnected');
    const probe = new WarpEngine('emberwarp');
    window.__emberSettings = {};
    R.pickDefault = probe.pickCfg().proc;
    window.__emberSettings = { emberwarpEngine: 'usque' };
    R.pickStoredUsque = probe.pickCfg().proc;
    window.__emberSettings = { emberwarpEngine: 'aether' };
    R.pickStoredAether = probe.pickCfg().proc;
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
    window.__evHandler({ event: 'proc.exit', data: { name: 'lanternd', code: 1 } });
    R.lantFlagCleared = lant.daemonRunning === false;
    R.lantWordAfterExit = engineState.get('lantern');
    warpEng = new WarpEngine('emberwarp');
    controllers.emberwarp = warpEng;
    storeData.aetherRegistered = false;
    aetherLines = ['hunting for a working masque gateway',
      'selected masque gateway 162.159.1.1:443 (rtt 42ms)',
      'socks5 listening on 127.0.0.1:20810'];
    fetchSocks = { ok: true, bytes: 1000, ms: 5 };
    calls.length = 0; words.length = 0;
    await warpEng.start([], null, { proxyMode: false });
    R.aetherConnected = engineState.get('emberwarp');
    R.aetherRegisterFirst = calls.findIndex(c => c[0] === 'proc.start' && c[1].name === 'aether-register') >= 0;
    const aStart = calls.find(c => c[0] === 'proc.start' && c[1].name === 'aether');
    R.aetherEnv = aStart ? aStart[1].env : null;
    const idxFetch = calls.findIndex(c => c[0] === 'speedTest');
    const idxTun = calls.findIndex(c => c[0] === 'tun.start');
    R.aetherFetchBeforeBridge = idxFetch >= 0 && idxTun >= 0 && idxFetch < idxTun;
    R.aetherShellLogged = calls.some(c => c[0] === 'shell.log' && /aether/.test(String(c[1].line || '')));
    warpEng = new WarpEngine('emberwarp');
    if ('aetherStageBudgetMs' in warpEng) warpEng.aetherStageBudgetMs = 3000;
    fetchSocks = { ok: false, error: 'fetch boom' };
    calls.length = 0; words.length = 0;
    let aetherErr = '';
    try { await warpEng.start([], null, { proxyMode: false }); } catch (e) { aetherErr = e.message; }
    R.aetherFailErr = aetherErr;
    R.aetherFailWord = engineState.get('emberwarp');
    R.aetherFailNeverConnected = !words.includes('emberwarp:Connected');
    R.aetherFailNoBridge = !calls.some(c => c[0] === 'tun.start');
    R.aetherFailStopped = calls.some(c => c[0] === 'proc.stop' && c[1].name === 'aether');
    warpEng = new WarpEngine('emberwarp');
    if ('aetherStageBudgetMs' in warpEng) warpEng.aetherStageBudgetMs = 300;
    aetherLines = [];
    fetchSocks = { ok: true, bytes: 1, ms: 1 };
    calls.length = 0; words.length = 0;
    let stageErr = '';
    try { await warpEng.start([], null, { proxyMode: true }); } catch (e) { stageErr = e.message; }
    R.aetherStageErr = stageErr;
    R.aetherStageNeverConnected = !words.includes('emberwarp:Connected');
    warpEng = new WarpEngine('emberwarp');
    if ('usqueTunnelBudgetMs' in warpEng) warpEng.usqueTunnelBudgetMs = 3000;
    window.__emberSettings = { emberwarpEngine: 'usque', tunMode: true };
    usqueLines = ['Establishing MASQUE connection to 162.159.198.2:443',
      'Failed to connect tunnel: failed to dial connect-ip: timeout: no recent network activity'];
    fetchSocks = { ok: false, error: 'socks fetch failed' };
    calls.length = 0; words.length = 0;
    let usqueErr = '';
    try { await warpEng.start([], null, { proxyMode: false }); } catch (e) { usqueErr = e.message; }
    R.usqueFailErr = usqueErr;
    R.usqueFailWord = engineState.get('emberwarp');
    R.usqueNeverConnected = !words.includes('emberwarp:Connected');
    R.usqueNoBridge = !calls.some(c => c[0] === 'tun.start');
    R.usqueStopped = calls.some(c => c[0] === 'proc.stop' && c[1].name === 'usque');
    warpEng = new WarpEngine('emberwarp');
    usqueLines = ['Establishing MASQUE connection to 162.159.198.2:443', 'Connected to MASQUE server'];
    fetchSocks = { ok: true, bytes: 1000, ms: 5 };
    calls.length = 0; words.length = 0;
    await warpEng.start([], null, { proxyMode: false });
    R.usqueConnected = engineState.get('emberwarp');
    const uFetch = calls.findIndex(c => c[0] === 'speedTest');
    const uTun = calls.findIndex(c => c[0] === 'tun.start');
    R.usqueFetchBeforeBridge = uFetch >= 0 && uTun >= 0 && uFetch < uTun;
    window.__emberSettings = { tunMode: true };
    const wp = new WarpProfileEngine();
    storeData.warpProfile = { privateKey: 'PK', addressV4: '172.16.0.2', peerPublicKey: 'PP', endpoint: '162.159.192.1:2408' };
    fetchDirect = { ok: true, text: 'x' };
    calls.length = 0; words.length = 0;
    await wp.connect();
    const regCalls2049 = calls.filter(c => c[0] === 'warp.register');
    R.warpRegisterOncePerConnect = regCalls2049.length === 1 &&
      JSON.stringify(regCalls2049[0][1]) === JSON.stringify({ force: false });
    R.warpConnected = engineState.get('warp');
    const wg = new WgEngine('wireguard');
    if ('proofRetryMs' in wg) { wg.proofRetryMs = 600; wg.proofRetryPauseMs = 50; } // BUILD 2049 (D-9b): keep the proof-retry window short in the fixture
    fetchDirect = { ok: false, error: 'HTTP 503' };
    calls.length = 0; words.length = 0;
    let wgErr = '';
    try { await wg.start('[Interface]\\nPrivateKey = x\\n', 'prof1'); } catch (e) { wgErr = e.message; }
    R.wgGateErr = wgErr;
    R.wgGateWord = engineState.get('wireguard');
    R.wgGateNeverConnected = !words.includes('wireguard:Connected');
    R.wgGateStopped = calls.some(c => c[0] === 'wg.stop');
    const wg2 = new WgEngine('wireguard');
    fetchDirect = { ok: true, text: 'x' };
    await wg2.start('[Interface]\\nPrivateKey = x\\n', 'prof1');
    R.wgConnectedWhenFetchOk = engineState.get('wireguard');
  `;
  const logs = { push: () => {} };
  const controllers = {};
  const done = eval(chunks.join('\n') + '\n;(async () => {' + driver + '\n})()');
  await done;
}

(async () => {
  try { await harness(); } catch (e) { check('controllers harness ran', false, String(e && e.stack || e)); }

  check('aether stage: socks5 listening → connected (Dart rule)', R.stageSocks === 'connected', String(R.stageSocks));
  check('aether stage: selected masque gateway → selected', R.stageSelected === 'selected', String(R.stageSelected));
  check('aether stage: hunting → scan', R.stageScan === 'scan', String(R.stageScan));
  check('aether stage: handshake successful → handshake', R.stageHandshake === 'handshake', String(R.stageHandshake));
  check('aether stage: no clean endpoint → failed', R.stageFailed === 'failed', String(R.stageFailed));
  check('aether stage: identity ready → identity', R.stageIdentity === 'identity', String(R.stageIdentity));
  check('aether stage: generic "Connected to MASQUE server" is NOT an aether stage', R.stageGenericConnected === null, String(R.stageGenericConnected));
  check('masqueScanDeadlineMs(turbo) === 45000 (Dart)', R.scanDeadlineTurbo === 45000, String(R.scanDeadlineTurbo));
  check('A-10: masqueAutoConnectTimeout is deleted (dead code, zero production callers)', R.autoTimeoutGone === true);
  check('A-10: the live single-rung budget invariant survives — masqueScanDeadlineMs(turbo) + MASQUE_RUNG_HEADROOM_MS === 90000', R.singleRungBudgetTurbo === 90000, String(R.singleRungBudgetTurbo));
  check('parseStage regression: Disconnected → disconnected', R.parseStageDisconnected === 'disconnected', String(R.parseStageDisconnected));

  check('default core pick is aether', R.pickDefault === 'aether', String(R.pickDefault));
  check('stored explicit usque pick honoured', R.pickStoredUsque === 'usque', String(R.pickStoredUsque));
  check('stored explicit aether pick honoured', R.pickStoredAether === 'aether', String(R.pickStoredAether));

  check('startDaemon with stuck flag + service not-running SPAWNS (lantern.start)', R.lantSpawnDespiteFlag === true);
  check('startDaemon adopts when service says running (no spawn)', R.lantAdoptNoSpawn === true);
  check('lanternd proc.exit clears daemonRunning', R.lantFlagCleared === true);
  check('lanternd proc.exit mid-session paints Failed', R.lantWordAfterExit === 'Failed', String(R.lantWordAfterExit));

  check('aether happy path reaches Connected', R.aetherConnected === 'Connected', String(R.aetherConnected));
  check('aether happy path registered first (identity ladder ran)', R.aetherRegisterFirst === true);
  check('aether env = Dart host set (SOCKS/PROTOCOL/SCAN turbo/IP/QUICK_RECONNECT/CONFIG/NOIZE/HTTP2/HOME/TMPDIR)',
    !!R.aetherEnv && R.aetherEnv.AETHER_SOCKS === '127.0.0.1:20810' && R.aetherEnv.AETHER_PROTOCOL === 'masque' &&
    R.aetherEnv.AETHER_SCAN === 'turbo' && R.aetherEnv.AETHER_IP === 'v4' && R.aetherEnv.AETHER_QUICK_RECONNECT === '1' &&
    /aether\.toml$/.test(R.aetherEnv.AETHER_CONFIG || '') && R.aetherEnv.AETHER_NOIZE === 'firewall' &&
    R.aetherEnv.AETHER_MASQUE_HTTP2 === '0' && !!R.aetherEnv.HOME && !!R.aetherEnv.TMPDIR,
    JSON.stringify(R.aetherEnv));
  check('aether fetch proof runs BEFORE the TUN bridge rises', R.aetherFetchBeforeBridge === true);
  check('aether pick + gate logged via shell.log', R.aetherShellLogged === true);
  check('aether fetch-proof failure surfaces the fetch error', /fetch boom/.test(R.aetherFailErr || ''), R.aetherFailErr);
  check('aether fetch-proof failure ends Failed, never Connected', R.aetherFailWord === 'Failed' && R.aetherFailNeverConnected === true);
  check('aether fetch-proof failure raises NO bridge and stops the core', R.aetherFailNoBridge === true && R.aetherFailStopped === true);
  check('aether stage-timeout fails honestly (stage/scan named), never Connected',
    /stage|scan|connect/i.test(R.aetherStageErr || '') && R.aetherStageNeverConnected === true, R.aetherStageErr);
  /* BUILD 2053 RE-PIN (A3): the ladder economics changed
   * deliberately — rung budget 35000→60000 and total
   * 180000→360000 (the honest 6-rung sum; the core retries the
   * devices-API call internally at 20 s per attempt). */
  check('aether register ladder total budget is the BUILD 2053 A3 360 s (6-rung sum, not 180 s)',
    sliceOf(ctrlSrc, 'async startAether', '\n  }\n}').includes('360000') || ctrlSrc.includes('AETHER_REGISTER_BUDGET_MS = 360000'));

  check('usque tunnel failure line surfaces verbatim as the connect error',
    /Failed to connect tunnel/.test(R.usqueFailErr || ''), R.usqueFailErr);
  check('usque failure ends Failed, never Connected', R.usqueFailWord === 'Failed' && R.usqueNeverConnected === true);
  check('usque failure raises NO bridge and stops the core', R.usqueNoBridge === true && R.usqueStopped === true);
  check('usque success line + fetch proof reaches Connected', R.usqueConnected === 'Connected', String(R.usqueConnected));
  check('usque fetch proof runs BEFORE the TUN bridge rises', R.usqueFetchBeforeBridge === true);

  check('WARP connect re-reads the identity via the service — exactly one warp.register {force:false} (BUILD 2049 D3 supersedes the 2048 no-register lock)', R.warpRegisterOncePerConnect === true);
  check('WARP connect with reused profile reaches Connected (gate fetch ok)', R.warpConnected === 'Connected', String(R.warpConnected));
  check('WgEngine gate: fetch failure surfaces + Failed + never Connected',
    !!R.wgGateErr && R.wgGateWord === 'Failed' && R.wgGateNeverConnected === true, R.wgGateErr);
  check('WgEngine gate: failure stops the tunnel (wg.stop)', R.wgGateStopped === true);
  check('WgEngine gate: fetch ok → Connected', R.wgConnectedWhenFetchOk === 'Connected', String(R.wgConnectedWhenFetchOk));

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
  check('bar button harness extracted', !R6.missing);
  check('bar button: Connecting paints NO burn (.lit off) but pulses (.connecting on)',
    R6.connectingDisc === false && R6.connectingPulse === true);
  check('bar button: proven Connected paints the burn (.lit on)', R6.connectedDisc === true);
  check('bar button: Failed paints NO burn', R6.failedDisc === false);
  check('bar button: Disconnected paints NO burn (exact-word rule)', R6.disconnectedDisc === false);

  console.log('---');
  console.log(count + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
