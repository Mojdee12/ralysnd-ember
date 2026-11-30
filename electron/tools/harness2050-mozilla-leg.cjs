'use strict';
/* BUILD 2050 FIX ROUND 1 (B-6) — tier-(b) leg (viii): Mozilla
 * PARENT-DEATH on the PACKAGED build (§2.2 checklist item 2):
 * the core is started through the packaged host's test-control
 * surface (the real mozillaStart path in main.js), the HOST is
 * then killed with taskkill /F, and the core must exit via its
 * own parent-death watch — proven by the core PID disappearing,
 * not by code reading. Runner-only (win32, elevated).
 * Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchPackagedHost, pidAlive, waitFor } = require('./harness2050-host-leg.cjs');

async function main() {
  const [installRoot] = process.argv.slice(2);
  if (!installRoot) { console.error('usage: harness2050-mozilla-leg.cjs <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('mozilla leg: Windows-only — runner proof, not run here'); process.exit(1); }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-moz-leg-'));
  const host = await launchPackagedHost(installRoot);
  let corePid = 0;
  try {
    const started = await host.client.callOk('proc.start',
      { name: 'mozilla', exe: 'mozillaCore', args: ['-data-dir', dataDir] });
    corePid = started && started.pid;
    if (!corePid) throw new Error('the Mozilla core did not start through the packaged host: ' + JSON.stringify(started));
    console.log('mozilla leg(viii): core running under the packaged host, pid ' + corePid);
    await host.kill();
    console.log('mozilla leg(viii): host killed (taskkill /F); waiting for the core parent-death watch…');
    await waitFor(async () => ((await pidAlive(corePid)) ? null : true), 20000,
      'the Mozilla core to exit via its parent-death watch');
    console.log('mozilla leg(viii): PASS — killing the packaged host made the core exit via its parent-death watch');
  } finally {
    try { await host.kill(); } catch {}
    if (corePid) { try { require('child_process').execFileSync('taskkill.exe', ['/F', '/PID', String(corePid)]); } catch {} }
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
}
main().catch((e) => { console.error('mozilla leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
