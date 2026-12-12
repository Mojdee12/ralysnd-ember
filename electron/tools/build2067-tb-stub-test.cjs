'use strict';
/* BUILD 2067 fix round TB — adversarial round-15
 * ADV15-2 (Low, opt-in donor).
 *
 * Prepare window outranks a third live engine:
 * homeWordEngine() returned Mozilla whenever the
 * donor token stood, before the live tier, and the
 * rail headlined PREPARING Mozilla. Prepare-now /
 * ping gate / Settings Guardian row while Lantern
 * is Connected (no guard on any prepare door):
 * donor spawns, token marks, Home/tab/route derive
 * Mozilla PREPARING and the rail headlines Mozilla
 * while Lantern is the live tunnel; route click is
 * a Mozilla connect, Lantern's Disconnect is
 * unreachable from Home for the prepare window
 * (donor wait bound 60 s + prepare).
 *
 * Fix: bootstrapPrepareYieldEngine() — the Idle
 * prepare derivation (token standing, Mozilla
 * neither Connected nor in-flight) yields to a
 * Connected non-v2ray/non-mozilla engine (Lantern)
 * on Home/tab/route and the rail headline/sub
 * (never the donor profile, even when v2ray is
 * selected). Connect-flight semantics preserved
 * exact: Mozilla Starting/Connecting/Registering/
 * Reconnecting/Stopping beside Lantern + donor
 * still derives Mozilla (route click cancels the
 * attempt), Mozilla Connected still names its own
 * session with the donor secondary, donor-only
 * prepare still paints PREPARING, a merely
 * Connecting Lantern does not preempt, and the
 * token/adoption guard stand untouched.
 *
 * Method: REAL chunks verbatim from app.js under
 * stub DOM/store. Mutations resurrect each harm.
 * Run: node electron/tools/build2067-tb-stub-test.cjs */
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
      profiles: [X1],
      selectedProfileId: 'x1',
      selectedEngine: opts.selectedEngine || 'mozilla',
      settings: {},
    },
    currentScreen: opts.screen || 'home',
    trafficSession: opts.trafficSession || null,
    v2rayAttemptProfile: null,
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
    PROTO_LABEL: { vless: 'VLESS' },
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
    '\n' + selChunk + '\n' + footerChunk + '\n' +
    (opts.railChunk || railChunk) +
    '\n' + barChunk + '\n' + connectChunk +
    '\n' + homeChunk +
    '\nfunction __adoptSelect(eng, word) {\n' + adoptChunk + '\n}' +
    '\nthis.__engineOf = engineOf;' +
    '\nthis.__homeWord = homeWordEngine;' +
    '\nthis.__bootstrap = mozillaBootstrapAttempt;' +
    '\nthis.__yield = bootstrapPrepareYieldEngine;' +
    '\nthis.__refresh = refreshConnectBar;' +
    '\nthis.__rail = refreshRailStates;' +
    '\nthis.__adoptSelect = __adoptSelect;' +
    '\nthis.__setScaffold = (v) => { v2rayDonorScaffolding = v; };',
    ctx);
  ctx.__setScaffold(opts.scaffold || null);
  W.ctx = ctx;
  return W;
}

const DONOR_SESSION = { engine: 'v2ray', profileId: 'x1' };

/* ---- TB-0 source locks ---- */
ok(appSrc.includes('function bootstrapPrepareYieldEngine()') &&
   appSrc.includes('const prepareYield = bootstrapPrepareYieldEngine(); // ADV15-2') &&
   appSrc.includes('const prepareYield = bootstrapPrepareYieldEngine();\n  const liveEng = prepareYield || liveWordEngine();'),
  'TB-0a yield predicate wired into Home + rail derivations');
ok(ps1Src.includes("'build2067-tb-stub-test.cjs'"),
  'TB-0b suite registered in ps1 locks');

/* ---- TB-1 exact: Prepare-now/ping-gate donor
 * window while Lantern Connected ---- */
{
  const W = makeWorld({
    words: { mozilla: 'Idle', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'mozilla', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  W.ctx.__refresh(); W.ctx.__rail();
  ok(W.ctx.__bootstrap() === true &&
     W.ctx.__yield() === 'lantern' &&
     W.ctx.__homeWord() === 'lantern' &&
     W.ctx.__engineOf('home') === 'lantern' &&
     W.heroWord.textContent === 'Connected' &&
     /Tunnel proven live/.test(W.heroSub.textContent) &&
     W.els['route-connect-word'].textContent === 'Disconnect' &&
     /Traffic proven/.test(W.els['home-pill'].innerHTML),
    'TB-1 (ADV15-2 exact) Lantern live + prepare donor: Home names Lantern, Disconnect reachable',
    W.heroWord.textContent + '/' +
      W.els['route-connect-word'].textContent);
  ok(W.els['rail-status-word'].textContent === 'CONNECTED' &&
     W.els['rail-status-word'].classList.contains('lit') &&
     W.els['rail-status-sub'].textContent === 'Lantern · —' &&
     !/bootstrap donor|PREPARING/.test(
       W.els['rail-status-sub'].textContent) &&
     W.protection.includes('Protected'),
    'TB-1b rail CONNECTED Lantern, donor secondary, protection live',
    W.els['rail-status-word'].textContent + '/' +
      W.els['rail-status-sub'].textContent);
  const V = makeWorld({
    words: { mozilla: 'Idle', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'v2ray', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  V.ctx.__refresh(); V.ctx.__rail();
  ok(V.ctx.__homeWord() === 'lantern' &&
     V.els['route-connect-word'].textContent === 'Disconnect' &&
     V.els['rail-status-sub'].textContent === 'Lantern · —' &&
     !/Xray One/.test(V.els['rail-status-sub'].textContent),
    'TB-1c v2ray picked: selected-wins never names the donor over live Lantern');
  const L = makeWorld({
    words: { mozilla: 'Idle', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'lantern', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  L.ctx.__refresh(); L.ctx.__rail();
  ok(L.ctx.__homeWord() === 'lantern' &&
     L.els['rail-status-word'].textContent === 'CONNECTED',
    'TB-1d lantern picked: same Lantern derivation');
  const T = makeWorld({
    words: { mozilla: 'Idle', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'mozilla', scaffold: SCAFFOLD,
    screen: 'servers', trafficSession: DONOR_SESSION });
  T.ctx.__refresh();
  ok(T.els['route-connect-word'].textContent === 'Disconnect',
    'TB-1e tab chrome derives live Lantern like Home');
  const P = makeWorld({
    words: { mozilla: 'Idle', v2ray: 'Connecting',
      lantern: 'Connected' },
    selectedEngine: 'mozilla', scaffold: SCAFFOLD });
  P.ctx.__refresh(); P.ctx.__rail();
  ok(P.ctx.__yield() === 'lantern' &&
     P.ctx.__homeWord() === 'lantern' &&
     P.els['route-connect-word'].textContent === 'Disconnect' &&
     P.els['rail-status-word'].textContent === 'CONNECTED',
    'TB-1f ping-gate donor still Connecting: Lantern already wins');
  W.ctx.__adoptSelect('v2ray', 'Connected');
  ok(W.ctx.store.selectedEngine === 'mozilla' &&
     W.storeSets.length === 0,
    'TB-1g donor adoption guard unchanged while Lantern live');
}

/* ---- TB-2 NEG: Mozilla connect flight beside
 * Lantern + donor keeps Mozilla derivation ---- */
{
  for (const word of ['Starting', 'Connecting',
      'Registering', 'Reconnecting']) {
    const W = makeWorld({
      words: { mozilla: word, v2ray: 'Connected',
        lantern: 'Connected' },
      selectedEngine: 'lantern', scaffold: SCAFFOLD,
      trafficSession: DONOR_SESSION });
    W.ctx.__refresh(); W.ctx.__rail();
    ok(W.ctx.__yield() === null &&
       W.ctx.__homeWord() === 'mozilla' &&
       W.els['route-connect-word'].textContent === 'Connecting…' &&
       W.els['rail-status-word'].textContent === 'CONNECTING' &&
       W.els['rail-status-sub'].textContent ===
         'Mozilla · connecting via V2Ray bootstrap donor',
      'TB-2 NEG Mozilla ' + word + ' flight: derivation preserved, route cancels attempt');
  }
  const S = makeWorld({
    words: { mozilla: 'Stopping', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'lantern', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  S.ctx.__refresh(); S.ctx.__rail();
  ok(S.ctx.__yield() === null &&
     S.ctx.__homeWord() === 'mozilla' &&
     S.els['rail-status-word'].textContent === 'STOPPING' &&
     S.els['rail-status-sub'].textContent ===
       'Mozilla · stopping — V2Ray bootstrap donor still up',
    'TB-2b NEG Mozilla Stopping beside Lantern: STOPPING Mozilla preserved');
}

/* ---- TB-3 NEG: Mozilla Connected + Lantern
 * Connected + donor names Mozilla session ---- */
{
  const W = makeWorld({
    words: { mozilla: 'Connected', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'lantern', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  W.ctx.__refresh(); W.ctx.__rail();
  ok(W.ctx.__yield() === null &&
     W.ctx.__homeWord() === 'mozilla' &&
     W.els['route-connect-word'].textContent === 'Disconnect' &&
     W.els['rail-status-word'].textContent === 'CONNECTED' &&
     /^Mozilla · connected — Guardian pass preparing/
       .test(W.els['rail-status-sub'].textContent),
    'TB-3 NEG Mozilla Connected session named, donor secondary (SB-2f exact)');
}

/* ---- TB-4 NEG: donor-only prepare unchanged ---- */
{
  const W = makeWorld({
    words: { mozilla: 'Idle', v2ray: 'Connected' },
    selectedEngine: 'mozilla', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  W.ctx.__refresh(); W.ctx.__rail();
  ok(W.ctx.__yield() === null &&
     W.ctx.__homeWord() === 'mozilla' &&
     W.heroWord.textContent === 'Preparing' &&
     W.els['route-connect-word'].textContent === 'Preparing…' &&
     W.els['rail-status-word'].textContent === 'PREPARING',
    'TB-4 NEG donor-only prepare: PREPARING Mozilla exact (ADV14-3)');
}

/* ---- TB-5 NEG: Lantern merely Connecting does
 * not preempt the prepare paint ---- */
{
  const W = makeWorld({
    words: { mozilla: 'Idle', v2ray: 'Connected',
      lantern: 'Connecting' },
    selectedEngine: 'mozilla', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  W.ctx.__refresh(); W.ctx.__rail();
  ok(W.ctx.__yield() === null &&
     W.ctx.__homeWord() === 'mozilla' &&
     W.els['rail-status-word'].textContent === 'PREPARING',
    'TB-5 NEG Lantern Connecting (not live): prepare paint stands');
}

/* ---- TB-6 NEG: no token — genuine sessions keep
 * the live tier exact ---- */
{
  const W = makeWorld({
    words: { mozilla: 'Idle', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'v2ray',
    trafficSession: DONOR_SESSION });
  W.ctx.__refresh(); W.ctx.__rail();
  ok(W.ctx.__bootstrap() === false &&
     W.ctx.__yield() === null &&
     W.ctx.__homeWord() === 'v2ray' &&
     W.els['route-connect-word'].textContent === 'Disconnect' &&
     /^V2Ray · Xray One/.test(W.els['rail-status-sub'].textContent),
    'TB-6 NEG genuine V2Ray + Lantern, no token: live tier selected-wins exact');
}

/* ---- TB-7 NEG: Mozilla Failed ends the window;
 * leftover donor disconnectable (RB-2c) ---- */
{
  const W = makeWorld({
    words: { mozilla: 'Failed', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'mozilla', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  W.ctx.__refresh(); W.ctx.__rail();
  ok(W.ctx.__bootstrap() === false &&
     W.ctx.__yield() === null &&
     W.ctx.__homeWord() === 'v2ray' &&
     W.els['route-connect-word'].textContent === 'Disconnect',
    'TB-7 NEG Mozilla Failed: window ended, leftover donor disconnectable');
}

/* ---- TB-8 mutations ---- */
{
  const exact = {
    words: { mozilla: 'Idle', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'mozilla', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION };

  const mutHome = engineOfChunk.replace(
    '  const prepareYield = bootstrapPrepareYieldEngine(); // ADV15-2\n' +
    '  if (prepareYield) return prepareYield;\n', '');
  ok(mutHome !== engineOfChunk,
    'TB-8a mutation applied (Home yield removed)');
  const W = makeWorld({ ...exact, engineOfChunk: mutHome });
  W.ctx.__refresh();
  ok(W.ctx.__homeWord() === 'mozilla' &&
     W.heroWord.textContent === 'Preparing' &&
     W.els['route-connect-word'].textContent === 'Preparing…',
    'TB-8 (MUTATION) Lantern hidden behind PREPARING again — TB-1 bites');

  const mutRail = railChunk.replace(
    'const bootstrap = mozillaBootstrapAttempt() && !prepareYield;',
    'const bootstrap = mozillaBootstrapAttempt();');
  ok(mutRail !== railChunk,
    'TB-8b mutation applied (rail yield removed)');
  const R = makeWorld({ ...exact, railChunk: mutRail });
  R.ctx.__rail();
  ok(R.els['rail-status-word'].textContent === 'PREPARING' &&
     /preparing Guardian pass/.test(R.els['rail-status-sub'].textContent),
    'TB-8c (MUTATION) rail PREPARING over live Lantern — TB-1b bites');

  const mutLive = railChunk.replace(
    'const liveEng = prepareYield || liveWordEngine();',
    'const liveEng = liveWordEngine();');
  ok(mutLive !== railChunk,
    'TB-8d mutation applied (rail live-engine yield removed)');
  const D = makeWorld({ ...exact, selectedEngine: 'v2ray',
    railChunk: mutLive });
  D.ctx.__rail();
  ok(/^V2Ray · Xray One/.test(D.els['rail-status-sub'].textContent),
    'TB-8e (MUTATION) rail sub names donor profile — TB-1c bites');

  const mutFlight = engineOfChunk.replace(
    '  if (isConnectedWord(mozillaWord) ||\n' +
    '      isInFlightWord(mozillaWord)) return null;',
    '  if (isConnectedWord(mozillaWord)) return null;');
  ok(mutFlight !== engineOfChunk,
    'TB-8f mutation applied (in-flight guard removed)');
  const F = makeWorld({ engineOfChunk: mutFlight,
    words: { mozilla: 'Connecting', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'lantern', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  ok(F.ctx.__homeWord() === 'lantern',
    'TB-8g (MUTATION) connect flight yields to Lantern — TB-2 bites');

  const mutConn = engineOfChunk.replace(
    '  if (isConnectedWord(mozillaWord) ||\n' +
    '      isInFlightWord(mozillaWord)) return null;',
    '  if (isInFlightWord(mozillaWord)) return null;');
  ok(mutConn !== engineOfChunk,
    'TB-8h mutation applied (Mozilla-Connected guard removed)');
  const C = makeWorld({ engineOfChunk: mutConn,
    words: { mozilla: 'Connected', v2ray: 'Connected',
      lantern: 'Connected' },
    selectedEngine: 'lantern', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  ok(C.ctx.__homeWord() === 'lantern',
    'TB-8i (MUTATION) Mozilla session yields to Lantern — TB-3 bites');

  const mutDonor = engineOfChunk.replace(
    "  return ENGINES.find(e => e !== 'v2ray' && e !== 'mozilla' &&",
    "  return ENGINES.find(e => e !== 'mozilla' &&");
  ok(mutDonor !== engineOfChunk,
    'TB-8j mutation applied (donor exclusion removed)');
  const N = makeWorld({ engineOfChunk: mutDonor,
    words: { mozilla: 'Idle', v2ray: 'Connected' },
    selectedEngine: 'mozilla', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  N.ctx.__refresh();
  ok(N.ctx.__homeWord() === 'v2ray' &&
     N.els['route-connect-word'].textContent === 'Disconnect',
    'TB-8k (MUTATION) donor-only prepare derives donor Disconnect — TB-4 bites');

  const mutLive2 = engineOfChunk.replace(
    '    isConnectedWord(engineState.get(e))) || null;',
    '    (isConnectedWord(engineState.get(e)) ||\n' +
    '      isInFlightWord(engineState.get(e)))) || null;');
  ok(mutLive2 !== engineOfChunk,
    'TB-8l mutation applied (yield widened to in-flight third engine)');
  const I = makeWorld({ engineOfChunk: mutLive2,
    words: { mozilla: 'Idle', v2ray: 'Connected',
      lantern: 'Connecting' },
    selectedEngine: 'mozilla', scaffold: SCAFFOLD,
    trafficSession: DONOR_SESSION });
  ok(I.ctx.__homeWord() === 'lantern',
    'TB-8m (MUTATION) Connecting Lantern preempts prepare — TB-5 bites');
}

console.log('---');
console.log(count + ' checks, ' + fails + ' failures');
process.exit(fails ? 1 : 0);
