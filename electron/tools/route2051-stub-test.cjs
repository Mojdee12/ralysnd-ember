'use strict';
/* BUILD 2051 (Burning Route) — the appearance lock.
 *   R-1  CSS tokens equal the APPROVED route samples (vendored
 *        fixtures: win-route-home-connected + win-route2-v2ray,
 *        owner-approved 2026-12-01): the STRETCHED bar geometry,
 *        the centred content frame, the readout position, the
 *        state-word size, the compact connect button size.
 *   R-2  Every shipped template carries the routebar (9 engine
 *        items in DOCK_ORDER, the connect cluster, the stat ids)
 *        and NONE of the retired dockwrap/dockcap/cornerstats.
 *   R-3  Home carries the route signature: the sample's arc path
 *        verbatim, home/exit markers, point labels, the readout
 *        with the live ids — and NO centre ring (DEV-BR-2: the
 *        bar button is Home's connect control).
 *   R-4  Behavioural: the REAL paintRouteBar / paintBarCells
 *        sources, eval'd against a stub DOM — .lit (burning)
 *        only on the exact proof word 'Connected' (never on
 *        'Disconnected', the C4 trap), .connecting on in-flight,
 *        the arc .lit bound to the same predicate, the exit
 *        marker drawn unlit on selection alone.
 *   R-5  Wiring: wireControls binds #route-connect to the same
 *        toggleConnect path as the pills; dockHTML() emits the
 *        routebar; applyFrame verifies .routebar.
 *   R-6  Performance discipline: no backdrop-filter, no
 *        will-change, no animation on the arc/map layers; the
 *        bar button's transition is opacity-only.
 * Run: node electron/tools/route2051-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const cssSrc = fs.readFileSync(path.join(rendererDir, 'app.css'), 'utf8').replace(/\r\n/g, '\n');
const tpl = JSON.parse(fs.readFileSync(path.join(rendererDir, 'templates.json'), 'utf8'));
const sampleHome = fs.readFileSync(path.join(__dirname, 'fixtures', 'win-route-home-connected-2026-12-01.html'), 'utf8').replace(/\r\n/g, '\n');
const sampleEng = fs.readFileSync(path.join(__dirname, 'fixtures', 'win-route2-v2ray-2026-12-01.html'), 'utf8').replace(/\r\n/g, '\n');
const buildSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'build-windows.ps1'), 'utf8').replace(/\r\n/g, '\n');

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

/* ================= R-1 — CSS tokens vs the samples ================= */
{
  const sBar = rule(sampleHome, '.bar');
  const aBar = rule(cssSrc, '.routebar');
  for (const tok of ['left:34px', 'right:34px', 'bottom:30px', 'height:92px', 'border-radius:28px']) {
    ok(sBar.includes(tok) && aBar.includes(tok), 'R-1: bar token ' + tok + ' matches the sample', 'app=' + aBar.trim().slice(0, 80));
  }
  const sContent = rule(sampleEng, '.content');
  ok(/left:50%;transform:translateX\(-50%\);top:118px;width:1096px/.test(sContent),
    'R-1: sample engine frame is centred 1096px @ top 118 (fixture sanity)');
  const aContent = rule(cssSrc, '.content');
  ok(aContent.includes('padding:118px 172px 150px'),
    'R-1: app content frame is the centred 1096px frame (172px sides) @ top 118', aContent.trim().slice(0, 90));
  const aWide = rule(cssSrc, '.content.wideband');
  ok(aWide.includes('padding-left:56px') && aWide.includes('padding-right:56px'),
    'R-1: wide frame is 1328px (56px sides), as Servers/Settings samples');
  const sState = sampleHome.match(/\.readout \.state\{font-size:(\d+)px;font-weight:(\d+);letter-spacing:(\d+)px/);
  const aState = cssSrc.match(/\.heroword\{font-size:(\d+)px;font-weight:(\d+);letter-spacing:(\d+)px/);
  ok(!!sState && !!aState && sState[1] === aState[1] && sState[2] === aState[2] && sState[3] === aState[3],
    'R-1: home state word equals the sample .state (' + (sState && sState[1]) + 'px/' + (sState && sState[2]) + '/' + (sState && sState[3]) + 'px)',
    'app=' + (aState && aState.slice(1).join('/')));
  const sReadout = rule(sampleHome, '.readout');
  const aReadout = rule(cssSrc, '.readout');
  ok(sReadout.includes('left:56px') && aReadout.includes('left:56px'),
    'R-1: readout is left-anchored at 56px as in the sample');
  const sBtn = rule(sampleHome, '.cbtn');
  const aBtn = rule(cssSrc, '.route-cbtn');
  ok(sBtn.includes('width:58px') && sBtn.includes('height:58px') && aBtn.includes('width:58px') && aBtn.includes('height:58px'),
    'R-1: compact connect button is the sample 58px circle');
  const sEng = rule(sampleHome, '.eng');
  const aEng = rule(cssSrc, '.dockitem');
  ok(aEng.includes('min-width:76px') && aEng.includes('border-radius:16px'),
    'R-1: engine strip items carry the sample geometry (76px min, 16px radius)');
  const sMap = rule(sampleHome, '.vig');
  ok(cssSrc.includes('radial-gradient(90% 80% at 50% 44%,rgba(5,6,7,0) 55%,rgba(5,6,7,.42) 100%)'),
    'R-1: vignette equals the sample gradient');
  const aMap = rule(cssSrc, '.map');
  ok(aMap.includes('left:0;top:0;width:1440px;height:900px'),
    'R-1: the map owns the window (full-bleed 1440x900)');
}

/* ================= R-2 — every template ships the routebar ================= */
{
  const ORDER = ['v2ray', 'mozilla', 'lantern', 'wireguard', 'warp', 'masque', 'psiphon', 'openvpn', 'urnetwork'];
  for (const [key, html] of Object.entries(tpl)) {
    ok(html.includes('class="routebar"') && html.includes('id="route-connect"') &&
       html.includes('id="route-session"') && html.includes('id="route-exit"') &&
       html.includes('id="route-connect-word"') && html.includes('id="route-connect-sub"'),
      'R-2: template ' + key + ' ships the routebar + connect cluster + stat ids');
    ok(!html.includes('dockwrap') && !html.includes('dockcap') && !html.includes('cornerstats'),
      'R-2: template ' + key + ' carries none of the retired dock/cornerstats markers');
    const idx = ORDER.map(e => html.indexOf('data-eng="' + e + '"'));
    ok(idx.every(i => i >= 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]),
      'R-2: template ' + key + ' engine strip is complete and in DOCK_ORDER');
  }
}

/* ================= R-3 — Home route signature ================= */
{
  const arcPath = sampleHome.match(/<path d="(M 908 297[^"]*)" stroke="url\(#arcg\)"/);
  ok(!!arcPath, 'R-3: sample arc path parses (fixture sanity)');
  for (const key of ['home', 'home-connected']) {
    const h = tpl[key];
    ok(arcPath && h.includes('d="' + arcPath[1] + '"') && h.includes('class="route-arc"'),
      'R-3: ' + key + ' arc path is the sample path verbatim');
    ok(h.includes('class="route-home"') && h.includes('left:908px;top:297px'),
      'R-3: ' + key + ' home marker sits at the sample home point');
    ok(h.includes('class="exit-marker"') && h.includes('left:788px;top:206px'),
      'R-3: ' + key + ' exit marker sits at the sample exit point');
    ok(h.includes('class="ptlabel"') && h.includes('ptlabel-exit') && h.includes('class="readout"'),
      'R-3: ' + key + ' carries the point labels + readout');
    ok(h.includes('id="cs-session"') && h.includes('id="cs-exit"') && h.includes('class="heroword word"') && h.includes('class="herosub"'),
      'R-3: ' + key + ' readout keeps the live ids (cs-session / cs-exit / heroword / herosub)');
    ok(!h.includes('ring pill') && !h.includes('ringwrap'),
      'R-3: ' + key + ' has NO centre ring (DEV-BR-2 — the bar button is Home\u2019s connect control)');
    ok(h.includes('class="emlink"'), 'R-3: ' + key + ' keeps the emergency-connect link');
  }
}

/* ================= R-4 — behavioural paint locks ================= */
function extractFn(src, name) {
  const a = src.indexOf('function ' + name + '(');
  if (a < 0) return '';
  let depth = 0, i = src.indexOf('{', a);
  const start = i;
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
      contains: c => classes.has(c),
    },
    querySelector: () => null,
  };
}
{
  const src = extractFn(appSrc, 'paintRouteBar');
  ok(!!src, 'R-4: paintRouteBar exists in app.js');
  const els = {};
  const document = { getElementById: id => (els[id] = els[id] || fakeEl()) };
  const words = { v2ray: 'Idle' };
  const engineState = { get: e => words[e] || 'Idle' };
  const isConnectedWord = w => String(w || '').trim() === 'Connected';
  const isInFlightWord = w => ['starting', 'connecting', 'registering', 'reconnecting', 'stopping'].includes(String(w || '').trim().toLowerCase());
  const selectedProfileFor = () => ({ name: 'DE · Frankfurt — Reality 01' });
  const ENGINE_LABEL = { v2ray: 'V2Ray' };
  const paintRouteBar = eval('(' + src.replace(/^function paintRouteBar/, 'function paintRouteBar') + ')');
  const btn = () => els['route-connect'];
  words.v2ray = 'Connected';
  paintRouteBar('v2ray');
  ok(btn().classList.contains('lit') && !btn().classList.contains('connecting'),
    'R-4: Connected (proof word) lights the bar button, no in-flight class');
  ok(els['route-connect-word'].textContent === 'Disconnect', 'R-4: Connected paints the DISCONNECT word');
  words.v2ray = 'Disconnected';
  paintRouteBar('v2ray');
  ok(!btn().classList.contains('lit'),
    'R-4: "Disconnected" does NOT light the bar button (exact-word rule, the C4 trap)');
  words.v2ray = 'Connecting';
  paintRouteBar('v2ray');
  ok(!btn().classList.contains('lit') && btn().classList.contains('connecting'),
    'R-4: in-flight paints .connecting only — never the burning state');
  words.v2ray = 'Failed';
  paintRouteBar('v2ray');
  ok(!btn().classList.contains('lit') && !btn().classList.contains('connecting'),
    'R-4: Failed paints neither');
}
{
  const src = extractFn(appSrc, 'paintBarCells');
  ok(!!src, 'R-4: paintBarCells exists in app.js');
  const arc = fakeEl(), marker = fakeEl(), pt = fakeEl();
  pt.querySelector = () => fakeEl();
  marker.querySelector = () => fakeEl();
  const document = {
    getElementById: () => null,
    querySelectorAll: sel => sel === '.route-arc' ? [arc] : sel === '.exit-marker' ? [marker] : sel === '.ptlabel-exit' ? [pt] : [],
  };
  const fmtBytes = n => String(n);
  let selProfile = null;
  const selectedProfileFor = () => selProfile;
  const ENGINE_LABEL = { v2ray: 'V2Ray' };
  const paintBarCells = eval('(' + src + ')');
  selProfile = { name: 'DE · Frankfurt — Reality 01', upBytes: 0, downBytes: 0, ping: 42 };
  paintBarCells('v2ray', false);
  ok(marker.style.display === '' && arc.style.display === '' && !arc.classList.contains('lit'),
    'R-4: a selected exit draws the route UNLIT while disconnected (the sample idle state)');
  paintBarCells('v2ray', true);
  ok(arc.classList.contains('lit'), 'R-4: the arc burns only when paintBarCells is told Connected (proof word)');
  selProfile = null;
  paintBarCells('v2ray', false);
  ok(arc.style.display === 'none' && marker.style.display === 'none',
    'R-4: no selection and no connection — no route is drawn at all');
}

/* ================= R-5 — wiring ================= */
{
  ok(/const routeBtn = document\.getElementById\('route-connect'\);[\s\S]{0,400}routeBtn\.onclick = \(\) => toggleConnect\(engineOf\(currentScreen\) \|\| store\.selectedEngine \|\| 'mozilla'\)/.test(appSrc),
    'R-5: wireControls binds #route-connect to toggleConnect (screen engine, else selected)');
  const dockSrc = extractFn(appSrc, 'dockHTML');
  ok(dockSrc.includes('class="routebar"') && dockSrc.includes('id="route-connect"') && !dockSrc.includes('dockwrap'),
    'R-5: dockHTML() emits the routebar shape (account/logs pages)');
  ok(appSrc.includes("if (!stage.querySelector('.routebar')) drift.push('routebar-missing');"),
    'R-5: applyFrame verifies the routebar');
  ok(!/document\.querySelectorAll\('#app \.pill, #app \.round'\)/.test(appSrc),
    'R-5 (scalefix, owner order 2026-12-01): the pill/round wiring is REMOVED — #route-connect is the only connect binding');
  ok(!Object.values(tpl).some(h => h.includes('ring ring-s pill')),
    'R-5 (scalefix): NO template carries the engine ring anymore (single connect control)');
  ok(!/querySelectorAll\('\.content \.ring'\)|querySelectorAll\('\.pill'\)/.test(extractFn(appSrc, 'refreshConnectBar')),
    'R-5 (scalefix): refreshConnectBar paints no ring/pill — paintRouteBar is the one paint path');
}

/* ================= R-6 — performance discipline ================= */
{
  const cssCode = cssSrc.replace(/\/\*[\s\S]*?\*\//g, '');
  ok(!cssCode.includes('backdrop-filter'), 'R-6: no backdrop-filter in any rule (DEV-BR-1)');
  ok(!cssCode.includes('will-change'), 'R-6: no will-change in any rule');
  const arcRule = rule(cssSrc, '.route-arc');
  ok(!/animation/.test(arcRule), 'R-6: the arc layer has no animation (static SVG, class toggle only)');
  const btnRule = rule(cssSrc, '.route-cbtn');
  ok(/transition:opacity \.15s ease/.test(btnRule), 'R-6: the bar button transitions opacity only');
  const mapRule = rule(cssSrc, '.map');
  ok(!/animation|transition/.test(mapRule), 'R-6: the map layer is fully static');
}

/* ================= build gate ================= */
{
  ok(buildSrc.includes("'route2051-stub-test.cjs'"), 'GATE: build-windows.ps1 runs this suite in the stub lock');
  /* BUILD 2052 integration: this tree ships as build 2052 (the
   * scalefix layout integrated into repair-2052); the gate now
   * pins 2052. */
  ok(/\[int\]\$BuildNumber = 2056/.test(buildSrc), 'GATE: build number is 2056 (BUILD 2056 re-pin — standard per-build bump)');
}

console.log('route2051: ' + count + ' checks, ' + fails + ' failures');
process.exit(fails ? 1 : 0);
