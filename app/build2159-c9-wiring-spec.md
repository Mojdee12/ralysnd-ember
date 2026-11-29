# Build 2159 — workstream C9 (Scope B) WIRING SPEC

For the coordinator. All C9 modules are NEW files; the only
existing-file edits are in XrayVpnService.kt (B15, listed at
the end). Everything ships DEFAULT OFF. Nothing below is
wired into the app yet except B15's native half, which is
inert until step B15-2 supplies the flag.

Delivered modules:

| Feature | Module | Tests |
|---|---|---|
| B10 | `lib/wireguard/wg_tuning.dart` | `test/build2159_b10_test.dart` |
| B11 | `lib/assistant/assistant_functions.dart` | `test/build2159_b11_test.dart` |
| B13 | `lib/xray/conflict_check.dart` | `test/build2159_b13_test.dart` |
| B15 | `XrayVpnService.kt` (native, see below) | `test/build2159_b15_test.dart` (source-pin) |

Verified by this workstream: `flutter test` on the four test
files — 83/83 pass; `flutter analyze` on all seven new
Dart files — no issues. The Kotlin edits were NOT compiled
by this workstream (the release build compiles them; the
source-pin tests pin their contract strings/structure).

---

## B10 — WireGuard datagram/batch tuning

Module: `WgTuningSettings` (wg_tuning.dart:103),
`mapWgTuningToBackend` (wg_tuning.dart:270).

### Settings fields to add (coordinator)

In `XraySettings` (lib/xray/xray_models.dart:2123), beside
`tunnelMtu` (field :2175, toJson :3118, fromJson :3278 —
follow that exact pattern):

```dart
bool wgTuningEnabled = false;        // 'wgTuningEnabled' — master toggle, DEFAULT OFF
int wgDatagramsPerRead = 1;          // 'wgDatagramsPerRead'
int wgSendBufferMtuUnits = 0;        // 'wgSendBufferMtuUnits'
bool wgConnectedSocket = false;      // 'wgConnectedSocket'
```

UI: Settings → WireGuard (or V2Ray, beside the tunnel MTU
row): one switch + two number rows + one switch, all
disabled unless the master toggle is on. Under the rows,
show `WgTuningMapping.coverageSummary` verbatim — today it
reads "0 of 3 …", and the UI must not imply otherwise.

### Call site

At the AWG connect path (the controller code that calls
`XrayPlatform.setOnAwg`), when `wgTuningEnabled` is on,
build the model and map it, and journal the coverage:

```dart
final tuning = WgTuningSettings(
  datagramsPerRead: settings.wgDatagramsPerRead,
  sendBufferMtuUnits: settings.wgSendBufferMtuUnits,
  connectedSocket: settings.wgConnectedSocket,
);
final mapping = mapWgTuningToBackend(tuning);
// mapping.backendArguments is EMPTY today — pass nothing
// anywhere. Journal mapping.coverageSummary so the
// diagnostics bundle states the truth.
```

### Honesty note (do not "fix" by inventing a channel)

Recon of the vendored backend (com.wgtunnel:backend /
:parser 1.10.1, android/app/build.gradle.kts:193-195;
sources at ~/workspace/ember-app/wgtunnel-core-ref):
`TunnelBackend.start(Tunnel, BackendMode.Vpn(Config),
TunnelDnsConfig)` and the parser's `InterfaceSection`
(privateKey/address/listenPort/dns/mtu/fwMark/table/
scripts/app-lists/Amnezia family) expose NO datagram-batch,
send-buffer or connected-socket field; the native device is
built inside the backend (vpn_shared.go:93) and the only
batch surface in the tree is the netstack bind's hardcoded
`BatchSize() int { return 1 }` (bind/netstack.go:134).
**Coverage: 0 of 3 pass-through; all three are
named-unsupported in the mapper, with per-knob reasons.**
Making any knob real requires patching/rebuilding the
vendored backend (a separate, owner-visible decision), not
a Dart/Kotlin wiring change.

---

## B11 — Assistant diagnostics & exit switching

Module: `AssistantPermissions` (assistant_functions.dart:37),
`AssistantFunctions` (assistant_functions.dart:259) — pure
Dart over injectable seams; gate = reads for
checkAddress/exitInfo/exitInfoBothDirections/listExits/
searchCatalog, changes for switchExit; a closed gate throws
`AssistantRefusal` before any seam runs.

### Settings fields to add (coordinator)

In `AppSettings` (lib/app_settings.dart:45), two INDEPENDENT
toggles, both DEFAULT OFF:

```dart
bool assistantReadsAllowed = false;    // 'assistant_reads_allowed'
bool assistantChangesAllowed = false;  // 'assistant_changes_allowed'
```

UI: Settings → (new) Assistant section: "Assistant can
check" (reads) and "Assistant can switch exits" (changes),
each its own switch; neither enables the other.

### Seam bindings (coordinator, Dart side)

Construct `AssistantFunctions` where the platform binding
lands, with:

- permissions: snapshot of the two AppSettings fields.
- dnsProbe/tcpProbe/tlsProbe: lib/net/probe.dart
  (`resolveFirstIp`, `tlsProbe`) and lib/net/tcp_ping.dart —
  or ConnectionChecker's injected probes
  (lib/xray/diagnostics.dart:227) reused directly.
- httpProbe: an HTTPS GET through the live session's SOCKS
  (cf. diagnostics.dart's socksDomainRequestMs pattern),
  returning the status code.
- exitLookup: ExitInfo lookups per direction — proxy via
  the existing exit lookup behind lib/xray/exit_info.dart,
  direct via the same lookup bypassing the tunnel.
- exitLister: the live fallback group's members
  (AssistantExit ids = the profile ids the switch path
  already uses).
- switchPerformer: the controller's existing
  switch-to-profile entry point, returning its acceptance.

### Platform binding — what exists in-tree vs what to add

EXISTS: nothing. `grep -ri "assistant|VoiceInteraction|
appfunctions" android/app/src/main/AndroidManifest.xml
android/app/src/main/kotlin/ lib/` returns no assistant,
voice-interaction or AppFunctions hook of any kind (the
only hits are unrelated prose). There is no dependency, no
service, no Kotlin class.

SDK EVIDENCE: the tree is NOT blocked on SDK level.
compileSdk = 37 (android/app/build.gradle.kts:27) and
targetSdk = flutter.targetSdkVersion
(build.gradle.kts:100), which the installed Flutter tool
pins at 36 (toolchain/flutter/packages/flutter_tools/
gradle/src/main/kotlin/FlutterExtension.kt:34 —
targetSdkVersion = 36). AppFunctions is an Android 16
(API 36) framework surface, so the level suffices;
minSdk 26 means the binding must runtime-gate on
Build.VERSION.SDK_INT >= 36.

TO ADD (coordinator, native — outside C9's file scope):
1. The AppFunctions runtime: either the framework
   `android.app.appfunctions` service (API 36+) or the
   androidx.appfunctions dependency in
   android/app/build.gradle.kts (not present today).
2. A manifest `<service>` for it (BIND_APP_FUNCTIONS /
   the androidx AppFunctionService declaration) in
   AndroidManifest.xml (not present today).
3. A Kotlin bridge that maps each app function onto the
   MethodChannel the Dart `AssistantFunctions` is exposed
   through, surfacing `AssistantRefusal.message` verbatim
   as the function's error result.
4. Device proof is Android-16-only by definition; on
   API < 36 the functions are simply absent, and both
   opt-ins remain off/harmless.

---

## B13 — Conflict/interference warnings

Module: `detectConflicts(ConflictFacts)` →
`List<ConflictWarning>` (conflict_check.dart:202);
`knownConflictingPackages` (conflict_check.dart:78) is the
single const edit point for package ids.

### No settings field

The detector is advisory and read-only; no toggle is
required by the feature spec. (If the coordinator wants a
mute, add `bool conflictWarningsMuted = false` to
XraySettings and skip the banner — optional, not built.)

### Facts gatherer to add (coordinator, native)

A MethodChannel method (e.g. 'conflictFacts' on the
existing app channel, MainActivity.kt) returning:

- installedPackages: for each id in
  `knownConflictingPackages`, PackageManager presence —
  query ONLY those ids (no QUERY_ALL_PACKAGES).
- otherVpnTransportActive / emberOwnsActiveVpn /
  activeVpnOwnerPackage: ConnectivityManager default
  network capabilities — TRANSPORT_VPN presence (the
  pattern already at CoreService.kt:133/:192,
  ConnectWidget.kt:107), owner via
  NetworkCapabilities.getOwnerUid() (API 29+) compared
  against Ember's own UID, owner package via
  PackageManager.getPackagesForUid.
- alwaysOnVpnEnabled / alwaysOnLockdownEnabled: HONEST
  GAP — Android exposes no public API for ANOTHER app's
  always-on/lockdown state. Until a source exists the
  gatherer returns false for both; the detector supports
  the facts the day a source (e.g. a device-owner profile
  or a future platform API) can supply them. Do not fake
  these from heuristics.

Re-verify the four package ids in
`knownConflictingPackages` against the Play Store when the
gatherer lands (they are from knowledge, kept in one list
precisely so this check is one edit).

### Call sites

- Dart: wherever the shell builds the Home/connect surface
  (XrayController state read + ember_shell.dart), fetch
  facts once per foreground/connect attempt, run
  `detectConflicts`, and render warnings above the Connect
  control using `ConflictWarning.text` verbatim. Never
  block a connect on a warning.

---

## B15 — TUN interface reuse on reconnect (native, DONE)

Implemented in XrayVpnService.kt by this workstream (the
only existing file C9 edited). Contract:

- Extra `EXTRA_REUSE_TUN = "reuseTun"` on ACTION_START,
  read with default false (XrayVpnService.kt, onStartCommand
  ACTION_START branch); companion `start(...)` gained
  `reuseTun: Boolean = false` and puts the extra.
- `TunShape(dns, ipv6, mtu, bridge, appsFingerprint)` —
  the fingerprint reads CoreService's per-app mode + sets,
  the same store applyApps applies. Shape recorded on every
  successful establishTun in startTunnel; cleared wherever
  the TUN fd closes (stopProcessesLocked) and by the
  WARP/SOCKS starts.
- Reuse decision: `reuseTun && tunPfd != null &&
  sessionTunShape == newShape` → keep the fd/interface,
  `stopProcesses(keepTun = true)`, respawn core, restart
  the bridge on the SAME fd; breadcrumb
  `xray:tun-reused-on-reconnect`. Any mismatch → the
  unchanged ≤2158 full re-establish.
- DROP mechanism: the interface and its routes are never
  torn down on this path; stopProcessesLocked stops the
  bridge first (hev quit+join / tunlink kill) and then the
  core, so mid-reconnect the TUN has no reader — the kernel
  queues and drops; nothing reroutes direct (same
  no-reader blackhole as the build-2063 kill-switch hold).
- Reachability, honestly: reuse can only fire while this
  service instance still holds a TUN fd — in practice the
  kill-switch blackhole hold (build 2063: fd held, data
  plane down, Dart auto-reconnect on its way) and any
  start that lands while a previous TUN is still held.
  A plain stop/pause closes the fd, and the next start
  re-establishes exactly as before. WARP/SOCKS sessions
  never reuse (their own TUN bodies; out of scope).
- Resume: the flag is retained as `sessionReuseTun` and
  resumeTunnel re-passes it.

### Remaining wiring (coordinator)

1. Settings field in `XraySettings`:
   `bool tunReuseOnReconnect = false;` — JSON key
   'tunReuseOnReconnect', following the tunnelMtu pattern
   (field :2175 / toJson :3118 / fromJson :3278). UI:
   Settings → V2Ray, "Reuse the tunnel interface on
   reconnect", DEFAULT OFF.
2. Dart: `XrayPlatform.setOn` (lib/xray/xray_platform.dart,
   the 'bridge' argument at :347 is the pattern) gains
   `bool reuseTun = false` → `'reuseTun': reuseTun` in the
   xraySetOn map; the controller passes
   `settings.tunReuseOnReconnect`.
3. Native: MainActivity.kt's "xraySetOn" handler (the
   `call.argument<String>("bridge") ?: "hev"` argument at
   its XrayVpnService.start call) gains
   `reuseTun = call.argument<Boolean>("reuseTun") ?: false`
   as the new trailing argument. Until steps 2–3 land, the
   native side reads the absent extra as false — behaviour
   identical to ≤2158.

### Device-only proofs (cannot be proven host-side)

- That packets emitted mid-reconnect on the reused TUN are
  dropped, never seen on the underlying network (packet
  capture on the device/underlay during a flagged
  reconnect, kill-switch hold → auto-reconnect path).
- That hev re-attaches to the same fd (HevTunManager.start
  dups it) and tunlink accepts the same fd via a fresh
  SCM_RIGHTS handoff, with traffic flowing after.
- That the interface/routes/MTU visible in
  `ip addr`/`ip route` are byte-identical before and after
  a flagged reconnect (the no-churn claim), and that a
  shape-changed reconnect (toggle IPv6 or MTU between
  attempts) still re-establishes.
- Kotlin compilation itself is proven by the coordinator's
  release build (this workstream ran the Dart gates only).
