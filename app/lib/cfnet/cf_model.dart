/// Build 2175 (component 5): the CFNet model — a Dart port of the
/// donor's `CfModel.kt` (scanner/engines/cfnet/CfModel.kt). Pure data,
/// no I/O: the six stages, the failure taxonomy, the strategy shape.
library;

/// The six stages, in run order, each behind a user-facing step 1..5.
enum CfStage {
  account('account', 1, CfLayer.control),
  identity('identity', 1, CfLayer.control),
  deploy('deploy', 2, CfLayer.control),
  config('config', 3, CfLayer.control),
  scan('scan', 4, CfLayer.data),
  connect('connect', 5, CfLayer.data);

  const CfStage(this.key, this.userStep, this.layer);
  final String key;
  final int userStep;
  final CfLayer layer;

  static CfStage? of(String? key) {
    for (final s in CfStage.values) {
      if (s.key == key) return s;
    }
    return null;
  }

  static List<CfStage> ofStep(int step) =>
      CfStage.values.where((s) => s.userStep == step).toList();
}

/// CONTROL = the app's own calls to Cloudflare (ACCOUNT/IDENTITY/
/// DEPLOY/CONFIG). DATA = a tunnel (SCAN/CONNECT).
enum CfLayer { control, data }

/// Where a network exchange stopped, taken from the wire client's own
/// phase — never by parsing an exception message.
enum WirePhase { start, dns, connect, secureConnect, request, response, done }

/// A structured failure class. The engine ranks and heals on these.
enum FailureClass {
  dnsFailure,
  dnsPoisoned,
  ipUnreachable,
  tcpTimeout,
  tcpReset,
  tlsFailure,
  tlsCert,
  echFailure,
  proxyFailure,
  prereqMissing,
  authFailure,
  rateLimited,
  apiFailure,
  configParseFailure,
  scanFailure,
  tunnelFailure,
  dataTransferFailure,
  timeout,
  cancelled,
  unknown,
  httpBlocked,
  accountSetup;

  /// A failure of the network path (worth trying another route)
  /// rather than of the account/data itself.
  bool get isNetwork => const {
        FailureClass.dnsFailure,
        FailureClass.dnsPoisoned,
        FailureClass.ipUnreachable,
        FailureClass.tcpTimeout,
        FailureClass.tcpReset,
        FailureClass.tlsFailure,
        FailureClass.tlsCert,
        FailureClass.echFailure,
        FailureClass.proxyFailure,
        FailureClass.tunnelFailure,
        FailureClass.timeout,
        FailureClass.httpBlocked,
      }.contains(this);

  /// Whether this outcome is evidence AGAINST the strategy that
  /// produced it. An authoritative answer from Cloudflare (a rejected
  /// credential, a rate limit, an API error, an unusable subscription)
  /// proves the route carried the request, so it must not lower that
  /// route's confidence. A missing prerequisite or a cancellation says
  /// nothing about the strategy at all.
  bool get countsAgainstStrategy => !const {
        FailureClass.authFailure,
        FailureClass.rateLimited,
        FailureClass.apiFailure,
        FailureClass.configParseFailure,
        FailureClass.prereqMissing,
        FailureClass.cancelled,
        FailureClass.accountSetup,
      }.contains(this);

  /// Whether no other strategy can change the stage's verdict: the
  /// credential was rejected, the account is not set up for it, or the
  /// content itself is unusable. Discovery stops here.
  bool get endsStage =>
      this == FailureClass.authFailure ||
      this == FailureClass.configParseFailure ||
      this == FailureClass.accountSetup;
}

/// A prerequisite a strategy needs before it can even be tried.
enum Prereq {
  account,
  workerDeployed,
  ipv6Route,
  ownConfig,
  warpSupported,
  tor,
  psiphon,
  activeProxy,
  xhttpConfig,
}

/// How the destination address is found for a CONTROL exchange.
enum AddressSource {
  currentTunnel('proxy'),
  system('sys'),
  workerRoute('wroute'),
  cfEdge('cfedge'),
  scannerClean('clean'),
  dohGoogle('doh8'),
  dohAdguard('doh94'),
  udpGoogle('udp8'),
  ipv6Edge('v6edge'),
  range172_64('r172_64', '172_64'),
  range104_16('r104_16', '104_16'),
  range188_114('r188_114', '188_114');

  const AddressSource(this.key, [this.range = '']);
  final String key;
  final String range;
}

/// How the first TLS flight is shaped on a CONTROL exchange.
enum WireShape {
  none('plain'),
  split('split'),
  f3('f3'),
  f4('f4'),
  f8('f8'),
  f12('f12'),
  f14('f14'),
  tls12('tls12'),
  tls13('tls13'),
  sniMixed('snimix');

  const WireShape(this.key);
  final String key;
}

/// For IDENTITY: which carrier reaches the WARP API.
enum Carrier {
  direct('direct'),
  warpFront('front'),
  workerRelay('relay');

  const Carrier(this.key);
  final String key;
}

/// Which family the tunnel's address uses.
enum CfFamily { v4, v6, dual }

/// Where the tunnel's dialled address comes from.
enum AddressPolicy {
  resolved('resolved'),
  cleanIp('clean'),
  cfEdge('cfedge'),
  ipv6Twin('v6twin');

  const AddressPolicy(this.key);
  final String key;
}

/// How the tunnel's TLS is shaped.
enum TunnelShape {
  asIs('asis'),
  chrome('chrome'),
  fragFp('fragfp'),
  fragChrome('fragchrome'),
  ech('ech'),
  firefox('firefox'),
  safari('safari'),
  randomized('randomized'),
  ios('ios'),
  edge('edge'),
  android('android'),
  xhttpH2('xhttp_h2'),
  xhttpH2Stream('xhttp_h2_stream'),
  xhttpH11('xhttp_h11'),
  xhttpH2Frag('xhttp_h2_frag'),
  masqueH2('masque_h2'),
  warp('warp'),
  chainTor('chain_tor'),
  chainPsiphon('chain_psiphon');

  const TunnelShape(this.key);
  final String key;

  static const Set<TunnelShape> xhttpShapes = {
    TunnelShape.xhttpH2,
    TunnelShape.xhttpH2Stream,
    TunnelShape.xhttpH11,
    TunnelShape.xhttpH2Frag,
  };
}

/// The concrete inputs a CONTROL strategy applies.
class RouteSpec {
  const RouteSpec(this.address, {this.shape = WireShape.none, this.carrier = Carrier.direct});
  final AddressSource address;
  final WireShape shape;
  final Carrier carrier;
}

/// The concrete inputs a DATA strategy applies.
class ShapeSpec {
  const ShapeSpec(this.shape, {this.family = CfFamily.v4, this.addressPolicy = AddressPolicy.resolved, this.port = 0});
  final TunnelShape shape;
  final CfFamily family;
  final AddressPolicy addressPolicy;

  /// Alternate port to try instead of the config's own, or 0 to keep it.
  final int port;

  /// Only meaningful for a config whose transport is XHTTP.
  bool get needsXhttp => TunnelShape.xhttpShapes.contains(shape);
}

/// One member of the catalog: metadata + the concrete spec. The
/// validator is chosen by stage/layer in the engine.
class CfStrategy {
  CfStrategy({
    required this.id,
    required this.name,
    required this.stages,
    required this.layer,
    required this.prior,
    required this.cost,
    required this.timeoutMs,
    required this.retries,
    this.prereqs = const {},
    this.route,
    this.data,
  }) {
    assert(
      (layer == CfLayer.control) == (route != null),
      'CONTROL strategy must carry a RouteSpec and nothing else',
    );
    assert(
      (layer == CfLayer.data) == (data != null),
      'DATA strategy must carry a ShapeSpec and nothing else',
    );
  }

  final String id;
  final String name;
  final Set<CfStage> stages;
  final CfLayer layer;

  /// A static hint 0..1 (how likely to work before any learning);
  /// the store's confidence refines it.
  final double prior;

  /// Relative cost 1..10 (time/battery/complexity); cheaper is tried
  /// first when confidence ties.
  final int cost;
  final int timeoutMs;
  final int retries;
  final Set<Prereq> prereqs;
  final RouteSpec? route;
  final ShapeSpec? data;
}

/// The outcome of running one strategy's validator for one stage.
/// Never carries a secret.
class ValidationResult {
  const ValidationResult({
    required this.ok,
    this.failure,
    this.latencyMs = 0,
    this.detail = '',
    this.phase,
  }) : assert(ok == (failure == null), 'a result is ok iff it has no failure class');

  factory ValidationResult.pass(int latencyMs, [String detail = '', WirePhase? phase]) =>
      ValidationResult(ok: true, latencyMs: latencyMs, detail: detail, phase: phase ?? WirePhase.done);

  factory ValidationResult.fail(FailureClass failure, [int latencyMs = 0, String detail = '', WirePhase? phase]) =>
      ValidationResult(ok: false, failure: failure, latencyMs: latencyMs, detail: detail, phase: phase);

  final bool ok;
  final FailureClass? failure;
  final int latencyMs;

  /// A short, privacy-safe note for the report.
  final String detail;
  final WirePhase? phase;
}
