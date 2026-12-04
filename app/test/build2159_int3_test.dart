/// Build 2159 (INT-3): integration wiring pins + unit tests —
/// B2 warp learning runtime/Aether wiring, B15 TUN-reuse
/// pass-through, B13 conflict gatherer + shell hook, B11
/// assistant settings + page gates.

import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/aether/aether_platform.dart';
import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/assistant/assistant_functions.dart';
import 'package:firefox_vpn/net/conflict_facts.dart';
import 'package:firefox_vpn/ui/ember/assistant_page.dart';
import 'package:firefox_vpn/warp/warp_learning.dart';
import 'package:firefox_vpn/warp/warp_learning_runtime.dart';
import 'package:firefox_vpn/xray/conflict_check.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String dartSrc(String rel) => File('lib/$rel').readAsStringSync();
String ktSrc(String rel) =>
    File('android/app/src/main/kotlin/com/ralysnd/ember/$rel')
        .readAsStringSync();

// HARNESS UPDATED by build 2167 (WS4): AssistantPage reads
// AppLocalizations now, so the widget harness below carries
// the same localization delegates and supported locales the
// production app wires in lib/ui/app.dart — without them
// AppLocalizations.of throws and the page renders empty.
const _l10nDelegates = [
  AppLocalizations.delegate,
  GlobalMaterialLocalizations.delegate,
  GlobalWidgetsLocalizations.delegate,
  GlobalCupertinoLocalizations.delegate,
];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Build 2159 (B2): warp learning runtime', () {
    test('params mappings follow the C7 report', () {
      final fromOptions = WarpLearningRuntime.paramsFromAetherOptions(
        const AetherOptions(
          protocol: 'masque',
          transport: 'h2',
          scan: 'balanced',
          ip: 'v6',
          noize: 'firewall',
        ),
      );
      expect(fromOptions.noiseMode, 'firewall');
      expect(fromOptions.protocol, 'masque');
      expect(fromOptions.transport, 'h2');
      expect(fromOptions.scan, 'balanced');
      expect(fromOptions.ipVersion, 'v6');

      final profile = WarpProfile()
        ..protocol = 'wg'
        ..transport = 'h3'
        ..scan = 'random'
        ..ipVersion = 'dual'
        ..obfuscation = 'quic';
      final fromProfile = WarpLearningRuntime.paramsFromWarpProfile(profile);
      expect(fromProfile.noiseMode, 'quic');
      expect(fromProfile.protocol, 'wg');
      expect(fromProfile.ipVersion, 'dual');
    });

    test('runtime orders the recorded winner first and records', () async {
      final runtime = WarpLearningRuntime(
        store: MemoryWarpLearningStore(),
      );
      const slow = WarpAttemptParams(
        protocol: 'masque',
        transport: 'h3',
        scan: 'turbo',
        ipVersion: 'v4',
      );
      const fast = WarpAttemptParams(
        protocol: 'masque',
        transport: 'h2',
        scan: 'turbo',
        ipVersion: 'v4',
      );
      await runtime.record('wifi', slow, success: false);
      await runtime.record('wifi', fast, success: true);
      final ordered = await runtime.orderFor('wifi', [slow, fast]);
      expect(ordered.first, fast);
      expect(await runtime.winnerFor('wifi'), fast);
      // An unknown network keeps the caller's order.
      final untouched = await runtime.orderFor('mobile', [slow, fast]);
      expect(untouched, [slow, fast]);
    });

    test('source pins: runtime file/API + Aether wiring', () {
      final runtime = dartSrc('warp/warp_learning_runtime.dart');
      expect(runtime, contains("'warp/learning.json'"));
      expect(runtime, contains('AtomicJsonStore'));
      expect(runtime, contains('AndroidCore.dataDir()'));
      expect(runtime, contains('NetworkInfoService'));
      expect(runtime, contains('paramsFromAetherOptions'));
      expect(runtime, contains('paramsFromWarpProfile'));

      final aether = dartSrc('aether/aether_controller.dart');
      expect(aether, contains('warpPerNetworkLearning'));
      expect(aether, contains('warpDeepSearchEnabled'));
      expect(aether, contains('orderFor'));
      expect(aether, contains('_recordAttemptOutcome(true)'));
      expect(aether, contains('_recordAttemptOutcome(false)'));
      expect(aether, contains('decideDeepSearchOffer'));
      expect(aether, contains('deepSearchOffered = true'));
      expect(aether, contains('WarpSearchBudgets.deep'));
      expect(aether, contains('Future<void> deepSearch()'));

      final shell = dartSrc('ui/ember/ember_shell.dart');
      expect(shell, contains('_xray.settings.warpPerNetworkLearning'));
      expect(shell, contains('_xray.settings.warpDeepSearchEnabled'));
    });
  });

  group('Build 2159 (B15): TUN-reuse pass-through', () {
    test('source pins: Dart map key + Kotlin handler + service param', () {
      final platform = dartSrc('xray/xray_platform.dart');
      expect(platform, contains('bool reuseTun = false'));
      expect(platform, contains("'reuseTun': reuseTun"));

      final mainActivity = ktSrc('MainActivity.kt');
      expect(
        mainActivity,
        contains('call.argument<Boolean>("reuseTun") ?: false'),
      );

      final service = ktSrc('XrayVpnService.kt');
      expect(service, contains('reuseTun: Boolean = false'));
    });
  });

  group('Build 2159 (B13): conflict gatherer', () {
    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(
            const MethodChannel('app/android'),
            null,
          );
    });

    test('mocked channel facts map through the real detector', () async {
      String? askedMethod;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), (
            call,
          ) async {
            askedMethod = call.method;
            return {
              'installedKnown': ['com.cloudflare.onedotonedotonedotone'],
              'otherVpnActive': true,
              'alwaysOnOther': false,
              'lockdown': false,
            };
          });
      final warnings = await gatherConflictWarnings();
      expect(askedMethod, 'conflictFacts');
      expect(warnings, hasLength(2));
      expect(warnings.first.kind, ConflictKind.rivalVpnActive);
      expect(
        warnings.map((w) => w.text),
        contains(
          'Another VPN (1.1.1.1) is installed and may fight '
          'Ember for the tunnel.',
        ),
      );
    });

    test('native map mapping: ember never owns the reported transport', () {
      final facts = conflictFactsFromNativeMap({
        'installedKnown': ['com.adguard.android'],
        'otherVpnActive': false,
        'alwaysOnOther': true,
        'lockdown': true,
      });
      expect(facts.installedPackages, {'com.adguard.android'});
      expect(facts.emberOwnsActiveVpn, isFalse);
      expect(facts.alwaysOnVpnEnabled, isTrue);
      expect(facts.alwaysOnLockdownEnabled, isTrue);
      expect(conflictFactsFromNativeMap(null), ConflictFacts.empty);
    });

    test('source pins: native gatherer + shell hook gate', () {
      final mainActivity = ktSrc('MainActivity.kt');
      expect(mainActivity, contains('"conflictFacts"'));
      expect(mainActivity, contains('com.cloudflare.onedotonedotonedotone'));
      expect(mainActivity, contains('com.adguard.android'));
      expect(mainActivity, contains('com.adguard.vpn'));
      expect(mainActivity, contains('com.checkpoint.zonealarm'));
      expect(mainActivity, contains('getPackageInfo'));
      expect(mainActivity, contains('TRANSPORT_VPN'));
      expect(mainActivity, contains('ownerUid'));
      expect(mainActivity, contains('"alwaysOnOther" to false'));
      expect(mainActivity, contains('"lockdown" to false'));

      final shell = dartSrc('ui/ember/ember_shell.dart');
      expect(shell, contains('_xray.settings.conflictWarningsEnabled'));
      expect(shell, contains('gatherConflictWarnings()'));
      expect(shell, contains('_maybeShowConflictWarnings(context)'));
    });
  });

  group('Build 2159 (B11): assistant opt-ins + page', () {
    test('settings fields default off and round-trip', () async {
      final s = AppSettings();
      expect(s.assistantReadsAllowed, isFalse);
      expect(s.assistantChangesAllowed, isFalse);
      s.assistantReadsAllowed = true;
      final json = s.toJson();
      expect(json['assistantReadsAllowed'], isTrue);
      expect(json['assistantChangesAllowed'], isFalse);

      final restored = AppSettings();
      await restored.applyRestoredSettings({
        ...restored.toJson(),
        'assistantReadsAllowed': true,
        'assistantChangesAllowed': true,
      });
      expect(restored.assistantReadsAllowed, isTrue);
      expect(restored.assistantChangesAllowed, isTrue);
    });

    testWidgets('page renders the OFF opt-in states honestly', (
      tester,
    ) async {
      final functions = AssistantFunctions(
        permissions: AssistantPermissions.none,
        dnsProbe: (_) async => true,
        tcpProbe: (_, _) async => true,
        tlsProbe: (_, _) async => true,
        httpProbe: (_) async => 200,
        exitLookup: (_) async => null,
        exitLister: () async => const [],
        switchPerformer: (_) async => false,
      );
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: _l10nDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: AssistantPage(
            xray: XrayController(),
            settings: AppSettings(),
            functions: functions,
          ),
        ),
      );
      expect(find.text('Assistant diagnostics'), findsOneWidget);
      expect(find.textContaining('Assistant reads are OFF'), findsOneWidget);
      expect(
        find.textContaining('Assistant changes are OFF'),
        findsOneWidget,
      );
      // Tapping Check address surfaces the module's plain
      // refusal verbatim — the gate, not a silent no-op.
      await tester.tap(find.text('Check address'));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('not allowed to read'),
        findsOneWidget,
      );
    });

    test('source pins: page binds the real seams', () {
      final page = dartSrc('ui/ember/assistant_page.dart');
      expect(page, contains('Assistant diagnostics'));
      expect(page, contains('resolveFirstIp'));
      expect(page, contains('tcpProbe'));
      expect(page, contains('tlsProbe'));
      expect(page, contains('xray.exitInfo'));
      expect(page, contains('xray.profiles'));
      expect(page, contains('xray.select(p)'));
      expect(page, contains('await xray.connect()'));
      expect(page, contains('settings.assistantReadsAllowed'));
      expect(page, contains('settings.assistantChangesAllowed'));
    });
  });
}
