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
    if (method === 'test.methods') {
      return { methods: ['proc.*', 'tun.*', 'ovpn.*', 'wg.*', 'warp.*', 'lantern.*',
        'shell.log', 'mozilla.dashboard', 'mozilla.tokenPresent', 'test.ping', 'test.methods'] };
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
    if (req.headers['x-ember-test-token'] !== token) return send(401, { error: 'test-control: missing or wrong per-run token' });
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
      } catch (e) {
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
