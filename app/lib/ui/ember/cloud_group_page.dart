/// Build 2177 (W-B): the group page — one fetched batch of configs,
/// opened from the Received-configs module.
///
/// Donor sources (verified firsthand):
/// - `scanner/ui/CloudScreens.kt:298-433` (`CloudGroupScreen`:
///   header card, combine action first, send-to-V2Ray with a pending
///   count, node list capped at 12 + "and N more", delete with
///   two-tap confirm, footer saying a delete never removes
///   already-sent nodes)
/// - `scanner/ui/CloudTab.kt:135-170` (the wiring: send dedupes by
///   URI against existing nodes and copies with a fresh UUID +
///   group title; delete removes the group only)
///
/// Ember appearance only (black + ember orange, glass cards); no
/// donor UI is copied.
///
/// Dedupe rule — parity note: the donor compares by EXACT URI
/// string against the URIs already sent. A [Profile] does not store
/// its raw URI, so Ember compares a reconstructed key,
/// (protocol, address, port, uuidOrPassword), parsed back out of
/// each group node's URI with [parseLinks]. The parity gap: two
/// URIs that differ only in transport/query/fragment (different
/// `security`, `path`, `sni`, or `#name`) share one key here and
/// dedupe as one, where the donor would treat them as distinct.
/// The gap is recorded in the W-B log; a sent-URI record (exact
/// strings, sealed) would close it but is new stored state, so it
/// is the coordinator's call, not this worker's.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../cloudflare/cloud_groups.dart';
import '../../l10n/app_localizations.dart';
import '../../xray/link_parser.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import 'cloud_received_module.dart';
import 'ember_theme.dart';

/// The dedupe key for a stored profile: the fields that identify
/// the endpoint + credential. See the file doc for the parity gap
/// against the donor's exact-URI comparison.
String profileDedupeKey(Profile p) =>
    '${p.protocol.name}\u0000${p.address}\u0000${p.port}\u0000${p.uuidOrPassword}';

/// The dedupe key for a group node, parsed back out of its URI.
/// '' when the URI does not parse into a profile (unreadable node).
String groupNodeDedupeKey(CloudGroupNode node) {
  final parsed = parseLinks(node.uri);
  if (parsed.isEmpty) return '';
  return profileDedupeKey(parsed.first);
}

/// How many of [group]'s nodes are not yet on the connection page.
/// Unreadable nodes count as pending: they can never be sent, and
/// tapping send is what surfaces that ("N could not be read").
int pendingCloudGroupNodeCount(
  CloudGroup group,
  List<Profile> existingProfiles,
) {
  final existing = existingProfiles.map(profileDedupeKey).toSet();
  var pending = 0;
  for (final node in group.nodes) {
    final key = groupNodeDedupeKey(node);
    if (key.isEmpty || !existing.contains(key)) pending++;
  }
  return pending;
}

/// Sends [group]'s nodes to V2Ray through [XrayController.importLinks]
/// (the same intake a paste uses), skipping nodes already present.
/// Returns the counts; after a send the pending count is 0 unless
/// some nodes were unreadable (those stay pending and are reported).
/// Only counts are ever returned or logged — never URIs.
({int sent, int alreadyThere, int unreadable}) sendCloudGroupToV2Ray(
  XrayController xray,
  CloudGroup group,
) {
  final existing = xray.profiles.map(profileDedupeKey).toSet();
  var sent = 0;
  var already = 0;
  var unreadable = 0;
  for (final node in group.nodes) {
    final key = groupNodeDedupeKey(node);
    if (key.isEmpty) {
      unreadable++;
      continue;
    }
    if (existing.contains(key)) {
      already++;
      continue;
    }
    final added = xray.importLinks(node.uri);
    if (added > 0) {
      sent++;
      existing.add(key);
    } else {
      unreadable++;
    }
  }
  return (sent: sent, alreadyThere: already, unreadable: unreadable);
}

/// All of a group's URIs, newline-separated, for "Copy all".
String copyAllCloudGroupText(CloudGroup group) =>
    group.nodes.map((n) => n.uri).join('\n');

/// The donor caps the node list at 12 rows, with a footer for the rest.
const int cloudGroupNodeListLimit = 12;

class CloudGroupPage extends StatefulWidget {
  CloudGroupPage({
    super.key,
    required this.group,
    this.xray,
    this.onCombine,
    this.onDeleted,
    CloudGroupStore? store,
  }) : store = store ?? CloudGroupStore();

  final CloudGroup group;

  /// The V2Ray controller. Null hides the whole "Send to V2Ray"
  /// section — never a dead button.
  final XrayController? xray;

  /// The combine flow (owned by W-C; the coordinator wires it).
  /// Null hides the combine section — never a dead button.
  final VoidCallback? onCombine;

  /// Called after the group is deleted, so the parent refreshes
  /// its list. The page pops itself.
  final VoidCallback? onDeleted;

  final CloudGroupStore store;

  @override
  State<CloudGroupPage> createState() => _CloudGroupPageState();
}

class _CloudGroupPageState extends State<CloudGroupPage> {
  bool _confirmDelete = false;
  String? _sendResult;

  CloudGroup get _group => widget.group;

  int get _pending {
    final xray = widget.xray;
    if (xray == null) return 0;
    return pendingCloudGroupNodeCount(_group, xray.profiles);
  }

  Future<void> _sendToV2Ray() async {
    final xray = widget.xray;
    if (xray == null) return;
    final result = sendCloudGroupToV2Ray(xray, _group);
    if (!mounted) return;
    final l10n = AppLocalizations.of(context);
    setState(() {
      _sendResult = result.unreadable > 0
          ? l10n.cloudGroupSentResultBad(
              result.sent,
              result.alreadyThere,
              result.unreadable,
            )
          : l10n.cloudGroupSentResult(result.sent, result.alreadyThere);
    });
  }

  Future<void> _copyText(String text) async {
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(AppLocalizations.of(context).cloudGroupCopied)),
    );
  }

  Future<void> _delete() async {
    if (!_confirmDelete) {
      setState(() => _confirmDelete = true);
      return;
    }
    await widget.store.removeGroup(_group.id);
    widget.onDeleted?.call();
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final engine = _group.nodes.isNotEmpty
        ? _group.nodes.first.engineType
        : 'BPB';
    final pending = _pending;
    final shownNodes = _group.nodes.take(cloudGroupNodeListLimit).toList();
    final remaining = _group.nodes.length - shownNodes.length;
    return Scaffold(
      appBar: AppBar(
        title: Text(_group.title, style: Ember.heading),
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
      ),
      body: EmberBackground(
        child: ListView(
          padding: EdgeInsets.fromLTRB(
            18,
            MediaQuery.of(context).padding.top + kToolbarHeight + 6,
            18,
            24,
          ),
          children: [
            // Header card: count, panel, date.
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Ember.field,
                borderRadius: BorderRadius.circular(Ember.radiusControl),
                border: Border.all(color: MapUi.line),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    l10n.cloudGroupConfigs,
                    style: Ember.microLabel,
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${_group.nodes.length}',
                    style: const TextStyle(
                      color: Ember.text,
                      fontSize: Ember.fontDisplay,
                      fontWeight: FontWeight.w800,
                      fontFeatures: [FontFeature.tabularFigures()],
                    ),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      PanelBadge(engine),
                      const SizedBox(width: 6),
                      // Latin date: forced LTR, as in the module.
                      Directionality(
                        textDirection: TextDirection.ltr,
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 7,
                            vertical: 3,
                          ),
                          decoration: BoxDecoration(
                            color: Ember.dim.withValues(alpha: 0.14),
                            borderRadius: BorderRadius.circular(5),
                          ),
                          child: Text(
                            _group.date,
                            style: const TextStyle(
                              color: Ember.dim,
                              fontSize: Ember.fontMicro,
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 18),
            // The combine action, first and on its own — only when
            // the coordinator has wired it (W-C owns the flow).
            if (widget.onCombine != null) ...[
              _section(l10n.cloudGroupSpeedBoost, [
                _actionRow(
                  context,
                  title: l10n.cloudGroupCombine,
                  subtitle: l10n.cloudGroupCombineSubtitle,
                  icon: Icons.speed_rounded,
                  iconColor: Ember.green,
                  onTap: widget.onCombine,
                ),
              ]),
              Text(l10n.cloudGroupCombineFooter, style: Ember.caption),
              const SizedBox(height: 18),
            ],
            // Send to V2Ray — only with a controller.
            if (widget.xray != null) ...[
              _section(l10n.cloudGroupConnectionPage, [
                if (pending > 0)
                  _actionRow(
                    context,
                    title: l10n.cloudGroupMoveToV2Ray(pending),
                    icon: Icons.download_rounded,
                    iconColor: Ember.orange,
                    onTap: _sendToV2Ray,
                  )
                else
                  _actionRow(
                    context,
                    title: l10n.cloudGroupAllOnConnectionPage,
                    icon: Icons.check_circle_rounded,
                    iconColor: Ember.green,
                    onTap: null,
                  ),
              ]),
              if (_sendResult != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 18),
                  child: Text(_sendResult!, style: Ember.caption),
                )
              else
                const SizedBox(height: 18),
            ],
            // Node list.
            _section(l10n.cloudGroupConfigs, [
              _actionRow(
                context,
                title: l10n.cloudGroupCopyAll,
                icon: Icons.copy_rounded,
                iconColor: Ember.orange,
                onTap: () => _copyText(copyAllCloudGroupText(_group)),
              ),
              for (var i = 0; i < shownNodes.length; i++) ...[
                Container(height: 1, color: MapUi.line),
                _nodeRow(context, shownNodes[i]),
              ],
            ]),
            if (remaining > 0)
              Padding(
                padding: const EdgeInsets.only(bottom: 18),
                child: Text(
                  l10n.cloudGroupAndMore(remaining),
                  style: Ember.caption,
                ),
              )
            else
              const SizedBox(height: 18),
            // Delete — two taps; removes the group only, never
            // profiles already sent to V2Ray.
            _section(l10n.cloudGroupManage, [
              _actionRow(
                context,
                title: _confirmDelete
                    ? l10n.cloudGroupDeleteConfirm
                    : l10n.cloudGroupDelete,
                icon: Icons.delete_outline_rounded,
                iconColor: Ember.red,
                onTap: _delete,
              ),
            ]),
            if (_confirmDelete)
              Text(l10n.cloudGroupDeleteFooter, style: Ember.caption),
            const SizedBox(height: 28),
          ],
        ),
      ),
    );
  }

  Widget _nodeRow(BuildContext context, CloudGroupNode node) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Row(
        children: [
          const Icon(Icons.layers_rounded, color: Ember.dim, size: 18),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              node.name,
              style: Ember.body,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            decoration: BoxDecoration(
              color: Ember.dim.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(5),
            ),
            child: Text(
              node.type.toUpperCase(),
              style: const TextStyle(
                color: Ember.dim,
                fontSize: Ember.fontRowMeta,
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
          const SizedBox(width: 8),
          IconButton(
            icon: const Icon(
              Icons.copy_rounded,
              color: Ember.dim,
              size: 18,
            ),
            tooltip: AppLocalizations.of(context).cloudGroupCopyAll,
            onPressed: () => _copyText(node.uri),
          ),
        ],
      ),
    );
  }

  Widget _actionRow(
    BuildContext context, {
    required String title,
    String? subtitle,
    required IconData icon,
    required Color iconColor,
    required VoidCallback? onTap,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(Ember.radiusControl),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            color: Ember.field,
            borderRadius: BorderRadius.circular(Ember.radiusControl),
            border: Border.all(color: MapUi.line),
          ),
          child: Row(
            children: [
              Icon(icon, color: iconColor, size: 20),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: Ember.body),
                    if (subtitle != null)
                      Text(subtitle, style: Ember.caption),
                  ],
                ),
              ),
              if (onTap != null)
                const Icon(
                  Icons.chevron_right_rounded,
                  color: Ember.dim,
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _section(String title, List<Widget> children) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: Ember.heading),
          const SizedBox(height: 8),
          ...children,
        ],
      ),
    );
  }
}
