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

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../arena/arena_clean_ip.dart';
import '../../arena/arena_engine.dart';
import '../../arena/arena_measurer.dart';
import '../../arena/arena_models.dart';
import '../../arena/arena_race_client.dart';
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
    this.raceClient,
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

  /// Build 2180: the Kotlin race client (injected for tests so
  /// the page never touches the platform channel in a widget
  /// test; defaults to the real `ArenaRaceClient`).
  final ArenaRaceClient? raceClient;

  @override
  State<ArenaPage> createState() => _ArenaPageState();
}

class _ArenaPageState extends State<ArenaPage> {
  late final CloudAccounts _accounts;
  late final PanelCandidatesFetcher _fetcher;
  late final ArenaMeasurer _measurer;
  late final ArenaStore _store;
  // Build 2180: the race engine is Kotlin now (`ArenaRacePlugin` on
  // `com.ralysnd.ember/arena-race`); the page is UI-only and polls
  // the race state. The Dart `ArenaEngine` is no longer constructed
  // here (its files stay for the test suite — see
  // build2180-copy-log.md §7).
  late final ArenaRaceClient _raceClient;
  Timer? _pollTimer;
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

  /// Build 2183 (W-REVIEWFIX L-3/L-4): the staleness
  /// survey's last snapshot — the store ids the survey
  /// says are behind, for the account it ran for. Filled
  /// when the page opens (donor shape: refresh at screen
  /// open) and reused by [_run] for the prep confirm; a
  /// survey that never landed leaves this empty, and the
  /// confirm then surveys on the spot instead of listing
  /// a stale answer.
  Set<String> _surveyBehind = {};
  String _surveyAccountId = '';
  bool _surveyDone = false;

  /// Panel code → Kotlin store id (see
  /// `ArenaStoreCatalog.ENTRIES` / `ArenaPanels.storeId`):
  /// the survey rows arrive keyed by store id, the lineup
  /// by panel code.
  static const Map<String, String> _panelCodeToStoreId = {
    'BPB': 'bpb',
    'EDG': 'edg',
    'NHN': 'nahan',
    'MLM': 'studio',
    'SPD': 'spider',
    'NTR': 'netra',
    'GZG': 'gozargah',
    'NVA': 'nova',
  };

  @override
  void initState() {
    super.initState();
    _accounts = widget.accounts ?? CloudAccounts();
    _fetcher = widget.fetcher ?? PanelCandidatesFetcher();
    _measurer = widget.measurer ??
        XrayArenaMeasurer(widget.xray?.settings ?? XraySettings());
    _store = widget.store ?? ArenaStore();
    _raceClient = widget.raceClient ?? ArenaRaceClient();
    _loadHistory();
    // Build 2183 (W-REVIEWFIX L-4): the staleness survey
    // starts when the page opens — the donor refreshes at
    // screen open, so the prep confirm below can list
    // planned UPDATEs without making the user wait for a
    // survey. Fire-and-forget, bounded Kotlin-side; a
    // failure just leaves the snapshot empty.
    unawaited(_refreshSurveyEarly());
  }

  Future<void> _refreshSurveyEarly() async {
    try {
      final accounts = await _accounts.load();
      if (accounts.isEmpty) return;
      final rows = await _raceClient.refresh(account: accounts.first);
      if (!mounted) return;
      _surveyBehind = {
        for (final r in rows)
          if (r.behind) r.storeId,
      };
      _surveyAccountId = accounts.first.accountId;
      _surveyDone = true;
    } catch (_) {}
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
      // Build 2180: the install still needs the tap (the donor's
      // one confirmation) — but the installer is Kotlin now
      // (`ArenaEngine.prepare` + the deploy-all-first loop below),
      // so the dialog no longer depends on the retired Dart
      // installer seam. `widget.installer` is kept for constructor
      // compatibility only; the race never calls it.
      final missing = arenaPanelLineup
          .where((p) => !installedIds.contains(p.code))
          .toList();
      // Build 2183 (W-REVIEWFIX L-3/L-4): the planned UPDATEs
      // — installed panels the staleness survey says are
      // behind, which Kotlin's `prepare()` will redeploy
      // when the race starts. The survey ran when the page
      // opened; if it has not landed for THIS account yet,
      // survey now (bounded Kotlin-side) instead of
      // confirming from a stale or empty snapshot. A survey
      // failure leaves the list empty — the race then runs
      // on the live versions, never a false UPDATE.
      if (!(_surveyDone && _surveyAccountId == account.accountId)) {
        try {
          final rows = await _raceClient.refresh(account: account);
          _surveyBehind = {
            for (final r in rows)
              if (r.behind) r.storeId,
          };
          _surveyAccountId = account.accountId;
          _surveyDone = true;
        } catch (_) {}
      }
      final behind = (_surveyDone &&
              _surveyAccountId == account.accountId)
          ? _surveyBehind
          : const <String>{};
      final updates = arenaPanelLineup
          .where(
            (p) =>
                installedIds.contains(p.code) &&
                behind.contains(_panelCodeToStoreId[p.code]),
          )
          .toList();
      if (missing.isNotEmpty || updates.isNotEmpty) {
        if (!mounted) return;
        final go = await _confirmPrep(missing, updates);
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
      // Build 2180: deploy-all first — every missing panel is deployed
      // through the Kotlin full deployer before the race starts, so a
      // panel never enters the race on a stale or out-of-band worker.
      // A failed deploy does not block the race: the panel stays in
      // and Kotlin's prepare() still tries its gateway install.
      var raceAccount = account;
      final socksPort = _liveSocksPort();
      for (final p in missing) {
        final deployed = await _raceClient.deploy(
          raceAccount,
          p.code,
          socksPort: socksPort,
        );
        if (deployed.account != null) {
          raceAccount = deployed.account!;
          await _accounts.update(raceAccount).catchError((_) => false);
        }
      }
      _account = raceAccount;
      // The family verdict the last race measured, for the Kotlin
      // CfFamily seed (restores the donor's preferV6 inside choose).
      final verdict = await _store.familyVerdict(network).catchError(
            (_) => (v4: null, v6: null),
          );
      // Candidate URIs + one full test config per URI, per panel —
      // the race measures through the configs Dart built, so the
      // Kotlin measurer never needs a JSON builder of its own. A
      // URI with no test config is dropped (it could not be
      // measured anyway); the Kotlin side falls back to its live
      // candidates() call for a panel with no seeded URIs at all.
      final panelsArg = <Map<String, dynamic>>[];
      String? sampleUri;
      String? sampleTestConfig;
      for (final p in arenaPanelLineup) {
        final got = await _fetcher.fetch(raceAccount, p.code).catchError(
              (_) => PanelCandidates(
                code: p.code,
                name: p.name,
                links: const [],
                reason: 'Could not fetch configs.',
              ),
            );
        final uris = <String>[];
        final testConfigs = <String>[];
        for (final uri in got.links) {
          final cfg = (_measurer is XrayArenaMeasurer)
              ? _measurer.testConfig(uri)
              : null;
          if (cfg == null) continue;
          uris.add(uri);
          testConfigs.add(cfg);
        }
        panelsArg.add({
          'code': p.code,
          'name': p.name,
          'uris': uris,
          'testConfigs': testConfigs,
          'workerBroken': got.workerBroken,
        });
        sampleUri ??= uris.isNotEmpty ? uris.first : null;
        sampleTestConfig ??= testConfigs.isNotEmpty ? testConfigs.first : null;
      }
      if (!mounted) return;
      setState(() => _starting = false);
      final mode = _fullRace ? ArenaMode.full : ArenaMode.quick;
      final ack = await _raceClient.start(
        account: raceAccount,
        mode: mode.name,
        network: network,
        lastWinner: lastWinner,
        familyV4: verdict.v4,
        familyV6: verdict.v6,
        includeV6: includeV6,
        preferV6: preferV6,
        panels: panelsArg,
        sampleUri: sampleUri,
        sampleTestConfig: sampleTestConfig,
        // FIX-2 (B-R3): the archive slot is empty — the Senpai
        // archive source was a Dart change from the cancelled
        // path and is reverted, so no Dart scanner archive feeds
        // the pool; Kotlin's GroupManager archive stays empty and
        // the pool is last winner + extra + fresh sample (2179
        // shape). The `archive` channel arg itself stays: it is
        // COPY's contract (`ArenaRaceClient.start`, required).
        archive: const [],
        socksPort: socksPort,
      );
      if (ack['accepted'] != true) {
        // Build 2183 (W-REVIEWFIX L-5): a cancel during the
        // arenaStart survey ends the start with
        // `accepted: false` — that is the user's Stop, not
        // a failure, so no error line is shown for it.
        if (_userCancelled) {
          if (mounted) {
            setState(() => _starting = false);
          }
          return;
        }
        if (mounted) {
          setState(() => _error = 'The race did not start.');
        }
        return;
      }
      // Poll the Kotlin race until it is done.
      final session = await _pollRace(mode, network);
      if (!mounted) return;
      if (session == null) {
        // Build 2178: the engine's own failure used to die here
        // in silence — `start` returns null on its error path and
        // the page showed nothing, so a race that failed looked
        // exactly like a race that never ran. The real error goes
        // on the screen now (a user Stop is the only quiet case).
        if (!_userCancelled) {
          setState(() {
            _error = _state.error ??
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

  /// Build 2180: poll the Kotlin race until it is done. On done,
  /// the family verdict and the clean-IP winner are recorded for
  /// the next race, and the account Kotlin left behind is merged
  /// and persisted. Returns the session, or null on a stop/error.
  Future<ArenaSession?> _pollRace(ArenaMode mode, String network) async {
    final done = Completer<ArenaSession?>();
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(
      const Duration(milliseconds: 750),
      (timer) async {
        if (!mounted) {
          timer.cancel();
          if (!done.isCompleted) done.complete(null);
          return;
        }
        ArenaRaceClientState s;
        try {
          s = await _raceClient.state();
        } catch (_) {
          return; // transient channel error — keep polling
        }
        if (!mounted) {
          timer.cancel();
          if (!done.isCompleted) done.complete(null);
          return;
        }
        setState(() => _state = s.toRaceState(mode));
        if (!s.running) {
          timer.cancel();
          _pollTimer = null;
          if (s.familyV4 != null || s.familyV6 != null) {
            await _store
                .recordFamily(network, v4: s.familyV4, v6: s.familyV6)
                .catchError((_) {});
          }
          final ip = s.cleanIp?.ip;
          if (ip != null && ip.isNotEmpty) {
            await _store.remember(network, ip).catchError((_) {});
          }
          final echo = s.account;
          final current = _account;
          if (echo != null && current != null) {
            final merged = ArenaRaceClient.mergeAccount(current, echo);
            _account = merged;
            await _accounts.update(merged).catchError((_) => false);
          }
          if (!done.isCompleted) done.complete(s.session);
        }
      },
    );
    return done.future;
  }

  /// The live tunnel's SOCKS port (0 = no tunnel): the Kotlin
  /// deploy/fetch legs go through it when it is up, direct
  /// otherwise (see `CfTunnel` / `UpdateNet.tunnelProxy` stub).
  int _liveSocksPort() {
    final xray = widget.xray;
    if (xray == null) return 0;
    try {
      return xray.state.running ? xray.settings.socksPort : 0;
    } catch (_) {
      return 0;
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _pollTimer = null;
    super.dispose();
  }

  /// Build 2179: the donor's one confirmation (`ArenaScreen`
  /// `Confirm`): the prep plan for this race — which panels the
  /// race will install — before anything is deployed. Installed
  /// panels are Ready and are not listed; nothing deploys
  /// without the tap on "Prepare and start".
  /// Build 2183 (W-REVIEWFIX L-3): planned UPDATE redeploys
  /// are listed too — installed panels the staleness survey
  /// says are behind, which Kotlin's `prepare()` redeploys
  /// when the race starts. The dialog now opens when there
  /// is anything to install OR update, not only installs.
  Future<bool?> _confirmPrep(
    List<({String code, String name})> missing, [
    List<({String code, String name})> updates = const [],
  ]) {
    return showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Preparation', style: Ember.heading),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              missing.isNotEmpty
                  ? 'For this race, the race will install:'
                  : 'For this race, the race will update:',
              style: Ember.body,
            ),
            const SizedBox(height: 8),
            for (final p in missing)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 2),
                child: Text('${p.name} — Install', style: Ember.body),
              ),
            if (updates.isNotEmpty) ...[
              if (missing.isNotEmpty) const SizedBox(height: 8),
              if (missing.isNotEmpty)
                Text(
                  'And update:',
                  style: Ember.body,
                ),
              if (missing.isNotEmpty) const SizedBox(height: 8),
              for (final p in updates)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 2),
                  child: Text('${p.name} — Update', style: Ember.body),
                ),
            ],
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
    _pollTimer?.cancel();
    _pollTimer = null;
    _raceClient.stop().catchError((_) {});
  }

  /// Build 2179: redeploy one broken-worker's panel, only when
  /// the user taps its lane button. The redeploy re-uploads the
  /// current bundle with the Kotlin full deployer and rebinds the
  /// panel's bindings (reused — the panel's users and data
  /// stay); nothing is deleted, nothing deploys on its own.
  /// Build 2180: a Studio-managed MLM is NO LONGER refused here
  /// — the Kotlin `MlmDeployer` delegates to
  /// `StudioDeployer.install` (donor behaviour), where the Dart
  /// deployer could not.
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

  /// Build 2180: the redeploy is the Kotlin full deployer now
  /// (`arenaDeploy` — re-uploads the current bundle WITH the
  /// bindings). Same return contract (`String?` error, null on
  /// success); the updated account is merged and persisted.
  Future<String?> _defaultRedeploy(
    CloudAccount account,
    String code,
  ) async {
    final deployed = await _raceClient.deploy(
      account,
      code,
      socksPort: _liveSocksPort(),
    );
    if (deployed.error != null) return deployed.error;
    final updated = deployed.account;
    if (updated != null) {
      _account = updated;
      await _accounts.update(updated).catchError((_) => false);
    }
    return null;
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
