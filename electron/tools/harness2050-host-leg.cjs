'use strict';
/* BUILD 2050 FIX ROUND 1 (B-6) — the packaged-host leg helper:
 * launches the PACKAGED ELEVATED HOST (<installRoot>\Ralysnd
 * Ember.exe) with EMBER2050_TEST=1 and drives it through the
 * test-control surface (harness2050-driver), so tier-(b) legs
 * prove the shipped wiring — main.js's construction, koffi
 * under Electron's ABI, the managers as the host builds them —
 * not modules require()d under plain Node.
 * Runner-only (win32). Exit discipline stays with the legs.
 *
 * TIER-(B) FIX 1 (CI run 7, harness2050-lantern-leg leg (ii)
 * died with a bare `connect ECONNREFUSED 127.0.0.1:49875`
 * ~instantly): the old launch waited only for the token file
 * to EXIST, then the driver made exactly ONE health attempt.
 * That shape has three proven holes, all closed here:
 *   1. A token file can outlive its listener (test-control's
 *      secure-failure path closed the server but left the
 *      file — product half fixed in test-control.js; a
 *      taskkill /F'd host likewise never runs stop()'s
 *      unlink). Existence is not a surface.
 *   2. The pre-launch unlink swallowed its own failure, so a
 *      stale file from a dead host was accepted as this
 *      launch's file and its corpse port dialled at once.
 *   3. No host-liveness check and no diagnostics: a host that
 *      exited during startup and a host whose surface was
 *      merely slow were indistinguishable from the leg.
 * Now: the unlink is VERIFIED, the token file must name THIS
 * host's pid, the surface is awaited with a bounded
 * health-retry loop under a liveness watch, and EVERY
 * failure to reach the surface throws with the host process's
 * exit state plus the tail of the host log attached — no
 * tier-(b) leg may ever fail with a bare ECONNREFUSED again. */
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { connect } = require('./harness2050-driver.cjs');

function tokenFilePath() {
  return path.join(process.env.ProgramData, 'Ralysnd Ember', 'ember2050-test.json');
}
function hostLogPath() {
  return path.join(process.env.ProgramData, 'Ralysnd Ember', 'service.log');
}
/* The last `lines` lines of the host log, or an honest note
 * that there is none to show. */
function logTail(logPath, lines) {
  try {
    if (!fs.existsSync(logPath)) return '(no host log at ' + logPath + ')';
    const text = fs.readFileSync(logPath, 'utf8');
    const all = text.split(/\r?\n/);
    return all.slice(-(lines || 40)).join('\n');
  } catch (e) {
    return '(host log unreadable: ' + String((e && e.message) || e) + ')';
  }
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* waitForSurface({ tokenFile, hostPid, hostState, logPath,
 * timeoutMs }) → driver client.
 * hostState is a live { exited, exitCode, exitSignal,
 * spawnError } record maintained by the caller's child
 * handlers. Polls: host death is reported at once (with exit
 * state + log tail); a token file naming another pid is a
 * STALE file and is never dialled; a health refusal is
 * retried until the deadline (the file may precede the
 * listener accepting, and a torn publication must not be
 * fatal), then reported with the last refusal, the host's
 * exit state and the log tail. */
async function waitForSurface(opts) {
  const tf = opts.tokenFile;
  const logPath = opts.logPath || hostLogPath();
  const timeoutMs = opts.timeoutMs || 60000;
  const t0 = Date.now();
  let lastErr = null;
  let staleNote = null;
  const dump = (reason) => {
    const st = opts.hostState || {};
    const exitState = st.spawnError
      ? 'host process failed to spawn: ' + String((st.spawnError && st.spawnError.message) || st.spawnError)
      : st.exited
        ? 'host process EXITED (code ' + st.exitCode + ', signal ' + st.exitSignal + ')'
        : 'host process ' + opts.hostPid + ' still running (no exit observed)';
    return new Error(
      'packaged host test-control surface unreachable: ' + reason + '\n' +
      '  host: ' + exitState + '\n' +
      '  token file: ' + tf + (staleNote ? ' (' + staleNote + ')' : '') + '\n' +
      '  last surface error: ' + (lastErr ? String((lastErr && lastErr.message) || lastErr) : '(none — no token file for this host yet)') + '\n' +
      '  --- host log tail (' + logPath + ') ---\n' + logTail(logPath, 40) + '\n  --- end host log tail ---');
  };
  for (;;) {
    const st = opts.hostState || {};
    if (st.spawnError) throw dump('spawn failed');
    if (st.exited) throw dump('the host exited before its surface answered');
    if (fs.existsSync(tf)) {
      let info = null;
      try { info = JSON.parse(fs.readFileSync(tf, 'utf8')); } catch { /* torn write — keep waiting */ }
      if (info && info.pid && opts.hostPid && Number(info.pid) !== Number(opts.hostPid)) {
        staleNote = 'token file on disk names pid ' + info.pid + ', not this host ' + opts.hostPid + ' — stale file from a dead host, not dialled';
      } else if (info && info.port && info.token) {
        try {
          return await connect(tf);
        } catch (e) { lastErr = e; /* published but not yet accepting / already torn down — bounded retry */ }
      }
    }
    if (Date.now() - t0 > timeoutMs) throw dump('no answering surface within ' + timeoutMs + ' ms');
    await sleep(250);
  }
}

/* launchPackagedHost(installRoot, extraEnv) →
 * { client, hostPid, kill(), tokenFile } */
async function launchPackagedHost(installRoot, extraEnv) {
  const exe = path.join(installRoot, 'Ralysnd Ember.exe');
  if (!fs.existsSync(exe)) throw new Error('packaged host exe not found: ' + exe);
  const tf = tokenFilePath();
  /* TIER-(B) FIX 1: the stale-file unlink is VERIFIED. A
   * token file that survives it (locked by a still-running
   * earlier host, or pinned by its protected DACL against
   * this session) would otherwise be mistaken for this
   * launch's publication and its dead port dialled. */
  try { fs.unlinkSync(tf); } catch {}
  if (fs.existsSync(tf)) {
    throw new Error('packaged host launch refused: the stale test-control token file could not be removed: ' + tf +
      ' — an earlier host may still hold it; refusing to dial a port this launch did not publish\n' +
      '  --- host log tail (' + hostLogPath() + ') ---\n' + logTail(hostLogPath(), 40) + '\n  --- end host log tail ---');
  }
  const child = spawn(exe, [], {
    env: { ...process.env, EMBER2050_TEST: '1', ...(extraEnv || {}) },
    windowsHide: true, stdio: 'ignore', detached: false,
  });
  const hostPid = child.pid;
  const hostState = { exited: false, exitCode: null, exitSignal: null, spawnError: null };
  child.on('error', (e) => { hostState.spawnError = e; });
  child.on('exit', (code, signal) => { hostState.exited = true; hostState.exitCode = code; hostState.exitSignal = signal; });
  const client = await waitForSurface({ tokenFile: tf, hostPid, hostState, logPath: hostLogPath(), timeoutMs: 60000 });
  return {
    /* hostState is exposed (TIER-(B) FIX 3) so a leg's
     * failure dump can state the host's exit state at
     * failure time instead of guessing from a bare
     * transport error. */
    client, hostPid, tokenFile: tf, hostState,
    async kill() {
      await new Promise((resolve) => execFile('taskkill.exe', ['/F', '/PID', String(hostPid)],
        { windowsHide: true }, () => resolve()));
    },
  };
}
module.exports = { launchPackagedHost, tokenFilePath, hostLogPath, pidAlive, waitFor, waitForSurface, logTail };
