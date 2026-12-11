// Build 2184 (H-1) — Smart Iran wired into the Mozilla path.
//
// The 2183 strict analysis (H-1) found the Smart Iran page
// promising Iranian-app exclusion "on every connection
// method" while CoreService.applyApps (the Mozilla path)
// had zero Smart Iran wiring — only XrayVpnService.applyApps
// consumed SmartIranNative. Build 2184 wires the Mozilla
// hook mirroring the Xray one exactly.
//
// This file is the source/behaviour regression lock for that
// wiring, in the same shape as the 2183 lock
// (build2183_smart_iran_wiring_test.dart):
//
//  * CoreService.applyApps consumes SmartIranNative
//    (loadOutsideApps + effectiveSets over the stored
//    ONLY / BYPASS sets) — if a later rebuild drops the
//    hook, this fails loudly instead of the Mozilla path
//    going silently uncovered again.
//  * The Mozilla applyApps body is the Xray body, modulo
//    the CoreService. prefix and the breadcrumb tag — the
//    two engines' per-app semantics cannot drift apart.
//  * The Mozilla TUN-reuse fingerprint includes the outside
//    list, like the Xray one, so toggling Smart Iran
//    re-establishes the TUN instead of reusing an interface
//    built for the other set.
//  * Neither hook writes the user's stored sets: the merge
//    is in memory only (no SharedPreferences edit anywhere
//    in either applyApps body, and SmartIranNative itself
//    stays write-free — pinned by the 2183 lock too).
//  * The user-facing copy states the real coverage
//    (adversarial B-1, narrowed again in the 2184
//    re-review): V2Ray (incl. RegionHop/DNSTT/OLCRTC
//    transports) gets app exclusion + Iran IP direct +
//    .ir and the wider site list; the L3 bridge gets
//    app exclusion + .ir only, and only when the L3
//    bridge setting is on for a WireGuard/Tailscale
//    profile; Mozilla, WARP and MASQUE get app
//    exclusion only (their TUNs ride
//    XrayVpnService/CoreService applyApps); Lantern,
//    OpenVPN, Psiphon, URnetwork and standalone
//    WireGuard are not covered. Pinned in the page
//    literal, the Settings subtitle, the en/fa ARB
//    strings, and every generated locale (the other
//    ARBs carry no smartIranExplain, so they fall back
//    to the accurate English). The fa strings touched
//    here use Latin digits only (Low L-b).
//  * The OFF / missing / damaged behaviour (effective sets
//    exactly the user's own, both modes) is pinned by the
//    Kotlin contract tests; this lock asserts those tests
//    exist so they cannot be deleted quietly either.

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _readSource(String relative) {
  final direct = File(relative);
  if (direct.existsSync()) return direct.readAsStringSync();
  final fromScript = File(
    '${File(Platform.script.toFilePath()).parent.parent.path}/$relative',
  );
  return fromScript.readAsStringSync();
}

/// The body of [signature] up to its closing brace at
/// four-space indent (the applyApps / tunAppsFingerprint
/// shape in both services).
String _bodyOf(String src, String signature) {
  final start = src.indexOf(signature);
  expect(start, isNonNegative, reason: 'missing: $signature');
  final end = src.indexOf('\n    }\n', start);
  expect(end, greaterThan(start), reason: 'unterminated: $signature');
  return src.substring(start, end + '\n    }'.length);
}

/// Normalises an applyApps / fingerprint body for the
/// cross-engine parity compare: the Xray service names the
/// store through CoreService., the Mozilla service is
/// CoreService; the breadcrumb carries the engine tag;
/// comments are prose, not semantics.
String _normalise(String body) {
  return body
      .split('\n')
      .where((line) => !line.trimLeft().startsWith('//'))
      .map((line) => line.trimRight())
      .join('\n')
      .replaceAll('CoreService.', '')
      .replaceAll('mozilla:per-app', 'per-app')
      .replaceAll('xray:per-app', 'per-app');
}

void main() {
  final coreService = _readSource(
    'android/app/src/main/kotlin/com/ralysnd/ember/CoreService.kt',
  );
  final xrayService = _readSource(
    'android/app/src/main/kotlin/com/ralysnd/ember/XrayVpnService.kt',
  );

  group('build 2184 (H-1) — CoreService consumes SmartIranNative', () {
    test('applyApps merges the outside list into the effective sets', () {
      final body = _bodyOf(
        coreService,
        'private fun applyApps(builder: Builder) {',
      );
      expect(body, contains('SmartIranNative.effectiveSets('));
      expect(body, contains('SmartIranNative.loadOutsideApps(this)'));
      // Over the user's own stored sets, read — never written.
      expect(body, contains('appSet(this, ONLY)'));
      expect(body, contains('appSet(this, BYPASS)'));
      // Include mode: outside apps filtered out of the allow
      // list; the own package is never allowed in (the core
      // would loop through its own VPN).
      expect(body, contains('each(sets.include - packageName)'));
      expect(body, contains('builder.addAllowedApplication(it)'));
      // Exclude mode and the include fall-through: the own
      // package disallowed once, then the effective exclude
      // set (BYPASS + outside) minus self.
      expect(body, contains('builder.addDisallowedApplication(packageName)'));
      expect(body, contains('each(sets.exclude - packageName)'));
      // The empty-Only fall-through stays journaled.
      expect(
        body,
        contains('mozilla:per-app Only set empty — all apps use the tunnel'),
      );
    });

    test('the merge is in memory only: applyApps writes no stored set', () {
      final body = _bodyOf(
        coreService,
        'private fun applyApps(builder: Builder) {',
      );
      expect(body.contains('putStringSet'), isFalse);
      expect(body.contains('.edit()'), isFalse);
      expect(body.contains('setAppRouting'), isFalse);
      expect(body.contains('getSharedPreferences'), isFalse);
    });

    test('the TUN-reuse fingerprint includes the outside list', () {
      final fp = _bodyOf(
        coreService,
        'private fun tunAppsFingerprint(): Int {',
      );
      expect(fp, contains('appMode(this)'));
      expect(fp, contains('appSet(this, ONLY)'));
      expect(fp, contains('appSet(this, BYPASS)'));
      expect(fp, contains('SmartIranNative.loadOutsideApps(this)'));
      expect(fp, contains('listOf(mode, only, bypass, smartIran)'));
    });
  });

  group('build 2184 (H-1) — Mozilla/Xray per-app parity', () {
    test('applyApps bodies are identical modulo prefix and tag', () {
      final mozilla = _normalise(
        _bodyOf(coreService, 'private fun applyApps(builder: Builder) {'),
      );
      final xray = _normalise(
        _bodyOf(xrayService, 'private fun applyApps(builder: Builder) {'),
      );
      expect(mozilla, xray);
    });

    test('tunAppsFingerprint bodies are identical modulo prefix', () {
      final mozilla = _normalise(
        _bodyOf(coreService, 'private fun tunAppsFingerprint(): Int {'),
      );
      final xray = _normalise(
        _bodyOf(xrayService, 'private fun tunAppsFingerprint(): Int {'),
      );
      expect(mozilla, xray);
    });
  });

  group('build 2184 (H-1) — the OFF contract stays pinned', () {
    test('the Kotlin tests pin OFF/missing/damaged in both modes', () {
      final nativeTest = _readSource(
        'android/app/src/test/kotlin/com/ralysnd/ember/SmartIranNativeTest.kt',
      );
      expect(
        nativeTest,
        contains(
          'mozilla OFF missing or damaged leaves both modes exactly '
          'the users sets',
        ),
      );
      expect(
        nativeTest,
        contains(
          'mozilla include mode with only outside apps falls through '
          'excluding them',
        ),
      );
      expect(
        nativeTest,
        contains('mozilla own package is never an outside app'),
      );
      expect(
        nativeTest,
        contains('mozilla the merge never mutates the users stored sets'),
      );
    });

    test('loadOutsideApps stays never-throw, empty on any failure', () {
      final native = _readSource(
        'android/app/src/main/kotlin/com/ralysnd/ember/SmartIranNative.kt',
      );
      final body = _bodyOf(native, 'fun loadOutsideApps(context: Context)');
      expect(body, contains('if (!file.isFile) return emptySet()'));
      expect(body, contains('if (!prefs.enabled) return emptySet()'));
      expect(body, contains('catch (_: Throwable)'));
      expect(body, contains('emptySet()'));
    });
  });

  group('build 2184 (B-1/L-b) — Smart Iran copy states real coverage', () {
    Map<String, dynamic> arb(String locale) =>
        jsonDecode(_readSource('lib/l10n/app_$locale.arb'))
            as Map<String, dynamic>;

    test('en explain narrows the claim; page renders it via l10n', () {
      final en = arb('en')['smartIranExplain'] as String;
      final page = _readSource('lib/ui/ember/smart_iran_page.dart');
      // Build 2185 (Low 1): the page no longer carries an
      // English literal of the explain copy (that made the
      // fa ARB dead) — it renders the l10n getter, so the
      // tier phrases are pinned on the ARB text the getter
      // serves, and the page is pinned to the getter.
      expect(page, contains('l10n.smartIranExplain'));
      expect(page, isNot(contains('Coverage depends on the connection')));
      for (final text in [en]) {
        expect(text, contains('Coverage depends on the connection method'));
        // V2Ray full tier, transports named.
        expect(text, contains('On V2Ray (including RegionHop, DNSTT'));
        expect(text, contains('OLCRTC transports): (1) Iranian apps'));
        expect(text, contains('(2) Iran'));
        expect(text, contains('IP ranges leave the tunnel'));
        expect(
          text,
          contains(
            '(3) .ir domains and tens of thousands of other '
            'Iranian sites',
          ),
        );
        // Bridge tier: (1) + .ir only, gate + profiles named,
        // no Iran IP / wider list.
        expect(text, contains('On the L3 bridge (only when the L3'));
        expect(text, contains('bridge setting is on, for'));
        expect(text, contains('WireGuard/Tailscale profiles): (1) plus'));
        expect(text, contains('.ir domains only'));
        expect(text, contains('no Iran IP ranges and no wider site list'));
        // App-exclusion-only tier.
        expect(text, contains('On Mozilla, WARP and MASQUE, only (1)'));
        // Complete uncovered enumeration; standalone
        // WireGuard, so the bridge tier above cannot read
        // as contradicting it.
        for (final uncovered in [
          'Lantern',
          'OpenVPN',
          'Psiphon',
          'URnetwork',
          'standalone WireGuard',
        ]) {
          expect(text, contains(uncovered), reason: uncovered);
        }
        expect(text, contains('are not covered'));
        expect(text, isNot(contains('every connection method')));
        expect(text, isNot(contains('V2Ray and bridge connections')));
      }
      // Subtitle + Lists qualification (page, Settings, ARB).
      final settings = _readSource('lib/ui/ember/ember_settings.dart');
      const subtitle = 'Iranian apps and sites go direct on covered methods';
      expect(arb('en')['smartIranSubtitle'], subtitle);
      expect(page, contains('l10n.smartIranSubtitle'));
      expect(page, isNot(contains(subtitle)));
      expect(settings, contains('.smartIranSubtitle'));
      expect(settings, isNot(contains(subtitle)));
      expect(settings, isNot(contains('not active yet')));
      expect(arb('en')['smartIranIpRanges'], contains('V2Ray only'));
      expect(page, contains('l10n.smartIranIpRanges'));
      expect(
        arb('en')['smartIranDomainsValue'],
        'V2Ray: all .ir + ~57,000 sites \u00b7 bridge: .ir only',
      );
      expect(page, contains('l10n.smartIranDomainsValue'));
      expect(page, isNot(contains('bridge: .ir only')));
    });

    test('fa explain narrows the claim and uses Latin digits only', () {
      final fa = arb('fa')['smartIranExplain'] as String;
      expect(fa, contains('پوشش به روش اتصال بستگی دارد'));
      expect(fa, contains('V2Ray'));
      for (final transport in ['RegionHop', 'DNSTT', 'OLCRTC']) {
        expect(fa, contains(transport), reason: transport);
      }
      expect(fa, contains('bridge'));
      expect(fa, contains('L3 bridge'));
      expect(fa, contains('WireGuard/Tailscale'));
      expect(fa, contains('فقط دامنه‌های .ir'));
      expect(fa, contains('Mozilla'));
      expect(fa, contains('WARP'));
      expect(fa, contains('MASQUE'));
      expect(fa, contains('فقط مورد (1)'));
      expect(fa, contains('(2)'));
      expect(fa, contains('(3)'));
      for (final uncovered in [
        'Lantern',
        'OpenVPN',
        'Psiphon',
        'URnetwork',
        'WireGuard مستقل',
      ]) {
        expect(fa, contains(uncovered), reason: uncovered);
      }
      // Lists qualification + Latin digits in the value.
      final faDomains = arb('fa')['smartIranDomainsValue'] as String;
      expect(faDomains, contains('57,000'));
      expect(faDomains, contains('bridge'));
      expect(
        RegExp(r'[\u0660-\u0669\u06f0-\u06f9]').hasMatch(faDomains),
        isFalse,
      );
      expect(arb('fa')['smartIranIpRanges'], contains('V2Ray'));
      expect(fa, contains('پوشش داده نمی‌شوند'));
      expect(fa, isNot(contains('همهٔ روش‌های اتصال')));
      // Latin-digits UI rule for newly touched fa copy:
      // no Persian (U+06F0..) or Arabic-Indic (U+0660..) digits.
      expect(RegExp(r'[\u0660-\u0669\u06f0-\u06f9]').hasMatch(fa), isFalse);
    });

    test('autoFreeze fa subtitle uses Latin 4 (Low L-b)', () {
      final sub = arb('fa')['emberSettingsAutoFreezeDiagnosticsSub'] as String;
      expect(sub, contains('4'));
      expect(sub, isNot(contains('۴')));
      expect(RegExp(r'[\u0660-\u0669\u06f0-\u06f9]').hasMatch(sub), isFalse);
    });

    test('no ARB or generated locale keeps the false claim', () {
      var dir = Directory('lib/l10n');
      if (!dir.existsSync()) {
        dir = Directory(
          '${File(Platform.script.toFilePath()).parent.parent.path}/lib/l10n',
        );
      }
      final files = dir
          .listSync()
          .whereType<File>()
          .where(
            (f) =>
                f.path.endsWith('.arb') ||
                (f.path.contains('app_localizations') &&
                    f.path.endsWith('.dart')),
          )
          .toList();
      expect(files, isNotEmpty);
      for (final file in files) {
        final text = file.readAsStringSync();
        expect(
          text,
          isNot(contains('every connection method')),
          reason: file.path,
        );
        expect(text, isNot(contains('همهٔ روش‌های اتصال')), reason: file.path);
        // Every generated locale that carries the explain
        // string carries the narrowed coverage (accurate
        // English fallback, or the fa translation).
        if (file.path.endsWith('.dart') && text.contains('smartIranExplain')) {
          expect(
            text.contains('are not covered') ||
                text.contains('پوشش داده نمی‌شوند'),
            isTrue,
            reason: file.path,
          );
        }
      }
    });
  });
}
