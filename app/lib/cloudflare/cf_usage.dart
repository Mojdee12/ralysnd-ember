/// Build 2175 (component 6): usage — a Dart port of the donor's
/// `CfUsage` (scanner/engines/cloud/CfUsage.kt): the Cloudflare
/// GraphQL `workersInvocationsAdaptive` query behind the usage line
/// in the Cloud tab.
///
/// Build 2178: the 2175 port carried only the aggregate
/// `workersUsage` (requests/errors per script). The donor's
/// `CfUsage` ALSO has `failures()` — requests per (script, status)
/// with subrequests and CPU p99 — and `hourly()` — requests per
/// hour and status. The donor logs both on every refresh (tag
/// CfErrors): that is the diagnosis a "57 errors" report needs.
/// Without them the app could show the error count but never say
/// WHAT the errors are, so both are ported here. They read
/// aggregate analytics only (script names, statuses, counts) —
/// no user data is logged or sent anywhere else.
///
/// Time is UTC; a month is capped at 31 days.
library;

import 'dart:collection';
import 'dart:convert';

import '../cloudflare/cloud_account.dart';
import '../cloudflare/cloudflare_http.dart';
import '../cloudflare/plugin_cloudflare_http.dart';

/// One (script, invocation status) row: the donor's
/// `CfUsage.Failure`. `status` is Cloudflare's invocation status —
/// `success`, `clientDisconnected`, `scriptThrewException`,
/// `exceededResources`, `internalError` — NOT the HTTP status:
/// a worker that returns a 404, or passes an upstream 429/502
/// through, still counts as `success` (it returned a response).
/// Only the last three statuses count in the `errors` column.
class CfFailure {
  const CfFailure({
    required this.script,
    required this.status,
    required this.requests,
    required this.errors,
    required this.subrequests,
    required this.cpuP99,
  });

  final String script;
  final String status;
  final int requests;
  final int errors;
  final int subrequests;
  final double cpuP99;
}

class CfUsage {
  // Build 2178 (review M3): the diagnostics go through the routed
  // transport like every other Cloudflare call in this build — the
  // donor's `CfUsage` uses the routed client (`CfUsage.kt:52-55`),
  // and direct works only intermittently on a filtered line.
  CfUsage({CloudflareHttp? http}) : _http = http ?? PluginCloudflareHttp();

  final CloudflareHttp _http;

  static const String query = r'''
query WorkersUsage($accountTag: string, $dateStart: Date!, $dateEnd: Date!, $limit: int!) {
  viewer {
    accounts(filter: {accountTag: $accountTag}) {
      workersInvocationsAdaptive(
        filter: {date_geq: $dateStart, date_leq: $dateEnd}
        orderBy: [datetime_ASC]
        limit: $limit
      ) {
        dimensions { scriptName datetime }
        sum { requests errors }
      }
    }
  }
}''';

  /// The donor's `failures()` query, verbatim shape: per (script,
  /// status) over the last [hours], with subrequests and CPU p99.
  static const String failuresQuery = r'''
query Failures($a: String!, $s: String!, $e: String!) {
  viewer {
    accounts(filter: {accountTag: $a}) {
      workersInvocationsAdaptive(
        limit: 1000
        filter: {datetime_geq: $s, datetime_leq: $e}
      ) {
        dimensions { scriptName status }
        sum { requests errors subrequests }
        quantiles { cpuTimeP99 }
      }
    }
  }
}''';

  /// The donor's `hourly()` query, verbatim shape: requests per
  /// hour and status over the last day.
  static const String hourlyQuery = r'''
query Hourly($a: String!, $s: String!, $e: String!) {
  viewer {
    accounts(filter: {accountTag: $a}) {
      workersInvocationsAdaptive(
        limit: 2000
        filter: {datetime_geq: $s, datetime_leq: $e}
      ) {
        dimensions { datetimeHour status }
        sum { requests }
      }
    }
  }
}''';

  /// The donor's ISO format (`yyyy-MM-dd'T'HH:mm:ss'Z'`, UTC, no
  /// milliseconds) for the failures/hourly windows.
  static String isoUtc(DateTime d) {
    final u = d.toUtc();
    String two(int n) => n.toString().padLeft(2, '0');
    return '${u.year.toString().padLeft(4, '0')}-${two(u.month)}-'
        '${two(u.day)}T${two(u.hour)}:${two(u.minute)}:${two(u.second)}Z';
  }

  /// One GraphQL call: auth headers for [account], the query, and
  /// the decoded `data` — throwing [CloudflareApiException] only
  /// when Cloudflare answers with an `errors` array and no `data`
  /// (donor behaviour: it logs the `errors` array but still parses
  /// the `data` rows — review L3).
  Future<Map<String, dynamic>> _query(
    CloudAccount account,
    String query,
    Map<String, dynamic> variables,
  ) async {
    final headers = account.authScheme == 'global'
        ? {
            'X-Auth-Email': account.email,
            'X-Auth-Key': account.token,
            'Content-Type': 'application/json',
          }
        : {
            'Authorization': 'Bearer ${account.token}',
            'Content-Type': 'application/json',
          };
    final body = jsonEncode({'query': query, 'variables': variables});
    final r = await _http.request(
      'POST',
      Uri.parse('https://api.cloudflare.com/client/v4/graphql'),
      headers: headers,
      body: body,
      timeout: const Duration(seconds: 30),
    );
    final data = jsonDecode(r.body) as Map<String, dynamic>;
    final errs = (data['errors'] as List?) ?? [];
    if (errs.isNotEmpty && data['data'] == null) {
      throw CloudflareApiException('GraphQL: ${errs.first}');
    }
    return data;
  }

  /// The `workersInvocationsAdaptive` rows of a decoded answer,
  /// across every account in it.
  static List<Map<String, dynamic>> _invocations(
    Map<String, dynamic> data,
  ) {
    final accounts = (data['data'] as Map<String, dynamic>?)?['viewer']
        as Map<String, dynamic>?;
    final list = (accounts?['accounts'] as List?) ?? [];
    final out = <Map<String, dynamic>>[];
    for (final acc in list) {
      final inv =
          (acc as Map<String, dynamic>)['workersInvocationsAdaptive'] as List?;
      for (final row in inv ?? []) {
        out.add(row as Map<String, dynamic>);
      }
    }
    return out;
  }

  /// The last [days] of usage, aggregated per script name. Each row
  /// maps to one script: {scriptName, requests, errors}.
  Future<List<Map<String, dynamic>>> workersUsage(
    CloudAccount account, {
    int days = 7,
  }) async {
    final cappedDays = days.clamp(1, 31);
    final end = DateTime.now().toUtc();
    final start = end.subtract(Duration(days: cappedDays));
    String fmt(DateTime d) =>
        '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
    final data = await _query(account, query, {
      'accountTag': account.accountId,
      'dateStart': fmt(start),
      'dateEnd': fmt(end),
      'limit': 10000,
    });
    final rows = <String, Map<String, int>>{};
    for (final row in _invocations(data)) {
      final dims = row['dimensions'] as Map<String, dynamic>?;
      final sum = row['sum'] as Map<String, dynamic>?;
      final name = dims?['scriptName'] as String? ?? 'unknown';
      final slot = rows.putIfAbsent(name, () => {'requests': 0, 'errors': 0});
      slot['requests'] =
          slot['requests']! + ((sum?['requests'] as num?)?.toInt() ?? 0);
      slot['errors'] =
          slot['errors']! + ((sum?['errors'] as num?)?.toInt() ?? 0);
    }
    return rows.entries
        .map((e) => <String, dynamic>{
              'scriptName': e.key,
              'requests': e.value['requests']!,
              'errors': e.value['errors']!,
            })
        .toList(growable: false);
  }

  /// Why a worker failed, from Cloudflare itself (donor
  /// `CfUsage.failures`): requests per (script, status) over the
  /// last [hours], most-requested first. Empty on any failure —
  /// the donor's `getOrElse { emptyList() }`: a missing breakdown
  /// must not fail the usage line. A 6-hour window is the donor's
  /// default; the Cloud tab passes the usage window instead so the
  /// breakdown explains the errors it shows.
  Future<List<CfFailure>> failures(
    CloudAccount account, {
    int hours = 6,
  }) async {
    final now = DateTime.now().toUtc();
    try {
      final data = await _query(account, failuresQuery, {
        'a': account.accountId,
        's': isoUtc(now.subtract(Duration(hours: hours))),
        'e': isoUtc(now),
      });
      final rows = _invocations(data).map((m) {
        final dims = m['dimensions'] as Map<String, dynamic>?;
        final sum = m['sum'] as Map<String, dynamic>?;
        final quantiles = m['quantiles'] as Map<String, dynamic>?;
        return CfFailure(
          script: dims?['scriptName'] as String? ?? '',
          status: dims?['status'] as String? ?? '',
          requests: (sum?['requests'] as num?)?.toInt() ?? 0,
          errors: (sum?['errors'] as num?)?.toInt() ?? 0,
          subrequests: (sum?['subrequests'] as num?)?.toInt() ?? 0,
          cpuP99: (quantiles?['cpuTimeP99'] as num?)?.toDouble() ?? 0,
        );
      }).toList();
      rows.sort((a, b) => b.requests.compareTo(a.requests));
      return rows;
    } catch (_) {
      return const [];
    }
  }

  /// Requests per UTC hour and status over the last day, oldest
  /// first (donor `CfUsage.hourly`): WHEN a failure started is
  /// half the diagnosis. Empty on any failure, as [failures].
  Future<List<({String hour, Map<String, int> byStatus})>> hourly(
    CloudAccount account,
  ) async {
    final now = DateTime.now().toUtc();
    try {
      final data = await _query(account, hourlyQuery, {
        'a': account.accountId,
        's': isoUtc(now.subtract(const Duration(hours: 24))),
        'e': isoUtc(now),
      });
      final byHour = SplayTreeMap<String, Map<String, int>>();
      for (final row in _invocations(data)) {
        final dims = row['dimensions'] as Map<String, dynamic>?;
        final sum = row['sum'] as Map<String, dynamic>?;
        final datetimeHour = dims?['datetimeHour'] as String? ?? '';
        final hour =
            datetimeHour.length >= 13 ? datetimeHour.substring(0, 13) : '';
        if (hour.isEmpty) continue;
        final status = dims?['status'] as String? ?? '';
        final bucket = byHour.putIfAbsent(hour, () => {});
        bucket[status] =
            (bucket[status] ?? 0) + ((sum?['requests'] as num?)?.toInt() ?? 0);
      }
      return byHour.entries
          .map((e) => (hour: e.key, byStatus: e.value))
          .toList(growable: false);
    } catch (_) {
      return const [];
    }
  }
}
