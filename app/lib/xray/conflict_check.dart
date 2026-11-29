/// Build 2159 (B13): conflict / interference warnings —
/// a pure detector over injectable system facts.
///
/// Why this exists: Android gives a phone ONE VPN slot.
/// Another VPN app (or a filtering app holding the slot)
/// and Ember fight over it — the loser is revoked, and the
/// user sees "connected, then it died" with no cause named.
/// The same class of fight comes from an always-on VPN set
/// in the system settings: the system keeps re-asserting
/// that app's tunnel over Ember's. This detector turns the
/// facts into plain-language warnings BEFORE the fight,
/// so the UI can name the cause instead of the symptom.
///
/// RECON (build 2159, C9): the tree detects none of this
/// today. The only VPN-presence reads are the app's OWN
/// tunnel checks — ConnectivityManager TRANSPORT_VPN on
/// the default network, read as "is a VPN (ours) up"
/// (CoreService.kt:133 and :192, ConnectWidget.kt:107,
/// QuickTile.kt:74, UnderlyingNetworkWatch.kt:67). Nothing
/// enumerates installed packages, nothing names another
/// VPN's owner, and nothing reads an always-on indicator.
/// The facts below are therefore INJECTED: the wiring spec
/// (build2159-c9-wiring-spec.md) names the native gatherer
/// the coordinator adds; this file stays pure and testable.
///
/// The detector never blocks a connect and never claims a
/// fight is certain: an INSTALLED rival is a "may fight"
/// warning, an ACTIVE rival is stated as active, and an
/// always-on lockdown is stated at its real strength.
library;

/// What kind of interference a warning describes (Build
/// 2159 (B13)).
enum ConflictKind {
  /// A known VPN app is installed (not known to be active).
  rivalVpnInstalled,

  /// A known filtering app is installed.
  filterInstalled,

  /// Another VPN holds the tunnel slot right now.
  rivalVpnActive,

  /// An always-on VPN is set in the system settings.
  alwaysOnVpn,

  /// Always-on with lockdown: non-VPN traffic is blocked
  /// by the system while that VPN is down.
  alwaysOnLockdown,
}

/// One known conflicting package (Build 2159 (B13)).
///
/// The ids are the publishers' long-standing Play Store
/// ids, from knowledge; the list is the SINGLE edit point
/// — a wrong or renamed id is fixed here, nowhere else.
/// (The wiring spec asks the coordinator to re-verify the
/// ids against the stores when the native gatherer lands.)
class KnownConflictPackage {
  const KnownConflictPackage({
    required this.packageId,
    required this.displayName,
    required this.kind,
  });

  final String packageId;

  /// The name the warning names the app by.
  final String displayName;

  /// rivalVpnInstalled or filterInstalled — the installed
  /// warning this package earns.
  final ConflictKind kind;
}

/// Build 2159 (B13): the known filtering/VPN packages, in
/// one const list (see [KnownConflictPackage]).
const List<KnownConflictPackage> knownConflictingPackages = [
  KnownConflictPackage(
    packageId: 'com.cloudflare.onedotonedotonedotone',
    displayName: '1.1.1.1',
    kind: ConflictKind.rivalVpnInstalled,
  ),
  KnownConflictPackage(
    packageId: 'com.adguard.android',
    displayName: 'AdGuard',
    kind: ConflictKind.filterInstalled,
  ),
  KnownConflictPackage(
    packageId: 'com.adguard.vpn',
    displayName: 'AdGuard VPN',
    kind: ConflictKind.rivalVpnInstalled,
  ),
  KnownConflictPackage(
    packageId: 'com.checkpoint.zonealarm',
    displayName: 'ZoneAlarm',
    kind: ConflictKind.filterInstalled,
  ),
];

/// The system facts the detector judges (Build 2159
/// (B13)) — every field injectable, the empty value is
/// "nothing known", and [ConflictFacts.empty] detects no
/// warnings by construction.
class ConflictFacts {
  const ConflictFacts({
    this.installedPackages = const {},
    this.otherVpnTransportActive = false,
    this.emberOwnsActiveVpn = false,
    this.activeVpnOwnerPackage,
    this.alwaysOnVpnEnabled = false,
    this.alwaysOnLockdownEnabled = false,
  });

  /// The no-facts value: nothing installed, nothing active.
  static const ConflictFacts empty = ConflictFacts();

  /// The package ids installed on the device (the native
  /// gatherer queries the KNOWN ids only — no full
  /// inventory permission is needed or wanted).
  final Set<String> installedPackages;

  /// A VPN transport is up on the default network.
  final bool otherVpnTransportActive;

  /// The active VPN transport is Ember's own (the gatherer
  /// knows its own UID): an active transport that is ours
  /// is not a conflict, whatever else is true.
  final bool emberOwnsActiveVpn;

  /// The package that owns the active VPN transport, when
  /// the platform lets the gatherer name it (owner UID →
  /// packages); null when it cannot be named.
  final String? activeVpnOwnerPackage;

  /// The system reports an always-on VPN configured.
  final bool alwaysOnVpnEnabled;

  /// The always-on VPN also has lockdown on (the system
  /// blocks all non-VPN traffic while it is down).
  final bool alwaysOnLockdownEnabled;
}

/// One warning (Build 2159 (B13)): a kind, the package it
/// blames when there is one, and the plain-language text
/// the UI shows verbatim.
class ConflictWarning {
  const ConflictWarning({
    required this.kind,
    required this.text,
    this.packageId,
  });

  final ConflictKind kind;

  /// The blamed package's id, or null for a warning that
  /// blames no specific app (an unnamed active VPN, the
  /// always-on facts).
  final String? packageId;

  final String text;

  @override
  bool operator ==(Object other) =>
      other is ConflictWarning &&
      other.kind == kind &&
      other.packageId == packageId &&
      other.text == text;

  @override
  int get hashCode => Object.hash(kind, packageId, text);

  @override
  String toString() => 'ConflictWarning(${kind.name}, $text)';
}

/// The known package with this id, or null.
KnownConflictPackage? knownConflictFor(String packageId) {
  for (final known in knownConflictingPackages) {
    if (known.packageId == packageId) return known;
  }
  return null;
}

/// Build 2159 (B13): the detector. Pure: same facts in,
/// same warnings out, in a stable order — active-VPN
/// warnings first (they describe a fight happening NOW),
/// then always-on, then installed rivals in
/// [knownConflictingPackages] order.
///
/// Rules:
/// - Ember owning the active transport cancels every
///   active-VPN warning (our own tunnel is not a rival),
///   but never the installed or always-on warnings.
/// - When the active owner is a KNOWN package, the active
///   warning names it and SUPERSEDES its installed
///   warning — one app earns one warning, at its strongest
///   true strength.
/// - Lockdown supersedes the plain always-on warning the
///   same way.
/// - No facts → no warnings.
List<ConflictWarning> detectConflicts(ConflictFacts facts) {
  final warnings = <ConflictWarning>[];

  final ownerId = facts.activeVpnOwnerPackage;
  final ownerKnown = ownerId == null ? null : knownConflictFor(ownerId);
  final rivalActive =
      facts.otherVpnTransportActive && !facts.emberOwnsActiveVpn;

  if (rivalActive) {
    warnings.add(
      ownerKnown != null
          ? ConflictWarning(
              kind: ConflictKind.rivalVpnActive,
              packageId: ownerKnown.packageId,
              text:
                  'Another VPN (${ownerKnown.displayName}) is active '
                  'right now and holds the tunnel — Ember cannot '
                  'connect until it is disconnected.',
            )
          : const ConflictWarning(
              kind: ConflictKind.rivalVpnActive,
              text:
                  'Another VPN is active right now and holds the '
                  'tunnel — Ember cannot connect until it is '
                  'disconnected.',
            ),
    );
  }

  if (facts.alwaysOnLockdownEnabled) {
    warnings.add(
      const ConflictWarning(
        kind: ConflictKind.alwaysOnLockdown,
        text:
            'An always-on VPN with lockdown is set in the system '
            'settings: the system blocks all traffic outside that '
            'VPN and will keep reclaiming the tunnel from Ember.',
      ),
    );
  } else if (facts.alwaysOnVpnEnabled) {
    warnings.add(
      const ConflictWarning(
        kind: ConflictKind.alwaysOnVpn,
        text:
            'An always-on VPN is set in the system settings: the '
            'system may reclaim the tunnel from Ember whenever '
            'that VPN restarts.',
      ),
    );
  }

  for (final known in knownConflictingPackages) {
    if (!facts.installedPackages.contains(known.packageId)) continue;
    // The active warning above already names this app at
    // its strongest strength; a second, weaker installed
    // warning for the same app would be noise.
    if (rivalActive && ownerId == known.packageId) continue;
    warnings.add(
      ConflictWarning(
        kind: known.kind,
        packageId: known.packageId,
        text: known.kind == ConflictKind.rivalVpnInstalled
            ? 'Another VPN (${known.displayName}) is installed and '
                  'may fight Ember for the tunnel.'
            : 'A filtering app (${known.displayName}) is installed '
                  'and may fight Ember for the tunnel or filter its '
                  'traffic.',
      ),
    );
  }

  return warnings;
}

/// True when [detectConflicts] finds anything at all —
/// the UI's one-bit "show the conflict banner" question.
bool hasConflict(ConflictFacts facts) => detectConflicts(facts).isNotEmpty;
