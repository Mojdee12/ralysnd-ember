// Build 2170 — WS-2 home-layout regression matrix (F-01…F-05,
// F-11; the owner's strictness order, 2026-12-05).
//
// The 2168 failure shipped because every check scrolled
// first or rendered a fragment: the broken state is the
// DEFAULT state (scroll offset 0, right after a face
// switch recreates the home). This matrix therefore pumps
// the REAL shell (VpnApp) with the REAL EmberHome, at the
// owner's device class (411×914) AND the small class
// (360×740), at font scale 1.0 AND the app's design maximum
// 1.3, and asserts AT OFFSET 0, without any scrolling:
//   - no exception (overflow errors included),
//   - every hero-tier word (Ember.hero, 54 sp) fully inside
//     the home viewport,
//   - in disconnected states, the face's full ESSENTIAL
//     BLOCK fully inside the first viewport.
//
// Recorded exemptions (not silent): WARP and MASQUE assert
// hero-in-viewport + no exceptions only — their panels'
// essential blocks are findings F-06/F-07, frozen out of
// this build's scope for a later layout build. The
// WireGuard session table is likewise detail (F-08); its
// essential block is the hero name + endpoint line.
//
// The harness is home_r1_render_test.dart's: a real store
// document under a mocked dataDir, the 'app/android'
// channel answering xrayState/xrayExitInfo, real fonts,
// and the runAsync/pump interleave that lets the load
// chain land.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/app_settings.dart';
import 'package:firefox_vpn/core/core_controller.dart';
import 'package:firefox_vpn/openvpn/openvpn_models.dart';
import 'package:firefox_vpn/ui/app.dart';
import 'package:firefox_vpn/ui/ember/ember_home.dart';
import 'package:firefox_vpn/ui/ember/ember_theme.dart';
import 'package:firefox_vpn/xray/iran_features_2147.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

import 'widget_test.dart' as wt;

Future<void> _loadRealFonts() async {
  Future<void> load(String family, List<String> files) async {
    if (!files.every((f) => File(f).existsSync())) return;
    final loader = FontLoader(family);
    for (final f in files) {
      final bytes = await File(f).readAsBytes();
      loader.addFont(
        Future.value(ByteData.view(Uint8List.fromList(bytes).buffer)),
      );
    }
    await loader.load();
  }

  final sdkFonts = [
    if (Platform.environment['FLUTTER_ROOT'] != null)
      '${Platform.environment['FLUTTER_ROOT']}/bin/cache/artifacts/material_fonts',
    '/home/hatch/workspace/ember-app/toolchain/flutter/bin/cache/artifacts/material_fonts',
  ];
  for (final dir in sdkFonts) {
    await load('Roboto', [
      '$dir/Roboto-Regular.ttf',
      '$dir/Roboto-Medium.ttf',
      '$dir/Roboto-Bold.ttf',
      '$dir/Roboto-Italic.ttf',
      '$dir/Roboto-BoldItalic.ttf',
    ]);
    await load('MaterialIcons', ['$dir/MaterialIcons-Regular.otf']);
  }
  await load('monospace', const [
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
  ]);
}

/// The with-config store: one selected VLESS config with a
/// measured delay and lifetime totals (the totals row is
/// part of the essential block — it is the deepest core
/// element of the disconnected composition).
Map<String, dynamic> _storeWithConfig() {
  final p = Profile(
    id: 'p1',
    name: 'Germany · Frankfurt Reality',
    protocol: Protocol.vless,
    address: 'de1.example.net',
    port: 443,
    security: 'reality',
    network: 'tcp',
    delayMs: 38,
    subscriptionId: 'sub1',
    totalUpBytes: 100 << 30,
    totalDownBytes: 312 << 30,
  );
  return {
    'profiles': [p.toJson()],
    'subscriptions': [
      Subscription(
        id: 'sub1',
        name: 'My Panel',
        url: 'https://panel.example.net/sub/rayan',
        profileCount: 1,
      ).toJson(),
    ],
    'selectedProfileId': 'p1',
    'connectedProfileId': '',
  };
}

/// The M-1 store (adversarial review): a Shadowsocks
/// profile carrying an unsupported plugin — the block grows
/// its engine-chips Wrap between the meta line and the
/// totals row, the row the first budget forgot to price.
Map<String, dynamic> _storeWithPlugin() {
  final p = Profile(
    id: 'p2',
    name: 'SS · Plugin Relay',
    protocol: Protocol.shadowsocks,
    address: 'ss1.example.net',
    port: 8388,
    plugin: 'obfs-local;obfs=http',
    delayMs: 41,
    subscriptionId: 'sub1',
    totalUpBytes: 12 << 30,
    totalDownBytes: 96 << 30,
  );
  return {
    'profiles': [p.toJson()],
    'subscriptions': [
      Subscription(
        id: 'sub1',
        name: 'My Panel',
        url: 'https://panel.example.net/sub/rayan',
        profileCount: 1,
      ).toJson(),
    ],
    'selectedProfileId': 'p2',
    'connectedProfileId': '',
  };
}

Map<String, dynamic> _storeEmpty() => {
  'profiles': <dynamic>[],
  'subscriptions': <dynamic>[],
  'selectedProfileId': '',
  'connectedProfileId': '',
};

Map<String, dynamic> _storeWireGuard() {
  final p = Profile(
    id: 'wg1',
    name: 'WG · Amsterdam',
    protocol: Protocol.wireguard,
    address: 'wg1.example.net',
    port: 51820,
  );
  return {
    'profiles': [p.toJson()],
    'subscriptions': <dynamic>[],
    'selectedProfileId': 'wg1',
    'connectedProfileId': '',
  };
}

class _Shell {
  _Shell(this.core, this.tmp);
  final CoreController core;
  final Directory tmp;
}

/// Pumps the real shell in [mode] with [store] as the xray
/// store document and the engine state [running].
Future<_Shell> _pumpShell(
  WidgetTester tester, {
  required int mode,
  required Map<String, dynamic> store,
  required bool running,
  required Size physical,
  required double scale,
}) async {
  wt.stillMotion(tester);
  tester.view.physicalSize = physical;
  tester.view.devicePixelRatio = 2;
  tester.platformDispatcher.textScaleFactorTestValue = scale;

  final tmp = Directory.systemTemp.createTempSync('ember2170m-');
  Directory('${tmp.path}/xray').createSync(recursive: true);
  File(
    '${tmp.path}/xray/state.json',
  ).writeAsStringSync(jsonEncode(store));

  final sinceMs = DateTime.now().millisecondsSinceEpoch - 161000;
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(const MethodChannel('app/android'), (
    call,
  ) async {
    switch (call.method) {
      case 'dataDir':
        return '${tmp.path}/core';
      case 'xrayState':
        return <String, Object?>{
          'running': running,
          'name': running ? 'Germany · Frankfurt Reality' : '',
          'sinceMs': running ? sinceMs : 0,
          'up': 1234567,
          'down': 7654321,
          'coreRestarts': 0,
          'coreProblem': '',
          'chainUnderlay': false,
          'chainProblem': '',
          'awg': false,
          'awgConfig': '',
          'rotationGen': 0,
        };
      case 'xrayExitInfo':
        return <String, String>{
          'ip': '72.56.106.210',
          'countryCode': 'DE',
          'country': 'Germany',
        };
      default:
        return null;
    }
  });

  final core = CoreController(
    () async => wt.FakeApi()..on = false,
    pollInterval: const Duration(hours: 1),
  );
  await tester.pumpWidget(
    VpnApp(core: core, settings: AppSettings()..emberMode = mode),
  );
  core.start();
  for (var i = 0; i < 14; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 150)),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
  }
  // Build 2170's own settle: the shell seeds the built-in
  // subscriptions unawaited, and the seed now FETCHES
  // (WS-1 F1) — its tail (fetch → save → notify) must land
  // before any teardown disposes the shell's controllers,
  // or the notify-after-dispose assert pollutes the case.
  // The test binding's mock transport answers 400 at once,
  // so the attempt stamps are the settle signal.
  var settledRounds = 0;
  for (var i = 0; i < 40 && settledRounds < 3; i++) {
    final home = tester.widget<EmberHome>(find.byType(EmberHome));
    final builtins = home.xray.subscriptions
        .where(
          (s) => kDefaultSubscriptions2147.any((d) => d.url == s.url),
        )
        .toList();
    // The OUTCOME stamps (a success or a counted failure on
    // both built-ins), held for three consecutive checks so
    // the seed's trailing save + notify have landed too.
    final settled =
        builtins.length == 2 &&
        builtins.every((s) => s.failedAttempts > 0 || s.lastUpdatedMs > 0);
    settledRounds = settled ? settledRounds + 1 : 0;
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 120)),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
  }
  return _Shell(core, tmp);
}

Future<void> _teardownShell(WidgetTester tester, _Shell shell) async {
  // Flush first, while the tree is still mounted: the
  // shell's unawaited tails (the seed's trailing save +
  // notify above all) must complete against live
  // controllers — disposing first turns their completion
  // into a used-after-dispose assert.
  for (var i = 0; i < 6; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 150)),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
  }
  await tester.pumpWidget(const SizedBox());
  shell.core.dispose();
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(const MethodChannel('app/android'), null);
  // Drain one-shot timers armed by late async completions
  // (a connected session's stats flush can be re-armed by
  // a poll tick landing as the tree unmounts; its owner is
  // disposed and the timer inert, but the test binding
  // still counts it pending at the invariant check).
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(seconds: 30));
  }
  tester.platformDispatcher.clearTextScaleFactorTestValue();
  tester.view.reset();
  try {
    shell.tmp.deleteSync(recursive: true);
  } catch (_) {}
}

/// The home region: EmberHome's own box — the region the
/// shell allots the face's home (its ListView fills it;
/// the Mozilla home scrolls differently, so the region is
/// the uniform measure).
Rect _viewport(WidgetTester tester) =>
    tester.getRect(find.byType(EmberHome));

void _expectInside(Rect inner, Rect outer, String what) {
  const eps = 0.5;
  expect(
    inner.top >= outer.top - eps &&
        inner.bottom <= outer.bottom + eps &&
        inner.left >= outer.left - eps &&
        inner.right <= outer.right + eps,
    isTrue,
    reason:
        '$what must sit fully inside the first viewport '
        '(rect $inner vs viewport $outer)',
  );
}

/// Every hero-tier word on the face's home, fully inked
/// inside the viewport.
void _expectHeroesInside(WidgetTester tester, Rect viewport) {
  final heroes = find.descendant(
    of: find.byType(EmberHome),
    matching: find.byWidgetPredicate(
      (w) => w is Text && w.style?.fontSize == Ember.fontHero,
    ),
  );
  expect(
    heroes,
    findsWidgets,
    reason: 'the face home carries at least one hero word',
  );
  for (final e in heroes.evaluate()) {
    final t = e.widget as Text;
    _expectInside(
      tester.getRect(find.byWidget(t)),
      viewport,
      'hero word "${t.data}"',
    );
  }
}

void _expectTextInside(WidgetTester tester, String text, Rect viewport) {
  final f = find.descendant(
    of: find.byType(EmberHome),
    matching: find.text(text),
  );
  expect(f, findsOneWidget, reason: 'essential text "$text" is rendered');
  _expectInside(tester.getRect(f), viewport, '"$text"');
}

void _expectTextContainingInside(
  WidgetTester tester,
  String part,
  Rect viewport,
) {
  final f = find.descendant(
    of: find.byType(EmberHome),
    matching: find.textContaining(part),
  );
  expect(
    f,
    findsWidgets,
    reason: 'essential text containing "$part" is rendered',
  );
  _expectInside(tester.getRect(f.first), viewport, '"$part…"');
}

/// Runs [body] over the four surface/scale combinations,
/// re-pumping the shell for each.
Future<void> _combos(
  WidgetTester tester, {
  required int mode,
  required Map<String, dynamic> store,
  bool running = false,
  Future<void> Function(WidgetTester, EmberHome)? arrange,
  required void Function(WidgetTester, Rect) check,
}) async {
  const surfaces = [
    (Size(822, 1828), '411x914'),
    (Size(720, 1480), '360x740'),
  ];
  const scales = [1.0, 1.3];
  for (final (physical, sname) in surfaces) {
    for (final scale in scales) {
      final shell = await _pumpShell(
        tester,
        mode: mode,
        store: store,
        running: running,
        physical: physical,
        scale: scale,
      );
      try {
        final home = tester.widget<EmberHome>(find.byType(EmberHome));
        if (arrange != null) await arrange(tester, home);
        await tester.pump();
        expect(
          tester.takeException(),
          isNull,
          reason: 'no overflow/exception at $sname fs $scale',
        );
        check(tester, _viewport(tester));
      } finally {
        await _teardownShell(tester, shell);
      }
    }
  }
}

void main() {
  setUpAll(_loadRealFonts);

  testWidgets('F-01: V2Ray disconnected with config fits at offset 0', (
    tester,
  ) async {
    await _combos(
      tester,
      mode: 1,
      store: _storeWithConfig(),
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
        _expectTextInside(tester, 'V2RAY · SELECTED CONFIG', vp);
        _expectTextInside(tester, 'Germany · Frankfurt Reality', vp);
        _expectTextContainingInside(tester, 'Down ', vp);
      },
    );
  });

  testWidgets('F-02: V2Ray disconnected with NO config fits at offset 0', (
    tester,
  ) async {
    await _combos(
      tester,
      mode: 1,
      store: _storeEmpty(),
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
        _expectTextInside(tester, 'Choose a config first', vp);
      },
    );
  });

  // Adversarial M-1: the chips row is part of the
  // composition — the totals row must still land inside.
  testWidgets('F-01b: V2Ray disconnected with engine chips fits at offset 0', (
    tester,
  ) async {
    await _combos(
      tester,
      mode: 1,
      store: _storeWithPlugin(),
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
        _expectTextInside(tester, 'V2RAY · SELECTED CONFIG', vp);
        _expectTextContainingInside(tester, 'Down ', vp);
      },
    );
  });

  // Adversarial M-1: a live notice row is part of the
  // composition too.
  testWidgets('F-01c: V2Ray disconnected with a notice row fits at offset 0', (
    tester,
  ) async {
    await _combos(
      tester,
      mode: 1,
      store: _storeWithConfig(),
      arrange: (tester, home) async {
        home.xray.adaptiveNotice =
            'Switched to a faster config after the selected '
            'one stopped answering.';
        home.xray.notifyListeners();
      },
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
        _expectTextInside(tester, 'V2RAY · SELECTED CONFIG', vp);
        _expectTextContainingInside(tester, 'Down ', vp);
      },
    );
  });

  testWidgets('F-03: V2Ray connecting ladder fits at offset 0', (
    tester,
  ) async {
    await _combos(
      tester,
      mode: 1,
      store: _storeWithConfig(),
      arrange: (tester, home) async {
        home.xray.connecting = true;
        home.xray.notifyListeners();
      },
      check: (tester, vp) {
        _expectTextInside(tester, 'CONNECTING', vp);
        _expectTextInside(tester, 'Tunnel up', vp);
        _expectTextInside(tester, 'Exit answering', vp);
        _expectTextInside(tester, 'Proving traffic', vp);
      },
    );
  });

  testWidgets('V2Ray connected: hero word in viewport, no exceptions', (
    tester,
  ) async {
    await _combos(
      tester,
      mode: 1,
      store: _storeWithConfig(),
      running: true,
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
      },
    );
  });

  testWidgets('F-05: Psiphon disconnected — the SELECTED region row '
      'is in the first viewport', (tester) async {
    await _combos(
      tester,
      mode: 2,
      store: _storeEmpty(),
      arrange: (tester, home) async {
        // The LAST region in the list: the worst case for
        // the checked row's visibility.
        home.psiphon.settings.region = home.psiphon.regionChoices.last;
        home.psiphon.notifyListeners();
      },
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
        final check = find.descendant(
          of: find.byType(EmberHome),
          matching: find.byIcon(Icons.check_rounded),
        );
        expect(check, findsOneWidget, reason: 'the selected row is checked');
        _expectInside(
          tester.getRect(check),
          vp,
          'the selected region row check',
        );
      },
    );
  });

  testWidgets('F-04: OpenVPN disconnected with a profile fits '
      'at offset 0', (tester) async {
    await _combos(
      tester,
      mode: 4,
      store: _storeEmpty(),
      arrange: (tester, home) async {
        home.openvpn.userProfiles = [
          OvpnProfile.parse(
            id: 'ov1',
            name: 'Test NL',
            text:
                'client\ndev tun\nproto udp\n'
                'remote nl.example.com 1194\n',
          ),
        ];
        home.openvpn.selectedId = 'ov1';
        home.openvpn.notifyListeners();
      },
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
        _expectTextInside(tester, 'Profile: Test NL', vp);
      },
    );
  });

  testWidgets('WireGuard disconnected: hero name + endpoint inside', (
    tester,
  ) async {
    await _combos(
      tester,
      mode: 5,
      store: _storeWireGuard(),
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
        _expectTextContainingInside(tester, 'wg1.example.net', vp);
      },
    );
  });

  testWidgets('Lantern disconnected: hero inside, no exceptions', (
    tester,
  ) async {
    await _combos(
      tester,
      mode: 3,
      store: _storeEmpty(),
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
      },
    );
  });

  testWidgets('UR disconnected: hero inside, no exceptions', (
    tester,
  ) async {
    await _combos(
      tester,
      mode: 8,
      store: _storeEmpty(),
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
      },
    );
  });

  testWidgets('WARP disconnected: hero inside, no exceptions '
      '(essential block deferred with F-06)', (tester) async {
    await _combos(
      tester,
      mode: 6,
      store: _storeEmpty(),
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
      },
    );
  });

  testWidgets('MASQUE disconnected: hero inside, no exceptions '
      '(essential block deferred with F-07)', (tester) async {
    await _combos(
      tester,
      mode: 7,
      store: _storeEmpty(),
      check: (tester, vp) {
        _expectHeroesInside(tester, vp);
      },
    );
  });

  testWidgets('Mozilla signed-out home: no exceptions', (tester) async {
    await _combos(
      tester,
      mode: 0,
      store: _storeEmpty(),
      check: (tester, vp) {
        // The Mozilla home carries no hero word in the
        // signed-out state; its contract here is a clean
        // render inside the viewport.
        expect(find.byType(EmberHome), findsOneWidget);
      },
    );
  });
}
