# Fetches the pinned third-party sidecars of the Windows build into
# tools\sidecars\, from where scripts\build-windows.ps1 copies them
# into the built app (app folder\xray\):
#
#   xray.exe     The PATCHED Xray-core (patterniha fork — dialMode /
#                Finalmask / +one, the same core Android ships),
#                built here from the pinned source archive. (Through
#                2.1.0 this fetched the STOCK XTLS release; the
#                phone's anti-filter features silently no-opped
#                against it, so the 2.2.0 parity port builds the
#                fork instead.)
#   geoip.dat    from the XTLS release zip (the core finds them next
#   geosite.dat  to the config it runs, in its working folder; the
#                app also installs its own copies into the data
#                folder, these are the fallback)
#   wintun.dll   Wintun 0.14.1 (amd64), the Microsoft-signed driver
#                DLL from the official Wintun distribution — the
#                only supported way of distributing it (wintun.net);
#                xray.exe loads it from its own folder when a TUN
#                interface is created (PLAN.md §3/§6)
#
# Pinned versions (bump deliberately, with the hashes):
#   patterniha/xray-core @ 6de03d0cd7fd487ba9744d0e6cb8ead686a0e7ca
#     (= patterniha release v26.12.8, published 2026-12-09, the
#     latest release at BUILD 2063 K-1; dialMode/Finalmask/+one.
#     Supersedes 12fd84e = v26.11.1-base. CONFIG-SHAPE DELTA the
#     builder now emits: flat outbound settings (nested
#     vnext/servers REMOVED), h2/http + quic transports REMOVED,
#     allowInsecure=true REMOVED, kcp header/seed ignored
#     (mkcp-legacy finalmask) — all proven against the v26.12.8
#     binary + source, see build2063-wd-log.md)
#     https://github.com/patterniha/Xray-core/archive/6de03d0.zip
#     SHA-256 eb299e4237c393d7a643de088d120b4ed6fd0c1341889403399207b1977b552e
#     (GitHub's archive of the commit, hashed 2026-12-11; built
#     with the ambient Go — CI pins go 1.27.2 via core/go.mod,
#     the fork's go.mod asks for go 1.27)
#   patterniha v26.12.8 release zip — GEO DATA ONLY (geoip/geosite,
#     same release as the core, so geo data cannot lag the pin)
#     https://github.com/patterniha/Xray-core/releases/download/v26.12.8/Xray-windows-64.zip
#     SHA-256 c0d2d605b91e4b1ce0c88416303e8725e7bc36caf7309ca23a5ab8ced4e5f639
#     (matches the release's own Xray-windows-64.zip.dgst,
#     verified 2026-12-11)
#   Wintun 0.14.1
#     https://www.wintun.net/builds/wintun-0.14.1.zip
#     SHA-256 07c256185d6ee3652e09fa55c0b673e2624b565e02c4b9091c79ca7d2f24ef51
#     (wintun.net; the same hash Xray's own release pipeline pins)
#
# Full-parity sidecars (2.2.0+2040 — the SubprocessCore helper
# family Android drives through SubprocessCore.kt; on Windows
# subprocess_windows.dart drives the same binaries):
#   sing-box v1.14.4 official windows-amd64 zip (TUIC / Snell /
#     NaiveProxy / ShadowTLS / Tailscale / OpenConnect — the
#     exact release Android's libsingbox.so comes from)
#     https://github.com/SagerNet/sing-box/releases/download/v1.14.4/sing-box-1.14.4-windows-amd64.zip
#     SHA-256 99185d75d314a07dbba4a130c8ad986cbeb629a07927975636b341ca61f991df
#     (hashed 2026-11-27 from the official release)
#   hiddify-sing-box @ 1614c5edb52dd44a4cc079201ba1e790fdfad8a0
#     (the Sudoku engine: Android's libsudokubox.so source,
#     built here with the with_sudoku tag per
#     engines/sudokubox/PROVENANCE.md; CGO off, as the recipe's
#     own host build proved)
#     https://github.com/hiddify/hiddify-sing-box/archive/1614c5ed.zip
#     SHA-256 667e69f52e192e513d199822c1584b34ad77b91eccecc5e020a17e19d1ec6569
#     (GitHub's archive of the commit, hashed 2026-11-27)
#   mieru v3.39.0 official windows-amd64 zip (the exact release
#     Android's libmieru.so comes from)
#     https://github.com/enfein/mieru/releases/download/v3.39.0/mieru_3.39.0_windows_amd64.zip
#     SHA-256 e753d403d0e0b684df47441c2e3f648c4d3b2b7075d2035fc7dd1cb2a1d7c35b
#     (matches the release's own .sha256.txt, checked 2026-11-27)
#   dnscrypt-proxy 2.1.20 official win64 zip (the exact release
#     Android's libdnscrypt.so comes from)
#     https://github.com/DNSCrypt/dnscrypt-proxy/releases/download/2.1.20/dnscrypt-proxy-win64-2.1.20.zip
#     SHA-256 9e498cb9bdbae57756db19ce516362ac307e9340a6996214964cfcc7c489abc3
#     (hashed 2026-11-27 from the official release)
#   wstunnel v11.1.0 official windows-amd64 tar.gz (the exact
#     release Android's libwstunnel.so comes from)
#     https://github.com/erebe/wstunnel/releases/download/v11.1.0/wstunnel_11.1.0_windows_amd64.tar.gz
#     SHA-256 b271d076fbba92fe3d8c9b7612bf17f4ac905d68614a6c40debd73107883d75e
#     (matches the release's checksums.txt, checked 2026-11-27)
#   dnstt @ 17aa1fed864cd5493e3d09a14df1b8b5cc1df123 (Mygod
#     mirror of David Fifield's dnstt — Android's libdnstt.so
#     source per engines/dnstt/BUILD-RECIPE.md; the client is
#     pure Go, built here with the ambient Go, CGO off; the
#     Windows cross-build of this exact tree is proven)
#     https://github.com/Mygod/dnstt/archive/17aa1fe.zip
#     SHA-256 d3ef9b061438a5fcfe23e028428ffcb18f9fcf969f17299a524ea4bc7ad29053
#     (GitHub's archive of the commit, hashed 2026-11-27)
#   olcrtc @ f3ad8fb7c0d0fa981423f83269526fa94077c23d
#     (openlibrecommunity/olcrtc master snapshot — Android's
#     libolcrtc.so source per engines/olcrtc/PROVENANCE.md;
#     built here with the ambient Go and the recipe's
#     -checklinkname=0; the Windows cross-build of this exact
#     tree is proven)
#     https://github.com/openlibrecommunity/olcrtc/archive/f3ad8fb.zip
#     SHA-256 2773a64637bcb91c95cbfc1a9ead47f231edc12314ae7f747e74aeb0994f4e83
#     (GitHub's archive of the commit, hashed 2026-11-27)
#   radiance (Lantern) @ e28b97171b177fda824f06644c45a4c73df7782b
#     (the pin Lantern v10.0.5-beta.1's go.mod carries —
#     the daemon, built here FULL-VPN with radiance's own
#     tag set under its declared Go 1.26.10 toolchain; see
#     the build block for the recipe and the proof)
#     https://github.com/getlantern/radiance/archive/e28b97171b177fda824f06644c45a4c73df7782b.zip
#     SHA-256 831f4190419979a0bab356c5d7acaa907dc638ba57ef228d6b49c9667fe2a4bf
#     (GitHub's archive of the commit, hashed 2026-11-28)
#   ByeDPI (ciadpi) @ e2684772fbda45f2ff4fc220922a010370534216
#     ("Fix Windows build", post-v0.17.3 — Android's
#     libzapret.so source per engines/byedpi/PROVENANCE.md;
#     built here with the provisioned mingw-w64 below via the
#     upstream Makefile's windows target)
#     https://github.com/hufrea/ByeDPI/archive/e2684772.zip
#     SHA-256 4e0821f55cb7c8010fd7021589764c3935550e7467c80ae94243728566e7eb19
#     (GitHub's archive of the commit, hashed 2026-11-27)
#
# Provisioned toolchains (the ciadpi build stopped
# depending on the runner's own mingw layout — the
# 2.2.0 CI runs proved that layout cannot complete it):
#   winlibs mingw-w64 (GCC 16.2.0, x86_64 posix-seh msvcrt)
#     https://github.com/brechtsanders/winlibs_mingw/releases/download/16.2.0posix-23.1.3-14.0.0-msvcrt-r3/winlibs-x86_64-posix-seh-gcc-16.2.0-mingw-w64msvcrt-14.0.0-r3.zip
#     SHA-256 62af32ea58acdea1318ea5dd8eb7017eaee694dd40b269d52a59c769dcfefb82
#     (matches the release's own .sha256, checked 2026-11-27)
#   NASM 2.16.03 win64 (BoringSSL's assembler)
#     https://www.nasm.us/pub/nasm/releasebuilds/2.16.03/win64/nasm-2.16.03-win64.zip
#     SHA-256 3ee4782247bcb874378d02f7eab4e294a84d3d15f3f6ee2de2f47a46aa7226e6
#     (complete-download verified against the server's
#     Content-Length + archive test, 2026-11-27)
#
# Every download is hash-checked before anything is unpacked; a
# mismatch stops the build. Re-running replaces the sidecars.
#Requires -Version 7
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$dest = Join-Path $root 'tools\sidecars\xray'
$singboxDest = Join-Path $root 'tools\sidecars\singbox'
$sudokuDest = Join-Path $root 'tools\sidecars\sudokubox'
$zapretDest = Join-Path $root 'tools\sidecars\zapret'
$mieruDest = Join-Path $root 'tools\sidecars\mieru'
$dnscryptDest = Join-Path $root 'tools\sidecars\dnscrypt'
$dnsttDest = Join-Path $root 'tools\sidecars\dnstt'
$wstunnelDest = Join-Path $root 'tools\sidecars\wstunnel'
$olcrtcDest = Join-Path $root 'tools\sidecars\olcrtc'
$lanternDest = Join-Path $root 'tools\sidecars\lantern'
$coreDest = Join-Path $root 'tools\sidecars\core'
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) "ember-sidecars-$PID"
New-Item -ItemType Directory -Force $tmp | Out-Null

function Get-Verified([string]$Url, [string]$Sha256, [string]$OutFile) {
    Write-Host "Fetching $Url"
    Invoke-WebRequest -Uri $Url -OutFile $OutFile
    $actual = (Get-FileHash -Algorithm SHA256 $OutFile).Hash.ToLower()
    if ($actual -ne $Sha256) {
        throw "SHA-256 mismatch for $Url`n  expected $Sha256`n  actual   $actual"
    }
}

try {
    $xrayZip = Join-Path $tmp 'Xray-windows-64.zip'
    Get-Verified `
        'https://github.com/patterniha/Xray-core/releases/download/v26.12.8/Xray-windows-64.zip' `
        'c0d2d605b91e4b1ce0c88416303e8725e7bc36caf7309ca23a5ab8ced4e5f639' `
        $xrayZip
    $xrayDir = Join-Path $tmp 'xray'
    Expand-Archive -Path $xrayZip -DestinationPath $xrayDir -Force

    $wintunZip = Join-Path $tmp 'wintun-0.14.1.zip'
    Get-Verified `
        'https://www.wintun.net/builds/wintun-0.14.1.zip' `
        '07c256185d6ee3652e09fa55c0b673e2624b565e02c4b9091c79ca7d2f24ef51' `
        $wintunZip
    $wintunDir = Join-Path $tmp 'wintun'
    Expand-Archive -Path $wintunZip -DestinationPath $wintunDir -Force

    New-Item -ItemType Directory -Force $dest | Out-Null
    Copy-Item (Join-Path $xrayDir 'geoip.dat') $dest -Force
    Copy-Item (Join-Path $xrayDir 'geosite.dat') $dest -Force
    Copy-Item (Join-Path $wintunDir 'wintun\bin\amd64\wintun.dll') $dest -Force

    # wintun.dll in the core folder too: build-windows.ps1
    # copies tools\sidecars\core into the app's core\ folder
    # (the same pattern as the lantern copy further below).
    New-Item -ItemType Directory -Force $coreDest | Out-Null
    Copy-Item (Join-Path $wintunDir 'wintun\bin\amd64\wintun.dll') $coreDest -Force

    # The patched xray.exe: verify the fork's source archive, then
    # build it with the ambient Go (the workflow pins go 1.27.2
    # via core/go.mod; the fork's go.mod asks for go 1.27).
    $forkZip = Join-Path $tmp 'xray-core-patterniha.zip'
    Get-Verified `
        'https://github.com/patterniha/Xray-core/archive/6de03d0.zip' `
        'eb299e4237c393d7a643de088d120b4ed6fd0c1341889403399207b1977b552e' `
        $forkZip
    $forkDir = Join-Path $tmp 'xray-fork'
    Expand-Archive -Path $forkZip -DestinationPath $forkDir -Force
    $forkSrc = Join-Path $forkDir 'Xray-core-6de03d0cd7fd487ba9744d0e6cb8ead686a0e7ca'
    Push-Location $forkSrc
    try {
        $env:GOOS = 'windows'
        $env:GOARCH = 'amd64'
        $env:CGO_ENABLED = '0'
        & go build -trimpath -ldflags '-s -w' -o (Join-Path $dest 'xray.exe') ./main
        if ($LASTEXITCODE -ne 0) { throw 'patched xray-core build failed' }
    } finally {
        Pop-Location
        Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED -ErrorAction SilentlyContinue
    }

    # Provisioned toolchains for the native build below
    # (ciadpi's C): the runner's own mingw layout could not
    # complete it in the 2.2.0 CI runs, so the script now
    # downloads its own pinned winlibs mingw-w64 + NASM and
    # puts them on PATH. A provisioning failure is a loud
    # warning, not a pipeline kill — the ambient hunt below
    # may still find a usable toolchain; ciadpi keeps its
    # warn-and-continue contract.
    $provisionedMingwBin = $null
    try {
        $winlibsZip = Join-Path $tmp 'winlibs.zip'
        Get-Verified `
            'https://github.com/brechtsanders/winlibs_mingw/releases/download/16.2.0posix-23.1.3-14.0.0-msvcrt-r3/winlibs-x86_64-posix-seh-gcc-16.2.0-mingw-w64msvcrt-14.0.0-r3.zip' `
            '62af32ea58acdea1318ea5dd8eb7017eaee694dd40b269d52a59c769dcfefb82' `
            $winlibsZip
        $winlibsDir = Join-Path $tmp 'winlibs'
        Expand-Archive -Path $winlibsZip -DestinationPath $winlibsDir -Force
        $candidateBin = Join-Path $winlibsDir 'mingw64\bin'
        if ((Test-Path (Join-Path $candidateBin 'x86_64-w64-mingw32-gcc.exe')) -and
            (Test-Path (Join-Path $candidateBin 'x86_64-w64-mingw32-g++.exe'))) {
            $provisionedMingwBin = $candidateBin
        }
        $nasmZip = Join-Path $tmp 'nasm.zip'
        Get-Verified `
            'https://www.nasm.us/pub/nasm/releasebuilds/2.16.03/win64/nasm-2.16.03-win64.zip' `
            '3ee4782247bcb874378d02f7eab4e294a84d3d15f3f6ee2de2f47a46aa7226e6' `
            $nasmZip
        $nasmDir = Join-Path $tmp 'nasm'
        Expand-Archive -Path $nasmZip -DestinationPath $nasmDir -Force
        $nasmBin = Get-ChildItem $nasmDir -Recurse -Filter 'nasm.exe' |
            Select-Object -First 1 -ExpandProperty DirectoryName
        $env:PATH = "$provisionedMingwBin;$nasmBin;$env:PATH"
        Write-Host "Provisioned toolchain: mingw at $provisionedMingwBin, NASM at $nasmBin"
    } catch {
        Write-Warning "Toolchain provisioning failed ($($_.Exception.Message)) — the ciadpi build will warn and skip."
    }

    # sing-box.exe (+ libcronet.dll, which its naive/ccm
    # outbounds load from the same folder): the official
    # v1.14.4 windows-amd64 release.
    $singboxZip = Join-Path $tmp 'sing-box-windows.zip'
    Get-Verified `
        'https://github.com/SagerNet/sing-box/releases/download/v1.14.4/sing-box-1.14.4-windows-amd64.zip' `
        '99185d75d314a07dbba4a130c8ad986cbeb629a07927975636b341ca61f991df' `
        $singboxZip
    $singboxDir = Join-Path $tmp 'sing-box'
    Expand-Archive -Path $singboxZip -DestinationPath $singboxDir -Force
    New-Item -ItemType Directory -Force $singboxDest | Out-Null
    Copy-Item (Join-Path $singboxDir 'sing-box-1.14.4-windows-amd64\sing-box.exe') $singboxDest -Force
    Copy-Item (Join-Path $singboxDir 'sing-box-1.14.4-windows-amd64\libcronet.dll') $singboxDest -Force

    # sudokubox.exe: the hiddify-sing-box fork built with the
    # sudoku tag (engines/sudokubox/PROVENANCE.md recipe,
    # CGO off as its host proof ran). A build failure warns:
    # Sudoku profiles then report their engine unavailable.
    # The source comes from a GIT CLONE, not the archive zip:
    # the fork's go.mod replaces psiphon-tls with
    # ./replace/psiphon-tls, a directory GitHub's archive of
    # this commit does not carry (proven 2026-11-27 — the
    # archive build dies on the missing replace path). The
    # clone is pinned to the same commit; -mod=mod lets the
    # build complete the fork's go.sum for Windows-only deps
    # (winipcfg) inside the scratch tree.
    $sudokuSrc = Join-Path $tmp 'sudoku\hiddify-sing-box'
    New-Item -ItemType Directory -Force (Join-Path $tmp 'sudoku') | Out-Null
    # SCAN 2048 (F-11): every step of this clone is exit-code
    # checked and the result is HEAD-verified against the pin
    # — every other source in this script is hash-verified;
    # this one silently was not.
    $sudokuPin = '1614c5edb52dd44a4cc079201ba1e790fdfad8a0'
    & git clone --quiet https://github.com/hiddify/hiddify-sing-box.git $sudokuSrc
    if ($LASTEXITCODE -ne 0) { throw 'sudokubox source clone failed (SCAN 2048 F-11)' }
    & git -C $sudokuSrc checkout --quiet $sudokuPin
    if ($LASTEXITCODE -ne 0) { throw "sudokubox checkout of pin $sudokuPin failed (SCAN 2048 F-11)" }
    # The fork's replace/ tree is git SUBMODULES
    # (hiddify/psiphon-tls and friends) — a plain clone
    # leaves them empty and the build dies reading
    # replace/psiphon-tls/go.mod (CI run 46055590275).
    & git -C $sudokuSrc submodule update --init --recursive --quiet
    if ($LASTEXITCODE -ne 0) { throw 'sudokubox submodule update failed (SCAN 2048 F-11)' }
    $sudokuHead = (& git -C $sudokuSrc rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0 -or $sudokuHead -ne $sudokuPin) {
        throw "sudokubox HEAD verification failed: expected pin $sudokuPin, got $sudokuHead (SCAN 2048 F-11)"
    }
    New-Item -ItemType Directory -Force $sudokuDest | Out-Null
    Push-Location $sudokuSrc
    try {
        $env:GOOS = 'windows'
        $env:GOARCH = 'amd64'
        $env:CGO_ENABLED = '0'
        $env:GOFLAGS = '-mod=mod'
        & go build -trimpath -tags 'with_utls badlinkname tfogo_checklinkname0 with_sudoku' `
            -ldflags '-s -w -checklinkname=0 -X github.com/sagernet/sing-box/constant.Version=1614c5e' `
            -o (Join-Path $sudokuDest 'sudokubox.exe') ./cmd/sing-box
        if ($LASTEXITCODE -ne 0) {
            Write-Warning 'sudokubox build failed on this machine — Sudoku profiles will report their engine unavailable in this package.'
        }
    } finally {
        Pop-Location
        Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED, Env:GOFLAGS -ErrorAction SilentlyContinue
    }

    # mieru.exe: the official v3.39.0 windows-amd64 release.
    $mieruZip = Join-Path $tmp 'mieru-windows.zip'
    Get-Verified `
        'https://github.com/enfein/mieru/releases/download/v3.39.0/mieru_3.39.0_windows_amd64.zip' `
        'e753d403d0e0b684df47441c2e3f648c4d3b2b7075d2035fc7dd1cb2a1d7c35b' `
        $mieruZip
    $mieruDir = Join-Path $tmp 'mieru'
    Expand-Archive -Path $mieruZip -DestinationPath $mieruDir -Force
    New-Item -ItemType Directory -Force $mieruDest | Out-Null
    Copy-Item (Join-Path $mieruDir 'mieru.exe') $mieruDest -Force

    # dnscrypt-proxy.exe: the official 2.1.20 win64 release.
    $dnscryptZip = Join-Path $tmp 'dnscrypt-win64.zip'
    Get-Verified `
        'https://github.com/DNSCrypt/dnscrypt-proxy/releases/download/2.1.20/dnscrypt-proxy-win64-2.1.20.zip' `
        '9e498cb9bdbae57756db19ce516362ac307e9340a6996214964cfcc7c489abc3' `
        $dnscryptZip
    $dnscryptDir = Join-Path $tmp 'dnscrypt'
    Expand-Archive -Path $dnscryptZip -DestinationPath $dnscryptDir -Force
    New-Item -ItemType Directory -Force $dnscryptDest | Out-Null
    Copy-Item (Join-Path $dnscryptDir 'win64\dnscrypt-proxy.exe') $dnscryptDest -Force

    # wstunnel.exe: the official v11.1.0 windows-amd64
    # release (a tar.gz — bsdtar, in-box on Windows 10+).
    $wstunnelTar = Join-Path $tmp 'wstunnel-windows.tar.gz'
    Get-Verified `
        'https://github.com/erebe/wstunnel/releases/download/v11.1.0/wstunnel_11.1.0_windows_amd64.tar.gz' `
        'b271d076fbba92fe3d8c9b7612bf17f4ac905d68614a6c40debd73107883d75e' `
        $wstunnelTar
    $wstunnelDir = Join-Path $tmp 'wstunnel'
    New-Item -ItemType Directory -Force $wstunnelDir | Out-Null
    & tar -xzf $wstunnelTar -C $wstunnelDir
    if ($LASTEXITCODE -ne 0) { throw 'wstunnel archive extraction failed' }
    New-Item -ItemType Directory -Force $wstunnelDest | Out-Null
    Copy-Item (Join-Path $wstunnelDir 'wstunnel.exe') $wstunnelDest -Force
    # BUILD 2052 (W1, second conviction from the new dep audit):
    # the official wstunnel.exe is an MSVC-built binary that
    # imports VCRUNTIME140.dll, which was never bundled — the
    # same cannot-start class as aether's libstdc++ (masked on
    # machines that happen to have the VC++ redistributable).
    # Bundle the redistributable runtime beside the exe; the
    # build machine's System32 copy IS the redistributable file.
    # Fail the fetch if it is absent — never ship a sidecar
    # that cannot start on a clean machine.
    $vcrt = Join-Path $env:SystemRoot 'System32\vcruntime140.dll'
    if (-not (Test-Path $vcrt)) { throw 'wstunnel runtime DLL vcruntime140.dll not found in System32 — wstunnel.exe would die with STATUS_DLL_NOT_FOUND on a clean machine (BUILD 2052 W1)' }
    Copy-Item $vcrt $wstunnelDest -Force
    Write-Host 'wstunnel runtime bundled: vcruntime140.dll'
    $vcrt1 = Join-Path $env:SystemRoot 'System32\vcruntime140_1.dll'
    if (Test-Path $vcrt1) { Copy-Item $vcrt1 $wstunnelDest -Force; Write-Host 'wstunnel runtime bundled: vcruntime140_1.dll' }

    # dnstt-client.exe: built from the pinned source with
    # the ambient Go (pure Go client, CGO off).
    $dnsttZip = Join-Path $tmp 'dnstt-src.zip'
    Get-Verified `
        'https://github.com/Mygod/dnstt/archive/17aa1fe.zip' `
        'd3ef9b061438a5fcfe23e028428ffcb18f9fcf969f17299a524ea4bc7ad29053' `
        $dnsttZip
    $dnsttDir = Join-Path $tmp 'dnstt'
    Expand-Archive -Path $dnsttZip -DestinationPath $dnsttDir -Force
    $dnsttSrc = Join-Path $dnsttDir 'dnstt-17aa1fed864cd5493e3d09a14df1b8b5cc1df123\dnstt-client'
    New-Item -ItemType Directory -Force $dnsttDest | Out-Null
    Push-Location $dnsttSrc
    try {
        $env:GOOS = 'windows'
        $env:GOARCH = 'amd64'
        $env:CGO_ENABLED = '0'
        & go build -trimpath -ldflags '-s -w' -o (Join-Path $dnsttDest 'dnstt-client.exe') .
        if ($LASTEXITCODE -ne 0) { throw 'dnstt-client build failed' }
    } finally {
        Pop-Location
        Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED -ErrorAction SilentlyContinue
    }

    # olcrtc.exe: built from the pinned snapshot with the
    # ambient Go and the recipe's -checklinkname=0
    # (engines/olcrtc/PROVENANCE.md).
    $olcrtcZip = Join-Path $tmp 'olcrtc-src.zip'
    Get-Verified `
        'https://github.com/openlibrecommunity/olcrtc/archive/f3ad8fb.zip' `
        '2773a64637bcb91c95cbfc1a9ead47f231edc12314ae7f747e74aeb0994f4e83' `
        $olcrtcZip
    $olcrtcDir = Join-Path $tmp 'olcrtc'
    Expand-Archive -Path $olcrtcZip -DestinationPath $olcrtcDir -Force
    $olcrtcSrc = Join-Path $olcrtcDir 'olcrtc-f3ad8fb7c0d0fa981423f83269526fa94077c23d'
    New-Item -ItemType Directory -Force $olcrtcDest | Out-Null
    Push-Location $olcrtcSrc
    try {
        $env:GOOS = 'windows'
        $env:GOARCH = 'amd64'
        $env:CGO_ENABLED = '0'
        & go build -p 2 -trimpath -ldflags '-s -w -checklinkname=0' -o (Join-Path $olcrtcDest 'olcrtc.exe') ./cmd/olcrtc
        if ($LASTEXITCODE -ne 0) { throw 'olcrtc build failed' }
    } finally {
        Pop-Location
        Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED -ErrorAction SilentlyContinue
    }

    # lanternd.exe (the Lantern engine, service rebuild):
    # the radiance daemon at the pin Lantern v10.0.5-beta.1
    # itself carries (its go.mod: radiance
    # e28b97171b177fda824f06644c45a4c73df7782b), built
    # FULL-VPN — radiance's own daemon tag set, NO `novpn`:
    # radiance owns its TUN (sing-tun + Wintun) and serves
    # its control API on its named pipe; the Ember service
    # supervises it (with _LANTERND_CHILD=1) and is the
    # pipe's only caller. The 2040 novpn build +
    # lantern-bridge stdio shim are gone.
    # TOOLCHAIN: this pin's sing-box-minimal predates
    # Go 1.27 (its v2rayhttp linkname breaks at link time
    # from a clean cache), so the build runs under
    # radiance's own declared toolchain, Go 1.26.10, via
    # GOTOOLCHAIN — proven host-side 2026-11-28 (binary
    # 68,995,584 B, sha256 69efa166…). SCAN 2048 (F-11):
    # lanternd is a REQUIRED sidecar — a failed build FAILS
    # the fetch (see the build site below).
    $radianceZip = Join-Path $tmp 'radiance-src.zip'
    Get-Verified `
        'https://github.com/getlantern/radiance/archive/e28b97171b177fda824f06644c45a4c73df7782b.zip' `
        '831f4190419979a0bab356c5d7acaa907dc638ba57ef228d6b49c9667fe2a4bf' `
        $radianceZip
    $radianceDir = Join-Path $tmp 'radiance'
    Expand-Archive -Path $radianceZip -DestinationPath $radianceDir -Force
    $radianceSrc = Join-Path $radianceDir 'radiance-e28b97171b177fda824f06644c45a4c73df7782b'
    New-Item -ItemType Directory -Force $lanternDest | Out-Null
    Push-Location $radianceSrc
    try {
        $env:GOOS = 'windows'
        $env:GOARCH = 'amd64'
        $env:CGO_ENABLED = '0'
        $env:GOTOOLCHAIN = 'go1.26.10'
        $buildTime = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
        & go build -p 2 -trimpath -tags 'with_gvisor,with_quic,with_dhcp,with_wireguard,with_utls,with_acme,with_clash_api' -ldflags "-s -w -X github.com/getlantern/radiance/common.Commit=e28b971 -X github.com/getlantern/radiance/common.BuildTime=$buildTime -X github.com/getlantern/radiance/common.Version=v10.0.5-beta.1" -o (Join-Path $lanternDest 'lanternd.exe') ./cmd/lanternd
        if ($LASTEXITCODE -ne 0) {
            # SCAN 2048 (F-11): lanternd is a REQUIRED sidecar —
            # a failed build FAILS the fetch.
            throw 'lanternd build failed — lanternd is a REQUIRED sidecar; refusing to ship a package without it (SCAN 2048 F-11)'
        }
    } finally {
        Pop-Location
        Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED, Env:GOTOOLCHAIN -ErrorAction SilentlyContinue
    }
    # wintun.dll beside lanternd.exe (audit C2): radiance's
    # sing-tun loads wintun.dll BY NAME from the daemon's own
    # folder — the same Wintun 0.14.1 distribution copy the
    # xray section stages. Without it Lantern
    # authenticates and answers status but can never raise
    # its TUN on a clean install.
    Copy-Item (Join-Path $wintunDir 'wintun\bin\amd64\wintun.dll') $lanternDest -Force
    # ciadpi.exe (the Zapret desync proxy): built from the
    # pinned ByeDPI source with the provisioned mingw via
    # the upstream Makefile's windows target. Warns instead
    # of failing when no mingw is available (the DPI Lab's
    # zap candidates then report unavailable).
    $byedpiZip = Join-Path $tmp 'byedpi-src.zip'
    Get-Verified `
        'https://github.com/hufrea/ByeDPI/archive/e2684772.zip' `
        '4e0821f55cb7c8010fd7021589764c3935550e7467c80ae94243728566e7eb19' `
        $byedpiZip
    if ($provisionedMingwBin) {
        $byedpiDir = Join-Path $tmp 'byedpi'
        Expand-Archive -Path $byedpiZip -DestinationPath $byedpiDir -Force
        $byedpiSrc = Join-Path $byedpiDir 'ByeDPI-e2684772fbda45f2ff4fc220922a010370534216'
        New-Item -ItemType Directory -Force $zapretDest | Out-Null
        Push-Location $byedpiSrc
        try {
            $mingwMake = Join-Path $provisionedMingwBin 'mingw32-make.exe'
            $mingwGcc = Join-Path $provisionedMingwBin 'x86_64-w64-mingw32-gcc.exe'
            & $mingwMake windows "CC=$mingwGcc"
            if ($LASTEXITCODE -ne 0 -or -not (Test-Path (Join-Path $byedpiSrc 'ciadpi.exe'))) {
                Write-Warning 'ciadpi build failed on this machine — the DPI Lab zap candidates will report unavailable in this package.'
            } else {
                Copy-Item (Join-Path $byedpiSrc 'ciadpi.exe') $zapretDest -Force
            }
        } finally {
            Pop-Location
        }
    } else {
        Write-Warning 'No provisioned mingw: ciadpi.exe not built — the DPI Lab zap candidates will report unavailable.'
    }

} finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}

Write-Host "Sidecars in $dest (patterniha Xray-core v26.12.8 geo data, Wintun 0.14.1):"
Get-ChildItem $dest | ForEach-Object { Write-Host ("  {0} ({1:N1} MB)" -f $_.Name, ($_.Length / 1MB)) }
foreach ($pair in @(
    @($singboxDest, 'sing-box v1.14.4'),
    @($sudokuDest, 'sudokubox (hiddify-sing-box 1614c5e, with_sudoku)'),
    @($zapretDest, 'ciadpi (ByeDPI e2684772)'),
    @($mieruDest, 'mieru v3.39.0'),
    @($dnscryptDest, 'dnscrypt-proxy 2.1.20'),
    @($dnsttDest, 'dnstt-client 17aa1fe'),
    @($wstunnelDest, 'wstunnel v11.1.0'),
    @($olcrtcDest, 'olcrtc f3ad8fb'),
    @($lanternDest, 'radiance lanternd e28b971 (full-VPN)'),
    @($coreDest, 'core (wintun.dll)')
)) {
    Write-Host "Sidecars in $($pair[0]) ($($pair[1])):"
    Get-ChildItem $pair[0] -ErrorAction SilentlyContinue | ForEach-Object { Write-Host ("  {0} ({1:N1} MB)" -f $_.Name, ($_.Length / 1MB)) }
}
