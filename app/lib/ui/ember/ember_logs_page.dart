/// Logs hub (build 2098, Item B): one Settings entry that
/// reaches every engine's log view.
///
/// Before this build the log pages existed but were linked
/// only from inside each engine's own Settings section —
/// the WireGuard section had no link at all, so an owner
/// hitting a WireGuard crash found "no log in Settings"
/// (his words) exactly when he needed one. This page is a
/// plain index over the EXISTING log views; it adds no new
/// log storage. WARP/MASQUE have no log view of their own
/// (the Aether controller keeps no readable log), so they
/// get no row — a row that opens nothing is worse than no
/// row.
import 'package:flutter/material.dart';
import '../../l10n/app_localizations.dart';

import '../../core/core_controller.dart';
import '../../lantern/lantern_controller.dart';
import '../../openvpn/openvpn_controller.dart';
import '../../psiphon/psiphon_controller.dart';
import '../../xray/xray_controller.dart';
import '../logs_page.dart';
import 'diagnostics_qr_dialog.dart';
import 'ember_theme.dart';
import 'lantern_pages.dart';
import 'map_widgets.dart';
import 'openvpn_pages.dart';
import 'psiphon_pages.dart';
import 'xray_logs_page.dart';

class EmberLogsPage extends StatelessWidget {
  const EmberLogsPage({
    super.key,
    required this.core,
    required this.xray,
    required this.psiphon,
    required this.lantern,
    required this.openvpn,
  });

  final CoreController core;
  final XrayController xray;
  final PsiphonController psiphon;
  final LanternController lantern;
  final OpenVpnController openvpn;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberLogsPageLogs, style: Ember.heading),
      ),
      body: EmberBackground(
        child: ListView(
          padding: EdgeInsets.fromLTRB(16, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 16, 24),
          children: [
            MapSettingsPanel(
              title: AppLocalizations.of(context).emberSettingsEngineLogs,
              children: [
                MapSettingRow(
                  label: AppLocalizations.of(context).emberLogsPageV2rayWireguard,
                  subtitle:
                      AppLocalizations.of(context).emberLogsPageCoreLogTunnelLog,
                  trailing: const Icon(
                    Icons.chevron_right_rounded,
                    color: Ember.dim,
                    size: 20,
                  ),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => XrayLogsPage(xray: xray),
                    ),
                  ),
                ),
                MapSettingRow(
                  label: AppLocalizations.of(context).emberOpenvpnPagesOpenvpn,
                  subtitle: AppLocalizations.of(context).emberLogsPageSessionLogAndConnection,
                  trailing: const Icon(
                    Icons.chevron_right_rounded,
                    color: Ember.dim,
                    size: 20,
                  ),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => OpenVpnLogsPage(openvpn: openvpn),
                    ),
                  ),
                ),
                MapSettingRow(
                  label: AppLocalizations.of(context).emberLanternPagesLantern,
                  subtitle: AppLocalizations.of(context).emberOpenvpnPagesEngineLog,
                  trailing: const Icon(
                    Icons.chevron_right_rounded,
                    color: Ember.dim,
                    size: 20,
                  ),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => LanternLogsPage(lantern: lantern),
                    ),
                  ),
                ),
                MapSettingRow(
                  label: AppLocalizations.of(context).emberPsiphonPagesPsiphon,
                  subtitle: AppLocalizations.of(context).emberOpenvpnPagesEngineLog,
                  trailing: const Icon(
                    Icons.chevron_right_rounded,
                    color: Ember.dim,
                    size: 20,
                  ),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => PsiphonLogsPage(psiphon: psiphon),
                    ),
                  ),
                ),
                MapSettingRow(
                  label: 'Mozilla',
                  subtitle: AppLocalizations.of(context).emberLogsPageCoreLog,
                  divider: false,
                  trailing: const Icon(
                    Icons.chevron_right_rounded,
                    color: Ember.dim,
                    size: 20,
                  ),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) =>
                          LogsPage(core: core, emberChrome: true),
                    ),
                  ),
                ),
              ],
            ),
            // Build 2162 (item 10): diagnostics pull by QR —
            // rendered ONLY while its gate is on; off, the row
            // (and the server code behind it) is unreachable.
            if (xray.settings.diagnosticsQrPull) ...[
              const SizedBox(height: 12),
              MapSettingsPanel(
                title: AppLocalizations.of(context).emberLogsPageDiagnosticsPull,
                children: [
                  MapSettingRow(
                    label: AppLocalizations.of(context).emberLogsPagePullDiagnosticsByQr,
                    subtitle:
                        AppLocalizations.of(context).emberLogsPageServeTheProblemReport,
                    divider: false,
                    trailing: const Icon(
                      Icons.qr_code_rounded,
                      color: Ember.dim,
                      size: 20,
                    ),
                    onTap: () => showDiagnosticsQrPullDialog(context, xray),
                  ),
                ],
              ),
            ],
            const SizedBox(height: 12),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: Text(
                AppLocalizations.of(context).emberLogsPageIfTheAppOr,
                style: Ember.caption,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
