/// Build 2175 (component 2): the MASQUE P-256 key + self-signed
/// certificate — a port of the donor's `WarpIdRelay.selfSigned`
/// (core/warp/WarpIdRelay.kt), which mirrors the aether core's own
/// `generate_masque_keypair`: X.509 v3, serial 0, empty subject and
/// issuer, valid from now for 365 days, the P-256 key, signed with
/// ECDSA-SHA256 by that same key.
///
/// pointycastle supplies the EC keypair and the ECDSA signer; the DER
/// encoding is built by hand here (the donor's `der()` helper, ported
/// verbatim in shape), because no DER library is in the tree.
library;

import 'dart:convert';
import 'dart:math' show Random;
import 'dart:typed_data';

import 'package:pointycastle/export.dart';

const int _certLifetimeDays = 365;

Uint8List _der(int tag, Uint8List content) {
  final out = BytesBuilder();
  out.addByte(tag);
  final n = content.length;
  if (n < 0x80) {
    out.addByte(n);
  } else if (n < 0x100) {
    out.addByte(0x81);
    out.addByte(n);
  } else {
    out.addByte(0x82);
    out.addByte(n >> 8);
    out.addByte(n & 0xff);
  }
  out.add(content);
  return out.takeBytes();
}

Uint8List _derTime(DateTime when) {
  final utc = when.toUtc();
  String two(int v) => v.toString().padLeft(2, '0');
  if (utc.year < 2050) {
    final s = '${two(utc.year % 100)}${two(utc.month)}${two(utc.day)}'
        '${two(utc.hour)}${two(utc.minute)}${two(utc.second)}Z';
    return _der(0x17, Uint8List.fromList(s.codeUnits));
  }
  final s = '${utc.year}${two(utc.month)}${two(utc.day)}'
      '${two(utc.hour)}${two(utc.minute)}${two(utc.second)}Z';
  return _der(0x18, Uint8List.fromList(s.codeUnits));
}

/// OID 1.2.840.10045.4.3.2 (ecdsa-with-SHA256) as a DER AlgorithmIdentifier.
Uint8List _ecdsaSha256Alg() =>
    _der(0x30, _der(0x06, Uint8List.fromList([0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x04, 0x03, 0x02])));

/// OID 1.2.840.10045.2.1 (id-ecPublicKey) + OID 1.2.840.10045.3.1.7 (prime256v1).
Uint8List _ecAlgId() => _der(
      0x30,
      Uint8List.fromList([
        ..._der(0x06, Uint8List.fromList([0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01])),
        ..._der(0x06, Uint8List.fromList([0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07])),
      ]),
    );

Uint8List _integerDer(BigInt v) {
  var bytes = <int>[];
  var x = v;
  while (x > BigInt.zero) {
    bytes.add((x & BigInt.from(0xff)).toInt());
    x >>= 8;
  }
  if (bytes.isEmpty) bytes = [0];
  bytes = bytes.reversed.toList();
  if (bytes[0] & 0x80 != 0) bytes = [0, ...bytes];
  return _der(0x02, Uint8List.fromList(bytes));
}

Uint8List _uncompressedPoint(ECPublicKey pub) {
  final q = pub.Q!;
  final x = _fixed32(q.x!.toBigInteger()!);
  final y = _fixed32(q.y!.toBigInteger()!);
  return Uint8List.fromList([0x04, ...x, ...y]);
}

Uint8List _fixed32(BigInt v) {
  final out = Uint8List(32);
  var x = v;
  for (var i = 31; i >= 0; i--) {
    out[i] = (x & BigInt.from(0xff)).toInt();
    x >>= 8;
  }
  return out;
}

/// SubjectPublicKeyInfo DER for a P-256 public key.
Uint8List spkiDer(ECPublicKey pub) {
  final point = _uncompressedPoint(pub);
  final bitString = Uint8List.fromList([0x00, ...point]);
  return _der(0x30, Uint8List.fromList([..._ecAlgId(), ..._der(0x03, bitString)]));
}

/// PKCS#8 DER for a P-256 private key (what Java's
/// `PrivateKey.getEncoded()` returns, and what the core expects in
/// the TOML `key_pem`).
Uint8List pkcs8Der(ECPrivateKey priv, ECPublicKey pub) {
  final d = _fixed32(priv.d!);
  final inner = _der(
    0x30,
    Uint8List.fromList([
      ..._der(0x02, Uint8List.fromList([1])),
      ..._der(0x04, d),
      // [1] <uncompressed point as a BIT STRING>.
      ..._der(0xA1, _der(0x03, Uint8List.fromList([0x00, ..._uncompressedPoint(pub)]))),
    ]),
  );
  return _der(
    0x30,
    Uint8List.fromList([
      ..._der(0x02, Uint8List.fromList([0])),
      ..._ecAlgId(),
      ..._der(0x04, inner),
    ]),
  );
}

String pem(String type, Uint8List derBytes) {
  final b64 = base64Encode(derBytes);
  final lines = <String>[];
  for (var i = 0; i < b64.length; i += 64) {
    lines.add(b64.substring(i, (i + 64).clamp(0, b64.length)));
  }
  return '-----BEGIN $type-----\n${lines.join('\n')}\n-----END $type-----\n';
}

/// A fresh P-256 keypair + its self-signed certificate (DER), with
/// the PEM forms the identity TOML carries.
class MasqueKeyMaterial {
  MasqueKeyMaterial({
    required this.publicKey,
    required this.privateKey,
    required this.certPem,
    required this.keyPem,
    required this.issuedAtSeconds,
  });

  final ECPublicKey publicKey;
  final ECPrivateKey privateKey;
  final String certPem;
  final String keyPem;

  /// Unix seconds the certificate was issued at (TOML `cert_issued_at`).
  final int issuedAtSeconds;

  /// The public key as SPKI DER, base64 — the MASQUE enrollment body.
  String get publicKeySpkiBase64 => base64Encode(spkiDer(publicKey));
}

MasqueKeyMaterial generateMasqueKeyMaterial({DateTime? now, Random? random}) {
  final rng = random ?? Random.secure();
  final secure = SecureRandom('Fortuna');
  final seed = Uint8List(32);
  for (var i = 0; i < 32; i++) {
    seed[i] = rng.nextInt(256);
  }
  secure.seed(KeyParameter(seed));
  final domain = ECDomainParameters('prime256v1');
  final gen = ECKeyGenerator();
  gen.init(ParametersWithRandom(ECKeyGeneratorParameters(domain), secure));
  final pair = gen.generateKeyPair();
  final pub = pair.publicKey as ECPublicKey;
  final priv = pair.privateKey as ECPrivateKey;

  final issued = now ?? DateTime.now();
  final alg = _ecdsaSha256Alg();
  final emptyName = _der(0x30, Uint8List(0));
  final validity = _der(
    0x30,
    Uint8List.fromList([
      ..._derTime(issued),
      ..._derTime(issued.add(const Duration(days: _certLifetimeDays))),
    ]),
  );
  final spki = spkiDer(pub);
  final tbs = _der(
    0x30,
    Uint8List.fromList([
      ..._der(0xA0, _der(0x02, Uint8List.fromList([2]))), // version v3
      ..._der(0x02, Uint8List.fromList([0])), // serial 0
      ...alg,
      ...emptyName,
      ...validity,
      ...emptyName,
      ...spki,
    ]),
  );
  final signer = ECDSASigner(SHA256Digest());
  signer.init(true, PrivateKeyParameter<ECPrivateKey>(priv));
  final sig = signer.generateSignature(tbs) as ECSignature;
  final sigDer = _der(
    0x30,
    Uint8List.fromList([..._integerDer(sig.r), ..._integerDer(sig.s)]),
  );
  final certDer = _der(
    0x30,
    Uint8List.fromList([
      ...tbs,
      ...alg,
      ..._der(0x03, Uint8List.fromList([0x00, ...sigDer])),
    ]),
  );
  return MasqueKeyMaterial(
    publicKey: pub,
    privateKey: priv,
    certPem: pem('CERTIFICATE', certDer),
    keyPem: pem('PRIVATE KEY', pkcs8Der(priv, pub)),
    issuedAtSeconds: issued.millisecondsSinceEpoch ~/ 1000,
  );
}
