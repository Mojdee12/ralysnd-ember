'use strict';
/* BUILD 2067 fix round MB — adversarial round-8 ADV8-2 +
 * ADV8-3 (both Low).
 *
 * ADV8-2: the DPI Lab Start/Stop toggle consulted neither
 * ADV7-4 ownership flag — Stop killed ciadpi under a live
 * V2Ray hop session, and a Stop during the strategy scan
 * was overridden (the scan started the remaining
 * strategies anyway). Fix: ByeDpiController.toggle refuses
 * synchronously while hopInUse (owned or shared), while a
 * hop-stop is unsettled, or while a scan is active (the
 * scan's Cancel is the honoured stop); the Lab card
 * disables the button with the same reason (at render and
 * for the scan's duration, re-enabled after).
 * settings.byedpiHop + dpiLabEnabled stay DEFAULT OFF.
 *
 * ADV8-3: the quit-deadline sync sysproxy restore raced a
 * still-held set helper — restore queued behind the held
 * set, deadline fired, sync restore no-oped (nothing
 * landed yet), quit proceeded, the held set could land
 * the system proxy after quit. Fix: the host seal is
 * rechecked at chain execution time (a queued set never
 * spawns after the seal), createSysproxyRun tracks every
 * spawned helper child, and the sync restore seals,
 * terminates in-flight helpers with a bounded OS-liveness
 * wait, then runs the sync restore — a write before death
 * is removed by it, a dead helper writes nothing after.
 *
 * Method: REAL controllers.js under the stub host + REAL
 * scan chunk from app.js; REAL host/sysproxy.js with a
 * fake execFile seam spawning real sleeper children whose
 * delayed proxy write lands only if not killed; REAL
 * main.js sysproxyRun wrapper + restoreSync closure
 * extracted verbatim; REAL QuitSettle with a short
 * deadline. Mutations remove the toggle guard, the
 * terminate call, and the execution-time seal, each
 * resurrecting its exact bug.
 * Run: node electron/tools/build2067-mb-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const { startStubHost } = require('./http-stub-host.cjs');
const { createSysproxyRun } = require('../host/sysproxy');
const { QuitSettle } = require('../host/quit-settle');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const sysproxySrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'sysproxy.js'), 'utf8');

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
/* Brace-matched extraction of a function/closure body. */
function extractFn(src, startMarker) {
  const start = src.indexOf(startMarker);
  if (start < 0) throw new Error('extract not found: ' + startMarker);
  let depth = 0;
  for (let k = src.indexOf('{', start); k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (depth === 0) return src.slice(start, k + 1); }
  }
  throw new Error('extract unbalanced: ' + startMarker);
}

const S = {};
function resetS() {
  S.procRunning = {};
  S.spawnCount = 0;
  S.stopCount = 0;
}
resetS();
async function hostCall(method, params) {
  const name = (params && params.name) || '';
  switch (method) {
    case 'shell.log': return { ok: true };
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
const scanChunk = sliceOf(appSrc, 'const DPI_SCAN_URL', '/* ---------- DPI Lab card');
function makeScan(EC, opts) {
  opts = opts || {};
  const BYEDPI = EC.byedpi;
  const ZAPRET_STRATEGIES = EC.ZAPRET_STRATEGIES;
  const apiPost = async () => {
    if (opts.onFetch) opts.onFetch();
    if (opts.holdFetch) await opts.holdFetch.promise;
    return { ok: true, bytes: 1000, ms: 3 };
  };
  let scan = null, cancel = null;
  eval(scanChunk + // eslint-disable-line no-eval
    '\n;scan = scanDpiStrategies; cancel = () => { dpiScanCancelRequested = true; };');
  return { scan, cancel };
}

/* ---- sysproxy fake helper seam ----
 * execFileImpl spawns a REAL sleeper child (so kill + OS
 * liveness are genuine) and schedules the verb's proxy
 * write after writeDelayMs — the write lands only if the
 * child is still alive then, exactly the held-helper race.
 * The callback fires on child exit (signal error when
 * killed, JSON result when it completes). */
function makeFakeHelper(P, opts) {
  opts = opts || {};
  const writeDelayMs = opts.writeDelayMs != null ? opts.writeDelayMs : 300;
  return function execFileImpl(exe, args, _o, cb) {
    const verb = args[0];
    const server = args[2] || '';
    P.order.push(verb);
    const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},10000)'],
      { stdio: 'ignore' });
    let landed = false;
    const timer = setTimeout(() => {
      landed = true;
      if (verb === 'set') P.proxy = server;
      if (verb === 'restore' && P.proxy === server) P.proxy = null;
      if (verb === 'clear') P.proxy = null;
      try { child.kill(); } catch {}
    }, writeDelayMs);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      if (landed) {
        cb(null, JSON.stringify({ enabled: !!P.proxy, server: P.proxy || '',
          ours: P.proxy === server, taken: false, takenBy: '' }) + '\n', '');
      } else {
        const err = new Error('killed');
        err.signal = signal || 'SIGTERM';
        err.killed = true;
        cb(err, '', '');
      }
    });
    return child;
  };
}
/* Real main.js wrapper + restoreSync closure in a vm ctx. */
const wrapFn = extractFn(mainSrc, 'async function sysproxyRun(verb, target) {');
const restoreSyncFn = extractFn(mainSrc, 'restoreSync: () => {')
  .replace(/^restoreSync: /, '');
function makeHost(P, opts) {
  opts = opts || {};
  const raw = createSysproxyRun({ exePath: 'C:\\fake\\ember-sysproxy.exe',
    execFileImpl: makeFakeHelper(P, opts) });
  const ctx = vm.createContext({
    console,
    sysproxyRunRaw: raw,
    sysproxyExe: 'C:\\fake\\ember-sysproxy.exe',
    sysproxyRestoreSync: (exe, server) => {
      P.order.push('restoreSync');
      if (P.proxy === server) P.proxy = null;
      return P.proxy !== server;
    },
  });
  vm.runInContext('let sysproxyServer = null;' +
    ' let sysproxyChain = Promise.resolve();' +
    ' let sysproxySetSeq = 0; let sysproxySealed = false;\n' +
    (opts.wrapFn || wrapFn) +
    '\nthis.__run = sysproxyRun;' +
    '\nthis.__srv = () => sysproxyServer;' +
    '\nthis.__restoreSync = ' + (opts.restoreSyncFn || restoreSyncFn) + ';', ctx);
  return { ctx, raw };
}
const SERVER = 'socks=127.0.0.1:10808';

(async () => {
  const host = await startStubHost({
    hostCall,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }),
    fetchText: async () => ({ ok: true, text: 'x'.repeat(65536) }),
    mozillaDashboard: async () => ({ status: 404, json: {}, text: '' }),
  });
  try {
    /* ---- MB-0 source locks ---- */
    ok(ctrlSrc.includes('async toggle(strategyId) {') &&
       ctrlSrc.includes('if (this.hopInUse) {') &&
       ctrlSrc.includes('if (this._dpiScanActive) {') &&
       ctrlSrc.includes("op.kind === 'hop-stop'") &&
       ctrlSrc.includes('get dpiScanActive()'),
      'MB-0a toggle guard doors present (hopInUse / scan / hop-stop / dpiScanActive)');
    ok(appSrc.includes("disableWithReason(btn, 'ciadpi is currently the V2Ray ByeDPI hop") &&
       appSrc.includes("disableWithReason(btn, 'The DPI strategy scan is running") &&
       appSrc.includes('wireToggleBtn(); // ADV8-2: re-enable'),
      'MB-0b Lab card disables toggle with reason (hop + scan) and re-enables after scan');
    ok(wrapFn.includes("if (verb === 'set' && sysproxySealed)") &&
       (wrapFn.match(/sysproxySealed/g) || []).length >= 2 &&
       restoreSyncFn.includes('sysproxySealed = true;') &&
       restoreSyncFn.indexOf('terminateInFlightSync') <
         restoreSyncFn.indexOf('sysproxyRestoreSync(sysproxyExe') &&
       sysproxySrc.includes('terminateInFlightSync') &&
       sysproxySrc.includes('inFlight.add(child)'),
      'MB-0c host seal at issue+execution; sync path seals, terminates, then restores');
    ok(appSrc.includes('byedpiHop: false') && mainSrc.includes('byedpiHop: false') &&
       appSrc.includes('dpiLabEnabled: false') && mainSrc.includes('dpiLabEnabled: false'),
      'MB-0d settings.byedpiHop + dpiLabEnabled DEFAULT OFF unchanged');

    /* ---- MB-1 ADV8-2 exact (shared hop): Lab ciadpi
     * adopted by the hop, Lab toggle Stop refuses, ciadpi
     * keeps serving the session; after hop release the
     * genuine toggle Stop works. ---- */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.start(EC.ZAPRET_STRATEGIES[0].id);
      await bye.startForHop();
      ok(bye.hopInUse === true && bye._hopShared === true && bye.running === true,
        'MB-1a hop rides the Lab ciadpi shared');
      const stopsBefore = S.stopCount;
      const t = await settle(bye.toggle(EC.ZAPRET_STRATEGIES[1].id));
      ok(!!t.e && /V2Ray ByeDPI hop/.test(t.e.message) &&
         S.stopCount === stopsBefore && S.procRunning.ciadpi === true &&
         bye.running === true && bye.hopInUse === true,
        'MB-1 (ADV8-2) Lab toggle Stop refuses under the live hop; ciadpi untouched',
        'err=' + (t.e && t.e.message));
      await bye.stopForHop();
      ok(S.procRunning.ciadpi === true && bye.running === true,
        'MB-1b stopForHop clears the share only — Lab ciadpi keeps running');
      await bye.toggle(EC.ZAPRET_STRATEGIES[0].id);
      ok(bye.running === false && S.procRunning.ciadpi === false,
        'MB-1c genuine Lab toggle Stop works after the hop releases');
      await bye.toggle(EC.ZAPRET_STRATEGIES[2].id);
      ok(bye.running === true && S.procRunning.ciadpi === true,
        'MB-1d genuine Lab toggle Start works with no hop/scan');
      await bye.stop();
    }

    /* ---- MB-2 ADV8-2 owned hop + hop-stop window ---- */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.startForHop();
      ok(bye.hopOwned === true && bye.running === true, 'MB-2a hop owns ciadpi');
      const t = await settle(bye.toggle(EC.ZAPRET_STRATEGIES[0].id));
      ok(!!t.e && /V2Ray ByeDPI hop/.test(t.e.message) &&
         S.procRunning.ciadpi === true && bye.running === true,
        'MB-2 (ADV8-2) Lab toggle refuses under an owned hop too');
      await bye.stopForHop();
      ok(bye.running === false && S.procRunning.ciadpi === false,
        'MB-2b genuine hop stop downs ciadpi');
    }

    /* ---- MB-3 ADV8-2 exact (scan): fetch held, toggle
     * Stop refuses (not overridden later), scan Cancel is
     * honoured — remaining strategies never start. ---- */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      const holdFetch = deferred();
      let fetches = 0;
      const { scan, cancel } = makeScan(EC, { holdFetch, onFetch: () => { fetches++; } });
      const scanP = settle(scan(null));
      await until(() => fetches >= 1 && bye.running, 'scan fetch held, ciadpi running');
      ok(bye.dpiScanActive === true, 'MB-3a scan claim visible to the card (dpiScanActive)');
      const stopsBefore = S.stopCount;
      const t = await settle(bye.toggle(EC.ZAPRET_STRATEGIES[0].id));
      ok(!!t.e && /strategy scan is running/.test(t.e.message) &&
         S.stopCount === stopsBefore && bye.running === true &&
         S.procRunning.ciadpi === true,
        'MB-3 (ADV8-2) Lab toggle Stop refuses mid-scan instead of being overridden',
        'err=' + (t.e && t.e.message));
      cancel();
      holdFetch.resolve();
      const out = await scanP;
      ok(out.ok === true && out.r.length === EC.ZAPRET_STRATEGIES.length &&
         out.r[0].ok === true &&
         out.r.slice(1).every((r) => /not run — scan cancelled/.test(r.error || '')) &&
         S.spawnCount === 1 && bye.running === false &&
         bye.dpiScanActive === false,
        'MB-3b scan Cancel honoured: remaining strategies never start, flag released',
        'spawns=' + S.spawnCount + ' results=' + JSON.stringify(out.r));
      await bye.toggle(EC.ZAPRET_STRATEGIES[0].id);
      ok(bye.running === true, 'MB-3c genuine toggle Start works after the scan');
      await bye.stop();
    }

    /* ---- MB-4 MUTATION: toggle guard removed — hop shape
     * kills ciadpi under the session; scan shape stop is
     * overridden and remaining strategies start. ---- */
    {
      resetS();
      const mutated = ctrlSrc
        .replace('if (this.hopInUse) {\n      throw new Error(\'ciadpi is currently the V2Ray ByeDPI hop — disconnect V2Ray before starting or stopping the DPI Lab.\');',
          'if (false) {\n      throw new Error(\'ciadpi is currently the V2Ray ByeDPI hop — disconnect V2Ray before starting or stopping the DPI Lab.\');')
        .replace('if (this._dpiScanActive) {\n      throw new Error(\'The DPI strategy scan is running — cancel the scan before starting or stopping the DPI Lab.\');',
          'if (false) {\n      throw new Error(\'The DPI strategy scan is running — cancel the scan before starting or stopping the DPI Lab.\');');
      ok(mutated !== ctrlSrc, 'MB-4a mutation applied (toggle guard removed)');
      const EC = loadControllers(mutated);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.start(EC.ZAPRET_STRATEGIES[0].id);
      await bye.startForHop();
      await bye.toggle(EC.ZAPRET_STRATEGIES[0].id);
      ok(S.procRunning.ciadpi === false && bye.hopInUse === true,
        'MB-4 (ADV8-2 MUTATION) unguarded toggle kills ciadpi under the live hop — MB-1 bites');
    }
    {
      resetS();
      const mutated = ctrlSrc.replace(
        'if (this._dpiScanActive) {\n      throw new Error(\'The DPI strategy scan is running — cancel the scan before starting or stopping the DPI Lab.\');',
        'if (false) {\n      throw new Error(\'The DPI strategy scan is running — cancel the scan before starting or stopping the DPI Lab.\');');
      const EC = loadControllers(mutated);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      const holdFetch = deferred();
      let fetches = 0;
      const { scan } = makeScan(EC, { holdFetch, onFetch: () => { fetches++; } });
      const scanP = settle(scan(null));
      await until(() => fetches >= 1 && bye.running, 'mutated scan fetch held');
      await bye.toggle(EC.ZAPRET_STRATEGIES[0].id); // explicit stop lands
      const stoppedMidScan = bye.running === false;
      holdFetch.resolve();
      const out = await scanP;
      ok(stoppedMidScan && out.ok === true && S.spawnCount === EC.ZAPRET_STRATEGIES.length,
        'MB-4b (ADV8-2 MUTATION) unguarded stop overridden: scan starts every remaining strategy — MB-3 bites',
        'spawns=' + S.spawnCount);
    }

    /* ---- MB-5 ADV8-3 exact: set helper held, quit settle
     * deadline fires, sync path seals + terminates +
     * restores — the held set never lands after quit. ---- */
    {
      const P = { proxy: null, order: [] };
      const { ctx, raw } = makeHost(P, { writeDelayMs: 400 });
      const setP = settle(ctx.__run('set', { server: SERVER }));
      await until(() => P.order.includes('set') && raw.inFlightCount() === 1,
        'set helper spawned and tracked');
      const qs = new QuitSettle({ log: { log: () => {} }, deadlineMs: 100,
        sysproxy: { restore: () => ctx.__run('restore', { server: ctx.__srv() }),
          restoreSync: () => ctx.__restoreSync() } });
      const res = await qs.settleForQuit();
      ok(res.timedOut === true && res.syncFinished === true &&
         P.order.join(',') === 'set,restoreSync',
        'MB-5a deadline fired; sync restore ran while the set helper was still held',
        'order=' + P.order.join(','));
      await sleep(600); // past the helper's would-be write
      const setOut = await setP;
      ok(P.proxy === null && ctx.__srv() === null && raw.inFlightCount() === 0 &&
         !!setOut.e,
        'MB-5 (ADV8-3) held set helper terminated before sync restore — no proxy lands after quit',
        'proxy=' + P.proxy + ' order=' + P.order.join(','));
    }

    /* ---- MB-6 ADV8-3 queued set: restore helper held, set
     * queued behind it unspawned, sync path seals — the
     * queued set never spawns. ---- */
    {
      const P = { proxy: SERVER, order: [] };
      const { ctx } = makeHost(P, { writeDelayMs: 250 });
      const restoreP = settle(ctx.__run('restore', { server: SERVER }));
      await until(() => P.order.includes('restore'), 'restore helper held');
      const setP = settle(ctx.__run('set', { server: SERVER }));
      await sleep(30);
      ctx.__restoreSync(); // seal + terminate held restore + sync restore
      await sleep(500);
      const setOut = await setP;
      await restoreP;
      ok(P.proxy === null && !P.order.slice(1).includes('set') &&
         setOut.ok === true && setOut.r.ours === false && ctx.__srv() === null,
        'MB-6 (ADV8-3) queued set refused at execution after the seal — never spawns, tracker not resurrected',
        'order=' + P.order.join(',') + ' proxy=' + P.proxy + ' srv=' + ctx.__srv());
    }

    /* ---- MB-7 genuine NEGs: normal set/restore through
     * the wrapper; terminate with nothing in flight;
     * restoreSync with no server. ---- */
    {
      const P = { proxy: null, order: [] };
      const { ctx, raw } = makeHost(P, { writeDelayMs: 20 });
      ok(raw.terminateInFlightSync() === true && raw.inFlightCount() === 0,
        'MB-7a terminate with no helper in flight is a true no-op');
      ok(ctx.__restoreSync() === true && P.order.length === 0,
        'MB-7b sync restore with nothing set is a true no-op');
    }
    {
      const P = { proxy: null, order: [] };
      const { ctx, raw } = makeHost(P, { writeDelayMs: 20 });
      const r = await ctx.__run('set', { server: SERVER });
      ok(P.proxy === SERVER && ctx.__srv() === SERVER && r.ours === true &&
         raw.inFlightCount() === 0,
        'MB-7c genuine set lands and is tracked for the quit restore');
      const qs = new QuitSettle({ log: { log: () => {} }, deadlineMs: 5000,
        sysproxy: { restore: () => { return ctx.__run('restore', { server: ctx.__srv() }); },
          restoreSync: () => ctx.__restoreSync() } });
      const res = await qs.settleForQuit();
      ok(res.timedOut === false && res.sysproxyRestored === true &&
         P.proxy === null && ctx.__srv() === null,
        'MB-7 (ADV8-3 NEG) genuine async quit restore removes the proxy, tracker cleared');
    }

    /* ---- MB-8 bounded residue: an unkillable helper
     * (kill is a no-op, pid alive) — terminate returns
     * false within its bound, never hangs, never throws. ---- */
    {
      const raw = createSysproxyRun({ exePath: 'C:\\fake\\ember-sysproxy.exe',
        execFileImpl: (exe, args, _o, cb) => ({
          pid: process.pid, exitCode: null, signalCode: null,
          kill: () => false }) });
      const p = settle(raw('set', { server: SERVER }));
      await sleep(20);
      const t0 = Date.now();
      const allDead = raw.terminateInFlightSync(200);
      const elapsed = Date.now() - t0;
      ok(allDead === false && elapsed >= 150 && elapsed < 2000,
        'MB-8 (ADV8-3) unkillable helper: bounded false within the wait, sync restore still runs after',
        'elapsed=' + elapsed);
      void p;
    }

    /* ---- MB-9 MUTATION: terminate call removed from the
     * sync path — the held set lands after the sync
     * restore (the exact ADV8-3 race). ---- */
    {
      const mutated = restoreSyncFn.replace(
        'try { sysproxyRunRaw.terminateInFlightSync(); } catch {}',
        '/* mutated: no terminate */');
      ok(mutated !== restoreSyncFn, 'MB-9a mutation applied (terminate removed)');
      const P = { proxy: null, order: [] };
      const { ctx } = makeHost(P, { writeDelayMs: 300, restoreSyncFn: mutated });
      const setP = settle(ctx.__run('set', { server: SERVER }));
      await until(() => P.order.includes('set'), 'mutated set helper held');
      ctx.__restoreSync();
      ok(P.proxy === null, 'MB-9b sync restore no-ops before the held set lands');
      await sleep(500);
      await setP;
      ok(P.proxy === SERVER,
        'MB-9 (ADV8-3 MUTATION) without terminate the held set lands after quit — MB-5 bites',
        'proxy=' + P.proxy);
    }

    /* ---- MB-10 MUTATION: execution-time seal removed —
     * the queued set spawns after the sync restore. ---- */
    {
      const mutated = wrapFn.replace(
        "if (verb === 'set' && sysproxySealed) {\n      sealedAtExecution = true;\n      return { enabled: false, server: '', ours: false, taken: false, takenBy: '' };\n    }\n    return sysproxyRunRaw(verb, target);",
        'return sysproxyRunRaw(verb, target);');
      ok(mutated !== wrapFn, 'MB-10a mutation applied (execution seal removed)');
      const P = { proxy: SERVER, order: [] };
      const { ctx } = makeHost(P, { writeDelayMs: 200, wrapFn: mutated });
      const restoreP = settle(ctx.__run('restore', { server: SERVER }));
      await until(() => P.order.includes('restore'), 'mutated restore helper held');
      const setP = settle(ctx.__run('set', { server: SERVER }));
      await sleep(30);
      ctx.__restoreSync();
      await sleep(600);
      await Promise.all([restoreP, setP]);
      ok(P.proxy === SERVER && P.order.includes('set'),
        'MB-10 (ADV8-3 MUTATION) without the execution seal the queued set lands after quit — MB-6 bites',
        'order=' + P.order.join(',') + ' proxy=' + P.proxy);
    }
  } finally {
    await host.stop().catch(() => {});
  }
  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
