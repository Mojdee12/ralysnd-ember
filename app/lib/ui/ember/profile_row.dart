// Build 2165: the shared single-line dense profile row
// (render3.py row_c) used by both the V2Ray servers page
// and the Subscriptions page's server list. Extracted from
// ember_servers.dart's _ProfileRow: the same status slot
// logic, the same ⋮ menu and handlers — only the anatomy
// changes (flag 24dp, name 14.5sp one line, protocol ·
// security · transport faint on the same line, ACTIVE tag
// for the running session's profile, selected = orange
// gradient wash + 2dp orange left bar). No star button and
// no Connect second line (build2165-progress.md decisions):
// connect = select → the shell connect pill; Disconnect
// stays in the ⋮ menu while this profile is live.

import 'dart:async';

import 'package:flutter/material.dart';

import '../../l10n/app_localizations.dart';
import '../../net/tcp_ping.dart';
import '../../xray/shared_link.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import 'ember_dialogs.dart';
import 'ember_format.dart';
import 'ember_theme.dart';
import 'map_widgets.dart';
import 'profile_country.dart';
import 'profile_editor.dart';
import 'qr_pages.dart';
import 'sandbox_test_sheet.dart';
import 'service_check_sheet.dart';

class DenseProfileRow extends StatelessWidget {
  const DenseProfileRow({
    super.key,
    required this.xray,
    required this.profile,
    this.multiSelect = false,
    this.checked = false,
    this.onToggleMulti,
    this.onEnterMulti,
  });

  final XrayController xray;
  final Profile profile;

  /// Multi-select hooks (build 2095 #13 semantics): null on
  /// surfaces without multi-select (the Subscriptions list) —
  /// tap then always selects and long-press does nothing.
  final bool multiSelect;
  final bool checked;
  final VoidCallback? onToggleMulti;
  final VoidCallback? onEnterMulti;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final selected = xray.selectedProfileId == profile.id;
    // Build 2095 (#12/#25): this row IS the live session's
    // config — its ⋮ menu offers the disconnect.
    final liveHere = selected && xray.state.running;
    // Build 2098 (M15): the ACTIVE tag belongs to the
    // RUNNING session's profile, not to the selection.
    final activeHere =
        xray.state.running && xray.sessionProfile?.id == profile.id;
    final testing = xray.isTesting(profile.id);
    final switching = xray.switchingProfileId == profile.id;

    // The row's status slot — the exact logic _ProfileRow
    // carried (spinner / delay numeral+ms in mapPingColor /
    // 'Sidecar busy' / 'Unknown' pills / 'Failed' / the
    // not-connectable block icon), at the dense row's scale.
    Widget? statusTrailing() {
      if (testing || switching) {
        return const SizedBox(
          width: 18,
          height: 18,
          child: CircularProgressIndicator(strokeWidth: 2, color: Ember.orange),
        );
      }
      if (profile.delayMs >= 0) {
        return Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            Text(
              latDigits(profile.delayMs),
              style: TextStyle(
                fontSize: Ember.fontTitle,
                fontWeight: FontWeight.w800,
                color: mapPingColor(profile.delayMs),
              ),
            ),
            const SizedBox(width: 3),
            Text('ms', style: Ember.caption),
          ],
        );
      }
      // Build 2101 (D3): a sidecar-busy test outcome is its
      // own state — the test never ran, so the row must not
      // claim the profile failed.
      if (profile.delayStage == 'sidecar-busy') {
        return  _DensePill(text: AppLocalizations.of(context).emberProfileRowSidecarBusy, color: Ember.orange);
      }
      // Build 2162 (item 9): no network transport when the
      // test was asked for — the test never ran, so the row
      // reads Unknown, not Failed.
      if (profile.delayStage == 'no-network') {
        return  _DensePill(text: AppLocalizations.of(context).emberProfileRowUnknown, color: MapUi.dim);
      }
      if (profile.delayFailed) {
        return  Text(
          AppLocalizations.of(context).emberServersFailed,
          style: TextStyle(fontSize: Ember.fontTitle, color: Ember.red),
        );
      }
      // Build 2075: the block icon means NO engine serves
      // the protocol.
      if (!profile.protocol.connectable) {
        return const Icon(Icons.block_rounded, size: 17, color: Ember.red);
      }
      return null;
    }

    final status = statusTrailing();

    // The ONE slim meta line (build 2165): present only when
    // the profile carries totals / TCP / speed data, an
    // insecure-proxy warning, or a warm caption — plain rows
    // stay at the render's 41dp density.
    final metaParts = <String>[];
    if (profileHasTotals(profile)) {
      metaParts.add(fmtProfileTotals(profile));
    } else if (profile.lastSpeedBps >= 0 ||
        profile.lastSpeedUpBps >= 0 ||
        profile.tcpPingMs >= 0 ||
        profile.tcpPingFailed) {
      metaParts.add(
        [
          if (profile.tcpPingMs >= 0)
            AppLocalizations.of(context).emberProfileRowTcpConnectMs((latDigits(profile.tcpPingMs)).toString())
          else if (profile.tcpPingFailed)
            AppLocalizations.of(context).emberProfileRowTcpConnectFailed,
          if (profile.lastSpeedBps >= 0 && profile.lastSpeedUpBps >= 0)
            AppLocalizations.of(context).emberProfileRowSpeedTestDownUp((fmtRate(profile.lastSpeedBps)).toString(), (fmtRate(profile.lastSpeedUpBps)).toString())
          else if (profile.lastSpeedBps >= 0)
            AppLocalizations.of(context).emberProfileRowLastSpeedTest((fmtRate(profile.lastSpeedBps)).toString()),
        ].join(' · '),
      );
    }
    // Build 2161 (warm latency test): the warm value (last
    // round, connection already open) — only when the gate
    // recorded one.
    if (profile.warmDelayMs >= 0) {
      metaParts.add(AppLocalizations.of(context).emberProfileRowWarmMs((latDigits(profile.warmDelayMs)).toString()));
    }
    final metaText = metaParts.join(' · ');
    final metaIsFailedTcpOnly =
        profile.tcpPingFailed &&
        profile.tcpPingMs < 0 &&
        profile.lastSpeedBps < 0 &&
        profile.lastSpeedUpBps < 0 &&
        !profileHasTotals(profile);
    final hasMeta = metaText.isNotEmpty || profile.isInsecureProxy;

    // Render row_c's faint same-line segment: protocol ·
    // security · transport.
    final segment = [
      profile.protocol.label,
      if (profile.security.isNotEmpty) profile.security.toUpperCase(),
      if (profile.network.isNotEmpty) profile.network.toUpperCase(),
    ].join(' · ');

    final mainLine = Row(
      children: [
        FlagCircle(code: profileDisplayCountryCode(profile) ?? '', size: 24),
        const SizedBox(width: 8),
        Expanded(
          child: Row(
            children: [
              Flexible(
                child: Text(
                  // Build 2045: the name the user sees.
                  profile.displayName,
                  style: const TextStyle(
                    fontSize: Ember.fontRowName,
                    color: MapUi.text,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (activeHere) ...[
                const SizedBox(width: 8),
                 Text(
                  AppLocalizations.of(context).emberProfileRowActive,
                  style: TextStyle(
                    fontSize: Ember.fontMicro,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 1.2,
                    color: Ember.orange,
                  ),
                ),
              ],
              const SizedBox(width: 8),
              Flexible(
                child: Text(
                  segment,
                  style: const TextStyle(
                    fontSize: Ember.fontRowMeta,
                    color: MapUi.faint,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(width: 8),
        if (multiSelect)
          Icon(
            checked
                ? Icons.check_circle_rounded
                : Icons.radio_button_unchecked_rounded,
            size: 22,
            color: checked ? Ember.orange : MapUi.faint,
          )
        else ...[
          ?status,
          PopupMenuButton<String>(
            padding: EdgeInsets.zero,
            // Build 2165 (fidelity gate): a custom child,
            // not the icon form, and no 48dp button box —
            // the icon form's internal IconButton and the
            // old row's SizedBox(48) both floored the
            // button at 48dp, which inflated the dense row
            // to 64dp against the approved render's 40dp
            // row. The child box is the row's own height
            // budget (24dp).
            child: const SizedBox(
              width: 36,
              height: 24,
              child: Icon(
                Icons.more_vert_rounded,
                color: Ember.faint,
                size: 20,
              ),
            ),
            color: Ember.card,
            onSelected: (v) =>
                unawaited(actOnProfile(context, xray, profile, v)),
            itemBuilder: (_) => [
              if (liveHere)
                 PopupMenuItem(
                  value: 'disconnect',
                  child: Text(AppLocalizations.of(context).emberProfileRowDisconnect, style: TextStyle(color: Ember.red)),
                ),
               PopupMenuItem(
                value: 'sandbox',
                child: Text(AppLocalizations.of(context).emberProfileRowSandboxTest),
              ),
               PopupMenuItem(
                value: 'services',
                child: Text(AppLocalizations.of(context).emberProfileRowCheckServices),
              ),
              PopupMenuItem(value: 'delay', child: Text(l.delayTest)),
               PopupMenuItem(value: 'tcpping', child: Text(AppLocalizations.of(context).emberProfileRowTcpPing)),
              PopupMenuItem(value: 'speed', child: Text(l.speedTest)),
              // Build 2095 (feature 14): quick rename
              // without opening the full editor.
               PopupMenuItem(value: 'rename', child: Text(AppLocalizations.of(context).emberProfileRowRenameu2026)),
              PopupMenuItem(value: 'edit', child: Text(l.editProfile)),
              PopupMenuItem(
                value: 'star',
                child: Text(
                  profile.starred
                      ? AppLocalizations.of(context).emberProfileRowRemoveFromFavorites
                      : AppLocalizations.of(context).emberProfileRowAddToFavorites,
                ),
              ),
              PopupMenuItem(value: 'duplicate', child: Text(l.duplicate)),
              PopupMenuItem(value: 'resetStats', child: Text(l.resetStats)),
              PopupMenuItem(value: 'qr', child: Text(l.shareQr)),
              PopupMenuItem(value: 'copy', child: Text(l.copyLink)),
               PopupMenuItem(
                value: 'protected',
                child: Text(AppLocalizations.of(context).emberProfileRowCopyProtectedLinku2026),
              ),
              PopupMenuItem(
                value: 'delete',
                child: Text(
                  l.deleteProfile,
                  style: const TextStyle(color: Ember.red),
                ),
              ),
            ],
          ),
        ],
      ],
    );

    final child = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        mainLine,
        if (hasMeta)
          Padding(
            padding: const EdgeInsets.only(left: 32, top: 2),
            child: Row(
              children: [
                // Build 2157 (feature pick 2): the "Not
                // secure" mark — a plain proxy whose traffic
                // anyone on the path can read (see
                // Profile.insecureProxyReason).
                if (profile.isInsecureProxy) ...[
                  Tooltip(
                    message:
                        AppLocalizations.of(context).emberProfileRowNotSecureThisIs((profile.insecureProxyReason).toString()),
                    child:  Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.lock_open_rounded,
                          size: 12,
                          color: Ember.red,
                        ),
                        SizedBox(width: 4),
                        Text(
                          AppLocalizations.of(context).emberProfileRowNotSecure,
                          style: TextStyle(
                            fontSize: Ember.fontMicro,
                            color: Ember.red,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (metaText.isNotEmpty) const SizedBox(width: 8),
                ],
                if (metaText.isNotEmpty)
                  Expanded(
                    child: Directionality(
                      textDirection: TextDirection.ltr,
                      child: Text(
                        metaText,
                        style: TextStyle(
                          fontSize: Ember.fontMicro,
                          color: metaIsFailedTcpOnly ? Ember.red : MapUi.dim,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
              ],
            ),
          ),
      ],
    );

    // Render row_c: the selected row wears the orange
    // gradient wash + a 2dp orange left bar; every row is
    // closed by its hairline.
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: multiSelect ? onToggleMulti : () => xray.select(profile),
        onLongPress: multiSelect ? null : onEnterMulti,
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: (selected || (multiSelect && checked))
                ? MapUi.selectedGradient
                : null,
            border: const Border(bottom: BorderSide(color: MapUi.line)),
          ),
          child: Stack(
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
                child: child,
              ),
              if (selected || (multiSelect && checked))
                Positioned(
                  left: 0,
                  top: 0,
                  bottom: 0,
                  child: Container(width: 2, color: Ember.orange),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The dense row's small status pill ('Sidecar busy' /
/// 'Unknown') — _ProfileRow's _PingPill form.
class _DensePill extends StatelessWidget {
  const _DensePill({required this.text, required this.color});
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Text(
    text,
    style: TextStyle(
      fontSize: Ember.fontSmall,
      fontWeight: FontWeight.w800,
      color: color,
    ),
  );
}

/// The dense row's ⋮ menu actions — _ProfileRow._act moved
/// verbatim (build 2165): same controller calls, same sheets,
/// same SnackBar texts.
Future<void> actOnProfile(
  BuildContext context,
  XrayController xray,
  Profile profile,
  String action,
) async {
  final l = AppLocalizations.of(context);
  switch (action) {
    case 'disconnect':
      // Build 2095 (V2Ray journey audit #12): disconnect
      // from the row's own menu.
      await xray.disconnect();
    case 'rename':
      // Build 2095 (feature 14): inline rename through
      // the editor's own name field (localName) — the
      // same dialog shape as the OpenVPN rename.
      if (context.mounted) {
        // Build 2103 (verification iteration 1, M1): seed
        // from the stored editable name, never displayName —
        // its render-time address fallback would be stored
        // as the label by an untouched save (renameProfile
        // writes any value ≠ the provider name to localName).
        final field = TextEditingController(
          text: profile.localName.isNotEmpty ? profile.localName : profile.name,
        );
        final name = await showEmberFormDialog<String>(
          context,
          title: AppLocalizations.of(context).emberProfileRowRenameConfig,
          content: TextField(
            controller: field,
            autofocus: true,
            style: Ember.body,
            decoration: emberField(context, AppLocalizations.of(context).emberProfileRowConfigName),
            onSubmitted: (v) => Navigator.of(context).pop(v),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child:  Text(AppLocalizations.of(context).emberShellCancel),
            ),
            TextButton(
              onPressed: () => Navigator.of(context).pop(field.text),
              child:  Text(AppLocalizations.of(context).emberProfileRowRename),
            ),
          ],
        );
        field.dispose();
        if (name != null) {
          await xray.renameProfile(profile, name);
        }
      }
    case 'sandbox':
      // Build 2061 (feature queue #1): the full sandbox test —
      // one isolated core proves delay + hold + exit, without
      // touching the live tunnel — shown as a verdict sheet.
      final r = await xray.sandboxTest(profile);
      if (context.mounted) {
        await showSandboxTestSheet(
          context,
          profile: profile,
          result: r,
          onConnect: () => connectFromTest(context, xray, profile),
        );
      }
    case 'services':
      // Build 2091: the service reachability check — one
      // isolated core asks the six key services for a real
      // HTTPS HEAD through this config, without touching the
      // live tunnel — shown as a verdict sheet.
      final sr = await xray.serviceCheck(profile);
      if (context.mounted) {
        await showServiceCheckSheet(
          context,
          profile: profile,
          result: sr,
          onConnect: () => connectFromTest(context, xray, profile),
        );
      }
    case 'delay':
      final ms = await xray.testDelay(profile);
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              ms >= 0
                  ? AppLocalizations.of(context).emberProfileRowText((l.delayTest).toString(), (latDigits(ms)).toString(), (l.msUnit).toString())
                  : l.testFailed,
            ),
          ),
        );
      }
    case 'tcpping':
      // Build 2075 (feature item 14): the raw TCP connect
      // time to the endpoint — reachability only, stored
      // on the profile and shown under its name.
      final ms = await probeProfileTcp(profile);
      profile.tcpPingMs = ms;
      profile.tcpPingFailed = ms < 0;
      await xray.save();
      xray.notifySettingsChanged();
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              ms >= 0
                  ? AppLocalizations.of(context).emberProfileRowTcpConnectMs2((latDigits(ms)).toString())
                  : AppLocalizations.of(context).emberProfileRowTcpConnectFailedThe,
            ),
          ),
        );
      }
    case 'speed':
      // Build 2149: the full node test — the message
      // reports all three measurements the run stamped
      // on the profile (delay · download · upload).
      final bps = await xray.testSpeed(profile);
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              bps >= 0
                  ? AppLocalizations.of(context).emberProfileRowDown((l.speedTest).toString(), (profile.delayMs >= 0 ? '${latDigits(profile.delayMs)} ms · ' : '').toString(), (fmtRate(bps)).toString(), (profile.lastSpeedUpBps >= 0 ? AppLocalizations.of(context).emberProfileRowUpRate((fmtRate(profile.lastSpeedUpBps)).toString()) : '').toString())
                  : l.testFailed,
            ),
          ),
        );
      }
    case 'edit':
      await openProfileEditor(context, xray, existing: profile);
    case 'star':
      await xray.toggleStarred(profile);
    case 'duplicate':
      await xray.duplicateProfile(profile);
    case 'resetStats':
      await xray.resetProfileStats(profile);
    case 'qr':
      await showProfileQr(context, profile);
    case 'copy':
      // Build 2095 (audit 5-4): secret copies self-clear.
      await copySensitive(profileLinkOf(profile));
      if (context.mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(l.linkCopied)));
      }
    case 'protected':
      await shareProtected(context, profile);
    case 'delete':
      // Build 2092 (UI audit item 6): deleting a profile
      // confirms first, naming it — the WireGuard profiles
      // and subscriptions in this app already did; this
      // menu fired on one tap.
      if (!context.mounted) return;
      final confirmed = await showEmberConfirm(
        context,
        title: AppLocalizations.of(context).emberProfileRowDeleteProfile,
        // Build 2098 (post-2097 audit L17): the
        // disconnect-first disclosure the multi-delete
        // confirmation already carries — a single delete
        // of the connected profile disconnects it too,
        // and the user should read that before confirming.
        message:
            AppLocalizations.of(context).emberProfileRowDeleteThisCannotBe((profile.displayName).toString()),
        confirmLabel: AppLocalizations.of(context).emberServersDelete,
      );
      if (confirmed) await xray.deleteProfile(profile);
  }
}

/// Connects this profile from a test sheet: select, then the
/// profile's own engine path — _ProfileRow._connectFromTest
/// moved verbatim (build 2165).
Future<void> connectFromTest(
  BuildContext context,
  XrayController xray,
  Profile profile,
) async {
  try {
    await connectProfileFromTest(xray, profile);
  } on StateError catch (e) {
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            // Build 2092 (item 19): only the known code
            // gets its sentence; any other StateError
            // message is raw internals (the wireguard_pages
            // pattern).
            e.message == 'wg-all-peers-failed'
                ? AppLocalizations.of(context).emberShellNoPeerOfThis
                : AppLocalizations.of(context).emberProfileRowTheTunnelDidNot,
          ),
        ),
      );
    }
  }
}

/// The protected share dialog (build 2030): a password and
/// an expiry, then the AES-256-GCM wrapped link goes to the
/// clipboard. Moved verbatim from ember_servers.dart
/// (build 2165).
Future<void> shareProtected(BuildContext context, Profile profile) async {
  final passwordController = TextEditingController();
  var hours = 24;
  final made = await showDialog<String>(
    context: context,
    builder: (dialogContext) => StatefulBuilder(
      builder: (dialogContext, setDialogState) => AlertDialog(
        title: Text(AppLocalizations.of(context).emberProfileRowProtectedLink, style: Ember.heading),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              AppLocalizations.of(context).emberProfileRowTheLinkIsEncrypted,
              style: Ember.dimStyle,
            ),
            const SizedBox(height: 12),
            TextField(
              controller: passwordController,
              obscureText: true,
              autofocus: true,
              style: Ember.body,
              decoration: emberField(context, AppLocalizations.of(context).password),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Text(AppLocalizations.of(context).emberProfileRowExpiresIn, style: Ember.dimStyle),
                const Spacer(),
                DropdownButton<int>(
                  value: hours,
                  dropdownColor: Ember.card,
                  underline: const SizedBox.shrink(),
                  style: Ember.body,
                  items:  [
                    DropdownMenuItem(value: 1, child: Text(AppLocalizations.of(context).emberProfileRow1Hour)),
                    DropdownMenuItem(value: 24, child: Text(AppLocalizations.of(context).emberProfileRow1Day)),
                    DropdownMenuItem(value: 168, child: Text(AppLocalizations.of(context).emberProfileRow1Week)),
                    DropdownMenuItem(value: 720, child: Text(AppLocalizations.of(context).emberProfileRow30Days)),
                  ],
                  onChanged: (v) {
                    if (v != null) setDialogState(() => hours = v);
                  },
                ),
              ],
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(),
            child:  Text(AppLocalizations.of(context).emberShellCancel),
          ),
          TextButton(
            onPressed: () {
              final pw = passwordController.text;
              if (pw.isEmpty) return;
              Navigator.of(dialogContext).pop(
                createProtectedShareLink(
                  profileLinkOf(profile),
                  pw,
                  ttl: Duration(hours: hours),
                ),
              );
            },
            child:  Text(AppLocalizations.of(context).emberProfileRowCopyLink),
          ),
        ],
      ),
    ),
  );
  // Build 2092 (item 61): the dialog is closed — its
  // controller is disposed here instead of leaking per open.
  passwordController.dispose();
  if (made == null) return;
  await copySensitive(made);
  if (context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(
       SnackBar(
        content: Text(AppLocalizations.of(context).emberProfileRowProtectedLinkCopiedIt),
      ),
    );
  }
}
