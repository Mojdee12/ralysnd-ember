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
 * BUILD 2067 fix round IA extends this suite with the
 * round-4 ADV4-1 (Mozilla pick during in-flight stop) and
 * ADV4-2 (sing-box cancel stops wrong face; stop during
 * config write overridden by fresh gen) exact shapes,
 * genuine paths, and mutation controls (IA-* below).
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
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8')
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
  S.holdConfigWrite = null; // deferred: sing-box config write parks
  S.configExists = false;
  S.configWrites = 0;
  S.configDeletes = 0;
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
    writeEngineConfig: async (body) => {
      S.configWrites++;
      if (S.holdConfigWrite) { const h = S.holdConfigWrite; S.holdConfigWrite = null; await h.promise; }
      S.configExists = true;
      return '/tmp/engine-configs/' + String((body && body.name) || 'config');
    },
    deleteEngineConfig: async () => {
      S.configDeletes++;
      const was = S.configExists; S.configExists = false;
      return { deleted: was };
    },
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
        connectImpl: null, pickImpl: null, disconnectImpl: null,
        abandonImpl: null };
      moz.abandonSignInFlow = async () => {
        if (M.abandonImpl) return M.abandonImpl();
      };
      moz._inner = {
        cancelPrepare() {},
        async connect() {
          M.connects++; M.order.push('connect');
          if (M.connectImpl) return M.connectImpl();
          M.proxyOn = true;
          return { connected: true };
        },
        async disconnect() {
          M.order.push('disconnect');
          if (M.disconnectImpl) return M.disconnectImpl();
          M.proxyOn = false; return { connected: false };
        },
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

    /* ================= BUILD 2067 IA — ADV4-1 / ADV4-2 ================= */
    const makeSb = (ec) => {
      const sb = ec.controllers.singbox;
      sb.cfg = { ...sb.cfg, verifySocks: false };
      sb._gatePollMs = 20; sb._gateBudgetMs = 0;
      sb.running = false; sb.tunRaised = false;
      sb._connectFlight = null; sb.clashSecret = null;
      if (sb._unsettledOps) sb._unsettledOps.clear();
      ec.engineState.set('v2ray', 'Idle');
      return sb;
    };
    const makeXray = (ec) => {
      const x = ec.controllers.v2ray;
      x.cfg = { ...x.cfg, verifySocks: false };
      x._gatePollMs = 20; x._gateBudgetMs = 0;
      x.running = false; x.tunRaised = false;
      x._connectFlight = null;
      if (x._unsettledOps) x._unsettledOps.clear();
      return x;
    };
    /* Real funnel cancel region extracted from app.js with
     * stub neighbours (token/session/hop bookkeeping). */
    const loadFunnel = (ec, ctrls, srcOverride) => {
      const src = srcOverride || appSrc;
      const start = src.indexOf('function v2rayFaceActive(face) {');
      const end = src.indexOf('/* BUILD 2062 (appearance/H-4): auto-reconnect policy');
      if (start < 0 || end < 0) throw new Error('funnel slice not found');
      const CTRLS = ctrls;
      const engineState = ec.engineState;
      let tokenSeq = 0, currentToken = 0;
      const claimToggleAttempt = () => { currentToken = ++tokenSeq; return currentToken; };
      const toggleAttemptCurrent = (engine, t) => t === currentToken;
      const userStoppedEngine = {};
      const shellLog = () => {};
      const resolveFromRealState = async () => null;
      let trafficSession = null;
      let v2rayHopActive = false;
      const BYEDPI = { stopForHop: async () => {} };
      const endTrafficSession = async () => { trafficSession = null; };
      const paintCancelledIdle = (engine, t) => {
        if (!toggleAttemptCurrent(engine, t)) return false;
        const w = engineState.get(engine);
        if (w === 'Connected' || w === 'Failed') return false;
        engineState.set(engine, 'Idle'); return true;
      };
      const showSvcNote = () => {};
      const ENGINE_LABEL = { v2ray: 'V2Ray' };
      const refreshRailStates = () => {};
      const refreshConnectBar = () => {};
      // eslint-disable-next-line no-eval
      return eval(src.slice(start, end) +
        '\n;({ cancelInFlightConnect, stopV2rayFaces, v2rayFaceActive })');
    };

    /* ---- IA-1 ADV4-1 exact (a): pick during the stop's
     * abandon-sign-in await (word still Connected, stop op
     * unsettled, gen already bumped) must not issue the
     * POST; stop settles Idle/proxy-off. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      const abandonHold = deferred();
      M.abandonImpl = async () => { await abandonHold.promise; };
      const stopP = settle(moz.stop());
      await sleep(80);
      ok(EC.engineState.get('mozilla') === 'Connected',
        'IA-1a stop in abandon await, word still Connected');
      const pick = await settle(moz.setLocation('DE'));
      ok(!!pick.e && pick.e.cancelled === true &&
         !M.order.some(o => o.startsWith('pick:')),
        'IA-1 (ADV4-1) pick during in-flight stop settles cancelled, no POST issued',
        'order=' + M.order.join(','));
      abandonHold.resolve();
      const stop = await stopP;
      ok(stop.ok === true && EC.engineState.get('mozilla') === 'Idle' &&
         M.proxyOn === false && moz.running === false,
        'IA-1b stop settles Idle, proxy off, running false — no false Connected');
    }

    /* ---- IA-2 ADV4-1 exact (b): pick while Stopping
     * (disconnect held) refused, no POST, no proxy restart
     * under Idle. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      const discHold = deferred();
      M.disconnectImpl = async () => { await discHold.promise; M.proxyOn = false; };
      const stopP = settle(moz.stop());
      await sleep(80);
      ok(EC.engineState.get('mozilla') === 'Stopping', 'IA-2a word Stopping, disconnect held');
      const pick = await settle(moz.setLocation('DE'));
      ok(!!pick.e && pick.e.cancelled === true &&
         !M.order.some(o => o.startsWith('pick:')),
        'IA-2 (ADV4-1) pick while Stopping settles cancelled, no POST issued');
      discHold.resolve();
      await stopP;
      ok(EC.engineState.get('mozilla') === 'Idle' && M.proxyOn === false,
        'IA-2b final Idle, proxy off — nothing restarted under Idle');
    }

    /* ---- IA-3 pick during Connecting/Starting refused;
     * the connect completes untouched. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      const hold = deferred();
      M.connectImpl = async () => { await hold.promise; M.proxyOn = true; return { connected: true }; };
      const aP = settle(moz.start());
      await sleep(80);
      const pick = await settle(moz.setLocation('DE'));
      ok(!!pick.e && pick.e.cancelled === true &&
         !M.order.some(o => o.startsWith('pick:')),
        'IA-3 (ADV4-1) pick during Connecting settles cancelled, no POST issued',
        'word=' + EC.engineState.get('mozilla'));
      hold.resolve();
      const a = await aP;
      ok(a.ok === true && EC.engineState.get('mozilla') === 'Connected' && M.proxyOn === true,
        'IA-3b connect completes Connected untouched');
      await moz.stop();
    }

    /* ---- IA-4 genuine Idle pick: location saved, proxy
     * restart disconnected back off, return ok, word Idle. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      const r = await settle(moz.setLocation('DE'));
      ok(r.ok === true && M.location === 'DE' && M.proxyOn === false &&
         EC.engineState.get('mozilla') === 'Idle' && moz.running === false &&
         M.order.join(',') === 'pick:DE,disconnect',
        'IA-4 (ADV4-1 NEG) Idle pick saves location, raised proxy disconnected, Idle',
        'order=' + M.order.join(',') + ' proxy=' + M.proxyOn);
    }

    /* ---- IA-5 false Connected (word Connected,
     * running=false): pick must not re-prove/re-paint
     * Connected; disconnect + demote Idle + cancelled. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      EC.engineState.set('mozilla', 'Connected');
      moz.running = false; M.proxyOn = true;
      let proofs = 0;
      moz.mozillaTrafficProof = async () => { proofs++; return {}; };
      const pick = await settle(moz.setLocation('DE'));
      ok(!!pick.e && pick.e.cancelled === true && proofs === 0 &&
         EC.engineState.get('mozilla') === 'Idle' && M.proxyOn === false &&
         moz.running === false,
        'IA-5 (ADV4-1) false Connected pick: no re-proof, demoted Idle, proxy off, cancelled',
        'word=' + EC.engineState.get('mozilla') + ' proofs=' + proofs);
    }

    /* ---- IA-6 live pick, failing re-proof: proxy
     * disconnected, running false, Failed (no leak). */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      moz._statusNow = async () => ({ connect_failure: 'wake failed' });
      const bad = await settle(moz.setLocation('FR'));
      ok(!!bad.e && EC.engineState.get('mozilla') === 'Failed' &&
         M.proxyOn === false && moz.running === false && moz.tunRaised === false,
        'IA-6 (ADV4-1 NEG) failing re-proof disconnects proxy + TUN, running false, Failed');
    }

    /* ---- IA-7 controller double pick serialized: second
     * POST issues only after first settles; last wins. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      const hold = deferred();
      let pickCalls = 0;
      M.pickImpl = async (country) => {
        if (++pickCalls === 1) await hold.promise;
        M.location = country; M.proxyOn = true; return { ok: true };
      };
      const p1 = settle(moz.setLocation('DE'));
      await sleep(50);
      const p2 = settle(moz.setLocation('NL'));
      await sleep(120);
      ok(M.order.filter(o => o.startsWith('pick:')).length === 1,
        'IA-7a second pick queued behind first, no concurrent POST',
        'order=' + M.order.join(','));
      hold.resolve();
      const [r1, r2] = await Promise.all([p1, p2]);
      ok(r1.ok === true && r2.ok === true && M.location === 'NL' &&
         EC.engineState.get('mozilla') === 'Connected' && M.proxyOn === true,
        'IA-7 (ADV4-1 audit) double pick serialized, last landing wins, Connected');
      await moz.stop();
    }

    /* ---- IA-8 pick issued Connected, lands while the
     * stop's disconnect is held: settlement waits the stop,
     * then disconnects, cancelled, final Idle/proxy-off. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      const pickHold = deferred();
      M.pickImpl = async (country) => {
        await pickHold.promise; M.location = country; M.proxyOn = true; return { ok: true };
      };
      const pickP = settle(moz.setLocation('DE'));
      await sleep(50);
      const discHold = deferred();
      let discCalls = 0;
      M.disconnectImpl = async () => {
        if (++discCalls === 1) await discHold.promise;
        M.proxyOn = false;
      };
      const stopP = settle(moz.stop());
      await sleep(80);
      pickHold.resolve();
      await sleep(120);
      ok(EC.engineState.get('mozilla') === 'Stopping' && discCalls === 1,
        'IA-8a pick landed during held stop disconnect: settlement waits, no racing disconnect yet',
        'discCalls=' + discCalls + ' word=' + EC.engineState.get('mozilla'));
      discHold.resolve();
      const pick = await pickP;
      await stopP;
      ok(!!pick.e && pick.e.cancelled === true && discCalls === 2 &&
         EC.engineState.get('mozilla') === 'Idle' && M.proxyOn === false,
        'IA-8 (ADV4-1) pick settles cancelled after stop, settlement disconnect lands last, Idle/proxy-off');
    }

    /* ---- IA-9 ADV4-2 exact: sing-box held in proof,
     * funnel cancel stops the sing-box face (not Xray);
     * attempt settles cancelled, Idle, config deleted. */
    {
      resetS();
      const xray = makeXray(EC);
      const sb = makeSb(EC);
      const proof = deferred();
      let entered = false;
      const aP = settle(sb.startWithConfig('{"cfg":1}', {
        extraProof: async () => { entered = true; await proof.promise; throw new Error('proof failed'); },
      }));
      for (let i = 0; i < 200 && !entered; i++) await sleep(20);
      ok(entered && S.procRunning.singbox === true && S.configExists === true,
        'IA-9a sing-box held in proof, proc up, config written');
      const funnel = loadFunnel(EC, { v2ray: xray, singbox: sb });
      await funnel.cancelInFlightConnect('v2ray', xray);
      ok(EC.engineState.get('v2ray') === 'Idle' && S.procRunning.singbox === false,
        'IA-9b funnel cancel stops sing-box face, word Idle');
      proof.resolve();
      const a = await aP;
      await sleep(50);
      const stoppedNames = S.calls.filter(c => c[0] === 'proc.stop').map(c => c[1]);
      ok(!!a.e && a.e.cancelled === true &&
         EC.engineState.get('v2ray') === 'Idle' && sb.running === false &&
         S.procRunning.singbox === false && S.configExists === false &&
         !stoppedNames.includes('xray'),
        'IA-9 (ADV4-2) cancelled sing-box does not resurrect; Xray face untouched, config deleted',
        'word=' + EC.engineState.get('v2ray') + ' stops=' + stoppedNames.join(','));
    }

    /* ---- IA-10 ADV4-2 write window: stop during held
     * config write; write lands, attempt cancelled, no
     * spawn, landed config deleted, Idle. */
    {
      resetS();
      const sb = makeSb(EC);
      S.holdConfigWrite = deferred();
      const writeHold = S.holdConfigWrite;
      const aP = settle(sb.startWithConfig('{"cfg":1}', {}));
      await sleep(80);
      ok(S.configWrites === 1 && EC.engineState.get('v2ray') === 'Starting',
        'IA-10a config write held under Starting');
      await sb.stop();
      ok(EC.engineState.get('v2ray') === 'Idle', 'IA-10b stop during write settles Idle');
      writeHold.resolve();
      const a = await aP;
      ok(!!a.e && a.e.cancelled === true && S.spawnCount === 0 &&
         EC.engineState.get('v2ray') === 'Idle' && sb.running === false &&
         S.configExists === false,
        'IA-10 (ADV4-2) write landing after stop spawns nothing, config deleted, Idle',
        'spawns=' + S.spawnCount + ' word=' + EC.engineState.get('v2ray'));
    }

    /* ---- IA-11 genuine sing-box connect + disconnect. */
    {
      resetS();
      const sb = makeSb(EC);
      const a = await settle(sb.startWithConfig('{"cfg":1}', {}));
      ok(a.ok === true && EC.engineState.get('v2ray') === 'Connected' &&
         sb.running === true && S.procRunning.singbox === true && S.configExists === true,
        'IA-11a (ADV4-2 NEG) genuine sing-box connect earns Connected');
      await sb.stop();
      ok(EC.engineState.get('v2ray') === 'Idle' && sb.running === false &&
         S.procRunning.singbox === false && S.configExists === false,
        'IA-11b genuine sing-box disconnect: Idle, proc down, config deleted');
    }

    /* ---- IA-12 double startWithConfig: B gates on A,
     * A superseded at write landing, B writes+spawns once,
     * no mutual-gate deadlock. */
    {
      resetS();
      const sb = makeSb(EC);
      S.holdConfigWrite = deferred();
      const writeHold = S.holdConfigWrite;
      const aP = settle(sb.startWithConfig('{"cfg":1}', {}));
      await sleep(60);
      const bP = settle(sb.startWithConfig('{"cfg":2}', {}));
      await sleep(120);
      ok(S.configWrites === 1, 'IA-12a second startWithConfig gates, no second write yet');
      writeHold.resolve();
      const a = await aP;
      const b = await bP;
      ok(!!a.e && a.e.cancelled === true && b.ok === true &&
         EC.engineState.get('v2ray') === 'Connected' && S.spawnCount === 1 &&
         S.procRunning.singbox === true && S.configExists === true,
        'IA-12 (ADV4-2 audit) double startWithConfig serialized, one spawn, B Connected',
        'spawns=' + S.spawnCount + ' word=' + EC.engineState.get('v2ray'));
      await sb.stop();
    }

    /* ---- IA-13 Xray reconnect during held sing-box write
     * after cancel: write lands cancelled+deleted, Xray
     * session untouched. */
    {
      resetS();
      const xray = makeXray(EC);
      const sb = makeSb(EC);
      S.holdConfigWrite = deferred();
      const writeHold = S.holdConfigWrite;
      const aP = settle(sb.startWithConfig('{"cfg":1}', {}));
      await sleep(60);
      await sb.stop();
      const b = await settle(xray.start([], '{"cfg":2}', {}));
      ok(b.ok === true && EC.engineState.get('v2ray') === 'Connected',
        'IA-13a Xray reconnect Connected while sing-box write held');
      writeHold.resolve();
      const a = await aP;
      ok(!!a.e && a.e.cancelled === true &&
         EC.engineState.get('v2ray') === 'Connected' && xray.running === true &&
         S.procRunning.xray === true && S.procRunning.singbox !== true &&
         S.configExists === false,
        'IA-13 (ADV4-2 audit) stale sing-box write lands cancelled, Xray untouched');
      await xray.stop();
    }

    /* ---- IA-14 both faces active: gens bump synchronously
     * on stopV2rayFaces invocation; neither active + stale
     * Connected: both faces cleaned up. */
    {
      resetS();
      const xray = makeXray(EC);
      const sb = makeSb(EC);
      await xray.start([], '{"cfg":1}', {});
      const proof = deferred();
      let entered = false;
      const aP = settle(sb.startWithConfig('{"cfg":2}', {
        extraProof: async () => { entered = true; await proof.promise; throw new Error('proof failed'); },
      }));
      for (let i = 0; i < 200 && !entered; i++) await sleep(20);
      const funnel = loadFunnel(EC, { v2ray: xray, singbox: sb });
      const xGen = xray._gen.capture(), sbGen = sb._gen.capture();
      const stopP = funnel.stopV2rayFaces();
      ok(xray._gen.stale(xGen) && sb._gen.stale(sbGen),
        'IA-14a both face generations bump in the same tick, before any await');
      await stopP;
      proof.resolve();
      const a = await aP;
      ok(!!a.e && a.e.cancelled === true &&
         EC.engineState.get('v2ray') === 'Idle' &&
         S.procRunning.xray === false && S.procRunning.singbox === false,
        'IA-14 (ADV4-2 audit) both-active stop: both faces down, Idle, no resurrection');

      resetS();
      const x2 = makeXray(EC);
      const sb2 = makeSb(EC);
      EC.engineState.set('v2ray', 'Connected'); // stale word, neither face running/active
      S.configExists = true;
      const funnel2 = loadFunnel(EC, { v2ray: x2, singbox: sb2 });
      await funnel2.stopV2rayFaces();
      const stoppedNames = S.calls.filter(c => c[0] === 'proc.stop').map(c => c[1]);
      ok(EC.engineState.get('v2ray') === 'Idle' &&
         stoppedNames.includes('xray') && stoppedNames.includes('singbox') &&
         S.configExists === false,
        'IA-14b neither-active stale Connected: both faces stopped, config deleted, Idle');
    }

    /* ---- IA-15 source locks: choose word guard before
     * setLocation, disconnect branch routing, hop/lanPass
     * token rechecks. */
    {
      const chooseAt = appSrc.indexOf('const choose = country => {');
      const guardAt = appSrc.indexOf("isInFlightWord(engineState.get('mozilla'))", chooseAt);
      const pickAt = appSrc.indexOf('await CTRLS.mozilla.setLocation(country);', chooseAt);
      ok(chooseAt >= 0 && guardAt > chooseAt && pickAt > guardAt,
        'IA-15a (ADV4-1 source) choose word guard precedes setLocation issuance');
      ok(appSrc.includes('if (wasConnected || c.running || (sb && sb.running) ||') &&
         appSrc.includes('await stopV2rayFaces(); // ADV4-2'),
        'IA-15b (ADV4-2 source) disconnect branch covers stale Connected/active faces, stops active face(s)');
      const hopAt = appSrc.indexOf('await BYEDPI.startForHop();');
      const hopRecheckAt = appSrc.indexOf('toggleAttemptCurrent(engine, attemptToken)', hopAt);
      const lanAt = appSrc.indexOf("await secretsGet('lanAuthPass')");
      const lanRecheckAt = appSrc.indexOf('toggleAttemptCurrent(engine, attemptToken)', lanAt);
      ok(hopAt >= 0 && hopRecheckAt > hopAt && lanAt >= 0 && lanRecheckAt > lanAt,
        'IA-15c (ADV4-2 audit source) hop-start and LAN-pass awaits recheck the funnel token');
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
      /* IA re-pin: the ADV4-1 settlement demotes the false
       * Connected after its disconnect, so the mutation now
       * resurrects as B killed/demoted (word Idle, proxy
       * off) instead of Connected-over-dead — either way
       * B's live session is destroyed by the untracked pick. */
      ok(b.ok === true && connectedB &&
         ECm.engineState.get('mozilla') !== 'Connected' && M.proxyOn === false,
        'HA-12 (ADV3-3 MUTATION) untracked pick: stale pick disconnect kills B session — proving HA-7 bites',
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
    /* ---- IA-16 MUTATION: pick issue guard removed —
     * pick during in-flight stop issues the POST again. */
    {
      const mutated = ctrlSrc.replace(
        'if (stopUnsettledAtPick || inFlightAtPick) {', 'if (false) {');
      ok(mutated !== ctrlSrc, 'IA-16 harness: issue-guard mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const { moz, M } = makeMozilla(ECm);
      await moz.start();
      const abandonHold = deferred();
      M.abandonImpl = async () => { await abandonHold.promise; };
      const stopP = settle(moz.stop());
      await sleep(80);
      const pickP = settle(moz.setLocation('DE'));
      await sleep(80);
      ok(M.order.some(o => o.startsWith('pick:')),
        'IA-16 (ADV4-1 MUTATION) guard removed: pick POST issues during in-flight stop — proving IA-1 bites',
        'order=' + M.order.join(','));
      abandonHold.resolve();
      await stopP; await pickP;
    }
    /* ---- IA-17 MUTATION: truly-live settlement weakened
     * to wasConnected — false Connected re-proves and
     * re-paints Connected with running=false. */
    {
      const mutated = ctrlSrc.replace(
        /const trulyLive = !this\._gen\.stale\(gen\) &&\n      isConnectedWord\(wordAtSettle\) && this\.running === true &&\n      !\[\.\.\.this\._unsettledOps\]\.some\(e => e\.kind === 'stop'\);/,
        'const trulyLive = wasConnected;')
        .split('|| !this.running ||').join('|| false ||');
      ok(mutated !== ctrlSrc, 'IA-17 harness: truly-live mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const { moz, M } = makeMozilla(ECm);
      ECm.engineState.set('mozilla', 'Connected');
      moz.running = false; M.proxyOn = true;
      const pick = await settle(moz.setLocation('DE'));
      ok(pick.ok === true && ECm.engineState.get('mozilla') === 'Connected' &&
         moz.running === false && M.proxyOn === true,
        'IA-17 (ADV4-1 MUTATION) settlement weakened: Connected repainted with running=false — proving IA-5 bites');
    }
    /* ---- IA-18 MUTATION: Idle-pick disconnect-after
     * removed — raised proxy stays on under Idle. */
    {
      const mutated = ctrlSrc.replace(
        '      let disconnectError = null;\n      try { await this._arman().disconnect(); }',
        '      let disconnectError = null;\n      try { await Promise.resolve(); }');
      ok(mutated !== ctrlSrc, 'IA-18 harness: disconnect-after mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const { moz, M } = makeMozilla(ECm);
      const r = await settle(moz.setLocation('DE'));
      ok(r.ok === true && ECm.engineState.get('mozilla') === 'Idle' && M.proxyOn === true,
        'IA-18 (ADV4-1 MUTATION) disconnect-after removed: proxy on under Idle — proving IA-4 bites');
    }
    /* ---- IA-19 MUTATION: funnel cancel routing reverted
     * to CTRLS[engine] — sing-box resurrects Connected. */
    {
      const mutatedApp = appSrc.replace(
        "else if (engine === 'v2ray') await stopV2rayFaces();",
        "else if (engine === 'v2ray') await c.stop();");
      ok(mutatedApp !== appSrc, 'IA-19 harness: funnel routing mutation applied');
      resetS();
      const xray = makeXray(EC);
      const sb = makeSb(EC);
      const proof = deferred();
      let entered = false;
      const aP = settle(sb.startWithConfig('{"cfg":1}', {
        extraProof: async () => { entered = true; await proof.promise; },
      }));
      for (let i = 0; i < 200 && !entered; i++) await sleep(20);
      const funnel = loadFunnel(EC, { v2ray: xray, singbox: sb }, mutatedApp);
      await funnel.cancelInFlightConnect('v2ray', xray);
      const idleAfterCancel = EC.engineState.get('v2ray') === 'Idle';
      proof.resolve();
      const a = await aP;
      ok(idleAfterCancel && a.ok === true &&
         EC.engineState.get('v2ray') === 'Connected' && sb.running === true,
        'IA-19 (ADV4-2 MUTATION) cancel stops Xray only: sing-box resurrects Connected after Idle — proving IA-9 bites');
      await sb.stop();
    }
    /* ---- IA-20 MUTATION: write recheck + adopt-gen both
     * removed (each alone is protective) — stop during
     * write overridden, spawn + Connected resurrect. */
    {
      const mutated = ctrlSrc
        .replace('      if (this._gen.stale(gen)) throw connectCancelledError(this.engine);\n      return await super.start',
          '      return await super.start')
        .replace(', _adoptGen: gen', '');
      ok(mutated !== ctrlSrc && !mutated.includes('_adoptGen: gen'),
        'IA-20 harness: write-recheck/adopt-gen mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const sb = makeSb(ECm);
      S.holdConfigWrite = deferred();
      const writeHold = S.holdConfigWrite;
      const aP = settle(sb.startWithConfig('{"cfg":1}', {}));
      await sleep(60);
      await sb.stop();
      writeHold.resolve();
      const a = await aP;
      ok(a.ok === true && ECm.engineState.get('v2ray') === 'Connected' &&
         S.spawnCount === 1 && sb.running === true,
        'IA-20 (ADV4-2 MUTATION) fresh gen after write: Connected resurrects after stop — proving IA-10 bites');
      await sb.stop();
    }
    /* ---- IA-21 FIFO gate: a later-registered operation
     * must not extend an earlier attempt's gate (starvation
     * / mutual-gate class). Genuine: B reconnect gates on A,
     * a later op registers, A settles, B connects while the
     * later op is still unsettled. MUTATION (seq horizon
     * removed): B gates on the later op until expiry. */
    {
      const fifoShape = async (ec) => {
        resetS();
        const eng = makeProc(ec);
        eng._gateBudgetMs = 600;
        const proof = deferred();
        let entered = false;
        const aP = settle(eng.start([], '{"cfg":1}', {
          extraProof: async () => { entered = true; await proof.promise; throw new Error('proof failed'); },
        }));
        for (let i = 0; i < 200 && !entered; i++) await sleep(20);
        await eng.stop();
        const bP = settle(eng.start([], '{"cfg":2}', {}));
        await sleep(80);
        const laterOp = eng._registerOp('connect');
        proof.resolve();
        const b = await bP;
        await aP;
        const word = ec.engineState.get('v2ray');
        laterOp.settle();
        return { b, word };
      };
      const genuine = await fifoShape(EC);
      ok(genuine.b.ok === true && genuine.word === 'Connected',
        'IA-21a (ADV4-2 audit) FIFO gate: later op does not block earlier reconnect',
        'word=' + genuine.word);
      const mutated = ctrlSrc.replace(
        '(gate.beforeSeq === undefined || e.seq < gate.beforeSeq) &&', 'true &&');
      ok(mutated !== ctrlSrc, 'IA-21 harness: seq-gate mutation applied');
      const ECm = loadControllers(mutated);
      const mut = await fifoShape(ECm);
      ok(!mut.b.ok && mut.word === 'Failed',
        'IA-21 (ADV4-2 MUTATION) seq gate removed: later op starves reconnect to gate expiry — proving IA-21a bites',
        'word=' + mut.word);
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
