'use strict';
/* BUILD 2067 fix round PA — adversarial round-11 ADV11-1
 * (Medium): connected EXIT/session/map/rail/route paint
 * derived from selectedProfileFor (the SELECTED profile),
 * so connect A then click row B (selection only) renamed
 * the live exit to B while the tunnel/trafficSession
 * stayed A. Home proof/session panel had the same shape;
 * the rail additionally named the screen/selected engine
 * while another engine was live; the V2Ray exit IP could
 * paint under a Mozilla/Lantern name; liveProfileSession's
 * adopted identity followed the selection.
 *
 * Fix: connectedProfileFor(engine) is the one session
 * derivation — attempt stamp (toggle/donor, before start)
 * > trafficSession > adopted selected (face-checked only);
 * non-v2ray => null (engine label only; Mozilla location
 * pick restarts+reproves, Lantern exit is daemon
 * selected()). Rail derives the live engine from words.
 * Selected derivation stays pre-connect only (selected
 * cards, Ping chip, disconnected footer, idle route sub).
 *
 * Method: REAL chunks verbatim from app.js under stub
 * DOM/store. Mutations resurrect each exact bug.
 * Run: node electron/tools/build2067-pa-stub-test.cjs */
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
const routeChunk = sliceOf(appSrc, 'function paintRouteBar',
  'function refreshConnectBar');
const homeChunk = sliceOf(appSrc, 'function paintHome()',
  '/* paintGuardianPanel');
const liveSessChunk = sliceOf(appSrc, 'function liveProfileSession',
  '/* BUILD 2067 fix ADV9-1');
const sessProfChunk = sliceOf(appSrc, 'function v2raySessionProfile',
  'function v2rayLiveSocksPort');

const X1 = { id: 'x1', name: 'Xray One', protocol: 'vless',
  engine: 'v2ray', address: 'de.example.net', port: 443,
  security: 'tls', ping: 111, upBytes: 1000, downBytes: 2000,
  group: 'G' };
const S1 = { id: 's1', name: 'Sing Two', protocol: 'hysteria2',
  engine: 'singbox', address: 'nl.example.net', port: 8443,
  security: 'tls', ping: 77, upBytes: 3000, downBytes: 4000,
  group: 'G' };

function fakeEl() {
  return { textContent: '', innerHTML: '', className: '',
    style: {}, dataset: {}, children: [],
    classList: { toggle() {}, add() {}, remove() {} },
    querySelector: () => null,
    closest: () => null,
    appendChild(c) { this.children.push(c); return c; },
    setAttribute() {}, removeAttribute() {} };
}

function makeWorld(opts) {
  opts = opts || {};
  const W = { els: {} };
  const el = (id) => W.els[id] || (W.els[id] = fakeEl());
  const words = opts.words || { v2ray: 'Connected' };
  const ctx = vm.createContext({
    console,
    store: {
      profiles: opts.profiles || [X1, S1],
      selectedProfileId: opts.selectedId || 's1',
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
      v2ray: { running: true },
      singbox: { running: true },
      mozilla: { running: true },
      lantern: { running: true },
    },
    document: {
      getElementById: (id) => el(id),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => fakeEl(),
      body: fakeEl(),
    },
  });
  vm.runInContext(
    helpersChunk + '\n' + engineOfChunk + '\n' +
    (opts.selChunk || selChunk) + '\n' +
    footerChunk + '\n' + (opts.railChunk || railChunk) +
    '\n' + barChunk + '\n' + routeChunk + '\n' + homeChunk +
    '\n' + liveSessChunk + '\n' + sessProfChunk +
    '\nthis.__connFor = connectedProfileFor;' +
    '\nthis.__rail = refreshRailStates;' +
    '\nthis.__bar = paintBarCells;' +
    '\nthis.__route = paintRouteBar;' +
    '\nthis.__home = paintHome;' +
    '\nthis.__footer = disconnectedFooter;' +
    '\nthis.__liveSess = liveProfileSession;' +
    '\nthis.__sessProf = v2raySessionProfile;',
    ctx);
  W.ctx = ctx;
  return W;
}

(() => {
  /* ---- PA-0 source locks ---- */
  ok((appSrc.match(/v2rayAttemptProfile = \{ profileId: p\.id/g) || [])
      .length === 2 &&
     appSrc.includes('token: attemptToken') &&
     appSrc.includes('token: donorStampToken'),
    'PA-0a attempt stamp set in toggle + donor before start');
  ok((appSrc.match(/clearV2rayAttemptProfile\(/g) || []).length >= 7 &&
     appSrc.includes('clearV2rayAttemptProfile(donorStampToken); live.borrowed = true'),
    'PA-0b stamp clears token-guarded (assign/failure/borrow/refuse)');
  /* QA re-pin (ADV12-1/3): rail live derivation is the
   * shared liveWordEngine(); adopted stamp is the ternary
   * identity/unknown-marker assignment. */
  ok(appSrc.includes('const liveEng = prepareYield || liveWordEngine();') &&
     appSrc.includes('return ENGINES.find(e => isConnectedWord(engineState.get(e))) || null;') &&
     appSrc.includes("exitIp = eng === 'v2ray'") &&
     appSrc.includes('? { profileId: sel.id, token: {} }'),
    'PA-0c rail live-engine + exit-IP gate + adopted stamp at transition');
  ok(!appSrc.includes('const p = connected ? selectedProfileFor(eng)') &&
     !appSrc.includes('const pr = live ? selectedProfileFor(selEng)') &&
     appSrc.includes('? connectedProfileFor(barEng) : selectedProfileFor(barEng)'),
    'PA-0d no connected surface derives from selection; idle route still does');

  /* ---- PA-1 exact: Xray A session, sing-box B selected ---- */
  {
    const W = makeWorld({
      trafficSession: { engine: 'v2ray', profileId: 'x1' },
      selectedId: 's1', screen: 'servers',
      selectedEngine: 'mozilla' });
    W.ctx.__bar('v2ray', true);
    ok(/Xray One/.test(W.els['cs-exit'].textContent) &&
       /111 ms/.test(W.els['cs-exit'].textContent) &&
       /203\.0\.113\.9/.test(W.els['cs-exit'].textContent) &&
       /1000 B/.test(W.els['cs-session'].innerHTML) &&
       W.els['route-exit'].textContent === 'Xray One' &&
       /Xray One/.test(W.els['map-cap'].innerHTML) &&
       !/Sing Two/.test(W.els['cs-exit'].textContent +
         W.els['map-cap'].innerHTML),
      'PA-1 (ADV11-1) EXIT/session/route/map name session A, not selected B',
      W.els['cs-exit'].textContent);
    W.ctx.__rail();
    ok(W.els['rail-status-word'].textContent === 'CONNECTED' &&
       /^V2Ray · Xray One · 111 ms/.test(
         W.els['rail-status-sub'].textContent),
      'PA-1b rail names live engine + session A from Servers/Mozilla selection',
      W.els['rail-status-sub'].textContent);
    W.ctx.__route('v2ray');
    ok(W.els['route-connect-sub'].textContent === 'V2Ray · Xray One',
      'PA-1c route sub names session A');
    const H = makeWorld({
      trafficSession: { engine: 'v2ray', profileId: 'x1' },
      selectedId: 's1' });
    H.ctx.__home();
    ok(/Xray One/.test(H.els['home-proof-exit'].textContent) &&
       /Xray One/.test(H.els['home-proof-engine'].textContent) &&
       /1000 B up/.test(H.els['home-proof-traffic'].textContent) &&
       /Xray One/.test(H.els['home-proof-route'].textContent) &&
       H.els['home-up'].textContent === '1000 B' &&
       H.els['home-lat'].textContent === '111 ms' &&
       H.els['home-sel-name'].textContent === 'Sing Two',
      'PA-1d Home proof/session name A; Selected card truthfully names B',
      H.els['home-proof-exit'].textContent);
  }

  /* ---- PA-2 sing-box A session, Xray B selected ---- */
  {
    const W = makeWorld({
      trafficSession: { engine: 'v2ray', profileId: 's1' },
      selectedId: 'x1' });
    W.ctx.__bar('v2ray', true);
    W.ctx.__route('v2ray');
    W.ctx.__home();
    ok(/Sing Two/.test(W.els['cs-exit'].textContent) &&
       /77 ms/.test(W.els['cs-exit'].textContent) &&
       W.els['route-connect-sub'].textContent === 'V2Ray · Sing Two' &&
       /Sing Two/.test(W.els['home-proof-exit'].textContent) &&
       W.els['home-sel-name'].textContent === 'Xray One',
      'PA-2 sing-box session named on both faces; selection stays on its card');
  }

  /* ---- PA-3 attempt stamp wins (transition + stale session) ---- */
  {
    const W = makeWorld({
      stamp: { profileId: 's1', token: {} },
      trafficSession: { engine: 'v2ray', profileId: 'x1' },
      selectedId: 'x1', words: { v2ray: 'Connecting' } });
    W.ctx.__route('v2ray');
    ok(W.els['route-connect-sub'].textContent === 'V2Ray · Sing Two',
      'PA-3 in-flight route sub names attempt, not stale session/selection');
    W.ctx.__bar('v2ray', true);
    ok(/Sing Two/.test(W.els['cs-exit'].textContent),
      'PA-3b Connected transition (pre-trafficSession) names attempt');
    ok(W.ctx.__sessProf().id === 's1',
      'PA-3c v2raySessionProfile follows attempt (sysproxy/watcher)');
  }

  /* ---- PA-4 adopted fallback + stamped identity ---- */
  {
    const W = makeWorld({ selectedId: 's1' });
    ok(W.ctx.__connFor('v2ray').id === 's1',
      'PA-4 adopted session falls back to selected (face-checked)');
    const Wd = makeWorld({ selectedId: 'gone' });
    ok(Wd.ctx.__connFor('v2ray') === null,
      'PA-4b dangling selection invents no exit (not first profile)');
    const Ws = makeWorld({
      stamp: { profileId: 'x1', token: {} }, selectedId: 's1' });
    Ws.ctx.__bar('v2ray', true);
    ok(/Xray One/.test(Ws.els['cs-exit'].textContent),
      'PA-4c adopted identity stamped at transition survives reselect');
  }

  /* ---- PA-5 deleted session profile: engine label, never B ---- */
  {
    const W = makeWorld({
      trafficSession: { engine: 'v2ray', profileId: 'gone' },
      selectedId: 's1' });
    W.ctx.__bar('v2ray', true);
    W.ctx.__rail();
    W.ctx.__route('v2ray');
    W.ctx.__home();
    ok(W.els['cs-exit'].textContent.startsWith('V2Ray · ') &&
       !/Sing Two/.test(W.els['cs-exit'].textContent +
         W.els['rail-status-sub'].textContent +
         W.els['route-connect-sub'].textContent +
         W.els['home-proof-exit'].textContent) &&
       W.els['home-proof-exit'].textContent === '—' &&
       W.els['home-up'].textContent === '—',
      'PA-5 deleted session profile degrades to engine/dashes, never selected B',
      W.els['cs-exit'].textContent);
  }

  /* ---- PA-6 Mozilla/Lantern session naming ---- */
  {
    const W = makeWorld({
      words: { mozilla: 'Connected' }, screen: 'v2ray',
      selectedId: 's1', selectedEngine: 'mozilla' });
    W.ctx.__rail();
    ok(/^Mozilla · —/.test(W.els['rail-status-sub'].textContent),
      'PA-6 rail names live Mozilla, not viewed V2Ray + selected profile',
      W.els['rail-status-sub'].textContent);
    W.ctx.__bar('mozilla', true);
    ok(W.els['cs-exit'].textContent === 'Mozilla · — · —' &&
       W.els['route-exit'].textContent === 'Mozilla',
      'PA-6b Mozilla EXIT is engine-only; V2Ray exit IP not painted under it',
      W.els['cs-exit'].textContent);
    W.ctx.__route('mozilla');
    W.ctx.__home();
    ok(W.els['route-connect-sub'].textContent === 'Mozilla' &&
       W.els['home-proof-engine'].textContent === 'Mozilla' &&
       W.els['home-proof-exit'].textContent === '—' &&
       W.els['home-up'].textContent === '—',
      'PA-6c Mozilla route/Home proof name engine only');
    const L = makeWorld({
      words: { lantern: 'Connected' }, screen: 'servers',
      selectedId: 's1' });
    L.ctx.__rail();
    L.ctx.__route('lantern');
    ok(/^Lantern · —/.test(L.els['rail-status-sub'].textContent) &&
       L.els['route-connect-sub'].textContent === '',
      'PA-6d Lantern rail engine-only; route sub stays empty (sample shape)');
  }

  /* ---- PA-7 genuine pre-connect NEG: selection still paints ---- */
  {
    const W = makeWorld({
      words: { v2ray: 'Idle' }, selectedId: 's1' });
    W.ctx.__route('v2ray');
    W.ctx.__bar('v2ray', false);
    W.ctx.__home();
    ok(W.els['route-connect-sub'].textContent === 'V2Ray · Sing Two' &&
       /Sing Two/.test(W.els['map-cap'].innerHTML) &&
       /not lit/.test(W.els['map-cap'].innerHTML) &&
       W.els['home-sel-name'].textContent === 'Sing Two' &&
       W.els['home-up'].textContent === '3000 B' &&
       /3000 B up \/ 4000 B down/.test(W.ctx.__footer()),
      'PA-7 pre-connect route/map/Home/footer still name the selection exact');
    const X = makeWorld({
      words: { v2ray: 'Idle' }, selectedId: 'x1' });
    X.ctx.__route('v2ray');
    ok(X.els['route-connect-sub'].textContent === 'V2Ray · Xray One',
      'PA-7b genuine Xray pre-connect exact');
  }

  /* ---- PA-8 liveProfileSession identity ---- */
  {
    const W = makeWorld({
      stamp: { profileId: 'x1', token: {} }, selectedId: 's1' });
    ok(!!W.ctx.__liveSess(X1) && W.ctx.__liveSess(S1) === null,
      'PA-8 adopted A is the live session; reselected B is not');
    const W2 = makeWorld({
      trafficSession: { engine: 'v2ray', profileId: 's1' },
      selectedId: 'x1' });
    const live = W2.ctx.__liveSess(S1);
    ok(!!live && live.ctrl === W2.ctx.CTRLS.singbox &&
       W2.ctx.__liveSess(X1) === null,
      'PA-8b sing-box session identity + ctrl exact');
  }

  /* ---- PA-9 mutations ---- */
  {
    /* QA re-pin: replace the whole multi-line stamp branch
     * with the selected derivation, as the original
     * one-line mutation did. */
    const mutA = selChunk.replace(
      'if (v2rayAttemptProfile &&\n' +
      '      !(v2rayAttemptProfile.unknown &&\n' +
      "        trafficSession && trafficSession.engine === 'v2ray')) {\n" +
      '    return byId(v2rayAttemptProfile.profileId);\n  }',
      'return selectedProfileFor(engine);');
    ok(mutA !== selChunk, 'PA-9a mutation applied (selected derivation)');
    const W = makeWorld({ selChunk: mutA,
      trafficSession: { engine: 'v2ray', profileId: 'x1' },
      selectedId: 's1' });
    W.ctx.__bar('v2ray', true);
    ok(/Sing Two/.test(W.els['cs-exit'].textContent),
      'PA-9 (MUTATION) EXIT renames to selected B again — PA-1 bites');

    /* QA re-pin: stamp branch is multi-line (unknown-marker
     * yield); removing its return resurrects stale-session
     * shadowing the same way. */
    const mutB = selChunk.replace(
      'return byId(v2rayAttemptProfile.profileId);',
      '/* stamp branch removed */');
    ok(mutB !== selChunk, 'PA-9b mutation applied (stamp branch removed)');
    const W2 = makeWorld({ selChunk: mutB,
      stamp: { profileId: 's1', token: {} },
      trafficSession: { engine: 'v2ray', profileId: 'x1' },
      selectedId: 'x1', words: { v2ray: 'Connecting' } });
    W2.ctx.__route('v2ray');
    ok(W2.els['route-connect-sub'].textContent === 'V2Ray · Xray One',
      'PA-9c (MUTATION) stale session shadows attempt — PA-3 bites');

    const mutC = railChunk.replace(
      'const liveEng = prepareYield || liveWordEngine(); // ADV12-1: one live derivation, rail + Home',
      'const liveEng = engineOf(currentScreen) || selectedWordEngine();');
    ok(mutC !== railChunk, 'PA-9d mutation applied (screen engine rail)');
    const W3 = makeWorld({ railChunk: mutC,
      words: { mozilla: 'Connected' }, screen: 'v2ray',
      selectedId: 's1' });
    W3.ctx.__rail();
    ok(/^V2Ray/.test(W3.els['rail-status-sub'].textContent),
      'PA-9e (MUTATION) rail names viewed engine again — PA-6 bites');

    const mutD = selChunk.replace(
      "const sel = selectedProfile();\n  return (sel && (sel.engine === 'v2ray' || sel.engine === 'singbox')) ? sel : null;",
      'return selectedProfileFor(engine);');
    ok(mutD !== selChunk, 'PA-9f mutation applied (first-profile fallback)');
    const W4 = makeWorld({ selChunk: mutD, selectedId: 'gone' });
    ok(W4.ctx.__connFor('v2ray').id === 'x1',
      'PA-9g (MUTATION) adopted fallback invents first profile — PA-4b bites');
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
