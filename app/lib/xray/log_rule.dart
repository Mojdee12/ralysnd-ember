/// Build 2159 (B16): create a routing rule from a log line.
///
/// Pure extraction, no I/O. The input shapes are the ones
/// this tree actually shows the user:
/// - The Xray core log the Logs page tails verbatim
///   (lib/ui/ember/xray_logs_page.dart; the text comes from
///   XrayController.readLogs, lib/xray/xray_controller.dart
///   line 12378). The vendored core (patterniha/xray-core,
///   XTLS v26.11.1) writes, among others:
///     `2026/11/29 07:12:03 [Info] [386294736] app/dispatcher: sniffed domain: www.example.com`
///     `2026/11/29 07:12:03 [Info] [386294736] proxy/vless/outbound: tunneling request to tcp:www.example.com:443 via 203.0.113.7:443`
///     `2026/11/29 07:12:03 127.0.0.1:54321 accepted tcp:www.example.com:443 [socks -> proxy]`
///   (the last is the core's access-log shape for a session).
/// - The sing-box sidecar's log lines (the sidecar serves
///   the protocols in lib/xray/singbox_config.dart):
///     `+0300 2026-11-29 07:12:03 INFO [12345678 0ms] inbound/mixed[in]: inbound connection to www.example.com:443`
/// - A bare connection target `host:port` — the shape the
///   connections table shows as a destination
///   (lib/ui/connections_view.dart, the always-shown
///   destination column).
///
/// A line with no extractable target returns null — never a
/// garbage rule. An IP target drafts an ip condition; a
/// domain target drafts a domain condition; the port and
/// the network ride along as their own conditions when the
/// line carries them.

import 'dart:io';

import 'rule_builder_model.dart';

/// Build 2159 (B16): what a log line named — a domain or an
/// IP, plus the port and network when the line carried them.
class LogTarget {
  final String? domain;
  final String? ip;
  final int? port;
  final String? network; // 'tcp' | 'udp'

  const LogTarget({this.domain, this.ip, this.port, this.network});

  bool get hasTarget => domain != null || ip != null;
}

final _sniffedDomain = RegExp(r'sniffed domain:\s*([A-Za-z0-9._-]+)');
final _accepted = RegExp(
  r'accepted\s+(tcp|udp):(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9._-]+):(\d{1,5})\b',
);
final _toTarget = RegExp(
  r'(?:request to|detour .*? for|connection to|packet to|for|to)\s+'
  r'(tcp|udp):(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9._-]+):(\d{1,5})\b',
);
final _singBoxTo = RegExp(
  r'(?:connection|packet) to\s+(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9._-]+):(\d{1,5})\b',
);
final _bareTarget = RegExp(
  r'^(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9._-]+):(\d{1,5})$',
);

LogTarget? _fromHostPort(String host, String portText, {String? network}) {
  final port = int.tryParse(portText);
  if (port == null || port < 1 || port > 65535) return null;
  final h = host.startsWith('[') && host.endsWith(']')
      ? host.substring(1, host.length - 1)
      : host;
  final addr = InternetAddress.tryParse(h);
  if (addr != null) {
    return LogTarget(ip: h, port: port, network: network);
  }
  final domain = _cleanDomain(h);
  if (domain == null) return null;
  return LogTarget(domain: domain, port: port, network: network);
}

String? _cleanDomain(String raw) {
  final d = raw.trim().toLowerCase().replaceAll(RegExp(r'\.$'), '');
  if (d.isEmpty || d.length > 253) return null;
  if (!d.contains('.')) return null; // a bare word is not a target
  if (d.contains('..') || d.startsWith('.') || d.contains('_')) return null;
  final label = RegExp(r'^[a-z0-9]([a-z0-9-]*[a-z0-9])?$');
  for (final part in d.split('.')) {
    if (part.isEmpty || part.length > 63 || !label.hasMatch(part)) {
      return null;
    }
  }
  return d;
}

/// Build 2159 (B16): extract the target of one log line, or
/// null when the line names none. The patterns run most
/// specific first, so the client's own address in an
/// `accepted` line (which precedes the target) is never
/// mistaken for it.
LogTarget? extractLogTarget(String line) {
  final text = line.trim();
  if (text.isEmpty) return null;

  final sniffed = _sniffedDomain.firstMatch(text);
  if (sniffed != null) {
    final domain = _cleanDomain(sniffed.group(1)!);
    if (domain != null) return LogTarget(domain: domain);
  }
  final accepted = _accepted.firstMatch(text);
  if (accepted != null) {
    return _fromHostPort(
      accepted.group(2)!,
      accepted.group(3)!,
      network: accepted.group(1),
    );
  }
  final to = _toTarget.firstMatch(text);
  if (to != null) {
    return _fromHostPort(to.group(2)!, to.group(3)!, network: to.group(1));
  }
  final singBox = _singBoxTo.firstMatch(text);
  if (singBox != null) {
    return _fromHostPort(singBox.group(1)!, singBox.group(2)!);
  }
  final bare = _bareTarget.firstMatch(text);
  if (bare != null) {
    return _fromHostPort(bare.group(1)!, bare.group(2)!);
  }
  return null;
}

/// Build 2159 (B16): draft a builder-model rule (B6) for a
/// log line — one all-of group holding the domain or ip
/// condition, plus the port and network conditions when the
/// line carried them. Null when the line names no target.
/// The draft is disabled-by-review: it is a starting point
/// the user edits in the builder, so [outboundTag] defaults
/// to 'direct' and the caller decides when it goes live.
BuilderRule? draftRuleFromLogLine(
  String line, {
  String outboundTag = 'direct',
  String id = 'from-log',
}) {
  final target = extractLogTarget(line);
  if (target == null || !target.hasTarget) return null;
  final conditions = <RuleCondition>[
    if (target.domain != null)
      RuleCondition(
        kind: RuleConditionKind.domain,
        values: [target.domain!],
      ),
    if (target.ip != null)
      RuleCondition(kind: RuleConditionKind.ip, values: [target.ip!]),
    if (target.port != null)
      RuleCondition(
        kind: RuleConditionKind.port,
        values: ['${target.port}'],
      ),
    if (target.network != null)
      RuleCondition(
        kind: RuleConditionKind.network,
        values: [target.network!],
      ),
  ];
  return BuilderRule(
    id: id,
    name: target.domain ?? target.ip ?? '',
    outboundTag: outboundTag,
    root: ConditionGroup(logic: GroupLogic.all, conditions: conditions),
  );
}
