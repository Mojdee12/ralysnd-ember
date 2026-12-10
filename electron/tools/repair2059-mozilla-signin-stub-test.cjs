'use strict';
/* BUILD 2059 Phase 3 — Mozilla sign-in locks (re-expressed from
 * repair2053, deleted in the Phase 3 rebase; same class as H1/H2:
 * the 2053 M1–M4 sign-in locks had no surviving re-expression).
 * The repair locks for M1–M4.
 *
 *   M1  the view gate: electron/signin-view-gate.cjs (pure, no
 *       Electron imports) accepts the core's REAL issued shape
 *       https://accounts.firefox.com/authorization?… (fxa
 *       oauth.go browserAuthorizeURL) with NO path condition,
 *       rejects other hosts / non-https / unparseable input;
 *       the success-prefix parse lives there too; main.js
 *       requires the shared predicate and no /oauth/authorize
 *       gate regex remains.
 *   M2  JSON body on every non-GET: MozillaController.api()
 *       delivers {} for a bodiless DELETE/POST and stays
 *       bodiless for GET (recording bridge); main's
 *       net:httpLocal carries the same default at the
 *       transport. (The 2052 sign-in DELETE went out bare and
 *       the core 415'd it — the cancel never landed.)
 *   M3  view guard alignment + logging: the will-navigate /
 *       will-redirect guard intercepts ONLY the success
 *       prefix (no origin-confinement preventDefault — the
 *       old host allowed navigation); the success intercept
 *       stays on will-navigate + will-redirect +
 *       did-navigate-in-page; the setWindowOpenHandler denial
 *       and any loadURL rejection are logged via hostLog.
 *   M4  cancel semantics: a core sign-in session is DELETE'd
 *       ONLY on a deliberate user act — user closes the view
 *       (!viewResult), superseding newer sign-in
 *       (viewResult.superseded), answer-prompt dismissal.
 *       (Fix round W7: the zero-caller cancelSignInFlow()
 *       method is removed; the deliberate paths are the
 *       flow-internal ones above.)
 *       Lifecycle teardown (page-leave, engine stop) goes
 *       through abandonSignInFlow: settles locally, NO DELETE.
 *       Deadline and poll errors settle locally, NO DELETE.
 *       Driven below against a stub core.
 *
 * RED/GREEN: this suite is tree-relative — copy it into a
 * 2052 worktree's electron/tools/ and it runs against the
 * 2052 sources (M1 fails there by construction: the gate
 * module does not exist on 2052).
 * Run: node electron/tools/repair2059-mozilla-signin-stub-test.cjs
 * BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * suite drives the REAL HTTP API server (shared
 * http-stub-host.cjs); svc verbs ride hostCall unchanged and
 * the stub core is the mozillaDashboard dep (S.httpLocalImpl,
 * re-pointed per test). */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const toolsDir = __dirname;
const electronDir = path.join(toolsDir, '..');
const rendererDir = path.join(electronDir, 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8').replace(/\r\n/g, '\n');

let gate = null;
try { gate = require(path.join(electronDir, 'signin-view-gate.cjs')); } catch { gate = null; }

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const AUTH_URL = 'https://accounts.firefox.com/authorization?client_id=a2270f727f45f648' +
  '&response_type=code&state=stubstate&code_challenge=stubchallenge&code_challenge_method=S256';

/* ---------- shared stub bridge (mirrors repair2052) ---------- */
const S = {
  svcCalls: [], shellLogs: [], store: new Map(),
  procState: { running: true, exitCode: null },
  httpLocalImpl: null, httpCalls: [], deletes: [], sessionSeq: 0, lastId: '',
};
async function svcStub(method, params) {
  S.svcCalls.push([method, params]);
  if (method === 'shell.log') { S.shellLogs.push(String(params.line)); return { ok: true }; }
  if (method === 'proc.state') return S.procState;
  return { ok: true };
}
function resetS() {
  S.svcCalls = []; S.shellLogs = []; S.store = new Map();
  S.procState = { running: true, exitCode: null };
  S.httpLocalImpl = null; S.httpCalls = []; S.deletes = []; S.sessionSeq = 0; S.lastId = '';
}
/* A stub Mozilla core behind the httpLocal bridge: POST
 * /api/signin mints a need_browser session carrying the REAL
 * /authorization auth_url shape; GET polls it; DELETE records.
 * mode 'poll-error' makes every sign-in poll fail (status 0). */
function stubCore(mode) {
  return async (m, p, b) => {
    S.httpCalls.push({ m, p, b });
    if (m === 'POST' && p === '/api/signin') {
      const id = 'sess-' + (++S.sessionSeq);
      S.lastId = id;
      return { status: 202, json: { id, step: 'need_browser', auth_url: AUTH_URL, updated: '' }, text: '' };
    }
    if (m === 'DELETE' && p.startsWith('/api/signin/')) {
      S.deletes.push(p);
      return { status: 200, json: { cancelled: true }, text: '' };
    }
    if (m === 'GET' && p.startsWith('/api/signin/')) {
      if (mode === 'poll-error') return { status: 0, json: null, text: '', error: 'stub poll failure' };
      return { status: 200, json: { id: S.lastId, step: 'need_browser', auth_url: AUTH_URL, updated: '' }, text: '' };
    }
    if (m === 'POST' && p.endsWith('/browser')) return { status: 200, json: {}, text: '' };
    return { status: 200, json: {}, text: '' };
  };
}
function resetStubCore(mode) { resetS(); S.httpLocalImpl = stubCore(mode); }

global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: { mozillaBootstrap: 'off' },
};
let host = null;
async function startHost() {
  host = await startStubHost({
    hostCall: svcStub,
    meta: async () => ({ userData: 'C:\\ud' }),
    speedTest: async () => ({ ok: true, bytes: 1000, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    mozillaDashboard: async (opts) => (S.httpLocalImpl
      ? S.httpLocalImpl(opts.method, opts.path, opts.body, opts.timeoutMs)
      : { status: 200, json: {}, text: '' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    storeGet: async (k) => (S.store.has(k) ? S.store.get(k) : null),
    storeSet: async (k, v) => { S.store.set(k, v); },
  });
}
let EC = null, CTRLS = null;

(async () => {
  await startHost();
  eval(ctlSrc);
  EC = global.window.EmberControllers;
  CTRLS = EC && EC.controllers;
  ok(!!EC && !!CTRLS && !!CTRLS.mozilla, 'harness: controllers load');
  const moz = CTRLS.mozilla;

  /* ================= M1 — the view gate ================= */
  {
    ok(!!gate && typeof gate.isMozillaSignInUrl === 'function',
      'M1: electron/signin-view-gate.cjs exists and loads (pure module, no Electron)');
    if (gate) {
      ok(gate.isMozillaSignInUrl(AUTH_URL) === true,
        'M1: gate ACCEPTS the core\'s real issued auth_url (https://accounts.firefox.com/authorization?…)');
      ok(gate.isMozillaSignInUrl('https://accounts.firefox.com/oauth/authorize?x=1') === true &&
         gate.isMozillaSignInUrl('https://accounts.firefox.com/any/path') === true,
        'M1: gate has NO path condition (any path on the FxA host passes)');
      ok(gate.isMozillaSignInUrl('http://accounts.firefox.com/authorization') === false,
        'M1: gate rejects non-https');
      ok(gate.isMozillaSignInUrl('https://accounts.firefox.com.evil.example/authorization') === false &&
         gate.isMozillaSignInUrl('https://example.com/authorization') === false,
        'M1: gate rejects other / lookalike hosts');
      ok(gate.isMozillaSignInUrl('not a url') === false && gate.isMozillaSignInUrl(null) === false &&
         gate.isMozillaSignInUrl(42) === false && gate.isMozillaSignInUrl('') === false,
        'M1: gate rejects unparseable / non-string input');
      ok(gate.MOZILLA_SIGNIN_SUCCESS_PREFIX === 'https://accounts.firefox.com/oauth/success/a2270f727f45f648',
        'M1: the success prefix (client id included) lives in the gate module');
      const succ = gate.mozillaSignInSuccessResult(gate.MOZILLA_SIGNIN_SUCCESS_PREFIX + '?code=c1&state=s1');
      ok(!!succ && succ.code === 'c1' && succ.state === 's1' && succ.error === '',
        'M1: the success parse returns {code, state, error}');
      ok(gate.mozillaSignInSuccessResult(AUTH_URL) === null &&
         gate.mozillaSignInSuccessResult('https://accounts.firefox.com/oauth/success/otherclient?code=x') === null,
        'M1: neither the auth_url nor another client\'s success URL is a success hit');
    }
    ok(/require\('\.\/signin-view-gate\.cjs'\)/.test(mainSrc) && /if \(!isMozillaSignInUrl\(url\)\)/.test(mainSrc),
      'M1: main.js requires the shared gate module and gates the sign-in view with it');
    ok(!/oauth\\\/authorize/.test(mainSrc) && !/accounts\\\.firefox\\\.com\\\/oauth/.test(mainSrc),
      'M1: no /oauth/authorize gate regex remains in main.js');
    /* BUILD 2053 CI conviction (runs 46768123206 + 46773546341):
     * the gate module existed in the source tree but was missing
     * from package.json's packaged files — main.js's require threw
     * in the PACKAGED app, the host never answered, and the first
     * packaged-host tier-(b) leg timed out while every source-tree
     * suite stayed green. Lock the whole class: every root-level
     * relative require of main.js must be in the packaged files. */
    const pkgFiles = (JSON.parse(fs.readFileSync(path.join(electronDir, 'package.json'), 'utf8')).build || {}).files || [];
    const rootRequires = [...mainSrc.matchAll(/require\('\.\/([A-Za-z0-9._-]+)'\)/g)].map(m => m[1]);
    ok(rootRequires.length > 0 && rootRequires.every(f => pkgFiles.includes(f)),
      'M1: every root-level module main.js requires is in the packaged files list',
      'requires=' + JSON.stringify(rootRequires) + ' files=' + JSON.stringify(pkgFiles));
  }

  /* ============ C3 (BUILD 2053 fix round) — the success intercept is PARSE-based ============
   * The pre-fix matcher was a raw-string startsWith on the success
   * prefix, so '…/oauth/success/<client-id>.evil.example/?code=X'
   * also matched, and M3 removed navigation confinement — any page
   * the view reached could hand forged {code, state} to the flow.
   * The matcher must PARSE: https: + hostname exactly
   * accounts.firefox.com + pathname exactly
   * '/oauth/success/a2270f727f45f648' — any deviation is null. */
  {
    ok(!!gate && typeof gate.mozillaSignInSuccessResult === 'function',
      'C3: the gate module loads for the parse-based success checks');
    if (gate) {
      ok(gate.mozillaSignInSuccessResult(
           'https://accounts.firefox.com/oauth/success/a2270f727f45f648.evil.example/?code=X&state=Y') === null,
        'C3: the evil-suffix URL (client id as a mere path prefix) is REJECTED');
      ok(gate.mozillaSignInSuccessResult(
           'https://accounts.firefox.com.evil.example/oauth/success/a2270f727f45f648?code=X&state=Y') === null,
        'C3: a success URL on a look-alike host is REJECTED');
      const genuine = gate.mozillaSignInSuccessResult(
        'https://accounts.firefox.com/oauth/success/a2270f727f45f648?code=c3code&state=c3state');
      ok(!!genuine && genuine.code === 'c3code' && genuine.state === 'c3state' && genuine.error === '',
        'C3: the genuine success URL (exact path, code+state) still parses');
      ok(gate.mozillaSignInSuccessResult(
           'https://accounts.firefox.com/oauth/success/a2270f727f45f648/extra?code=X&state=Y') === null,
        'C3: a success URL with an extra path segment is REJECTED');
      ok(gate.mozillaSignInSuccessResult(
           'http://accounts.firefox.com/oauth/success/a2270f727f45f648?code=X&state=Y') === null,
        'C3: an http: success URL is REJECTED');
      const gateFileSrc = fs.readFileSync(path.join(electronDir, 'signin-view-gate.cjs'), 'utf8');
      ok(!/startsWith\(MOZILLA_SIGNIN_SUCCESS_PREFIX\)/.test(gateFileSrc),
        'C3: the gate source no longer matches by raw startsWith on the success prefix');
    }
  }

  /* ================= M2 — JSON body on every non-GET ================= */
  {
    resetS();
    const bodies = [];
    S.httpLocalImpl = async (m, p, b) => { bodies.push({ m, p, b }); return { status: 200, json: {}, text: '' }; };
    await moz.api('DELETE', '/api/signin/xyz', undefined);
    await moz.api('POST', '/api/signin', undefined);
    await moz.api('GET', '/api/status', undefined);
    await moz.api('POST', '/api/location', { country: 'US' });
    await moz.signInCancel('abc123');
    const isEmptyObj = (v) => !!v && typeof v === 'object' && Object.keys(v).length === 0;
    ok(isEmptyObj(bodies[0].b), 'M2: api() delivers {} for a bodiless DELETE', JSON.stringify(bodies[0]));
    ok(isEmptyObj(bodies[1].b), 'M2: api() delivers {} for a bodiless POST', JSON.stringify(bodies[1]));
    ok(bodies[2].b === undefined, 'M2: api() stays bodiless for GET', JSON.stringify(bodies[2]));
    ok(!!bodies[3].b && bodies[3].b.country === 'US', 'M2: an explicit body passes through untouched');
    ok(isEmptyObj(bodies[4].b) && bodies[4].m === 'DELETE',
      'M2: signInCancel itself is unchanged but now LANDS with a {} body (no more 415)', JSON.stringify(bodies[4]));
    /* BUILD 2053 fix round (M2 tightening): the {} default
     * applies only to body-capable methods — HEAD gets none
     * (undici throws on a HEAD body); PUT keeps the default. */
    await moz.api('HEAD', '/api/status', undefined);
    await moz.api('PUT', '/api/status', undefined);
    ok(bodies[5].b === undefined,
      'M2 tightening: api() sends NO {} default for HEAD (a HEAD body is a latent undici trap)', JSON.stringify(bodies[5]));
    ok(isEmptyObj(bodies[6].b),
      'M2 tightening: api() still defaults {} for a bodiless PUT (body-capable method)', JSON.stringify(bodies[6]));
    ok(/const sendBody = \(opts && opts\.body !== undefined\) \? opts\.body/.test(mainSrc) &&
       /method !== 'GET' \? \{\} : undefined/.test(mainSrc),
      'M2: main\'s net:httpLocal defaults a bodiless non-GET to {} at the transport');
  }

  /* ================= M3 — view guard alignment + logging ================= */
  {
    const guardStart = mainSrc.indexOf('const guard = (e, navUrl)');
    const guardEnd = guardStart >= 0 ? mainSrc.indexOf("w.webContents.on('will-navigate', guard);", guardStart) : -1;
    const guardSrc = guardStart >= 0 && guardEnd > guardStart ? mainSrc.slice(guardStart, guardEnd) : '';
    ok(!!guardSrc && /mozillaSignInSuccessResult\(navUrl\)/.test(guardSrc),
      'M3: the view guard intercepts via the shared success test');
    ok(!!guardSrc && !/origin/.test(guardSrc) && !/MOZILLA_FXA_ORIGIN/.test(mainSrc),
      'M3: the origin-confinement preventDefault is REMOVED (navigation allowed; success prefix only)');
    ok(/w\.webContents\.on\('will-navigate', guard\);/.test(mainSrc) &&
       /w\.webContents\.on\('will-redirect', guard\);/.test(mainSrc) &&
       /w\.webContents\.on\('did-navigate-in-page'/.test(mainSrc),
      'M3: the success intercept stays on will-navigate + will-redirect + did-navigate-in-page');
    ok(/hostLog\.log\('ember-host: mozilla sign-in view denied a new-window request/.test(mainSrc),
      'M3: the setWindowOpenHandler denial is LOGGED through the host log');
    ok(/hostLog\.log\('ember-host: mozilla sign-in view loadURL failed/.test(mainSrc),
      'M3: a loadURL rejection is LOGGED through the host log (settle behaviour unchanged)');
  }

  /* ================= M4 — cancel semantics (stub core) ================= */
  {
    /* BUILD 2053 fix round (W7) RE-PIN: the deliberate-cancel
     * METHOD (cancelSignInFlow) had zero callers and is
     * REMOVED — the deliberate DELETE acts live INSIDE the
     * flow (view close, supersede, prompt dismissal, all via
     * _deleteSignInSession directly; drives (1)/(3) and the
     * dismissal drive below pin them). abandonSignInFlow —
     * the lifecycle variant — remains. */
    ok(typeof moz.cancelSignInFlow === 'undefined' && typeof moz.abandonSignInFlow === 'function',
      'W7: cancelSignInFlow no longer exists (dead code removed); abandonSignInFlow remains');
    ok(/abandonSignInFlow\(\)\.catch/.test(appSrc) && !/CTRLS\.mozilla\.cancelSignInFlow/.test(appSrc),
      'M4: app.js page-leave wires abandonSignInFlow, NOT the DELETE variant');
    ok(/await this\.abandonSignInFlow\(\)/.test(ctlSrc),
      'M4: engine stop() wires abandonSignInFlow, NOT the DELETE variant');

    /* (1) user closes the view before completion → exactly ONE DELETE. */
    resetStubCore('need_browser');
    let err = null;
    try {
      await moz.mozillaSignInFlow({ intervalMs: 20, timeoutMs: 5000,
        openSignInView: async () => { await sleep(60); return null; } });
    } catch (e) { err = e; }
    ok(!!err && /sign-in window was closed/.test(err.message),
      'M4: user view-close settles the flow with the window-closed outcome', err && err.message);
    ok(S.deletes.length === 1 && S.deletes[0] === '/api/signin/' + S.lastId,
      'M4: user view-close issues exactly ONE core DELETE (for its own session)', JSON.stringify(S.deletes));

    /* (3) superseding newer sign-in → DELETE for the old session. */
    resetStubCore('need_browser');
    err = null;
    try {
      await moz.mozillaSignInFlow({ intervalMs: 20, timeoutMs: 5000,
        openSignInView: async () => { await sleep(40); return { superseded: true }; } });
    } catch (e) { err = e; }
    ok(!!err && /replaced by a newer sign-in/.test(err.message),
      'M4: supersede settles the flow with the superseded outcome', err && err.message);
    ok(S.deletes.length === 1, 'M4: supersede issues a DELETE for the old session', JSON.stringify(S.deletes));

    /* (2) BUILD 2053 fix round (W7) RE-PIN: the deliberate
     * cancel behaviour the removed cancelSignInFlow() locked
     * is now asserted on a flow-internal deliberate path —
     * the in-app answer-prompt DISMISSAL. The stub core parks
     * the session at need_email_code; the user dismisses the
     * prompt (answerPrompt → null) → exactly ONE DELETE and
     * the flow settles as cancelled. */
    resetS();
    S.httpLocalImpl = async (m, p, b) => {
      S.httpCalls.push({ m, p, b });
      if (m === 'POST' && p === '/api/signin') {
        const id = 'sess-' + (++S.sessionSeq); S.lastId = id;
        return { status: 202, json: { id, step: 'need_email_code', updated: '1' }, text: '' };
      }
      if (m === 'DELETE' && p.startsWith('/api/signin/')) {
        S.deletes.push(p);
        return { status: 200, json: { cancelled: true }, text: '' };
      }
      if (m === 'GET' && p.startsWith('/api/signin/')) {
        return { status: 200, json: { id: S.lastId, step: 'need_email_code', updated: '1' }, text: '' };
      }
      return { status: 200, json: {}, text: '' };
    };
    err = null;
    try {
      await moz.mozillaSignInFlow({ intervalMs: 20, timeoutMs: 5000,
        openExternal: async () => true,
        answerPrompt: async () => null });
    } catch (e) { err = e; }
    ok(!!err && /dismissed/.test(err.message),
      'W7/M4: answer-prompt dismissal settles the flow as cancelled (flow-internal deliberate act)', err && err.message);
    ok(S.deletes.length === 1 && S.deletes[0] === '/api/signin/' + S.lastId,
      'W7/M4: answer-prompt dismissal issues exactly ONE core DELETE (for its own session)', JSON.stringify(S.deletes));

    /* Lifecycle teardown (page-leave / engine stop) → NO DELETE. */
    resetStubCore('need_browser');
    err = null;
    const p3 = moz.mozillaSignInFlow({ intervalMs: 20, timeoutMs: 3000,
      openSignInView: () => new Promise(() => {}) });
    p3.catch(() => {});
    await sleep(200);
    if (typeof moz.abandonSignInFlow === 'function') await moz.abandonSignInFlow();
    try { await p3; } catch (e) { err = e; }
    ok(!!err && /cancelled/.test(err.message),
      'M4: page-leave stop settles the flow locally (no hang, no success)', err && err.message);
    ok(S.deletes.length === 0, 'M4: page-leave stop issues NO core DELETE', JSON.stringify(S.deletes));

    /* Deadline / timeout → NO DELETE (the core's own 15-min bound owns it). */
    resetStubCore('need_browser');
    err = null;
    try {
      await moz.mozillaSignInFlow({ intervalMs: 20, timeoutMs: 200,
        openSignInView: () => new Promise(() => {}) });
    } catch (e) { err = e; }
    ok(!!err && /not verified in time/.test(err.message),
      'M4: deadline settles the flow with the timeout outcome', err && err.message);
    ok(S.deletes.length === 0, 'M4: deadline issues NO core DELETE', JSON.stringify(S.deletes));

    /* Poll errors → NO DELETE. */
    resetStubCore('poll-error');
    err = null;
    try {
      await moz.mozillaSignInFlow({ intervalMs: 20, timeoutMs: 250,
        openSignInView: () => new Promise(() => {}) });
    } catch (e) { err = e; }
    ok(!!err, 'M4: persistent poll errors settle the flow at the deadline', err && err.message);
    ok(S.deletes.length === 0, 'M4: poll-error exit issues NO core DELETE', JSON.stringify(S.deletes));
  }

  /* ============ NC-2 / NC-3 (BUILD 2053 fix round 2) ============
   * NC-2: the RENDERER paste parser (parseMozillaSignInRedirect,
   * driven here as the real exported function) is parse-based
   * like the gate — the evil-suffix URL returns null, the
   * genuine pasted URL parses to {code, state}.
   * NC-3: the gate rejects non-default ports and returns null
   * when the URL carries neither a code nor an error.
   * RED on a0a3d65: NC-2's parser matched by raw startsWith
   * (evil suffix accepted); NC-3's gate accepted :8443 and
   * returned a non-null empty result for a fragment-only URL
   * (both probed firsthand against the pre-fix gate). */
  {
    const P = gate ? gate.MOZILLA_SIGNIN_SUCCESS_PREFIX : '';
    ok(typeof EC.parseMozillaSignInRedirect === 'function',
      'NC-2: controllers export parseMozillaSignInRedirect for the lock');
    if (typeof EC.parseMozillaSignInRedirect === 'function') {
      ok(EC.parseMozillaSignInRedirect(P + '.evil.example/?code=ATTACKER&state=ATTACKER') === null,
        'NC-2: the evil-suffix pasted URL returns null (no forged {code, state})');
      ok(EC.parseMozillaSignInRedirect(
           'https://accounts.firefox.com.evil.example/oauth/success/a2270f727f45f648?code=X&state=Y') === null,
        'NC-2: a pasted success URL on a look-alike host returns null');
      const genuine = EC.parseMozillaSignInRedirect(P + '?code=nc2code&state=nc2state');
      ok(!!genuine && genuine.code === 'nc2code' && genuine.state === 'nc2state' && genuine.error === '',
        'NC-2: the genuine pasted URL parses to {code, state}');
      ok(EC.parseMozillaSignInRedirect(P + '?error=access_denied&state=nc2state') !== null,
        'NC-2: a genuine error answer still parses (error carries the result)');
    }
    if (gate) {
      ok(gate.mozillaSignInSuccessResult(
           'https://accounts.firefox.com:8443/oauth/success/a2270f727f45f648?code=c&state=s') === null,
        'NC-3: a non-default port (:8443) is REJECTED');
      const defPort = gate.mozillaSignInSuccessResult(
        'https://accounts.firefox.com:443/oauth/success/a2270f727f45f648?code=c&state=s');
      ok(!!defPort && defPort.code === 'c' && defPort.state === 's',
        'NC-3: an explicit :443 parses to port \'\' and is still accepted');
      ok(gate.mozillaSignInSuccessResult(P + '#code=c&state=s') === null,
        'NC-3: a fragment-only success URL (no code/error in the query) returns null');
      ok(gate.mozillaSignInSuccessResult(P) === null,
        'NC-3: a bare success URL carrying neither code nor error returns null');
      const errOnly = gate.mozillaSignInSuccessResult(P + '?error=access_denied&state=s');
      ok(!!errOnly && errOnly.error === 'access_denied',
        'NC-3: an error-only success URL still returns its result (error is a genuine answer)');
    }
  }

  /* ============ W7 fix round — literal drift lock ============
   * parseMozillaSignInRedirect in controllers.js carries the
   * success prefix as its own literal; M1 single-sourced the
   * constant in signin-view-gate.cjs. The two must be EQUAL
   * (not merely similar): a client-id rotation edited in one
   * place only fails here. */
  {
    const m = /const MOZILLA_SIGNIN_SUCCESS_PREFIX = '([^']+)'/.exec(ctlSrc);
    ok(!!m, 'W7: controllers.js still names its MOZILLA_SIGNIN_SUCCESS_PREFIX literal for the drift lock');
    ok(!!m && !!gate && m[1] === gate.MOZILLA_SIGNIN_SUCCESS_PREFIX,
      'W7: the renderer literal EQUALS the gate module\'s MOZILLA_SIGNIN_SUCCESS_PREFIX (no drift)',
      m ? m[1] + ' vs ' + (gate && gate.MOZILLA_SIGNIN_SUCCESS_PREFIX) : 'no literal found');
  }

  console.log('repair2059-mozilla-signin: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('repair2059-mozilla-signin suite crashed: ' + (e && e.stack || e)); process.exit(1); });
