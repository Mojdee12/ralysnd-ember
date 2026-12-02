/// Build 2162 (item 3): WARP quick start — a composition
/// of machinery that already exists, nothing new invented:
///
///  (a) ensureIdentity for BOTH Aether slots (cfwarp +
///      masque) via AetherPlatform.ensureIdentity — the
///      registration ladder the slots' own connects ride
///      (its fragment rung is the shipped equivalent of
///      TLS-record splitting; that literal sub-piece lives
///      inside the closed engine binary and is parked);
///  (b) the existing endpoint scan for each slot
///      (AetherController.scanEndpoints), plus, for the
///      Xray-chain WG leg, a WgEndpointScanner pass over
///      warpScanCandidates(p).take(10) — the ≤10 cap is
///      enforceable here in Dart; it is NOT enforceable
///      for MASQUE (probing happens inside the closed
///      engine), and no cap is claimed there;
///  (c) each winner is pinned the way the existing code
///      pins: AetherOptions.peer via setOptions for the
///      slots, WarpProfile.peer for the Xray-chain leg.
///
/// There is NO cross-transport balancer (none exists in
/// Ember and none is faked) — "auto-select" is each slot's
/// own engine scan choice. Step (d) of the original pick —
/// materialising the WG winner as a Profile in a local
/// "WARP" subscription via parseWgConf — is NOT done: no
/// WireGuard conf text or private key for an Aether slot
/// ever reaches Dart (identities live inside the closed
/// engine / native store), and WgEndpointScanner needs a
/// keyed Profile, so there is nothing honest to parse or
/// probe with for the slots. The WG leg below runs only
/// when the selected profile IS a keyed WARP WireGuard
/// profile the user already has.
///
/// Runs ONLY from the Quick start button on the WARP page,
/// which is shown ONLY while the warpQuickStart gate is
/// on. Returns plain-language notes for the page to show.

import '../aether/aether_controller.dart';
import '../aether/aether_platform.dart';
import 'wg_probe.dart';
import 'xray_controller.dart';
import 'xray_models.dart';

/// Cloudflare WARP's anycast peer key (the same literal
/// wg_scan_page.dart's warpPeerPublicKey carries): the WG
/// leg's handshake probes can only ever be answered by a
/// config whose peer is WARP.
const warpQuickStartPeerPublicKey =
    'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=';

/// Build 2162 fix round (W-5): whether a scan result is
/// FRESH for this run — produced at or after [runStartedAt]
/// (a small 2 s tolerance covers clock granularity between
/// the stamp and the read). A scan that was superseded
/// (_AetherSuperseded is swallowed inside scanEndpoints and
/// lastScan keeps its PREVIOUS value — possibly days old,
/// possibly another network's, and persisted across
/// restarts) must never be pinned as this run's winner.
bool warpScanIsFresh2162(DateTime scanAt, DateTime runStartedAt) =>
    !scanAt.isBefore(runStartedAt.subtract(const Duration(seconds: 2)));

Future<List<String>> runWarpQuickStart2162({
  required AetherController warp,
  required AetherController masque,
  required XrayController xray,
}) async {
  final notes = <String>[];
  final runStartedAt = DateTime.now();
  // (a) Identities for BOTH slots, via the existing ladder.
  // Fix round (W-5): each slot's ensureIdentity is wrapped
  // on its own — the slots are independent, so one slot's
  // registration failure must not abort the other slot's
  // scan; the failure is surfaced in that slot's note.
  var cfwarpIdentityFailed = false;
  var masqueIdentityFailed = false;
  try {
    await AetherPlatform.ensureIdentity('cfwarp', warp.options.protocol);
  } catch (_) {
    cfwarpIdentityFailed = true;
  }
  try {
    await AetherPlatform.ensureIdentity('masque', masque.options.protocol);
  } catch (_) {
    masqueIdentityFailed = true;
  }
  // (b) + (c) Each slot: the existing scan, then pin its
  // winner as AetherOptions.peer.
  for (final slot in [warp, masque]) {
    final identityFailed = identical(slot, warp)
        ? cfwarpIdentityFailed
        : masqueIdentityFailed;
    if (identityFailed) {
      // Surfaced per slot (W-5); the scan still runs — it
      // has its own identity ladder and may recover what
      // this call could not.
      notes.add(
        '${slot.displayName}: preparing its identity failed; '
        'its scan was still tried',
      );
    }
    try {
      await slot.scanEndpoints();
      final scan = slot.lastScan;
      if (scan != null &&
          scan.server.isNotEmpty &&
          warpScanIsFresh2162(scan.at, runStartedAt)) {
        await slot.setOptions(slot.options.copyWith(peer: scan.server));
        notes.add('${slot.displayName}: pinned ${scan.server}');
      } else if (scan != null && scan.server.isNotEmpty) {
        // W-5: a result exists but predates this run — the
        // scan was superseded and lastScan is stale. Say so
        // instead of pinning another run's endpoint.
        notes.add(
          '${slot.displayName}: the scan was interrupted, so its '
          'previous result was not pinned',
        );
      } else {
        notes.add('${slot.displayName}: the scan found no endpoint');
      }
    } catch (_) {
      notes.add('${slot.displayName}: the scan could not run');
    }
  }
  // (b) + (c) The Xray-chain WG leg: only a selected,
  // keyed WARP WireGuard profile can be probed. ≤10
  // candidates, winner pinned as WarpProfile.peer.
  final p = xray.selected;
  if (p != null &&
      p.protocol == Protocol.wireguard &&
      p.peerPublicKey == warpQuickStartPeerPublicKey) {
    try {
      final results = await WgEndpointScanner().scan(
        p,
        warpScanCandidates(p).take(10).toList(),
      );
      if (results.isNotEmpty) {
        xray.warpProfile.peer = results.first.endpoint;
        await xray.saveWarpProfile();
        notes.add('WireGuard leg: pinned ${results.first.endpoint}');
      } else {
        notes.add('WireGuard leg: no endpoint answered');
      }
    } catch (_) {
      notes.add('WireGuard leg: the scan could not run');
    }
  }
  return notes;
}
