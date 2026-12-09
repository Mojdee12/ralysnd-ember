'use strict';
/* Repair-2048E (BUILD 2048, Mozilla UX contract — owner spec
 * 2026-11-30 ~05:34): the core's dashboard web panel is NOT the
 * Mozilla surface. The in-app flow (the first Windows app's, the
 * old Flutter host in win-work/app) is:
 *   1. the app asks the core for a sign-in link:
 *        POST /api/signin {browser:true} -> {id, step:'need_browser',
 *        auth_url, message}  (core/internal/service/signin_flow.go
 *        startBrowser, dashboard_api.go handleSignInStart)
 *   2. the user signs in on MOZILLA'S OWN SITE — the auth_url is
 *      opened in the SYSTEM browser (shell:open / openExternal);
 *   3. the APP verifies the sign-in itself: it polls
 *        GET /api/signin/{id}
 *      at the old host's cadence (1 s — signin_dialog.dart's
 *      Timer.periodic) until the core reports a finished step
 *      (done / failed / cancelled); the core bounds the whole
 *      sign-in at 15 min (signin_flow.go signInTimeout), and a
 *      local poll timeout fails with the CORE's own last words,
 *      never a generic panel error. The system browser cannot
 *      hand the OAuth code back by itself, so the flow also
 *      accepts the success-redirect hand-back the old host's
 *      WebView intercepted automatically (browser_signin_page.dart):
 *        POST /api/signin/{id}/browser {code, state, error}
 *      via parseMozillaSignInRedirect + signInAnswerBrowser.
 *   4. the server/country list loads IN THE APP:
 *        GET /api/locations -> {locations:[{code,name,city,server,
 *        recommended,ping_ms?,ping_error?}], pinged_at}
 *   5. the app pings IN-APP via the old host's mechanism — the
 *      core API, not self-measured:
 *        POST /api/locations/ping {codes} -> {locations:[{code,…,
 *        ping_ms | error}], pinged_at, target}
 *      and after a ping run rows stand fastest-first, failed last
 *      (models_more.dart sortedLocationsByPing, display only).
 *   Picking a server drives POST /api/location {country} exactly
 *   as the old host's setLocation did. The dashboard session link
 *   (POST /api/session/link) survives ONLY as the Settings
 *   diagnostics affordance the old host also exposed
 *   (settings_page.dart Web dashboard row) — never as the
 *   sign-in surface.
 *
 * Loads the REAL renderer/controllers.js under a window stub
 * (the repair2048d shape) with a fake core behind httpLocal, and
 * source-locks the app.js Mozilla page wiring.
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — Part A
 * drives the REAL HTTP API server (shared http-stub-host.cjs)
 * with the fake core behind its mozillaDashboard /
 * mozillaDashboardStream deps; the flow always opens the
 * in-app view, so the view-open assertions read the
 * startSignInView dep (S.viewUrls), not a system-browser
 * openExternal. The main-side locks read the real host
 * functions (main-blocks.cjs) + the HTTP route table.
 * Run: node electron/tools/repair2048e-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');
const { loadMainBlocks } = require('./main-blocks.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const httpApiSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'http-api.js'), 'utf8').replace(/\r\n/g, '\n');
/* BUILD 2053 RE-PIN (M1): the sign-in view gate + success
 * intercept moved out of main.js into the pure shared module
 * electron/signin-view-gate.cjs — the source locks below assert
 * against that module plus main.js's use of it. */
const gateSrc = fs.readFileSync(path.join(__dirname, '..', 'signin-view-gate.cjs'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}

/* ---------------- fake core + stub state ---------------- */
const S = {
  calls: [], httpCalls: [], openedUrls: [], viewUrls: [],
  mozRunning: false,
  signInStep: 'need_browser', signInPolls: 0, advanceAfterPolls: Infinity,
  signInError: '', signInMessage: "Sign in on Mozilla's page",
  browserAnswer: null,
  pingError409: '',
  viewSeq: 0, currentViewId: null, viewSettled: {},
};
const AUTH_URL = 'https://accounts.firefox.com/oauth/authorize?client_id=a2270f727f45f648&state=ST8';

async function httpLocalImpl(method, p, body, timeoutMs) {
  S.httpCalls.push([method, p, body, timeoutMs]);
  const j = (status, json) => ({ status, json, text: '' });
  if (method === 'POST' && p === '/api/signin') {
    if (!body || body.browser !== true) return j(400, { error: 'browser sign-in expected' });
    return j(202, { id: 'sess1', step: 'need_browser', auth_url: AUTH_URL, message: S.signInMessage });
  }
  if (method === 'GET' && p === '/api/signin/sess1') {
    S.signInPolls++;
    if (S.needCodeFlow && !S.codeAnswered) {
      return j(200, { id: 'sess1', step: 'need_email_code', message: 'Enter the code Mozilla emailed you', auth_url: '' });
    }
    if (S.signInPolls >= S.advanceAfterPolls && S.signInStep === 'need_browser') S.signInStep = 'done';
    return j(200, {
      id: 'sess1', step: S.signInStep,
      message: S.signInStep === 'done' ? 'Account added' : S.signInMessage,
      error: S.signInError || undefined,
      email: S.signInStep === 'done' ? 'rayan@example.com' : '',
      account_id: S.signInStep === 'done' ? 'acc1' : '',
      auth_url: S.signInStep === 'need_browser' ? AUTH_URL : '',
    });
  }
  if (method === 'POST' && p === '/api/signin/sess1') {
    S.signInAnswerBody = body;
    if (body && body.value) { S.codeAnswered = true; S.signInStep = 'done'; }
    return j(200, { id: 'sess1', step: 'working', message: 'Signing in' });
  }
  if (method === 'POST' && p === '/api/signin/sess1/browser') {
    S.browserAnswer = body;
    if (body && body.error) { S.signInStep = 'failed'; S.signInError = 'Mozilla refused the sign-in: ' + body.error; }
    else S.signInStep = 'done';
    return j(200, { id: 'sess1', step: 'working', message: 'Getting the account token' });
  }
  if (method === 'GET' && p === '/api/locations') {
    return j(200, { locations: [
      { code: 'NL', name: 'Netherlands', city: 'Amsterdam', server: 'nl1.example', recommended: false },
      { code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', recommended: true },
      { code: 'US', name: 'United States', city: 'New York', server: 'us1.example', recommended: false },
    ], pinged_at: null });
  }
  if (method === 'POST' && p === '/api/locations/ping') {
    if (S.pingError409) return j(409, { error: S.pingError409 });
    return j(200, { locations: [
      { code: 'NL', name: 'Netherlands', city: 'Amsterdam', server: 'nl1.example', recommended: false, ping_ms: 87 },
      { code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', recommended: true, ping_ms: 42 },
      { code: 'US', name: 'United States', city: 'New York', server: 'us1.example', recommended: false, error: 'no answer from the exit' },
    ], pinged_at: '2026-11-30T00:00:00Z', target: 'www.google.com:443' });
  }
  if (method === 'POST' && p === '/api/location') return j(200, {});
  if (method === 'GET' && p === '/api/status') return j(200, { state: { phase: 'off' } });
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

/* The fake core as http-api deps. The ping stream routes
 * through the same fake and streams its locations as NDJSON
 * lines ending with {"done":true}; a non-200 answer returns
 * whole, untouched. The sign-in view dep answers {viewId}
 * and never settles on its own — the poll owns the verdict. */
async function streamAnswer(opts, onLine) {
  S.httpCalls.push([opts.method, opts.path, opts.body, opts.timeoutMs]);
  const r = await httpLocalImpl(opts.method, opts.path, opts.body, opts.timeoutMs);
  if (!r || r.status !== 200) return r;
  const locs = (r.json && r.json.locations) || [];
  for (const loc of locs) onLine(JSON.stringify(loc));
  onLine(JSON.stringify({ done: true }));
  return { status: 200, streamed: true };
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
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    mozillaRecordedListen: async () => null,
    mozillaDashboard: async (opts) => httpLocalImpl(opts.method, opts.path, opts.body, opts.timeoutMs),
    mozillaDashboardStream: streamAnswer,
    startSignInView: (url) => { S.viewUrls.push(url); S.currentViewId = ++S.viewSeq; return { viewId: S.currentViewId }; },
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
  eval(ctrlSrc);
  const EC = global.window.EmberControllers;
  ok(!!EC && EC.controllers && EC.controllers.mozilla, 'controllers load under the stub');
  const moz = EC.controllers.mozilla;

  /* ---------- contract constants: old-host cadence + core timeout ---------- */
  ok(EC.MOZILLA_SIGNIN_POLL_MS === 1000,
    'poll cadence is the old host\'s 1 s (signin_dialog.dart Timer.periodic)', String(EC.MOZILLA_SIGNIN_POLL_MS));
  ok(EC.MOZILLA_SIGNIN_TIMEOUT_MS === 15 * 60 * 1000,
    'poll timeout mirrors the core\'s 15 min signInTimeout (signin_flow.go)', String(EC.MOZILLA_SIGNIN_TIMEOUT_MS));

  /* ---------- 1+2+3. sign-in flow: link from the core, opened externally, verified by polling ---------- */
  /* BUILD 2048 G5 (N5): pollSignIn is DELETED (zero callers,
   * divergent contract) — the flow's own poll loop is the one
   * sign-in poll (locked in repair2048l). */
  ok(typeof moz.signInStartBrowser === 'function' && typeof moz.pollSignIn === 'undefined' &&
     typeof moz.mozillaSignInFlow === 'function',
    'MozillaController exposes signInStartBrowser / mozillaSignInFlow (pollSignIn deleted, G5/N5)');
  S.signInStep = 'need_browser'; S.signInPolls = 0; S.advanceAfterPolls = 3; S.viewUrls = []; S.httpCalls = [];
  let flowErr = null, flowState = null;
  try {
    /* BUILD 2059: the flow always opens the in-app view — no
     * openExternal is consulted any more; the view dep records
     * the auth_url it was opened with. */
    flowState = await moz.mozillaSignInFlow({
      intervalMs: 5, timeoutMs: 5000,
    });
  } catch (e) { flowErr = e; }
  ok(!flowErr, 'sign-in flow completes once the core verifies', flowErr && flowErr.message);
  const startCall = S.httpCalls.find(c => c[0] === 'POST' && c[1] === '/api/signin');
  ok(!!startCall && startCall[2] && startCall[2].browser === true,
    'sign-in link requested from the core API: POST /api/signin {browser:true}', JSON.stringify(startCall));
  ok(S.viewUrls.length === 1 && S.viewUrls[0] === AUTH_URL,
    'the core\'s auth_url is opened in the app-controlled sign-in view', JSON.stringify(S.viewUrls));
  ok(S.signInPolls >= 3 && !!flowState && flowState.step === 'done' && flowState.account_id === 'acc1',
    'the app polls GET /api/signin/{id} until the core reports done (verified in-app)',
    'polls=' + S.signInPolls + ' state=' + JSON.stringify(flowState));

  /* ---------- 3b. poll timeout -> honest failure with the core's own reason ---------- */
  /* G5 (N5): re-expressed through mozillaSignInFlow — the
   * deleted pollSignIn's invariant (a poll timeout fails with
   * the core's own last words) lives in the flow's ONE poll
   * loop now. */
  S.signInStep = 'need_browser'; S.signInPolls = 0; S.advanceAfterPolls = Infinity;
  S.signInMessage = "Sign in on Mozilla's page";
  let timeoutErr = null;
  try { await moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 5, timeoutMs: 60 }); } catch (e) { timeoutErr = e; }
  ok(!!timeoutErr && /Sign in on Mozilla's page/.test(timeoutErr.message),
    'poll timeout fails with the core\'s own last message, not a generic error', timeoutErr && timeoutErr.message);

  /* ---------- 3c. core-reported failure surfaces the core's error verbatim ---------- */
  S.signInStep = 'failed'; S.signInError = 'Mozilla refused the sign-in: access_denied';
  let failErr = null, failState = null;
  try {
    failState = await moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 5, timeoutMs: 5000 });
  } catch (e) { failErr = e; }
  ok(!!failErr && /Mozilla refused the sign-in: access_denied/.test(failErr.message) && !failState,
    'a failed sign-in throws the core\'s error words verbatim', failErr && failErr.message);
  S.signInStep = 'need_browser'; S.signInError = '';

  /* ---------- 3d. success-redirect hand-back (the old WebView intercept, by paste) ---------- */
  ok(typeof EC.parseMozillaSignInRedirect === 'function' && typeof moz.signInAnswerBrowser === 'function',
    'parseMozillaSignInRedirect + signInAnswerBrowser exist (browser hand-back route)');
  const parsed = EC.parseMozillaSignInRedirect(
    'https://accounts.firefox.com/oauth/success/a2270f727f45f648?code=CODE42&state=ST8');
  ok(!!parsed && parsed.code === 'CODE42' && parsed.state === 'ST8' && !parsed.error,
    'the success redirect URL parses to {code, state}', JSON.stringify(parsed));
  const parsedErr = EC.parseMozillaSignInRedirect(
    'https://accounts.firefox.com/oauth/success/a2270f727f45f648?error=access_denied&state=ST8');
  ok(!!parsedErr && parsedErr.error === 'access_denied',
    'an error redirect parses to {error}', JSON.stringify(parsedErr));
  ok(EC.parseMozillaSignInRedirect('https://example.com/?code=x&state=y') === null,
    'a non-Mozilla URL is refused as a sign-in answer');
  S.browserAnswer = null; S.signInStep = 'need_browser';
  await moz.signInAnswerBrowser('sess1', parsed);
  ok(!!S.browserAnswer && S.browserAnswer.code === 'CODE42' && S.browserAnswer.state === 'ST8',
    'the hand-back drives POST /api/signin/{id}/browser {code, state}', JSON.stringify(S.browserAnswer));
  const browserCall = S.httpCalls.find(c => c[1] === '/api/signin/sess1/browser');
  ok(!!browserCall && browserCall[0] === 'POST', 'browser answer route is POST /api/signin/{id}/browser');

  /* ---------- 4. server list from the core API ---------- */
  ok(typeof moz.locations === 'function', 'MozillaController.locations exists');
  const list = await moz.locations();
  ok(!!list && Array.isArray(list.locations) && list.locations.length === 3 &&
     list.locations.some(l => l.code === 'DE' && l.city === 'Berlin'),
    'server list loads from GET /api/locations with the core payload shape', JSON.stringify(list && list.locations));

  /* ---------- 5. in-app ping via the core API + fastest-first sort ---------- */
  ok(typeof moz.pingLocations === 'function', 'MozillaController.pingLocations exists');
  S.httpCalls = [];
  /* BUILD 2059: the ping streams now — the per-location rows
   * arrive through the onPing callback, not a batch payload;
   * the stream's {"done":true} line is the run's result. */
  const pingSeen = [];
  const pinged = await moz.pingLocations(['NL', 'DE', 'US'], rec => pingSeen.push(rec));
  const pingCall = S.httpCalls.find(c => c[1] === '/api/locations/ping');
  ok(!!pingCall && pingCall[0] === 'POST' && JSON.stringify(pingCall[2] && pingCall[2].codes) === '["NL","DE","US"]',
    'ping drives POST /api/locations/ping {codes} (the old host\'s core-API mechanism)', JSON.stringify(pingCall));
  ok(!!pingCall && Number(pingCall[3]) >= 120000,
    'ping is given the old host\'s long (150 s-class) timeout, not the 30 s bridge default', String(pingCall && pingCall[3]));
  const byCode = {};
  for (const l of pingSeen) byCode[l.code] = EC.mozillaLocationPing(l);
  ok(byCode.DE && byCode.DE.ms === 42 && byCode.NL && byCode.NL.ms === 87 &&
     byCode.US && byCode.US.ms === 0 && /no answer/.test(byCode.US.error || ''),
    'per-server ping values populate from the streamed rows (ms + failure words)', JSON.stringify(byCode));
  const sorted = EC.sortMozillaLocationsByPing(pingSeen);
  ok(sorted.map(l => l.code).join(',') === 'DE,NL,US',
    'after a ping run rows sort fastest-first, failed last (sortedLocationsByPing)', sorted.map(l => l.code).join(','));

  /* ---------- 5b. ping refusal surfaces the core's words ---------- */
  S.pingError409 = 'the proxy is not running';
  let pingErr = null;
  try { await moz.pingLocations(['DE']); } catch (e) { pingErr = e; }
  ok(!!pingErr && /the proxy is not running/.test(pingErr.message),
    'a ping refusal (409) surfaces the core\'s own reason', pingErr && pingErr.message);
  S.pingError409 = '';

  /* ---------- 6. connect drives the API for the picked server ---------- */
  S.httpCalls = [];
  await moz.setLocation('DE');
  const locCall = S.httpCalls.find(c => c[1] === '/api/location');
  ok(!!locCall && locCall[0] === 'POST' && locCall[2] && locCall[2].country === 'DE',
    'picking a server drives POST /api/location {country} as the old host did', JSON.stringify(locCall));

  /* ---------- 3e. contract G6: the app-controlled sign-in view ---------- */
  S.signInStep = 'need_browser'; S.signInPolls = 0; S.advanceAfterPolls = Infinity; S.browserAnswer = null;
  let viewErr = null, viewState = null, viewUrl = '';
  try {
    viewState = await moz.mozillaSignInFlow({
      openSignInView: async url => { viewUrl = url; return { code: 'CODE42', state: 'ST8', error: '' }; },
      intervalMs: 5, timeoutMs: 5000,
    });
  } catch (e) { viewErr = e; }
  ok(!viewErr && !!viewState && viewState.step === 'done',
    'view flow: intercepted {code, state} is handed to the core and polling verifies done', viewErr && viewErr.message);
  ok(viewUrl === AUTH_URL && !!S.browserAnswer && S.browserAnswer.code === 'CODE42',
    'view flow: the view opened the core auth_url and the answer went to /browser', viewUrl);
  let closedErr = null;
  S.signInStep = 'need_browser';
  try {
    await moz.mozillaSignInFlow({ openSignInView: async () => null, intervalMs: 5, timeoutMs: 5000 });
  } catch (e) { closedErr = e; }
  ok(!!closedErr && /closed/.test(closedErr.message),
    'view flow: closing the view before verification fails honestly', closedErr && closedErr.message);

  /* ---------- 3f. intermediate need_* steps answered in-app ---------- */
  ok(typeof moz.signInAnswer === 'function', 'MozillaController.signInAnswer exists (POST /api/signin/{id} {value})');
  S.needCodeFlow = true; S.codeAnswered = false; S.signInStep = 'need_browser'; S.signInAnswerBody = null;
  let codeErr = null, codeState = null, promptedStep = '';
  try {
    codeState = await moz.mozillaSignInFlow({
      openExternal: async () => true,
      answerPrompt: async s => { promptedStep = s.step; return '123456'; },
      intervalMs: 5, timeoutMs: 5000,
    });
  } catch (e) { codeErr = e; }
  ok(!codeErr && !!codeState && codeState.step === 'done' && promptedStep === 'need_email_code',
    'need_email_code is prompted in-app and the flow completes after the answer',
    (codeErr && codeErr.message) + ' prompted=' + promptedStep);
  ok(!!S.signInAnswerBody && S.signInAnswerBody.value === '123456',
    'the typed answer drives POST /api/signin/{id} {value}', JSON.stringify(S.signInAnswerBody));
  S.needCodeFlow = false; S.signInStep = 'need_browser';

  /* ---------- main: the app-controlled sign-in view (G6) ----------
   * BUILD 2059 (R-HTTP): the ipcMain handler is gone — the view
   * is main's startMozillaSignInView, extracted by
   * main-blocks.cjs and exposed as POST /api/mozilla/signin-view. */
  const gate = require(path.join(__dirname, '..', 'signin-view-gate.cjs'));
  const B = loadMainBlocks(mainSrc, {
    app: { getPath: () => require('os').tmpdir() },
    BrowserWindow: class { constructor(o) { this.opts = o; this.webContents = { on() {}, setWindowOpenHandler() {} }; } loadURL() { return Promise.resolve(); } close() {} isDestroyed() { return false; } on() {} },
    session: { fromPartition: () => ({ clearStorageData: async () => true }) },
    hostLog: { log: () => {} },
    fetch: async () => ({ status: 200, ok: true, text: async () => '{}' }),
    net: require('net'), fs, path,
    isMozillaSignInUrl: gate.isMozillaSignInUrl,
    mozillaSignInSuccessResult: gate.mozillaSignInSuccessResult,
    emitSvcEvent: () => {}, win: null,
  });
  const viewHandler = sliceOf(mainSrc, 'let mozillaSignInWin = null;', 'async function shellOpen(url)');
  ok(viewHandler.length > 200, 'main: startMozillaSignInView block exists', 'len=' + viewHandler.length);
  /* BUILD 2048J change (flagged): H1 strengthened the intercept
   * prefix to the FULL contract prefix incl. the client id, held
   * in the MOZILLA_SIGNIN_SUCCESS_PREFIX const above the handler —
   * so the prefix is asserted on mainSrc + the handler's use of
   * the const, not as a literal inside the handler slice. The
   * behavioural lock lives in repair2048j (Part D). */
  /* BUILD 2053 RE-PIN (M1): the prefix const + parse moved to
   * signin-view-gate.cjs (main.js requires the SAME module, so
   * the pinned prefix is the one main enforces); the handler
   * still intercepts via mozillaSignInSuccessResult +
   * preventDefault on will-navigate / will-redirect. */
  ok(/const MOZILLA_SIGNIN_SUCCESS_PREFIX = 'https:\/\/accounts\.firefox\.com\/oauth\/success\/a2270f727f45f648'/.test(gateSrc) &&
     /require\('\.\/signin-view-gate\.cjs'\)/.test(mainSrc) &&
     /mozillaSignInSuccessResult/.test(viewHandler) &&
     /preventDefault/.test(viewHandler) &&
     /will-navigate/.test(viewHandler) && /will-redirect/.test(viewHandler),
    'main: the view intercepts success-prefix navigations/redirects and cancels them');
  /* BUILD 2053 RE-PIN (M1): the initial-URL gate is the shared
   * isMozillaSignInUrl predicate — https + accounts.firefox.com
   * hostname, NO path condition (the core issues
   * /authorization?…; the pre-2053 /oauth/authorize regex
   * rejected the real auth_url and no window ever opened). The
   * intent is preserved: only FxA https URLs open in the view,
   * and the view still carries no preload. */
  ok(/isMozillaSignInUrl\(url\)/.test(viewHandler) &&
     /u\.protocol === 'https:'/.test(gateSrc) && /u\.hostname === 'accounts\.firefox\.com'/.test(gateSrc) &&
     !/preload/.test(viewHandler),
    'main: the view opens only https accounts.firefox.com URLs (shared M1 gate, no path condition) and carries no preload');
  ok(/apiPost\('\/api\/mozilla\/signin-view'/.test(ctrlSrc),
    'renderer: mozillaSignInView opens the view through POST /api/mozilla/signin-view (no bridge)');
  /* The extracted view block executes: opening the view returns
   * {viewId} and the window loads the auth_url. */
  const v = B.startMozillaSignInView(AUTH_URL);
  ok(typeof v.viewId === 'number',
    'main: startMozillaSignInView returns {viewId} for the core auth_url', JSON.stringify(v));

  /* ---------- main: the long-timeout dashboard call the ping needs ---------- */
  const httpLocalSlice = sliceOf(mainSrc, 'async function mozillaDashboard(opts)', '/* BUILD 2055 (WS1)');
  /* BUILD 2055 RE-PIN: the timeout classes moved into the
   * SHARED httpLocalTimeoutMs helper (net:httpLocal and the
   * new net:httpLocalStream both use it — the ping's 150 s
   * class now rides the stream). The contract is unchanged:
   * per-call timeoutMs honoured, clamped to the 150 s class,
   * 10 s default — asserted on the helper + the handler's
   * use of it. */
  const timeoutHelper = sliceOf(mainSrc, 'function httpLocalTimeoutMs', 'function httpLocalFetchInit');
  ok(/150000/.test(timeoutHelper) && /10000/.test(timeoutHelper) &&
     /httpLocalTimeoutMs\(opts\)/.test(httpLocalSlice),
    'main: mozillaDashboard honours a per-call timeoutMs clamped to the 150 s class (ping window; shared httpLocalTimeoutMs, BUILD 2055)');
  ok(/timeoutMs/.test(sliceOf(ctrlSrc, 'async function apiDashboardStream', 'async pingLocations')) &&
     /timeoutMs/.test(sliceOf(ctrlSrc, 'async api(', 'async guardianStatus')),
    'renderer: the stream + dashboard calls carry the caller\'s timeoutMs through the HTTP body (no bridge)');

  /* ---------- app.js: the Mozilla page is the in-app flow, not the dashboard ---------- */
  const signInFn = sliceOf(appSrc, 'async function mozillaSignIn()', 'function paintMozillaSignInVerify()');
  ok(signInFn.length > 40, 'app.js: mozillaSignIn exists', 'len=' + signInFn.length);
  ok(/mozillaSignInFlow/.test(signInFn) && /openExternal/.test(signInFn),
    'app.js: mozillaSignIn runs the in-app flow (core link -> system browser -> app polling)');
  ok(!/sessionLink/.test(signInFn),
    'app.js: mozillaSignIn no longer opens the dashboard session link (dashboard-first removed)');
  ok(/paintMozillaLocations/.test(signInFn),
    'app.js: a verified sign-in loads the in-app locations list');
  const locPaint = sliceOf(appSrc, 'async function paintMozillaLocations', '/* ----------');
  ok(locPaint.length > 100, 'app.js: paintMozillaLocations exists (in-app list)', 'len=' + locPaint.length);
  ok(/CTRLS\.mozilla\.locations\(\)/.test(locPaint),
    'app.js: the locations list renders from CTRLS.mozilla.locations() (core API payload)');
  ok(/CTRLS\.mozilla\.pingLocations\(/.test(locPaint),
    'app.js: the list\'s Ping control drives CTRLS.mozilla.pingLocations (in-app ping)');
  /* BUILD 2055 RE-PIN: the ping streams now (pingLocations
   * takes the per-record painter callback), and the §7 merge
   * discipline follows it: after the stream the list is
   * re-fetched (GET /api/locations), because the core merges
   * the measurement into the list it serves. */
  ok(/pingLocations\(codes, rec =>[\s\S]{0,2400}CTRLS\.mozilla\.locations\(\)/.test(locPaint),
    'app.js: after pinging (streamed, BUILD 2055), the list is re-fetched (GET /api/locations) for the merged ping_ms (contract §7)');
  ok(/guardianStatus/.test(locPaint) && /Sign in first/.test(locPaint),
    'app.js: ping is gated behind sign-in (the core fails with no accounts)');
  ok(/openSignInView/.test(signInFn) && /mozillaSignInView/.test(signInFn) && /answerPrompt/.test(signInFn),
    'app.js: mozillaSignIn opens the app-controlled view and wires the in-app need_* answer prompt');
  ok(/connect_failure/.test(appSrc) && /wake_error/.test(appSrc),
    'app.js: G5 — status connect_failure / wake_error are surfaced on the Mozilla page');
  ok(/CTRLS\.mozilla\.setLocation\(/.test(locPaint),
    'app.js: picking a rendered server drives CTRLS.mozilla.setLocation (connect via the core API)');
  ok(/mozillaLocationPing/.test(locPaint) && /sortMozillaLocationsByPing/.test(locPaint),
    'app.js: rows show per-server ping values, sorted fastest-first after a ping run');
  ok(/signInAnswerBrowser|parseMozillaSignInRedirect/.test(appSrc),
    'app.js: the success-address hand-back is wired on the Mozilla page (paste -> core browser route)');
  const dashFn = sliceOf(appSrc, 'async function mozillaDashboardLink()', 'async function mozillaPrepare()');
  const mozRows = sliceOf(appSrc, "act: 'mozillaSignIn'", "act: 'lanternServer'");
  ok(/sessionLink/.test(dashFn) && /act: 'mozillaDashboard'/.test(mozRows) && /diagnostics/i.test(mozRows) &&
     /act === 'mozillaDashboard'\) go\(mozillaAction\(mozillaDashboardLink\)\)/.test(appSrc),
    'app.js: the dashboard link survives ONLY as the mozillaDashboard diagnostics affordance (old host: Settings Web dashboard row)');

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
