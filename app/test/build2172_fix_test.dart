// Build 2172 fix (F-1) — regression locks for the adversarial
// NO-SHIP findings (build2172-adversarial.md: 3B/5H/7M/4L),
// the convicted B5-9 regression, and the H-1/M-6/L-1 rulings.
//
// Kotlin has no unit harness in this tree, so native-behaviour
// locks are SOURCE locks over WarpJniCore / WarpNativeCore /
// TorCore / EngineClaim / MainActivity / XrayVpnService (the
// established pattern here — each test says so). Dart-side
// contracts (Tor TUN DNS value, TorController load re-proof)
// are BEHAVIOUR tests.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/tor/tor_controller.dart';
import 'package:firefox_vpn/tor/tor_platform.dart';

String _kt(String name) => File(
  'android/app/src/main/kotlin/com/ralysnd/ember/$name',
).readAsStringSync();

String _dart(String path) => File(path).readAsStringSync();

String _region(String src, String from, String to) =>
    src.substring(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

void main() {
  group('B-1 runJob hard deadline + dedicated start executor (source locks)', () {
    test('runJob takes a per-job deadline and cancels on expiry', () {
      final nc = _kt('WarpNativeCore.kt');
      expect(nc, contains('deadlineMs: Long'));
      expect(nc, contains('jobKind: String'));
      expect(nc, contains('SystemClock.elapsedRealtime() >= deadline'));
      expect(nc, contains('runCatching { nativeJobCancel(id) }'));
      expect(nc, contains('did not finish within'));
      // A deadline exists per job type: identity (constant),
      // scan (the scan-mode table), tunnel/managed (the
      // driver's startup budgets enforced by awaitProxyReady).
      expect(nc, contains('IDENTITY_DEADLINE_MS'));
      expect(nc, contains('fun scanDeadlineMs(settings: WarpRunSettings)'));
      expect(nc, contains('"turbo", "swift" -> 45_000L'));
      expect(nc, contains('"balanced", "smart" -> 120_000L'));
      final jc = _kt('WarpJniCore.kt');
      expect(jc, contains('TUNNEL_STARTUP_MS = 45_000L'));
      expect(jc, contains('MANAGED_STARTUP_MS = 90_000L'));
    });

    test('long-running starts run on the dedicated warp executor', () {
      final ma = _kt('MainActivity.kt');
      expect(ma, contains('private val warpWorker = Executors.newSingleThreadExecutor()'));
      expect(ma, contains('private fun inWarpBackground'));
      expect(ma, contains('inWarpBackground(result) { slot.start(this, options) }'));
      expect(
        ma,
        contains('inWarpBackground(result) { slot.connectMasque(this, options) }'),
      );
      // torSetOn rides it too (TorCore.start now waits,
      // bounded, for the previous instance's death).
      final torCase = _region(ma, '"torSetOn" ->', '"torStop" ->');
      expect(torCase, contains('inWarpBackground(result)'));
      // Stops/state stay on the shared worker — a wedged
      // start can never starve them.
      final stopCase = _region(ma, '"aetherStop" ->', '"aetherState" ->');
      expect(stopCase, contains('inBackground(result)'));
      expect(stopCase, isNot(contains('inWarpBackground')));
      final torStop = _region(ma, '"torStop" ->', '"torState" ->');
      expect(torStop, contains('inBackground(result)'));
    });
  });

  group('B-2 generation/cancel discipline (source locks)', () {
    test('stop bumps the generation and cancels the in-flight job', () {
      final jc = _kt('WarpJniCore.kt');
      final stop = _region(jc, 'fun stop() {', 'private fun teardown()');
      expect(stop, contains('generation.incrementAndGet()'));
      expect(stop, contains('inFlightJob?.let { WarpNativeCore.cancelJob(it) }'));
      // runJob hands its handle to the slot (onJobStarted).
      final nc = _kt('WarpNativeCore.kt');
      expect(nc, contains('onJobStarted: (Long) -> Unit'));
      expect(nc, contains('onJobStarted(id)'));
      expect(nc, contains('fun cancelJob(job: Long)'));
    });

    test('bringUp re-checks the generation after every blocking step', () {
      final jc = _kt('WarpJniCore.kt');
      final bringUp = _region(jc, 'private fun bringUp(', 'private fun finishBringUp');
      // identity, scan, awaitProxyReady (x2 paths), judge
      // (x2 paths), per-candidate loop head.
      expect('isStale(gen)'.allMatches(bringUp).length,
          greaterThanOrEqualTo(6));
      expect(bringUp, contains('if (isStale(gen))'));
      expect(bringUp, contains('return "the connect was stopped"'));
      // finishBringUp itself is generation-gated: a stopped
      // slot never reaches Connected.
      final finish = _region(jc, 'private fun finishBringUp', 'private fun judge()');
      expect(finish, contains('if (isStale(gen))'));
      expect(finish.indexOf('isStale(gen)'),
          lessThan(finish.indexOf('connectedFlag = true')));
    });
  });

  group('B-3 Tor deterministic restart (source lock)', () {
    test('start gates on the previous instance confirmed death', () {
      final tor = _kt('TorCore.kt');
      expect(tor, contains('fun awaitPreviousStopped(context: Context): Boolean'));
      expect(tor, contains('STOP_TIMEOUT_ERROR'));
      expect(tor, contains('torStopTimeout'));
      final start = _region(tor, 'fun start(', 'fun stop(');
      expect(start, contains('if (hadInstance && !awaitPreviousStopped(context))'));
      // The refusal path returns BEFORE any request is
      // written: no new request.json, no new service start.
      expect(
        start.indexOf('awaitPreviousStopped'),
        lessThan(start.indexOf('AtomicFile.writeText(requestFile(context)')),
      );
      expect(
        start.indexOf('awaitPreviousStopped'),
        lessThan(start.indexOf('context.startService(intent)')),
      );
      // Death evidence is the host's own stopped publish.
      expect(tor, contains('s.optBoolean("stopped", false)'));
    });
  });

  group('B5-9 + H-3 warp probe semantics (source locks)', () {
    test('B5-9: RTT-scaled probe budget restored', () {
      final jc = _kt('WarpJniCore.kt');
      expect(jc, contains('fun probeIoTimeoutMs()'));
      expect(jc, contains('ioTimeoutMs = probeIoTimeoutMs()'));
      expect(jc, contains('var lastRttMs: Int = 0'));
      expect(jc, contains('PROBE_IO_TIMEOUT_MIN_MS = 7_500'));
      expect(jc, contains('PROBE_IO_TIMEOUT_MAX_MS = 25_000'));
      // The scan's measured RTT feeds it at selection time.
      expect(jc, contains('lastRttMs = endpoint.rttMs.toInt()'));
    });

    test('H-3: dataPlaneStale can become true; probeTopReason is real', () {
      final jc = _kt('WarpJniCore.kt');
      expect(jc, contains('dataPlaneStale = true'));
      expect(
        jc,
        contains(
            'fun isConnected(): Boolean = running && connectedFlag && !dataPlaneStale'),
      );
      expect(jc, contains('"probeTopReason" to topProbeReason()'));
      expect(jc, contains('private fun topProbeReason(): String'));
      expect(jc, isNot(contains('"probeTopReason" to ""')));
      // The trigger: a failed post-connect dataProbe.
      final probe = _region(jc, 'fun dataProbe()', 'private val http204Urls');
      expect(probe, contains('dataPlaneStale = true'));
      expect(probe, contains('recordProbeReason'));
    });
  });

  group('H-2 lastconn at the head of every bringUp (source lock)', () {
    test('clearGatewayCache runs before the gool branch and the identity open', () {
      final jc = _kt('WarpJniCore.kt');
      final bringUp = _region(jc, 'private fun bringUp(', 'private fun finishBringUp');
      final head = bringUp.substring(0, bringUp.indexOf('if (settings.protocol == "gool")'));
      expect(head, contains('clearGatewayCache(context)'));
    });
  });

  group('H-4 Tor TUN DNS mechanism', () {
    test('BEHAVIOUR: the TUN DNS value is the Tor DNSPort endpoint', () {
      expect(TorPlatform.torTunDns(41003), '127.0.0.1:41003');
      expect(TorPlatform.torTunDns(41003), isNot('127.0.0.1'));
    });

    test('the controller hands the seam the live dnsPort (source lock)', () {
      final platform = _dart('lib/tor/tor_platform.dart');
      expect(platform, contains("'dns': torTunDns(dnsPort)"));
      expect(platform, isNot(contains("'dns': '127.0.0.1',")));
      final controller = _dart('lib/tor/tor_controller.dart');
      expect(controller, contains('dnsPort: _state.dnsPort'));
      // The torrc mechanism the value names is kept in BOTH
      // mirrors (Dart + Kotlin builders stay line-identical).
      final torrcDart = _dart('lib/tor/tor_torrc.dart');
      expect(torrcDart, contains('DNSPort 127.0.0.1:'));
      expect(torrcDart, contains('AutomapHostsOnResolve 1'));
      final torKt = _kt('TorCore.kt');
      expect(torKt, contains('DNSPort 127.0.0.1:\$dnsPort'));
      expect(torKt, contains('AutomapHostsOnResolve 1'));
      // The native seam splits the port and registers the host.
      final svc = _kt('XrayVpnService.kt');
      expect(svc, contains('val dnsHost = dns.substringBefore(":")'));
      expect(svc, contains('.addDnsServer(dnsHost)'));
    });
  });

  group('H-5 Tor EngineClaim + re-earned _proven', () {
    test('TOR constant + claim/release/stopEngine sites (source locks)', () {
      final claim = _kt('EngineClaim.kt');
      expect(claim, contains('const val TOR = "tor"'));
      expect(claim, contains('TOR -> TorCore.stop(context)'));
      final tor = _kt('TorCore.kt');
      expect(tor, contains('EngineClaim.claim(this, EngineClaim.TOR)'));
      expect('EngineClaim.release(this, EngineClaim.TOR)'.allMatches(tor).length,
          greaterThanOrEqualTo(2));
    });

    test('BEHAVIOUR: load() re-earns _proven via the data proof', () async {
      // A live session at bootstrap 100 whose proof PASSES
      // restores Connected; the proof is the seam, so swap
      // it — the platform state read cannot run host-side,
      // so this half is a source lock on load()'s shape…
      final controller = _dart('lib/tor/tor_controller.dart');
      final load = _region(controller, 'Future<void> load() async', 'bool get loaded');
      expect(load, contains('_state.bootstrap >= 100'));
      expect(load, contains('_proven = await dataProof(_state.socksPort)'));
      expect(load, contains('_proven = false;'));
      // …and a behaviour check that Connected still requires
      // the proof flag (never stored state alone).
      final c = TorController();
      c.debugSetState(
        const TorState(running: true, bootstrap: 100, socksPort: 41001),
        proven: false,
      );
      expect(c.connected, isFalse);
      c.debugSetState(
        const TorState(running: true, bootstrap: 100, socksPort: 41001),
        proven: true,
      );
      expect(c.connected, isTrue);
    });
  });

  group('H-1 mim honesty (source locks)', () {
    test('mim absent from every selectable protocol list', () {
      final pages = _dart('lib/ui/ember/aether_pages.dart');
      expect(pages, isNot(contains("'gool', 'mim'")));
      expect(pages, isNot(contains('MasqueInMasque')));
      final warpSettings = _dart('lib/ui/ember/warp_settings_page.dart');
      expect(warpSettings, isNot(contains("('mim',")));
      // A stored mim displays/selects as MASQUE.
      expect(pages,
          contains("current: o.protocol == 'mim' ? 'masque' : o.protocol"));
    });
  });

  group('M-1/M-2/M-3/M-7 warp driver discipline (source locks)', () {
    test('M-1: gool judges before finish and stops its job on ready failure', () {
      final jc = _kt('WarpJniCore.kt');
      final gool = _region(
        jc,
        'if (settings.protocol == "gool")',
        'val opened = openIdentityLocked',
      );
      expect(gool, contains('val verdict = judge()'));
      expect(gool.indexOf('judge()'),
          lessThan(gool.indexOf('finishBringUp(settings, gen)')));
      final readyFail = _region(gool, 'if (readyError != null)', 'server = settings.pinnedPeer');
      expect(readyFail, contains('WarpNativeCore.stopTunnel(job)'));
    });

    test('M-2: identity check-and-open is fully inside the lock', () {
      final jc = _kt('WarpJniCore.kt');
      final open = _region(jc, 'private fun openIdentityLocked(', '// ── settings');
      expect(open, contains('synchronized(lock) {'));
      expect(open.indexOf('synchronized(lock) {'),
          lessThan(open.indexOf('identity?.let')));
      expect(open, contains('identity = opened.value'));
      // No misleading name survives: teardown() is the name.
      expect(jc, contains('private fun teardown()'));
      expect(jc, isNot(contains('private fun teardownLocked()')));
    });

    test('M-3: the excluded set is passed into the scan', () {
      final jc = _kt('WarpJniCore.kt');
      expect(jc, contains('identity, settings, excluded,'));
      final nc = _kt('WarpNativeCore.kt');
      expect(nc, contains('WarpPayloads.scan(settings, excluded)'));
    });

    test('M-7: monitor is joined on teardown and captures its job', () {
      final jc = _kt('WarpJniCore.kt');
      expect(jc, contains('monitor.join(MONITOR_JOIN_MS)'));
      final monitor = _region(jc, 'private fun startMonitor()', '// ── stop / state');
      expect(monitor, contains('val stillMine'));
      expect(monitor, contains('if (!stillMine) break'));
    });

    test('L-2: per-slot core log sink', () {
      final nc = _kt('WarpNativeCore.kt');
      expect(nc, contains('fun setSink(slot: String, sink: (String) -> Unit)'));
      expect(nc, isNot(contains('var sink: ((String) -> Unit)? = null')));
      final jc = _kt('WarpJniCore.kt');
      expect(jc, contains('WarpCoreLog.setSink(id)'));
    });

    test('L-3: recorded winner orders the fresh scan results', () {
      final jc = _kt('WarpJniCore.kt');
      expect(jc, contains('val recordedWinner = winnerPeer?.trim().orEmpty()'));
      expect(jc, contains('candidates.indexOfFirst { it.socket == recordedWinner }'));
      final platform = _dart('lib/aether/aether_platform.dart');
      expect(platform, contains("'winnerPeer': winnerPeer"));
      final controller = _dart('lib/aether/aether_controller.dart');
      expect(controller, contains('_wgMemory.winnerFor('));
      expect(controller, contains('winnerPeer: _recordedWinnerPeer'));
    });
  });

  group('M-5 tor log redaction (source lock, Kotlin layer)', () {
    test('guard identifiers are masked before lines enter state.json', () {
      // Fixture the patterns were written against (a
      // realistic guard-naming tor notice):
      //   NOTICE Bootstrapped 85%: guard 185.220.101.4:443
      //   fingerprint 7EA6EAD6FD83083C538F44038BBFA077587DD755
      // The Kotlin redactor must carry an IPv4 pattern, an
      // IPv6 pattern and a 40-hex fingerprint pattern, and
      // the host's ring() must apply it to EVERY line (the
      // ring is the only road into state.json's log field).
      final tor = _kt('TorCore.kt');
      expect(tor, contains('object TorLogRedact'));
      expect(tor, contains('[fingerprint]'));
      expect(tor, contains('[address]'));
      final ring = _region(tor, 'private fun ring(line: String)', 'private fun startMonitor()');
      expect(ring, contains('TorLogRedact.mask(line)'));
    });
  });
}
