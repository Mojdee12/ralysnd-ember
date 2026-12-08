/// Build 2175 (component 6): usage — a Dart port of the donor's
/// `CfUsage` (scanner/engines/cloud/CfUsage.kt): the Cloudflare
/// GraphQL `workersInvocationsAdaptive` query behind the usage line
/// in the Cloud tab.
///
/// Time is UTC; a month is capped at 31 days.
library;

import 'dart:convert';

import '../cloudflare/cloud_account.dart';
import '../cloudflare/cloudflare_http.dart';

class CfUsage {
  CfUsage({CloudflareHttp? http}) : _http = http ?? DartCloudflareHttp();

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
    final body = jsonEncode({
      'query': query,
      'variables': {
        'accountTag': account.accountId,
        'dateStart': fmt(start),
        'dateEnd': fmt(end),
        'limit': 10000,
      },
    });
    final r = await _http.request(
      'POST',
      Uri.parse('https://api.cloudflare.com/client/v4/graphql'),
      headers: headers,
      body: body,
      timeout: const Duration(seconds: 30),
    );
    final data = jsonDecode(r.body) as Map<String, dynamic>;
    final errs = (data['errors'] as List?) ?? [];
    if (errs.isNotEmpty) {
      throw CloudflareApiException('GraphQL: ${errs.first}');
    }
    final rows = <String, Map<String, int>>{};
    final accounts = (data['data'] as Map<String, dynamic>?)?['viewer']
        as Map<String, dynamic>?;
    final list = (accounts?['accounts'] as List?) ?? [];
    for (final acc in list) {
      final inv = (acc as Map<String, dynamic>)['workersInvocationsAdaptive'] as List?;
      for (final row in inv ?? []) {
        final m = row as Map<String, dynamic>;
        final dims = m['dimensions'] as Map<String, dynamic>?;
        final sum = m['sum'] as Map<String, dynamic>?;
        final name = dims?['scriptName'] as String? ?? 'unknown';
        final slot = rows.putIfAbsent(name, () => {'requests': 0, 'errors': 0});
        slot['requests'] = slot['requests']! + ((sum?['requests'] as num?)?.toInt() ?? 0);
        slot['errors'] = slot['errors']! + ((sum?['errors'] as num?)?.toInt() ?? 0);
      }
    }
    return rows.entries
        .map((e) => <String, dynamic>{
              'scriptName': e.key,
              'requests': e.value['requests']!,
              'errors': e.value['errors']!,
            })
        .toList(growable: false);
  }
}
