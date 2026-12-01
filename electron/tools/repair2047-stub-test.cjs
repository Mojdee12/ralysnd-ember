'use strict';
/* Repair-2047 stub test: locks for the renderer fixes driven by
 * the owner's 2046 PC verdict + addenda 7–11.
 *  1  dock pinned to bottom:0, content bottom-bounded by the band
 *  2  connecting state: in-flight words → ring pulse class +
 *     explicit "Connecting… <Engine>" status (behavioural)
 *  3  scroll preservation across render() (behavioural helpers)
 *  4  Settings inert controls: engine section wired ONCE, after
 *     wireToggles; Quarantine row no longer a mislabelled toggle
 *  5  OpenVPN: configText-only profile materialises via
 *     writeEngineConfig (behavioural); honest error only when
 *     there is genuinely no config content
 *  6  speed-test scratch port off Psiphon's 10811 → 10809
 *  7  Lantern data dir = %ProgramData%\Lantern via main bridge
 *  8  Psiphon honesty gate: notice parsing (behavioural),
 *     tunnel-count + real-fetch proof, CDN-scan config key,
 *     MLM identity constants untouched
 *  9  shell.log instrumentation at toggleConnect entry + catch
 * 10  Mozilla errors painted on-page (paintMozillaError)
 * 11  DPI strategy scan: sequential start/fetch/stop per zapret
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
const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8').replace(/\r\n/g, '\n');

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
 * RE-PINNED at BUILD 2051 (Burning Route): the centred pill dock
 * is replaced by the owner's approved STRETCHED route bar
 * (routebar, bottom:30px — the sample geometry). The 2047
 * invariant's substance is preserved and re-pinned here: the bar
 * is a fixed bottom strip and .content is bottom-bounded ABOVE
 * its band (bottom:146px = 30 margin + 92 bar + slack), so no
 * page content ever renders under it. */
check('routebar is the fixed bottom strip (bottom:30px)', /\.routebar\{[^}]*bottom:30px;/.test(cssSrc));
check('dockwrap no longer floats at bottom:56px', !cssSrc.includes('bottom:56px'));
check('content reserves the routebar band (bottom:146px)', /\.content\{[^}]*bottom:146px;/.test(cssSrc));
check('dock order unchanged',
  appSrc.includes("const DOCK_ORDER = ['v2ray', 'mozilla', 'lantern', 'wireguard', 'warp', 'masque', 'psiphon', 'openvpn', 'urnetwork'];"));

/* ================= 2 — connecting state ================= */
check('ring connecting animation class exists in CSS',
  cssSrc.includes('.ring.connecting{animation:ember-ring-pulse') && cssSrc.includes('.connect-status{'));
check('toggleConnect paints Connecting synchronously at tap time',
  sliceOf(appSrc, 'async function toggleConnect', '} catch (e) {')
    .includes("engineState.set(engine, (c.running || isConnectedWord(engineState.get(engine))) ? 'Stopping' : 'Connecting');"));

const R2 = {};
(function harness2() {
  const isConnChunk = sliceOf(ctrlSrc, 'function isConnectedWord(word) {', '}') + '}';
  const flightChunk = sliceOf(appSrc, 'const IN_FLIGHT_WORDS', 'function disableWithReason');
  const paintChunk = sliceOf(appSrc, 'function paintConnectStatus', 'function refreshConnectBar()');
  const barChunk = sliceOf(appSrc, 'function refreshConnectBar()', '/* BUILD 2044 (F5 fidelity): the frame wiring');
  check('extracted connecting-state chunks', [isConnChunk, flightChunk, paintChunk, barChunk].every(s => s.length > 40));

  let statusEl = null;
  const anchor = { parentNode: { insertBefore(el) { statusEl = el; } } };
  const heroWordEl = { textContent: '' };
  const heroSubEl = { textContent: '' };
  /* BUILD 2052 RE-PIN (owner order 2026-12-01 ~18:49 — DEV-BR-2
   * overridden): the engine-page ring/pill connect control is
   * REMOVED; the ONE connect surface is the route bar's round
   * button. The three ring-era checks below (9, 10, 13) are
   * re-pointed at the bar button's paint (paintRouteBar: the
   * same .connecting pulse in flight, .lit only on the
   * proof-earned Connected word, the word Connect/Connecting…/
   * Disconnect) — the invariant they locked (in-flight and
   * Connected render honestly on the connect control) is
   * unchanged; only the control moved. */
  const barBtnEl = { classList: cls() };
  const barWordEl = { textContent: '' };
  const barSubEl = { textContent: '' };
  const document = {
    getElementById: id => (id === 'connect-status' ? statusEl
      : id === 'route-connect' ? barBtnEl
      : id === 'route-connect-word' ? barWordEl
      : id === 'route-connect-sub' ? barSubEl : null),
    querySelector: sel => (sel === '#app .hero' ? anchor : null),
    querySelectorAll: sel => sel === '.heroword' ? [heroWordEl]
      : sel === '.herosub' ? [heroSubEl]
      : [],
    createElement: () => ({ id: '', className: '', textContent: '',
      remove() { if (statusEl === this) statusEl = null; } }),
  };
  let currentScreen = 'v2ray';
  const stateMap = { v2ray: 'Connecting' };
  const engineState = { get: e => stateMap[e] || 'Idle' };
  const engineOf = () => 'v2ray';
  const ENGINE_LABEL = { v2ray: 'V2Ray' };
  const selectedProfileFor = () => null;
  const paintBarCells = () => {};
  const driver = `
    // A connect call that has NOT resolved: the word sits at
    // 'Connecting' — the bar must render the in-flight state.
    refreshConnectBar();
    R2.barConnecting = barBtnEl.classList.contains('connecting');
    R2.barLitInFlight = barBtnEl.classList.contains('lit');
    R2.barWord = barWordEl.textContent;
    R2.statusText = statusEl ? statusEl.textContent : null;
    R2.heroWord = heroWordEl.textContent;
    R2.inFlight = isInFlightWord('Connecting') && isInFlightWord('Registering') &&
      isInFlightWord('Starting') && !isInFlightWord('Connected') && !isInFlightWord('Idle') &&
      !isInFlightWord('Disconnected');
    // Resolution to Connected clears the in-flight rendering.
    stateMap.v2ray = 'Connected';
    refreshConnectBar();
    R2.barAfter = barBtnEl.classList.contains('connecting');
    R2.barLitAfter = barBtnEl.classList.contains('lit');
    R2.statusAfter = statusEl;
    R2.barWordAfter = barWordEl.textContent;
  `;
  eval(isConnChunk + '\n' + flightChunk + '\n' + paintChunk + '\n' + barChunk + '\n' + driver);
})();
check('harness: in-flight words recognised, Connected/Idle/Disconnected are not', R2.inFlight === true);
check('harness: unresolved connect renders the bar button pulse class (re-pinned from the ring, BUILD 2052)',
  R2.barConnecting === true && R2.barLitInFlight === false);
check('harness: unresolved connect renders bar word Connecting… (re-pinned from the pill, BUILD 2052)',
  R2.barWord === 'Connecting…', R2.barWord);
check('harness: unresolved connect renders explicit status "Connecting… V2Ray"',
  R2.statusText === 'Connecting… V2Ray', R2.statusText);
check('harness: hero word carries the Connecting word', R2.heroWord === 'Connecting', R2.heroWord);
check('harness: Connected resolution clears bar pulse + status line, lights the button, word Disconnect (re-pinned, BUILD 2052)',
  R2.barAfter === false && R2.statusAfter === null && R2.barWordAfter === 'Disconnect' && R2.barLitAfter === true);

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

/* ================= 5 — OpenVPN materialisation ================= */
const R5 = {};
(async () => {
  const ovpnChunk = sliceOf(ctrlSrc, 'class OpenVpnEngine', '// Lantern: radiance');
  check('extracted OpenVpnEngine', ovpnChunk.includes('ovpn.start'));
  const calls = [];
  const stateWords = [];
  const svc = async (m, p) => { calls.push([m, p]); return { ok: true }; };
  const exePath = (f, e) => f + '\\' + e;
  const dirPath = f => f;
  const engineState = { set: (e, w) => stateWords.push(w), get: () => 'Idle' };
  const ENGINE_CFG = { openvpn: { folder: 'openvpn', exe: 'openvpn.exe' } };
  const isConnectedWord = w => String(w || '').toLowerCase() === 'connected';
  let writes = 0;
  const window = { ember: { writeEngineConfig: async (name, text) => { writes++; return 'C:\\ud\\engine-configs\\' + name; } } };
  const driver = `
    const eng = new OpenVpnEngine();
    // ovpn://-imported profile: config text, NO path.
    const p = { id: 'p-1', configText: 'client\\nremote 1.2.3.4 1194\\n', configPath: '' };
    await eng.start(p);
    R5.writes = writes;
    R5.startCall = calls.find(c => c[0] === 'ovpn.start');
    R5.cachedPath = p.configPath;
    // Genuinely empty profile: honest error, no service call.
    calls.length = 0;
    let err = '';
    try { await eng.start({ id: 'p-2', configPath: '', configText: '' }); } catch (e) { err = e.message; }
    R5.honestErr = err; R5.callsAfterEmpty = calls.length;
    // Profile WITH a path: no materialisation.
    writes = 0;
    await eng.start({ id: 'p-3', configPath: 'D:\\\\x.ovpn', configText: 'client' });
    R5.writesWithPath = writes;
  `;
  /* BUILD 2049: OpenVpnEngine now carries a ConnectGeneration
   * (D-3/D-7) — the harness evals the shared helpers alongside
   * the class slice, exactly as the real file defines them. */
  const genChunk = sliceOf(ctrlSrc, 'function connectCancelledError', 'const AETHER_REGISTER_BUDGET_MS');
  await eval(genChunk + '\n' + ovpnChunk + '\n; (async () => {' + driver + '})()');
})().then(() => {
  check('harness: configText-only profile materialises via writeEngineConfig exactly once', R5.writes === 1);
  check('harness: ovpn.start receives the materialised path',
    !!(R5.startCall && /openvpn-p-1\.ovpn$/.test(R5.startCall[1].configPath)), JSON.stringify(R5.startCall));
  check('harness: materialised path is cached back on the profile', /openvpn-p-1\.ovpn$/.test(R5.cachedPath || ''));
  check('harness: genuinely empty profile fails honestly and never reaches the service',
    /no config file path and no config content/.test(R5.honestErr || '') && R5.callsAfterEmpty === 0, R5.honestErr);
  check('harness: profile with an existing path is not re-materialised', R5.writesWithPath === 0);

  /* ================= 6 — speed-test port ================= */
  const portMatch = /const SPEED_TEST_PORT = (\d+);/.exec(appSrc);
  const taken = new Set();
  for (const m of ctrlSrc.matchAll(/socksPort: (\d+)/g)) taken.add(Number(m[1]));
  taken.add(11811); taken.add(20864); taken.add(10820); taken.add(49201);
  check('speed-test scratch port is 10809', !!portMatch && Number(portMatch[1]) === 10809);
  check('speed-test scratch port collides with NO engine/bridge port',
    !!portMatch && !taken.has(Number(portMatch[1])), [...taken].join(','));
  check('no lingering 10811 speed-test reference in app.js', !appSrc.includes('SPEED_TEST_PORT = 10811'));

  /* ================= 7 — Lantern data dir ================= */
  check('main exposes ember:prepareLanternData with the ProgramData default',
    mainSrc.includes("ipcMain.handle('ember:prepareLanternData'") && mainSrc.includes('process.env.ProgramData'));
  check('preload bridges prepareLanternData', preloadSrc.includes('prepareLanternData'));
  check('LanternEngine.startDaemon uses the bridge, not userDataJoin(\'lantern\')',
    ctrlSrc.includes('prepareLanternData') && !ctrlSrc.includes("userDataJoin('lantern')"));
  check('LanternEngine surfaces a bridge failure honestly',
    sliceOf(ctrlSrc, 'async startDaemon()', 'async stopDaemon()').includes('Lantern data dir could not be prepared'));

  /* ================= 8 — Psiphon honesty gate ================= */
  check('buildPsiphonConfig carries the meek CDN scan key',
    sliceOf(ctrlSrc, 'function buildPsiphonConfig', 'class PsiphonEngine').includes('FrontedMeekCDNScanUseBuiltInSpec: true'));
  check('EmitDiagnosticNotices stays ON (the gate reads the notices)',
    sliceOf(ctrlSrc, 'function buildPsiphonConfig', 'class PsiphonEngine').includes('EmitDiagnosticNotices: true'));
  check('MLM identity constants untouched (verified real set)',
    ctrlSrc.includes("propagationChannelId: 'FFFFFFFFFFFFFFFF'") && ctrlSrc.includes("sponsorId: '1111111111111111'"));
  check('ProcEngine runs an engine extraProof inside the proof try',
    // BUILD 2049: ProcEngine.start is the single-flight wrapper;
    // the proof try lives in _startImpl.
    sliceOf(ctrlSrc, 'async _startImpl(extraArgs, configText, opts)', 'async stop()').includes("typeof opts.extraProof === 'function'"));
  check('Psiphon gate failure names the no-tunnel outcome',
    ctrlSrc.includes('Psiphon core established no tunnel within'));

  const R8 = {};
  (function harness8() {
    const noticeChunk = sliceOf(ctrlSrc, 'function parsePsiphonNotice', 'const PSIPHON_TUNNEL_BUDGET_MS');
    const psiChunk = sliceOf(ctrlSrc, 'class PsiphonEngine', '/* sing-box second core');
    check('extracted psiphon chunks', noticeChunk.includes('establishedTunnelsCount') && psiChunk.includes('waitTunnelProof'));
    class ProcEngine { constructor(e, c) { this.engine = e; this.cfg = c; this.running = false; } async stop() { this.running = false; } }
    const ENGINE_CFG = { psiphon: { proc: 'psiphon', socksPort: 10811 } };
    const words = [];
    const engineState = { set: (e, w) => words.push(w), get: () => words[words.length - 1] || 'Idle' };
    const isConnectedWord = w => String(w || '').toLowerCase() === 'connected';
    const sleep = () => Promise.resolve();
    const userDataJoin = async () => 'C:\\ud\\psiphon';
    const PSIPHON_TUNNEL_BUDGET_MS = 90000;
    const PSIPHON_PROOF_URL = 'https://speed.cloudflare.com/__down?bytes=1000';
    let fetchOk = true;
    const window = { ember: {
      stagePsiphon: async () => ({ ok: true, configPath: 'c', serverListPath: 's', dataDir: 'd' }),
      speedTest: async () => (fetchOk ? { ok: true, bytes: 1000, ms: 5 } : { ok: false, error: 'boom' }),
    } };
    const driver = `
      R8.tunnelsNotice = parsePsiphonNotice('{"noticeType":"Tunnels","data":{"count":2}}');
      R8.connectingNotice = parsePsiphonNotice('{"noticeType":"ConnectingServer","data":{"establishedTunnelsCount":1}}');
      R8.junk = parsePsiphonNotice('not json at all');
      R8.other = parsePsiphonNotice('{"noticeType":"Info","data":{}}');
      const eng = new PsiphonEngine();
      eng.running = true; words.push('Connected');
      eng.onOutput('{"noticeType":"Tunnels","data":{"count":0}}');
      R8.afterDrop = [eng.tunnelCount, words[words.length - 1], eng.tunnelLost];
      eng.onOutput('{"noticeType":"Tunnels","data":{"count":1}}');
      // F-15b (scan 2048): the restore no longer stamps Connected
      // synchronously on tunnel count — it re-runs the async fetch
      // proof (reproveTunnelRestore, single-flight). Await that
      // re-proof (the harness speedTest stub proves: fetchOk=true)
      // before reading the word; the check's intent — tunnel return
      // restores Connected — is unchanged.
      R8.backPromise = eng.reproveTunnelRestore().then(() => {
        R8.afterBack = [eng.tunnelCount, words[words.length - 1], eng.tunnelLost];
      });
    `;
    eval(noticeChunk + '\n' + psiChunk + '\n' + driver);
  })();
  return (async () => {
    check('harness: Tunnels notice parses its count', R8.tunnelsNotice === 2);
    check('harness: ConnectingServer notice parses establishedTunnelsCount', R8.connectingNotice === 1);
    check('harness: non-JSON / unrelated notices parse to null', R8.junk === null && R8.other === null);
    check('harness: tunnel drop to 0 after Connected flips back to Connecting',
      JSON.stringify(R8.afterDrop) === JSON.stringify([0, 'Connecting', true]), JSON.stringify(R8.afterDrop));
    await R8.backPromise;
    check('harness: tunnel return >= 1 restores Connected', JSON.stringify(R8.afterBack) === JSON.stringify([1, 'Connected', false]));
    // waitTunnelProof behavioural check with a fresh engine:
    const noticeChunk = sliceOf(ctrlSrc, 'function parsePsiphonNotice', 'const PSIPHON_TUNNEL_BUDGET_MS');
    const psiChunk = sliceOf(ctrlSrc, 'class PsiphonEngine', '/* sing-box second core');
    class ProcEngine { constructor(e, c) { this.engine = e; this.cfg = c; this.running = false; } async stop() { this.running = false; } }
    const ENGINE_CFG = { psiphon: { proc: 'psiphon', socksPort: 10811 } };
    const engineState = { set: () => {}, get: () => 'Connecting' };
    const isConnectedWord = w => String(w || '').toLowerCase() === 'connected';
    const sleep = () => Promise.resolve();
    const userDataJoin = async () => 'x';
    const PSIPHON_TUNNEL_BUDGET_MS = 90000;
    const PSIPHON_PROOF_URL = 'https://speed.cloudflare.com/__down?bytes=1000';
    const window = { ember: { speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }) } };
    const eng = eval(noticeChunk + '\n' + psiChunk + '\n;PsiphonEngine');
    const e2 = new eng();
    e2.tunnelCount = 1;
    let proof = 'unset';
    try { await e2.waitTunnelProof(); proof = 'resolved'; } catch (err) { proof = err.message; }
    check('harness: gate resolves when tunnelCount>=1 AND the real fetch succeeds', proof === 'resolved', proof);

    /* ================= 9 — shell.log ================= */
    check('toggleConnect logs its entry via shell.log',
      sliceOf(appSrc, 'async function toggleConnect', 'const proxyMode').includes("shellLog('shell toggleConnect engine='"));
    check('toggleConnect catch logs the failure via shell.log',
      appSrc.includes("shellLog('shell toggleConnect FAILED engine='"));
    check('shellLog is fire-and-forget (catch swallowed)',
      sliceOf(appSrc, 'function shellLog', '/* ---------- connect orchestration').includes("p.catch(() => {})"));

    /* ================= 10 — Mozilla on-page errors ================= */
    check('paintMozillaError paints the verbatim error into the account card',
      sliceOf(appSrc, 'function paintMozillaError', 'function mozillaAction').includes("'Mozilla core error: '"));
    check('sign-in / prepare actions are wrapped so failures paint on-page',
      (appSrc.match(/mozillaAction\(mozillaSignIn\)/g) || []).length >= 3 &&
      (appSrc.match(/mozillaAction\(mozillaPrepare\)/g) || []).length >= 2);
    check('guardian row failure also paints on-page',
      appSrc.includes("paintMozillaError(e); showSvcError(e);"));

    /* ================= 11 — DPI strategy scan ================= */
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
        async start(id) { seq.push('start:' + id); this.running = true; this.strategy = id; },
        async stop() { seq.push('stop'); this.running = false; this.strategy = null; },
        // Mirrors the real controller's verified stop (2047
        // adversarial fix H2): the mock's stop always lands.
        async stopVerified() { await this.stop(); return true; },
      };
      const window = { ember: { speedTest: async () => {
        seq.push('fetch:' + BYEDPI.strategy);
        return BYEDPI.strategy === 'zap-fake' ? { ok: false, error: 'fetch reset by peer' } : { ok: true, bytes: 1000, ms: 3 };
      } } };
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
}).catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
