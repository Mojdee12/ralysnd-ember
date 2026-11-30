'use strict';
/* BUILD 2050 tier-(b) legs (ii)+(iii) — Lantern, on the CI
 * runner ONLY (real Windows security + the real daemon):
 *   node harness2050-lantern-leg.cjs prepare <installRoot>
 *     Runs LanternManager.prepareDataDir at the REAL
 *     leaf-pinned %ProgramData%\Lantern (the caller — the
 *     tier-b PowerShell — has already fabricated an untrusted
 *     owner SID on the dir, the lanternd-poison precedent).
 *     Prints the action; a repair MUST have logged the
 *     `ownership REPAIRED` line to the host log.
 *   node harness2050-lantern-leg.cjs call <installRoot>
 *     Starts the real lanternd through lantern-manager +
 *     proc-manager and completes an AUTHENTICATED
 *     GET /vpn/status call through the h2c-over-pipe
 *     transport. This answers WS-C's identification-level
 *     question: whether Node/libuv's pipe dial satisfies
 *     radiance's peer-identification requirement as winio's
 *     DialPipeAccessImpLevel(Identification) did. A failure
 *     here is a REAL finding — this leg throws, it does not
 *     route around it.
 * Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const path = require('path');
const hostDir = path.join(__dirname, '..', 'host');
const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { HostLog } = require(path.join(hostDir, 'host-log'));
const { createJobBackend } = require(path.join(hostDir, 'job-object'));
const { createReaper, createProcessSeam } = require(path.join(hostDir, 'reap'));
const { ProcManager } = require(path.join(hostDir, 'proc-manager'));
const { LanternManager } = require(path.join(hostDir, 'lantern-manager'));

async function main() {
  const [mode, installRoot] = process.argv.slice(2);
  if (!mode || !installRoot) { console.error('usage: harness2050-lantern-leg.cjs <prepare|call> <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('lantern leg: Windows-only (real dir security + named pipe) — runner proof, not run here'); process.exit(1); }
  const dataDir = path.join(process.env.ProgramData, 'Lantern');
  const log = new HostLog({});
  const corePaths = createCorePaths(installRoot);
  if (mode === 'prepare') {
    const lm = new LanternManager({ corePaths, log, procManager: null });
    const before = fs.existsSync(dataDir) ? fs.readdirSync(dataDir).sort() : [];
    const r = await lm.prepareDataDir(dataDir);
    console.log('lantern leg(ii): prepare action=' + r.action + ' owner=' + r.principals.owner);
    const after = fs.existsSync(dataDir) ? fs.readdirSync(dataDir).sort() : [];
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('contents fence violated: dir entries changed across prepare');
    if (r.action === 'repaired') {
      const text = fs.readFileSync(log.filePath, 'utf8');
      if (!text.includes('ownership REPAIRED')) throw new Error('repair happened but the ownership REPAIRED line is not in the host log');
      console.log('lantern leg(ii): PASS — fabricated-owner dir repaired at the real path, REPAIRED line in the host log, contents untouched');
    } else {
      console.log('lantern leg(ii): action was ' + r.action + ' (the tier-b script fabricates the owner first, so repaired is the expected runner outcome)');
    }
    return;
  }
  if (mode === 'call') {
    const proc = new ProcManager({ corePaths, log, job: createJobBackend({ log }),
      reaper: createReaper({ log }), emit: () => {}, skipSpawnDir: require(path.join(hostDir, 'lantern-manager')).isLanternDataPath });
    const lm = new LanternManager({ corePaths, log, procManager: proc });
    await lm.start({ exe: 'lanternd', args: ['run', '--data-path', dataDir, '--log-path', path.join(dataDir, 'logs')] });
    try {
      const resp = await lm.call({ method: 'GET', path: '/vpn/status' });
      console.log('lantern leg(iii): authenticated /vpn/status answered status=' + resp.status + ' body=' + JSON.stringify(resp.body));
      if (!(resp.status >= 200 && resp.status < 300)) throw new Error('daemon answered HTTP ' + resp.status);
      console.log('lantern leg(iii): PASS — h2c transport completed an authenticated call against the real lanternd (identification-level question answered: libuv dial suffices)');
    } finally {
      try { await lm.stop(); } catch {}
    }
    return;
  }
  console.error('unknown mode ' + mode);
  process.exit(2);
}
main().catch((e) => { console.error('lantern leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
