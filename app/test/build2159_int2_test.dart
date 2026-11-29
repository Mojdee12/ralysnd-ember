// Build 2159 — INT-2 UI wiring source pins.
//
// Every pin reads the wired source and asserts the binding
// by its LOCKED field name, so a renamed field, a dropped
// toggle or a moved panel fails here even before the
// settings-model workstream's fields land. The one runtime
// test is the PsiphonSettings round-trip for the field this
// workstream owns outright (psiphonEdgeScanEnabled).
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/psiphon/psiphon_controller.dart';

String _src(String rel) => File('lib/$rel').readAsStringSync();

void main() {
  final settings = _src('ui/ember/ember_settings.dart');

  group('Build 2159 (INT-2): ember_settings subscription toggles', () {
    test('resilient download + pre-resolve bind the locked fields', () {
      expect(settings, contains("'Resilient subscription download'"));
      expect(settings, contains('s.subResilientDownload'));
      expect(settings, contains("'Pre-resolve subscription servers'"));
      expect(settings, contains('s.subPreresolve'));
    });

    test('they sit beside Fetch via tunnel in the Iran panel', () {
      final fetchAt = settings.indexOf("'Fetch via tunnel'");
      final resilientAt = settings.indexOf('s.subResilientDownload');
      final preresolveAt = settings.indexOf('s.subPreresolve');
      final autoMtuAt = settings.indexOf("'Auto MTU discovery'");
      expect(fetchAt, greaterThan(0));
      expect(resilientAt, greaterThan(fetchAt));
      expect(preresolveAt, greaterThan(resilientAt));
      expect(autoMtuAt, greaterThan(preresolveAt));
    });
  });

  group('Build 2159 (INT-2): ember_settings V2Ray-section toggles', () {
    test('dynamic protocol selection binds its locked field', () {
      expect(settings, contains("'Dynamic protocol selection'"));
      expect(settings, contains('s.dynamicProtocolSelection'));
    });

    test('conflict warnings is a plain row binding its locked field', () {
      expect(settings, contains("'Conflict warnings'"));
      expect(settings, contains('s.conflictWarningsEnabled'));
    });

    test('reuse TUN binds its locked field near the Tunnel bridge row', () {
      expect(settings, contains("'Reuse TUN on reconnect'"));
      expect(settings, contains('s.tunReuseOnReconnect'));
      final bridgeAt = settings.indexOf("label: 'Tunnel bridge'");
      final reuseAt = settings.indexOf('s.tunReuseOnReconnect');
      expect(bridgeAt, greaterThan(0));
      expect(reuseAt, greaterThan(bridgeAt));
    });
  });

  group('Build 2159 (INT-2): Assistant section (B11)', () {
    test('two toggles bind the AppSettings opt-ins by name', () {
      expect(settings, contains("'Assistant: allow checks'"));
      expect(settings, contains('settings.assistantReadsAllowed'));
      expect(settings, contains("'Assistant: allow changes'"));
      expect(settings, contains('settings.assistantChangesAllowed'));
    });

    test('the diagnostics row pushes AssistantPage', () {
      expect(settings, contains("'Assistant diagnostics'"));
      expect(settings, contains('AssistantPage('));
      expect(settings, contains("import 'assistant_page.dart';"));
    });
  });

  group('Build 2159 (INT-2): visual rules panel (B6/B12/B4)', () {
    test('the panel sits immediately after the Custom Rules panel', () {
      final customAt = settings.indexOf('title: l.customRules');
      final visualAt = settings.indexOf("title: 'Visual rules'");
      final subsAt = settings.indexOf('title: l.subscriptionsTitle');
      expect(customAt, greaterThan(0));
      expect(visualAt, greaterThan(customAt));
      expect(subsAt, greaterThan(visualAt));
    });

    test('both gates bind their locked fields, default-off panel shape', () {
      expect(settings, contains('s.visualRulesEnabled'));
      expect(settings, contains('s.serviceExceptionsEnabled'));
      // The stored-rule rows and the Add row live behind the
      // visual gate.
      final gateAt = settings.indexOf('if (s.visualRulesEnabled)');
      final addAt = settings.indexOf("'Add rule'");
      expect(gateAt, greaterThan(0));
      expect(addAt, greaterThan(gateAt));
    });

    test('builder rules decode + persist through builderRulesJson', () {
      expect(settings, contains('BuilderRuleSet.fromJson'));
      expect(settings, contains('s.builderRulesJson = jsonEncode'));
      expect(settings, contains('RuleBuilderPage('));
    });

    test('service exceptions iterate the catalogue and persist picks', () {
      expect(settings, contains('serviceExceptionCatalogue'));
      expect(settings, contains('s.serviceExceptionsJson = jsonEncode'));
      // Proxy/Direct chip pair on each row.
      expect(settings, contains("tag == 'proxy' ? 'Proxy' : 'Direct'"));
    });

    test('B4 import row is gated and reports imported + skipped', () {
      expect(settings, contains('if (s.rulesetImportEnabled)'));
      expect(settings, contains("'Import rule-set from URL'"));
      expect(settings, contains('importRemoteRuleset('));
      expect(settings, contains('result.applyTo(s)'));
      expect(settings, contains('result.skipped'));
    });
  });

  group('Build 2159 (INT-2): profile editor Effective JSON (B8)', () {
    final editor = _src('ui/ember/profile_editor.dart');

    test('the row is gated on effectiveJsonEnabled', () {
      expect(editor, contains('settings.effectiveJsonEnabled'));
      expect(editor, contains("'Effective JSON'"));
    });

    test('it decodes buildTunnelConfig output and pushes the page', () {
      expect(
        editor,
        contains('decodeEffectiveConfig('),
      );
      expect(editor, contains('buildTunnelConfig(saved,'));
      expect(editor, contains('EffectiveJsonPage('));
    });
  });

  group('Build 2159 (INT-2): logs page rule-from-line (B16)', () {
    final logs = _src('ui/ember/xray_logs_page.dart');

    test('the action is gated on visualRulesEnabled via xray.settings', () {
      expect(logs, contains('widget.xray.settings.visualRulesEnabled'));
      expect(logs, contains("'Rule from log line'"));
    });

    test('a null draft says so; a draft opens the builder and persists', () {
      expect(logs, contains('draftRuleFromLogLine(line)'));
      expect(logs, contains("'No target found in that line.'"));
      expect(logs, contains('RuleBuilderPage('));
      expect(logs, contains('settings.builderRulesJson = jsonEncode'));
    });
  });

  group('Build 2159 (INT-2): B9 disabled-with-reason', () {
    final page = _src('ui/ember/rule_builder_page.dart');

    test('the exact reason text is on the page', () {
      expect(
        page,
        contains(
          'Not supported by the Xray core yet — '
          'HTTPS/SVCB queries cannot be filtered per rule.',
        ),
      );
    });

    test('the toggle renders off + disabled, with no setter path', () {
      expect(
        page,
        contains('const MapToggle(value: false, onChanged: null)'),
      );
      // No code path in the page may write the model flag.
      expect(page, isNot(contains('_rule.blockHttpsSvcb = ')));
      expect(page, isNot(contains('value: _rule.blockHttpsSvcb')));
    });
  });

  group('Build 2159 (INT-2): Psiphon edge scan (B1)', () {
    final controller = _src('psiphon/psiphon_controller.dart');
    final pages = _src('ui/ember/psiphon_pages.dart');

    test('settings field exists with a false default', () {
      expect(controller, contains('bool psiphonEdgeScanEnabled = false;'));
    });

    test('connect() gates the scan on the flag at both refresh sites', () {
      final gates = 'if (settings.psiphonEdgeScanEnabled)'
          .allMatches(controller)
          .length;
      expect(gates, 2);
      expect(controller, contains('await _scanEdgesBeforeConnect();'));
    });

    test('the scan runs scanCdnEdges over the candidates with tlsProbe', () {
      expect(controller, contains('scanCdnEdges('));
      expect(controller, contains('edgeScanCandidates(settings.cdnEdges)'));
      expect(controller, contains('tlsProbe('));
      // Hits write back onto the stored edges, then save.
      expect(controller, contains('e.lastOk = true;'));
      expect(controller, contains('e.testedIp = hit.ip;'));
    });

    test('the settings toggle is beside the edgeAutoUse switch', () {
      expect(pages, contains("'Scan CDN edges before connecting'"));
      expect(pages, contains('s.psiphonEdgeScanEnabled = v'));
      expect(pages, contains('TLS handshake'));
      final autoAt = pages.indexOf('settings.edgeAutoUse');
      final scanAt = pages.indexOf("'Scan CDN edges before connecting'");
      expect(scanAt, greaterThan(autoAt));
    });

    test('PsiphonSettings round-trips psiphonEdgeScanEnabled', () {
      final on = PsiphonSettings()..psiphonEdgeScanEnabled = true;
      final json = on.toJson();
      expect(json['psiphonEdgeScanEnabled'], isTrue);
      expect(
        PsiphonSettings.fromJson(json).psiphonEdgeScanEnabled,
        isTrue,
      );
      // Default and absent-key both read OFF.
      expect(PsiphonSettings().psiphonEdgeScanEnabled, isFalse);
      expect(
        PsiphonSettings.fromJson(const {}).psiphonEdgeScanEnabled,
        isFalse,
      );
    });
  });
}
