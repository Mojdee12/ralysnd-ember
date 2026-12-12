/// The DPI Strategy Lab page (build 2107; design:
/// ~/workspace/ember-app/dpi-lab-design.md).
///
/// A wizard over the shaping layer: pick one of your V2Ray
/// configs, run discovery, and the Lab tests each evasion
/// strategy with quick probes through throwaway cores on
/// THIS network — the same requests the app's own delay test
/// makes. The quick probes and the endurance hold only
/// pre-filter: a strategy is confirmed only by the real
/// check — YouTube loading through the strategy's own
/// throwaway core (build 2192; no VPN opens, no session is
/// borrowed). The winner can be remembered per
/// network; later connects on that network dial it first.
///
/// Honesty rules the page keeps: a strategy that answers and
/// then freezes is labelled exactly that and is never offered
/// as a winner; every verdict shows its measured evidence;
/// discovery never touches a live session and never opens
/// the VPN (throwaway cores only); and configs the Lab cannot shape or grade —
/// WireGuard, Hysteria2, QUIC and sidecar-engine configs —
/// are not listed, with the reason stated.

import 'dart:async';

import '../../l10n/app_localizations.dart';

import 'package:flutter/material.dart';

import '../../xray/dpi_lab.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import 'ember_format.dart';
import 'ember_theme.dart';
// Batch 5: the map_widgets import retired with the last
// MapGlass on this page — MapUi lives in ember_theme.dart.
import 'senpai_page.dart';

class DpiLabPage extends StatefulWidget {
  const DpiLabPage({super.key, required this.xray, this.initialProfileId});

  final XrayController xray;

  /// The config to preselect — set when the page is opened
  /// from the failed-connect offer on Home.
  final String? initialProfileId;

  @override
  State<DpiLabPage> createState() => _DpiLabPageState();
}

class _DpiLabPageState extends State<DpiLabPage> {
  String _profileId = '';
  bool _running = false;
  bool _stop = false;
  bool _stopping = false;

  /// The last run ended because the user stopped it — the
  /// no-winner card says so instead of presenting a partial
  /// run as a completed negative result.
  bool _stoppedRun = false;

  /// The fingerprint the current win was filed under (the
  /// Forget controls clear the winner card's caption when
  /// they remove exactly this win).
  String _filedFp = '';

  /// A Remember / Connect-now action is in flight: both
  /// buttons disable, so a double-tap cannot double-pop the
  /// navigator or race two connects (build 2107,
  /// verification iteration 1).
  bool _acting = false;

  /// The profile the current results were measured on,
  /// captured at Run time — the picker selection can be
  /// deleted mid-run, and the winner card must still act on
  /// the config that was actually tested.
  Profile? _runProfile;

  List<DpiLabResult> _results = [];

  /// Build 2192: ONE filed-pick state. Up to 2191
  /// _remembered + _pickedId could contradict each other
  /// and Connect-now silently re-filed the winner over a
  /// hand pick. Now the filed candidate id is the single
  /// fact: the winner card's Remembered state and the
  /// row's Your-pick mark both derive from it, and
  /// Connect-now honours it.
  String _filedId = '';

  /// Build 2192: display order frozen at Run time; rows
  /// never jump under the owner's thumb mid-run. One
  /// reorder by ping happens when the run ends.
  List<String> _frozenOrderIds = [];

  /// The label of the candidate the last run solo-tested
  /// (build 2168, adversarial fix): null after a full sweep.
  /// The no-winner card reads it, so a solo run that found
  /// no traffic is never phrased as a verdict on strategies
  /// the run never probed.
  String? _soloRunLabel;

  /// The candidate ids the current (or last) run tests, in
  /// probe order (build 2120): the full candidate list
  /// minus the owner's unticked set, captured at Run time —
  /// the rows derive "Testing…" / "Waiting" / "Not in this
  /// run" from it, and a stopped run is judged against its
  /// length, not the full list's.
  List<String> _runOrder = [];

  /// The network label the win was actually filed under
  /// (returned by the controller), not the live fingerprint
  /// read at display time.
  String _filedLabel = '';

  /// A strategy-feed check is in flight (build 2114), and
  /// the user-ready line its last run produced.
  bool _updatingStrategies = false;
  String _strategyNote = '';

  XrayController get xray => widget.xray;

  List<Profile> get _eligible => [
    for (final p in xray.profiles)
      if (dpiLabEligible(p)) p,
  ];

  Profile? get _selectedProfile {
    for (final p in _eligible) {
      if (p.id == _profileId) return p;
    }
    return null;
  }

  @override
  void initState() {
    super.initState();
    final initial = widget.initialProfileId ?? '';
    if (initial.isNotEmpty && _eligible.any((p) => p.id == initial)) {
      _profileId = initial;
    } else if (xray.selected != null && dpiLabEligible(xray.selected!)) {
      _profileId = xray.selected!.id;
    } else if (_eligible.isNotEmpty) {
      _profileId = _eligible.first.id;
    }
    // The network label (and any memory application) keys on
    // the fingerprint — make sure it is fresh for this page.
    xray.refreshNetworkFingerprint().then((_) {
      if (mounted) setState(() {});
    });
    // Persist any stale-win eviction the list below performs
    // in memory (verification iteration 2).
    unawaited(xray.pruneDpiLabMemory());
  }

  @override
  void dispose() {
    _stop = true;
    super.dispose();
  }

  Future<void> _pickProfile() async {
    // Build 2148 (FIX 7, class 6 — the owner's Mozilla
    // Locations defect class): this config picker was a
    // shrink-wrapped bottom sheet — a chooser opening at
    // half height over the page. It is a pushed FULL page
    // now, the same rows and the same result, with a BACK
    // header in the 2148 navigation model.
    final picked = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (pageContext) => Scaffold(
          backgroundColor: Ember.bg,
          body: EmberBackground(
            // Build 2149 (audit A48-02): the short band, as
            // the main Lab page below.
            bandShort: true,
            child: SafeArea(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(8, 10, 16, 4),
                    child: Row(
                      children: [
                        IconButton(
                          icon: const Icon(
                            Icons.arrow_back_rounded,
                            color: Ember.orange,
                          ),
                          tooltip: AppLocalizations.of(context).emberLabelBack,
                          onPressed: () => Navigator.of(pageContext).pop(),
                        ),
                        Text(
                          AppLocalizations.of(context)
                              .emberDpiLabPageChooseAConfig,
                          style: Ember.title.copyWith(color: Ember.text),
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    child: ListView(
                      children: [
                        for (final p in _eligible)
                          ListTile(
                            leading: Icon(
                              p.id == _profileId
                                  ? Icons.radio_button_checked_rounded
                                  : Icons.radio_button_unchecked_rounded,
                              color: Ember.orange,
                              size: 19,
                            ),
                            title: Text(
                              p.displayName,
                              style: Ember.body.copyWith(color: Ember.text),
                            ),
                            subtitle: Text(
                              '${p.protocol.label} · ${p.address}:${p.port}',
                              style: Ember.caption,
                            ),
                            onTap: () => Navigator.of(pageContext).pop(p.id),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    // Build 2192: re-picking the same config is a no-op —
    // it used to discard the results on screen.
    if (picked != null && picked != _profileId && mounted) {
      setState(() {
        _profileId = picked;
        _results = [];
        _soloRunLabel = null;
        _runOrder = [];
        _frozenOrderIds = [];
        _filedId = '';
        _runProfile = null;
        _filedLabel = '';
        _filedFp = '';
      });
    }
  }

  /// The profile the candidate rows describe (build 2168):
  /// the measured one once a run exists, else the selected
  /// one — the same derivation the view's labProfile uses,
  /// so the select-all/none and solo actions act on the
  /// list actually on screen.
  Profile? get _labProfile => (_running || _results.isNotEmpty)
      ? (_runProfile ?? _selectedProfile)
      : (_selectedProfile ?? _runProfile);

  void _selectAllStrategies() {
    // Defence in depth (2168 adversarial fix): the view
    // already disables these while a run or action is in
    // flight; the state re-checks, like the controller
    // re-checks the Lab gate below its own callers.
    if (_running || _acting) return;
    unawaited(xray.selectAllDpiLabCandidates());
  }

  void _selectNoStrategies() {
    if (_running || _acting) return;
    final p = _labProfile;
    if (p != null) unawaited(xray.selectNoDpiLabCandidates(p));
  }

  Future<void> _run() async {
    final p = _selectedProfile;
    if (p == null || _running) return;
    // Build 2120: the run tests the ticked subset only.
    // The Run button is disabled at zero ticked, so an
    // empty order here is only a race with an untick —
    // refuse quietly rather than starting a run that
    // tests nothing and reads as "did not start".
    final order = [
      for (final c in dpiLabCandidatesFor(p))
        if (!xray.dpiLabSweepExcluded.contains(c.id)) c.id,
    ];
    if (order.isEmpty) return;
    await _startRun(p, order);
  }

  /// Build 2168: test ONE strategy — the owner's per-row
  /// action. The run goes through the same controller path
  /// with a run-scoped exclusion override; the persisted
  /// tick selection is untouched, so the ticks on screen
  /// are exactly what they were when the solo run ends.
  Future<void> _runSolo(DpiLabCandidate candidate) async {
    final p = _labProfile;
    if (p == null || _running || _acting) return;
    await _startRun(p, [candidate.id], soloCandidateId: candidate.id);
  }

  Future<void> _startRun(
    Profile p,
    List<String> order, {
    String? soloCandidateId,
  }) async {
    setState(() {
      _running = true;
      _stop = false;
      _stopping = false;
      _stoppedRun = false;
      _soloRunLabel = soloCandidateId == null
          ? null
          : dpiLabCandidateById(soloCandidateId)?.label;
      _runProfile = p;
      _runOrder = order;
      // Build 2192: freeze the display order for the run.
      _frozenOrderIds = [
        for (final c in dpiLabOrderedCandidates(
          candidates: dpiLabCandidatesFor(p),
          fresh: const [],
          saved: xray.dpiLabSavedFor(p.id),
        ))
          c.id,
      ];
      _results = [];
      _filedId = '';
      _filedLabel = '';
      _filedFp = '';
    });
    try {
      final results = await xray.runDpiLab(
        p,
        soloCandidateId: soloCandidateId,
        onResult: (r) {
          if (mounted) setState(() => _results = [..._results, r]);
        },
        isCancelled: () => _stop,
      );
      if (mounted) {
        setState(() {
          _results = results;
          // "Stopped" means the stop actually truncated the
          // run — a stop pressed during the final candidate
          // leaves a complete result set (iteration 4).
          // Build 2120: completeness is judged against the
          // run's own ticked subset, not the full list.
          // Build 2190: a user connect cancelling the run
          // is a stopped run too — the untested strategies
          // are not-run, never failed. LC-6: a cancel
          // during the final real check keeps the full
          // result count with an unverified (never-ran)
          // grade — that is a stopped run too, not a
          // complete one.
          // LC2-6: a begin-abort/begin-failed phase is
          // incomplete too — unverified grades from a
          // phase that never opened must not read as a
          // completed run.
          // LC3-3: derived from the grades too — a begin
          // throw or every check could-not-run leaves
          // unverified grades with no winner and no
          // refused flag; that run is not complete either.
          _stoppedRun =
              ((_stop ||
                      xray.dpiLabRunCancelledByConnect ||
                      xray.dpiLabRealPhaseRefused) &&
                  (results.length < _runOrder.length ||
                      results.any(
                        (r) => r.verdict == DpiLabVerdict.unverified,
                      ))) ||
              (results.any((r) => r.verdict == DpiLabVerdict.unverified) &&
                  !results.any((r) => r.verdict == DpiLabVerdict.works));
        });
        // An empty result set means either the user stopped
        // before the first probe landed, or the controller
        // refused the run — the Lab is off, or a previous
        // page's run is still finishing (verification
        // iterations 3–4).
        if (results.isEmpty) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                _stop
                    ? AppLocalizations.of(context)
                          .emberDpiLabPageTheRunWasStopped
                    : AppLocalizations.of(context).emberDpiLabPageTheRunDidNot,
              ),
            ),
          );
        }
      }
    } catch (_) {
      // The run is the controller's to journal; the page must
      // never wedge in the running state on a throw
      // (verification iteration 2).
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context).emberDpiLabPageTheLabRunCould,
            ),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _running = false;
          _stopping = false;
        });
      }
    }
  }

  /// Remembers the winner; returns true only when a win was
  /// actually recorded, and says so when it was not — the
  /// page never announces a remember that silently no-oped.
  Future<bool> _remember() async {
    final p = _runProfile ?? _selectedProfile;
    final winner = dpiLabWinner(_results);
    if (p == null || winner == null || _acting) return false;
    setState(() => _acting = true);
    String fp;
    try {
      fp = await xray.rememberDpiLabWin(p, winner);
    } catch (_) {
      // A failed save must not wedge the page's buttons or
      // surface as an unhandled async error (verification
      // iteration 2).
      if (mounted) {
        setState(() => _acting = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context).emberDpiLabPageTheWinnerCouldNot,
            ),
          ),
        );
      }
      return false;
    }
    if (!mounted) return fp.isNotEmpty;
    setState(() => _acting = false);
    if (fp.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context).emberDpiLabPageNothingWasRememberedThe,
          ),
        ),
      );
      return false;
    }
    setState(() {
      _filedId = winner.candidate.id;
      _filedLabel = dpiLabNetworkLabel(fp);
      _filedFp = fp;
    });
    return true;
  }

  /// Files [r] as this network's strategy at the owner's
  /// explicit pick (build 2115): any result that ANSWERED
  /// can be picked — not only the confirmed winner — during
  /// the run or after it. The controller's gate still
  /// refuses a blocked result (it never answered), and the
  /// row keeps its honest verdict label either way: a pick
  /// is the owner's decision, never a re-labelled win.
  Future<void> _pickManually(
    DpiLabResult r, {
    String? measuredNetworkFp,
    int? measuredMs,
  }) async {
    final p = _runProfile ?? _selectedProfile;
    if (p == null || _acting) return;
    if (!dpiLabCanRemember(r, manual: true)) return;
    setState(() => _acting = true);
    String fp;
    try {
      fp = await xray.rememberDpiLabWin(
        p,
        r,
        manual: true,
        measuredNetworkFp: measuredNetworkFp,
        measuredMs: measuredMs,
      );
    } catch (_) {
      if (mounted) {
        setState(() => _acting = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context).emberDpiLabPageThatPickCouldNot,
            ),
          ),
        );
      }
      return;
    }
    if (!mounted) return;
    setState(() => _acting = false);
    if (fp.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context).emberDpiLabPageNothingWasFiledThe,
          ),
        ),
      );
      return;
    }
    setState(() {
      _filedId = r.candidate.id;
      _filedLabel = dpiLabNetworkLabel(fp);
      _filedFp = fp;
    });
  }

  Future<void> _connectNow() async {
    if ((dpiLabWinner(_results) == null && _filedId.isEmpty) || _acting) {
      return;
    }
    // The connect target must be a config that still exists
    // in the list: the tested object can outlive its entry
    // (deleted mid-run), and connect() acts on the SELECTION
    // — dialing through a detached object would silently
    // connect whatever the selection falls back to
    // (verification iteration 2). Remembering a win for a
    // deleted config stays fine (a win is a property of the
    // network); connecting it does not.
    final p = _selectedProfile;
    if (p == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context).emberDpiLabPageThatConfigIsNo,
          ),
        ),
      );
      return;
    }
    // An already-remembered win is not re-remembered: a
    // re-record would re-stamp the trust window with the tap
    // time and duplicate the journal line, for a win whose
    // evidence age runs from its measurement (verification
    // iteration 3).
    // Build 2192: a filed hand pick is honoured — Connect
    // never silently re-files the winner over it. Only an
    // unfiled winner is remembered here.
    if (_filedId.isEmpty && !await _remember()) return;
    if (!mounted) return;
    // Adversarial M1 r5: filed pick must match current
    // network, else it would dial stock as honoured.
    await xray.refreshNetworkFingerprint();
    if (!mounted) return;
    if (_filedId.isNotEmpty &&
        (_filedFp.isEmpty || _filedFp != xray.networkFp)) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context).emberDpiLabPageBlockedUseThis,
          ),
        ),
      );
      return;
    }
    // A connect or switch already in flight owns the core —
    // never race a second one against it.
    if (xray.connecting || xray.switchingProfileId != null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context).emberDpiLabPageAConnectionIsAlready,
          ),
        ),
      );
      return;
    }
    // A paused session is held, not ended: it is invisible
    // to the running checks below (and its engine flags are
    // derived from running), so it is named here rather than
    // misrouted into a fresh connect (iteration 3).
    if (xray.state.paused) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context).emberDpiLabPageASessionIsPaused,
          ),
        ),
      );
      return;
    }
    if (xray.state.running) {
      // "This config is the session" is judged by the
      // CONNECTED profile id, never by the selection fallback
      // chain, which can name the selected config for a
      // session that belongs to another engine entirely —
      // and never for a WARP/AWG session: sessionProfile
      // masks WARP outright, and an AWG session's connected
      // id can be refilled from the selection at adoption,
      // so the explicit engine guards below are load-bearing
      // (iteration 3, comment corrected iteration 4).
      final sp = xray.sessionProfile;
      if (!xray.warpSession &&
          !xray.awgSession &&
          sp != null &&
          sp.id == p.id &&
          xray.connectedProfileId == p.id) {
        // The winner IS the live session's config: bouncing
        // it would drop a working session to re-dial the
        // same server. The remembered strategy applies from
        // the next connect.
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context)
                  .emberDpiLabPageAlreadyConnectedToThis,
            ),
          ),
        );
        return;
      }
      // select() can only switch an Xray-core session. A WARP
      // session has no connected profile for it to switch
      // (it would silently change only the selection), and a
      // WireGuard / sidecar session falls back to an
      // unmonitored reconnect whose failure nobody would
      // report — so for those, the honest move is to say so
      // (verification iteration 2).
      final xrayCoreSession =
          !xray.warpSession &&
          !xray.awgSession &&
          sp != null &&
          sp.id == xray.connectedProfileId &&
          sp.protocol != Protocol.wireguard &&
          !xray.servedViaSidecar(sp);
      if (!xrayCoreSession) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context)
                  .emberDpiLabPageAnotherEngineSessionIs,
            ),
          ),
        );
        return;
      }
      // A different Xray config is live: select() runs the
      // controller's own switch path (seamless when the
      // session can rotate, a full reconnect otherwise).
      // Calling connect() as well would race that switch
      // with a second attempt (verification iteration 1).
      xray.select(p);
      Navigator.of(context).pop();
      return;
    }
    xray.select(p);
    setState(() => _acting = true);
    try {
      await xray.connect();
    } catch (_) {
      // The failure is the controller's to journal; the user
      // gets a visible word here instead of an unhandled
      // async error and a silent page (verification
      // iteration 1 — every sibling entry point reports).
      if (mounted) {
        setState(() => _acting = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context).emberDpiLabPageConnectFailed(
                (xray.lastError ??
                        AppLocalizations.of(context)
                            .emberDpiLabPageSeeDiagnostics)
                    .toString(),
              ),
            ),
          ),
        );
      }
      return;
    }
    // A user-cancelled attempt returns from connect()
    // normally (the controller swallows the cancellation) —
    // the page must not pop as if it succeeded when no
    // session is actually up (verification iteration 3).
    if (mounted && !xray.state.running) {
      setState(() => _acting = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context)
                .emberDpiLabPageTheConnectionWasCancelled,
          ),
        ),
      );
      return;
    }
    if (mounted) Navigator.of(context).pop();
  }

  Future<void> _checkStrategyUpdates() async {
    setState(() {
      _updatingStrategies = true;
      _strategyNote = '';
    });
    final note = await xray.refreshDpiStrategies();
    if (!mounted) return;
    setState(() {
      _updatingStrategies = false;
      _strategyNote = note;
    });
  }

  @override
  // Build 2116 (B13-8, 2107-L5): the controller listening
  // follows the sibling pages' shared pattern — a
  // ListenableBuilder over the controller — instead of this
  // page's one manual addListener/setState pair.
  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: xray,
      builder: (context, _) => _LabPageView(
        xray: xray,
        results: _results,
        selectedProfile: _selectedProfile,
        runProfile: _runProfile,
        eligible: _eligible,
        running: _running,
        acting: _acting,
        stopping: _stopping,
        stoppedRun: _stoppedRun,
        soloRunLabel: _soloRunLabel,
        runOrder: _runOrder,
        pickedId: _filedId,
        remembered:
            _filedId.isNotEmpty &&
            _filedId == dpiLabWinner(_results)?.candidate.id,
        frozenOrderIds: _frozenOrderIds,
        onExplainMessage: _explainMessage,
        filedLabel: _filedLabel,
        filedFp: _filedFp,
        updatingStrategies: _updatingStrategies,
        strategyNote: _strategyNote,
        ageLabel: _ageLabel,
        onStop: _requestStop,
        onPickProfile: _pickProfile,
        onRun: _run,
        onSelectAll: _selectAllStrategies,
        onSelectNone: _selectNoStrategies,
        onTestSolo: _runSolo,
        onConnectNow: _connectNow,
        onRemember: _remember,
        onCheckStrategyUpdates: _checkStrategyUpdates,
        onPickManually: _pickManually,
        onForgetAll: _forgetAllWins,
        onForgetWin: _forgetWin,
      ),
    );
  }

  /// Build 2145 (UI-review fix A10): the page view's stop /
  /// forget actions — the exact bodies the inline closures
  /// ran when this composition lived in a state method.
  void _requestStop() => setState(() {
    _stop = true;
    _stopping = true;
  });

  void _forgetAllWins() {
    xray.clearDpiLabMemory();
    // The winner card must not keep claiming a remember that
    // no longer exists (verification iteration 3).
    setState(() {
      _filedId = '';
      _filedLabel = '';
      _filedFp = '';
    });
  }

  /// Build 2192: a disabled/blocked tap explains itself
  /// instead of swallowing the tap silently.
  void _explainMessage(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  void _forgetWin(String key) {
    xray.forgetDpiLabWin(key);
    if (key == _filedFp) {
      setState(() {
        _filedId = '';
        _filedLabel = '';
        _filedFp = '';
      });
    }
  }

  String _ageLabel(int verifiedMs) {
    final age = DateTime.now().millisecondsSinceEpoch - verifiedMs;
    if (age < 60 * 1000)
      return AppLocalizations.of(context).emberDpiLabPageJustNow;
    if (age < 3600 * 1000)
      return AppLocalizations.of(context)
          .emberDpiLabPageMinAgo((age ~/ (60 * 1000)).toString());
    if (age < 24 * 3600 * 1000)
      return AppLocalizations.of(context)
          .emberDpiLabPageHAgo((age ~/ (3600 * 1000)).toString());
    return AppLocalizations.of(context)
        .emberDpiLabPageDAgo((age ~/ (24 * 3600 * 1000)).toString());
  }
}

/// Batch 5: the flat hairline panel — the batch-4 recipe
/// (WireGuard's session table): the quiet card fill, a
/// 1 px hairline frame, the panel radius. The Lab's one
/// framed surface (the winner call to action).
class _HairlinePanel extends StatelessWidget {
  const _HairlinePanel({required this.child, required this.padding});

  final Widget child;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: padding,
      decoration: BoxDecoration(
        color: MapUi.card,
        borderRadius: MapUi.panelBorder,
        border: Border.all(color: MapUi.line),
      ),
      child: child,
    );
  }
}

/// Build 2118 (appearance fix round): the Lab's action
/// button — a glowing glass pill (orange outline, translucent
/// ember fill, orange text) instead of the app-wide solid
/// gradient EmberButton. The samples reserve solid orange
/// fills for small status pills (ON, ACTIVE) and give page
/// actions this outlined-glass shape (the ghost pills of the
/// panel headers). Same contract as EmberButton: a null
/// [onTap] is the disabled state, drawn dimmed.
class _LabAction extends StatelessWidget {
  const _LabAction({
    required this.label,
    required this.icon,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final enabled = onTap != null;
    final color = enabled ? Ember.orange : MapUi.faint;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(999),
        child: Container(
          height: 46,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            // A mostly-opaque cool-slate fill: the first
            // builds used a translucent orange/white wash and
            // the pill's own orange glow shadow showed
            // THROUGH it, tinting the whole pill brown. The
            // ember lives in the edge, the text and the
            // (now subtler) glow — the samples' ghost pill.
            // Build 2144 (reskin): the fill is the neutral
            // charcoal panel token (was a blue-tinted slate).
            // Batch 5 (fidelity rollout): the glow and the
            // orange edge retire — the pill is the slim-bar
            // form (the Home R2 bar, the RegionHop connect
            // pill): the quiet card fill, a hairline frame,
            // the tracked word; the orange lives in the
            // glyph and the word alone.
            color: enabled ? MapUi.card : Colors.transparent,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: enabled ? MapUi.lineStrong : MapUi.line),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, size: 18, color: color),
              const SizedBox(width: 8),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: Ember.fontBody,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 1.2,
                    color: enabled ? MapUi.text : MapUi.faint,
                  ),
                  maxLines: 1,
                  softWrap: false,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The Lab page's whole body, as a widget class
/// (build 2145, UI-review fix A10 — formerly the state's
/// _buildPage method). The state passes its values and
/// callbacks down; every derivation the method computed at
/// its head is computed here from those same inputs.
class _LabPageView extends StatelessWidget {
  const _LabPageView({
    required this.xray,
    required this.results,
    required this.selectedProfile,
    required this.runProfile,
    required this.eligible,
    required this.running,
    required this.acting,
    required this.stopping,
    required this.stoppedRun,
    required this.soloRunLabel,
    required this.runOrder,
    required this.pickedId,
    required this.remembered,
    required this.frozenOrderIds,
    required this.onExplainMessage,
    required this.filedLabel,
    required this.filedFp,
    required this.updatingStrategies,
    required this.strategyNote,
    required this.ageLabel,
    required this.onStop,
    required this.onPickProfile,
    required this.onRun,
    required this.onSelectAll,
    required this.onSelectNone,
    required this.onTestSolo,
    required this.onConnectNow,
    required this.onRemember,
    required this.onCheckStrategyUpdates,
    required this.onPickManually,
    required this.onForgetAll,
    required this.onForgetWin,
  });

  final XrayController xray;
  final List<DpiLabResult> results;
  final Profile? selectedProfile;
  final Profile? runProfile;
  final List<Profile> eligible;
  final bool running;
  final bool acting;
  final bool stopping;
  final bool stoppedRun;
  final String? soloRunLabel;
  final List<String> runOrder;
  final String pickedId;
  final bool remembered;
  final List<String> frozenOrderIds;
  final void Function(String message) onExplainMessage;
  final String filedLabel;
  final String filedFp;
  final bool updatingStrategies;
  final String strategyNote;
  final String Function(int verifiedMs) ageLabel;
  final VoidCallback onStop;
  final VoidCallback onPickProfile;
  final VoidCallback onRun;
  final VoidCallback onSelectAll;
  final VoidCallback onSelectNone;
  final void Function(DpiLabCandidate candidate) onTestSolo;
  final VoidCallback onConnectNow;
  final VoidCallback onRemember;
  final VoidCallback onCheckStrategyUpdates;
  final void Function(
    DpiLabResult result, {
    String? measuredNetworkFp,
    int? measuredMs,
  })
  onPickManually;
  final VoidCallback onForgetAll;
  final void Function(String key) onForgetWin;

  @override
  Widget build(BuildContext context) {
    final profile = selectedProfile;
    final winner = dpiLabWinner(results);
    final excluded = xray.profiles.length - eligible.length;
    // Stale wins are not displayed as remembered: lookup
    // applies the trust window (and evicts) before the list
    // renders.
    final wins = <String, DpiLabWin>{
      for (final e in xray.dpiLabMemory.wins.entries)
        if (xray.dpiLabMemory.lookup(e.key) != null) e.key: e.value,
    };
    // Build 2120: the candidate list for the profile the
    // card describes (the measured one once results exist,
    // else the selected one) and how many of them are
    // ticked for a run — the Run button's count, the rows'
    // tick states and the "Testing…" derivation all read
    // these, so they can never disagree.
    final labProfile = (running || results.isNotEmpty)
        ? (runProfile ?? profile)
        : (profile ?? runProfile);
    final labCandidates = labProfile == null
        ? const <DpiLabCandidate>[]
        : dpiLabCandidatesFor(labProfile);
    final labTicked = labCandidates
        .where((c) => !xray.dpiLabSweepExcluded.contains(c.id))
        .length;
    // Build 2192: rows ordered by ping (fastest confirmed
    // first); the order is frozen while a run streams and
    // reorders once at the end.
    final orderedCandidates = labProfile == null
        ? labCandidates
        : (running && frozenOrderIds.isNotEmpty)
        ? [
            for (final id in frozenOrderIds)
              ...labCandidates.where((c) => c.id == id),
            for (final c in labCandidates)
              if (!frozenOrderIds.contains(c.id)) c,
          ]
        : dpiLabOrderedCandidates(
            candidates: labCandidates,
            fresh: results,
            saved: xray.dpiLabSavedFor(labProfile.id),
          );
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
      ),
      // Build 2147 (strict-audit F1): the banded ground.
      // Build 2149 (audit A48-02): the SHORT band — the
      // pro6-dpilab sample's band is short and faint (dots
      // in the top band only); the tall banded scrim kept
      // prose sitting on dots to ≈55% of the viewport.
      // Build 2168: the body is a CustomScrollView — the
      // candidate rows live in a SliverList.builder so
      // off-screen rows are never built (the eager ListView
      // built every row on every rebuild, which is the
      // page's weight on the owner's phone). The sections
      // above and below the rows ride SliverToBoxAdapters
      // whose stretch Columns reproduce the ListView's
      // full-width children exactly: same widgets, same
      // order, same paddings — only the rows became lazy.
      body: EmberBackground(
        bandShort: true,
        child: CustomScrollView(
          slivers: [
            SliverPadding(
              padding: EdgeInsets.fromLTRB(
                16,
                MediaQuery.of(context).padding.top + kToolbarHeight + 8,
                16,
                0,
              ),
              sliver: SliverToBoxAdapter(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // Build 2145 (composition rebuild, pro6-dpilab
                    // sample): the header completes the sample's stack —
                    // the tracked micro-label, the huge light title (the
                    // page's own title string, two-line wrap allowed),
                    // the sample's subtitle, and the target as a
                    // monospace TARGET line — the same address the
                    // config picker shows.
                    // Build 2150 (engine appearance audit E49-06): the
                    // head was still the heaviest in the app — the
                    // two-line 54 pt title stack plus its gaps pushed
                    // the first result to ≈57% of the first screen.
                    // The title steps to the stat tier (44) and fits
                    // ONE line at phone widths; the gaps tighten to
                    // the sample's rhythm. The Lab's identity — label,
                    // title string, subtitle, TARGET line, explainer —
                    // is untouched; the first result lands ≈50%.
                    Text(
                      AppLocalizations.of(context).emberDpiLabPageStrategyLab,
                      style: Ember.microLabelOrange,
                    ),
                    const SizedBox(height: 10),
                    Text(
                      AppLocalizations.of(context).emberSettingsDpiStrategyLab,
                      style: Ember.hero.copyWith(fontSize: Ember.fontStat),
                      maxLines: 1,
                    ),
                    const SizedBox(height: 8),
                    Text(
                      AppLocalizations.of(context)
                          .emberDpiLabPageTestResultsForThe,
                      style: Ember.dimStyle,
                    ),
                    if (profile != null) ...[
                      const SizedBox(height: 10),
                      Text(
                        AppLocalizations.of(context).emberDpiLabPageTarget(
                          (profile.protocol.label).toString(),
                          (profile.address).toString(),
                          (latDigits(profile.port)).toString(),
                        ),
                        style: const TextStyle(
                          fontFamily: 'monospace',
                          fontSize: Ember.fontSmall,
                          color: Ember.dim,
                        ),
                      ),
                    ],
                    const SizedBox(height: 12),
                    // Batch 5 (fidelity rollout): the Lab's glass cards
                    // retire — every section sits on the ground in the
                    // samples' open composition (tracked labels, hairline
                    // separators), the batch-4 hairline-panel precedent
                    // carried to its end. Contents and callbacks are
                    // untouched; only the containers change.
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        // Build 2147 (strict-audit F8): the intro
                        // collapses to two lines; the full text rides
                        // the info affordance beside it.
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Text(
                                AppLocalizations.of(context)
                                    .emberDpiLabPageIntroShort,
                                style: Ember.body,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            IconButton(
                              tooltip: AppLocalizations.of(context)
                                  .emberDpiLabPageAboutTheLab,
                              icon: const Icon(
                                Icons.info_outline_rounded,
                                size: 19,
                                color: Ember.dim,
                              ),
                              constraints: const BoxConstraints(
                                minWidth: 48,
                                minHeight: 48,
                              ),
                              onPressed: () => showDialog<void>(
                                context: context,
                                builder: (context) => AlertDialog(
                                  title: Text(
                                    AppLocalizations.of(context)
                                        .emberDpiLabPageAboutTheLab,
                                  ),
                                  content: Text(
                                    AppLocalizations.of(context)
                                        .emberDpiLabPageIntroFull,
                                  ),
                                  actions: [
                                    TextButton(
                                      onPressed: () =>
                                          Navigator.of(context).pop(),
                                      child: Text(
                                        AppLocalizations.of(context)
                                            .emberDpiLabPageClose,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 10),
                        Row(
                          children: [
                            const Icon(
                              Icons.wifi_rounded,
                              size: 15,
                              color: Ember.orange,
                            ),
                            const SizedBox(width: 6),
                            Text(
                              AppLocalizations.of(context)
                                  .emberDpiLabPageNetwork(
                                    (dpiLabNetworkLabel(xray.networkFp))
                                        .toString(),
                                  ),
                              style: Ember.caption,
                            ),
                          ],
                        ),
                        if (xray.state.running) ...[
                          const SizedBox(height: 6),
                          Text(
                            AppLocalizations.of(context)
                                .emberDpiLabPageASessionIsLive,
                            style: Ember.caption,
                          ),
                        ],
                        // Build 2192: the real-check phase is
                        // announced on the page — what is
                        // happening and that the VPN stays as
                        // it is (up to 2191 it borrowed the
                        // TUN invisibly and read as Ember
                        // connecting itself).
                        if (xray.dpiLabPhaseOpen) ...[
                          const SizedBox(height: 8),
                          Text(
                            AppLocalizations.of(context)
                                .emberDpiLabPageRealCheckPhase,
                            style: Ember.caption.copyWith(color: Ember.orange),
                          ),
                        ],
                        if (xray.scanRunning) ...[
                          const SizedBox(height: 6),
                          Text(
                            AppLocalizations.of(context)
                                .emberDpiLabPageABulkDelayTest,
                            style: Ember.caption,
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 14),
                    const Divider(color: Ember.line, height: 1, thickness: 1),
                    const SizedBox(height: 14),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          AppLocalizations.of(context)
                              .emberDpiLabPageConfigToTest,
                          style: Ember.microLabelOrange,
                        ),
                        const SizedBox(height: 8),
                        if (profile == null && eligible.isEmpty) ...[
                          Text(
                            AppLocalizations.of(context)
                                .emberDpiLabPageNoConfigTheLab,
                            style: Ember.body,
                          ),
                          // A run whose config was deleted mid-flight
                          // still needs its Stop control.
                          if (running) ...[
                            const SizedBox(height: 14),
                            _LabAction(
                              label: stopping
                                  ? AppLocalizations.of(context)
                                        .emberLabelStopping
                                  : AppLocalizations.of(context).emberLabelStop,
                              icon: Icons.stop_rounded,
                              onTap: stopping ? null : onStop,
                            ),
                            const SizedBox(height: 8),
                            Text(
                              AppLocalizations.of(context)
                                  .emberDpiLabPageTestsRunOneAt,
                              style: Ember.caption,
                            ),
                          ],
                        ] else ...[
                          GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            // Gated on acting too (iteration 4): a
                            // picker sheet opened during Connect-now
                            // would be the route the success pop()
                            // closes, wedging the page in acting.
                            onTap: (running || acting)
                                ? () => onExplainMessage(
                                    AppLocalizations.of(context)
                                        .emberDpiLabPageDisabledWhileRunning,
                                  )
                                : onPickProfile,
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        profile?.displayName ??
                                            AppLocalizations.of(context)
                                                .emberDpiLabPageChooseAConfig,
                                        style: Ember.body.copyWith(
                                          color: Ember.text,
                                        ),
                                      ),
                                      Text(
                                        profile != null
                                            ? '${profile.protocol.label} · '
                                                  '${profile.address}:${profile.port}'
                                            : AppLocalizations.of(
                                                context,
                                              ).emberDpiLabPageThePreviousConfigIs,
                                        style: Ember.caption,
                                      ),
                                    ],
                                  ),
                                ),
                                const Icon(
                                  Icons.unfold_more_rounded,
                                  size: 18,
                                  color: Ember.orange,
                                ),
                              ],
                            ),
                          ),
                          if (excluded > 0) ...[
                            const SizedBox(height: 8),
                            Text(
                              AppLocalizations.of(context)
                                  .emberDpiLabPageConfigNotListedWireguard(
                                    (excluded).toString(),
                                    (excluded == 1 ? '' : 's').toString(),
                                  ),
                              style: Ember.caption,
                            ),
                          ],
                          const SizedBox(height: 14),
                          if (running) ...[
                            _LabAction(
                              label: stopping
                                  ? AppLocalizations.of(context)
                                        .emberLabelStopping
                                  : AppLocalizations.of(context).emberLabelStop,
                              icon: Icons.stop_rounded,
                              onTap: stopping ? null : onStop,
                            ),
                            const SizedBox(height: 8),
                            Text(
                              AppLocalizations.of(context)
                                  .emberDpiLabPageTestsRunOneAt,
                              style: Ember.caption,
                            ),
                          ] else if (profile != null) ...[
                            // Build 2120: the run tests the ticked
                            // subset; at zero ticked there is nothing
                            // to run and the button says so by being
                            // disabled, with the caption naming why.
                            _LabAction(
                              label: AppLocalizations.of(context)
                                  .emberDpiLabPageRunDiscovery,
                              icon: Icons.science_rounded,
                              onTap: labTicked == 0 ? null : onRun,
                            ),
                            const SizedBox(height: 8),
                            Text(
                              labTicked == 0
                                  ? AppLocalizations.of(context)
                                        .emberDpiLabPageTickAtLeastOne
                                  : labTicked == labCandidates.length
                                  ? AppLocalizations.of(context)
                                        .emberDpiLabPageTestsAllStrategiesBelow(
                                          (labCandidates.length).toString(),
                                        )
                                  : AppLocalizations.of(
                                      context,
                                    ).emberDpiLabPageTestsOfStrategiesUnticked(
                                      (labTicked).toString(),
                                      (labCandidates.length).toString(),
                                    ),
                              style: Ember.caption,
                            ),
                          ],
                        ],
                      ],
                    ),
                    // Build 2120: the strategies card is shown whenever
                    // a profile is in view — before any run it carries
                    // the tick boxes and the SAVED results, so opening
                    // the Lab no longer starts from an empty list.
                    // Batch 5: an open section on the ground now.
                    if (labProfile != null) ...[
                      const SizedBox(height: 14),
                      const Divider(color: Ember.line, height: 1, thickness: 1),
                      const SizedBox(height: 14),
                      Text(
                        AppLocalizations.of(context)
                            .emberDpiLabPageStrategiesOnThisNetwork,
                        style: Ember.microLabelOrange,
                      ),
                      // Build 2149 (audit A48-03): the two
                      // explainer paragraphs move BELOW the
                      // result rows — between the section head
                      // and the first row they pushed the first
                      // result to ≈72% of the first screen; the
                      // pro6-dpilab sample puts its rows directly
                      // under the head. The copy is unchanged.
                      const SizedBox(height: 4),
                      Text(
                        AppLocalizations.of(context)
                            .emberDpiLabPageSortedByPing,
                        style: Ember.caption,
                      ),
                      const SizedBox(height: 6),
                      // Build 2168: the bulk tick actions — the
                      // per-row ticks are the fine control; these
                      // are the coarse one, so testing one strategy
                      // no longer means unticking every other row
                      // by hand. Each disables in the state it would
                      // merely repeat, and both lock with the ticks
                      // while a run or an action is in flight.
                      // Their targets are a full 48 dp tall like
                      // the tick zone (2168 adversarial fix): a
                      // caption-height target would repeat the
                      // exact defect this build exists to fix.
                      Row(
                        children: [
                          GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: (running || acting)
                                ? () => onExplainMessage(
                                    AppLocalizations.of(context)
                                        .emberDpiLabPageDisabledWhileRunning,
                                  )
                                : labTicked == labCandidates.length
                                ? null
                                : onSelectAll,
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(minHeight: 48),
                              child: Align(
                                alignment: Alignment.centerLeft,
                                widthFactor: 1,
                                child: Text(
                                  AppLocalizations.of(context)
                                      .emberDpiLabPageSelectAll,
                                  style: Ember.caption.copyWith(
                                    color:
                                        (running ||
                                            acting ||
                                            labTicked == labCandidates.length)
                                        ? Ember.faint
                                        : Ember.orange,
                                  ),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 16),
                          GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: (running || acting)
                                ? () => onExplainMessage(
                                    AppLocalizations.of(context)
                                        .emberDpiLabPageDisabledWhileRunning,
                                  )
                                : labTicked == 0
                                ? null
                                : onSelectNone,
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(minHeight: 48),
                              child: Align(
                                alignment: Alignment.centerLeft,
                                widthFactor: 1,
                                child: Text(
                                  AppLocalizations.of(context)
                                      .emberDpiLabPageSelectNone,
                                  style: Ember.caption.copyWith(
                                    color: (running || acting || labTicked == 0)
                                        ? Ember.faint
                                        : Ember.orange,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
            // Build 2168: the candidate rows — lazy. Only
            // the rows in (and near) the viewport are built;
            // a streamed result mid-run rebuilds those, not
            // the whole list.
            if (labProfile != null)
              SliverPadding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                sliver: SliverList.builder(
                  itemCount: orderedCandidates.length,
                  itemBuilder: (context, i) => _ResultRow(
                    key: ValueKey(orderedCandidates[i].id),
                    candidate: orderedCandidates[i],
                    xray: xray,
                    results: results,
                    runProfile: runProfile,
                    selectedProfile: selectedProfile,
                    running: running,
                    runOrder: runOrder,
                    acting: acting,
                    pickedId: pickedId,
                    ageLabel: ageLabel,
                    onPickManually: onPickManually,
                    onTestSolo: onTestSolo,
                    onExplainMessage: onExplainMessage,
                  ),
                ),
              ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
              sliver: SliverToBoxAdapter(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (labProfile != null) ...[
                      const SizedBox(height: 10),
                      Text(
                        AppLocalizations.of(context)
                            .emberDpiLabPageTickTheStrategiesA,
                        style: Ember.caption,
                      ),
                      const SizedBox(height: 6),
                      // Build 2127 (H1): the honest boundary of
                      // the Zapret engine rows — the userspace
                      // half of zapret is real and included; the
                      // packet-forging half is root-bound on
                      // Android and is not claimed anywhere.
                      Text(
                        AppLocalizations.of(context)
                            .emberDpiLabPageTheZapretEngineRows,
                        style: Ember.caption,
                      ),
                    ],
                    if (!running && results.isNotEmpty) ...[
                      const SizedBox(height: 14),
                      if (winner != null)
                        // Batch 5: the winner keeps a frame (it is the
                        // page's one call to action) but the frame is
                        // the flat hairline panel, glow retired.
                        _HairlinePanel(
                          padding: const EdgeInsets.all(16),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                winner.candidate.id == 's0'
                                    ? AppLocalizations.of(context)
                                          .emberDpiLabPageNoEvasionNeededHere
                                    : AppLocalizations.of(context)
                                          .emberDpiLabPageWhatWorksHere(
                                            (winner.candidate.label).toString(),
                                          ),
                                style: Ember.heading,
                              ),
                              const SizedBox(height: 6),
                              Text(
                                AppLocalizations.of(context)
                                    .emberDpiLabPageConfirmedWithAReal(
                                      (winner.candidate.detail).toString(),
                                      (winner.realMs).toString(),
                                      (winner.exitCountry.isEmpty
                                              ? ''
                                              : AppLocalizations.of(context)
                                                    .emberDpiLabPageWithExit(
                                                      (winner.exitCountry)
                                                          .toString(),
                                                    ))
                                          .toString(),
                                      (winner.ms).toString(),
                                      (winner.p0).toString(),
                                      (winner.p1).toString(),
                                      (winner.p2).toString(),
                                    ),
                                style: Ember.body,
                              ),
                              const SizedBox(height: 14),
                              if (remembered) ...[
                                Text(
                                  AppLocalizations.of(context)
                                      .emberDpiLabPageRememberedForConnectsOn(
                                        (filedLabel).toString(),
                                      ),
                                  style: Ember.caption,
                                ),
                                const SizedBox(height: 10),
                                // Remembering must not remove Connect-now
                                // (verification iteration 2): the two
                                // actions are independent, and a Connect
                                // that was deferred once must stay
                                // retryable from this card.
                                _LabAction(
                                  label: acting
                                      ? 'Working…'
                                      : AppLocalizations.of(context)
                                            .emberDpiLabPageConnectNow,
                                  icon: Icons.bolt_rounded,
                                  onTap: acting ? null : onConnectNow,
                                ),
                              ] else
                                Row(
                                  children: [
                                    Expanded(
                                      child: _LabAction(
                                        label: AppLocalizations.of(context)
                                            .emberLabelRemember,
                                        icon: Icons.bookmark_rounded,
                                        onTap: acting ? null : onRemember,
                                      ),
                                    ),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: _LabAction(
                                        label: acting
                                            ? 'Working…'
                                            : AppLocalizations.of(context)
                                                  .emberDpiLabPageConnectNow,
                                        icon: Icons.bolt_rounded,
                                        onTap: acting ? null : onConnectNow,
                                      ),
                                    ),
                                  ],
                                ),
                            ],
                          ),
                        )
                      else
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              stoppedRun
                                  ? AppLocalizations.of(context)
                                        .emberDpiLabPageRunStopped
                                  : soloRunLabel != null
                                  ? AppLocalizations.of(context)
                                        .emberDpiLabPageSoloNoTrafficHeading
                                  : AppLocalizations.of(
                                      context,
                                    ).emberDpiLabPageNoStrategyCarriedTraffic,
                              style: Ember.heading,
                            ),
                            const SizedBox(height: 6),
                            Text(
                              stoppedRun
                                  ? AppLocalizations.of(context)
                                        .emberDpiLabPageTheRunWasStopped2
                                  : soloRunLabel != null
                                  ? AppLocalizations.of(context)
                                        .emberDpiLabPageSoloNoTrafficBody(
                                          soloRunLabel!,
                                        )
                                  : AppLocalizations.of(context)
                                        .emberDpiLabPageNothingTestedHerePassed,
                              style: Ember.body,
                            ),
                          ],
                        ),
                    ],
                    if (wins.isNotEmpty) ...[
                      const SizedBox(height: 14),
                      const Divider(color: Ember.line, height: 1, thickness: 1),
                      const SizedBox(height: 14),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  AppLocalizations.of(context)
                                      .emberDpiLabPageRememberedNetworks,
                                  style: Ember.microLabelOrange,
                                ),
                              ),
                              GestureDetector(
                                behavior: HitTestBehavior.opaque,
                                // Not while a remember is in flight —
                                // the two would race (iteration 4).
                                // Build 2192: dimmed, and the tap
                                // explains instead of vanishing.
                                onTap: acting
                                    ? () => onExplainMessage(
                                        AppLocalizations.of(
                                          context,
                                        ).emberDpiLabPageDisabledWhileRunning,
                                      )
                                    : onForgetAll,
                                child: ConstrainedBox(
                                  constraints: const BoxConstraints(
                                    minHeight: 48,
                                  ),
                                  child: Align(
                                    alignment: Alignment.centerRight,
                                    widthFactor: 1,
                                    child: Text(
                                      AppLocalizations.of(context)
                                          .emberDpiLabPageForgetAll,
                                      style: Ember.caption.copyWith(
                                        color: acting
                                            ? Ember.faint
                                            : Ember.orange,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          for (final e in wins.entries)
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 5),
                              child: Row(
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          dpiLabNetworkLabel(e.key),
                                          style: Ember.body.copyWith(
                                            color: Ember.text,
                                          ),
                                        ),
                                        Text(
                                          AppLocalizations.of(
                                            context,
                                          ).emberDpiLabPageCandidateLine(
                                            (dpiLabCandidateById(
                                                      e.value.candidateId,
                                                    )?.label ??
                                                    e.value.candidateId)
                                                .toString(),
                                            (e.value.ms).toString(),
                                            (e.value.profileName).toString(),
                                            (ageLabel(e.value.verifiedMs))
                                                .toString(),
                                          ),
                                          style: Ember.caption,
                                        ),
                                      ],
                                    ),
                                  ),
                                  GestureDetector(
                                    behavior: HitTestBehavior.opaque,
                                    onTap: acting
                                        ? () => onExplainMessage(
                                            AppLocalizations.of(
                                              context,
                                            ).emberDpiLabPageDisabledWhileRunning,
                                          )
                                        : () => onForgetWin(e.key),
                                    child: const SizedBox(
                                      width: 48,
                                      height: 48,
                                      child: Icon(
                                        Icons.delete_outline_rounded,
                                        size: 18,
                                        color: Ember.dim,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                    ],
                    const SizedBox(height: 14),
                    const Divider(color: Ember.line, height: 1, thickness: 1),
                    const SizedBox(height: 14),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          AppLocalizations.of(context)
                              .emberDpiLabPageStrategyUpdates,
                          style: Ember.microLabelOrange,
                        ),
                        const SizedBox(height: 6),
                        Text(
                          // Build 2119 (audit F-17): the empty state
                          // trimmed from 196 chars; the installed
                          // branch keeps its count + age and drops
                          // the repeated Lab-on qualification to one
                          // short clause.
                          xray.dpiRemoteStrategies.isEmpty
                              ? AppLocalizations.of(
                                  context,
                                ).emberDpiLabPageNoCommunityStrategiesInstalled
                              : AppLocalizations.of(
                                  context,
                                ).emberDpiLabPageCommunityStrategInstalledListed(
                                  (xray.dpiRemoteStrategies.length).toString(),
                                  (xray.dpiRemoteStrategies.length == 1
                                          ? 'y'
                                          : 'ies')
                                      .toString(),
                                  (xray.dpiRemoteUpdatedMs > 0
                                          ? AppLocalizations.of(context)
                                                .emberDpiLabPageUpdatedSuffix(
                                                  (ageLabel(
                                                    xray.dpiRemoteUpdatedMs,
                                                  )).toString(),
                                                )
                                          : '')
                                      .toString(),
                                ),
                          style: Ember.body,
                        ),
                        for (final s in xray.dpiRemoteStrategies) ...[
                          const SizedBox(height: 8),
                          Text(
                            s.candidate.label,
                            style: Ember.body.copyWith(color: Ember.text),
                          ),
                          if (s.candidate.detail.isNotEmpty)
                            Text(s.candidate.detail, style: Ember.caption),
                        ],
                        const SizedBox(height: 12),
                        _LabAction(
                          label: updatingStrategies
                              ? 'Checking…'
                              : AppLocalizations.of(context)
                                    .emberInfoCheckUpdates,
                          icon: Icons.cloud_download_rounded,
                          // Adversarial H3: replacing the
                          // strategy registry mid-run would
                          // re-grade held candidates as stock.
                          onTap: (updatingStrategies || running)
                              ? () => onExplainMessage(
                                  AppLocalizations.of(context)
                                      .emberDpiLabPageDisabledWhileRunning,
                                )
                              : onCheckStrategyUpdates,
                        ),
                        if (strategyNote.isNotEmpty) ...[
                          const SizedBox(height: 8),
                          Text(strategyNote, style: Ember.caption),
                        ],
                      ],
                    ),
                    const SizedBox(height: 14),
                    // Build 2129 (Leg 3): the Senpai scanner — a
                    // discovery tool in the Lab family, behind its
                    // own default-OFF toggle (the page itself carries
                    // the switch; Settings → DPI Strategy Lab does
                    // too). The Lab's opt-in gates reaching this page
                    // at all.
                    // Batch 5: an open section on the ground, like the
                    // rest of the page.
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          AppLocalizations.of(context)
                              .emberSettingsSenpaiScanner,
                          style: Ember.microLabelOrange,
                        ),
                        const SizedBox(height: 6),
                        Text(
                          AppLocalizations.of(context)
                              .emberDpiLabPageFindWorkingEndpointsOn,
                          style: Ember.body,
                        ),
                        const SizedBox(height: 12),
                        _LabAction(
                          label: AppLocalizations.of(context)
                              .emberSettingsOpenTheSenpaiScanner,
                          icon: Icons.radar_rounded,
                          onTap: running
                              ? () => onExplainMessage(
                                  AppLocalizations.of(context)
                                      .emberDpiLabPageDisabledWhileRunning,
                                )
                              : () => Navigator.of(context).push(
                                  MaterialPageRoute(
                                    builder: (_) => SenpaiPage(xray: xray),
                                  ),
                                ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Build 2166: one verdict's display line — a pure function
/// of the verdict and its evidence. Build 2192: answered
/// non-works rows show their labelled quick-test ms (the
/// ordering evidence), and a real-check failure names its
/// stage. The works number is still the real check's own
/// [realMs], never the quick test's [ms].
String _verdictLine(
  DpiLabVerdict v,
  int ms,
  int realMs,
  String realError,
  AppLocalizations l,
) {
  final base = switch (v) {
    DpiLabVerdict.works =>
      realMs >= 0
          ? l.emberDpiLabPageWorksMs((realMs).toString())
          : l.emberLabelWorks,
    DpiLabVerdict.realFailed =>
      realError.isEmpty
          ? l.emberDpiLabPageFailedTheRealCheck
          : l.emberDpiLabPageRealFailedStage(realError),
    DpiLabVerdict.unverified => l.emberDpiLabPageAnsweredTheRealCheck,
    DpiLabVerdict.freezes => l.emberDpiLabPageAnswersThenTheSession,
    DpiLabVerdict.unconfirmed => l.emberDpiLabPageAnswersConfirmationCouldNot,
    DpiLabVerdict.blocked => l.emberIranPages2147Blocked,
  };
  if (v != DpiLabVerdict.works && v != DpiLabVerdict.blocked && ms > 0) {
    return '$base · ${l.emberDpiLabPageQuickMs(ms.toString())}';
  }
  return base;
}

/// One candidate's result row.
/// Build 2192 (owner verdict on 2191 — selection broken):
/// the checkbox ALONE ticks/unticks (48 dp target); tapping
/// the row body SELECTS (files) an answered strategy, and a
/// blocked row explains why it cannot be used. Up to 2191
/// the label sat inside the tick zone, so tapping a result
/// to select it unticked it instead. "Use this" is a
/// reserved 48 dp slot on every row.
class _ResultRow extends StatelessWidget {
  const _ResultRow({
    super.key,
    required this.candidate,
    required this.xray,
    required this.results,
    required this.runProfile,
    required this.selectedProfile,
    required this.running,
    required this.runOrder,
    required this.acting,
    required this.pickedId,
    required this.ageLabel,
    required this.onPickManually,
    required this.onTestSolo,
    required this.onExplainMessage,
  });

  final DpiLabCandidate candidate;
  final XrayController xray;
  final List<DpiLabResult> results;
  final Profile? runProfile;
  final Profile? selectedProfile;
  final bool running;
  final List<String> runOrder;
  final bool acting;
  final String pickedId;
  final String Function(int verifiedMs) ageLabel;
  final void Function(
    DpiLabResult result, {
    String? measuredNetworkFp,
    int? measuredMs,
  })
  onPickManually;
  final void Function(DpiLabCandidate candidate) onTestSolo;
  final void Function(String message) onExplainMessage;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    DpiLabResult? result;
    for (final r in results) {
      if (r.candidate.id == candidate.id) result = r;
    }
    final rowProfile = runProfile ?? selectedProfile;
    final saved = (result == null && rowProfile != null)
        ? xray.dpiLabSavedFor(rowProfile.id)[candidate.id]
        : null;
    // Build 2192: live phase from the controller's progress,
    // never guessed from result absence. A saved verdict
    // never masks Testing/Waiting/held/real-checking.
    final progressId = xray.dpiLabProgressCandidateId;
    final progressPhase = xray.dpiLabProgressPhase;
    final testing =
        running &&
        result == null &&
        progressId == candidate.id &&
        progressPhase == 'probing';
    final realChecking =
        running &&
        result == null &&
        progressId == candidate.id &&
        progressPhase == 'real-check';
    final held =
        running &&
        result == null &&
        xray.dpiLabHeldCandidateIds.contains(candidate.id) &&
        !realChecking;
    final waiting =
        running &&
        result == null &&
        !testing &&
        !held &&
        !realChecking &&
        runOrder.contains(candidate.id);
    final notInRun =
        running &&
        result == null &&
        !testing &&
        !held &&
        !realChecking &&
        !waiting;
    final livePhase = testing || held || realChecking || waiting || notInRun;
    final shown = result ?? (livePhase ? null : saved?.toResult());
    final isWinner =
        result != null && dpiLabWinner(results)?.candidate.id == candidate.id;
    final excluded = xray.dpiLabSweepExcluded.contains(candidate.id);
    final (icon, color) = switch (shown?.verdict) {
      DpiLabVerdict.works => (Icons.check_circle_rounded, Ember.green),
      DpiLabVerdict.freezes => (Icons.pause_circle_rounded, Ember.warn),
      DpiLabVerdict.unconfirmed => (Icons.help_rounded, Ember.warn),
      DpiLabVerdict.realFailed => (Icons.cancel_rounded, Ember.red),
      DpiLabVerdict.unverified => (Icons.help_rounded, Ember.warn),
      DpiLabVerdict.blocked => (Icons.cancel_rounded, Ember.red),
      null => (
        (testing || realChecking)
            ? Icons.hourglass_top_rounded
            : held
            ? Icons.hourglass_bottom_rounded
            : Icons.circle_outlined,
        (testing || realChecking || held) ? Ember.orange : Ember.faint,
      ),
    };
    final verdict = shown != null
        ? _verdictLine(
                shown.verdict,
                shown.ms,
                shown.realMs,
                shown.realError,
                l,
              ) +
              (shown.verdict == DpiLabVerdict.works &&
                      shown.exitCountry.isNotEmpty
                  ? l.emberDpiLabPageExitSuffix((shown.exitCountry).toString())
                  : '')
        : realChecking
        ? l.emberDpiLabPageRealChecking
        : held
        ? l.emberDpiLabPageHeldForRealCheck
        : testing
        ? 'Testing…'
        : waiting
        ? l.stateWaiting
        : notInRun
        ? l.emberDpiLabPageNotInThisRun
        : l.emberProfileEditorNotTested;
    final dimmed = shown == null || shown.verdict == DpiLabVerdict.blocked;
    // The bar is relative delay only. Build 2192: the bar's
    // best is computed within this
    // row's own partition (fresh vs saved), never mixed.
    int? bestMs;
    if (result != null) {
      for (final r in results) {
        if (r.verdict == DpiLabVerdict.works &&
            r.realMs > 0 &&
            (bestMs == null || r.realMs < bestMs)) {
          bestMs = r.realMs;
        }
      }
    } else if (rowProfile != null) {
      for (final s in xray.dpiLabSavedFor(rowProfile.id).values) {
        if (s.verdict == DpiLabVerdict.works &&
            s.realMs > 0 &&
            (bestMs == null || s.realMs < bestMs)) {
          bestMs = s.realMs;
        }
      }
    }
    final shownMs = shown?.displayMs ?? -1;
    final barFraction = (shownMs > 0 && bestMs != null)
        ? (bestMs / shownMs).clamp(0.0, 1.0)
        : null;
    // Build 2192: numeral = real-check ms on works, labelled
    // quick ms on answered rows, nothing on blocked.
    final numeralMs = shown == null
        ? -1
        : shown.displayMs >= 0 && shown.verdict == DpiLabVerdict.works
        ? shown.displayMs
        : (shown.verdict != DpiLabVerdict.blocked && shown.ms > 0)
        ? shown.ms
        : -1;
    final numeralIsQuick =
        shown != null && shown.verdict != DpiLabVerdict.works;

    void selectRow() {
      // Adversarial M5: no filing mid-run.
      if (running) {
        onExplainMessage(l.emberDpiLabPageDisabledWhileRunning);
        return;
      }
      if (acting) {
        onExplainMessage(l.emberDpiLabPageDisabledWhileRunning);
        return;
      }
      if (shown == null) {
        onExplainMessage(l.emberProfileEditorNotTested);
        return;
      }
      // Adversarial M1: saved evidence from another
      // network files nothing here — explain instead of a
      // dead Your-pick.
      // Adversarial M1 r4: empty/aged saved evidence
      // files nothing either.
      if (result == null &&
          saved != null &&
          (saved.networkFp.isEmpty ||
              xray.networkFp.isEmpty ||
              saved.networkFp != xray.networkFp ||
              DateTime.now().millisecondsSinceEpoch - saved.measuredMs >
                  DpiLabMemory.maxAgeMs)) {
        onExplainMessage(l.emberDpiLabPageBlockedUseThis);
        return;
      }
      if (shown.verdict == DpiLabVerdict.blocked) {
        onExplainMessage(l.emberDpiLabPageBlockedUseThis);
        return;
      }
      onPickManually(
        shown,
        measuredNetworkFp: result == null ? saved?.networkFp : null,
        measuredMs: result == null ? saved?.measuredMs : null,
      );
    }

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Opacity(
        opacity: dimmed && !livePhase ? 0.55 : 1,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Build 2192: checkbox-only tick, 48 dp.
                GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: (running || acting)
                      ? () => onExplainMessage(
                          l.emberDpiLabPageDisabledWhileRunning,
                        )
                      : () => unawaited(
                          xray.setDpiLabCandidateExcluded(
                            candidate.id,
                            !xray.dpiLabSweepExcluded.contains(candidate.id),
                          ),
                        ),
                  child: SizedBox(
                    width: 48,
                    height: 48,
                    child: Align(
                      alignment: Alignment.topLeft,
                      child: Padding(
                        padding: const EdgeInsets.only(top: 1),
                        child: Icon(
                          excluded
                              ? Icons.check_box_outline_blank_rounded
                              : Icons.check_box_rounded,
                          size: 20,
                          color: excluded ? Ember.faint : Ember.orange,
                        ),
                      ),
                    ),
                  ),
                ),
                Icon(icon, size: 18, color: color),
                const SizedBox(width: 9),
                // Build 2192: row body selects.
                Expanded(
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: selectRow,
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 48),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Flexible(
                                child: Text(
                                  candidate.label,
                                  style: TextStyle(
                                    fontSize: Ember.fontTitle,
                                    fontWeight: FontWeight.w500,
                                    color: dimmed && !livePhase
                                        ? Ember.faint
                                        : Ember.text,
                                  ),
                                ),
                              ),
                              if (isWinner) ...[
                                const SizedBox(width: 8),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                    vertical: 3,
                                  ),
                                  decoration: BoxDecoration(
                                    color: Ember.orange,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: const Text(
                                    'BEST',
                                    style: TextStyle(
                                      fontSize: Ember.fontMicro,
                                      fontWeight: FontWeight.w700,
                                      color: Color(0xFF1A1206),
                                    ),
                                  ),
                                ),
                              ],
                            ],
                          ),
                          Text(
                            verdict,
                            style: Ember.caption.copyWith(color: color),
                          ),
                          if (saved != null && result == null)
                            Text(
                              l.emberDpiLabPageSaved(
                                (ageLabel(saved.measuredMs)).toString(),
                                (saved.networkFp.isEmpty
                                        ? ''
                                        : ' · ${dpiLabNetworkLabel(saved.networkFp)}')
                                    .toString(),
                              ),
                              style: Ember.caption,
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
                if (numeralMs > 0) ...[
                  const SizedBox(width: 10),
                  Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        latDigits(numeralMs),
                        style: TextStyle(
                          fontSize: Ember.fontTitle,
                          color: mapPingColor(numeralMs),
                          height: 1.0,
                        ),
                      ),
                      Text(
                        numeralIsQuick ? 'quick ms' : 'ms',
                        style: Ember.caption,
                      ),
                    ],
                  ),
                ],
                // Build 2192: reserved 48 dp Use-this slot on
                // every row; blocked explains, never silent.
                const SizedBox(width: 8),
                SizedBox(
                  width: 84,
                  height: 48,
                  child: Align(
                    alignment: Alignment.topRight,
                    child: shown == null
                        ? const SizedBox.shrink()
                        : pickedId == candidate.id
                        ? Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(
                                Icons.bookmark_rounded,
                                size: 13,
                                color: Ember.orange,
                              ),
                              const SizedBox(width: 3),
                              Flexible(
                                child: Text(
                                  l.emberDpiLabPageYourPick,
                                  style: Ember.caption.copyWith(
                                    color: Ember.orange,
                                  ),
                                ),
                              ),
                            ],
                          )
                        : GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: selectRow,
                            child: SizedBox(
                              width: 84,
                              height: 48,
                              child: Align(
                                alignment: Alignment.topRight,
                                child: Text(
                                  l.emberDpiLabPageUseThis,
                                  style: Ember.caption.copyWith(
                                    color:
                                        (acting ||
                                            shown.verdict ==
                                                DpiLabVerdict.blocked)
                                        ? Ember.faint
                                        : Ember.orange,
                                  ),
                                ),
                              ),
                            ),
                          ),
                  ),
                ),
              ],
            ),
            Padding(
              padding: const EdgeInsets.only(left: 75, top: 2),
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: (running || acting)
                    ? () => onExplainMessage(
                        l.emberDpiLabPageDisabledWhileRunning,
                      )
                    : () => onTestSolo(candidate),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: 48),
                  child: Align(
                    alignment: Alignment.topLeft,
                    child: Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Text(
                        l.emberDpiLabPageTestOnlyThis,
                        style: Ember.caption.copyWith(
                          color: (running || acting)
                              ? Ember.faint
                              : Ember.orange,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            if (barFraction != null) ...[
              const SizedBox(height: 6),
              SizedBox(
                height: 4,
                child: Stack(
                  children: [
                    Container(
                      decoration: BoxDecoration(
                        color: MapUi.line,
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                    FractionallySizedBox(
                      widthFactor: barFraction,
                      child: Container(
                        decoration: BoxDecoration(
                          color: Ember.orange,
                          borderRadius: BorderRadius.circular(2),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
