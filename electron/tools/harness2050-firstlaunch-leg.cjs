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
 * FIX ROUND 2 (W-e tightening): "reads" is now OBSERVED, not
 * inferred. The leg asks the host itself, through the
 * test-control surface (test.stateValue → main.js's own
 * loadState(), the store the store:get IPC serves), for the
 * `seed` key — a value that exists ONLY in the seeded
 * migrated store (the smoke seeds {"seed":"ember-state-2050-
 * smoke"}; DEFAULT_STATE has no such key). The seeded value
 * surfacing in the host's reported state IS the read.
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
    /* OBSERVABLE READ: the seeded value, which exists only in
     * the migrated store, must surface in the host's own
     * reported state through the drive surface. */
    const reported = await host.client.callOk('test.stateValue', { key: 'seed' });
    if (!reported || reported.value !== before.seed) {
      throw new Error('the first launch did NOT observably read the migrated store: test.stateValue(seed) = ' +
        JSON.stringify(reported) + ', expected the seeded value ' + JSON.stringify(before.seed));
    }
    await new Promise((r) => setTimeout(r, 3000));
    /* BUILD 2053 (checkpoint 8c optimisation gate): the idle
     * working set of the whole host process tree (Electron main
     * + renderer + children) after converge, printed as a
     * MEASURE line. A failed measurement prints UNAVAILABLE —
     * it never fails the leg and never invents a number. */
    try {
      const { execFile } = require('child_process');
      const ps = '$root=' + host.hostPid + '; $all=Get-CimInstance Win32_Process; ' +
        '$ids=@($root); $grow=$true; while($grow){ $grow=$false; foreach($p in $all){ ' +
        'if($ids -contains $p.ParentProcessId -and -not ($ids -contains $p.ProcessId)){ $ids+=$p.ProcessId; $grow=$true } } }; ' +
        '$sum=0; $n=0; foreach($id in $ids){ $pr=Get-Process -Id $id -ErrorAction SilentlyContinue; ' +
        'if($pr){ $sum+=$pr.WorkingSet64; $n++ } }; Write-Output "$n $sum"';
      const out = await new Promise((resolve, reject) => execFile('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', ps],
        { windowsHide: true, timeout: 30000 }, (e, so) => (e ? reject(e) : resolve(so))));
      const parts = String(out).trim().split(/\s+/);
      const mb = (Number(parts[1]) / 1048576).toFixed(1);
      console.log('MEASURE host idle working set after converge: ' + mb + ' MB across ' + parts[0] +
        ' processes (tree of pid ' + host.hostPid + '); cold-start was ' + host.coldStartMs + ' ms');
    } catch (e) {
      console.log('MEASURE host idle working set: UNAVAILABLE (' + String((e && e.message) || e) + ')');
    }
    const after = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    if (after.seed !== before.seed) throw new Error('the first launch clobbered the migrated store seed');
    const logNow = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
    if (logNow.length <= logSizeBefore && !logNow.includes('ember-host:')) {
      throw new Error('the first launch wrote no host-log startup lines — it did not come up as the 2050 host');
    }
    console.log('first-launch leg: PASS — the packaged 2050 host launched over the migrated store, answered ' +
      'health, OBSERVABLY READ it (test.stateValue(seed) returned the seeded value ' +
      JSON.stringify(reported.value) + ', which exists only in that store), and the store survived intact');
  } finally { await host.kill(); }
}
main().catch((e) => { console.error('first-launch leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
