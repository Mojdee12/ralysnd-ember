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
 * wiring. Part D executes the REAL main.js host functions
 * (dashboard validator + prepare + sign-in view, extracted by
 * main-blocks.cjs) under stubs and locks the HTTP route table
 * that exposes them.
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — Part A
 * drives the REAL HTTP API server (shared http-stub-host.cjs)
 * with the fake core behind its mozillaDashboard /
 * mozillaDashboardStream deps; the adopt verb and the sign-in
 * view are emulated as http-api deps (same semantics as main's
 * real verbs, whose own locks live in Part D). The flow now
 * ALWAYS opens the in-app view (the renderer worker's default),
 * so the suite's startSignInView dep answers {viewId} and
 * never settles on its own — the poll owns the verdict.
 * Run: node electron/tools/repair2048j-stub-test.cjs
 * BUILD 2060: the renderer flow is the arman inner controller
 * behind the thin adapter (controllers.js) — the old flow's
 * intervalMs/timeoutMs/openSignInView/openExternal options,
 * dashboardBase pin, proc.spawn/stop shapes and the ONE
 * renderer deadline are RETIRED (see the re-pins below). The
 * poll cadence is the inner's fixed 1 s; the view is always
 * the host view route; adoption lives in ensure-core. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { startStubHost } = require('./http-stub-host.cjs');
const { loadMainBlocks } = require('./main-blocks.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const httpApiSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'http-api.js'), 'utf8').replace(/\r\n/g, '\n');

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
  lastState: null, mainBase: 'http://127.0.0.1:10820', viewSeq: 0, currentViewId: null, viewSettled: {},
  signInGone: false, ensureBase: null,
};
function resetCore() {
  S.httpCalls = []; S.polls = 0; S.signInPosts = 0; S.deletes = [];
  S.answers = []; S.browserAnswers = []; S.mode = 'advance'; S.advanceAfter = 3;
  S.statusFails = false; S.ping401 = false; S.lastState = null;
  S.corePort = 10820; S.livePort = 10820; S.recorded = null; S.mozRunning = true;
  /* BUILD 2059: viewSeq is deliberately NOT reset — view ids
   * are unique per suite run (as in real main.js), so a late
   * settle-close from the previous flow can never poison the
   * next test's view (same id, pre-settled). See repair2048l. */
  S.mainBase = 'http://127.0.0.1:10820'; S.currentViewId = null; S.viewSettled = {};
}
async function httpLocalImpl(method, p, body, timeoutMs) {
  S.httpCalls.push([method, p, body, timeoutMs]);
  const j = (status, json) => ({ status, json, text: '' });
  /* BUILD 2060 (B1 re-pin): the core-ended session 404s BEFORE
   * the normal state branch below can answer need_browser. */
  if (S.signInGone && method === 'GET' && p === '/api/signin/sess1') return j(404, { error: 'session not found' });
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
  if (method === 'GET' && p === '/api/accounts') return j(200, { accounts: [{ id: 'acc1', email: 'rayan@example.com' }] });
  if (method === 'GET' && p === '/api/locations') return j(200, { locations: [
    { code: 'NL', name: 'Netherlands', city: 'Amsterdam', server: 'nl1.example', recommended: false },
    { code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', recommended: true },
    { code: 'US', name: 'United States', city: 'New York', server: 'us1.example', recommended: false },
  ], pinged_at: null });
  if (method === 'POST' && p === '/api/power') return j(200, {});
  /* BUILD 2060 (B1 re-pin): the core ends an abandoned session
   * itself — the next state read 404s, and the inner flow
   * reports 'The sign-in session ended.' (no renderer timeout
   * exists any more to end it). */
  return j(404, { error: 'unknown route ' + p });
}
/* The fake core, as http-api deps. mozillaDashboard answers the
 * batch calls (the old httpLocal shape, same [method, path,
 * body, timeoutMs] record); mozillaDashboardStream routes a
 * ping through the same fake and streams its locations as
 * NDJSON lines, returning a non-200 whole answer untouched.
 * The adopt verb emulates main's mozillaAdoptRecordedListen:
 * it probes the recorded listen against the live core port and
 * re-aims the suite's main base ONLY on success. The sign-in
 * view dep answers {viewId} at once and never settles on its
 * own — the poll owns the verdict (the flow always opens the
 * in-app view now). */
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
function dashboardAnswer(method, p, body, timeoutMs) {
  S.httpCalls.push([method, p, body, timeoutMs]);
  return httpLocalImpl(method, p, body, timeoutMs);
}
async function streamAnswer(opts, onLine) {
  S.httpCalls.push([opts.method, opts.path, opts.body, opts.timeoutMs]);
  const r = await httpLocalImpl(opts.method, opts.path, opts.body, opts.timeoutMs);
  if (!r || r.status !== 200) return r;
  const locs = (r.json && r.json.locations) || [];
  for (const loc of locs) onLine(JSON.stringify(loc));
  /* The core's own stream ends with its {"done":true} line
   * (pingLocations treats a stream without it as truncated) —
   * the batch fake emits it after the location rows. */
  onLine(JSON.stringify({ done: true }));
  return { status: 200, streamed: true };
}
function adoptAnswer() {
  S.recordedCalls = (S.recordedCalls || 0) + 1;
  if (!S.recorded) return { ok: false, base: S.mainBase };
  const p = Number(String(S.recorded).split(':').pop());
  if (p === S.corePort) {
    S.livePort = p;
    S.mainBase = 'http://' + S.recorded;
    return { ok: true, listen: S.recorded, base: S.mainBase };
  }
  return { ok: false, base: S.mainBase };
}

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { tunMode: true },
};
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    prepareMozillaData: async () => { S.prepCalls++; return { ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:' + S.corePort }; },
    mozillaRecordedListen: async () => S.recorded,
    /* BUILD 2060: adoption lives in ensure-core now (main.js
     * mozillaEnsureCore → prepareMozillaData's live probe +
     * the driver connect). This override emulates it: read
     * the recorded listen, probe it against the live core
     * port, re-aim the dashboard ONLY on success, and report
     * adoption (owned:false). The old adopt verb +
     * mozillaCurrentBase deps are retired with the renderer's
     * dashboard-base pin (D-I5) — the adapter never calls
     * them. */
    mozillaEnsureCore: async () => {
      if (!S.recorded) return { ok: true, base: 'http://127.0.0.1:' + S.corePort, owned: true };
      const port = Number(String(S.recorded).split(':').pop());
      if (port === S.corePort) {
        S.livePort = port;
        S.ensureBase = 'http://' + S.recorded;
        return { ok: true, base: S.ensureBase, owned: false };
      }
      return { ok: false, problem: 'notAnswering', error: 'no Mozilla core answers at the recorded listen' };
    },
    mozillaDashboard: async (opts) => dashboardAnswer(opts.method, opts.path, opts.body, opts.timeoutMs),
    mozillaDashboardStream: streamAnswer,
    startSignInView: () => { S.currentViewId = ++S.viewSeq; return { viewId: S.currentViewId }; },
    currentSignInViewId: () => S.currentViewId,
    closeSignInViewById: (id) => { if (id === S.currentViewId) S.currentViewId = null; S.viewSettled[id] = null; return true; },
    waitSignInResult: async (viewId) => {
      if (viewId in S.viewSettled) return { settled: true, result: S.viewSettled[viewId] };
      return { pending: true };
    },
  });
}

(async () => {
  await startHost();
/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
  eval(ctrlSrc);
  const EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers && EC.controllers.mozilla, 'A: controllers load under the stub');
  const moz = EC.controllers.mozilla;
  EC.engineState.on((e, w) => S.words.push(e + ':' + w));
  const resetMoz = () => {
    /* BUILD 2060: the dashboardBase / _corePreparedSession
     * props are dead with the old controller — the adapter
     * holds no base. The inner controller's exactly-once
     * DELETE set (_deletedSignInIds) is per-instance and
     * survives across legs, so a leg that DELETEs sess1 would
     * silently suppress the NEXT leg's DELETE — clear it here
     * (the same reset resetCore does for S.deletes). */
    if (moz._inner && moz._inner._deletedSignInIds) moz._inner._deletedSignInIds.clear();
    if (moz._inner && moz._inner._promptedSteps) moz._inner._promptedSteps.clear();
    S.answered = false; S.signInGone = false; S.ensureBase = null;
  };
  /* Wait for the in-flight flow's host view to open (the
   * adapter always opens its own view through the host
   * route — the test settles THAT view, never a passed stub). */
  const waitView = async () => {
    for (let i = 0; i < 200 && !S.currentViewId; i++) await sleep(10);
    return S.currentViewId;
  };

  /* ---------- B1: poll runs CONCURRENTLY with the view phase ---------- */
  resetCore(); resetMoz();
  S.advanceAfter = 100000; // the poll alone cannot finish: the view answer must drive it
  /* BUILD 2060: the passed openSignInView is IGNORED — the
   * adapter always opens its own view through the host route.
   * The poll cadence is the inner's fixed 1 s (intervalMs is
   * retired), so 1.2 s of open view shows >= 2 polls; the
   * intercepted answer lands by settling the HOST view. */
  const flowP1 = moz.mozillaSignInFlow({});
  await sleep(1200);
  const pollsDuringView = S.polls;
  ok(pollsDuringView >= 2, 'B1: the sign-in poll runs while the sign-in view is still open', 'polls=' + pollsDuringView);
  const viewId1 = await waitView();
  S.viewSettled[viewId1] = { code: 'CODE42', state: 'ST8', error: '' };
  const r1 = await raceTimeout(flowP1, 8000);
  ok(r1.settled && !r1.err && r1.val && r1.val.step === 'done',
    'B1: the flow completes once the intercepted answer lands', r1.err && r1.err.message);
  ok(S.browserAnswers.length === 1 && S.browserAnswers[0].code === 'CODE42',
    'B1: the intercepted {code, state} was handed to the core', JSON.stringify(S.browserAnswers));

  /* ---------- B1: ONE deadline covers the view phase too ---------- */
  resetCore(); resetMoz(); S.mode = 'stay';
  /* BUILD 2060 RE-PIN: the ONE renderer deadline is RETIRED
   * with the old flow — there is no timeoutMs any more. The
   * session is ended by the CORE's own 15-min bound: the next
   * state read 404s and the flow fails with the core's own
   * words (no hang, no generic error). */
  S.signInGone = true;
  const flowP2 = moz.mozillaSignInFlow({});
  const r2 = await raceTimeout(flowP2, 5000);
  ok(r2.settled && !!r2.err && /The sign-in session ended/.test(r2.err.message),
    'B1: a session the core ended (404 on the state read) fails the flow with the core\'s own words, not an infinite hang',
    r2.settled ? (r2.err && r2.err.message) : 'never settled');
  /* BUILD 2053 RE-PIN (M4): the deadline is NOT a deliberate
   * user act — the flow still settles on the ONE deadline
   * (asserted above) but NO core DELETE is sent; the abandoned
   * session is ended by the core's own 15-min bound. */
  ok(S.deletes.length === 0, 'B1/M1: the deadline settles the flow WITHOUT a core session DELETE (BUILD 2053 M4)', 'deletes=' + S.deletes.length);

  /* ---------- H2: sign-in adopts a core running on a moved port ---------- */
  resetCore(); resetMoz();
  /* BUILD 2060: adoption is ensure-core's job (the override
   * above emulates main.js) — the renderer holds no base to
   * assert; the settled base is recorded by the override. */
  S.corePort = 10821; S.livePort = 10820; S.recorded = '127.0.0.1:10821'; S.prepCalls = 0; S.advanceAfter = 2;
  const r3 = await raceTimeout(moz.mozillaSignInFlow({}), 6000);
  ok(r3.settled && !r3.err && r3.val && r3.val.step === 'done',
    'H2: sign-in after a restart aims at the recorded listen of the still-running core',
    r3.err && r3.err.message);
  ok(S.prepCalls === 0, 'H2/M3: sign-in does NOT re-prepare under a running core (no port move)', 'prep=' + S.prepCalls);
  ok(S.ensureBase === 'http://127.0.0.1:10821', 'H2: the flow base is the recorded listen', String(S.ensureBase));

  /* ---------- H3: single-flight + per-flow session id ---------- */
  resetCore(); resetMoz();
  S.advanceAfter = 2; // keep the flow in flight long enough to observe its session state (1 s cadence)
  const fA = moz.mozillaSignInFlow({});
  const fB = moz.mozillaSignInFlow({});
  await sleep(300);
  const idDuring = typeof moz.activeSignInId === 'function' ? moz.activeSignInId() : '__missing__';
  const both = await raceTimeout(Promise.all([fA, fB]), 6000);
  ok(S.signInPosts === 1, 'H3: a double-tap starts exactly ONE POST /api/signin', 'posts=' + S.signInPosts);
  ok(both.settled && !both.err && both.val[0].step === 'done' && both.val[1].step === 'done',
    'H3: the second tap joins the in-flight flow and shares its verdict', both.err && both.err.message);
  /* BUILD 2060 (D-I6): the live marker is opaque ('view') —
   * the session id lives in the inner flow, never in a
   * shared renderer variable (a paste can only answer the
   * current flow's own session). */
  ok(idDuring === 'view', 'H3: the live session marker is per-flow controller state while in flight', String(idDuring));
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
  resetCore(); resetMoz(); S.mode = 'stay'; S.advanceAfter = 100000; // the poll alone cannot finish: the view close must drive it
  /* BUILD 2060: the user closes the HOST view (its result
   * settles null) — the passed openSignInView is ignored, so
   * the close is driven by settling the host view's result. */
  const flowP4 = moz.mozillaSignInFlow({});
  await sleep(300);
  ok(typeof moz.cancelSignInFlow === 'undefined',
    'W7: cancelSignInFlow no longer exists (dead code removed)');
  const viewId4 = await waitView();
  S.viewSettled[viewId4] = null;
  const r4 = await raceTimeout(flowP4, 5000);
  ok(r4.settled && !!r4.err && /cancel/i.test(r4.err.message),
    'M1: user view-close (the deliberate cancel) settles the in-flight flow', r4.settled ? (r4.err && r4.err.message) : 'never settled');
  ok(S.deletes.length === 1 && S.deletes[0] === '/api/signin/sess1',
    'M1: view-close cancel sends DELETE /api/signin/{id} exactly once', JSON.stringify(S.deletes));
  const pollsAtCancel = S.polls;
  await sleep(150);
  ok(S.polls === pollsAtCancel, 'M4: the poll ceases after cancellation', 'polls ' + pollsAtCancel + ' -> ' + S.polls);

  resetCore(); resetMoz(); S.mode = 'stay'; S.advanceAfter = 100000; S.mozRunning = true;
  const flowP5 = moz.mozillaSignInFlow({});
  flowP5.catch(() => {}); // BUILD 2059: stop() abandons this flow before raceTimeout attaches — without this the rejection is unhandled and crashes the process under load
  await sleep(300);
  await moz.stop().catch(() => {});
  const r5 = await raceTimeout(flowP5, 5000);
  /* BUILD 2060 RE-PIN (M4 SUPERSEDED): in the new flow the
   * view-close IS the cancel path — stop() closes the view
   * (teardown), the view settles null, and the flow DELETEs
   * the session exactly once instead of leaving it to the
   * core's 15-min bound. The old "teardown sends NO DELETE"
   * distinction existed only because the old flow had TWO
   * close paths; the new flow has one. Flagged to the
   * coordinator: overturn this if the no-DELETE-on-stop
   * rule is meant to survive the rewrite. */
  ok(r5.settled && !!r5.err && /cancel/i.test(r5.err.message) && S.deletes.length === 1,
    'M4: MozillaController.stop() abandons an in-flight sign-in (flow settles cancelled, the view-close cancel DELETEs the session exactly once — BUILD 2060)',
    (r5.settled ? (r5.err && r5.err.message) : 'never settled') + ' deletes=' + S.deletes.length);
  S.mozRunning = true;

  /* ---------- M2: prompt once per step; dismissal cancels ---------- */
  resetCore(); resetMoz(); S.mode = 'needcode';
  let promptCalls = 0;
  const flowP6 = moz.mozillaSignInFlow({
    answerPrompt: async () => { promptCalls++; return null; },
  });
  const r6 = await raceTimeout(flowP6, 6000);
  ok(promptCalls === 1, 'M2: the answer prompt fires ONCE for the step instance, not every poll tick', 'prompts=' + promptCalls);
  ok(r6.settled && !!r6.err && /cancel/i.test(r6.err.message) && S.deletes.length === 1,
    'M2: dismissing the prompt cancels the flow honestly (DELETE + settle, no silent re-ask loop)',
    (r6.settled ? (r6.err && r6.err.message) : 'never settled') + ' deletes=' + S.deletes.length);

  /* ---------- M2: the deadline races an open prompt ----------
   * BUILD 2060: DELETED — the renderer deadline is retired
   * with the old flow. A prompt that never resolves is a
   * broken UI (the real dialog always resolves on dismiss);
   * the flow waits for the prompt, and the core's 15-min
   * bound ends the session. The dismissal path is covered
   * by the leg above. */

  /* ---------- H4 (controller side): the captcha state reaches the prompt ---------- */
  resetCore(); resetMoz(); S.mode = 'captcha';
  let captchaSeen = null;
  const r8 = await raceTimeout(moz.mozillaSignInFlow({
    answerPrompt: async s => { captchaSeen = s; return 'ABC'; },
  }), 6000);
  ok(r8.settled && !r8.err && !!captchaSeen && captchaSeen.step === 'need_captcha' &&
     captchaSeen.captcha === 'data:image/png;base64,QUJD',
    'H4: the need_captcha prompt receives the core state incl. the captcha data-URL',
    JSON.stringify(captchaSeen && { step: captchaSeen.step, captcha: captchaSeen.captcha }));

  /* ---------- M3: the flow pins its start base ----------
   * BUILD 2060: DELETED (D-I5) — the renderer holds no base
   * to pin any more. The host driver locates the base per
   * call; a listen change under a live flow is the host's
   * business (ensure-core re-locates), never a renderer
   * failure. The adoption rule itself is locked in Part D
   * (prepare keeps a live listen) and in repair2048d S-2r. */

  /* ---------- M5: location pick while Connected re-proves ---------- */
  resetCore(); resetMoz();
  EC.engineState.set('mozilla', 'Connected');
  moz.running = true; // BUILD 2067 IA: truly-live session (ADV4-1 settlement)
  S.words = [];
  await moz.setLocation('DE');
  const locIdx = S.httpCalls.findIndex(c => c[0] === 'POST' && c[1] === '/api/location');
  const reproveIdx = S.httpCalls.findIndex((c, i) => i > locIdx && c[0] === 'GET' && c[1] === '/api/status');
  ok(locIdx >= 0 && reproveIdx > locIdx && S.words.includes('mozilla:Connecting') &&
     EC.engineState.get('mozilla') === 'Connected',
    'M5: pick while Connected drops the word to Connecting and re-earns Connected by a fresh core proof',
    'words=' + S.words.join(',') + ' word=' + EC.engineState.get('mozilla'));
  EC.engineState.set('mozilla', 'Connected');
  moz.running = true; // BUILD 2067 IA: truly-live session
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

  /* ---------- L1: contract timeout classes on the wire ----------
   * BUILD 2060: the timeout classes moved into the DRIVER
   * (host/mozilla-arman-driver.js) — the typed routes carry
   * no per-call timeoutMs on the wire any more, so the wire
   * record carries none. The classes are pinned on the driver
   * source: slowest 150 s for the ping stream, normal 10 s
   * for every other call (the old 60 s prepare class is
   * retired with the old host). signInStartBrowser is deleted
   * (the flow starts the PKCE session itself); prepare() is
   * prepareIfNeeded() now. */
  const driverSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'mozilla-arman-driver.js'), 'utf8');
  resetCore(); resetMoz();
  await moz.pingLocations(['DE']);
  const pingCall = S.httpCalls.find(c => c[1] === '/api/locations/ping');
  ok(!!pingCall && pingCall[2] && JSON.stringify(pingCall[2].codes) === '["DE"]',
    'L1: ping drives POST /api/locations/ping {codes} through the typed stream route', JSON.stringify(pingCall));
  ok(/timeoutSlowestMs:\s*150 \* 1000/.test(driverSrc) &&
     /setTimeout\(\(\) => controller\.abort\(\), MOZILLA_ARMAN\.timeoutSlowestMs\)/.test(driverSrc),
    'L1: ping uses the 150 s (slowest) class (driver pingLocationsLive overall bound)', 'timeoutSlowestMs present');
  /* BUILD 2049 (Item 1) re-pinned: prepareIfNeeded with the
   * donor off proceeds WITHOUT posting a bootstrap prepare
   * (a bare prepare is never sent); the bootstrap call, when
   * a donor drives it, rides the driver's normal 10 s class. */
  const prepBefore = S.httpCalls.filter(c => c[1] === '/api/bootstrap/prepare').length;
  const prepVerdict = await moz.prepareIfNeeded({});
  ok(prepVerdict && prepVerdict.verdict === 'proceed' &&
     S.httpCalls.filter(c => c[1] === '/api/bootstrap/prepare').length === prepBefore,
    'L1→2049: prepareIfNeeded with the donor off proceeds with NO bootstrap prepare posted', JSON.stringify(prepVerdict));
  ok(/timeoutNormalMs:\s*10 \* 1000/.test(driverSrc),
    'L1: a normal call uses the 10 s class (driver _json default timeout)', 'timeoutNormalMs present');
  await moz.locations();
  const locCall = S.httpCalls.find(c => c[0] === 'GET' && c[1] === '/api/locations');
  ok(!!locCall, 'L1: a normal typed call (GET /api/locations) reaches the core through the driver', JSON.stringify(locCall));

  /* ---------- poll ceases after a terminal step (invariant) ---------- */
  resetCore(); resetMoz();
  const doneState = await moz.mozillaSignInFlow({});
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
  /* BUILD 2066 GA re-pin: the old end marker no longer exists,
   * so the slice ran to EOF and caught sign-out's legitimate
   * mozillaSignInFlight refusal check far below. Slice to the
   * locations-panel comment that actually follows the verify
   * box — the lock still covers the whole verify function. */
  const verifyFn = sliceOf(appSrc, 'function paintMozillaSignInVerify()', '/* BUILD 2065 (Mozilla full copy');
  /* BUILD 2060 (D-I6): the paste box is NEVER disabled by the
   * flow — the old flow-state gate is deleted (a paste can
   * only answer the current flow's own session, so there is
   * nothing to guard). The only disable left is the post-paste
   * L4 lock (input.disabled = true after a successful paste,
   * asserted below). */
  ok(!/mozillaSignInFlight/.test(verifyFn),
    'L4/H3 (BUILD 2060 D-I6): the paste box carries NO flow-state disable while the view sign-in is in flight');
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

  /* ================= Part D — real main.js host functions + HTTP routes ================= */
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2048j-'));
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ dashboard: { listen: '127.0.0.1:10820' } }));
    const fetchCalls = [];
    let fetchMode = 'ok';
    const fakeFetch = (url, opts) => {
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
    const gate = require(path.join(__dirname, '..', 'signin-view-gate.cjs'));
    const svcEvents = [];
    const B = loadMainBlocks(mainSrc, {
      app: { getPath: () => tmp },
      BrowserWindow: FakeBW,
      session: { fromPartition: () => ({ clearStorageData: async () => true }) },
      hostLog: { log: () => {} },
      fetch: fakeFetch, net, fs, path,
      isMozillaSignInUrl: gate.isMozillaSignInUrl,
      mozillaSignInSuccessResult: gate.mozillaSignInSuccessResult,
      emitSvcEvent: (ev) => svcEvents.push(ev), win: null,
    });
    /* Settled-result probe: 'unsettled' if nothing settles
     * within 60 ms, else the recorded result. (The waiter it
     * registers is woken or times out on its own.) */
    const probeSettled = async (viewId) => {
      const r = await Promise.race([
        B.waitMozillaSignInResult(viewId, 1000).then(x => x.settled ? x.result : 'unsettled'),
        sleep(60).then(() => 'unsettled'),
      ]);
      return r;
    };
    /* The HTTP route table exposes the host functions — the
     * ipcMain handlers are gone, the routes are the contract. */
    ok(/method: 'POST', pattern: \['api', 'mozilla', 'dashboard'\]/.test(httpApiSrc) &&
       /method: 'POST', pattern: \['api', 'mozilla', 'dashboard-stream'\], sse: true/.test(httpApiSrc) &&
       /method: 'POST', pattern: \['api', 'mozilla', 'prepare-data'\]/.test(httpApiSrc) &&
       /method: 'GET', pattern: \['api', 'mozilla', 'recorded-listen'\]/.test(httpApiSrc) &&
       /method: 'POST', pattern: \['api', 'mozilla', 'adopt-recorded-listen'\]/.test(httpApiSrc) &&
       /method: 'GET', pattern: \['api', 'mozilla', 'current-base'\]/.test(httpApiSrc) &&
       /method: 'POST', pattern: \['api', 'mozilla', 'signin-view'\]/.test(httpApiSrc) &&
       /method: 'POST', pattern: \['api', 'mozilla', 'signin-view', ':viewId', 'close'\]/.test(httpApiSrc) &&
       /method: 'GET', pattern: \['api', 'mozilla', 'signin-view', ':viewId', 'result'\]/.test(httpApiSrc),
      'D: http-api exposes the dashboard / stream / prepare / recorded-listen / adopt / current-base / sign-in view routes');
    ok(/mozillaDashboard, mozillaDashboardStream,/.test(mainSrc) &&
       /prepareMozillaData, mozillaRecordedListen, mozillaAdoptRecordedListen,/.test(mainSrc) &&
       /startSignInView: startMozillaSignInView,/.test(mainSrc) &&
       /waitSignInResult: waitMozillaSignInResult,/.test(mainSrc),
      'D: main.js wires the dashboard + prepare + sign-in deps into createHttpApi');

    /* ----- M1: DELETE scoped to the signin + account routes ----- */
    fetchCalls.length = 0;
    const delOk = await B.mozillaDashboard({ method: 'DELETE', path: '/api/signin/sess1' });
    ok(delOk.status === 200 && fetchCalls.length === 1 && fetchCalls[0][1].method === 'DELETE',
      'M1: mozillaDashboard allows DELETE for the signin session route', JSON.stringify(delOk));
    fetchCalls.length = 0;
    // Coordinator addendum (G4 flag): the shell's Sign out (G1) drives
    // DELETE /api/accounts/{id} — the core's own removeAccount — through
    // this same dashboard call; the allowance covers exactly that route too,
    // or Sign out would be refused by the real main while the renderer
    // stub in repair2048g let it pass.
    const delAcct = await B.mozillaDashboard({ method: 'DELETE', path: '/api/accounts/acc1' });
    ok(delAcct.status === 200 && fetchCalls.length === 1 && fetchCalls[0][1].method === 'DELETE',
      'M1+: mozillaDashboard allows DELETE for the account route (Sign out reaches the core)', JSON.stringify(delAcct));
    fetchCalls.length = 0;
    const delOther = await B.mozillaDashboard({ method: 'DELETE', path: '/api/status' });
    ok(delOther.status === 0 && fetchCalls.length === 0,
      'M1: DELETE stays scoped — arbitrary /api paths are refused', JSON.stringify(delOther));

    /* ----- L1: a renderer-asked timeout is honoured as asked ----- */
    fetchMode = 'hang';
    const t0 = Date.now();
    const hangRes = await B.mozillaDashboard({ method: 'GET', path: '/api/status', timeoutMs: 60 });
    const hangElapsed = Date.now() - t0;
    fetchMode = 'ok';
    ok(hangRes.status === 0 && hangElapsed < 900,
      'L1: mozillaDashboard honours a renderer-asked 60 ms timeout as asked (no global 1 s floor masquerading as per-call design)',
      'elapsed=' + hangElapsed + 'ms status=' + hangRes.status);
    /* BUILD 2055 RE-PIN: the default lives in the shared
     * httpLocalTimeoutMs helper (both bridges use it). */
    ok(/10000/.test(sliceOf(mainSrc, 'function httpLocalTimeoutMs', 'function httpLocalFetchInit')),
      'L1: the httpLocal default is the contract\'s 10 s normal class (shared httpLocalTimeoutMs, BUILD 2055)');

    /* ----- M3: prepare never port-moves a live core ----- */
    const srv = net.createServer();
    /* BUILD 2062 FIX4 (MATRIX3-3): the listen promise rejects on
     * error instead of leaving an unhandled 'error' event — a busy
     * 10820 fails this ONE check instead of killing the suite
     * with an uncaught EADDRINUSE. */
    let m3ListenErr = null;
    try {
      await new Promise((res, rej) => { srv.once('error', rej); srv.listen(10820, '127.0.0.1', res); });
    } catch (e) { m3ListenErr = e; }
    if (m3ListenErr) {
      ok(false,
        'M3: prepare with a dashboard answering at the configured listen keeps it (adoption rule — no port move under a live core)',
        'listen 127.0.0.1:10820 failed: ' + (m3ListenErr && m3ListenErr.message || m3ListenErr));
    } else {
      const cfgBefore = fs.readFileSync(path.join(tmp, 'config.json'), 'utf8');
      const prep = await B.prepareMozillaData();
      srv.close();
      ok(!!prep && prep.ok === true && prep.listen === '127.0.0.1:10820' &&
         fs.readFileSync(path.join(tmp, 'config.json'), 'utf8') === cfgBefore,
        'M3: prepare with a dashboard answering at the configured listen keeps it (adoption rule — no port move under a live core)',
        JSON.stringify(prep));
    }

    /* ----- B1/H1/L5: the sign-in window, executed ----- */
    const view1 = B.startMozillaSignInView(AUTH_URL);
    await sleep(30);
    const w1 = FakeBW.instances[FakeBW.instances.length - 1];
    ok(typeof view1.viewId === 'number' && !!w1 && w1.loadedUrl === AUTH_URL, 'D/B1: startMozillaSignInView returns {viewId} and loads the core auth_url', JSON.stringify(view1) + ' ' + (w1 && w1.loadedUrl));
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
    ok(ev.prevented === false && (await probeSettled(view1.viewId)) === 'unsettled' && !w1.closedFlag,
      'H1: a foreign main-frame navigation is NOT intercepted (success-prefix-only guard, BUILD 2053 M3) — the flow stays unsettled and the window stays open');
    // Another client's success URL: NOT intercepted (full client-id prefix).
    ev = mkEv();
    w1.webContents.handlers['will-navigate'](ev, 'https://accounts.firefox.com/oauth/success/ZZZ999?code=x&state=y');
    ok(ev.prevented === false && (await probeSettled(view1.viewId)) === 'unsettled',
      'H1: a DIFFERENT client\'s success URL is not intercepted (client-id prefix enforced)');
    // FxA's own pages: allowed.
    ev = mkEv();
    w1.webContents.handlers['will-navigate'](ev, 'https://accounts.firefox.com/legal/terms');
    ok(ev.prevented === false && (await probeSettled(view1.viewId)) === 'unsettled', 'H1: accounts.firefox.com pages remain reachable in the view');
    // window.open: denied.
    const openRes = typeof w1.webContents.openHandler === 'function'
      ? w1.webContents.openHandler({ url: 'https://evil.example/' }) : null;
    ok(!!openRes && openRes.action === 'deny', 'H1: window.open from the sign-in view is denied', JSON.stringify(openRes));
    // SPA transition to OUR success URL: intercepted via did-navigate-in-page.
    const spaHandler = w1.webContents.handlers['did-navigate-in-page'];
    ok(typeof spaHandler === 'function', 'B1: the view registers did-navigate-in-page (SPA transitions are watched)');
    if (spaHandler) spaHandler(mkEv(), 'https://accounts.firefox.com/oauth/success/a2270f727f45f648?code=C9&state=S9');
    const val1 = await B.waitMozillaSignInResult(view1.viewId, 1000);
    ok(val1.settled === true && val1.result && val1.result.code === 'C9' && val1.result.state === 'S9' && w1.closedFlag,
      'B1: an SPA (in-page) transition to the success URL is intercepted and records {code, state} (long-poll/waiter settles, window closes)',
      JSON.stringify(val1));
    // will-redirect success interception still works.
    const view2 = B.startMozillaSignInView(AUTH_URL);
    await sleep(30);
    const w2 = FakeBW.instances[FakeBW.instances.length - 1];
    ev = mkEv();
    w2.webContents.handlers['will-redirect'](ev, 'https://accounts.firefox.com/oauth/success/a2270f727f45f648?code=CR&state=SR');
    const val2 = await B.waitMozillaSignInResult(view2.viewId, 1000);
    ok(val2.settled === true && ev.prevented === true && val2.result && val2.result.code === 'CR',
      'B1: a server redirect to the success URL is still intercepted and cancelled', JSON.stringify(val2));
    // User closes the view with no success: settles null (the cancel path).
    const view3 = B.startMozillaSignInView(AUTH_URL);
    await sleep(30);
    const w3 = FakeBW.instances[FakeBW.instances.length - 1];
    w3.close();
    const val3 = await B.waitMozillaSignInResult(view3.viewId, 1000);
    ok(val3.settled === true && val3.result === null, 'B1/M1: closing the sign-in view without success settles the flow (null -> cancel path)', JSON.stringify(val3));
    // A settled view also broadcasts the svc event (WS push surface).
    ok(svcEvents.some(e => e && e.event === 'mozilla.signinView' && e.data && e.data.viewId === view1.viewId),
      'D: a settled sign-in view broadcasts mozilla.signinView (push surface)');
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }


  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
