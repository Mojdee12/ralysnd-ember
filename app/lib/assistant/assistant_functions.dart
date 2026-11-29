/// Build 2159 (B11): the assistant function layer —
/// diagnostics and exit switching an Android assistant
/// (AppFunctions / voice interaction, Android 16+) could
/// call into Ember for.
///
/// This file is the PURE DART half: every function runs
/// over injectable engine seams (the ConnectionChecker
/// pattern, lib/xray/diagnostics.dart), so the whole layer
/// is unit-testable with no platform, no tunnel and no
/// network. The platform binding itself (an AppFunctions
/// service on the Kotlin side) does NOT exist in the tree
/// yet — the wiring spec (build2159-c9-wiring-spec.md)
/// states exactly what the coordinator must add natively
/// and the SDK evidence for it.
///
/// Two INDEPENDENT opt-ins gate the layer, both DEFAULT
/// OFF (the owner's DEFAULT-OFF law, and the natural shape
/// for assistant access: an assistant that can LOOK is a
/// different grant from an assistant that can ACT):
///
/// - [AssistantPermissions.readsAllowed] — the read
///   functions (staged address check, exit identity, exit
///   list, profile search).
/// - [AssistantPermissions.changesAllowed] — the one
///   mutating function (exit switch). It does NOT imply
///   reads, and reads do not imply it; the gate matrix in
///   the tests pins all four combinations.
///
/// A closed gate refuses PLAINLY: the function throws
/// [AssistantRefusal] naming the function and the opt-in
/// that is off. The platform binding's job is to surface
/// that message to the user verbatim, not to soften it.
library;

/// Build 2159 (B11): the two independent assistant
/// opt-ins. Both default false; neither implies the other.
class AssistantPermissions {
  const AssistantPermissions({
    this.readsAllowed = false,
    this.changesAllowed = false,
  });

  /// The shipped state: an assistant can do nothing.
  static const AssistantPermissions none = AssistantPermissions();

  /// Read functions may run (checks, exit identity, exit
  /// list, profile search).
  final bool readsAllowed;

  /// The mutating function (exit switch) may run.
  final bool changesAllowed;

  Map<String, Object?> toJson() => {
    'readsAllowed': readsAllowed,
    'changesAllowed': changesAllowed,
  };

  factory AssistantPermissions.fromJson(Map<String, Object?> json) =>
      AssistantPermissions(
        readsAllowed: json['readsAllowed'] == true,
        changesAllowed: json['changesAllowed'] == true,
      );

  @override
  bool operator ==(Object other) =>
      other is AssistantPermissions &&
      other.readsAllowed == readsAllowed &&
      other.changesAllowed == changesAllowed;

  @override
  int get hashCode => Object.hash(readsAllowed, changesAllowed);

  @override
  String toString() =>
      'AssistantPermissions(readsAllowed: $readsAllowed, '
      'changesAllowed: $changesAllowed)';
}

/// Build 2159 (B11): a closed gate's plain refusal. The
/// platform binding surfaces [message] as-is.
class AssistantRefusal implements Exception {
  const AssistantRefusal(this.function, this.message);

  /// The function's public name (e.g. 'switchExit').
  final String function;

  /// The plain-language refusal, naming the opt-in to open.
  final String message;

  @override
  String toString() => message;
}

/// Which direction an exit lookup measures (Build 2159
/// (B11)): through the tunnel, or direct.
enum ExitDirection { proxy, direct }

/// One exit identity reading (Build 2159 (B11)): the IP
/// the outside world sees and where it geolocates. The
/// shape mirrors lib/xray/exit_info.dart's ExitInfo
/// without importing the Xray model layer.
class ExitSnapshot {
  const ExitSnapshot({
    required this.ip,
    required this.countryCode,
    required this.countryName,
  });

  final String ip;
  final String countryCode;
  final String countryName;

  /// "185.2.3.4 • Germany" (the ExitInfo.line shape).
  String get line => countryName.isEmpty ? ip : '$ip • $countryName';

  @override
  String toString() => 'ExitSnapshot($line)';
}

/// One switchable exit (Build 2159 (B11)): an entry of the
/// exit list the assistant can name and switch to. The
/// coordinator's seam builds these from the live fallback
/// groups / profile list; [id] is whatever stable id that
/// source uses.
class AssistantExit {
  const AssistantExit({
    required this.id,
    required this.name,
    required this.countryCode,
    required this.active,
  });

  final String id;
  final String name;
  final String countryCode;

  /// The exit the live session currently leaves through.
  final bool active;

  @override
  String toString() => 'AssistantExit($id, $name)';
}

/// One searchable catalog entry (Build 2159 (B11)): the
/// assistant's view of a profile/server. The coordinator's
/// seam maps the app's Profile list onto these; the search
/// itself never sees the engine model.
class AssistantCatalogEntry {
  const AssistantCatalogEntry({
    required this.id,
    required this.name,
    required this.detail,
  });

  final String id;
  final String name;

  /// The searchable remainder (address, protocol, group…).
  final String detail;

  @override
  String toString() => 'AssistantCatalogEntry($id, $name)';
}

/// The stages of the staged address check (Build 2159
/// (B11)), in run order: each stage only makes sense once
/// the previous one passed.
enum CheckStageKind { dns, tcp, tls, http }

/// One stage's verdict (Build 2159 (B11)).
enum StageVerdict {
  /// The stage ran and passed.
  passed,

  /// The stage ran and failed — the check stops here.
  failed,

  /// An earlier stage failed, so this stage never ran.
  notRun,
}

/// One stage's outcome (Build 2159 (B11)).
class StageOutcome {
  const StageOutcome({
    required this.kind,
    required this.verdict,
    required this.detail,
  });

  final CheckStageKind kind;
  final StageVerdict verdict;

  /// What the stage found, in plain words ('' for notRun).
  final String detail;

  @override
  String toString() => 'StageOutcome(${kind.name}: ${verdict.name})';
}

/// The staged address check's whole result (Build 2159
/// (B11)): one outcome per stage, always all four, in run
/// order — stages past a failure are present as notRun so
/// a caller can render the full ladder honestly.
class StagedAddressCheck {
  const StagedAddressCheck({
    required this.host,
    required this.port,
    required this.stages,
  });

  final String host;
  final int port;
  final List<StageOutcome> stages;

  /// Every stage passed.
  bool get ok => stages.every((s) => s.verdict == StageVerdict.passed);

  /// The first stage that failed, or null when [ok].
  StageOutcome? get firstFailure {
    for (final s in stages) {
      if (s.verdict == StageVerdict.failed) return s;
    }
    return null;
  }

  /// The one-line summary an assistant can speak: either
  /// the pass line or the failing stage's name and detail.
  String get summary {
    final failure = firstFailure;
    if (failure == null) {
      return '$host is reachable: DNS, TCP, TLS and HTTP all passed.';
    }
    return '$host failed at the ${failure.kind.name.toUpperCase()} '
        'stage: ${failure.detail}';
  }
}

/// The exit switch's outcome (Build 2159 (B11)). A refused
/// switch never reaches here — the gate throws first — so
/// [ok] false means the engine seam itself declined or
/// failed, with the reason in [message].
class AssistantSwitchResult {
  const AssistantSwitchResult({
    required this.ok,
    required this.exitId,
    required this.message,
  });

  final bool ok;
  final String exitId;
  final String message;
}

/// Build 2159 (B11): the assistant function layer over
/// injectable engine seams. Construct with the live
/// permissions snapshot and the coordinator's seam
/// closures; every function checks its gate FIRST, before
/// touching any seam.
class AssistantFunctions {
  const AssistantFunctions({
    required this.permissions,
    required this.dnsProbe,
    required this.tcpProbe,
    required this.tlsProbe,
    required this.httpProbe,
    required this.exitLookup,
    required this.exitLister,
    required this.switchPerformer,
  });

  final AssistantPermissions permissions;

  /// DNS stage seam: true when [host] resolves.
  final Future<bool> Function(String host) dnsProbe;

  /// TCP stage seam: true when a connect to host:port lands.
  final Future<bool> Function(String host, int port) tcpProbe;

  /// TLS stage seam: true when a TLS handshake with SNI
  /// [host] completes on host:port.
  final Future<bool> Function(String host, int port) tlsProbe;

  /// HTTP stage seam: the HTTP status code an HTTPS
  /// request to [host] returns, or null when no response
  /// arrived at all.
  final Future<int?> Function(String host) httpProbe;

  /// Exit identity seam, per direction.
  final Future<ExitSnapshot?> Function(ExitDirection direction) exitLookup;

  /// Exit list seam: the switchable exits, active flagged.
  final Future<List<AssistantExit>> Function() exitLister;

  /// Switch seam: asks the engine to leave through the
  /// exit with this id; true when the switch was accepted.
  final Future<bool> Function(String exitId) switchPerformer;

  void _requireReads(String function) {
    if (!permissions.readsAllowed) {
      throw AssistantRefusal(
        function,
        'The assistant is not allowed to read Ember\'s state. '
        'Turn on "Assistant can check" in Settings to allow $function.',
      );
    }
  }

  void _requireChanges(String function) {
    if (!permissions.changesAllowed) {
      throw AssistantRefusal(
        function,
        'The assistant is not allowed to change Ember\'s connection. '
        'Turn on "Assistant can switch exits" in Settings to allow '
        '$function.',
      );
    }
  }

  /// Build 2159 (B11): the staged address check — DNS,
  /// then TCP, then TLS, then HTTP, each stage running
  /// only when every earlier stage passed. A stage seam
  /// that throws counts as that stage failing (the probe
  /// could not prove reachability), never as a crash of
  /// the check itself. Needs the reads opt-in.
  Future<StagedAddressCheck> checkAddress(
    String host, {
    int port = 443,
  }) async {
    _requireReads('checkAddress');
    final stages = <StageOutcome>[];

    Future<bool> run(
      CheckStageKind kind,
      Future<bool> Function() probe,
      String passDetail,
      String failDetail,
    ) async {
      var passed = false;
      try {
        passed = await probe();
      } catch (_) {
        passed = false;
      }
      stages.add(
        StageOutcome(
          kind: kind,
          verdict: passed ? StageVerdict.passed : StageVerdict.failed,
          detail: passed ? passDetail : failDetail,
        ),
      );
      return passed;
    }

    var alive = await run(
      CheckStageKind.dns,
      () => dnsProbe(host),
      'the name resolves',
      'the name does not resolve',
    );
    if (alive) {
      alive = await run(
        CheckStageKind.tcp,
        () => tcpProbe(host, port),
        'a TCP connection to port $port opens',
        'no TCP connection to port $port',
      );
    }
    if (alive) {
      alive = await run(
        CheckStageKind.tls,
        () => tlsProbe(host, port),
        'the TLS handshake completes',
        'the TLS handshake fails',
      );
    }
    if (alive) {
      int? status;
      var answered = false;
      try {
        status = await httpProbe(host);
        answered = status != null;
      } catch (_) {
        answered = false;
      }
      stages.add(
        StageOutcome(
          kind: CheckStageKind.http,
          verdict: answered ? StageVerdict.passed : StageVerdict.failed,
          detail: answered
              ? 'the server answers HTTP $status'
              : 'no HTTP response arrives',
        ),
      );
    }
    // The ladder is always complete: stages the check
    // never reached are present as notRun, in order.
    for (final kind in CheckStageKind.values) {
      if (!stages.any((s) => s.kind == kind)) {
        stages.add(
          StageOutcome(kind: kind, verdict: StageVerdict.notRun, detail: ''),
        );
      }
    }
    stages.sort((a, b) => a.kind.index.compareTo(b.kind.index));
    return StagedAddressCheck(host: host, port: port, stages: stages);
  }

  /// Build 2159 (B11): the exit identity in one direction
  /// — through the tunnel ([ExitDirection.proxy]) or
  /// direct. Null when the seam could not measure it.
  /// Needs the reads opt-in.
  Future<ExitSnapshot?> exitInfo(ExitDirection direction) async {
    _requireReads('exitInfo');
    return exitLookup(direction);
  }

  /// Build 2159 (B11): both directions at once — the pair
  /// an assistant answers "am I leaking?" with. Needs the
  /// reads opt-in (checked once, before either lookup).
  Future<({ExitSnapshot? proxy, ExitSnapshot? direct})>
  exitInfoBothDirections() async {
    _requireReads('exitInfoBothDirections');
    final proxy = await exitLookup(ExitDirection.proxy);
    final direct = await exitLookup(ExitDirection.direct);
    return (proxy: proxy, direct: direct);
  }

  /// Build 2159 (B11): the switchable exits. Needs the
  /// reads opt-in — listing is a read even though the
  /// switch it enables is a change.
  Future<List<AssistantExit>> listExits() async {
    _requireReads('listExits');
    return exitLister();
  }

  /// Build 2159 (B11): switch the live session's exit.
  /// Needs the CHANGES opt-in — the reads opt-in alone
  /// refuses, and the refusal lands before the seam is
  /// touched, so a refused switch changes nothing.
  Future<AssistantSwitchResult> switchExit(String exitId) async {
    _requireChanges('switchExit');
    final accepted = await switchPerformer(exitId);
    return AssistantSwitchResult(
      ok: accepted,
      exitId: exitId,
      message: accepted
          ? 'Switched the exit to $exitId.'
          : 'The engine did not accept the switch to $exitId.',
    );
  }

  /// Build 2159 (B11): search the profile/server catalog.
  /// Pure over the injected [catalog]: case-insensitive
  /// substring match on name and detail; a blank query
  /// matches nothing (an assistant search with no terms
  /// has no honest answer). Needs the reads opt-in.
  List<AssistantCatalogEntry> searchCatalog(
    String query, {
    required List<AssistantCatalogEntry> catalog,
  }) {
    _requireReads('searchCatalog');
    final needle = query.trim().toLowerCase();
    if (needle.isEmpty) return const [];
    return [
      for (final entry in catalog)
        if (entry.name.toLowerCase().contains(needle) ||
            entry.detail.toLowerCase().contains(needle))
          entry,
    ];
  }
}
