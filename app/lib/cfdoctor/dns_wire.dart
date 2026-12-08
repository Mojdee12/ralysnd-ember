/// Build 2175 (component 5): raw DNS on the wire — a Dart port of
/// the donor's `DnsWire` (scanner/engines/cfdoctor/DnsWire.kt, 52
/// lines): a DNS query over raw UDP (dart:io RawDatagramSocket), the
/// answer parsed by hand, and the ECH config extracted from an HTTPS
/// (SVCB, type 65) record.
///
/// The hand-TLS + QUIC probe half of the donor's `Wire.kt` is NOT
/// portable to Dart (no raw TLS control in dart:io — the ClientHello
/// cannot be split from here); it lives in the Kotlin `Wire.kt` port.
/// This file is the part that IS portable: plain UDP DNS + ECH
/// extraction, which needs no TLS at all.
library;

import 'dart:async';
import 'dart:io';
import 'dart:math' show Random;
import 'dart:typed_data';

/// One DNS answer: the addresses and, for HTTPS records, the raw
/// ECH config bytes (SVCB param key 5) when present. [rcode] is the
/// response code (donor `DnsWire.Answer.rcode`); [ech] is non-null
/// exactly when an HTTPS record carried an ECH config.
class DnsAnswer {
  const DnsAnswer({this.a = const [], this.aaaa = const [], this.ech, this.rcode = 0});
  final List<String> a;
  final List<String> aaaa;
  final Uint8List? ech;
  final int rcode;
}

/// Send one DNS query for [name] (+ [qtype]: 1 = A, 28 = AAAA,
/// 65 = HTTPS) to [server] over UDP, parse the answer by hand.
/// Returns null on timeout / malformed answer.
Future<DnsAnswer?> dnsQuery(
  String name,
  int qtype, {
  String server = '1.1.1.1',
  Duration timeout = const Duration(seconds: 4),
}) async {
  // Donor `DnsWire.query` requires: a name of 1..253 chars with
  // labels of 1..63, and a type in {1, 28, 65}.
  if (name.isEmpty || name.length > 253 || !{1, 28, 65}.contains(qtype)) {
    throw ArgumentError('bad DNS query: $name/$qtype');
  }
  for (final label in name.trimRight().replaceAll(RegExp(r'\.$'), '').split('.')) {
    if (label.isEmpty || label.length > 63) {
      throw ArgumentError('bad DNS label: $label');
    }
  }
  final id = Random.secure().nextInt(0x10000);
  final query = _buildQuery(id, name, qtype);
  final socket = await RawDatagramSocket.bind(InternetAddress.anyIPv4, 0);
  try {
    final sent = socket.send(query, InternetAddress(server), 53);
    if (sent == 0) return null;
    final completer = Completer<Uint8List?>();
    socket.listen((event) {
      if (event != RawSocketEvent.read) return;
      final dg = socket.receive();
      if (dg == null) return;
      if (!completer.isCompleted) completer.complete(dg.data);
    });
    final raw = await completer.future.timeout(timeout, onTimeout: () => null);
    if (raw == null) return null;
    return parseDnsResponse(raw, id);
  } finally {
    socket.close();
  }
}

/// Format one IPv6 address from its 16 bytes, Java
/// `InetAddress.getByAddress(...).hostAddress` style: the longest
/// run of two or more zero groups compresses to `::` (first longest
/// run wins); a single zero group stays written out.
String formatIpv6(Uint8List bytes) {
  final groups = List<int>.generate(8, (i) => _u16(bytes, i * 2));
  var bestStart = -1;
  var bestLen = 0;
  var i = 0;
  while (i < 8) {
    if (groups[i] != 0) {
      i++;
      continue;
    }
    var j = i;
    while (j < 8 && groups[j] == 0) {
      j++;
    }
    if (j - i > bestLen) {
      bestLen = j - i;
      bestStart = i;
    }
    i = j;
  }
  final hex = groups.map((g) => g.toRadixString(16)).toList();
  if (bestLen < 2) return hex.join(':');
  final head = hex.sublist(0, bestStart).join(':');
  final tail = hex.sublist(bestStart + bestLen).join(':');
  if (head.isEmpty && tail.isEmpty) return '::';
  if (head.isEmpty) return '::$tail';
  if (tail.isEmpty) return '$head::';
  return '$head::$tail';
}

Uint8List _buildQuery(int id, String name, int qtype) {
  final out = BytesBuilder();
  out.add([(id >> 8) & 0xff, id & 0xff]);
  out.add([0x01, 0x00]); // RD
  out.add([0x00, 0x01]); // QDCOUNT = 1
  out.add([0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  for (final label in name.split('.')) {
    if (label.isEmpty) continue;
    out.addByte(label.length);
    out.add(label.codeUnits);
  }
  out.addByte(0);
  out.add([(qtype >> 8) & 0xff, qtype & 0xff]);
  out.add([0x00, 0x01]); // CLASS IN
  return out.takeBytes();
}

int _u16(Uint8List b, int at) => (b[at] << 8) | b[at + 1];

/// Skip one (possibly compressed) domain name starting at [at];
/// returns the offset just past it. Throws [FormatException] on a
/// malformed name — the donor's `skipName` is loop/bounds-guarded
/// (seen set, ≤128 steps, label ≤ 63); a poisoned compressed
/// pointer used to loop this function forever.
int _skipName(Uint8List b, int at) {
  var p = at;
  var end = -1;
  final seen = <int>{};
  while (true) {
    if (p < 0 || p >= b.length || !seen.add(p) || seen.length > 128) {
      throw const FormatException('bad DNS name');
    }
    final len = b[p];
    if (len == 0) return end >= 0 ? end : p + 1;
    if ((len & 0xc0) == 0xc0) {
      if (end < 0) end = p + 2;
      if (p + 1 >= b.length) throw const FormatException('bad DNS pointer');
      p = _u16(b, p) & 0x3fff;
    } else {
      if (len > 63 || p + len >= b.length) {
        throw const FormatException('bad DNS label');
      }
      p += 1 + len;
    }
  }
}

/// Parse a DNS response packet for query [wantId] by hand (donor
/// `DnsWire.parse`). Returns null when the packet is not an answer
/// to this query, is truncated, or is malformed.
DnsAnswer? parseDnsResponse(Uint8List b, int wantId) {
  try {
    return _parseResponseChecked(b, wantId);
  } on FormatException {
    return null;
  } on RangeError {
    return null;
  }
}

DnsAnswer? _parseResponseChecked(Uint8List b, int wantId) {
  if (b.length < 12) return null;
  if (_u16(b, 0) != wantId) return null;
  // Donor `DnsWire.parse`: the QR bit must be set and the TC
  // (truncated) bit clear — a truncated or non-response packet is
  // not an answer.
  final flags = _u16(b, 2);
  if ((flags & 0x8000) == 0 || (flags & 0x0200) != 0) return null;
  final rcode = flags & 0x0f;
  final qd = _u16(b, 4);
  final an = _u16(b, 6);
  var p = 12;
  for (var i = 0; i < qd; i++) {
    p = _skipName(b, p) + 4;
    if (p > b.length) return null;
  }
  final a = <String>[];
  final aaaa = <String>[];
  Uint8List? ech;
  for (var i = 0; i < an; i++) {
    if (p + 10 > b.length) break;
    p = _skipName(b, p);
    if (p + 10 > b.length) break;
    final type = _u16(b, p);
    final rdLen = _u16(b, p + 8);
    final rdata = p + 10;
    if (rdata + rdLen > b.length) break;
    if (type == 1 && rdLen == 4) {
      a.add(b.sublist(rdata, rdata + 4).join('.'));
    } else if (type == 28 && rdLen == 16) {
      aaaa.add(formatIpv6(Uint8List.fromList(b.sublist(rdata, rdata + 16))));
    } else if (type == 65) {
      ech ??= _echFromHttps(b.sublist(rdata, rdata + rdLen));
    }
    p = rdata + rdLen;
  }
  // Donor: addresses are distinct.
  return DnsAnswer(
    a: a.toSet().toList(),
    aaaa: aaaa.toSet().toList(),
    ech: ech,
    rcode: rcode,
  );
}

/// Extract the ECH config (SVCB param key 5) from one HTTPS record's
/// rdata: priority(2) + target name + params (key(2) + len(2) +
/// value)*.
Uint8List? _echFromHttps(Uint8List rdata) {
  if (rdata.length < 3) return null;
  var p = _skipName(rdata, 2);
  while (p + 4 <= rdata.length) {
    final key = _u16(rdata, p);
    final len = _u16(rdata, p + 2);
    if (p + 4 + len > rdata.length) break;
    if (key == 5) return Uint8List.fromList(rdata.sublist(p + 4, p + 4 + len));
    p += 4 + len;
  }
  return null;
}
