// Build 2168 — the DPI Lab page locks (owner device
// verdict on 2167: the ticks could not be unticked, the
// page was unusable, a Run tested everything with no real
// selection).
//
// These are REAL-PAYLOAD tests: the real DpiLabPage over
// the real XrayController and the real runDpiLabDiscovery
// sweep. The only stub is the 'app/android' platform
// channel — the native edge — mocked so every probe
// answers "blocked" (ms -1): no candidate passes the
// pre-filter, so the 2166 real-check phase (which borrows
// the tunnel) never opens, exactly as a fully-blocked
// sweep behaves on device. The fixture profile uses an
// IP-literal address, so the controller's server-name pin
// lookup short-circuits and no DNS is attempted.
//
// All fixtures use dummy values.

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/dpi_lab_page.dart';
import 'package:firefox_vpn/ui/ember/ember_theme.dart';
import 'package:firefox_vpn/xray/dpi_lab.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

Profile _profile() => Profile(
  id: 'p1',
  name: 'Lab 2168',
  protocol: Protocol.vless,
  address: '203.0.113.10',
  port: 443,
  uuidOrPassword: '00000000-0000-0000-0000-000000000000',
  network: 'tcp',
  security: 'tls',
  sni: 'nl1.example.net',
);

Widget _ground(Widget child) => MaterialApp(
  debugShowCheckedModeBanner: false,
  theme: ThemeData(
    brightness: Brightness.dark,
    scaffoldBackgroundColor: Ember.bg,
  ),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(
    backgroundColor: Ember.bg,
    body: EmberBackground(banded: true, child: SafeArea(child: child)),
  ),
);

void _device(WidgetTester tester) {
  tester.view.physicalSize = const Size(822, 1830);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

void _mockBlockedProbes() {
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), (
        call,
      ) async {
        if (call.method == 'xrayMeasureDelayEx') {
          return {'ms': -1, 'ip': '', 'countryCode': ''};
        }
        // Build 2190 (LC6-2): the native xrayState always
        // carries the shade-stop sequences; a null reply
        // reads as a failed sample (-1) and the per-probe
        // check now cancels the run could-not-judge.
        if (call.method == 'xrayState') {
          return {
            'running': false,
            'xrayUserStopSeq': 0,
            'labUserStopSeq': 0,
            'awgUserStopSeq': 0,
          };
        }
        // Build 2191 (R2191-1 round 7): the run
        // start baselines the own-process engines'
        // snapshots; none borrowed here.
        if (call.method == 'labEngineSnapshots') {
          return {
            for (final e in ['psiphon', 'lantern', 'ur', 'bridge', 'openvpn'])
              e: {
                'present': false,
                'sinceMs': 0,
                'ageMs': -1,
                'processAlive': false,
              },
          };
        }
        return null;
      });
}

void _unmock() {
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), null);
}

Future<void> _pumpUntil(
  WidgetTester tester,
  bool Function() done, {
  int maxPumps = 400,
}) async {
  for (var i = 0; i < maxPumps; i++) {
    if (done()) return;
    await tester.pump(const Duration(milliseconds: 50));
  }
  expect(done(), isTrue, reason: 'condition not reached in $maxPumps pumps');
}

XrayController _controller(Profile p) {
  final xray = XrayController();
  xray.profiles = [p];
  xray.selectedProfileId = p.id;
  return xray;
}

void main() {
  group('Build 2168 — controller selection + solo plumbing', () {
    test('select all / none move the persisted set exactly', () async {
      final p = _profile();
      final xray = _controller(p);
      addTearDown(xray.dispose);
      final all = {for (final c in dpiLabCandidatesFor(p)) c.id};
      expect(all, isNotEmpty);

      xray.dpiLabSweepExcluded = {'leftover-id'};
      await xray.selectAllDpiLabCandidates();
      expect(xray.dpiLabSweepExcluded, isEmpty);
      // Idempotent: a second select-all changes nothing.
      await xray.selectAllDpiLabCandidates();
      expect(xray.dpiLabSweepExcluded, isEmpty);

      // Select none UNIONS this profile's candidates into
      // the stored set (2168 adversarial fix): an exclusion
      // belonging to a candidate this profile does not
      // offer — another profile's strategy — must survive,
      // exactly as it survives the per-candidate method.
      xray.dpiLabSweepExcluded = {'leftover-id'};
      await xray.selectNoDpiLabCandidates(p);
      expect(xray.dpiLabSweepExcluded, {'leftover-id', ...all});
      // Idempotent: a second select-none changes nothing.
      await xray.selectNoDpiLabCandidates(p);
      expect(xray.dpiLabSweepExcluded, {'leftover-id', ...all});

      // The per-candidate method still works on the
      // bulk-written set (the set is one store, two doors).
      final some = all.first;
      await xray.setDpiLabCandidateExcluded(some, false);
      expect(xray.dpiLabSweepExcluded, {
        'leftover-id',
        ...all.difference({some}),
      });
    });

    test('a solo candidate the profile does not offer is refused', () async {
      final p = _profile();
      final xray = _controller(p);
      addTearDown(xray.dispose);
      xray.settings.dpiLabEnabled = true;
      final results = await xray.runDpiLab(p, soloCandidateId: 'no-such-id');
      expect(results, isEmpty);
    });

    test('the Lab gate still refuses a run when the Lab is off', () async {
      final p = _profile();
      final xray = _controller(p);
      addTearDown(xray.dispose);
      final solo = dpiLabCandidatesFor(p).first.id;
      final results = await xray.runDpiLab(p, soloCandidateId: solo);
      expect(results, isEmpty);
    });
  });

  group('Build 2168 — the Lab page', () {
    setUp(_mockBlockedProbes);
    tearDown(_unmock);

    testWidgets('A: checkbox alone ticks; label tap selects, never ticks (2192)', (
      tester,
    ) async {
      _device(tester);
      final p = _profile();
      final xray = _controller(p);
      addTearDown(xray.dispose);
      final candidates = dpiLabCandidatesFor(p);
      final first = candidates.first;
      await tester.pumpWidget(
        _ground(DpiLabPage(xray: xray, initialProfileId: 'p1')),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      // Everything ticked: the caption says so.
      expect(
        find.text('Tests all ${candidates.length} strategies below.'),
        findsOneWidget,
      );

      final icon = find.byIcon(Icons.check_box_rounded).first;
      // The toggle zone around the icon is a real target.
      final zone = find
          .ancestor(of: icon, matching: find.byType(GestureDetector))
          .first;
      expect(tester.getSize(zone).width, greaterThanOrEqualTo(48));
      expect(tester.getSize(zone).height, greaterThanOrEqualTo(48));

      final centre = tester.getCenter(icon);
      // Build 2192: the checkbox zone alone ticks.
      await tester.tapAt(centre);
      await tester.pump();
      await tester.pump();
      expect(xray.dpiLabSweepExcluded, {first.id});
      expect(
        find.textContaining('of ${candidates.length} strategies'),
        findsOneWidget,
      );

      // 22 px below the icon's centre is outside the old
      // ~21 px height and inside the 48 dp zone: it
      // toggles back.
      await tester.tapAt(centre + const Offset(0, 22));
      await tester.pump();
      await tester.pump();
      expect(xray.dpiLabSweepExcluded, isEmpty);
      expect(
        find.text('Tests all ${candidates.length} strategies below.'),
        findsOneWidget,
      );

      // Build 2192: the label is the SELECT zone — tapping
      // it must never untick (the owner's broken-selection
      // verdict). No result yet, so nothing files either.
      await tester.tap(find.text(first.label));
      await tester.pump();
      await tester.pump();
      expect(xray.dpiLabSweepExcluded, isEmpty);
    });

    testWidgets('B: select none disables Run; select all re-enables it', (
      tester,
    ) async {
      _device(tester);
      final p = _profile();
      final xray = _controller(p);
      addTearDown(xray.dispose);
      final n = dpiLabCandidatesFor(p).length;
      await tester.pumpWidget(
        _ground(DpiLabPage(xray: xray, initialProfileId: 'p1')),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      await tester.tap(find.text('Select none'));
      await tester.pump();
      await tester.pump();
      expect(xray.dpiLabSweepExcluded, hasLength(n));
      expect(
        find.text('Tick at least one strategy below to run.'),
        findsOneWidget,
      );

      // The disabled Run starts nothing.
      await tester.tap(find.text('Run discovery'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(xray.dpiLabSavedFor('p1'), isEmpty);

      await tester.tap(find.text('Select all'));
      await tester.pump();
      await tester.pump();
      expect(xray.dpiLabSweepExcluded, isEmpty);
      expect(find.text('Tests all $n strategies below.'), findsOneWidget);
    });

    testWidgets(
      'C: a solo run probes exactly one candidate and leaves the ticks untouched',
      (tester) async {
        _device(tester);
        final p = _profile();
        final xray = _controller(p);
        addTearDown(xray.dispose);
        xray.settings.dpiLabEnabled = true;
        final candidates = dpiLabCandidatesFor(p);
        final solo = candidates.first;
        final other = candidates[1];
        // A persisted selection that the solo run must not
        // disturb: some OTHER candidate is unticked.
        xray.dpiLabSweepExcluded = {other.id};
        final before = Set<String>.of(xray.dpiLabSweepExcluded);

        await tester.pumpWidget(
          _ground(DpiLabPage(xray: xray, initialProfileId: 'p1')),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 300));

        // The solo action on the solo candidate's row:
        // rows render in probe order, so the first row's
        // action is the first match (and the first row is
        // on screen — the golden renders show the list
        // starting at ≈50% of the first screen).
        await tester.tap(find.text('Test only this').first);
        await _pumpUntil(tester, () => xray.dpiLabSavedFor('p1').isNotEmpty);
        // Let the run finish (the page returns to idle).
        await _pumpUntil(
          tester,
          () => find.text('Run discovery').evaluate().isNotEmpty,
        );

        // Exactly one candidate was probed and recorded.
        final book = xray.dpiLabSavedFor('p1');
        expect(book.keys, [solo.id]);
        expect(book[solo.id]!.verdict, DpiLabVerdict.blocked);
        // The persisted tick selection is byte-identical.
        expect(xray.dpiLabSweepExcluded, before);
        // Every other row still reads Not tested.
        expect(find.text('Not tested'), findsWidgets);
      },
    );

    testWidgets('C2: a solo run of an UNTICKED candidate probes it, and its '
        'no-traffic verdict is scoped — never a full-network claim', (
      tester,
    ) async {
      _device(tester);
      final p = _profile();
      final xray = _controller(p);
      addTearDown(xray.dispose);
      xray.settings.dpiLabEnabled = true;
      final candidates = dpiLabCandidatesFor(p);
      final target = candidates[1];
      // The candidate starts UNTICKED — the primary solo
      // use case: test the one strategy the sweep would
      // skip, without re-ticking it.
      xray.dpiLabSweepExcluded = {target.id};

      await tester.pumpWidget(
        _ground(DpiLabPage(xray: xray, initialProfileId: 'p1')),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      // The second row's solo action (rows render in
      // probe order).
      await tester.tap(find.text('Test only this').at(1));
      await _pumpUntil(tester, () => xray.dpiLabSavedFor('p1').isNotEmpty);
      await _pumpUntil(
        tester,
        () => find.text('Run discovery').evaluate().isNotEmpty,
      );

      // Exactly the unticked candidate was probed, and
      // the tick selection is untouched.
      expect(xray.dpiLabSavedFor('p1').keys, [target.id]);
      expect(xray.dpiLabSweepExcluded, {target.id});

      // The journal's closing line is scoped to the solo
      // probe — the full-network negative verdict must
      // NOT appear (2168 adversarial Blocker fix).
      final journal = xray.diagnostics.entries
          .where((e) => e.source == 'dpilab')
          .map((e) => e.text)
          .toList();
      expect(
        journal.any(
          (t) => t.contains('solo test') && t.contains('were not probed'),
        ),
        isTrue,
        reason: journal.join(' | '),
      );
      expect(
        journal.any(
          (t) => t.contains('no strategy carried traffic on this network'),
        ),
        isFalse,
        reason: journal.join(' | '),
      );

      // The page's no-winner card is scoped the same
      // way: the solo wording shows, the full-network
      // wording never does.
      await tester.scrollUntilVisible(
        find.text('This strategy carried no traffic'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('This strategy carried no traffic'), findsOneWidget);
      expect(find.text('No strategy carried traffic'), findsNothing);
    });

    testWidgets('the new controls are full-size targets too', (tester) async {
      _device(tester);
      final p = _profile();
      final xray = _controller(p);
      addTearDown(xray.dispose);
      await tester.pumpWidget(
        _ground(DpiLabPage(xray: xray, initialProfileId: 'p1')),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      // The defect this build fixes was a 20 px target;
      // the controls it ADDS must not repeat it (2168
      // adversarial fix): select actions and the solo
      // action are ≥48 dp tall, like the tick zone.
      final selectAllZone = find
          .ancestor(
            of: find.text('Select all'),
            matching: find.byType(GestureDetector),
          )
          .first;
      expect(tester.getSize(selectAllZone).height, greaterThanOrEqualTo(48));
      final selectNoneZone = find
          .ancestor(
            of: find.text('Select none'),
            matching: find.byType(GestureDetector),
          )
          .first;
      expect(tester.getSize(selectNoneZone).height, greaterThanOrEqualTo(48));
      final soloZone = find
          .ancestor(
            of: find.text('Test only this').first,
            matching: find.byType(GestureDetector),
          )
          .first;
      expect(tester.getSize(soloZone).height, greaterThanOrEqualTo(48));
    });

    testWidgets('ticks and bulk actions are inert while a run is in flight', (
      tester,
    ) async {
      _device(tester);
      // A slow probe channel: every measurement takes
      // 400 ms of fake time, so the run stays in flight
      // while the taps below land.
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(const MethodChannel('app/android'), (
            call,
          ) async {
            if (call.method == 'xrayMeasureDelayEx') {
              await Future<void>.delayed(const Duration(milliseconds: 400));
              return {'ms': -1, 'ip': '', 'countryCode': ''};
            }
            if (call.method == 'xrayState') {
              return {
                'running': false,
                'xrayUserStopSeq': 0,
                'labUserStopSeq': 0,
                'awgUserStopSeq': 0,
              };
            }
            if (call.method == 'labEngineSnapshots') {
              return {
                for (final e in [
                  'psiphon',
                  'lantern',
                  'ur',
                  'bridge',
                  'openvpn',
                ])
                  e: {
                    'present': false,
                    'sinceMs': 0,
                    'ageMs': -1,
                    'processAlive': false,
                  },
              };
            }
            return null;
          });
      final p = _profile();
      final xray = _controller(p);
      addTearDown(xray.dispose);
      xray.settings.dpiLabEnabled = true;
      final n = dpiLabCandidatesFor(p).length;
      await tester.pumpWidget(
        _ground(DpiLabPage(xray: xray, initialProfileId: 'p1')),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      await tester.tap(find.text('Run discovery'));
      await tester.pump(const Duration(milliseconds: 100));

      // Mid-run: a tick tap and Select none must change
      // nothing.
      final icon = find.byIcon(Icons.check_box_rounded).first;
      await tester.tapAt(tester.getCenter(icon) + const Offset(30, 0));
      await tester.pump();
      await tester.tap(find.text('Select none'));
      await tester.pump();
      expect(xray.dpiLabSweepExcluded, isEmpty);

      // The run still completes the full ticked sweep.
      await _pumpUntil(
        tester,
        () => xray.dpiLabSavedFor('p1').length == n,
        maxPumps: 800,
      );
      expect(xray.dpiLabSweepExcluded, isEmpty);
    });

    testWidgets('E: a legacy full Run still sweeps the whole ticked set', (
      tester,
    ) async {
      _device(tester);
      final p = _profile();
      final xray = _controller(p);
      addTearDown(xray.dispose);
      xray.settings.dpiLabEnabled = true;
      final n = dpiLabCandidatesFor(p).length;
      await tester.pumpWidget(
        _ground(DpiLabPage(xray: xray, initialProfileId: 'p1')),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      await tester.tap(find.text('Run discovery'));
      await _pumpUntil(
        tester,
        () => xray.dpiLabSavedFor('p1').length == n,
        maxPumps: 800,
      );
      expect(xray.dpiLabSavedFor('p1'), hasLength(n));
      expect(xray.dpiLabSweepExcluded, isEmpty);
      // Contrast with C2: a FULL sweep that finds no
      // traffic DOES record the full-network verdict —
      // that wording is earned only by a run that probed
      // every ticked strategy.
      final journal = xray.diagnostics.entries
          .where((e) => e.source == 'dpilab')
          .map((e) => e.text)
          .toList();
      expect(
        journal.any(
          (t) => t.contains('no strategy carried traffic on this network'),
        ),
        isTrue,
        reason: journal.join(' | '),
      );
    });
  });
}
