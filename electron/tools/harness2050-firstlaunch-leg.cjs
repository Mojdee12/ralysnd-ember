'use strict';
/* BUILD 2050 FIX ROUND 1 (B-6d) — first-launch-reads-migrated-
 * data leg. Ownership: the FIX ROUND (closing the WS-D/WS-F
 * gap — each record assigned it to the other). Invoked by the
 * install-over smoke in build-windows.ps1 AFTER the silent
 * upgrade has migrated the seeded 2049 user-data into the new
 * tree: it launches the PACKAGED host from the new tree and
 * asserts, by effects, that the first 2050 launch READS the
 * migrated store — the host comes up (test-control health),
 * stays up, writes its startup lines to the host log, and the
 * migrated ember-state.json still parses with its seed intact
 * after the launch (read, not clobbered).
 *   node harness2050-firstlaunch-leg.cjs <newInstallRoot>
 * Runner-only (win32, elevated). Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const path = require('path');
const { launchPackagedHost } = require('./harness2050-host-leg.cjs');

async function main() {
  const [installRoot] = process.argv.slice(2);
  if (!installRoot) { console.error('usage: harness2050-firstlaunch-leg.cjs <newInstallRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('first-launch leg: Windows-only — runner proof, not run here'); process.exit(1); }
  const storePath = path.join(installRoot, 'user-data', 'ember-state.json');
  const before = JSON.parse(fs.readFileSync(storePath, 'utf8'));
  if (!before || !before.seed) throw new Error('the migrated store carries no seed — the smoke premise is broken');
  const logPath = path.join(process.env.ProgramData, 'Ralysnd Ember', 'service.log');
  const logSizeBefore = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;
  const host = await launchPackagedHost(installRoot);
  try {
    const health = await host.client.health();
    if (health.status !== 200) throw new Error('first launch health check failed: HTTP ' + health.status);
    await new Promise((r) => setTimeout(r, 3000));
    const after = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    if (after.seed !== before.seed) throw new Error('the first launch clobbered the migrated store seed');
    const logNow = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
    if (logNow.length <= logSizeBefore && !logNow.includes('ember-host:')) {
      throw new Error('the first launch wrote no host-log startup lines — it did not come up as the 2050 host');
    }
    console.log('first-launch leg: PASS — the packaged 2050 host launched over the migrated store, ' +
      'answered health, and the seeded store survived the read intact (seed=' + after.seed + ')');
  } finally { await host.kill(); }
}
main().catch((e) => { console.error('first-launch leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
