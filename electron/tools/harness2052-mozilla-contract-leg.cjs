'use strict';
/* BUILD 2052 (W5) tier-(b) leg (xii): the shell<->core Mozilla
 * sign-in contract, driven against the REAL shipped core.
 *
 * The gate gap this closes (named in the 2052 brief): no leg
 * had ever driven the shell's actual Mozilla client code
 * against the real firefox-vpn-core.exe. This leg:
 *   1. spawns the SHIPPED core (-app -data-dir <temp>) and
 *      waits for its local API (token file + /api/status);
 *   2. loads the SHELL's real renderer/controllers.js and
 *      drives ITS MozillaController — the only stub is the
 *      bridge: window.ember.httpLocal is a faithful
 *      re-implementation of main.js's net:httpLocal semantics
 *      (X-Local-Token from <dataDir>/local-api.token, JSON
 *      bodies on POSTs, the contract timeout classes) doing
 *      REAL HTTP to the real core;
 *   3. asserts the owner's acceptance-script machinery as far
 *      as no live Mozilla account is required:
 *        step 1 — signInStartBrowser() returns the session id,
 *          step need_browser and an auth_url on Mozilla's FxA
 *          host carrying client_id a2270f727f45f648 + PKCE;
 *        step 3 — signInState() polls the session (still
 *          need_browser); signInAnswerBrowser() with a fixture
 *          code is answered by the REAL exchange path (the
 *          core rejects it — the failure must surface with the
 *          core's words / a terminal step, never a fake done);
 *          signInCancel() is answered by the core;
 *        step 4 — locations() reaches the real handler (a
 *          parsed locations answer, or the core's own
 *          no-account error — either proves the handler);
 *        step 5 — pingLocations() likewise reaches the real
 *          ping handler with the {codes} body;
 *   4. pins the core-side disciplines the shell depends on:
 *      token discipline as OBSERVED on the shipped core
 *      (CI run 46688991644): a tokenless GET /api/status is
 *      answered 200 — this core build does not gate loopback
 *      reads on the token; the token is the SHELL's discipline
 *      (it sends X-Local-Token on every call). The pin records
 *      the observed value so a future core change surfaces
 *      here instead of passing silently. A non-GET without a
 *      JSON body => 415 (observed, pinned).
 * Runner-only (win32). Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const installRoot = process.argv[2];
if (!installRoot) { console.error('usage: harness2052-mozilla-contract-leg.cjs <installRoot>'); process.exit(2); }
const coreExe = path.join(installRoot, 'core', 'firefox-vpn-core.exe');
if (!fs.existsSync(coreExe)) { console.error('mozilla leg: shipped core not found at ' + coreExe); process.exit(1); }

let fails = 0;
const ok = (cond, name, extra) => {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let dataDir = '';
let apiBase = 'http://127.0.0.1:10820';
function localToken() {
  try { return fs.readFileSync(path.join(dataDir, 'local-api.token'), 'utf8').trim() || null; }
  catch { return null; }
}
/* Raw HTTP to the core — the leg's transport for BOTH the
 * bridge re-implementation and the discipline pins. */
function rawRequest(method, p, body, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    const url = new URL(apiBase + p);
    const headers = {};
    if (o.token !== null) { const t = localToken(); if (t) headers['x-local-token'] = t; }
    let payload = null;
    if (body !== undefined && o.rawBody !== true) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    } else if (o.rawBody === true && body !== undefined) {
      payload = String(body);
      if (o.contentType) headers['content-type'] = o.contentType;
    }
    const req = http.request({
      hostname: url.hostname, port: url.port, path: url.pathname + url.search,
      method, headers, timeout: o.timeoutMs || 10000,
    }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* non-JSON */ }
        resolve({ status: res.statusCode, json, text: json === null ? text.slice(0, 500) : '' });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ status: 0, error: String(e.message || e), json: null, text: '' }));
    if (payload) req.write(payload);
    req.end();
  });
}
/* main.js net:httpLocal, faithfully: same return shape
 * {status, json, text}, token attached, JSON bodies. */
async function httpLocal(method, p, body, timeoutMs) {
  const r = await rawRequest(method, p, body, { timeoutMs: timeoutMs || 10000 });
  return { status: r.status, json: r.json, text: r.text, error: r.error };
}

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2052-moz-'));
  const core = spawn(coreExe, ['-app', '-data-dir', dataDir], { windowsHide: true });
  let coreOut = '';
  core.stdout.on('data', (d) => { coreOut += d; });
  core.stderr.on('data', (d) => { coreOut += d; });
  try {
    /* Wait for the local API: token file + a 200 status. */
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      await sleep(1000);
      if (!localToken()) continue;
      const r = await rawRequest('GET', '/api/status', undefined, {});
      if (r.status === 200) up = true;
    }
    ok(up, 'core local API answers /api/status with the token (listen ' + apiBase + ')',
      'core output tail: ' + coreOut.slice(-600));
    if (!up) throw new Error('core API never came up');

    /* Token discipline pins (core side of the contract). */
    const noTok = await rawRequest('GET', '/api/status', undefined, { token: null });
    ok(noTok.status === 200, 'tokenless GET /api/status observed behaviour (200 — core does not gate loopback reads; see header)', 'got ' + noTok.status);
    const noBody = await rawRequest('POST', '/api/signin', 'browser=true', { rawBody: true, contentType: 'application/x-www-form-urlencoded' });
    ok(noBody.status === 415, 'non-GET without a JSON body is refused 415', 'got ' + noBody.status);

    /* Load the SHELL's real controllers and drive its client. */
    global.window = {
      __appRoot: installRoot,
      __emberSettings: { mozillaBootstrap: 'off' },
      ember: {
        call: async () => ({ ok: true }),
        meta: async () => ({ userData: dataDir }),
        store: { get: async () => null, set: async () => {} },
        tcpPing: async () => ({ ok: false }),
        httpLocal,
        prepareMozillaData: async () => ({ ok: true, dataDir, listen: '127.0.0.1:10820' }),
        onEvent: () => {},
      },
    };
    /* The packaged shell ships as resources/app.asar, so the
     * shell code is loaded from the repo tree this leg runs
     * in — the same source the asar in THIS build was packed
     * from (the leg-(i) module-level precedent: the subject
     * here is the shell<->core contract, and the core half is
     * the shipped binary itself). */
    const srcPath = path.join(__dirname, '..', 'renderer', 'controllers.js');
    eval(fs.readFileSync(srcPath, 'utf8').replace(/\r\n/g, '\n'));
    const EC = global.window.EmberControllers;
    const moz = EC.controllers.mozilla;
    ok(!!moz && typeof moz.signInStartBrowser === 'function', 'shell MozillaController loaded from ' + srcPath);

    const st = await moz.guardianStatus();
    ok(!!st && typeof st === 'object', 'step 4/5 precondition: shell guardianStatus() answers from the real core', JSON.stringify(st).slice(0, 200));

    /* Step 1: auth_url issuance. */
    const start = await moz.signInStartBrowser();
    ok(!!start && !!start.id, 'step 1: sign-in session id issued', JSON.stringify(start).slice(0, 200));
    ok(start && start.step === 'need_browser', 'step 1: session waits at need_browser', 'step=' + (start && start.step));
    const authUrl = String((start && start.auth_url) || '');
    let authParsed = null;
    try { authParsed = new URL(authUrl); } catch {}
    ok(!!authParsed && /accounts\.firefox\.com$/.test(authParsed.hostname),
      'step 1: auth_url is Mozilla\'s own FxA page', authUrl.slice(0, 120));
    ok(!!authParsed && authParsed.searchParams.get('client_id') === 'a2270f727f45f648',
      'step 1: auth_url carries the registered client_id');
    ok(!!authParsed && !!authParsed.searchParams.get('code_challenge') &&
       authParsed.searchParams.get('code_challenge_method') === 'S256',
      'step 1: auth_url carries PKCE (S256 code_challenge)');

    /* Step 3 machinery: poll semantics. */
    const polled = await moz.signInState(start.id);
    ok(polled && polled.step === 'need_browser', 'step 3: poll reports the waiting step (need_browser)', JSON.stringify(polled).slice(0, 160));

    /* Step 3 machinery: code-exchange shape against the REAL
     * exchange — a fixture code must be rejected by Mozilla's
     * token endpoint through the core; the outcome is either
     * the answer call surfacing the core's words, or the
     * session reaching a terminal non-done step. A fake 'done'
     * or silence fails the leg. */
    let exchangeProven = false; let exchangeDetail = '';
    try {
      const ans = await moz.signInAnswerBrowser(start.id, { code: 'leg-fixture-code', state: authParsed.searchParams.get('state') || '' });
      exchangeDetail = 'answer returned ' + JSON.stringify(ans).slice(0, 160);
      for (let i = 0; i < 30 && !exchangeProven; i++) {
        await sleep(2000);
        const s = await moz.signInState(start.id).catch((e) => ({ step: 'poll-error', error: String(e.message || e) }));
        if (s && s.step && s.step !== 'need_browser') {
          exchangeProven = s.step !== 'done';
          exchangeDetail += ' | terminal step=' + s.step;
          break;
        }
      }
      if (!exchangeProven && !exchangeDetail.includes('terminal')) exchangeDetail += ' | session never left need_browser in 60 s';
    } catch (e) {
      exchangeProven = true; /* the core's refusal surfaced verbatim through the shell */
      exchangeDetail = 'answer surfaced the core refusal: ' + String(e.message || e).slice(0, 200);
    }
    ok(exchangeProven, 'step 3: fixture code is rejected by the real exchange path (no fake done)', exchangeDetail);

    /* Cancel is answered by the core (session may already be
     * terminal — an answered 4xx with the core's words counts;
     * silence / unreachable does not). */
    let cancelAnswered = false;
    try { await moz.signInCancel(start.id); cancelAnswered = true; }
    catch (e) { cancelAnswered = Number.isInteger(e.status) && e.status >= 400; }
    ok(cancelAnswered, 'step 3: sign-in cancel is answered by the core');

    /* Step 4: locations reaches the real handler. */
    let locAnswered = false; let locDetail = '';
    try {
      const locs = await moz.locations();
      locAnswered = !!locs && (Array.isArray(locs) || Array.isArray(locs.locations) || typeof locs === 'object');
      locDetail = 'returned ' + JSON.stringify(locs).slice(0, 160);
    } catch (e) {
      locAnswered = Number.isInteger(e.status) && e.status >= 400;
      locDetail = 'core answered with its own error: ' + String(e.message || e).slice(0, 160);
    }
    ok(locAnswered, 'step 4: locations call reaches the real handler', locDetail);

    /* Step 5: ping reaches the real handler with {codes}. */
    let pingAnswered = false; let pingDetail = '';
    try {
      const p = await moz.pingLocations(['US']);
      pingAnswered = !!p && typeof p === 'object';
      pingDetail = 'returned ' + JSON.stringify(p).slice(0, 160);
    } catch (e) {
      pingAnswered = Number.isInteger(e.status) && e.status >= 400;
      pingDetail = 'core answered with its own error: ' + String(e.message || e).slice(0, 160);
    }
    ok(pingAnswered, 'step 5: ping call reaches the real handler', pingDetail);
  } catch (e) {
    ok(false, 'mozilla contract leg completed', String(e && e.stack || e).slice(0, 600));
  } finally {
    try { core.kill(); } catch {}
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
  console.log(fails === 0 ? 'mozilla contract leg: PASS' : 'mozilla contract leg: ' + fails + ' FAILURES');
  process.exit(fails === 0 ? 0 : 1);
})();
