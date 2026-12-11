'use strict';
/* BUILD 2050 — Phase 2 Workstream E: integration stub suite.
 *
 * Proves the integration pass's wiring with managers stubbed
 * at the module boundary (host/integration.js's router):
 *   A. every svc:call family's routing lands on its manager,
 *      with the verbs' exact names/params/result shapes, and
 *      renderer-supplied absolute exe paths arrive at the
 *      managers as core-paths KEYS (R-03, WS-E item 8).
 *      Families in the 2059 tree: tun, lantern, killswitch
 *      (ovpn/wg/warp/ur died with their engines);
 *   B. ur.* (B-UR decided — the vendor-CLI face): with a ur
 *      manager wired, the four verbs route to it (proven in A);
 *      with NO manager (fixture shape only) ur.* still resolves
 *      the honest unavailable shape — while a managed UR profile
 *      still connects through the Xray face (proc.start — it
 *      rides proc/tun, not ur.*);
 *   C. the converge seams: buildConvergeDeps wires the REAL
 *      hooks that exist (step 2 proxy seam, step 3 process
 *      seam, step 8 LanternManager.state) and leaves the
 *      genuinely-absent capabilities as NO seam (skip-and-log),
 *      never a fake — steps 1/6/7 died with their engines;
 *   E. [RETIRED with the 2059 engine cut: the UR page paint
 *      lock — wireUrEngineSection and the ur.* family are
 *      gone; section B pins the refusal instead.]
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
  CONVERGE_ABSENT_SEAMS } =
  require(path.join(electronDir, 'host', 'integration'));
const { createCorePaths } = require(path.join(electronDir, 'host', 'core-paths'));

/* A fake install root with the table's folders, so core-paths
 * resolves real absolute paths for the exe-conversion legs. */
function fakeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-int2050-'));
  for (const f of ['core', 'xray', 'lantern']) fs.mkdirSync(path.join(root, f), { recursive: true });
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

  /* The deleted families have no leg left in the router —
   * the positive pin below (section D) locks the router's
   * manager set to exactly { tun, lantern } + killswitchRun,
   * and section B pins the ur.* refusal. */
  let dead = null;
  try { await call('ur.status', {}); } catch (e) { dead = e; }
  ok(!!dead && /unknown method/.test(dead.message), 'A: ur.status is refused as an unknown method (no leg left)');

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

/* BUILD 2059: section B replaced, not repaired — the ur.*
 * family (urUnavailableStatus / UR_NO_BACKEND_REASON / the
 * no-manager fallback) died with URnetwork in the 2059 cut.
 * The section now pins the cut: every ur.* verb is refused
 * as an unknown method, never answered with a fake shape. */
async function sectionUr() {
  console.log('B. retired-engine methods — DELETED with the 2059 engine cut');
  const call = createSvcRouter({ managers: {}, corePaths: null });
  for (const m of ['ur.status', 'ur.connect', 'ur.disconnect', 'ur.countries']) {
    let threw = null;
    try { await call(m, { apiKey: 'urn_x' }); } catch (e) { threw = e; }
    ok(!!threw && /unknown method/.test(threw.message),
      'B: ' + m + ' is gone with the cut — refused as an unknown method, never a fake unavailable shape');
  }
  /* main's svc:call still routes proc.* to proc-manager,
   * untouched by the deleted ur.* family. */
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes("method.startsWith('proc.')") && main.includes('procCall(method, params)'),
    'B: main\'s svc:call still routes proc.* to proc-manager — independent of the deleted ur.* family');
}

function sectionConverge() {
  console.log('C. converge seams — real vs skip-and-log');
  /* buildConvergeDeps with every real seam supplied wires
   * steps 2/3/8 real; with none supplied it wires only the
   * always-present log + knownSocksPorts. Steps 4/5 were the
   * two CONVERGE_ABSENT_SEAMS rows until BUILD 2059 Phase 4
   * wired them (D-29); the list is now empty — never a fake
   * seam. */
  const { EMBER_KNOWN_SOCKS_PORTS } = require(path.join(electronDir, 'host', 'converge'));
  const proxySeam = { readSystemProxy: async () => null, releaseSystemProxy: async () => {}, isListening: async () => false };
  const processSeam = { listProcesses: async () => [], killProcess: async () => true, enableDebugPrivilege: async () => true };
  const lanternManager = { state: () => ({ running: true, pid: 4242 }) };
  const procManager = { states: () => [{ name: 'xray', running: true, pid: 777 }, { name: 'old', running: false, pid: 778 }] };
  const root = fakeRoot();
  const corePaths = createCorePaths(root);
  const full = buildConvergeDeps({ log: { log: () => {} }, proxySeam, processSeam, lanternManager, procManager, corePaths });
  ok(typeof full.readSystemProxy === 'function' && typeof full.releaseSystemProxy === 'function'
    && typeof full.isListening === 'function' && Array.isArray(full.knownSocksPorts)
    && full.knownSocksPorts.includes(10808),
    'C: step 2 seam is REAL (proxySeam wired + the fixed port block)');
  ok(typeof full.listProcesses === 'function' && typeof full.killProcess === 'function'
    && typeof full.enableDebugPrivilege === 'function',
    'C: step 3 seam is REAL (processSeam wired)');
  ok(Array.isArray(full.engineImages) && full.engineImages.includes('xray.exe') && full.engineImages.includes('lanternd.exe'),
    'C: step 3 engineImages are the core-paths exe names');
  ok(typeof full.ownedPids === 'function' && full.ownedPids().has(777) && !full.ownedPids().has(778),
    'C: step 3 ownedPids are proc-manager\'s LIVE children only');
  ok(typeof full.lanternState === 'function' && full.lanternState().pid === 4242,
    'C: step 8 seam is the REAL LanternManager.state');
  /* Nothing supplied: only log + the port block survive. */
  const bare = buildConvergeDeps({ log: { log: () => {} } });
  for (const absent of ['readSystemProxy', 'releaseSystemProxy', 'isListening',
    'listProcesses', 'killProcess', 'enableDebugPrivilege', 'engineImages', 'ownedPids', 'lanternState']) {
    ok(!(absent in bare), 'C: absent seam stays ABSENT (skip-and-log, never faked): ' + absent);
  }
  ok(Array.isArray(bare.knownSocksPorts) && bare.knownSocksPorts === EMBER_KNOWN_SOCKS_PORTS,
    'C: the fixed port block is always present (it is the step-2 ownership test, not a seam)');
  ok(CONVERGE_ABSENT_SEAMS.length === 0, 'C: no absent seams remain — steps 4/5 were wired in BUILD 2059 Phase 4 (D-29)');
  ok(!CONVERGE_ABSENT_SEAMS.some(([n]) => /step 2|step 3|step 8/.test(n)),
    'C: steps 2/3/8 are no longer absent seams');
}

function sectionMainPins() {
  console.log('D. main.js wiring pins');
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes('skipSpawnDir: isLanternDataPath'),
    'D: proc-manager is constructed with skipSpawnDir: isLanternDataPath (WS-B §5 item 1)');
  /* BUILD 2060: the tailer is DELETED (S-8 offset capture,
   * MozillaTailGate, attachMozillaTailer — all gone with
   * host/mozilla-tailer.js). Log tailing is now the driver's
   * logs() API poll, started by mozillaEnsureCore once the
   * core is up, and the core lifecycle is the driver's. */
  ok(!main.includes('mozilla-tailer') && !main.includes('MozillaTailGate') && !main.includes('attachMozillaTailer') && !main.includes('captureMozillaOffset'),
    'D: BUILD 2060 — no tailer/gate/offset-capture reference survives in main.js');
  ok(main.includes('mozillaDriverApi') && main.includes('mozillaEnsureCore') && main.includes('mozillaStopDriverCore'),
    'D: BUILD 2060 — main.js wires the driver (mozillaDriverApi / mozillaEnsureCore / mozillaStopDriverCore) instead of the deleted tailer/gate');
  ok(main.includes('startMozillaLogPoll') && main.indexOf('startMozillaLogPoll(api)') > main.indexOf('async function mozillaEnsureCore'),
    'D: BUILD 2060 — the logs() poller starts inside mozillaEnsureCore, once the core is up (replaces the primed tailer attach)');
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
  ok(ready.includes('new Converge(buildConvergeDeps({') && ready.includes('lanternManager,') &&
     ready.includes('processSeam, corePaths, procManager, proxySeam: wininetProxySeam'),
    'D: BUILD 2059 — main wires buildConvergeDeps with the live seams (lanternManager, processSeam, corePaths, procManager, wininetProxySeam); no deleted-engine seam survives');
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
  /* BUILD 2062 FIX (H-3): the seam is now ONE shared run function —
   * `const killswitchRun = createKillswitchRun(...)` — used by BOTH
   * the svcRouter's killswitch verbs and the quit settle's disarm,
   * so a quit can never disarm through a parallel path. The old
   * inline `killswitchRun: createKillswitchRun(` shape is retired
   * by design; the seam's substance (one run fn, router + settle)
   * is what this pins now. */
  ok(main.includes('createSvcRouter({') && main.includes('const killswitchRun = createKillswitchRun(')
    && main.includes('killswitchRun,') && main.includes("killswitch: { disarm: () => killswitchRun('disarm')"),
    'D: main constructs the router with the killswitch helper seam (one shared run fn: router + quit settle)');
  {
    /* Exact-shape pin: the managers object literal is
     * exactly { tun, lantern } — any deleted-engine manager
     * re-added here fails this check without the test having
     * to name it. */
    const mStart = main.indexOf('managers: {', main.indexOf('const svcRouter'));
    const mEnd = main.indexOf('}', mStart);
    const mgrLiteral = main.slice(mStart, mEnd + 1).replace(/\s+/g, ' ');
    ok(mgrLiteral === 'managers: { tun: tunManager, lantern: lanternManager }',
      'D: the router\'s manager set is exactly { tun, lantern } (the 3-engine cut, verbatim)', mgrLiteral);
  }
  /* BUILD 2059 (R-HTTP): preload.js is DELETED entirely — the
   * retired svc:status / svc:install bridges have no surface
   * left at all; assert the file is gone and no route revives
   * them in the HTTP API. */
  const httpApi = fs.readFileSync(path.join(electronDir, 'host', 'http-api.js'), 'utf8');
  ok(!fs.existsSync(path.join(electronDir, 'preload.js')),
    'D: preload.js is gone entirely (the bridge file is deleted, not emptied)');
  ok(!/serviceStatus/.test(httpApi) && !/installService/.test(httpApi) && !/svc:status/.test(httpApi) && !/svc:install/.test(httpApi),
    'D: the HTTP API exposes no retired svc:status / svc:install route');
  const app = fs.readFileSync(path.join(electronDir, 'renderer', 'app.js'), 'utf8');
  ok(!app.includes('window.ember.serviceStatus') && !app.includes('installService'),
    'D: the renderer no longer calls the retired service bridges');
  const html = fs.readFileSync(path.join(electronDir, 'renderer', 'index.html'), 'utf8');
  ok(!html.includes('svcinstall'), 'D: the service bar\'s Install button is gone (the note/error bar itself stays)');
}

function sectionScanRound2() {
  console.log('F. SCAN 2050 round 2 — R2-01 / R2-02 renderer pins');
  const appSrc = fs.readFileSync(path.join(electronDir, 'renderer', 'app.js'), 'utf8');
  const ctrlSrc = fs.readFileSync(path.join(electronDir, 'renderer', 'controllers.js'), 'utf8');
  /* BUILD 2062 FIX (B-1): R2-01's substance is retired by design —
   * the host tun.start contract DOES carry an MTU field now (the
   * 9000 default became 1400, and the Settings row is a working
   * control). The lock pins the new truth instead of the dead
   * disabled-reason: the contract carries mtu end to end. */
  const tunMgr = fs.readFileSync(path.join(electronDir, 'host', 'tun-manager.js'), 'utf8');
  ok(!appSrc.includes('the host tun.start contract carries no MTU field')
    && /mtu/.test(tunMgr) && ctrlSrc.includes('mtu: (opts && Number.isInteger(opts.mtu))')
    && appSrc.includes('Automatic (1400)'),
    'F: R2-01 — superseded by B-1: tun.start carries MTU (bridge -mtu + controllers forward + Settings row cycles Automatic (1400))');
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

/* ---------- G. TIER-(B) FIX 5: construction-faithful breadcrumb wiring ----------
 * Run 11 (leg iii): the packaged host died at the first
 * lantern.call (+88 ms, 0x80000003) and fix 4's breadcrumbs
 * NEVER reached service.log. Prime suspect: production wiring
 * passes the manager a different logger than the suite's.
 * This section constructs the router EXACTLY as main.js does —
 *   hostLog = new HostLog({})            (here: a real file)
 *   hostBoundary = createBoundary(hostLog)
 *   lanternManager = new LanternManager({ corePaths, log: hostLog, procManager })
 *   svcRouter = createSvcRouter({ corePaths, boundary: hostBoundary,
 *     managers: { tun, lantern: lanternManager } })
 * — with only the ENVIRONMENT seams substituted (platform/koffi:
 * the fake-koffi win32 surface instead of the runner's real
 * koffi; dialPipe/transportFactory: fake pipe/transport seams,
 * as the task specifies) and drives lantern.start + lantern.call
 * through the router. The authenticate path is the PRODUCT
 * default (createWin32Authenticator over the fake). Every
 * breadcrumb must land in the real HostLog FILE, read back
 * synchronously — the writeSync discipline a native abort
 * relies on. */
async function sectionProductionWiring() {
  console.log('G. tier-(b) fix 5 — the packaged host\'s exact construction, breadcrumbs to the HostLog file');
  const { HostLog } = require(path.join(electronDir, 'host', 'host-log'));
  const { createBoundary } = require(path.join(electronDir, 'host', 'manager-boundary'));
  const { LanternManager } = require(path.join(electronDir, 'host', 'lantern-manager'));
  const { createFakeKoffi } = require(path.join(__dirname, 'fake-koffi.cjs'));
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes('const lanternManager = new LanternManager({ corePaths, log: hostLog, procManager });'),
    'G: main.js constructs the manager with log: hostLog verbatim (the construction mirrored below)');
  const root = fakeRoot();
  const corePaths = createCorePaths(root);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-int2050-g-'));
  const filePath = path.join(dir, 'service.log');
  const hostLog = new HostLog({ filePath, stderr: { write: () => {} } });
  const hostBoundary = createBoundary(hostLog);
  const procState = { name: 'lanternd', running: false, pid: 0, exitCode: -1, exited: true };
  const procManager = {
    async start(spec) { procState.running = true; procState.pid = 4242; procState.exited = false; return { ...procState }; },
    async stop() { procState.running = false; procState.exited = true; return { ...procState }; },
    state() { return { ...procState }; },
  };
  const fake = createFakeKoffi();
  fake.__fake.state.pipeImage = corePaths.path('lanternd');
  const lanternManager = new LanternManager({ corePaths, log: hostLog, procManager,
    platform: 'win32', koffi: fake,
    dialPipe: async () => ({ destroy() {} }),
    transportFactory: { async send() { return { status: 200, body: Buffer.from('"connected"') }; } } });
  ok(lanternManager.log === hostLog,
    'G: the manager holds the very HostLog instance main.js passes (no renderer-bound, namespaced or no-op logger)');
  const stub = { start: async () => ({}), stop: async () => ({}), state: () => ({}),
    register: async () => ({}), profile: () => ({}) };
  const call = createSvcRouter({ corePaths, boundary: hostBoundary,
    managers: { tun: stub, lantern: lanternManager } });
  await call('lantern.start', { exe: corePaths.path('lanternd'), args: ['run'] });
  const r = await call('lantern.call', { method: 'GET', path: '/vpn/status' });
  ok(r && r.status === 200 && r.body === 'connected',
    'G: lantern.call through the main-shaped router returns the daemon answer', JSON.stringify(r));
  const text = fs.readFileSync(filePath, 'utf8');
  const authSteps = ['lantern-auth: create-file begin', 'lantern-auth: server-pid ok',
    'lantern-auth: query-image ok', 'lantern-auth: authenticated'];
  const authIdx = authSteps.map((s) => text.indexOf(s));
  ok(authIdx.every((i) => i >= 0),
    'G: fix-4 authenticate breadcrumbs LAND in the HostLog file under the production construction (wiring is sound)',
    JSON.stringify(authIdx));
  const earlySteps = ['lantern-call: begin GET /vpn/status', 'lantern-transport: get-transport begin',
    'lantern-transport: pipe-connect begin', 'lantern-transport: pipe-connect ok',
    'lantern-auth: load begin', 'lantern-auth: create-file begin'];
  const earlyIdx = earlySteps.map((s) => text.indexOf(s));
  ok(earlyIdx.every((i) => i >= 0) && earlyIdx.every((v, i) => i === 0 || v > earlyIdx[i - 1]),
    'G: fix-5 EARLY breadcrumbs (call entry → get-transport → readiness pipe-connect → koffi load) land in the HostLog file, in order, before the authenticate steps',
    JSON.stringify(earlyIdx));
  hostLog.close();
  fs.rmSync(dir, { recursive: true, force: true });
  ok(fake.__fake.faults.length === 0, 'G: zero native faults recorded by the fake', fake.__fake.faults.join(' | '));
}

(async () => {
  await sectionRouting();
  await sectionUr();
  sectionConverge();
  sectionMainPins();
  sectionScanRound2();
  await sectionProductionWiring();
  console.log('integration2050: ' + checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
