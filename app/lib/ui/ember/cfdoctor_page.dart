/// Build 2176: the Cloudflare Doctor screen — Ember's own face
/// (clean-room: no donor UI is copied) over the ported CFNet +
/// CFDoctor libraries.
///
/// Diagnosis ONLY, user-initiated: nothing runs on page open, and
/// nothing learned here changes a connection. The page builds its
/// own [CfNetManager] (enabled only for the run) and [DoctorEngine]
/// over the app's own HTTPS; the run's stages are TRIAGE (witness
/// controls), ACCOUNT (the Cloudflare credential), PANEL (the
/// deployed panel worker), SCANNER (host probes + raw DNS), CONFIG
/// (the config parses) and METHODS (CFNet DATA — SKIPPED in this
/// build: no throwaway-core measure is wired, and the Doctor says so
/// instead of reporting a fake verdict).
///
/// What the page shows, in order:
///   1. The run (Run / Stop, live step + progress).
///   2. Per-stage verdicts (PASS / DEGRADED / FAIL / SKIPPED) and the
///      advice line.
///   3. The privacy-safe evidence rows (ids, codes, statuses,
///      timings — never URLs, bodies, headers or messages).
///   4. The CFNet strategy view: the 76-strategy catalog and what
///      this network has learned about it (success/fail counts and
///      confidence per strategy, from the store).
///   5. Copy report (clipboard; the report text is built from the
///      evidence rows only).
///
/// The learning loop stays OFF: no code in this build turns a
/// learned winner into a dial (build 2176 log, CFNET-RUNTIME), and
/// the manager/Doctor exist only while this page is open.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../cfdoctor/doctor_engine.dart';
import '../../cfdoctor/evidence.dart';
import '../../cfnet/cfnet_manager.dart';
import '../../cfnet/cf_validators.dart';
import '../../cfnet/strategy_catalog.dart';
import '../../cfnet/strategy_engine.dart';
import '../../cfnet/strategy_store.dart';
import '../../cloudflare/cloud_account.dart';
import '../../cloudflare/cloud_accounts.dart';
import '../../cloudflare/cloudflare_http.dart';
import '../../cloudflare/warp_id_relay.dart';
import '../../l10n/app_localizations.dart';
import '../../warp/warp_learning_runtime.dart';
import 'ember_theme.dart';

Future<void> openCfDoctorPage(BuildContext context) =>
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => const CfDoctorPage()),
    );

class CfDoctorPage extends StatefulWidget {
  const CfDoctorPage({
    super.key,
    this.http,
    this.accounts,
    this.relay,
    this.networkKey,
  });

  /// Injected for tests; the page builds the real ones by default.
  final CloudflareHttp? http;
  final CloudAccounts? accounts;
  final WarpIdRelay? relay;

  /// The network key for the run (defaults to the tree's own
  /// `WarpLearningRuntime.networkKey()`; 'unknown' when it throws).
  final Future<String> Function()? networkKey;

  @override
  State<CfDoctorPage> createState() => _CfDoctorPageState();
}

class _CfDoctorPageState extends State<CfDoctorPage> {
  late final CloudflareHttp _http;
  late final CloudAccounts _accounts;
  late final WarpIdRelay _relay;
  DoctorEngine? _engine;
  DoctorState _state = const DoctorState();
  DoctorReport? _report;
  String _network = '';
  Map<String, CfStat> _learned = {};
  bool _starting = false;
  bool _copied = false;

  @override
  void initState() {
    super.initState();
    _http = widget.http ?? DartCloudflareHttp();
    _accounts = widget.accounts ?? CloudAccounts();
    _relay = widget.relay ?? WarpIdRelay();
  }

  Future<void> _run() async {
    if (_state.running || _starting) return;
    setState(() {
      _starting = true;
      _report = null;
      _learned = {};
      _copied = false;
    });
    try {
      final network = await (widget.networkKey?.call() ??
              WarpLearningRuntime().networkKey())
          .catchError((_) => 'unknown');
      var accounts = <CloudAccount>[];
      try {
        accounts = await _accounts.load();
      } catch (_) {}
      final relayBase = await _relay.relayUrl().catchError((_) => null);
      final store = StrategyStore();
      final manager = CfNetManager(
        store: store,
        registry: StrategyRegistry(),
        http: _http,
        inputs: () => ValidatorInputs(
          account: accounts.isEmpty ? null : accounts.first,
          relayBase: relayBase,
        ),
      );
      // Enabled only for this user-started run; the manager and
      // its store exist only while this page is open.
      manager.enabled = true;
      final engine = DoctorEngine(
        http: _http,
        accounts: _accounts,
        cfnet: manager,
        onState: (s) {
          if (mounted) setState(() => _state = s);
        },
      );
      _engine = engine;
      if (!mounted) return;
      setState(() {
        _network = network;
        _starting = false;
      });
      final report = await engine.start(network: network);
      if (!mounted) return;
      final learned = await store.all(network);
      if (!mounted) return;
      setState(() {
        _report = report;
        _learned = learned;
      });
    } catch (_) {
      if (mounted) setState(() => _starting = false);
    }
  }

  void _stop() {
    _engine?.stop();
  }

  Future<void> _copyReport() async {
    final report = _report;
    if (report == null) return;
    await Clipboard.setData(ClipboardData(text: report.text));
    if (mounted) setState(() => _copied = true);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final running = _state.running || _starting;
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.cfnetDoctorTitle, style: Ember.heading),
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
            Text(l10n.cfnetDiagnosisOnly, style: Ember.body),
            const SizedBox(height: 12),
            Row(
              children: [
                FilledButton(
                  onPressed: running ? null : _run,
                  child: Text(l10n.cfnetRunDiagnosis),
                ),
                const SizedBox(width: 8),
                OutlinedButton(
                  onPressed: _state.running ? _stop : null,
                  child: Text(l10n.cfnetStop),
                ),
              ],
            ),
            if (running) ...[
              const SizedBox(height: 12),
              LinearProgressIndicator(value: _state.fraction),
              const SizedBox(height: 6),
              Text(
                '${_stepName(_state.step)} · ${(_state.fraction * 100).round()}%',
                style: Ember.caption,
              ),
            ],
            if (_report != null) ...[
              const SizedBox(height: 18),
              _section(l10n.cfnetVerdicts, [
                for (final entry in _report!.verdicts.entries)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Text(
                      '${entry.key}: ${_verdictName(entry.value)}',
                      style: Ember.body,
                    ),
                  ),
                const SizedBox(height: 8),
                Text(_report!.advice, style: Ember.body),
                if (_network.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      '${l10n.cfnetNetwork}: $_network',
                      style: Ember.caption,
                    ),
                  ),
              ]),
              _section(l10n.cfnetEvidence, [
                if (_report!.rows.isEmpty)
                  Text(l10n.cfnetNoEvidence, style: Ember.body)
                else
                  for (final row in _report!.rows)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 2),
                      child: Text(
                        '${row.id} ${row.route} ${row.code} http=${row.http} ${row.elapsedMs}ms',
                        style: Ember.caption,
                      ),
                    ),
              ]),
              Row(
                children: [
                  OutlinedButton(
                    onPressed: _copyReport,
                    child: Text(l10n.cfnetCopyReport),
                  ),
                  if (_copied) ...[
                    const SizedBox(width: 8),
                    Text(l10n.cfnetCopied, style: Ember.caption),
                  ],
                ],
              ),
            ],
            const SizedBox(height: 18),
            _section(l10n.cfnetStrategiesTitle, [
              Text(
                l10n.cfnetStrategiesCount(buildStrategyCatalog().length),
                style: Ember.body,
              ),
              Text(l10n.cfnetMethodsSkipped, style: Ember.caption),
              const SizedBox(height: 8),
              if (_learned.isEmpty)
                Text(l10n.cfnetNoLearned, style: Ember.body)
              else
                for (final entry in _sortedLearned())
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Text(
                      '${entry.key}: ${entry.value.success}/${entry.value.fail} '
                      '${(entry.value.confidence(DateTime.now().millisecondsSinceEpoch) * 100).round()}%',
                      style: Ember.caption,
                    ),
                  ),
            ]),
          ],
        ),
      ),
    );
  }

  List<MapEntry<String, CfStat>> _sortedLearned() {
    final entries = _learned.entries.toList();
    entries.sort((a, b) => b.value.confidence(DateTime.now().millisecondsSinceEpoch)
        .compareTo(a.value.confidence(DateTime.now().millisecondsSinceEpoch)));
    return entries;
  }

  String _stepName(DoctorStep step) {
    switch (step) {
      case DoctorStep.idle:
        return 'idle';
      case DoctorStep.triage:
        return 'triage';
      case DoctorStep.account:
        return 'account';
      case DoctorStep.panel:
        return 'panel';
      case DoctorStep.scanner:
        return 'scanner';
      case DoctorStep.config:
        return 'config';
      case DoctorStep.methods:
        return 'methods';
      case DoctorStep.variants:
        return 'variants';
      case DoctorStep.done:
        return 'done';
    }
  }

  String _verdictName(DoctorVerdict verdict) {
    switch (verdict) {
      case DoctorVerdict.pass:
        return 'PASS';
      case DoctorVerdict.degraded:
        return 'DEGRADED';
      case DoctorVerdict.fail:
        return 'FAIL';
      case DoctorVerdict.skipped:
        return 'SKIPPED';
    }
  }

  Widget _section(String title, List<Widget> children) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: Ember.heading),
          const SizedBox(height: 8),
          ...children,
        ],
      ),
    );
  }
}
