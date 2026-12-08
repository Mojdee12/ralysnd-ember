/// Build 2175 (component 5): the Doctor's evidence model — a Dart
/// port of the donor's `Evidence.kt` (scanner/engines/cfdoctor/
///
/// Evidence.kt).
///
/// Export boundary: never put URLs, response strings, headers, or
/// exception messages in this model. Only signatures (status codes,
/// Cloudflare error codes, colo tags, timings) cross into a report.
///
/// Build 2176: `bytes` counts UTF-8 bytes (donor), and
/// `StageVerdict.account` is the donor's `account()` / `one()` /
/// `priority()` faithfully (the 2175 port was a simplification).
/// Not ported: `StageVerdict.chain()`, `PanelChain` and the
/// `AccountConclusion` struct — they need the ST2/ST4 stage
/// machinery (build 2176 log, CFNET-STAGES).
library;

import 'dart:convert';

/// One probe's evidence.
class DoctorEvidence {
  const DoctorEvidence({
    required this.id,
    required this.route,
    this.code = 'unknown',
    this.http = 0,
    this.elapsedMs = 0,
    this.atMs = 0,
    this.errors = const [],
    this.numbers = const {},
    this.target = '',
    this.tags = const {},
  });

  /// From an HTTP answer: [body] is read only for error codes and
  /// for the trace tags the donor's `safeTag` allows; a body that
  /// contains the block-page marker reads as `http_blockpage`.
  factory DoctorEvidence.http({
    required String id,
    required String route,
    required int status,
    required Map<String, String> headers,
    required String body,
    required bool privateEndpoint,
    int elapsedMs = 0,
  }) {
    final errors = <int>[];
    try {
      final parsed = jsonDecode(body);
      if (parsed is Map<String, dynamic>) {
        final arr = parsed['errors'];
        if (arr is List) {
          for (final e in arr) {
            if (e is Map<String, dynamic>) {
              final code = (e['code'] as num?)?.toInt();
              if (code != null && code >= 1 && code <= 99999) errors.add(code);
              if (errors.length >= 6) break;
            }
          }
        }
      }
    } catch (_) {}
    final tags = <String, String>{};
    String? header(String name) {
      for (final e in headers.entries) {
        if (e.key.toLowerCase() == name.toLowerCase()) return e.value;
      }
      return null;
    }

    final ray = header('cf-ray')?.split('-').last;
    if (ray != null && RegExp(r'^[A-Z]{3}$').hasMatch(ray)) tags['colo'] = ray;
    final type = header('content-type')?.split(';').first.trim().toLowerCase();
    if (type != null &&
        const {
          'application/json',
          'text/plain',
          'text/html',
          'application/dns-message',
          'application/octet-stream',
        }.contains(type)) {
      tags['type'] = type;
    }
    if (!privateEndpoint) {
      for (final line in body.split('\n')) {
        if (!line.contains('=')) continue;
        final key = line.substring(0, line.indexOf('='));
        final value = line.substring(line.indexOf('=') + 1);
        if (safeTag(key, value)) tags[key] = value;
      }
    }
    final block = body.contains('10.10.34.');
    return DoctorEvidence(
      id: id,
      route: route,
      code: block
          ? 'http_blockpage'
          : (status >= 200 && status < 300 ? 'ok' : 'http_status'),
      http: status,
      elapsedMs: elapsedMs,
      errors: errors,
      numbers: {
        'bytes': utf8.encode(body).length,
        'private': privateEndpoint ? 1 : 0,
        'cf': headers.entries.any(
              (e) => e.key.toLowerCase() == 'server' && e.value.toLowerCase() == 'cloudflare',
            )
            ? 1
            : 0,
      },
      tags: tags,
    );
  }

  /// From a failure: the phase + the error kind, never the message.
  factory DoctorEvidence.failure({
    required String id,
    required String route,
    required String phase,
    required Object error,
    int ms = 0,
  }) {
    final kind = error.toString();
    String code;
    if (kind.contains('CertificateException') || kind.contains('SSLPeerUnverified')) {
      code = 'cert_unexpected';
    } else if (kind.contains('UnknownHost') || kind.contains('Failed host lookup')) {
      code = 'nxdomain';
    } else if (kind.contains('timed out') || kind.contains('TimeoutException')) {
      code = 'timeout';
    } else if (kind.contains('Connection refused')) {
      code = 'refused';
    } else if (kind.contains('Connection closed') || kind.contains('EOF')) {
      code = 'eof';
    } else if (kind.contains('HandshakeException') || kind.contains('SSL')) {
      code = 'alert';
    } else if (kind.contains('SocketException') || kind.contains('reset')) {
      code = 'reset';
    } else {
      code = 'error';
    }
    return DoctorEvidence(id: id, route: route, code: '${phase}_$code', elapsedMs: ms);
  }

  /// Whether a trace key/value pair may enter a report.
  static bool safeTag(String key, String value) {
    switch (key) {
      case 'colo':
        return RegExp(r'^[A-Z]{3}$').hasMatch(value);
      case 'loc':
        return RegExp(r'^[A-Z]{2}$').hasMatch(value);
      case 'http':
        return {'http/1.1', 'http/2', 'http/3', 'h2', 'h3'}.contains(value);
      case 'tls':
        return {'TLSv1.2', 'TLSv1.3', 'off'}.contains(value);
      case 'sni':
        return {'plaintext', 'encrypted', 'off'}.contains(value);
      case 'warp':
        return {'on', 'off', 'plus'}.contains(value);
      case 'kex':
        return {
          'X25519',
          'X25519MLKEM768',
          'X25519Kyber768Draft00',
          'P-256',
          'P-384',
        }.contains(value);
      case 'type':
        return {
          'application/json',
          'text/plain',
          'text/html',
          'application/dns-message',
          'application/octet-stream',
        }.contains(value);
      default:
        return false;
    }
  }

  final String id;
  final String route;
  final String code;
  final int http;
  final int elapsedMs;
  final int atMs;
  final List<int> errors;
  final Map<String, int> numbers;
  final String target;
  final Map<String, String> tags;

  bool get ok => code == 'ok';
}

/// A stage's verdict.
enum DoctorVerdict { pass, degraded, fail, skipped }

class StageResult {
  const StageResult(this.verdict, this.layer, [this.evidence = const []]);
  final DoctorVerdict verdict;
  final String layer;
  final List<String> evidence;
}

/// The stage verdicts (donor `StageVerdict`).
class StageVerdict {
  /// ST1 from the account check's own conclusions (one terminal row
  /// per route). The app's real route decides; the alternative routes
  /// only say whether a network failure on the real route can be
  /// routed around.
  static StageResult account(List<DoctorEvidence> rows, bool hasCredential) {
    if (!hasCredential) {
      return const StageResult(DoctorVerdict.skipped, 'cf.auth.not_tested');
    }
    final r = rows.where((e) => e.id == 'ST1' && e.numbers['terminal'] == 1).toList();
    if (r.isEmpty) return const StageResult(DoctorVerdict.skipped, 'not_run');
    // One verdict per account (routes are `real.<masked accountId>` —
    // only the last 4 chars; the raw ID is never displayed or copied
    // — `doh.<masked accountId>`, ...), then all of them.
    final perAccount = <String, List<DoctorEvidence>>{};
    for (final e in r) {
      final key = e.route.contains('.') ? e.route.substring(e.route.indexOf('.') + 1) : 'acc';
      (perAccount[key] ??= []).add(e);
    }
    final bad = <StageResult>[];
    for (final group in perAccount.values) {
      bad.add(_one(group));
    }
    final failing = bad.where((s) => s.verdict != DoctorVerdict.pass).toList();
    if (failing.isEmpty) {
      return StageResult(DoctorVerdict.pass, 'ok', r.map((e) => e.route).toList());
    }
    // Worst first (FAIL before DEGRADED). Some accounts work and one
    // does not: that account is the problem, not the line.
    failing.sort((a, b) => (a.verdict == DoctorVerdict.fail ? 0 : 1).compareTo(b.verdict == DoctorVerdict.fail ? 0 : 1));
    final worst = failing.first;
    if (bad.any((s) => s.verdict == DoctorVerdict.pass)) {
      return StageResult(DoctorVerdict.degraded, worst.layer, r.map((e) => e.route).toList());
    }
    return StageResult(worst.verdict, worst.layer, r.map((e) => e.route).toList());
  }

  /// One account across its routes. The app's real route decides;
  /// the alternative routes only say whether a network failure
  /// there can be routed around.
  static StageResult _one(List<DoctorEvidence> rows) {
    final real = rows.where((e) => e.route.startsWith('real')).toList();
    final other = rows.where((e) => !e.route.startsWith('real')).toList();
    if (real.any((e) => e.ok) || (real.isEmpty && rows.any((e) => e.ok))) {
      return const StageResult(DoctorVerdict.pass, 'ok');
    }
    final candidates = (real.isEmpty ? rows : real).where((e) => !e.ok).toList();
    if (candidates.isEmpty) return const StageResult(DoctorVerdict.skipped, 'not_run');
    candidates.sort((a, b) => _priority(a.code).compareTo(_priority(b.code)));
    final failure = candidates.first;
    if (failure.code.startsWith('net.') && other.any((e) => e.ok)) {
      return StageResult(DoctorVerdict.degraded, failure.code);
    }
    return StageResult(DoctorVerdict.fail, failure.code);
  }

  /// Which failure names the problem when several routes failed
  /// differently: Cloudflare's own answer first.
  static int _priority(String code) {
    if (code == 'cf.ratelimit') return 0;
    if (code == 'cf.auth') return 1;
    if (code == 'cf.account') return 2;
    if (code == 'cf.server') return 3;
    return 4;
  }
}
