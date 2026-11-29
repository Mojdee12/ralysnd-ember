/// Build 2159 (B11) — assistant diagnostics & exit
/// switching: the pure-Dart function layer over injectable
/// seams, behind two independent opt-ins (reads / changes,
/// both default off).
///
/// Pinned here:
/// - the GATE MATRIX: every function × every opt-in state —
///   reads functions run only with reads on, the switch
///   only with changes on, and a closed gate refuses
///   BEFORE any seam is touched (the seam call counters
///   prove nothing ran);
/// - the staged check's SHORT-CIRCUIT: a DNS failure means
///   the TCP/TLS/HTTP seams are never called and their
///   stages report notRun; the same at each later stage;
/// - the switch refusal when changes are off, including
///   when reads are ON (the opt-ins are independent).
library;

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/assistant/assistant_functions.dart';

/// Seam fakes with call counters: a gate refusal is only
/// proven when the counter stays at zero.
class FakeSeams {
  int dnsCalls = 0;
  int tcpCalls = 0;
  int tlsCalls = 0;
  int httpCalls = 0;
  int exitLookupCalls = 0;
  int exitListCalls = 0;
  int switchCalls = 0;

  bool dnsOk = true;
  bool tcpOk = true;
  bool tlsOk = true;
  int? httpStatus = 200;
  bool switchAccepted = true;
  bool dnsThrows = false;

  AssistantFunctions build(AssistantPermissions permissions) =>
      AssistantFunctions(
        permissions: permissions,
        dnsProbe: (host) async {
          dnsCalls++;
          if (dnsThrows) throw StateError('resolver exploded');
          return dnsOk;
        },
        tcpProbe: (host, port) async {
          tcpCalls++;
          return tcpOk;
        },
        tlsProbe: (host, port) async {
          tlsCalls++;
          return tlsOk;
        },
        httpProbe: (host) async {
          httpCalls++;
          return httpStatus;
        },
        exitLookup: (direction) async {
          exitLookupCalls++;
          return direction == ExitDirection.proxy
              ? const ExitSnapshot(
                  ip: '185.2.3.4',
                  countryCode: 'DE',
                  countryName: 'Germany',
                )
              : const ExitSnapshot(
                  ip: '5.6.7.8',
                  countryCode: 'IR',
                  countryName: 'Iran',
                );
        },
        exitLister: () async {
          exitListCalls++;
          return const [
            AssistantExit(
              id: 'de',
              name: 'Germany',
              countryCode: 'DE',
              active: true,
            ),
            AssistantExit(
              id: 'nl',
              name: 'Netherlands',
              countryCode: 'NL',
              active: false,
            ),
          ];
        },
        switchPerformer: (exitId) async {
          switchCalls++;
          return switchAccepted;
        },
      );
}

const readsOnly = AssistantPermissions(readsAllowed: true);
const changesOnly = AssistantPermissions(changesAllowed: true);
const both = AssistantPermissions(readsAllowed: true, changesAllowed: true);

const catalog = [
  AssistantCatalogEntry(id: '1', name: 'Germany · Berlin', detail: 'vless de.example.com'),
  AssistantCatalogEntry(id: '2', name: 'Netherlands', detail: 'wireguard nl.example.com'),
  AssistantCatalogEntry(id: '3', name: 'Germany · Frankfurt', detail: 'trojan de2.example.com'),
];

void main() {
  group('build 2159 (B11) — the opt-ins default off, independently', () {
    test('defaults and the none constant are both-off', () {
      expect(const AssistantPermissions().readsAllowed, isFalse);
      expect(const AssistantPermissions().changesAllowed, isFalse);
      expect(AssistantPermissions.none, const AssistantPermissions());
    });

    test('JSON round-trips; missing keys read as off', () {
      expect(AssistantPermissions.fromJson(both.toJson()), both);
      expect(
        AssistantPermissions.fromJson(const {}),
        AssistantPermissions.none,
      );
      expect(
        AssistantPermissions.fromJson(const {'readsAllowed': true}),
        readsOnly,
      );
    });
  });

  group('build 2159 (B11) — gate matrix: reads functions', () {
    for (final (label, perms, allowed) in [
      ('none', AssistantPermissions.none, false),
      ('reads only', readsOnly, true),
      ('changes only', changesOnly, false),
      ('both', both, true),
    ]) {
      test('checkAddress with $label → ${allowed ? 'runs' : 'refuses'}',
          () async {
        final seams = FakeSeams();
        final f = seams.build(perms);
        if (allowed) {
          final result = await f.checkAddress('example.com');
          expect(result.ok, isTrue);
          expect(seams.dnsCalls, 1);
        } else {
          await expectLater(
            f.checkAddress('example.com'),
            throwsA(isA<AssistantRefusal>()),
          );
          expect(seams.dnsCalls, 0, reason: 'the seam must not run');
          expect(seams.tcpCalls, 0);
        }
      });

      test('exitInfo with $label → ${allowed ? 'runs' : 'refuses'}',
          () async {
        final seams = FakeSeams();
        final f = seams.build(perms);
        if (allowed) {
          final snap = await f.exitInfo(ExitDirection.proxy);
          expect(snap?.countryCode, 'DE');
          expect(seams.exitLookupCalls, 1);
        } else {
          await expectLater(
            f.exitInfo(ExitDirection.proxy),
            throwsA(isA<AssistantRefusal>()),
          );
          expect(seams.exitLookupCalls, 0);
        }
      });

      test('listExits with $label → ${allowed ? 'runs' : 'refuses'}',
          () async {
        final seams = FakeSeams();
        final f = seams.build(perms);
        if (allowed) {
          expect(await f.listExits(), hasLength(2));
          expect(seams.exitListCalls, 1);
        } else {
          await expectLater(
            f.listExits(),
            throwsA(isA<AssistantRefusal>()),
          );
          expect(seams.exitListCalls, 0);
        }
      });

      test('searchCatalog with $label → ${allowed ? 'runs' : 'refuses'}',
          () {
        final seams = FakeSeams();
        final f = seams.build(perms);
        if (allowed) {
          expect(f.searchCatalog('germany', catalog: catalog), hasLength(2));
        } else {
          expect(
            () => f.searchCatalog('germany', catalog: catalog),
            throwsA(isA<AssistantRefusal>()),
          );
        }
      });
    }
  });

  group('build 2159 (B11) — gate matrix: the switch needs CHANGES', () {
    for (final (label, perms, allowed) in [
      ('none', AssistantPermissions.none, false),
      ('reads only', readsOnly, false),
      ('changes only', changesOnly, true),
      ('both', both, true),
    ]) {
      test('switchExit with $label → ${allowed ? 'runs' : 'refuses'}',
          () async {
        final seams = FakeSeams();
        final f = seams.build(perms);
        if (allowed) {
          final result = await f.switchExit('nl');
          expect(result.ok, isTrue);
          expect(result.exitId, 'nl');
          expect(seams.switchCalls, 1);
        } else {
          await expectLater(
            f.switchExit('nl'),
            throwsA(isA<AssistantRefusal>()),
          );
          expect(
            seams.switchCalls,
            0,
            reason: 'a refused switch must change nothing',
          );
        }
      });
    }

    test('the refusal names the function and the opt-in, plainly',
        () async {
      final f = FakeSeams().build(readsOnly);
      try {
        await f.switchExit('nl');
        fail('the switch should have refused');
      } on AssistantRefusal catch (e) {
        expect(e.function, 'switchExit');
        expect(e.message, contains('Assistant can switch exits'));
      }
    });

    test('a seam-declined switch reports not-ok, not a refusal',
        () async {
      final seams = FakeSeams()..switchAccepted = false;
      final result = await seams.build(both).switchExit('nl');
      expect(result.ok, isFalse);
      expect(result.message, contains('did not accept'));
      expect(seams.switchCalls, 1);
    });
  });

  group('build 2159 (B11) — the staged check', () {
    test('all stages pass, in order, with the pass summary', () async {
      final seams = FakeSeams();
      final result = await seams.build(readsOnly).checkAddress('example.com');
      expect(result.ok, isTrue);
      expect(
        result.stages.map((s) => s.kind),
        CheckStageKind.values,
      );
      expect(
        result.stages.map((s) => s.verdict),
        everyElement(StageVerdict.passed),
      );
      expect(result.firstFailure, isNull);
      expect(result.summary, contains('all passed'));
      expect(seams.httpCalls, 1);
    });

    test('DNS failure short-circuits: later seams never run, '
        'their stages are notRun', () async {
      final seams = FakeSeams()..dnsOk = false;
      final result = await seams.build(readsOnly).checkAddress('dead.example');
      expect(result.ok, isFalse);
      expect(seams.dnsCalls, 1);
      expect(seams.tcpCalls, 0);
      expect(seams.tlsCalls, 0);
      expect(seams.httpCalls, 0);
      expect(result.stages, hasLength(4));
      expect(result.stages[0].verdict, StageVerdict.failed);
      expect(
        result.stages.skip(1).map((s) => s.verdict),
        everyElement(StageVerdict.notRun),
      );
      expect(result.firstFailure?.kind, CheckStageKind.dns);
      expect(result.summary, contains('DNS'));
    });

    test('TCP failure runs DNS only before it', () async {
      final seams = FakeSeams()..tcpOk = false;
      final result = await seams.build(readsOnly).checkAddress('example.com');
      expect(seams.dnsCalls, 1);
      expect(seams.tcpCalls, 1);
      expect(seams.tlsCalls, 0);
      expect(seams.httpCalls, 0);
      expect(result.firstFailure?.kind, CheckStageKind.tcp);
      expect(result.stages[2].verdict, StageVerdict.notRun);
      expect(result.stages[3].verdict, StageVerdict.notRun);
    });

    test('TLS failure stops before HTTP', () async {
      final seams = FakeSeams()..tlsOk = false;
      final result = await seams.build(readsOnly).checkAddress('example.com');
      expect(seams.tlsCalls, 1);
      expect(seams.httpCalls, 0);
      expect(result.firstFailure?.kind, CheckStageKind.tls);
      expect(result.stages[3].verdict, StageVerdict.notRun);
    });

    test('an HTTP stage with no response fails at HTTP', () async {
      final seams = FakeSeams()..httpStatus = null;
      final result = await seams.build(readsOnly).checkAddress('example.com');
      expect(seams.httpCalls, 1);
      expect(result.firstFailure?.kind, CheckStageKind.http);
      expect(result.summary, contains('HTTP'));
    });

    test('an HTTP error status still proves the stage (a response '
        'arrived)', () async {
      final seams = FakeSeams()..httpStatus = 403;
      final result = await seams.build(readsOnly).checkAddress('example.com');
      expect(result.ok, isTrue);
      expect(result.stages[3].detail, contains('403'));
    });

    test('a throwing DNS seam is a DNS failure, not a crash', () async {
      final seams = FakeSeams()..dnsThrows = true;
      final result = await seams.build(readsOnly).checkAddress('example.com');
      expect(result.firstFailure?.kind, CheckStageKind.dns);
      expect(seams.tcpCalls, 0);
    });

    test('the port rides the TCP/TLS stages', () async {
      int? seenPort;
      final f = AssistantFunctions(
        permissions: readsOnly,
        dnsProbe: (_) async => true,
        tcpProbe: (_, port) async {
          seenPort = port;
          return true;
        },
        tlsProbe: (_, port) async => port == 8443,
        httpProbe: (_) async => 200,
        exitLookup: (_) async => null,
        exitLister: () async => const [],
        switchPerformer: (_) async => true,
      );
      final result = await f.checkAddress('example.com', port: 8443);
      expect(seenPort, 8443);
      expect(result.port, 8443);
      expect(result.ok, isTrue);
    });
  });

  group('build 2159 (B11) — exit identity and search', () {
    test('exitInfoBothDirections returns the pair', () async {
      final seams = FakeSeams();
      final pair =
          await seams.build(readsOnly).exitInfoBothDirections();
      expect(pair.proxy?.countryCode, 'DE');
      expect(pair.direct?.countryCode, 'IR');
      expect(pair.proxy?.line, '185.2.3.4 • Germany');
      expect(seams.exitLookupCalls, 2);
    });

    test('search matches name and detail, case-insensitively', () {
      final f = FakeSeams().build(readsOnly);
      expect(f.searchCatalog('BERLIN', catalog: catalog), hasLength(1));
      expect(f.searchCatalog('wireguard', catalog: catalog), hasLength(1));
      expect(f.searchCatalog('example.com', catalog: catalog), hasLength(3));
      expect(f.searchCatalog('tokyo', catalog: catalog), isEmpty);
    });

    test('a blank search matches nothing', () {
      final f = FakeSeams().build(readsOnly);
      expect(f.searchCatalog('   ', catalog: catalog), isEmpty);
      expect(f.searchCatalog('', catalog: catalog), isEmpty);
    });
  });
}
