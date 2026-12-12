'use strict';
/* BUILD 2067 fix round HA — adversarial round-3 ADV3-1 (High,
 * Mozilla stale catch teardown), ADV3-2 (High, ProcEngine
 * stale catch + stale-spawn), ADV3-3 (Medium, untracked
 * Mozilla setLocation), plus the same-class audit siblings
 * (stop() teardown, sing-box config write/delete, ByeDPI).
 *
 * Mechanism under lock: settlement gating (the Lantern ADV-1
 * shape generalized). Every connect attempt / stop / location
 * pick registers in an unsettled-ops set; a reconnect issues
 * nothing and resets no shared field until prior operations
 * settle, so a stale attempt's shared-name teardown
 * (proc.stop/tun.stop/inner disconnect — kept, because a
 * spawn/proxy-on landing after the cancelling stop would
 * otherwise leak) can only land BEFORE the newer attempt
 * owns anything. Genuine current failure still tears down
 * fully. Gate expiry = Failed may-live, nothing issued,
 * retry re-gates. Cancel during the gate settles cancelled
 * and paints nothing.
 *
 * Method: the REAL renderer/controllers.js under the stub
 * host (lantern2060 shape), scriptable proc/TUN state, held
 * spawns/proofs/inner-connect/pick. Exact probe shapes:
 * A held -> cancel stop -> reconnect B (must gate, no issue)
 * -> A settles -> B Connected untouched. Mutation controls
 * re-eval the source with each guard removed and assert the
 * bug resurrects.
 * Run: node electron/tools/build2067-ha-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8')
  .replace(/\r\n/g, '\n');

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

/* Scriptable host state: proc/TUN truth the assertions read. */
const S = {};
function resetS() {
  S.calls = [];            // [method, name] in issue order
  S.procRunning = {};      // name -> bool
  S.tunUp = false;
  S.holdSpawn = null;      // deferred: proc.start parks, lands on resolve
  S.spawnCount = 0;
}
resetS();
async function hostCall(method, params) {
  const name = (params && params.name) || '';
  S.calls.push([method, name]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.start': {
      S.spawnCount++;
      if (S.holdSpawn) { const h = S.holdSpawn; S.holdSpawn = null; await h.promise; }
      S.procRunning[name] = true;
      return { name, running: true, pid: 4242 };
    }
    case 'proc.stop': S.procRunning[name] = false; return { name, running: false, pid: 0 };
    case 'proc.state': return { name, running: !!S.procRunning[name], pid: S.procRunning[name] ? 4242 : 0, exitCode: S.procRunning[name] ? null : 0 };
    case 'proc.write': case 'proc.close-stdin': return { ok: true };
    case 'tun.start': S.tunUp = true; return { ok: true };
    case 'tun.stop': S.tunUp = false; return { ok: true };
    case 'tun.state': return { state: S.tunUp ? 'up' : 'down', message: 'stub' };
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
const callsOf = (method) => S.calls.filter(c => c[0] === method).length;
const lastIdx = (method) => S.calls.map(c => c[0]).lastIndexOf(method);
const firstIdxAfter = (method, idx) =>
  S.calls.findIndex((c, i) => i > idx && c[0] === method);

(async () => {
  const host = await startStubHost({
    hostCall,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }),
    mozillaDashboard: async () => ({ status: 200, json: {}, text: '' }),
  });
  try {
    let EC = loadControllers(ctrlSrc);
    ok(!!EC && !!EC.controllers.v2ray && !!EC.controllers.mozilla && !!EC.byedpi,
      'HA-R0 real controllers load under the stub host');

    /* A ProcEngine with a SOCKS port (so TUN + extraProof run)
     * but no SOCKS-verify dwell. */
    const makeProc = (ec) => {
      const eng = new ec.ProcEngine('v2ray',
        { ...ec.ENGINE_CFG.v2ray, verifySocks: false });
      eng._gatePollMs = 20;
      return eng;
    };

    /* ---- HA-1 ADV3-2 exact: A held in proof -> cancel ->
     * reconnect B gates (no spawn) -> A proof fails, stale
     * teardown lands -> B Connected, proc/TUN/running intact. */
    {
      resetS();
      const eng = makeProc(EC);
      const proof = deferred();
      let proofEntered = false;
      const aP = settle(eng.start([], '{"cfg":1}', {
        extraProof: async () => { proofEntered = true; await proof.promise; throw new Error('proof failed'); },
      }));
      for (let i = 0; i < 200 && !proofEntered; i++) await sleep(20);
      ok(proofEntered && S.tunUp === true && S.procRunning[eng.cfg.proc] === true,
        'HA-1a A held in proof with proc+TUN up');
      await eng.stop();
      ok(EC.engineState.get('v2ray') === 'Idle' && S.tunUp === false &&
         S.procRunning[eng.cfg.proc] === false,
        'HA-1b cancel stop settles Idle, proc/TUN down');
      const spawnsBeforeB = S.spawnCount;
      const bP = settle(eng.start([], '{"cfg":2}', {}));
      await sleep(200);
      ok(S.spawnCount === spawnsBeforeB &&
         EC.engineState.get('v2ray') === 'Starting',
        'HA-1c reconnect B gates under Starting, issues no spawn while A is unsettled',
        'spawns=' + S.spawnCount + ' word=' + EC.engineState.get('v2ray'));
      proof.resolve();
      const a = await aP;
      const b = await bP;
      ok(!!a.e && a.e.cancelled === true && b.ok === true &&
         EC.engineState.get('v2ray') === 'Connected' && eng.running === true &&
         S.procRunning[eng.cfg.proc] === true && S.tunUp === true &&
         eng.tunRaised === true,
        'HA-1 (ADV3-2) A settles cancelled, its teardown lands before B spawns, B Connected untouched (proc/TUN/running)',
        'word=' + EC.engineState.get('v2ray') + ' running=' + eng.running +
        ' proc=' + S.procRunning[eng.cfg.proc] + ' tun=' + S.tunUp);
      ok(firstIdxAfter('proc.start', lastIdx('proc.stop')) > lastIdx('proc.stop') &&
         eng._unsettledOps.size === 0,
        'HA-1d B spawn strictly after the last stale teardown; ops set empties');
      await eng.stop();
    }

    /* ---- HA-2 ADV3-2 stale-spawn: spawn held -> cancel ->
     * B gates -> spawn lands (leaked proc) -> stale teardown
     * kills it -> B Connected. */
    {
      resetS();
      const eng = makeProc(EC);
      S.holdSpawn = deferred();
      const spawnHold = S.holdSpawn;
      const aP = settle(eng.start([], '{"cfg":1}', {}));
      await sleep(100);
      await eng.stop();
      const bP = settle(eng.start([], '{"cfg":2}', {}));
      await sleep(200);
      ok(S.spawnCount === 1 && EC.engineState.get('v2ray') === 'Starting',
        'HA-2a B gates, no second spawn while A spawn is held');
      spawnHold.resolve();
      const a = await aP;
      const b = await bP;
      ok(!!a.e && a.e.cancelled === true && b.ok === true &&
         EC.engineState.get('v2ray') === 'Connected' && eng.running === true &&
         S.procRunning[eng.cfg.proc] === true && S.tunUp === true,
        'HA-2 (ADV3-2 stale-spawn) landed spawn torn down before B, B Connected untouched');
      await eng.stop();
    }

    /* ---- HA-3 genuine current failure still tears down fully. */
    {
      resetS();
      const eng = makeProc(EC);
      const a = await settle(eng.start([], '{"cfg":1}', {
        extraProof: async () => { throw new Error('proof failed'); },
      }));
      ok(!!a.e && !a.e.cancelled && EC.engineState.get('v2ray') === 'Failed' &&
         eng.running === false && S.procRunning[eng.cfg.proc] === false &&
         S.tunUp === false && eng.tunRaised === false &&
         callsOf('tun.stop') >= 1 && callsOf('proc.stop') >= 1,
        'HA-3 (ADV3-2 NEG) genuine failure tears down TUN+proc fully, Failed, nothing leaked');
    }

    /* ---- HA-4 gate expiry: Failed may-live, nothing issued,
     * retry re-gates then connects. Cancel during gate:
     * settles cancelled, paints nothing. */
    {
      resetS();
      const eng = makeProc(EC);
      eng._gateBudgetMs = 300;
      const proof = deferred();
      let entered = false;
      const aP = settle(eng.start([], '{"cfg":1}', {
        extraProof: async () => { entered = true; await proof.promise; throw new Error('proof failed'); },
      }));
      for (let i = 0; i < 200 && !entered; i++) await sleep(20);
      await eng.stop();
      const spawns = S.spawnCount;
      const b = await settle(eng.start([], '{"cfg":2}', {}));
      ok(!!b.e && /did not start connecting/.test(b.e.message) &&
         EC.engineState.get('v2ray') === 'Failed' && S.spawnCount === spawns,
        'HA-4a gate expiry: Failed may-live, no spawn issued', b.e && b.e.message);
      proof.resolve();
      await aP;
      eng._gateBudgetMs = 0;
      const c = await settle(eng.start([], '{"cfg":3}', {}));
      ok(c.ok === true && EC.engineState.get('v2ray') === 'Connected' &&
         S.procRunning[eng.cfg.proc] === true,
        'HA-4b retry after A settles connects normally');
      await eng.stop();

      resetS();
      const eng2 = makeProc(EC);
      const proof2 = deferred();
      let entered2 = false;
      const a2P = settle(eng2.start([], '{"cfg":1}', {
        extraProof: async () => { entered2 = true; await proof2.promise; throw new Error('proof failed'); },
      }));
      for (let i = 0; i < 200 && !entered2; i++) await sleep(20);
      await eng2.stop();
      const b2P = settle(eng2.start([], '{"cfg":2}', {}));
      await sleep(150);
      await eng2.stop(); // cancel during the gate
      const b2 = await b2P;
      ok(!!b2.e && b2.e.cancelled === true &&
         EC.engineState.get('v2ray') === 'Idle',
        'HA-4c cancel during gate settles cancelled, word Idle (stop owns it)');
      proof2.resolve();
      const a2 = await a2P;
      ok(!!a2.e && a2.e.cancelled === true &&
         EC.engineState.get('v2ray') === 'Idle' &&
         S.procRunning[eng2.cfg.proc] === false && S.tunUp === false &&
         eng2._unsettledOps.size === 0,
        'HA-4d A settles after gate-cancel: teardown lands, Idle, nothing leaked, set empties');
    }

    /* ---- Mozilla seam: stub inner (connect/disconnect/
     * setLocation) over a scriptable proxy flag + order log. */
    const makeMozilla = (ec) => {
      const moz = ec.controllers.mozilla;
      moz._gatePollMs = 20;
      moz._gateBudgetMs = 0;
      moz.running = false; moz.tunRaised = false;
      moz._connectFlight = null;
      if (moz._unsettledOps) moz._unsettledOps.clear();
      ec.engineState.set('mozilla', 'Idle');
      const M = { proxyOn: false, location: '', order: [], connects: 0,
        connectImpl: null, pickImpl: null };
      moz._inner = {
        cancelPrepare() {},
        async connect() {
          M.connects++; M.order.push('connect');
          if (M.connectImpl) return M.connectImpl();
          M.proxyOn = true;
          return { connected: true };
        },
        async disconnect() { M.order.push('disconnect'); M.proxyOn = false; return { connected: false }; },
        async setLocation(country) {
          M.order.push('pick:' + country);
          if (M.pickImpl) return M.pickImpl(country);
          M.location = country; M.proxyOn = true; // core restarts proxy on the pick
          return { ok: true };
        },
      };
      moz._statusNow = async () => ({});
      moz.mozillaTrafficProof = async () => ({});
      return { moz, M };
    };

    /* ---- HA-5 ADV3-1 exact: A held in inner connect ->
     * cancel -> B gates -> A lands proxy-on, stale teardown
     * disconnects -> B Connected, proxy on, running intact. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      const hold = deferred();
      M.connectImpl = async () => { await hold.promise; M.proxyOn = true; return { connected: true }; };
      const aP = settle(moz.start());
      await sleep(100);
      await moz.stop();
      ok(EC.engineState.get('mozilla') === 'Idle' && M.proxyOn === false,
        'HA-5a cancel stop settles Idle, proxy off');
      M.connectImpl = null;
      const bP = settle(moz.start());
      await sleep(200);
      ok(M.connects === 1 && EC.engineState.get('mozilla') === 'Starting',
        'HA-5b reconnect B gates under Starting, issues no inner connect while A is unsettled',
        'connects=' + M.connects + ' word=' + EC.engineState.get('mozilla'));
      hold.resolve();
      const a = await aP;
      const b = await bP;
      ok(!!a.e && a.e.cancelled === true && b.ok === true &&
         EC.engineState.get('mozilla') === 'Connected' && moz.running === true &&
         M.proxyOn === true && moz.tunRaised === true &&
         moz._unsettledOps.size === 0,
        'HA-5 (ADV3-1) A settles cancelled, stale disconnect lands before B connects, B Connected untouched (proxy/running)',
        'word=' + EC.engineState.get('mozilla') + ' proxy=' + M.proxyOn +
        ' order=' + M.order.join(','));
      ok(M.order.lastIndexOf('disconnect') < M.order.lastIndexOf('connect'),
        'HA-5c stale disconnect strictly before B connect in the order log');
      await moz.stop();
    }

    /* ---- HA-6 genuine Mozilla failure tears down. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      M.connectImpl = async () => { M.proxyOn = true; throw new Error('core refused'); };
      const a = await settle(moz.start());
      ok(!!a.e && /core refused/.test(a.e.message) &&
         EC.engineState.get('mozilla') === 'Failed' && moz.running === false &&
         M.proxyOn === false && M.order.includes('disconnect'),
        'HA-6 (ADV3-1 NEG) genuine failure disconnects the proxy, Failed, nothing leaked');
    }

    /* ---- HA-7 ADV3-3 exact: held pick while Connected ->
     * disconnect -> reconnect B gates -> pick lands (proxy
     * restart), stale pick disconnects + cancelled, paints
     * nothing -> B Connected on the picked location. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      ok(EC.engineState.get('mozilla') === 'Connected' && M.proxyOn === true,
        'HA-7a session Connected before the pick');
      const hold = deferred();
      M.pickImpl = async (country) => {
        await hold.promise; M.location = country; M.proxyOn = true; return { ok: true };
      };
      const pickP = settle(moz.setLocation('DE'));
      await sleep(50);
      await moz.stop();
      ok(EC.engineState.get('mozilla') === 'Idle' && M.proxyOn === false,
        'HA-7b disconnect during held pick settles Idle, proxy off');
      const connectsBeforeB = M.connects;
      const bP = settle(moz.start());
      await sleep(200);
      ok(M.connects === connectsBeforeB &&
         EC.engineState.get('mozilla') === 'Starting',
        'HA-7c reconnect B gates on the held pick, issues no connect');
      hold.resolve();
      const pick = await pickP;
      const b = await bP;
      ok(!!pick.e && pick.e.cancelled === true && b.ok === true &&
         EC.engineState.get('mozilla') === 'Connected' && moz.running === true &&
         M.proxyOn === true && M.location === 'DE' &&
         moz._unsettledOps.size === 0,
        'HA-7 (ADV3-3) held pick lands, settles cancelled painting nothing, B Connected untouched on the picked location',
        'word=' + EC.engineState.get('mozilla') + ' proxy=' + M.proxyOn +
        ' order=' + M.order.join(','));
      ok(M.order.lastIndexOf('disconnect') < M.order.lastIndexOf('connect'),
        'HA-7d stale pick disconnect strictly before B connect');
      await moz.stop();
    }

    /* ---- HA-8 setLocation genuine paths + stale re-proof. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      await moz.setLocation('NL');
      ok(EC.engineState.get('mozilla') === 'Connected' && M.location === 'NL',
        'HA-8a (ADV3-3 NEG) live pick re-proves and re-earns Connected');
      moz._statusNow = async () => ({ connect_failure: 'wake failed' });
      const bad = await settle(moz.setLocation('FR'));
      ok(!!bad.e && EC.engineState.get('mozilla') === 'Failed',
        'HA-8b (ADV3-3 NEG) live pick with failing re-proof paints Failed');
      moz._statusNow = async () => ({});
      await moz.stop();

      /* Stale during re-proof: pick lands, proof held,
       * disconnect + reconnect gates, proof fails — no
       * Failed paint over B. */
      resetS();
      const m2 = makeMozilla(EC);
      await m2.moz.start();
      const proofHold = deferred();
      m2.moz.mozillaTrafficProof = async () => {
        await proofHold.promise; throw new Error('proof failed');
      };
      const pickP = settle(m2.moz.setLocation('DE'));
      await sleep(100);
      ok(EC.engineState.get('mozilla') === 'Connecting',
        'HA-8c live pick drops word to Connecting during re-proof');
      await m2.moz.stop();
      m2.moz.mozillaTrafficProof = async () => ({});
      const bP = settle(m2.moz.start());
      await sleep(150);
      proofHold.resolve();
      const pick = await pickP;
      const b = await bP;
      ok(!!pick.e && pick.e.cancelled === true && b.ok === true &&
         EC.engineState.get('mozilla') === 'Connected' &&
         m2.M.proxyOn === true && m2.moz.running === true,
        'HA-8d stale re-proof failure paints no Failed over B; B Connected untouched');
      await m2.moz.stop();
    }

    /* ---- HA-9 ByeDPI audit sibling: held spawn -> cancel ->
     * B gates -> A lands + stale teardown -> B Connected. */
    {
      resetS();
      const bye = EC.byedpi;
      bye._gatePollMs = 20;
      S.holdSpawn = deferred();
      const spawnHold = S.holdSpawn;
      const aP = settle(bye.start('zap-split'));
      await sleep(100);
      await bye.stop();
      const bP = settle(bye.start('zap-tlsrec'));
      await sleep(200);
      ok(S.spawnCount === 1 && EC.engineState.get('byedpi') === 'Starting',
        'HA-9a ByeDPI reconnect gates, no second spawn while A is held');
      spawnHold.resolve();
      const a = await aP;
      const b = await bP;
      ok(!!a.e && a.e.cancelled === true && b.ok === true &&
         EC.engineState.get('byedpi') === 'Connected' && bye.running === true &&
         S.procRunning.ciadpi === true && bye.strategy === 'zap-tlsrec' &&
         bye._unsettledOps.size === 0,
        'HA-9 (ADV3-2 audit) ByeDPI stale attempt torn down before B, B Connected untouched');
      await bye.stop();
    }

    /* ---- Mutations: each guard removed resurrects its bug. */
    /* HA-10 Proc gate removed. */
    {
      const mutated = ctrlSrc.replace(
        'await this._awaitPriorOps(gen,\n          [op, ...((opts && opts._gateExclude) || [])]);\n      } catch (e) {\n        if ((e && e.cancelled) || this._gen.stale(gen)) {\n          throw (e && e.cancelled) ? e : connectCancelledError(this.engine);\n        }\n        engineState.set(this.engine, \'Failed\');\n        throw e;\n      }\n      return await this._startAttempt(gen, extraArgs, configText, opts);',
        'await Promise.resolve();\n      } catch (e) { throw e; }\n      return await this._startAttempt(gen, extraArgs, configText, opts);');
      ok(mutated !== ctrlSrc, 'HA-10 harness: Proc gate mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const eng = makeProc(ECm);
      const proof = deferred();
      let entered = false;
      const aP = settle(eng.start([], '{"cfg":1}', {
        extraProof: async () => { entered = true; await proof.promise; throw new Error('proof failed'); },
      }));
      for (let i = 0; i < 200 && !entered; i++) await sleep(20);
      await eng.stop();
      const b = await settle(eng.start([], '{"cfg":2}', {}));
      const connectedB = ECm.engineState.get('v2ray') === 'Connected' &&
        S.procRunning[eng.cfg.proc] === true;
      proof.resolve();
      await aP;
      await sleep(50);
      ok(b.ok === true && connectedB &&
         ECm.engineState.get('v2ray') === 'Connected' &&
         (S.procRunning[eng.cfg.proc] === false || eng.running === false || S.tunUp === false),
        'HA-10 (ADV3-2 MUTATION) ungated reconnect: stale teardown kills B under Connected — proving HA-1 bites',
        'word=' + ECm.engineState.get('v2ray') + ' proc=' + S.procRunning[eng.cfg.proc] +
        ' running=' + eng.running + ' tun=' + S.tunUp);
    }
    /* HA-11 Mozilla gate removed (second _awaitPriorOps site). */
    {
      const marker = 'return await this._startAttempt(gen, extraArgs, configText, opts);\n    } finally { op.settle(); }\n  }\n  async _startAttempt(gen, extraArgs, configText, opts) {\n    const proxyMode = captureProxyMode(opts);\n    this._connectProxyMode = proxyMode;';
      const idx = ctrlSrc.indexOf(marker);
      ok(idx > 0, 'HA-11 harness: Mozilla start site located');
      const head = ctrlSrc.slice(0, idx);
      const gateAt = head.lastIndexOf('await this._awaitPriorOps(gen,');
      const mutated = ctrlSrc.slice(0, gateAt) +
        'await Promise.resolve(); // mutated gate\n        if (false) await this._awaitPriorOps(gen,' +
        ctrlSrc.slice(gateAt + 'await this._awaitPriorOps(gen,'.length);
      ok(mutated !== ctrlSrc, 'HA-11 harness: Mozilla gate mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const { moz, M } = makeMozilla(ECm);
      const hold = deferred();
      M.connectImpl = async () => { await hold.promise; M.proxyOn = true; return { connected: true }; };
      const aP = settle(moz.start());
      await sleep(100);
      await moz.stop();
      M.connectImpl = null;
      const b = await settle(moz.start());
      const connectedB = ECm.engineState.get('mozilla') === 'Connected' && M.proxyOn === true;
      hold.resolve();
      await aP;
      await sleep(50);
      ok(b.ok === true && connectedB &&
         ECm.engineState.get('mozilla') === 'Connected' && M.proxyOn === false,
        'HA-11 (ADV3-1 MUTATION) ungated reconnect: stale disconnect kills B proxy under Connected — proving HA-5 bites',
        'word=' + ECm.engineState.get('mozilla') + ' proxy=' + M.proxyOn);
    }
    /* HA-12 setLocation tracking removed. */
    {
      const mutated = ctrlSrc.replace(
        "const op = this._registerOp('location');",
        'const op = { settle() {} };');
      ok(mutated !== ctrlSrc, 'HA-12 harness: setLocation tracking mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const { moz, M } = makeMozilla(ECm);
      await moz.start();
      const hold = deferred();
      M.pickImpl = async (country) => {
        await hold.promise; M.location = country; M.proxyOn = true; return { ok: true };
      };
      const pickP = settle(moz.setLocation('DE'));
      await sleep(50);
      await moz.stop();
      const b = await settle(moz.start());
      const connectedB = ECm.engineState.get('mozilla') === 'Connected' && M.proxyOn === true;
      hold.resolve();
      await pickP;
      await sleep(50);
      ok(b.ok === true && connectedB &&
         ECm.engineState.get('mozilla') === 'Connected' && M.proxyOn === false,
        'HA-12 (ADV3-3 MUTATION) untracked pick: stale pick disconnect kills B proxy under Connected — proving HA-7 bites',
        'word=' + ECm.engineState.get('mozilla') + ' proxy=' + M.proxyOn);
    }
    /* HA-13 ByeDPI gate removed. */
    {
      const mutated = ctrlSrc.replace(
        'await awaitPriorUnsettledOps(this._unsettledOps,\n          [op, ...(gateExclude || [])], {',
        'await Promise.resolve(); if (false) await awaitPriorUnsettledOps(this._unsettledOps,\n          [op, ...(gateExclude || [])], {');
      ok(mutated !== ctrlSrc, 'HA-13 harness: ByeDPI gate mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const bye = ECm.byedpi;
      bye._gatePollMs = 20;
      S.holdSpawn = deferred();
      const spawnHold = S.holdSpawn;
      const aP = settle(bye.start('zap-split'));
      await sleep(100);
      await bye.stop();
      const b = await settle(bye.start('zap-tlsrec'));
      const connectedB = ECm.engineState.get('byedpi') === 'Connected' &&
        S.procRunning.ciadpi === true;
      spawnHold.resolve();
      await aP;
      await sleep(50);
      ok(b.ok === true && connectedB &&
         ECm.engineState.get('byedpi') === 'Connected' &&
         (S.procRunning.ciadpi === false || bye.running === false),
        'HA-13 (ADV3-2 audit MUTATION) ungated ByeDPI reconnect: stale teardown kills B under Connected — proving HA-9 bites',
        'word=' + ECm.engineState.get('byedpi') + ' proc=' + S.procRunning.ciadpi +
        ' running=' + bye.running);
    }
  } finally {
    try { await host.stop(); } catch {}
    try { if (host.restore) host.restore(); } catch {}
  }
  console.log(fails === 0
    ? '\nALL BUILD2067-HA STUB TESTS PASS (' + count + ' checks)'
    : '\nBUILD2067-HA FAILURES: ' + fails + '/' + count);
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
