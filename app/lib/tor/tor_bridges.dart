import 'dart:convert';

/// Tor bridge handling (build 2172): the built-in bridge list
/// (assets/tor/builtin-bridges.json, fetched from the Moat
/// builtin endpoint at pre-flight — Orbot's build-time shape),
/// the Tor Project's fallback order for censored networks,
/// and the log redaction that keeps bridge lines — which are
/// SECRETS for logging purposes (plan §3.5) — out of every
/// log surface and diagnostics export.

/// The fallback order (Tor Project, Nov 2026, plan §3.3):
/// WebTunnel first, then obfs4, then Snowflake, meek as the
/// slow last resort. The built-in list contains obfs4,
/// snowflake and meek lines only — WebTunnel built-ins do not
/// exist (Moat serves them per-request), so the order is
/// applied among what exists; user-supplied lines can carry
/// WebTunnel.
const torTransportOrder = ['webtunnel', 'obfs4', 'snowflake', 'meek'];

/// Normalises a bridge line's transport token to the torrc /
/// IPtProxy vocabulary: the built-in meek lines are written
/// `meek_lite …` and group under 'meek' here, while their
/// ClientTransportPlugin name stays `meek_lite`.
String torBridgeTransport(String line) {
  final first = line.trim().split(RegExp(r'\s+')).first.toLowerCase();
  return switch (first) {
    'meek_lite' || 'meek-azure' => 'meek',
    _ => first,
  };
}

/// The ClientTransportPlugin transport name for a group:
/// meek bridges ride IPtProxy's `meek_lite`.
String torPluginName(String transport) =>
    transport == 'meek' ? 'meek_lite' : transport;

/// Parses the built-in bridges document (Moat shape:
/// {transport: [line, …]}). Unknown keys are kept under
/// their own name; blank lines are dropped. Never throws —
/// a malformed asset reads as an empty list, and the Tor
/// page then offers Direct + custom lines only.
Map<String, List<String>> parseBuiltinBridges(String jsonText) {
  try {
    final doc = jsonDecode(jsonText);
    if (doc is! Map) return const {};
    final out = <String, List<String>>{};
    for (final e in doc.entries) {
      final key = e.key.toString().toLowerCase();
      final group = key == 'meek-azure' ? 'meek' : key;
      final lines = <String>[];
      if (e.value is List) {
        for (final v in e.value as List) {
          final line = v.toString().trim();
          if (line.isNotEmpty) lines.add(line);
        }
      }
      if (lines.isNotEmpty) out[group] = [...(out[group] ?? []), ...lines];
    }
    return out;
  } catch (_) {
    return const {};
  }
}

/// The transports to try, in fallback order, starting at
/// [selected] ('direct' tries nothing else; 'custom' is the
/// user's own lines only). Transports with no available
/// bridge lines are skipped by the caller.
List<String> torAttemptOrder(String selected) {
  if (selected == 'direct' || selected == 'custom') return [selected];
  final start = torTransportOrder.indexOf(selected);
  if (start < 0) return const ['direct'];
  return torTransportOrder.sublist(start);
}

/// Splits user-supplied text (paste or QR) into bridge
/// lines: one per line, `Bridge ` prefixes and surrounding
/// whitespace stripped, blanks and comments dropped.
List<String> parseBridgeLines(String text) {
  final out = <String>[];
  for (final raw in text.split('\n')) {
    var line = raw.trim();
    if (line.isEmpty || line.startsWith('#')) continue;
    if (line.toLowerCase().startsWith('bridge ')) {
      line = line.substring(7).trim();
    }
    if (line.isNotEmpty) out.add(line);
  }
  return out;
}

/// Groups bridge lines by normalised transport, preserving
/// the fallback order between groups.
Map<String, List<String>> groupBridgeLines(List<String> lines) {
  final out = <String, List<String>>{};
  for (final line in lines) {
    final t = torBridgeTransport(line);
    out[t] = [...(out[t] ?? []), line];
  }
  return out;
}

/// A line that LOOKS like a bridge line (transport token +
/// address + fingerprint/cert material). Used by the
/// redactor as a second net, so a bridge line the caller
/// did not enumerate is still caught.
final _bridgeShape = RegExp(
  r'^(obfs4|webtunnel|snowflake|meek_lite|meek)\s+\S+',
  caseSensitive: false,
);

/// Redacts bridge lines from a log line (plan §3.5): any
/// occurrence of a known bridge line — or of its distinctive
/// cert=/fingerprint material — and any whole line shaped
/// like a bridge line is replaced. The Tor log view applies
/// this to EVERY line by default; diagnostics exports never
/// receive Tor log lines at all (the controller keeps them
/// out of the shared journal).
String redactTorLogLine(String line, List<String> bridgeLines) {
  var out = line;
  for (final bridge in bridgeLines) {
    if (bridge.isEmpty) continue;
    if (out.contains(bridge)) out = out.replaceAll(bridge, '[bridge redacted]');
    // The distinctive parameters travel even when the full
    // line does not (tor echoes cert= in its own notices).
    for (final token in bridge.split(RegExp(r'\s+'))) {
      if (token.startsWith('cert=') ||
          token.startsWith('fingerprint=') ||
          token.startsWith('url=')) {
        if (out.contains(token)) {
          out = out.replaceAll(token, '[bridge redacted]');
        }
      }
    }
  }
  final trimmed = out.trimLeft();
  if (_bridgeShape.hasMatch(trimmed) &&
      (trimmed.contains('cert=') ||
          trimmed.contains('fingerprint=') ||
          trimmed.split(' ').length >= 3)) {
    return '[bridge redacted]';
  }
  return out;
}

/// Redacts a whole log block, line by line.
String redactTorLog(String log, List<String> bridgeLines) =>
    log.split('\n').map((l) => redactTorLogLine(l, bridgeLines)).join('\n');
