/// Build 2159 (B8): the Effective JSON page — one profile,
/// two views of its config: the ORIGINAL (the profile's
/// stored JSON, `Profile.toJson`) and the EFFECTIVE config
/// the builder generates for it, with the field-level
/// change list (path, from → to, reason) above the JSON.
///
/// NOT WIRED IN 2159: no route or menu entry opens this
/// page yet (see the C6 wiring spec). The feature defaults
/// OFF. Both inputs are supplied by the caller — the page
/// builds nothing and connects nothing: the caller obtains
/// the effective config with the pure `buildTunnelConfig`
/// (the same no-connect call the build 2149 diagnostics
/// already make in profile_editor.dart) and decodes it with
/// `decodeEffectiveConfig`.
library;

import 'package:flutter/material.dart';
import '../../l10n/app_localizations.dart';

import '../../xray/config_builder.dart' show prettyJson;
import '../../xray/effective_json.dart';
import '../../xray/xray_models.dart';
import 'ember_theme.dart';

/// Build 2159 (B8): which side of the comparison the JSON
/// pane shows.
enum EffectiveJsonView { effective, original }

class EffectiveJsonPage extends StatefulWidget {
  const EffectiveJsonPage({
    super.key,
    required this.profile,
    required this.effectiveConfig,
  });

  /// The profile whose stored JSON is the original side.
  final Profile profile;

  /// The decoded effective full config for [profile]
  /// (from `buildTunnelConfig` + `decodeEffectiveConfig`).
  final Map<String, dynamic> effectiveConfig;

  @override
  State<EffectiveJsonPage> createState() => _EffectiveJsonPageState();
}

class _EffectiveJsonPageState extends State<EffectiveJsonPage> {
  EffectiveJsonView _view = EffectiveJsonView.effective;

  late final List<EffectiveChange> _changes = diffEffectiveJson(
    widget.profile.toJson(),
    widget.effectiveConfig,
  );

  @override
  Widget build(BuildContext context) {
    final shown = _view == EffectiveJsonView.effective
        ? widget.effectiveConfig
        : widget.profile.toJson();
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberProfileEditorEffectiveJson, style: Ember.heading),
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
            Text(
              widget.profile.name.isEmpty
                  ? widget.profile.id
                  : widget.profile.name,
              style: Ember.body,
            ),
            const SizedBox(height: 4),
            Text(
              AppLocalizations.of(context).emberEffectiveJsonPageWhatTheCoreActually,
              style: Ember.caption,
            ),
            const SizedBox(height: 14),
            // Build 2159 (B8): the Effective/Original switch.
            Row(
              children: [
                for (final view in EffectiveJsonView.values) ...[
                  ChoiceChip(
                    label: Text(
                      view == EffectiveJsonView.effective
                          ? AppLocalizations.of(context).emberLabelEffective
                          : AppLocalizations.of(context).emberLabelOriginal,
                    ),
                    selected: _view == view,
                    onSelected: (_) => setState(() => _view = view),
                  ),
                  const SizedBox(width: 8),
                ],
              ],
            ),
            const SizedBox(height: 16),
            // Build 2159 (B8): the change list, above the JSON.
            Text(
              _changes.isEmpty
                  ? AppLocalizations.of(context).emberEffectiveJsonPageChangesNone
                  : AppLocalizations.of(context).emberEffectiveJsonPageChanges((_changes.length).toString()),
              style: Ember.heading,
            ),
            const SizedBox(height: 8),
            if (_changes.isEmpty)
              Text(
                AppLocalizations.of(context).emberEffectiveJsonPageTheEffectiveConfigMatches,
                style: Ember.caption,
              )
            else
              for (final change in _changes) _changeRow(change),
            const SizedBox(height: 16),
            Text(
              _view == EffectiveJsonView.effective
                  ? AppLocalizations.of(context).emberEffectiveJsonPageEffectiveConfig
                  : AppLocalizations.of(context).emberEffectiveJsonPageStoredProfileJson,
              style: Ember.heading,
            ),
            const SizedBox(height: 8),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Ember.surface,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Ember.line),
              ),
              child: SelectableText(
                prettyJson(shown),
                style: const TextStyle(
                  fontFamily: 'monospace',
                  fontSize: Ember.fontSmall,
                  color: MapUi.text,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _changeRow(EffectiveChange change) {
    final kindLabel = switch (change.kind) {
      EffectiveChangeKind.added => 'added',
      EffectiveChangeKind.removed => 'removed',
      EffectiveChangeKind.changed => 'changed',
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(
                kindLabel,
                style: Ember.caption.copyWith(color: Ember.orange),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  change.path,
                  style: const TextStyle(
                    fontFamily: 'monospace',
                    fontSize: Ember.fontSmall,
                    color: MapUi.text,
                  ),
                ),
              ),
            ],
          ),
          if (change.kind != EffectiveChangeKind.added)
            Text(
              AppLocalizations.of(context).emberEffectiveJsonPageFrom((summarizeChangeValue(change.from)).toString()),
              style: Ember.caption,
            ),
          if (change.kind != EffectiveChangeKind.removed)
            Text(
              AppLocalizations.of(context).emberEffectiveJsonPageTo((summarizeChangeValue(change.to)).toString()),
              style: Ember.caption,
            ),
          Text(AppLocalizations.of(context).emberEffectiveJsonPageReason((change.reason).toString()), style: Ember.caption),
        ],
      ),
    );
  }
}
