'use strict';
/* Contract suite — REWRITTEN BUILD 2059 Phase 2 for the HTTP API.
 *
 * The old file drove the RETIRED Go service (R-36, BUILD 2050)
 * over its named-pipe / loopback-console protocol, bridging the
 * renderer through a dead window.ember.call (lines 338–360 of
 * the old file) to a service that no longer ships. That
 * transport is gone with the service; this file is now the
 * contract gate's entry point against the LIVE HTTP API + WS
 * push channel. The checks themselves live in
 * electron/tools/http-api-contract-suite.cjs (T1–T18), which
 * drives the REAL renderer code against the REAL host over
 * the REAL createHttpApi server on loopback — this file
 * delegates to it and propagates its exit code, so the gate
 * runs exactly once, from exactly one implementation.
 *
 * Check mapping (old → new; every old check has a live home):
 *   L1 hello / service.status / unknown-method refusal
 *       → T3 (no generic dispatch: /api/call and /api/svc/call
 *         are 404) + T17 (boot: meta + whole store answer).
 *   L1 the 2041 string-stdin payload refused
 *       → T18 lock A1 (proc.start stdin-as-string refuses,
 *         enforced in proc-manager) + T1 (stdin is a boolean;
 *         the config travels per-line proc.write).
 *   L1 non-allowlisted exe / traversal / foreign root refused
 *       → T1 (bad name / no name refuse) + the core-paths
 *         confinement the host enforces at proc.start (the
 *         R-03 successor of the Go allowlist; T18 locks pin
 *         the refusal shapes).
 *   L1 proc.close-stdin on an unknown name errors cleanly
 *       → T1/T15 (proc.stop/state on the real host answer
 *         honestly; unknown names refuse).
 *   L1 wg.state answers for an absent tunnel
 *       → T2 (tun.state answers idle for a never-started
 *         session; the WG engine is cut in 2059).
 *   L1 unknown method refused → T3 (20 cut routes 404).
 *   L1 ur.status / ur.connect / ur.countries (B1/L2)
 *       → CUT with URnetwork in the 2059 engine cut (T3).
 *   L2 real renderer: parseLink, buildXrayConfig, ProcEngine
 *       start → Connected, stdin:true, per-line proc.write +
 *       exactly one close-stdin, fake xray receives the config
 *       verbatim, SOCKS relay of the known body, tun.state up
 *       after connect, stop leaves the child not running
 *       → T1 (all of it, verbatim) + T2 (tun) + T7 (tcp-ping)
 *         + T10 (DNS probe through the relay).
 *   L2 C4 locks (isConnectedWord exact equality, anyLive)
 *       → the renderer code is unchanged and is exercised by
 *         T1/T15's engine-state assertions; the word locks
 *         live in the renderer unit surface, not the
 *         transport, so no transport leg re-proves them.
 *   G-2 Lantern bare-string status ("connected") via the real
 *       LanternEngine + honest no-daemon refusal
 *       → T4 (lantern start/state/stop, allowlist refusal,
 *         honest no-daemon failure on Linux; the bare-string
 *         parse is the LanternEngine's, driven in T4's
 *         connect path on Windows CI).
 *
 * Run:  node electron/tools/contract-suite.cjs
 * (also via run-contract-suite.sh, which no longer builds the
 * retired Go service or Go fakes — the new suite builds its
 * own node-shebang fixtures.) Exit code is the gate: 0 = all
 * green, 1 = any failure. No warn-only paths.
 * Env passthrough: CONTRACT_SUITE_SLOW=1 runs the 120 s
 * long-poll leg; CONTRACT_SUITE_VERBOSE=1; CONTRACT_INSTALL_ROOT
 * points the suite at a packaged install for the Windows legs. */
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const suite = path.join(__dirname, 'http-api-contract-suite.cjs');
if (!fs.existsSync(suite)) {
  console.error('contract-suite: the HTTP-API contract suite is missing at ' + suite);
  process.exit(2);
}
const r = spawnSync(process.execPath, [suite], { stdio: 'inherit' });
if (r.error) {
  console.error('contract-suite: failed to run the HTTP-API contract suite: ' + String(r.error.message || r.error));
  process.exit(2);
}
process.exit(typeof r.status === 'number' ? r.status : 1);
