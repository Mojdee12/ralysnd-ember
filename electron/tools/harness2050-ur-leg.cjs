'use strict';
/* BUILD 2050 (B-UR, R-28) — tier-(b) leg (x): the URnetwork
 * vendor-CLI face on the PACKAGED build. Two halves, neither
 * needs a live account:
 *
 *   1. THE SHIPPED BINARY ITSELF — urnetwork.exe from the
 *      install tree, run with the manager's exact one-shot
 *      argv shape and an EMPTY account file, must exit on its
 *      own with one of the documented account classes
 *      (2 = no account / 3 = refused / 4 = logged out) instead
 *      of crashing or hanging: the binary runs and classifies.
 *      (An empty account never reaches the API, so the class
 *      is expected to be 2; the printed code is the record.)
 *
 *   2. THE PACKAGED HOST — launched with the fixture seam so
 *      the UR state root lands in the leg's own dir:
 *      test.methods names ur.*; ur.status answers
 *      available:true (the binary is in the tree) at idle;
 *      ur.connect with a fixture key returns the 'connecting'
 *      word at once and then settles FAILED with an honest
 *      error (the exchange's refusal or a network error —
 *      either is a truthful failure), never Connected;
 *      ur.disconnect returns to idle.
 *
 * Exit 0 = proof, 1 = finding. Runner-only (win32). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { launchPackagedHost, waitFor } = require('./harness2050-host-leg.cjs');

function runOneShot(exe, stateDir, accountFile, outFile) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe,
      ['-state', stateDir, '-account', accountFile, '-api', 'locations', '-out', outFile],
      { cwd: stateDir, windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (c) => { if (stderr.length < 4096) stderr += c; });
    const killer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error('the shipped urnetwork.exe did not exit within 60 s on the one-shot shape (hang, not a classification)'));
    }, 60000);
    child.on('error', (e) => { clearTimeout(killer); reject(new Error('the shipped urnetwork.exe could not be started: ' + e.message)); });
    child.on('exit', (code) => { clearTimeout(killer); resolve({ code, stderr: stderr.slice(0, 512) }); });
  });
}

async function main() {
  const [installRoot] = process.argv.slice(2);
  if (!installRoot) { console.error('usage: harness2050-ur-leg.cjs <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('ur leg: Windows-only — runner proof, not run here'); process.exit(1); }

  /* ---- half 1: the shipped binary classifies ---- */
  const exe = path.join(installRoot, 'urnetwork', 'urnetwork.exe');
  if (!fs.existsSync(exe)) throw new Error('ur leg(x): the packaged tree carries no urnetwork\\urnetwork.exe: ' + exe);
  const binTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-ur-bin-'));
  const stateDir = path.join(binTmp, 'api');
  fs.mkdirSync(stateDir, { recursive: true });
  const accountFile = path.join(binTmp, 'jwt');
  fs.writeFileSync(accountFile, '');
  const outFile = path.join(stateDir, 'answer-locations.json');
  const shot = await runOneShot(exe, stateDir, accountFile, outFile);
  if (![2, 3, 4].includes(shot.code)) {
    throw new Error('ur leg(x): the shipped urnetwork.exe exited ' + shot.code +
      ' on the one-shot shape with an empty account file — not one of the documented classes (2/3/4). stderr: ' + shot.stderr);
  }
  console.log('ur leg(x): shipped urnetwork.exe runs and classifies an empty account with exit ' + shot.code +
    ' (documented class; 2 = no account expected)');

  /* ---- half 2: the packaged host's ur face ---- */
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-ur-fx-'));
  const host = await launchPackagedHost(installRoot, { EMBER2050_TEST_FIXTURE_DIR: fixture });
  try {
    const methods = await host.client.callOk('test.methods', {});
    if (!Array.isArray(methods.methods) || !methods.methods.includes('ur.*')) {
      throw new Error('ur leg(x): test.methods does not name ur.*: ' + JSON.stringify(methods));
    }
    const st0 = await host.client.callOk('ur.status', {});
    if (!(st0.available === true && st0.state === 'idle' && st0.connected === false)) {
      throw new Error('ur leg(x): packaged ur.status is not available/idle: ' + JSON.stringify(st0));
    }
    console.log('ur leg(x): packaged host answers ur.status available:true at idle (the binary is in the tree)');

    const word = await host.client.callOk('ur.connect', { apiKey: 'urn_leg_invalid_fixture' });
    if (!(word.state === 'connecting' && word.connected === false)) {
      throw new Error('ur leg(x): ur.connect did not return the asynchronous connecting word: ' + JSON.stringify(word));
    }
    let sawConnected = false;
    const failed = await waitFor(async () => {
      const s = await host.client.callOk('ur.status', {});
      if (s.connected || s.state === 'connected') sawConnected = true;
      return s.state === 'failed' ? s : null;
    }, 120000, 'the fixture-key connect to settle FAILED').catch(() => null);
    if (sawConnected) throw new Error('ur leg(x): a fixture key was painted CONNECTED — the proof discipline is broken');
    if (!failed) throw new Error('ur leg(x): the fixture-key connect never settled (no failed state within 120 s)');
    if (!failed.lastError) throw new Error('ur leg(x): the failed state carries no honest error: ' + JSON.stringify(failed));
    console.log('ur leg(x): fixture-key connect settled FAILED with an honest error ("' + String(failed.lastError).slice(0, 140) + '"), never Connected');

    const idle = await host.client.callOk('ur.disconnect', {});
    if (!(idle.state === 'idle' && idle.connected === false)) {
      throw new Error('ur leg(x): ur.disconnect did not return to idle: ' + JSON.stringify(idle));
    }
    /* The key itself never lands on disk: only an exchanged
     * JWT may occupy the account file, and this fixture key
     * never got one. (On an exchange failure the manager
     * creates no state at all — also honest.) */
    const accountFile = path.join(fixture, 'urnetwork', 'account', 'jwt');
    if (fs.existsSync(accountFile) && fs.readFileSync(accountFile, 'utf8').includes('urn_leg_invalid_fixture')) {
      throw new Error('ur leg(x): the fixture API KEY was found in the account file — keys must never land on disk');
    }
    console.log('ur leg(x): PASS — disconnect idles, and the API key is nowhere on disk');
  } finally {
    await host.kill();
  }
}
main().catch((e) => { console.error('ur leg(x) FAILED: ' + (e && e.message || e)); process.exit(1); });
