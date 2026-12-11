/// Build 2183 — Mozilla items from the owner's phone diagnostics
/// export (2026-12-11).
///
/// (1) The routing lists never arrived, so routing never activated.
/// CoreService now seeds the bundled Chocolate4U lists
/// (assets/mozilla-geo/) into files/core/routing/ at core start.
/// These tests pin the Dart side of that contract: the assets are
/// registered in pubspec and land whole (exact byte counts — the
/// same counts Kotlin checks before installing), so a missing
/// pubspec entry or a truncated file fails here, not on the phone.
///
/// (2) The server-list fetch failed with a TLS handshake timeout
/// and the failure lived only in the core's journal. GET
/// /api/locations now carries fetch_error, and the Servers page
/// shows it. These tests pin the parsing: the field survives the
/// model, and its absence means no error.
library;

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:firefox_vpn/core/models.dart';

void main() {
  test('bundled Mozilla routing lists are present and whole', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const expected = <String, int>{
      'geosite.dat': 8391762,
      'geoip.dat': 16652205,
      'iran.dat': 3544781,
    };
    for (final entry in expected.entries) {
      final data = await rootBundle.load(
        'assets/mozilla-geo/${entry.key}',
      );
      expect(
        data.lengthInBytes,
        entry.value,
        reason: 'assets/mozilla-geo/${entry.key} must land whole',
      );
    }
  });

  test('LocationList carries the server-list fetch error', () {
    final failed = LocationList.fromJson({
      'locations': [],
      'fetch_error':
          'fetching server list: Get "https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/vpn-serverlist/records": net/http: TLS handshake timeout',
    });
    expect(failed.locations, isEmpty);
    expect(failed.fetchError, contains('TLS handshake timeout'));

    final ok = LocationList.fromJson({
      'locations': [
        {'code': 'US', 'name': 'United States'},
      ],
    });
    expect(ok.locations, hasLength(1));
    expect(ok.fetchError, isEmpty);
  });
}
