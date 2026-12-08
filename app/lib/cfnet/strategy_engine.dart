/// Build 2176 (component 5): the strategy registry + engine — a Dart
/// port of the donor's `StrategyRegistry` / `StrategyEngine`
/// (scanner/engines/cfnet/StrategyRegistry.kt, StrategyEngine.kt).
///
/// The orchestration: for one stage on the current network it runs
/// the fast path (re-check the saved winner), then ranked fallback
/// discovery, proves each candidate with a REAL validator, records
/// every outcome, and returns the winner. It is pure — the validator
/// is injected — so the Detect → Test → Validate → Select → Persist →
/// Reuse → Monitor → Recover loop is unit-tested with a fake
/// validator, and the Dart layer only has to supply real ones
/// ([CfValidators]).
///
/// Self-healing is the fast path failing: the saved winner is
/// re-checked first, and if it no longer works it is recorded as a
/// failure (which drops its confidence and pushes it below untried
/// alternatives) and ranked fallback finds a replacement, which is
/// then saved as the new winner.
///
/// What is recorded is evidence ABOUT A STRATEGY only. An
/// authoritative answer from Cloudflare (a rejected credential, a rate
/// limit) proves the route carried the request, so it is not held
/// against the route; an attempt cut short by the stage deadline, or
/// cancelled because a sibling already won, is not evidence of
/// anything and is not recorded either.
///
/// Dart adaptation: the donor runs up to 3 validators in parallel
/// (coroutines) and cancels the siblings when one wins (recording
/// them CANCELLED, never as evidence); Dart runs them sequentially
/// in ranked order within the same deadline — same winners, slower
/// worst case. The budget (48 attempts, 150 s) is unchanged. The
/// donor's `family` ordering parameter is not ported: no caller in
/// Ember computes a firewall family (build 2176 log, CFNET-FAMILY).
library;

import 'dart:async';

import 'cf_model.dart';
import 'strategy_catalog.dart';
import 'strategy_store.dart';

/// The registry: the catalog, filtered by stage and prerequisites.
class StrategyRegistry {
  StrategyRegistry({List<CfStrategy>? strategies})
      : _strategies = strategies ?? buildStrategyCatalog();

  final List<CfStrategy> _strategies;

  List<CfStrategy> get all => List.unmodifiable(_strategies);

  CfStrategy? byId(String id) {
    for (final s in _strategies) {
      if (s.id == id) return s;
    }
    return null;
  }

  /// Candidates for [stage] whose prerequisites [satisfied] meets.
  List<CfStrategy> forStage(CfStage stage, Set<Prereq> satisfied) =>
      _strategies
          .where((s) => s.stages.contains(stage) && s.prereqs.every(satisfied.contains))
          .toList();
}

/// The context one validation runs in (network identity + the
/// prerequisites true on this run).
class EngineContext {
  const EngineContext({required this.network, this.satisfied = const {}, this.signature = ''});
  final String network;
  final Set<Prereq> satisfied;
  final String signature;
}

/// One stage's outcome.
class StageOutcome {
  const StageOutcome({
    required this.stage,
    required this.winner,
    required this.result,
    required this.tried,
    this.skippedReason,
    this.verdict,
    this.fromFastPath = false,
  });

  final CfStage stage;
  final CfStrategy? winner;
  final ValidationResult? result;

  /// Every strategy tried, in the order tried, with its outcome.
  final List<(CfStrategy, ValidationResult)> tried;

  /// Set when the stage could not run at all (no candidates after
  /// prereq filtering, a missing account).
  final String? skippedReason;

  /// A verdict no other strategy could change (a rejected credential).
  final FailureClass? verdict;
  final bool fromFastPath;

  bool get ok => winner != null;

  /// The most informative failure across everything tried.
  FailureClass? get dominantFailure {
    if (verdict != null) return verdict;
    final counts = <FailureClass, int>{};
    for (final (_, r) in tried) {
      final f = r.failure;
      if (f == null || f == FailureClass.cancelled) continue;
      counts[f] = (counts[f] ?? 0) + 1;
    }
    FailureClass? best;
    var bestCount = 0;
    counts.forEach((f, c) {
      if (c > bestCount) {
        best = f;
        bestCount = c;
      }
    });
    return best;
  }
}

/// The engine. [validate] proves one strategy for one stage with real
/// I/O; it must classify its own failure and never throw for a normal
/// failure.
class StrategyEngine {
  StrategyEngine({
    required this.registry,
    required this.store,
    required this.validate,
    this.onProgress,
  });

  final StrategyRegistry registry;
  final StrategyStore store;
  final Future<ValidationResult> Function(CfStrategy strategy, CfStage stage, EngineContext ctx) validate;
  final void Function(CfStage stage, CfStrategy strategy, ValidationResult? result)? onProgress;

  static const int defaultMaxAttempts = 48;
  static const int defaultDeadlineMs = 150000;

  /// Find and prove the best strategy for [stage]; records outcomes
  /// and returns the winner (or why not). [prefer] are strategy ids
  /// tried before the ranked rest, in order, right after the fast
  /// path — what a quick look at the line just saw pass. Only an
  /// order too: each is still proven here.
  Future<StageOutcome> best(
    CfStage stage,
    EngineContext ctx, {
    int maxAttempts = defaultMaxAttempts,
    int deadlineMs = defaultDeadlineMs,
    List<String> prefer = const [],
    int? nowMs,
  }) async {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final candidates = registry.forStage(stage, ctx.satisfied);
    if (candidates.isEmpty) {
      return StageOutcome(
        stage: stage,
        winner: null,
        result: null,
        tried: [],
        skippedReason: 'no_candidates',
      );
    }
    final tried = <(CfStrategy, ValidationResult)>[];
    final started = DateTime.now().millisecondsSinceEpoch;
    int remainingMs() => deadlineMs - (DateTime.now().millisecondsSinceEpoch - started);

    Future<({ValidationResult result, bool truncated})> attempt(CfStrategy s) async {
      onProgress?.call(stage, s, null);
      final allowance = s.timeoutMs < remainingMs() ? s.timeoutMs : remainingMs().clamp(1, 1 << 30);
      // Donor: when the stage deadline cuts the allowance short, a
      // TIMEOUT from that cut is not evidence against the strategy.
      final truncated = allowance < s.timeoutMs;
      ValidationResult r;
      try {
        r = await validate(s, stage, ctx).timeout(Duration(milliseconds: allowance));
      } on TimeoutException {
        r = ValidationResult.fail(
          FailureClass.timeout,
          allowance,
          truncated ? 'stage_deadline' : 'strategy_timeout',
        );
      } catch (e) {
        // Donor: a validator throwing for a non-timeout reason is an
        // UNKNOWN failure (with the exception's kind), not a timeout.
        r = ValidationResult.fail(
          FailureClass.unknown,
          0,
          e.runtimeType.toString(),
        );
      }
      onProgress?.call(stage, s, r);
      return (result: r, truncated: truncated);
    }

    Future<void> record(CfStrategy s, ValidationResult r, {bool truncated = false}) async {
      // Route-neutral verdicts are not evidence against the route,
      // and neither is a timeout the stage deadline itself caused.
      if (truncated && r.failure == FailureClass.timeout) return;
      if (r.ok || (r.failure?.countsAgainstStrategy ?? false)) {
        await store.record(
          ctx.network,
          stage,
          s.id,
          ok: r.ok,
          latencyMs: r.latencyMs,
          failure: r.failure,
          signature: ctx.signature,
        );
      }
    }

    // Fast path: the saved winner, re-checked first. Donor: one
    // retry on a network failure, while time remains for half the
    // winner's own timeout — a known winner is worth one retry
    // before a whole discovery is paid for.
    final fast = await store.fastPath(ctx.network, stage, candidates, signature: ctx.signature, nowMs: now);
    if (fast != null) {
      var (result: r, truncated: truncated) = await attempt(fast);
      await record(fast, r, truncated: truncated);
      if (!r.ok &&
          fast.retries > 0 &&
          (r.failure?.isNetwork ?? false) &&
          remainingMs() > fast.timeoutMs ~/ 2) {
        (result: r, truncated: truncated) = await attempt(fast);
        await record(fast, r, truncated: truncated);
      }
      if (r.ok) {
        return StageOutcome(stage: stage, winner: fast, result: r, tried: [(fast, r)], fromFastPath: true);
      }
      tried.add((fast, r));
      if (r.failure?.endsStage == true) {
        return StageOutcome(stage: stage, winner: null, result: null, tried: tried, verdict: r.failure);
      }
    }

    // Ranked fallback discovery (preferred first, then by score).
    final ranked = await store.rank(ctx.network, stage, candidates, signature: ctx.signature, nowMs: now);
    final ordered = <CfStrategy>[];
    for (final id in prefer) {
      final s = registry.byId(id);
      if (s != null && ranked.contains(s) && !ordered.contains(s) && !tried.any((t) => t.$1 == s)) {
        ordered.add(s);
      }
    }
    for (final s in ranked) {
      if (!ordered.contains(s) && !tried.any((t) => t.$1 == s)) ordered.add(s);
    }

    for (final s in ordered) {
      if (tried.length >= maxAttempts) break;
      if (remainingMs() <= 0) break;
      final (result: r, truncated: truncated) = await attempt(s);
      await record(s, r, truncated: truncated);
      tried.add((s, r));
      if (r.ok) {
        return StageOutcome(stage: stage, winner: s, result: r, tried: tried);
      }
      if (r.failure?.endsStage == true) {
        return StageOutcome(stage: stage, winner: null, result: null, tried: tried, verdict: r.failure);
      }
    }
    // Donor: no winner means no result (the last tried result is
    // not the stage's result).
    return StageOutcome(stage: stage, winner: null, result: null, tried: tried);
  }

  /// Report a runtime failure of a strategy that had been chosen
  /// (e.g. a live connection dropped), so its confidence falls and
  /// the next [best] call heals to a replacement. Pure bookkeeping.
  /// Uncalled in this build — the live runtime reporting surface
  /// stays unwired (build 2176 log, CFNET-RUNTIME).
  Future<void> reportRuntimeFailure(
    CfStage stage,
    String strategyId,
    String network,
    FailureClass failure, {
    String signature = '',
    int? nowMs,
  }) async {
    if (!failure.countsAgainstStrategy) return;
    await store.record(
      network,
      stage,
      strategyId,
      ok: false,
      latencyMs: 0,
      failure: failure,
      signature: signature,
      nowMs: nowMs,
    );
  }

  /// Report a runtime success (a live connection that carried data),
  /// to reinforce the winner. Pure bookkeeping; uncalled in this
  /// build (see [reportRuntimeFailure]).
  Future<void> reportRuntimeSuccess(
    CfStage stage,
    String strategyId,
    String network,
    int latencyMs, {
    String signature = '',
    int? nowMs,
  }) async {
    await store.record(
      network,
      stage,
      strategyId,
      ok: true,
      latencyMs: latencyMs,
      signature: signature,
      nowMs: nowMs,
    );
  }
}
