'use strict';
/* BUILD 2053 (WARP W1) — wg-probe: the REAL WireGuard
 * handshake probe for the WARP face, a faithful port of
 * src2's app/lib/xray/wg_probe.dart (build 2098). A genuine
 * handshake initiation is built from the profile's own keys
 * (plus its AmneziaWG pre-packets), sent over UDP; an
 * endpoint counts only when it answers with a handshake
 * response whose MAC verifies AND whose encrypted empty
 * payload decrypts under the completed Noise chain — the
 * same proof the tunnel itself needs.
 *
 * Crypto: Noise IKpsk2, Blake2s (RFC 7693 — implemented in
 * pure JS below: Node/Electron's BoringSSL does NOT expose
 * Blake2s, so it is never assumed from crypto), X25519
 * (RFC 7748 via Node crypto's X25519 — BoringSSL clamps
 * exactly as the RFC requires), ChaCha20-Poly1305 (Node
 * crypto). The Blake2s and the packet composition are
 * pinned by the RFC/reference vectors in
 * electron/tools/repair2053-warp-stub-test.cjs (the same
 * vectors that pin the Dart original in build2098_test).
 *
 * Pure CJS, NO Electron imports. The host's WgManager
 * exposes this as the wg.probe verb.
 *
 * Params shape (renderer → host):
 *   { privateKey, peerPublicKey, preSharedKey?,
 *     junk: {jc, jmin, jmax} | null,
 *     signaturePackets?: [dsl…] (AWG I1–I5),
 *     controlledPackets?: [dsl…] (AWG J1–J3),
 *     s1?, s2?, h1?, h2?,
 *     candidates: ['host:port', …] }
 * Keys are the profile's stored base64 (32 bytes decoded);
 * a bad key throws before any packet is sent. */
const crypto = require('crypto');
const dgram = require('dgram');
const dns = require('dns');

/* ------------------------------------------------ Blake2s (RFC 7693) */
const BLAKE2S_IV = [
  0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A,
  0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19,
];
const BLAKE2S_SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
];
const rotr32 = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;

function blake2sCompress(h, block, t, last) {
  const m = new Uint32Array(16);
  for (let i = 0; i < 16; i++) m[i] = block.readUInt32LE(i * 4);
  const v = new Uint32Array(16);
  v.set(h.subarray(0, 8), 0);
  v.set(BLAKE2S_IV, 8);
  v[12] ^= t % 4294967296;
  v[13] ^= Math.floor(t / 4294967296);
  if (last) v[14] ^= 0xFFFFFFFF;
  const g = (a, b, c, d, x, y) => {
    v[a] = (v[a] + v[b] + x) >>> 0;
    v[d] = rotr32(v[d] ^ v[a], 16);
    v[c] = (v[c] + v[d]) >>> 0;
    v[b] = rotr32(v[b] ^ v[c], 12);
    v[a] = (v[a] + v[b] + y) >>> 0;
    v[d] = rotr32(v[d] ^ v[a], 8);
    v[c] = (v[c] + v[d]) >>> 0;
    v[b] = rotr32(v[b] ^ v[c], 7);
  };
  for (let round = 0; round < 10; round++) {
    const s = BLAKE2S_SIGMA[round];
    g(0, 4, 8, 12, m[s[0]], m[s[1]]);
    g(1, 5, 9, 13, m[s[2]], m[s[3]]);
    g(2, 6, 10, 14, m[s[4]], m[s[5]]);
    g(3, 7, 11, 15, m[s[6]], m[s[7]]);
    g(0, 5, 10, 15, m[s[8]], m[s[9]]);
    g(1, 6, 11, 12, m[s[10]], m[s[11]]);
    g(2, 7, 8, 13, m[s[12]], m[s[13]]);
    g(3, 4, 9, 14, m[s[14]], m[s[15]]);
  }
  for (let i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
}

/* blake2s(data, {key, outLen}) — one-shot, exactly the
 * Dart original's block accounting: a keyed hash feeds the
 * padded 64-byte key block first and the byte counter
 * counts all 64 of it even when it is also the final
 * block. */
function blake2s(data, opts) {
  opts = opts || {};
  const key = opts.key || null;
  const outLen = opts.outLen || 32;
  const h = Uint32Array.from(BLAKE2S_IV);
  h[0] ^= 0x01010000 ^ ((key ? key.length : 0) << 8) ^ outLen;
  const blocks = [];   // [blockBuffer, realBytes]
  if (key) {
    const kb = Buffer.alloc(64);
    Buffer.from(key).copy(kb, 0);
    blocks.push([kb, 64]);
  }
  const buf = Buffer.from(data || []);
  let offset = 0;
  while (offset < buf.length) {
    const block = Buffer.alloc(64);
    const take = Math.min(64, buf.length - offset);
    buf.copy(block, 0, offset, offset + take);
    blocks.push([block, take]);
    offset += take;
  }
  if (!blocks.length) blocks.push([Buffer.alloc(64), 0]);
  let t = 0;
  for (let i = 0; i < blocks.length; i++) {
    const isLast = i === blocks.length - 1;
    t += isLast ? blocks[i][1] : 64;
    blake2sCompress(h, blocks[i][0], t, isLast);
  }
  const full = Buffer.alloc(32);
  for (let i = 0; i < 8; i++) full.writeUInt32LE(h[i], i * 4);
  return full.subarray(0, outLen);
}
const blake2s256 = (data) => blake2s(data);

/* HMAC with Blake2s-256 (block size 64). */
function hmacBlake2s(key, data) {
  let k = Buffer.from(key);
  if (k.length > 64) k = blake2s256(k);
  const inner = Buffer.alloc(64, 0x36);
  const outer = Buffer.alloc(64, 0x5C);
  for (let i = 0; i < k.length; i++) { inner[i] ^= k[i]; outer[i] ^= k[i]; }
  return blake2s256(Buffer.concat([outer, blake2s256(Buffer.concat([inner, Buffer.from(data)]))]));
}

/* WireGuard's HKDF steps (HMAC-Blake2s): KDF1/2/3 —
 * returns 32*n bytes (t1 | t2 | t3 prefixes). */
function kdfStep(chainKey, input, n) {
  const t0 = hmacBlake2s(chainKey, input);
  let t = hmacBlake2s(t0, Buffer.from([1]));
  if (n === 1) return t;
  const parts = [t];
  t = hmacBlake2s(t0, Buffer.concat([t, Buffer.from([2])]));
  parts.push(t);
  if (n === 2) return Buffer.concat(parts);
  t = hmacBlake2s(t0, Buffer.concat([t, Buffer.from([3])]));
  parts.push(t);
  return Buffer.concat(parts);
}

/* ------------------------------------------------ X25519 (RFC 7748 via Node crypto) */
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
function x25519PrivateKeyObject(priv32) {
  return crypto.createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(priv32)]),
    format: 'der', type: 'pkcs8',
  });
}
function x25519PublicKeyObject(pub32) {
  return crypto.createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, Buffer.from(pub32)]),
    format: 'der', type: 'spki',
  });
}
function x25519(scalar32, u32) {
  return crypto.diffieHellman({
    privateKey: x25519PrivateKeyObject(scalar32),
    publicKey: x25519PublicKeyObject(u32),
  });
}
function x25519Public(private32) {
  const jwk = crypto.createPublicKey(x25519PrivateKeyObject(private32)).export({ format: 'jwk' });
  return Buffer.from(jwk.x, 'base64url');
}

/* ------------------------------------------------ ChaCha20-Poly1305 AEAD */
function aeadSeal(key, nonce12, plaintext, aad) {
  const c = crypto.createCipheriv('chacha20-poly1305', Buffer.from(key), Buffer.from(nonce12), { authTagLength: 16 });
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(Buffer.from(plaintext)), c.final()]);
  return Buffer.concat([ct, c.getAuthTag()]);
}
/* Opens an AEAD seal; null when the tag does not verify. */
function aeadOpen(key, nonce12, ciphertext, aad) {
  const buf = Buffer.from(ciphertext);
  if (buf.length < 16) return null;
  try {
    const d = crypto.createDecipheriv('chacha20-poly1305', Buffer.from(key), Buffer.from(nonce12), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(buf.subarray(buf.length - 16));
    return Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]);
  } catch { return null; }
}
const zeroNonce = () => Buffer.alloc(12);

/* ------------------------------------------------ AWG DSL + pre-packets */
/* buildAwgDslPacket — one signature packet from an AWG 2.0
 * DSL value, mirroring amneziawg-go's tag parser exactly as
 * the Dart port does: <b 0x…> fixed hex, <r N> N random
 * bytes (≤1000), <t> 8-byte BE Unix time, <c> 8-byte BE
 * counter, <wt N> wait ms (≤5000, no bytes). Anything else
 * throws. rnd: (n) => Buffer of n random bytes. */
/* BUILD 2058 (L-4): total caps for the DSL parser.
 * MAX_DSL_HEX_BYTES (4096) bounds the SUM of all <b> hex
 * literals in one packet; MAX_DSL_WAIT_MS (30000) bounds the
 * CUMULATIVE <wt> waits in one packet. Legitimate AWG
 * signatures are far inside both: signature packets are
 * small fixed headers (tens of bytes) and per-tag <wt> is
 * already capped at 5000 ms with only a handful of tags in
 * real I1-I5/J1-J3 values. Without these, a crafted imported
 * profile could force a huge allocation or a long
 * pre-probe wait. */
const MAX_DSL_HEX_BYTES = 4096;
const MAX_DSL_WAIT_MS = 30000;
function buildAwgDslPacket(dsl, opts) {
  opts = opts || {};
  const rnd = opts.randomBytes || ((n) => crypto.randomBytes(n));
  const counter = opts.counter || 0;
  const nowMs = opts.nowMs != null ? opts.nowMs : Date.now();
  const parts = [];
  let waitBefore = 0;
  let hexBytesTotal = 0;
  let rest = String(dsl || '').trim();
  if (!rest) throw new Error('empty signature value');
  while (rest.length) {
    if (rest[0] !== '<') throw new Error('expected a <tag>: ' + dsl);
    const close = rest.indexOf('>');
    if (close < 0) throw new Error('unterminated tag: ' + dsl);
    const tag = rest.slice(1, close).trim();
    rest = rest.slice(close + 1);
    const sp = tag.search(/\s/);
    const name = sp < 0 ? tag : tag.slice(0, sp);
    const param = sp < 0 ? '' : tag.slice(sp + 1).trim();
    if (name === 'b') {
      if (!/^0x/i.test(param)) throw new Error('<b> needs a 0x hex value: ' + dsl);
      let hex = param.slice(2);
      if (hex.length % 2) hex = '0' + hex;
      if (!/^[0-9a-fA-F]*$/.test(hex)) throw new Error('<b> value is not hex: ' + dsl);
      hexBytesTotal += hex.length / 2;
      if (hexBytesTotal > MAX_DSL_HEX_BYTES) throw new Error('<b> hex literals exceed the total ' + MAX_DSL_HEX_BYTES + '-byte cap: ' + dsl);
      parts.push(Buffer.from(hex, 'hex'));
    } else if (name === 'r') {
      const n = parseInt(param, 10);
      if (!Number.isFinite(n) || n < 0 || n > 1000 || String(n) !== param) throw new Error('<r> needs a size up to 1000: ' + dsl);
      parts.push(rnd(n));
    } else if (name === 't') {
      if (param) throw new Error('<t> takes no parameter: ' + dsl);
      const b = Buffer.alloc(8);
      b.writeBigUInt64BE(BigInt(Math.floor(nowMs / 1000)), 0);
      parts.push(b);
    } else if (name === 'c') {
      if (param) throw new Error('<c> takes no parameter: ' + dsl);
      const b = Buffer.alloc(8);
      b.writeBigUInt64BE(BigInt(counter), 0);
      parts.push(b);
    } else if (name === 'wt') {
      const n = parseInt(param, 10);
      if (!Number.isFinite(n) || n < 0 || n > 5000 || String(n) !== param) throw new Error('<wt> needs up to 5000 ms: ' + dsl);
      waitBefore += n;
      if (waitBefore > MAX_DSL_WAIT_MS) throw new Error('<wt> waits exceed the cumulative ' + MAX_DSL_WAIT_MS + ' ms cap: ' + dsl);
    } else {
      throw new Error('unknown tag <' + name + '>: ' + dsl);
    }
  }
  return { bytes: Buffer.concat(parts), waitBefore };
}

/* 2053 fix round (W2): junk-parameter caps. A crafted
 * imported AWG profile must not be able to make the host
 * allocate unbounded memory: jc (packet COUNT) and every
 * per-packet size (jmin/jmax, S1, S2) are clamped to the
 * same bound class this file's DSL path already applies —
 * <r> caps a random-byte run at 1000 (and <wt> at 5000 ms);
 * the junk path now applies MAX_JUNK_BYTES = 1000 to each
 * packet size and MAX_JUNK_COUNT = 1000 to the count.
 * Legit profiles are far inside (the minted WARP shape is
 * jc 5, sizes 40–70). */
const MAX_JUNK_COUNT = 1000;
const MAX_JUNK_BYTES = 1000;
function clampBoundedInt(v, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, max);
}

/* awgPrePackets(params, rnd) — the junk/signature
 * datagrams that precede an initiation, in the bundled
 * engine's send order (the Dart awgPrePackets): the I1–I5
 * signature packets when any is set, else the J1–J3
 * controlled-junk packets, then jc junk packets of random
 * sizes in [jmin, jmax). Empty when the profile carries no
 * junk parameters at all. rnd: {bytes(n), int(bound)}. */
function awgPrePackets(params, rnd) {
  rnd = rnd || defaultRnd();
  const out = [];
  const nowMs = Date.now();
  let counter = 0;
  const specials = (params.signaturePackets || []).map((v) => String(v || ''));
  const controlled = (params.controlledPackets || []).map((v) => String(v || ''));
  const source = specials.some((v) => v.length) ? specials : controlled;
  for (const dsl of source) {
    if (!dsl) continue;
    out.push(buildAwgDslPacket(dsl, { randomBytes: rnd.bytes, counter: counter++, nowMs }));
  }
  const junk = params.junk || null;
  const jc = junk ? clampBoundedInt(junk.jc, MAX_JUNK_COUNT) : 0;
  const jmin = junk ? clampBoundedInt(junk.jmin, MAX_JUNK_BYTES) : 0;
  let jmax = junk ? clampBoundedInt(junk.jmax, MAX_JUNK_BYTES) : 0;
  if (jc > 0) {
    if (jmax <= jmin) jmax = jmin + 1;   // the engine's own guard
    for (let i = 0; i < jc; i++) {
      const size = jmin + rnd.int(jmax - jmin);
      out.push({ bytes: rnd.bytes(size), waitBefore: 0 });
    }
  }
  return out;
}
function defaultRnd() {
  return {
    bytes: (n) => crypto.randomBytes(n),
    int: (bound) => crypto.randomInt(bound),
  };
}

/* ------------------------------------------------ Handshake */
function decodeKey(stored, label) {
  const v = String(stored || '').trim();
  let bytes;
  try { bytes = Buffer.from(v, 'base64'); } catch { bytes = null; }
  if (!bytes || bytes.length !== 32) {
    throw new Error('not a WireGuard key (' + (label || 'key') + '): a WireGuard key is 32 bytes, base64');
  }
  return bytes;
}
function tai64n(nowMs) {
  const out = Buffer.alloc(12);
  /* TAI64N per the WireGuard spec (wireguard-go tai64n):
   * seconds carry the +10 s TAI offset on top of the 2^62
   * TAI64 base — 2053 fix round (review note N2): the Dart
   * original omitted the +10 and the port inherited it. */
  const seconds = BigInt(Math.floor(nowMs / 1000)) + (1n << 62n) + 10n;
  out.writeBigUInt64BE(seconds, 0);
  out.writeUInt32BE(((nowMs % 1000) * 1000000) >>> 0, 8);
  return out;
}
const wgHash = (data) => blake2s256(data);
const macKey = (label, publicKey) => blake2s256(Buffer.concat([Buffer.from(label, 'utf8'), Buffer.from(publicKey)]));

/* buildInitiation(params, opts) → { prePackets, datagram,
 * senderIndex, chainKey, hash, ephemeralPrivate } — the
 * Dart buildWgInitiation, step for step. opts may inject
 * { randomBytes, randInt, ephemeralPrivate, senderIndex,
 * nowMs } for tests. */
function buildInitiation(params, opts) {
  opts = opts || {};
  const rnd = {
    bytes: opts.randomBytes || ((n) => crypto.randomBytes(n)),
    int: opts.randInt || ((bound) => crypto.randomInt(bound)),
  };
  const privateKey = decodeKey(params.privateKey, 'privateKey');
  const peerPublic = decodeKey(params.peerPublicKey, 'peerPublicKey');
  const staticPublic = x25519Public(privateKey);

  let chainKey = wgHash(Buffer.from('Noise_IKpsk2_25519_ChaChaPoly_BLAKE2s', 'utf8'));
  let hash = wgHash(Buffer.concat([chainKey, Buffer.from('WireGuard v1 zx2c4 Jason@zx2c4.com', 'utf8')]));
  hash = wgHash(Buffer.concat([hash, peerPublic]));

  const ephemeralPrivate = opts.ephemeralPrivate ? Buffer.from(opts.ephemeralPrivate) : rnd.bytes(32);
  const ephemeralPublic = x25519Public(ephemeralPrivate);
  hash = wgHash(Buffer.concat([hash, ephemeralPublic]));
  // Noise's mixKey: the chain key is keyed with the
  // ephemeral PUBLIC key (a KDF1 step) before the DH step.
  chainKey = kdfStep(chainKey, ephemeralPublic, 1);
  let kdf = kdfStep(chainKey, x25519(ephemeralPrivate, peerPublic), 2);
  chainKey = kdf.subarray(0, 32);
  const encStatic = aeadSeal(kdf.subarray(32, 64), zeroNonce(), staticPublic, hash);
  hash = wgHash(Buffer.concat([hash, encStatic]));
  kdf = kdfStep(chainKey, x25519(privateKey, peerPublic), 2);
  chainKey = Buffer.from(kdf.subarray(0, 32));
  /* Noise IKpsk2 PSK step — 2053 fix round (C1). The spec
   * (wireguard-go ConsumeMessageInitiation) mixes the
   * preshared key into the chain BEFORE the timestamp is
   * sealed: chainKey, tau, temp = KDF3(chainKey, psk);
   * hash = HASH(hash, tau); the timestamp is sealed with
   * temp. psk is the profile's preshared key, or 32 zero
   * bytes when it has none — KDF3 runs either way (a zero
   * PSK still transforms the chain). The pre-fix module
   * sealed the timestamp with the static-DH KDF2 key, so
   * no spec-conformant responder could ever open it. */
  const pskKdf = kdfStep(chainKey, pskOf(params), 3);
  chainKey = Buffer.from(pskKdf.subarray(0, 32));
  hash = wgHash(Buffer.concat([hash, pskKdf.subarray(32, 64)]));
  const timestamp = tai64n(opts.nowMs != null ? opts.nowMs : Date.now());
  const encTimestamp = aeadSeal(pskKdf.subarray(64, 96), zeroNonce(), timestamp, hash);
  hash = wgHash(Buffer.concat([hash, encTimestamp]));

  const senderIndex = opts.senderIndex != null ? opts.senderIndex : (rnd.int(0xFFFFFFFE) + 1);
  // The type field: H1 replaces it when the profile sets a
  // magic header above 4 (the engine's own rule).
  const h1 = parseInt(params.h1, 10) || 0;
  const type = h1 > 4 ? h1 : 1;
  const packet = Buffer.alloc(148);
  packet.writeUInt32LE(type >>> 0, 0);
  packet.writeUInt32LE(senderIndex >>> 0, 4);
  ephemeralPublic.copy(packet, 8);
  encStatic.copy(packet, 40);
  encTimestamp.copy(packet, 88);
  // mac1 is KEYED Blake2s-128; its key label is the 8-byte
  // padded "mac1----" (noise-protocol.go's WGLabelMAC1).
  const mac1 = blake2s(packet.subarray(0, 116), {
    key: macKey('mac1----', peerPublic), outLen: 16,
  });
  mac1.copy(packet, 116);
  // mac2 stays zero (no cookie).

  // S1 junk bytes precede the packet on the wire (W2-capped).
  const s1 = clampBoundedInt(params.s1, MAX_JUNK_BYTES);
  const datagram = s1 > 0 ? Buffer.concat([rnd.bytes(s1), packet]) : packet;
  return {
    prePackets: awgPrePackets(params, rnd),
    datagram,
    senderIndex,
    chainKey: Buffer.from(chainKey),
    hash: Buffer.from(hash),
    ephemeralPrivate: Buffer.from(ephemeralPrivate),
  };
}

/* verifyResponse(params, initiation, datagram) → the
 * responder's sender index, or null. The Dart
 * verifyWgResponse: strips the profile's S2 junk prefix,
 * checks the type (2, or the profile's H2 magic), the
 * receiver index, mac1, and — decisively — decrypts the
 * response's encrypted empty payload under the completed
 * Noise chain. */
/* pskOf(params) — the profile's preshared key decoded, or
 * 32 zero bytes when the profile carries none. Noise
 * IKpsk2 mixes it via KDF3 either way. */
function pskOf(params) {
  return params && params.preSharedKey
    ? decodeKey(params.preSharedKey, 'preSharedKey')
    : Buffer.alloc(32);
}

function verifyResponse(params, initiation, datagram) {
  const s2 = clampBoundedInt(params && params.s2, MAX_JUNK_BYTES);
  const buf = Buffer.from(datagram || []);
  if (buf.length !== s2 + 92) return null;
  const packet = buf.subarray(s2, s2 + 92);
  const h2 = parseInt(params.h2, 10) || 0;
  const type = packet.readUInt32LE(0);
  if (type !== 2 && !(h2 > 4 && type === (h2 >>> 0))) return null;
  const receiverIndex = packet.readUInt32LE(8);
  if (receiverIndex !== initiation.senderIndex) return null;
  const privateKey = decodeKey(params.privateKey, 'privateKey');
  const staticPublic = x25519Public(privateKey);
  const mac1 = blake2s(packet.subarray(0, 60), {
    key: macKey('mac1----', staticPublic), outLen: 16,
  });
  for (let i = 0; i < 16; i++) if (packet[60 + i] !== mac1[i]) return null;
  // Complete the Noise chain and open the empty payload.
  const respEphemeral = packet.subarray(12, 44);
  const encEmpty = packet.subarray(44, 60);
  let hash = wgHash(Buffer.concat([initiation.hash, respEphemeral]));
  // The responder's mixKey step (see buildInitiation).
  const mixedChain = kdfStep(initiation.chainKey, respEphemeral, 1);
  let kdf = kdfStep(mixedChain, x25519(initiation.ephemeralPrivate, respEphemeral), 2);
  let chainKey = kdf.subarray(0, 32);
  kdf = kdfStep(chainKey, x25519(privateKey, respEphemeral), 2);
  chainKey = kdf.subarray(0, 32);
  kdf = kdfStep(chainKey, pskOf(params), 3);
  hash = wgHash(Buffer.concat([hash, kdf.subarray(32, 64)]));
  const opened = aeadOpen(kdf.subarray(64, 96), zeroNonce(), encEmpty, hash);
  if (opened === null || opened.length !== 0) return null;
  return packet.readUInt32LE(4);
}

/* ------------------------------------------------ Scanning */
const PROBE_TIMEOUT_MS = 1500;
const SCAN_CONCURRENCY = 24;

function parseEndpoint(endpoint) {
  const s = String(endpoint || '').trim();
  const i = s.lastIndexOf(':');
  if (i <= 0 || i === s.length - 1) return null;
  const port = parseInt(s.slice(i + 1), 10);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) return null;
  return { host: s.slice(0, i), port };
}
const isIpv4 = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
function resolveHost(host) {
  if (isIpv4(host)) return Promise.resolve(host);
  return new Promise((resolve, reject) => {
    dns.lookup(host, { family: 4 }, (err, address) => (err ? reject(err) : resolve(address)));
  });
}
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/* probeOne(params, endpoint, opts) → {endpoint,
 * handshakeMs} | null. One UDP socket, the pre-packets,
 * the initiation, and a wait for the VERIFIED response;
 * the RTT is measured initiation-send → verified-response
 * receipt, as in the Dart scanner. Hostname candidates are
 * resolved before probing. opts: {timeoutMs, buildOpts,
 * resolve} seams for tests. */
async function probeOne(params, endpoint, opts) {
  opts = opts || {};
  const timeoutMs = opts.timeoutMs || PROBE_TIMEOUT_MS;
  const parsed = parseEndpoint(endpoint);
  if (!parsed) return null;
  /* BUILD 2056 (WS-B, B4): the DNS phase is bounded by its
   * OWN deadline, armed at probeOne entry — before/
   * independent of DNS resolution. The pre-2056 shape
   * awaited resolveHost BEFORE the promise (and its timer)
   * existed, so one hung dns.lookup hung the probe — and
   * with it the whole scan verb, which has no IPC timeout —
   * forever (2055-warp-scan-diagnosis E8). A lookup that
   * loses the race is ignored (the settled flag), and no
   * socket is ever created for it.
   * BUILD 2056 (adversarial round 2, L1): the B4 fix's first
   * shape ran ONE timer over DNS + the AWG pre-packet waits
   * (<wt N>, up to 5000 ms) + the response wait, so a
   * wait-carrying profile's response window shrank by its
   * own waits versus pre-2056. Now the phases carry their
   * own budgets: the DNS deadline above, and the response
   * timer (timeoutMs) armed AFTER resolution + pre-packets,
   * exactly where pre-2056 armed it — a wait-carrying probe
   * keeps its full response window, and a hung lookup still
   * settles the probe inside the DNS deadline.
   * BUILD 2056 (WS-B, B3): opts.cancelCtx ({cancelled,
   * sockets:Set}) is the scan-cancel seam — the live socket
   * registers in the set, and an external close (the manager's
   * probeCancel) settles the probe promptly via the 'close'
   * handler below. */
  return new Promise((resolve) => {
    let settled = false;
    let socket = null;
    let timer = null;        // the response timer — armed after resolution + pre-packets
    const cancelCtx = opts.cancelCtx || null;
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(dnsTimer);
      if (timer) clearTimeout(timer);
      if (cancelCtx && socket) { try { cancelCtx.sockets.delete(socket); } catch {} }
      if (socket) { try { socket.close(); } catch {} }
      resolve(v);
    };
    const dnsTimer = setTimeout(() => done(null), timeoutMs);
    (async () => {
      let ip;
      try { ip = await (opts.resolve || resolveHost)(parsed.host); } catch { return done(null); }
      if (settled) return;   // the DNS deadline won the race — the late lookup is ignored
      clearTimeout(dnsTimer);   // resolution landed inside its deadline; the response timer owns the rest
      if (!ip) return done(null);
      if (cancelCtx && cancelCtx.cancelled) return done(null);
      let initiation;
      try { initiation = buildInitiation(params, opts.buildOpts); } catch { return done(null); }
      let startedAt = Date.now();
      socket = dgram.createSocket('udp4');
      if (cancelCtx) cancelCtx.sockets.add(socket);
      socket.on('error', () => done(null));
      socket.on('close', () => done(null));
      socket.on('message', (msg, rinfo) => {
      /* 2053 fix round (W1): only a datagram FROM the probed
       * target with the response shape that also verifies
       * may settle the probe. Anything else — stray noise, a
       * spoofed junk packet, a cookie reply (type 3), another
       * candidate's response — is IGNORED and the wait
       * continues to the timeout budget. The pre-fix handler
       * settled null on the first datagram of any kind. */
      if (typeof opts.onDatagram === 'function') {
        try {
          opts.onDatagram({
            endpoint: String(endpoint),
            from: String(rinfo.address) + ':' + rinfo.port,
            length: msg.length,
            type: msg.length >= 4 ? msg.readUInt32LE(0) : -1,
          });
        } catch { /* diagnostics never break the probe */ }
      }
      let verified = null;
      try {
        verified = decideProbeDatagram(params, initiation, msg, rinfo, { address: ip, port: parsed.port });
      } catch { verified = null; }
        if (verified === null) return;
        done({ endpoint: String(endpoint), handshakeMs: Date.now() - startedAt });
      });
      try {
        for (const pre of initiation.prePackets) {
          if (pre.waitBefore > 0) await sleepMs(pre.waitBefore);
          await new Promise((res, rej) => socket.send(pre.bytes, parsed.port, ip, (e) => (e ? rej(e) : res())));
        }
        startedAt = Date.now();
        /* BUILD 2056 (round 2, L1): the response timer arms
         * HERE — after resolution and the pre-packets, as
         * pre-2056 armed it — so the AWG waits never eat
         * into the response window. */
        timer = setTimeout(() => done(null), timeoutMs);
        socket.send(initiation.datagram, parsed.port, ip, (e) => { if (e) done(null); });
      } catch { done(null); }
    })();
  });
}

/* decideProbeDatagram(params, initiation, msg, rinfo,
 * target) → the responder's sender index when this datagram
 * may settle the probe, else null (ignore it and keep
 * waiting). PURE (no sockets) so the suite can pin it
 * without UDP — 2053 fix round (W1). Accept requires ALL
 * of: the datagram came from the probed target (rinfo
 * address+port match the resolved target), it has the
 * handshake-response shape (exact length s2+92, type 2 or
 * the profile's H2 magic), and verifyResponse's full
 * cryptographic check passes. */
function decideProbeDatagram(params, initiation, msg, rinfo, target) {
  if (!rinfo || !target) return null;
  if (String(rinfo.address) !== String(target.address)) return null;
  if (Number(rinfo.port) !== Number(target.port)) return null;
  const buf = Buffer.from(msg || []);
  const s2 = clampBoundedInt(params && params.s2, MAX_JUNK_BYTES);
  if (buf.length !== s2 + 92) return null;
  const type = buf.readUInt32LE(s2);
  const h2 = parseInt(params && params.h2, 10) || 0;
  if (type !== 2 && !(h2 > 4 && type === (h2 >>> 0))) return null;
  return verifyResponse(params, initiation, buf);
}

/* sortScanResults — by handshake time, deduped by endpoint
 * (the first — fastest — wins). */
function sortScanResults(results) {
  const byEndpoint = new Map();
  for (const r of results || []) {
    const existing = byEndpoint.get(r.endpoint);
    if (!existing || r.handshakeMs < existing.handshakeMs) byEndpoint.set(r.endpoint, r);
  }
  return [...byEndpoint.values()].sort((a, b) => a.handshakeMs - b.handshakeMs);
}

/* scanEndpoints(params, candidates, opts) → verified
 * [{endpoint, handshakeMs}] sorted by RTT. Bounded-parallel
 * (24-way), 1500 ms per-probe timeout — the Dart
 * WgEndpointScanner's shape. A profile whose keys the
 * engine itself would refuse throws BEFORE any packet is
 * sent (one up-front initiation build validates them).
 * opts: {concurrency, timeoutMs, probeOne, onProgress,
 * cancelCtx}. BUILD 2056 (WS-B, B3): opts.cancelCtx is the
 * per-scan cancel context the host manager holds — workers
 * stop taking new candidates once it is cancelled, and the
 * in-flight probes settle promptly because probeCancel
 * closes their sockets (probeOne's cancelCtx seam). The
 * partial results are returned as-is; the manager marks the
 * scan cancelled. */
async function scanEndpoints(params, candidates, opts) {
  opts = opts || {};
  buildInitiation(params);   // validate up front, as the Dart scanner does
  const list = Array.isArray(candidates) ? candidates : [];
  const probe = opts.probeOne || probeOne;
  const concurrency = Math.max(1, opts.concurrency || SCAN_CONCURRENCY);
  const results = [];
  let done = 0, next = 0;
  async function worker() {
    for (;;) {
      if (opts.cancelCtx && opts.cancelCtx.cancelled) return;
      const i = next++;
      if (i >= list.length) return;
      const r = await probe(params, list[i], opts).catch(() => null);
      done++;
      if (typeof opts.onProgress === 'function') { try { opts.onProgress(done, list.length); } catch {} }
      if (r) results.push(r);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length || 1) }, () => worker()));
  return sortScanResults(results);
}

module.exports = {
  blake2s, blake2s256, hmacBlake2s, kdfStep,
  x25519, x25519Public, aeadSeal, aeadOpen,
  buildAwgDslPacket, awgPrePackets,
  buildInitiation, verifyResponse,
  probeOne, scanEndpoints, sortScanResults,
  decideProbeDatagram,
  parseEndpoint, decodeKey,
  PROBE_TIMEOUT_MS, SCAN_CONCURRENCY,
  MAX_JUNK_COUNT, MAX_JUNK_BYTES,
  MAX_DSL_HEX_BYTES, MAX_DSL_WAIT_MS,
};
