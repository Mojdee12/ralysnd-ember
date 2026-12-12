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
 * BUILD 2067 fix round JA extends it with round-5 ADV5-1
 * (High: Mozilla prepare proceed verdict lands after user
 * cancel, funnel connects anyway) — cancelled recheck
 * after the prepare status await (donor-off + fresh-pass +
 * forced variants), post-finally donor-stop verdict
 * override, doomed-flight joiner queue, inner-connect
 * epoch recheck, and the funnel token recheck immediately
 * before c.toggle() (JA-* below, real inner controller +
 * real funnel region, mutation per recheck).
 *
 * BUILD 2067 fix round KA extends it with round-6 ADV6-1
 * (Low: Mozilla genuine-failure catches checked staleness
 * at catch entry, awaited teardown, then painted Failed
 * unconditionally — cancel during the held teardown
 * settled Idle and was overwritten; pick door also
 * rethrew into choose()'s toast; reconnect variant
 * painted Failed over gated Starting).
 *
 * BUILD 2067 fix round LA extends it with round-7 ADV7-1
 * (Medium: sysproxy word observer unserialized — held set
 * lands after disconnect leaving a dead system proxy; held
 * restore removes the reconnect's proxy) and ADV7-2
 * (Medium: WS-reconnect re-read paints a held stale
 * Idle/Failed over a reconnected session). Serialized
 * sysproxy chain + ownership at issue + word recheck at
 * execution (renderer), serialized helper verbs + tracker
 * at issue + quit seal (host main.js), EngineState
 * transition-seq token + one fresh re-read (controllers).
 * LA-* below: exact held shapes, genuine NEGs, mutations
 * per mechanism (chain / recheck / seal / seq). Post-teardown
 * _gen.stale recheck before the Failed paint on both
 * doors (+ the pick e.cancelled Idle sibling), settling
 * cancelled when superseded; genuine failure still
 * Failed. Paint-after-await audit of the Mozilla adapter:
 * gate-expiry Failed / res.cancelled Idle / Connected /
 * Connecting / final Connected all paint synchronously
 * after their check; stop-body paints are stale-guarded
 * at paint; the !trulyLive running-clear + false-
 * Connected demote re-read word/running after the
 * disconnect await with any reconnect still gated on the
 * pick op (KA-7 locks it by effect). Sign-out cannot
 * supersede a teardown window: it refuses while
 * connecting/in-flight and awaits a choose flight first.
 *
 * BUILD 2067 fix round MA extends it with round-8 ADV8-1
 * (Medium: readRealState('v2ray') always read the Xray face
 * while sing-box paints the same word — WS reconnect demoted
 * a live sing-box session to Idle, funnel resolution painted
 * and wrote `running` on the wrong face). Face-aware
 * dispatch reads both faces (active first) and merges
 * Connected>Connecting>null>Idle with per-face truth;
 * audit siblings: proc.exit phantom 'singbox' paint +
 * sibling-active guard, funnel pre-paint, donor spawn beside
 * a connecting face + borrowed mark, donor SOCKS port.
 * MA-* below: exact shapes, genuine NEGs, mutation per
 * mechanism.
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
const armanSrc = fs.readFileSync(
  path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8')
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
  S.failProcState = null;  // MA-4f: proc name whose proc.state throws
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
    case 'proc.state': {
      if (S.failProcState === name) throw new Error('proc.state unavailable for ' + name);
      return { name, running: !!S.procRunning[name], pid: S.procRunning[name] ? 4242 : 0, exitCode: S.procRunning[name] ? null : 0 };
    }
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
      let v2rayAttemptProfile = null; // ADV11-1 stamp
      const clearV2rayAttemptProfile = (t) => {
        if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null;
      };
      const connectedProfileFor = () => null;
      const wordOfFace = (f) => f === 'singbox' ? 'v2ray' : f; // OA re-pin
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

    /* ================= BUILD 2067 JA — ADV5-1 ================= */
    const loadArman = (src) => {
      const mod = { exports: {} };
      // eslint-disable-next-line no-new-func
      new Function('module', 'exports', 'window', src)(mod, mod.exports, {});
      return mod.exports.MozillaArmanController;
    };
    const ArmanCls = loadArman(armanSrc);
    ok(typeof ArmanCls === 'function', 'JA-R0 real inner Mozilla controller loads');
    const FRESH_EXP = Math.floor(Date.now() / 1000) + 30 * 86400;
    const makeInner = (Cls, opts) => {
      const o = opts || {};
      const I = { statusCalls: 0, ensureCalls: 0, setPower: [],
        prepareBootstrapCalls: 0, donorStops: 0,
        holdStatusAt: o.holdStatusAt || 0, holdStatus: o.holdStatus || null,
        holdEnsureAt: o.holdEnsureAt || 0, holdEnsure: o.holdEnsure || null,
        holdDonorStop: o.holdDonorStop || null };
      const inner = new Cls({
        api: {
          status: async () => {
            I.statusCalls++;
            if (I.holdStatusAt === I.statusCalls && I.holdStatus) {
              await I.holdStatus.promise;
            }
            return { pass_expires_at: o.passExpires || 0,
              state: { phase: 'running' } };
          },
          accounts: async () => ({ accounts: [] }),
          prepareBootstrap: async () => { I.prepareBootstrapCalls++; return { ok: true }; },
          setPower: async (on) => { I.setPower.push(on); },
        },
        ensureCoreRunning: async () => {
          I.ensureCalls++;
          if (I.holdEnsureAt === I.ensureCalls && I.holdEnsure) {
            await I.holdEnsure.promise;
          }
        },
        getBootstrapChoice: () => o.donor || 'off',
        donorStart: async () => ({ isUp: () => true }),
        donorStop: async () => {
          I.donorStops++;
          if (I.holdDonorStop) await I.holdDonorStop.promise;
        },
        donorSocksAddress: () => '127.0.0.1:1080',
        tcpProbe: async () => true,
        trafficProof: async () => ({ ok: true }),
      });
      return { inner, I };
    };
    /* Status-call numbering: prepare's ensureCoreRunning
     * refresh reads status (#1), then the prepare status
     * read itself is #2 — the ADV5-1 held read. */
    const heldStatusShape = async (Cls, opts, prepareOpts) => {
      const hold = deferred();
      const { inner, I } = makeInner(Cls,
        { ...opts, holdStatusAt: 2, holdStatus: hold });
      const p = inner.prepareIfNeeded(prepareOpts || {});
      for (let i = 0; i < 200 && I.statusCalls < 2; i++) await sleep(10);
      inner.cancelPrepare();
      hold.resolve();
      return { verdict: await p, I };
    };

    /* ---- JA-1 ADV5-1 exact (donor-off): status held ->
     * cancelPrepare -> status lands -> cancelled, not
     * proceed. */
    {
      const { verdict } = await heldStatusShape(ArmanCls, { donor: 'off' });
      ok(verdict.status === 'cancelled',
        'JA-1 (ADV5-1) donor-off proceed verdict landing after cancel settles cancelled',
        'verdict=' + verdict.status);
    }
    /* ---- JA-2 ADV5-1 exact (fresh-pass, donor chosen). */
    {
      const { verdict } = await heldStatusShape(ArmanCls,
        { donor: 'v2ray', passExpires: FRESH_EXP });
      ok(verdict.status === 'cancelled',
        'JA-2 (ADV5-1) fresh-pass proceed verdict landing after cancel settles cancelled',
        'verdict=' + verdict.status);
    }
    /* ---- JA-3 forced donor-off fresh: same status door,
     * neither proceed nor failed after cancel. */
    {
      const { verdict } = await heldStatusShape(ArmanCls,
        { donor: 'off', passExpires: FRESH_EXP }, { force: true });
      ok(verdict.status === 'cancelled',
        'JA-3 (ADV5-1 audit) forced donor-off verdict landing after cancel settles cancelled',
        'verdict=' + verdict.status);
    }
    /* ---- JA-4 genuine proceed still proceeds (both
     * variants, no cancel). */
    {
      const a = makeInner(ArmanCls, { donor: 'off' });
      const va = await a.inner.prepareIfNeeded();
      const b = makeInner(ArmanCls, { donor: 'v2ray', passExpires: FRESH_EXP });
      const vb = await b.inner.prepareIfNeeded();
      ok(va.status === 'proceed' && vb.status === 'proceed',
        'JA-4 (ADV5-1 NEG) genuine donor-off and fresh-pass prepares still proceed');
    }
    /* ---- JA-5 donor path: cancel during the owned-donor
     * stop (finally await) overrides the computed proceed;
     * genuine donor prepare proceeds and stops its donor. */
    {
      const hold = deferred();
      const { inner, I } = makeInner(ArmanCls,
        { donor: 'v2ray', passExpires: 0, holdDonorStop: hold });
      const p = inner.prepareIfNeeded();
      for (let i = 0; i < 200 && I.donorStops < 1; i++) await sleep(10);
      ok(I.prepareBootstrapCalls === 1 && I.donorStops === 1,
        'JA-5a donor prepared, owned-donor stop held in the finally');
      inner.cancelPrepare();
      hold.resolve();
      const verdict = await p;
      ok(verdict.status === 'cancelled',
        'JA-5 (ADV5-1 audit) cancel during donor-stop finally overrides proceed to cancelled',
        'verdict=' + verdict.status);
      const g = makeInner(ArmanCls, { donor: 'v2ray', passExpires: 0 });
      const vg = await g.inner.prepareIfNeeded();
      ok(vg.status === 'proceed' && g.I.donorStops === 1,
        'JA-5b (ADV5-1 NEG) genuine donor prepare proceeds, donor stopped');
    }
    /* ---- JA-9 doomed-flight joiner: B arriving after the
     * cancel queues behind A's doomed flight and re-runs
     * fresh (proceeds); a second cancel during the queue
     * wait is B's own cancel. */
    {
      const hold = deferred();
      const { inner, I } = makeInner(ArmanCls,
        { donor: 'off', holdStatusAt: 2, holdStatus: hold });
      const aP = inner.prepareIfNeeded();
      for (let i = 0; i < 200 && I.statusCalls < 2; i++) await sleep(10);
      inner.cancelPrepare();
      const bP = inner.prepareIfNeeded();
      hold.resolve();
      const [va, vb] = await Promise.all([aP, bP]);
      ok(va.status === 'cancelled' && vb.status === 'proceed',
        'JA-9 (ADV5-1 audit) reconnect prepare joining a doomed flight re-runs fresh and proceeds',
        'A=' + va.status + ' B=' + vb.status);
      const hold2 = deferred();
      const m2 = makeInner(ArmanCls,
        { donor: 'off', holdStatusAt: 2, holdStatus: hold2 });
      const a2P = m2.inner.prepareIfNeeded();
      for (let i = 0; i < 200 && m2.I.statusCalls < 2; i++) await sleep(10);
      m2.inner.cancelPrepare();
      const b2P = m2.inner.prepareIfNeeded();
      await sleep(30);
      m2.inner.cancelPrepare(); // B's own cancel during the queue wait
      hold2.resolve();
      const [va2, vb2] = await Promise.all([a2P, b2P]);
      ok(va2.status === 'cancelled' && vb2.status === 'cancelled',
        'JA-9b (ADV5-1 audit) cancel during the doomed-flight queue wait cancels the joiner',
        'A=' + va2.status + ' B=' + vb2.status);
    }
    /* ---- JA-10 inner connect: cancel during the
     * ensureCoreRunning await after a proceed verdict never
     * reaches setOn(true); genuine connect still powers on. */
    {
      const hold = deferred();
      const { inner, I } = makeInner(ArmanCls,
        { donor: 'off', holdEnsureAt: 2, holdEnsure: hold });
      const p = settle(inner.connect());
      for (let i = 0; i < 200 && I.ensureCalls < 2; i++) await sleep(10);
      inner.cancelPrepare();
      hold.resolve();
      const r = await p;
      ok(r.ok === true && I.setPower.length === 0,
        'JA-10 (ADV5-1 audit) cancel during inner ensureCoreRunning never powers the proxy on',
        'setPower=' + I.setPower.join(','));
      const g = makeInner(ArmanCls, { donor: 'off' });
      const rg = await g.inner.connect();
      ok(rg.connected === true && g.I.setPower.join(',') === 'true',
        'JA-10b (ADV5-1 NEG) genuine inner connect still powers on and proves');
    }

    /* Real funnel: token helpers + cancel region +
     * toggleConnect extracted from app.js, stub neighbours.
     * The prepare stub returns a proceed verdict landing
     * whenever the test releases it — isolating the funnel
     * door from the inner verdict door. */
    const loadMozillaFunnel = (srcOverride) => {
      const src = srcOverride || appSrc;
      const slice = (a, b) => {
        const s = src.indexOf(a); const e = src.indexOf(b, s);
        if (s < 0 || e < 0) throw new Error('funnel slice not found: ' + a);
        return src.slice(s, e);
      };
      const F = { toggleCalls: 0, prepareCalls: 0, proxyOn: false,
        order: [], notes: [], prepareImpl: async () => ({ verdict: 'proceed' }) };
      const engineState = new Map([['mozilla', 'Idle']]);
      const CTRLS = { mozilla: { running: false,
        stop: async () => {
          F.order.push('stop'); F.proxyOn = false;
          CTRLS.mozilla.running = false; engineState.set('mozilla', 'Idle');
        },
        toggle: async () => {
          F.toggleCalls++; F.order.push('toggle'); F.proxyOn = true;
          CTRLS.mozilla.running = true; engineState.set('mozilla', 'Connected');
        } } };
      const selectedProfileFor = () => null;
      const selectedProfile = () => null;
      const selectedProfileFromPicker = () => null;
      const shellLog = () => {};
      const isConnectedWord = (w) =>
        String(w || '').trim().toLowerCase() === 'connected';
      const isInFlightWord = (w) =>
        ['connecting', 'starting', 'registering', 'stopping', 'reconnecting']
          .includes(String(w || '').trim().toLowerCase());
      const settingGet = () => undefined;
      const showSvcNote = (m) => F.notes.push(m);
      const showSvcError = () => {};
      const ENGINE_LABEL = { mozilla: 'Mozilla', v2ray: 'V2Ray', lantern: 'Lantern' };
      const autoReconnectState = { timer: null, attempts: 0, engine: null };
      const userStoppedEngine = {};
      let mozillaSigningOut = false;
      let mozillaConnectFlight = null;
      const mozillaPrepareTracked = async () => {
        F.prepareCalls++; return F.prepareImpl();
      };
      const refreshRailStates = () => {};
      const refreshConnectBar = () => {};
      const perAppOpts = () => ({});
      const killSwitchUserDisconnected = async () => {};
      const resolveFromRealState = async () => null;
      const store = {};
      const EP = {};
      const secretsGet = async () => null;
      const BYEDPI = { stopForHop: async () => {}, startForHop: async () => {} };
      let v2rayHopActive = false;
      let trafficSession = null;
      let v2rayAttemptProfile = null; // ADV11-1 stamp
      const clearV2rayAttemptProfile = (t) => {
        if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null;
      };
      const connectedProfileFor = () => null;
      const wordOfFace = (f) => f === 'singbox' ? 'v2ray' : f; // OA re-pin
      const endTrafficSession = async () => { trafficSession = null; };
      const showEmergencyAlternatives = () => {};
      const userFacingFailureText = () => '';
      const newClashSecret = () => 'x';
      const singboxConnectOpts = () => ({});
      const v2rayProofOpts = () => ({});
      const xrayConnectOpts = () => ({});
      const customConnectPlan = () => null;
      const noteCustomConnected = () => {};
      const noteMetricsPortConnected = () => {};
      const region = slice('let toggleAttemptSeq', '/* BUILD 2049 (Item 4, D-2)') +
        slice('function v2rayFaceActive(face) {',
          '/* BUILD 2062 (appearance/H-4): auto-reconnect policy') +
        slice('async function toggleConnect(engine)',
          '/* ---------- note/error bar');
      // eslint-disable-next-line no-eval
      const toggleConnect = eval(region + '\n;toggleConnect');
      return { toggleConnect, F, engineState, CTRLS };
    };

    /* ---- JA-6 ADV5-1 funnel exact: prepare held ->
     * cancel tap settles Idle -> proceed verdict lands ->
     * toggle never issued, word stays Idle, proxy off. */
    {
      const h = loadMozillaFunnel();
      const hold = deferred();
      h.F.prepareImpl = async () => {
        await hold.promise; return { verdict: 'proceed' };
      };
      const aP = settle(h.toggleConnect('mozilla'));
      await sleep(50);
      ok(h.engineState.get('mozilla') === 'Connecting' && h.F.prepareCalls === 1,
        'JA-6a attempt A held in prepare under Connecting');
      await h.toggleConnect('mozilla'); // deliberate cancel tap
      ok(h.engineState.get('mozilla') === 'Idle' && h.F.proxyOn === false,
        'JA-6b cancel settles Idle, proxy off');
      hold.resolve();
      await aP;
      ok(h.F.toggleCalls === 0 && h.engineState.get('mozilla') === 'Idle' &&
         h.F.proxyOn === false && h.CTRLS.mozilla.running === false,
        'JA-6 (ADV5-1) proceed verdict landing after cancel issues no toggle, paints nothing, Idle/proxy-off',
        'toggleCalls=' + h.F.toggleCalls + ' word=' + h.engineState.get('mozilla') +
        ' order=' + h.F.order.join(','));
    }
    /* ---- JA-7 cancel + reconnect B Connected, then A's
     * proceed lands: paints nothing over B, no second
     * toggle. */
    {
      const h = loadMozillaFunnel();
      const hold = deferred();
      let calls = 0;
      h.F.prepareImpl = async () => {
        if (++calls === 1) await hold.promise;
        return { verdict: 'proceed' };
      };
      const aP = settle(h.toggleConnect('mozilla'));
      await sleep(50);
      await h.toggleConnect('mozilla'); // cancel
      await h.toggleConnect('mozilla'); // reconnect B
      ok(h.engineState.get('mozilla') === 'Connected' && h.F.toggleCalls === 1,
        'JA-7a reconnect B Connected with exactly one toggle');
      hold.resolve();
      await aP;
      ok(h.F.toggleCalls === 1 && h.engineState.get('mozilla') === 'Connected' &&
         h.F.proxyOn === true && h.CTRLS.mozilla.running === true,
        'JA-7 (ADV5-1) stale proceed landing after reconnect paints nothing, B Connected untouched',
        'toggleCalls=' + h.F.toggleCalls + ' word=' + h.engineState.get('mozilla'));
    }
    /* ---- JA-8 genuine funnel proceed still connects. */
    {
      const h = loadMozillaFunnel();
      await h.toggleConnect('mozilla');
      ok(h.F.prepareCalls === 1 && h.F.toggleCalls === 1 &&
         h.engineState.get('mozilla') === 'Connected' && h.F.proxyOn === true,
        'JA-8 (ADV5-1 NEG) genuine proceed verdict still toggles and connects');
    }

    /* ================= BUILD 2067 KA — ADV6-1 ================= */
    const mozHistory = (ec) => {
      const h = [];
      ec.engineState.on((e, w) => { if (e === 'mozilla') h.push(w); });
      return h;
    };
    /* Hold the nth inner disconnect; others land at once. */
    const holdNthDisconnect = (M, nth) => {
      const hold = deferred();
      let n = 0;
      M.disconnectImpl = async () => {
        n++;
        if (n === nth) await hold.promise;
        M.proxyOn = false;
        return { connected: false };
      };
      return hold;
    };
    const cancelledErr = (msg) => {
      const e = new Error(msg); e.cancelled = true; return e;
    };

    /* ---- KA-1 ADV6-1 exact (connect door): inner connect
     * proof-fails, catch teardown disconnect held -> user
     * cancel stop settles Idle -> held disconnect lands.
     * Pre-fix: Failed over Idle, genuine error rethrown. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      const hist = mozHistory(EC);
      const hold = holdNthDisconnect(M, 1);
      M.connectImpl = async () => {
        M.proxyOn = true; moz.tunRaised = true;
        throw new Error('proof failed');
      };
      const aP = settle(moz.start());
      await sleep(100);
      await moz.stop();
      ok(EC.engineState.get('mozilla') === 'Idle' && M.proxyOn === false,
        'KA-1a cancel during held teardown settles Idle, proxy off');
      hold.resolve();
      const a = await aP;
      ok(!!a.e && a.e.cancelled === true &&
         EC.engineState.get('mozilla') === 'Idle' &&
         moz.running === false && M.proxyOn === false &&
         moz._unsettledOps.size === 0 &&
         hist.join('>') === 'Starting>Stopping>Idle',
        'KA-1 (ADV6-1) connect teardown landing after cancel settles cancelled, paints nothing (no Failed over Idle)',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist.join('>') +
        ' err=' + (a.e && a.e.message));
    }

    /* ---- KA-2 ADV6-1 reconnect variant (connect door):
     * held teardown -> cancel Idle -> reconnect B gates
     * under Starting -> teardown lands -> B Connected,
     * word history never contains Failed (no failure
     * observer / auto-reconnect timer can fire). */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      const hist = mozHistory(EC);
      const hold = holdNthDisconnect(M, 1);
      M.connectImpl = async () => {
        M.proxyOn = true; moz.tunRaised = true;
        throw new Error('proof failed');
      };
      const aP = settle(moz.start());
      await sleep(100);
      await moz.stop();
      M.connectImpl = null;
      const bP = settle(moz.start());
      await sleep(150);
      ok(EC.engineState.get('mozilla') === 'Starting' && M.connects === 1,
        'KA-2a reconnect B gates under Starting while A teardown is held');
      hold.resolve();
      const a = await aP;
      const b = await bP;
      ok(!!a.e && a.e.cancelled === true && b.ok === true &&
         EC.engineState.get('mozilla') === 'Connected' &&
         moz.running === true && M.proxyOn === true &&
         moz._unsettledOps.size === 0 &&
         hist.join('>') === 'Starting>Stopping>Idle>Starting>Connected',
        'KA-2 (ADV6-1) stale teardown paints no Failed over gated Starting; B Connected untouched',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist.join('>'));
      await moz.stop();
    }

    /* ---- KA-3 ADV6-1 exact (pick door): live pick
     * re-proof fails, teardown disconnect held -> user
     * disconnect settles Idle -> held disconnect lands.
     * Pre-fix: Failed over Idle + genuine error into
     * choose()'s toast. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      const hist = mozHistory(EC);
      moz._statusNow = async () => ({ connect_failure: 'wake failed' });
      const hold = holdNthDisconnect(M, 1);
      const pickP = settle(moz.setLocation('DE'));
      await sleep(100);
      await moz.stop();
      ok(EC.engineState.get('mozilla') === 'Idle' && M.proxyOn === false,
        'KA-3a disconnect during held pick teardown settles Idle, proxy off');
      hold.resolve();
      const pick = await pickP;
      ok(!!pick.e && pick.e.cancelled === true &&
         EC.engineState.get('mozilla') === 'Idle' &&
         moz.running === false && M.proxyOn === false &&
         moz._unsettledOps.size === 0 &&
         hist.join('>') === 'Connecting>Stopping>Idle',
        'KA-3 (ADV6-1) pick teardown landing after disconnect settles cancelled (choose silent), no Failed over Idle',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist.join('>') +
        ' err=' + (pick.e && pick.e.message));
    }

    /* ---- KA-4 ADV6-1 reconnect variant (pick door). */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      const hist = mozHistory(EC);
      moz._statusNow = async () => ({ connect_failure: 'wake failed' });
      const hold = holdNthDisconnect(M, 1);
      const pickP = settle(moz.setLocation('DE'));
      await sleep(100);
      await moz.stop();
      const connectsBeforeB = M.connects;
      const bP = settle(moz.start());
      await sleep(150);
      ok(EC.engineState.get('mozilla') === 'Starting' &&
         M.connects === connectsBeforeB,
        'KA-4a reconnect B gates under Starting while pick teardown is held');
      hold.resolve();
      const pick = await pickP;
      const b = await bP;
      ok(!!pick.e && pick.e.cancelled === true && b.ok === true &&
         EC.engineState.get('mozilla') === 'Connected' &&
         moz.running === true && M.proxyOn === true &&
         moz._unsettledOps.size === 0 &&
         hist.join('>') === 'Connecting>Stopping>Idle>Starting>Connected',
        'KA-4 (ADV6-1) stale pick teardown paints no Failed over gated Starting; B Connected untouched',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist.join('>'));
      await moz.stop();
    }

    /* ---- KA-5 NEG genuine failure both doors: held
     * teardown released with NO supersession still paints
     * Failed and rethrows the genuine error. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      const hist = mozHistory(EC);
      const hold = holdNthDisconnect(M, 1);
      M.connectImpl = async () => {
        M.proxyOn = true; moz.tunRaised = true;
        throw new Error('proof failed');
      };
      const aP = settle(moz.start());
      await sleep(100);
      hold.resolve();
      const a = await aP;
      ok(!!a.e && !a.e.cancelled && /proof failed/.test(a.e.message) &&
         EC.engineState.get('mozilla') === 'Failed' &&
         moz.running === false && M.proxyOn === false &&
         hist.join('>') === 'Starting>Failed',
        'KA-5a (ADV6-1 NEG) genuine connect failure still Failed + genuine error',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist.join('>'));

      resetS();
      const m2 = makeMozilla(EC);
      await m2.moz.start();
      const hist2 = mozHistory(EC);
      m2.moz._statusNow = async () => ({ connect_failure: 'wake failed' });
      const hold2 = holdNthDisconnect(m2.M, 1);
      const pickP = settle(m2.moz.setLocation('FR'));
      await sleep(100);
      hold2.resolve();
      const pick = await pickP;
      ok(!!pick.e && !pick.e.cancelled &&
         /not carrying traffic/.test(pick.e.message) &&
         EC.engineState.get('mozilla') === 'Failed' &&
         m2.moz.running === false && m2.M.proxyOn === false &&
         hist2.join('>') === 'Connecting>Failed',
        'KA-5b (ADV6-1 NEG) genuine pick re-proof failure still Failed + genuine error (toast earned)',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist2.join('>'));
    }

    /* ---- KA-6 audit sibling (pick e.cancelled branch):
     * re-proof settles cancelled current-generation,
     * teardown held -> disconnect + reconnect B gates
     * Starting -> teardown lands. Pre-fix Idle painted
     * over Starting. Genuine cancelled still Idle. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      const hist = mozHistory(EC);
      moz.mozillaTrafficProof = async () => {
        throw cancelledErr('proof superseded');
      };
      const hold = holdNthDisconnect(M, 1);
      const pickP = settle(moz.setLocation('DE'));
      await sleep(100);
      await moz.stop();
      const bP = settle(moz.start());
      await sleep(150);
      ok(EC.engineState.get('mozilla') === 'Starting',
        'KA-6a reconnect B gates under Starting while cancelled-pick teardown is held');
      hold.resolve();
      const pick = await pickP;
      const b = await bP;
      ok(!!pick.e && pick.e.cancelled === true && b.ok === true &&
         EC.engineState.get('mozilla') === 'Connected' &&
         moz.running === true && M.proxyOn === true &&
         hist.join('>') === 'Connecting>Stopping>Idle>Starting>Connected',
        'KA-6 (ADV6-1 audit) cancelled-pick teardown paints no Idle over gated Starting; B Connected',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist.join('>'));
      await moz.stop();

      resetS();
      const m2 = makeMozilla(EC);
      await m2.moz.start();
      const hist2 = mozHistory(EC);
      m2.moz.mozillaTrafficProof = async () => {
        throw cancelledErr('proof superseded');
      };
      const pick2 = await settle(m2.moz.setLocation('NL'));
      ok(!!pick2.e && pick2.e.cancelled === true &&
         EC.engineState.get('mozilla') === 'Idle' &&
         m2.moz.running === false && m2.M.proxyOn === false &&
         hist2.join('>') === 'Connecting>Idle',
        'KA-6b (ADV6-1 NEG) genuine cancelled re-proof still settles Idle',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist2.join('>'));
    }

    /* ---- KA-7 audit (!trulyLive demote): held pick lands
     * after disconnect + reconnect B gated Starting; the
     * settlement disconnect is held, then lands. The
     * demote re-reads word/running after that await
     * (Starting, not Connected) and B is still gated on
     * the pick op, so nothing demotes or clobbers B. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      await moz.start();
      const hist = mozHistory(EC);
      const pickHold = deferred();
      M.pickImpl = async (country) => {
        await pickHold.promise;
        M.location = country; M.proxyOn = true;
        return { ok: true };
      };
      const pickP = settle(moz.setLocation('DE'));
      await sleep(50);
      /* Stop disconnect is #1 (lands), pick settlement
       * disconnect is #2 (held). */
      const hold = holdNthDisconnect(M, 2);
      await moz.stop();
      const bP = settle(moz.start());
      await sleep(100);
      pickHold.resolve();
      await sleep(150);
      ok(EC.engineState.get('mozilla') === 'Starting',
        'KA-7a B still gated under Starting while settlement disconnect is held');
      hold.resolve();
      const pick = await pickP;
      const b = await bP;
      ok(!!pick.e && pick.e.cancelled === true && b.ok === true &&
         EC.engineState.get('mozilla') === 'Connected' &&
         moz.running === true && M.proxyOn === true &&
         moz._unsettledOps.size === 0 &&
         hist.join('>') === 'Stopping>Idle>Starting>Connected',
        'KA-7 (ADV6-1 audit) !trulyLive settlement demotes nothing over gated B; B Connected untouched',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist.join('>'));
      await moz.stop();
    }

    /* ---- KA-8 audit sibling (connect e.cancelled
     * current-generation): settles Idle, never Failed. */
    {
      resetS();
      const { moz, M } = makeMozilla(EC);
      const hist = mozHistory(EC);
      M.connectImpl = async () => {
        M.proxyOn = true; moz.tunRaised = true;
        throw cancelledErr('connect superseded');
      };
      const a = await settle(moz.start());
      ok(!!a.e && a.e.cancelled === true &&
         EC.engineState.get('mozilla') === 'Idle' &&
         moz.running === false && M.proxyOn === false &&
         hist.join('>') === 'Starting>Idle',
        'KA-8 (ADV6-1 audit) current-generation cancelled connect settles Idle, not Failed',
        'word=' + EC.engineState.get('mozilla') + ' hist=' + hist.join('>'));
    }

    /* ---- Mutations: each guard removed resurrects its bug. */
    /* HA-10 Proc gate removed. */
    {
      const mutated = ctrlSrc.replace(
        /* ADV10-4 audit (OB): Proc _startImpl now wraps
         * _startAttempt in its own try/catch (stranded-
         * Starting paint) — the gate mutation must name
         * that shape or it silently mutates the Mozilla
         * site instead and B gates for the full budget. */
        'await this._awaitPriorOps(gen,\n          [op, ...((opts && opts._gateExclude) || [])]);\n      } catch (e) {\n        if ((e && e.cancelled) || this._gen.stale(gen)) {\n          throw (e && e.cancelled) ? e : connectCancelledError(this.engine);\n        }\n        engineState.set(this.engine, \'Failed\');\n        throw e;\n      }\n      try {\n        return await this._startAttempt(gen, extraArgs, configText, opts);',
        'await Promise.resolve();\n      } catch (e) { throw e; }\n      try {\n        return await this._startAttempt(gen, extraArgs, configText, opts);');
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
    /* ---- JA-11 MUTATION: status recheck removed —
     * donor-off proceed lands after cancel again. */
    {
      const mutated = armanSrc.replace(
        "      if (cancelled()) return { status: 'cancelled' };\n      const donor = this.bootstrapDonor();",
        '      const donor = this.bootstrapDonor();');
      ok(mutated !== armanSrc, 'JA-11 harness: status-recheck mutation applied');
      const { verdict } = await heldStatusShape(loadArman(mutated), { donor: 'off' });
      ok(verdict.status === 'proceed',
        'JA-11 (ADV5-1 MUTATION) status recheck removed: proceed after cancel — proving JA-1 bites',
        'verdict=' + verdict.status);
    }
    /* ---- JA-12 MUTATION: post-finally override removed —
     * cancel during donor stop delivers proceed again. */
    {
      const mutated = armanSrc.replace(
        "    if (cancelled()) return { status: 'cancelled' };\n    return result;",
        '    return result;');
      ok(mutated !== armanSrc, 'JA-12 harness: post-finally mutation applied');
      const hold = deferred();
      const { inner, I } = makeInner(loadArman(mutated),
        { donor: 'v2ray', passExpires: 0, holdDonorStop: hold });
      const p = inner.prepareIfNeeded();
      for (let i = 0; i < 200 && I.donorStops < 1; i++) await sleep(10);
      inner.cancelPrepare();
      hold.resolve();
      const verdict = await p;
      ok(verdict.status === 'proceed',
        'JA-12 (ADV5-1 MUTATION) post-finally override removed: proceed after cancel — proving JA-5 bites',
        'verdict=' + verdict.status);
    }
    /* ---- JA-13 MUTATION: funnel token recheck removed —
     * proceed after cancel toggles and resurrects Connected. */
    {
      const mutatedApp = appSrc.replace(
        '        if (!toggleAttemptCurrent(engine, attemptToken)) {\n' +
        '          paintCancelledIdle(engine, attemptToken);\n' +
        '          refreshRailStates(); refreshConnectBar();\n' +
        '          return;\n        }\n        /* BUILD 2062 FIX',
        '        if (false) {\n' +
        '          paintCancelledIdle(engine, attemptToken);\n' +
        '          refreshRailStates(); refreshConnectBar();\n' +
        '          return;\n        }\n        /* BUILD 2062 FIX');
      ok(mutatedApp !== appSrc, 'JA-13 harness: funnel-recheck mutation applied');
      const h = loadMozillaFunnel(mutatedApp);
      const hold = deferred();
      h.F.prepareImpl = async () => {
        await hold.promise; return { verdict: 'proceed' };
      };
      const aP = settle(h.toggleConnect('mozilla'));
      await sleep(50);
      await h.toggleConnect('mozilla'); // cancel settles Idle
      const idleAfterCancel = h.engineState.get('mozilla') === 'Idle';
      hold.resolve();
      await aP;
      ok(idleAfterCancel && h.F.toggleCalls === 1 &&
         h.engineState.get('mozilla') === 'Connected' && h.F.proxyOn === true,
        'JA-13 (ADV5-1 MUTATION) funnel recheck removed: Connected resurrects after cancel/Idle — proving JA-6 bites',
        'toggleCalls=' + h.F.toggleCalls + ' word=' + h.engineState.get('mozilla'));
    }
    /* ---- JA-14 MUTATION: doomed-flight queue removed —
     * reconnect joiner inherits the cancelled verdict. */
    {
      const mutated = armanSrc.replace(
        'const doomed = flight.epoch !== this._bootstrapCancelEpoch;',
        'const doomed = false;');
      ok(mutated !== armanSrc, 'JA-14 harness: doomed-flight mutation applied');
      const hold = deferred();
      const { inner, I } = makeInner(loadArman(mutated),
        { donor: 'off', holdStatusAt: 2, holdStatus: hold });
      const aP = inner.prepareIfNeeded();
      for (let i = 0; i < 200 && I.statusCalls < 2; i++) await sleep(10);
      inner.cancelPrepare();
      const bP = inner.prepareIfNeeded();
      hold.resolve();
      const [va, vb] = await Promise.all([aP, bP]);
      ok(va.status === 'cancelled' && vb.status === 'cancelled',
        'JA-14 (ADV5-1 MUTATION) doomed-flight queue removed: reconnect joiner cancelled — proving JA-9 bites',
        'A=' + va.status + ' B=' + vb.status);
    }
    /* ---- JA-15 MUTATION: inner-connect epoch recheck
     * removed — cancel during ensureCoreRunning powers on. */
    {
      const mutated = armanSrc.replace(
        '    await this.ensureCoreRunning();\n' +
        '    if (epoch !== this._bootstrapCancelEpoch) {\n' +
        '      return { connected: false, cancelled: true };\n' +
        '    }\n    await this.setOn(true);',
        '    await this.ensureCoreRunning();\n    await this.setOn(true);');
      ok(mutated !== armanSrc, 'JA-15 harness: inner-connect mutation applied');
      const hold = deferred();
      const { inner, I } = makeInner(loadArman(mutated),
        { donor: 'off', holdEnsureAt: 2, holdEnsure: hold });
      const p = settle(inner.connect());
      for (let i = 0; i < 200 && I.ensureCalls < 2; i++) await sleep(10);
      inner.cancelPrepare();
      hold.resolve();
      await p;
      ok(I.setPower.join(',') === 'true',
        'JA-15 (ADV5-1 MUTATION) epoch recheck removed: proxy powered on after cancel — proving JA-10 bites',
        'setPower=' + I.setPower.join(','));
    }
    /* ---- KA-9 MUTATION: connect post-teardown recheck
     * removed — Failed paints over the user's Idle again. */
    {
      const mutated = ctrlSrc.replace(
        'if (this._gen.stale(gen)) { /* ADV6-1 connect recheck */',
        'if (false) { /* ADV6-1 connect recheck mutated */');
      ok(mutated !== ctrlSrc, 'KA-9 harness: connect-recheck mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const { moz, M } = makeMozilla(ECm);
      const hist = mozHistory(ECm);
      const hold = holdNthDisconnect(M, 1);
      M.connectImpl = async () => {
        M.proxyOn = true; moz.tunRaised = true;
        throw new Error('proof failed');
      };
      const aP = settle(moz.start());
      await sleep(100);
      await moz.stop();
      const idleAfterCancel = ECm.engineState.get('mozilla') === 'Idle';
      hold.resolve();
      const a = await aP;
      ok(idleAfterCancel && !!a.e && !a.e.cancelled &&
         ECm.engineState.get('mozilla') === 'Failed' &&
         hist.join('>') === 'Starting>Stopping>Idle>Failed',
        'KA-9 (ADV6-1 MUTATION) connect recheck removed: Failed over Idle + genuine error — proving KA-1 bites',
        'word=' + ECm.engineState.get('mozilla') + ' hist=' + hist.join('>'));
    }
    /* ---- KA-10 MUTATION: pick post-teardown recheck
     * removed — Failed over Idle + toast error again. */
    {
      const mutated = ctrlSrc.replace(
        'if (this._gen.stale(gen)) { /* ADV6-1 pick recheck */',
        'if (false) { /* ADV6-1 pick recheck mutated */');
      ok(mutated !== ctrlSrc, 'KA-10 harness: pick-recheck mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const { moz, M } = makeMozilla(ECm);
      await moz.start();
      const hist = mozHistory(ECm);
      moz._statusNow = async () => ({ connect_failure: 'wake failed' });
      const hold = holdNthDisconnect(M, 1);
      const pickP = settle(moz.setLocation('DE'));
      await sleep(100);
      await moz.stop();
      const idleAfterStop = ECm.engineState.get('mozilla') === 'Idle';
      hold.resolve();
      const pick = await pickP;
      ok(idleAfterStop && !!pick.e && !pick.e.cancelled &&
         ECm.engineState.get('mozilla') === 'Failed' &&
         hist.join('>') === 'Connecting>Stopping>Idle>Failed',
        'KA-10 (ADV6-1 MUTATION) pick recheck removed: Failed over Idle + genuine error — proving KA-3 bites',
        'word=' + ECm.engineState.get('mozilla') + ' hist=' + hist.join('>'));
    }
    /* ---- KA-11 MUTATION: pick-cancelled recheck removed
     * — Idle paints over gated Starting again. */
    {
      const mutated = ctrlSrc.replace(
        'if (this._gen.stale(gen)) { /* ADV6-1 pick-cancelled recheck */',
        'if (false) { /* ADV6-1 pick-cancelled recheck mutated */');
      ok(mutated !== ctrlSrc, 'KA-11 harness: pick-cancelled mutation applied');
      const ECm = loadControllers(mutated);
      resetS();
      const { moz, M } = makeMozilla(ECm);
      await moz.start();
      const hist = mozHistory(ECm);
      moz.mozillaTrafficProof = async () => {
        throw cancelledErr('proof superseded');
      };
      const hold = holdNthDisconnect(M, 1);
      const pickP = settle(moz.setLocation('DE'));
      await sleep(100);
      await moz.stop();
      const bP = settle(moz.start());
      await sleep(150);
      const startingBefore = ECm.engineState.get('mozilla') === 'Starting';
      hold.resolve();
      await pickP;
      const b = await bP;
      ok(startingBefore && b.ok === true &&
         hist.join('>') ===
           'Connecting>Stopping>Idle>Starting>Idle>Connected',
        'KA-11 (ADV6-1 MUTATION) pick-cancelled recheck removed: Idle over gated Starting — proving KA-6 bites',
        'hist=' + hist.join('>'));
      await moz.stop();
    }
    /* ---- LA (ADV7-1/ADV7-2): sysproxy serialization +
     * WS re-read seq token. Real app.js sysproxy block and
     * real main.js sysproxyRun wrapper extracted verbatim;
     * real controllers EngineState for the seq. ---- */
    {
      const vm = require('vm');
      const mainSrc = fs.readFileSync(
        path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
      const sysStart = appSrc.indexOf('let activeSysproxyServer = null;');
      const sysEnd = appSrc.indexOf('\nfunction lanternSessionOnWord');
      const sysBlock = appSrc.slice(sysStart, sysEnd);
      ok(sysStart >= 0 && sysEnd > sysStart &&
         sysBlock.includes('function sysproxyCall') &&
         sysBlock.includes('function sysproxyOnWord'),
        'LA-0 harness: real sysproxy block extractable from app.js');
      const SERVER = 'socks=127.0.0.1:10808';
      const makeSysproxy = (block) => {
        const P = { proxy: null, order: [], notes: [], logs: [],
          word: 'Idle', tunMode: false, holdSet: null,
          holdRestore: null, setImpl: null, restoreImpl: null };
        const ctx = vm.createContext({
          console,
          settingGet: () => P.tunMode,
          v2rayLiveSocksPort: () => 10808,
          isConnectedWord: (w) => w === 'Connected',
          engineState: { get: () => P.word },
          showSvcNote: (m) => P.notes.push(String(m)),
          shellLog: (l) => P.logs.push(String(l)),
          svc: async (method, params) => {
            if (method === 'sysproxy.set') {
              P.order.push('set');
              if (P.setImpl) return P.setImpl(params.server);
              if (P.holdSet) { const h = P.holdSet; P.holdSet = null; await h.promise; }
              P.proxy = params.server;
              return { ours: true, taken: false };
            }
            if (method === 'sysproxy.restore') {
              P.order.push('restore');
              if (P.restoreImpl) return P.restoreImpl(params.server);
              if (P.holdRestore) { const h = P.holdRestore; P.holdRestore = null; await h.promise; }
              if (P.proxy === params.server) P.proxy = null;
              return { ours: false };
            }
            throw new Error('unexpected svc ' + method);
          },
        });
        vm.runInContext(block +
          '\nthis.__active = () => activeSysproxyServer;' +
          '\nthis.__chain = () => sysproxyChain;', ctx);
        const word = (w) => { P.word = w; ctx.sysproxyOnWord('v2ray', w); };
        return { P, ctx, word, drain: () => ctx.__chain() };
      };

      /* LA-1 ADV7-1 exact: set held -> disconnect Idle ->
       * restore queues behind the set (not issued, not
       * dropped) -> set lands -> restore removes it. */
      {
        const { P, ctx, word, drain } = makeSysproxy(sysBlock);
        P.holdSet = deferred();
        const hold = P.holdSet;
        word('Connected');
        await sleep(30);
        ok(P.order.join(',') === 'set' && ctx.__active() === SERVER,
          'LA-1a ownership assigned at set issue while the set is held');
        word('Stopping'); word('Idle');
        await sleep(30);
        ok(P.order.join(',') === 'set',
          'LA-1b disconnect queues the restore behind the held set (not issued concurrently)');
        hold.resolve();
        await drain();
        ok(P.order.join(',') === 'set,restore' && P.proxy === null &&
           ctx.__active() === null && P.word === 'Idle',
          'LA-1 (ADV7-1) held set lands, queued restore removes it — no dead system proxy under Idle',
          'order=' + P.order.join(',') + ' proxy=' + P.proxy);
      }

      /* LA-2 ADV7-1 reverse: restore held -> reconnect
       * Connected -> fresh set queues behind the restore ->
       * restore lands -> set lands, proxy owned by B. */
      {
        const { P, word, drain } = makeSysproxy(sysBlock);
        word('Connected');
        await drain();
        P.holdRestore = deferred();
        const hold = P.holdRestore;
        word('Idle');
        await sleep(30);
        word('Starting'); word('Connected');
        await sleep(30);
        ok(P.order.join(',') === 'set,restore' && P.proxy === SERVER,
          'LA-2a reconnect set queued behind the held restore (not issued concurrently)');
        hold.resolve();
        await drain();
        ok(P.order.join(',') === 'set,restore,set' && P.proxy === SERVER &&
           P.word === 'Connected',
          'LA-2 (ADV7-1) held restore lands before the reconnect set — B proxy intact under Connected',
          'order=' + P.order.join(',') + ' proxy=' + P.proxy);
        word('Idle');
        await drain();
        ok(P.proxy === null, 'LA-2b final disconnect restores, nothing left behind');
      }

      /* LA-3 ADV7-1 queued-set supersede: restore held, B
       * Connected queues its set, B disconnects before the
       * set executes — the word recheck skips the set
       * entirely; the queued restore is a harmless no-op. */
      {
        const { P, word, drain } = makeSysproxy(sysBlock);
        word('Connected');
        await drain();
        P.holdRestore = deferred();
        const hold = P.holdRestore;
        word('Idle');
        await sleep(30);
        word('Connected');
        await sleep(30);
        word('Idle');
        hold.resolve();
        await drain();
        ok(P.order.join(',') === 'set,restore,restore' && P.proxy === null,
          'LA-3 (ADV7-1) superseded queued set issues nothing (word recheck at execution); proxy restored',
          'order=' + P.order.join(',') + ' proxy=' + P.proxy);
      }

      /* LA-4 NEG genuine set failure + taken note. */
      {
        const { P, ctx, word, drain } = makeSysproxy(sysBlock);
        P.setImpl = async () => { throw new Error('helper gone'); };
        word('Connected');
        await drain();
        ok(P.notes.length === 1 && /could not be set/.test(P.notes[0]) &&
           ctx.__active() === null && P.proxy === null,
          'LA-4a (ADV7-1 NEG) genuine set failure still warns and clears ownership');
        word('Idle');
        await drain();
        ok(P.order.join(',') === 'set',
          'LA-4b disconnect after a failed set issues no restore (nothing was set)');
        const t = makeSysproxy(sysBlock);
        t.P.setImpl = async (server) => { t.P.proxy = server; return { ours: true, taken: true, takenBy: 'other-app' }; };
        t.word('Connected');
        await t.drain();
        ok(t.P.notes.length === 1 && /another program \(other-app\)/.test(t.P.notes[0]),
          'LA-4c (ADV7-1 NEG) genuine taken still warns by name');
      }

      /* LA-5 stale set failure: held set fails after
       * disconnect — no stale note, queued restore still
       * runs, nothing left. */
      {
        const { P, word, drain } = makeSysproxy(sysBlock);
        const hold = deferred();
        P.setImpl = async () => { await hold.promise; throw new Error('helper gone'); };
        word('Connected');
        await sleep(30);
        word('Idle');
        hold.resolve();
        await drain();
        ok(P.order.join(',') === 'set,restore' && P.notes.length === 0 &&
           P.proxy === null,
          'LA-5 (ADV7-1) superseded set failure paints no stale note; restore still lands',
          'order=' + P.order.join(',') + ' notes=' + P.notes.join('|'));
      }

      /* LA-6 restore retry is one chain link: first restore
       * throws, retry held, reconnect set queues behind the
       * whole link — the retry cannot land after B's set. */
      {
        const { P, word, drain } = makeSysproxy(sysBlock);
        word('Connected');
        await drain();
        const hold = deferred();
        let restores = 0;
        P.restoreImpl = async (server) => {
          restores++;
          if (restores === 1) throw new Error('helper timed out');
          await hold.promise;
          if (P.proxy === server) P.proxy = null;
          return { ours: false };
        };
        word('Idle');
        await sleep(50);
        word('Connected');
        await sleep(30);
        ok(P.order.join(',') === 'set,restore,restore',
          'LA-6a reconnect set queued behind the held restore retry');
        hold.resolve();
        await drain();
        ok(P.order.join(',') === 'set,restore,restore,set' &&
           P.proxy === SERVER && P.notes.length === 0,
          'LA-6 (ADV7-1) restore+retry one link: retry lands before B set, B proxy intact, quiet',
          'order=' + P.order.join(','));
      }

      /* LA-7 NEG: TUN mode and other engines never drive it. */
      {
        const { P, ctx, word, drain } = makeSysproxy(sysBlock);
        P.tunMode = true;
        word('Connected');
        await drain();
        P.tunMode = false;
        ctx.sysproxyOnWord('mozilla', 'Connected');
        ctx.sysproxyOnWord('lantern', 'Connected');
        await drain();
        ok(P.order.length === 0 && P.proxy === null,
          'LA-7 (ADV7-1 NEG) TUN mode / Mozilla / Lantern issue no sysproxy verb');
      }

      /* LA-8 host half (main.js sysproxyRun): serialized
       * verbs, tracker at issue, quit seal, set-seq tracker
       * guard. */
      const wrapStart = mainSrc.indexOf('async function sysproxyRun(verb, target) {');
      let wrapEnd = -1;
      {
        let depth = 0;
        for (let k = mainSrc.indexOf('{', wrapStart); k < mainSrc.length; k++) {
          if (mainSrc[k] === '{') depth++;
          else if (mainSrc[k] === '}') { depth--; if (depth === 0) { wrapEnd = k + 1; break; } }
        }
      }
      ok(wrapStart >= 0 && wrapEnd > wrapStart,
        'LA-8 harness: real sysproxyRun wrapper extractable from main.js');
      const wrapFn = mainSrc.slice(wrapStart, wrapEnd);
      const makeHost = (fn) => {
        const H = { proxy: null, order: [], holdSet: null, holdRestore: null };
        const ctx = vm.createContext({
          console,
          sysproxyRunRaw: async (verb, target) => {
            H.order.push(verb);
            if (verb === 'set') {
              if (H.holdSet) { const h = H.holdSet; H.holdSet = null; await h.promise; }
              H.proxy = target.server;
              return { ours: true, taken: false };
            }
            if (verb === 'restore') {
              if (H.holdRestore) { const h = H.holdRestore; H.holdRestore = null; await h.promise; }
              if (H.proxy === target.server) H.proxy = null;
              return { ours: false };
            }
            return { ours: false };
          },
        });
        vm.runInContext('let sysproxyServer = null;' +
          ' let sysproxyChain = Promise.resolve();' +
          ' let sysproxySetSeq = 0; let sysproxySealed = false;\n' + fn +
          '\nthis.__run = sysproxyRun;' +
          '\nthis.__srv = () => sysproxyServer;' +
          '\nthis.__seal = () => { sysproxySealed = true; };', ctx);
        return { H, ctx };
      };
      {
        const { H, ctx } = makeHost(wrapFn);
        H.holdSet = deferred();
        const hold = H.holdSet;
        const setP = ctx.__run('set', { server: SERVER });
        await sleep(30);
        ok(ctx.__srv() === SERVER && H.order.join(',') === 'set',
          'LA-8a host tracker assigned at set issue, before the helper resolves');
        /* Quit settle shape: seal, then restore queues
         * behind the held set; a renderer-queued set issuing
         * during the settle is refused by the seal. */
        ctx.__seal();
        const quitP = ctx.__run('restore', { server: ctx.__srv() });
        const late = await ctx.__run('set', { server: SERVER });
        ok(late.ours === false && H.order.join(',') === 'set',
          'LA-8b set issued after the quit seal is refused, never reaches the helper');
        hold.resolve();
        await setP; await quitP;
        ok(H.order.join(',') === 'set,restore' && H.proxy === null &&
           ctx.__srv() === null,
          'LA-8 (ADV7-1) quit restore queues behind the held set and removes it — no proxy after quit',
          'order=' + H.order.join(',') + ' proxy=' + H.proxy);
      }
      {
        const { H, ctx } = makeHost(wrapFn);
        await ctx.__run('set', { server: SERVER });
        H.holdRestore = deferred();
        const hold = H.holdRestore;
        const restoreP = ctx.__run('restore', { server: SERVER });
        await sleep(30);
        const setBP = ctx.__run('set', { server: SERVER });
        await sleep(30);
        hold.resolve();
        await restoreP;
        ok(ctx.__srv() === SERVER,
          'LA-8c restore issued before a newer set does not clear the newer tracker (set-seq guard)');
        await setBP;
        ok(H.order.join(',') === 'set,restore,set' && H.proxy === SERVER &&
           ctx.__srv() === SERVER,
          'LA-8d host verbs land in issue order; B set intact and tracked for the quit restore');
      }

      /* LA-9..LA-13 ADV7-2: WS re-read seq token over the
       * real EngineState. */
      const wsStart = ctrlSrc.indexOf('async function __wsRereadEngineStates() {');
      const wsEnd = ctrlSrc.indexOf('\nfunction subscribePush');
      const wsFn = ctrlSrc.slice(wsStart, wsEnd);
      ok(wsStart >= 0 && wsEnd > wsStart,
        'LA-9 harness: real __wsRereadEngineStates extractable from controllers.js');
      const makeWs = (fn, readImpl) => {
        const ec = loadControllers(ctrlSrc);
        const reads = {};
        const ctx = vm.createContext({
          console,
          engineState: ec.engineState,
          isConnectedWord: ec.isConnectedWord,
          controllers: { lantern: { daemonRunning: true } },
          readRealState: async (eng) => {
            reads[eng] = (reads[eng] || 0) + 1;
            return readImpl(eng, reads[eng]);
          },
        });
        vm.runInContext(fn + '\nthis.__reread = __wsRereadEngineStates;', ctx);
        const hist = [];
        ec.engineState.on((eng, w) => hist.push(eng + ':' + w));
        return { ec, ctx, reads, hist };
      };
      {
        const hold = deferred();
        const { ec, ctx, reads, hist } = makeWs(wsFn, async (eng, n) => {
          if (eng !== 'v2ray') return { word: 'Connected' };
          if (n === 1) { await hold.promise; return { word: 'Idle' }; }
          return { word: 'Connected' };
        });
        ec.engineState.set('v2ray', 'Connected');
        ec.engineState.set('mozilla', 'Connected');
        ec.engineState.set('lantern', 'Connected');
        const rereadP = ctx.__reread();
        await sleep(30);
        ec.engineState.set('v2ray', 'Stopping');
        ec.engineState.set('v2ray', 'Idle');
        ec.engineState.set('v2ray', 'Starting');
        ec.engineState.set('v2ray', 'Connected');
        hold.resolve();
        await rereadP;
        ok(ec.engineState.get('v2ray') === 'Connected' && reads.v2ray === 2 &&
           hist.join('>') ===
             'v2ray:Connected>mozilla:Connected>lantern:Connected>' +
             'v2ray:Stopping>v2ray:Idle>v2ray:Starting>v2ray:Connected',
          'LA-9 (ADV7-2) held stale Idle dropped, fresh re-read confirms B — Connected untouched',
          'word=' + ec.engineState.get('v2ray') + ' reads=' + reads.v2ray +
          ' hist=' + hist.join('>'));
      }
      {
        const { ec, ctx, reads } = makeWs(wsFn, async (eng) =>
          ({ word: eng === 'mozilla' ? 'Connected' : 'Idle' }));
        ec.engineState.set('v2ray', 'Connected');
        ec.engineState.set('mozilla', 'Connected');
        ec.engineState.set('lantern', 'Connected');
        await ctx.__reread();
        ok(ec.engineState.get('v2ray') === 'Idle' &&
           ec.engineState.get('lantern') === 'Idle' &&
           ctx.controllers.lantern.daemonRunning === false && reads.v2ray === 1,
          'LA-10 (ADV7-2 NEG) genuine stale Connected still demoted on the first read');
      }
      {
        const hold = deferred();
        const { ec, ctx, reads } = makeWs(wsFn, async (eng, n) => {
          if (eng !== 'lantern') return { word: 'Connected' };
          if (n === 1) { await hold.promise; return { word: 'Failed' }; }
          return { word: 'Idle' };
        });
        ec.engineState.set('v2ray', 'Connected');
        ec.engineState.set('mozilla', 'Connected');
        ec.engineState.set('lantern', 'Connected');
        const rereadP = ctx.__reread();
        await sleep(30);
        ec.engineState.set('lantern', 'Stopping');
        ec.engineState.set('lantern', 'Idle');
        ec.engineState.set('lantern', 'Connecting');
        ec.engineState.set('lantern', 'Connected');
        hold.resolve();
        await rereadP;
        ok(ec.engineState.get('lantern') === 'Idle' && reads.lantern === 2,
          'LA-11 (ADV7-2) stale snapshot dropped but B silently dead: fresh re-read demotes B honestly');
      }
      {
        const hold = deferred();
        const { ec, ctx, reads } = makeWs(wsFn, async (eng, n) => {
          if (eng !== 'mozilla') return { word: 'Connected' };
          if (n === 1) { await hold.promise; return { word: 'Failed' }; }
          return { word: 'Connected' };
        });
        ec.engineState.set('v2ray', 'Connected');
        ec.engineState.set('mozilla', 'Connected');
        ec.engineState.set('lantern', 'Connected');
        const rereadP = ctx.__reread();
        await sleep(30);
        ec.engineState.set('mozilla', 'Stopping');
        ec.engineState.set('mozilla', 'Idle');
        ec.engineState.set('mozilla', 'Starting');
        ec.engineState.set('mozilla', 'Connected');
        hold.resolve();
        await rereadP;
        ok(ec.engineState.get('mozilla') === 'Connected' && reads.mozilla === 2,
          'LA-12 (ADV7-2) held stale Failed paints nothing over reconnected Mozilla B');
      }
      {
        const ec = loadControllers(ctrlSrc);
        const s0 = ec.engineState.wordSeq('v2ray');
        ec.engineState.set('v2ray', 'Connected');
        const s1 = ec.engineState.wordSeq('v2ray');
        ec.engineState.set('v2ray', 'Connected');
        const s2 = ec.engineState.wordSeq('v2ray');
        ec.engineState.set('v2ray', 'Idle');
        ec.engineState.set('v2ray', 'Connected');
        const s3 = ec.engineState.wordSeq('v2ray');
        ok(s1 === s0 + 1 && s2 === s1 && s3 === s1 + 2,
          'LA-13 (ADV7-2) wordSeq bumps per transition, not per same-word set; A/B Connected differ');
      }

      /* LA-14 MUTATION: renderer chain removed (direct op)
       * — LA-1 shape resurrects: restore runs concurrently,
       * held set lands after it under Idle. */
      {
        const mutated = sysBlock.replace(
          'const run = sysproxyChain.then(op);', 'const run = op();');
        ok(mutated !== sysBlock, 'LA-14 harness: chain mutation applied');
        const { P, word, drain } = makeSysproxy(mutated);
        P.holdSet = deferred();
        const hold = P.holdSet;
        word('Connected');
        await sleep(30);
        word('Idle');
        await sleep(30);
        hold.resolve();
        await drain();
        await sleep(30);
        ok(P.proxy === SERVER && P.word === 'Idle',
          'LA-14 (ADV7-1 MUTATION) chain removed: dead proxy left under Idle — proving LA-1 bites',
          'order=' + P.order.join(',') + ' proxy=' + P.proxy);
      }
      /* LA-15 MUTATION: execution word recheck removed —
       * LA-3 shape issues the superseded set under Idle. */
      {
        const mutated = sysBlock.replace(
          "if (activeSysproxyId !== id ||\n            !isConnectedWord(engineState.get('v2ray'))) return;",
          'if (false) return;');
        ok(mutated !== sysBlock, 'LA-15 harness: word-recheck mutation applied');
        const { P, word, drain } = makeSysproxy(mutated);
        word('Connected');
        await drain();
        P.holdRestore = deferred();
        const hold = P.holdRestore;
        word('Idle');
        await sleep(30);
        word('Connected');
        await sleep(30);
        word('Idle');
        hold.resolve();
        await drain();
        ok(P.order.join(',') === 'set,restore,set,restore',
          'LA-15 (ADV7-1 MUTATION) recheck removed: superseded set issues under Idle — proving LA-3 bites',
          'order=' + P.order.join(','));
      }
      /* LA-16 MUTATION: host quit seal removed — a set
       * issuing during the settle reaches the helper after
       * the quit restore queued. BUILD 2067 MB (ADV8-3)
       * added the execution-time seal recheck, so the
       * mutation removes BOTH seal checks. */
      {
        const mutated = wrapFn.replace(
          /if \(verb === 'set' && sysproxySealed\) \{/g, 'if (false) {');
        ok(mutated !== wrapFn, 'LA-16 harness: seal mutation applied');
        const { H, ctx } = makeHost(mutated);
        H.holdSet = deferred();
        const hold = H.holdSet;
        const setP = ctx.__run('set', { server: SERVER });
        await sleep(30);
        ctx.__seal();
        const quitP = ctx.__run('restore', { server: ctx.__srv() });
        const lateP = ctx.__run('set', { server: SERVER });
        hold.resolve();
        await setP; await quitP; await lateP;
        ok(H.order.join(',') === 'set,restore,set' && H.proxy === SERVER,
          'LA-16 (ADV7-1 MUTATION) seal removed: late set lands after quit restore — proving LA-8 bites',
          'order=' + H.order.join(',') + ' proxy=' + H.proxy);
      }
      /* LA-17 MUTATION: WS seq guard removed — LA-9 shape
       * paints the stale Idle over B. */
      {
        const mutated = wsFn.replace(
          'if (engineState.wordSeq(eng) !== seq) continue;',
          '/* seq guard mutated */');
        ok(mutated !== wsFn, 'LA-17 harness: seq-guard mutation applied');
        const hold = deferred();
        const { ec, ctx, reads } = makeWs(mutated, async (eng, n) => {
          if (eng !== 'v2ray') return { word: 'Connected' };
          if (n === 1) { await hold.promise; return { word: 'Idle' }; }
          return { word: 'Connected' };
        });
        ec.engineState.set('v2ray', 'Connected');
        ec.engineState.set('mozilla', 'Connected');
        ec.engineState.set('lantern', 'Connected');
        const rereadP = ctx.__reread();
        await sleep(30);
        ec.engineState.set('v2ray', 'Stopping');
        ec.engineState.set('v2ray', 'Idle');
        ec.engineState.set('v2ray', 'Starting');
        ec.engineState.set('v2ray', 'Connected');
        hold.resolve();
        await rereadP;
        ok(ec.engineState.get('v2ray') === 'Idle' && reads.v2ray === 1,
          'LA-17 (ADV7-2 MUTATION) seq guard removed: stale Idle over B — proving LA-9 bites',
          'word=' + ec.engineState.get('v2ray'));
      }
    }
    /* ---- MA (ADV8-1): face-aware V2Ray re-read dispatch.
     * readRealState('v2ray') read only the Xray face while
     * sing-box paints the same word: WS reconnect demoted a
     * live sing-box session to Idle, funnel resolution
     * painted/wrote the Xray face. Both faces are read now
     * (active first), merged Connected>Connecting>null>Idle,
     * per-face truth in `faces`. Audit siblings: proc.exit
     * phantom 'singbox' paint, funnel pre-paint face-blind,
     * donor spawn beside a connecting face + borrowed mark,
     * donor SOCKS port always the Xray port. ---- */
    {
      const vm = require('vm');
      const wsStart = ctrlSrc.indexOf('async function __wsRereadEngineStates() {');
      const wsFn = ctrlSrc.slice(wsStart, ctrlSrc.indexOf('\nfunction subscribePush'));
      const makeWsReal = (src) => {
        const ec = loadControllers(src);
        const ctx = vm.createContext({
          console,
          engineState: ec.engineState,
          isConnectedWord: ec.isConnectedWord,
          controllers: ec.controllers,
          readRealState: async (eng, opts) =>
            eng === 'v2ray' ? ec.readRealState(eng, opts) : { word: 'Connected' },
        });
        vm.runInContext(wsFn + '\nthis.__reread = __wsRereadEngineStates;', ctx);
        const hist = [];
        ec.engineState.on((eng, w) => hist.push(eng + ':' + w));
        return { ec, ctx, hist };
      };
      ok(wsStart >= 0 && ctrlSrc.includes('async function readV2rayRealState(opts) {'),
        'MA-0 harness: real WS re-read + face-aware dispatch present');

      /* MA-1 ADV8-1 exact: live sing-box session, WS
       * reconnect re-read — Connected survives, no demotion
       * paint, sb.running intact. */
      {
        resetS();
        const { ec, ctx, hist } = makeWsReal(ctrlSrc);
        S.procRunning = { singbox: true }; S.tunUp = true;
        ec.controllers.singbox.running = true;
        ec.engineState.set('v2ray', 'Connected');
        await ctx.__reread();
        ok(ec.engineState.get('v2ray') === 'Connected' &&
           ec.controllers.singbox.running === true &&
           hist.join('>') === 'v2ray:Connected',
          'MA-1 (ADV8-1) WS re-read over live sing-box session: Connected survives, no Idle paint',
          'word=' + ec.engineState.get('v2ray') + ' hist=' + hist.join('>'));
      }
      /* MA-2 genuine dead sing-box still demotes, and the
       * stale running flag clears with the word. */
      {
        resetS();
        const { ec, ctx, hist } = makeWsReal(ctrlSrc);
        S.procRunning = {}; S.tunUp = false;
        ec.controllers.singbox.running = true;
        ec.engineState.set('v2ray', 'Connected');
        await ctx.__reread();
        ok(ec.engineState.get('v2ray') === 'Idle' &&
           ec.controllers.singbox.running === false &&
           ec.controllers.v2ray.running === false &&
           hist.join('>') === 'v2ray:Connected>v2ray:Idle',
          'MA-2 (ADV8-1 NEG) both faces dead: genuine demotion to Idle, stale running cleared',
          'word=' + ec.engineState.get('v2ray') + ' hist=' + hist.join('>'));
      }
      /* MA-3 NEG other face: live Xray survives the re-read
       * with sing-box dead. */
      {
        resetS();
        const { ec, ctx } = makeWsReal(ctrlSrc);
        S.procRunning = { xray: true }; S.tunUp = true;
        ec.controllers.v2ray.running = true;
        ec.engineState.set('v2ray', 'Connected');
        await ctx.__reread();
        ok(ec.engineState.get('v2ray') === 'Connected' &&
           ec.controllers.v2ray.running === true,
          'MA-3 (ADV8-1 NEG) WS re-read over live Xray session: Connected survives');
      }
      /* MA-4 merged reading shapes, direct dispatch. */
      {
        resetS();
        const ec = loadControllers(ctrlSrc);
        S.procRunning = { singbox: true }; S.tunUp = true;
        ec.controllers.singbox.running = true;
        const a = await ec.readRealState('v2ray', { sessionEngine: 'v2ray' });
        ok(a && a.word === 'Connected' && a.running === true &&
           a.face === 'singbox' && a.faces.singbox === true && a.faces.v2ray === false,
          'MA-4a (ADV8-1) sing-box-only live: Connected, face=singbox, per-face truth exact',
          JSON.stringify(a));
        S.procRunning = {}; S.tunUp = false;
        ec.controllers.singbox.running = false;
        const b = await ec.readRealState('v2ray', { sessionEngine: 'v2ray' });
        ok(b && b.word === 'Idle' && b.running === false &&
           b.faces.singbox === false && b.faces.v2ray === false,
          'MA-4b (ADV8-1 NEG) both faces dead: Idle, both faces false', JSON.stringify(b));
        S.procRunning = { singbox: true }; S.tunUp = false;
        const c = await ec.readRealState('v2ray', { sessionEngine: 'v2ray' });
        ok(c && c.word === 'Connecting' && c.face === 'singbox' && c.running === false,
          'MA-4c (ADV8-1) sing-box proc up unproven: Connecting owned by singbox face',
          JSON.stringify(c));
        S.procRunning = { xray: true, singbox: true }; S.tunUp = true;
        ec.controllers.v2ray.running = true;
        const d = await ec.readRealState('v2ray', { sessionEngine: 'v2ray' });
        ok(d && d.word === 'Connected' && d.face === 'v2ray' &&
           d.faces.v2ray === true && d.faces.singbox === true,
          'MA-4d (ADV8-1) both cores proving: Connected, active face owns, both faces true',
          JSON.stringify(d));
        /* Active-but-dead Xray (stop op unsettled) must not
         * dominate a live sing-box session. */
        S.procRunning = { singbox: true }; S.tunUp = true;
        ec.controllers.v2ray.running = false;
        ec.controllers.v2ray._unsettledOps.add({ kind: 'stop' });
        const e = await ec.readRealState('v2ray', { sessionEngine: 'v2ray' });
        ec.controllers.v2ray._unsettledOps.clear();
        ok(e && e.word === 'Connected' && e.face === 'singbox',
          'MA-4e (ADV8-1) active dead Xray stop op does not dominate live sing-box',
          JSON.stringify(e));
        S.procRunning = {}; S.tunUp = false; S.failProcState = 'singbox';
        ec.controllers.singbox.running = false;
        const f = await ec.readRealState('v2ray', { sessionEngine: 'v2ray' });
        S.failProcState = null;
        ok(f === null,
          'MA-4f (ADV8-1) one face surface unanswered + other Idle: null unconfirmed, never a guessed Idle',
          JSON.stringify(f));
      }
      /* MA-5 funnel resolution writes running per face. */
      const makeResolve = (src) => {
        const s = src.indexOf('async function resolveFromRealState(engine, phase, stillCurrent) {');
        const e = src.indexOf('/* BUILD 2067 fix ADV4-2', s);
        const region = src.slice(s, e);
        const words = { v2ray: 'Connected' };
        const engineState = { get: (eng) => words[eng] || 'Idle',
          set: (eng, w) => { words[eng] = w; } };
        const face = (running) => ({ running, _connectFlight: null, _unsettledOps: new Set() });
        const CTRLS = { v2ray: face(true), singbox: face(false), lantern: {} };
        let reading = null;
        const window = { EmberControllers: { readRealState: async () => reading } };
        const isConnectedWord = (w) => String(w || '').trim().toLowerCase() === 'connected';
        const shellLog = () => {};
        // eslint-disable-next-line no-eval
        const fn = eval(region + '\n;resolveFromRealState');
        return { fn, CTRLS, words, setReading: (r) => { reading = r; } };
      };
      {
        const h = makeResolve(appSrc);
        h.setReading({ word: 'Connected', running: true, face: 'singbox',
          faces: { v2ray: false, singbox: true } });
        await h.fn('v2ray', 'disconnect', () => true);
        ok(h.CTRLS.singbox.running === true && h.CTRLS.v2ray.running === false &&
           h.words.v2ray === 'Connected',
          'MA-5a (ADV8-1) resolution writes running on the sing-box face, clears stale Xray');
        h.setReading({ word: 'Idle', running: false, face: 'singbox',
          faces: { v2ray: false, singbox: false } });
        await h.fn('v2ray', 'disconnect', () => true);
        ok(h.CTRLS.singbox.running === false && h.words.v2ray === 'Idle',
          'MA-5b (ADV8-1 NEG) genuine dead resolution clears both faces, paints Idle');
        h.CTRLS.singbox._connectFlight = {};
        h.CTRLS.singbox.running = false;
        h.setReading({ word: 'Connected', running: true, face: 'singbox',
          faces: { v2ray: false, singbox: true } });
        await h.fn('v2ray', 'connect', () => true);
        ok(h.CTRLS.singbox.running === false,
          'MA-5c (ADV8-1) face mid-connect owns its running flag: resolution does not stamp it early');
      }
      /* MA-6 proc.exit face paint + sibling-active guard,
       * real controllers over a fake WS socket. */
      const makeExit = (src) => {
        const ec = loadControllers(src);
        let sock = null;
        global.WebSocket = class {
          constructor() { this.readyState = 1; sock = this; }
          close() {}
        };
        global.WebSocket.OPEN = 1;
        ec.wireServiceEvents();
        if (sock && sock.onopen) sock.onopen();
        const fire = (name, code) => sock.onmessage({ data: JSON.stringify(
          { event: 'proc.exit', data: { name, code } }) });
        return { ec, fire };
      };
      {
        const { ec, fire } = makeExit(ctrlSrc);
        ec.controllers.singbox.running = true;
        ec.engineState.set('v2ray', 'Connected');
        fire('singbox', 1);
        ok(ec.engineState.get('v2ray') === 'Failed' &&
           ec.controllers.singbox.running === false &&
           ec.engineState.map.singbox === undefined,
          'MA-6a (ADV8-1 audit) sing-box core death demotes the v2ray word, no phantom singbox word',
          'word=' + ec.engineState.get('v2ray'));
      }
      {
        const { ec, fire } = makeExit(ctrlSrc);
        ec.controllers.singbox.running = true;
        ec.controllers.v2ray.running = true;
        ec.engineState.set('v2ray', 'Connected');
        fire('singbox', 1);
        const afterSb = ec.engineState.get('v2ray');
        fire('xray', 1);
        ok(afterSb === 'Connected' && ec.engineState.get('v2ray') === 'Failed',
          'MA-6b (ADV8-1 audit) zombie sing-box exit paints nothing over live Xray; Xray exit then demotes');
      }
      {
        const { ec, fire } = makeExit(ctrlSrc);
        ec.controllers.singbox.running = true;
        ec.controllers.v2ray._connectFlight = {};
        ec.engineState.set('v2ray', 'Starting');
        fire('singbox', 1);
        ok(ec.engineState.get('v2ray') === 'Starting',
          'MA-6c (ADV8-1 audit) sing-box exit paints nothing over a connecting Xray attempt');
      }
      /* MA-7 donor face: connecting face is awaited/borrowed,
       * never spawned beside; settled-dead falls through;
       * bound expiry refuses honestly. */
      const makeDonor = (src) => {
        const slice = (a, b) => {
          const s = src.indexOf(a); const e = src.indexOf(b, s);
          if (s < 0 || e < 0) throw new Error('donor slice not found: ' + a);
          return src.slice(s, e);
        };
        const D = { startCalls: 0, sbStartCalls: 0 };
        const face = (port) => ({ running: false, _connectFlight: null,
          _unsettledOps: new Set(), cfg: { socksPort: port } });
        const CTRLS = { v2ray: face(10808), singbox: face(20862) };
        CTRLS.v2ray.start = async () => { D.startCalls++; CTRLS.v2ray.running = true; };
        CTRLS.singbox.startWithConfig = async () => { D.sbStartCalls++; CTRLS.singbox.running = true; };
        const selectedProfile = () => ({ engine: 'v2ray', protocol: 'vless', name: 'p', id: 'p1' });
        const selectedProfileFor = () => null;
        const settingGet = () => undefined;
        const EP = { isCustomProfile: () => false, buildSingboxConfig: () => ({}),
          buildXrayConfig: () => ({}), CUSTOM_PROTOCOL: 'custom', CUSTOM_OUTBOUND_PROTOCOL: 'custom-out' };
        const newClashSecret = () => 'x';
        const singboxConnectOpts = () => ({});
        const v2rayProofOpts = () => ({});
        const xrayConnectOpts = () => ({});
        const customConnectPlan = () => null;
        const noteCustomConnected = () => {};
        const noteMetricsPortConnected = () => {};
        const perAppOpts = () => ({});
        const secretsGet = async () => null;
        const BYEDPI = { startForHop: async () => {}, stopForHop: async () => {}, socksPort: 20864 };
        let v2rayHopActive = false;
        let trafficSession = null;
        let v2rayAttemptProfile = null; // ADV11-1 stamp
        const clearV2rayAttemptProfile = (t) => {
          if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null;
        };
        let v2rayDonorScaffolding = null; // SB re-pin (ADV14-3 spawn token)
        const clearV2rayDonorScaffolding = (t) => {
          if (!t || v2rayDonorScaffolding === t) v2rayDonorScaffolding = null;
        };
        const connectedProfileFor = () => null;
        const wordOfFace = (f) => f === 'singbox' ? 'v2ray' : f; // OA re-pin
        /* ADV10-4 (OB): donor reads the v2ray word too
         * (pre-controller toggle window) — Idle stub keeps
         * MA-7 shapes at their pre-OB meaning. */
        const engineState = { get: () => 'Idle' };
        const isInFlightWord = (w) =>
          ['starting', 'connecting', 'registering', 'reconnecting', 'stopping']
            .includes(String(w || '').trim().toLowerCase());
        const region = slice('function v2rayFaceActive(face) {', 'async function stopV2rayFaces()') +
          slice('let v2rayDonorFaceWaitMs', '/* The donor stop');
        // eslint-disable-next-line no-eval
        const api = eval(region +
          '\n;({ startV2rayDonorFace, setWait: (ms) => { v2rayDonorFaceWaitMs = ms; } })');
        return { ...api, D, CTRLS };
      };
      {
        const h = makeDonor(appSrc);
        const hold = deferred();
        const op = { kind: 'connect', settledPromise: hold.promise };
        h.CTRLS.singbox._unsettledOps.add(op);
        let settled = false;
        const p = h.startV2rayDonorFace().then((f) => { settled = true; return f; });
        await sleep(60);
        const spawnedBeside = h.D.startCalls + h.D.sbStartCalls;
        const pendingBeforeRelease = !settled;
        h.CTRLS.singbox.running = true;
        h.CTRLS.singbox._unsettledOps.delete(op);
        hold.resolve();
        const face = await p;
        ok(pendingBeforeRelease && spawnedBeside === 0 && face === h.CTRLS.singbox &&
           face.borrowed === true,
          'MA-7a (ADV8-1 audit) donor waits for connecting sing-box, returns it borrowed, spawns nothing beside',
          'spawnedBeside=' + spawnedBeside);
      }
      {
        const h = makeDonor(appSrc);
        const hold = deferred();
        const op = { kind: 'connect', settledPromise: hold.promise };
        h.CTRLS.singbox._unsettledOps.add(op);
        const p = h.startV2rayDonorFace();
        await sleep(30);
        h.CTRLS.singbox._unsettledOps.delete(op);
        hold.resolve();
        const face = await p;
        ok(face === h.CTRLS.v2ray && face.borrowed === false && h.D.startCalls === 1,
          'MA-7b (ADV8-1 audit NEG) connecting face settles dead: donor spawns its own, owned');
      }
      {
        const h = makeDonor(appSrc);
        h.setWait(50);
        const hold = deferred();
        h.CTRLS.singbox._unsettledOps.add({ kind: 'connect', settledPromise: hold.promise });
        const r = await settle(h.startV2rayDonorFace());
        hold.resolve();
        ok(!!r.e && /still connecting/.test(r.e.message) &&
           h.D.startCalls + h.D.sbStartCalls === 0,
          'MA-7c (ADV8-1 audit) donor wait bound expiry refuses honestly, no second core');
      }
      /* MA-8 donor SOCKS address follows the started face. */
      {
        const ec = loadControllers(ctrlSrc);
        ec.controllers.mozilla.bootstrapSettings = { socksPort: 10899 };
        ok(ec.controllers.mozilla.donorSocksAddress('v2ray', ec.controllers.singbox) === '127.0.0.1:20862' &&
           ec.controllers.mozilla.donorSocksAddress('v2ray', ec.controllers.v2ray) === '127.0.0.1:10899' &&
           ec.controllers.mozilla.donorSocksAddress('v2ray') === '127.0.0.1:10899',
          'MA-8 (ADV8-1 audit) donor SOCKS: sing-box face 20862, Xray/no-face settings port');
      }
      /* MA-9 funnel pre-paint: sing-box session under a
       * non-Connected word pre-paints Stopping. */
      const makePrepaint = (src) => {
        const slice = (a, b) => {
          const s = src.indexOf(a); const e = src.indexOf(b, s);
          if (s < 0 || e < 0) throw new Error('prepaint slice not found: ' + a);
          return src.slice(s, e);
        };
        const words = { v2ray: 'Failed' };
        const hist = [];
        const engineState = { get: (eng) => words[eng] || 'Idle',
          set: (eng, w) => { words[eng] = w; hist.push(w); } };
        const face = () => ({ running: false, _connectFlight: null,
          _unsettledOps: new Set(), cfg: { socksPort: 10808 },
          stop: async function () { this.running = false; engineState.set('v2ray', 'Idle'); } });
        const CTRLS = { v2ray: face(), singbox: face() };
        CTRLS.singbox.running = true;
        const selectedProfileFor = () => null;
        const selectedProfile = () => null;
        const selectedProfileFromPicker = () => null;
        const shellLog = () => {};
        const isConnectedWord = (w) => String(w || '').trim().toLowerCase() === 'connected';
        const isInFlightWord = (w) => ['connecting', 'starting', 'registering', 'stopping', 'reconnecting']
          .includes(String(w || '').trim().toLowerCase());
        const settingGet = () => undefined;
        const showSvcNote = () => {};
        const showSvcError = () => {};
        const ENGINE_LABEL = { v2ray: 'V2Ray' };
        const autoReconnectState = { timer: null, attempts: 0, engine: null };
        const userStoppedEngine = {};
        let mozillaSigningOut = false;
        let mozillaConnectFlight = null;
        const mozillaPrepareTracked = async () => ({ verdict: 'proceed' });
        const refreshRailStates = () => {};
        const refreshConnectBar = () => {};
        const perAppOpts = () => ({});
        const killSwitchUserDisconnected = async () => {};
        const resolveFromRealState = async () => null;
        const store = {};
        const EP = {};
        const secretsGet = async () => null;
        const BYEDPI = { stopForHop: async () => {}, startForHop: async () => {} };
        let v2rayHopActive = false;
        let trafficSession = null;
        let v2rayAttemptProfile = null; // ADV11-1 stamp
        const clearV2rayAttemptProfile = (t) => {
          if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null;
        };
        let v2rayDonorScaffolding = null; // SB re-pin (ADV14-3 spawn token)
        const clearV2rayDonorScaffolding = (t) => {
          if (!t || v2rayDonorScaffolding === t) v2rayDonorScaffolding = null;
        };
        const connectedProfileFor = () => null;
        const wordOfFace = (f) => f === 'singbox' ? 'v2ray' : f; // OA re-pin
        const endTrafficSession = async () => { trafficSession = null; };
        const showEmergencyAlternatives = () => {};
        const userFacingFailureText = () => '';
        const newClashSecret = () => 'x';
        const singboxConnectOpts = () => ({});
        const v2rayProofOpts = () => ({});
        const xrayConnectOpts = () => ({});
        const customConnectPlan = () => null;
        const noteCustomConnected = () => {};
        const noteMetricsPortConnected = () => {};
        const region = slice('let toggleAttemptSeq', '/* BUILD 2049 (Item 4, D-2)') +
          slice('function v2rayFaceActive(face) {',
            '/* BUILD 2062 (appearance/H-4): auto-reconnect policy') +
          slice('async function toggleConnect(engine)', '/* ---------- note/error bar');
        // eslint-disable-next-line no-eval
        const toggleConnect = eval(region + '\n;toggleConnect');
        return { toggleConnect, CTRLS, words, hist };
      };
      {
        const h = makePrepaint(appSrc);
        await h.toggleConnect('v2ray');
        ok(h.hist[0] === 'Stopping' && h.words.v2ray === 'Idle' &&
           h.CTRLS.singbox.running === false,
          'MA-9 (ADV8-1 audit) sing-box session tap pre-paints Stopping, disconnects the face',
          'hist=' + h.hist.join('>'));
      }
      /* MA-10 MUTATION: dispatch back to Xray-only — MA-1
       * shape demotes the live sing-box session. */
      {
        const mutated = ctrlSrc.replace(
          "if (engine === 'v2ray') return readV2rayRealState(opts);",
          "if (engine === 'v2ray') return readProcRealState(c, opts);");
        ok(mutated !== ctrlSrc, 'MA-10 harness: dispatch mutation applied');
        resetS();
        const { ec, ctx } = makeWsReal(mutated);
        S.procRunning = { singbox: true }; S.tunUp = true;
        ec.controllers.singbox.running = true;
        ec.engineState.set('v2ray', 'Connected');
        await ctx.__reread();
        ok(ec.engineState.get('v2ray') === 'Idle',
          'MA-10 (ADV8-1 MUTATION) Xray-only dispatch: Idle over live sing-box — proving MA-1 bites');
      }
      /* MA-11 MUTATION: resolution faces write removed. */
      {
        const mutated = appSrc.replace(
          "} else if (engine === 'v2ray' && rs.faces) {", '} else if (false) {');
        ok(mutated !== appSrc, 'MA-11 harness: resolve-faces mutation applied');
        const h = makeResolve(mutated);
        h.setReading({ word: 'Connected', running: true, face: 'singbox',
          faces: { v2ray: false, singbox: true } });
        await h.fn('v2ray', 'disconnect', () => true);
        ok(h.CTRLS.singbox.running === false && h.CTRLS.v2ray.running === true,
          'MA-11 (ADV8-1 MUTATION) faces write removed: Xray stamped, sing-box stale — proving MA-5 bites');
      }
      /* MA-12 MUTATION: proc.exit paints registry key again. */
      {
        const mutated = ctrlSrc.replace(
          '            engineState.set(c.engine, word);',
          '            engineState.set(name, word);');
        ok(mutated !== ctrlSrc, 'MA-12 harness: exit-paint-key mutation applied');
        const { ec, fire } = makeExit(mutated);
        ec.controllers.singbox.running = true;
        ec.engineState.set('v2ray', 'Connected');
        fire('singbox', 1);
        ok(ec.engineState.get('v2ray') === 'Connected' &&
           ec.engineState.map.singbox === 'Failed',
          'MA-12 (ADV8-1 MUTATION) exit paints phantom singbox word, stale Connected — proving MA-6a bites');
      }
      /* MA-13 MUTATION: sibling-active guard removed. */
      {
        const mutated = ctrlSrc.replace(
          '          if (!siblingActive) {', '          if (true) {');
        ok(mutated !== ctrlSrc, 'MA-13 harness: sibling-guard mutation applied');
        const { ec, fire } = makeExit(mutated);
        ec.controllers.singbox.running = true;
        ec.controllers.v2ray.running = true;
        ec.engineState.set('v2ray', 'Connected');
        fire('singbox', 1);
        ok(ec.engineState.get('v2ray') === 'Failed',
          'MA-13 (ADV8-1 MUTATION) sibling guard removed: zombie exit Failed over live Xray — proving MA-6b bites');
      }
      /* MA-14 MUTATION: donor active-face wait removed.
       * BUILD 2067 NB (ADV9-3) re-pin: the issue recheck is
       * now the second line — with the entry wait mutated
       * out the donor refuses at issue instead of spawning
       * beside the connecting sing-box, so MA-7a still
       * bites (no wait, no borrow) via the refuse.
       * BUILD 2067 OB (ADV10-4) re-pin: the entry wait is
       * the v2rayAttemptPending loop (faces + in-flight
       * word); mutating the predicate to false removes it. */
      {
        const mutated = appSrc.replace(
          '  const v2rayAttemptPending = () =>\n' +
          '    [CTRLS.v2ray, sb].some(v2rayFaceActive) ||\n' +
          "    isInFlightWord(engineState.get('v2ray'));",
          '  const v2rayAttemptPending = () => false;');
        ok(mutated !== appSrc, 'MA-14 harness: donor-wait mutation applied');
        const h = makeDonor(mutated);
        const hold = deferred();
        h.CTRLS.singbox._unsettledOps.add({ kind: 'connect', settledPromise: hold.promise });
        const r = await settle(h.startV2rayDonorFace());
        hold.resolve();
        ok(!!r.e && /still connecting/.test(r.e.message) &&
           h.D.startCalls + h.D.sbStartCalls === 0,
          'MA-14 (ADV8-1 MUTATION, NB re-pin) donor wait removed: issue recheck refuses, no second core — proving MA-7a bites');
      }
      /* MA-15 MUTATION: pre-paint back to Xray-running only. */
      {
        const mutated = appSrc.replace(
          "const faceLive = c.running || isConnectedWord(engineState.get(engine)) ||\n    (engine === 'v2ray' && (v2rayFaceActive(CTRLS.v2ray) || v2rayFaceActive(CTRLS.singbox)));",
          'const faceLive = c.running || isConnectedWord(engineState.get(engine));');
        ok(mutated !== appSrc, 'MA-15 harness: pre-paint mutation applied');
        const h = makePrepaint(mutated);
        await h.toggleConnect('v2ray');
        ok(h.hist[0] === 'Connecting',
          'MA-15 (ADV8-1 MUTATION) face-blind pre-paint: Connecting for a disconnect — proving MA-9 bites',
          'hist=' + h.hist.join('>'));
      }
      /* MA-16 MUTATION: donor SOCKS sing-box branch removed. */
      {
        const mutated = ctrlSrc.replace(
          "if (face && face.cfg && face.cfg.proc === 'singbox' && face.cfg.socksPort) {",
          'if (false) {');
        ok(mutated !== ctrlSrc, 'MA-16 harness: donor-socks mutation applied');
        const ec = loadControllers(mutated);
        ec.controllers.mozilla.bootstrapSettings = { socksPort: 10899 };
        ok(ec.controllers.mozilla.donorSocksAddress('v2ray', ec.controllers.singbox) === '127.0.0.1:10899',
          'MA-16 (ADV8-1 MUTATION) sing-box donor probes Xray port — proving MA-8 bites');
      }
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
