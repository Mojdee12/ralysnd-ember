/// Build 2177: the panel race screen — Ember's own face
/// (clean-room: no donor UI is copied) over the ported Arena
/// engine (`lib/arena/`).
///
/// What it does, in order:
///   1. Takes the selected account's installed panels and races
///      them on ONE clean IP — the donor's «میدان کانفیگ» rule:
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
      MaterialPageRoute(builder: (_) => ArenaPage(xray: xray)),
    );

class ArenaPage extends StatefulWidget {
  const ArenaPage({
    super.key,
    this.xray,
    this.accounts,
    this.fetcher,
    this.measurer,
    this.store,
    this.networkKey,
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

  /// The network key for the run (defaults to the tree's own
  /// `WarpLearningRuntime.networkKey()`; 'unknown' when it throws).
  final Future<String> Function()? networkKey;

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
  String? _lastWinner;
  String? _error;
  bool _fullRace = false;
  bool _starting = false;
  bool _connecting = false;
  bool _userCancelled = false;
  bool _winnerSaved = false;
  bool _copied = false;
  String? _connectError;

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
      final panels = _fetcher.installed(account);
      if (panels.isEmpty) {
        if (mounted) {
          setState(() {
            _starting = false;
            _error = 'No panels installed on this account — deploy one '
                'from the Cloudflare page first.';
          });
        }
        return;
      }
      final lastWinner = await _store.lastWinner(network).catchError(
            (_) => null,
          );
      final engine = ArenaEngine(
        fetcher: _fetcher,
        measurer: _measurer,
        chooseCleanIp: ({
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
        ),
        onState: (s) {
          if (mounted) setState(() => _state = s);
        },
      );
      _engine = engine;
      if (!mounted) return;
      setState(() => _starting = false);
      final session = await engine.start(
        account: account,
        panels: panels,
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

  void _stop() {
    _userCancelled = true;
    _engine?.cancel();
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
