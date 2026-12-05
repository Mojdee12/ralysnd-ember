/// Open Source Licenses (build 2030): the engines Ember
/// embeds, their licenses, and — for the EmberWarp core —
/// the full AGPL-3.0 text and the source link the license
/// requires to stay reachable. The EmberWarp core is built
/// from patterniha/Aether at commit d58f9d5 (AGPL-3.0);
/// "Aether" is its authors' trademark, which is why the
/// engine carries Ember's own name everywhere in the app.

import 'dart:async';
import '../../l10n/app_localizations.dart';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show rootBundle;

import '../../core/android_core.dart';
import 'ember_theme.dart';

const _aetherSourceUrl = 'https://github.com/patterniha/Aether';
const _psiphonSourceUrl = 'https://github.com/Psiphon-Labs/psiphon-tunnel-core';
const _senpaiSourceUrl = 'https://github.com/matinsenpai/senpaiscanner';
const _geoipSourceUrl = 'https://github.com/v2fly/geoip';
const _shiroSourceUrl = 'https://github.com/shirokhorshid/shirokhorshid-android';
const _xraySourceUrl = 'https://github.com/XTLS/Xray-core';
const _openVpnSourceUrl = 'https://github.com/OpenVPN/openvpn3';
const _dnsttSourceUrl = 'https://github.com/Mygod/dnstt';
const _wstunnelSourceUrl = 'https://github.com/erebe/wstunnel';
const _wgTunnelSourceUrl = 'https://github.com/wgtunnel/android';
const _wgTunnelCoreSourceUrl = 'https://github.com/wgtunnel/core';
const _freeportSourceUrl = 'https://github.com/mhammaddawudi/freeport';
const _cluvexAetherSourceUrl = 'https://github.com/CluvexStudio/Aether';
const _torAndroidSourceUrl = 'https://github.com/guardianproject/tor-android';
const _iptProxySourceUrl = 'https://github.com/tladesignz/IPtProxy';
const _lyrebirdSourceUrl =
    'https://gitlab.torproject.org/tpo/anti-censorship/pluggable-transports/lyrebird';

class LicensesPage extends StatelessWidget {
  const LicensesPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberInfoLicenses, style: Ember.heading),
      ),
      body: EmberBackground(
        child: ListView(
          padding: EdgeInsets.fromLTRB(18, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 18, 24),
          children: [
            _entry(
              context,
              title: AppLocalizations.of(context).emberLicensesPageEmberwarpCore,
              license: AppLocalizations.of(context).emberLicensesPageGnuAgpl30,
              body:
                  AppLocalizations.of(context).emberLicensesPageTheWarpEngineIs,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageReadTheAgpl3,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const _AgplTextPage()),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourcePatternihaAether,
                  () {
                    unawaited(AndroidCore.openUrl(_aetherSourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              // Build 2172 (W-3): the Freeport-line Warp core
              // (libwarp.so) that replaced the subprocess
              // Aether engine in W-1 — additive entry; the
              // EmberWarp entry above stays untouched (it
              // credits the other, still-shipped lineage).
              title:
                  AppLocalizations.of(context).emberLicensesPageWarpCoreAetherFreeport,
              license: AppLocalizations.of(context).emberLicensesPageGnuAgpl30,
              body:
                  AppLocalizations.of(context).emberLicensesPageAetherByCluvexstudioAs,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageReadTheAgpl3,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const _AgplTextPage()),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourceMhammaddawudiFreeport,
                  () {
                    unawaited(AndroidCore.openUrl(_freeportSourceUrl));
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourceCluvexstudioAether,
                  () {
                    unawaited(AndroidCore.openUrl(_cluvexAetherSourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              title: AppLocalizations.of(context).emberLicensesPagePsiphonCore,
              license: AppLocalizations.of(context).emberLicensesPageGnuGpl30,
              body:
                  AppLocalizations.of(context).emberLicensesPageThePsiphonEngineu2019sTunnel,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageReadTheGpl3,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const _GplTextPage()),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourcePsiphonLabsPsiphon,
                  () {
                    unawaited(AndroidCore.openUrl(_psiphonSourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              title: AppLocalizations.of(context).emberLicensesPageShirokhorshidBootstrap,
              license: AppLocalizations.of(context).emberLicensesPageGnuGpl302,
              // Build 2129 (Leg 2): the optional Shiro
              // bootstrap (Psiphon settings, default OFF)
              // adopts the public partner bootstrap
              // published with the Shirokhorshid Android
              // release — its identity set, its embedded
              // server list (whose lineage also credits
              // MehrON\u2019s public list) and its fronting
              // overrides.
              body:
                  AppLocalizations.of(context).emberLicensesPageTheOptionalShiroBootstrap,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageReadTheGpl3,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const _GplTextPage()),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourceShirokhorshidShirokhorshidAndroid,
                  () {
                    unawaited(AndroidCore.openUrl(_shiroSourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              title: 'SenPaiScanner',
              license: 'MIT',
              // Build 2129 (Leg 3): the vendored scanner
              // binary in the DPI Lab, with its MIT text
              // bundled (assets/licenses/senpai-mit.txt).
              body:
                  AppLocalizations.of(context).emberLicensesPageTheSenpaiEndpointScanner,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageReadTheMitText,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const _SenpaiMitTextPage()),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourceMatinsenpaiSenpaiscanner,
                  () {
                    unawaited(AndroidCore.openUrl(_senpaiSourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              title: AppLocalizations.of(context).emberLicensesPageOfflineCountryDataV2fly,
              license: AppLocalizations.of(context).emberLicensesPageCcBySa4,
              // Build 2129 (Leg 6): the offline IP→country
              // range tables behind the exit-country
              // fallback, adapted from v2fly/geoip release
              // 202610050438 (which in turn credits DB-IP,
              // CC BY 4.0). The notice and the full
              // CC BY-SA 4.0 text ship as assets.
              body:
                  AppLocalizations.of(context).emberLicensesPageTheOfflineCountryTables,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageReadTheDataNotice,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => const _GeoIpNoticeTextPage(),
                      ),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageReadTheCcBy,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => const _GeoIpLicenseTextPage(),
                      ),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourceV2flyGeoip,
                  () {
                    unawaited(AndroidCore.openUrl(_geoipSourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              title: AppLocalizations.of(context).emberLicensesPageXrayCorePatched,
              license: AppLocalizations.of(context).emberLicensesPageMozillaPublicLicense2,
              body:
                  AppLocalizations.of(context).emberLicensesPageTheV2rayEngineWith,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageSourceXtlsXrayCore,
                  () {
                    unawaited(AndroidCore.openUrl(_xraySourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              title: AppLocalizations.of(context).emberLicensesPageOpenvpn3Core,
              // Build 2095 (whole-app journey audit, §9
              // minor): OpenVPN3 is AGPL-3.0 — it was
              // mislabelled MPL 2.0 here.
              license: AppLocalizations.of(context).emberLicensesPageGnuAfferoGeneralPublic,
              body: AppLocalizations.of(context).emberLicensesPageTheOpenvpnEngineS,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageSourceOpenvpnOpenvpn3,
                  () {
                    unawaited(AndroidCore.openUrl(_openVpnSourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              title: AppLocalizations.of(context).emberLicensesPageDnsttClient,
              license: AppLocalizations.of(context).emberLicensesPagePublicDomainCc0,
              body:
                  AppLocalizations.of(context).emberLicensesPageTheDnsttUnderlayu2019sTunnel,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageSourceMygodDnstt,
                  () {
                    unawaited(AndroidCore.openUrl(_dnsttSourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              title: AppLocalizations.of(context).emberLicensesPageWstunnelClient,
              license: 'MIT',
              body:
                  AppLocalizations.of(context).emberLicensesPageTheWireguardOverWebsocket,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageSourceErebeWstunnel,
                  () {
                    unawaited(AndroidCore.openUrl(_wstunnelSourceUrl));
                  },
                ),
              ],
            ),
            _entry(
              context,
              title: AppLocalizations.of(context).emberLicensesPageWgTunnelBackend,
              license: 'MIT',
              // Build 2104: the AmneziaWG engine IS WG
              // Tunnel's backend (com.wgtunnel:backend,
              // backend-android-jni and parser, version
              // 1.10.1), by Zane Schepke and contributors.
              // The core's NOTICE file carries five
              // third-party entries; the three that apply to
              // the Android backend Ember ships are
              // summarized in the body: its tunnel
              // library builds on amneziawg-go (MIT), its
              // config parser embeds a Curve25519
              // implementation (Apache-2.0), and the backend
              // links hev-socks5-tunnel (MIT) for its proxy
              // mode (verification iteration 2, L4 — the hev
              // notice was initially missed). The remaining
              // two entries are Tailscale BSD-3-Clause
              // portions for the core's desktop (Windows /
              // macOS) firewall and router components, which
              // the Android artifacts do not contain
              // (iteration 3, L5).
              body:
                  AppLocalizations.of(context).emberLicensesPageTheAmneziawgEngineThe,
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageSourceWgtunnelAndroid,
                  () {
                    unawaited(AndroidCore.openUrl(_wgTunnelSourceUrl));
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourceWgtunnelCore,
                  () {
                    unawaited(
                      AndroidCore.openUrl(_wgTunnelCoreSourceUrl),
                    );
                  },
                ),
              ],
            ),
            _entry(
              context,
              // Build 2172 (W-3): the Tor engine (W-2). Credit
              // line is pf2172/tor/RESULT.md §3 verbatim (the
              // same string the Tor About view carries);
              // licence verdict §2: BSD/MIT full texts are
              // REQUIRED, Lyrebird is GPL-3.0 for compliance
              // with a corresponding-source pointer (below).
              title: AppLocalizations.of(context).emberLicensesPageTor,
              license: AppLocalizations.of(context).emberLicensesPageTorLicenses,
              body:
                  '${AppLocalizations.of(context).emberTorAboutBody}\n\n'
                  '${AppLocalizations.of(context).emberLicensesPageTorSourcePointer}',
              links: [
                (
                  AppLocalizations.of(context).emberLicensesPageReadTorBsd3,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => _BundledLicenseTextPage(
                          assetPath: 'assets/licenses/tor-bsd-3-clause.txt',
                          titleText: AppLocalizations.of(
                            context,
                          ).emberLicensesPageBsd3ClauseLicense,
                        ),
                      ),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageReadTorComposite,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => _BundledLicenseTextPage(
                          assetPath:
                              'assets/licenses/tor-upstream-composite-license.txt',
                          titleText: AppLocalizations.of(
                            context,
                          ).emberLicensesPageTorUpstreamLicense,
                        ),
                      ),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageReadIptproxyMit,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => _BundledLicenseTextPage(
                          assetPath: 'assets/licenses/iptproxy-mit.txt',
                          titleText: AppLocalizations.of(
                            context,
                          ).emberLicensesPageMitLicense,
                        ),
                      ),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageReadWebtunnelMit,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => _BundledLicenseTextPage(
                          assetPath: 'assets/licenses/webtunnel-mit.txt',
                          titleText: AppLocalizations.of(
                            context,
                          ).emberLicensesPageMitLicense,
                        ),
                      ),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageReadSnowflakeBsd3,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => _BundledLicenseTextPage(
                          assetPath:
                              'assets/licenses/snowflake-bsd-3-clause.txt',
                          titleText: AppLocalizations.of(
                            context,
                          ).emberLicensesPageBsd3ClauseLicense,
                        ),
                      ),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageReadLyrebirdBsd2,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => _BundledLicenseTextPage(
                          assetPath:
                              'assets/licenses/lyrebird-bsd-2-clause.txt',
                          titleText: AppLocalizations.of(
                            context,
                          ).emberLicensesPageBsd2ClauseLicense,
                        ),
                      ),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageReadTheGpl3,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const _GplTextPage()),
                    );
                  },
                ),
                (
                  // Build 2172 fix (L-1): the bundled Lyrebird
                  // GPL-3.0 text is linked from this entry in
                  // its own right — it used to be bundled but
                  // reachable from no page (hidden by a test
                  // carve-out, now removed).
                  AppLocalizations.of(context).emberLicensesPageReadTheGpl3,
                  () {
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => _BundledLicenseTextPage(
                          assetPath: 'assets/licenses/lyrebird-gpl-3.0.txt',
                          titleText: AppLocalizations.of(
                            context,
                          ).emberLicensesPageGnuGpl30,
                        ),
                      ),
                    );
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourceGuardianprojectTorAndroid,
                  () {
                    unawaited(AndroidCore.openUrl(_torAndroidSourceUrl));
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourceTladesignzIptproxy,
                  () {
                    unawaited(AndroidCore.openUrl(_iptProxySourceUrl));
                  },
                ),
                (
                  AppLocalizations.of(context).emberLicensesPageSourceLyrebird,
                  () {
                    unawaited(AndroidCore.openUrl(_lyrebirdSourceUrl));
                  },
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _entry(
    BuildContext context, {
    required String title,
    required String license,
    required String body,
    required List<(String, VoidCallback)> links,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: GlassCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  title,
                  style: Ember.heading.copyWith(fontSize: Ember.fontTitle),
                ),
              ),
              // Build 2074 (audit item 7): the license name is
              // not tappable, so it is plain text — the chip
              // shape is reserved for the tappable Source
              // links below, which it used to imitate exactly.
              Text(
                license,
                style: const TextStyle(
                  fontSize: Ember.fontSmall,
                  fontWeight: FontWeight.w600,
                  color: Ember.dim,
                ),
                textAlign: TextAlign.end,
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(body, style: Ember.dimStyle),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final (label, onTap) in links)
                EmberChip(label: label, onTap: onTap),
            ],
          ),
        ],
      ),
    ),
  );
}

/// A bundled licence text, from an asset under
/// assets/licenses/ (build 2172, W-3: the Tor bundle's
/// BSD/MIT texts). Same shape as the dedicated text pages
/// below: the future is hoisted into state, a failed asset
/// shows the error state instead of spinning forever.
class _BundledLicenseTextPage extends StatefulWidget {
  const _BundledLicenseTextPage({
    required this.assetPath,
    required this.titleText,
  });

  final String assetPath;
  final String titleText;

  @override
  State<_BundledLicenseTextPage> createState() =>
      _BundledLicenseTextPageState();
}

class _BundledLicenseTextPageState extends State<_BundledLicenseTextPage> {
  late final Future<String> _text = rootBundle.loadString(widget.assetPath);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(widget.titleText, style: Ember.heading),
      ),
      body: EmberBackground(
        child: FutureBuilder<String>(
          future: _text,
          builder: (context, snap) {
            if (snap.hasError) {
              return Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 32),
                  child: Text(
                    AppLocalizations.of(context).emberLicensesPageTheLicenseTextCould,
                    style: Ember.dimStyle,
                    textAlign: TextAlign.center,
                  ),
                ),
              );
            }
            if (!snap.hasData) {
              return const Center(
                child: CircularProgressIndicator(color: Ember.orange),
              );
            }
            return ListView(
              padding: EdgeInsets.fromLTRB(18, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 18, 24),
              children: [
                SelectableText(
                  snap.data!,
                  style: Ember.dimStyle.copyWith(height: 1.5),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// The v2fly/geoip data notice, from the bundled asset
/// (build 2129, Leg 6).
class _GeoIpNoticeTextPage extends StatefulWidget {
  const _GeoIpNoticeTextPage();

  @override
  State<_GeoIpNoticeTextPage> createState() => _GeoIpNoticeTextPageState();
}

class _GeoIpNoticeTextPageState extends State<_GeoIpNoticeTextPage> {
  late final Future<String> _text = rootBundle.loadString(
    'assets/licenses/geoip-notice.txt',
  );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberLicensesPageGeoipDataNotice, style: Ember.heading),
      ),
      body: EmberBackground(
        child: FutureBuilder<String>(
          future: _text,
          builder: (context, snap) {
            if (snap.hasError) {
              return Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 32),
                  child: Text(
                    AppLocalizations.of(context).emberLicensesPageTheNoticeTextCould,
                    style: Ember.dimStyle,
                    textAlign: TextAlign.center,
                  ),
                ),
              );
            }
            if (!snap.hasData) {
              return const Center(
                child: CircularProgressIndicator(color: Ember.orange),
              );
            }
            return ListView(
              padding: EdgeInsets.fromLTRB(18, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 18, 24),
              children: [
                SelectableText(
                  snap.data!,
                  style: Ember.dimStyle.copyWith(height: 1.5),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// The full CC BY-SA 4.0 text for the offline country
/// data, from the bundled asset (build 2129, Leg 6).
class _GeoIpLicenseTextPage extends StatefulWidget {
  const _GeoIpLicenseTextPage();

  @override
  State<_GeoIpLicenseTextPage> createState() => _GeoIpLicenseTextPageState();
}

class _GeoIpLicenseTextPageState extends State<_GeoIpLicenseTextPage> {
  late final Future<String> _text = rootBundle.loadString(
    'assets/licenses/geoip-cc-by-sa-4.0.txt',
  );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberLicensesPageCcBySa4, style: Ember.heading),
      ),
      body: EmberBackground(
        child: FutureBuilder<String>(
          future: _text,
          builder: (context, snap) {
            if (snap.hasError) {
              return Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 32),
                  child: Text(
                    AppLocalizations.of(context).emberLicensesPageTheLicenseTextCould,
                    style: Ember.dimStyle,
                    textAlign: TextAlign.center,
                  ),
                ),
              );
            }
            if (!snap.hasData) {
              return const Center(
                child: CircularProgressIndicator(color: Ember.orange),
              );
            }
            return ListView(
              padding: EdgeInsets.fromLTRB(18, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 18, 24),
              children: [
                SelectableText(
                  snap.data!,
                  style: Ember.dimStyle.copyWith(height: 1.5),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// The SenPaiScanner MIT text, from the bundled asset
/// (build 2129, Leg 3).
class _SenpaiMitTextPage extends StatefulWidget {
  const _SenpaiMitTextPage();

  @override
  State<_SenpaiMitTextPage> createState() => _SenpaiMitTextPageState();
}

class _SenpaiMitTextPageState extends State<_SenpaiMitTextPage> {
  late final Future<String> _text = rootBundle.loadString(
    'assets/licenses/senpai-mit.txt',
  );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberLicensesPageMitLicense, style: Ember.heading),
      ),
      body: EmberBackground(
        child: FutureBuilder<String>(
          future: _text,
          builder: (context, snap) {
            if (snap.hasError) {
              return Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 32),
                  child: Text(
                    AppLocalizations.of(context).emberLicensesPageTheLicenseTextCould,
                    style: Ember.dimStyle,
                    textAlign: TextAlign.center,
                  ),
                ),
              );
            }
            if (!snap.hasData) {
              return const Center(
                child: CircularProgressIndicator(color: Ember.orange),
              );
            }
            return ListView(
              padding: EdgeInsets.fromLTRB(18, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 18, 24),
              children: [
                SelectableText(
                  snap.data!,
                  style: Ember.dimStyle.copyWith(height: 1.5),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// The full GPL-3.0 text, from the bundled asset (build
/// 2129: the Psiphon core and the Shirokhorshid bootstrap).
class _GplTextPage extends StatefulWidget {
  const _GplTextPage();

  @override
  State<_GplTextPage> createState() => _GplTextPageState();
}

class _GplTextPageState extends State<_GplTextPage> {
  late final Future<String> _text = rootBundle.loadString(
    'assets/licenses/gpl-3.0.txt',
  );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberLicensesPageGnuGpl30, style: Ember.heading),
      ),
      body: EmberBackground(
        child: FutureBuilder<String>(
          future: _text,
          builder: (context, snap) {
            if (snap.hasError) {
              return Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 32),
                  child: Text(
                    AppLocalizations.of(context).emberLicensesPageTheLicenseTextCould,
                    style: Ember.dimStyle,
                    textAlign: TextAlign.center,
                  ),
                ),
              );
            }
            if (!snap.hasData) {
              return const Center(
                child: CircularProgressIndicator(color: Ember.orange),
              );
            }
            return ListView(
              padding: EdgeInsets.fromLTRB(18, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 18, 24),
              children: [
                SelectableText(
                  snap.data!,
                  style: Ember.dimStyle.copyWith(height: 1.5),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// The full AGPL-3.0 text, from the bundled asset.
class _AgplTextPage extends StatefulWidget {
  const _AgplTextPage();

  @override
  State<_AgplTextPage> createState() => _AgplTextPageState();
}

class _AgplTextPageState extends State<_AgplTextPage> {
  // Build 2074 (audit item 9): the future is hoisted into
  // state — created in build() it restarted on every rebuild,
  // and with only hasData checked a failed asset spun the
  // spinner forever instead of showing an error state.
  late final Future<String> _text = rootBundle.loadString(
    'assets/licenses/agpl-3.0.txt',
  );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberLicensesPageGnuAgpl30, style: Ember.heading),
      ),
      // Build 2092 (item 55): the page sits on the shared
      // Ember background like the other pushed pages.
      body: EmberBackground(
        child: FutureBuilder<String>(
          future: _text,
          builder: (context, snap) {
            if (snap.hasError) {
              return Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 32),
                  child: Text(
                    AppLocalizations.of(context).emberLicensesPageTheLicenseTextCould,
                    style: Ember.dimStyle,
                    textAlign: TextAlign.center,
                  ),
                ),
              );
            }
            if (!snap.hasData) {
              return const Center(
                child: CircularProgressIndicator(color: Ember.orange),
              );
            }
            return ListView(
              padding: EdgeInsets.fromLTRB(18, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 18, 24),
              children: [
                SelectableText(
                  snap.data!,
                  // Build 2092 (item 55): body-size text
                  // for the full license text (was caption).
                  style: Ember.dimStyle.copyWith(height: 1.5),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
