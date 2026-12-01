'use strict';
/* BUILD 2053 (WARP) — the repair locks for W1 + W2.
 *
 *   W1  the real handshake-probe scan: electron/host/
 *       wg-probe.js (pure CJS port of src2's wg_probe.dart —
 *       Blake2s in pure JS, X25519 + ChaCha20-Poly1305 via
 *       Node crypto, AWG junk pre-packets, cryptographic
 *       response verification), the shared candidate module
 *       electron/wg-scan-candidates.cjs (208 by construction,
 *       profile-first, KNOWN_ENDPOINTS incl.
 *       162.159.198.1:443), the host wg.probe verb
 *       (wg-manager + integration dispatch), the connect-time
 *       probe + persisted warpProbeResults + probe-earned
 *       dial order in WarpProfileEngine, and the WARP page
 *       picker drawing from the shared module instead of the
 *       stale trio.
 *   W2  proof-wins cancel rule: a proof that PASSES wins —
 *       a cancel arriving during a candidate's proof does
 *       not discard the connect; a cancel applies only if
 *       it arrived before that candidate's proof started or
 *       the proof fails. Driven behaviourally below with a
 *       stubbed svc/proof bridge.
 *
 * The verify-accepts check builds its responder from the
 * module's OWN primitives, ported step-for-step from src2's
 * build2098_test.dart responder (itself a third, spec-
 * written implementation of CreateMessageResponse); the
 * primitives are pinned by the RFC/reference vectors the
 * Dart test pins (Blake2s RFC 7693 + keyed forms, X25519
 * RFC 7748).
 *
 * RED/GREEN: this suite is tree-relative — copy it into a
 * 47bfe0b (2052) worktree's electron/tools/ and it runs
 * against the 2052 sources: the W1 module checks fail by
 * construction (wg-probe.js / wg-scan-candidates.cjs do not
 * exist there) and the W2 passing-proof drive fails on the
 * convicted behaviour (the 2052 believe-check stops the
 * just-proven tunnel and settles the connect cancelled).
 * Run: node electron/tools/repair2053-warp-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const dgram = require('dgram');

const toolsDir = __dirname;
const electronDir = path.join(toolsDir, '..');
const rendererDir = path.join(electronDir, 'renderer');
const ctlSrc = fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n');
const appSrc = fs.readFileSync(path.join(rendererDir, 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const htmlSrc = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const integrationSrc = fs.readFileSync(path.join(electronDir, 'host', 'integration.js'), 'utf8').replace(/\r\n/g, '\n');
const wgMgrSrc = fs.readFileSync(path.join(electronDir, 'host', 'wg-manager.js'), 'utf8').replace(/\r\n/g, '\n');

let probe = null, cand = null;
try { probe = require(path.join(electronDir, 'host', 'wg-probe.js')); } catch { probe = null; }
try { cand = require(path.join(electronDir, 'wg-scan-candidates.cjs')); } catch { cand = null; }

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra !== undefined ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (b) => Buffer.from(b).toString('hex');
const unhex = (s) => Buffer.from(s, 'hex');

/* ================= W1 — crypto vectors ================= */
{
  ok(!!probe, 'W1: electron/host/wg-probe.js exists and loads (pure CJS, no Electron)');
  if (probe) {
    ok(hex(probe.blake2s256(Buffer.from('abc'))) ===
      '508c5e8c327c14e2e1a72ba34eeb452f37458b209ed63a294d999b4c86675982',
      'W1: Blake2s-256(\'abc\') matches the RFC 7693 vector');
    ok(hex(probe.blake2s256(Buffer.alloc(0))) ===
      '69217a3079908094e11121d042354a7c1f55b6482ca1a51e1b250dfd1ed0eef9',
      'W1: Blake2s-256(\'\') matches the reference digest');
    const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
    ok(hex(probe.blake2s(Buffer.alloc(0), { key })) ===
      '48a8997da407876b3d79c0d92325ad3b89cbb754d86ab71aee047ad345fd2c49' &&
      hex(probe.blake2s(Buffer.from('abc'), { key })) ===
      'a281f725754969a702f6fe36fc591b7def866e4b70173ece402fc01c064d6b65' &&
      hex(probe.blake2s(Buffer.from('hello'), { key, outLen: 16 })) ===
      '1f946dc212a39570bc06fd378517a91e',
      'W1: keyed Blake2s (the mac1 form) matches the src2-pinned vectors');
    ok(hex(probe.x25519(
      unhex('a546e36bf0527c9d3b16154b82465edd62144c0ac1fc5a18506a2244ba449ac4'),
      unhex('e6db6867583030db3594c1a424b15f7c726624ec26b3353b10a903a6d0ab1c4c'))) ===
      'c3da55379de9c6908e94ea4df28d084f32eccf03491c71f754b4075577a28552' &&
      hex(probe.x25519Public(unhex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a'))) ===
      '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a',
      'W1: X25519 matches RFC 7748 (DH + public derivation)');
  }
}

/* ================= W1 — candidate construction ================= */
{
  ok(!!cand && typeof cand.buildWarpScanCandidates === 'function',
    'W1: electron/wg-scan-candidates.cjs exists and loads (shared module)');
  if (cand) {
    const sampled = cand.buildWarpScanCandidates(null);
    ok(sampled.length === 208, 'W1: 208 candidates by construction (11 ranges × samples × ports [2408, 500])',
      'got ' + sampled.length);
    ok(new Set(sampled).size === sampled.length, 'W1: candidates are deduped');
    ok(sampled.every((ep) => /:(2408|500)$/.test(ep)), 'W1: every sampled port is 2408 or 500');
    const withProfile = cand.buildWarpScanCandidates('188.114.96.125:2408');
    ok(withProfile.length === 209 && withProfile[0] === '188.114.96.125:2408',
      'W1: profile endpoint first — 209 when it is not itself a sample');
    const sampledFirst = cand.buildWarpScanCandidates('162.159.192.1:2408');
    ok(sampledFirst.length === 208 && sampledFirst[0] === '162.159.192.1:2408',
      'W1: a profile endpoint that IS a sample stays first and adds nothing');
    ok(Array.isArray(cand.KNOWN_ENDPOINTS) && cand.KNOWN_ENDPOINTS.includes('162.159.198.1:443'),
      'W1: KNOWN_ENDPOINTS includes 162.159.198.1:443 (proven on the owner\'s network)');
  }
}

/* ============ W1 — initiation + response verification ============ */
/* The fixture keys are src2's build2098 dummy keys. */
const FIXTURE_PRIV = 'YAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=';
const FIXTURE_PEER = 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=';

/* The responder, ported from build2098_test.dart: consumes
 * an initiation and builds the response from the Noise
 * transcript, using ONLY the module's exported primitives. */
function buildResponse(P, params, packet, respPriv) {
  const H = (d) => P.blake2s256(d);
  const CONSTRUCTION = Buffer.from('Noise_IKpsk2_25519_ChaChaPoly_BLAKE2s', 'utf8');
  const WG_ID = Buffer.from('WireGuard v1 zx2c4 Jason@zx2c4.com', 'utf8');
  const respPub = P.x25519Public(respPriv);
  let hash = H(Buffer.concat([H(CONSTRUCTION), WG_ID]));
  hash = H(Buffer.concat([hash, respPub]));
  let chain = H(CONSTRUCTION);
  const ephPub = packet.subarray(8, 40);
  hash = H(Buffer.concat([hash, ephPub]));
  chain = P.kdfStep(chain, ephPub, 1);
  let kdf = P.kdfStep(chain, P.x25519(respPriv, ephPub), 2);
  chain = kdf.subarray(0, 32);
  const staticOpened = P.aeadOpen(kdf.subarray(32, 64), Buffer.alloc(12), packet.subarray(40, 88), hash);
  if (!staticOpened) return null;
  const initiatorPub = Buffer.from(staticOpened);
  // hash = H(… || ephPub || encStatic), recomputed straight-line:
  hash = H(Buffer.concat([H(CONSTRUCTION), WG_ID]));
  hash = H(Buffer.concat([hash, respPub]));
  hash = H(Buffer.concat([hash, ephPub]));
  hash = H(Buffer.concat([hash, packet.subarray(40, 88)]));
  const tsOpened = P.aeadOpen(
    P.kdfStep(chain, P.x25519(respPriv, initiatorPub), 2).subarray(32, 64),
    Buffer.alloc(12), packet.subarray(88, 116), hash);
  if (!tsOpened || tsOpened.length !== 12) return null;
  chain = P.kdfStep(chain, P.x25519(respPriv, initiatorPub), 2).subarray(0, 32);
  hash = H(Buffer.concat([hash, packet.subarray(88, 116)]));
  const respEphPriv = Buffer.from(Array.from({ length: 32 }, (_, i) => 77 + i));
  const respEphPub = P.x25519Public(respEphPriv);
  const receiverIndex = 424242;
  const senderIndex = packet.readUInt32LE(4);
  hash = H(Buffer.concat([hash, respEphPub]));
  chain = P.kdfStep(chain, respEphPub, 1);
  chain = P.kdfStep(chain, P.x25519(respEphPriv, ephPub), 1);
  chain = P.kdfStep(chain, P.x25519(respEphPriv, initiatorPub), 1);
  const kdf3 = P.kdfStep(chain, Buffer.alloc(32), 3);
  hash = H(Buffer.concat([hash, kdf3.subarray(32, 64)]));
  const encEmpty = P.aeadSeal(kdf3.subarray(64, 96), Buffer.alloc(12), Buffer.alloc(0), hash);
  const response = Buffer.alloc(92);
  response.writeUInt32LE(2, 0);
  response.writeUInt32LE(receiverIndex, 4);
  response.writeUInt32LE(senderIndex, 8);
  respEphPub.copy(response, 12);
  encEmpty.copy(response, 44);
  const mac1 = P.blake2s(response.subarray(0, 60), {
    key: H(Buffer.concat([Buffer.from('mac1----', 'utf8'), initiatorPub])), outLen: 16,
  });
  mac1.copy(response, 60);
  return { response, receiverIndex };
}

{
  if (probe) {
    const plain = { privateKey: FIXTURE_PRIV, peerPublicKey: FIXTURE_PEER, junk: null };
    const init = probe.buildInitiation(plain);
    ok(init.datagram.length === 148 && init.datagram.readUInt32LE(0) === 1 && init.prePackets.length === 0,
      'W1: plain initiation is 148 bytes, type 1, no pre-packets');
    const junked = probe.buildInitiation({ ...plain, junk: { jc: 5, jmin: 40, jmax: 70 } });
    ok(junked.prePackets.length === 5 &&
      junked.prePackets.every((p) => p.bytes.length >= 40 && p.bytes.length < 70),
      'W1: the minted profile\'s junk (5/40/70) yields 5 pre-packets of sizes in [40, 70)');
    const s1 = probe.buildInitiation({ ...plain, s1: 20 });
    ok(s1.datagram.length === 168, 'W1: S1 junk prefixes the datagram (148 + 20)');

    /* verify: responder built from the module's primitives */
    const respPriv = Buffer.from(Array.from({ length: 32 }, (_, i) => 200 + i));
    const respPub = probe.x25519Public(respPriv);
    const prof = { privateKey: FIXTURE_PRIV, peerPublicKey: respPub.toString('base64'), junk: null };
    const init2 = probe.buildInitiation(prof);
    const built = buildResponse(probe, prof, init2.datagram, respPriv);
    ok(!!built, 'W1: the spec responder can consume the module\'s initiation (static + timestamp open)');
    if (built) {
      ok(probe.verifyResponse(prof, init2, built.response) === built.receiverIndex,
        'W1: verifyResponse ACCEPTS a correctly constructed response');
      const bad = Buffer.from(built.response); bad[20] ^= 0xFF;
      ok(probe.verifyResponse(prof, init2, bad) === null,
        'W1: verifyResponse REJECTS a tampered response');
      /* Wrong-key discrimination lives in the chain, as in
       * the Dart original: an initiation aimed at a peer the
       * responder does not hold the private key for cannot
       * even be consumed by it (the encrypted static does
       * not open), so no verifiable response can exist. */
      const misaimed = probe.buildInitiation({ ...prof, peerPublicKey: FIXTURE_PEER });
      ok(buildResponse(probe, prof, misaimed.datagram, respPriv) === null,
        'W1: an initiation aimed at the wrong peer key cannot be consumed by the responder');
    }
  }
}

const skip = (name, why) => { count++; console.log('skip ' + name + ' :: ' + why); };
/* Some sandboxes refuse UDP sends outright (EPERM even on
 * loopback — observed on the Muse VM). The loopback checks
 * then cannot run HERE; they run on the CI runner and in
 * the tier-(b) leg. The gate is a real loopback delivery
 * test, and a skip is printed loudly, never counted ok. */
async function udpLoopbackWorks() {
  return new Promise((resolve) => {
    let done = false;
    const srv = dgram.createSocket('udp4');
    const cli = dgram.createSocket('udp4');
    const fin = (v) => {
      if (done) return; done = true;
      try { srv.close(); } catch {} try { cli.close(); } catch {}
      resolve(v);
    };
    srv.on('message', () => fin(true));
    srv.on('error', () => fin(false));
    cli.on('error', () => fin(false));
    srv.bind(0, '127.0.0.1', () => {
      cli.send(Buffer.from([1]), srv.address().port, '127.0.0.1', (e) => { if (e) fin(false); });
      setTimeout(() => fin(false), 400);
    });
  });
}

/* ============ W1 — loopback probe (real UDP, real verify) ============ */
async function loopbackProbeChecks() {
  if (!probe) { ok(false, 'W1: loopback probe (module missing)'); return; }
  if (!(await udpLoopbackWorks())) {
    skip('W1: probeOne verifies a real loopback handshake', 'UDP sends are blocked in this environment (EPERM)');
    skip('W1: a probe with the wrong peer key verifies nothing', 'UDP sends are blocked in this environment (EPERM)');
    skip('W1: scanEndpoints returns the verified loopback winner', 'UDP sends are blocked in this environment (EPERM)');
    return;
  }
  const respPriv = Buffer.from(Array.from({ length: 32 }, (_, i) => 200 + i));
  const respPub = probe.x25519Public(respPriv);
  const server = dgram.createSocket('udp4');
  server.on('message', (msg, rinfo) => {
    if (msg.length !== 148 || msg.readUInt32LE(0) !== 1) return;   // junk pre-packets: ignored, as a real device does
    const built = buildResponse(probe, null, msg, respPriv);
    if (built) server.send(built.response, rinfo.port, rinfo.address);
  });
  await new Promise((res) => server.bind(0, '127.0.0.1', res));
  const port = server.address().port;
  const endpoint = '127.0.0.1:' + port;
  try {
    const prof = {
      privateKey: FIXTURE_PRIV, peerPublicKey: respPub.toString('base64'),
      junk: { jc: 5, jmin: 40, jmax: 70 },
    };
    const r = await probe.probeOne(prof, endpoint, { timeoutMs: 3000 });
    ok(!!r && r.endpoint === endpoint && typeof r.handshakeMs === 'number',
      'W1: probeOne verifies a real loopback handshake (junk pre-packets sent first)', JSON.stringify(r));
    const wrong = await probe.probeOne(
      { privateKey: FIXTURE_PRIV, peerPublicKey: FIXTURE_PEER, junk: null },
      endpoint, { timeoutMs: 600 });
    ok(wrong === null, 'W1: a probe with the wrong peer key verifies nothing');
    const scanned = await probe.scanEndpoints(prof, [endpoint], {});
    ok(scanned.length === 1 && scanned[0].endpoint === endpoint,
      'W1: scanEndpoints returns the verified loopback winner sorted as [{endpoint, handshakeMs}]');
  } finally { try { server.close(); } catch {} }
}

/* ============ W1 — host verb + renderer wiring (source) ============ */
{
  ok(/case 'wg\.probe': return m\.wg\.probe\(p\);/.test(integrationSrc),
    'W1: integration.js dispatches the wg.probe verb');
  ok(/require\('\.\/wg-probe'\)/.test(wgMgrSrc) && /async probe\(params\)/.test(wgMgrSrc),
    'W1: WgManager.probe delegates to wg-probe.js');
  ok(/wg-scan-candidates\.cjs/.test(htmlSrc) &&
    htmlSrc.indexOf('wg-scan-candidates.cjs') < htmlSrc.indexOf('controllers.js'),
    'W1: index.html loads the shared candidates module before controllers.js');
  ok(/svc\('wg\.probe'/.test(ctlSrc) && /warpProbeResults/.test(ctlSrc),
    'W1: the connect path runs wg.probe and persists warpProbeResults');
  ok(/WARP_PROBE_FRESH_MS = 10 \* 60 \* 1000/.test(ctlSrc),
    'W1: the probe freshness window is 10 minutes');
  ok(!/const WARP_ENDPOINTS = \['engage\.cloudflareclient\.com:2408', '162\.159\.192\.1:2408', '162\.159\.193\.1:2408'\]/.test(appSrc),
    'W1: the WARP page no longer carries the stale hardcoded trio');
  ok(/warpEndpointCycleList/.test(appSrc) && /WarpScanCandidates/.test(appSrc) &&
    /KNOWN_ENDPOINTS/.test(appSrc),
    'W1: the WARP page picker draws from the shared module (probe-verified first + KNOWN_ENDPOINTS)');
  ok(!!cand && cand.KNOWN_ENDPOINTS.includes('162.159.198.1:443'),
    'W1: the page list source includes 162.159.198.1:443');
  /* W2 audit completion (coordinator): the WARP engine's usque
   * (MASQUE) face carried the same post-proof discard — a
   * stale-generation throw immediately after its tunnel proof
   * passed. The throw must be gone; the overtake log stands
   * in its place. */
  ok(!/waitUsqueTunnelProof\(\);\n\s*if \(this\._gen\.stale\(gen\)\) throw connectCancelledError/.test(ctlSrc) &&
    /cancel overtaken by a passing proof \(usque face\)/.test(ctlSrc),
    'W2: the usque face no longer discards a passed tunnel proof on a mid-proof cancel');
}

/* ================= shared stub bridge for W2 ================= */
const PROFILE = {
  privateKey: FIXTURE_PRIV, peerPublicKey: FIXTURE_PEER,
  endpoint: 'engage.cloudflareclient.com:2408', addressV4: '172.16.0.2',
  awgJc: 5, awgJmin: 40, awgJmax: 70, deviceId: 'c522135f00000000',
};
const S = {
  seq: 0, svcCalls: [], shellLogs: [], store: new Map(),
  fetchMode: 'pass', registerDelayMs: 0, proofPassedSeq: -1,
  disconnectPromise: null,
};
async function svcStub(method, params) {
  const seq = ++S.seq;
  S.svcCalls.push({ seq, method, params });
  if (method === 'shell.log') { S.shellLogs.push(String(params.line)); return { ok: true }; }
  if (method === 'warp.register') {
    if (S.registerDelayMs) await sleep(S.registerDelayMs);
    return { identitySource: 'verified' };
  }
  if (method === 'warp.profile') return PROFILE;
  if (method === 'wg.probe') return { results: [{ endpoint: '162.159.198.1:443', handshakeMs: 42 }] };
  if (method === 'wg.start') return { running: true, state: 'running' };
  if (method === 'wg.state') return { running: true, state: 'running' };
  if (method === 'wg.stop') return { state: 'absent', running: false };
  return { ok: true };
}
function resetS() {
  S.seq = 0; S.svcCalls = []; S.shellLogs = []; S.store = new Map();
  S.fetchMode = 'pass'; S.registerDelayMs = 0; S.proofPassedSeq = -1;
  S.disconnectPromise = null;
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
    fetchText: async () => {
      /* The proof fetch: the owner's cancel (disconnect)
       * lands DURING it, then the fetch settles per mode. */
      const warp = global.window.EmberControllers.controllers.warp;
      if (!S.disconnectPromise) {
        S.disconnectPromise = warp.disconnect().catch(() => {});
        await sleep(30);   // let the disconnect's wg.stop land first (the convicted interleaving)
      }
      if (S.fetchMode === 'pass') {
        S.proofPassedSeq = ++S.seq;
        return { ok: true, text: 'x' };
      }
      return { ok: false, error: 'fetch failed' };
    },
    onEvent: () => {},
  },
};
eval(ctlSrc);
const EC = global.window.EmberControllers;
const CTRLS = EC && EC.controllers;

/* ================= W1 — dial order (behavioural) ================= */
{
  ok(!!EC && typeof EC.warpDialOrder === 'function', 'W1: controllers expose warpDialOrder');
  if (EC && typeof EC.warpDialOrder === 'function') {
    const prof = { endpoint: 'engage.cloudflareclient.com:2408' };
    const noProbe = EC.warpDialOrder(prof, '162.159.192.1:2408', null);
    ok(noProbe[0] === '162.159.192.1:2408' && noProbe[1] === 'engage.cloudflareclient.com:2408',
      'W1: unprobed order = [pref, registered, …known]');
    const winners = [{ endpoint: '162.159.195.9:500', handshakeMs: 30 }, { endpoint: '162.159.198.1:443', handshakeMs: 55 }];
    const probed = EC.warpDialOrder(prof, '162.159.192.1:2408', winners);
    ok(probed[0] === '162.159.195.9:500' && probed[1] === '162.159.198.1:443' &&
      probed.indexOf('162.159.192.1:2408') > 1,
      'W1: probed order = winners by RTT first; a pref that did not answer is NOT dialled first',
      JSON.stringify(probed));
    ok(!probed.includes('engage.cloudflareclient.com:2408'),
      'W1: engage:2408 is not dialled when a probe ran and it did not answer');
    const engageWon = EC.warpDialOrder(prof, null, [{ endpoint: 'engage.cloudflareclient.com:2408', handshakeMs: 10 }]);
    ok(engageWon[0] === 'engage.cloudflareclient.com:2408',
      'W1: engage:2408 IS dialled first when it answered the probe');
    ok(EC.WARP_PROBE_FRESH_MS === 600000, 'W1: WARP_PROBE_FRESH_MS is 10 minutes');
    const scanCands = typeof EC.warpScanCandidatesFor === 'function'
      ? EC.warpScanCandidatesFor({ endpoint: '188.114.96.125:2408' }) : [];
    ok(scanCands.length === 209 && scanCands[0] === '188.114.96.125:2408',
      'W1: the renderer builds the 209-candidate scan set with the shared module');
  }
}

/* ================= W2 — behavioural drives ================= */
async function w2Drives() {
  ok(!!CTRLS && !!CTRLS.warp, 'harness: controllers load with the warp face');
  if (!CTRLS || !CTRLS.warp) return;
  const warp = CTRLS.warp;
  warp.wg.proofRetryMs = 400;
  warp.wg.proofRetryPauseMs = 40;

  /* --- A: cancel DURING a PASSING proof → connect completes --- */
  {
    resetS(); S.fetchMode = 'pass';
    let settled = null;
    await warp.connect().then(() => { settled = 'resolved'; }, (e) => { settled = e; });
    ok(settled === 'resolved',
      'W2: cancel during a PASSING proof — the connect COMPLETES (proof wins)',
      settled && settled.message ? settled.message : String(settled));
    ok(S.shellLogs.some((l) => /cancel overtaken by a passing proof/.test(l)),
      'W2: the overtake is logged (\'cancel overtaken by a passing proof\')');
    const stopsAfterProof = S.svcCalls.filter((c) => c.method === 'wg.stop' && c.seq > S.proofPassedSeq);
    ok(S.proofPassedSeq > 0 && stopsAfterProof.length === 0,
      'W2: no wg.stop lands after the passing proof (the just-proven tunnel is not torn down)');
    ok(S.store.get('warpEndpointPref') === '162.159.198.1:443',
      'W2/W1: the proven winner is persisted as warpEndpointPref');
    const probeCall = S.svcCalls.find((c) => c.method === 'wg.probe');
    ok(!!probeCall && Array.isArray(probeCall.params.candidates) &&
      probeCall.params.candidates.length === 209 &&
      probeCall.params.junk && Number(probeCall.params.junk.jc) === 5,
      'W1: connect ran wg.probe over the 209-candidate set with the profile junk (5/40/70)',
      probeCall ? 'candidates=' + (probeCall.params.candidates || []).length : 'no wg.probe call');
    const firstStart = S.svcCalls.find((c) => c.method === 'wg.start');
    ok(!!firstStart && /Endpoint = 162\.159\.198\.1:443/.test(String(firstStart.params.confText || '')),
      'W1: the first dial is the probe winner (162.159.198.1:443), not the dead registered endpoint');
    const rec = S.store.get('warpProbeResults');
    ok(!!rec && Array.isArray(rec.results) && rec.results[0].endpoint === '162.159.198.1:443',
      'W1: probe results persisted under warpProbeResults {at, results}');
    await warp.disconnect().catch(() => {});
  }

  /* --- B: cancel BEFORE the proof → cancelled --- */
  {
    resetS(); S.registerDelayMs = 90; S.fetchMode = 'pass';
    const p = warp.connect();
    await sleep(25);
    await warp.disconnect().catch(() => {});
    let err = null;
    await p.then(() => {}, (e) => { err = e; });
    ok(!!err && err.cancelled === true,
      'W2: cancel before the proof starts — the connect settles cancelled',
      err ? String(err.message || err) : 'connect resolved');
    ok(!S.svcCalls.some((c) => c.method === 'wg.start'),
      'W2: a pre-proof cancel means no tunnel was ever started');
  }

  /* --- C: cancel DURING a FAILING proof → cancelled --- */
  {
    resetS(); S.fetchMode = 'fail';
    let err = null;
    await warp.connect().then(() => {}, (e) => { err = e; });
    ok(!!err && err.cancelled === true,
      'W2: cancel during a FAILING proof — the cancel applies (connect settles cancelled)',
      err ? String(err.message || err) : 'connect resolved');
    await warp.disconnect().catch(() => {});
  }
}

(async () => {
  await loopbackProbeChecks();
  await w2Drives();
  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('suite crashed: ' + (e && e.stack || e)); process.exit(2); });
