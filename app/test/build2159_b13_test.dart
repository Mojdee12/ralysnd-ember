/// Build 2159 (B13) — conflict/interference warnings: the
/// pure detector over injectable system facts.
///
/// Pinned: every fact combination the spec names — empty
/// facts → no warnings; each known package installed →
/// its plain-language warning; another VPN active (named
/// and unnamed); Ember owning the active transport → no
/// active warning; always-on and always-on+lockdown (the
/// stronger superseding the weaker); and the dedupe rule
/// (an actively-named rival earns ONE warning, at its
/// strongest strength).
library;

import 'package:flutter_test/flutter_test.dart';

import 'package:firefox_vpn/xray/conflict_check.dart';

const warpId = 'com.cloudflare.onedotonedotonedotone';
const adGuardId = 'com.adguard.android';
const adGuardVpnId = 'com.adguard.vpn';
const zoneAlarmId = 'com.checkpoint.zonealarm';

void main() {
  group('build 2159 (B13) — empty facts', () {
    test('no facts → no warnings', () {
      expect(detectConflicts(ConflictFacts.empty), isEmpty);
      expect(hasConflict(ConflictFacts.empty), isFalse);
      expect(detectConflicts(const ConflictFacts()), isEmpty);
    });

    test('unrelated installed packages → no warnings', () {
      const facts = ConflictFacts(
        installedPackages: {'com.example.game', 'org.mozilla.firefox'},
      );
      expect(detectConflicts(facts), isEmpty);
    });
  });

  group('build 2159 (B13) — installed rivals', () {
    test('1.1.1.1 installed → the named VPN warning, verbatim shape', () {
      final warnings = detectConflicts(
        const ConflictFacts(installedPackages: {warpId}),
      );
      expect(warnings, hasLength(1));
      expect(warnings.single.kind, ConflictKind.rivalVpnInstalled);
      expect(warnings.single.packageId, warpId);
      expect(
        warnings.single.text,
        'Another VPN (1.1.1.1) is installed and may fight Ember '
        'for the tunnel.',
      );
    });

    test('AdGuard installed → the filtering warning', () {
      final warnings = detectConflicts(
        const ConflictFacts(installedPackages: {adGuardId}),
      );
      expect(warnings, hasLength(1));
      expect(warnings.single.kind, ConflictKind.filterInstalled);
      expect(warnings.single.text, contains('AdGuard'));
      expect(warnings.single.text, contains('filtering app'));
    });

    test('AdGuard VPN installed → the VPN warning', () {
      final warnings = detectConflicts(
        const ConflictFacts(installedPackages: {adGuardVpnId}),
      );
      expect(warnings.single.kind, ConflictKind.rivalVpnInstalled);
      expect(warnings.single.text, contains('AdGuard VPN'));
    });

    test('ZoneAlarm installed → the filtering warning', () {
      final warnings = detectConflicts(
        const ConflictFacts(installedPackages: {zoneAlarmId}),
      );
      expect(warnings.single.kind, ConflictKind.filterInstalled);
      expect(warnings.single.text, contains('ZoneAlarm'));
    });

    test('several installed → one warning each, list order', () {
      final warnings = detectConflicts(
        const ConflictFacts(
          installedPackages: {zoneAlarmId, warpId, adGuardId},
        ),
      );
      expect(warnings, hasLength(3));
      expect(
        warnings.map((w) => w.packageId),
        [warpId, adGuardId, zoneAlarmId],
      );
    });

    test('the known list is the single const edit point', () {
      expect(knownConflictingPackages.map((k) => k.packageId), [
        warpId,
        adGuardId,
        adGuardVpnId,
        zoneAlarmId,
      ]);
      expect(knownConflictFor(warpId)?.displayName, '1.1.1.1');
      expect(knownConflictFor('com.unknown.app'), isNull);
    });
  });

  group('build 2159 (B13) — an active rival', () {
    test('active, unnamed → the generic active warning', () {
      final warnings = detectConflicts(
        const ConflictFacts(otherVpnTransportActive: true),
      );
      expect(warnings, hasLength(1));
      expect(warnings.single.kind, ConflictKind.rivalVpnActive);
      expect(warnings.single.packageId, isNull);
      expect(warnings.single.text, contains('active right now'));
    });

    test('active, owned by Ember → NO active warning', () {
      const facts = ConflictFacts(
        otherVpnTransportActive: true,
        emberOwnsActiveVpn: true,
      );
      expect(detectConflicts(facts), isEmpty);
    });

    test('active and named (1.1.1.1) → one warning at the stronger '
        'strength; the installed warning is superseded', () {
      final warnings = detectConflicts(
        const ConflictFacts(
          installedPackages: {warpId},
          otherVpnTransportActive: true,
          activeVpnOwnerPackage: warpId,
        ),
      );
      expect(warnings, hasLength(1));
      expect(warnings.single.kind, ConflictKind.rivalVpnActive);
      expect(warnings.single.packageId, warpId);
      expect(warnings.single.text, contains('1.1.1.1'));
      expect(warnings.single.text, contains('holds the tunnel'));
    });

    test('active named rival + another installed rival → both warn', () {
      final warnings = detectConflicts(
        const ConflictFacts(
          installedPackages: {warpId, adGuardId},
          otherVpnTransportActive: true,
          activeVpnOwnerPackage: warpId,
        ),
      );
      expect(warnings, hasLength(2));
      expect(warnings[0].kind, ConflictKind.rivalVpnActive);
      expect(warnings[1].kind, ConflictKind.filterInstalled);
    });

    test('Ember owning the transport does NOT hide installed rivals',
        () {
      final warnings = detectConflicts(
        const ConflictFacts(
          installedPackages: {warpId},
          otherVpnTransportActive: true,
          emberOwnsActiveVpn: true,
          activeVpnOwnerPackage: warpId,
        ),
      );
      expect(warnings, hasLength(1));
      expect(warnings.single.kind, ConflictKind.rivalVpnInstalled);
    });

    test('an owner package with no active transport earns nothing '
        'extra', () {
      final warnings = detectConflicts(
        const ConflictFacts(
          installedPackages: {warpId},
          activeVpnOwnerPackage: warpId,
        ),
      );
      expect(warnings, hasLength(1));
      expect(warnings.single.kind, ConflictKind.rivalVpnInstalled);
    });
  });

  group('build 2159 (B13) — always-on', () {
    test('always-on alone → the reclaim warning', () {
      final warnings = detectConflicts(
        const ConflictFacts(alwaysOnVpnEnabled: true),
      );
      expect(warnings, hasLength(1));
      expect(warnings.single.kind, ConflictKind.alwaysOnVpn);
      expect(warnings.single.text, contains('always-on VPN is set'));
    });

    test('lockdown supersedes the plain always-on warning', () {
      final warnings = detectConflicts(
        const ConflictFacts(
          alwaysOnVpnEnabled: true,
          alwaysOnLockdownEnabled: true,
        ),
      );
      expect(warnings, hasLength(1));
      expect(warnings.single.kind, ConflictKind.alwaysOnLockdown);
      expect(warnings.single.text, contains('lockdown'));
      expect(warnings.single.text, contains('blocks all traffic'));
    });

    test('lockdown alone (always-on flag unread) still warns', () {
      final warnings = detectConflicts(
        const ConflictFacts(alwaysOnLockdownEnabled: true),
      );
      expect(warnings.single.kind, ConflictKind.alwaysOnLockdown);
    });
  });

  group('build 2159 (B13) — combinations and order', () {
    test('everything at once: active first, then always-on, then '
        'installed', () {
      final warnings = detectConflicts(
        const ConflictFacts(
          installedPackages: {adGuardId, zoneAlarmId},
          otherVpnTransportActive: true,
          alwaysOnVpnEnabled: true,
        ),
      );
      expect(warnings.map((w) => w.kind), [
        ConflictKind.rivalVpnActive,
        ConflictKind.alwaysOnVpn,
        ConflictKind.filterInstalled,
        ConflictKind.filterInstalled,
      ]);
      expect(hasConflict(const ConflictFacts(alwaysOnVpnEnabled: true)),
          isTrue);
    });

    test('the detector is deterministic: same facts, same warnings', () {
      const facts = ConflictFacts(
        installedPackages: {warpId, adGuardId},
        otherVpnTransportActive: true,
        alwaysOnLockdownEnabled: true,
      );
      expect(detectConflicts(facts), detectConflicts(facts));
    });
  });
}
