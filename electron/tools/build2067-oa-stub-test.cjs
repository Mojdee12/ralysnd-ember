'use strict';
/* BUILD 2067 fix round OA — adversarial round-10 ADV10-1
 * (High) + ADV10-2 (Medium).
 *
 * ADV10-1: Servers kebab Connect on a sing-box profile
 * persisted selectedEngine='singbox' and called
 * toggleConnect('singbox') — not an engine (ENGINES =
 * v2ray/mozilla/lantern; the word lives on v2ray), so the
 * toggle was dead, Home engineOf / Ctrl+Alt+E shortcut /
 * auto-connect routed into the same dead toggle until a
 * chip re-pick, the label pill painted "singbox", and the
 * Disconnect label stopped a live sing-box session outside
 * the funnel (trafficSession/hop/kill-switch cleanup
 * skipped).
 * ADV10-2: selectedProfileFor('v2ray') was face-blind —
 * with a sing-box profile selected it returned the first
 * Xray profile, so Home SELECTED CONFIG/EXIT/session/map,
 * rail sub, route sub, disconnected footer, V2Ray card
 * and Ping chip named/pinged the wrong profile; hero count
 * and emergency candidates excluded sing-box entirely.
 *
 * Fix: wordOfFace/profileWord/selectedWordEngine mapping
 * at every engine derivation from a profile or the
 * persisted selection (kebab write+toggle, engineOf, rail,
 * refreshConnectBar, settings chips/section, route button,
 * auto-connect, shortcut, reconcile sessionEngine, boot
 * heal re-persist, backup sanitize, toggleConnect choke
 * point); selectedProfileFor face-aware centrally (v2ray
 * word owns both faces); hero count + emergency candidates
 * span both faces.
 *
 * Method: REAL chunks extracted verbatim from app.js under
 * stub DOM/store. Mutations re-blind the derivation, the
 * face->word mapping, the emergency filter and the hero
 * count, each resurrecting its exact bug. Genuine Xray
 * behaviour locked exact.
 * Run: node electron/tools/build2067-oa-stub-test.cjs */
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

const helpersChunk = sliceOf(appSrc, "const ENGINES =",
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
const enginePageChunk = sliceOf(appSrc, 'function paintEnginePage',
  '/* BUILD 2062 (M-4): a boot-adopted');
const chipChunk = sliceOf(appSrc, 'function wireChipbtns',
  'function wireKrows');
const rowChunk = sliceOf(appSrc, 'function buildServerRow',
  '/* BUILD 2062 (O-3)');
const homeChunk = sliceOf(appSrc, 'function paintHome()',
  '/* paintGuardianPanel');
const emergencyChunk = sliceOf(appSrc,
  'function showEmergencyAlternatives',
  '/* BUILD 2047 (item 9)');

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
    addEventListener() {}, remove() {},
    setAttribute() {}, removeAttribute() {} };
}

function makeWorld(opts) {
  opts = opts || {};
  const W = { storeSets: [], toggles: [], pings: [], notes: [],
    heroSubs: [], cards: [], menu: null, els: {} };
  const el = (id) => W.els[id] || (W.els[id] = fakeEl());
  const ctx = vm.createContext({
    console,
    store: {
      profiles: opts.profiles || [X1, S1],
      selectedProfileId: opts.selectedId || 's1',
      selectedEngine: 'selectedEngine' in opts
        ? opts.selectedEngine : 'v2ray',
      settings: {},
    },
    currentScreen: opts.screen || 'home',
    engineState: {
      get: () => opts.word || 'Idle',
      anyLive: () => !!opts.live,
    },
    isConnectedWord: (w) =>
      String(w || '').trim().toLowerCase() === 'connected',
    isInFlightWord: () => false,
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
    trafficSession: null, // ADV11-1 session derivation globals
    v2rayAttemptProfile: null,
    heroSubSuffixByScreen: {},
    setHeroSub: (t) => { W.heroSubs.push(t); },
    cardByHead: () => fakeEl(),
    setCard: (card, tag, big, line) => {
      W.cards.push({ tag, big, line }); },
    apiPost: async () => ({}),
    storeSet: async (k, v) => { W.storeSets.push([k, v]); },
    toggleConnect: async (e) => { W.toggles.push(e); },
    pingProfileInto: async (p) => { W.pings.push(p && p.id); },
    showSvcNote: (t) => { W.notes.push(t); },
    showSvcError: (e) => { W.notes.push('ERR ' + e.message); },
    showMenu: (anchor, items) => { W.menu = items; },
    serverRowMs: (p) => p.ping,
    EP: { isCustomProfile: () => false,
      CUSTOM_PROTOCOL: 'custom',
      CUSTOM_OUTBOUND_PROTOCOL: 'custom-outbound' },
    ROUTING_LABELS: { global: 'Global' },
    setStat: () => {},
    krowVal: () => null,
    paintV2raySubs: async () => {},
    paintUnprovenAdoptionBanner: () => {},
    proofVerifiedAt: () => null,
    verifiedAgoText: () => '—',
    saveProblemReport: () => {},
    persistSetting: async () => {},
    document: {
      getElementById: (id) => el(id),
      querySelector: () => null,
      querySelectorAll: (sel) => opts.queryAll
        ? opts.queryAll(sel, el) : [],
      createElement: () => {
        const e = fakeEl();
        e.querySelector = () => W.kebab || (W.kebab = fakeEl());
        return e;
      },
      body: fakeEl(),
    },
  });
  vm.runInContext(
    (opts.helpersChunk || helpersChunk) + '\n' +
    engineOfChunk + '\n' +
    (opts.selChunk || selChunk) + '\n' +
    footerChunk + '\n' + railChunk + '\n' + barChunk + '\n' +
    routeChunk + '\n' +
    (opts.enginePageChunk || enginePageChunk) + '\n' +
    chipChunk + '\n' + rowChunk + '\n' + homeChunk + '\n' +
    (opts.emergencyChunk || emergencyChunk) +
    '\nthis.__wordOfFace = wordOfFace;' +
    '\nthis.__profileWord = profileWord;' +
    '\nthis.__selectedWordEngine = selectedWordEngine;' +
    '\nthis.__engineOf = engineOf;' +
    '\nthis.__selFor = selectedProfileFor;' +
    '\nthis.__footer = disconnectedFooter;' +
    '\nthis.__rail = refreshRailStates;' +
    '\nthis.__bar = paintBarCells;' +
    '\nthis.__route = paintRouteBar;' +
    '\nthis.__enginePage = paintEnginePage;' +
    '\nthis.__chips = wireChipbtns;' +
    '\nthis.__row = buildServerRow;' +
    '\nthis.__home = paintHome;' +
    '\nthis.__emergency = showEmergencyAlternatives;',
    ctx);
  W.ctx = ctx;
  return W;
}

(async () => {
  /* ---- OA-0 source locks: no face derivation remains ---- */
  ok(!appSrc.includes("store.selectedEngine || 'mozilla'") &&
     !appSrc.includes('toggleConnect(p.engine') &&
     !appSrc.includes("storeSet('selectedEngine', p.engine)"),
    'OA-0a no raw selectedEngine read / face persist / face toggle remains');
  ok(appSrc.includes('engine = wordOfFace(engine);') &&
     appSrc.includes("subscribePush('app.shortcutToggle', () => { toggleConnect(selectedWordEngine()); });") &&
     appSrc.includes('await toggleConnect(selectedWordEngine()).catch'),
    'OA-0b toggle choke point + shortcut + auto-connect map face->word');
  ok(appSrc.includes("store.selectedEngine !== selectedWordEngine()") &&
     appSrc.includes("clean.selectedEngine === 'singbox' ? 'v2ray' : 'mozilla'"),
    'OA-0c boot heal re-persist + backup sanitize heal singbox->v2ray');
  ok((appSrc.match(/selectedWordEngine\(\)/g) || []).length >= 12,
    'OA-0d selectedWordEngine at every selection read (chips/section/rail/route/...)',
    (appSrc.match(/selectedWordEngine\(\)/g) || []).length);

  /* ---- OA-1 ADV10-1 mapping exact + genuine passthrough ---- */
  {
    const W = makeWorld({ selectedEngine: 'singbox' });
    ok(W.ctx.__wordOfFace('singbox') === 'v2ray' &&
       W.ctx.__profileWord(S1) === 'v2ray' &&
       W.ctx.__selectedWordEngine() === 'v2ray' &&
       W.ctx.__engineOf('home') === 'v2ray',
      'OA-1 (ADV10-1) poisoned singbox selection reads as v2ray word everywhere');
    ok(W.ctx.__wordOfFace('v2ray') === 'v2ray' &&
       W.ctx.__profileWord(X1) === 'v2ray' &&
       W.ctx.__wordOfFace('mozilla') === 'mozilla' &&
       W.ctx.__wordOfFace('lantern') === 'lantern',
      'OA-1b genuine Xray/mozilla/lantern pass through exact');
    for (const [v, want] of [['mozilla', 'mozilla'],
        ['lantern', 'lantern'], ['v2ray', 'v2ray'],
        ['bogus', 'mozilla'], [undefined, 'mozilla']]) {
      const W2 = makeWorld({ selectedEngine: v });
      ok(W2.ctx.__selectedWordEngine() === want,
        'OA-1c selectedWordEngine(' + v + ') = ' + want);
    }
  }

  /* ---- OA-2 kebab Connect/Disconnect sing-box + Xray ---- */
  for (const [prof, word, label] of [
      [S1, 'Idle', 'Connect'], [S1, 'Connected', 'Disconnect'],
      [X1, 'Idle', 'Connect'], [X1, 'Connected', 'Disconnect']]) {
    const W = makeWorld({ word });
    W.ctx.__row(prof);
    W.kebab.onclick({ stopPropagation() {} });
    ok(W.menu && W.menu[0].label === label,
      'OA-2 kebab ' + prof.id + ' word=' + word + ' label ' + label);
    await W.menu[0].fn();
    ok(W.toggles.length === 1 && W.toggles[0] === 'v2ray' &&
       W.storeSets.some(([k, v]) =>
         k === 'selectedEngine' && v === 'v2ray') &&
       W.ctx.store.selectedEngine === 'v2ray',
      'OA-2 (ADV10-1) kebab ' + label + ' ' + prof.id +
        ' persists+toggles v2ray word (funnel cleanup on disconnect)',
      JSON.stringify({ t: W.toggles, s: W.storeSets }));
  }

  /* ---- OA-3 ADV10-2 derivation exact + genuine Xray ---- */
  {
    const W = makeWorld({});
    ok(W.ctx.__selFor('v2ray').id === 's1',
      'OA-3 (ADV10-2) selected sing-box wins for v2ray word, not first Xray');
    const Wx = makeWorld({ selectedId: 'x1' });
    ok(Wx.ctx.__selFor('v2ray').id === 'x1',
      'OA-3b genuine Xray selected returns Xray exact');
    const Wf = makeWorld({ selectedId: 'gone' });
    ok(Wf.ctx.__selFor('v2ray').id === 'x1',
      'OA-3c dangling selection falls back to first either-face profile');
    const Wf2 = makeWorld({ selectedId: 'gone',
      profiles: [S1] });
    ok(Wf2.ctx.__selFor('v2ray').id === 's1',
      'OA-3d sing-box-only store fallback finds sing-box');
    const Wm = makeWorld({});
    ok(Wm.ctx.__selFor('mozilla') === null &&
       Wm.ctx.__selFor('lantern') === null,
      'OA-3e other engines unchanged (no v2ray-face leak)');
  }

  /* ---- OA-4 paint surfaces name the sing-box profile ---- */
  {
    const W = makeWorld({ word: 'Connected', live: true });
    W.ctx.__home();
    ok(W.els['home-sel-name'].textContent === 'Sing Two' &&
       /Hysteria2/.test(W.els['home-sel-meta'].textContent) &&
       W.els['home-up'].textContent === '3000 B' &&
       /Sing Two/.test(W.els['home-proof-exit'].textContent),
      'OA-4 (ADV10-2) Home SELECTED CONFIG/proof name sing-box profile+counters',
      W.els['home-sel-name'].textContent);
    W.ctx.__bar('v2ray', true);
    ok(/Sing Two/.test(W.els['cs-exit'].textContent) &&
       /77 ms/.test(W.els['cs-exit'].textContent) &&
       /3000 B/.test(W.els['cs-session'].innerHTML) &&
       W.els['route-exit'].textContent === 'Sing Two' &&
       /Sing Two/.test(W.els['map-cap'].innerHTML),
      'OA-4b EXIT/session/route/map paint sing-box name/ping/counters',
      W.els['cs-exit'].textContent);
    W.ctx.__rail();
    ok(/Sing Two/.test(W.els['rail-status-sub'].textContent) &&
       /77 ms/.test(W.els['rail-status-sub'].textContent),
      'OA-4c rail sub-line names sing-box profile',
      W.els['rail-status-sub'].textContent);
    W.ctx.__route('v2ray');
    ok(W.els['route-connect-sub'].textContent ===
        'V2Ray · Sing Two',
      'OA-4d route connect sub names sing-box profile',
      W.els['route-connect-sub'].textContent);
    const Wd = makeWorld({ screen: 'home' });
    ok(/3000 B up \/ 4000 B down/.test(Wd.ctx.__footer()),
      'OA-4e disconnected footer counters from sing-box profile',
      Wd.ctx.__footer());
    const Wx = makeWorld({ selectedId: 'x1', word: 'Connected',
      live: true });
    Wx.ctx.__home();
    ok(Wx.els['home-sel-name'].textContent === 'Xray One',
      'OA-4f genuine Xray Home paint exact');
  }

  /* ---- OA-5 V2Ray card + hero count + Ping chip ---- */
  {
    const W = makeWorld({ screen: 'v2ray' });
    W.ctx.__enginePage();
    ok(W.cards.length === 1 && W.cards[0].big === 'Sing Two' &&
       /Hysteria2/.test(W.cards[0].line) &&
       /77 ms/.test(W.cards[0].line),
      'OA-5 (ADV10-2) V2Ray selected-config card names sing-box profile',
      JSON.stringify(W.cards));
    ok(W.heroSubs[0] &&
       W.heroSubs[0].startsWith('2 config(s)'),
      'OA-5b hero count includes sing-box configs (2, not 1)',
      W.heroSubs[0]);
    const btn = fakeEl(); btn.textContent = 'Ping';
    const Wp = makeWorld({ screen: 'v2ray',
      queryAll: () => [btn] });
    Wp.ctx.__chips();
    await btn.onclick();
    ok(Wp.pings.length === 1 && Wp.pings[0] === 's1',
      'OA-5c (ADV10-2) Ping chip pings selected sing-box profile',
      JSON.stringify(Wp.pings));
    const Wx = makeWorld({ screen: 'v2ray', selectedId: 'x1' });
    Wx.ctx.__enginePage();
    ok(Wx.cards[0].big === 'Xray One' &&
       Wx.heroSubs[0].startsWith('2 config(s)'),
      'OA-5d genuine Xray card exact; count still both faces');
  }

  /* ---- OA-6 emergency candidates include sing-box ---- */
  {
    /* Selected Xray failed; sing-box is fastest alternative. */
    const W = makeWorld({ selectedId: 'x1' });
    W.ctx.__emergency('v2ray', new Error('boom'));
    const panel = W.ctx.document.body.children[0].children[0];
    const btns = panel.children.filter(
      (c) => c.textContent === 'Try next best config');
    ok(btns.length === 1, 'OA-6 emergency dialog built');
    await btns[0].onclick();
    ok(W.ctx.store.selectedProfileId === 's1' &&
       W.toggles[0] === 'v2ray',
      'OA-6 (ADV10-2) emergency walk can pick sing-box candidate',
      W.ctx.store.selectedProfileId);
    /* Genuine Xray alternative still picked when fastest. */
    const fast = Object.assign({}, X1, { id: 'x2',
      name: 'Xray Fast', ping: 10 });
    const W2 = makeWorld({ selectedId: 's1',
      profiles: [X1, S1, fast] });
    W2.ctx.__emergency('v2ray', new Error('boom'));
    const b2 = W2.ctx.document.body.children[0].children[0].children
      .find((c) => c.textContent === 'Try next best config');
    await b2.onclick();
    ok(W2.ctx.store.selectedProfileId === 'x2',
      'OA-6b fastest genuine Xray candidate still wins');
  }

  /* ---- OA-7 MUTATION: derivation re-blinded ---- */
  {
    const mutated = selChunk.replace(
      "const faces = engine === 'v2ray' ? ['v2ray', 'singbox'] : [engine];",
      'const faces = [engine];');
    ok(mutated !== selChunk, 'OA-7a mutation applied (face-blind)');
    const W = makeWorld({ selChunk: mutated,
      word: 'Connected', live: true });
    ok(W.ctx.__selFor('v2ray').id === 'x1',
      'OA-7 (ADV10-2 MUTATION) first Xray named again — OA-3 bites');
    W.ctx.__home();
    ok(W.els['home-sel-name'].textContent === 'Xray One',
      'OA-7b mutation repaints Home with wrong profile — OA-4 bites');
  }

  /* ---- OA-8 MUTATION: face->word identity (kebab poison) ---- */
  {
    const mutated = helpersChunk.replace(
      "function wordOfFace(face) { return face === 'singbox' ? 'v2ray' : face; }",
      'function wordOfFace(face) { return face; }');
    ok(mutated !== helpersChunk, 'OA-8a mutation applied (identity)');
    const W = makeWorld({ helpersChunk: mutated,
      selectedEngine: 'singbox' });
    ok(W.ctx.__engineOf('home') === 'mozilla',
      'OA-8 (ADV10-1 MUTATION) poisoned selection no longer heals to v2ray — OA-1 bites');
    W.ctx.__row(S1);
    W.kebab.onclick({ stopPropagation() {} });
    await W.menu[0].fn();
    ok(W.toggles[0] === 'singbox' &&
       W.ctx.store.selectedEngine === 'singbox',
      'OA-8b mutation resurrects kebab singbox persist+dead toggle — OA-2 bites');
  }

  /* ---- OA-9 MUTATION: emergency + hero re-exclude sing-box ---- */
  {
    const mutated = emergencyChunk.replace(
      "const faces = engine === 'v2ray' ? ['v2ray', 'singbox'] : [engine];",
      'const faces = [engine];');
    ok(mutated !== emergencyChunk, 'OA-9a mutation applied');
    const W = makeWorld({ selectedId: 'x1',
      emergencyChunk: mutated });
    W.ctx.__emergency('v2ray', new Error('boom'));
    const b = W.ctx.document.body.children[0].children[0].children
      .find((c) => c.textContent === 'Try next best config');
    await b.onclick();
    ok(W.ctx.store.selectedProfileId !== 's1',
      'OA-9 (ADV10-2 MUTATION) sing-box invisible to emergency walk — OA-6 bites');
    const mutatedPage = enginePageChunk.replace(
      "profiles.filter(p => p.engine === 'v2ray' || p.engine === 'singbox')",
      "profiles.filter(p => p.engine === 'v2ray')");
    ok(mutatedPage !== enginePageChunk, 'OA-9b mutation applied');
    const W2 = makeWorld({ screen: 'v2ray',
      enginePageChunk: mutatedPage });
    W2.ctx.__enginePage();
    ok(W2.heroSubs[0].startsWith('1 config(s)'),
      'OA-9c (ADV10-2 MUTATION) hero count drops sing-box — OA-5b bites');
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.log('HARNESS ERROR: ' + (e && e.stack || e));
  process.exit(1);
});
