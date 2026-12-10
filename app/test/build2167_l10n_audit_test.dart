// Build 2167 (WS4): fa-render proof for the full Persian
// localization. Pumps the main Ember pages with locale fa and
// asserts (a) the framework direction is RTL, (b) rendered text
// carries Persian script, and (c) NO English leftover words
// render outside a small allowlist of brand / protocol tokens
// and data. The exhaustive proof is the static audit
// (tool/l10n_sweep.py audit == 0); this test is the render-side
// sample the contract asks for: home, settings, servers, one
// engine page (WARP settings).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/core/core_api.dart';
import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/ui/ember/ember_home.dart';
import 'package:firefox_vpn/ui/ember/ember_servers.dart';
import 'package:firefox_vpn/ui/ember/ember_settings.dart';
import 'package:firefox_vpn/ui/ember/warp_settings_page.dart';
import 'package:firefox_vpn/aether/aether_controller.dart';
import 'package:firefox_vpn/lantern/lantern_controller.dart';
import 'package:firefox_vpn/openvpn/openvpn_controller.dart';
import 'package:firefox_vpn/psiphon/psiphon_controller.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';

/// Brand / protocol / data tokens that legitimately stay Latin
/// in the fa UI (proper nouns and wire tokens, never copy).
const _latinAllowlist = <String>{
  'ember', 'emberwarp', 'ralysnd', 'mozilla', 'v2ray', 'warp', 'masque',
  'wireguard', 'openvpn', 'psiphon', 'lantern', 'dnstt',
  'olcrtc', 'github', 'youtube', 'telegram', 'cloudflare',
  'google', 'quad9', 'tls', 'dns', 'http', 'https', 'www',
  'com', 'net', 'org', 'tcp', 'udp', 'quic', 'reality',
  'socks', 'xhttp', 'api', 'url', 'uuid', 'json', 'vpn',
  'proxy', 'stock', 'zapret', 'senpai', 'aether', 'sing',
  'box', 'tuic', 'snell', 'naive', 'mieru', 'hysteria',
  'shadowsocks', 'trojan', 'vless', 'vmess', 'anytls',
  'shadowtls', 'urnetwork', 'regionhop', 'kumiho',
  'doh', 'sni', 'alpn', 'ipv4', 'ipv6', 'naiveproxy',
  'tailscale', 'openconnect', 'sudoku', 'ssh', 'webrtc',
  'grpc', 'ws', 'http2', 'http3', 'ech', 'awg', 'wg',
  'hysteria2', 'socks5', 'host', 'port',
  // Build 2181: 'guardian' — the Mozilla Guardian relay-pool
  // brand name, kept Latin in the fa shared-relay strings
  // like 'mozilla' and 'kumiho' above; 'tun' — the TUN
  // interface token in the fa L3-bridge caption, same class
  // as 'socks' and 'vpn'.
  'guardian', 'tun',
};

CoreController _deadCore() {
  final core = CoreController(
    () async => throw const CoreUnavailable(CoreProblem.refused, 'test'),
  );
  addTearDown(core.dispose);
  return core;
}

Widget _faApp(Widget child) => MaterialApp(
  locale: const Locale('fa'),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(body: child),
);

Future<void> _pumpFa(WidgetTester tester, Widget page) async {
  await tester.pumpWidget(_faApp(page));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 300));
  expect(tester.takeException(), isNull);
}

List<String> _renderedTexts(WidgetTester tester) {
  final out = <String>[];
  for (final t in tester.widgetList<Text>(find.byType(Text))) {
    final s = t.data ?? t.textSpan?.toPlainText() ?? '';
    if (s.trim().isNotEmpty) out.add(s);
  }
  for (final r in tester.widgetList<RichText>(find.byType(RichText))) {
    final s = r.text.toPlainText();
    if (s.trim().isNotEmpty) out.add(s);
  }
  return out;
}

void _assertFaClean(WidgetTester tester, String pageName) {
  // (a) RTL: the MaterialApp/GlobalWidgets direction for fa.
  final dir = tester.widget<Directionality>(
    find
        .ancestor(
          of: find.byType(Scaffold),
          matching: find.byType(Directionality),
        )
        .first,
  );
  expect(dir.textDirection, TextDirection.rtl,
      reason: '$pageName: fa must render RTL');

  final texts = _renderedTexts(tester);
  expect(texts, isNotEmpty, reason: '$pageName rendered no text');

  // (b) Persian script is actually on screen.
  final faCount =
      texts.where((s) => RegExp(r'[؀-ۿ]').hasMatch(s)).length;
  expect(faCount, greaterThan(0),
      reason: '$pageName: no Persian text rendered');

  // (c) No English leftover words beyond the token allowlist.
  final violations = <String>[];
  for (final s in texts) {
    for (final m in RegExp(r'[A-Za-z][A-Za-z0-9]{2,}').allMatches(s)) {
      final w = m.group(0)!.toLowerCase();
      if (!_latinAllowlist.contains(w)) {
        violations.add('"$w" in "$s"');
      }
    }
  }
  expect(violations, isEmpty,
      reason: '$pageName: English leftovers rendered: $violations');
}

void main() {
  testWidgets('fa render: home', (tester) async {
    final xray = XrayController();
    addTearDown(xray.dispose);
    final psiphon = PsiphonController();
    addTearDown(psiphon.dispose);
    final lantern = LanternController();
    addTearDown(lantern.dispose);
    final openvpn = OpenVpnController();
    addTearDown(openvpn.dispose);
    final warp = AetherController('warp');
    addTearDown(warp.dispose);
    final masque = AetherController('masque');
    addTearDown(masque.dispose);
    await _pumpFa(
      tester,
      EmberHome(
        core: _deadCore(),
        xray: xray,
        psiphon: psiphon,
        lantern: lantern,
        openvpn: openvpn,
        warp: warp,
        masque: masque,
        mode: 1,
        onModeChanged: (_) {},
        onOpenServers: () {},
        onOpenAccounts: () {},
        stopOtherEngine: () async {},
      ),
    );
    _assertFaClean(tester, 'home');
  });

  testWidgets('fa render: settings', (tester) async {
    final xray = XrayController();
    addTearDown(xray.dispose);
    final psiphon = PsiphonController();
    addTearDown(psiphon.dispose);
    final lantern = LanternController();
    addTearDown(lantern.dispose);
    final openvpn = OpenVpnController();
    addTearDown(openvpn.dispose);
    final warp = AetherController('warp');
    addTearDown(warp.dispose);
    final masque = AetherController('masque');
    addTearDown(masque.dispose);
    await _pumpFa(
      tester,
      EmberSettings(
        core: _deadCore(),
        xray: xray,
        psiphon: psiphon,
        lantern: lantern,
        openvpn: openvpn,
        settings: AppSettings(),
        warp: warp,
        masque: masque,
      ),
    );
    _assertFaClean(tester, 'settings');
  });

  testWidgets('fa render: servers', (tester) async {
    final xray = XrayController();
    addTearDown(xray.dispose);
    await _pumpFa(
      tester,
      EmberServers(
        core: _deadCore(),
        xray: xray,
        v2ray: true,
        onOpenAccounts: () {},
      ),
    );
    _assertFaClean(tester, 'servers');
  });

  testWidgets('fa render: engine page (WARP settings)', (tester) async {
    final xray = XrayController();
    addTearDown(xray.dispose);
    await _pumpFa(tester, WarpSettingsPage(xray: xray));
    _assertFaClean(tester, 'warp settings');
  });
}
