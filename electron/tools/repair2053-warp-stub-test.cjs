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
 * C1/W1/W2 FIX ROUND (adversarial review of 2053): the
 * fixture responder above was REPLACED — the build2098
 * composition mirrored the module's C1 omission (it opened
 * the timestamp with the static-DH KDF2 key, no KDF3 PSK
 * mix), so green proved self-consistency, not conformance.
 * The responder is now an INDEPENDENT spec implementation
 * written from the WireGuard protocol construction (see
 * "INDEPENDENT spec implementation" below), and a dedicated
 * fix-round section pins: spec interop BOTH ways (zero PSK
 * and profile PSK), the +10 s TAI64N offset, PSK-mismatch
 * rejection, the pure decideProbeDatagram stray-datagram
 * rules (W1), and the junk/candidate caps (W2). RED/GREEN:
 * WG_PROBE_JS=<pre-fix module> makes the C1 checks fail
 * against 06e8d67's wg-probe.js (recorded in the fix-round
 * report).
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
try { probe = require(process.env.WG_PROBE_JS || path.join(electronDir, 'host', 'wg-probe.js')); } catch { probe = null; }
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

/* ==== C1/W1/W2 fix round — INDEPENDENT spec implementation ====
 * The responder below is written directly from the WireGuard
 * protocol construction (Noise IKpsk2, wireguard-go's
 * noise-protocol.go: ConsumeMessageInitiation /
 * CreateMessageResponse / CreateMessageInitiation). The
 * pre-fix fixture MIRRORED the module (it opened the
 * timestamp with the static-DH KDF2 key, sharing the C1
 * omission); this one shares NOTHING with the module's
 * builder/consume — only the RFC-7693-vector-pinned Blake2s
 * hash primitive and Node's own X25519/ChaCha20-Poly1305,
 * driven by transcript code written here from the spec:
 * after the static DH, chainKey/tau/temp = KDF3(chainKey,
 * psk) runs BEFORE the timestamp is sealed/opened (psk =
 * the profile PSK or 32 zero bytes), hash absorbs tau, and
 * the timestamp is a TAI64N with the +10 s TAI offset. */
const nodeCrypto = require('crypto');
const SPEC_CONSTRUCTION = Buffer.from('Noise_IKpsk2_25519_ChaChaPoly_BLAKE2s', 'utf8');
const SPEC_WG_ID = Buffer.from('WireGuard v1 zx2c4 Jason@zx2c4.com', 'utf8');
const specH = (d) => probe.blake2s256(d);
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
  return nodeCrypto.diffieHellman({
    privateKey: nodeCrypto.createPrivateKey({ key: Buffer.concat([SPEC_PKCS8, Buffer.from(priv)]), format: 'der', type: 'pkcs8' }),
    publicKey: nodeCrypto.createPublicKey({ key: Buffer.concat([SPEC_SPKI, Buffer.from(pub)]), format: 'der', type: 'spki' }),
  });
}
function specPub(priv) {
  const jwk = nodeCrypto.createPublicKey(
    nodeCrypto.createPrivateKey({ key: Buffer.concat([SPEC_PKCS8, Buffer.from(priv)]), format: 'der', type: 'pkcs8' })
  ).export({ format: 'jwk' });
  return Buffer.from(jwk.x, 'base64url');
}
function specSeal(key, plaintext, aad) {
  const c = nodeCrypto.createCipheriv('chacha20-poly1305', Buffer.from(key), Buffer.alloc(12), { authTagLength: 16 });
  c.setAAD(Buffer.from(aad));
  return Buffer.concat([c.update(Buffer.from(plaintext)), c.final(), c.getAuthTag()]);
}
function specOpen(key, ciphertext, aad) {
  const buf = Buffer.from(ciphertext);
  if (buf.length < 16) return null;
  try {
    const d = nodeCrypto.createDecipheriv('chacha20-poly1305', Buffer.from(key), Buffer.alloc(12), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(buf.subarray(buf.length - 16));
    return Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]);
  } catch { return null; }
}
function specTai64n(nowMs) {
  const out = Buffer.alloc(12);
  out.writeBigUInt64BE(BigInt(Math.floor(nowMs / 1000)) + (1n << 62n) + 10n, 0);   // TAI64 base + 10 s TAI offset
  out.writeUInt32BE(((nowMs % 1000) * 1000000) >>> 0, 8);
  return out;
}
const specPskOf = (params) => (params && params.preSharedKey)
  ? Buffer.from(String(params.preSharedKey), 'base64') : Buffer.alloc(32);

/* Spec ConsumeMessageInitiation: opens static + timestamp
 * exactly as a real responder does. Null on any failure. */
function specConsumeInitiation(packet, respPriv, psk) {
  if (!packet || packet.length !== 148 || packet.readUInt32LE(0) !== 1) return null;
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
  const kdf3 = specKdf(chain, psk, 3);                 // IKpsk2 PSK mix
  chain = kdf3.subarray(0, 32);
  hash = specH(Buffer.concat([hash, kdf3.subarray(32, 64)]));   // tau into hash
  const timestamp = specOpen(kdf3.subarray(64, 96), packet.subarray(88, 116), hash);
  if (!timestamp || timestamp.length !== 12) return null;
  hash = specH(Buffer.concat([hash, packet.subarray(88, 116)]));
  return { initiatorPub: Buffer.from(initiatorPub), timestamp: Buffer.from(timestamp), chainKey: chain, hash, ephPub: Buffer.from(ephPub) };
}

/* Spec CreateMessageResponse over a consumed initiation. */
function specBuildResponse(consumed, packet, respPriv, psk) {
  let { chainKey: chain, hash } = consumed;
  const respEphPriv = Buffer.from(Array.from({ length: 32 }, (_, i) => 77 + i));
  const respEphPub = specPub(respEphPriv);
  const receiverIndex = 424242;
  const senderIndex = packet.readUInt32LE(4);
  hash = specH(Buffer.concat([hash, respEphPub]));
  chain = specKdf(chain, respEphPub, 1);
  chain = specKdf(chain, specDH(respEphPriv, consumed.ephPub), 1);
  chain = specKdf(chain, specDH(respEphPriv, consumed.initiatorPub), 1);
  const kdf3 = specKdf(chain, psk, 3);
  hash = specH(Buffer.concat([hash, kdf3.subarray(32, 64)]));
  const encEmpty = specSeal(kdf3.subarray(64, 96), Buffer.alloc(0), hash);
  const response = Buffer.alloc(92);
  response.writeUInt32LE(2, 0);
  response.writeUInt32LE(receiverIndex, 4);
  response.writeUInt32LE(senderIndex, 8);
  respEphPub.copy(response, 12);
  encEmpty.copy(response, 44);
  const mac1 = probe.blake2s(response.subarray(0, 60), {
    key: specH(Buffer.concat([Buffer.from('mac1----', 'utf8'), consumed.initiatorPub])), outLen: 16,
  });
  mac1.copy(response, 60);
  return { response, receiverIndex };
}

/* Spec CreateMessageInitiation, for the reverse direction:
 * an initiation built HERE that the module's verifyResponse
 * must accept a response to. Returns the initiation-state
 * shape the module's verifyResponse consumes. */
function specBuildInitiation(o) {
  const priv = Buffer.from(o.privateKey, 'base64');
  const peerPub = Buffer.from(o.peerPublicKey, 'base64');
  const staticPub = specPub(priv);
  let chain = specH(SPEC_CONSTRUCTION);
  let hash = specH(Buffer.concat([chain, SPEC_WG_ID]));
  hash = specH(Buffer.concat([hash, peerPub]));
  const ephPriv = Buffer.from(o.ephemeralPrivate);
  const ephPub = specPub(ephPriv);
  hash = specH(Buffer.concat([hash, ephPub]));
  chain = specKdf(chain, ephPub, 1);
  let kdf = specKdf(chain, specDH(ephPriv, peerPub), 2);
  chain = kdf.subarray(0, 32);
  const encStatic = specSeal(kdf.subarray(32, 64), staticPub, hash);
  hash = specH(Buffer.concat([hash, encStatic]));
  kdf = specKdf(chain, specDH(priv, peerPub), 2);
  chain = kdf.subarray(0, 32);
  const kdf3 = specKdf(chain, o.psk || Buffer.alloc(32), 3);   // IKpsk2 PSK mix before the timestamp
  chain = kdf3.subarray(0, 32);
  hash = specH(Buffer.concat([hash, kdf3.subarray(32, 64)]));
  const encTs = specSeal(kdf3.subarray(64, 96), specTai64n(o.nowMs), hash);
  hash = specH(Buffer.concat([hash, encTs]));
  const packet = Buffer.alloc(148);
  packet.writeUInt32LE(1, 0);
  packet.writeUInt32LE(o.senderIndex >>> 0, 4);
  ephPub.copy(packet, 8);
  encStatic.copy(packet, 40);
  encTs.copy(packet, 88);
  const mac1 = probe.blake2s(packet.subarray(0, 116), {
    key: specH(Buffer.concat([Buffer.from('mac1----', 'utf8'), peerPub])), outLen: 16,
  });
  mac1.copy(packet, 116);
  return {
    datagram: packet, senderIndex: o.senderIndex,
    chainKey: Buffer.from(chain), hash: Buffer.from(hash),
    ephemeralPrivate: Buffer.from(ephPriv),
  };
}

/* The responder entry the pre-existing checks call: consume
 * per spec, then build the response per spec. */
function buildResponse(P, params, packet, respPriv) {
  const psk = specPskOf(params);
  const consumed = specConsumeInitiation(packet, respPriv, psk);
  if (!consumed) return null;
  return specBuildResponse(consumed, packet, respPriv, psk);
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

/* ===== C1/W1/W2 fix round — spec interop BOTH ways, stray
 * datagrams, junk caps (all UDP-free: the pure decision
 * function and the spec oracle carry the pins) ===== */
const FIX_PSK_B64 = Buffer.alloc(32, 7).toString('base64');
{
  if (probe) {
    const respPriv = Buffer.from(Array.from({ length: 32 }, (_, i) => 200 + i));
    const respPubB64 = specPub(respPriv).toString('base64');
    const nowMs = 1700000000000;

    /* C1 direction 1: module initiation → SPEC responder
     * consumes + replies → module verifyResponse accepts.
     * Zero PSK and a real PSK profile, both. */
    for (const [label, extra] of [['zero PSK', {}], ['profile PSK', { preSharedKey: FIX_PSK_B64 }]]) {
      const prof = { privateKey: FIXTURE_PRIV, peerPublicKey: respPubB64, junk: null, ...extra };
      const init = probe.buildInitiation(prof, { nowMs });
      const consumed = specConsumeInitiation(init.datagram, respPriv, specPskOf(prof));
      ok(!!consumed, 'C1 fix round: SPEC responder consumes the module initiation (' + label + ')');
      if (consumed) {
        const tsSec = consumed.timestamp.readBigUInt64BE(0) - (1n << 62n) - BigInt(Math.floor(nowMs / 1000));
        ok(tsSec === 10n, 'C1 fix round: the sealed timestamp is TAI64N with the +10 s TAI offset (' + label + ')',
          'offset=' + tsSec);
        const built = specBuildResponse(consumed, init.datagram, respPriv, specPskOf(prof));
        ok(probe.verifyResponse(prof, init, built.response) === built.receiverIndex,
          'C1 fix round: module verifyResponse accepts the SPEC responder reply (' + label + ')');
      }
    }
    /* C1: a responder holding a DIFFERENT PSK must reject. */
    {
      const prof = { privateKey: FIXTURE_PRIV, peerPublicKey: respPubB64, junk: null, preSharedKey: FIX_PSK_B64 };
      const init = probe.buildInitiation(prof, { nowMs });
      ok(specConsumeInitiation(init.datagram, respPriv, Buffer.alloc(32, 9)) === null,
        'C1 fix round: SPEC responder rejects the module initiation when its PSK differs');
    }
    /* C1 direction 2: SPEC initiation → SPEC responder
     * replies → module verifyResponse accepts (the module
     * never built this initiation; its chain state comes
     * from the spec builder). */
    for (const [label, psk] of [['zero PSK', Buffer.alloc(32)], ['profile PSK', Buffer.alloc(32, 7)]]) {
      const prof = {
        privateKey: FIXTURE_PRIV, peerPublicKey: respPubB64, junk: null,
        ...(label === 'profile PSK' ? { preSharedKey: FIX_PSK_B64 } : {}),
      };
      const specInit = specBuildInitiation({
        privateKey: FIXTURE_PRIV, peerPublicKey: respPubB64, psk,
        ephemeralPrivate: Buffer.from(Array.from({ length: 32 }, (_, i) => 33 + i)),
        senderIndex: 987654, nowMs,
      });
      const consumed = specConsumeInitiation(specInit.datagram, respPriv, psk);
      ok(!!consumed, 'C1 fix round: SPEC responder consumes the SPEC initiation (' + label + ')');
      if (consumed) {
        const built = specBuildResponse(consumed, specInit.datagram, respPriv, psk);
        ok(probe.verifyResponse(prof, specInit, built.response) === built.receiverIndex,
          'C1 fix round: module verifyResponse accepts a reply to a SPEC-built initiation (' + label + ')');
      }
    }

    /* W1 fix round: the pure datagram decision. */
    ok(typeof probe.decideProbeDatagram === 'function',
      'W1 fix round: wg-probe exports the pure decideProbeDatagram');
    if (typeof probe.decideProbeDatagram === 'function') {
      const prof = { privateKey: FIXTURE_PRIV, peerPublicKey: respPubB64, junk: null };
      const init = probe.buildInitiation(prof);
      const built = buildResponse(probe, prof, init.datagram, respPriv);
      const target = { address: '10.0.0.9', port: 51820 };
      ok(!!built && probe.decideProbeDatagram(prof, init, built.response, { address: '10.0.0.9', port: 51820 }, target) === built.receiverIndex,
        'W1 fix round: a verified response FROM the probed target settles the probe');
      ok(probe.decideProbeDatagram(prof, init, built.response, { address: '10.0.0.10', port: 51820 }, target) === null,
        'W1 fix round: the same response from a DIFFERENT address is ignored');
      ok(probe.decideProbeDatagram(prof, init, built.response, { address: '10.0.0.9', port: 9999 }, target) === null,
        'W1 fix round: the same response from a DIFFERENT port is ignored');
      const cookie = Buffer.alloc(64); cookie.writeUInt32LE(3, 0);
      ok(probe.decideProbeDatagram(prof, init, cookie, { address: '10.0.0.9', port: 51820 }, target) === null,
        'W1 fix round: a cookie reply (type 3) from the target is ignored, not a settle');
      ok(probe.decideProbeDatagram(prof, init, Buffer.from([1, 2, 3]), { address: '10.0.0.9', port: 51820 }, target) === null,
        'W1 fix round: a short stray datagram from the target is ignored');
      const wrongShape = Buffer.alloc(92); wrongShape.writeUInt32LE(2, 0);
      ok(probe.decideProbeDatagram(prof, init, wrongShape, { address: '10.0.0.9', port: 51820 }, target) === null,
        'W1 fix round: a response-shaped but unverifiable datagram is ignored');
    }

    /* W2 fix round: junk caps on the probe module. */
    ok(probe.MAX_JUNK_COUNT === 1000 && probe.MAX_JUNK_BYTES === 1000,
      'W2 fix round: wg-probe exports the junk caps (count 1000, per-packet bytes 1000 — the DSL <r> bound class)');
    {
      const prof = { privateKey: FIXTURE_PRIV, peerPublicKey: FIXTURE_PEER, junk: null };
      /* Crafted magnitudes are 5000, not millions: still
       * above every cap (so an uncapped module fails these
       * assertions), but small enough that running the
       * suite against the PRE-FIX module for RED does not
       * OOM the test process — the pre-fix module actually
       * attempting jc=1000000 × up-to-1 GB packets got the
       * RED process OOM-killed during the fix round, which
       * is the vulnerability demonstrating itself. */
      const evil = probe.buildInitiation({ ...prof, junk: { jc: 5000, jmin: 0, jmax: 5000 }, s1: 5000 });
      ok(evil.prePackets.length === 1000,
        'W2 fix round: a crafted jc=5000 is clamped to 1000 pre-packets', 'got ' + evil.prePackets.length);
      ok(evil.prePackets.every((p) => p.bytes.length <= 1000),
        'W2 fix round: every junk packet size is clamped to <=1000 bytes');
      ok(evil.datagram.length === 148 + 1000,
        'W2 fix round: a crafted s1=5000 is clamped to a 1000-byte prefix', 'len=' + evil.datagram.length);
      const neg = probe.buildInitiation({ ...prof, junk: { jc: -5, jmin: -1, jmax: -1 }, s1: -20 });
      ok(neg.prePackets.length === 0 && neg.datagram.length === 148,
        'W2 fix round: negative junk values clamp to none (no throw, no allocation)');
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
    /* BUILD 2053 fix round (C2) RE-PIN: the pre-fix check
     * asserted no wg.stop after the proof — but the cancel
     * that landed during this proof was a DISCONNECT, and a
     * disconnect must be the LAST word. The disconnect is now
     * sequenced AFTER the flight: the connect still completes
     * (W2, asserted above), and THEN the disconnect's wg.stop
     * executes — so a wg.stop after the proof is now REQUIRED,
     * and the resting state must be Idle, never
     * Connected-over-a-stopped-tunnel. */
    await S.disconnectPromise;
    const stopsAfterProof = S.svcCalls.filter((c) => c.method === 'wg.stop' && c.seq > S.proofPassedSeq);
    ok(S.proofPassedSeq > 0 && stopsAfterProof.length >= 1,
      'C2: the disconnect\'s wg.stop executes AFTER the passing proof (teardown sequenced after the flight)');
    ok(EC.engineState.get('warp') === 'Idle' && warp.wg.running === false,
      'C2: after the cancel-during-proof + disconnect, the resting state is Idle with the tunnel down (never Connected-at-rest)',
      'word=' + EC.engineState.get('warp') + ' running=' + warp.wg.running);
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

/* W2 fix round (async): WgManager.probe candidate cap. */
async function w2ManagerCapChecks() {
  let WgMgr = null;
  try { WgMgr = require(path.join(electronDir, 'host', 'wg-manager.js')); } catch { WgMgr = null; }
  ok(!!WgMgr && WgMgr.MAX_PROBE_CANDIDATES === 512,
    'W2 fix round: wg-manager exports the probe candidate cap (512; the real set is 209)');
  if (!WgMgr) return;
  const mgr = new WgMgr.WgManager({
    corePaths: null, log: { log: () => {} }, storeDir: '/tmp/ember2053-w2cap',
    protector: { secureDir: () => null, verifyProtected: () => ({ known: false, protected: false }) },
    probe: async () => [],
  });
  const params = { privateKey: FIXTURE_PRIV, peerPublicKey: FIXTURE_PEER };
  const mk = (n) => Array.from({ length: n }, (_, i) => '10.0.0.1:' + (1000 + i));
  let threw = null;
  try { await mgr.probe({ ...params, candidates: mk(513) }); } catch (e) { threw = e; }
  ok(!!threw && /too large/.test(String(threw.message || threw)),
    'W2 fix round: WgManager.probe REJECTS a 513-candidate list', threw ? '' : 'no throw');
  let at512 = null, err512 = null;
  try { at512 = await mgr.probe({ ...params, candidates: mk(512) }); } catch (e) { err512 = e; }
  ok(!err512 && !!at512 && Array.isArray(at512.results),
    'W2 fix round: WgManager.probe accepts a 512-candidate list (cap boundary)', err512 ? String(err512.message || err512) : '');
}

/* ============ C2 fix round — settle semantics (WG face) ============
 * (a) cancel-during-passing-proof then disconnect → final
 *     state Idle, wg.stop executed AFTER the proof, never
 *     Connected-at-rest.
 * (b) disconnect fully completed before the proof resolves
 *     (the connect is still pre-proof) → the connect does
 *     NOT settle Connected, starts nothing further, and
 *     settles Idle.
 * RED: against the pre-fix tree (06e8d67 — the C2-relevant
 * code is unchanged since, verified by git diff) drive (a)
 * fails: disconnect's wg.stop lands DURING the proof and the
 * connect then settles Connected over the stopped tunnel. */
async function c2Drives() {
  const warp = CTRLS.warp;
  ok(!!warp, 'C2 harness: warp face present');
  if (!warp) return;

  /* --- (a) disconnect signalled DURING a passing proof --- */
  {
    resetS();
    let releaseFetch = null, fetchEntered = null;
    const gate = new Promise((r) => { releaseFetch = r; });
    const entered = new Promise((r) => { fetchEntered = r; });
    window.ember.fetchText = async () => {
      fetchEntered();
      await gate;
      S.proofPassedSeq = ++S.seq;
      return { ok: true, text: 'x' };
    };
    const cp = warp.connect();
    cp.catch(() => {});
    await entered;   // the data-plane proof is in flight
    const dp = warp.disconnect();
    dp.catch(() => {});
    await sleep(60);
    ok(!S.svcCalls.some((c) => c.method === 'wg.stop'),
      'C2(a): a disconnect signalled during the proof has NOT torn down yet — teardown is sequenced after the flight');
    releaseFetch();
    let cErr = null;
    await cp.then(() => {}, (e) => { cErr = e; });
    ok(!cErr, 'C2(a): inside the flight the passing proof still wins (W2) — the connect settles without error',
      cErr && cErr.message);
    await dp;
    ok(S.svcCalls.some((c) => c.method === 'wg.stop' && c.seq > S.proofPassedSeq),
      'C2(a): wg.stop executed AFTER the proof passed (the disconnect is the last word)');
    ok(EC.engineState.get('warp') === 'Idle' && warp.wg.running === false,
      'C2(a): final state Idle, tunnel down — never Connected-at-rest',
      'word=' + EC.engineState.get('warp') + ' running=' + warp.wg.running);
  }

  /* --- (b) disconnect fully completed while still pre-proof --- */
  {
    resetS(); S.registerDelayMs = 120;
    window.ember.fetchText = async () => ({ ok: true, text: 'x' });
    const cp = warp.connect();
    cp.catch(() => {});
    await sleep(30);   // register in flight; no proof has begun
    await warp.disconnect();   // completes FIRST: the flight settles cancelled at the register gate
    let err = null;
    await cp.then(() => {}, (e) => { err = e; });
    ok(!!err && err.cancelled === true,
      'C2(b): a connect whose disconnect completed pre-proof settles cancelled, NOT Connected',
      err ? String(err.message || err) : 'connect resolved');
    ok(!S.svcCalls.some((c) => c.method === 'wg.start'),
      'C2(b): the connect starts nothing further after the completed disconnect (no wg.start)');
    ok(EC.engineState.get('warp') === 'Idle' && warp.wg.running === false,
      'C2(b): the connect settles Idle', 'word=' + EC.engineState.get('warp'));
  }

  /* --- PSK passthrough: a generic profile's preSharedKey
   * reaches the wg.probe params; a WARP profile's absence
   * stays undefined (the host's zero-PSK path). --- */
  {
    resetS();
    await warp._runWarpProbe({ privateKey: FIXTURE_PRIV, peerPublicKey: FIXTURE_PEER, preSharedKey: 'cHNrLXBhc3N0aHJvdWdoLWtleS0wMDAwMDAwMDAwMDA=' });
    const withPsk = S.svcCalls.find((c) => c.method === 'wg.probe');
    ok(!!withPsk && withPsk.params.preSharedKey === 'cHNrLXBhc3N0aHJvdWdoLWtleS0wMDAwMDAwMDAwMDA=',
      'PSK: _runWarpProbe passes profile.preSharedKey through to wg.probe',
      withPsk ? String(withPsk.params.preSharedKey) : 'no wg.probe call');
    resetS();
    await warp._runWarpProbe({ privateKey: FIXTURE_PRIV, peerPublicKey: FIXTURE_PEER });
    const noPsk = S.svcCalls.find((c) => c.method === 'wg.probe');
    ok(!!noPsk && noPsk.params.preSharedKey === undefined,
      'PSK: a profile without a PSK probes with preSharedKey undefined (zero-PSK path)');
  }
}

/* ============ NC-1 fix round 2 — the stopping fence ============
 * A start/connect issued DURING a stop's teardown window must
 * not begin its first svc call until the stop has fully
 * settled, the final state must be the start's (Connected),
 * and no stop call may land after the start.
 * RED on a0a3d65 (verified in a worktree at that HEAD): the WG
 * drive fails — the start issued during the gated wg.stop
 * begins its wg.start immediately (starts=2 while the stop is
 * still gated) and the released wg.stop then lands AFTER it. */
async function nc1Drives() {
  /* --- WG face (WgEngine direct, controllers.wireguard) --- */
  {
    resetS();
    window.ember.fetchText = async () => ({ ok: true, text: 'x' });
    const wg = CTRLS.wireguard;
    ok(!!wg, 'NC-1 harness: wireguard face present');
    if (wg) {
      wg.proofRetryMs = 400; wg.proofRetryPauseMs = 40;
      await wg.start('nc1-conf', 'nc1prof');
      ok(wg.running === true, 'NC-1 WG: the initial start connects');
      let releaseStop = null, stopGateArmed = true;
      const gateP = new Promise((r) => { releaseStop = r; });
      const origCall = window.ember.call;
      window.ember.call = async (m, p) => {
        if (m === 'wg.stop' && stopGateArmed) await gateP;
        return origCall(m, p);
      };
      let stopSettled = false;
      const stopP = wg.stop();
      stopP.then(() => { stopSettled = true; }, () => { stopSettled = true; });
      await sleep(40);   // the stop is inside its teardown window (wg.stop gated)
      const startP = wg.start('nc1-conf', 'nc1prof');
      startP.catch(() => {});
      await sleep(60);
      const startsDuringWindow = S.svcCalls.filter((c) => c.method === 'wg.start').length;
      ok(startsDuringWindow === 1 && !stopSettled,
        'NC-1 WG: a start issued DURING the stop window does not begin (no wg.start) until the stop settles',
        'wg.starts during window=' + startsDuringWindow + ' stopSettled=' + stopSettled);
      releaseStop();
      await stopP;
      let startErr = null;
      await startP.then(() => {}, (e) => { startErr = e; });
      window.ember.call = origCall; stopGateArmed = false;
      ok(!startErr, 'NC-1 WG: the chained start completes without error', startErr && startErr.message);
      const lastStart = S.svcCalls.filter((c) => c.method === 'wg.start').pop();
      const stopsAfterStart = lastStart
        ? S.svcCalls.filter((c) => c.method === 'wg.stop' && c.seq > lastStart.seq) : [1];
      ok(!!lastStart && stopsAfterStart.length === 0,
        'NC-1 WG: no wg.stop lands after the chained start\'s wg.start');
      ok(wg.running === true && EC.engineState.get('wireguard') === 'Connected',
        'NC-1 WG: the final state is the start\'s (Connected)',
        'word=' + EC.engineState.get('wireguard') + ' running=' + wg.running);
      await wg.stop().catch(() => {});
    }
  }

  /* --- WarpProfile face (WarpProfileEngine.disconnect/connect) --- */
  {
    resetS();
    window.ember.fetchText = async () => ({ ok: true, text: 'x' });
    const warp = CTRLS.warp;
    warp.wg.proofRetryMs = 400; warp.wg.proofRetryPauseMs = 40;
    await warp.connect();
    ok(warp.wg.running === true, 'NC-1 WarpProfile: the initial connect connects');
    let releaseStop = null, stopGateArmed = true;
    const gateP = new Promise((r) => { releaseStop = r; });
    const origCall = window.ember.call;
    window.ember.call = async (m, p) => {
      if (m === 'wg.stop' && stopGateArmed) await gateP;
      return origCall(m, p);
    };
    let discSettled = false;
    const discP = warp.disconnect();
    discP.then(() => { discSettled = true; }, () => { discSettled = true; });
    await sleep(40);   // the disconnect is inside its teardown window (wg.stop gated)
    const connP = warp.connect();
    connP.catch(() => {});
    await sleep(60);
    const startsDuringWindow = S.svcCalls.filter((c) => c.method === 'wg.start').length;
    ok(startsDuringWindow === 1 && !discSettled,
      'NC-1 WarpProfile: a connect issued DURING the disconnect window does not begin (no wg.start) until the disconnect settles',
      'wg.starts during window=' + startsDuringWindow + ' discSettled=' + discSettled);
    releaseStop();
    await discP;
    let connErr = null;
    await connP.then(() => {}, (e) => { connErr = e; });
    window.ember.call = origCall; stopGateArmed = false;
    ok(!connErr, 'NC-1 WarpProfile: the chained connect completes without error', connErr && connErr.message);
    const lastStart = S.svcCalls.filter((c) => c.method === 'wg.start').pop();
    const stopsAfterStart = lastStart
      ? S.svcCalls.filter((c) => c.method === 'wg.stop' && c.seq > lastStart.seq) : [1];
    ok(!!lastStart && stopsAfterStart.length === 0,
      'NC-1 WarpProfile: no wg.stop lands after the chained connect\'s wg.start');
    ok(warp.wg.running === true && EC.engineState.get('warp') === 'Connected',
      'NC-1 WarpProfile: the final state is the connect\'s (Connected)',
      'word=' + EC.engineState.get('warp') + ' running=' + warp.wg.running);
    await warp.disconnect().catch(() => {});
  }
}

(async () => {
  await loopbackProbeChecks();
  await w2ManagerCapChecks();
  await w2Drives();
  await c2Drives();
  await nc1Drives();
  console.log('---');
  console.log(count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('suite crashed: ' + (e && e.stack || e)); process.exit(2); });
