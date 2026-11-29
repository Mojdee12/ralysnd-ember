/// Build 2159 (B2): the runtime around [WarpLearning] — the
/// file-backed store and the params mappings the wiring uses.
///
/// The store file is 'warp/learning.json' beside the Aether
/// options store: AetherController's options live in the
/// parent of AndroidCore.dataDir() (its _optionsFile), so the
/// learning document lives in that same directory, under
/// warp/. Persistence rides AtomicJsonStore like every other
/// engine store; WarpLearning's own seam speaks one JSON
/// string, so the adapter below encodes/decodes at the edge.
library;

import 'dart:convert';
import 'dart:io';

import '../aether/aether_platform.dart';
import '../atomic_json_store.dart';
import '../core/android_core.dart';
import '../net/network_info.dart';
import '../xray/xray_models.dart';
import 'warp_learning.dart';

/// Build 2159 (B2): WarpLearningStore over an AtomicJsonStore.
class AtomicWarpLearningStore implements WarpLearningStore {
  AtomicWarpLearningStore(this._store);

  final AtomicJsonStore _store;

  @override
  Future<String?> read() async {
    final doc = await _store.read();
    return doc == null ? null : jsonEncode(doc);
  }

  @override
  Future<void> write(String json) async {
    try {
      final doc = jsonDecode(json);
      if (doc is Map<String, dynamic>) await _store.write(doc);
    } catch (_) {
      // A learning write that cannot encode is dropped —
      // learned hints are an optimisation, never state the
      // connect depends on (WarpLearning.load's doctrine).
    }
  }
}

/// Build 2159 (B2): the small runtime the Aether wiring (and
/// any future EmberWarp wiring) talks to. One instance per
/// consumer; [load] is idempotent and cached.
class WarpLearningRuntime {
  WarpLearningRuntime({WarpLearningStore? store}) : _injectedStore = store;

  final WarpLearningStore? _injectedStore;
  WarpLearning? _learning;
  Future<WarpLearning>? _loading;

  /// Build 2159 (B2): the learning file, beside the Aether
  /// options store (see the library doc).
  static Future<File> learningFile() async {
    final filesDir = File(await AndroidCore.dataDir()).parent.path;
    return File('$filesDir/warp/learning.json');
  }

  /// Loads (once) and returns the learning book.
  Future<WarpLearning> load() {
    final existing = _learning;
    if (existing != null) return Future.value(existing);
    return _loading ??= () async {
      final store =
          _injectedStore ??
          AtomicWarpLearningStore(AtomicJsonStore(await learningFile()));
      final learning = WarpLearning(store: store);
      await learning.load();
      _learning = learning;
      return learning;
    }();
  }

  /// This network's key, via the tree's NetworkInfoService.
  Future<String> networkKey() async =>
      (await NetworkInfoService.current()).key;

  /// Build 2159 (B2): AetherOptions → attempt params —
  /// noiseMode←options.noize, ipVersion←options.ip.
  static WarpAttemptParams paramsFromAetherOptions(AetherOptions o) =>
      WarpAttemptParams(
        noiseMode: o.noize,
        protocol: o.protocol,
        transport: o.transport,
        scan: o.scan,
        ipVersion: o.ip,
      );

  /// Build 2159 (B2): WarpProfile → attempt params —
  /// noiseMode←profile.obfuscation, ipVersion←profile.ipVersion.
  static WarpAttemptParams paramsFromWarpProfile(WarpProfile p) =>
      WarpAttemptParams(
        noiseMode: p.obfuscation,
        protocol: p.protocol,
        transport: p.transport,
        scan: p.scan,
        ipVersion: p.ipVersion,
      );

  /// The recorded (non-stale) winner's params for [key], or null.
  Future<WarpAttemptParams?> winnerFor(String key) async =>
      (await load()).winnerFor(key)?.params;

  /// [candidates] reordered for [key] by the learning policy.
  Future<List<WarpAttemptParams>> orderFor(
    String key,
    List<WarpAttemptParams> candidates,
  ) async => (await load()).orderCandidates(key, candidates);

  /// Records one attempt's outcome for [key].
  Future<void> record(
    String key,
    WarpAttemptParams params, {
    required bool success,
  }) async =>
      (await load()).recordOutcome(key, params, success: success);
}
