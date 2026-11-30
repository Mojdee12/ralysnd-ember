'use strict';
/* BUILD 2050 — Phase 2 Workstream E: integration stub suite.
 *
 * Proves the integration pass's wiring with managers stubbed
 * at the module boundary (host/integration.js's router):
 *   A. every svc:call family's routing lands on its manager,
 *      with the verbs' exact names/params/result shapes, and
 *      renderer-supplied absolute exe paths arrive at the
 *      managers as core-paths KEYS (R-03, WS-E item 8);
 *   B. ur.* returns the honest B-UR unavailable reason (the
 *      shape the UR page's available:false discipline paints)
 *      while a managed UR profile still connects through the
 *      Xray face (proc.start — it rides proc/tun, not ur.*);
 *   C. the converge seams: buildConvergeDeps wires the REAL
 *      hooks that exist (WarpManager.converge, sweepOvpnResidue,
 *      WG DACL verify, LanternManager.state) and leaves the
 *      genuinely-absent capabilities as NO seam (skip-and-log),
 *      never a fake;
 *   E. SCAN 2050 F-01: the UR page's painted sentence, driven
 *      behaviourally — app.js's real wireUrEngineSection +
 *      disableWithReason, eval-sliced over a fake DOM, fed the
 *      router's real ur.status shape: the painted text must be
 *      UR_UNAVAILABLE_REASON verbatim (no renderer prefix, no
 *      duplicated tail, no "service build").
 *   D. main.js source pins: converge fires on the app-ready
 *      trigger, de-gated from the renderer (SCAN R2-03), writes
 *      its own start line and is not awaited; before-quit is HELD for
 *      settleForQuit; session-end runs syncSettle; the
 *      --uninstall-cleanup gate invokes WS-D's real body with
 *      an honest exit code; proc-manager is constructed with
 *      skipSpawnDir: isLanternDataPath; the Mozilla tailer is
 *      attached with the offset captured BEFORE the spawn and
 *      the gate wraps proc-manager's emit sink; the pipe
 *      client / svc:status / svc:install are gone;
 *   F. SCAN 2050 round 2 pins: R2-01 (the MTU disabled-reason
 *      names the host tun.start contract) and R2-02 (the dead
 *      service.state chain retired; the problem report paints
 *      the host truth from the renderer's own engineState).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let checks = 0, failures = 0;
function ok(cond, label, extra) {
  checks++;
  if (cond) console.log('  ok ' + checks + ' - ' + label);
  else { failures++; console.log('  NOT OK ' + checks + ' - ' + label + (extra ? ' :: ' + extra : '')); }
}

const electronDir = path.join(__dirname, '..');
const { createSvcRouter, buildConvergeDeps, withExeKey,
  urUnavailableStatus, UR_UNAVAILABLE_REASON, CONVERGE_ABSENT_SEAMS } =
  require(path.join(electronDir, 'host', 'integration'));
const { createCorePaths } = require(path.join(electronDir, 'host', 'core-paths'));
const { sweepOvpnResidue } = require(path.join(electronDir, 'host', 'openvpn-manager'));

/* A fake install root with the table's folders, so core-paths
 * resolves real absolute paths for the exe-conversion legs. */
function fakeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-int2050-'));
  for (const f of ['core', 'xray', 'openvpn', 'lantern']) fs.mkdirSync(path.join(root, f), { recursive: true });
  return root;
}

async function sectionRouting() {
  console.log('A. family routing at the module boundary');
  const root = fakeRoot();
  const corePaths = createCorePaths(root);
  const calls = [];
  const rec = (mgr, verb) => async (p) => { calls.push([mgr, verb, p]); return { from: mgr + '.' + verb }; };
  const managers = {
    tun: { start: rec('tun', 'start'), stop: async () => { calls.push(['tun', 'stop']); return { state: 'idle' }; }, state: () => { calls.push(['tun', 'state']); return { state: 'up' }; } },
    ovpn: { start: rec('ovpn', 'start'), stop: rec('ovpn', 'stop'), state: (n) => { calls.push(['ovpn', 'state', n]); return { name: n, state: 'connected' }; } },
    wg: { start: rec('wg', 'start'), stop: rec('wg', 'stop'), state: async (n) => { calls.push(['wg', 'state', n]); return { name: n, running: true }; } },
    warp: { register: rec('warp', 'register'), profile: () => { calls.push(['warp', 'profile']); return { endpoint: '162.159.192.1:2408' }; } },
    lantern: { start: rec('lantern', 'start'), stop: async () => { calls.push(['lantern', 'stop']); return { running: false }; },
      state: () => { calls.push(['lantern', 'state']); return { running: true }; }, call: rec('lantern', 'call') },
  };
  const call = createSvcRouter({ managers, corePaths });

  let r = await call('tun.start', { name: 'xray', exe: corePaths.path('tunBridge'), socksPort: 10808, skip: ['xray.exe'] });
  ok(r.from === 'tun.start' && calls[0][2].exe === 'tunBridge' && calls[0][2].socksPort === 10808,
    'A: tun.start lands on tun-manager; the absolute bridge path arrives as the tunBridge KEY');
  r = await call('tun.state', {});
  ok(r.state === 'up', 'A: tun.state lands on tun-manager');
  r = await call('tun.stop', { name: 'xray' });
  ok(r.state === 'idle', 'A: tun.stop lands on tun-manager (its no-arg shape)');

  r = await call('ovpn.start', { name: 'openvpn', exe: corePaths.path('openvpn'), configPath: 'C:\\cfg\\a.ovpn' });
  ok(r.from === 'ovpn.start' && calls.at(-1)[2].exe === 'openvpn' && calls.at(-1)[2].configPath === 'C:\\cfg\\a.ovpn',
    'A: ovpn.start lands on openvpn-manager; exe arrives as the openvpn KEY, configPath untouched');
  r = await call('ovpn.state', { name: 'openvpn' });
  ok(r.state === 'connected' && calls.at(-1)[2] === 'openvpn', 'A: ovpn.state lands with the session name');
  r = await call('ovpn.stop', { name: 'openvpn' });
  ok(r.from === 'ovpn.stop', 'A: ovpn.stop lands on openvpn-manager');

  r = await call('wg.start', { name: 'Node', confText: '[Interface]\n[Peer]\n' });
  ok(r.from === 'wg.start' && calls.at(-1)[2].confText.includes('[Peer]'), 'A: wg.start lands on wg-manager with params verbatim');
  r = await call('wg.state', { name: 'Node' });
  ok(r.running === true && calls.at(-1)[2] === 'Node', 'A: wg.state lands with the profile name');
  r = await call('wg.stop', { name: 'Node' });
  ok(r.from === 'wg.stop', 'A: wg.stop lands on wg-manager');

  r = await call('warp.register', { force: false });
  ok(r.from === 'warp.register', 'A: warp.register lands on warp-manager');
  r = await call('warp.profile', {});
  ok(r.endpoint === '162.159.192.1:2408', 'A: warp.profile lands on warp-manager');

  r = await call('lantern.start', { exe: corePaths.path('lanternd'), args: ['run', '--data-path', 'D:\\Lantern'] });
  ok(r.from === 'lantern.start' && calls.at(-1)[2].exe === 'lanternd',
    'A: lantern.start lands on lantern-manager; exe arrives as the lanternd KEY');
  r = await call('lantern.call', { method: 'GET', path: '/vpn/status', body: null });
  ok(r.from === 'lantern.call' && calls.at(-1)[2].path === '/vpn/status', 'A: lantern.call lands with the allow-listed request verbatim');
  r = await call('lantern.state', {});
  ok(r.running === true, 'A: lantern.state lands on lantern-manager');
  await call('lantern.stop', {});
  ok(calls.at(-1)[1] === 'stop', 'A: lantern.stop lands on lantern-manager');

  let threw = null;
  try { await call('proc.start', {}); } catch (e) { threw = e; }
  ok(!!threw && /unknown method/.test(threw.message),
    'A: proc.* is NOT the router\'s family (main.js\'s own edge owns it) — the router refuses it rather than double-routing');
  threw = null;
  try { await call('bogus.method', {}); } catch (e) { threw = e; }
  ok(!!threw && /unknown method/.test(threw.message), 'A: an unknown method rejects honestly — no pipe fallback hides it');

  const converted = withExeKey({ exe: corePaths.path('xray'), args: [] }, corePaths);
  ok(converted.exe === 'xray', 'A: withExeKey converts the exact resolved xray path to its key');
  ok(withExeKey({ exe: 'xray' }, corePaths).exe === 'xray', 'A: withExeKey passes a key through unchanged');
  ok(withExeKey({ exe: 'C:\\evil\\xray.exe' }, corePaths).exe === 'C:\\evil\\xray.exe',
    'A: withExeKey leaves a non-table path untouched (the manager\'s confinement refuses it, not the edge)');
}

async function sectionUr() {
  console.log('B. the UR exception (B-UR)');
  const call = createSvcRouter({ managers: {}, corePaths: null });
  const st = await call('ur.status', {});
  ok(st.available === false && st.reason === UR_UNAVAILABLE_REASON && st.connected === false && st.state === 'idle',
    'B: ur.status resolves the honest unavailable shape (available:false + the B-UR reason the UR page paints verbatim)');
  const c = await call('ur.connect', { apiKey: 'urn_x' });
  ok(c.available === false && /B-UR/.test(c.reason), 'B: ur.connect returns the same unavailable shape — never a fake success, never a dead dial');
  const d = await call('ur.disconnect', {});
  ok(d.available === false, 'B: ur.disconnect returns the unavailable shape');
  let threw = null;
  try { await call('ur.countries', { apiKey: 'urn_x' }); } catch (e) { threw = e; }
  ok(!!threw && threw.message === UR_UNAVAILABLE_REASON, 'B: ur.countries rejects with the B-UR reason instead of faking an empty list');
  ok(urUnavailableStatus().tunneled === false, 'B: the unavailable shape carries tunneled:false (ur.go\'s field set)');

  /* A managed UR profile rides proc/tun through the Xray face:
   * the router has no proc.* (main's edge owns it), so prove the
   * face separation at main.js's edge shape — proc.start for an
   * xray proc is answered by proc-manager, untouched by ur.*. */
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes("method.startsWith('proc.')") && main.includes('procCall(method, params)'),
    'B: main\'s svc:call still routes proc.* to proc-manager — the managed-UR Xray face is independent of ur.*');
}

function sectionConverge() {
  console.log('C. converge seams — real vs skip-and-log');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-int2050-cvg-'));
  /* Real residue for the real sweep: an ovpn mgmt pw file. */
  fs.writeFileSync(path.join(tmp, 'ember-ovpn-mgmt-deadbeef.pw'), 'secret');
  const warpCalls = [];
  const wgDir = path.join(tmp, 'wireguard');
  fs.mkdirSync(wgDir, { recursive: true });
  const deps = buildConvergeDeps({
    log: { log: () => {} },
    sweepOvpnResidue: () => sweepOvpnResidue(tmp),
    warpManager: { converge: () => { warpCalls.push(1); return { swept: 2, daclReapplied: true }; } },
    wgManager: { storeDir: wgDir, protector: {
      verifyProtected: () => ({ known: true, protected: false }),
      secureDir: (d) => { fs.writeFileSync(path.join(tmp, 'wg-secured'), d); return null; } } },
    lanternManager: { state: () => ({ running: true, pid: 4242 }) },
  });
  ok(typeof deps.sweepOvpnResidue === 'function' && deps.sweepOvpnResidue() === 1
    && !fs.existsSync(path.join(tmp, 'ember-ovpn-mgmt-deadbeef.pw')),
    'C: step 6 seam is the REAL sweepOvpnResidue (a seeded residue file is actually swept)');
  const wr = deps.warpConverge();
  ok(warpCalls.length === 1 && wr.swept === 2, 'C: step 7 seam is the REAL WarpManager.converge');
  const wst = deps.wgStoreState();
  ok(wst.exists === true && wst.known === true && wst.protected === false,
    'C: step 7 WG seam reads the REAL protector verifyProtected over the wg store dir');
  ok(deps.wgStoreSecure() === null && fs.readFileSync(path.join(tmp, 'wg-secured'), 'utf8') === wgDir,
    'C: step 7 WG secure seam calls the REAL protector secureDir on the store dir');
  ok(deps.lanternState().pid === 4242, 'C: step 8 seam is the REAL LanternManager.state');
  for (const absent of ['restoreAetherGuard', 'readSystemProxy', 'releaseSystemProxy',
    'listProcesses', 'killProcess', 'tunResidue', 'awgResidue', 'ovpnAdapterResidue']) {
    ok(!(absent in deps), 'C: absent seam stays ABSENT (skip-and-log, never faked): ' + absent);
  }
  ok(CONVERGE_ABSENT_SEAMS.length === 3, 'C: exactly three absent seams remain after fix round 1 wired step 2 real (steps 1/4/5)');
}

function sectionMainPins() {
  console.log('D. main.js wiring pins');
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes('skipSpawnDir: isLanternDataPath'),
    'D: proc-manager is constructed with skipSpawnDir: isLanternDataPath (WS-B §5 item 1)');
  ok(main.includes('captureMozillaOffset(logDir') && main.indexOf('captureMozillaOffset(logDir') < main.indexOf('procManager.start(withExeKey(p, corePaths))'),
    'D: the Mozilla offset is captured BEFORE the spawn (S-8)');
  ok(main.includes('mozillaGate.wrapEmit(emitSvcEvent)') && main.includes('mozillaGate.attach(tailer)'),
    'D: the MozillaTailGate wraps proc-manager\'s emit sink and the tailer attaches to it');
  ok(main.includes('attachMozillaTailer({ logDir, primeOffset: off'),
    'D: the tailer attaches after the spawn, primed at the captured offset');
  const ready = main.slice(main.indexOf('app.whenReady()'));
  /* SCAN 2050 ROUND 2 (R2-03) re-pin: the original pin asserted
   * converge fires on did-finish-load. That gating was the
   * finding — a renderer load failure silenced the whole pass.
   * The pin now proves the de-gate: no did-finish-load hook in
   * the whenReady body, the pass still runs and is NOT awaited. */
  ok(!ready.includes("once('did-finish-load'") && ready.includes('runConverge()') && !/await\s+new Converge/.test(ready),
    'D: SCAN R2-03 — converge fires on the app-ready trigger (NOT gated on did-finish-load) and is NOT awaited');
  ok(ready.includes('converge-on-start: starting') && ready.includes('logAbsentConvergeSeams(hostLog)')
    && main.includes("on('did-fail-load'") && main.includes('renderer main-frame load FAILED'),
    'D: SCAN R2-03 — converge writes its own start line on the app-ready path (absent seams announced with it), and a renderer load failure is host-logged, never silent');
  ok(ready.includes('EMBER2050_NO_SYSTEM') || main.includes('NO_SYSTEM'),
    'D: converge is skipped under EMBER2050_NO_SYSTEM=1 (R-36 tier a)');
  ok(main.includes("app.on('before-quit', async (e)") && main.includes('e.preventDefault()')
    && main.includes('await quitSettle.settleForQuit()') && main.includes('quitSettled = true'),
    'D: before-quit is HELD (preventDefault) while settleForQuit runs, then the quit proceeds');
  ok(main.includes("app.on('session-end'") && main.includes('quitSettle.syncSettle()'),
    'D: session-end runs the synchronous settle');
  ok(main.includes('installUncaughtPolicy') && main.includes('quitSettle.syncSettle()'),
    'D: the last-resort uncaught policy settles through the same sync path');
  /* FIX ROUND 1 (B-2): text pin replaced by a behavioural
   * subprocess check of the real entry branch. */
  {
    const fx = path.join(os.tmpdir(), 'ember2050-fx-int-' + process.pid + '.log');
    try { fs.unlinkSync(fx); } catch {}
    const r = spawnSync(process.execPath,
      [path.join(__dirname, 'fix2050-entry-driver.cjs'), '--uninstall-cleanup'],
      { env: { ...process.env, FX_EFFECTS: fx, FX_MODE: 'ok' }, encoding: 'utf8', timeout: 15000 });
    let text = ''; try { text = fs.readFileSync(fx, 'utf8'); } catch {}
    try { fs.unlinkSync(fx); } catch {}
    ok(r.status === 0 && text.includes('cleanup:false') && !text.includes('launch')
      && main.includes("require('./host/main-entry')") && main.includes('runUninstallCleanup'),
      'D: BEHAVIOURAL — the cleanup branch runs only the awaited WS-D body and exits with its honest code, never launching (B-2)');
  }
  ok(!main.includes('class ServiceClient') && !main.includes("ipcMain.handle('svc:status'")
    && !main.includes("ipcMain.handle('svc:install'") && !main.includes('service.call('),
    'D: the pipe client, svc:status and svc:install are retired (R-01/R-04)');
  ok(main.includes('createSvcRouter({') && main.includes('tun: tunManager, ovpn: openvpnManager, wg: wgManager, warp: warpManager, lantern: lanternManager'),
    'D: main constructs the router over the five real managers');
  const preload = fs.readFileSync(path.join(electronDir, 'preload.js'), 'utf8');
  ok(!preload.includes('serviceStatus') && !preload.includes('installService'),
    'D: preload no longer exposes the retired svc:status / svc:install bridges');
  const app = fs.readFileSync(path.join(electronDir, 'renderer', 'app.js'), 'utf8');
  ok(!app.includes('window.ember.serviceStatus') && !app.includes('installService'),
    'D: the renderer no longer calls the retired service bridges');
  const html = fs.readFileSync(path.join(electronDir, 'renderer', 'index.html'), 'utf8');
  ok(!html.includes('svcinstall'), 'D: the service bar\'s Install button is gone (the note/error bar itself stays)');
}

async function sectionUrPaint() {
  console.log('E. the UR page paints the B-UR reason verbatim (scan F-01)');
  const appSrc = fs.readFileSync(path.join(electronDir, 'renderer', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
  const sliceOf = (hay, from, to) => {
    const a = hay.indexOf(from); if (a < 0) return '';
    const b = to ? hay.indexOf(to, a + from.length) : hay.length;
    return hay.slice(a, b < 0 ? hay.length : b);
  };
  class FakeEl {
    constructor(tag) {
      this.tagName = tag; this.children = []; this._qs = {}; this.style = {};
      this.textContent = ''; this._innerHTML = ''; this.id = ''; this.className = '';
      this.classList = { add: () => {}, remove: () => {}, toggle: () => {} };
    }
    set innerHTML(v) { this._innerHTML = v; }
    get innerHTML() { return this._innerHTML; }
    querySelector(sel) { if (!this._qs[sel]) this._qs[sel] = new FakeEl('div'); return this._qs[sel]; }
    appendChild(c) { this.children.push(c); return c; }
  }
  const rows = new FakeEl('div');
  global.document = {
    querySelector: (sel) => (sel === '.rows' ? rows : null),
    getElementById: () => null,
    createElement: (t) => new FakeEl(t),
  };
  global.window = { EmberControllers: { ur: { status: async () => urUnavailableStatus() } } };
  global.store = { urnetworkAccounts: [] };
  const code =
    sliceOf(appSrc, 'function disableWithReason', '/* ---------- profiles ----------') + '\n' +
    'let urPollTimer = null; let urLastState = \'\';\n' +
    'function stopUrPolling() {}\n' +
    sliceOf(appSrc, 'async function wireUrEngineSection()', '/* ---------- URnetwork account form') + '\n' +
    ';(async () => { await wireUrEngineSection();' +
    ' const div = rows.children.find((c) => c.id === \'ur-engine\');' +
    ' return div ? div.querySelector(\'#ur-engine-state\').textContent : null; })()';
  /* Direct eval: the driver reads this scope's `rows` (the same
   * FakeEl the fake document hands wireUrEngineSection). */
  const painted = await eval(code);
  ok(painted === UR_UNAVAILABLE_REASON,
    'E: the painted UR sentence is the host reason VERBATIM — no prefix, no duplicated tail', JSON.stringify(painted));
  ok(!/service build/.test(String(painted)), 'E: the painted sentence never claims a "service build" (there is no service)');
  delete global.document; delete global.window; delete global.store;
}

function sectionScanRound2() {
  console.log('F. SCAN 2050 round 2 — R2-01 / R2-02 renderer pins');
  const appSrc = fs.readFileSync(path.join(electronDir, 'renderer', 'app.js'), 'utf8');
  const ctrlSrc = fs.readFileSync(path.join(electronDir, 'renderer', 'controllers.js'), 'utf8');
  ok(appSrc.includes('the host tun.start contract carries no MTU field')
    && !appSrc.includes('the service tun.start contract'),
    'F: R2-01 — the MTU disabled-reason names the HOST tun.start contract (substance unchanged: the contract still carries no MTU field)');
  /* Executable shapes only — the names survive in comments as
   * the retirement's paper trail, never as code. */
  ok(!appSrc.includes('window.__lastSvcState') && !appSrc.includes("'Service: '")
    && !appSrc.includes('window.__onServiceState =') && !ctrlSrc.includes('window.__onServiceState')
    && !ctrlSrc.includes("ev.event === 'service.state'") && !ctrlSrc.includes("logs.push('service'"),
    'F: R2-02 — the dead service.state chain is retired end to end (no __lastSvcState read, no __onServiceState registration, no service.state branch, no service log buffer)');
  const report = appSrc.slice(appSrc.indexOf('function buildProblemReport()'),
    appSrc.indexOf('async function saveProblemReport'));
  ok(report.includes('Ember host: this app process') && report.includes('engineState.get(e)')
    && report.includes('engines not idle:'),
    'F: R2-02 — the problem report paints the host truth derived from the renderer\'s own engineState surface, never an unconditional or permanently-unknown service label');
}

(async () => {
  await sectionRouting();
  await sectionUr();
  sectionConverge();
  sectionMainPins();
  await sectionUrPaint();
  sectionScanRound2();
  console.log('integration2050: ' + checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
