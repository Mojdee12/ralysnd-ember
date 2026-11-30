'use strict';
/* BUILD 2050 FIX ROUND 1 (B-6) — the packaged-host leg helper:
 * launches the PACKAGED ELEVATED HOST (<installRoot>\Ralysnd
 * Ember.exe) with EMBER2050_TEST=1 and drives it through the
 * test-control surface (harness2050-driver), so tier-(b) legs
 * prove the shipped wiring — main.js's construction, koffi
 * under Electron's ABI, the managers as the host builds them —
 * not modules require()d under plain Node.
 * Runner-only (win32). Exit discipline stays with the legs. */
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { connect } = require('./harness2050-driver.cjs');

function tokenFilePath() {
  return path.join(process.env.ProgramData, 'Ralysnd Ember', 'ember2050-test.json');
}
function pidAlive(pid) {
  return new Promise((resolve) => {
    execFile('tasklist.exe', ['/FI', 'PID eq ' + pid, '/NH'], { windowsHide: true },
      (err, stdout) => resolve(!err && String(stdout).includes(String(pid))));
  });
}
async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting for ' + label);
    await new Promise((r) => setTimeout(r, 250));
  }
}
/* launchPackagedHost(installRoot, extraEnv) →
 * { client, hostPid, kill(), tokenFile } */
async function launchPackagedHost(installRoot, extraEnv) {
  const exe = path.join(installRoot, 'Ralysnd Ember.exe');
  if (!fs.existsSync(exe)) throw new Error('packaged host exe not found: ' + exe);
  const tf = tokenFilePath();
  try { fs.unlinkSync(tf); } catch {}
  const child = spawn(exe, [], {
    env: { ...process.env, EMBER2050_TEST: '1', ...(extraEnv || {}) },
    windowsHide: true, stdio: 'ignore', detached: false,
  });
  const hostPid = child.pid;
  await waitFor(() => fs.existsSync(tf), 60000, 'the packaged host test-control token file');
  const client = await connect(tf);
  return {
    client, hostPid, tokenFile: tf,
    async kill() {
      await new Promise((resolve) => execFile('taskkill.exe', ['/F', '/PID', String(hostPid)],
        { windowsHide: true }, () => resolve()));
    },
  };
}
module.exports = { launchPackagedHost, tokenFilePath, pidAlive, waitFor };
