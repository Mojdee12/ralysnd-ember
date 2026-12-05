# Builds the Windows app (Electron shell + Go cores + engine
# sidecars) into dist\:
# - Ralysnd-Ember-<version>\: "Ralysnd Ember.exe" (the Electron
#   shell, electron-builder's win-unpacked output), core\
#   (firefox-vpn-core.exe — the Mozilla engine's core;
#   firefox-vpn-tun.exe — the TUN service the bridge holds
#   sessions with; ember-tun-bridge.exe — the proxy-mode TUN
#   helper), and one folder per engine sidecar beside the app;
# - Ralysnd-Ember-<version>-Windows-x64.zip: the portable app;
# - Ralysnd-Ember-<version>-Windows-Setup-x64.exe: the installer
#   (app\windows\installer\firefox-vpn.iss, Inno Setup 6),
#   per-machine; it registers ONLY the TUN service
#   (core\firefox-vpn-tun.exe install).
# BUILD 2050: there is no ember-service.exe anymore — the Go
# service is retired (delta2050-architecture.md): the elevated
# Electron host owns the engines in-process, and the installer
# removes the old service during the S2.8 upgrade sequence.
# The version is "major.minor.patch" from electron\package.json,
# or -AppVersion; a dist folder that already exists is refused.
# The cores get the public half of the update signing key
# (scripts\signing-key.ps1) as before.
# PowerShell 7: Windows PowerShell 5.1 writes zip paths with backslashes.
#Requires -Version 7
param([string]$AppVersion, [int]$BuildNumber = 2058)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$pkg = Get-Content "$root\electron\package.json" -Raw | ConvertFrom-Json
$version = $pkg.version
if ($AppVersion) { $version = $AppVersion }
$out = "$root\dist\Ralysnd-Ember-$version"
if (Test-Path $out) { throw "$out already exists; bump the version in electron\package.json" }

# Inno Setup's compiler: ISCC on the PATH, else its usual places.
$iscc = (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source
if (-not $iscc) {
    $iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
        "$env:ProgramFiles\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $iscc) { throw 'Inno Setup 6 is needed for the installer (winget install JRSoftware.InnoSetup)' }

New-Item -ItemType Directory -Force "$root\dist" | Out-Null

# --- Electron dependency install (CI FIX 3, BUILD 2050) ---
# This block used to live in "The Electron shell" section
# below, AFTER the stub regression lock — on a fresh CI
# checkout there are no node_modules when the suites run,
# and harness2050 §B crashed loading the real koffi native
# dependency (protected-store.js <- warp-manager.js <-
# harness2050-stub-test.cjs): "Cannot find module 'koffi'".
# Locally electron\node_modules exists from development,
# which masked it. The install therefore runs FIRST; every
# step's content is unchanged, only the order. Nothing above
# this point (version read, ISCC lookup, dist mkdir) or in
# the lock steps depends on node_modules being absent, and
# electron\node_modules is gitignored, so installing here
# disturbs no clean-tree or placeholder assertion.
Push-Location "$root\electron"
try {
    if (Test-Path 'package-lock.json') { npm ci } else { npm install }
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
} finally { Pop-Location }

# --- Regression locks (2045 adversarial fix round) ---
# The locks for this build's fixes run HERE, in the blocking
# build path — a lock that only runs when a human remembers
# it is not a lock. (The demoseed proof needs a display and
# stays a pre-release manual gate.)
#
# AUDIT 2048 A-1: this step used to run only the RegionHop
# and updater suites; the repair*/capture/coherence/probe/
# rowclick/singbox/watcher locks that prove this build's own
# fixes existed on disk but NOTHING in the shipping pipeline
# executed them. EVERY electron stub suite is now enumerated
# EXPLICITLY below (no globbing — a suite that is not listed
# here does not run, and a listed suite that is missing or
# skipped fails the build via the count assertion after the
# loop). contract-suite.cjs is deliberately NOT in this
# list: it is env-gated (needs the fixture built by
# run-contract-suite.sh) and runs as its own blocking gate
# below — running it here would double-run it without its
# fixture. probe2044-stub.cjs / probe2044.js are helpers the
# probe suite loads, not suites, and are not listed.
$stubSuites = @(
    'capture-mode-stub-test.cjs',
    'coherence-stub-test.cjs',
    'probe2044-stub-test.cjs',
    'regionhop-defaults-test.cjs',
    'repair2047-stub-test.cjs',
    'repair2048-stub-test.cjs',
    'repair2048b-stub-test.cjs',
    'repair2048c-stub-test.cjs',
    'repair2048d-stub-test.cjs',
    'repair2048e-stub-test.cjs',
    'repair2048f-stub-test.cjs',
    'repair2048g-stub-test.cjs',
    'repair2048h-stub-test.cjs',
    'repair2048i-stub-test.cjs',
    'repair2048j-stub-test.cjs',
    'repair2048k-stub-test.cjs',
    'repair2048l-stub-test.cjs',
    'repair2048m-stub-test.cjs',
    'repair2049-stub-test.cjs',
    'repair2049b-stub-test.cjs',
    'repair2049c-stub-test.cjs',
    'repair2049d-stub-test.cjs',
    'repair2049e-stub-test.cjs',
    'foundation2050-stub-test.cjs',
    'installer2050-stub-test.cjs',
    'tun2050-stub-test.cjs',
    'mozilla2050-stub-test.cjs',
    'converge2050-stub-test.cjs',
    'quitsettle2050-stub-test.cjs',
    'wg2050-stub-test.cjs',
    'warp2050-stub-test.cjs',
    'openvpn2050-stub-test.cjs',
    'lantern2050-stub-test.cjs',
    # BUILD 2050 (B-UR): the UR vendor-CLI manager lock.
    'ur2050-stub-test.cjs',
    'integration2050-stub-test.cjs',
    # The repair2050 successor suite (WS-F): harness2050,
    # enumerated directly below — the R-36 gate's tier (a).
    'harness2050-stub-test.cjs',
    # FIX ROUND 1: the adversarial-blocker behavioural locks.
    'fix2050-stub-test.cjs',
    # FIX ROUND 3: the koffi FFI regression lock (validating
    # fake-koffi drives every win32 FFI path of the host).
    'ffi2050-stub-test.cjs',
    # BUILD 2051 (Burning Route): the appearance lock.
    'route2051-stub-test.cjs',
    # BUILD 2052: the repair locks (W1–W6).
    'repair2052-stub-test.cjs',
    # BUILD 2053: the convicted-defect locks (M1–M5, W1–W2, A1–A4).
    'repair2053-mozilla-stub-test.cjs',
    'repair2053-m5-stub-test.cjs',
    'repair2053-warp-stub-test.cjs',
    'repair2053-aether-stub-test.cjs',
    # BUILD 2054: the Mozilla acceptance locks (F1 panel/sweep,
    # F2 donor ownership + traffic-proven verdict, F3 view bypass).
    'repair2054-mozilla-stub-test.cjs',
    # BUILD 2055: the Mozilla streaming-ping locks, the WARP
    # scan-surfacing locks, the kill-switch locks (renderer +
    # host/helper), the service-log scrub + DACL locks, and the
    # name-removal gate (WS5).
    'repair2055-mozilla-stub-test.cjs',
    # BUILD 2056 (WS-A): the Mozilla ping busy-state, refusal-
    # note and pass-gate locks + the connect-handoff (A4) lock.
    'repair2056-mozilla-stub-test.cjs',
    # BUILD 2056 (WS-B): the WARP scan guard / plain-language
    # outcome / progress+cancel / DNS-edge locks.
    'repair2056-warp-stub-test.cjs',
    # BUILD 2056 (WS-C): the problem-report completeness gate
    # (per-source sections, service.log tail, problem retention).
    'repair2056-report-stub-test.cjs',
    # BUILD 2056 (WS-E2): the exit-cause fidelity locks (cause
    # exit/host-stop/signal in state + event + service.log line;
    # host-stop renders as a stop, never a Failed paint; the
    # problem-class carve-out for host-stop proc.exit lines).
    'repair2056-exitcause-stub-test.cjs',
    # BUILD 2057 (bansos-analysis fixes): the OpenVPN sanitizer
    # parity corpus leg (H-1, shared with the Go leg) + the M-2/
    # M-3/M-4/M-11 and L-1/L-2/L-3/L-19 OpenVPN locks.
    'repair2057-openvpn-stub-test.cjs',
    # BUILD 2057: the URnetwork fail-closed JWT (H-2), SOCKS
    # proof fragmentation (M-5), connect/disconnect honesty
    # (M-6/M-8) and status consistency (L-4) locks.
    'repair2057-ur-stub-test.cjs',
    # BUILD 2057: the Converge empty-whitelist kill-nothing lock
    # (H-3), journal honesty (M-10), absent-seam (L-18) and
    # non-numeric-ts (L-20) locks.
    'repair2057-converge-stub-test.cjs',
    # BUILD 2057: the MIB_IF_ROW2 counter-offset lock (M-1, with
    # the fake-koffi fixture), TUN start guard (M-12), sweep
    # honesty (L-15), integer port (L-16) and the Aether IPv6
    # route / probe-failure locks (M-9/L-17).
    'repair2057-tun-stub-test.cjs',
    # BUILD 2057: the Lantern native-hygiene locks (L-5..L-9)
    # and the uninstall kill-switch disarm honesty lock (L-14).
    'repair2057-lantern-stub-test.cjs',
    # BUILD 2058: the H-1 UR reconnect tile-stop lock, the
    # M-1/M-2 converge journal locks, the M-3 Lantern dial
    # budget + L-2 body-cap locks, and the L-3/L-4/L-5/L-7 locks.
    'repair2058-stub-test.cjs',
    'repair2055-warp-stub-test.cjs',
    'repair2055-killswitch-stub-test.cjs',
    'repair2055-killswitch-host-stub-test.cjs',
    'repair2055-servicelog-stub-test.cjs',
    'namegate2055-stub-test.cjs',
    'rowclick-stub-test.cjs',
    'singbox-stub-test.cjs',
    'updater-stub-test.cjs',
    'watcher-stub-test.cjs'
)
$stubSuitesRun = 0
foreach ($suite in $stubSuites) {
    $suitePath = "$root\electron\tools\$suite"
    if (-not (Test-Path $suitePath)) { throw "Electron stub suite listed but missing on disk: $suite" }
    node $suitePath
    if ($LASTEXITCODE -ne 0) { throw "Electron stub regression lock FAILED: $suite" }
    $stubSuitesRun++
}
if ($stubSuitesRun -ne $stubSuites.Count) { throw "Electron stub regression locks INCOMPLETE: ran $stubSuitesRun of $($stubSuites.Count) listed suites" }
Write-Host "Electron stub regression locks OK ($stubSuitesRun/$($stubSuites.Count) suites)"

# --- Go regression locks (SCAN 2048 F-1, BLOCKING) ---
# The pre-fix script claimed "the Go locks run in the core
# test step below" — no such step existed, and the shipping
# pipeline ran ZERO Go tests: every 2048 lock (OpenVPN
# greeting, WARP register-once, Lantern dir repair, the
# adversarial-review locks) executed only when a human ran
# go test by hand. This step is that missing gate: the
# gated packages' tests under the exact tag combo the CI
# binaries are built with, throw on any failure. BUILD 2050:
# ./cmd/ember-service/ leaves this gate with the retired
# service binary (R-36) — its successor locks are the host
# stub suites above (foundation2050, installer2050, ...).
# AUDIT 2048 A-2: the gate used to cover ./cmd/ember-service/
# only, while the Mozilla contract's other half — the core
# the service spawns (cmd/firefox-vpn-core) and the
# internal packages carrying its accounts/fxa/guardian
# tests — ran nowhere in the pipeline. The package set below
# is every core package whose tests PASS on the build host
# under this tag combo (verified firsthand when this gate
# was widened). Deliberately NOT gated, because their tests
# fail on the host for pre-existing environmental reasons
# (do not wire a red gate): internal/config, internal/desktop,
# internal/proxy, internal/resolver (whole-module failures,
# 2046 record), internal/service (TestDNSTestEndpointComparesWithSystem
# performs live external DNS lookups), internal/tunservice
# (TestDirectUDPGoesOutAndComesBack performs live UDP).
# internal/tunstack carries no test files. BUILD 2055:
# internal/wfp gained the kill-switch composition tests and
# cmd/ember-killswitch its CLI contract tests — both are pure
# (no live WFP, no network) and join the gate below.
Push-Location "$root\core"
try {
    go test -count=1 -tags "ci ur_sdk" ./cmd/firefox-vpn-core/ ./cmd/ember-killswitch/ ./internal/accounts/ ./internal/controlplane/ ./internal/egress/ ./internal/fxa/ ./internal/guardian/ ./internal/logx/ ./internal/netcheck/ ./internal/netstate/ ./internal/routing/ ./internal/securefile/ ./internal/serverlist/ ./internal/signing/ ./internal/tun/ ./internal/tunapi/ ./internal/update/ ./internal/version/ ./internal/wfp/ ./mobile/
    if ($LASTEXITCODE -ne 0) { throw 'Go regression locks FAILED (firefox-vpn-core + gated internal packages, -tags "ci ur_sdk")' }
} finally { Pop-Location }
Write-Host 'Go regression locks OK (firefox-vpn-core + gated internal packages, -tags "ci ur_sdk")'

# --- Go targeted lock: offPass budgets (BUILD 2056, adversarial
# round 2, H2, BLOCKING) ---
# internal/service stays OUT of the gate above: other tests in
# the package fail on the build host for pre-existing
# environmental reasons (TestDNSTestEndpointComparesWithSystem
# performs live external DNS lookups). But the BUILD 2056 WS-A
# A3/A5 locks — the offPass budget split (no-bootstrap short
# budget vs the bootstrap-configured full budget + retry) —
# live in that package (ping_offpass_nobootstrap_budget_test.go
# + ping_offpass_retry_test.go) and previously had NO CI venue:
# they ran only when a human ran go test by hand. This step is
# their venue: a -run filter over exactly the TestPingOffPass*
# tests, so the package's environmental failures stay ungated
# while these locks fail the build on failure.
Push-Location "$root\core"
try {
    go test -count=1 -run 'TestPingOffPass' ./internal/service/
    if ($LASTEXITCODE -ne 0) { throw 'Go targeted lock FAILED: TestPingOffPass* in ./internal/service/ (BUILD 2056 WS-A offPass budgets)' }
} finally { Pop-Location }
Write-Host 'Go targeted lock OK (TestPingOffPass* in ./internal/service/)'

# --- Go targeted lock: OpenVPN sanitizer corpus (BUILD 2057,
# H-1, BLOCKING) ---
# cmd/ember-service stays OUT of the gate above (it carries
# host-bound smoke tests that predate this gate). But the BUILD
# 2057 H-1 parity lock — TestOvpnCorpusBlockedDirectives2057,
# which drives the Go sanitizer over the SAME corpus file the JS
# leg (repair2057-openvpn-stub-test.cjs) consumes — must fail
# the build on failure: a JS/Go divergence in the blocked-
# directive set reopens the nested-config code-exec bypass.
# This step is its venue: a -run filter over exactly that test.
Push-Location "$root\core"
try {
    go test -count=1 -run 'TestOvpnCorpusBlockedDirectives2057' ./cmd/ember-service/
    if ($LASTEXITCODE -ne 0) { throw 'Go targeted lock FAILED: TestOvpnCorpusBlockedDirectives2057 in ./cmd/ember-service/ (BUILD 2057 H-1 sanitizer corpus)' }
} finally { Pop-Location }
Write-Host 'Go targeted lock OK (TestOvpnCorpusBlockedDirectives2057 in ./cmd/ember-service/)'

# --- Go targeted locks: BUILD 2058 (L-1 + L-6, BLOCKING) ---
# internal/proxy and cmd/ember-service stay OUT of the gate
# above for the pre-existing environmental reasons recorded
# there; the 2058 locks (nil-Pass guard, ovpn cleanup
# clear-only-on-success) are pure and get their venue here.
Push-Location "$root\core"
try {
    go test -count=1 -run 'TestNewControllerNilPass2058' ./internal/proxy/
    if ($LASTEXITCODE -ne 0) { throw 'Go targeted lock FAILED: TestNewControllerNilPass2058 in ./internal/proxy/ (BUILD 2058 L-1)' }
    go test -count=1 -run 'TestOvpnCleanup2058' ./cmd/ember-service/
    if ($LASTEXITCODE -ne 0) { throw 'Go targeted lock FAILED: TestOvpnCleanup2058* in ./cmd/ember-service/ (BUILD 2058 L-6)' }
} finally { Pop-Location }
Write-Host 'Go targeted locks OK (BUILD 2058 L-1 + L-6)'

# --- Contract suite: RETIRED in BUILD 2050 (R-36) ---
# The real-payload shell<->service contract gate
# (run-contract-suite.sh + contract-suite.cjs) proved the
# named-pipe transport; the pipe dies with the service (R-01),
# so the suite retires with it — adapted, not weakened, per
# the 2050 gate: its successor is the R-36 host matrix harness
# driving the packaged elevated host through the test-control
# surface (study S2.9, tiers a/b).
# BUILD 2050 (WS-F): the R-36 harness gate. Tier (a) — the
# NO_SYSTEM drive-surface suites — runs in the stub list
# above (harness2050-stub-test.cjs, BLOCKING like every lock
# there). Tier (b) — the real-machine legs
# (electron\tools\harness2050-tierb.ps1: Job Object, Lantern
# fabricated-SID repair + h2c call, TUN session, wg/warp
# stores + 2047 migration, GetIfEntry2) — needs the packaged
# tree, so it is invoked BLOCKING after the sidecars are
# staged (see "R-36 harness tier-(b)" below). No engine may
# be declared migrated until its leg runs.

# --- The Electron shell ---
# (Dependencies were installed before the regression locks
# above — CI FIX 3; this step only runs the build.)
Push-Location "$root\electron"
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'the Electron build failed' }
} finally { Pop-Location }
$unpacked = "$root\electron\dist\win-unpacked"
if (-not (Test-Path "$unpacked\Ralysnd Ember.exe")) { throw "electron-builder output not found at $unpacked" }
Copy-Item $unpacked $out -Recurse

# Package trim (2042 requirement A4): the app UI is English-only by the
# owner's ruling, so Electron's 55 shipped locale packs (~51 MB) are
# dead weight — keep en-US only. No engine or feature is touched.
$locDir = "$out\locales"
if (Test-Path $locDir) {
    Get-ChildItem $locDir -Filter *.pak | Where-Object { $_.Name -ne 'en-US.pak' } |
        Remove-Item -Force
}

# The build stamp the About page shows.
$commit = ''
try { $commit = (git -C $root rev-parse --short HEAD 2>$null) } catch {}
@{ version = $version; build = $BuildNumber; commit = "$commit" } |
    ConvertTo-Json | Set-Content "$out\resources\build.json" -Encoding utf8

# The RegionHop defaults secret route — the same discipline as
# the Android CI: the repo carries only the placeholder Dart
# file; when EMBER_REGIONHOP_DEFAULTS_B64 carries the real one
# (base64), it is decoded OUTSIDE the tree, converted to the
# shell's JSON (electron\tools\extract-regionhop-defaults.mjs)
# into the staged app only, and the temp file is deleted. The
# repo never sees the real values; without the variable the
# build ships no defaults and the RegionHop page reports the
# panel as not configured.
#
# 2045 (scan F-1) — BLOCKING completeness gate: the 2044 build
# shipped a defaults JSON with only 3 of 5 fields (the
# converter silently dropped the two concatenated-literal
# fields) and RegionHop was dead in the package while the log
# printed "extracted (3 fields)" and shipped anyway. Now the
# converter hard-fails on any missing field, the produced JSON
# is gated through check-regionhop-defaults.mjs against the
# controller's contract (all 5 fields, non-placeholder, at
# least one usable relay line), and in CI a MISSING secret is
# itself a build failure — a CI package with RegionHop
# silently dead must never ship again.
if ($env:EMBER_REGIONHOP_DEFAULTS_B64) {
    # SCAN 2048 F-7: randomised temp name, like every other
    # secret-adjacent file in this tree — the pre-fix name
    # (rh-defaults-<BuildNumber>.dart) was predictable in a
    # shared temp dir.
    $tmpDart = Join-Path ([System.IO.Path]::GetTempPath()) ("rh-defaults-" + [System.IO.Path]::GetRandomFileName() + ".dart")
    try {
        [System.IO.File]::WriteAllBytes($tmpDart, [System.Convert]::FromBase64String($env:EMBER_REGIONHOP_DEFAULTS_B64))
        node "$root\electron\tools\extract-regionhop-defaults.mjs" $tmpDart "$out\resources\regionhop-defaults.json"
        if ($LASTEXITCODE -ne 0) { throw 'RegionHop defaults conversion failed' }
        node "$root\electron\tools\check-regionhop-defaults.mjs" "$out\resources\regionhop-defaults.json"
        if ($LASTEXITCODE -ne 0) { throw 'RegionHop defaults gate FAILED: the packaged defaults are incomplete (see the gate output above)' }
        Write-Host 'RegionHop defaults: converted from the CI secret for this build (gate: complete).'
    } finally {
        Remove-Item $tmpDart -Force -ErrorAction SilentlyContinue
    }
} elseif ($env:CI) {
    throw 'EMBER_REGIONHOP_DEFAULTS_B64 is not set in CI — refusing to ship a package whose RegionHop defaults are silently absent (scan F-1 gate)'
} else {
    # Not CI: a local build may legitimately carry no
    # defaults — but never SILENTLY (adversarial fix round).
    Write-Warning 'EMBER_REGIONHOP_DEFAULTS_B64 is not set: this package ships WITHOUT RegionHop defaults and the RegionHop page will report the panel as not configured. Release builds run in CI, where this is a hard failure.'
}

# --- The Go cores (BUILD 2050: no Ember service binary) ---
$public = & "$PSScriptRoot\signing-key.ps1"
Push-Location "$root\core"
try {
    $env:APP_VERSION = $version
    go generate ./cmd/firefox-vpn-core
    if ($LASTEXITCODE -ne 0) { throw 'go generate failed' }
    $ldflags = "-s -w -X github.com/armanlife/firefox-vpn-client/core/internal/version.Current=$version"
    if ($public) { $ldflags += " -X github.com/armanlife/firefox-vpn-client/core/internal/signing.Key=$public" }
    New-Item -ItemType Directory -Force "$out\core" | Out-Null
    go build -trimpath -ldflags $ldflags -o "$out\core\firefox-vpn-core.exe" ./cmd/firefox-vpn-core
    if ($LASTEXITCODE -ne 0) { throw 'go build (core) failed' }
    go build -trimpath -ldflags $ldflags -o "$out\core\ember-tun-bridge.exe" ./cmd/ember-tun-bridge
    if ($LASTEXITCODE -ne 0) { throw 'go build (tun bridge) failed' }
    # BUILD 2055 (WS3): the kill-switch helper — a one-shot CLI
    # over internal/wfp (arm/disarm/state, JSON out) that the
    # elevated host spawns per verb. NOT a service: the retired
    # ember-service stays retired (R-38); this binary is a tool.
    go build -trimpath -ldflags $ldflags -o "$out\core\ember-killswitch.exe" ./cmd/ember-killswitch
    if ($LASTEXITCODE -ne 0) { throw 'go build (killswitch helper) failed' }
    # BUILD 2050: ember-service.exe is NOT built or staged —
    # the service is retired (R-38); the elevated host owns the
    # engines, and URnetwork rides the vendor CLI via the host
    # (R-28), not an SDK linked into a service.
    & "$PSScriptRoot\build-windows-tun.ps1" -Version $version -Out "$out\core" -PublicKey $public
} finally { Pop-Location }

# --- Engine sidecars (scripts\fetch-windows-sidecars.ps1) ---
# Each folder beside the app, where the shell's controllers look
# for it. warp-plus is RETIRED (WARP is a WireGuard profile
# now); usque is the MASQUE core (aether stays as its fallback);
# sing-box is the second core for the
# TUIC/Hysteria2/Naive/Snell/AnyTLS/ShadowTLS bundle.
#
# SCAN 2048 F-11 — REQUIRED vs OPTIONAL, explicit in the data:
# every entry carries a 4th element, 'required' or 'optional'.
# A missing REQUIRED sidecar FAILS THE BUILD (throw): xray,
# psiphon, usque, openvpn (plus its DLLs + tapctl.exe, checked
# after the copy), sing-box, wireguard (amneziawg), lantern and
# core\wintun.dll are engines the package promises; the pre-fix
# warn-and-continue shipped packages with dead engines green.
# Warn-only applies ONLY to the enumerated 'optional' set:
# aether (usque fallback), sudokubox, zapret, mieru, dnscrypt,
# dnstt, wstunnel — each degrades one named feature, never a
# headline engine.
foreach ($sc in @(
    @('xray', 'xray.exe', 'the V2Ray engine will have no core', 'required'),
    @('psiphon', 'psiphon-core.exe', 'the Psiphon engine will have no core', 'required'),
    @('aether', 'aether.exe', 'the EmberWarp/MASQUE fallback will have no core', 'optional'),
    @('usque', 'usque.exe', 'the MASQUE engine will have no core', 'required'),
    @('openvpn', 'openvpn.exe', 'the OpenVPN engine will have no core', 'required'),
    @('singbox', 'sing-box.exe', 'the TUIC/Snell/NaiveProxy/ShadowTLS profiles will have no core', 'required'),
    @('sudokubox', 'sudokubox.exe', 'Sudoku profiles will have no core', 'optional'),
    @('zapret', 'ciadpi.exe', 'the DPI Lab zap candidates and the ByeDPI hop will be unavailable', 'optional'),
    @('mieru', 'mieru.exe', 'Mieru profiles will have no core', 'optional'),
    @('dnscrypt', 'dnscrypt-proxy.exe', 'DNSCrypt DNS will be unavailable', 'optional'),
    @('dnstt', 'dnstt-client.exe', 'DNSTT legs will be unavailable', 'optional'),
    @('wstunnel', 'wstunnel.exe', 'wstunnel legs will be unavailable', 'optional'),
    # BUILD 2045 (analysis M-8): no 'olcrtc' entry — the
    # sidecar (33 MB) shipped in 2040–2044 with no shell or
    # service code driving it (no controller, no IPC method,
    # no page); it is excluded from the package. The fetch
    # script still builds it into tools\sidecars.
    @('wireguard', 'amneziawg.exe', 'the native WireGuard engine will fall back to the Xray route', 'required'),
    @('lantern', 'lanternd.exe', 'the Lantern engine will report unavailable', 'required'),
    # BUILD 2050 (B-UR): the URnetwork vendor CLI (MPL-2.0);
    # its LICENSE must land beside the exe (checked below).
    @('urnetwork', 'urnetwork.exe', 'the URnetwork SDK engine will be unavailable', 'required'),
    # 'core' is not an engine folder: it merges INTO the app's
    # core\ folder (created above), landing wintun.dll beside
    # the cores that load it by name (the TUN bridge/service;
    # staged by the fetch script).
    @('core', 'wintun.dll', 'the URnetwork engine will connect but its packet pump will have no Wintun DLL to load', 'required')
)) {
    $scDir = "$root\tools\sidecars\$($sc[0])"
    if (Test-Path "$scDir\$($sc[1])") {
        New-Item -ItemType Directory -Force "$out\$($sc[0])" | Out-Null
        Copy-Item "$scDir\*" "$out\$($sc[0])" -Recurse -Force
        Write-Host "$($sc[0]) sidecar copied from $scDir"
        if ($sc[0] -eq 'openvpn') {
            # F-11: openvpn.exe alone is not the sidecar — it
            # imports its OpenSSL DLLs, loads wintun.dll for
            # --windows-driver wintun, and the service drives
            # tapctl.exe beside it for adapter provisioning.
            # Any of those missing is a dead engine in the
            # package (the 0xC0000135 class), so all three are
            # build failures, not warnings.
            if (-not (Test-Path "$out\openvpn\tapctl.exe")) { throw 'REQUIRED sidecar incomplete: openvpn\tapctl.exe missing after the copy — the service cannot provision the OpenVPN adapter (SCAN 2048 F-11)' }
            if (-not (Test-Path "$out\openvpn\wintun.dll")) { throw 'REQUIRED sidecar incomplete: openvpn\wintun.dll missing after the copy — openvpn --windows-driver wintun cannot load its driver DLL (SCAN 2048 F-11)' }
            $ovpnDlls = @(Get-ChildItem "$out\openvpn" -Filter *.dll)
            if ($ovpnDlls.Count -lt 2) { throw "REQUIRED sidecar incomplete: openvpn folder carries $($ovpnDlls.Count) DLL(s) after the copy — openvpn.exe needs its OpenSSL DLLs beside wintun.dll or it dies at load (SCAN 2048 F-11)" }
        }
        if ($sc[0] -eq 'urnetwork') {
            # B-UR: the MPL-2.0 licence ships beside the
            # binary, as the reference package ships it; the
            # exe alone is an incomplete sidecar.
            if (-not (Test-Path "$out\urnetwork\LICENSE")) { throw 'REQUIRED sidecar incomplete: urnetwork\LICENSE missing after the copy — the MPL-2.0 licence ships beside the URnetwork core (BUILD 2050 B-UR)' }
        }
    } elseif ($sc[3] -eq 'required') {
        throw "REQUIRED sidecar missing: no $($sc[0]) in $scDir (run scripts\fetch-windows-sidecars.ps1 first): $($sc[2]) — refusing to ship a package with a dead engine (SCAN 2048 F-11)"
    } else {
        Write-Warning "No $($sc[0]) sidecar in $scDir (run scripts\fetch-windows-sidecars.ps1 first): $($sc[2])"
    }
}

# --- BUILD 2052 (W1) PERMANENT GATE: exe dependency audit (BLOCKING) ---
# Every binary in the staged package has its PE import table
# read by electron\tools\depaudit2052.cjs: each imported DLL
# must be a Windows system DLL or a file shipped beside the
# importing binary. This is the gate that would have caught
# aether.exe's missing libstdc++-6.dll (0xC0000135 on the
# owner's clean PC while the mingw-carrying CI runner masked
# it) and wstunnel.exe's missing VCRUNTIME140.dll. It runs
# against the STAGED tree — what actually ships — and blocks.
& node "$root\electron\tools\depaudit2052.cjs" $out
if ($LASTEXITCODE -ne 0) { throw 'BUILD 2052 dep-audit FAILED: a shipped binary imports a DLL that is neither a Windows system DLL nor shipped beside it (see violations above)' }
Write-Host 'BUILD 2052 dep-audit OK (every shipped binary starts on a clean machine)'

# --- R-36 harness tier-(b): real-machine legs (BUILD 2050, WS-F, BLOCKING) ---
# The packaged elevated host's machine-touching proofs, on
# this (disposable, elevated) runner only — the same
# elevated/CI discipline as the install-over smoke below:
# a CI run that is not elevated FAILS rather than skipping
# the gate silently; a local non-elevated build leaves the
# legs to CI and says so.
$elevatedTierB = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $elevatedTierB) {
    if ($env:CI) { throw 'R-36 tier-(b): CI runs must be elevated — the real-machine harness legs are the migration gate and must not skip silently' }
    Write-Host 'R-36 tier-(b): not elevated; the real-machine harness legs are left to CI.'
} else {
    & "$root\electron\tools\harness2050-tierb.ps1" -InstallRoot $out
    if ($LASTEXITCODE -ne 0) { throw 'R-36 harness tier-(b) FAILED' }
    Write-Host 'R-36 harness tier-(b) OK (Job Object, Lantern repair + h2c, TUN, wg/warp stores, GetIfEntry2)'
}

# --- Service smoke + ciprobe TUN/matrix legs: RETIRED (S-1) ---
# Every leg that lived here drove a retired verb (console /
# probe / selftest / delayprobe / install / uninstall) or the
# ciprobe harness against the retired service binary (R-35 /
# R-36). Their successors: the delayprobe regression intent is
# carried by Part 2.11's blocked-main-thread proof; the engine
# matrix by the R-36 host harness (gate placeholder above);
# and the install/upgrade leg by the install-over-2049 smoke
# below, which exercises the S2.8 sequence end-to-end.

# --- Zip + installer from a clean copy ---
$stage = "$root\dist\.stage-$version"
$app = "$stage\Ralysnd Ember"
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $app | Out-Null
Get-ChildItem $out -Force | Where-Object { $_.Name -notin 'user-data', 'portable' } | Copy-Item -Destination $app -Recurse
try {
    $zip = "$root\dist\Ralysnd-Ember-$version-Windows-x64.zip"
    Compress-Archive -Path $app -DestinationPath $zip -CompressionLevel Optimal -Force

    $setupName = "Ralysnd-Ember-$version-Windows-Setup-x64"
    & $iscc /Q "/DAppVersion=$version" "/DSourceDir=$app" "/DOutputDir=$root\dist" "/DOutputName=$setupName" "$root\app\windows\installer\firefox-vpn.iss"
    if ($LASTEXITCODE -ne 0) { throw 'the installer did not build' }
} finally { Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue }


# --- Install-over-2049 smoke (BUILD 2050, S-1 REWRITE, BLOCKING) ---
# Exercises the study S2.8 sequence as far as the CI runner
# allows: a seeded 2049 PER-USER install (HKCU uninstall entry
# + tree under %LOCALAPPDATA%\Programs with a populated
# user-data, and a registered RalysndEmberService) is upgraded
# by THIS build's SILENT per-machine Setup; the assertions then
# prove, in S2.8 order: the old service registration is gone
# (steps 3-4), user-data was migrated by copy and verifies —
# the seeded store parses and every seeded file is present in
# the new tree (step 5), the old tree + HKCU entry are gone
# (step 6), exactly one HKLM registration remains, no
# ember-service.exe ships in the new tree, and FirefoxVPNTun
# is registered (step 7). A silent UNINSTALL then proves the
# R-42 path end-to-end (the --uninstall-cleanup exit code gates
# it) with keep semantics. First-launch reading of the migrated
# store is Part 2.11's tier-(b) harness leg, not this smoke's
# claim. Any failure throws: a smoke that cannot run in CI is
# a build failure, never a warning (the F1 discipline).
$elevated2050 = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $elevated2050) {
    if ($env:CI) { throw 'SMOKE: CI runs must be elevated — the install-over-2049 smoke is the S2.8 regression gate and must not skip silently' }
    Write-Host 'SMOKE: not elevated; the install-over-2049 smoke is left to CI.'
} else {
    $smokeOld = Join-Path $env:LOCALAPPDATA 'Programs\Ralysnd Ember'
    $smokeNew = Join-Path $env:ProgramFiles 'Ralysnd Ember'
    $smokeAppId = '{6F3A2C1E-9B4D-4E7A-8C21-5D0F7B9E4A63}_is1'
    $smokeHkcu = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$smokeAppId"
    $smokeHklm = "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$smokeAppId"
    # FIX 14: every Setup / uninstaller invocation below runs
    # with Inno's own /LOG=<per-variant file> in the smoke's
    # temp log dir, and every failure throw carries that log's
    # tail. CI run 20 (46615042550) failed the RUNNING variant
    # with a bare Inno exit 7 in ~3 s and NO log — exit 7 only
    # says "the Preparing to Install stage determined Setup
    # cannot proceed" (Inno's exit-code table), which covers
    # every PrepareToInstall abort string AND the Restart
    # Manager check; without the log the failing step is
    # unknowable. The logs live under $env:TEMP (Inno's own
    # default log home), NOT in $smokeOld/$smokeNew: S2.8
    # step 6 DelTrees $smokeOld DURING Setup, and the finally
    # below removes both trees — a log inside either would be
    # deleted mid-run or before it could be read.
    $smokeLogDir = Join-Path $env:TEMP 'ember2050-smoke-logs'
    New-Item -ItemType Directory -Force $smokeLogDir | Out-Null
    $smokeSetupLog1 = Join-Path $smokeLogDir 'setup-stopped-variant.log'
    $smokeUninsLog1 = Join-Path $smokeLogDir 'uninstall-stopped-variant.log'
    $smokeSetupLog2 = Join-Path $smokeLogDir 'setup-running-variant.log'
    $smokeUninsLog2 = Join-Path $smokeLogDir 'uninstall-running-variant.log'
    function Get-SmokeInnoLogTail([string]$logPath) {
        if (Test-Path $logPath) {
            "`n--- Inno log tail ($logPath) ---`n" + ((Get-Content $logPath -Tail 60 -ErrorAction SilentlyContinue) -join "`n")
        } else { "`n--- Inno log absent at $logPath ---" }
    }
    try {
        # Seed the 2049 per-user install.
        if (Get-Service RalysndEmberService -ErrorAction SilentlyContinue) {
            Stop-Service RalysndEmberService -ErrorAction SilentlyContinue
            Remove-Service RalysndEmberService -ErrorAction SilentlyContinue
            Start-Sleep -Seconds 2
        }
        Remove-Item -Recurse -Force $smokeOld -ErrorAction SilentlyContinue
        New-Item -ItemType Directory -Force "$smokeOld\user-data" | Out-Null
        '{"seed":"ember-state-2050-smoke"}' | Set-Content "$smokeOld\user-data\ember-state.json" -Encoding utf8
        '{"seed":"ember-secrets-2050-smoke"}' | Set-Content "$smokeOld\user-data\ember-secrets.json" -Encoding utf8
        'marker' | Set-Content "$smokeOld\user-data\smoke-marker.txt" -Encoding utf8
        New-Item -Path $smokeHkcu -Force | Out-Null
        Set-ItemProperty -Path $smokeHkcu -Name InstallLocation -Value "$smokeOld\"
        Set-ItemProperty -Path $smokeHkcu -Name DisplayName -Value 'Ralysnd Ember'
        # The seeded service is registered STOPPED: step 3's
        # stop-prove accepts STOPPED-or-absent, step 4 deletes.
        New-Service -Name RalysndEmberService -BinaryPathName "`"$env:SystemRoot\System32\svchost.exe`"" `
            -DisplayName 'Ralysnd Ember Service' -StartupType Manual | Out-Null
        Write-Host 'SMOKE: seeded 2049 per-user install + RalysndEmberService registration'
        # The silent per-machine upgrade (S2.8 steps 1-7).
        # TIER-(B) FIX 6 sweep note: this Start-Process launches
        # the Inno Setup binary, NOT the packaged Electron exe —
        # it is not a Chromium process, so '--disable-gpu' does
        # not apply to it (and Inno would reject/forward unknown
        # switches unpredictably). The smoke's only packaged-exe
        # launch is the first-launch leg below, which goes
        # through the shared launcher and carries the flag.
        $smokeSetup = Start-Process "$root\dist\$setupName.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$smokeSetupLog1" -Wait -PassThru -WindowStyle Hidden
        if ($smokeSetup.ExitCode -ne 0) { throw "SMOKE: silent 2050 Setup over the seeded 2049 install FAILED (exit $($smokeSetup.ExitCode))" + (Get-SmokeInnoLogTail $smokeSetupLog1) }
        & sc.exe query RalysndEmberService 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 1060) { throw 'SMOKE: RalysndEmberService is still registered after the upgrade (S2.8 step 4)' }
        $smokeState = Get-Content "$smokeNew\user-data\ember-state.json" -Raw | ConvertFrom-Json
        if ($smokeState.seed -ne 'ember-state-2050-smoke') { throw 'SMOKE: the migrated ember-state.json is not the seeded store (S2.8 step 5)' }
        if (-not (Test-Path "$smokeNew\user-data\ember-secrets.json")) { throw 'SMOKE: ember-secrets.json did not migrate (S2.8 step 5)' }
        if (-not (Test-Path "$smokeNew\user-data\smoke-marker.txt")) { throw 'SMOKE: a seeded user-data file did not migrate (S2.8 step 5)' }
        if (Test-Path $smokeOld) { throw 'SMOKE: the old per-user tree survived the upgrade (S2.8 step 6)' }
        if (Test-Path $smokeHkcu) { throw 'SMOKE: the HKCU uninstall entry survived the upgrade (S2.8 step 6)' }
        if (-not (Test-Path $smokeHklm)) { throw 'SMOKE: no HKLM uninstall registration after the per-machine install' }
        if (Test-Path "$smokeNew\core\ember-service.exe") { throw 'SMOKE: ember-service.exe shipped in the 2050 tree' }
        if (-not (Get-Service FirefoxVPNTun -ErrorAction SilentlyContinue)) { throw 'SMOKE: FirefoxVPNTun is not registered after the install (S2.8 step 7)' }
        Write-Host 'SMOKE: install-over-2049 OK (S2.8: discovery, service stop-proved + registration deleted, user-data migrated + verified, old tree + HKCU entry gone, one HKLM registration, TUN registered)'
        # FIX ROUND 1 (B-6d): first-launch-reads-migrated-data —
        # launch the packaged host from the NEW tree over the
        # migrated store and prove it reads it (leg ownership:
        # the fix round, closing the WS-D/WS-F gap). BLOCKING.
        # TIER-(B) FIX 6: this leg launches the PACKAGED exe
        # via harness2050-host-leg.cjs launchPackagedHost,
        # which passes '--disable-gpu' (shared HOST_LAUNCH_ARGS
        # constant there) — the run-12 GPU FATAL fix. No flag
        # is added here: the launcher is the single source.
        & node "$root\electron\tools\harness2050-firstlaunch-leg.cjs" $smokeNew
        if ($LASTEXITCODE -ne 0) { throw 'SMOKE: first-launch leg FAILED — the first 2050 launch did not read the migrated store' }
        Write-Host 'SMOKE: first-launch leg OK (packaged host read the migrated store)'
        # Silent uninstall, keep semantics (R-42 exit-code gate).
        # TIER-(B) FIX 6 sweep note: unins000.exe is the Inno
        # uninstaller (not Chromium — no '--disable-gpu'); its
        # one packaged-exe child is the installer's own
        # '--uninstall-cleanup' invocation in firefox-vpn.iss,
        # which is PRODUCT code, outside this instrument-only
        # fix — flagged as a residual in 2050-fix-round-1.md.
        $smokeUnins = Start-Process (Join-Path $smokeNew 'unins000.exe') -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$smokeUninsLog1" -Wait -PassThru -WindowStyle Hidden
        if ($smokeUnins.ExitCode -ne 0) { throw "SMOKE: silent uninstall FAILED (exit $($smokeUnins.ExitCode)) — the --uninstall-cleanup gate or the TUN removal refused" + (Get-SmokeInnoLogTail $smokeUninsLog1) }
        if (Test-Path "$smokeNew\Ralysnd Ember.exe") { throw 'SMOKE: the app exe survived the uninstall' }
        if (-not (Test-Path "$smokeNew\user-data\ember-state.json")) { throw 'SMOKE: a keep uninstall removed user-data (L-6 keep semantics)' }
        Write-Host 'SMOKE: silent uninstall OK (cleanup gate passed; keep semantics held)'
        # FIX ROUND 1 (B-6c) / FIX 11: RUNNING-service variant
        # (F-2's premise). Phase 1 seeded the service STOPPED;
        # this phase seeds it RUNNING and holding a LIVE engine
        # child. The upgrade's step-3 stop-prove must trigger
        # the service's own stop path — after the upgrade the
        # registration is gone AND the child is dead. BLOCKING,
        # like every smoke assertion.
        #
        # FIX 11 — why the original seed could never establish
        # this premise (CI run 17, 46594179758: the premise
        # poll expired after ~21 s): the original seed was a
        # tiny framework-csc-compiled C# STUB service, broken
        # by construction in ways the old code itself shows.
        # (1) SeedSvc never set ServiceBase.ServiceName, so
        # the process the SCM started under the registration
        # name "RalysndEmberService" could not register itself
        # with the SCM under that name and died on start — its
        # OnStart (the only code that spawned the sleeper and
        # wrote the pid file) never ran. (2) The stub's
        # `sc.exe start` output and exit code were piped to
        # Out-Null and never checked, so that death was
        # invisible. (3) The premise poll looked ONLY for the
        # pid file OnStart would have written — no SCM state,
        # no service log was ever consulted — so the failure
        # could only surface as the 20 s poll expiring. And a
        # stub could not have proven §2.8's hardest case even
        # if it had started: step 3 must run the REAL 2049
        # service's stop path (serve_windows.go: SCM Stop ->
        # server.shutdown() -> mgr.stopAll(), server.go)
        # against a child the REAL service spawned through
        # its REAL pipe surface.
        #
        # The seed below is therefore the genuine article:
        # - the frozen 2049 service source in this tree
        #   (core/cmd/ember-service) built by the Go leg in
        #   the shape that shipped in 2049 (-tags "ur_sdk",
        #   no "ci" tag — ur_sdk.go's build note), laid out
        #   at the 2049 per-user layout <old tree>\core\;
        # - registered with the SCM as RalysndEmberService
        #   (the binary's own serviceName const, main.go) and
        #   really started — the start's exit code AND the
        #   SCM RUNNING state are both checked this time;
        # - its roots + owner record seeded in service.json
        #   exactly as its own installer writes them
        #   (install_windows.go saveRoots + saveOwnerSID:
        #   appRoots=[the old tree], ownerSid=<this user>);
        #   any pre-existing service.json is backed up and
        #   restored in the finally below;
        # - induced to spawn a REAL engine child through its
        #   own named pipe (\\.\pipe\RalysndEmberService.v1,
        #   protocol.go: v1 JSON lines) with the EXACT verb
        #   sequence the 2049 shell sends for V2Ray
        #   (electron/renderer/controllers.js ENGINE_CFG.
        #   v2ray + feedConfig): proc.start {name:"xray",
        #   exe:<old tree>\xray\xray.exe, args:["run",
        #   "-config","stdin:"], stdin:true}, then proc.write
        #   per config line, then proc.close-stdin. The child
        #   exe is this build's packaged xray.exe copied into
        #   the seeded tree — xray.exe is on the service's
        #   allowlist and sits under the recorded root, the
        #   two checks manager.go's checkExe enforces;
        # - the premise is verified BY PARENTAGE: proc.state
        #   reports the child's pid from the service's own
        #   record, and Win32_Process must show that pid's
        #   ParentProcessId == the service's SCM pid and its
        #   ExecutablePath == the seeded xray.exe. A stray
        #   xray.exe anywhere else on the runner proves
        #   nothing.
        # After the premise holds, the SAME §2.8 assertions
        # run below. Any premise failure throws with the
        # service's own log tail attached (%ProgramData%\
        # Ralysnd Ember\service.log — logfile.go's
        # initServiceLog path): a broken premise stays a loud
        # build failure, never a catch-and-continue.
        $svcLogPath = Join-Path $env:ProgramData 'Ralysnd Ember\service.log'
        function Get-SmokeSvcLogTail {
            if (Test-Path $svcLogPath) {
                "`n--- seeded service.log tail ($svcLogPath) ---`n" + ((Get-Content $svcLogPath -Tail 40 -ErrorAction SilentlyContinue) -join "`n")
            } else { "`n--- seeded service.log absent at $svcLogPath ---" }
        }
        # FIX 12: read back the ImagePath the SCM actually
        # stored for the seeded service, verbatim (bracketed,
        # so a leading space or a stray quote is visible).
        # This is the proof mechanism for the registration
        # diagnosis — see the FIX 12 note at the registration
        # below: run 18 captured no stored value, so any
        # recurrence must name it in the failure itself.
        function Get-SmokeSvcImagePath {
            $svcRegPath = 'HKLM:\SYSTEM\CurrentControlSet\Services\RalysndEmberService'
            $svcImagePath = $null
            try { $svcImagePath = (Get-ItemProperty -Path $svcRegPath -Name ImagePath -ErrorAction Stop).ImagePath } catch {}
            if ($null -ne $svcImagePath) {
                "`n--- seeded service ImagePath read-back ($svcRegPath) ---`n[$svcImagePath]"
            } else { "`n--- seeded service ImagePath read-back: ABSENT or unreadable at $svcRegPath ---" }
        }
        Remove-Item -Recurse -Force $smokeOld -ErrorAction SilentlyContinue
        New-Item -ItemType Directory -Force "$smokeOld\user-data", "$smokeOld\core", "$smokeOld\xray" | Out-Null
        '{"seed":"ember-state-2050-smoke"}' | Set-Content "$smokeOld\user-data\ember-state.json" -Encoding utf8
        New-Item -Path $smokeHkcu -Force | Out-Null
        Set-ItemProperty -Path $smokeHkcu -Name InstallLocation -Value "$smokeOld\"
        Set-ItemProperty -Path $smokeHkcu -Name DisplayName -Value 'Ralysnd Ember'
        # Build the real 2049 service from the frozen source.
        $seedSvcExe = Join-Path $smokeOld 'core\ember-service.exe'
        Push-Location "$root\core"
        try {
            $env:APP_VERSION = $version
            go build -trimpath -tags "ur_sdk" -ldflags $ldflags -o $seedSvcExe ./cmd/ember-service
            if ($LASTEXITCODE -ne 0) { throw "SMOKE: the frozen 2049 service source did not build for the RUNNING-service variant (go build exit $LASTEXITCODE)" }
        } finally { Pop-Location }
        if (-not (Test-Path $seedSvcExe)) { throw 'SMOKE: the 2049 service build produced no binary for the RUNNING-service variant' }
        Copy-Item "$out\xray\xray.exe" "$smokeOld\xray\xray.exe"
        # service.json seed (roots + owner), the installer's
        # own two writes; a pre-existing file is backed up
        # here and restored in the smoke's finally.
        $svcCfgPath = Join-Path $env:ProgramData 'Ralysnd Ember\service.json'
        $script:smokeSvcCfgBackup = $null
        if (Test-Path $svcCfgPath) { $script:smokeSvcCfgBackup = [System.IO.File]::ReadAllBytes($svcCfgPath) }
        New-Item -ItemType Directory -Force (Split-Path $svcCfgPath) | Out-Null
        $smokeOwnerSid = ([Security.Principal.WindowsIdentity]::GetCurrent()).User.Value
        @{ appRoots = @($smokeOld); ownerSid = $smokeOwnerSid } | ConvertTo-Json | Set-Content $svcCfgPath -Encoding utf8
        # Register + really start the real service; the SCM
        # state is checked below, and a registration failure
        # throws here with diagnostics attached.
        #
        # FIX 12 — registration shape. Fix 11 registered via
        # ONE native argument whose value combined the
        # binPath assignment, spaces and embedded escaped
        # quotes: the seeded root is under
        # %LOCALAPPDATA%\Programs\Ralysnd Ember, so the exe
        # path itself contains a space. PowerShell 7's
        # native-argument passing (Standard mode) must
        # re-quote an argument containing spaces and quotes
        # for the native process, and the service tool then
        # applies its own assignment parsing on top — two
        # quoting layers over one string, so the ImagePath
        # CreateService actually stored cannot be derived
        # from the source text alone. CI run 18 (46602092671)
        # is the evidence the stored value was wrong: the
        # create returned exit 0, then StartService FAILED
        # 87 (ERROR_INVALID_PARAMETER) — the SCM refused the
        # stored ImagePath at start and the seeded binary
        # never ran (its log carries no lines from it). The
        # exact stored bytes were NOT captured in run 18 and
        # cannot be proven from a non-Windows sandbox; the
        # Get-SmokeSvcImagePath read-back above is the proof
        # mechanism for any recurrence, and both failure
        # throws below carry the stored value verbatim.
        # The fix rests on the PROVEN shapes, not on a
        # guessed byte-level claim: (1) this same script's
        # STOPPED variant (above) registers via New-Service
        # -BinaryPathName with the path quoted inside the
        # value, and that registration is accepted by the
        # installer's S2.8 stop/delete path in every run;
        # (2) the real 2049 installer registers via the Go
        # svc/mgr CreateService with the exe path as a plain
        # string. Both hand the path to the SCM API as a
        # string value — no native argv, no embedded-quote
        # surface. This variant now uses shape (1), in the
        # STOPPED variant's exact form (Manual == demand).
        try {
            New-Service -Name RalysndEmberService -BinaryPathName "`"$seedSvcExe`"" `
                -DisplayName 'Ralysnd Ember Service' -StartupType Manual | Out-Null
        } catch {
            throw "SMOKE: New-Service RalysndEmberService FAILED for the RUNNING-service variant: $($_.Exception.Message)" + (Get-SmokeSvcImagePath) + (Get-SmokeSvcLogTail)
        }
        Write-Host ('SMOKE: seeded service registered' + (Get-SmokeSvcImagePath))
        $svcStartOut = & sc.exe start RalysndEmberService 2>&1
        if ($LASTEXITCODE -ne 0) { throw "SMOKE: sc.exe start RalysndEmberService FAILED (exit $LASTEXITCODE): $svcStartOut" + (Get-SmokeSvcImagePath) + (Get-SmokeSvcLogTail) }
        $svcPid = 0
        for ($i = 0; $i -lt 120 -and $svcPid -eq 0; $i++) {
            Start-Sleep -Milliseconds 500
            $svcSvc = Get-CimInstance Win32_Service -Filter "Name='RalysndEmberService'" -ErrorAction SilentlyContinue
            if ($svcSvc -and $svcSvc.State -eq 'Running' -and $svcSvc.ProcessId -gt 0) { $svcPid = [int]$svcSvc.ProcessId }
        }
        if ($svcPid -eq 0) { throw 'SMOKE: the seeded 2049 service never reached RUNNING — variant premise broken' + (Get-SmokeSvcLogTail) }
        # Drive the service's own pipe surface, the way the
        # 2049 shell does: hello, then the config-fed
        # proc.start / proc.write / proc.close-stdin flow.
        $script:seedPipe = $null
        $script:seedPipeId = 0
        function Invoke-SeedPipe([string]$method, $params) {
            $script:seedPipeId++
            $id = $script:seedPipeId
            $frame = @{ v = 1; id = $id; method = $method; params = $params } | ConvertTo-Json -Compress
            $script:seedWriter.WriteLine($frame)
            while ($true) {
                $line = $script:seedReader.ReadLine()
                if ($null -eq $line) { throw "the seeded service closed the pipe during $method" }
                $msg = $line | ConvertFrom-Json
                if ($msg.event) { continue }
                if ($msg.id -ne $id) { continue }
                if (-not $msg.ok) { throw "$method refused by the seeded service: $($msg.error)" }
                return $msg.result
            }
        }
        $helloOk = $false
        $helloErr = ''
        for ($i = 0; $i -lt 60 -and -not $helloOk; $i++) {
            try {
                $script:seedPipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', 'RalysndEmberService.v1', [System.IO.Pipes.PipeDirection]::InOut)
                $script:seedPipe.Connect(2000)
                try { $script:seedPipe.ReadTimeout = 30000 } catch {}
                $script:seedReader = New-Object System.IO.StreamReader($script:seedPipe)
                $script:seedWriter = New-Object System.IO.StreamWriter($script:seedPipe)
                $script:seedWriter.AutoFlush = $true
                $script:seedPipeId = 0
                $null = Invoke-SeedPipe 'hello' @{ appRoot = $smokeOld }
                $helloOk = $true
            } catch {
                $helloErr = $_.Exception.Message
                if ($script:seedWriter) { try { $script:seedWriter.Dispose() } catch {} ; $script:seedWriter = $null }
                if ($script:seedReader) { try { $script:seedReader.Dispose() } catch {} ; $script:seedReader = $null }
                if ($script:seedPipe) { try { $script:seedPipe.Dispose() } catch {} ; $script:seedPipe = $null }
                Start-Sleep -Seconds 1
            }
        }
        if (-not $helloOk) { throw "SMOKE: the seeded 2049 service never answered a pipe hello ($helloErr) — variant premise broken" + (Get-SmokeSvcLogTail) }
        $seedCfg = '{"log":{"loglevel":"warning"},"inbounds":[],"outbounds":[{"protocol":"freedom","tag":"direct"}]}'
        try {
            $null = Invoke-SeedPipe 'proc.start' @{ name = 'xray'; exe = "$smokeOld\xray\xray.exe"; args = @('run', '-config', 'stdin:'); stdin = $true }
            foreach ($cfgLine in ($seedCfg -split "`n")) { $null = Invoke-SeedPipe 'proc.write' @{ name = 'xray'; line = $cfgLine } }
            $null = Invoke-SeedPipe 'proc.close-stdin' @{ name = 'xray' }
        } catch { throw "SMOKE: the seeded service refused the shell's proc.start flow ($($_.Exception.Message)) — variant premise broken" + (Get-SmokeSvcLogTail) }
        $seedChildPid = 0
        for ($i = 0; $i -lt 120 -and $seedChildPid -eq 0; $i++) {
            Start-Sleep -Milliseconds 500
            try {
                $seedState = Invoke-SeedPipe 'proc.state' @{ name = 'xray' }
                if ($seedState.running -and $seedState.pid -gt 0) { $seedChildPid = [int]$seedState.pid }
            } catch {}
        }
        if ($seedChildPid -eq 0) { throw 'SMOKE: the seeded RUNNING service never spawned its live child — variant premise broken' + (Get-SmokeSvcLogTail) }
        # Premise verified BY PARENTAGE, not by image name:
        # the pid the service's own record names must be a
        # live OS process whose parent IS the service process
        # and whose image IS the seeded xray.exe.
        $seedChildProc = Get-CimInstance Win32_Process -Filter "ProcessId=$seedChildPid" -ErrorAction SilentlyContinue
        if (-not $seedChildProc) { throw "SMOKE: the seeded child pid $seedChildPid is not a live OS process — variant premise broken" + (Get-SmokeSvcLogTail) }
        if ([int]$seedChildProc.ParentProcessId -ne $svcPid) { throw "SMOKE: the seeded child pid $seedChildPid is not the service's child (parent pid $($seedChildProc.ParentProcessId), service pid $svcPid) — variant premise broken" + (Get-SmokeSvcLogTail) }
        if ($seedChildProc.ExecutablePath -ne "$smokeOld\xray\xray.exe") { throw "SMOKE: the seeded child pid $seedChildPid runs the wrong image ($($seedChildProc.ExecutablePath)) — variant premise broken" + (Get-SmokeSvcLogTail) }
        # FIX 14: dispose the WHOLE seed-pipe stack (writer,
        # reader, pipe) before Setup launches, so no seed
        # handle of this instrument survives into the upgrade.
        # The pipe stream alone was disposed here before; the
        # StreamWriter/StreamReader wrappers were not. (The
        # frozen service's shutdown never joins its pipe
        # handler goroutines — serve_windows.go Execute closes
        # the listener, then shutdown -> mgr.stopAll() — so a
        # lingering client could not have blocked the SCM stop
        # in run 20; this is instrument hygiene that makes the
        # premise airtight, not the convicted cause. The
        # convicted cause is MigrateUserData's count equality
        # in the .iss — see 2050-fix-round-1.md Fix 14.)
        try { $script:seedWriter.Dispose() } catch {}
        try { $script:seedReader.Dispose() } catch {}
        try { $script:seedPipe.Dispose() } catch {}
        $script:seedWriter = $null
        $script:seedReader = $null
        $script:seedPipe = $null
        Write-Host "SMOKE: seeded RUNNING RalysndEmberService (real 2049 binary, pid $svcPid) holding live child xray.exe pid $seedChildPid (parentage verified: parent == service pid, image == seeded xray.exe)"
        # TIER-(B) FIX 6: Inno Setup binary again — not the packaged exe, no '--disable-gpu' (see first smokeSetup note).
        $smokeSetup2 = Start-Process "$root\dist\$setupName.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$smokeSetupLog2" -Wait -PassThru -WindowStyle Hidden
        if ($smokeSetup2.ExitCode -ne 0) { throw "SMOKE: silent 2050 Setup over the RUNNING-service install FAILED (exit $($smokeSetup2.ExitCode))" + (Get-SmokeInnoLogTail $smokeSetupLog2) }
        & sc.exe query RalysndEmberService 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 1060) { throw 'SMOKE: RalysndEmberService is still registered after the RUNNING-service upgrade (S2.8 step 4)' }
        Start-Sleep -Seconds 2
        if (Get-Process -Id $seedChildPid -ErrorAction SilentlyContinue) { throw 'SMOKE: the live engine child of the old service SURVIVED the upgrade — step 3 stop-prove did not run the service stop path (F-2 premise)' }
        Write-Host 'SMOKE: RUNNING-service variant OK (service stop-proved with its live child killed by its own stop path, registration deleted)'
        # TIER-(B) FIX 6: Inno uninstaller again — no '--disable-gpu' (see first smokeUnins note).
        $smokeUnins2 = Start-Process (Join-Path $smokeNew 'unins000.exe') -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$smokeUninsLog2" -Wait -PassThru -WindowStyle Hidden
        if ($smokeUnins2.ExitCode -ne 0) { throw "SMOKE: silent uninstall after the RUNNING-service variant FAILED (exit $($smokeUnins2.ExitCode))" + (Get-SmokeInnoLogTail $smokeUninsLog2) }
    } finally {
        # Leave the runner clean, best-effort.
        # FIX 11: undo the RUNNING variant's seed state — the
        # pipe client, and the service.json the variant seeded
        # (restore the backed-up bytes, or remove the seeded
        # file when there was none before it).
        # FIX 14: the finally disposes the whole seed-pipe
        # stack too (writer/reader/pipe), same as the pre-Setup
        # disposal and the hello-retry catch.
        if ($script:seedWriter) { try { $script:seedWriter.Dispose() } catch {} ; $script:seedWriter = $null }
        if ($script:seedReader) { try { $script:seedReader.Dispose() } catch {} ; $script:seedReader = $null }
        if ($script:seedPipe) { try { $script:seedPipe.Dispose() } catch {} ; $script:seedPipe = $null }
        $svcCfgPathFinally = Join-Path $env:ProgramData 'Ralysnd Ember\service.json'
        if ($script:smokeSvcCfgBackup) {
            try { [System.IO.File]::WriteAllBytes($svcCfgPathFinally, $script:smokeSvcCfgBackup) } catch {}
            $script:smokeSvcCfgBackup = $null
        } elseif (Test-Path $svcCfgPathFinally) {
            try {
                $seededCfg = Get-Content $svcCfgPathFinally -Raw | ConvertFrom-Json
                if ($seededCfg.appRoots -and $seededCfg.appRoots[0] -eq $smokeOld) { Remove-Item $svcCfgPathFinally -Force }
            } catch {}
        }
        if (Get-Service RalysndEmberService -ErrorAction SilentlyContinue) {
            Stop-Service RalysndEmberService -ErrorAction SilentlyContinue
            Remove-Service RalysndEmberService -ErrorAction SilentlyContinue
        }
        if (Get-Service FirefoxVPNTun -ErrorAction SilentlyContinue) {
            & "$smokeNew\core\firefox-vpn-tun.exe" uninstall 2>$null | Out-Null
        }
        Remove-Item -Recurse -Force $smokeOld -ErrorAction SilentlyContinue
        Remove-Item -Recurse -Force $smokeNew -ErrorAction SilentlyContinue
        Remove-Item $smokeHkcu -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item $smokeHklm -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host "Built $out"
foreach ($f in $zip, "$root\dist\$setupName.exe") {
    Write-Host ("Built {0} ({1:N1} MB)" -f $f, ((Get-Item $f).Length / 1MB))
}

# FIX 15 (BUILD 2050): terminate with an unambiguous success
# code. CI run 21 (46623009831) was GREEN IN SUBSTANCE —
# every gate passed and the Built lines above printed — yet
# the Build step exited 1 with no error text and no throw:
# this script had no terminal exit statement, so the
# trailing $LASTEXITCODE became the step's result (the
# GitHub Actions pwsh handler propagates it). The success
# path leaves that variable NON-ZERO BY DESIGN: the smoke's
# sc.exe query absence assertions EXPECT 1060 (registration
# gone — the last native call in the smoke's try body), and
# the smoke finally's best-effort firefox-vpn-tun.exe
# uninstall is deliberately unchecked. The statements after
# the smoke are cmdlets only (Write-Host / Get-Item), which
# never reset the variable. Every failure path in this
# script THROWS (there is no Write-Error or return-style
# soft failure on the build path), so reaching this line is
# success by construction and saying so cannot mask a real
# failure. The explicit exit statement is safe in the one
# place this script is invoked from: the workflow's Build
# step (.github/workflows/windows.yml, shell pwsh) runs
# ./scripts/build-windows.ps1 as the step's sole statement,
# so terminating the pwsh host here ends only that step,
# with the success code it has earned. The by-design 1060
# assertions above are untouched — they are assertions, not
# errors. Shape pinned by installer2050 §I (FIX15).
exit 0
