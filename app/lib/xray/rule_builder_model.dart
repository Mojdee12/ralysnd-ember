/// Build 2159 (B6): the visual rule builder's tree model and
/// its compiler to the EXISTING Xray routing-rule shape.
///
/// Recon this model is built on (all in-tree):
/// - The only routing-rule representation the core config
///   consumes is the plain field-rule map emitted by
///   `_routingRules` in lib/xray/config_builder.dart
///   (lines 1735-1887): `{'type': 'field', 'domain': [...],
///   'ip': [...], 'port': '...', 'network': 'tcp,udp',
///   'inboundTag': [...], 'protocol': [...],
///   'outboundTag': ...}`. A field rule is an AND across its
///   fields and an OR inside each field's list; first match
///   wins. This compiler emits exactly that shape — no new
///   core-side shape is introduced.
/// - The fields the existing model supports are domain, ip,
///   port, network, protocol and inboundTag. There is NO
///   app/process field anywhere in the Xray rule path (the
///   per-app split is the Android VPN service's own bypass
///   list, lib/ui/bypass_apps_page.dart, not a routing-rule
///   field), so this model deliberately has no app/process
///   condition kind.
/// - Xray field rules have no negation operator. Negation is
///   therefore compiled honestly: De Morgan is pushed down
///   to the leaves, and a negated leaf is replaced by its
///   finite complement where one exists (port ranges within
///   1-65535, IPv4 CIDR complements, the sniffed-protocol
///   set, the tcp/udp network set). A negated domain or
///   inboundTag leaf has no finite complement; the compiler
///   drops that branch and records an issue instead of
///   emitting a rule that would lie.
///
/// Build 2159 (B9): a rule may carry [BuilderRule.blockHttpsSvcb].
/// The compiler then also produces the sing-box DNS fragments
/// that answer HTTPS (65) / SVCB (64) queries for the rule's
/// plain domains EMPTY, and records why the Xray path cannot
/// do the same (see [xrayHttpsSvcbGap]).

import 'dart:io';

/// Build 2159 (B9): why per-rule HTTPS/SVCB blocking has no
/// Xray emission in this tree, with the evidence. The Xray
/// DNS section `_dnsSection` (lib/xray/config_builder.dart
/// lines 1486-1710) builds server entries of the shape
/// `{address, domains, expectIPs, skipFallback, finalQuery,
/// tag}` — the vendored core (patterniha/xray-core, XTLS
/// v26.11.1; see lib/xray/vless_encryption.dart line 3) has
/// no per-server or per-domain query-type field, and its
/// `hosts` map answers names, not query types. The only
/// qtype-aware knob in the tree is the dns outbound's
/// `nonIPQuery: 'skip'` (config_builder.dart lines 2197-2199
/// and 2502-2504), which is global to that outbound, not
/// per-domain. Per-type blocking IS expressible on the
/// sing-box path: the vendored sing-box 1.14.4 (see
/// lib/xray/singbox_config.dart line 16) supports DNS rules
/// with `query_type` and the `predefined` action, which can
/// answer NOERROR with an empty answer section.
const String xrayHttpsSvcbGap =
    'Xray path: per-rule HTTPS/SVCB blocking is not '
    'expressible — the vendored XTLS v26.11.1 DNS server '
    'entries carry no query-type field (config_builder.dart '
    '_dnsSection) and the only qtype knob, the dns outbound '
    'nonIPQuery, is global. The flag compiles on the '
    'sing-box DNS path only.';

/// Build 2159 (B6): the condition fields the existing rule
/// model supports — see the file header for the evidence.
enum RuleConditionKind { domain, ip, port, network, protocol, inboundTag }

extension RuleConditionKindWire on RuleConditionKind {
  /// The key this kind occupies in a compiled field rule.
  String get ruleKey => switch (this) {
    RuleConditionKind.domain => 'domain',
    RuleConditionKind.ip => 'ip',
    RuleConditionKind.port => 'port',
    RuleConditionKind.network => 'network',
    RuleConditionKind.protocol => 'protocol',
    RuleConditionKind.inboundTag => 'inboundTag',
  };

  /// The human label the builder page shows (English only).
  String get label => switch (this) {
    RuleConditionKind.domain => 'Domain',
    RuleConditionKind.ip => 'IP',
    RuleConditionKind.port => 'Port',
    RuleConditionKind.network => 'Network',
    RuleConditionKind.protocol => 'Protocol',
    RuleConditionKind.inboundTag => 'Inbound tag',
  };
}

/// Build 2159 (B6): one field matcher — a kind plus its
/// values. Port values are Xray port specs ('443', '80,443',
/// '1000-2000'); network values are 'tcp' / 'udp'; the rest
/// are plain lists, in the same spelling the existing custom
/// lists use (bare domain = suffix match, 'geosite:ir',
/// 'geoip:private', CIDRs for ip).
class RuleCondition {
  RuleConditionKind kind;
  List<String> values;

  RuleCondition({required this.kind, List<String>? values})
    : values = values ?? <String>[];

  Map<String, dynamic> toJson() => {
    'kind': kind.name,
    'values': values,
  };

  factory RuleCondition.fromJson(Map<String, dynamic> j) {
    final name = j['kind'] is String ? j['kind'] as String : '';
    final kind = RuleConditionKind.values.firstWhere(
      (k) => k.name == name,
      orElse: () => RuleConditionKind.domain,
    );
    final raw = j['values'];
    return RuleCondition(
      kind: kind,
      values: [
        if (raw is List)
          for (final v in raw)
            if (v is String && v.trim().isNotEmpty) v.trim(),
      ],
    );
  }

  RuleCondition copy() =>
      RuleCondition(kind: kind, values: [...values]);

  @override
  bool operator ==(Object other) =>
      other is RuleCondition &&
      other.kind == kind &&
      _listEq(other.values, values);

  @override
  int get hashCode => Object.hash(kind, Object.hashAll(values));
}

/// Build 2159 (B6): how a group's children combine.
enum GroupLogic { all, any }

/// Build 2159 (B6): a condition group — all-of (AND) or
/// any-of (OR) over its [conditions] and its child [groups],
/// optionally negated (NOT). Groups nest ONE level: a child
/// group's own [groups] must stay empty; the compiler
/// reports a deeper tree as an issue and drops the too-deep
/// branch rather than guessing at it.
class ConditionGroup {
  GroupLogic logic;
  bool negated;
  List<RuleCondition> conditions;
  List<ConditionGroup> groups;

  ConditionGroup({
    this.logic = GroupLogic.all,
    this.negated = false,
    List<RuleCondition>? conditions,
    List<ConditionGroup>? groups,
  }) : conditions = conditions ?? <RuleCondition>[],
       groups = groups ?? <ConditionGroup>[];

  bool get isEmpty => conditions.isEmpty && groups.isEmpty;

  Map<String, dynamic> toJson() => {
    'logic': logic.name,
    'negated': negated,
    'conditions': [for (final c in conditions) c.toJson()],
    'groups': [for (final g in groups) g.toJson()],
  };

  factory ConditionGroup.fromJson(Map<String, dynamic> j) {
    List<T> list<T>(Object? raw, T Function(Map<String, dynamic>) make) => [
      if (raw is List)
        for (final v in raw)
          if (v is Map) make(v.cast<String, dynamic>()),
    ];
    return ConditionGroup(
      logic: j['logic'] == 'any' ? GroupLogic.any : GroupLogic.all,
      negated: j['negated'] == true,
      conditions: list(j['conditions'], RuleCondition.fromJson),
      groups: list(j['groups'], ConditionGroup.fromJson),
    );
  }

  ConditionGroup copy() => ConditionGroup(
    logic: logic,
    negated: negated,
    conditions: [for (final c in conditions) c.copy()],
    groups: [for (final g in groups) g.copy()],
  );

  @override
  bool operator ==(Object other) =>
      other is ConditionGroup &&
      other.logic == logic &&
      other.negated == negated &&
      _listEq(other.conditions, conditions) &&
      _listEq(other.groups, groups);

  @override
  int get hashCode => Object.hash(
    logic,
    negated,
    Object.hashAll(conditions),
    Object.hashAll(groups),
  );
}

/// Build 2162 (item 7, ThroneForAndroid v2.1.0 "Bypass
/// WARP"): the outbound tag a rule targets to leave through
/// the profile's OWN outbound, skipping the WARP exit leg.
/// The tag exists in a tunnel config ONLY while the WARP
/// chain overlay is active — config_builder retags the
/// profile outbound to exactly this value then
/// (config_builder's chainExitTag is this constant). The
/// rule builder offers it only under chainOverlay=='warp',
/// and buildTunnelConfig drops rules naming it whenever
/// the overlay is off, so a stored bypass rule can never
/// send the core a rule for a nonexistent outbound.
const bypassWarpOutboundTag = 'ember-exit';

/// Build 2162 (item 7): the rule builder's outbound
/// targets as (tag, label) pairs — the three standing tags
/// always, plus "Bypass WARP" ([bypassWarpOutboundTag])
/// only when [warpOverlay] (the controller's
/// chainOverlay=='warp'). No new setting: the existing
/// chainOverlay gate is the feature's on/off.
List<(String, String)> builderRuleOutboundTargets({
  required bool warpOverlay,
}) => [
  ('proxy', 'Proxy'),
  ('direct', 'Direct'),
  ('block', 'Block'),
  if (warpOverlay) (bypassWarpOutboundTag, 'Bypass WARP'),
];

/// Build 2159 (B6+B9): one builder rule — a name, the
/// outbound it sends matches to ('proxy', 'direct' or
/// 'block', the tags _routingRules already emits), its
/// condition tree, and the B9 HTTPS/SVCB flag.
class BuilderRule {
  String id;
  String name;
  String outboundTag;
  bool enabled;

  /// Build 2159 (B9): when true, the compiler also emits the
  /// sing-box DNS fragments answering HTTPS/SVCB queries for
  /// this rule's plain domains EMPTY (see the file header).
  bool blockHttpsSvcb;
  ConditionGroup root;

  BuilderRule({
    required this.id,
    this.name = '',
    this.outboundTag = 'proxy',
    this.enabled = true,
    this.blockHttpsSvcb = false,
    ConditionGroup? root,
  }) : root = root ?? ConditionGroup();

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'outboundTag': outboundTag,
    'enabled': enabled,
    'blockHttpsSvcb': blockHttpsSvcb,
    'root': root.toJson(),
  };

  factory BuilderRule.fromJson(Map<String, dynamic> j) {
    final rawRoot = j['root'];
    return BuilderRule(
      id: j['id'] is String ? j['id'] as String : '',
      name: j['name'] is String ? j['name'] as String : '',
      outboundTag: j['outboundTag'] is String
          ? j['outboundTag'] as String
          : 'proxy',
      enabled: j['enabled'] != false,
      blockHttpsSvcb: j['blockHttpsSvcb'] == true,
      root: rawRoot is Map
          ? ConditionGroup.fromJson(rawRoot.cast<String, dynamic>())
          : ConditionGroup(),
    );
  }

  BuilderRule copy() => BuilderRule(
    id: id,
    name: name,
    outboundTag: outboundTag,
    enabled: enabled,
    blockHttpsSvcb: blockHttpsSvcb,
    root: root.copy(),
  );

  @override
  bool operator ==(Object other) =>
      other is BuilderRule &&
      other.id == id &&
      other.name == name &&
      other.outboundTag == outboundTag &&
      other.enabled == enabled &&
      other.blockHttpsSvcb == blockHttpsSvcb &&
      other.root == root;

  @override
  int get hashCode =>
      Object.hash(id, name, outboundTag, enabled, blockHttpsSvcb, root);
}

/// Build 2159 (B6): a persisted set of builder rules — the
/// JSON round-trip the settings store will carry.
class BuilderRuleSet {
  List<BuilderRule> rules;
  BuilderRuleSet({List<BuilderRule>? rules}) : rules = rules ?? <BuilderRule>[];

  Map<String, dynamic> toJson() => {
    'version': 1,
    'rules': [for (final r in rules) r.toJson()],
  };

  factory BuilderRuleSet.fromJson(Map<String, dynamic> j) {
    final raw = j['rules'];
    return BuilderRuleSet(
      rules: [
        if (raw is List)
          for (final v in raw)
            if (v is Map) BuilderRule.fromJson(v.cast<String, dynamic>()),
      ],
    );
  }

  /// Build 2159 (B6): compile every enabled rule, in order —
  /// the routing-rule list a coordinator splices into
  /// _routingRules' output, plus every issue and the B9 DNS
  /// fragments of the flagged rules.
  RuleCompileResult compile() {
    final out = RuleCompileResult();
    for (final rule in rules) {
      if (!rule.enabled) continue;
      final r = compileBuilderRule(rule);
      out.rules.addAll(r.rules);
      out.issues.addAll(r.issues);
      out.singBoxDnsRules.addAll(r.singBoxDnsRules);
    }
    return out;
  }
}

/// Build 2159 (B6+B9): what a compile produced — the field
/// rules in the existing shape, the human-readable issues
/// for anything that could not be expressed (never silently
/// dropped), and the B9 sing-box DNS fragments.
class RuleCompileResult {
  final List<Map<String, dynamic>> rules = [];
  final List<String> issues = [];
  final List<Map<String, dynamic>> singBoxDnsRules = [];

  bool get isClean => issues.isEmpty;
}

/// Build 2159 (B6): compile one builder rule to the existing
/// field-rule maps. A disabled or empty rule compiles to
/// nothing (no issue — it simply matches nothing yet).
RuleCompileResult compileBuilderRule(BuilderRule rule) {
  final out = RuleCompileResult();
  if (!rule.enabled || rule.root.isEmpty) return out;
  final partials = _expand(rule.root, negated: false, depth: 0, out: out);
  if (partials != null) {
    for (final fields in partials) {
      // A branch whose ANDed ranges intersect to nothing
      // matches nothing — a valid compile, not an issue.
      if (fields.containsKey(_neverKey)) continue;
      if (fields.isEmpty) {
        out.issues.add(
          'Rule "${rule.name}": a branch with no conditions '
          'would match everything and was not emitted.',
        );
        continue;
      }
      out.rules.add({
        'type': 'field',
        // Port and network ride as comma-joined STRINGS in
        // the existing shape (the port-53 rule and the
        // UDP/443 rule in _routingRules); every other field
        // is a list.
        for (final e in fields.entries)
          e.key: switch (e.key) {
            'port' => e.value.single,
            'network' => e.value.join(','),
            _ => e.value,
          },
        'outboundTag': rule.outboundTag,
      });
    }
  }
  // Build 2159 (B9): the HTTPS/SVCB fragments ride alongside
  // the routing rules, flagged or not the routing compile
  // above is unchanged.
  if (rule.blockHttpsSvcb) {
    out.issues.add('Rule "${rule.name}": $xrayHttpsSvcbGap');
    out.singBoxDnsRules.addAll(singBoxHttpsSvcbRules(rule, out));
  }
  return out;
}

/// Build 2159 (B9): the sing-box DNS rules answering HTTPS
/// (64 is SVCB, 65 is HTTPS — emitted in ascending order)
/// queries for [rule]'s plain domains EMPTY: a `predefined`
/// NOERROR response with no records, so no ECH config can be
/// learned for the name while its A/AAAA answers still flow.
/// Only positive, plain domain conditions qualify: a
/// 'geosite:' or 'regexp:' value cannot be expanded here and
/// a negated domain cannot be scoped — both are recorded in
/// [out]'s issues and skipped, never faked.
List<Map<String, dynamic>> singBoxHttpsSvcbRules(
  BuilderRule rule,
  RuleCompileResult out,
) {
  final suffixes = <String>[];
  final exacts = <String>[];
  void visit(ConditionGroup g, bool negated) {
    final effNegated = negated ^ g.negated;
    for (final c in g.conditions) {
      if (c.kind != RuleConditionKind.domain) continue;
      for (final raw in c.values) {
        final v = raw.trim().toLowerCase();
        if (v.isEmpty) continue;
        if (effNegated) {
          out.issues.add(
            'Rule "${rule.name}": HTTPS/SVCB blocking skips '
            'the negated domain "$v" — a negated domain has '
            'no finite scope.',
          );
        } else if (v.startsWith('geosite:') || v.startsWith('regexp:')) {
          out.issues.add(
            'Rule "${rule.name}": HTTPS/SVCB blocking skips '
            '"$v" — only plain domains can be scoped.',
          );
        } else if (v.startsWith('full:')) {
          final d = v.substring(5);
          if (!exacts.contains(d)) exacts.add(d);
        } else {
          final d = v.startsWith('domain:') ? v.substring(7) : v;
          if (!suffixes.contains(d)) suffixes.add(d);
        }
      }
    }
    for (final child in g.groups) {
      visit(child, effNegated);
    }
  }

  visit(rule.root, false);
  return [
    if (suffixes.isNotEmpty)
      {
        'domain_suffix': suffixes,
        'query_type': [64, 65],
        'action': 'predefined',
        'rcode': 'NOERROR',
        'answer': <dynamic>[],
      },
    if (exacts.isNotEmpty)
      {
        'domain': exacts,
        'query_type': [64, 65],
        'action': 'predefined',
        'rcode': 'NOERROR',
        'answer': <dynamic>[],
      },
  ];
}

// ---------------------------------------------------------------------------
// Build 2159 (B6): the expansion engine. A group expands to a
// list of partial field maps, each one a conjunction (one
// field rule). OR unions the branches; AND cross-multiplies
// them (distribution), merging fields as it goes. Negation
// is pushed to the leaves (De Morgan) before expansion.
// A null return means the branch cannot be expressed; the
// reason is already in the result's issues.
// ---------------------------------------------------------------------------

typedef _Fields = Map<String, List<String>>;

/// Marker key for a conjunction branch that can never
/// match (disjoint ANDed ranges) — dropped at emission.
const _neverKey = '__never__';

List<_Fields>? _expand(
  ConditionGroup group, {
  required bool negated,
  required int depth,
  required RuleCompileResult out,
}) {
  if (depth > 1) {
    out.issues.add(
      'A condition group nested deeper than one level was '
      'dropped — the builder nests one level only.',
    );
    return null;
  }
  final effNegated = negated ^ group.negated;
  final logic = effNegated
      ? (group.logic == GroupLogic.all ? GroupLogic.any : GroupLogic.all)
      : group.logic;

  // Each child item expands to its own branch list.
  final items = <List<_Fields>?>[
    for (final c in group.conditions)
      _expandCondition(c, negated: effNegated, out: out),
    for (final g in group.groups)
      _expand(g, negated: effNegated, depth: depth + 1, out: out),
  ];

  if (logic == GroupLogic.any) {
    final branches = <_Fields>[];
    for (final item in items) {
      if (item == null) continue; // the issue is recorded
      branches.addAll(item);
    }
    return branches;
  }
  // AND: cross-multiply; one uncompilable item kills the
  // whole conjunction (its issue is already recorded).
  var acc = <_Fields>[{}];
  for (final item in items) {
    if (item == null) return null;
    final next = <_Fields>[];
    for (final a in acc) {
      for (final b in item) {
        final merged = _mergeFields(a, b, out: out);
        if (merged == null) return null;
        next.add(merged);
      }
    }
    acc = next;
  }
  return acc;
}

List<_Fields>? _expandCondition(
  RuleCondition c, {
  required bool negated,
  required RuleCompileResult out,
}) {
  final values = [
    for (final v in c.values)
      if (v.trim().isNotEmpty) v.trim(),
  ];
  if (values.isEmpty) return null;
  if (!negated) {
    // Port and network ride as one joined string in the
    // existing shape; every other kind as a list.
    return [
      {c.kind.ruleKey: _fieldValues(c.kind, values)},
    ];
  }
  final complement = _negatedValues(c.kind, values, out: out);
  if (complement == null) return null;
  return [
    {c.kind.ruleKey: _fieldValues(c.kind, complement)},
  ];
}

/// The stored form of one field's values in a field rule:
/// port and network are comma-joined strings (the shape
/// _routingRules emits for its port-53 and UDP/443 rules),
/// the rest are lists.
List<String> _fieldValues(RuleConditionKind kind, List<String> values) =>
    values;

/// Merge two conjunction branches. The same list-field on
/// both sides can only merge when the values are identical
/// (an Xray list is an OR, so two different lists cannot be
/// ANDed); port and network intersect for real.
_Fields? _mergeFields(_Fields a, _Fields b, {required RuleCompileResult out}) {
  final merged = <String, List<String>>{for (final e in a.entries) e.key: [...e.value]};
  for (final e in b.entries) {
    final existing = merged[e.key];
    if (existing == null) {
      merged[e.key] = [...e.value];
      continue;
    }
    if (e.key == 'port') {
      final hit = _intersectPortSpecs(existing.single, e.value.single);
      if (hit == null) return {_neverKey: []};
      merged[e.key] = [hit];
    } else if (e.key == 'network') {
      final hit = existing.where(e.value.contains).toList();
      if (hit.isEmpty) return {_neverKey: []};
      merged[e.key] = hit;
    } else if (_listEq(existing, e.value)) {
      continue;
    } else {
      out.issues.add(
        'Two "${e.key}" conditions in one AND group cannot '
        'both be expressed (a field list is an OR in the '
        'core rule); the branch was dropped.',
      );
      return null;
    }
  }
  return merged;
}

/// The finite complement of a negated leaf, or null (with an
/// issue recorded) where no finite complement exists.
List<String>? _negatedValues(
  RuleConditionKind kind,
  List<String> values, {
  required RuleCompileResult out,
}) {
  switch (kind) {
    case RuleConditionKind.port:
      return [_complementPortSpec(values.join(','))];
    case RuleConditionKind.network:
      final rest = ['tcp', 'udp'].where((n) => !values.contains(n)).toList();
      if (rest.isEmpty) {
        out.issues.add('A NOT network condition covering both tcp and udp matches nothing.');
        return null;
      }
      return rest;
    case RuleConditionKind.protocol:
      // The sniffed protocols the vendored core names in a
      // routing rule (config_builder's rules use 'tls' via
      // sniffing; Xray's protocol field accepts http, tls,
      // bittorrent and quic).
      final rest = ['http', 'tls', 'bittorrent', 'quic']
          .where((p) => !values.contains(p))
          .toList();
      if (rest.isEmpty) {
        out.issues.add('A NOT protocol condition covering every sniffed protocol matches nothing.');
        return null;
      }
      return rest;
    case RuleConditionKind.ip:
      return _complementIpValues(values, out: out);
    case RuleConditionKind.domain:
    case RuleConditionKind.inboundTag:
      out.issues.add(
        'A NOT ${kind.label.toLowerCase()} condition cannot '
        'be expressed — the core rule has no negation and '
        'the complement is not a finite list. The branch '
        'was dropped.',
      );
      return null;
  }
}

// ---------------------------------------------------------------------------
// Port specs: '443', '80,443', '1000-2000' <-> range lists.
// ---------------------------------------------------------------------------

List<(int, int)> _parsePortSpec(String spec) {
  final ranges = <(int, int)>[];
  for (final part in spec.split(',')) {
    final p = part.trim();
    if (p.isEmpty) continue;
    final dash = p.indexOf('-');
    if (dash > 0) {
      final lo = int.tryParse(p.substring(0, dash));
      final hi = int.tryParse(p.substring(dash + 1));
      if (lo != null && hi != null) ranges.add((lo, hi));
    } else {
      final n = int.tryParse(p);
      if (n != null) ranges.add((n, n));
    }
  }
  ranges.sort((a, b) => a.$1.compareTo(b.$1));
  return ranges;
}

String _formatPortRanges(List<(int, int)> ranges) => [
  for (final r in ranges) r.$1 == r.$2 ? '${r.$1}' : '${r.$1}-${r.$2}',
].join(',');

String _complementPortSpec(String spec) {
  final taken = _parsePortSpec(spec);
  final free = <(int, int)>[];
  var next = 1;
  for (final r in taken) {
    if (r.$1 > next) free.add((next, r.$1 - 1));
    if (r.$2 >= next) next = r.$2 + 1;
  }
  if (next <= 65535) free.add((next, 65535));
  return _formatPortRanges(free);
}

String? _intersectPortSpecs(String a, String b) {
  final out = <(int, int)>[];
  for (final x in _parsePortSpec(a)) {
    for (final y in _parsePortSpec(b)) {
      final lo = x.$1 > y.$1 ? x.$1 : y.$1;
      final hi = x.$2 < y.$2 ? x.$2 : y.$2;
      if (lo <= hi) out.add((lo, hi));
    }
  }
  return out.isEmpty ? null : _formatPortRanges(out);
}

// ---------------------------------------------------------------------------
// IPv4 complements: the values are IPs or CIDRs (a 'geoip:'
// value has no finite complement and is reported, not faked).
// ---------------------------------------------------------------------------

List<String>? _complementIpValues(
  List<String> values, {
  required RuleCompileResult out,
}) {
  final taken = <(int, int)>[];
  for (final v in values) {
    final range = _ipv4Range(v);
    if (range == null) {
      out.issues.add(
        'A NOT ip condition over "$v" cannot be expressed — '
        'only plain IPv4 addresses and CIDRs have a finite '
        'complement. The branch was dropped.',
      );
      return null;
    }
    taken.add(range);
  }
  taken.sort((a, b) => a.$1.compareTo(b.$1));
  final free = <(int, int)>[];
  var next = 0;
  for (final r in taken) {
    if (r.$1 > next) free.add((next, r.$1 - 1));
    if (r.$2 >= next) next = r.$2 + 1;
  }
  if (next <= 0xFFFFFFFF) free.add((next, 0xFFFFFFFF));
  return [for (final r in free) ..._rangeToCidrs(r.$1, r.$2)];
}

(int, int)? _ipv4Range(String value) {
  final v = value.trim();
  final slash = v.indexOf('/');
  final addrPart = slash >= 0 ? v.substring(0, slash) : v;
  final addr = InternetAddress.tryParse(addrPart);
  if (addr == null || addr.type != InternetAddressType.IPv4) return null;
  final base = _ipv4ToInt(addr);
  if (slash < 0) return (base, base);
  final bits = int.tryParse(v.substring(slash + 1));
  if (bits == null || bits < 0 || bits > 32) return null;
  final mask = bits == 0 ? 0 : (0xFFFFFFFF << (32 - bits)) & 0xFFFFFFFF;
  final lo = base & mask;
  return (lo, lo | (~mask & 0xFFFFFFFF));
}

int _ipv4ToInt(InternetAddress addr) {
  final b = addr.rawAddress;
  return (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3];
}

List<String> _rangeToCidrs(int lo, int hi) {
  final out = <String>[];
  var start = lo;
  while (start <= hi) {
    var size = start == 0 ? 1 << 32 : (start & -start);
    while (start + size - 1 > hi) {
      size >>= 1;
    }
    final bits = 32 - (size.bitLength - 1);
    out.add(
      '${(start >> 24) & 0xFF}.${(start >> 16) & 0xFF}.'
      '${(start >> 8) & 0xFF}.${start & 0xFF}/$bits',
    );
    start += size;
  }
  return out;
}

bool _listEq<T>(List<T> a, List<T> b) {
  if (a.length != b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}
