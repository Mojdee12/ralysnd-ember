/// The Cloudflare clean-IP scanner page (build 2026, Stage A
/// of the MLM port): probes curated Cloudflare edge ranges from
/// THIS network and lists the IPs that answer for a host — the
/// CfEdge technique (TCP + TLS with the host as SNI + any HTTP
/// status line). For a *.workers.dev host the candidate set
/// also includes the host's own DoH-resolved addresses
/// (WorkerRoute's per-IP health check).
///
/// A found IP can be applied to one of the user's own TLS
/// profiles: ONLY the profile's address changes — its SNI and
/// Host stay exactly as they are, which is what makes a
/// Cloudflare-fronted config ride a different edge IP at all.

import 'dart:async';
import '../../l10n/app_localizations.dart';
import 'dart:math';

import 'package:flutter/material.dart';

import '../../aether/aether_controller.dart';
import '../../psiphon/psiphon_controller.dart';
import '../../psiphon/psiphon_strategy.dart';
import '../../xray/cf_scanner.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import '../../xray/link_parser.dart' show newProfileId;
import 'ember_format.dart';
import 'ember_theme.dart';
import 'profile_editor.dart';
import 'map_widgets.dart';

Future<void> openCfScanner(
  BuildContext context,
  XrayController xray, {
  PsiphonController? psiphon,
  AetherController? aether,
}) => Navigator.of(context).push(
  MaterialPageRoute(
    builder: (_) => CfScannerPage(xray: xray, psiphon: psiphon, aether: aether),
  ),
);

class CfScannerPage extends StatefulWidget {
  const CfScannerPage({super.key, required this.xray, this.psiphon, this.aether});
  final XrayController xray;

  /// Build 2065 (item 3): when present, a found edge can also be
  /// added to the Psiphon CDN edge list.
  final PsiphonController? psiphon;

  /// Build 2095 (whole-app journey audit #6): when the
  /// scanner is opened from an Aether engine, a found IP can
  /// be pinned as THAT slot's endpoint — the apply sheet's
  /// "WARP endpoint" tile used to write the EmberWarp
  /// profile no matter which engine the user came from.
  final AetherController? aether;

  @override
  State<CfScannerPage> createState() => _CfScannerPageState();
}

class _CfScannerPageState extends State<CfScannerPage> {
  final _host = TextEditingController(text: 'www.cloudflare.com');
  bool _scanning = false;
  bool _stop = false;
  int _done = 0;
  int _total = 0;
  List<CfProbeResult> _found = [];
  String _note = '';

  XrayController get xray => widget.xray;

  @override
  void dispose() {
    _stop = true;
    _host.dispose();
    super.dispose();
  }

  Future<void> _scan() async {
    final host = _host.text.trim().isEmpty
        ? 'www.cloudflare.com'
        : _host.text.trim();
    setState(() {
      _scanning = true;
      _stop = false;
      _done = 0;
      _total = 0;
      _found = [];
      _note = '';
    });
    final extraFirst = <String>[...xray.cfGoodIps];
    // Build 2092 (item 16): a throwing resolve/scan used to
    // leave _scanning true forever — the button read Stop
    // with nothing running. The failure now lands in the
    // note line and the flag always clears.
    var scanFailed = false;
    var found = <CfProbeResult>[];
    try {
      {
        // Build 2065 (item 3): the host's own DoH-resolved
        // neighbours are candidates for ANY host now, not only
        // *.workers.dev — a front hostname's live addresses are
        // the freshest clean-IP candidates there are.
        final resolved = await resolveViaDoh(host);
        extraFirst.insertAll(0, resolved);
        if (mounted) {
          setState(() {
            _note = resolved.isEmpty
                ? AppLocalizations.of(context).emberCfScannerPageTheHostDidNot
                : AppLocalizations.of(context).emberCfScannerPageProbingItsResolvedAddresses((latDigits(resolved.length)).toString());
          });
        }
      }
      final candidates = cfCandidates(Random(), extraFirst: extraFirst);
      found = await scanCfEdges(
        candidates: candidates,
        host: host,
        onProgress: (done, total, soFar) {
          if (mounted) {
            setState(() {
              _done = done;
              _total = total;
              _found = soFar;
            });
          }
        },
        cancelled: () => _stop,
      );
      if (found.isNotEmpty) {
        await xray.saveCfGoodIps([for (final r in found) r.ip]);
      }
    } catch (_) {
      scanFailed = true;
    }
    if (mounted) {
      setState(() {
        _scanning = false;
        _found = found;
        if (scanFailed) {
          _note =
              AppLocalizations.of(context).emberCfScannerPageTheScanFailedCheck;
        } else if (found.isEmpty && !_stop) {
          _note = AppLocalizations.of(context).emberCfScannerPageNoEdgeAnsweredFor((host).toString());
        }
      });
    }
  }

  List<Profile> get _applicable => [
    for (final p in xray.profiles)
      if (p.security == 'tls' &&
          (p.protocol == Protocol.vless ||
              p.protocol == Protocol.vmess ||
              p.protocol == Protocol.trojan))
        p,
  ];

  Future<void> _tapResult(CfProbeResult result) async {
    final targets = _applicable;
    final host = _host.text.trim().isEmpty
        ? 'www.cloudflare.com'
        : _host.text.trim();
    final picked = await showModalBottomSheet<Object>(
      context: context,
      // Build 2092 (item 44): the app's sheet surface and
      // radius, scroll-controlled like the other sheets.
      isScrollControlled: true,
      backgroundColor: Ember.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
      ),
      builder: (context) => SafeArea(
        // Build 2056 (audit A-H8): with many profiles the lower
        // targets were unreachable — the sheet scrolled nowhere.
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(18, 16, 18, 6),
                child: Text(AppLocalizations.of(context).emberCfScannerPageUse((result.ip).toString()), style: Ember.heading),
              ),
              // Build 2065 (item 3): the two extra apply targets.
              // Build 2074 (audit item 16): every apply-sheet
              // title/subtitle is capped with an ellipsis —
              // user config names and endpoints are unbounded.
              if (widget.aether != null)
                ListTile(
                  leading: const Icon(
                    Icons.hub_outlined,
                    color: Ember.orange,
                  ),
                  title: Text(
                    widget.aether!.isWarp
                        ? AppLocalizations.of(context).emberCfScannerPageAsTheWarpEndpoint
                        : AppLocalizations.of(context).emberCfScannerPageAsTheMasqueEndpoint,
                    style: Ember.body,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(
                    AppLocalizations.of(context).emberCfScannerPagePinsThisEngineS((result.ip).toString()),
                    style: Ember.caption,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  onTap: () => Navigator.of(context).pop('aether'),
                ),
              // Build 2095 (audit #6): this tile writes the
              // EmberWarp profile — it is labelled with the
              // slot it actually writes.
              ListTile(
                leading: const Icon(Icons.hub_outlined, color: Ember.orange),
                title: Text(
                  AppLocalizations.of(context).emberCfScannerPageAsTheEmberwarpGateway,
                  style: Ember.body,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                subtitle: Text(
                  AppLocalizations.of(context).emberCfScannerPagePinsTheEmberwarpGateway((result.ip).toString()),
                  style: Ember.caption,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                onTap: () => Navigator.of(context).pop('warp'),
              ),
              if (widget.psiphon != null)
                ListTile(
                  leading: const Icon(Icons.dns_outlined, color: Ember.orange),
                  title: Text(
                    AppLocalizations.of(context).emberCfScannerPageAsAPsiphonCdn,
                    style: Ember.body,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(
                    AppLocalizations.of(context).emberCfScannerPageSniOnThePsiphon((host).toString()),
                    style: Ember.caption,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  onTap: () => Navigator.of(context).pop('psiphon'),
                ),
              // Build 2095 (V2Ray journey audit #9): a
              // zero-config user had nothing a found IP could
              // be applied to — the sheet offered only slots
              // they may not use. Creating a config pre-filled
              // with the clean IP is always offered.
              ListTile(
                leading: const Icon(
                  Icons.add_circle_outline_rounded,
                  color: Ember.orange,
                ),
                title: Text(
                  AppLocalizations.of(context).emberCfScannerPageCreateANewConfig,
                  style: Ember.body,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                subtitle: Text(
                  AppLocalizations.of(context).emberCfScannerPageOpensTheEditorWith((result.ip).toString()),
                  style: Ember.caption,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                onTap: () => Navigator.of(context).pop('create'),
              ),
              if (targets.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 10, 18, 2),
                  child: Text(
                    AppLocalizations.of(context).emberCfScannerPageAsTheAddressOf,
                    style: Ember.caption,
                  ),
                ),
              for (final p in targets)
                ListTile(
                  // Build 2045: the name the user sees.
                  title: Text(
                    p.displayName,
                    style: Ember.body,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(
                    '${p.protocol.label} · ${p.address}:${p.port}',
                    style: Ember.caption,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  onTap: () => Navigator.of(context).pop(p),
                ),
              const SizedBox(height: 8),
            ],
          ),
        ),
      ),
    );
    if (picked == null || !mounted) return;
    if (picked == 'aether') {
      final aether = widget.aether!;
      await aether.setOptions(
        aether.options.copyWith(peer: '${result.ip}:2408'),
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context).emberCfScannerPageEndpointPinnedTo2408((aether.isWarp ? 'WARP' : 'MASQUE').toString(), (result.ip).toString()),
            ),
          ),
        );
      }
      return;
    }
    if (picked == 'create') {
      await openProfileEditor(
        context,
        xray,
        draft: Profile(
          id: newProfileId(),
          protocol: Protocol.vless,
          name: AppLocalizations.of(context).emberCfScannerPageCf((result.ip).toString()),
          address: result.ip,
        ),
      );
      return;
    }
    if (picked == 'warp') {
      xray.warpProfile.peer = '${result.ip}:2408';
      await xray.saveWarpProfile();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context).emberCfScannerPageEmberwarpGatewayPinnedTo((result.ip).toString()),
            ),
          ),
        );
      }
      return;
    }
    if (picked == 'psiphon') {
      final psiphon = widget.psiphon!;
      final next = PsiphonSettings.fromJson(psiphon.settings.toJson());
      next.cdnEdges.removeWhere((e) => e.address == result.ip && e.sni == host);
      next.cdnEdges.add(
        CdnEdge(
          address: result.ip,
          sni: host,
          provider: 'custom',
          lastMs: result.ms,
          lastOk: true,
          lastTestAtMs: DateTime.now().millisecondsSinceEpoch,
          testedIp: result.ip,
        ),
      );
      await psiphon.updateSettings(next);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(AppLocalizations.of(context).emberCfScannerPageAddedToThePsiphon((result.ip).toString())),
          ),
        );
      }
      return;
    }
    final profile = picked as Profile;
    final updated = profile.copy()..address = result.ip;
    await xray.updateProfile(updated);
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context).emberCfScannerPageNowUsesItsSni((profile.name).toString(), (result.ip).toString()),
          ),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        // 2027 (v7 audit): the shell's page treatment —
        // centered bold title, not the stock start-aligned
        // app bar the audit flagged.
        centerTitle: true,
        title: Text(
          AppLocalizations.of(context).emberCfScannerPageCloudflareCleanIp,
          style: Ember.heading.copyWith(fontSize: Ember.fontHeadline),
        ),
      ),
      body: EmberBackground(
        child: ListView(
          padding: EdgeInsets.fromLTRB(16, MediaQuery.of(context).padding.top + kToolbarHeight + 6, 16, 24),
          children: [
            MapGlass(
        blur: false,
              luminous: true,
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    AppLocalizations.of(context).emberCfScannerPageFindsCloudflareEdgeIps,
                    style: Ember.caption,
                  ),
                  const SizedBox(height: 12),
                  // 2027 (v7 audit): the SNI/HOST micro-label
                  // above the input.
                  Text(
                    AppLocalizations.of(context).emberCfScannerPageSniHost,
                    // Build 2092 (item 38): 11 sp at dim —
                    // the micro-label floor.
                    style: TextStyle(
                      fontSize: Ember.fontMicro,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 1.2,
                      color: MapUi.dim,
                    ),
                  ),
                  const SizedBox(height: 6),
                  TextField(
                    controller: _host,
                    style: Ember.body,
                    textDirection: TextDirection.ltr,
                    decoration: emberField(context, AppLocalizations.of(context).emberCfScannerPageHostSni),
                  ),
                  const SizedBox(height: 12),
                  EmberButton(
                    label: _scanning ? AppLocalizations.of(context).emberLabelStop : AppLocalizations.of(context).emberSenpaiPageScan,
                    icon: _scanning ? Icons.stop_rounded : Icons.radar_rounded,
                    onTap: () {
                      if (_scanning) {
                        setState(() => _stop = true);
                      } else {
                        unawaited(_scan());
                      }
                    },
                  ),
                  if (_scanning || _total > 0) ...[
                    const SizedBox(height: 12),
                    LinearProgressIndicator(
                      value: _total > 0 ? _done / _total : null,
                      minHeight: 3,
                      backgroundColor: MapUi.line,
                      color: Ember.orange,
                    ),
                    const SizedBox(height: 6),
                    Text(
                      AppLocalizations.of(context).emberCfScannerPageProbedLine((latDigits(_done)).toString(), (latDigits(_total)).toString(), (latDigits(_found.length)).toString()),
                      style: Ember.caption,
                    ),
                  ],
                  if (_note.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text(_note, style: Ember.caption),
                  ],
                ],
              ),
            ),
            // 2027 (v7 audit): the RESULTS section always
            // exists — before the first scan it holds the
            // placeholder instead of leaving the page's lower
            // two-thirds empty.
            const SizedBox(height: 12),
            MapGlass(
        blur: false,
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    AppLocalizations.of(context).emberCfScannerPageResults,
                    // Build 2092 (item 38): dim, not faint.
                    style: TextStyle(
                      fontSize: Ember.fontMicro,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 1.2,
                      color: MapUi.dim,
                    ),
                  ),
                  const SizedBox(height: 8),
                  if (_found.isEmpty)
                    Text(
                      _total > 0 && !_scanning
                          ? AppLocalizations.of(context).emberCfScannerPageNoAnsweringEdgesOn
                          : AppLocalizations.of(context).emberCfScannerPageNoEdgeIpsTested,
                      style: Ember.caption,
                    )
                  else ...[
                    Text(
                      AppLocalizations.of(context).emberCfScannerPageTapOneToUse,
                      style: Ember.caption,
                    ),
                    const SizedBox(height: 8),
                    for (final r in _found)
                      InkWell(
                        onTap: () => unawaited(_tapResult(r)),
                        borderRadius: BorderRadius.circular(10),
                        child: Padding(
                          // Build 2092 (item 44): the result
                          // rows reach the 48 dp floor.
                          padding: const EdgeInsets.symmetric(
                            horizontal: 4,
                            vertical: 15,
                          ),
                          child: Row(
                            children: [
                              const Icon(
                                Icons.cloud_done_rounded,
                                size: 17,
                                color: MapUi.dim,
                              ),
                              const SizedBox(width: 10),
                              Expanded(child: Text(r.ip, style: Ember.body)),
                              Text(
                                '${latDigits(r.ms)} ms',
                                style: TextStyle(
                                  fontSize: Ember.fontBody,
                                  fontWeight: FontWeight.w700,
                                  color: mapPingColor(r.ms),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
