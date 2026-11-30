# RETIRED in BUILD 2050 (migration ruling S-2) — this file is a
# TOMBSTONE, not a script. It stays in the tree only so that an
# old bookmark, doc link or muscle-memory invocation fails
# loudly with the supported path instead of silently doing
# nothing (or, worse, resurrecting the retired behaviour from
# version control without its context).
#
# The retired script was a complete alternate upgrade path: it
# force-killed the running app by PID, copied a new build OVER
# the installed tree, replaced firefox-vpn-tun.exe and invoked
# its update verb, then restarted and reconnected the app. That
# bypasses the installer's whole contract (delta2050 study
# S2.8: old-service stop-prove, user-data migration by verified
# copy, the --uninstall-cleanup discipline), and its premise —
# the HKCU per-user uninstall key — is invalidated by 2050's
# per-machine move.
#
# THE SUPPORTED 2050 DEV LOOP: build, then run the per-machine
# Inno Setup (silent is proven by the build's own
# install-over-2049 smoke):
#   pwsh scripts\build-windows.ps1
#   dist\Ralysnd-Ember-<version>-Windows-Setup-x64.exe /VERYSILENT
# No third upgrade path survives 2050.
$ErrorActionPreference = 'Stop'
throw 'update-installed-windows.ps1 is RETIRED (BUILD 2050, ruling S-2). Build with scripts\build-windows.ps1 and upgrade by running the per-machine Inno Setup it produces (silent /VERYSILENT is supported and proven).'
