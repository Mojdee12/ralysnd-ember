// Build 2167 (WS3) — the strategy-leak regression lock.
//
// Convicted on device 2026-12-04 05:31 by the owner's A/B:
// a DPI Lab win ("Zapret split, fine records", candidate
// zap-split) earned against VLESS Senpai servers was filed
// per NETWORK and applied by _dpiLabDial to a foreign
// Trojan+WS+TLS profile on the same network — the shaped
// dial froze under load (Telegram survived, YouTube died);
// turning the Lab OFF fixed it instantly. From 2167 a
// remembered win carries the class key of its earning
// profile (dpiLabClassKey, JSON 'cls') and every
// application path requires an exact class match; a legacy
// win without 'cls' never applies.
//
// What is pinned here:
//  - the class key's composition (protocol | transport |
//    security | host | port | effective SNI);
//  - the convicted case: the zap-split win shape-applies to
//    BOTH profiles below (dpiLabCandidateApplies — the old
//    leak path), yet the class gate admits it ONLY for the
//    earning class;
//  - a legacy win JSON (no 'cls') never applies, not even
//    to the class it was earned on;
//  - the class key round-trips through DpiLabWin /
//    DpiLabMemory JSON;
//  - source pins: both record sites file the class key,
//    _dpiLabDial and the adoption restore gate on it.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/dpi_lab.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

/// The earning profile of the convicted case: VLESS over
/// WS+TLS (the Senpai class the win was proven against).
Profile _vless() => Profile(
  id: 'senpai-1',
  name: 'Senpai VLESS',
  protocol: Protocol.vless,
  address: 'nl1.example.net',
  port: 443,
  uuidOrPassword: '00000000-0000-0000-0000-000000000000',
  network: 'ws',
  security: 'tls',
  sni: 'nl1.example.net',
);

/// The foreign profile of the convicted case: Trojan over
/// WS+TLS on the SAME server — same network, same transport
/// and security, different protocol, so a different class.
Profile _trojan() => Profile(
  id: 'foreign-1',
  name: 'Foreign Trojan',
  protocol: Protocol.trojan,
  address: 'nl1.example.net',
  port: 443,
  uuidOrPassword: 'a-password',
  network: 'ws',
  security: 'tls',
  sni: 'nl1.example.net',
);

DpiLabWin _win(Profile earnedOn) => DpiLabWin(
  candidateId: 'zap-split',
  profileId: earnedOn.id,
  profileName: earnedOn.name,
  ms: 120,
  exitCountry: 'NL',
  verifiedMs: 1000000,
  classKey: dpiLabClassKey(earnedOn),
);

String _src(String rel) => File('lib/$rel').readAsStringSync();

void main() {
  group('dpiLabClassKey — composition', () {
    test('protocol | transport | security | host | port | SNI', () {
      expect(
        dpiLabClassKey(_vless()),
        'vless|ws|tls|nl1.example.net|443|nl1.example.net',
      );
      expect(
        dpiLabClassKey(_trojan()),
        'trojan|ws|tls|nl1.example.net|443|nl1.example.net',
      );
    });

    test('host and SNI are lowercased; the port separates classes', () {
      final shouted = _vless()
        ..address = 'NL1.Example.NET'
        ..sni = 'NL1.EXAMPLE.NET';
      expect(dpiLabClassKey(shouted), dpiLabClassKey(_vless()));
      final otherPort = _vless()..port = 8443;
      expect(dpiLabClassKey(otherPort), isNot(dpiLabClassKey(_vless())));
    });

    test('an empty SNI falls back to the address', () {
      final noSni = _vless()..sni = '';
      expect(
        dpiLabClassKey(noSni),
        'vless|ws|tls|nl1.example.net|443|nl1.example.net',
      );
    });
  });

  group('the convicted case — zap-split must not leak classes', () {
    test('the shape check alone admits BOTH profiles (the old leak)',
        () {
      // This is exactly why the leak happened: the pre-2167
      // gate (shape compatibility) waves the win through
      // onto the foreign profile. The class gate below is
      // the only thing that stops it now.
      expect(dpiLabCandidateApplies('zap-split', _vless()), isTrue);
      expect(dpiLabCandidateApplies('zap-split', _trojan()), isTrue);
    });

    test('a VLESS-earned win does NOT apply to the Trojan profile', () {
      final win = _win(_vless());
      expect(dpiLabWinAppliesTo(win, _trojan()), isFalse);
    });

    test('the same win DOES apply to the earning profile', () {
      final win = _win(_vless());
      expect(dpiLabWinAppliesTo(win, _vless()), isTrue);
      // And the shaped dial it produces is the candidate's
      // own shape (the win still works where it was earned).
      final shaped = profileWithCandidate(_vless(), win.candidateId);
      expect(shaped.zapretStrategy, 'zap-split');
    });

    test('the class is not the profile id: a same-class copy applies',
        () {
      // A subscription refresh replaces the profile object
      // (new id, new name) without changing its class — the
      // win must survive that.
      final refreshed = _vless()
        ..id = 'senpai-1-refreshed'
        ..name = 'Senpai VLESS (2)';
      expect(dpiLabWinAppliesTo(_win(_vless()), refreshed), isTrue);
    });

    test('a different server is a different class, same protocol', () {
      final elsewhere = _vless()
        ..address = 'de1.example.net'
        ..sni = 'de1.example.net';
      expect(dpiLabWinAppliesTo(_win(_vless()), elsewhere), isFalse);
    });
  });

  group('legacy wins — no class key, no application', () {
    test('a stored win without cls reads classKey empty', () {
      final win = DpiLabWin.fromJson({
        'candidate': 'zap-split',
        'profile': 'senpai-1',
        'name': 'Senpai VLESS',
        'ms': 120,
        'cc': 'NL',
        'at': 1000000,
      });
      expect(win, isNotNull);
      expect(win!.classKey, '');
    });

    test('a legacy win never applies — not even to its own class', () {
      final win = DpiLabWin.fromJson({
        'candidate': 'zap-split',
        'profile': 'senpai-1',
        'name': 'Senpai VLESS',
        'ms': 120,
        'cc': 'NL',
        'at': 1000000,
      })!;
      expect(dpiLabWinAppliesTo(win, _vless()), isFalse);
      expect(dpiLabWinAppliesTo(win, _trojan()), isFalse);
    });

    test('a hand-built win with the default class key never applies',
        () {
      const win = DpiLabWin(
        candidateId: 'zap-split',
        profileId: 'senpai-1',
        profileName: 'Senpai VLESS',
        ms: 120,
        exitCountry: 'NL',
        verifiedMs: 1000000,
      );
      expect(win.classKey, '');
      expect(dpiLabWinAppliesTo(win, _vless()), isFalse);
    });
  });

  group('class key JSON round-trip', () {
    test('cls survives DpiLabWin toJson/fromJson', () {
      final win = _win(_vless());
      final json = win.toJson();
      expect(json['cls'], dpiLabClassKey(_vless()));
      final back = DpiLabWin.fromJson(json);
      expect(back, isNotNull);
      expect(back!.classKey, win.classKey);
      expect(dpiLabWinAppliesTo(back, _vless()), isTrue);
      expect(dpiLabWinAppliesTo(back, _trojan()), isFalse);
    });

    test('cls survives a whole DpiLabMemory round-trip', () {
      final memory = DpiLabMemory()..record('wifi:abcd', _win(_vless()));
      final restored = DpiLabMemory.fromJson(memory.toJson());
      final win = restored.lookup(
        'wifi:abcd',
        nowMs: 1000000 + 1000,
      );
      expect(win, isNotNull);
      expect(win!.classKey, dpiLabClassKey(_vless()));
      expect(dpiLabWinAppliesTo(win, _vless()), isTrue);
      expect(dpiLabWinAppliesTo(win, _trojan()), isFalse);
    });
  });

  group('controller wiring (source pins)', () {
    final controller = _src('xray/xray_controller.dart');

    test('both record sites file the earning profile class key', () {
      expect(
        'classKey: dpiLabClassKey(p)'.allMatches(controller).length,
        2,
      );
    });

    test('_dpiLabDial gates on the class before the shape check', () {
      final start = controller.indexOf('? _dpiLabDial(Profile p)');
      final end = controller.indexOf(
        'Future<bool> beginRealPathPhase',
        start,
      );
      expect(start, greaterThanOrEqualTo(0));
      expect(end, greaterThan(start));
      final seg = controller.substring(start, end);
      final classGate = seg.indexOf('dpiLabWinAppliesTo(win, p)');
      final shapeGate = seg.indexOf('dpiLabCandidateApplies(');
      expect(classGate, greaterThanOrEqualTo(0));
      expect(shapeGate, greaterThan(classGate));
    });

    test('the adoption restore gates on the class too', () {
      expect(controller, contains('dpiLabWinAppliesTo(win, adopted)'));
      expect(controller, contains('win.candidateId == stored'));
    });
  });
}
