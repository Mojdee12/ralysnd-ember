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
  global.window = {
    __appRoot: 'C:\\fixture',
    __emberSettings: {},
    ember: {
      call: async (method, params) => {
        calls.push({ method, params });
        if (method === 'proc.state') return procStateFn(params);
        if (method === 'tun.state') return { state: 'up' };
        return {};
      },
      /* Plain proof fetch: Mozilla start() proves traffic through
       * the core proxy via speedTest (the old URL-aware shapes
       * were the aether D6 probe's, deleted with EmberWarp). */
      fetchText: async () => ({ ok: true, text: 'x' }),
      tcpPing: async () => ({ ok: true }),
      speedTest: async () => ({ ok: true, bytes: 1000, ms: 5 }),
      onEvent: () => {},
      meta: async () => ({ version: 'stub', userData: 'C:\\fixture\\ud' }),
      store: { get: async () => null, set: async () => {} },
      prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\fixture\\ud' }),
    },
  };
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

  // ---- 4. MozillaController.start spawns -app -data-dir ----
  calls.length = 0;
  const moz = EC.controllers.mozilla;
  moz.running = false; moz.tunRaised = false;
  await moz.start([], null, { proxyMode: true });
  const mozStart = calls.find(c => c.method === 'proc.start' && c.params.name === 'mozilla');
  ok(mozStart && JSON.stringify(mozStart.params.args) ===
     JSON.stringify(['-app', '-data-dir', 'C:\\fixture\\ud']),
    'mozilla: spawned with -app -data-dir <userData>, never bare');
  await moz.stop();

  // ---- 6. FIX ROUND 1 (M2): sessionLink rides a 403, then succeeds ----
  let linkCalls = 0;
  global.window.ember.httpLocal = async () => {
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
  global.window.ember.httpLocal = async () => {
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
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
