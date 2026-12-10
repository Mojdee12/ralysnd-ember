// Build 2181 (F4) — W-XRAY contract tests for the sniff guard.
//
// Covers: the per-path learning store (initial states,
// unguarded-failure learning, guarded-success re-probe,
// JSON round-trip + corrupt input), the per-attempt
// decision (gate, masked-SNI rule, transport
// applicability, SOCKS exclusion), the settings defaults
// (OFF) + round-trip, and the config emission (TLS
// fragment chain, HY2 noise decoy, and the no-emission
// cases — a path with no learning data behaves as OFF,
// a transport with no hiding primitive gets nothing).

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/sniff_guard.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

SniffGuardPath _path(String id, SniffGuardRelayKind kind) =>
    SniffGuardPath(profileId: id, kind: kind);

SniffGuardDecision _decide({
  required SniffGuardStore store,
  required SniffGuardPath path,
  String sni = 'cdn.example.com',
  String address = 'a.example.com',
  String security = 'tls',
  String network = 'ws',
  bool sidecarServed = false,
  bool isWireguard = false,
  bool isHysteria2 = false,
  bool guardEnabled = true,
  bool maskedSniOnly = true,
}) => decideSniffGuard(
  guardEnabled: guardEnabled,
  maskedSniOnly: maskedSniOnly,
  store: store,
  path: path,
  sni: sni,
  address: address,
  security: security,
  network: network,
  sidecarServed: sidecarServed,
  isWireguard: isWireguard,
  isHysteria2: isHysteria2,
);

Profile _tlsProfile() => Profile(
  id: 'p1',
  name: 'Node 1',
  protocol: Protocol.vless,
  address: 'a.example.com',
  port: 443,
  uuidOrPassword: '00000000-0000-0000-0000-000000000001',
  network: 'ws',
  path: '/ws',
  security: 'tls',
  sni: 'cdn.example.com',
);

Profile _hy2Profile() => Profile(
  id: 'h1',
  name: 'HY2 Node',
  protocol: Protocol.hysteria2,
  address: 'h.example.com',
  port: 443,
  uuidOrPassword: 'secret-password',
  network: 'hysteria',
  security: 'tls',
  sni: 'cdn.example.com',
);

Map<String, dynamic> _decode(String config) =>
    (jsonDecode(config) as Map).cast<String, dynamic>();

List<Map<String, dynamic>> _outbounds(Map<String, dynamic> c) =>
    (c['outbounds'] as List)
        .cast<Map>()
        .map((e) => e.cast<String, dynamic>())
        .toList();

Map<String, dynamic>? _byTag(Map<String, dynamic> c, String tag) {
  for (final o in _outbounds(c)) {
    if (o['tag'] == tag) return o;
  }
  return null;
}

void main() {
  group('Build 2181 (F4): settings defaults', () {
    test('sniff guard defaults OFF, masked-SNI-only on, remember off', () {
      final s = XraySettings();
      expect(s.sniffGuardEnabled, isFalse);
      expect(s.sniffGuardMaskedSniOnly, isTrue);
      expect(s.sniffGuardRememberRelays, isFalse);
      expect(s.sniffGuardLearnedJson, isEmpty);
    });

    test('sniff guard settings round-trip through JSON', () {
      final s = XraySettings()
        ..sniffGuardEnabled = true
        ..sniffGuardMaskedSniOnly = false
        ..sniffGuardRememberRelays = true
        ..sniffGuardLearnedJson = '{"needsGuard":{"p1|relay":true}}';
      final back = XraySettings.fromJson(s.toJson());
      expect(back.sniffGuardEnabled, isTrue);
      expect(back.sniffGuardMaskedSniOnly, isFalse);
      expect(back.sniffGuardRememberRelays, isTrue);
      expect(
        back.sniffGuardLearnedJson,
        '{"needsGuard":{"p1|relay":true}}',
      );
    });

    test('a stored true survives a load; an absent key stays off', () {
      final back = XraySettings.fromJson({
        'sniffGuardEnabled': true,
      });
      expect(back.sniffGuardEnabled, isTrue);
      expect(back.sniffGuardRememberRelays, isFalse);
    });
  });

  group('Build 2181 (F4): per-path learning store', () {
    test('initial state: relay starts protected, direct/SOCKS start open', () {
      final store = SniffGuardStore();
      expect(
        store.needsGuardFor(_path('p', SniffGuardRelayKind.relay)),
        isTrue,
      );
      expect(
        store.needsGuardFor(_path('p', SniffGuardRelayKind.direct)),
        isFalse,
      );
      expect(
        store.needsGuardFor(_path('p', SniffGuardRelayKind.socks)),
        isFalse,
      );
      // No learning data yet: the initial rule decides.
      expect(
        store.hasLearned(_path('p', SniffGuardRelayKind.relay)),
        isFalse,
      );
    });

    test('an unguarded failure marks the path as needing the guard', () {
      final store = SniffGuardStore();
      final path = _path('p', SniffGuardRelayKind.direct);
      store.recordOutcome(path, success: false, guarded: false);
      expect(store.needsGuardFor(path), isTrue);
      expect(store.hasLearned(path), isTrue);
    });

    test('an unguarded success leaves the path unguarded', () {
      final store = SniffGuardStore();
      final path = _path('p', SniffGuardRelayKind.direct);
      store.recordOutcome(path, success: true, guarded: false);
      expect(store.needsGuardFor(path), isFalse);
    });

    test('three guarded successes re-probe the guard off', () {
      final store = SniffGuardStore();
      final path = _path('p', SniffGuardRelayKind.relay);
      expect(store.needsGuardFor(path), isTrue);
      store.recordOutcome(path, success: true, guarded: true);
      store.recordOutcome(path, success: true, guarded: true);
      expect(store.needsGuardFor(path), isTrue);
      store.recordOutcome(path, success: true, guarded: true);
      expect(store.needsGuardFor(path), isFalse);
    });

    test('a guarded failure teaches nothing about needing the guard', () {
      final store = SniffGuardStore();
      final path = _path('p', SniffGuardRelayKind.relay);
      store.recordOutcome(path, success: false, guarded: true);
      expect(store.needsGuardFor(path), isTrue);
      expect(store.hasLearned(path), isFalse);
    });

    test('learning is per path: direct and relay learn independently', () {
      final store = SniffGuardStore();
      final direct = _path('p', SniffGuardRelayKind.direct);
      final relay = _path('p', SniffGuardRelayKind.relay);
      store.recordOutcome(direct, success: false, guarded: false);
      expect(store.needsGuardFor(direct), isTrue);
      expect(store.needsGuardFor(relay), isTrue);
      // The relay path is still on its initial state, not
      // on the direct path's learning.
      expect(store.hasLearned(relay), isFalse);
    });

    test('JSON round-trip keeps learned state; corrupt input is empty', () {
      final store = SniffGuardStore();
      final path = _path('p', SniffGuardRelayKind.direct);
      store.recordOutcome(path, success: false, guarded: false);
      final back = SniffGuardStore.fromJson(store.toJson());
      expect(back.needsGuardFor(path), isTrue);
      expect(SniffGuardStore.fromJson('not json').needsGuardFor(path), isFalse);
      expect(SniffGuardStore.fromJson(null).needsGuardFor(path), isFalse);
      expect(SniffGuardStore.fromJson({}).needsGuardFor(path), isFalse);
    });
  });

  group('Build 2181 (F4): per-attempt decision', () {
    test('gate off: no decision, no hiding, nothing recorded', () {
      final d = _decide(
        store: SniffGuardStore(),
        path: _path('p', SniffGuardRelayKind.relay),
        guardEnabled: false,
      );
      expect(d.applies, isFalse);
      expect(d.guarded, isFalse);
      expect(d.tlsFragment, isFalse);
      expect(d.quicDecoy, isFalse);
    });

    test('masked-SNI rule: an unmasked SNI never gets hiding', () {
      final store = SniffGuardStore();
      final d = _decide(
        store: store,
        path: _path('p', SniffGuardRelayKind.relay),
        sni: 'a.example.com',
        address: 'a.example.com',
      );
      expect(d.applies, isFalse);
      // With the sub-switch off the same node is eligible.
      final d2 = _decide(
        store: store,
        path: _path('p', SniffGuardRelayKind.relay),
        sni: 'a.example.com',
        address: 'a.example.com',
        maskedSniOnly: false,
      );
      expect(d2.applies, isTrue);
      expect(d2.guarded, isTrue);
    });

    test('relay path with no learning data starts guarded (TLS fragment)', () {
      final d = _decide(
        store: SniffGuardStore(),
        path: _path('p', SniffGuardRelayKind.relay),
      );
      expect(d.applies, isTrue);
      expect(d.guarded, isTrue);
      expect(d.tlsFragment, isTrue);
      expect(d.quicDecoy, isFalse);
    });

    test('direct path with no learning data starts unguarded', () {
      final d = _decide(
        store: SniffGuardStore(),
        path: _path('p', SniffGuardRelayKind.direct),
      );
      expect(d.applies, isTrue);
      expect(d.guarded, isFalse);
      expect(d.tlsFragment, isFalse);
    });

    test('HY2 on a relay path gets the QUIC decoy, not the fragment', () {
      final d = _decide(
        store: SniffGuardStore(),
        path: _path('p', SniffGuardRelayKind.relay),
        isHysteria2: true,
        security: 'tls',
        network: 'hysteria',
      );
      expect(d.applies, isTrue);
      expect(d.guarded, isTrue);
      expect(d.quicDecoy, isTrue);
      expect(d.tlsFragment, isFalse);
    });

    test('QUIC network has no hiding primitive: not applicable', () {
      final d = _decide(
        store: SniffGuardStore(),
        path: _path('p', SniffGuardRelayKind.relay),
        network: 'quic',
      );
      expect(d.applies, isFalse);
      expect(d.guarded, isFalse);
    });

    test('sidecar-served profiles are never guarded (no hiding via SOCKS)', () {
      final d = _decide(
        store: SniffGuardStore(),
        path: _path('p', SniffGuardRelayKind.socks),
        sidecarServed: true,
      );
      expect(d.applies, isFalse);
      expect(d.guarded, isFalse);
    });

    test('WireGuard has no TLS handshake: not applicable', () {
      final d = _decide(
        store: SniffGuardStore(),
        path: _path('p', SniffGuardRelayKind.relay),
        isWireguard: true,
        security: '',
        network: '',
      );
      expect(d.applies, isFalse);
    });

    test('hasMaskedSni: set-and-different only', () {
      expect(hasMaskedSni(sni: 'cdn.example.com', address: 'a.example.com'), isTrue);
      expect(hasMaskedSni(sni: 'a.example.com', address: 'a.example.com'), isFalse);
      expect(hasMaskedSni(sni: '', address: 'a.example.com'), isFalse);
    });
  });

  group('Build 2181 (F4): config emission', () {
    test('guard fragment routes the outbound through frag + emits it', () {
      final s = XraySettings();
      final c = _decode(
        buildTunnelConfig(
          _tlsProfile(),
          s,
          sniffGuardFragment: true,
        ),
      );
      final proxy = _byTag(c, 'proxy')!;
      final sockopt =
          (proxy['streamSettings'] as Map)['sockopt'] as Map;
      expect(sockopt['dialerProxy'], 'frag');
      final frag = _byTag(c, 'frag')!;
      expect((frag['settings'] as Map)['fragment'], isNotNull);
    });

    test('guard off: no dialerProxy, no frag outbound', () {
      final s = XraySettings();
      final c = _decode(buildTunnelConfig(_tlsProfile(), s));
      final proxy = _byTag(c, 'proxy')!;
      final stream = proxy['streamSettings'] as Map?;
      final sockopt = stream?['sockopt'] as Map?;
      expect(sockopt?['dialerProxy'], isNull);
      expect(_byTag(c, 'frag'), isNull);
    });

    test('guard decoy emits the HY2 noise entry; off it is absent', () {
      final s = XraySettings();
      final guarded = _decode(
        buildTunnelConfig(
          _hy2Profile(),
          s,
          sniffGuardQuicDecoy: true,
        ),
      );
      final proxy = _byTag(guarded, 'proxy')!;
      final finalmask =
          (proxy['streamSettings'] as Map)['finalmask'] as Map?;
      final udp = finalmask?['udp'] as List?;
      expect(
        udp?.any(
          (m) => (m as Map)['type'] == 'noise',
        ),
        isTrue,
      );
      final plain = _decode(buildTunnelConfig(_hy2Profile(), s));
      final plainProxy = _byTag(plain, 'proxy')!;
      final plainMask =
          (plainProxy['streamSettings'] as Map)['finalmask'] as Map?;
      expect(plainMask?['udp'], isNull);
    });

    test('guard fragment composes with the global fragment toggle', () {
      final s = XraySettings()..fragmentEnabled = true;
      final c = _decode(
        buildTunnelConfig(
          _tlsProfile(),
          s,
          sniffGuardFragment: true,
        ),
      );
      final proxy = _byTag(c, 'proxy')!;
      final sockopt =
          (proxy['streamSettings'] as Map)['sockopt'] as Map;
      expect(sockopt['dialerProxy'], 'frag');
      expect(_byTag(c, 'frag'), isNotNull);
    });
  });

  group('F4 FIX (review M3): masked-SNI-only is a visible toggle', () {
    test('the Iran-features panel wires it beside the guard', () {
      final panel = File(
        'lib/ui/ember/ember_settings.dart',
      ).readAsStringSync();
      final section = panel.substring(
        panel.indexOf('emberSettingsSniffGuardRememberRelays'),
      );
      expect(section, contains('emberSettingsSniffGuardMaskedSniOnly'));
      expect(section, contains('s.sniffGuardMaskedSniOnly'));
      expect(section, contains('(v) => s.sniffGuardMaskedSniOnly = v,'));
    });

    test('the toggle has English and Persian text', () {
      final en = File('lib/l10n/app_en.arb').readAsStringSync();
      final fa = File('lib/l10n/app_fa.arb').readAsStringSync();
      expect(
        en,
        contains(
          '"emberSettingsSniffGuardMaskedSniOnly": '
          '"Only masked-SNI profiles"',
        ),
      );
      expect(
        fa,
        contains(
          '"emberSettingsSniffGuardMaskedSniOnly": '
          '"فقط پروفایل‌های با SNI ماسک‌شده"',
        ),
      );
      expect(en, contains('"emberSettingsSniffGuardMaskedSniOnlyCaption"'));
      expect(fa, contains('"emberSettingsSniffGuardMaskedSniOnlyCaption"'));
    });

    test('turning it off really widens the guard', () {
      // A relay path whose SNI is the server's own name has
      // no masked SNI: with the toggle ON the guard skips it,
      // with it OFF the guard applies. The toggle is not a
      // label — it changes what gets hidden.
      final on = _decide(
        store: SniffGuardStore(),
        path: _path('p1', SniffGuardRelayKind.relay),
        sni: 'a.example.com',
        address: 'a.example.com',
        maskedSniOnly: true,
      );
      expect(on.applies, isFalse);
      final off = _decide(
        store: SniffGuardStore(),
        path: _path('p1', SniffGuardRelayKind.relay),
        sni: 'a.example.com',
        address: 'a.example.com',
        maskedSniOnly: false,
      );
      expect(off.applies, isTrue);
      expect(off.guarded, isTrue);
      // The default stays the upstream one (on) — now visible
      // in the panel instead of silently true.
      expect(XraySettings().sniffGuardMaskedSniOnly, isTrue);
    });
  });
}
