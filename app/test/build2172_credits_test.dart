// Build 2172 — W-3 credits + licence texts + provenance locks.
//
// Pins: the two NEW LicensesPage entries (Warp core via
// Freeport/Aether; Tor) with their EXACT credit lines, every
// licence text of the Tor bundle reachable from the Tor entry
// and loading non-empty (BSD-3, composite, MIT x2, BSD-3
// Snowflake, BSD-2 Lyrebird, GPL-3.0 via the existing
// _GplTextPage), ARB parity for the new keys (en == fa key
// sets, fa bodies actually localised), the AetherAboutView
// "from project" line, the provenance README index, and the
// WG Tunnel entry UNCHANGED (AWGBox was skipped at pre-flight
// — no AWGBox entry may appear).

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/licenses_page.dart';

String _page() => File('lib/ui/ember/licenses_page.dart').readAsStringSync();

Map<String, dynamic> _arb(String loc) =>
    jsonDecode(File('lib/l10n/app_$loc.arb').readAsStringSync())
        as Map<String, dynamic>;

const _warpCredit =
    'Aether by CluvexStudio, as adopted in Freeport by mhammaddawudi';
const _torCredit =
    'Tor by The Tor Project; Android packaging tor-android by Guardian Project; '
    'pluggable transports via IPtProxy by Guardian Project (Lyrebird and '
    "Snowflake by The Tor Project's anti-censorship team; Lyrebird builds on "
    'obfs4proxy by Yawning Angel)';

const _newKeys = [
  'emberLicensesPageWarpCoreAetherFreeport',
  'emberLicensesPageAetherByCluvexstudioAs',
  'emberLicensesPageSourceMhammaddawudiFreeport',
  'emberLicensesPageSourceCluvexstudioAether',
  'emberLicensesPageTor',
  'emberLicensesPageTorLicenses',
  'emberLicensesPageTorSourcePointer',
  'emberLicensesPageReadTorBsd3',
  'emberLicensesPageReadTorComposite',
  'emberLicensesPageReadIptproxyMit',
  'emberLicensesPageReadWebtunnelMit',
  'emberLicensesPageReadSnowflakeBsd3',
  'emberLicensesPageReadLyrebirdBsd2',
  'emberLicensesPageSourceGuardianprojectTorAndroid',
  'emberLicensesPageSourceTladesignzIptproxy',
  'emberLicensesPageSourceLyrebird',
  'emberLicensesPageBsd3ClauseLicense',
  'emberLicensesPageBsd2ClauseLicense',
  'emberLicensesPageTorUpstreamLicense',
  'emberAetherPagesWarpCoreFrom',
];

const _torAssets = {
  'assets/licenses/tor-bsd-3-clause.txt': 'The Tor Project, Inc.',
  'assets/licenses/tor-upstream-composite-license.txt':
      'This file contains the license for Tor',
  'assets/licenses/iptproxy-mit.txt':
      'Copyright (c) 2020 - 2026 Guardian Project',
  'assets/licenses/webtunnel-mit.txt': 'WebTunnel — MIT License',
  'assets/licenses/snowflake-bsd-3-clause.txt': 'Serene Han, Arlo Breault',
  'assets/licenses/lyrebird-bsd-2-clause.txt': 'Yawning Angel',
  'assets/licenses/lyrebird-gpl-3.0.txt': 'GNU GENERAL PUBLIC LICENSE',
};

void main() {
  group('2172 credits — entries + exact credit lines', () {
    test('en ARB carries both exact credit lines', () {
      final en = _arb('en');
      expect(
        (en['emberLicensesPageAetherByCluvexstudioAs'] as String),
        contains(_warpCredit),
      );
      expect(en['emberAetherPagesWarpCoreFrom'], _warpCredit);
      expect(en['emberTorAboutBody'], '$_torCredit.');
    });

    test('warp entry: AGPL page + Freeport/Aether source constants', () {
      final page = _page();
      expect(page, contains("const _freeportSourceUrl = "
          "'https://github.com/mhammaddawudi/freeport';"));
      expect(page, contains("const _cluvexAetherSourceUrl = "
          "'https://github.com/CluvexStudio/Aether';"));
      expect(page, contains('emberLicensesPageWarpCoreAetherFreeport'));
      expect(page, contains('emberLicensesPageAetherByCluvexstudioAs'));
      // hev is provenance-only in the warp body, never a new adoption.
      final en = _arb('en');
      final body = en['emberLicensesPageAetherByCluvexstudioAs'] as String;
      expect(body, contains('hev-socks5-tunnel by heiher'));
      expect(body, contains('not newly adopted'));
      // PIN UPDATED (2172, F-1 / M-6): the AGPL claim is an
      // OFFER wording now, not a completeness assertion —
      // the shipped binary is the provenance anchor; source
      // + patches + build scripts live in the repo's
      // engine-provenance directory and at the linked
      // projects. The old "complete corresponding source is
      // available" sentence must not return.
      expect(body, contains('is offered in the app repository'));
      expect(body, contains('engine-provenance directory'));
      expect(body, contains('the shipped binary is the provenance anchor'));
      expect(body, isNot(contains('complete corresponding source')));
      final fa = _arb('fa');
      final faBody = fa['emberLicensesPageAetherByCluvexstudioAs'] as String;
      expect(faBody, contains('engine-provenance'));
      expect(faBody, isNot(contains('سورس متناظر کامل')));
    });

    test('tor entry: credit body + source pointer + all text links', () {
      final page = _page();
      expect(page, contains('emberLicensesPageTor'));
      expect(page, contains('emberLicensesPageTorSourcePointer'));
      expect(page, contains('emberTorAboutBody'));
      for (final asset in _torAssets.keys) {
        // PIN UPDATED (2172, F-1 / L-1): the lyrebird-gpl
        // carve-out is REMOVED — the asset is now linked from
        // the Tor entry (a _BundledLicenseTextPage for
        // lyrebird-gpl-3.0.txt sits beside the _GplTextPage
        // link), so every Tor asset must be reachable, no
        // exemptions.
        expect(page, contains(asset), reason: '$asset wired in the page');
      }
      // GPL-3.0 for Lyrebird goes through the existing GPL page.
      expect(page, contains('_GplTextPage'));
      expect(page, contains("const _torAndroidSourceUrl = "
          "'https://github.com/guardianproject/tor-android';"));
      expect(page, contains("const _iptProxySourceUrl = "
          "'https://github.com/tladesignz/IPtProxy';"));
      expect(page, contains('anti-censorship/pluggable-transports/lyrebird'));
    });

    test('no AWGBox entry; WG Tunnel entry unchanged', () {
      final page = _page();
      expect(page, isNot(contains('hoaxisr')));
      expect(page, isNot(contains('AWGBox')));
      expect(page, contains("const _wgTunnelSourceUrl = "
          "'https://github.com/wgtunnel/android';"));
      expect(page, contains('emberLicensesPageWgTunnelBackend'));
      final en = _arb('en');
      expect(en['emberLicensesPageWgTunnelBackend'], 'WG Tunnel backend');
      expect(
        en['emberLicensesPageTheAmneziawgEngineThe'] as String,
        contains('WG Tunnel project by Zane Schepke'),
      );
    });

    test('EmberWarp (patterniha) entry stays untouched', () {
      final page = _page();
      expect(page, contains("const _aetherSourceUrl = "
          "'https://github.com/patterniha/Aether';"));
      expect(page, contains('emberLicensesPageEmberwarpCore'));
    });

    test('AetherAboutView carries the from-project line', () {
      final aether = File('lib/ui/ember/aether_pages.dart').readAsStringSync();
      expect(aether, contains('emberAetherPagesWarpCoreFrom'));
      // TorAboutView already carried its line (W-2) — still there, once.
      final tor = File('lib/ui/ember/tor_pages.dart').readAsStringSync();
      expect('emberTorAboutBody'.allMatches(tor).length, 1);
    });
  });

  group('2172 credits — licence texts load', () {
    test('asset files exist, non-empty, with their markers (disk)', () {
      for (final e in _torAssets.entries) {
        final f = File(e.key);
        expect(f.existsSync(), isTrue, reason: e.key);
        final text = f.readAsStringSync();
        expect(text.length, greaterThan(200), reason: e.key);
        expect(text, contains(e.value), reason: e.key);
      }
      final gpl = File('assets/licenses/lyrebird-gpl-3.0.txt');
      expect(gpl.readAsStringSync(), contains('Version 3, 29 June 2007'));
      expect(
        File('assets/licenses/gpl-3.0.txt').readAsStringSync(),
        contains('GNU GENERAL PUBLIC LICENSE'),
      );
      expect(
        File('assets/licenses/agpl-3.0.txt').readAsStringSync(),
        contains('GNU AFFERO GENERAL PUBLIC LICENSE'),
      );
    });

    test('rootBundle loads every Tor licence text', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      for (final path in _torAssets.keys) {
        final text = await rootBundle.loadString(path);
        expect(text.trim().isNotEmpty, isTrue, reason: path);
      }
    });
  });

  group('2172 credits — ARB parity', () {
    test('new keys exist in BOTH en and fa, fa non-empty', () {
      final en = _arb('en');
      final fa = _arb('fa');
      for (final k in _newKeys) {
        expect(en.containsKey(k), isTrue, reason: 'en: $k');
        expect(fa.containsKey(k), isTrue, reason: 'fa: $k');
        expect((fa[k] as String).trim().isNotEmpty, isTrue, reason: 'fa: $k');
      }
      // Full key sets stay in parity (template == fa).
      final enKeys = en.keys.where((k) => !k.startsWith('@')).toSet();
      final faKeys = fa.keys.where((k) => !k.startsWith('@')).toSet();
      expect(faKeys, enKeys);
    });

    test('fa bodies are localised, not English leftovers', () {
      final en = _arb('en');
      final fa = _arb('fa');
      for (final k in [
        'emberLicensesPageAetherByCluvexstudioAs',
        'emberLicensesPageTorSourcePointer',
        'emberAetherPagesWarpCoreFrom',
        'emberLicensesPageWarpCoreAetherFreeport',
      ]) {
        expect(fa[k], isNot(en[k]), reason: k);
      }
      // Names stay Latin in fa (credit is by name).
      expect(fa['emberAetherPagesWarpCoreFrom'] as String,
          contains('CluvexStudio'));
      expect(fa['emberAetherPagesWarpCoreFrom'] as String,
          contains('mhammaddawudi'));
    });
  });

  group('2172 credits — provenance index', () {
    test('engine-provenance/README.md indexes both engines', () {
      final readme =
          File('../engine-provenance/README.md').readAsStringSync();
      expect(readme, contains('v3.2.21'));
      expect(readme, contains('ef06971101ba3d4b30f0bb317a2bba81c9b55ca2'));
      expect(readme, contains('shipped binary is the provenance anchor'));
      expect(readme, contains('0.4.9.18.1'));
      expect(readme, contains('5.9.0'));
      expect(readme, contains('corresponding-source offer'));
      expect(readme, contains('AGPL-3.0'));
      expect(readme, contains('GPL-3.0'));
      expect(
        File('../engine-provenance/warp/build-core.sh').existsSync(),
        isTrue,
      );
      expect(File('../engine-provenance/tor/README.md').existsSync(), isTrue);
    });
  });

  testWidgets('LicensesPage renders the new entries (en)', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        supportedLocales: AppLocalizations.supportedLocales,
        home: const LicensesPage(),
      ),
    );
    await tester.pump();
    expect(find.text('Warp core (Aether via Freeport)'), findsOneWidget);
    expect(find.textContaining(_warpCredit), findsWidgets);
    await tester.scrollUntilVisible(find.text('Tor'), 300);
    expect(find.text('Tor'), findsOneWidget);
    await tester.scrollUntilVisible(find.textContaining('Yawning Angel'), 300);
    expect(find.textContaining('Yawning Angel'), findsWidgets);
    expect(find.text('Read the Tor BSD-3-Clause text'), findsWidgets);
    expect(find.text('Read the GPL-3.0 text'), findsWidgets);
  });
}
