'use strict';
/* BUILD 2061 (W-UNINSTALL) — uninstall-with-app-running leg.
 * Invoked by the install-over smoke in build-windows.ps1 AFTER
 * the first-launch leg: it launches the PACKAGED host from the
 * new tree, proves it is up (test-control health + a live OS
 * pid), and then DELIBERATELY leaves it running — this node
 * process exits WITHOUT killing the host, so the silent
 * uninstall that follows must close the running app itself
 * (the 2061 uninstaller's StopRunningApp: graceful taskkill,
 * then /F, then abort). The smoke asserts the process is
 * running BEFORE the uninstall, so a host that died on its
 * own fails loudly instead of silently skipping the variant.
 *   node harness2061-uninstall-running-leg.cjs <newInstallRoot>
 * Runner-only (win32, elevated). Exit 0 = the app is up and
 * left running, 1 = finding. On failure the host IS killed
 * (no stray process is left for the smoke's finally).
 *
 * SURVIVAL NOTE: the host is spawned through
 * launchPackagedHost (spawnCaptured, detached:false, no job
 * object) — on Windows a child outlives its parent's exit,
 * so the host keeps running after this leg exits. Its
 * stdout/stderr pipes point at this leg's dead capture
 * stream; Chromium ignores writes to a broken pipe. If a
 * runner ever kills the host on leg exit anyway, the smoke's
 * pre-uninstall Get-Process assertion fails loudly — the
 * variant is never silently skipped. */
const { launchPackagedHost, pidAlive } = require('./harness2050-host-leg.cjs');

async function main() {
  const [installRoot] = process.argv.slice(2);
  if (!installRoot) { console.error('usage: harness2061-uninstall-running-leg.cjs <newInstallRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('uninstall-running leg: Windows-only — runner proof, not run here'); process.exit(1); }
  const host = await launchPackagedHost(installRoot);
  try {
    const health = await host.client.health();
    if (health.status !== 200) throw new Error('health check failed: HTTP ' + health.status);
    if (!pidAlive(host.hostPid)) throw new Error('host pid ' + host.hostPid + ' is not alive after launch');
    console.log('uninstall-running leg: PASS — the packaged host is up (pid ' + host.hostPid +
      ') and is LEFT RUNNING for the uninstaller to close');
  } catch (e) {
    await host.kill();
    throw e;
  }
  // Deliberate: no host.kill() on the success path. The host
  // is the uninstaller's problem now.
}
main().catch((e) => { console.error('uninstall-running leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
