'use strict';
/* BUILD 2054 tier-(b) leg (xvi): the Mozilla acceptance flow
 * against the REAL shipped core + the REAL TUN machinery.
 *
 * REWRITTEN BUILD 2059 Phase 2 for the HTTP API (the old leg
 * bridged the retired pipe: window.ember.httpLocal as a
 * faithful re-implementation of main.js's net:httpLocal, a
 * svcCall that answered proc.state/tun.state from the leg's
 * own directly-spawned core handle, and a directly-constructed
 * TunManager/ProcManager for Part B). The transport is now
 * the REAL host: the leg assembles createHttpApi with the REAL
 * managers and the REAL main.js handlers (loadMainBlocks/
 * loadMainHandlers — the http-api-contract-suite.cjs assembly,
 * pointed at the shipped install root), and the REAL
 * renderer/controllers.js drives the REAL MozillaController
 * over fetch() to that host. Nothing in the payload path is
 * re-implemented or faked:
 *   - the core is prepared + spawned through the host itself
 *     (POST /api/mozilla/prepare-data, then POST /api/proc/
 *     start with the production args ['-app','-data-dir',
 *     <dataDir>]), so proc.state is truthful;
 *   - every dashboard call travels renderer apiFetch → POST
 *     /api/mozilla/dashboard[/-stream] → the real
 *     mozillaDashboard[Stream] from main.js. The ONE added
 *     layer is a recording wrapper around those two deps: it
 *     records {method, path, body, status} and delegates to
 *     the REAL function — instrumentation for the A2 exchange
 *     assertion, never a stub of the payload;
 *   - Part B drives the REAL host TunManager through the HTTP
 *     routes (POST /api/tun/start, GET /api/tun/state, POST
 *     /api/tun/stop). The exemption discriminator is preserved
 *     by the manager's own rule (tun-manager: the app-exe
 *     exemption applies only to the 'mozilla' session name) —
 *     the old leg's second, exemption-less TunManager instance
 *     was redundant for it: an 'xray' session through the same
 *     manager is unexempt by name, so both Part B sessions run
 *     through the one real host manager.
 *
 * Part A (real core, fabricated account — the CI-provable
 * surface). The leg seeds the (xiv)-style fabricated store
 * before booting the core: startEngine REFUSES to run with
 * no account (engine.go errNoAccounts — "Add an account in
 * the dashboard to start the proxy"), so a sessionless core
 * never serves the proof fields at all. The fabricated
 * credentials are fixtures, not a login: no Guardian session
 * can result, which is exactly what A3 relies on.
 *   A1 GET /api/status on the shipped firefox-vpn-core.exe
 *      carries the F2 proof fields (traffic up/down +
 *      direct_*, pass.accepting, proxy.upstream) — the shell's
 *      traffic proof reads the REAL StatusView shape, not a
 *      stub's idea of it.
 *   A2 the shell's real MozillaController.pingLocations(['DE'])
 *      reaches the real ping handler: the recorded exchange is
 *      POST /api/locations/ping with {codes:['DE']}, answered
 *      by the handler itself (never 404/415/transport) — with
 *      no account the core's own refusal is the proof.
 *   A3 the shell's real mozillaTrafficProof driven against the
 *      real core's /api/status + a real fetch through the real
 *      core proxy (127.0.0.1:10810) must FAIL honestly (the
 *      fabricated account yields no Guardian session ⇒ no
 *      proof) — a resolve here would be
 *      Connected-without-a-session, the 2053 defect class.
 *      (The positive verdict needs a live Guardian pass and is
 *      provable only on the owner's PC — UNTESTED here by
 *      design; the positive path is locked at tier-a against
 *      the stub core.)
 *
 * Part B (F3, real TUN + real FirefoxVPNTun service):
 *   the REAL host TunManager starts a mozilla bridge session
 *   with appExeName = this process's own exe (node.exe). With
 *   the exemption live, a TCP connect from THIS process to a
 *   public anycast address goes DIRECT (connects). A second
 *   session WITHOUT the exemption captures the same connect
 *   into the sessionless core proxy, where it must NOT
 *   complete. The pair is the routing-path proof for the
 *   sign-in view bypass (the view itself is an Electron
 *   surface; its live load is UNTESTED off the owner's PC).
 *   An HTTPS fetch of the real FxA host during the exempt
 *   session is logged as an observation, not gated (runner
 *   egress to Mozilla is not part of the contract).
 *
 * RESTORED 2026-12-10 (CI run 48465461427): Phase 3 deleted
 * this file but never updated harness2050-tierb.ps1, so TierB
 * died on the missing module. Restored verbatim — every
 * dependency re-verified against the rebased tree: the
 * StatusView proof fields (traffic up/down + direct_*,
 * proxy.upstream/wake_error, pass.accepting, connect_failure,
 * state code), the no-token POST /api/power → SetOn path
 * (dashboard_api.go handlePower), the core proxy listen
 * 127.0.0.1:10810, the tun-manager app-exe exemption scoped
 * to the 'mozilla' session only, ember-tun-bridge.exe staged
 * by the build, and the FirefoxVPNTun service. What it
 * uniquely proves: Part A (real-core StatusView/ping/
 * honest traffic-proof failure — T21 is core-direct, the
 * repair2059-mozilla-acceptance stubs are fixture-level)
 * and Part B, the F3 routing discriminator on the real TUN.
 * Runner-only (win32, elevated, post-install). Exit 0 = proof. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const net = require('net');

const installRoot = process.argv[2];
if (!installRoot) { console.error('usage: harness2054-mozilla-leg.cjs <installRoot>'); process.exit(2); }
const coreExe = path.join(installRoot, 'core', 'firefox-vpn-core.exe');
if (!fs.existsSync(coreExe)) { console.error('2054 leg: shipped core not found at ' + coreExe); process.exit(1); }

let fails = 0;
const ok = (cond, name, extra) => {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let dataDir = '';
const apiBase = 'http://127.0.0.1:10820';
function localToken() {
  try { return fs.readFileSync(path.join(dataDir, 'local-api.token'), 'utf8').trim() || null; }
  catch { return null; }
}
/* Raw HTTP to the core — the leg's transport for the core-side
 * legs (readiness, A1 power/status/wake). The core's own API,
 * not the host's. */
function rawRequest(method, p, body, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    const url = new URL(apiBase + p);
    const headers = {};
    const t = o.omitToken ? null : localToken(); if (t) headers['x-local-token'] = t;
    let payload = null;
    if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const req = http.request({
      hostname: url.hostname, port: url.port, path: url.pathname + url.search,
      method, headers, timeout: o.timeoutMs || 10000,
    }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* non-JSON */ }
        resolve({ status: res.statusCode, json, text: json === null ? text.slice(0, 500) : '' });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ status: 0, error: String(e.message || e), json: null, text: '' }));
    if (payload) req.write(payload);
    req.end();
  });
}
/* A real fetch THROUGH the core's proxy listener (absolute-form
 * HTTP, the listener's HTTP face): resolves only on a carried
 * 200 response. */
function fetchThroughCoreProxy() {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: 10810, method: 'GET',
      path: 'http://speed.cloudflare.com/__down?bytes=1000', timeout: 8000,
    }, (res) => {
      let n = 0;
      res.on('data', (d) => { n += d.length; });
      res.on('end', () => (res.statusCode === 200 && n > 0)
        ? resolve({ ok: true, bytes: n })
        : reject(new Error('proxy answered HTTP ' + res.statusCode)));
    });
    req.on('timeout', () => { req.destroy(new Error('proxy fetch timed out')); });
    req.on('error', (e) => reject(e));
    req.end();
  });
}
function tcpConnect(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    let done = false;
    const fin = (v) => { if (!done) { done = true; try { s.destroy(); } catch {} resolve(v); } };
    s.setTimeout(timeoutMs, () => fin(false));
    s.on('connect', () => fin(true));
    s.on('error', () => fin(false));
  });
}

/* The fabricated minimal account store, in the core's own
 * shapes — the same fabrication leg (xiv) proved the shipped
 * core accepts (account.json status 'ready' is usable per
 * accounts.Manager.usableLocked, so startEngine's Candidate
 * check passes and the engine starts). */
function writeSeedStore(dir) {
  const id = 'a1b2c3d4e5f6';
  const accDir = path.join(dir, 'accounts', id);
  fs.mkdirSync(accDir, { recursive: true });
  fs.writeFileSync(path.join(accDir, 'account.json'), JSON.stringify({
    id, email: 'leg-seed@example.com', added_at: '2026-11-15T10:00:00Z', status: 'ready',
  }, null, 2) + '\n');
  fs.writeFileSync(path.join(accDir, 'credentials.json'), JSON.stringify({
    access_token: 'leg-fixture-access-token',
    refresh_token: 'leg-fixture-refresh-token',
    scope: 'https://identity.mozilla.com/apps/vpn',
    obtained_at: '2026-11-15T10:00:00Z',
    expires_in: 86400,
    }, null, 2) + '\n');
}

/* ---------- the real host (same assembly as the 2052 leg) ---------- */
const ROOT = path.join(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const { createHttpApi } = require(path.join(ROOT, 'host', 'http-api'));
const { HostLog, readServiceLogTail } = require(path.join(ROOT, 'host', 'host-log'));
const { createCorePaths } = require(path.join(ROOT, 'host', 'core-paths'));
const { createJobBackend } = require(path.join(ROOT, 'host', 'job-object'));
const { createReaper } = require(path.join(ROOT, 'host', 'reap'));
const { createBoundary } = require(path.join(ROOT, 'host', 'manager-boundary'));
const { ProcManager } = require(path.join(ROOT, 'host', 'proc-manager'));
const { TunManager } = require(path.join(ROOT, 'host', 'tun-manager'));
const { createWinService } = require(path.join(ROOT, 'host', 'win-service'));
const { LanternManager, isLanternDataPath } = require(path.join(ROOT, 'host', 'lantern-manager'));
const { MozillaTailGate, attachMozillaTailer, captureMozillaOffset,
  mozillaLogDir, mozillaDataDirFromArgs } = require(path.join(ROOT, 'host', 'mozilla-tailer'));
const { createSvcRouter, withExeKey } = require(path.join(ROOT, 'host', 'integration'));
const { createKillswitchRun, killswitchExePath } = require(path.join(ROOT, 'host', 'killswitch-helper'));
const { loadMainBlocks, loadMainHandlers } = require('./main-blocks.cjs');

/* Dashboard exchange record — the leg's ONLY added layer (see
 * the 2052 leg header): a wrapper around the REAL
 * mozillaDashboard[Stream] deps, recording {method, path,
 * body, status} and delegating. */
const exchanges = [];
let B = null;
function recordDashboard(body, result) {
  exchanges.push({
    method: String((body && body.method) || '').toUpperCase(),
    path: String((body && body.path) || ''),
    body: body && body.body !== undefined ? body.body : undefined,
    status: result && typeof result.status === 'number' ? result.status : 0,
  });
  return result;
}
async function mozillaDashboardRecorded(body) {
  return recordDashboard(body, await B.mozillaDashboard(body));
}
async function mozillaDashboardStreamRecorded(body, onLine) {
  const result = await B.mozillaDashboardStream(body, onLine);
  recordDashboard(body, result && result.streamed ? { status: 200 } : result);
  return result;
}

let httpApi = null;
let BASE = '';
let TOKEN = '';
let procManager = null;
const realFetch = global.fetch;
function installFetchWrapper() {
  global.fetch = async (url, init) => {
    let u = String(url);
    if (u.startsWith('/')) u = BASE + u;
    const headers = Object.assign({}, (init && init.headers) || {});
    if (!headers.Origin && !headers.origin) headers.Origin = BASE;
    return realFetch(u, Object.assign({}, init, { headers }));
  };
}
async function api(method, p, body) {
  const headers = { 'x-ember-api-token': TOKEN };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const init = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await global.fetch(BASE + p, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!json || json.ok !== true) throw new Error('host ' + method + ' ' + p + ' refused: ' + (json && json.error ? json.error : 'HTTP ' + res.status));
  return json.result;
}

async function buildHost() {
  const gate = require(path.join(ROOT, 'signin-view-gate.cjs'));
  const appStub = {
    getPath: (name) => (name === 'userData' ? dataDir : os.tmpdir()),
    getVersion: () => '2.2.0-test',
    isPackaged: false,
    setLoginItemSettings: () => {},
    setPath: () => {},
  };
  const dialogStub = {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true }),
  };
  const safeStorageStub = {
    encryptString: () => { throw new Error('leg safeStorage not wired'); },
    decryptString: () => { throw new Error('leg safeStorage not wired'); },
  };
  const sessionStub = {
    fromPartition: () => ({
      clearStorageData: async () => true,
      setProxy: async () => {},
      fetch: async () => { throw new Error('leg session.fetch not wired'); },
    }),
  };
  const shellStub = { openExternal: async () => true };
  const globalShortcutStub = { register: () => true, unregister: () => {}, unregisterAll: () => {} };
  class NeverBrowserWindow { constructor() { throw new Error('leg BrowserWindow must not be constructed'); } }
  const hostLog = new HostLog({ filePath: path.join(dataDir, 'host.log'), stderr: { write: () => {} } });
  B = loadMainBlocks(MAIN_SRC, {
    app: appStub,
    BrowserWindow: NeverBrowserWindow,
    session: sessionStub,
    hostLog: { log: () => {} },
    fetch: realFetch, net, fs, path,
    isMozillaSignInUrl: gate.isMozillaSignInUrl,
    mozillaSignInSuccessResult: gate.mozillaSignInSuccessResult,
    emitSvcEvent: () => {}, win: null,
  });
  const H = loadMainHandlers(MAIN_SRC, {
    app: appStub, dialog: dialogStub, safeStorage: safeStorageStub, session: sessionStub,
    shell: shellStub, globalShortcut: globalShortcutStub, fetch: realFetch, net, fs, path,
    https: require('https'), emitSvcEvent: () => {}, refreshTray: () => {}, win: null,
    SHOOT: false, mozillaDashboardPort: B.mozillaDashboardPort,
  });
  const hostBoundary = createBoundary(hostLog);
  const corePaths = createCorePaths(installRoot);
  const jobBackend = createJobBackend({ log: hostLog });
  const mozillaGate = new MozillaTailGate({});
  procManager = new ProcManager({
    corePaths, log: hostLog, boundary: hostBoundary, job: jobBackend,
    reaper: createReaper({ log: hostLog }), emit: mozillaGate.wrapEmit(() => {}),
    skipSpawnDir: isLanternDataPath,
  });
  /* Part B needs appExeName = this process's own exe (the F3
   * exemption under test); on Windows CI that is node.exe.
   * BUILD 2059 Phase 4 fix round (run 48486618392): this leg
   * spawns the REAL bridge through its own TunManager, so —
   * like the (iv) leg — it must mirror the production host
   * and wire the REAL win-service seam (main.js). Without it
   * the manager skips the on-demand start and the bridge's
   * ensureService meets the service STOPPED (leg (iv)'s own
   * tun.stop() stops it again per D-02, after converge step 4
   * already stopped it once) — hello fails ErrNoService and
   * both Part B sessions die before UP. With the seam the
   * manager starts the stopped service on demand and stops it
   * again at tun.stop(), leaving the runner STOPPED (D-02). */
  const tunManager = new TunManager({ proc: procManager, log: hostLog, emit: () => {}, appExeName: path.basename(process.execPath), tunService: createWinService({ log: hostLog }) });
  const lanternManager = new LanternManager({ corePaths, log: hostLog, procManager });
  async function mozillaStart(p) {
    const dataDirArg = mozillaDataDirFromArgs(p.args);
    let logDir = null, off = 0;
    if (dataDirArg) { logDir = mozillaLogDir(dataDirArg); off = captureMozillaOffset(logDir, () => new Date()); }
    const st = await procManager.start(withExeKey(p, corePaths));
    if (logDir) {
      const rec = procManager.procs.get(String(p.name));
      const tailer = attachMozillaTailer({ logDir, primeOffset: off, log: hostLog,
        emitLine: (stream, line) => { if (rec) procManager.handleLine(rec, stream, line); } });
      mozillaGate.attach(tailer);
    }
    return st;
  }
  const procCall = hostBoundary.entry('proc-manager', 'svc:call', async (method, params) => {
    const p = params || {};
    switch (method) {
      case 'proc.start': return p.name === 'mozilla' ? mozillaStart(p) : procManager.start(withExeKey(p, corePaths));
      case 'proc.stop': return procManager.stop(p.name);
      case 'proc.state': return procManager.state(p.name);
      case 'proc.states': return procManager.states();
      case 'proc.write': await procManager.write(p.name, p.line); return null;
      case 'proc.close-stdin': await procManager.closeStdin(p.name); return null;
      default: throw new Error('unknown proc method ' + String(method));
    }
  });
  const svcRouter = createSvcRouter({
    corePaths, boundary: hostBoundary,
    managers: { tun: tunManager, lantern: lanternManager },
    killswitchRun: createKillswitchRun({ exePath: killswitchExePath(corePaths) }),
  });
  async function hostCall(method, params) {
    if (typeof method === 'string' && method.startsWith('proc.')) return procCall(method, params);
    if (method === 'shell.log') { hostLog.shell(params && params.line); return { logged: true }; }
    if (method === 'shell.logTail') return readServiceLogTail(hostLog.filePath);
    return svcRouter(method, params);
  }
  httpApi = createHttpApi({
    log: hostLog, rendererDir: path.join(ROOT, 'renderer'),
    portFilePath: path.join(dataDir, 'ember2059-api.json'),
    hostCall, tcpPing: H.tcpPingProbe, fetchText: H.fetchTextNet,
    mozillaDashboard: mozillaDashboardRecorded, mozillaDashboardStream: mozillaDashboardStreamRecorded,
    mozillaValidate: B.httpLocalValidate, speedTest: H.speedTestNet, dnsProbe: H.dnsProbeNet,
    saveTextFile: H.saveTextFile, saveDailyReport: H.saveDailyReport,
    applyShortcutRoute: H.applyShortcutRoute, storeGet: H.storeGet, storeSet: H.storeSet,
    secretGet: H.secretGet, secretSet: H.secretSet, secretHas: H.secretHas, secretDelete: H.secretDelete,
    checkUpdates: H.checkUpdates, shellOpen: H.shellOpen, meta: H.appMeta, setProtection: H.setProtection,
    backupExport: H.backupExport, backupImport: H.backupImport, writeEngineConfig: H.writeEngineConfig,
    prepareMozillaData: B.prepareMozillaData, mozillaRecordedListen: B.mozillaRecordedListen,
    mozillaAdoptRecordedListen: B.mozillaAdoptRecordedListen, mozillaCurrentBase: B.mozillaApiBase,
    mozillaClearSignInStorage: B.mozillaClearSignInStorage, prepareLanternData: B.prepareLanternData,
    startSignInView: B.startMozillaSignInView, closeSignInViewById: B.closeMozillaSignInViewById,
    currentSignInViewId: B.mozillaSignInViewId, waitSignInResult: B.waitMozillaSignInResult,
    windowMinimize: H.windowMinimize, windowMaximizeToggle: H.windowMaximizeToggle,
    windowClose: H.windowClose, windowIsMaximized: H.windowIsMaximized,
    windowStateSnapshot: () => null,
  });
  const started = await httpApi.start();
  BASE = 'http://127.0.0.1:' + started.port;
  const indexRes = await realFetch(BASE + '/');
  const indexText = await indexRes.text();
  const m = /window\.__EMBER_API_TOKEN__\s*=\s*"([0-9a-f]+)"/.exec(indexText);
  if (!m) throw new Error('leg boot: index.html carries no injected token');
  TOKEN = m[1];
}

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2054-moz-'));
  writeSeedStore(dataDir);
  try {
    await buildHost();
    installFetchWrapper();
    /* The core comes up the production way: prepare-data writes
     * the config listen, then proc.start with the production
     * args (the controller's ensureCoreRunning does the same
     * two calls; the leg issues them directly because Part A
     * drives the core before the controller is evaluated). */
    const prep = await api('POST', '/api/mozilla/prepare-data', {});
    ok(prep && prep.ok, 'prepare-data answers ok', JSON.stringify(prep).slice(0, 200));
    const coreStart = await api('POST', '/api/proc/start', {
      name: 'mozilla', exe: coreExe, args: ['-app', '-data-dir', dataDir],
      stdin: true, workDir: path.join(installRoot, 'core'),
    });
    ok(coreStart && coreStart.ok !== false, 'proc.start mozilla answers', JSON.stringify(coreStart).slice(0, 200));
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      await sleep(1000);
      if (!localToken()) continue;
      const r = await rawRequest('GET', '/api/status', undefined, {});
      if (r.status === 200) up = true;
    }
    ok(up, 'A0: shipped core local API up', 'host log tail: ' + (() => { try { return fs.readFileSync(path.join(dataDir, 'host.log'), 'utf8').slice(-400); } catch { return '(no host log)'; } })());
    if (!up) throw new Error('core API never came up');

    /* ---- A1: the real StatusView carries the proof fields ---- */
    /* The traffic/pass/proxy fields are engine-gated omitempty
     * pointers (dashboard_api.go StatusView): they exist only
     * while the proxy engine runs. A fresh core is OFF until
     * powered (daemon.go superviseEngine/isOff), and the engine
     * itself refuses to start with no account (errNoAccounts —
     * hence the seeded store above). Power it on the dashboard
     * way — POST /api/power WITHOUT the local token takes the
     * SetOn path ("on for good", handlePower) — then poll until
     * the engine is up and the fields are served. (CI runs
     * 47015483761 + 47019922586 failed A1 on the two halves of
     * this: first a still-off core, then a coreless account.) */
    const pw = await rawRequest('POST', '/api/power', { on: true }, { omitToken: true });
    ok(pw.status === 200, 'A1: POST /api/power (dashboard SetOn path) accepted', 'status=' + pw.status);
    let j = {};
    for (let i = 0; i < 30; i++) {
      const st = await rawRequest('GET', '/api/status', undefined, {});
      j = st.json || {};
      if (j.traffic && j.proxy) break;
      await sleep(1000);
    }
    ok(!!j.traffic && typeof j.traffic.up === 'number' && typeof j.traffic.down === 'number' &&
       typeof j.traffic.direct_up === 'number' && typeof j.traffic.direct_down === 'number',
      'A1: real /api/status traffic carries up/down + direct_up/direct_down (the routed-byte counters)',
      JSON.stringify(j.traffic || null));
    ok(!!j.proxy && 'upstream' in j.proxy,
      'A1: real /api/status proxy carries upstream (the session evidence)',
      'proxy=' + JSON.stringify(j.proxy || null).slice(0, 160));
    /* pass is served only once a controller exists, and a
     * controller is installed only by a SUCCESSFUL establish
     * (engine.go runController) — a fabricated account can
     * never establish, so on this core pass stays absent BY
     * DESIGN and the failure evidence must instead be NAMED
     * on proxy.wake_error after a wake attempt (sleep.go wake
     * records idle.wakeErr; dashboard_api.go serves it). Drive
     * real wakes — a fetch through the real proxy listener AND
     * the ping handler (the documented wake path, ping.go) —
     * without awaiting them, then poll for the naming. The
     * poll must outlast a slow pass fetch: AcquirePass runs
     * under PassRenewTimeout = 2 min (renewal.go), so 45 s was
     * too short (CI runs 47028284626 + 47037123754). */
    const stimuli = [];
    stimuli.push(fetchThroughCoreProxy().then(() => 'fetch resolved').catch((e) => 'fetch: ' + (e && e.message)));
    stimuli.push(rawRequest('POST', '/api/locations/ping', { codes: ['DE'] }, { timeoutMs: 170000 })
      .then((r) => 'ping HTTP ' + r.status).catch((e) => 'ping: ' + (e && e.message)));
    /* The naming may land on ANY of the core's verdict fields.
     * Run 47041139348 showed the real sequence end-to-end: the
     * wake's pass fetch used the fabricated refresh token
     * against the real FxA, the account was marked
     * reauth_required, the supervisor stopped the engine
     * (wake's ErrNoUsableAccount path) — and the status then
     * named it in state: code "no_usable_account", message
     * "No usable account: 1 reauth_required". The fetch itself
     * was answered HTTP 502 by the proxy. So accept the first
     * of: pass.accepting, proxy.wake_error, connect_failure,
     * or a state code/message naming the failure. */
    let named = null, lastPayload = null;
    for (let i = 0; i < 150 && !named; i++) {
      const st2 = await rawRequest('GET', '/api/status', undefined, {});
      const j2 = st2.json || {};
      lastPayload = j2;
      if (j2.pass && typeof j2.pass.accepting === 'boolean') named = 'pass.accepting=' + j2.pass.accepting;
      else if (j2.proxy && typeof j2.proxy.wake_error === 'string' && j2.proxy.wake_error) named = 'proxy.wake_error=' + j2.proxy.wake_error.slice(0, 120);
      else if (typeof j2.connect_failure === 'string' && j2.connect_failure) named = 'connect_failure=' + j2.connect_failure.slice(0, 120);
      else if (j2.state && (j2.state.code === 'no_usable_account' || j2.state.code === 'no_accounts') && j2.state.message) named = 'state: ' + j2.state.code + ' — ' + j2.state.message.slice(0, 120);
      else await sleep(1000);
    }
    const stim = await Promise.race([Promise.all(stimuli), sleep(5000).then(() => ['(still in flight)'])]);
    console.log('  [A1] wake stimuli: ' + stim.join(' | '));
    ok(!!named,
      'A1: after real wake attempts the status NAMES the session state (pass.accepting / proxy.wake_error / connect_failure / state code — the F2 verdict fields)',
      'last status=' + JSON.stringify(lastPayload).slice(0, 400));
    if (named) console.log('  [A1] session evidence observed: ' + named);

    /* ---- load the shell's real controllers over the real host ---- */
    global.window = {
      __appRoot: installRoot,
      __emberSettings: { mozillaBootstrap: 'off' },
      __EMBER_API_TOKEN__: TOKEN,
      addEventListener: () => {},
      setTimeout, clearTimeout,
    };
    global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
    global.window.dispatchEvent = () => {};
    global.location = { protocol: 'http:', host: new URL(BASE).host, hostname: '127.0.0.1' };
    eval(fs.readFileSync(path.join(ROOT, 'renderer', 'profiles.js'), 'utf8').replace(/\r\n/g, '\n'));
    eval(fs.readFileSync(path.join(ROOT, 'renderer', 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
    const moz = global.window.EmberControllers.controllers.mozilla;
    ok(!!moz && typeof moz.pingLocations === 'function' && typeof moz.mozillaTrafficProof === 'function',
      'A0: shell MozillaController loaded (ping + traffic proof present)');

    /* ---- A2: ping against the real handler ----
     * BUILD 2059 (Phase 3) fix — CI run 48469127216: the
     * first ok failed NOT on the 409 (409 passes the
     * status check, and the second ok passed) but on the
     * whole-body equality: the leg, restored verbatim
     * from the pre-rebase tree (801437d), expected the
     * pre-rebase body {codes:['DE']} only, while the
     * rebased controller sends the Phase 3 upstream
     * contract {codes, fresh:true, stream:true}
     * (controllers.js pingLocations; upstream arman
     * core_api.dart:466 jsonEncode({'codes': codes,
     * 'fresh': fresh, 'stream': true})). The body check
     * is now per-field against that contract — codes
     * exact, fresh + stream true — never whole-body
     * equality against a stale shape.
     * The 409 itself is the handler's DOCUMENTED honest
     * refusal for a fabricated account: handleLocationPing
     * (dashboard_api.go) answers "a failure before
     * anything is written is HTTP 409 naming the pass
     * state, in either mode", and with a fabricated
     * account no pass can ever be acquired — the wake /
     * offPass refresh sends the fabricated refresh token
     * to the real FxA, which answers HTTP 400 errno 107
     * ("Invalid parameter in request body", validation
     * keys [""]: the token VALUE is not a real token;
     * the request itself is well-formed — fxa.go
     * fxaRefreshToken sends client_id, grant_type,
     * refresh_token, scope; errno 107 is explicitly NOT
     * ErrReauthRequired, fxa.go Is()). Linux repro on
     * the real core (go1.27.4 build of this tree,
     * fabricated seed as written by writeSeedStore):
     * POST {codes:[DE], fresh:true, stream:true} AND
     * the batch {codes:[DE], fresh:true} both answer
     * HTTP 409 naming the pass state ("no usable pass:
     * refresh request: ..."); the CI text differs only
     * because CI reaches the real FxA (400/107) while
     * this sandbox's egress TLS-intercepts it. So the
     * second ok now pins status 409 — the handler's own
     * refusal — instead of any >= 400. */
    exchanges.length = 0;
    let pingErr = null, pingRes = null;
    try { pingRes = await moz.pingLocations(['DE']); } catch (e) { pingErr = e; }
    const pingEx = exchanges.find((x) => x.path === '/api/locations/ping');
    ok(!!pingEx && pingEx.method === 'POST' && pingEx.body && JSON.stringify(pingEx.body.codes) === JSON.stringify(['DE']) &&
       pingEx.body.fresh === true && pingEx.body.stream === true &&
       pingEx.status !== 404 && pingEx.status !== 415 && pingEx.status !== 0,
      'A2: shell pingLocations reaches the REAL ping handler (POST {codes:[DE], fresh:true, stream:true}, handler-answered)',
      JSON.stringify(pingEx || null) + ' err=' + (pingErr && pingErr.message));
    ok(!pingRes && !!pingErr && pingErr.status === 409 && /^Mozilla core dashboard: /.test(pingErr.message || ''),
      'A2: with only a fabricated account the ping outcome is the core\'s own 409 refusal naming the pass state (handler contract: a pre-stream pass failure is HTTP 409) — never silence or a fake result',
      'res=' + JSON.stringify(pingRes) + ' err=' + (pingErr && (pingErr.status + ' ' + pingErr.message)));

    /* ---- A3: the verdict against the real core ---- */
    let proofErr = null, proofRes = null;
    try {
      proofRes = await moz.mozillaTrafficProof({ windowMs: 10000, pollMs: 500, fetchProof: fetchThroughCoreProxy });
    } catch (e) { proofErr = e; }
    ok(!proofRes && !!proofErr && /Mozilla (core reports|did not prove)/.test(proofErr.message),
      'A3: fabricated account on the real core ⇒ no Guardian session ⇒ the traffic proof FAILS honestly (no session can be stamped)',
      'res=' + JSON.stringify(proofRes) + ' err=' + (proofErr && proofErr.message));

    /* ---- Part B: the F3 routing discriminator on the real TUN ---- */
    const bridgeExe = path.join(installRoot, 'core', 'ember-tun-bridge.exe');
    async function tunState() {
      const r = await api('GET', '/api/tun/state');
      return r || null;
    }
    await api('POST', '/api/tun/start', { name: 'mozilla', exe: bridgeExe, socksPort: 10810, skip: ['firefox-vpn-core.exe'] });
    let tunUp = false;
    for (let i = 0; i < 60 && !tunUp; i++) { await sleep(1000); const s = await tunState().catch(() => null); tunUp = !!(s && String(s.state).toLowerCase() === 'up'); }
    ok(tunUp, 'B0: mozilla TUN session UP via the real bridge + FirefoxVPNTun service');
    if (tunUp) {
      const direct = (await tcpConnect('1.1.1.1', 443, 8000)) || (await tcpConnect('8.8.8.8', 443, 8000));
      ok(direct, 'B1: with the app-exe exemption live, THIS process\'s outbound TCP goes DIRECT (the sign-in view\'s path)');
      try {
        const fx = await new Promise((resolve) => {
          const rq = https.get('https://accounts.firefox.com/', { timeout: 10000 }, (res) => { res.resume(); resolve('HTTP ' + res.statusCode); });
          rq.on('timeout', () => { rq.destroy(); resolve('timeout'); });
          rq.on('error', (e) => resolve('error: ' + (e && e.code || e)));
        });
        console.log('  [obs] FxA host fetch during the exempt session -> ' + fx + ' (observation only, not gated)');
      } catch (e) { console.log('  [obs] FxA fetch threw: ' + (e && e.message)); }
    }
    await api('POST', '/api/tun/stop', {}).catch(() => {});
    await sleep(1500);

    /* The control session has no exemption by NAME (the manager
     * exempts only 'mozilla' sessions) — the same host manager,
     * driven through the same HTTP routes. */
    await api('POST', '/api/tun/start', { name: 'xray', exe: bridgeExe, socksPort: 10810, skip: ['firefox-vpn-core.exe'] });
    let tunUp2 = false;
    for (let i = 0; i < 60 && !tunUp2; i++) { await sleep(1000); const s = await tunState().catch(() => null); tunUp2 = !!(s && String(s.state).toLowerCase() === 'up'); }
    ok(tunUp2, 'B0: control TUN session (no app exemption) UP');
    if (tunUp2) {
      const captured1 = await tcpConnect('1.1.1.1', 443, 8000);
      const captured2 = captured1 ? true : await tcpConnect('8.8.8.8', 443, 8000);
      ok(!captured1 && !captured2,
        'B2: WITHOUT the exemption the same connects are captured by the TUN and die at the sessionless core proxy (the 2053 ERR_FAILED mechanism, proven from the other side)');
    }
    await api('POST', '/api/tun/stop', {}).catch(() => {});
  } finally {
    try { await api('POST', '/api/tun/stop', {}); } catch {}
    try { if (httpApi) await api('POST', '/api/proc/stop', { name: 'mozilla' }); } catch {}
    try { if (procManager) await procManager.stopAll(); } catch {}
    try { if (httpApi) await httpApi.stop(); } catch {}
    try { global.fetch = realFetch; } catch {}
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
  console.log(fails ? '2054 mozilla leg: FAILURES=' + fails : '2054 mozilla leg: all green');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('2054 mozilla leg harness error: ' + (e && e.stack || e)); process.exit(1); });
