/// Build 2159 (B10): WireGuard datagram/batch tuning — the
/// settings model and its mapper to the WG Tunnel backend.
///
/// RECON (build 2159, C9 workstream — read before trusting
/// any knob here): the engine is WG Tunnel's backend
/// (com.wgtunnel:backend / :parser 1.10.1, vendored sources
/// at ~/workspace/ember-app/wgtunnel-core-ref, artifacts in
/// the Gradle cache). Its whole tunnel-configuration
/// surface toward Ember is:
///
///   TunnelBackend.start(Tunnel, BackendMode.Vpn(Config),
///                       TunnelDnsConfig)
///   com.wgtunnel.parser.Config = InterfaceSection + peers
///
/// InterfaceSection carries privateKey, address, listenPort,
/// dns, mtu, fwMark, table, scripts, per-app lists and the
/// AmneziaWG Jc/Jmin/Jmax/S1–S4/H1–H4/I1–I5 family — and
/// NOTHING else. There is no datagram-batch field, no
/// send-buffer field and no connected-socket field anywhere
/// in the parser, the backend model, or the Kotlin API
/// Ember calls (WgTunnelEngine.start takes name / confText /
/// dnsCsv / ipv4 / ipv6 / settingsMtu / killSwitch — the MTU
/// is the only performance-adjacent value that crosses).
///
/// One level down, the native device (amneziawg-go) is
/// built by the backend itself
/// (wgtunnel-core-ref/backend/native/backend/vpn/
/// vpn_shared.go:93 — device.NewDevice(tun, innerBind, …))
/// with a bind Ember cannot parameterise; the one batch
/// surface in the vendored native tree is the netstack
/// bind's hardcoded `BatchSize() int { return 1 }`
/// (wgtunnel-core-ref/backend/native/backend/bind/
/// netstack.go:134). Batching, socket buffers and
/// connected-socket behaviour are therefore INTERNAL to the
/// vendored backend build: they can only change by
/// patching and rebuilding that backend, never by a value
/// Ember passes at runtime.
///
/// So this file ships the model the feature-watch item
/// asked for — validated, persisted, with defaults equal
/// to the backend's current behaviour — and a mapper whose
/// coverage is stated exactly: ZERO of the three knobs pass
/// through today; every knob maps to a NAMED-UNSUPPORTED
/// entry with the reason. Nothing here pretends a knob is
/// wired when it is not: [WgTuningMapping.backendArguments]
/// is empty by construction until the backend grows a real
/// field, and the tests pin that emptiness.
library;

/// The three tuning knobs, named once so the mapper, the
/// tests and the wiring spec cannot drift apart.
enum WgTuningKnob {
  /// Datagrams consumed per read on the tunnel device.
  datagramsPerRead,

  /// UDP send-buffer size, in MTU-sized units.
  sendBufferMtuUnits,

  /// Pin the UDP socket to the peer endpoint (connected
  /// socket) instead of the roaming-capable default bind.
  connectedSocket,
}

/// How one knob maps onto the backend's real API surface.
enum WgKnobDisposition {
  /// The value is passed to a named backend field.
  passThrough,

  /// The backend exposes no field for this knob; the value
  /// is kept in settings and reported, never applied.
  namedUnsupported,
}

/// The validated range of [WgTuningSettings.datagramsPerRead].
/// The model's own range (a read batch is a small bounded
/// pool); it is NOT a backend limit — the backend accepts
/// no value at all today (see the library doc).
const int wgDatagramsPerReadMin = 1;
const int wgDatagramsPerReadMax = 64;

/// The validated range of [WgTuningSettings.sendBufferMtuUnits]
/// (0 = the backend's own buffer sizing, untouched).
const int wgSendBufferMtuUnitsMin = 0;
const int wgSendBufferMtuUnitsMax = 64;

/// Build 2159 (B10): the WireGuard tuning settings.
///
/// Every default equals the backend's CURRENT behaviour,
/// so a store that never touches these behaves exactly as
/// builds ≤2158 did:
///
/// - [datagramsPerRead] = 1: the only batch size the
///   vendored backend implements (netstack.go:134,
///   `BatchSize() int { return 1 }`; the VPN device's bind
///   likewise exposes no batch parameter to Ember).
/// - [sendBufferMtuUnits] = 0: "backend default" — Ember
///   sets no send buffer today, so the OS/backend sizing
///   rules; 0 is the model's spelling of that.
/// - [connectedSocket] = false: the backend's device runs
///   on its roaming-capable default bind (endpoints may
///   roam, WireGuard's normal behaviour); no connected
///   socket is requested.
class WgTuningSettings {
  const WgTuningSettings({
    this.datagramsPerRead = 1,
    this.sendBufferMtuUnits = 0,
    this.connectedSocket = false,
  });

  /// The shipped defaults (see the class doc).
  static const WgTuningSettings defaults = WgTuningSettings();

  final int datagramsPerRead;
  final int sendBufferMtuUnits;
  final bool connectedSocket;

  /// The model's problems with the stored values, in field
  /// order; empty when every value is inside its range.
  List<String> validate() => [
    if (datagramsPerRead < wgDatagramsPerReadMin ||
        datagramsPerRead > wgDatagramsPerReadMax)
      'datagramsPerRead $datagramsPerRead is outside '
          '$wgDatagramsPerReadMin..$wgDatagramsPerReadMax',
    if (sendBufferMtuUnits < wgSendBufferMtuUnitsMin ||
        sendBufferMtuUnits > wgSendBufferMtuUnitsMax)
      'sendBufferMtuUnits $sendBufferMtuUnits is outside '
          '$wgSendBufferMtuUnitsMin..$wgSendBufferMtuUnitsMax',
  ];

  bool get isValid => validate().isEmpty;

  /// The same settings with out-of-range numbers clamped
  /// into range (the tree's settings doctrine: a corrupt
  /// stored value is clamped where read, never a crash).
  WgTuningSettings clamped() => WgTuningSettings(
    datagramsPerRead: datagramsPerRead.clamp(
      wgDatagramsPerReadMin,
      wgDatagramsPerReadMax,
    ),
    sendBufferMtuUnits: sendBufferMtuUnits.clamp(
      wgSendBufferMtuUnitsMin,
      wgSendBufferMtuUnitsMax,
    ),
    connectedSocket: connectedSocket,
  );

  WgTuningSettings copyWith({
    int? datagramsPerRead,
    int? sendBufferMtuUnits,
    bool? connectedSocket,
  }) => WgTuningSettings(
    datagramsPerRead: datagramsPerRead ?? this.datagramsPerRead,
    sendBufferMtuUnits: sendBufferMtuUnits ?? this.sendBufferMtuUnits,
    connectedSocket: connectedSocket ?? this.connectedSocket,
  );

  Map<String, Object?> toJson() => {
    'datagramsPerRead': datagramsPerRead,
    'sendBufferMtuUnits': sendBufferMtuUnits,
    'connectedSocket': connectedSocket,
  };

  /// Reads a stored document; missing or mistyped fields
  /// fall back to the defaults, out-of-range numbers are
  /// clamped (see [clamped]).
  factory WgTuningSettings.fromJson(Map<String, Object?> json) {
    int readInt(String key, int fallback) {
      final v = json[key];
      return v is int ? v : fallback;
    }

    final connected = json['connectedSocket'];
    return WgTuningSettings(
      datagramsPerRead: readInt(
        'datagramsPerRead',
        defaults.datagramsPerRead,
      ),
      sendBufferMtuUnits: readInt(
        'sendBufferMtuUnits',
        defaults.sendBufferMtuUnits,
      ),
      connectedSocket: connected is bool
          ? connected
          : defaults.connectedSocket,
    ).clamped();
  }

  @override
  bool operator ==(Object other) =>
      other is WgTuningSettings &&
      other.datagramsPerRead == datagramsPerRead &&
      other.sendBufferMtuUnits == sendBufferMtuUnits &&
      other.connectedSocket == connectedSocket;

  @override
  int get hashCode =>
      Object.hash(datagramsPerRead, sendBufferMtuUnits, connectedSocket);

  @override
  String toString() =>
      'WgTuningSettings(datagramsPerRead: $datagramsPerRead, '
      'sendBufferMtuUnits: $sendBufferMtuUnits, '
      'connectedSocket: $connectedSocket)';
}

/// One knob's mapping verdict (Build 2159 (B10)).
class WgKnobMapping {
  const WgKnobMapping({
    required this.knob,
    required this.requestedValue,
    required this.disposition,
    required this.backendTarget,
    required this.note,
  });

  final WgTuningKnob knob;

  /// The value the settings carry, in the knob's own units
  /// ('true'/'false' for the boolean knob).
  final String requestedValue;

  final WgKnobDisposition disposition;

  /// The backend field the value is passed to, when
  /// [disposition] is passThrough; null when unsupported.
  final String? backendTarget;

  /// Why — for an unsupported knob, the exact gap.
  final String note;

  bool get isPassThrough => disposition == WgKnobDisposition.passThrough;
}

/// The whole model's mapping onto the backend (Build 2159
/// (B10)): one entry per knob, in [WgTuningKnob] order.
class WgTuningMapping {
  const WgTuningMapping(this.entries);

  final List<WgKnobMapping> entries;

  WgKnobMapping operator [](WgTuningKnob knob) =>
      entries.firstWhere((e) => e.knob == knob);

  int get passThroughCount => entries.where((e) => e.isPassThrough).length;

  /// The arguments a caller would hand the backend for the
  /// pass-through knobs, keyed by backend field. TODAY
  /// THIS IS EMPTY — no knob passes through (see the
  /// library doc) — and a test pins the emptiness so a
  /// future backend upgrade that adds a field must update
  /// the mapper, the coverage text and the test together.
  Map<String, Object?> get backendArguments => {
    for (final e in entries)
      if (e.isPassThrough) e.backendTarget!: e.requestedValue,
  };

  /// The coverage statement, in the words the Settings UI
  /// and the diagnostics bundle should quote verbatim.
  String get coverageSummary =>
      '$passThroughCount of ${entries.length} WireGuard tuning knobs '
      'reach the WG Tunnel backend (1.10.1); the rest are stored '
      'settings only — the backend exposes no field for them.';
}

/// Build 2159 (B10): maps [settings] onto the WG Tunnel
/// backend's actual API surface. The settings are clamped
/// first (a corrupt store maps its clamped self). Every
/// knob is named-unsupported today, each with its own
/// reason — see the library doc for the recon evidence.
WgTuningMapping mapWgTuningToBackend(WgTuningSettings settings) {
  final s = settings.clamped();
  return WgTuningMapping([
    WgKnobMapping(
      knob: WgTuningKnob.datagramsPerRead,
      requestedValue: '${s.datagramsPerRead}',
      disposition: WgKnobDisposition.namedUnsupported,
      backendTarget: null,
      note:
          'com.wgtunnel.parser.InterfaceSection has no batch field and '
          'TunnelBackend.start accepts none; the vendored native bind '
          'hardcodes BatchSize() == 1 (netstack.go:134). Stored only.',
    ),
    WgKnobMapping(
      knob: WgTuningKnob.sendBufferMtuUnits,
      requestedValue: '${s.sendBufferMtuUnits}',
      disposition: WgKnobDisposition.namedUnsupported,
      backendTarget: null,
      note:
          'No send-buffer setter exists on the parser Config, the '
          'backend model or the native device Ember can reach; the '
          'socket is created inside the vendored backend. Stored only.',
    ),
    WgKnobMapping(
      knob: WgTuningKnob.connectedSocket,
      requestedValue: '${s.connectedSocket}',
      disposition: WgKnobDisposition.namedUnsupported,
      backendTarget: null,
      note:
          'The backend builds its device on its own roaming-capable '
          'bind (vpn_shared.go:93, device.NewDevice with the '
          'backend-internal innerBind); Ember cannot request a '
          'connected socket. Stored only.',
    ),
  ]);
}
