'use strict';
/* BUILD 2067 fix round OB — adversarial round-10
 * ADV10-3 + ADV10-4 (both Low).
 *
 * ADV10-3: blockedWatcher.tick captured engine/growth,
 * awaited the DNS probe (up to 10 s), then applied the
 * verdict unconditionally — a disconnect during the probe
 * (sync stops the watcher, clears the alert) was followed
 * by the held tick re-showing 'Connected but blocked'
 * over Idle; a disconnect+reconnect landed the stale
 * alert over the new session and polluted its
 * failedProbes. Fix: generation bumped on watcher
 * start/stop + per-tick sequence + engine/word/
 * trafficSession identity captured before the await and
 * rechecked after it; a moved session drops the verdict
 * entirely (no failedProbes/dismissed/alert/clear).
 *
 * ADV10-4: the donor recheck was faces-only, so a user
 * Xray toggle in its pre-controller window (Connecting
 * painted, token claimed, awaiting lanPass/hop, no face
 * flight/op yet) was invisible: the donor spawned
 * borrowed=false, the toggle resumed and its start()
 * single-flight-joined the donor flight, and the Mozilla
 * handoff stopped the user's joined session. Fix: an
 * in-flight v2ray word is attempt evidence — the donor
 * entry wait polls it like an active face (live face ->
 * borrow, attempt settles dead -> spawn, bound expiry ->
 * refuse) and recheckFacesAtIssue refuses on it after
 * each donor await. borrowed=false only after a spawn
 * the recheck proved joined nobody.
 *
 * Method: REAL blockedWatcher + REAL donor region
 * extracted verbatim from app.js under stub
 * word/session/faces with held probes/awaits and
 * ProcEngine join semantics. Mutations remove the tick
 * recheck, the stop generation bump, the tick-order and
 * session-identity clauses, the donor entry word clause,
 * and the recheck word clause — each resurrecting its
 * exact bug.
 * Run: node electron/tools/build2067-ob-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appSrc = fs.readFileSync(
  path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8')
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
const settle = (p) => p.then((r) => ({ ok: true, r }), (e) => ({ e }));
const sliceOf = (src, from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('slice not found: ' + from);
  return src.slice(a, b);
};

/* ---------- blockedWatcher harness ---------- */
const watcherChunk = (src) =>
  src.match(/const BLOCKED_(MIN_CONNECTED_MS|WINDOW_MS|TICK_MS|DOWNLINK_EPSILON) = \d+;/g).join('\n') +
  '\n' + sliceOf(src, 'function blockedVerdict', 'function showBlockedAlert') +
  sliceOf(src, 'const blockedWatcher = {',
    '/* ---------- emergency-connect walk');

function makeWatcher(opts) {
  const o = opts || {};
  const W = { alerts: 0, clears: 0, probes: [], word: 'Connected' };
  const ctx = vm.createContext({
    console,
    trafficSession: o.session || null,
    engineState: { get: () => W.word },
    isConnectedWord: (w) =>
      String(w || '').trim().toLowerCase() === 'connected',
    settingGet: (k) => (k === 'connectedButBlocked' ? true : undefined),
    selectedProfileFor: () => ({ id: 'x1', engine: 'v2ray', downBytes: 0 }),
    v2raySessionProfile: () => ({ id: 'x1', engine: 'v2ray', downBytes: 0 }),
    v2rayLiveSocksPort: () => 10808,
    EP: { resolveDnsServers: () => ['8.8.8.8'] },
    apiPost: (url, body) => {
      const hold = deferred();
      W.probes.push({ url, body, hold });
      if (o.probeOk !== undefined) return Promise.resolve({ ok: o.probeOk });
      return hold.promise;
    },
    showBlockedAlert: () => { W.alerts++; },
    clearBlockedAlert: () => { W.clears++; },
    setInterval, clearInterval,
  });
  vm.runInContext((o.chunk || watcherChunk(appSrc)) +
    '\nthis.__watcher = blockedWatcher;', ctx);
  W.ctx = ctx;
  W.w = ctx.__watcher;
  /* Start the watcher on a Connected word exactly as the
   * engineState observer does, then backdate it past the
   * 60 s minimum with a flat downlink sample. */
  W.start = () => {
    W.word = 'Connected';
    W.w.sync();
    W.w.since = Date.now() - 61000;
    W.w.samples = [{ t: W.w.since, down: 0 }];
  };
  W.disconnect = () => { W.word = 'Idle'; W.w.sync(); };
  return W;
}
const SESSION_A = () => ({ engine: 'v2ray', profileId: 'a', down: 0 });
const SESSION_B = () => ({ engine: 'v2ray', profileId: 'b', down: 0 });

/* ---------- donor harness (NB shape + word) ---------- */
const makeDonor = (src, opts) => {
  const o = opts || {};
  const D = { spawnCalls: 0, joinCalls: 0, sbStartCalls: 0,
    lanCalls: 0, hopStartCalls: 0, hopStopCalls: 0,
    lanHold: o.lanHold || null, hopHold: o.hopHold || null,
    startHold: o.startHold || null };
  const face = (port) => ({ running: false, _connectFlight: null,
    _unsettledOps: new Set(), cfg: { socksPort: port },
    borrowed: undefined });
  const CTRLS = { v2ray: face(10808), singbox: face(20862) };
  CTRLS.v2ray.start = () => {
    if (CTRLS.v2ray._connectFlight) {
      D.joinCalls++;
      return CTRLS.v2ray._connectFlight;
    }
    D.spawnCalls++;
    const p = (async () => {
      if (D.startHold) await D.startHold.promise;
      CTRLS.v2ray.running = true;
    })();
    CTRLS.v2ray._connectFlight = p;
    const clear = () => {
      if (CTRLS.v2ray._connectFlight === p) CTRLS.v2ray._connectFlight = null;
    };
    p.then(clear, clear);
    return p;
  };
  CTRLS.singbox.startWithConfig = async () => {
    D.sbStartCalls++;
    CTRLS.singbox.running = true;
  };
  const profile = o.profile ||
    { engine: 'v2ray', protocol: 'vless', name: 'p', id: 'p1' };
  const selectedProfile = () => profile;
  const selectedProfileFor = () => null;
  const settings = { lanSharing: !!o.lanSharing, byedpiHop: !!o.byedpiHop };
  const settingGet = (k) => settings[k];
  const EP = { isCustomProfile: () => false, buildSingboxConfig: () => ({}),
    buildXrayConfig: () => ({}),
    CUSTOM_PROTOCOL: 'custom', CUSTOM_OUTBOUND_PROTOCOL: 'custom-out' };
  const newClashSecret = () => 'x';
  const singboxConnectOpts = () => ({});
  const v2rayProofOpts = () => ({});
  const xrayConnectOpts = () => ({});
  const customConnectPlan = () => null;
  const noteCustomConnected = () => {};
  const noteMetricsPortConnected = () => {};
  const perAppOpts = () => ({});
  const secretsGet = async () => {
    D.lanCalls++;
    if (D.lanHold) await D.lanHold.promise;
    return 'lan-pass';
  };
  const BYEDPI = {
    startForHop: async () => {
      D.hopStartCalls++;
      if (D.hopHold) await D.hopHold.promise;
    },
    stopForHop: async () => { D.hopStopCalls++; },
    socksPort: 20864,
  };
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
  let word = o.word || 'Idle';
  const engineState = { get: () => word, set: (e, w) => { word = w; } };
  const isInFlightWord = (w) =>
    ['starting', 'connecting', 'registering', 'reconnecting', 'stopping']
      .includes(String(w || '').trim().toLowerCase());
  const region = sliceOf(src, 'function v2rayFaceActive(face) {',
      'async function stopV2rayFaces()') +
    sliceOf(src, 'let v2rayDonorFaceWaitMs', '/* The donor stop');
  // eslint-disable-next-line no-eval
  const api = eval(region +
    '\n;({ startV2rayDonorFace,' +
    ' setWait: (ms) => { v2rayDonorFaceWaitMs = ms; },' +
    ' getTraffic: () => trafficSession,' +
    ' setTraffic: (v) => { trafficSession = v; },' +
    ' getHopActive: () => v2rayHopActive })');
  return { ...api, D, CTRLS,
    setWord: (w) => { word = w; }, getWord: () => word };
};

(async () => {
  /* OB-0 source locks */
  ok(appSrc.includes('generation !== this.generation || tickSeq !== this.tickSeq') &&
     (appSrc.match(/this\.generation\+\+/g) || []).length >= 2,
    'OB-0a watcher generation bumped on start/stop, rechecked after probe');
  ok(appSrc.includes('const v2rayAttemptPending = () =>') &&
     appSrc.includes("isInFlightWord(engineState.get('v2ray'))"),
    'OB-0b donor attempt-pending includes the in-flight word');

  /* OB-1 ADV10-3 exact (a): probe held, disconnect during
   * it (watcher stops, alert cleared), probe lands failed
   * — no re-show over Idle, no failedProbes residue. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    ok(W.probes.length === 1, 'OB-1a probe issued and held');
    W.disconnect();
    const clearsAtStop = W.clears;
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 0 &&
       W.w.engine === null && W.clears === clearsAtStop,
      'OB-1 (ADV10-3) held probe landing after disconnect paints/counts nothing over Idle',
      'alerts=' + W.alerts + ' failed=' + W.w.failedProbes);
  }

  /* OB-2 ADV10-3 exact (b): disconnect+reconnect during
   * the held probe — stale verdict dropped, new watcher
   * state unpolluted; a genuine tick on the new session
   * still alerts. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.disconnect();
    W.ctx.trafficSession = SESSION_B();
    W.start();
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 0 && !W.w.dismissed,
      'OB-2 (ADV10-3) stale verdict over reconnected session: no alert, failedProbes unpolluted');
    const tick2 = W.w.tick();
    await sleep(20);
    W.probes[1].hold.resolve({ ok: false });
    await tick2;
    ok(W.alerts === 1 && W.w.failedProbes === 1,
      'OB-2b genuine blocked tick on the new session still alerts');
    W.w.stop();
  }

  /* OB-3 genuine NEGs: blocked alerts on first failed
   * probe with a live session; healthy probe clears and
   * re-arms a dismissal. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const t1 = W.w.tick();
    await sleep(20);
    W.probes[0].hold.resolve({ ok: false });
    await t1;
    ok(W.alerts === 1 && W.w.failedProbes === 1,
      'OB-3 (ADV10-3 NEG) genuine blocked session still alerts');
    W.w.dismissed = true;
    const t2 = W.w.tick();
    await sleep(20);
    W.probes[1].hold.resolve({ ok: true });
    await t2;
    ok(W.w.failedProbes === 0 && W.w.dismissed === false && W.clears >= 1,
      'OB-3b healthy probe clears count, re-arms dismissal, clears alert');
    W.w.stop();
  }

  /* OB-4 adopted session (no trafficSession): two
   * consecutive failed probes required; a stale held
   * probe across disconnect+reconnect (null -> null
   * identity) is dropped by the generation alone. */
  {
    const W = makeWatcher({ session: null });
    W.start();
    const t1 = W.w.tick();
    await sleep(20);
    W.probes[0].hold.resolve({ ok: false });
    await t1;
    ok(W.alerts === 0 && W.w.failedProbes === 1,
      'OB-4a adopted session: first failed probe counts, no alert yet');
    const t2 = W.w.tick();
    await sleep(20);
    W.probes[1].hold.resolve({ ok: false });
    await t2;
    ok(W.alerts === 1 && W.w.failedProbes === 2,
      'OB-4b adopted session: second consecutive failure alerts');
    W.w.stop();
  }
  {
    const W = makeWatcher({ session: null });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.disconnect();
    W.start(); // adopted again: trafficSession null -> null
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 0,
      'OB-4c stale adopted verdict dropped across reconnect (generation, null identity)');
    W.w.stop();
  }

  /* OB-5 session replaced under a still-Connected word
   * (no sync boundary): identity recheck drops it. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.ctx.trafficSession = SESSION_B();
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 0,
      'OB-5 session identity moved during probe: verdict dropped');
    W.w.stop();
  }

  /* OB-6 overlapping ticks: newer tick lands first and
   * alerts; the older held tick's healthy verdict must
   * not clear it or reset the count. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const t1 = W.w.tick();
    await sleep(20);
    const t2 = W.w.tick();
    await sleep(20);
    W.probes[1].hold.resolve({ ok: false });
    await t2;
    const clearsAfterNewer = W.clears;
    W.probes[0].hold.resolve({ ok: true });
    await t1;
    ok(W.alerts === 1 && W.w.failedProbes === 1 &&
       W.clears === clearsAfterNewer,
      'OB-6 older overlapping tick cannot clear/reset the newer verdict');
    W.w.stop();
  }

  /* OB-7 dismiss during the held probe: genuine verdict
   * counts, alert stays dismissed. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.w.dismiss();
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 1 && W.w.dismissed === true,
      'OB-7 dismiss during probe honoured; genuine count kept');
    W.w.stop();
  }

  /* OB-8 word leaves Connected without a sync boundary
   * (observer belt): verdict dropped on the word alone. */
  {
    const W = makeWatcher({ session: SESSION_A() });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.word = 'Stopping';
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 0 && W.w.failedProbes === 0,
      'OB-8 word no longer Connected at probe landing: verdict dropped');
    W.w.stop();
  }

  /* OB-9 MUTATIONS (watcher): each clause removed
   * resurrects its shape. */
  {
    const mutated = watcherChunk(appSrc).replace(
      /    if \(generation !== this\.generation[\s\S]*?return;\n/, '');
    ok(mutated !== watcherChunk(appSrc), 'OB-9a harness: tick-recheck mutation applied');
    const W = makeWatcher({ session: SESSION_A(), chunk: mutated });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.disconnect();
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 1,
      'OB-9 (ADV10-3 MUTATION) recheck removed: stale alert re-shows over Idle — OB-1 bites');
  }
  {
    const mutated = watcherChunk(appSrc).replace(
      '  stop() {\n    this.generation++; // ADV10-3: invalidate any held tick\n',
      '  stop() {\n');
    ok(mutated !== watcherChunk(appSrc), 'OB-9b harness: stop-bump mutation applied');
    const W = makeWatcher({ session: null, chunk: mutated });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.disconnect();
    W.start();
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    /* Start still bumps, so also neutralise it via the
     * shape: without the stop bump the reconnect start
     * bump alone would drop it — assert that truthfully:
     * this mutation alone does NOT resurrect OB-4c. */
    ok(W.alerts === 0 && W.w.failedProbes === 0,
      'OB-9c stop bump removed: start bump still drops the adopted stale verdict (defence in depth)');
    W.w.stop();
  }
  {
    const mutated = watcherChunk(appSrc)
      .replace('  stop() {\n    this.generation++; // ADV10-3: invalidate any held tick\n', '  stop() {\n')
      .replace('      this.generation++; // ADV10-3: a new session\'s watcher\n', '');
    const W = makeWatcher({ session: null, chunk: mutated });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.disconnect();
    W.start();
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.w.failedProbes === 1,
      'OB-9d (ADV10-3 MUTATION) both generation bumps removed: adopted stale verdict pollutes reconnect — OB-4c bites');
    W.w.stop();
  }
  {
    const mutated = watcherChunk(appSrc).replace(
      'generation !== this.generation || tickSeq !== this.tickSeq ||',
      'generation !== this.generation ||');
    ok(mutated !== watcherChunk(appSrc), 'OB-9e harness: tickSeq-clause mutation applied');
    const W = makeWatcher({ session: SESSION_A(), chunk: mutated });
    W.start();
    const t1 = W.w.tick();
    await sleep(20);
    const t2 = W.w.tick();
    await sleep(20);
    W.probes[1].hold.resolve({ ok: false });
    await t2;
    W.probes[0].hold.resolve({ ok: true });
    await t1;
    ok(W.w.failedProbes === 0,
      'OB-9f (ADV10-3 MUTATION) tickSeq clause removed: older tick resets newer count — OB-6 bites');
    W.w.stop();
  }
  {
    const mutated = watcherChunk(appSrc).replace(
      'this.engine !== eng || trafficSession !== sessionAtTick ||',
      'this.engine !== eng ||');
    ok(mutated !== watcherChunk(appSrc), 'OB-9g harness: session-clause mutation applied');
    const W = makeWatcher({ session: SESSION_A(), chunk: mutated });
    W.start();
    const tick = W.w.tick();
    await sleep(20);
    W.ctx.trafficSession = SESSION_B();
    W.probes[0].hold.resolve({ ok: false });
    await tick;
    ok(W.alerts === 1 && W.w.failedProbes === 1,
      'OB-9h (ADV10-3 MUTATION) session clause removed: stale verdict lands on replaced session — OB-5 bites');
    W.w.stop();
  }

  /* OB-10 ADV10-4 exact (entry): toggle in pre-controller
   * window (Connecting, no face active) — donor waits,
   * spawns nothing; user session lands, donor borrows it
   * untouched. */
  {
    const h = makeDonor(appSrc, { word: 'Connecting' });
    const userSession = { engine: 'v2ray', profileId: 'user' };
    h.setTraffic(userSession);
    let settled = false;
    const p = h.startV2rayDonorFace().then((f) => { settled = true; return f; });
    await sleep(80);
    const pendingClean = !settled && h.D.spawnCalls === 0 && h.D.sbStartCalls === 0;
    h.CTRLS.v2ray.running = true;
    h.setWord('Connected');
    const face = await p;
    ok(pendingClean && face === h.CTRLS.v2ray && face.borrowed === true &&
       h.D.spawnCalls === 0 && h.D.joinCalls === 0 &&
       h.getTraffic() === userSession,
      'OB-10 (ADV10-4) pre-controller toggle at donor entry: donor waits, borrows landed session, no spawn/join');
  }

  /* OB-11 entry pre-controller settles dead (cancel):
   * word leaves in-flight family, donor spawns owned. */
  {
    const h = makeDonor(appSrc, { word: 'Connecting' });
    const p = h.startV2rayDonorFace();
    await sleep(80);
    const spawnedEarly = h.D.spawnCalls;
    h.setWord('Idle');
    const face = await p;
    ok(spawnedEarly === 0 && face === h.CTRLS.v2ray &&
       face.borrowed === false && h.D.spawnCalls === 1,
      'OB-11 pre-controller attempt settles dead: donor then spawns owned');
  }

  /* OB-12 entry bound expiry: word stays Connecting —
   * honest refuse, nothing spawned (Xray and sing-box
   * donor profiles). */
  {
    const h = makeDonor(appSrc, { word: 'Connecting' });
    h.setWait(300);
    const r = await settle(h.startV2rayDonorFace());
    ok(!!r.e && /still connecting/.test(r.e.message) &&
       h.D.spawnCalls === 0 && h.D.sbStartCalls === 0,
      'OB-12 pre-controller word past the bound: refuse, no spawn');
  }
  {
    const h = makeDonor(appSrc, { word: 'Connecting',
      profile: { engine: 'singbox', protocol: 'hysteria2', name: 'sb', id: 'sb1' } });
    h.setWait(300);
    const r = await settle(h.startV2rayDonorFace());
    ok(!!r.e && /still connecting/.test(r.e.message) &&
       h.D.sbStartCalls === 0 && h.D.spawnCalls === 0,
      'OB-12b sing-box donor also refuses beside a pre-controller toggle');
  }
  {
    const h = makeDonor(appSrc, { word: 'Connecting',
      profile: { engine: 'singbox', protocol: 'hysteria2', name: 'sb', id: 'sb1' } });
    const p = h.startV2rayDonorFace();
    await sleep(80);
    h.setWord('Failed');
    const face = await p;
    ok(face === h.CTRLS.singbox && face.borrowed === false &&
       h.D.sbStartCalls === 1,
      'OB-12c sing-box donor spawns owned once the toggle settles dead');
  }

  /* OB-13 recheck lanPass window: toggle enters
   * pre-controller during the donor's lanPass await —
   * refuse at issue, hop never raised, nothing joined. */
  {
    const lanHold = deferred();
    const h = makeDonor(appSrc,
      { lanSharing: true, byedpiHop: true, lanHold });
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.setWord('Connecting'); // user toggle, pre-controller
    lanHold.resolve();
    const r = await settle(p);
    ok(!!r.e && /still connecting/.test(r.e.message) &&
       h.D.spawnCalls === 0 && h.D.joinCalls === 0 &&
       h.D.hopStartCalls === 0 &&
       h.CTRLS.v2ray.borrowed === undefined,
      'OB-13 (ADV10-4) toggle pre-controller during donor lanPass: refuse at issue, no spawn/join/hop');
  }

  /* OB-14 recheck hop window: toggle enters
   * pre-controller during the donor's hop await — refuse
   * outside the spawn try, hop left for the user. */
  {
    const hopHold = deferred();
    const h = makeDonor(appSrc, { byedpiHop: true, hopHold });
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.setWord('Connecting');
    hopHold.resolve();
    const r = await settle(p);
    ok(!!r.e && /still connecting/.test(r.e.message) &&
       h.D.spawnCalls === 0 && h.D.joinCalls === 0 &&
       h.D.hopStopCalls === 0 && h.getHopActive() === true,
      'OB-14 (ADV10-4) toggle pre-controller during donor hop: refuse, hop not stopped under user');
  }

  /* OB-15 Stopping word at entry (disconnect cleanup):
   * donor waits for Idle, then spawns owned. */
  {
    const h = makeDonor(appSrc, { word: 'Stopping' });
    const p = h.startV2rayDonorFace();
    await sleep(80);
    const spawnedEarly = h.D.spawnCalls;
    h.setWord('Idle');
    const face = await p;
    ok(spawnedEarly === 0 && face.borrowed === false && h.D.spawnCalls === 1,
      'OB-15 Stopping word at entry: donor waits out disconnect cleanup, spawns owned');
  }

  /* OB-16 face activates mid entry-wait: word Connecting,
   * then sing-box op + Starting, lands live — borrow. */
  {
    const h = makeDonor(appSrc, { word: 'Connecting' });
    const p = h.startV2rayDonorFace();
    await sleep(50);
    const opHold = deferred();
    const op = { kind: 'connect', settledPromise: opHold.promise };
    h.CTRLS.singbox._unsettledOps.add(op);
    h.setWord('Starting');
    await sleep(50);
    h.CTRLS.singbox.running = true;
    h.CTRLS.singbox._unsettledOps.delete(op);
    h.setWord('Connected');
    opHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.singbox && face.borrowed === true &&
       h.D.spawnCalls === 0 && h.D.sbStartCalls === 0,
      'OB-16 face activates and lands during entry wait: borrowed, no spawn beside');
  }

  /* OB-17 genuine NEGs: Idle and Failed words spawn
   * owned immediately (no wait regression). */
  {
    const h = makeDonor(appSrc, { word: 'Idle' });
    const face = await h.startV2rayDonorFace();
    ok(face.borrowed === false && h.D.spawnCalls === 1,
      'OB-17 (ADV10-4 NEG) Idle word: genuine donor spawns owned');
  }
  {
    const h = makeDonor(appSrc, { word: 'Failed' });
    const face = await h.startV2rayDonorFace();
    ok(face.borrowed === false && h.D.spawnCalls === 1,
      'OB-17b (ADV10-4 NEG) Failed word: genuine donor spawns owned');
  }

  /* OB-18 MUTATION entry word clause removed: on the
   * sing-box donor path (no issue recheck — entry is the
   * only guard) the donor spawns owned beside the
   * pre-controller toggle. On the Xray path the issue
   * recheck still refuses (defence in depth, OB-13). */
  {
    const mutated = appSrc.replace(
      '  const v2rayAttemptPending = () =>\n' +
      '    [CTRLS.v2ray, sb].some(v2rayFaceActive) ||\n' +
      "    isInFlightWord(engineState.get('v2ray'));\n",
      '  const v2rayAttemptPending = () =>\n' +
      '    [CTRLS.v2ray, sb].some(v2rayFaceActive);\n');
    ok(mutated !== appSrc, 'OB-18a harness: entry-word mutation applied');
    const h = makeDonor(mutated, { word: 'Connecting',
      profile: { engine: 'singbox', protocol: 'hysteria2', name: 'sb', id: 'sb1' } });
    const userSession = { engine: 'v2ray', profileId: 'user' };
    h.setTraffic(userSession);
    const face = await h.startV2rayDonorFace();
    ok(h.D.sbStartCalls === 1 && face.borrowed === false &&
       h.getTraffic() !== userSession,
      'OB-18 (ADV10-4 MUTATION) entry word clause removed: sing-box donor spawns owned beside toggle — OB-12b bites');
  }

  /* OB-19 MUTATION recheck word clause removed: toggle
   * pre-controller during donor lanPass meets an owned
   * spawn it then joins. */
  {
    const mutated = appSrc.replace(
      '      if ([CTRLS.v2ray, sb].some(v2rayFaceActive) ||\n' +
      "          isInFlightWord(engineState.get('v2ray'))) {\n",
      '      if ([CTRLS.v2ray, sb].some(v2rayFaceActive)) {\n');
    ok(mutated !== appSrc, 'OB-19a harness: recheck-word mutation applied');
    const lanHold = deferred();
    const startHold = deferred();
    const h = makeDonor(mutated, { lanSharing: true, lanHold, startHold });
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.setWord('Connecting');
    lanHold.resolve();
    await sleep(50);
    const spawnedBeside = h.D.spawnCalls;
    const toggleJoin = h.CTRLS.v2ray.start();
    startHold.resolve();
    const face = await p;
    await toggleJoin;
    ok(spawnedBeside === 1 && h.D.joinCalls === 1 && face.borrowed === false,
      'OB-19 (ADV10-4 MUTATION) recheck word clause removed: owned spawn joined by toggle — OB-13 bites');
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
