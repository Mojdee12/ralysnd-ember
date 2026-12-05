'use strict';
/* BUILD 2055 (WS2) — the WARP endpoint-scan surfacing locks.
 *
 * The owner's defect: the WARP face only ever showed ~3 IPs.
 * The real scan machinery (wg-scan-candidates.cjs — 208
 * candidates; host wg.probe) ran ONLY inside connect
 * attempts, persisted winners to warpProbeResults, and was
 * never shown on the page; the picker's world collapsed to
 * the profile endpoint + persisted winners (usually empty)
 * + the 5 static KNOWN_ENDPOINTS (3 distinct IPs).
 *
 * WS2 surfaces the scan the proven way — src2's wg_scan_page
 * behaviour (user-invokable scan with the profile's own
 * keys, verified winners listed with handshake ms, tap to
 * apply) in the Aether face's in-tree shape (scanEndpoints +
 * persisted record + page list), painted as a block panel
 * like the Mozilla locations panel (BUILD 2054 F1):
 *
 *   (i)   the page scan calls wg.probe with the FULL
 *         candidate set (209 with the profile endpoint —
 *         not the KNOWN five), shows its progress state
 *         while running, persists through the same
 *         warpProbeResults record the connect path writes,
 *         and renders the returned winners with their ms.
 *   (ii)  the rendered list + the cycle list order verified
 *         winners BEFORE KNOWN_ENDPOINTS; with an empty
 *         probe record the panel honestly shows only the
 *         fallback state (no "verified" claims).
 *   (iii) tapping a listed winner writes warpEndpointPref
 *         (the key cycleWarpEndpoint writes) with the
 *         "applies on the next connect" note.
 *   (iv)  the connect attempt set (warpAttemptSet over
 *         warpDialOrder — the exact assembly
 *         _startWithEndpointRotation dials) includes EVERY
 *         verified winner, in winner order, before any
 *         fallback, even with more than 5 winners; the old
 *         flat .slice(0, 5) is gone from the connect path;
 *         with no probe the historical first-5 cap stands.
 *         BUILD 2055 B3 bound: the winner run is capped at
 *         WARP_MAX_WINNER_ATTEMPTS = 10 (order preserved,
 *         unverified tail never capped).
 *   (v)   a probe error is surfaced ON the page (the panel's
 *         persistent error line), never swallowed; with no
 *         registered profile the scan says "register first"
 *         honestly instead of failing silently.
 *   (vi)  the panel's painter-bound controls (scan chip,
 *         winner rows) survive the poll sweeps
 *         (wireChipbtns + wireKrows) — the BUILD 2054 F1
 *         dead-control class cannot recur on this panel.
 *
 * Run: node electron/tools/repair2055-warp-stub-test.cjs */
const fs = require('fs');
const path = require('path');

const toolsDir = __dirname;
const electronDir = path.join(toolsDir, '..');
const rendererDir = path.join(electronDir, 'renderer');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');

let cand = null;
try { cand = require(path.join(electronDir, 'wg-scan-candidates.cjs')); } catch { cand = null; }

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

/* ================= stub bridge (the 2053 idiom) ================= */
const PROFILE = {
  privateKey: 'YAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=',
  peerPublicKey: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
  endpoint: 'engage.cloudflareclient.com:2408', addressV4: '172.16.0.2',
  awgJc: 5, awgJmin: 40, awgJmax: 70, deviceId: 'c522135f00000000',
};
const WINNERS = [
  { endpoint: '188.114.97.3:2408', handshakeMs: 31 },
  { endpoint: '162.159.198.1:443', handshakeMs: 57 },
];
const S = {
  svcCalls: [], shellLogs: [], store: new Map(),
  probeMode: 'ok', probeResults: [], probeGate: null,
};
async function svcStub(method, params) {
  S.svcCalls.push({ method, params });
  if (method === 'shell.log') { S.shellLogs.push(String(params && params.line)); return { ok: true }; }
  if (method === 'wg.probe') {
    if (S.probeGate) await S.probeGate;
    if (S.probeMode === 'fail') throw new Error('wg.probe exploded (fixture)');
    return { results: S.probeResults };
  }
  if (method === 'warp.register') return { identitySource: 'verified' };
  if (method === 'warp.profile') return PROFILE;
  return { ok: true };
}
function resetS() {
  S.svcCalls = []; S.shellLogs = []; S.store = new Map();
  S.probeMode = 'ok'; S.probeResults = []; S.probeGate = null;
}
global.window = {
  __appRoot: 'C:\\app',
  __emberSettings: {},
  WarpScanCandidates: cand || undefined,
  ember: {
    call: svcStub,
    meta: async () => ({ userData: 'C:\\ud' }),
    store: {
      get: async (k) => (S.store.has(k) ? S.store.get(k) : null),
      set: async (k, v) => { S.store.set(k, v); },
    },
    tcpPing: async () => ({ ok: true, ms: 1 }),
    fetchText: async () => ({ ok: true, text: 'x' }),
    onEvent: () => {},
  },
};
eval(ctlSrc);
const EC = global.window.EmberControllers;
const CTRLS = EC && EC.controllers;

/* ================= minimal fake DOM (the 2054 part-2 idiom) ================= */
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

/* ================= eval scope for the real app.js functions ================= */
const document = makeDocument();
const P = { errors: [], notes: [] };
let currentScreen = 'warp';
let warpScanning = false;
let warpScanErrorText = '';
/* BUILD 2056 (WS-B): the panel's status/progress state the
 * 2056 painters read — declared in the eval scope like the
 * 2055 pair above. */
let warpScanStatusText = '';
let warpScanProgress = null;
const store = { warpProfile: null, profiles: [] };
const showSvcError = (e) => { P.errors.push(String((e && e.message) || e)); };
const showSvcNote = (t) => { P.notes.push(String(t)); };
const paintEnginePage = () => F.paintWarpEndpoints();   // the warp branch's panel call, seamed
const render = () => {};
const location = { hash: '' };
const settingGet = () => undefined;
const persistSetting = async () => {};
const note = (t) => { P.notes.push(String(t)); };
const stripTransportText = (t) => String(t);

let F = null;
try {
  const knownStart = appSrc.indexOf('const WARP_KNOWN_ENDPOINTS');
  const knownConst = appSrc.slice(knownStart, appSrc.indexOf(';', knownStart) + 1);
  const src = [
    extractFn(appSrc, 'function esc'),
    knownConst,
    extractFn(appSrc, 'async function warpEndpointCycleList'),
    extractFn(appSrc, 'async function refreshWarpDisplay'),
    extractFn(appSrc, 'async function setWarpEndpointPref'),
    extractFn(appSrc, 'async function runWarpEndpointScan'),
    extractFn(appSrc, 'async function paintWarpEndpoints'),
    extractFn(appSrc, 'function disableWithReason'),
    extractFn(appSrc, 'function wireChipbtns'),
    extractFn(appSrc, 'function wireKrows'),
  ].join('\n');
  eval(src + '\n;F = { warpEndpointCycleList, refreshWarpDisplay, setWarpEndpointPref, runWarpEndpointScan, paintWarpEndpoints, wireChipbtns, wireKrows };');
} catch (e) { ok(false, 'harness: app.js warp functions extract + eval', String((e && e.message) || e)); }
ok(!!F, 'harness: the real WARP page painters + sweeps loaded');

const panel = () => document.getElementById('warp-endpoints');
const panelText = () => (panel() ? panel().textContent : '');

(async () => {
  ok(!!CTRLS && !!CTRLS.warp, 'harness: controllers load with the warp face');
  if (!CTRLS || !CTRLS.warp || !F) { console.log('---'); console.log(count + ' checks, ' + fails + ' failures'); process.exit(1); }
  const warp = CTRLS.warp;
  warp.profile = PROFILE;
  store.warpProfile = PROFILE;

  /* ================= (i) the page scan ================= */
  {
    resetS(); P.errors = []; P.notes = [];
    S.probeResults = WINNERS;
    let releaseProbe = null;
    S.probeGate = new Promise((r) => { releaseProbe = r; });
    await F.paintWarpEndpoints();
    ok(!!panel() && panel().className === 'warp-endpoints-panel',
      '(i) the panel paints as .warp-endpoints-panel (a block panel, not a squeezed .krow)',
      panel() && panel().className);
    const chip = panel().querySelector('.warp-scan-btn');
    ok(!!chip && typeof chip.onclick === 'function' && chip.dataset.emberWired === '1',
      '(i) the Scan endpoints chip is born painter-wired (data-ember-wired)');
    chip.click();
    await sleep(20);   // the scan is in flight, gated at the probe
    const midChip = panel().querySelector('.warp-scan-btn');
    ok(!!midChip && /Scanning/.test(midChip.textContent) && /Scanning endpoints/.test(panelText()),
      '(i) while scanning, the control shows its progress state',
      midChip && midChip.textContent);
    releaseProbe();
    await sleep(30);
    const probeCall = S.svcCalls.find((c) => c.method === 'wg.probe');
    ok(!!probeCall && Array.isArray(probeCall.params.candidates) &&
      probeCall.params.candidates.length === 209 &&
      probeCall.params.candidates[0] === PROFILE.endpoint &&
      probeCall.params.candidates.includes('188.114.96.1:2408') &&
      probeCall.params.privateKey === PROFILE.privateKey &&
      probeCall.params.peerPublicKey === PROFILE.peerPublicKey,
      '(i) the page scan calls wg.probe with the FULL 209-candidate pool and the profile keys (not the KNOWN five)',
      probeCall ? 'candidates=' + (probeCall.params.candidates || []).length : 'no wg.probe call');
    const rec = S.store.get('warpProbeResults');
    ok(!!rec && typeof rec.at === 'number' && Array.isArray(rec.results) && rec.results.length === 2,
      '(i) the scan persists through the SAME warpProbeResults {at, results} record the connect path writes');
    const text = panelText();
    ok(text.includes('188.114.97.3:2408') && text.includes('handshake 31 ms') &&
      text.includes('162.159.198.1:443') && text.includes('handshake 57 ms') &&
      text.indexOf('188.114.97.3:2408') < text.indexOf('162.159.198.1:443'),
      '(i) the winners render on the page with their handshake ms, winner-first');
    ok(!S.svcCalls.some((c) => c.method === 'wg.start'),
      '(i) the page scan never starts a tunnel (scan without connecting)');
  }

  /* ================= (vi) the sweeps cannot kill the panel ================= */
  {
    F.wireChipbtns(); F.wireKrows();
    const chip = panel().querySelector('.warp-scan-btn');
    const row = panel().querySelectorAll('.warp-endpoint-row')
      .find((r) => r.dataset.endpoint === '188.114.97.3:2408');
    ok(!!chip && typeof chip.onclick === 'function' && !chip.classList.contains('dis'),
      '(vi) the scan chip SURVIVES wireChipbtns + wireKrows still wired');
    ok(!!row && typeof row.onclick === 'function',
      '(vi) a winner row SURVIVES the sweeps still wired (painter-bound, never stubbed)');
  }

  /* ================= (ii) order + the empty-record fallback ================= */
  {
    const list = await F.warpEndpointCycleList(PROFILE);
    ok(list[0] === PROFILE.endpoint &&
      list.indexOf('188.114.97.3:2408') === 1 &&
      list.indexOf('162.159.198.1:443') === 2 &&
      list.indexOf('162.159.192.1:2408') > 2,
      '(ii) the cycle list orders [profile endpoint, …verified winners, …KNOWN fallbacks]',
      JSON.stringify(list));
    const text = panelText();
    ok(text.indexOf('188.114.97.3:2408') < text.indexOf('162.159.192.1:2408') &&
      /verified by scan/.test(text),
      '(ii) the rendered list orders verified winners BEFORE the KNOWN fallbacks');

    S.store.delete('warpProbeResults');
    S.store.delete('warpEndpointPref');
    await F.paintWarpEndpoints();
    const empty = panelText();
    ok(/No endpoint scan yet/.test(empty) && /built-in fallback — not verified by a scan/.test(empty) &&
      !/verified by scan/.test(empty) && !/handshake \d+ ms/.test(empty),
      '(ii) with an empty probe record the panel honestly shows only the fallback state (nothing claims verified)',
      empty.slice(0, 200));
  }

  /* ================= (iii) tap a winner → warpEndpointPref ================= */
  {
    resetS(); P.notes = [];
    S.store.set('warpProbeResults', { at: Date.now(), results: WINNERS });
    await F.paintWarpEndpoints();
    const row = panel().querySelectorAll('.warp-endpoint-row')
      .find((r) => r.dataset.endpoint === '188.114.97.3:2408');
    ok(!!row, '(iii) the winner row is listed for tapping');
    await row.click();
    await sleep(20);
    ok(S.store.get('warpEndpointPref') === '188.114.97.3:2408',
      '(iii) tapping a winner writes warpEndpointPref (the key cycleWarpEndpoint writes)',
      String(S.store.get('warpEndpointPref')));
    ok(P.notes.some((n) => /188\.114\.97\.3:2408/.test(n) && /applies on the next connect/.test(n)),
      '(iii) the pick is confirmed with the "applies on the next connect" note',
      JSON.stringify(P.notes));
  }

  /* ================= (iv) the connect attempt set ================= */
  {
    ok(typeof EC.warpAttemptSet === 'function', '(iv) controllers expose warpAttemptSet');
    const many = Array.from({ length: 7 }, (_, i) => ({
      endpoint: '188.114.9' + i + '.10:2408', handshakeMs: 20 + i,
    }));
    const order = EC.warpDialOrder(PROFILE, null, many);
    const attempts = EC.warpAttemptSet(order, many);
    ok(attempts.slice(0, 7).join(',') === many.map((w) => w.endpoint).join(','),
      '(iv) with 7 verified winners the attempt set attempts ALL of them, in winner order, first',
      JSON.stringify(attempts));
    ok(attempts.length === order.length && attempts.join(',') === order.join(',') &&
      attempts.slice(7).every((ep) => !many.some((w) => w.endpoint === ep)),
      '(iv) with a probe record the attempt set is the FULL dial order — every winner, then every unverified fallback, nothing capped (reconciled with the 2053 rotation contract, repair2049b)',
      JSON.stringify(attempts));
    const unprobed = EC.warpAttemptSet(EC.warpDialOrder(PROFILE, null, null), null);
    ok(unprobed.length === 5, '(iv) with NO probe the historical first-5 attempt cap stands unchanged',
      JSON.stringify(unprobed));
    const noneVerified = EC.warpAttemptSet(EC.warpDialOrder(PROFILE, null, []), []);
    ok(noneVerified.join(',') === EC.warpDialOrder(PROFILE, null, []).join(',') && noneVerified.length > 3,
      '(iv) a probe that verified nothing still attempts the FULL dial order (the 2053 rotation set — no fallback cap, no phantom winners)',
      JSON.stringify(noneVerified));
    const rotStart = ctlSrc.indexOf('async _startWithEndpointRotation');
    const rot = rotStart >= 0 ? ctlSrc.slice(rotStart, rotStart + 1600) : '';
    ok(/warpAttemptSet\(warpDialOrder\(profile, pref, probeResults\), probeResults\)/.test(rot) &&
      !/warpDialOrder\(profile, pref, probeResults\)\.slice\(0, 5\)/.test(ctlSrc),
      '(iv) _startWithEndpointRotation dials warpAttemptSet(warpDialOrder(...)) — the flat .slice(0, 5) is gone');
    /* BUILD 2055 (adversarial-review fix B3): the winner run
     * is bounded — each attempt is a full tunnel start +
     * proof window, so 25 verified winners must not mean 25
     * rotations; the order is preserved exactly and only the
     * winner run is capped, never the unverified tail. */
    ok(EC.WARP_MAX_WINNER_ATTEMPTS === 10, '(iv) WARP_MAX_WINNER_ATTEMPTS is 10', String(EC.WARP_MAX_WINNER_ATTEMPTS));
    const many25 = Array.from({ length: 25 }, (_, i) => ({
      endpoint: '188.114.' + (100 + i) + '.10:2408', handshakeMs: 20 + i,
    }));
    const order25 = EC.warpDialOrder(PROFILE, null, many25);
    const attempts25 = EC.warpAttemptSet(order25, many25);
    const tail25 = order25.slice(25);
    ok(tail25.length > 0 && attempts25.join(',') ===
      many25.slice(0, 10).map((w) => w.endpoint).concat(tail25).join(','),
      '(iv) B3: 25 verified winners ⇒ attempts = the first 10 winners in order + the FULL unverified tail, order preserved',
      JSON.stringify(attempts25));
  }

  /* ================= (v) errors surface; no profile is honest ================= */
  {
    resetS(); P.errors = [];
    S.probeMode = 'fail';
    let threw = null;
    try { await warp.scanWarpEndpoints(); } catch (e) { threw = e; }
    /* BUILD 2056 (WS-B, B2) SUPERSEDES the 2055 half of this
     * lock: a probe failure still THROWS (never swallowed
     * into a silent fallback), but what it throws is the
     * PLAIN-LANGUAGE mapping — the raw internal text goes to
     * service.log via shellLogSvc and NEVER reaches the
     * panel (2055-warp-scan-diagnosis: the panel painted
     * e.message verbatim). The full B2 contract is locked by
     * repair2056-warp-stub-test.cjs. */
    ok(!!threw && threw.message === 'The scan could not run. Try again.',
      '(v) the controller scan THROWS a probe failure as a PLAIN sentence (never swallowed, never raw)',
      threw && threw.message);
    ok(S.shellLogs.some((l) => /warp scan failed \(raw\): wg\.probe exploded \(fixture\)/.test(l)),
      '(v) the RAW probe error text is sent to service.log via shellLogSvc (WS-C capture)',
      JSON.stringify(S.shellLogs));
    await F.paintWarpEndpoints();
    const chip = panel().querySelector('.warp-scan-btn');
    chip.click();
    await sleep(30);
    const errEl = panel().querySelector('.warp-scan-error');
    ok(!!errEl && errEl.textContent === 'The scan could not run. Try again.' &&
      !/wg\.probe exploded/.test(panelText()),
      '(v) the panel error line paints the PLAIN sentence — the raw internal text appears NOWHERE on the panel',
      errEl && errEl.textContent);
    ok(P.errors.some((e) => /The scan could not run/.test(e)) &&
      !P.errors.some((e) => /wg\.probe exploded/.test(e)),
      '(v) the page error is raised with the plain sentence only');

    warp.profile = null;
    S.store.delete('warpProfile');
    let noProfile = null;
    try { await warp.scanWarpEndpoints(); } catch (e) { noProfile = e; }
    ok(!!noProfile && /register first/.test(noProfile.message) &&
      !S.svcCalls.some((c) => c.method === 'wg.probe' && c.params && c.params.privateKey === undefined),
      '(v) with no WARP profile the scan says "register first" honestly instead of probing keyless',
      noProfile && noProfile.message);
    warp.profile = PROFILE;
  }

  /* ================= (vii) W5: an empty page scan keeps stored winners ================= */
  {
    resetS(); P.errors = [];
    warp.profile = PROFILE;
    const seeded = { at: Date.now(), results: WINNERS };
    S.store.set('warpProbeResults', seeded);
    S.probeMode = 'ok'; S.probeResults = [];   // the fresh scan answers nobody
    await F.runWarpEndpointScan();
    await sleep(20);
    const rec = S.store.get('warpProbeResults');
    ok(!!rec && rec.at === seeded.at && Array.isArray(rec.results) && rec.results.length === 2 &&
      rec.results[0].endpoint === WINNERS[0].endpoint && rec.results[1].endpoint === WINNERS[1].endpoint,
      '(vii) W5: an EMPTY page-scan result does NOT overwrite the stored winners record',
      JSON.stringify(rec));
    /* BUILD 2056 (WS-B, B2) SUPERSEDES the 2055 surfacing
     * half of this lock: the kept-results outcome is a
     * completed scan's STATUS — it paints on the status
     * line, the error element stays EMPTY, and nothing is
     * raised as a page error (2055 styled it as an error —
     * diagnosis E4, convicted). The record protection above
     * is unchanged. Full B2 locks: repair2056-warp. */
    const statusEl = panel().querySelector('.warp-scan-status');
    const errEl = panel().querySelector('.warp-scan-error');
    ok(!!statusEl && /The scan finished — no endpoint answered on this network/.test(statusEl.textContent) &&
      /previous results were kept/.test(statusEl.textContent),
      '(vii) W5: the page says the previous results were kept — as a STATUS line',
      statusEl && statusEl.textContent);
    ok(!!errEl && errEl.textContent === '' && !P.errors.some((e) => /no endpoint answered/.test(e)),
      '(vii) W5: the kept-results outcome is NOT an error (error element empty, no page error raised)',
      JSON.stringify(P.errors));
    /* and a NON-empty fresh result still persists as today */
    S.probeResults = [{ endpoint: '188.114.99.9:2408', handshakeMs: 12 }];
    await F.runWarpEndpointScan();
    await sleep(20);
    const rec2 = S.store.get('warpProbeResults');
    ok(!!rec2 && Array.isArray(rec2.results) && rec2.results.length === 1 &&
      rec2.results[0].endpoint === '188.114.99.9:2408',
      '(vii) W5: a non-empty fresh scan still persists, replacing the old record',
      JSON.stringify(rec2));
  }

  /* ================= source locks ================= */
  {
    ok(/act: 'warpScan'/.test(appSrc) && /act === 'warpScan'/.test(appSrc),
      'src: the engine-section Scan endpoints row is declared and wired (act warpScan)');
    const paintStart = appSrc.indexOf("eng === 'warp'");
    ok(paintStart >= 0 && /paintWarpEndpoints\(\)\.catch/.test(appSrc.slice(paintStart, paintStart + 1600)),
      'src: paintEnginePage\'s warp branch paints the endpoints panel on every page paint');
    ok(/scanWarpEndpoints\(opts\)/.test(ctlSrc) && /warpProbeResults/.test(ctlSrc),
      'src: the controller scan exists and persists through warpProbeResults');
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('harness error: ' + ((e && e.stack) || e)); process.exit(1); });
