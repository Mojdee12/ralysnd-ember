'use strict';
/* BUILD 2067 fix round IB — adversarial round-4 ADV4-3
 * (Medium): ByeDPI hop issued stop landing after the next
 * hop start kills ciadpi under the newer session.
 *
 * Mechanism under lock: hop start/stop settlement tracking
 * (the ADV3-2 unsettled-ops shape). startForHop registers a
 * 'hop-start' op and gates (bounded) on the operations
 * registered before it before adopting a running ciadpi or
 * spawning fresh — the old running early-return bypassed
 * the gate and returned ok owning nothing while a held
 * stopForHop was still in flight. stopForHop registers a
 * 'hop-stop' op at issue. Gate expiry = honest Failed
 * may-live, nothing issued, retry re-gates; a stop issued
 * during the gate settles the hop start cancelled. Lab
 * sharing is preserved: a Lab-owned ciadpi is shared, never
 * stolen, and stopForHop still will not kill it.
 * settings.byedpiHop stays DEFAULT OFF.
 *
 * Method: the REAL renderer/controllers.js under the stub
 * host (build2067-ha shape), scriptable proc state, held
 * proc.stop. Exact probe shape: hop up -> stopForHop held
 * at proc.stop -> B startForHop (must gate, no early
 * return, no spawn) -> stop lands -> B spawns fresh and
 * owns ciadpi. Mutation control re-evals the source with
 * the hop gate removed and asserts the bug resurrects.
 * Run: node electron/tools/build2067-ib-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8');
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
const settle = (p) => p.then(() => ({ ok: true }), (e) => ({ e }));

const S = {};
function resetS() {
  S.calls = [];
  S.procRunning = {};
  S.holdStop = null;   // deferred: proc.stop parks until released
  S.failStop = false;  // proc.stop refused by the service
  S.spawnCount = 0;
}
resetS();
async function hostCall(method, params) {
  const name = (params && params.name) || '';
  S.calls.push([method, name]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.start':
      S.spawnCount++;
      S.procRunning[name] = true;
      return { name, running: true, pid: 4242 };
    case 'proc.stop': {
      if (S.holdStop) await S.holdStop.promise;
      if (S.failStop) throw new Error('service refused proc.stop');
      S.procRunning[name] = false;
      return { name, running: false, pid: 0 };
    }
    case 'proc.state': return { name, running: !!S.procRunning[name], pid: S.procRunning[name] ? 4242 : 0, exitCode: S.procRunning[name] ? null : 0 };
    case 'proc.write': case 'proc.close-stdin': return { ok: true };
    case 'tun.start': return { ok: true };
    case 'tun.stop': return { ok: true };
    case 'tun.state': return { state: 'down', message: 'stub' };
    default: return { ok: true };
  }
}
function loadControllers(src) {
  const token = global.window && global.window.__EMBER_API_TOKEN__;
  global.window = { __appRoot: 'C:\\app', __emberSettings: { tunMode: true, dpiLabEnabled: true },
    __EMBER_API_TOKEN__: token };
  eval(src); // eslint-disable-line no-eval
  return global.window.EmberControllers;
}
const opKinds = (bye) => [...bye._unsettledOps].map((e) => e.kind);
const lastIdx = (method) => S.calls.map(c => c[0]).lastIndexOf(method);

(async () => {
  const host = await startStubHost({
    hostCall,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }),
    mozillaDashboard: async () => ({ status: 200, json: {}, text: '' }),
  });
  try {
    /* Shape locks: registration + gate present, the bypass
     * early-return gone, default OFF in both defaults. */
    ok(ctrlSrc.includes("registerUnsettledOp(this._unsettledOps, 'hop-start')") &&
       ctrlSrc.includes("registerUnsettledOp(this._unsettledOps, 'hop-stop')"),
      'IB-R0 hop start/stop register unsettled ops (hop-start/hop-stop)');
    const hopRegion = ctrlSrc.slice(ctrlSrc.indexOf('startForHop() {'),
      ctrlSrc.indexOf('async start(strategyId)'));
    ok(!hopRegion.includes('if (this.running) return;') &&
       hopRegion.includes('await awaitPriorUnsettledOps(this._unsettledOps, [op], {'),
      'IB-R0b no running early-return bypass; startForHop gates on prior ops');
    ok(appSrc.includes('byedpiHop: false') && mainSrc.includes('byedpiHop: false'),
      'IB-R0c settings.byedpiHop DEFAULT OFF unchanged (renderer + main)');

    /* ---- IB-1 ADV4-3 exact: hop up -> stopForHop held at
     * proc.stop -> B startForHop gates (no return, no
     * spawn) -> stop lands -> B spawns fresh and owns. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.startForHop();
      ok(bye.running === true && bye.hopOwned === true &&
         S.procRunning.ciadpi === true && S.spawnCount === 1 &&
         EC.engineState.get('byedpi') === 'Connected',
        'IB-1a genuine hop start: ciadpi up, hop-owned, Connected');
      S.holdStop = deferred();
      const stopHold = S.holdStop;
      const stopP = settle(bye.stopForHop());
      await sleep(100);
      ok(bye.hopOwned === false && bye.running === true &&
         opKinds(bye).includes('hop-stop') && opKinds(bye).includes('stop'),
        'IB-1b issued stopForHop held at proc.stop, registered (hop-stop+stop), running still true',
        'ops=' + opKinds(bye).join(','));
      let bSettled = false;
      const bP = settle(bye.startForHop()).then((r) => { bSettled = true; return r; });
      await sleep(250);
      ok(bSettled === false && S.spawnCount === 1 &&
         opKinds(bye).includes('hop-start'),
        'IB-1c B startForHop gates on the unsettled stop: no early return, no spawn',
        'settled=' + bSettled + ' spawns=' + S.spawnCount + ' ops=' + opKinds(bye).join(','));
      S.holdStop = null;
      stopHold.resolve();
      const stop = await stopP;
      const b = await bP;
      ok(stop.ok === true && b.ok === true && bye.running === true &&
         bye.hopOwned === true && S.procRunning.ciadpi === true &&
         S.spawnCount === 2 && bye._unsettledOps.size === 0,
        'IB-1 (ADV4-3) held stop lands first, B spawns fresh and owns ciadpi, ops set empties',
        'running=' + bye.running + ' owned=' + bye.hopOwned +
        ' proc=' + S.procRunning.ciadpi + ' spawns=' + S.spawnCount);
      ok(lastIdx('proc.start') > lastIdx('proc.stop'),
        'IB-1d B spawn strictly after the held stop landed');
      await bye.stopForHop();
      ok(bye.running === false && bye.hopOwned === false &&
         S.procRunning.ciadpi === false && bye._unsettledOps.size === 0,
        'IB-1e genuine hop stop: ciadpi down, ownership cleared, set empties');
    }

    /* ---- IB-2 gate expiry: bounded honest failure, retry
     * re-gates/connects after the stop settles. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.startForHop();
      S.holdStop = deferred();
      const stopHold = S.holdStop;
      const stopP = settle(bye.stopForHop());
      await sleep(100);
      bye._gateBudgetMs = 300;
      const b = await settle(bye.startForHop());
      ok(!!b.e && /did not start connecting/.test(b.e.message) &&
         EC.engineState.get('byedpi') === 'Failed' &&
         S.spawnCount === 1 && bye.hopOwned === false,
        'IB-2a gate expiry: honest may-live failure, Failed, nothing issued',
        b.e && b.e.message);
      S.holdStop = null;
      stopHold.resolve();
      await stopP;
      bye._gateBudgetMs = 0;
      const c = await settle(bye.startForHop());
      ok(c.ok === true && bye.running === true && bye.hopOwned === true &&
         S.procRunning.ciadpi === true && bye._unsettledOps.size === 0,
        'IB-2b retry after the stop settles connects and owns ciadpi');
      await bye.stopForHop();
    }

    /* ---- IB-3 stop issued during the hop gate cancels B:
     * no resurrection after the newer stop. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.startForHop();
      S.holdStop = deferred();
      const stopHold = S.holdStop;
      const stopP = settle(bye.stopForHop());
      await sleep(100);
      const bP = settle(bye.startForHop());
      await sleep(150);
      const stop2P = settle(bye.stopForHop()); // newer stop during the gate
      const b = await bP;
      ok(!!b.e && b.e.cancelled === true && S.spawnCount === 1,
        'IB-3a stop during the hop gate settles B cancelled, no spawn',
        b.e && b.e.message);
      S.holdStop = null;
      stopHold.resolve();
      await stopP;
      await stop2P;
      await sleep(100);
      ok(bye.running === false && S.procRunning.ciadpi === false &&
         S.spawnCount === 1 && bye._unsettledOps.size === 0 &&
         EC.engineState.get('byedpi') === 'Idle',
        'IB-3b stops land, Idle, ciadpi stays down (no resurrection), set empties');
    }

    /* ---- IB-4 genuine paths: Lab sharing preserved, hop
     * adopt while owned, double hop start joins one flight. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.start('zap-split'); // Lab ciadpi
      const spawns = S.spawnCount;
      await bye.startForHop();
      ok(bye.running === true && bye.hopOwned === false &&
         S.spawnCount === spawns,
        'IB-4a Lab ciadpi shared by the hop, not stolen, no second spawn');
      await bye.stopForHop();
      ok(bye.running === true && S.procRunning.ciadpi === true,
        'IB-4b stopForHop does not kill the Lab ciadpi it never owned');
      await bye.stop();
      await bye.startForHop();
      await bye.startForHop(); // already hop-owned: adopt, no respawn
      ok(bye.running === true && bye.hopOwned === true &&
         S.spawnCount === spawns + 1,
        'IB-4c already hop-owned startForHop adopts without respawn');
      await bye.stopForHop();

      /* Double start during a held stop joins one flight. */
      await bye.startForHop();
      S.holdStop = deferred();
      const stopHold = S.holdStop;
      const stopP = settle(bye.stopForHop());
      await sleep(100);
      const spawnsBefore = S.spawnCount;
      const b1 = bye.startForHop();
      const b2 = bye.startForHop();
      ok(b1 === b2, 'IB-4d double startForHop during the gate joins one flight');
      S.holdStop = null;
      stopHold.resolve();
      await stopP;
      await settle(b1);
      ok(S.spawnCount === spawnsBefore + 1 && bye.hopOwned === true &&
         S.procRunning.ciadpi === true,
        'IB-4e joined hop start spawns exactly once after the stop lands');
      await bye.stopForHop();
    }

    /* ---- IB-5 refused stop: ciadpi survives, hop shares
     * it without stealing ownership. */
    {
      resetS();
      const EC = loadControllers(ctrlSrc);
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      await bye.startForHop();
      S.failStop = true;
      const stop = await settle(bye.stopForHop());
      ok(!!stop.e && bye.running === true && bye.hopOwned === false &&
         EC.engineState.get('byedpi') === 'Failed',
        'IB-5a refused hop stop: Failed, running kept honest, ownership cleared');
      const spawns = S.spawnCount;
      const b = await settle(bye.startForHop());
      ok(b.ok === true && bye.running === true && bye.hopOwned === false &&
         S.spawnCount === spawns && S.procRunning.ciadpi === true,
        'IB-5b surviving ciadpi shared after the refused stop settled, not stolen');
      S.failStop = false;
      await bye.stop();
      ok(S.procRunning.ciadpi === false && bye._unsettledOps.size === 0,
        'IB-5c Lab stop tears the survivor down, set empties');
    }

    /* ---- IB-6 MUTATION: hop gate removed resurrects
     * ADV4-3 — B returns ok owning nothing, held stop then
     * kills ciadpi under it. */
    {
      const mutated = ctrlSrc.replace(
        'await awaitPriorUnsettledOps(this._unsettledOps, [op], {\n          only: priorOps,',
        'await Promise.resolve(); if (false) await awaitPriorUnsettledOps(this._unsettledOps, [op], {\n          only: priorOps,');
      ok(mutated !== ctrlSrc, 'IB-6 harness: hop gate mutation applied');
      resetS();
      const ECm = loadControllers(mutated);
      const bye = ECm.byedpi;
      bye._gatePollMs = 20;
      await bye.startForHop();
      S.holdStop = deferred();
      const stopHold = S.holdStop;
      const stopP = settle(bye.stopForHop());
      await sleep(100);
      const b = await settle(bye.startForHop());
      const bOwnedNothing = b.ok === true && bye.hopOwned === false &&
        bye.running === true;
      S.holdStop = null;
      stopHold.resolve();
      await stopP;
      await sleep(50);
      ok(bOwnedNothing && S.procRunning.ciadpi === false &&
         bye.running === false,
        'IB-6 (ADV4-3 MUTATION) ungated hop start returns owning nothing, held stop kills ciadpi under B — proving IB-1 bites',
        'ownedNothing=' + bOwnedNothing + ' proc=' + S.procRunning.ciadpi +
        ' running=' + bye.running);
    }
  } finally {
    try { await host.stop(); } catch {}
    try { if (host.restore) host.restore(); } catch {}
  }
  console.log(fails === 0
    ? '\nALL BUILD2067-IB STUB TESTS PASS (' + count + ' checks)'
    : '\nBUILD2067-IB FAILURES: ' + fails + '/' + count);
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
