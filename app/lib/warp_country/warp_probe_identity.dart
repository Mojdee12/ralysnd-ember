/// Build 2177 — the probe's own WARP identity, provisioned from Dart.
///
/// The 2176 defect (owner device verdict 2026-12-08): Ping-all
/// returned NO ping at all. Root cause, verified in source:
///
/// * The Kotlin probe (`WarpCountryProbe.start`) aborts the WHOLE run
///   before measuring any gateway when lane 0 holds no identity:
///   `if (!ensureProbeIdentity()) error("identity")`
///   (`WarpCountryProbe.kt`, `start`). Its only identity source was
///   the binary's `--register` ECH ladder
///   (`AetherSlot.ensureIdentity`, `AetherCore.kt:1182`) — the ladder
///   the live path already proved filtered on this line
///   (`IDENTITY_BLOCKED`, build 2175 fix H9), with no other route.
/// * The donor's `Nat64Probe.probeIdentity` tries
///   `WarpIdRelay.registerStandalone` FIRST (direct → worker → front
///   — the routes that DO work on this line); the 2175 port replaced
///   both donor branches with the ladder alone (spec §2.2 —
///   WarpIdRelay was item 2, out of 2175 scope). Item 2 has since
///   landed in Dart (`lib/cloudflare/warp_id_relay.dart`), so the
///   donor's first branch is restored here, in Dart, with no engine
///   change: a fresh registration through the working routes,
///   written as `tunnel.toml` into all four lanes (the donor shares
///   ONE identity text across every parallel run).
///
/// Deliberately NOT `WarpIdRelay.registerStandalone()` itself: its
/// !direct branch reads back the LIVE cfwarp slot's identity, which
/// must never be the probe's — the probe's identity stays its own,
/// so a ping can never take the live session (donor probeIdentity
/// header; D-1 fail-closed stands: the live identity is never
/// copied or read here). The route list below IS registerStandalone's
/// list verbatim (direct → worker → front), minus that shortcut.
///
/// File I/O here is synchronous on purpose: the helper runs from the
/// country page's widget tests, and async file I/O never completes
/// under the testWidgets FakeAsync zone (build 2175, F-2
/// diagnosis). The files are ~1 KiB; a torn write is self-healing —
/// the reuse check validates before trusting a file, and the Kotlin
/// side treats an invalid identity as absent.
library;

import 'dart:io';

import '../cloudflare/warp_id_relay.dart';
import '../core/android_core.dart';
import 'warp_country.dart';

/// One probe lane's data dir, resolved the way
/// [WarpIdRelay.slotDir] resolves slot dirs: the app data dir's
/// `no_backup/` root, which is also what `AetherSlot.dataDir`
/// (`AetherCore.kt:1075`) builds Kotlin-side.
Future<Directory> warpProbeLaneDir(int lane) async {
  assert(lane >= 0 && lane < kWarpProbeDirs.length);
  final appDir = File(await AndroidCore.dataDir()).parent.path;
  return Directory('$appDir/no_backup/${kWarpProbeDirs[lane]}');
}

/// Makes sure the probe lanes hold their own WARP identity before a
/// ping run.
///
/// Reuse first: a valid identity already in lane 0 is the donor's
/// cached `identity.toml` — it is copied to any lane missing one and
/// no registration happens. Otherwise a FRESH identity is registered
/// through the donor's route order (direct → worker → front) and
/// written to all four lanes. Never the live identity (see above).
///
/// Throws [StateError] with a readable message when no route
/// provisions an identity; the caller shows it — never a silent
/// no-ping.
Future<void> ensureWarpProbeIdentity({WarpIdRelay? relay}) async {
  final r = relay ?? WarpIdRelay();
  final dirs = <Directory>[
    for (var i = 0; i < kWarpProbeDirs.length; i++)
      await warpProbeLaneDir(i),
  ];
  final master = File('${dirs[0].path}/tunnel.toml');
  var reusable = false;
  try {
    reusable = master.existsSync() &&
        WarpIdRelay.identityFileValid(
          master.readAsStringSync(),
          masque: false,
        );
  } catch (_) {
    reusable = false;
  }
  if (reusable) {
    final text = master.readAsStringSync();
    for (final d in dirs.skip(1)) {
      final f = File('${d.path}/tunnel.toml');
      var copy = true;
      try {
        copy = !f.existsSync() ||
            !WarpIdRelay.identityFileValid(
              f.readAsStringSync(),
              masque: false,
            );
      } catch (_) {
        copy = true;
      }
      if (copy) {
        d.createSync(recursive: true);
        f.writeAsStringSync(text);
      }
    }
    return;
  }
  final direct = await r.directReachable();
  final worker = await r.base();
  final routes =
      WarpIdRelay.standaloneRoutes(direct: direct, worker: worker);
  String? toml;
  String? lastError;
  for (final route in routes) {
    try {
      final p = await r.provisionFull(
        route.base,
        masque: false,
        enableWarp: true,
      );
      if (!p.warpEnabled) {
        lastError = 'Cloudflare did not enable WARP for this account.';
        continue;
      }
      if (!WarpIdRelay.identityFileValid(p.toml, masque: false)) {
        lastError = 'Cloudflare answered without a usable identity.';
        continue;
      }
      toml = p.toml;
      break;
    } catch (e) {
      lastError = e.toString();
    }
  }
  if (toml == null) {
    throw StateError(
      'The Warp ping identity could not be made'
      '${lastError == null ? '' : ' ($lastError)'} — Ping-all needs one '
      'before it can measure. Check the connection and try again.',
    );
  }
  for (final d in dirs) {
    d.createSync(recursive: true);
    File('${d.path}/tunnel.toml').writeAsStringSync(toml);
  }
}
