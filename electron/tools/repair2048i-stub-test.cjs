'use strict';
/* Repair-2048I (BUILD 2048, effect-gap workstream G3 — Servers +
 * Account + Logs + Misc surfaces; owner rule 2026-11-30 ~05:58:
 * every control must have a PROVEN real effect in executable
 * tests, or be surfaced by name — never a live-looking dead
 * control).
 *
 * Assigned fix (scan F-17 remainder) + reference check (owner
 * addition 2026-11-30 ~06:24 — doubtful LOGIC is checked against
 * the proven open-source / Android host, not just patched):
 *  - The Servers inspector DNS-ping gating keyed off
 *    trafficSession ONLY, so a boot-ADOPTED session
 *    (reconcile-proven, no trafficSession) and adopted sing-box
 *    sessions left DNS ping disabled for the very config
 *    carrying the tunnel. Reference: src2 (Android, proven host)
 *    xray_controller.testDnsPings defines live as
 *    `state.running && selectedProfileId == p.id` and — when NOT
 *    live — probes through a THROWAWAY instance of the config
 *    (the testSpeed discipline), never disabling the control for
 *    a connectable config. MLMVPN's rule (windows-parity study
 *    §ARCH Rule 7) agrees on the principle: "connected" is a
 *    protocol proof from the engine, not shell bookkeeping.
 *    app.js now: liveProfileSession() = trafficSession OR
 *    (face word Connected + owning controller running + profile
 *    selected for that face); DNS ping rides the live session's
 *    own SOCKS port (sing-box 20862) when live, else a scratch
 *    'xray-speedtest' instance on 10809 (always stopped in a
 *    finally), else — non-Xray config, not live — disabled with
 *    the exact reason. The speed test's connected shortcut uses
 *    the same helper (its old check required CTRLS.v2ray.running
 *    only, so an adopted sing-box session was never "connected"
 *    there either).
 *  - Subscription HWID logic was checked against src2
 *    sub_fetcher.dart:532 (`if (hwid.isNotEmpty) headers.set(
 *    'x-hwid', hwid)`) — Windows fetchSubscriptionBody matches
 *    (header only when non-empty; a subscription's own hwid
 *    wins, new ones inherit settings.hwid). Test-addition only.
 *
 * Coverage (enumeration §4 Servers, §9 Account, §10 Logs,
 * §11 Misc): search/filter render, row select, the four kebab
 * mutations, inspector Ping / Speed test / DNS ping / Reset
 * traffic, toolbar Import menu (paste link, QR image,
 * subscription + refetch-replace), Ping-all dispatch, Edit-DNS
 * navigation, boot subscription refresh gating, LogsController
 * over the REAL wireServiceEvents stream + Logs page chips /
 * Refresh / Clear, emberPrompt/emberConfirm/showMenu semantics,
 * hidden file inputs, the emergency walk's five buttons +
 * dismiss + exactly-one-notice fallback, Account update /
 * install actions, window IPC + closeToTray + tray + shortcut +
 * backup/save dialogs in the real main.js under an electron stub.
 *
 * Run: node electron/tools/repair2048i-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const os = require('os');

const rendererDir = path.join(__dirname, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const profilesSrc = fs.readFileSync(path.join(rendererDir, 'profiles.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const preloadSrc = null; // BUILD 2059 (R-HTTP): preload.js is DELETED — see part4
const httpApiSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'http-api.js'), 'utf8').replace(/\r\n/g, '\n');
const { startStubHost } = require('./http-stub-host.cjs');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const t2 = (cond, name, extra) => ok(cond, name, extra);
function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}

/* =================================================================
 * PART 1 — LogsController over the REAL host event stream
 * ================================================================= */
let part1Host = null; // the P1 stub host — part3 asserts it was stopped (CI 48362800615)
async function part1() {
  const P1 = { eventCb: null, ws: null };
  /* BUILD 2059 (R-HTTP): the preload bridge is gone — the real
   * HTTP API server answers the controllers' calls, and the push
   * channel is a controllable WebSocket fake installed over the
   * stub host's never-opening one, so events travel the REAL
   * __wsDispatch path. P1.eventCb keeps its old call shape and
   * dispatches through that socket. */
  global.window = {
    __appRoot: 'C:\\app',
    __emberSettings: { tunMode: true },
  };
  const host1 = await startStubHost({
    meta: async () => ({ userData: 'C:\\ud' }),
    storeGet: async () => null,
    storeSet: async () => {},
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async () => ({ ok: true, bytes: 1, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    prepareLanternData: async () => ({ ok: true, dataDir: 'C:\\ProgramData\\Lantern' }),
    prepareMozillaData: async () => ({ ok: true, dataDir: 'C:\\ud', listen: '127.0.0.1:10820' }),
    mozillaRecordedListen: async () => null,
    writeEngineConfig: async name => 'C:\\ud\\engine-configs\\' + name,
    mozillaDashboard: async () => ({ status: 200, json: { state: 'ready' }, text: '' }),
  });
  part1Host = host1;
  class CtlWS {
    constructor(url) { this.url = url; this.readyState = 1; this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null; P1.ws = this; }
    send() {} close() {} addEventListener() {} removeEventListener() {}
  }
  CtlWS.CONNECTING = 0; CtlWS.OPEN = 1; CtlWS.CLOSING = 2; CtlWS.CLOSED = 3;
  global.WebSocket = CtlWS;
  P1.eventCb = msg => { P1.ws.onmessage({ data: JSON.stringify({ v: 1, event: msg.event, data: msg.data }) }); };
  eval(ctrlSrc);
  const EC = global.window.EmberControllers;
  ok(!!EC && !!EC.logs, 'P1 Logs: controllers load; LogsController exposed');
  const L = EC.logs;
  L.clear();
  EC.wireServiceEvents();
  ok(typeof P1.eventCb === 'function', 'P1 Logs: wireServiceEvents subscribed to the svc:event stream');
  P1.eventCb({ event: 'proc.output', data: { name: 'xray', line: 'xray core started' } });
  P1.eventCb({ event: 'proc.output', data: { name: 'xray', line: 'accepted tcp:example' } });
  P1.eventCb({ event: 'proc.output', data: { name: 'singbox', line: 'sing-box inbound up' } });
  P1.eventCb({ event: 'proc.exit', data: { name: 'ciadpi', code: 3 } });
  ok(L.lines('xray').length === 2 && L.lines('xray')[0].line === 'xray core started',
    'P1 Logs: proc.output events land in the per-source buffer', JSON.stringify(L.keys()));
  ok(L.lines(null).length === 4, 'P1 Logs: lines(null) aggregates every source', String(L.lines(null).length));
  ok(L.lines('v2ray').length === 2 && L.lines('v2ray')[1].line === 'accepted tcp:example',
    'P1 Logs: lines(engineId) maps v2ray -> its proc buffer (xray)');
  ok(L.lines('ciadpi').some(e => /exit code 3/.test(e.line)),
    'P1 Logs: proc.exit events are logged with their exit code');
  /* BUILD 2050 SCAN R2-02 re-pin (the 2048f F-10 precedent):
   * the original pin asserted service.state events land under a
   * 'service' source. The 2050 host emits no service.state event
   * and the branch is retired — the pin now proves the negative:
   * a stray service.state event lands NOWHERE. */
  P1.eventCb({ event: 'service.state', data: { state: 'running' } });
  ok(!L.keys().includes('service') && L.lines(null).length === 4,
    'P1 Logs→2050 R2-02: service.state is retired — a stray event creates no source and lands nothing');
  L.clear('xray');
  ok(L.lines('xray').length === 0 && L.lines('singbox').length === 1,
    'P1 Logs: clear(source) empties only that source');
  L.clear();
  ok(L.lines(null).length === 0 && L.keys().length === 0, 'P1 Logs: clear() empties every source');
  for (let i = 0; i < 505; i++) L.push('xray', 'line ' + i);
  ok(L.lines('xray').length === 500 && L.lines('xray')[0].line === 'line 5',
    'P1 Logs: ring buffer caps at 500 lines, oldest dropped', String(L.lines('xray').length));
  L.clear();
  /* The stub host's globals (fetch wrapper, never-opening WS)
   * are done here — STOP it, not just restore(): restore()
   * only swaps the globals back, the server keeps listening
   * on the preferred port 35281, and part3's real main.js
   * then hits EADDRINUSE and falls back to a random port
   * (CI run 48362800615). stop() closes the server AND
   * restores the globals, so part3's live WebSocket client
   * is a real socket, not the suite fakes, and main.js can
   * bind 35281. */
  await host1.stop();
  return EC;
}

/* =================================================================
 * PART 2 — app.js chunks under a fake DOM (coherence style)
 * ================================================================= */
class El {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = []; this.parentNode = null;
    this.style = {}; this.dataset = {}; this._q = {}; this._qsa = {};
    this._listeners = {}; this._text = ''; this._html = '';
    this.value = ''; this.files = []; this.removed = false; this.id = '';
    const set = new Set(); this._set = set;
    this.classList = {
      add: (...c) => c.forEach(x => set.add(x)),
      remove: (...c) => c.forEach(x => set.delete(x)),
      toggle: (c, f) => { if (f === undefined) f = !set.has(c); if (f) set.add(c); else set.delete(c); return f; },
      contains: c => set.has(c),
    };
  }
  set className(v) { this._set.clear(); String(v).split(/\s+/).filter(Boolean).forEach(x => this._set.add(x)); }
  get className() { return [...this._set].join(' '); }
  set innerHTML(v) { this._html = String(v); if (v === '') this.children = []; }
  get innerHTML() { return this._html; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text !== '' ? this._text : this.children.map(c => c.textContent).join(''); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  remove() {
    this.removed = true;
    if (this.parentNode) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); }
  }
  querySelector(sel) { if (!(sel in this._q)) this._q[sel] = new El('div'); return this._q[sel]; }
  querySelectorAll(sel) { return this._qsa[sel] || []; }
  addEventListener(t, f) { (this._listeners[t] = this._listeners[t] || []).push(f); }
  removeEventListener() {}
  getBoundingClientRect() { return { left: 10, bottom: 10, right: 60, top: 0, width: 50, height: 20 }; }
  focus() {} select() {}
  click() { if (this.onclick) return this.onclick({ stopPropagation() {}, target: this }); }
  closest() { return null; }
  scrollIntoView() {}
}

async function part2(EC) {
  const calls = [];
  const createdEls = [];
  const docListeners = {};
  const documentStub = {
    body: new El('body'),
    _byId: {}, _qs: {}, _qsa: {},
    createElement: t => { const e = new El(t); createdEls.push(e); return e; },
    getElementById(id) {
      if (id in this._byId) return this._byId[id];
      const walk = el => {
        for (const c of el.children) { if (c.id === id) return c; const hit = walk(c); if (hit) return hit; }
        return null;
      };
      return walk(this.body);
    },
    querySelector(sel) {
      if (sel in this._qs) return this._qs[sel];
      // Fall back to a body-tree search so class/id guards in the
      // real code (e.g. the emergency walk's .ember-dialog-wrap
      // check) see the dialogs the harness actually opened.
      const walk = el => {
        for (const c of el.children) {
          if (sel[0] === '.' && c.classList && c.classList.contains(sel.slice(1))) return c;
          if (sel[0] === '#' && c.id === sel.slice(1)) return c;
          const hit = walk(c); if (hit) return hit;
        }
        return null;
      };
      return walk(this.body);
    },
    querySelectorAll(sel) { return this._qsa[sel] || []; },
    addEventListener(t, f) { (docListeners[t] = docListeners[t] || []).push(f); },
    removeEventListener(t, f) { const a = docListeners[t] || []; const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); },
  };
  const fetchPlan = { fn: async () => ({ ok: true, text: '' }) };
  const dnsPlan = { fn: async () => ({ ok: true, ms: 42 }) };
  const updPlan = { fn: async () => ({ available: false, reason: 'You are up to date.' }) };
  const windowStub = {
    innerWidth: 1400,
    __emberSettings: {},
    EmberControllers: {
      feedConfig: async () => { calls.push(['feedConfig']); },
      waitSocksAnswer: async () => { calls.push(['waitSocksAnswer']); },
      exePath: (a, b) => 'C:\\engines\\' + b,
    },
    EmberQr: { decodeFromFile: async () => null },
    /* BUILD 2059 (R-HTTP): no window.ember — the chunks call the
     * renderer's free HTTP helpers, stubbed in the prelude. */
    getPathForFile: () => '',
  };
  const window = windowStub, document = documentStub, location = { hash: '' };
  eval(profilesSrc); // sets window.EmberProfiles (the real EP)
  ok(!!window.EmberProfiles, 'P2: real profiles.js loaded (EP)');

  const chunks = [
    sliceOf(ctrlSrc, 'function isConnectedWord(word) {', '}') + '}',
    sliceOf(appSrc, 'const ENGINE_LABEL', 'let templates'),
    sliceOf(appSrc, 'const SETTING_DEFAULTS', 'function route()'),
    sliceOf(appSrc, 'function esc(s)', '/* BUILD 2047 (item 2)'),
    sliceOf(appSrc, 'function disableWithReason', '/* ---------- import (B-3)'),
    sliceOf(appSrc, 'async function importLinksText', '/* QR image import'),
    /* BUILD 2063 (W-A NEW-1 sibling): importSubscription calls
     * safeSubscriptionName, which lives by the backup code —
     * pull it verbatim or the harness throws ReferenceError. */
    sliceOf(appSrc, 'function safeSubscriptionName', 'function backupStrippedStore'),
    sliceOf(appSrc, 'function pickQrImageFile', '/* ---------- small popup menu'),
    sliceOf(appSrc, 'function closeMenu()', '/* ---------- in-app dialogs'),
    sliceOf(appSrc, 'function emberDialog', '/* ---------- account page'),
    /* BUILD 2060 win-fresh: accountHTML() calls shellHTML(), which
     * calls railHTML() — both live between the dock block and
     * accountHTML; without this chunk the eval throws
     * "shellHTML is not defined". The slice starts at DOCK_ICONS
     * because railHTML's icons come from it. */
    sliceOf(appSrc, 'const DOCK_ICONS', 'function fmtElapsed'),
    sliceOf(appSrc, 'function accountHTML()', 'function render()'),
    sliceOf(appSrc, 'let winMaxGlyph = null;', '/* ---------- settings helpers'),
    sliceOf(appSrc, 'function gotoSettingsCard', '\n}\n') + '\n}',
    sliceOf(appSrc, 'function fillLogs()', '/* ---------- Settings page'),
    sliceOf(appSrc, 'function selectChip', 'function dnsPresetGroup'),
    sliceOf(appSrc, 'function fmtBytes', '/* ---------- Servers page'),
    sliceOf(appSrc, 'const PROTO_LABEL', '/* ---------- traffic accounting session (UI-S-B2 task 2) ----------'), // the banner line carries no trailing ' */' — the old marker never matched, so this chunk ran to EOF and re-declared trafficSession/showEmergencyAlternatives/checkUpdate (stale since before the cut, verified against HEAD)
    sliceOf(appSrc, 'function showEmergencyAlternatives', '/* BUILD 2047 (item 9)'),
    sliceOf(appSrc, 'async function checkUpdate()', 'async function boot()'),
  ];
  chunks.forEach((c, i) => ok(c.length > 40, 'P2: app.js chunk ' + i + ' extracted', 'len=' + c.length));

  const prelude = `
    let store = { profiles: [], subscriptions: [], settings: {}, selectedProfileId: null, selectedEngine: 'v2ray' };
    let currentScreen = 'servers';
    let serversFilter = 'all', serversQuery = '';
    let trafficSession = null;
    let v2rayAttemptProfile = null; // ADV11-1
    const clearV2rayAttemptProfile = (t) => { if (v2rayAttemptProfile && v2rayAttemptProfile.token === t) v2rayAttemptProfile = null; };
    let logsSource = 'all';
    let pendingCardScroll = null;
    let svcInstalling = false, svcStickyNote = '', svcStickyError = null;
    const CTRLS = {
      v2ray: { running: false, cfg: { socksPort: 10808 } },
      singbox: { running: false, cfg: { socksPort: 20862 } },
    };
    const engineState = { _m: new Map(),
      get(k) { return this._m.get(k) || 'Idle'; }, set(k, v) { this._m.set(k, v); } };
    const EP = window.EmberProfiles;
    const LOGS = EC.logs;
    const TITLEBAR_HTML = '';
    let toggleConnect = async e => { calls.push(['toggleConnect', e]); };
    /* BUILD 2062 FIX (appearance/H-4): checkUpdate notifies on an
     * available update via notifyIfEnabled, which lives outside
     * every extracted chunk — stub the leaf here (it only fires a
     * desktop Notification when the setting is on). */
    let notifyIfEnabled = () => {};
    let saveProblemReport = async () => { calls.push(['saveProblemReport']); };
    let scrollToCard = t => { calls.push(['scrollToCard', t]); };
    let render = () => { calls.push(['render']); };
    /* BUILD 2048 (A-5, suite change flagged): accountHTML now
     * appends the shipped Center Stage dock itself (dockHTML is
     * a sibling renderer function, not under test in this suite),
     * so the harness stubs it. */
    let dockHTML = () => '<div class="dockwrap"></div>';
    let refreshServiceBar = async () => { calls.push(['refreshServiceBar']); };
    let showSvcNote = t => { calls.push(['note', String(t)]); };
    let showSvcError = e => { calls.push(['error', String((e && e.message) || e)]); };
    /* BUILD 2059 (R-HTTP): the renderer's free HTTP helpers, with
     * the old window.ember call shapes recorded so the driver's
     * assertions read unchanged. */
    async function storeSet(k, v) { calls.push(['store.set', k, v]); store[k] = v; return true; }
    async function storeGet(k) { return k === undefined ? store : store[k]; }
    /* BUILD 2062 FIX (C-1): the harness vault — an in-memory Map
     * behind the secrets stubs, so vaulted values round-trip
     * (the subscription URL is vaulted on persist, then read back
     * on refresh via secretsGet). The vault's own discipline is
     * locked in build2062-stub-test; here it is just storage. */
    const __fakeVault = new Map();
    async function secretsGet(k) { return __fakeVault.has(k) ? __fakeVault.get(k) : null; }
    async function secretsSet(k, v) { __fakeVault.set(k, v); return true; }
    async function secretsHas(k) { return __fakeVault.has(k); }
    async function secretsDelete(k) { calls.push(['secrets.delete', k]); __fakeVault.delete(k); return true; }
    async function secretsListKeys() { return { keys: [...__fakeVault.keys()], corrupt: false }; }
    const vaultedValues = new Map();
    async function vaultPutMany(entries) { calls.push(['vaultPutMany', Object.keys(entries || {})]); for (const [k, v] of Object.entries(entries || {})) __fakeVault.set(k, v); return { written: Object.keys(entries || {}), failed: [] }; }
    async function vaultDeleteMany(keys) { calls.push(['vaultDeleteMany', keys]); for (const k of (keys || [])) __fakeVault.delete(k); return { deleted: keys || [] }; }
    async function fetchText(url, headers) { calls.push(['fetchText', url, headers]); return fetchPlan.fn(url, headers); }
    async function tcpPing(host, port) { calls.push(['tcpPing', host, port]); return { ok: true, ms: 33 }; }
    async function speedTest(opts) { calls.push(['speedTest', opts]); return { ok: true, mbps: 12.5, bytes: 2000000, ms: 1300 }; }
    async function dnsProbe(opts) { calls.push(['dnsProbe', opts]); return dnsPlan.fn(opts); }
    async function svc(m, p) { calls.push(['svc', m, p]); return { ok: true }; }
    async function apiPost(url, body) {
      const b = body || {};
      if (url === '/api/net/fetch-text') { calls.push(['fetchText', b.url, b.headers]); return fetchPlan.fn(b.url, b.headers); }
      if (url === '/api/net/tcp-ping') { calls.push(['tcpPing', b.host, b.port]); return { ok: true, ms: 33 }; }
      if (url === '/api/net/speed-test') { calls.push(['speedTest', b]); return { ok: true, mbps: 12.5, bytes: 2000000, ms: 1300 }; }
      if (url === '/api/net/dns-probe') { calls.push(['dnsProbe', b]); return dnsPlan.fn(b); }
      if (url === '/api/updater/check') { calls.push(['updater.check']); return updPlan.fn(); }
      if (url === '/api/shell/open') { calls.push(['openExternal', b.url]); return true; }
      if (url === '/api/window/minimize') { calls.push(['win.minimize']); return true; }
      if (url === '/api/window/maximize-toggle') { calls.push(['win.maximizeToggle']); return true; }
      if (url === '/api/window/close') { calls.push(['win.close']); return true; }
      return { ok: true };
    }
    async function apiGet(url) {
      if (url === '/api/store') return store;
      if (url.startsWith('/api/store/')) return store[decodeURIComponent(url.slice('/api/store/'.length))];
      return null;
    }
    async function apiPut(url, body) {
      if (url.startsWith('/api/store/')) { const k = decodeURIComponent(url.slice('/api/store/'.length)); return storeSet(k, body && body.value); }
      if (url.startsWith('/api/secrets/')) return true;
      return true;
    }
    async function apiDelete(url) { return true; }
    function subscribePush(event, fn) { return () => {}; }
    async function openExternalUrl(url) { calls.push(['openExternal', url]); return true; }
    async function mozillaSignInView(url) { return { viewId: 1 }; }
  `;

  const driver = `
  (async () => {
    const tick = async (n) => { for (let i = 0; i < (n || 8); i++) await new Promise(r => setTimeout(r, 0)); };
    const lastDialog = () => document.body.children.filter(c => c.classList && c.classList.contains('ember-dialog-wrap') && !c.removed).pop();
    const lastMenu = () => document.body.children.filter(c => c.id === 'ember-menu' && !c.removed).pop();
    const dialogParts = wrap => { const panel = wrap.children[0]; const row = panel.children[panel.children.length - 1];
      return { panel, input: panel.children.find(c => c.tagName === 'INPUT') || null, ok: row.children[1], cancel: row.children[0] }; };
    const pressKey = k => { for (const f of [...(docListeners.keydown || [])]) f({ key: k, stopPropagation() {} }); };
    const menuItem = (menu, label) => menu.children.find(c => c.textContent === label);
    const has = (arr) => calls.some(arr);
    const VLESS = 'vless://11111111-1111-1111-1111-111111111111@de.example.net:443?security=tls#NodeA';
    const VLESS2 = 'vless://22222222-2222-2222-2222-222222222222@nl.example.net:443?security=tls#NodeB';

    /* ---------- F-17: liveProfileSession (the gating logic) ---------- */
    const sbP = { id: 'sb1', name: 'SB', protocol: 'hysteria2', engine: 'singbox', address: 'sb.example.net', port: 443, security: 'tls', upBytes: 5, downBytes: 6 };
    const xrP = { id: 'xr1', name: 'XR', protocol: 'vless', engine: 'v2ray', address: 'de.example.net', port: 443, security: 'tls', upBytes: 0, downBytes: 0 };
    const xr2 = { id: 'xr2', name: 'XR2', protocol: 'vless', engine: 'v2ray', address: 'nl.example.net', port: 443, security: 'tls' };
    store.profiles = [sbP, xrP, xr2];
    trafficSession = { engine: 'v2ray', profileId: 'xr1', bytes: 0, down: 0, lastPersist: 0 };
    t2(!!liveProfileSession(xrP) && liveProfileSession(xrP).ctrl === CTRLS.v2ray,
      'F-17: a shell-started trafficSession still counts as live');
    trafficSession = null;
    t2(liveProfileSession(xrP) === null,
      'F-17: no session anywhere -> not live (control case)');
    // Adopted sing-box session: reconcile's exact end state — word
    // Connected on the v2ray face, CTRLS.singbox running, profile
    // selected, NO trafficSession. The OLD gating expression:
    const oldGating = !!(trafficSession && trafficSession.profileId === sbP.id);
    store.selectedProfileId = 'sb1';
    CTRLS.singbox.running = true; engineState.set('v2ray', 'Connected');
    t2(oldGating === false && !!liveProfileSession(sbP) && liveProfileSession(sbP).ctrl === CTRLS.singbox,
      'F-17 RED->GREEN: adopted sing-box session is live under the new gating (old trafficSession-only gating said false)');
    t2(liveProfileSession(sbP).ctrl.cfg.socksPort === 20862,
      'F-17: the live session carries the sing-box SOCKS port (20862), not Xray 10808');
    t2(liveProfileSession(xrP) === null,
      'F-17: a different profile is NOT live just because some session is up');
    CTRLS.singbox.running = false;
    t2(liveProfileSession(sbP) === null,
      'F-17: Connected word without the owning controller running is NOT live (proof, not paint)');
    CTRLS.singbox.running = true;
    store.selectedProfileId = 'xr1'; CTRLS.v2ray.running = true;
    t2(!!liveProfileSession(xrP) && liveProfileSession(xrP).ctrl === CTRLS.v2ray,
      'F-17: adopted Xray session (word + running + selected) is live');

    /* ---------- Servers inspector REMOVED (BUILD 2062 FIX2) ----------
     * renderInspector() is dead code (zero callers, no .insp element
     * since the B-5 grouped view). Its actions live in the row kebab
     * (Connect / Ping / Reset) or as direct calls below (DNS ping /
     * speed test ride the same functions the inspector buttons
     * called). The behavioural locks stay: DNS ping rides the live
     * session's SOCKS, scratch discipline for non-live configs,
     * reset zeroes + persists, ping stamps ms, speed test rides the
     * live session with no scratch core. */
    /* BUILD 2062 FIX (B-5 grouped view): rows live in group panels
     * under .srvgroups now, not a flat .srvlist. */
    const groups = new El('div'); document._qs['.srvgroups'] = groups;
    const serverRows = () => groups.children.flatMap(panel => panel.children.filter(c => c.className.includes('srvrow')));
    const dnsChain = EP.resolveDnsServers({
      dnsPreset: settingGet('dnsPreset'), dnsTransport: settingGet('dnsTransport'),
      remoteDns: settingGet('remoteDns'), localDns: settingGet('localDns'),
    });
    // DNS ping scenario A: the ADOPTED sing-box profile is selected
    store.selectedProfileId = 'sb1';
    CTRLS.v2ray.running = false; CTRLS.singbox.running = true; engineState.set('v2ray', 'Connected');
    t2(!!liveProfileSession(sbP) && liveProfileSession(sbP).ctrl.cfg.socksPort === 20862,
      'DNS ping (live session): the adopted sing-box profile is live on SOCKS 20862');
    calls.length = 0;
    const dnsA = await dnsPingProfile(sbP, dnsChain);
    const probeA = calls.filter(c => c[0] === 'dnsProbe').pop();
    t2(!!dnsA && dnsA.r && dnsA.r.ok && dnsA.r.ms === 42 && dnsA.dnsServer === '8.8.8.8',
      'DNS ping (live session): probe returns ok with the measured ms', JSON.stringify(dnsA));
    t2(!!probeA && probeA[1].socksPort === 20862 && probeA[1].dnsServer === '8.8.8.8',
      'DNS ping (live session): dnsProbe rides the LIVE sing-box SOCKS (20862) to the chain DNS server', JSON.stringify(probeA));
    // Kebab scenario B: the Xray profile is live via trafficSession
    store.selectedProfileId = 'xr1';
    CTRLS.singbox.running = false; CTRLS.v2ray.running = true;
    trafficSession = { engine: 'v2ray', profileId: 'xr1', bytes: 0, down: 0, lastPersist: 0 };
    renderServersPage();
    const xrRow = serverRows().find(r => r.innerHTML.includes('>XR<'));
    t2(!!xrRow, 'Kebab: the live Xray profile renders a row', 'rows=' + serverRows().length);
    xrRow.querySelector('.kebab').click();
    const kebabMenu = lastMenu();
    t2(!!menuItem(kebabMenu, 'Disconnect'),
      'Kebab (FIX2): the live profile offers Disconnect, not Connect (the inspector flip, kept)');
    t2(!!menuItem(kebabMenu, 'Ping (TCP)') && !!menuItem(kebabMenu, 'Reset traffic'),
      'Kebab: the live profile offers Ping (TCP) + Reset traffic');
    // Kebab Reset traffic
    xrP.upBytes = 111; xrP.downBytes = 222; calls.length = 0;
    menuItem(kebabMenu, 'Reset traffic').click(); await tick();
    t2(xrP.upBytes === 0 && xrP.downBytes === 0 && has(c => c[0] === 'store.set' && c[1] === 'profiles'),
      'Kebab Reset traffic: counters zeroed AND persisted');
    // Kebab Ping (TCP) — re-open the menu (each click closes it) and re-find the row (Reset re-rendered it)
    serverRows().find(r => r.innerHTML.includes('>XR<')).querySelector('.kebab').click();
    const kebabMenu2 = lastMenu();
    menuItem(kebabMenu2, 'Ping (TCP)').click(); await tick();
    t2(has(c => c[0] === 'tcpPing' && c[1] === 'de.example.net' && c[2] === 443) && (store.profiles.find(x => x.id === 'xr1') || {}).ping === 33,
      'Kebab Ping: net:tcpPing to the profile endpoint; ms stamped on the profile (live object — persistProfiles replaces store.profiles with fresh public copies, C-1)');
    // Speed test rides the live session (no scratch start)
    calls.length = 0;
    const srLive = await speedTestProfile(xrP);
    t2(srLive && srLive.ok && has(c => c[0] === 'speedTest' && c[1].socksPort === 10808) && !has(c => c[0] === 'svc' && c[2] && c[2].name === 'xray-speedtest'),
      'Speed test (live session): measured directly on 10808, no scratch core started');
    t2(speedResultText(srLive).includes('Speed:'),
      'Speed test (live session): result text paints Mbps');

    /* ---------- DNS ping: scratch discipline for a non-live Xray config ---------- */
    CTRLS.v2ray.running = false; CTRLS.singbox.running = false; engineState.set('v2ray', 'Idle');
    store.selectedProfileId = 'xr2';
    t2(!liveProfileSession(xr2),
      'DNS ping (Android 2149): a non-live Xray config has no live session to ride');
    calls.length = 0;
    const dnsB = await dnsPingProfile(xr2, dnsChain);
    const startIx = calls.findIndex(c => c[0] === 'svc' && c[1] === 'proc.start');
    const probeIx = calls.findIndex(c => c[0] === 'dnsProbe');
    const stopIx = calls.findIndex(c => c[0] === 'svc' && c[1] === 'proc.stop');
    t2(dnsB && dnsB.r && dnsB.r.ok && startIx >= 0 && calls[startIx][2].name === 'xray-speedtest' && probeIx > startIx && stopIx > probeIx,
      'DNS ping scratch: xray-speedtest started, probe through 10809, scratch stopped after', JSON.stringify(calls.map(c => c[0])));
    t2(calls[probeIx][1].socksPort === 10809, 'DNS ping scratch: probe port is the dedicated scratch port 10809');
    // Scratch teardown also on probe failure
    dnsPlan.fn = async () => ({ ok: false, error: 'no answer' });
    calls.length = 0;
    const dnsC = await dnsPingProfile(xr2, dnsChain);
    t2(has(c => c[0] === 'svc' && c[1] === 'proc.stop') && dnsC && dnsC.r && dnsC.r.ok === false,
      'DNS ping scratch: scratch core stopped even when the probe fails; failure returned honestly');
    dnsPlan.fn = async () => ({ ok: true, ms: 42 });

    /* ---------- Speed test: scratch discipline ---------- */
    store.profiles = [xrP, xr2]; store.selectedProfileId = 'xr2';
    calls.length = 0;
    const sr = await speedTestProfile(xr2);
    t2(sr.ok === true && has(c => c[0] === 'svc' && c[1] === 'proc.start' && c[2].name === 'xray-speedtest')
      && has(c => c[0] === 'speedTest' && c[1].socksPort === 10809) && has(c => c[0] === 'svc' && c[1] === 'proc.stop'),
      'Speed test (toolbar path): scratch core on 10809, measured, always stopped');

    /* ---------- Servers list: render, search, filter, select ---------- */
    const pA = { id: 'pa', name: 'Alpha VLESS', protocol: 'vless', engine: 'v2ray', address: 'a.example.net', port: 443, security: 'tls', upBytes: 10, downBytes: 20, quarantined: true, failStreak: 3 };
    const pB = { id: 'pb', name: 'Beta Trojan', protocol: 'trojan', engine: 'v2ray', address: 'b.example.net', port: 443, security: 'tls', upBytes: 1, downBytes: 2 };
    store.profiles = [pA, pB]; store.selectedProfileId = 'pa';
    renderServersPage();
    t2(serverRows().length === 2 && serverRows()[0].innerHTML.includes('QUARANTINED'),
      'Servers list: rows render with the quarantine badge on the cut config (grouped view: one Imported panel, both rows)');
    serversQuery = 'beta';
    renderServersPage();
    t2(serverRows().length === 1 && serverRows()[0].innerHTML.includes('Beta Trojan'),
      'Servers search: the list narrows to the matching config');
    serversQuery = ''; serversFilter = 'vless';
    renderServersPage();
    t2(serverRows().length === 1 && serverRows()[0].innerHTML.includes('Alpha VLESS'),
      'Servers filter chips: the list filters by protocol');
    serversFilter = 'all';
    renderServersPage();
    const rowB = serverRows()[1];
    await rowB.onclick();
    t2(store.selectedProfileId === 'pb' && has(c => c[0] === 'store.set' && c[1] === 'selectedProfileId' && c[2] === 'pb'),
      'Servers row click: selection changes AND persists');

    /* ---------- Kebab menu: the four mutations ---------- */
    renderServersPage();
    const rowA = serverRows()[0];
    rowA._q['.kebab'].onclick({ stopPropagation() {} });
    let menu = lastMenu();
    t2(!!menu && !!menuItem(menu, 'Restore from quarantine') && !!menuItem(menu, 'Reset traffic')
      && !!menuItem(menu, 'Rename') && !!menuItem(menu, 'Delete'),
      'Kebab menu: quarantined row offers Restore + Reset traffic + Rename + Delete');
    menuItem(menu, 'Restore from quarantine').onclick({ stopPropagation() {} }); await tick();
    t2(pA.quarantined === false && pA.failStreak === 0 && has(c => c[0] === 'store.set' && c[1] === 'profiles'),
      'Kebab Restore from quarantine: flags cleared AND persisted');
    rowA._q['.kebab'].onclick({ stopPropagation() {} }); menu = lastMenu();
    menuItem(menu, 'Reset traffic').onclick({ stopPropagation() {} }); await tick();
    t2(pA.upBytes === 0 && pA.downBytes === 0, 'Kebab Reset traffic: counters zeroed');
    rowA._q['.kebab'].onclick({ stopPropagation() {} }); menu = lastMenu();
    menuItem(menu, 'Rename').onclick({ stopPropagation() {} }); await tick();
    let dlg = lastDialog(); let parts = dialogParts(dlg);
    parts.input.value = 'Alpha Renamed'; parts.ok.click(); await tick();
    t2(pA.name === 'Alpha Renamed', 'Kebab Rename: emberPrompt value persisted on the profile');
    store.selectedProfileId = 'pb';
    renderServersPage();
    const rowB2 = serverRows()[1];
    rowB2._q['.kebab'].onclick({ stopPropagation() {} }); menu = lastMenu();
    menuItem(menu, 'Delete').onclick({ stopPropagation() {} }); await tick();
    dlg = lastDialog(); parts = dialogParts(dlg); parts.ok.click(); await tick();
    t2(!store.profiles.some(p => p.id === 'pb') && store.selectedProfileId === 'pa'
      && has(c => c[0] === 'store.set' && c[1] === 'selectedProfileId' && c[2] === 'pa'),
      'Kebab Delete: profile removed; selection fix-up re-picks and persists');

    /* ---------- Dialogs: resolution semantics ---------- */
    let res = emberPrompt('Name?', 'old'); await tick();
    pressKey('Escape'); t2((await res) === null, 'emberPrompt: Escape resolves null (caller aborts)');
    res = emberPrompt('Name?', 'old'); await tick();
    dialogParts(lastDialog()).input.value = 'typed'; pressKey('Enter');
    t2((await res) === 'typed', 'emberPrompt: Enter resolves the typed value');
    res = emberConfirm('Sure?'); await tick();
    dialogParts(lastDialog()).cancel.click(); t2((await res) === false, 'emberConfirm: Cancel resolves false');
    res = emberConfirm('Sure?'); await tick();
    const wrap = lastDialog();
    wrap._listeners.mousedown[0]({ target: wrap }); t2((await res) === false, 'emberConfirm: backdrop click resolves false');
    // showMenu outside-click close
    const anchor = new El('div'); showMenu(anchor, [{ label: 'X', fn: () => {} }]); await sleep(10);
    const m2 = lastMenu();
    for (const f of [...(docListeners.click || [])]) f({});
    t2(!!m2 && m2.removed === true, 'showMenu: an outside click closes the menu');

    /* ---------- Toolbar: Import menu (paste link / QR / subscription) ---------- */
    const search = new El('div'); document._qs['.search'] = search;
    const srvQ = new El('input'); document._byId['srv-q'] = srvQ;
    const bImport = new El('div'); bImport.textContent = 'Import ▾';
    const bSpeed = new El('div'); bSpeed.textContent = 'Speed test';
    const bDns = new El('div'); bDns.textContent = 'Edit DNS';
    document._qsa['.tbtn'] = [bImport, bSpeed, bDns];
    /* BUILD 2062 FIX (B-5): the static .fchip chips are gone —
     * group chips render into #srv-chips and protocol filtering
     * moved to the FILTER button's menu. Exercise that menu. */
    const filterBtn = new El('div');
    document._qsa['[data-act="filter"]'] = [filterBtn];
    store.profiles = []; store.selectedProfileId = null; store.settings = { hwid: 'HWID-1' };
    wireServersPage();
    srvQ.oninput({ target: { value: 'ALPHA' } });
    t2(serversQuery === 'alpha', 'Servers search input: typing re-filters (query lower-cased into the render)');
    filterBtn.onclick(); menu = lastMenu();
    t2(!!menuItem(menu, 'Trojan'), 'Servers FILTER button: protocol menu offers Trojan');
    menuItem(menu, 'Trojan').onclick({ stopPropagation() {} });
    t2(serversFilter === 'trojan', 'Servers filter menu: Trojan switches the protocol filter to trojan');
    filterBtn.onclick(); menu = lastMenu();
    menuItem(menu, 'All protocols').onclick({ stopPropagation() {} });
    t2(serversFilter === 'all', 'Servers filter menu: All protocols restores the filter');
    bImport.onclick(); menu = lastMenu();
    /* BUILD 2064 (M-1 custom import): the paste entry was renamed
     * 'Paste link or JSON…' (it now also accepts a full Xray JSON
     * config / single outbound) and the menu gained Add manually /
     * Add custom config / Add custom outbound. The paste/QR/
     * subscription effects below are exercised unchanged. */
    t2(!!menuItem(menu, 'Paste link or JSON…') && !!menuItem(menu, 'Add manually…') &&
       !!menuItem(menu, 'Add custom config…') && !!menuItem(menu, 'Add custom outbound…') &&
       !!menuItem(menu, 'QR image…') && !!menuItem(menu, 'Add subscription…'),
      'Import menu: Paste link or JSON / Add manually / Add custom config / Add custom outbound / QR image / Add subscription all offered (BUILD 2064 rename + custom entries)');
    menuItem(menu, 'Paste link or JSON…').onclick({ stopPropagation() {} }); await tick();
    dlg = lastDialog(); parts = dialogParts(dlg);
    parts.input.value = VLESS; parts.ok.click(); await tick();
    t2(store.profiles.length === 1 && store.profiles[0].name === 'NodeA' && store.profiles[0].engine === 'v2ray',
      'Import Paste link: the vless link parses into a stored profile');
    // QR image import: the hidden input is created, the picked file decoded
    window.EmberQr.decodeFromFile = async () => VLESS2;
    bImport.onclick(); menu = lastMenu();
    menuItem(menu, 'QR image…').onclick({ stopPropagation() {} }); await tick();
    const qrInput = createdEls.filter(e => e.id === 'ember-qr-import').pop();
    t2(!!qrInput, 'Import QR image: the hidden file input is created and clicked');
    qrInput.files = [{ name: 'qr.png' }]; await qrInput.onchange(); await tick();
    t2(store.profiles.some(p => p.name === 'NodeB'), 'Import QR image: the decoded payload imports as a profile');
    window.EmberQr.decodeFromFile = async () => null;
    // Subscription: HWID header (src2 sub_fetcher shape) + record + refetch-replace
    fetchPlan.fn = async () => ({ ok: true, text: Buffer.from(VLESS + '\\n' + VLESS2).toString('base64') });
    bImport.onclick(); menu = lastMenu();
    menuItem(menu, 'Add subscription…').onclick({ stopPropagation() {} }); await tick();
    dlg = lastDialog(); parts = dialogParts(dlg);
    parts.input.value = 'https://sub.example.com/feed'; parts.ok.click(); await tick(14);
    const fetchCall = calls.filter(c => c[0] === 'fetchText').pop();
    t2(!!fetchCall && fetchCall[1] === 'https://sub.example.com/feed'
      && fetchCall[2] && fetchCall[2]['x-hwid'] === 'HWID-1',
      'Add subscription: body fetched via net:fetchText WITH the inherited x-hwid header', JSON.stringify(fetchCall));
    t2(store.profiles.filter(p => p.group === 'sub.example.com').length === 2
      && store.subscriptions.length === 1 && (await subscriptionUrl(store.subscriptions[0])) === 'https://sub.example.com/feed',
      'Add subscription: configs added under the host-only group (never the URL — NEW-1); record persisted, URL vaulted/recoverable via subscriptionUrl (C-1)');
    fetchPlan.fn = async () => ({ ok: true, text: Buffer.from(VLESS2).toString('base64') });
    const note = await importSubscription('https://sub.example.com/feed', store.subscriptions[0]);
    t2(store.profiles.filter(p => p.group === 'sub.example.com').length === 1
      && store.profiles.find(p => p.group === 'sub.example.com').name === 'NodeB',
      'Subscription refetch: the previous group members are replaced, not duplicated', note);
    // Boot refresh gating: toggle off -> nothing; fresh -> skip; stale -> fetch
    calls.length = 0;
    store.settings = { subscriptionAutoUpdate: false };
    await refreshSubscriptionsOnBoot();
    t2(!has(c => c[0] === 'fetchText'), 'Boot subscription refresh: toggle OFF fetches nothing');
    store.settings = { subscriptionAutoUpdate: true, subRefreshHours: 24 };
    store.subscriptions[0].lastFetchedAt = Date.now();
    await refreshSubscriptionsOnBoot();
    t2(!has(c => c[0] === 'fetchText'), 'Boot subscription refresh: a fresh subscription is skipped (interval honoured)');
    store.subscriptions[0].lastFetchedAt = 0;
    await refreshSubscriptionsOnBoot();
    t2(has(c => c[0] === 'fetchText'), 'Boot subscription refresh: a stale subscription is refetched on launch');
    // Edit DNS toolbar dispatch (BUILD 2060: the Servers Ping-all
    // button is removed — owner order, no Ping All / Test All)
    location.hash = ''; bDns.onclick();
    t2(location.hash === '#/settings' && pendingCardScroll === 'DNS',
      'Servers Edit DNS button: navigates to Settings with the DNS card targeted');

    /* ---------- Logs page: chips / Refresh / Clear ---------- */
    LOGS.clear(); LOGS.push('xray', 'line one'); LOGS.push('service', 'svc line');
    const logsView = new El('div'); document._byId['logs-view'] = logsView;
    const logsCount = new El('div'); document._byId['logs-count'] = logsCount;
    const logsSrcs = new El('div'); document._byId['logs-srcs'] = logsSrcs;
    const chipLogAll = new El('span'); chipLogAll.textContent = 'all';
    const chipLogXray = new El('span'); chipLogXray.textContent = 'xray';
    logsSrcs._qsa['.pchip'] = [chipLogAll, chipLogXray];
    const btnRefresh = new El('button'); const btnClear = new El('button');
    document._qs['[data-action="logs-refresh"]'] = btnRefresh;
    document._qs['[data-action="logs-clear"]'] = btnClear;
    logsSource = 'all';
    wireLogsPage();
    t2(logsView.textContent.includes('[xray]') && logsView.textContent.includes('line one')
      && logsCount.textContent.includes('2 line(s) across all sources'),
      'Logs page: all-sources view renders buffered lines with source tags + count', logsCount.textContent);
    chipLogXray.onclick();
    t2(logsSource === 'xray' && logsView.textContent.includes('line one') && !logsView.textContent.includes('svc line'),
      'Logs source chips: the view filters to the chosen source');
    LOGS.push('xray', 'line two'); btnRefresh.onclick();
    t2(logsView.textContent.includes('line two'), 'Logs Refresh: newly arrived lines render');
    calls.length = 0; await btnClear.onclick();
    t2(LOGS.lines('xray').length === 0 && LOGS.lines('service').length === 1 && has(c => c[0] === 'render'),
      'Logs Clear: only the shown source buffer empties; the page re-renders');

    /* ---------- Window controls + maximize glyph ---------- */
    const wMin = new El('div'), wMax = new El('div'), wClose = new El('div');
    document._byId['win-min'] = wMin; document._byId['win-max'] = wMax; document._byId['win-close'] = wClose;
    wMax.innerHTML = 'MAXGLYPH';
    wireWindowControls();
    await wMin.onclick(); await wClose.onclick(); await wMax.onclick();
    t2(has(c => c[0] === 'win.minimize') && has(c => c[0] === 'win.close') && has(c => c[0] === 'win.maximizeToggle'),
      'Window controls: min / close / maximize each POST their window route');
    setMaxGlyph(true);
    t2(wMax.title === 'Restore' && wMax.innerHTML !== 'MAXGLYPH', 'Maximize glyph: the win:maximized push swaps the glyph to Restore');
    setMaxGlyph(false);
    t2(wMax.title === 'Maximize' && wMax.innerHTML === 'MAXGLYPH', 'Maximize glyph: unmaximize push restores the original glyph');

    /* ---------- Emergency walk ---------- */
    const eA = { id: 'ea', name: 'Current', protocol: 'vless', engine: 'v2ray', address: 'a', port: 443, lastPingMs: 90 };
    const eB = { id: 'eb', name: 'Slow', protocol: 'vless', engine: 'v2ray', address: 'b', port: 443, lastPingMs: 80 };
    const eC = { id: 'ec', name: 'Fast', protocol: 'vless', engine: 'v2ray', address: 'c', port: 443, lastPingMs: 20 };
    store.profiles = [eA, eB, eC]; store.selectedProfileId = 'ea'; store.settings = { tunMode: true };
    const altBtn = label => { const w = document.body.children.filter(c => c.id === 'ember-alt-dialog' && !c.removed).pop();
      return w ? w.children[0].children.find(c => c.textContent === label) : null; };
    showEmergencyAlternatives('v2ray', new Error('boom'));
    t2(!!altBtn('Try next best config') && !!altBtn('Switch capture mode and retry') && !!altBtn('Enable ByeDPI hop and retry')
      && !!altBtn('Open logs') && !!altBtn('Save problem report') && !!altBtn('Dismiss'),
      'Emergency walk: all five actions + Dismiss are offered for a V2Ray failure');
    calls.length = 0;
    await altBtn('Try next best config').onclick();
    t2(store.selectedProfileId === 'ec' && has(c => c[0] === 'toggleConnect' && c[1] === 'v2ray'),
      'Emergency Try next best: lowest-ping non-quarantined config selected and retried');
    showEmergencyAlternatives('v2ray', new Error('boom')); calls.length = 0;
    await altBtn('Switch capture mode and retry').onclick();
    t2(store.settings.tunMode === false && has(c => c[0] === 'toggleConnect'),
      'Emergency Switch capture mode: tunMode flips (persisted) and the connect retries');
    t2(!('systemProxy' in (store.settings || {})),
      'Emergency Switch capture mode: no write-only systemProxy key is written (F-15e stays fixed)');
    showEmergencyAlternatives('v2ray', new Error('boom')); calls.length = 0;
    await altBtn('Enable ByeDPI hop and retry').onclick();
    t2(store.settings.byedpiHop === true && has(c => c[0] === 'toggleConnect'),
      'Emergency ByeDPI hop: byedpiHop persisted ON and the connect retries through ciadpi');
    showEmergencyAlternatives('v2ray', new Error('boom'));
    await altBtn('Open logs').onclick();
    t2(location.hash === '#/logs', 'Emergency Open logs: navigates to the Logs page');
    showEmergencyAlternatives('v2ray', new Error('boom')); calls.length = 0;
    await altBtn('Save problem report').onclick();
    t2(has(c => c[0] === 'saveProblemReport'), 'Emergency Save problem report: the report flow runs');
    showEmergencyAlternatives('v2ray', new Error('boom'));
    const altWrap = document.body.children.filter(c => c.id === 'ember-alt-dialog' && !c.removed).pop();
    await altBtn('Dismiss').onclick();
    t2(altWrap.removed === true, 'Emergency Dismiss: the walk closes');
    // Exactly one notice: an unrelated dialog open -> sticky bar fallback, no walk
    calls.length = 0;
    const pending = emberConfirm('unrelated'); await tick();
    showEmergencyAlternatives('v2ray', new Error('boom2'));
    t2(!document.body.children.some(c => c.id === 'ember-alt-dialog' && !c.removed)
      && has(c => c[0] === 'error' && /boom2/.test(c[1])),
      'Emergency walk: blocked by an unrelated dialog it falls back to the sticky error (exactly one notice)');
    pressKey('Escape'); await pending;

    /* ---------- Account: update + install-service ---------- */
    const acct = accountHTML();
    t2(acct.includes('data-action="update"') && !acct.includes('data-action="install-service"')
      && acct.includes('id="acct-ver"') && acct.includes('id="update-word"'),
      'Account page: Check-for-updates action and status ids are on the surface; the Install-service action is retired (2050 R-04)');
    const updWord = new El('div'); document._byId['update-word'] = updWord;
    updPlan.fn = async () => ({ available: true, version: '9.9', name: 'Ralysnd Ember 9.9', url: 'https://example.com/dl' });
    const updPromise = checkUpdate(); await tick();
    dialogParts(lastDialog()).ok.click(); await updPromise;
    t2(has(c => c[0] === 'openExternal' && c[1] === 'https://example.com/dl')
      && updWord.textContent.includes('9.9'),
      'Account Check for updates: available -> word paints; confirm -> the download opens externally');
    updPlan.fn = async () => { throw new Error('bridge down'); };
    await checkUpdate();
    t2(updWord.textContent.includes('Update check failed') && has(c => c[0] === 'note' && /Update check failed/.test(c[1])),
      'Account Check for updates: a bridge failure is VISIBLE (word + note), never silent');
    calls.length = 0;
    t2(typeof installService === 'undefined' && !/install/.test(httpApiSrc) && !document._byId['svcinstall'],
      'Account Install service (2050 R-04): the svc:install flow is retired — no bridge, no HTTP route, no Install button in the bar');
  })();
  `;
  /* The Servers-page chunk calls pingProfileInto, which lives
   * outside every extracted chunk (stale since before the cut,
   * verified against HEAD) — pull the function verbatim from
   * the live source (brace-matched). */
  const pingStart = appSrc.indexOf('async function pingProfileInto(p, el) {');
  let pingDepth = 0, pingEnd = -1;
  for (let i = appSrc.indexOf('{', pingStart); i < appSrc.length; i++) {
    if (appSrc[i] === '{') pingDepth++;
    else if (appSrc[i] === '}') { pingDepth--; if (pingDepth === 0) { pingEnd = i + 1; break; } }
  }
  const pingFn = appSrc.slice(pingStart, pingEnd);
  const p = eval(prelude + '\n' + pingFn + '\n' + chunks.join('\n') + '\n' + driver);
  await p;
}

/* =================================================================
 * PART 3 — the REAL main.js under a stubbed 'electron' module:
 * window IPC, closeToTray, tray, shortcut, backup/save dialogs
 * ================================================================= */
/* =================================================================
 * PART 3 — the REAL main.js under a stubbed 'electron' module:
 * window controls, closeToTray, tray, shortcut, backup/save
 * dialogs — all driven through the REAL HTTP API server main
 * starts on ready (BUILD 2059 R-HTTP: the ipcMain edge is
 * deleted; the same main functions answer HTTP routes now).
 * A real WebSocket client watches the push channel for the
 * shortcut broadcast.
 * ================================================================= */
async function part3() {
  /* CI run 48362800615 lock: part1's stub host must be STOPPED
   * before the real main.js starts (restore() alone leaves its
   * listener on 35281 and main.js falls back to a random port).
   * Assert the stop directly: a bind probe cannot tell our own
   * leaked listener from a legitimate outside holder of the
   * port, and an outside holder is correctly handled by the
   * fallback path below. A leak fails here instead of silently
   * testing the fallback path. */
  ok(part1Host !== null && part1Host.stopped === true,
    'P3 precondition: part1 stopped its stub host before main.js starts (no leaked 35281 listener)');
  if (!part1Host || part1Host.stopped !== true) return;
  const Module = require('module');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2048i-'));
  fs.writeFileSync(path.join(tmp, 'ember-state.json'), JSON.stringify({
    version: 1, selectedEngine: 'v2ray',
    profiles: [{ id: 'bk1', name: 'Backup Node', protocol: 'vless' }],
    subscriptions: [], selectedProfileId: 'bk1',
    /* BUILD 2059 Phase 4 (P2/P3): seed the PRE-FIX persisted
     * values — an older build left startOnBoot + autoConnect
     * true in this store. The one-time migration at ready must
     * force both false (and the login item with them) before
     * anything else reads the store. */
    settings: { closeToTray: true, globalShortcut: false, startOnBoot: true, autoConnect: true },
  }));
  const mcalls = { loginItem: null, quit: false, tooltip: '', menu: null, shortcutReg: [], shortcutUnreg: [] };
  const appHandlers = {};
  const dialogPlan = { save: async () => ({ canceled: true }), open: async () => ({ canceled: true }) };
  let resolveReady;
  const readyP = new Promise(r => { resolveReady = r; });
  class FakeBW {
    constructor() {
      this._h = {}; this._max = false;
      this.minCalls = 0; this.hideCalls = 0; this.showCalls = 0; this.focusCalls = 0;
      const self = this;
      this.webContents = { send: (...a) => {}, once: () => {}, on: () => {} };
      FakeBW.last = self;
    }
    on(ev, fn) { this._h[ev] = fn; }
    center() {} loadFile() {}
    loadURL() { return Promise.resolve(); }
    isDestroyed() { return false; }
    isVisible() { return true; }
    isMaximized() { return this._max; }
    maximize() { this._max = true; } unmaximize() { this._max = false; }
    minimize() { this.minCalls++; }
    hide() { this.hideCalls++; } show() { this.showCalls++; } focus() { this.focusCalls++; }
    close() { const h = this._h.close; if (h) h({ preventDefault: () => { this._prevented = true; } }); }
    getBounds() { return { x: 0, y: 0, width: 1000, height: 800 }; }
    setBounds() {}
  }
  class FakeTray {
    constructor() { FakeTray.last = this; }
    setToolTip(t) { mcalls.tooltip = t; }
    setContextMenu(m) { mcalls.menu = m; }
  }
  const electronStub = {
    app: {
      isPackaged: false,
      commandLine: { appendSwitch() {} },
      setPath() {},
      getPath: () => tmp,
      getVersion: () => '2.2.0',
      setLoginItemSettings: o => { mcalls.loginItem = o; },
      requestSingleInstanceLock: () => true,
      on: (ev, fn) => { appHandlers[ev] = fn; },
      whenReady: () => readyP,
      quit: () => { mcalls.quit = true; },
    },
    BrowserWindow: FakeBW,
    Tray: FakeTray,
    Menu: { buildFromTemplate: t => t },
    ipcMain: { handle: () => {}, on: () => {} },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: s => Buffer.from(String(s)),
      decryptString: b => Buffer.from(b).toString(),
    },
    shell: { openExternal: () => {} },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true, resize: () => ({}) }), createEmpty: () => ({}) },
    screen: {
      getDisplayNearestPoint: () => ({ workAreaSize: { width: 1600, height: 1000 } }),
      getPrimaryDisplay: () => ({ workAreaSize: { width: 1600, height: 1000 } }),
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 1000 } }),
      on() {},
    },
    dialog: {
      showSaveDialog: (...a) => dialogPlan.save(...a),
      showOpenDialog: (...a) => dialogPlan.open(...a),
    },
    session: { fromPartition: () => ({ webRequest: { onBeforeRequest() {} } }) },
    globalShortcut: {
      register: (acc, cb) => { mcalls.shortcutReg.push([acc, cb]); return true; },
      unregister: acc => { mcalls.shortcutUnreg.push(acc); },
      unregisterAll: () => {},
    },
  };
  const origLoad = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? electronStub : origLoad.call(this, req, ...rest); };
  try { require(path.join(__dirname, '..', 'main.js')); } finally { Module._load = origLoad; }
  resolveReady();
  await sleep(50);
  /* The port file lands next to the host log — main.js:305
   * writes it beside hostLog.filePath, and host-log.js's
   * defaultLogPath puts that log under %ProgramData% on
   * Windows (os.tmpdir() only on non-Windows dev hosts).
   * Derive the path from the SAME function main.js uses: a
   * hardcoded tmpdir path reads a file main.js never writes
   * on Windows (CI run 48362800615: the server wrote
   * C:\ProgramData\Ralysnd Ember\ember2059-api.json while
   * this poll read %TEMP%\Ralysnd Ember\ember2059-api.json
   * and got null). Poll briefly for it. */
  const { defaultLogPath } = require('../host/host-log');
  const portFile = path.join(path.dirname(defaultLogPath(process.env)), 'ember2059-api.json');
  let portInfo = null;
  for (let i = 0; i < 50 && !portInfo; i++) {
    try { portInfo = JSON.parse(fs.readFileSync(portFile, 'utf8')); } catch {}
    if (!portInfo) await sleep(100);
  }
  ok(!!portInfo && !!portInfo.port, 'P3 Misc: the real main.js loaded under the electron stub; the HTTP API server wrote its port file', JSON.stringify(portInfo));
  /* A missing port file is a recorded FAIL, not a harness
   * crash: without this guard a null portInfo throws
   * TypeError at the next line and the suite dies with
   * HARNESS ERROR instead of a clean failure (CI run
   * 48362800615). */
  if (!portInfo || !portInfo.port) return;
  /* BUILD 2059 Phase 4 (P2/P3) migration lock: the pre-fix
   * store seeded above carried startOnBoot:true +
   * autoConnect:true. The ready-time migration must have
   * forced both false in the persisted store, marked itself
   * applied, and the login-item side effect must have applied
   * the migrated false (no Ember entry at logon). */
  let migrated = null;
  try { migrated = JSON.parse(fs.readFileSync(path.join(tmp, 'ember-state.json'), 'utf8')); } catch {}
  ok(!!migrated && migrated.settings && migrated.settings.startOnBoot === false &&
     migrated.settings.autoConnect === false && migrated.pcFix2059MigrationApplied === true,
    'P3 Migration (BUILD 2059 Phase 4): the pre-fix store was reset (startOnBoot + autoConnect false, flag applied)', JSON.stringify(migrated && migrated.settings));
  ok(!!mcalls.loginItem && mcalls.loginItem.openAtLogin === false,
    'P3 Migration (BUILD 2059 Phase 4): the login item was cleared at ready from the migrated store', JSON.stringify(mcalls.loginItem));
  const base = 'http://127.0.0.1:' + portInfo.port;
  const indexRes = await fetch(base + '/');
  const indexText = await indexRes.text();
  const tm = /window\.__EMBER_API_TOKEN__="([0-9a-f]+)"/.exec(indexText);
  const token = tm ? tm[1] : '';
  ok(!!token, 'P3 Misc: GET / embeds the API token for the renderer');
  const api = async (method, p, body) => {
    const r = await fetch(base + p, { method,
      headers: { 'x-ember-api-token': token, Origin: base, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return r.json().catch(() => null);
  };
  const win = FakeBW.last;
  ok(!!win && !!FakeTray.last, 'P3 Misc: window + tray created on ready');
  ok(mcalls.tooltip === 'Ralysnd Ember — Not protected',
    'P3 Tray: initial tooltip carries the protection word', mcalls.tooltip);
  // Window routes
  await api('POST', '/api/window/minimize', {});
  ok(win.minCalls === 1, 'P3 Window: POST /api/window/minimize minimizes the window');
  const r1 = await api('POST', '/api/window/maximize-toggle', {});
  ok(r1 && r1.ok === true && r1.result && r1.result.maximized === true && win.isMaximized(), 'P3 Window: maximize-toggle maximizes and returns the new state', JSON.stringify(r1));
  const r2 = await api('POST', '/api/window/maximize-toggle', {});
  ok(r2 && r2.result && r2.result.maximized === false && !win.isMaximized(), 'P3 Window: a second toggle restores');
  const rMax = await api('GET', '/api/window/maximized');
  ok(rMax && rMax.result && rMax.result.maximized === false, 'P3 Window: GET /api/window/maximized reports the live state');
  // closeToTray interception (settings seeded closeToTray:true, tray exists)
  await api('POST', '/api/window/close', {});
  ok(win._prevented === true && win.hideCalls === 1 && mcalls.quit === false,
    'P3 Window: POST /api/window/close with closeToTray hides to the tray instead of quitting');
  // Tray menu: Show / protection push / Quit
  const showItem = mcalls.menu.find(i => i.label === 'Show');
  showItem.click();
  ok(win.showCalls >= 1 && win.focusCalls >= 1, 'P3 Tray: Show brings the window back (show + focus)');
  const prot = await api('POST', '/api/protection', { word: 'Protected' });
  ok(prot && prot.ok === true && mcalls.tooltip === 'Ralysnd Ember — Protected'
    && mcalls.menu[0].label === 'Ralysnd Ember — Protected' && mcalls.menu[0].enabled === false,
    'P3 Tray: the protection word repaints tooltip + the disabled header item', JSON.stringify(prot));
  // Settings side effects through the real store route
  await api('PUT', '/api/store/settings', { value: { closeToTray: true, globalShortcut: true, startOnBoot: true } });
  ok(mcalls.loginItem && mcalls.loginItem.openAtLogin === true,
    'P3 Settings side effect: startOnBoot reaches app.setLoginItemSettings');
  ok(mcalls.shortcutReg.length === 1 && mcalls.shortcutReg[0][0] === 'CommandOrControl+Alt+E',
    'P3 Shortcut: globalShortcut ON registers Ctrl+Alt+E');
  // Watch the push channel for the shortcut broadcast.
  const wsMsgs = [];
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws?token=' + token);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; setTimeout(() => rej(new Error('ws open timeout')), 5000); });
  ws.onmessage = ev => { try { wsMsgs.push(JSON.parse(ev.data)); } catch {} };
  await sleep(30);
  mcalls.shortcutReg[0][1]();
  await sleep(150);
  ok(wsMsgs.some(m => (m.event || m.type) === 'app.shortcutToggle'),
    'P3 Shortcut: pressing it broadcasts app.shortcutToggle to the renderer (toggleConnect lives there)', JSON.stringify(wsMsgs));
  try { ws.close(); } catch {}
  await api('PUT', '/api/store/settings', { value: { closeToTray: true, globalShortcut: false, startOnBoot: false } });
  ok(mcalls.shortcutUnreg.includes('CommandOrControl+Alt+E') && mcalls.loginItem.openAtLogin === false,
    'P3 Shortcut: globalShortcut OFF unregisters; startOnBoot OFF clears the login item');
  // Backup export/import through the real dialogs
  const savePath = path.join(tmp, 'out-backup.json');
  dialogPlan.save = async () => ({ canceled: false, filePath: savePath });
  const exp = await api('POST', '/api/backup/export', {});
  let exported = null;
  try { exported = JSON.parse(fs.readFileSync(savePath, 'utf8')); } catch {}
  ok(exp && exp.result && exp.result.ok === true && !!exported && exported.profiles[0].id === 'bk1',
    'P3 Pickers: backup export writes the full state JSON to the chosen path', JSON.stringify(exp));
  const impPath = path.join(tmp, 'in-backup.json');
  fs.writeFileSync(impPath, JSON.stringify({ profiles: [{ id: 'bk2' }], settings: {} }));
  dialogPlan.open = async () => ({ canceled: false, filePaths: [impPath] });
  const imp = await api('POST', '/api/backup/import', {});
  ok(imp && imp.result && imp.result.ok === true && imp.result.data.profiles[0].id === 'bk2',
    'P3 Pickers: backup import reads + parses the chosen file for the renderer to validate', JSON.stringify(imp));
  fs.writeFileSync(impPath, 'this is not json');
  const impBad = await api('POST', '/api/backup/import', {});
  ok(impBad && impBad.result && impBad.result.ok === false && /not valid JSON/.test(impBad.result.error || ''),
    'P3 Pickers: a corrupt backup file is refused with the parse reason', JSON.stringify(impBad));
  dialogPlan.open = async () => ({ canceled: true });
  const impCancel = await api('POST', '/api/backup/import', {});
  ok(impCancel && impCancel.result && impCancel.result.ok === false && impCancel.result.cancelled === true,
    'P3 Pickers: cancelling the open dialog reports cancelled, not an error', JSON.stringify(impCancel));
  // Problem-report save dialog + daily report writer
  const repPath = path.join(tmp, 'report.txt');
  dialogPlan.save = async () => ({ canceled: false, filePath: repPath });
  const sv = await api('POST', '/api/reports/save-text', { suggestedName: 'ember-report.txt', text: 'REPORT BODY' });
  ok(sv && sv.result && sv.result.ok === true && fs.readFileSync(repPath, 'utf8') === 'REPORT BODY',
    'P3 Pickers: saveTextFile writes the report to the user-chosen path', JSON.stringify(sv));
  dialogPlan.save = async () => ({ canceled: true });
  const svCancel = await api('POST', '/api/reports/save-text', { suggestedName: 'x.txt', text: 'y' });
  ok(svCancel && svCancel.result && svCancel.result.ok === false && svCancel.result.cancelled === true, 'P3 Pickers: cancelling the save dialog reports cancelled', JSON.stringify(svCancel));
  const daily = await api('POST', '/api/reports/daily', { date: '2026-11-30', text: 'daily body' });
  ok(daily && daily.result && daily.result.ok === true && fs.readFileSync(path.join(tmp, 'reports', '2026-11-30.txt'), 'utf8') === 'daily body',
    'P3 Misc: saveDailyReport writes userData/reports/<date>.txt', JSON.stringify(daily));
  const dailyBad = await api('POST', '/api/reports/daily', { date: '30-11-2026', text: 'x' });
  ok(dailyBad && dailyBad.result && dailyBad.result.ok === false, 'P3 Misc: saveDailyReport refuses a non-YYYY-MM-DD date', JSON.stringify(dailyBad));
  // Quit last (flips the internal quitting flag)
  const quitItem = mcalls.menu.find(i => i.label === 'Quit');
  quitItem.click();
  ok(mcalls.quit === true, 'P3 Tray: Quit quits the app (bypassing closeToTray)');
}

/* =================================================================
 * PART 4 — source locks for the bindings a fake DOM cannot reach
 * ================================================================= */
function part4() {
  ok(appSrc.includes("document.querySelectorAll('[data-action=\"update\"]').forEach(b => b.onclick = checkUpdate);"),
    'P4 Account: wireControls binds every [data-action=update] (Account + Settings) to checkUpdate');
  ok(!appSrc.includes('data-action="install-service"') && !appSrc.includes('installService'),
    'P4 Account (2050 R-04): no [data-action=install-service] binding remains — the Install flow is retired');
  ok(!appSrc.includes("getElementById('svcinstall')"),
    'P4 Account/service bar (2050 R-04): no svcinstall button is wired anywhere in app.js');
  ok(/pattern: \['api', 'net', 'dns-probe'\]/.test(httpApiSrc) &&
     /apiPost\('\/api\/net\/dns-probe'/.test(appSrc),
    'P4 Bridges: POST /api/net/dns-probe exists and the inspector DNS ping calls it (inspector DNS ping + blocked watcher)');
  ok(!/install/.test(httpApiSrc) && !appSrc.includes('installService'),
    'P4 Bridges (2050 R-04): no svc:install route remains — the retired flow is gone from the HTTP API too');
  ok(/dnsProbe/.test(mainSrc),
    'P4 Bridges: main wires dnsProbe (SOCKS5 DNS probe) into the HTTP API');
  /* CI run 48362800615 locks: the P3 port-file path must be
   * derived from host-log defaultLogPath — the same function
   * main.js uses — never a hardcoded tmpdir path (on Windows
   * the log + port file live under %ProgramData%, and the
   * tmpdir read returned null); and part1 must STOP its stub
   * host, because restore() alone leaves 35281 bound and
   * main.js falls back to a random port. */
  const selfSrc = fs.readFileSync(__filename, 'utf8');
  ok(/defaultLogPath\(process\.env\)/.test(selfSrc) &&
     !/path\.join\(os\.tmpdir\(\), 'Ralysnd Ember', 'ember2059-api\.json'\)/.test(selfSrc),
    'P4 CI-48362800615: the P3 port-file path is derived from defaultLogPath(process.env), never a hardcoded tmpdir path');
  ok(/await host1\.stop\(\)/.test(selfSrc),
    'P4 CI-48362800615: part1 stops its stub host (restore() alone leaves 35281 bound)');
  /* BUILD 2062 FIX2 (renderInspector removal): the inspector is gone —
   * its CONNECT/DISCONNECT flip lives in the row kebab (P2 drives it),
   * and liveProfileSession is the gate the kebab/DNS-ping paths use. */
  ok(!/function renderInspector\(\)/.test(appSrc),
    'P4 F-17 lock: renderInspector() is removed (dead code since the B-5 grouped view)');
  ok(/label: liveConnected \? 'Disconnect' : 'Connect'/.test(appSrc),
    'P4 F-17 lock: the row kebab Connect item flips to Disconnect for the live profile');
  const helperSlice = sliceOf(appSrc, 'function liveProfileSession(p)', 'function wireServersPage');
  ok(helperSlice.includes('CTRLS.singbox') && helperSlice.includes('isConnectedWord(engineState.get(face))')
    && helperSlice.includes('connectedProfileFor(face)'),
    'P4 F-17 lock: liveProfileSession checks the sing-box owner, the connected word, and session identity (ADV11-1)');
}

(async () => {
  const EC = await part1();
  await part2(EC);
  await part3();
  part4();
  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
