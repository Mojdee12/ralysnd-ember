'use strict';
/* BUILD 2052 (W5) tier-(b) leg (xii): the shell<->core Mozilla
 * sign-in contract, driven against the REAL shipped core.
 *
 * REWRITTEN BUILD 2059 Phase 2 for the HTTP API (the old leg
 * bridged the retired pipe: window.ember.call + a faithful
 * re-implementation of main.js's net:httpLocal as
 * window.ember.httpLocal, and a svcCall that answered
 * proc.state from the leg's own directly-spawned core handle).
 * The transport is now the REAL host: the leg assembles
 * createHttpApi with the REAL managers and the REAL main.js
 * handlers (loadMainBlocks/loadMainHandlers, the same
 * assembly electron/tools/http-api-contract-suite.cjs proves
 * on Linux), and the REAL renderer/controllers.js drives the
 * REAL MozillaController over fetch() to that host. Nothing
 * in the payload path is re-implemented or faked:
 *   1. the core is prepared + spawned through the host itself
 *      (POST /api/mozilla/prepare-data, then the controller's
 *      own ensureCoreRunning() → POST /api/proc/start with the
 *      production args ['-app','-data-dir',<dataDir>]), so
 *      proc.state is truthful by construction — the 2053 CI
 *      conviction (a bridge that answered {ok:true} to
 *      everything hid a never-reported core) cannot recur;
 *   2. every dashboard call travels renderer apiFetch →
 *      POST /api/mozilla/dashboard[/-stream] → the real
 *      mozillaDashboard[Stream] from main.js. The ONE added
 *      layer is a recording wrapper around those two deps: it
 *      records {method, path, body, status} and delegates to
 *      the REAL function — instrumentation for the flow
 *      assertions (exactly one DELETE, no 415), never a stub
 *      of the payload;
 *   3. asserts the owner's acceptance-script machinery as far
 *      as no live Mozilla account is required:
 *        step 1 — signInStartBrowser() returns the session id,
 *          step need_browser and an auth_url on Mozilla's FxA
 *          host carrying client_id a2270f727f45f648 + PKCE;
 *        step 3 — signInState() polls the session (still
 *          need_browser); signInAnswerBrowser() with a fixture
 *          code is answered by the REAL exchange path (the
 *          core rejects it — the failure must surface with the
 *          core's words / a terminal step, never a fake done);
 *          signInCancel() is answered by the core;
 *        step 4 — locations() reaches the real handler (a
 *          parsed locations answer, or the core's own
 *          no-account error — either proves the handler);
 *        step 5 — pingLocations() likewise reaches the real
 *          ping handler with the {codes} body;
 *   3b. BUILD 2053 (M1/M4): pins the SHIPPED sign-in view gate
 *      (electron/signin-view-gate.cjs — the same module main.js
 *      requires) against the real core's issued auth_url, path
 *      included, and drives the shell's real sign-in flow
 *      (mozillaSignInFlow with an openSignInView override that
 *      behaves exactly like main: null at once when the gate
 *      rejects, null after ~300 ms for a simulated user close)
 *      — asserting the window-closed settle, exactly one DELETE,
 *      no 415 anywhere, and the core session actually reaching
 *      step 'cancelled'. (The 2052 gate — /^…\/oauth\/authorize\?/
 *      against the core's /authorization URL — lived in the one
 *      layer no leg drove; this closes that gap.)
 *   4. pins the core-side disciplines the shell depends on:
 *      token discipline as OBSERVED on the shipped core
 *      (CI run 46688991644): a tokenless GET /api/status is
 *      answered 200 — this core build does not gate loopback
 *      reads on the token; the token is the SHELL's discipline
 *      (it sends X-Local-Token on every call). The pin records
 *      the observed value so a future core change surfaces
 *      here instead of passing silently. A non-GET without a
 *      JSON body => 415 (observed, pinned).
 *
 * RESTORED 2026-12-10 (CI run 48465461427): Phase 3 deleted
 * this file but never updated harness2050-tierb.ps1, so TierB
 * died on the missing module. Restored verbatim — every
 * dependency re-verified against the rebased tree: the
 * buildHost assembly (same as http-api-contract-suite.cjs),
 * the controller methods (signInStartBrowser/signInState/
 * signInAnswerBrowser/signInCancel/locations/pingLocations/
 * guardianStatus/mozillaSignInFlow, openSignInView override
 * consumed at controllers.js:2536), the arman 1.0.22 core's
 * sign-in steps (need_browser/cancelled/done), fenix client
 * id a2270f727f45f648 + PKCE S256, and the gate module. What
 * it uniquely proves (T21 is core-direct, the
 * repair2059-mozilla-signin stub is fixture-level): the SHELL
 * driving sign-in/locations/ping against the REAL shipped
 * core, and the real exchange rejecting a fixture code.
 * Runner-only (win32). Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');

const installRoot = process.argv[2];
if (!installRoot) { console.error('usage: harness2052-mozilla-contract-leg.cjs <installRoot>'); process.exit(2); }
const coreExe = path.join(installRoot, 'core', 'firefox-vpn-core.exe');
if (!fs.existsSync(coreExe)) { console.error('mozilla leg: shipped core not found at ' + coreExe); process.exit(1); }

let fails = 0;
const ok = (cond, name, extra) => {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let dataDir = '';
let apiBase = 'http://127.0.0.1:10820';
function localToken() {
  try { return fs.readFileSync(path.join(dataDir, 'local-api.token'), 'utf8').trim() || null; }
  catch { return null; }
}
/* Raw HTTP to the core — the leg's transport for the
 * readiness poll and the discipline pins (the core's own
 * API, not the host's). */
function rawRequest(method, p, body, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    const url = new URL(apiBase + p);
    const headers = {};
    if (o.token !== null) { const t = localToken(); if (t) headers['x-local-token'] = t; }
    let payload = null;
    if (body !== undefined && o.rawBody !== true) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    } else if (o.rawBody === true && body !== undefined) {
      payload = String(body);
      if (o.contentType) headers['content-type'] = o.contentType;
    }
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

/* ---------- the real host, assembled exactly as main.js wires it ----------
 * (the http-api-contract-suite.cjs buildHost pattern, pointed at
 * the shipped install root; USER_DATA is the leg's dataDir so
 * mozillaDataDir() — app.getPath('userData') — is the core's
 * -data-dir and the token/config live there). */
const ROOT = path.join(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const { createHttpApi } = require(path.join(ROOT, 'host', 'http-api'));
const { HostLog } = require(path.join(ROOT, 'host', 'host-log'));
const { createCorePaths } = require(path.join(ROOT, 'host', 'core-paths'));
const { createJobBackend } = require(path.join(ROOT, 'host', 'job-object'));
const { createReaper } = require(path.join(ROOT, 'host', 'reap'));
const { createBoundary } = require(path.join(ROOT, 'host', 'manager-boundary'));
const { ProcManager } = require(path.join(ROOT, 'host', 'proc-manager'));
const { TunManager } = require(path.join(ROOT, 'host', 'tun-manager'));
const { LanternManager, isLanternDataPath } = require(path.join(ROOT, 'host', 'lantern-manager'));
const { MozillaTailGate, attachMozillaTailer, captureMozillaOffset,
  mozillaLogDir, mozillaDataDirFromArgs } = require(path.join(ROOT, 'host', 'mozilla-tailer'));
const { createSvcRouter, withExeKey } = require(path.join(ROOT, 'host', 'integration'));
const { createKillswitchRun, killswitchExePath } = require(path.join(ROOT, 'host', 'killswitch-helper'));
const { loadMainBlocks, loadMainHandlers } = require('./main-blocks.cjs');

/* The dashboard exchange record — the leg's ONLY added layer:
 * a wrapper around the REAL mozillaDashboard[Stream] deps that
 * records {method, path, body, status} and delegates. The
 * payload path (renderer → HTTP route → real main.js handler →
 * real core) is untouched; the record exists so the flow
 * assertions can pin the DELETE traffic + the no-415 invariant. */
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
/* The page's fetch wrapper (the contract suite's idiom): a
 * relative '/api/...' URL — what the renderer sends — is
 * rewritten to the live loopback base, and the page's Origin
 * is attached. Installed before the renderer is evaluated,
 * restored in the finally. */
function installFetchWrapper() {
  global.fetch = async (url, init) => {
    let u = String(url);
    if (u.startsWith('/')) u = BASE + u;
    const headers = Object.assign({}, (init && init.headers) || {});
    if (!headers.Origin && !headers.origin) headers.Origin = BASE;
    return realFetch(u, Object.assign({}, init, { headers }));
  };
}
/* api() — the renderer's call shape, for the leg's own host
 * calls (prepare-data, proc.start/stop/state): token header on
 * every call, application/json when a body is present,
 * envelope unwrap. Goes through the fetch wrapper above. */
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
  const openedUrls = [];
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
  const shellStub = { openExternal: async (url) => { openedUrls.push(url); return true; } };
  const globalShortcutStub = { register: () => true, unregister: () => {}, unregisterAll: () => {} };
  /* The sign-in VIEW is never constructed in this leg (the flow
   * leg drives mozillaSignInFlow with an openSignInView override,
   * exactly like the old leg) — a constructing stub fails loudly
   * if that ever changes. */
  class NeverBrowserWindow { constructor() { throw new Error('leg BrowserWindow must not be constructed'); } }
  const fakeWin = null;
  const hostLog = new HostLog({ filePath: path.join(dataDir, 'host.log'), stderr: { write: () => {} } });
  B = loadMainBlocks(MAIN_SRC, {
    app: appStub,
    BrowserWindow: NeverBrowserWindow,
    session: sessionStub,
    hostLog: { log: () => {} },
    fetch: realFetch, net, fs, path,
    isMozillaSignInUrl: gate.isMozillaSignInUrl,
    mozillaSignInSuccessResult: gate.mozillaSignInSuccessResult,
    emitSvcEvent: () => {}, win: fakeWin,
  });
  const H = loadMainHandlers(MAIN_SRC, {
    app: appStub, dialog: dialogStub, safeStorage: safeStorageStub, session: sessionStub,
    shell: shellStub, globalShortcut: globalShortcutStub, fetch: realFetch, net, fs, path,
    https: require('https'), emitSvcEvent: () => {}, refreshTray: () => {}, win: fakeWin,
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
  const tunManager = new TunManager({ proc: procManager, log: hostLog, emit: () => {}, appExeName: 'node' });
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
    if (method === 'shell.logTail') { const { readServiceLogTail } = require(path.join(ROOT, 'host', 'host-log')); return readServiceLogTail(hostLog.filePath); }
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
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2052-moz-'));
  try {
    await buildHost();
    installFetchWrapper();
    /* The core comes up the production way: prepare-data writes
     * the config listen, then the controller's own
     * ensureCoreRunning() spawns it through the host. */
    const prep = await api('POST', '/api/mozilla/prepare-data', {});
    ok(prep && prep.ok, 'prepare-data answers ok', JSON.stringify(prep).slice(0, 200));

    /* Load the SHELL's real controllers over the real host. */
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
    const EC = global.window.EmberControllers;
    const moz = EC.controllers.mozilla;
    ok(!!moz && typeof moz.signInStartBrowser === 'function', 'shell MozillaController loaded over the HTTP host');

    await moz.ensureCoreRunning();
    /* Wait for the local API: token file + a 200 status. */
    let up = false;
    let coreOut = '';
    for (let i = 0; i < 60 && !up; i++) {
      await sleep(1000);
      if (!localToken()) continue;
      const r = await rawRequest('GET', '/api/status', undefined, {});
      if (r.status === 200) up = true;
    }
    ok(up, 'core local API answers /api/status with the token (listen ' + apiBase + ')',
      'host log tail: ' + (() => { try { return fs.readFileSync(path.join(dataDir, 'host.log'), 'utf8').slice(-600); } catch { return '(no host log)'; } })());
    if (!up) throw new Error('core API never came up');

    /* Token discipline pins (core side of the contract). */
    const noTok = await rawRequest('GET', '/api/status', undefined, { token: null });
    ok(noTok.status === 200, 'tokenless GET /api/status observed behaviour (200 — core does not gate loopback reads; see header)', 'got ' + noTok.status);
    const noBody = await rawRequest('POST', '/api/signin', 'browser=true', { rawBody: true, contentType: 'application/x-www-form-urlencoded' });
    ok(noBody.status === 415, 'non-GET without a JSON body is refused 415', 'got ' + noBody.status);

    const st = await moz.guardianStatus();
    ok(!!st && typeof st === 'object', 'step 4/5 precondition: shell guardianStatus() answers from the real core', JSON.stringify(st).slice(0, 200));

    /* Step 1: auth_url issuance. */
    const start = await moz.signInStartBrowser();
    ok(!!start && !!start.id, 'step 1: sign-in session id issued', JSON.stringify(start).slice(0, 200));
    ok(start && start.step === 'need_browser', 'step 1: session waits at need_browser', 'step=' + (start && start.step));
    const authUrl = String((start && start.auth_url) || '');
    let authParsed = null;
    try { authParsed = new URL(authUrl); } catch {}
    ok(!!authParsed && /accounts\.firefox\.com$/.test(authParsed.hostname),
      'step 1: auth_url is Mozilla\'s own FxA page', authUrl.slice(0, 120));
    ok(!!authParsed && authParsed.searchParams.get('client_id') === 'a2270f727f45f648',
      'step 1: auth_url carries the registered client_id');
    ok(!!authParsed && !!authParsed.searchParams.get('code_challenge') &&
       authParsed.searchParams.get('code_challenge_method') === 'S256',
      'step 1: auth_url carries PKCE (S256 code_challenge)');

    /* Step 3 machinery: poll semantics. */
    const polled = await moz.signInState(start.id);
    ok(polled && polled.step === 'need_browser', 'step 3: poll reports the waiting step (need_browser)', JSON.stringify(polled).slice(0, 160));

    /* Step 3 machinery: code-exchange shape against the REAL
     * exchange — a fixture code must be rejected by Mozilla's
     * token endpoint through the core; the outcome is either
     * the answer call surfacing the core's words, or the
     * session reaching a terminal non-done step. A fake 'done'
     * or silence fails the leg. */
    let exchangeProven = false; let exchangeDetail = '';
    try {
      const ans = await moz.signInAnswerBrowser(start.id, { code: 'leg-fixture-code', state: authParsed.searchParams.get('state') || '' });
      exchangeDetail = 'answer returned ' + JSON.stringify(ans).slice(0, 160);
      for (let i = 0; i < 30 && !exchangeProven; i++) {
        await sleep(2000);
        const s = await moz.signInState(start.id).catch((e) => ({ step: 'poll-error', error: String(e.message || e) }));
        if (s && s.step && s.step !== 'need_browser') {
          exchangeProven = s.step !== 'done';
          exchangeDetail += ' | terminal step=' + s.step;
          break;
        }
      }
      if (!exchangeProven && !exchangeDetail.includes('terminal')) exchangeDetail += ' | session never left need_browser in 60 s';
    } catch (e) {
      exchangeProven = true; /* the core's refusal surfaced verbatim through the shell */
      exchangeDetail = 'answer surfaced the core refusal: ' + String(e.message || e).slice(0, 200);
    }
    ok(exchangeProven, 'step 3: fixture code is rejected by the real exchange path (no fake done)', exchangeDetail);

    /* Cancel is answered by the core (session may already be
     * terminal — an answered 4xx with the core's words counts;
     * silence / unreachable does not). */
    let cancelAnswered = false;
    try { await moz.signInCancel(start.id); cancelAnswered = true; }
    catch (e) { cancelAnswered = Number.isInteger(e.status) && e.status >= 400; }
    ok(cancelAnswered, 'step 3: sign-in cancel is answered by the core');

    /* Step 4: locations reaches the real handler. */
    let locAnswered = false; let locDetail = '';
    try {
      const locs = await moz.locations();
      locAnswered = !!locs && (Array.isArray(locs) || Array.isArray(locs.locations) || typeof locs === 'object');
      locDetail = 'returned ' + JSON.stringify(locs).slice(0, 160);
    } catch (e) {
      locAnswered = Number.isInteger(e.status) && e.status >= 400;
      locDetail = 'core answered with its own error: ' + String(e.message || e).slice(0, 160);
    }
    ok(locAnswered, 'step 4: locations call reaches the real handler', locDetail);

    /* Step 5: ping reaches the real handler with {codes}. */
    let pingAnswered = false; let pingDetail = '';
    try {
      const p = await moz.pingLocations(['US']);
      pingAnswered = !!p && typeof p === 'object';
      pingDetail = 'returned ' + JSON.stringify(p).slice(0, 160);
    } catch (e) {
      pingAnswered = Number.isInteger(e.status) && e.status >= 400;
      pingDetail = 'core answered with its own error: ' + String(e.message || e).slice(0, 160);
    }
    ok(pingAnswered, 'step 5: ping call reaches the real handler', pingDetail);

    /* BUILD 2053 (M1): the SHIPPED view gate, pinned against
     * the real core's issued auth_url — the exact comparison
     * nobody made in 2052 (the leg previously parsed the URL
     * and checked hostname + client_id, never the gate). */
    const gate = require(path.join(ROOT, 'signin-view-gate.cjs'));
    ok(gate.isMozillaSignInUrl(authUrl),
      'gate: the shipped signin-view-gate ACCEPTS the real core auth_url (full URL, path included)', authUrl.slice(0, 120));
    ok(gate.isMozillaSignInUrl('https://accounts.firefox.com/authorization?client_id=a2270f727f45f648&state=x'),
      'gate: accepts the core\'s /authorization shape');
    ok(!gate.isMozillaSignInUrl('https://accounts.firefox.com.evil.example/authorization'),
      'gate: rejects a lookalike host');
    ok(!gate.isMozillaSignInUrl('http://accounts.firefox.com/authorization'),
      'gate: rejects non-https');
    ok(!gate.isMozillaSignInUrl('https://example.com/authorization') && !gate.isMozillaSignInUrl('not a url') && !gate.isMozillaSignInUrl(null),
      'gate: rejects other hosts, unparseable and non-string input');
    const succ = gate.mozillaSignInSuccessResult('https://accounts.firefox.com/oauth/success/a2270f727f45f648?code=leg-code&state=leg-state');
    ok(!!succ && succ.code === 'leg-code' && succ.state === 'leg-state' && succ.error === '',
      'gate: the success intercept parses {code, state, error}');
    ok(gate.mozillaSignInSuccessResult(authUrl) === null &&
       gate.mozillaSignInSuccessResult('https://accounts.firefox.com/oauth/success/deadbeefdeadbeef?code=x') === null,
      'gate: neither the auth_url nor another client\'s success URL is a success hit');
    /* BUILD 2053 fix round (C3): the success intercept is
     * parse-based — the spoof URL whose path merely STARTS
     * with the success prefix (client id + '.evil.example'
     * suffix segment) must be rejected, not handed to the
     * flow as a forged {code, state}. */
    ok(gate.mozillaSignInSuccessResult('https://accounts.firefox.com/oauth/success/a2270f727f45f648.evil.example/?code=spoof&state=spoof') === null,
      'gate: C3 — the evil-suffix spoof success URL is rejected by mozillaSignInSuccessResult');

    /* BUILD 2053 (M1/M4): drive the shell's REAL sign-in flow
     * end-to-end. The bridge's mozillaSignInView behaves
     * exactly like main: it returns null IMMEDIATELY when the
     * shipped gate rejects the URL, otherwise it resolves null
     * after ~300 ms (a simulated user closing the window).
     * With the 2052 gate this flow died in milliseconds AND its
     * DELETE 415'd; the assertions below pin the fixed shape:
     * window-closed settle, exactly one DELETE, that DELETE
     * answered 200, no 415 anywhere, and the core session
     * actually at step 'cancelled' afterwards. */
    exchanges.length = 0;
    let flowErr = null;
    try {
      await moz.mozillaSignInFlow({
        intervalMs: 100,
        openSignInView: async (u) => {
          if (!gate.isMozillaSignInUrl(u)) return null; /* main's gate rejection */
          await sleep(300);                             /* the user looks, then closes */
          return null;                                  /* user-close outcome */
        },
      });
    } catch (e) { flowErr = e; }
    ok(!!flowErr && /sign-in window was closed/i.test(flowErr.message),
      'flow: the driven flow settles with the window-closed outcome', flowErr && flowErr.message);
    const flowDeletes = exchanges.filter((x) => x.method === 'DELETE');
    ok(flowDeletes.length === 1, 'flow: exactly ONE DELETE follows the user view-close',
      JSON.stringify(exchanges.map((x) => x.method + ' ' + x.path + ' -> ' + x.status)));
    ok(flowDeletes.length === 1 && flowDeletes[0].status === 200,
      'flow: the cancel DELETE is answered 200 by the real core', flowDeletes.length ? 'status=' + flowDeletes[0].status : 'no DELETE recorded');
    ok(!exchanges.some((x) => x.status === 415), 'flow: no exchange in the driven flow got a 415',
      JSON.stringify(exchanges.filter((x) => x.status === 415)));
    const flowId = flowDeletes.length ? decodeURIComponent(flowDeletes[0].path.split('/').pop()) : '';
    /* BUILD 2053 (CI conviction 3, run 46782773604): the core's
     * cancel lands ASYNCHRONOUSLY — DELETE invokes the session's
     * context cancel, and the step flips to 'cancelled' when the
     * session goroutine processes it (signin_flow.go runBrowser).
     * A single immediate read races that transition (and the
     * pre-fix leg swallowed the read's error, so the failure
     * printed a bare 'null'). Poll like the production flow
     * does (1 s cadence there; 500 ms here, 10 s bound) and
     * report the last observed step/error verbatim. */
    let afterCancel = null; let afterDetail = 'no read attempted';
    for (let i = 0; i < 20 && flowId; i++) {
      try {
        afterCancel = await moz.signInState(flowId);
        afterDetail = 'step=' + (afterCancel && afterCancel.step);
        if (afterCancel && afterCancel.step === 'cancelled') break;
      } catch (e) {
        afterDetail = 'signInState error: ' + String(e && e.message || e).slice(0, 200);
        afterCancel = null;
      }
      await sleep(500);
    }
    ok(!!afterCancel && afterCancel.step === 'cancelled',
      'flow: the core session is actually cancelled afterwards (signInState step === cancelled)',
      afterDetail + ' | last=' + JSON.stringify(afterCancel).slice(0, 160));
  } catch (e) {
    ok(false, 'mozilla contract leg completed', String(e && e.stack || e).slice(0, 600));
  } finally {
    try { if (httpApi) await api('POST', '/api/proc/stop', { name: 'mozilla' }); } catch {}
    try { if (procManager) await procManager.stopAll(); } catch {}
    try { if (httpApi) await httpApi.stop(); } catch {}
    try { global.fetch = realFetch; } catch {}
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
  console.log(fails === 0 ? 'mozilla contract leg: PASS' : 'mozilla contract leg: ' + fails + ' FAILURES');
  process.exit(fails === 0 ? 0 : 1);
})();
