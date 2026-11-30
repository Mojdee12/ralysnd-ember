'use strict';
/* Repair-2048F (BUILD 2048, scan-fix workstream P2 — Electron shell
 * honesty batch; scan2048-obsessive-progress.md F-8/F-9/F-10/F-15/F-17):
 *  F-8  Lantern can never disconnect: toggleConnect pre-paints
 *       'Stopping' BEFORE the lantern branch tests === 'Connected',
 *       and LanternEngine has no `running` — wasConnected must be
 *       captured before the pre-paint and the branch must use it.
 *  F-9  Two WarpEngine instances (emberwarp + masque) wrap one core
 *       and diverge — ONE shared instance under both keys, both
 *       face words set consistently by the start() gate, the
 *       stored core pick (aether default / usque) preserved.
 *  F-10 svc:install shell timeout (120 s) < the installer's own
 *       150 s budget — one documented 180 s constant, and on
 *       timeout a re-check of install-result.json / svc:status
 *       before failure is reported.
 *  F-15a reconcile() must not stamp ONE Xray session Connected on
 *       BOTH v2ray and urnetwork — adoption keys to the session's
 *       engine (opts.sessionEngine); the unselected face stays Idle.
 *  F-15b Psiphon tunnel-lost restore must re-run the real fetch
 *       proof (waitTunnelProof) before re-stamping 'Connected'.
 *  F-15c OpenVpnEngine.start() must track the service session
 *       state (not running=true on mere acceptance); reconcile()
 *       must ADOPT a service-held OpenVPN session.
 *  F-15d stop() honesty: ProcEngine / OpenVpnEngine /
 *       ByeDpiController stop errors keep running=true, paint
 *       'Failed', and rethrow (the WgEngine pattern).
 *  F-15e systemProxy is write-only — both writers removed, the
 *       dead key removed from both DEFAULT copies, no copy may
 *       claim a system-proxy effect.
 *  F-15f RegionHop status() validates new URL(d.panelUrl).hostname;
 *       an unparseable panel URL is available:false with a reason.
 *  F-17 Core-pick copy (aether default / usque alternate); updater
 *       discovers via the releases LIST (not /releases/latest);
 *       app checkUpdate has try/catch with visible feedback;
 *       Servers inspector CONNECT flips to DISCONNECT; the
 *       toggleConnect catch restores 'Connected' when the engine
 *       is still running; dead code (OpenVpnEngine.auth,
 *       LanternEngine.stopDaemon, store keys sessionBudget /
 *       batteryReport / leakTestOnConnect) removed after a
 *       conclusive full-tree grep (zero callers/readers).
 *
 * Loads the REAL renderer/controllers.js under a window stub
 * (the repair2048e shape) and source-locks app.js / main.js.
 * Run: node electron/tools/repair2048f-stub-test.cjs */
const fs = require('fs');
const path = require('path');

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
/* BUILD 2049: URL-aware Aether-probe responder — the D6 data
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
  failOvpnStop: false,
  ovpnState: { state: 'idle', connected: false },
  fetchSocks: { ok: true, bytes: 1000, ms: 5 },
  speedTestFn: null,
  storeData: { aetherRegistered: true, usqueRegistered: true },
  rhDefaults: null,
};
let EC = null;

async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.state': return { running: !!S.procRunning[params.name] };
    case 'proc.start':
      S.procRunning[params.name] = true;
      if (params.name === 'aether' && EC) {
        setTimeout(() => EC.controllers.emberwarp.onOutput('socks5 listening on 127.0.0.1:20810'), 30);
      }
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
    case 'ovpn.start': return { ...S.ovpnState, state: 'starting' };
    case 'ovpn.state': return { ...S.ovpnState };
    case 'ovpn.stop':
      if (S.failOvpnStop) throw new Error('service refused ovpn.stop');
      S.ovpnState = { state: 'idle', connected: false };
      return { ok: true };
    default: return { ok: true };
  }
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true, emberwarpEngine: 'aether', regionHopEnabled: true },
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async k => (k in S.storeData ? S.storeData[k] : null), set: async (k, v) => { S.storeData[k] = v; } },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async opts => probeAware(opts, S.speedTestFn ? S.speedTestFn(opts) : S.fetchSocks),
    fetchText: async () => ({ ok: true, text: 'x' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    mozillaRecordedListen: async () => null,
    stagePsiphon: async () => ({ ok: true, dataDir: 'C:\\ud\\psiphon', configPath: 'C:\\ud\\psiphon\\psiphon.config', serverListPath: 'C:\\ud\\psiphon\\server_entries.txt' }),
    aetherIdentityExists: async () => true,
    writeEngineConfig: async name => 'C:\\ud\\engine-configs\\' + name,
    regionhopDefaults: async () => S.rhDefaults,
    httpLocal: async () => ({ status: 200, json: { state: 'ready' }, text: '' }),
    onEvent: () => {},
  },
};

function resetWord(e) { EC.engineState.set(e, 'Idle'); }

(async () => {
  eval(ctrlSrc);
  EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers, 'controllers load under the stub');

  /* ================= F-9 — one shared WarpEngine ================= */
  const ew = EC.controllers.emberwarp, mq = EC.controllers.masque;
  ok(ew === mq, 'F-9: emberwarp and masque are ONE shared WarpEngine instance', 'emberwarp === masque is ' + (ew === mq));
  ok(ew.pickCfg().proc === 'aether', 'F-9: default core pick stays aether', ew.pickCfg().proc);
  global.window.__emberSettings.emberwarpEngine = 'usque';
  ok(ew.pickCfg().proc === 'usque', 'F-9: a stored usque pick is honoured by pickCfg', ew.pickCfg().proc);
  global.window.__emberSettings.emberwarpEngine = 'aether';
  // Behavioural: connect through ONE face — BOTH face words move.
  ew.running = false; ew.tunRaised = false; resetWord('emberwarp'); resetWord('masque');
  let warpErr = null;
  try { await ew.start([], null, { proxyMode: true }); } catch (e) { warpErr = e; }
  ok(!warpErr, 'F-9: aether start through the emberwarp face succeeds', warpErr && warpErr.message);
  ok(EC.engineState.get('emberwarp') === 'Connected' && EC.engineState.get('masque') === 'Connected',
    'F-9: the start() gate sets BOTH face words to Connected',
    'emberwarp=' + EC.engineState.get('emberwarp') + ' masque=' + EC.engineState.get('masque'));
  ok(ew.running === true && mq.running === true, 'F-9: both faces read running through the shared instance');
  // Disconnect through the OTHER face — both words fall together.
  let stopErr = null;
  try { await mq.stop(); } catch (e) { stopErr = e; }
  ok(!stopErr, 'F-9: stop through the masque face succeeds', stopErr && stopErr.message);
  ok(EC.engineState.get('emberwarp') === 'Idle' && EC.engineState.get('masque') === 'Idle' && ew.running === false,
    'F-9: stop through one face idles BOTH faces (no stuck Connecting face)',
    'emberwarp=' + EC.engineState.get('emberwarp') + ' masque=' + EC.engineState.get('masque'));

  /* ================= F-15a — reconcile keys Xray adoption to its engine ================= */
  const v2 = EC.controllers.v2ray, ur = EC.controllers.urnetwork;
  v2.running = false; ur.running = false; resetWord('v2ray'); resetWord('urnetwork');
  S.procRunning = { xray: true }; S.tunUp = true;
  await EC.reconcile({ sessionEngine: 'v2ray' });
  ok(EC.engineState.get('v2ray') === 'Connected' && v2.running === true,
    'F-15a: the session engine (v2ray) adopts the live Xray session', EC.engineState.get('v2ray'));
  ok(EC.engineState.get('urnetwork') !== 'Connected' && ur.running === false,
    'F-15a: the unselected face (urnetwork) stays Idle for the same Xray process', EC.engineState.get('urnetwork'));
  v2.running = false; ur.running = false; resetWord('v2ray'); resetWord('urnetwork');
  await EC.reconcile({ sessionEngine: 'urnetwork' });
  ok(EC.engineState.get('urnetwork') === 'Connected' && ur.running === true,
    'F-15a: with sessionEngine=urnetwork the adoption keys to urnetwork', EC.engineState.get('urnetwork'));
  ok(EC.engineState.get('v2ray') !== 'Connected' && v2.running === false,
    'F-15a: v2ray stays Idle when the session belongs to urnetwork', EC.engineState.get('v2ray'));
  v2.running = false; ur.running = false; resetWord('v2ray'); resetWord('urnetwork');
  S.procRunning = {};

  /* ================= F-15b — Psiphon restore re-proof ================= */
  const psi = EC.controllers.psiphon;
  psi.running = true; psi.tunnelCount = 0; psi.tunnelLost = false;
  EC.engineState.set('psiphon', 'Connected');
  psi.onOutput('{"noticeType":"Tunnels","data":{"count":0}}');
  ok(EC.engineState.get('psiphon') === 'Connecting' && psi.tunnelLost === true,
    'F-15b setup: a tunnel drop flips Connected -> Connecting (tunnelLost)');
  // Restore notice arrives but the real fetch FAILS: no Connected.
  psi.restoreProofBudgetMs = 6500;
  S.speedTestFn = () => ({ ok: false, error: 'fetch boom' });
  psi.onOutput('{"noticeType":"Tunnels","data":{"count":1}}');
  await sleep(7500);
  ok(EC.engineState.get('psiphon') !== 'Connected',
    'F-15b: tunnel count back >= 1 with a FAILING fetch does NOT re-stamp Connected', EC.engineState.get('psiphon'));
  // Fetch now proves: the restore earns Connected through the gate.
  S.speedTestFn = null; S.fetchSocks = { ok: true, bytes: 1000, ms: 5 };
  psi.onOutput('{"noticeType":"Tunnels","data":{"count":1}}');
  await sleep(1500);
  ok(EC.engineState.get('psiphon') === 'Connected' && psi.tunnelLost === false,
    'F-15b: a proven fetch through the SOCKS earns Connected on restore', EC.engineState.get('psiphon'));
  psi.restoreProofBudgetMs = 0; psi.running = false; resetWord('psiphon');

  /* ================= F-15c — OpenVPN start tracks state + reconcile adopts ================= */
  const ovpn = EC.controllers.openvpn;
  ovpn.running = false; ovpn.stateBudgetMs = 4000; ovpn.statePollMs = 40; resetWord('openvpn');
  S.ovpnState = { state: 'connecting', connected: false };
  setTimeout(() => { S.ovpnState = { state: 'connected', connected: true }; }, 200);
  let ovErr = null;
  try { await ovpn.start({ id: 'px', configPath: 'C:\\x.ovpn' }); } catch (e) { ovErr = e; }
  ok(!ovErr && ovpn.running === true && EC.engineState.get('openvpn') === 'Connected',
    'F-15c: start() earns running/Connected only when the session state reaches connected',
    (ovErr && ovErr.message) + ' running=' + ovpn.running + ' word=' + EC.engineState.get('openvpn'));
  // A session that dies during start: honest failure, not running.
  ovpn.running = false; resetWord('openvpn');
  S.ovpnState = { state: 'failed', connected: false, message: 'daemon died' };
  ovErr = null;
  try { await ovpn.start({ id: 'px', configPath: 'C:\\x.ovpn' }); } catch (e) { ovErr = e; }
  ok(!!ovErr && ovpn.running === false && EC.engineState.get('openvpn') !== 'Connected',
    'F-15c: a failed session state fails start() honestly (no running claim)', ovErr && ovErr.message);
  // Mere acceptance with NO live session state: running must NOT be claimed.
  ovpn.running = false; resetWord('openvpn');
  S.ovpnState = { state: 'idle', connected: false };
  ovpn.stateBudgetMs = 500;
  ovErr = null;
  try { await ovpn.start({ id: 'px', configPath: 'C:\\x.ovpn' }); } catch (e) { ovErr = e; }
  ok(ovpn.running === false && EC.engineState.get('openvpn') !== 'Connected',
    'F-15c: ovpn.start acceptance alone (state stays idle) never claims running/Connected',
    'running=' + ovpn.running + ' word=' + EC.engineState.get('openvpn'));
  ovpn.stateBudgetMs = 0;
  // Reconcile adopts a service-held session instead of a second start.
  ovpn.running = false; resetWord('openvpn');
  S.ovpnState = { state: 'connected', connected: true };
  await EC.reconcile({});
  ok(ovpn.running === true && EC.engineState.get('openvpn') === 'Connected',
    'F-15c: reconcile() ADOPTS a service-held OpenVPN session on app restart',
    'running=' + ovpn.running + ' word=' + EC.engineState.get('openvpn'));
  ovpn.running = false; resetWord('openvpn');
  S.ovpnState = { state: 'idle', connected: false };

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
  // OpenVpnEngine.stop: same pattern.
  ovpn.running = true; EC.engineState.set('openvpn', 'Connected');
  S.failOvpnStop = true; stopThrown = null;
  try { await ovpn.stop(); } catch (e) { stopThrown = e; }
  ok(!!stopThrown && ovpn.running === true && EC.engineState.get('openvpn') === 'Failed',
    'F-15d: OpenVpnEngine.stop rethrows, keeps running=true, paints Failed on a service refusal',
    'thrown=' + !!stopThrown + ' running=' + ovpn.running + ' word=' + EC.engineState.get('openvpn'));
  S.failOvpnStop = false; ovpn.running = false; resetWord('openvpn');
  // ByeDpiController.stop: same pattern.
  const bd = EC.byedpi;
  bd.running = true; EC.engineState.set('byedpi', 'Connected');
  S.failProcStopFor.add('ciadpi'); stopThrown = null;
  try { await bd.stop(); } catch (e) { stopThrown = e; }
  ok(!!stopThrown && bd.running === true && EC.engineState.get('byedpi') === 'Failed',
    'F-15d: ByeDpiController.stop rethrows, keeps running=true, paints Failed on a service refusal',
    'thrown=' + !!stopThrown + ' running=' + bd.running + ' word=' + EC.engineState.get('byedpi'));
  S.failProcStopFor.clear(); bd.running = false; resetWord('byedpi');

  /* ================= F-15f — RegionHop status() validates the panel URL ================= */
  const rh = EC.regionhop;
  S.rhDefaults = { panelUrl: 'not a url at all', legacyPanelUrl: 'https://panel.example', panelCertificatePem: 'pem',
    panelPassword: 'pw', bridgeCredentials: 'de 26000 user pass' };
  const badStatus = await rh.status();
  ok(badStatus.available === false && /panel URL/i.test(badStatus.reason || ''),
    'F-15f: an unparseable panel URL makes status() available:false with the reason', JSON.stringify(badStatus));
  S.rhDefaults = { panelUrl: 'https://panel.example:25000/x', legacyPanelUrl: 'https://panel.example', panelCertificatePem: 'pem',
    panelPassword: 'pw', bridgeCredentials: 'de 26000 user pass' };
  const goodStatus = await rh.status();
  ok(goodStatus.available === true && goodStatus.locations.length === 1,
    'F-15f: a parseable panel URL with a host stays available:true', JSON.stringify(goodStatus));
  S.rhDefaults = null;

  /* ================= F-8 — Lantern disconnect branch (app.js source) ================= */
  const toggleSlice = sliceOf(appSrc, 'async function toggleConnect(engine)', '/* ---------- service bar');
  ok(toggleSlice.length > 100, 'F-8: toggleConnect located in app.js');
  const idxCapture = toggleSlice.indexOf('wasConnected');
  const idxPaint = toggleSlice.indexOf("'Stopping' : 'Connecting'");
  ok(idxCapture >= 0 && idxPaint >= 0 && idxCapture < idxPaint,
    'F-8: wasConnected is captured BEFORE the synchronous pre-paint overwrites the word',
    'capture=' + idxCapture + ' paint=' + idxPaint);
  ok(/if \(wasConnected\) await c\.disconnect\(\)/.test(toggleSlice),
    'F-8: the lantern branch disconnects on the captured wasConnected, not the pre-painted word');

  /* ================= F-17 — toggleConnect catch resolves from real state =================
   * BUILD 2049 (Item 4, D-2) SUPERSEDES the F-17 local-flag
   * rule: the catch re-reads the engine's real state through
   * resolveFromRealState before painting anything; the
   * stillRunning flag read is gone. */
  ok(/resolveFromRealState\(engine, togglePhase\)/.test(toggleSlice) && !/stillRunning/.test(toggleSlice),
    'F-17→2049-D2: the toggleConnect catch resolves via resolveFromRealState (re-read), never a local running flag');

  /* ================= F-10 — svc:install timeout (main.js source) ================= */
  ok(/SVC_INSTALL_TIMEOUT_MS = 180000/.test(mainSrc),
    'F-10: one documented shell install-timeout constant of 180 s exists in main.js');
  const installSlice = sliceOf(mainSrc, "ipcMain.handle('svc:install'", "ipcMain.handle('net:tcpPing'");
  ok(installSlice.includes('SVC_INSTALL_TIMEOUT_MS') && !/120000/.test(installSlice),
    'F-10: the svc:install handler waits on the 180 s constant (no 120 s kill remains)');
  ok(/install-result\.json/.test(installSlice) && /snapshot\(\)|svc:status|service\.call\('service\.status'/.test(installSlice),
    'F-10: on timeout the handler re-checks install-result.json / service status before reporting failure');

  /* ================= F-15e — systemProxy write-only key gone ================= */
  ok(!appSrc.includes('systemProxy'), 'F-15e: app.js carries no systemProxy write or default any more');
  ok(!mainSrc.includes('systemProxy'), 'F-15e: main.js DEFAULT_STATE carries no systemProxy key any more');
  ok(!ctrlSrc.includes('systemProxy'), 'F-15e: controllers.js carries no systemProxy reference');

  /* ================= F-17 — copy / updater / inspector / dead code ================= */
  ok(!appSrc.includes('usque (primary)') && appSrc.includes('aether (default)') && appSrc.includes('usque (alternate)'),
    'F-17: EmberWarp Core-pick copy names aether the default and usque the alternate');
  const checkUpdatesSlice = sliceOf(mainSrc, 'function checkUpdates()', '/* ---------- settings side effects');
  ok(checkUpdatesSlice.includes('/releases?per_page') && !checkUpdatesSlice.includes('/releases/latest'),
    'F-17: the updater discovers Windows releases via the releases LIST, not /releases/latest');
  ok(/windowsAssetVersion/.test(mainSrc) && /isNewerVersion\(rel\.tag_name, app\.getVersion\(\)\)/.test(checkUpdatesSlice),
    'F-17: windows-tag releases are judged by their Setup asset version under the pinned isNewerVersion guard');
  const checkUpdateFn = sliceOf(appSrc, 'async function checkUpdate()', 'async function boot()');
  ok(/try\s*\{/.test(checkUpdateFn) && /catch/.test(checkUpdateFn) && /showSvcNote|word\.textContent/.test(checkUpdateFn.slice(checkUpdateFn.indexOf('catch'))),
    'F-17: app checkUpdate wraps the bridge call in try/catch with user-visible failure feedback');
  const inspSlice = sliceOf(appSrc, 'function renderInspector()', 'function renderServersPage');
  ok(/DISCONNECT/.test(inspSlice) && /isConnectedWord\(engineState\.get\(/.test(inspSlice),
    'F-17: the Servers inspector CONNECT button flips to DISCONNECT while its engine is connected');
  ok(!/async auth\(/.test(ctrlSrc), 'F-17 dead code: OpenVpnEngine.auth removed (full-tree grep: zero callers)');
  ok(!/stopDaemon/.test(ctrlSrc), 'F-17 dead code: LanternEngine.stopDaemon removed (full-tree grep: zero callers)');
  ok(!/sessionBudget\s*:/.test(appSrc) && !/sessionBudget\s*:/.test(mainSrc) &&
     !/batteryReport\s*:/.test(appSrc) && !/batteryReport\s*:/.test(mainSrc) &&
     !/leakTestOnConnect\s*:/.test(appSrc) && !/leakTestOnConnect\s*:/.test(mainSrc),
    'F-17 dead code: store keys sessionBudget/batteryReport/leakTestOnConnect removed from both DEFAULT copies (zero readers)');

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
