/// Servers: Mozilla mode lists the core's countries like mockup 3
/// (smart-pick card, flag rows, colored pings); V2Ray mode lists the
/// configs grouped by subscription like the approved V2Ray mockup —
/// same glass cards, same chips, nothing of v2rayNG's look.

import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/core_controller.dart';
import '../../core/models.dart';
import '../../l10n/app_localizations.dart';
import '../../psiphon/psiphon_controller.dart';
import '../../xray/cf_scanner.dart';
import '../../xray/sub_fetch.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import 'cf_scanner_page.dart';
import 'ember_accounts.dart';
import 'ember_dialogs.dart';
import 'ember_format.dart';
import 'ember_theme.dart';
import 'fastest_prune_sheet.dart';
import 'map_widgets.dart';
import 'profile_country.dart';
import 'profile_row.dart';
import 'profile_editor.dart';
import 'qr_pages.dart';
import 'recycle_bin_page.dart';

class EmberServers extends StatelessWidget {
  const EmberServers({
    super.key,
    required this.core,
    required this.xray,
    required this.v2ray,
    required this.onOpenAccounts,
    this.onClose,
    this.psiphon,
  });

  final CoreController core;
  final XrayController xray;
  final bool v2ray;
  final VoidCallback onOpenAccounts;
  final VoidCallback? onClose;

  /// Build 2065 (item 3): lets the CF scanner offer its
  /// add-as-Psiphon-edge action.
  final PsiphonController? psiphon;

  // Build 2095 (owner-reported appearance fix): the V2Ray
  // config rows get the header panel's frosted-glass
  // backing via ONE container-level backdrop blur behind
  // the whole list (MapListFrost) — the rows rendered
  // almost directly on the dotted map and were hard to
  // read. The Mozilla locations branch is NOT wrapped:
  // its rows follow the approved sample-5 sheet design
  // and the shell deliberately keeps the actors layer
  // visible behind that tab.
  @override
  Widget build(BuildContext context) => v2ray
      ? MapListFrost(
          child: _V2rayServers(
            xray: xray,
            onOpenAccounts: onOpenAccounts,
            onClose: onClose,
            psiphon: psiphon,
          ),
        )
      // Build 2150 (audit E49-03): the Mozilla branch no
      // longer takes onClose — its ✕ duplicated the shell
      // BACK (see _MozillaServers).
      : _MozillaServers(core: core);
}

/// Build 2133: the V2Ray tab as a dedicated full-screen
/// page — its own scaffold over the dotted-map backdrop;
/// the shell's map, header rail and tab bar are NOT
/// behind it. The body is the same servers surface
/// (build-2133 anatomy: status strip, subscription
/// cards, per-group ping); [EmberServers]' onClose pops
/// back to wherever the page was opened from.
class V2RayPage extends StatelessWidget {
  final XrayController xray;
  final PsiphonController? psiphon;
  final VoidCallback? onOpenAccounts;

  const V2RayPage({
    super.key,
    required this.xray,
    this.psiphon,
    this.onOpenAccounts,
  });

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: MapUi.baseBottom,
    body: Stack(
      children: [
        // Build 2145 (UI-review fix A3): the pushed V2Ray page
        // is a text surface — banded backdrop, like the shell's
        // non-home tabs.
        const Positioned.fill(child: MapBackdropVisual(banded: true)),
        SafeArea(
          // Fidelity rollout batch 3 (pro6-v2ray): the page
          // drops the MapListFrost blur — the sample's header
          // band is a READABLE dotted globe with its filament
          // arc, and the frost was the old glass language over
          // it (the live BackdropFilter is also the V-23 jank
          // class). The banded scrim alone carries row
          // legibility below the band, as on the other pushed
          // pages. The Servers TAB keeps its frost (batch 2's
          // accepted composition). The page leads with the
          // build 2165 compact header's top row (pageLead).
          child: _V2rayServers(
            xray: xray,
            psiphon: psiphon,
            pageLead: true,
            onOpenAccounts: onOpenAccounts ?? () {},
            onClose: () {
              Navigator.of(context).maybePop();
            },
          ),
        ),
      ],
    ),
  );
}

// ---------------------------------------------------------------- Mozilla

class _MozillaServers extends StatefulWidget {
  const _MozillaServers({required this.core});
  final CoreController core;

  @override
  State<_MozillaServers> createState() => _MozillaServersState();
}

class _MozillaServersState extends State<_MozillaServers> {
  List<Location> _locations = [];
  bool _loading = true;
  String _query = '';

  // Build 2074 (audit item 17): a failed load is its own
  // state (with Retry), not "no servers found".
  // Build 2183: the Ping-all button is removed (owner
  // order — no Ping All / Test All); the stale marker it
  // fed is gone with it.
  bool _loadFailed = false;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    // Build 2074 (audit item 17): a retry re-enters the
    // loading state and clears the failure flag up front.
    if (mounted) {
      setState(() {
        _loading = true;
        _loadFailed = false;
      });
    }
    try {
      final list = await widget.core.call((api) => api.locations());
      if (mounted) {
        setState(() {
          _locations = list.locations;
          _loading = false;
          _loadFailed = false;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadFailed = true;
        });
      }
    }
  }

  Future<void> _pick(String code) async {
    try {
      await widget.core.call((api) => api.setLocation(code));
      await widget.core.refresh();
    } catch (e) {
      // Build 2095 (whole-app journey audit #14): a failed
      // pick is SAID — the tap used to look accepted while
      // the core kept the old location.
      if (mounted) {
        final text = e.toString();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context).emberServersTheLocationDidNot((text.length > 140 ? '${text.substring(0, 140)}\u2026' : text).toString()),
            ),
            duration: const Duration(seconds: 5),
          ),
        );
      }
    }
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final selection = widget.core.status?.selection ?? '';
    final shown = _locations.where((loc) {
      if (_query.isEmpty) return true;
      final q = _query.toLowerCase();
      return loc.name.toLowerCase().contains(q) ||
          loc.city.toLowerCase().contains(q) ||
          localizedCountryName(
            context,
            loc.code,
            loc.name,
          ).toLowerCase().contains(q);
    }).toList();

    return ListenableBuilder(
      listenable: widget.core,
      // Build 2055 (audit A-H4): slivers — the header block
      // (title, search, smart pick) on its own, the location
      // rows lazily built below it. The old form put every
      // country row in one giant blurred MapGlass, all built
      // eagerly. Build 2148: the header block itself is flat
      // page content now (see the SliverToBoxAdapter below) —
      // the whole picker is one page, not a card + spill.
      builder: (context, _) => CustomScrollView(
        slivers: [
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              // Build 2148 (owner device verdict on 2147):
              // the locations picker read as a floating glass
              // card over the top half of the screen, with the
              // location rows spilling beneath it onto the
              // map. The header block is now FLAT page
              // content — the title row, search, smart pick
              // and recommended rows sit directly on the page
              // ground at the rows' own inset, and the
              // location list continues the same page. One
              // full page, no card.
              child: Padding(
                padding: const EdgeInsets.fromLTRB(0, 2, 0, 6),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    MapPanelHeader(
                      title: AppLocalizations.of(context).emberServersMozillaLocations,
                      // Build 2150 (engine appearance audit
                      // E49-03): no onClose — the page's own ✕
                      // duplicated the shell header's BACK on
                      // the same screen (the A48-04 class,
                      // removed from WireGuard in 2149). The
                      // shell BACK is the one way out.
                      // Build 2183: the Ping-all action is
                      // removed (owner order — no Ping All /
                      // Test All); locations keep the pings
                      // the load fetched.
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      onChanged: (v) => setState(() => _query = v),
                      style: Ember.body,
                      decoration: emberField(
                        context,
                        l.searchCountry,
                        prefix: const Icon(
                          Icons.search_rounded,
                          color: Ember.faint,
                          size: 20,
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    // The smart pick, collapsed to ONE compact row the
                    // height of a standard server row (sample 5's budget:
                    // five rows visible in the sheet).
                    _SubRow(
                      selected: selection == 'fastest',
                      onTap: () => _pick('fastest'),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      child: Row(
                        children: [
                          Container(
                            width: 30,
                            height: 30,
                            decoration: const BoxDecoration(
                              gradient: Ember.gradient,
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(
                              Icons.bolt_rounded,
                              color: Color(0xFF1A1206),
                              size: 17,
                            ),
                          ),
                          const SizedBox(width: 11),
                          Expanded(
                            child: Text(
                              l.smartPick,
                              style: Ember.heading.copyWith(
                                fontSize: Ember.fontTitle,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          EmberChip(
                            label: l.optimalChip,
                            selected: selection == 'fastest',
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 8),
                    // Build 2095 (audit #14): the Recommended
                    // row — the core's own pick (an empty
                    // selection). It existed in the core API
                    // and the legacy UI, but this list offered
                    // no way back to it once a country was
                    // picked.
                    _SubRow(
                      selected: selection == '',
                      onTap: () => _pick(''),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      child: Row(
                        children: [
                          Container(
                            width: 30,
                            height: 30,
                            decoration: BoxDecoration(
                              color: Ember.orange.withValues(alpha: 0.16),
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(
                              Icons.recommend_rounded,
                              color: Ember.orange,
                              size: 17,
                            ),
                          ),
                          const SizedBox(width: 11),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  l.recommendedLocation,
                                  style: Ember.heading.copyWith(
                                    fontSize: Ember.fontTitle,
                                  ),
                                  overflow: TextOverflow.ellipsis,
                                ),
                                Text(
                                  l.useRecommendedLocation,
                                  style: Ember.caption,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ],
                            ),
                          ),
                          if (selection == '')
                            const Icon(
                              Icons.check_rounded,
                              color: Ember.orange,
                              size: 18,
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 4),
                    if (_loading)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 40),
                        child: Center(
                          child: CircularProgressIndicator(color: Ember.orange),
                        ),
                      )
                    else if (_loadFailed)
                      // Build 2074 (audit item 17): load failure
                      // is distinct from an empty result, and
                      // carries its own Retry.
                      EmberEmpty(
                        icon: Icons.cloud_off_rounded,
                        text: AppLocalizations.of(context).emberServersCouldNotLoadLocations,
                        action: EmberButton(
                          label: l.retry,
                          icon: Icons.refresh_rounded,
                          onTap: () => unawaited(_load()),
                        ),
                      )
                    else if (shown.isEmpty)
                      EmberEmpty(
                        icon: Icons.public_off_rounded,
                        text: l.noServersFound,
                      ),
                  ],
                ),
              ),
            ),
          ),
          if (!_loading && shown.isNotEmpty)
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
              sliver: SliverList(
                delegate: SliverChildBuilderDelegate(
                  (context, i) => _LocationRow(
                    location: shown[i],
                    selected:
                        selection == shown[i].code ||
                        (selection.isEmpty && shown[i].recommended),
                    onTap: () => _pick(shown[i].code),
                    divider: i < shown.length - 1,
                  ),
                  childCount: shown.length,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// One inset sub-row inside a Map Control panel: a faint fill
/// and hairline normally; the warm orange selection of the
/// samples (tint, border, soft glow) when [selected].
class _SubRow extends StatelessWidget {
  const _SubRow({
    required this.child,
    this.selected = false,
    this.onTap,
    this.padding = const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
  });

  final Widget child;
  final bool selected;
  final VoidCallback? onTap;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(14),
        child: Container(
          padding: padding,
          decoration: BoxDecoration(
            // Unselected rows wear a neutral charcoal fill
            // with a defined hairline rim (build 2144 reskin:
            // the old blue-tinted slate fill/border are
            // neutralised to the samples' grey ramp).
            // Build 2145 (UI-review fix A1): the selected row's
            // gradient wash and glow shadow are RETIRED — two
            // design generations no longer share the screen.
            // Selection is carried the way the rest of the
            // recomposed app carries it: the flat neutral fill
            // stays, the orange RIM (alpha 0.8, 1.2 wide) marks
            // the row, and the row's own ACTIVE label + left
            // tick say the rest.
            color: MapUi.cardSoft,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: selected
                  ? Ember.orange.withValues(alpha: 0.8)
                  : MapUi.lineStrong,
              width: selected ? 1.2 : 1,
            ),
          ),
          child: child,
        ),
      ),
    );
  }
}

class _LocationRow extends StatelessWidget {
  const _LocationRow({
    required this.location,
    required this.selected,
    required this.onTap,
    this.divider = true,
  });
  final Location location;
  final bool selected;
  final VoidCallback onTap;

  /// A hairline under an UNSELECTED row (unselected rows wear no
  /// box in sample 5 — dividers on the sheet instead).
  final bool divider;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final ms = location.pingMs;
    final name = localizedCountryName(context, location.code, location.name);
    final primary = location.city.isNotEmpty ? location.city : name;
    final row = Row(
      children: [
        FlagCircle(code: location.code, size: 34),
        const SizedBox(width: 11),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                primary,
                style: Ember.heading.copyWith(fontSize: Ember.fontTitle),
                overflow: TextOverflow.ellipsis,
              ),
              if (location.city.isNotEmpty)
                Text(
                  name,
                  style: Ember.caption,
                  overflow: TextOverflow.ellipsis,
                ),
            ],
          ),
        ),
        // Build 2147 (#22 + the picker steer): one slot, one
        // size — the ping in its health colour, and a failed
        // ping as 'Failed' in the failure colour at the SAME
        // size (the pre-2147 row showed nothing for a failed
        // location and a bold numeral for an answered one).
        if (ms > 0) ...[
          Text(
            '${latDigits(ms)} ${l.msUnit}',
            style: TextStyle(
              fontSize: Ember.fontBody,
              color: mapPingColor(ms),
            ),
          ),
        ] else if (location.pingError.isNotEmpty) ...[
          Text(
            AppLocalizations.of(context).emberServersFailed,
            style: TextStyle(fontSize: Ember.fontBody, color: Ember.red),
          ),
        ],
        if (selected) ...[
          const SizedBox(width: 8),
          // Build 2147 (#24 sweep): the sample's plain
          // orange check replaces the gradient medallion.
          const Icon(Icons.check_rounded, size: 18, color: Ember.orange),
        ],
      ],
    );
    if (selected) {
      return _SubRow(
        selected: true,
        onTap: onTap,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        child: row,
      );
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(10),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: row,
            ),
          ),
        ),
        if (divider)
          const Divider(height: 1, thickness: 1, indent: 12, color: MapUi.line),
      ],
    );
  }
}

// ------------------------------------------------------------------ V2Ray

class _V2rayServers extends StatefulWidget {
  const _V2rayServers({
    required this.xray,
    required this.onOpenAccounts,
    this.onClose,
    this.psiphon,
    this.pageLead = false,
  });
  final XrayController xray;
  final VoidCallback onOpenAccounts;
  final VoidCallback? onClose;
  final PsiphonController? psiphon;

  /// Only the full-screen [V2RayPage] sets this — the page
  /// header then leads with the build 2165 compact top row
  /// (BACK pill + state dot/word) above the title row. The
  /// Servers tab keeps the same compact header without the
  /// top row (the shell frames tabs).
  final bool pageLead;

  @override
  State<_V2rayServers> createState() => _V2rayServersState();
}

class _V2rayServersState extends State<_V2rayServers> {
  String _query = '';
  Protocol? _filter;

  /// Build 2095 (V2Ray journey audit #13): long-press
  /// multi-select — the batch bar acts on this set.
  final Set<String> _multiSel = {};

  bool get _selecting => _multiSel.isNotEmpty;

  List<Profile> get _multiProfiles =>
      widget.xray.profiles.where((p) => _multiSel.contains(p.id)).toList();

  Future<void> _multiDelete() async {
    final targets = _multiProfiles;
    if (targets.isEmpty) return;
    final ok = await showEmberConfirm(
      context,
      title: AppLocalizations.of(context).emberServersDeleteConfigs((targets.length).toString()),
      message:
          AppLocalizations.of(context).emberServersTheSelectedConfigsAre,
      confirmLabel: AppLocalizations.of(context).emberServersDelete,
    );
    if (!ok || !mounted) return;
    for (final p in targets) {
      await widget.xray.deleteProfile(p);
    }
    if (mounted) setState(_multiSel.clear);
  }

  Future<void> _multiTest() async {
    for (final p in _multiProfiles) {
      await widget.xray.testDelay(p);
    }
  }

  Future<void> _multiStar() async {
    for (final p in _multiProfiles) {
      if (!p.starred) await widget.xray.toggleStarred(p);
    }
  }

  // Build 2074 (audit item 17): the search field gets a
  // controller so the no-matches empty state's Clear-search
  // action can actually clear the field, not just the state.
  final TextEditingController _searchController = TextEditingController();

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  /// Group-by-country view (build 2032, the v2go fold-in):
  /// groups by the exit country a delay test OBSERVED, else
  /// the country the remark claims, else "Unknown" — plus a
  /// Cloudflare-endpoints group for profiles whose address is
  /// a Cloudflare IP.
  bool _groupByCountry = false;

  XrayController get xray => widget.xray;

  bool _isCfEndpoint(Profile p) {
    final a = p.address;
    if (!RegExp(r'^\d+\.\d+\.\d+\.\d+$').hasMatch(a)) return false;
    for (final cidr in [...cfWideRanges, ...cfRegionalRanges]) {
      if (ipInCidr(a, cidr)) return true;
    }
    return false;
  }

  /// The grouped rendering for [_groupByCountry]: Cloudflare
  /// first (it is a property of the endpoint, not a country),
  /// then countries A–Z, Unknown last.
  /// Build 2116 (AP-15): the group record carries the
  /// country code beside the title, so the header renders
  /// the shared FlagCircle instead of a flag emoji (whose
  /// rendering is device-font-dependent).
  List<(String, String?, List<Profile>)> _countryGroups(List<Profile> all) {
    final cf = <Profile>[];
    final byCountry = <String, List<Profile>>{};
    final unknown = <Profile>[];
    for (final p in all) {
      if (_isCfEndpoint(p)) {
        cf.add(p);
        continue;
      }
      final code = p.exitCountryCode.isNotEmpty
          ? p.exitCountryCode.toUpperCase()
          : profileCountryCode(p);
      if (code == null || code.isEmpty) {
        unknown.add(p);
      } else {
        byCountry.putIfAbsent(code, () => []).add(p);
      }
    }
    final codes = byCountry.keys.toList()..sort();
    return [
      if (cf.isNotEmpty) (AppLocalizations.of(context).emberServersCloudflareEndpoints, null, cf),
      for (final c in codes) (countryDisplayName(c), c, byCountry[c]!),
      if (unknown.isNotEmpty) (AppLocalizations.of(context).emberServersUnknownExit, null, unknown),
    ];
  }

  /// Build 2165: the profiles of the group scope the chip
  /// strip selected, BEFORE the search/protocol view filter
  /// [_shown] applies: All = the whole store, a subscription
  /// chip = that subscription's profiles, the Manual chip =
  /// the loose profiles.
  List<Profile> _scopeProfiles() {
    final sel = _groupSel;
    if (sel == null) return xray.profiles;
    if (sel == _manualGroupKey) return xray.looseProfiles;
    final id = sel.substring(4);
    final sub = xray.subscriptions.where((s) => s.id == id).firstOrNull;
    return sub == null ? const [] : xray.profilesOf(sub);
  }

  /// Build 2165: the flat sliver item list — dense rows of
  /// the selected scope only. The auto-refresh notice and
  /// the recycle-bin entry ride on top in the All view (and
  /// in By-country, which is a view over All); By-country
  /// groups its rows under country headers as before.
  /// Favorites / smart-group sections and the fallback card
  /// are NOT rendered in the flat list (build2165-progress.md
  /// reconciliation: display consolidation; starring and the
  /// smart rules themselves are untouched).
  List<_ServersItem> _flatItems() {
    final items = <_ServersItem>[];
    if (_groupSel == null) {
      // Build 2116 (AB-12): subscriptions whose automatic
      // refresh is failing say so, once, at the head of the
      // list — the sweep no longer fails in silence.
      final failing = xray.subAutoRefreshFailing;
      if (failing > 0) {
        items.add(
          _ServersNoticeItem(
            failing == 1
                ? AppLocalizations.of(context).emberServers1SubscriptionCouldNot
                : AppLocalizations.of(context).emberServersSubscriptionsCouldNotRefresh((failing).toString()),
          ),
        );
      }
      // Build 2129 (recycle bin): the Recently deleted
      // entry rides at the head of the list while the bin
      // holds anything.
      if (xray.deletedProfileCount > 0) {
        items.add(_ServersRecycleBinItem(xray.deletedProfileCount));
      }
    }
    if (_groupByCountry) {
      for (final g in _countryGroups(_shown(xray.profiles))) {
        items.add(
          _ServersGroupHeaderItem(
            title: g.$1,
            flagCode: g.$2,
            count: g.$3.length,
          ),
        );
        for (final p in g.$3) {
          items.add(_ServersProfileItem(p));
        }
      }
      return items;
    }
    for (final p in _shown(_scopeProfiles())) {
      items.add(_ServersProfileItem(p));
    }
    return items;
  }

  /// The Import sheet behind the action bar's first cell:
  /// every add path the pill row used to carry, in one place.
  Future<void> _importMenu() async {
    final l = AppLocalizations.of(context);
    final choice = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Ember.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
      ),
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(
                Icons.content_paste_rounded,
                color: Ember.orange,
              ),
              title: Text(l.addByPaste, style: Ember.body),
              onTap: () => Navigator.of(sheetContext).pop('paste'),
            ),
            // Build 2094: a subscription entry where users
            // look for one — the full add-subscription sheet
            // used to be reachable only from the Accounts tab,
            // so the V2Ray section read as having no way to
            // add a subscription at all. Same sheet, reused.
            ListTile(
              leading: const Icon(
                Icons.subscriptions_rounded,
                color: Ember.orange,
              ),
              title: Text(l.addSubscription, style: Ember.body),
              onTap: () => Navigator.of(sheetContext).pop('sub'),
            ),
            ListTile(
              leading: const Icon(Icons.add_rounded, color: Ember.orange),
              title: Text(l.addManual, style: Ember.body),
              onTap: () => Navigator.of(sheetContext).pop('manual'),
            ),
            ListTile(
              leading: const Icon(
                Icons.cloud_done_rounded,
                color: Ember.orange,
              ),
              title: Text(AppLocalizations.of(context).emberServersCfCleanIp, style: Ember.body),
              onTap: () => Navigator.of(sheetContext).pop('cf'),
            ),
          ],
        ),
      ),
    );
    if (!mounted || choice == null) return;
    if (choice == 'paste') showPasteSheet(context, xray);
    if (choice == 'sub') showAddSubscriptionSheet(context, xray);
    if (choice == 'manual') unawaited(openProfileEditor(context, xray));
    if (choice == 'cf') {
      unawaited(openCfScanner(context, xray, psiphon: widget.psiphon));
    }
  }

  Future<void> _keepOnlyWorking() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(AppLocalizations.of(context).emberServersKeepOnlyWorking, style: Ember.heading),
        content: Text(
          AppLocalizations.of(context).emberServersEveryConfigWhoseLast,
          style: Ember.body,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child:  Text(AppLocalizations.of(context).emberShellCancel),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child:  Text(AppLocalizations.of(context).emberServersRemoveFailed),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    final removed = await xray.keepOnlyWorking();
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            // Build 2074 (audit item 27): the count routes
            // through latDigits.
            removed > 0
                ? AppLocalizations.of(context).emberServersRemovedFailedConfig((latDigits(removed)).toString(), (removed == 1 ? '' : 's').toString())
                : AppLocalizations.of(context).emberServersNothingToRemove,
          ),
        ),
      );
    }
  }

  /// "Keep only the fastest N" over the servers list's visible
  /// configs (build 2076, feature queue #6): the scope is the
  /// same visible list Test All just covered — the current
  /// search + protocol filter — so a filtered view prunes what
  /// the user sees, never the whole store behind it. The
  /// sheet states the exact counts first; Cancel deletes
  /// nothing.
  Future<void> _keepFastestFlow() async {
    final scope = _shown(xray.profiles);
    final removed = await showFastestPruneSheet(
      context,
      xray: xray,
      scope: scope,
      scopeName: _query.isEmpty && _filter == null
          ? AppLocalizations.of(context).emberServersAllConfigs
          : AppLocalizations.of(context).emberServersShownConfigs,
      // Build 2095 (V2Ray journey audit, batch 8): the same
      // restore note the per-subscription prune shows.
      restoreNote:
          AppLocalizations.of(context).emberServersConfigsFromASubscription,
      // Build 2133: no Test All run is offered from this
      // tab any more (the owner's per-subscription ping
      // doctrine) — the sheet ranks the stored results;
      // its in-sheet test shortcut is not passed here.
      onRunTestAll: null,
    );
    if (removed != null && removed > 0 && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            // Build 2074 (audit item 27): latDigits.
            AppLocalizations.of(context).emberServersRemovedSlowerConfig((latDigits(removed)).toString(), (removed == 1 ? '' : 's').toString()),
          ),
        ),
      );
    }
  }

  /// Build 2165: the group chip strip's selection — null =
  /// All, [_manualGroupKey] = the Manual (loose) group, else
  /// 'sub:(id)' for a subscription (the same key shape the
  /// scoped ping uses). Self-heals in build when the selected
  /// subscription disappears.
  String? _groupSel;

  /// The group whose scoped ping is running (build 2133).
  /// The delay funnel is a single global run, so at most
  /// one group pings at a time; that group's Ping menu item
  /// reads Stop while it runs.
  String? _pingGroupKey;

  static const String _manualGroupKey = 'manual';

  /// Build 2144 (reskin): the header's SCAN / ADD actions
  /// are bare orange text in the pro6 sample, not chips.
  static const TextStyle _headerActionStyle = TextStyle(
    fontSize: Ember.fontSmall,
    fontWeight: FontWeight.w700,
    letterSpacing: 1.2,
    color: Ember.orange,
  );

  String _subGroupKey(Subscription sub) => 'sub:${sub.id}';

  /// One group's scoped ping (build 2133): the existing
  /// delay funnel over ONLY this group's shown profiles —
  /// build 2033's funnel-respects-the-view rule, now per
  /// group instead of the whole visible store. On a
  /// completed (not cancelled) run, [record] writes the
  /// group's Best/Last-ping summary and the store is
  /// saved; a cancelled run keeps the previous summary.
  /// No store-wide sort follows (the old Test All sorted
  /// every profile; a group ping reorders nothing).
  Future<void> _pingGroup({
    required String key,
    required List<Profile> members,
    required void Function(String bestName, int bestMs) record,
  }) async {
    if (xray.scanRunning) {
      // Build 2183: a tap during another scan used to stop
      // it and run nothing — the group Ping looked dead.
      // Stop the other scan and SAY so; the next tap runs
      // this group. Our own run still toggles off silently
      // (the button reads Stop while it runs).
      final ownRun = _pingGroupKey == key;
      if (_pingGroupKey == key) xray.stopTestAll();
      if (!ownRun) {
        xray.stopTestAll();
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                AppLocalizations.of(context)
                    .emberServersStoppingPreviousScanTapAgain,
              ),
            ),
          );
        }
      }
      return;
    }
    if (members.isEmpty) return;
    setState(() => _pingGroupKey = key);
    try {
      final cancelled = await xray.testAllDelays(only: members);
      if (!cancelled) {
        Profile? best;
        for (final p in members) {
          if (p.delayMs >= 0 && (best == null || p.delayMs < best.delayMs)) {
            best = p;
          }
        }
        record(best?.displayName ?? '', best?.delayMs ?? -1);
        await xray.save();
      }
    } finally {
      if (mounted) setState(() => _pingGroupKey = null);
    }
  }

  /// The funnel's honest progress line (build 2026): which
  /// stage is running, how far it got, and — in the real-test
  /// stage — how many profiles have answered so far.
  String _scanProgressText() {
    final phase = switch (xray.scanPhase) {
      'tcp' => AppLocalizations.of(context).emberServersProbingEndpoints,
      'tls' => AppLocalizations.of(context).emberServersCheckingTlsHandshakes,
      'real' => AppLocalizations.of(context).emberServersTestingTunnels,
      _ => AppLocalizations.of(context).emberLabelTesting,
    };
    final base =
        '$phase · ${latDigits(xray.scanDone)}/${latDigits(xray.scanTotal)}';
    return xray.scanPhase == 'real'
        ? AppLocalizations.of(context).emberServersWorkingCount((base).toString(), (latDigits(xray.scanAlive)).toString())
        : base;
  }

  List<Profile> _shown(Iterable<Profile> all) => all.where((p) {
    if (_filter != null && p.protocol != _filter) return false;
    if (_query.isEmpty) return true;
    final q = _query.toLowerCase();
    // Build 2045: search matches the name the user sees AND the
    // server name, so a renamed config is still found by the
    // name the provider gave it.
    return p.displayName.toLowerCase().contains(q) ||
        p.name.toLowerCase().contains(q) ||
        p.address.toLowerCase().contains(q);
  }).toList();

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: xray,
      builder: (context, _) {
        // Build 2165: the group selection self-heals — a
        // selected subscription that disappeared (deleted on
        // the Subscriptions page) falls back to All.
        final sel0 = _groupSel;
        if (sel0 != null &&
            sel0 != _manualGroupKey &&
            !xray.subscriptions.any((s) => 'sub:${s.id}' == sel0)) {
          _groupSel = null;
        }
        final items = _flatItems();
        final hasRows = items.any((i) => i is _ServersProfileItem);
        // The scoped ping behind the Sort menu's 'Ping this
        // group' item: the selected subscription chip (or the
        // Manual chip) — the build 2133 _pingGroup mechanics
        // and record writes, unchanged.
        String? pingKey;
        List<Profile>? pingMembers;
        void Function(String, int)? pingRecord;
        if (!_groupByCountry && _groupSel != null) {
          if (_groupSel == _manualGroupKey) {
            pingKey = _manualGroupKey;
            pingMembers = _shown(xray.looseProfiles);
            final settings = xray.settings;
            pingRecord = (name, ms) {
              settings.looseLastPingMs =
                  DateTime.now().millisecondsSinceEpoch;
              settings.looseBestPingName = name;
              settings.looseBestPingMs = ms;
            };
          } else {
            final id = _groupSel!.substring(4);
            final sub = xray.subscriptions
                .where((s) => s.id == id)
                .firstOrNull;
            if (sub != null) {
              pingKey = _subGroupKey(sub);
              pingMembers = _shown(xray.profilesOf(sub));
              pingRecord = (name, ms) {
                sub.lastPingMs = DateTime.now().millisecondsSinceEpoch;
                sub.bestPingName = name;
                sub.bestPingMs = ms;
              };
            }
          }
        }
        final pingKeyF = pingKey;
        final pingMembersF = pingMembers;
        final pingRecordF = pingRecord;
        // Build 2170 (F2): the selected subscription itself,
        // for the Sort menu's 'Update this subscription'
        // item (same resolution as the scoped ping above).
        final Subscription? selSubF =
            (!_groupByCountry &&
                _groupSel != null &&
                _groupSel != _manualGroupKey)
            ? xray.subscriptions
                  .where((s) => 'sub:${s.id}' == _groupSel)
                  .firstOrNull
            : null;
        // Build 2183: the selected group's recorded ping
        // summary (the same line as the Accounts band) —
        // the Manual group reads the loose fields on
        // settings. Null when no group is selected, so the
        // row below renders only in the scoped-ping state.
        final String? groupPingSummary = pingKeyF == null
            ? null
            : selSubF != null
            ? pingSummaryText(
                l,
                selSubF.bestPingName,
                selSubF.bestPingMs,
                selSubF.lastPingMs,
                // Build 2184 (Low 6): derive from this
                // group's own stored delays (the rows'
                // source), scoped to the group — never the
                // whole store, never a global ping.
                profiles: xray.profilesOf(selSubF),
              )
            : pingSummaryText(
                l,
                xray.settings.looseBestPingName,
                xray.settings.looseBestPingMs,
                xray.settings.looseLastPingMs,
                profiles: xray.looseProfiles,
              );
        // The pushed page's top row state (pageLead mode):
        // derived exactly like _StatusStrip below.
        final stripOn = xray.state.running && !xray.warpSession;
        final stripProfile = xray.sessionProfile ?? xray.selected;
        final stripProven =
            xray.state.verified || stripProfile?.protocol == Protocol.wireguard;
        final stripWord = stripOn
            ? (stripProven
                  ? AppLocalizations.of(context).emberHomeConnected
                  : xray.connecting
                  ? 'Connecting…'
                  : AppLocalizations.of(context).emberShellConnectedNotAnswering)
            : xray.connecting
            ? 'Connecting…'
            : AppLocalizations.of(context).emberShellNotConnected;
        final stripDot = stripOn
            ? Ember.green
            : xray.connecting
            ? Ember.orange
            : MapUi.faint;
        return CustomScrollView(
          slivers: [
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Build 2165: the compact header. In
                      // pageLead mode (the pushed V2RayPage)
                      // the render's top row leads: the BACK
                      // pill (the page's onClose pop) at the
                      // left, the state dot + word at the
                      // right. The tab keeps no top row — the
                      // shell frames tabs.
                      if (widget.pageLead) ...[
                        Row(
                          children: [
                            if (widget.onClose != null)
                              Material(
                                color: Colors.transparent,
                                child: InkWell(
                                  onTap: widget.onClose,
                                  borderRadius: BorderRadius.circular(8),
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                      vertical: 15,
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        const Icon(
                                          Icons.arrow_back_rounded,
                                          size: 18,
                                          color: Ember.orange,
                                        ),
                                        const SizedBox(width: 6),
                                        Text(
                                          AppLocalizations.of(context).emberShellBack,
                                          style: Ember.microLabelOrange,
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            const Spacer(),
                            Container(
                              width: 7,
                              height: 7,
                              decoration: BoxDecoration(
                                color: stripDot,
                                shape: BoxShape.circle,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text(
                              stripWord,
                              style: const TextStyle(
                                fontSize: Ember.fontMicro,
                                color: MapUi.body,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                      ],
                      // The title at the render's compact
                      // hero size (40sp), with the QR Scan /
                      // Add text actions at its right — the
                      // same handlers the old header carried.
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.center,
                        children: [
                          Expanded(
                            child: Text(
                              AppLocalizations.of(context).emberServersV2ray,
                              style: Ember.hero.copyWith(
                                fontSize: Ember.fontPageTitle,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          TextButton(
                            onPressed: () =>
                                unawaited(scanAndImport(context, xray)),
                            child:  Text(
                              AppLocalizations.of(context).emberServersQrScan,
                              style: _headerActionStyle,
                            ),
                          ),
                          TextButton(
                            onPressed: () =>
                                showAddSubscriptionSheet(context, xray),
                            child:  Text(AppLocalizations.of(context).emberServersAdd, style: _headerActionStyle),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      _StatusStrip(xray: xray),
                      const SizedBox(height: 8),
                      // Build 2165: the summary row — the
                      // tabSummary caption at the left, the
                      // Import ghost button and the Sort ⋮ at
                      // the right (the render's variant C
                      // head). The Sort menu keeps its items
                      // and gains the group ping + the ping
                      // sweep (the retired page lead's two
                      // actions, build2165-progress.md).
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              l.tabSummary(
                                xray.subscriptions.length,
                                xray.profiles.length,
                              ),
                              style: const TextStyle(
                                fontSize: Ember.fontMicro,
                                color: MapUi.faint,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          MapGhostButton(
                            icon: Icons.download_rounded,
                            label: AppLocalizations.of(context).importAction,
                            primary: false,
                            onTap: () => unawaited(_importMenu()),
                          ),
                          const SizedBox(width: 4),
                          PopupMenuButton<String>(
                            tooltip: AppLocalizations.of(context).emberLabelSort,
                            color: Ember.card,
                            padding: EdgeInsets.zero,
                            // Build 2170 (F2): the subscription
                            // update items below must stay
                            // reachable in the zero-config state
                            // they exist to repair — the menu
                            // used to disable itself exactly
                            // then (profiles empty).
                            enabled:
                                xray.profiles.isNotEmpty ||
                                xray.subscriptions.isNotEmpty,
                            onSelected: (v) {
                              if (v == 'delay') xray.sortProfilesByDelay();
                              if (v == 'name') xray.sortProfilesByName();
                              if (v == 'country') {
                                setState(() {
                                  _groupByCountry = !_groupByCountry;
                                  // Build 2165 (adversarial
                                  // review): entering country
                                  // mode clears the group-chip
                                  // scope — the country view
                                  // groups ALL profiles, so a
                                  // still-selected sub chip
                                  // would lie about the scope.
                                  if (_groupByCountry) _groupSel = null;
                                });
                              }
                              if (v == 'keepWorking') {
                                unawaited(_keepOnlyWorking());
                              }
                              if (v == 'keepFastest') {
                                unawaited(_keepFastestFlow());
                              }
                              // Build 2183: the Sort menu's
                              // 'Ping this group' item is gone —
                              // the group ping is a visible action
                              // under the chip strip now — and the
                              // global 'Ping sweep all configs'
                              // item is gone with it (owner order:
                              // no Ping All / Test All, per-group
                              // ping only).
                              if (v == 'updateSubs') {
                                unawaited(_updateAllSubs2170());
                              }
                              if (v == 'updateThisSub' && selSubF != null) {
                                unawaited(_updateOneSub2170(selSubF));
                              }
                              if (v == 'manageSubs') {
                                // Build 2170: the plumbed
                                // onOpenAccounts callback is
                                // wired at last — it switches
                                // the shell to the Accounts tab;
                                // the pushed page pops first so
                                // the tab is what the owner sees.
                                if (widget.pageLead) widget.onClose?.call();
                                widget.onOpenAccounts();
                              }
                            },
                            itemBuilder: (_) => [
                              PopupMenuItem(
                                value: 'delay',
                                child: Text(l.sortByDelay),
                              ),
                              PopupMenuItem(
                                value: 'name',
                                child: Text(l.sortByName),
                              ),
                              PopupMenuItem(
                                value: 'country',
                                child: Row(
                                  children: [
                                     Expanded(child: Text(AppLocalizations.of(context).emberServersByCountry)),
                                    if (_groupByCountry)
                                      const Icon(
                                        Icons.check_rounded,
                                        size: 17,
                                        color: Ember.orange,
                                      ),
                                  ],
                                ),
                              ),
                              if (xray.profiles.any((p) => p.delayFailed))
                                 PopupMenuItem(
                                  value: 'keepWorking',
                                  child: Text(AppLocalizations.of(context).emberServersKeepWorkingOnly),
                                ),
                              // Build 2170 (F2): profile-scoped
                              // items keep their pre-2170 reach —
                              // the widened menu enable must not
                              // surface a prune over an empty
                              // store.
                              if (xray.profiles.isNotEmpty)
                                PopupMenuItem(
                                  value: 'keepFastest',
                                  child: Text(AppLocalizations.of(context).emberServersKeepFastestN),
                                ),
                              // Build 2170 (F2): the
                              // subscription actions the 2168
                              // verdict found missing on this
                              // page — update-all (which first
                              // re-adds any missing built-in),
                              // the selected group's own update,
                              // and the route to the management
                              // page.
                              const PopupMenuDivider(),
                              PopupMenuItem(
                                value: 'updateSubs',
                                child: Text(l.updateSubscriptions),
                              ),
                              if (selSubF != null)
                                PopupMenuItem(
                                  value: 'updateThisSub',
                                  child: Text(l.updateThisSubscription),
                                ),
                              PopupMenuItem(
                                value: 'manageSubs',
                                child: Text(l.manageSubscriptions),
                              ),
                            ],
                            child: const Padding(
                              padding: EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 8,
                              ),
                              child: Icon(
                                Icons.more_vert_rounded,
                                color: MapUi.dim,
                                size: 21,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: _searchController,
                        onChanged: (v) => setState(() => _query = v),
                        style: Ember.body,
                        // Build 2144 (reskin): the search is
                        // the sample's single hairline
                        // underline row — no box, no fill;
                        // hint text and icon unchanged.
                        decoration: InputDecoration(
                          hintText: l.searchConfig,
                          hintStyle: const TextStyle(
                            color: MapUi.dim,
                            fontSize: Ember.fontBody,
                          ),
                          prefixIcon: const Icon(
                            Icons.search_rounded,
                            color: Ember.faint,
                            size: 20,
                          ),
                          filled: false,
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 4,
                            vertical: 13,
                          ),
                          border: const UnderlineInputBorder(
                            borderSide: BorderSide(color: MapUi.line),
                          ),
                          enabledBorder: const UnderlineInputBorder(
                            borderSide: BorderSide(color: MapUi.line),
                          ),
                          focusedBorder: const UnderlineInputBorder(
                            borderSide: BorderSide(
                              color: Ember.orange,
                              width: 1.4,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      // Build 2165: the group chip strip —
                      // All · total, one chip per subscription
                      // (name · live count), and the Manual
                      // chip while loose configs exist.
                      // Selecting a chip scopes the flat list;
                      // selecting a group chip also exits the
                      // By-country view.
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          children: [
                            EmberChip(
                              label:
                                  '${l.filterAll} · ${latDigits(xray.profiles.length)}',
                              selected: _groupSel == null,
                              onTap: () => setState(() => _groupSel = null),
                            ),
                            const SizedBox(width: 6),
                            for (final sub in xray.subscriptions) ...[
                              EmberChip(
                                // Build 2170 (F3): a zero-config
                                // group states WHY (never
                                // updated / update failed) in
                                // place of the bare 0.
                                label:
                                    '${sub.name} · ${subEmptyStateText2170(l, sub, xray.profilesOf(sub).length) ?? latDigits(xray.profilesOf(sub).length)}',
                                selected: _groupSel == _subGroupKey(sub),
                                onTap: () => setState(() {
                                  _groupSel = _subGroupKey(sub);
                                  _groupByCountry = false;
                                }),
                              ),
                              const SizedBox(width: 6),
                            ],
                            if (xray.looseProfiles.isNotEmpty)
                              EmberChip(
                                label:
                                    '${l.manualConfigsGroup} · ${latDigits(xray.looseProfiles.length)}',
                                selected: _groupSel == _manualGroupKey,
                                onTap: () => setState(() {
                                  _groupSel = _manualGroupKey;
                                  _groupByCountry = false;
                                }),
                              ),
                          ],
                        ),
                      ),
                      // Build 2183: the selected group's ping,
                      // visible — the summary the group ping
                      // records (the same line as the Accounts
                      // band) plus its own Ping / Stop action.
                      // The Sort menu used to bury this behind
                      // ⋮, and the only always-visible ping was
                      // the global sweep, removed below. The
                      // button hides when the group has nothing
                      // to ping — an empty group is not a dead
                      // button; the summary still says so.
                      // pingKeyF / pingMembersF / pingRecordF
                      // are all set exactly when
                      // groupPingSummary is non-null.
                      if (groupPingSummary != null) ...[
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                groupPingSummary,
                                style: Ember.caption,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            if (pingMembersF != null &&
                                pingMembersF.isNotEmpty)
                              TextButton(
                                onPressed: () => unawaited(
                                  _pingGroup(
                                    key: pingKeyF!,
                                    members: pingMembersF,
                                    record: pingRecordF!,
                                  ),
                                ),
                                style: TextButton.styleFrom(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 4,
                                  ),
                                  minimumSize: const Size(0, 40),
                                ),
                                child: Text(
                                  _pingGroupKey == pingKeyF
                                      ? AppLocalizations.of(context)
                                            .emberServersStopPing
                                      : AppLocalizations.of(context)
                                            .emberServersPingThisGroup,
                                  style: _headerActionStyle,
                                ),
                              ),
                          ],
                        ),
                      ],
                      const SizedBox(height: 8),
                      // The protocol chips, slimmed to one compact row so
                      // the config rows get the panel's height.
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          children: [
                            EmberChip(
                              label: l.filterAll,
                              selected: _filter == null,
                              compact: true,
                              onTap: () => setState(() => _filter = null),
                            ),
                            const SizedBox(width: 6),
                            for (final proto in Protocol.values) ...[
                              EmberChip(
                                label: proto.label,
                                selected: _filter == proto,
                                compact: true,
                                onTap: () => setState(() => _filter = proto),
                              ),
                              const SizedBox(width: 6),
                            ],
                            // Build 2095 (V2Ray journey audit,
                            // batch 8): group-by-country as a
                            // visible toggle — it used to hide
                            // inside the Sort menu, where a
                            // toggle does not belong.
                            EmberChip(
                              label: AppLocalizations.of(context).emberServersByCountry,
                              selected: _groupByCountry,
                              compact: true,
                              onTap: () => setState(() {
                                _groupByCountry = !_groupByCountry;
                                // Build 2165 (adversarial
                                // review): same scope rule as
                                // the Sort menu's toggle —
                                // entering country mode
                                // clears the group-chip scope.
                                if (_groupByCountry) _groupSel = null;
                              }),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 10),
                      if (xray.profiles.isEmpty)
                        EmberEmpty(
                          icon: Icons.dns_outlined,
                          text: l.noProfilesYet,
                          action: EmberButton(
                            label: l.addByPaste,
                            icon: Icons.content_paste_rounded,
                            onTap: () => showPasteSheet(context, xray),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
            // A query that matches nothing gets an honest
            // empty state instead of blank space (build
            // 2074, audit item 17 — the EmberEmpty
            // treatment, with a Clear-search action that
            // clears both the field and the protocol
            // filter).
            if (xray.profiles.isNotEmpty && !hasRows)
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
                  child: EmberEmpty(
                    icon: Icons.search_off_rounded,
                    text: AppLocalizations.of(context).emberServersNoConfigsMatchThe,
                    action: EmberButton(
                      label: AppLocalizations.of(context).emberServersClearSearch,
                      icon: Icons.clear_rounded,
                      onTap: () {
                        _searchController.clear();
                        setState(() {
                          _query = '';
                          _filter = null;
                        });
                      },
                    ),
                  ),
                ),
              ),
            // Build 2095 (V2Ray journey audit #13): the
            // multi-select batch bar. Build 2133: while a
            // funnel run is live (a group ping or the batch
            // Test), the bar also carries its progress.
            if (_selecting)
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                  // Build 2144 (reskin): the batch bar is a
                  // flat charcoal block with a hairline rim,
                  // not glass.
                  child: Container(
                    decoration: BoxDecoration(
                      color: MapUi.card,
                      border: Border.all(color: MapUi.line),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 6,
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Row(
                          children: [
                            Text(
                              AppLocalizations.of(context).emberServersSelected((latDigits(_multiSel.length)).toString()),
                              style: const TextStyle(
                                fontSize: Ember.fontBody,
                                fontWeight: FontWeight.w800,
                                color: MapUi.text,
                              ),
                            ),
                            const Spacer(),
                            TextButton(
                              onPressed: () => unawaited(_multiTest()),
                              child:  Text(AppLocalizations.of(context).emberServersTest),
                            ),
                            TextButton(
                              onPressed: () => unawaited(_multiStar()),
                              child:  Text(AppLocalizations.of(context).emberServersStar),
                            ),
                            TextButton(
                              onPressed: () => unawaited(_multiDelete()),
                              child:  Text(
                                AppLocalizations.of(context).emberServersDelete,
                                style: TextStyle(color: Ember.red),
                              ),
                            ),
                            IconButton(
                              tooltip: AppLocalizations.of(context).emberServersClearSelection,
                              icon: const Icon(
                                Icons.close_rounded,
                                size: 18,
                                color: MapUi.dim,
                              ),
                              onPressed: () => setState(_multiSel.clear),
                            ),
                          ],
                        ),
                        if (xray.scanRunning) ...[
                          const SizedBox(height: 4),
                          Row(
                            children: [
                              const Icon(
                                Icons.radar_rounded,
                                size: 13,
                                color: Ember.orange,
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  _scanProgressText(),
                                  style: const TextStyle(
                                    fontSize: Ember.fontMicro,
                                    color: MapUi.dim,
                                  ),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          LinearProgressIndicator(
                            value: xray.scanTotal > 0
                                ? xray.scanDone / xray.scanTotal
                                : null,
                            minHeight: 3,
                            backgroundColor: MapUi.line,
                            color: Ember.orange,
                          ),
                          const SizedBox(height: 4),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
            // Build 2165: while a group ping runs outside
            // multi-select, its progress rides a slim sliver
            // of its own (the batch bar above carries it
            // during multi-select, as before).
            if (!_selecting && xray.scanRunning)
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Row(
                        children: [
                          const Icon(
                            Icons.radar_rounded,
                            size: 13,
                            color: Ember.orange,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              _scanProgressText(),
                              style: const TextStyle(
                                fontSize: Ember.fontMicro,
                                color: MapUi.dim,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      LinearProgressIndicator(
                        value: xray.scanTotal > 0
                            ? xray.scanDone / xray.scanTotal
                            : null,
                        minHeight: 3,
                        backgroundColor: MapUi.line,
                        color: Ember.orange,
                      ),
                    ],
                  ),
                ),
              ),
            // Build 2165: the one flat lazy list — dense
            // rows of the selected scope (country headers in
            // the By-country view).
            if (items.isNotEmpty)
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                sliver: SliverList(
                  delegate: SliverChildBuilderDelegate(
                    (context, i) => _ServersItemWidget(
                      item: items[i],
                      index: i,
                      xray: xray,
                      multiSelect: _selecting,
                      multiSelected: _multiSel,
                      onToggleMulti: (p) => setState(() {
                        if (!_multiSel.remove(p.id)) _multiSel.add(p.id);
                      }),
                      onEnterMulti: (p) =>
                          setState(() => _multiSel.add(p.id)),
                    ),
                    childCount: items.length,
                  ),
                ),
              )
            else
              const SliverToBoxAdapter(child: SizedBox.shrink()),
            const SliverToBoxAdapter(child: SizedBox(height: 24)),
          ],
        );
      },
    );
  }

  /// Build 2170 (F2): the Sort menu's subscription update
  /// runs — busy state that cannot stack (the build 2092
  /// item-28 standard the Subscriptions page's own buttons
  /// already follow).
  bool _updatingAllSubs2170 = false;
  final Set<String> _updatingSubIds2170 = {};

  /// "Update subscriptions": FIRST re-adds any missing
  /// built-in (the owner's explicit order — a deleted
  /// built-in comes back through this action), THEN updates
  /// every subscription, with the Subscriptions page's own
  /// updated/failed SnackBar words.
  Future<void> _updateAllSubs2170() async {
    if (_updatingAllSubs2170) return;
    setState(() => _updatingAllSubs2170 = true);
    try {
      // Build 2170 (adversarial minor): ensure's save can
      // throw where updateAll cannot — surface it with the
      // per-sub failure words instead of leaking an
      // unhandled async error out of an unawaited handler.
      try {
        await xray.ensureBuiltInSubscriptions();
      } catch (e) {
        if (mounted) {
          final l = AppLocalizations.of(context);
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                subFailureText2159(
                  e,
                  resilient: xray.settings.subResilientDownload,
                  fallback: l.subUpdateFailed,
                ),
              ),
              duration: const Duration(seconds: 6),
            ),
          );
        }
        return;
      }
      final r = await xray.updateAllSubscriptions();
      if (mounted) {
        final l = AppLocalizations.of(context);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              r.failed == 0
                  ? l.emberAccountsAllSubscriptionsUpdated(
                      (latDigits(r.updated)).toString(),
                    )
                  : l.emberAccountsUpdatedFailed(
                      (latDigits(r.updated)).toString(),
                      (latDigits(r.failed)).toString(),
                    ),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _updatingAllSubs2170 = false);
    }
  }

  /// "Update this subscription" for the selected group —
  /// the Subscriptions page's per-sub update (ember_accounts
  /// _updateSub) with its error words, verbatim in shape.
  Future<void> _updateOneSub2170(Subscription sub) async {
    if (_updatingSubIds2170.contains(sub.id)) return;
    setState(() => _updatingSubIds2170.add(sub.id));
    final l = AppLocalizations.of(context);
    try {
      await xray.updateSubscription(sub);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              subFailureText2159(
                e,
                resilient: xray.settings.subResilientDownload,
                fallback: l.subUpdateFailed,
                host: Uri.tryParse(sub.url)?.host ?? '',
              ),
            ),
            duration: const Duration(seconds: 6),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _updatingSubIds2170.remove(sub.id));
    }
  }

  // Build 2183: the V2Ray page's manual ping sweep
  // (build 2147, feature #21a — every config delay-tested
  // once, tallies in a snackbar) is removed — a global ping
  // over every config is a Ping All by another name (owner
  // order: no Ping All / Test All, per-group ping only).
  // The automatic 2147 housekeeping sweep
  // (xray.runPingSweep, controller-side) is untouched;
  // only this page's manual trigger is gone.
}

extension<T> on Iterable<T> {
  T? get firstOrNull => isEmpty ? null : first;
}

/// One item of the servers sliver list (build 2055, audit
/// A-H4): a group header or one profile card. The list is
/// flat so SliverList.builder can build rows lazily.
sealed class _ServersItem {
  const _ServersItem();
}

class _ServersGroupHeaderItem extends _ServersItem {
  const _ServersGroupHeaderItem({
    required this.title,
    required this.count,
    this.flagCode,
  });
  final String title;

  /// Build 2116 (AP-15): the by-country group's code, when
  /// this header is one — rendered as a FlagCircle.
  final String? flagCode;
  final int count;
}

class _ServersProfileItem extends _ServersItem {
  const _ServersProfileItem(this.profile);
  final Profile profile;
}

/// Build 2116 (AB-12): a one-line notice at the head of
/// the list — today it carries the auto-refresh failure
/// count, which used to be completely silent.
class _ServersNoticeItem extends _ServersItem {
  const _ServersNoticeItem(this.text);
  final String text;
}

/// Build 2129 (recycle bin): the tappable head-of-list
/// row into the Recently deleted page, present only
/// while the bin is non-empty.
class _ServersRecycleBinItem extends _ServersItem {
  const _ServersRecycleBinItem(this.count);
  final int count;
}

/// A group header, extracted from the old _Group (build 2055):
/// caps micro-header + count + optional refresh, the same
/// anatomy — now a sliver-list item instead of the head of an
/// eager Column.
class _GroupHeader extends StatelessWidget {
  const _GroupHeader({required this.title, required this.count, this.flagCode});

  final String title;

  /// Build 2116 (AP-15): see _ServersGroupHeaderItem.
  final String? flagCode;
  final int count;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      if (flagCode != null) ...[
        FlagCircle(code: flagCode!, size: 26),
        const SizedBox(width: 8),
      ],
      Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              title.toUpperCase(),
              style: const TextStyle(
                // Build 2136 (visual review V-30): the 11sp
                // floor applies to group titles too.
                fontSize: Ember.fontMicro,
                fontWeight: FontWeight.w700,
                letterSpacing: 1.6,
                color: MapUi.dim,
              ),
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
      Text(latDigits(count), style: Ember.caption),
    ],
  );
}

class _StatusStrip extends StatelessWidget {
  const _StatusStrip({required this.xray});

  final XrayController xray;

  @override
Widget build(BuildContext context) {
  final on = xray.state.running && !xray.warpSession;
  final p = xray.sessionProfile ?? xray.selected;
  final proven = xray.state.verified || p?.protocol == Protocol.wireguard;
  final word = on
      ? (proven
            ? AppLocalizations.of(context).emberHomeConnected
            : xray.connecting
            ? 'Connecting…'
            : AppLocalizations.of(context).emberShellConnectedNotAnswering)
      : xray.connecting
      ? 'Connecting…'
      : AppLocalizations.of(context).emberShellNotConnected;
  final dot = on
      // Build 2136 (visual review V-17): the strip dot uses
      // the system's one green, not a one-off #4ADE80.
      ? Ember.green
      : xray.connecting
      ? Ember.orange
      : MapUi.faint;
  final detail = StringBuffer(word);
  if (on && p != null) {
    detail.write(' · ${p.displayName}');
    if (p.delayMs >= 0) detail.write(' · ${latDigits(p.delayMs)} ms');
  }
  // Build 2144 (reskin): the strip is a flat typographic
  // row over a single hairline — the box fill, rim and
  // selected-gradient wash are retired in the pro6
  // editorial language; the state word, dot and detail
  // text are unchanged.
  return Container(
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
    decoration: const BoxDecoration(
      border: Border(bottom: BorderSide(color: MapUi.line)),
    ),
    child: Row(
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(color: dot, shape: BoxShape.circle),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            detail.toString(),
            style: const TextStyle(
              fontSize: Ember.fontSmall,
              fontWeight: FontWeight.w600,
              color: MapUi.text,
            ),
            overflow: TextOverflow.ellipsis,
          ),
        ),
      ],
    ),
  );
}
}

/// The flat list's sliver item dispatch (build 2165):
/// builds the widget for one _ServersItem at [index].
class _ServersItemWidget extends StatelessWidget {
  const _ServersItemWidget({
    required this.item,
    required this.index,
    required this.xray,
    required this.multiSelect,
    required this.multiSelected,
    required this.onToggleMulti,
    required this.onEnterMulti,
  });

  final _ServersItem item;
  final int index;
  final XrayController xray;
  final bool multiSelect;
  final Set<String> multiSelected;
  final void Function(Profile profile) onToggleMulti;
  final void Function(Profile profile) onEnterMulti;

  @override
  Widget build(BuildContext context) {
    final item = this.item;
    if (item is _ServersNoticeItem) {
      return Padding(
        padding: EdgeInsets.only(top: index == 0 ? 0 : 14, bottom: 10),
        child: Row(
          children: [
            const Icon(Icons.cloud_off_rounded, size: 15, color: Ember.orange),
            const SizedBox(width: 7),
            Expanded(child: Text(item.text, style: Ember.body)),
          ],
        ),
      );
    }
    if (item is _ServersRecycleBinItem) {
      // Build 2129 (recycle bin): a plain
      // tappable row — restore lives on its
      // own page, not inline in this list.
      return Padding(
        padding: EdgeInsets.only(top: index == 0 ? 0 : 14, bottom: 10),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () => Navigator.of(
            context,
          ).push(MaterialPageRoute(builder: (_) => RecycleBinPage(xray: xray))),
          child: Row(
            children: [
              const Icon(
                Icons.delete_sweep_rounded,
                size: 15,
                color: Ember.orange,
              ),
              const SizedBox(width: 7),
              Expanded(
                child: Text(
                  AppLocalizations.of(context).emberServersRecentlyDeleted((latDigits(item.count)).toString()),
                  style: Ember.body,
                ),
              ),
              const Icon(
                Icons.chevron_right_rounded,
                size: 17,
                color: MapUi.dim,
              ),
            ],
          ),
        ),
      );
    }
    if (item is _ServersGroupHeaderItem) {
      return Padding(
        padding: EdgeInsets.only(top: index == 0 ? 0 : 14, bottom: 8),
        child: _GroupHeader(
          title: item.title,
          flagCode: item.flagCode,
          count: item.count,
        ),
      );
    }
    final prof = (item as _ServersProfileItem).profile;
    return DenseProfileRow(
      xray: xray,
      profile: prof,
      multiSelect: multiSelect,
      checked: multiSelected.contains(prof.id),
      onToggleMulti: () => onToggleMulti(prof),
      onEnterMulti: () => onEnterMulti(prof),
    );
  }
}
