'use strict';
/* Shared HTTP stub host for the electron stub suites (BUILD 2059
 * Phase 2 consolidation).
 *
 * The preload bridge is DELETED: the renderer reaches the host
 * only through fetch() to the real main-process HTTP API server
 * (host/http-api.js) plus the /ws push channel. Suites that used
 * to eval renderer/controllers.js under a `window.ember` stub
 * now drive the REAL router instead:
 *
 *   const host = await startStubHost({ hostCall: svcImpl, ... });
 *   eval(controllersSrc);   // apiFetch/fetch() now hit the live router
 *   await host.stop();
 *
 * What it does:
 *   - starts the real createHttpApi with canned deps (the smoke
 *     test's defaults) plus the suite's overrides. hostCall
 *     receives exactly (method, params) — the same signature the
 *     old window.ember.call stub had — so a suite's svcImpl moves
 *     over unchanged for every proc/tun/lantern/killswitch/shell
 *     verb. The other deps (store, meta, net probes, Mozilla
 *     dashboard/stream, sign-in view, window controls) have
 *     shoot-safe defaults the suite can override per route.
 *   - GETs / once, extracts the per-process token, and publishes
 *     it as global.window.__EMBER_API_TOKEN__ (creating
 *     global.window when the suite has not already). The
 *     renderer's apiFetch attaches it as x-ember-api-token.
 *   - installs a global.fetch wrapper: a relative '/api/...' URL
 *     (what the renderer sends) is rewritten to the live loopback
 *     base and delegated to the real fetch; anything else passes
 *     through untouched. Every /api request is recorded in
 *     host.calls as {method, path, body} and translated to the
 *     old svc shape in host.svcCalls as {method, params} where
 *     the route maps to a verb (proc/tun/lantern/killswitch/
 *     shell); other routes record as {method:'http:<M> <path>',
 *     params:body}.
 *   - installs a never-opening global.WebSocket stub: the
 *     renderer's push channel never connects in a suite, so no
 *     reconnect timer can keep the process alive and isWsOpen()
 *     stays false (sign-in falls back to its long-poll leg, as
 *     designed). Real Node WebSocket/fetch are restored by
 *     host.restore() / host.stop().
 *
 * stop() stops the server AND restores the globals; suites that
 * exit via process.exit do not strictly need it, but call it on
 * the normal path so a green run leaves no listener behind. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHttpApi } = require('../host/http-api');
const { MozillaCoreApiError, MozillaCoreUnavailable } = require('../host/mozilla-arman-driver');

const NOT_IN_SUITE = 'not in suite';

function svcTranslate(method, pathname, body) {
  const b = body && typeof body === 'object' ? body : {};
  const procState = /^\/api\/proc\/([^/]+)\/state$/.exec(pathname);
  const procStdin = /^\/api\/proc\/([^/]+)\/stdin$/.exec(pathname);
  const procStdinClose = /^\/api\/proc\/([^/]+)\/stdin-close$/.exec(pathname);
  if (method === 'POST' && pathname === '/api/proc/start') return { method: 'proc.start', params: b };
  if (method === 'POST' && pathname === '/api/proc/stop') return { method: 'proc.stop', params: b };
  if (method === 'GET' && procState) return { method: 'proc.state', params: { name: decodeURIComponent(procState[1]) } };
  if (method === 'GET' && pathname === '/api/proc/states') return { method: 'proc.states', params: {} };
  if (method === 'POST' && procStdin) return { method: 'proc.write', params: { name: decodeURIComponent(procStdin[1]), line: b.line } };
  if (method === 'POST' && procStdinClose) return { method: 'proc.close-stdin', params: { name: decodeURIComponent(procStdinClose[1]) } };
  if (method === 'POST' && pathname === '/api/tun/start') return { method: 'tun.start', params: b };
  if (method === 'POST' && pathname === '/api/tun/stop') return { method: 'tun.stop', params: b };
  if (method === 'GET' && pathname === '/api/tun/state') return { method: 'tun.state', params: {} };
  if (method === 'POST' && pathname === '/api/lantern/start') return { method: 'lantern.start', params: b };
  if (method === 'POST' && pathname === '/api/lantern/stop') return { method: 'lantern.stop', params: b };
  if (method === 'GET' && pathname === '/api/lantern/state') return { method: 'lantern.state', params: {} };
  if (method === 'POST' && pathname === '/api/lantern/call') return { method: 'lantern.call', params: b };
  if (method === 'POST' && pathname === '/api/killswitch/arm') return { method: 'killswitch.arm', params: b };
  if (method === 'POST' && pathname === '/api/killswitch/disarm') return { method: 'killswitch.disarm', params: b };
  if (method === 'GET' && pathname === '/api/killswitch/state') return { method: 'killswitch.state', params: {} };
  if (method === 'POST' && pathname === '/api/shell/log') return { method: 'shell.log', params: b };
  if (method === 'GET' && pathname === '/api/shell/log-tail') return { method: 'shell.logTail', params: {} };
  return { method: 'http:' + method + ' ' + pathname, params: b };
}

/* BUILD 2060: the stub host's fake MozillaCoreApi. The typed
 * /api/mozilla/* routes need a mozillaDriverApi dep; the suites'
 * canned behaviour already lives in their mozillaDashboard dep
 * (the old api(method, path, body) shape), so each driver method
 * calls it with the driver's exact endpoint and translates the
 * {status, json} answer into the driver's contract (decoded JSON
 * back, HTTP >= 400 as MozillaCoreApiError). loginLink rebuilds
 * the full URL from the returned path, as the driver does. A
 * suite that needs typed-route behaviour beyond its dashboard
 * canned function passes its own mozillaDriverApi override. */
function buildStubMozillaDriverApi(dashboardFn, baseUri) {
  const base = String(baseUri || 'http://127.0.0.1:10820');
  const call = async (method, reqPath, body) => {
    const r = await dashboardFn({ method, path: reqPath, body: body === undefined ? {} : body });
    const status = (r && typeof r.status === 'number') ? r.status : 200;
    const json = (r && r.json !== undefined) ? r.json : {};
    if (status >= 400) {
      throw new MozillaCoreApiError(status, (json && typeof json.error === 'string') ? json.error : ('HTTP ' + status));
    }
    return (json && typeof json === 'object') ? json : {};
  };
  const seg = (id) => encodeURIComponent(String(id));
  return {
    status: () => call('GET', '/api/status'),
    accounts: () => call('GET', '/api/accounts'),
    test: () => call('POST', '/api/test', {}),
    retry: () => call('POST', '/api/retry', {}),
    restartProxy: () => call('POST', '/api/proxy/restart', {}),
    setPower: (on) => call('POST', '/api/power', { on }),
    setSystemProxy: (mode) => call('POST', '/api/system-proxy', { mode }),
    activateAccount: (id) => call('POST', '/api/accounts/' + seg(id) + '/activate', {}),
    setAccountEnabled: (id, enabled) => call('POST', '/api/accounts/' + seg(id) + '/enabled', { enabled }),
    refreshAccount: (id) => call('POST', '/api/accounts/' + seg(id) + '/refresh', {}),
    removeAccount: (id) => call('DELETE', '/api/accounts/' + seg(id)),
    setAccountOrder: (ids) => call('POST', '/api/accounts/order', { ids }),
    startSignInPassword: (email, password) => call('POST', '/api/signin', { email, password }),
    startSignInAgain: (accountId) => call('POST', '/api/signin', { account_id: accountId }),
    startBrowserSignInPKCE: () => call('POST', '/api/signin', { browser: true }),
    signInState: (id) => call('GET', '/api/signin/' + seg(id)),
    answerSignIn: (id, value) => call('POST', '/api/signin/' + seg(id), { value }),
    answerBrowserSignIn: (id, result) => call('POST', '/api/signin/' + seg(id) + '/browser',
      (result && result.error) ? { error: result.error } : { code: result.code, state: result.state }),
    cancelSignIn: (id) => call('DELETE', '/api/signin/' + seg(id)),
    loginLink: async () => {
      const answer = await call('POST', '/api/session/link', {});
      const linkPath = answer && answer.path;
      if (typeof linkPath !== 'string' || linkPath.length === 0) {
        throw new MozillaCoreUnavailable('notAnswering', 'no sign-in link');
      }
      return base + linkPath;
    },
    locations: () => call('GET', '/api/locations'),
    /* BUILD 2060: the typed ping route (mozillaPingStreamRoute)
     * drives the driver's pingLocationsLive, not the old
     * mozillaDashboardStream dep — the fake must emulate the
     * stream: one onEvent per location, then resolve the done
     * shape (the route itself re-emits the done data line).
     * A non-200 answer throws MozillaCoreApiError, which the
     * route turns into exactly one final error event (the 409
     * no-pass leg). Request shape verbatim: {codes, fresh,
     * stream:true}; the 150 s overall bound lives in the real
     * driver's timeoutSlowestMs. */
    /* The driver returns {promise, cancel} — the stream route
     * awaits `promise`; returning the done value directly would
     * leave the route awaiting undefined while the real work
     * rejected unhandled (the repair2048j L3 crash). */
    pingLocationsLive: (codes, opts) => {
      const o = opts || {};
      const promise = (async () => {
        const answer = await call('POST', '/api/locations/ping', { codes, fresh: !!o.fresh, stream: true });
        const locs = (answer && Array.isArray(answer.locations)) ? answer.locations : [];
        for (const loc of locs) { if (typeof o.onEvent === 'function') o.onEvent(loc); }
        return { done: true, pingedAt: (answer && answer.pinged_at) || null, measured: locs.length };
      })();
      return { promise, cancel: () => {} };
    },
    setLocation: (country) => call('POST', '/api/location', { country }),
    prepareBootstrap: (body) => call('POST', '/api/bootstrap/prepare', body),
    saveBootstrapRelay: (url, key) => call('POST', '/api/bootstrap/relay', { url, key }),
  };
}

async function startStubHost(opts) {
  const o = opts || {};
  const storeData = o.storeData || {};
  const calls = [];
  const svcCalls = [];
  const portFileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-stub-host-'));

  const api = createHttpApi({
    log: { log: () => {} },
    rendererDir: path.join(__dirname, '..', 'renderer'),
    portFilePath: path.join(portFileDir, 'ember2059-api.json'),
    hostCall: o.hostCall || (async () => { throw new Error('Ember service unreachable'); }),
    tcpPing: o.tcpPing || (async () => ({ ok: true, ms: 1 })),
    fetchText: o.fetchText || (() => { let traceCalls = 0; return async (opts) => {
      const url = String((opts && opts.url) || '');
      if (/cdn-cgi\/trace/.test(url)) {
        traceCalls++;
        return { ok: true, text: 'ip=' + (traceCalls % 2 ? '198.51.100.10' : '203.0.113.20') + '\n' };
      }
      return { ok: true, text: 'x' };
    }; })(), /* H-6 trace-aware default */
    mozillaDashboard: o.mozillaDashboard || (async () => ({ status: 200, json: {}, text: '' })),
    mozillaDashboardStream: o.mozillaDashboardStream || (async () => ({ status: 200, streamed: true })),
    mozillaValidate: o.mozillaValidate || ((v) => ({
      method: String((v && v.method) || 'GET').toUpperCase(),
      path: String((v && v.path) || ''),
    })),
    speedTest: o.speedTest || (async () => ({ ok: true, bytes: 1000, ms: 5 })),
    dnsProbe: o.dnsProbe || (async () => ({ ok: true, ms: 5 })),
    saveTextFile: async () => ({ ok: false, error: NOT_IN_SUITE }),
    saveDailyReport: async () => ({ ok: false, error: NOT_IN_SUITE }),
    applyShortcutRoute: () => false,
    storeGet: o.storeGet || ((key) => (key === undefined ? { ...storeData } : (key in storeData ? storeData[key] : null))),
    storeSet: o.storeSet || ((key, value) => { storeData[key] = value; return true; }),
    secretGet: o.secretGet || (() => null),
    secretSet: o.secretSet || (() => true),
    secretHas: o.secretHas || (() => false),
    secretDelete: o.secretDelete || (() => true),
    checkUpdates: o.checkUpdates || (async () => ({ available: false, reason: NOT_IN_SUITE })),
    shellOpen: o.shellOpen || (() => true),
    meta: o.meta || (() => ({ version: 'stub', shoot: false, platform: process.platform, appRoot: path.join(__dirname, '..', '..') })),
    setProtection: () => true,
    backupExport: async () => ({ ok: false, error: NOT_IN_SUITE }),
    backupImport: async () => ({ ok: false, error: NOT_IN_SUITE }),
    writeEngineConfig: o.writeEngineConfig || ((body) => '/tmp/engine-configs/' + String((body && body.name) || 'config')),
    /* BUILD 2067 IA: sing-box credential-config delete route
     * (ADV4-2 write-window locks drive it by effect). */
    deleteEngineConfig: o.deleteEngineConfig || (async () => ({ deleted: true })),
    prepareMozillaData: o.prepareMozillaData || (async () => ({ ok: true, dataDir: 'C:\\fixture\\ud', listen: '127.0.0.1:10820' })),
    mozillaRecordedListen: o.mozillaRecordedListen || (() => null),
    mozillaAdoptRecordedListen: o.mozillaAdoptRecordedListen || (async () => ({ ok: false, base: 'http://127.0.0.1:10820' })),
    mozillaCurrentBase: o.mozillaCurrentBase || (() => 'http://127.0.0.1:10820'),
    /* BUILD 2060: the typed Mozilla routes need the driver deps.
     * ensure-core defaults to a live owned core (a suite that
     * drives the core lifecycle overrides it); the driver api
     * defaults to the fake above, driven by the suite's own
     * mozillaDashboard canned function. */
    mozillaEnsureCore: o.mozillaEnsureCore || (async () => ({ ok: true, base: 'http://127.0.0.1:10820', owned: true })),
    mozillaDriverApi: o.mozillaDriverApi || (async () => buildStubMozillaDriverApi(
      o.mozillaDashboard || (async () => ({ status: 200, json: {}, text: '' })))),
    mozillaClearSignInStorage: o.mozillaClearSignInStorage || (async () => true),
    prepareLanternData: o.prepareLanternData || (async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' })),
    startSignInView: o.startSignInView || (() => { throw new Error(NOT_IN_SUITE); }),
    closeSignInViewById: o.closeSignInViewById || (() => false),
    currentSignInViewId: o.currentSignInViewId || (() => null),
    waitSignInResult: o.waitSignInResult || (async () => ({ unknown: true })),
    windowMinimize: () => true,
    windowMaximizeToggle: () => false,
    windowClose: () => true,
    windowIsMaximized: () => false,
    windowStateSnapshot: () => ({ maximized: false }),
  });
  const started = await api.start();
  const port = started.port;
  const base = 'http://127.0.0.1:' + port;

  // The token the server injected into GET / — the renderer
  // reads it as window.__EMBER_API_TOKEN__.
  const indexRes = await fetch(base + '/');
  const indexText = await indexRes.text();
  const m = /window\.__EMBER_API_TOKEN__="([0-9a-f]+)"/.exec(indexText);
  const token = m ? m[1] : '';
  if (typeof global.window === 'undefined' || !global.window) global.window = {};
  global.window.__EMBER_API_TOKEN__ = token;

  const realFetch = global.fetch;
  const realWebSocket = global.WebSocket;
  global.fetch = async (url, init) => {
    const u = String(url || '');
    if (u.startsWith('/')) {
      const method = String((init && init.method) || 'GET').toUpperCase();
      let body = undefined;
      if (init && init.body !== undefined) {
        try { body = JSON.parse(String(init.body)); } catch { body = String(init.body); }
      }
      const pathname = u.split('?')[0];
      calls.push({ method, path: pathname, body });
      svcCalls.push(svcTranslate(method, pathname, body));
      /* The browser's fetch from the served page carries
       * Origin: <base> on every request; Node's fetch sends
       * none, and the host guard refuses a state-changing
       * request with no Origin at all. Attach the page's
       * origin exactly as the browser would. */
      const fwd = Object.assign({}, init);
      const h = (init && init.headers) || {};
      if (typeof Headers !== 'undefined' && h instanceof Headers) {
        const hh = new Headers(h);
        hh.set('Origin', base);
        fwd.headers = hh;
      } else {
        fwd.headers = Object.assign({}, h, { Origin: base });
      }
      return realFetch(base + u, fwd);
    }
    return realFetch(url, init);
  };
  /* Never-opening WebSocket: the push channel has no server in
   * a suite; the stub must never fire onopen/onclose (a firing
   * onclose would arm the renderer's reconnect timer and keep
   * the process alive) and never throw on construction. */
  class StubWebSocket {
    constructor() { this.readyState = 0; this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null; }
    send() {}
    close() {}
    addEventListener() {}
    removeEventListener() {}
  }
  StubWebSocket.CONNECTING = 0;
  StubWebSocket.OPEN = 1;
  StubWebSocket.CLOSING = 2;
  StubWebSocket.CLOSED = 3;
  global.WebSocket = StubWebSocket;

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    try { await api.stop(); } catch {}
    restore();
  }
  function restore() {
    if (realFetch) global.fetch = realFetch;
    if (realWebSocket) global.WebSocket = realWebSocket;
    else delete global.WebSocket;
  }
  return { api, port, base, token, calls, svcCalls, storeData, stop, restore,
    get stopped() { return stopped; } };
}

module.exports = { startStubHost, buildStubMozillaDriverApi };
