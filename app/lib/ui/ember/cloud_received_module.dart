/// Build 2177 (W-B): the "Received configs" module at the foot of
/// the Cloud page — every group of configs the panels handed over,
/// from every account, newest first.
///
/// Donor sources (verified firsthand):
/// - `scanner/ui/cloud/CloudReceivedModule.kt` (module shape: limit 8
///   + "Show all"/"Show less", panel monogram/tint, PanelBadge,
///   account colour dot, LTR date, node count, footer text; returns
///   early when groups.isEmpty)
/// - `scanner/ui/CloudScreens.kt:533-592` (panelMonogram, panelTint,
///   PanelBadge — the tint hex values and monogram letters below are
///   those donor data values, verbatim)
/// - `scanner/ui/cloud/CloudUsageModule.kt:59` (accountColor — the
///   six iOS category colours, in order)
///
/// Ember appearance only (black + ember orange, glass cards): the
/// layout, card and type are Ember's own; no donor UI is copied.
library;

import 'package:flutter/material.dart';

import '../../cloudflare/cloud_account.dart';
import '../../cloudflare/cloud_groups.dart';
import '../../l10n/app_localizations.dart';
import 'ember_theme.dart';

/// Donor `CloudReceivedModule` limit, verbatim.
const int receivedGroupsLimit = 8;

/// The rows the module shows: the first [receivedGroupsLimit] groups,
/// or all of them once the user asked for more. Groups arrive
/// newest-first from [CloudGroupStore].
List<CloudGroup> receivedGroupsShown(List<CloudGroup> groups, bool showAll) =>
    showAll ? groups : groups.take(receivedGroupsLimit).toList();

/// Donor `panelTint` (`CloudScreens.kt:559`), verbatim hex: the four
/// panels' fixed colours, so a badge and a header agree wherever
/// they appear. BPB (the `else` arm) is ember orange.
Color panelTint(String engine) {
  switch (engine) {
    case 'EDG':
      return const Color(0xFF30D158);
    case 'ZEU':
      return const Color(0xFFFFB340);
    case 'NHN':
      return const Color(0xFFBF5AF2);
    case 'MLM':
      return const Color(0xFFFF9F0A);
    case 'SPD':
      return const Color(0xFFFF375F);
    case 'NTR':
      return const Color(0xFF9B59F6);
    case 'GZG':
      return const Color(0xFF40C8E0);
    case 'NVA':
      return const Color(0xFF5E5CE6);
    default:
      return const Color(0xFFFF6B00);
  }
}

/// Donor `panelMonogram` (`CloudScreens.kt:533`), verbatim: one or
/// two letters for a panel's mark.
String panelMonogram(String engine) {
  switch (engine) {
    case 'EDG':
      return 'E';
    case 'ZEU':
      return 'Z';
    case 'NHN':
      return 'N';
    case 'MLM':
      return 'M';
    case 'SPD':
      return 'S';
    case 'NTR':
      return 'Nt';
    case 'GZG':
      return 'G';
    case 'NVA':
      return 'Nv';
    default:
      return 'B';
  }
}

/// Donor `accountColor` (`CloudUsageModule.kt:59`), verbatim: one
/// colour per account, in the order the accounts are listed.
Color accountColor(int index) {
  switch (index % 6) {
    case 0:
      return const Color(0xFF007AFF);
    case 1:
      return const Color(0xFF5AC8FA);
    case 2:
      return const Color(0xFF5856D6);
    case 3:
      return const Color(0xFFFF9500);
    case 4:
      return const Color(0xFFFF2D55);
    default:
      return const Color(0xFFAF52DE);
  }
}

/// The panel badge: the panel's title as a tinted chip (donor
/// `PanelBadge`, Ember type). `engine` is the panel code ('NTR',
/// 'SPD', 'BPB' …); the title comes from [panelTitles].
class PanelBadge extends StatelessWidget {
  const PanelBadge(this.engine, {super.key});

  final String engine;

  @override
  Widget build(BuildContext context) {
    final tint = panelTint(engine);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: tint.withValues(alpha: 0.16),
        borderRadius: BorderRadius.circular(5),
      ),
      child: Text(
        panelTitles[engine] ?? engine,
        style: TextStyle(
          color: tint,
          fontSize: Ember.fontRowMeta,
          fontWeight: FontWeight.bold,
          letterSpacing: 0.5,
        ),
      ),
    );
  }
}

class CloudReceivedModule extends StatefulWidget {
  const CloudReceivedModule({
    super.key,
    required this.accounts,
    required this.groups,
    required this.onOpenGroup,
  });

  /// All accounts, in list order — only used for the colour dot
  /// (shown when there is more than one account).
  final List<CloudAccount> accounts;

  /// Stored groups, newest first.
  final List<CloudGroup> groups;

  /// Opens the group page for [CloudGroup.id].
  final void Function(String groupId) onOpenGroup;

  @override
  State<CloudReceivedModule> createState() => _CloudReceivedModuleState();
}

class _CloudReceivedModuleState extends State<CloudReceivedModule> {
  bool _showAll = false;

  @override
  Widget build(BuildContext context) {
    // Donor: the module returns early when there is nothing to show.
    if (widget.groups.isEmpty) return const SizedBox.shrink();
    final l10n = AppLocalizations.of(context);
    final shown = receivedGroupsShown(widget.groups, _showAll);
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${l10n.cloudGroupReceivedConfigs} · ${widget.groups.length}',
            style: Ember.heading,
          ),
          const SizedBox(height: 8),
          Container(
            decoration: BoxDecoration(
              color: Ember.field,
              borderRadius: BorderRadius.circular(Ember.radiusControl),
              border: Border.all(color: MapUi.line),
            ),
            child: Column(
              children: [
                for (var i = 0; i < shown.length; i++) ...[
                  if (i > 0)
                    Container(height: 1, color: MapUi.line),
                  _groupRow(context, shown[i]),
                ],
                if (widget.groups.length > receivedGroupsLimit) ...[
                  Container(height: 1, color: MapUi.line),
                  InkWell(
                    onTap: () => setState(() => _showAll = !_showAll),
                    borderRadius: BorderRadius.circular(Ember.radiusControl),
                    child: Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 12,
                      ),
                      child: Text(
                        _showAll
                            ? l10n.cloudGroupShowLess
                            : l10n.cloudGroupShowAll(widget.groups.length),
                        style: const TextStyle(
                          color: Ember.orange,
                          fontSize: Ember.fontSmall,
                        ),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 8),
          Text(l10n.cloudGroupFooter, style: Ember.caption),
        ],
      ),
    );
  }

  Widget _groupRow(BuildContext context, CloudGroup group) {
    final engine = group.nodes.isNotEmpty
        ? group.nodes.first.engineType
        : 'BPB';
    final tint = panelTint(engine);
    final accountIndex = widget.accounts.indexWhere(
      (a) => a.id == group.accountId,
    );
    return InkWell(
      onTap: () => widget.onOpenGroup(group.id),
      borderRadius: BorderRadius.circular(Ember.radiusControl),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        child: Row(
          children: [
            Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(8),
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [tint, tint.withValues(alpha: 0.78)],
                ),
              ),
              alignment: Alignment.center,
              child: Text(
                panelMonogram(engine),
                style: const TextStyle(
                  color: Colors.white,
                  fontSize: Ember.fontRowMeta,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    group.title,
                    style: Ember.body,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  const SizedBox(height: 3),
                  Row(
                    children: [
                      PanelBadge(engine),
                      if (widget.accounts.length > 1 &&
                          accountIndex >= 0) ...[
                        const SizedBox(width: 6),
                        Container(
                          width: 7,
                          height: 7,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: accountColor(accountIndex),
                          ),
                        ),
                      ],
                      const SizedBox(width: 6),
                      // "2026-09-02 20:49" is Latin content; in an
                      // RTL line the clock would walk in front of
                      // the date, so the date is forced LTR.
                      Directionality(
                        textDirection: TextDirection.ltr,
                        child: Text(group.date, style: Ember.caption),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            Text('${group.nodes.length}', style: Ember.caption),
            const SizedBox(width: 6),
            const Icon(
              Icons.chevron_right_rounded,
              color: Ember.dim,
              size: 17,
            ),
          ],
        ),
      ),
    );
  }
}
