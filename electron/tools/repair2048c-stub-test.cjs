'use strict';
/* Repair-2048 ADVERSARIAL fix round (workstream C — Electron shell):
 *  S-1  reconcile() must earn 'Connected' with the SAME class of
 *       proof as start(): EmberWarp adoption needs the fetch-
 *       through-SOCKS proof; WG/WARP adoption needs the direct
 *       fetch proof. "SCM running IS the proof" is deleted.
 *  S-2  MozillaController.start() adopts an already-running core
 *       (the sign-in flow's ensureCoreRunning spawn) instead of
 *       re-preparing and moving its dashboard port out from
 *       under it: no prepareMozillaData call, no failure, the
 *       dashboard base unchanged.
 *  S-3  Psiphon ladder cancellation + shared state: a connect
 *       generation counter (start AND stop bump it) stops a
 *       Disconnect mid-ladder from spawning the next rung; the
 *       rung budget travels into waitTunnelProof as a PARAMETER
 *       (stop() cannot truncate an in-flight wait); between
 *       rungs the previous proc must be seen not-running before
 *       the next spawn, else the connect fails honestly.
 *  S-4  EmberWarp TUN mode: after waitTunUp, a direct OS-routed
 *       HTTPS fetch (window.ember.fetchText, the WG gate's path)
 *       must pass before 'Connected'; failure tears down.
 *  S-6  LanternEngine.startDaemon is single-flight: concurrent
 *       callers share one lantern.start RPC.
 *  N-2  masqueAutoConnectTimeout / MASQUE_LADDER_RUNG_COUNT /
 *       MASQUE_PROOF_ALLOWANCE_MS are NOT controller API (the
 *       shell drives a single rung; they are internal Dart
 *       reference numbers only).
 *
 * Loads the REAL renderer/controllers.js under a window stub
 * (the probe2044 shape). Run: node electron/tools/repair2048c-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');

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


/* ---------------- stub state ---------------- */
const S = {
  calls: [], events: [], words: [],
  mozRunning: false, prepMozCalls: 0, mozStarts: 0,
  lanternRunning: false, lanternStarts: 0,
  wgRunning: true,
  fetchSocks: { ok: true, bytes: 1000, ms: 5 },
  fetchDirect: { ok: true, text: 'x' },
  speedTestFn: null,
  storeData: { aetherRegistered: true },
  psiPhase: 'dead', psiMode: 'normal', psiStarts: 0, psiDyingPolls: 0,
  stageCount: 0, feedNoticeOnStart: 0,
};
let EC = null; // window.EmberControllers after load

function psiState() {
  if (S.psiPhase === 'dying') {
    S.psiDyingPolls++;
    if (S.psiDyingPolls <= 2) return { running: true };
    S.psiPhase = 'dead';
    S.events.push('psi-state-dead');
    return { running: false, exitCode: 0 };
  }
  if (S.psiPhase === 'up') return { running: true };
  return { running: false, exitCode: 0 };
}

async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.state':
      if (params.name === 'mozilla') return { running: S.mozRunning };
      if (params.name === 'psiphon') return psiState();
      if (params.name === 'aether-register') return { running: false, exitCode: 0 };
      if (params.name === 'aether' || params.name === 'usque') return { running: true };
      return { running: false };
    case 'proc.start':
      if (params.name === 'mozilla') { S.mozRunning = true; S.mozStarts++; }
      if (params.name === 'psiphon') {
        S.psiStarts++; S.psiPhase = 'up'; S.events.push('psi-start-' + S.psiStarts);
        if (S.feedNoticeOnStart === S.psiStarts && EC) {
          const psi = EC.controllers.psiphon;
          setTimeout(() => psi.onOutput('{"noticeType":"Tunnels","data":{"count":1}}'), 40);
        }
      }
      if (params.name === 'aether' && EC) {
        const ew = EC.controllers.emberwarp;
        setTimeout(() => ew.onOutput('socks5 listening on 127.0.0.1:20810'), 40);
      }
      return { ok: true };
    case 'proc.stop':
      if (params.name === 'mozilla') S.mozRunning = false;
      if (params.name === 'psiphon') {
        if (S.psiMode === 'slow') { S.psiPhase = 'dying'; S.psiDyingPolls = 0; }
        else if (S.psiMode === 'never') { /* stays 'up' — never dies */ }
        else S.psiPhase = 'dead';
      }
      return { ok: true };
    case 'tun.state': return { state: 'up' };
    case 'wg.state': return { running: S.wgRunning, state: S.wgRunning ? 'running' : 'stopped' };
    case 'lantern.state': return { running: S.lanternRunning };
    case 'lantern.start': S.lanternStarts++; await sleep(80); S.lanternRunning = true; return { ok: true };
    /* BUILD 2049 (D-1): the radiance-TRUE shape — GET /vpn/status
     * answers a bare JSON string, never an object. The old
     * {state:'Disconnected'} fake was the masking defect. */
    case 'lantern.call': return { status: 200, body: JSON.stringify('disconnected') };
    default: return { ok: true };
  }
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true, emberwarpEngine: 'aether' },
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async k => (k in S.storeData ? S.storeData[k] : null), set: async (k, v) => { S.storeData[k] = v; } },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async opts => { S.calls.push(['speedTest', opts]); const base = S.speedTestFn ? S.speedTestFn() : S.fetchSocks; return probeAware(opts, base); },
    fetchText: async url => { S.calls.push(['fetchText', { url }]); return S.fetchDirect; },
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => { S.prepMozCalls++; return { ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10821' }; },
    stagePsiphon: async () => { S.stageCount++; return { ok: true, dataDir: 'C:\\ud\\psiphon', configPath: 'C:\\ud\\psiphon\\psiphon.config', serverListPath: 'C:\\ud\\psiphon\\server_entries.txt' }; },
    aetherIdentityExists: async () => true,
    httpLocal: async () => ({ status: 200, json: { state: 'ready' }, text: '' }),
    onEvent: () => {},
  },
};

function resetEngine(c, word) { if (c) { c.running = false; if ('tunRaised' in c) c.tunRaised = false; } if (word) EC.engineState.set(word, 'Idle'); }

(async () => {
  eval(ctrlSrc);
  EC = global.window.EmberControllers;
  ok(!!EC && typeof EC.reconcile === 'function', 'controllers load under the stub; reconcile exported');
  EC.engineState.on((e, w) => S.words.push(e + ':' + w));

  /* ================= N-2 — dead contract arithmetic ================= */
  ok(EC.masqueAutoConnectTimeout === undefined,
    'N-2: masqueAutoConnectTimeout is NOT exported as controller API', String(typeof EC.masqueAutoConnectTimeout));
  ok(EC.MASQUE_LADDER_RUNG_COUNT === undefined && EC.MASQUE_PROOF_ALLOWANCE_MS === undefined,
    'N-2: MASQUE_LADDER_RUNG_COUNT / MASQUE_PROOF_ALLOWANCE_MS are NOT exported as controller API');
  ok(typeof EC.masqueScanDeadlineMs === 'function' && EC.masqueScanDeadlineMs('turbo') === 45000,
    'N-2: masqueScanDeadlineMs (the figure the single-rung budget actually binds) stays exported');

  /* ================= S-6 — Lantern startDaemon single-flight ================= */
  const lant = EC.controllers.lantern;
  S.lanternRunning = false; S.lanternStarts = 0;
  await Promise.all([lant.startDaemon(), lant.startDaemon(), lant.startDaemon()]);
  ok(S.lanternStarts === 1, 'S-6: three overlapping startDaemon calls issue exactly ONE lantern.start', 'starts=' + S.lanternStarts);
  S.lanternRunning = false;
  await lant.startDaemon();
  ok(S.lanternStarts === 2, 'S-6: the memo clears when the attempt settles (a later call may spawn again)', 'starts=' + S.lanternStarts);

  /* ================= S-2 — Mozilla start adopts a running core ================= */
  const moz = EC.controllers.mozilla;
  resetEngine(moz, 'mozilla');
  S.mozRunning = false; S.prepMozCalls = 0; S.mozStarts = 0;
  await moz.ensureCoreRunning(); // the sign-in flow's spawn (prepares + starts the core)
  ok(S.prepMozCalls === 1 && S.mozStarts === 1, 'S-2 setup: ensureCoreRunning prepared + spawned the core once',
    'prep=' + S.prepMozCalls + ' starts=' + S.mozStarts);
  const baseBefore = moz.dashboardBase;
  let mozErr = null;
  try { await moz.start([], null, { proxyMode: true }); } catch (e) { mozErr = e; }
  ok(!mozErr, 'S-2: Connect with the core already running does not fail', mozErr && mozErr.message);
  ok(S.prepMozCalls === 1, 'S-2: start() does NOT re-prepare (no dashboard port move)', 'prep=' + S.prepMozCalls);
  ok(S.mozStarts === 1, 'S-2: start() does NOT re-spawn (no "already running" refusal)', 'starts=' + S.mozStarts);
  ok(moz.dashboardBase === baseBefore && baseBefore === 'http://127.0.0.1:10821',
    'S-2: dashboard base unchanged (the running core\'s prepared listen)', moz.dashboardBase);
  ok(EC.engineState.get('mozilla') === 'Connected', 'S-2: the adopted core earns Connected', EC.engineState.get('mozilla'));
  await moz.stop().catch(() => {});

  /* ================= S-1 — reconcile honesty gates ================= */
  ok(!/SCM 'running' IS the proof/.test(ctrlSrc), 'S-1: the "SCM running IS the proof" rule is deleted from the source');

  // WG/WARP adoption: wg.state running, direct fetch FAILS → not Connected.
  const wgC = EC.controllers.wireguard, warpWg = EC.controllers.warp.wg;
  resetEngine(wgC, 'wireguard'); resetEngine(warpWg, 'warp');
  S.wgRunning = true; S.fetchDirect = { ok: false, error: 'fetch boom' };
  await EC.reconcile({ wgProfileNames: ['prof1'] });
  ok(EC.engineState.get('wireguard') !== 'Connected' && !wgC.running,
    'S-1: wg.state running + direct fetch FAILING → wireguard NOT adopted as Connected', EC.engineState.get('wireguard'));
  ok(EC.engineState.get('warp') !== 'Connected' && !warpWg.running,
    'S-1: wg.state running + direct fetch FAILING → warp NOT adopted as Connected', EC.engineState.get('warp'));
  S.fetchDirect = { ok: true, text: 'x' };
  await EC.reconcile({ wgProfileNames: ['prof1'] });
  ok(EC.engineState.get('wireguard') === 'Connected' && wgC.running === true,
    'S-1: wg.state running + direct fetch PASSING → wireguard adopted as Connected', EC.engineState.get('wireguard'));
  resetEngine(wgC, 'wireguard'); resetEngine(warpWg, 'warp');

  // EmberWarp adoption: proc running + TUN up + SOCKS answers, fetch FAILS → not Connected.
  const ew = EC.controllers.emberwarp, mq = EC.controllers.masque;
  resetEngine(ew, 'emberwarp'); resetEngine(mq, 'masque');
  global.window.__emberSettings = { tunMode: true, emberwarpEngine: 'aether' };
  S.fetchSocks = { ok: false, error: 'socks fetch boom' }; S.speedTestFn = null;
  await EC.reconcile({});
  ok(EC.engineState.get('emberwarp') !== 'Connected' && !ew.running,
    'S-1: emberwarp SOCKS answering + fetch-through-SOCKS FAILING → NOT adopted as Connected', EC.engineState.get('emberwarp'));
  S.fetchSocks = { ok: true, bytes: 1000, ms: 5 };
  await EC.reconcile({});
  ok(EC.engineState.get('emberwarp') === 'Connected' && ew.running === true,
    'S-1: emberwarp fetch-through-SOCKS PASSING → adopted as Connected', EC.engineState.get('emberwarp'));
  resetEngine(ew, 'emberwarp'); resetEngine(mq, 'masque');

  /* ================= S-4 — EmberWarp TUN post-bridge proof ================= */
  resetEngine(ew, 'emberwarp');
  S.words.length = 0; S.calls.length = 0;
  S.fetchSocks = { ok: true, bytes: 1000, ms: 5 };
  S.fetchDirect = { ok: false, error: 'tun fetch boom' };
  let ewErr = null;
  try { await ew.start([], null, {}); } catch (e) { ewErr = e; }
  ok(!!ewErr && /fetch/i.test(ewErr.message), 'S-4: TUN rises but the direct fetch fails → start fails with the fetch reason', ewErr && ewErr.message);
  ok(!S.words.includes('emberwarp:Connected') && EC.engineState.get('emberwarp') === 'Failed',
    'S-4: never Connected when the post-TUN fetch fails', EC.engineState.get('emberwarp'));
  ok(S.calls.some(c => c[0] === 'tun.stop') && S.calls.some(c => c[0] === 'proc.stop' && c[1].name === 'aether'),
    'S-4: post-TUN proof failure tears down (tun.stop + proc.stop)');
  S.fetchDirect = { ok: true, text: 'x' };

  /* ================= S-3 — Psiphon ladder ================= */
  const psi = EC.controllers.psiphon;
  resetEngine(psi, 'psiphon');
  psi.tunnelCount = 0; psi.tunnelLost = false;

  // (b) the rung budget is a PARAMETER: a 1.5 s budget rejects in
  // ~1.5 s (not the 90 s default), and a stop() mid-wait does NOT
  // truncate it (the old shared tunnelBudgetMs=0 write is gone).
  psi.tunnelCount = 1;
  S.speedTestFn = () => ({ ok: false, error: 'fetch nope' });
  const t0 = Date.now();
  const waitP = psi.waitTunnelProof(3000).then(() => 'resolved', e => 'rejected: ' + e.message);
  await sleep(250);
  await psi.stop(); // must not shorten the in-flight wait
  const waitRes = await waitP;
  const elapsed = Date.now() - t0;
  ok(/^rejected/.test(waitRes) && elapsed >= 2800 && elapsed < 8000,
    'S-3b: waitTunnelProof(3000) honours its parameter budget and stop() does not truncate it',
    waitRes + ' elapsed=' + elapsed);
  S.speedTestFn = null;

  // (a)+(c) slow-dying rung: rung 1 fails its gate; its proc is
  // still 'running' for two state polls after proc.stop; rung 2
  // may spawn ONLY after a not-running poll.
  psi.ladderRungs = [
    { name: 'r1', protocols: ['OSSH'], budgetMs: 2000 },
    { name: 'r2', protocols: null, budgetMs: 8000 },
  ];
  S.psiMode = 'slow'; S.psiPhase = 'dead'; S.events.length = 0;
  const startsBeforeB = S.psiStarts, stageBeforeB = S.stageCount;
  S.feedNoticeOnStart = startsBeforeB + 2; // rung 2's spawn feeds the Tunnels notice
  S.speedTestFn = () => (S.stageCount >= stageBeforeB + 2 ? { ok: true, bytes: 1, ms: 1 } : { ok: false, error: 'rung fetch fail' });
  let psiErrB = null;
  try { await psi.start([], null, { proxyMode: true }); } catch (e) { psiErrB = e; }
  ok(!psiErrB, 'S-3c: slow-dying rung 1 → rung 2 still lands (no "already running" escape)', psiErrB && psiErrB.message);
  ok(S.psiStarts === startsBeforeB + 2, 'S-3c: exactly two rung spawns', 'starts=' + S.psiStarts);
  const deadIdx = S.events.indexOf('psi-state-dead');
  const start2Idx = S.events.indexOf('psi-start-' + (startsBeforeB + 2));
  ok(deadIdx >= 0 && start2Idx > deadIdx,
    'S-3c: rung 2 spawns only AFTER the previous proc reads not-running', S.events.join(','));
  ok(EC.engineState.get('psiphon') === 'Connected', 'S-3c: rung 2 earns Connected through the gate', EC.engineState.get('psiphon'));
  S.speedTestFn = null; S.feedNoticeOnStart = 0;
  await psi.stop().catch(() => {});

  // (c) never-dying rung proc: honest failure, no second spawn.
  psi.ladderRungs = [
    { name: 'r1', protocols: ['OSSH'], budgetMs: 2000 },
    { name: 'r2', protocols: null, budgetMs: 2000 },
  ];
  if ('rungStopWaitMs' in psi) psi.rungStopWaitMs = 600;
  S.psiMode = 'never'; S.psiPhase = 'up';
  const startsBeforeC = S.psiStarts;
  let psiErrC = null;
  try { await psi.start([], null, { proxyMode: true }); } catch (e) { psiErrC = e; }
  ok(!!psiErrC && /still running|did not stop|not stop/i.test(psiErrC.message),
    'S-3c: a rung proc that will not die fails the connect honestly (named), never burns rung 2', psiErrC && psiErrC.message);
  ok(S.psiStarts === startsBeforeC + 1, 'S-3c: never-dying proc → no rung-2 spawn', 'starts=' + S.psiStarts);
  if ('rungStopWaitMs' in psi) psi.rungStopWaitMs = 0;
  S.psiMode = 'normal';

  // (a) Disconnect mid-ladder: stop() during rung 1 → no rung 2.
  psi.ladderRungs = [
    { name: 'r1', protocols: ['OSSH'], budgetMs: 60000 },
    { name: 'r2', protocols: null, budgetMs: 60000 },
  ];
  psi.tunnelCount = 0;
  S.psiPhase = 'dead';
  S.fetchSocks = { ok: false, error: 'no fetch' };
  const startsBeforeA = S.psiStarts;
  let settledA = false;
  const startP = psi.start([], null, { proxyMode: true }).then(() => { settledA = true; }, () => { settledA = true; });
  await sleep(500);
  await psi.stop();
  await Promise.race([startP, sleep(6000)]);
  ok(settledA, 'S-3a: the ladder settles promptly after a mid-ladder stop() (generation check in the gate)');
  await sleep(400);
  ok(S.psiStarts === startsBeforeA + 1, 'S-3a: stop() during rung 1 → NO rung-2 proc.start', 'starts=' + S.psiStarts);
  psi.ladderRungs = null;

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
