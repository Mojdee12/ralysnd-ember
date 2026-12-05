import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;

import '../atomic_json_store.dart';
import '../core/android_core.dart';
import '../core/poll_policy.dart';
import 'tor_bridges.dart';
import 'tor_platform.dart';
import 'tor_torrc.dart';

/// Per-attempt bootstrap budgets (build 2172, plan §3.4):
/// no unbounded spinner — a stalled attempt ends and the
/// walk tries the next transport in the fallback order.
/// Snowflake/WebTunnel bootstraps in Iran can take minutes,
/// so the budgets are generous but finite.
Duration torAttemptBudget(String transport) => switch (transport) {
  'snowflake' || 'webtunnel' => const Duration(seconds: 240),
  'direct' => const Duration(seconds: 90),
  _ => const Duration(seconds: 150),
};

/// The Tor engine's controller (build 2172, mode 9,
/// DEFAULT OFF — the shell only constructs the face when
/// AppSettings.torEngineEnabled is on).
///
/// Connected ⟺ bootstrap PROGRESS=100 AND a proven
/// through-tunnel transfer (torDataProof) — bootstrap alone
/// NEVER shows Connected (plan §3.4, the honesty law).
///
/// UDP: Tor is TCP-only. [carriesUdp] is false, declared
/// here at the controller level: in full-tunnel mode the
/// SOCKS seam (tunlink) speaks SOCKS5 UDP ASSOCIATE, which
/// Tor's SOCKS refuses, so non-DNS UDP cannot ride the
/// tunnel; the seam provides no ICMP-unreachable fast-fail
/// signalling, so QUIC's fall-back to TCP relies on the
/// associate refusal + app timeouts. That gap is recorded
/// in the build report, not papered over.
class TorController extends ChangeNotifier {
  /// Tor carries no UDP (research §3.5) — declared, never
  /// faked.
  static const bool carriesUdp = false;

  TorState _state = const TorState();
  TorState get state => _state;

  String? _lastError;
  String? get lastError => _state.error.isNotEmpty
      ? _state.error
      : (_lastError ?? storeError);
  String? storeError;

  Future<void> Function()? stopOtherEngine;

  /// Set by the shell: the global tunnel MTU + kill switch
  /// (the Aether callback pattern), read at connect time.
  int Function() tunnelMtu = () => 1500;
  bool Function() killSwitchEnabled = () => false;

  /// The data-proof seam (tests): production is the real
  /// SOCKS generate_204 transfer.
  Future<bool> Function(int socksPort) dataProof = torDataProof;

  // ---- Persisted settings (filesDir/tor/state.json — the
  // Psiphon store pattern; custom bridge lines are SECRETS
  // and this file is backup-excluded, see backup_rules) ----

  /// direct | auto-order selection: webtunnel | obfs4 |
  /// snowflake | meek | custom. 'direct' is the default.
  String transport = 'direct';

  /// Full-tunnel (TUN via the SOCKS seam) vs proxy-only
  /// (the SOCKS is the product — the Aether pattern).
  bool vpnMode = true;

  /// The user's own bridge lines (paste/QR), stored as
  /// custom bridges in app-private storage.
  List<String> customBridges = [];

  Map<String, List<String>> builtinBridges = const {};

  bool _loaded = false;

  Future<void> load() async {
    try {
      final doc = await (await _store()).read();
      if (doc != null) {
        transport = (doc['transport'] as String?) ?? 'direct';
        vpnMode = doc['vpnMode'] != false;
        final cb = doc['customBridges'];
        if (cb is List) {
          customBridges = cb.map((e) => e.toString()).toList();
        }
      }
    } catch (_) {}
    try {
      final text = await rootBundle.loadString(
        'assets/tor/builtin-bridges.json',
      );
      builtinBridges = parseBuiltinBridges(text);
    } catch (_) {
      builtinBridges = const {};
    }
    _state = await TorPlatform.state();
    // Build 2172 fix (H-5): a live Tor session found at load
    // (the :tor process outlived this app process) does NOT
    // restore Connected on stored/reported state alone —
    // _proven is RE-EARNED: when the platform reports a live
    // session already at bootstrap 100, the data proof runs
    // ONCE here and _proven takes its result. Anything less
    // (not running, bootstrap < 100, proof fails) leaves the
    // session unproven, exactly as a fresh start would.
    _proven = false;
    if (_state.running && _state.bootstrap >= 100 && _state.socksPort > 0) {
      _proven = await dataProof(_state.socksPort);
    }
    _loaded = true;
    _syncPoller();
    notifyListeners();
  }

  bool get loaded => _loaded;

  Future<AtomicJsonStore> _store() async {
    final filesDir = File(await AndroidCore.dataDir()).parent.path;
    return AtomicJsonStore(File('$filesDir/tor/state.json'));
  }

  Future<void> _persist() async {
    try {
      final store = await _store();
      await store.write({
        'transport': transport,
        'vpnMode': vpnMode,
        'customBridges': customBridges,
      });
      if (store.lastWriteError != null) {
        storeError = 'Settings could not be saved.';
      } else {
        storeError = null;
      }
    } catch (_) {
      storeError = 'Settings could not be saved.';
    }
    notifyListeners();
  }

  Future<void> setTransport(String t) async {
    if (t == transport) return;
    transport = t;
    notifyListeners();
    await _persist();
  }

  Future<void> setVpnMode(bool v) async {
    if (v == vpnMode) return;
    vpnMode = v;
    notifyListeners();
    await _persist();
  }

  Future<void> setCustomBridges(String text) async {
    customBridges = parseBridgeLines(text);
    notifyListeners();
    await _persist();
  }

  // ---- Attempts ----

  /// The bridge lines for one attempt transport: custom
  /// lines of that transport win; built-ins are the floor.
  List<String> bridgesFor(String attempt) {
    if (attempt == 'custom') return customBridges;
    if (attempt == 'direct') return const [];
    final custom = customBridges
        .where((l) => torBridgeTransport(l) == attempt)
        .toList();
    if (custom.isNotEmpty) return custom;
    return builtinBridges[attempt] ?? const [];
  }

  /// The attempts this connect will walk, in order.
  List<String> attemptPlan() {
    final plan = <String>[];
    for (final t in torAttemptOrder(transport)) {
      if (t == 'direct' || bridgesFor(t).isNotEmpty || t == 'custom') {
        plan.add(t);
      } else if (t == transport) {
        // The selected transport has no lines at all (e.g.
        // WebTunnel with no custom lines): keep it in the
        // plan so the failure words can name the remedy.
        plan.add(t);
      }
    }
    return plan.isEmpty ? [transport] : plan;
  }

  // ---- Polling / state ----

  Timer? _poller;
  bool _foreground = true;
  bool _startRequested = false;

  /// True only when BOTH halves of the gate have landed
  /// (bootstrap 100 + data proof) for the live session.
  bool _proven = false;
  bool get connected =>
      torConnectedVerdict(bootstrapProgress: _state.bootstrap, dataProven: _proven) &&
      _state.running;

  bool get connecting => _busy || (_state.running && !connected);

  Object? _busyToken;
  bool get _busy => _busyToken != null;

  void setForeground(bool fg) {
    if (fg == _foreground) return;
    _foreground = fg;
    if (_poller != null) {
      _poller!.cancel();
      _poller = null;
      _syncPoller();
    }
  }

  void _syncPoller() {
    final want = _state.running || _startRequested;
    if (want && _poller == null) {
      _poller = Timer.periodic(
        enginePollPeriod(foreground: _foreground),
        (_) => refresh(),
      );
    } else if (!want && _poller != null) {
      _poller!.cancel();
      _poller = null;
    }
  }

  Future<void> refresh() async {
    _state = await TorPlatform.state();
    _syncPoller();
    notifyListeners();
  }

  /// The live log, redacted for display (plan §3.5): bridge
  /// lines never reach a log surface in the clear.
  String get redactedLog => redactTorLog(_state.log, [
    ...customBridges,
    for (final lines in builtinBridges.values) ...lines,
  ]);

  // ---- Connect / disconnect ----

  int _startGen = 0;

  Future<void> connect() async {
    if (_busy) return;
    final gen = ++_startGen;
    final token = Object();
    _busyToken = token;
    _lastError = null;
    _proven = false;
    _startRequested = true;
    notifyListeners();
    try {
      await stopOtherEngine?.call();
      if (gen != _startGen) return;
      final plan = attemptPlan();
      Object? failure;
      for (final attempt in plan) {
        if (gen != _startGen) return;
        try {
          await _attempt(attempt, gen);
          return; // Proven: the session is up.
        } catch (e) {
          failure = e;
          // Build 2172 fix3 (R3-8): a death-gate REFUSAL
          // (STOP_TIMEOUT_ERROR / torStopTimeout) is
          // TERMINAL for the whole connect, not a per-attempt
          // failure. Fix2 made _attempt surface it immediately,
          // but this walk caught it like any failure, stopped,
          // and advanced — each later attempt re-ran the
          // native stop+gate (up to 15 s each), so the named
          // refusal could still take ~60 s to surface. Break
          // at once: the refusal reaches the caller (and
          // _lastError) immediately, end-to-end.
          if (e is StateError && e.message.contains(torStopTimeoutToken)) {
            break;
          }
          await TorPlatform.stop();
          if (gen != _startGen) return;
        }
      }
      throw failure ?? StateError('Tor did not connect.');
    } on StateError catch (e) {
      _lastError = e.message;
    } catch (e) {
      _lastError = '$e';
    } finally {
      if (identical(_busyToken, token)) {
        _busyToken = null;
        _startRequested = false;
      }
      await refresh();
    }
  }

  Future<void> _attempt(String attempt, int gen) async {
    final lines = bridgesFor(attempt);
    if (attempt != 'direct' && lines.isEmpty) {
      throw StateError(
        attempt == 'webtunnel'
            ? 'No WebTunnel bridge lines yet — paste lines from '
                  '@GetBridgesBot (/webtunnel) as custom bridges first.'
            : 'No $attempt bridge lines are available.',
      );
    }
    final startResult = await TorPlatform.setOn(
      transport: attempt == 'custom'
          ? (lines.isEmpty ? 'custom' : torBridgeTransport(lines.first))
          : attempt,
      bridges: lines,
    );
    // Build 2172 fix2 (NB-4): a death-gate REFUSAL in the
    // setOn result fails this attempt IMMEDIATELY with its
    // named reason. The first fix discarded the return map
    // and polled state instead — the refusal never appeared
    // there, so the attempt burned its full 90–240 s budget
    // and surfaced a generic "did not bootstrap" mask.
    if (torStartRefused(startResult)) {
      throw StateError(startResult['error'] as String);
    }
    _state = await TorPlatform.state();
    notifyListeners();
    final budget = torAttemptBudget(attempt);
    final started = DateTime.now();
    var proofTried = false;
    while (true) {
      await Future<void>.delayed(const Duration(milliseconds: 600));
      if (gen != _startGen) {
        await TorPlatform.stop();
        throw StateError('superseded');
      }
      await refresh();
      if (_state.error.isNotEmpty && !_state.running) {
        throw StateError(_state.error);
      }
      if (_state.bootstrap >= 100 && !proofTried) {
        proofTried = true;
        // Bootstrap is progress, not traffic: the proof
        // decides (plan §3.4).
        final ok = _state.socksPort > 0 && await dataProof(_state.socksPort);
        if (ok) {
          _proven = true;
          if (vpnMode) {
            await TorPlatform.setTun(
              on: true,
              socksPort: _state.socksPort,
              // H-4: the TUN DNS is this session's Tor
              // DNSPort endpoint (TorPlatform.torTunDns),
              // never a bare loopback port-53 guess.
              dnsPort: _state.dnsPort,
              mtu: tunnelMtu(),
              killSwitch: killSwitchEnabled(),
            );
          }
          notifyListeners();
          return;
        }
        throw StateError(
          'Tor bootstrapped but the tunnel carried no data.',
        );
      }
      if (DateTime.now().difference(started) >= budget) {
        throw StateError(
          'Tor did not bootstrap in time over $attempt.',
        );
      }
    }
  }

  Future<void> disconnect() async {
    _startGen++;
    final token = Object();
    _busyToken = token;
    _startRequested = false;
    _proven = false;
    notifyListeners();
    try {
      try {
        await TorPlatform.setTun(on: false, socksPort: 0, mtu: tunnelMtu());
      } catch (_) {}
      await TorPlatform.stop();
      final deadline = DateTime.now().add(const Duration(seconds: 15));
      while (DateTime.now().isBefore(deadline)) {
        await Future<void>.delayed(const Duration(milliseconds: 400));
        await refresh();
        if (!_state.running) return;
      }
    } finally {
      if (identical(_busyToken, token)) _busyToken = null;
      await refresh();
    }
  }

  /// Test seam: drive the state machine without a platform.
  @visibleForTesting
  void debugSetState(TorState s, {bool? proven}) {
    _state = s;
    if (proven != null) _proven = proven;
    notifyListeners();
  }

  @override
  void dispose() {
    _poller?.cancel();
    super.dispose();
  }
}

/// Decodes the persisted Tor settings document the same
/// way [TorController.load] does (kept top-level so the
/// settings tests can pin the defaults without a platform).
({String transport, bool vpnMode, List<String> customBridges})
decodeTorSettings(Map<String, dynamic>? doc) {
  if (doc == null) {
    return (transport: 'direct', vpnMode: true, customBridges: const []);
  }
  final cb = doc['customBridges'];
  return (
    transport: (doc['transport'] as String?) ?? 'direct',
    vpnMode: doc['vpnMode'] != false,
    customBridges: cb is List
        ? cb.map((e) => e.toString()).toList()
        : const <String>[],
  );
}

/// JSON shape guard for the settings document (tests).
String encodeTorSettingsForTest(Map<String, dynamic> doc) =>
    jsonEncode(doc);
