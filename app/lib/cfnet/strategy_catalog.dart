/// Build 2175 (component 5): the strategy catalog — a Dart port of
/// the donor's `StrategyCatalog` (scanner/engines/cfnet/
///
/// StrategyCatalog.kt). 76 strategies, verified by count from the
/// donor source: 35 CONTROL + 7 IDENTITY + 34 DATA.
///
/// Every entry is a distinct runtime behaviour with its own
/// validation path. IDs, priors, costs, timeouts and prereqs are the
/// donor's verbatim — they are the parity contract. Display names are
/// rendered in English (Ember's UI language; the donor's are Persian)
/// and do not affect behaviour.
///
/// CONTROL (api.cloudflare.com / Workers over the app's own HTTPS):
/// an address source × a wire shape, plus the IDENTITY carriers
/// (direct / WarpApiFront / the user's relay Worker). DATA (an Xray
/// tunnel to a Cloudflare-fronted server): a TLS/tunnel shape ×
/// family × address policy × port, applied by [CfShape] to the core's
/// JSON. Full MASQUE/WARP/chains keep their own lifecycle and are
/// deliberately NOT listed: they do not carry the user's config, so
/// they cannot be a fallback for it.
library;

import 'cf_model.dart';

/// The full catalog: 76 strategies in donor order.
List<CfStrategy> buildStrategyCatalog() {
  final out = <CfStrategy>[];
  void control(
    String id,
    String name,
    AddressSource addr,
    WireShape shape,
    double prior,
    int cost, [
    Set<Prereq> prereqs = const {},
  ]) =>
      out.add(CfStrategy(
        id: 'ctl_$id',
        name: name,
        stages: {CfStage.account, CfStage.deploy, CfStage.config},
        layer: CfLayer.control,
        prior: prior,
        cost: cost,
        timeoutMs: 90000,
        retries: 1,
        prereqs: prereqs,
        route: RouteSpec(addr, shape: shape),
      ));
  void carrier(
    String id,
    String name,
    Carrier carrier,
    AddressSource addr,
    WireShape shape,
    double prior,
    int cost, [
    Set<Prereq> prereqs = const {},
  ]) =>
      out.add(CfStrategy(
        id: 'id_$id',
        name: name,
        stages: {CfStage.identity},
        layer: CfLayer.control,
        prior: prior,
        cost: cost,
        timeoutMs: 60000,
        retries: 1,
        prereqs: prereqs,
        route: RouteSpec(addr, shape: shape, carrier: carrier),
      ));
  void shape(
    String id,
    String name,
    ShapeSpec spec,
    double prior,
    int cost, [
    Set<Prereq> prereqs = const {},
  ]) =>
      out.add(CfStrategy(
        id: 'dat_$id',
        name: name,
        stages: {CfStage.scan, CfStage.connect},
        layer: CfLayer.data,
        prior: prior,
        cost: cost,
        timeoutMs: 120000,
        retries: 1,
        prereqs: prereqs,
        data: spec,
      ));

  // ---- CONTROL ----------------------------------------------------
  control('sys_plain', 'Default route', AddressSource.system, WireShape.none, 0.50, 1);
  control('current_tunnel', 'Active app tunnel', AddressSource.currentTunnel, WireShape.none, 0.72, 2, {Prereq.activeProxy});
  control('sys_split', 'Default route + split', AddressSource.system, WireShape.split, 0.55, 2);
  control('wroute_plain', 'Healthy worker address', AddressSource.workerRoute, WireShape.none, 0.60, 2);
  control('wroute_split', 'Healthy worker address + split', AddressSource.workerRoute, WireShape.split, 0.62, 3);
  control('cfedge_plain', 'Healthy Cloudflare edge', AddressSource.cfEdge, WireShape.none, 0.60, 3);
  control('cfedge_split', 'Healthy edge + split', AddressSource.cfEdge, WireShape.split, 0.65, 3);
  control('clean_split', 'Clean IP + split', AddressSource.scannerClean, WireShape.split, 0.55, 4);
  control('doh8_plain', 'Google DNS', AddressSource.dohGoogle, WireShape.none, 0.50, 3);
  control('doh8_split', 'Google DNS + split', AddressSource.dohGoogle, WireShape.split, 0.55, 4);
  control('udp8_split', 'Plain Google DNS + split', AddressSource.udpGoogle, WireShape.split, 0.50, 4);
  control('cfedge_f3', 'Healthy edge + fragment F3', AddressSource.cfEdge, WireShape.f3, 0.52, 4);
  control('v6edge_plain', 'Cloudflare IPv6 edge', AddressSource.ipv6Edge, WireShape.none, 0.50, 3, {Prereq.ipv6Route});
  control('v6edge_split', 'IPv6 edge + split', AddressSource.ipv6Edge, WireShape.split, 0.55, 3, {Prereq.ipv6Route});
  control('clean_f12', 'Clean IP + fragment F12', AddressSource.scannerClean, WireShape.f12, 0.50, 4);
  control('sys_f3', 'Default route + fragment F3', AddressSource.system, WireShape.f3, 0.50, 3);
  control('cfedge_f12', 'Healthy edge + fragment F12', AddressSource.cfEdge, WireShape.f12, 0.55, 4);
  control('sys_tls12', 'Default route with TLS 1.2', AddressSource.system, WireShape.tls12, 0.48, 2);
  control('cfedge_tls12', 'Healthy edge with TLS 1.2', AddressSource.cfEdge, WireShape.tls12, 0.49, 3);
  control('sys_f14', 'One-byte fragment on default route', AddressSource.system, WireShape.f14, 0.42, 6);
  control('doh8_tls12', 'Google DNS with TLS 1.2', AddressSource.dohGoogle, WireShape.tls12, 0.46, 3);
  control('v6edge_tls12', 'IPv6 with TLS 1.2', AddressSource.ipv6Edge, WireShape.tls12, 0.44, 3, {Prereq.ipv6Route});
  control('cfedge_f14', 'One-byte fragment on healthy edge', AddressSource.cfEdge, WireShape.f14, 0.44, 6);
  // A second resolver path that is not Google's: where 8.8.8.8 is
  // the thing filtered.
  control('doh94_plain', 'AdGuard DNS', AddressSource.dohAdguard, WireShape.none, 0.47, 3);
  control('doh94_split', 'AdGuard DNS + split', AddressSource.dohAdguard, WireShape.split, 0.50, 4);
  // The name filter, attacked where it reads: a cut inside the server
  // name, the hello in two TLS records, and a mIxEd-case name.
  control('sys_f4', 'Cut inside the server name', AddressSource.system, WireShape.f4, 0.50, 3);
  control('cfedge_f4', 'Healthy edge + cut inside server name', AddressSource.cfEdge, WireShape.f4, 0.54, 4);
  control('sys_f8', 'Two TLS records', AddressSource.system, WireShape.f8, 0.48, 3);
  control('cfedge_f8', 'Healthy edge + two TLS records', AddressSource.cfEdge, WireShape.f8, 0.52, 4);
  control('sys_snimix', 'Mixed-case server name', AddressSource.system, WireShape.sniMixed, 0.46, 2);
  control('cfedge_snimix', 'Healthy edge + mixed-case server name', AddressSource.cfEdge, WireShape.sniMixed, 0.50, 3);
  control('cfedge_tls13', 'Healthy edge with TLS 1.3', AddressSource.cfEdge, WireShape.tls13, 0.48, 3);
  // Reachability is per address range and per region: a live address
  // in each of the three ranges that answered most often.
  control('r172_64_split', 'Range 172.64 + split', AddressSource.range172_64, WireShape.split, 0.56, 4);
  control('r104_16_split', 'Range 104.16 + split', AddressSource.range104_16, WireShape.split, 0.54, 4);
  control('r188_114_split', 'Range 188.114 + split', AddressSource.range188_114, WireShape.split, 0.48, 4);

  // ---- IDENTITY ---------------------------------------------------
  carrier('direct', 'WARP identity, direct', Carrier.direct, AddressSource.system, WireShape.none, 0.40, 2);
  carrier('direct_split', 'WARP identity + split', Carrier.direct, AddressSource.system, WireShape.split, 0.45, 3);
  carrier('front', 'WARP identity via alternate route', Carrier.warpFront, AddressSource.cfEdge, WireShape.split, 0.55, 4);
  carrier('relay', 'WARP identity via your Worker', Carrier.workerRelay, AddressSource.workerRoute, WireShape.split, 0.60, 5, {Prereq.workerDeployed});
  // The same relay with the ClientHello whole: a network can filter
  // the split itself.
  carrier('relay_plain', 'WARP identity via your Worker (no split)', Carrier.workerRelay, AddressSource.workerRoute, WireShape.none, 0.58, 4, {Prereq.workerDeployed});
  carrier('cfedge_split', 'WARP identity via healthy edge', Carrier.direct, AddressSource.cfEdge, WireShape.split, 0.50, 4);
  carrier('v6_split', 'WARP identity over IPv6', Carrier.direct, AddressSource.ipv6Edge, WireShape.split, 0.45, 4, {Prereq.ipv6Route});

  // ---- DATA -------------------------------------------------------
  // The config exactly as written: tried, measured and remembered like
  // any other strategy, so a network where nothing needs changing is
  // learned as such.
  shape('asis_v4', 'Config as written', const ShapeSpec(TunnelShape.asIs, family: CfFamily.v4), 0.52, 1);
  shape('chrome_v4', 'Chrome (unchanged)', const ShapeSpec(TunnelShape.chrome, family: CfFamily.v4), 0.50, 1);
  shape('chrome_v6', 'Chrome over IPv6', const ShapeSpec(TunnelShape.chrome, family: CfFamily.v6), 0.40, 2, {Prereq.ipv6Route});
  shape('fragfp_v4', 'Fragment + fingerprint', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v4), 0.60, 3);
  shape('fragfp_v6', 'Fragment + fingerprint over IPv6', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v6), 0.50, 3, {Prereq.ipv6Route});
  shape('ech_v4', 'ECH', const ShapeSpec(TunnelShape.ech, family: CfFamily.v4), 0.55, 3);
  shape('ech_v6', 'ECH over IPv6', const ShapeSpec(TunnelShape.ech, family: CfFamily.v6), 0.50, 3, {Prereq.ipv6Route});
  shape('fragchrome_v4', 'Fragment (Chrome)', const ShapeSpec(TunnelShape.fragChrome, family: CfFamily.v4), 0.52, 3);
  shape('fragchrome_v6', 'Fragment (Chrome) over IPv6', const ShapeSpec(TunnelShape.fragChrome, family: CfFamily.v6), 0.47, 3, {Prereq.ipv6Route});
  shape('firefox_v4', 'Firefox fingerprint', const ShapeSpec(TunnelShape.firefox, family: CfFamily.v4), 0.45, 2);
  shape('safari_v4', 'Safari fingerprint', const ShapeSpec(TunnelShape.safari, family: CfFamily.v4), 0.45, 2);
  shape('random_v4', 'Random fingerprint', const ShapeSpec(TunnelShape.randomized, family: CfFamily.v4), 0.40, 2);
  shape('ios_v4', 'iOS fingerprint', const ShapeSpec(TunnelShape.ios, family: CfFamily.v4), 0.44, 2);
  shape('edge_v4', 'Edge fingerprint', const ShapeSpec(TunnelShape.edge, family: CfFamily.v4), 0.43, 2);
  shape('android_v4', 'Android fingerprint', const ShapeSpec(TunnelShape.android, family: CfFamily.v4), 0.42, 2);
  shape('clean_fragfp', 'Clean IP + fragment + fingerprint', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v4, addressPolicy: AddressPolicy.cleanIp), 0.60, 4);
  shape('clean_chrome', 'Clean IP (Chrome)', const ShapeSpec(TunnelShape.chrome, family: CfFamily.v4, addressPolicy: AddressPolicy.cleanIp), 0.50, 3);
  shape('clean_ech', 'Clean IP + ECH', const ShapeSpec(TunnelShape.ech, family: CfFamily.v4, addressPolicy: AddressPolicy.cleanIp), 0.52, 4);
  shape('clean_fragchrome', 'Clean IP + fragment (Chrome)', const ShapeSpec(TunnelShape.fragChrome, family: CfFamily.v4, addressPolicy: AddressPolicy.cleanIp), 0.50, 4);
  shape('cfedge_fragfp', 'Healthy edge + fragment + fingerprint', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v4, addressPolicy: AddressPolicy.cfEdge), 0.55, 4);
  shape('cfedge_ech', 'Healthy edge + ECH', const ShapeSpec(TunnelShape.ech, family: CfFamily.v4, addressPolicy: AddressPolicy.cfEdge), 0.52, 4);
  shape('v6twin_fragfp', 'IPv6 twin + fragment + fingerprint', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v6, addressPolicy: AddressPolicy.ipv6Twin), 0.50, 4, {Prereq.ipv6Route});
  shape('v6twin_ech', 'IPv6 twin + ECH', const ShapeSpec(TunnelShape.ech, family: CfFamily.v6, addressPolicy: AddressPolicy.ipv6Twin), 0.48, 4, {Prereq.ipv6Route});
  shape('port2053_fragfp', 'Port 2053 + fragment + fingerprint', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v4, port: 2053), 0.45, 3);
  shape('port2083_fragfp', 'Port 2083 + fragment + fingerprint', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v4, port: 2083), 0.45, 3);
  shape('port2087_fragfp', 'Port 2087 + fragment + fingerprint', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v4, port: 2087), 0.43, 3);
  shape('port2096_fragfp', 'Port 2096 + fragment + fingerprint', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v4, port: 2096), 0.43, 3);
  shape('port8443_fragfp', 'Port 8443 + fragment + fingerprint', const ShapeSpec(TunnelShape.fragFp, family: CfFamily.v4, port: 8443), 0.45, 3);
  shape('port2053_ech', 'Port 2053 + ECH', const ShapeSpec(TunnelShape.ech, family: CfFamily.v4, port: 2053), 0.44, 3);
  shape('port8443_ech', 'Port 8443 + ECH', const ShapeSpec(TunnelShape.ech, family: CfFamily.v4, port: 8443), 0.44, 3);
  // XHTTP, for a config whose server speaks XHTTP — only for such a
  // config (the transport is the server's choice, not ours).
  shape('xhttp_h2', 'XHTTP over HTTP/2', const ShapeSpec(TunnelShape.xhttpH2, family: CfFamily.v4), 0.56, 2, {Prereq.xhttpConfig});
  shape('xhttp_h2_stream', 'XHTTP over HTTP/2 (streaming)', const ShapeSpec(TunnelShape.xhttpH2Stream, family: CfFamily.v4), 0.46, 2, {Prereq.xhttpConfig});
  shape('xhttp_h11', 'XHTTP over HTTP/1.1', const ShapeSpec(TunnelShape.xhttpH11, family: CfFamily.v4), 0.47, 2, {Prereq.xhttpConfig});
  shape('xhttp_h2_frag', 'XHTTP over HTTP/2 + fragment', const ShapeSpec(TunnelShape.xhttpH2Frag, family: CfFamily.v4), 0.52, 3, {Prereq.xhttpConfig});

  assert(out.length == 76, 'catalog must hold 76 strategies');
  return out;
}
