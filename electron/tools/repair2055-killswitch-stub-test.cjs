'use strict';
/* BUILD 2055 (WS3, P-1) — the kill-switch RENDERER driver locks.
 *
 * The service+host half owns the persistent WFP rules; this half
 * owns USER INTENT (Android CoreService semantics: protection
 * holds on UNEXPECTED death; only user intent releases it). The
 * fixed contract: svc('killswitch.arm', {engine}) /
 * svc('killswitch.disarm', {}) / svc('killswitch.state', {}) →
 * {armed, interfaceIndex}; the covered set is exactly
 * {v2ray, mozilla} (KILLSWITCH_ENGINES in app.js — it must match
 * the host resolver's coverage). OpenVPN died with the 2059
 * engine cut; the coverage copy now lives in templates.json
 * (settings row + lantern engine row), not in a KILLSWITCH_COPY
 * const in app.js.
 *
 *   (i)   the Settings toggle is LIVE: toggleBinding +
 *         engineToggleBinding return {key:'killSwitch'} (no
 *         longer honest-disabled), smartRouting's honest-disable
 *         is untouched, and persistSetting flips + persists
 *         settings.killSwitch on and off; the row copy names
 *         the coverage exactly (V2Ray + Mozilla only).
 *   (ii)  a covered Connected stamp with the setting ON arms
 *         with the right engine; OFF stamps nothing; an
 *         uncovered engine never arms.
 *   (iii) a user disconnect of the last covered session
 *         disarms; a covered disconnect while another covered
 *         session is still Connected does not; an uncovered
 *         engine's disconnect never disarms.
 *   (iv)  the proc-death path (the REAL wireServiceEvents
 *         proc.exit handling in controllers.js) does NOT
 *         disarm — protection holds on unexpected death.
 *   (v)   startup reconcile: armed-with-no-session disarms and
 *         logs the stale release; not armed does nothing; a
 *         state error is logged and never throws.
 *   (vi)  an arm rejection is SURFACED by name on the face's
 *         error surface (Mozilla's page line + the sticky bar),
 *         never swallowed, and the arm call itself resolves
 *         (the session is not torn down).
 *   (vii) the Settings flip takes effect at flip time: ON arms
 *         for a live covered session, OFF disarms.
 *   (viii) B2 + W7 (adversarial-review fixes): boot awaits the
 *         adoption promise before the reconcile's disarm
 *         decision (source-order lock + the armed-but-live
 *         behavioural case in (v)); ALL driver service calls
 *         ride ONE serialized chain — a fast disarm cannot
 *         overtake a slow arm, and a failed call never breaks
 *         the chain.
 *
 * Run: node electron/tools/repair2055-killswitch-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const toolsDir = __dirname;
const electronDir = path.join(toolsDir, '..');
const rendererDir = path.join(electronDir, 'renderer');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const tplSrc = fs.readFileSync(path.join(rendererDir, 'templates.json'), 'utf8');

let fails = 0, count = 0;
function check(cond, name, extra) {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractFn(src, marker) {
  const a = src.indexOf(marker);
  if (a < 0) throw new Error('extract: marker not found: ' + marker);
  let depth = 0, end = -1;
  for (let i = src.indexOf('{', a); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) throw new Error('extract: no end for ' + marker);
  return src.slice(a, end);
}
function extractConst(src, marker) {
  const a = src.indexOf(marker);
  if (a < 0) throw new Error('extract: const not found: ' + marker);
  return src.slice(a, src.indexOf(';', a) + 1);
}

/* ================= stub bridge ================= */
const S = {
  calls: [], storeSets: [], events: [], armDelayMs: 0,
  armMode: 'ok', stateMode: 'ok', stateResult: { armed: false, interfaceIndex: null },
};
async function svcStub(method, params) {
  S.calls.push({ method, params });
  if (method === 'killswitch.arm') {
    S.events.push('arm:start');
    if (S.armDelayMs) await sleep(S.armDelayMs);
    if (S.armMode === 'fail') { S.events.push('arm:fail'); throw new Error('killswitch.arm: engine "mozilla" has no resolvable tunnel adapter (fixture)'); }
    S.events.push('arm:end');
    return { armed: true, interfaceIndex: 7 };
  }
  if (method === 'killswitch.disarm') { S.events.push('disarm:start'); return { armed: false, interfaceIndex: null }; }
  if (method === 'killswitch.state') {
    if (S.stateMode === 'fail') throw new Error('killswitch.state: service unreachable (fixture)');
    return S.stateResult;
  }
  return { ok: true };
}
function resetS() {
  S.calls = []; S.storeSets = []; S.events = []; S.armDelayMs = 0;
  S.armMode = 'ok'; S.stateMode = 'ok'; S.stateResult = { armed: false, interfaceIndex: null };
}
const ksCalls = (m) => S.calls.filter((c) => c.method === m);

/* BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * kill-switch driver calls go through the REAL HTTP API server
 * (shared http-stub-host.cjs); the app.js chunks resolve the
 * free storeSet helper + the controllers' svc (assigned after
 * the host starts). The proc.exit dispatch in (iv) travels the
 * REAL push path via a controllable WebSocket fake. */
const { startStubHost } = require('./http-stub-host.cjs');
let svc = null; // the controllers' svc, assigned once the host is up
let wsInstance = null;
async function storeSet(k, v) { S.storeSets.push({ k, v }); return true; }
async function startHost() {
  await startStubHost({
    hostCall: svcStub,
    meta: async () => ({ userData: 'C:\\ud' }),
    storeGet: async (k) => (k === undefined ? store : store[k]),
    storeSet,
    tcpPing: async () => ({ ok: true, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
  });
  class CtlWS {
    constructor(url) { this.url = url; this.readyState = 1; this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null; wsInstance = this; }
    send() {} close() {} addEventListener() {} removeEventListener() {}
  }
  CtlWS.CONNECTING = 0; CtlWS.OPEN = 1; CtlWS.CLOSING = 2; CtlWS.CLOSED = 3;
  global.WebSocket = CtlWS;
}
const firePush = (event, data) => { wsInstance.onmessage({ data: JSON.stringify({ v: 1, event, data }) }); };

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: {},
};
eval(ctlSrc);
const EC = global.window.EmberControllers;
const CTRLS = EC && EC.controllers;
const engineState = EC && EC.engineState;
const isConnectedWord = EC && EC.isConnectedWord;

/* ================= eval scope for the real app.js driver ================= */
let currentScreen = 'settings';
let store = { settings: {}, profiles: [] };
const P = { svcErrors: [], mozillaErrors: [], shellLogs: [] };
const showSvcError = (e) => { P.svcErrors.push(String((e && e.message) || e)); };
const paintMozillaError = (e) => { P.mozillaErrors.push(String((e && e.message) || e)); };
function resetP() { P.svcErrors = []; P.mozillaErrors = []; P.shellLogs = []; }

let F = null;
try {
  const src = [
    extractConst(appSrc, 'const ENGINE_LABEL'),
    extractConst(appSrc, 'const KILLSWITCH_ENGINES'),
    // BUILD 2059: the coverage copy lives in templates.json
    // now (no KILLSWITCH_COPY const in app.js anymore) — the
    // suite reads it from the parsed templates below.
    extractFn(appSrc, 'const SETTING_DEFAULTS'),
    extractFn(appSrc, 'function settingGet'),
    extractFn(appSrc, 'async function persistSetting'),
    extractFn(appSrc, 'function shellLog'),
    extractConst(appSrc, 'let killSwitchChain'),
    extractFn(appSrc, 'function killSwitchCall'),
    extractFn(appSrc, 'function killSwitchCovered'),
    extractFn(appSrc, 'function killSwitchAnyCoveredLive'),
    extractFn(appSrc, 'async function killSwitchArm'),
    extractFn(appSrc, 'async function killSwitchDisarm'),
    extractFn(appSrc, 'async function killSwitchUserDisconnected'),
    extractFn(appSrc, 'async function killSwitchOnToggleFlip'),
    extractFn(appSrc, 'async function killSwitchReconcileOnBoot'),
    extractFn(appSrc, 'function engineToggleBinding'),
    extractFn(appSrc, 'function toggleBinding'),
  ].join('\n');
  eval(src + '\n;F = { KILLSWITCH_ENGINES, settingGet, persistSetting, ' +
    'killSwitchCall, killSwitchCovered, killSwitchAnyCoveredLive, killSwitchArm, killSwitchDisarm, ' +
    'killSwitchUserDisconnected, killSwitchOnToggleFlip, killSwitchReconcileOnBoot, ' +
    'engineToggleBinding, toggleBinding };');
} catch (e) { check(false, 'harness: app.js kill-switch driver extracts + evals', String((e && e.message) || e)); }
check(!!F, 'harness: the real kill-switch driver loaded');
check(!!CTRLS && !!engineState, 'harness: controllers load (real engineState + wireServiceEvents)');

(async () => {
  await startHost();
  svc = EC.svc;
  if (!F || !CTRLS) { console.log('---'); console.log(count + ' checks, ' + fails + ' failures'); process.exit(1); }
  const drainWords = () => { for (const e of ['v2ray', 'mozilla', 'lantern']) engineState.set(e, 'Idle'); };

  /* ================= (i) the toggle is live + persists ================= */
  {
    resetS(); resetP(); drainWords();
    store = { settings: {}, profiles: [] };
    const b1 = F.toggleBinding('Kill switch', {});
    check(!!b1 && b1.key === 'killSwitch' && !b1.disabled,
      '(i) toggleBinding returns {key:killSwitch} — no longer honest-disabled', JSON.stringify(b1));
    const b2 = F.engineToggleBinding('kill switch', 'mozilla');
    check(!!b2 && b2.key === 'killSwitch' && !b2.disabled,
      '(i) engineToggleBinding returns {key:killSwitch} — the engine-section path is live too', JSON.stringify(b2));
    const b3 = F.toggleBinding('Smart routing', {});
    check(!!b3 && !!b3.disabled && !/Smart routing is not wired/.test(b3.disabled) &&
      !/smartRouting: (true|false)/.test(appSrc),
      '(i) smartRouting dead key + row REMOVED (BUILD 2063 H-4 wire-or-remove); only the generic guard remains', JSON.stringify(b3));
    check(!/Kill switch is not wired on Windows yet/.test(appSrc),
      '(i) the old kill-switch honest-disable text is GONE from app.js');
    await F.persistSetting('killSwitch', true);
    check(store.settings.killSwitch === true &&
      S.storeSets.some((s) => s.k === 'settings' && s.v && s.v.killSwitch === true),
      '(i) flipping ON persists settings.killSwitch=true through the standard store mechanism');
    check(F.settingGet('killSwitch') === true, '(i) settingGet reads the persisted ON');
    await F.persistSetting('killSwitch', false);
    check(store.settings.killSwitch === false && F.settingGet('killSwitch') === false,
      '(i) flipping OFF persists settings.killSwitch=false');
    /* The coverage copy lives in templates.json (settings row
     * + lantern engine row); app.js carries no KILLSWITCH_COPY
     * const anymore. */
    const tpl = JSON.parse(tplSrc);
    const COPY = 'guards V2Ray, Mozilla and Lantern sessions.'; // BUILD 2063 (H-3)
    check(!/KILLSWITCH_COPY/.test(appSrc),
      '(i) no KILLSWITCH_COPY const remains in app.js (the copy moved to templates.json)');
    check(new RegExp(COPY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(tpl.settings || ''),
      '(i) the settings kill-switch row names the coverage exactly (V2Ray + Mozilla + Lantern, BUILD 2063 H-3)');
    check(/Kill switch<\/div><div class="ds">Block traffic if the tunnel drops — guards V2Ray, Mozilla and Lantern sessions\.<\/div>/.test(tpl.lantern || ''),
      '(i) the lantern engine row carries the same coverage copy in the new krow markup');
    check(JSON.stringify(F.KILLSWITCH_ENGINES) === JSON.stringify(['v2ray', 'mozilla', 'lantern']),
      '(i) the covered set is exactly {v2ray, mozilla, lantern} in ONE place (KILLSWITCH_ENGINES)');
  }

  /* ================= (ii) Connected stamp arms ================= */
  {
    resetS(); resetP(); drainWords();
    store = { settings: { killSwitch: true }, profiles: [] };
    await F.killSwitchArm('v2ray');
    check(ksCalls('killswitch.arm').length === 1 && ksCalls('killswitch.arm')[0].params.engine === 'v2ray',
      '(ii) setting ON + v2ray Connected stamp → killswitch.arm {engine:v2ray}', JSON.stringify(S.calls));
    resetS();
    await F.killSwitchArm('mozilla');
    check(ksCalls('killswitch.arm').length === 1 && ksCalls('killswitch.arm')[0].params.engine === 'mozilla',
      '(ii) setting ON + mozilla Connected stamp → killswitch.arm {engine:mozilla}');
    resetS();
    await F.killSwitchArm('lantern');
    check(ksCalls('killswitch.arm').length === 1 && ksCalls('killswitch.arm')[0].params.engine === 'lantern',
      '(ii) BUILD 2063 (H-3): lantern Connected stamp arms (host identifies its adapter or refuses by name)');
    resetS();
    store = { settings: { killSwitch: false }, profiles: [] };
    await F.killSwitchArm('v2ray');
    check(ksCalls('killswitch.arm').length === 0,
      '(ii) setting OFF + Connected stamp → no arm');
    check(/engineState\.on\(\(eng, word\) => \{ if \(eng && isConnectedWord\(word\)\) killSwitchArm\(eng\)\.catch/.test(appSrc),
      '(ii) boot registers the Connected-stamp arm listener on engineState (adoption listener idiom)');
  }

  /* ================= (iii) user disconnect disarms ================= */
  {
    resetS(); resetP();
    store = { settings: { killSwitch: true }, profiles: [] };
    engineState.set('v2ray', 'Connected');
    engineState.set('v2ray', 'Idle');   // the engine's own stop settled (toggleConnect awaits it first)
    await F.killSwitchUserDisconnected('v2ray');
    check(ksCalls('killswitch.disarm').length === 1,
      '(iii) user disconnect of the last covered session → killswitch.disarm', JSON.stringify(S.calls));
    resetS();
    engineState.set('mozilla', 'Connected');
    await F.killSwitchUserDisconnected('v2ray');
    check(ksCalls('killswitch.disarm').length === 0,
      '(iii) covered disconnect while Mozilla is still Connected does NOT disarm (not the last covered session)');
    engineState.set('mozilla', 'Idle');
    resetS();
    await F.killSwitchUserDisconnected('lantern');
    check(ksCalls('killswitch.disarm').length === 1,
      '(iii) BUILD 2063 (H-3): lantern user disconnect disarms (last covered session)');
    /* Regression lock (integration, repair2049d O-1b): with the
     * setting OFF nothing was ever armed, so a covered
     * disconnect must make NO disarm call at all — a needless
     * disarm could paint a false "protection may still be
     * holding" error on a switch that was never on. */
    store = { settings: { killSwitch: false }, profiles: [] };
    resetS();
    await F.killSwitchUserDisconnected('v2ray');
    check(ksCalls('killswitch.disarm').length === 0,
      '(iii) with the setting OFF a covered disconnect makes NO disarm call (nothing was armed)');
    store = { settings: { killSwitch: true }, profiles: [] };
    const tcStart = appSrc.indexOf('async function toggleConnect');
    /* Slice to the funnel's end marker, not a fixed length —
     * ADV3-4's cleanup guards pushed the Mozilla branch past
     * the old 14000-char window. */
    const tcEnd = tcStart >= 0 ? appSrc.indexOf('/* ---------- note/error bar', tcStart) : -1;
    const tc = tcStart >= 0 && tcEnd > tcStart ? appSrc.slice(tcStart, tcEnd) : '';
    /* BUILD 2067 fix ADV3-4: the disconnect ends its captured
     * session by identity (stale branch first, genuine second)
     * — the genuine end is the last one in the funnel. */
    const endTrafficAt = tc.lastIndexOf('await endTrafficSession(sessionAtDisconnect);');
    check(endTrafficAt >= 0 && tc.indexOf('await killSwitchUserDisconnected(engine);', endTrafficAt) > endTrafficAt,
      '(iii) toggleConnect\'s v2ray disconnect path calls killSwitchUserDisconnected AFTER the stop settles');
    check(/if \(ksWasConnected\) await killSwitchUserDisconnected\(engine\);/.test(tc),
      '(iii) toggleConnect\'s mozilla disconnect path disarms only when it WAS connected (a connect never disarms)');
  }

  /* ================= (iv) proc death does NOT disarm ================= */
  {
    resetS(); resetP(); drainWords();
    store = { settings: { killSwitch: true }, profiles: [] };
    EC.wireServiceEvents();
    check(!!wsInstance && typeof wsInstance.onmessage === 'function', '(iv) the real wireServiceEvents subscribed (push socket created)');
    CTRLS.v2ray.running = true;
    engineState.set('v2ray', 'Connected');
    await F.killSwitchArm('v2ray');           // the session armed the switch
    check(ksCalls('killswitch.arm').length === 1, '(iv) setup: the live session armed the switch');
    resetS();
    firePush('proc.exit', { name: 'xray', code: 1 });   // unexpected death
    await sleep(10);
    check(engineState.get('v2ray') === 'Failed',
      '(iv) the proc-exit handling stamps the dead engine Failed', engineState.get('v2ray'));
    check(ksCalls('killswitch.disarm').length === 0,
      '(iv) unexpected proc death does NOT disarm — protection holds (the point of the feature)',
      JSON.stringify(S.calls));
    /* BUILD 2059: controllers.js now maps the killswitch.*
     * verbs to HTTP routes in svc() (transport only) — the
     * lock is that the proc-exit HANDLER still never disarms. */
    const handleSlice = ctlSrc.slice(ctlSrc.indexOf('const handleSvcEvent = ev => {'));
    check(!/killswitch/i.test(handleSlice),
      '(iv) controllers.js (the proc-exit path) contains no killswitch call at all');
    CTRLS.v2ray.running = false;
  }

  /* ================= (v) startup reconcile ================= */
  {
    resetS(); resetP(); drainWords();
    S.stateResult = { armed: true, interfaceIndex: 7 };
    await F.killSwitchReconcileOnBoot();
    check(ksCalls('killswitch.state').length === 1 && ksCalls('killswitch.disarm').length === 1,
      '(v) armed at start with no live covered session → stale switch released', JSON.stringify(S.calls));
    /* BUILD 2059: shellLog is fire-and-forget over HTTP — the
     * round-trip lands a tick after reconcile returns. */
    await sleep(50);
    const logs = S.calls.filter((c) => c.method === 'shell.log').map((c) => String(c.params && c.params.line));
    check(logs.some((l) => /stale kill switch left armed by a previous session/.test(l)),
      '(v) the stale release leaves its log line', JSON.stringify(logs));
    resetS();
    S.stateResult = { armed: false, interfaceIndex: null };
    await F.killSwitchReconcileOnBoot();
    check(ksCalls('killswitch.state').length === 1 && ksCalls('killswitch.disarm').length === 0,
      '(v) not armed at start → reconcile does nothing');
    resetS();
    S.stateMode = 'fail';
    let threw = null;
    try { await F.killSwitchReconcileOnBoot(); } catch (e) { threw = e; }
    check(!threw && ksCalls('killswitch.disarm').length === 0,
      '(v) a state error never throws out of reconcile (startup is not blocked)', threw && threw.message);
    await sleep(50);
    const logs2 = S.calls.filter((c) => c.method === 'shell.log').map((c) => String(c.params && c.params.line));
    check(logs2.some((l) => /state check failed/.test(l)),
      '(v) the state error is logged', JSON.stringify(logs2));
    check(/await killSwitchReconcileOnBoot\(\)\.catch\(\(\) => \{\}\);/.test(appSrc),
      '(v) boot awaits the reconcile behind a .catch guard (a reconcile failure never breaks startup)');
    /* B2 behavioural half: the reconcile's disarm decision is
     * sound IFF a covered session that adoption made live is
     * already stamped when it runs — with one live, an armed
     * state is NOT stale and must not be released. (The boot
     * ORDERING that guarantees the stamp landed first is the
     * source lock in (viii).) */
    resetS(); resetP(); drainWords();
    S.stateResult = { armed: true, interfaceIndex: 7 };
    engineState.set('mozilla', 'Connected');   // the adopted session IS live by reconcile time
    await F.killSwitchReconcileOnBoot();
    check(ksCalls('killswitch.state').length === 1 && ksCalls('killswitch.disarm').length === 0,
      '(v/B2) armed at start BUT an adopted covered session is live → NO disarm (protection holds under the live session)',
      JSON.stringify(S.calls));
    engineState.set('mozilla', 'Idle');
  }

  /* ================= (vi) arm rejection is surfaced ================= */
  {
    resetS(); resetP(); drainWords();
    store = { settings: { killSwitch: true }, profiles: [] };
    S.armMode = 'fail';
    let threw = null;
    try { await F.killSwitchArm('mozilla'); } catch (e) { threw = e; }
    check(!threw, '(vi) an arm rejection does not throw out of the driver (the session is not torn down)',
      threw && threw.message);
    check(P.mozillaErrors.some((t) => /Kill switch could not be armed for Mozilla/.test(t) &&
        /no resolvable tunnel adapter \(fixture\)/.test(t) && /NOT protected/.test(t)),
      '(vi) the rejection is painted BY NAME on the Mozilla face error line (paintMozillaError)',
      JSON.stringify(P.mozillaErrors));
    check(P.svcErrors.some((t) => /Kill switch could not be armed for Mozilla/.test(t)),
      '(vi) the rejection also reaches the sticky error bar', JSON.stringify(P.svcErrors));
    resetP(); resetS(); S.armMode = 'fail';
    try { await F.killSwitchArm('v2ray'); } catch (e) { threw = e; }
    check(P.svcErrors.some((t) => /Kill switch could not be armed for V2Ray/.test(t) && /NOT protected/.test(t)),
      '(vi) a v2ray arm rejection is surfaced by name on the error bar', JSON.stringify(P.svcErrors));
  }

  /* ================= (vii) toggle flip takes effect at flip time ================= */
  {
    resetS(); resetP(); drainWords();
    store = { settings: { killSwitch: true }, profiles: [] };   // persistSetting already ran (wireToggles order)
    engineState.set('mozilla', 'Connected');
    await F.killSwitchOnToggleFlip(true);
    check(ksCalls('killswitch.arm').length === 1 && ksCalls('killswitch.arm')[0].params.engine === 'mozilla',
      '(vii) flipped ON while Mozilla is Connected → arms for that session', JSON.stringify(S.calls));
    resetS();
    await F.killSwitchOnToggleFlip(false);
    check(ksCalls('killswitch.disarm').length === 1,
      '(vii) flipped OFF → disarms (user intent)');
    /* BUILD 2062 FIX4 (FIX4-KS2): the 2062 MATRIX-5 twin-toggle
     * repaint (syncTogglesForKey) sits between the persist and the
     * WS3 flip — the product order persist → repaint → flip is
     * correct, so the pin allows exactly that one line there
     * instead of demanding the comment immediately after the
     * persist. The flip still follows the standard persist. */
    check(/await persistSetting\(b\.key, on\);\s*\n\s*(?:syncTogglesForKey\(b\.key, on\);\s*\n\s*)?\/\/ BUILD 2055 \(WS3\)[\s\S]{0,200}?if \(b\.key === 'killSwitch'\) await killSwitchOnToggleFlip\(on\);/.test(appSrc),
      '(vii) wireToggles calls killSwitchOnToggleFlip right after the standard persistSetting');
    engineState.set('mozilla', 'Idle');
  }

  /* ================= (viii) B2 boot ordering + W7 chain ================= */
  {
    /* B2 source-order lock: boot must not decide stale-vs-live
     * until adoption has fully settled. The implemented shape:
     * maybeReconcile captures its inner reconcile(...).then(
     * autoConnect) chain into the boot-local `adoptionPromise`;
     * boot's tail calls maybeReconcile, then `await
     * adoptionPromise;`, then — and only then — `await
     * killSwitchReconcileOnBoot()`. */
    const bootSrc = appSrc.slice(appSrc.indexOf('async function boot()'));
    const iMaybe = bootSrc.indexOf("maybeReconcile({ state: 'running' });");
    const iAwaitAdopt = bootSrc.indexOf('await adoptionPromise;');
    const iKsReconcile = bootSrc.indexOf('await killSwitchReconcileOnBoot()');
    check(/let adoptionPromise = Promise\.resolve\(\);/.test(bootSrc) &&
      /adoptionPromise = reconcile\(\{ proxyMode:/.test(bootSrc),
      '(viii/B2) maybeReconcile captures its inner reconcile chain into the boot-local adoptionPromise');
    check(iMaybe >= 0 && iAwaitAdopt > iMaybe && iKsReconcile > iAwaitAdopt,
      '(viii/B2) boot order: maybeReconcile → await adoptionPromise → await killSwitchReconcileOnBoot (the disarm decision is made only after adoption settles)',
      'maybe=' + iMaybe + ' awaitAdopt=' + iAwaitAdopt + ' ksReconcile=' + iKsReconcile);
    check((bootSrc.match(/killSwitchReconcileOnBoot\(\)/g) || []).length === 1,
      '(viii/B2) boot invokes killSwitchReconcileOnBoot exactly once — the post-adoption awaited call (no earlier un-awaited fire remains)');

    /* W7 routing lock: every killswitch service call in the
     * driver goes through killSwitchCall (the one chain); no
     * direct svc('killswitch.…') call in code bypasses it (the
     * only mentions are the header comment naming the contract). */
    const svcKsLines = appSrc.split('\n').filter((l) => l.includes("svc('killswitch."));
    check(svcKsLines.every((l) => /^\s*\*/.test(l)),
      '(viii/W7) no killswitch service call bypasses the serialized chain', JSON.stringify(svcKsLines));
    check((appSrc.match(/killSwitchCall\('killswitch\./g) || []).length === 4,
      '(viii/W7) all four driver service calls (arm, disarm, state, reconcile-disarm) route through killSwitchCall',
      String((appSrc.match(/killSwitchCall\('killswitch\./g) || []).length));

    /* W7 behavioural: a slow arm followed IMMEDIATELY by a
     * disarm — the disarm's service call must not even START
     * until the arm has fully settled (arm:start → arm:end →
     * disarm:start), and the recorded call order is arm→disarm. */
    resetS(); resetP(); drainWords();
    store = { settings: { killSwitch: true }, profiles: [] };
    S.armDelayMs = 40;
    const armP = F.killSwitchArm('v2ray');
    const disarmP = F.killSwitchDisarm('ordering probe (fixture)');
    await Promise.all([armP, disarmP]);
    check(S.events.indexOf('arm:start') >= 0 &&
      S.events.indexOf('arm:end') > S.events.indexOf('arm:start') &&
      S.events.indexOf('disarm:start') > S.events.indexOf('arm:end'),
      '(viii/W7) a fast disarm waits behind a slow in-flight arm through the chain (arm settles before the disarm call starts)',
      JSON.stringify(S.events));
    check(JSON.stringify(S.calls.map((c) => c.method).filter((m) => m.startsWith('killswitch.'))) ===
      JSON.stringify(['killswitch.arm', 'killswitch.disarm']),
      '(viii/W7) the service recorded the calls in arm→disarm order', JSON.stringify(S.calls));
    /* W7 chain survival: a FAILED call must not break the
     * chain — the next call still reaches the service. */
    resetS(); resetP();
    S.armMode = 'fail';
    await F.killSwitchArm('mozilla');            // the driver surfaces + swallows; the chain link rejected
    await F.killSwitchDisarm('after a failed arm (fixture)');
    check(ksCalls('killswitch.disarm').length === 1,
      '(viii/W7) a failed arm does not break the chain — a later disarm still reaches the service',
      JSON.stringify(S.calls));
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('harness error: ' + ((e && e.stack) || e)); process.exit(1); });
