import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/l10n/app_localizations.dart';

import 'package:firefox_vpn/ui/ember/rule_builder_page.dart';
import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/gateway_profile.dart';
import 'package:firefox_vpn/xray/rule_builder_model.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';

// Build 2162 gates — workstream B (items 7, 8).
//
// Item 7 ("Bypass WARP" routing-rule outbound): a fourth
// rule target writing outboundTag 'ember-exit', offered
// only while the WARP chain overlay is selected
// (chainOverlay == 'warp' — the existing gate is the
// feature's on/off, no new setting). Emission safety:
// buildTunnelConfig DROPS ember-exit rules when the
// overlay is off, so a rule naming a nonexistent outbound
// never reaches the core; with the overlay on, the rule is
// emitted verbatim and the retag topology is intact.
// Item 8 ("Use network gateway" SOCKS outbound): a
// per-profile addressMode ('fixed' default = feature OFF,
// 'gateway'), resolved at connect time on the dial COPY
// only (gateway_profile.dart seam + XrayPlatform
// .getDefaultGateway over the existing 'app/android'
// channel); no gateway → the connect fails with
// StateError('gateway-unavailable'), never a stale dial.

String _read(String path) => File(path).readAsStringSync();

// HARNESS UPDATED by build 2167 (WS4): RuleBuilderPage
// reads AppLocalizations now, so the widget harnesses
// below carry the same localization delegates and
// supported locales the production app wires in
// lib/ui/app.dart — without them AppLocalizations.of
// throws and the page renders empty.
Widget _l10nApp({required Widget home}) => MaterialApp(
  localizationsDelegates: const [
    AppLocalizations.delegate,
    GlobalMaterialLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
  ],
  supportedLocales: AppLocalizations.supportedLocales,
  home: home,
);

Profile _tlsProfile() => Profile(
  id: 'p1',
  name: 't',
  protocol: Protocol.vless,
  address: 'example.com',
  port: 443,
  uuidOrPassword: 'b831381d-6324-4d53-ad4f-8cda48b30811',
  security: 'tls',
  sni: 'example.com',
  fingerprint: 'chrome',
);

XraySettings _settingsWithBypassRule() => XraySettings()
  ..visualRulesEnabled = true
  ..builderRulesJson = jsonEncode(
    BuilderRuleSet(
      rules: [
        BuilderRule(
          id: 'r1',
          name: 'skip warp',
          outboundTag: bypassWarpOutboundTag,
          root: ConditionGroup(
            conditions: [
              RuleCondition(
                kind: RuleConditionKind.domain,
                values: ['bypass.example'],
              ),
            ],
          ),
        ),
      ],
    ).toJson(),
  );

Map<String, dynamic> _decode(String config) =>
    (jsonDecode(config) as Map).cast<String, dynamic>();

List<Map<String, dynamic>> _rules(Map<String, dynamic> c) =>
    ((c['routing'] as Map)['rules'] as List)
        .cast<Map>()
        .map((e) => e.cast<String, dynamic>())
        .toList();

List<Map<String, dynamic>> _outbounds(Map<String, dynamic> c) =>
    (c['outbounds'] as List)
        .cast<Map>()
        .map((e) => e.cast<String, dynamic>())
        .toList();

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('2162 item 7 — Bypass WARP rule outbound', () {
    test('the bypass tag is the overlay retag (one definition)', () {
      expect(bypassWarpOutboundTag, 'ember-exit');
      expect(chainExitTag, bypassWarpOutboundTag);
    });

    test('targets: Bypass WARP exists only under the WARP overlay', () {
      final off = builderRuleOutboundTargets(warpOverlay: false);
      expect(off.map((t) => t.$1), ['proxy', 'direct', 'block']);
      final on = builderRuleOutboundTargets(warpOverlay: true);
      expect(on.map((t) => t.$1), [
        'proxy',
        'direct',
        'block',
        bypassWarpOutboundTag,
      ]);
      expect(on.last.$2, 'Bypass WARP');
    });

    test(
      'overlay ON: the bypass rule is emitted verbatim, topology intact',
      () {
        final c = _decode(
          buildTunnelConfig(
            _tlsProfile(),
            _settingsWithBypassRule(),
            warpOverlay: true,
          ),
        );
        final rules = _rules(c);
        // The builder rule itself (the secondary-socks egress
        // rule also names ember-exit — checked separately
        // below as part of the topology).
        final bypass = rules.where(
          (r) => r['outboundTag'] == chainExitTag && r.containsKey('domain'),
        );
        expect(bypass, hasLength(1));
        expect(bypass.single['domain'], ['bypass.example']);
        // The retag topology the rule relies on: the overlay
        // SOCKS outbound leads wearing 'proxy', the profile's
        // own outbound exists as ember-exit, and the warp
        // core's egress rule routes to it.
        final outs = _outbounds(c);
        expect(outs.first['tag'], 'proxy');
        expect(outs.first['protocol'], 'socks');
        final exit = outs.firstWhere((o) => o['tag'] == chainExitTag);
        expect(exit['protocol'], 'vless');
        final secondary = rules.firstWhere(
          (r) =>
              (r['inboundTag'] as List?)?.contains(warpSecondaryTag) ?? false,
        );
        expect(secondary['outboundTag'], chainExitTag);
      },
    );

    test('overlay OFF: the bypass rule is dropped, the config stays valid', () {
      final c = _decode(
        buildTunnelConfig(_tlsProfile(), _settingsWithBypassRule()),
      );
      final rules = _rules(c);
      expect(
        rules.any((r) => r['outboundTag'] == chainExitTag),
        isFalse,
        reason:
            'a rule naming the nonexistent ember-exit '
            'outbound must never reach the core',
      );
      expect(jsonEncode(c).contains('bypass.example'), isFalse);
      // Otherwise the plain shape: proxy/direct/block
      // outbounds exist and the standard rules remain.
      final tags = _outbounds(c).map((o) => o['tag']).toList();
      expect(tags, containsAll(['proxy', 'direct', 'block']));
      expect(tags.any((t) => t == chainExitTag), isFalse);
      expect(rules, isNotEmpty);
      expect(
        rules.any((r) => r['outboundTag'] == 'proxy'),
        isTrue,
        reason: 'the dns-module rule still routes to proxy',
      );
    });

    test(
      'overlay passed but sidecar-served: still dropped (overlay inactive)',
      () {
        // overlayActive = warpOverlay && sidecarSocksPort == 0
        // in the builder — with a sidecar port the overlay
        // never activates, so the rule must drop too.
        final c = _decode(
          buildTunnelConfig(
            _tlsProfile(),
            _settingsWithBypassRule(),
            warpOverlay: true,
            sidecarSocksPort: 20862,
          ),
        );
        expect(_rules(c).any((r) => r['outboundTag'] == chainExitTag), isFalse);
      },
    );

    test('UI pin: the page offers the chip only under the overlay', () {
      final page = _read('lib/ui/ember/rule_builder_page.dart');
      expect(page, contains('builderRuleOutboundTargets('));
      expect(page, contains('warpOverlay: widget.warpOverlay'));
      expect(page, contains('this.warpOverlay = false'));
      final settings = _read('lib/ui/ember/ember_settings.dart');
      expect(settings, contains("warpOverlay: s.chainOverlay == 'warp'"));
      final logs = _read('lib/ui/ember/xray_logs_page.dart');
      expect(
        logs,
        contains("warpOverlay: widget.xray.settings.chainOverlay == 'warp'"),
      );
      // No new setting was introduced for this item.
      final models = _read('lib/xray/xray_models.dart');
      expect(models, isNot(contains('bypassWarp')));
    });

    testWidgets('N-2: a stored Bypass WARP rule shows an inert hint '
        'while the overlay is off', (tester) async {
      tester.view.physicalSize = const Size(1080, 3600);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      final rule = BuilderRule(
        id: 'r1',
        name: 'sample',
        outboundTag: bypassWarpOutboundTag,
        root: ConditionGroup(
          conditions: [
            RuleCondition(
              kind: RuleConditionKind.domain,
              values: ['example.com'],
            ),
          ],
        ),
      );
      await tester.pumpWidget(
        _l10nApp(home: RuleBuilderPage(initial: rule, onSave: (_) {})),
      );
      await tester.pump();
      expect(find.textContaining('inactive'), findsOneWidget);
      // With the overlay on the rule is live — no hint.
      await tester.pumpWidget(
        _l10nApp(
          home: RuleBuilderPage(
            initial: rule,
            onSave: (_) {},
            warpOverlay: true,
          ),
        ),
      );
      await tester.pump();
      expect(find.textContaining('inactive'), findsNothing);
    });

    testWidgets('the Bypass WARP chip renders only with warpOverlay', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1080, 3600);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      BuilderRule rule() => BuilderRule(
        id: 'r1',
        name: 'sample',
        root: ConditionGroup(
          conditions: [
            RuleCondition(
              kind: RuleConditionKind.domain,
              values: ['example.com'],
            ),
          ],
        ),
      );
      await tester.pumpWidget(
        _l10nApp(
          home: RuleBuilderPage(initial: rule(), onSave: (_) {}),
        ),
      );
      await tester.pump();
      expect(find.text('Bypass WARP'), findsNothing);
      await tester.pumpWidget(
        _l10nApp(
          home: RuleBuilderPage(
            initial: rule(),
            onSave: (_) {},
            warpOverlay: true,
          ),
        ),
      );
      await tester.pump();
      expect(find.text('Bypass WARP'), findsOneWidget);
      // Tapping it writes the ember-exit tag.
      BuilderRule? saved;
      await tester.pumpWidget(
        _l10nApp(
          home: RuleBuilderPage(
            initial: rule(),
            onSave: (r) => saved = r,
            warpOverlay: true,
          ),
        ),
      );
      await tester.pump();
      await tester.tap(find.text('Bypass WARP'));
      await tester.pump();
      await tester.tap(find.text('Save'));
      await tester.pump();
      expect(saved?.outboundTag, bypassWarpOutboundTag);
    });
  });

  group('2162 item 8 — network-gateway SOCKS outbound', () {
    Profile socks({String mode = 'fixed', String address = '10.0.0.8'}) =>
        Profile(
          id: 's1',
          name: 'lan socks',
          protocol: Protocol.socks,
          address: address,
          port: 1080,
          addressMode: mode,
        );

    test('addressMode defaults to fixed (feature OFF)', () {
      expect(Profile(id: 'x', protocol: Protocol.socks).addressMode, 'fixed');
      expect(socks().addressMode, 'fixed');
    });

    test('codec round-trip: gateway survives, absent/garbage read fixed', () {
      final restored = Profile.fromJson(socks(mode: 'gateway').toJson());
      expect(restored.addressMode, 'gateway');
      expect(restored.address, '10.0.0.8');
      expect(restored.port, 1080);
      // A pre-2162 store carries no key at all.
      final legacy = socks().toJson()..remove('addressMode');
      expect(Profile.fromJson(legacy).addressMode, 'fixed');
      // Garbage never enables the feature.
      final garbage = socks().toJson()..['addressMode'] = 'sideways';
      expect(Profile.fromJson(garbage).addressMode, 'fixed');
      final wrongType = socks().toJson()..['addressMode'] = 7;
      expect(Profile.fromJson(wrongType).addressMode, 'fixed');
    });

    test('the seam: fixed profiles pass through untouched (no copy)', () {
      final p = socks();
      final dial = gatewayDialProfile(p, '192.168.1.1');
      expect(identical(dial, p), isTrue);
      expect(dial!.address, '10.0.0.8');
      // Even a null gateway is irrelevant for a fixed profile.
      expect(identical(gatewayDialProfile(p, null), p), isTrue);
    });

    test('the seam: gateway substitution lands on a copy only', () {
      final stored = socks(mode: 'gateway', address: '10.9.9.9');
      final dial = gatewayDialProfile(stored, '192.168.1.1');
      expect(dial, isNotNull);
      expect(identical(dial, stored), isFalse);
      expect(dial!.address, '192.168.1.1');
      expect(dial.port, 1080);
      expect(dial.addressMode, 'gateway');
      // The stored profile is unmutated.
      expect(stored.address, '10.9.9.9');
    });

    test('the seam: no gateway → null (the connect must fail)', () {
      final p = socks(mode: 'gateway');
      expect(gatewayDialProfile(p, null), isNull);
      expect(gatewayDialProfile(p, ''), isNull);
      expect(gatewayDialProfile(p, '   '), isNull);
      expect(profileUsesGateway(p), isTrue);
      expect(profileUsesGateway(socks()), isFalse);
    });

    test('W-3: a non-address gateway string is rejected, not dialed', () {
      final p = socks(mode: 'gateway');
      expect(gatewayDialProfile(p, 'router.local'), isNull);
      expect(gatewayDialProfile(p, '999.1.1.1'), isNull);
      expect(gatewayDialProfile(p, '192.168.1'), isNull);
      expect(gatewayDialProfile(p, 'not an address'), isNull);
      expect(isGatewayAddress2162('192.168.1.1'), isTrue);
      expect(isGatewayAddress2162('2001:db8::1'), isTrue);
      expect(isGatewayAddress2162('router.local'), isFalse);
      // IPv6 is accepted, and a zone id is stripped rather
      // than passed verbatim to the core.
      expect(
        gatewayDialProfile(p, '2001:db8::1')!.address,
        '2001:db8::1',
      );
      expect(
        gatewayDialProfile(p, 'fe80::1%wlan0')!.address,
        'fe80::1',
      );
    });

    test('N-6: gateway mode is SOCKS-only, matching the editor', () {
      final vlessGateway = Profile(
        id: 'v1',
        protocol: Protocol.vless,
        address: 'v.example.com',
        port: 443,
        uuidOrPassword: 'u',
        addressMode: 'gateway',
      );
      expect(profileUsesGateway(vlessGateway), isFalse);
      // And its dial profile passes through with its stored
      // address — no silent substitution for non-SOCKS.
      expect(
        identical(gatewayDialProfile(vlessGateway, '192.168.1.1'), vlessGateway),
        isTrue,
      );
    });

    test('W-4: gateway members are excluded from balancer emission (pins)',
        () {
      final c = _read('lib/xray/xray_controller.dart');
      expect(c.contains('!profileUsesGateway(m)'), isTrue);
      expect(c.contains('!profileUsesGateway(p))'), isTrue); // pool reserves
      // The delay test stamps gateway profiles inconclusive.
      expect(c.contains("p.delayStage = 'gateway-unresolved';"), isTrue);
    });

    test('W-6: the editor warns that SOCKS credentials go to the gateway',
        () {
      final editor = _read('lib/ui/ember/profile_editor.dart');
      // PIN UPDATED by build 2167 (WS4): the warning note
      // is localized — ARB key
      // emberProfileEditorAddressTheCurrentNetwork (en
      // text preserved in app_en.arb, incl. 'they will be
      // sent to that gateway host — only use this mode on
      // networks you trust.').
      expect(editor.contains('emberProfileEditorAddressTheCurrentNetwork'), isTrue);
    });

    test(
      'the resolved copy builds an ordinary SOCKS outbound to the gateway',
      () {
        final dial = gatewayDialProfile(
          socks(mode: 'gateway', address: ''),
          '192.168.1.1',
        )!;
        final c = _decode(buildTunnelConfig(dial, XraySettings()));
        final proxy = _outbounds(c).firstWhere((o) => o['tag'] == 'proxy');
        expect(proxy['protocol'], 'socks');
        final servers = ((proxy['settings'] as Map)['servers'] as List)
            .cast<Map>();
        expect(servers.single['address'], '192.168.1.1');
        expect(servers.single['port'], 1080);
      },
    );

    test(
      'the platform wrapper returns the channel answer, null on failure',
      () async {
        final calls = <MethodCall>[];
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(const MethodChannel('app/android'), (
              call,
            ) async {
              calls.add(call);
              return '192.168.1.1';
            });
        addTearDown(
          () => TestDefaultBinaryMessengerBinding
              .instance
              .defaultBinaryMessenger
              .setMockMethodCallHandler(
                const MethodChannel('app/android'),
                null,
              ),
        );
        expect(await XrayPlatform.getDefaultGateway(), '192.168.1.1');
        expect(calls.single.method, 'getDefaultGateway');
      },
    );

    test('connect wiring: resolution, substitution, plain-word failure', () {
      final c = _read('lib/xray/xray_controller.dart');
      expect(c, contains('if (profileUsesGateway(dialProfile))'));
      expect(c, contains('await XrayPlatform.getDefaultGateway()'));
      expect(c, contains('gatewayDialProfile(dialProfile, gateway)'));
      expect(c, contains("throw StateError('gateway-unavailable');"));
      // The balancer path is excluded for gateway profiles
      // (its members would dial their stored addresses).
      expect(c, contains('!profileUsesGateway(p) &&'));
      // The user sees plain words, never the raw code.
      final shell = _read('lib/ui/ember/ember_shell.dart');
      expect(shell, contains("'gateway-unavailable' =>"));
      // PIN UPDATED by build 2167 (WS4): the plain words
      // are localized — ARB key emberShellThisConfigUsesThe
      // (en text preserved in app_en.arb: 'This config uses
      // the network gateway as its server address, but this
      // network has no default gateway.').
      expect(shell, contains('emberShellThisConfigUsesThe'));
      final presets = _read('lib/ui/ember/quick_presets.dart');
      expect(presets, contains("case 'gateway-unavailable':"));
    });

    test('Kotlin handler: link-properties routes, DHCP fallback, null', () {
      final kt = _read(
        'android/app/src/main/kotlin/com/ralysnd/ember/MainActivity.kt',
      );
      expect(kt, contains('"getDefaultGateway" ->'));
      expect(kt, contains('result.success(defaultGatewayAddress())'));
      expect(kt, contains('cm.getLinkProperties(network)'));
      expect(kt, contains('route.isDefaultRoute'));
      expect(kt, contains('route.gateway'));
      expect(kt, contains('dhcpInfo'));
      expect(kt, contains('dhcp?.gateway'));
    });

    test('editor pin: SOCKS-only mode choice + gateway note + save exempt', () {
      final editor = _read('lib/ui/ember/profile_editor.dart');
      expect(editor, contains("if (proto == Protocol.socks)"));
      // PIN UPDATED by build 2167 (WS4): the mode choice
      // labels and the gateway note are localized — ARB
      // keys emberProfileEditorAddressMode ('Address
      // mode'), emberProfileEditorFixedAddress ('Fixed
      // address'), emberProfileEditorNetworkGateway
      // ('Network gateway') and
      // emberProfileEditorAddressTheCurrentNetwork (en
      // text preserved in app_en.arb, incl. "the current
      // network's gateway is used…").
      expect(editor, contains('emberProfileEditorAddressMode'));
      expect(editor, contains("('fixed', AppLocalizations.of(context).emberProfileEditorFixedAddress)"));
      expect(editor, contains("('gateway', AppLocalizations.of(context).emberProfileEditorNetworkGateway)"));
      expect(
        editor,
        contains("proto == Protocol.socks && _addressMode == 'gateway'"),
      );
      expect(editor, contains('emberProfileEditorAddressTheCurrentNetwork'));
      expect(editor, contains('..addressMode = _addressMode'));
      expect(editor, contains('_addressMode = _p.addressMode;'));
    });
  });
}
