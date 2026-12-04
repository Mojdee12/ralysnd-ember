/// The automation pages (build 2065): the cross-engine fallback
/// chain editor (item 5), the auto-connect triggers page
/// (item 14) and the filtering probe panel (item 6) — all in the
/// Map Control language, all wired to the persisted settings.

import 'dart:async';
import '../../l10n/app_localizations.dart';

import 'package:flutter/material.dart';

import '../../app_settings.dart';
import '../../net/filtering_probe.dart';
import 'ember_format.dart';
import 'ember_theme.dart';
import 'map_widgets.dart';

/// The engine names the chain editor shows, by mode number.
String emberEngineLabel(int m, [AppLocalizations? l]) => switch (m) {
  0 => 'Mozilla',
  1 => l?.emberServersV2ray ?? 'V2Ray',
  2 => l?.emberPsiphonPagesPsiphon ?? 'Psiphon',
  3 => l?.emberLanternPagesLantern ?? 'Lantern',
  4 => l?.emberOpenvpnPagesOpenvpn ?? 'OpenVPN',
  5 => l?.emberWireguardPagesWireguard ?? 'WireGuard',
  6 => 'WARP',
  7 => 'MASQUE',
  _ => l?.emberAutomationPagesEngine((m).toString()) ?? 'Engine $m',
};

Widget _pageShell(String title, Widget child) => Scaffold(
  extendBodyBehindAppBar: true,
  backgroundColor: Ember.bg,
  appBar: AppBar(
    backgroundColor: Colors.transparent,
    elevation: 0,
    foregroundColor: Ember.text,
    title: Text(title, style: Ember.heading),
  ),
  body: EmberBackground(child: child),
);

// ------------------------------------------------------------ chain

/// The fallback chain editor (item 5): the master switch, the
/// ordered engine list with up/down controls, and membership
/// chips for every engine.
class FallbackChainPage extends StatefulWidget {
  const FallbackChainPage({super.key, required this.settings});
  final AppSettings settings;

  @override
  State<FallbackChainPage> createState() => _FallbackChainPageState();
}

class _FallbackChainPageState extends State<FallbackChainPage> {
  AppSettings get s => widget.settings;

  void _move(int index, int delta) {
    final chain = [...s.fallbackChain];
    final target = index + delta;
    if (target < 0 || target >= chain.length) return;
    final m = chain.removeAt(index);
    chain.insert(target, m);
    s.update(fallbackChain: chain);
    setState(() {});
  }

  void _toggleMember(int m) {
    final chain = [...s.fallbackChain];
    if (chain.contains(m)) {
      // Build 2074 (audit item 7): never an empty chain — and
      // say so, instead of the tap silently doing nothing.
      if (chain.length <= 1) {
        ScaffoldMessenger.of(context).showSnackBar(
           SnackBar(
            content: Text(AppLocalizations.of(context).emberAutomationPagesAtLeastOneEngine),
          ),
        );
        return;
      }
      chain.remove(m);
    } else {
      chain.add(m);
    }
    s.update(fallbackChain: chain);
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    return _pageShell(
      AppLocalizations.of(context).emberSettingsFallbackChain,
      ListView(
        padding: EdgeInsets.fromLTRB(16, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 16, 24),
        children: [
          MapSettingsPanel(
            title: AppLocalizations.of(context).emberAutomationPagesCrossEngineFallback,
            children: [
              MapSettingRow(
                label: AppLocalizations.of(context).emberSettingsFallbackChain,
                subtitle: AppLocalizations.of(context).emberAutomationPagesWhenTheSelectedEngine,
                divider: false,
                trailing: MapToggle(
                  value: s.fallbackChainEnabled,
                  onChanged: (v) {
                    s.update(fallbackChainEnabled: v);
                    setState(() {});
                  },
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Text(
              AppLocalizations.of(context).emberAutomationPagesTheChainOnlyAdvances,
              style: Ember.caption,
            ),
          ),
          const SizedBox(height: 14),
          // Build 2092 (item 10): with the master switch
          // off, the Order and Engines panels read as
          // disabled and stop taking taps.
          Opacity(
            opacity: s.fallbackChainEnabled ? 1 : 0.45,
            child: IgnorePointer(
              ignoring: !s.fallbackChainEnabled,
              child: MapSettingsPanel(
                title: AppLocalizations.of(context).emberLabelOrder,
                children: [
                  for (var i = 0; i < s.fallbackChain.length; i++)
                    MapSettingRow(
                      label:
                          '${latDigits(i + 1)}. ${emberEngineLabel(s.fallbackChain[i], AppLocalizations.of(context))}',
                      divider: i < s.fallbackChain.length - 1,
                      trailing: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            tooltip: AppLocalizations.of(context).emberAutomationPagesMoveUp,
                            icon: const Icon(Icons.arrow_upward, size: 18),
                            color: MapUi.faint,
                            onPressed: i == 0 ? null : () => _move(i, -1),
                          ),
                          IconButton(
                            tooltip: AppLocalizations.of(context).emberAutomationPagesMoveDown,
                            icon: const Icon(Icons.arrow_downward, size: 18),
                            color: MapUi.faint,
                            onPressed: i == s.fallbackChain.length - 1
                                ? null
                                : () => _move(i, 1),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Opacity(
            opacity: s.fallbackChainEnabled ? 1 : 0.45,
            child: IgnorePointer(
              ignoring: !s.fallbackChainEnabled,
              child: MapSettingsPanel(
                title: AppLocalizations.of(context).emberAutomationPagesEnginesInTheChain,
                children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Wrap(
                          spacing: 7,
                          runSpacing: 7,
                          children: [
                            for (var m = 0; m <= 7; m++)
                              // Build 2092 (item 10): the last
                              // remaining member renders disabled
                              // — the chain can never be emptied.
                              Opacity(
                                opacity:
                                    s.fallbackChain.contains(m) &&
                                        s.fallbackChain.length <= 1
                                    ? 0.5
                                    : 1,
                                child: EmberChip(
                                  label: emberEngineLabel(m, AppLocalizations.of(context)),
                                  selected: s.fallbackChain.contains(m),
                                  onTap:
                                      s.fallbackChain.contains(m) &&
                                          s.fallbackChain.length <= 1
                                      ? null
                                      : () => _toggleMember(m),
                                ),
                              ),
                          ],
                        ),
                        // Build 2092 (item 10): the rule, stated
                        // on the panel instead of only in a
                        // SnackBar after a dead tap.
                        if (s.fallbackChain.length <= 1) ...[
                          const SizedBox(height: 8),
                          Text(
                            AppLocalizations.of(context).emberAutomationPagesAtLeastOneEngine,
                            style: Ember.caption,
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------- auto-connect

/// The auto-connect triggers page (item 14): one master switch
/// (default off), the three triggers, and the trusted Wi-Fi
/// exclusion list. Android cannot start a VPN service from the
/// background at boot, so the boot trigger honestly means: the
/// app connects the next time it runs after a boot, when a boot
/// is still pending.
class AutoConnectPage extends StatefulWidget {
  const AutoConnectPage({super.key, required this.settings});
  final AppSettings settings;

  @override
  State<AutoConnectPage> createState() => _AutoConnectPageState();
}

class _AutoConnectPageState extends State<AutoConnectPage> {
  AppSettings get s => widget.settings;
  final _ssid = TextEditingController();

  @override
  void dispose() {
    _ssid.dispose();
    super.dispose();
  }

  void _addTrusted() {
    final v = _ssid.text.trim();
    if (v.isEmpty || s.trustedSsids.contains(v)) return;
    s.update(trustedSsids: [...s.trustedSsids, v]);
    _ssid.clear();
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    return _pageShell(
      AppLocalizations.of(context).emberLabelAutoConnect,
      ListView(
        padding: EdgeInsets.fromLTRB(16, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 16, 24),
        children: [
          // Build 2074 (audit items 7 + 26): the panel is
          // retitled "Triggers" — its first row already reads
          // "Auto-connect" (the master switch), and the page
          // itself is titled "Auto-connect". While the master
          // is off the three trigger rows are greyed and their
          // toggles disabled: they cannot fire, so they must
          // not look live — their stored values still show.
          MapSettingsPanel(
            title: AppLocalizations.of(context).emberLabelTriggers,
            children: [
              MapSettingRow(
                label: AppLocalizations.of(context).emberLabelAutoConnect,
                subtitle: AppLocalizations.of(context).emberAutomationPagesConnectByItselfWhen,
                trailing: MapToggle(
                  value: s.emberAutoConnect,
                  onChanged: (v) {
                    s.update(emberAutoConnect: v);
                    setState(() {});
                  },
                ),
              ),
              Opacity(
                opacity: s.emberAutoConnect ? 1 : 0.45,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    MapSettingRow(
                      label: AppLocalizations.of(context).emberAutomationPagesAfterAReboot,
                      subtitle: AppLocalizations.of(context).emberAutomationPagesConnectsWhenTheApp,
                      trailing: MapToggle(
                        value: s.autoConnectOnBoot,
                        onChanged: s.emberAutoConnect
                            ? (v) {
                                s.update(autoConnectOnBoot: v);
                                setState(() {});
                              }
                            : null,
                      ),
                    ),
                    MapSettingRow(
                      label: AppLocalizations.of(context).emberAutomationPagesOnUntrustedWiFi,
                      subtitle: AppLocalizations.of(context).emberAutomationPagesAWiFiNetwork,
                      trailing: MapToggle(
                        value: s.autoConnectOnUntrustedWifi,
                        onChanged: s.emberAutoConnect
                            ? (v) {
                                s.update(autoConnectOnUntrustedWifi: v);
                                setState(() {});
                              }
                            : null,
                      ),
                    ),
                    MapSettingRow(
                      label: AppLocalizations.of(context).emberAutomationPagesOnNetworkChange,
                      subtitle:
                          AppLocalizations.of(context).emberAutomationPagesWhenThePhoneMoves,
                      divider: false,
                      trailing: MapToggle(
                        value: s.autoConnectOnNetworkChange,
                        onChanged: s.emberAutoConnect
                            ? (v) {
                                s.update(autoConnectOnNetworkChange: v);
                                setState(() {});
                              }
                            : null,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          MapSettingsPanel(
            title: AppLocalizations.of(context).emberAutomationPagesTrustedWiFiNetworks,
            children: [
              for (var i = 0; i < s.trustedSsids.length; i++)
                MapSettingRow(
                  label: s.trustedSsids[i],
                  trailing: IconButton(
                    tooltip: AppLocalizations.of(context).remove,
                    icon: const Icon(Icons.close, size: 18),
                    color: MapUi.faint,
                    onPressed: () {
                      final next = [...s.trustedSsids]..removeAt(i);
                      s.update(trustedSsids: next);
                      setState(() {});
                    },
                  ),
                ),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _ssid,
                        style: Ember.body,
                        decoration: emberField(context, AppLocalizations.of(context).emberAutomationPagesWiFiNameSsid),
                        onSubmitted: (_) => _addTrusted(),
                      ),
                    ),
                    const SizedBox(width: 8),
                    EmberButton(label: AppLocalizations.of(context).emberServersAdd, onTap: _addTrusted),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------- probe

/// The filtering probe panel (item 6): runs the read-only checks
/// and lists plain verdicts.
class FilteringProbePage extends StatefulWidget {
  const FilteringProbePage({super.key});

  @override
  State<FilteringProbePage> createState() => _FilteringProbePageState();
}

class _FilteringProbePageState extends State<FilteringProbePage> {
  bool _running = false;
  List<ProbeCheck> _checks = const [];

  /// Build 2092 (item 43): a failed run says so — the panel
  /// used to just stay empty.
  String? _error;

  Future<void> _run() async {
    setState(() {
      _running = true;
      _checks = const [];
      _error = null;
    });
    // Build 2074 (audit item 9): try/finally — a throwing
    // probe used to wedge the button on "Running…" forever.
    try {
      final checks = await runFilteringProbe(
        l: AppLocalizations.of(context),
      );
      if (mounted) {
        setState(() => _checks = checks);
      }
    } catch (_) {
      // Build 2092 (item 43): the catch that pairs with the
      // finally — the failure becomes a line, not silence.
      if (mounted) {
        setState(() => _error = AppLocalizations.of(context).emberAutomationPagesTheChecksCouldNot);
      }
    } finally {
      if (mounted) {
        setState(() => _running = false);
      }
    }
  }

  String _verdictLabel(BuildContext context, String v) {
    final l = AppLocalizations.of(context);
    return switch (v) {
      'OK' => l.emberShellOk,
      'Present' => l.emberAutomationVerdictPresent,
      'Absent' => l.emberAutomationVerdictAbsent,
      'Blocked' => l.emberIranPages2147Blocked,
      'Different' => l.emberAutomationVerdictDifferent,
      'Inconclusive' => l.emberAutomationVerdictInconclusive,
      _ => v,
    };
  }

  Color _verdictColor(String v) => switch (v) {
    // Build 2074 (audit item 15): the palette green, not the
    // one-off 0xFF7BD88F.
    'OK' || 'Present' => Ember.green,
    'Blocked' || 'Different' => Ember.orange,
    _ => MapUi.faint,
  };

  @override
  Widget build(BuildContext context) {
    return _pageShell(
      AppLocalizations.of(context).emberSettingsFilteringProbe,
      ListView(
        padding: EdgeInsets.fromLTRB(16, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 16, 24),
        children: [
          MapGlass(
        blur: false,
            luminous: true,
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  AppLocalizations.of(context).emberAutomationPagesMeasuresHowThisNetwork,
                  style: Ember.caption,
                ),
                const SizedBox(height: 12),
                EmberButton(
                  label: _running
                      ? 'Running…'
                      : _error != null
                      ? AppLocalizations.of(context).emberAutomationPagesRetryChecks
                      : AppLocalizations.of(context).emberAutomationPagesRunChecks,
                  onTap: _running ? null : _run,
                ),
                if (_error != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    _error!,
                    style: Ember.caption.copyWith(color: Ember.red),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 14),
          if (_checks.isNotEmpty)
            MapSettingsPanel(
              title: AppLocalizations.of(context).emberSenpaiPageResults,
              children: [
                for (var i = 0; i < _checks.length; i++)
                  MapSettingRow(
                    label: _checks[i].name,
                    subtitle: _checks[i].detail,
                    divider: i < _checks.length - 1,
                    trailing: Text(
                      _verdictLabel(context, _checks[i].verdict),
                      style: TextStyle(
                        fontSize: Ember.fontSmall,
                        fontWeight: FontWeight.w700,
                        color: _verdictColor(_checks[i].verdict),
                      ),
                    ),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}
