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
 *  3  Psiphon config alignment (MLMVPN study §2.1/§2.3):
 *     EstablishTunnelTimeoutSeconds 0, DeviceRegion IR,
 *     Preferred-form alternate DNS (probability 1.0, attempts
 *     2), emit flags true, ConnectionWorkerPoolSize 12, and
 *     every pre-existing key preserved.
 *  4  Psiphon protocol ladder: per-rung LimitTunnelProtocols
 *     config variants (tunnel-core config.go schema), staged +
 *     spawned sequentially under the existing Tunnels>=1 +
 *     fetch honesty gate, bounded budgets.
 *
 * Run: node electron/tools/repair2048b-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const net = require('net');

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
const procStartSlice = sliceOf(ctrlSrc, 'class ProcEngine', '/* ---------- Psiphon');
check('ProcEngine.start passes opts.stdin through to proc.start params',
  /opts\.stdin/.test(procStartSlice) && /params\.stdin\s*=\s*true/.test(procStartSlice), procStartSlice.slice(0, 400));
check('ProcEngine.start feeds config ONLY when a config text was given (stdin pipe alone never feeds)',
  /params\.stdin && configText/.test(procStartSlice));
const mozStartSlice = sliceOf(ctrlSrc, 'class MozillaController', 'async ensureCoreRunning');
check('MozillaController.start spawns with stdin:true + workDir (core exe dir)',
  /stdin:\s*true/.test(mozStartSlice) && /workDir:/.test(mozStartSlice), mozStartSlice.slice(0, 300));
check('MozillaController records the prepared dashboard listen as its dashboard base',
  /prep\.listen/.test(mozStartSlice) && /dashboardBase/.test(mozStartSlice));
const mozClassSlice = sliceOf(ctrlSrc, 'class MozillaController', 'class UrEngineController');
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

/* ================= static: psiphon config ================= */
const psiCfgSlice = sliceOf(ctrlSrc, 'function buildPsiphonConfig', 'function parsePsiphonNotice');
check('buildPsiphonConfig: EstablishTunnelTimeoutSeconds is 0 (core never self-terminates)',
  /EstablishTunnelTimeoutSeconds:\s*0/.test(psiCfgSlice));
check('buildPsiphonConfig: no stale 120 timeout remains',
  !/EstablishTunnelTimeoutSeconds:\s*120/.test(psiCfgSlice));

/* ================= static: main port move ================= */
const prepHandler = sliceOf(mainSrc, "ipcMain.handle('ember:prepareMozillaData'", '/* Lantern data-dir');
check('prepareMozillaData uses the port-move chooser', prepHandler.includes('mozillaChooseListen'), prepHandler.slice(0, 300));
check('prepareMozillaData returns the chosen listen address', /listen:/.test(prepHandler) || /listen,/.test(prepHandler));
const httpLocalSlice = sliceOf(mainSrc, "ipcMain.handle('net:httpLocal'", "ipcMain.handle('net:speedTest'");
check('net:httpLocal fetches via the DYNAMIC mozilla base (prepared port), not the hard-coded const',
  httpLocalSlice.includes('mozillaApiBase()'), httpLocalSlice.slice(0, 300));
const shellOpenSlice = sliceOf(mainSrc, "ipcMain.handle('shell:open'", "ipcMain.handle('ember:aetherIdentityExists'");
check('shell:open sign-in link check uses the DYNAMIC dashboard port',
  /mozillaDashboardPort\(\)/.test(shellOpenSlice), shellOpenSlice.slice(0, 300));

/* ================= main port helpers (behavioural) ================= */
const helpersChunk = sliceOf(mainSrc, '/* Mozilla dashboard port helpers (BUILD 2048 fix-round F)',
  "ipcMain.handle('ember:prepareMozillaData'");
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
  const chunks = [
    sliceOf(ctrlSrc, 'function exePath', 'const TUN_EXE') + "const TUN_EXE = 'ember-tun-bridge.exe';",
    sliceOf(ctrlSrc, 'const STAGES', 'class EngineState'),
    sliceOf(ctrlSrc, 'class EngineState', 'class ProcEngine'),
    sliceOf(ctrlSrc, 'class ProcEngine', '/* ---------- Psiphon'),
    sliceOf(ctrlSrc, 'const PSIPHON_HTTP_PORT', 'class PsiphonEngine'),
    sliceOf(ctrlSrc, 'class PsiphonEngine', '/* sing-box second core'),
    sliceOf(ctrlSrc, 'function warpConfigFromProfile', 'class WarpProfileEngine'),
    sliceOf(ctrlSrc, 'const MOZILLA_DASHBOARD_BASE', '/* URnetwork REAL SDK engine'),
  ];
  check('all controller chunks extracted', chunks.every(s => s.length > 60),
    chunks.map(s => s.length).join(','));
  const R = {};
  if (chunks.every(s => s.length > 60)) {
    try {
      const calls = [];
      const stagedTexts = [];
      let mozRunning = false;
      let mozTraffic = 0;
      let psiRunning = false;
      let psiEng = null;
      const svcImpl = async (method, params) => {
        calls.push([method, params]);
        switch (method) {
          case 'shell.log': return { ok: true };
          case 'proc.start':
            if (params.name === 'mozilla') mozRunning = true;
            if (params.name === 'psiphon') { psiRunning = true; setTimeout(() => {
              if (psiEng) psiEng.onOutput('{"noticeType":"Tunnels","data":{"count":1}}');
            }, 30); }
            return { ok: true };
          case 'proc.state':
            if (params.name === 'mozilla') return { running: mozRunning };
            // BUILD 2048 (S-3c): the ladder polls the previous rung's
            // death before spawning the next — model liveness honestly
            // (the real service's proc.stop returns only once the
            // child is dead), as the mozilla cases above already do.
            if (params.name === 'psiphon') return { running: psiRunning };
            return { running: true };
          case 'proc.stop':
            if (params.name === 'mozilla') mozRunning = false;
            if (params.name === 'psiphon') psiRunning = false;
            return { ok: true };
          case 'proc.close-stdin': return { ok: true };
          case 'tun.start': return { ok: true };
          case 'tun.state': return { state: 'up' };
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
          speedTest: async () => (stagedTexts.length >= 2 ? { ok: true, bytes: 10, ms: 1 } : { ok: false, error: 'rung fetch failed' }),
          fetchText: async () => ({ ok: true, text: 'x' }),
          prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10821' }),
          stagePsiphon: async text => {
            stagedTexts.push(text);
            return { ok: true, dataDir: 'C:\\ud\\psiphon', configPath: 'C:\\ud\\psiphon\\psiphon.config',
              serverListPath: 'C:\\ud\\psiphon\\server_entries.txt' };
          },
          /* BUILD 2054 fixture update: /api/status answers the
           * REAL StatusView shape (the fields the shipped core
           * carries — traffic routed counters, pass.accepting,
           * proxy.upstream; harness2054 leg A1 pins them on the
           * binary). The 2054 traffic proof reads them on every
           * Mozilla start; the pre-2054 universal {path} answer
           * modelled a core holding no session, which the proof
           * now honestly refuses. Counters grow per read — a
           * healthy core's session carries bytes. */
          httpLocal: async (method, p) => {
            if (p === '/api/status') {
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
          onEvent: () => {},
        },
      };
      const driver = `
        /* --- psiphon config alignment (pure) --- */
        const cfg = buildPsiphonConfig('C:\\\\ud\\\\psiphon', 10811);
        R.psiTimeout = cfg.EstablishTunnelTimeoutSeconds;
        R.psiRegion = cfg.DeviceRegion;
        R.psiPrefServers = cfg.DNSResolverPreferredAlternateServers;
        R.psiPrefProb = cfg.DNSResolverPreferAlternateServerProbability;
        R.psiPrefAttempts = cfg.DNSResolverAttemptsPerPreferredServer;
        R.psiPlainAlt = cfg.DNSResolverAlternateServers;
        R.psiEmit = [cfg.EmitDiagnosticNotices, cfg.EmitDiagnosticNetworkParameters,
          cfg.EmitServerAlerts, cfg.EmitBytesTransferred];
        R.psiPool = cfg.ConnectionWorkerPoolSize;
        R.psiPreserved = cfg.FrontedMeekCDNScanUseBuiltInSpec === true &&
          cfg.PropagationChannelId === 'FFFFFFFFFFFFFFFF' && cfg.SponsorId === '1111111111111111' &&
          cfg.LocalSocksProxyPort === 10811 && cfg.LocalHttpProxyPort === 11811 &&
          Array.isArray(cfg.RemoteServerListURLs) && cfg.RemoteServerListURLs.length === 4;
        const rungCfg = buildPsiphonConfig('C:\\\\ud\\\\psiphon', 10811, ['OSSH', 'QUIC-OSSH']);
        R.psiRungLimit = rungCfg.LimitTunnelProtocols;
        R.psiBaseLimit = cfg.LimitTunnelProtocols;
        R.rungs = (typeof PSIPHON_RUNGS !== 'undefined') ? PSIPHON_RUNGS : null;
        /* --- WARP mint: AWG junk lines (fix-round E/F) --- */
        R.warpConfAwg = warpConfigFromProfile({ privateKey: 'PK', addressV4: '172.16.0.2',
          peerPublicKey: 'PP', endpoint: '162.159.192.1:2408', awgJc: 5, awgJmin: 40, awgJmax: 70 });
        R.warpConfPlain = warpConfigFromProfile({ privateKey: 'PK', addressV4: '172.16.0.2',
          peerPublicKey: 'PP', endpoint: '162.159.192.1:2408' });
        /* --- mozilla spawn shape --- */
        const moz = new MozillaController();
        await moz.start([], null, { proxyMode: true });
        const mStart = calls.find(c => c[0] === 'proc.start' && c[1].name === 'mozilla');
        R.mozStart = mStart ? mStart[1] : null;
        R.mozBase = moz.dashboardBase;
        R.mozLink = await moz.sessionLink();
        calls.length = 0;
        await moz.stop();
        R.mozStopOrder = calls.map(c => c[0]);
        /* ensureCoreRunning spawn shape */
        const moz2 = new MozillaController();
        calls.length = 0;
        await moz2.ensureCoreRunning();
        const eStart = calls.find(c => c[0] === 'proc.start' && c[1].name === 'mozilla');
        R.mozEnsureStart = eStart ? eStart[1] : null;
        R.mozEnsureBase = moz2.dashboardBase;
        /* --- psiphon ladder: rung 1 fails its fetch, rung 2 lands --- */
        const psi = new PsiphonEngine();
        psiEng = psi;
        psi.ladderRungs = [
          { name: 'test-ossh', protocols: ['OSSH'], budgetMs: 7000 },
          { name: 'test-all', protocols: null, budgetMs: 30000 },
        ];
        calls.length = 0; stagedTexts.length = 0;
        await psi.start([], null, { proxyMode: true });
        R.psiWord = engineState.get('psiphon');
        R.psiStageCount = stagedTexts.length;
        R.psiRung1 = stagedTexts[0] ? JSON.parse(stagedTexts[0]).LimitTunnelProtocols : 'missing';
        R.psiRung2Limit = stagedTexts[1] ? JSON.parse(stagedTexts[1]).LimitTunnelProtocols : 'missing';
        R.psiStarts = calls.filter(c => c[0] === 'proc.start' && c[1].name === 'psiphon').length;
      `;
      const controllers = {};
      await eval('(async () => {' + chunks.join('\n') + '\n' + driver + '\n})()');
    } catch (e) { check('controllers harness ran', false, String(e && e.stack || e)); }
  }
  check('psiphon config: EstablishTunnelTimeoutSeconds === 0', R.psiTimeout === 0, String(R.psiTimeout));
  check('psiphon config: DeviceRegion === IR', R.psiRegion === 'IR', String(R.psiRegion));
  check('psiphon config: Preferred alternate servers carried (3 entries)',
    Array.isArray(R.psiPrefServers) && R.psiPrefServers.length === 3, JSON.stringify(R.psiPrefServers));
  check('psiphon config: Preferred probability 1.0 + attempts 2',
    R.psiPrefProb === 1.0 && R.psiPrefAttempts === 2, String(R.psiPrefProb) + '/' + String(R.psiPrefAttempts));
  check('psiphon config: plain Alternate form absent (Preferred is the consulted form)',
    R.psiPlainAlt === undefined, JSON.stringify(R.psiPlainAlt));
  check('psiphon config: all four emit flags true',
    Array.isArray(R.psiEmit) && R.psiEmit.every(v => v === true), JSON.stringify(R.psiEmit));
  check('psiphon config: ConnectionWorkerPoolSize === 12', R.psiPool === 12, String(R.psiPool));
  check('psiphon config: pre-existing keys preserved (identity, ports, CDN scan, URL lists)',
    R.psiPreserved === true);
  check('psiphon config: a rung variant carries LimitTunnelProtocols verbatim',
    JSON.stringify(R.psiRungLimit) === JSON.stringify(['OSSH', 'QUIC-OSSH']), JSON.stringify(R.psiRungLimit));
  check('psiphon config: the base (all-protocols) config carries NO LimitTunnelProtocols',
    R.psiBaseLimit === undefined, JSON.stringify(R.psiBaseLimit));
  check('psiphon ladder is bounded: >=3 rungs, total budget <= 300 s',
    Array.isArray(R.rungs) && R.rungs.length >= 3 &&
    R.rungs.reduce((a, r) => a + (r.budgetMs || 0), 0) <= 300000 &&
    R.rungs.every(r => Array.isArray(r.protocols) || r.protocols === null),
    JSON.stringify(R.rungs && R.rungs.map(r => r.name)));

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

  check('psiphon ladder: a failed rung is re-staged and the next rung spawns (2 stages, 2 starts)',
    R.psiStageCount === 2 && R.psiStarts === 2, String(R.psiStageCount) + '/' + String(R.psiStarts));
  check('psiphon ladder: rung 1 staged config limited to its protocols',
    JSON.stringify(R.psiRung1) === JSON.stringify(['OSSH']), JSON.stringify(R.psiRung1));
  check('psiphon ladder: rung 2 (all) staged config has no protocol limit',
    R.psiRung2Limit === undefined, JSON.stringify(R.psiRung2Limit));
  check('psiphon ladder: second rung lands → Connected earned by the gate',
    R.psiWord === 'Connected', String(R.psiWord));

  check('warp mint: awg profile carries Jc/Jmin/Jmax verbatim (5/40/70)',
    typeof R.warpConfAwg === 'string' && R.warpConfAwg.includes('Jc = 5\nJmin = 40\nJmax = 70'),
    String(R.warpConfAwg));
  check('warp mint: junk lines sit inside [Interface], after DNS, before [Peer] (warp.go confText order)',
    typeof R.warpConfAwg === 'string' &&
    R.warpConfAwg.indexOf('DNS = 1.1.1.1') < R.warpConfAwg.indexOf('Jc = 5') &&
    R.warpConfAwg.indexOf('Jmax = 70') < R.warpConfAwg.indexOf('[Peer]'),
    String(R.warpConfAwg));
  check('warp mint: junk-only — NO S/H params are ever emitted',
    typeof R.warpConfAwg === 'string' && !/^(S1|S2|H1|H2|H3|H4) =/m.test(R.warpConfAwg),
    String(R.warpConfAwg));
  check('warp mint: a profile WITHOUT awg fields gains NO junk lines',
    typeof R.warpConfPlain === 'string' && !/^J(c|min|max) =/m.test(R.warpConfPlain),
    String(R.warpConfPlain));

  console.log('---');
  console.log(count + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
