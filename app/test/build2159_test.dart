// Build 2159 — the build's own master pins: the version,
// the DEFAULT-OFF law applied to every 2159 gate, the
// coordinator's fix-pass wiring (B15 caller, B2 EmberWarp
// hook, B3 UI failure text, B13 shell hook, B2 deep-search
// page action), and a real-payload contract test: a full
// generated tunnel config with the visual-rules and
// service-exception gates ON carries the compiled rules,
// and with the gates OFF it does not.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/psiphon/psiphon_controller.dart';
import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/rule_builder_model.dart';
import 'package:firefox_vpn/xray/service_exceptions.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String _src(String path) => File(path).readAsStringSync();

void main() {
  group('Build 2159: version', () {
    test('pubspec is build 2159', () {
      final pubspec = _src('pubspec.yaml');
      // PIN UPDATED by build 2169: version pin re-pointed 2168 → 2169.
      // PIN UPDATED by build 2170: version pin re-pointed 2169 → 2170.
      // PIN UPDATED by build 2179: version pin re-pointed 2178 → 2179.
      // PIN UPDATED by build 2180: version pin re-pointed 2179 → 2180.
      // PIN UPDATED by build 2181: version pin re-pointed 2180 → 2181.
      // PIN UPDATED by build 2182: version pin re-pointed 2181 → 2182.
      expect(pubspec, contains('version: 2.2.0+2192'));
    });
  });

  group('Build 2159: every new gate defaults OFF', () {
    test('XraySettings 2159 fields', () {
      final s = XraySettings();
      expect(s.subResilientDownload, isFalse);
      expect(s.subPreresolve, isFalse);
      expect(s.rulesetImportEnabled, isFalse);
      expect(s.warpPerNetworkLearning, isFalse);
      expect(s.warpDeepSearchEnabled, isFalse);
      expect(s.dynamicProtocolSelection, isFalse);
      expect(s.balancerPoolEnabled, isFalse);
      expect(s.effectiveJsonEnabled, isFalse);
      expect(s.visualRulesEnabled, isFalse);
      expect(s.serviceExceptionsEnabled, isFalse);
      expect(s.conflictWarningsEnabled, isFalse);
      expect(s.tunReuseOnReconnect, isFalse);
      expect(s.builderRulesJson, isEmpty);
      expect(s.serviceExceptionsJson, isEmpty);
      expect(s.balancerPoolReserveIds, isEmpty);
      expect(s.balancerPoolFailureThreshold, 3);
      expect(s.balancerPoolFailureWindowSec, 60);
      expect(s.balancerPoolQuarantineSec, 120);
    });

    test('AppSettings assistant opt-ins default OFF', () {
      final s = AppSettings();
      expect(s.assistantReadsAllowed, isFalse);
      expect(s.assistantChangesAllowed, isFalse);
    });

    test('PsiphonSettings edge scan defaults OFF', () {
      final s = PsiphonSettings();
      expect(s.psiphonEdgeScanEnabled, isFalse);
    });
  });

  group('Build 2159: real-payload contract (generated config)', () {
    Profile profile() => Profile(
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

    String rulesJsonOf(String configJson) {
      final doc = jsonDecode(configJson) as Map<String, dynamic>;
      final routing = doc['routing'] as Map<String, dynamic>;
      return jsonEncode(routing['rules']);
    }

    test('gates OFF: no builder or exception rules are emitted', () {
      final s = XraySettings();
      final rules = rulesJsonOf(buildTunnelConfig(profile(), s));
      expect(rules, isNot(contains('contract.example')));
      expect(rules, isNot(contains('dl.google.com')));
    });

    test('gates ON: compiled builder rule + Play exception land', () {
      final s = XraySettings()
        ..visualRulesEnabled = true
        ..builderRulesJson = jsonEncode(
          BuilderRuleSet(
            rules: [
              BuilderRule(
                id: 'r1',
                name: 'contract',
                outboundTag: 'direct',
                root: ConditionGroup(
                  conditions: [
                    RuleCondition(
                      kind: RuleConditionKind.domain,
                      values: ['contract.example'],
                    ),
                  ],
                ),
              ),
            ],
          ).toJson(),
        )
        ..serviceExceptionsEnabled = true
        ..serviceExceptionsJson = jsonEncode([
          const ServiceExceptionPick(
            serviceId: 'google-play',
            enabled: true,
            outboundTag: 'direct',
          ).toJson(),
        ]);
      final rules = rulesJsonOf(buildTunnelConfig(profile(), s));
      expect(rules, contains('contract.example'));
      expect(rules, contains('dl.google.com'));
    });

    test('corrupt stored documents change nothing', () {
      final s = XraySettings()
        ..visualRulesEnabled = true
        ..builderRulesJson = '{not json'
        ..serviceExceptionsEnabled = true
        ..serviceExceptionsJson = '[broken';
      final rules = rulesJsonOf(buildTunnelConfig(profile(), s));
      expect(rules, isNot(contains('dl.google.com')));
    });
  });

  group('Build 2159: coordinator fix-pass wiring pins', () {
    test('B15: the setOn caller passes the Settings choice', () {
      final c = _src('lib/xray/xray_controller.dart');
      expect(c, contains('reuseTun: settings.tunReuseOnReconnect'));
    });

    test('B2: the EmberWarp hook records outcomes', () {
      final c = _src('lib/xray/xray_controller.dart');
      expect(c, contains('_recordWarpOutcome2159'));
      expect(c, contains('WarpLearningRuntime.paramsFromWarpProfile'));
      expect(c, contains('settings.warpPerNetworkLearning'));
    });

    test('B3: UI failure sites use the gated headline helper', () {
      expect(_src('lib/xray/sub_fetch.dart'),
          contains('String subFailureText2159'));
      // PIN UPDATED by build 2165: the servers page's only
      // call site was its per-subscription refresh, which
      // moved to the Subscriptions summary band — the
      // helper's UI sites are the accounts page (the band)
      // and the QR pages now.
      for (final f in [
        'lib/ui/ember/qr_pages.dart',
        'lib/ui/ember/ember_accounts.dart',
      ]) {
        expect(_src(f), contains('subFailureText2159('), reason: f);
      }
    });

    test('B13: the shell hook is gated and non-blocking', () {
      final shell = _src('lib/ui/ember/ember_shell.dart');
      expect(shell, contains('_maybeShowConflictWarnings'));
      expect(shell, contains('conflictWarningsEnabled'));
    });

    test('B2: the aether page renders the deep-search offer', () {
      final page = _src('lib/ui/ember/aether_pages.dart');
      expect(page, contains('controller.deepSearchOffered'));
      // PIN UPDATED by build 2167 (WS4): 'Deep search' is
      // localized now — ARB key emberAetherPagesDeepSearch
      // (en text preserved).
      expect(page, contains('label: AppLocalizations.of(context).emberAetherPagesDeepSearch'));
      expect(page, contains('controller.deepSearch()'));
    });

    test('H-1: B2 and B7 gates have real Settings toggles', () {
      final settings = _src('lib/ui/ember/ember_settings.dart');
      // PIN UPDATED by build 2167 (WS4): the gate labels
      // are localized now — ARB keys
      // emberSettingsWarpPerNetworkLearning,
      // emberSettingsWarpDeepSearch and
      // emberSettingsSelfHealingBalancerPools (en texts
      // preserved).
      expect(settings, contains('label: AppLocalizations.of(context).emberSettingsWarpPerNetworkLearning'));
      expect(settings, contains('value: s.warpPerNetworkLearning'));
      expect(settings, contains('label: AppLocalizations.of(context).emberSettingsWarpDeepSearch'));
      expect(settings, contains('value: s.warpDeepSearchEnabled'));
      expect(settings, contains('label: AppLocalizations.of(context).emberSettingsSelfHealingBalancerPools'));
      expect(settings, contains('value: s.balancerPoolEnabled'));
    });

    test('M-1: the conflict dialog never gates the connect', () {
      final shell = _src('lib/ui/ember/ember_shell.dart');
      expect(
        shell,
        contains('unawaited(_maybeShowConflictWarnings(context))'),
      );
    });

    test('L-6: the EmberWarp winner is protocol-guarded', () {
      final c = _src('lib/xray/xray_controller.dart');
      expect(
        c,
        contains('winner.protocol == warpProfile.protocol'),
      );
    });
  });
}
