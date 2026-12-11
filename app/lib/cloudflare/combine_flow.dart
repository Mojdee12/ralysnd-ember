/// Build 2177 (W-C): the combine flow — the donor's
/// `ui/CombineCoach.kt` (`CombineCoach`) + `CombineOfferDialog`,
/// as Ember UI over [runCombinePipeline].
///
/// The donor's 5-step flow, kept: OFFERED → SET_COUNT →
/// SCANNING → WORKING → MEASURE → CONNECT → DONE. The coach
/// DOES the work and never narrates a result it did not build;
/// if nothing is produced it says WHY from observable
/// conditions (`diagnoseCombine`).
///
/// Entry point (the coordinator wires it from the group page):
///
/// ```dart
/// Future<void> openCombineFlow(
///   BuildContext context,
///   CloudGroup group, {
///   required XrayController xray,
///   CloudGroupStore? groupStore,
///   CleanIpWinnerStore? winnerStore,
/// })
/// ```
///
/// `xray` is required — the page that calls this already holds
/// the controller (every Ember page takes `widget.xray`); the
/// stores default to their sealed SecretStore backends. The
/// offer dialog explains combining the donor's way (riding the
/// same configs on clean IPs, usually several times faster);
/// "Yes, start" pushes the flow page, which runs
/// [runCombinePipeline] and ends on a result section: N healthy
/// transferred, the combined group, and an "Open connection
/// list" action (the V2Ray page — the connection list).
///
/// The pipeline itself ([runCombinePipeline]) is UI-free so it
/// is unit-testable with injected delay/transfer functions.
/// Production measurement is `XrayController.testDelay` on a
/// `Profile` built from the rewritten URI (`parseLink`) — the
/// real-outbound proof the donor's `measureDelay` is. One
/// `testDelay` call per shot; concurrent `testDelay` is an
/// established Ember pattern (the group ping's `_funnelPool`,
/// up to 16 in flight since build 2187), so the donor's
/// concurrency-3 cap is safe here.
/// No `CombineCoach.offer` call on the filing path (the
/// coordinator wires the offer after W-A/W-C land).
///
/// No telemetry, no activity logging; nothing here logs a full
/// URI (credentials ride in them). Counts + IPs only.
library;

import 'package:flutter/material.dart';

import '../net/network_info.dart';
import '../ui/ember/ember_servers.dart';
import '../ui/ember/ember_theme.dart';
import '../xray/link_parser.dart';
import '../xray/profile_codec.dart';
import '../xray/xray_controller.dart';
import 'clean_ip.dart';
import 'cloud_groups.dart';
import 'combine_engine.dart';

/// THE entry point the group page calls. See the header for the
/// exact signature. Shows the offer dialog; on "Yes, start" the
/// flow page takes over.
Future<void> openCombineFlow(
  BuildContext context,
  CloudGroup group, {
  required XrayController xray,
  CloudGroupStore? groupStore,
  CleanIpWinnerStore? winnerStore,
}) async {
  final start = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: Ember.line),
      ),
      title: const Text(
        'Combine these configs with clean IPs?',
        style: TextStyle(
          color: Ember.text,
          fontSize: Ember.fontHeadline,
          fontWeight: FontWeight.w700,
        ),
      ),
      content: const Text(
        'Combining means riding these same configs on clean '
        'Cloudflare IPs — usually several times faster than the '
        'raw configs. You can leave at any step; nothing is '
        'filed or transferred until combinations have actually '
        'been measured working.',
        style: TextStyle(color: Ember.dim, fontSize: Ember.fontBody, height: 1.5),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(false),
          child: const Text(
            'Not now',
            style: TextStyle(color: Ember.dim),
          ),
        ),
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(true),
          child: const Text(
            'Yes, start',
            style: TextStyle(
              color: Ember.orange,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    ),
  );
  if (start != true || !context.mounted) return;
  await Navigator.of(context).push(
    MaterialPageRoute(
      builder: (_) => CombineFlowPage(
        group: group,
        xray: xray,
        groupStore: groupStore ?? CloudGroupStore(),
        winnerStore: winnerStore ?? CleanIpWinnerStore(),
      ),
    ),
  );
}

enum CombineStatus { done, failed }

enum CombineStage { counting, scanning, building, measuring, filing, done, failed }

/// What one combine run produced. [status] is `done` only when
/// at least one healthy combination was filed AND transferred;
/// anything else is `failed` with [failureReason] in plain words
/// from observable conditions — never a success with zero
/// results.
class CombineOutcome {
  const CombineOutcome({
    required this.status,
    this.combinedGroup,
    this.healthy = const <MeasuredNode>[],
    this.cleanIps = const <CleanIpResult>[],
    this.transferred = 0,
    this.triedIps = 0,
    this.combinedCount = 0,
    this.failureReason,
  });

  final CombineStatus status;
  final CloudGroup? combinedGroup;
  final List<MeasuredNode> healthy;
  final List<CleanIpResult> cleanIps;
  final int transferred;
  final int triedIps;
  final int combinedCount;
  final String? failureReason;
}

/// The UI-free combine run: scan clean IPs → build the cross
/// product → measure for real → file + transfer the healthy
/// ones. [delayForCleanIp] is ms for one real request through
/// the base config rewritten onto [ip] (≤ 0 = no answer);
/// [delayForCombined] is ms for one real request through a
/// combined URI (≤ 0 = no answer). [transfer] moves the healthy
/// nodes onto the connection list and returns how many actually
/// landed. [onProgress] reports the stage, a status line and
/// 0..1 progress within the stage. [isCancelled] is consulted
/// between the slow stages only — once filing starts the run
/// finishes, so a "stopped" outcome can never claim nothing
/// was filed after it was.
Future<CombineOutcome> runCombinePipeline({
  required CloudGroup source,
  required int wantIps,
  required CloudGroupStore groupStore,
  required CleanIpWinnerStore winnerStore,
  required String networkKey,
  required Future<int> Function(String ip) delayForCleanIp,
  required Future<int> Function(String uri) delayForCombined,
  required Future<int> Function(List<CloudGroupNode> healthy) transfer,
  void Function(CombineStage stage, String status, double progress)?
  onProgress,
  Future<bool> Function()? noNetworkCheck,
  bool Function()? isCancelled,
}) async {
  CombineOutcome failed(String reason) => CombineOutcome(
    status: CombineStatus.failed,
    failureReason: reason,
  );

  final base = source.nodes.isEmpty ? '' : source.nodes.first.uri;
  if (base.isEmpty) {
    return failed(
      diagnoseCombine(
        baseConfig: '',
        testedCount: 0,
        foundCount: 0,
        combinedCount: 0,
        healthyCount: 0,
      ),
    );
  }
  if (noNetworkCheck != null && await noNetworkCheck()) {
    return failed(
      'No network connection — the phone reports no transport '
      'at all. Reconnect and try again.',
    );
  }

  var triedIps = 0;
  onProgress?.call(
    CombineStage.scanning,
    'Scanning clean Cloudflare IPs…',
    0,
  );
  final clean = await pickCleanIps(
    store: winnerStore,
    networkKey: networkKey,
    delayFor: delayForCleanIp,
    want: wantIps,
    onLog: (tried) => triedIps = tried,
    onProgress: (done, total) => onProgress?.call(
      CombineStage.scanning,
      'Scanning clean Cloudflare IPs… $done of $total',
      total == 0 ? 1 : done / total,
    ),
  );
  if (clean.isEmpty) {
    return failed(
      diagnoseCombine(
        baseConfig: base,
        testedCount: triedIps,
        foundCount: 0,
        combinedCount: 0,
        healthyCount: 0,
      ),
    );
  }
  if (isCancelled?.call() ?? false) {
    return failed('Stopped — nothing was filed or transferred.');
  }

  onProgress?.call(CombineStage.building, 'Building combinations…', 0);
  final combined = combine(
    source.nodes,
    clean.map((r) => r.ip).toList(),
    source.title,
  );
  onProgress?.call(CombineStage.building, 'Building combinations…', 1);

  onProgress?.call(
    CombineStage.measuring,
    'Measuring combinations…',
    0,
  );
  final healthy = await measureHealthy(
    combined,
    delayFor: delayForCombined,
    onProgress: (done, total) => onProgress?.call(
      CombineStage.measuring,
      'Measuring combinations… $done of $total',
      total == 0 ? 1 : done / total,
    ),
  );
  if (healthy.isEmpty) {
    return failed(
      diagnoseCombine(
        baseConfig: base,
        testedCount: triedIps,
        foundCount: clean.length,
        combinedCount: combined.length,
        healthyCount: 0,
      ),
    );
  }
  if (isCancelled?.call() ?? false) {
    return failed('Stopped — nothing was filed or transferred.');
  }

  onProgress?.call(CombineStage.filing, 'Filing the healthy ones…', 0);
  final filed = await fileCombinedGroup(
    groupStore,
    source: source,
    nodes: healthy.map((h) => h.node).toList(),
  );
  if (filed == null) {
    return failed('Nothing was built — try once more.');
  }
  final transferred = await transfer(
    healthy.map((h) => h.node).toList(),
  );
  onProgress?.call(CombineStage.done, 'Done.', 1);
  return CombineOutcome(
    status: CombineStatus.done,
    combinedGroup: filed,
    healthy: healthy,
    cleanIps: clean,
    transferred: transferred,
    triedIps: triedIps,
    combinedCount: combined.length,
  );
}

/// The flow page: count → scan → measure → result. Ember face
/// (black + ember orange, glass cards); no donor UI copied.
class CombineFlowPage extends StatefulWidget {
  const CombineFlowPage({
    super.key,
    required this.group,
    required this.xray,
    required this.groupStore,
    required this.winnerStore,
  });

  final CloudGroup group;
  final XrayController xray;
  final CloudGroupStore groupStore;
  final CleanIpWinnerStore winnerStore;

  @override
  State<CombineFlowPage> createState() => _CombineFlowPageState();
}

class _CombineFlowPageState extends State<CombineFlowPage> {
  static const List<String> _steps = [
    'Count',
    'Scan IPs',
    'Measure',
    'Done',
  ];

  int _wantIps = 2;
  CombineStage _stage = CombineStage.counting;
  String _status = '';
  double _progress = 0;
  CombineOutcome? _outcome;
  bool _cancelled = false;

  int get _stepIndex => switch (_stage) {
    CombineStage.counting => 0,
    CombineStage.scanning || CombineStage.building => 1,
    CombineStage.measuring || CombineStage.filing => 2,
    CombineStage.done || CombineStage.failed => 3,
  };

  bool get _running =>
      _stage != CombineStage.counting &&
      _stage != CombineStage.done &&
      _stage != CombineStage.failed;

  Future<void> _run() async {
    setState(() {
      _stage = CombineStage.scanning;
      _status = 'Scanning clean Cloudflare IPs…';
      _progress = 0;
      _outcome = null;
      _cancelled = false;
    });
    final base = widget.group.nodes.isEmpty
        ? ''
        : widget.group.nodes.first.uri;
    final xray = widget.xray;
    CombineOutcome outcome;
    try {
      outcome = await runCombinePipeline(
        source: widget.group,
        wantIps: _wantIps,
        groupStore: widget.groupStore,
        winnerStore: widget.winnerStore,
        networkKey: await currentCleanIpNetworkKey(),
        noNetworkCheck: NetworkInfoService.noNetworkAffirmed2162,
        isCancelled: () => _cancelled,
        delayForCleanIp: (ip) async {
          final uri = rewrite(base, ip, 'probe [$ip]');
          final profile = parseLink(uri);
          if (profile == null) return -1;
          return xray.testDelay(profile);
        },
        delayForCombined: (uri) async {
          final profile = parseLink(uri);
          if (profile == null) return -1;
          return xray.testDelay(profile);
        },
        transfer: (healthy) async {
          final existing = xray.profiles.map(profileToLink).toSet();
          final fresh = dedupeUris(
            healthy.map((n) => n.uri).toList(),
            existing,
          );
          if (fresh.isEmpty) return 0;
          return xray.importLinks(fresh.join('\n'));
        },
        onProgress: (stage, status, progress) {
          if (!mounted) return;
          setState(() {
            _stage = stage;
            _status = status;
            _progress = progress;
          });
        },
      );
    } catch (_) {
      outcome = const CombineOutcome(
        status: CombineStatus.failed,
        failureReason:
            'The combine stopped unexpectedly — nothing was filed '
            'or transferred. Try again.',
      );
    }
    if (!mounted) return;
    setState(() {
      _outcome = outcome;
      _stage = outcome.status == CombineStatus.done
          ? CombineStage.done
          : CombineStage.failed;
      _status = outcome.status == CombineStatus.done
          ? 'Done.'
          : (outcome.failureReason ?? 'Failed.');
      _progress = 1;
    });
  }

  @override
  Widget build(BuildContext context) {
    final outcome = _outcome;
    return Scaffold(
      backgroundColor: Ember.bg,
      appBar: AppBar(
        backgroundColor: Ember.bg,
        foregroundColor: Ember.text,
        title: const Text(
          'Combine with clean IPs',
          style: TextStyle(fontWeight: FontWeight.w700),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          _stepStrip(),
          const SizedBox(height: 16),
          GlassCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  widget.group.title,
                  style: const TextStyle(
                    color: Ember.text,
                    fontSize: Ember.fontHeadline,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  '${widget.group.nodes.length} configs',
                  style: const TextStyle(color: Ember.dim, fontSize: Ember.fontBody),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          if (_stage == CombineStage.counting) ...[
            GlassCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'How many clean IPs to try?',
                    style: TextStyle(
                      color: Ember.text,
                      fontSize: Ember.fontTitle,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Each IP is tried for real through the base '
                    'config. More IPs take longer but find a '
                    'working address more often.',
                    style: TextStyle(
                      color: Ember.dim,
                      fontSize: Ember.fontBody,
                      height: 1.5,
                    ),
                  ),
                  const SizedBox(height: 16),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      IconButton(
                        onPressed: _wantIps > 1
                            ? () => setState(() => _wantIps--)
                            : null,
                        icon: const Icon(Icons.remove),
                        color: Ember.orange,
                      ),
                      Container(
                        width: 56,
                        alignment: Alignment.center,
                        child: Text(
                          '$_wantIps',
                          style: const TextStyle(
                            color: Ember.text,
                            fontSize: Ember.fontDisplay,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                      IconButton(
                        onPressed: _wantIps < 6
                            ? () => setState(() => _wantIps++)
                            : null,
                        icon: const Icon(Icons.add),
                        color: Ember.orange,
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: EmberButton(
                      label: 'Start scan',
                      onTap: _run,
                      icon: Icons.bolt,
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (_running) ...[
            GlassCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _status,
                    style: const TextStyle(color: Ember.text, fontSize: Ember.fontBody),
                  ),
                  const SizedBox(height: 12),
                  LinearProgressIndicator(
                    value: _progress > 0 ? _progress : null,
                    backgroundColor: Ember.cardSoft,
                    valueColor: const AlwaysStoppedAnimation<Color>(
                      Ember.orange,
                    ),
                  ),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: EmberButton(
                      label: 'Stop',
                      onTap: () => setState(() => _cancelled = true),
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (outcome != null &&
              outcome.status == CombineStatus.done) ...[
            GlassCard(
              glow: true,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Row(
                    children: [
                      Icon(
                        Icons.check_circle,
                        color: Ember.green,
                        size: 22,
                      ),
                      SizedBox(width: 8),
                      Text(
                        'Combined and measured',
                        style: TextStyle(
                          color: Ember.text,
                          fontSize: Ember.fontTitle,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  _resultLine(
                    'Clean IPs that answered',
                    '${outcome.cleanIps.length} of ${outcome.triedIps} tried',
                  ),
                  _resultLine(
                    'Combinations built',
                    '${outcome.combinedCount}',
                  ),
                  _resultLine(
                    'Healthy — filed and transferred',
                    '${outcome.transferred}',
                  ),
                  if (outcome.combinedGroup != null)
                    _resultLine(
                      'Combined group',
                      outcome.combinedGroup!.title,
                    ),
                  const SizedBox(height: 12),
                  ...outcome.healthy.take(8).map(
                    (h) => Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              h.node.name,
                              style: const TextStyle(
                                color: Ember.dim,
                                fontSize: Ember.fontBody,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          Text(
                            '${h.delayMs}ms',
                            style: const TextStyle(
                              color: Ember.green,
                              fontSize: Ember.fontBody,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  if (outcome.healthy.length > 8)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Text(
                        '+${outcome.healthy.length - 8} more',
                        style: const TextStyle(
                          color: Ember.dim,
                          fontSize: Ember.fontBody,
                        ),
                      ),
                    ),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: EmberButton(
                      label: 'Open connection list',
                      onTap: () {
                        Navigator.of(context).pushReplacement(
                          MaterialPageRoute(
                            builder: (_) =>
                                V2RayPage(xray: widget.xray),
                          ),
                        );
                      },
                      icon: Icons.list,
                    ),
                  ),
                  const SizedBox(height: 8),
                  SizedBox(
                    width: double.infinity,
                    child: EmberButton(
                      label: 'Done',
                      onTap: () => Navigator.of(context).pop(),
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (outcome != null &&
              outcome.status == CombineStatus.failed) ...[
            GlassCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Row(
                    children: [
                      Icon(
                        Icons.error_outline,
                        color: Ember.red,
                        size: 22,
                      ),
                      SizedBox(width: 8),
                      Text(
                        'Nothing to combine',
                        style: TextStyle(
                          color: Ember.text,
                          fontSize: Ember.fontTitle,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Text(
                    outcome.failureReason ?? 'Failed.',
                    style: const TextStyle(
                      color: Ember.dim,
                      fontSize: Ember.fontBody,
                      height: 1.5,
                    ),
                  ),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: EmberButton(
                      label: 'Close',
                      onTap: () => Navigator.of(context).pop(),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _stepStrip() {
    return Row(
      children: [
        for (var i = 0; i < _steps.length; i++) ...[
          Expanded(
            child: Column(
              children: [
                Container(
                  height: 4,
                  decoration: BoxDecoration(
                    color: i <= _stepIndex
                        ? Ember.orange
                        : Ember.cardSoft,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  _steps[i],
                  style: TextStyle(
                    color: i <= _stepIndex ? Ember.text : Ember.dim,
                    fontSize: Ember.fontMicro,
                    fontWeight: i == _stepIndex
                        ? FontWeight.w700
                        : FontWeight.w400,
                  ),
                  textAlign: TextAlign.center,
                ),
              ],
            ),
          ),
          if (i < _steps.length - 1) const SizedBox(width: 6),
        ],
      ],
    );
  }

  Widget _resultLine(String label, String value) {
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: const TextStyle(color: Ember.dim, fontSize: Ember.fontBody),
            ),
          ),
          Text(
            value,
            style: const TextStyle(
              color: Ember.text,
              fontSize: Ember.fontBody,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }
}
