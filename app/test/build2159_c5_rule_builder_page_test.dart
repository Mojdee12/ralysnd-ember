// Build 2159 (B6) — the rule builder page renders the tree,
// shows the compiled preview, and reports the edited rule
// through onSave.
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/l10n/app_localizations.dart';
import 'package:firefox_vpn/ui/ember/rule_builder_page.dart';
import 'package:firefox_vpn/xray/rule_builder_model.dart';

// HARNESS UPDATED by build 2167 (WS4): RuleBuilderPage
// reads AppLocalizations now, so the widget harness below
// carries the same localization delegates and supported
// locales the production app wires in lib/ui/app.dart —
// without them AppLocalizations.of throws and the page
// renders empty.
const _l10nDelegates = [
  AppLocalizations.delegate,
  GlobalMaterialLocalizations.delegate,
  GlobalWidgetsLocalizations.delegate,
  GlobalCupertinoLocalizations.delegate,
];

void main() {
  testWidgets('Build 2159 (B6): page shows tree, preview and saves', (
    tester,
  ) async {
    BuilderRule? saved;
    final initial = BuilderRule(
      id: 'r1',
      name: 'sample',
      outboundTag: 'direct',
      root: ConditionGroup(
        conditions: [
          RuleCondition(
            kind: RuleConditionKind.domain,
            values: ['example.com'],
          ),
        ],
      ),
    );
    // A tall surface: the page is a lazy ListView and the
    // compiled preview sits at the bottom — with the default
    // 800x600 surface it is never built (coordinator fix at
    // integration; the page renders the JSON verbatim).
    tester.view.physicalSize = const Size(1080, 3600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: _l10nDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: RuleBuilderPage(
          initial: initial,
          onSave: (r) => saved = r,
        ),
      ),
    );
    await tester.pump();

    expect(find.text('Rule builder'), findsOneWidget);
    expect(find.text('Add condition'), findsOneWidget);
    expect(find.text('Add group'), findsOneWidget);
    // The live preview shows the compiled field rule.
    expect(find.textContaining('"domain"'), findsWidgets);
    expect(find.textContaining('example.com'), findsWidgets);

    await tester.tap(find.text('Save'));
    await tester.pump();
    expect(saved, isNotNull);
    expect(saved!.root.conditions.single.values, ['example.com']);
    // The caller's object was not mutated by the page.
    expect(initial.root.conditions.single.values, ['example.com']);
  });
}
