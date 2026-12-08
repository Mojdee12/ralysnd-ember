/// Build 2176 (component 5): the strategy store — a Dart port of
/// the donor's `StrategyStore` (scanner/engines/cfnet/
/// StrategyStore.kt, engine version 3).
///
/// What the engine has learned, per network and per (stage,
/// strategy). Persisted as one small JSON file, rewritten atomically.
/// It holds ONLY ids, counts, timestamps, a latency average, the last
/// failure class and the network signature — never a token, key,
/// address, hostname or body.
///
/// The on-disk shape is the donor's exactly:
/// `{"v":3,"nets":{net:{"stats":{key:{s,f,ls,lf,lat,r,g,lc}}}}}`
/// (build 2176: the 2175 port wrote a flat shape with `fail`/`sig`
/// keys instead of the donor's `stats` wrapper and `lc`/`g` keys).
/// A main file that is missing falls back to its `.bak` sibling, as
/// the donor's load does.
///
/// Confidence is a recency-decayed, Laplace-smoothed success rate:
/// fresh evidence pulls a strategy's score toward its measured rate,
/// and as that evidence ages the score drifts back to the static
/// prior, so a line that changed character is re-measured rather than
/// trusted forever.
///
/// NOT ported (build 2176 log, CFNET-FAMILY / CFNET-RUNTIME):
/// `family()` and `runtimePath()` — the firewall-family ordering and
/// the SCAN→CONNECT handoff that pick a live dial's strategy. They
/// are the connect-path surface and stay out of this build.
library;

import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import '../atomic_json_store.dart';
import '../core/android_core.dart';
import 'cf_model.dart';

/// Confidence with no evidence yet — the "unknown" midpoint the
/// learned rate blends away from.
const double cfConfUnknown = 0.5;

/// A week: the half-life evidence decays over.
const int cfConfHalfLifeMs = 7 * 24 * 3600 * 1000;

/// v3: per-outcome network signature, no wipe on a signature change,
/// route-neutral verdicts.
const int cfStrategyEngineVersion = 3;

const double cfFastPathMinConfidence = 0.6;
const int cfFreshFailureMs = 30 * 60 * 1000;
const double cfFreshFailurePenalty = 0.15;

/// One strategy's learned record on one network.
class CfStat {
  CfStat({
    this.success = 0,
    this.fail = 0,
    this.lastSuccess = 0,
    this.lastFail = 0,
    this.latencyEwmaMs = 0,
    this.lastFailure,
    this.recent = cfConfUnknown,
    this.sig = '',
  });

  factory CfStat.fromJson(Map<String, dynamic> json) => CfStat(
        success: (json['s'] as num?)?.toInt() ?? 0,
        fail: (json['f'] as num?)?.toInt() ?? 0,
        lastSuccess: (json['ls'] as num?)?.toInt() ?? 0,
        lastFail: (json['lf'] as num?)?.toInt() ?? 0,
        latencyEwmaMs: (json['lat'] as num?)?.toInt() ?? 0,
        lastFailure: (json['lc'] as String?) != null
            ? FailureClass.values.firstWhere(
                (e) => e.name == json['lc'],
                orElse: () => FailureClass.unknown,
              )
            : null,
        recent: (json['r'] as num?)?.toDouble() ?? cfConfUnknown,
        sig: json['g'] as String? ?? '',
      );

  Map<String, dynamic> toJson() => {
        's': success,
        'f': fail,
        'ls': lastSuccess,
        'lf': lastFail,
        'lat': latencyEwmaMs,
        'lc': lastFailure?.name,
        'r': recent,
        'g': sig,
      };

  int success;
  int fail;
  int lastSuccess;
  int lastFail;
  int latencyEwmaMs;
  FailureClass? lastFailure;

  /// An EWMA of the last outcomes (1 for success, 0 for failure,
  /// alpha = 0.5), so the MOST recent result weighs ~half. This is
  /// what makes healing work: a strategy with a long success history
  /// still drops below a fresh alternative the moment it fails,
  /// instead of coasting on its past.
  double recent;

  /// The network signature the last outcome was recorded under.
  String sig;

  /// Confidence in [0,1] at [now]. No evidence → the unknown
  /// midpoint. With evidence it blends the long-run smoothed rate
  /// with the recent-outcomes EWMA, then drifts back toward the
  /// midpoint as the last outcome ages past the half-life; [aged]
  /// doubles the effective age for a network whose signature changed.
  double confidence(int now, {int halfLifeMs = cfConfHalfLifeMs, bool aged = false}) {
    final total = success + fail;
    if (total == 0) return cfConfUnknown;
    final rate = (success + 1.0) / (total + 2.0); // Laplace-smoothed
    final blend = 0.5 * rate + 0.5 * recent;
    final last = math.max(lastSuccess, lastFail);
    var age = (now - last).clamp(0, 1 << 62);
    if (aged) age = age * 2 + halfLifeMs ~/ 2;
    final recency = math.pow(0.5, age / halfLifeMs).toDouble();
    return cfConfUnknown + (blend - cfConfUnknown) * recency;
  }

  /// The most recent outcome was a failure.
  bool get lastWasFailure => lastFail > lastSuccess;

  CfStat copy() => CfStat(
        success: success,
        fail: fail,
        lastSuccess: lastSuccess,
        lastFail: lastFail,
        latencyEwmaMs: latencyEwmaMs,
        lastFailure: lastFailure,
        recent: recent,
        sig: sig,
      );
}

/// The learned store, keyed by network. The network profile is the
/// tree's own network key (see `WarpLearningRuntime.networkKey()`)
/// plus a signature string the caller supplies (families / DNS sanity
/// — empty when unknown).
class StrategyStore {
  StrategyStore({Future<File>? file, int engineVersion = cfStrategyEngineVersion})
      : _file = file,
        _engineVersion = engineVersion;

  final Future<File>? _file;
  final int _engineVersion;
  Map<String, Map<String, CfStat>> _nets = {};
  bool _loaded = false;

  static Future<File> defaultFile() async {
    final filesDir = File(await AndroidCore.dataDir()).parent.path;
    return File('$filesDir/cfnet/strategy_store.json');
  }

  Future<File> _resolveFile() async => _file != null ? await _file : await defaultFile();

  String _key(CfStage stage, String strategyId) => '${stage.key}|$strategyId';

  Future<void> _load() async {
    if (_loaded) return;
    _loaded = true;
    try {
      var f = await _resolveFile();
      // Donor: a missing main file falls back to its `.bak` sibling.
      if (!await f.exists()) {
        final bak = File('${f.path}.bak');
        if (!await bak.exists()) return;
        f = bak;
      }
      final text = await f.readAsString();
      final root = jsonDecode(text);
      if (root is! Map<String, dynamic>) return;
      if ((root['v'] as num?)?.toInt() != _engineVersion) return;
      final nets = root['nets'];
      if (nets is Map<String, dynamic>) {
        for (final entry in nets.entries) {
          final book = <String, CfStat>{};
          final raw = entry.value;
          // Donor shape: each network holds a `stats` object.
          final stats = raw is Map<String, dynamic> ? raw['stats'] : null;
          if (stats is Map<String, dynamic>) {
            for (final s in stats.entries) {
              if (s.value is Map<String, dynamic>) {
                book[s.key] = CfStat.fromJson(s.value as Map<String, dynamic>);
              }
            }
          }
          _nets[entry.key] = book;
        }
      }
    } catch (_) {
      _nets = {};
    }
  }

  Future<void> _persist() async {
    try {
      final f = await _resolveFile();
      final root = {
        'v': _engineVersion,
        'nets': _nets.map(
          (net, book) => MapEntry(net, {
                'stats': book.map((k, s) => MapEntry(k, s.toJson())),
              }),
        ),
      };
      await AtomicJsonStore(f).write(root);
    } catch (_) {}
  }

  Future<Map<String, CfStat>> _bookFor(String network) async {
    await _load();
    return _nets.putIfAbsent(network, () => {});
  }

  bool _aged(CfStat s, String signature) => s.sig.isNotEmpty && s.sig != signature;

  /// Record one outcome. Evidence recorded under a different network
  /// signature is treated as older and is never a fast-path winner —
  /// but it is kept, not wiped.
  Future<void> record(
    String network,
    CfStage stage,
    String strategyId, {
    required bool ok,
    required int latencyMs,
    FailureClass? failure,
    String signature = '',
    int? nowMs,
  }) async {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final book = await _bookFor(network);
    final s = book.putIfAbsent(_key(stage, strategyId), () => CfStat());
    if (ok) {
      s.success++;
      s.lastSuccess = math.max(now, s.lastFail + 1);
      s.latencyEwmaMs = s.latencyEwmaMs == 0
          ? latencyMs
          : (s.latencyEwmaMs * 7 + latencyMs * 3) ~/ 10;
      s.lastFailure = null;
      s.recent = s.recent * 0.5 + 0.5;
    } else {
      s.fail++;
      s.lastFail = math.max(now, s.lastSuccess + 1);
      s.lastFailure = failure;
      s.recent = s.recent * 0.5;
    }
    s.sig = signature;
    await _persist();
  }

  /// Rank [candidates] for [stage] on [network], best first. Blends
  /// learned confidence (trusted more as evidence accumulates) with
  /// the static prior, minus a small cost penalty, so a cold start
  /// follows the priors and a learned network follows experience.
  Future<List<CfStrategy>> rank(
    String network,
    CfStage stage,
    List<CfStrategy> candidates, {
    String signature = '',
    int? nowMs,
  }) async {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final scored = <({CfStrategy s, double score})>[];
    for (final st in candidates) {
      scored.add((s: st, score: await score(network, stage, st, signature: signature, nowMs: now)));
    }
    scored.sort((a, b) => b.score.compareTo(a.score));
    return scored.map((e) => e.s).toList();
  }

  Future<double> score(
    String network,
    CfStage stage,
    CfStrategy strategy, {
    String signature = '',
    int? nowMs,
  }) async {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final book = await _bookFor(network);
    final s = book[_key(stage, strategy.id)];
    if (s == null) return strategy.prior - strategy.cost * 0.01;
    final n = s.success + s.fail;
    final w = n / (n + 3.0); // trust the learned value more as evidence grows
    final c = s.confidence(now, aged: _aged(s, signature));
    final freshFailure = s.lastWasFailure && now - s.lastFail < cfFreshFailureMs;
    return (w * c + (1 - w) * strategy.prior) -
        strategy.cost * 0.01 -
        (freshFailure ? cfFreshFailurePenalty : 0.0);
  }

  /// The best-proven strategy for a quick fast-path re-check: its most
  /// recent outcome was a success on this very network signature, with
  /// top confidence — or null.
  Future<CfStrategy?> fastPath(
    String network,
    CfStage stage,
    List<CfStrategy> candidates, {
    String signature = '',
    int? nowMs,
  }) async {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final book = await _bookFor(network);
    CfStrategy? best;
    double bestConf = -1;
    int bestLatency = 1 << 62;
    for (final st in candidates) {
      final s = book[_key(stage, st.id)];
      if (s == null) continue;
      if (s.success <= 0 || s.lastWasFailure || s.lastFailure != null) continue;
      if (_aged(s, signature)) continue;
      final c = s.confidence(now);
      if (c < cfFastPathMinConfidence) continue;
      if (c > bestConf || (c == bestConf && s.latencyEwmaMs < bestLatency)) {
        best = st;
        bestConf = c;
        bestLatency = s.latencyEwmaMs;
      }
    }
    return best;
  }

  /// True when [strategyId] last succeeded for [stage] on this
  /// signature within [withinMs] — trusted without re-checking.
  Future<bool> provenWithin(
    String network,
    CfStage stage,
    String strategyId,
    int withinMs, {
    String signature = '',
    int? nowMs,
  }) async {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final book = await _bookFor(network);
    final s = book[_key(stage, strategyId)];
    if (s == null) return false;
    return !s.lastWasFailure &&
        !_aged(s, signature) &&
        s.lastSuccess > 0 &&
        now - s.lastSuccess >= 0 &&
        now - s.lastSuccess <= withinMs;
  }

  Future<double> confidence(
    String network,
    CfStage stage,
    String strategyId, {
    String signature = '',
    int? nowMs,
  }) async {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final book = await _bookFor(network);
    final s = book[_key(stage, strategyId)];
    return s?.confidence(now, aged: _aged(s, signature)) ?? cfConfUnknown;
  }

  /// Every recorded (stage, strategy) on [network], for the developer view.
  Future<Map<String, CfStat>> all(String network) async {
    final book = await _bookFor(network);
    return book.map((k, v) => MapEntry(k, v.copy()));
  }
}
