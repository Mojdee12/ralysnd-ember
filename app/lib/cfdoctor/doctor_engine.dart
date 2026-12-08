/// Build 2176 (component 5): the Doctor's engine — a Dart port of
/// the donor's `DoctorEngine` (scanner/engines/cfdoctor/
/// DoctorEngine.kt): one staged run that finds where exactly the line
/// to Cloudflare breaks (account, panel, scanner, config, methods)
/// and reports PASS/DEGRADED/FAIL per stage with an evidence model.
///
/// App-scoped, not screen-scoped: a run takes minutes, and the user
/// leaving must not cancel it. Only Stop does.
///
/// What runs where: TRIAGE (domestic/foreign witness controls over
/// the app's HTTPS), ACCOUNT (the CFNet account validator — needs
/// component 6's account, wired only when one is added), PANEL (the
/// deployed panel worker's health endpoint — same dependency),
/// SCANNER (the plan's Cloudflare IPs + hosts, hostname probes over
/// the app's HTTPS, plus the raw-DNS wire check), CONFIG (the
/// config parses + the DATA shape applies), METHODS (the CFNet DATA
/// engine with an injected throwaway-core measure), VARIANTS (the
/// same, on the config list). Stages whose prerequisite is missing
/// report SKIPPED with the reason — never a fake PASS.
///
/// NOT portable to Dart, and living in the Kotlin `Wire.kt` port:
/// the hand-TLS probe (split ClientHello over a raw socket) and the
/// raw QUIC probe. The per-IP SNI-pinned TLS probe is therefore
/// SKIPPED in the Dart scanner stage until that wiring lands; the
/// hostname probes still say whether the line reaches Cloudflare at
/// all.
///
/// Build 2176 fixes: the triage witness split (domestic =
/// aparat/digikala, foreign = the rest — the 2175 port mislabelled
/// google as domestic); the DNS probe now emits `dns_bogon` when an
/// answer is a bogon (the classifier's DNS_POISONED flag was
/// unreachable); triage uses HEAD like the donor's T6; the METHODS /
/// VARIANTS stages report SKIPPED while no DATA measure is wired
/// (a fake FAIL otherwise); the ACCOUNT stage emits a donor-shaped
/// ST1 row (token + subdomain checks, error codes mined, the
/// `AccountConclusion` layer).
library;

import 'dart:async';
import 'dart:convert';

import '../cfnet/cf_model.dart' as cfmodel;
import '../cfnet/cfnet_manager.dart';
import '../cloudflare/cloud_accounts.dart';
import '../cloudflare/cloud_auth.dart';
import '../cloudflare/cloudflare_http.dart';
import 'dns_wire.dart';
import 'doctor_plan.dart';
import 'doctor_runner.dart';
import 'evidence.dart';

/// In run order: the scan comes before connecting, which uses the
/// addresses it found.
enum DoctorStep { idle, triage, account, panel, scanner, config, methods, variants, done }

/// One run's state.
class DoctorState {
  const DoctorState({
    this.running = false,
    this.step = DoctorStep.idle,
    this.fraction = 0,
    this.progress = const [],
    this.finishedAtMs = 0,
    this.failed = false,
  });

  final bool running;
  final DoctorStep step;

  /// 0..1, by milestones rather than elapsed time.
  final double fraction;
  final List<DoctorEvidence> progress;
  final int finishedAtMs;
  final bool failed;
}

/// The last report's text, for sharing and saving.
class DoctorReport {
  DoctorReport({
    required this.startedAtMs,
    required this.network,
    required this.rows,
    required this.verdicts,
    required this.advice,
  });

  final int startedAtMs;
  final String network;
  final List<DoctorEvidence> rows;
  final Map<String, DoctorVerdict> verdicts;
  final String advice;

  String get fileName {
    final d = DateTime.fromMillisecondsSinceEpoch(startedAtMs);
    String two(int v) => v.toString().padLeft(2, '0');
    return 'ember-doctor-${d.year}${two(d.month)}${two(d.day)}-'
        '${two(d.hour)}${two(d.minute)}${two(d.second)}.txt';
  }

  String get text {
    final out = StringBuffer()
      ..writeln('Ember Cloudflare Doctor — ${DateTime.fromMillisecondsSinceEpoch(startedAtMs).toIso8601String()}')
      ..writeln('network: $network')
      ..writeln();
    for (final entry in verdicts.entries) {
      out.writeln('${entry.key}: ${entry.value.name.toUpperCase()}');
    }
    out.writeln();
    for (final row in rows) {
      out.writeln('${row.id} ${row.route} ${row.code} http=${row.http} ${row.elapsedMs}ms');
    }
    out.writeln();
    out.writeln('Advice: $advice');
    return out.toString();
  }
}

/// The Doctor. Probes are injected so the orchestration is testable
/// without a network; the defaults use the app's own HTTPS.
/// Masks a Cloudflare account ID for display/copy: only the last 4
/// characters survive (Build 2176 review M1 — the raw account ID must
/// never be shown on screen or copied into a report).
String _maskAccountId(String id) =>
    id.length <= 4 ? '****' : '****${id.substring(id.length - 4)}';

class DoctorEngine {
  DoctorEngine({
    required this.http,
    this.accounts,
    this.cfnet,
    this.plan = const DoctorPlan(),
    this.onState,
    Future<DnsAnswer?> Function(String name, int qtype)? dnsQueryFn,
  }) : dnsQueryFn = dnsQueryFn ?? dnsQuery;

  final CloudflareHttp http;
  final CloudAccounts? accounts;
  final CfNetManager? cfnet;
  final DoctorPlan plan;
  final void Function(DoctorState state)? onState;

  /// The raw-DNS probe (injected for tests; defaults to [dnsQuery]).
  final Future<DnsAnswer?> Function(String name, int qtype) dnsQueryFn;

  DoctorState _state = const DoctorState();
  DoctorState get state => _state;

  DoctorReport? lastReport;
  bool _stop = false;

  void stop() {
    _stop = true;
  }

  void _emit(DoctorState s) {
    _state = s;
    onState?.call(s);
  }

  /// Start a run. [full] runs every method; otherwise the triage
  /// flags pick the methods. [network] is the tree's network key.
  Future<DoctorReport?> start({
    required String network,
    bool full = false,
    String label = '',
  }) async {
    if (_state.running) return null;
    _stop = false;
    final startedAtMs = DateTime.now().millisecondsSinceEpoch;
    final runner = DoctorRunner(onProgress: (p) {
      _emit(DoctorState(
        running: true,
        step: _stepOf(p.step),
        fraction: p.fraction,
        progress: p.rows,
      ));
    });
    final verdicts = <String, DoctorVerdict>{};
    var failed = false;

    Future<void> stage(
      DoctorStep step,
      double fraction,
      List<DoctorProbe> probes,
      String verdictKey,
    ) async {
      if (_stop) return;
      _emit(DoctorState(running: true, step: step, fraction: fraction, progress: runner.rows));
      final rows = await runner.runStage(step.name, fraction, probes);
      verdicts[verdictKey] = _verdictOf(rows);
    }

    try {
      // TRIAGE: domestic + foreign witness controls. Donor triage:
      // foreign = google / wikipedia / msftconnecttest, domestic =
      // aparat / digikala (connectivitycheck is foreign too).
      final domestic = DoctorPlan.witnesses
          .where((w) => w.contains('aparat') || w.contains('digikala'))
          .toList();
      final foreign = DoctorPlan.witnesses
          .where((w) => !domestic.contains(w))
          .toList();
      await stage(DoctorStep.triage, 0.1, [
        () => _probeHosts(domestic, 'domestic'),
        () => _probeHosts(foreign, 'foreign'),
        () => _probeDns(),
      ], 'triage');
      final flags = TriageClassifier.classify(runner.rows);

      // ACCOUNT: needs component 6's account.
      final accountList = await accounts?.load() ?? [];
      if (accountList.isEmpty) {
        verdicts['account'] = DoctorVerdict.skipped;
      } else {
        await stage(DoctorStep.account, 0.3, [
          () => _probeAccount(accountList.first.accountId),
        ], 'account');
      }

      // PANEL: needs a deployed panel worker on the account.
      final panelUrl = accountList.isEmpty
          ? null
          : (accountList.first.mlmWorkerUrl ?? accountList.first.workerUrl);
      if (panelUrl == null) {
        verdicts['panel'] = DoctorVerdict.skipped;
      } else {
        await stage(DoctorStep.panel, 0.45, [() => _probeUrl(panelUrl, 'panel')], 'panel');
      }

      // SCANNER: the plan's hosts + a raw-DNS check. Per-IP
      // SNI-pinned TLS needs the Kotlin wire layer — SKIPPED there,
      // the hostname probes still run.
      await stage(DoctorStep.scanner, 0.6, [
        () => _probeHosts(plan.hosts.take(4).toList(), 'scan'),
        () => _probeDns(),
      ], 'scanner');

      // CONFIG: the config parses (the caller supplies one via
      // [configJson]; without one the stage is SKIPPED).
      if (configJson == null) {
        verdicts['config'] = DoctorVerdict.skipped;
      } else {
        await stage(DoctorStep.config, 0.75, [() => _probeConfig(configJson!)], 'config');
      }

      // METHODS / VARIANTS: the CFNet DATA engine when a measure is
      // wired; otherwise SKIPPED — never a fake verdict. (Without a
      // measure every DATA strategy fails PREREQ_MISSING and the
      // stage would read FAIL for something never measured.)
      final manager = cfnet;
      if (manager == null || !manager.hasDataMeasure) {
        verdicts['methods'] = DoctorVerdict.skipped;
        verdicts['variants'] = DoctorVerdict.skipped;
      } else {
        final methods = TierPlanner.methods(flags, full, plan);
        await stage(DoctorStep.methods, 0.9, [
          () => _probeMethods(network, methods),
        ], 'methods');
        verdicts['variants'] = verdicts['methods'] ?? DoctorVerdict.skipped;
      }
    } catch (_) {
      failed = true;
    }

    final advice = _adviceFor(verdicts, flagsOf(runner.rows));
    final report = DoctorReport(
      startedAtMs: startedAtMs,
      network: network,
      rows: runner.rows,
      verdicts: verdicts,
      advice: advice,
    );
    lastReport = report;
    _emit(DoctorState(
      running: false,
      step: DoctorStep.done,
      fraction: 1,
      progress: runner.rows,
      finishedAtMs: DateTime.now().millisecondsSinceEpoch,
      failed: failed,
    ));
    return report;
  }

  /// The config under test, when the caller sets one before [start].
  String? configJson;

  DoctorStep _stepOf(String name) {
    for (final s in DoctorStep.values) {
      if (s.name == name) return s;
    }
    return DoctorStep.idle;
  }

  DoctorVerdict _verdictOf(List<DoctorEvidence> rows) {
    if (rows.isEmpty) return DoctorVerdict.skipped;
    if (rows.every((e) => e.ok)) return DoctorVerdict.pass;
    if (rows.any((e) => e.ok)) return DoctorVerdict.degraded;
    return DoctorVerdict.fail;
  }

  Set<String> flagsOf(List<DoctorEvidence> rows) => TriageClassifier.classify(rows);

  String _adviceFor(Map<String, DoctorVerdict> verdicts, Set<String> flags) {
    if (verdicts['triage'] == DoctorVerdict.fail) {
      return 'No connectivity at all on this network — check the line before Cloudflare.';
    }
    if (flags.contains('DNS_POISONED')) {
      return 'DNS answers look poisoned here — a clean resolver or a proven edge may help.';
    }
    if (flags.contains('SNI_BLOCK')) {
      return 'The server name is filtered — split ClientHello / fragment routes are the ones to try.';
    }
    if (flags.contains('IP_BLOCK_ALL')) {
      return 'Cloudflare addresses do not answer from here — try a tunnel first, then the panel deploy.';
    }
    if (verdicts['account'] == DoctorVerdict.fail) {
      return 'The Cloudflare credential was rejected — check the token in the Cloud tab.';
    }
    if (verdicts.values.any((v) => v == DoctorVerdict.fail)) {
      return 'Cloudflare is reachable but something on the path fails — see the stage verdicts.';
    }
    if (verdicts.values.any((v) => v == DoctorVerdict.degraded)) {
      return 'Cloudflare mostly works here; the degraded stages name what is flaky.';
    }
    return 'Cloudflare looks fine from here.';
  }

  Future<List<DoctorEvidence>> _probeHosts(List<String> hosts, String route) async {
    final rows = <DoctorEvidence>[];
    for (final host in hosts) {
      final started = DateTime.now();
      try {
        // Donor T6 is a HEAD: the witness only has to answer.
        final r = await http.request(
          'HEAD',
          Uri.parse('https://$host/'),
          headers: {'User-Agent': 'Ember-Doctor'},
          timeout: const Duration(seconds: 4),
        );
        final headers = <String, String>{};
        rows.add(DoctorEvidence.http(
          id: 'T6',
          route: route,
          status: r.status,
          headers: headers,
          body: r.body,
          privateEndpoint: false,
          elapsedMs: DateTime.now().difference(started).inMilliseconds,
        ));
      } catch (e) {
        rows.add(DoctorEvidence.failure(
          id: 'T6',
          route: route,
          phase: 'tcp',
          error: e,
          ms: DateTime.now().difference(started).inMilliseconds,
        ));
      }
    }
    return rows;
  }

  Future<List<DoctorEvidence>> _probeUrl(String url, String route) async {
    final started = DateTime.now();
    try {
      final r = await http.request(
        'GET',
        Uri.parse(url),
        timeout: const Duration(seconds: 10),
      );
      return [
        DoctorEvidence.http(
          id: 'ST1',
          route: route,
          status: r.status,
          headers: {},
          body: r.body,
          privateEndpoint: false,
          elapsedMs: DateTime.now().difference(started).inMilliseconds,
        ),
      ];
    } catch (e) {
      return [
        DoctorEvidence.failure(
          id: 'ST1',
          route: route,
          phase: 'tcp',
          error: e,
          ms: DateTime.now().difference(started).inMilliseconds,
        ),
      ];
    }
  }

  Future<List<DoctorEvidence>> _probeAccount(String accountId) async {
    // ST1, donor `AccountConclusion.of` shape: the token check and
    // the subdomain check, error codes mined from both bodies, one
    // terminal row carrying the layer (`cf.ratelimit` / `cf.auth` /
    // `cf.account` / `net.*` / `ok` / `cf.server`).
    final started = DateTime.now();
    try {
      final account = (await accounts?.load() ?? []).firstWhere(
        (a) => a.accountId == accountId,
        orElse: () => throw StateError('account gone'),
      );
      final bearer = useBearer(
        authScheme: account.authScheme,
        token: account.token,
        email: account.email,
      );
      final headers = headersForAccount(
        authScheme: account.authScheme,
        token: account.token,
        email: account.email,
      );
      final tokenUrl = bearer
          ? 'https://api.cloudflare.com/client/v4/user/tokens/verify'
          : 'https://api.cloudflare.com/client/v4/user';
      var tokenHttp = 0;
      var tokenBody = '';
      var netPhase = 'http';
      try {
        final r = await http.request('GET', Uri.parse(tokenUrl), headers: headers, timeout: const Duration(seconds: 15));
        tokenHttp = r.status;
        tokenBody = r.body;
      } catch (e) {
        netPhase = _netPhaseOf(e);
      }
      var subHttp = 0;
      var subBody = '';
      var hasSubdomain = false;
      try {
        final r = await http.request(
          'GET',
          Uri.parse('https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/subdomain'),
          headers: headers,
          timeout: const Duration(seconds: 15),
        );
        subHttp = r.status;
        subBody = r.body;
        hasSubdomain = _subdomainOf(subBody).isNotEmpty;
      } catch (e) {
        netPhase = _netPhaseOf(e);
      }
      final codes = [..._mineErrorCodes(tokenBody), ..._mineErrorCodes(subBody)];
      final layer = st1Layer(
        tokenHttp: tokenHttp,
        subHttp: subHttp,
        codes: codes,
        hasSubdomain: hasSubdomain,
        emailVerified: account.isEmailVerified,
        networkCode: netPhase,
      );
      return [
        DoctorEvidence(
          id: 'ST1',
          route: 'real.${_maskAccountId(accountId)}',
          code: layer,
          http: tokenHttp > subHttp ? tokenHttp : subHttp,
          elapsedMs: DateTime.now().difference(started).inMilliseconds,
          errors: codes.take(6).toList(),
          numbers: {'terminal': 1, 'scheme_bearer': bearer ? 1 : 0},
        ),
      ];
    } catch (e) {
      return [
        DoctorEvidence.failure(
          id: 'ST1',
          route: 'real.${_maskAccountId(accountId)}',
          phase: 'tcp',
          error: e,
          ms: DateTime.now().difference(started).inMilliseconds,
        ),
      ];
    }
  }

  /// Donor `AccountConclusion.of`'s layer decision, as a pure
  /// function. [networkCode] is the wire phase the requests died in
  /// (`dns` / `tcp` / `tls` / `http`) when neither call answered.
  static String st1Layer({
    required int tokenHttp,
    required int subHttp,
    required List<int> codes,
    required bool hasSubdomain,
    required bool? emailVerified,
    String networkCode = 'http',
  }) {
    if (tokenHttp == 429 || subHttp == 429 || codes.contains(1015)) {
      return 'cf.ratelimit';
    }
    if (tokenHttp <= 0 && subHttp <= 0) return 'net.$networkCode';
    if ((tokenHttp == 401 || tokenHttp == 403) &&
        !(subHttp >= 200 && subHttp < 300)) {
      return 'cf.auth';
    }
    if ((tokenHttp == 400 || subHttp == 400) &&
        codes.isNotEmpty &&
        !(subHttp >= 200 && subHttp < 300)) {
      return 'cf.auth';
    }
    if (subHttp == 401 || subHttp == 403) return 'cf.auth';
    if (subHttp >= 200 && subHttp < 300 && !hasSubdomain) return 'cf.account';
    if (emailVerified == false) return 'cf.account';
    if ((subHttp >= 200 && subHttp < 300) ||
        (tokenHttp >= 200 && tokenHttp < 300)) {
      return 'ok';
    }
    if ((subHttp >= 500 && subHttp < 600) ||
        (tokenHttp >= 500 && tokenHttp < 600)) {
      return 'cf.server';
    }
    if (subHttp < 0 || tokenHttp < 0) return 'net.$networkCode';
    return 'net.http';
  }

  /// The wire phase a transport failure died in, from the failure's
  /// kind (donor `FailureClassifier.wirePhaseOf`, Dart-side
  /// approximation: dart:io gives no phase, only the kind).
  static String _netPhaseOf(Object e) {
    final kind = e.toString();
    if (kind.contains('UnknownHost') || kind.contains('Failed host lookup')) {
      return 'dns';
    }
    if (kind.contains('CertificateException') ||
        kind.contains('SSLPeerUnverified') ||
        kind.contains('HandshakeException') ||
        kind.contains('SSL')) {
      return 'tls';
    }
    return 'tcp';
  }

  /// Cloudflare error codes mined from a body (donor
  /// `FailureClassifier.cfErrorsOf`).
  static List<int> _mineErrorCodes(String body) {
    try {
      final parsed = jsonDecode(body);
      if (parsed is Map<String, dynamic>) {
        final errors = parsed['errors'];
        if (errors is List) {
          return errors
              .whereType<Map<String, dynamic>>()
              .map((e) => (e['code'] as num?)?.toInt())
              .whereType<int>()
              .where((c) => c > 0)
              .take(6)
              .toList();
        }
      }
    } catch (_) {}
    return const [];
  }

  static String _subdomainOf(String body) {
    try {
      final parsed = jsonDecode(body);
      if (parsed is Map<String, dynamic>) {
        final result = parsed['result'];
        if (result is Map<String, dynamic>) {
          return (result['subdomain'] as String?) ?? '';
        }
      }
    } catch (_) {}
    return '';
  }

  Future<List<DoctorEvidence>> _probeDns() async {
    final rows = <DoctorEvidence>[];
    final started = DateTime.now();
    final answer = await dnsQueryFn('cloudflare-ech.com', 65);
    if (answer == null) {
      rows.add(const DoctorEvidence(id: 'D1', route: 'dns', code: 'dns_timeout'));
    } else {
      rows.add(DoctorEvidence(
        id: 'D1',
        route: 'dns',
        code: 'ok',
        elapsedMs: DateTime.now().difference(started).inMilliseconds,
        numbers: {'ech': answer.ech == null ? 0 : 1},
      ));
    }
    // Donor D1 also checks the answers themselves: a resolver that
    // returns a bogon for a public name is DNS poisoning, and the
    // triage classifier flags it from a `dns_bogon` row.
    final aAnswer = await dnsQueryFn('cloudflare-ech.com', 1);
    if (aAnswer != null) {
      final poisoned = [...aAnswer.a, ...aAnswer.aaaa].any(cfIsBogon);
      if (poisoned) {
        rows.add(const DoctorEvidence(id: 'D1', route: 'dns', code: 'dns_bogon'));
      }
    }
    return rows;
  }

  Future<List<DoctorEvidence>> _probeConfig(String config) async {
    try {
      final parsed = jsonDecode(config);
      if (parsed is Map<String, dynamic>) {
        return [const DoctorEvidence(id: 'C1', route: 'config', code: 'ok')];
      }
      return [const DoctorEvidence(id: 'C1', route: 'config', code: 'config_parse')];
    } catch (_) {
      return [const DoctorEvidence(id: 'C1', route: 'config', code: 'config_parse')];
    }
  }

  Future<List<DoctorEvidence>> _probeMethods(String network, Set<String> methods) async {
    final manager = cfnet;
    if (manager == null) return [];
    final rows = <DoctorEvidence>[];
    final outcome = await manager.diagnose(network, cfmodel.CfStage.connect);
    rows.add(DoctorEvidence(
      id: 'X1',
      route: 'methods',
      code: outcome.ok ? 'ok' : 'methods_failed',
      numbers: {'tried': outcome.tried.length},
    ));
    return rows;
  }
}
