/// Build 2176 (component 5): the CFNet manager — a Dart port of the
/// donor's `CfNetManager` (scanner/engines/cfnet/CfNetManager.kt),
/// per-stage: the point the rest of the app calls to reach Cloudflare.
///
///  - [saved]: the stored winner for a stage, when it is still fresh.
///  - [ensure]: the saved winner when `provenWithin(freshMs)`, else a
///    bounded [StrategyEngine] discovery.
///  - [diagnose]: a full discovery run for a stage.
///  - [identityExchange]: the call the WARP identity path makes —
///    through the saved IDENTITY winner when there is one, else
///    direct. (The donor's learned-route carrier and the front route
///    are Kotlin-only; the Dart exchange is direct, and records the
///    outcome like any other attempt.)
///  - [report]: record one stage outcome into the store (what the
///    identity registration calls after a success).
///
/// DEFAULT OFF (build 2176, standing law): [enabled] starts false.
/// While disabled, [saved]/[ensure]/[diagnose]/[identityExchange]
/// answer null / skipped and record nothing. The Doctor page enables
/// its own manager only for a user-started diagnosis run; no other
/// caller exists in this build, and the live runtime surface that
/// would turn a winner into a dial (`runtimePath`, `configure`,
/// `apply`, `controlInterceptor`, `probeLine`/`classify`,
/// `handshakeParams`, `scanPort` — donor `CfNetManager.kt`) is NOT
/// ported at all, so there is no code path from a learned winner to
/// a live dial (build 2176 log, CFNET-RUNTIME).
library;

import 'dart:convert';

import '../cloudflare/cloudflare_http.dart';
import 'cf_model.dart';
import 'cf_validators.dart';
import 'strategy_engine.dart';
import 'strategy_store.dart';

/// The manager: one per app, built over the shared store + registry.
class CfNetManager {
  CfNetManager({
    required this.store,
    required this.registry,
    required this.http,
    ValidatorInputs Function()? inputs,
    Future<ValidationResult> Function(CfStrategy strategy, CfStage stage)? measure,
    this.enabled = false,
  })  : _inputs = inputs ?? (() => const ValidatorInputs()),
        _measure = measure {
    _engine = StrategyEngine(
      registry: registry,
      store: store,
      validate: cfValidatorFactory(http: http, inputs: _inputs, measure: _measure),
    );
  }

  final StrategyStore store;
  final StrategyRegistry registry;
  final CloudflareHttp http;
  final ValidatorInputs Function() _inputs;
  final Future<ValidationResult> Function(CfStrategy strategy, CfStage stage)? _measure;

  /// DEFAULT OFF. The Doctor page sets this true only for a
  /// user-started diagnosis run.
  bool enabled;

  /// True when a DATA measure is wired (a throwaway-core run of the
  /// shaped config). Without one, DATA stages cannot be proven —
  /// the Doctor reports them SKIPPED instead of a fake FAIL.
  bool get hasDataMeasure => _measure != null;

  late final StrategyEngine _engine;

  /// The prerequisites true on this run, from the caller's inputs
  /// (donor `EngineContext`).
  Set<Prereq> _satisfied() {
    final inputs = _inputs();
    return {
      if (inputs.account != null) Prereq.account,
      if (inputs.relayBase != null) Prereq.workerDeployed,
      if (inputs.hasIpv6Route) Prereq.ipv6Route,
      if (inputs.xhttpTransport) Prereq.xhttpConfig,
    };
  }

  /// The baseline strategy: the config exactly as written. What a
  /// run with no proven winner uses (donor `asIs()`).
  CfStrategy asIs() => registry.byId('dat_asis_v4')!;

  /// The stored winner for [stage] on [network]: the fast-path
  /// winner (recent success, confident, same signature) — donor
  /// `saved()`, which carries NO freshness window. Freshness is
  /// [ensure]'s job, not this one's.
  Future<CfStrategy?> saved(
    String network,
    CfStage stage, {
    String signature = '',
    int? nowMs,
  }) async {
    if (!enabled) return null;
    final candidates = registry.forStage(stage, _satisfied());
    return store.fastPath(network, stage, candidates, signature: signature, nowMs: nowMs);
  }

  /// The winner for [stage]: the saved one when it succeeded within
  /// [freshMs] (donor default 20 minutes), else a bounded discovery.
  /// Returns null when nothing was proven.
  Future<CfStrategy?> ensure(
    String network,
    CfStage stage, {
    int freshMs = 20 * 60 * 1000,
    String signature = '',
    int? deadlineMs,
  }) async {
    if (!enabled) return null;
    final fresh = await saved(network, stage, signature: signature);
    if (fresh != null &&
        await store.provenWithin(network, stage, fresh.id, freshMs, signature: signature)) {
      return fresh;
    }
    final outcome = await diagnose(network, stage, signature: signature, deadlineMs: deadlineMs);
    return outcome.winner;
  }

  /// A full discovery run for [stage] on [network]. Missing
  /// prerequisites short-circuit with `skippedReason` set to
  /// `prerequisite:<what>` (donor `diagnose`), never as a pass.
  /// [deadlineMs] defaults to the donor's per-stage budget: SCAN /
  /// CONNECT 180 s, IDENTITY 150 s, DEPLOY 150 s, ACCOUNT / CONFIG
  /// 120 s.
  Future<StageOutcome> diagnose(
    String network,
    CfStage stage, {
    String signature = '',
    int? deadlineMs,
  }) async {
    if (!enabled) {
      return StageOutcome(
        stage: stage,
        winner: null,
        result: null,
        tried: const [],
        skippedReason: 'disabled',
      );
    }
    final inputs = _inputs();
    final missing = switch (stage) {
      CfStage.account || CfStage.deploy =>
        inputs.account == null ? 'prerequisite:no_account' : null,
      CfStage.config =>
        inputs.configJson == null ? 'prerequisite:no_config' : null,
      _ => null,
    };
    if (missing != null) {
      return StageOutcome(
        stage: stage,
        winner: null,
        result: null,
        tried: const [],
        skippedReason: missing,
      );
    }
    final budget = deadlineMs ??
        switch (stage) {
          CfStage.scan || CfStage.connect => 180000,
          CfStage.identity => 150000,
          CfStage.deploy => 150000,
          _ => 120000,
        };
    return _engine.best(
      stage,
      EngineContext(network: network, satisfied: _satisfied(), signature: signature),
      deadlineMs: budget,
    );
  }

  /// The identity exchange: one request to the WARP registration API
  /// ([method] + [path] + JSON [body]) through the saved IDENTITY
  /// winner when there is one, else direct. Returns the parsed JSON
  /// answer, or throws [CloudflareApiException].
  ///
  /// Dart degradation (recorded): the donor's learned-route carrier
  /// and the WarpApiFront carrier are Kotlin-only — the Dart exchange
  /// is direct (or via the relay base when the caller passes one).
  /// The outcome is recorded into the store like any other attempt.
  Future<Map<String, dynamic>> identityExchange(
    String network,
    String method,
    String path,
    Map<String, String> headers,
    String body, {
    String? relayBase,
    String signature = '',
  }) async {
    if (!enabled) {
      throw StateError('CFNet is off (build 2176: diagnosis only, DEFAULT OFF)');
    }
    final winner = relayBase != null
        ? registry.byId('id_relay')
        : await saved(network, CfStage.identity, signature: signature);
    final base = relayBase ?? 'https://api.cloudflareclient.com';
    final started = DateTime.now();
    try {
      final r = await http.request(
        method,
        Uri.parse('$base$path'),
        headers: headers,
        body: body,
        timeout: const Duration(seconds: 25),
      );
      final ms = DateTime.now().difference(started).inMilliseconds;
      if (r.status < 200 || r.status >= 300) {
        throw CloudflareApiException(
          'HTTP ${r.status}',
          status: r.status,
          cfCode: cfErrorCode(r.body),
        );
      }
      if (winner != null) {
        await store.record(
          network,
          CfStage.identity,
          winner.id,
          ok: true,
          latencyMs: ms,
          signature: signature,
        );
      }
      try {
        final parsed = jsonDecode(r.body);
        if (parsed is Map<String, dynamic>) return parsed;
      } catch (_) {}
      return {};
    } on CloudflareApiException catch (e) {
      if (winner != null) {
        await store.record(
          network,
          CfStage.identity,
          winner.id,
          ok: false,
          latencyMs: DateTime.now().difference(started).inMilliseconds,
          failure: e.status == 429
              ? FailureClass.rateLimited
              : e.status == 401 || e.status == 403
                  ? FailureClass.authFailure
                  : FailureClass.apiFailure,
          signature: signature,
        );
      }
      rethrow;
    }
  }

  /// Record one stage outcome (the identity registration's success
  /// path calls this after a proven registration). Donor `report`:
  /// route-neutral verdicts (auth, rate limit, API error) are not
  /// evidence against the route and are not recorded.
  Future<void> report(
    String network,
    CfStage stage,
    String strategyId,
    ValidationResult result, {
    String signature = '',
  }) async {
    if (!enabled) return;
    if (!result.ok && !(result.failure?.countsAgainstStrategy ?? false)) {
      return;
    }
    await store.record(
      network,
      stage,
      strategyId,
      ok: result.ok,
      latencyMs: result.latencyMs,
      failure: result.failure,
      signature: signature,
    );
  }
}
