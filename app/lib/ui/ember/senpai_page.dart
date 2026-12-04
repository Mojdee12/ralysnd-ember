/// The Senpai scanner page (build 2129, Leg 3) — a DPI
/// Lab tool surface. The vendored SenPaiScanner binary
/// (SenpaiCore.kt / senpai.dart) discovers answering
/// endpoints on this network with its own embedded Xray
/// core: public IP sources, neighbour scan, and anti-DPI
/// probes.
///
/// Gates, both default OFF: the Lab's opt-in
/// (XraySettings.dpiLabEnabled) gates reaching the Lab at
/// all, and the scanner's own toggle
/// (XraySettings.senpaiEnabled) gates this page's
/// controls. With the toggle off the page is an
/// explanation and a switch — nothing runs.
///
/// Import honesty (delta §3(c)): the scanner's Xray is a
/// different version from Ember's, so its measurements
/// are candidates, not verdicts. Importing clones a
/// template profile the owner picks (the CF scanner's
/// applicability rule: TLS + VLESS/VMess/Trojan) onto each
/// top endpoint, serializes the clones to share links and
/// feeds them through the EXISTING import path
/// (XrayController.importLinks) so they land as ordinary
/// profiles — then runs Ember's real-path check (build
/// 2166: YouTube loaded through the tunnel over a real
/// session) over the imported set, and only a profile that
/// passed that check is shown as working. Importing never
/// connects.
library;

import 'dart:async';
import '../../l10n/app_localizations.dart';

import 'package:flutter/material.dart';

import '../../xray/dpi_lab.dart';
import '../../xray/profile_codec.dart';
import '../../xray/senpai.dart';
import '../../xray/xray_controller.dart';
import '../../xray/xray_models.dart';
import 'ember_theme.dart';
import 'map_widgets.dart';

class SenpaiPage extends StatefulWidget {
  const SenpaiPage({super.key, required this.xray});

  final XrayController xray;

  @override
  State<SenpaiPage> createState() => _SenpaiPageState();
}

class _SenpaiPageState extends State<SenpaiPage> {
  XrayController get xray => widget.xray;

  SenpaiState _state = SenpaiState.idle;
  Timer? _poll;
  bool _starting = false;
  bool _importing = false;
  String _note = '';

  /// Ember's real-path verdicts for imported profiles
  /// (build 2166): profile id -> the check's outcome. A
  /// key ABSENT means the check has not reached the
  /// profile yet (pending); a null value means the real
  /// check could not run for it; an outcome that passed
  /// carries its ms; a failed outcome means YouTube did
  /// not load through the tunnel.
  final Map<String, RealPathOutcome?> _verdicts = {};
  List<Profile> _imported = [];

  String _templateId = '';

  final _count = TextEditingController(text: '1000');
  final _workers = TextEditingController(text: '50');
  final _timeoutSec = TextEditingController(text: '5');
  final _ports = TextEditingController(text: '443');
  final _targets = TextEditingController();
  final _topN = TextEditingController(text: '20');
  final _speedKb = TextEditingController(text: '512');
  final _minSpeed = TextEditingController(text: '0');
  bool _gentle = false;
  bool _requireWS = false;
  bool _neighborScan = false;
  bool _directOnly = false;
  bool _antiDpi = false;

  @override
  void initState() {
    super.initState();
    unawaited(_refresh());
  }

  @override
  void dispose() {
    _poll?.cancel();
    for (final c in [
      _count,
      _workers,
      _timeoutSec,
      _ports,
      _targets,
      _topN,
      _speedKb,
      _minSpeed,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _refresh() async {
    final s = await SenpaiPlatform.state();
    if (!mounted) return;
    setState(() => _state = s);
    _syncPoll();
  }

  void _syncPoll() {
    if (_state.running && _poll == null) {
      _poll = Timer.periodic(const Duration(seconds: 2), (_) {
        unawaited(_refresh());
      });
    } else if (!_state.running && _poll != null) {
      _poll!.cancel();
      _poll = null;
    }
  }

  SenpaiRequest _formRequest() {
    int parse(TextEditingController c, int d) =>
        int.tryParse(c.text.trim()) ?? d;
    final ports = _ports.text
        .split(RegExp(r'[,;\s]+'))
        .where((s) => s.isNotEmpty)
        .map((s) => int.tryParse(s))
        .whereType<int>()
        .toList();
    return SenpaiRequest(
      count: parse(_count, 1000),
      workers: parse(_workers, 50),
      timeoutMs: parse(_timeoutSec, 5) * 1000,
      ports: ports.isEmpty ? const [443] : ports,
      targets: _targets.text,
      gentle: _gentle,
      requireWS: _requireWS,
      neighborScan: _neighborScan,
      directOnly: _directOnly,
      topN: parse(_topN, 20),
      speedKb: parse(_speedKb, 512),
      minSpeed: double.tryParse(_minSpeed.text.trim()) ?? 0,
      antiDpiEnabled: _antiDpi,
    );
  }

  Future<void> _start(String action) async {
    if (_starting) return;
    setState(() {
      _starting = true;
      _note = '';
    });
    try {
      final state = await SenpaiPlatform.state();
      final workDir = state.workDir;
      String wire;
      if (action == 'resume') {
        if (workDir.isEmpty) {
          setState(() => _note = AppLocalizations.of(context).emberSenpaiPageTheScannerIsNot);
          return;
        }
        final last = await SenpaiLastRequest(workDir).load();
        final req = last ?? _formRequest();
        req.targets = '';
        wire = req.toWireJson('resume');
      } else if (action == 'speed') {
        if (_state.rows.isEmpty) {
          setState(
            () => _note = AppLocalizations.of(context).emberSenpaiPageScanFirstThereIs,
          );
          return;
        }
        wire = _formRequest().speedWireJson(_state.rows);
      } else {
        final req = _formRequest();
        wire = req.toWireJson('scan');
        if (workDir.isNotEmpty) {
          await SenpaiLastRequest(workDir).save(req);
        }
      }
      final ok = await SenpaiPlatform.start(wire);
      if (!mounted) return;
      setState(() {
        _note = ok
            ? ''
            : AppLocalizations.of(context).emberSenpaiPageTheScannerDidNot;
      });
      await _refresh();
    } finally {
      if (mounted) setState(() => _starting = false);
    }
  }

  Future<void> _stop() async {
    await SenpaiPlatform.stop();
    await _refresh();
  }

  /// The CF scanner's applicability rule, mirrored: the
  /// template's address is replaced by the scanned
  /// endpoint, so it must be a TLS config whose handshake
  /// shape survives an address swap.
  List<Profile> get _templates => [
    for (final p in xray.profiles)
      if (p.security == 'tls' &&
          (p.protocol == Protocol.vless ||
              p.protocol == Protocol.vmess ||
              p.protocol == Protocol.trojan))
        p,
  ];

  Profile? get _template {
    for (final p in _templates) {
      if (p.id == _templateId) return p;
    }
    return _templates.isEmpty ? null : _templates.first;
  }

  /// Imports the top [SenpaiRequest.topN] rows as ordinary
  /// profiles through the existing link import path, then
  /// validates the imported set with Ember's real-path
  /// check (build 2166) — one phase for the whole set.
  /// Never connects.
  Future<void> _importTop() async {
    final template = _template;
    if (template == null || _state.rows.isEmpty || _importing) return;
    setState(() {
      _importing = true;
      _note = '';
      _verdicts.clear();
      _imported = [];
    });
    try {
      final topN = int.tryParse(_topN.text.trim()) ?? 20;
      final rows = _state.rows.take(topN <= 0 ? 20 : topN).toList();
      final before = xray.profiles.map((p) => p.id).toSet();
      final links = StringBuffer();
      for (final row in rows) {
        final clone = template.copy()
          ..address = row.ip
          ..port = row.port
          ..name = AppLocalizations.of(context).emberSenpaiPageSenpai((row.endpoint).toString());
        links.writeln(profileToLink(clone));
      }
      final added = xray.importLinks(links.toString());
      final fresh = [
        for (final p in xray.profiles)
          if (!before.contains(p.id)) p,
      ];
      setState(() {
        _imported = fresh;
        _note = added == 0
            ? AppLocalizations.of(context).emberSenpaiPageNothingWasImportedThe
            : AppLocalizations.of(context).emberSenpaiPageImportedProfileNowRunning((added).toString(), (added == 1 ? '' : 's').toString());
      });
      // Build 2166: Ember's verdict is the real-path check,
      // one phase for the whole imported set: only a profile
      // YouTube actually loaded through (over the tunnel) is
      // presented as working. Outcomes are collected without
      // an early return, so the phase is always ended before
      // the page updates or leaves.
      final outcomes = <String, RealPathOutcome?>{};
      var phaseOk = false;
      try {
        phaseOk = await xray.beginRealPathPhase();
        for (final p in fresh) {
          outcomes[p.id] = phaseOk ? await xray.realPathCheck(p) : null;
        }
      } finally {
        if (phaseOk) await xray.endRealPathPhase();
      }
      if (mounted) {
        setState(() => _verdicts.addAll(outcomes));
        if (fresh.isNotEmpty) {
          final working = outcomes.values
              .where((o) => o != null && o.passed)
              .length;
          final failed = outcomes.values
              .where((o) => o != null && !o.passed)
              .length;
          final unchecked = outcomes.values.where((o) => o == null).length;
          setState(() {
            _note = AppLocalizations.of(context).emberSenpaiPageImportedProfileEmberReal((fresh.length).toString(), (fresh.length == 1 ? '' : 's').toString(), (working).toString(), (failed > 0 ? AppLocalizations.of(context).emberSenpaiPageFailedRealCheckSuffix((failed).toString()) : '').toString(), (unchecked > 0 ? AppLocalizations.of(context).emberSenpaiPageUncheckedSuffix((unchecked).toString()) : '').toString());
          });
        }
      }
    } finally {
      if (mounted) setState(() => _importing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final enabled = xray.settings.senpaiEnabled;
    return Scaffold(
      extendBodyBehindAppBar: true,
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Ember.text,
        title: Text(AppLocalizations.of(context).emberSettingsSenpaiScanner, style: Ember.heading),
      ),
      body: EmberBackground(
        child: ListView(
          padding: EdgeInsets.fromLTRB(16, MediaQuery.of(context).padding.top + kToolbarHeight + 8, 16, 24),
          children: [
            MapGlass(
        blur: false,
              luminous: true,
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          AppLocalizations.of(context).emberSettingsSenpaiScanner,
                          style: Ember.heading,
                        ),
                      ),
                      MapToggle(
                        value: enabled,
                        onChanged: (v) async {
                          xray.settings.senpaiEnabled = v;
                          await xray.save();
                          xray.notifySettingsChanged();
                          if (mounted) setState(() {});
                        },
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    AppLocalizations.of(context).emberSenpaiPageOffByDefaultWhen,
                    style: Ember.body,
                  ),
                ],
              ),
            ),
            if (enabled) ...[
              const SizedBox(height: 14),
              _formCard(),
              const SizedBox(height: 14),
              _statusCard(),
              if (_state.rows.isNotEmpty) ...[
                const SizedBox(height: 14),
                _resultsCard(),
              ],
            ],
          ],
        ),
      ),
    );
  }

  Widget _formCard() {
    final running = _state.running;
    return MapGlass(
        blur: false,
      luminous: true,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(AppLocalizations.of(context).emberSenpaiPageScan, style: Ember.heading),
          const SizedBox(height: 10),
          _numField(_count, AppLocalizations.of(context).emberSenpaiPageCandidatesToTry),
          _numField(_workers, AppLocalizations.of(context).emberLabelWorkers),
          _numField(_timeoutSec, AppLocalizations.of(context).emberSenpaiPageTimeoutSeconds),
          _textField(_ports, AppLocalizations.of(context).emberSenpaiPagePortsCommaSeparated),
          _textField(_targets, AppLocalizations.of(context).emberSenpaiPageTargetsOptionalOnePer),
          _numField(_topN, AppLocalizations.of(context).emberSenpaiPageTopResultsToKeep),
          _numField(_speedKb, AppLocalizations.of(context).emberSenpaiPageSpeedTestSizeKib),
          _textField(_minSpeed, AppLocalizations.of(context).emberSenpaiPageMinimumSpeedMbitS),
          _switchRow(AppLocalizations.of(context).emberSenpaiPageGentleMode, _gentle, (v) => _gentle = v),
          _switchRow(
            AppLocalizations.of(context).emberSenpaiPageRequireWebsocket,
            _requireWS,
            (v) => _requireWS = v,
          ),
          _switchRow(
            AppLocalizations.of(context).emberSenpaiPageNeighbourScan,
            _neighborScan,
            (v) => _neighborScan = v,
          ),
          _switchRow(
            AppLocalizations.of(context).emberSenpaiPageDirectOnlyTargetsRequired,
            _directOnly,
            (v) => _directOnly = v,
          ),
          _switchRow(
            AppLocalizations.of(context).emberSenpaiPageAntiDpiProbesFinalmask,
            _antiDpi,
            (v) => _antiDpi = v,
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              _actionButton(
                AppLocalizations.of(context).emberWgScanPageStartScan,
                Icons.play_arrow_rounded,
                running || _starting ? null : () => _start('scan'),
              ),
              if (_state.resumable && !running)
                _actionButton(
                  AppLocalizations.of(context).emberLabelResume,
                  Icons.restore_rounded,
                  _starting ? null : () => _start('resume'),
                ),
              if (!running && _state.rows.isNotEmpty)
                _actionButton(
                  AppLocalizations.of(context).emberSenpaiPageSpeedTestResults,
                  Icons.speed_rounded,
                  _starting ? null : () => _start('speed'),
                ),
              if (running)
                _actionButton(
                  AppLocalizations.of(context).emberSenpaiPageStopSavesState,
                  Icons.stop_rounded,
                  _stop,
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _statusCard() {
    final s = _state;
    final phaseLabel = s.phase == 2
        ? AppLocalizations.of(context).emberSenpaiPageMeasuringDirectSpeed
        : s.phase == 1
        ? AppLocalizations.of(context).emberSenpaiPageCheckingAddresses
        : '';
    return MapGlass(
        blur: false,
      luminous: true,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(AppLocalizations.of(context).emberOpenvpnPagesStatus, style: Ember.heading),
          const SizedBox(height: 6),
          Text(
            s.available
                ? AppLocalizations.of(context).emberSenpaiPageStageTestedHealthyResults((s.stage).toString(), (phaseLabel.isEmpty ? '' : ' · $phaseLabel').toString(), (s.tested).toString(), (s.total).toString(), (s.healthy).toString(), (s.rowsTotal).toString(), (s.resumable ? AppLocalizations.of(context).emberSenpaiPageResumableSuffix : '').toString(), (s.cancelled ? AppLocalizations.of(context).emberSenpaiPageStoppedByYouSuffix : '').toString())
                : AppLocalizations.of(context).emberSenpaiPageTheScannerBinaryIs,
            style: Ember.body,
          ),
          if (s.error.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(s.error, style: Ember.caption),
          ],
          if (_note.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(_note, style: Ember.caption),
          ],
        ],
      ),
    );
  }

  Widget _resultsCard() {
    final template = _template;
    return MapGlass(
        blur: false,
      luminous: true,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(AppLocalizations.of(context).emberSenpaiPageResults, style: Ember.heading),
          const SizedBox(height: 6),
          Text(
            AppLocalizations.of(context).emberSenpaiPageMeasuredByTheScanneru2019s,
            style: Ember.caption,
          ),
          const SizedBox(height: 8),
          for (final row in _state.rows.take(50))
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      row.endpoint,
                      style: Ember.body.copyWith(color: Ember.text),
                    ),
                  ),
                  Text(
                    AppLocalizations.of(context).emberSenpaiPageRowLine((row.latencyMs).toString(), (row.colo.isEmpty ? '' : AppLocalizations.of(context).emberSenpaiPageColoSuffix((row.colo).toString())).toString(), (row.speedTested ? (row.speedOk ? AppLocalizations.of(context).emberSenpaiPageSpeedSuffix((row.mbps.toStringAsFixed(1)).toString()) : AppLocalizations.of(context).emberSenpaiPageSpeedFailedSuffix) : '').toString()),
                    style: Ember.caption,
                  ),
                ],
              ),
            ),
          const SizedBox(height: 12),
          Text(AppLocalizations.of(context).emberSenpaiPageImportAsProfilesOf, style: Ember.heading),
          const SizedBox(height: 6),
          if (_templates.isEmpty)
            Text(
              AppLocalizations.of(context).emberSenpaiPageNoTlsVlessVmess,
              style: Ember.caption,
            )
          else
            DropdownButton<String>(
              value: template?.id,
              isExpanded: true,
              dropdownColor: Ember.surface,
              items: [
                for (final p in _templates)
                  DropdownMenuItem(
                    value: p.id,
                    child: Text(p.name, style: Ember.body),
                  ),
              ],
              onChanged: (v) => setState(() => _templateId = v ?? ''),
            ),
          const SizedBox(height: 10),
          _actionButton(
            _importing ? 'Importing…' : AppLocalizations.of(context).emberSenpaiPageImportTopResults,
            Icons.download_rounded,
            template == null || _importing ? null : _importTop,
          ),
          if (_imported.isNotEmpty) ...[
            const SizedBox(height: 10),
            for (final p in _imported)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 3),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        p.name,
                        style: Ember.body.copyWith(color: Ember.text),
                      ),
                    ),
                    Text(
                      !_verdicts.containsKey(p.id)
                          ? AppLocalizations.of(context).emberSenpaiPageRealCheckPending
                          : _verdicts[p.id] == null
                          ? AppLocalizations.of(context).emberSenpaiPageRealCheckCouldNot
                          : _verdicts[p.id]!.passed
                          ? AppLocalizations.of(context).emberSenpaiPageRealCheckMs((_verdicts[p.id]!.ms).toString())
                          : AppLocalizations.of(context).emberSenpaiPageRealCheckFailed,
                      style: Ember.caption,
                    ),
                  ],
                ),
              ),
          ],
        ],
      ),
    );
  }

  Widget _numField(TextEditingController c, String label) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: TextField(
      controller: c,
      style: Ember.body,
      keyboardType: TextInputType.number,
      autocorrect: false,
      enableSuggestions: false,
      decoration: emberField(context, label),
    ),
  );

  Widget _textField(TextEditingController c, String label) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: TextField(
      controller: c,
      style: Ember.body,
      autocorrect: false,
      enableSuggestions: false,
      decoration: emberField(context, label),
    ),
  );

  Widget _switchRow(
    String label,
    bool value,
    void Function(bool) apply,
  ) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: Row(
      children: [
        Expanded(child: Text(label, style: Ember.body)),
        MapToggle(
          value: value,
          onChanged: (v) => setState(() => apply(v)),
        ),
      ],
    ),
  );

  Widget _actionButton(
    String label,
    IconData icon,
    VoidCallback? onTap,
  ) {
    final enabledBtn = onTap != null;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: enabledBtn ? Ember.orange : Ember.surface,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              icon,
              size: 18,
              color: enabledBtn ? Colors.white : Ember.dim,
            ),
            const SizedBox(width: 8),
            Text(
              label,
              style: Ember.body.copyWith(
                color: enabledBtn ? Colors.white : Ember.dim,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
