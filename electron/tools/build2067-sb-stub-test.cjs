'use strict';
/* BUILD 2067 fix round SB — adversarial round-14
 * ADV14-3 (Low, opt-in donor).
 *
 * Bootstrap identity by absence: donorScaffolding was
 * inferred from the V2Ray word at Mozilla connect
 * entry. (i) Donor off/relay + manual/auto V2Ray
 * connect during the Mozilla flight was mislabelled
 * donor (rail sub, adoption refusal, Home click
 * cancelling Mozilla instead of disconnecting
 * V2Ray). (ii) Prepare-now / manual ping gate ran
 * the donor with Mozilla Idle and no connect flight
 * — Home/rail named the donor, route Disconnect
 * killed the scaffolding mid-prepare, adoption stole
 * selectedEngine.
 *
 * Fix: identity token v2rayDonorScaffolding marked
 * at donor spawn issue in startV2rayDonorFace (both
 * faces, after the final borrow/refuse recheck,
 * never borrowed), cleared token-guarded on spawn
 * failure, in stopV2rayDonorFace's finally
 * (face-identity guarded), and in the boot word
 * listener when the v2ray word leaves
 * Connected+in-flight. mozillaBootstrapAttempt()
 * keys on the token (Mozilla/v2ray Failed ends the
 * window); Home/rail/route paint by the Mozilla
 * word — Connecting/Stopping attempt, Idle PREPARING
 * prepare window, Connected session with donor
 * secondary. Manual/auto V2Ray with no token keeps
 * the live tier + adoption exact.
 *
 * Method: REAL chunks verbatim from app.js under
 * stub DOM/store/faces. Mutations resurrect each
 * harm. Run: node electron/tools/build2067-sb-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const appSrc = fs.readFileSync(
  path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const ps1Src = fs.readFileSync(
  path.join(__dirname, '..', '..', 'scripts',
    'build-windows.ps1'), 'utf8');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name +
    (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sliceOf = (src, from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('slice not found: ' + from);
  return src.slice(a, b);
};

const helpersChunk = sliceOf(appSrc, 'const ENGINES =',
  'let templates');
const engineOfChunk = sliceOf(appSrc, 'function engineOf',
  'function esc');
const selChunk = sliceOf(appSrc, 'function selectedProfile()',
  'function selectedProfileFromPicker') +
  sliceOf(appSrc, 'function selectedProfileFor',
    'async function addProfiles');
const footerChunk = sliceOf(appSrc, 'function disconnectedFooter',
  'function refreshRailStates');
const railChunk = sliceOf(appSrc, 'function refreshRailStates',
  '/* ---------- honest page painting');
const barChunk = sliceOf(appSrc, 'function paintBarCells',
  'const ROUTING_LABELS');
const connectChunk = sliceOf(appSrc, 'function paintConnectStatus',
  'function wireRail()');
const homeChunk = sliceOf(appSrc, 'function paintHome()',
  '/* paintGuardianPanel');
const adoptChunk = sliceOf(appSrc,
  '    /* ADV13-2 + ADV14-3: a donor-scaffolding Connected',
  '    // BUILD 2044 (F5 fidelity): the Home corner SESSION clock');
const wordChunk = sliceOf(appSrc,
  "    if (eng === 'v2ray') {\n      if (isConnectedWord(word)) {",
  '    refreshRailStates(); refreshConnectBar();');
const scaffoldChunk = sliceOf(appSrc,
  'let v2rayDonorScaffolding', 'function homeWordEngine()');
const donorChunk = sliceOf(appSrc,
  'let v2rayDonorFaceWaitMs', '/* The donor stop');
const stopChunk = sliceOf(appSrc,
  'async function stopV2rayDonorFace',
  'function wireMozillaDonorHooks');
const declChunk = sliceOf(appSrc,
  'let v2rayAttemptProfile = null;',
  'async function onTrafficDelta');

const X1 = { id: 'x1', name: 'Xray One', protocol: 'vless',
  engine: 'v2ray', address: 'de.example.net', port: 443,
  security: 'tls', ping: 111, upBytes: 1000, downBytes: 2000,
  group: 'G' };
const S1 = { id: 's1', name: 'Sing Two', protocol: 'hysteria2',
  engine: 'singbox', address: 'nl.example.net', port: 8443,
  security: 'tls', ping: 77, upBytes: 3000, downBytes: 4000,
  group: 'G' };
const SCAFFOLD = { face: { running: true } };

function fakeEl() {
  const classes = new Set();
  return { textContent: '', innerHTML: '', className: '',
    style: {}, dataset: {}, children: [], title: '',
    classList: {
      toggle(n, on) { if (on) classes.add(n); else classes.delete(n); },
      add(n) { classes.add(n); },
      remove(n) { classes.delete(n); },
      contains(n) { return classes.has(n); },
    },
    querySelector: () => null,
    closest: () => null,
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.push(c); return c; },
    remove() {},
    setAttribute() {}, removeAttribute() {} };
}

function makeWorld(opts) {
  opts = opts || {};
  const W = { els: {}, heroWord: fakeEl(), heroSub: fakeEl(),
    mapCard: fakeEl(), readout: fakeEl(), storeSets: [],
    protection: [] };
  const el = (id) => W.els[id] || (W.els[id] = fakeEl());
  const cap = fakeEl();
  cap.closest = () => W.mapCard;
  W.els['map-cap'] = cap;
  const words = opts.words || {};
  const ctx = vm.createContext({
    console,
    store: {
      profiles: opts.profiles || [X1, S1],
      selectedProfileId: 'selectedId' in opts ? opts.selectedId : 'x1',
      selectedEngine: opts.selectedEngine || 'mozilla',
      settings: {},
    },
    currentScreen: opts.screen || 'home',
    trafficSession: opts.trafficSession || null,
    v2rayAttemptProfile: opts.stamp || null,
    window: { __emberExitIp: '203.0.113.9' },
    engineState: {
      get: (e) => words[e] || 'Idle',
      anyLive: () => Object.values(words)
        .some((w) => w === 'Connected'),
    },
    isConnectedWord: (w) =>
      String(w || '').trim().toLowerCase() === 'connected',
    isInFlightWord: (w) => ['starting', 'connecting',
      'registering', 'reconnecting', 'stopping']
      .includes(String(w || '').trim().toLowerCase()),
    fmtBytes: (n) => n + ' B',
    esc: (s) => String(s == null ? '' : s),
    liveProfileOf: () => null,
    cityCountryOf: (p) => (p && p.name) || '',
    countryCodeOf: () => 'NL',
    displayNameOf: (p) => p.name,
    profileFlag: () => 'NL',
    secLabel: (s) => s,
    PROTO_LABEL: { vless: 'VLESS', hysteria2: 'Hysteria2' },
    OPTIONAL_FEATURE_KEYS: [],
    settingGet: () => false,
    mozillaAccountState: 'unknown',
    mozillaSigningOut: false,
    apiPost: async (url, body) => {
      W.protection.push(body && body.word); return {};
    },
    storeSet: async (k, v) => { W.storeSets.push([k, v]); },
    proofVerifiedAt: () => null,
    verifiedAgoText: () => '—',
    CTRLS: {
      v2ray: { running: true }, singbox: { running: true },
      mozilla: { running: true }, lantern: { running: true },
    },
    document: {
      getElementById: (id) => el(id),
      querySelector: (sel) => sel === '.mapcard' ? W.mapCard
        : sel === '#app .readout' ? W.readout : null,
      querySelectorAll: (sel) => sel === '.heroword' ? [W.heroWord]
        : sel === '.herosub' ? [W.heroSub] : [],
      createElement: () => fakeEl(),
      body: fakeEl(),
    },
  });
  vm.runInContext(
    helpersChunk + '\n' + (opts.engineOfChunk || engineOfChunk) +
    '\n' + selChunk + '\n' + footerChunk + '\n' + railChunk +
    '\n' + barChunk + '\n' + (opts.connectChunk || connectChunk) +
    '\n' + homeChunk +
    '\nfunction __adoptSelect(eng, word) {\n' +
    (opts.adoptChunk || adoptChunk) + '\n}' +
    '\nfunction __word(eng, word) {\n' + wordChunk + '\n}' +
    '\nthis.__engineOf = engineOf;' +
    '\nthis.__homeWord = homeWordEngine;' +
    '\nthis.__bootstrap = mozillaBootstrapAttempt;' +
    '\nthis.__refresh = refreshConnectBar;' +
    '\nthis.__rail = refreshRailStates;' +
    '\nthis.__adoptSelect = __adoptSelect;' +
    '\nthis.__word = __word;' +
    '\nthis.__scaffold = () => v2rayDonorScaffolding;' +
    '\nthis.__setScaffold = (v) => { v2rayDonorScaffolding = v; };',
    ctx);
  ctx.__setScaffold(opts.scaffold || null);
  W.ctx = ctx;
  return W;
}

function makeDonorWorld(opts) {
  opts = opts || {};
  const calls = [];
  const seen = {};
  const face = (name) => ({
    running: false, borrowed: undefined, cfg: { socksPort: 10808 },
    start: async () => { calls.push(name + '.start');
      seen.atStart = opts.ctxRef && opts.ctxRef.__scaffold();
      if (opts.onStart) opts.onStart();
      if (opts.startThrows) throw new Error('xray start rejected');
      seen.face = opts.ctxRef.CTRLS[name]; },
    startWithConfig: async () => { calls.push(name + '.startWithConfig');
      seen.atStart = opts.ctxRef && opts.ctxRef.__scaffold();
      if (opts.startWithConfigThrows) {
        throw new Error('singbox start rejected');
      } },
    stop: async () => { calls.push(name + '.stop'); },
  });
  const ctx = vm.createContext({
    console, setTimeout, clearTimeout,
    store: {
      profiles: [opts.profile],
      selectedProfileId: opts.profile.id,
      selectedEngine: 'mozilla', settings: {},
    },
    trafficSession: null,
    engineState: { get: () => opts.word || 'Idle' },
    isConnectedWord: (w) => w === 'Connected',
    isInFlightWord: (w) => ['connecting', 'stopping']
      .includes(String(w || '').toLowerCase()),
    v2rayFaceActive: (f) => !!(f && f._active),
    CTRLS: { v2ray: face('v2ray'), singbox: face('singbox') },
    settingGet: (k) => k === 'byedpiHop' ? !!opts.byedpiHop
      : k === 'lanSharing' ? !!opts.lanSharing
      : k === 'tunMode' ? true : undefined,
    secretsGet: async () => {
      if (opts.onSecretsGet) opts.onSecretsGet(ctx);
      return 'lanpass';
    },
    EP: {
      CUSTOM_PROTOCOL: 'custom',
      CUSTOM_OUTBOUND_PROTOCOL: 'custom-outbound',
      isCustomProfile: () => false,
      buildSingboxConfig: () => ({}),
      buildXrayConfig: () => ({}),
    },
    singboxConnectOpts: () => ({}),
    xrayConnectOpts: () => ({ metricsPort: 0 }),
    perAppOpts: () => ({}),
    v2rayProofOpts: () => ({}),
    newClashSecret: () => 'secret',
    customConnectPlan: () => ({ config: {} }),
    BYEDPI: {
      socksPort: 1090,
      startForHop: async () => { calls.push('byedpi.start'); },
      stopForHop: async () => { calls.push('byedpi.stop'); },
    },
    noteCustomConnected: () => {},
    noteMetricsPortConnected: () => {},
    stopV2rayFaces: async () => { calls.push('stopFaces'); },
    endTrafficSession: async () => { calls.push('endSession'); },
  });
  opts.ctxRef = ctx;
  if (opts.liveFace) ctx.CTRLS[opts.liveFace].running = true;
  vm.runInContext(
    helpersChunk + '\n' + selChunk + '\n' + declChunk + '\n' +
    scaffoldChunk + '\n' + (opts.donorChunk || donorChunk) +
    '\n' + (opts.stopChunk || stopChunk) +
    '\nthis.__donor = startV2rayDonorFace;' +
    '\nthis.__stopDonor = stopV2rayDonorFace;' +
    '\nthis.__scaffold = () => v2rayDonorScaffolding;' +
    '\nthis.__setScaffold = (v) => { v2rayDonorScaffolding = v; };' +
    '\nthis.__setWait = (ms) => { v2rayDonorFaceWaitMs = ms; };',
    ctx);
  return { ctx, calls, seen };
}
const settle = async (p) => {
  try { return { ok: true, value: await p }; }
  catch (e) { return { ok: false, error: e }; }
};

(async () => {
  /* ---- SB-0 source locks ---- */
  ok(!appSrc.includes('donorScaffolding: !(') &&
     !appSrc.includes('v2rayWordAtEntry') &&
     appSrc.includes('let v2rayDonorScaffolding = null;') &&
     (appSrc.match(/v2rayDonorScaffolding = donorScaffoldToken;/g) || [])
       .length === 2,
    'SB-0a no entry inference; spawn mark on both faces');
  ok(appSrc.includes(
       'clearV2rayDonorScaffolding(donorScaffoldToken); // ADV14-3') &&
     appSrc.includes('clearV2rayDonorScaffolding(scaffoldToken);') &&
     appSrc.includes('clearV2rayDonorScaffolding();'),
    'SB-0b token clears: spawn failure + donor stop + word end');
  ok(ps1Src.includes("'build2067-sb-stub-test.cjs'"),
    'SB-0c suite registered in ps1 locks');

  /* ---- SB-1 exact (i): manual/auto V2Ray during
   * Mozilla flight, donor off — no token ---- */
  {
    const W = makeWorld({
      words: { mozilla: 'Connecting', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    W.ctx.__refresh(); W.ctx.__rail();
    ok(W.ctx.__bootstrap() === false &&
       W.ctx.__homeWord() === 'v2ray' &&
       W.heroWord.textContent === 'Connected' &&
       W.els['route-connect-word'].textContent === 'Disconnect' &&
       W.els['route-connect-sub'].textContent === 'V2Ray · Xray One' &&
       W.els['rail-status-word'].textContent === 'CONNECTED' &&
       /^V2Ray · Xray One/.test(W.els['rail-status-sub'].textContent) &&
       !/bootstrap donor/.test(W.els['rail-status-sub'].textContent),
      'SB-1 (ADV14-3i) manual V2Ray in Mozilla flight: live tier exact, no donor label');
    W.ctx.__adoptSelect('v2ray', 'Connected');
    ok(W.ctx.store.selectedEngine === 'v2ray' &&
       W.storeSets.length === 1,
      'SB-1b manual/auto V2Ray Connected adopts selectedEngine');
  }

  /* ---- SB-2 exact (ii): Prepare-now donor window,
   * Mozilla Idle, token standing ---- */
  {
    const W = makeWorld({
      words: { mozilla: 'Idle', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    W.ctx.__refresh(); W.ctx.__rail();
    ok(W.ctx.__bootstrap() === true &&
       W.ctx.__homeWord() === 'mozilla' &&
       W.ctx.__engineOf('home') === 'mozilla' &&
       W.heroWord.textContent === 'Preparing' &&
       /Preparing Guardian pass via V2Ray bootstrap donor/
         .test(W.heroSub.textContent) &&
       W.els['route-connect-word'].textContent === 'Preparing…' &&
       W.els['route-connect-sub'].textContent === 'Mozilla' &&
       /Preparing/.test(W.els['home-pill'].innerHTML) &&
       !/No tunnel/.test(W.els['home-pill'].innerHTML),
      'SB-2 (ADV14-3ii) Prepare-now: Home names Mozilla Preparing, route cannot kill donor',
      W.heroWord.textContent + '/' +
        W.els['route-connect-word'].textContent);
    ok(W.els['rail-status-word'].textContent === 'PREPARING' &&
       W.els['rail-status-sub'].textContent ===
         'Mozilla · preparing Guardian pass via V2Ray bootstrap donor' &&
       !W.els['rail-status-word'].classList.contains('lit') &&
       W.protection.includes('Protected'),
      'SB-2b rail PREPARING Mozilla, donor secondary; protection reads live donor');
    ok(W.els['home-up'].textContent === '—' &&
       W.els['cs-exit'].textContent === '— · No tunnel' &&
       !/Xray One/.test(W.els['map-cap'].innerHTML),
      'SB-2c counters dash, donor exit/caption not painted as session');
    W.ctx.__adoptSelect('v2ray', 'Connected');
    ok(W.ctx.store.selectedEngine === 'mozilla' &&
       W.storeSets.length === 0,
      'SB-2d Prepare-now donor does not steal selectedEngine');
    const P = makeWorld({
      words: { mozilla: 'Idle', v2ray: 'Connecting' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD });
    P.ctx.__refresh(); P.ctx.__rail();
    ok(P.ctx.__homeWord() === 'mozilla' &&
       P.heroWord.textContent === 'Preparing' &&
       P.els['route-connect-word'].textContent === 'Preparing…' &&
       P.els['rail-status-word'].textContent === 'PREPARING' &&
       !P.protection.includes('Protected'),
      'SB-2e ping-gate donor Connecting: prepare window covered, not yet protected');
    const C = makeWorld({
      words: { mozilla: 'Connected', v2ray: 'Connected' },
      selectedEngine: 'v2ray', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    C.ctx.__refresh(); C.ctx.__rail();
    ok(C.ctx.__homeWord() === 'mozilla' &&
       C.els['rail-status-word'].textContent === 'CONNECTED' &&
       /^Mozilla · connected — Guardian pass preparing/
         .test(C.els['rail-status-sub'].textContent),
      'SB-2f prepare while Mozilla Connected (v2ray picked): Mozilla session named');
    C.ctx.store.selectedEngine = 'lantern';
    C.ctx.__adoptSelect('v2ray', 'Connected');
    ok(C.ctx.store.selectedEngine === 'lantern' &&
       C.storeSets.length === 0,
      'SB-2g prepare-while-connected donor adoption refused');
    const T = makeWorld({
      words: { mozilla: 'Idle', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD, screen: 'servers',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    T.ctx.__refresh();
    ok(T.els['route-connect-word'].textContent === 'Preparing…' &&
       T.els['route-connect-sub'].textContent === 'Mozilla' &&
       T.els['route-exit'].textContent === '— · No tunnel',
      'SB-2h tab chrome derives prepare window like Home');
  }

  /* ---- SB-3 spawn identity: mark at issue, never
   * borrowed, clears on failure/stop/word-end ---- */
  {
    const D = makeDonorWorld({ profile: X1 });
    const r = await settle(D.ctx.__donor());
    ok(r.ok && r.value === D.ctx.CTRLS.v2ray &&
       D.seen.atStart && D.seen.atStart.face === D.ctx.CTRLS.v2ray &&
       D.ctx.__scaffold() === D.seen.atStart &&
       D.ctx.CTRLS.v2ray.borrowed === false,
      'SB-3 xray donor: token marked before start issue, face identity, owned');
    await D.ctx.__stopDonor(D.ctx.CTRLS.v2ray);
    ok(D.ctx.__scaffold() === null &&
       D.calls.includes('v2ray.stop'),
      'SB-3b donor stop retires token');
    const S = makeDonorWorld({ profile: S1 });
    const rs = await settle(S.ctx.__donor());
    ok(rs.ok && rs.value === S.ctx.CTRLS.singbox &&
       S.seen.atStart && S.seen.atStart.face === S.ctx.CTRLS.singbox &&
       S.ctx.CTRLS.singbox.borrowed === false,
      'SB-3c sing-box donor: token marked before startWithConfig issue');
    const B = makeDonorWorld({ profile: X1, liveFace: 'v2ray' });
    const rb = await settle(B.ctx.__donor());
    ok(rb.ok && rb.value === B.ctx.CTRLS.v2ray &&
       B.ctx.CTRLS.v2ray.borrowed === true &&
       B.ctx.__scaffold() === null &&
       !B.calls.includes('v2ray.start'),
      'SB-3d borrowed live face: never marked, never spawned');
    const L = makeDonorWorld({ profile: X1, lanSharing: true,
      onSecretsGet: (ctx) => { ctx.CTRLS.v2ray.running = true; } });
    const rl = await settle(L.ctx.__donor());
    ok(rl.ok && L.ctx.CTRLS.v2ray.borrowed === true &&
       L.ctx.__scaffold() === null &&
       !L.calls.includes('v2ray.start'),
      'SB-3e manual connect in pre-spawn await: recheck borrows, never marked');
    const F = makeDonorWorld({ profile: X1, startThrows: true });
    const rf = await settle(F.ctx.__donor());
    ok(!rf.ok && F.seen.atStart &&
       F.ctx.__scaffold() === null,
      'SB-3f xray spawn failure: token cleared, no leak');
    const G = makeDonorWorld({ profile: S1,
      startWithConfigThrows: true });
    const rg = await settle(G.ctx.__donor());
    ok(!rg.ok && G.seen.atStart &&
       G.ctx.__scaffold() === null,
      'SB-3g sing-box spawn failure: token cleared, no leak');
    const R = makeDonorWorld({ profile: X1, word: 'Connecting' });
    R.ctx.__setWait(10);
    const rr = await settle(R.ctx.__donor());
    ok(!rr.ok && /still connecting/.test(rr.error.message) &&
       R.ctx.__scaffold() === null &&
       !R.calls.includes('v2ray.start'),
      'SB-3h refuse beside user attempt: no spawn, no mark',
      JSON.stringify({ ok: rr.ok, err: rr.error && rr.error.message,
        scaffold: !!R.ctx.__scaffold(), calls: R.calls }));
    const K = makeDonorWorld({ profile: X1 });
    const rk = await settle(K.ctx.__donor());
    const newer = { face: K.ctx.CTRLS.singbox };
    K.ctx.__setScaffold(newer);
    await K.ctx.__stopDonor(K.ctx.CTRLS.v2ray);
    ok(rk.ok && K.ctx.__scaffold() === newer,
      'SB-3i stale stop for old face never clears newer token');
  }
  {
    const W = makeWorld({
      words: { mozilla: 'Idle', v2ray: 'Connected' },
      selectedEngine: 'mozilla', scaffold: SCAFFOLD });
    W.ctx.__word('v2ray', 'Idle');
    ok(W.ctx.__scaffold() === null,
      'SB-3j word end (manual disconnect/cancel) retires token');
    const F = makeWorld({
      words: { mozilla: 'Idle', v2ray: 'Connected' },
      selectedEngine: 'mozilla', scaffold: SCAFFOLD });
    F.ctx.__word('v2ray', 'Failed');
    ok(F.ctx.__scaffold() === null,
      'SB-3k core death (Failed) retires token');
    const S = makeWorld({
      words: { mozilla: 'Idle', v2ray: 'Connected' },
      selectedEngine: 'mozilla', scaffold: SCAFFOLD });
    S.ctx.__word('v2ray', 'Stopping');
    ok(S.ctx.__scaffold() === SCAFFOLD,
      'SB-3l Stopping keeps token through teardown');
  }

  /* ---- SB-4 genuine NEGs ---- */
  {
    const W = makeWorld({
      words: { mozilla: 'Idle', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    W.ctx.__refresh(); W.ctx.__rail();
    ok(W.ctx.__homeWord() === 'v2ray' &&
       W.els['route-connect-word'].textContent === 'Disconnect' &&
       W.els['rail-status-word'].textContent === 'CONNECTED',
      'SB-4 NEG genuine V2Ray beside Idle Mozilla (no token) exact');
    const F = makeWorld({
      words: { mozilla: 'Failed', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    F.ctx.__refresh(); F.ctx.__rail();
    ok(F.ctx.__bootstrap() === false &&
       F.ctx.__homeWord() === 'v2ray' &&
       F.els['route-connect-word'].textContent === 'Disconnect' &&
       F.els['rail-status-word'].textContent === 'CONNECTED',
      'SB-4b NEG Mozilla Failed ends window: leftover donor disconnectable');
    const D = makeWorld({
      words: { mozilla: 'Idle', v2ray: 'Failed' },
      selectedEngine: 'mozilla', scaffold: SCAFFOLD });
    ok(D.ctx.__bootstrap() === false,
      'SB-4c NEG donor Failed word: predicate false');
    const M = makeWorld({
      words: { mozilla: 'Connecting', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    M.ctx.__refresh(); M.ctx.__rail();
    ok(M.ctx.__homeWord() === 'mozilla' &&
       M.heroWord.textContent === 'Connecting' &&
       M.els['rail-status-word'].textContent === 'CONNECTING' &&
       M.els['rail-status-sub'].textContent ===
         'Mozilla · connecting via V2Ray bootstrap donor',
      'SB-4d connect-flight donor window unchanged (ADV13-2 exact)');
  }

  /* ---- SB-5 mutations ---- */
  {
    const mutPred = engineOfChunk.replace(
      '  return !!(v2rayDonorScaffolding &&\n', '  return !!(');
    ok(mutPred !== engineOfChunk,
      'SB-5a mutation applied (token identity removed)');
    const W = makeWorld({ engineOfChunk: mutPred,
      words: { mozilla: 'Connecting', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    W.ctx.__refresh(); W.ctx.__rail();
    ok(W.ctx.__homeWord() === 'mozilla' &&
       /bootstrap donor/.test(W.els['rail-status-sub'].textContent),
      'SB-5 (MUTATION) manual session mislabelled donor again — SB-1 bites');

    const mutMark = donorChunk.replace(
      '    donorScaffoldToken = { face: CTRLS.v2ray };\n' +
      '    v2rayDonorScaffolding = donorScaffoldToken;\n', '');
    ok(mutMark !== donorChunk,
      'SB-5b mutation applied (xray spawn mark removed)');
    const D = makeDonorWorld({ profile: X1, donorChunk: mutMark });
    const rd = await settle(D.ctx.__donor());
    ok(rd.ok && !D.seen.atStart && D.ctx.__scaffold() === null,
      'SB-5c (MUTATION) donor spawn unmarked — SB-3 bites');

    const mutAdopt = adoptChunk.replace(
      "!(eng === 'v2ray' && mozillaBootstrapAttempt())", 'true');
    ok(mutAdopt !== adoptChunk,
      'SB-5d mutation applied (adoption guard removed)');
    const A = makeWorld({ adoptChunk: mutAdopt,
      words: { mozilla: 'Idle', v2ray: 'Connected' },
      selectedEngine: 'mozilla', scaffold: SCAFFOLD });
    A.ctx.__adoptSelect('v2ray', 'Connected');
    ok(A.ctx.store.selectedEngine === 'v2ray' &&
       A.storeSets.length === 1,
      'SB-5e (MUTATION) Prepare-now donor steals selection — SB-2d bites');

    const mutStop = stopChunk.replace(
      '      clearV2rayDonorScaffolding(scaffoldToken);\n', '');
    ok(mutStop !== stopChunk,
      'SB-5f mutation applied (donor-stop token clear removed)');
    const K = makeDonorWorld({ profile: X1, stopChunk: mutStop });
    await settle(K.ctx.__donor());
    await K.ctx.__stopDonor(K.ctx.CTRLS.v2ray);
    ok(K.ctx.__scaffold() !== null,
      'SB-5g (MUTATION) token leaks past donor stop — SB-3b bites');

    const mutPaint = connectChunk.replace(
      "    !inFlight && mozillaBootstrapAttempt();",
      '    !inFlight && false;');
    ok(mutPaint !== connectChunk,
      'SB-5h mutation applied (prepare route paint removed)');
    const P = makeWorld({ connectChunk: mutPaint,
      words: { mozilla: 'Idle', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    P.ctx.__refresh();
    ok(P.els['route-connect-word'].textContent === 'Connect' &&
       /No tunnel/.test(P.els['home-pill'].innerHTML),
      'SB-5i (MUTATION) prepare window false Connect/No-tunnel — SB-2 bites');
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
