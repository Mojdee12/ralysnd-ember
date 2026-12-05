import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';

/// The Tor engine's platform surface (build 2172, mode 9):
/// MainActivity's torSetOn / torStop / torState on the
/// shared 'app/android' channel, plus the SOCKS-TUN seam
/// (socksTunSetOn → XrayVpnService.startSocksTunnel, the
/// Aether pattern) for full-tunnel mode.
class TorState {
  const TorState({
    this.running = false,
    this.bootstrap = 0,
    this.socksPort = 0,
    this.controlPort = 0,
    this.dnsPort = 0,
    this.transport = 'direct',
    this.phase = 'off',
    this.error = '',
    this.log = '',
    this.carriesUdp = false,
  });

  factory TorState.fromMap(Map<dynamic, dynamic> m) => TorState(
    running: m['running'] == true,
    bootstrap: (m['bootstrap'] as num?)?.toInt() ?? 0,
    socksPort: (m['socksPort'] as num?)?.toInt() ?? 0,
    controlPort: (m['controlPort'] as num?)?.toInt() ?? 0,
    dnsPort: (m['dnsPort'] as num?)?.toInt() ?? 0,
    transport: (m['transport'] as String?) ?? 'direct',
    phase: (m['phase'] as String?) ?? 'off',
    error: (m['error'] as String?) ?? '',
    log: (m['log'] as String?) ?? '',
    carriesUdp: m['carriesUdp'] == true,
  );

  final bool running;

  /// Control-port bootstrap PROGRESS 0..100. 100 is
  /// necessary for Connected, never sufficient (plan §3.4).
  final int bootstrap;
  final int socksPort;
  final int controlPort;
  final int dnsPort;

  /// The transport of the current attempt.
  final String transport;

  /// off | starting | bootstrapped | error (the host's words)
  final String phase;
  final String error;

  /// The :tor host's bounded notice ring. May contain
  /// bridge material in tor's own words — callers MUST run
  /// it through redactTorLog before display (tor_bridges).
  final String log;

  /// Always false: Tor is TCP-only (research §3.5).
  final bool carriesUdp;
}

/// The named start-refusal token (build 2172 fix2, NB-4):
/// TorCore's STOP_TIMEOUT_ERROR carries it when the death
/// gate refuses a start because the previous :tor instance
/// did not confirm its death in time.
const String torStopTimeoutToken = 'torStopTimeout';

/// True when a torSetOn result map is the death-gate
/// REFUSAL (NB-4): the attempt must fail immediately with
/// that named reason, not burn its whole bootstrap budget
/// polling a session that was never started.
bool torStartRefused(Map<String, dynamic> result) =>
    (result['error'] as String? ?? '').contains(torStopTimeoutToken);

class TorPlatform {
  static const _channel = MethodChannel('app/android');

  static Future<Map<String, dynamic>> setOn({
    required String transport,
    required List<String> bridges,
  }) async {
    final m = await _channel.invokeMapMethod<dynamic, dynamic>('torSetOn', {
      'transport': transport,
      'bridges': bridges,
    });
    if (m == null) return const {};
    return m.map((k, v) => MapEntry(k.toString(), v));
  }

  static Future<void> stop() => _channel.invokeMethod<void>('torStop');

  static Future<TorState> state() async {
    try {
      final m = await _channel.invokeMapMethod<dynamic, dynamic>('torState');
      return m == null ? const TorState() : TorState.fromMap(m);
    } catch (_) {
      // A state read that cannot be answered reads as
      // stopped (the Aether/UR treatment).
      return const TorState();
    }
  }

  /// The TUN DNS value for a Tor session (build 2172 fix,
  /// H-4; mechanism completed in fix2, NB-3):
  /// `127.0.0.1:<dnsPort>` — the port TorCore allocated for
  /// THIS run and wrote into the torrc as
  /// `DNSPort 127.0.0.1:<dnsPort>` (with
  /// AutomapHostsOnResolve). The full chain, every hop in
  /// code: XrayVpnService.startSocksTunnel registers the
  /// host (127.0.0.1, a bare IP literal — the only shape
  /// addDnsServer takes) as the TUN's DNS server, so the OS
  /// resolver queries 127.0.0.1:53; the service's
  /// TorDnsForwarder listens there and relays each query
  /// over UDP to the DNSPort endpoint, Tor's DNSPort, and
  /// returns Tor's reply. Tor is TCP-only, so no UDP flow
  /// rides its SOCKS — the forwarder IS the DNS path, and
  /// if it cannot bind the native start fails loudly
  /// instead of raising a TUN with dead DNS.
  static String torTunDns(int dnsPort) => '127.0.0.1:$dnsPort';

  /// Raises (or drops) the device TUN against Tor's SOCKS —
  /// the generic XrayVpnService SOCKS mode, VPN consent
  /// included (the AetherPlatform.setTun shape). [dnsPort]
  /// is the live session's Tor DNSPort (from [TorState]);
  /// the DNS handed to the TUN is [torTunDns] of it.
  static Future<void> setTun({
    required bool on,
    required int socksPort,
    required int mtu,
    int dnsPort = 0,
    bool ipv6 = false,
    bool killSwitch = false,
  }) => _channel.invokeMethod<void>('socksTunSetOn', {
    'on': on,
    'name': 'Tor',
    'dns': torTunDns(dnsPort),
    'ipv6': ipv6,
    'mtu': mtu,
    'socksPort': socksPort,
    'engine': 'tor',
    'killSwitch': killSwitch,
  });

  /// The TUN service's session state (shared xrayState).
  static Future<Map<String, dynamic>> tunState() async {
    try {
      final m = await _channel.invokeMapMethod<dynamic, dynamic>('xrayState');
      if (m == null) return const {};
      return m.map((k, v) => MapEntry(k.toString(), v));
    } catch (_) {
      return const {};
    }
  }
}

/// One proven through-tunnel transfer (the Connected gate's
/// data half, plan §3.4): a SOCKS5 CONNECT through Tor's own
/// SOCKS port to a generate_204 endpoint, answered 204. The
/// same proof shape the other SOCKS engines use (Aether's
/// generate_204 data proof / the warp trace), implemented
/// over a raw socket so the hostname is resolved BY TOR
/// (SOCKS5 domain form) — no local DNS ever sees it.
/// Returns true only on an exact 204 over the tunnel.
Future<bool> torDataProof(
  int socksPort, {
  Duration timeout = const Duration(seconds: 20),
}) async {
  Socket? socket;
  try {
    socket = await Socket.connect('127.0.0.1', socksPort, timeout: timeout);
    final reader = _SockReader(socket);
    socket.write([5, 1, 0]); // VER, 1 method, NO-AUTH
    final greeting = await reader.exactly(2, timeout);
    if (greeting[0] != 5 || greeting[1] != 0) return false;
    const host = 'www.gstatic.com';
    socket.write(<int>[
      5, 1, 0, 3, host.length,
      ...utf8.encode(host),
      0, 80, // port 80
    ]);
    final reply = await reader.exactly(4, timeout);
    if (reply[0] != 5 || reply[1] != 0) return false;
    // Skip the bound address per its type.
    switch (reply[3]) {
      case 1:
        await reader.exactly(4 + 2, timeout);
      case 3:
        final len = (await reader.exactly(1, timeout))[0];
        await reader.exactly(len + 2, timeout);
      case 4:
        await reader.exactly(16 + 2, timeout);
      default:
        return false;
    }
    socket.write(
      'GET /generate_204 HTTP/1.1\r\n'
      'Host: $host\r\n'
      'Connection: close\r\n\r\n',
    );
    final head = await reader.until('\r\n\r\n', timeout);
    final text = latin1.decode(head);
    return text.startsWith('HTTP/1.1 204') || text.startsWith('HTTP/1.0 204');
  } catch (_) {
    return false;
  } finally {
    try {
      socket?.destroy();
    } catch (_) {}
  }
}

/// A buffering socket reader: SOCKS phases share one
/// stream, and a chunk may carry bytes of the NEXT phase —
/// nothing read is ever discarded.
class _SockReader {
  _SockReader(Socket socket) {
    _sub = socket.listen(
      (chunk) {
        _buf.addAll(chunk);
        _wake();
      },
      onError: (_) {
        _done = true;
        _wake();
      },
      onDone: () {
        _done = true;
        _wake();
      },
    );
  }

  final List<int> _buf = [];
  bool _done = false;
  Completer<void>? _waiter;
  late final StreamSubscription<List<int>> _sub;

  void _wake() {
    final w = _waiter;
    _waiter = null;
    if (w != null && !w.isCompleted) w.complete();
  }

  Future<void> _awaitData() {
    if (_done) return Future<void>.value();
    _waiter = Completer<void>();
    return _waiter!.future;
  }

  Future<List<int>> exactly(int n, Duration timeout) async {
    final sw = Stopwatch()..start();
    while (_buf.length < n) {
      if (_done) throw const SocketException('closed');
      if (sw.elapsed > timeout) throw const SocketException('timeout');
      await _awaitData().timeout(timeout - sw.elapsed);
    }
    final out = _buf.sublist(0, n);
    _buf.removeRange(0, n);
    return out;
  }

  Future<List<int>> until(String marker, Duration timeout) async {
    final sw = Stopwatch()..start();
    while (true) {
      final text = latin1.decode(_buf, allowInvalid: true);
      final idx = text.indexOf(marker);
      if (idx >= 0) {
        final out = _buf.sublist(0, idx + marker.length);
        _buf.removeRange(0, idx + marker.length);
        return out;
      }
      if (_done || _buf.length > 8192) return List.of(_buf);
      if (sw.elapsed > timeout) return List.of(_buf);
      await _awaitData().timeout(timeout - sw.elapsed);
    }
  }

  Future<void> close() => _sub.cancel();
}
