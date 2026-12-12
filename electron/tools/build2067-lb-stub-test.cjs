'use strict';
/* BUILD 2067 fix round LB — adversarial round-7 ADV7-3
 * (Medium) + ADV7-4 (Low).
 *
 * ADV7-3: cycleLanternServer computed the next server from
 * untracked servers()/selected() reads before the tracked
 * selectServer POST existed — tap cycle while Idle, reads
 * hold, connect B reaches Connected, the stale computation
 * switches the daemon's server under B. Fix: each tap
 * captures a gen+word guard synchronously (LanternEngine
 * .cycleGuard), cycles serialize on one chain (double tap
 * advances twice, recomputing), and the guard is rechecked
 * in the same synchronous block that issues selectServer;
 * a stale tap settles as an honest cancelled no-op (no
 * POST, no row paint). Cycling while Connected stays.
 *
 * ADV7-4: the DPI strategy scan checked hopOwned only at
 * entry. A V2Ray hop connect during a scan adopted the
 * scan's ciadpi (hopOwned restored false, Lab sharing) and
 * the scan's next stopVerified killed it under the live
 * session; symmetrically a scan after a hop adopted a Lab
 * ciadpi saw hopOwned=false and ran. Fix: the controller
 * claims _dpiScanActive synchronously at scan entry
 * (beginDpiScan/endDpiScan, released after the restore),
 * startForHop refuses honestly while a scan is active
 * (fast, before any claim, rechecked after its gate), an
 * adopted share is marked _hopShared (scan refuses while
 * hopInUse; stopForHop clears the share without killing
 * the Lab proc), and the scan rechecks hopInUse before
 * every stop/start/restore as belt-and-braces.
 * settings.byedpiHop + dpiLabEnabled stay DEFAULT OFF.
 *
 * Method: the REAL controllers.js under the stub host
 * (lantern2060/IB shapes) + the REAL cycle/scan chunks
 * extracted verbatim from app.js. Exact probe shapes with
 * held servers read / held scan fetch; genuine cycle
 * (Idle + Connected), double-tap, genuine scan + hop;
 * mutations remove the guard recheck / the scan claim /
 * the share marking and resurrect each bug.
 * Run: node electron/tools/build2067-lb-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name +
    (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const settle = (p) => p.then((r) => ({ ok: true, r }), (e) => ({ e }));
const sliceOf = (src, from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('slice not found: ' + from);
  return src.slice(a, b);
};
const until = async (fn, what) => {
  for (let i = 0; i < 250; i++) { if (fn()) return; await sleep(20); }
  throw new Error('timeout waiting for ' + what);
};

const S = {};
function resetS() {
  S.calls = [];
  S.vpnWord = 'disconnected';
  S.selected = 'srv-a';
  S.selectedPosts = [];
  S.connectPosts = 0;
  S.disconnectPosts = 0;
  S.holdServers = null;
  S.serversCalls = 0;
  S.adapterBytes = 0;
  S.procRunning = {};
  S.spawnCount = 0;
  S.stopCount = 0;
}
resetS();
async function hostCall(method, params) {
  const name = (params && params.name) || '';
  S.calls.push([method, name]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'lantern.state': return { running: true, pid: 4242, exitCode: -1, exited: false };
    case 'lantern.start': return { name: 'lanternd', running: true, pid: 4242 };
    case 'lantern.stop': return { name: 'lanternd', running: false, pid: 0 };
    case 'lantern.adapterStats': {
      S.adapterBytes += 40000;
      return { interfaceIndex: 7, upBytes: S.adapterBytes, downBytes: S.adapterBytes * 2 };
    }
    case 'lantern.call': {
      const p = params.path;
      if (p === '/vpn/status') return { status: 200, body: JSON.stringify(S.vpnWord) };
      if (p === '/vpn/connect') {
        S.connectPosts++;
        S.vpnWord = 'connected';
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      if (p === '/vpn/disconnect') {
        S.disconnectPosts++;
        S.vpnWord = 'disconnected';
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      if (p === '/servers') {
        S.serversCalls++;
        if (S.holdServers) await S.holdServers.promise;
        return { status: 200, body: JSON.stringify([
          { id: 'srv-a', name: 'Alpha' },
          { id: 'srv-b', name: 'Beta' },
          { id: 'srv-c', name: 'Gamma' },
        ]) };
      }
      if (p === '/server/selected' && params.method === 'GET') {
        return { status: 200, body: JSON.stringify({ id: S.selected }) };
      }
      if (p === '/server/selected' && params.method === 'POST') {
        S.selectedPosts.push(params.body && params.body.id);
        S.selected = params.body && params.body.id;
        return { status: 200, body: JSON.stringify({ ok: true }) };
      }
      return { status: 200, body: JSON.stringify({}) };
    }
    case 'proc.start':
      S.spawnCount++;
      S.procRunning[name] = true;
      return { name, running: true, pid: 4242 };
    case 'proc.stop':
      S.stopCount++;
      S.procRunning[name] = false;
      return { name, running: false, pid: 0 };
    case 'proc.state':
      return { name, running: !!S.procRunning[name],
        pid: S.procRunning[name] ? 4242 : 0, exitCode: S.procRunning[name] ? null : 0 };
    case 'proc.write': case 'proc.close-stdin': return { ok: true };
    case 'tun.start': return { ok: true };
    case 'tun.stop': return { ok: true };
    case 'tun.state': return { state: 'down', message: 'stub' };
    default: return { ok: true };
  }
}
function loadControllers(src) {
  const token = global.window && global.window.__EMBER_API_TOKEN__;
  global.window = { __appRoot: 'C:\\app',
    __emberSettings: { tunMode: true, dpiLabEnabled: true },
    __EMBER_API_TOKEN__: token };
  eval(src); // eslint-disable-line no-eval
  return global.window.EmberControllers;
}
const cycleChunk = sliceOf(appSrc, 'let lanternCycleChain', 'function wireChipbtns()');
const scanChunk = sliceOf(appSrc, 'const DPI_SCAN_URL', '/* ---------- DPI Lab card');
function makeCycle(EC, chunk) {
  const CTRLS = { lantern: EC.controllers.lantern };
  const esc = (s) => String(s);
  let cycle = null;
  eval((chunk || cycleChunk) + '\n;cycle = cycleLanternServer;'); // eslint-disable-line no-eval
  return cycle;
}
function makeScan(EC, opts) {
  opts = opts || {};
  const BYEDPI = EC.byedpi;
  const ZAPRET_STRATEGIES = EC.ZAPRET_STRATEGIES;
  const apiPost = async () => {
    if (opts.onFetch) opts.onFetch();
    if (opts.holdFetch) await opts.holdFetch.promise;
    return { ok: true, bytes: 1000, ms: 3 };
  };
  let scan = null;
  eval((opts.chunk || scanChunk) + '\n;scan = scanDpiStrategies;'); // eslint-disable-line no-eval
  return scan;
}
function freshLantern(EC) {
  const lan = EC.controllers.lantern;
  lan.connectBudgetMs = 4000;
  lan.disconnectBudgetMs = 2000;
  lan.pollPauseMs = 20;
  return lan;
}

(async () => {
  const host = await startStubHost({
    hostCall,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }),
    fetchText: async (opts) => {
      const url = String((opts && opts.url) || '');
      if (url.includes('__down')) return { ok: true, text: 'x'.repeat(65536) };
      const viaTunnel = S.vpnWord === 'connected';
      return { ok: true,
        text: 'ip=' + (viaTunnel ? '203.0.113.9' : '198.51.100.7') + '\n' };
    },
    mozillaDashboard: async () => ({ status: 404, json: {}, text: '' }),
  });
  try {
    /* ---- LB-0 source locks ---- */
    ok(cycleChunk.includes('const guard = CTRLS.lantern.cycleGuard();') &&
       cycleChunk.indexOf('cycleGuard()') <
         cycleChunk.indexOf('lanternCycleChain.then(run, run)') &&
       /if \(CTRLS\.lantern\.cycleGuardStale\(guard\)\) \{[\s\S]*?\}\n    \/\* BUILD 2067 fix ADV2-2/.test(cycleChunk) &&
       !/cycleGuardStale\(guard\)\) \{[^}]*await/.test(cycleChunk),
      'LB-0a guard captured at tap before queueing; recheck block has no await before selectServer');
    ok(ctrlSrc.includes('cycleGuard() {') && ctrlSrc.includes('cycleGuardStale(guard) {') &&
       ctrlSrc.includes('beginDpiScan() {') && ctrlSrc.includes('endDpiScan() {') &&
       ctrlSrc.includes('get hopInUse()'),
      'LB-0b controller doors present (cycleGuard/cycleGuardStale/beginDpiScan/endDpiScan/hopInUse)');
    ok(scanChunk.includes('BYEDPI.beginDpiScan();') &&
       scanChunk.includes('BYEDPI.endDpiScan();') &&
       (scanChunk.match(/BYEDPI\.hopInUse/g) || []).length >= 3,
      'LB-0c scan claims/releases the flag and rechecks hopInUse (loop/stop/restore)');
    ok(appSrc.includes('byedpiHop: false') && mainSrc.includes('byedpiHop: false') &&
       appSrc.includes('dpiLabEnabled: false') && mainSrc.includes('dpiLabEnabled: false'),
      'LB-0d settings.byedpiHop + dpiLabEnabled DEFAULT OFF unchanged');

    /* ---- LB-1 ADV7-3 exact: tap cycle Idle, servers read
     * held, connect B Connected, release — no POST lands. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const lan = freshLantern(EC);
      const cycle = makeCycle(EC);
      const valEl = { innerHTML: 'Alpha <span class="chev">›</span>' };
      S.holdServers = deferred();
      const cycP = settle(cycle(valEl));
      await until(() => S.serversCalls >= 1, 'cycle servers read held');
      const conn = await lan.connect();
      ok(conn && conn.ok === true && EC.engineState.get('lantern') === 'Connected' &&
         S.selected === 'srv-a' && S.selectedPosts.length === 0,
        'LB-1a B connected on the selected server while the cycle read holds');
      S.holdServers.resolve();
      S.holdServers = null;
      const cyc = await cycP;
      ok(!!cyc.e && cyc.e.cancelled === true &&
         /selection unchanged/.test(cyc.e.message) &&
         S.selectedPosts.length === 0 && S.selected === 'srv-a' &&
         EC.engineState.get('lantern') === 'Connected' && lan.running === true &&
         valEl.innerHTML.startsWith('Alpha'),
        'LB-1 (ADV7-3) stale cycle settles cancelled no-op: no POST under B, word/row untouched',
        'posts=' + JSON.stringify(S.selectedPosts) + ' selected=' + S.selected);
    }

    /* ---- LB-2 genuine cycle: Idle advances + paints;
     * Connected advances too (intended), word stays. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const lan = freshLantern(EC);
      const cycle = makeCycle(EC);
      const valEl = { innerHTML: '' };
      await cycle(valEl);
      ok(S.selected === 'srv-b' && valEl.innerHTML.startsWith('Beta') &&
         EC.engineState.get('lantern') === 'Idle',
        'LB-2a genuine Idle cycle advances srv-a -> srv-b and paints the row');
      await lan.connect();
      await cycle(valEl);
      ok(S.selected === 'srv-c' && valEl.innerHTML.startsWith('Gamma') &&
         EC.engineState.get('lantern') === 'Connected' && lan.running === true,
        'LB-2 (ADV7-3 NEG) genuine Connected cycle still advances, session word untouched');
    }

    /* ---- LB-3 double tap: serialized, recomputes, two
     * advances (pre-fix both computed the same next). */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      freshLantern(EC);
      const cycle = makeCycle(EC);
      S.holdServers = deferred();
      const p1 = settle(cycle(null));
      const p2 = settle(cycle(null));
      await until(() => S.serversCalls >= 1, 'first cycle read held');
      S.holdServers.resolve();
      S.holdServers = null;
      const [o1, o2] = await Promise.all([p1, p2]);
      ok(o1.ok === true && o2.ok === true &&
         JSON.stringify(S.selectedPosts) === '["srv-b","srv-c"]' &&
         S.selected === 'srv-c',
        'LB-3 double cycle tap advances twice in order (srv-b then srv-c)',
        'posts=' + JSON.stringify(S.selectedPosts));
    }

    /* ---- LB-4 disconnect+reconnect back to Connected
     * during held reads: word same at issue, gen catches. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const lan = freshLantern(EC);
      const cycle = makeCycle(EC);
      await lan.connect();
      S.holdServers = deferred();
      const cycP = settle(cycle(null));
      await until(() => S.serversCalls >= 1, 'cycle read held');
      await lan.disconnect();
      await lan.connect();
      ok(EC.engineState.get('lantern') === 'Connected',
        'LB-4a reconnect B Connected (same word as at tap)');
      S.holdServers.resolve();
      S.holdServers = null;
      const cyc = await cycP;
      ok(!!cyc.e && cyc.e.cancelled === true && S.selectedPosts.length === 0 &&
         S.selected === 'srv-a' && EC.engineState.get('lantern') === 'Connected',
        'LB-4 (ADV7-3) same-word reconnect still refuses the stale cycle (generation)');
    }

    /* ---- LB-5 word-only doors: reconcile-style adoption
     * paint (no gen bump) and tap during Connecting. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      freshLantern(EC);
      const cycle = makeCycle(EC);
      S.holdServers = deferred();
      const cycP = settle(cycle(null));
      await until(() => S.serversCalls >= 1, 'cycle read held');
      S.vpnWord = 'connected';
      EC.engineState.set('lantern', 'Connected'); // adoption paint, no bump
      S.holdServers.resolve();
      S.holdServers = null;
      const cyc = await cycP;
      ok(!!cyc.e && cyc.e.cancelled === true && S.selectedPosts.length === 0,
        'LB-5 (ADV7-3) adopted Connected word during reads refuses the stale cycle (word)');
    }
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      freshLantern(EC);
      const cycle = makeCycle(EC);
      EC.engineState.set('lantern', 'Connecting');
      const cyc = await settle(cycle(null));
      ok(!!cyc.e && cyc.e.cancelled === true && S.selectedPosts.length === 0,
        'LB-5b (ADV7-3) cycle tapped during Connecting settles honest no-op, no POST');
    }

    /* ---- LB-6 MUTATION: guard recheck removed — the
     * exact LB-1 shape switches the server under B. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const lan = freshLantern(EC);
      const mutated = cycleChunk.replace(
        'if (CTRLS.lantern.cycleGuardStale(guard)) {', 'if (false) {');
      ok(mutated !== cycleChunk, 'LB-6a mutation applied (guard recheck removed)');
      const cycle = makeCycle(EC, mutated);
      S.holdServers = deferred();
      const cycP = settle(cycle(null));
      await until(() => S.serversCalls >= 1, 'mutated cycle read held');
      await lan.connect();
      S.holdServers.resolve();
      S.holdServers = null;
      const cyc = await cycP;
      ok(cyc.ok === true && S.selected === 'srv-b' &&
         EC.engineState.get('lantern') === 'Connected',
        'LB-6 (ADV7-3 MUTATION) without the recheck the stale pick lands under B — LB-1 bites');
    }

    /* ---- LB-7 ADV7-4 exact: scan fetch held (ciadpi
     * running), hop connect refuses, scan completes and
     * releases, genuine hop then works. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      const holdFetch = deferred();
      let fetches = 0;
      const scan = makeScan(EC, { holdFetch, onFetch: () => { fetches++; } });
      const scanP = settle(scan(null));
      await until(() => fetches >= 1 && bye.running, 'scan fetch held, ciadpi running');
      const hop = await settle(bye.startForHop());
      ok(!!hop.e && /DPI strategy scan/.test(hop.e.message) &&
         bye.hopOwned === false && bye._hopShared === false &&
         bye.running === true && S.procRunning.ciadpi === true,
        'LB-7a hop connect during scan refuses honestly; scan ciadpi untouched',
        'err=' + (hop.e && hop.e.message));
      await bye.stopForHop();
      ok(S.procRunning.ciadpi === true && bye.running === true,
        'LB-7b stopForHop after the refusal does not stop the scan ciadpi');
      const scan2 = await settle(makeScan(EC)(null));
      ok(!!scan2.e && /already running/.test(scan2.e.message),
        'LB-7c second scan during a scan refuses');
      holdFetch.resolve();
      const scanOut = await scanP;
      ok(scanOut.ok === true && scanOut.r.length === EC.ZAPRET_STRATEGIES.length &&
         scanOut.r.every((r) => r.ok === true) &&
         bye._dpiScanActive === false && bye.running === false &&
         S.procRunning.ciadpi === false,
        'LB-7 (ADV7-4) scan completes every strategy, flag released, lab left stopped');
      await bye.startForHop();
      ok(bye.running === true && bye.hopOwned === true && S.procRunning.ciadpi === true,
        'LB-7d genuine hop after the scan spawns and owns ciadpi');
      await bye.stopForHop();
      ok(bye.running === false && bye.hopOwned === false && S.procRunning.ciadpi === false,
        'LB-7e genuine hop stop downs ciadpi, ownership cleared');
    }

    /* ---- LB-8 symmetric: hop adopts Lab ciadpi (shared),
     * scan refuses; stopForHop clears share only, scan
     * then runs genuine and restores the Lab strategy. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.start(EC.ZAPRET_STRATEGIES[1].id);
      const labStrategy = bye.strategy;
      await bye.startForHop();
      ok(bye.running === true && bye.hopOwned === false && bye._hopShared === true &&
         bye.hopInUse === true,
        'LB-8a hop adopts Lab ciadpi shared (never stolen), share marked');
      const stopsBefore = S.stopCount;
      const scanOut = await settle(makeScan(EC)(null));
      ok(!!scanOut.e && /V2Ray ByeDPI hop/.test(scanOut.e.message) &&
         S.stopCount === stopsBefore && S.procRunning.ciadpi === true &&
         bye.running === true && bye._dpiScanActive === false,
        'LB-8 (ADV7-4) scan refuses over a shared hop; ciadpi never stopped under the session');
      await bye.stopForHop();
      ok(bye._hopShared === false && bye.hopInUse === false &&
         S.procRunning.ciadpi === true && bye.running === true,
        'LB-8b stopForHop clears the share only — Lab ciadpi keeps running');
      const scan2 = await makeScan(EC)(null);
      ok(scan2.length === EC.ZAPRET_STRATEGIES.length &&
         scan2.every((r) => r.ok === true) &&
         bye.running === true && bye.strategy === labStrategy &&
         bye._dpiScanActive === false,
        'LB-8c genuine scan after hop release runs all strategies and restores the Lab strategy');
      await bye.stop();
    }

    /* ---- LB-9 MUTATION: scan claim + hopInUse rechecks
     * removed from the scan chunk (pre-fix shape) — hop
     * adopts the scan ciadpi, scan stop kills it under
     * the shared session. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      const mutated = scanChunk
        .replace('BYEDPI.beginDpiScan();', '/* mutated: no claim */')
        .replace(/BYEDPI\.hopInUse/g, 'false');
      ok(mutated !== scanChunk, 'LB-9a mutation applied (scan claim + rechecks removed)');
      const holdFetch = deferred();
      let fetches = 0;
      const scan = makeScan(EC, { chunk: mutated, holdFetch,
        onFetch: () => { fetches++; } });
      const scanP = settle(scan(null));
      await until(() => fetches >= 1 && bye.running, 'mutated scan fetch held');
      await bye.startForHop();
      const adopted = bye._hopShared === true && bye.running === true;
      holdFetch.resolve();
      await scanP;
      ok(adopted && S.procRunning.ciadpi === false && bye._hopShared === true,
        'LB-9 (ADV7-4 MUTATION) unclaimed scan: hop adopts, scan stop kills ciadpi under the session — LB-7 bites');
    }

    /* ---- LB-10 MUTATION: share marking removed — scan
     * runs over the adopted hop and stops its ciadpi. */
    {
      resetS();
      const mutatedCtrl = ctrlSrc.replace(
        'if (!hopOwnedAtEntry) this._hopShared = true;', '/* mutated: no share mark */');
      ok(mutatedCtrl !== ctrlSrc, 'LB-10a mutation applied (share marking removed)');
      const EC = loadControllers(mutatedCtrl);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.start(EC.ZAPRET_STRATEGIES[0].id);
      await bye.startForHop();
      const unmarked = bye.hopInUse === false && bye.running === true;
      const stopsBefore = S.stopCount;
      const scanOut = await settle(makeScan(EC)(null));
      /* The scan stops ciadpi between strategies (and its
       * restore restarts one under the session) — either
       * way the hop's ciadpi was cycled under it. */
      ok(unmarked && scanOut.ok === true && S.stopCount > stopsBefore,
        'LB-10 (ADV7-4 MUTATION) unmarked share: scan runs and stops ciadpi under the hop — LB-8 bites');
    }
  } finally {
    await host.stop().catch(() => {});
  }
  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
