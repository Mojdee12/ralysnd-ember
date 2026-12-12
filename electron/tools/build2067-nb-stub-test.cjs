'use strict';
/* BUILD 2067 fix round NB — adversarial round-9 ADV9-3
 * (Low, opt-in windows).
 *
 * ADV9-3: startV2rayDonorFace's entry face check was
 * check-to-issue stale across the Xray path's two awaits
 * (the lanPass vault read with lanSharing on, the ByeDPI
 * hop start with byedpiHop on). A user connect landing in
 * either window met an unconditional spawn: beside a live
 * sing-box session (two cores, one word, TUN conflict), or
 * JOINING the user's Xray flight (ProcEngine.start
 * single-flights) and stamping borrowed=false, so the
 * Mozilla handoff owned and stopped the user's session —
 * the exact harm ADV8-1's borrowed mark exists to prevent.
 *
 * Fix: recheck both faces after EACH await, immediately
 * before issue (borrow if live, refuse if active, spawn
 * only if idle); the hop-side recheck sits outside the
 * spawn try so a borrow/refuse never stops a hop the
 * user's Xray attempt may be chained through
 * (v2rayHopActive stays set; the user's disconnect/cancel
 * stops it). borrowed=false is stamped only after a
 * genuine spawn the recheck proved joined nobody. The
 * sing-box donor path claims its op synchronously after
 * the entry check and needs no recheck.
 *
 * Method: REAL donor region extracted verbatim from
 * app.js (v2rayFaceActive + startV2rayDonorFace) under
 * stub faces with ProcEngine join semantics, held
 * lanPass/hop awaits, trafficSession identity checks.
 * Mutations remove each recheck, the active-refuse, and
 * the borrow stamp, each resurrecting its exact bug.
 * Run: node electron/tools/build2067-nb-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');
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
const settle = (p) => p.then((r) => ({ ok: true, r }), (e) => ({ e }));

/* Donor harness: verbatim region, stub faces. The Xray
 * face's start() mirrors ProcEngine single-flight join
 * semantics (controllers.js start(): an existing
 * _connectFlight is returned, nothing spawns), so the
 * same-face join shape is real in the harness. */
const makeDonor = (src, opts) => {
  const o = opts || {};
  const slice = (a, b) => {
    const s = src.indexOf(a); const e = src.indexOf(b, s);
    if (s < 0 || e < 0) throw new Error('donor slice not found: ' + a);
    return src.slice(s, e);
  };
  const D = { spawnCalls: 0, joinCalls: 0, sbStartCalls: 0,
    lanCalls: 0, hopStartCalls: 0, hopStopCalls: 0,
    lanHold: o.lanHold || null, hopHold: o.hopHold || null,
    startHold: o.startHold || null, startError: o.startError || null };
  const face = (port) => ({ running: false, _connectFlight: null,
    _unsettledOps: new Set(), cfg: { socksPort: port },
    borrowed: undefined, stopCalls: 0,
    stop: async function () { this.stopCalls++; this.running = false; } });
  const CTRLS = { v2ray: face(10808), singbox: face(20862) };
  CTRLS.v2ray.start = () => {
    if (CTRLS.v2ray._connectFlight) {
      D.joinCalls++;
      return CTRLS.v2ray._connectFlight;
    }
    D.spawnCalls++;
    const p = (async () => {
      if (D.startHold) await D.startHold.promise;
      if (D.startError) throw D.startError;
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
  /* ADV10-4 (OB): the donor also reads the v2ray word —
   * an in-flight word with no active face is a toggle in
   * its pre-controller window. Stub word, Idle default so
   * every NB shape keeps its pre-OB meaning. */
  let word = o.word || 'Idle';
  const engineState = { get: () => word, set: (e, w) => { word = w; } };
  const isInFlightWord = (w) =>
    ['starting', 'connecting', 'registering', 'reconnecting', 'stopping']
      .includes(String(w || '').trim().toLowerCase());
  const region = slice('function v2rayFaceActive(face) {',
      'async function stopV2rayFaces()') +
    slice('let v2rayDonorFaceWaitMs', '/* The donor stop');
  // eslint-disable-next-line no-eval
  const api = eval(region +
    '\n;({ startV2rayDonorFace,' +
    ' setWait: (ms) => { v2rayDonorFaceWaitMs = ms; },' +
    ' getTraffic: () => trafficSession,' +
    ' setTraffic: (v) => { trafficSession = v; },' +
    ' getHopActive: () => v2rayHopActive })');
  return { ...api, D, CTRLS };
};

(async () => {
  /* NB-0 harness: the issue recheck exists at both await
   * boundaries in the shipped source. */
  ok((appSrc.match(/recheckFacesAtIssue\(\)/g) || []).length >= 2 &&
     appSrc.includes('const recheckFacesAtIssue = () => {'),
    'NB-0 harness: issue recheck present at both await boundaries');

  /* NB-1 ADV9-3 exact (a): lanPass held (lan+hop on),
   * user sing-box connects to Connected during the await.
   * Donor borrows it; no Xray spawn beside it, hop never
   * raised, user's traffic session identity preserved. */
  {
    const lanHold = deferred();
    const h = makeDonor(appSrc,
      { lanSharing: true, byedpiHop: true, lanHold });
    const userSession = { engine: 'v2ray', profileId: 'user-sb' };
    h.setTraffic(userSession);
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.CTRLS.singbox.running = true; // user session lands
    lanHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.singbox && face.borrowed === true &&
       h.D.spawnCalls === 0 && h.D.joinCalls === 0 &&
       h.D.hopStartCalls === 0 &&
       h.getTraffic() === userSession,
      'NB-1 (ADV9-3) user sing-box during lanPass await: borrowed, no spawn beside, hop never raised, session untouched',
      'spawn=' + h.D.spawnCalls + ' hop=' + h.D.hopStartCalls);
  }

  /* NB-2 ADV9-3 exact (b): lanPass held, user's Xray
   * session lands (borrowed pre-stamped false by an
   * earlier handoff). Donor borrows it and re-stamps
   * borrowed=true — never joins, never owns. */
  {
    const lanHold = deferred();
    const h = makeDonor(appSrc, { lanSharing: true, lanHold });
    const userSession = { engine: 'v2ray', profileId: 'user-xray' };
    h.setTraffic(userSession);
    h.CTRLS.v2ray.borrowed = false;
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.CTRLS.v2ray.running = true;
    lanHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.v2ray && face.borrowed === true &&
       h.D.spawnCalls === 0 && h.D.joinCalls === 0 &&
       h.getTraffic() === userSession,
      'NB-2 (ADV9-3) user Xray during lanPass await: borrowed=true, no join, session untouched');
  }

  /* NB-3 lanPass held, user Xray still connecting
   * (flight + op, not running): refuse honestly, spawn
   * nothing, hop never raised, borrowed untouched. */
  {
    const lanHold = deferred();
    const h = makeDonor(appSrc,
      { lanSharing: true, byedpiHop: true, lanHold });
    const p = h.startV2rayDonorFace();
    await sleep(30);
    const userFlight = deferred();
    h.CTRLS.v2ray._connectFlight = userFlight.promise;
    h.CTRLS.v2ray._unsettledOps.add(
      { kind: 'connect', settledPromise: userFlight.promise });
    lanHold.resolve();
    const r = await settle(p);
    userFlight.resolve();
    ok(!!r.e && /still connecting/.test(r.e.message) &&
       h.D.spawnCalls === 0 && h.D.joinCalls === 0 &&
       h.D.hopStartCalls === 0 &&
       h.CTRLS.v2ray.borrowed === undefined,
      'NB-3 (ADV9-3) user Xray connecting during lanPass await: honest refuse, no join/spawn/hop');
  }

  /* NB-4 lanPass held, user sing-box still connecting
   * (op only): the recheck predicate covers BOTH faces. */
  {
    const lanHold = deferred();
    const h = makeDonor(appSrc, { lanSharing: true, lanHold });
    const p = h.startV2rayDonorFace();
    await sleep(30);
    const userOp = deferred();
    h.CTRLS.singbox._unsettledOps.add(
      { kind: 'connect', settledPromise: userOp.promise });
    lanHold.resolve();
    const r = await settle(p);
    userOp.resolve();
    ok(!!r.e && /still connecting/.test(r.e.message) &&
       h.D.spawnCalls === 0 && h.D.sbStartCalls === 0,
      'NB-4 (ADV9-3) user sing-box connecting during lanPass await: refuse, no spawn beside');
  }

  /* NB-5 hop held, user sing-box Connected during the
   * hop await: borrow at issue, no spawn, hop NOT
   * stopped by the donor (flag stays set for the user's
   * disconnect), session identity preserved. */
  {
    const hopHold = deferred();
    const h = makeDonor(appSrc, { byedpiHop: true, hopHold });
    const userSession = { engine: 'v2ray', profileId: 'user-sb' };
    h.setTraffic(userSession);
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.CTRLS.singbox.running = true;
    hopHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.singbox && face.borrowed === true &&
       h.D.spawnCalls === 0 && h.D.hopStopCalls === 0 &&
       h.getHopActive() === true &&
       h.getTraffic() === userSession,
      'NB-5 (ADV9-3) user sing-box during hop await: borrowed, no spawn, hop left for user disconnect');
  }

  /* NB-6 hop held, user's Xray session lands: borrow,
   * borrowed=true, no join, hop not stopped under the
   * session that may chain through it. */
  {
    const hopHold = deferred();
    const h = makeDonor(appSrc, { byedpiHop: true, hopHold });
    const userSession = { engine: 'v2ray', profileId: 'user-xray' };
    h.setTraffic(userSession);
    h.CTRLS.v2ray.borrowed = false;
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.CTRLS.v2ray.running = true;
    hopHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.v2ray && face.borrowed === true &&
       h.D.spawnCalls === 0 && h.D.joinCalls === 0 &&
       h.D.hopStopCalls === 0 && h.getTraffic() === userSession,
      'NB-6 (ADV9-3) user Xray during hop await: borrowed=true, no join, hop untouched');
  }

  /* NB-7 hop held, user Xray connecting: refuse outside
   * the spawn try — the catch must not stop the hop the
   * user's attempt may be chained through. */
  {
    const hopHold = deferred();
    const h = makeDonor(appSrc, { byedpiHop: true, hopHold });
    const p = h.startV2rayDonorFace();
    await sleep(30);
    const userFlight = deferred();
    h.CTRLS.v2ray._connectFlight = userFlight.promise;
    h.CTRLS.v2ray._unsettledOps.add(
      { kind: 'connect', settledPromise: userFlight.promise });
    hopHold.resolve();
    const r = await settle(p);
    userFlight.resolve();
    ok(!!r.e && /still connecting/.test(r.e.message) &&
       h.D.spawnCalls === 0 && h.D.joinCalls === 0 &&
       h.D.hopStopCalls === 0 && h.getHopActive() === true,
      'NB-7 (ADV9-3) user Xray connecting during hop await: refuse, no join, hop not stopped');
  }

  /* NB-8 genuine donor NEG (lan+hop on, no user): spawns
   * once, borrowed=false only after the spawn resolves,
   * donor traffic session installed, hop left running
   * for the owned handoff stop. */
  {
    const startHold = deferred();
    const h = makeDonor(appSrc,
      { lanSharing: true, byedpiHop: true, startHold });
    const p = h.startV2rayDonorFace();
    await sleep(30);
    const borrowedDuringSpawn = h.CTRLS.v2ray.borrowed;
    startHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.v2ray && h.D.spawnCalls === 1 &&
       borrowedDuringSpawn !== false && face.borrowed === false &&
       h.getTraffic() && h.getTraffic().profileId === 'p1' &&
       h.D.hopStartCalls === 1 && h.D.hopStopCalls === 0,
      'NB-8 (ADV9-3 NEG) genuine donor lan+hop: spawns owned, borrowed=false only after resolve');
  }

  /* NB-9 genuine donor NEG (neither opt-in): entry-to-
   * issue synchronous, spawns owned as before. */
  {
    const h = makeDonor(appSrc, {});
    const face = await h.startV2rayDonorFace();
    ok(face === h.CTRLS.v2ray && face.borrowed === false &&
       h.D.spawnCalls === 1 && h.D.lanCalls === 0 &&
       h.D.hopStartCalls === 0,
      'NB-9 (ADV9-3 NEG) genuine donor no opt-ins: spawns owned');
  }

  /* NB-10 genuine sing-box donor NEG: synchronous claim
   * path unchanged, owned stamp, donor session. */
  {
    const h = makeDonor(appSrc, {
      profile: { engine: 'singbox', protocol: 'hysteria2',
        name: 'sb', id: 'sb1' } });
    const face = await h.startV2rayDonorFace();
    ok(face === h.CTRLS.singbox && face.borrowed === false &&
       h.D.sbStartCalls === 1 && h.D.spawnCalls === 0 &&
       h.getTraffic() && h.getTraffic().profileId === 'sb1',
      'NB-10 (ADV9-3 NEG) genuine sing-box donor: spawns owned');
  }

  /* NB-11 spawn failure NEG: genuine spawn rejects — hop
   * stopped by the catch, no owned stamp, prior traffic
   * session untouched. */
  {
    const h = makeDonor(appSrc, { byedpiHop: true,
      startError: new Error('core refused') });
    const prior = { engine: 'v2ray', profileId: 'prior' };
    h.setTraffic(prior);
    const r = await settle(h.startV2rayDonorFace());
    ok(!!r.e && /core refused/.test(r.e.message) &&
       h.D.spawnCalls === 1 && h.D.hopStopCalls === 1 &&
       h.getHopActive() === false &&
       h.CTRLS.v2ray.borrowed === undefined &&
       h.getTraffic() === prior,
      'NB-11 (ADV9-3 NEG) genuine spawn failure: hop stopped, no owned stamp, session untouched');
  }

  /* NB-12 entry-wait fallthrough: pre-existing attempt
   * settles dead (entry wait), then the user connects
   * during the lanPass await — the issue recheck still
   * borrows instead of spawning beside. */
  {
    const lanHold = deferred();
    const h = makeDonor(appSrc, { lanSharing: true, lanHold });
    const entryOp = deferred();
    const op = { kind: 'connect', settledPromise: entryOp.promise };
    h.CTRLS.singbox._unsettledOps.add(op);
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.CTRLS.singbox._unsettledOps.delete(op);
    entryOp.resolve(); // settles dead, donor falls through
    await sleep(30);
    h.CTRLS.singbox.running = true; // user reconnects in lanPass window
    lanHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.singbox && face.borrowed === true &&
       h.D.spawnCalls === 0,
      'NB-12 (ADV9-3) entry-wait settles dead, user lands in lanPass window: borrowed, no spawn');
  }

  /* NB-13 MUTATION: lanPass-side recheck removed — the
   * NB-1 shape now raises the hop beside the live user
   * sing-box session before the hop-side recheck borrows
   * (proving NB-1's hop assertion bites). */
  {
    const mutated = appSrc.replace(
      '    let issueFace = recheckFacesAtIssue();\n' +
      '    if (issueFace) return issueFace;\n',
      '    let issueFace = null;\n');
    ok(mutated !== appSrc, 'NB-13 harness: lanPass-recheck mutation applied');
    const lanHold = deferred();
    const h = makeDonor(mutated,
      { lanSharing: true, byedpiHop: true, lanHold });
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.CTRLS.singbox.running = true;
    lanHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.singbox && h.D.hopStartCalls === 1,
      'NB-13 (ADV9-3 MUTATION) lanPass recheck removed: hop raised beside live sing-box — proving NB-1 bites');
  }

  /* NB-14 MUTATION: hop-side recheck removed — the NB-5
   * shape spawns Xray beside the live user sing-box. */
  {
    const mutated = appSrc.replace(
      '    issueFace = recheckFacesAtIssue();\n' +
      '    if (issueFace) return issueFace;\n',
      '    issueFace = null;\n');
    ok(mutated !== appSrc, 'NB-14 harness: hop-recheck mutation applied');
    const hopHold = deferred();
    const h = makeDonor(mutated, { byedpiHop: true, hopHold });
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.CTRLS.singbox.running = true;
    hopHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.v2ray && h.D.spawnCalls === 1 &&
       face.borrowed === false,
      'NB-14 (ADV9-3 MUTATION) hop recheck removed: Xray spawns beside live sing-box — proving NB-5 bites');
  }

  /* NB-15 MUTATION: active-refuse removed (running-only
   * recheck) — the NB-7 shape JOINS the user's flight
   * and stamps borrowed=false over their session. */
  {
    const mutated = appSrc.replace(
      '      if ([CTRLS.v2ray, sb].some(v2rayFaceActive) ||\n' +
      "          isInFlightWord(engineState.get('v2ray'))) {\n" +
      '        clearV2rayAttemptProfile(donorStampToken);\n' +
      "        throw new Error('V2Ray is still connecting — the Mozilla bootstrap donor cannot start a second core beside it.');\n" +
      '      }\n' +
      '      return null;\n' +
      '    };\n',
      '      return null;\n' +
      '    };\n');
    ok(mutated !== appSrc, 'NB-15 harness: active-refuse mutation applied');
    const hopHold = deferred();
    const h = makeDonor(mutated, { byedpiHop: true, hopHold });
    const userSession = { engine: 'v2ray', profileId: 'user-xray' };
    h.setTraffic(userSession);
    const p = h.startV2rayDonorFace();
    await sleep(30);
    const userFlight = deferred();
    h.CTRLS.v2ray._connectFlight = userFlight.promise;
    h.CTRLS.v2ray._unsettledOps.add(
      { kind: 'connect', settledPromise: userFlight.promise });
    hopHold.resolve();
    await sleep(30);
    h.CTRLS.v2ray.running = true; // user's session lands
    userFlight.resolve();
    const face = await p;
    ok(face === h.CTRLS.v2ray && h.D.joinCalls === 1 &&
       h.D.spawnCalls === 0 && face.borrowed === false &&
       h.getTraffic() !== userSession,
      'NB-15 (ADV9-3 MUTATION) active-refuse removed: donor joins user flight, stamps owned — proving NB-7 bites');
  }

  /* NB-16 MUTATION: borrow stamp removed — the NB-2
   * shape returns the user's face unmarked, so the
   * handoff would own and stop it. */
  {
    const mutated = appSrc.replace(
      '      if (live) { clearV2rayAttemptProfile(donorStampToken); live.borrowed = true; return live; }\n' +
      '      if ([CTRLS.v2ray, sb].some(v2rayFaceActive) ||\n' +
      "          isInFlightWord(engineState.get('v2ray'))) {\n" +
      '        clearV2rayAttemptProfile(donorStampToken);\n' +
      "        throw new Error('V2Ray is still connecting — the Mozilla bootstrap donor cannot start a second core beside it.');\n" +
      '      }\n' +
      '      return null;\n' +
      '    };\n',
      '      if (live) { return live; }\n' +
      '      if ([CTRLS.v2ray, sb].some(v2rayFaceActive) ||\n' +
      "          isInFlightWord(engineState.get('v2ray'))) {\n" +
      "        throw new Error('V2Ray is still connecting — the Mozilla bootstrap donor cannot start a second core beside it.');\n" +
      '      }\n' +
      '      return null;\n' +
      '    };\n');
    ok(mutated !== appSrc, 'NB-16 harness: borrow-stamp mutation applied');
    const lanHold = deferred();
    const h = makeDonor(mutated, { lanSharing: true, lanHold });
    h.CTRLS.v2ray.borrowed = false;
    const p = h.startV2rayDonorFace();
    await sleep(30);
    h.CTRLS.v2ray.running = true;
    lanHold.resolve();
    const face = await p;
    ok(face === h.CTRLS.v2ray && face.borrowed !== true,
      'NB-16 (ADV9-3 MUTATION) borrow stamp removed: user face returned owned — proving NB-2 bites');
  }

  console.log('\n' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
