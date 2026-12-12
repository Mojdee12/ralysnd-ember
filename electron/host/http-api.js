'use strict';
/* BUILD 2059 Phase 2 — the shipped HTTP API server.
 *
 * The transport edge that replaces the preload bridge
 * (windows-build-http-api-design.md, R-HTTP): main starts
 * ONE Node built-in `http` server (NO Express, D-26) in the
 * main process; the window loads the renderer from it over
 * loopback and the renderer reaches the host only through
 * fetch() to its own origin. Transport swap ONLY: every
 * route dispatches to the SAME hostCall / manager / inline
 * handler code the IPC handlers used — no host rewrite.
 *
 * Shape (MLM's Express-in-main shape, in Node http):
 *   - binds 127.0.0.1 ONLY, never localhost; preferred port
 *     35281 (the fixed-port block, converge.js
 *     EMBER_HTTP_API_PORT); PORT env overrides; EADDRINUSE
 *     on the preferred port retries with port 0 (random);
 *     the actual port is written to the port file beside the
 *     host log; a 15 s listen watchdog fails loudly.
 *   - static: serves renderer/ files; GET / (and
 *     /index.html) injects the per-process token as
 *     window.__EMBER_API_TOKEN__ (exact name — the renderer
 *     worker reads it). No secret is ever injected.
 *   - guard (R-HTTP §3.2 rule 4) on ALL /api/* routes and
 *     the WS upgrade: Host allowlist (port read from the
 *     socket, never a captured variable) + Origin check
 *     (absent Origin is fine for GET only, never for a
 *     state-changing request) + per-process token
 *     (crypto.randomBytes per process, never persisted,
 *     never logged) + JSON content-type on non-GET requests
 *     that carry a body (a bodiless DELETE/POST passes —
 *     the renderer's apiDelete shape carries no body and
 *     no Content-Type; T11 lock). The token is defence in
 *     depth only (any local process can read it from an
 *     unauthenticated GET /); the Host allowlist is the real
 *     anti-rebinding control.
 *   - response envelope (D-25): ALWAYS 200 with
 *     {ok:true, result} | {ok:false, error} for route
 *     results — a handler throw becomes {ok:false, error},
 *     never a bare 500. Guard refusals keep their HTTP
 *     status (401/403/415) with the same {ok:false, error}
 *     body; an unlisted route is 404 {ok:false, error}.
 *     The SSE route (J4) is the one exception to the JSON
 *     envelope: it streams text/event-stream per R-HTTP
 *     §2.5 P-2.
 *   - WS: a single /ws, upgrade-gated to that path only
 *     (every other upgrade is destroyed), token verified on
 *     upgrade via ?token=, messages are the existing
 *     {v:1, event, data} envelopes. proc.output lines are
 *     batched per 400 ms window (MLM's discipline); any
 *     other event flushes queued lines first so a proc.exit
 *     can never overtake its own output.
 *
 * SEPARATE from the test-control surface (D-10):
 * separate listener, separate token, closed route table —
 * this router never dispatches arbitrary method strings.
 * Test-control (host/test-control.js) is untouched.
 *
 * Plain-node smoke-testable: this module requires only
 * Node built-ins + host/converge.js (itself Electron-free).
 * All Electron / manager behaviour arrives via deps. */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EMBER_HTTP_API_PORT } = require('./converge');

const PREFERRED_PORT = EMBER_HTTP_API_PORT || 35281;
const PORT_FILE_NAME = 'ember2059-api.json';
const TOKEN_HEADER = 'x-ember-api-token';
const WS_PATH = '/ws';
const BODY_LIMIT_BYTES = 8 * 1024 * 1024; // transport cap (fetchText's 8 MiB); per-route caps live in the handlers
const LISTEN_WATCHDOG_MS = 15000;
const OUTPUT_BATCH_MS = 400; // MLM's BATCH_INTERVAL_MS
const SIGNIN_LONGPOLL_MS = 120000;
const KEEP_ALIVE_TIMEOUT_MS = 5000;
const HEADERS_TIMEOUT_MS = 60000;
/* stop() teardown bound (BUILD 2059 Phase 2 defense, CI run
 * 48367580715): 5 s — the same scale as KEEP_ALIVE_TIMEOUT_MS,
 * so stop() never waits longer than the server's own
 * idle-connection lifetime to close. */
const STOP_TEARDOWN_TIMEOUT_MS = 5000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function wsAccept(key) {
  return crypto.createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
}

/* sendFrame(socket, opcode, payload) — a single unmasked
 * server-side WS frame (FIN set). Opcodes: 1 text, 9 ping,
 * 10 pong, 8 close. */
function sendFrame(socket, opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode; header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode; header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  try { socket.write(Buffer.concat([header, payload])); } catch { /* dead socket — dropped by the close handler */ }
}

/* createHttpApi(deps) — deps: { log, rendererDir,
 * portFilePath, hostCall, tcpPing, fetchText,
 * mozillaDashboard, mozillaDashboardStream, mozillaValidate,
 * speedTest, dnsProbe, saveTextFile, saveDailyReport,
 * applyShortcutRoute, storeGet, storeSet, secretGet,
 * secretSet, secretHas, secretDelete, checkUpdates,
 * shellOpen, meta, setProtection, backupExport,
 * backupImport, writeEngineConfig, prepareMozillaData,
 * mozillaRecordedListen, mozillaAdoptRecordedListen,
 * mozillaCurrentBase, mozillaClearSignInStorage,
 * prepareLanternData, startSignInView, closeSignInViewById,
 * currentSignInViewId, waitSignInResult, windowMinimize,
 * windowMaximizeToggle, windowClose, windowIsMaximized,
 * windowStateSnapshot }.
 * Returns { start(), stop(), broadcast(ev), port }.
 * start() resolves { port, portFile } once listening. */
function createHttpApi(deps) {
  deps = deps || {};
  const log = deps.log || { log: () => {} };
  const rendererDir = path.resolve(deps.rendererDir || path.join(__dirname, '..', 'renderer'));
  const portFilePath = deps.portFilePath
    || path.join(require('os').tmpdir(), 'Ralysnd Ember', PORT_FILE_NAME);
  const token = crypto.randomBytes(24).toString('hex');
  let server = null;
  let port = 0;
  const clients = new Set(); // { socket, buf, fragments }
  let outputQueue = [];
  let outputTimer = null;

  function _log(line) { try { log.log(line); } catch {} }

  /* ---------- guard helpers (R-HTTP §3.2 rule 4) ---------- */
  function hostAllowed(req) {
    const host = String(req.headers.host || '');
    const localPort = req.socket && req.socket.localPort;
    return host === '127.0.0.1:' + localPort
      || host === 'localhost:' + localPort
      || host === '[::1]:' + localPort;
  }
  function originAllowed(req) {
    const origin = String(req.headers.origin || '');
    const localPort = req.socket && req.socket.localPort;
    return origin === 'http://127.0.0.1:' + localPort
      || origin === 'http://localhost:' + localPort;
  }
  function tokenMatches(presented) {
    const a = Buffer.from(String(presented || ''));
    const b = Buffer.from(token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  /* guard(req, {allowAbsentOrigin}) → null when the request
   * passes, else {code, error}. Token is required on every
   * guarded route; Origin must be present-and-allowed on
   * state-changing requests, may be absent on GET. */
  function guard(req, opts) {
    if (!hostAllowed(req)) return { code: 403, error: 'bad host' };
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!originAllowed(req)) return { code: 403, error: 'bad origin' };
    } else if (!(opts && opts.allowAbsentOrigin)) {
      return { code: 403, error: 'bad origin' };
    }
    if (!tokenMatches(req.headers[TOKEN_HEADER])) {
      return { code: 401, error: 'missing or invalid api token' };
    }
    return null;
  }
  function contentTypeIsJson(req) {
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    return ct === 'application/json';
  }
  /* BUILD 2059 Phase 2 (T11 lock): the 415 applies ONLY when a
   * body is present without application/json. A bodiless
   * request — the renderer's apiDelete shape (DELETE with no
   * body and no Content-Type) — has nothing to parse, so
   * demanding a JSON content-type for it 415s the renderer's
   * own calls. Body presence is read off the headers (a
   * positive Content-Length, or a chunked Transfer-Encoding);
   * the body itself is read after the guard. */
  function hasBody(req) {
    const len = Number(req.headers['content-length']);
    if (Number.isFinite(len) && len > 0) return true;
    return String(req.headers['transfer-encoding'] || '').toLowerCase().includes('chunked');
  }

  /* ---------- WS push channel ---------- */
  function sendToAll(ev) {
    const payload = Buffer.from(JSON.stringify(ev), 'utf8');
    for (const c of [...clients]) {
      if (c.closed) { clients.delete(c); continue; }
      sendFrame(c.socket, 1, payload);
    }
  }
  function flushOutput() {
    outputTimer = null;
    const q = outputQueue;
    outputQueue = [];
    for (const ev of q) sendToAll(ev);
  }
  /* broadcast(ev) — the ONE svc:event sink (main.js's
   * emitSvcEvent delegates here). proc.output lines batch
   * per 400 ms; any other event flushes queued lines first
   * so ordering (lines before their proc.exit) is kept. */
  function broadcast(ev) {
    if (ev && ev.event === 'proc.output') {
      outputQueue.push(ev);
      if (!outputTimer) {
        outputTimer = setTimeout(flushOutput, OUTPUT_BATCH_MS);
        if (typeof outputTimer.unref === 'function') outputTimer.unref();
      }
      return;
    }
    if (outputQueue.length) flushOutput();
    sendToAll(ev);
  }
  function handleWsFrame(client, fin, op, payload) {
    if (op === 9) { sendFrame(client.socket, 10, payload); return; } // ping → pong
    if (op === 8) { // close → echo close, then destroy
      try { sendFrame(client.socket, 8, Buffer.alloc(0)); } catch {}
      client.closed = true;
      try { client.socket.destroy(); } catch {}
      return;
    }
    if (op === 2) return; // binary: no client→server binary protocol; ignore
    if (op !== 1 && op !== 0) { // unknown opcode → protocol error close
      client.closed = true;
      try { client.socket.destroy(); } catch {}
      return;
    }
    // text / continuation: accumulate until FIN
    client.fragments.push(payload);
    if (!fin) return;
    const msg = Buffer.concat(client.fragments);
    client.fragments = [];
    /* The push channel is server→renderer only; a client
     * message is accepted and ignored (never dispatched). */
    void msg;
  }
  function parseWsFrames(client) {
    let buf = client.buf;
    for (;;) {
      if (buf.length < 2) break;
      const b0 = buf[0], b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const op = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) break;
        len = buf.readUInt16BE(2); off = 4;
      } else if (len === 127) {
        if (buf.length < 10) break;
        const hi = buf.readUInt32BE(2);
        if (hi !== 0) { client.closed = true; try { client.socket.destroy(); } catch {} return; } // > 4 GiB frame: refuse
        len = buf.readUInt32BE(6); off = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) break;
      let payload = buf.subarray(off + maskLen, off + maskLen + len);
      if (masked) {
        const mask = buf.subarray(off, off + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      }
      buf = buf.subarray(off + maskLen + len);
      handleWsFrame(client, fin, op, payload);
      if (client.closed) break;
    }
    client.buf = buf;
  }
  function onUpgrade(req, socket, head) {
    let url = null;
    try { url = new URL(String(req.url || ''), 'http://127.0.0.1'); } catch { socket.destroy(); return; }
    /* Only the push path upgrades — everything else is
     * destroyed (MLM server.js:52-56 shape). */
    if (url.pathname !== WS_PATH) { socket.destroy(); return; }
    if (!hostAllowed(req)) { socket.destroy(); return; }
    const origin = req.headers.origin;
    if (origin !== undefined && !originAllowed(req)) { socket.destroy(); return; }
    if (!tokenMatches(url.searchParams.get('token') || '')) { socket.destroy(); return; }
    const key = req.headers['sec-websocket-key'];
    if (!key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return; }
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + wsAccept(String(key)) + '\r\n\r\n');
    const client = { socket, buf: Buffer.alloc(0), fragments: [], closed: false };
    clients.add(client);
    socket.on('data', (chunk) => {
      if (client.closed) return;
      client.buf = Buffer.concat([client.buf, chunk]);
      try { parseWsFrames(client); } catch { client.closed = true; try { socket.destroy(); } catch {} }
      if (client.closed) clients.delete(client);
    });
    socket.on('close', () => { client.closed = true; clients.delete(client); });
    socket.on('error', () => { client.closed = true; clients.delete(client); });
    if (head && head.length) {
      client.buf = Buffer.concat([client.buf, head]);
      try { parseWsFrames(client); } catch { client.closed = true; try { socket.destroy(); } catch {} }
    }
    /* A fresh client learns the current window state at once
     * (the did-finish-load initial push can predate the
     * socket); the renderer still treats the push as the
     * single writer for the maximize glyph (FIX-ADV L5). */
    try {
      const snap = typeof deps.windowStateSnapshot === 'function' ? deps.windowStateSnapshot() : null;
      if (snap && typeof snap.maximized === 'boolean') {
        sendFrame(socket, 1, Buffer.from(JSON.stringify(
          { v: 1, event: 'win.maximized', data: { maximized: snap.maximized } }), 'utf8'));
      }
    } catch {}
  }

  /* ---------- HTTP plumbing ---------- */
  function sendJson(res, code, obj) {
    const body = JSON.stringify(obj == null ? null : obj);
    res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
    res.end(body);
  }
  const okResult = (result) => ({ ok: true, result: result === undefined ? null : result });
  const failResult = (e) => ({ ok: false, error: String((e && e.message) || e) });

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let raw = '';
      let tooBig = false;
      req.on('data', (c) => {
        if (tooBig) return;
        raw += c;
        if (raw.length > BODY_LIMIT_BYTES) {
          tooBig = true;
          try { req.destroy(); } catch {}
          reject(new Error('request body exceeds the 8 MiB cap'));
        }
      });
      req.on('end', () => { if (!tooBig) resolve(raw); });
      req.on('error', reject);
    });
  }

  /* ---------- static serving ---------- */
  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' });
    if (!hostAllowed(req)) return sendJson(res, 403, { ok: false, error: 'bad host' });
    let rel = pathname;
    try { rel = decodeURIComponent(pathname); } catch { return sendJson(res, 400, { ok: false, error: 'bad path' }); }
    if (rel.includes('\0')) return sendJson(res, 400, { ok: false, error: 'bad path' });
    const isIndex = rel === '/' || rel === '/index.html';
    /* BUILD 2063 (F-3): the two vendored QR libraries live in
     * node_modules beside renderer/ and lazy-load from
     * ../node_modules/... — over HTTP that resolves to
     * /node_modules/... here, which the renderer-only static
     * root 404d (QR image import could never load jsQR in
     * the shipped app; the probe caught it). Exact allowlist
     * only — no other path leaves renderer/. */
    const VENDORED = {
      '/node_modules/jsqr/dist/jsQR.js': ['jsqr', 'dist', 'jsQR.js'],
      '/node_modules/qrcode-generator/qrcode.js': ['qrcode-generator', 'qrcode.js'],
    };
    const vendored = VENDORED[rel];
    const file = isIndex
      ? path.join(rendererDir, 'index.html')
      : vendored
        ? path.join(rendererDir, '..', 'node_modules', ...vendored)
        : path.resolve(rendererDir, '.' + rel);
    if (!isIndex && !vendored && !(file === rendererDir || file.startsWith(rendererDir + path.sep))) {
      return sendJson(res, 404, { ok: false, error: 'not found' });
    }
    let data;
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) return sendJson(res, 404, { ok: false, error: 'not found' });
      data = fs.readFileSync(file);
    } catch { return sendJson(res, 404, { ok: false, error: 'not found' }); }
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'x-frame-options': 'DENY',
      'content-security-policy': "frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-cache',
      'content-length': 0, // set below (injection changes the length)
    };
    if (isIndex) {
      /* Token injection: the per-process token rides in the
       * served page as window.__EMBER_API_TOKEN__ (exact
       * name). No secret is ever injected. */
      const injection = '<script>window.__EMBER_API_TOKEN__=' + JSON.stringify(token) + ';</script>';
      let html = data.toString('utf8');
      html = html.includes('</head>')
        ? html.replace('</head>', injection + '</head>')
        : injection + html;
      const body = Buffer.from(html, 'utf8');
      headers['content-length'] = body.length;
      headers['cache-control'] = 'no-store';
      res.writeHead(200, headers);
      res.end(body);
      return;
    }
    headers['content-length'] = data.length;
    res.writeHead(200, headers);
    res.end(data);
  }

  /* ---------- route table (R-HTTP §2.2: 57 pre-2060 routes
   * + the sign-in long-poll fallback + BUILD 2060's 24
   * typed Mozilla routes, the ensure-core route and the 5
   * V2Ray routes = 87 entries) ----------
   * Handler ctx: { params, body }. A returned value becomes
   * {ok:true, result}; a throw becomes {ok:false, error}
   * (always HTTP 200, D-25). The J4 handler is the SSE
   * exception: it owns the response (sse: true). */
  /* ---------- BUILD 2060: typed Mozilla routes ----------
   * The arman driver (host/mozilla-arman-driver.js) is the
   * Mozilla core's typed client. Each POST /api/mozilla/<name>
   * below maps one driver method the renderer bridge needs,
   * with the method's arguments in the JSON body. The generic
   * dashboard + dashboard-stream routes stay (T8/T9 pin them;
   * diagnostics surface). The result shape is the OLD api()
   * shape {status, json, text}: a core HTTP error rides as
   * {status, json:{error}} and a dead core as {status:0,
   * error} — the renderer's bridge re-throws those as the
   * driver's own error classes (MozillaCoreApiError with
   * .statusCode, MozillaCoreUnavailable with .problem), so
   * the controller's error handling is unchanged. Methods
   * the controller never calls (settings, saveSettings,
   * connections, routing, exitCore, openFolder, logs) get NO
   * route — the host uses them in-process only. */
  function mozBody(c) { return (c && c.body && typeof c.body === 'object') ? c.body : {}; }
  async function mozillaTypedRoute(fn) {
    try {
      const api = await needFn('mozillaDriverApi')();
      const json = await fn(api);
      return { status: 200, json: json === undefined ? null : json };
    } catch (e) {
      if (e && typeof e.statusCode === 'number') {
        return { status: e.statusCode, json: { error: e.message || ('HTTP ' + e.statusCode) } };
      }
      if (e && e.name === 'MozillaCoreUnavailable') {
        return { status: 0, error: e.message || String(e) };
      }
      throw e;
    }
  }
  function needFn(name) {
    const fn = deps[name];
    if (typeof fn !== 'function') throw new Error('http-api: host dependency ' + name + ' is not wired');
    return fn;
  }
  async function lanternCallRoute(ctx) {
    const result = await needFn('hostCall')('lantern.call', ctx.body);
    if (result && typeof result.status === 'number' && result.status >= 400) {
      const snippet = result.body != null
        ? String(typeof result.body === 'string' ? result.body : JSON.stringify(result.body)).slice(0, 500)
        : '';
      throw new Error('Lantern daemon returned HTTP ' + result.status + ' for ' +
        String(ctx.body.method || '') + ' ' + String(ctx.body.path || '') +
        (snippet ? ': ' + snippet : ''));
    }
    return result;
  }
  const routes = [
    // A. proc.* — per-line stdin (D-28): one POST per config line, then stdin-close.
    { method: 'POST', pattern: ['api', 'proc', 'start'], run: (c) => needFn('hostCall')('proc.start', c.body) },
    { method: 'POST', pattern: ['api', 'proc', 'stop'], run: (c) => needFn('hostCall')('proc.stop', c.body) },
    { method: 'GET', pattern: ['api', 'proc', ':name', 'state'], run: (c) => needFn('hostCall')('proc.state', { name: c.params.name }) },
    { method: 'GET', pattern: ['api', 'proc', 'states'], run: () => needFn('hostCall')('proc.states', {}) },
    { method: 'POST', pattern: ['api', 'proc', ':name', 'stdin'], run: (c) => needFn('hostCall')('proc.write', { name: c.params.name, line: c.body.line }) },
    { method: 'POST', pattern: ['api', 'proc', ':name', 'stdin-close'], run: (c) => needFn('hostCall')('proc.close-stdin', { name: c.params.name }) },
    // B. tun.*
    { method: 'POST', pattern: ['api', 'tun', 'start'], run: (c) => needFn('hostCall')('tun.start', c.body) },
    { method: 'POST', pattern: ['api', 'tun', 'stop'], run: (c) => needFn('hostCall')('tun.stop', c.body) },
    { method: 'GET', pattern: ['api', 'tun', 'state'], run: () => needFn('hostCall')('tun.state', {}) },
    // F. lantern.* — the 6-entry allowlist lives in lantern-manager; a 7th pair is refused there.
    { method: 'POST', pattern: ['api', 'lantern', 'start'], run: (c) => needFn('hostCall')('lantern.start', c.body) },
    { method: 'POST', pattern: ['api', 'lantern', 'stop'], run: (c) => needFn('hostCall')('lantern.stop', {}) },
    { method: 'GET', pattern: ['api', 'lantern', 'state'], run: () => needFn('hostCall')('lantern.state', {}) },
    { method: 'GET', pattern: ['api', 'lantern', 'adapter-stats'], run: () => needFn('hostCall')('lantern.adapterStats', {}) }, // BUILD 2063 (H-6)
    { method: 'POST', pattern: ['api', 'lantern', 'call'], run: lanternCallRoute },
    /* BUILD 2059 Phase 3: GET /api/lantern/status is the
     * daemon-status alias over the same allowlisted pair
     * (GET /vpn/status) the renderer reaches through
     * lantern.call — same allowlist, same timeouts, no new
     * daemon surface. GET /api/lantern/logs tails the
     * daemon's own log file under %ProgramData%\Lantern\logs
     * (read-only; the prepare/repair contents fence is
     * untouched — this reads the daemon's diagnostics, never
     * the data dir's contents, and never writes). */
    { method: 'GET', pattern: ['api', 'lantern', 'status'], run: () => lanternCallRoute({ body: { method: 'GET', path: '/vpn/status', body: null } }) },
    { method: 'GET', pattern: ['api', 'lantern', 'logs'], run: () => needFn('lanternLogs')() },
    // H. killswitch.* — coverage is exactly v2ray + mozilla (resolveKillSwitchTarget).
    { method: 'POST', pattern: ['api', 'killswitch', 'arm'], run: (c) => needFn('hostCall')('killswitch.arm', c.body) },
    { method: 'POST', pattern: ['api', 'killswitch', 'disarm'], run: () => needFn('hostCall')('killswitch.disarm', {}) },
    { method: 'GET', pattern: ['api', 'killswitch', 'state'], run: () => needFn('hostCall')('killswitch.state', {}) },
    // I. shell log
    { method: 'POST', pattern: ['api', 'shell', 'log'], run: (c) => needFn('hostCall')('shell.log', c.body) },
    { method: 'GET', pattern: ['api', 'shell', 'log-tail'], run: () => needFn('hostCall')('shell.logTail', {}) },
    { method: 'POST', pattern: ['api', 'logs', 'clear'], run: async (c) => await needFn('clearServiceLog')(c.body || {}) },
    // J. network probes (J7 aetherProbe CUT with Aether)
    { method: 'POST', pattern: ['api', 'net', 'tcp-ping'], run: (c) => needFn('tcpPing')(c.body) },
    { method: 'POST', pattern: ['api', 'net', 'fetch-text'], run: (c) => needFn('fetchText')(c.body) },
    { method: 'POST', pattern: ['api', 'net', 'webdav'], run: (c) => needFn('webdav')(c.body) }, // BUILD 2063 (W-F): WebDAV backup transport
    { method: 'POST', pattern: ['api', 'mozilla', 'dashboard'], run: (c) => needFn('mozillaDashboard')(c.body) },
    { method: 'POST', pattern: ['api', 'mozilla', 'dashboard-stream'], sse: true, run: dashboardStreamRoute },
    /* BUILD 2060: the typed Mozilla routes (driver methods the
     * renderer bridge needs — see the helper above). */
    { method: 'POST', pattern: ['api', 'mozilla', 'ensure-core'], run: (c) => needFn('mozillaEnsureCore')(mozBody(c)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'status'], run: () => mozillaTypedRoute((api) => api.status()) },
    { method: 'POST', pattern: ['api', 'mozilla', 'accounts'], run: () => mozillaTypedRoute((api) => api.accounts()) },
    { method: 'POST', pattern: ['api', 'mozilla', 'test'], run: () => mozillaTypedRoute((api) => api.test()) },
    { method: 'POST', pattern: ['api', 'mozilla', 'retry'], run: () => mozillaTypedRoute((api) => api.retry()) },
    { method: 'POST', pattern: ['api', 'mozilla', 'restart-proxy'], run: () => mozillaTypedRoute((api) => api.restartProxy()) },
    { method: 'POST', pattern: ['api', 'mozilla', 'set-power'], run: (c) => mozillaTypedRoute((api) => api.setPower(mozBody(c).on === true)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'set-system-proxy'], run: (c) => mozillaTypedRoute((api) => api.setSystemProxy(mozBody(c).mode)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'activate-account'], run: (c) => mozillaTypedRoute((api) => api.activateAccount(mozBody(c).id)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'set-account-enabled'], run: (c) => mozillaTypedRoute((api) => api.setAccountEnabled(mozBody(c).id, mozBody(c).enabled === true)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'refresh-account'], run: (c) => mozillaTypedRoute((api) => api.refreshAccount(mozBody(c).id)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'remove-account'], run: (c) => mozillaTypedRoute((api) => api.removeAccount(mozBody(c).id)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'set-account-order'], run: (c) => mozillaTypedRoute((api) => api.setAccountOrder(mozBody(c).ids)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'start-signin-password'], run: (c) => mozillaTypedRoute((api) => api.startSignInPassword(mozBody(c).email, mozBody(c).password)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'start-signin-again'], run: (c) => mozillaTypedRoute((api) => api.startSignInAgain(mozBody(c).accountId)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'start-browser-signin-pkce'], run: () => mozillaTypedRoute((api) => api.startBrowserSignInPKCE()) },
    { method: 'POST', pattern: ['api', 'mozilla', 'signin-state'], run: (c) => mozillaTypedRoute((api) => api.signInState(mozBody(c).id)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'answer-signin'], run: (c) => mozillaTypedRoute((api) => api.answerSignIn(mozBody(c).id, mozBody(c).value)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'answer-browser-signin'], run: (c) => mozillaTypedRoute((api) => api.answerBrowserSignIn(mozBody(c).id, mozBody(c).result)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'cancel-signin'], run: (c) => mozillaTypedRoute((api) => api.cancelSignIn(mozBody(c).id)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'login-link'], run: () => mozillaTypedRoute((api) => api.loginLink()) },
    { method: 'POST', pattern: ['api', 'mozilla', 'locations'], run: () => mozillaTypedRoute((api) => api.locations()) },
    /* BUILD 2065 (arman servers_page _load): the chosen country
     * (proxy.country) for the Recommended/Fastest/country choice
     * rows. ONLY that field crosses to the renderer — the raw
     * config can carry relay secrets (privacy law).
     * BUILD 2066 (2065 strict Low A-M1, Moz-3 at the host
     * layer): a missing/malformed country REFUSES by name
     * instead of mapping to '' — '' is the real Recommended
     * choice, and faking it marked Recommended chosen (and
     * unchoosable, same-country no-op) when the core held
     * another country or none was readable. The renderer
     * settingsCountry() catch turns this refusal into null
     * (unknown, no marker). The contract values pass exactly:
     * '' Recommended, 'fastest', a two-letter country code
     * (core handleSetLocation: a country code, "fastest", or
     * "" for recommended); the core's REC/recommended aliases
     * normalize to '' as the Go config load does. The bad
     * value itself is never echoed (privacy law). */
    { method: 'POST', pattern: ['api', 'mozilla', 'settings'], run: () => mozillaTypedRoute(async (api) => {
      const config = await api.settings();
      let country = config && config.proxy && typeof config.proxy === 'object'
        ? config.proxy.country : undefined;
      if (typeof country !== 'string' ||
          !(country === '' || /^[A-Za-z]{2}$/.test(country) ||
            /^(fastest|rec|recommended)$/i.test(country))) {
        throw new Error('mozilla settings: proxy.country is missing or ' +
          'malformed — chosen location unknown (Moz-3), not Recommended');
      }
      if (/^(rec|recommended)$/i.test(country)) country = '';
      return { proxy: { country } };
    }) },
    { method: 'POST', pattern: ['api', 'mozilla', 'set-location'], run: (c) => mozillaTypedRoute((api) => api.setLocation(mozBody(c).country)) },
    { method: 'POST', pattern: ['api', 'mozilla', 'prepare-bootstrap'], run: (c) => mozillaTypedRoute((api) => api.prepareBootstrap(mozBody(c))) },
    { method: 'POST', pattern: ['api', 'mozilla', 'save-bootstrap-relay'], run: (c) => mozillaTypedRoute((api) => api.saveBootstrapRelay(mozBody(c).url, mozBody(c).key)) },
    /* BUILD 2060 (V2Ray): the five manager routes, exactly
     * the v2ray worker's §Integration patch — each forwards
     * to the v2ray-manager hostCall family. */
    { method: 'POST', pattern: ['api', 'v2ray', 'fetch-subscription'], run: (c) => needFn('hostCall')('v2ray.fetchSubscription', c.body) },
    { method: 'POST', pattern: ['api', 'v2ray', 'ping-profile'], run: (c) => needFn('hostCall')('v2ray.pingProfile', c.body) },
    { method: 'POST', pattern: ['api', 'v2ray', 'cancel-ping-run'], run: (c) => needFn('hostCall')('v2ray.cancelPingRun', c.body) },
    { method: 'POST', pattern: ['api', 'v2ray', 'ping-batch'], run: (c) => needFn('hostCall')('v2ray.pingBatch', c.body) },
    { method: 'POST', pattern: ['api', 'v2ray', 'ping-batch-state'], run: (c) => needFn('hostCall')('v2ray.pingBatchState', c.body) },
    { method: 'POST', pattern: ['api', 'v2ray', 'speed-test'], run: (c) => needFn('hostCall')('v2ray.speedTest', c.body) },
    { method: 'POST', pattern: ['api', 'v2ray', 'validate-config'], run: (c) => needFn('hostCall')('v2ray.validateConfig', c.body) },
    { method: 'POST', pattern: ['api', 'v2ray', 'stats'], run: (c) => needFn('hostCall')('v2ray.readStats', c.body) },
    /* BUILD 2064 (L-1): geo data status/update/reset — update
     * and reset are user-initiated Settings actions only. */
    { method: 'GET', pattern: ['api', 'geo', 'status'], run: () => needFn('hostCall')('geo.status', {}) },
    { method: 'POST', pattern: ['api', 'geo', 'update'], run: () => needFn('hostCall')('geo.update', {}) },
    { method: 'POST', pattern: ['api', 'geo', 'reset'], run: () => needFn('hostCall')('geo.reset', {}) },
    { method: 'POST', pattern: ['api', 'net', 'speed-test'], run: (c) => needFn('speedTest')(c.body) },
    { method: 'POST', pattern: ['api', 'net', 'fetch-text-via-socks'], run: (c) => needFn('fetchTextViaSocks')(c.body) },
    { method: 'POST', pattern: ['api', 'net', 'dns-probe'], run: (c) => needFn('dnsProbe')(c.body) },
    // K. store / secrets — K4 (secrets.get) implemented: the
    // post-cut renderer reads lanAuthPass + appLockPinHash.
    { method: 'GET', pattern: ['api', 'store'], run: () => needFn('storeGet')(undefined) },
    { method: 'GET', pattern: ['api', 'store', ':key'], run: (c) => needFn('storeGet')(c.params.key) },
    { method: 'PUT', pattern: ['api', 'store', ':key'], run: (c) => {
      if (!c.body || typeof c.body !== 'object' || !('value' in c.body)) throw new Error('PUT /api/store/:key needs {value}');
      return needFn('storeSet')(c.params.key, c.body.value);
    } },
    { method: 'GET', pattern: ['api', 'secrets'], run: () => needFn('secretKeys')() },
    { method: 'GET', pattern: ['api', 'secrets', ':key'], run: (c) => needFn('secretGet')(c.params.key) },
    { method: 'PUT', pattern: ['api', 'secrets', ':key'], run: (c) => {
      if (!c.body || typeof c.body !== 'object' || !('value' in c.body)) throw new Error('PUT /api/secrets/:key needs {value}');
      return needFn('secretSet')(c.params.key, c.body.value);
    } },
    /* BUILD 2062 FIX (C-3/C-2): bulk vault writes — one
     * read/modify/write per persist, not one full-vault rewrite
     * per key; bulk delete for dropped profiles' entries. */
    { method: 'POST', pattern: ['api', 'secrets', 'bulk'], run: (c) => {
      if (!c.body || typeof c.body !== 'object' || !c.body.entries || typeof c.body.entries !== 'object') throw new Error('POST /api/secrets/bulk needs {entries}');
      return needFn('secretSetMany')(c.body.entries);
    } },
    { method: 'POST', pattern: ['api', 'secrets', 'bulk-delete'], run: (c) => {
      if (!c.body || typeof c.body !== 'object' || !Array.isArray(c.body.keys)) throw new Error('POST /api/secrets/bulk-delete needs {keys}');
      return needFn('secretDeleteMany')(c.body.keys);
    } },
    { method: 'GET', pattern: ['api', 'secrets', ':key', 'exists'], run: (c) => ({ exists: needFn('secretHas')(c.params.key) }) },
    { method: 'DELETE', pattern: ['api', 'secrets', ':key'], run: (c) => needFn('secretDelete')(c.params.key) },
    // L. app / updater / shell / files (L9 regionhopDefaults CUT)
    { method: 'POST', pattern: ['api', 'updater', 'check'], run: () => needFn('checkUpdates')() },
    /* BUILD 2059 Phase 2 (T12 lock): shellOpen is ASYNC — the
     * object literal must AWAIT it. Returning the bare promise
     * enveloped {opened:<Promise>} serialised to {opened:{}}.
     * Audit (2026-12-09): every other route either returns its
     * dep's promise directly (onRequest awaits the run) or
     * wraps a SYNCHRONOUS dep (secretHas, closeSignInViewById,
     * mozillaRecordedListen, mozillaCurrentBase,
     * currentSignInViewId, windowMinimize/MaximizeToggle/
     * Close/IsMaximized, applyShortcutRoute, setProtection,
     * storeGet/Set, secretGet/Set/Delete, appMeta) — shell.open
     * was the only un-awaited async handler in the table. */
    { method: 'POST', pattern: ['api', 'shell', 'open'], run: async (c) => ({ opened: await needFn('shellOpen')(c.body.url) }) },
    { method: 'GET', pattern: ['api', 'meta'], run: () => needFn('meta')() },
    { method: 'POST', pattern: ['api', 'protection'], run: (c) => needFn('setProtection')(c.body.word) },
    { method: 'POST', pattern: ['api', 'reports', 'save-text'], run: (c) => needFn('saveTextFile')(c.body) },
    { method: 'POST', pattern: ['api', 'reports', 'daily'], run: (c) => needFn('saveDailyReport')(c.body) },
    { method: 'POST', pattern: ['api', 'backup', 'export'], run: (c) => needFn('backupExport')(c.body) },
    { method: 'POST', pattern: ['api', 'backup', 'import'], run: () => needFn('backupImport')() },
    { method: 'POST', pattern: ['api', 'engine-configs'], run: async (c) => ({ path: await needFn('writeEngineConfig')(c.body) }) },
    { method: 'DELETE', pattern: ['api', 'engine-configs', ':name'], run: async (c) => await needFn('deleteEngineConfig')({ name: c.params.name }) },
    { method: 'POST', pattern: ['api', 'shortcut'], run: (c) => ({ registered: needFn('applyShortcutRoute')(c.body) }) },
    // M. Mozilla data / sign-in (M10–M13 CUT with Psiphon/Aether)
    { method: 'POST', pattern: ['api', 'mozilla', 'prepare-data'], run: () => needFn('prepareMozillaData')() },
    { method: 'GET', pattern: ['api', 'mozilla', 'recorded-listen'], run: () => ({ listen: needFn('mozillaRecordedListen')() }) },
    { method: 'POST', pattern: ['api', 'mozilla', 'adopt-recorded-listen'], run: () => needFn('mozillaAdoptRecordedListen')() },
    { method: 'GET', pattern: ['api', 'mozilla', 'current-base'], run: () => ({ base: needFn('mozillaCurrentBase')() }) },
    { method: 'POST', pattern: ['api', 'mozilla', 'signin-view'], run: (c) => needFn('startSignInView')(c.body.url) },
    { method: 'POST', pattern: ['api', 'mozilla', 'signin-view', ':viewId', 'close'], run: (c) => ({ closed: needFn('closeSignInViewById')(Number(c.params.viewId)) }) },
    { method: 'GET', pattern: ['api', 'mozilla', 'signin-view', 'current'], run: () => ({ viewId: needFn('currentSignInViewId')() }) },
    { method: 'POST', pattern: ['api', 'mozilla', 'clear-signin-storage'], run: () => needFn('mozillaClearSignInStorage')().then((v) => ({ cleared: v })) },
    { method: 'GET', pattern: ['api', 'lantern', 'data-dir'], run: () => needFn('prepareLanternData')() },
    // M5 long-poll fallback (P-3): GET .../signin-view/:viewId/result
    { method: 'GET', pattern: ['api', 'mozilla', 'signin-view', ':viewId', 'result'], run: signInResultRoute },
    // N. window controls
    { method: 'POST', pattern: ['api', 'window', 'minimize'], run: () => { needFn('windowMinimize')(); return true; } },
    { method: 'POST', pattern: ['api', 'window', 'maximize-toggle'], run: () => ({ maximized: needFn('windowMaximizeToggle')() }) },
    { method: 'POST', pattern: ['api', 'window', 'close'], run: () => { needFn('windowClose')(); return true; } },
    { method: 'GET', pattern: ['api', 'window', 'maximized'], run: () => ({ maximized: needFn('windowIsMaximized')() }) },
  ];

  /* J4 — SSE dashboard stream (R-HTTP §2.5 P-2). The
   * confinement/token discipline is mozillaDashboard's
   * (same validator, same token attachment, GET/POST only).
   * A validation refusal is a whole JSON answer (no SSE).
   * On 200, NDJSON lines arrive as SSE data events
   * incrementally, then a final answer as a DISTINCT event
   * type (`event: final`). A non-200 answer arrives as
   * exactly ONE `event: final` carrying the whole
   * {status, json, text} object — zero line events. The
   * discriminator is the host's own framing, never payload
   * sniffing: a line event is always a stream line, a final
   * event is always the whole answer (M5 — the old numeric
   * `status` field sniff is retired on both sides). */
  /* BUILD 2060 (D-I2): the ping half of J4 — the driver's
   * pingLocationsLive streams the vendored core's raw
   * LocationPing lines; this route re-emits each as an SSE
   * data event and the driver's {done} resolution as the done
   * data line, then the final event — the renderer's view is
   * byte-identical to the old generic stream (T9 pins it).
   * A core HTTP error (e.g. the 409 no-pass refusal) rides
   * as exactly ONE final event with its status + json.error;
   * a dead core as {status:0, error}, which is what the
   * renderer's batch fallback keys on. */
  async function mozillaPingStreamRoute(ctx, req, res) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-content-type-options': 'nosniff',
    });
    const sendLine = (obj) => {
      try { res.write('data: ' + (typeof obj === 'string' ? obj : JSON.stringify(obj)) + '\n\n'); } catch {}
    };
    const sendFinal = (obj) => {
      try { res.write('event: final\ndata: ' + (typeof obj === 'string' ? obj : JSON.stringify(obj)) + '\n\n'); } catch {}
    };
    const body = (ctx.body && ctx.body.body && typeof ctx.body.body === 'object') ? ctx.body.body : {};
    const codes = Array.isArray(body.codes) ? body.codes : [];
    const fresh = body.fresh === true;
    let cancelPing = null;
    let clientGone = false;
    /* BUILD 2065 F2c (Moz-4): renderer Stop aborts its fetch;
     * the request/response close here must cancel the driver
     * fetch to the core, whose ctx then ends the measurement
     * and frees pingMu. Before, only the promise was kept and
     * the core measured on behind a UI that said Stop. */
    const onClientClose = () => {
      clientGone = true;
      if (cancelPing) { try { cancelPing(); } catch {} }
    };
    /* res 'close' only: req 'close' also fires when the request
     * body merely completed, which would cancel every ping. */
    if (res && typeof res.on === 'function') res.on('close', onClientClose);
    try {
      const api = await needFn('mozillaDriverApi')();
      const live = api.pingLocationsLive(codes, { fresh, onEvent: (loc) => { if (!clientGone) sendLine(loc); } });
      cancelPing = live.cancel;
      if (clientGone) onClientClose();
      const done = await live.promise;
      cancelPing = null; // settled: the res 'close' after end() must not cancel a finished ping
      if (clientGone) return;
      sendLine({ done: true, pinged_at: (done && done.pingedAt) || null, measured: (done && done.measured) || 0 });
      sendFinal({ status: 200, streamed: true });
    } catch (e) {
      if (clientGone) return; // Stop: client already gone, no final to send
      if (e && typeof e.statusCode === 'number') {
        sendFinal({ status: e.statusCode, json: { error: e.message || ('HTTP ' + e.statusCode) } });
      } else {
        sendFinal({ status: 0, error: String((e && e.message) || e) });
      }
    }
    try { res.end(); } catch {}
  }

  async function dashboardStreamRoute(ctx, req, res) {
    const validate = needFn('mozillaValidate');
    const v = validate(ctx.body, 'net:httpLocalStream', false);
    if (v.refusal) {
      sendJson(res, 200, okResult(v.refusal));
      return;
    }
    /* BUILD 2060 (D-I2): the ping path goes through the
     * driver (above); every other path keeps the generic
     * loopback stream. The validation above still guards
     * both (H1 refusals are whole answers, unchanged). */
    if (ctx.body && ctx.body.path === '/api/locations/ping') {
      return mozillaPingStreamRoute(ctx, req, res);
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-content-type-options': 'nosniff',
    });
    const sendLine = (obj) => {
      try { res.write('data: ' + (typeof obj === 'string' ? obj : JSON.stringify(obj)) + '\n\n'); } catch {}
    };
    /* The final/whole answer rides its own event type so the
     * client never has to sniff a payload field to tell it
     * from a stream line (M5). */
    const sendFinal = (obj) => {
      try { res.write('event: final\ndata: ' + (typeof obj === 'string' ? obj : JSON.stringify(obj)) + '\n\n'); } catch {}
    };
    try {
      const result = await needFn('mozillaDashboardStream')(ctx.body, (line) => sendLine(line));
      if (result && result.streamed) sendFinal({ status: 200, streamed: true });
      else sendFinal(result == null ? { status: 0, error: 'empty dashboard stream answer' } : result);
    } catch (e) {
      sendFinal({ status: 0, error: String((e && e.message) || e) });
    }
    try { res.end(); } catch {}
  }

  /* M5 long-poll fallback: resolves when the view settles
   * ({viewId, result}), {viewId, pending:true} on the
   * 120 s re-poll timeout, or an honest error for an
   * unknown/expired view id. The renderer treats a body with
   * pending === true as "still waiting" — the timeout shape
   * must carry that marker, never a bare settled:false. */
  async function signInResultRoute(ctx) {
    const viewId = Number(ctx.params.viewId);
    if (!Number.isInteger(viewId) || viewId <= 0) throw new Error('bad sign-in view id');
    const r = await needFn('waitSignInResult')(viewId, SIGNIN_LONGPOLL_MS);
    if (r.unknown) throw new Error('unknown or expired sign-in view ' + viewId);
    if (!r.settled) return { viewId, pending: true };
    return { viewId, result: r.result === undefined ? null : r.result };
  }

  function matchRoute(method, pathname) {
    const segs = pathname.split('/').filter((s) => s !== '');
    for (const r of routes) {
      if (r.method !== method || r.pattern.length !== segs.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        const pat = r.pattern[i];
        /* L1: a malformed escape in a path segment (%ZZ, a
         * bare %) makes decodeURIComponent throw — out of
         * onRequest's handler try, that used to kill the
         * request with no answer at all. A bad segment is a
         * 400, never a hang. */
        if (pat.startsWith(':')) {
          try { params[pat.slice(1)] = decodeURIComponent(segs[i]); }
          catch { return { badPath: true }; }
        } else if (pat !== segs[i]) { ok = false; break; }
      }
      if (ok) return { route: r, params };
    }
    return null;
  }

  async function onRequest(req, res) {
    let url = null;
    try { url = new URL(String(req.url || '/'), 'http://127.0.0.1'); } catch {
      return sendJson(res, 400, { ok: false, error: 'bad url' });
    }
    const pathname = url.pathname;
    if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);
    const isGet = req.method === 'GET';
    const g = guard(req, { allowAbsentOrigin: isGet });
    if (g) return sendJson(res, g.code, { ok: false, error: g.error });
    const matched = matchRoute(req.method, pathname);
    if (matched && matched.badPath) return sendJson(res, 400, { ok: false, error: 'bad path' });
    if (!matched) return sendJson(res, 404, { ok: false, error: 'not found' });
    if (!isGet && hasBody(req) && !contentTypeIsJson(req)) {
      return sendJson(res, 415, { ok: false, error: 'content-type must be application/json' });
    }
    let body = {};
    if (!isGet) {
      let raw = '';
      try { raw = await readBody(req); }
      catch (e) { return sendJson(res, 400, { ok: false, error: String((e && e.message) || e) }); }
      if (raw.trim() !== '') {
        try { body = JSON.parse(raw); }
        catch { return sendJson(res, 400, { ok: false, error: 'body is not JSON' }); }
      }
    }
    const ctx = { params: matched.params, body: body == null ? {} : body };
    try {
      if (matched.route.sse) {
        await matched.route.run(ctx, req, res);
        return;
      }
      const result = await matched.route.run(ctx);
      sendJson(res, 200, okResult(result));
    } catch (e) {
      if (!res.writableEnded) {
        try { sendJson(res, 200, failResult(e)); } catch {}
      }
    }
  }

  /* ---------- start / stop ---------- */
  function forcedPort() {
    const p = Number(process.env.PORT);
    return Number.isInteger(p) && p >= 1 && p <= 65535 ? p : 0;
  }
  function writePortFile() {
    try {
      fs.mkdirSync(path.dirname(portFilePath), { recursive: true });
      fs.writeFileSync(portFilePath, JSON.stringify({ port, host: '127.0.0.1', pid: process.pid }, null, 1));
    } catch (e) {
      _log('ember-host: HTTP API port file write FAILED: ' + String((e && e.message) || e) +
        ' — the server still listens on 127.0.0.1:' + port);
    }
  }
  async function start() {
    if (server) return { port, portFile: portFilePath };
    const preferred = forcedPort() || PREFERRED_PORT;
    server = http.createServer(onRequest);
    /* keepAliveTimeout/headersTimeout discipline (D-07):
     * headersTimeout stays above keepAliveTimeout; the
     * request timeout is disabled — the longest legitimate
     * requests (Lantern connect via F4, up to 300 s; the
     * Mozilla ping stream, up to 150 s; the sign-in
     * long-poll, 120 s) must never be cut by a transport
     * default. */
    server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
    server.headersTimeout = HEADERS_TIMEOUT_MS;
    server.requestTimeout = 0;
    server.on('upgrade', onUpgrade);
    server.on('clientError', (_err, socket) => {
      try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch {}
      try { socket.destroy(); } catch {}
    });
    server.on('error', (e) => {
      _log('ember-host: HTTP API server error: ' + String((e && e.message) || e));
    });
    const listenOnce = (p) => new Promise((resolve, reject) => {
      const onErr = (e) => { server.removeListener('listening', onOk); reject(e); };
      const onOk = () => { server.removeListener('error', onErr); resolve(); };
      server.once('error', onErr);
      server.once('listening', onOk);
      server.listen(p, '127.0.0.1');
    });
    let watchdog = null;
    const watchdogPromise = new Promise((_resolve, reject) => {
      watchdog = setTimeout(() => reject(new Error(
        'HTTP API server listen timed out after ' + (LISTEN_WATCHDOG_MS / 1000) + ' s')), LISTEN_WATCHDOG_MS);
      if (typeof watchdog.unref === 'function') watchdog.unref();
    });
    try {
      try {
        await Promise.race([listenOnce(preferred), watchdogPromise]);
      } catch (e) {
        if (e && e.code === 'EADDRINUSE' && preferred !== 0) {
          _log('ember-host: HTTP API preferred port ' + preferred + ' is in use — falling back to a random loopback port');
          await Promise.race([listenOnce(0), watchdogPromise]);
        } else {
          throw e;
        }
      }
    } finally {
      if (watchdog) clearTimeout(watchdog);
    }
    port = server.address().port;
    writePortFile();
    _log('ember-host: HTTP API server listening on 127.0.0.1:' + port +
      (port === preferred ? '' : ' (preferred ' + preferred + ' was in use)') +
      '; port file ' + portFilePath);
    return { port, portFile: portFilePath };
  }
  async function stop() {
    if (outputTimer) { clearTimeout(outputTimer); outputTimer = null; }
    outputQueue = [];
    for (const c of [...clients]) {
      clients.delete(c);
      try { c.socket.destroy(); } catch {}
    }
    if (!server) return;
    const s = server;
    server = null;
    port = 0;
    /* Teardown guard (BUILD 2059 Phase 2 defense, CI run
     * 48367580715): server.close() waits for every connection
     * with a request in progress, so one stalled client
     * (partial headers — measured hanging >=30 s unpatched;
     * or an in-flight long-poll/SSE, up to 120–300 s) stalls
     * stop() indefinitely. closeAllConnections() (Node 18.2+,
     * guarded for absence) destroys every open socket first,
     * and the close is raced against STOP_TEARDOWN_TIMEOUT_MS,
     * which force-closes whatever is left — so stop() ALWAYS
     * resolves promptly. An idle keep-alive socket does not
     * stall close() (measured 1 ms) but leaks undestroyed;
     * closeAllConnections() fixes that leak too. The WS
     * clients above are destroyed first, as before; start(),
     * routing and all other behaviour are unchanged. */
    try { if (typeof s.closeAllConnections === 'function') s.closeAllConnections(); } catch {}
    await Promise.race([
      new Promise((r) => { try { s.close(r); } catch { r(); } }),
      new Promise((r) => {
        const t = setTimeout(() => {
          try { if (typeof s.closeAllConnections === 'function') s.closeAllConnections(); } catch {}
          r();
        }, STOP_TEARDOWN_TIMEOUT_MS);
        if (typeof t.unref === 'function') t.unref();
      }),
    ]);
    try { fs.unlinkSync(portFilePath); } catch {}
  }

  return {
    start, stop, broadcast,
    get port() { return port; },
    get portFile() { return portFilePath; },
  };
}

module.exports = { createHttpApi, EMBER_HTTP_API_PORT: PREFERRED_PORT, PORT_FILE_NAME };
