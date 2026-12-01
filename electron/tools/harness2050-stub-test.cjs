'use strict';
/* BUILD 2050 — Workstream F stub locks: the R-36 successor
 * harness (study §2.9, migration R-36 as amended + Part 2.11).
 *
 * Tier (a) — NO_SYSTEM drive surface, proven HERE:
 *   A. inertness: EMBER2050_TEST absent → no listener, no
 *      token file, no IPC registration (module + main pins);
 *   B. the enabled surface: loopback-only, per-run token
 *      required (401 without/wrong), token file beside the
 *      host log, dispatch reaches the REAL managers;
 *   C. spawn lifecycle per engine through the surface
 *      (proc.start/state/stop against a stub xray);
 *   D. store legs against FIXTURE dirs (allowed here; the
 *      fixture prohibition applies only to the leaf-pinned
 *      Lantern path): warp three tiers incl. the seeded-2047
 *      heal + reuse, wg conf store write/verify;
 *   E. Mozilla dashboard + local-api.token legs against a
 *      fixture dashboard server (token attached, never
 *      returned; dashboard JSON reaches the driver);
 *   F. converge step-3 seam (WS-F closing WS-E's leftover):
 *      the REAL reap/proc seam lists + kills a real sleeper,
 *      an unkillable PID reports false, SeDebugPrivilege is
 *      attempted before kills through Converge, and
 *      buildConvergeDeps wires step 3 real (absent seams = 3 after fix round 1);
 *   G. tier-(b) source pins: the runner legs + the build
 *      script's blocking harness gate exist and name every
 *      leg (i)–(vi) — the legs themselves are runner proofs.
 * Exit code is the gate. */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const electronDir = path.join(__dirname, '..');
const winWork = path.join(electronDir, '..');
const hostDir = path.join(electronDir, 'host');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'harness2050-'));

const { createTestControl, isTestMode, TOKEN_FILE_NAME } = require(path.join(hostDir, 'test-control'));
const { createProcessSeam } = require(path.join(hostDir, 'reap'));
const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { createJobBackend } = require(path.join(hostDir, 'job-object'));
const { createReaper } = require(path.join(hostDir, 'reap'));
const { ProcManager } = require(path.join(hostDir, 'proc-manager'));
const { WarpManager } = require(path.join(hostDir, 'warp-manager'));
const { WgManager } = require(path.join(hostDir, 'wg-manager'));
const { Converge } = require(path.join(hostDir, 'converge'));
const { buildConvergeDeps } = require(path.join(hostDir, 'integration'));
const { connect } = require('./harness2050-driver.cjs');

function captureLog() { const lines = []; return { lines, log: (l) => lines.push(String(l)), text: () => lines.join('\n') }; }

/* ---------- A. inertness ---------- */
async function sectionInert() {
  console.log('A. inertness (shipped configuration)');
  ok(isTestMode({}) === false && isTestMode({ EMBER2050_TEST: '0' }) === false && isTestMode({ EMBER2050_TEST: '1' }) === true,
    'A: isTestMode is true only for EMBER2050_TEST=1 exactly');
  const dir = tmpRoot();
  const logPath = path.join(dir, 'service.log');
  const ctl = createTestControl({ env: {}, hostLogPath: logPath, call: async () => ({}) });
  ok(ctl.enabled === false, 'A: without the flag the handle is disabled');
  const started = await ctl.start();
  ok(started === null && ctl.port === 0, 'A: a disabled handle start() is a no-op — no listener is opened');
  ok(!fs.existsSync(path.join(dir, TOKEN_FILE_NAME)), 'A: no token file is written without the flag');
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes('createTestControl({') && main.includes('if (testControl.enabled)'),
    'A: main starts the surface only behind testControl.enabled (the isTestMode gate)');
  ok(!/ipcMain\.(handle|on)\('test/.test(main) && !main.includes('ember2050-test:'),
    'A: no test IPC channel is registered in main — the surface is the loopback listener only');
  const tc = fs.readFileSync(path.join(hostDir, 'test-control.js'), 'utf8');
  ok(tc.includes("env.EMBER2050_TEST === '1'") && tc.includes("'127.0.0.1'"),
    'A: the module itself gates on the flag and binds loopback only');
}

/* ---------- B–E. the enabled surface over real managers ---------- */
const STUB_SRC = `'use strict';
process.stdin.on('end', () => process.exit(0));
console.log('stub-ready');
setInterval(() => {}, 1000);
`;

async function sectionSurface() {
  console.log('B. enabled surface — token, loopback, dispatch');
  const dir = tmpRoot();
  const logPath = path.join(dir, 'service.log');
  const log = captureLog();

  /* Real proc-manager over a stub install root. */
  const root = path.join(dir, 'install');
  const stubExe = path.join(root, 'xray', 'xray.exe');
  fs.mkdirSync(path.dirname(stubExe), { recursive: true });
  /* CI fix 1: a REAL executable on every platform — a byte copy
   * of the running Node binary; the stub program is a script
   * file passed as the first spawn argument (a JS text file
   * named .exe is rejected by Windows CreateProcess). */
  fs.copyFileSync(process.execPath, stubExe);
  try { fs.chmodSync(stubExe, 0o755); } catch {}
  const stubScript = path.join(dir, 'xray-stub.cjs');
  fs.writeFileSync(stubScript, STUB_SRC);
  const corePaths = createCorePaths(root);
  const pm = new ProcManager({ corePaths, log, job: createJobBackend({ log }),
    reaper: createReaper({ log }), emit: () => {} });

  /* Fixture stores (tier a — fixture dirs are fine here). */
  const fixture = path.join(dir, 'fixture');
  fs.mkdirSync(fixture, { recursive: true });
  let patchCalls = 0, mintCalls = 0;
  const fakeHttp = async (req) => {
    if (req.method === 'PATCH') { patchCalls++; return { status: 200, bodyText: JSON.stringify({ warp_enabled: true }) }; }
    mintCalls++;
    return { status: 201, bodyText: JSON.stringify({ id: 'dev-2047', token: 'tok-2047', warp_enabled: true,
      config: { client_id: 'cid', interface: { addresses: { v4: '172.16.0.2', v6: 'fd01::2' } },
        peers: [{ public_key: 'peerPK', endpoint: { host: '162.159.192.1:2408' } }] },
      account: { id: 'acct', license: 'lic' } }) };
  };
  const warp = new WarpManager({ log, store: path.join(fixture, 'warp.json'), httpDo: fakeHttp,
    keygen: () => ({ privateKey: 'privK', publicKey: 'pubK' }), randomBytes: (n) => Buffer.alloc(n, 7),
    protector: { secureFile: () => null, secureDir: () => null, verifyProtected: () => ({ known: true, protected: true }) } });
  const wg = new WgManager({ corePaths, log, storeDir: path.join(fixture, 'wireguard'),
    runner: async () => ({ out: '', err: new Error('no sc in fixture') }),
    protector: { secureFile: () => null, secureDir: () => null, verifyProtected: () => ({ known: true, protected: true }) } });

  /* Fixture Mozilla dashboard + token file. */
  const mozDir = path.join(dir, 'mozilla');
  fs.mkdirSync(mozDir, { recursive: true });
  fs.writeFileSync(path.join(mozDir, 'local-api.token'), 'fixture-token-value');
  let dashTokenSeen = null;
  const dash = http.createServer((req, res) => {
    dashTokenSeen = req.headers['x-local-token'];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ version: 'fixture-core', signedIn: true }));
  });
  await new Promise((r) => dash.listen(0, '127.0.0.1', r));
  const dashPort = dash.address().port;

  const call = async (method, params) => {
    const p = params || {};
    if (method.startsWith('proc.')) {
      switch (method) {
        case 'proc.start': return pm.start(p); // p.args forwarded verbatim (the stub script rides here)
        case 'proc.stop': return pm.stop(p.name);
        case 'proc.state': return pm.state(p.name);
        case 'proc.states': return pm.states();
        default: throw new Error('unknown proc method ' + method);
      }
    }
    if (method === 'warp.register') return warp.register(p);
    if (method === 'warp.profile') return warp.profile();
    if (method === 'wg.writeConf') return { confPath: await wg.writeConf(p.tunnel || 'fixturetun', p.confText) };
    throw new Error('unknown method ' + method);
  };
  const mozillaCall = async (opts) => {
    const token = fs.readFileSync(path.join(mozDir, 'local-api.token'), 'utf8').trim();
    return new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: dashPort, path: opts.path, method: opts.method || 'GET',
        headers: { 'x-local-token': token } }, (res) => {
        let raw = ''; res.on('data', (c) => { raw += c; });
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(raw) }));
      });
      req.on('error', (e) => resolve({ status: 0, error: String(e.message || e) }));
      req.end();
    });
  };
  const mozillaTokenPresent = () => { try { return !!fs.readFileSync(path.join(mozDir, 'local-api.token'), 'utf8').trim(); } catch { return false; } };

  /* FIX ROUND 3: staged progress logging around start(). CI
   * run 4's process died NATIVELY inside start() — in the
   * win32 protected-store secureFile on the token file
   * (koffi/advapi32, Defect B) — after the ok below and before
   * any further output, leaving no JS error and no summary.
   * These stage lines bracket listen → secureFile → return so
   * a future native death is located exactly. The protector
   * is the REAL default one, wrapped only with logging. */
  const { createProtector } = require(path.join(hostDir, 'protected-store'));
  const realProtector = createProtector({});
  const stagedProtector = {
    secureFile: (p) => {
      console.log('B: [stage] listener bound + token file written; secureFile via protected-store begins');
      const e = realProtector.secureFile(p);
      console.log('B: [stage] secureFile returned ' + (e ? 'an Error: ' + e.message : 'success'));
      return e;
    },
    secureDir: (p) => realProtector.secureDir(p),
    verifyProtected: (p, k) => realProtector.verifyProtected(p, k),
  };
  const ctl = createTestControl({ env: { EMBER2050_TEST: '1' }, hostLogPath: logPath, log,
    call, mozillaCall, mozillaTokenPresent, randomBytes: (n) => Buffer.alloc(n, 3),
    protector: stagedProtector });
  ok(ctl.enabled === true, 'B: with EMBER2050_TEST=1 the handle is enabled');
  console.log('B: [stage] before handle.start() (listen, token write, secureFile)');
  const { port, tokenFile } = await ctl.start();
  console.log('B: [stage] handle.start() returned — the surface is live on 127.0.0.1:' + port);
  ok(port > 0 && tokenFile === path.join(dir, TOKEN_FILE_NAME),
    'B: the listener is on an ephemeral port; the token file sits beside the host log');
  const info = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
  ok(info.port === port && typeof info.token === 'string' && info.token.length >= 32 && info.host === '127.0.0.1',
    'B: the token file carries the ephemeral port + a per-run token + the loopback host');

  const client = await connect(tokenFile);
  const noTok = await client.raw(port, 'wrong-token');
  ok(noTok.status === 401, 'B: a request with a wrong token is refused 401 before dispatch');
  const noTok2 = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/health', method: 'GET' }, (res) => resolve(res.statusCode));
    req.on('error', () => resolve(0)); req.end();
  });
  ok(noTok2 === 401, 'B: a request with NO token is refused 401');

  console.log('C. spawn lifecycle through the surface');
  const started = await client.callOk('proc.start', { name: 'xray', exe: 'xray', args: [stubScript] });
  ok(started.running && started.pid > 0, 'C: proc.start through the surface spawns the stub engine (running + pid)');
  const st = await client.callOk('proc.state', { name: 'xray' });
  ok(st.running === true && st.pid === started.pid, 'C: proc.state reports the same live child');
  const dup = await client.call('proc.start', { name: 'xray', exe: 'xray', args: [stubScript] });
  ok(dup.ok === false && /already running/.test(dup.error), 'C: a duplicate start is refused through the surface (name-claim holds)');
  const stopped = await client.callOk('proc.stop', { name: 'xray' });
  ok(stopped.running === false, 'C: proc.stop ends the child through the surface');

  console.log('D. store legs against fixture dirs');
  /* Seed a 2047-shape store: complete identity, deviceId+token,
   * NO warpEnabled marker — the Probeable tier. */
  fs.writeFileSync(path.join(fixture, 'warp.json'), JSON.stringify({
    privateKey: 'oldPriv', peerPublicKey: 'peerPK', endpoint: '162.159.192.1:2408',
    addressV4: '172.16.0.2', deviceId: 'dev-2047', token: 'tok-2047' }));
  const healed = await client.callOk('warp.register', { force: false });
  ok(patchCalls === 1 && mintCalls === 0 && healed.identitySource === 'probed',
    'D: seeded 2047 store heals by exactly ONE PATCH probe (no re-mint)');
  const onDisk = JSON.parse(fs.readFileSync(path.join(fixture, 'warp.json'), 'utf8'));
  ok(onDisk.warpEnabled === true && !('identitySource' in onDisk),
    'D: the heal stamps warpEnabled through the store write; provenance never reaches disk');
  const reused = await client.callOk('warp.register', { force: false });
  ok(patchCalls === 1 && mintCalls === 0 && reused.identitySource === 'verified',
    'D: the healed identity is then REUSED with zero network calls (Verified tier)');
  const confPath = await client.callOk('wg.writeConf', { tunnel: 'fixturetun', confText: '[Interface]\nPrivateKey = x\n[Peer]\nPublicKey = y\n' });
  ok(fs.existsSync(confPath.confPath) && fs.readFileSync(confPath.confPath, 'utf8').includes('[Peer]'),
    'D: wg conf store leg writes the conf into the fixture store dir (temp+rename shape)');

  console.log('E. Mozilla dashboard + local-api.token legs');
  const dashRes = await client.callOk('mozilla.dashboard', { method: 'GET', path: '/api/version' });
  ok(dashRes.status === 200 && dashRes.json && dashRes.json.version === 'fixture-core',
    'E: mozilla.dashboard reaches the fixture core and returns its JSON');
  ok(dashTokenSeen === 'fixture-token-value', 'E: the dashboard leg attaches the local-api.token value as X-Local-Token');
  const tok = await client.callOk('mozilla.tokenPresent', {});
  ok(tok.present === true && JSON.stringify(tok).indexOf('fixture-token-value') === -1,
    'E: mozilla.tokenPresent reports presence only — the token value never crosses the surface');

  await ctl.stop();
  ok(!fs.existsSync(tokenFile), 'B: stop() removes the token file');
  dash.close();
}

/* ---------- F. converge step-3 seam ---------- */
async function sectionSeam() {
  console.log('F. converge step-3 seam (real reap/proc seam)');
  const seam = createProcessSeam({ log: () => {} });
  for (const fn of ['listProcesses', 'enableDebugPrivilege', 'killProcess']) {
    ok(typeof seam[fn] === 'function', 'F: the seam exposes ' + fn);
  }
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  await sleep(200);
  const list = await seam.listProcesses();
  ok(Array.isArray(list) && list.some((p) => p.pid === sleeper.pid && /node/.test(String(p.image))),
    'F: listProcesses enumerates the real sleeper by PID + image');
  const priv = await seam.enableDebugPrivilege();
  ok(typeof priv === 'boolean', 'F: enableDebugPrivilege returns an honest boolean on this platform (' + priv + ')');
  const killed = await seam.killProcess(sleeper.pid);
  await sleep(200);
  let alive = true;
  try { process.kill(sleeper.pid, 0); } catch { alive = false; }
  ok(killed === true && !alive, 'F: killProcess kills the killable sleeper');
  const noKill = await seam.killProcess(999999);
  ok(noKill === false, 'F: killProcess on a nonexistent PID returns false (the unkillable shape converge records as occupied)');

  /* Through Converge itself: privilege BEFORE kill, killable +
   * unkillable fixtures (the module's own seam shape). */
  const order = [];
  const logs = [];
  const conv = new Converge({ log: { log: (l) => logs.push(l) }, stateDir: tmpRoot(),
    listProcesses: async () => [{ pid: 4241, image: 'xray.exe' }, { pid: 4242, image: 'aether.exe' }],
    engineImages: ['xray.exe', 'aether.exe'], ownedPids: async () => new Set(),
    enableDebugPrivilege: async () => { order.push('priv'); return true; },
    killProcess: async (pid) => { order.push('kill:' + pid); return pid === 4241; } });
  const sum = await conv.runConverge();
  ok(order[0] === 'priv' && order.indexOf('kill:4241') > 0,
    'F: converge enables SeDebugPrivilege BEFORE the first kill attempt (normative R-40 order)');
  ok(sum.occupied.length === 1 && sum.occupied[0].pid === 4242,
    'F: the unkillable child lands in summary.occupied — occupied evidence, never adopted');
  ok(sum.steps[2].changed === 1, 'F: the killable child counts as the step-3 change');

  /* buildConvergeDeps wires the seam REAL. */
  const corePaths = createCorePaths('/install/root');
  const deps = buildConvergeDeps({ log: { log: () => {} }, processSeam: seam, corePaths,
    procManager: { states: () => [{ name: 'xray', running: true, pid: 777 }, { name: 'old', running: false, pid: 778 }] } });
  ok(typeof deps.listProcesses === 'function' && typeof deps.killProcess === 'function'
    && typeof deps.enableDebugPrivilege === 'function',
    'F: buildConvergeDeps wires listProcesses/killProcess/enableDebugPrivilege from the seam');
  ok(Array.isArray(deps.engineImages) && deps.engineImages.includes('xray.exe') && deps.engineImages.includes('lanternd.exe'),
    'F: engineImages are the core-paths exe names');
  const owned = deps.ownedPids();
  ok(owned.has(777) && !owned.has(778), 'F: ownedPids are proc-manager\'s LIVE children only');
  const { CONVERGE_ABSENT_SEAMS } = require(path.join(hostDir, 'integration'));
  ok(CONVERGE_ABSENT_SEAMS.length === 3 && !CONVERGE_ABSENT_SEAMS.some(([n]) => /step 3/.test(n)),
    'F: step 3 is no longer an absent seam (three remain, steps 1/4/5 — step 2 wired real in fix round 1)');
}

/* ---------- G. tier-(b) source pins ---------- */
function sectionTierB() {
  console.log('G. tier-(b) runner legs — source pins (legs run on the CI runner)');
  const ps1 = fs.readFileSync(path.join(__dirname, 'harness2050-tierb.ps1'), 'utf8');
  for (const leg of ['Leg-JobObject', 'Leg-LanternRepair', 'Leg-LanternH2C', 'Leg-TunSession', 'Leg-WgWarpStores', 'Leg-GetIfEntry2', 'Leg-OpenVpnDaemon', 'Leg-MozillaParentDeath', 'Leg-R35BlockedMain', 'Leg-UrCli']) {
    ok(ps1.includes('function ' + leg), 'G: tier-b script defines ' + leg);
  }
  ok(ps1.includes('harness2050-ur-leg.cjs'), 'G: leg (x) runs the URnetwork vendor-CLI artefact (B-UR, R-28)');
  ok(ps1.includes('fabricated') && ps1.includes('S-1-5-21-'), 'G: the Lantern leg fabricates an untrusted owner SID (lanternd-poison precedent)');
  ok(ps1.includes("Join-Path $env:ProgramData 'Lantern'"),
    'G: the Lantern leg runs at the REAL leaf-pinned %ProgramData%\\Lantern — never a fixture path');
  ok(ps1.includes('ownership REPAIRED'), 'G: the Lantern leg requires the ownership REPAIRED host-log line');
  ok(ps1.includes('harness2050-jobobject-leg.cjs'), 'G: leg (i) runs the standalone Job Object artefact');
  ok(ps1.includes('throw'), 'G: tier-b legs fail by throwing — BLOCKING in the pipeline, never warn-only');
  const build = fs.readFileSync(path.join(winWork, 'scripts', 'build-windows.ps1'), 'utf8');
  ok(build.includes('harness2050-stub-test.cjs'), 'G: build-windows.ps1 enumerates the tier-(a) harness suite in the stub list');
  ok(build.includes('harness2050-tierb.ps1'), 'G: build-windows.ps1 invokes the tier-(b) legs at the R-36 placeholder');
  ok(!build.includes('HARNESS GATE PLACEHOLDER'), 'G: the WS-D placeholder comment is replaced by the real gate');
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(!/function enginePath\(/.test(main), 'G: main.js cleanup — the unused enginePath helper is gone');
  ok(!main.includes("const { spawn } = require('child_process')"), 'G: main.js cleanup — the unused child_process spawn import is gone');
}

/* ---------- H. tier-(b) fix 1: surface publication + wait ---------- */
async function sectionSurfaceWait() {
  console.log('H. tier-(b) fix 1 — a token file never outlives its listener; the leg waits on the SURFACE, with diagnostics');
  /* Product half: a secureFile failure during start() must
   * reject AND remove the token file — pre-fix the file stayed
   * behind pointing at the closed listener and the lantern
   * leg dialled the corpse port (CI run 7, bare ECONNREFUSED). */
  const dir = tmpRoot();
  const logPath = path.join(dir, 'service.log');
  const failingProtector = {
    secureFile: () => new Error('simulated secureFile failure'),
    secureDir: () => null,
    verifyProtected: () => ({ known: false, protected: false }),
  };
  const ctl = createTestControl({ env: { EMBER2050_TEST: '1' }, hostLogPath: logPath, log: captureLog(),
    call: async () => ({}), protector: failingProtector });
  let startErr = null;
  try { await ctl.start(); } catch (e) { startErr = e; }
  ok(!!startErr, 'H: start() rejects when secureFile fails');
  ok(!fs.existsSync(path.join(dir, TOKEN_FILE_NAME)),
    'H: the token file is REMOVED when start() fails after publication — it never outlives its listener');

  /* Instrument half: waitForSurface (the host-leg's bounded
   * wait) against stand-ins. */
  const { waitForSurface } = require('./harness2050-host-leg.cjs');
  const legDir = tmpRoot();
  const legLog = path.join(legDir, 'service.log');
  fs.writeFileSync(legLog, 'stand-in host log line — MARKER-TAIL\n');
  const tf = path.join(legDir, TOKEN_FILE_NAME);

  /* (1) A token file naming ANOTHER pid is stale: never
   * dialled, and the eventual failure names it + dumps the
   * host log tail. */
  fs.writeFileSync(tf, JSON.stringify({ port: 1, token: 'deadbeef', pid: 999999, host: '127.0.0.1' }));
  let staleErr = null;
  try {
    await waitForSurface({ tokenFile: tf, hostPid: 4242, hostState: { exited: false }, logPath: legLog, timeoutMs: 900 });
  } catch (e) { staleErr = e; }
  ok(!!staleErr && /stale file from a dead host/.test(staleErr.message) && staleErr.message.includes('MARKER-TAIL'),
    'H: a stale token file (foreign pid) is never dialled; the failure names it and dumps the host log tail');

  /* (2) Host death mid-wait is reported at once, with the
   * exit state and the log tail — never a bare ECONNREFUSED. */
  fs.rmSync(tf, { force: true });
  let deathErr = null;
  try {
    await waitForSurface({ tokenFile: tf, hostPid: 4242, hostState: { exited: true, exitCode: 3, exitSignal: null }, logPath: legLog, timeoutMs: 5000 });
  } catch (e) { deathErr = e; }
  ok(!!deathErr && /EXITED \(code 3/.test(deathErr.message) && deathErr.message.includes('MARKER-TAIL'),
    'H: a host that exits before its surface answers is reported with exit state + host log tail');

  /* (3) Happy path: a real surface that publishes late is
   * awaited and connected. */
  const live = createTestControl({ env: { EMBER2050_TEST: '1' }, hostLogPath: legLog, log: captureLog(),
    call: async () => ({}) });
  const state = { exited: false };
  const waitP = waitForSurface({ tokenFile: tf, hostPid: process.pid, hostState: state, logPath: legLog, timeoutMs: 10000 });
  await sleep(600);
  await live.start();
  const client = await waitP;
  const health = await client.health();
  ok(health.status === 200 && health.body && health.body.ok === true,
    'H: a late-publishing live surface is awaited and answers health through the waited-for client');
  await live.stop();

  /* Source pins: the launch path carries the diagnostics. */
  const hostLeg = fs.readFileSync(path.join(__dirname, 'harness2050-host-leg.cjs'), 'utf8');
  ok(hostLeg.includes('waitForSurface') && hostLeg.includes('logTail') && hostLeg.includes('could not be removed'),
    'H: the packaged-host launch verifies the stale-file unlink, waits on the surface, and attaches the host log tail to failures');
}

/* §I — TIER-(B) FIX 2: the lantern leg's contents-fence logic
 * against a local stand-in (a fake prepare driven over a real
 * temp dir): (a) touches nothing → pass; (b) adds a file →
 * NOT a violation (daemon first-run effect) but the printed
 * diff names it as added; (c) alters a fixture's bytes → fail
 * naming it; (d) removes a pre-existing entry → fail naming
 * it. The fence binds PRE-EXISTING contents (R-24), and any
 * violation prints added/removed/changed with size deltas. */
function sectionLanternFence() {
  const { snapshotDir, diffSnapshots, formatDiff, fenceViolation } =
    require('./harness2050-lantern-leg.cjs');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-fence-'));
  const seed = () => {
    fs.mkdirSync(path.join(base, 'config'), { recursive: true });
    fs.writeFileSync(path.join(base, 'harness2050-seed.txt'), 'private-server-shaped seed');
    fs.writeFileSync(path.join(base, 'config', 'real-state.json'), '{"k":1}');
  };
  // (a) fake prepare touches nothing → pass, empty diff
  seed();
  let d = diffSnapshots(snapshotDir(base), snapshotDir(base));
  ok(!fenceViolation(d) && d.added.length === 0 && formatDiff(d).includes('no differences'),
    'I: a contents-neutral fake prepare passes the fence with an empty diff');
  // (b) fake prepare adds a file (the daemon first-run shape)
  const beforeB = snapshotDir(base);
  fs.mkdirSync(path.join(base, 'logs'), { recursive: true });
  fs.writeFileSync(path.join(base, 'logs', 'lantern.log'), 'first run');
  d = diffSnapshots(beforeB, snapshotDir(base));
  ok(!fenceViolation(d) && d.added.some((e) => e.path === 'logs') &&
     formatDiff(d).includes('added:') && formatDiff(d).includes('logs/lantern.log'),
    'I: an added first-run entry is NOT a fence violation and the diff names it as added');
  // (c) fake prepare alters a fixture's bytes → fail naming it
  const beforeC = snapshotDir(base);
  fs.writeFileSync(path.join(base, 'harness2050-seed.txt'), 'tampered!');
  d = diffSnapshots(beforeC, snapshotDir(base));
  ok(fenceViolation(d) && d.changed.some((e) => e.path === 'harness2050-seed.txt' && e.shaBefore && e.shaAfter) &&
     formatDiff(d).includes('harness2050-seed.txt') && formatDiff(d).includes('sha256'),
    'I: altered fixture bytes violate the fence and the diff names the fixture with its hashes');
  // (d) fake prepare removes a pre-existing entry → fail naming it
  const beforeD = snapshotDir(base);
  fs.rmSync(path.join(base, 'config', 'real-state.json'));
  d = diffSnapshots(beforeD, snapshotDir(base));
  ok(fenceViolation(d) && d.removed.some((e) => e.path === 'config/real-state.json') &&
     formatDiff(d).includes('removed:') && formatDiff(d).includes('config/real-state.json'),
    'I: a removed pre-existing entry violates the fence and the diff names it');
  fs.rmSync(base, { recursive: true, force: true });
  /* Source pin: the leg's failure message carries the diff. */
  const leg = fs.readFileSync(path.join(__dirname, 'harness2050-lantern-leg.cjs'), 'utf8');
  ok(leg.includes('contents fence violated: pre-existing dir contents changed across prepare — diff:') &&
     leg.includes('formatDiff(diff)'),
    'I: the lantern leg prints the full diff on a fence failure (no bare trip)');
}

/* §J — TIER-(B) FIX 3: leg (iii)'s poll discipline + driver
 * transport wrap + failure dump, against local stand-ins:
 *  (1) a fake client whose first 2 calls reject with a bare
 *      ECONNRESET → the poll rides through and returns the
 *      definitive answer, attempts recorded;
 *  (2) a REAL stand-in surface (raw http) that DESTROYS the
 *      socket on its first 2 /call requests, then answers —
 *      driven through the REAL driver: the poll rides
 *      through, and every rejection the driver surfaces
 *      names the method in flight (never a bare ECONNRESET);
 *  (3) a stand-in that dies MID-RESPONSE on every /call →
 *      the poll exhausts its budget and the failure dump
 *      names the in-flight request, the lanternd log tail,
 *      the host log tail and the daemon's dead state;
 *  (4) source pins: budget/cadence mirror the renderer's
 *      shape; leg (iii)'s failure path builds the dump. */
async function sectionLanternPoll() {
  const leg = require('./harness2050-lantern-leg.cjs');
  ok(leg.STATUS_POLL_PAUSE_MS === 1500 && leg.STATUS_POLL_BUDGET_MS >= 60000,
    'J: the leg poll mirrors the renderer discipline shape (1.5 s cadence, bounded budget >= 60 s)');

  // (1) fake client, bare resets then a definitive answer
  let n1 = 0;
  const attempts1 = [];
  const fakeClient = {
    async call(method, params) {
      n1++;
      if (n1 <= 2) { const e = new Error('read ECONNRESET'); e.code = 'ECONNRESET'; throw e; }
      return { ok: true, result: { status: 200, body: 'disconnected' } };
    },
  };
  const resp = await leg.pollLanternStatus(fakeClient, { attempts: attempts1, budgetMs: 5000, pauseMs: 10 });
  ok(resp && resp.status === 200 && attempts1.length === 2 && /ECONNRESET/.test(attempts1[0].error),
    'J: the poll rides through bare transport resets and returns the first definitive answer');

  // (2)+(3) real stand-in surfaces through the real driver
  const dir = tmpRoot();
  const tokenFile = path.join(dir, 'ember2050-test.json');
  const writeToken = (port) => fs.writeFileSync(tokenFile, JSON.stringify({ port, token: 'tok', pid: process.pid, host: '127.0.0.1' }));
  const mkServer = (onCall) => http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":true}'); }
      onCall(req, res);
    });
  });
  // (2) destroys the first 2 /call sockets, then answers
  let n2 = 0;
  const srv2 = mkServer((req, res) => {
    n2++;
    if (n2 <= 2) { req.socket.destroy(); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, result: { status: 200, body: 'disconnected' } }));
  });
  await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
  writeToken(srv2.address().port);
  const client2 = await connect(tokenFile);
  const attempts2 = [];
  const resp2 = await leg.pollLanternStatus(client2, { attempts: attempts2, budgetMs: 8000, pauseMs: 10 });
  ok(resp2 && resp2.status === 200 && attempts2.length === 2 &&
     attempts2.every((a) => /lantern\.call transport failure/.test(a.error)),
    'J: a stand-in resetting its first connections is ridden through via the real driver, and every surface rejection names the in-flight method (no bare ECONNRESET)');
  await new Promise((r) => srv2.close(r));
  // (3) dies mid-response on every /call
  const srv3 = mkServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"ok":tr');
    req.socket.destroy();
  });
  await new Promise((r) => srv3.listen(0, '127.0.0.1', r));
  writeToken(srv3.address().port);
  const client3 = await connect(tokenFile);
  const attempts3 = [];
  let pollErr = null;
  try {
    await leg.pollLanternStatus(client3, { attempts: attempts3, budgetMs: 300, pauseMs: 10 });
  } catch (e) { pollErr = e; }
  ok(!!pollErr && /no definitive \/vpn\/status answer/.test(pollErr.message) && attempts3.length >= 2,
    'J: a stand-in dying mid-response exhausts the budget honestly (attempts recorded, no fake pass)');
  const dump = await leg.collectLanternDump({
    inFlight: 'lantern.call GET /vpn/status', attempts: attempts3,
    host: { hostState: { exited: true, exitCode: 1, exitSignal: null }, client: client3 },
    daemonState: { name: 'lanternd', running: false, exitCode: -1, exited: true },
    daemonLogTail: 'lanternd: fake daemon log line', hostLogTail: 'ember-host: fake host log line',
  });
  ok(dump.includes('in-flight request: lantern.call GET /vpn/status') &&
     dump.includes('lanternd: fake daemon log line') && dump.includes('ember-host: fake host log line') &&
     dump.includes('EXITED (code 1') && dump.includes('"running":false'),
    'J: the failure dump names the in-flight request, both log tails, the host exit state and the daemon state');
  await new Promise((r) => srv3.close(r));
  fs.rmSync(dir, { recursive: true, force: true });
  // (4) source pin: leg (iii) failure path builds the dump
  const legSrc = fs.readFileSync(path.join(__dirname, 'harness2050-lantern-leg.cjs'), 'utf8');
  ok(legSrc.includes('collectLanternDump') && legSrc.includes("inFlight = 'lantern.call GET /vpn/status'") &&
     legSrc.includes('pollLanternStatus(client'),
    'J: leg (iii) polls through the shipped host and every failure path builds the dump (no bare transport error can surface)');
}

/* §K — TIER-(B) FIX 4: leg (iii) step isolation. A stand-in
 * host that DIES right after a named call (the run-10 shape:
 * exit 2147483651 = 0x80000003, surface then refuses) must be
 * attributed at once: the poll does NOT ride its budget, the
 * error names the call in flight, and the dump names the
 * last call begun, the last host breadcrumb (the step the
 * host died inside — a `begin` with no matching `ok`), the
 * host's exit code and the window's WER evidence. */
async function sectionLanternDeath() {
  const leg = require('./harness2050-lantern-leg.cjs');
  // Stand-in: alive through lantern.start, dies DURING the
  // first lantern.call (state flips, channel refuses).
  const hostState = { exited: false, exitCode: null, exitSignal: null, spawnError: null };
  const fakeHost = { hostState, client: {
    async callOk(method) { return { name: 'lanternd', running: true, pid: 9428 }; },
    async call(method) {
      hostState.exited = true; hostState.exitCode = 2147483651;
      throw new Error('harness driver: lantern.call transport failure on the test-control /call channel: connect ECONNREFUSED 127.0.0.1:56867');
    },
  } };
  const guarded = leg.guardingClient(fakeHost);
  const started = await guarded.callOk('lantern.start', { exe: 'lanternd', args: [] });
  ok(!!started && started.running === true,
    'K: the guarding client passes a live host\'s lantern.start through untouched');
  const attempts = [];
  const t0 = Date.now();
  let death = null;
  try {
    await leg.pollLanternStatus(guarded, { attempts, budgetMs: 30000, pauseMs: 10 });
  } catch (e) { death = e; }
  ok(!!death && death.code === 'ERR_HOST_DIED' && death.callName === 'lantern.call' &&
     /2147483651/.test(death.message) && attempts.length === 0 && (Date.now() - t0) < 5000,
    'K: a host dying at lantern.call is attributed AT ONCE (no 120 s ride, no ridden attempts) and the error names the call + the 0x80000003 exit code',
    death && death.message);
  // Death during lantern.start itself is attributed to start.
  const hostState2 = { exited: false, exitCode: null, exitSignal: null, spawnError: null };
  const fakeHost2 = { hostState: hostState2, client: {
    async callOk(method) { hostState2.exited = true; hostState2.exitCode = 2147483651; throw new Error('connect ECONNREFUSED'); },
    async call(method) { throw new Error('unreachable'); },
  } };
  let death2 = null;
  try { await leg.guardingClient(fakeHost2).callOk('lantern.start', {}); } catch (e) { death2 = e; }
  ok(!!death2 && death2.code === 'ERR_HOST_DIED' && death2.callName === 'lantern.start',
    'K: a host dying at lantern.start is attributed to lantern.start');
  // The dump names the call, the dying step's breadcrumb, the
  // exit code and the WER evidence.
  const hostLogTail = [
    '2026-12-01T02:19:16.505Z ember-host: converge-on-start: done',
    '2026-12-01T02:19:17.100Z ember-service: lantern-auth: create-file ok',
    '2026-12-01T02:19:17.101Z ember-service: lantern-auth: server-pid ok',
    '2026-12-01T02:19:17.102Z ember-service: lantern-auth: query-image begin',
  ].join('\n');
  const dump = await leg.collectLanternDump({
    inFlight: 'lantern.call GET /vpn/status', lastCall: death.callName, attempts,
    host: fakeHost, daemonState: { name: 'lanternd', running: false, exitCode: -1, exited: true },
    daemonLogTail: 'lanternd: fake daemon log line', hostLogTail,
    windowsEvents: '2026-12-01T02:19:17Z [Application Error #1000] Faulting application name: Ralysnd Ember.exe, Faulting module name: koffi.node, Exception code: 0x80000003',
  });
  ok(dump.includes('last surface call begun: lantern.call') &&
     dump.includes('last host breadcrumb:') && dump.includes('lantern-auth: query-image begin') &&
     dump.includes('EXITED (code 2147483651') && dump.includes('Faulting module name: koffi.node') &&
     dump.includes('windows application events'),
    'K: the dump names the last call begun, the last breadcrumb (query-image begin — the step died inside), the exit code and the WER faulting module');
  ok(leg.lastBreadcrumbOf(hostLogTail).includes('query-image begin') &&
     leg.lastBreadcrumbOf('no breadcrumbs here') === null,
    'K: lastBreadcrumbOf returns the final breadcrumb line and null when there is none');
  // Source pins: the leg captures WER + guards every call;
  // the product carries the breadcrumb steps; the host log's
  // file leg is the synchronous writeSync the flush
  // discipline relies on.
  const legSrc = fs.readFileSync(path.join(__dirname, 'harness2050-lantern-leg.cjs'), 'utf8');
  const mgrSrc = fs.readFileSync(path.join(hostDir, 'lantern-manager.js'), 'utf8');
  const hostLogSrc = fs.readFileSync(path.join(hostDir, 'host-log.js'), 'utf8');
  ok(legSrc.includes('Get-WinEvent') && legSrc.includes('guardingClient(host)') && legSrc.includes('ERR_HOST_DIED'),
    'K: leg (iii) guards every surface call and captures Application Error / WER events for the leg window');
  ok(mgrSrc.includes('lantern-auth: server-pid begin') && mgrSrc.includes('lantern-auth: query-image begin') &&
     mgrSrc.includes('lantern-transport: dial begin') && mgrSrc.includes('lantern-auth: authenticated'),
    'K: the product breadcrumbs bracket every authenticate step and the transport\'s first use');
  ok(hostLogSrc.includes('fs.writeSync'),
    'K: the host log file leg is fs.writeSync per record — the breadcrumb flush discipline\'s foundation');
}

/* §L — TIER-(B) FIX 5: host stderr capture. The shared leg
 * launcher spawns the packaged host through spawnCaptured
 * (stdout+stderr piped to a per-leg capture file) instead of
 * stdio:'ignore'. Proof against a stand-in: a script that
 * writes a fatal-looking line to stderr and dies — the dump
 * must contain the line. (On POSIX a child exit code is
 * truncated to 8 bits, so the stand-in dies with code 3 and
 * the 0x80000003 rendering is asserted through the lantern
 * dump's hostExit line, as in §K; on the Windows runner the
 * real code flows through the same fields.) An empty capture
 * must be stated explicitly — GUI-subsystem evidence. */
async function sectionStderrCapture() {
  console.log('L. tier-(b) fix 5 — host stderr/stdout capture (stand-in proof)');
  const hostLeg = require('./harness2050-host-leg.cjs');
  ok(typeof hostLeg.spawnCaptured === 'function' && typeof hostLeg.captureTail === 'function' &&
     typeof hostLeg.formatCaptureSection === 'function',
    'L: the host-leg launcher exports the capture machinery (spawnCaptured / captureTail / formatCaptureSection)');
  const dir = tmpRoot();
  const capturePath = path.join(dir, 'ember2050-host-capture.log');
  const script = path.join(dir, 'stand-in.cjs');
  fs.writeFileSync(script,
    "console.log('stand-in stdout line');\n" +
    "console.error('FATAL stand-in: napi_fatal_error (simulated native fatal)');\n" +
    "process.exit(3);\n");
  const { child, hostState } = hostLeg.spawnCaptured(process.execPath, [script], { capturePath, env: process.env });
  await new Promise((r) => child.on('exit', r));
  await sleep(300); // the capture stream's flush races the exit event
  ok(hostState.exited === true && hostState.exitCode === 3,
    'L: the stand-in\'s death is recorded in hostState (exit code observed, not guessed)');
  const tail = hostLeg.captureTail(capturePath, 40);
  ok(tail.includes('FATAL stand-in: napi_fatal_error (simulated native fatal)') && tail.includes('stand-in stdout line'),
    'L: the capture file contains the stand-in\'s stderr fatal line AND its stdout (both pipes captured)', tail);
  const section = hostLeg.formatCaptureSection(capturePath, 40);
  ok(section.includes('host stderr/stdout capture') && section.includes('FATAL stand-in'),
    'L: the formatted capture section carries the fatal line for a leg failure dump');
  // Empty capture: stated explicitly, never a blank section.
  const emptyPath = path.join(dir, 'empty-capture.log');
  const silent = path.join(dir, 'silent.cjs');
  fs.writeFileSync(silent, 'process.exit(0);\n');
  const s2 = hostLeg.spawnCaptured(process.execPath, [silent], { capturePath: emptyPath, env: process.env });
  await new Promise((r) => s2.child.on('exit', r));
  await sleep(200);
  const emptyTail = hostLeg.captureTail(emptyPath, 40);
  ok(/EMPTY/.test(emptyTail) && /GUI-subsystem/.test(emptyTail),
    'L: an empty capture is stated explicitly (GUI-subsystem exe producing no stderr is itself evidence, not a missing section)');
  // The lantern dump carries the capture alongside its
  // existing sections, with the breakpoint exit code.
  const leg = require('./harness2050-lantern-leg.cjs');
  const dump = await leg.collectLanternDump({
    inFlight: 'lantern.call GET /vpn/status', attempts: [],
    host: { hostState: { exited: true, exitCode: 2147483651, exitSignal: null }, client: null },
    daemonState: { name: 'lanternd', running: false, exitCode: -1, exited: true },
    daemonLogTail: 'lanternd: fake daemon log line', hostLogTail: 'ember-host: fake host log line',
    hostCapture: 'FATAL stand-in: napi_fatal_error (simulated native fatal)',
  });
  ok(dump.includes('host stderr/stdout capture') && dump.includes('FATAL stand-in: napi_fatal_error') &&
     dump.includes('EXITED (code 2147483651'),
    'L: the lantern failure dump prints the stderr capture tail alongside the existing sections (host death at 0x80000003 with its fatal line named)');
  // Source pins: the launcher really pipes; the lantern leg
  // really passes its host's capture into the dump.
  const hostLegSrc = fs.readFileSync(path.join(__dirname, 'harness2050-host-leg.cjs'), 'utf8');
  const legSrc = fs.readFileSync(path.join(__dirname, 'harness2050-lantern-leg.cjs'), 'utf8');
  ok(hostLegSrc.includes("stdio: ['ignore', 'pipe', 'pipe']") && hostLegSrc.includes('spawnCaptured(exe, HOST_LAUNCH_ARGS, {') &&
     !hostLegSrc.includes("stdio: 'ignore', detached: false"),
    'L: launchPackagedHost spawns through spawnCaptured with piped stdout/stderr — stdio ignore is gone');
  ok(legSrc.includes('host.captureTail') || legSrc.includes('captureTail'),
    'L: the lantern leg reads the launcher\'s capture for its failure dump');
  fs.rmSync(dir, { recursive: true, force: true });
}

/* §M — TIER-(B) FIX 6+7: GPU launch args on every packaged-
 * host launch. CI run 12 (46567598102) convicted Chromium's
 * GPU process on the runner (host stderr capture,
 * /tmp/ci12.log ~2240–2284: 'GPU process launch failed:
 * error_code=18' then 'FATAL:…gpu_data_manager_impl_private.cc:389]
 * GPU process isn't usable. Goodbye.' ~1.2 s after start) —
 * not product code. Fix 6 added --disable-gpu; CI run 13
 * (46572925622, /tmp/ci13.log ~2247–2281) convicted THAT
 * shape too: with --disable-gpu alone the same error_code=18
 * repeats and the same FATAL lands at 04:32:56.401, ~85 ms
 * after the surface opened. Fix 7 therefore requires the
 * PAIR ['--disable-gpu', '--in-process-gpu'] — in-process GPU
 * leaves no gpu_process_host child to fail. This section pins
 * the constant (exact pair, exact order), the launch site,
 * both runs' FATAL citations, and proves the argv
 * construction against a stand-in exe that records the argv
 * it receives (the pair in positions 0 and 1 of the app
 * args). Never simplify the pair back to one flag. */
async function sectionDisableGpu() {
  console.log('M. tier-(b) fix 6+7 — GPU launch-arg pair (stand-in argv proof)');
  const hostLeg = require('./harness2050-host-leg.cjs');
  ok(Array.isArray(hostLeg.HOST_LAUNCH_ARGS) && hostLeg.HOST_LAUNCH_ARGS.length === 2 &&
     hostLeg.HOST_LAUNCH_ARGS[0] === '--disable-gpu' && hostLeg.HOST_LAUNCH_ARGS[1] === '--in-process-gpu',
    'M: the shared launcher exports HOST_LAUNCH_ARGS === [\'--disable-gpu\', \'--in-process-gpu\'] (single shared constant, exact pair)');
  const hostLegSrc = fs.readFileSync(path.join(__dirname, 'harness2050-host-leg.cjs'), 'utf8');
  ok(hostLegSrc.includes('spawnCaptured(exe, HOST_LAUNCH_ARGS, {') && !hostLegSrc.includes('spawnCaptured(exe, [], {'),
    'M: launchPackagedHost spawns the packaged exe with HOST_LAUNCH_ARGS — no empty-argv launch survives');
  ok(hostLegSrc.includes('gpu_data_manager_impl_private.cc:389') && hostLegSrc.includes('error_code=18') &&
     hostLegSrc.includes('46572925622') && hostLegSrc.includes('--in-process-gpu'),
    'M: the launch site cites BOTH FATALs (run 12 no-flag and run 13 / 46572925622 --disable-gpu-only; gpu_data_manager_impl_private.cc:389 / error_code=18) so the pair is never cleaned up as noise');
  // Behavioural: a stand-in exe records the argv it receives.
  const dir = tmpRoot();
  const recordPath = path.join(dir, 'argv.json');
  const script = path.join(dir, 'stand-in-argv.cjs');
  fs.writeFileSync(script, [
    "require('fs').writeFileSync(" + JSON.stringify(recordPath) + ", JSON.stringify(process.argv.slice(2)));",
    'process.exit(0);',
    '',
  ].join('\n'));
  const capturePath = path.join(dir, 'capture.log');
  const { child } = hostLeg.spawnCaptured(process.execPath, [script, ...hostLeg.HOST_LAUNCH_ARGS],
    { capturePath, env: process.env });
  await new Promise((r) => child.on('exit', r));
  // The stand-in's file write can race the exit event (same
  // settle class as §L): poll briefly for the record instead
  // of reading once.
  for (let i = 0; i < 40 && !fs.existsSync(recordPath); i++) await sleep(100);
  const recorded = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
  ok(recorded.length === 2 && recorded[0] === '--disable-gpu' && recorded[1] === '--in-process-gpu',
    'M: the stand-in exe received argv[0..1] === [\'--disable-gpu\', \'--in-process-gpu\'] in its app argv (launcher argv construction proven)', JSON.stringify(recorded));
  fs.rmSync(dir, { recursive: true, force: true });
}

/* §N — TIER-(B) FIX 8: leg (vii)'s daemon-voice capture +
 * fixture conviction. CI run 14 (46577456286): the real
 * daemon died on a config fatal — its fixture carried
 * `client` with no TLS material, and check_ca_required
 * (options.c, run by options_postprocess BEFORE
 * open_management) fatals with 'You must define CA file
 * (--ca)…' — yet the leg's failure output contained NONE of
 * the daemon's words. The capture half is proven here
 * against a stand-in: a fixture host log whose tailer-shaped
 * lines carry a fatal line; daemonVoiceSection (the exact
 * helper the leg calls) must return that line VERBATIM,
 * scoped to the leg's start offset, and must state an empty
 * result explicitly. The leg-source pins keep the fixture
 * free of the convicted shape. */
function sectionDaemonVoice() {
  console.log('N. tier-(b) fix 8 — openvpn leg daemon-voice capture (stand-in proof) + fixture pins');
  const hostLeg = require('./harness2050-host-leg.cjs');
  ok(typeof hostLeg.daemonVoiceSection === 'function',
    'N: the host-leg launcher exports daemonVoiceSection (the leg\'s daemon-voice capture)');
  const dir = tmpRoot();
  const logPath = path.join(dir, 'service.log');
  const FATAL = 'Options error: You must define CA file (--ca) or CA path (--capath) and/or peer fingerprint verification (--peer-fingerprint)';
  const before = 'ember-service: ovpn-leg stdout: STALE line from an earlier leg run\n';
  fs.writeFileSync(logPath, before);
  const offset = before.length;
  fs.appendFileSync(logPath,
    'ember-service: proc.started name=ovpn-leg pid=4242 exe=C:\\dist\\core\\openvpn\\openvpn.exe\n' +
    'ember-service: ovpn-leg stdout: OpenVPN 2.6.12 [SSL (OpenSSL)]\n' +
    'ember-service: ovpn-leg stdout: ' + FATAL + '\n' +
    'ember-service: proc.exit name=ovpn-leg code=1 lastError="" lastLine=""\n' +
    'ember-service: ovpn-other stdout: a different session line that must not leak in\n');
  const section = hostLeg.daemonVoiceSection({ logPath, offset, needle: 'ovpn-leg' });
  ok(section.includes(FATAL), 'N: the leg failure dump contains the stand-in daemon\'s fatal line VERBATIM', section);
  ok(!section.includes('STALE line'), 'N: the dump is scoped to the leg\'s start offset (no stale lines from earlier runs)');
  ok(!section.includes('ovpn-other'), 'N: the dump is filtered to this session\'s needle (no other session leaks in)');
  const empty = hostLeg.daemonVoiceSection({ logPath, offset, needle: 'ovpn-absent' });
  ok(/no lines matching/.test(empty) && /only surviving copy/.test(empty),
    'N: an empty daemon voice is stated explicitly (the daemon log file is teardown-deleted; the host log is the only surviving copy)');
  const legSrc = fs.readFileSync(path.join(__dirname, 'harness2050-openvpn-leg.cjs'), 'utf8');
  ok(legSrc.includes('daemonVoiceSection') && legSrc.includes('logOffset'),
    'N: the openvpn leg wires the daemon-voice dump into its failure path (scoped offset + section)');
  ok(legSrc.includes("'dev tun', 'proto udp', 'remote 127.0.0.1 9'") && legSrc.includes('ifconfig 10.8.0.2 10.8.0.1'),
    'N: the leg fixture is the minimal mgmt-open config (no TLS mode; ifconfig for the Windows dev-tun rule)');
  ok(!legSrc.includes("'client', 'dev tun'") && legSrc.includes('check_ca_required') && legSrc.includes('You must define CA file'),
    'N: the convicted fixture shape (client with no TLS material) is gone and the conviction is cited at the fixture');
  fs.rmSync(dir, { recursive: true, force: true });
}

/* §O — TIER-(B) FIX 10: leg (vii)'s environment probe.
 * CI run 15 passed leg (vii); run 16 failed it instantly at
 * `tapctl list` with "(output: )" — no exit code, no branch,
 * no way to name the environment. The tier-(b) script now
 * probes the SHIPPED bundle's tapctl before the leg, reports
 * the adapter branch, and throws a NAMED CI limitation when
 * no adapter can be provisioned. These pins keep that shape
 * (the probe itself runs only on the Windows runner). */
function sectionTapctlProbe() {
  console.log('O. tier-(b) fix 10 — openvpn leg environment probe + branch reporting + named CI limitation');
  const ps1 = fs.readFileSync(path.join(__dirname, 'harness2050-tierb.ps1'), 'utf8');
  ok(ps1.includes("Join-Path $InstallRoot 'openvpn\\tapctl.exe'"),
    'O: the probe runs the SHIPPED bundle\'s tapctl.exe (the exact binary the manager runs), not a system copy');
  ok(ps1.includes('& $tapctl list') && ps1.includes('$attempt -le 5'),
    'O: the probe retries tapctl list (bounded) — SetupAPI enumeration is environment-sensitive (run 15 pass vs run 16 fail)');
  ok(ps1.includes("& $tapctl create --hwid wintun --name 'Ralysnd Ember OpenVPN'") || ps1.includes("create --hwid wintun --name 'Ralysnd Ember OpenVPN'"),
    'O: the probe provisions with the manager\'s own create command (wintun, the exact adapter name)');
  ok(ps1.includes("'pre-existing adapter'") && ps1.includes("'created adapter'"),
    'O: the probe names both adapter branches (pre-existing / created)');
  ok((ps1.match(/CI LIMITATION \(named, fix 10\)/g) || []).length >= 3,
    'O: every unprovisionable outcome throws the NAMED CI limitation (missing tapctl / create failure / enumeration failure) — never an opaque refusal, never a silent skip');
  ok(ps1.includes('$env:EMBER2050_OVPN_BRANCH = $branch'),
    'O: the branch is handed to the leg (EMBER2050_OVPN_BRANCH)');
  const legSrc = fs.readFileSync(path.join(__dirname, 'harness2050-openvpn-leg.cjs'), 'utf8');
  ok(legSrc.includes('EMBER2050_OVPN_BRANCH') && legSrc.includes('adapter branch: '),
    'O: the leg reports the adapter branch it exercised (and says so when the probe was absent)');
  ok(legSrc.includes('adapter branch: \' + branch'),
    'O: the leg\'s PASS line carries the branch — a green run states its environment');
}

/* §P — TIER-(B) FIX 13: the warm-up hands over a STABLE
 * enumeration state. CI run 19 (46608437974): fix 10's
 * warm-up probe + create succeeded ('created adapter'
 * 09:07:59.226) yet ~0.4 s later the manager's FIRST
 * `tapctl list` exited 1 with NO output — one success was
 * not a stable state (leading hypothesis: PnP enumeration
 * still settling after a fresh create). The warm-up now
 * polls until K consecutive successes after provisioning,
 * on BOTH branches. The PRODUCT is untouched by design:
 * the manager's refusal stays single-attempt Go parity
 * (fix 10) and the leg never retries ovpn.start — both
 * pinned below so a future "helpful retry" fails here.
 * The function's streak/budget behaviour itself is proven
 * locally by driving the AST-extracted function against a
 * fake tapctl (see 2050-fix-round-1.md, Fix 13). */
function sectionTapctlStability() {
  console.log('P. tier-(b) fix 13 — warm-up stability contract (K consecutive successes) + product stays single-attempt');
  const ps1 = fs.readFileSync(path.join(__dirname, 'harness2050-tierb.ps1'), 'utf8');
  ok(ps1.includes('function Wait-TapctlEnumerationStable'),
    'P: the warm-up\'s stability phase is the named harness function Wait-TapctlEnumerationStable');
  ok(ps1.includes('[int]$Need = 5') && ps1.includes('[int]$BudgetSeconds = 90'),
    'P: the stability contract defaults are K=5 consecutive successes inside a bounded 90 s budget');
  const fnStart = ps1.indexOf('function Wait-TapctlEnumerationStable');
  const fnEnd = ps1.indexOf('function Leg-OpenVpnDaemon');
  const fnBody = ps1.slice(fnStart, fnEnd);
  ok(fnBody.includes('$streak++') && (fnBody.match(/\$streak = 0/g) || []).length >= 2,
    'P: a failed probe RESETS the consecutive-success streak (init + reset assignments both present)');
  ok(fnBody.includes('Start-Sleep -Seconds 1'),
    'P: stability probes are spaced >=1 s apart (a real settling window, not a burst)');
  ok(fnBody.includes('CI LIMITATION (named, fix 10)') && fnBody.includes('never stabilised after provisioning'),
    'P: budget exhaustion throws the NAMED fix-10 CI limitation, extended to name instability-after-provisioning');
  const idxCall = ps1.indexOf('Wait-TapctlEnumerationStable -Tapctl $tapctl');
  ok(idxCall > ps1.indexOf('tapctl list failed on all 5 attempts') && idxCall < ps1.indexOf('$env:EMBER2050_OVPN_BRANCH = $branch'),
    'P: the stability phase runs AFTER provisioning resolves (both branches converge there) and BEFORE the branch hand-off (EMBER2050_OVPN_BRANCH), which is otherwise unchanged');
  ok((ps1.match(/CI LIMITATION \(named, fix 10\)/g) || []).length >= 4,
    'P: every unprovisionable/unstable outcome throws the NAMED CI limitation (missing tapctl / create failure / enumeration failure / instability) — never a silent skip');
  const mgrSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'openvpn-manager.js'), 'utf8');
  ok((mgrSrc.match(/this\.tapctlRunner\(/g) || []).length === 3 &&
     mgrSrc.includes("throw new Error(tapctlFailureText('tapctl list', listed))"),
    'P: the PRODUCT stays single-attempt — openvpn-manager has exactly 3 tapctl call sites (list/create/relist) and a list failure still throws the refusal immediately (no retry loop added)');
  const legSrc = fs.readFileSync(path.join(__dirname, 'harness2050-openvpn-leg.cjs'), 'utf8');
  ok((legSrc.match(/callOk\('ovpn\.start'/g) || []).length === 1,
    'P: the leg still calls ovpn.start exactly once — no leg-side retry of the refusal (the refusal assertion is a tooth)');
}

(async () => {
  try {
    await sectionInert();
    await sectionSurface();
    await sectionSeam();
    sectionTierB();
    await sectionSurfaceWait();
    sectionLanternFence();
    await sectionLanternPoll();
    await sectionLanternDeath();
    await sectionStderrCapture();
    await sectionDisableGpu();
    sectionDaemonVoice();
    sectionTapctlProbe();
    sectionTapctlStability();
  } catch (e) {
    fails++;
    console.log('FAIL suite crashed :: ' + ((e && e.stack) || e));
  }
  console.log('harness2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
