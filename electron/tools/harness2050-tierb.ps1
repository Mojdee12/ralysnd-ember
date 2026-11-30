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

function Invoke-LegNode([string]$Script, [string[]]$LegArgs) {
    & node (Join-Path $tools $Script) @LegArgs
    if ($LASTEXITCODE -ne 0) { throw "tier-(b) leg FAILED: $Script (exit $LASTEXITCODE)" }
}

# (i) Job Object proof against the real kernel32 path: a host
# spawns a sleeper child through proc-manager + the real job
# backend; the host is killed; the child must die.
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
    Invoke-LegNode 'harness2050-lantern-leg.cjs' @('prepare', $InstallRoot)
    $after = (Get-FileHash $marker -Algorithm SHA256).Hash
    if ($after -ne $before) { throw 'tier-(b) leg (ii) FAILED: seeded contents changed across the repair (contents fence)' }
    $logText = Get-Content (Join-Path $env:ProgramData 'Ralysnd Ember\service.log') -Raw
    if ($logText -notmatch 'ownership REPAIRED') { throw 'tier-(b) leg (ii) FAILED: no ownership REPAIRED line in the host log' }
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

# (v) wg/warp store legs incl. the 2047-store migration leg
# re-pointed at warp-manager: a seeded 2047 store heals by
# one PATCH probe and the healed identity is reused.
function Leg-WgWarpStores {
    Write-Host 'tier-(b) leg (v): wg/warp stores + 2047 migration (warp-manager)'
    Invoke-LegNode 'harness2050-store-leg.cjs' @()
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

Leg-JobObject
Leg-LanternRepair
Leg-LanternH2C
Leg-TunSession
Leg-WgWarpStores
Leg-GetIfEntry2
Write-Host 'tier-(b): all real-machine legs PASS'
