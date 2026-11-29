/// Build 2159 (B12): one-tap per-service routing exceptions.
///
/// A curated catalogue of services; enabling one compiles to
/// the EXISTING field-rule maps (the shape `_routingRules`
/// in lib/xray/config_builder.dart emits) sending that
/// service's domains to a chosen outbound ('proxy' or
/// 'direct'). Disabling one compiles to nothing. This file
/// is a pure compiler — no settings, no state; the
/// coordinator stores the user's picks and splices the
/// compiled rules in (see the wiring spec in the build
/// report).
///
/// Where the domain sets come from (recon, in-tree):
/// - YouTube, Instagram, Telegram, Google and GitHub reuse
///   the hosts the tree already names for exactly these
///   services: lib/net/service_check.dart lines 30-36
///   (serviceCheckTargets), lib/net/filtering_probe.dart
///   lines 27-32 (sniProbeHosts) and the SNI scan list
///   kSniScanHosts in lib/xray/iran_features_2147.dart
///   lines 374-398.
/// - Google Play is the one new set (the feature order names
///   it first; no in-tree preset names it). It is kept to
///   Play's canonical hosts, one of which — dl.google.com —
///   the tree already names (iran_features_2147.dart
///   line 386).
/// Domain values are bare hostnames, the same spelling the
/// existing custom lists use: in a field rule a bare entry
/// is a suffix match, so 'youtube.com' covers its
/// subdomains without enumerating them.

import 'rule_builder_model.dart';

/// Build 2159 (B12): one catalogue entry — a stable id, the
/// English display name, a one-line note, and its domains.
class ServiceException {
  final String id;
  final String name;
  final String note;
  final List<String> domains;

  const ServiceException({
    required this.id,
    required this.name,
    required this.note,
    required this.domains,
  });

  /// Build 2159 (B12): this service as a builder-model rule
  /// (B6) — a single all-of group with one domain condition —
  /// so a service exception and a hand-built rule share one
  /// representation and one compiler.
  BuilderRule toBuilderRule({required String outboundTag}) => BuilderRule(
    id: 'service:$id',
    name: name,
    outboundTag: outboundTag,
    root: ConditionGroup(
      logic: GroupLogic.all,
      conditions: [
        RuleCondition(kind: RuleConditionKind.domain, values: [...domains]),
      ],
    ),
  );

  /// Build 2159 (B12): the field rule sending this service's
  /// domains to [outboundTag] — exactly the map the existing
  /// custom-domain lists produce in _routingRules.
  Map<String, dynamic> compile({required String outboundTag}) => {
    'type': 'field',
    'domain': [...domains],
    'outboundTag': outboundTag,
  };
}

/// Build 2159 (B12): the catalogue, in display order.
const serviceExceptionCatalogue = <ServiceException>[
  ServiceException(
    id: 'google-play',
    name: 'Google Play',
    note: 'Store pages, app downloads and Play services.',
    domains: [
      'play.google.com',
      'android.clients.google.com',
      'dl.google.com',
      'play.googleapis.com',
      'android.googleapis.com',
    ],
  ),
  ServiceException(
    id: 'youtube',
    name: 'YouTube',
    note: 'Video pages and thumbnails.',
    domains: ['youtube.com', 'www.youtube.com', 'i.ytimg.com', 'youtu.be'],
  ),
  ServiceException(
    id: 'instagram',
    name: 'Instagram',
    note: 'The Instagram web and app endpoints named in-tree.',
    domains: ['instagram.com', 'www.instagram.com'],
  ),
  ServiceException(
    id: 'telegram',
    name: 'Telegram',
    note:
        'Telegram web domains. The apps mostly use IP '
        'endpoints, which a domain rule cannot cover.',
    domains: ['telegram.org', 'www.telegram.org', 't.me'],
  ),
  ServiceException(
    id: 'google',
    name: 'Google',
    note: 'Google search and the main Google site.',
    domains: ['google.com', 'www.google.com'],
  ),
  ServiceException(
    id: 'github',
    name: 'GitHub',
    note: 'GitHub web and its main host.',
    domains: ['github.com', 'www.github.com'],
  ),
  ServiceException(
    id: 'x',
    name: 'X',
    note: 'The X web endpoint named in-tree.',
    domains: ['x.com'],
  ),
];

/// Build 2159 (B12): the catalogue entry with [id], or null.
ServiceException? serviceExceptionById(String id) {
  for (final e in serviceExceptionCatalogue) {
    if (e.id == id) return e;
  }
  return null;
}

/// Build 2159 (B12): one stored pick — a service id, whether
/// it is on, and the outbound its domains go to.
class ServiceExceptionPick {
  final String serviceId;
  final bool enabled;
  final String outboundTag; // 'proxy' | 'direct'

  const ServiceExceptionPick({
    required this.serviceId,
    this.enabled = false,
    this.outboundTag = 'direct',
  });

  Map<String, dynamic> toJson() => {
    'serviceId': serviceId,
    'enabled': enabled,
    'outboundTag': outboundTag,
  };

  factory ServiceExceptionPick.fromJson(Map<String, dynamic> j) =>
      ServiceExceptionPick(
        serviceId: j['serviceId'] is String ? j['serviceId'] as String : '',
        enabled: j['enabled'] == true,
        outboundTag: j['outboundTag'] is String
            ? j['outboundTag'] as String
            : 'direct',
      );
}

/// Build 2159 (B12): compile a set of picks to field rules.
/// A pick that is off, names an unknown service, or names an
/// outbound outside 'proxy'/'direct' compiles to nothing —
/// toggling an entry off is exactly "no rule", never a
/// block rule in disguise. Order follows the catalogue, not
/// the pick list, so the emitted order is stable.
List<Map<String, dynamic>> compileServiceExceptions(
  List<ServiceExceptionPick> picks,
) {
  final byId = {for (final p in picks) p.serviceId: p};
  return [
    for (final entry in serviceExceptionCatalogue)
      if (byId[entry.id] case final pick?
          when pick.enabled &&
              (pick.outboundTag == 'proxy' || pick.outboundTag == 'direct'))
        entry.compile(outboundTag: pick.outboundTag),
  ];
}
