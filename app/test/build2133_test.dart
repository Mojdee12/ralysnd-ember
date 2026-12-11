// Build 2133 — the V2Ray full tab with per-subscription
// ping (owner order 2026-11-22, design sample v5).
//
// V2Ray used to be a panel inside the shell's Servers
// tab, under the map and the engine rail, with a Test
// All button that delay-tested every visible config.
// The owner ordered a dedicated full-screen V2Ray page
// where each subscription card pings ONLY itself:
//
// - V2RayPage is its own Scaffold route; the shell's two
//   V2Ray entry points (Locations pill, V2Ray home card)
//   push it when mode == 1.
// - The tab's groups are cards: one per subscription
//   (name, count, updated-ago, traffic/days-left only
//   when the stored metadata carries them), the Manual
//   configs card last; Favorites and smart groups stay
//   flat sections; the By-country view is untouched.
// - A card's Ping runs the existing delay funnel over
//   ONLY that group's shown profiles and, on completion,
//   persists a Best/Last-ping summary (Subscription
//   fields; settings fields for the loose group).
// - There is no Test All button anywhere on the tab.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String read(String rel) => File(rel).readAsStringSync();

void main() {
  final servers = read('lib/ui/ember/ember_servers.dart');
  final shell = read('lib/ui/ember/ember_shell.dart');
  final models = read('lib/xray/xray_models.dart');
  final en = read('lib/l10n/app_en.arb');
  final fa = read('lib/l10n/app_fa.arb');
  final pubspec = read('pubspec.yaml');

  group('the full-screen page', () {
    test('V2RayPage is its own Scaffold over the map backdrop', () {
      final at = servers.indexOf('class V2RayPage extends StatelessWidget');
      expect(at, greaterThanOrEqualTo(0));
      final body = servers.substring(at, at + 1600);
      expect(body, contains('Scaffold('));
      // PIN UPDATED by the build 2145 fix round (A3): the
      // page's backdrop is the banded treatment — map as a
      // top band, body rows on plain near-black.
      expect(body, contains('MapBackdropVisual(banded: true)'));
      // PIN UPDATED by the fidelity rollout batch 3
      // (pro6-v2ray): the page drops its MapListFrost — the
      // sample's header band is a readable dotted globe with
      // its filament arc, the frost blurred it back into the
      // old glass language (and a live BackdropFilter in a
      // scroll view is the V-23 jank class). The banded scrim
      // carries legibility; the Servers TAB keeps its frost.
      expect(body.contains('MapListFrost('), isFalse);
      expect(body, contains('pageLead: true'));
      // Its close button pops the route.
      expect(body, contains('Navigator.of(context).maybePop()'));
    });

    test('the shell pushes the page for V2Ray from _openServersTab', () {
      final at = shell.indexOf('void _openServersTab()');
      expect(at, greaterThanOrEqualTo(0));
      final body = shell.substring(at, at + 700);
      expect(body, contains('if (mode == 1)'));
      expect(body, contains('MaterialPageRoute('));
      expect(body, contains('V2RayPage('));
      // Other engines keep the Servers tab.
      expect(body, contains('setState(() => _tab = 1);'));
    });

    test('both V2Ray entry points route through _openServersTab', () {
      // PIN UPDATED by build 2147 (fix item #23): the
      // 'onTap: _openServersTab,' instance this pin counted
      // was the old header tower's Locations pill — dead code
      // (it sat behind an if (_tab == 0) guard inside the
      // non-Home branch, so it never rendered) — and the
      // tower is deleted by #23. The LIVE entry points stand:
      // the slim control bar's Locations route
      // (onOpenServers:) and the control bar's servers action
      // (onServers:), both still wired to _openServersTab.
      expect(shell, contains('onOpenServers: _openServersTab,'));
      expect(shell, contains('onServers: _openServersTab,'));
    });

    test('the page header is the sample anatomy', () {
      // PIN UPDATED by build 2144 (reskin): the glass
      // MapPanelHeader (title: 'V2Ray') became open
      // typography — the same 'V2Ray' string in Ember.hero,
      // QR Scan / Add as bare orange text actions in the
      // header row (same labels, same callbacks).
      // PIN UPDATED by build 2167 (WS4): 'V2Ray' is
      // localized now — the title reads it from the ARB
      // key emberServersV2ray (en text preserved: 'V2Ray').
      expect(servers, contains('emberServersV2ray,'));
      expect(servers, contains('style: Ember.hero'));
      expect(servers.contains("'V2Ray CONFIGURATIONS'"), isFalse);
      // Connected strip + summary caption + buttons row.
      // PIN UPDATED by the build 2145 fix round (A10 widget
      // composition): the _statusStrip method became the
      // _StatusStrip widget class in the same header slot.
      expect(servers, contains('_StatusStrip(xray: xray)'));
      expect(servers, contains('l.tabSummary('));
      // PIN UPDATED by build 2167 (WS4): 'Import' is
      // localized now — ARB key importAction (en
      // preserved: 'Import').
      expect(servers, contains('label: AppLocalizations.of(context).importAction'));
      // PIN UPDATED by build 2150 (engine appearance audit
      // E49-13): the bottom action row's EmberButton
      // ('label: QR Scan') is retired — it duplicated the
      // header's QR Scan / Add text actions and wore the
      // solid orange fill reserved for connect. The header
      // text action is the one QR Scan route now.
      // PIN UPDATED by build 2165: the header is the
      // compact 40sp title row of the approved redesign;
      // the two text actions keep their labels, style and
      // handlers (QR Scan → scanAndImport, Add → the
      // add-subscription sheet).
      // PIN UPDATED by build 2167 (WS4): 'QR Scan' is
      // localized now — ARB key emberServersQrScan (en
      // text preserved: 'QR Scan').
      expect(servers, contains('emberServersQrScan,'));
      expect(servers, contains('scanAndImport(context, xray)'));
      expect(servers, contains('style: _headerActionStyle'));
      // PIN UPDATED by build 2167 (WS4): 'Add' is localized
      // now — ARB key emberServersAdd (en preserved); the
      // header action keeps its _headerActionStyle.
      expect(
        servers,
        contains(
            'Text(AppLocalizations.of(context).emberServersAdd, style: _headerActionStyle)'),
      );
      expect(servers, contains('showAddSubscriptionSheet(context, xray)'));
    });

    test('the status strip reads the session profile like the shell bar', () {
      // PIN UPDATED by the build 2145 fix round (A10):
      // anchor on the _StatusStrip widget class; its build
      // still reads the session profile exactly as pinned.
      final at = servers.indexOf('class _StatusStrip extends StatelessWidget');
      expect(at, greaterThanOrEqualTo(0));
      final body = servers.substring(at, at + 1200);
      expect(body, contains('xray.sessionProfile ?? xray.selected'));
      expect(body, contains('xray.state.running && !xray.warpSession'));
    });
  });

  group('per-subscription ping', () {
    final pingAt = servers.indexOf('Future<void> _pingGroup({');
    final pingBody = servers.substring(pingAt, pingAt + 1500);

    test('the scoped ping runs the funnel over only the group members', () {
      expect(pingAt, greaterThanOrEqualTo(0));
      expect(
        pingBody,
        contains('final cancelled = await xray.testAllDelays(only: members);'),
      );
      // A second tap on the running card stops the funnel.
      expect(
        pingBody,
        contains('if (_pingGroupKey == key) xray.stopTestAll();'),
      );
      // A cancelled run records nothing; a completed one saves.
      expect(pingBody, contains('if (!cancelled)'));
      expect(pingBody, contains('await xray.save();'));
      // No store-wide sort follows a group ping.
      expect(pingBody.contains('sortProfilesByDelay'), isFalse);
    });

    test(
      'the subscription card pings its own members and records on the sub',
      () {
        // PIN UPDATED by build 2165 (the owner's approved
        // dense-list redesign): there is no card — the
        // selected subscription chip's ping (the Sort
        // menu's 'Ping this group') records on the sub
        // through the same _pingGroup record closure, the
        // refresh + prune live on the Subscriptions
        // summary band, and the rows are lazy sliver
        // slices of the shared dense row (build 2055's
        // A-H4 guarantee survives in the flat list).
        final at = servers.indexOf('pingRecord = (name, ms) {');
        expect(at, greaterThanOrEqualTo(0));
        final body = servers.substring(at, at + 1600);
        expect(body, contains('sub.lastPingMs ='));
        expect(body, contains('sub.bestPingName = name;'));
        expect(body, contains('sub.bestPingMs = ms;'));
        final accounts = read('lib/ui/ember/ember_accounts.dart');
        expect(accounts, contains('onUpdate: () => _updateSub(sel)'));
        expect(
          accounts,
          contains('onPrune: () => unawaited(_keepFastestFlow(sel))'),
        );
        expect(servers, contains('SliverList('));
        expect(servers, contains('DenseProfileRow('));
      },
    );

    test(
      'the Manual configs card pings the loose profiles, summary on settings',
      () {
        // PIN UPDATED by build 2165: the Manual chip's
        // ping (the Sort menu's 'Ping this group' with the
        // Manual chip selected) runs over the loose
        // profiles and records on settings, through the
        // same build()-computed record closure.
        final at = servers.indexOf('pingMembers = _shown(xray.looseProfiles)');
        expect(at, greaterThanOrEqualTo(0));
        final body = servers.substring(at, at + 700);
        expect(body, contains('settings.looseLastPingMs ='));
        expect(body, contains('settings.looseBestPingName = name;'));
        expect(body, contains('settings.looseBestPingMs = ms;'));
      },
    );

    test('the Manual configs card renders after the subscription cards', () {
      // PIN UPDATED by build 2165: in the group chip
      // strip the Manual chip renders after every
      // subscription chip — the card order's successor.
      final at = servers.indexOf('for (final sub in xray.subscriptions)');
      expect(at, greaterThanOrEqualTo(0));
      final body = servers.substring(at, at + 2600);
      expect(
        body.indexOf('for (final sub in xray.subscriptions)'),
        lessThan(body.indexOf('l.manualConfigsGroup')),
      );
    });

    test('there is no Test All affordance on the tab', () {
      // The old action-bar cell and its classes are gone.
      expect(servers.contains('_ActionCell('), isFalse);
      expect(
        servers.contains("label: xray.scanRunning ? 'Stop' : 'Test All'"),
        isFalse,
      );
      expect(servers.contains('Future<void> _testAll()'), isFalse);
      // The global keep-fastest sheet gets no test run from this tab.
      final at = servers.indexOf('Future<void> _keepFastestFlow()');
      final body = servers.substring(at, at + 1600);
      expect(body, contains('onRunTestAll: null,'));
    });
  });

  group('card summary rendering', () {
    test('the summary line renders Best / Last ping / Not tested yet', () {
      // PIN UPDATED by build 2183: the line is BACK — the
      // build 2165 consolidation (the band shows updated-ago
      // + health instead) left the recorded summary unread
      // by any UI, so a per-sub run looked like nothing
      // happened. The band renders it under its own actions
      // now (pingSummaryText: Best + Last, or 'Not tested
      // yet'), per the approved v5 design. The RECORDING
      // below is unchanged: both ping paths still write the
      // three fields on the sub (the band's own ping here;
      // the servers chip ping is pinned in the group above),
      // and the models persistence is pinned by the next
      // test but one.
      final accounts = read('lib/ui/ember/ember_accounts.dart');
      final at = accounts.indexOf('Future<void> _pingSub(Subscription sub)');
      expect(at, greaterThanOrEqualTo(0));
      // PIN UPDATED by build 2183: the window grows
      // 1200 -> 2000 — the tap-during-scan guard (stop the
      // other scan and say so) sits above the record lines.
      final body = accounts.substring(at, at + 2000);
      expect(
        body,
        contains('sub.lastPingMs = DateTime.now().millisecondsSinceEpoch;'),
      );
      expect(body, contains("sub.bestPingName = best?.displayName ?? '';"));
      expect(body, contains('sub.bestPingMs = best?.delayMs ?? -1;'));
      expect(body, contains('await xray.save();'));
      // Build 2183: the band READS the fields it records —
      // the summary line under its own actions.
      final bandAt = accounts.indexOf(
        '// Build 2183 (per-sub ping render): the Best /',
      );
      expect(bandAt, greaterThanOrEqualTo(0));
      final bandBody = accounts.substring(bandAt, bandAt + 800);
      expect(bandBody, contains('pingSummaryText('));
      expect(bandBody, contains('sub.bestPingName,'));
      expect(bandBody, contains('sub.bestPingMs,'));
      expect(bandBody, contains('sub.lastPingMs,'));
    });

    test(
      'traffic and days-left render only when the metadata carries them',
      () {
        // PIN UPDATED by build 2165: the conditional
        // rendering lives on the Subscriptions summary
        // band now — same three conditions.
        final accounts = read('lib/ui/ember/ember_accounts.dart');
        final at = accounts.indexOf('class _SubBandState');
        expect(at, greaterThanOrEqualTo(0));
        // PIN UPDATED by build 2183 (W-SCANZERO): W-CLOCKLEAK
        // moved the days-left render off the live-clock
        // `sub.remainingDays` onto the pinned UI clock —
        // `daysLeft = sub.remainingDaysAt(xray.nowForUi())`
        // above, rendered when `daysLeft > 0`. Same three
        // conditions, same band.
        final body = accounts.substring(at, at + 8000);
        expect(body, contains('if (sub.totalBytes > 0)'));
        expect(body, contains('if (sub.expireEpochSec > 0)'));
        expect(body, contains('daysLeft > 0'));
        expect(body, contains('remainingDaysAt(xray.nowForUi())'));
      },
    );

    test('the summary persists on the models', () {
      expect(models, contains("'lastPingMs': lastPingMs,"));
      expect(models, contains("'bestPingName': bestPingName,"));
      expect(models, contains("bestPingMs: _storedInt(j, 'bestPingMs', -1),"));
      expect(models, contains("'looseLastPingMs': looseLastPingMs,"));
      expect(models, contains("'looseBestPingName': looseBestPingName,"));
      expect(models, contains("s.looseBestPingMs = _storedInt("));
    });

    test('the new strings exist in en and fa', () {
      expect(en, contains('"manualConfigsGroup": "Manual configs"'));
      expect(en, contains('"notTestedYet": "Not tested yet"'));
      expect(en, contains('"bestPingResult": "Best: {name} · {ms} ms"'));
      expect(fa, contains('"manualConfigsGroup": "کانفیگ‌های دستی"'));
      expect(fa, contains('"notTestedYet": "هنوز تست نشده"'));
      expect(fa, contains('"tabSummary": "{subs} اشتراک · {servers} سرور"'));
    });
  });

  test('pubspec is build 2133', () {
    // PIN UPDATED by build 2169: version pin re-pointed 2168 → 2169.
    // PIN UPDATED by build 2170: version pin re-pointed 2169 → 2170.
    // PIN UPDATED by build 2179: version pin re-pointed 2178 → 2179.
    // PIN UPDATED by build 2180: version pin re-pointed 2179 → 2180.
    // PIN UPDATED by build 2181: version pin re-pointed 2180 → 2181.
    // PIN UPDATED by build 2182: version pin re-pointed 2181 → 2182.
    expect(pubspec, contains('version: 2.2.0+2189'));
  });
}
