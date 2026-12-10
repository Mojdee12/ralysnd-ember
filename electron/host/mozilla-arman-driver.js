'use strict';

/**
 * Mozilla host driver — armanlife/firefox-vpn-client, ported to Node.
 *
 * SOURCE: armanlife/firefox-vpn-client @ feb27ff ("1.0.21"), primary reference
 * ~/workspace/ember-app/mozilla-ref/arman. Full delta table:
 * ~/workspace/ember-app/build2060-mozilla-delta.md (BLOCKING GATE).
 *
 * Every function below maps to a named Dart function in the arman sources.
 * The one systematic change is the language: Dart/Flutter -> Node/CommonJS.
 * No arman Electron host exists, so the port is a translation, not a paste.
 * Behaviour (endpoints, bodies, timeouts, ordering, error words) is copied
 * exactly; each function carries its arman anchor in its comment.
 *
 * DELIBERATE NON-COPIES (see delta study §3 for the reason each):
 * - arman HEAD's session-token browser sign-in (POST /api/signin/browser +
 *   sign-in proxy) is FORBIDDEN by flow-contract G1: the vendored core has no
 *   such route and speaks the PKCE-code contract instead. The PKCE start +
 *   answer are implemented (startBrowserSignInPKCE / answerBrowserSignIn).
 * - autoConnect() and autostart are NOT implemented (standing law: defaults
 *   OFF; the owner reported unwanted auto-connect as a PC problem).
 * - delay(), usage(), backup, WARP, edges, relay test, upstream-proxy test,
 *   update download/install, runningPrograms, testDns, testDestination,
 *   routing update, flags: arman-HEAD-only routes absent from the vendored
 *   core. Listed in ARMAN_HEAD_ONLY_NOT_IN_VENDORED_CORE below.
 *
 * PRIVACY: no telemetry, no activity/destination logging. The driver talks
 * only to 127.0.0.1 (the core dashboard). Tokens, passwords, codes and
 * user data are never logged and never returned to the renderer.
 * English strings only; Latin digits only.
 */

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');

// ---------------------------------------------------------------------------
// Credit (owner order 2026-12-10 ~16:12: armanlife's name visible in the app)
// ---------------------------------------------------------------------------

const MOZILLA_CREDIT = Object.freeze({
  engine: 'Mozilla',
  source: 'armanlife/firefox-vpn-client',
  commit: 'feb27ff',
  licence: 'GPL-3.0',
  text: 'Mozilla VPN engine by armanlife — firefox-vpn-client',
});

// arman: core_api.dart CoreLocator constants + CoreApi timeout classes.
const MOZILLA_ARMAN = Object.freeze({
  tokenFile: 'local-api.token',
  configFile: 'config.json',
  defaultListen: '127.0.0.1:10820',
  defaultPort: 10820,
  defaultSocksPort: 10810,
  timeoutNormalMs: 10 * 1000,
  timeoutSlowMs: 60 * 1000,
  timeoutSlowestMs: 150 * 1000,
  // Binary names are Ember's renames of arman's (arman: 'arman-vpn-core.exe' /
  // 'arman-vpn-tun.exe'). Path shape (folder 'core' beside the app exe) is
  // arman's (core_process.dart:53-65 executableFrom). Delta study P-8 / U-1.
  coreExeName: 'firefox-vpn-core.exe',
  tunExeName: 'firefox-vpn-tun.exe',
  coreFolder: 'core',
  // arman: core_process.dart:165-167 — argv is exactly this.
  coreArgv: Object.freeze(['-app', '-data-dir']),
});

// ---------------------------------------------------------------------------
// Errors (arman: core_api.dart CoreProblem / CoreUnavailable / CoreApiException)
// ---------------------------------------------------------------------------

class MozillaCoreUnavailable extends Error {
  constructor(problem, detail) {
    super(detail ? `${problem}: ${detail}` : problem);
    this.name = 'MozillaCoreUnavailable';
    // One of: starting | notAnswering | refused | portInUse | noCore | exited
    this.problem = problem;
    this.detail = detail || '';
  }
}

class MozillaCoreApiError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'MozillaCoreApiError';
    this.statusCode = statusCode;
    this.message = message;
  }
}

// ---------------------------------------------------------------------------
// Port helpers (arman: app/lib/core/ports.dart — isFree / findFreePort /
// portOf / withPort; the Dart file was read for these four names only)
// ---------------------------------------------------------------------------

function portOf(listen) {
  if (typeof listen !== 'string') return null;
  const colon = listen.lastIndexOf(':');
  if (colon < 0) return null;
  const port = Number.parseInt(listen.slice(colon + 1), 10);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

function withPort(listen, port) {
  const base = typeof listen === 'string' ? listen : '';
  const colon = base.lastIndexOf(':');
  const host = colon < 0 ? base : base.slice(0, colon);
  return `${host || '127.0.0.1'}:${port}`;
}

// Bind-test: on Windows a refused loopback connect costs ~2 s; a bind test
// answers at once (arman: core_process.dart:72-84 connect() comment).
function isFreePort(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

async function findFreePort(fromPort) {
  let port = fromPort || MOZILLA_ARMAN.defaultPort;
  for (let i = 0; i < 200; i += 1) {
    if (await isFreePort(port)) return port; // eslint-disable-line no-await-in-loop
    port += 1;
  }
  throw new MozillaCoreUnavailable('portInUse', `no free port above ${fromPort}`);
}

// ---------------------------------------------------------------------------
// CoreLocator (arman: core_api.dart CoreLocator)
// ---------------------------------------------------------------------------

class MozillaCoreLocator {
  // arman: core_api.dart:131-143 dataDir / dataDirFor. Windows branch only:
  // '<exeDir>/user-data'. '--data-dir=<path>' wins.
  static dataDirFor({ args = [], exeDir = '' } = {}) {
    for (const a of args) {
      if (a.startsWith('--data-dir=')) return a.slice('--data-dir='.length);
    }
    return path.join(exeDir, 'user-data');
  }

  // arman: core_api.dart:168-183 listenUri. Wildcard host -> 127.0.0.1.
  static listenUri(listen) {
    let host = '';
    let port = MOZILLA_ARMAN.defaultPort;
    if (typeof listen === 'string' && listen.length > 0) {
      const colon = listen.lastIndexOf(':');
      if (colon < 0) {
        host = listen;
      } else {
        host = listen.slice(0, colon);
        const parsed = Number.parseInt(listen.slice(colon + 1), 10);
        if (Number.isInteger(parsed)) port = parsed;
      }
    }
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    if (host === '' || host === '0.0.0.0' || host === '::') host = '127.0.0.1';
    return `http://${host}:${port}`;
  }

  // arman: core_api.dart:185-193 dashboardListen. Missing/corrupt -> default.
  static async dashboardListen(dataDir) {
    const config = await MozillaCoreLocator._readConfig(dataDir);
    if (config && config.dashboard && typeof config.dashboard.listen === 'string'
      && config.dashboard.listen.length > 0) {
      return config.dashboard.listen;
    }
    return MOZILLA_ARMAN.defaultListen;
  }

  // arman: core_api.dart:196-213 setDashboardListen. Every other field kept.
  static async setDashboardListen(dataDir, listen) {
    const config = (await MozillaCoreLocator._readConfig(dataDir)) || {};
    if (!config.dashboard || typeof config.dashboard !== 'object') config.dashboard = {};
    config.dashboard.listen = listen;
    const file = path.join(dataDir, MOZILLA_ARMAN.configFile);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  }

  // arman: core_api.dart:148-166 locate. Missing/empty token -> notAnswering.
  static async locate(dataDir, listenOverride) {
    const tokenPath = path.join(dataDir, MOZILLA_ARMAN.tokenFile);
    let token;
    try {
      token = (await fs.promises.readFile(tokenPath, 'utf8')).trim();
    } catch {
      throw new MozillaCoreUnavailable('notAnswering', tokenPath);
    }
    if (!token) throw new MozillaCoreUnavailable('notAnswering', tokenPath);
    const listen = listenOverride || (await MozillaCoreLocator.dashboardListen(dataDir));
    return { baseUri: MozillaCoreLocator.listenUri(listen), token };
  }

  static async _readConfig(dataDir) {
    try {
      const text = await fs.promises.readFile(
        path.join(dataDir, MOZILLA_ARMAN.configFile), 'utf8');
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// CoreApi (arman: core_api.dart CoreApi)
// ---------------------------------------------------------------------------

// arman-HEAD-only routes ABSENT from the vendored core (delta study §2/§3.10).
// NOT implemented: calling one would 404 against the shipped core.
//   POST /api/signin/browser (+ /api/signin/browser/proxy) — session-token
//     sign-in, FORBIDDEN by flow-contract G1 (core_api.dart:311-339)
//   POST /api/delay (core_api.dart:390) — no vendored route
//   GET/DELETE /api/usage (core_api.dart:458-466)
//   GET /api/backup, POST /api/backup/inspect|import
//   GET /api/warp, POST /api/warp/test|clear — WARP is Android-only in v2060
//   GET /api/edges — POST /api/relay/test — POST /api/upstream-proxy/test
//   POST /api/update/download|install — updater is a separate workstream
//   GET /api/tun/programs — POST /api/dns/test — POST /api/routing/test
//   POST /api/routing/update — GET /flags/{code}.svg
const ARMAN_HEAD_ONLY_NOT_IN_VENDORED_CORE = Object.freeze([
  'POST /api/signin/browser',
  'POST /api/signin/browser/proxy',
  'DELETE /api/signin/browser/proxy',
  'POST /api/delay',
  'GET /api/usage',
  'DELETE /api/usage',
  'GET /api/backup',
  'POST /api/backup/inspect',
  'POST /api/backup/import',
  'GET /api/warp',
  'POST /api/warp/test',
  'POST /api/warp/clear',
  'GET /api/edges',
  'POST /api/relay/test',
  'POST /api/upstream-proxy/test',
  'POST /api/update/download',
  'POST /api/update/install',
  'GET /api/tun/programs',
  'POST /api/dns/test',
  'POST /api/routing/test',
  'POST /api/routing/update',
  'GET /flags/{code}.svg',
]);

function encodeSegment(s) {
  return encodeURIComponent(String(s));
}

class MozillaCoreApi {
  constructor(endpoint) {
    this.endpoint = endpoint; // { baseUri, token }
  }

  static async locate(dataDir) {
    return new MozillaCoreApi(await MozillaCoreLocator.locate(dataDir));
  }

  // arman: core_api.dart:227-240 _json + :739-742 (the 415 rule, quoted in the
  // delta study T-1): "The core takes a state change only as JSON (415
  // otherwise), so every request but a read carries a body, {} when it has
  // none." Every request carries X-Local-Token; loopback is direct by
  // definition (no proxy is configured anywhere in this driver).
  async _json(method, reqPath, body, timeoutMs = MOZILLA_ARMAN.timeoutNormalMs) {
    const url = this.endpoint.baseUri.replace(/\/$/, '') + reqPath;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = {
        'X-Local-Token': this.endpoint.token,
        Accept: 'application/json',
      };
      let payload = null;
      // GET sends no body; every other method sends a JSON body, {} if none.
      if (method !== 'GET') {
        payload = body === undefined || body === null ? {} : body;
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(url, {
        method,
        headers,
        body: payload === null ? undefined : JSON.stringify(payload),
        signal: controller.signal,
        redirect: 'manual',
      });
      const text = await res.text();
      let decoded = null;
      if (text) {
        try {
          decoded = JSON.parse(text);
        } catch {
          throw new MozillaCoreUnavailable('notAnswering', 'unreadable answer');
        }
      }
      if (res.status >= 400) {
        const message = decoded && typeof decoded.error === 'string'
          ? decoded.error
          : `HTTP ${res.status}`;
        throw new MozillaCoreApiError(res.status, message);
      }
      return decoded && typeof decoded === 'object' ? decoded : {};
    } catch (err) {
      if (err instanceof MozillaCoreApiError || err instanceof MozillaCoreUnavailable) throw err;
      if (err && err.name === 'AbortError') {
        throw new MozillaCoreUnavailable('notAnswering', `${this.endpoint.baseUri}: timeout`);
      }
      throw new MozillaCoreUnavailable('notAnswering', `${this.endpoint.baseUri}: ${err.message || err}`);
    } finally {
      clearTimeout(timer);
    }
  }

  // --- status / accounts (arman: core_api.dart:243-266) ---
  status() { return this._json('GET', '/api/status'); }
  accounts() { return this._json('GET', '/api/accounts'); }
  test() { return this._json('POST', '/api/test', {}, MOZILLA_ARMAN.timeoutSlowMs); }
  restartProxy() { return this._json('POST', '/api/proxy/restart', {}); }
  activateAccount(id) { return this._json('POST', `/api/accounts/${encodeSegment(id)}/activate`, {}); }
  setAccountEnabled(id, enabled) {
    return this._json('POST', `/api/accounts/${encodeSegment(id)}/enabled`, { enabled });
  }
  refreshAccount(id) {
    return this._json('POST', `/api/accounts/${encodeSegment(id)}/refresh`, {}, MOZILLA_ARMAN.timeoutSlowMs);
  }
  // DELETE carries the {} JSON body too — the 415 rule (2052 culprit 2).
  removeAccount(id) { return this._json('DELETE', `/api/accounts/${encodeSegment(id)}`); }
  setAccountOrder(ids) { return this._json('POST', '/api/accounts/order', { ids }); }

  // --- sign-in (arman: core_api.dart:300-357; signin_dialog.dart) ---
  // Password mode: the password goes only to the core on loopback; the
  // driver keeps no copy (core_api.dart:300-307).
  startSignInPassword(email, password) {
    return this._json('POST', '/api/signin', { email, password });
  }
  // Re-sign-in with the stored password; 409 when the core has none.
  startSignInAgain(accountId) {
    return this._json('POST', '/api/signin', { account_id: accountId });
  }
  // EMBER PKCE browser start (frozen contract, flow-contract §2 Step 1).
  // NOT arman's session-token startBrowserSignIn (forbidden, G1).
  startBrowserSignInPKCE() {
    return this._json('POST', '/api/signin', { browser: true });
  }
  signInState(id) { return this._json('GET', `/api/signin/${encodeSegment(id)}`); }
  answerSignIn(id, value) {
    return this._json('POST', `/api/signin/${encodeSegment(id)}`, { value });
  }
  // EMBER PKCE browser answer (frozen contract, flow-contract §2 Step 3):
  // {code, state} on success, {error} when FxA returned one.
  answerBrowserSignIn(id, result) {
    const body = result && result.error
      ? { error: result.error }
      : { code: result.code, state: result.state };
    return this._json('POST', `/api/signin/${encodeSegment(id)}/browser`, body);
  }
  // DELETE carries the {} JSON body — the 415 rule. Called ONLY on a
  // deliberate user act (delta study S-5); never on start/poll/error.
  cancelSignIn(id) { return this._json('DELETE', `/api/signin/${encodeSegment(id)}`); }

  // --- settings / system proxy / power (arman: core_api.dart:360-415) ---
  async settings() {
    const view = await this._json('GET', '/api/settings');
    if (!view || typeof view.config !== 'object') {
      throw new MozillaCoreApiError(500, 'settings without config');
    }
    return view.config;
  }
  saveSettings(config) { return this._json('PUT', '/api/settings', { config }); }
  setSystemProxy(mode) { return this._json('POST', '/api/system-proxy', { mode }); }
  setPower(on) { return this._json('POST', '/api/power', { on }); }
  // NOTE: autoConnect() ({on:true, auto:true}) is DELIBERATELY ABSENT.
  // Standing law: auto-connect defaults OFF (delta study G-3).
  retry() { return this._json('POST', '/api/retry', {}); }
  exitCore() { return this._json('POST', '/api/app/exit', {}); }
  openFolder() { return this._json('POST', '/api/open-folder', {}); }

  // --- dashboard link, diagnostics only (arman: core_api.dart:389) ---
  async loginLink() {
    const answer = await this._json('POST', '/api/session/link', {});
    const linkPath = answer && answer.path;
    if (typeof linkPath !== 'string' || linkPath.length === 0) {
      throw new MozillaCoreUnavailable('notAnswering', 'no sign-in link');
    }
    return this.endpoint.baseUri.replace(/\/$/, '') + linkPath;
  }

  // --- locations (arman: core_api.dart:537-538, 629-631) ---
  locations() { return this._json('GET', '/api/locations'); }
  setLocation(country) { return this._json('POST', '/api/location', { country }); }

  // --- bootstrap (EMBER-ONLY routes, vendored core; arman has no bootstrap:
  // delta study §3.5 B-1). ONLY {socks} or {relay:true} is ever sent; a bare
  // {} is NEVER sent — the core refuses it with 400 (delta2049 D2).
  prepareBootstrap(body) {
    return this._json('POST', '/api/bootstrap/prepare', body, MOZILLA_ARMAN.timeoutSlowMs);
  }
  saveBootstrapRelay(url, key) {
    return this._json('POST', '/api/bootstrap/relay', { url, key });
  }

  // --- ping, streamed (arman: core_api.dart:551-627 pingLocationsLive) ---
  // Request shape verbatim: {codes, fresh, stream:true}, separate
  // connection, closing it stops the test in the core.
  // EVENT SHAPE: the VENDORED core streams each LocationPing as a RAW JSON
  // object and ends with {"done":true,"pinged_at","measured"} (vendored
  // dashboard_api.go handleLocationPing). Arman HEAD instead envelopes
  // {type:"start"|"location"|"result"|"error"} — accepted defensively below,
  // but the primary shape is the vendored one (delta study §5-D1).
  // onEvent(location) is called per location as its result lands.
  // Resolves {done:true, pingedAt, measured} on stream end.
  // cancel() aborts the fetch (closes the connection, stops the test).
  pingLocationsLive(codes, { fresh = false, onEvent = null } = {}) {
    const controller = new AbortController();
    const startedAt = Date.now();
    const overallTimer = setTimeout(() => controller.abort(), MOZILLA_ARMAN.timeoutSlowestMs);
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(overallTimer);
      return value;
    };
    const run = (async () => {
      const url = `${this.endpoint.baseUri.replace(/\/$/, '')}/api/locations/ping`;
      let res;
      try {
        // arman: .timeout(_normal) to open the request.
        const openTimer = setTimeout(() => controller.abort(), MOZILLA_ARMAN.timeoutNormalMs);
        try {
          res = await fetch(url, {
            method: 'POST',
            headers: {
              'X-Local-Token': this.endpoint.token,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ codes, fresh, stream: true }),
            signal: controller.signal,
            redirect: 'manual',
          });
        } finally {
          clearTimeout(openTimer);
        }
      } catch (err) {
        if (err && err.name === 'AbortError') {
          throw new MozillaCoreUnavailable('notAnswering', `${this.endpoint.baseUri}: timeout`);
        }
        throw new MozillaCoreUnavailable('notAnswering', `${this.endpoint.baseUri}: ${err.message || err}`);
      }
      if (res.status !== 200) {
        const text = await res.text().catch(() => '');
        let message = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(text);
          if (parsed && typeof parsed.error === 'string') message = parsed.error;
        } catch { /* Not JSON: the status says enough. */ }
        throw new MozillaCoreApiError(res.status, message);
      }
      if (!res.body) return finish({ done: true, pingedAt: null, measured: 0 });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let measured = 0;
      let pingedAt = null;
      try {
        for (;;) {
          // arman: .timeout(_slow) between records — one location tried a
          // second time gives up within a minute.
          const readPromise = reader.read();
          let lineTimer = null;
          const lineTimeout = new Promise((_, reject) => {
            lineTimer = setTimeout(() => reject(new Error('ping line timeout')), MOZILLA_ARMAN.timeoutSlowMs);
          });
          const { done, value } = await Promise.race([readPromise, lineTimeout])
            .finally(() => { if (lineTimer !== null) clearTimeout(lineTimer); });
          if (Date.now() - startedAt > MOZILLA_ARMAN.timeoutSlowestMs) {
            throw new MozillaCoreUnavailable('notAnswering', `${this.endpoint.baseUri}: timeout`);
          }
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf('\n');
          while (newline >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (line) {
              const event = JSON.parse(line);
              if (event && event.done === true) {
                pingedAt = event.pinged_at || null;
                measured = typeof event.measured === 'number' ? event.measured : measured;
                return finish({ done: true, pingedAt, measured });
              }
              if (event && event.type === 'error') {
                throw new MozillaCoreApiError(0, event.error || 'delay test failed');
              }
              if (event && event.type === 'result' && event.result) {
                // arman-HEAD envelope: whole result last.
                return finish({
                  done: true,
                  pingedAt: event.result.pinged_at || null,
                  measured: Array.isArray(event.result.locations) ? event.result.locations.length : measured,
                });
              }
              const location = event && event.type === 'location' ? event.location : event;
              if (location && typeof location.code === 'string') {
                measured += 1;
                if (typeof onEvent === 'function') onEvent(location);
              }
            }
            newline = buffer.indexOf('\n');
          }
        }
      } catch (err) {
        if (err instanceof MozillaCoreApiError || err instanceof MozillaCoreUnavailable) throw err;
        if (err && err.name === 'AbortError') {
          throw new MozillaCoreUnavailable('notAnswering', `${this.endpoint.baseUri}: timeout`);
        }
        if (err && err.message === 'ping line timeout') {
          // Stop the test in the core: close the connection.
          try { controller.abort(); } catch { /* already closed */ }
          throw new MozillaCoreUnavailable('notAnswering', 'The delay test connection ended unexpectedly.');
        }
        throw err;
      } finally {
        try { reader.releaseLock(); } catch { /* already closed */ }
      }
      return finish({ done: true, pingedAt, measured });
    })();
    // The overall timer is cleared on every exit path (success, error, or
    // caller cancel); a failed ping must not leave a 150 s timer behind.
    run.then(
      () => clearTimeout(overallTimer),
      () => clearTimeout(overallTimer),
    );
    run.catch(() => { /* the caller's await observes the rejection */ });
    return {
      promise: run,
      cancel: () => { controller.abort(); clearTimeout(overallTimer); },
    };
  }

  // --- logs / connections / routing (arman: core_api.dart:634-693, 703-716) ---
  // Logs replace the deleted file tailer (delta study M-3).
  async logs(after) {
    const view = await this._json('GET', `/api/logs?after=${Number(after) || 0}`);
    return Array.isArray(view.entries) ? view.entries : [];
  }
  async connections() {
    const view = await this._json('GET', '/api/connections');
    return Array.isArray(view.connections) ? view.connections : [];
  }
  clearConnections() { return this._json('DELETE', '/api/connections'); }
  routing() { return this._json('GET', '/api/routing'); }
}

// ---------------------------------------------------------------------------
// CoreProcess (arman: core_process.dart CoreProcess)
// ---------------------------------------------------------------------------

class MozillaCoreProcess {
  constructor({ executable, dataDir }) {
    this.executable = executable;
    this.dataDir = dataDir;
    this._process = null;
    this._running = false;
    this._startedAt = null;
    this._failedFast = false;
    this._appError = null;
    this._stderrFirst = [];
    this._stderrLast = [];
    this._apiMoves = 0;
  }

  get owned() { return this._process !== null && this._running; }

  // BUILD 2060 integration: the host's proc.state shape for a
  // driver-owned core carries the child pid (null when not owned).
  get pid() { return this._process ? this._process.pid : null; }

  get _stderrDetail() {
    const parts = [
      ...this._stderrFirst,
      ...(this._stderrLast.length > 0 ? ['...'] : []),
      ...this._stderrLast,
    ];
    return parts.join(' ');
  }

  // arman: core_process.dart:72-143 connect(). Throws CoreUnavailable with
  // problem 'starting' until the core is ready; returns the api once its
  // status answers. The caller polls (the controller's 250 ms quick retry).
  async connect() {
    // Windows takes about two seconds to refuse a connection to a loopback
    // port nobody listens on; a bind test answers at once.
    const listen = await MozillaCoreLocator.dashboardListen(this.dataDir);
    const port = portOf(listen);
    if (port !== null && (await isFreePort(port))) {
      if (this._running) throw new MozillaCoreUnavailable('starting');
      if (!this._failedFast) {
        if (!fs.existsSync(this.executable)) {
          throw new MozillaCoreUnavailable('noCore', this.executable);
        }
        await this._start();
        throw new MozillaCoreUnavailable('starting');
      }
    }
    try {
      const api = await MozillaCoreApi.locate(this.dataDir);
      try {
        await api.status();
        return api;
      } catch (err) {
        if (err instanceof MozillaCoreUnavailable) throw err;
        throw err;
      }
    } catch (err) {
      if (err instanceof MozillaCoreUnavailable) {
        // Nothing answers: start the core below.
      } else if (err instanceof MozillaCoreApiError) {
        // Something else answers at the address: another program, or
        // another copy's core. The API moves; failing that, the user is asked.
        if (await this._moveApi()) throw new MozillaCoreUnavailable('starting');
        throw new MozillaCoreUnavailable('refused', listen);
      } else {
        throw err;
      }
    }
    if (this._running) {
      // Started and still coming up; the next poll tries again.
      throw new MozillaCoreUnavailable('starting');
    }
    if (this._failedFast) {
      // It stopped right after starting: report why instead of looping.
      const error = this._appError;
      // Its API's port is held, or Windows keeps it for itself (WSL and
      // Docker reserve ranges); nothing of ours answers there.
      if (error?.code === 'dashboard_port_in_use'
        || (port !== null && !(await isFreePort(port)))) {
        if (await this._moveApi()) throw new MozillaCoreUnavailable('starting');
      }
      if (error !== null && error !== undefined && error.code === 'dashboard_port_in_use') {
        throw new MozillaCoreUnavailable('portInUse', error.detail);
      }
      throw new MozillaCoreUnavailable('exited', (error && error.detail) || this._stderrDetail);
    }
    if (!fs.existsSync(this.executable)) {
      throw new MozillaCoreUnavailable('noCore', this.executable);
    }
    await this._start();
    throw new MozillaCoreUnavailable('starting');
  }

  // arman: core_process.dart:145-147 retryNow.
  retryNow() { this._failedFast = false; }

  // arman: core_process.dart:151-183 _moveApi. At most 3 moves per run.
  async _moveApi() {
    if (this._apiMoves >= 3) return false;
    this._apiMoves += 1;
    const listen = await MozillaCoreLocator.dashboardListen(this.dataDir);
    const port = await findFreePort(portOf(listen) || MOZILLA_ARMAN.defaultPort);
    await MozillaCoreLocator.setDashboardListen(this.dataDir, withPort(listen, port));
    this._failedFast = false;
    return true;
  }

  // arman: core_process.dart:185-235 _start.
  async _start() {
    this._stderrFirst = [];
    this._stderrLast = [];
    this._appError = null;
    this._startedAt = Date.now();
    // On Windows detachedWithStdio: no console window for the
    // console-subsystem core, and stdin stays a pipe that closes when this
    // process ends. Elsewhere a plain child, which the app reaps.
    const child = spawn(
      this.executable,
      [...MOZILLA_ARMAN.coreArgv, this.dataDir],
      {
        detached: process.platform === 'win32',
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe'],
      },
    );
    this._process = child;
    this._running = true;
    let stderrBuffer = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderrBuffer += chunk;
      let newline = stderrBuffer.indexOf('\n');
      while (newline >= 0) {
        const line = stderrBuffer.slice(0, newline).replace(/\r$/, '');
        stderrBuffer = stderrBuffer.slice(newline + 1);
        if (line.startsWith('app-error: ')) {
          const rest = line.slice('app-error: '.length);
          const space = rest.indexOf(' ');
          this._appError = space < 0
            ? { code: rest, detail: '' }
            : { code: rest.slice(0, space), detail: rest.slice(space + 1) };
        }
        // The first lines carry a crash's reason; the last carry what it
        // was doing when it stopped. The middle of a stack is the part
        // nobody needs.
        if (this._stderrFirst.length < 6) {
          this._stderrFirst.push(line);
        } else {
          this._stderrLast.push(line);
          if (this._stderrLast.length > 4) this._stderrLast.shift();
        }
        newline = stderrBuffer.indexOf('\n');
      }
    });
    child.on('exit', () => {
      if (this._process !== child) return;
      this._running = false;
      const started = this._startedAt;
      this._failedFast = started !== null && (Date.now() - started) < 15 * 1000;
    });
  }

  // arman: core_process.dart:212-230 stop. Ends the core if this app
  // started it: asks it to exit, then closes its stdin, which ends it too.
  async stop(api) {
    const child = this._process;
    if (child === null || !this._running) return;
    try {
      await withTimeout(api ? api.exitCore() : Promise.resolve(), 3000);
    } catch {
      // Closing stdin below stops it anyway.
    }
    try {
      await withTimeout(new Promise((resolve) => {
        try {
          child.stdin.end(() => resolve());
        } catch {
          resolve();
        }
      }), 1000);
    } catch {
      // Already gone.
    }
    // Give it a moment to restore the system proxy before the app exits.
    for (let i = 0; i < 30 && this._running; i += 1) {
      await sleep(100); // eslint-disable-line no-await-in-loop
    }
    this._process = null;
    this._running = false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

// ---------------------------------------------------------------------------
// TunService (arman: app/lib/core/tun_service.dart TunService)
// ---------------------------------------------------------------------------

class MozillaTunService {
  constructor(executable) {
    this.executable = executable;
  }

  // arman: tun_service.dart TunService.besideCore — the service is in the
  // same folder as the core. Binary name is Ember's rename (delta U-1).
  static besideCore(coreExecutable) {
    return new MozillaTunService(path.join(
      path.dirname(coreExecutable), MOZILLA_ARMAN.tunExeName));
  }

  install() { return this._run('install'); }
  uninstall() { return this._run('uninstall'); }

  // arman: tun_service.dart _run. Exit 0 done, 3 the prompt declined,
  // anything else failed with the reason on stderr (first line).
  _run(command) {
    return new Promise((resolve) => {
      if (!fs.existsSync(this.executable)) {
        resolve({ ok: false, kind: 'failed', error: `${this.executable} is missing` });
        return;
      }
      execFile(this.executable, [command], { windowsHide: true }, (err, _stdout, stderr) => {
        if (err && typeof err.code === 'number') {
          if (err.code === 3) {
            resolve({ ok: false, kind: 'cancelled' });
            return;
          }
          resolve({ ok: false, kind: 'failed', error: MozillaTunService._firstLine(stderr, `exit code ${err.code}`) });
          return;
        }
        if (err) {
          resolve({ ok: false, kind: 'failed', error: err.message || String(err) });
          return;
        }
        resolve({ ok: true, kind: 'done' });
      });
    });
  }

  static _firstLine(text, fallback) {
    const line = String(text || '').trim().split('\n')[0].trim();
    const stripped = line.replace(/^firefox-vpn-tun:\s*/, '');
    return stripped === '' ? fallback : stripped;
  }
}

module.exports = {
  MOZILLA_ARMAN,
  MOZILLA_CREDIT,
  ARMAN_HEAD_ONLY_NOT_IN_VENDORED_CORE,
  MozillaCoreUnavailable,
  MozillaCoreApiError,
  MozillaCoreLocator,
  MozillaCoreApi,
  MozillaCoreProcess,
  MozillaTunService,
  // Test seams (pure helpers, no I/O beyond the port bind in isFreePort).
  _internals: { portOf, withPort, isFreePort, findFreePort },
};
