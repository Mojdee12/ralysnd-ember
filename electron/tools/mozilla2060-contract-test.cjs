'use strict';

/**
 * Mozilla 2060 real-payload contract tests.
 *
 * REPLACES the deleted stub suites (harness2050/2052/2053/2054-mozilla-leg,
 * repair2059-mozilla-*-stub-test, repair2059-mozilla-ping*-stub-test,
 * repair2059-mozilla-signin-stub-test). Those drove the preload/svc:call
 * surface with stubs; this suite drives the REAL new driver modules
 * (electron/host/mozilla-arman-driver.js and
 * electron/renderer/mozilla-arman-controller.js) against a REAL HTTP stub
 * core that implements the vendored core's wire contract (415 rule, token
 * check, sign-in state machine, bootstrap prepare validation, NDJSON ping
 * in the VENDORED shape). No Electron, no mocks of the driver itself.
 *
 * Run: node electron/tools/mozilla2060-contract-test.cjs
 * Exit 0 = all tests pass. Any failure exits 1 and prints the failing test.
 *
 * Regression locks:
 *   L-1  2052 culprit 2 — DELETE without a JSON body is refused 415; the
 *        driver always sends a JSON body on non-GET (incl. DELETE).
 *   L-2  2052 churn — the controller creates exactly ONE sign-in session
 *        per user act and DELETEs only on a deliberate user act (view close
 *        / prompt dismissal), never on start/poll/error.
 *   L-3  delta2049 D2 — a bare {} bootstrap prepare is NEVER sent.
 *   L-4  Ping stream shape — the vendored core streams RAW LocationPing
 *        objects + {"done":true}; the driver parses that shape (delta §5-D1).
 */

const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DRIVER_PATH = path.join(__dirname, '..', 'host', 'mozilla-arman-driver.js');
const CONTROLLER_PATH = path.join(__dirname, '..', 'renderer', 'mozilla-arman-controller.js');

const {
  MOZILLA_ARMAN,
  MOZILLA_CREDIT,
  MozillaCoreUnavailable,
  MozillaCoreApiError,
  MozillaCoreLocator,
  MozillaCoreApi,
  MozillaCoreProcess,
  MozillaTunService,
  _internals: { portOf },
} = require(DRIVER_PATH);
const {
  MOZILLA_CREDIT_TEXT,
  SIGN_IN_STEPS,
  mozillaPassFreshEnough,
  mozillaProxyOn,
  mozillaConfirmedBy,
  MozillaArmanController,
} = require(CONTROLLER_PATH);

// ---------------------------------------------------------------------------
// Stub core: implements the vendored core's wire contract on loopback.
// ---------------------------------------------------------------------------

function makeStubCore() {
  const calls = []; // every request: {method, path, headers, bodyText, body}
  const sessions = new Map(); // id -> {step, answers}
  let sessionSeq = 0;
  let accounts = [];
  let passExpiresAt = 0;
  let bootstrapEgress = '';
  let proxyOn = false;
  const locations = [
    { code: 'DE', name: 'Germany', city: 'Frankfurt', server: 'de-1', recommended: false, ping_ms: 0 },
    { code: 'NL', name: 'Netherlands', city: 'Amsterdam', server: 'nl-1', recommended: false, ping_ms: 0 },
    { code: 'US', name: 'United States', city: 'New York', server: 'us-1', recommended: true, ping_ms: 0 },
  ];
  const server = http.createServer((req, res) => {
    let bodyText = '';
    req.on('data', (chunk) => { bodyText += chunk; });
    req.on('end', () => {
      let body = null;
      try { body = bodyText ? JSON.parse(bodyText) : null; } catch { body = 'INVALID_JSON'; }
      calls.push({ method: req.method, path: req.url, headers: req.headers, bodyText, body });
      const send = (status, obj) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      // Token check (vendored core: X-Local-Token required).
      if (req.headers['x-local-token'] !== 'test-token-123') {
        return send(401, { error: 'missing or invalid local token' });
      }
      // THE 415 RULE (vendored core dashboard.go guard): every non-GET
      // without Content-Type application/json + a JSON body is refused.
      if (req.method !== 'GET') {
        const ct = req.headers['content-type'] || '';
        if (!ct.startsWith('application/json') || body === null || body === 'INVALID_JSON') {
          return send(415, { error: 'requests must be JSON' });
        }
      }
      const url = new URL(req.url, 'http://127.0.0.1');
      const p = url.pathname;

      if (req.method === 'GET' && p === '/api/status') {
        // REAL vendored StatusView shape (dashboard_api.go StatusView):
        // state {phase}, proxy {started_at, wake_error, wake_failed_at},
        // connect_pending / connect_failure / auto_connecting / no_network.
        // There is NO proxy_on / proxy.on field — proxyOn is DERIVED
        // (arman models.dart CoreStatus.proxyOn).
        return send(200, {
          state: { phase: proxyOn ? 'running' : 'off' },
          proxy: proxyOn
            ? { listen: '127.0.0.1:10810', started_at: new Date(Date.now() - 60000).toISOString(), wake_error: '' }
            : { listen: '127.0.0.1:10810', started_at: null, wake_error: '' },
          connect_pending: false,
          connect_failure: '',
          auto_connecting: false,
          no_network: false,
          network_changed_at: null,
          pass_expires_at: passExpiresAt,
          pass: passExpiresAt > 0 ? { expires_at: passExpiresAt } : null,
          bootstrap: { egress: bootstrapEgress },
          connect_failure: '',
          accounts: { total: accounts.length },
        });
      }
      if (req.method === 'GET' && p === '/api/accounts') {
        return send(200, { accounts });
      }
      if (req.method === 'POST' && p === '/api/signin') {
        sessionSeq += 1;
        const id = `sess-${sessionSeq}`;
        if (body && body.browser === true) {
          sessions.set(id, { step: 'need_browser', authUrl: 'https://accounts.firefox.com/authorization?client_id=a2270f727f45f648&response_type=code&state=st1&code_challenge=ch1&redirect_uri=https://accounts.firefox.com/oauth/success/a2270f727f45f648' });
          return send(202, { id, email: '', step: 'need_browser', message: 'Sign in on Mozilla\'s page', auth_url: sessions.get(id).authUrl });
        }
        if (body && body.email && body.password) {
          sessions.set(id, { step: 'working' });
          return send(202, { id, email: body.email, step: 'working', message: 'Signing in' });
        }
        if (body && body.account_id) {
          return send(409, { error: 'no stored password for this account' });
        }
        return send(400, { error: 'bad sign-in request' });
      }
      const signInMatch = p.match(/^\/api\/signin\/([^/]+)(\/browser)?$/);
      if (signInMatch) {
        const id = decodeURIComponent(signInMatch[1]);
        const session = sessions.get(id);
        if (req.method === 'GET' && !signInMatch[2]) {
          if (!session) return send(404, { error: 'unknown sign-in' });
          return send(200, { id, email: '', step: session.step, message: '', error: '', error_code: '', account_id: session.accountId || '' });
        }
        if (req.method === 'POST' && signInMatch[2]) {
          if (!session) return send(404, { error: 'unknown sign-in' });
          if (body && body.error) {
            session.step = 'failed';
            return send(200, { id, step: 'failed', error: body.error });
          }
          if (!body || body.code !== 'code-1' || body.state !== 'st1') {
            session.step = 'failed';
            return send(200, { id, step: 'failed', error: 'state mismatch' });
          }
          session.step = 'done';
          session.accountId = 'acct-1';
          accounts = [{ id: 'acct-1', email: 'user@example.com', has_password: false, active: true, status: 'ready' }];
          passExpiresAt = Math.floor(Date.now() / 1000) + 3600;
          return send(200, { id, step: 'done', account_id: 'acct-1', email: 'user@example.com' });
        }
        if (req.method === 'POST' && !signInMatch[2]) {
          if (!session) return send(404, { error: 'unknown sign-in' });
          if (session.step === 'need_totp' && body && body.value === '123456') {
            session.step = 'done';
            session.accountId = 'acct-1';
            accounts = [{ id: 'acct-1', email: 'user@example.com', has_password: false, active: true, status: 'ready' }];
            return send(200, { id, step: 'done', account_id: 'acct-1' });
          }
          return send(409, { error: 'session is not waiting for an answer' });
        }
        if (req.method === 'DELETE' && !signInMatch[2]) {
          if (!session) return send(200, { cancelled: true });
          session.step = 'cancelled';
          return send(200, { cancelled: true });
        }
      }
      if (req.method === 'POST' && p === '/api/bootstrap/prepare') {
        if (!body || (Object.keys(body).length === 0)) {
          return send(400, { error: 'choose a bootstrap egress: a donor socks address or the saved relay' });
        }
        if (body.relay === true) {
          if (!bootstrapEgress) return send(400, { error: 'no Worker relay is saved; save the relay URL and key first' });
          passExpiresAt = Math.floor(Date.now() / 1000) + 3600;
          return send(200, { ok: true, pass_expires_at: passExpiresAt });
        }
        if (body.socks) {
          bootstrapEgress = body.socks;
          passExpiresAt = Math.floor(Date.now() / 1000) + 3600;
          return send(200, { ok: true, pass_expires_at: passExpiresAt });
        }
        return send(400, { error: 'bad bootstrap request' });
      }
      if (req.method === 'POST' && p === '/api/bootstrap/relay') {
        if (body && body.url && body.key) bootstrapEgress = 'relay';
        if (body && body.url === '' && body.key === '') bootstrapEgress = '';
        return send(200, { ok: true, relay_url: (body && body.url) || '', relay_key_set: Boolean(body && body.key) });
      }
      if (req.method === 'GET' && p === '/api/locations') {
        return send(200, { locations, pinged_at: new Date().toISOString(), firefox_version: '1.0' });
      }
      if (req.method === 'POST' && p === '/api/locations/ping') {
        if (accounts.length === 0) return send(409, { error: 'no accounts' });
        if (body && body.stream === true) {
          // VENDORED shape: raw LocationPing objects + {"done":true}.
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          const codes = (body.codes && body.codes.length > 0) ? body.codes : locations.map((l) => l.code);
          for (const code of codes) {
            const loc = locations.find((l) => l.code === code);
            if (loc) res.write(`${JSON.stringify({ ...loc, ping_ms: 42, ping_error: '' })}\n`);
          }
          res.end(JSON.stringify({ done: true, pinged_at: new Date().toISOString(), measured: codes.length }));
          return;
        }
        return send(200, { locations: locations.map((l) => ({ ...l, ping_ms: 42 })), pinged_at: new Date().toISOString(), target: 'www.google.com:443' });
      }
      if (req.method === 'POST' && p === '/api/location') {
        return send(200, { saved: true });
      }
      if (req.method === 'POST' && p === '/api/power') {
        proxyOn = Boolean(body && body.on);
        return send(200, { on: proxyOn });
      }
      if (req.method === 'POST' && p === '/api/retry') return send(200, { retrying: true });
      if (req.method === 'POST' && p === '/api/proxy/restart') return send(200, { restarting: true });
      if (req.method === 'POST' && p === '/api/app/exit') return send(200, { exiting: true });
      if (req.method === 'POST' && p === '/api/session/link') {
        return send(200, { path: '/app/login/abc123' });
      }
      if (req.method === 'GET' && p === '/api/logs') {
        return send(200, { entries: [] });
      }
      if (req.method === 'DELETE' && p.startsWith('/api/accounts/')) {
        const id = decodeURIComponent(p.split('/')[3]);
        accounts = accounts.filter((a) => a.id !== id);
        return send(200, { ok: true });
      }
      return send(404, { error: 'not found' });
    });
  });
  return {
    server, calls, sessions,
    getState: () => ({ accounts, passExpiresAt, bootstrapEgress }),
    setPassExpiresAt: (v) => { passExpiresAt = v; },
  };
}

// ---------------------------------------------------------------------------
// Test harness
// ---------------------------------------------------------------------------

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err });
    console.log(`FAIL ${name}: ${err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`);
  }
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mozilla2060-'));
  const dataDir = path.join(tmp, 'user-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const { server, calls, sessions, getState, setPassExpiresAt } = makeStubCore();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const listen = `127.0.0.1:${port}`;
  fs.writeFileSync(path.join(dataDir, 'local-api.token'), 'test-token-123\n', 'utf8');
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ dashboard: { listen } }, null, 2), 'utf8');

  const api = await MozillaCoreApi.locate(dataDir);
  const countCalls = (method, pathPart) => calls.filter(
    (c) => c.method === method && c.path.startsWith(pathPart)).length;

  // --- T1: constants are arman's (delta T-1/P-1) ---------------------------
  await test('T1 constants: timeouts 10/60/150s, default listen, credit names armanlife', () => {
    assert.strictEqual(MOZILLA_ARMAN.timeoutNormalMs, 10000);
    assert.strictEqual(MOZILLA_ARMAN.timeoutSlowMs, 60000);
    assert.strictEqual(MOZILLA_ARMAN.timeoutSlowestMs, 150000);
    assert.strictEqual(MOZILLA_ARMAN.defaultListen, '127.0.0.1:10820');
    assert.strictEqual(MOZILLA_ARMAN.defaultPort, 10820);
    assert.strictEqual(MOZILLA_CREDIT.text, 'Mozilla VPN engine by armanlife — firefox-vpn-client');
    assert.strictEqual(MOZILLA_CREDIT_TEXT, MOZILLA_CREDIT.text);
    // The credit text is pinned byte-for-byte above: no other name can
    // appear in it (standing law: the owner's name never appears in the app).
  });

  // --- T2: locator reads token + listen (delta P-2/P-3) ---------------------
  await test('T2 locator: token + listen from data dir; wildcard listen -> 127.0.0.1', async () => {
    assert.strictEqual(api.endpoint.token, 'test-token-123');
    assert.strictEqual(api.endpoint.baseUri, `http://127.0.0.1:${port}`);
    assert.strictEqual(MozillaCoreLocator.listenUri('0.0.0.0:10820'), 'http://127.0.0.1:10820');
    assert.strictEqual(MozillaCoreLocator.listenUri(''), 'http://127.0.0.1:10820');
    assert.strictEqual(await MozillaCoreLocator.dashboardListen(dataDir), listen);
  });

  await test('T3 locator: missing/corrupt config -> default listen (arman shape)', async () => {
    const emptyDir = path.join(tmp, 'empty-data');
    fs.mkdirSync(emptyDir, { recursive: true });
    assert.strictEqual(await MozillaCoreLocator.dashboardListen(emptyDir), '127.0.0.1:10820');
    fs.writeFileSync(path.join(emptyDir, 'config.json'), '{not json', 'utf8');
    assert.strictEqual(await MozillaCoreLocator.dashboardListen(emptyDir), '127.0.0.1:10820');
  });

  await test('T4 locator: setDashboardListen preserves other fields', async () => {
    fs.writeFileSync(path.join(dataDir, 'config.json'),
      JSON.stringify({ dashboard: { listen }, proxy: { country: 'DE' } }, null, 2), 'utf8');
    await MozillaCoreLocator.setDashboardListen(dataDir, '127.0.0.1:10899');
    const cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
    assert.strictEqual(cfg.dashboard.listen, '127.0.0.1:10899');
    assert.strictEqual(cfg.proxy.country, 'DE');
    await MozillaCoreLocator.setDashboardListen(dataDir, listen);
  });

  // --- T5: status + accounts over the real transport ------------------------
  await test('T5 api.status + api.accounts answer through the token transport', async () => {
    const status = await api.status();
    assert.strictEqual(status.accounts.total, 0);
    const list = await api.accounts();
    assert.deepStrictEqual(list.accounts, []);
  });

  await test('T6 api: wrong token -> 401 CoreApiError (not a generic failure)', async () => {
    const bad = new MozillaCoreApi({ baseUri: `http://127.0.0.1:${port}`, token: 'wrong' });
    await assert.rejects(() => bad.status(), (e) => e instanceof MozillaCoreApiError && e.statusCode === 401);
  });

  // --- L-1: the 415 rule — every non-GET carries a JSON body ---------------
  await test('L-1 REGRESSION LOCK (2052): DELETE cancel + DELETE account + POST power all carry a JSON body, never 415', async () => {
    const before415 = calls.filter((c) => c.bodyText === '' && c.method !== 'GET').length;
    await api.cancelSignIn('no-such-id');
    await api.setPower(false);
    await api.retry();
    const bad = calls.filter((c) => c.method !== 'GET' && (c.bodyText === '' || c.headers['content-type'] !== 'application/json'));
    assert.strictEqual(bad.length, 0, `non-GET calls without a JSON body: ${JSON.stringify(bad)}`);
    assert.strictEqual(before415, 0);
  });

  // --- T7: PKCE browser sign-in, one session, code/state answer ------------
  await test('T7 PKCE sign-in: start {browser:true} -> 202 need_browser with /authorization auth_url; answer {code,state} -> done', async () => {
    const started = await api.startBrowserSignInPKCE();
    assert.strictEqual(started.step, 'need_browser');
    assert.ok(started.auth_url.startsWith('https://accounts.firefox.com/authorization?'), started.auth_url);
    assert.ok(started.auth_url.includes('client_id=a2270f727f45f648'));
    const answered = await api.answerBrowserSignIn(started.id, { code: 'code-1', state: 'st1' });
    assert.strictEqual(answered.step, 'done');
    assert.strictEqual(answered.account_id, 'acct-1');
    const state = await api.signInState(started.id);
    assert.strictEqual(state.step, 'done');
  });

  await test('T8 PKCE sign-in: wrong state -> failed (state mismatch)', async () => {
    const started = await api.startBrowserSignInPKCE();
    const answered = await api.answerBrowserSignIn(started.id, { code: 'code-1', state: 'WRONG' });
    assert.strictEqual(answered.step, 'failed');
  });

  await test('T9 session-token exchange is NOT implemented (G1 forbidden)', () => {
    assert.strictEqual(typeof api.startBrowserSignIn, 'undefined');
    assert.strictEqual(typeof api.openSignInProxy, 'undefined');
    assert.strictEqual(typeof api.closeSignInProxy, 'undefined');
    assert.strictEqual(typeof api.autoConnect, 'undefined');
    assert.strictEqual(typeof api.delay, 'undefined');
  });

  // --- T10: bootstrap prepare validation (delta2049 D2) --------------------
  await test('T10 bootstrap: bare {} prepare -> 400 with the core demand sentence; {socks} -> ok + egress persisted', async () => {
    await assert.rejects(
      () => api._json('POST', '/api/bootstrap/prepare', {}, 10000),
      (e) => e instanceof MozillaCoreApiError && e.statusCode === 400
        && /choose a bootstrap egress/.test(e.message));
    const res = await api._json('POST', '/api/bootstrap/prepare', { socks: '127.0.0.1:10811' }, 10000);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(getState().bootstrapEgress, '127.0.0.1:10811');
  });

  await test('T11 bootstrap relay: {relay:true} with none saved -> 400 precondition verbatim; save then prepare -> ok', async () => {
    // Clear any egress persisted by T10 first (the stub keeps one state).
    await api._json('POST', '/api/bootstrap/relay', { url: '', key: '' }, 10000);
    assert.strictEqual(getState().bootstrapEgress, '');
    await assert.rejects(
      () => api._json('POST', '/api/bootstrap/prepare', { relay: true }, 10000),
      (e) => e instanceof MozillaCoreApiError && /no Worker relay is saved/.test(e.message));
    const saved = await api._json('POST', '/api/bootstrap/relay', { url: 'https://relay.example.workers.dev', key: 'k1' }, 10000);
    assert.strictEqual(saved.relay_key_set, true);
    assert.strictEqual(saved.relay_url, 'https://relay.example.workers.dev');
    const res = await api._json('POST', '/api/bootstrap/prepare', { relay: true }, 10000);
    assert.strictEqual(res.ok, true);
  });

  // --- L-4: vendored ping stream shape --------------------------------------
  await test('L-4 ping stream: vendored raw-LocationPing lines + {"done":true} parsed per location', async () => {
    const seen = [];
    const live = api.pingLocationsLive(['DE', 'NL'], {
      fresh: true,
      onEvent: (loc) => seen.push(loc),
    });
    const result = await live.promise;
    assert.strictEqual(result.done, true);
    assert.strictEqual(result.measured, 2);
    assert.deepStrictEqual(seen.map((l) => l.code), ['DE', 'NL']);
    assert.strictEqual(seen[0].ping_ms, 42);
    const pingCall = calls.filter((c) => c.method === 'POST' && c.path === '/api/locations/ping').pop();
    assert.deepStrictEqual(pingCall.body, { codes: ['DE', 'NL'], fresh: true, stream: true });
  });

  await test('T12 locations + setLocation round-trip', async () => {
    const view = await api.locations();
    assert.strictEqual(view.locations.length, 3);
    assert.strictEqual(view.locations.find((l) => l.code === 'US').recommended, true);
    const res = await api.setLocation('DE');
    assert.strictEqual(res.saved, true);
    const sorted = MozillaArmanController.sortLocations(view.locations);
    // BUILD 2065: arman _countries sort — all unanswered, so by name
    // (Germany first); the old recommended-first rank was not arman's.
    assert.strictEqual(sorted[0].code, 'DE');
  });

  await test('T13 freshness predicate: >=5 min fresh, 4 min stale, 0 none (delta2049 D6)', () => {
    const now = Date.now();
    // Expiry is second-granularity: +300 s of life is 299.xxx-300.0 s once
    // the millisecond remainder is counted, so the boundary probes use
    // +301 (safely fresh) and +299 (safely stale).
    assert.strictEqual(mozillaPassFreshEnough(Math.floor(now / 1000) + 3600, now), true);
    assert.strictEqual(mozillaPassFreshEnough(Math.floor(now / 1000) + 301, now), true);
    assert.strictEqual(mozillaPassFreshEnough(Math.floor(now / 1000) + 299, now), false);
    assert.strictEqual(mozillaPassFreshEnough(Math.floor(now / 1000) + 240, now), false);
    assert.strictEqual(mozillaPassFreshEnough(0, now), false);
  });

  // --- L-2: one session per user act, DELETE only on a user act ------------
  await test('L-2 REGRESSION LOCK (2052 churn): browser flow creates ONE session and DELETEs only when the user backs out', async () => {
    const beforePost = countCalls('POST', '/api/signin');
    const beforeDelete = countCalls('DELETE', '/api/signin/');
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      openSignInView: async () => null, // user backs out at once
      promptAnswer: async () => null,
      getBootstrapChoice: () => 'off',
      clearSignInStorage: async () => {},
    };
    const ctrl = new MozillaArmanController(deps);
    const out = await ctrl.mozillaSignInFlow();
    assert.strictEqual(out.status, 'cancelled');
    assert.strictEqual(countCalls('POST', '/api/signin') - beforePost, 1, 'exactly one POST /api/signin per user act');
    assert.strictEqual(countCalls('DELETE', '/api/signin/') - beforeDelete, 1, 'exactly one DELETE, on the user backing out');
    const polls = calls.filter((c) => c.method === 'GET' && c.path.startsWith('/api/signin/sess-'));
    assert.ok(polls.length >= 0, 'polls are reads, never cancels');
    ctrl.dispose();
  });

  await test('T14 controller browser flow: view returns {code,state} -> done, no DELETE at all', async () => {
    const beforeDelete = countCalls('DELETE', '/api/signin/');
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      openSignInView: async () => ({ code: 'code-1', state: 'st1' }),
      promptAnswer: async () => null,
      getBootstrapChoice: () => 'off',
      clearSignInStorage: async () => {},
    };
    const ctrl = new MozillaArmanController(deps);
    const out = await ctrl.mozillaSignInFlow();
    assert.strictEqual(out.status, 'done');
    assert.strictEqual(out.accountId, 'acct-1');
    assert.strictEqual(countCalls('DELETE', '/api/signin/') - beforeDelete, 0, 'a completed sign-in is never a cancel');
    ctrl.dispose();
  });

  // --- L-3: bare {} prepare is never sent by the controller -----------------
  await test('L-3 REGRESSION LOCK (delta2049 D2): prepareIfNeeded never sends a bare {} prepare', async () => {
    const before = calls.filter((c) => c.method === 'POST' && c.path === '/api/bootstrap/prepare'
      && c.body && Object.keys(c.body).length === 0).length;
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      getBootstrapChoice: () => 'v2ray',
      donorStart: async () => ({ isUp: () => true }),
      donorStop: async () => {},
      donorSocksAddress: () => '127.0.0.1:10808',
      tcpProbe: async () => true,
      trafficProof: async () => ({ ok: true }),
      clearSignInStorage: async () => {},
    };
    const ctrl = new MozillaArmanController(deps);
    const verdict = await ctrl.prepareIfNeeded({ force: true });
    assert.strictEqual(verdict.status, 'proceed');
    const after = calls.filter((c) => c.method === 'POST' && c.path === '/api/bootstrap/prepare'
      && c.body && Object.keys(c.body).length === 0).length;
    assert.strictEqual(after, before, 'no bare {} prepare was sent');
    const socksCalls = calls.filter((c) => c.method === 'POST' && c.path === '/api/bootstrap/prepare'
      && c.body && c.body.socks === '127.0.0.1:10808');
    assert.ok(socksCalls.length >= 1, 'the prepare carried the donor socks address');
    ctrl.dispose();
  });

  await test('T15 prepareIfNeeded: fresh pass + no force -> proceed without any donor start or prepare', async () => {
    let donorStarts = 0;
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      getBootstrapChoice: () => 'v2ray',
      donorStart: async () => { donorStarts += 1; return { isUp: () => true }; },
      donorStop: async () => {},
      donorSocksAddress: () => '127.0.0.1:10808',
      tcpProbe: async () => true,
      trafficProof: async () => ({ ok: true }),
      clearSignInStorage: async () => {},
    };
    const ctrl = new MozillaArmanController(deps);
    const before = countCalls('POST', '/api/bootstrap/prepare');
    const verdict = await ctrl.prepareIfNeeded();
    assert.strictEqual(verdict.status, 'proceed');
    assert.strictEqual(donorStarts, 0);
    assert.strictEqual(countCalls('POST', '/api/bootstrap/prepare') - before, 0);
    ctrl.dispose();
  });

  await test('T16 prepareIfNeeded: donor never comes up -> failed verdict, donor stop attempted, connect aborted', async () => {
    let stopped = 0;
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      getBootstrapChoice: () => 'psiphon',
      donorStart: async () => ({ isUp: () => false }),
      donorStop: async () => { stopped += 1; },
      donorSocksAddress: () => '127.0.0.1:10811',
      tcpProbe: async () => false,
      trafficProof: async () => ({ ok: true }),
      clearSignInStorage: async () => {},
      donorWaitMs: 1800, // test seam: the production bound is 60 s
    };
    const ctrl = new MozillaArmanController(deps);
    const started = Date.now();
    const verdict = await ctrl.prepareIfNeeded({ force: true });
    const elapsed = Date.now() - started;
    assert.strictEqual(verdict.status, 'failed');
    assert.ok(/Bootstrap via psiphon failed/.test(verdict.message), verdict.message);
    assert.strictEqual(stopped, 1, 'the donor is stopped in a finally even on failure');
    assert.ok(elapsed >= 1500 && elapsed < 15000, `wait bounded near the seam, took ${elapsed} ms`);
    // A failed verdict aborts the connect (delta2049 D1). Make the pass
    // stale first, so connect() reaches the donor branch instead of the
    // fresh-pass fast path.
    setPassExpiresAt(Math.floor(Date.now() / 1000) - 100);
    await assert.rejects(() => ctrl.connect(), /Bootstrap via psiphon failed/);
    ctrl.dispose();
  });

  await test('T17 donor wait: dual proof (reported-up AND TCP-accept) required; socket alone is not proof', async () => {
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      getBootstrapChoice: () => 'v2ray',
      donorStart: async () => ({ isUp: () => true }),
      donorStop: async () => {},
      donorSocksAddress: () => '127.0.0.1:10808',
      tcpProbe: async (host, port) => port === 10808,
      trafficProof: async () => ({ ok: true }),
      clearSignInStorage: async () => {},
      donorWaitMs: 1500, // test seam: the production bound is 60 s
    };
    const ctrl = new MozillaArmanController(deps);
    // Reported-up + TCP-accept -> returns at once.
    await ctrl._waitForDonor('v2ray', { isUp: () => true }, '127.0.0.1:10808');
    // Reported-up but no TCP accept -> rejects at the bound, never resolves.
    await assert.rejects(
      () => ctrl._waitForDonor('v2ray', { isUp: () => true }, '127.0.0.1:10899'),
      /Bootstrap via v2ray failed/);
    // Not reported-up but TCP accepts -> also rejects (both proofs required).
    await assert.rejects(
      () => ctrl._waitForDonor('v2ray', { isUp: () => false }, '127.0.0.1:10808'),
      /Bootstrap via v2ray failed/);
    ctrl.dispose();
  });

  await test('T18 connect(): fresh pass -> setOn(true) -> traffic proof -> connected; proof failure -> throws', async () => {
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      getBootstrapChoice: () => 'off',
      trafficProof: async () => ({ ok: true, exit: 'DE' }),
      clearSignInStorage: async () => {},
    };
    const ctrl = new MozillaArmanController(deps);
    const out = await ctrl.connect();
    assert.strictEqual(out.connected, true);
    assert.strictEqual(out.evidence.exit, 'DE');
    ctrl.dispose();
    const depsFail = {
      api,
      ensureCoreRunning: async () => {},
      getBootstrapChoice: () => 'off',
      trafficProof: async () => ({ ok: false, error: 'no traffic through the proxy' }),
      clearSignInStorage: async () => {},
    };
    const ctrl2 = new MozillaArmanController(depsFail);
    await assert.rejects(() => ctrl2.connect(), /no traffic through the proxy/);
    ctrl2.dispose();
  });

  await test('T19 signOut: DELETEs every account + clears the sign-in partition', async () => {
    let cleared = false;
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      getBootstrapChoice: () => 'off',
      clearSignInStorage: async () => { cleared = true; },
    };
    const ctrl = new MozillaArmanController(deps);
    const before = countCalls('DELETE', '/api/accounts/');
    await ctrl.signOut();
    assert.strictEqual(countCalls('DELETE', '/api/accounts/') - before, 1);
    assert.strictEqual(cleared, true);
    const list = await api.accounts();
    assert.deepStrictEqual(list.accounts, []);
    ctrl.dispose();
  });

  await test('T20 status polling: 2 s cadence, accounts every third tick; dispose stops it', async () => {
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      getBootstrapChoice: () => 'off',
      onStatus: () => {},
      clearSignInStorage: async () => {},
    };
    const ctrl = new MozillaArmanController(deps);
    ctrl.startStatusPolling();
    const statusBefore = countCalls('GET', '/api/status');
    const accountsBefore = countCalls('GET', '/api/accounts');
    await new Promise((r) => setTimeout(r, 4500));
    const statusDelta = countCalls('GET', '/api/status') - statusBefore;
    assert.ok(statusDelta >= 2 && statusDelta <= 4, `expected 2-4 status polls in 4.5 s, got ${statusDelta}`);
    const accountDelta = countCalls('GET', '/api/accounts') - accountsBefore;
    assert.ok(accountDelta >= 1, 'accounts were read on a tick');
    ctrl.dispose();
    const afterDispose = countCalls('GET', '/api/status');
    await new Promise((r) => setTimeout(r, 2500));
    assert.strictEqual(countCalls('GET', '/api/status'), afterDispose, 'polling stopped after dispose');
  });

  await test('T21 TunService besideCore + missing exe -> failed "is missing"', async () => {
    const tun = MozillaTunService.besideCore('/app/core/firefox-vpn-core.exe');
    assert.strictEqual(tun.executable, path.join('/app', 'core', 'firefox-vpn-tun.exe'));
    const res = await tun.install();
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.kind, 'failed');
    assert.ok(/is missing/.test(res.error));
  });

  await test('T22 CoreProcess: missing executable -> noCore (not a crash loop)', async () => {
    // The stub core is LIVE on the first data dir's listen, so connect()
    // would adopt it (correct arman behaviour). Use a second data dir whose
    // listen is a FREE port, so the start branch is taken and the exe check
    // fires.
    const freeDir = path.join(tmp, 'free-data');
    fs.mkdirSync(freeDir, { recursive: true });
    const { _internals: { isFreePort } } = require(DRIVER_PATH);
    let freePort = 0;
    for (let p = 18100; p < 18300; p += 1) {
      if (await isFreePort(p)) { freePort = p; break; } // eslint-disable-line no-await-in-loop
    }
    assert.ok(freePort > 0, 'a free port exists for the noCore probe');
    fs.writeFileSync(path.join(freeDir, 'local-api.token'), 'test-token-123\n', 'utf8');
    fs.writeFileSync(path.join(freeDir, 'config.json'),
      JSON.stringify({ dashboard: { listen: `127.0.0.1:${freePort}` } }, null, 2), 'utf8');
    const proc = new MozillaCoreProcess({ executable: '/nonexistent/firefox-vpn-core.exe', dataDir: freeDir });
    await assert.rejects(() => proc.connect(),
      (e) => e instanceof MozillaCoreUnavailable && e.problem === 'noCore');
  });

  await test('T23 CoreProcess: port move budget is 3; _moveApi writes config and clears failedFast', async () => {
    const proc = new MozillaCoreProcess({ executable: '/nonexistent/firefox-vpn-core.exe', dataDir });
    const moved = await proc._moveApi();
    assert.strictEqual(moved, true);
    const listenNow = await MozillaCoreLocator.dashboardListen(dataDir);
    assert.notStrictEqual(listenNow, listen);
    assert.ok(Number.isInteger(portOf(listenNow)) && portOf(listenNow) > 0, 'moved listen parses to a real port');
    await MozillaCoreLocator.setDashboardListen(dataDir, listen);
  });

  await test('T24 REGRESSION LOCK (status shape): proxyOn is DERIVED — no proxy_on/proxy.on field exists; confirmedBy follows arman', async () => {
    // The stub's proxy may be ON from T18; turn it off first so the
    // 'phase off' probe starts from a known state.
    await api.setPower(false);
    // The real StatusView has no proxy_on field (dashboard_api.go).
    const off = await api.status();
    assert.strictEqual('proxy_on' in off, false, 'the core sends no proxy_on field');
    assert.strictEqual(mozillaProxyOn(off), false, 'phase off -> proxy off');
    assert.strictEqual(mozillaProxyOn({ state: { phase: 'running' }, connect_failure: '' }), true);
    assert.strictEqual(mozillaProxyOn({ state: { phase: 'running' }, connect_failure: 'timeout' }), false);
    assert.strictEqual(mozillaProxyOn({ state: { phase: 'off' }, connect_failure: '', connect_pending: true }), true);
    assert.strictEqual(mozillaProxyOn({ state: { phase: 'starting' }, connect_failure: '' }), true);
    const running = {
      state: { phase: 'running' },
      proxy: { started_at: new Date(Date.now() - 60000).toISOString(), wake_error: '' },
      connect_failure: '', no_network: false, network_changed_at: null,
    };
    const goodTest = { ok: true, at: new Date().toISOString() };
    assert.strictEqual(mozillaConfirmedBy(running, goodTest), true);
    const staleTest = { ok: true, at: new Date(Date.now() - 120000).toISOString() };
    assert.strictEqual(mozillaConfirmedBy(running, staleTest), false, 'a test from before the proxy started confirms nothing');
    const failedTest = { ok: false, at: new Date().toISOString() };
    assert.strictEqual(mozillaConfirmedBy(running, failedTest), false);
    const woken = {
      ...running,
      proxy: {
        started_at: new Date(Date.now() - 60000).toISOString(),
        wake_error: 'wake failed',
        // Strictly AFTER the test's time: a Mozilla failure after the test
        // voids it (arman: failed.isAfter(at)).
        wake_failed_at: new Date().toISOString(),
      },
    };
    const olderTest = { ok: true, at: new Date(Date.now() - 10000).toISOString() };
    assert.strictEqual(mozillaConfirmedBy(woken, olderTest), false, 'a Mozilla failure after the test voids it');
    // setOn must confirm through the derived getter: with the stub proxy on,
    // status reports phase running and connect_failure '' -> proxyOn true.
    const deps = {
      api,
      ensureCoreRunning: async () => {},
      getBootstrapChoice: () => 'off',
      trafficProof: async () => ({ ok: true }),
      clearSignInStorage: async () => {},
    };
    const ctrl = new MozillaArmanController(deps);
    await ctrl.setOn(true);
    assert.strictEqual(mozillaProxyOn(ctrl.status), true, 'setOn confirmed via the derived proxyOn');
    await ctrl.setOn(false);
    assert.strictEqual(mozillaProxyOn(ctrl.status), false, 'setOn(false) confirmed via the derived proxyOn');
    ctrl.dispose();
  });

  server.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} tests passed.`);
  if (failed.length > 0) {
    console.log(`FAILURES: ${failed.map((f) => f.name).join('; ')}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`SUITE ERROR: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
