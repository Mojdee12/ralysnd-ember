/// Build 2159 (B6): the visual rule builder page.
///
/// Edits one [BuilderRule]'s condition tree (lib/xray/
/// rule_builder_model.dart) as a stack of condition cards in
/// the Ember design language (tokens from ember_theme.dart,
/// panels from map_widgets.dart): each group is a card with
/// its All/Any switch and NOT toggle, each condition a row
/// with a field picker and a values field, and groups nest
/// one level — exactly the model's shape. A live preview at
/// the bottom shows the compiled field rules (the existing
/// shape _routingRules emits) and every compiler issue, so
/// what the user sees is what the core would get.
///
/// The page is deliberately storage-free: it takes the
/// initial rule and reports the edited one through [onSave];
/// the coordinator owns persistence and the settings gate
/// (the whole feature ships DEFAULT OFF — see the wiring
/// spec in the build report).

import 'dart:convert';
import '../../l10n/app_localizations.dart';

import 'package:flutter/material.dart';

import '../../xray/rule_builder_model.dart';
import 'ember_theme.dart';
import 'map_widgets.dart';

class RuleBuilderPage extends StatefulWidget {
  const RuleBuilderPage({
    super.key,
    required this.initial,
    required this.onSave,
    this.warpOverlay = false,
  });

  /// The rule to edit (its root is the initial tree). The
  /// page edits a copy; the caller's object is never mutated.
  final BuilderRule initial;

  /// Called with the edited rule when the user taps Save.
  final ValueChanged<BuilderRule> onSave;

  /// Build 2162 (item 7): the controller's WARP chain
  /// overlay is on (settings.chainOverlay == 'warp'). Only
  /// then does the "Bypass WARP" target exist — the
  /// 'ember-exit' outbound it names is emitted only while
  /// the overlay is active, so offering it otherwise would
  /// sell a target the core config does not carry.
  final bool warpOverlay;

  @override
  State<RuleBuilderPage> createState() => _RuleBuilderPageState();
}

class _RuleBuilderPageState extends State<RuleBuilderPage> {
  late final BuilderRule _rule = widget.initial.copy();
  late final TextEditingController _name =
      TextEditingController(text: widget.initial.name);

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  void _changed() => setState(() {});

  @override
  Widget build(BuildContext context) {
    final compiled = compileBuilderRule(_rule);
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberRuleBuilderPageRuleBuilder, style: Ember.heading),
        actions: [
          TextButton(
            onPressed: () {
              _rule.name = _name.text.trim();
              widget.onSave(_rule.copy());
            },
            child: Text(
              AppLocalizations.of(context).emberRuleBuilderPageSave,
              style: TextStyle(
                color: Ember.orange,
                fontSize: Ember.fontBody,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
      body: EmberBackground(
        banded: true,
        child: ListView(
          padding: EdgeInsets.fromLTRB(
            16,
            MediaQuery.of(context).padding.top + kToolbarHeight + 6,
            16,
            24,
          ),
          children: [
            MapSettingsPanel(
              title: AppLocalizations.of(context).connRoute,
              children: [
                TextField(
                  controller: _name,
                  style: Ember.body,
                  decoration: emberField(context, AppLocalizations.of(context).emberRuleBuilderPageRuleName),
                  onChanged: (_) => _changed(),
                ),
                const SizedBox(height: 12),
                MapSettingRow(
                  label: AppLocalizations.of(context).statusEnabled,
                  trailing: MapToggle(
                    value: _rule.enabled,
                    onChanged: (v) {
                      _rule.enabled = v;
                      _changed();
                    },
                  ),
                ),
                MapSettingRow(
                  label: AppLocalizations.of(context).emberRuleBuilderPageSendMatchesTo,
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      // Build 2162 (item 7): the target list
                      // gains "Bypass WARP" (outboundTag
                      // 'ember-exit') only under the WARP
                      // chain overlay — see
                      // builderRuleOutboundTargets.
                      for (final (tag, label) in builderRuleOutboundTargets(
                        warpOverlay: widget.warpOverlay,
                      ))
                        Padding(
                          padding: const EdgeInsets.only(left: 6),
                          child: EmberChip(
                            label: label,
                            compact: true,
                            selected: _rule.outboundTag == tag,
                            onTap: () {
                              _rule.outboundTag = tag;
                              _changed();
                            },
                          ),
                        ),
                    ],
                  ),
                ),
                // Fix round (N-2): a stored Bypass WARP rule
                // whose overlay is now off is dropped at
                // emission (the safe behaviour) — but without
                // this hint the page showed it with no target
                // chip selected and nothing said it was inert.
                if (_rule.outboundTag == bypassWarpOutboundTag &&
                    !widget.warpOverlay)
                   Padding(
                    padding: EdgeInsets.only(bottom: 11),
                    child: Text(
                      AppLocalizations.of(context).emberRuleBuilderPageThisRuleTargetsBypass,
                      style: TextStyle(
                        fontSize: Ember.fontSmall,
                        color: Ember.warn,
                      ),
                    ),
                  ),
                // Build 2159 (B9): the per-rule HTTPS/SVCB
                // flag is DISABLED-WITH-REASON: the Xray core
                // cannot filter HTTPS/SVCB queries per rule,
                // so the page renders the toggle off and
                // disabled and states why. The model flag
                // stays in the data (stored rules keep it);
                // this page offers no path to set it.
                MapSettingRow(
                  label: AppLocalizations.of(context).emberRuleBuilderPageBlockHttpsSvcbLookups,
                  subtitle: AppLocalizations.of(context).emberRuleBuilderPageNotSupportedByThe,
                  divider: false,
                  trailing: const MapToggle(value: false, onChanged: null),
                ),
              ],
            ),
            const SizedBox(height: 14),
            MapSettingsPanel(
              title: AppLocalizations.of(context).emberLabelConditions,
              children: [
                _GroupEditor(
                  group: _rule.root,
                  depth: 0,
                  onChanged: _changed,
                ),
              ],
            ),
            const SizedBox(height: 14),
            MapSettingsPanel(
              title: AppLocalizations.of(context).emberRuleBuilderPageCompiledRules,
              children: [
                if (compiled.rules.isEmpty && compiled.issues.isEmpty)
                  Text(
                    AppLocalizations.of(context).emberRuleBuilderPageNoConditionsYetThis,
                    style: Ember.dimStyle,
                  ),
                for (final rule in compiled.rules)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(
                      const JsonEncoder.withIndent('  ').convert(rule),
                      style: const TextStyle(
                        fontFamily: 'monospace',
                        fontSize: Ember.fontMicro,
                        height: 1.45,
                        color: Ember.dim,
                      ),
                    ),
                  ),
                for (final issue in compiled.issues)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Text(
                      issue,
                      style: TextStyle(
                        fontSize: Ember.fontSmall,
                        color: Ember.warn,
                        height: 1.35,
                      ),
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// Build 2159 (B6): one group's editor card — its logic
/// switch, NOT toggle, condition rows and (at depth 0) its
/// child groups. Mutations go straight into the model
/// objects and bubble up through [onChanged].
class _GroupEditor extends StatelessWidget {
  const _GroupEditor({
    required this.group,
    required this.depth,
    required this.onChanged,
  });

  final ConditionGroup group;
  final int depth;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Ember.card,
        borderRadius: BorderRadius.circular(Ember.radiusControl),
        border: Border.all(color: Ember.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              EmberChip(
                label: AppLocalizations.of(context).emberRuleBuilderPageAllAnd,
                compact: true,
                selected: group.logic == GroupLogic.all,
                onTap: () {
                  group.logic = GroupLogic.all;
                  onChanged();
                },
              ),
              const SizedBox(width: 6),
              EmberChip(
                label: AppLocalizations.of(context).emberRuleBuilderPageAnyOr,
                compact: true,
                selected: group.logic == GroupLogic.any,
                onTap: () {
                  group.logic = GroupLogic.any;
                  onChanged();
                },
              ),
              const Spacer(),
              Text(AppLocalizations.of(context).emberRuleBuilderPageNot, style: Ember.caption),
              const SizedBox(width: 6),
              MapToggle(
                value: group.negated,
                onChanged: (v) {
                  group.negated = v;
                  onChanged();
                },
              ),
            ],
          ),
          const SizedBox(height: 10),
          for (final condition in group.conditions)
            _ConditionRow(
              key: ObjectKey(condition),
              condition: condition,
              onChanged: onChanged,
              onRemove: () {
                group.conditions.remove(condition);
                onChanged();
              },
            ),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton.icon(
              onPressed: () {
                group.conditions.add(
                  RuleCondition(kind: RuleConditionKind.domain),
                );
                onChanged();
              },
              icon: const Icon(Icons.add_rounded, size: 17, color: Ember.orange),
              label: Text(
                AppLocalizations.of(context).emberRuleBuilderPageAddCondition,
                style: TextStyle(color: Ember.orange, fontSize: Ember.fontSmall),
              ),
            ),
          ),
          if (depth == 0) ...[
            for (final child in group.groups)
              _GroupEditor(group: child, depth: 1, onChanged: onChanged),
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                onPressed: () {
                  group.groups.add(ConditionGroup());
                  onChanged();
                },
                icon: const Icon(
                  Icons.account_tree_outlined,
                  size: 17,
                  color: Ember.orange,
                ),
                label: Text(
                  AppLocalizations.of(context).emberRuleBuilderPageAddGroup,
                  style: TextStyle(
                    color: Ember.orange,
                    fontSize: Ember.fontSmall,
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Build 2159 (B6): one condition row — a field picker, the
/// comma-separated values field, and a remove button. Port
/// takes one spec ('443', '80,443', '1000-2000'); the hint
/// under the picker says so per kind.
class _ConditionRow extends StatelessWidget {
  const _ConditionRow({
    super.key,
    required this.condition,
    required this.onChanged,
    required this.onRemove,
  });

  final RuleCondition condition;
  final VoidCallback onChanged;
  final VoidCallback onRemove;

  String get _hint => switch (condition.kind) {
    RuleConditionKind.domain => 'example.com, geosite:ir',
    RuleConditionKind.ip => '203.0.113.0/24, geoip:private',
    RuleConditionKind.port => '443 or 1000-2000',
    RuleConditionKind.network => 'tcp, udp',
    RuleConditionKind.protocol => 'http, tls, bittorrent',
    RuleConditionKind.inboundTag => 'socks, http',
  };

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          DropdownButton<RuleConditionKind>(
            value: condition.kind,
            dropdownColor: Ember.cardSoft,
            underline: const SizedBox.shrink(),
            style: TextStyle(color: Ember.text, fontSize: Ember.fontSmall),
            items: [
              for (final kind in RuleConditionKind.values)
                DropdownMenuItem(value: kind, child: Text(kind.label)),
            ],
            onChanged: (kind) {
              if (kind == null) return;
              condition.kind = kind;
              onChanged();
            },
          ),
          const SizedBox(width: 10),
          Expanded(
            child: TextFormField(
              initialValue: condition.values.join(', '),
              style: Ember.body,
              decoration: emberField(context, _hint),
              onChanged: (text) {
                condition.values = [
                  for (final v in text.split(','))
                    if (v.trim().isNotEmpty) v.trim(),
                ];
                onChanged();
              },
            ),
          ),
          IconButton(
            tooltip: AppLocalizations.of(context).emberRuleBuilderPageRemoveCondition,
            onPressed: onRemove,
            icon: const Icon(
              Icons.delete_outline_rounded,
              color: Ember.dim,
              size: 20,
            ),
          ),
        ],
      ),
    );
  }
}
