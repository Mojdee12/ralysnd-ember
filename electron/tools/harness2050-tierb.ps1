# BUILD 2050 (R-36, study S2.9) — tier-(b) REAL-MACHINE legs.
# These legs run ONLY on the disposable, ELEVATED Windows CI
# runner (invoked BLOCKING from scripts/build-windows.ps1 at
# the R-36 gate): every leg touches real machine state — the
# real kernel32 Job Object, the real leaf-pinned
# %ProgramData%\Lantern, the real lanternd, the real bridge +
# FirefoxVPNTun, the real ProgramData stores, the real
# GetIfEntry2. A leg that fails THROWS: the build fails. No
# leg is warn-only, and no leg runs against a fixture path
# where the study leaf-pins the real one.
#Requires -Version 7
param([Parameter(Mandatory = $true)][string]$InstallRoot)
$ErrorActionPreference = 'Stop'
$tools = $PSScriptRoot

# TIER-(B) FIX 6+7 (CI run 12, 46567598102; CI run 13,
# 46572925622): every packaged-host launch in these legs goes
# through the shared launcher (harness2050-host-leg.cjs
# launchPackagedHost), which passes the GPU launch-arg PAIR
# '--disable-gpu', '--in-process-gpu' as the exe's first app
# arguments. Run 12 proved no-flag FATALs (Chromium's GPU
# process, gpu_data_manager_impl_private.cc:389,
# error_code=18, ~1.2 s after start); run 13 proved
# '--disable-gpu' ALONE still FATALs the same way on this
# Chromium generation — '--in-process-gpu' removes the
# gpu_process_host child entirely (see 2050-fix-round-1.md).
# This script spawns NO packaged exe directly (legs are node
# invocations; leg (i) is module-level node by recorded
# reason), so the pair lives in exactly one place — pin BOTH
# flags here so a launcher "cleanup" fails this gate before
# any leg runs.
$hostLegSrc = Get-Content (Join-Path $tools 'harness2050-host-leg.cjs') -Raw
if ($hostLegSrc -notmatch '--disable-gpu' -or $hostLegSrc -notmatch '--in-process-gpu') {
    throw 'tier-(b) fix 6+7 FAILED: the shared launcher no longer passes the GPU launch-arg pair (--disable-gpu + --in-process-gpu) to the packaged host (run-12/run-13 GPU FATAL would return)'
}

function Invoke-LegNode([string]$Script, [string[]]$LegArgs) {
    & node (Join-Path $tools $Script) @LegArgs
    if ($LASTEXITCODE -ne 0) { throw "tier-(b) leg FAILED: $Script (exit $LASTEXITCODE)" }
}

# (i) Job Object proof against the real kernel32 path: a host
# spawns a sleeper child through proc-manager + the real job
# backend; the host is killed; the child must die.
# FIX ROUND 1 (B-6): this leg STAYS module-level, by reason:
# its subject is the kernel32 Job Object primitive itself
# (foundation §D's shape), and the packaged-host version of
# the same claim is leg (viii)'s parent-death proof plus the
# startup probe (W-1). Recorded in 2050-fix-round-1.md.
function Leg-JobObject {
    Write-Host 'tier-(b) leg (i): Job Object (real kernel32)'
    Invoke-LegNode 'harness2050-jobobject-leg.cjs' @()
}

# (ii) Lantern dir-repair at the REAL %ProgramData%\Lantern
# with a fabricated untrusted owner SID (the lanternd-poison
# precedent, 2048): the dir is created, a marker file with
# private-server-shaped contents is seeded, the owner is set
# to the fabricated SID S-1-5-21-3623811015-3361044348-30300820-1001,
# then lantern-manager's prepare must REPAIR it (owner
# read-back asserted by the manager; the repair line must
# appear in the host log) with the seeded contents untouched.
function Leg-LanternRepair {
    Write-Host 'tier-(b) leg (ii): Lantern dir-repair at the real %ProgramData%\Lantern (fabricated owner)'
    $dir = Join-Path $env:ProgramData 'Lantern'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $marker = Join-Path $dir 'harness2050-seed.txt'
    'private-server-shaped seed — must survive byte-for-byte' | Set-Content $marker -Encoding utf8
    $before = (Get-FileHash $marker -Algorithm SHA256).Hash
    $fabricated = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-21-3623811015-3361044348-30300820-1001')
    $acl = Get-Acl $dir
    $acl.SetOwner($fabricated)
    Set-Acl -Path $dir -AclObject $acl
    $ownerNow = (Get-Acl $dir).Owner
    Write-Host "tier-(b) leg (ii): fabricated owner set (Get-Acl reports: $ownerNow)"
    # FIX ROUND 2 (W-f): the host log is append-only — record
    # its length BEFORE the leg runs and scope the REPAIRED
    # search to content written after this offset, so a stale
    # line from an earlier run can never false-pass.
    $logFile = Join-Path $env:ProgramData 'Ralysnd Ember\service.log'
    $logOffset = 0
    if (Test-Path $logFile) { $logOffset = (Get-Content $logFile -Raw).Length }
    Invoke-LegNode 'harness2050-lantern-leg.cjs' @('prepare', $InstallRoot)
    $after = (Get-FileHash $marker -Algorithm SHA256).Hash
    if ($after -ne $before) { throw 'tier-(b) leg (ii) FAILED: seeded contents changed across the repair (contents fence)' }
    $logText = Get-Content $logFile -Raw
    if ($logText.Length -gt $logOffset) { $logText = $logText.Substring($logOffset) } else { $logText = '' }
    if ($logText -notmatch 'ownership REPAIRED') { throw 'tier-(b) leg (ii) FAILED: no ownership REPAIRED line in the host log since this leg started' }
    Remove-Item $marker -Force -ErrorAction SilentlyContinue
}

# (iii) Lantern h2c transport: the host's lantern-manager must
# complete an authenticated GET /vpn/status against the real
# lanternd. This answers the identification-level question
# (WS-C): if it fails on the runner, that is a REAL finding —
# this leg throws, it does not route around it.
function Leg-LanternH2C {
    Write-Host 'tier-(b) leg (iii): Lantern h2c transport against the real lanternd'
    Invoke-LegNode 'harness2050-lantern-leg.cjs' @('call', $InstallRoot)
}

# (iv) TUN session against the real bridge + FirefoxVPNTun:
# session UP, counters present, DOWN clean. (The node leg
# also carries leg (vi)'s live GetIfEntry2 read while the
# session is up; Leg-GetIfEntry2 below asserts the leg ran
# as one pipeline — the two share the session by design.)
function Leg-TunSession {
    Write-Host 'tier-(b) leg (iv): TUN session (real bridge + FirefoxVPNTun)'
    Invoke-LegNode 'harness2050-tun-leg.cjs' @($InstallRoot, '10808')
}

# (vi) GetIfEntry2 live read sanity: adapter counters return
# numbers for a live TUN session. Executed inside the TUN
# leg's live session (harness2050-tun-leg.cjs, leg (vi)
# section) — a separate session here would race the TUN
# leg's own session for the single capture slot, so this
# function verifies the TUN leg carried it (source pin) and
# the pipeline order above guarantees it ran.
function Leg-GetIfEntry2 {
    Write-Host 'tier-(b) leg (vi): GetIfEntry2 live read (inside the TUN session leg)'
    $tunLeg = Get-Content (Join-Path $tools 'harness2050-tun-leg.cjs') -Raw
    if ($tunLeg -notmatch 'win32AdapterBytes' -or $tunLeg -notmatch 'GetIfEntry2') {
        throw 'tier-(b) leg (vi) FAILED: the TUN leg no longer carries the GetIfEntry2 live read'
    }
    Write-Host 'tier-(b) leg (vi): carried by the TUN session leg (single capture slot — one session, both proofs)'
}

# (viii) Mozilla parent-death on the packaged build (S2.2
# checklist item 2): kill the host, the core must not outlive
# it; the core's own polite-stop log signature decides whether
# the parent-death WATCH itself is proven or the Job Object
# confound stands (fix round 1, B-6; fix round 2, W-c).
function Leg-MozillaParentDeath {
    Write-Host 'tier-(b) leg (viii): Mozilla parent-death (packaged host)'
    Invoke-LegNode 'harness2050-mozilla-leg.cjs' @($InstallRoot)
}

# (ix) R-35 successor: a >=6 s deliberate main-thread block on
# the packaged host; manager calls issued during it resolve
# only after it clears (fix round 1, B-4).
function Leg-R35BlockedMain {
    Write-Host 'tier-(b) leg (ix): R-35 blocked-main-thread proof (packaged host)'
    Invoke-LegNode 'harness2050-r35-leg.cjs' @($InstallRoot)
}

# (xii) BUILD 2052 (W5): the shell<->core Mozilla sign-in
# contract against the REAL shipped firefox-vpn-core.exe —
# the shell's own MozillaController drives sign-in start /
# poll / code-answer / cancel / locations / ping as far as a
# live account is not required; token + JSON-body disciplines
# pinned against the core.
function Leg-MozillaContract2052 {
    Write-Host 'tier-(b) leg (xii): Mozilla shell<->core contract (BUILD 2052 W5, real core)'
    Invoke-LegNode 'harness2052-mozilla-contract-leg.cjs' @($InstallRoot)
}

# (xiv) BUILD 2053 (M5): the Mozilla account-store rescue —
# a seeded old-shape store must be SEEN by the real shipped
# core after the migration copy (accounts>=1 where the fresh
# dir booted accounts=0), and a destination with its own
# store is never overwritten.
function Leg-MozillaStore2053 {
    Write-Host 'tier-(b) leg (xiv): Mozilla account-store migration (BUILD 2053 M5, real core, seeded store)'
    Invoke-LegNode 'harness2053-mozilla-store-leg.cjs' @($InstallRoot)
}

# (xvi) BUILD 2054: the Mozilla acceptance legs against the
# REAL shipped core + REAL TUN — the StatusView proof fields,
# the shell's ping against the real handler, the traffic-proof
# verdict failing honestly with no account, and the F3 routing
# discriminator (app-exe exemption direct vs captured).
function Leg-Mozilla2054 {
    Write-Host 'tier-(b) leg (xvi): Mozilla acceptance (BUILD 2054, real core + real TUN routing)'
    Invoke-LegNode 'harness2054-mozilla-leg.cjs' @($InstallRoot)
}

# (xvii) BUILD 2055: the 2055 contracts against the real
# shipped binaries — the core's ping refusal naming the pass
# state (WS1), the killswitch helper's arm/state/disarm
# round-trip against real WFP (WS3), and the host service.log's
# scrubbed proc.start shape (WS4). The DACL half of WS4 is
# asserted here in PowerShell (Get-Acl is native): the log dir
# and service.log carry a PROTECTED DACL whose only trustees
# are SYSTEM, Administrators and the owner side. The finally
# disarms belt-and-braces: a leg that died mid-arm must never
# leave the runner behind armed WFP rules.
function Leg-2055 {
    Write-Host 'tier-(b) leg (xvii): 2055 contracts (BUILD 2055, real core + real WFP + real service.log)'
    $ksExe = Join-Path $InstallRoot 'core\ember-killswitch.exe'
    try {
        Invoke-LegNode 'harness2055-leg.cjs' @($InstallRoot)
    } finally {
        if (Test-Path $ksExe) { & $ksExe disarm 2>$null | Out-Null }
    }
    $logDir = Join-Path $env:ProgramData 'Ralysnd Ember'
    foreach ($p in @($logDir, (Join-Path $logDir 'service.log'))) {
        $acl = Get-Acl $p
        if (-not $acl.AreAccessRulesProtected) { throw "tier-(b) leg (xvii) FAILED: DACL not protected on $p" }
        foreach ($ace in $acl.Access) {
            $id = $ace.IdentityReference.Value
            if ($id -notin @('NT AUTHORITY\SYSTEM', 'BUILTIN\Administrators', 'OWNER RIGHTS', $acl.Owner)) {
                throw "tier-(b) leg (xvii) FAILED: unexpected DACL trustee $id on $p"
            }
        }
    }
    Write-Host 'tier-(b) leg (xvii): service.log DACL protected with the contracted trustees'
}

Leg-JobObject
Leg-LanternRepair
Leg-LanternH2C
Leg-TunSession
Leg-GetIfEntry2
Leg-MozillaParentDeath
Leg-R35BlockedMain
Leg-MozillaContract2052
Leg-MozillaStore2053
Leg-Mozilla2054
Leg-2055
Write-Host 'tier-(b): all real-machine legs PASS'
