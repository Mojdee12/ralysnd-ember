'use strict';
/* BUILD 2054 tier-(b) leg (xvi): the Mozilla acceptance flow
 * against the REAL shipped core + the REAL TUN machinery.
 *
 * Part A (real core, fabricated account — the CI-provable
 * surface). The leg seeds the (xiv)-style fabricated store
 * before booting the core: startEngine REFUSES to run with
 * no account (engine.go errNoAccounts — "Add an account in
 * the dashboard to start the proxy"), so a sessionless core
 * never serves the proof fields at all. The fabricated
 * credentials are fixtures, not a login: no Guardian session
 * can result, which is exactly what A3 relies on.
 *   A1 GET /api/status on the shipped firefox-vpn-core.exe
 *      carries the F2 proof fields (traffic up/down +
 *      direct_*, pass.accepting, proxy.upstream) — the shell's
 *      traffic proof reads the REAL StatusView shape, not a
 *      stub's idea of it.
 *   A2 the shell's real MozillaController.pingLocations(['DE'])
 *      reaches the real ping handler: the recorded exchange is
 *      POST /api/locations/ping with {codes:['DE']}, answered
 *      by the handler itself (never 404/415/transport) — with
 *      no account the core's own refusal is the proof.
 *   A3 the shell's real mozillaTrafficProof driven against the
 *      real core's /api/status + a real fetch through the real
 *      core proxy (127.0.0.1:10810) must FAIL honestly (the
 *      fabricated account yields no Guardian session ⇒ no
 *      proof) — a resolve here would be
 *      Connected-without-a-session, the 2053 defect class.
 *      (The positive verdict needs a live Guardian pass and is
 *      provable only on the owner's PC — UNTESTED here by
 *      design; the positive path is locked at tier-a against
 *      the stub core.)
 *
 * Part B (F3, real TUN + real FirefoxVPNTun service):
 *   the REAL host TunManager starts a mozilla bridge session
 *   with appExeName = this process's own exe (node.exe). With
 *   the exemption live, a TCP connect from THIS process to a
 *   public anycast address goes DIRECT (connects). A second
 *   session WITHOUT the exemption captures the same connect
 *   into the sessionless core proxy, where it must NOT
 *   complete. The pair is the routing-path proof for the
 *   sign-in view bypass (the view itself is an Electron
 *   surface; its live load is UNTESTED off the owner's PC).
 *   An HTTPS fetch of the real FxA host during the exempt
 *   session is logged as an observation, not gated (runner
 *   egress to Mozilla is not part of the contract).
 * Runner-only (win32, elevated, post-install). Exit 0 = proof. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const net = require('net');
const { spawn } = require('child_process');

const installRoot = process.argv[2];
if (!installRoot) { console.error('usage: harness2054-mozilla-leg.cjs <installRoot>'); process.exit(2); }
const coreExe = path.join(installRoot, 'core', 'firefox-vpn-core.exe');
if (!fs.existsSync(coreExe)) { console.error('2054 leg: shipped core not found at ' + coreExe); process.exit(1); }

let fails = 0;
const ok = (cond, name, extra) => {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* TunManager.state() is SYNCHRONOUS (returns the current state
 * object); start()/stop() are async. (First CI run 47015483761
 * died on tm.state(...).catch — a leg bug, not a product bug.) */
const tunStateOf = (m) => { try { return m.state(); } catch { return null; } };

let dataDir = '';
const apiBase = 'http://127.0.0.1:10820';
function localToken() {
  try { return fs.readFileSync(path.join(dataDir, 'local-api.token'), 'utf8').trim() || null; }
  catch { return null; }
}
function rawRequest(method, p, body, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    const url = new URL(apiBase + p);
    const headers = {};
    const t = o.omitToken ? null : localToken(); if (t) headers['x-local-token'] = t;
    let payload = null;
    if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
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
const exchanges = [];
async function httpLocal(method, p, body, timeoutMs) {
  const sendBody = body === undefined && String(method).toUpperCase() !== 'GET' ? {} : body;
  const r = await rawRequest(method, p, sendBody, { timeoutMs: timeoutMs || 10000 });
  exchanges.push({ method: String(method).toUpperCase(), path: p, body: sendBody, status: r.status });
  return { status: r.status, json: r.json, text: r.text, error: r.error };
}
/* A real fetch THROUGH the core's proxy listener (absolute-form
 * HTTP, the listener's HTTP face): resolves only on a carried
 * 200 response. */
function fetchThroughCoreProxy() {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: 10810, method: 'GET',
      path: 'http://speed.cloudflare.com/__down?bytes=1000', timeout: 8000,
    }, (res) => {
      let n = 0;
      res.on('data', (d) => { n += d.length; });
      res.on('end', () => (res.statusCode === 200 && n > 0)
        ? resolve({ ok: true, bytes: n })
        : reject(new Error('proxy answered HTTP ' + res.statusCode)));
    });
    req.on('timeout', () => { req.destroy(new Error('proxy fetch timed out')); });
    req.on('error', (e) => reject(e));
    req.end();
  });
}
function tcpConnect(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    let done = false;
    const fin = (v) => { if (!done) { done = true; try { s.destroy(); } catch {} resolve(v); } };
    s.setTimeout(timeoutMs, () => fin(false));
    s.on('connect', () => fin(true));
    s.on('error', () => fin(false));
  });
}

/* The fabricated minimal account store, in the core's own
 * shapes — the same fabrication leg (xiv) proved the shipped
 * core accepts (account.json status 'ready' is usable per
 * accounts.Manager.usableLocked, so startEngine's Candidate
 * check passes and the engine starts). */
function writeSeedStore(dir) {
  const id = 'a1b2c3d4e5f6';
  const accDir = path.join(dir, 'accounts', id);
  fs.mkdirSync(accDir, { recursive: true });
  fs.writeFileSync(path.join(accDir, 'account.json'), JSON.stringify({
    id, email: 'leg-seed@example.com', added_at: '2026-11-15T10:00:00Z', status: 'ready',
  }, null, 2) + '\n');
  fs.writeFileSync(path.join(accDir, 'credentials.json'), JSON.stringify({
    access_token: 'leg-fixture-access-token',
    refresh_token: 'leg-fixture-refresh-token',
    scope: 'https://identity.mozilla.com/apps/vpn',
    obtained_at: '2026-11-15T10:00:00Z',
    expires_in: 86400,
    }, null, 2) + '\n');
}

(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2054-moz-'));
  writeSeedStore(dataDir);
  let core = spawn(coreExe, ['-app', '-data-dir', dataDir], { windowsHide: true });
  let coreOut = '';
  core.stdout.on('data', (d) => { coreOut += d; });
  core.stderr.on('data', (d) => { coreOut += d; });
  const { createCorePaths } = require(path.join(__dirname, '..', 'host', 'core-paths.js'));
  const { ProcManager } = require(path.join(__dirname, '..', 'host', 'proc-manager.js'));
  const { TunManager } = require(path.join(__dirname, '..', 'host', 'tun-manager.js'));
  const hostLog = { log: (l) => console.log('  [host] ' + l) };
  let tm = null, tm2 = null;
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      await sleep(1000);
      if (!localToken()) continue;
      const r = await rawRequest('GET', '/api/status', undefined, {});
      if (r.status === 200) up = true;
    }
    ok(up, 'A0: shipped core local API up', 'core tail: ' + coreOut.slice(-400));
    if (!up) throw new Error('core API never came up');

    /* ---- A1: the real StatusView carries the proof fields ---- */
    /* The traffic/pass/proxy fields are engine-gated omitempty
     * pointers (dashboard_api.go StatusView): they exist only
     * while the proxy engine runs. A fresh core is OFF until
     * powered (daemon.go superviseEngine/isOff), and the engine
     * itself refuses to start with no account (errNoAccounts —
     * hence the seeded store above). Power it on the dashboard
     * way — POST /api/power WITHOUT the local token takes the
     * SetOn path ("on for good", handlePower) — then poll until
     * the engine is up and the fields are served. (CI runs
     * 47015483761 + 47019922586 failed A1 on the two halves of
     * this: first a still-off core, then a coreless account.) */
    const pw = await rawRequest('POST', '/api/power', { on: true }, { omitToken: true });
    ok(pw.status === 200, 'A1: POST /api/power (dashboard SetOn path) accepted', 'status=' + pw.status);
    let j = {};
    for (let i = 0; i < 30; i++) {
      const st = await rawRequest('GET', '/api/status', undefined, {});
      j = st.json || {};
      if (j.traffic && j.proxy) break;
      await sleep(1000);
    }
    ok(!!j.traffic && typeof j.traffic.up === 'number' && typeof j.traffic.down === 'number' &&
       typeof j.traffic.direct_up === 'number' && typeof j.traffic.direct_down === 'number',
      'A1: real /api/status traffic carries up/down + direct_up/direct_down (the routed-byte counters)',
      JSON.stringify(j.traffic || null));
    ok(!!j.proxy && 'upstream' in j.proxy,
      'A1: real /api/status proxy carries upstream (the session evidence)',
      'proxy=' + JSON.stringify(j.proxy || null).slice(0, 160));
    /* pass is served only once a controller exists, and a
     * controller is installed only by a SUCCESSFUL establish
     * (engine.go runController) — a fabricated account can
     * never establish, so on this core pass stays absent BY
     * DESIGN and the failure evidence must instead be NAMED
     * on proxy.wake_error after a wake attempt (sleep.go wake
     * records idle.wakeErr; dashboard_api.go serves it). Drive
     * real wakes — a fetch through the real proxy listener AND
     * the ping handler (the documented wake path, ping.go) —
     * without awaiting them, then poll for the naming. The
     * poll must outlast a slow pass fetch: AcquirePass runs
     * under PassRenewTimeout = 2 min (renewal.go), so 45 s was
     * too short (CI runs 47028284626 + 47037123754). */
    const stimuli = [];
    stimuli.push(fetchThroughCoreProxy().then(() => 'fetch resolved').catch((e) => 'fetch: ' + (e && e.message)));
    stimuli.push(rawRequest('POST', '/api/locations/ping', { codes: ['DE'] }, { timeoutMs: 170000 })
      .then((r) => 'ping HTTP ' + r.status).catch((e) => 'ping: ' + (e && e.message)));
    /* The naming may land on ANY of the core's verdict fields.
     * Run 47041139348 showed the real sequence end-to-end: the
     * wake's pass fetch used the fabricated refresh token
     * against the real FxA, the account was marked
     * reauth_required, the supervisor stopped the engine
     * (wake's ErrNoUsableAccount path) — and the status then
     * named it in state: code "no_usable_account", message
     * "No usable account: 1 reauth_required". The fetch itself
     * was answered HTTP 502 by the proxy. So accept the first
     * of: pass.accepting, proxy.wake_error, connect_failure,
     * or a state code/message naming the failure. */
    let named = null, lastPayload = null;
    for (let i = 0; i < 150 && !named; i++) {
      const st2 = await rawRequest('GET', '/api/status', undefined, {});
      const j2 = st2.json || {};
      lastPayload = j2;
      if (j2.pass && typeof j2.pass.accepting === 'boolean') named = 'pass.accepting=' + j2.pass.accepting;
      else if (j2.proxy && typeof j2.proxy.wake_error === 'string' && j2.proxy.wake_error) named = 'proxy.wake_error=' + j2.proxy.wake_error.slice(0, 120);
      else if (typeof j2.connect_failure === 'string' && j2.connect_failure) named = 'connect_failure=' + j2.connect_failure.slice(0, 120);
      else if (j2.state && (j2.state.code === 'no_usable_account' || j2.state.code === 'no_accounts') && j2.state.message) named = 'state: ' + j2.state.code + ' — ' + j2.state.message.slice(0, 120);
      else await sleep(1000);
    }
    const stim = await Promise.race([Promise.all(stimuli), sleep(5000).then(() => ['(still in flight)'])]);
    console.log('  [A1] wake stimuli: ' + stim.join(' | '));
    ok(!!named,
      'A1: after real wake attempts the status NAMES the session state (pass.accepting / proxy.wake_error / connect_failure / state code — the F2 verdict fields)',
      'last status=' + JSON.stringify(lastPayload).slice(0, 400));
    if (named) console.log('  [A1] session evidence observed: ' + named);

    /* ---- load the shell's real controllers over the real bridge ---- */
    const svcCall = async (method, params) => {
      if (method === 'proc.state') return { running: core.exitCode === null && !core.killed, exitCode: core.exitCode, pid: core.pid };
      if (method === 'proc.start') return { ok: true, pid: core.pid };
      if (method === 'proc.stop') { try { core.kill(); } catch {} return { ok: true }; }
      if (method === 'tun.state') return { state: 'down' };
      return { ok: true };
    };
    global.window = {
      __appRoot: installRoot,
      __emberSettings: { mozillaBootstrap: 'off' },
      ember: {
        call: svcCall, svc: svcCall,
        meta: async () => ({ userData: dataDir }),
        store: { get: async () => null, set: async () => {} },
        tcpPing: async () => ({ ok: false }),
        speedTest: async () => { throw new Error('no electron speedTest in the leg'); },
        httpLocal,
        prepareMozillaData: async () => ({ ok: true, dataDir, listen: '127.0.0.1:10820' }),
        onEvent: () => {},
      },
    };
    const srcPath = path.join(__dirname, '..', 'renderer', 'controllers.js');
    eval(fs.readFileSync(srcPath, 'utf8').replace(/\r\n/g, '\n'));
    const moz = global.window.EmberControllers.controllers.mozilla;
    ok(!!moz && typeof moz.pingLocations === 'function' && typeof moz.mozillaTrafficProof === 'function',
      'A0: shell MozillaController loaded (ping + traffic proof present)');

    /* ---- A2: ping against the real handler ---- */
    exchanges.length = 0;
    let pingErr = null, pingRes = null;
    try { pingRes = await moz.pingLocations(['DE']); } catch (e) { pingErr = e; }
    const pingEx = exchanges.find((x) => x.path === '/api/locations/ping');
    ok(!!pingEx && pingEx.method === 'POST' && JSON.stringify(pingEx.body) === JSON.stringify({ codes: ['DE'] }) &&
       pingEx.status !== 404 && pingEx.status !== 415 && pingEx.status !== 0,
      'A2: shell pingLocations reaches the REAL ping handler (POST {codes:[DE]}, handler-answered)',
      JSON.stringify(pingEx || null) + ' err=' + (pingErr && pingErr.message));
    ok(!!pingRes || (!!pingErr && typeof pingErr.status === 'number' && pingErr.status >= 400),
      'A2: with only a fabricated account the ping outcome is the core\'s own answer/refusal — never silence or a fake result',
      'res=' + JSON.stringify(pingRes) + ' err=' + (pingErr && (pingErr.status + ' ' + pingErr.message)));

    /* ---- A3: the verdict against the real core ---- */
    let proofErr = null, proofRes = null;
    try {
      proofRes = await moz.mozillaTrafficProof({ windowMs: 10000, pollMs: 500, fetchProof: fetchThroughCoreProxy });
    } catch (e) { proofErr = e; }
    ok(!proofRes && !!proofErr && /Mozilla (core reports|did not prove)/.test(proofErr.message),
      'A3: fabricated account on the real core ⇒ no Guardian session ⇒ the traffic proof FAILS honestly (no session can be stamped)',
      'res=' + JSON.stringify(proofRes) + ' err=' + (proofErr && proofErr.message));

    /* ---- Part B: the F3 routing discriminator on the real TUN ---- */
    const corePaths = createCorePaths(installRoot);
    const proc = new ProcManager({ corePaths, log: hostLog, emit: () => {} });
    tm = new TunManager({ proc, log: hostLog, emit: () => {}, appExeName: path.basename(process.execPath) });
    await tm.start({ name: 'mozilla', socksPort: 10810, skip: ['firefox-vpn-core.exe'] });
    let tunUp = false;
    for (let i = 0; i < 60 && !tunUp; i++) { await sleep(1000); const s = tunStateOf(tm); tunUp = !!(s && String(s.state).toLowerCase() === 'up'); }
    ok(tunUp, 'B0: mozilla TUN session UP via the real bridge + FirefoxVPNTun service');
    if (tunUp) {
      const direct = (await tcpConnect('1.1.1.1', 443, 8000)) || (await tcpConnect('8.8.8.8', 443, 8000));
      ok(direct, 'B1: with the app-exe exemption live, THIS process\'s outbound TCP goes DIRECT (the sign-in view\'s path)');
      try {
        const fx = await new Promise((resolve) => {
          const rq = https.get('https://accounts.firefox.com/', { timeout: 10000 }, (res) => { res.resume(); resolve('HTTP ' + res.statusCode); });
          rq.on('timeout', () => { rq.destroy(); resolve('timeout'); });
          rq.on('error', (e) => resolve('error: ' + (e && e.code || e)));
        });
        console.log('  [obs] FxA host fetch during the exempt session -> ' + fx + ' (observation only, not gated)');
      } catch (e) { console.log('  [obs] FxA fetch threw: ' + (e && e.message)); }
    }
    await tm.stop().catch(() => {});
    tm = null;
    await sleep(1500);

    tm2 = new TunManager({ proc, log: hostLog, emit: () => {} });
    await tm2.start({ name: 'xray', socksPort: 10810, skip: ['firefox-vpn-core.exe'] });
    let tunUp2 = false;
    for (let i = 0; i < 60 && !tunUp2; i++) { await sleep(1000); const s = tunStateOf(tm2); tunUp2 = !!(s && String(s.state).toLowerCase() === 'up'); }
    ok(tunUp2, 'B0: control TUN session (no app exemption) UP');
    if (tunUp2) {
      const captured1 = await tcpConnect('1.1.1.1', 443, 8000);
      const captured2 = captured1 ? true : await tcpConnect('8.8.8.8', 443, 8000);
      ok(!captured1 && !captured2,
        'B2: WITHOUT the exemption the same connects are captured by the TUN and die at the sessionless core proxy (the 2053 ERR_FAILED mechanism, proven from the other side)');
    }
    await tm2.stop().catch(() => {});
    tm2 = null;
  } finally {
    if (tm) await tm.stop().catch(() => {});
    if (tm2) await tm2.stop().catch(() => {});
    try { core.kill(); } catch {}
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
  console.log(fails ? '2054 mozilla leg: FAILURES=' + fails : '2054 mozilla leg: all green');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('2054 mozilla leg harness error: ' + (e && e.stack || e)); process.exit(1); });
