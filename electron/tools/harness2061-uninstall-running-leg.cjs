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
 * SURVIVAL NOTE (corrected, BUILD 2061 FIX-LEG-SURVIVAL):
 * the FIX-LEG-HANG note claimed the host "keeps running
 * after this leg exits" because "no kill-on-close job object
 * is attached" — that premise was WRONG, and CI run
 * 48685257881 convicted it: the Locks step's leg-shaped
 * behavioural test failed with the child DEAD after the
 * parent's process.exit(0) on the Windows runner, while
 * the same shape passes on Linux. The mechanism is the
 * Windows platform rule Node documents (child_process
 * options.detached): "On Windows, setting options.detached
 * to true makes it possible for the child process to
 * continue running after the parent exits" — and a detached
 * process "will not stay running in the background after
 * the parent exits unless it is provided with a stdio
 * configuration that is not connected to the parent". A
 * non-detached child whose stdout/stderr pipes are held by
 * the parent does not survive the parent's exit on Windows;
 * absence of a job object is not sufficient. The leg
 * therefore launches through launchDetachedPackagedHost
 * (harness2050-host-leg.cjs): detached:true, stdout+stderr
 * to the capture FILE (not pipes), child.unref() — the
 * documented daemonize shape. process.exit(0) on the
 * success path stays: it is still what lets the leg return
 * (main() resolving alone never exits Node while a child
 * handle is held). Residual: detached does NOT escape a
 * kill-on-close job object (a job teardown fires at step
 * end, which cannot explain the mid-step 48685257881
 * failure, and the host only needs to live inside this
 * smoke step); if a runner ever tore the tree down
 * mid-step, the smoke's pre-uninstall Get-Process
 * assertion fails loudly — the variant is never silently
 * skipped. What this leaves behind: one ordinary running
 * host process, deliberately — the uninstaller closes it
 * (StopRunningApp), and the smoke finally force-stops
 * 'Ralysnd Ember' if it does not. No firewall rule, no
 * resident service, no live tunnel after the smoke ends. */
const { launchDetachedPackagedHost, pidAlive } = require('./harness2050-host-leg.cjs');

async function main() {
  const [installRoot] = process.argv.slice(2);
  if (!installRoot) { console.error('usage: harness2061-uninstall-running-leg.cjs <newInstallRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('uninstall-running leg: Windows-only — runner proof, not run here'); process.exit(1); }
  const host = await launchDetachedPackagedHost(installRoot);
  try {
    const health = await host.client.health();
    if (health.status !== 200) throw new Error('health check failed: HTTP ' + health.status);
    // pidAlive is async (tasklist) — the missing await here
    // used to make this check vacuous (a Promise is truthy).
    if (!(await pidAlive(host.hostPid))) throw new Error('host pid ' + host.hostPid + ' is not alive after launch');
    // BUILD 2061 FIX-LEG-HANG: exit EXPLICITLY. main()
    // resolving is not enough — a live child handle + piped
    // stdio hold Node's event loop open, so without this the
    // leg hangs here forever (CI runs 48670392879 +
    // 48678853995). The write callback guarantees the PASS
    // line flushes before Node dies (stdout to a pipe is
    // async). BUILD 2061 FIX-LEG-SURVIVAL: the host survives
    // because it was spawned DETACHED with file-backed stdio
    // + unref (see the SURVIVAL NOTE above) — NOT because of
    // any job-object premise, which run 48685257881 disproved.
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
