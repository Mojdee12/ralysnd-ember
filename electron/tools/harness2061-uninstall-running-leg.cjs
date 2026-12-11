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
 * SURVIVAL NOTE (corrected, BUILD 2061 FIX-LEG-HANG): the old
 * note claimed the host "keeps running after this leg exits"
 * as if main() resolving were enough — that was WRONG, and
 * CI runs 48670392879 + 48678853995 hung on it. main()
 * resolving does NOT exit Node: launchPackagedHost's
 * spawnCaptured (harness2050-host-leg.cjs:135-137) spawns
 * with stdio ['ignore','pipe','pipe'], detached:false and
 * NO unref(), so the live child handle + piped stdio keep
 * Node's event loop alive forever and the leg never returns
 * (the first-launch leg does not hang only because it kills
 * its host in finally). The success path therefore calls
 * process.exit(0) EXPLICITLY, in the stdout-write callback
 * so the PASS line flushes first. The host survives that
 * exit because NO kill-on-close job object is attached on
 * this path — verified firsthand: spawnCaptured creates no
 * job object, requires neither host/job-object.js nor
 * proc-manager (that machinery lives on a different path,
 * exercised by harness2050-jobobject-leg.cjs), and libuv's
 * spawn creates no job object of its own. If a runner ever
 * kills the host on leg exit anyway, the smoke's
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
    // BUILD 2061 FIX-LEG-HANG: exit EXPLICITLY. main()
    // resolving is not enough — spawnCaptured's live child
    // handle + piped stdio hold Node's event loop open, so
    // without this the leg hangs here forever (CI runs
    // 48670392879 + 48678853995). The write callback
    // guarantees the PASS line flushes before Node dies
    // (stdout to a pipe is async); the host survives because
    // no kill-on-close job object is attached (see the
    // SURVIVAL NOTE above).
    process.stdout.write('uninstall-running leg: PASS — the packaged host is up (pid ' + host.hostPid +
      ') and is LEFT RUNNING for the uninstaller to close\n', () => process.exit(0));
  } catch (e) {
    await host.kill();
    throw e;
  }
  // Deliberate: no host.kill() on the success path. The host
  // is the uninstaller's problem now.
}
main().catch((e) => { console.error('uninstall-running leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
