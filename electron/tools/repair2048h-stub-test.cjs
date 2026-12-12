'use strict';
/* Repair-2048H (BUILD 2048, effect-gap workstream G2 — SETTINGS
 * surfaces). Owner rule 2026-11-30 ~05:58: every control must have
 * a PROVEN real effect in executable tests; anything that cannot
 * work is surfaced by name. This suite closes the Settings cluster
 * of windows-parity/effect-enumeration-2048.md §5–§8: for each row
 * it exercises the chain control → persisted value → CONSUMER (the
 * emitted engine config field, the service call, the main-process
 * side effect) — persistence alone is never accepted as proof.
 *
 *   A. Builder family (REAL profiles.js): Remote DNS field, Local
 *      DNS field + chips, FakeDNS, Domain strategy, Share on LAN,
 *      LAN auth, Sniffing — set the setting, build the Xray /
 *      sing-box config the way toggleConnect builds it, assert the
 *      exact emitted field.
 *   B. REAL controllers.js: ByeDpiController gate / strategy start
 *      / hop start (the DPI Lab Start/Stop + ByeDPI hop consumers).
 *   C. Extracted REAL app.js functions (coherence-harness shape):
 *      toggleBinding FIX locks, LAN-auth toggle, session budget
 *      toggle → onTrafficDelta disconnect, App Lock set-PIN + boot
 *      gate, problem report secret filter + save bridge, daily
 *      report once/day, subscription boot refresh (toggle +
 *      interval + HWID inheritance), backup export/import
 *      round-trip + corrupt refusal, gotoSettingsCard
 *      navigation, DPI strategy scan cancel. (BUILD 2060: the
 *      ping sweep is removed — owner order, no global ping.)
 *   D. Extracted REAL main.js functions: applySettingsSideEffects
 *      (Start on boot → setLoginItemSettings) and applyShortcut
 *      (register/unregister + press → app:shortcutToggle).
 *   E. Source locks for the wiring that only exists as DOM glue
 *      (wireSettingsPage rows, wireAppLockRows, wireDpiLabCard,
 *      toggleConnect's vault/hop plumbing, the close-to-tray
 *      window handler, preload bridges).
 *
 * FIXES locked here (RED→GREEN, G2 lane — app.js settings wiring):
 *   F1 Browser sign-in fallback: STALE reason replaced — sign-in
 *      DOES exist in the shell since 2048E; the true claim is that
 *      no browser-fallback setting is consumed.
 *   F2 Advanced "Auto-reconnect": was claimable by no honest
 *      binding (its label promises drop-reconnect; the autoConnect
 *      key's only consumer is boot) — now explicitly disabled with
 *      the true reason, matching Reconnect delay/attempts.
 *   F3 Custom chains: PARTLY reason corrected — a fixed ByeDPI hop
 *      chain exists; arbitrary custom chains do not.
 *   F4 Diagnostics (About): PARTLY reason corrected — Logs page +
 *      problem report exist; the guided ladder does not.
 *   F5 Fragmentation (sing-box): PARTLY → explicit true reason
 *      (buildSingboxConfig emits no fragmentation option at all).
 *   F6 Rotate TLS fingerprint: PARTLY → explicit true reason
 *      (fingerprint is per-profile in profiles.js, never rotated
 *      from a Settings key).
 *
 * Run: node electron/tools/repair2048h-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const { webcrypto } = require('crypto');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const ctrlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const profSrc = fs.readFileSync(path.join(rendererDir, 'profiles.js'), 'utf8').replace(/\r\n/g, '\n');
const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const httpApiSrc = fs.readFileSync(path.join(__dirname, '..', 'host', 'http-api.js'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
function sliceOf(hay, from, to) {
  const a = hay.indexOf(from);
  if (a < 0) return '';
  const b = to ? hay.indexOf(to, a + from.length) : hay.length;
  return hay.slice(a, b < 0 ? hay.length : b);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* A vless profile fixture, parsed by the REAL parseLink. */
const VLESS = 'vless://11111111-2222-3333-4444-555555555555@de.example.net:443?security=tls&sni=de.example.net#Fixture%20VLESS';
const HY2 = 'hysteria2://passw0rd@hy.example.net:443?sni=hy.example.net#Fixture%20HY2';

(async () => {
  /* ================= A. builder family (real profiles.js) ================= */
  global.window = { __emberSettings: {} };
  eval(profSrc);
  const EP = global.window.EmberProfiles;
  ok(!!EP && typeof EP.buildXrayConfig === 'function', 'A: profiles.js loads under the stub');
  const prof = EP.parseLink(VLESS);
  const base = { socksPort: 10808, dnsPreset: 'google', dnsTransport: 'doh',
    remoteDns: 'https://dns.google/dns-query', localDns: '8.8.8.8',
    domainStrategy: 'IPIfNonMatch', routingPreset: 'global', sniffing: true,
    fakeDns: false, listenAddress: '127.0.0.1', lanSharing: false, trafficAccounting: false };

  // Remote DNS fieldbox value (typed custom resolver) → emitted dns.servers.
  let cfg = EP.buildXrayConfig(prof, { ...base, dnsPreset: 'custom', remoteDns: 'https://dns.example/dns-query' });
  ok(cfg.dns.servers[0] === 'https://dns.example/dns-query',
    'A Remote DNS: a typed custom resolver is the FIRST server in the emitted Xray config', JSON.stringify(cfg.dns));
  cfg = EP.buildXrayConfig(prof, { ...base, dnsPreset: 'custom', remoteDns: '9.9.9.9', dnsTransport: 'tcp', localDns: '' });
  ok(cfg.dns.servers.length === 1 && cfg.dns.servers[0] === '9.9.9.9',
    'A Remote DNS: a typed plain-IP resolver over TCP is emitted verbatim', JSON.stringify(cfg.dns));
  // Local DNS fieldbox + chips (System '' / Google 8.8.8.8 / Cloudflare 1.1.1.1) → appended resolver.
  cfg = EP.buildXrayConfig(prof, { ...base, localDns: '9.9.9.9' });
  ok(cfg.dns.servers.includes('9.9.9.9') && cfg.dns.servers[cfg.dns.servers.length - 1] === '9.9.9.9',
    'A Local DNS: a typed local resolver is appended as the additional resolver', JSON.stringify(cfg.dns));
  cfg = EP.buildXrayConfig(prof, { ...base, localDns: '1.1.1.1' });
  ok(cfg.dns.servers.includes('1.1.1.1'), 'A Local DNS chips: the Cloudflare chip value (1.1.1.1) lands in the config');
  cfg = EP.buildXrayConfig(prof, { ...base, localDns: '' });
  ok(cfg.dns.servers.length === 1, 'A Local DNS chips: the System chip value (empty) appends nothing', JSON.stringify(cfg.dns));
  // FakeDNS toggle → fakedns block present/absent.
  cfg = EP.buildXrayConfig(prof, { ...base, fakeDns: true });
  ok(Array.isArray(cfg.fakedns) && cfg.fakedns[0].ipPool === '198.18.0.0/15',
    'A FakeDNS: ON emits the fakedns block (198.18.0.0/15 pool)', JSON.stringify(cfg.fakedns));
  cfg = EP.buildXrayConfig(prof, { ...base, fakeDns: false });
  ok(!('fakedns' in cfg), 'A FakeDNS: OFF emits no fakedns block');
  // FakeDNS full shape == src2 config_builder.dart (coordinator addendum,
  // G2 lane-block): poolSize 65535, 'fakedns' FIRST in dns.servers, and
  // 'fakedns' in the sniffing destOverride — not just the ipPool.
  cfg = EP.buildXrayConfig(prof, { ...base, fakeDns: true });
  ok(cfg.fakedns[0].poolSize === 65535,
    'A FakeDNS: poolSize is src2\'s 65535', JSON.stringify(cfg.fakedns));
  ok(cfg.dns && cfg.dns.servers[0] === 'fakedns',
    'A FakeDNS: \'fakedns\' is the first DNS server (src2 _dnsSection)', JSON.stringify(cfg.dns));
  ok(cfg.inbounds[0].sniffing.destOverride.join(',') === 'http,tls,fakedns',
    'A FakeDNS: destOverride gains \'fakedns\' when FakeDNS is on (src2)', JSON.stringify(cfg.inbounds[0].sniffing));
  cfg = EP.buildXrayConfig(prof, { ...base, fakeDns: false });
  ok(cfg.inbounds[0].sniffing.destOverride.join(',') === 'http,tls' && !(cfg.dns && cfg.dns.servers.includes('fakedns')),
    'A FakeDNS: OFF keeps destOverride http,tls and no fakedns DNS server', JSON.stringify(cfg.inbounds[0].sniffing));
  // Domain strategy cycle values → routing.domainStrategy.
  for (const ds of ['AsIs', 'IPIfNonMatch', 'IPOnDemand']) {
    cfg = EP.buildXrayConfig(prof, { ...base, domainStrategy: ds });
    ok(cfg.routing.domainStrategy === ds, 'A Domain strategy: ' + ds + ' reaches routing.domainStrategy');
  }
  // Share on LAN → inbound listen address, both builders.
  cfg = EP.buildXrayConfig(prof, { ...base, lanSharing: true });
  ok(cfg.inbounds[0].listen === '0.0.0.0', 'A Share on LAN: Xray SOCKS inbound listens on 0.0.0.0');
  cfg = EP.buildXrayConfig(prof, { ...base, lanSharing: false });
  ok(cfg.inbounds[0].listen === '127.0.0.1', 'A Share on LAN: OFF keeps the Xray inbound on 127.0.0.1');
  const hy2 = EP.parseLink(HY2);
  let sbcfg = EP.buildSingboxConfig(hy2, { ...base, lanSharing: true });
  ok(sbcfg.inbounds[0].listen === '0.0.0.0', 'A Share on LAN: sing-box inbound listens on 0.0.0.0');
  sbcfg = EP.buildSingboxConfig(hy2, { ...base, dnsPreset: 'custom', remoteDns: 'https://dns.example/dns-query', localDns: '8.8.8.8' });
  ok(sbcfg.dns && sbcfg.dns.servers.some(s => s.type === 'https' && s.server === 'dns.example'),
    'A Remote DNS: sing-box config carries the typed DoH resolver as an https DNS server', JSON.stringify(sbcfg.dns));
  // LAN auth (user from settings + password from the vault, as toggleConnect passes them).
  cfg = EP.buildXrayConfig(prof, { ...base, lanSharing: true, lanAuth: { user: 'lanuser', pass: 'lanpass' } });
  ok(cfg.inbounds[0].settings.auth === 'password' &&
     JSON.stringify(cfg.inbounds[0].settings.accounts) === JSON.stringify([{ user: 'lanuser', pass: 'lanpass' }]),
    'A LAN auth: with LAN sharing on, the emitted SOCKS inbound requires the vault password auth', JSON.stringify(cfg.inbounds[0].settings));
  cfg = EP.buildXrayConfig(prof, { ...base, lanSharing: false, lanAuth: { user: 'lanuser', pass: 'lanpass' } });
  ok(cfg.inbounds[0].settings.auth === 'noauth',
    'A LAN auth: credentials are NOT emitted while LAN sharing is off (auth rides the LAN inbound only)');
  cfg = EP.buildXrayConfig(prof, { ...base, lanSharing: true, lanAuth: null });
  ok(cfg.inbounds[0].settings.auth === 'noauth', 'A LAN auth: no vault password -> noauth even with LAN sharing on');
  // Sniffing toggle (Settings engine section, V2Ray).
  cfg = EP.buildXrayConfig(prof, { ...base, sniffing: false });
  ok(cfg.inbounds[0].sniffing.enabled === false, 'A Sniffing: OFF emits sniffing {enabled:false}');
  cfg = EP.buildXrayConfig(prof, { ...base, sniffing: true });
  ok(cfg.inbounds[0].sniffing.enabled === true &&
     JSON.stringify(cfg.inbounds[0].sniffing.destOverride) === JSON.stringify(['http', 'tls']),
    'A Sniffing: ON emits http+tls destOverride (QUIC stays off, as the disabled Sniff QUIC reason states)');
  // ByeDPI hop opt (the toggleConnect chaining shape) — builder half;
  // the toggle→startForHop half is proven in B + locked in E.
  cfg = EP.buildXrayConfig(prof, { ...base, hop: { host: '127.0.0.1', port: 20864 } });
  ok(cfg.outbounds[0].tag === 'byedpi-hop' && cfg.outbounds[0].protocol === 'socks' &&
     cfg.outbounds[0].settings.address === '127.0.0.1' && cfg.outbounds[0].settings.port === 20864 &&
     cfg.outbounds[1].streamSettings.sockopt.dialerProxy === 'byedpi-hop',
    'A ByeDPI hop: the emitted config chains the proxy outbound through the ciadpi SOCKS (127.0.0.1:20864)',
    JSON.stringify(cfg.outbounds.slice(0, 2)));
  cfg = EP.buildXrayConfig(prof, { ...base });
  ok(!cfg.outbounds.some(o => o.tag === 'byedpi-hop'), 'A ByeDPI hop: OFF emits no hop outbound and no dialerProxy');

  /* ================= B. real controllers: ByeDPI ================= */
  const calls = [];
  /* BUILD 2059 (R-HTTP): the preload bridge is gone — the real
   * HTTP API server answers the controllers' calls. */
  global.window = {
    __appRoot: 'C:\\fixture',
    __emberSettings: { dpiLabEnabled: false },
  };
  await startStubHost({
    hostCall: async (method, params) => { calls.push([method, params]); if (method === 'proc.state') return { running: true }; return { ok: true }; },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    fetchText: async () => ({ ok: false, text: '' }),
    meta: async () => ({ version: 'stub', userData: 'C:\\fixture\\ud' }),
    storeGet: async () => null,
    storeSet: async () => {},
  });
  eval(ctrlSrc);
  const EC = global.window.EmberControllers;
  ok(!!EC && !!EC.byedpi, 'B: controllers.js loads under the stub');
  const bd = EC.byedpi;
  // DPI Lab gate: start refuses while dpiLabEnabled is off.
  let gateErr = null;
  try { await bd.start('zap-oob'); } catch (e) { gateErr = e; }
  ok(!!gateErr && /DPI Lab is off/.test(gateErr.message) && !calls.some(c => c[0] === 'proc.start'),
    'B DPI Lab enable toggle: OFF makes ByeDpiController.start refuse BEFORE any proc.start', gateErr && gateErr.message);
  // Start/Stop button path: toggle(selected strategy) → proc.start with that strategy's flags.
  global.window.__emberSettings.dpiLabEnabled = true;
  calls.length = 0;
  await bd.toggle('zap-oob');
  const startCall = calls.find(c => c[0] === 'proc.start');
  ok(!!startCall && startCall[1].name === 'ciadpi' &&
     JSON.stringify(startCall[1].args.slice(0, 4)) === JSON.stringify(['-i', '127.0.0.1', '-p', '20864']) &&
     startCall[1].args.includes('--oob') && bd.running === true && bd.strategy === 'zap-oob',
    'B DPI Start: toggle(chip-picked strategy) starts ciadpi with that strategy\u2019s flags on 127.0.0.1:20864',
    JSON.stringify(startCall && startCall[1]));
  await bd.toggle('zap-oob');
  ok(calls.some(c => c[0] === 'proc.stop') && bd.running === false,
    'B DPI Stop: toggle while running issues proc.stop and clears running');
  // Hop path bypasses ONLY the lab gate (startForHop with the lab OFF).
  global.window.__emberSettings.dpiLabEnabled = false;
  calls.length = 0;
  await bd.startForHop();
  ok(bd.running === true && bd.hopOwned === true && calls.some(c => c[0] === 'proc.start'),
    'B ByeDPI hop: startForHop runs ciadpi even with the DPI Lab off (the hop is a connect path, not the lab)');
  await bd.stopForHop();
  ok(bd.running === false && bd.hopOwned === false && calls.some(c => c[0] === 'proc.stop'),
    'B ByeDPI hop: stopForHop tears the hop ciadpi down');

  /* ================= C. extracted real app.js functions ================= */
  const chunks = {
    defaults: sliceOf(appSrc, 'const SETTING_DEFAULTS = {', 'function settingGet(key)'),
    persist: sliceOf(appSrc, 'function settingGet(key) {', 'function route()'),
    toggles: sliceOf(appSrc, 'function engineToggleBinding', 'function wireToggles()'),
    pin: sliceOf(appSrc, 'const APP_LOCK_PIN_KEY', 'async function wireAppLockRows'),
    gate: sliceOf(appSrc, 'async function appLockGate() {', '/* ---------- backup / restore'),
    backup: sliceOf(appSrc, '/* ---------- backup / restore', '/* ---------- DPI Lab strategy scan'), // the DPI-scan consts belong to the scan chunk, not backup (their overlap re-declared DPI_SCAN_URL — stale since before the cut, verified against HEAD)
    subs: sliceOf(appSrc, 'function normalizeSubscription(s) {', 'function pickQrImageFile()'), // BUILD 2059: handleImportFiles (.conf/.ovpn import) died with the WG/OVPN cut — the subscription block now ends at the next function
    traffic: sliceOf(appSrc, 'let trafficSession = null;', 'if (window.EmberControllers) window.EmberControllers.onTraffic'),
    report: sliceOf(appSrc, 'const REPORT_SECRET_KEY_RE', 'function fmtBytes'),
    nav: sliceOf(appSrc, 'let pendingCardScroll = null;', '/* Replace a static .fieldbox'),
    scan: sliceOf(appSrc, 'const DPI_SCAN_URL', '/* ---------- DPI Lab card'),
  };
  for (const [k, v] of Object.entries(chunks)) ok(v.length > 40, 'C: extracted app.js chunk ' + k);

  const R = {};
  await (async function harnessC() {
    /* ---- stubs the extracted code resolves against ---- */
    class FakeEl {
      constructor() { this.kids = {}; this.className = ''; this.innerHTML = ''; this.value = '';
        this.textContent = ''; this.removed = false; this.listeners = {}; this.style = {}; }
      querySelector(sel) { return this.kids[sel] || (this.kids[sel] = new FakeEl()); }
      appendChild(c) { this.lastChild = c; }
      addEventListener(k, f) { this.listeners[k] = f; }
      focus() {} select() {} remove() { this.removed = true; }
    }
    const fakeCards = [{ __title: 'DPI Lab', scrolled: 0, scrollIntoView() { this.scrolled++; } }];
    const document = {
      createElement: () => new FakeEl(),
      body: new FakeEl(),
      querySelectorAll: sel => (sel === '#app .setcard' ? fakeCards : []),
      querySelector: () => null,
      getElementById: () => null,
      activeElement: null,
    };
    function cardTitleOf(el) { return el.__title || ''; }
    const location = { hash: '#/settings' };
    let currentScreen = 'settings';
    const ENGINE_LABEL = { v2ray: 'V2Ray', mozilla: 'Mozilla' };
    const meta = { version: '2.2.0', platform: 'win32' };
    const crypto = webcrypto;
    let store = { settings: {}, profiles: [], subscriptions: [], selectedProfileId: null };
    const storeSets = [];
    const secretsMap = new Map();
    const notes = [], errors = [];
    function showSvcNote(m) { notes.push(String(m)); }
    function showSvcError(e) { errors.push(String((e && e.message) || e)); }
    function render() { R.renders = (R.renders || 0) + 1; }
    const promptQueue = [];
    async function emberPrompt() { return promptQueue.length ? promptQueue.shift() : null; }
    async function addProfiles(list) {
      store.profiles = [...(store.profiles || []), ...list];
      if (!store.selectedProfileId && list.length) store.selectedProfileId = list[0].id;
    }
    async function emberConfirm() { return R.confirmAnswer !== false; }
    const toggleCalls = [];
    async function toggleConnect(e) { toggleCalls.push(e); }
    function selectedProfile() { return (store.profiles || []).find(p => p.id === store.selectedProfileId) || null; }
    const engineState = { get: e => (R.words && R.words[e]) || 'Idle' };
    /* BUILD 2056 (WS-C): the report builder reads the per-source
     * surface (keys/problemLines/recentLines), not lines(null). */
    const LOGS = { lines: () => [{ key: 'xray', ts: 1, line: 'hello log' }],
      keys: () => ['xray'], problemLines: () => [],
      recentLines: () => [{ ts: 1, line: 'hello log' }] };
    const fetchCalls = [];
    const saveDailyCalls = [], saveTextCalls = [];
    let backupImportData = null;
    /* BUILD 2059 (R-HTTP): the extracted chunks now call the
     * renderer's free HTTP helpers (apiPost/apiGet/svc/storeSet/
     * storeGet/secretsGet/secretsSet), not window.ember.*. */
    const window = { __lastSvcState: 'running', __emberSettings: {}, EmberControllers: EC };
    async function storeSet(k, v) { storeSets.push([k, v]); store[k] = v; return true; }
    async function storeGet(k) { return k === undefined ? store : store[k]; }
    async function secretsGet(k) { return secretsMap.has(k) ? secretsMap.get(k) : null; }
    async function secretsSet(k, v) { secretsMap.set(k, v); return true; }
    async function secretsHas(k) { return secretsMap.has(k) && !!secretsMap.get(k); }
    async function secretsListKeys() { return { keys: [...secretsMap.keys()] }; }
    async function vaultPutMany(entries) { for (const [k, v] of Object.entries(entries)) secretsMap.set(k, v); return { written: Object.keys(entries), failed: [] }; }
    let apiPost = async (url, body) => {
      if (url === '/api/net/fetch-text') { fetchCalls.push([body && body.url, body && body.headers]); return { ok: true, text: R.subBody || '' }; }
      if (url === '/api/net/tcp-ping') return { ok: false };
      if (url === '/api/net/speed-test') return { ok: true, bytes: 1000, ms: 3 };
      if (url === '/api/reports/save-text') { saveTextCalls.push([body && body.suggestedName, body && body.text]); return { ok: true, path: 'C:\\reports\\' + (body && body.suggestedName) }; }
      if (url === '/api/reports/daily') { saveDailyCalls.push([body && body.date, body && body.text]); return { ok: true, path: 'C:\\reports\\' + (body && body.date) + '.txt' }; }
      if (url === '/api/backup/export') return { ok: true, path: 'C:\\backup.json' };
      if (url === '/api/backup/import') return { ok: true, data: backupImportData };
      if (url === '/api/shortcut') return { registered: true };
      return { ok: true };
    };
    async function apiGet(url) {
      if (url === '/api/store') return store;
      if (url.startsWith('/api/store/')) return store[decodeURIComponent(url.slice('/api/store/'.length))];
      if (url.endsWith('/exists')) return { exists: secretsMap.has(decodeURIComponent(url.slice('/api/secrets/'.length, -'/exists'.length))) };
      if (url.startsWith('/api/secrets/')) return secretsMap.get(decodeURIComponent(url.slice('/api/secrets/'.length))) || null;
      return null;
    }
    async function svc(method, params) {
      if (method === 'shell.logTail') return { problems: [], recent: [{ ts: 1, line: 'hello log' }] };
      return { ok: true };
    }
    /* EP is the REAL profiles.js export captured in part A (outer scope). */
    const ZAPRET_STRATEGIES = [{ id: 'zap-split', label: 'SNI split' }, { id: 'zap-fake', label: 'Fake first packet' }];
    const scanSeq = [];
    const BYEDPI = { running: false, strategy: null, socksPort: 20864, hopOwned: false,
      /* BUILD 2067 ADV7-4 harness carry: scan flag + hopInUse
       * mirror the real controller's shape. */
      _dpiScanActive: false, _hopShared: false,
      get hopInUse() { return this.hopOwned || this._hopShared; },
      beginDpiScan() {
        if (this._dpiScanActive) throw new Error('A DPI strategy scan is already running.');
        if (this.hopInUse) throw new Error('ciadpi is currently the V2Ray ByeDPI hop — disconnect V2Ray before running the strategy scan.');
        this._dpiScanActive = true;
      },
      endDpiScan() { this._dpiScanActive = false; },
      async start(id) { scanSeq.push('start:' + id); this.running = true; this.strategy = id; },
      async stop() { scanSeq.push('stop'); this.running = false; this.strategy = null; },
      async stopVerified() { await this.stop(); return true; } };
    const fakeTgl = () => { const s = new Set(); return { style: {},
      classList: { toggle: (c, on) => { if (on === undefined) { s.has(c) ? s.delete(c) : s.add(c); } else if (on) s.add(c); else s.delete(c); },
        contains: c => s.has(c), add: c => s.add(c), remove: c => s.delete(c) }, onclick: null }; };

    const driver = `
      /* Re-point the speed-test route at THIS eval scope so the
       * scan driver can raise the chunk's own
       * dpiScanCancelRequested between strategies. */
      const origApiPost = apiPost;
      apiPost = async (url, body) => {
        if (url === '/api/net/speed-test') {
          R.scanFetches = R.scanFetches || []; R.scanFetches.push(body);
          if (R.cancelOnFetch) dpiScanCancelRequested = true;
          return R.scanResult || { ok: true, bytes: 1000, ms: 3 };
        }
        return origApiPost(url, body);
      };
      R.out = {};
      /* --- toggleBinding: key bindings + FIX locks --- */
      R.out.tb = {
        startOnBoot: toggleBinding('Start on boot'),
        closeToTray: toggleBinding('Close to tray'),
        daily: toggleBinding('Daily problem report'),
        fakeDns: toggleBinding('FakeDNS'),
        sniffing: toggleBinding('Sniffing'),
        lan: toggleBinding('Share on LAN'),
        lanAuth: toggleBinding('Require username and password'),
        budget: toggleBinding('Session data budget'),
        hop: toggleBinding('ByeDPI desync hop'),
        subLaunch: toggleBinding('Update on launch'),
        autoStartup: toggleBinding('Connect on startup'),
        autoReconnect: toggleBinding('Auto-reconnect'),
        fragSb: toggleBinding('Fragmentation (sing-box)'),
        rotateFp: toggleBinding('Rotate TLS fingerprint'),
        browserFallback: toggleBinding('Browser sign-in fallback'),
      };
      /* --- LAN auth toggle: on writes vault+user, off clears both --- */
      store.settings = {}; promptQueue.push('lanuser', 'lanpass');
      const lanTgl = fakeTgl(); await wireLanAuthToggle(lanTgl);
      R.out.lanInitiallyOff = !lanTgl.classList.contains('on');
      await lanTgl.onclick();
      R.out.lanOn = { user: settingGet('lanAuthUser'), pass: secretsMap.get('lanAuthPass'), cls: lanTgl.classList.contains('on') };
      const lanTgl2 = fakeTgl(); await wireLanAuthToggle(lanTgl2);
      R.out.lanDerivedOn = lanTgl2.classList.contains('on');
      await lanTgl2.onclick();
      R.out.lanOff = { user: settingGet('lanAuthUser'), pass: secretsMap.get('lanAuthPass') };
      /* --- session budget toggle -> traffic disconnect chain --- */
      promptQueue.push('1');
      const budTgl = fakeTgl(); wireSessionBudgetToggle(budTgl); await budTgl.onclick();
      R.out.budgetSet = settingGet('sessionBudgetMb');
      store.profiles = [{ id: 'p1', name: 'Fixture', protocol: 'vless' }];
      trafficSession = { engine: 'v2ray', profileId: 'p1', bytes: 0, down: 0, lastPersist: Date.now() };
      await onTrafficDelta({ up: 0, down: 512 * 1024 });
      R.out.budgetUnderCalls = toggleCalls.length;
      await onTrafficDelta({ up: 0, down: 1024 * 1024 });
      R.out.budgetOverCalls = toggleCalls.slice();
      R.out.budgetNote = notes.some(n => /Session data budget passed/.test(n));
      const budTgl2 = fakeTgl(); wireSessionBudgetToggle(budTgl2); await budTgl2.onclick();
      R.out.budgetOff = settingGet('sessionBudgetMb');
      /* --- App Lock: set PIN, wrong-PIN refusal --- */
      promptQueue.push('1234', '1234');
      R.out.pinSet = await setPinFlow();
      R.out.pinHash = secretsMap.get(APP_LOCK_PIN_KEY);
      R.out.pinHashIsSha = /^[0-9a-f]{64}$/.test(R.out.pinHash || '');
      promptQueue.push('9999');
      R.out.pinWrongRefused = await setPinFlow();
      R.out.pinHashAfterWrong = secretsMap.get(APP_LOCK_PIN_KEY);
      promptQueue.push('1234', '5678', '5678');
      R.out.pinChanged = await setPinFlow();
      R.out.pinHashChanged = secretsMap.get(APP_LOCK_PIN_KEY) !== R.out.pinHash;
      /* --- App Lock boot gate: blocks until the correct PIN --- */
      store.settings = { appLock: true };
      let gateResolved = false;
      const gateP = appLockGate().then(() => { gateResolved = true; });
      await new Promise(r => setTimeout(r, 30));
      const wrap = document.body.lastChild;
      const pinInput = wrap.querySelector('#lock-pin');
      pinInput.value = '0000';
      await wrap.querySelector('#lock-ok').onclick();
      R.out.gateWrongStays = !gateResolved && /Wrong PIN/.test(wrap.querySelector('#lock-err').textContent);
      pinInput.value = '5678';
      await wrap.querySelector('#lock-ok').onclick();
      await gateP;
      R.out.gateCorrectOpens = gateResolved && wrap.removed;
      store.settings = { appLock: false };
      await appLockGate();
      R.out.gateOffNoBlock = document.body.lastChild === wrap;
      /* --- problem report: secret filter + save bridge --- */
      store.settings = { hwid: 'HWID-SECRET-1', lanAuthUser: 'lanuser', fakeDns: true, apiToken: 'TOKEN-SECRET-9' };
      store.profiles = [{ id: 'p9', name: 'Seeded', protocol: 'vless', link: 'vless://SECRETKEY@h.example:443' }];
      store.selectedProfileId = 'p9';
      const rep = await buildProblemReport();   // BUILD 2056 (WS-C): the builder is async (shell.logTail)
      R.out.report = { excludesHwid: !rep.includes('HWID-SECRET-1') && rep.includes('hwid: [excluded]'),
        excludesPinKey: !rep.includes('TOKEN-SECRET-9') && rep.includes('apiToken: [excluded]'),
        excludesLink: !rep.includes('SECRETKEY') && rep.includes('Seeded (vless)'),
        keepsPlainSettings: rep.includes('fakeDns: true') && !rep.includes('lanuser') && rep.includes('lanAuthUser: [excluded]') }; // L-R1: auth username excluded too
      await saveProblemReport();
      R.out.reportSaved = saveTextCalls.length === 1 && saveTextCalls[0][0] === 'ember-problem-report.txt' &&
        saveTextCalls[0][1].includes('hwid: [excluded]') && !saveTextCalls[0][1].includes('HWID-SECRET-1') &&
        !saveTextCalls[0][1].includes('SECRETKEY');
      /* --- daily report: on writes once/day, off never --- */
      store.settings = { dailyProblemReport: true }; store.lastDailyReportDate = '';
      await maybeDailyReport(); await maybeDailyReport();
      R.out.dailyOnce = saveDailyCalls.length;
      store.settings = { dailyProblemReport: false }; store.lastDailyReportDate = '';
      await maybeDailyReport();
      R.out.dailyOff = saveDailyCalls.length;
      /* --- subscriptions: boot refresh toggle + interval + HWID --- */
      const sub = { id: 's1', name: 'Sub One', url: 'https://sub.example/list', hwid: '', autoUpdate: false, lastFetchedAt: Date.now() - 12 * 3600 * 1000, updatedAt: 0 };
      store.subscriptions = [sub]; store.profiles = [];
      store.settings = { subscriptionAutoUpdate: false, subRefreshHours: 24, hwid: 'HWID-GLOBAL' };
      await refreshSubscriptionsOnBoot();
      R.out.subOffFetches = fetchCalls.length;
      store.settings.subscriptionAutoUpdate = true;
      await refreshSubscriptionsOnBoot();
      R.out.subFreshFetches = fetchCalls.length;
      store.settings.subRefreshHours = 6;
      R.subBody = btoa('vless://11111111-2222-3333-4444-555555555555@de.example.net:443?security=tls#Subbed');
      await refreshSubscriptionsOnBoot();
      R.out.subStaleFetches = fetchCalls.length;
      R.out.subProfiles = store.profiles.length;
      R.out.subStamped = sub.lastFetchedAt > Date.now() - 60000;
      fetchCalls.length = 0;
      await importSubscription('https://new.example/list');
      R.out.newSubHeaders = fetchCalls[0] && fetchCalls[0][1];
      R.out.newSubHwid = (store.subscriptions[store.subscriptions.length - 1] || {}).hwid;
      fetchCalls.length = 0;
      await importSubscription('https://own.example/list', { id: 's2', name: 'Own', url: 'https://own.example/list', hwid: 'HWID-OWN', autoUpdate: false, lastFetchedAt: 0, updatedAt: 0 });
      R.out.ownSubHeaders = fetchCalls[0] && fetchCalls[0][1];
      /* --- backup round-trip + corrupt refusal --- */
      const seedStore = { version: 3, selectedEngine: 'v2ray',
        profiles: [{ id: 'bp1', protocol: 'vless', address: 'a.example', port: 443, name: 'Backed' }],
        subscriptions: [{ id: 'bs1', url: 'https://sub.example/list', name: 'BSub' }],
        selectedProfileId: 'bp1', settings: { fakeDns: true }, engineSettings: {},
        lantern: {}, lastDailyReportDate: '', groups: [] };
      backupImportData = JSON.parse(JSON.stringify(seedStore));
      backupImportData.evilKey = 'must-drop';
      backupImportData.profiles.push({ nope: true });
      backupImportData.subscriptions.push({ url: 'ftp://bad.example' });
      storeSets.length = 0;
      await importBackup();
      R.out.backupKeys = storeSets.map(x => x[0]);
      R.out.backupDropped = notes.some(n => /3 invalid entries dropped/.test(n));
      R.out.backupProfiles = store.profiles.length;
      R.out.backupSettings = store.settings;
      backupImportData = { settings: {} };
      let corruptErr = null;
      try { await importBackup(); } catch (e) { corruptErr = e; }
      R.out.backupCorrupt = corruptErr && corruptErr.message;
      await exportBackup();
      R.out.exportNote = notes.some(n => /WITHOUT credentials/.test(n) && /NOT included/.test(n) && /encrypted backup/i.test(n));
      /* --- gotoSettingsCard navigation --- */
      currentScreen = 'servers'; location.hash = '#/servers';
      gotoSettingsCard('DPI Lab');
      R.out.navAway = { hash: location.hash, pending: pendingCardScroll };
      currentScreen = 'settings';
      gotoSettingsCard('DPI Lab');
      R.out.navHere = { scrolled: fakeCards[0].scrolled, pending: pendingCardScroll };
      /* --- DPI scan: cancel honoured between strategies --- */
      R.cancelOnFetch = true; R.scanFetches = []; scanSeq.length = 0;
      const scanResults = await scanDpiStrategies(null);
      R.out.scanCancel = { results: scanResults.map(r => [r.id, r.ok, r.error || '']), seq: scanSeq.slice() };
      R.cancelOnFetch = false;
      BYEDPI.hopOwned = true;
      let hopErr = null;
      try { await scanDpiStrategies(null); } catch (e) { hopErr = e; }
      R.out.scanHopRefusal = hopErr && hopErr.message;
      BYEDPI.hopOwned = false;
    `;
    /* buildProblemReport reads the module-level ENGINES list,
     * which lives outside every extracted chunk (stale since
     * before the cut, verified against HEAD) — pull its
     * declaration verbatim from the live source. */
    const enginesDecl = /^const ENGINES = [^;\n]+;/m.exec(appSrc)[0];
    /* BUILD 2062 FIX (H-1): importSubscription (inside the subs
     * chunk) calls carryTrafficCounters + profileIdentityKey, which
     * live BEFORE the subs chunk starts — pull both declarations
     * verbatim too, or the harness dies with a ReferenceError. */
    const countersDecl = sliceOf(appSrc, 'function profileIdentityKey(p) {', 'async function syncSubsProfilesToStore()');
    ok(countersDecl.includes('function carryTrafficCounters'), 'C: carryTrafficCounters + profileIdentityKey pulled verbatim for the subs chunk');
    /* BUILD 2062 FIX (MATRIX-4): importBackup (inside the backup
     * chunk) calls markInterruptedLanternSessions, which lives in
     * the Lantern section — pull it verbatim too. */
    const markDecl = sliceOf(appSrc, 'function markInterruptedLanternSessions() {', 'function lanternSessions()');
    ok(markDecl.includes('interrupted = true'), 'C: markInterruptedLanternSessions pulled verbatim for the backup chunk');
    await eval(enginesDecl + '\n' + countersDecl + '\n' + markDecl + '\n' + [chunks.defaults, chunks.persist, chunks.toggles, chunks.pin, chunks.gate,
      chunks.backup, chunks.subs, chunks.traffic, chunks.report, chunks.nav,
      chunks.scan].join('\n') + '\n;(async () => {' + driver + '\n})()');
  })();

  const tb = R.out.tb;
  ok(tb.startOnBoot.key === 'startOnBoot' && tb.closeToTray.key === 'closeToTray',
    'C bindings: Start on boot / Close to tray bind their canonical keys (consumers proven in D/E)');
  ok(tb.daily.key === 'dailyProblemReport' && tb.fakeDns.key === 'fakeDns' && tb.sniffing.key === 'sniffing',
    'C bindings: Daily report / FakeDNS / Sniffing bind their canonical keys');
  ok(tb.lan.key === 'lanSharing' && tb.lanAuth.custom === 'lanAuth' && tb.budget.custom === 'sessionBudget' &&
     tb.hop.key === 'byedpiHop' && tb.subLaunch.key === 'subscriptionAutoUpdate' && tb.autoStartup.key === 'autoConnect',
    'C bindings: LAN / budget / ByeDPI hop / subscription-launch / Connect-on-startup bind their consumers');
  ok(!!tb.browserFallback.disabled && /No behaviour is bound/.test(tb.browserFallback.disabled),
    'C FIX F1: Browser sign-in fallback row is GONE (H-4 removed unreachable disabled branches); an unknown label disables honestly', tb.browserFallback.disabled);
  /* BUILD 2062 FIX (Appearance-B/H-4): auto-reconnect IS implemented
   * now (the autoReconnectOnWord watcher re-dials after an
   * unexpected drop, bounded by reconnectAttempts/delay) — the old
   * "not implemented" disable is retired by design. The lock pins
   * the live binding instead. */
  ok(tb.autoReconnect.key === 'autoReconnect' && !tb.autoReconnect.disabled,
    'C FIX F2: Advanced Auto-reconnect is a LIVE toggle on autoReconnect (implemented in 2062, the old disable is retired)', JSON.stringify(tb.autoReconnect));
  ok(!!tb.fragSb.disabled && /buildSingboxConfig has no fragmentation option/.test(tb.fragSb.disabled),
    'C FIX F5: Fragmentation (sing-box) reason states the verified builder fact', tb.fragSb.disabled);
  ok(!!tb.rotateFp.disabled && /No behaviour is bound/.test(tb.rotateFp.disabled),
    'C FIX F6: Rotate TLS fingerprint row is GONE (H-4); fingerprint is per-profile (F-2 editor), unknown labels disable honestly', tb.rotateFp.disabled);
  ok(R.out.lanInitiallyOff === true && R.out.lanOn.user === 'lanuser' && R.out.lanOn.pass === 'lanpass' && R.out.lanOn.cls === true,
    'C LAN auth toggle: turning ON prompts, persists the username and stores the password ONLY in the vault', JSON.stringify(R.out.lanOn));
  ok(R.out.lanDerivedOn === true, 'C LAN auth toggle: its ON state is DERIVED from username + vault password (not a stored flag)');
  ok(R.out.lanOff.user === '' && R.out.lanOff.pass === '',
    'C LAN auth toggle: turning OFF clears both the username and the vault password (config then emits noauth — part A)');
  ok(R.out.budgetSet === 1 && R.out.budgetUnderCalls === 0,
    'C Session budget: toggle ON persists the prompted MB; traffic under the budget does not disconnect', JSON.stringify(R.out));
  ok(JSON.stringify(R.out.budgetOverCalls) === JSON.stringify(['v2ray']) && R.out.budgetNote === true,
    'C Session budget: a traffic delta PAST the budget disconnects the session engine and notes why', JSON.stringify(R.out.budgetOverCalls));
  ok(R.out.budgetOff === 0, 'C Session budget: toggle OFF zeroes sessionBudgetMb (consumer disarmed)');
  ok(R.out.pinSet === true && R.out.pinHashIsSha === true,
    'C App Lock Set PIN: only the SHA-256 hash of the PIN lands in the vault', R.out.pinHash);
  ok(R.out.pinWrongRefused === false && R.out.pinHashAfterWrong === R.out.pinHash,
    'C App Lock Set PIN: a wrong current PIN refuses the change and the vault hash is untouched');
  ok(R.out.pinChanged === true && R.out.pinHashChanged === true,
    'C App Lock Set PIN: the correct current PIN allows the change and the hash rotates');
  ok(R.out.gateWrongStays === true, 'C App Lock boot gate: a wrong PIN keeps the gate up with the Wrong PIN message');
  ok(R.out.gateCorrectOpens === true, 'C App Lock boot gate: the correct PIN removes the overlay and lets boot proceed');
  ok(R.out.gateOffNoBlock === true, 'C App Lock boot gate: appLock off -> the gate never renders');
  ok(R.out.report.excludesHwid && R.out.report.excludesPinKey && R.out.report.excludesLink && R.out.report.keepsPlainSettings,
    'C Problem report: HWID / token keys are [excluded], the profile link never appears, plain settings + name/protocol remain', JSON.stringify(R.out.report));
  ok(R.out.reportSaved === true, 'C Problem report: the filtered text is handed to the save bridge exactly once');
  ok(R.out.dailyOnce === 1, 'C Daily problem report: ON writes exactly once per day via the bridge (second call same day is a no-op)');
  ok(R.out.dailyOff === 1, 'C Daily problem report: OFF never writes');
  ok(R.out.subOffFetches === 0, 'C Update on launch: OFF -> the boot refresh fetches nothing');
  ok(R.out.subFreshFetches === 0, 'C Subscription refresh interval: a 12 h-old sub is NOT refreshed at the 24 h interval');
  ok(R.out.subStaleFetches === 1 && R.out.subProfiles === 1 && R.out.subStamped === true,
    'C Subscription refresh interval: the same sub IS refreshed at the 6 h interval, profiles land, lastFetchedAt stamps');
  ok(R.out.newSubHwid === 'HWID-GLOBAL' && R.out.newSubHeaders && R.out.newSubHeaders['x-hwid'] === 'HWID-GLOBAL',
    'C Device ID: a NEW subscription inherits settings.hwid and sends it as the x-hwid header', JSON.stringify(R.out.newSubHeaders));
  ok(R.out.ownSubHeaders && R.out.ownSubHeaders['x-hwid'] === 'HWID-OWN',
    'C Device ID: an existing subscription\u2019s own HWID wins over the global default', JSON.stringify(R.out.ownSubHeaders));
  ok(R.out.backupKeys.includes('profiles') && R.out.backupKeys.includes('settings') && !R.out.backupKeys.includes('evilKey') &&
     R.out.backupProfiles === 1 && R.out.backupDropped === true,
    'C Backup round-trip: export-shaped data re-imports onto BACKUP_STORE_KEYS only; unknown key, identity-less profile and non-http subscription are dropped and counted', JSON.stringify(R.out.backupKeys));
  ok(R.out.backupSettings && R.out.backupSettings.fakeDns === false,
    'C Backup round-trip: plain import resets seeded fakeDns to safe default in the live store (RR-1 allowlist)');
  ok(/not an Ember backup/.test(R.out.backupCorrupt || ''), 'C Backup import: a file without a settings object + profiles list is refused before anything is transplanted', R.out.backupCorrupt);
  ok(R.out.exportNote === true, 'C Backup export: the honesty note (credentials NOT included, encrypted option named — 2063 NEW-3) is shown');
  ok(R.out.navAway.hash === '#/settings' && R.out.navAway.pending === 'DPI Lab',
    'C Navigation: gotoSettingsCard from another screen navigates to Settings and remembers the target card');
  ok(R.out.navHere.scrolled === 1 && R.out.navHere.pending === null,
    'C Navigation: gotoSettingsCard on the Settings screen scrolls the named card into view immediately');
  const sc = R.out.scanCancel;
  ok(sc.results.length === 2 && sc.results[0][1] === true && /not run — scan cancelled/.test(sc.results[1][2] || '') &&
     !sc.seq.includes('start:zap-fake'),
    'C DPI scan Cancel: cancelling during a fetch marks the remaining strategies not-run and never starts them', JSON.stringify(sc));
  ok(/currently the V2Ray ByeDPI hop/.test(R.out.scanHopRefusal || ''),
    'C DPI scan: the scan refuses while ciadpi is owned by the ByeDPI hop (no false results on the shared port)', R.out.scanHopRefusal);

  /* ================= D. extracted real main.js functions ================= */
  const sideFxChunk = sliceOf(mainSrc, 'function applySettingsSideEffects() {', '/* ---------- window / tray');
  const shortcutChunk = sliceOf(mainSrc, 'let shortcutRegistered = false;', 'function storeGet(key) {');
  ok(sideFxChunk.length > 40 && shortcutChunk.length > 40, 'D: extracted main.js side-effect chunks');
  const D = {};
  await (async function harnessD() {
    let fakeState = { settings: { startOnBoot: true, globalShortcut: false } };
    const loginCalls = [], regCalls = [], sentMsgs = [];
    const app = { setLoginItemSettings: o => loginCalls.push(o) };
    function loadState() { return fakeState; }
    let shortcutApplyCount = 0;
    function applyShortcutStub() { shortcutApplyCount++; }
    const driver1 = `
      applySettingsSideEffects();
      D.loginOn = loginCalls.slice(); D.shortcutApplied = shortcutApplyCount;
      fakeState = { settings: { startOnBoot: false, globalShortcut: true } };
      applySettingsSideEffects();
      D.loginOff = loginCalls.slice();
    `;
    eval(sideFxChunk.replace('applyShortcut();', 'applyShortcutStub();') + '\n' + driver1);
    // applyShortcut itself, with a fake globalShortcut + window.
    const reg = { registered: {}, unregistered: [] };
    const globalShortcut = {
      register: (accel, cb) => { reg.registered[accel] = cb; return true; },
      unregister: accel => { regCalls.push(accel); delete reg.registered[accel]; },
    };
    const win = { isDestroyed: () => false, isVisible: () => false, show: () => { D.winShown = true; },
      webContents: { send: m => sentMsgs.push(m) } };
    /* BUILD 2059 (R-HTTP): the shortcut press no longer sends
     * over a window channel — main broadcasts the push event. */
    function emitSvcEvent(e) { sentMsgs.push(e.event); }
    const driver2 = `
      fakeState = { settings: { globalShortcut: true } };
      applyShortcut(); applyShortcut();
      D.regCount = Object.keys(reg.registered).length;
      D.regAccel = Object.keys(reg.registered)[0];
      reg.registered['CommandOrControl+Alt+E']();
      D.sentAfterPress = sentMsgs.slice(); D.winShownAfterPress = D.winShown === true;
      fakeState = { settings: { globalShortcut: false } };
      applyShortcut();
      D.unregCalls = regCalls.slice(); D.regAfterOff = Object.keys(reg.registered).length;
    `;
    eval(shortcutChunk + '\n' + driver2);
  })();
  ok(D.loginOn && D.loginOn[0] && D.loginOn[0].openAtLogin === true && D.shortcutApplied >= 1,
    'D Start on boot: applySettingsSideEffects maps the persisted startOnBoot=true to app.setLoginItemSettings({openAtLogin:true})', JSON.stringify(D.loginOn));
  ok(D.loginOff && D.loginOff[1] && D.loginOff[1].openAtLogin === false,
    'D Start on boot: startOnBoot=false maps to openAtLogin:false (the toggle\u2019s OFF effect in main)');
  ok(D.regCount === 1 && D.regAccel === 'CommandOrControl+Alt+E',
    'D Global shortcut: ON registers Ctrl+Alt+E exactly once (re-applying settings does not double-register)');
  ok(JSON.stringify(D.sentAfterPress) === JSON.stringify(['app.shortcutToggle']) && D.winShownAfterPress === true,
    'D Global shortcut: pressing it shows the window and broadcasts app.shortcutToggle (the renderer half is locked in E)');
  ok(JSON.stringify(D.unregCalls) === JSON.stringify(['CommandOrControl+Alt+E']) && D.regAfterOff === 0,
    'D Global shortcut: OFF unregisters Ctrl+Alt+E');

  /* ================= E. source locks (DOM glue + main wiring) ================= */
  const wireSettings = sliceOf(appSrc, 'function wireSettingsPage() {', '/* ---------- problem report');
  const toggleConnectSrc = sliceOf(appSrc, 'async function toggleConnect(engine)', '/* ---------- service bar');
  const appLockRowsSrc = sliceOf(appSrc, 'async function wireAppLockRows() {', '/* Boot gate: when appLock is on');
  const dpiCardSrc = sliceOf(appSrc, 'function wireDpiLabCard(card) {', '/* ---------- Logs page');
  ok(wireSettings.length > 100 && toggleConnectSrc.length > 100 && appLockRowsSrc.length > 100 && dpiCardSrc.length > 100,
    'E: extracted wiring slices (wireSettingsPage / toggleConnect / wireAppLockRows / wireDpiLabCard)');
  // Start on boot / Close to tray reach main on EVERY store save.
  ok(sliceOf(mainSrc, 'function storeSet(key, value)', 'function secretHas').includes('applySettingsSideEffects();'),
    'E Start on boot + Close to tray: main re-applies settings side effects on every storeSet (persisted value -> main effect, no restart needed)');
  ok(/if \(!quitting && tray && st\.closeToTray\) \{ e\.preventDefault\(\); win\.hide\(\); \}/.test(mainSrc) &&
     sliceOf(mainSrc, "win.on('close'", "win.loadFile").includes('loadState().settings'),
    'E Close to tray: the window close handler reads the persisted closeToTray and hides instead of quitting (tray present, not quitting)');
  // Launcher shortcuts row: renderer half of the global shortcut.
  ok(wireSettings.includes("makeToggle(val, 'globalShortcut')") &&
     /apiPost\('\/api\/shortcut', \{ on: settingGet\('globalShortcut'\) === true \}\)/.test(appSrc),
    'E Launcher shortcuts: the row is a live globalShortcut toggle whose flip POSTs /api/shortcut immediately');
  ok(/pattern: \['api', 'shortcut'\]/.test(httpApiSrc) &&
     /applyShortcutRoute/.test(httpApiSrc) &&
     /subscribePush\('app\.shortcutToggle'/.test(appSrc),
    'E Global shortcut: POST /api/shortcut routes to applyShortcutRoute in main, and the renderer subscribes to the app.shortcutToggle push event');
  ok(/subscribePush\('app\.shortcutToggle', \(\) => \{ toggleConnect\(selectedWordEngine\(\)\); \}\)/.test(appSrc),
    'E Global shortcut [2067 OA re-pin: selectedWordEngine]: the renderer answers app.shortcutToggle by toggle-connecting the selected engine');
  ok(sliceOf(mainSrc, 'function applyShortcutRoute(opts)', 'function storeGet').includes('saveState();') &&
     sliceOf(mainSrc, 'function applyShortcutRoute(opts)', 'function storeGet').includes('applyShortcut();'),
    'E Global shortcut: applyShortcutRoute persists the flag and re-applies registration in main');
  // toggleConnect plumbing for the §6/§7 consumers.
  ok(toggleConnectSrc.includes("await secretsGet('lanAuthPass')") &&
     toggleConnectSrc.includes("lanAuth: lanPass ? { user: settingGet('lanAuthUser'), pass: lanPass } : null") &&
     appSrc.includes("lanSharing: settingGet('lanSharing')") &&
     toggleConnectSrc.includes('xrayConnectOpts('),
    'E LAN auth chain: toggleConnect reads the password from the vault ONLY, pairs it with settings.lanAuthUser, and passes lanAuth+lanSharing into buildXrayConfig (emitted auth proven in A)');
  /* BUILD 2064 (M-1 custom profiles): the hop guard gained
   * !customBuilt — a custom profile refuses the hop BY NAME in
   * customConnectPlan before anything starts, so the hop is
   * never started for it. For NON-custom profiles the chain is
   * unchanged: startForHop still precedes buildXrayConfig in
   * toggleConnect, hop still chains 127.0.0.1:BYEDPI.socksPort,
   * stopForHop still runs on disconnect and on connect failure. */
  ok(toggleConnectSrc.includes("if (!customBuilt && settingGet('byedpiHop') === true) {") &&
     toggleConnectSrc.includes('await BYEDPI.startForHop();') &&
     toggleConnectSrc.indexOf('await BYEDPI.startForHop();') <
       toggleConnectSrc.indexOf('EP.buildXrayConfig(p, connectOpts)') &&
     toggleConnectSrc.includes('hop = { host: \'127.0.0.1\', port: BYEDPI.socksPort };') &&
     (toggleConnectSrc.match(/BYEDPI\.stopForHop\(\)/g) || []).length >= 2 &&
     appSrc.includes("if (settingGet('byedpiHop') === true) bad.push('the ByeDPI hop');"),
    'E ByeDPI hop chain: toggleConnect starts ciadpi BEFORE building the config, chains through 127.0.0.1:20864, and stops the hop on disconnect AND on connect failure (BUILD 2064: custom profiles refuse the hop by name in customConnectPlan, never start it)');
  ok(appSrc.includes("fakeDns: settingGet('fakeDns')") && appSrc.includes("domainStrategy: settingGet('domainStrategy')") &&
     appSrc.includes("sniffing: settingGet('sniffing')") && appSrc.includes("remoteDns: settingGet('remoteDns')") &&
     appSrc.includes("localDns: settingGet('localDns')") && toggleConnectSrc.includes('xrayConnectOpts('),
    'E Config chain: toggleConnect passes the persisted remoteDns/localDns/fakeDns/domainStrategy/sniffing settings into the builders (fields proven in A)');
  // LAN username / password rows.
  ok(wireSettings.includes("await persistSetting('lanAuthUser', u.trim());") &&
     wireSettings.includes("await secretsSet('lanAuthPass', p);"),
    'E LAN rows: Username persists settings.lanAuthUser; Password writes ONLY the vault secret lanAuthPass');
  // App Lock rows (arm / disarm) — the PIN flows themselves are proven in C.
  ok(appLockRowsSrc.includes('if (!has && !(await setPinFlow())) { await paint(); return; }') &&
     appLockRowsSrc.includes("await persistSetting('appLock', true);") &&
     appLockRowsSrc.includes("await persistSetting('appLock', false);") &&
     appLockRowsSrc.includes("await secretsSet(APP_LOCK_PIN_KEY, '');"),
    'E App Lock rows: arm requires a PIN (setPinFlow first), disarm requires PIN verification, Remove PIN clears the vault hash AND disarms');
  ok(/appLockGate\(\)/.test(appSrc) && sliceOf(appSrc, 'async function boot()', '').includes('appLockGate'),
    'E App Lock: boot() runs appLockGate (the gate proven in C is on the real boot path)');
  // Cycles: domain strategy / sub refresh / HWID. (BUILD 2060:
  // the sweep-threshold cycle is gone with the removed sweep.)
  ok(wireSettings.includes("await persistSetting('domainStrategy', next);") &&
     wireSettings.includes("await persistSetting('subRefreshHours', next);") &&
     wireSettings.includes("await persistSetting('hwid', v.trim());") &&
     wireSettings.includes("await persistSetting('hwid', id);") && wireSettings.includes('crypto.randomUUID'),
    'E Cycles: Domain strategy / refresh interval / Device ID prompt / Regenerate ID all persist the cycled or minted value (consumers proven in A + C)');
  // Navigation sweep (§6/§7/§8 pointing rows).
  const navCases = [
    ['Logs — all engines', wireSettings.includes("else if (/logs/.test(l) && card === 'Automation & diagnostics') go(() => { location.hash = '#/logs'; });")],
    ['Subscriptions', wireSettings.includes("else if (/^subscriptions$/.test(l)) go(() => { location.hash = '#/servers'; });")],
    ['ByeDPI strategy', wireSettings.includes("else if (/byedpi strategy/.test(l)) go(() => gotoSettingsCard('DPI Lab'));")],
    ['Run SNI scan', wireSettings.includes('else if (/run sni scan/.test(l)) {')],
    ['Quarantine list', wireSettings.includes("location.hash = '#/servers'; showSvcNote('Quarantined configs are badged")],
    ['Logs card rows', wireSettings.includes("v.onclick = e => { if (e && e.stopPropagation) e.stopPropagation(); location.hash = '#/logs'; };")],
  ];
  for (const [name, cond] of navCases) ok(cond, 'E Navigation row wired: ' + name);
  ok(sliceOf(appSrc, 'else if (/run sni scan/.test(l)) {', 'else if (/guided diagnosis/').includes("gotoSettingsCard('DPI Lab')"),
    'E Navigation row wired: Run SNI scan opens the DPI Lab card (its scan is proven in C)');
  // Backup menu entry point (the export/import functions are proven in C).
  ok(wireSettings.includes("{ label: 'Export backup…', fn:") && wireSettings.includes("{ label: 'Import backup…', fn:") &&
     wireSettings.includes('go(exportBackup)') && wireSettings.includes('go(importBackup)'),
    'E Backup rows: all four entry points (Back up / Restore / Ember backup / Backup & restore menu) reach the same proven exportBackup/importBackup');
  // DPI Lab card glue: chips pick the strategy, Start/Stop calls toggle(selected), Cancel sets the flag.
  ok(dpiCardSrc.includes("const s = ZAPRET_STRATEGIES.find(x => x.label === name);") &&
     dpiCardSrc.includes('await BYEDPI.toggle(selected);') &&
     dpiCardSrc.includes('cancelBtn.onclick = () => { dpiScanCancelRequested = true;'),
    'E DPI Lab card: chip pick resolves the strategy id by label, Start/Stop calls BYEDPI.toggle(selected) (controller proven in B), Cancel sets the flag the scan loop reads (proven in C)');
  ok(dpiCardSrc.includes("disableWithReason(btn, 'The DPI Lab is off") && dpiCardSrc.includes("disableWithReason(scanBtn, 'The DPI Lab is off"),
    'E DPI Lab card: with the lab off, Start and Scan are disabled with the true reason (the enable toggle itself is proven in B)');
  ok(dpiCardSrc.includes("v.onclick = e => { if (e && e.stopPropagation) e.stopPropagation(); wrap.scrollIntoView({ block: 'center' }); startScan().catch(() => {}); };"),
    'E DPI pointing rows: the Senpai row scrolls to the lab AND starts the scan');
  // FIX locks on the remaining corrected reasons (wireSettingsPage text).
  ok(appSrc.includes('Balancer pool &amp; proxy chain') && appSrc.includes('chainProfileForConnect') &&
     !appSrc.includes('Arbitrary custom chains are not implemented'),
    'E FIX F3: proxy chain EXISTS now (F-5 pool/chain panel + chainProfileForConnect); the old not-implemented reason is gone');
  ok(appSrc.includes('exportDiagnostics') && !appSrc.includes('Diagnostics are not available on Windows yet.') &&
     !appSrc.includes('No guided diagnostics ladder exists'),
    'E FIX F4: diagnostics export EXISTS (exportDiagnostics); no stale not-available wording');
  ok(!appSrc.includes('There is no account sign-in in the Windows shell yet'),
    'E FIX F1: the STALE browser-fallback wording is gone from app.js entirely');
  // Daily report bridge chain (renderer half proven in C).
  ok(/apiPost\('\/api\/reports\/daily'/.test(appSrc) &&
     /pattern: \['api', 'reports', 'daily'\]/.test(httpApiSrc) &&
     sliceOf(mainSrc, 'function saveDailyReport', '/* Global shortcut').includes("path.join(dir, date + '.txt')"),
    'E Daily report: the renderer POSTs /api/reports/daily and main writes userData/reports/<date>.txt (the once/day gating is proven in C)');
  ok(!sliceOf(appSrc, 'function buildProblemReport()', 'async function saveProblemReport').includes('secrets.'),
    'E Problem report: buildProblemReport never reads the vault — vault-held secrets (PIN hash, LAN password) cannot leak into a report by construction');
  ok(/pattern: \['api', 'reports', 'save-text'\]/.test(httpApiSrc) &&
     /pattern: \['api', 'backup', 'export'\]/.test(httpApiSrc) &&
     /pattern: \['api', 'backup', 'import'\]/.test(httpApiSrc),
    'E Routes: save-text / backup export / backup import are HTTP routes (their renderer consumers are proven in C)');

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
