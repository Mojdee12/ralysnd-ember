// Build 2167 (integration finisher) — the user-visible strings
// produced OUTSIDE lib/ui, closed after the WS4 audit:
//
// - ProblemTypes.label (daily problem report page + digest),
// - wgUncoveredFamilyNote / wgUncoveredChipLabel (WG import
//   SnackBar + profile-row chip),
// - regionHopChipLabel / regionHopErrorText /
//   regionHopConnectBlock / parseRegionHopRelays errors
//   (RegionHop tile chip + page error lines),
// - the filtering probe's verdict-token set (the page maps
//   every token at render, 'Inconclusive' included).
//
// Each producer takes an optional AppLocalizations: with the
// fa instance it must return the Persian copy; with none it
// must return the original English EXACTLY (the fallback the
// older builds' tests pin).
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/l10n/app_localizations_en.dart';
import 'package:firefox_vpn/l10n/app_localizations_fa.dart';
import 'package:firefox_vpn/regionhop/regionhop_client.dart';
import 'package:firefox_vpn/xray/problem_report.dart';
import 'package:firefox_vpn/xray/wg_conf.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

const _key = 'YAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=';
const _peer = 'HIgo9xNzJMWLKASShiTqIybxZ0U3wGLiUeJ1PKf8ykw=';

Profile wg({
  String localAddress = '10.0.0.2/32',
  String allowedIPs = '0.0.0.0/0',
}) => Profile(
  id: 'w1',
  protocol: Protocol.wireguard,
  address: '203.0.113.10',
  port: 51820,
  secretKey: _key,
  peerPublicKey: _peer,
  localAddress: localAddress,
  wgAllowedIPs: allowedIPs,
);

void main() {
  final en = AppLocalizationsEn();
  final fa = AppLocalizationsFa();

  group('ProblemTypes.label', () {
    test('no locale keeps the pinned English', () {
      expect(ProblemTypes.label(ProblemTypes.connectFailure),
          'Connect failure');
      expect(ProblemTypes.label(ProblemTypes.leakWarning),
          'Possible traffic leak');
      expect(ProblemTypes.label('somethingElse'), 'somethingElse');
    });

    test('en locale renders the same English', () {
      for (final t in ProblemTypes.all) {
        expect(ProblemTypes.label(t, en), ProblemTypes.label(t));
      }
    });

    test('fa locale renders Persian for every type', () {
      for (final t in ProblemTypes.all) {
        final label = ProblemTypes.label(t, fa);
        expect(label, isNot(ProblemTypes.label(t)), reason: t);
        expect(RegExp(r'[؀-ۿ]').hasMatch(label), isTrue,
            reason: t);
      }
    });

    test('the digest localizes its labels only with a locale', () {
      final now = DateTime(2026, 12, 4, 9, 0);
      final j = ProblemJournal([
        ProblemEvent(
          atMs: now.millisecondsSinceEpoch,
          type: ProblemTypes.dnsFailure,
          engine: 'V2Ray',
          profileName: 'P',
          shape: 'VLESS · tcp+reality',
          stage: '',
          reason: '',
        ),
      ]);
      expect(j.digestText(now), contains('DNS resolution failure: 1'));
      final faDigest = j.digestText(now, l: fa);
      expect(faDigest, contains('${fa.emberDailyReportProblemDnsFailure}: 1'));
      // The shared report's fixed header format stays as pinned.
      expect(faDigest, startsWith('Ember daily problem report — '));
    });
  });

  group('WireGuard uncovered-family note + chip', () {
    final v6Only = wg(localAddress: 'fd00::2/128', allowedIPs: '::/0');
    final v4Only = wg();

    test('no locale keeps the pinned English', () {
      expect(wgUncoveredFamilyNote(v6Only),
          contains('IPv4 traffic stays outside'));
      expect(wgUncoveredChipLabel(v4Only), 'IPv4-only — IPv6 stays outside');
    });

    test('fa locale renders Persian', () {
      expect(wgUncoveredFamilyNote(v6Only, fa),
          fa.emberWireguardUncoveredIpv6OnlyNote);
      expect(wgUncoveredFamilyNote(v4Only, fa),
          fa.emberWireguardUncoveredIpv4OnlyNote);
      expect(wgUncoveredChipLabel(v6Only, fa),
          fa.emberWireguardUncoveredIpv6OnlyChip);
      expect(wgUncoveredChipLabel(v4Only, fa),
          fa.emberWireguardUncoveredIpv4OnlyChip);
    });

    test('a dual-stack profile has no note in any locale', () {
      final dual = wg(
        localAddress: '10.0.0.2/32, fd00::2/128',
        allowedIPs: '0.0.0.0/0, ::/0',
      );
      expect(wgUncoveredFamilyNote(dual, fa), isNull);
      expect(wgUncoveredChipLabel(dual, fa), isNull);
    });
  });

  group('RegionHop chip / errors / connect block / relay lines', () {
    test('chip: no locale keeps the pinned English', () {
      expect(regionHopChipLabel('active', 'active'), 'Tunnel up');
      expect(regionHopChipLabel('activating', 'connecting'), 'Connecting');
      expect(regionHopChipLabel('failed', 'inactive'), 'Failed');
      expect(regionHopChipLabel('inactive', 'inactive'), 'Stopped');
      expect(regionHopChipLabel('unknown', 'unknown'), 'Unknown');
    });

    test('chip: fa locale renders Persian, en renders English', () {
      expect(regionHopChipLabel('active', 'active', fa),
          fa.emberHomeTunnelUp);
      expect(regionHopChipLabel('activating', 'connecting', fa),
          fa.emberRegionhopConnecting);
      expect(regionHopChipLabel('failed', 'inactive', fa),
          fa.emberRegionhopFailed);
      expect(regionHopChipLabel('inactive', 'inactive', fa),
          fa.emberRegionhopStopped);
      expect(regionHopChipLabel('unknown', 'unknown', fa), fa.stateUnknown);
      expect(regionHopChipLabel('active', 'active', en), 'Tunnel up');
    });

    test('error text: kind maps to the same line in each locale', () {
      for (final kind in RegionHopErrorKind.values) {
        expect(regionHopErrorText(kind, en), regionHopErrorText(kind));
        expect(regionHopErrorText(kind, fa),
            isNot(regionHopErrorText(kind)),
            reason: '$kind');
      }
      expect(regionHopErrorText(RegionHopErrorKind.unreachable),
          'Panel unreachable — check the server and the panel URL.');
    });

    const active = RegionHopLocation(
      name: 'de',
      region: 'DE - Germany',
      socksPort: 19000,
      status: 'active',
      statusClass: 'active',
      exitRegion: 'DE - Germany',
    );
    const relay = RegionHopRelay(
      name: 'de',
      port: 26000,
      user: 'rh-de',
      password: 'pw',
    );

    test('connect block: fa renders Persian, fallback stays English', () {
      expect(regionHopConnectBlock(active, null),
          contains('Bridge not set up'));
      expect(regionHopConnectBlock(active, null, fa),
          fa.emberRegionhopBlockNoBridge);
      expect(regionHopConnectBlock(active, relay, fa), isNull);
    });

    test('relay lines: fa renders Persian, fallback stays English', () {
      final bad = parseRegionHopRelays('nl 26001 rh-nl\n');
      expect(bad.errors.single,
          'Line 1: expected "name port user password".');
      final badFa = parseRegionHopRelays('nl 26001 rh-nl\n', l: fa);
      expect(badFa.errors.single, fa.emberRegionhopRelayLineShape('1'));
      final good = parseRegionHopRelays('de 26000 rh-de pw\n', l: fa);
      expect(good.errors, isEmpty);
      expect(good.relays['de']!.port, 26000);
    });
  });

  group('filtering probe verdict tokens', () {
    test('the probe page maps every verdict token at render', () {
      // The tokens are DATA; automation_pages._verdictLabel maps
      // each one to a localized label. 'Inconclusive' fell
      // through raw before this build — pin the whole set so a
      // token cannot slip through as raw English again.
      final page = File(
        'lib/ui/ember/automation_pages.dart',
      ).readAsStringSync();
      for (final token in const [
        'OK',
        'Blocked',
        'Different',
        'Present',
        'Absent',
        'Inconclusive',
      ]) {
        expect(page, contains("'$token' =>"), reason: token);
      }
      expect(page, contains('runFilteringProbe('));
      expect(
        page,
        contains('l: AppLocalizations.of(context)'),
      );
    });

    test('the probe names its checks through the locale getters', () {
      // runFilteringProbe itself needs the network, so its
      // localization is pinned at the source: every name/detail
      // routes through an emberFilteringProbe* getter with the
      // English as the no-locale fallback.
      final probe = File(
        'lib/net/filtering_probe.dart',
      ).readAsStringSync();
      for (final key in const [
        'emberFilteringProbeUdpTraffic',
        'emberFilteringProbeDnsAnswers',
        'emberFilteringProbeSniName',
        'emberFilteringProbeUdpOk',
        'emberFilteringProbeUdpBlocked',
        'emberFilteringProbeDnsInconclusive',
        'emberFilteringProbeDnsOk',
        'emberFilteringProbeDnsDifferent',
        'emberFilteringProbeSniOk',
        'emberFilteringProbeSniBlocked',
        'emberFilteringProbeIpv6Present',
        'emberFilteringProbeIpv6Absent',
      ]) {
        expect(probe, contains(key), reason: key);
      }
    });
  });
}
