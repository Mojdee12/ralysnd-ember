// Build 2172 — regression locks for the Freeport warp core
// (JNI) swap behind the WARP / MASQUE faces.
//
// The payload/env/CLI assembly lives in Kotlin
// (WarpPayloads.kt), so — as with the Kotlin items in the
// 2171 locks — the wire contracts are pinned at the source
// level, byte-for-byte where the core parses free-form text
// and silently defaults on mismatch. The binaries themselves
// are pinned by exact size (pre-flight pf2172/warp/RESULT.md
// verified the sha256 of these exact bytes). The JNI export
// 1:1 check lives in engine-provenance/warp/
// check-jni-exports.sh (host readelf/nm, run by the worker).

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

String _read(String path) => File(path).readAsStringSync();

const _kt = 'android/app/src/main/kotlin/com/ralysnd/ember';
const _jniLibs = 'android/app/src/main/jniLibs';

void main() {
  group('Build 2172 — manifest + binaries', () {
    test('pubspec is build 2172', () {
      expect(_read('pubspec.yaml'), contains('version: 2.2.0+2172'));
    });

    test('libwarp.so is the pre-flight-verified Freeport binary', () {
      // pf2172/warp/RESULT.md §1: arm64 10,623,848 B
      // (sha256 2bc8fe0d81b5e98b…), v7a 7,102,328 B
      // (sha256 87edd9f5643e371b…).
      expect(File('$_jniLibs/arm64-v8a/libwarp.so').lengthSync(), 10623848);
      expect(File('$_jniLibs/armeabi-v7a/libwarp.so').lengthSync(), 7102328);
    });

    test('libaether.so is gone from both phone ABIs', () {
      expect(File('$_jniLibs/arm64-v8a/libaether.so').existsSync(), isFalse);
      expect(File('$_jniLibs/armeabi-v7a/libaether.so').existsSync(), isFalse);
    });

    test('the retargeted JNI shim is present for both ABIs', () {
      expect(File('$_jniLibs/arm64-v8a/libwarp_jni.so').existsSync(), isTrue);
      expect(File('$_jniLibs/armeabi-v7a/libwarp_jni.so').existsSync(), isTrue);
    });

    test('EmberWarp (the chain engine) is untouched', () {
      expect(File('$_jniLibs/arm64-v8a/libemberwarp.so').existsSync(), isTrue);
      expect(File('$_kt/EmberWarpCore.kt').existsSync(), isTrue);
    });

    test('the subprocess driver is deleted; the JNI driver exists', () {
      expect(File('$_kt/AetherCore.kt').existsSync(), isFalse);
      expect(File('$_kt/WarpJniCore.kt').existsSync(), isTrue);
      expect(File('$_kt/WarpNativeCore.kt').existsSync(), isTrue);
      expect(File('$_kt/WarpPayloads.kt').existsSync(), isTrue);
      expect(File('$_kt/WarpSocksProbe.kt').existsSync(), isTrue);
    });
  });

  group('Wire vocabulary — scan modes (WarpPayloads.scanWire)', () {
    final src = _read('$_kt/WarpPayloads.kt');

    test('Ember modes map 1:1 onto the core vocabulary', () {
      for (final mode in [
        'turbo',
        'balanced',
        'thorough',
        'stealth',
        'ironclad',
      ]) {
        expect(src, contains('"$mode" -> "$mode"'),
            reason: 'scan mode $mode must reach the core verbatim');
      }
      // The patched core modes pass through.
      expect(src, contains('"swift" -> "swift"'));
      expect(src, contains('"smart" -> "smart"'));
      // Unknown lands on the balanced default class.
      expect(src, contains('else -> "balanced"'));
    });

    test('gool downgrades a swift scan to balanced', () {
      expect(
        src,
        contains(
          'if (protocol == "gool" && wire == "swift") "balanced" else wire',
        ),
      );
    });

    test('transports are the core two-member vocabulary', () {
      expect(src, contains('"wg", "gool" -> "wg"'));
      expect(src, contains('else -> "masque"'));
    });

    test('ip versions map to the IpScan wire strings', () {
      expect(src, contains('"v6" -> "6"'));
      expect(src, contains('"both" -> "dual"'));
      expect(src, contains('else -> "4"'));
    });

    test('noize defaults are the Freeport per-transport profiles', () {
      expect(src, contains('protocol == "gool" -> "balanced"'));
      expect(src, contains('transport == "wg" -> "amnezia"'));
      expect(src, contains('else -> "firewall"'));
    });
  });

  group('Payload JSON (ffi.rs field contract)', () {
    final src = _read('$_kt/WarpPayloads.kt');

    test('open payload is {path, transport}', () {
      final open = src.substring(src.indexOf('fun open('));
      expect(open, contains('.put("path", path)'));
      expect(open, contains('.put("transport", transport)'));
    });

    test('scan payload carries transport/mode/ip/profile/ech', () {
      final scan = src.substring(
        src.indexOf('fun scan('),
        src.indexOf('fun tunnel('),
      );
      expect(scan, contains('.put("transport", settings.transport)'));
      expect(scan, contains('.put("mode", settings.scanMode)'));
      expect(scan, contains('.put("ip", settings.ipVersion)'));
      expect(scan, contains('.put("profile", settings.noize)'));
      expect(scan, contains('.put("ech", settings.fetchEch && !settings.isTcp)'));
      // A pinned peer narrows the candidate ports to its own.
      expect(scan, contains('payload.put("ports", JSONArray().put(pinned.second))'));
      expect(scan, contains('payload.put("excluded", JSONArray(excluded.toList()))'));
    });

    test('tunnel payload for a masque/wg profile', () {
      final tunnel = src.substring(
        src.indexOf('fun tunnel('),
        src.indexOf('fun environment('),
      );
      expect(tunnel, contains('.put("peer", endpoint.socket)'));
      expect(tunnel, contains('.put("transport", settings.transport)'));
      expect(tunnel, contains('.put("socks", "127.0.0.1:\${settings.socksPort}")'));
      expect(tunnel, contains('.put("profile", settings.noize)'));
      expect(tunnel, contains('.put("keepalive", settings.keepaliveSeconds)'));
      expect(tunnel, contains('.put("ech", settings.fetchEch && !settings.isTcp)'));
      // Packet mode is NOT adopted in 2172 (SOCKS TUN seam).
      expect(tunnel, contains('.put("packet", false)'));
    });
  });

  group('Environment map (CorePayloads.environment)', () {
    final src = _read('$_kt/WarpPayloads.kt');
    late final String env;
    setUpAll(() {
      env = src.substring(
        src.indexOf('fun environment('),
        src.indexOf('fun coreArguments('),
      );
    });

    test('quick reconnect is always off — fresh scan every connect', () {
      expect(env, contains('put("WARP_QUICK_RECONNECT", "0")'));
    });

    test('QUIC inside the tunnel is always blocked', () {
      expect(env, contains('put("WARP_BLOCK_QUIC", "1")'));
    });

    test('the H2 switch is written both ways every session', () {
      expect(env, contains('put("WARP_MASQUE_HTTP2", if (settings.isTcp) "1" else "0")'));
      expect(
        env,
        contains(
          'put("WARP_MASQUE_H2_FRAGMENT", if (settings.isTcp && settings.fragmentEnabled) "1" else "0")',
        ),
      );
    });

    test('the session switches ride along', () {
      expect(env, contains('put("WARP_PROTOCOL", settings.transport)'));
      expect(env, contains('put("WARP_SCAN", settings.scanMode)'));
      expect(env, contains('put("WARP_NOIZE", settings.noize)'));
      expect(env, contains('put("WARP_IP", settings.ipVersion)'));
      expect(env, contains('put("WARP_PEER", settings.pinnedPeer.trim())'));
    });
  });

  group('Gool warp_core_start argument array (exact strings)', () {
    final src = _read('$_kt/WarpPayloads.kt');

    test('gool is expressed ONLY via --gool-classic', () {
      expect(src, contains('"gool" -> listOf("--gool-classic")'));
      // The step API never carries gool: its transport is wg.
      expect(src, contains('"wg", "gool" -> "wg"'));
    });

    test('the argument array shape and order', () {
      final args = src.substring(src.indexOf('fun coreArguments('));
      expect(args, contains('addAll(protocolArguments(settings.protocol))'));
      expect(args, contains('add("--scan"); add(settings.scanMode)'));
      expect(args, contains('add("--noize"); add(settings.noize)'));
      expect(args, contains('add("--bind"); add("127.0.0.1:\${settings.socksPort}")'));
      expect(args, contains('add("--config"); add("\$configDir/warp.toml")'));
      // Always — the CLI form of the fresh-scan rule.
      expect(args, contains('add("--no-quick-reconnect")'));
      expect(args, contains('add("--peer"); add(settings.pinnedPeer.trim())'));
      // Order: protocol args precede --scan; --no-quick-reconnect
      // precedes the optional --peer.
      expect(
        args.indexOf('addAll(protocolArguments') <
            args.indexOf('add("--scan")'),
        isTrue,
      );
      expect(
        args.indexOf('add("--no-quick-reconnect")') <
            args.indexOf('add("--peer")'),
        isTrue,
      );
    });

    test('keepalive is emitted for non-masque transports only', () {
      final args = src.substring(src.indexOf('fun coreArguments('));
      expect(
        args,
        contains('if (!settings.transport.startsWith("masque"))'),
      );
      expect(args, contains('add("--keepalive"); add(settings.keepaliveSeconds.toString())'));
    });
  });

  group('String-matched core contracts (regression locks)', () {
    test('NO_ECH_KEY is the exact substring of the core line', () {
      final src = _read('$_kt/WarpNativeCore.kt');
      expect(
        src,
        contains('const val NO_ECH_KEY = "there is no ECH key to offer"'),
      );
      // …and the scan path matches it with contains() for the
      // one ECH-off retry.
      expect(src, contains('first.message.contains(NO_ECH_KEY)'));
    });

    test('the connect-ip REFUSED regex is pinned verbatim', () {
      final src = _read('$_kt/WarpJniCore.kt');
      expect(
        src,
        contains('Regex("connect-ip status:? [45]\\\\d\\\\d")'),
      );
      // The pattern itself: matches the core producers'
      // shapes ("connect-ip status: 403", "h2 connect-ip
      // status 451"), not 2xx/3xx.
      final refused = RegExp(r'connect-ip status:? [45]\d\d');
      expect(refused.hasMatch('[h2] connect-ip status: 403'), isTrue);
      expect(refused.hasMatch('connect-ip status 451'), isTrue);
      expect(refused.hasMatch('connect-ip status: 200'), isFalse);
    });

    test('job-state vocabulary is running/done', () {
      final src = _read('$_kt/WarpNativeCore.kt');
      expect(src, contains('reply.optString("state") == "running"'));
      expect(src, contains('polled.optString("state") == "done"'));
      // Jobs are freed in a finally block (freeing cancels).
      expect(src, contains('} finally {'));
      expect(src, contains('nativeJobFree(id)'));
    });

    test('runJob polls with the 40 -> 250 ms backoff', () {
      final src = _read('$_kt/WarpNativeCore.kt');
      expect(src, contains('var interval = 40L'));
      expect(src, contains('interval = (interval * 3 / 2).coerceAtMost(250)'));
    });
  });

  group('Driver behaviours (plan §1.4)', () {
    final src = _read('$_kt/WarpJniCore.kt');

    test('lastconn files are deleted before every attempt', () {
      expect(src, contains('it.name.contains("lastconn")'));
      expect(src, contains('fun clearGatewayCache'));
      // PIN UPDATED (2172, F-1 / H-2): the deletion moved
      // to the HEAD of bringUp — the one funnel every
      // attempt (both slots, all transports, cached-identity
      // reconnects included) passes through. The old shape
      // (identity-open path + gool branch, ≥2 sites) was
      // exactly the H-2 gap: the cached-identity early
      // return skipped it on every reconnect.
      expect(
        'clearGatewayCache(context)'.allMatches(src).length,
        greaterThanOrEqualTo(1),
      );
      final bringUp = src.substring(
        src.indexOf('private fun bringUp('),
        src.indexOf('private fun finishBringUp'),
      );
      final head = bringUp.substring(
        0,
        bringUp.indexOf('if (settings.protocol == "gool")'),
      );
      expect(head, contains('clearGatewayCache(context)'));
    });

    test('identity lives under noBackupFilesDir', () {
      expect(src, contains('File(context.noBackupFilesDir, "warp-jni/\$dirName")'));
    });

    test('slots keep their SOCKS ports', () {
      expect(src, contains('WarpJniSlot("cfwarp", 20870, "cfwarp")'));
      expect(src, contains('WarpJniSlot("masque", 20810, "masque")'));
    });

    test('stop cancels/frees the job and waits for the port', () {
      final native = _read('$_kt/WarpNativeCore.kt');
      final stop = native.substring(native.indexOf('fun stopTunnel('));
      expect(stop, contains('nativeJobCancel(job)'));
      expect(stop, contains('nativeJobFree(job)'));
      expect(src, contains('WarpNativeCore.awaitProxyClosed(socksPort, PORT_RELEASE_MS)'));
    });

    test('the tunnel job is polled while running (1 s)', () {
      expect(src, contains('Thread.sleep(1_000)'));
      expect(src, contains('WarpNativeCore.pollJob(job)'));
    });

    test('proxy-ready is a granted CONNECT (SocksProbe), not a listener', () {
      final probe = _read('$_kt/WarpSocksProbe.kt');
      expect(probe, contains('const val HOST = "www.cloudflare.com"'));
      expect(probe, contains('reply[1] == 0x00.toByte()'));
      final native = _read('$_kt/WarpNativeCore.kt');
      expect(native, contains('WarpSocksProbe.carries('));
    });

    test('a missing core fails honestly (x86/x86_64)', () {
      expect(src, contains('if (!WarpNativeCore.loaded)'));
      expect(src, contains('the warp core is missing on this device'));
    });
  });

  group('Channel surface preserved (MainActivity app/android)', () {
    final main = _read('$_kt/MainActivity.kt');
    final driver = _read('$_kt/WarpJniCore.kt');

    test('all eight aether* methods still exist with their names', () {
      for (final m in [
        'aetherStart',
        'aetherConnectMasque',
        'aetherStop',
        'aetherState',
        'aetherEnsureIdentity',
        'aetherResetIdentity',
        'aetherTrace',
        'aetherDataProbe',
      ]) {
        expect(main, contains('"$m" ->'), reason: 'channel method $m');
      }
    });

    test('the state map keys are the standing contract', () {
      final state = driver.substring(driver.indexOf('fun state('));
      for (final key in [
        'engine',
        'running',
        'stage',
        'stageLabel',
        'connected',
        'dataPlaneStale',
        'scanCycleFailed',
        'server',
        'rtt',
        'profile',
        'socksPort',
        'sinceMs',
        'error',
        'identity',
        'engineValidated',
        'identityRefused',
        'probeTopReason',
        'traceError',
        'log',
      ]) {
        expect(state, contains('"$key" to'), reason: 'state key $key');
      }
    });

    test('the dataProbe result keys are the standing contract', () {
      for (final key in [
        'ok',
        'detail',
        'ms',
        'viaEngineValidation',
        'viaCounterCorroboration',
        'failureKind',
        'probedEndpoint',
      ]) {
        expect(driver, contains('"$key" to'), reason: 'dataProbe key $key');
      }
    });

    test('XrayVpnService supervision reads the new driver', () {
      final svc = _read('$_kt/XrayVpnService.kt');
      expect(svc, contains('WarpJniCore.slot(engine)'));
      expect(svc, contains('WarpJniCore.slot(sessionSocksEngine).stop()'));
    });
  });

  group('Fresh scan every connect (Dart side, plan §1.4.3)', () {
    test('the remembered winner no longer pins the attempt', () {
      final c = _read('lib/aether/aether_controller.dart');
      expect(c.contains('copyWith(peer: winner)'), isFalse,
          reason: 'a winner pin would skip the fresh scan');
      expect(c, contains('Build 2172 (plan §1.4.3)'));
      // The demotion ledger still records proofs/refusals.
      expect(c, contains('_recordWgProof'));
      expect(c, contains('_recordWgRefusal'));
    });
  });
}
