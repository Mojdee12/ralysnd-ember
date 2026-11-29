// Build 2159 — workstream C4: three small Scope A fixes.
//
//  - O-5: the Mieru management RPC port (mieruRpcPort,
//    28964) joins the reserved Xray port set — the 2149
//    A43-16 pass reserved the other helper ports but
//    missed this one, so a user-editable Xray port could
//    still collide with the Mieru RPC listener.
//  - D-2: AppSettings.autoUpdate now defaults OFF (the
//    in-app updater's launch check is an Ember-added
//    behaviour under the owner's DEFAULT-OFF law). Only
//    the fresh default changed — a stored true still
//    loads as true.
//  - D-3: AppSettings.autostart now defaults OFF (the
//    flag is consumed only by desktop paths; on Android
//    the old default-true was a dead default). Same
//    stored-value rule as D-2.
//  - F-7: Zapret strategies whose args anchor a split
//    position to the SNI (the `+s` positions in
//    zapret_args.dart) are no longer offered by the DPI
//    Lab on profiles with no TLS security / no effective
//    SNI — there is no ClientHello SNI to anchor to, so
//    a "win" there would grade noise.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/xray/dpi_lab.dart';
import 'package:firefox_vpn/xray/mieru_config.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:firefox_vpn/xray/zapret_args.dart';

String _src(String rel) => File('lib/$rel').readAsStringSync();

/// The segment of [source] from [start] to the next [end]
/// marker (or EOF) — the shape the tree's source pins use
/// to scope a claim to one declaration.
String _segment(String source, String start, [String? end]) {
  final at = source.indexOf(start);
  if (at < 0) throw StateError('marker not found: $start');
  final rest = source.substring(at);
  if (end == null) return rest;
  final cut = rest.indexOf(end, start.length);
  return cut < 0 ? rest : rest.substring(0, cut);
}

Profile _plain() => Profile(
  id: 'p1',
  protocol: Protocol.vless,
  name: 'plain',
  address: 'gw.example.net',
  port: 80,
  uuidOrPassword: '00000000-0000-4000-8000-000000000000',
  network: 'tcp',
  security: '',
  sni: '',
);

Profile _tls() => Profile(
  id: 't1',
  protocol: Protocol.vless,
  name: 'tls',
  address: 'nl1.example.net',
  port: 443,
  uuidOrPassword: '00000000-0000-4000-8000-000000000000',
  network: 'tcp',
  security: 'tls',
  sni: 'nl1.example.net',
);

Profile _reality() => Profile(
  id: 'r1',
  protocol: Protocol.vless,
  name: 'reality',
  address: 'de1.example.net',
  port: 443,
  uuidOrPassword: '00000000-0000-4000-8000-000000000000',
  network: 'tcp',
  security: 'reality',
  sni: 'www.example.com',
);

/// The zap strategies whose args carry a `+s` (SNI-relative)
/// position, per the zapret_args.dart table.
const _sniAnchored = [
  'zap-split',
  'zap-tlsrec',
  'zap-disorder',
  'zap-oob',
  'zap-disoob',
];

void main() {
  group('O-5 — 28964 is a reserved Xray port', () {
    test('the Mieru RPC port is the one mieru_config pins', () {
      expect(mieruRpcPort, 28964);
    });

    test('source pin: 28964 sits inside the reserved set', () {
      final setBody = _segment(
        _src('xray/xray_models.dart'),
        'const _xrayReservedPorts = <int>{',
        '};',
      );
      expect(setBody, contains('28964'));
    });

    test('the validator refuses 28964 on either editable port', () {
      // _isReservedXrayPort is private; validateXrayPorts
      // is its public face and names the refused port.
      expect(
        validateXrayPorts(socksPort: 28964, httpPort: 10809),
        contains('28964'),
      );
      expect(
        validateXrayPorts(socksPort: 10808, httpPort: 28964),
        contains('28964'),
      );
      // A neighbouring unreserved port still validates.
      expect(validateXrayPorts(socksPort: 28965, httpPort: 10809), isNull);
    });
  });

  group('D-2 / D-3 — autoUpdate and autostart default OFF', () {
    test('a fresh AppSettings carries both defaults OFF', () {
      final s = AppSettings();
      expect(s.autoUpdate, isFalse);
      expect(s.autostart, isFalse);
    });

    test('a stored true still loads as true (the decode is untouched)',
        () async {
      final dir = Directory.systemTemp.createTempSync('b2159_settings_');
      try {
        File('${dir.path}/app-settings.json').writeAsStringSync(
          jsonEncode({
            'welcome_done': true,
            'auto_update': true,
            'autostart': true,
          }),
        );
        final s = await AppSettings.load(dir.path);
        expect(s.autoUpdate, isTrue);
        expect(s.autostart, isTrue);
      } finally {
        dir.deleteSync(recursive: true);
      }
    });

    test('round-trip: a true chosen in-session persists and reloads true',
        () async {
      final dir = Directory.systemTemp.createTempSync('b2159_settings_');
      try {
        final s = await AppSettings.load(dir.path);
        expect(s.autoUpdate, isFalse);
        expect(s.autostart, isFalse);
        await s.update(autoUpdate: true, autostart: true);
        // update() saves in the background; wait until the
        // document actually lands (the app_settings_test
        // rule — a fixed delay is racy under load).
        final file = File('${dir.path}/app-settings.json');
        final deadline = DateTime.now().add(const Duration(seconds: 5));
        var landed = false;
        while (!landed && DateTime.now().isBefore(deadline)) {
          try {
            final doc =
                jsonDecode(await file.readAsString()) as Map<String, dynamic>;
            landed = doc['auto_update'] == true && doc['autostart'] == true;
          } catch (_) {
            landed = false;
          }
          if (!landed) {
            await Future<void>.delayed(const Duration(milliseconds: 25));
          }
        }
        expect(landed, isTrue, reason: 'settings file did not land in 5 s');
        final again = await AppSettings.load(dir.path);
        expect(again.autoUpdate, isTrue);
        expect(again.autostart, isTrue);
      } finally {
        dir.deleteSync(recursive: true);
      }
    });
  });

  group('F-7 — SNI-anchored zap strategies need a TLS SNI', () {
    test('the anchor classification is derived from the args', () {
      for (final id in _sniAnchored) {
        expect(zapretAnchorsToSni(id), isTrue, reason: id);
      }
      // zap-fake's positions are absolute and its SNI is a
      // decoy — it never reads the profile's own SNI.
      expect(zapretAnchorsToSni('zap-fake'), isFalse);
      // Non-zap ids are never anchored.
      expect(zapretAnchorsToSni('s0'), isFalse);
      expect(zapretAnchorsToSni('no-such-id'), isFalse);
    });

    test('predicate: anchored excluded on plain, included on TLS+SNI', () {
      for (final id in _sniAnchored) {
        final c = dpiLabCandidateById(id)!;
        expect(
          dpiLabCandidatePassesSniAnchor(_plain(), c),
          isFalse,
          reason: '$id on a plain (security \'\') profile',
        );
        expect(
          dpiLabCandidatePassesSniAnchor(_tls(), c),
          isTrue,
          reason: '$id on a TLS profile with SNI',
        );
        // Adversarial M-2: REALITY's ClientHello carries a
        // real SNI too — anchored strategies pass there.
        expect(
          dpiLabCandidatePassesSniAnchor(_reality(), c),
          isTrue,
          reason: '$id on a REALITY profile with SNI',
        );
      }
    });

    test('predicate: the non-anchored strategy passes on both', () {
      final fake = dpiLabCandidateById('zap-fake')!;
      expect(dpiLabCandidatePassesSniAnchor(_plain(), fake), isTrue);
      expect(dpiLabCandidatePassesSniAnchor(_tls(), fake), isTrue);
      // And a config-layer candidate is untouched by the gate.
      final s1 = dpiLabCandidateById('s1')!;
      expect(dpiLabCandidatePassesSniAnchor(_plain(), s1), isTrue);
      expect(dpiLabCandidatePassesSniAnchor(_tls(), s1), isTrue);
    });

    test('the Lab enumeration is wired through the gate', () {
      final plainIds = dpiLabCandidatesFor(_plain()).map((c) => c.id).toSet();
      for (final id in _sniAnchored) {
        expect(plainIds, isNot(contains(id)), reason: '$id on plain');
      }
      final tlsIds = dpiLabCandidatesFor(_tls()).map((c) => c.id).toSet();
      for (final id in _sniAnchored) {
        expect(tlsIds, contains(id), reason: '$id on TLS+SNI');
      }
      // The gate and the offer list agree for every
      // candidate on both profile shapes.
      for (final p in [_plain(), _tls()]) {
        final offered = dpiLabCandidatesFor(p).map((c) => c.id).toSet();
        for (final c in dpiLabCandidates) {
          if (!dpiLabCandidatePassesSniAnchor(p, c)) {
            expect(offered, isNot(contains(c.id)), reason: c.id);
          }
        }
      }
    });
  });
}
