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
/// Build 2185 (Low 1): every string on this page comes
/// from the generated `smartIran*` l10n getters
/// (`app_en.arb` / `app_fa.arb`; other locales fall back
/// per the generated localizations) — until 2184 the page
/// rendered English literals for every locale and the fa
/// copy was dead. The coverage copy states the real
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
import '../../l10n/app_localizations.dart';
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
    final l10n = AppLocalizations.of(context);
    if (!_loaded || _prefs == null) {
      return Scaffold(
        appBar: AppBar(
          title: Text(l10n.smartIranTitle, style: Ember.heading),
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
        title: Text(l10n.smartIranTitle, style: Ember.heading),
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
      ),
      body: EmberBackground(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 12, 18, 24),
          children: [
            MapSettingsPanel(
              title: l10n.smartIranTitle,
              children: [
                MapSettingRow(
                  label: l10n.smartIranTitle,
                  subtitle: l10n.smartIranSubtitle,
                  trailing: EmberToggle(
                    value: prefs.enabled,
                    onChanged: _setEnabled,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(l10n.smartIranExplain, style: Ember.caption),
            const SizedBox(height: 14),
            MapSettingsPanel(
              title: l10n.smartIranLists,
              children: [
                MapSettingRow(
                  label: l10n.smartIranIpRanges,
                  subtitle: l10n.smartIranIpRangesValue(
                    _seedStats.$1.toString(),
                    _seedStats.$2.toString(),
                  ),
                  trailing: const SizedBox.shrink(),
                ),
                MapSettingRow(
                  label: l10n.smartIranDomains,
                  subtitle: l10n.smartIranDomainsValue,
                  trailing: const SizedBox.shrink(),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(l10n.smartIranListsNote, style: Ember.caption),
            const SizedBox(height: 14),
            MapSettingsPanel(
              title: l10n.smartIranAppsOutside,
              children: [
                if (_appsFailed)
                  Padding(
                    padding: const EdgeInsets.all(12),
                    child: Text(l10n.smartIranNoApps, style: Ember.body),
                  )
                else if (shown.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(12),
                    child: Text(l10n.smartIranNoIranianApp, style: Ember.body),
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
                      ? l10n.smartIranIranianOnly
                      : l10n.smartIranShowAll,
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
              '${l10n.smartIranOutsideCount(outsideCount.toString())} '
              '${l10n.smartIranAppsNote}',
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
                          child: Text(
                            AppLocalizations.of(context).smartIranSuggested,
                            style: const TextStyle(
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
