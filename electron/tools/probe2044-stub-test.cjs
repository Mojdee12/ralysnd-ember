'use strict';
/* probe2044 stub test (BUILD 2044 regression lock): node, no
 * framework. Loads the REAL renderer/controllers.js under a
 * window stub (the capture-mode-stub-test.cjs shape) and locks:
 *
 *  1. waitProcRunning dwell: a child that reports running for
 *     300 ms and then exits (code 2) — the bare-ConsoleClient
 *     shape — is rejected AT the proc step with its exit code;
 *     a child that stays running is accepted only after the
 *     >= 1.5 s dwell.
 *  2. [RETIRED with the 2059 engine cut: buildPsiphonConfig —
 *     PsiphonEngine is deleted.]
 *  3. [RETIRED with the 2059 engine cut: PsiphonEngine.start —
 *     Psiphon is deleted.]
 *  4. MozillaController.start: prepares the data dir and spawns
 *     ['-app', '-data-dir', dir] — never bare.
 *  5. [RETIRED with the 2059 engine cut: the WarpEngine aether
 *     pick — EmberWarp/aether is deleted.]
 *  6. FIX ROUND 1 (M2): MozillaController.sessionLink rides a
 *     403 from /api/session/link (stale local token, cold start)
 *     and completes when the retry succeeds; a non-retryable
 *     error still throws on the first attempt.
 *  7. [RETIRED with the 2059 engine cut: the aetherRegistered
 *     flag / identity ladder — aether is deleted.]
 *  8. FIX ROUND 1 (H3): showEmergencyAlternatives (extracted from
 *     the real app.js) — an unrelated dialog open -> exactly one
 *     notice, the sticky bar (showSvcError), no dialog appended;
 *     no dialog open -> the alternatives dialog (own marker) and
 *     no bar; alternatives already open -> nothing new.
 *
 * Run: node electron/tools/probe2044-stub-test.cjs
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');

let fails = 0, count = 0;
const ok = (cond, name) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name);
  if (!cond) fails++;
};

(async () => {
  const calls = [];
  let procStateFn = () => ({ running: true });
  /* BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
   * renderer reaches the host only through fetch() to the real
   * HTTP API server. The suite drives that server (shared
   * http-stub-host.cjs): hostCall receives exactly the
   * (method, params) the old window.ember.call stub saw, and
   * the dashboard leg is a mutable canned function so the
   * sessionLink legs below can re-point it mid-test. */
  global.window = {
    __appRoot: 'C:\\fixture',
    __emberSettings: {},
  };
  /* The dashboard leg starts UNANSWERED: in the old suite
   * window.ember.httpLocal was simply absent until §6, so a
   * running proc.state could never be adopted (guardianStatus
   * threw) and start() took the prepare+spawn path. The HTTP
   * equivalent is a throwing dashboard dep — the adopt probe
   * fails, the spawn path runs, and the traffic proof returns
   * at once on its fetch leg (fetchOk with no status). §6
   * re-points this function to the 403/200 sequence. */
  /* BUILD 2060: the new connect flow reads status BEFORE the
   * donor-'off' early return (prepareIfNeeded), confirms setOn
   * via status, and refreshes accounts — so the dashboard must
   * ANSWER those three. The status carries a LIVE session
   * (upstream + accepting pass): the traffic proof returns on
   * its first iteration only when the status names an upstream
   * (a status that answers WITHOUT one makes the proof wait
   * the full 45 s and lose the inner controller's 45 s race —
   * the old flow's instant return needed a THROWING dashboard,
   * which prepareIfNeeded no longer tolerates). */
  let httpLocalFn = async (opts) => {
    const p = (opts && opts.path) || '';
    if (p === '/api/status') return { status: 200, json: {
      accounts: { total: 1 }, active_account: { id: 'a1' },
      pass_expires_at: Math.floor(Date.now() / 1000) + 3600,
      proxy: { upstream: 'muc139.phi.network.mozilla.com' },
      pass: { accepting: true, reason: '', last_error: '' },
      traffic: { up: 500, down: 1000, direct_up: 0, direct_down: 0 },
    }, text: '' };
    if (p === '/api/power') return { status: 200, json: {}, text: '' };
    if (p === '/api/accounts') return { status: 200, json: { accounts: [] }, text: '' };
    throw new Error('Mozilla core dashboard unreachable (the core may not be running).');
  };
  const host = await startStubHost({
    hostCall: async (method, params) => {
      calls.push({ method, params });
      if (method === 'proc.state') return procStateFn(params);
      if (method === 'tun.state') return { state: 'up' };
      return {};
    },
    mozillaDashboard: (opts) => httpLocalFn(opts),
    meta: async () => ({ version: 'stub', userData: 'C:\\fixture\\ud' }),
  });
/* BUILD 2060: the adapter needs window.MozillaArmanController —
 * load the arman module first (the sandboxed load the contract
 * suite uses), before controllers.js is eval'd. */
{ const armanMod = { exports: {} };
  new Function('module', 'exports', 'window', fs.readFileSync(path.join(rendererDir, 'mozilla-arman-controller.js'), 'utf8'))(armanMod, armanMod.exports, global.window);
  global.window.MozillaArmanController = armanMod.exports.MozillaArmanController; }
  eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
  const EC = global.window.EmberControllers;
  ok(!!EC && typeof EC.waitProcRunning === 'function',
    'controllers load under the stub; waitProcRunning exported');

  // ---- 1a. dwell: fast-dying child fails at the proc step ----
  const t0 = Date.now();
  procStateFn = () => (Date.now() - t0 > 300 ? { running: false, exitCode: 2 } : { running: true });
  let raceErr = null;
  try { await EC.waitProcRunning('xray', 8000); } catch (e) { raceErr = e; }
  ok(!!raceErr && /exited during start \(code 2\)/.test(raceErr.message),
    'dwell: child dying at 300 ms rejects with "exited during start (code 2)"' +
    (raceErr ? '' : ' (no error thrown)'));

  // ---- 1b. dwell: sustained running accepted only after it ----
  procStateFn = () => ({ running: true });
  const t1 = Date.now();
  await EC.waitProcRunning('xray', 8000);
  ok(Date.now() - t1 >= 1500, 'dwell: sustained running accepted after >= 1500 ms (took ' + (Date.now() - t1) + ' ms)');

  // ---- 4. BUILD 2060: MozillaController.start goes through ensure-core ----
  /* The spawn shape moved to the driver (MozillaCoreProcess._start:
   * ['-app', '-data-dir', <dataDir>] + a stdin pipe — locked
   * statically in repair2048b). The renderer never spawns: the
   * start POSTs /api/mozilla/ensure-core, the inner controller
   * connects, and Connected is earned on the traffic proof
   * (fetch leg via the stubbed speed-test, no status needed). */
  calls.length = 0;
  const moz = EC.controllers.mozilla;
  moz.running = false; moz.tunRaised = false;
  await moz.start([], null, { proxyMode: true });
  /* The ensure-core POST travels the typed route, not hostCall —
   * it is recorded in the stub host's own calls, not `calls`. */
  const mozEnsure = host.calls.find(c => c.method === 'POST' && c.path === '/api/mozilla/ensure-core');
  const mozStart = calls.find(c => c.method === 'proc.start' && c.params.name === 'mozilla');
  ok(!!mozEnsure && !mozStart && moz.running === true && EC.engineState.get('mozilla') === 'Connected',
    'mozilla: start goes through ensure-core (no proc.start), earns Connected');
  await moz.stop();

  // ---- 6. FIX ROUND 1 (M2): sessionLink rides a 403, then succeeds ----
  let linkCalls = 0;
  httpLocalFn = async () => {
    linkCalls++;
    if (linkCalls === 1) {
      return { status: 403, json: { error: 'only the app on this device can make a sign-in link' }, text: '' };
    }
    return { status: 200, json: { path: '/app/login/abc123' }, text: '' };
  };
  const link = await moz.sessionLink();
  ok(link === 'http://127.0.0.1:10820/app/login/abc123' && linkCalls === 2,
    'mozilla sessionLink: 403 (stale token) retried within the window, sign-in completes');
  linkCalls = 0;
  httpLocalFn = async () => {
    linkCalls++;
    return { status: 500, json: { error: 'boom' }, text: '' };
  };
  let linkErr = null;
  try { await moz.sessionLink(); } catch (e) { linkErr = e; }
  ok(!!linkErr && linkCalls === 1,
    'mozilla sessionLink: a non-retryable dashboard error still throws on the first attempt');

  // ---- 8. FIX ROUND 1 (H3): exactly one notice in every path ----
  const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
  const h3Start = appSrc.indexOf('function showEmergencyAlternatives');
  let h3Depth = 0, h3End = -1;
  for (let i = appSrc.indexOf('{', h3Start); i < appSrc.length; i++) {
    if (appSrc[i] === '{') h3Depth++;
    else if (appSrc[i] === '}') { h3Depth--; if (h3Depth === 0) { h3End = i + 1; break; } }
  }
  ok(h3Start >= 0 && h3End > h3Start, 'h3: showEmergencyAlternatives extracted from the real app.js');
  const h3 = { appended: [], svcErrors: [] };
  const fakeEl = () => ({ className: '', id: '', textContent: '', children: [], onclick: null,
    appendChild(c) { this.children.push(c); }, addEventListener() {}, remove() {} });
  let unrelatedOpen = false, altOpen = false;
  const fakeDocument = {
    querySelector: sel => {
      if (sel === '#ember-alt-dialog') return altOpen ? fakeEl() : null;
      if (sel === '.ember-dialog-wrap') return (unrelatedOpen || altOpen) ? fakeEl() : null;
      return null;
    },
    createElement: () => fakeEl(),
    body: { appendChild(el) { h3.appended.push(el); } },
  };
  const showAlt = new Function('document', 'ENGINE_LABEL', 'store', 'showSvcError',
    appSrc.slice(h3Start, h3End) + '; return showEmergencyAlternatives;')(
    fakeDocument, { lantern: 'Lantern' }, { profiles: [] },
    e => h3.svcErrors.push(String((e && e.message) || e)));
  unrelatedOpen = true; altOpen = false;
  showAlt('lantern', new Error('connect boom'));
  ok(h3.svcErrors.length === 1 && h3.appended.length === 0,
    'h3: unrelated dialog open -> exactly one notice, the sticky bar (no dialog, no silence)');
  unrelatedOpen = false; altOpen = false;
  showAlt('lantern', new Error('connect boom'));
  ok(h3.appended.length === 1 && h3.appended[0].id === 'ember-alt-dialog' && h3.svcErrors.length === 1,
    'h3: no dialog open -> the alternatives dialog (own #ember-alt-dialog marker), no bar');
  altOpen = true;
  showAlt('lantern', new Error('connect boom again'));
  ok(h3.appended.length === 1 && h3.svcErrors.length === 1,
    'h3: alternatives dialog already open -> nothing stacked, nothing duplicated');

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  await host.stop();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
