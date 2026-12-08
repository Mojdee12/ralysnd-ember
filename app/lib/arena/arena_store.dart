/// Build 2177: the race's memory — the Dart port of the donor's
/// `engines/arena/ArenaStore.kt` shape (last winner per network +
/// session history, one JSON file), over the file pattern
/// `StrategyStore` already uses.
///
/// The winner is remembered per network, so the next race on the
/// same network starts its clean-IP pool from the IP that won
/// there last time. History keeps the last 10 sessions; the entry
/// card's "last winner" reads from it. No addresses, hosts or
/// config bodies are stored — only panel ids, timings and the one
/// winning IP.
library;

import 'dart:convert';
import 'dart:io';

import '../core/android_core.dart';
import 'arena_models.dart';

/// The arena's stored state: last winner per network + history.
class ArenaStore {
  ArenaStore({this._file});

  final Future<File>? _file;
  Map<String, dynamic> _doc = {};
  bool _loaded = false;

  static Future<File> defaultFile() async {
    final filesDir = File(await AndroidCore.dataDir()).parent.path;
    return File('$filesDir/arena/arena_store.json');
  }

  Future<File> _resolveFile() async =>
      _file != null ? await _file : await defaultFile();

  Future<void> _load() async {
    if (_loaded) return;
    _loaded = true;
    try {
      final f = await _resolveFile();
      if (!await f.exists()) return;
      final parsed = jsonDecode(await f.readAsString());
      if (parsed is Map<String, dynamic>) _doc = parsed;
    } catch (_) {}
  }

  Future<void> _save() async {
    try {
      final f = await _resolveFile();
      await f.parent.create(recursive: true);
      final tmp = File('${f.path}.tmp');
      await tmp.writeAsString(jsonEncode(_doc));
      await tmp.rename(f.path);
    } catch (_) {}
  }

  /// The IP that won the last race on [network], if any.
  Future<String?> lastWinner(String network) async {
    await _load();
    final winners = _doc['winners'];
    if (winners is Map<String, dynamic>) {
      final ip = winners[network];
      if (ip is String && ip.isNotEmpty) return ip;
    }
    return null;
  }

  /// Remember [ip] as this network's winner.
  Future<void> remember(String network, String ip) async {
    await _load();
    final winners = (_doc['winners'] is Map<String, dynamic>)
        ? Map<String, dynamic>.from(_doc['winners'] as Map)
        : <String, dynamic>{};
    winners[network] = ip;
    _doc['winners'] = winners;
    await _save();
  }

  /// File [session] at the head of the history (newest first,
  /// last 10 kept). The clean IP itself is remembered at choice
  /// time (see [remember]), not here.
  Future<void> add(ArenaSession session) async {
    await _load();
    final history = (_doc['history'] is List)
        ? List<Map<String, dynamic>>.from(
            (_doc['history'] as List)
                .whereType<Map<String, dynamic>>(),
          )
        : <Map<String, dynamic>>[];
    history.insert(0, session.toJson());
    _doc['history'] = history.take(10).toList();
    await _save();
  }

  /// The stored sessions, newest first.
  Future<List<ArenaSession>> history() async {
    await _load();
    final raw = _doc['history'];
    if (raw is! List) return const [];
    return [
      for (final e in raw)
        if (e is Map<String, dynamic>)
          ArenaSession.fromJson(e),
    ];
  }
}
