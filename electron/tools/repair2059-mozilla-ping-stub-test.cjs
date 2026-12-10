'use strict';
/* BUILD 2059 Phase 3 (H2) — Mozilla streaming-ping locks, tier-a.
 * Re-expressed from repair2055 (deleted in the Phase 3 rebase).
 * The wire assertions carry the Phase 3 split: the stream run
 * POSTs {codes, fresh:true, stream:true}; the batch fallback
 * POSTs {codes, fresh:true} with NO stream key.
 *
 * Drives the REAL renderer/controllers.js (MozillaEngine.
 * pingLocations) + the REAL app.js paintMozillaLocations /
 * paintRows / runPing (extracted verbatim) over a minimal fake
 * DOM, against a stub bridge whose httpLocalStream emits
 * NDJSON lines with delays — the shape the core's new
 * POST /api/locations/ping stream produces.
 *
 *  (i)   INCREMENTAL rendering is the C1 fix: a row's ms is
 *        painted when ITS line lands, BEFORE the done line —
 *        asserted by snapshots taken mid-stream, not just by
 *        the end state.
 *  (ii)  A failed location's row shows "Failed — <reason>"
 *        with the core's own error words (D3), never the bare
 *        word alone.
 *  (iii) A whole-ping 409 (pass state) is painted into the
 *        panel's persistent .mozilla-ping-error line (not
 *        only the transient banner) and previously painted
 *        rows SURVIVE the failed run.
 *  (iv)  The batch fallback (no httpLocalStream on the
 *        bridge) still paints end-state rows through api().
 *  (v)   W6 single-flight: a second runPing invocation (a
 *        per-row chip) while a Ping-all run is in flight is
 *        REFUSED — no second stream starts — and the in-flight
 *        run completes its paints; once it settles, a new run
 *        is allowed again. BUILD 2056 (WS-A, A1) supersedes
 *        the refusal's silence: the refused tap now paints a
 *        visible note in the panel (the owner's verdict was
 *        that the button "does nothing"); the lock below
 *        asserts the note, not the silence.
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

/* ---------------- minimal fake DOM (repair2054 part2 idiom) ---------------- */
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
  measured: {},            // code -> {ping_ms, ping_error} — the core's merged measurement, served by GET
  streamImpl: null,        // per-test stream behaviour
  streamDisabled: false,   // (iv): the stream fetch fails — the batch fallback owns the run
};
function freshStatus() {
  return {
    accounts: { total: 1 }, active_account: { id: 'a1', email_masked: 'ku****@gmail.com' },
    pass_expires_at: nowSec() + 3600,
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
  if (p === '/api/locations/ping' && method === 'POST') {
    /* the batch (fallback) answer: LocationPing shape (error, not ping_error) */
    const results = [
      { code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', ping_ms: 15 },
      { code: 'NL', name: 'Netherlands', city: 'Amsterdam', server: 'nl1.example', error: 'batch refusal reason (fixture)' },
    ];
    for (const r of results) S.measured[r.code] = { ping_ms: r.ping_ms || 0, ping_error: r.error || '' };
    return json(200, { locations: results, pinged_at: '2026-12-04T00:00:00Z' });
  }
  if (p === '/api/location' && method === 'POST') return json(200, {});
  return json(200, {});
}
async function httpLocalStreamImpl(method, p, body, timeoutMs, onLine) {
  S.streamCalls.push([method, p, body, timeoutMs]);
  if (!S.streamImpl) throw new Error('no streamImpl set by the test');
  return S.streamImpl(method, p, body, timeoutMs, onLine);
}

/* BUILD 2059 (R-HTTP): the preload bridge is DELETED — the
 * fake core answers behind the REAL HTTP API server (started
 * in the IIFE, before the tests). The stream dep routes through
 * the per-test S.streamImpl; S.streamDisabled models "no
 * stream on the bridge" by failing the stream fetch, so
 * pingLocations falls back to the batch POST exactly as the
 * old delete-httpLocalStream case did. */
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
      if (!S.streamImpl) throw new Error('no streamImpl set by the test');
      return S.streamImpl(opts.method, opts.path, opts.body, opts.timeoutMs, onLine);
    },
  });
  /* Fail the stream fetch itself while disabled — the route
   * would otherwise swallow a dep throw into a {status:0}
   * SSE event, which pingLocations throws instead of falling
   * back to the batch POST. */
  const suiteFetch = global.fetch;
  global.fetch = async (url, init) => {
    if (S.streamDisabled && String(url).includes('/api/mozilla/dashboard-stream')) {
      throw new Error('Ember host unreachable for /api/mozilla/dashboard-stream (fixture: no stream on the bridge)');
    }
    return suiteFetch(url, init);
  };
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
  if (!F) { console.log('repair2059-mozilla-ping: ' + count + ' checks, ' + fails + ' failures'); process.exit(1); }

  const panel = () => document.getElementById('mozilla-locations');
  const rowText = (code) => {
    const row = panel().querySelectorAll('.mozilla-location-row').find(r => r.dataset.code === code);
    return row ? row.textContent : null;
  };

  /* ================= (i)+(ii): the streamed run ================= */
  S.measured = {};
  await F.paintMozillaLocations();
  ok(!!panel(), 'panel paints from GET /api/locations');
  ok(/—/.test(rowText('DE') || '') && !/ms/.test(rowText('DE') || ''),
    'before the run the DE row is unmeasured ("—")', rowText('DE'));

  const NL_ERR = 'dial timeout: no recent network activity (fixture)';
  const snap = {};
  S.streamImpl = async (method, p, body, timeoutMs, onLine) => {
    await sleep(15);
    const de = { code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', recommended: true, ping_ms: 42 };
    S.measured.DE = { ping_ms: 42, ping_error: '' };       // the core merges as it measures
    onLine(JSON.stringify(de));
    /* SNAPSHOT: DE has landed, the done line has NOT been sent.
     * BUILD 2059: the line crosses a real SSE hop now, so the
     * snapshot waits a tick for the renderer to paint it. */
    await sleep(15);
    snap.deRowAfterDeLine = rowText('DE');
    snap.nlRowAfterDeLine = rowText('NL');
    snap.doneSentAtDeSnapshot = !!snap.doneSent;
    await sleep(15);
    const nl = { code: 'NL', name: 'Netherlands', city: 'Amsterdam', server: 'nl1.example', error: NL_ERR };
    S.measured.NL = { ping_ms: 0, ping_error: NL_ERR };
    onLine(JSON.stringify(nl));
    await sleep(15);   // same SSE drain before the NL snapshot
    snap.nlRowAfterNlLine = rowText('NL');                  // before done, before the GET refresh
    await sleep(15);
    snap.doneSent = true;
    onLine(JSON.stringify({ done: true, pinged_at: '2026-12-04T00:00:01Z', measured: 2 }));
    return { status: 200, streamed: true };
  };
  const pingBtn = panel().querySelector('.mozilla-ping-all');
  ok(!!pingBtn && typeof pingBtn.onclick === 'function', 'Ping all is born wired');
  await pingBtn.onclick();
  await sleep(20);

  ok(S.streamCalls.length === 1 && S.streamCalls[0][1] === '/api/locations/ping' &&
     JSON.stringify(S.streamCalls[0][2]) === JSON.stringify({ codes: ['DE', 'NL'], fresh: true, stream: true }) &&
     S.streamCalls[0][3] === 150000,
    'the run rides httpLocalStream POST /api/locations/ping {codes, fresh:true, stream:true} with the 150 s ping class',
    JSON.stringify(S.streamCalls));
  ok(snap.doneSentAtDeSnapshot === false && /42 ms/.test(snap.deRowAfterDeLine || ''),
    '(i) the DE row shows "42 ms" BEFORE the done line arrives (incremental rendering)',
    'snap=' + JSON.stringify(snap));
  ok(/—/.test(snap.nlRowAfterDeLine || '') && !/Failed/.test(snap.nlRowAfterDeLine || ''),
    '(i) a location that has not reported yet keeps its "—" state mid-run',
    'snap=' + JSON.stringify(snap));
  ok(/Failed/.test(snap.nlRowAfterNlLine || '') && (snap.nlRowAfterNlLine || '').includes(NL_ERR),
    '(ii) the failed NL row paints "Failed — <reason>" with the core\'s words as its own result lands',
    'snap=' + JSON.stringify(snap));
  ok(/42 ms/.test(rowText('DE') || '') && (rowText('NL') || '').includes(NL_ERR),
    '(i)+(ii) the end state (after the authoritative GET refresh) keeps both rows\' results',
    'DE=' + rowText('DE') + ' NL=' + rowText('NL'));
  const errElAfterSuccess = panel().querySelector('.mozilla-ping-error');
  ok(!!errElAfterSuccess && !errElAfterSuccess.textContent,
    'a successful run leaves the panel failure line empty', errElAfterSuccess && errElAfterSuccess.textContent);

  /* ================= (iii): the 409 pass-state failure ================= */
  const PASS_ERR = 'no usable pass: the stored Guardian pass expired (fixture)';
  S.streamImpl = async () => ({ status: 409, json: { error: PASS_ERR }, text: '' });
  P.errors = [];
  const pingBtn2 = panel().querySelector('.mozilla-ping-all');
  await pingBtn2.onclick();
  await sleep(20);
  const errEl = panel().querySelector('.mozilla-ping-error');
  ok(!!errEl && errEl.textContent.includes(PASS_ERR),
    '(iii) the 409 pass-state error is painted VERBATIM into the panel .mozilla-ping-error line',
    errEl && errEl.textContent);
  ok(P.errors.some(e => e.includes(PASS_ERR)),
    '(iii) the existing banner behaviour still runs alongside the panel line',
    JSON.stringify(P.errors));
  ok(/42 ms/.test(rowText('DE') || '') && (rowText('NL') || '').includes(NL_ERR),
    '(iii) previously painted rows SURVIVE the failed run (never reset to blank)',
    'DE=' + rowText('DE') + ' NL=' + rowText('NL'));

  /* controller-level: the throw carries .status + the core's words */
  let thrown = null;
  try { await moz.pingLocations(['DE']); } catch (e) { thrown = e; }
  ok(!!thrown && thrown.status === 409 && thrown.message.includes(PASS_ERR),
    '(iii) pingLocations throws the 409 with .status set and the core\'s own words',
    thrown && (thrown.status + ' ' + thrown.message));

  /* ================= (v): BUILD 2055 W1 — a truncated stream is an error =================
   * The pre-W1 code fabricated completion when the stream
   * ended without its {"done":true} line
   * (`return done || {done:true, measured}`). That fabricated-
   * done assertion is flipped to the honest shape here: no
   * done line ⇒ throw naming the truncation; the partial
   * rows already fed through onPing still stand. */
  S.streamImpl = async (m, p, b, t, onLine) => {
    onLine(JSON.stringify({ code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', ping_ms: 9 }));
    return { status: 200, streamed: true };   // stream ends — NO done line
  };
  let trunc = null; const fedTrunc = [];
  try { await moz.pingLocations(['DE'], rec => fedTrunc.push(rec.code)); } catch (e) { trunc = e; }
  ok(!!trunc && /ping stream ended before completion/.test(trunc.message) && /done line/.test(trunc.message),
    '(v) W1: a stream ending without its done line THROWS, naming that the ping stream ended before completion (no fabricated {done:true})',
    trunc && trunc.message);
  ok(JSON.stringify(fedTrunc) === JSON.stringify(['DE']),
    '(v) W1: the partial row measured before the truncation was still fed through onPing',
    JSON.stringify(fedTrunc));
  S.streamImpl = async (m, p, b, t, onLine) => {
    onLine(JSON.stringify({ code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', ping_ms: 9 }));
    onLine(JSON.stringify({ done: true, pinged_at: '2026-12-04T00:00:03Z', measured: 1 }));
    return { status: 200, streamed: true };
  };
  const doneRes = await moz.pingLocations(['DE']);
  ok(!!doneRes && doneRes.done === true && doneRes.measured === 1,
    '(v) W1: a stream that DOES end with its done line returns it exactly as before',
    JSON.stringify(doneRes));

  /* the next run clears the line at its start */
  S.streamImpl = async (m, p, b, t, onLine) => {
    onLine(JSON.stringify({ code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', ping_ms: 42 }));
    onLine(JSON.stringify({ done: true, pinged_at: '2026-12-04T00:00:02Z', measured: 1 }));
    return { status: 200, streamed: true };
  };
  const pingBtn3 = panel().querySelector('.mozilla-ping-all');
  await pingBtn3.onclick();
  await sleep(20);
  const errEl2 = panel().querySelector('.mozilla-ping-error');
  ok(!!errEl2 && !errEl2.textContent,
    '(iii) the failure line clears at the start of the next run', errEl2 && errEl2.textContent);

  /* ================= (v/W6): ping single-flight ================= */
  /* BUILD 2056 (A1): the guard now opens a block (it paints
   * the refusal note before returning) — the source lock
   * follows the new shape.
   * BUILD 2056 (adversarial round 2, L6) SUPERSEDES the W6
   * placement half of this lock: the flag is no longer a
   * per-painter `let pingInFlight` — it is the MODULE-scope
   * `let mozillaPingInFlight`, declared BEFORE
   * paintMozillaLocations, so a repaint mid-run (a new
   * painter closure) still refuses. The refusal behaviour
   * this section drives below is unchanged. */
  ok(/let mozillaPingInFlight = false;/.test(appSrc) &&
    appSrc.indexOf('let mozillaPingInFlight = false;') < appSrc.indexOf('async function paintMozillaLocations') &&
    /if \(mozillaPingInFlight\) \{/.test(appSrc),
    '(v/W6) source: the single-flight guard is the MODULE-scope mozillaPingInFlight (BUILD 2056 L6) and runPing refuses while set');
  S.measured = {};
  S.streamImpl = async (method, p, body, timeoutMs, onLine) => {
    await sleep(40);
    S.measured.DE = { ping_ms: 33, ping_error: '' };
    onLine(JSON.stringify({ code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', recommended: true, ping_ms: 33 }));
    await sleep(60);
    S.measured.NL = { ping_ms: 44, ping_error: '' };
    onLine(JSON.stringify({ code: 'NL', name: 'Netherlands', city: 'Amsterdam', server: 'nl1.example', ping_ms: 44 }));
    await sleep(10);
    onLine(JSON.stringify({ done: true, pinged_at: '2026-12-04T00:00:03Z', measured: 2 }));
    return { status: 200, streamed: true };
  };
  const streamsBeforeW6 = S.streamCalls.length;
  const errorsBeforeW6 = P.errors.length;
  const pingBtnW6 = panel().querySelector('.mozilla-ping-all');
  ok(!!pingBtnW6 && typeof pingBtnW6.onclick === 'function', '(v/W6) setup: Ping all is wired for the overlap run');
  const firstRun = pingBtnW6.onclick();          // deliberately NOT awaited — the run is in flight
  await sleep(20);                               // the gate passed and the stream has started
  ok(S.streamCalls.length === streamsBeforeW6 + 1, '(v/W6) setup: the first run opened its stream',
    'streams=' + S.streamCalls.length);
  const chipW6 = panel().querySelectorAll('.mozilla-ping-one')[0];
  ok(!!chipW6 && typeof chipW6.onclick === 'function', '(v/W6) setup: a per-row Ping chip is wired');
  await chipW6.click();                          // the overlapping second invocation — must be refused
  ok(S.streamCalls.length === streamsBeforeW6 + 1,
    '(v/W6) the second runPing (per-row chip) while a run is in flight is REFUSED — no second stream starts',
    'streams=' + S.streamCalls.length);
  ok(P.errors.length === errorsBeforeW6,
    '(v/W6) the refused tap raises no banner error', JSON.stringify(P.errors));
  /* BUILD 2056 (WS-A, A1): the refusal is no longer silent —
   * it paints a visible note in the panel's persistent line
   * while the in-flight run continues. (The 2055 lock asserted
   * the silence; the owner's 2055 PC verdict convicted it, so
   * build 2056 locks the surfaced behaviour instead.) */
  const w6Note = panel().querySelector('.mozilla-ping-error');
  ok(!!w6Note && /already in progress/.test(w6Note.textContent || ''),
    '(v/W6) BUILD 2056: the refused tap paints a visible "already in progress" note in the panel',
    w6Note && w6Note.textContent);
  await firstRun;
  await sleep(20);
  ok(/33 ms/.test(rowText('DE') || '') && /44 ms/.test(rowText('NL') || ''),
    '(v/W6) the in-flight run completes its paints undisturbed (DE 33 ms, NL 44 ms)',
    'DE=' + rowText('DE') + ' NL=' + rowText('NL'));
  /* the flight is released on settlement: a later run runs */
  S.streamImpl = async (m, p, b, t, onLine) => {
    onLine(JSON.stringify({ code: 'DE', name: 'Germany', city: 'Berlin', server: 'de1.example', ping_ms: 33 }));
    onLine(JSON.stringify({ done: true, pinged_at: '2026-12-04T00:00:04Z', measured: 1 }));
    return { status: 200, streamed: true };
  };
  const pingBtnAfterW6 = panel().querySelector('.mozilla-ping-all');
  await pingBtnAfterW6.onclick();
  await sleep(20);
  ok(S.streamCalls.length === streamsBeforeW6 + 2,
    '(v/W6) after the first run settles, a new run is allowed again (the flight was released)',
    'streams=' + S.streamCalls.length);

  /* ================= (iv): the batch fallback ================= */
  /* BUILD 2059: no stream on the bridge = the stream fetch
   * itself fails (the old delete-httpLocalStream case). */
  S.streamDisabled = true;
  S.measured = {};
  await F.paintMozillaLocations();                        // repaint: rows back to "—"
  ok(/—/.test(rowText('DE') || ''), '(iv) repaint before the fallback run is unmeasured', rowText('DE'));
  const fed = [];
  const batchRes = await moz.pingLocations(['DE', 'NL'], rec => fed.push(rec.code));
  ok(JSON.stringify(fed) === JSON.stringify(['DE', 'NL']) && !!(batchRes && batchRes.locations),
    '(iv) controller fallback: the batch answer\'s locations feed onPing in order',
    'fed=' + JSON.stringify(fed));
  S.measured = {};
  const pingBtn4 = panel().querySelector('.mozilla-ping-all');
  await pingBtn4.onclick();
  await sleep(20);
  ok(/15 ms/.test(rowText('DE') || '') &&
     /Failed/.test(rowText('NL') || '') && (rowText('NL') || '').includes('batch refusal reason (fixture)'),
    '(iv) the batch fallback path still paints end-state rows (ms + failed-with-reason)',
    'DE=' + rowText('DE') + ' NL=' + rowText('NL'));
  ok(S.httpCalls.some(c => c[0] === 'POST' && c[1] === '/api/locations/ping'),
    '(iv) the fallback really used the batch httpLocal POST');
  const batchPosts = S.httpCalls.filter(c => c[0] === 'POST' && c[1] === '/api/locations/ping');
  const lastBatch = batchPosts[batchPosts.length - 1];
  ok(!!lastBatch && JSON.stringify(lastBatch[2]) === JSON.stringify({ codes: ['DE', 'NL'], fresh: true }) && !('stream' in (lastBatch[2] || {})),
    '(iv) the batch fallback POSTs {codes, fresh:true} with NO stream key (the Phase 3 wire split)',
    JSON.stringify(batchPosts.map((p) => p[2])));

  console.log('repair2059-mozilla-ping: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('harness error: ' + (e && e.stack || e)); process.exit(1); });
