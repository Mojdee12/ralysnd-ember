'use strict';
/* Repair-2048M (BUILD 2048, employer-audit fix lane β) — locks for
 * A-4 / A-5 / A-6 / A-7 / A-9 / A-10(JS):
 *   A-4  Home hero type + ring position equal the APPROVED route
 *        values (the win-cs sample fixture retired with the
 *        2059 route2 re-pin) — app.css's .heroword / .ringwrap
 *        are pinned against the route values directly.
 *   A-5  templates.json SHIPS the win-fresh Control Deck frame
 *        (BUILD 2060 re-pin): the real render() path (real render
 *        + real applyFrame + real templates + real account/logs
 *        generators) paints a final DOM carrying the rail + main
 *        shell + brand and NONE of the retired topstrip /
 *        floatcard / botshade / route-arc markers, per screen;
 *        applyFrame is a verifying no-op whose drift alarm fires
 *        on a resurrected old frame.
 *   A-6  sign-in view identity, against the REAL main handlers:
 *        a stale close (the superseded flow's id) leaves the
 *        successor's window open; the matching close closes it;
 *        settle results carry the window's id.
 *   A-7  mainBaseNow: a current-base getter failure fails the
 *        sign-in flow with the listen-unverifiable error AND
 *        deletes the core session (no silent dashboardBase
 *        fallback).
 *   A-9  dialog dismissal is scoped to the sign-in kind: a
 *        generic emberPrompt survives dismissEmberDialog() (the
 *        render() path); a kind:'signin' prompt is dismissed.
 *   A-10 extractRail is deleted from app.js (zero callers).
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — Parts
 * B/C drive the REAL HTTP API server (shared http-stub-host.cjs)
 * with the fake core behind its mozillaDashboard dep; the
 * current-base getter, the view-close verb and the view-id
 * getter are http-api deps. A-6's main-side locks execute the
 * REAL main.js host functions (main-blocks.cjs) under stubs.
 * Run: node electron/tools/repair2048m-stub-test.cjs */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { startStubHost } = require('./http-stub-host.cjs');
const { loadMainBlocks } = require('./main-blocks.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const cssSrc = fs.readFileSync(path.join(rendererDir, 'app.css'), 'utf8').replace(/\r\n/g, '\n');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const httpApiSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'http-api.js'), 'utf8').replace(/\r\n/g, '\n');
const tpl = JSON.parse(fs.readFileSync(path.join(rendererDir, 'templates.json'), 'utf8').replace(/\r\n/g, '\n'));
/* The A-4 lock compares app.css against the APPROVED Center Stage home
 * sample. The sample's home is windows-parity/renders/ — outside this
 * repo — so a byte-identical copy is vendored beside this suite
 * (fixtures/); CI run 46355099244 crashed ENOENT on the out-of-repo path.
 * The sample is a frozen, owner-approved artifact; if it is ever
 * re-approved, refresh the fixture in the same commit. */
/* BUILD 2059: the A-4 sample read is gone — the win-cs sample
 * fixture was retired with the route2 re-pin (A-4 now pins the
 * route values directly); the fixture file is deleted with it. */

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function raceTimeout(p, ms) {
  let settled = false, val, err;
  Promise.resolve(p).then(v => { settled = true; val = v; }, e => { settled = true; err = e; });
  const t0 = Date.now();
  while (!settled && Date.now() - t0 < ms) await sleep(10);
  return { settled, val, err };
}
function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}

/* ================= A-4 — Home tokens equal the sample =================
 * RE-PINNED at BUILD 2060 win-fresh (owner-approved win-fresh
 * samples, 2026-12-10): the route4 readout .state (44px/200/11px)
 * is RETIRED with the route4 frame. The win-fresh hero word is
 * the sample's .big (44px/700/.5px, line-height 1), rendered
 * all-caps by a text-transform on .heroword (the live paint
 * writes mixed-case words). Home carries NO centre ring (the
 * Connect button is its connect control). */
{
  const big = cssSrc.match(/\.big\{font-size:(\d+)px;font-weight:(\d+);letter-spacing:([.\d]+)px;/);
  ok(!!big && big[1] === '44' && big[2] === '700' && big[3] === '.5',
    'A-4 (2060 win-fresh re-pin): .big equals the win-fresh sample hero word (44px/700/.5px)',
    'app=' + (big && big.slice(1).join('/')));
  ok(/^\.heroword\{[^}]*text-transform:uppercase/m.test(cssSrc),
    'A-4 (2060 win-fresh re-pin): .heroword renders all-caps like the sample');
  ok(!/\.ringwrap\{/.test(cssSrc) && !tpl.home.includes('ringwrap'),
    'A-4 (2051 re-pin): the centre ringwrap is GONE from CSS and the home template (route readout instead)');
}

/* ================= A-10 — extractRail deleted ================= */
ok(!/function extractRail\(/.test(appSrc),
  'A-10: extractRail() is deleted from app.js (zero callers, the rail it extracted no longer exists)');

/* BUILD 2059 Phase 2 scan-to-zero locks (F1/F2): the renderer's
 * bare calls must all resolve — node --check is syntax-only and
 * the A-5 harness used to stub the missing name away. F1:
 * stopUrPolling() died with the UR engine in Phase 1 but its
 * render() call survived, throwing on every render. F2:
 * engineLabel() was never defined (not even in 2058); the
 * toggleConnect "already stopping" path threw on it — the file's
 * own idiom is (ENGINE_LABEL[engine] || engine). The test strips
 * comments first: the fix comments name the dead identifiers on
 * purpose, and only a live CALL is a failure. */
const appSrcCode = appSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
ok(!/stopUrPolling\s*\(/.test(appSrcCode),
  'SCAN2059-F1: stopUrPolling is gone from app.js (UR polling died with the UR engine; render() must not call it)');
ok(!/engineLabel\s*\(/.test(appSrcCode),
  'SCAN2059-F2: engineLabel() is gone from app.js (never defined; use (ENGINE_LABEL[engine] || engine))');

/* ================= A-5 — the shipped frame, through the real render() ================= */
{
  /* Static truth first: every shipped template already IS the frame.
   * BUILD 2060 win-fresh re-pin: the Center Stage frame (brand +
   * topstrip + floatcard + botshade) is RETIRED — the frame is the
   * solid 232px left rail + the .main content column. The rejected
   * markers are now the retired topstrip / floatcard / botshade /
   * route-arc. */
  const ENGINES = ['v2ray', 'mozilla', 'lantern'];
  for (const [key, html] of Object.entries(tpl)) {
    ok(html.includes('class="rail"') && html.includes('class="main"') && html.includes('class="brand"'),
      'A-5: template ' + key + ' ships the rail + main shell + brand (2060 win-fresh re-pin)');
    ok(!html.includes('topstrip') && !html.includes('floatcard') && !html.includes('botshade') && !html.includes('route-arc'),
      'A-5: template ' + key + ' carries NONE of the retired topstrip / floatcard / botshade / route-arc markers');
    if (ENGINES.includes(key)) {
      ok(!html.includes('ring ring-s pill'), 'A-5 (2051 scalefix re-pin, owner order 2026-12-01): engine template ' + key + ' carries NO ring — the card button is the only connect control');
    }
  }
  ok(tpl.home.includes('class="mapcard"') && tpl.home.includes('id="map-cap"') && tpl.home.includes('id="home-selected"') && tpl.home.includes('id="home-fastest"') && !tpl.home.includes('route-arc') && !tpl.home.includes('emlink'),
    'A-5: home ships the 252px map card + caption + selected config + fastest list, no arc / no emergency link (2060 win-fresh re-pin)');
  /* BUILD 2062 FIX (B-5 grouped view): the flat .srvlist + static
   * .fchip chips + .insp inspector panel are gone by design — the
   * page ships a search box, a FILTER button (protocol menu), the
   * #srv-chips group chips (rendered by renderServersPage), and
   * the .srvgroups grouped panels; the inspector's actions live
   * in each row's kebab menu. The old markers must NOT return. */
  ok(tpl.servers.includes('class="search"') && tpl.servers.includes('srvgroups') && tpl.servers.includes('id="srv-chips"')
    && tpl.servers.includes('data-act="filter"') && tpl.servers.includes('data-act="addsub"')
    && !tpl.servers.includes('srvlist') && !tpl.servers.includes('fchip') && !tpl.servers.includes('insp'),
    'A-5: servers ships search + FILTER button + #srv-chips + grouped .srvgroups panels, no flat list / static chips / inspector (2062 B-5 re-pin)');

  /* The real render path under a string-backed DOM stub: the
   * stub answers class queries by scanning the painted HTML, so
   * applyFrame's verification reads the REAL final DOM string. */
  const classTokens = html => {
    const out = new Set();
    for (const m of html.matchAll(/class="([^"]*)"/g)) m[1].split(/\s+/).forEach(t => t && out.add(t));
    return out;
  };
  const fakeEl = html => ({
    _html: html,
    querySelector(sel) {
      const cls = sel.replace(/^\./, '');
      return classTokens(this._html).has(cls) ? {} : null;
    },
    querySelectorAll() { return []; },
  });
  const stage = fakeEl('');
  const appEl = { set innerHTML(v) { stage._html = v; }, get innerHTML() { return stage._html; } };
  const warnings = [];
  const chunks = [
    sliceOf(appSrc, 'const ENGINE_LABEL', 'let templates'),
    sliceOf(appSrc, 'function esc(s)', '\n}') + '\n}',
    sliceOf(appSrc, 'const DOCK_ORDER', '/* Session start per engine'),
    sliceOf(appSrc, 'function applyFrame()', '/* ---------- shared titlebar'),
    /* BUILD 2060 win-fresh: TITLEBAR_HTML is deleted with the
     * titlebar — chunk 4 is now the rail builders, which the
     * JS-rendered pages (account/logs) call instead. */
    sliceOf(appSrc, 'function railHTML(active)', 'function accountHTML()'),
    sliceOf(appSrc, 'function accountHTML()', 'function render()'),
    sliceOf(appSrc, 'function logsHTML()', 'function fillLogs()'),
    sliceOf(appSrc, 'function render()', '// The stage is a fixed 1440x900 composition'),
  ];
  chunks.forEach((c, i) => ok(c.length > 30, 'A-5: app.js render-path chunk ' + i + ' extracted', 'len=' + c.length));
  const prelude = `
    let templates = ${JSON.stringify(tpl)};
    let store = {}, meta = {}, currentScreen = 'home';
    let pendingCardScroll = null;
    const CTRLS = {};
    const engineState = { set() {}, get() { return 'Idle'; } };
    const console = { warn: (...a) => warnings.push(a.join(' ')) };
    const location = { hash: '#/home' };
    const window = { innerWidth: 1440, innerHeight: 900, addEventListener() {} };
    const document = {
      getElementById: id => (id === 'app' ? appEl : null),
      querySelector: sel => (sel === '#app .stage' ? stage : (sel === '.stage' ? stage : null)),
      querySelectorAll: () => [],
    };
    function route() { return location.hash.replace('#/', '') || 'home'; }
    /* BUILD 2059 Phase 2 scan-to-zero lock (F1): NO stopUrPolling
     * stub here — the real render() must not call it. It was the
     * UR engine's poll stopper; Phase 1 deleted its definition
     * with UrEngineController but left the call in render(), so
     * every render threw ReferenceError and boot failed. If this
     * suite's render() throws on an undefined name, the lock
     * caught a resurrected dead call — restore the stub NEVER;
     * delete the call instead. */
    function captureScrollState() { return {}; }
    function restoreScrollState() {}
    function fitStage() {}
    function wireRail() {} function wireTopbar() {} function wireWindowControls() {}
    function wireControls() {} function refreshRailStates() {} function refreshConnectBar() {}
    function refreshServiceBar() {} function scrollToCard() {}
    function dismissEmberDialog() {}
  `;
  let renderFn = null;
  try {
    renderFn = new Function('stage', 'appEl', 'warnings',
      prelude + '\n' + chunks.join('\n') + '\nreturn { render, applyFrame, getScreen: () => currentScreen, setHash: h => { location.hash = h; } };')(stage, appEl, warnings);
  } catch (e) { ok(false, 'A-5: the real render path evaluates under the harness', String(e && e.stack || e)); }
  if (renderFn) {
    const screens = [...Object.keys(tpl), 'account', 'logs'];
    for (const scr of screens) {
      warnings.length = 0;
      renderFn.setHash('#/' + scr);
      renderFn.render();
      const finalHtml = stage._html;
      ok(renderFn.getScreen() === scr && finalHtml.includes('class="rail"') && finalHtml.includes('class="main"') && finalHtml.includes('class="brand"'),
        'A-5: render(' + scr + ') final DOM carries the frame (rail + main shell + brand)',
        'screen=' + renderFn.getScreen());
      ok(!finalHtml.includes('topstrip') && !finalHtml.includes('floatcard') && !finalHtml.includes('botshade') && !finalHtml.includes('route-arc'),
        'A-5: render(' + scr + ') final DOM has NONE of the retired topstrip / floatcard / botshade / route-arc markers');
      ok(warnings.length === 0, 'A-5: applyFrame verification is silent on the shipped ' + scr + ' frame', warnings.join(';'));
    }
    /* The drift alarm: a resurrected old frame is NAMED, not mutated away.
     * BUILD 2060 win-fresh re-pin: the drifted DOM below carries a
     * rail but no main column and no brand — applyFrame names
     * exactly those two missing markers. */
    warnings.length = 0;
    stage._html = '<div class="rail"></div><div class="bar"></div>';
    renderFn.applyFrame();
    ok(warnings.length === 1 && /main-missing/.test(warnings[0]) && /brand-missing/.test(warnings[0]),
      'A-5: applyFrame names frame drift (main / brand missing) instead of silently mutating it away',
      warnings.join(';'));
    ok(stage._html === '<div class="rail"></div><div class="bar"></div>',
      'A-5: applyFrame is a no-op — it did not mutate the drifted DOM');
  }
}

/* ================= Parts B/C — controllers under modelled bridges ================= */
const AUTH_URL = 'https://accounts.firefox.com/oauth/authorize?client_id=a2270f727f45f648&state=ST8';
const S = {
  deletes: [], viewCloseArgs: [],
  signInPolls: 0, advanceAfterPolls: 3, viewSettled: {}, ensureCoreFail: false,
};
async function httpLocalImpl(method, p) {
  const j = (status, json) => ({ status, json, text: '' });
  if (method === 'POST' && p === '/api/signin') return j(202, { id: 'sess1', step: 'need_browser', auth_url: AUTH_URL, message: "Sign in on Mozilla's page" });
  if (method === 'GET' && p === '/api/signin/sess1') {
    S.signInPolls++;
    const done = S.signInPolls >= S.advanceAfterPolls;
    return j(200, { id: 'sess1', step: done ? 'done' : 'need_browser', auth_url: done ? '' : AUTH_URL,
      message: done ? 'Account added' : "Sign in on Mozilla's page",
      email: done ? 'rayan@example.com' : '', account_id: done ? 'acc1' : '' });
  }
  if (method === 'DELETE' && p === '/api/signin/sess1') { S.deletes.push(p); return j(200, { cancelled: true }); }
  if (method === 'GET' && p === '/api/status') return j(200, { state: { phase: 'off' }, accounts: { total: 0 } });
  return j(404, { error: 'unknown route ' + p });
}
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true },
};
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: async (method) => (method === 'proc.state' ? { running: true } : { ok: true }),
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    mozillaRecordedListen: async () => null,
    mozillaAdoptRecordedListen: async () => ({ ok: false }),
    /* BUILD 2060 (D-I5): the current-base getter is RETIRED —
     * the renderer no longer aims dashboard calls at a port,
     * so no getter exists to fail; the A-7 failure leg below
     * drives ensure-core instead. */
    mozillaEnsureCore: async () => S.ensureCoreFail
      ? { ok: false, problem: 'notAnswering', error: 'no Mozilla core answers at the recorded listen' }
      : { ok: true, base: 'http://127.0.0.1:10820', owned: true },
    mozillaClearSignInStorage: async () => true,
    mozillaDashboard: async (opts) => httpLocalImpl(opts.method, opts.path),
    startSignInView: () => ({ viewId: 42 }),
    /* BUILD 2060: the view is known (id 42) — it stays pending
     * until the test settles it via S.viewSettled. */
    waitSignInResult: async (viewId) => (viewId in S.viewSettled
      ? { settled: true, result: S.viewSettled[viewId] } : { settled: false }),
    currentSignInViewId: () => 42,
    closeSignInViewById: (id) => { S.viewCloseArgs.push(id); return true; },
  });
}

(async () => {
  await startHost();
/* ================= A-9 — dismissal scoped to the sign-in kind ================= */
{
  class El {
    constructor(tag) { this.tagName = tag; this.children = []; this.className = ''; this.textContent = ''; this.value = ''; this.type = ''; this.src = ''; this.style = {}; }
    appendChild(c) { this.children.push(c); return c; }
    remove() {} focus() {} select() {} addEventListener() {}
  }
  const docStub = { createElement: t => new El(t), body: new El('body'), addEventListener() {}, removeEventListener() {} };
  const dlgSlice = sliceOf(appSrc, 'function emberDialog', 'const emberConfirm');
  let dlg = null;
  try {
    dlg = new Function('document', dlgSlice + '\nreturn { emberPrompt, dismissEmberDialog, emberConfirm: m => emberDialog(m, false) };')(docStub);
  } catch (e) { ok(false, 'A-9: app.js emberDialog evaluates under the DOM stub', String(e && e.message)); }
  if (dlg) {
    const generic = dlg.emberPrompt('Rename profile', 'old name');
    dlg.dismissEmberDialog(); // what render() calls on every re-render
    const rG = await raceTimeout(generic, 300);
    ok(!rG.settled, 'A-9: a generic emberPrompt SURVIVES dismissEmberDialog() (render) — no silent cancellation');
    const signin = dlg.emberPrompt('Mozilla asks for a code:', '', undefined, undefined, { kind: 'signin' });
    dlg.dismissEmberDialog();
    const rS = await raceTimeout(signin, 1000);
    ok(rS.settled && rS.val === null,
      'A-9: the sign-in prompt (kind signin) IS dismissed by dismissEmberDialog() — the N3 behaviour, preserved for its own class',
      'settled=' + rS.settled + ' val=' + JSON.stringify(rS.val));
    const conf = dlg.emberConfirm('Delete this profile?');
    dlg.dismissEmberDialog();
    const rC = await raceTimeout(conf, 300);
    ok(!rC.settled, 'A-9: a generic emberConfirm also survives dismissEmberDialog()');
  }
  ok(/emberPrompt\(label/.test(appSrc) && /\{ kind: 'signin' \}/.test(sliceOf(appSrc, 'async function mozillaSignIn()', 'function paintMozillaSignInVerify()')),
    'A-9 (source): the Mozilla sign-in answer prompt is opened with the signin kind marking');
}


/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
  eval(ctrlSrc);
  const EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers && EC.controllers.mozilla, 'B/C: controllers load under the stub');
  const moz = EC.controllers.mozilla;

  /* ---------- A-6 (renderer side): the close names the flow's view id ---------- */
  moz._closeSignInView(7);
  await sleep(50); // BUILD 2059: the close is a fire-and-forget HTTP POST — let it land before asserting
  ok(S.viewCloseArgs.length === 1 && S.viewCloseArgs[0] === 7,
    'A-6: _closeSignInView passes the flow\'s view id through to the bridge verb', JSON.stringify(S.viewCloseArgs));
  S.viewCloseArgs = [];
  /* BUILD 2060 RE-PIN (W7): the passed openSignInView is
   * IGNORED now — the adapter always opens its own view
   * through the host route, so no stub is passed. The flow
   * completes via the core poll (1 s cadence, done after 3
   * polls) WHILE the view is still open; the settle close in
   * the adapter's finally must name THIS flow's view id
   * (42, learned from main via mozillaSignInViewId). The
   * old /closed/ wording is retired with the old flow — a
   * view the user closes reads 'Mozilla sign-in
   * cancelled.' in the new flow. */
  S.signInPolls = 0;
  const flowA6 = moz.mozillaSignInFlow({});
  const rA6 = await raceTimeout(flowA6, 10000);
  await sleep(50); // BUILD 2059: the settle close is a fire-and-forget HTTP POST — let it land before asserting
  ok(rA6.settled && !rA6.err && rA6.val && rA6.val.step === 'done' &&
     S.viewCloseArgs.length >= 1 && S.viewCloseArgs.every(a => a === 42),
    'A-6: the flow learns its view id from main (mozillaSignInViewId) and every settle close names THAT id (42)',
    'args=' + JSON.stringify(S.viewCloseArgs) + ' err=' + (rA6.err && rA6.err.message));

  /* ---------- A-7: ensure-core failure fails the flow (BUILD 2053 M4: NO session DELETE) ----------
   * BUILD 2060 RE-PIN (D-I5): the current-base getter is gone
   * — the "no silent fallback" leg now drives ensure-core:
   * when the host cannot locate/verify a core, the flow fails
   * honestly with the host's words instead of falling back to
   * any cached base. */
  S.deletes = []; S.signInPolls = 0; S.ensureCoreFail = true;
  const flowA7 = moz.mozillaSignInFlow({});
  const rA7 = await raceTimeout(flowA7, 3000);
  ok(rA7.settled && !!rA7.err && /could not be started/.test(rA7.err.message) && /no Mozilla core answers/.test(rA7.err.message),
    'A-7: an ensure-core failure fails the flow with the host\'s honest words (no silent base fallback)',
    rA7.settled ? (rA7.err && rA7.err.message) : 'never settled');
  /* BUILD 2053 RE-PIN (M4): an unverifiable core is a failure
   * exit, not a deliberate user act — the flow fails (asserted
   * above) but NO core DELETE is sent (no session ever
   * started). */
  ok(S.deletes.length === 0, 'A-7: the unverifiable core sends NO core session DELETE (BUILD 2053 M4)', 'deletes=' + S.deletes.length);
  S.ensureCoreFail = false;

  /* ================= A-6 — the REAL main host functions ================= */
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2048m-'));
    class FakeWebContents {
      constructor() { this.handlers = {}; }
      on(ev, fn) { this.handlers[ev] = fn; }
      setWindowOpenHandler(fn) { this.openHandler = fn; }
      send() {}
    }
    class FakeBW {
      constructor(opts) {
        this.opts = opts || {};
        this.webContents = new FakeWebContents();
        this._h = {}; this.closedFlag = false; this.loadedUrl = '';
        FakeBW.instances.push(this);
      }
      on(ev, fn) { this._h[ev] = fn; }
      isDestroyed() { return this.closedFlag; }
      focus() {}
      loadURL(u) { this.loadedUrl = u; return Promise.resolve(); }
      close() { this.closedFlag = true; if (this._h.closed) this._h.closed(); }
      getBounds() { return { x: 0, y: 0, width: 1000, height: 800 }; }
      setBounds() {} center() {} loadFile() {} isMaximized() { return false; }
      isVisible() { return true; } show() {} hide() {} minimize() {} maximize() {} unmaximize() {}
    }
    FakeBW.instances = [];
    const gate = require(path.join(__dirname, '..', 'signin-view-gate.cjs'));
    const B = loadMainBlocks(mainSrc, {
      app: { getPath: () => tmp },
      BrowserWindow: FakeBW,
      session: { fromPartition: () => ({ webRequest: { onBeforeRequest() {} }, clearStorageData: async () => {} }) },
      hostLog: { log: () => {} },
      fetch: async () => ({ status: 200, ok: true, text: async () => '{}' }), net, fs, path,
      isMozillaSignInUrl: gate.isMozillaSignInUrl,
      mozillaSignInSuccessResult: gate.mozillaSignInSuccessResult,
      emitSvcEvent: () => {}, win: null,
    });
    /* Settled-result probe: 'unsettled' if nothing settles
     * within 60 ms, else the recorded result. */
    const probeSettled = async (viewId) => {
      const r = await Promise.race([
        B.waitMozillaSignInResult(viewId, 1000).then(x => x.settled ? x.result : 'unsettled'),
        sleep(60).then(() => 'unsettled'),
      ]);
      return r;
    };
    ok(/method: 'POST', pattern: \['api', 'mozilla', 'signin-view'\]/.test(httpApiSrc) &&
       /method: 'POST', pattern: \['api', 'mozilla', 'signin-view', ':viewId', 'close'\]/.test(httpApiSrc) &&
       /method: 'GET', pattern: \['api', 'mozilla', 'signin-view', 'current'\]/.test(httpApiSrc) &&
       /method: 'GET', pattern: \['api', 'mozilla', 'signin-view', ':viewId', 'result'\]/.test(httpApiSrc),
      'A-6: http-api exposes the sign-in view open / close-by-id / current-id / result routes');
    ok(/startSignInView: startMozillaSignInView,/.test(mainSrc) &&
       /closeSignInViewById: closeMozillaSignInViewById,/.test(mainSrc) &&
       /currentSignInViewId: \(\) => mozillaSignInViewId,/.test(mainSrc),
      'A-6: main.js wires the view open / close-by-id / current-id deps into createHttpApi');

    const view1 = B.startMozillaSignInView(AUTH_URL);
    await sleep(30);
    const w1 = FakeBW.instances[FakeBW.instances.length - 1];
    const id1 = B.mozillaSignInViewId();
    ok(typeof view1.viewId === 'number' && !!w1 && typeof id1 === 'number' && id1 === view1.viewId,
      'A-6: the first invoke registers a per-window id', 'id1=' + id1);

    const view2 = B.startMozillaSignInView(AUTH_URL);
    await sleep(30);
    const w2 = FakeBW.instances[FakeBW.instances.length - 1];
    const id2 = B.mozillaSignInViewId();
    const val1 = await B.waitMozillaSignInResult(id1, 1000);
    ok(val1.settled === true && val1.result && val1.result.superseded === true,
      'A-6: the superseded invoke settles with the distinct {superseded} outcome — never null-as-cancel', JSON.stringify(val1));
    ok(!!w2 && w2 !== w1 && typeof id2 === 'number' && id2 !== id1 && (await probeSettled(id2)) === 'unsettled',
      'A-6: the successor window registers a NEW id and its invoke stays pending (the supersede result is recorded under the OLD id only)',
      'id1=' + id1 + ' id2=' + id2);

    /* The stale flow settles late and calls its finally-close with id1. */
    const staleRes = B.closeMozillaSignInViewById(id1);
    await sleep(20);
    ok(staleRes === false && !w2.closedFlag && (await probeSettled(id2)) === 'unsettled',
      'A-6: a STALE close (superseded flow\'s id) is a no-op — the successor\'s window stays open and its invoke stays pending',
      'res=' + staleRes + ' closed=' + w2.closedFlag);

    const matchRes = B.closeMozillaSignInViewById(id2);
    const val2 = await B.waitMozillaSignInResult(id2, 1000);
    ok(matchRes === true && w2.closedFlag && val2.settled === true && val2.result === null,
      'A-6: the MATCHING close closes the successor\'s window and settles its invoke (null)',
      'res=' + matchRes + ' closed=' + w2.closedFlag + ' result=' + JSON.stringify(val2.result));
    ok(B.mozillaSignInViewId() === null, 'A-6: after the close, no current window id remains');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }


  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
