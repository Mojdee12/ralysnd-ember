import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Build 2117 — Persian (fa) localization completeness.
///
/// The English ARB is the source of truth. Persian must carry every key,
/// keep every placeholder, and never fall back to the English text except
/// for the allowlisted brand/protocol tokens below.
void main() {
  final en = jsonDecode(File('lib/l10n/app_en.arb').readAsStringSync())
      as Map<String, dynamic>;
  final fa = jsonDecode(File('lib/l10n/app_fa.arb').readAsStringSync())
      as Map<String, dynamic>;

  Map<String, String> strings(Map<String, dynamic> arb) => {
        for (final e in arb.entries)
          if (!e.key.startsWith('@')) e.key: e.value as String,
      };

  final enStrings = strings(en);
  final faStrings = strings(fa);

  /// Values that are correct left identical to English: the brand name,
  /// protocol/product names and acronyms that Persian UI keeps in Latin
  /// script, and the `Seed` config-field token as it appears in configs.
  const identicalAllowlist = {
    'appTitle', // Ralysnd Ember — brand name
    'sectionDns', // DNS
    'dnsSection', // DNS
    'transportH3', // HTTP/3 (QUIC)
    'transportH2', // HTTP/2 (TCP)
    'modeVpn', // VPN
    'psiphonVpnMode', // VPN
    'modeV2ray', // V2Ray
    'fieldSeed', // Seed — config token
    // PIN UPDATED by build 2167 (WS4): the keys below were
    // added when ~85 UI files were routed through
    // AppLocalizations. Their en/fa values are identical BY
    // DESIGN, in the same classes the original allowlist
    // covers: brand and protocol/product proper nouns
    // (EmberWarp, Lantern, OpenVPN, Psiphon, WireGuard,
    // RegionHop, URnetwork, V2Ray, GitHub, Yandex Telemost,
    // Cloudflare caps labels, EMBER, MASQUE), license proper
    // names (GPL/AGPL/MPL/CC texts), language endonyms in the
    // picker (Azərbaycan dili, Bahasa Indonesia, Português
    // (Brasil), Tiếng Việt), config-field tokens (Alter ID,
    // Finalmask (JSON), SNI, PING, NOT operator, font name),
    // numeric/IP examples, the Latin 'Built by Ralysnd'
    // credit line, and placeholder-only format strings
    // ({value}, {two}:{two2}, …) that carry no translatable
    // text at all. 'emberProfileCountryText' is deliberately
    // NOT allowlisted — see build2167-repair-r2.md.
    'emberAccountsV2goU2014', // 'v2go — ' product token (build 2167 WS4)
    'emberBuiltBy',
    'emberHome100',
    'emberHomeEmberwarp',
    'emberHomeMs',
    'emberHomePing',
    'emberSettingsText',
    'emberShellEmber',
    'emberShellMasque',
    'emberProfileEditorAlterId',
    'emberProfileEditorFinalmaskJson',
    'emberProfileRowText',
    'emberServersV2ray',
    'emberLanternPagesLantern',
    'emberOpenvpnPagesOpenvpn',
    'emberPsiphonPagesPsiphon',
    'emberPsiphonPagesSni',
    'emberPsiphonPagesSocks12700',
    'emberRegionhopPageRegionhop',
    'emberUrnetworkPageUrPro',
    'emberUrnetworkPageUrnetwork',
    'emberWarpSettingsPageHttp2Tcp',
    'emberWarpSettingsPageQuicH3',
    'emberWireguardPagesAmneziawg20',
    'emberWireguardPagesWireguard',
    'emberLicensesPageCcBySa4',
    'emberLicensesPageGnuAfferoGeneralPublic',
    'emberLicensesPageGnuAgpl30',
    'emberLicensesPageGnuGpl30',
    'emberLicensesPageGnuGpl302',
    'emberLicensesPageMozillaPublicLicense2',
    'emberLicensesPagePublicDomainCc0',
    // PIN UPDATED (2172, Tor licenses row): a licence
    // identifier list ("BSD-3-Clause / MIT / BSD-2-Clause
    // / GNU GPL-3.0") — the same allowlisted class as the
    // other licence-identifier rows above; the identifiers
    // are proper nouns in every locale.
    'emberLicensesPageTorLicenses',
    'emberCfScannerPageCf',
    'emberCfScannerPageSniHost',
    'emberChainBuilderPageEmberwarpWarp',
    'emberRuleBuilderPageNot',
    'emberOlcrtcSettingsPageYandexTelemost',
    'emberAetherPagesCloudflareWarp',
    'emberAetherPagesCloudflareMasque',
    'emberAetherPagesCloudflareWireguard',
    'emberAetherPagesCloudflareWarpInWarp',
    'emberAetherPagesCloudflareMasqueInMasque',
    'emberAetherPagesCloudflareWarp2',
    'emberSenpaiPageColoSuffix',
    'emberAboutPageGithub',
    'emberAboutPageText',
    'emberAccountsPageText',
    'emberAppText',
    'emberConnectionsViewText',
    'emberConnectionsViewText2',
    'emberConnectionsViewText3',
    'emberFormatText',
    'emberFormatText2',
    'emberFormatText3',
    'emberFormatText4',
    'emberFormatText5',
    'emberFormatText6',
    'emberFormatText7',
    'emberLogsPageDejavuSansMono',
    'emberLogsPageText',
    'emberLogsPageText2',
    'emberLogsPageText3',
    'emberOverviewPageText2',
    'emberOverviewPageText3',
    'emberOverviewPageText4',
    'emberOverviewPageText5',
    'emberSettingsPageText',
    'emberSettingsPageText2',
    'emberSettingsPageText3',
    'emberSettingsPageText4',
    'emberSettingsPageText5',
    'emberSettingsPageText6',
    'emberWorldMapText',
    'emberSettingsPage1234',
    'emberWidgetsAzRbaycanDili',
    'emberWidgetsBahasaIndonesia',
    'emberWidgetsPortuguSBrasil',
    'emberWidgetsTiNgViT',
    'emberOverviewPageText',
    'emberFilteringProbeSniName',
  };

  Set<String> placeholders(String s) => RegExp(r'\{([A-Za-z_][A-Za-z0-9_]*)\s*(?:,|\})')
      .allMatches(s)
      .map((m) => m.group(1)!)
      .toSet();

  test('fa has every en key and no extras', () {
    final missing = enStrings.keys.toSet().difference(faStrings.keys.toSet());
    final extra = faStrings.keys.toSet().difference(enStrings.keys.toSet());
    expect(missing, isEmpty, reason: 'keys missing in fa: $missing');
    expect(extra, isEmpty, reason: 'keys only in fa: $extra');
  });

  test('no fa string is left identical to English outside the allowlist', () {
    final identical = <String>[
      for (final k in enStrings.keys)
        if (faStrings[k] == enStrings[k] && !identicalAllowlist.contains(k)) k,
    ];
    expect(identical, isEmpty,
        reason: 'untranslated (identical to en): $identical');
  });

  test('every fa string is non-empty and keeps the en placeholders', () {
    for (final k in enStrings.keys) {
      final v = faStrings[k];
      expect(v, isNotNull, reason: '$k missing in fa');
      expect(v!.trim(), isNotEmpty, reason: '$k is empty in fa');
      expect(placeholders(v), placeholders(enStrings[k]!),
          reason: '$k placeholders differ from en');
    }
  });
}
