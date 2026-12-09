#!/usr/bin/env bash
# Contract-suite runner — BLOCKING gate (SCAN 2048 F-1,
# owner hardening 2026-11-30: the suite must RUN in the
# shipping pipeline, not just be described there).
#
# REWRITTEN BUILD 2059 Phase 2: the old script built the
# RETIRED Go service (cmd/ember-service, R-36) plus Go fakes
# and spawned its console mode for contract-suite.cjs's pipe
# client. The service is gone; the contract gate is now the
# HTTP-API suite (electron/tools/http-api-contract-suite.cjs),
# reached through electron/tools/contract-suite.cjs, which
# builds its own node-shebang fixtures in a temp dir. This
# script needs only node on PATH — no go, no service build,
# no fixture assembly. Exit code propagates — a red suite
# fails the build.
#
# Invoked from scripts/build-windows.ps1's regression-locks
# section; also runnable host-side by hand.
# Env passthrough: CONTRACT_SUITE_SLOW=1 runs the 120 s
# long-poll leg; CONTRACT_SUITE_VERBOSE=1.
set -u
cd "$(dirname "$0")/../.." || exit 2

command -v node >/dev/null 2>&1 || { echo "contract suite: node not found on PATH"; exit 2; }

node electron/tools/contract-suite.cjs
RC=$?
exit $RC
