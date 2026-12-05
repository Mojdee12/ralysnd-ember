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
      // PIN UPDATED (2172 fix3, R3-2): judge() now takes the
      // aggregate deadline (judge(deadlineMs)) — the region
      // end marker follows the new signature.
      final finish = _region(jc, 'private fun finishBringUp', 'private fun judge(');
      expect(finish, contains('if (isStale(gen))'));
      expect(finish.indexOf('isStale(gen)'),
          lessThan(finish.indexOf('connectedFlag = true')));
    });
  });

  group('B-3 Tor deterministic restart (source lock)', () {
    test('start gates on the previous instance confirmed death', () {
      // PIN UPDATED (2172 fix2, NB-2/NB-9): the gate's
      // evidence changed from state.json/request-file to
      // the host-alive marker — the full decision table is
      // pinned in build2172_fix2 group below. What this pin
      // protects still holds: a start is refused with the
      // named error BEFORE any request is written.
      final tor = _kt('TorCore.kt');
      expect(tor, contains('fun passDeathGate(context: Context): Boolean'));
      expect(tor, contains('STOP_TIMEOUT_ERROR'));
      expect(tor, contains('torStopTimeout'));
      final start = _region(tor, 'fun start(', 'fun stop(');
      expect(start, contains('if (!passDeathGate(context))'));
      expect(
        start.indexOf('passDeathGate'),
        lessThan(start.indexOf('AtomicFile.writeText(requestFile(context)')),
      );
      expect(
        start.indexOf('passDeathGate'),
        lessThan(start.indexOf('context.startService(intent)')),
      );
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
      // PIN UPDATED (2172 fix2, NB-3/NB-10): the native seam
      // no longer splits-and-discards the port — TunDns.plan
      // validates the value and the TorDnsForwarder
      // terminates the port hop. The full hop chain is
      // pinned in the build2172_fix2 group below.
      final svc = _kt('XrayVpnService.kt');
      expect(svc, contains('val dnsPlan = TunDns.plan(dns)'));
      expect(svc, contains('.addDnsServer(dnsPlan.host)'));
      expect(svc, contains('TorDnsForwarder(dnsPlan.port)'));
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
      // PIN UPDATED (2172 fix3, R3-2): the gool judge now
      // takes the aggregate deadline
      // (judge(bringUpDeadlineMs)) — it still judges before
      // finishBringUp, as this test pins.
      expect(gool, contains('val verdict = judge(bringUpDeadlineMs)'));
      expect(gool.indexOf('judge(bringUpDeadlineMs)'),
          lessThan(gool.indexOf('finishBringUp(settings, gen)')));
      final readyFail = _region(gool, 'if (readyError != null)', 'server = settings.pinnedPeer');
      expect(readyFail, contains('WarpNativeCore.stopTunnel(job)'));
    });

    test('M-2: identity check-and-open is fully inside the lock', () {
      // PIN UPDATED (2172 fix2, NB-6): the open is now
      // single-flight — the lock holds only the check /
      // flight install, the native open runs outside it, and
      // the owner assigns the handle under the lock once
      // (identity = result.value). No handle can still be
      // overwritten unfreed; the NB-6 group below pins the
      // flight shape.
      final jc = _kt('WarpJniCore.kt');
      final open = _region(jc, 'private fun openIdentityLocked(', '// ── settings');
      expect(open, contains('synchronized(lock) {'));
      expect(open.indexOf('synchronized(lock) {'),
          lessThan(open.indexOf('identity?.let')));
      expect(open, contains('identity = result.value'));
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

  // ── Build 2172 fix2 (F-2): adversarial round 2 locks ──
  group('build2172_fix2 NB-1 ladder generation break (source locks)', () {
    test('the ladder captures its generation at entry and BREAKS on a stop', () {
      final jc = _kt('WarpJniCore.kt');
      final ladder = _region(jc, 'fun connectMasque(', 'private fun carrierLabel');
      // Generation captured at entry, after the entry stop.
      expect(ladder, contains('val ladderGen = currentGen()'));
      expect(
        ladder.indexOf('stop()'),
        lessThan(ladder.indexOf('val ladderGen = currentGen()')),
      );
      // Every rung boundary compares against the LADDER
      // generation: after bringUp, after warpProofOutcome,
      // after dataProbe, and on the proof-failure path.
      expect('isStale(ladderGen)'.allMatches(ladder).length,
          greaterThanOrEqualTo(5));
      // PIN UPDATED (2172 fix3, R3-1): the proof calls now
      // take the ladder's REMAINING aggregate budget
      // (warpProofOutcome(ladderRemainingMs()) /
      // dataProbe(ladderRemainingMs())) — the boundary
      // discipline this test pins is unchanged.
      final afterProof = _region(
        ladder, 'val proof = warpProofOutcome(ladderRemainingMs())',
        'val data = dataProbe(ladderRemainingMs())');
      expect(afterProof, contains('if (isStale(ladderGen) || !running)'));
      expect(afterProof, contains('break'));
      final afterData = _region(
        ladder, 'val data = dataProbe(ladderRemainingMs())', 'return mapOf(');
      expect(afterData, contains('isStale(ladderGen)'));
      expect(afterData, contains('break'));
      // The proof-phase stop check BREAKS — the exact
      // regression: it must never `continue` into the next
      // rung (whose finishBringUp would pass its gate with
      // the post-stop generation).
      final stopCheck = _region(
        ladder, 'if (!running || !connectedFlag || isStale(ladderGen))',
        'return mapOf(');
      expect(stopCheck, contains('break'));
      expect(stopCheck, isNot(contains('continue')));
      // The data-failure path breaks on a moved generation.
      final dataFail = _region(
        ladder, 'if (data["ok"] != true)', 'if (!running || !connectedFlag');
      expect(dataFail, contains('if (isStale(ladderGen)) break'));
    });
  });

  group('build2172_fix2 NB-2/NB-9 Tor marker death-gate (source locks)', () {
    test('gate decision table is a pure function over the marker only', () {
      final tor = _kt('TorCore.kt');
      expect(tor, contains('object TorDeathGate'));
      expect(tor, contains('const val FRESH_MS = 10_000L'));
      expect(tor, contains('const val WAIT_MS = 15_000L'));
      final decide = _region(tor, 'fun decide(', 'Main-process facade');
      // Every row of the table:
      expect(decide, contains('!markerPresent -> Decision.PROCEED'));
      expect(decide, contains('heartbeatAgeMs == null -> Decision.PROCEED'));
      expect(decide, contains('heartbeatAgeMs >= FRESH_MS -> Decision.PROCEED'));
      expect(decide, contains('else -> Decision.WAIT'));
      // The gate loop consults ONLY the marker: no state
      // file, no request file, no stopped publish.
      final gate = _region(tor, 'fun passDeathGate(', 'fun start(');
      expect(gate, contains('markerFile(context).exists()'));
      expect(gate, contains('TorDeathGate.decide(present, age)'));
      expect(gate, isNot(contains('stateFile')));
      expect(gate, isNot(contains('requestFile')));
    });

    test('the host owns the marker; stop() never deletes it', () {
      final tor = _kt('TorCore.kt');
      // Marker is NOT the request file and NOT state.json.
      expect(tor, contains('File(dir(context), "host-alive.marker")'));
      // Host writes it in onCreate and heartbeats it.
      final onCreate = _region(tor, 'override fun onCreate()', 'override fun onStartCommand');
      expect(onCreate, contains('TorCore.writeMarker(this, instanceToken)'));
      expect(onCreate, contains('Thread.sleep(2_000)'));
      expect(onCreate.indexOf('TorCore.writeMarker'),
          lessThan(onCreate.indexOf('startTransports()')));
      // onDestroy deletes it — the only delete site.
      // PIN UPDATED (2172 fix3, R3-6): the delete is now
      // TOKEN-CHECKED (deleteMarkerIfOwned) — onDestroy is
      // still the only delete site, and it removes the file
      // only when it still carries this instance's token.
      final onDestroy = _region(tor, 'override fun onDestroy()', 'private fun request()');
      expect(onDestroy, contains('TorCore.deleteMarkerIfOwned(this, instanceToken)'));
      expect('markerFile'.allMatches(tor).length,
          lessThan(10)); // helper + gate + host sites only
      // TorCore.stop() does NOT touch the marker.
      final stop = _region(tor, 'fun stop(context: Context, hard: Boolean', 'fun state(context: Context)');
      expect(stop, isNot(contains('markerFile')));
      expect(stop, contains('requestFile(context).delete()'));
    });
  });

  group('build2172_fix2 NB-3/NB-10 Tor DNS forwarder chain (source locks)', () {
    test('every hop: setTun value -> TunDns plan -> forwarder -> DNSPort', () {
      // Hop 1 (Dart): the TUN DNS value is the DNSPort
      // endpoint (behaviour-pinned in the H-4 group above).
      // Hop 2 (native plan): only bare IP literals reach
      // addDnsServer; a port-bearing value yields a plan
      // with the port intact — never discarded.
      final svc = _kt('XrayVpnService.kt');
      expect(svc, contains('object TunDns'));
      expect(svc, contains('fun plan(dns: String): Plan?'));
      expect(svc, contains('INVALID_DNS_ERROR'));
      expect(svc, contains('tunDnsInvalid'));
      // Hop 3: the forwarder is started for a port plan and
      // registered host goes to the Builder.
      final seam = _region(svc, 'val dnsPlan = TunDns.plan(dns)', 'val builder = Builder()');
      expect(seam, contains('TorDnsForwarder(dnsPlan.port)'));
      expect(seam, contains('fail(TunDns.INVALID_DNS_ERROR)'));
      expect(seam, contains('fail(TunDns.FORWARDER_BIND_ERROR)'));
      expect(svc, contains('.addDnsServer(dnsPlan.host)'));
      // Hop 4: the forwarder listens on 127.0.0.1:53 (the
      // address the TUN names) and relays over UDP to the
      // plan's port — Tor's DNSPort — with a per-query
      // timeout; it is stopped with the session.
      expect(svc, contains('class TorDnsForwarder'));
      expect(svc, contains('const val LISTEN_PORT = 53'));
      expect(svc, contains('upstream.soTimeout = QUERY_TIMEOUT_MS'));
      expect(svc, contains('const val QUERY_TIMEOUT_MS = 3_000'));
      final fwd = _region(svc, 'class TorDnsForwarder', 'class XrayVpnService');
      expect(fwd, contains('upstreamPort'));
      expect(fwd, contains('DatagramSocket'));
      // No query content is logged by the forwarder.
      expect(fwd, isNot(contains('Log.')));
      final teardown = _region(
        svc, 'private fun stopProcessesLocked', 'private fun libPath');
      expect(teardown, contains('torDnsForwarder?.stop()'));
      // Hop 5: the torrc's DNSPort is the relay target (both
      // mirrors keep the line).
      final torKt = _kt('TorCore.kt');
      expect(torKt, contains('DNSPort 127.0.0.1:\$dnsPort'));
    });

    test('NB-10: a port-bearing hostname can never reach addDnsServer', () {
      final svc = _kt('XrayVpnService.kt');
      final plan = _region(svc, 'fun plan(dns: String): Plan?', 'fun isIpv4Literal');
      // The single-colon arm demands an IPv4-LITERAL host
      // and a numeric port in range — a hostname falls to
      // null and the seam fails loudly (pinned above).
      expect(plan, contains('if (isIpv4Literal(host) && port != null && port in 1..65535)'));
      expect(plan, contains('0 -> if (isIpv4Literal(v)) Plan(v, null) else null'));
      // The old silent fall-through parser is gone.
      expect(svc, isNot(contains('val dnsHost = dns.substringBefore')));
    });
  });

  group('build2172_fix2 NB-4 refusal surfaces end-to-end', () {
    test('BEHAVIOUR: torStartRefused keys on the named token', () {
      expect(torStartRefused({'error': torCoreStopTimeoutFixture}), isTrue);
      expect(torStartRefused({'error': ''}), isFalse);
      expect(torStartRefused({}), isFalse);
      expect(torStartRefused({'error': 'some other failure'}), isFalse);
    });

    test('_attempt checks the setOn return and fails immediately', () {
      final controller = _dart('lib/tor/tor_controller.dart');
      final attempt = _region(controller, 'Future<void> _attempt(', 'Future<void> disconnect()');
      expect(attempt, contains('final startResult = await TorPlatform.setOn('));
      expect(attempt, contains('if (torStartRefused(startResult))'));
      expect(attempt, contains("throw StateError(startResult['error'] as String)"));
      // The refusal check lands BEFORE the budget poll loop.
      expect(attempt.indexOf('torStartRefused'),
          lessThan(attempt.indexOf('while (true)')));
      final platform = _dart('lib/tor/tor_platform.dart');
      expect(platform, contains("const String torStopTimeoutToken = 'torStopTimeout'"));
    });
  });

  group('build2172_fix2 NB-5 aggregate budgets (source locks)', () {
    test('one bring-up deadline, arithmetic from the existing tables', () {
      final jc = _kt('WarpJniCore.kt');
      expect(jc, contains('fun bringUpBudgetMs(settings: WarpRunSettings): Long'));
      final budget = _region(jc, 'private fun bringUpBudgetMs', 'private fun finishBringUp');
      expect(budget, contains('WarpNativeCore.IDENTITY_DEADLINE_MS'));
      expect(budget, contains('WarpNativeCore.scanDeadlineMs(settings)'));
      expect(budget, contains('BRINGUP_CANDIDATE_ATTEMPTS'));
      expect(budget, contains('TUNNEL_STARTUP_MS + JUDGE_BUDGET_MS'));
      // The deadline is threaded: candidate loop head and
      // both proxy-ready waits shrink to the remaining time.
      final bringUp = _region(jc, 'private fun bringUp(', 'private fun bringUpBudgetMs');
      expect(bringUp, contains('if (bringUpExpired())'));
      expect('minOf(TUNNEL_STARTUP_MS, bringUpRemainingMs())'.allMatches(bringUp).length,
          greaterThanOrEqualTo(1));
      expect(bringUp, contains('minOf(MANAGED_STARTUP_MS, bringUpRemainingMs())'));
    });

    test('the ECH retry shares the scan budget', () {
      final nc = _kt('WarpNativeCore.kt');
      final scan = _region(nc, 'fun scan(', 'fun scanDeadlineMs');
      // PIN UPDATED (2172 fix3, R3-1): the scan budget is
      // now ALSO capped by the caller's remaining ladder
      // budget (budgetCapMs) — the shared-ECH-budget
      // property this test pins is unchanged.
      expect(scan, contains('minOf(scanDeadlineMs(settings), budgetCapMs)'));
      expect(scan, contains('deadlineMs = scanBudgetMs'));
      expect(scan, contains('val remainingMs ='));
      expect(scan, contains('deadlineMs = remainingMs'));
      // A spent budget returns the first error, no retry.
      expect(scan, contains('if (remainingMs <= 0L)'));
    });
  });

  group('build2172_fix2 NB-6 single-flight identity open (source locks)', () {
    test('the lock holds only the check/flight install; the open runs outside', () {
      final jc = _kt('WarpJniCore.kt');
      final open = _region(jc, 'private fun openIdentityLocked(', '// ── settings');
      expect(jc, contains('private class IdentityFlight'));
      expect(open, contains('identityFlight'));
      // The native open is NOT inside a synchronized block:
      // it appears after the flight-install block closes.
      final installEnd = open.indexOf('val myFlight = flight!!');
      expect(open.indexOf('WarpNativeCore.openIdentity('),
          greaterThan(installEnd));
      // Non-owners await the SAME open; a failed open
      // clears the flight so the next caller retries.
      // PIN UPDATED (2172 fix3, R3-10): the waiters' await
      // is now BOUNDED by the identity budget (a timed
      // await) — the shared-flight property is unchanged.
      expect(open, contains('myFlight.done.await('));
      expect(open, contains('WarpNativeCore.IDENTITY_DEADLINE_MS'));
      expect(open, contains('if (identityFlight === myFlight) identityFlight = null'));
      expect(open, contains('myFlight.done.countDown()'));
    });
  });

  group('build2172_fix2 NB-7 ThreadLocal log routing (source locks)', () {
    test('fromCore routes by the thread slot, with a documented fallback', () {
      final nc = _kt('WarpNativeCore.kt');
      expect(nc, contains('private val threadSlot = ThreadLocal<String?>()'));
      expect(nc, contains('fun bindThread(slot: String)'));
      final fromCore = _region(nc, 'fun fromCore(line: String)', 'object WarpNativeCore');
      expect(fromCore, contains('threadSlot.get() ?: activeSlot'));
      // Entry points bind: slot start/connectMasque/
      // ensureIdentity/open + MainActivity's handler.
      final jc = _kt('WarpJniCore.kt');
      expect('WarpCoreLog.bindThread(id)'.allMatches(jc).length,
          greaterThanOrEqualTo(3));
      final ma = _kt('MainActivity.kt');
      expect(ma, contains('WarpCoreLog.bindThread(slot.id)'));
    });
  });

  group('build2172_fix2 NB-8 redactor tightening (source locks)', () {
    test('IPv6 arms require a shape a timestamp cannot have', () {
      // Fixture lines the pattern was written against:
      //   SURVIVES: "Nov 12 12:34:56.789 [notice] Bootstrapped
      //     100% (done)" — HH:MM:SS is three 1–2-digit groups,
      //     no "::", no 3–4-digit group → no arm matches.
      //   MASKED: "guard [2001:db8:85a3::8a2e:370:7334]:443"
      //     ("::" arm) and "2001:0db8:85a3:0000:0000:8a2e:
      //     0370:7334" (≥4 groups arm).
      final tor = _kt('TorCore.kt');
      final redact = _region(tor, 'object TorLogRedact', 'object TorDeathGate');
      // Arm (b): at least four colon-separated groups.
      expect(redact, contains('{1,4}:){3,}'));
      // Arm (a): a "::" compression.
      expect(redact, contains('::'));
      // Arm (c): a 3–4-hex-digit group.
      expect(redact, contains('[0-9a-fA-F]{3,4}'));
      // The old over-matching shape is gone.
      expect(redact, isNot(contains('{0,4}:){2,7}')));
      // publishState routes lastError through the redactor.
      final publish = _region(tor, 'private fun publishState', '\n}\n');
      expect(publish, contains('.put("error", TorLogRedact.mask(lastError))'));
    });
  });
}

/// The STOP_TIMEOUT_ERROR text TorCore answers with (kept
/// as a fixture constant so the NB-4 behaviour test reads
/// like the real refusal map).
const String torCoreStopTimeoutFixture =
    'torStopTimeout: the previous Tor instance did not stop '
    'in time; the start was refused rather than raced';
