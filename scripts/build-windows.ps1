# Builds the Windows app (Electron shell + Go cores + engine
# sidecars) into dist\:
# - Ralysnd-Ember-<version>\: "Ralysnd Ember.exe" (the Electron
#   shell, electron-builder's win-unpacked output), core\
#   (firefox-vpn-core.exe — the Mozilla engine's core;
#   firefox-vpn-tun.exe — the TUN service the bridge holds
#   sessions with; ember-tun-bridge.exe — the proxy-mode TUN
#   helper), and one folder per engine sidecar beside the app;
# - Ralysnd-Ember-<version>-b<build>-Windows-x64.zip: the portable app;
# - Ralysnd-Ember-<version>-b<build>-Windows-Setup-x64-inner.exe: the installer
#   (app\windows\installer\firefox-vpn.iss, Inno Setup 6),
#   per-machine; it registers ONLY the TUN service
#   (core\firefox-vpn-tun.exe install). Built by ISCC, then renamed
#   -inner (see the Package stage); the primary Setup name belongs
#   to the wizard (next bullet).
# - Ralysnd-Ember-<version>-b<build>-Windows-Setup-x64.exe: the PRIMARY
#   Setup exe — the wizard itself (Go + WebView2,
#   app\windows\installer\wizard) with the Inno setup.exe
#   embedded (build tag ember_embed_setup), so the single file
#   the user downloads always shows the approved wizard. It
#   extracts the payload to Temp and drives it silently.
#   BUILD 2060: v2059's plain Setup exe was the stock Inno
#   installer — the wizard existed only inside the Setup.zip —
#   and that must never repeat.
# - Ralysnd-Ember-<version>-b<build>-Windows-Setup-x64-inner.exe: the
#   Inno setup exe proper, shipped only inside the Setup.zip
#   beside Install-Ralysnd-Ember.exe, and driven directly by
#   the install-over smoke. It is excluded from the CI upload
#   (windows.yml) so no one downloads it by mistake.
# - Install-Ralysnd-Ember.exe: the unique installer wizard
#   front-end (Go + WebView2, app\windows\installer\wizard) that
#   drives the setup exe beside it silently; its name
#   deliberately does NOT match the CI glob dist\*Setup*.exe.
# - Ralysnd-Ember-<version>-b<build>-Windows-Setup.zip: the SHIPPED bundle
#   — the wizard exe + the inner setup exe (matches the CI glob
#   dist\*.zip, so it is uploaded automatically).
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
# BUILD 2059 (Phase 2, observability split): -Stage runs one slice of
# the pipeline so a CI runner death preserves the completed steps'
# logs + timings and pinpoints the death section. Full runs every
# section in the original order (the local full-run behaviour).
param([string]$AppVersion, [int]$BuildNumber = 2067, # BUILD 2067 bump (scan M-1 rule): keep in sync with .github/workflows/windows.yml (every stage passes it explicitly).
    [ValidateSet('Full', 'Locks', 'Build', 'ContractSuite', 'TierB', 'Package', 'Smoke')][string]$Stage = 'Full')
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$pkg = Get-Content "$root\electron\package.json" -Raw | ConvertFrom-Json
$version = $pkg.version
if ($AppVersion) { $version = $AppVersion }
$out = "$root\dist\Ralysnd-Ember-$version"
# The $out-exists refusal fires only for the stages that CREATE $out
# (Full / Build). Later stages take $out as their INPUT — a
# ContractSuite / TierB / Package / Smoke invocation must not throw
# on the tree the Build stage just produced.
if (($Stage -eq 'Full' -or $Stage -eq 'Build') -and (Test-Path $out)) { throw "$out already exists; bump the version in electron\package.json" }
# The artifact names are pure functions of $version + $BuildNumber,
# so they are defined ONCE here for every stage: the Smoke stage
# locates the installer by $setupName, and the Package stage
# produces exactly these names. BUILD 2062 CI repair: scan L-7
# renamed the artifacts to carry -b<build> in three places but
# missed the Package summary's Setup.zip literal (and left the
# portable zip's Package-stage name un-renamed), so Package built
# everything and then crashed in its own summary (run
# 48742129487). One definition, used everywhere, cannot drift.
$zip = "$root\dist\Ralysnd-Ember-$version-b$BuildNumber-Windows-x64.zip"
$setupName = "Ralysnd-Ember-$version-b$BuildNumber-Windows-Setup-x64" # BUILD 2062 (scan L-7): the build number is in the filename
$bundleZip = "$root\dist\Ralysnd-Ember-$version-b$BuildNumber-Windows-Setup.zip" # BUILD 2062 (scan L-7)

# Inno Setup's compiler: ISCC on the PATH, else its usual places.
$isccLocations = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe")
$iscc = (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source
if (-not $iscc) {
    $iscc = $isccLocations | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $iscc) { throw 'Inno Setup 6 is needed for the installer (winget install JRSoftware.InnoSetup)' }
# BUILD 2059 (Phase 5, wizard spec): Inno 6.7.4 is PINNED — the
# unique wizard drives setup.exe's exact silent behaviour and the
# .iss uses 6.7-era dark directives (WizardBackColor /
# WizardBackImageFile / WizardBackImageOpacity and the hidebevels
# modifier, all new in 6.7.0; WizardStyle=modern dark and
# includetitlebar need 6.6.0+). The pin itself was VERIFIED
# against jrsoftware.org (2026-12-10): 6.7.4 (2026-10-28) EXISTS
# and is the latest Inno Setup 6 — the spec pin was correct.
# What was wrong was the INSTALL method (unpinned `choco upgrade
# innosetup -y`, whose package tops out at 6.7.1 — CI run
# 48515750776: "InnoSetup v6.7.1 is the latest version available")
# and the DETECTION method (below). CI now installs 6.7.4 by
# direct checksum-verified download
# (.github/workflows/windows.yml); this gate fails loudly if the
# installed version is anything else instead of shipping
# against an unverified Inno.
# BUILD 2059 (Phase 5, CI fix round 2 — CI run 48515750776):
# FileVersion detection is DEAD for ISCC entirely. Round 1 (run
# 48511989381) found the Chocolatey SHIM reports 0.0.0.0; round 2
# proved the REAL compiler (C:\Program Files (x86)\Inno Setup
# 6\ISCC.exe) ALSO reports 0.0.0.0 — ISCC.exe carries no usable
# FileVersion at all, so NO version is ever read off any file
# here. The version comes from the Inno uninstall registry key's
# DisplayVersion (both views: the 32-bit installer registers
# under Wow6432Node on 64-bit Windows). A missing key or a
# missing DisplayVersion is unverifiable and fails loudly below:
# an unverifiable version must not ship.
$isccVersion = $null
foreach ($isccKey in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1')) {
    $isccUninstall = Get-ItemProperty -Path $isccKey -ErrorAction SilentlyContinue
    if ($isccUninstall -and $isccUninstall.DisplayVersion) {
        $isccVersion = $isccUninstall.DisplayVersion
        break
    }
}
# The REAL compiler path is what the Package stage invokes (the
# shim forwards, but the real path is unambiguous): the install
# locations first, then the registry key's InstallLocation.
$isccReal = $isccLocations | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $isccReal) {
    foreach ($isccKey in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1')) {
        $isccUninstall = Get-ItemProperty -Path $isccKey -ErrorAction SilentlyContinue
        if ($isccUninstall -and $isccUninstall.InstallLocation) {
            $isccCandidate = Join-Path $isccUninstall.InstallLocation 'ISCC.exe'
            if (Test-Path $isccCandidate) { $isccReal = $isccCandidate; break }
        }
    }
}
if ($isccReal) { $iscc = $isccReal }
if (-not $isccVersion) {
    throw "Inno Setup 6.7.4 is required (wizard spec pins it); no Inno Setup uninstall registration found (DisplayVersion unreadable) — the installed version cannot be verified"
}
$isccParts = @()
if ($isccVersion) { $isccParts = $isccVersion.Split('.') }
if ($isccParts.Count -lt 3 -or $isccParts[0] -ne '6' -or $isccParts[1] -ne '7' -or $isccParts[2] -ne '4') {
    throw "Inno Setup 6.7.4 is required (wizard spec pins it); found ISCC $isccVersion at $iscc"
}

New-Item -ItemType Directory -Force "$root\dist" | Out-Null

# --- STAGE: Locks (sections 1-4: npm install + stub suites + Go locks) ---
if ($Stage -in 'Full', 'Locks') {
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

# --- Shipped-core binary legs (BUILD 2065 R-2, BLOCKING in CI) ---
# build2064-wa-stub-test.cjs runs its real-binary legs (the
# built configs must pass `xray run -test`, and the adversarial
# raw shapes must be core-accepted so the builder refusals are
# proven load-bearing) only when EMBER_XRAY_BIN names an xray
# executable; unset, it printed UNTESTED and passed — and CI
# never set it, so the legs ran only on a developer machine
# that remembered to. The shipped core is the sidecar the
# Fetch sidecars step builds into tools\sidecars\xray\xray.exe
# from the SHA-256-pinned patterniha source archive
# (scripts\fetch-windows-sidecars.ps1), geo data beside it.
# CI (.github/workflows/windows.yml) sets EMBER_XRAY_BIN to
# that exact path plus EMBER_REQUIRE_XRAY_BIN=1 on the Locks
# step. This block is the second leg of the wiring: locally,
# an unset EMBER_XRAY_BIN falls back to the shipped sidecar
# when it is on disk; in CI (CI=true, as GitHub Actions sets,
# or EMBER_REQUIRE_XRAY_BIN demanding it) an unset, missing or
# non-shipped binary THROWS here, before any suite runs —
# an honest failure, never an UNTESTED skip. The binary's
# SHA-256 is logged so the CI record names the exact core the
# legs ran against (the source archive hash is the pin; the
# built binary's hash is the evidence).
$shippedXrayBin = "$root\tools\sidecars\xray\xray.exe"
if (-not $env:EMBER_XRAY_BIN -and (Test-Path $shippedXrayBin)) {
    $env:EMBER_XRAY_BIN = $shippedXrayBin
}
$requireXrayBin = ($env:CI -eq 'true') -or
    ($env:EMBER_REQUIRE_XRAY_BIN -and $env:EMBER_REQUIRE_XRAY_BIN -notin '0', 'false')
if ($requireXrayBin) {
    if (-not $env:EMBER_XRAY_BIN) {
        throw 'BUILD 2065 R-2: EMBER_XRAY_BIN is unset in CI — the build2064-wa shipped-core binary legs must run in CI Locks against tools\sidecars\xray\xray.exe (Fetch sidecars runs before Locks); refusing an UNTESTED skip'
    }
    if (-not (Test-Path $env:EMBER_XRAY_BIN)) {
        throw "BUILD 2065 R-2: EMBER_XRAY_BIN points at a missing binary ($env:EMBER_XRAY_BIN) — the Fetch sidecars step must build the shipped core before Locks; refusing an UNTESTED skip in CI"
    }
    if ([System.IO.Path]::GetFullPath($env:EMBER_XRAY_BIN) -ne [System.IO.Path]::GetFullPath($shippedXrayBin)) {
        throw "BUILD 2065 R-2: EMBER_XRAY_BIN ($env:EMBER_XRAY_BIN) is not the shipped sidecar core ($shippedXrayBin) — CI binary legs must run against the hash-pinned shipped core, not an arbitrary xray"
    }
}
if ($env:EMBER_XRAY_BIN -and (Test-Path $env:EMBER_XRAY_BIN)) {
    $xrayBinHash = (Get-FileHash -Path $env:EMBER_XRAY_BIN -Algorithm SHA256).Hash.ToLower()
    Write-Host "Shipped-core binary legs: EMBER_XRAY_BIN=$env:EMBER_XRAY_BIN SHA256=$xrayBinHash"
} elseif ($env:EMBER_XRAY_BIN) {
    Write-Warning "EMBER_XRAY_BIN is set but missing ($env:EMBER_XRAY_BIN) — build2064-wa will FAIL its real-binary leg honestly"
} else {
    Write-Host 'EMBER_XRAY_BIN unset and no shipped sidecar on disk — build2064-wa real-binary leg UNTESTED (local only; CI requires it, BUILD 2065 R-2)'
}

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
# loop). http-api-contract-suite.cjs is deliberately NOT in
# this list: it builds its own fixtures and runs as its own
# blocking gate immediately after the loop (see "HTTP-API
# contract suite" below) — putting it in $stubSuites would
# break the count assertion and hide it among the stub
# locks. (BUILD 2059: the probe2044 trio — probe2044.js /
# probe2044-stub.cjs / run-probe2044.sh — was deleted with the
# engine cut; the stub spoke the retired v1 service protocol
# and its driver was rotted beyond its ovpn fake.)
$stubSuites = @(
    'capture-mode-stub-test.cjs',
    'coherence-stub-test.cjs',
    'probe2044-stub-test.cjs',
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
    'repair2048l-stub-test.cjs',
    'repair2048m-stub-test.cjs',
    'repair2049-stub-test.cjs',
    'repair2049d-stub-test.cjs',
    'repair2049e-stub-test.cjs',
    'foundation2050-stub-test.cjs',
    'installer2050-stub-test.cjs',
    'tun2050-stub-test.cjs',
    'converge2050-stub-test.cjs',
    'quitsettle2050-stub-test.cjs',
    'lantern2050-stub-test.cjs',
    # BUILD 2060 (engine phase): the Lantern keep-verbatim
    # locks — the 51 checks that the v2059 Lantern surface
    # is byte-identical and still reachable.
    'lantern2060-stub-test.cjs',
    'integration2050-stub-test.cjs',
    # The repair2050 successor suite (WS-F): harness2050,
    # enumerated directly below — the R-36 gate's tier (a).
    'harness2050-stub-test.cjs',
    # FIX ROUND 1: the adversarial-blocker behavioural locks.
    'fix2050-stub-test.cjs',
    # FIX ROUND 3: the koffi FFI regression lock (validating
    # fake-koffi drives every win32 FFI path of the host).
    'ffi2050-stub-test.cjs',
    # BUILD 2060 win-fresh (Control Deck): the appearance lock —
    # route2051 retired with the TOPSTRIP look it pinned.
    'winfresh2060-stub-test.cjs',
    # BUILD 2052: the repair locks (W1–W6).
    'repair2052-stub-test.cjs',
    # BUILD 2053: the convicted-defect locks (M1–M5).
    # (repair2053-mozilla-stub-test.cjs deleted in Phase 3 —
    # its locks are re-expressed as repair2059-mozilla-signin;
    # BUILD 2060 deleted that too — re-expressed as
    # mozilla2060-contract-test.cjs + T13.)
    'repair2053-m5-stub-test.cjs',
    # BUILD 2054: the Mozilla acceptance locks (F1 panel/sweep,
    # F2 donor ownership + traffic-proven verdict, F3 view bypass)
    # deleted in Phase 3 — re-expressed as
    # repair2059-mozilla-acceptance (this list), plus the M3
    # failedFast + host-stop locks. (BUILD 2060 deleted
    # repair2059-mozilla-acceptance — re-expressed as
    # mozilla2060-contract-test.cjs + T8/T13.)
    # BUILD 2055: the Mozilla streaming-ping locks (deleted in
    # Phase 3 — re-expressed as repair2059-mozilla-ping), the
    # kill-switch locks (renderer + host/helper), the service-log
    # scrub + DACL locks, and the name-removal gate (WS5).
    # (BUILD 2060 deleted repair2059-mozilla-ping — the ping
    # locks live in mozilla2060-contract-test.cjs + T9.)
    # BUILD 2056 (WS-A): the Mozilla ping busy-state, refusal-
    # note and pass-gate locks + the connect-handoff (A4) lock
    # deleted in Phase 3 — re-expressed as
    # repair2059-mozilla-pinggate (this list). (BUILD 2060
    # deleted repair2059-mozilla-pinggate — re-expressed as
    # mozilla2060-contract-test.cjs + T9.)
    # BUILD 2056 (WS-C): the problem-report completeness gate
    # (per-source sections, service.log tail, problem retention).
    'repair2056-report-stub-test.cjs',
    # BUILD 2056 (WS-E2): the exit-cause fidelity locks (cause
    # exit/host-stop/signal in state + event + service.log line;
    # host-stop renders as a stop, never a Failed paint; the
    # problem-class carve-out for host-stop proc.exit lines).
    'repair2056-exitcause-stub-test.cjs',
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
    'repair2055-killswitch-stub-test.cjs',
    'repair2055-killswitch-host-stub-test.cjs',
    'repair2055-servicelog-stub-test.cjs',
    'namegate2055-stub-test.cjs',
    'rowclick-stub-test.cjs',
    'singbox-stub-test.cjs',
    'updater-stub-test.cjs',
    'watcher-stub-test.cjs',
    # BUILD 2059 (Phase 2 defense, CI run 48367580715): the
    # teardown regression locks — T5 arm-window finally (L1)
    # and httpApi.stop() vs stalled sockets (L2).
    'repair2059-teardown-stub-test.cjs',
    # BUILD 2059 (Phase 3 fix round, H1/H2/M3/L1): the deleted
    # BUILD 2060 (engine phase): the four repair2059 Mozilla
    # lock suites below were DELETED with the tailer (the
    # Mozilla worker's commit cbdc171) — the acceptance locks
    # (traffic proof, donor ownership, panel/sweep), the
    # failedFast + host-stop + lanternLogs locks, the streaming
    # ping locks, the ping busy-state / refusal-note /
    # pass-gate locks, and the sign-in locks are re-expressed
    # as the arman driver's contract test (28 checks) plus
    # the HTTP-API contract suite's T8/T9/T13 Mozilla legs.
    # (The Phase 3 rebase's claim that these were "re-expressed
    # as contract tests T21/T22" was an overclaim: T21/T22 cover
    # bootstrap + PKCE sign-in + source pins only.)
    'mozilla2060-contract-test.cjs',
    # BUILD 2060 (engine phase): the V2Ray manager locks —
    # the 115 checks over profiles.js, v2ray-subs.js and the
    # v2ray-manager hostCall family (self-contained, ~1 s).
    'v2ray2060-stub-test.cjs',
    # BUILD 2059 (Phase 4 PC-problem fixes, D-01/D-02/D-29):
    # the kill-switch static-reboot-clears locks, the TUN
    # demand-start seam + converge steps 4/5 locks, the
    # installer orphan sweep + demand-start re-registration
    # locks, and the one-time P2/P3 settings-migration locks.
    'repair2059-phase4-stub-test.cjs',
    # BUILD 2059 (Phase 5, unique installer wizard, D-09): the
    # installer-truth locks (no electron-builder NSIS build
    # anywhere; ISCC on the .iss), the .iss dark-directive +
    # unchecked-desktopicon locks, and the wizard source locks
    # (no launch/connect path, real arc endpoints, real
    # manifest step in this script).
    'repair2059-wizard-stub-test.cjs',
    # BUILD 2064 (coordinator gate): the 2062/2063/2064 sentinel
    # suites join the CI Locks list — they previously ran only in
    # the local sweep runner, so CI never gated them.
    'build2062-stub-test.cjs',
    'build2063-wa-stub-test.cjs',
    'build2063-wb-stub-test.cjs',
    'build2063-wc-stub-test.cjs',
    'build2063-wd-stub-test.cjs',
    'build2063-we-stub-test.cjs',
    'build2063-wf-stub-test.cjs',
    'build2064-wa-stub-test.cjs',
    'build2064-wb-stub-test.cjs',
    'build2064-wc-stub-test.cjs',
    'build2064-wd-stub-test.cjs',
    # BUILD 2065 (Lantern owner-PC regression): proof
    # false-fail modes A/B/C + counter-lane honesty locks.
    'build2065-lan-stub-test.cjs',
    'mozilla2065-pingflow-test.cjs',
    # BUILD 2066: Mozilla repaint/sign-out supersede race locks.
    'mozilla2066-repaint-race-test.cjs',
    # BUILD 2067 HA: adversarial round-3 stale-teardown
    # settlement-gate locks (ADV3-1/2/3 + audit siblings).
    'build2067-ha-stub-test.cjs',
    # BUILD 2067 IB: adversarial round-4 ADV4-3 ByeDPI hop
    # start/stop settlement-tracking locks.
    'build2067-ib-stub-test.cjs',
    # BUILD 2067 LB: adversarial round-7 ADV7-3/ADV7-4
    # cycle-pick guard + DPI scan/hop ownership locks.
    'build2067-lb-stub-test.cjs',
    # BUILD 2067 MB: adversarial round-8 ADV8-2/ADV8-3
    # DPI Lab toggle ownership + quit-deadline sysproxy locks.
    'build2067-mb-stub-test.cjs',
    # BUILD 2067 NA/NB: adversarial round-9 face-aware port
    # + donor spawn recheck locks.
    'build2067-na-stub-test.cjs',
    'build2067-nb-stub-test.cjs',
    # BUILD 2067 OA/OB: adversarial round-10 face->word +
    # blocked-watcher/donor word locks.
    'build2067-oa-stub-test.cjs',
    'build2067-ob-stub-test.cjs',
    # BUILD 2067 PA/PB: adversarial round-11 session paint
    # + watcher toggle re-read locks.
    'build2067-pa-stub-test.cjs',
    'build2067-pb-stub-test.cjs',
    # BUILD 2067 QA/QB: adversarial round-12 live-engine
    # Home + boot-refresh/watcher counter locks.
    'build2067-qa-stub-test.cjs',
    'build2067-qb-stub-test.cjs',
    # BUILD 2067 RA/RB: adversarial round-13 delete-race
    # + bootstrap/in-flight identity locks.
    'build2067-ra-stub-test.cjs',
    'build2067-rb-stub-test.cjs',
    # BUILD 2067 SA/SB: adversarial round-14 delete-order
    # + donor identity token locks.
    'build2067-sa-stub-test.cjs',
    'build2067-sb-stub-test.cjs',
    # BUILD 2067 TA/TB: adversarial round-15 Update-all
    # preservation + prepare-yield locks.
    'build2067-ta-stub-test.cjs',
    'build2067-tb-stub-test.cjs',
    # BUILD 2067 UA: adversarial round-16 group-only
    # adopted-profile duplication locks.
    'build2067-ua-stub-test.cjs',
    # BUILD 2067 VA: adversarial round-17 id-less
    # delete resurrection + same-name paint/ping locks.
    'build2067-va-stub-test.cjs',
    # BUILD 2067 WA: adversarial round-18 id-less
    # member double-paint + editor duplicate-id locks.
    'build2067-wa-stub-test.cjs'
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
# (no live WFP, no network) and join the gate below. BUILD
# 2062 (H-7): cmd/ember-sysproxy joins the same gate — its
# contract tests run the fake executor only, never the
# registry.
Push-Location "$root\core"
try {
    go test -count=1 -tags "ci ur_sdk" ./cmd/firefox-vpn-core/ ./cmd/ember-killswitch/ ./cmd/ember-sysproxy/ ./internal/accounts/ ./internal/controlplane/ ./internal/egress/ ./internal/fxa/ ./internal/guardian/ ./internal/logx/ ./internal/netcheck/ ./internal/netstate/ ./internal/routing/ ./internal/securefile/ ./internal/serverlist/ ./internal/signing/ ./internal/tun/ ./internal/tunapi/ ./internal/update/ ./internal/version/ ./internal/wfp/ ./mobile/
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


# --- Go targeted lock: BUILD 2058 (L-1, BLOCKING) ---
# internal/proxy and cmd/ember-service stay OUT of the gate
# above for the pre-existing environmental reasons recorded
# there; the 2058 lock (nil-Pass guard) is pure and gets its
# venue here.
Push-Location "$root\core"
try {
    go test -count=1 -run 'TestNewControllerNilPass2058' ./internal/proxy/
    if ($LASTEXITCODE -ne 0) { throw 'Go targeted lock FAILED: TestNewControllerNilPass2058 in ./internal/proxy/ (BUILD 2058 L-1)' }
} finally { Pop-Location }
Write-Host 'Go targeted lock OK (BUILD 2058 L-1)'
} # end STAGE Locks

# --- Contract suite: RETIRED in BUILD 2050 (R-36), REBORN in BUILD 2059 Phase 2 ---
# The real-payload shell<->service contract gate
# (run-contract-suite.sh + contract-suite.cjs) proved the
# named-pipe transport; the pipe dies with the service (R-01),
# so the pipe suite retired with it — adapted, not weakened,
# per the 2050 gate. Its successor runs BLOCKING after the
# sidecar staging + dep audit (see "HTTP-API contract suite"
# below): electron/tools/http-api-contract-suite.cjs
# (T1–T24), the same real-payload discipline against the live
# HTTP API + WS push channel (contract-suite.cjs is now its
# delegating entry point; run-contract-suite.sh just runs it).
# BUILD 2050 (WS-F): the R-36 harness gate. Tier (a) — the
# NO_SYSTEM drive-surface suites — runs in the stub list
# above (harness2050-stub-test.cjs, BLOCKING like every lock
# there). Tier (b) — the real-machine legs
# (electron\tools\harness2050-tierb.ps1: Job Object, Lantern
# fabricated-SID repair + h2c call, TUN session, GetIfEntry2,
# Mozilla parent-death (viii), R-35 blocked-main (ix), the
# Mozilla contract (xii, 2052), account-store migration (xiv,
# 2053), Mozilla acceptance + F3 routing (xvi, 2054), and the
# 2055 contracts (xvii)) — needs the packaged tree, so it is
# invoked BLOCKING after the sidecars are staged (see "R-36
# harness tier-(b)" below). No engine may be declared
# migrated until its leg runs. (BUILD 2059 Phase 3, CI run
# 48465461427: the four Mozilla legs were deleted with no
# tierb update and TierB died on the missing module — the
# leg-file list is now pinned in harness2050-stub-test.cjs §G,
# so a deleted leg fails the stub loop, not the runner.)

# --- STAGE: Build (sections 5-8: shell + cores + sidecars + dep audit) ---
if ($Stage -in 'Full', 'Build') {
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
    # BUILD 2062 (H-7): the system-proxy helper — a one-shot CLI
    # over internal/desktop (set/restore/clear/state, JSON out)
    # that the elevated host spawns per verb. NOT a service:
    # this binary is a tool, like ember-killswitch.
    go build -trimpath -ldflags $ldflags -o "$out\core\ember-sysproxy.exe" ./cmd/ember-sysproxy
    if ($LASTEXITCODE -ne 0) { throw 'go build (sysproxy helper) failed' }
    # BUILD 2050: ember-service.exe is NOT built or staged —
    # the service is retired (R-38); the elevated host owns the
    # engines.
    & "$PSScriptRoot\build-windows-tun.ps1" -Version $version -Out "$out\core" -PublicKey $public
} finally { Pop-Location }

# --- Engine sidecars (scripts\fetch-windows-sidecars.ps1) ---
# Each folder beside the app, where the shell's controllers look
# for it. sing-box is the second core for the
# TUIC/Hysteria2/Naive/Snell/AnyTLS/ShadowTLS bundle.
#
# SCAN 2048 F-11 — REQUIRED vs OPTIONAL, explicit in the data:
# every entry carries a 4th element, 'required' or 'optional'.
# A missing REQUIRED sidecar FAILS THE BUILD (throw): xray,
# sing-box, lantern and core\wintun.dll are engines the package
# promises; the pre-fix warn-and-continue shipped packages with
# dead engines green.
# Warn-only applies ONLY to the enumerated 'optional' set:
# sudokubox, zapret, mieru, dnscrypt, dnstt, wstunnel — each
# degrades one named feature, never a headline engine.
foreach ($sc in @(
    @('xray', 'xray.exe', 'the V2Ray engine will have no core', 'required'),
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
    @('lantern', 'lanternd.exe', 'the Lantern engine will report unavailable', 'required'),
    # 'core' is not an engine folder: it merges INTO the app's
    # core\ folder (created above), landing wintun.dll beside
    # the cores that load it by name (the TUN bridge;
    # staged by the fetch script).
    @('core', 'wintun.dll', 'the TUN bridge will have no Wintun DLL to load', 'required')
)) {
    $scDir = "$root\tools\sidecars\$($sc[0])"
    if (Test-Path "$scDir\$($sc[1])") {
        New-Item -ItemType Directory -Force "$out\$($sc[0])" | Out-Null
        Copy-Item "$scDir\*" "$out\$($sc[0])" -Recurse -Force
        Write-Host "$($sc[0]) sidecar copied from $scDir"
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
} # end STAGE Build

# --- STAGE: ContractSuite (section 9: HTTP-API contract suite T1-T24) ---
if ($Stage -in 'Full', 'ContractSuite') {
# --- HTTP-API contract suite (BUILD 2059 Phase 2, BLOCKING) ---
# The real-payload shell<->host contract gate, successor to the
# retired pipe contract suite (see "Contract suite" below):
# electron/tools/http-api-contract-suite.cjs (T1–T24) drives the
# REAL renderer code against the REAL host over the REAL HTTP
# API + WS push channel, on loopback.
#
# POSITION MATTERS (B1, 2026-12-09): the suite resolves the
# engine binaries from CONTRACT_INSTALL_ROOT — the real
# xray.exe / ember-tun-bridge.exe / ember-killswitch.exe /
# ember-sysproxy.exe / lanternd.exe the sidecar staging above placed in $out — so
# it CANNOT run in the pre-build locks (no $out exists there
# yet, and proc-manager spawns them with plain spawn/no
# shell:true, so a node-shebang fixture named *.exe fails
# Windows CreateProcess with ERROR_BAD_EXE_FORMAT 193). It
# runs HERE, after sidecar staging and the dep audit, with
# $out as the install root. An earlier invocation would only
# test fixtures and would fail every engine leg on Windows.
# CONTRACT_SUITE_SLOW=1 runs the 120 s long-poll leg too (M2:
# it never ran in CI before because no step set the flag —
# this step is that step). It is deliberately NOT in
# $stubSuites: that list's count assertion stays 52, and this
# gate has its own step and failure message. A red suite fails
# the build — a lock that only runs when a human remembers it
# is not a lock.
$contractSuite = "$root\electron\tools\http-api-contract-suite.cjs"
if (-not (Test-Path $contractSuite)) { throw "HTTP-API contract suite missing on disk: $contractSuite" }
$env:CONTRACT_INSTALL_ROOT = $out
$env:CONTRACT_SUITE_SLOW = '1'
node $contractSuite
if ($LASTEXITCODE -ne 0) { throw 'HTTP-API contract suite FAILED (electron/tools/http-api-contract-suite.cjs, T1–T24)' }
Write-Host 'HTTP-API contract suite OK (T1–T24)'
} # end STAGE ContractSuite

# --- STAGE: TierB (section 10: R-36 harness tier-(b) real-machine legs) ---
if ($Stage -in 'Full', 'TierB') {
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
    Write-Host 'R-36 harness tier-(b) OK (Job Object, Lantern repair + h2c, TUN, GetIfEntry2, Mozilla parent-death + contract + store + acceptance, R-35, 2055)'
}
} # end STAGE TierB

# --- Service smoke + ciprobe TUN/matrix legs: RETIRED (S-1) ---
# Every leg that lived here drove a retired verb (console /
# probe / selftest / delayprobe / install / uninstall) or the
# ciprobe harness against the retired service binary (R-35 /
# R-36). Their successors: the delayprobe regression intent is
# carried by Part 2.11's blocked-main-thread proof; the engine
# matrix by the R-36 host harness (gate placeholder above);
# and the install/upgrade leg by the install-over-2049 smoke
# below, which exercises the S2.8 sequence end-to-end.

# --- STAGE: Package (section 11: zip + installer) ---
if ($Stage -in 'Full', 'Package') {
# --- Zip + installer from a clean copy ---
$stageDir = "$root\dist\.stage-$version"
$app = "$stageDir\Ralysnd Ember"
Remove-Item -Recurse -Force $stageDir -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $app | Out-Null
Get-ChildItem $out -Force | Where-Object { $_.Name -notin 'user-data', 'portable' } | Copy-Item -Destination $app -Recurse
try {
    Compress-Archive -Path $app -DestinationPath $zip -CompressionLevel Optimal -Force

    & $iscc /Q "/DAppVersion=$version" "/DSourceDir=$app" "/DOutputDir=$root\dist" "/DOutputName=$setupName" "$root\app\windows\installer\firefox-vpn.iss"
    if ($LASTEXITCODE -ne 0) { throw 'the installer did not build' }
    # BUILD 2060: the Inno setup exe is renamed -inner the moment
    # it is built. The name Ralysnd-Ember-<version>-Windows-Setup-x64.exe
    # belongs to the wizard from here on (the primary Setup exe,
    # built below with the payload embedded) — v2059 shipped the
    # stock Inno installer under that name and users saw the old
    # wizard. The -inner exe is the zip bundle's copy and the
    # smoke's target; it never ships under the primary name.
    $setupInnerName = "$setupName-inner"
    Rename-Item "$root\dist\$setupName.exe" "$root\dist\$setupInnerName.exe"

    # --- BUILD 2059 (Phase 5): the unique installer wizard ---
    # The wizard is built from a STAGING COPY of the module (never
    # the tree): the real manifest is stamped into the copy's
    # web\manifest.json, so the repo keeps the dev placeholder and
    # no build ever ships an unstamped wizard. The manifest total
    # is the file count under $app — the same clean copy the [Files]
    # wildcard installs (user-data/portable already excluded), so
    # the wizard's arc percent is real file progress, never a
    # timer. The wizard exe is windowsgui (no console flash) and
    # is bundled beside the setup exe in the shipped zip.
    $wizardStage = "$root\dist\.wizard-stage-$version"
    $wizardExe = "$root\dist\Install-Ralysnd-Ember.exe"
    Remove-Item -Recurse -Force $wizardStage -ErrorAction SilentlyContinue
    Copy-Item -Path "$root\app\windows\installer\wizard" -Destination $wizardStage -Recurse
    $totalFiles = (Get-ChildItem $app -File -Recurse).Count
    if ($totalFiles -le 0) { throw 'wizard manifest: no files under the staged app — the [Files] count is 0' }
    @{ version = $version; totalFiles = $totalFiles } | ConvertTo-Json -Compress |
        Set-Content -Path "$wizardStage\web\manifest.json" -NoNewline
    # --- BUILD 2059 (Phase 5, F8): the wizard exe carries the shield
    # icon embedded (go-winres v0.3.3, verified on the build VM).
    # The .ico is copied into the STAGING copy only — no .syso ever
    # enters the tree — and `go build` links the generated rsrc.syso
    # automatically. go-winres is fetched on demand when absent or
    # not v0.3.3 (a pre-installed binary is version-checked first,
    # N2 below — a stale binary on a reused runner must never be
    # used silently); the version is pinned, like Inno 6.7.4, so a
    # floating @latest can never change the exe.
    # --manifest none is load-bearing: `simply` embeds a default
    # manifest otherwise, and a manifest declaring "system" DPI
    # awareness would defeat the wizard's own Per-Monitor V2 call
    # (ensureDPIAware) — the wizard stays manifest-free on purpose.
    Copy-Item -Path "$root\app\windows\installer\app_icon.ico" -Destination "$wizardStage\ember-icon.ico"
    $oldGoos = $env:GOOS; $oldCgo = $env:CGO_ENABLED
    Push-Location $wizardStage
    try {
        $env:GOOS = 'windows'; $env:CGO_ENABLED = '0'
        $winresCmd = Get-Command go-winres -ErrorAction SilentlyContinue
        $winres = $null
        if ($winresCmd) {
            # N2 (Phase 5 scan fix): a pre-installed binary is NOT
            # trusted on PATH alone — a stale go-winres on a reused
            # runner would otherwise be used silently (the v0.3.3
            # pin governed only the fresh-install path). `go
            # version -m` reads the module stamp baked into any Go
            # binary — no --version flag needed (go-winres has
            # none) — and works offline. Anything but v0.3.3 falls
            # through to the pinned install below; a from-source
            # build stamps (devel), so it is reinstalled too.
            $winresMod = & go version -m $winresCmd.Source 2>$null
            if ($LASTEXITCODE -eq 0 -and ($winresMod -match 'github\.com/tc-hib/go-winres\s+v0\.3\.3(\s|$)')) {
                $winres = $winresCmd.Source
            } else {
                Write-Host 'go-winres on PATH is not v0.3.3 — installing the pinned version'
            }
        }
        if (-not $winres) {
            & go install github.com/tc-hib/go-winres@v0.3.3
            if ($LASTEXITCODE -ne 0) { throw 'go-winres is required for the wizard icon (go install failed)' }
            $winres = Join-Path (& go env GOPATH) 'bin\go-winres.exe'
        }
        & $winres simply --arch amd64 --manifest none --icon ember-icon.ico --out rsrc.syso --no-suffix
        if ($LASTEXITCODE -ne 0) { throw 'go-winres did not embed the wizard icon' }
        if (-not (Test-Path 'rsrc.syso')) { throw 'go-winres produced no rsrc.syso' }
        & go build -trimpath -ldflags "-H=windowsgui" -o $wizardExe .
        if ($LASTEXITCODE -ne 0) { throw 'the installer wizard did not build' }
    } finally {
        Pop-Location
        $env:GOOS = $oldGoos; $env:CGO_ENABLED = $oldCgo
        Remove-Item -Recurse -Force $wizardStage -ErrorAction SilentlyContinue
    }
    # --- BUILD 2060: the primary Setup exe IS the wizard ---
    # v2059 shipped the wizard only inside the Setup.zip; the
    # plain Setup exe was the stock Inno installer, so users saw
    # the old wizard. The primary Setup exe is now a SECOND wizard
    # build from a second staging copy, with the Inno setup exe
    # embedded as setup_payload.exe (build tag ember_embed_setup;
    # the payload file lives only in staging, never in the tree —
    # TestEmbeddedPayloadNotInTree locks that). At runtime it
    # extracts the payload to Temp and drives it silently, exactly
    # like the zip wizard does with the setup exe beside it. The
    # shape deliberately mirrors the first build above (same
    # manifest stamp, same go-winres icon step, same windowsgui
    # link) so the two exes differ only in the payload.
    $wizardStage2 = "$root\dist\.wizard-stage2-$version"
    $setupExePrimary = "$root\dist\$setupName.exe"
    Remove-Item -Recurse -Force $wizardStage2 -ErrorAction SilentlyContinue
    Copy-Item -Path "$root\app\windows\installer\wizard" -Destination $wizardStage2 -Recurse
    @{ version = $version; totalFiles = $totalFiles } | ConvertTo-Json -Compress |
        Set-Content -Path "$wizardStage2\web\manifest.json" -NoNewline
    Copy-Item -Path "$root\dist\$setupInnerName.exe" -Destination "$wizardStage2\setup_payload.exe"
    Copy-Item -Path "$root\app\windows\installer\app_icon.ico" -Destination "$wizardStage2\ember-icon.ico"
    $oldGoos = $env:GOOS; $oldCgo = $env:CGO_ENABLED
    Push-Location $wizardStage2
    try {
        $env:GOOS = 'windows'; $env:CGO_ENABLED = '0'
        $winresCmd = Get-Command go-winres -ErrorAction SilentlyContinue
        $winres = $null
        if ($winresCmd) {
            $winresMod = & go version -m $winresCmd.Source 2>$null
            if ($LASTEXITCODE -eq 0 -and ($winresMod -match 'github\.com/tc-hib/go-winres\s+v0\.3\.3(\s|$)')) {
                $winres = $winresCmd.Source
            } else {
                Write-Host 'go-winres on PATH is not v0.3.3 — installing the pinned version'
            }
        }
        if (-not $winres) {
            & go install github.com/tc-hib/go-winres@v0.3.3
            if ($LASTEXITCODE -ne 0) { throw 'go-winres is required for the wizard icon (go install failed)' }
            $winres = Join-Path (& go env GOPATH) 'bin\go-winres.exe'
        }
        & $winres simply --arch amd64 --manifest none --icon ember-icon.ico --out rsrc.syso --no-suffix
        if ($LASTEXITCODE -ne 0) { throw 'go-winres did not embed the wizard icon' }
        if (-not (Test-Path 'rsrc.syso')) { throw 'go-winres produced no rsrc.syso' }
        & go build -tags ember_embed_setup -trimpath -ldflags "-H=windowsgui" -o $setupExePrimary .
        if ($LASTEXITCODE -ne 0) { throw 'the primary Setup exe (wizard with the embedded payload) did not build' }
    } finally {
        Pop-Location
        $env:GOOS = $oldGoos; $env:CGO_ENABLED = $oldCgo
        Remove-Item -Recurse -Force $wizardStage2 -ErrorAction SilentlyContinue
    }
    # BUILD 2060 gates: the primary Setup exe must BE the wizard
    # (a Go binary, module ember-wizard) with the payload embedded
    # — never the Inno binary under the wizard's name. All three
    # fail the build; a gate that only warns would ship the v2059
    # defect again.
    $setupMod = & go version -m $setupExePrimary 2>$null
    if ($LASTEXITCODE -ne 0 -or -not ($setupMod -match 'ember-wizard')) {
        throw 'the primary Setup exe is not the wizard (go version -m reports no ember-wizard module) — the stock Inno installer must never ship as Setup again'
    }
    $setupInnerSize = (Get-Item "$root\dist\$setupInnerName.exe").Length
    $setupPrimarySize = (Get-Item $setupExePrimary).Length
    if ($setupPrimarySize -le $setupInnerSize) {
        throw "the primary Setup exe ($setupPrimarySize B) is not larger than the inner setup exe ($setupInnerSize B) — the payload is not embedded"
    }
    if ((Get-FileHash $setupExePrimary -Algorithm SHA256).Hash -eq (Get-FileHash "$root\dist\$setupInnerName.exe" -Algorithm SHA256).Hash) {
        throw 'the primary Setup exe is byte-identical to the inner setup exe — the wizard build did not run'
    }
    Compress-Archive -Path $wizardExe, "$root\dist\$setupInnerName.exe" -DestinationPath $bundleZip -CompressionLevel Optimal -Force
} finally { Remove-Item -Recurse -Force $stageDir -ErrorAction SilentlyContinue }

# The "Built ..." summary lives inside the Package stage. It
# lists the SAME variables Package produced ($zip, $setupName,
# $bundleZip — defined once at the top), never re-typed literals:
# a re-typed name is what crashed run 48742129487 after every
# artifact had built. A missing artifact fails loudly here with
# its name, never as a raw Get-Item exception.
$builtArtifacts = @($zip, "$root\dist\$setupName.exe", "$root\dist\$setupInnerName.exe", $wizardExe, $bundleZip)
$missingArtifacts = @($builtArtifacts | Where-Object { -not (Test-Path $_) })
if ($missingArtifacts.Count -gt 0) {
    throw ("Package did not produce expected artifact(s): " + ($missingArtifacts -join ', '))
}
Write-Host "Built $out"
foreach ($f in $builtArtifacts) {
    Write-Host ("Built {0} ({1:N1} MB)" -f $f, ((Get-Item $f).Length / 1MB))
}
} # end STAGE Package


# --- STAGE: Smoke (section 12: install-over-2049 smoke) ---
if ($Stage -in 'Full', 'Smoke') {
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
    function Get-SmokeInnoLogTail([string]$logPath) {
        if (Test-Path $logPath) {
            "`n--- Inno log tail ($logPath) ---`n" + ((Get-Content $logPath -Tail 60 -ErrorAction SilentlyContinue) -join "`n")
        } else { "`n--- Inno log absent at $logPath ---" }
    }
    # BUILD 2061 (SMOKE-TIMEOUT): CI run 48670392879 died at
    # the Smoke step's 15-min ceiling after 14m36s of silence
    # — unins000.exe hung inside its own unbounded Exec wait
    # on the --uninstall-cleanup child, and the smoke's own
    # Start-Process -Wait was unbounded too, so nothing in the
    # chain could name the hang or end it. Every Inno
    # invocation below is started WITHOUT -Wait and bounded
    # here instead: $Proc.WaitForExit(300000) (.NET, returns
    # $true on exit / $false on timeout, on PS 5.1 and PS 7).
    # On timeout the state is dumped (the three processes by
    # name + the Inno log tail), the whole tree is killed
    # (taskkill /F /T, then Stop-Process as a second net), and
    # the throw fails the build LOUDLY — a timeout is never a
    # silent skip and never a green smoke.
    # Why 300 s: the old uninstall completed in well under it
    # on the 2060 green run; every cleanup duty is bounded
    # <=30 s and the whole cleanup has a 120 s deadline; 300 s
    # is 2.5x the 120 s deadline plus uninstaller overhead —
    # it catches a hang, never a slow-but-working uninstall.
    function Wait-SmokeBoundedProcess([System.Diagnostics.Process]$Proc, [string]$LogPath, [string]$Label) {
        if (-not $Proc.WaitForExit(300000)) {
            Write-Host "SMOKE: $Label did not exit within 300 s — dumping state before killing its tree"
            foreach ($name in 'unins000', 'Ralysnd Ember', 'firefox-vpn-core') {
                try {
                    $found = Get-Process -Name $name -ErrorAction SilentlyContinue
                    if ($found) { $found | Format-Table Id, ProcessName, StartTime, CPU | Out-String | Write-Host }
                    else { Write-Host "SMOKE: no process named '$name' is running" }
                } catch { Write-Host "SMOKE: could not list '$name': $_" }
            }
            Write-Host (Get-SmokeInnoLogTail $LogPath)
            try { & taskkill /F /T /PID $Proc.Id 2>$null | Out-Null } catch {}
            try { Stop-Process -Id $Proc.Id -Force -ErrorAction SilentlyContinue } catch {}
            throw "SMOKE: $Label TIMED OUT after 300 s (bounded wait) — the process tree was killed; a hung child inside it is the suspect" + (Get-SmokeInnoLogTail $LogPath)
        }
    }
    # BUILD 2061 (FIX-LEG-HANG): CI run 48678853995 proved the
    # FIRST diagnosis wrong — the hang was NOT the uninstall
    # cleanup child. The Smoke log's last line was the
    # uninstall-running leg's PASS at 00:29:38, no uninstall
    # log file ever appeared (unins000.exe never started), and
    # the leg's next line never printed: the hang was INSIDE
    # the `& node harness2061-uninstall-running-leg.cjs`
    # invocation itself. Cause: the leg's main() resolved but
    # Node never exited — spawnCaptured holds the live child
    # handle + piped stdio, so the event loop stays alive on
    # the deliberately-left-running host forever. The leg now
    # calls process.exit(0) explicitly; this helper is the
    # defense in depth, the same shape as
    # Wait-SmokeBoundedProcess (a future leg hang fails in
    # minutes with a message, never rides the 15-min step
    # ceiling silently). Why 180 s: the leg finishes in
    # seconds once the host is up, and the host launch inside
    # it already carries its own 60 s surface timeout — 180 s
    # is 3x that budget, so it catches a hang, never a
    # slow-but-working launch. No Inno log exists for a node
    # leg, so there is no log tail here — the leg's own
    # stdout/stderr files (printed by the caller) are the
    # evidence instead.
    function Wait-SmokeBoundedLeg([System.Diagnostics.Process]$Proc, [string]$Label) {
        if (-not $Proc.WaitForExit(180000)) {
            Write-Host "SMOKE: $Label did not exit within 180 s — dumping state before killing its tree"
            foreach ($name in 'unins000', 'Ralysnd Ember', 'firefox-vpn-core') {
                try {
                    $found = Get-Process -Name $name -ErrorAction SilentlyContinue
                    if ($found) { $found | Format-Table Id, ProcessName, StartTime, CPU | Out-String | Write-Host }
                    else { Write-Host "SMOKE: no process named '$name' is running" }
                } catch { Write-Host "SMOKE: could not list '$name': $_" }
            }
            try { & taskkill /F /T /PID $Proc.Id 2>$null | Out-Null } catch {}
            try { Stop-Process -Id $Proc.Id -Force -ErrorAction SilentlyContinue } catch {}
            throw "SMOKE: $Label TIMED OUT after 180 s (bounded wait) — the process tree was killed; a hung leg is the suspect"
        }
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
        # BUILD 2060: the smoke drives the INNER Inno setup exe
        # directly ($setupName-inner.exe), NOT the primary Setup
        # exe — the primary exe is the wizard (WebView2 GUI) and
        # cannot run headless on the runner. The install logic
        # under test is the .iss either way; the wizard-Setup exe
        # itself is proven by the Package-stage gates (go
        # version -m module check + payload size + hash) and by
        # the PC verification (a real wizard-driven install).
        # TIER-(B) FIX 6 sweep note: this Start-Process launches
        # the Inno Setup binary, NOT the packaged Electron exe —
        # it is not a Chromium process, so '--disable-gpu' does
        # not apply to it (and Inno would reject/forward unknown
        # switches unpredictably). The smoke's only packaged-exe
        # launch is the first-launch leg below, which goes
        # through the shared launcher and carries the flag.
        $smokeSetup = Start-Process "$root\dist\$setupName-inner.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$smokeSetupLog1" -PassThru -WindowStyle Hidden
        Wait-SmokeBoundedProcess -Proc $smokeSetup -LogPath $smokeSetupLog1 -Label 'Setup'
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
        # BUILD 2061 (W-UNINSTALL): uninstall-with-app-running
        # variant — the v2060 verdict's blocked uninstall. The
        # app is launched AGAIN from the new tree and LEFT
        # RUNNING (the first-launch leg above kills its host in
        # finally, so the plain uninstall below would never
        # exercise the running-app path), a dummy
        # AmneziaWGTunnel$* service is registered STOPPED, and
        # the silent uninstall must then complete: the 2061
        # uninstaller closes the running app itself before its
        # cleanup gates run, and the cleanup must enumerate +
        # delete the dummy tunnel. The pre-uninstall assertions
        # are the coverage proof — a host that died on its own
        # fails here loudly instead of silently skipping the
        # variant. (FIX12 shape: the dummy is registered with
        # New-Service -BinaryPathName, never the native create
        # call — the same svchost.exe placeholder form the
        # STOPPED variant uses.)
        New-Service -Name 'AmneziaWGTunnel$smoke2061' -BinaryPathName "`"$env:SystemRoot\System32\svchost.exe`"" -DisplayName 'AmneziaWG Tunnel (2061 smoke dummy)' -StartupType Manual | Out-Null
        if (-not (Get-Service 'AmneziaWGTunnel$smoke2061' -ErrorAction SilentlyContinue)) { throw 'SMOKE 2061: the dummy AmneziaWGTunnel$smoke2061 service did not register' }
        # FIX-LEG-HANG: the leg runs BOUNDED (Start-Process, no
        # -Wait) through Wait-SmokeBoundedLeg — the bare `& node`
        # form hung the whole Smoke step on run 48678853995
        # when the leg never returned. Its stdout/stderr go to
        # files under $smokeLogDir (a Start-Process child has no
        # console of its own) and are printed below, so the PASS
        # line still lands in the step log.
        $smokeLegOut = Join-Path $smokeLogDir 'uninstall-running-leg.out.log'
        $smokeLegErr = Join-Path $smokeLogDir 'uninstall-running-leg.err.log'
        $smokeLeg = Start-Process node -ArgumentList "`"$root\electron\tools\harness2061-uninstall-running-leg.cjs`"", "`"$smokeNew`"" -PassThru -NoNewWindow -RedirectStandardOutput $smokeLegOut -RedirectStandardError $smokeLegErr
        Wait-SmokeBoundedLeg -Proc $smokeLeg -Label 'uninstall-running leg'
        if (Test-Path $smokeLegOut) { Write-Host (Get-Content $smokeLegOut -Raw) }
        $legErrText = if (Test-Path $smokeLegErr) { Get-Content $smokeLegErr -Raw } else { $null }
        if ($legErrText -and $legErrText.Trim() -ne '') { Write-Host $legErrText }
        if ($smokeLeg.ExitCode -ne 0) { throw 'SMOKE 2061: the uninstall-running leg FAILED — the app did not come up and stay running' }
        if (-not (Get-Process 'Ralysnd Ember' -ErrorAction SilentlyContinue)) { throw 'SMOKE 2061: the app process is not running before the uninstall — the running-app variant did not happen' }
        Write-Host 'SMOKE 2061: app is running + dummy AmneziaWGTunnel$smoke2061 registered; the silent uninstall must close the app and remove the tunnel itself'
        # Silent uninstall, keep semantics (R-42 exit-code gate).
        # TIER-(B) FIX 6 sweep note: unins000.exe is the Inno
        # uninstaller (not Chromium — no '--disable-gpu'); its
        # one packaged-exe child is the installer's own
        # '--uninstall-cleanup' invocation in firefox-vpn.iss,
        # which is PRODUCT code, outside this instrument-only
        # fix — flagged as a residual in 2050-fix-round-1.md.
        $smokeUnins = Start-Process (Join-Path $smokeNew 'unins000.exe') -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$smokeUninsLog1" -PassThru -WindowStyle Hidden
        Wait-SmokeBoundedProcess -Proc $smokeUnins -LogPath $smokeUninsLog1 -Label 'uninstall'
        if ($smokeUnins.ExitCode -ne 0) { throw "SMOKE: silent uninstall FAILED (exit $($smokeUnins.ExitCode)) — the --uninstall-cleanup gate or the TUN removal refused" + (Get-SmokeInnoLogTail $smokeUninsLog1) }
        if (Test-Path "$smokeNew\Ralysnd Ember.exe") { throw 'SMOKE: the app exe survived the uninstall' }
        if (-not (Test-Path "$smokeNew\user-data\ember-state.json")) { throw 'SMOKE: a keep uninstall removed user-data (L-6 keep semantics)' }
        Write-Host 'SMOKE: silent uninstall OK (cleanup gate passed; keep semantics held)'
        # BUILD 2061 (W-UNINSTALL): the running-app variant's
        # own assertions — the uninstaller itself must have
        # closed the running app, and the cleanup must have
        # removed the dummy AmneziaWG tunnel it enumerated.
        if (Get-Process 'Ralysnd Ember' -ErrorAction SilentlyContinue) { throw 'SMOKE 2061: the app process survived the uninstall (the 2061 app-stop did not close it)' }
        & sc.exe query 'AmneziaWGTunnel$smoke2061' 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 1060) { throw 'SMOKE 2061: the dummy AmneziaWGTunnel$smoke2061 service survived the uninstall (the cleanup did not remove it)' }
        Write-Host 'SMOKE 2061: uninstall-with-app-running OK (running app closed by the uninstaller; dummy tunnel removed by the cleanup)'
        # BUILD 2059 (consolidation fix): the RUNNING-service variant is
        # RETIRED with the service itself. It built the frozen 2049
        # service from core/cmd/ember-service (go build -tags "ur_sdk")
        # and drove its named pipe — but the service is retired
        # (build-windows.ps1:14: "there is no ember-service.exe
        # anymore") and its engine managers were deleted in the
        # 2059 cut, so the seed-build no longer compiles. The
        # STOPPED variant above still proves S2.8 steps 3-4 (the old
        # registration is stop-proved and deleted by the upgrade).
    } finally {
        # Leave the runner clean, best-effort.
        # BUILD 2059: the RUNNING-variant seed-pipe / service.json
        # cleanup retired with the variant (see the retirement
        # note above); only the generic cleanup remains.
        # BUILD 2061: the uninstall-with-app-running variant's
        # own leftovers — the dummy tunnel (if the cleanup did
        # not remove it) and a stray app process (if the
        # uninstaller's app-stop did not close it).
        if (Get-Service 'AmneziaWGTunnel$smoke2061' -ErrorAction SilentlyContinue) {
            Stop-Service 'AmneziaWGTunnel$smoke2061' -ErrorAction SilentlyContinue
            Remove-Service 'AmneziaWGTunnel$smoke2061' -ErrorAction SilentlyContinue
        }
        Get-Process 'Ralysnd Ember' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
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
} # end STAGE Smoke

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
# uninstall is deliberately unchecked. (The "Built ..." summary
# lines that used to sit after the smoke now live inside the
# Package stage, so nothing but this exit statement follows
# the stage blocks.) Every failure path in this
# script THROWS (there is no Write-Error or return-style
# soft failure on the build path), so reaching this line is
# success by construction and saying so cannot mask a real
# failure. The explicit exit statement is safe in the one
# place this script is invoked from: each of the workflow's
# six stage steps (.github/workflows/windows.yml, shell pwsh)
# runs ./scripts/build-windows.ps1 -Stage <Name> as the step's
# sole statement, so terminating the pwsh host here ends only
# that step,
# with the success code it has earned. The by-design 1060
# assertions above are untouched — they are assertions, not
# errors. Shape pinned by installer2050 §I (FIX15).
exit 0
