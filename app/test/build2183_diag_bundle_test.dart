// Build 2183 — diagnostics bundle (Blocker 2 enablement,
// from the 2026-12-11 W-DIAG audit).
//
// The owner's phone export (04:27 Tehran) could not decide
// the V2Ray freeze: no per-domain evidence, no dial lines,
// no config, no session header — and its xray.log ended
// 00:48:45, NOT covering the failed 02:08/04:17 sessions.
// This build makes the NEXT export decidable (no DNS or
// routing fix for the freeze itself — that is separate work):
//
// - F1: session header in the export (app + core versions,
//   profile/subscription, connect time, log level, QUIC
//   block, sniffing set, remote DNS, routing preset) and
//   full dates on journal lines.
// - F2: live-tunnel per-domain probe, journaled — the
//   decisive gap. Through the LIVE tunnel, never a
//   throwaway core.
// - F3: redacted effective config (dns + routing +
//   inbound sniffing; outbounds never emitted).
// - F6: one-tap Share beside Copy All on the logs page.
// - Per-session xray.log: session start/restart/end
//   markers in the core log, and xray.log.old in the
//   export, so a failed session's evidence survives
//   rotation.
// - F7: the pinned Xray core version.
// - F8: retention — journal ring 300 → 600, diagnostics
//   tail 400 → 800 lines, per-file tail 64 KB → 128 KB,
//   and the blocked-alert line pinned against rotation.
// - G5: per-domain divergence journals a
//   connected-but-partially-blocked line and records one
//   proofUnverified event per session; the total-proof
//   path is untouched.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/app_info.dart';
import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/xray_logs_page.dart';
import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/diagnostics.dart';
import 'package:firefox_vpn/xray/effective_json.dart';
import 'package:firefox_vpn/xray/problem_report.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';
import 'package:firefox_vpn/xray/xray_platform.dart';

String dartSrc(String rel) => File('lib/$rel').readAsStringSync();

String ktSrc(String rel) =>
    File('android/app/src/main/kotlin/com/ralysnd/ember/$rel')
        .readAsStringSync();

Profile _prof() => Profile(
  id: 'p1',
  name: 'Diag Test',
  protocol: Protocol.vless,
  address: 'node-7f3a.example.com',
  port: 443,
  uuidOrPassword: '11111111-2222-4333-8444-555555555555',
  network: 'ws',
  host: 'cdn.example.com',
  security: 'tls',
  sni: 'cdn.example.com',
  fingerprint: 'chrome',
)..subscriptionId = 'sub-diag';

class _FakeXray extends XrayController {
  @override
  Future<String> readLogs() async => '—— xray.log ——\nXRAY-LINE';
}

XrayController _seeded({bool running = false, int? sinceMs}) {
  final x = _FakeXray();
  x.profiles = [_prof()];
  x.selectedProfileId = 'p1';
  if (running) {
    x.state = XrayState(
      running: true,
      name: 'Diag Test',
      sinceMs:
          sinceMs ??
          DateTime(2026, 12, 11, 4, 17).millisecondsSinceEpoch,
      upBytes: 0,
      downBytes: 0,
    );
  }
  return x;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('F1: full dates and the session header', () {
    test('journal lines carry the full date, not time-of-day only', () {
      final atMs = DateTime(2026, 12, 11, 4, 27, 5).millisecondsSinceEpoch;
      final line = DiagEntry(
        atMs: atMs,
        source: 'check',
        text: 'probe',
      ).line;
      expect(line, startsWith('2026-12-11 04:27:05'));
      expect(line, contains('· [check] probe'));
    });

    test('the header names app, core, profile, sub and settings', () {
      final x = _seeded(running: true);
      final header = x.sessionHeaderText();
      expect(header, contains('App $appVersion (build $appBuildNumber)'));
      expect(header, contains(xrayCoreVersion));
      expect(header, contains('Diag Test (p1)'));
      expect(header, contains('sub-diag'));
      expect(header, contains('2026-12-11 04:17:00'));
      expect(header, contains('Log level: ${x.settings.logLevel}'));
      expect(
        header,
        contains('block QUIC: ${x.settings.blockQuic ? 'on' : 'off'}'),
      );
      expect(header, contains('sniffing:'));
      expect(header, contains(x.settings.remoteDns));
      expect(header, contains(x.settings.routingPreset.name));
      x.dispose();
    });

    test('the header is honest when nothing is connected', () {
      final x = _seeded();
      expect(x.sessionHeaderText(), contains('not connected'));
      x.dispose();
    });
  });

  group('F8: retention', () {
    test('the journal ring holds 600 and pins the blocked-alert line', () {
      final journal = DiagnosticsJournal();
      journal.add('connect', 'Connected but blocked — test pin.', ok: false);
      for (var i = 0; i < 650; i++) {
        journal.add('check', 'filler $i');
      }
      expect(DiagnosticsJournal.capacity, 600);
      expect(journal.entries.length, 600);
      expect(
        journal.entries.any((e) => e.text.contains('Connected but blocked')),
        isTrue,
      );
    });
  });

  group('F2/G5: the live-tunnel per-domain probe', () {
    test('divergence is some-answered and some-not, nothing else', () {
      expect(liveProbeHasDivergence({}), isFalse);
      expect(
        liveProbeHasDivergence({'a': 10, 'b': 20}),
        isFalse,
      );
      expect(
        liveProbeHasDivergence({'a': -1, 'b': -1}),
        isFalse,
      );
      expect(
        liveProbeHasDivergence({'a': 10, 'b': -1}),
        isTrue,
      );
    });

    test('the probe journals one line per domain and flags divergence',
        () async {
      final x = _seeded(running: true);
      x.settings.dailyProblemReport = true;
      final answers = <String, int>{
        'www.youtube.com': -1,
        'googlevideo.com': -1,
        'www.telegram.org': 120,
        'www.google.com': 90,
      };
      final results = await x.runLiveDomainProbe(
        probe: (port, host) async => answers[host] ?? -1,
      );
      expect(results, answers);
      final lines = x.diagnostics.entries.map((e) => e.line).toList();
      for (final host in liveTunnelProbeHosts) {
        expect(
          lines.any((l) => l.contains('Live tunnel probe — $host')),
          isTrue,
          reason: '$host gets its own journal line',
        );
      }
      expect(
        lines.any((l) => l.contains('connected-but-partially-blocked')),
        isTrue,
      );
      expect(
        x.problemJournal.events.any(
          (e) =>
              e.type == ProblemTypes.proofUnverified &&
              e.stage == 'live domain probe',
        ),
        isTrue,
      );
      x.dispose();
    });

    test('all-answered journals no partial-block line', () async {
      final x = _seeded(running: true);
      await x.runLiveDomainProbe(probe: (port, host) async => 42);
      expect(
        x.diagnostics.entries.any(
          (e) => e.text.contains('connected-but-partially-blocked'),
        ),
        isFalse,
      );
      x.dispose();
    });

    test('no session means no probe and no journal lines', () async {
      final x = _seeded();
      final results = await x.runLiveDomainProbe(
        probe: (port, host) async => 42,
      );
      expect(results, isEmpty);
      expect(x.diagnostics.entries, isEmpty);
      x.dispose();
    });
  });

  group('F3: the redacted effective config', () {
    test('dns + routing + sniffing only — no address, SNI or key', () {
      final config = buildTunnelConfig(_prof(), XraySettings());
      final text = redactedEffectiveConfigText(config);
      expect(text, contains('"dns"'));
      expect(text, contains('"routing"'));
      expect(text, contains('"sniffing"'));
      expect(text, isNot(contains('"outbounds"')));
      expect(text, isNot(contains('node-7f3a.example.com')));
      expect(text, isNot(contains('11111111-2222-4333-8444-555555555555')));
      expect(text, isNot(contains('cdn.example.com')));
    });

    test('the scrub redacts a secret planted in an emitted section', () {
      final planted = jsonEncode({
        'dns': {
          'servers': [
            {'address': '1.1.1.1', 'password': 'PLANTED-SECRET'},
          ],
        },
        'routing': {'rules': []},
        'outbounds': [
          {'address': 'node-7f3a.example.com', 'uuid': 'PLANTED-UUID'},
        ],
      });
      final text = redactedEffectiveConfigText(planted);
      expect(text, contains('(redacted)'));
      expect(text, isNot(contains('PLANTED-SECRET')));
      expect(text, isNot(contains('PLANTED-UUID')));
      expect(text, isNot(contains('node-7f3a.example.com')));
      // The resolver address itself stays: it is the remote-DNS
      // diagnostic value, not an outbound endpoint.
      expect(text, contains('1.1.1.1'));
    });

    test('unparseable config yields a note, never a throw', () {
      expect(
        redactedEffectiveConfigText('not json'),
        '(effective config unavailable)',
      );
    });
  });

  group('F6/F1/F3: the share bundle', () {
    test('the bundle composes header + logs + redacted config', () async {
      final x = _seeded(running: true);
      final bundle = await x.diagnosticsBundle();
      expect(bundle, contains('Ember diagnostics —'));
      expect(bundle, contains(xrayCoreVersion));
      expect(bundle, contains('—— xray.log ——'));
      expect(bundle, contains('XRAY-LINE'));
      expect(bundle, contains('—— effective config (redacted) ——'));
      expect(bundle, contains('"dns"'));
      expect(bundle, isNot(contains('node-7f3a.example.com')));
      expect(bundle, isNot(contains('11111111-2222-4333-8444-555555555555')));
      x.dispose();
    });

    test('the logs page wires a Share action beside Copy All', () {
      final src = dartSrc('ui/ember/xray_logs_page.dart');
      expect(src.contains('diagnosticsBundle'), isTrue);
      expect(src.contains('XrayPlatform.shareText'), isTrue);
      expect(
        src.contains('emberXrayLogsPageEmberDiagnosticsBundle'),
        isTrue,
      );
      expect(src.contains('emberSettingsShare'), isTrue);
      expect(src.contains('Icons.share_outlined'), isTrue);
      // Copy All survives beside it.
      expect(src.contains('l.copyAll'), isTrue);
    });

    testWidgets('the Share button renders on the logs page', (
      tester,
    ) async {
      final x = _seeded();
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: XrayLogsPage(xray: x),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('Share'), findsOneWidget);
      expect(find.text('Copy'), findsOneWidget);
      x.dispose();
    });
  });

  group('F7: the pinned core version', () {
    test('Dart and Kotlin pin the same core, from the recorded commit', () {
      expect(
        xrayCoreVersion,
        'XTLS v26.11.1 (patterniha/xray-core @ 12fd84e)',
      );
      final service = ktSrc('XrayVpnService.kt');
      expect(service.contains('XRAY_CORE_VERSION'), isTrue);
      expect(
        service.contains('XTLS v26.11.1 (patterniha/xray-core @ 12fd84e)'),
        isTrue,
      );
    });
  });

  group('per-session xray.log: markers and the .old section', () {
    test('the service marks session start/restart/end in xray.log', () {
      final service = ktSrc('XrayVpnService.kt');
      expect(service.contains('appendXrayLogMarker("start")'), isTrue);
      expect(service.contains('appendXrayLogMarker("restart")'), isTrue);
      expect(service.contains('appendXrayLogMarker("end")'), isTrue);
    });

    test('readLogs includes xray.log.old and the wider tails', () {
      final src = dartSrc('xray/xray_controller.dart');
      expect(src.contains("'xray.log.old'"), isTrue);
      expect(src.contains('xray.log.old'), isTrue);
      expect(src.contains('lines.length > 800'), isTrue);
      expect(src.contains('128 * 1024'), isTrue);
    });

    test('the controller journals session start and end lines', () {
      final src = dartSrc('xray/xray_controller.dart');
      expect(src.contains('Session start —'), isTrue);
      expect(src.contains('Session end —'), isTrue);
    });
  });
}
