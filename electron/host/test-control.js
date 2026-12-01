'use strict';
/* BUILD 2050 (R-36, study §2.9) — the test-control surface:
 * the successor drive surface to ciprobe's pipe.
 *
 * INERT IN THE SHIPPED CONFIGURATION (the load-bearing rule):
 * this module creates NOTHING — no listener, no token file,
 * no IPC registration — unless the host was launched with
 * EMBER2050_TEST=1 in its environment. Inno never sets it,
 * the app shortcut never sets it; only the harness / CI does.
 * isTestMode(env) is the single gate, and main.js calls
 * startTestControl ONLY behind it (suite-pinned both halves:
 * a launch without the flag opens no listener — Part 2.11).
 * The inherited-environment risk of this and the two sibling
 * test variables (EMBER2050_NO_SYSTEM, EMBER2050_TEST_FIXTURE_DIR)
 * is documented by name in delta2050-architecture.md §2.9
 * (scan 2050 F-02): a parent process CAN carry the flag into a
 * normal launch; the trade is accepted knowingly, MLM-shaped.
 *
 * When enabled: a loopback-only (127.0.0.1, ephemeral port)
 * HTTP listener whose address + a per-run random token are
 * written to a token file BESIDE THE HOST LOG
 * (ember2050-test.json next to service.log). Every request
 * must carry the token (header x-ember-test-token); a request
 * without it — or with a wrong one — is refused 401 before any
 * dispatch. POST /call {method, params} dispatches to the
 * host's REAL call surface (the same function svc:call uses:
 * procCall + svcRouter), plus the Mozilla legs that never used
 * the pipe (mozilla.dashboard / mozilla.tokenPresent — the
 * token VALUE is never returned, only its presence) and the
 * test-only introspection legs (test.ping / test.methods).
 * GET /health (token required) reports {ok, pid}.
 *
 * The driver is electron/tools/harness2050-driver.cjs. */
const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');

const TOKEN_FILE_NAME = 'ember2050-test.json';

function isTestMode(env) {
  return !!env && env.EMBER2050_TEST === '1';
}

/* createTestControl(deps) — deps: { log, hostLogPath, call,
 * mozillaCall, mozillaTokenPresent, env, randomBytes }.
 * call(method, params) is REQUIRED for dispatch; without it
 * /call fails honestly. Returns a handle:
 *   { enabled:false }                       — flag absent
 *   { enabled:true, start(), stop(), port, tokenFile }
 * start() binds 127.0.0.1:0, writes the token file, resolves
 * {port, tokenFile}. Nothing is bound before start(). */
function createTestControl(deps) {
  deps = deps || {};
  const env = deps.env || process.env;
  if (!isTestMode(env)) return { enabled: false, start: async () => null, stop: async () => {}, port: 0, tokenFile: null };
  const log = deps.log || { log: () => {} };
  const token = (deps.randomBytes || crypto.randomBytes)(24).toString('hex');
  const logDir = deps.hostLogPath ? path.dirname(deps.hostLogPath)
    : path.join(require('os').tmpdir(), 'Ralysnd Ember');
  const tokenFile = path.join(logDir, TOKEN_FILE_NAME);
  let server = null;
  let port = 0;

  async function dispatch(method, params) {
    if (method === 'test.ping') return { ok: true, pid: process.pid };
    /* FIX ROUND 1 (R-35 leg): test-only main-thread block —
     * busy-waits the host's event loop for params.ms so the
     * harness can prove a manager call issued during the block
     * resolves AFTER it clears (Part 2.11 R-35 successor). */
    if (method === 'test.blockMain') {
      const ms = Math.max(0, Math.min(30000, Number(params && params.ms) || 0));
      const until = Date.now() + ms;
      while (Date.now() < until) { /* deliberate block */ }
      return { blockedMs: ms };
    }
    if (method === 'test.methods') {
      return { methods: ['proc.*', 'tun.*', 'ovpn.*', 'wg.*', 'warp.*', 'lantern.*', 'ur.*',
        'shell.log', 'mozilla.dashboard', 'mozilla.tokenPresent', 'test.ping', 'test.methods',
        'test.stateValue'] };
    }
    /* FIX ROUND 2 (W-e): test-only OBSERVABLE state read — the
     * host reports a value from its OWN loaded persistent
     * store (deps.stateValue, wired in main.js to the same
     * loadState() the store:get IPC reads). The first-launch
     * tier-(b) leg asserts a value that exists ONLY in the
     * seeded migrated store, proving the launch READ it —
     * not merely that the file survived unclobbered.
     * SCAN 2050 F-02: a key is REQUIRED — the keyless form
     * returned the WHOLE loaded store to whoever held the
     * token; that whole-store return is retired. A keyless
     * (or empty-key) call refuses, naming the requirement. */
    if (method === 'test.stateValue') {
      if (typeof deps.stateValue !== 'function') throw new Error('test.stateValue is not wired in this host');
      const key = params && params.key != null ? String(params.key) : '';
      if (!key) throw new Error('test.stateValue requires a key — the whole-store read is retired (scan 2050 F-02)');
      const value = deps.stateValue(key);
      return { key, value: value === undefined ? null : value };
    }
    if (method === 'mozilla.dashboard') {
      if (typeof deps.mozillaCall !== 'function') throw new Error('mozilla.dashboard is not wired in this host');
      return deps.mozillaCall(params || {});
    }
    if (method === 'mozilla.tokenPresent') {
      if (typeof deps.mozillaTokenPresent !== 'function') throw new Error('mozilla.tokenPresent is not wired in this host');
      return { present: !!deps.mozillaTokenPresent() };
    }
    if (typeof deps.call !== 'function') throw new Error('test-control: no call surface configured');
    return deps.call(method, params || {});
  }

  function onRequest(req, res) {
    const send = (code, obj) => {
      const body = JSON.stringify(obj == null ? null : obj);
      res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
      res.end(body);
    };
    const presented = String(req.headers['x-ember-test-token'] || '');
    const a = Buffer.from(presented), b = Buffer.from(token);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return send(401, { error: 'test-control: missing or wrong per-run token' });
    if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true, pid: process.pid });
    if (req.method !== 'POST' || req.url !== '/call') return send(404, { error: 'test-control: not found' });
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 1024 * 1024) req.destroy(); });
    req.on('end', async () => {
      let parsed;
      try { parsed = JSON.parse(raw || '{}'); } catch { return send(400, { error: 'test-control: body is not JSON' }); }
      try {
        const result = await dispatch(String(parsed.method || ''), parsed.params || {});
        send(200, { ok: true, result: result === undefined ? null : result });
      } catch (e) {
        send(200, { ok: false, error: String((e && e.message) || e) });
      }
    });
  }

  return {
    enabled: true, tokenFile,
    get port() { return port; },
    get token() { return token; },
    async start() {
      if (server) return { port, tokenFile };
      server = http.createServer(onRequest);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      port = server.address().port;
      try {
        fs.mkdirSync(logDir, { recursive: true });
        fs.writeFileSync(tokenFile, JSON.stringify({ port, token, pid: process.pid, host: '127.0.0.1' }, null, 1));
        /* FIX ROUND 1 (W-2): the token file gets the protected
         * store's DACL discipline (SYSTEM+Admins on Windows,
         * 0600 off it) — it must not sit world-readable in
         * ProgramData while the flag is on. */
        const protector = deps.protector || require('./protected-store').createProtector({});
        const serr = protector.secureFile(tokenFile);
        if (serr) throw serr;
      } catch (e) {
        /* FIX ROUND 1 (W-2 wart): a failed token write must not
         * leave the listener bound with a token nobody knows —
         * close the server before propagating. */
        const s = server; server = null; port = 0;
        try { await new Promise((r) => s.close(r)); } catch {}
        /* TIER-(B) FIX 1 (CI run 7): the symmetric wart — a
         * SECURE failure (secureFile above) left the token
         * FILE in place pointing at the now-closed listener,
         * so the harness read a well-formed token file for a
         * port nothing would ever accept on again and got a
         * bare ECONNREFUSED with no host state attached. A
         * published token file must never outlive its
         * listener: remove it before propagating, so a
         * harness waiting on the file keeps waiting (and its
         * liveness check can name the dead host) instead of
         * connecting to a corpse port. */
        try { fs.unlinkSync(tokenFile); } catch {}
        try { log.log('ember-host: test-control token file write FAILED: ' + String((e && e.message) || e)); } catch {}
        throw e;
      }
      try { log.log('ember-host: test-control surface OPEN on 127.0.0.1:' + port + ' (EMBER2050_TEST=1; token file beside the host log)'); } catch {}
      return { port, tokenFile };
    },
    async stop() {
      if (!server) return;
      const s = server; server = null;
      await new Promise((r) => s.close(r));
      try { fs.unlinkSync(tokenFile); } catch {}
    },
  };
}

module.exports = { createTestControl, isTestMode, TOKEN_FILE_NAME };
