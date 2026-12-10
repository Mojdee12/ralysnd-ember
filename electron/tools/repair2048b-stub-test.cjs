'use strict';
/* Repair-2048 fix-round F stub test (Electron shell):
 *  1  Mozilla spawn shape (old Flutter host contract,
 *     app/lib/core/core_process.dart): proc.start for the core
 *     carries stdin:true (a real pipe — the core's watchParent
 *     polite-stop / parent-death watch only engages when its
 *     stdin is a pipe, core/internal/desktop/app.go) AND
 *     workDir = the core executable's directory (never the
 *     SYSTEM service's System32 cwd). Stop closes stdin FIRST
 *     (proc.close-stdin) before proc.stop — the old host's
 *     stop() shape. [BUILD 2056 round-2 L2 SUPERSESSION: the
 *     renderer pre-close is REMOVED — it raced the host's
 *     WS-E2 exit-cause mark (the core could exit on the
 *     pre-close before proc.stop's _stopRec marked the record
 *     hostStopped, painting a user stop 'Failed'); the polite
 *     stdin close now happens host-side inside proc.stop,
 *     after the mark. The two locks below assert the NEW
 *     order. The stdin:true pipe itself is unmoved.]
 *  2  Mozilla dashboard port move (old host _moveApi): main's
 *     ember:prepareMozillaData bind-tests the configured port,
 *     moves dashboard.listen up (max 3 moves) when taken, and
 *     returns the chosen listen; net:httpLocal + shell:open +
 *     the renderer's session link all use the ACTUAL port.
 *
 * Run: node electron/tools/repair2048b-stub-test.cjs
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * main-side locks read the real host functions (prepareMozillaData
 * / mozillaDashboard / shellOpen) and the controllers harness
 * drives the REAL HTTP API server (shared http-stub-host.cjs)
 * with the fake core behind its mozillaDashboard dep, using the
 * EC.controllers.mozilla singleton. */
const fs = require('fs');
const path = require('path');
const net = require('net');
const { startStubHost, buildStubMozillaDriverApi } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');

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

/* ================= static: controllers ================= */
const procStartSlice = sliceOf(ctrlSrc, 'class ProcEngine', '/* sing-box second core');
check('ProcEngine.start passes opts.stdin through to proc.start params',
  /opts\.stdin/.test(procStartSlice) && /params\.stdin\s*=\s*true/.test(procStartSlice), procStartSlice.slice(0, 400));
check('ProcEngine.start feeds config ONLY when a config text was given (stdin pipe alone never feeds)',
  /params\.stdin && configText/.test(procStartSlice));
/* BUILD 2060: the spawn shape moved OUT of the renderer — the
 * driver owns it (MozillaCoreProcess._start in
 * host/mozilla-arman-driver.js) and the prepared listen is
 * re-aimed by main.js's mozillaEnsureCore. The adapter never
 * spawns and holds no dashboardBase. */
const driverSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'mozilla-arman-driver.js'), 'utf8').replace(/\r\n/g, '\n');
const mozStartSlice = sliceOf(driverSrc, 'async _start()', 'this._running = true;');
check('BUILD 2060 — the driver spawns the core with [-app, -data-dir, <dataDir>] and a real stdin pipe (the parent-death leash)',
  /MOZILLA_ARMAN\.coreArgv/.test(mozStartSlice) && /this\.dataDir/.test(mozStartSlice) && /stdio: \['pipe'/.test(mozStartSlice), mozStartSlice.slice(0, 300));
check('BUILD 2060 — main.js mozillaEnsureCore re-aims the dashboard base at the listen the driver settled on (prepared-listen rule)',
  /currentMozillaListen = await MozillaCoreLocator\.dashboardListen/.test(mainSrc));
const mozClassSlice = sliceOf(ctrlSrc, 'class MozillaController', '/* ---------- V2Ray traffic accounting poller');
/* BUILD 2060 — SUPERSEDES the 2048 "stop closes stdin before
 * proc.stop" lock AND the 2056 L2 super.stop() shape: the core
 * is driver-owned and STAYS RUNNING across disconnects (arman
 * semantics, D-I4). The adapter's stop() raises no proc call
 * at all — it stops the TUN bridge and tells the driver to
 * disconnect the proxy (setOn(false)); the core process is
 * stopped only by the driver's polite stop (proc.stop mozilla
 * in main.js) or at quit. Assert the NEW shape. */
const mozStopSlice = sliceOf(mozClassSlice, 'async stop()', '/* ---------- remaining inner-controller delegations');
check('BUILD 2060 — MozillaController.stop issues NO proc.* call (no proc.close-stdin, no proc.stop); it stops the TUN bridge and disconnects via the driver (core stays running, D-I4)',
  /async stop\(\)/.test(mozClassSlice) &&
  !/proc\.close-stdin/.test(mozStopSlice) && !/proc\.stop/.test(mozStopSlice) &&
  /tun\.stop/.test(mozStopSlice) && /disconnect\(\)/.test(mozStopSlice), mozStopSlice.slice(-600));
check('BUILD 2060 — Mozilla sessionLink delegates to the driver, which builds the full URL from the settled base (no hard-coded dashboard base in the renderer)',
  /this\._arman\(\)\.sessionLink\(\)/.test(sliceOf(ctrlSrc, 'async sessionLink()', '/* Start ONLY the core process')) &&
  /return this\.endpoint\.baseUri/.test(driverSrc) && /answer\.path/.test(driverSrc));

/* ================= static: main port move ================= */
const prepHandler = sliceOf(mainSrc, 'async function prepareMozillaData()', '/* Lantern data-dir');
check('prepareMozillaData uses the port-move chooser', prepHandler.includes('mozillaChooseListen'), prepHandler.slice(0, 300));
check('prepareMozillaData returns the chosen listen address', /listen:/.test(prepHandler) || /listen,/.test(prepHandler));
const httpLocalSlice = sliceOf(mainSrc, 'async function mozillaDashboard(opts)', '/* BUILD 2055 (WS1)');
check('mozillaDashboard fetches via the DYNAMIC mozilla base (prepared port), not the hard-coded const',
  httpLocalSlice.includes('mozillaApiBase()'), httpLocalSlice.slice(0, 300));
const shellOpenSlice = sliceOf(mainSrc, 'async function shellOpen(url)', 'function appMeta()');
check('shellOpen sign-in link check uses the DYNAMIC dashboard port',
  /mozillaDashboardPort\(\)/.test(shellOpenSlice), shellOpenSlice.slice(0, 300));

/* ================= main port helpers (behavioural) ================= */
const helpersChunk = sliceOf(mainSrc, '/* Mozilla dashboard port helpers (BUILD 2048 fix-round F)',
  '/* Mozilla data-dir preparation');
const MH = {};
(async () => {
  try {
    check('mozilla port helpers chunk extracted', helpersChunk.length > 200, String(helpersChunk.length));
    if (helpersChunk.length > 200) {
      const driver = `
        MH.portOf = mozillaPortOf('127.0.0.1:10820');
        MH.portOfBad = mozillaPortOf('garbage');
        MH.withPort = mozillaWithPort('127.0.0.1:10820', 10823);
        MH.free = await mozillaChooseListen('127.0.0.1:10820', async () => true);
        MH.moved = await mozillaChooseListen('127.0.0.1:10820', async p => p >= 10822);
        MH.exhausted = await mozillaChooseListen('127.0.0.1:10820', async () => false);
        MH.isFreeType = typeof mozillaPortIsFree;
      `;
      await eval('(async () => {' + helpersChunk + '\n' + driver + '\n})()');
      // Real bind test: occupy a port, the tester must say taken; a free one must say free.
      const srv = net.createServer();
      await new Promise(r => srv.listen(0, '127.0.0.1', r));
      const takenPort = srv.address().port;
      const portIsFree = eval(helpersChunk + '\n;mozillaPortIsFree');
      MH.realTaken = await portIsFree(takenPort);
      srv.close();
      await new Promise(r => setTimeout(r, 30));
      MH.realFree = await portIsFree(takenPort);
    }
  } catch (e) { check('mozilla port helpers harness ran', false, String(e && e.stack || e)); }
  check('mozillaPortOf parses the port', MH.portOf === 10820, String(MH.portOf));
  check('mozillaPortOf rejects garbage', MH.portOfBad === null, String(MH.portOfBad));
  check('mozillaWithPort replaces only the port', MH.withPort === '127.0.0.1:10823', String(MH.withPort));
  check('chooseListen keeps a free port unchanged', MH.free === '127.0.0.1:10820', String(MH.free));
  check('chooseListen moves up past taken ports', MH.moved === '127.0.0.1:10822', String(MH.moved));
  check('chooseListen gives up (null) after 3 moves when all taken', MH.exhausted === null, String(MH.exhausted));
  check('mozillaPortIsFree: a really-bound port reads taken', MH.realTaken === false, String(MH.realTaken));
  check('mozillaPortIsFree: a released port reads free', MH.realFree === true, String(MH.realFree));

  /* ================= controllers harness ================= */
  const R = {};
  try {
    const calls = [];
    let mozRunning = false;
    let mozTraffic = 0;
    const svcImpl = async (method, params) => {
      calls.push([method, params]);
      switch (method) {
        case 'shell.log': return { ok: true };
        case 'proc.start':
          if (params.name === 'mozilla') mozRunning = true;
          return { ok: true };
        case 'proc.state':
          if (params.name === 'mozilla') return { running: mozRunning };
          return { running: true };
        case 'proc.stop':
          if (params.name === 'mozilla') mozRunning = false;
          return { ok: true };
        case 'proc.close-stdin': return { ok: true };
        case 'tun.start': return { ok: true };
        case 'tun.state': return { state: 'up' };
        default: return { ok: true };
      }
    };
    /* BUILD 2059 (R-HTTP): the full controllers.js under the
     * REAL HTTP API server; the fake core answers behind the
     * mozillaDashboard dep. */
    global.window = { __appRoot: 'C:\\app', __emberSettings: {} };
/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
    /* BUILD 2060: the canned dashboard fn is hoisted so the
     * driver-api override (below) can share it. */
    const mozillaDashboardFn = async (opts) => {
        if (opts.path === '/api/status') {
          mozTraffic += 500;
          return { status: 200, json: {
            accounts: { total: 1 }, active_account: { id: 'a1' },
            pass_expires_at: Math.floor(Date.now() / 1000) + 3600,
            proxy: { upstream: 'muc139.phi.network.mozilla.com' },
            pass: { accepting: true, reason: '', last_error: '' },
            traffic: { up: mozTraffic, down: mozTraffic * 2, direct_up: 0, direct_down: 0 },
          } };
        }
        return { status: 200, json: { path: '/app/login/abc123' } };
    };
    const host = await startStubHost({
      hostCall: svcImpl,
      meta: async () => ({ userData: 'C:\\ud' }),
      storeGet: async () => null,
      storeSet: async () => {},
      tcpPing: async () => ({ ok: true, ms: 1 }),
      speedTest: async () => ({ ok: true, bytes: 10, ms: 1 }),
      fetchText: async () => ({ ok: true, text: 'x' }),
      prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10821' }),
      /* BUILD 2054 fixture update: /api/status answers the
       * REAL StatusView shape (the fields the shipped core
       * carries — traffic routed counters, pass.accepting,
       * proxy.upstream). The 2054 traffic proof reads them on
       * every Mozilla start; the pre-2054 universal {path}
       * answer modelled a core holding no session, which the
       * proof now honestly refuses. Counters grow per read —
       * a healthy core's session carries bytes. */
      /* BUILD 2060: the ensure-core answer + the driver api are
       * aimed at the PREPARED listen (10821), as the real
       * main.js re-aims at the driver's settled listen. */
      mozillaEnsureCore: async () => ({ ok: true, base: 'http://127.0.0.1:10821', owned: true }),
      mozillaDriverApi: async () => buildStubMozillaDriverApi(mozillaDashboardFn, 'http://127.0.0.1:10821'),
      mozillaDashboard: mozillaDashboardFn,
    });
    eval(ctrlSrc);
    const EC = global.window.EmberControllers;
    check('controllers load under the stub', !!EC && !!EC.controllers && !!EC.controllers.mozilla);
    const moz = EC.controllers.mozilla;
    /* --- BUILD 2060: the driver-owned connect --- */
    await moz.start([], null, { proxyMode: true });
    R.mozStartEnsureCalls = host.calls.filter(c => c.method === 'POST' && c.path === '/api/mozilla/ensure-core').length;
    R.mozProcStarts = calls.filter(c => c[0] === 'proc.start' && c[1].name === 'mozilla').length;
    R.mozWord = EC.engineState.get('mozilla');
    R.mozLink = await moz.sessionLink();
    /* The settled base, derived from the link the driver built
     * (base + path) — it must be the prepared listen, 10821. */
    R.mozBase = typeof R.mozLink === 'string' ? R.mozLink.replace('/app/login/abc123', '') : null;
    /* REGRESSION LOCK (BUILD 2060, traffic-proof shape): the
     * inner controller requires proof.ok === true — a bare
     * StatusView fails every connect. Call the dep directly. */
    moz._connectProxyMode = true;
    R.mozProof = await moz._trafficProofConnect();
    calls.length = 0;
    host.calls.length = 0;
    await moz.stop();
    R.mozStopOrder = calls.map(c => c[0]);
    R.mozStopPower = host.calls.filter(c => c.method === 'POST' && c.path === '/api/mozilla/set-power').map(c => c.body && c.body.on);
    R.mozStopWord = EC.engineState.get('mozilla');
    /* ensureCoreRunning shape — the adapter polls the typed
     * route and returns its answer. */
    calls.length = 0;
    host.calls.length = 0;
    R.mozEnsure = await moz.ensureCoreRunning();
    R.mozEnsureCalls = host.calls.filter(c => c.method === 'POST' && c.path === '/api/mozilla/ensure-core').length;
  } catch (e) { check('controllers harness ran', false, String(e && e.stack || e)); }

  check('BUILD 2060 — mozilla start goes through ensure-core (typed route) and earns Connected with NO proc.start',
    R.mozStartEnsureCalls >= 1 && R.mozProcStarts === 0 && R.mozWord === 'Connected',
    'ensure-core calls=' + R.mozStartEnsureCalls + ' proc.starts=' + R.mozProcStarts + ' word=' + R.mozWord);
  check('BUILD 2060 — the renderer never spawns the core (the driver owns the spawn, locked statically above)',
    R.mozProcStarts === 0, 'proc.starts=' + R.mozProcStarts);
  check('BUILD 2060 — the settled base follows the PREPARED listen (10821, not 10820)',
    R.mozBase === 'http://127.0.0.1:10821', String(R.mozBase));
  check('mozilla session link opens on the prepared port',
    R.mozLink === 'http://127.0.0.1:10821/app/login/abc123', String(R.mozLink));
  check('BUILD 2060 — the traffic-proof dep returns {ok:true} (the inner controller requires proof.ok === true; a bare StatusView fails every connect)',
    !!R.mozProof && R.mozProof.ok === true, JSON.stringify(R.mozProof && { ok: R.mozProof.ok }));
  check('BUILD 2060 — mozilla stop issues NO proc.* call (no proc.stop, no proc.close-stdin, no proc.start); it powers the proxy off through the typed route and settles Idle (core stays running, D-I4)',
    Array.isArray(R.mozStopOrder) && R.mozStopOrder.indexOf('proc.stop') === -1 &&
    R.mozStopOrder.indexOf('proc.close-stdin') === -1 && R.mozStopOrder.indexOf('proc.start') === -1 &&
    R.mozStopPower.indexOf(false) >= 0 && R.mozStopWord === 'Idle',
    JSON.stringify(R.mozStopOrder) + ' power=' + JSON.stringify(R.mozStopPower) + ' word=' + R.mozStopWord);
  check('BUILD 2060 — mozilla ensureCoreRunning polls the typed route and returns its answer (ok + the prepared base)',
    !!R.mozEnsure && R.mozEnsure.ok === true && R.mozEnsure.base === 'http://127.0.0.1:10821' && R.mozEnsureCalls >= 1,
    JSON.stringify(R.mozEnsure));



  console.log('---');
  console.log(count + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
