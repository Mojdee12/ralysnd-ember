import 'tor_bridges.dart';

/// The generated torrc (build 2172, plan §3.2 + research
/// §7.5), built per start by the Kotlin TorCore and mirrored
/// here as a pure function so the exact lines are contract-
/// tested on the Dart side as well. The Kotlin generator
/// (TorTorrc in TorCore.kt) must produce the same lines for
/// the same inputs; the tests pin both shapes' vocabulary.
///
/// Reality notes (from the shipped tor-android 0.4.9.18.1
/// AAR, javap-verified — see engine-provenance/tor/README.md):
///  - TorService's own command line fixes DataDirectory to
///    its app_TorService/data dir and CookieAuthentication
///    to 0 for its unix ControlSocket. The DataDirectory and
///    CookieAuthentication lines below state Ember's intent
///    and govern the TCP ControlPort listener; the command
///    line wins where the two conflict, which is recorded in
///    the build progress file, not hidden.
///  - SocksPort in this torrc overrides TorService's
///    defaults-torrc (9050/auto), so the port is the dynamic
///    loopback port allocated per start.
///  - No GeoIPv6File line, ever: geoip6 is not shipped
///    (plan §3.6).
String buildTorrc({
  required String dataDir,
  required int socksPort,
  required int controlPort,
  required int dnsPort,
  required String cookieAuthFile,
  required String pidFile,
  String? geoipFile,
  required String transport,
  required Map<String, int> pluginPorts,
  required List<String> bridgeLines,
}) {
  final b = StringBuffer();
  b.writeln('# Ember Tor engine torrc — generated per start (build 2172)');
  b.writeln('DataDirectory $dataDir');
  b.writeln('SocksPort 127.0.0.1:$socksPort');
  b.writeln('ControlPort 127.0.0.1:$controlPort');
  b.writeln('CookieAuthentication 1');
  b.writeln('CookieAuthFile $cookieAuthFile');
  b.writeln('PidFile $pidFile');
  b.writeln('ClientOnly 1');
  b.writeln('DormantCanceledByStartup 1');
  b.writeln('AvoidDiskWrites 1');
  b.writeln('Log notice stdout');
  if (geoipFile != null && geoipFile.isNotEmpty) {
    b.writeln('GeoIPFile $geoipFile');
  }
  // DNS through Tor itself (research §3.4-B): the TUN seam
  // is IP-only at the packet layer, so tor answers DNS on a
  // loopback port; .onion names automap to virtual addresses.
  b.writeln('DNSPort 127.0.0.1:$dnsPort');
  b.writeln('AutomapHostsOnResolve 1');
  b.writeln('AutomapHostsSuffixes .onion');
  if (transport != 'direct' && bridgeLines.isNotEmpty) {
    b.writeln('UseBridges 1');
    final plugins = <String>{};
    for (final line in bridgeLines) {
      plugins.add(torPluginName(torBridgeTransport(line)));
    }
    for (final plugin in plugins) {
      final port = pluginPorts[plugin];
      if (port != null && port > 0) {
        b.writeln('ClientTransportPlugin $plugin socks5 127.0.0.1:$port');
      }
    }
    for (final line in bridgeLines) {
      b.writeln('Bridge $line');
    }
  }
  return b.toString();
}

/// Parses a BOOTSTRAP status value — either the control
/// event payload (`NOTICE BOOTSTRAP PROGRESS=42 TAG=…`) or
/// the GETINFO form (`PROGRESS=42 TAG=done SUMMARY="…"`).
/// Returns the progress 0..100, or -1 when the text carries
/// no PROGRESS field. Pure: the state-machine tests drive
/// the Connected gate from this.
int parseBootstrapProgress(String text) {
  final m = RegExp(r'PROGRESS=(\d{1,3})').firstMatch(text);
  if (m == null) return -1;
  final v = int.tryParse(m.group(1)!) ?? -1;
  return v.clamp(0, 100);
}

/// The Connected gate (plan §3.4, the honesty law):
/// bootstrap 100 is NECESSARY but never SUFFICIENT — a
/// proven through-tunnel transfer must also have landed.
/// Any state short of both is at most "connecting".
bool torConnectedVerdict({
  required int bootstrapProgress,
  required bool dataProven,
}) => bootstrapProgress >= 100 && dataProven;
