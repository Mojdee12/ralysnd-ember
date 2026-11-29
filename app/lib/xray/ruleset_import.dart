/// Build 2159 (B4): remote routing rule-set import.
///
/// NEW FILE — nothing existing changes. v2rayNG 2.4.3
/// exports its routing rule-sets as a JSON document: a
/// top-level object whose rule list (under `rules`, or a
/// `routing.rules` nesting) is a list of Xray field rules
/// ({type: 'field', outboundTag, domain: [...], ip: [...],
/// port, protocol, network, inboundTag, …}). A bare JSON
/// array of the same entries is also accepted.
///
/// EMBER'S RULE REPRESENTATION (recon): Ember has no
/// free-form rule list. Its user rules are the four string
/// lists on XraySettings (lib/xray/xray_models.dart) —
/// `customDirectDomains`, `customProxyDomains`,
/// `customBlockDomains`, `customDirectIps` — which
/// config_builder.dart's `_routingRules` emits as field
/// rules (domains → the matching outbound, direct IPs →
/// direct). Conversion therefore targets exactly those
/// four lists, via [RulesetImportResult]:
///
/// - a `domain`-only entry converts into the domain list
///   for its outboundTag ('direct' / 'proxy' / 'block');
///   entries are carried verbatim (plain domains and the
///   geosite:/domain:/full:/keyword:/regexp: forms Xray's
///   domain matcher accepts, which is what v2rayNG lists
///   hold and what Ember's own lists already carry, e.g.
///   'geosite:ir' from the presets);
/// - an `ip`-only entry converts ONLY for outboundTag
///   'direct' (the sole IP list Ember has); ip entries for
///   proxy/block are skipped with a reason;
/// - anything Ember cannot express — a mixed domain+ip
///   entry (one Ember rule is one list), port / protocol /
///   network / inboundTag conditions, balancer tags,
///   unknown outbound tags, non-field types — is SKIPPED
///   and reported in [RulesetImportResult.skipped] with
///   its index and reason. Nothing is silently dropped.
///
/// [detectRulesetClipboard] classifies clipboard text for
/// the paste importer: a rule-set URL vs inline JSON vs
/// neither. [importRemoteRuleset] fetches (injectable) +
/// converts a remote document.
///
/// DEFAULT OFF: nothing here runs until the wiring spec's
/// `rulesetImportEnabled` gate (default false) exposes the
/// import action.
library;

import 'dart:convert';

import 'xray_models.dart';

/// Build 2159 (B4): the injectable body fetcher for a
/// remote rule-set document.
typedef RulesetFetcher = Future<String> Function(String url);

/// Build 2159 (B4): one skipped entry — its index in the
/// source rule list and why Ember cannot express it.
class SkippedRule {
  const SkippedRule({required this.index, required this.reason});

  final int index;
  final String reason;

  @override
  String toString() => 'rule #$index: $reason';
}

/// Build 2159 (B4): the conversion result — the four Ember
/// rule lists (lib/xray/xray_models.dart's XraySettings
/// custom lists) plus full skip accounting.
class RulesetImportResult {
  const RulesetImportResult({
    required this.directDomains,
    required this.proxyDomains,
    required this.blockDomains,
    required this.directIps,
    required this.skipped,
    required this.totalEntries,
  });

  final List<String> directDomains;
  final List<String> proxyDomains;
  final List<String> blockDomains;
  final List<String> directIps;
  final List<SkippedRule> skipped;
  final int totalEntries;

  /// Entries converted into at least one Ember list entry.
  int get convertedEntries => totalEntries - skipped.length;

  /// Total list entries produced (one source rule can
  /// carry several domains/IPs).
  int get convertedValues =>
      directDomains.length +
      proxyDomains.length +
      blockDomains.length +
      directIps.length;

  bool get isEmpty => convertedValues == 0;

  /// Build 2159 (B4): appends the converted lists onto a
  /// settings object's custom rule lists (de-duplicated,
  /// order preserved). The ONLY place this module touches
  /// the rule model — read/write of the four public list
  /// fields, nothing else.
  void applyTo(XraySettings settings) {
    void merge(List<String> target, List<String> values) {
      for (final v in values) {
        if (!target.contains(v)) target.add(v);
      }
    }

    merge(settings.customDirectDomains, directDomains);
    merge(settings.customProxyDomains, proxyDomains);
    merge(settings.customBlockDomains, blockDomains);
    merge(settings.customDirectIps, directIps);
  }
}

/// Build 2159 (B4): extracts the rule list from a decoded
/// rule-set document — a bare array, `{rules: [...]}`,
/// `{routing: {rules: [...]}}`, or v2rayNG's export shape
/// `{name: ..., rules: [...]}`. Null when no rule list
/// exists in the document.
List<Object?>? rulesetRuleList(Object? doc) {
  if (doc is List) return doc.cast<Object?>();
  if (doc is Map) {
    final rules = doc['rules'];
    if (rules is List) return rules.cast<Object?>();
    final routing = doc['routing'];
    if (routing is Map) {
      final nested = routing['rules'];
      if (nested is List) return nested.cast<Object?>();
    }
  }
  return null;
}

List<String> _stringList(Object? raw) {
  if (raw is! List) return const [];
  return [
    for (final e in raw)
      if (e is String && e.trim().isNotEmpty) e.trim(),
  ];
}

/// Build 2159 (B4): converts a decoded rule-set document
/// into Ember's rule lists. See the library doc for the
/// conversion + skip rules; every unconvertible entry is
/// accounted in [RulesetImportResult.skipped].
RulesetImportResult convertRulesetDocument(Object? doc) {
  final rules = rulesetRuleList(doc);
  if (rules == null) {
    return const RulesetImportResult(
      directDomains: [],
      proxyDomains: [],
      blockDomains: [],
      directIps: [],
      skipped: [
        SkippedRule(
          index: -1,
          reason: 'the document holds no rule list '
              '(expected a JSON array, or an object with a '
              '"rules" list)',
        ),
      ],
      totalEntries: 0,
    );
  }
  final directDomains = <String>[];
  final proxyDomains = <String>[];
  final blockDomains = <String>[];
  final directIps = <String>[];
  final skipped = <SkippedRule>[];

  void skip(int index, String reason) =>
      skipped.add(SkippedRule(index: index, reason: reason));

  for (var i = 0; i < rules.length; i++) {
    final entry = rules[i];
    if (entry is! Map) {
      skip(i, 'the entry is not a JSON object');
      continue;
    }
    final type = entry['type']?.toString() ?? 'field';
    if (type != 'field') {
      skip(i, 'rule type "$type" is not a field rule');
      continue;
    }
    if (entry.containsKey('balancerTag')) {
      skip(i, 'balancer rules have no Ember equivalent');
      continue;
    }
    // Conditions Ember's four lists cannot express.
    final conditions = <String>[
      if (entry['port'] != null) 'port',
      if (entry['protocol'] != null) 'protocol',
      if (entry['network'] != null) 'network',
      if (entry['inboundTag'] != null) 'inboundTag',
      if (entry['source'] != null) 'source',
      if (entry['user'] != null) 'user',
    ];
    if (conditions.isNotEmpty) {
      skip(
        i,
        'the rule is conditioned on ${conditions.join(', ')}'
        ', which Ember\u2019s custom rule lists cannot express',
      );
      continue;
    }
    final outbound = entry['outboundTag']?.toString() ?? '';
    if (outbound != 'direct' && outbound != 'proxy' && outbound != 'block') {
      skip(
        i,
        outbound.isEmpty
            ? 'the rule names no outboundTag'
            : 'outbound "$outbound" is not one of Ember\u2019s '
                  'direct / proxy / block rule targets',
      );
      continue;
    }
    final domains = _stringList(entry['domain']);
    final ips = _stringList(entry['ip']);
    if (domains.isEmpty && ips.isEmpty) {
      skip(i, 'the rule carries no domains or IPs');
      continue;
    }
    if (domains.isNotEmpty && ips.isNotEmpty) {
      skip(
        i,
        'the rule mixes domains and IPs in one entry; '
        'Ember keeps them in separate lists — split it in '
        'the source and import again',
      );
      continue;
    }
    if (ips.isNotEmpty) {
      if (outbound != 'direct') {
        skip(
          i,
          'IP rules can only target direct in Ember '
          '(there is no proxy/block IP list)',
        );
        continue;
      }
      directIps.addAll(ips);
      continue;
    }
    switch (outbound) {
      case 'direct':
        directDomains.addAll(domains);
      case 'proxy':
        proxyDomains.addAll(domains);
      case 'block':
        blockDomains.addAll(domains);
    }
  }
  return RulesetImportResult(
    directDomains: directDomains,
    proxyDomains: proxyDomains,
    blockDomains: blockDomains,
    directIps: directIps,
    skipped: skipped,
    totalEntries: rules.length,
  );
}

/// Build 2159 (B4): parses a fetched/pasted rule-set body
/// (JSON text) and converts it. Throws [FormatException]
/// with a user-ready message when the body is not JSON.
RulesetImportResult parseRulesetBody(String body) {
  final Object? doc;
  try {
    doc = jsonDecode(body.trim());
  } on FormatException {
    throw const FormatException(
      'That rule-set is not valid JSON — check the link or '
      'the pasted text.',
    );
  }
  return convertRulesetDocument(doc);
}

/// Build 2159 (B4): fetches a remote rule-set document
/// through the injectable [fetcher] and converts it.
Future<RulesetImportResult> importRemoteRuleset(
  String url, {
  required RulesetFetcher fetcher,
}) async {
  final body = await fetcher(url);
  return parseRulesetBody(body);
}

/// Build 2159 (B4): what a piece of clipboard text is, for
/// the paste importer.
enum RulesetClipboardKind {
  /// A single http/https URL naming a remote rule-set.
  url,

  /// Inline rule-set JSON (a document or bare array that
  /// holds a rule list).
  inlineJson,

  /// Neither — leave the text to the other importers.
  neither,
}

/// Build 2159 (B4): the clipboard classification result;
/// [url] is set only for [RulesetClipboardKind.url].
class RulesetClipboard {
  const RulesetClipboard(this.kind, {this.url});

  final RulesetClipboardKind kind;
  final String? url;
}

/// Build 2159 (B4): classifies clipboard text. A rule-set
/// URL is a lone http/https URL (any path — unlike a
/// subscription URL it needs no token shape, so the check
/// is scheme + host only, and share links never start with
/// a bare http URL on its own line in this surface because
/// the detector requires the WHOLE text to be the URL).
/// Inline JSON must decode AND hold a rule list, so random
/// JSON (a single Xray config, a profile object) is
/// 'neither', not a false rule-set.
RulesetClipboard detectRulesetClipboard(String text) {
  final t = text.trim();
  if (t.isEmpty) return const RulesetClipboard(RulesetClipboardKind.neither);
  if (!t.contains('\n')) {
    final uri = Uri.tryParse(t);
    if (uri != null &&
        (uri.scheme == 'http' || uri.scheme == 'https') &&
        uri.host.isNotEmpty &&
        !t.contains(' ') &&
        // An http:// proxy share link names the proxy
        // itself (userInfo + port, no path/query) — that
        // belongs to the link parser, not here (the same
        // distinction sub_fetcher.dart's isSubscriptionUrl
        // draws).
        (uri.hasQuery || uri.pathSegments.any((s) => s.isNotEmpty))) {
      return RulesetClipboard(RulesetClipboardKind.url, url: t);
    }
  }
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      if (rulesetRuleList(jsonDecode(t)) != null) {
        return const RulesetClipboard(RulesetClipboardKind.inlineJson);
      }
    } catch (_) {
      // Not JSON — falls through to neither.
    }
  }
  return const RulesetClipboard(RulesetClipboardKind.neither);
}
