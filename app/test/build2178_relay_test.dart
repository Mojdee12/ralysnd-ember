// Build 2178 — kipe-gd88 relay 57 errors.
//
// Two things, both pinned against firsthand sources:
//  1. The error-breakdown port (donor `CfUsage.failures()` +
//     `hourly()`, dropped by the 2175 port): the aggregate usage
//     line can show "57 errors" but never say what class they
//     are. Parsing is pinned with the owner's own numbers
//     (kipe-gd88: 563 requests, 57 errors).
//  2. The relay-script parity lock: the bundled
//     `assets/cloudflare/warp_id_worker.js` must stay
//     byte-identical to the donor's
//     `app/src/main/assets/warp_id_worker.js` — any drift is the
//     first suspect for relay errors, and this test is the tripwire.

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/cloudflare/cf_usage.dart';
import 'package:firefox_vpn/cloudflare/cloud_account.dart';
import 'package:firefox_vpn/cloudflare/cloudflare_http.dart';

/// A canned Cloudflare transport: per-URL canned answers, capturing
/// every request body so the queries themselves can be asserted.
class _FakeHttp implements CloudflareHttp {
  _FakeHttp(this.answers);

  /// URL → (status, body), or the string 'throw'.
  final Map<String, Object> answers;

  final List<String> bodies = [];

  @override
  Future<({int status, String body})> request(
    String method,
    Uri url, {
    Map<String, String>? headers,
    String? body,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    bodies.add(body ?? '');
    final a = answers[url.toString()];
    if (a == 'throw') throw const SocketException('down');
    if (a is (int, String)) return (status: a.$1, body: a.$2);
    return (status: 404, body: '{}');
  }

  @override
  Future<({int status, String body})> uploadMultipart(
    Uri url, {
    required Map<String, String> headers,
    required String metadataJson,
    required List<({String filename, String contentType, String content})>
        files,
    Duration timeout = const Duration(seconds: 60),
  }) =>
      throw UnimplementedError();
}

const _graphql = 'https://api.cloudflare.com/client/v4/graphql';

CloudAccount _account() => CloudAccount(
      id: 'a1',
      token: 'tok',
      email: 'r@example.com',
      name: 't',
      accountId: 'acct1',
      addedAt: '2026-01-01',
      authScheme: 'bearer',
    );

String _graphqlBody(List<Map<String, dynamic>> rows) => jsonEncode({
      'data': {
        'viewer': {
          'accounts': [
            {'workersInvocationsAdaptive': rows},
          ],
        },
      },
    });

void main() {
  group('CfUsage.workersUsage (2175 aggregate, kept)', () {
    test('aggregates requests/errors per script across days', () async {
      final http = _FakeHttp({
        _graphql: (
          200,
          _graphqlBody([
            {
              'dimensions': {
                'scriptName': 'kipe-gd88',
                'datetime': '2026-12-07T00:00:00Z',
              },
              'sum': {'requests': 400, 'errors': 40},
            },
            {
              'dimensions': {
                'scriptName': 'kipe-gd88',
                'datetime': '2026-12-08T00:00:00Z',
              },
              'sum': {'requests': 163, 'errors': 17},
            },
            {
              'dimensions': {
                'scriptName': 'data-stream-84bc6f-mlm',
                'datetime': '2026-12-08T00:00:00Z',
              },
              'sum': {'requests': 8, 'errors': 0},
            },
          ]),
        ),
      });
      final rows = await CfUsage(http: http).workersUsage(_account());
      expect(rows.length, 2);
      final kipe =
          rows.firstWhere((r) => r['scriptName'] == 'kipe-gd88');
      expect(kipe['requests'], 563);
      expect(kipe['errors'], 57);
      final other = rows
          .firstWhere((r) => r['scriptName'] == 'data-stream-84bc6f-mlm');
      expect(other['requests'], 8);
      expect(other['errors'], 0);
    });

    test('throws on a GraphQL errors array', () async {
      final http = _FakeHttp({
        _graphql: (
          200,
          jsonEncode({
            'errors': [
              {'message': 'auth error'},
            ],
          }),
        ),
      });
      expect(
        () => CfUsage(http: http).workersUsage(_account()),
        throwsA(isA<CloudflareApiException>()),
      );
    });
  });

  group('CfUsage.failures (2178 breakdown port)', () {
    test('breaks the 57 errors down by invocation status', () async {
      final http = _FakeHttp({
        _graphql: (
          200,
          _graphqlBody([
            {
              'dimensions': {
                'scriptName': 'kipe-gd88',
                'status': 'success',
              },
              'sum': {'requests': 506, 'errors': 0, 'subrequests': 506},
              'quantiles': {'cpuTimeP99': 2.5},
            },
            {
              'dimensions': {
                'scriptName': 'kipe-gd88',
                'status': 'scriptThrewException',
              },
              'sum': {'requests': 57, 'errors': 57, 'subrequests': 57},
              'quantiles': {'cpuTimeP99': 12.4},
            },
            {
              'dimensions': {
                'scriptName': 'data-stream-84bc6f-mlm',
                'status': 'success',
              },
              'sum': {'requests': 8, 'errors': 0, 'subrequests': 0},
              'quantiles': {'cpuTimeP99': 1.1},
            },
          ]),
        ),
      });
      final rows = await CfUsage(http: http).failures(_account());
      // Most-requested first (donor sorts by requests desc).
      expect(rows.length, 3);
      expect(rows[0].script, 'kipe-gd88');
      expect(rows[0].status, 'success');
      expect(rows[0].requests, 506);
      expect(rows[0].subrequests, 506);
      expect(rows[0].cpuP99, 2.5);
      expect(rows[1].status, 'scriptThrewException');
      expect(rows[1].requests, 57);
      expect(rows[1].errors, 57);
      expect(rows[1].subrequests, 57);
      expect(rows[1].cpuP99, 12.4);
      expect(rows[2].script, 'data-stream-84bc6f-mlm');
      // The breakdown sums back to the aggregate line.
      final kipeErrors = rows
          .where((f) => f.script == 'kipe-gd88')
          .fold<int>(0, (a, f) => a + f.errors);
      expect(kipeErrors, 57);
    });

    test('asks for the status dimension, subrequests and CPU p99',
        () async {
      final http = _FakeHttp({_graphql: (200, _graphqlBody([]))});
      await CfUsage(http: http).failures(_account());
      expect(http.bodies.length, 1);
      final body = http.bodies.single;
      expect(body, contains('dimensions { scriptName status }'));
      expect(body, contains('sum { requests errors subrequests }'));
      expect(body, contains('cpuTimeP99'));
      expect(body, contains('acct1'));
    });

    test('returns empty on a GraphQL errors array', () async {
      final http = _FakeHttp({
        _graphql: (
          200,
          jsonEncode({
            'errors': [
              {'message': 'auth error'},
            ],
          }),
        ),
      });
      expect(await CfUsage(http: http).failures(_account()), isEmpty);
    });

    test('returns empty on a transport failure', () async {
      final http = _FakeHttp({_graphql: 'throw'});
      expect(await CfUsage(http: http).failures(_account()), isEmpty);
    });

    test('isoUtc matches the donor format (UTC, seconds, Z)', () {
      expect(
        CfUsage.isoUtc(DateTime.utc(2026, 12, 8, 21, 51, 27)),
        '2026-12-08T21:51:27Z',
      );
    });
  });

  group('CfUsage.hourly (2178 when-port)', () {
    test('groups requests by hour and status, oldest first', () async {
      final http = _FakeHttp({
        _graphql: (
          200,
          _graphqlBody([
            {
              'dimensions': {
                'datetimeHour': '2026-12-08T19:00:00Z',
                'status': 'success',
              },
              'sum': {'requests': 30},
            },
            {
              'dimensions': {
                'datetimeHour': '2026-12-08T18:00:00Z',
                'status': 'scriptThrewException',
              },
              'sum': {'requests': 12},
            },
            {
              'dimensions': {
                'datetimeHour': '2026-12-08T18:00:00Z',
                'status': 'success',
              },
              'sum': {'requests': 88},
            },
          ]),
        ),
      });
      final rows = await CfUsage(http: http).hourly(_account());
      expect(rows.length, 2);
      expect(rows[0].hour, '2026-12-08T18');
      expect(rows[0].byStatus, {
        'scriptThrewException': 12,
        'success': 88,
      });
      expect(rows[1].hour, '2026-12-08T19');
      expect(rows[1].byStatus, {'success': 30});
      final body = http.bodies.single;
      expect(body, contains('dimensions { datetimeHour status }'));
    });

    test('returns empty on a transport failure', () async {
      final http = _FakeHttp({_graphql: 'throw'});
      expect(await CfUsage(http: http).hourly(_account()), isEmpty);
    });
  });

  group('relay worker script parity (2178 lock)', () {
    test('bundled warp_id_worker.js is byte-identical to the donor',
        () {
      // Plain File reads, not rootBundle: rootBundle.loadString
      // hangs in this VM's flutter_tester (two 10-minute timeouts,
      // 2026-12-08). The same source file is what pubspec's
      // `assets/cloudflare/` entry bundles — its presence in
      // build/unit_test_assets was verified by hand — so comparing
      // the source files is the same lock.
      final bundledFile = File('assets/cloudflare/warp_id_worker.js');
      expect(
        bundledFile.existsSync(),
        isTrue,
        reason: 'bundled relay script not found — run from src2/app',
      );
      final donorPath =
          '${Directory.current.path}/../../../ralysnd-app-source/src/app/src/main/assets/warp_id_worker.js';
      final donorFile = File(donorPath);
      expect(
        donorFile.existsSync(),
        isTrue,
        reason: 'donor source not found at $donorPath — parity unverifiable',
      );
      expect(
        bundledFile.readAsStringSync(),
        donorFile.readAsStringSync(),
        reason: 'the relay script drifted from the donor — diff it '
            'before blaming the worker for relay errors',
      );
    });
  });
}
