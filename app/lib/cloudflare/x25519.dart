/// Build 2175 (component 2): X25519 (RFC 7748) in pure Dart.
///
/// The WARP registration needs a WireGuard-compatible Curve25519
/// keypair; the donor uses TweetNaCl (`WarpCrypto.generateKeyPair`).
/// pointycastle 3.9.1 (the tree's crypto dependency) has no X25519,
/// so this is a small, auditable Montgomery-ladder implementation over
/// BigInt, pinned by the RFC 7748 §5.2 test vector in
/// test/build2175_cloudflare_test.dart. One keypair per registration —
/// speed is irrelevant here; correctness is everything.
library;

import 'dart:math' show Random;
import 'dart:typed_data';

final BigInt _p = (BigInt.one << 255) - BigInt.from(19);
final BigInt _a24 = BigInt.from(121665);

BigInt _clamp(Uint8List scalar) {
  final bytes = Uint8List.fromList(scalar);
  bytes[0] &= 248;
  bytes[31] &= 127;
  bytes[31] |= 64;
  var v = BigInt.zero;
  for (var i = 31; i >= 0; i--) {
    v = (v << 8) | BigInt.from(bytes[i]);
  }
  return v;
}

BigInt _decodeLittleEndian(Uint8List bytes) {
  var v = BigInt.zero;
  for (var i = bytes.length - 1; i >= 0; i--) {
    v = (v << 8) | BigInt.from(bytes[i]);
  }
  return v;
}

Uint8List _encodeLittleEndian(BigInt v) {
  final out = Uint8List(32);
  var x = v;
  for (var i = 0; i < 32; i++) {
    out[i] = (x & BigInt.from(0xff)).toInt();
    x >>= 8;
  }
  return out;
}

/// X25519 scalar multiplication: `scalar * u`, both 32-byte
/// little-endian encodings. [u] defaults to the base point (9).
Uint8List x25519(Uint8List scalar, [Uint8List? u]) {
  final k = _clamp(scalar);
  final uCoord = _decodeLittleEndian(u ?? Uint8List.fromList([9, ...List.filled(31, 0)]));
  var x1 = uCoord % _p;
  var x2 = BigInt.one;
  var z2 = BigInt.zero;
  var x3 = uCoord % _p;
  var z3 = BigInt.one;
  var swap = 0;
  for (var t = 254; t >= 0; t--) {
    final bit = ((k >> t) & BigInt.one).toInt();
    swap ^= bit;
    if (swap == 1) {
      var tmp = x2; x2 = x3; x3 = tmp;
      tmp = z2; z2 = z3; z3 = tmp;
    }
    swap = bit;
    final a = (x2 + z2) % _p;
    final aa = (a * a) % _p;
    final b = (x2 - z2) % _p;
    final bb = (b * b) % _p;
    final e = (aa - bb) % _p;
    final c = (x3 + z3) % _p;
    final d = (x3 - z3) % _p;
    final da = (d * a) % _p;
    final cb = (c * b) % _p;
    x3 = ((da + cb) * (da + cb)) % _p;
    z3 = (x1 * ((da - cb) * (da - cb))) % _p;
    x2 = (aa * bb) % _p;
    z2 = (e * (aa + _a24 * e)) % _p;
  }
  if (swap == 1) {
    final tmp = x2; x2 = x3; x3 = tmp;
    final tmp2 = z2; z2 = z3; z3 = tmp2;
  }
  final inv = z2.modInverse(_p);
  return _encodeLittleEndian((x2 * inv) % _p);
}

/// A WireGuard-compatible keypair: 32 random bytes (left unclamped on
/// the wire, as WireGuard expects) and its X25519 public key.
({Uint8List privateKey, Uint8List publicKey}) generateX25519KeyPair([Random? random]) {
  final rng = random ?? Random.secure();
  final priv = Uint8List(32);
  for (var i = 0; i < 32; i++) {
    priv[i] = rng.nextInt(256);
  }
  return (privateKey: priv, publicKey: x25519(priv));
}
