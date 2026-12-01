'use strict';
/* Repair-2048L (BUILD 2048, G5 — Mozilla flow fix round 2).
 * The G4 re-review BLOCKED on N1 + M3/N2: the renderer's
 * dashboardBase routes NOTHING — main's currentMozillaListen
 * decides where net:httpLocal goes. These locks therefore
 * execute the REAL main handlers under the real transport
 * model, and drive the renderer against bridges that model
 * main's actual state (S.mainBase), not renderer variables.
 *   N1  the sign-in view's lifecycle belongs to the flow: a
 *       bridge verb closes it; EVERY flow settle path closes
 *       it; a second invoke while a window exists NEVER
 *       returns null-as-cancel — it supersedes (the pending
 *       invoke resolves {superseded:true}, a distinct outcome)
 *       and opens a fresh window.
 *   N2  recorded-listen adoption lives in MAIN: the adopt verb
 *       probes the recorded listen with the local token and
 *       re-aims main's base ONLY on success; a failed probe
 *       leaves main's base UNCHANGED. The plain recorded read
 *       no longer mutates main's base (delete-the-side-effect:
 *       adoption works because main probed, not because a
 *       read mutated state).
 *   M3  the flow's pin compares against MAIN's actual current
 *       base (bridge getter) at pin-check time.
 *   N3  the answer prompt must not outlive its race:
 *       emberDialog has a programmatic dismiss; render() and
 *       the sign-in flow's settle dismiss an open prompt.
 *   N4  answer hand-off failures DELETE the session (browser
 *       answer, step answer, missing auth_url).
 *   N5  the dead pollSignIn() is gone (zero callers, divergent
 *       contract) — source lock.
 *   M2v wrong-code retry: the core re-waits on the same step;
 *       whether its `updated` stamp bumped or NOT, exactly ONE
 *       re-prompt for the persisting step instance is allowed.
 *   M5+ after a location pick, the re-proof ALSO fails when
 *       GET /api/status carries connect_failure / proxy
 *       .wake_error (both fields exist in the core's real
 *       StatusView — dashboard_api.go).
 *   L4  a view flow starting re-evaluates an already-painted
 *       paste-verify box's disabled state (source lock).
 *   L5  Mozilla sign-out clears the sign-in partition's
 *       storage from main via a bridge verb.
 *   C8  cosmetics: the net:httpLocal refusal names DELETE;
 *       signInCancel's stale "this route only" comment fixed.
 * Part A: real controllers.js under a window stub whose
 * bridges model main's state. Part B: real emberDialog under
 * a DOM stub + app.js source locks. Part D: real main.js
 * under an electron stub, handlers executed.
 * Run: node electron/tools/repair2048l-stub-test.cjs */
const fs = require('fs');
const os = require('os');
const path = require('path');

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
  Promise.resolve(p).then(v => { settled = true; val = v; }, e => { settled = true; err = e; });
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

/* ================= Part A — controllers, bridges model main ================= */
const AUTH_URL = 'https://accounts.firefox.com/oauth/authorize?client_id=a2270f727f45f648&state=ST8';
const S = {
  calls: [], httpCalls: [], words: [],
  mozRunning: true, prepCalls: 0,
  corePort: 10820, livePort: 10820, recorded: null,
  mainBase: 'http://127.0.0.1:10820', adoptSucceeds: false,
  viewCloseCalls: 0, storageClears: 0,
  mode: 'advance', advanceAfter: 3, polls: 0, signInPosts: 0, deletes: [],
  answers: [], browserAnswers: [], answered: false, statusConnectFailure: '', statusWakeError: '',
  lastState: null,
};
function resetCore() {
  S.httpCalls = []; S.polls = 0; S.signInPosts = 0; S.deletes = [];
  S.answers = []; S.browserAnswers = []; S.mode = 'advance'; S.advanceAfter = 3;
  S.answered = false; S.lastState = null;
  S.corePort = 10820; S.livePort = 10820; S.recorded = null; S.mozRunning = true;
  S.mainBase = 'http://127.0.0.1:10820'; S.adoptSucceeds = false;
  S.viewCloseCalls = 0; S.storageClears = 0;
  S.statusConnectFailure = ''; S.statusWakeError = '';
}
async function httpLocalImpl(method, p, body) {
  S.httpCalls.push([method, p, body]);
  const j = (status, json) => ({ status, json, text: '' });
  if (S.livePort !== S.corePort) return { status: 0, error: 'dashboard unreachable', json: null, text: '' };
  if (method === 'POST' && p === '/api/signin') {
    S.signInPosts++;
    if (S.mode === 'noauthurl') return j(202, { id: 'sess1', step: 'need_browser', message: 'no link' });
    return j(202, { id: 'sess1', step: 'need_browser', auth_url: AUTH_URL, message: "Sign in on Mozilla's page" });
  }
  if (method === 'GET' && p === '/api/signin/sess1') {
    S.polls++;
    if (S.mode === 'failed') {
      S.lastState = { id: 'sess1', step: 'failed', error: 'Mozilla refused the sign-in: access_denied' };
      return j(200, S.lastState);
    }
    if ((S.mode === 'needcode' || S.mode === 'answerfail-code' || S.mode === 'wrongcode-same' || S.mode === 'wrongcode-bump') && !S.answered) {
      const bumped = S.mode === 'wrongcode-bump' && S.answers.length >= 1;
      S.lastState = { id: 'sess1', step: 'need_email_code', message: 'Enter the code Mozilla emailed you', updated: bumped ? 'u2' : 'u1' };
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
    if (S.mode === 'answerfail-code') return j(500, { error: 'answer route broke' });
    S.answers.push(body);
    if (body && body.value) {
      if (S.mode === 'wrongcode-same' || S.mode === 'wrongcode-bump') { if (S.answers.length >= 2) S.answered = true; }
      else S.answered = true;
    }
    return j(200, { id: 'sess1', step: 'working', message: 'Signing in' });
  }
  if (method === 'POST' && p === '/api/signin/sess1/browser') {
    if (S.mode === 'answerfail-browser') return j(500, { error: 'handback broke' });
    S.browserAnswers.push(body);
    S.answered = true;
    return j(200, { id: 'sess1', step: 'working', message: 'Getting the account token' });
  }
  if (method === 'DELETE' && p === '/api/signin/sess1') { S.deletes.push(p); return j(200, { cancelled: true }); }
  if (method === 'GET' && p === '/api/status') {
    const st = { state: { phase: 'off' }, accounts: { total: 1 }, active_account: { email: 'rayan@example.com' } };
    if (S.statusConnectFailure) st.connect_failure = S.statusConnectFailure;
    if (S.statusWakeError) st.proxy = { wake_error: S.statusWakeError };
    return j(200, st);
  }
  if (method === 'POST' && p === '/api/location') return j(200, {});
  if (method === 'GET' && p === '/api/accounts') return j(200, { accounts: [{ id: 'acc1', email: 'rayan@example.com' }] });
  if (method === 'DELETE' && p === '/api/accounts/acc1') return j(200, {});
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
    /* The recorded READ: returns the listen, mutates NOTHING
     * (the delete-the-side-effect model of main after N2). */
    mozillaRecordedListen: async () => S.recorded,
    /* The ADOPT verb: main probes; only on success does the
     * core become reachable (livePort follows main's base). */
    mozillaAdoptRecordedListen: async () => {
      if (S.adoptSucceeds && S.recorded) {
        S.livePort = Number(String(S.recorded).split(':').pop());
        S.mainBase = 'http://' + S.recorded;
        return { ok: true, listen: S.recorded, base: S.mainBase };
      }
      return { ok: false, base: S.mainBase };
    },
    mozillaCurrentBase: async () => S.mainBase,
    mozillaSignInViewClose: async () => { S.viewCloseCalls++; return true; },
    mozillaClearSignInStorage: async () => { S.storageClears++; return true; },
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

  /* ---------- N5: the dead pollSignIn is gone ---------- */
  ok(typeof moz.pollSignIn === 'undefined' && !/async pollSignIn\(/.test(ctrlSrc),
    'N5: pollSignIn is deleted from controllers.js (zero callers, divergent contract)');

  /* ---------- N2 (renderer side): adoption is main's probe ---------- */
  resetCore(); resetMoz();
  moz._corePreparedSession = false;
  S.corePort = 10821; S.livePort = 10820; S.recorded = '127.0.0.1:10821'; S.adoptSucceeds = false;
  let adoptErr = null;
  try { await moz.ensureCoreRunning(); } catch (e) { adoptErr = e; }
  ok(!!adoptErr && /did not answer/.test(adoptErr.message),
    'N2: when main\'s recorded-listen probe fails, sign-in prep fails honestly (no adoption by read)',
    adoptErr && adoptErr.message);
  ok(moz.dashboardBase === 'http://127.0.0.1:10820',
    'N2: a failed adoption probe leaves the renderer base unchanged', moz.dashboardBase);

  resetCore(); resetMoz();
  moz._corePreparedSession = false;
  S.corePort = 10821; S.livePort = 10820; S.recorded = '127.0.0.1:10821'; S.adoptSucceeds = true; S.prepCalls = 0;
  const rAdopt = await raceTimeout(moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 10, timeoutMs: 5000 }), 3000);
  ok(rAdopt.settled && !rAdopt.err && rAdopt.val && rAdopt.val.step === 'done',
    'N2: adoption succeeds because MAIN probed the recorded listen (the read alone mutates nothing in this stub)',
    rAdopt.err && rAdopt.err.message);
  ok(moz.dashboardBase === 'http://127.0.0.1:10821' && S.prepCalls === 0,
    'N2: the adopted base is the recorded listen and prepare never ran under the live core',
    moz.dashboardBase + ' prep=' + S.prepCalls);

  /* ---------- M3: the pin is MAIN's actual base ---------- */
  resetCore(); resetMoz(); S.mode = 'advance'; S.advanceAfter = 100000;
  const flowPin = moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 10, timeoutMs: 1500 });
  await sleep(140);
  S.mainBase = 'http://127.0.0.1:10999'; // main re-aims (a prepare elsewhere); the renderer variable never moves
  const rPin = await raceTimeout(flowPin, 3000);
  ok(rPin.settled && !!rPin.err && /listen|changed/i.test(rPin.err.message) && !/not verified in time/.test(rPin.err.message),
    'M3: when MAIN\'s base changes mid-flow, the flow fails honestly against the real state (not the renderer variable)',
    rPin.settled ? (rPin.err && rPin.err.message) : 'never settled');
  /* BUILD 2053 RE-PIN (M4): a pin failure is not a deliberate
   * user act — the flow fails honestly (asserted above) but NO
   * core DELETE is sent; the core's 15-min bound ends it. */
  ok(S.deletes.length === 0, 'M3: the pin failure sends NO core session DELETE (BUILD 2053 M4)', 'deletes=' + S.deletes.length);

  /* ---------- N1 (renderer side): every settle path closes the view ---------- */
  const viewStub = () => new Promise(() => {}); // a view that stays open until closed by the flow
  resetCore(); resetMoz(); S.mode = 'advance'; S.advanceAfter = 3;
  const rOk = await raceTimeout(moz.mozillaSignInFlow({ openSignInView: viewStub, intervalMs: 10, timeoutMs: 5000 }), 3000);
  ok(rOk.settled && !rOk.err && S.viewCloseCalls >= 1,
    'N1: poll-success settle closes the sign-in view', 'closes=' + S.viewCloseCalls + ' err=' + (rOk.err && rOk.err.message));

  resetCore(); resetMoz(); S.mode = 'stay';
  const rDl = await raceTimeout(moz.mozillaSignInFlow({ openSignInView: viewStub, intervalMs: 10, timeoutMs: 250 }), 2500);
  ok(rDl.settled && !!rDl.err && S.viewCloseCalls >= 1,
    'N1: the deadline settle closes the sign-in view', 'closes=' + S.viewCloseCalls);

  /* BUILD 2053 fix round (W7) RE-PIN: cancelSignInFlow() is
   * removed (zero callers); the lifecycle cancel path is
   * abandonSignInFlow() — it flags the flow and closes the
   * view WITHOUT a core DELETE. */
  resetCore(); resetMoz(); S.mode = 'stay';
  const flowCancel = moz.mozillaSignInFlow({ openSignInView: viewStub, intervalMs: 10, timeoutMs: 30000 });
  await sleep(120);
  await moz.abandonSignInFlow();
  const rCancel = await raceTimeout(flowCancel, 2500);
  ok(rCancel.settled && !!rCancel.err && /cancel/i.test(rCancel.err.message) && S.viewCloseCalls >= 1,
    'N1: cancel (stop / page-leave path) closes the sign-in view', 'closes=' + S.viewCloseCalls);

  resetCore(); resetMoz(); S.mode = 'failed';
  const rFail = await raceTimeout(moz.mozillaSignInFlow({ openSignInView: viewStub, intervalMs: 10, timeoutMs: 5000 }), 3000);
  ok(rFail.settled && !!rFail.err && /access_denied/.test(rFail.err.message) && S.viewCloseCalls >= 1,
    'N1: a terminal failed step closes the sign-in view', 'closes=' + S.viewCloseCalls + ' err=' + (rFail.err && rFail.err.message));

  /* ---------- N4: answer hand-off failures (BUILD 2053 M4: NO session DELETE) ---------- */
  resetCore(); resetMoz(); S.mode = 'answerfail-browser';
  const rB = await raceTimeout(moz.mozillaSignInFlow({
    openSignInView: async () => ({ code: 'C1', state: 'ST8', error: '' }), intervalMs: 10, timeoutMs: 5000 }), 3000);
  /* BUILD 2053 RE-PIN (M4): hand-off failures no longer DELETE
   * the session — the flow still fails with the same error;
   * DELETE is reserved for deliberate user acts only. */
  ok(rB.settled && !!rB.err && /handback broke/.test(rB.err.message) && S.deletes.length === 0,
    'N4: a failed browser hand-back sends NO session DELETE before the flow fails (BUILD 2053 M4)',
    (rB.err && rB.err.message) + ' deletes=' + S.deletes.length);

  resetCore(); resetMoz(); S.mode = 'answerfail-code';
  const rC = await raceTimeout(moz.mozillaSignInFlow({
    openExternal: async () => true,
    answerPrompt: async () => '123456', intervalMs: 10, timeoutMs: 5000 }), 3000);
  ok(rC.settled && !!rC.err && /answer route broke/.test(rC.err.message) && S.deletes.length === 0,
    'N4: a failed step answer sends NO session DELETE before the flow fails (BUILD 2053 M4)',
    (rC.err && rC.err.message) + ' deletes=' + S.deletes.length);

  resetCore(); resetMoz(); S.mode = 'noauthurl';
  const rN = await raceTimeout(moz.mozillaSignInFlow({ openExternal: async () => true, intervalMs: 10, timeoutMs: 5000 }), 3000);
  ok(rN.settled && !!rN.err && S.deletes.length === 0,
    'N4: a missing auth_url sends NO session DELETE before the flow fails (BUILD 2053 M4)',
    (rN.err && rN.err.message) + ' deletes=' + S.deletes.length);

  /* G5-1 (confirmation re-review): the external-fallback OPEN failures
   * DELETE the session too — N4's class on the no-view branch. */
  resetCore(); resetMoz(); S.mode = 'happy';
  const rO1 = await raceTimeout(moz.mozillaSignInFlow({ openExternal: async () => false, intervalMs: 10, timeoutMs: 5000 }), 3000);
  ok(rO1.settled && !!rO1.err && /could not be opened/.test(rO1.err.message) && S.deletes.length === 0,
    'G5-1: a refused external open sends NO session DELETE before the flow fails (BUILD 2053 M4)',
    (rO1.err && rO1.err.message) + ' deletes=' + S.deletes.length);

  /* The no-bridge throw (openExternal absent) is the same guard shape;
   * it is covered by source lock rather than a behavioural case because
   * this harness's global bridge stub makes the branch unreachable
   * without surgery — and a flow left polling past its race window
   * poisons the next case through the single-flight join. */
  const ctrlSrcG51 = require('fs').readFileSync(require('path').join(__dirname, '..', 'renderer', 'controllers.js'), 'utf8');
  /* BUILD 2053 RE-PIN (M4): the missing-bridge throw is a
   * failure exit, not a deliberate act — it is NOT preceded by
   * a session DELETE any more. */
  ok(/if \(!openExternal\) \{ throw new Error\('No sign-in view or browser bridge available/.test(ctrlSrcG51),
    'G5-1 (source): the missing-bridge throw is NOT preceded by a session DELETE (BUILD 2053 M4)');

  /* ---------- M2 variant: wrong-code retry, both stamp sub-cases ---------- */
  for (const mode of ['wrongcode-same', 'wrongcode-bump']) {
    resetCore(); resetMoz(); S.mode = mode;
    let promptCalls = 0;
    const rW = await raceTimeout(moz.mozillaSignInFlow({
      openExternal: async () => true,
      answerPrompt: async () => { promptCalls++; return 'code' + promptCalls; },
      intervalMs: 10, timeoutMs: 5000 }), 3000);
    ok(rW.settled && !rW.err && promptCalls === 2 && S.answers.length === 2,
      'M2v (' + mode + '): a wrong code earns exactly ONE re-prompt for the persisting step, then the flow completes',
      'prompts=' + promptCalls + ' answers=' + S.answers.length + ' err=' + (rW.err && rW.err.message));
  }

  /* ---------- M5+: the re-proof reads connect_failure / wake_error ---------- */
  resetCore(); resetMoz();
  EC.engineState.set('mozilla', 'Connected');
  S.statusConnectFailure = 'connect-gave-up: no route';
  let cfErr = null;
  try { await moz.setLocation('DE'); } catch (e) { cfErr = e; }
  ok(!!cfErr && /connect-gave-up/.test(cfErr.message) && EC.engineState.get('mozilla') === 'Failed',
    'M5+: a pick whose status carries connect_failure fails the re-proof (word Failed, core words surface)',
    (cfErr && cfErr.message) + ' word=' + EC.engineState.get('mozilla'));
  resetCore(); resetMoz();
  EC.engineState.set('mozilla', 'Connected');
  S.statusWakeError = 'wake boom';
  let weErr = null;
  try { await moz.setLocation('NL'); } catch (e) { weErr = e; }
  ok(!!weErr && /wake boom/.test(weErr.message) && EC.engineState.get('mozilla') === 'Failed',
    'M5+: a pick whose status carries proxy.wake_error fails the re-proof',
    (weErr && weErr.message) + ' word=' + EC.engineState.get('mozilla'));
  EC.engineState.set('mozilla', 'Idle');

  /* ---------- L5 (renderer side): sign-out clears the sign-in storage ---------- */
  resetCore(); resetMoz();
  const removed = await moz.signOut();
  ok(removed === 1 && S.storageClears === 1,
    'L5: Mozilla sign-out calls the bridge verb that clears the sign-in partition storage',
    'removed=' + removed + ' clears=' + S.storageClears);

  /* ---------- C8: stale comment corrected ---------- */
  ok(!/allows DELETE for this route only/.test(ctrlSrc),
    'C8: signInCancel\'s stale "this route only" comment is corrected');

  /* ================= Part B — emberDialog dismiss + app.js locks ================= */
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
      const factory = new Function('document',
        dlgSlice + '\nreturn { emberPrompt, dismissEmberDialog: (typeof dismissEmberDialog === "function") ? dismissEmberDialog : null };');
      dlg = factory(docStub);
    } catch (e) { ok(false, 'B/N3: app.js emberDialog evaluates under the DOM stub', String(e && e.message)); }
    if (dlg) {
      ok(typeof dlg.dismissEmberDialog === 'function',
        'N3: emberDialog exposes a programmatic dismiss (dismissEmberDialog)');
      if (typeof dlg.dismissEmberDialog === 'function') {
        /* BUILD 2048 (A-9, suite change flagged): the prompt is
         * opened WITH the sign-in kind marking — dismissEmberDialog
         * is now scoped to marked dialogs only (a generic prompt
         * surviving is locked in repair2048m, A-9). The N3
         * behaviour is preserved for the sign-in class. */
        const p = dlg.emberPrompt('Mozilla asks for a code:', '', undefined, undefined, { kind: 'signin' });
        dlg.dismissEmberDialog();
        const rD = await raceTimeout(p, 1000);
        ok(rD.settled && rD.val === null,
          'N3: dismissing an open sign-in prompt resolves it as a dismissal (null) — the prompt does not outlive its race',
          'settled=' + rD.settled + ' val=' + JSON.stringify(rD.val));
      }
    }
  }
  const renderFn = sliceOf(appSrc, 'function render()', 'function accountHTML');
  ok(/dismissEmberDialog\(\)/.test(renderFn),
    'N3: render() dismisses any open sign-in prompt dialog');
  const signInFn = sliceOf(appSrc, 'async function mozillaSignIn()', 'function paintMozillaSignInVerify()');
  ok(/dismissEmberDialog\(\)/.test(signInFn),
    'N3: the sign-in flow\'s settle dismisses any open prompt dialog');
  ok(/refreshMozillaVerifyDisabled\(\)/.test(signInFn),
    'L4: starting a view flow re-evaluates an already-painted paste-verify box\'s disabled state');
  const verifyFn = sliceOf(appSrc, 'function paintMozillaSignInVerify()', '/* The in-app Mozilla Locations panel');
  ok(/if \(mozillaSignInFlight && mozillaSignInUsesView\) return;/.test(verifyFn),
    'L4: the paste box\'s click guard reads the LIVE flight state, not the creation-time snapshot');

  /* ================= Part D — real main.js under an electron stub ================= */
  {
    const Module = require('module');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2048l-'));
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ dashboard: { listen: '127.0.0.1:10829' } }));
    const handlers = {};
    const fetchCalls = [];
    let probe29 = false; // whether anything answers at the recorded listen 10829
    const origFetch = global.fetch;
    global.fetch = (url, opts) => {
      fetchCalls.push([String(url), opts || {}]);
      if (String(url).includes(':10829') && !probe29) return Promise.reject(new Error('fetch failed (ECONNREFUSED)'));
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
      isDestroyed() { return this.closedFlag; }
      focus() { this.focusCalls++; }
      loadURL(u) { this.loadedUrl = u; return Promise.resolve(); }
      close() { this.closedFlag = true; if (this._h.closed) this._h.closed(); }
      getBounds() { return { x: 0, y: 0, width: 1000, height: 800 }; }
      setBounds() {} center() {} loadFile() {} isMaximized() { return false; }
      isVisible() { return true; } show() {} hide() {} minimize() {} maximize() {} unmaximize() {}
    }
    FakeBW.instances = [];
    class FakeTray { setToolTip() {} setContextMenu() {} }
    const clearedPartitions = [];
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
      session: { fromPartition: name => ({ webRequest: { onBeforeRequest() {} },
        clearStorageData: async () => { clearedPartitions.push(name); } }) },
      globalShortcut: { register: () => true, unregister() {}, unregisterAll() {} },
    };
    const origLoad = Module._load;
    Module._load = function (req, ...rest) { return req === 'electron' ? electronStub : origLoad.call(this, req, ...rest); };
    let mainLoaded = true;
    try { require(path.join(__dirname, '..', 'main.js')); } catch (e) { mainLoaded = false; ok(false, 'D: the real main.js loads under the electron stub', String(e && e.stack || e)); }
    finally { Module._load = origLoad; }
    if (mainLoaded) {
      ok(!!handlers['ember:mozillaSignInViewClose'] && !!handlers['ember:mozillaAdoptRecordedListen'] &&
         !!handlers['ember:mozillaCurrentBase'] && !!handlers['ember:mozillaClearSignInStorage'],
        'D: main.js registers the view-close / adopt / current-base / clear-storage bridge verbs');

      /* ----- C8: the httpLocal refusal names DELETE ----- */
      const putRes = await handlers['net:httpLocal'](null, { method: 'PUT', path: '/api/status' });
      ok(putRes.status === 0 && /DELETE/.test(putRes.error || ''),
        'C8: the net:httpLocal method refusal names DELETE (DELETE exists now)', JSON.stringify(putRes));

      /* ----- N1: invoke-twice supersedes, never null-as-cancel ----- */
      const viewHandler = handlers['ember:mozillaSignInView'];
      let s1 = false, v1 = '__unset__';
      const vp1 = viewHandler(null, AUTH_URL).then(v => { s1 = true; v1 = v; });
      await sleep(30);
      const w1 = FakeBW.instances[FakeBW.instances.length - 1];
      ok(!!w1 && w1.loadedUrl === AUTH_URL, 'N1: the first invoke opens the sign-in window', w1 && w1.loadedUrl);
      let s2 = false, v2 = '__unset__';
      const vp2 = viewHandler(null, AUTH_URL).then(v => { s2 = true; v2 = v; });
      await sleep(30);
      const w2 = FakeBW.instances[FakeBW.instances.length - 1];
      ok(s1 && !!v1 && v1.superseded === true,
        'N1: the superseded invoke resolves with the distinct {superseded} outcome — never null-as-cancel', JSON.stringify(v1));
      ok(!!w2 && w2 !== w1 && w2.loadedUrl === AUTH_URL && w1.closedFlag && !s2,
        'N1: the second invoke gets a FRESH live window (the old one is closed, the new flow is pending)',
        'instances=' + FakeBW.instances.length + ' s2=' + s2);
      /* ----- N1: the close verb settles the pending invoke as user-close ----- */
      if (typeof handlers['ember:mozillaSignInViewClose'] === 'function') {
        await handlers['ember:mozillaSignInViewClose']();
        await raceTimeout(vp2, 1000);
        ok(s2 && v2 === null && w2.closedFlag,
          'N1: ember:mozillaSignInViewClose closes the window and settles its pending invoke (null)',
          's2=' + s2 + ' v2=' + JSON.stringify(v2) + ' closed=' + w2.closedFlag);
      }

      /* ----- N2: the recorded READ has no side effect on main's base ----- */
      const rec = await handlers['ember:mozillaRecordedListen']();
      ok(rec === '127.0.0.1:10829', 'N2: the recorded read still returns config.json\'s listen verbatim', String(rec));
      fetchCalls.length = 0;
      await handlers['net:httpLocal'](null, { method: 'GET', path: '/api/status' });
      ok(fetchCalls.length === 1 && fetchCalls[0][0] === 'http://127.0.0.1:10820/api/status',
        'N2: after the recorded read, main\'s base is UNCHANGED (delete-the-side-effect)', JSON.stringify(fetchCalls.map(c => c[0])));

      /* ----- N2: a failed adopt probe leaves main's base unchanged ----- */
      probe29 = false;
      const adoptFail = typeof handlers['ember:mozillaAdoptRecordedListen'] === 'function'
        ? await handlers['ember:mozillaAdoptRecordedListen']() : null;
      ok(!!adoptFail && adoptFail.ok === false,
        'N2: the adopt verb reports failure when the recorded listen does not answer', JSON.stringify(adoptFail));
      fetchCalls.length = 0;
      await handlers['net:httpLocal'](null, { method: 'GET', path: '/api/status' });
      ok(fetchCalls.length === 1 && fetchCalls[0][0] === 'http://127.0.0.1:10820/api/status',
        'N2: a failed adoption leaves main\'s base unchanged', JSON.stringify(fetchCalls.map(c => c[0])));
      const baseNow = typeof handlers['ember:mozillaCurrentBase'] === 'function'
        ? await handlers['ember:mozillaCurrentBase']() : '__missing__';
      ok(baseNow === 'http://127.0.0.1:10820', 'M3: the current-base getter reports main\'s actual base', String(baseNow));

      /* ----- N2: a successful adopt probe re-aims main's base ----- */
      probe29 = true;
      const adoptOk = typeof handlers['ember:mozillaAdoptRecordedListen'] === 'function'
        ? await handlers['ember:mozillaAdoptRecordedListen']() : null;
      ok(!!adoptOk && adoptOk.ok === true && adoptOk.base === 'http://127.0.0.1:10829',
        'N2: a successful adoption returns the base it settled on', JSON.stringify(adoptOk));
      fetchCalls.length = 0;
      await handlers['net:httpLocal'](null, { method: 'GET', path: '/api/status' });
      ok(fetchCalls.length === 1 && fetchCalls[0][0] === 'http://127.0.0.1:10829/api/status',
        'N2: after adoption, net:httpLocal actually reaches the recorded listen', JSON.stringify(fetchCalls.map(c => c[0])));

      /* ----- L5: sign-out storage clear targets the sign-in partition ----- */
      if (typeof handlers['ember:mozillaClearSignInStorage'] === 'function') {
        const clr = await handlers['ember:mozillaClearSignInStorage']();
        ok(clr === true && clearedPartitions.includes('ember-mozilla-signin'),
          'L5: the clear-storage verb clears the ember-mozilla-signin partition', JSON.stringify(clearedPartitions));
      }
    }
    global.fetch = origFetch;
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
