/// Build 2177: the panel race scoring — a Dart port of the donor's
/// `engines/arena/ArenaScore.kt`, verbatim in rule and in weight.
///
/// Each round becomes 0–100 **relative to the best competitor in
/// that round**, as a ratio: for a lower-is-better number (delay)
/// `100 × best / mine`, for a higher-is-better one (speed)
/// `100 × mine / best`. A ratio says what the user would feel —
/// "half as fast scores 50" — and never hands the last of two close
/// competitors a zero. A round that ran but that a competitor did
/// not finish scores 0 for it; a round that did not run at all
/// (Quick mode) leaves the score, and the weights of the rounds
/// that did run are scaled back up to 1.
library;

import 'arena_models.dart';

/// The arena's scoring, pure so it can be tested and explained.
class ArenaScore {
  static const String latency = 'latency';
  static const String reach = 'reach';
  static const String speed = 'speed';
  static const String stability = 'stability';

  /// The balance: delay matters most, then throughput, then staying
  /// up, then reach.
  static const Map<String, double> weights = {
    latency: 0.35,
    reach: 0.20,
    speed: 0.25,
    stability: 0.20,
  };

  static double _lowerBetter(double v, double best) =>
      v <= 0 ? 0.0 : (100.0 * best / v).clamp(0.0, 100.0);

  static double _higherBetter(double v, double best) =>
      best <= 0 ? 0.0 : (100.0 * v / best).clamp(0.0, 100.0);

  /// Stability as one number: answered share (70%) and how little
  /// the delay wanders (30%).
  static double? _stabilityRaw(ArenaEntry e, int? bestJitter) {
    final success = e.stabilitySuccess;
    if (success == null) return null;
    final jitterPart = bestJitter == null || e.jitter == null
        ? 1.0
        : (bestJitter + 20.0) / (e.jitter! + 20.0);
    return 100.0 * (0.7 * success + 0.3 * jitterPart.clamp(0.0, 1.0));
  }

  static ArenaScoreboard score(List<ArenaEntry> entries) {
    final q = entries.where((e) => e.qualified).toList();
    if (q.isEmpty) {
      return const ArenaScoreboard(
        standings: [],
        categories: {},
        weights: {},
      );
    }

    final parts = <String, Map<String, double>>{};
    void put(String id, String round, double v) {
      (parts[id] ??= {})[round] = v;
    }

    final ran = <String>{};

    // Delay: the median of the round's samples.
    if (q.any((e) => e.latency.isNotEmpty)) {
      ran.add(latency);
      final medians = q.map((e) => e.latencyMedian).whereType<int>();
      final best =
          medians.isEmpty ? null : medians.reduce((a, b) => a < b ? a : b);
      for (final e in q) {
        put(
          e.panelId,
          latency,
          best == null
              ? 0.0
              : e.latencyMedian == null
                  ? 0.0
                  : _lowerBetter(e.latencyMedian!.toDouble(), best.toDouble()),
        );
      }
    }
    // Reach: a Cloudflare-hosted page answered at all, and how fast.
    if (q.any((e) => e.reachTried)) {
      ran.add(reach);
      final reaches = q.map((e) => e.reachMs).whereType<int>();
      final best =
          reaches.isEmpty ? null : reaches.reduce((a, b) => a < b ? a : b);
      for (final e in q) {
        put(
          e.panelId,
          reach,
          best == null
              ? 0.0
              : e.reachMs == null
                  ? 0.0
                  : _lowerBetter(e.reachMs!.toDouble(), best.toDouble()),
        );
      }
    }
    // Throughput over the same file for everybody.
    if (q.any((e) => e.mbps != null)) {
      ran.add(speed);
      final speeds = q.map((e) => e.mbps).whereType<double>();
      final best =
          speeds.isEmpty ? 0.0 : speeds.reduce((a, b) => a > b ? a : b);
      for (final e in q) {
        put(
          e.panelId,
          speed,
          e.mbps == null ? 0.0 : _higherBetter(e.mbps!, best),
        );
      }
    }
    // Staying up over the short watch.
    if (q.any((e) => e.stability.isNotEmpty)) {
      ran.add(stability);
      final jitters = q.map((e) => e.jitter).whereType<int>();
      final bestJitter =
          jitters.isEmpty ? null : jitters.reduce((a, b) => a < b ? a : b);
      final raws = {
        for (final e in q) e.panelId: _stabilityRaw(e, bestJitter) ?? 0.0,
      };
      final best = raws.values.reduce((a, b) => a > b ? a : b);
      for (final e in q) {
        put(e.panelId, stability, _higherBetter(raws[e.panelId]!, best));
      }
    }

    final sum = ran.fold(0.0, (a, r) => a + weights[r]!);
    final usedWeights = {for (final r in ran) r: weights[r]! / sum};
    final standings = q.map((e) {
      final p = parts[e.panelId] ?? {};
      var total = 0.0;
      for (final entry in usedWeights.entries) {
        total += entry.value * (p[entry.key] ?? 0.0);
      }
      return ArenaStanding(panelId: e.panelId, total: total, parts: p);
    }).toList()
      ..sort((a, b) {
        final byTotal = b.total.compareTo(a.total);
        if (byTotal != 0) return byTotal;
        final aLat =
            q.firstWhere((e) => e.panelId == a.panelId).latencyMedian ??
                _maxInt;
        final bLat =
            q.firstWhere((e) => e.panelId == b.panelId).latencyMedian ??
                _maxInt;
        return aLat.compareTo(bLat);
      });

    // A category needs at least two competitors with that
    // measurement, or it says nothing.
    final cats = <ArenaCategory, String>{};
    if (standings.length >= 2) {
      cats[ArenaCategory.overall] = standings.first.panelId;
    }
    final withLatency =
        q.where((e) => e.latencyMedian != null).toList();
    if (withLatency.length >= 2) {
      withLatency.sort((a, b) => a.latencyMedian!.compareTo(b.latencyMedian!));
      cats[ArenaCategory.latency] = withLatency.first.panelId;
    }
    final withSpeed = q.where((e) => e.mbps != null).toList();
    if (withSpeed.length >= 2) {
      withSpeed.sort((a, b) => b.mbps!.compareTo(a.mbps!));
      cats[ArenaCategory.speed] = withSpeed.first.panelId;
    }
    if (ran.contains(stability) &&
        q.where((e) => e.stability.isNotEmpty).length >= 2) {
      ArenaStanding? bestStable;
      for (final s in standings) {
        final v = s.parts[stability] ?? -1.0;
        if (bestStable == null ||
            v > (bestStable.parts[stability] ?? -1.0)) {
          bestStable = s;
        }
      }
      if (bestStable != null) {
        cats[ArenaCategory.stable] = bestStable.panelId;
      }
    }
    final triedReach = q.where((e) => e.reachTried).length;
    final withReach = q.where((e) => e.reachMs != null).toList();
    if (triedReach >= 2 && withReach.isNotEmpty) {
      withReach.sort((a, b) => a.reachMs!.compareTo(b.reachMs!));
      cats[ArenaCategory.reach] = withReach.first.panelId;
    }

    return ArenaScoreboard(
      standings: standings,
      categories: cats,
      weights: usedWeights,
    );
  }
}

const int _maxInt = 9223372036854775807;
