'use strict';
/* BUILD 2056 (WS-B) — the WARP endpoint-scan fix locks.
 *
 * The owner's 2055 PC verdict: the scan surfaces a raw
 * ERROR. The diagnosis (2055-warp-scan-diagnosis.md)
 * convicted the surfacing, not the probe: the panel painted
 * internal e.message verbatim (E1–E7) and styled a
 * COMPLETED zero-result scan as an error (E4); the session
 * guard diverged from Android's wg_scan_page (Windows
 * refused only while the WARP face's own tunnel was up — a
 * live V2Ray TUN session was up during his test, so the
 * probes likely egressed through the tunnel); there was no
 * progress and no cancel over a ~13.5 s worst-case sweep;
 * and probeOne awaited dns.lookup before arming its timer
 * (E8, the one hang edge).
 *
 * The locks, per the build2056-progress WS-B contracts:
 *   (i)   B5(i): a loopback SPEC-RESPONDER sweep through
 *         the REAL panel path — the panel's own scan chip
 *         click → controllers' scanWarpEndpoints → svc
 *         wg.probe → the REAL host WgManager → the REAL
 *         wg-probe scanner (its documented timeoutMs test
 *         seam bounds the silent candidates) → winners
 *         paint on the panel with their handshake ms.
 *   (ii)  B1/B5(ii): a running 'tun-xray' proc (host truth
 *         via proc.states) refuses the scan with the plain
 *         reason NAMING the V2Ray session, and ZERO wg.probe
 *         calls are issued; the WARP face's own tunnel folds
 *         into the same guard as the WARP class.
 *   (iii) B2/B5(iii): a completed ZERO-verified scan is a
 *         STATUS line ("The scan finished — no endpoint
 *         answered on this network."), the error element
 *         stays empty and no page error is raised; with
 *         stored winners it is the same status + the kept
 *         note, record untouched. A bad-key host error maps
 *         to the plain keys sentence; an unknown host error
 *         maps to the generic plain sentence with the raw
 *         text in service.log — never on the panel.
 *   (iv)  B3/B5(iv): host wg.probeProgress events advance
 *         the panel's done/total line; the Cancel control
 *         issues wg.probeCancel and the scan settles
 *         promptly as a cancelled STATUS (no error, no
 *         record overwrite). Host level: WgManager wires
 *         onProgress to its emit seam and probeCancel
 *         closes the in-flight sockets of the REAL scanner.
 *   (v)   B4: probeOne settles within its budget even when
 *         DNS resolution never returns.
 *   (vi)  H1 (round 2): the B1 guard FAILS CLOSED — a
 *         rejected proc.states read refuses the scan with
 *         the plain could-not-check sentence, zero probes.
 *   (vii) M1 (round 2): probe state is PER-CALL — page scan
 *         and connect-path probe interleave without
 *         cross-talk; probeCancel cancels only the scan;
 *         cancelled rides each call's own result.
 *   (viii) L1 (round 2): a wait-carrying (<wt>) probe keeps
 *         its FULL response window — DNS carries its own
 *         deadline, the response timer arms after the
 *         pre-packets (the (v) B4 lock stays green above).
 *
 * Run: node electron/tools/repair2056-warp-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const dgram = require('dgram');
const crypto = require('crypto');

const toolsDir = __dirname;
const electronDir = path.join(toolsDir, '..');
const rendererDir = path.join(electronDir, 'renderer');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');

let cand = null;
try { cand = require(path.join(electronDir, 'wg-scan-candidates.cjs')); } catch { cand = null; }
const wgProbe = require(path.join(electronDir, 'host', 'wg-probe.js'));
const { WgManager } = require(path.join(electronDir, 'host', 'wg-manager.js'));
const { createSvcRouter } = require(path.join(electronDir, 'host', 'integration.js'));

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

/* ================= the independent spec responder =================
 * Written directly from the WireGuard protocol construction
 * (Noise IKpsk2), sharing NOTHING with wg-probe's builder
 * except its RFC-vector-pinned Blake2s primitive — the
 * harness2053-warp-probe-leg stage-0 oracle, reused so this
 * suite's loopback proof is the same independent proof. */
const SPEC_CONSTRUCTION = Buffer.from('Noise_IKpsk2_25519_ChaChaPoly_BLAKE2s', 'utf8');
const SPEC_WG_ID = Buffer.from('WireGuard v1 zx2c4 Jason@zx2c4.com', 'utf8');
const specH = (d) => wgProbe.blake2s256(d);
function specHmac(key, data) {
  let k = Buffer.from(key);
  if (k.length > 64) k = specH(k);
  const inner = Buffer.alloc(64, 0x36), outer = Buffer.alloc(64, 0x5C);
  for (let i = 0; i < k.length; i++) { inner[i] ^= k[i]; outer[i] ^= k[i]; }
  return specH(Buffer.concat([outer, specH(Buffer.concat([inner, Buffer.from(data)]))]));
}
function specKdf(chainKey, input, n) {
  const t0 = specHmac(chainKey, input);
  const parts = [specHmac(t0, Buffer.from([1]))];
  if (n >= 2) parts.push(specHmac(t0, Buffer.concat([parts[0], Buffer.from([2])])));
  if (n >= 3) parts.push(specHmac(t0, Buffer.concat([parts[1], Buffer.from([3])])));
  return Buffer.concat(parts);
}
const SPEC_PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPEC_SPKI = Buffer.from('302a300506032b656e032100', 'hex');
function specDH(priv, pub) {
  return crypto.diffieHellman({
    privateKey: crypto.createPrivateKey({ key: Buffer.concat([SPEC_PKCS8, Buffer.from(priv)]), format: 'der', type: 'pkcs8' }),
    publicKey: crypto.createPublicKey({ key: Buffer.concat([SPEC_SPKI, Buffer.from(pub)]), format: 'der', type: 'spki' }),
  });
}
function specPub(priv) {
  const jwk = crypto.createPublicKey(
    crypto.createPrivateKey({ key: Buffer.concat([SPEC_PKCS8, Buffer.from(priv)]), format: 'der', type: 'pkcs8' })
  ).export({ format: 'jwk' });
  return Buffer.from(jwk.x, 'base64url');
}
function specSeal(key, plaintext, aad) {
  const c = crypto.createCipheriv('chacha20-poly1305', Buffer.from(key), Buffer.alloc(12), { authTagLength: 16 });
  c.setAAD(Buffer.from(aad));
  return Buffer.concat([c.update(Buffer.from(plaintext)), c.final(), c.getAuthTag()]);
}
function specOpen(key, ciphertext, aad) {
  const buf = Buffer.from(ciphertext);
  if (buf.length < 16) return null;
  try {
    const d = crypto.createDecipheriv('chacha20-poly1305', Buffer.from(key), Buffer.alloc(12), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(buf.subarray(buf.length - 16));
    return Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]);
  } catch { return null; }
}
function buildResponse(packet, respPriv) {
  const psk = Buffer.alloc(32);
  const respPub = specPub(respPriv);
  let chain = specH(SPEC_CONSTRUCTION);
  let hash = specH(Buffer.concat([chain, SPEC_WG_ID]));
  hash = specH(Buffer.concat([hash, respPub]));
  const ephPub = packet.subarray(8, 40);
  hash = specH(Buffer.concat([hash, ephPub]));
  chain = specKdf(chain, ephPub, 1);
  let kdf = specKdf(chain, specDH(respPriv, ephPub), 2);
  chain = kdf.subarray(0, 32);
  const initiatorPub = specOpen(kdf.subarray(32, 64), packet.subarray(40, 88), hash);
  if (!initiatorPub) return null;
  hash = specH(Buffer.concat([hash, packet.subarray(40, 88)]));
  kdf = specKdf(chain, specDH(respPriv, initiatorPub), 2);
  chain = kdf.subarray(0, 32);
  const kdf3 = specKdf(chain, psk, 3);
  chain = kdf3.subarray(0, 32);
  hash = specH(Buffer.concat([hash, kdf3.subarray(32, 64)]));
  const tsOpened = specOpen(kdf3.subarray(64, 96), packet.subarray(88, 116), hash);
  if (!tsOpened || tsOpened.length !== 12) return null;
  hash = specH(Buffer.concat([hash, packet.subarray(88, 116)]));
  const respEphPriv = Buffer.from(Array.from({ length: 32 }, (_, i) => 77 + i));
  const respEphPub = specPub(respEphPriv);
  const receiverIndex = 424242;
  const senderIndex = packet.readUInt32LE(4);
  hash = specH(Buffer.concat([hash, respEphPub]));
  chain = specKdf(chain, respEphPub, 1);
  chain = specKdf(chain, specDH(respEphPriv, ephPub), 1);
  chain = specKdf(chain, specDH(respEphPriv, initiatorPub), 1);
  const rkdf3 = specKdf(chain, psk, 3);
  hash = specH(Buffer.concat([hash, rkdf3.subarray(32, 64)]));
  const encEmpty = specSeal(rkdf3.subarray(64, 96), Buffer.alloc(0), hash);
  const response = Buffer.alloc(92);
  response.writeUInt32LE(2, 0);
  response.writeUInt32LE(receiverIndex, 4);
  response.writeUInt32LE(senderIndex, 8);
  respEphPub.copy(response, 12);
  encEmpty.copy(response, 44);
  const mac1 = wgProbe.blake2s(response.subarray(0, 60), {
    key: specH(Buffer.concat([Buffer.from('mac1----', 'utf8'), initiatorPub])), outLen: 16,
  });
  mac1.copy(response, 60);
  return response;
}
async function startResponder(respPriv, createSocket) {
  const server = (createSocket || dgram.createSocket)('udp4');
  server.on('message', (msg, rinfo) => {
    if (msg.length !== 148 || msg.readUInt32LE(0) !== 1) return;
    const resp = buildResponse(msg, respPriv);
    if (resp) server.send(resp, rinfo.port, rinfo.address);
  });
  await new Promise((res, rej) => { server.once('error', rej); server.bind(0, '127.0.0.1', res); });
  return server;
}

/* ================= transport preflight =================
 * NAMED LIMITATION L-2056-WARP-UDP-SANDBOX: this sandbox
 * forbids UDP entirely (send EPERM, loopback included —
 * verified for both Node and Python), so a real-socket
 * loopback sweep cannot run HERE. The suite preflights real
 * UDP with one real probeOne against the real responder:
 * where UDP works (the CI runner class — the 2053 leg's
 * stage 0 proves it there) the sweep below runs over real
 * sockets untouched. Where it cannot, ONLY the kernel
 * transport is substituted — an in-process dgram bus with
 * the same API surface probeOne and the responder use —
 * while every Ember layer above it (probe crypto and
 * verification, the independent responder, WgManager,
 * controllers, the panel) remains the shipped code. The
 * substitution is printed in the run output, never silent. */
const realCreateSocket = dgram.createSocket.bind(dgram);
const busSockets = new Map();
let busNextPort = 49152;
class BusSocket extends require('events').EventEmitter {
  constructor() { super(); this._port = 0; this._addr = '127.0.0.1'; this._closed = false; }
  bind(port, addr, cb) {
    if (typeof addr === 'function') { cb = addr; addr = null; }
    this._port = port || (busNextPort++);
    if (addr) this._addr = addr;
    busSockets.set(this._port, this);
    if (cb) process.nextTick(cb);
  }
  address() { return { address: this._addr, port: this._port, family: 'IPv4' }; }
  send(buf, port, addr, cb) {
    if (this._closed) { if (cb) process.nextTick(() => cb(new Error('socket closed (bus)'))); return; }
    if (!this._port) this.bind(0);
    const target = busSockets.get(port);
    const msg = Buffer.from(buf);
    const rinfo = { address: this._addr, port: this._port, family: 'IPv4', size: msg.length };
    if (cb) process.nextTick(() => cb(null));
    if (target && !target._closed) process.nextTick(() => target.emit('message', msg, rinfo));
  }
  close() {
    if (this._closed) return;
    this._closed = true;
    if (busSockets.get(this._port) === this) busSockets.delete(this._port);
    process.nextTick(() => this.emit('close'));
  }
}
let transportMode = 'real';
async function preflightTransport(respPriv) {
  const server = await startResponder(respPriv, realCreateSocket);
  const endpoint = '127.0.0.1:' + server.address().port;
  const priv = crypto.randomBytes(32);
  const prof = {
    privateKey: priv.toString('base64'),
    peerPublicKey: wgProbe.x25519Public(respPriv).toString('base64'), junk: null,
  };
  let r = null;
  try { r = await wgProbe.probeOne(prof, endpoint, { timeoutMs: 900 }); } catch { r = null; }
  try { server.close(); } catch {}
  if (r) return 'real';
  /* Real UDP cannot carry the sweep here: substitute ONLY
   * the dgram transport (wg-probe and the responder both
   * look createSocket up on the shared module object). */
  dgram.createSocket = () => new BusSocket();
  return 'bus';
}

/* ================= stub bridge =================
 * svc('wg.probe') delegates to a REAL WgManager (real
 * wg-probe scanner) in mode 'real', or to scripted shapes in
 * the other modes. The manager's emit seam feeds the SAME
 * event callback wireServiceEvents registered — the shipped
 * host→renderer event stream shape ({v, event, data}). */
const S = {
  svcCalls: [], shellLogs: [], store: new Map(),
  probeMode: 'real', probeResults: [], probeError: null,
  procStates: [], procStatesError: null, probeImpl: null,
  eventCb: null, probeGateResolve: null,
  manager: null, emitted: [],
};
function makeManager() {
  return new WgManager({
    log: { log: () => {} },
    emit: (ev) => { S.emitted.push(ev); if (S.eventCb) S.eventCb(ev); },
    /* The REAL scanner, with only its per-probe budget
     * bounded through wg-probe's own documented test seam so
     * the 208 silent sampled candidates settle in ~120 ms
     * instead of 1500 ms. Crypto, sockets and verification
     * are the shipped code. */
    probe: (params, candidates, opts) =>
      wgProbe.scanEndpoints(params, candidates, Object.assign({}, opts, { timeoutMs: 120 })),
  });
}
async function svcStub(method, params) {
  S.svcCalls.push({ method, params });
  if (method === 'shell.log') { S.shellLogs.push(String(params && params.line)); return { ok: true }; }
  if (method === 'proc.states') { if (S.procStatesError) throw S.procStatesError; return S.procStates; }
  if (method === 'wg.probeCancel') {
    /* The manager holds the flag in 'real' mode; in scripted
     * modes the gate resolves cancelled, as the host would. */
    if (S.probeMode === 'real' && S.manager) return S.manager.probeCancel();
    if (S.probeGateResolve) { const r = S.probeGateResolve; S.probeGateResolve = null; r({ results: [], cancelled: true }); }
    return { cancelled: true };
  }
  if (method === 'wg.probe') {
    if (typeof S.probeImpl === 'function') return S.probeImpl(params);
    if (S.probeMode === 'real') return S.manager.probe(params);
    if (S.probeMode === 'fail') throw S.probeError || new Error('wg.probe exploded (fixture)');
    if (S.probeMode === 'gate') return new Promise((res) => { S.probeGateResolve = res; });
    return { results: S.probeResults };
  }
  if (method === 'warp.register') return { identitySource: 'verified' };
  if (method === 'warp.profile') return S.profile;
  return { ok: true };
}
function resetS() {
  S.svcCalls = []; S.shellLogs = []; S.store = new Map();
  S.probeMode = 'real'; S.probeResults = []; S.probeError = null;
  S.procStates = []; S.procStatesError = null; S.probeImpl = null;
  S.probeGateResolve = null; S.emitted = [];
  S.manager = makeManager();
}
const PROFILE = {
  privateKey: 'YAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=',
  peerPublicKey: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
  endpoint: 'engage.cloudflareclient.com:2408', addressV4: '172.16.0.2',
  awgJc: 5, awgJmin: 40, awgJmax: 70, deviceId: 'c522135f00000000',
};
S.profile = PROFILE;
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
    onEvent: (cb) => { S.eventCb = cb; },
  },
};
eval(ctlSrc);
const EC = global.window.EmberControllers;
const CTRLS = EC && EC.controllers;
EC.wireServiceEvents();

/* ================= minimal fake DOM (the 2055 idiom) ================= */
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
let warpScanStatusText = '';
let warpScanProgress = null;
const store = { warpProfile: null, profiles: [] };
const showSvcError = (e) => { P.errors.push(String((e && e.message) || e)); };
const showSvcNote = (t) => { P.notes.push(String(t)); };
const paintEnginePage = () => F.paintWarpEndpoints();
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
    extractFn(appSrc, 'async function cancelWarpEndpointScan'),
    extractFn(appSrc, 'async function paintWarpEndpoints'),
    extractFn(appSrc, 'function disableWithReason'),
    extractFn(appSrc, 'function wireChipbtns'),
    extractFn(appSrc, 'function wireKrows'),
  ].join('\n');
  eval(src + '\n;F = { warpEndpointCycleList, refreshWarpDisplay, setWarpEndpointPref, runWarpEndpointScan, cancelWarpEndpointScan, paintWarpEndpoints, wireChipbtns, wireKrows };');
} catch (e) { ok(false, 'harness: app.js warp functions extract + eval', String((e && e.message) || e)); }
ok(!!F, 'harness: the real WARP page painters loaded');

const panel = () => document.getElementById('warp-endpoints');
const panelText = () => (panel() ? panel().textContent : '');
const statusEl = () => panel() && panel().querySelector('.warp-scan-status');
const errEl = () => panel() && panel().querySelector('.warp-scan-error');

(async () => {
  ok(!!CTRLS && !!CTRLS.warp, 'harness: controllers load with the warp face');
  if (!CTRLS || !CTRLS.warp || !F) { console.log('---'); console.log(count + ' checks, ' + fails + ' failures'); process.exit(1); }
  const warp = CTRLS.warp;

  /* ================= (i) loopback sweep through the REAL panel path ================= */
  {
    resetS(); P.errors = [];
    const respPriv = Buffer.from(Array.from({ length: 32 }, (_, i) => 200 + i));
    transportMode = await preflightTransport(respPriv);
    console.log('  transport: ' + (transportMode === 'real'
      ? 'real UDP loopback'
      : 'IN-PROCESS dgram bus — NAMED LIMITATION L-2056-WARP-UDP-SANDBOX: real UDP is EPERM-blocked in this sandbox; only the kernel transport is substituted, every Ember layer is the shipped code'));
    ok(transportMode === 'real' || transportMode === 'bus',
      '(i) transport preflight resolved (' + transportMode + ')');
    const respPub = wgProbe.x25519Public(respPriv);
    const server = await startResponder(respPriv);
    const endpoint = '127.0.0.1:' + server.address().port;
    const priv = crypto.randomBytes(32);
    const prof = {
      privateKey: priv.toString('base64'), peerPublicKey: respPub.toString('base64'),
      endpoint, addressV4: '172.16.0.2', deviceId: 'c522135f00000000',
    };
    S.profile = prof; warp.profile = prof; store.warpProfile = prof;
    try {
      await F.paintWarpEndpoints();
      const chip = panel().querySelector('.warp-scan-btn');
      ok(!!chip && typeof chip.onclick === 'function', '(i) the painted Scan chip is wired');
      chip.click();   // the panel's OWN scan call chain
      const deadline = Date.now() + 30000;
      while (warpScanning && Date.now() < deadline) await sleep(50);
      ok(!warpScanning, '(i) the panel-path scan settled');
      const probeCall = S.svcCalls.find((c) => c.method === 'wg.probe');
      ok(!!probeCall && probeCall.params.candidates.length === 209 &&
        probeCall.params.candidates[0] === endpoint,
        '(i) the panel scan issued wg.probe with the full 209-candidate pool, profile endpoint first',
        probeCall ? 'candidates=' + (probeCall.params.candidates || []).length : 'no wg.probe call');
      const rec = S.store.get('warpProbeResults');
      ok(!!rec && Array.isArray(rec.results) && rec.results.length === 1 &&
        rec.results[0].endpoint === endpoint && typeof rec.results[0].handshakeMs === 'number',
        '(i) the REAL probe verified the loopback responder and the winner persisted to warpProbeResults',
        JSON.stringify(rec && rec.results));
      const text = panelText();
      ok(text.includes(endpoint) && /handshake \d+ ms · verified by scan/.test(text) &&
        /1 verified endpoint/.test(text),
        '(i) the winner paints on the panel with its handshake ms',
        text.slice(0, 300));
      ok(!!errEl() && errEl().textContent === '' && P.errors.length === 0,
        '(i) a winning scan paints NO error');
      ok(S.emitted.some((ev) => ev.event === 'wg.probeProgress' && ev.data && ev.data.total === 209),
        '(i) host wg.probeProgress events rode the event stream during the real sweep');
    } finally { try { server.close(); } catch {} }
  }

  /* ================= (ii) TUN-up refusal (B1) ================= */
  {
    resetS(); P.errors = [];
    warp.profile = PROFILE; store.warpProfile = PROFILE; S.profile = PROFILE;
    S.procStates = [
      { name: 'xray', running: true, pid: 11 },
      { name: 'tun-xray', running: true, pid: 12 },
    ];
    let threw = null;
    try { await warp.scanWarpEndpoints(); } catch (e) { threw = e; }
    ok(!!threw && threw.message ===
      'Disconnect the V2Ray session before scanning — scan probes must travel directly, not through a tunnel.',
      '(ii) a running tun-xray proc refuses the scan, NAMING the V2Ray session in plain language',
      threw && threw.message);
    ok(!S.svcCalls.some((c) => c.method === 'wg.probe'),
      '(ii) the refusal issues ZERO wg.probe calls');
    await F.paintWarpEndpoints();
    panel().querySelector('.warp-scan-btn').click();
    await sleep(30);
    ok(!!errEl() && /Disconnect the V2Ray session before scanning/.test(errEl().textContent) &&
      !S.svcCalls.some((c) => c.method === 'wg.probe'),
      '(ii) through the panel the refusal paints the plain reason and still probes nothing',
      errEl() && errEl().textContent);
    /* the WARP face's own tunnel folds into the same guard */
    S.procStates = [];
    warp.wg.running = true;
    let ownThrew = null;
    try { await warp.scanWarpEndpoints(); } catch (e) { ownThrew = e; }
    warp.wg.running = false;
    ok(!!ownThrew && ownThrew.message ===
      'Disconnect the WARP session before scanning — scan probes must travel directly, not through a tunnel.',
      '(ii) the WARP own-tunnel refusal folds into the same guard (WARP class)',
      ownThrew && ownThrew.message);
  }

  /* ================= (iii) zero is not an error (B2) ================= */
  {
    resetS(); P.errors = [];
    warp.profile = PROFILE; S.profile = PROFILE;
    S.probeMode = 'ok'; S.probeResults = [];   // the network answers nobody
    const outcome = await warp.scanWarpEndpoints();
    ok(!!outcome && outcome.cancelled === false &&
      outcome.status === 'The scan finished — no endpoint answered on this network.',
      '(iii) a completed zero-verified scan RESOLVES a STATUS outcome (it does not throw)',
      JSON.stringify(outcome));
    await F.runWarpEndpointScan();
    await sleep(20);
    ok(!!statusEl() && statusEl().textContent === 'The scan finished — no endpoint answered on this network.',
      '(iii) the zero outcome paints on the STATUS line, verbatim',
      statusEl() && statusEl().textContent);
    ok(!!errEl() && errEl().textContent === '' && P.errors.length === 0,
      '(iii) the zero outcome leaves the error element EMPTY and raises no page error');
    /* with stored winners: same status + kept note, record untouched */
    const WINNERS = [{ endpoint: '188.114.97.3:2408', handshakeMs: 31 }];
    const seeded = { at: Date.now() - 60000, results: WINNERS };
    S.store.set('warpProbeResults', seeded);
    P.errors = [];
    await F.runWarpEndpointScan();
    await sleep(20);
    const rec = S.store.get('warpProbeResults');
    ok(!!rec && rec.at === seeded.at && rec.results.length === 1 &&
      rec.results[0].endpoint === WINNERS[0].endpoint,
      '(iii) the W5 keep-previous case leaves the stored record untouched',
      JSON.stringify(rec));
    ok(!!statusEl() && /The scan finished — no endpoint answered on this network\./.test(statusEl().textContent) &&
      /previous results were kept \(1 verified endpoint from the last scan\)/.test(statusEl().textContent) &&
      !!errEl() && errEl().textContent === '' && P.errors.length === 0,
      '(iii) the keep-previous outcome is the same STATUS + the kept note — never an error',
      statusEl() && statusEl().textContent);
    /* catalogue mapping: bad keys → the plain keys sentence */
    S.probeMode = 'fail';
    S.probeError = new Error("Error invoking remote method 'svc:call': Error: not a WireGuard key (privateKey): a WireGuard key is 32 bytes, base64");
    let keyThrew = null;
    try { await warp.scanWarpEndpoints(); } catch (e) { keyThrew = e; }
    ok(!!keyThrew && /keys are not valid WireGuard keys/.test(keyThrew.message) &&
      !/not a WireGuard key \(/.test(keyThrew.message),
      '(iii) a bad-key host error maps to the plain keys sentence (no raw catalogue text)',
      keyThrew && keyThrew.message);
    /* catalogue mapping: unknown → generic plain + raw to service.log */
    S.probeError = new Error("Error invoking remote method 'svc:call': Error: wg.probe candidate list too large (999 > 512)");
    let unkThrew = null;
    try { await warp.scanWarpEndpoints(); } catch (e) { unkThrew = e; }
    ok(!!unkThrew && unkThrew.message === 'The scan could not run. Try again.' &&
      S.shellLogs.some((l) => /warp scan failed \(raw\): .*candidate list too large/.test(l)),
      '(iii) an unknown host error maps to the generic plain sentence; the raw text went to service.log',
      unkThrew && unkThrew.message);
    /* the mapper itself: idempotent over its own outputs */
    ok(EC.warpScanPlainError(new Error('The scan could not run. Try again.')) === 'The scan could not run. Try again.' &&
      EC.warpScanPlainError(new Error('Disconnect the V2Ray session before scanning — x')) ===
        'Disconnect the V2Ray session before scanning — x' &&
      EC.warpScanPlainError(new Error('an endpoint scan is already running')) ===
        'A scan is already running — wait for it to finish.',
      '(iii) warpScanPlainError is idempotent over plain outputs and maps the already-running class');
  }

  /* ================= (iv) progress + cancel (B3) ================= */
  {
    resetS(); P.errors = [];
    warp.profile = PROFILE; S.profile = PROFILE;
    S.probeMode = 'gate';
    await F.paintWarpEndpoints();
    panel().querySelector('.warp-scan-btn').click();
    await sleep(30);
    ok(warpScanning === true && !!panel().querySelector('.warp-scan-cancel'),
      '(iv) while scanning, the panel paints the Cancel control');
    /* host progress events advance the panel's done/total */
    S.eventCb({ v: 1, event: 'wg.probeProgress', data: { done: 5, total: 209 } });
    await sleep(30);
    ok(/probed 5 of 209 endpoints/.test(statusEl() ? statusEl().textContent : ''),
      '(iv) a wg.probeProgress event advances the panel progress line (done/total)',
      statusEl() && statusEl().textContent);
    S.eventCb({ v: 1, event: 'wg.probeProgress', data: { done: 120, total: 209 } });
    await sleep(30);
    ok(/probed 120 of 209 endpoints/.test(statusEl() ? statusEl().textContent : ''),
      '(iv) progress keeps advancing (120 of 209)',
      statusEl() && statusEl().textContent);
    /* Cancel: the control issues wg.probeCancel; the scan
     * settles promptly as a STATUS. */
    const t0 = Date.now();
    panel().querySelector('.warp-scan-cancel').click();
    const deadline = Date.now() + 5000;
    while (warpScanning && Date.now() < deadline) await sleep(25);
    const elapsed = Date.now() - t0;
    ok(!warpScanning && elapsed < 4000,
      '(iv) cancel settles the scan promptly (' + elapsed + ' ms)');
    ok(S.svcCalls.some((c) => c.method === 'wg.probeCancel'),
      '(iv) the Cancel control issued the wg.probeCancel verb');
    ok(!!statusEl() && statusEl().textContent === 'The scan was cancelled.' &&
      !!errEl() && errEl().textContent === '' && P.errors.length === 0,
      '(iv) the cancelled scan paints a STATUS — no error, no page error raised',
      statusEl() && statusEl().textContent);
    ok(!S.store.get('warpProbeResults'),
      '(iv) the cancelled scan left NO probe record (record exactly as found — no overwrite)');

    /* host level: the REAL manager + REAL scanner — cancel
     * closes in-flight sockets and settles promptly. The
     * target is a bound-but-SILENT socket: the port is open
     * (no ICMP refusal, no EPERM error path), it simply
     * never answers, so without a working cancel the scan
     * would burn the full per-probe budget. */
    const mgr = makeManager();
    const params = {
      privateKey: PROFILE.privateKey, peerPublicKey: PROFILE.peerPublicKey, junk: null,
    };
    const sink = dgram.createSocket('udp4');
    await new Promise((res, rej) => { sink.once('error', rej); sink.bind(0, '127.0.0.1', res); });
    const silent = Array.from({ length: 30 }, () => '127.0.0.1:' + sink.address().port);
    /* long per-probe budget: without a working cancel this
     * scan would take the full 5 s. */
    const slowMgr = new WgManager({
      log: { log: () => {} },
      emit: (ev) => { S.emitted.push(ev); },
      probe: (p, c, o) => wgProbe.scanEndpoints(p, c, Object.assign({}, o, { timeoutMs: 5000 })),
    });
    /* BUILD 2056 (round 2, M1): this manager call models the
     * PAGE scan — it carries pageScan:true, the registration
     * that makes it probeCancel-cancellable and
     * progress-emitting (a connect-path probe carries neither). */
    const scanP = slowMgr.probe(Object.assign({}, params, { candidates: silent, pageScan: true }));
    await sleep(150);
    const cancelRes = slowMgr.probeCancel();
    const settled = await Promise.race([
      scanP.then((r) => ({ r })),
      sleep(3000).then(() => null),
    ]);
    try { sink.close(); } catch {}
    ok(cancelRes.cancelled === true && !!settled && settled.r && settled.r.cancelled === true,
      '(iv) host: probeCancel settles the REAL in-flight scan promptly with {cancelled:true}',
      JSON.stringify(settled && settled.r));
    ok(S.emitted.some((ev) => ev.event === 'wg.probeProgress'),
      '(iv) host: the manager emits wg.probeProgress events on its emit seam');
    const idleCancel = mgr.probeCancel();
    ok(idleCancel && idleCancel.cancelled === false,
      '(iv) host: probeCancel with no scan in flight is a clean {cancelled:false}');
    /* the verb is routed in the integration table */
    const router = createSvcRouter({ managers: { wg: mgr } });
    const routed = await router('wg.probeCancel', {});
    ok(routed && routed.cancelled === false,
      '(iv) integration routes the wg.probeCancel verb to the manager');
  }

  /* ================= (v) B4: the DNS hang edge ================= */
  {
    const prof = { privateKey: PROFILE.privateKey, peerPublicKey: PROFILE.peerPublicKey, junk: null };
    const t0 = Date.now();
    const r = await wgProbe.probeOne(prof, 'never-resolves.example:2408', {
      timeoutMs: 200,
      resolve: () => new Promise(() => {}),   // a lookup that NEVER returns
    });
    const elapsed = Date.now() - t0;
    ok(r === null && elapsed < 1500,
      '(v) probeOne settles within its budget even when dns.lookup never returns (' + elapsed + ' ms)',
      'elapsed=' + elapsed + ' r=' + JSON.stringify(r));
    const r2 = await wgProbe.probeOne(prof, 'gone.example:2408', {
      timeoutMs: 200,
      resolve: async () => { throw new Error('ENOTFOUND (fixture)'); },
    });
    ok(r2 === null, '(v) a failed lookup still settles the probe as a miss');
  }

  /* ============ (vi) H1: the B1 guard FAILS CLOSED (round 2) ============
   * The first shape answered null on a rejected proc.states
   * read — indistinguishable from "no session" — so the scan
   * proceeded, possibly through a live TUN (the owner's 2055
   * failure). Now a failed read REFUSES the scan with the
   * plain could-not-check sentence and ZERO wg.probe calls. */
  {
    resetS(); P.errors = [];
    warp.profile = PROFILE; S.profile = PROFILE;
    S.procStatesError = new Error('host exploded (fixture)');
    let threw = null;
    try { await warp.scanWarpEndpoints(); } catch (e) { threw = e; }
    ok(!!threw && threw.message ===
      'The scan could not check whether a connection is up, so it did not run — try again.',
      '(vi) H1: a rejected proc.states read REFUSES the scan with the plain could-not-check sentence',
      threw && threw.message);
    ok(!S.svcCalls.some((c) => c.method === 'wg.probe'),
      '(vi) H1: the fail-closed refusal issues ZERO wg.probe calls');
    await F.paintWarpEndpoints();
    panel().querySelector('.warp-scan-btn').click();
    await sleep(30);
    ok(!!errEl() && /could not check whether a connection is up/.test(errEl().textContent) &&
      !/host exploded/.test(panelText()) &&
      !S.svcCalls.some((c) => c.method === 'wg.probe'),
      '(vi) H1: through the panel the refusal paints the plain sentence (never the raw error) and still probes nothing',
      errEl() && errEl().textContent);
    S.procStatesError = null;
  }

  /* ============ (vii) M1: per-call probe state (round 2) ============
   * Host level (scripted scanner seam on a REAL WgManager):
   * a page scan and a connect-path probe interleave — the
   * connect probe runs to completion untouched, progress is
   * routed only to the page scan's sink, probeCancel cancels
   * ONLY the scan, and each call's cancelled outcome rides
   * its own result. Renderer level: a completed scan is
   * never re-labelled cancelled by a concurrent probe's
   * completion, and vice versa. */
  {
    const gates = [];
    const mgr = new WgManager({
      log: { log: () => {} },
      emit: (ev) => { S.emitted.push(ev); },
      probe: (params, candidates, opts) => new Promise((res) => gates.push({ params, opts, res })),
    });
    const base = { privateKey: PROFILE.privateKey, peerPublicKey: PROFILE.peerPublicKey, candidates: ['127.0.0.1:2408'] };
    const scanP = mgr.probe(Object.assign({}, base, { pageScan: true }));
    await sleep(10);
    const connP = mgr.probe(Object.assign({}, base));
    await sleep(10);
    ok(gates.length === 2 && typeof gates[0].opts.onProgress === 'function' &&
      gates[1].opts.onProgress === undefined,
      '(vii) M1 host: progress is routed ONLY to the page scan\u2019s sink (the connect probe gets no onProgress)');
    ok(gates[0].opts.cancelCtx !== gates[1].opts.cancelCtx,
      '(vii) M1 host: each probe() call carries its OWN cancel context');
    gates[0].opts.onProgress(3, 9);
    ok(S.emitted.some((ev) => ev.event === 'wg.probeProgress' && ev.data.done === 3 && ev.data.total === 9),
      '(vii) M1 host: the page scan\u2019s progress reaches the emit sink');
    /* (i) the connect-path probe runs to completion while the
     * page scan is in flight — the scan is unaffected. */
    gates[1].res([{ endpoint: '127.0.0.1:2408', handshakeMs: 7 }]);
    const connOut = await connP;
    ok(!!connOut && !connOut.cancelled && connOut.results.length === 1 &&
      gates[0].opts.cancelCtx.cancelled === false,
      '(vii) M1 host (i): a connect-path probe completes during a page scan — the scan is NOT cancelled, its context intact');
    /* (ii) panel cancel during the interleave cancels ONLY the scan. */
    const cancelRes = mgr.probeCancel();
    ok(cancelRes.cancelled === true && gates[0].opts.cancelCtx.cancelled === true &&
      gates[1].opts.cancelCtx.cancelled === false,
      '(vii) M1 host (ii): probeCancel cancels ONLY the page scan\u2019s context');
    gates[0].res([{ endpoint: '127.0.0.1:2408', handshakeMs: 9 }]);
    const scanOut = await scanP;
    ok(!!scanOut && scanOut.cancelled === true && scanOut.results.length === 1,
      '(vii) M1 host: the cancelled outcome rides the scan\u2019s OWN result');
    /* a later connect probe is not cancellable by the verb at all */
    const conn2P = mgr.probe(Object.assign({}, base));
    await sleep(10);
    ok(mgr.probeCancel().cancelled === false && gates[2].opts.cancelCtx.cancelled === false,
      '(vii) M1 host: with no page scan in flight probeCancel is {cancelled:false} and a connect probe is untouched');
    gates[2].res([]);
    await conn2P;

    /* renderer level (iii): cross-talk through the shared
     * _lastProbeCancelled flag is gone. */
    resetS(); P.errors = [];
    warp.profile = PROFILE; S.profile = PROFILE;
    const WIN = [{ endpoint: '188.114.97.3:2408', handshakeMs: 31 }];
    S.probeImpl = async (params) => (params.pageScan ? { results: WIN } : { results: [], cancelled: true });
    const scanDone = await warp.scanWarpEndpoints();
    ok(scanDone.cancelled === false && scanDone.results.length === 1,
      '(vii) M1 renderer (iii): a completed scan stands as completed');
    const connResults = await warp._runWarpProbe(PROFILE);   // completes CANCELLED, concurrently in spirit
    ok(Array.isArray(connResults) && connResults.length === 0,
      '(vii) M1 renderer (iii): the connect-path probe unwraps its own (cancelled) result');
    const scanAgain = await warp.scanWarpEndpoints();
    ok(scanAgain.cancelled === false && scanAgain.results.length === 1,
      '(vii) M1 renderer (iii): the connect probe\u2019s cancelled completion does NOT re-label a later scan cancelled');
    /* vice versa: the scan's own cancelled verdict survives a
     * connect probe completing clean meanwhile. */
    let releaseScan = null;
    S.probeImpl = (params) => (params.pageScan
      ? new Promise((res) => { releaseScan = res; })
      : Promise.resolve({ results: WIN }));
    const scanFlight = warp.scanWarpEndpoints();
    await sleep(20);
    const connClean = await warp._runWarpProbe(PROFILE);
    ok(Array.isArray(connClean) && connClean.length === 1,
      '(vii) M1 renderer (iii): the connect probe completes clean while the scan is in flight');
    releaseScan({ results: [], cancelled: true });
    const scanVerdict = await scanFlight;
    ok(scanVerdict.cancelled === true,
      '(vii) M1 renderer (iii): the scan keeps its OWN cancelled verdict — the connect probe\u2019s clean completion does not clear it');
    S.probeImpl = null;
  }

  /* ============ (viii) L1: a wait-carrying probe keeps its full response window (round 2) ============
   * The B4 first shape ran ONE timer over DNS + the AWG
   * pre-packet waits + the response wait, shrinking the
   * response window for wait-carrying profiles. Here the
   * profile carries a <wt 900> pre-packet wait and the spec
   * responder delays its (verified) answer 400 ms past the
   * initiation: with a 1000 ms budget the single-timer shape
   * settles null at 1000 ms — before the answer lands at
   * ~1300 ms — while the split-budget shape (DNS deadline at
   * entry; response timer armed after the pre-packets) earns
   * the winner. */
  {
    const respPriv = Buffer.from(Array.from({ length: 32 }, (_, i) => 90 + i));
    const server = dgram.createSocket('udp4');
    server.on('message', (msg, rinfo) => {
      if (msg.length !== 148 || msg.readUInt32LE(0) !== 1) return;
      const resp = buildResponse(msg, respPriv);
      if (resp) setTimeout(() => { try { server.send(resp, rinfo.port, rinfo.address); } catch {} }, 400);
    });
    await new Promise((res, rej) => { server.once('error', rej); server.bind(0, '127.0.0.1', res); });
    try {
      const endpoint = '127.0.0.1:' + server.address().port;
      const priv = crypto.randomBytes(32);
      const prof = {
        privateKey: priv.toString('base64'),
        peerPublicKey: wgProbe.x25519Public(respPriv).toString('base64'),
        junk: null, signaturePackets: ['<wt 900>'],
      };
      const t0 = Date.now();
      const r = await wgProbe.probeOne(prof, endpoint, { timeoutMs: 1000 });
      const elapsed = Date.now() - t0;
      ok(!!r && r.endpoint === endpoint && r.handshakeMs >= 300,
        '(viii) L1: a <wt 900> wait-carrying probe still earns the verified response inside its FULL response window (answer at ~1300 ms of a 1000 ms budget)',
        'r=' + JSON.stringify(r) + ' elapsed=' + elapsed);
      ok(elapsed >= 1200 && elapsed < 2500,
        '(viii) L1: the probe consumed the wait + the delayed answer, bounded by the post-wait response timer (' + elapsed + ' ms)',
        'elapsed=' + elapsed);
    } finally { try { server.close(); } catch {} }
  }

  /* ================= source locks ================= */
  {
    ok(/case 'wg\.probeCancel': return m\.wg\.probeCancel\(p\)/.test(
      fs.readFileSync(path.join(electronDir, 'host', 'integration.js'), 'utf8')),
      'src: integration routes wg.probeCancel');
    ok(/new WgManager\(\{ corePaths, log: hostLog, emit: emitSvcEvent/.test(
      fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8')),
      'src: main.js wires the WgManager emit seam to emitSvcEvent');
    ok(/proc\.states/.test(ctlSrc) && /warpScanPlainError/.test(ctlSrc),
      'src: the B1 guard reads proc.states host truth; the B2 mapper exists in controllers');
  }

  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('harness error: ' + ((e && e.stack) || e)); process.exit(1); });
