/// Build 2177: the race director — a Dart port of the donor's
/// `engines/arena/ArenaEngine.kt` (same phases, same rounds, same
/// fairness rules), with every measurement behind the injected
/// [ArenaMeasurer] so the race is testable without a device.
///
/// Fairness, as far as a phone allows: every round goes round-robin
/// (A, B, C, A, B, C …) so a dip in the network lands on everybody
/// instead of on whoever happened to be measured during it; the
/// throughput round is strictly one at a time; at most three
/// candidates are qualified per panel.
///
/// The rounds (donor `ArenaEngine`):
///   CONFIGS  — each panel's configs, through its own fetcher.
///   CLEAN_IP — one clean IP, measured now, put on every
///              competitor's config so the race compares panels,
///              not the addresses each one hands out.
///   QUALIFY  — parse → TCP → TLS → one real request through the
///              throwaway core; the fastest candidate races.
///   LATENCY  — 3 samples, round-robin.
///   REACH    — one Cloudflare-hosted page through the config.
///   SPEED    — Full only: the same download for everybody, one
///              after another.
///   STABILITY— Full only: 6 samples, 3 s apart.
///
/// The race never deploys or installs: a panel that is not already
/// on the account is not in the race at all.
library;

import 'dart:async';
import 'dart:io';

import '../cloudflare/cloud_account.dart';
import '../xray/link_parser.dart';
import 'arena_clean_ip.dart';
import 'arena_models.dart';
import 'panel_candidates.dart';

/// Everything the race measures, behind one seam so tests can
/// substitute a fake without a device or a core.
abstract class ArenaMeasurer {
  /// Milliseconds for one real request through the config [uri],
  /// null when it never answered.
  Future<int?> measure(String uri);

  /// Milliseconds for a Cloudflare-hosted page through the config
  /// [uri], null when it never answered.
  Future<int?> reach(String uri);

  /// Download Mbit/s through the config [uri], null when the
  /// download never finished.
  Future<double?> speed(String uri);

  /// TCP-connect milliseconds to [host]:[port], -1 when it never
  /// answered. [timeoutMs] is the connect timeout (donor
  /// `QuickScanner.tcpOpen`: 1_200 ms for the clean-IP pool,
  /// 3_000 ms for qualifying).
  Future<int> tcpOpen(String host, int port, {int timeoutMs = 3000});

  /// True when a TLS handshake to [host]:[port] with SNI [sni]
  /// answers. [security] is the config's stream security
  /// (donor `QuickScanner.tlsAnswers`): anything but `tls`
  /// (REALITY above all — it presents no ordinary certificate
  /// to an ordinary client) passes untouched, as does an
  /// empty SNI.
  Future<bool> tlsAnswers(
    String host,
    int port,
    String sni, {
    String security = 'tls',
  });
}

/// The Dart-side TCP/TLS probes (donor `QuickScanner`): plain
/// dart:io, no core involved.
///
/// Build 2178 root cause: the 2177 port ran these at a fixed
/// 3_000 ms and — worse — called them strictly one after another
/// (see [ArenaCleanIp.choose] and [ArenaEngine._qualify]).
/// The donor probes the clean-IP pool 16 at a time with a 1_200 ms
/// timeout and qualifies with three Xray instances at once; on a
/// filtered line, where nearly every probe times out, the serial
/// port took ~20 minutes of frozen UI and the owner (rightly)
/// reported the race "does nothing".
class DartArenaProbes {
  static Future<int> tcpOpen(
    String host,
    int port, {
    int timeoutMs = 3000,
  }) async {
    final started = DateTime.now();
    try {
      final socket = await Socket.connect(
        host,
        port,
        timeout: Duration(milliseconds: timeoutMs),
      );
      socket.destroy();
      return DateTime.now().difference(started).inMilliseconds;
    } catch (_) {
      return -1;
    }
  }

  static Future<bool> tlsAnswers(
    String host,
    int port,
    String sni, {
    String security = 'tls',
  }) async {
    // Donor `QuickScanner.tlsAnswers` (build 2178 fix): REALITY
    // does not present an ordinary certificate to an ordinary
    // client, so a plain handshake proves nothing either way —
    // let those through untouched. The 2177 port handshook
    // every config, so every REALITY panel died here with
    // "TLS handshake refused" before any real request was tried.
    if (security != 'tls') return true;
    // Build 2178 (review M2): the donor's server name is
    // `sni.ifEmpty { wsHost }.ifEmpty { address }` — an empty SNI
    // alone does not mean "no name to check". The caller passes the
    // fallback name; this guard only fires for a genuinely empty
    // name (the address was already checked non-empty by the
    // caller), so it is unreachable in practice.
    if (sni.isEmpty) return true;
    // Build 2178: the handshake itself is capped at 3_000 ms,
    // like the donor's `raw.soTimeout = TLS_TIMEOUT_MS` — the
    // 2177 port awaited `SecureSocket.secure` unbounded, so a
    // server that accepts TCP and then stays silent hung the
    // qualify step forever with no error.
    Socket? socket;
    try {
      socket = await Socket.connect(
        host,
        port,
        timeout: const Duration(milliseconds: 3000),
      );
      final secure = await SecureSocket.secure(
        socket,
        host: sni,
      ).timeout(const Duration(milliseconds: 3000));
      await secure.close();
      return true;
    } catch (_) {
      try {
        socket?.destroy();
      } catch (_) {}
      return false;
    }
  }
}

enum ArenaPhase {
  idle,
  preparing,
  configs,
  cleanIp,
  qualify,
  latency,
  reach,
  speed,
  stability,
  done,
}

enum ArenaLane { waiting, pit, ready, racing, out, finished }

/// One competitor's live row.
class ArenaLaneState {
  const ArenaLaneState({
    required this.panelId,
    required this.name,
    required this.lane,
    this.note,
    required this.entry,
  });

  final String panelId;
  final String name;
  final ArenaLane lane;
  final String? note;
  final ArenaEntry entry;

  ArenaLaneState copyWith({
    ArenaLane? lane,
    String? note,
    ArenaEntry? entry,
    bool clearNote = false,
  }) =>
      ArenaLaneState(
        panelId: panelId,
        name: name,
        lane: lane ?? this.lane,
        note: clearNote ? null : (note ?? this.note),
        entry: entry ?? this.entry,
      );
}

/// The live state the screen draws.
class ArenaRaceState {
  const ArenaRaceState({
    this.phase = ArenaPhase.idle,
    this.mode = ArenaMode.quick,
    this.lanes = const [],
    this.progress = 0,
    this.session,
    this.error,
    this.cleanIp,
    this.cleanNote,
  });

  final ArenaPhase phase;
  final ArenaMode mode;
  final List<ArenaLaneState> lanes;

  /// 0..1 within the current phase.
  final double progress;
  final ArenaSession? session;
  final String? error;

  /// The one clean IP every config races on, once chosen.
  final CleanIpPick? cleanIp;

  /// What the clean-IP step is doing, or why it found none.
  final String? cleanNote;

  bool get running =>
      phase != ArenaPhase.idle && phase != ArenaPhase.done;
}

typedef CleanIpChooser = Future<CleanIpPick?> Function({
  required String sampleUri,
  required List<String> extra,
  String? lastWinner,
  void Function(String step)? onStep,
});

/// Installs panel [code] on [account] — the donor's
/// `ArenaPanel.install`, as a seam so the engine is testable
/// without a Cloudflare account. Returns the failure's
/// plain-words message (null on success) and the account as it
/// stands after the install, so the fetch that follows sees the
/// new worker URL. [onStep] reports live progress for the lane;
/// the Dart deployers have no step callback, so the real
/// installer leaves it uncalled and the engine's own
/// 'Installing…' note stands.
typedef ArenaPanelInstaller = Future<({String? error, CloudAccount? account})>
    Function(
  CloudAccount account,
  String code,
  void Function(String step) onStep,
);

/// The race. One run at a time; [cancel] stops it between steps.
class ArenaEngine {
  ArenaEngine({
    required this._fetcher,
    required this._measurer,
    required this._chooseCleanIp,
    this.onState,
    this._installer,
    this.stabilityGapMs = stabilityGapMsDefault,
  });

  static const int maxCandidates = 3;
  static const int latencySamples = 3;
  static const int stabilitySamples = 6;
  static const int stabilityGapMsDefault = 3000;

  final PanelCandidatesFetcher _fetcher;
  final ArenaMeasurer _measurer;
  final CleanIpChooser _chooseCleanIp;
  final void Function(ArenaRaceState state)? onState;

  /// The prep installer (donor `ArenaPanel.install`), or null
  /// when this race never installs: with no installer there is
  /// no prep phase at all and every given panel is raced as
  /// given — the 2178 behaviour, kept for callers without one.
  final ArenaPanelInstaller? _installer;

  /// The gap between stability samples (donor: 3 s). Tests pass 0.
  final int stabilityGapMs;

  ArenaRaceState _state = const ArenaRaceState();
  ArenaRaceState get state => _state;

  /// The account the race runs against: the one `start` was
  /// given, replaced after each successful prep install by the
  /// account the installer saved (new worker URL on it), so the
  /// fetch that follows sees the installed panel.
  late CloudAccount _account;

  bool _cancelled = false;
  bool _running = false;

  final Map<String, List<String>> _pending = {};
  final Map<String, List<String>> _originals = {};

  void _emit(ArenaRaceState next) {
    _state = next;
    onState?.call(next);
  }

  void _updateLane(String id, ArenaLaneState Function(ArenaLaneState) f) {
    _emit(
      ArenaRaceState(
        phase: _state.phase,
        mode: _state.mode,
        lanes: [
          for (final l in _state.lanes)
            if (l.panelId == id) f(l) else l,
        ],
        progress: _state.progress,
        session: _state.session,
        error: _state.error,
        cleanIp: _state.cleanIp,
        cleanNote: _state.cleanNote,
      ),
    );
  }

  void _setPhase(ArenaPhase phase, double progress) {
    _emit(
      ArenaRaceState(
        phase: phase,
        mode: _state.mode,
        lanes: _state.lanes,
        progress: progress,
        session: _state.session,
        error: _state.error,
        cleanIp: _state.cleanIp,
        cleanNote: _state.cleanNote,
      ),
    );
  }

  /// Build 2179: [note] is the short reason on the lane, [detail]
  /// the panel's own error words when it sent any (shown under
  /// the note), and [workerBroken] marks a panel whose deployed
  /// worker answered HTTP 500 — the screen offers a redeploy
  /// for it instead of leaving the lane OUT with no path forward.
  void _out(
    String id,
    ArenaFail fail,
    String? note, {
    String? detail,
    bool workerBroken = false,
  }) {
    _updateLane(
      id,
      (l) => l.copyWith(
        lane: ArenaLane.out,
        note: note ?? fail.label,
        entry: l.entry.copyWith(
          fail: fail,
          failDetail: detail ?? note,
          workerBroken: workerBroken,
        ),
      ),
    );
  }

  List<ArenaLaneState> _racing() => _state.lanes
      .where((l) => l.lane == ArenaLane.racing || l.lane == ArenaLane.ready)
      .toList();

  /// Starts a race over [panels] on [account]; [lastWinner] is the
  /// IP that won the last race on this network, if any.
  /// [rememberCleanIp] stores the chosen clean IP for the next race.
  ///
  /// [panels] is the whole lineup (donor `ArenaPanels.ALL`): a
  /// panel in [installedIds] is raced as is, any other is
  /// installed first by [ArenaEngine.installer] when there is
  /// one — the donor's `plan()` / `prepare()`. With no installer
  /// there is no prep and every given panel is raced as given.
  Future<ArenaSession?> start({
    required CloudAccount account,
    required List<({String code, String name})> panels,
    required ArenaMode mode,
    required ArenaNetwork network,
    Set<String> installedIds = const {},
    String? lastWinner,
    Future<void> Function(String ip)? rememberCleanIp,
  }) async {
    if (_running) return null;
    _running = true;
    _cancelled = false;
    _pending.clear();
    _originals.clear();
    _account = account;
    final started = DateTime.now().millisecondsSinceEpoch;
    _emit(
      ArenaRaceState(
        phase: _installer != null
            ? ArenaPhase.preparing
            : ArenaPhase.configs,
        mode: mode,
        lanes: [
          for (final p in panels)
            ArenaLaneState(
              panelId: p.code,
              name: p.name,
              lane: ArenaLane.waiting,
              entry: ArenaEntry(panelId: p.code, name: p.name),
            ),
        ],
      ),
    );
    try {
      if (_installer != null) {
        await _prepare(installedIds);
        if (_cancelled) return null;
      }
      await _gatherConfigs(_account);
      if (_cancelled) return null;
      await _fairEntry(lastWinner: lastWinner);
      if (_cancelled) return null;
      await _qualify();
      if (_cancelled) return null;
      // The clean IP carried nobody: rather than an empty race,
      // everyone requalifies on their own addresses — still the
      // same rule for all — and the screen says so.
      if (_state.cleanIp != null && _racing().isEmpty && _ownAddresses()) {
        await _qualify();
        if (_cancelled) return null;
      }
      await _roundLatency();
      if (_cancelled) return null;
      await _roundReach();
      if (_cancelled) return null;
      if (mode == ArenaMode.full) {
        await _roundSpeed();
        if (_cancelled) return null;
        await _roundStability();
        if (_cancelled) return null;
      }
      final session = ArenaSession(
        id: 'arena-$started',
        startedAt: started,
        finishedAt: DateTime.now().millisecondsSinceEpoch,
        mode: mode,
        network: network,
        entries: [for (final l in _state.lanes) l.entry],
        cleanIp: _state.cleanIp?.ip,
      );
      final cleanIp = _state.cleanIp;
      if (cleanIp != null) {
        await rememberCleanIp?.call(cleanIp.ip);
      }
      _emit(
        ArenaRaceState(
          phase: ArenaPhase.done,
          mode: mode,
          lanes: [
            for (final l in _state.lanes)
              if (l.lane == ArenaLane.racing)
                l.copyWith(lane: ArenaLane.finished)
              else
                l,
          ],
          progress: 1,
          session: session,
          cleanIp: cleanIp,
          cleanNote: _state.cleanNote,
        ),
      );
      return session;
    } catch (e) {
      _emit(
        ArenaRaceState(
          phase: ArenaPhase.done,
          mode: mode,
          lanes: _state.lanes,
          progress: 1,
          error: e.toString(),
          cleanIp: _state.cleanIp,
          cleanNote: _state.cleanNote,
        ),
      );
      return null;
    } finally {
      _running = false;
    }
  }

  void cancel() {
    _cancelled = true;
  }

  void reset() {
    if (_running) return;
    _emit(const ArenaRaceState());
  }

  /// Donor `ArenaEngine.prepare`: install what is missing, leave
  /// the rest alone. One panel at a time, in lane order, each
  /// install's steps on its lane; a failed install takes that
  /// panel OUT (`notInstalled`, the installer's own words),
  /// never the race — a panel that fails to install sits out
  /// and the others go on (donor `Confirm` footer). A panel
  /// that installs joins the race on the account the installer
  /// saved, so its fetch sees the new worker URL.
  Future<void> _prepare(Set<String> installedIds) async {
    final installer = _installer;
    if (installer == null) return;
    _setPhase(ArenaPhase.preparing, 0);
    final ids = [for (final l in _state.lanes) l.panelId];
    for (var i = 0; i < ids.length; i++) {
      if (_cancelled) return;
      final id = ids[i];
      _setPhase(ArenaPhase.preparing, i / ids.length);
      if (installedIds.contains(id)) {
        _updateLane(
          id,
          (l) => l.copyWith(lane: ArenaLane.ready),
        );
        continue;
      }
      _updateLane(
        id,
        (l) => l.copyWith(lane: ArenaLane.pit, note: 'Installing…'),
      );
      final result = await installer(
        _account,
        id,
        (step) => _updateLane(
          id,
          (l) => l.copyWith(note: step),
        ),
      );
      if (_cancelled) return;
      if (result.error != null) {
        _out(id, ArenaFail.notInstalled, result.error);
      } else {
        if (result.account != null) _account = result.account!;
        _updateLane(
          id,
          (l) => l.copyWith(lane: ArenaLane.ready, note: 'Installed'),
        );
      }
    }
    _setPhase(ArenaPhase.preparing, 1);
  }

  /// Each panel's configs, through its own fetcher. A failed fetch
  /// is tried once more before the panel is out.
  ///
  /// Build 2178: the panels fetch in parallel (each fetch is
  /// independent — the donor's sequential order was incidental,
  /// and its per-panel work is the same). The 2177 serial loop
  /// cost up to 7 panels × 2 tries × 15 s = 210 s on a filtered
  /// line before qualifying even started.
  Future<void> _gatherConfigs(CloudAccount account) async {
    _setPhase(ArenaPhase.configs, 0);
    // Build 2179: prep may already have taken a panel OUT (a
    // failed install) — it is not fetched, it stays out.
    final ready =
        _state.lanes.where((l) => l.lane != ArenaLane.out).toList();
    if (ready.isEmpty) return;
    var done = 0;
    await Future.wait([
      for (final p in ready)
        _gatherOne(account, p).then((_) {
          done++;
          _setPhase(ArenaPhase.configs, done / ready.length);
        }),
    ]);
    _setPhase(ArenaPhase.configs, 1);
  }

  Future<void> _gatherOne(
    CloudAccount account,
    ArenaLaneState p,
  ) async {
    if (_cancelled) return;
    _updateLane(
      p.panelId,
      (l) => l.copyWith(note: 'Getting configs…'),
    );
    // A throwing fetch takes its panel out, never the race
    // (donor `gatherConfigs`: `runCatching` per panel). The donor
    // retries a failed fetch once too (`ArenaEngine.kt:193-201`:
    // retry when the result is null or empty — a throw yields null,
    // so it is retried): one retry total, whether the first attempt
    // threw or came back empty (review M1 — the 2178 shape retried
    // empty lists only).
    PanelCandidates? got;
    try {
      got = await _fetcher.fetch(account, p.panelId);
    } catch (_) {
      got = null;
    }
    if (got == null || got.links.isEmpty) {
      _updateLane(
        p.panelId,
        (l) => l.copyWith(note: 'Retrying…'),
      );
      try {
        got = await _fetcher.fetch(account, p.panelId);
      } catch (_) {
        got = null;
      }
    }
    if (got == null || got.links.isEmpty) {
      _out(
        p.panelId,
        ArenaFail.noConfig,
        got?.reason ?? 'Config fetch failed.',
        detail: got?.detail,
        workerBroken: got?.workerBroken ?? false,
      );
    } else {
      // A local for the closure below: promotion of `got` does not
      // survive into a closure.
      final links = got.links;
      _pending[p.panelId] = links;
      _updateLane(
        p.panelId,
        (l) => l.copyWith(
          lane: ArenaLane.ready,
          note: '${links.length} configs',
          entry: l.entry.copyWith(candidates: links.length),
        ),
      );
    }
  }

  bool _ownAddresses() {
    final retry = _state.lanes
        .where(
          (l) =>
              l.lane == ArenaLane.out &&
              _originals[l.panelId] != null &&
              (l.entry.fail == ArenaFail.unreachable ||
                  l.entry.fail == ArenaFail.tlsRefused ||
                  l.entry.fail == ArenaFail.noResponse),
        )
        .toList();
    if (retry.isEmpty) return false;
    for (final l in retry) {
      _pending[l.panelId] = pick(_originals[l.panelId]!);
      _updateLane(
        l.panelId,
        (lane) => lane.copyWith(
          lane: ArenaLane.ready,
          clearNote: true,
          entry: lane.entry.copyWith(clearFail: true),
        ),
      );
    }
    _emit(
      ArenaRaceState(
        phase: _state.phase,
        mode: _state.mode,
        lanes: _state.lanes,
        progress: _state.progress,
        cleanIp: null,
        cleanNote:
            'No config answered on the clean IP; everyone races on their own address.',
      ),
    );
    return true;
  }

  /// «آی‌پی تمیز یکسان» — a fixed step of every race: one clean IP,
  /// measured now for stability and speed, put on every
  /// competitor's config so the race compares panels, not the
  /// addresses each one hands out. Then each panel's three
  /// candidates are picked from its configs as they will actually
  /// race. No IP that passes every handshake means each panel
  /// races on its own addresses, and the screen says so.
  Future<void> _fairEntry({String? lastWinner}) async {
    _emit(
      ArenaRaceState(
        phase: ArenaPhase.cleanIp,
        mode: _state.mode,
        lanes: _state.lanes,
        progress: 0,
        cleanNote: 'Finding a clean IP…',
      ),
    );
    // The config the IP is measured through must itself work, or
    // every IP looks dead: each panel's first pick is tried on its
    // own address first. BPB's config is the base when it works;
    // otherwise the quickest that does.
    //
    // Build 2178: the donor tries these in parallel (`async` +
    // `awaitAll`, 8_000 ms each); the 2177 port tried them one by
    // one with no progress at all, so the screen sat frozen on
    // "Finding a clean IP…" for up to ~2 minutes on a dead line.
    _emit(
      ArenaRaceState(
        phase: ArenaPhase.cleanIp,
        mode: _state.mode,
        lanes: _state.lanes,
        progress: _state.progress,
        cleanIp: _state.cleanIp,
        cleanNote: 'Choosing a test config…',
      ),
    );
    String? sample;
    final measured = <({String id, String uri, int ms})>[];
    final tries = [
      for (final entry in _pending.entries)
        if (entry.value.isNotEmpty)
          (id: entry.key, uri: pick(entry.value).first),
    ];
    final measuredResults = await Future.wait([
      for (final t in tries)
        () async {
          try {
            final ms = await _measurer.measure(t.uri);
            return ms != null && ms > 0
                ? (id: t.id, uri: t.uri, ms: ms)
                : null;
          } catch (_) {
            return null;
          }
        }(),
    ]);
    measured.addAll(measuredResults.whereType<({String id, String uri, int ms})>());
    if (_cancelled) return;
    measured.sort((a, b) {
      if ((a.id == 'BPB') != (b.id == 'BPB')) {
        return a.id == 'BPB' ? -1 : 1;
      }
      return a.ms.compareTo(b.ms);
    });
    sample = measured.isEmpty ? null : measured.first.uri;

    CleanIpPick? chosen;
    if (sample != null) {
      final extra = _pending.values
          .expand((list) => list)
          .map((uri) => parseLink(uri)?.address)
          .whereType<String>()
          .where((a) => a.isNotEmpty)
          .toSet()
          .toList();
      chosen = await _chooseCleanIp(
        sampleUri: sample,
        extra: extra,
        lastWinner: lastWinner,
        onStep: (step) {
          _emit(
            ArenaRaceState(
              phase: ArenaPhase.cleanIp,
              mode: _state.mode,
              lanes: _state.lanes,
              progress: _state.progress,
              cleanIp: _state.cleanIp,
              cleanNote: step,
            ),
          );
        },
      );
    }
    _originals.clear();
    _originals.addAll(_pending);
    for (final k in _pending.keys.toList()) {
      final list = _pending[k] ?? const [];
      _pending[k] = pick(
        chosen != null
            ? list.map((u) => ArenaCleanIp.onto(u, chosen!.ip)).toList()
            : list,
      );
    }
    _emit(
      ArenaRaceState(
        phase: ArenaPhase.cleanIp,
        mode: _state.mode,
        lanes: _state.lanes,
        progress: 1,
        cleanIp: chosen,
        cleanNote: chosen == null
            ? 'No clean IP held steady; each panel races on its own address.'
            : null,
      ),
    );
  }

  /// Up to three candidates, the plain TLS-on-443 ones first: the
  /// panel's most typical config.
  static List<String> pick(List<String> configs) {
    final parsed = <({String uri, int port, bool tls})>[];
    for (final u in configs) {
      final p = parseLink(u);
      if (p == null) continue;
      parsed.add(
        (uri: u, port: p.port, tls: p.security == 'tls'),
      );
    }
    parsed.sort((a, b) {
      final aScore = (a.port == 443 ? 0 : 1) + (a.tls ? 0 : 2);
      final bScore = (b.port == 443 ? 0 : 1) + (b.tls ? 0 : 2);
      return aScore.compareTo(bScore);
    });
    final out = parsed.map((e) => e.uri).toSet().take(maxCandidates).toList();
    if (out.isNotEmpty) return out;
    return configs.take(maxCandidates).toList();
  }

  /// Parse → TCP → TLS with the config's own name → one real
  /// request through the throwaway core. The TLS step follows
  /// the donor (`QuickScanner.tlsAnswers`): a REALITY config is
  /// never handshook — it passes straight to the real request.
  Future<(int? ms, ArenaFail? fail)> _qualifyOne(String uri) async {
    final c = parseLink(uri);
    if (c == null || c.address.isEmpty) return (null, ArenaFail.invalid);
    if (await _measurer.tcpOpen(c.address, c.port) < 0) {
      return (null, ArenaFail.unreachable);
    }
    // Build 2178 (review M2): the TLS server name follows the donor
    // (`QuickScanner.kt:183`): SNI, else the WS host, else the
    // address — a TLS config with no `sni` parameter but a WS host
    // is handshook against the WS host, not skipped.
    final serverName =
        c.sni.isEmpty ? (c.host.isEmpty ? c.address : c.host) : c.sni;
    if (!await _measurer.tlsAnswers(
      c.address,
      c.port,
      serverName,
      security: c.security,
    )) {
      return (null, ArenaFail.tlsRefused);
    }
    final ms = await _measurer.measure(uri);
    if (ms == null || ms <= 0) return (null, ArenaFail.noResponse);
    return (ms, null);
  }

  /// Build 2178: the donor qualifies with at most three Xray
  /// instances at once (`Semaphore(3)` over every candidate of
  /// every lane). The 2177 port qualified strictly one candidate
  /// after another — up to 21 × (3 s TCP + 3 s TLS + ~20 s
  /// throwaway-core request) ≈ 9 minutes on a dead line.
  Future<void> _qualify() async {
    _setPhase(ArenaPhase.qualify, 0);
    final lanes = _state.lanes
        .where((l) => l.lane == ArenaLane.ready && _pending[l.panelId] != null)
        .toList();
    if (lanes.isEmpty) return;
    for (final l in lanes) {
      if (_cancelled) return;
      _updateLane(
        l.panelId,
        (lane) => lane.copyWith(note: 'Qualifying…'),
      );
    }
    // Every (lane, candidate) pair, three at a time.
    final jobs = <({String id, String uri})>[
      for (final l in lanes)
        for (final u in _pending[l.panelId]!) (id: l.panelId, uri: u),
    ];
    final results = <String, List<(String, int?, ArenaFail?)>>{
      for (final l in lanes) l.panelId: [],
    };
    const concurrency = 3;
    for (var i = 0; i < jobs.length; i += concurrency) {
      if (_cancelled) return;
      final batch = jobs.sublist(
        i,
        (i + concurrency).clamp(0, jobs.length),
      );
      final batchResults = await Future.wait([
        for (final job in batch)
          () async {
            try {
              final r = await _qualifyOne(job.uri);
              return (job.uri, r.$1, r.$2);
            } catch (_) {
              return (job.uri, null, ArenaFail.noResponse);
            }
          }(),
      ]);
      for (var j = 0; j < batch.length; j++) {
        results[batch[j].id]!.add(batchResults[j]);
      }
      _setPhase(
        ArenaPhase.qualify,
        (i + batch.length) / jobs.length,
      );
    }
    for (final l in lanes) {
      if (_cancelled) return;
      final laneResults = results[l.panelId]!;
      final ok = laneResults.where((r) => r.$2 != null).toList();
      if (ok.isNotEmpty) {
        ok.sort((a, b) => a.$2!.compareTo(b.$2!));
        final best = ok.first;
        _updateLane(
          l.panelId,
          (lane) => lane.copyWith(
            lane: ArenaLane.racing,
            clearNote: true,
            entry: lane.entry.copyWith(
              uri: best.$1,
              qualifyMs: best.$2,
            ),
          ),
        );
      } else {
        // The furthest any candidate got says the most: a TLS
        // refusal beats "unreachable".
        final fails = laneResults.map((r) => r.$3).whereType<ArenaFail>().toList();
        final fail = fails.isEmpty
            ? ArenaFail.noResponse
            : fails.reduce(
                (a, b) => a.index > b.index ? a : b,
              );
        _out(l.panelId, fail, null);
      }
    }
  }

  /// [samples] rounds of one measurement per racer, round-robin.
  Future<void> _roundRobin(
    ArenaPhase phase,
    int samples, {
    int gapMs = 0,
    required Future<void> Function(ArenaEntry entry) measure,
  }) async {
    _setPhase(phase, 0);
    final ids = _racing().map((l) => l.panelId).toList();
    if (ids.isEmpty) return;
    final total = samples * ids.length;
    var n = 0;
    for (var k = 0; k < samples; k++) {
      for (final id in ids) {
        if (_cancelled) return;
        final entry =
            _state.lanes.firstWhere((l) => l.panelId == id).entry;
        await measure(entry);
        n++;
        _setPhase(phase, n / total);
      }
      if (gapMs > 0 && k < samples - 1) {
        await Future.delayed(Duration(milliseconds: gapMs));
      }
    }
  }

  Future<void> _roundLatency() => _roundRobin(
        ArenaPhase.latency,
        latencySamples,
        measure: (e) async {
          final ms = await _measurer.measure(e.uri!);
          _updateLane(
            e.panelId,
            (l) => l.copyWith(
              entry: l.entry.copyWith(
                latency: [
                  ...l.entry.latency,
                  ArenaSample(
                    DateTime.now().millisecondsSinceEpoch,
                    ms != null && ms > 0 ? ms : null,
                  ),
                ],
              ),
            ),
          );
        },
      );

  /// A Cloudflare-hosted page through the config: a Worker without
  /// a relay cannot open these.
  Future<void> _roundReach() => _roundRobin(
        ArenaPhase.reach,
        1,
        measure: (e) async {
          final ms = await _measurer.reach(e.uri!);
          _updateLane(
            e.panelId,
            (l) => l.copyWith(
              entry: l.entry.copyWith(
                reachTried: true,
                reachMs: ms != null && ms > 0 ? ms : null,
              ),
            ),
          );
        },
      );

  /// The same download for everybody, strictly one after another.
  Future<void> _roundSpeed() => _roundRobin(
        ArenaPhase.speed,
        1,
        measure: (e) async {
          final mbps = await _measurer.speed(e.uri!);
          _updateLane(
            e.panelId,
            (l) => l.copyWith(entry: l.entry.copyWith(mbps: mbps)),
          );
        },
      );

  Future<void> _roundStability() => _roundRobin(
        ArenaPhase.stability,
        stabilitySamples,
        gapMs: stabilityGapMs,
        measure: (e) async {
          final ms = await _measurer.measure(e.uri!);
          _updateLane(
            e.panelId,
            (l) => l.copyWith(
              entry: l.entry.copyWith(
                stability: [
                  ...l.entry.stability,
                  ArenaSample(
                    DateTime.now().millisecondsSinceEpoch,
                    ms != null && ms > 0 ? ms : null,
                  ),
                ],
              ),
            ),
          );
        },
      );
}
