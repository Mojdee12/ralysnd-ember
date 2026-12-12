'use strict';
/* BUILD 2067 fix round RB — adversarial round-13
 * ADV13-2/3 (Low).
 *
 * ADV13-2: Mozilla bootstrap donor window — Mozilla
 * Connecting (selected, connect flight standing), donor
 * V2Ray Connecting -> Connected beside it. The Connected
 * tier beat the in-flight attempt and the boot listener
 * adopted selectedEngine='v2ray' on the donor transition,
 * so Home/rail named the donor scaffolding and the route
 * button Disconnect killed it mid-bootstrap instead of
 * cancelling the Mozilla attempt. Fix: the flight captures
 * donorScaffolding at Mozilla connect entry (no user V2Ray
 * session/attempt predating it); while that flight stands
 * with Mozilla in-flight and the donor Connected,
 * mozillaBootstrapAttempt() outranks the live tier in
 * homeWordEngine (Home/tab chrome/route click = Mozilla
 * Connecting…, click cancels Mozilla), the rail paints
 * CONNECTING/STOPPING Mozilla with the donor secondary,
 * and the boot listener does not adopt the donor into
 * selectedEngine. A borrowed/pre-existing user V2Ray
 * session (donorScaffolding false) or no flight keeps the
 * Connected tier exactly (QA-3c).
 *
 * ADV13-3: in-flight Home paint identity — paintBarCells
 * captioned the map from selectedProfileFor (first-profile
 * fallback invents an exit when the selection is
 * deleted/dangling/non-face during a connect) and
 * paintHome's Session counters followed the selected
 * profile whenever not Connected (reselect A during B's
 * connect painted A's counters). Fix: connected OR
 * in-flight derives caption/counters from
 * connectedProfileFor (the attempt stamp); the selection
 * derives only truly pre-connect, and the selected-
 * labelled card keeps the selection either way.
 *
 * SB re-pin (ADV14-3): scaffolding identity is now
 * the spawn token (v2rayDonorScaffolding), not the
 * flight flag; shapes below set the token directly.
 * Method: REAL chunks verbatim from app.js under stub
 * DOM/store. Mutations resurrect each bug.
 * Run: node electron/tools/build2067-rb-stub-test.cjs */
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

const X1 = { id: 'x1', name: 'Xray One', protocol: 'vless',
  engine: 'v2ray', address: 'de.example.net', port: 443,
  security: 'tls', ping: 111, upBytes: 1000, downBytes: 2000,
  group: 'G' };
const S1 = { id: 's1', name: 'Sing Two', protocol: 'hysteria2',
  engine: 'singbox', address: 'nl.example.net', port: 8443,
  security: 'tls', ping: 77, upBytes: 3000, downBytes: 4000,
  group: 'G' };
/* SB re-pin (ADV14-3): scaffolding identity is the
 * spawn token, not a flight flag; no token = the
 * user's own (manual/borrowed) session. */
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
    '\n' + (opts.barChunk || barChunk) + '\n' + connectChunk +
    '\n' + (opts.homeChunk || homeChunk) +
    '\nfunction __adoptSelect(eng, word) {\n' +
    (opts.adoptChunk || adoptChunk) + '\n}' +
    '\nthis.__engineOf = engineOf;' +
    '\nthis.__homeWord = homeWordEngine;' +
    '\nthis.__bootstrap = mozillaBootstrapAttempt;' +
    '\nthis.__refresh = refreshConnectBar;' +
    '\nthis.__rail = refreshRailStates;' +
    '\nthis.__adoptSelect = __adoptSelect;' +
    '\nthis.__setScaffold = (v) => { v2rayDonorScaffolding = v; };',
    ctx);
  ctx.__setScaffold(opts.scaffold || null);
  W.ctx = ctx;
  return W;
}

(() => {
  /* ---- RB-0 source locks ---- */
  ok(appSrc.includes('function mozillaBootstrapAttempt()') &&
     appSrc.includes("if (mozillaBootstrapAttempt()) return 'mozilla'; // ADV13-2") &&
     appSrc.includes('return !!(v2rayDonorScaffolding &&'),
    'RB-0a bootstrap predicate (spawn token, SB re-pin) + Home precedence present');
  ok(appSrc.includes("!(eng === 'v2ray' && mozillaBootstrapAttempt())") &&
     appSrc.includes('v2rayDonorScaffolding = donorScaffoldToken;') &&
     !appSrc.includes('donorScaffolding: !('),
    'RB-0b adoption guard + spawn-marked identity, no entry inference (SB re-pin)');
  ok(appSrc.includes('function paintBarCells(eng, connected, inFlight)') &&
     appSrc.includes('paintBarCells(eng, connected, inFlight || bootstrapPreparing); // ADV13-3 + ADV14-3') &&
     appSrc.includes("(sel === 'mozilla' && mozillaBootstrapAttempt())); // ADV13-3 + ADV14-3") &&
     appSrc.includes('const sessP = (homeConnected || homeInFlight)'),
    'RB-0c in-flight caption/counters derivation wired at both callers');
  ok(appSrc.includes('toggleConnect(engineOf(currentScreen) || homeWordEngine())') &&
     ps1Src.includes("'build2067-rb-stub-test.cjs'"),
    'RB-0d route click targets derived engine; suite registered in ps1 locks');

  /* ---- RB-1 exact ADV13-2: donor Connected beside
   * Mozilla Connecting, scaffolding flight ---- */
  {
    const W = makeWorld({
      words: { mozilla: 'Connecting', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    W.ctx.__refresh(); W.ctx.__rail();
    ok(W.ctx.__bootstrap() === true &&
       W.ctx.__homeWord() === 'mozilla' &&
       W.ctx.__engineOf('home') === 'mozilla' &&
       W.heroWord.textContent === 'Connecting' &&
       W.heroSub.textContent === 'Connecting… Mozilla' &&
       W.els['route-connect-word'].textContent === 'Connecting…' &&
       W.els['route-connect-sub'].textContent === 'Mozilla' &&
       !W.els['route-connect'].classList.contains('lit') &&
       /Connecting/.test(W.els['home-pill'].innerHTML),
      'RB-1 (ADV13-2) Home/route name Mozilla attempt, click cancels it — not donor Disconnect',
      W.heroWord.textContent + '/' +
        W.els['route-connect-word'].textContent);
    ok(W.els['cs-exit'].textContent === '— · No tunnel' &&
       W.els['route-exit'].textContent === '— · No tunnel' &&
       !W.mapCard.classList.contains('lit') &&
       /not selected/.test(W.els['map-cap'].innerHTML) &&
       !/Xray One/.test(W.els['map-cap'].innerHTML),
      'RB-1b EXIT/map honestly unproven for Mozilla attempt, donor exit not captioned');
    ok(W.els['rail-status-word'].textContent === 'CONNECTING' &&
       W.els['rail-status-sub'].textContent ===
         'Mozilla · connecting via V2Ray bootstrap donor' &&
       !W.els['rail-status-word'].classList.contains('lit') &&
       W.protection.includes('Protected'),
      'RB-1c rail CONNECTING Mozilla (donor secondary, never CONNECTED Mozilla); protection reads live donor');
    ok(W.els['home-sel-engine'].textContent === 'Mozilla' &&
       W.els['home-up'].textContent === '—',
      'RB-1d selected card stays Mozilla; Session counters dash, not donor counters');
    W.ctx.__adoptSelect('v2ray', 'Connected');
    ok(W.ctx.store.selectedEngine === 'mozilla' &&
       W.storeSets.length === 0,
      'RB-1e boot listener does not adopt donor into selectedEngine');
    W.ctx.store.selectedEngine = 'lantern';
    W.ctx.__adoptSelect('mozilla', 'Connected');
    ok(W.ctx.store.selectedEngine === 'mozilla' &&
       W.storeSets.length === 1,
      'RB-1f Mozilla Connected ending bootstrap adopts normally (guard is donor-only)');
  }
  {
    const W = makeWorld({
      words: { mozilla: 'Connecting', v2ray: 'Connected' },
      selectedEngine: 'lantern', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    W.ctx.__refresh(); W.ctx.__rail();
    ok(W.ctx.__homeWord() === 'mozilla' &&
       W.els['route-connect-sub'].textContent === 'Mozilla' &&
       W.els['rail-status-word'].textContent === 'CONNECTING' &&
       W.els['home-sel-engine'].textContent === 'Lantern',
      'RB-1g deliberate pick mid-bootstrap: attempt still named/cancellable, selected card keeps pick');
    const S = makeWorld({
      words: { mozilla: 'Stopping', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    S.ctx.__refresh(); S.ctx.__rail();
    ok(S.ctx.__homeWord() === 'mozilla' &&
       S.heroWord.textContent === 'Stopping' &&
       S.heroSub.textContent === 'Stopping… Mozilla' &&
       S.els['rail-status-word'].textContent === 'STOPPING' &&
       /stopping — V2Ray bootstrap donor still up/
         .test(S.els['rail-status-sub'].textContent),
      'RB-1h Stopping Mozilla keeps attempt named through cancel teardown, rail honest');
    const T = makeWorld({
      words: { mozilla: 'Connecting', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD, screen: 'servers',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    T.ctx.__refresh();
    ok(T.els['route-connect-word'].textContent === 'Connecting…' &&
       T.els['route-connect-sub'].textContent === 'Mozilla' &&
       T.els['route-exit'].textContent === '— · No tunnel',
      'RB-1i tab-page chrome derives Mozilla attempt like Home');
  }

  /* ---- RB-2 genuine NEGs: Connected tier preserved ---- */
  {
    const shapes = [
      ['no token (QA-3c switch transient / manual / borrowed)', null],
    ];
    for (const [name, scaffold] of shapes) {
      const W = makeWorld({
        words: { mozilla: 'Connecting', v2ray: 'Connected' },
        selectedEngine: 'mozilla', selectedId: 's1',
        scaffold,
        trafficSession: { engine: 'v2ray', profileId: 'x1' } });
      W.ctx.__refresh(); W.ctx.__rail();
      ok(W.ctx.__bootstrap() === false &&
         W.ctx.__homeWord() === 'v2ray' &&
         W.heroWord.textContent === 'Connected' &&
         W.els['route-connect-word'].textContent === 'Disconnect' &&
         W.els['route-connect-sub'].textContent === 'V2Ray · Xray One' &&
         W.els['rail-status-word'].textContent === 'CONNECTED' &&
         /^V2Ray · Xray One/.test(W.els['rail-status-sub'].textContent),
        'RB-2 NEG ' + name + ': live V2Ray still wins Home/rail exact');
      W.ctx.__adoptSelect('v2ray', 'Connected');
      ok(W.ctx.store.selectedEngine === 'v2ray' &&
         W.storeSets.length === 1,
        'RB-2b NEG ' + name + ': genuine V2Ray Connected adopts selectedEngine');
    }
    const F = makeWorld({
      words: { mozilla: 'Failed', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    F.ctx.__refresh();
    ok(F.ctx.__homeWord() === 'v2ray' &&
       F.heroWord.textContent === 'Connected',
      'RB-2c NEG Mozilla Failed ends window: live donor derives again');
    const D = makeWorld({
      words: { mozilla: 'Connected', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    D.ctx.__refresh(); D.ctx.__rail();
    ok(D.ctx.__homeWord() === 'mozilla' &&
       D.els['rail-status-word'].textContent === 'CONNECTED' &&
       /^Mozilla · connected — Guardian pass preparing via V2Ray bootstrap donor$/
         .test(D.els['rail-status-sub'].textContent),
      'RB-2d NEG both Connected selected Mozilla (QA-3f), donor secondary (SB re-pin)');
    const B = makeWorld({
      words: { mozilla: 'Connecting', v2ray: 'Connecting' },
      selectedEngine: 'mozilla', selectedId: 's1',
      scaffold: SCAFFOLD, stamp: { profileId: 's1', token: {} } });
    B.ctx.__refresh();
    ok(B.ctx.__homeWord() === 'mozilla' &&
       B.heroSub.textContent === 'Connecting… Mozilla',
      'RB-2e NEG both Connecting (QA-3e donor transient) unchanged');
  }

  /* ---- RB-3 exact ADV13-3: in-flight caption/counters
   * follow the attempt stamp ---- */
  {
    const W = makeWorld({
      words: { v2ray: 'Connecting' }, selectedEngine: 'v2ray',
      selectedId: 'gone', stamp: { profileId: 's1', token: {} } });
    W.ctx.__refresh();
    ok(/Sing Two/.test(W.els['map-cap'].innerHTML) &&
       /not lit/.test(W.els['map-cap'].innerHTML) &&
       !/Xray One/.test(W.els['map-cap'].innerHTML) &&
       W.els['route-connect-sub'].textContent === 'V2Ray · Sing Two',
      'RB-3 (ADV13-3) deleted selection during connect: caption names attempt B, no first-profile invention',
      W.els['map-cap'].innerHTML);
    ok(W.els['home-up'].textContent === '3000 B' &&
       W.els['home-down'].textContent === '4000 B' &&
       /UP 3000 B/.test(W.els['cs-session'].innerHTML) &&
       W.els['route-session'].textContent === '3000 B up · 4000 B down' &&
       W.els['home-sel-name'].textContent === 'Xray One',
      'RB-3b Session/bar counters follow attempt B; selected card keeps its (fallback) selection');
    const R = makeWorld({
      words: { v2ray: 'Connecting' }, selectedEngine: 'v2ray',
      selectedId: 'x1', stamp: { profileId: 's1', token: {} } });
    R.ctx.__refresh();
    ok(/Sing Two/.test(R.els['map-cap'].innerHTML) &&
       R.els['home-up'].textContent === '3000 B' &&
       R.els['home-sel-name'].textContent === 'Xray One',
      'RB-3c reselect A during B connect: caption/counters stay B, card stays A');
    const legacy = { id: 'l1', name: 'Legacy One',
      protocol: 'vless', address: 'de.example.net', port: 443,
      upBytes: 9000, downBytes: 9000 };
    const L = makeWorld({
      words: { v2ray: 'Connecting' }, selectedEngine: 'v2ray',
      profiles: [X1, S1, legacy], selectedId: 'l1',
      stamp: { profileId: 's1', token: {} } });
    L.ctx.__refresh();
    ok(/Sing Two/.test(L.els['map-cap'].innerHTML) &&
       L.els['home-up'].textContent === '3000 B',
      'RB-3d legacy/non-face selection during connect: attempt identity exact');
    const G = makeWorld({
      words: { v2ray: 'Connecting' }, selectedEngine: 'v2ray',
      selectedId: 'gone', stamp: { profileId: 'gone2', token: {} } });
    G.ctx.__refresh();
    ok(/not selected/.test(G.els['map-cap'].innerHTML) &&
       !/Xray One|Sing Two/.test(G.els['map-cap'].innerHTML) &&
       G.els['home-up'].textContent === '—' &&
       /UP —/.test(G.els['cs-session'].innerHTML),
      'RB-3e attempt profile deleted: caption not-selected, counters dash — nothing invented');
    const N = makeWorld({
      words: { v2ray: 'Connecting' }, selectedEngine: 'v2ray',
      selectedId: 'gone' });
    N.ctx.__refresh();
    ok(/not selected/.test(N.els['map-cap'].innerHTML) &&
       !/Xray One/.test(N.els['map-cap'].innerHTML) &&
       N.els['home-up'].textContent === '—',
      'RB-3f in-flight no stamp + dangling selection: no first-profile fallback');
    const M = makeWorld({
      words: { mozilla: 'Connecting' }, selectedEngine: 'v2ray',
      selectedId: 's1' });
    M.ctx.__refresh();
    ok(M.ctx.__homeWord() === 'mozilla' &&
       M.els['home-up'].textContent === '—' &&
       /not selected/.test(M.els['map-cap'].innerHTML) &&
       M.els['home-sel-name'].textContent === 'Sing Two',
      'RB-3g Mozilla in-flight: counters dash, caption uninvented, selected card intact');
    const T = makeWorld({
      words: { v2ray: 'Connecting' }, selectedEngine: 'mozilla',
      selectedId: 'gone', stamp: { profileId: 's1', token: {} },
      screen: 'servers' });
    T.ctx.__refresh();
    ok(T.els['route-connect-word'].textContent === 'Connecting…' &&
       T.els['route-connect-sub'].textContent === 'V2Ray · Sing Two' &&
       T.els['route-session'].textContent === '3000 B up · 4000 B down',
      'RB-3h tab chrome in-flight: attempt identity, no fallback invention');
  }

  /* ---- RB-4 genuine NEGs: pre-connect selection exact ---- */
  {
    const W = makeWorld({
      words: {}, selectedEngine: 'v2ray', selectedId: 's1' });
    W.ctx.__refresh();
    ok(/Sing Two/.test(W.els['map-cap'].innerHTML) &&
       /not lit/.test(W.els['map-cap'].innerHTML) &&
       W.els['home-up'].textContent === '3000 B' &&
       W.els['route-connect-word'].textContent === 'Connect' &&
       W.els['route-connect-sub'].textContent === 'V2Ray · Sing Two',
      'RB-4 pre-connect NEG: selected caption/counters exact');
    const D = makeWorld({
      words: {}, selectedEngine: 'v2ray', selectedId: 'gone' });
    D.ctx.__refresh();
    ok(/Xray One/.test(D.els['map-cap'].innerHTML) &&
       D.els['home-up'].textContent === '1000 B',
      'RB-4b pre-connect dangling NEG: first-profile fallback preserved pre-connect only');
    const F = makeWorld({
      words: { v2ray: 'Failed' }, selectedEngine: 'v2ray',
      selectedId: 's1' });
    F.ctx.__refresh();
    ok(F.heroWord.textContent === 'Failed' &&
       /Sing Two/.test(F.els['map-cap'].innerHTML) &&
       F.els['home-up'].textContent === '3000 B',
      'RB-4c Failed NEG: selection derives caption/counters again');
    const S = makeWorld({
      words: { v2ray: 'Stopping' }, selectedEngine: 'mozilla',
      selectedId: 's1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    S.ctx.__refresh();
    ok(S.ctx.__homeWord() === 'v2ray' &&
       /Xray One/.test(S.els['map-cap'].innerHTML) &&
       /not lit/.test(S.els['map-cap'].innerHTML) &&
       S.els['home-up'].textContent === '1000 B' &&
       S.els['route-connect-sub'].textContent === 'V2Ray · Xray One',
      'RB-4d Stopping NEG: caption/counters name session being stopped');
  }

  /* ---- RB-5 mutations ---- */
  {
    const mutHome = engineOfChunk.replace(
      "  if (mozillaBootstrapAttempt()) return 'mozilla'; // ADV13-2\n", '');
    ok(mutHome !== engineOfChunk,
      'RB-5a mutation applied (bootstrap precedence removed)');
    const W = makeWorld({ engineOfChunk: mutHome,
      words: { mozilla: 'Connecting', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      scaffold: SCAFFOLD,
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    W.ctx.__refresh();
    ok(W.ctx.__homeWord() === 'v2ray' &&
       W.heroWord.textContent === 'Connected' &&
       W.els['route-connect-word'].textContent === 'Disconnect',
      'RB-5 (MUTATION) donor Connected wins Home again — RB-1 bites');

    const mutAdopt = adoptChunk.replace(
      "!(eng === 'v2ray' && mozillaBootstrapAttempt())", 'true');
    ok(mutAdopt !== adoptChunk,
      'RB-5b mutation applied (adoption guard removed)');
    const A = makeWorld({ adoptChunk: mutAdopt,
      words: { mozilla: 'Connecting', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 'x1',
      flight: SCAFFOLD });
    A.ctx.__adoptSelect('v2ray', 'Connected');
    ok(A.ctx.store.selectedEngine === 'v2ray' &&
       A.storeSets.length === 1,
      'RB-5c (MUTATION) donor steals selectedEngine again — RB-1e bites');

    const mutScaffold = engineOfChunk.replace(
      '  return !!(v2rayDonorScaffolding &&\n', '  return !!(');
    ok(mutScaffold !== engineOfChunk,
      'RB-5d mutation applied (scaffolding identity removed)');
    const B = makeWorld({ engineOfChunk: mutScaffold,
      words: { mozilla: 'Connecting', v2ray: 'Connected' },
      selectedEngine: 'mozilla', selectedId: 's1',
      trafficSession: { engine: 'v2ray', profileId: 'x1' } });
    B.ctx.__refresh();
    ok(B.ctx.__homeWord() === 'mozilla' &&
       B.heroWord.textContent === 'Connecting',
      'RB-5e (MUTATION) manual/borrowed user session hidden by attempt — RB-2 bites');

    const mutBar = barChunk
      .replace('const p = (connected || inFlight) ? connectedProfileFor(eng) : null;',
        'const p = connected ? connectedProfileFor(eng) : null;')
      .replace('const sel = (connected || inFlight) ? null : selectedProfileFor(eng);',
        'const sel = connected ? null : selectedProfileFor(eng);');
    ok(mutBar !== barChunk,
      'RB-5f mutation applied (in-flight caption identity removed)');
    const C = makeWorld({ barChunk: mutBar,
      words: { v2ray: 'Connecting' }, selectedEngine: 'v2ray',
      selectedId: 'gone', stamp: { profileId: 's1', token: {} } });
    C.ctx.__refresh();
    ok(/Xray One/.test(C.els['map-cap'].innerHTML) &&
       !/Sing Two/.test(C.els['map-cap'].innerHTML),
      'RB-5g (MUTATION) first-profile exit invented again — RB-3 bites');

    const mutHomeCounters = homeChunk.replace(
      'const sessP = (homeConnected || homeInFlight)',
      'const sessP = homeConnected');
    ok(mutHomeCounters !== homeChunk,
      'RB-5h mutation applied (in-flight counters identity removed)');
    const H = makeWorld({ homeChunk: mutHomeCounters,
      words: { v2ray: 'Connecting' }, selectedEngine: 'v2ray',
      selectedId: 'x1', stamp: { profileId: 's1', token: {} } });
    H.ctx.__refresh();
    ok(H.els['home-up'].textContent === '1000 B',
      'RB-5i (MUTATION) reselect A counters return — RB-3c bites');
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
