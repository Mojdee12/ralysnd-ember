'use strict';
/* BUILD 2067 fix round QA — adversarial round-12
 * ADV12-1 (Medium) + ADV12-2/3 (Low).
 *
 * ADV12-1: Home derived from the SELECTED engine, not the
 * live session — connect V2Ray, pick Mozilla, return Home:
 * EXIT "— · No tunnel", route Connect/Mozilla, hero "no
 * traffic is routed" while the rail painted CONNECTED ·
 * V2Ray. Fix: homeWordEngine() = live Connected engine
 * (the rail derivation, shared liveWordEngine) else an
 * in-flight attempt engine else the selected engine;
 * engineOf('home'), tab-page chrome and the route-button
 * click all derive from it. Engine pages keep their own
 * engine; selected-labelled surfaces (Selected-config
 * card, disconnected footer) keep the selection.
 *
 * ADV12-2: the donor attempt stamp leaked on pre-start
 * throws (sing-box config build, startWithConfig reject,
 * custom-plan throw, ByeDPI hop-start throw, Xray start
 * reject) — no word transition ever cleared it. Fix:
 * token-guarded clear in a catch around the whole
 * post-stamp donor body; every donor exit clears.
 *
 * ADV12-3: a boot-adopted session with no stampable
 * identity (no/dangling/legacy/non-face selection)
 * stamped nothing and re-derived from the mutable
 * selection on every paint. Fix: explicit unknown marker
 * at adoption; engine-only paint, later select cannot
 * rename; unknown yields to a later trafficSession.
 *
 * Method: REAL chunks verbatim from app.js under stub
 * DOM/store/controllers. Mutations resurrect each bug.
 * Run: node electron/tools/build2067-qa-stub-test.cjs */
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
const liveSessChunk = sliceOf(appSrc, 'function liveProfileSession',
  '/* BUILD 2067 fix ADV9-1');
const adoptChunk = sliceOf(appSrc,
  "    if (eng === 'v2ray') {\n      if (isConnectedWord(word)) {",
  '    refreshRailStates(); refreshConnectBar();');
const donorChunk = sliceOf(appSrc,
  'async function startV2rayDonorFace', '/* The donor stop');
/* SB re-pin (ADV14-3): donor spawn marks/clears the
 * scaffolding identity token — extract its decl+clear. */
const scaffoldChunk = sliceOf(appSrc,
  'let v2rayDonorScaffolding', 'function homeWordEngine()');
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
    mapCard: fakeEl(), readout: fakeEl() };
  const el = (id) => W.els[id] || (W.els[id] = fakeEl());
  const cap = fakeEl();
  cap.closest = () => W.mapCard;
  W.els['map-cap'] = cap;
  const words = opts.words || {};
  const ctx = vm.createContext({
    console,
    store: {
      profiles: opts.profiles || [X1, S1],
      selectedProfileId: 'selectedId' in opts ? opts.selectedId : 's1',
      selectedEngine: opts.selectedEngine || 'v2ray',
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
    mozillaConnectFlight: null, // RB re-pin (ADV13-2 bootstrap predicate)
    apiPost: async () => ({}),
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
    '\n' + barChunk + '\n' + connectChunk + '\n' + homeChunk +
    '\n' + liveSessChunk +
    '\nfunction __adopt(eng, word) {\n' +
    (opts.adoptChunk || adoptChunk) + '\n}' +
    '\nthis.__engineOf = engineOf;' +
    '\nthis.__homeWord = homeWordEngine;' +
    '\nthis.__liveWord = liveWordEngine;' +
    '\nthis.__refresh = refreshConnectBar;' +
    '\nthis.__rail = refreshRailStates;' +
    '\nthis.__connFor = connectedProfileFor;' +
    '\nthis.__liveSess = liveProfileSession;' +
    '\nthis.__adopt = __adopt;',
    ctx);
  W.ctx = ctx;
  return W;
}

function makeDonorWorld(opts) {
  opts = opts || {};
  const calls = [];
  const face = (name) => ({
    running: false, borrowed: undefined, cfg: { socksPort: 10808 },
    start: async () => { calls.push(name + '.start');
      if (opts.startThrows) throw new Error('xray start rejected'); },
    startWithConfig: async () => { calls.push(name + '.startWithConfig');
      if (opts.onStartWithConfig) opts.onStartWithConfig();
      if (opts.startWithConfigThrows) {
        throw new Error('singbox start rejected');
      } },
  });
  const ctx = vm.createContext({
    console,
    store: {
      profiles: [opts.profile],
      selectedProfileId: opts.profile.id,
      selectedEngine: 'mozilla', settings: {},
    },
    trafficSession: null,
    engineState: { get: () => 'Idle' },
    isConnectedWord: () => false,
    isInFlightWord: () => false,
    v2rayFaceActive: () => false,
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
      isCustomProfile: () => !!opts.custom,
      buildSingboxConfig: () => { calls.push('buildSingboxConfig');
        if (opts.sbConfigThrows) throw new Error('sb config build failed');
        return {}; },
      buildXrayConfig: () => ({}),
    },
    singboxConnectOpts: () => ({}),
    xrayConnectOpts: () => ({ metricsPort: 0 }),
    perAppOpts: () => ({}),
    v2rayProofOpts: () => ({}),
    newClashSecret: () => 'secret',
    customConnectPlan: () => { calls.push('customConnectPlan');
      if (opts.customPlanThrows) throw new Error('custom plan failed');
      return { config: {} }; },
    BYEDPI: {
      socksPort: 1090,
      startForHop: async () => { calls.push('byedpi.start');
        if (opts.hopThrows) throw new Error('hop start failed'); },
      stopForHop: async () => { calls.push('byedpi.stop'); },
    },
    noteCustomConnected: () => {},
    noteMetricsPortConnected: () => {},
  });
  vm.runInContext(
    helpersChunk + '\n' + selChunk + '\n' + declChunk + '\n' +
    scaffoldChunk + '\n' + (opts.donorChunk || donorChunk) +
    '\nthis.__donor = startV2rayDonorFace;' +
    '\nthis.__stamp = () => v2rayAttemptProfile;' +
    '\nthis.__setStamp = (s) => { v2rayAttemptProfile = s; };' +
    '\nthis.__traffic = () => trafficSession;',
    ctx);
  return { ctx, calls };
}
const settle = async (p) => {
  try { return { ok: true, value: await p }; }
  catch (e) { return { ok: false, error: e }; }
};

(async () => {
  /* ---- QA-0 source locks ---- */
  ok(appSrc.includes("if (screen === 'home' || screen === 'home-connected') return homeWordEngine();") &&
     appSrc.includes('const liveEng = prepareYield || liveWordEngine();') &&
     appSrc.includes('const sel = homeWordEngine();') &&
     appSrc.includes('toggleConnect(engineOf(currentScreen) || homeWordEngine())'),
    'QA-0a Home/tab chrome/route click/rail share live derivation');
  ok(appSrc.includes('const p = selectedProfileFor(selectedWordEngine());') &&
     appSrc.includes('const selEng = selectedWordEngine();') &&
     appSrc.includes("subscribePush('app.shortcutToggle', () => { toggleConnect(selectedWordEngine()); });"),
    'QA-0b selected-labelled surfaces keep selection (footer/card/shortcut)');
  ok(appSrc.includes('clearV2rayAttemptProfile(donorStampToken); // ADV12-2') &&
     appSrc.includes('{ profileId: null, token: {}, unknown: true }'),
    'QA-0c donor catch clear + adopted unknown marker present');

  /* ---- QA-1 exact ADV12-1: V2Ray live, Mozilla picked ---- */
  {
    const W = makeWorld({
      words: { v2ray: 'Connected' }, selectedEngine: 'mozilla',
      selectedId: 's1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    W.ctx.__refresh(); W.ctx.__rail();
    ok(W.ctx.__engineOf('home') === 'v2ray' &&
       W.heroWord.textContent === 'Connected' &&
       /Tunnel proven live/.test(W.heroSub.textContent) &&
       /Xray One/.test(W.els['cs-exit'].textContent) &&
       /203\.0\.113\.9/.test(W.els['cs-exit'].textContent) &&
       W.els['route-exit'].textContent === 'Xray One' &&
       /Xray One/.test(W.els['map-cap'].innerHTML) &&
       W.mapCard.classList.contains('lit'),
      'QA-1 (ADV12-1) Home hero/EXIT/map name live V2Ray session, not No tunnel',
      W.els['cs-exit'].textContent);
    ok(W.els['route-connect-word'].textContent === 'Disconnect' &&
       W.els['route-connect-sub'].textContent === 'V2Ray · Xray One' &&
       W.els['route-connect'].classList.contains('lit') &&
       /Traffic proven/.test(W.els['home-pill'].innerHTML) &&
       W.els['home-status-panel'].classList.contains('lit') &&
       W.els['rail-status-word'].textContent === 'CONNECTED' &&
       /^V2Ray · Xray One/.test(W.els['rail-status-sub'].textContent),
      'QA-1b route/pill/panel Disconnect-live, coherent with rail');
    ok(W.els['home-proof'].style.display === '' &&
       /V2Ray/.test(W.els['home-proof-engine'].textContent) &&
       /Xray One/.test(W.els['home-proof-engine'].textContent) &&
       W.els['home-up'].textContent === '1000 B' &&
       W.els['home-lat'].textContent === '111 ms' &&
       W.els['home-selected'].style.display === 'none' &&
       W.els['home-fastest-wrap'].style.display === 'none' &&
       W.els['home-switch-server'].style.display === '' &&
       W.els['home-sel-engine'].textContent === 'Mozilla',
      'QA-1c proof/session/fastest-hide/switch follow live; selected pill stays Mozilla');
  }

  /* ---- QA-2 reverse + Lantern live, other engine picked ---- */
  {
    const W = makeWorld({
      words: { mozilla: 'Connected' }, selectedEngine: 'v2ray',
      selectedId: 's1' });
    W.ctx.__refresh();
    ok(W.heroWord.textContent === 'Connected' &&
       W.els['cs-exit'].textContent === 'Mozilla · — · —' &&
       W.els['route-connect-word'].textContent === 'Disconnect' &&
       W.els['route-connect-sub'].textContent === 'Mozilla' &&
       W.els['home-proof-engine'].textContent === 'Mozilla' &&
       W.els['home-up'].textContent === '—' &&
       W.els['home-sel-engine'].textContent === 'V2Ray' &&
       W.els['home-sel-name'].textContent === 'Sing Two',
      'QA-2 Mozilla live + V2Ray picked: Home Mozilla engine-only, card stays selected');
    const L = makeWorld({
      words: { lantern: 'Connected' }, selectedEngine: 'mozilla',
      selectedId: 's1' });
    L.ctx.__refresh();
    ok(L.heroWord.textContent === 'Connected' &&
       L.els['route-exit'].textContent === 'Lantern' &&
       L.els['route-connect-word'].textContent === 'Disconnect' &&
       L.els['route-connect-sub'].textContent === '',
      'QA-2b Lantern live + Mozilla picked: Home Lantern, sub stays empty (sample)');
  }

  /* ---- QA-3 in-flight audit ---- */
  {
    const W = makeWorld({
      words: { v2ray: 'Connecting' }, selectedEngine: 'mozilla',
      selectedId: 's1', stamp: { profileId: 's1', token: {} } });
    W.ctx.__refresh();
    ok(W.ctx.__engineOf('home') === 'v2ray' &&
       W.heroWord.textContent === 'Connecting' &&
       W.heroSub.textContent === 'Connecting… V2Ray' &&
       W.els['connect-status'].textContent === 'Connecting… V2Ray' &&
       W.els['route-connect-word'].textContent === 'Connecting…' &&
       W.els['route-connect-sub'].textContent === 'V2Ray · Sing Two' &&
       /Connecting/.test(W.els['home-pill'].innerHTML) &&
       W.els['cs-exit'].textContent === '— · No tunnel' &&
       !W.mapCard.classList.contains('lit') &&
       W.els['home-proof'].style.display === 'none' &&
       W.els['home-selected'].style.display === '',
      'QA-3 V2Ray Connecting + Mozilla picked: Home Connecting V2Ray, EXIT honestly unproven');
    const S = makeWorld({
      words: { v2ray: 'Stopping' }, selectedEngine: 'mozilla',
      selectedId: 's1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    S.ctx.__refresh();
    ok(S.heroWord.textContent === 'Stopping' &&
       S.heroSub.textContent === 'Stopping… V2Ray' &&
       S.els['route-connect-sub'].textContent === 'V2Ray · Xray One',
      'QA-3b V2Ray Stopping + Mozilla picked: Home names stopping session');
    const C = makeWorld({
      words: { v2ray: 'Connected', mozilla: 'Connecting' },
      selectedEngine: 'mozilla', selectedId: 's1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    C.ctx.__refresh();
    ok(C.heroWord.textContent === 'Connected' &&
       C.els['route-connect-sub'].textContent === 'V2Ray · Xray One',
      'QA-3c Connected beats other-engine Connecting (switch/donor transient)');
    const T = makeWorld({
      words: { mozilla: 'Connecting', lantern: 'Connecting' },
      selectedEngine: 'v2ray', selectedId: 's1' });
    ok(T.ctx.__homeWord() === 'mozilla',
      'QA-3d two in-flight: deterministic ENGINES-order derivation');
    const B = makeWorld({
      words: { v2ray: 'Connecting', mozilla: 'Connecting' },
      selectedEngine: 'mozilla', selectedId: 's1',
      stamp: { profileId: 's1', token: {} } });
    B.ctx.__refresh();
    ok(B.ctx.__homeWord() === 'mozilla' &&
       B.heroSub.textContent === 'Connecting… Mozilla' &&
       B.els['route-connect-sub'].textContent === 'Mozilla',
      'QA-3e donor bootstrap: selected Mozilla attempt named, not donor face');
    const D = makeWorld({
      words: { v2ray: 'Connected', mozilla: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 's1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    D.ctx.__refresh(); D.ctx.__rail();
    ok(D.ctx.__liveWord() === 'mozilla' &&
       D.els['route-connect-sub'].textContent === 'Mozilla' &&
       /^Mozilla · —/.test(D.els['rail-status-sub'].textContent),
      'QA-3f both Connected (donor transient): selected live engine named rail+Home');
  }

  /* ---- QA-4 genuine NEGs: pre-connect / Failed / engine page ---- */
  {
    const W = makeWorld({
      words: {}, selectedEngine: 'mozilla', selectedId: 's1' });
    W.ctx.__refresh();
    ok(W.heroWord.textContent === 'Disconnected' &&
       /No traffic is routed/.test(W.heroSub.textContent) &&
       W.els['route-connect-word'].textContent === 'Connect' &&
       W.els['route-connect-sub'].textContent === 'Mozilla' &&
       W.els['cs-exit'].textContent === '— · No tunnel' &&
       /No tunnel/.test(W.els['home-pill'].innerHTML) &&
       W.els['home-proof'].style.display === 'none' &&
       W.els['home-selected'].style.display === '' &&
       W.els['home-sel-engine'].textContent === 'Mozilla',
      'QA-4 pre-connect NEG: selected Mozilla paints exact, nothing live invented');
    const V = makeWorld({
      words: {}, selectedEngine: 'v2ray', selectedId: 's1' });
    V.ctx.__refresh();
    ok(V.els['route-connect-sub'].textContent === 'V2Ray · Sing Two' &&
       /Sing Two/.test(V.els['map-cap'].innerHTML) &&
       /not lit/.test(V.els['map-cap'].innerHTML) &&
       V.els['home-up'].textContent === '3000 B',
      'QA-4b pre-connect V2Ray NEG: selected config/counters exact');
    const F = makeWorld({
      words: { mozilla: 'Failed' }, selectedEngine: 'mozilla',
      selectedId: 's1' });
    F.ctx.__refresh();
    ok(F.heroWord.textContent === 'Failed' &&
       F.els['route-connect-word'].textContent === 'Connect',
      'QA-4c Failed selected engine still derives Home pre-connect');
    const E = makeWorld({
      words: { v2ray: 'Connected' }, selectedEngine: 'mozilla',
      selectedId: 's1', screen: 'mozilla',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    E.ctx.__refresh(); E.ctx.__rail();
    ok(E.ctx.__engineOf('mozilla') === 'mozilla' &&
       E.els['route-connect-word'].textContent === 'Connect' &&
       E.els['route-connect-sub'].textContent === 'Mozilla' &&
       E.els['rail-status-word'].textContent === 'CONNECTED',
      'QA-4d engine page keeps own Connect while rail stays CONNECTED');
    const Tab = makeWorld({
      words: { v2ray: 'Connected' }, selectedEngine: 'mozilla',
      selectedId: 's1', screen: 'servers',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    Tab.ctx.__refresh();
    ok(Tab.els['route-connect-word'].textContent === 'Disconnect' &&
       Tab.els['route-exit'].textContent === 'Xray One',
      'QA-4e tab-page chrome derives live engine like Home');
  }

  /* ---- QA-5 ADV12-2 donor stamp exits ---- */
  {
    const shapes = [
      ['singbox config-build throw',
        { profile: S1, sbConfigThrows: true }, /sb config build/],
      ['singbox startWithConfig reject',
        { profile: S1, startWithConfigThrows: true }, /singbox start/],
      ['custom-plan throw',
        { profile: { ...X1, protocol: 'custom' }, custom: true,
          customPlanThrows: true }, /custom plan/],
      ['ByeDPI hop-start throw',
        { profile: X1, byedpiHop: true, hopThrows: true }, /hop start/],
      ['Xray start reject',
        { profile: X1, startThrows: true }, /xray start/],
      ['protocol refuse',
        { profile: { ...X1, protocol: 'hysteria2' } }, /cannot run/],
    ];
    for (const [name, opts, re] of shapes) {
      const D = makeDonorWorld(opts);
      const r = await settle(D.ctx.__donor());
      ok(!r.ok && re.test(r.error.message) &&
         D.ctx.__stamp() === null && D.ctx.__traffic() === null,
        'QA-5 donor ' + name + ': rejects, stamp cleared, no session',
        r.ok ? 'resolved' : r.error.message);
    }
    const okX = makeDonorWorld({ profile: X1 });
    const rx = await settle(okX.ctx.__donor());
    ok(rx.ok && rx.value === okX.ctx.CTRLS.v2ray &&
       rx.value.borrowed === false && okX.ctx.__stamp() === null &&
       okX.ctx.__traffic().profileId === 'x1',
      'QA-5b donor Xray success NEG: owned face, session set, stamp cleared');
    const okS = makeDonorWorld({ profile: S1 });
    const rs = await settle(okS.ctx.__donor());
    ok(rs.ok && rs.value === okS.ctx.CTRLS.singbox &&
       rs.value.borrowed === false && okS.ctx.__stamp() === null &&
       okS.ctx.__traffic().profileId === 's1',
      'QA-5c donor sing-box success NEG exact');
    const borrow = makeDonorWorld({ profile: X1, lanSharing: true,
      onSecretsGet: (ctx) => { ctx.CTRLS.v2ray.running = true; } });
    const rb = await settle(borrow.ctx.__donor());
    ok(rb.ok && rb.value.borrowed === true &&
       borrow.ctx.__stamp() === null &&
       borrow.ctx.__traffic() === null &&
       !borrow.calls.includes('v2ray.start'),
      'QA-5d donor borrow at issue: live face untouched, stamp cleared');
    let newer = null;
    const race = makeDonorWorld({ profile: S1,
      startWithConfigThrows: true,
      onStartWithConfig: () => {
        newer = { profileId: 'x1', token: {} };
        race.ctx.__setStamp(newer);
      } });
    const rr = await settle(race.ctx.__donor());
    ok(!rr.ok && race.ctx.__stamp() === newer,
      'QA-5e token guard: newer attempt stamp survives donor failure');
  }

  /* ---- QA-6 ADV12-3 adopted unknown identity ---- */
  {
    const legacy = { id: 'l1', name: 'Legacy One', protocol: 'vless',
      address: 'de.example.net', port: 443 };
    const moz = { id: 'm1', name: 'Moz Prof', protocol: 'vless',
      engine: 'mozilla', address: 'de.example.net', port: 443 };
    const shapes = [
      ['dangling selection', { selectedId: 'gone' }],
      ['no selection', { selectedId: null }],
      ['legacy no-engine selection',
        { profiles: [X1, S1, legacy], selectedId: 'l1' }],
      ['non-face selection',
        { profiles: [X1, S1, moz], selectedId: 'm1' }],
    ];
    for (const [name, opts] of shapes) {
      const W = makeWorld({ words: { v2ray: 'Connected' }, ...opts });
      W.ctx.__adopt('v2ray', 'Connected');
      const stamp = W.ctx.v2rayAttemptProfile;
      W.ctx.store.selectedProfileId = 's1'; // later select B
      ok(stamp && stamp.unknown === true &&
         stamp.profileId === null &&
         W.ctx.__connFor('v2ray') === null &&
         W.ctx.__liveSess(S1) === null,
        'QA-6 adopted ' + name + ': unknown marker, later select cannot rename');
    }
    const W = makeWorld({ words: { v2ray: 'Connected' },
      selectedId: 'gone' });
    W.ctx.__adopt('v2ray', 'Connected');
    W.ctx.store.selectedProfileId = 's1';
    W.ctx.__refresh();
    ok(W.els['cs-exit'].textContent.startsWith('V2Ray · ') &&
       !/Sing Two/.test(W.els['cs-exit'].textContent) &&
       W.els['route-connect-sub'].textContent === 'V2Ray',
      'QA-6b adopted unknown EXIT/route engine-only after reselect',
      W.els['cs-exit'].textContent);
    W.ctx.trafficSession = { engine: 'v2ray', profileId: 'x1' };
    ok(W.ctx.__connFor('v2ray').id === 'x1',
      'QA-6c unknown marker yields to later trafficSession identity');
    const A = makeWorld({ words: { v2ray: 'Connected' },
      selectedId: 'x1' });
    A.ctx.__adopt('v2ray', 'Connected');
    A.ctx.store.selectedProfileId = 's1';
    ok(A.ctx.v2rayAttemptProfile.profileId === 'x1' &&
       A.ctx.__connFor('v2ray').id === 'x1',
      'QA-6d stampable adopted identity still stamped exact (genuine)');
    const P = makeWorld({ words: { v2ray: 'Connected' },
      selectedId: 'gone',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    P.ctx.__adopt('v2ray', 'Connected');
    ok(P.ctx.v2rayAttemptProfile === null &&
       P.ctx.__connFor('v2ray').id === 'x1',
      'QA-6e trafficSession present: no marker stamped over it');
    const K = makeWorld({ words: { v2ray: 'Connected' },
      selectedId: 'gone',
      stamp: { profileId: 'x1', token: {} } });
    K.ctx.__adopt('v2ray', 'Connected');
    ok(K.ctx.v2rayAttemptProfile.profileId === 'x1',
      'QA-6f standing attempt stamp not overwritten by adoption');
  }

  /* ---- QA-7 mutations ---- */
  {
    const mutHome = engineOfChunk.replace(
      "if (screen === 'home' || screen === 'home-connected') return homeWordEngine();",
      "if (screen === 'home' || screen === 'home-connected') return selectedWordEngine();");
    ok(mutHome !== engineOfChunk, 'QA-7a mutation applied (selected Home)');
    const W = makeWorld({ engineOfChunk: mutHome,
      words: { v2ray: 'Connected' }, selectedEngine: 'mozilla',
      selectedId: 's1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    W.ctx.__refresh();
    ok(W.heroWord.textContent === 'Disconnected' &&
       W.els['cs-exit'].textContent === '— · No tunnel' &&
       W.els['route-connect-word'].textContent === 'Connect',
      'QA-7 (MUTATION) false No-tunnel Home resurrects — QA-1 bites');

    const mutFlight = engineOfChunk.replace(
      '  return ENGINES.find(e => isInFlightWord(engineState.get(e))) || sel;',
      '  return sel;');
    ok(mutFlight !== engineOfChunk,
      'QA-7b mutation applied (no in-flight derivation)');
    const F = makeWorld({ engineOfChunk: mutFlight,
      words: { v2ray: 'Connecting' }, selectedEngine: 'mozilla',
      selectedId: 's1', stamp: { profileId: 's1', token: {} } });
    F.ctx.__refresh();
    ok(F.heroWord.textContent === 'Disconnected' &&
       F.els['route-connect-sub'].textContent === 'Mozilla',
      'QA-7c (MUTATION) in-flight false-disconnected resurrects — QA-3 bites');

    const mutDonor = donorChunk.replace(
      '    clearV2rayAttemptProfile(donorStampToken); // ADV12-2: no donor exit leaks the stamp\n',
      '');
    ok(mutDonor !== donorChunk, 'QA-7d mutation applied (donor catch clear removed)');
    const D = makeDonorWorld({ profile: S1, sbConfigThrows: true,
      donorChunk: mutDonor });
    const r = await settle(D.ctx.__donor());
    ok(!r.ok && D.ctx.__stamp() !== null &&
       D.ctx.__stamp().profileId === 's1',
      'QA-7e (MUTATION) donor stamp leaks again — QA-5 bites');

    const mutAdopt = adoptChunk.replace(
      ': { profileId: null, token: {}, unknown: true };', ': null;');
    ok(mutAdopt !== adoptChunk,
      'QA-7f mutation applied (no unknown marker)');
    const A = makeWorld({ adoptChunk: mutAdopt,
      words: { v2ray: 'Connected' }, selectedId: 'gone' });
    A.ctx.__adopt('v2ray', 'Connected');
    A.ctx.store.selectedProfileId = 's1';
    ok(A.ctx.__connFor('v2ray').id === 's1' &&
       !!A.ctx.__liveSess(S1),
      'QA-7g (MUTATION) later select renames adopted session — QA-6 bites');
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
