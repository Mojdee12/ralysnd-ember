/// Build 2176 — Smart Iran Routing page (Ember face).
///
/// Ember-rewritten page for the ported Smart Iran route (the
/// donor's `SmartIranPage.kt` is study-only, never copied).
/// The switch, what it does in one paragraph, the lists'
/// freshness, and the apps it leaves outside the VPN — found
/// automatically, every one of them changeable by hand.
///
/// DEFAULT OFF: the switch reads off on a fresh install and
/// the feature changes nothing until the owner turns it on
/// (standing law + the 2026-11-21 verdict).
///
/// Build 2183: the switch IS active — the Xray injection, the
/// bridge transport feed and the bridge per-app lists all read
/// the saved prefs, so turning it on changes traffic from the
/// next connect; the app-level exclusion is the native hook
/// in XrayVpnService.applyApps (2183) and, since build 2184
/// (H-1), CoreService.applyApps on the Mozilla path too, both
/// via SmartIranNative (same smart_iran.json, in-memory
/// merge, user BYPASS sets never written), so Iranian apps
/// stay outside the TUN on those paths too.
///
/// Strings are literals that mirror the generated
/// `smartIran*` ARB keys (`app_en.arb` / `app_fa.arb`) —
/// keep the two in step; the coverage copy states the real
/// per-method tiers (V2Ray full; L3 bridge app-exclusion +
/// .ir only, gate on; Mozilla/WARP/MASQUE app-exclusion
/// only; Lantern/OpenVPN/Psiphon/URnetwork/standalone
/// WireGuard uncovered). No refresh button: the daily-list
/// download is deferred in this build (no hardcoded download
/// URLs), so the page shows the shipped seed's counts and says
/// the lists ship with the app — no dead controls.
///
/// The per-app list reuses the existing `AndroidCore`
/// installed-apps channel (the same one the bypass-apps page
/// uses); no new platform code was added for this page. The
/// installer ("Suggested") signal needs the install source,
/// which no existing channel exposes, so the page marks
/// suggestions from the known Iranian-store package names
/// only when the app itself IS an Iranian store — see
/// [_isIranianStore]. Everything else (outside computation,
/// per-app toggles) is the ported donor rule.
library;

import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../core/android_core.dart';
import '../../smart_iran/smart_iran.dart';
import 'ember_theme.dart';
import 'map_widgets.dart';

/// The page. [prefs] is injectable for tests; when null the
/// page owns one backed by `<filesDir>/smart_iran.json`
/// (the same neighbour pattern the other engine stores use).
class SmartIranPage extends StatefulWidget {
  const SmartIranPage({super.key, this.prefs});

  final SmartIranPrefs? prefs;

  @override
  State<SmartIranPage> createState() => _SmartIranPageState();
}

class _SmartIranPageState extends State<SmartIranPage> {
  SmartIranPrefs? _prefs;
  bool _loaded = false;
  bool _showAll = false;

  /// Installed launchable apps, outside-first, then by label.
  List<InstalledApp>? _apps;
  bool _appsFailed = false;
  final Map<String, Future<Uint8List?>> _icons = {};

  /// (IPv4 ranges, IPv6 ranges) of the shipped seed.
  late final (int, int) _seedStats = smartIranSeedStats();

  @override
  void initState() {
    super.initState();
    _init();
  }

  Future<void> _init() async {
    var prefs = widget.prefs;
    if (prefs == null) {
      SmartIranStore store = MemorySmartIranStore();
      try {
        final filesDir = File(await AndroidCore.dataDir()).parent.path;
        store = FileSmartIranStore(File('$filesDir/$kSmartIranStoreFile'));
      } catch (_) {
        // Data dir unavailable: the memory store stands.
      }
      prefs = SmartIranPrefs(store: store);
    }
    await prefs.load();
    List<InstalledApp>? apps;
    try {
      apps = await AndroidCore.installedApps();
    } catch (_) {
      apps = null;
    }
    if (!mounted) return;
    setState(() {
      _prefs = prefs;
      _loaded = true;
      _apps = apps;
      _appsFailed = apps == null;
      _sortApps();
    });
  }

  SmartIranPrefs get _effectivePrefs => _prefs!;

  void _sortApps() {
    final apps = _apps;
    if (apps == null) return;
    final prefs = _effectivePrefs;
    apps.sort((a, b) {
      final ca = prefs.isOutside(a.package);
      final cb = prefs.isOutside(b.package);
      if (ca != cb) return ca ? -1 : 1;
      return a.label.toLowerCase().compareTo(b.label.toLowerCase());
    });
  }

  Future<Uint8List?> _iconFor(String package) =>
      _icons.putIfAbsent(package, () => AndroidCore.appIcon(package));

  /// True when the app itself is an Iranian store (Bazaar /
  /// Myket): the donor's "Suggested" signal is "installed FROM
  /// an Iranian store", which no existing channel exposes, so
  /// the page only suggests apps whose own package IS one of
  /// the known stores — a conservative subset, never a wrong
  /// suggestion.
  bool _isIranianStore(String pkg) => kSmartIranIranianStores.contains(pkg);

  Future<void> _setEnabled(bool value) async {
    setState(() => _effectivePrefs.enabled = value);
    await _effectivePrefs.save();
    if (mounted) setState(_sortApps);
  }

  Future<void> _setApp(String pkg, bool outside) async {
    setState(() => _effectivePrefs.setApp(pkg, outside));
    await _effectivePrefs.save();
    if (mounted) setState(_sortApps);
  }

  @override
  Widget build(BuildContext context) {
    if (!_loaded || _prefs == null) {
      return Scaffold(
        appBar: AppBar(
          title: Text('Smart Iran Routing', style: Ember.heading),
          backgroundColor: Colors.transparent,
          elevation: 0,
          foregroundColor: Ember.text,
        ),
        body: const EmberBackground(
          child: Center(child: CircularProgressIndicator()),
        ),
      );
    }
    final prefs = _effectivePrefs;
    final outsideCount = _apps == null
        ? 0
        : _apps!.where((a) => prefs.isOutside(a.package)).length;
    final shown = _apps == null
        ? <InstalledApp>[]
        : _showAll
        ? _apps!
        : _apps!
              .where(
                (a) => prefs.isOutside(a.package) || _isIranianStore(a.package),
              )
              .toList();
    return Scaffold(
      appBar: AppBar(
        title: Text('Smart Iran Routing', style: Ember.heading),
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
      ),
      body: EmberBackground(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 12, 18, 24),
          children: [
            MapSettingsPanel(
              title: 'Smart Iran Routing',
              children: [
                MapSettingRow(
                  label: 'Smart Iran Routing',
                  subtitle:
                      'Iranian apps and sites go direct on covered methods',
                  trailing: EmberToggle(
                    value: prefs.enabled,
                    onChanged: _setEnabled,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              'Coverage depends on the connection method. On V2Ray '
              '(including RegionHop, DNSTT and OLCRTC transports): '
              '(1) Iranian apps such as banks, Snapp, Divar, Bale and '
              'Rubika stay entirely outside the VPN; (2) Iran\u2019s IP '
              'ranges leave the tunnel; and (3) .ir domains and tens of '
              'thousands of other Iranian sites open directly. On the L3 '
              'bridge (only when the L3 bridge setting is on, for '
              'WireGuard/Tailscale profiles): (1) plus .ir domains only '
              '\u2014 no Iran IP ranges and no wider site list. On '
              'Mozilla, WARP and MASQUE, only (1) applies. Lantern, '
              'OpenVPN, Psiphon, URnetwork and standalone WireGuard are '
              'not covered. Applies from the next connect after you turn '
              'it on.',
              style: Ember.caption,
            ),
            const SizedBox(height: 14),
            MapSettingsPanel(
              title: 'Lists',
              children: [
                MapSettingRow(
                  label: 'Iran\u2019s IP ranges (V2Ray only)',
                  subtitle:
                      'IPv4: ${_seedStats.$1} \u00b7 IPv6: ${_seedStats.$2}',
                  trailing: const SizedBox.shrink(),
                ),
                MapSettingRow(
                  label: 'Iranian domains',
                  subtitle:
                      'V2Ray: all .ir + ~57,000 sites \u00b7 bridge: .ir only',
                  trailing: const SizedBox.shrink(),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              'Source: Chocolate4U/Iran-v2ray-rules, rebuilt daily. '
              'This build ships the lists from the build day; '
              'automatic refresh comes in a later build.',
              style: Ember.caption,
            ),
            const SizedBox(height: 14),
            MapSettingsPanel(
              title: 'Apps that stay outside on covered methods',
              children: [
                if (_appsFailed)
                  Padding(
                    padding: const EdgeInsets.all(12),
                    child: Text(
                      'Could not list installed apps.',
                      style: Ember.body,
                    ),
                  )
                else if (shown.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(12),
                    child: Text('No Iranian app found', style: Ember.body),
                  )
                else
                  for (final app in shown)
                    _AppRow(
                      app: app,
                      outside: prefs.isOutside(app.package),
                      suggested:
                          !prefs.isOutside(app.package) &&
                          _isIranianStore(app.package),
                      icon: _iconFor(app.package),
                      onChanged: (v) => _setApp(app.package, v),
                    ),
                MapSettingRow(
                  label: _showAll
                      ? 'Iranian apps only'
                      : 'Show every app to add',
                  trailing: const Icon(
                    Icons.chevron_right_rounded,
                    color: Ember.text,
                  ),
                  onTap: () => setState(() => _showAll = !_showAll),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              '$outsideCount app(s) will stay outside the VPN on covered methods once this is active. Iranian '
              'apps are found automatically; you can switch any off '
              'or add another.',
              style: Ember.caption,
            ),
          ],
        ),
      ),
    );
  }
}

class _AppRow extends StatelessWidget {
  const _AppRow({
    required this.app,
    required this.outside,
    required this.suggested,
    required this.icon,
    required this.onChanged,
  });

  final InstalledApp app;
  final bool outside;
  final bool suggested;
  final Future<Uint8List?> icon;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () => onChanged(!outside),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          children: [
            FutureBuilder<Uint8List?>(
              future: icon,
              builder: (context, snap) {
                final bytes = snap.data;
                if (bytes == null) {
                  return Container(
                    width: 32,
                    height: 32,
                    decoration: BoxDecoration(
                      color: Ember.field,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: const Icon(
                      Icons.apps_rounded,
                      size: 18,
                      color: Ember.text,
                    ),
                  );
                }
                return ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: Image.memory(bytes, width: 32, height: 32),
                );
              },
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    app.label,
                    style: Ember.body,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          app.package,
                          style: Ember.caption,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      if (suggested)
                        Container(
                          margin: const EdgeInsets.only(left: 6),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 6,
                            vertical: 2,
                          ),
                          decoration: BoxDecoration(
                            color: Ember.orange.withValues(alpha: 0.2),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: const Text(
                            'Suggested',
                            style: TextStyle(
                              fontSize: Ember.fontMicro,
                              color: Ember.orange,
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            EmberToggle(value: outside, onChanged: onChanged),
          ],
        ),
      ),
    );
  }
}
