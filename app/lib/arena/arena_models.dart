/// Build 2177: the panel race ("Arena") models — a Dart port of the
/// donor's `engines/arena/ArenaModels.kt` (same fields, same JSON,
/// same derived numbers), over Ember's own face.
///
/// One race between the user's cloud panels, every number measured
/// in this session. Nothing here is estimated. A round a competitor
/// did not finish is absent (null), never zero, so the score and
/// the categories can tell "slow" from "not measured".
library;

import 'dart:convert';

import 'arena_score.dart';

/// Boundary coercion (B-2180-0): accept `Map<Object?, Object?>`
/// (what `StandardMethodCodec` delivers over the channel) as well as
/// `Map<String, dynamic>`, recursively, wherever a nested map is
/// consumed — the same coercion `arena_race_client.dart` applies at
/// the state level, repeated here so `fromJson` is safe to call on
/// a channel-decoded map directly.
Map<String, dynamic> _stringMap(Map m) => <String, dynamic>{
      for (final e in m.entries)
        e.key.toString(): e.value is Map
            ? _stringMap(e.value as Map)
            : e.value is List
                ? [
                    for (final v in e.value as List)
                      v is Map ? _stringMap(v) : v,
                  ]
                : e.value,
    };

/// Normalise a Kotlin enum spelling to a Dart enum member name:
/// strip underscores and compare case-insensitively, so Kotlin's
/// SCREAMING_SNAKE (`NO_RESPONSE`), snake_case (`no_response`) and
/// Dart's camelCase (`noResponse`) all match (B-2180-2), and
/// `FULL`/`full` both match `full` (B-2180-3).
String _normaliseEnumName(String raw) =>
    raw.replaceAll('_', '').toLowerCase();

/// Quick: qualify + latency + reach. Full adds speed + stability.
enum ArenaMode { quick, full }

/// Why a competitor left the race, in the words the result screen shows.
enum ArenaFail {
  notInstalled('Could not be installed'),
  noConfig('Gave no config'),
  invalid('Invalid configuration'),
  unreachable('Server unreachable'),
  tlsRefused('TLS handshake refused'),
  noResponse('No response through the tunnel'),
  unsupported('Not testable in this build');

  const ArenaFail(this.label);

  /// The English label the result screen shows.
  final String label;
}

/// One measured sample, stamped with when it was taken.
class ArenaSample {
  const ArenaSample(this.at, this.ms);

  final int at;

  /// Milliseconds, or null when the sample never answered.
  final int? ms;

  bool get ok => ms != null && ms! > 0;

  Map<String, dynamic> toJson() => {'at': at, 'ms': ms ?? -1};

  factory ArenaSample.fromJson(Map<String, dynamic> j) {
    final ms = (j['ms'] as num?)?.toInt();
    return ArenaSample(
      (j['at'] as num?)?.toInt() ?? 0,
      ms != null && ms > 0 ? ms : null,
    );
  }
}

/// Everything one competitor did in one race.
class ArenaEntry {
  const ArenaEntry({
    required this.panelId,
    required this.name,
    this.uri,
    this.candidates = 0,
    this.fail,
    this.failDetail,
    this.workerBroken = false,
    this.qualifyMs,
    this.latency = const [],
    this.reachMs,
    this.reachTried = false,
    this.mbps,
    this.stability = const [],
  });

  final String panelId;
  final String name;

  /// The config that raced (the fastest of the panel's candidates
  /// at qualifying).
  final String? uri;
  final int candidates;
  final ArenaFail? fail;
  final String? failDetail;

  /// Build 2179: the panel answered HTTP 500 — its deployed
  /// worker failed (no D1 binding / stale deploy), so the race
  /// screen offers a redeploy for it.
  final bool workerBroken;
  final int? qualifyMs;
  final List<ArenaSample> latency;

  /// Time to the first answer from a Cloudflare-hosted page, or
  /// null when it never came.
  final int? reachMs;
  final bool reachTried;

  /// Megabits per second over the fixed download (Full only).
  final double? mbps;
  final List<ArenaSample> stability;

  bool get qualified => fail == null && uri != null;

  int? get latencyMedian {
    final v = latency
        .map((s) => s.ms)
        .whereType<int>()
        .where((ms) => ms > 0)
        .toList()
      ..sort();
    if (v.isEmpty) return null;
    return v[v.length ~/ 2];
  }

  int? get latencyMin {
    final v = latency
        .map((s) => s.ms)
        .whereType<int>()
        .where((ms) => ms > 0);
    if (v.isEmpty) return null;
    return v.reduce((a, b) => a < b ? a : b);
  }

  double? get stabilitySuccess {
    if (stability.isEmpty) return null;
    return stability.where((s) => s.ok).length / stability.length;
  }

  /// p90 − p10 of the answered samples, in ms: how much the delay wanders.
  int? get jitter {
    final v = stability
        .map((s) => s.ms)
        .whereType<int>()
        .where((ms) => ms > 0)
        .toList()
      ..sort();
    if (v.length < 3) return null;
    return v[(v.length - 1) * 9 ~/ 10] - v[(v.length - 1) ~/ 10];
  }

  ArenaEntry copyWith({
    String? uri,
    int? candidates,
    ArenaFail? fail,
    String? failDetail,
    bool? workerBroken,
    int? qualifyMs,
    List<ArenaSample>? latency,
    int? reachMs,
    bool? reachTried,
    double? mbps,
    List<ArenaSample>? stability,
    bool clearFail = false,
  }) =>
      ArenaEntry(
        panelId: panelId,
        name: name,
        uri: uri ?? this.uri,
        candidates: candidates ?? this.candidates,
        fail: clearFail ? null : (fail ?? this.fail),
        failDetail: clearFail ? null : (failDetail ?? this.failDetail),
        workerBroken: workerBroken ?? this.workerBroken,
        qualifyMs: qualifyMs ?? this.qualifyMs,
        latency: latency ?? this.latency,
        reachMs: reachMs ?? this.reachMs,
        reachTried: reachTried ?? this.reachTried,
        mbps: mbps ?? this.mbps,
        stability: stability ?? this.stability,
      );

  Map<String, dynamic> toJson() => {
        'id': panelId,
        'name': name,
        'uri': uri ?? '',
        'cand': candidates,
        'fail': fail?.name ?? '',
        'failDetail': failDetail ?? '',
        'wb': workerBroken,
        'q': qualifyMs ?? -1,
        'lat': latency.map((s) => s.toJson()).toList(),
        'reach': reachMs ?? -1,
        'reachTried': reachTried,
        'mbps': mbps ?? -1.0,
        'stab': stability.map((s) => s.toJson()).toList(),
      };

  factory ArenaEntry.fromJson(Map<String, dynamic> j) {
    List<ArenaSample> samples(Object? raw) {
      if (raw is! List) return const [];
      return [
        for (final e in raw)
          if (e is Map) ArenaSample.fromJson(_stringMap(e)),
      ];
    }

    ArenaFail? failOf(String raw) {
      if (raw.isEmpty) return null;
      final key = _normaliseEnumName(raw);
      for (final f in ArenaFail.values) {
        if (f.name.toLowerCase() == key) return f;
      }
      return null;
    }

    int? posInt(Object? raw) {
      final v = (raw as num?)?.toInt();
      return v != null && v > 0 ? v : null;
    }

    double? posDouble(Object? raw) {
      final v = (raw as num?)?.toDouble();
      return v != null && v > 0 ? v : null;
    }

    String? nonEmpty(Object? raw) {
      final v = raw as String?;
      return v != null && v.isNotEmpty ? v : null;
    }

    return ArenaEntry(
      panelId: j['id'] as String? ?? '',
      name: j['name'] as String? ?? '',
      uri: nonEmpty(j['uri']),
      candidates: (j['cand'] as num?)?.toInt() ?? 0,
      fail: failOf(j['fail'] as String? ?? ''),
      failDetail: nonEmpty(j['failDetail']),
      workerBroken: j['wb'] as bool? ?? false,
      qualifyMs: posInt(j['q']),
      latency: samples(j['lat']),
      reachMs: posInt(j['reach']),
      reachTried: j['reachTried'] as bool? ?? false,
      mbps: posDouble(j['mbps']),
      stability: samples(j['stab']),
    );
  }
}

/// The network the race ran on: results are only ever "current"
/// for the same network.
class ArenaNetwork {
  const ArenaNetwork({this.kind = '', this.operator = ''});

  final String kind;
  final String operator;

  String get label =>
      [kind, operator].where((s) => s.isNotEmpty).join(' · ');

  Map<String, dynamic> toJson() => {'kind': kind, 'op': operator};

  factory ArenaNetwork.fromJson(Map<String, dynamic>? j) => ArenaNetwork(
        kind: j?['kind'] as String? ?? '',
        operator: j?['op'] as String? ?? '',
      );
}

class ArenaSession {
  const ArenaSession({
    required this.id,
    required this.startedAt,
    required this.finishedAt,
    required this.mode,
    required this.network,
    required this.entries,
    this.cleanIp,
  });

  final String id;
  final int startedAt;
  final int finishedAt;
  final ArenaMode mode;
  final ArenaNetwork network;
  final List<ArenaEntry> entries;

  /// The one clean IP every config raced on, or null when each
  /// raced on its own address.
  final String? cleanIp;

  ArenaScoreboard get board => ArenaScore.score(entries);

  Map<String, dynamic> toJson() {
    final j = <String, dynamic>{
      'id': id,
      'start': startedAt,
      'end': finishedAt,
      'mode': mode.name,
      'net': network.toJson(),
      'entries': entries.map((e) => e.toJson()).toList(),
    };
    if (cleanIp != null) j['ip'] = cleanIp;
    return j;
  }

  factory ArenaSession.fromJson(Map<String, dynamic> j) {
    ArenaMode modeOf(String raw) {
      final key = _normaliseEnumName(raw);
      for (final m in ArenaMode.values) {
        if (m.name.toLowerCase() == key) return m;
      }
      return ArenaMode.quick;
    }

    final cleanIp = j['ip'] as String?;
    return ArenaSession(
      id: j['id'] as String? ?? '',
      startedAt: (j['start'] as num?)?.toInt() ?? 0,
      finishedAt: (j['end'] as num?)?.toInt() ?? 0,
      mode: modeOf(j['mode'] as String? ?? ''),
      network: ArenaNetwork.fromJson(
        j['net'] is Map ? _stringMap(j['net'] as Map) : null,
      ),
      entries: [
        if (j['entries'] is List)
          for (final e in j['entries'] as List)
            if (e is Map) ArenaEntry.fromJson(_stringMap(e)),
      ],
      cleanIp: cleanIp != null && cleanIp.isNotEmpty ? cleanIp : null,
    );
  }

  String toJsonString() => jsonEncode(toJson());

  static ArenaSession? fromJsonString(String text) {
    try {
      final parsed = jsonDecode(text);
      if (parsed is Map<String, dynamic>) return ArenaSession.fromJson(parsed);
    } catch (_) {}
    return null;
  }
}

enum ArenaCategory {
  overall('Best overall'),
  latency('Lowest latency'),
  speed('Fastest'),
  stable('Most stable'),
  reach('Best reach');

  const ArenaCategory(this.label);

  /// The English label the result screen shows.
  final String label;
}

/// One competitor's standing: the parts that were measured and the
/// weighted total.
class ArenaStanding {
  const ArenaStanding({
    required this.panelId,
    required this.total,
    required this.parts,
  });

  final String panelId;
  final double total;
  final Map<String, double> parts;
}

class ArenaScoreboard {
  const ArenaScoreboard({
    required this.standings,
    required this.categories,
    required this.weights,
  });

  /// Qualified competitors, best first.
  final List<ArenaStanding> standings;
  final Map<ArenaCategory, String> categories;

  /// The rounds that entered the score, with the weights actually
  /// used (renormalised).
  final Map<String, double> weights;

  String? get winner => standings.isEmpty ? null : standings.first.panelId;
}
