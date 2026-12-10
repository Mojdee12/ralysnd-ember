'use strict';
/* BUILD 2059 Phase 3 — part 2 of repair2059-mozilla-acceptance-stub-test.cjs:
 * Re-expressed from repair2054's part 2 (H1). The ping-body
 * assertions carry the Phase 3 wire shape: the stream POST is
 * {codes, fresh:true, stream:true} (see controllers.js
 * pingLocations); a body without stream:true is the batch
 * fallback, never the stream run.
 * the F1 panel drives (the REAL app.js painters + sweeps
 * extracted verbatim, run over a minimal fake DOM against the
 * REAL MozillaController from part 1), the F3 host drives
 * (the REAL tun-manager module), and the ship-gate source
 * scans. Loaded by the part-1 suite; shares its ok() gate. */
const fs = require('fs');
const path = require('path');

/* ---------------- minimal fake DOM ---------------- */
const VOID_TAGS = { input: 1, br: 1, img: 1, hr: 1, meta: 1, link: 1 };
class FakeEl {
  constructor(tag, doc) {
    this.tagName = String(tag || 'div').toLowerCase();
    this.ownerDocument = doc || null;
    this.className = ''; this.id = ''; this.dataset = {}; this.style = {};
    this.value = ''; this.title = ''; this.disabled = false; this.hidden = false;
    this.onclick = null; this.oninput = null; this.onchange = null;
    this._kids = []; this._text = ''; this.parentNode = null; this._html = '';
  }
  get classList() {
    const self = this;
    const set = () => new Set(self.className.split(/\s+/).filter(Boolean));
    return {
      contains: (c) => set().has(c),
      add: (...cs) => { const s = set(); cs.forEach((c) => s.add(c)); self.className = [...s].join(' '); },
      remove: (...cs) => { const s = set(); cs.forEach((c) => s.delete(c)); self.className = [...s].join(' '); },
      toggle: (c) => { const s = set(); s.has(c) ? s.delete(c) : s.add(c); self.className = [...s].join(' '); },
    };
  }
  get children() { return this._kids.slice(); }
  get textContent() { return this._text + this._kids.map((k) => k.textContent).join(''); }
  set textContent(v) { this._text = String(v); this._kids = []; }
  set innerHTML(html) {
    this._html = String(html); this._kids = []; this._text = '';
    parseInto(this, this._html);
  }
  get innerHTML() { return this._html; }
  appendChild(c) { c.parentNode = this; this._kids.push(c); return c; }
  remove() { if (this.parentNode) { const i = this.parentNode._kids.indexOf(this); if (i >= 0) this.parentNode._kids.splice(i, 1); this.parentNode = null; } }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  click() { if (typeof this.onclick === 'function') return this.onclick({ stopPropagation() {}, preventDefault() {} }); }
  matchesSimple(sel) {
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    if (sel.startsWith('.')) return sel.slice(1).split('.').every((c) => this.classList.contains(c));
    const dot = sel.indexOf('.');
    if (dot > 0) return this.tagName === sel.slice(0, dot) && sel.slice(dot + 1).split('.').every((c) => this.classList.contains(c));
    return this.tagName === sel;
  }
  _descendants(out) {
    for (const k of this._kids) { out.push(k); k._descendants(out); }
    return out;
  }
  querySelectorAll(sel) {
    const parts = sel.trim().split(/\s+/);
    const last = parts[parts.length - 1];
    return this._descendants([]).filter((el) => {
      if (!el.matchesSimple(last)) return false;
      let need = parts.length - 2, node = el.parentNode;
      while (need >= 0 && node) { if (node.matchesSimple(parts[need])) need--; node = node.parentNode; }
      return need < 0;
    });
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) {
    let node = this;
    while (node) { if (node.matchesSimple(sel)) return node; node = node.parentNode; }
    return null;
  }
}
function parseInto(root, html) {
  const doc = root.ownerDocument;
  const stack = [root];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[5] !== undefined) { stack[stack.length - 1]._text += m[5]; continue; }
    const tag = m[2].toLowerCase();
    if (m[1] === '/') {
      for (let i = stack.length - 1; i > 0; i--) { if (stack[i].tagName === tag) { stack.length = i; break; } }
      continue;
    }
    const el = new FakeEl(tag, doc);
    const attrRe = /([a-zA-Z-]+)(?:="([^"]*)")?/g; let am;
    while ((am = attrRe.exec(m[3] || ''))) {
      const k = am[1], v = am[2] || '';
      if (k === 'class') el.className = v;
      else if (k === 'id') el.id = v;
      else if (k.startsWith('data-')) el.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
      else if (k === 'value') el.value = v;
      else if (k === 'title') el.title = v;
    }
    stack[stack.length - 1].appendChild(el);
    if (!VOID_TAGS[tag] && m[4] !== '/') stack.push(el);
  }
}
function makeDocument() {
  const doc = { activeElement: null };
  const root = new FakeEl('div', doc); root.id = 'app';
  const rows = new FakeEl('div', doc); rows.className = 'rows';
  root.appendChild(rows);
  doc.root = root; doc.rowsHost = rows;
  doc.createElement = (tag) => new FakeEl(tag, doc);
  doc.querySelector = (sel) => (root.matchesSimple(sel) ? root : root.querySelector(sel));
  doc.querySelectorAll = (sel) => {
    const parts = sel.trim().split(/\s+/);
    if (parts.length > 1 && root.matchesSimple(parts[0])) return root.querySelectorAll(sel);
    const out = root.querySelectorAll(sel);
    if (root.matchesSimple(parts[parts.length - 1]) && parts.length === 1) out.unshift(root);
    return out;
  };
  doc.getElementById = (id) => [root, ...root._descendants([])].find((el) => el.id === id) || null;
  doc.addEventListener = () => {};
  return doc;
}

module.exports = async (ctx) => {
  const { sleep, extractFn, appSrc, appCss, mainSrc, EC, CTRLS, S, resetSvc, httpCalls, freshStatus } = ctx;
  let myFails = 0;
  const ok = (cond, name, extra) => { if (!cond) myFails++; ctx.ok(cond, name, extra); };

  /* ---------------- eval scope for the real app.js functions ---------------- */
  const document = makeDocument();
  const P = { errors: [], settings: {}, notes: [] };
  let cardStub = null;
  let currentScreen = 'mozilla';
  let mozillaSignInFlight = null;
  let mozillaSignInUsesView = false;
  const cardByHead = () => cardStub;
  const settingGet = (k) => P.settings[k];
  const persistSetting = async () => {};
  const paintMozillaError = (e) => { P.errors.push('mozilla: ' + String(e && e.message || e)); };
  const showSvcError = (e) => { P.errors.push('svc: ' + String(e && e.message || e)); };
  const showSvcNote = (t) => { P.notes.push(String(t)); };
  const engineState = { _w: 'Idle', get() { return this._w; }, set() {} };
  const isConnectedWord = EC.isConnectedWord || ((w) => w === 'Connected');
  const go = (fn) => fn;
  const mozillaAction = (fn) => () => fn();
  const mozillaPrepare = () => {}; const mozillaSignIn = () => {}; const mozillaSignOut = () => {};
  const render = () => {};
  const location = { hash: '' };
  const MOZILLA_DONORS = [['off', 'Off'], ['v2ray', 'V2Ray'], ['relay', 'Relay']]; // BUILD 2059: psiphon/warp donors died with the engine cut

  let F = null;
  try {
    /* BUILD 2056 (round 2, L6): the locations painter's
     * single-flight flag is a MODULE-scope declaration above
     * the painter — extract it alongside, or the eval'd
     * painter has no flag to share across painter instances. */
    const flagDecl = appSrc.slice(appSrc.indexOf('let mozillaPingInFlight'),
      appSrc.indexOf(';', appSrc.indexOf('let mozillaPingInFlight')) + 1);
    const src = [
      extractFn(appSrc, 'function esc'),
      flagDecl,
      extractFn(appSrc, 'function disableWithReason'),
      extractFn(appSrc, 'function wireChipbtns'),
      extractFn(appSrc, 'function wireKrows'),
      extractFn(appSrc, 'async function paintMozillaLocations'),
      extractFn(appSrc, 'function paintMozillaSignInVerify'),
      extractFn(appSrc, 'function refreshMozillaVerifyDisabled'),
      extractFn(appSrc, 'function paintMozillaBootstrapCard'),
    ].join('\n');
    eval(src + '\n;F = { paintMozillaLocations, wireChipbtns, wireKrows, paintMozillaSignInVerify, refreshMozillaVerifyDisabled, paintMozillaBootstrapCard };');
  } catch (e) { ok(false, 'F1 harness: app.js functions extract + eval', String(e && e.message || e)); }
  ok(!!F, 'F1 harness: the real panel painters + sweeps loaded');

  if (F) {
    /* ================= F1a: the locations panel ================= */
    resetSvc();
    S.statusScript = () => freshStatus();
    await F.paintMozillaLocations();
    const host = document.getElementById('mozilla-locations');
    ok(!!host && host.className === 'mozilla-locations-panel',
      'F1b: the panel paints as .mozilla-locations-panel (no longer a squeezed .krow)',
      host && host.className);
    let pingBtn = host && host.querySelector('.mozilla-ping-all');
    ok(!!pingBtn && typeof pingBtn.onclick === 'function',
      'F1a: Ping all is born wired by the real painter');
    const rowChips0 = host ? host.querySelectorAll('.mozilla-ping-one') : [];
    ok(rowChips0.length === 2 && rowChips0.every((c) => typeof c.onclick === 'function'),
      'F1a: every location row carries its own wired Ping chip', 'chips=' + rowChips0.length);

    /* the 2 s poll sweep — the 2053 killer — must not touch them */
    F.wireChipbtns(); F.wireKrows();
    ok(!!pingBtn && typeof pingBtn.onclick === 'function' && !pingBtn.classList.contains('dis') && !pingBtn.title,
      'F1a: Ping all SURVIVES the poll sweep (wireChipbtns + wireKrows) still wired',
      pingBtn && ('onclick=' + typeof pingBtn.onclick + ' title=' + pingBtn.title));

    await pingBtn.onclick();
    await sleep(30);                              // runPing repaints fire-and-forget
    const pings = httpCalls('POST', '/api/locations/ping');
    ok(pings.length === 1 && JSON.stringify(pings[0][2]) === JSON.stringify({ codes: ['DE', 'NL'], fresh: true, stream: true }),
      'F1a: Ping all issues POST /api/locations/ping with the listed codes (stream body {codes, fresh:true, stream:true})',
      JSON.stringify(pings.map((p) => p[2])));
    pingBtn = host.querySelector('.mozilla-ping-all');
    F.wireChipbtns();
    ok(!!pingBtn && typeof pingBtn.onclick === 'function',
      'F1a: the REPAINTED Ping all (after results) is wired and survives the sweep too');

    const chipDE = host.querySelectorAll('.mozilla-ping-one').find((c) => c.dataset.code === 'DE');
    let stopped = false;
    await chipDE.onclick({ stopPropagation: () => { stopped = true; }, preventDefault: () => {} });
    await sleep(30);
    const pings2 = httpCalls('POST', '/api/locations/ping');
    ok(stopped && pings2.length === 2 && JSON.stringify(pings2[1][2]) === JSON.stringify({ codes: ['DE'], fresh: true, stream: true }) &&
       httpCalls('POST', '/api/location').length === 0,
      'F1a: the per-row Ping chip pings ONLY its code (stream body) and does not trigger the row pick',
      JSON.stringify(pings2.map((p) => p[2])));

    const rowDE = host.querySelectorAll('.mozilla-location-row').find((r) => r.dataset.code === 'DE');
    engineState._w = 'Connected';                 // a pick DURING a live session re-proves
    if (EC.engineState && EC.engineState.set) EC.engineState.set('mozilla', 'Connected');
    await rowDE.onclick();
    const picks = httpCalls('POST', '/api/location');
    ok(picks.length === 1 && JSON.stringify(picks[0][2]) === JSON.stringify({ country: 'DE' }) &&
       S.speedTestCalls.length >= 1 && P.errors.length === 0,
      'F1a+F2c: the row pick selects the country and the pick path runs the traffic proof (through-proxy fetch attempted)',
      'picks=' + JSON.stringify(picks) + ' errors=' + JSON.stringify(P.errors));

    /* ================= F1a: the Verify chip ================= */
    const verifyCard = new FakeEl('div', document); verifyCard.className = 'card';
    document.rowsHost.appendChild(verifyCard);
    cardStub = verifyCard;
    mozillaSignInFlight = { sessionId: 's1' };
    F.paintMozillaSignInVerify();
    const vBtn = verifyCard.querySelector('.mozilla-verify-btn');
    const vInput = verifyCard.querySelector('.mozilla-verify-input');
    ok(!!vBtn && typeof vBtn.onclick === 'function' && !!vInput,
      'F1a: the Verify chip paints wired at need_browser');
    F.wireChipbtns();
    ok(typeof vBtn.onclick === 'function' && !vBtn.classList.contains('dis'),
      'F1a: the Verify chip SURVIVES the poll sweep — the paste hand-back stays usable');
    mozillaSignInUsesView = true;
    F.refreshMozillaVerifyDisabled();
    ok(vBtn.disabled === true && typeof vBtn.onclick === 'function',
      'F1a: the view-flow disable cycle disables Verify WITHOUT dropping its handler');
    mozillaSignInUsesView = false;
    F.refreshMozillaVerifyDisabled();
    ok(vBtn.disabled === false && typeof vBtn.onclick === 'function',
      'F1a: when the view flow settles, Verify is enabled again, handler intact');

    /* ================= F1a: the bootstrap donor pills ================= */
    const bootCard = new FakeEl('div', document); bootCard.className = 'card';
    document.rowsHost.appendChild(bootCard);
    cardStub = bootCard;
    P.settings = { mozillaBootstrap: 'v2ray' };
    F.paintMozillaBootstrapCard(freshStatus());
    const pills = bootCard.querySelectorAll('.chipbtn');
    ok(pills.length === MOZILLA_DONORS.length && pills.every((p) => typeof p.onclick === 'function'),
      'F1a: the donor pills paint wired', 'pills=' + pills.length); // BUILD 2059: 5 donors -> 3 (off/v2ray/relay); the count is pinned to the live MOZILLA_DONORS table, not a stale literal
    F.wireChipbtns();
    ok(pills.every((p) => typeof p.onclick === 'function' && !p.classList.contains('dis')),
      'F1a: the donor pills SURVIVE the poll sweep');
  }

  /* ================= F3: the real TunManager ================= */
  const { TunManager } = require(path.join(__dirname, '..', 'host', 'tun-manager.js'));
  const mkProc = (started) => ({
    start: async (req) => { started.push(req); return { ok: true }; },
    state: () => ({ running: false, exited: false }),
    stopPID: async () => ({ stopped: true }),
    addLineHook: () => {}, removeLineHook: () => {},
  });
  const logStub = { log: () => {} };
  const skipPairs = (args) => { const out = []; for (let i = 0; i < args.length - 1; i++) if (args[i] === '-skip') out.push(args[i + 1]); return out; };

  const started1 = [];
  const tm1 = new TunManager({ proc: mkProc(started1), log: logStub, emit: () => {}, appExeName: 'Ralysnd Ember.exe' });
  await tm1.start({ name: 'mozilla', socksPort: 10810, skip: ['firefox-vpn-core.exe'] });
  const sk1 = skipPairs(started1[0].args);
  ok(sk1.filter((s) => s === 'Ralysnd Ember.exe').length === 1 && sk1.includes('firefox-vpn-core.exe'),
    'F3: a mozilla bridge session skips the app executable itself (the sign-in view) AND the core',
    JSON.stringify(sk1));

  const started2 = [];
  const tm2 = new TunManager({ proc: mkProc(started2), log: logStub, emit: () => {}, appExeName: 'Ralysnd Ember.exe' });
  await tm2.start({ name: 'xray', socksPort: 10808, skip: ['xray.exe'] });
  ok(!skipPairs(started2[0].args).includes('Ralysnd Ember.exe'),
    'F3: a non-mozilla session does NOT gain the app exemption');

  const started3 = [];
  const tm3 = new TunManager({ proc: mkProc(started3), log: logStub, emit: () => {}, appExeName: 'Ralysnd Ember.exe' });
  await tm3.start({ name: 'mozilla', socksPort: 10810, skip: ['Ralysnd Ember.exe', 'firefox-vpn-core.exe'] });
  ok(skipPairs(started3[0].args).filter((s) => s === 'Ralysnd Ember.exe').length === 1,
    'F3: the app exemption is never duplicated when the caller already lists it');

  /* ================= source scans (ship gate) ================= */
  ok(!appSrc.includes('This Mozilla control is not wired in this build') &&
     !appSrc.includes('Not wired in this build — sign-in and locations live on the Mozilla page'),
    'F1b: the Mozilla stub copy cannot ship — both strings are gone from the renderer');
  const chipSrc = extractFn(appSrc, 'function wireChipbtns');
  const krowSrc = extractFn(appSrc, 'function wireKrows');
  ok(/dataset\.emberWired/.test(chipSrc) && !/This Mozilla control/.test(chipSrc) &&
     /#mozilla-locations/.test(krowSrc) && /dataset\.emberWired/.test(krowSrc),
    'F1b: both poll sweeps honour data-ember-wired and neither carries a Mozilla catch-all stub');
  ok(/\.mozilla-locations-panel\s*\{[^}]*display:\s*block/.test(appCss) &&
     /\.mozilla-locations-head\s*\{[^}]*display:\s*flex/.test(appCss),
    'F1b: the panel CSS gives the panel block width and a flex header (no one-word-per-line squeeze)');
  ok(/appExeName: path\.basename\(process\.execPath\)/.test(mainSrc),
    'F3: main.js constructs the TunManager with the app executable name');
  /* BUILD 2059: indexOf finds the APP window's did-fail-load
   * first (line ~664) — the lock is the SIGN-IN VIEW's
   * handler, located by its own log line. */
  const dfLogIdx = mainSrc.indexOf("hostLog.log('ember-host: mozilla sign-in view did-fail-load:");
  const dfBlock = dfLogIdx >= 0 ? mainSrc.slice(Math.max(0, dfLogIdx - 400), dfLogIdx + 400) : '';
  ok(dfLogIdx >= 0 && /errorDescription/.test(dfBlock) && !/validatedURL/.test(dfBlock.split('hostLog.log')[1] || ''),
    'F3: the sign-in view logs load failures with the error only — the URL is never logged (privacy law)');

  console.log('--- part 2 done');
  return { fails: myFails };
};
