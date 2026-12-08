/// Build 2176 — address arithmetic for the Smart Iran route.
///
/// A pure-Dart port of the donor's `core/tunnel/IranCidr.kt`
/// (Ralysnd 1.2.45, `com.mlmvpn.core.tunnel.IranCidr`), kept free of
/// Android so it is unit-testable: parse / collapse / complement /
/// contains for Iran's IPv4 ranges, plus IPv6 parsing.
///
/// Behaviour is copied verbatim, including the donor's own
/// rationale (kept in the doc comments below):
/// Android 13+ can take a range OUT of a VPN (`excludeRoute`);
/// older versions cannot, so the only way to leave Iran's ranges
/// outside is to route everything EXCEPT them — the complement of
/// the list inside 0.0.0.0/0. The full list's complement is
/// ~10,000 routes, too many for an older phone's `establish()`;
/// [complementV4] keeps only ranges of at least `/maxPrefix`
/// (fewer, larger holes). What is left inside the tunnel is still
/// sent out directly by the core's own Iran rules, for the engines
/// that have them.
///
/// The donor is Ralysnd (MLM), GPL-3.0 — credited in Settings →
/// Info → Open Source Licenses.
library;

/// One IPv4 range: [start] is the masked network address, [prefix]
/// the CIDR prefix length.
class IranV4 {
  const IranV4(this.start, this.prefix);

  final int start;
  final int prefix;

  int get size => 1 << (32 - prefix);
  int get end => start + size - 1;

  @override
  String toString() => '${iranText(start)}/$prefix';

  @override
  bool operator ==(Object other) =>
      other is IranV4 && other.start == start && other.prefix == prefix;

  @override
  int get hashCode => Object.hash(start, prefix);
}

/// One IPv6 range: the address text as listed, plus the prefix.
class IranV6 {
  const IranV6(this.address, this.prefix);

  final String address;
  final int prefix;

  @override
  String toString() => '$address/$prefix';

  @override
  bool operator ==(Object other) =>
      other is IranV6 && other.address == address && other.prefix == prefix;

  @override
  int get hashCode => Object.hash(address, prefix);
}

/// Parses one IPv4 CIDR line, masking off host bits; null for
/// blank, comment, IPv6, out-of-range or malformed lines.
/// A bare address parses as /32.
IranV4? parseIranV4(String line) {
  final l = line.trim();
  if (l.isEmpty || l.startsWith('#') || l.contains(':')) return null;
  final addr = l.split('/').first;
  final prefix = l.contains('/')
      ? int.tryParse(l.substring(l.indexOf('/') + 1))
      : 32;
  if (prefix == null || prefix < 0 || prefix > 32) return null;
  final parts = addr.split('.');
  if (parts.length != 4) return null;
  var v = 0;
  for (final p in parts) {
    final n = int.tryParse(p);
    if (n == null || n < 0 || n > 255) return null;
    v = (v << 8) | n;
  }
  final mask = prefix == 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) & 0xFFFFFFFF;
  return IranV4(v & mask, prefix);
}

/// Parses one IPv6 CIDR line; null for blank, comment, IPv4 or
/// malformed lines. A bare address parses as /128.
IranV6? parseIranV6(String line) {
  final l = line.trim();
  if (!l.contains(':') || l.startsWith('#')) return null;
  final prefix = l.contains('/')
      ? int.tryParse(l.substring(l.indexOf('/') + 1))
      : 128;
  if (prefix == null || prefix < 0 || prefix > 128) return null;
  final addr = l.split('/').first;
  if (addr.isEmpty ||
      addr.runes.any(
        (c) =>
            !(c >= 0x30 && c <= 0x39) && // 0-9
            !(c >= 0x61 && c <= 0x66) && // a-f
            !(c >= 0x41 && c <= 0x46) && // A-F
            c != 0x3A && // :
            c != 0x2E, // .
      )) {
    return null;
  }
  return IranV6(addr, prefix);
}

/// Parses a whole CIDR text (the seed list format): IPv4 lines
/// collapsed, IPv6 lines kept in order. Comment, blank and junk
/// lines are skipped, never fatal.
({List<IranV4> v4, List<IranV6> v6}) parseIranCidr(String text) {
  final v4 = <IranV4>[];
  final v6 = <IranV6>[];
  for (final line in text.split('\n')) {
    final a = parseIranV4(line);
    if (a != null) {
      v4.add(a);
    } else {
      final b = parseIranV6(line);
      if (b != null) v6.add(b);
    }
  }
  return (v4: collapseIranV4(v4), v6: v6);
}

/// Sorted, with ranges inside other ranges dropped and touching
/// buddies merged upward (two halves of one larger block become
/// that block).
List<IranV4> collapseIranV4(List<IranV4> list) {
  final sorted = List<IranV4>.of(list)
    ..sort((a, b) {
      final c = a.start.compareTo(b.start);
      return c != 0 ? c : a.prefix.compareTo(b.prefix);
    });
  final out = <IranV4>[];
  for (final n in sorted) {
    final last = out.isEmpty ? null : out.last;
    if (last != null && n.start >= last.start && n.end <= last.end) {
      continue;
    }
    out.add(n);
    // Merge buddies upward.
    while (out.length >= 2) {
      final b = out[out.length - 1];
      final a = out[out.length - 2];
      if (a.prefix == b.prefix &&
          a.prefix > 0 &&
          a.end + 1 == b.start &&
          a.start % (a.size * 2) == 0) {
        out.removeAt(out.length - 1);
        out.removeAt(out.length - 1);
        out.add(IranV4(a.start, a.prefix - 1));
      } else {
        break;
      }
    }
  }
  return out;
}

/// Every block of 0.0.0.0/0 that is NOT in [holes] with prefix <=
/// [maxPrefix], as the fewest CIDR blocks; [keep] addresses always
/// stay inside (a resolver that happens to be Iranian).
List<IranV4> complementIranV4(
  List<IranV4> holes,
  int maxPrefix, [
  List<int> keep = const [],
]) {
  final big = collapseIranV4(holes.where((h) => h.prefix <= maxPrefix).toList())
      .where((h) => keep.every((k) => k < h.start || k > h.end))
      .toList();
  final out = <IranV4>[];
  var cur = 0;
  for (final h in big) {
    if (h.start > cur) out.addAll(iranBlocks(cur, h.start - 1));
    cur = cur > h.end + 1 ? cur : h.end + 1;
  }
  if (cur <= 0xFFFFFFFF) out.addAll(iranBlocks(cur, 0xFFFFFFFF));
  return out;
}

/// The fewest CIDR blocks covering [from]..[to] exactly.
List<IranV4> iranBlocks(int from, int to) {
  final out = <IranV4>[];
  var s = from;
  while (s <= to) {
    var prefix = 32;
    while (prefix > 0) {
      final size = 1 << (32 - (prefix - 1));
      if (s % size != 0 || s + size - 1 > to) break;
      prefix--;
    }
    out.add(IranV4(s, prefix));
    s += 1 << (32 - prefix);
  }
  return out;
}

/// Dotted-decimal text for a 32-bit IPv4 value.
String iranText(int v) =>
    '${(v >> 24) & 255}.${(v >> 16) & 255}.${(v >> 8) & 255}.${v & 255}';

/// The 32-bit value of a dotted-decimal IPv4 address, or null
/// when it is not one.
int? iranIpv4Value(String ip) => parseIranV4('$ip/32')?.start;

/// True when [ip] (32-bit value) falls inside a [list] range.
/// Binary search; the list must be sorted (as [collapseIranV4]
/// and [complementIranV4] produce).
bool iranContains(List<IranV4> list, int ip) {
  var lo = 0;
  var hi = list.length - 1;
  while (lo <= hi) {
    final mid = (lo + hi) >> 1;
    final n = list[mid];
    if (ip < n.start) {
      hi = mid - 1;
    } else if (ip > n.end) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}
