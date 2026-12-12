'use strict';
/* Repair-2047 stub test: locks for the renderer fixes driven by
 * the owner's 2046 PC verdict + addenda 7–11.
 *  1  dock pinned to bottom:0, content bottom-bounded by the band
 *  2  connecting state: in-flight words → ring pulse class +
 *     explicit "Connecting… <Engine>" status (behavioural)
 *  3  scroll preservation across render() (behavioural helpers)
 *  4  Settings inert controls: engine section wired ONCE, after
 *     wireToggles; Quarantine row no longer a mislabelled toggle
 *  5  speed-test scratch port is 10809 (collides with no engine/bridge port)
 *  6  Lantern data dir = %ProgramData%\Lantern via main bridge
 *  7  shell.log instrumentation at toggleConnect entry + catch
 *  8  Mozilla errors painted on-page (paintMozillaError)
 *  9  DPI strategy scan: sequential start/fetch/stop per zapret
 *     strategy + previous-state restore (behavioural)
 *
 * Run: node electron/tools/repair2047-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const cssSrc = fs.readFileSync(path.join(rendererDir, 'app.css'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
/* BUILD 2059 (R-HTTP): preload.js is DELETED — the Lantern
 * data-dir lock below reads the HTTP route table instead. */
const httpApiSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'http-api.js'), 'utf8').replace(/\r\n/g, '\n');

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (cond) console.log('ok ' + count + ' - ' + name);
  else { failures++; console.log('NOT OK ' + count + ' - ' + name + (extra ? ' :: ' + extra : '')); }
}
function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}
function cls() {
  const s = new Set();
  return { toggle: (c, f) => { f ? s.add(c) : s.delete(c); }, add: c => s.add(c),
    remove: c => s.delete(c), contains: c => s.has(c), _s: s };
}

/* ================= 1 — dock =================
 * RE-PINNED at BUILD 2059 Phase 5 (route4 TOPSTRIP, owner-approved
 * BUILD 2060 win-fresh re-pin (owner-approved win-fresh samples,
 * 2026-12-10): the TOP STRIP + FLOATING CARD are RETIRED — the
 * frame is the solid 232px left rail + the .main content column.
 * The 2047 invariant's substance is preserved and re-pinned here:
 * the frame is fixed and .main is the bounded content column, so
 * no page content ever renders under a floating control. */
check('rail is the fixed left rail (width:232px)', /\.rail\{[^}]*width:232px;/.test(cssSrc));
check('floatcard is GONE from CSS (retired with the route4 frame)', !/\.floatcard\s*\{/.test(cssSrc));
check('dockwrap no longer floats at bottom:56px', !cssSrc.includes('bottom:56px'));
check('main is the bounded content column (padding 26px 30px 24px)', /\.main\{[^}]*padding:26px 30px 24px/.test(cssSrc));
check('dock order is the kept engines only (v2ray, mozilla, lantern)',
  appSrc.includes("const DOCK_ORDER = ['v2ray', 'mozilla', 'lantern'];"));

/* ================= 2 — connecting state ================= */
check('connect button connecting animation class exists in CSS (2060 win-fresh re-pin: the pulse lives on the rectangular #route-connect, not the retired .route-cbtn)',
  cssSrc.includes('#route-connect.connecting{animation:ember-dot-blink') && cssSrc.includes('.connect-status{'));
check('toggleConnect paints Connecting synchronously at tap time [2067 ADV8-1 re-pin: either V2Ray face active pre-paints Stopping]',
  sliceOf(appSrc, 'async function toggleConnect', '} catch (e) {')
    .includes("engineState.set(engine, faceLive ? 'Stopping' : 'Connecting');") &&
  sliceOf(appSrc, 'async function toggleConnect', '} catch (e) {')
    .includes('v2rayFaceActive(CTRLS.singbox)'));

const R2 = {};
(function harness2() {
  const isConnChunk = sliceOf(ctrlSrc, 'function isConnectedWord(word) {', '}') + '}';
  const flightChunk = sliceOf(appSrc, 'const IN_FLIGHT_WORDS', 'function disableWithReason');
  const paintChunk = sliceOf(appSrc, 'function paintConnectStatus', 'function refreshConnectBar()');
  const barChunk = sliceOf(appSrc, 'function refreshConnectBar()', '/* BUILD 2044 (F5 fidelity): the frame wiring');
  check('extracted connecting-state chunks', [isConnChunk, flightChunk, paintChunk, barChunk].every(s => s.length > 40));

  let statusEl = null;
  const anchor = { parentNode: { insertBefore(el) { statusEl = el; } } };
  // BUILD 2051 scalefix re-pin: the in-flight paint now lives
  // on the route bar's button (paintRouteBar, called by
  // refreshConnectBar) — the stubs model THAT surface.
  const btnEl = { classList: cls() };
  const btnWordEl = { textContent: '' };
  const btnSubEl = { textContent: '' };
  const heroWordEl = { textContent: '' };
  const heroSubEl = { textContent: '' };
  const document = {
    getElementById: id => (id === 'connect-status' ? statusEl
      : id === 'route-connect' ? btnEl
      : id === 'route-connect-word' ? btnWordEl
      : id === 'route-connect-sub' ? btnSubEl : null),
    querySelector: sel => (sel === '#app .hero' ? anchor : null),
    querySelectorAll: sel => sel === '.heroword' ? [heroWordEl]
      : sel === '.herosub' ? [heroSubEl] : [],
    createElement: () => ({ id: '', className: '', textContent: '',
      remove() { if (statusEl === this) statusEl = null; } }),
  };
  let currentScreen = 'v2ray';
  const stateMap = { v2ray: 'Connecting' };
  const engineState = { get: e => stateMap[e] || 'Idle' };
  const engineOf = () => 'v2ray';
  const ENGINE_LABEL = { v2ray: 'V2Ray' };
  const selectedProfileFor = () => null;
  const connectedProfileFor = () => null; // ADV11-1
  let v2rayAttemptProfile = null;
  const clearV2rayAttemptProfile = (t) => { if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null; };
  const paintBarCells = () => {};
  const driver = `
    // A connect call that has NOT resolved: the word sits at
    // 'Connecting' — the bar must render the in-flight state.
    refreshConnectBar();
    R2.ringConnecting = btnEl.classList.contains('connecting');
    R2.pillWord = btnWordEl.textContent;
    R2.statusText = statusEl ? statusEl.textContent : null;
    R2.heroWord = heroWordEl.textContent;
    R2.inFlight = isInFlightWord('Connecting') && isInFlightWord('Registering') &&
      isInFlightWord('Starting') && !isInFlightWord('Connected') && !isInFlightWord('Idle') &&
      !isInFlightWord('Disconnected');
    // Resolution to Connected clears the in-flight rendering.
    stateMap.v2ray = 'Connected';
    refreshConnectBar();
    R2.ringAfter = btnEl.classList.contains('connecting');
    R2.btnLitAfter = btnEl.classList.contains('lit');
    R2.statusAfter = statusEl;
    R2.pillAfter = btnWordEl.textContent;
  `;
  eval(isConnChunk + '\n' + flightChunk + '\n' + paintChunk + '\n' + barChunk + '\n' + driver);
})();
check('harness: in-flight words recognised, Connected/Idle/Disconnected are not', R2.inFlight === true);
check('harness: unresolved connect renders the card button pulse class', R2.ringConnecting === true);
check('harness: unresolved connect renders bar word Connecting…', R2.pillWord === 'Connecting…', R2.pillWord);
check('harness: unresolved connect renders explicit status "Connecting… V2Ray"',
  R2.statusText === 'Connecting… V2Ray', R2.statusText);
check('harness: hero word carries the Connecting word', R2.heroWord === 'Connecting', R2.heroWord);
check('harness: Connected resolution removes the pulse, lights the card button, clears the status line, word becomes Disconnect',
  R2.ringAfter === false && R2.btnLitAfter === true && R2.statusAfter === null && R2.pillAfter === 'Disconnect');

/* ================= 3 — scroll preservation ================= */
const R3 = {};
(function harness3() {
  const chunk = sliceOf(appSrc, 'function captureScrollState', 'function disableWithReason');
  check('extracted scroll helpers', chunk.includes('restoreScrollState'));
  let currentScreen = 'settings';
  const oldContent = { scrollTop: 437 };
  const newContent = { scrollTop: 0 };
  let active = oldContent;
  const document = {
    querySelector: () => active,
    activeElement: { id: 'srv-q' },
  };
  const driver = `
    const saved = captureScrollState();
    R3.savedTop = saved.top; R3.savedScreen = saved.screen; R3.savedFocus = saved.activeId;
    active = newContent; // render() swapped the DOM
    R3.restored = restoreScrollState(saved);
    R3.newTop = newContent.scrollTop;
    currentScreen = 'servers'; // a navigation must NOT restore
    newContent.scrollTop = 0;
    R3.restoredOnNav = restoreScrollState(saved);
    R3.topAfterNav = newContent.scrollTop;
  `;
  eval(chunk + '\n' + driver);
})();
check('harness: capture reads the .content scroll offset + screen + focus id',
  R3.savedTop === 437 && R3.savedScreen === 'settings' && R3.savedFocus === 'srv-q');
check('harness: same-screen re-render restores the scroll offset (437, not 0)',
  R3.restored === true && R3.newTop === 437);
check('harness: navigation to another screen does not restore scroll',
  R3.restoredOnNav === false && R3.topAfterNav === 0);
check('render() captures before the swap and restores after wiring',
  sliceOf(appSrc, 'function render()', 'function fitStage()').includes('captureScrollState()') &&
  sliceOf(appSrc, 'function render()', 'function fitStage()').includes('restoreScrollState(savedScroll)'));

/* ================= 4 — settings inert controls ================= */
const wireControlsChunk = sliceOf(appSrc, 'function wireControls()', '/* ---------- traffic accounting');
const wireSettingsChunk = sliceOf(appSrc, 'function wireSettingsPage()', '/* ---------- problem report');
check('wireControls binds engine-section vals AFTER wireToggles',
  wireControlsChunk.indexOf('wireToggles();') > -1 &&
  wireControlsChunk.indexOf("if (currentScreen === 'settings') wireEngineSection();") > wireControlsChunk.indexOf('wireToggles();'));
check('wireSettingsPage no longer re-runs wireEngineSection (the binding-killing rebuild)',
  !/^\s*wireEngineSection\(\);/m.test(wireSettingsChunk));
check('Quarantine list row opens the Servers list, not a mislabelled toggle',
  appSrc.includes("showSvcNote('Quarantined configs are badged on the Servers page") &&
  !appSrc.includes("makeToggle(val, 'sweepAutoCut')"));

(async () => {

  /* ================= 5 — speed-test port ================= */
  const portMatch = /const SPEED_TEST_PORT = (\d+);/.exec(appSrc);
  const taken = new Set();
  for (const m of ctrlSrc.matchAll(/socksPort: (\d+)/g)) taken.add(Number(m[1]));
  taken.add(20864); taken.add(10820); taken.add(49201);
  check('speed-test scratch port is 10809', !!portMatch && Number(portMatch[1]) === 10809);
  check('speed-test scratch port collides with NO engine/bridge port',
    !!portMatch && !taken.has(Number(portMatch[1])), [...taken].join(','));

  /* ================= 6 — Lantern data dir =================
   * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
   * data dir is GET /api/lantern/data-dir on the HTTP API,
   * served by main's prepareLanternData dep. */
  check('http-api exposes GET /api/lantern/data-dir and main wires prepareLanternData into createHttpApi',
    /method: 'GET', pattern: \['api', 'lantern', 'data-dir'\]/.test(httpApiSrc) &&
    /prepareLanternData,/.test(mainSrc));
  check('main prepareLanternData defaults to %ProgramData%\\Lantern',
    sliceOf(mainSrc, 'function prepareLanternData()', '/* BUILD 2048E').includes('process.env.ProgramData'));
  check('LanternEngine.startDaemon uses the HTTP route, not userDataJoin(\'lantern\')',
    ctrlSrc.includes("apiGet('/api/lantern/data-dir')") && !ctrlSrc.includes("userDataJoin('lantern')"));
  check('LanternEngine surfaces a bridge failure honestly',
    sliceOf(ctrlSrc, 'async startDaemon()', 'async stopDaemon()').includes('Lantern data dir could not be prepared'));

  return (async () => {
    /* Kept from §8 (generic, not Psiphon-specific): ProcEngine still
     * runs an engine extraProof inside the proof try. */
    check('ProcEngine runs an engine extraProof inside the proof try',
      // BUILD 2049: ProcEngine.start is the single-flight wrapper;
      // the proof try lives in _startImpl.
      sliceOf(ctrlSrc, 'async _startImpl(extraArgs, configText, opts)', 'async stop()').includes("typeof opts.extraProof === 'function'"));

    /* ================= 7 — shell.log ================= */
    check('toggleConnect logs its entry via shell.log',
      sliceOf(appSrc, 'async function toggleConnect', 'const proxyMode').includes("shellLog('shell toggleConnect engine='"));
    check('toggleConnect catch logs the failure via shell.log',
      appSrc.includes("shellLog('shell toggleConnect FAILED engine='"));
    check('shellLog is fire-and-forget (catch swallowed)',
      sliceOf(appSrc, 'function shellLog', '/* ---------- connect orchestration').includes("p.catch(() => {})"));

    /* ================= 8 — Mozilla on-page errors ================= */
    check('paintMozillaError paints the verbatim error into the account card',
      sliceOf(appSrc, 'function paintMozillaError', 'function mozillaAction').includes("'Mozilla core error: '"));
    check('sign-in / prepare actions are wrapped so failures paint on-page',
      (appSrc.match(/mozillaAction\(mozillaSignIn\)/g) || []).length >= 3 &&
      (appSrc.match(/mozillaAction\(mozillaPrepare\)/g) || []).length >= 2);
    check('guardian row failure also paints on-page',
      appSrc.includes("paintMozillaError(e); showSvcError(e);"));

    /* ================= 9 — DPI strategy scan ================= */
    check('Senpai disabled-with-reason text is gone from app.js',
      !appSrc.includes('The Senpai scanner does not ship on Windows'));
    check('Run SNI scan row opens the DPI Lab card (not disabled)',
      sliceOf(appSrc, 'function wireSettingsPage()', '/* ---------- problem report')
        .includes("else if (/run sni scan/.test(l)) {\n      // BUILD 2047 (item 11)"));
    const R11 = {};
    await (async function harness11() {
      const scanChunk = sliceOf(appSrc, 'const DPI_SCAN_URL', '/* ---------- DPI Lab card');
      check('extracted scan chunk', scanChunk.includes('scanDpiStrategies'));
      const ZAPRET_STRATEGIES = [
        { id: 'zap-split', label: 'SNI split' },
        { id: 'zap-fake', label: 'Fake first packet' },
      ];
      const seq = [];
      const BYEDPI = {
        running: true, strategy: 'zap-split', socksPort: 20864, hopOwned: false,
        /* BUILD 2067 ADV7-4 harness carry: the scan claims/
         * releases the controller scan flag and rechecks
         * hopInUse — mirror the real controller's shape. */
        _dpiScanActive: false, _hopShared: false,
        get hopInUse() { return this.hopOwned || this._hopShared; },
        beginDpiScan() {
          if (this._dpiScanActive) throw new Error('A DPI strategy scan is already running.');
          if (this.hopInUse) throw new Error('ciadpi is currently the V2Ray ByeDPI hop — disconnect V2Ray before running the strategy scan.');
          this._dpiScanActive = true;
        },
        endDpiScan() { this._dpiScanActive = false; },
        async start(id) { seq.push('start:' + id); this.running = true; this.strategy = id; },
        async stop() { seq.push('stop'); this.running = false; this.strategy = null; },
        // Mirrors the real controller's verified stop (2047
        // adversarial fix H2): the mock's stop always lands.
        async stopVerified() { await this.stop(); return true; },
      };
      /* BUILD 2059 (R-HTTP): the scan fetches through the
       * HTTP API now — apiPost('/api/net/speed-test', ...)
       * (app.js:2568+); the harness stubs that local, not a
       * deleted window.ember.speedTest bridge. */
      const apiPost = async (path, body) => {
        seq.push('fetch:' + BYEDPI.strategy);
        return BYEDPI.strategy === 'zap-fake' ? { ok: false, error: 'fetch reset by peer' } : { ok: true, bytes: 1000, ms: 3 };
      };
      const results = await eval(scanChunk + '\n;scanDpiStrategies(null)');
      R11.results = results; R11.seq = seq;
      R11.endState = [BYEDPI.running, BYEDPI.strategy];
      R11.text0 = eval(scanChunk + '\n;dpiScanResultText')('SNI split', results[0]);
      R11.text1 = eval(scanChunk + '\n;dpiScanResultText')('Fake first packet', results[1]);
    })();
    check('harness: scan runs strategies sequentially (start→fetch→stop per strategy)',
      JSON.stringify(R11.seq.slice(0, 6)) === JSON.stringify(
        ['stop', 'start:zap-split', 'fetch:zap-split', 'stop', 'start:zap-fake', 'fetch:zap-fake']),
      JSON.stringify(R11.seq));
    check('harness: passing strategy records works + ms',
      R11.results && R11.results[0].ok === true && typeof R11.results[0].ms === 'number' &&
      /works · \d+ ms/.test(R11.text0 || ''), R11.text0);
    check('harness: failing strategy records its verbatim error (no fake pass)',
      R11.results && R11.results[1].ok === false && R11.results[1].error === 'fetch reset by peer' &&
      (R11.text1 || '').includes('fails: fetch reset by peer'), R11.text1);
    check('harness: previously running strategy is restored after the scan',
      JSON.stringify(R11.endState) === JSON.stringify([true, 'zap-split']), JSON.stringify(R11.endState));

    console.log('---');
    console.log(count + ' checks, ' + failures + ' failures');
    process.exit(failures ? 1 : 0);
  })();
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
