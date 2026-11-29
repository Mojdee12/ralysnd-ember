/// Build 2159 (B14): subscription domain pre-resolution.
///
/// NEW FILE — a pure transform over parsed [Profile]s.
/// When a subscription is imported (or refreshed) with the
/// gate on, each profile whose server ADDRESS is a hostname
/// is rewritten so the address is a resolved IP — the
/// connect then never depends on the (possibly poisoned or
/// blocked) DNS lookup for the server name — while the
/// original hostname is preserved everywhere the protocol
/// needs it, following the config builder's own conventions
/// (lib/xray/config_builder.dart):
///
/// - TLS streams: the builder emits
///   `serverName: p.sni.isEmpty ? p.address : p.sni`
///   (config_builder.dart, TLS branch) — so an empty SNI
///   would silently become the IP after this transform.
///   Rule: when [Profile.sni] is empty, it is set to the
///   original hostname. A link-provided SNI is untouched.
/// - REALITY: the builder emits `serverName: p.sni`
///   verbatim — same rule (empty SNI ← hostname).
/// - Hysteria2: the builder derives
///   `hy2Sni = p.sni.isEmpty ? p.address : p.sni` — same
///   rule. TUIC follows the same rule unless the profile
///   carries `disableSni` (its SNI is suppressed anyway).
/// - Transports that carry a Host name — ws / http / h2 /
///   httpupgrade / xhttp: the builder emits the Host header
///   / host list from [Profile.host] only when non-empty;
///   with an empty host the core falls back to the dial
///   address, which after this transform is the IP. Rule:
///   an empty [Profile.host] on those transports is set to
///   the original hostname; a link-provided host is kept.
/// - gRPC: the builder emits `authority` only from
///   [Profile.grpcAuthority]; empty means the core default
///   (the server name). Rule: an empty authority on a grpc
///   profile is set to the original hostname.
/// - WireGuard: the endpoint is [Profile.address] +
///   [Profile.port] (host:port at emit time) and WireGuard
///   has no SNI/host concept — only the address changes.
/// - Shadowsocks: NO SNI/host change (per spec) — only the
///   address changes; an ss profile's stream fields stay
///   exactly as imported.
///
/// Profiles already on an IP literal pass through unchanged
/// (the same instance). A hostname the resolver cannot
/// resolve keeps its original profile and a recorded note
/// in [PreresolveReport.notes] — never a half-rewritten
/// profile, never a silent drop.
///
/// DEFAULT OFF: nothing here runs until the wiring spec's
/// `subPreresolve` settings gate (default false) applies
/// [preresolveProfiles] on the subscription import path.
library;

import 'xray_models.dart';

/// Build 2159 (B14): the injectable resolver — hostname →
/// candidate IPs (empty = unresolvable). Production wiring
/// uses a DNS lookup (see the wiring spec); tests inject a
/// table.
typedef HostResolver = Future<List<String>> Function(String hostname);

/// Build 2159 (B14): what the transform did, per profile
/// kind, plus the notes for hostnames kept unresolved.
class PreresolveReport {
  const PreresolveReport({
    required this.resolved,
    required this.alreadyIp,
    required this.unresolved,
    required this.notes,
  });

  /// Profiles rewritten to a resolved IP.
  final int resolved;

  /// Profiles whose address already was an IP literal.
  final int alreadyIp;

  /// Profiles kept on their hostname (resolver failed).
  final int unresolved;

  /// One note per unresolved hostname, naming it.
  final List<String> notes;
}

/// Build 2159 (B14): the transform's output — new profile
/// list (same order, same ids) + the [PreresolveReport].
class PreresolveOutcome {
  const PreresolveOutcome({required this.profiles, required this.report});

  final List<Profile> profiles;
  final PreresolveReport report;
}

final _ipv4Pattern = RegExp(r'^\d{1,3}(\.\d{1,3}){3}$');

/// Build 2159 (B14): true when [address] is already an IP
/// literal (IPv4, or IPv6 with/without brackets) — such
/// profiles never reach the resolver.
bool isIpLiteral(String address) {
  final a = address.trim();
  if (_ipv4Pattern.hasMatch(a)) {
    return a.split('.').every((o) {
      final n = int.tryParse(o);
      return n != null && n >= 0 && n <= 255;
    });
  }
  final bare = a.startsWith('[') && a.endsWith(']')
      ? a.substring(1, a.length - 1)
      : a;
  // An IPv6 literal always contains a colon; a hostname
  // never does (ports live in Profile.port, not address).
  return bare.contains(':') && Uri.tryParse('http://[$bare]/') != null;
}

/// Build 2159 (B14): preserves the original hostname on one
/// already-copied profile per the builder conventions in
/// the library doc. [hostname] is the profile's ORIGINAL
/// address. Mutates and returns [p] (a copy — see
/// [preresolveProfiles]).
Profile preserveHostname(Profile p, String hostname) {
  final proto = p.protocol;

  // WireGuard: endpoint only, no name fields exist.
  if (proto == Protocol.wireguard) return p;

  // Shadowsocks: no SNI/host change, per spec.
  if (proto == Protocol.shadowsocks) return p;

  // SNI preservation for the TLS-shaped protocols.
  final sniBearing =
      p.security == 'tls' ||
      p.security == 'reality' ||
      proto == Protocol.hysteria2 ||
      (proto == Protocol.tuic && !p.disableSni);
  if (sniBearing && p.sni.isEmpty) {
    p.sni = hostname;
  }

  // Host-header preservation for the name-carrying
  // transports (any protocol riding them).
  const hostTransports = {'ws', 'http', 'h2', 'httpupgrade', 'xhttp', 'splithttp'};
  if (hostTransports.contains(p.network) && p.host.isEmpty) {
    p.host = hostname;
  }

  // gRPC authority preservation.
  if (p.network == 'grpc' && p.grpcAuthority.isEmpty) {
    p.grpcAuthority = hostname;
  }
  return p;
}

/// Build 2159 (B14): rewrites every hostname-addressed
/// profile in [profiles] to its resolved IP, preserving
/// the hostname per [preserveHostname]. Input profiles are
/// never mutated — rewritten profiles are [Profile.copy]s;
/// untouched profiles pass through as the same instance.
Future<PreresolveOutcome> preresolveProfiles(
  List<Profile> profiles, {
  required HostResolver resolver,
}) async {
  final out = <Profile>[];
  final notes = <String>[];
  var resolved = 0;
  var alreadyIp = 0;
  var unresolved = 0;
  // One lookup per distinct hostname per call.
  final cache = <String, List<String>>{};
  for (final profile in profiles) {
    final hostname = profile.address.trim();
    if (hostname.isEmpty || isIpLiteral(hostname)) {
      alreadyIp++;
      out.add(profile);
      continue;
    }
    final ips = cache[hostname] ??= await resolver(hostname);
    if (ips.isEmpty) {
      unresolved++;
      notes.add(
        'Could not resolve $hostname — the profile keeps '
        'its hostname and resolves at connect time.',
      );
      out.add(profile);
      continue;
    }
    final copy = profile.copy();
    copy.address = ips.first;
    preserveHostname(copy, hostname);
    resolved++;
    out.add(copy);
  }
  return PreresolveOutcome(
    profiles: out,
    report: PreresolveReport(
      resolved: resolved,
      alreadyIp: alreadyIp,
      unresolved: unresolved,
      notes: List.unmodifiable(notes),
    ),
  );
}
