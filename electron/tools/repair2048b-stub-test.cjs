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
const { startStubHost } = require('./http-stub-host.cjs');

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
const mozStartSlice = sliceOf(ctrlSrc, 'class MozillaController', 'async ensureCoreRunning');
check('MozillaController.start spawns with stdin:true + workDir (core exe dir)',
  /stdin:\s*true/.test(mozStartSlice) && /workDir:/.test(mozStartSlice), mozStartSlice.slice(0, 300));
check('MozillaController records the prepared dashboard listen as its dashboard base',
  /prep\.listen/.test(mozStartSlice) && /dashboardBase/.test(mozStartSlice));
const mozClassSlice = sliceOf(ctrlSrc, 'class MozillaController', '/* ---------- V2Ray traffic accounting poller');
/* BUILD 2056 (adversarial round 2, L2) — SUPERSEDES the 2048
 * "stop closes stdin before proc.stop" lock: the renderer
 * pre-close raced the host's exit-cause mark, so stop() now
 * goes straight to super.stop() (whose host path closes stdin
 * itself, after marking hostStopped). Assert the NEW shape:
 * MozillaController.stop issues NO proc.close-stdin svc call
 * and ends in super.stop(). */
const mozStopSlice = sliceOf(mozClassSlice, 'async stop()', '/* The proven spawn shape');
check('MozillaController.stop issues NO renderer proc.close-stdin before super.stop() (BUILD 2056 L2 — the host closes stdin inside proc.stop, after its hostStopped mark)',
  /async stop\(\)/.test(mozClassSlice) &&
  !/svc\('proc\.close-stdin'/.test(mozStopSlice) &&
  /return super\.stop\(\)/.test(mozStopSlice), mozStopSlice.slice(-600));
check('Mozilla sessionLink builds the URL from the prepared dashboard base, not the hard-coded one',
  /this\.dashboardBase/.test(sliceOf(ctrlSrc, 'async sessionLink()', '/* Start ONLY the core process')));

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
    await startStubHost({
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
      mozillaDashboard: async (opts) => {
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
      },
    });
    eval(ctrlSrc);
    const EC = global.window.EmberControllers;
    check('controllers load under the stub', !!EC && !!EC.controllers && !!EC.controllers.mozilla);
    const moz = EC.controllers.mozilla;
    /* --- mozilla spawn shape --- */
    await moz.start([], null, { proxyMode: true });
    const mStart = calls.find(c => c[0] === 'proc.start' && c[1].name === 'mozilla');
    R.mozStart = mStart ? mStart[1] : null;
    R.mozBase = moz.dashboardBase;
    R.mozLink = await moz.sessionLink();
    calls.length = 0;
    await moz.stop();
    R.mozStopOrder = calls.map(c => c[0]);
    /* ensureCoreRunning spawn shape — fresh-instance semantics
     * on the singleton: reset the prepared-session markers. */
    moz.dashboardBase = 'http://127.0.0.1:10820';
    moz._corePreparedSession = false;
    calls.length = 0;
    await moz.ensureCoreRunning();
    const eStart = calls.find(c => c[0] === 'proc.start' && c[1].name === 'mozilla');
    R.mozEnsureStart = eStart ? eStart[1] : null;
    R.mozEnsureBase = moz.dashboardBase;
  } catch (e) { check('controllers harness ran', false, String(e && e.stack || e)); }

  check('mozilla proc.start carries stdin:true (real pipe for watchParent)',
    !!R.mozStart && R.mozStart.stdin === true, JSON.stringify(R.mozStart));
  check('mozilla proc.start carries workDir = the core exe directory',
    !!R.mozStart && R.mozStart.workDir === 'C:\\app\\core', JSON.stringify(R.mozStart && R.mozStart.workDir));
  check('mozilla proc.start args unchanged (-app -data-dir <prep dir>)',
    !!R.mozStart && JSON.stringify(R.mozStart.args) === JSON.stringify(['-app', '-data-dir', 'C:\\ud']),
    JSON.stringify(R.mozStart && R.mozStart.args));
  check('mozilla dashboard base follows the PREPARED listen (10821, not 10820)',
    R.mozBase === 'http://127.0.0.1:10821', String(R.mozBase));
  check('mozilla session link opens on the prepared port',
    R.mozLink === 'http://127.0.0.1:10821/app/login/abc123', String(R.mozLink));
  check('mozilla stop: NO proc.close-stdin precedes proc.stop (BUILD 2056 L2 supersedes the 2048 polite-stop-first lock — proc.stop\u2019s host path closes stdin after marking hostStopped)',
    Array.isArray(R.mozStopOrder) && R.mozStopOrder.indexOf('proc.stop') >= 0 &&
    R.mozStopOrder.indexOf('proc.close-stdin') === -1,
    JSON.stringify(R.mozStopOrder));
  check('mozilla ensureCoreRunning spawns with stdin:true + workDir too',
    !!R.mozEnsureStart && R.mozEnsureStart.stdin === true && R.mozEnsureStart.workDir === 'C:\\app\\core',
    JSON.stringify(R.mozEnsureStart));
  check('mozilla ensureCoreRunning records the prepared dashboard base',
    R.mozEnsureBase === 'http://127.0.0.1:10821', String(R.mozEnsureBase));



  console.log('---');
  console.log(count + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
