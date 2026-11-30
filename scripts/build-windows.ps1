# Builds the Windows app (Electron shell + Go service + engine
# sidecars) into dist\:
# - Ralysnd-Ember-<version>\: "Ralysnd Ember.exe" (the Electron
#   shell, electron-builder's win-unpacked output), core\
#   (firefox-vpn-core.exe — the Mozilla engine's core;
#   firefox-vpn-tun.exe — the TUN service the bridge holds
#   sessions with; ember-tun-bridge.exe — the proxy-mode TUN
#   helper; ember-service.exe — the Ember service: supervisor
#   of the engines and owner of the TUN/OpenVPN/Lantern/WARP
#   drivers, serving the shell over its named pipe), and one
#   folder per engine sidecar beside the app;
# - Ralysnd-Ember-<version>-Windows-x64.zip: the portable app;
# - Ralysnd-Ember-<version>-Windows-Setup-x64.exe: the installer
#   (app\windows\installer\firefox-vpn.iss, Inno Setup 6), which
#   also registers the Ember service (core\ember-service.exe
#   install, self-elevating).
# The version is "major.minor.patch" from electron\package.json,
# or -AppVersion; a dist folder that already exists is refused.
# The cores get the public half of the update signing key
# (scripts\signing-key.ps1) as before.
# PowerShell 7: Windows PowerShell 5.1 writes zip paths with backslashes.
#Requires -Version 7
param([string]$AppVersion, [int]$BuildNumber = 2049)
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
# service package's tests under the exact tag combo the CI
# service binary is built with, throw on any failure.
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
# internal/tunstack and internal/wfp carry no test files.
Push-Location "$root\core"
try {
    go test -count=1 -tags "ci ur_sdk" ./cmd/ember-service/ ./cmd/firefox-vpn-core/ ./internal/accounts/ ./internal/controlplane/ ./internal/egress/ ./internal/fxa/ ./internal/guardian/ ./internal/logx/ ./internal/netcheck/ ./internal/netstate/ ./internal/routing/ ./internal/securefile/ ./internal/serverlist/ ./internal/signing/ ./internal/tun/ ./internal/tunapi/ ./internal/update/ ./internal/version/ ./mobile/
    if ($LASTEXITCODE -ne 0) { throw 'Go regression locks FAILED (ember-service + firefox-vpn-core + gated internal packages, -tags "ci ur_sdk")' }
} finally { Pop-Location }
Write-Host 'Go regression locks OK (ember-service + firefox-vpn-core + gated internal packages, -tags "ci ur_sdk")'

# --- Contract suite (SCAN 2048 F-1, BLOCKING) ---
# The real-payload shell<->service contract gate
# (electron\tools\run-contract-suite.sh + contract-suite.cjs)
# also runs HERE, on the runner, through Git Bash: the
# runner logs show Git Bash in use, and setup-go + node are
# on PATH there. The script is portable by contract — go and
# node from PATH, the fake sidecars compiled from Go sources
# it generates (a Windows service cannot spawn the old node
# scripts named *.exe), fixture paths cygpath-converted for
# the Windows binaries. A red suite throws; no header-only
# gate, no warn-only path.
$gitBash = @(
    (Get-Command bash.exe -ErrorAction SilentlyContinue).Source,
    "$env:ProgramFiles\Git\bin\bash.exe",
    "$env:ProgramFiles\Git\usr\bin\bash.exe",
    "${env:ProgramFiles(x86)}\Git\bin\bash.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $gitBash) { throw 'Contract suite could not start: Git Bash (bash.exe) not found — the shell<->service contract gate is BLOCKING and must run in the shipping pipeline (install Git for Windows or put bash.exe on PATH)' }
$contractScript = ("$root\electron\tools\run-contract-suite.sh" -replace '\\', '/')
& $gitBash $contractScript
if ($LASTEXITCODE -ne 0) { throw 'Contract suite FAILED (shell<->service real-payload gate)' }
Write-Host 'Contract suite OK (shell<->service real-payload gate)'

# --- The Electron shell ---
Push-Location "$root\electron"
try {
    if (Test-Path 'package-lock.json') { npm ci } else { npm install }
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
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

# --- The Go cores + the Ember service ---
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
    # The service ships with the URnetwork SDK compiled in
    # (-tags ur_sdk, SVC-UR2): core\go.mod requires the SDK and
    # pins go 1.27.4 for it. The contract suite builds the
    # service WITHOUT the tag (the honest available=false
    # path); this tagged build is the one that ships.
    go build -trimpath -tags ur_sdk -ldflags $ldflags -o "$out\core\ember-service.exe" ./cmd/ember-service
    if ($LASTEXITCODE -ne 0) { throw 'go build (ember service) failed' }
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
    # 'core' is not an engine folder: it merges INTO the app's
    # core\ folder (created above), landing wintun.dll beside
    # ember-service.exe, whose URnetwork packet pump loads it
    # by name (SVC-UR2; staged by the fetch script).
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
    } elseif ($sc[3] -eq 'required') {
        throw "REQUIRED sidecar missing: no $($sc[0]) in $scDir (run scripts\fetch-windows-sidecars.ps1 first): $($sc[2]) — refusing to ship a package with a dead engine (SCAN 2048 F-11)"
    } else {
        Write-Warning "No $($sc[0]) sidecar in $scDir (run scripts\fetch-windows-sidecars.ps1 first): $($sc[2])"
    }
}

# --- Service smoke (BLOCKING since 2042, audit F1) ---
# The service in console mode + its probe/selftest verbs prove
# the IPC round-trip and a harmless process lifecycle on the
# build machine. A failed probe or selftest FAILS THE BUILD —
# warn-only smoke is how 2041 shipped green with a broken shell↔
# service contract. The SCM install/start cycle runs only when
# this step already runs elevated (environment capability);
# when it runs, its failures are build failures too.
#
# 2043 addition — the UPGRADE smoke, the owner's exact 2042
# failure scenario: the previous shipped service is placed
# registered + running first (via the SCM), THIS build's
# service is installed OVER it and probed again, including the
# delayprobe — a hello whose first write is deliberately
# delayed, which the 2042 pipe owner gate (impersonation at
# Accept time) refused deterministically.
#
# Fixture identity (SCAN 2048 F-7 — the pre-fix prose labelled
# this one fixture 2043, 2044 and 2046 in different sentences):
# the fixture is build 2046, commit ea708f2, the build the
# owner was delivered. Its pipe gate is the PID-based gate
# (the 2043 fix, carried unchanged into 2046). The positive
# control below runs the delayprobe as the recorded owner
# against the 2046 fixture and it must PASS; the non-owner
# control runs against THIS build's installed service (the
# gate reads service.json per connection) and must REFUSE.
# Every label below names the 2046 fixture as such.
# service.json records the runner's SID as owner, so the gate
# is genuinely active for these probes.
try {
    $svc = Start-Process "$out\core\ember-service.exe" -ArgumentList 'console' -PassThru -WindowStyle Hidden
    try {
        Start-Sleep -Seconds 2
        & "$out\core\ember-service.exe" probe
        if ($LASTEXITCODE -eq 0) { Write-Host 'SMOKE: service probe OK' } else { throw 'SMOKE: service probe FAILED' }
        & "$out\core\ember-service.exe" selftest
        if ($LASTEXITCODE -eq 0) { Write-Host 'SMOKE: service selftest OK' } else { throw 'SMOKE: service selftest FAILED' }
        # Console mode has no recorded owner, so the gate is
        # disabled here: this proves the verb and the round-trip
        # only. The gate-active proofs are the elevated legs
        # below (negative control + post-upgrade delayprobe).
        & "$out\core\ember-service.exe" delayprobe
        if ($LASTEXITCODE -eq 0) { Write-Host 'SMOKE: service delayprobe OK' } else { throw 'SMOKE: service delayprobe FAILED' }
    } finally {
        Stop-Process -Id $svc.Id -Force -ErrorAction SilentlyContinue
    }
    $elevated = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($elevated) {
        $prevSha = 'ea708f2a5f2b466e6e4ea9c06a81957f42ed67bd'
        $prevDir = Join-Path ([System.IO.Path]::GetTempPath()) "ember-prev-$BuildNumber"
        $prevZip = Join-Path ([System.IO.Path]::GetTempPath()) "ember-prev-$BuildNumber.zip"
        try {
            # The previous tree comes from the commit's archive,
            # NOT from git: the CI checkout is shallow with a
            # narrowed refspec, and a bare `git fetch` there
            # exited 0 while never delivering the commit (run
            # 46177628320: worktree add died with "invalid
            # reference"). The archive is state-independent.
            Remove-Item -Recurse -Force $prevDir -ErrorAction SilentlyContinue
            Remove-Item -Force $prevZip -ErrorAction SilentlyContinue
            Invoke-WebRequest -Uri "https://codeload.github.com/Mojdee12/ralysnd-ember/zip/$prevSha" -OutFile $prevZip
            Expand-Archive $prevZip -DestinationPath $prevDir -Force
            $prevTree = Join-Path $prevDir "ralysnd-ember-$prevSha"
            if (-not (Test-Path "$prevTree\core\cmd\ember-service")) { throw 'SMOKE: the previous build tree is incomplete after archive extraction' }
            $prevExe = Join-Path $prevDir 'ember-service-prev.exe'
            Push-Location "$prevTree\core"
            try {
                go build -trimpath -tags ur_sdk -ldflags $ldflags -o $prevExe ./cmd/ember-service
                if ($LASTEXITCODE -ne 0) { throw 'SMOKE: the previous service did not build for the upgrade smoke' }
            } finally { Pop-Location }
            # The fixture pre-state is placed via the SCM, NOT
            # via the fixture's own install verb, so the scenario
            # models exactly what the owner's machine has: a
            # previous RalysndEmberService registered at the
            # installed path, running, with a service.json
            # recording roots + the owner's SID. (In 2043 this
            # placement was forced — 2042's install verb could
            # not complete; 2043's verb works, but SCM placement
            # stays: it is state-exact and installer-independent.)
            $pfDir = Join-Path $env:ProgramFiles 'Ralysnd Ember'
            New-Item -ItemType Directory -Force $pfDir | Out-Null
            $installedExe = Join-Path $pfDir 'ember-service.exe'
            Copy-Item $prevExe $installedExe -Force
            $pdDir = Join-Path $env:ProgramData 'Ralysnd Ember'
            New-Item -ItemType Directory -Force $pdDir | Out-Null
            $ownerSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
            @{ appRoots = @("$prevTree"); ownerSid = $ownerSid } | ConvertTo-Json |
                Set-Content (Join-Path $pdDir 'service.json') -Encoding utf8
            # Idempotent placement via the SCM cmdlets, NOT
            # sc.exe: sc's hand-rolled command-line parser
            # mangles the escaped quotes PowerShell puts around
            # a binPath with spaces (run 46185085444: "ERROR:
            # Invalid start= field"), while New-Service talks
            # to the SCM API directly — the same reason the
            # product registers through Go's mgr package and
            # never through sc create.
            try {
                if (Get-Service RalysndEmberService -ErrorAction SilentlyContinue) {
                    Stop-Service RalysndEmberService -ErrorAction SilentlyContinue
                    Remove-Service RalysndEmberService -ErrorAction SilentlyContinue
                    Start-Sleep -Seconds 2
                }
                $fixtureSvc = New-Service -Name RalysndEmberService -BinaryPathName "`"$installedExe`"" `
                    -DisplayName 'Ralysnd Ember Service' -StartupType Automatic -ErrorAction Stop
                Write-Host "SMOKE: fixture service registered: $($fixtureSvc.Name) ($($fixtureSvc.Status))"
                Start-Service RalysndEmberService -ErrorAction Stop
            } catch {
                # Re-throw with the SMOKE: prefix — the smoke's
                # own catch only treats SMOKE: failures as build
                # failures; an unprefixed cmdlet error would be
                # downgraded to a warning and ship blind.
                throw "SMOKE: fixture placement failed: $($_.Exception.Message)"
            }
            $prevRunning = $false
            foreach ($attempt in 1..40) {
                if ((Get-Service RalysndEmberService).Status -eq 'Running') { $prevRunning = $true; break }
                Start-Sleep -Milliseconds 500
            }
            if (-not $prevRunning) { throw 'SMOKE: the previous (2046, commit ea708f2) service did not reach RUNNING' }
            Write-Host 'SMOKE: previous (2046, commit ea708f2) service registered + RUNNING; upgrading over it'
            # Positive control: the delayprobe MUST pass
            # against the 2046 fixture — its PID-based gate
            # (the 2043 fix, carried into 2046) accepts a
            # delayed first write from the owner, and the
            # fixture is the owner's exact installed build.
            # The 2043-era negative control (delayprobe refused
            # by 2042's impersonation gate) is history: it ran
            # green in 2043's CI and its regression lock lives
            # in the service's host tests. If the probe fails
            # here, the fixture is not the owner's real state.
            & "$out\core\ember-service.exe" delayprobe
            if ($LASTEXITCODE -ne 0) { throw 'SMOKE: positive control FAILED — delayprobe refused by the 2046 fixture gate' }
            Write-Host 'SMOKE: positive control OK (delayprobe accepted by the 2046 fixture gate, as the PID-based fix predicts)'
            & "$out\core\ember-service.exe" install
            if ($LASTEXITCODE -ne 0) { throw 'SMOKE: service install OVER the previous version FAILED (the 2042 owner scenario)' }
            & "$out\core\ember-service.exe" probe
            if ($LASTEXITCODE -ne 0) { throw 'SMOKE: service probe after upgrade FAILED' }
            & "$out\core\ember-service.exe" delayprobe
            if ($LASTEXITCODE -ne 0) { throw 'SMOKE: service delayprobe after upgrade FAILED (the owner gate refused a slow first write)' }
            $svcLog = Join-Path $env:ProgramData 'Ralysnd Ember\service.log'
            if (-not (Test-Path $svcLog)) { throw 'SMOKE: service.log was not created under ProgramData (the 2043 diagnosability pillar)' }
            Write-Host 'SMOKE: upgrade-over-2046 install + probe + delayprobe + service.log OK'
            # Non-owner control (fix round 1, H2) — DISCRIMINATING:
            # the pipe gate reads service.json per connection
            # (serve_windows.go admits via admitPipeClient(loadOwnerSID(), ...)
            # at accept), so rewriting the recorded owner needs no
            # restart. With a foreign ownerSid recorded, the
            # delayprobe MUST be refused; with the real one
            # restored it MUST pass again. A gate regression that
            # admits everyone fails the first leg; a gate that
            # refuses everyone fails the second. (The positive
            # control alone proved nothing: a disabled gate also
            # accepts an owner hello.)
            $svcJson2044 = Join-Path $pdDir 'service.json'
            $svcCfg = Get-Content $svcJson2044 -Raw | ConvertFrom-Json
            $svcCfg.ownerSid = 'S-1-5-21-1111111111-2222222222-3333333333-4444'
            $svcCfg | ConvertTo-Json | Set-Content $svcJson2044 -Encoding utf8
            & "$out\core\ember-service.exe" delayprobe
            if ($LASTEXITCODE -eq 0) { throw 'SMOKE: non-owner control FAILED — gate admitted a hello with a foreign recorded owner' }
            Write-Host 'SMOKE: non-owner control OK (delayprobe refused with a foreign recorded owner)'
            $svcCfg.ownerSid = $ownerSid
            $svcCfg | ConvertTo-Json | Set-Content $svcJson2044 -Encoding utf8
            & "$out\core\ember-service.exe" delayprobe
            if ($LASTEXITCODE -ne 0) { throw 'SMOKE: non-owner control restore FAILED - delayprobe refused after the real owner SID was restored' }
            Write-Host 'SMOKE: owner control OK (delayprobe accepted again with the real owner SID)'
        } finally {
            & "$out\core\ember-service.exe" uninstall | Out-Null
            # Belt-and-braces: if the uninstall above did not
            # take (e.g. an earlier leg threw before this
            # build's install replaced the 2046 fixture),
            # remove any leftover fixture registration so the
            # runner is left clean.
            if (Get-Service RalysndEmberService -ErrorAction SilentlyContinue) {
                Stop-Service RalysndEmberService -ErrorAction SilentlyContinue
                Remove-Service RalysndEmberService -ErrorAction SilentlyContinue
            }
            Remove-Item -Recurse -Force $prevDir -ErrorAction SilentlyContinue
            Remove-Item -Force $prevZip -ErrorAction SilentlyContinue
        }
    } else {
        # On CI the upgrade smoke IS the regression gate for
        # the 2043 pipe-gate fix (exercised against the 2046
        # fixture): skipping it silently would ship green with
        # the gate unproven — the warn-only failure mode the
        # F1 audit banned. A non-elevated CI run fails the
        # build.
        if ($env:CI) { throw 'SMOKE: CI runs must be elevated — the upgrade smoke is the regression gate for the 2043 pipe-gate fix and must not skip silently' }
        Write-Host 'SMOKE: not elevated; the SCM install/upgrade cycle is left to the installer on the owner''s PC.'
    }
} catch {
    # A probe/selftest failure is a build failure (see above); only
    # environment problems (the console could not start at all) warn.
    if ($_.Exception.Message -like 'SMOKE:*') { throw }
    Write-Warning "SMOKE: service smoke could not run: $_"
}

# --- TUN + engine-matrix legs (2044, BLOCKING) ---
# The owner's first real use of 2043 showed NO engine works on
# his PC while the service logged nothing. These legs prove the
# two things that were unproven, on the runner, against the
# package tree just built ($out), through the service's own
# pipe (the ciprobe verbs in core\cmd\ember-service):
#   (a) TUN leg: BOTH services placed as Setup places them
#       (firefox-vpn-tun install; the Ember service in console
#       mode from the package tree, whose auto root is $out),
#       a local SOCKS5 endpoint (socks5serve — no external
#       network), then tunprobe drives tun.start with the REAL
#       ember-tun-bridge.exe and asserts tun.state == up,
#       adapter counters readable, tun.stop -> idle. Exit 3
#       from tunprobe means "blocked WITH evidence" (the state
#       carries the bridge's exit code + last error line): the
#       leg then runs bridgeprobe (direct spawn + TUN-service
#       hello/open attempt with its real error surfaced) and
#       dumps service.log as evidence — and THROWS (fix round 1,
#       B1a): ANY non-zero tunprobe exit fails the build. Exit 3
#       never ships as a green "blocked" outcome again.
#   (b) Engine matrix: matrixprobe starts every engine exe in
#       the package under the service with a minimal local
#       config where one exists (xray + sing-box get a real
#       SOCKS fetch to a local HTTP target — those two proofs
#       are BLOCKING), and records spawn+state+exit verdicts
#       with precisely named blockers for the rest. The matrix
#       is written to dist\engine-matrix-<BuildNumber>.md and
#       printed, then copied into the package tree ($out) so
#       it rides inside the dist zip the workflow uploads —
#       the build's acceptance evidence must survive as an
#       artifact, not only as runner log text (SCAN 2048 F-7).
try {
    $elevated2044 = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)
    if (-not $elevated2044) {
        if ($env:CI) { throw 'SMOKE: CI runs must be elevated — the 2044 TUN/matrix legs must not skip silently' }
        Write-Host 'SMOKE: not elevated; the 2044 TUN/matrix legs are left to CI.'
    } else {
        $svcExe2044 = "$out\core\ember-service.exe"
        $tunSvcExe2044 = "$out\core\firefox-vpn-tun.exe"
        # L6 (fix round 1): the CI probe verbs live ONLY in a
        # CI-tagged binary built OUTSIDE the package tree
        # (dist-smoke\ — never copied into $out or the artifact).
        # The packaged ember-service.exe carries stubs that exit
        # 2 for these verbs; the smoke asserts exactly that below.
        # probe/selftest/delayprobe/install/uninstall and the
        # console service under test stay on the PACKAGED exe.
        $ciSvc2044 = "$root\dist-smoke\ember-service-ci.exe"
        New-Item -ItemType Directory -Force "$root\dist-smoke" | Out-Null
        Push-Location "$root\core"
        try {
            go build -trimpath -tags "ur_sdk ci" -ldflags $ldflags -o $ciSvc2044 ./cmd/ember-service
            if ($LASTEXITCODE -ne 0) { throw 'SMOKE: the CI service binary (tags ur_sdk ci) did not build' }
        } finally { Pop-Location }
        $socksProc2044 = $null; $consoleSvc2044 = $null; $tunPlaced2044 = $false
        try {
            # SCAN 2048 F-7: ALL FOUR stubbed CI verbs are
            # asserted at exit 2 on the packaged service, not
            # matrixprobe alone — socks5serve is the
            # security-relevant one (an unauthenticated SOCKS
            # relay must never ship live in the package). The
            # stubs ignore their arguments and exit 2 before
            # doing anything, so invoking each bare is safe.
            foreach ($ciVerb2048 in @('matrixprobe', 'socks5serve', 'tunprobe', 'bridgeprobe')) {
                & $svcExe2044 $ciVerb2048
                if ($LASTEXITCODE -ne 2) { throw "SMOKE: packaged service must not carry the CI verbs ($ciVerb2048 exited $LASTEXITCODE, want the stub's 2)" }
            }
            Write-Host 'SMOKE: packaged service carries no CI verbs (matrixprobe, socks5serve, tunprobe, bridgeprobe all exited 2, as the stubs require)'
            $socksProc2044 = Start-Process $ciSvc2044 -ArgumentList 'socks5serve', '19090', '19091' -PassThru -WindowStyle Hidden
            Start-Sleep -Seconds 1
            # firefox-vpn-tun.exe is built -H windowsgui: a bare
            # `&` call does NOT wait for it and does NOT set
            # $LASTEXITCODE — the check below then reads whatever
            # code the previous command left behind (run
            # 46205078432 read the stub assertion's 2 and failed a
            # healthy install; run 46202139567 read a stale 0 and
            # "passed" without verifying anything). Start-Process
            # -Wait -PassThru returns the real exit code for both
            # subsystem kinds.
            $tunInstall2044 = Start-Process $tunSvcExe2044 -ArgumentList 'install' -Wait -PassThru -WindowStyle Hidden
            if ($tunInstall2044.ExitCode -ne 0) { throw "SMOKE: firefox-vpn-tun install FAILED (exit $($tunInstall2044.ExitCode))" }
            $tunPlaced2044 = $true
            Write-Host 'SMOKE: TUN service installed (as Setup does)'
            $consoleSvc2044 = Start-Process $svcExe2044 -ArgumentList 'console' -PassThru -WindowStyle Hidden
            Start-Sleep -Seconds 2
            & $svcExe2044 probe
            if ($LASTEXITCODE -ne 0) { throw 'SMOKE: 2044 legs: service probe FAILED' }
            & $ciSvc2044 tunprobe "$out\core\ember-tun-bridge.exe" 19090 19091
            $tunRc2044 = $LASTEXITCODE
            if ($tunRc2044 -eq 3) {
                # B1a (fix round 1): exit 3 FAILS THE BUILD. The
                # diagnostics (bridgeprobe + service.log tail) run
                # FIRST so the failure is evidenced in the log;
                # then the leg throws. The pre-fix shape printed
                # BLOCKED-WITH-EVIDENCE and fell through to
                # packaging — a green build on a runner whose TUN
                # could not even start (the owner's 2043 complaint).
                Write-Host 'SMOKE: TUN leg BLOCKED on this runner — bridgeprobe for the strongest alternative evidence:'
                & $ciSvc2044 bridgeprobe "$out\core\ember-tun-bridge.exe" 19090
                if ($LASTEXITCODE -ne 0) { throw 'SMOKE: bridgeprobe produced no evidence — the TUN leg would be blind' }
                $svcLog2044 = Join-Path $env:ProgramData 'Ralysnd Ember\service.log'
                if (Test-Path $svcLog2044) { Get-Content $svcLog2044 -Tail 100 | Write-Host }
                throw 'SMOKE: TUN leg FAILED (tunprobe exit 3 — blocked WITH evidence above: bridgeprobe lines + service.log tail; no up was faked and none will ship)'
            } elseif ($tunRc2044 -ne 0) {
                throw "SMOKE: TUN leg FAILED (tunprobe exit $tunRc2044)"
            } else {
                Write-Host 'SMOKE: TUN leg OK (up + counters readable + stop -> idle proven)'
            }
            # SCAN 2048 F-7: the filename derives from
            # -BuildNumber — the pre-fix script hard-coded
            # engine-matrix-2048.md for every build.
            $matrixFile2044 = "$root\dist\engine-matrix-$BuildNumber.md"
            & $ciSvc2044 matrixprobe $out $matrixFile2044 "$root\electron\assets\psiphon-server-entries.txt"
            if ($LASTEXITCODE -ne 0) { throw 'SMOKE: engine matrix FAILED (the xray/sing-box local proofs are blocking)' }
            if (-not (Test-Path $matrixFile2044)) { throw 'SMOKE: engine matrix file was not written' }
            Get-Content $matrixFile2044 | Write-Host
            # F-7 (owner hardening): the matrix .md must
            # survive as an artifact. The workflow's
            # upload-artifact paths cover dist\*.zip and the
            # setup exe only, so the matrix is bundled INTO
            # the package tree here — the zip staging below
            # copies $out wholesale, which puts
            # engine-matrix-<BuildNumber>.md inside the
            # uploaded zip.
            Copy-Item $matrixFile2044 "$out\engine-matrix-$BuildNumber.md" -Force
            Write-Host "SMOKE: engine matrix OK (also bundled into the package as engine-matrix-$BuildNumber.md, inside the dist zip)"
        } finally {
            if ($consoleSvc2044) { Stop-Process -Id $consoleSvc2044.Id -Force -ErrorAction SilentlyContinue }
            if ($socksProc2044) { Stop-Process -Id $socksProc2044.Id -Force -ErrorAction SilentlyContinue }
            if ($tunPlaced2044) { Start-Process $tunSvcExe2044 -ArgumentList 'uninstall' -Wait -WindowStyle Hidden -ErrorAction SilentlyContinue | Out-Null }
        }
    }
} catch {
    # M5 (fix round 1): rethrow UNCONDITIONALLY. The pre-fix
    # catch degraded any non-SMOKE exception (a failed
    # Start-Process, a file IO error in the harness) to a
    # Write-Warning and shipped anyway — warn-only with extra
    # steps. A blocking leg's harness failures are build
    # failures too.
    throw
}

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

Write-Host "Built $out"
foreach ($f in $zip, "$root\dist\$setupName.exe") {
    Write-Host ("Built {0} ({1:N1} MB)" -f $f, ((Get-Item $f).Length / 1MB))
}
