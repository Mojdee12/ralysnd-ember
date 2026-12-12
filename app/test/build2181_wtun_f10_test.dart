/// Build 2181 (F10, W-TUN) — in-place protocol switch without
/// tearing down the tunnel (Windscribe Android 4.4 shape,
/// ADAPTABLE intra-engine only per the delta).
///
/// The mechanism already existed: [XrayController.switchServer]
/// rotates the config through [XrayPlatform.rotateConfig], which
/// respawns ONLY the Xray subprocess — the TUN interface and its
/// bridge stay up, new flows recover on the new core by
/// themselves — and proves traffic afterwards (tunnelCheck +
/// bridge proof, 20 s deadline; a proof failure stamps the
/// session unverified, never verified). What was missing, and
/// this build adds, is the honesty around it:
///   - every refusal/failure of the switch records its real
///     reason ([XrayController.switchFailureReason], journaled
///     in diagnostics and shown on the home card), so a
///     fallback to a full reconnect is never silent;
///   - the notification-rotate fallback in the shell guards
///     on the session generation (a disconnect landing
///     mid-switch must not resurrect the tunnel) and shows
///     the reason before reconnecting;
///   - a cross-engine switch is labelled as the full restart
///     it is (it can never be in-place: each engine owns its
///     lifecycle, there is no unifying connection object).
///
/// The honest limitation, per the delta: the tunnel survives,
/// the flows do not — in-flight flows through the old core die
/// with it; only new flows recover. A true hot-swap (no core
/// restart at all) is impossible with the vendored Xray core:
/// it loads its config at start and offers no API to swap an
/// outbound in a running process, so the TUN-preserving core
/// reconfigure IS the closest honest shape — never presented
/// as a restart-free swap.
///
/// Behaviour tests cover what a stopped controller can reach;
/// the deeper paths are SOURCE-PIN tests in the codebase's
/// established style (cf. build2151_test.dart item C).
library;

import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/config_builder.dart';
import 'package:firefox_vpn/xray/xray_controller.dart';
import 'package:firefox_vpn/xray/xray_models.dart';

String dartSrc(String rel) => File('lib/$rel').readAsStringSync();

Map<String, dynamic> decode(String json) =>
    jsonDecode(json) as Map<String, dynamic>;

String kotlinSrc(String rel) =>
    File('android/app/src/main/kotlin/com/ralysnd/ember/$rel')
        .readAsStringSync();

/// The region of [src] from [startMarker] to [endMarker].
String region(String src, String startMarker, String endMarker) {
  final start = src.indexOf(startMarker);
  final end = src.indexOf(endMarker, start);
  expect(start, isNonNegative, reason: 'missing: $startMarker');
  expect(end, greaterThan(start), reason: 'missing: $endMarker');
  return src.substring(start, end);
}

Profile vless(String id, String address) => Profile(
  id: id,
  protocol: Protocol.vless,
  name: id,
  address: address,
  port: 443,
  uuidOrPassword: '00000000-0000-4000-8000-000000000000',
  security: 'tls',
  sni: address,
);

Profile trojan(String id, String address) => Profile(
  id: id,
  protocol: Protocol.trojan,
  name: id,
  address: address,
  port: 443,
  uuidOrPassword: 'password',
);

/// The address of the first ("proxy") outbound's first server.
String proxyAddress(Map<String, dynamic> config) {
  final outbounds = config['outbounds'] as List<dynamic>;
  final proxy = outbounds.first as Map<String, dynamic>;
  final settings = proxy['settings'] as Map<String, dynamic>;
  final vnext = settings['vnext'] as List<dynamic>? ??
      settings['servers'] as List<dynamic>;
  return (vnext.first as Map<String, dynamic>)['address'] as String;
}

/// The protocol of the first ("proxy") outbound.
String proxyProtocol(Map<String, dynamic> config) {
  final outbounds = config['outbounds'] as List<dynamic>;
  return (outbounds.first as Map<String, dynamic>)['protocol'] as String;
}

/// The port of the inbound tagged [tag] in a tunnel config.
int inboundPort(Map<String, dynamic> config, String tag) {
  final inbounds = config['inbounds'] as List<dynamic>;
  final found = inbounds.firstWhere(
    (e) => (e as Map<String, dynamic>)['tag'] == tag,
    orElse: () => <String, dynamic>{},
  );
  return (found as Map<String, dynamic>)['port'] as int? ?? -1;
}

void main() {
  final ctrl = dartSrc('xray/xray_controller.dart');
  final shell = dartSrc('ui/ember/ember_shell.dart');
  final home = dartSrc('ui/ember/ember_home.dart');

  String switchBody() {
    final start = ctrl.indexOf('Future<bool> switchServer(Profile next, {bool automatic = false})');
    expect(start, greaterThan(0));
    final end = ctrl.indexOf('\n  Future<', start + 10);
    return ctrl.substring(start, end < 0 ? start + 16000 : end);
  }

  group('build 2181 (F10) — the refusal is surfaced, never silent', () {
    test('a stopped tunnel refuses with a reason, and changes nothing', () async {
      final c = XrayController();
      final a = vless('a', 'a.example.com');
      final b = vless('b', 'b.example.com');
      c.profiles = [a, b];
      c.selectedProfileId = 'a';
      expect(c.switchFailureReason, '');
      expect(await c.switchServer(b), isFalse);
      expect(c.selectedProfileId, 'a');
      expect(c.switchingProfileId, isNull);
      // The 2039 contract stands: the success notice stays
      // empty on a refusal — the reason has its own field.
      expect(c.switchNotice, '');
      // The refusal names itself.
      expect(c.switchFailureReason, isNotEmpty);
      expect(c.switchFailureReason, contains('no live session'));
    });

    test('every pre-adoption refusal in switchServer records its reason', () {
      final body = switchBody();
      // 12 refusal sites (busy, not-connectable, sidecar,
      // no-live-session/same-profile, not-seamless, gateway,
      // zapret, Lab automatic stand-down (build 2190),
      // rotate-refused, state-unreadable, core-stopped,
      // pre-adoption error). The helper itself is defined
      // outside this body, so it is not counted here.
      expect('_noteSwitchRefusal('.allMatches(body).length, 12);
      expect(
        body,
        contains('switchFailureReason = \'\';'),
      );
    });

    test('the reason survives the fallback: _switchOrConnect never clears it', () {
      final start = ctrl.indexOf('Future<void> _switchOrConnect(');
      expect(start, greaterThan(0));
      final end = ctrl.indexOf('\n  Future<', start + 10);
      final body = ctrl.substring(start, end < 0 ? start + 3000 : end);
      expect(body, contains('await switchServer(next)'));
      expect(body, contains('await connect()'));
      expect(body, isNot(contains("switchFailureReason = ''")));
    });

    test('the reason survives _stopTunnel but dies on a manual disconnect', () {
      // Neither notice is cleared in _stopTunnel (the
      // fallback connect runs through it), so the reason
      // is still on the home card after the reconnect.
      final stop = region(
        ctrl,
        'Future<void> _stopTunnel() async {',
        '\n  }\n',
      );
      expect(stop, isNot(contains('switchFailureReason')));
      expect(stop, isNot(contains("switchNotice = '';")));
      final disconnect = region(
        ctrl,
        'Future<void> disconnect({\n    bool consumeChainExit = true,\n    Object? labInternalStopToken,\n    bool labAutomatic = false,\n  }) async {',
        '\n  }\n',
      );
      expect(disconnect, contains("switchFailureReason = '';"));
      expect(disconnect, contains("switchNotice = '';"));
    });

    test('the home card shows the reason and prices it in the fit budget', () {
      expect(home, contains('xray.switchFailureReason'));
      expect(
        'xray.switchFailureReason'.allMatches(home).length,
        3, // budget count + row condition + row text
      );
    });
  });

  group('build 2181 (F10) — the in-place shape itself', () {
    test('seamlessSwitchAllowed refuses AWG and wstunnel sessions', () {
      expect(
        XrayController.seamlessSwitchAllowed(
          running: true,
          warpSession: false,
          underlay: 'none',
          awgSession: true,
        ),
        isFalse,
      );
      expect(
        XrayController.seamlessSwitchAllowed(
          running: true,
          warpSession: false,
          underlay: 'none',
          wstunnelSession: true,
        ),
        isFalse,
      );
    });

    test('a rotated config swaps the outbound but keeps the tunnel ports', () {
      final a = decode(
        buildTunnelConfig(vless('a', 'a.example.com'), XraySettings()),
      );
      final b = decode(
        buildTunnelConfig(trojan('b', 'b.example.com'), XraySettings()),
      );
      final ca = a;
      final cb = b;
      // The protocol swap: the outbound itself changes.
      expect(proxyProtocol(ca), 'vless');
      expect(proxyProtocol(cb), 'trojan');
      expect(proxyAddress(ca), 'a.example.com');
      expect(proxyAddress(cb), 'b.example.com');
      // The tunnel does not: the SOCKS and API inbounds keep
      // their ports, so the bridge keeps dialling the same
      // listener across the rotation.
      expect(inboundPort(ca, 'socks'), inboundPort(cb, 'socks'));
      expect(inboundPort(ca, 'socks'), isNot(-1));
      expect(inboundPort(ca, 'api'), inboundPort(cb, 'api'));
      expect(inboundPort(ca, 'api'), isNot(-1));
    });

    test('rotateConfig is the one restart, and it keeps the TUN', () {
      final body = switchBody();
      expect('XrayPlatform.rotateConfig'.allMatches(body).length, 1);
      final service = kotlinSrc('XrayVpnService.kt');
      final rotate = region(
        service,
        'private fun rotateCore(newConfig: String) {',
        '\n    }\n',
      );
      expect(rotate, contains('restartCore(counted = false)'));
      expect(rotate, isNot(contains('tunPfd')));
      expect(rotate, isNot(contains('establishTun')));
      // The respawn's own contract, on restartCore's doc:
      // the TUN and the bridge stay up across the respawn.
      expect(
        service,
        contains('The TUN and the bridge stay up;'),
      );
    });

    test('the switch composes with the F4 sniff guard (not dropped by the '
        '2181 edits)', () {
      final body = switchBody();
      expect(
        body,
        contains('sniffGuardFragment: switchGuard2181.tlsFragment'),
      );
      expect(
        body,
        contains('sniffGuardQuicDecoy: switchGuard2181.quicDecoy'),
      );
    });

    test('the post-swap proof still gates the verified stamp', () {
      final body = switchBody();
      // Proof loop: tunnelCheck + bridge proof, 20 s deadline.
      expect(body, contains('XrayPlatform.tunnelCheck('));
      expect(body, contains('_bridgeProofPass('));
      expect(
        body,
        contains('const Duration(seconds: 20)'),
      );
      // A proof failure stamps unverified — never verified.
      expect(body, contains("switchNotice = 'Switched to \${next.name} — "
          'not answering yet.\';'));
      expect(body, contains('state.withVerified(false)'));
    });
  });

  group('build 2181 (F10) — the fallback path in the shell', () {
    test('both notification-rotate fallbacks show the reason first', () {
      expect('_showSwitchFallbackReason();'.allMatches(shell).length, 2);
      expect(shell, contains('void _showSwitchFallbackReason() {'));
      expect(
        shell,
        contains("final reason = _xray.switchFailureReason;"),
      );
    });

    test('both notification-rotate fallbacks guard on the session generation', () {
      expect('if (_xray.tunnelGen != gen'.allMatches(shell).length, 2);
      expect(shell, contains('final genWg = _xray.tunnelGen;'));
      expect(shell, contains('final gen = _xray.tunnelGen;'));
      expect(ctrl, contains('int get tunnelGen => _tunnelGen;'));
    });

    test('a cross-engine switch is labelled as a full restart', () {
      expect(
        shell,
        contains('emberShellEngineSwitchRestartsTunnel'),
      );
      expect(
        shell,
        contains("diagnostics.add(\n        'engine',"),
      );
      expect(
        shell,
        contains('Switching engines is a full restart'),
      );
    });

    test('the cross-engine label string exists in English and Persian', () {
      final en = File('lib/l10n/app_en.arb').readAsStringSync();
      final fa = File('lib/l10n/app_fa.arb').readAsStringSync();
      expect(
        en,
        contains('"emberShellEngineSwitchRestartsTunnel": '
            '"Switching engines is a full restart'),
      );
      expect(
        fa,
        contains('"emberShellEngineSwitchRestartsTunnel": "تعویض موتور'),
      );
      final loc = dartSrc('l10n/app_localizations.dart');
      expect(loc, contains('String get emberShellEngineSwitchRestartsTunnel;'));
    });

    test('FIX (review M4): the cross-engine notice never blocks the bar', () {
      final chipTap = shell.substring(
        shell.indexOf('void _chipTap'),
        shell.indexOf('void _chipTap') + 4000,
      );
      // No SnackBar at all on this path: the old full-width
      // one overlaid the bottom bar for ~4 s, and a floating
      // one still lays out over it (the bar is the shell's
      // own Stack composition, not a Scaffold
      // bottomNavigationBar). The label is the home-row
      // switch line instead.
      expect(chipTap, isNot(contains('showSnackBar')));
      expect(chipTap, contains('_xray.switchNotice = notice;'));
      // The line is set AFTER the stop lands — the stop's
      // own clearing (disconnect clears switchNotice) would
      // wipe a line set before it. And the stop still runs
      // exactly once, through the serialization queue.
      expect(
        chipTap,
        contains('_serialized(() => _disconnectMode(running)).then((_) {'),
      );
      expect(chipTap.indexOf('_disconnectMode(running)'), isNot(-1));
      expect(
        '_disconnectMode(running)'.allMatches(chipTap).length,
        1,
        reason: 'the stop must be queued exactly once',
      );
    });

    test('FIX (review M2): the switch row says flows restart', () {
      final en = File('lib/l10n/app_en.arb').readAsStringSync();
      final fa = File('lib/l10n/app_fa.arb').readAsStringSync();
      expect(
        en,
        contains('"emberXraySwitchKeepsTunnelRestartsConnections": '
            '"Switching keeps the tunnel up, but current connections restart."'),
      );
      expect(
        fa,
        contains('"emberXraySwitchKeepsTunnelRestartsConnections": "تعویض سرور'),
      );
      final home = dartSrc('ui/ember/ember_home.dart');
      final block = home.substring(home.indexOf('if (xray.switchNotice.isNotEmpty)'));
      expect(
        block,
        contains('emberXraySwitchKeepsTunnelRestartsConnections'),
      );
      // The note is a second priced row under the switch
      // line, so the fit budget counts the switch block as
      // two rows.
      expect(home, contains('if (xray.switchNotice.isNotEmpty) noticeRows += 2;'));
    });
  });
}
