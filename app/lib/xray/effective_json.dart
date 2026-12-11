/// Build 2159 (B8): Effective core JSON per node — a
/// field-level diff between a profile's stored JSON
/// (`Profile.toJson`) and the EFFECTIVE config the builder
/// generates for it, with a reason attached to every change.
///
/// NOT WIRED IN 2159: no page route or menu entry opens the
/// viewer yet (see the C6 wiring spec). The feature defaults
/// OFF. Obtaining the effective config needs NO new builder
/// surface: `buildTunnelConfig(profile, settings)` is a pure
/// function already called without connecting by the build
/// 2149 per-config diagnostics (profile_editor.dart, the
/// `_diagnosticsSection` DNS read-back) — the caller builds
/// the config string, decodes it, and hands both sides here.
///
/// Reason honesty rule: a change is labelled with a known
/// transform ONLY when its path matches that transform's
/// annotation below; anything else is [reasonBuilderOutput].
/// A plausible-sounding but wrong reason is worse than none.
library;

import 'dart:convert';

/// Build 2159 (B8): the fallback reason — the change is
/// real, but no known builder transform claims its path.
const reasonBuilderOutput = 'builder output';

/// Build 2159 (B8): known-transform reason strings. These
/// are the only non-fallback reasons the differ can emit,
/// each backed by the config_builder.dart site named in
/// [transformAnnotations].
const reasonStreamSettings = 'stream-settings completion';
const reasonDnsInjection = 'DNS injection';
const reasonMux = 'mux application';
const reasonFragment = 'fragment application';
const reasonBalancerWrap = 'balancer wrap';
const reasonUnderlayChain = 'underlay/dialerProxy chaining';
const reasonSniffing = 'sniffing';
const reasonStats = 'stats section';
const reasonResolveStamp = 'server-name resolve stamp';

/// Build 2159 (B8): how one field differs.
enum EffectiveChangeKind { added, removed, changed }

/// Build 2159 (B8): one field-level change. [path] uses
/// dotted keys with `[i]` list indices, rooted at the
/// compared values (e.g. `outbounds[0].streamSettings.
/// tlsSettings.serverName`, `dns.servers[0]`). [from] is
/// null for an added field, [to] null for a removed one.
class EffectiveChange {
  const EffectiveChange({
    required this.path,
    required this.kind,
    required this.from,
    required this.to,
    required this.reason,
  });

  final String path;
  final EffectiveChangeKind kind;
  final Object? from;
  final Object? to;
  final String reason;

  Map<String, dynamic> toJson() => {
    'path': path,
    'kind': kind.name,
    'from': from,
    'to': to,
    'reason': reason,
  };

  @override
  String toString() => '${kind.name} $path ($reason)';
}

/// Build 2159 (B8): one annotation rule — the path segments
/// it claims and the reason it stamps. Matching is by path
/// SEGMENT (never substring), so `dns` the section cannot
/// be claimed by a profile field that merely contains the
/// letters.
class TransformAnnotation {
  const TransformAnnotation({
    required this.reason,
    required this.anySegment,
    this.firstSegmentOnly = false,
    this.builderSite = '',
  });

  /// The reason stamped on a matching change.
  final String reason;

  /// Path segments (map keys) that claim this transform.
  final Set<String> anySegment;

  /// True when only the FIRST segment may claim it (the
  /// top-level generated sections: dns, stats, api, policy).
  final bool firstSegmentOnly;

  /// Where in config_builder.dart the transform lives —
  /// documentation for maintainers, not used in matching.
  final String builderSite;
}

/// Build 2159 (B8): the annotation table for the
/// transformations config_builder is known to perform,
/// enumerated from recon of config_builder.dart (2159).
/// ORDER MATTERS: the first matching rule wins, so the
/// specific claims (dialerProxy, finalmask, mux) precede
/// the broad streamSettings claim that contains them.
///
/// - stream-settings completion: `_streamSettings`
///   (network/security defaults, tlsSettings serverName
///   falling back to the profile address, alpn splitting,
///   per-transport settings, realitySettings).
/// - DNS injection: `_dnsSection` — the whole top-level
///   `dns` section (servers, hosts pins, queryStrategy)
///   plus `fakedns` when enabled.
/// - mux application: `buildOutbound`'s muxPart — the
///   outbound's `mux` block.
/// - fragment application: the `frag` chain —
///   `sockopt.dialerProxy: 'frag'`, the fragment finalmask
///   entry, and the frag outbound's `fragment` block.
/// - balancer wrap: `buildBalancerTunnelConfig` — the
///   `observatory` section, `routing.balancers`, and any
///   rule's `balancerTag`.
/// - underlay/dialerProxy chaining: `_chainThroughUnderlay`
///   — `sockopt.dialerProxy` naming an underlay tag
///   (psiphon/warp/dnstt/olcrtc/zapret) and the ECH
///   lookup's `echSockopt`.
/// - sniffing: `_inbounds` — every inbound's `sniffing`.
/// - stats: the top-level `stats`, `api` and `policy`
///   sections the tunnel config always carries.
/// - server-name resolve stamp: `_stampServerNameResolve`
///   — the sockopt `domainStrategy`/`happyEyeballs` pair
///   (claimed via `happyEyeballs`, its distinctive key;
///   a bare sockopt change falls through to the
///   stream-settings claim, which is also true).
const transformAnnotations = <TransformAnnotation>[
  TransformAnnotation(
    reason: reasonBalancerWrap,
    anySegment: {'observatory', 'balancers', 'balancerTag'},
    builderSite: 'buildBalancerTunnelConfig',
  ),
  TransformAnnotation(
    reason: reasonFragment,
    anySegment: {'finalmask', 'fragment'},
    builderSite: 'buildOutbound fragment block / _fragmentOutbound',
  ),
  TransformAnnotation(
    reason: reasonUnderlayChain,
    anySegment: {'echSockopt'},
    builderSite: '_chainThroughUnderlay / ECH wiring',
  ),
  TransformAnnotation(
    reason: reasonMux,
    anySegment: {'mux'},
    builderSite: 'buildOutbound muxPart',
  ),
  TransformAnnotation(
    reason: reasonDnsInjection,
    anySegment: {'dns', 'fakedns'},
    firstSegmentOnly: true,
    builderSite: '_dnsSection',
  ),
  TransformAnnotation(
    reason: reasonSniffing,
    anySegment: {'sniffing'},
    builderSite: '_inbounds',
  ),
  TransformAnnotation(
    reason: reasonStats,
    anySegment: {'stats', 'api', 'policy'},
    firstSegmentOnly: true,
    builderSite: 'buildTunnelConfig sections',
  ),
  TransformAnnotation(
    reason: reasonResolveStamp,
    anySegment: {'happyEyeballs'},
    builderSite: '_stampServerNameResolve',
  ),
  TransformAnnotation(
    reason: reasonStreamSettings,
    anySegment: {'streamSettings'},
    builderSite: '_streamSettings',
  ),
];

/// The path segments of [path] (map keys only; list indices
/// are not segments).
List<String> _segmentsOf(String path) => [
  for (final part in path.split('.'))
    if (part.isNotEmpty) part.replaceAll(RegExp(r'\[\d+\]$'), ''),
];

/// Build 2159 (B8): the reason for a change at [path] —
/// the first annotation whose segment set claims it, else
/// [reasonBuilderOutput]. A `dialerProxy` change is
/// special-cased on its VALUE, the one place a path alone
/// cannot tell two transforms apart: `'frag'` is the
/// fragment chain, any other tag is an underlay chain.
String reasonForChange(String path, {Object? to}) {
  final segments = _segmentsOf(path);
  if (segments.isNotEmpty && segments.last == 'dialerProxy') {
    return to == 'frag' ? reasonFragment : reasonUnderlayChain;
  }
  for (final rule in transformAnnotations) {
    if (rule.firstSegmentOnly) {
      if (segments.isNotEmpty && rule.anySegment.contains(segments.first)) {
        return rule.reason;
      }
      continue;
    }
    if (segments.any(rule.anySegment.contains)) return rule.reason;
  }
  return reasonBuilderOutput;
}

bool _deepEquals(Object? a, Object? b) {
  if (a is Map && b is Map) {
    if (a.length != b.length) return false;
    for (final k in a.keys) {
      if (!b.containsKey(k) || !_deepEquals(a[k], b[k])) return false;
    }
    return true;
  }
  if (a is List && b is List) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (!_deepEquals(a[i], b[i])) return false;
    }
    return true;
  }
  return a == b;
}

/// Build 2159 (B8): the field-level change list between
/// [original] and [effective] — any two decoded JSON
/// values (maps, lists, scalars). Identical inputs yield
/// an empty list. Map keys are visited in sorted order so
/// the output is stable for display and tests; a subtree
/// that appears or vanishes whole is reported as ONE
/// change at its root path, not one per leaf — the page
/// shows the subtree as the from/to value.
List<EffectiveChange> diffEffectiveJson(Object? original, Object? effective) {
  final out = <EffectiveChange>[];
  void walk(Object? a, Object? b, String path) {
    if (_deepEquals(a, b)) return;
    if (a is Map && b is Map) {
      final keys = <String>{
        for (final k in a.keys) k.toString(),
        for (final k in b.keys) k.toString(),
      }.toList()..sort();
      for (final k in keys) {
        final childPath = path.isEmpty ? k : '$path.$k';
        if (!a.containsKey(k)) {
          out.add(
            EffectiveChange(
              path: childPath,
              kind: EffectiveChangeKind.added,
              from: null,
              to: b[k],
              reason: reasonForChange(childPath, to: b[k]),
            ),
          );
        } else if (!b.containsKey(k)) {
          out.add(
            EffectiveChange(
              path: childPath,
              kind: EffectiveChangeKind.removed,
              from: a[k],
              to: null,
              reason: reasonForChange(childPath),
            ),
          );
        } else {
          walk(a[k], b[k], childPath);
        }
      }
      return;
    }
    if (a is List && b is List) {
      final shared = a.length < b.length ? a.length : b.length;
      for (var i = 0; i < shared; i++) {
        walk(a[i], b[i], '$path[$i]');
      }
      for (var i = shared; i < a.length; i++) {
        out.add(
          EffectiveChange(
            path: '$path[$i]',
            kind: EffectiveChangeKind.removed,
            from: a[i],
            to: null,
            reason: reasonForChange('$path[$i]'),
          ),
        );
      }
      for (var i = shared; i < b.length; i++) {
        out.add(
          EffectiveChange(
            path: '$path[$i]',
            kind: EffectiveChangeKind.added,
            from: null,
            to: b[i],
            reason: reasonForChange('$path[$i]', to: b[i]),
          ),
        );
      }
      return;
    }
    out.add(
      EffectiveChange(
        path: path,
        kind: EffectiveChangeKind.changed,
        from: a,
        to: b,
        reason: reasonForChange(path, to: b),
      ),
    );
  }

  walk(original, effective, '');
  return out;
}

/// Build 2159 (B8): decode a generated config string (the
/// compact JSON `buildTunnelConfig` returns) into the map
/// the differ and the page consume. Unparseable input —
/// or JSON that is not an object — yields null, never a
/// throw: a diagnostics surface must not break on the
/// thing it is diagnosing.
Map<String, dynamic>? decodeEffectiveConfig(String configJson) {
  try {
    final v = jsonDecode(configJson);
    return v is Map ? v.cast<String, dynamic>() : null;
  } catch (_) {
    return null;
  }
}

/// Build 2159 (B8): the effective OUTBOUND for a profile
/// inside a full generated config — the entry tagged
/// `proxy`, or the first outbound when no entry carries
/// that tag (a balancer config's members are `proxy-N`).
/// This is the side of the comparison that corresponds to
/// the profile; the full config's other sections (dns,
/// inbounds, routing…) are builder-generated wholesale and
/// diffing them against a flat profile record would only
/// list them as added, which the annotation table already
/// explains at the full-config level.
Map<String, dynamic>? effectiveOutboundOf(Map<String, dynamic> fullConfig) {
  final outbounds = fullConfig['outbounds'];
  if (outbounds is! List) return null;
  Map<String, dynamic>? first;
  for (final o in outbounds) {
    if (o is! Map) continue;
    final map = o.cast<String, dynamic>();
    first ??= map;
    if (map['tag'] == 'proxy') return map;
  }
  return first;
}

/// Build 2159 (B8): a compact one-line rendering of a
/// change value for the change list — scalars verbatim,
/// containers as truncated pretty JSON.
String summarizeChangeValue(Object? value, {int maxLength = 120}) {
  if (value == null) return '—';
  if (value is String || value is num || value is bool) return '$value';
  final text = const JsonEncoder.withIndent('  ').convert(value);
  if (text.length <= maxLength) return text;
  return '${text.substring(0, maxLength)}…';
}

/// Build 2183 (diag bundle F3): the redacted effective
/// config for the diagnostics bundle — the `dns` and
/// `routing` sections plus each inbound's `sniffing`,
/// pretty-printed. The outbounds (addresses, SNI, keys)
/// are never emitted at all, and a denylist scrub runs
/// over the emitted sections as defence in depth, so a
/// builder change that moved a secret into `dns` or
/// `routing` still cannot leak it. The scrub keeps
/// resolver addresses: a DNS server's address is the
/// remote-DNS diagnostic value the session header
/// already prints, not an outbound endpoint.
/// Unparseable input yields a one-line note, never a
/// throw: a diagnostics surface must not break on the
/// thing it is diagnosing.
const redactedConfigSecretKeys = <String>{
  'password',
  'uuid',
  'privateKey',
  'publicKey',
  'psk',
  'serverName',
  'sni',
  'token',
  'secret',
};

Object? _scrubRedacted(Object? value) {
  if (value is Map) {
    return {
      for (final e in value.entries)
        e.key.toString(): redactedConfigSecretKeys.contains(e.key.toString())
            ? '(redacted)'
            : _scrubRedacted(e.value),
    };
  }
  if (value is List) return [for (final v in value) _scrubRedacted(v)];
  return value;
}

/// The redacted effective config text for a generated
/// config string (the compact JSON `buildTunnelConfig`
/// returns): `dns` + `routing` + inbound `sniffing`
/// only, secrets scrubbed. See the contract above.
String redactedEffectiveConfigText(String configJson) {
  final full = decodeEffectiveConfig(configJson);
  if (full == null) return '(effective config unavailable)';
  final out = <String, dynamic>{};
  if (full['dns'] is Map) out['dns'] = _scrubRedacted(full['dns']);
  if (full['routing'] is Map) {
    out['routing'] = _scrubRedacted(full['routing']);
  }
  final inbounds = full['inbounds'];
  if (inbounds is List) {
    final sniffing = [
      for (final i in inbounds)
        if (i is Map && i['sniffing'] is Map)
          {'sniffing': _scrubRedacted(i['sniffing'])},
    ];
    if (sniffing.isNotEmpty) out['inbounds'] = sniffing;
  }
  if (out.isEmpty) {
    return '(effective config has no dns/routing/sniffing sections)';
  }
  return const JsonEncoder.withIndent('  ').convert(out);
}
