'use strict';
/* BUILD 2059 Phase 3 (H2) — Mozilla Ping all / connect regression
 * locks, tier-a. Re-expressed from repair2056 (deleted in the
 * Phase 3 rebase). The wire pin below carries the Phase 3 split:
 * the stream run POSTs {codes, fresh:true, stream:true}. The 2055 proof gap (2055-pingall-diagnosis §4):
 * the old suites invoked onclick() directly against a core stub
 * that answered at once, so the two behaviours the owner's PC
 * convicted — the silent pre-stream window and the silently
 * swallowed repeat click — were never exercised. This suite
 * drives REAL DOM clicks (element.click() on the painted chips
 * in the harness's real fake DOM — never onclick() invocation)
 * against a core stub whose pass resolution is DELAYED, and
 * locks the 2056 contracts:
 *
 *  (i)   A1 busy state: while the delayed resolution is still
 *        unsettled, the Ping all chip and the per-row chips
 *        read "Pinging…" and carry .mozilla-ping-busy; on
 *        settle the labels restore.
 *  (ii)  A1 refusal note: a second REAL click during the run
 *        is refused by the single-flight guard and paints a
 *        visible "already in progress" note in the panel —
 *        never silence (the 2055 W6 lock asserted the silence;
 *        build 2056 supersedes it per the owner's verdict).
 *  (iii) A2 pass gate: with a STALE pass, the gate runs
 *        CTRLS.mozilla.prepareIfNeeded BEFORE any ping POST;
 *        a 'failed' verdict paints its message VERBATIM in the
 *        panel and NO ping POST is issued. The donor-'off'
 *        case runs the REAL prepareIfNeeded({force:true}) and
 *        paints ITS named message. A fresh pass runs the ping
 *        with NO prepare at all.
 *  (iv)  A4 connect handoff: toggleConnect with a 'failed'
 *        prepare verdict aborts BEFORE c.toggle() and paints
 *        the verdict's message (verified-no-change in 2056 —
 *        the 2049 handoff already had this shape; this locks
 *        it); 'proceed' connects; 'cancelled' aborts quietly
 *        to Idle.
 *  (v)   L6 (round 2): the single-flight flag is module-scope
 *        — a repaint mid-run builds a new painter closure, and
 *        a click on the NEW panel's chip must still refuse
 *        (note painted, no second ping POST).
 * Exit code is the gate: 0 = all green. */
const fs = require('fs');
const path = require('path');
const { startStubHost } = require('./http-stub-host.cjs');

const rendererDir = path.join(__dirname, '..', 'renderer');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

function extractFn(src, marker) {
  const a = src.indexOf(marker);
  if (a < 0) throw new Error('extract: marker not found: ' + marker);
  let depth = 0, end = -1;
  for (let i = src.indexOf('{', a); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) throw new Error('extract: no end for ' + marker);
  return src.slice(a, end);
}

/* ---------------- minimal fake DOM (repair2055 idiom) ---------------- */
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

/* ---------------- stub bridge + stub core ---------------- */
const BASE_LOCS = [
  { code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', recommended: true },
  { code: 'NL', name: 'Netherlands', city: 'Amsterdam', server: 'nl1.example', recommended: false },
];
const S = {
  httpCalls: [], streamCalls: [],
  measured: {},
  streamImpl: null,
  passExpiresAt: nowSec() + 3600,   // fresh by default; tests move it stale
  order: [],                        // cross-call order log ('prepare' vs 'pingPOST')
};
function freshStatus() {
  return {
    accounts: { total: 1 }, active_account: { id: 'a1', email_masked: 'ku****@gmail.com' },
    pass_expires_at: S.passExpiresAt,
    proxy: { upstream: 'muc139.phi.network.mozilla.com' },
    pass: { accepting: true, reason: '', last_error: '' },
    traffic: { up: 1200, down: 3400 },
  };
}
async function svcImpl(method, params) {
  if (method === 'proc.state') return { running: true };
  return { ok: true };
}
async function httpLocalImpl(method, p, body) {
  S.httpCalls.push([method, p, body]);
  const json = (status, obj) => ({ status, json: obj, text: '' });
  if (p === '/api/status') return json(200, freshStatus());
  if (p === '/api/locations' && method === 'GET') {
    return json(200, { locations: BASE_LOCS.map(l => Object.assign({}, l, S.measured[l.code] || {})) });
  }
  if (p === '/api/locations/ping' && method === 'POST') return json(200, { locations: [], pinged_at: '' });
  if (p === '/api/location' && method === 'POST') return json(200, {});
  return json(200, {});
}
async function httpLocalStreamImpl(method, p, body, timeoutMs, onLine) {
  S.streamCalls.push([method, p, body, timeoutMs]);
  S.order.push('pingPOST');
  if (!S.streamImpl) throw new Error('no streamImpl set by the test');
  return S.streamImpl(method, p, body, timeoutMs, onLine);
}

/* BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * fake core answers behind the REAL HTTP API server (started
 * in the IIFE, before the tests). */
async function startHost() {
  await startStubHost({
    hostCall: svcImpl,
    meta: async () => ({ userData: 'C:\\ud' }),
    storeGet: async () => undefined,
    storeSet: async () => ({ ok: true }),
    tcpPing: async () => ({ ok: true, ms: 1 }),
    speedTest: async () => ({ ok: true, ms: 5, bytes: 1000 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    mozillaDashboard: async (opts) => httpLocalImpl(opts.method, opts.path, opts.body),
    mozillaDashboardStream: async (opts, onLine) => {
      S.streamCalls.push([opts.method, opts.path, opts.body, opts.timeoutMs]);
      S.order.push('pingPOST');
      if (!S.streamImpl) throw new Error('no streamImpl set by the test');
      return S.streamImpl(opts.method, opts.path, opts.body, opts.timeoutMs, onLine);
    },
  });
}

global.window = {
  __emberSettings: {},
  addEventListener: () => {},
  setTimeout, clearTimeout,
};
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.window.dispatchEvent = () => {};
eval(ctlSrc);
const EC = global.window.EmberControllers;
const CTRLS = EC.controllers;
const moz = CTRLS.mozilla;

(async () => {
  await startHost();
  ok(!!EC && !!moz, 'harness: controllers load under the stub');

  /* ---------------- eval scope for the real app.js painter ---------------- */
  const document = makeDocument();
  const P = { errors: [] };
  let currentScreen = 'mozilla';
  const cardByHead = () => null;
  const paintMozillaError = (e) => { P.errors.push('mozilla: ' + String(e && e.message || e)); };
  const showSvcError = (e) => { P.errors.push('svc: ' + String(e && e.message || e)); };
  const showSvcNote = () => {};
  const engineState = { _w: 'Idle', get() { return this._w; }, set() {} };
  const isConnectedWord = EC.isConnectedWord || ((w) => w === 'Connected');

  let F = null;
  try {
    /* BUILD 2056 (round 2, L6): the painter's single-flight
     * flag is a MODULE-scope declaration above the painter —
     * extract it alongside, or the eval'd painter has no flag
     * to share across painter instances. */
    const flagDecl = appSrc.slice(appSrc.indexOf('let mozillaPingInFlight'),
      appSrc.indexOf(';', appSrc.indexOf('let mozillaPingInFlight')) + 1);
    const src = [
      extractFn(appSrc, 'function esc'),
      flagDecl,
      extractFn(appSrc, 'async function paintMozillaLocations'),
    ].join('\n');
    eval(src + '\n;F = { paintMozillaLocations };');
  } catch (e) { ok(false, 'harness: app.js painter extracts + evals', String(e && e.message || e)); }
  ok(!!F, 'harness: the real paintMozillaLocations loaded');
  if (!F) { console.log('repair2059-mozilla-pinggate: ' + count + ' checks, ' + fails + ' failures'); process.exit(1); }

  const panel = () => document.getElementById('mozilla-locations');
  const rowText = (code) => {
    const row = panel().querySelectorAll('.mozilla-location-row').find(r => r.dataset.code === code);
    return row ? row.textContent : null;
  };
  const errText = () => {
    const el = panel().querySelector('.mozilla-ping-error');
    return el ? el.textContent : null;
  };

  /* Count REAL prepareIfNeeded calls without changing its
   * behaviour — the fresh-pass case must never reach it. */
  const realPrepare = moz.prepareIfNeeded.bind(moz);
  let prepareCalls = 0;
  moz.prepareIfNeeded = async (...a) => { prepareCalls++; return realPrepare(...a); };

  /* ================= (i)+(ii): delayed resolution, busy + refusal ================= */
  S.measured = {};
  S.passExpiresAt = nowSec() + 3600;                 // fresh pass
  await F.paintMozillaLocations();
  ok(!!panel(), 'panel paints from GET /api/locations');
  const pingBtn0 = panel().querySelector('.mozilla-ping-all');
  ok(!!pingBtn0 && pingBtn0.textContent === 'Ping all',
    '(i) setup: the Ping all chip starts at rest ("Ping all")', pingBtn0 && pingBtn0.textContent);

  S.streamImpl = async (method, p, body, timeoutMs, onLine) => {
    /* DELAYED pass resolution: the core writes no byte for
     * 180 ms — the exact window that was silent in 2055. */
    await sleep(180);
    S.measured.DE = { ping_ms: 42, ping_error: '' };
    onLine(JSON.stringify({ code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', recommended: true, ping_ms: 42 }));
    onLine(JSON.stringify({ done: true, pinged_at: '2026-12-05T00:00:01Z', measured: 1 }));
    return { status: 200, streamed: true };
  };
  const streamsBefore = S.streamCalls.length;
  const run = pingBtn0.click();                      // REAL DOM click, deliberately NOT awaited
  await sleep(50);                                   // gate passed, stream open, resolution still pending
  ok(S.streamCalls.length === streamsBefore + 1,
    '(i) setup: the click opened the ping stream (the run is in its delayed resolution)',
    'streams=' + S.streamCalls.length);
  const firstStream = S.streamCalls[S.streamCalls.length - 1];
  ok(!!firstStream && firstStream[1] === '/api/locations/ping' &&
     JSON.stringify(firstStream[2]) === JSON.stringify({ codes: ['DE', 'NL'], fresh: true, stream: true }),
    '(i) wire: the stream run POSTs {codes, fresh:true, stream:true} (Phase 3 split)',
    JSON.stringify(S.streamCalls.map((s) => s[2])));
  const busyAll = panel().querySelector('.mozilla-ping-all');
  ok(!!busyAll && busyAll.textContent === 'Pinging\u2026' && busyAll.classList.contains('mozilla-ping-busy'),
    '(i) A1: during the delayed resolution the Ping all chip reads "Pinging…" and carries .mozilla-ping-busy',
    busyAll && (busyAll.textContent + ' / ' + busyAll.className));
  const busyOne = panel().querySelectorAll('.mozilla-ping-one')[0];
  ok(!!busyOne && busyOne.textContent === 'Pinging\u2026' && busyOne.classList.contains('mozilla-ping-busy'),
    '(i) A1: the per-row chips show the same in-flight state',
    busyOne && (busyOne.textContent + ' / ' + busyOne.className));

  await busyOne.click();                             // second REAL click, mid-run — the guard refuses
  ok(/already in progress/.test(errText() || ''),
    '(ii) A1: the refused second click paints a visible "already in progress" note in the panel (never silence)',
    errText());
  ok(S.streamCalls.length === streamsBefore + 1,
    '(ii) the refused click started NO second stream', 'streams=' + S.streamCalls.length);

  await run;
  await sleep(20);
  const restAll = panel().querySelector('.mozilla-ping-all');
  ok(!!restAll && restAll.textContent === 'Ping all' && !restAll.classList.contains('mozilla-ping-busy'),
    '(i) A1: on settle the Ping all chip restores ("Ping all", busy class gone)',
    restAll && (restAll.textContent + ' / ' + restAll.className));
  ok(/42 ms/.test(rowText('DE') || ''), '(i) the run still paints its result (DE 42 ms)', rowText('DE'));
  ok(!errText(), '(ii) the refusal note does not outlive the run it belonged to', errText());
  ok(prepareCalls === 0,
    '(iii) A2: with a FRESH pass the gate runs NO prepare at all', 'prepareCalls=' + prepareCalls);

  /* ================= (iii): stale pass + failed prepare ================= */
  const PREP_MSG = 'Bootstrap via v2ray timed out \u2014 the donor did not come up. (fixture)';
  S.passExpiresAt = nowSec() - 60;                   // stale pass
  S.order = [];
  moz.prepareIfNeeded = async () => { S.order.push('prepare'); return { verdict: 'failed', message: PREP_MSG }; };
  S.streamImpl = async (m, p, b, t, onLine) => {     // must never be reached in this part
    onLine(JSON.stringify({ done: true, pinged_at: '2026-12-05T00:00:02Z', measured: 0 }));
    return { status: 200, streamed: true };
  };
  await F.paintMozillaLocations();                 // repaint: fresh panel closures
  const streamsBeforeGate = S.streamCalls.length;
  P.errors = [];
  await panel().querySelector('.mozilla-ping-all').click();
  await sleep(20);
  ok(S.order.join(',') === 'prepare',
    '(iii) A2: with a stale pass the gate runs prepare BEFORE any ping POST',
    JSON.stringify(S.order));
  ok(S.streamCalls.length === streamsBeforeGate,
    '(iii) A2: a failed prepare means NO ping POST is issued', 'streams=' + S.streamCalls.length);
  ok(errText() === PREP_MSG,
    '(iii) A2: the failed prepare\'s message is painted VERBATIM in the panel',
    errText());
  ok(P.errors.some(e => e.includes(PREP_MSG)),
    '(iii) A2: the existing banner behaviour carries the same message', JSON.stringify(P.errors));

  /* ============ (iii-b): stale pass + donor 'off' — the REAL prepare verdict ============ */
  moz.prepareIfNeeded = realPrepare;
  moz.ensureCoreRunning = async () => {};          // the stub core is already "running"
  moz.bootstrapSettings = { mozillaBootstrap: 'off' };
  S.order = [];
  await F.paintMozillaLocations();
  const streamsBeforeOff = S.streamCalls.length;
  await panel().querySelector('.mozilla-ping-all').click();
  await sleep(20);
  const OFF_MSG = 'No bootstrap donor is chosen and the stored pass is not fresh \u2014 choose a donor (or the relay) in the Bootstrap card first, or Prepare again once the pass is fresh.';
  ok(errText() === OFF_MSG,
    '(iii) A2: donor \'off\' + stale pass paints prepareIfNeeded({force:true})\'s own named message at once',
    errText());
  ok(S.streamCalls.length === streamsBeforeOff,
    '(iii) A2: donor \'off\' + stale pass issues NO ping POST', 'streams=' + S.streamCalls.length);
  delete moz.bootstrapSettings;
  delete moz.ensureCoreRunning;

  /* ============ (iii-c): stale pass + prepare proceeds ⇒ prepare precedes the POST ============ */
  S.order = [];
  moz.prepareIfNeeded = async () => { S.order.push('prepare'); return { verdict: 'proceed' }; };
  S.streamImpl = async (m, p, b, t, onLine) => {
    S.measured.DE = { ping_ms: 17, ping_error: '' };
    onLine(JSON.stringify({ code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', recommended: true, ping_ms: 17 }));
    onLine(JSON.stringify({ done: true, pinged_at: '2026-12-05T00:00:03Z', measured: 1 }));
    return { status: 200, streamed: true };
  };
  await F.paintMozillaLocations();
  await panel().querySelector('.mozilla-ping-all').click();
  await sleep(20);
  ok(S.order.join(',') === 'prepare,pingPOST',
    '(iii) A2: a \'proceed\' verdict runs the ping AFTER the prepare (order: prepare → ping POST)',
    JSON.stringify(S.order));
  ok(/17 ms/.test(rowText('DE') || ''), '(iii) A2: the proceeded run paints its result (DE 17 ms)', rowText('DE'));
  moz.prepareIfNeeded = realPrepare;
  S.passExpiresAt = nowSec() + 3600;

  /* ================= (iv): A4 — toggleConnect's verdict handling ================= */
  {
    const T = { emergency: [], notes: [], errors: [], logs: [] };
    const mozStub = {
      running: false, prepareVerdict: null, toggleCalls: 0,
      prepareIfNeeded: async () => mozStub.prepareVerdict,
      toggle: async () => { mozStub.toggleCalls++; },
    };
    const CTRLS = { mozilla: mozStub };
    const selectedProfileFor = () => null;
    const selectedProfile = () => null;
    const shellLog = (s) => { T.logs.push(String(s)); };
    const engineState = { _w: 'Idle', get() { return this._w; }, set(e, w) { this._w = w; } };
    const isInFlightWord = (w) => /connecting|starting|stopping/i.test(String(w || ''));
    const isConnectedWord = (w) => w === 'Connected';
    const cancelInFlightConnect = async () => {};
    const settingGet = () => undefined;
    const refreshRailStates = () => {}; const refreshConnectBar = () => {};
    const resolveFromRealState = async () => ({ word: 'Idle', running: false, detail: '' });
    const showSvcNote = (t) => { T.notes.push(String(t)); };
    const showSvcError = (e) => { T.errors.push(String(e && e.message || e)); };
    const showEmergencyAlternatives = (eng, err) => { T.emergency.push(String(err && err.message || err)); };
    const ENGINE_LABEL = { mozilla: 'Mozilla' };
    const killSwitchUserDisconnected = async () => {};
    const endTrafficSession = async () => {};
    const BYEDPI = { stopForHop: async () => {} };
    const EP = {};
    const store = {};
    let trafficSession = null; let v2rayHopActive = false;
    let TG = null;
    try {
      const src = [
        extractFn(appSrc, 'function stripTransportText'),
        extractFn(appSrc, 'function userFacingFailureText'),
        extractFn(appSrc, 'async function toggleConnect'),
      ].join('\n');
      eval(src + '\n;TG = { toggleConnect };');
    } catch (e) { ok(false, '(iv) harness: toggleConnect extracts + evals', String(e && e.message || e)); }
    ok(!!TG, '(iv) harness: the real toggleConnect loaded');

    if (TG) {
      const A4_MSG = 'Bootstrap via v2ray timed out \u2014 the donor did not come up. (fixture)';
      mozStub.prepareVerdict = { verdict: 'failed', message: A4_MSG };
      await TG.toggleConnect('mozilla');
      ok(mozStub.toggleCalls === 0,
        '(iv) A4: a \'failed\' prepare verdict aborts the connect BEFORE c.toggle() runs',
        'toggleCalls=' + mozStub.toggleCalls);
      ok(T.emergency.length === 1 && T.emergency[0].includes(A4_MSG),
        '(iv) A4: the verdict\'s message is painted (emergency-alternatives surface carries it verbatim)',
        JSON.stringify(T.emergency));
      ok(T.logs.some(l => l.includes('toggleConnect FAILED') && l.includes(A4_MSG)),
        '(iv) A4: the aborted connect is logged with the verdict\'s message', JSON.stringify(T.logs));

      mozStub.prepareVerdict = { verdict: 'proceed' };
      engineState._w = 'Idle';               // the failed case left 'Connecting'; the real poll resolves it — the stub resets it
      await TG.toggleConnect('mozilla');
      ok(mozStub.toggleCalls === 1 && T.emergency.length === 1,
        '(iv) A4: a \'proceed\' verdict runs the connect (toggle called, no new failure surface)',
        'toggleCalls=' + mozStub.toggleCalls + ' emergency=' + T.emergency.length);

      mozStub.prepareVerdict = { verdict: 'cancelled' };
      engineState._w = 'Idle';
      await TG.toggleConnect('mozilla');
      ok(mozStub.toggleCalls === 1 && engineState._w === 'Idle' && T.emergency.length === 1,
        '(iv) A4: a \'cancelled\' verdict aborts quietly to Idle (no toggle, no failure surface)',
        'toggleCalls=' + mozStub.toggleCalls + ' word=' + engineState._w);
    }
  }

  /* ================= (v): L6 — repaint mid-run shares the flight (round 2) =================
   * The flag used to live in each painter's own closure: a
   * repaint mid-run built a new panel whose flag read false,
   * so a click on the NEW chip started a second concurrent
   * ping POST and the old run's finally cleared the new
   * panel's busy state. With the module-scope flag the new
   * panel's chip refuses, no second POST is issued, and the
   * busy state survives until the ONE run settles. */
  {
    S.measured = {};
    S.passExpiresAt = nowSec() + 3600;               // fresh pass — the gate runs no prepare
    S.streamImpl = async (method, p, body, timeoutMs, onLine) => {
      await sleep(250);                              // delayed resolution, as (i)
      S.measured.DE = { ping_ms: 55, ping_error: '' };
      onLine(JSON.stringify({ code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', recommended: true, ping_ms: 55 }));
      onLine(JSON.stringify({ done: true, pinged_at: '2026-12-05T00:00:04Z', measured: 1 }));
      return { status: 200, streamed: true };
    };
    await F.paintMozillaLocations();
    const streamsBefore = S.streamCalls.length;
    const run = panel().querySelector('.mozilla-ping-all').click();   // REAL click, not awaited
    await sleep(60);
    ok(S.streamCalls.length === streamsBefore + 1,
      '(v) L6 setup: the first run opened its ping stream', 'streams=' + S.streamCalls.length);
    await F.paintMozillaLocations();                // REPAINT mid-run — a NEW painter closure
    const newChip = panel().querySelector('.mozilla-ping-all');
    ok(!!newChip && newChip.textContent === 'Pinging\u2026' && newChip.classList.contains('mozilla-ping-busy'),
      '(v) L6: the repainted panel renders the SHARED in-flight state (busy chip), not a fresh idle one',
      newChip && (newChip.textContent + ' / ' + newChip.className));
    await newChip.click();                           // click on the NEW panel's chip
    ok(/already in progress/.test(errText() || ''),
      '(v) L6: a click on the NEW panel\u2019s chip surfaces the refusal note (never a second run, never silence)',
      errText());
    ok(S.streamCalls.length === streamsBefore + 1,
      '(v) L6: the refused click issued NO second ping POST', 'streams=' + S.streamCalls.length);
    await run;
    await sleep(20);
    const restChip = panel().querySelector('.mozilla-ping-all');
    ok(!!restChip && restChip.textContent === 'Ping all' && !restChip.classList.contains('mozilla-ping-busy'),
      '(v) L6: when the ONE run settles, the busy state clears on the live panel',
      restChip && (restChip.textContent + ' / ' + restChip.className));
    ok(/55 ms/.test(rowText('DE') || ''), '(v) L6: the run\u2019s result still paints (DE 55 ms)', rowText('DE'));
    /* and the flag is truly free again: a fresh click runs */
    const streamsBefore2 = S.streamCalls.length;
    await panel().querySelector('.mozilla-ping-all').click();
    ok(S.streamCalls.length === streamsBefore2 + 1,
      '(v) L6: after settle a fresh click starts a new run (the shared flag was cleared by its owner, not stuck)',
      'streams=' + S.streamCalls.length);
  }

  console.log('repair2059-mozilla-pinggate: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('harness error: ' + (e && e.stack || e)); process.exit(1); });
