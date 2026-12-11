/// Build 2175 — Warp country picker + per-country ping (Ember face).
///
/// Ember-rewritten page for the ported NAT64 country list (donor
/// Nat64ExitScreen is study-only, never copied). Rows: Auto / Fastest
/// at the top, then one row per country (verified-first order from the
/// plugin), each with flag, country name, best-gateway city and the
/// last probe (rtt ms / Mbit/s / exit loc+colo / "not measured" /
/// "dead"). "Ping all" runs only on user tap, never in the background,
/// with progress (done/total) and a working Cancel. Tapping a country
/// selects it and applies it immediately (spec §3.2).
///
/// IPv6 gate: without an IPv6 route NAT64 cannot work — the page says
/// so and disables ping/selection (donor no_ipv6 path).
///
/// D-4 (manual peer vs country): the page shows the effective peer;
/// a hand-edited peer matching no gateway displays as "Custom"; the
/// country selection itself is left alone.
/// D-5 (custom-gateway row): DEFERRED — the fixed plugin contract has
/// no addCustom method, and the row would complicate the page.
/// See build2175-dart-log.md.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../aether/aether_controller.dart';
import '../../cloudflare/warp_id_relay.dart';
import '../../l10n/app_localizations.dart';
import '../../warp_country/warp_country.dart';
import '../../warp_country/warp_probe_identity.dart';
import '../../xray/xray_controller.dart';
import 'ember_theme.dart';

/// Country codes whose flag SVG is bundled under assets/flags/.
/// The catalogue's HK / LT / SI flags are NOT bundled — those rows
/// fall back to a circle with the country code (never a missing
/// asset, never a crash).
const Set<String> _bundledFlagCodes = {'au', 'de', 'fi', 'gb', 'nl', 'us'};

class WarpCountryPage extends StatefulWidget {
  const WarpCountryPage({
    super.key,
    required this.xray,
    this.cfwarp,
    this.masque,
    WarpCountryClient? client,
    WarpIdRelay? relay,
  })  : _client = client,
        _relay = relay;

  final XrayController xray;

  /// The shell's live slot controllers when the caller has them.
  /// Null (the Warp settings page has no controller in scope)
  /// means the page creates local instances on selection only:
  /// they load the same atomic options store, apply the peer and
  /// persist it. The shell's live instances re-read the persisted
  /// peer on their next load (app start); the shared Warp profile
  /// peer applies immediately. See build2175-dart-log.md.
  final AetherController? cfwarp;
  final AetherController? masque;
  final WarpCountryClient? _client;

  /// The relay that provisions the probe's own identity (build
  /// 2177). Null means a default instance; tests inject a fake.
  final WarpIdRelay? _relay;

  @override
  State<WarpCountryPage> createState() => _WarpCountryPageState();
}

class _WarpCountryPageState extends State<WarpCountryPage> {
  late final WarpCountryClient _client =
      widget._client ?? WarpCountryClient();
  late final WarpIdRelay _relay = widget._relay ?? WarpIdRelay();

  bool _loading = true;
  String? _error;
  bool? _hasIpv6;
  String _selection = kWarpCountryDirect;
  List<WarpCountryInfo> _countries = const [];
  final Map<String, List<WarpCountryGateway>> _gateways = {};
  Map<String, WarpCountryProbe> _probes = const {};
  bool _pinging = false;
  int _pingDone = 0;
  int _pingTotal = 0;
  int _pingStartedAtMs = 0;
  // Build 2183 (W-REVIEWFIX M-4): the country a per-country
  // ping run is measuring ('' when idle) — the Ping All
  // button is gone; each country row pings only itself.
  String _pingCountryCode = '';
  Timer? _pollTimer;
  String? _applyNote;

  /// The last ping failure, shown instead of a silent no-ping
  /// (build 2177: the 2176 defect swallowed every probe error).
  String? _pingError;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  List<WarpCountryGateway> get _allGateways =>
      _gateways.values.expand((g) => g).toList();

  String get _effectivePeer => widget.xray.warpProfile.peer;

  bool get _peerIsCustom {
    final peer = _effectivePeer;
    if (peer.isEmpty) return false;
    return !_allGateways.any((g) => g.endpoint() == peer);
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final hasIpv6 = await _client.hasIpv6Route();
      final selection = await _client.getSelection();
      final countries = await _client.getCountries();
      final gateways = <String, List<WarpCountryGateway>>{};
      for (final c in countries) {
        gateways[c.code] = await _client.getGateways(c.code);
      }
      final probes = await _client.getProbes();
      if (!mounted) return;
      setState(() {
        _hasIpv6 = hasIpv6;
        _selection = selection;
        _countries = countries;
        _gateways
          ..clear()
          ..addAll(gateways);
        _probes = probes;
        _loading = false;
      });
    } on MissingPluginException {
      if (!mounted) return;
      setState(() {
        _error = 'WarpCountryPlugin';
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  Future<void> _refreshProbes() async {
    try {
      final probes = await _client.getProbes();
      if (!mounted) return;
      setState(() => _probes = probes);
    } catch (_) {
      // A failed poll leaves the last probes on screen.
    }
  }

  void _updatePingProgress() {
    var done = 0;
    var total = 0;
    for (final g in _allGateways) {
      total++;
      final p = _probes[g.key];
      if (p != null && p.at >= _pingStartedAtMs) done++;
    }
    if (mounted) {
      setState(() {
        _pingDone = done;
        _pingTotal = total;
      });
    }
  }

  /// Build 2183 (W-REVIEWFIX M-4): per-country ping — the
  /// old Ping All measured every gateway at once, a global
  /// sweep the owner's standing order forbids (no Ping All
  /// / Test All anywhere). The per-country scope already
  /// existed at the client (`startPing(country:)`); the
  /// page just never offered it. Tapping a row's ping
  /// action measures only that country's gateways, with
  /// the same identity provisioning, progress and Cancel
  /// the old sweep had.
  Future<void> _pingCountry(String code) async {
    if (_pinging || _hasIpv6 == false) return;
    final gateways = _gateways[code] ?? const [];
    setState(() {
      _pinging = true;
      _pingCountryCode = code;
      _pingDone = 0;
      _pingTotal = gateways.length;
      _pingStartedAtMs = DateTime.now().millisecondsSinceEpoch;
      _applyNote = null;
      _pingError = null;
    });
    // Build 2177: the probe lanes need their own WARP identity
    // before ANY gateway is measured — the Kotlin probe aborts the
    // whole run on `identity` (the 2176 defect: Ping-all returned
    // no ping at all), and its only source was the filtered ECH
    // ladder. Provision it here, through the donor's working
    // routes, so a missing identity can never silently produce a
    // ping with no results.
    //
    // A provisioning failure is recorded, not fatal: the Kotlin
    // gate still enforces the identity, so a failed provision
    // plus no identity still ends in the same readable `identity`
    // error — while an identity that is already there (or a
    // probe that measures anyway) is never suppressed by a
    // provisioning error. The recorded error surfaces below
    // only when the probe produced nothing.
    String? provisionError;
    try {
      await ensureWarpProbeIdentity(relay: _relay);
    } catch (e) {
      provisionError = e is StateError ? e.message : e.toString();
    }
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 1), (_) async {
      await _refreshProbes();
      _updatePingProgress();
    });
    try {
      final probes = await _client.startPing(country: code);
      if (!mounted) return;
      setState(() => _probes = probes);
    } on PlatformException catch (e) {
      if (!mounted) return;
      if (e.code == 'no_ipv6') {
        setState(() => _hasIpv6 = false);
      } else {
        // Build 2177: a probe failure is shown, never swallowed —
        // the 2176 defect read as "no ping at all" because every
        // error but no_ipv6 vanished here.
        setState(() => _pingError = _pingErrorText(e));
      }
    } catch (e) {
      // The poll already showed what landed; the run just ended —
      // but the reason is still shown.
      if (mounted) setState(() => _pingError = e.toString());
    } finally {
      _pollTimer?.cancel();
      _pollTimer = null;
      if (mounted) {
        await _refreshProbes();
        _updatePingProgress();
        setState(() {
          _pinging = false;
          _pingCountryCode = '';
          // Build 2177: a provisioning failure surfaces only
          // when the probe produced nothing and no probe error
          // was already set — a measured ping wins over it.
          if (_pingError == null &&
              provisionError != null &&
              _probes.isEmpty) {
            _pingError = provisionError;
          }
        });
      }
    }
  }

  /// A readable line for a probe [PlatformException]: the Kotlin
  /// probe reports bare codes (`identity`, `no_ipv6`) with no
  /// message.
  String _pingErrorText(PlatformException e) {
    if (e.code == 'identity') {
      return 'The Warp ping identity could not be made — Ping '
          'needs one before it can measure. Check the connection '
          'and try again.';
    }
    return (e.message?.isNotEmpty == true) ? e.message! : e.code;
  }

  Future<void> _cancelPing() async {
    _pollTimer?.cancel();
    _pollTimer = null;
    try {
      await _client.cancelPing();
    } catch (_) {
      // Cancelling a finished run is a no-op.
    }
    if (mounted) {
      await _refreshProbes();
      _updatePingProgress();
      setState(() {
        _pinging = false;
        _pingCountryCode = '';
      });
    }
  }

  Future<AetherController> _slotController(String slot) async {
    final existing = slot == 'cfwarp' ? widget.cfwarp : widget.masque;
    if (existing != null) return existing;
    final controller = AetherController(slot);
    try {
      await controller.load();
    } catch (_) {
      // A controller that cannot load still applies in memory and
      // persists through setOptions' own load-then-write path.
    }
    return controller;
  }

  Future<void> _select(String selection) async {
    if (_pinging || _hasIpv6 == false) return;
    setState(() => _applyNote = null);
    final cfwarp = await _slotController('cfwarp');
    final masque = await _slotController('masque');
    try {
      final endpoint = await applyCountryToWarp(
        cfwarp: cfwarp,
        masque: masque,
        xray: widget.xray,
        selection: selection,
        client: _client,
      );
      if (!mounted) return;
      setState(() {
        _selection = selection;
        _applyNote = endpoint;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _applyNote = null);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString())),
      );
    } finally {
      if (widget.cfwarp == null) cfwarp.dispose();
      if (widget.masque == null) masque.dispose();
    }
  }

  String _probeLine(WarpCountryGateway gateway) {
    final l = AppLocalizations.of(context);
    final p = _probes[gateway.key];
    if (p == null || DateTime.now().millisecondsSinceEpoch - p.at >
        kWarpProbeFreshMs) {
      return l.warpCountryNotMeasured;
    }
    if (!p.ok) return l.warpCountryDead;
    final parts = <String>[];
    if (p.rttMs != null) parts.add('${p.rttMs} ms');
    if (p.mbps != null) parts.add('${p.mbps!.toStringAsFixed(1)} Mbit/s');
    if (p.exitLoc != null) {
      parts.add('${p.exitLoc}${p.colo == null ? '' : ' / ${p.colo}'}');
    }
    return parts.join(' · ');
  }

  Widget _flag(String code) {
    if (_bundledFlagCodes.contains(code.toLowerCase())) {
      return FlagCircle(code: code, size: 40);
    }
    return Container(
      width: 40,
      height: 40,
      decoration: const BoxDecoration(
        color: Ember.cardSoft,
        shape: BoxShape.circle,
      ),
      child: Center(
        child: Text(
          code.toUpperCase(),
          style: Ember.dimStyle,
        ),
      ),
    );
  }

  Widget _row({
    required Widget leading,
    required String title,
    required String subtitle,
    required bool selected,
    required VoidCallback? onTap,
    VoidCallback? onPing,
  }) =>
      Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: GlassCard(
          onTap: onTap,
          child: Row(
            children: [
              leading,
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: Ember.body,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      style: Ember.caption,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              // Build 2183 (W-REVIEWFIX M-4): the per-country
              // ping action — measures only this row's
              // country. The old Ping All button is gone.
              if (onPing != null)
                IconButton(
                  icon: const Icon(
                    Icons.speed_rounded,
                    color: Ember.orange,
                    size: 22,
                  ),
                  tooltip: 'Ping',
                  onPressed: onTap == null ? null : onPing,
                ),
              if (selected)
                const Icon(
                  Icons.check_circle_rounded,
                  color: Ember.orange,
                  size: 22,
                ),
            ],
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final noIpv6 = _hasIpv6 == false;
    final disabled = noIpv6 || _loading;
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(
          l.warpCountryTitle,
          style: Ember.hero.copyWith(fontSize: Ember.fontDisplay),
        ),
      ),
      body: EmberBackground(
        banded: true,
        child: _loading
            ? const Center(
                child: CircularProgressIndicator(color: Ember.orange),
              )
            : _error != null
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 32),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            _error!,
                            style: Ember.dimStyle,
                            textAlign: TextAlign.center,
                          ),
                          const SizedBox(height: 16),
                          EmberButton(
                            // Build 2183 (W-REVIEWFIX M-4): this
                            // button retries the page LOAD — it
                            // was mislabelled with the removed
                            // Ping All string.
                            label: l.retry,
                            onTap: () => unawaited(_load()),
                          ),
                        ],
                      ),
                    ),
                  )
                : ListView(
                    padding: EdgeInsets.fromLTRB(
                      18,
                      MediaQuery.of(context).padding.top +
                          kToolbarHeight +
                          6,
                      18,
                      24,
                    ),
                    children: [
                      if (noIpv6) ...[
                        GlassCard(
                          child: Text(
                            l.warpCountryNoIpv6,
                            style: Ember.dimStyle,
                          ),
                        ),
                        const SizedBox(height: 12),
                      ],
                      if (_effectivePeer.isNotEmpty) ...[
                        Text(
                          _peerIsCustom
                              ? '${l.warpCountryExit}: ${l.warpCountryCustomGateway}'
                              : '${l.warpCountryExit}: $_effectivePeer',
                          style: Ember.caption,
                        ),
                        const SizedBox(height: 12),
                      ],
                      _row(
                        leading: const Icon(
                          Icons.public_rounded,
                          color: Ember.orange,
                          size: 28,
                        ),
                        title: l.warpCountryAuto,
                        subtitle: _selection == kWarpCountryDirect
                            ? l.warpCountrySelected
                            : '',
                        selected: _selection == kWarpCountryDirect,
                        onTap: disabled || _pinging
                            ? null
                            : () => unawaited(_select(kWarpCountryDirect)),
                      ),
                      _row(
                        leading: const Icon(
                          Icons.bolt_rounded,
                          color: Ember.orange,
                          size: 28,
                        ),
                        title: l.warpCountryFastest,
                        subtitle: _selection == kWarpCountryFastest
                            ? l.warpCountrySelected
                            : '',
                        selected: _selection == kWarpCountryFastest,
                        onTap: disabled || _pinging
                            ? null
                            : () => unawaited(_select(kWarpCountryFastest)),
                      ),
                      const SizedBox(height: 6),
                      if (_pinging) ...[
                        Row(
                          children: [
                            Expanded(
                              child: LinearProgressIndicator(
                                value: _pingTotal > 0
                                    ? _pingDone / _pingTotal
                                    : null,
                                color: Ember.orange,
                                backgroundColor: Ember.cardSoft,
                              ),
                            ),
                            const SizedBox(width: 10),
                            Text(
                              '$_pingDone/$_pingTotal',
                              style: Ember.caption,
                            ),
                            const SizedBox(width: 10),
                            EmberChip(
                              label: l.cancel,
                              onTap: () => unawaited(_cancelPing()),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          _pingCountryCode.isEmpty
                              ? l.warpCountryPinging
                              : '${l.warpCountryPinging} · ${_pingCountryCode.toUpperCase()}',
                          style: Ember.caption,
                        ),
                        const SizedBox(height: 10),
                      ],
                      // Build 2183 (W-REVIEWFIX M-4): no Ping All
                      // button — the global sweep is removed per
                      // the owner's standing order. Each country
                      // row below carries its own ping action.
                      if (_pingError != null && !_pinging) ...[
                        GlassCard(
                          child: Text(
                            _pingError!,
                            style: Ember.dimStyle,
                          ),
                        ),
                        const SizedBox(height: 12),
                      ],
                      for (final country in _countries)
                        _row(
                          leading: _flag(country.code),
                          title: localizedCountryName(
                            context,
                            country.code,
                            country.code.toUpperCase(),
                          ),
                          subtitle: _bestGatewayLine(country.code),
                          selected: _selection.toUpperCase() ==
                              country.code.toUpperCase(),
                          onTap: disabled || _pinging
                              ? null
                              : () => unawaited(
                                  _select(country.code.toLowerCase()),
                                ),
                          onPing: disabled
                              ? null
                              : () => unawaited(
                                  _pingCountry(country.code),
                                ),
                        ),
                      if (_applyNote != null) ...[
                        const SizedBox(height: 6),
                        Text(
                          '${l.warpCountryExit}: $_applyNote',
                          style: Ember.caption,
                        ),
                      ],
                    ],
                  ),
      ),
    );
  }

  String _bestGatewayLine(String code) {
    final l = AppLocalizations.of(context);
    final gateways = _gateways[code] ?? const [];
    if (gateways.isEmpty) return l.warpCountryNotMeasured;
    final best = _bestMeasured(gateways);
    final city = best.city.isNotEmpty ? best.city : best.country;
    return '$city · ${_probeLine(best)}';
  }

  /// The gateway the row reports on: the best measured one, else the
  /// first listed (the catalogue's verified-first order) — see
  /// [warpBestMeasuredGateway] (build 2175 fix C, L4).
  WarpCountryGateway _bestMeasured(List<WarpCountryGateway> gateways) =>
      warpBestMeasuredGateway(gateways, _probes);
}
