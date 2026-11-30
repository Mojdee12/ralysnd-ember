'use strict';
/* BUILD 2050 tier-(b) legs (ii)+(iii) — Lantern, REWORKED in
 * FIX ROUND 1 (B-6) to drive the PACKAGED ELEVATED HOST through
 * the test-control surface (EMBER2050_TEST=1) instead of
 * require()ing the manager modules under plain Node — the
 * proof now covers main.js's wiring and the shipped binary:
 *   node harness2050-lantern-leg.cjs prepare <installRoot>
 *     The tier-b PowerShell has fabricated an untrusted owner
 *     SID on the REAL %ProgramData%\Lantern (lanternd-poison
 *     precedent). The packaged host is launched and
 *     lantern.start is driven through the surface; the
 *     manager's prepare must REPAIR the dir (the
 *     `ownership REPAIRED` line must land in the host log) with
 *     the seeded contents untouched (hash checked by the .ps1).
 *     FIX ROUND 2 (W-f): the REPAIRED search is scoped to log
 *     content written AFTER this leg starts (offset recorded
 *     before the host launches) — the log is append-only and a
 *     stale line must never false-pass.
 *   node harness2050-lantern-leg.cjs call <installRoot>
 *     Through the packaged host: lantern.start the real
 *     lanternd, then an authenticated GET /vpn/status via
 *     lantern.call. Answers WS-C's identification-level
 *     question for the SHIPPED host. A failure is a REAL
 *     finding — this leg throws, it does not route around it.
 * Runner-only (win32, elevated). Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const path = require('path');
const { launchPackagedHost } = require('./harness2050-host-leg.cjs');

async function main() {
  const [mode, installRoot] = process.argv.slice(2);
  if (!mode || !installRoot) { console.error('usage: harness2050-lantern-leg.cjs <prepare|call> <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('lantern leg: Windows-only (real dir security + named pipe) — runner proof, not run here'); process.exit(1); }
  const dataDir = path.join(process.env.ProgramData, 'Lantern');
  const logPath = path.join(process.env.ProgramData, 'Ralysnd Ember', 'service.log');
  const args = ['run', '--data-path', dataDir, '--log-path', path.join(dataDir, 'logs')];
  /* FIX ROUND 2 (W-f): the host log is APPEND-ONLY across runs —
   * record its size BEFORE this leg starts and scope the
   * REPAIRED-line search to content written after that offset,
   * so a stale line from an earlier run can never false-pass. */
  const logOffset = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;
  const host = await launchPackagedHost(installRoot);
  try {
    if (mode === 'prepare') {
      const before = fs.existsSync(dataDir) ? fs.readdirSync(dataDir).sort() : [];
      try { await host.client.callOk('lantern.start', { exe: 'lanternd', args }); } catch (e) {
        /* A start failure AFTER prepare (e.g. daemon spawn) does
         * not erase the repair proof — the log line decides. */
        console.log('lantern leg(ii): lantern.start through the packaged host reported: ' + String((e && e.message) || e));
      }
      const after = fs.existsSync(dataDir) ? fs.readdirSync(dataDir).sort() : [];
      if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('contents fence violated: dir entries changed across prepare');
      const raw = fs.existsSync(logPath) ? fs.readFileSync(logPath) : Buffer.alloc(0);
      const text = raw.subarray(logOffset).toString('utf8');
      if (!text.includes('ownership REPAIRED')) throw new Error('no ownership REPAIRED line in the host log SINCE this leg started (offset ' + logOffset + ') — the packaged host did not repair the fabricated-owner dir');
      console.log('lantern leg(ii): PASS — packaged host repaired the fabricated-owner dir at the real path, contents untouched');
      return;
    }
    if (mode === 'call') {
      await host.client.callOk('lantern.start', { exe: 'lanternd', args });
      try {
        const resp = await host.client.callOk('lantern.call', { method: 'GET', path: '/vpn/status' });
        console.log('lantern leg(iii): authenticated /vpn/status via the packaged host answered ' + JSON.stringify(resp).slice(0, 200));
        console.log('lantern leg(iii): PASS — h2c transport completed an authenticated call against the real lanternd through the shipped host');
      } finally {
        try { await host.client.call('lantern.stop', {}); } catch {}
      }
      return;
    }
    console.error('unknown mode ' + mode);
    process.exit(2);
  } finally { await host.kill(); }
}
main().catch((e) => { console.error('lantern leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
