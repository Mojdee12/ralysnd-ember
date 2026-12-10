'use strict';
/* BUILD 2050 FIX ROUND 1 (B-6) — tier-(b) leg (viii): Mozilla
 * PARENT-DEATH on the PACKAGED build (§2.2 checklist item 2):
 * the core is started through the packaged host's test-control
 * surface (the real mozillaStart path in main.js), the HOST is
 * then killed with taskkill /F, and the core must not outlive
 * it — proven by the core PID disappearing, not by code
 * reading. Runner-only (win32, elevated).
 * Exit 0 = proof, 1 = finding.
 *
 * FIX ROUND 2 (W-c tightening) — the mechanism question, made
 * honest. Two mechanisms can kill the core when the host dies:
 *   (a) the core's OWN parent-death watch — it reads its stdin
 *       pipe; on EOF it requests a POLITE stop, and the core
 *       logs `app: stopping reason=the app closed the standard
 *       input` to <data-dir>/logs/firefox-vpn-*.log
 *       (core/internal/desktop/app.go watchParent);
 *   (b) the host's Job Object (KILL_ON_JOB_CLOSE) — a hard
 *       TerminateProcess that runs NO core code and can write
 *       NO log line.
 * PID disappearance alone cannot distinguish them, so this leg
 * no longer claims the watch from the PID alone: after the
 * core dies it searches the core's own log (written under the
 * leg's private -data-dir) for the polite-stop signature.
 * Signature present → the watch is PROVEN (a job-killed
 * process cannot have written it). Signature absent → the leg
 * passes ONLY the user-visible claim (the core does not
 * outlive the packaged host) and prints the CONFOUND in full:
 * the watch is NOT proven by this run.
 *
 * RESTORED 2026-12-10 (CI run 48465461427): Phase 3 deleted
 * this file but never updated harness2050-tierb.ps1, so TierB
 * died on the missing module. Re-expressed on restore: the
 * spawn now uses the PRODUCTION shape — args
 * ['-app', '-data-dir', dataDir] + stdin:true (the shape
 * ensureCoreRunning uses: controllers.js mozillaSpawnOpts).
 * The pre-Phase-3 form spawned ['-data-dir', dataDir] with no
 * stdin, which could NEVER arm the watch it claimed to probe:
 * without -app the core runs runConsole, not desktop.RunApp
 * (core/cmd/firefox-vpn-core/main.go runCommand), and without
 * stdin:true proc-manager spawns stdio 'ignore', so stdin is
 * no pipe and app.go's stdinIsPipe guard skips watchParent —
 * the old leg could only ever take the CONFOUND branch below.
 * With the production shape the signature check is a genuine
 * proof: stdin EOF on host death is what the watch reads. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchPackagedHost, pidAlive, waitFor } = require('./harness2050-host-leg.cjs');

const WATCH_SIGNATURE = 'stopping reason=the app closed the standard input';

function coreLogText(dataDir) {
  const logDir = path.join(dataDir, 'logs');
  let text = '';
  try {
    for (const f of fs.readdirSync(logDir)) {
      if (/^firefox-vpn-.*\.log$/.test(f)) {
        try { text += fs.readFileSync(path.join(logDir, f), 'utf8') + '\n'; } catch {}
      }
    }
  } catch {}
  return text;
}

async function main() {
  const [installRoot] = process.argv.slice(2);
  if (!installRoot) { console.error('usage: harness2050-mozilla-leg.cjs <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('mozilla leg: Windows-only — runner proof, not run here'); process.exit(1); }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-moz-leg-'));
  const host = await launchPackagedHost(installRoot);
  let corePid = 0;
  try {
    const started = await host.client.callOk('proc.start',
      { name: 'mozilla', exe: 'mozillaCore', args: ['-app', '-data-dir', dataDir], stdin: true });
    corePid = started && started.pid;
    if (!corePid) throw new Error('the Mozilla core did not start through the packaged host: ' + JSON.stringify(started));
    console.log('mozilla leg(viii): core running under the packaged host, pid ' + corePid);
    await host.kill();
    console.log('mozilla leg(viii): host killed (taskkill /F); waiting for the core to exit…');
    await waitFor(async () => ((await pidAlive(corePid)) ? null : true), 20000,
      'the Mozilla core to exit after the packaged host was killed');
    /* The PID is gone. Now the mechanism: give the core's log
     * a short flush window, then look for the polite-stop
     * signature ONLY the parent-death watch can produce. */
    const signed = await waitFor(async () => {
      const t = coreLogText(dataDir);
      return t.includes(WATCH_SIGNATURE) ? true : null;
    }, 5000, 'the core polite-stop log signature').catch(() => null);
    if (signed) {
      console.log('mozilla leg(viii): PASS — the core exited via its OWN parent-death watch: its log carries "' +
        WATCH_SIGNATURE + '", a line a Job-Object TerminateProcess cannot write');
    } else {
      console.log('mozilla leg(viii): PASS (user-visible claim ONLY) — killing the packaged host made the core exit');
      console.log('mozilla leg(viii): CONFOUND RECORDED — the core log carries NO polite-stop signature ("' +
        WATCH_SIGNATURE + '"), so this run does NOT prove the core\'s parent-death watch: the host\'s Job Object ' +
        '(KILL_ON_JOB_CLOSE) cannot be excluded as the killing mechanism. The watch remains unproven on the ' +
        'packaged build until a run produces the signature.');
    }
  } finally {
    try { await host.kill(); } catch {}
    if (corePid) { try { require('child_process').execFileSync('taskkill.exe', ['/F', '/PID', String(corePid)]); } catch {} }
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
}
main().catch((e) => { console.error('mozilla leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
