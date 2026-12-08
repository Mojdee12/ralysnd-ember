/// Build 2175 (component 5): the Doctor's plan — a Dart port of the
/// donor's `DoctorPlan` + `TriageClassifier` + `TierPlanner`
/// (scanner/engines/cfdoctor/DoctorPlan.kt) and the Cloudflare
/// address checks (`CfBogon`).
///
/// Build 2176: fixed `cfIsBogon`'s IPv6 branch (the 2175 port's
/// string-prefix check did not match the donor's byte comparison
/// and missed the 3xxx half of 2000::/3). Not ported: `fingerprints`,
/// `recipes` (F1..F15 split recipes), `fragmentDelays` and
/// `DoctorPlan.parse()` + the `cf_doctor_plan.json` asset — they feed
/// the hand-TLS probe layer (Kotlin `Wire.kt`, build 2176 log
/// CFNET-WIRE / CFNET-PLAN-OVERRIDE). Defaults are the donor's.
library;

import 'evidence.dart';

/// Whether an IP is a bogon (private/reserved/lying resolver answer)
/// or a real Cloudflare address (donor `CfBogon`).
bool cfIsBogon(String ip) {
  if (!RegExp(r'^[0-9a-fA-F:.]+$').hasMatch(ip)) return true;
  final parts = ip.split('.');
  if (parts.length == 4) {
    final nums = parts.map(int.tryParse).toList();
    if (nums.any((n) => n == null)) return true;
    final a = nums[0]!;
    final c = nums[1]!;
    return a == 0 ||
        a == 10 ||
        a == 127 ||
        a >= 224 ||
        (a == 100 && c >= 64 && c <= 127) ||
        (a == 169 && c == 254) ||
        (a == 172 && c >= 16 && c <= 31) ||
        (a == 192 && (c == 0 || c == 168)) ||
        (a == 198 && c >= 18 && c <= 19) ||
        (a == 198 && c == 51) ||
        (a == 203 && c == 0);
  }
  if (ip.contains(':')) {
    // IPv6, donor `CfBogon.isBogon` on the parsed bytes: global
    // unicast is 2000::/3 (first byte 0x20..0x3f), except the one
    // documentation prefix the donor excludes — the first 8 bytes
    // `20 01 41 88 00 02 06 00`, i.e. 2001:4188:0002:0600::/64.
    // (Build 2176: the 2175 port checked a string prefix that did
    // not match the donor's bytes at all, and missed the 3xxx half
    // of 2000::/3.)
    final groups = _parseIpv6(ip);
    if (groups == null) return true;
    final firstByte = groups[0] >> 8;
    if ((firstByte & 0xe0) != 0x20) return true;
    if (groups[0] == 0x2001 &&
        groups[1] == 0x4188 &&
        groups[2] == 0x0002 &&
        groups[3] == 0x0600) {
      return true;
    }
    return false;
  }
  return true;
}

/// Parse an IPv6 literal into its 8 groups, or null when it is not
/// a valid literal (handles `::` compression and a zone id).
List<int>? _parseIpv6(String ip) {
  var text = ip;
  final zone = text.indexOf('%');
  if (zone >= 0) text = text.substring(0, zone);
  if (text.startsWith('[') && text.endsWith(']')) {
    text = text.substring(1, text.length - 1);
  }
  final halves = text.split('::');
  if (halves.length > 2) return null;
  List<int>? parseSide(String side) {
    if (side.isEmpty) return [];
    final out = <int>[];
    for (final part in side.split(':')) {
      if (part.isEmpty || part.length > 4) return null;
      final v = int.tryParse(part, radix: 16);
      if (v == null) return null;
      out.add(v);
    }
    return out;
  }

  final head = parseSide(halves[0]);
  if (head == null) return null;
  if (halves.length == 1) {
    return head.length == 8 ? head : null;
  }
  final tail = parseSide(halves[1]);
  if (tail == null) return null;
  if (head.length + tail.length >= 8) return null;
  return [
    ...head,
    ...List<int>.filled(8 - head.length - tail.length, 0),
    ...tail,
  ];
}

const List<String> _cfRanges = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
  '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
  '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];

bool cfIsCloudflareIp(String ip) {
  if (cfIsBogon(ip)) return false;
  if (ip.contains(':')) return ip.toLowerCase().startsWith('2606:4700:');
  int number(String s) {
    var v = 0;
    for (final part in s.split('.')) {
      v = (v << 8) | (int.tryParse(part) ?? 0);
    }
    return v;
  }

  final n = number(ip);
  for (final range in _cfRanges) {
    final split = range.split('/');
    final base = number(split[0]);
    final bits = int.parse(split[1]);
    final mask = ((0xffffffff << (32 - bits)) & 0xffffffff);
    if ((n & mask) == (base & mask)) return true;
  }
  return false;
}

/// The Doctor's plan: what a run sweeps, and its budgets.
class DoctorPlan {
  const DoctorPlan({
    this.version = '1',
    this.ips = defaultIps,
    this.hosts = defaultHosts,
    this.ports = const [443, 8443, 2053, 2083, 2087, 2096],
    this.maxAttempts = 900,
    this.maxMs = 480000,
    this.maxBytes = 3 * 1024 * 1024,
    this.timeoutMs = 4000,
    this.repeats = 2,
    this.core = coreMethods,
    this.mapping = defaultMapping,
    this.tiersMs = const [30000, 240000, 240000],
    this.slowRttMs = 1500,
  });

  /// Anycast ranges that serve sites and Workers, two addresses per /16.
  static const List<String> defaultIps = [
    '104.16.113.28', '104.16.179.102', '104.17.120.41', '104.17.190.119',
    '104.18.127.54', '104.18.201.136', '104.19.134.67', '104.19.212.153',
    '104.20.141.80', '104.20.223.170', '104.21.148.93', '104.21.234.187',
    '104.22.155.106', '104.22.245.204', '104.23.162.119', '104.23.6.221',
    '104.24.169.132', '104.24.17.38', '104.25.176.145', '104.25.28.55',
    '104.26.183.158', '104.26.39.72', '104.27.190.171', '104.27.50.89',
    '172.64.72.232', '172.64.82.98', '172.65.77.235', '172.65.91.105',
    '172.66.82.238', '172.66.100.112', '172.67.87.41', '172.67.109.119',
    '172.68.92.44', '172.68.118.126', '172.69.97.47', '172.69.127.133',
    '172.70.102.50', '172.70.136.140', '172.71.107.53', '172.71.145.147',
    '188.114.96.98', '188.114.96.140', '188.114.97.101', '188.114.97.145',
    '188.114.98.104', '188.114.98.150', '188.114.99.107', '188.114.99.155',
  ];

  static const List<String> defaultHosts = [
    'api.cloudflare.com', 'www.cloudflare.com', 'workers.dev',
    'cloudflare-ech.com', 'dash.cloudflare.com', 'speed.cloudflare.com',
    'cdnjs.cloudflare.com', 'challenges.cloudflare.com', 'one.one.one.one',
    'cloudflare-dns.com', 'api.cloudflareclient.com',
    'engage.cloudflareclient.com', 'crypto.cloudflare.com',
  ];

  static const Set<String> resolvers = {
    '8.8.8.8', '8.8.4.4', '1.1.1.1', '1.0.0.1', '94.140.14.14', '9.9.9.9',
  };

  static const Set<String> witnesses = {
    'www.google.com', 'connectivitycheck.gstatic.com',
    'www.msftconnecttest.com', 'www.wikipedia.org',
    'www.aparat.com', 'www.digikala.com',
  };

  static const Set<String> coreMethods = {
    'T6', 'D1', 'D2', 'D5', 'D7', 'D10', 'T1', 'T2', 'S1', 'S2', 'S3',
    'F1', 'F3', 'F6', 'F8', 'X1', 'X2', 'Q1', 'R1',
  };

  static const Map<String, Set<String>> defaultMapping = {
    'DNS_POISONED': {'D3', 'D4', 'D6', 'D8', 'D9', 'D11'},
    'IP_BLOCK_ALL': {'T1', 'T2', 'T3', 'T4', 'T5', 'C5'},
    'IP_BLOCK_PARTIAL': {'T1', 'T2', 'T3', 'T4', 'T5', 'C5'},
    'SNI_BLOCK': {'S1', 'S4', 'S5', 'S6', 'F2', 'F4', 'F5', 'F7', 'F9', 'F12', 'F13', 'F14', 'F15', 'H1', 'H2', 'H3', 'H4', 'C9'},
    'TLS_BLOCK_ALL': {'S1', 'S4', 'S5', 'S6', 'F2', 'F4', 'F5', 'F7', 'F9', 'F12', 'F13', 'F14', 'F15', 'H1', 'H2', 'H3', 'H4', 'C9'},
    'SILENT_AFTER_TLS': {'X3', 'X4', 'W1', 'F10', 'F11', 'H4', 'Q2'},
    'UDP_SUSPECT': {'Q2'},
  };

  final String version;
  final List<String> ips;
  final List<String> hosts;
  final List<int> ports;
  final int maxAttempts;
  final int maxMs;
  final int maxBytes;
  final int timeoutMs;
  final int repeats;
  final Set<String> core;
  final Map<String, Set<String>> mapping;
  final List<int> tiersMs;
  final int slowRttMs;
}

/// The triage classifier: from the T6/DNS/TCP/TLS/QUIC control rows,
/// the flags that decide which methods the run spends its budget on.
class TriageClassifier {
  static Set<String> classify(List<DoctorEvidence> rows) {
    final out = <String>{};
    final domestic = rows.where((e) => e.id == 'T6' && e.route == 'domestic').toList();
    final foreign = rows.where((e) => e.id == 'T6' && e.route == 'foreign').toList();
    final reached = rows.any((e) => e.ok && {'T1', 'X1', 'X2'}.contains(e.id));
    final controlsComplete = domestic.length >= 2 && foreign.length >= 3;
    if (controlsComplete && domestic.every((e) => !e.ok) && foreign.every((e) => !e.ok) && !reached) {
      out.add('NO_CONNECTIVITY');
    }
    if (controlsComplete && domestic.any((e) => e.ok) && foreign.every((e) => !e.ok) && !reached) {
      out.add('NO_INTERNATIONAL');
    }
    if (rows.any((e) => e.code == 'dns_bogon')) out.add('DNS_POISONED');
    final tcp = rows.where((e) => e.id == 'T1').toList();
    if (tcp.isNotEmpty && tcp.every((e) => !e.ok)) {
      out.add('IP_BLOCK_ALL');
    } else if (tcp.any((e) => !e.ok)) {
      out.add('IP_BLOCK_PARTIAL');
    }
    final tls = rows.where((e) => e.id == 'S1').toList();
    if (tls.isNotEmpty && tls.every((e) => e.numbers['tls'] != 1) && tcp.any((e) => e.ok)) {
      out.add('TLS_BLOCK_ALL');
    }
    if (tls.any((e) => e.numbers['tls'] == 1) && tls.any((e) => e.code.startsWith('tls_'))) {
      out.add('SNI_BLOCK');
    }
    if (rows.any((e) => e.numbers['tls'] == 1 && {'http_timeout', 'http_eof', 'stall'}.contains(e.code))) {
      out.add('SILENT_AFTER_TLS');
    }
    if (rows.any((e) => e.id == 'Q1' && !e.ok)) out.add('UDP_SUSPECT');
    if (out.isEmpty && rows.any((e) => e.id == 'X1' && e.ok)) out.add('OK');
    return out;
  }
}

/// Which methods a run spends its budget on: the full set for a full
/// run, else the core set plus whatever the triage flags map to.
class TierPlanner {
  static Set<String> methods(Set<String> flags, bool full, DoctorPlan plan) {
    if (full) return _allMethods;
    final out = <String>{...plan.core};
    for (final flag in flags) {
      out.addAll(plan.mapping[flag] ?? const {});
    }
    return out;
  }

  static const Set<String> _allMethods = {
    'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11',
    'T1', 'T2', 'T3', 'T4', 'T5', 'T6',
    'S1', 'S2', 'S3', 'S4', 'S5', 'S6',
    'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11',
    'F12', 'F13', 'F14', 'F15',
    'H1', 'H2', 'H3', 'H4',
    'X1', 'X2', 'X3', 'X4',
    'Q1', 'Q2', 'R1', 'R2', 'W1', 'W2',
    'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10',
  };
}
