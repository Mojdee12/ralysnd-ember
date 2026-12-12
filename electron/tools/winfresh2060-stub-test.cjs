'use strict';
/* BUILD 2060 win-fresh ("Control Deck") — the appearance lock.
 *   Owner-approved 2026-12-10 ~19:48 Tehran («تایید دادم کسخل دیگه»):
 *   the win-fresh samples (vendored fixture:
 *   winfresh-home-2026-12-10.html — all 8 pages share one
 *   stylesheet). Solid 232px left rail, flat panels, rectangular
 *   controls, map only as one 252px card on Home.
 *   W-1  CSS tokens equal the APPROVED win-fresh sample: the
 *        :root tokens verbatim, the rail geometry (232px,
 *        #0E0E10), the panel (161618 / 1px 26262A / 14px radius),
 *        the orange Connect, the 30px page title, the 1440x900
 *        stage.
 *   W-2  Every shipped template carries the rail + main shell
 *        (3 engine items in DOCK_ORDER, nav groups ENGINES + APP,
 *        the rail footer with the live status ids) and NONE of
 *        the retired topstrip / floatcard / botshade / route-arc.
 *   W-3  Home carries the Control Deck signature: ONE contained
 *        252px map card with the caption chip — never a
 *        background, never an arc, never a marker.
 *   W-4  Behavioural: the REAL paintRouteBar / paintBarCells
 *        sources, eval'd against a stub DOM — .lit (orange)
 *        only on the exact proof word 'Connected' (never on
 *        'Disconnected', the C4 trap), .connecting on in-flight,
 *        the map card .lit bound to the same predicate, its
 *        caption carrying the route text.
 *   W-5  Wiring: wireControls binds #route-connect to the same
 *        toggleConnect path; railHTML() emits the rail + main
 *        shell; applyFrame verifies .rail + .main + .brand and
 *        flags every retired marker. Every sample header action
 *        is bound to a real effect (contract T23).
 *   W-6  Performance discipline: no backdrop-filter, no
 *        will-change, transitions opacity-only, the map card
 *        fully static.
 *   W-7  Content gates: no "Rayan Vakili", no "Ping All" /
 *        "Test All" in shipped surfaces, subs2 content on the
 *        V2Ray page (built-in DarkPX + Ermao, per-group Ping),
 *        armanlife credit + per-row pings on Mozilla, no Data &
 *        privacy / Licences / About on Account, English UI with
 *        Latin digits only.
 *
 * route2051 -> winfresh2060 lock mapping (full table in
 * build2060-appearance-build-log.md):
 *   R-1 (TOPSTRIP tokens) RETIRED — superseded by W-1 (rail /
 *       panel tokens). The topstrip/floatcard geometry it pinned
 *       no longer exists.
 *   R-2 (topstrip+floatcard per template) RETIRED — replaced by
 *       W-2 (rail + main shell per template).
 *   R-3 (arc/markers) RETIRED — replaced by W-3 (252px map
 *       card + caption). The arc path verbatim check is gone
 *       with the arc itself.
 *   R-4 (paint behaviour) RE-EXPRESSED as W-4: the same
 *       exact-word liveness rule (.lit only on 'Connected',
 *       .connecting on in-flight, never on 'Disconnected' /
 *       'Failed'), now painting the Connect button, the Home
 *       pill + status panel, and the map card's .lit.
 *   R-5 (wiring) RE-EXPRESSED as W-5: the same single connect
 *       control (#route-connect -> toggleConnect), now built
 *       by railHTML() and verified by applyFrame() against
 *       the rail shell.
 *   R-6 (performance) CARRIED OVER as W-6: the blur ban,
 *       will-change ban and opacity-only transitions still
 *       apply; the arc/map layers are now the map card.
 *   W-9  Rail footer version line one line (BUILD 2065 C-1):
 *        .ver tracking 1px + nowrap, sample size/colour/card
 *        geometry untouched, one .ver per template + railHTML.
 * Run: node electron/tools/winfresh2060-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const cssSrc = fs.readFileSync(path.join(rendererDir, 'app.css'), 'utf8').replace(/\r\n/g, '\n');
const profilesSrc = fs.readFileSync(path.join(rendererDir, 'profiles.js'), 'utf8').replace(/\r\n/g, '\n');
const tpl = JSON.parse(fs.readFileSync(path.join(rendererDir, 'templates.json'), 'utf8'));
const sampleFresh = fs.readFileSync(path.join(__dirname, 'fixtures', 'winfresh-home-2026-12-10.html'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const rule = (src, sel) => {
  const m = src.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}'));
  return m ? m[1] : '';
};
function extractFn(src, name) {
  const a = src.indexOf('function ' + name + '(');
  if (a < 0) return '';
  let depth = 0, i = src.indexOf('{', a);
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (!depth) return src.slice(a, i + 1); }
  }
  return '';
}
function fakeEl() {
  const classes = new Set();
  return {
    style: {}, textContent: '', innerHTML: '',
    classList: {
      toggle: (c, on) => { on ? classes.add(c) : classes.delete(c); },
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c),
    },
    querySelector: () => null,
    closest: () => null,
  };
}
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');

/* ================= W-1 — CSS tokens vs the sample ================= */
{
  const sCss = sampleFresh.match(/<style>([\s\S]*?)<\/style>/)[1];
  const sRoot = rule(sCss, ':root');
  const aRoot = rule(cssSrc, ':root');
  const norm = s => s.replace(/\s+/g, '');
  for (const tok of ['--bg:#0B0B0D', '--rail:#0E0E10', '--panel:#161618', '--line:#26262A', '--orange:#FF7A29', '--green:#3ED598', '--amber:#FFB347', '--red:#FF6B5E']) {
    ok(norm(sRoot).includes(tok) && norm(aRoot).includes(tok), 'W-1: token ' + tok + ' matches the win-fresh sample :root');
  }
  const sRail = rule(sCss, '.rail'), aRail = rule(cssSrc, '.rail');
  for (const tok of ['width:232px', 'background:var(--rail)']) {
    ok(sRail.includes(tok) && aRail.includes(tok), 'W-1: rail token ' + tok + ' matches the sample', 'app=' + aRail.trim().slice(0, 80));
  }
  const sPanel = rule(sCss, '.panel'), aPanel = rule(cssSrc, '.panel');
  for (const tok of ['background:var(--panel)', 'border:1px solid var(--line)', 'border-radius:14px']) {
    ok(sPanel.includes(tok) && aPanel.includes(tok), 'W-1: panel token ' + tok + ' matches the sample');
  }
  const sBtnO = rule(sCss, '.btn-o'), aBtnO = rule(cssSrc, '.btn-o');
  ok(sBtnO.includes('background:var(--orange)') && aBtnO.includes('background:var(--orange)'),
    'W-1: solid orange Connect (.btn-o) matches the sample');
  const sH1 = rule(sCss, 'h1'), aH1 = rule(cssSrc, 'h1');
  ok(sH1.includes('font-size:30px') && aH1.includes('font-size:30px'),
    'W-1: page title is the sample 30px');
  const sApp = rule(sCss, '.app'), aApp = rule(cssSrc, '.app');
  ok(sApp.includes('width:1440px') && sApp.includes('height:900px') && aApp.includes('width:1440px') && aApp.includes('height:900px'),
    'W-1: stage is the sample 1440x900');
  const sSeg = rule(sCss, '.seg'), aSeg = rule(cssSrc, '.seg');
  ok(sSeg.includes('border-radius:9px') && aSeg.includes('border-radius:9px'),
    'W-1: segmented engine switch is the sample 9px rectangle (not round)');
  const sNitem = rule(sCss, '.nitem'), aNitem = rule(cssSrc, '.nitem');
  ok(sNitem.includes('border-left:3px solid transparent') && aNitem.includes('border-left:3px solid transparent'),
    'W-1: rail nav item carries the sample 3px active bar slot');
  const sMain = rule(sCss, '.main'), aMain = rule(cssSrc, '.main');
  ok(sMain.includes('padding:26px 30px 24px') && aMain.includes('padding:26px 30px 24px'),
    'W-1: content padding matches the sample');
  const aHeroWord = (cssSrc.match(/^\.heroword\{([^}]*)\}/m) || [])[1] || '';
  ok(aHeroWord.includes('text-transform:uppercase'),
    'W-1: the hero word renders all-caps like the sample (the live paint writes mixed-case words)');
  const sBig = rule(sCss, '.big'), aBig = rule(cssSrc, '.big');
  ok(sBig.includes('font-size:44px') && sBig.includes('font-weight:700') && aBig.includes('font-size:44px') && aBig.includes('font-weight:700'),
    'W-1: the big state word is the sample 44px/700');
}

/* ================= W-2 — every template ships the rail shell ================= */
{
  const ORDER = ['mozilla', 'lantern', 'v2ray']; // the sample's RAIL order (NOT DOCK_ORDER — the engine-logic order, pinned by repair2047)
  for (const [key, html] of Object.entries(tpl)) {
    ok(html.includes('class="rail"') && html.includes('class="main"') && html.includes('class="brand"') && html.includes('EMBER'),
      'W-2: template ' + key + ' ships the rail + main shell + brand');
    ok(html.includes('<div class="sec">Engines</div>') && html.includes('<div class="sec">App</div>'),
      'W-2: template ' + key + ' nav is grouped ENGINES + APP');
    ok(html.includes('id="rail-status-word"') && html.includes('id="rail-status-sub"'),
      'W-2: template ' + key + ' rail footer carries the live status ids');
    ok(!html.includes('topstrip') && !html.includes('floatcard') && !html.includes('botshade') &&
       !html.includes('route-arc') && !html.includes('exit-marker') && !html.includes('dockwrap') &&
       !html.includes('dockcap') && !html.includes('cornerstats') && !html.includes('route-float') &&
       !html.includes('class="titlebar"'),
      'W-2: template ' + key + ' carries none of the retired topstrip/floatcard markers');
    const idx = ORDER.map(e => html.indexOf('data-eng="' + e + '"'));
    ok(idx.every(i => i >= 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]),
      'W-2: template ' + key + ' engine strip is complete and in DOCK_ORDER');
  }
  ok(tpl.home === tpl['home-connected'], 'W-2: home and home-connected are identical markup (live paint produces the connected state)');
  for (const key of ['home', 'home-connected', 'v2ray', 'mozilla', 'lantern']) {
    ok(tpl[key].includes('id="route-connect"') && tpl[key].includes('id="route-connect-word"'),
      'W-2: ' + key + ' carries the single rectangular Connect control');
  }
  for (const key of ['servers', 'settings']) {
    ok(!tpl[key].includes('id="route-connect"'),
      'W-2: ' + key + ' has no Connect control by design (connect lives on Home / engine pages; the rail footer shows status)');
  }
}

/* ================= W-3 — Home map signature ================= */
{
  for (const key of ['home', 'home-connected']) {
    const h = tpl[key];
    ok(h.includes('class="mapcard"') && h.includes('style="height:252px"') && h.includes('id="map-cap"'),
      'W-3: ' + key + ' map is ONE contained 252px card with the caption chip');
    ok(h.includes('id="home-proof"') && h.includes('id="home-fastest"') && h.includes('id="home-selected"'),
      'W-3: ' + key + ' carries the selected-config / fastest-3 / proof mounts');
    ok(!h.includes('route-home') && !h.includes('ptlabel') && !h.includes('class="readout"') && !h.includes('ring pill') && !h.includes('ringwrap'),
      'W-3: ' + key + ' has NO arc, NO markers, NO readout, NO centre ring');
  }
  for (const key of ['v2ray', 'mozilla', 'lantern', 'servers', 'settings']) {
    ok(!tpl[key].includes('class="mapcard"'), 'W-3: ' + key + ' has no map card (Home only)');
  }
  ok(!/\.map\s*\{[^}]*left:0;top:0;width:1440px/.test(cssSrc),
    'W-3: no full-bleed map rule in shipped CSS');
}

/* ================= W-4 — behavioural paint locks ================= */
{
  const src = extractFn(appSrc, 'paintRouteBar');
  ok(!!src, 'W-4: paintRouteBar exists in app.js');
  const els = {};
  const document = { getElementById: id => (els[id] = els[id] || fakeEl()) };
  const words = { v2ray: 'Idle' };
  const engineState = { get: e => words[e] || 'Idle' };
  const isConnectedWord = w => String(w || '').trim() === 'Connected';
  const isInFlightWord = w => ['starting', 'connecting', 'registering', 'reconnecting', 'stopping'].includes(String(w || '').trim().toLowerCase());
  const selectedProfileFor = () => ({ name: 'DE · Frankfurt — Reality 01' });
  const connectedProfileFor = selectedProfileFor; // ADV11-1 session=selected here
  const ENGINE_LABEL = { v2ray: 'V2Ray' };
  const paintRouteBar = eval('(' + src + ')');
  const btn = () => els['route-connect'];
  words.v2ray = 'Connected';
  paintRouteBar('v2ray');
  ok(btn().classList.contains('lit') && !btn().classList.contains('connecting'),
    'W-4: Connected (proof word) lights the Connect button, no in-flight class');
  ok(els['route-connect-word'].textContent === 'Disconnect', 'W-4: Connected paints the DISCONNECT word');
  ok(els['home-pill'].className === 'pill ok' && els['home-status-panel'].classList.contains('lit'),
    'W-4: Connected lights the Home pill + status panel too');
  words.v2ray = 'Disconnected';
  paintRouteBar('v2ray');
  ok(!btn().classList.contains('lit') && els['route-connect-word'].textContent === 'Connect' && els['home-pill'].className === 'pill off',
    'W-4: "Disconnected" does NOT light anything (exact-word rule, the C4 trap)');
  words.v2ray = 'Connecting';
  paintRouteBar('v2ray');
  ok(!btn().classList.contains('lit') && btn().classList.contains('connecting') && els['home-pill'].className === 'pill warn',
    'W-4: in-flight paints .connecting / warn only — never the orange state');
  words.v2ray = 'Failed';
  paintRouteBar('v2ray');
  ok(!btn().classList.contains('lit') && !btn().classList.contains('connecting'),
    'W-4: Failed paints neither');
}
{
  const src = extractFn(appSrc, 'paintBarCells');
  ok(!!src, 'W-4: paintBarCells exists in app.js');
  ok(!src.includes('.route-arc') && !src.includes('.exit-marker') && !src.includes('.ptlabel-exit'),
    'W-4: paintBarCells paints no arc/marker/label (the route signature is retired)');
  const mapCard = fakeEl();
  const cap = fakeEl();
  cap.closest = () => mapCard;
  const sess = fakeEl();
  sess.querySelector = () => ({ textContent: '00:00:00' });
  const els = { 'map-cap': cap, 'cs-session': sess, 'route-session': fakeEl(), 'cs-exit': fakeEl(), 'route-exit': fakeEl() };
  const document = {
    getElementById: id => els[id] || null,
    querySelector: sel => (sel === '.mapcard' ? mapCard : null),
  };
  const fmtBytes = n => String(n);
  const esc = s => String(s);
  // P21: paintBarCells now renders exits via cityCountryOf — mirror
  // the shipped helper in this eval scope (same derivation).
  const countryCodeOf = (p) => { const m = /^([a-z]{2})\d/i.exec(((p && p.address) || '').split('.')[0] || ''); return m ? m[1].toUpperCase() : ''; };
  const cityCountryOf = (p) => { const c = countryCodeOf(p); const city = String((p && p.name) || '').split(' — ')[0]; return c ? city + ', ' + c : city; };
  // P22: paintBarCells also resolves the live member — in this eval
  // scope the subs are unavailable, so the stub returns null (the
  // fallback path: the store profile's own .ping).
  const liveProfileOf = () => null;
  const selProfile = { name: 'DE · Frankfurt — Reality 01', upBytes: 0, downBytes: 0, ping: 42 };
  const selectedProfileFor = () => selProfile;
  const connectedProfileFor = selectedProfileFor; // ADV11-1
  const ENGINE_LABEL = { v2ray: 'V2Ray' };
  const paintBarCells = eval('(' + src + ')');
  paintBarCells('v2ray', true);
  ok(mapCard.classList.contains('lit') && cap.innerHTML.includes('Route lit'),
    'W-4: Connected lights the map card and its caption says Route lit');
  paintBarCells('v2ray', false);
  ok(!mapCard.classList.contains('lit') && cap.innerHTML.includes('not lit'),
    'W-4: disconnected leaves the map card unlit and the caption says not lit');
}

/* ================= W-5 — wiring ================= */
{
  /* BUILD 2067 OA (ADV10-1) + QA re-pin (ADV12-1): the
   * fallback is the Home/global derivation — live/in-flight
   * engine, else the word-mapped selection, never raw. */
  ok(/const routeBtn = document\.getElementById\('route-connect'\);[\s\S]{0,600}routeBtn\.onclick = \(\) => toggleConnect\(engineOf\(currentScreen\) \|\| homeWordEngine\(\)\)/.test(appSrc),
    'W-5: wireControls binds #route-connect to toggleConnect (screen engine, else live/selected)');
  const railSrc = extractFn(appSrc, 'railHTML');
  ok(railSrc.includes('class="rail"') && railSrc.includes('class="brand"') &&
     railSrc.includes("['mozilla', 'lantern', 'v2ray']") &&
     !railSrc.includes('topstrip') && !railSrc.includes('floatcard'),
    'W-5: railHTML() emits the rail in the sample order (account/logs pages)');
  const shellSrc = extractFn(appSrc, 'shellHTML');
  ok(shellSrc.includes('class="main"') && shellSrc.includes('railHTML('),
    'W-5: shellHTML() wraps the rail with the .main content column');
  ok(appSrc.includes("if (!stage.querySelector('.rail')) drift.push('rail-missing');") &&
     appSrc.includes("if (!stage.querySelector('.main')) drift.push('main-missing');") &&
     appSrc.includes("if (stage.querySelector('.topstrip')) drift.push('topstrip-retired');") &&
     appSrc.includes("if (stage.querySelector('.floatcard')) drift.push('floatcard-retired');") &&
     appSrc.includes("if (stage.querySelector('.route-arc')) drift.push('route-arc-retired');"),
    'W-5: applyFrame verifies the rail shell and flags every retired marker');
  ok(!/document\.querySelectorAll\('#app \.pill, #app \.round'\)/.test(appSrc),
    'W-5 (scalefix, owner order 2026-12-01): the pill/round wiring is REMOVED — #route-connect is the only connect binding');
  ok(!Object.values(tpl).some(h => h.includes('ring ring-s pill')),
    'W-5 (scalefix): NO template carries the engine ring anymore (single connect control)');
  ok(!/querySelectorAll\('\.content \.ring'\)|querySelectorAll\('\.pill'\)/.test(extractFn(appSrc, 'refreshConnectBar')),
    'W-5 (scalefix): refreshConnectBar paints no ring/pill — paintRouteBar is the one paint path');
  for (const a of ['refresh-status', 'choose-server', 'mozilla-refresh-pings', 'guardian-test', 'reset-defaults']) {
    ok(appSrc.includes('[data-action="' + a + '"]'),
      'W-5: header action ' + a + ' is bound to a real effect (no dead button, contract T23)');
  }
  ok(!!extractFn(appSrc, 'wireAccountPage'), 'W-5: wireAccountPage exists (Account actions are wired)');
}

/* ================= W-6 — performance discipline ================= */
{
  const cssCode = cssSrc.replace(/\/\*[\s\S]*?\*\//g, '');
  ok(!cssCode.includes('backdrop-filter'), 'W-6: no backdrop-filter in any rule (DEV-BR-1, carried over from R-6)');
  ok(!cssCode.includes('will-change'), 'W-6: no will-change in any rule');
  const transitions = [...cssCode.matchAll(/transition:([^;}]+)/g)].map(m => m[1].trim());
  ok(transitions.length > 0 && transitions.every(t => t.startsWith('opacity')),
    'W-6: every transition is opacity-only (' + transitions.length + ' rules)');
  const mapRule = rule(cssSrc, '.mapcard');
  ok(!/animation|transition/.test(mapRule), 'W-6: the map card is fully static');
}

/* ================= W-7 — content gates ================= */
{
  const shipped = [JSON.stringify(tpl), cssSrc, appSrc, profilesSrc];
  ok(!shipped.some(s => s.includes('Rayan Vakili')), 'W-7: no "Rayan Vakili" in shipped surfaces');
  ok(!/ping\s+all|test\s+all/i.test(JSON.stringify(tpl)) && !/ping\s+all|test\s+all/i.test(cssSrc),
    'W-7: no "Ping All" / "Test All" in templates or CSS');
  ok(!/Ping All|Test All/.test(appSrc), 'W-7: no "Ping All" / "Test All" string in app.js either');
  ok(profilesSrc.includes("id: 'builtin-darkpx'") && profilesSrc.includes("name: 'DarkPX'") &&
     profilesSrc.includes('https://sub.darkpx.workers.dev/all') &&
     profilesSrc.includes("id: 'builtin-ermao'") && profilesSrc.includes("name: 'Ermao'") &&
     profilesSrc.includes('https://www.ermao.net/sub/v2ray/ermao.net'),
    'W-7: built-in subs are DarkPX + Ermao (subs2 content, baked into profiles.js)');
  ok(tpl.v2ray.includes('id="v2ray-picker"') && tpl.v2ray.includes('id="v2ray-subs"'),
    'W-7: V2Ray page carries the picker mount + the groups mount');
  ok(appSrc.includes("getElementById('v2ray-picker')") && appSrc.includes('[data-subupdate]'),
    'W-7: paintV2raySubs renders the picker beside the seg and the groups below, with UPDATE');
  ok(tpl.mozilla.includes('armanlife') && tpl.mozilla.includes('Refresh pings') && !/ping all/i.test(tpl.mozilla),
    'W-7: Mozilla page credits armanlife and offers per-row "Refresh pings" (never "Ping all")');
  ok(!appSrc.includes('WARP is Android-only') && !/WARP as backup/i.test(JSON.stringify(tpl)),
    'W-7: no WARP-as-backup toggle or disabled backstop remains (BUILD 2063 H-4 remainder: wire-or-remove; WARP is Android-only, row absent)');
  ok(/Kill switch<\/div><div class="ds">Block traffic if the tunnel drops — guards V2Ray, Mozilla and Lantern sessions\.<\/div>/.test(tpl.lantern),
    'W-7: the Lantern page states the kill-switch coverage (V2Ray + Mozilla + Lantern, BUILD 2063 W-E)');
  const acctSrc = stripComments(extractFn(appSrc, 'accountHTML'));
  ok(acctSrc.includes('Ralysnd') && !acctSrc.includes('Data & privacy') && !acctSrc.includes('Licences') && !acctSrc.includes('About'),
    'W-7: Account page shows "Ralysnd" and NO Data & privacy / Licences / About card (owner order)');
  /* BUILD 2062 FIX (scan L-3): the sample's Edit profile header
   * button ships, wired to the Firefox account settings. */
  ok(acctSrc.includes('Edit profile') && acctSrc.includes('data-action="account-edit-profile"'),
    'W-7: Account page ships the Edit profile header button (L-3)');
  const setcards = (tpl.settings.match(/setcard/g) || []).length;
  /* BUILD 2062 FIX (Appearance-B): 15 -> 14 by design — the whole
   * "Traffic & groups" section was dropped (empty after pruning:
   * its rows moved to the kebab/per-sub Ping/DNS homes), and the
   * 14 kept cards are all still present. The count is pinned at 14
   * so a further silent drop fails here. */
  ok(setcards === 14, 'W-7: Settings keeps all 14 kept cards (Traffic & groups dropped whole by design in 2062, nothing else silently dropped)', 'found ' + setcards);
  ok(!/Traffic & groups/.test(tpl.settings), 'W-7: the dropped section is exactly Traffic & groups');
  ok(!/About/.test(tpl.settings) && /leaves behind/i.test(tpl.settings),
    'W-7: Settings has no About card and keeps the "What Ember leaves behind" strip');
  /* BUILD 2062 FIX (scan L-2): the 3-card descriptions are the
   * SAMPLE copy verbatim (win-fresh-settings-2026-12-10.html),
   * not paraphrases — including the kill-switch crash-survival
   * note, with the true V2Ray/Mozilla coverage kept after it. */
  for (const copy of ['Blocks all traffic if the tunnel drops. Reboot clears it.',
    'Never connects on its own unless you turn this on.',
    'Nothing auto-starts unless you turn this on.',
    'Per-app routing for V2Ray and Mozilla. Off by default.', // BUILD 2063 (O-2): row is live per-app routing now, copy states the truth
    'Live log of connects, drops and retries.',
    'No traffic leaks around the VPN.',
    'Nothing about a session survives closing the app.',
    'Interface language.', 'Black + ember orange.',
    'Kill switch note: the block is static']) {
    ok(tpl.settings.includes(copy), 'W-7: Settings copy is the sample verbatim: ' + copy);
  }
  ok(!/[\u0600-\u06FF\uFB50-\uFDFF\u06F0-\u06F9\u0660-\u0669]/.test(JSON.stringify(tpl)),
    'W-7: English UI, Latin digits only in the new templates');
}

/* ================= W-8 — Account Mozilla card is live-painted ================= */
{
  const acctSrc = stripComments(extractFn(appSrc, 'accountHTML'));
  ok(!acctSrc.includes('Signed in'),
    'W-8: Account Mozilla card carries no baked "Signed in" (BUILD 2060 coordinator fix — it is painted live)');
  ok(acctSrc.includes('acct-moz-pill') && acctSrc.includes('acct-moz-title') && acctSrc.includes('acct-moz-note'),
    'W-8: Account Mozilla card has live-paint hooks (pill/title/note ids)');
  ok(appSrc.includes('function paintAccountMozilla') && /paintAccountMozilla\(\)\.catch/.test(appSrc) && appSrc.includes('guardianStatus()'),
    'W-8: paintAccountMozilla paints the Account card from the core guardianStatus (same source as the Mozilla page)');
}

/* ================= W-9 — rail footer version line stays one line ================= */
{
  /* BUILD 2065 (C-1): at the sample's 1.5px tracking the line
   * "RALYSND EMBER · BUILD 2065" measures ~181px against the
   * footer card inner width of 177px (232 rail - 1 rail border - 24 margins - 28
   * padding - 2 border) and wrapped the build number onto a
   * second line. The fix is tracking-only (1px, ~168px) plus
   * nowrap; font size / colour / card geometry stay the sample's.
   * Stamp-agnostic: the coordinator bumps the build number. */
  const aVer = rule(cssSrc, '.railfoot .ver');
  ok(aVer.includes('white-space:nowrap'),
    'W-9: rail footer .ver is nowrap (build number can never wrap)', aVer.trim());
  ok(aVer.includes('letter-spacing:1px') && !aVer.includes('letter-spacing:1.5px'),
    'W-9: rail footer .ver tracking is 1px (fits the 177px card at BUILD 2065)', aVer.trim());
  ok(aVer.includes('font-size:10px') && aVer.includes('color:var(--faint)') && aVer.includes('margin-top:10px'),
    'W-9: rail footer .ver size/colour/spacing stay the approved sample values', aVer.trim());
  const aFoot = rule(cssSrc, '.railfoot');
  ok(aFoot.includes('margin:0 12px') && aFoot.includes('padding:14px'),
    'W-9: rail footer card geometry unchanged (no composition change)', aFoot.trim());
  const verRe = /<div class="ver">RALYSND EMBER &middot; BUILD \d{4}<\/div>/g;
  for (const [key, html] of Object.entries(tpl)) {
    ok((html.match(verRe) || []).length === 1,
      'W-9: template ' + key + ' carries exactly one rail .ver build line');
  }
  ok((appSrc.match(verRe) || []).length === 1,
    'W-9: railHTML() carries exactly one .ver build line (JS-rendered pages)');
}

/* ================= gate ================= */
{
  ok(!fs.existsSync(path.join(__dirname, 'route2051-stub-test.cjs')),
    'GATE: route2051-stub-test.cjs is deleted (the old look is retired, not left red)');
  ok(fs.existsSync(path.join(__dirname, 'fixtures', 'winfresh-home-2026-12-10.html')),
    'GATE: the win-fresh sample fixture is vendored');
}

console.log('winfresh2060: ' + count + ' checks, ' + fails + ' failures');
process.exit(fails ? 1 : 0);
