/// Build 2177: the panel race screen — Ember's own face
/// (clean-room: no donor UI is copied) over the ported Arena
/// engine (`lib/arena/`).
///
/// What it does, in order:
///   1. Takes the selected account's panels — all eight,
///      installing the missing ones in the prep phase after
///      confirmation (donor `ArenaEngine.plan` / `prepare`) —
///      and races them on ONE clean IP — the donor's
///      «میدان کانفیگ» rule:
///      the race compares panels, not the addresses each one
///      hands out.
///   2. Shows every lane live (qualify → latency → reach, plus
///      speed + stability in a Full race) and the ranked
///      standings with the winner on top.
///   3. Offers the winner: saved as a profile, selected and
///      connected (donor "Connect the winner") when the page was
///      opened with the controller; copied to the clipboard when
///      it was not.
///
/// Diagnosis ONLY in the sense the Doctor is: user-initiated,
/// nothing runs on page open, nothing learned here changes a
/// connection until the user taps the winner button. No telemetry,
/// no activity logging; the store keeps only panel ids, timings
/// and the one winning IP.
///
/// WIRING (coordinator: this page is new, nothing below edits a
/// shared file — wire it in during integration):
///   1. `lib/ui/ember/cloudflare_page.dart` — add an optional
///      `XrayController? xray` to `openCloudflarePage` /
///      `CloudflarePage`, and after the Doctor `_section`
///      (the `_row` with `onTap: () => openCfDoctorPage(context)`),
///      add:
///        _section('Panel race', [
///          _row(context, 'Panel race',
///              'Every panel on one clean IP — the best one wins.',
///              onTap: () => openArenaPage(context, xray: widget.xray)),
///        ]),
///      plus `import 'arena_page.dart';`.
///   2. `lib/ui/ember/warp_settings_page.dart:428` — the Settings
///      row already has the controller: change the call to
///      `openCloudflarePage(context, xray: widget.xray)`.
///   3. `lib/ui/ember/aether_pages.dart:787` — the `_CloudflareCard`
///      there has no controller in scope; leave the call as-is.
///      The Arena page opened from there degrades to "Copy winner
///      config" instead of "Save winner & connect".
///
/// Build 2179: a lane whose panel answered HTTP 500 shows the
/// panel's own error words and offers a redeploy of that panel
/// (MLM / Nahan, through the 2178 deployers) — the redeploy is
/// user-tapped, rebinds the panel's D1 database, deletes nothing.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../arena/arena_clean_ip.dart';
import '../../arena/arena_engine.dart';
import '../../arena/arena_measurer.dart';
import '../../arena/arena_models.dart';
import '../../arena/arena_store.dart';
import '../../arena/panel_candidates.dart';
import '../../cloudflare/cloud_account.dart';
import '../../cloudflare/cloud_accounts.dart';
import '../../cloudflare/cloudflare_http.dart';
import '../../cloudflare/deployers.dart';
import '../../warp/warp_learning_runtime.dart';
import '../../xray/link_parser.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import 'ember_theme.dart';

Future<void> openArenaPage(
  BuildContext context, {
  XrayController? xray,
}) =>
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (context) => ArenaPage(
          xray: xray,
          installer: _deployerInstaller(
            CloudAccounts(),
            DefaultAssetBundle.of(context).loadString,
          ),
        ),
      ),
    );

/// The 2178 deployer that installs panel [code] as a full panel,
/// or null when no deployer exists (never a fake install).
PanelDeployer? arenaPanelDeployerFor(String code) {
  switch (code) {
    case 'BPB':
      return BpbDeployer();
    case 'EDG':
      return EdgDeployer();
    case 'NHN':
      return NahanPanelDeployer();
    case 'MLM':
      return MlmPanelDeployer();
    case 'SPD':
      return SpiderPanelDeployer();
    case 'NTR':
      return NetraPanelDeployer();
    case 'GZG':
      return GozargahPanelDeployer();
    case 'NVA':
      return NovaPanelDeployer();
    default:
      return null;
  }
}

/// The race's prep installer: the donor's `ArenaPanel.install`
/// as a FULL panel install through the 2178 deployers. The
/// gateway row the donor prefers for a panel that is not a full
/// panel yet (`EdgeGateway.deploy` for BPB, `connectPanel` for
/// the rest) has no Dart client, so such a panel is installed
/// as a full panel instead. Returns the failure's words (null
/// on success) and the saved account, so the race fetches
/// against the new worker URL. Nothing here runs on page open —
/// only the prep phase, after the user confirms it.
ArenaPanelInstaller _deployerInstaller(
  CloudAccounts accounts,
  Future<String> Function(String path) loadAsset,
) =>
    (account, code, onStep) async {
      final deployer = arenaPanelDeployerFor(code);
      if (deployer == null) {
        return (error: 'No installer for $code.', account: null);
      }
      CloudAccount? saved;
      try {
        await deployer.deploy(
          DeployerContext(
            account: account,
            saveAccount: (a) async {
              saved = a;
              await accounts.update(a);
            },
            loadAsset: loadAsset,
          ),
        );
        return (error: null, account: saved ?? account);
      } on CloudflareApiException catch (e) {
        return (error: e.message, account: null);
      } catch (e) {
        return (error: e.toString(), account: null);
      }
    };

class ArenaPage extends StatefulWidget {
  const ArenaPage({
    super.key,
    this.xray,
    this.accounts,
    this.fetcher,
    this.measurer,
    this.store,
    this.networkKey,
    this.redeployPanel,
    this.hasIpv6Route,
    this.installer,
    this.chooseCleanIp,
  });

  /// The live controller when the caller has one. Without it the
  /// race still runs, but the winner can only be copied, not
  /// saved and connected.
  final XrayController? xray;

  /// Injected for tests; the page builds the real ones by default.
  final CloudAccounts? accounts;
  final PanelCandidatesFetcher? fetcher;
  final ArenaMeasurer? measurer;
  final ArenaStore? store;

  /// Injected for tests; the page redeploys a broken worker
  /// through the 2178 deployers by default (build 2179: a panel
  /// whose worker answered HTTP 500 is offered a redeploy on its
  /// lane, never silently redeployed). Returns null on success,
  /// the error to show on failure.
  final Future<String?> Function(CloudAccount account, String code)?
      redeployPanel;

  /// The network key for the run (defaults to the tree's own
  /// `WarpLearningRuntime.networkKey()`; 'unknown' when it throws).
  final Future<String> Function()? networkKey;

  /// Build 2179: injected for tests; the IPv6-route check the
  /// clean-IP pool uses (defaults to
  /// `ArenaCleanIp.hasIpv6RouteCached` — the donor's
  /// `CfFamily.hasIpv6RouteCached`). A line with no v6 route
  /// samples IPv4 only, exactly as the donor does.
  final Future<bool> Function()? hasIpv6Route;

  /// Build 2179: the prep installer, injected for tests; the
  /// production page builds the deployer installer in
  /// `openArenaPage`. Null means no prep installs: missing
  /// panels show as OUT lanes with their real reason instead of
  /// being installed — the 2178 behaviour.
  final ArenaPanelInstaller? installer;

  /// Build 2179: the clean-IP chooser, injected for tests; the
  /// production page uses the real `ArenaCleanIp.choose` sweep.
  /// Without this seam a page test that races a working panel
  /// runs the live sweep (minutes of real TCP probes) instead
  /// of the race — the first widget test here hung 6:54 on it
  /// before the seam existed.
  final CleanIpChooser? chooseCleanIp;

  @override
  State<ArenaPage> createState() => _ArenaPageState();
}

class _ArenaPageState extends State<ArenaPage> {
  late final CloudAccounts _accounts;
  late final PanelCandidatesFetcher _fetcher;
  late final ArenaMeasurer _measurer;
  late final ArenaStore _store;
  ArenaEngine? _engine;
  ArenaRaceState _state = const ArenaRaceState();
  ArenaSession? _session;
  CloudAccount? _account;
  String? _lastWinner;
  String? _error;
  bool _fullRace = false;
  bool _starting = false;
  bool _connecting = false;
  bool _userCancelled = false;
  bool _winnerSaved = false;
  bool _copied = false;
  String? _connectError;

  /// Build 2179: redeploy state per panel code — the panels
  /// whose deployed worker answered HTTP 500 (MLM, Nahan).
  final Set<String> _redeploying = {};
  final Set<String> _redeployed = {};
  final Map<String, String> _redeployErrors = {};

  /// The panels the race can redeploy from a lane (their 2178
  /// deployers re-upload the current bundle and rebind the
  /// panel's D1 database, reused — nothing is deleted). Every
  /// panel whose fetch can answer HTTP 500 is here except Edge:
  /// Edge builds its links locally and cannot 500 (review L-4 —
  /// Spider / Gozargah / Nova gained the 500 surfacing in 2179,
  /// BPB / Netra already had it).
  static const Set<String> _redeployablePanels = {
    'MLM',
    'NHN',
    'BPB',
    'NTR',
    'SPD',
    'GZG',
    'NVA',
  };

  @override
  void initState() {
    super.initState();
    _accounts = widget.accounts ?? CloudAccounts();
    _fetcher = widget.fetcher ?? PanelCandidatesFetcher();
    _measurer = widget.measurer ??
        XrayArenaMeasurer(widget.xray?.settings ?? XraySettings());
    _store = widget.store ?? ArenaStore();
    _loadHistory();
  }

  Future<void> _loadHistory() async {
    try {
      final history = await _store.history();
      if (!mounted || history.isEmpty) return;
      setState(() {
        _lastWinner = history.first.board.winner;
      });
    } catch (_) {}
  }

  Future<void> _run() async {
    if (_state.running || _starting) return;
    setState(() {
      _starting = true;
      _session = null;
      _error = null;
      _userCancelled = false;
      _winnerSaved = false;
      _copied = false;
      _connectError = null;
      _redeploying.clear();
      _redeployed.clear();
      _redeployErrors.clear();
    });
    try {
      final network = await (widget.networkKey?.call() ??
              WarpLearningRuntime().networkKey())
          .catchError((_) => 'unknown');
      List<CloudAccount> accounts = [];
      try {
        accounts = await _accounts.load();
      } catch (_) {}
      if (accounts.isEmpty) {
        if (mounted) {
          setState(() {
            _starting = false;
            _error = 'No Cloudflare account — add one on the '
                'Cloudflare page first.';
          });
        }
        return;
      }
      final account = accounts.first;
      _account = account;
      // Build 2179: the race's list is the local record plus the
      // shared registry's live records — a panel another app
      // installed on this account races too. The donor races ALL
      // (`ArenaPanels.ALL`): a panel that is not installed is NOT
      // skipped, it is installed in the prep phase after the
      // user confirms it — never silently, never faked.
      final installed = await _fetcher.installedAsync(account);
      final installedIds = installed.map((p) => p.code).toSet();
      final installer = widget.installer;
      final missing = arenaPanelLineup
          .where((p) => !installedIds.contains(p.code))
          .toList();
      if (installer != null && missing.isNotEmpty) {
        if (!mounted) return;
        final go = await _confirmPrep(missing);
        if (go != true) {
          if (mounted) {
            setState(() => _starting = false);
          }
          return;
        }
      }
      final lastWinner = await _store.lastWinner(network).catchError(
            (_) => null,
          );
      // Build 2179: the clean-IP pool is BOTH families when this
      // line has an IPv6 route (donor `CfFamily` — IPv4 alone
      // cannot hold on a line where it carries no tunnel data),
      // and IPv6 goes first when the stored verdict says IPv4
      // is dead here and IPv6 alive. Whatever the real test
      // learns about the families is recorded for the next race.
      final includeV6 =
          await (widget.hasIpv6Route?.call() ??
                  ArenaCleanIp.hasIpv6RouteCached())
              .catchError((_) => false);
      final preferV6 = await _store.preferV6(network).catchError(
            (_) => false,
          );
      // Build 2179: the real sweep, used unless a test injected
      // its own chooser.
      Future<CleanIpPick?> defaultChooseCleanIp({
        required String sampleUri,
        required List<String> extra,
        String? lastWinner,
        void Function(String step)? onStep,
      }) =>
          ArenaCleanIp.choose(
        sampleUri: sampleUri,
        extra: extra,
        lastWinner: lastWinner,
        measure: _measurer.measure,
        speed: _measurer.speed,
        tcpOpen: (ip) => _measurer.tcpOpen(
          ip,
          443,
          timeoutMs: ArenaCleanIp.tcpTimeoutMs,
        ),
        onStep: onStep,
        includeV6: includeV6,
        preferV6: preferV6,
        onFamilyVerdict: ({required bool? v4, required bool? v6}) {
          _store.recordFamily(network, v4: v4, v6: v6);
        },
      );
      final engine = ArenaEngine(
        fetcher: _fetcher,
        measurer: _measurer,
        installer: installer,
        chooseCleanIp: widget.chooseCleanIp ?? defaultChooseCleanIp,
        onState: (s) {
          if (mounted) setState(() => _state = s);
        },
      );
      _engine = engine;
      if (!mounted) return;
      setState(() => _starting = false);
      final session = await engine.start(
        account: account,
        panels: arenaPanelLineup,
        installedIds: installedIds,
        mode: _fullRace ? ArenaMode.full : ArenaMode.quick,
        network: ArenaNetwork(kind: network),
        lastWinner: lastWinner,
        rememberCleanIp: (ip) => _store.remember(network, ip),
      );
      if (!mounted) return;
      if (session == null) {
        // Build 2178: the engine's own failure used to die here
        // in silence — `start` returns null on its error path and
        // the page showed nothing, so a race that failed looked
        // exactly like a race that never ran. The real error goes
        // on the screen now (a user Stop is the only quiet case).
        if (!_userCancelled) {
          setState(() {
            _error = engine.state.error ??
                'The race ended with no result — no panel produced '
                    'a result.';
          });
        }
        return;
      }
      await _store.add(session);
      final history = await _store.history().catchError(
            (_) => <ArenaSession>[],
          );
      if (!mounted) return;
      setState(() {
        _session = session;
        if (history.isNotEmpty) {
          _lastWinner = history.first.board.winner;
        }
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _starting = false;
          _error = 'The race failed: $e';
        });
      }
    }
  }

  /// Build 2179: the donor's one confirmation (`ArenaScreen`
  /// `Confirm`): the prep plan for this race — which panels the
  /// race will install — before anything is deployed. Installed
  /// panels are Ready and are not listed; nothing deploys
  /// without the tap on "Prepare and start".
  Future<bool?> _confirmPrep(
    List<({String code, String name})> missing,
  ) {
    return showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Preparation', style: Ember.heading),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'For this race, the race will install:',
              style: Ember.body,
            ),
            const SizedBox(height: 8),
            for (final p in missing)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 2),
                child: Text('${p.name} — Install', style: Ember.body),
              ),
            const SizedBox(height: 8),
            Text(
              'Everything goes on your own Cloudflare account. '
              'A panel that fails to install sits out and the '
              'others go on.',
              style: Ember.caption,
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Prepare and start'),
          ),
        ],
      ),
    );
  }

  void _stop() {
    _userCancelled = true;
    _engine?.cancel();
  }

  /// Build 2179: redeploy one broken-worker's panel, only when
  /// the user taps its lane button. The redeploy re-uploads the
  /// current bundle with the fixed 2178 deployer and rebinds the
  /// panel's D1 database (reused — the panel's users and data
  /// stay); nothing is deleted, nothing deploys on its own. A
  /// Studio-managed MLM refuses here on purpose (the deployer
  /// throws: deploy it from Studio, not here).
  Future<void> _redeploy(String code) async {
    final account = _account;
    if (account == null || _redeploying.contains(code)) return;
    setState(() {
      _redeploying.add(code);
      _redeployErrors.remove(code);
    });
    final error = await (widget.redeployPanel?.call(account, code) ??
        _defaultRedeploy(account, code));
    if (!mounted) return;
    setState(() {
      _redeploying.remove(code);
      if (error == null) {
        _redeployed.add(code);
      } else {
        _redeployErrors[code] = error;
      }
    });
  }

  Future<String?> _defaultRedeploy(
    CloudAccount account,
    String code,
  ) async {
    final PanelDeployer? deployer = switch (code) {
      'MLM' => MlmPanelDeployer(),
      'NHN' => NahanPanelDeployer(),
      'BPB' => BpbDeployer(),
      'NTR' => NetraPanelDeployer(),
      'SPD' => SpiderPanelDeployer(),
      'GZG' => GozargahPanelDeployer(),
      'NVA' => NovaPanelDeployer(),
      _ => null,
    };
    if (deployer == null) {
      return 'This panel cannot be redeployed from here.';
    }
    try {
      final ctx = DeployerContext(
        account: account,
        saveAccount: (a) => _accounts.update(a),
        loadAsset: (path) =>
            DefaultAssetBundle.of(context).loadString(path),
      );
      await deployer.deploy(ctx);
      return null;
    } on CloudflareApiException catch (e) {
      return e.message;
    } catch (e) {
      return e.toString();
    }
  }

  ArenaEntry? get _winnerEntry {
    final session = _session;
    if (session == null) return null;
    final winner = session.board.winner;
    if (winner == null) return null;
    for (final e in session.entries) {
      if (e.panelId == winner) return e;
    }
    return null;
  }

  Future<void> _connectWinner() async {
    final xray = widget.xray;
    final winner = _winnerEntry;
    if (winner == null || winner.uri == null || _connecting) return;
    setState(() {
      _connecting = true;
      _connectError = null;
    });
    try {
      final profile = parseLink(winner.uri!);
      if (profile == null) {
        throw StateError('The winner config did not parse.');
      }
      if (xray == null) {
        await Clipboard.setData(ClipboardData(text: winner.uri!));
        if (mounted) {
          setState(() {
            _connecting = false;
            _copied = true;
          });
        }
        return;
      }
      final exists = xray.profiles.any((p) => p.id == profile.id);
      if (exists) {
        await xray.updateProfile(profile);
      } else {
        await xray.addProfile(profile);
      }
      xray.selectedProfileId = profile.id;
      await xray.connect();
      if (mounted) {
        setState(() {
          _connecting = false;
          _winnerSaved = true;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _connecting = false;
          _connectError = '$e';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final running = _state.running || _starting;
    final session = _session;
    return Scaffold(
      appBar: AppBar(
        title: Text('Panel race', style: Ember.heading),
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
            Text(
              'Every installed panel, one clean IP, measured for real. '
              'The race compares panels — not the addresses each one '
              'hands out — and the best one wins.',
              style: Ember.body,
            ),
            if (_lastWinner != null) ...[
              const SizedBox(height: 6),
              Text(
                'Last winner: ${arenaPanelName(_lastWinner!)}',
                style: Ember.caption,
              ),
            ],
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: Text(
                    _fullRace
                        ? 'Full race: adds speed and stability rounds.'
                        : 'Quick race: qualify, latency and reach.',
                    style: Ember.body,
                  ),
                ),
                Switch(
                  value: _fullRace,
                  activeThumbColor: Ember.orange,
                  onChanged: running
                      ? null
                      : (v) => setState(() => _fullRace = v),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                FilledButton(
                  onPressed: running ? null : _run,
                  child: const Text('Run the race'),
                ),
                const SizedBox(width: 8),
                OutlinedButton(
                  onPressed: _state.running ? _stop : null,
                  child: const Text('Stop'),
                ),
              ],
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Text(_error!, style: Ember.body),
            ],
            if (running) ...[
              const SizedBox(height: 12),
              LinearProgressIndicator(value: _state.progress),
              const SizedBox(height: 6),
              Text(
                '${_phaseName(_state.phase)} · '
                '${(_state.progress * 100).round()}%',
                style: Ember.caption,
              ),
              if (_state.cleanNote != null) ...[
                const SizedBox(height: 4),
                Text(_state.cleanNote!, style: Ember.caption),
              ],
            ],
            if (_state.lanes.isNotEmpty) ...[
              const SizedBox(height: 18),
              Text('Lanes', style: Ember.heading),
              const SizedBox(height: 8),
              for (final lane in _state.lanes) _laneCard(lane),
            ],
            if (session != null) ...[
              const SizedBox(height: 18),
              _results(session),
            ],
          ],
        ),
      ),
    );
  }

  Widget _laneCard(ArenaLaneState lane) {
    final e = lane.entry;
    final numbers = <String>[
      if (e.qualifyMs != null) 'Q ${e.qualifyMs}ms',
      if (e.latencyMedian != null) 'Lat ${e.latencyMedian}ms',
      if (e.reachMs != null) 'Reach ${e.reachMs}ms',
      if (e.mbps != null) '${e.mbps!.toStringAsFixed(1)} Mbit/s',
      if (e.stabilitySuccess != null)
        'Up ${(e.stabilitySuccess! * 100).round()}%',
    ];
    final isWinner = _session?.board.winner == lane.panelId;
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: Ember.field,
        borderRadius: BorderRadius.circular(Ember.radiusControl),
        border: Border.all(
          color: isWinner ? Ember.orange : MapUi.line,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '${lane.name}${isWinner ? ' — Winner' : ''}',
                  style: Ember.body,
                ),
              ),
              Text(_laneName(lane.lane), style: Ember.caption),
            ],
          ),
          if (lane.note != null) ...[
            const SizedBox(height: 2),
            Text(lane.note!, style: Ember.caption),
          ],
          if (e.fail != null) ...[
            const SizedBox(height: 2),
            Text(e.fail!.label, style: Ember.caption),
          ],
          if (e.failDetail != null && e.failDetail != lane.note) ...[
            const SizedBox(height: 2),
            Text(e.failDetail!, style: Ember.caption),
          ],
          // Build 2179: a lane whose worker answered HTTP 500 is
          // not a dead end — its deployed worker is broken (no D1
          // binding / stale deploy), and the fix is a redeploy
          // the user taps here. Never silent, never a delete.
          if (e.workerBroken &&
              _redeployablePanels.contains(lane.panelId)) ...[
            const SizedBox(height: 8),
            if (_redeployed.contains(lane.panelId))
              Text(
                'Redeployed — run the race again.',
                style: Ember.caption,
              )
            else
              OutlinedButton(
                onPressed: (_state.running ||
                        _starting ||
                        _redeploying.contains(lane.panelId))
                    ? null
                    : () => _redeploy(lane.panelId),
                child: Text(
                  _redeploying.contains(lane.panelId)
                      ? 'Redeploying…'
                      : 'Redeploy ${lane.name}',
                ),
              ),
            if (_redeployErrors[lane.panelId] != null) ...[
              const SizedBox(height: 2),
              Text(_redeployErrors[lane.panelId]!, style: Ember.caption),
            ],
          ],
          if (numbers.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(numbers.join(' · '), style: Ember.caption),
          ],
        ],
      ),
    );
  }

  Widget _results(ArenaSession session) {
    final board = session.board;
    final winner = _winnerEntry;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Results', style: Ember.heading),
        const SizedBox(height: 8),
        if (session.cleanIp != null)
          Text(
            'Raced on one clean IP: ${session.cleanIp}',
            style: Ember.caption,
          )
        else
          Text(
            'No clean IP held steady; each panel raced on its own address.',
            style: Ember.caption,
          ),
        const SizedBox(height: 12),
        if (winner != null) ...[
          Container(
            padding: const EdgeInsets.symmetric(
              horizontal: 14,
              vertical: 12,
            ),
            decoration: BoxDecoration(
              color: Ember.field,
              borderRadius: BorderRadius.circular(Ember.radiusControl),
              border: Border.all(color: Ember.orange),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Best panel: ${winner.name}',
                  style: Ember.heading,
                ),
                const SizedBox(height: 4),
                Text(
                  'Score ${(board.standings.first.total).round()} / 100'
                  '${winner.latencyMedian != null ? ' · median ${winner.latencyMedian}ms' : ''}'
                  '${winner.mbps != null ? ' · ${winner.mbps!.toStringAsFixed(1)} Mbit/s' : ''}',
                  style: Ember.body,
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              FilledButton(
                onPressed: _connecting ? null : _connectWinner,
                child: Text(
                  widget.xray == null
                      ? 'Copy winner config'
                      : _connecting
                          ? 'Connecting…'
                          : 'Save winner & connect',
                ),
              ),
              if (_winnerSaved) ...[
                const SizedBox(width: 8),
                Text('Saved & connected', style: Ember.caption),
              ],
              if (_copied) ...[
                const SizedBox(width: 8),
                Text('Copied', style: Ember.caption),
              ],
            ],
          ),
          if (_connectError != null) ...[
            const SizedBox(height: 6),
            Text(_connectError!, style: Ember.caption),
          ],
          const SizedBox(height: 12),
        ] else ...[
          Text(
            'No winner — no panel finished the race.',
            style: Ember.body,
          ),
          const SizedBox(height: 12),
        ],
        for (final standing in board.standings)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 2),
            child: Text(
              '${arenaPanelName(standing.panelId)}: '
              '${standing.total.round()} / 100',
              style: Ember.body,
            ),
          ),
        if (board.categories.isNotEmpty) ...[
          const SizedBox(height: 8),
          for (final entry in board.categories.entries)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 2),
              child: Text(
                '${entry.key.label}: ${arenaPanelName(entry.value)}',
                style: Ember.caption,
              ),
            ),
        ],
      ],
    );
  }

  String _phaseName(ArenaPhase phase) {
    switch (phase) {
      case ArenaPhase.idle:
        return 'Idle';
      case ArenaPhase.preparing:
        return 'Preparing';
      case ArenaPhase.configs:
        return 'Getting configs';
      case ArenaPhase.cleanIp:
        return 'Clean IP';
      case ArenaPhase.qualify:
        return 'Qualifying';
      case ArenaPhase.latency:
        return 'Latency';
      case ArenaPhase.reach:
        return 'Reach';
      case ArenaPhase.speed:
        return 'Speed';
      case ArenaPhase.stability:
        return 'Stability';
      case ArenaPhase.done:
        return 'Done';
    }
  }

  String _laneName(ArenaLane lane) {
    switch (lane) {
      case ArenaLane.waiting:
        return 'Waiting';
      case ArenaLane.pit:
        return 'Installing';
      case ArenaLane.ready:
        return 'Ready';
      case ArenaLane.racing:
        return 'Racing';
      case ArenaLane.out:
        return 'Out';
      case ArenaLane.finished:
        return 'Finished';
    }
  }
}
