'use strict';
/* Repair-2048J (BUILD 2048, G4 — Mozilla in-app flow ADVERSARIAL
 * FIX ROUND). Behavioural regression locks for the adversarial
 * review of the 2048E flow:
 *   B1  the sign-in VIEW phase must poll CONCURRENTLY (the core
 *       session exists from POST /api/signin) and ONE shell-side
 *       deadline (the core's 15-min bound) covers BOTH phases;
 *       main must intercept SPA (did-navigate-in-page) success
 *       transitions, not only will-navigate/will-redirect.
 *   H1  the sign-in window confines ALL main-frame navigations +
 *       redirects to accounts.firefox.com (foreign denied, the
 *       window stays on FxA), window.open is denied, and the
 *       intercept prefix is the FULL contract prefix incl. the
 *       client id a2270f727f45f648 (another client's success URL
 *       is NOT intercepted).
 *   H2  sign-in runs the same adoption path as start(): after an
 *       app restart with the core on a moved port, sign-in aims
 *       at the recorded listen and never reports the false
 *       "core not running".
 *   H3  single-flight: a second tap joins the in-flight flow —
 *       exactly ONE POST /api/signin; the session id is per-flow
 *       state (activeSignInId), never a shared global.
 *   H4  need_captcha carries the core's captcha data-URL image
 *       into the answer prompt.
 *   M1  cancel exists: net:httpLocal allows DELETE scoped to the
 *       signin session route only; cancel sends it.
 *   M2  the answer prompt fires ONCE per step instance; dismissal
 *       cancels honestly (DELETE + settle); the deadline races an
 *       open prompt.
 *   M3  prepare during a live core follows the adoption rule
 *       (a dashboard answering at the configured listen is never
 *       port-moved); the sign-in flow pins its start base and
 *       fails honestly if the listen changes mid-flow.
 *   M4  MozillaController.stop() cancels an in-flight sign-in.
 *   M5  location pick while Connected re-proves: the word drops
 *       to Connecting and Connected is re-earned (or Failed).
 *   L1  timeout classes are the contract's: 10 s normal /
 *       60 s slow (prepare) / 150 s ping; a renderer-asked
 *       httpLocal timeout is honoured as asked, not floored to
 *       a global 1 s clamp pretending to be per-call design.
 *   L2  the ping gate distinguishes core-unreachable from
 *       no-account (app.js source lock).
 *   L3  401 wording is per-call and leads with the core's words
 *       (never "Prepare unavailable" for a ping failure).
 *   L4  the paste box is disabled while the view flow is in
 *       flight and the pasted URL is cleared after use (app.js
 *       source lock).
 *   L5  the sign-in window uses a dedicated session partition.
 *
 * Part A loads the REAL renderer/controllers.js under a window
 * stub with a scripted fake core. Part B evaluates app.js's real
 * emberDialog under a DOM stub. Part C source-locks app.js
 * wiring. Part D loads the REAL main.js under an electron stub
 * and EXECUTES the sign-in-window + httpLocal + prepare handlers.
 * Run: node electron/tools/repair2048j-stub-test.cjs */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function raceTimeout(p, ms) {
  let settled = false, val, err;
  p.then(v => { settled = true; val = v; }, e => { settled = true; err = e; });
  const t0 = Date.now();
  while (!settled && Date.now() - t0 < ms) await sleep(10);
  return { settled, val, err, elapsed: Date.now() - t0 };
}
function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}

/* ================= Part A — controllers under a stub ================= */
const AUTH_URL = 'https://accounts.firefox.com/oauth/authorize?client_id=a2270f727f45f648&state=ST8';
const S = {
  calls: [], httpCalls: [], words: [],
  mozRunning: true, prepCalls: 0,
  corePort: 10820, livePort: 10820, recorded: null,
  mode: 'advance', advanceAfter: 3, polls: 0, signInPosts: 0, deletes: [],
  answers: [], browserAnswers: [], statusFails: false, ping401: false,
  lastState: null,
};
function resetCore() {
  S.httpCalls = []; S.polls = 0; S.signInPosts = 0; S.deletes = [];
  S.answers = []; S.browserAnswers = []; S.mode = 'advance'; S.advanceAfter = 3;
  S.statusFails = false; S.ping401 = false; S.lastState = null;
  S.corePort = 10820; S.livePort = 10820; S.recorded = null; S.mozRunning = true;
}
async function httpLocalImpl(method, p, body, timeoutMs) {
  S.httpCalls.push([method, p, body, timeoutMs]);
  const j = (status, json) => ({ status, json, text: '' });
  if (S.livePort !== S.corePort) return { status: 0, error: 'dashboard unreachable', json: null, text: '' };
  if (method === 'POST' && p === '/api/signin') {
    S.signInPosts++;
    return j(202, { id: 'sess1', step: 'need_browser', auth_url: AUTH_URL, message: "Sign in on Mozilla's page" });
  }
  if (method === 'GET' && p === '/api/signin/sess1') {
    S.polls++;
    if (S.mode === 'needcode' && !S.answered) {
      S.lastState = { id: 'sess1', step: 'need_email_code', message: 'Enter the code Mozilla emailed you' };
      return j(200, S.lastState);
    }
    if (S.mode === 'captcha' && !S.answered) {
      S.lastState = { id: 'sess1', step: 'need_captcha', message: 'Type the characters in the image', captcha: 'data:image/png;base64,QUJD' };
      return j(200, S.lastState);
    }
    const done = S.answered || (S.mode === 'advance' && S.polls >= S.advanceAfter) || S.mode === 'done';
    S.lastState = { id: 'sess1', step: done ? 'done' : 'need_browser',
      message: done ? 'Account added' : "Sign in on Mozilla's page",
      email: done ? 'rayan@example.com' : '', account_id: done ? 'acc1' : '',
      auth_url: done ? '' : AUTH_URL };
    return j(200, S.lastState);
  }
  if (method === 'POST' && p === '/api/signin/sess1') {
    S.answers.push(body);
    if (body && body.value) S.answered = true;
    return j(200, { id: 'sess1', step: 'working', message: 'Signing in' });
  }
  if (method === 'POST' && p === '/api/signin/sess1/browser') {
    S.browserAnswers.push(body);
    S.answered = true;
    return j(200, { id: 'sess1', step: 'working', message: 'Getting the account token' });
  }
  if (method === 'DELETE' && p === '/api/signin/sess1') { S.deletes.push(p); return j(200, { cancelled: true }); }
  if (method === 'GET' && p === '/api/status') {
    if (S.statusFails) return j(500, { error: 'proxy dead' });
    return j(200, { state: { phase: 'off' }, accounts: { total: 1 }, active_account: { email: 'rayan@example.com' } });
  }
  if (method === 'POST' && p === '/api/locations/ping') {
    if (S.ping401) return j(401, { error: 'dashboard login required' });
    return j(200, { locations: [], pinged_at: 'x', target: 'www.google.com:443' });
  }
  if (method === 'POST' && p === '/api/location') return j(200, {});
  if (method === 'POST' && p === '/api/bootstrap/prepare') return j(200, { ok: true });
  return j(404, { error: 'unknown route ' + p });
}
async function svcImpl(method, params) {
  S.calls.push([method, params]);
  switch (method) {
    case 'shell.log': return { ok: true };
    case 'proc.state': return { running: params.name === 'mozilla' ? S.mozRunning : false };
    case 'proc.start': if (params.name === 'mozilla') S.mozRunning = true; return { ok: true };
    case 'proc.stop': if (params.name === 'mozilla') S.mozRunning = false; return { ok: true };
    default: return { ok: true };
  }
}
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true },
  ember: {
    call: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: { get: async () => null, set: async () => {} },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async () => ({ ok: true, bytes: 1, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => { S.prepCalls++; return { ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:' + S.corePort }; },
    mozillaRecordedListen: async () => {
      if (S.recorded) S.livePort = Number(String(S.recorded).split(':').pop());
      return S.recorded;
    },
    stagePsiphon: async () => ({ ok: true }),
    aetherIdentityExists: async () => true,
    httpLocal: httpLocalImpl,
    openExternal: async () => true,
    onEvent: () => {},
  },
};

(async () => {
  eval(ctrlSrc);
  const EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers && EC.controllers.mozilla, 'A: controllers load under the stub');
  const moz = EC.controllers.mozilla;
  EC.engineState.on((e, w) => S.words.push(e + ':' + w));
  const resetMoz = () => {
    moz._corePreparedSession = true;
    moz.dashboardBase = 'http://127.0.0.1:10820';
    S.answered = false;
  };

  /* ---------- B1: poll runs CONCURRENTLY with the view phase ---------- */
  resetCore(); resetMoz();
  S.advanceAfter = 100000; // the poll alone cannot finish: the view answer must drive it
  let releaseView = null;
  const viewP = new Promise(r => { releaseView = r; });
  const flowP1 = moz.mozillaSignInFlow({ openSignInView: () => viewP, intervalMs: 10, timeoutMs: 5000 });
  await sleep(160);
  const pollsDuringView = S.polls;
  ok(pollsDuringView >= 2, 'B1: the sign-in poll runs while the sign-in view is still open', 'polls=' + pollsDuringView);
  releaseView({ code: 'CODE42', state: 'ST8', error: '' });
  const r1 = await raceTimeout(flowP1, 3000);
  ok(r1.settled && !r1.err && r1.val && r1.val.step === 'done',
    'B1: the flow completes once the intercepted answer lands', r1.err && r1.err.message);
  ok(S.browserAnswers.length === 1 && S.browserAnswers[0].code === 'CODE42',
    'B1: the intercepted {code, state} was handed to the core', JSON.stringify(S.browserAnswers));

  /* ---------- B1: ONE deadline covers the view phase too ---------- */
  resetCore(); resetMoz(); S.mode = 'stay';
  const flowP2 = moz.mozillaSignInFlow({ openSignInView: () => new Promise(() => {}), intervalMs: 10, timeoutMs: 250 });
  const r2 = await raceTimeout(flowP2, 2500);
  ok(r2.settled && !!r2.err && /not verified in time/.test(r2.err.message),
    'B1: a view that never answers is ended by the ONE flow deadline (core words), not an infinite hang',
    r2.settled ? (r2.err && r2.err.message) : 'never settled');
  /* BUILD 2053 RE-PIN (M4): the deadline is NOT a deliberate
   * user act — the flow still settles on the ONE deadline
   * (asserted above) but NO core DELETE is sent; the abandoned
   * session is ended by the core's own 15-min bound. */
  ok(S.deletes.length === 0, 'B1/M1: the deadline settles the flow WITHOUT a core session DELETE (BUILD 2053 M4)', 'deletes=' + S.deletes.length);

  /* ---------- H2: sign-in adopts a core running on a moved port ---------- */
  resetCore(); resetMoz();
  moz._corePreparedSession = false;
  S.corePort = 10821; S.livePort = 10820; S.recorded = '127.0.0.1:10821'; S.prepCalls = 0;
  const r3 = await raceTimeout(moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 10, timeoutMs: 5000 }), 3000);
  ok(r3.settled && !r3.err && r3.val && r3.val.step === 'done',
    'H2: sign-in after a restart aims at the recorded listen of the still-running core',
    r3.err && r3.err.message);
  ok(S.prepCalls === 0, 'H2/M3: sign-in does NOT re-prepare under a running core (no port move)', 'prep=' + S.prepCalls);
  ok(moz.dashboardBase === 'http://127.0.0.1:10821', 'H2: the flow base is the recorded listen', moz.dashboardBase);

  /* ---------- H3: single-flight + per-flow session id ---------- */
  resetCore(); resetMoz();
  S.advanceAfter = 8; // keep the flow in flight long enough to observe its session state
  const fA = moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 10, timeoutMs: 5000 });
  const fB = moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 10, timeoutMs: 5000 });
  await sleep(25);
  const idDuring = typeof moz.activeSignInId === 'function' ? moz.activeSignInId() : '__missing__';
  const both = await raceTimeout(Promise.all([fA, fB]), 3000);
  ok(S.signInPosts === 1, 'H3: a double-tap starts exactly ONE POST /api/signin', 'posts=' + S.signInPosts);
  ok(both.settled && !both.err && both.val[0].step === 'done' && both.val[1].step === 'done',
    'H3: the second tap joins the in-flight flow and shares its verdict', both.err && both.err.message);
  ok(idDuring === 'sess1', 'H3: the live session id is per-flow controller state while in flight', String(idDuring));
  ok(typeof moz.activeSignInId === 'function' && moz.activeSignInId() === '',
    'H3: no session id lingers after the flow settles (the paste box cannot cross-answer a dead session)',
    String(typeof moz.activeSignInId === 'function' && moz.activeSignInId()));

  /* ---------- M1/M4: deliberate cancel + stop() cancel the flow ---------- */
  /* BUILD 2053 fix round (W7) RE-PIN: cancelSignInFlow() had
   * zero callers and is REMOVED. The deliberate user cancel
   * surface is the sign-in view's own close — driven here by
   * resolving the view promise with null (user closed it),
   * which lands in the flow's !viewResult branch: exactly
   * one core DELETE and an honest window-closed settle. */
  resetCore(); resetMoz(); S.mode = 'stay';
  let closeView4 = null;
  const flowP4 = moz.mozillaSignInFlow({ openSignInView: () => new Promise(r => { closeView4 = r; }), intervalMs: 10, timeoutMs: 30000 });
  await sleep(120);
  ok(typeof moz.cancelSignInFlow === 'undefined',
    'W7: cancelSignInFlow no longer exists (dead code removed)');
  if (closeView4) closeView4(null);
  const r4 = await raceTimeout(flowP4, 2500);
  ok(r4.settled && !!r4.err && /closed/i.test(r4.err.message),
    'M1: user view-close (the deliberate cancel) settles the in-flight flow', r4.settled ? (r4.err && r4.err.message) : 'never settled');
  ok(S.deletes.length === 1 && S.deletes[0] === '/api/signin/sess1',
    'M1: view-close cancel sends DELETE /api/signin/{id} exactly once', JSON.stringify(S.deletes));
  const pollsAtCancel = S.polls;
  await sleep(150);
  ok(S.polls === pollsAtCancel, 'M4: the poll ceases after cancellation', 'polls ' + pollsAtCancel + ' -> ' + S.polls);

  resetCore(); resetMoz(); S.mode = 'stay'; S.mozRunning = true;
  const flowP5 = moz.mozillaSignInFlow({ openSignInView: () => new Promise(() => {}), intervalMs: 10, timeoutMs: 30000 });
  await sleep(120);
  await moz.stop().catch(() => {});
  const r5 = await raceTimeout(flowP5, 2500);
  /* BUILD 2053 RE-PIN (M4): engine stop is lifecycle teardown,
   * not a deliberate user cancel — stop() now ABANDONS the
   * in-flight sign-in (abandonSignInFlow): the flow still
   * settles as cancelled, but NO core DELETE is sent. */
  ok(r5.settled && !!r5.err && /cancel/i.test(r5.err.message) && S.deletes.length === 0,
    'M4: MozillaController.stop() abandons an in-flight sign-in (flow settles cancelled, NO core DELETE — BUILD 2053 M4)',
    (r5.settled ? (r5.err && r5.err.message) : 'never settled') + ' deletes=' + S.deletes.length);
  S.mozRunning = true;

  /* ---------- M2: prompt once per step; dismissal cancels ---------- */
  resetCore(); resetMoz(); S.mode = 'needcode';
  let promptCalls = 0;
  const flowP6 = moz.mozillaSignInFlow({
    openExternal: async () => true,
    answerPrompt: async () => { promptCalls++; return null; },
    intervalMs: 10, timeoutMs: 4000,
  });
  const r6 = await raceTimeout(flowP6, 3000);
  ok(promptCalls === 1, 'M2: the answer prompt fires ONCE for the step instance, not every poll tick', 'prompts=' + promptCalls);
  ok(r6.settled && !!r6.err && /cancel/i.test(r6.err.message) && S.deletes.length === 1,
    'M2: dismissing the prompt cancels the flow honestly (DELETE + settle, no silent re-ask loop)',
    (r6.settled ? (r6.err && r6.err.message) : 'never settled') + ' deletes=' + S.deletes.length);

  /* ---------- M2: the deadline races an open prompt ---------- */
  resetCore(); resetMoz(); S.mode = 'needcode';
  const flowP7 = moz.mozillaSignInFlow({
    openExternal: async () => true,
    answerPrompt: () => new Promise(() => {}),
    intervalMs: 10, timeoutMs: 250,
  });
  const r7 = await raceTimeout(flowP7, 2500);
  ok(r7.settled && !!r7.err, 'M2: an unanswered prompt does not overrun the flow deadline',
    r7.settled ? (r7.err && r7.err.message) : 'never settled');

  /* ---------- H4 (controller side): the captcha state reaches the prompt ---------- */
  resetCore(); resetMoz(); S.mode = 'captcha';
  let captchaSeen = null;
  const r8 = await raceTimeout(moz.mozillaSignInFlow({
    openExternal: async () => true,
    answerPrompt: async s => { captchaSeen = s; return 'ABC'; },
    intervalMs: 10, timeoutMs: 5000,
  }), 3000);
  ok(r8.settled && !r8.err && !!captchaSeen && captchaSeen.step === 'need_captcha' &&
     captchaSeen.captcha === 'data:image/png;base64,QUJD',
    'H4: the need_captcha prompt receives the core state incl. the captcha data-URL',
    JSON.stringify(captchaSeen && { step: captchaSeen.step, captcha: captchaSeen.captcha }));

  /* ---------- M3: the flow pins its start base ---------- */
  resetCore(); resetMoz(); S.mode = 'advance'; S.advanceAfter = 100000;
  const flowP9 = moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 10, timeoutMs: 6000 });
  await sleep(120);
  moz.dashboardBase = 'http://127.0.0.1:10999'; // a prepare/port-move re-aims the base mid-flow
  const r9 = await raceTimeout(flowP9, 3000);
  ok(r9.settled && !!r9.err && /listen|moved|changed/i.test(r9.err.message),
    'M3: when the dashboard listen changes under a live sign-in, the flow fails honestly instead of polling a dead port',
    r9.settled ? (r9.err && r9.err.message) : 'never settled');
  resetMoz();

  /* ---------- M5: location pick while Connected re-proves ---------- */
  resetCore(); resetMoz();
  EC.engineState.set('mozilla', 'Connected');
  S.words = [];
  await moz.setLocation('DE');
  const locIdx = S.httpCalls.findIndex(c => c[0] === 'POST' && c[1] === '/api/location');
  const reproveIdx = S.httpCalls.findIndex((c, i) => i > locIdx && c[0] === 'GET' && c[1] === '/api/status');
  ok(locIdx >= 0 && reproveIdx > locIdx && S.words.includes('mozilla:Connecting') &&
     EC.engineState.get('mozilla') === 'Connected',
    'M5: pick while Connected drops the word to Connecting and re-earns Connected by a fresh core proof',
    'words=' + S.words.join(',') + ' word=' + EC.engineState.get('mozilla'));
  EC.engineState.set('mozilla', 'Connected');
  S.statusFails = true;
  let pickErr = null;
  try { await moz.setLocation('NL'); } catch (e) { pickErr = e; }
  ok(!!pickErr && EC.engineState.get('mozilla') === 'Failed',
    'M5: when the re-proof fails after a pick, the word is Failed and the failure surfaces',
    (pickErr && pickErr.message) + ' word=' + EC.engineState.get('mozilla'));
  EC.engineState.set('mozilla', 'Idle');

  /* ---------- L3: 401 wording is per-call, the core's words lead ---------- */
  resetCore(); resetMoz(); S.ping401 = true;
  let pingErr = null;
  try { await moz.pingLocations(['DE']); } catch (e) { pingErr = e; }
  ok(!!pingErr && !/Prepare unavailable/.test(pingErr.message) && /dashboard login required/.test(pingErr.message),
    'L3: a ping 401 leads with the core\'s own words, never "Prepare unavailable"', pingErr && pingErr.message);

  /* ---------- L1: contract timeout classes on the wire ---------- */
  resetCore(); resetMoz();
  await moz.pingLocations(['DE']);
  const pingCall = S.httpCalls.find(c => c[1] === '/api/locations/ping');
  ok(!!pingCall && pingCall[3] === 150000, 'L1: ping uses the 150 s (slowest) class', String(pingCall && pingCall[3]));
  /* BUILD 2049 (Item 1): prepare REQUIRES an arranged egress —
   * a bare prepare is never sent (the old bare-{} first attempt
   * is deleted); with a donor SOCKS it posts {socks} on the
   * 60 s (slow) class. */
  let bareErr = null;
  try { await moz.prepare(null); } catch (e) { bareErr = e; }
  ok(!!bareErr && !S.httpCalls.some(c => c[1] === '/api/bootstrap/prepare'),
    'L1→2049: prepare(null) refuses — a bare prepare is never sent', bareErr && bareErr.message);
  await moz.prepare('127.0.0.1:11808');
  const prepCall = S.httpCalls.find(c => c[1] === '/api/bootstrap/prepare');
  ok(!!prepCall && prepCall[3] === 60000 && prepCall[2] && prepCall[2].socks === '127.0.0.1:11808',
    'L1: prepare {socks} uses the 60 s (slow) class', String(prepCall && prepCall[3]));
  await moz.signInStartBrowser();
  const startCall = S.httpCalls.find(c => c[1] === '/api/signin');
  ok(!!startCall && startCall[3] === 10000, 'L1: a normal call uses the 10 s class', String(startCall && startCall[3]));

  /* ---------- poll ceases after a terminal step (invariant) ---------- */
  resetCore(); resetMoz();
  const doneState = await moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 10, timeoutMs: 5000 });
  const pollsAtDone = S.polls;
  await sleep(120);
  ok(doneState.step === 'done' && S.polls === pollsAtDone,
    'invariant: no poll continues after the terminal step', 'polls ' + pollsAtDone + ' -> ' + S.polls);

  /* ================= Part B — app.js emberDialog renders the captcha image ================= */
  {
    class El {
      constructor(tag) { this.tagName = tag; this.children = []; this.className = ''; this.textContent = ''; this.value = ''; this.type = ''; this.src = ''; }
      appendChild(c) { this.children.push(c); return c; }
      remove() {} focus() {} select() {} addEventListener() {}
    }
    const docStub = { createElement: t => new El(t), body: new El('body'), addEventListener() {}, removeEventListener() {} };
    const dlgSlice = sliceOf(appSrc, 'function emberDialog', 'const emberConfirm');
    let promptFn = null;
    try {
      const factory = new Function('document',
        dlgSlice + '\nreturn emberPrompt;');
      promptFn = factory(docStub);
    } catch (e) { ok(false, 'B/H4: app.js emberDialog evaluates under the DOM stub', String(e && e.message)); }
    if (promptFn) {
      const p = promptFn('Type the characters Mozilla shows:', '', undefined, 'data:image/png;base64,QUJD');
      p.catch(() => {});
      const all = [];
      (function walk(el) { if (!el) return; all.push(el); (el.children || []).forEach(walk); })(docStub.body);
      const img = all.find(e => e.tagName === 'img');
      ok(!!img && img.src === 'data:image/png;base64,QUJD',
        'H4: the answer prompt renders the core\'s captcha image (data-URL) in the dialog',
        img ? String(img.src) : 'no <img> in the dialog tree');
    }
  }

  /* ================= Part C — app.js wiring locks ================= */
  const signInFn = sliceOf(appSrc, 'async function mozillaSignIn()', 'function paintMozillaSignInVerify()');
  ok(/mozillaSignInFlight/.test(signInFn),
    'H3: app.js mozillaSignIn is single-flight (a second tap joins the in-flight flow)');
  /* BUILD 2048 (A-9, suite change flagged): the prompt call now
   * also passes { kind: 'signin' } as its last argument (the
   * dialog-kind marking), so the captcha argument is followed
   * by the options object, not the closing paren. */
  ok(/emberPrompt\(label/.test(signInFn) && /\(s && s\.captcha\) \|\| undefined, \{ kind: 'signin' \}\)/.test(signInFn),
    'H4: app.js passes the state\'s captcha data-URL into the answer prompt (and marks it kind signin, A-9)');
  const verifyFn = sliceOf(appSrc, 'function paintMozillaSignInVerify()', '/* The in-app Mozilla Locations panel');
  ok(/disabled/.test(verifyFn) && /mozillaSignInFlight/.test(verifyFn),
    'L4/H3: the paste box is disabled while the (view) sign-in flow is in flight');
  ok(/input\.value = ''/.test(verifyFn),
    'L4: the pasted success address is cleared from the DOM after use');
  ok(!/mozillaSignInSessionId/.test(appSrc),
    'H3: app.js keeps NO shared global sign-in session id (per-flow controller state only)');
  const renderFn = sliceOf(appSrc, 'function render()', 'function accountHTML') || sliceOf(appSrc, 'function render()', '\nfunction ');
  /* BUILD 2053 RE-PIN (M4): page-leave is lifecycle teardown —
   * the render hook now calls abandonSignInFlow (poll stops,
   * view closes, NO core DELETE) instead of cancelSignInFlow,
   * guarded on actually leaving the Mozilla page. */
  ok(/abandonSignInFlow/.test(appSrc) && /abandonSignInFlow/.test(renderFn + appSrc.slice(appSrc.indexOf('function render()'), appSrc.indexOf('function render()') + 4000)) &&
     /prevScreen === 'mozilla' && currentScreen !== 'mozilla'/.test(renderFn + appSrc.slice(appSrc.indexOf('function render()'), appSrc.indexOf('function render()') + 4000)),
    'M4: leaving the Mozilla page abandons an in-flight sign-in WITHOUT a core DELETE (render hook, BUILD 2053 M4)');
  const locPaint = sliceOf(appSrc, 'async function paintMozillaLocations', '/* The core\'s web dashboard');
  ok(/core is unreachable|core unreachable/i.test(locPaint) && /Sign in first/.test(locPaint),
    'L2: the ping gate distinguishes core-unreachable from no-account (two different messages)');
  ok(/re-verified|re-proved|re-proof/i.test(locPaint),
    'M5: the location pick reports the re-proof outcome when the engine was Connected');

  /* ================= Part D — real main.js under an electron stub ================= */
  {
    const Module = require('module');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2048j-'));
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ dashboard: { listen: '127.0.0.1:10820' } }));
    const handlers = {};
    const fetchCalls = [];
    let fetchMode = 'ok';
    const origFetch = global.fetch;
    global.fetch = (url, opts) => {
      fetchCalls.push([String(url), opts || {}]);
      if (fetchMode === 'hang') {
        return new Promise((_, reject) => {
          const sig = opts && opts.signal;
          if (sig) sig.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      return Promise.resolve({ status: 200, ok: true, text: async () => '{}' });
    };
    class FakeWebContents {
      constructor() { this.handlers = {}; this.openHandler = null; }
      on(ev, fn) { this.handlers[ev] = fn; }
      setWindowOpenHandler(fn) { this.openHandler = fn; }
      send() {}
    }
    class FakeBW {
      constructor(opts) {
        this.opts = opts || {};
        this.webContents = new FakeWebContents();
        this._h = {}; this.closedFlag = false; this.focusCalls = 0; this.loadedUrl = '';
        FakeBW.instances.push(this);
      }
      on(ev, fn) { this._h[ev] = fn; }
      isDestroyed() { return false; }
      focus() { this.focusCalls++; }
      loadURL(u) { this.loadedUrl = u; return Promise.resolve(); }
      close() { this.closedFlag = true; if (this._h.closed) this._h.closed(); }
      getBounds() { return { x: 0, y: 0, width: 1000, height: 800 }; }
      setBounds() {} center() {} loadFile() {} isMaximized() { return false; }
      isVisible() { return true; } show() {} hide() {} minimize() {} maximize() {} unmaximize() {}
    }
    FakeBW.instances = [];
    class FakeTray { setToolTip() {} setContextMenu() {} }
    const electronStub = {
      app: {
        isPackaged: false,
        commandLine: { appendSwitch() {} },
        setPath() {}, getPath: () => tmp, getVersion: () => '2.2.0',
        setLoginItemSettings() {},
        requestSingleInstanceLock: () => true,
        on() {}, whenReady: () => new Promise(() => {}), quit() {},
      },
      BrowserWindow: FakeBW,
      Tray: FakeTray,
      Menu: { buildFromTemplate: t => t },
      ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: () => {} },
      safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(String(s)), decryptString: b => Buffer.from(b).toString() },
      shell: { openExternal: async () => {} },
      nativeImage: { createFromPath: () => ({ isEmpty: () => true, resize: () => ({}) }), createEmpty: () => ({}) },
      screen: { getDisplayNearestPoint: () => ({ workAreaSize: { width: 1600, height: 1000 } }),
        getPrimaryDisplay: () => ({ workAreaSize: { width: 1600, height: 1000 } }),
        getCursorScreenPoint: () => ({ x: 0, y: 0 }),
        getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 1000 } }), on() {} },
      dialog: { showSaveDialog: async () => ({ canceled: true }), showOpenDialog: async () => ({ canceled: true }) },
      session: { fromPartition: () => ({ webRequest: { onBeforeRequest() {} } }) },
      globalShortcut: { register: () => true, unregister() {}, unregisterAll() {} },
    };
    const origLoad = Module._load;
    Module._load = function (req, ...rest) { return req === 'electron' ? electronStub : origLoad.call(this, req, ...rest); };
    let mainLoaded = true;
    try { require(path.join(__dirname, '..', 'main.js')); } catch (e) { mainLoaded = false; ok(false, 'D: the real main.js loads under the electron stub', String(e && e.stack || e)); }
    finally { Module._load = origLoad; }
    if (mainLoaded) {
      ok(!!handlers['ember:mozillaSignInView'] && !!handlers['net:httpLocal'] && !!handlers['ember:prepareMozillaData'],
        'D: main.js registers the sign-in view / httpLocal / prepare handlers');

      /* ----- M1: DELETE scoped to the signin + account routes ----- */
      fetchCalls.length = 0;
      const delOk = await handlers['net:httpLocal'](null, { method: 'DELETE', path: '/api/signin/sess1' });
      ok(delOk.status === 200 && fetchCalls.length === 1 && fetchCalls[0][1].method === 'DELETE',
        'M1: net:httpLocal allows DELETE for the signin session route', JSON.stringify(delOk));
      fetchCalls.length = 0;
      // Coordinator addendum (G4 flag): the shell's Sign out (G1) drives
      // DELETE /api/accounts/{id} — the core's own removeAccount — through
      // this same bridge; the allowance covers exactly that route too,
      // or Sign out would be refused by the real main while the renderer
      // stub in repair2048g let it pass.
      const delAcct = await handlers['net:httpLocal'](null, { method: 'DELETE', path: '/api/accounts/acc1' });
      ok(delAcct.status === 200 && fetchCalls.length === 1 && fetchCalls[0][1].method === 'DELETE',
        'M1+: net:httpLocal allows DELETE for the account route (Sign out reaches the core)', JSON.stringify(delAcct));
      fetchCalls.length = 0;
      const delOther = await handlers['net:httpLocal'](null, { method: 'DELETE', path: '/api/status' });
      ok(delOther.status === 0 && fetchCalls.length === 0,
        'M1: DELETE stays scoped — arbitrary /api paths are refused', JSON.stringify(delOther));

      /* ----- L1: a renderer-asked timeout is honoured as asked ----- */
      fetchMode = 'hang';
      const t0 = Date.now();
      const hangRes = await handlers['net:httpLocal'](null, { method: 'GET', path: '/api/status', timeoutMs: 60 });
      const hangElapsed = Date.now() - t0;
      fetchMode = 'ok';
      ok(hangRes.status === 0 && hangElapsed < 900,
        'L1: httpLocal honours a renderer-asked 60 ms timeout as asked (no global 1 s floor masquerading as per-call design)',
        'elapsed=' + hangElapsed + 'ms status=' + hangRes.status);
      /* BUILD 2055 RE-PIN: the default lives in the shared
       * httpLocalTimeoutMs helper (both bridges use it). */
      ok(/10000/.test(sliceOf(mainSrc, 'function httpLocalTimeoutMs', 'function httpLocalFetchInit')),
        'L1: the httpLocal default is the contract\'s 10 s normal class (shared httpLocalTimeoutMs, BUILD 2055)');

      /* ----- M3: prepare never port-moves a live core ----- */
      const srv = net.createServer();
      await new Promise(r => srv.listen(10820, '127.0.0.1', r));
      const cfgBefore = fs.readFileSync(path.join(tmp, 'config.json'), 'utf8');
      const prep = await handlers['ember:prepareMozillaData']();
      srv.close();
      ok(!!prep && prep.ok === true && prep.listen === '127.0.0.1:10820' &&
         fs.readFileSync(path.join(tmp, 'config.json'), 'utf8') === cfgBefore,
        'M3: prepare with a dashboard answering at the configured listen keeps it (adoption rule — no port move under a live core)',
        JSON.stringify(prep));

      /* ----- B1/H1/L5: the sign-in window, executed ----- */
      const viewHandler = handlers['ember:mozillaSignInView'];
      let settled1 = false, val1;
      const vp1 = viewHandler(null, AUTH_URL).then(v => { settled1 = true; val1 = v; });
      await sleep(30);
      const w1 = FakeBW.instances[FakeBW.instances.length - 1];
      ok(!!w1 && w1.loadedUrl === AUTH_URL, 'D/B1: the sign-in window loads the core auth_url', w1 && w1.loadedUrl);
      const wp = (w1 && w1.opts.webPreferences) || {};
      ok(wp.sandbox === true && wp.contextIsolation === true && wp.nodeIntegration === false && !('preload' in wp),
        'D: the sign-in window keeps the verified-good properties (sandbox, contextIsolation, no Node, no preload)', JSON.stringify(wp));
      ok(typeof wp.partition === 'string' && wp.partition.length > 0,
        'L5: the sign-in window uses a dedicated session partition', String(wp.partition));
      const mkEv = () => ({ prevented: false, preventDefault() { this.prevented = true; } });
      // Foreign main-frame navigation: BUILD 2053 RE-PIN (M3) —
      // the guard intercepts ONLY the success prefix now; the
      // pre-2053 origin-confinement preventDefault was removed
      // (stricter than the old host's WebView guard, it could
      // kill a real FxA redirect chain mid-flow). The preserved
      // intent: a foreign navigation neither settles the flow
      // nor closes the window.
      let ev = mkEv();
      w1.webContents.handlers['will-navigate'](ev, 'https://evil.example/phish');
      ok(ev.prevented === false && !settled1 && !w1.closedFlag,
        'H1: a foreign main-frame navigation is NOT intercepted (success-prefix-only guard, BUILD 2053 M3) — the flow stays unsettled and the window stays open');
      // Another client's success URL: NOT intercepted (full client-id prefix).
      ev = mkEv();
      w1.webContents.handlers['will-navigate'](ev, 'https://accounts.firefox.com/oauth/success/ZZZ999?code=x&state=y');
      ok(ev.prevented === false && !settled1,
        'H1: a DIFFERENT client\'s success URL is not intercepted (client-id prefix enforced)');
      // FxA's own pages: allowed.
      ev = mkEv();
      w1.webContents.handlers['will-navigate'](ev, 'https://accounts.firefox.com/legal/terms');
      ok(ev.prevented === false && !settled1, 'H1: accounts.firefox.com pages remain reachable in the view');
      // window.open: denied.
      const openRes = typeof w1.webContents.openHandler === 'function'
        ? w1.webContents.openHandler({ url: 'https://evil.example/' }) : null;
      ok(!!openRes && openRes.action === 'deny', 'H1: window.open from the sign-in view is denied', JSON.stringify(openRes));
      // SPA transition to OUR success URL: intercepted via did-navigate-in-page.
      const spaHandler = w1.webContents.handlers['did-navigate-in-page'];
      ok(typeof spaHandler === 'function', 'B1: the view registers did-navigate-in-page (SPA transitions are watched)');
      if (spaHandler) spaHandler(mkEv(), 'https://accounts.firefox.com/oauth/success/a2270f727f45f648?code=C9&state=S9');
      await raceTimeout(vp1, 1000);
      ok(settled1 && !!val1 && val1.code === 'C9' && val1.state === 'S9' && w1.closedFlag,
        'B1: an SPA (in-page) transition to the success URL is intercepted and resolves {code, state}',
        JSON.stringify(val1));
      // will-redirect success interception still works.
      let settled2 = false, val2;
      const vp2 = viewHandler(null, AUTH_URL).then(v => { settled2 = true; val2 = v; });
      await sleep(30);
      const w2 = FakeBW.instances[FakeBW.instances.length - 1];
      ev = mkEv();
      w2.webContents.handlers['will-redirect'](ev, 'https://accounts.firefox.com/oauth/success/a2270f727f45f648?code=CR&state=SR');
      await raceTimeout(vp2, 1000);
      ok(settled2 && ev.prevented === true && !!val2 && val2.code === 'CR',
        'B1: a server redirect to the success URL is still intercepted and cancelled', JSON.stringify(val2));
      // User closes the view with no success: resolves null (the cancel path).
      let settled3 = false, val3 = '__unset__';
      const vp3 = viewHandler(null, AUTH_URL).then(v => { settled3 = true; val3 = v; });
      await sleep(30);
      const w3 = FakeBW.instances[FakeBW.instances.length - 1];
      w3.close();
      await raceTimeout(vp3, 1000);
      ok(settled3 && val3 === null, 'B1/M1: closing the sign-in view without success settles the flow (null -> cancel path)');
    }
    global.fetch = origFetch;
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
