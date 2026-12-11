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

/* ================= TIER-(B) FIX 6+7 — GPU launch args =====
 * CONVICTED (CI run 12, 46567598102, host stderr capture in
 * /tmp/ci12.log lines ~2240–2284): the packaged host died
 * ~1.2 s after process start, repeatedly, with
 *   ERROR:content\browser\gpu\gpu_process_host.cc:1038]
 *     GPU process launch failed: error_code=18
 *   FATAL:content\browser\gpu\gpu_data_manager_impl_private.cc:389]
 *     GPU process isn't usable. Goodbye.
 * That is Chromium's GPU process on the CI runner (no usable
 * GPU / GPU-process launch refused), NOT product code — the
 * same capture's breadcrumbs acquitted the Lantern path.
 * Fix 6 therefore added --disable-gpu as the FIRST app
 * argument — AND IT WAS NOT ENOUGH:
 * CONVICTED AGAIN (CI run 13, 46572925622, host stderr
 * capture in /tmp/ci13.log lines ~2247–2281): WITH
 * HOST_LAUNCH_ARGS=['--disable-gpu'] in place, leg (iii)'s
 * host opened its surface at 04:32:56.316 and STILL died:
 * 'GPU process launch failed: error_code=18' repeated, then
 * the same FATAL gpu_data_manager_impl_private.cc:389
 * 'GPU process isn't usable. Goodbye.' at 04:32:56.401.
 * On this Chromium generation --disable-gpu alone does NOT
 * stop the GPU process from being launched. Fix 7 therefore
 * adds --in-process-gpu as the SECOND argument: with the GPU
 * running in-process there is no gpu_process_host child to
 * fail, so the convicted FATAL mechanism (GpuDataManager
 * watching a dead GPU process) cannot occur. BOTH flags are
 * required — do NOT "simplify" this pair back to either flag
 * alone: run 12 proves the no-flag shape FATALs and run 13
 * proves the --disable-gpu-only shape FATALs. This is the
 * single shared constant for these flags: do NOT remove them
 * as "noise" — without them every tier-(b) leg dies before
 * its first surface call with the FATAL above. Packaged
 * Electron treats leading --flags in this position as
 * Chromium switches (consumed by Chromium before app argv is
 * read); the host's own argv handling is membership-only
 * (argv.includes('--uninstall-cleanup' / '--delete-data' /
 * '--shoot') in host/main-entry.js + main.js) and tolerates
 * unknown switches — verified for fix 6, see
 * 2050-fix-round-1.md. */
const HOST_LAUNCH_ARGS = ['--disable-gpu', '--in-process-gpu'];

function tokenFilePath() {
  return path.join(process.env.ProgramData, 'Ralysnd Ember', 'ember2050-test.json');
}
function hostLogPath() {
  return path.join(process.env.ProgramData, 'Ralysnd Ember', 'service.log');
}
/* ================= TIER-(B) FIX 5 — host stderr capture ====
 * Run 11's death shape (0x80000003, no WER, instant) fits a
 * native fatal (napi_fatal_error / libuv abort) whose message
 * goes to the process's STDERR. The launcher spawned the host
 * with stdio:'ignore' — that stderr was captured by NOBODY.
 * Now the host's stdout+stderr are piped to a per-leg capture
 * file beside the host log, and every failure dump in this
 * module (and the lantern leg's dump, via the returned
 * handle) prints its tail alongside the existing sections.
 * An EMPTY capture is stated explicitly: a GUI-subsystem exe
 * may produce no stderr even when redirected, and that
 * emptiness is itself evidence, not a missing section. */
function captureFilePath() {
  if (process.env.ProgramData) return path.join(process.env.ProgramData, 'Ralysnd Ember', 'ember2050-host-capture.log');
  return path.join(require('os').tmpdir(), 'Ralysnd Ember', 'ember2050-host-capture.log');
}
function captureTail(capturePath, lines) {
  const n = lines || 40;
  try {
    if (!capturePath || !fs.existsSync(capturePath)) {
      return '(no host stderr/stdout capture at ' + capturePath + ')';
    }
    const text = fs.readFileSync(capturePath, 'utf8');
    if (!text.trim()) {
      return '(host stderr/stdout capture is EMPTY — the packaged host produced no stderr/stdout ' +
        'even when redirected; for a GUI-subsystem exe this is itself evidence: a native fatal ' +
        'message, if any was emitted, did not reach the redirected stderr)';
    }
    return text.split(/\r?\n/).slice(-n).join('\n');
  } catch (e) {
    return '(host stderr/stdout capture unreadable: ' + String((e && e.message) || e) + ')';
  }
}
function formatCaptureSection(capturePath, lines) {
  return '--- host stderr/stdout capture (' + capturePath + ', tail) ---\n' +
    captureTail(capturePath, lines) + '\n--- end host stderr/stdout capture ---';
}
/* spawnCaptured(exe, args, { env, capturePath }) → { child,
 * hostState, capturePath } — spawns with stdout+stderr piped
 * into the capture file (truncated per launch) and maintains
 * the same live hostState record launchPackagedHost exposes.
 * Exported for the stub suite's stand-in proof. */
function spawnCaptured(exe, args, opts) {
  opts = opts || {};
  const capturePath = opts.capturePath || captureFilePath();
  let stream = null;
  try {
    fs.mkdirSync(path.dirname(capturePath), { recursive: true });
    stream = fs.createWriteStream(capturePath, { flags: 'w' });
  } catch { stream = null; }
  const child = spawn(exe, args || [], {
    env: opts.env || process.env,
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: false,
  });
  if (stream) {
    if (child.stdout) child.stdout.pipe(stream, { end: false });
    if (child.stderr) child.stderr.pipe(stream, { end: false });
    child.on('exit', () => { try { stream.end(); } catch {} });
  }
  const hostState = { exited: false, exitCode: null, exitSignal: null, spawnError: null };
  child.on('error', (e) => { hostState.spawnError = e; });
  child.on('exit', (code, signal) => { hostState.exited = true; hostState.exitCode = code; hostState.exitSignal = signal; });
  return { child, hostState, capturePath };
}
/* BUILD 2061 (FIX-LEG-SURVIVAL) — spawnDetached(exe, args, { env,
 * capturePath }) → { child, hostState, capturePath }.
 * The DAEMONIZE spawn shape, for the ONE leg that must leave
 * its host running after the leg itself exits (the 2061
 * uninstall-running leg). DIAGNOSED (CI run 48685257881,
 * Locks step): the old shape — spawnCaptured, piped stdio,
 * detached:false, no unref — passes on Linux and FAILS on
 * Windows: the child is dead after the parent's
 * process.exit(0). The mechanism is the Windows platform
 * rule Node documents, not a job object: "On Windows,
 * setting options.detached to true makes it possible for the
 * child process to continue running after the parent exits"
 * — and a detached process "will not stay running in the
 * background after the parent exits unless it is provided
 * with a stdio configuration that is not connected to the
 * parent". A non-detached child whose stdout/stderr pipes
 * are held by the parent does not survive the parent's exit
 * on Windows (console / stdio attachment teardown); on
 * POSIX the same shape survives, which is why the Linux
 * suite passed 152/0 while the Windows runner failed the
 * one survival check. The FIX-LEG-HANG premise ("no
 * kill-on-close job object ⇒ survives") was therefore
 * WRONG: absence of a job object is not sufficient on
 * Windows — detached + stdio-not-connected-to-the-parent +
 * unref is the documented necessary shape (Node docs,
 * child_process options.detached, verified 2026-12-11).
 *   Residual, stated honestly: detached does NOT take the
 * child out of a kill-on-close job object (Microsoft: "After
 * a process is associated with a job, by default any child
 * processes it creates using CreateProcess are also
 * associated with the job"; libuv sets no
 * CREATE_BREAKAWAY_FROM_JOB). A runner job teardown fires
 * at STEP end, not at parent exit, so it cannot explain
 * the mid-step failure in run 48685257881 — and the real
 * leg only needs the host alive inside the smoke step,
 * until the uninstall in that same step closes it — but if
 * a runner ever tore the tree down mid-step, no in-process
 * spawn shape could help; the smoke's pre-uninstall
 * Get-Process assertion stays the loud detector for that.
 *   This shape keeps the FIX-5 capture WITHOUT pipes: the
 * host's stdout+stderr go to the capture FILE (numeric
 * fds), so no pipe handle held by the leg keeps the loop
 * alive and no pipe breaks when the leg exits; the
 * parent-side fd copies are closed once CreateProcess has
 * inherited them (synchronous in uv_spawn). Do NOT use
 * this for the first-launch / lantern / r35 legs: they rely
 * on the live child handle for kill/health, which is
 * exactly what spawnCaptured gives them. */
function spawnDetached(exe, args, opts) {
  opts = opts || {};
  const capturePath = opts.capturePath || captureFilePath();
  let outFd = null;
  let errFd = null;
  try {
    fs.mkdirSync(path.dirname(capturePath), { recursive: true });
    outFd = fs.openSync(capturePath, 'w');
    errFd = fs.openSync(capturePath, 'w');
  } catch { outFd = null; errFd = null; }
  const stdio = (outFd !== null && errFd !== null) ? ['ignore', outFd, errFd] : 'ignore';
  const child = spawn(exe, args || [], {
    env: opts.env || process.env,
    windowsHide: true, stdio, detached: true,
  });
  child.unref();
  if (outFd !== null) { try { fs.closeSync(outFd); } catch {} }
  if (errFd !== null) { try { fs.closeSync(errFd); } catch {} }
  const hostState = { exited: false, exitCode: null, exitSignal: null, spawnError: null };
  child.on('error', (e) => { hostState.spawnError = e; });
  child.on('exit', (code, signal) => { hostState.exited = true; hostState.exitCode = code; hostState.exitSignal = signal; });
  return { child, hostState, capturePath };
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
      '  --- host log tail (' + logPath + ') ---\n' + logTail(logPath, 40) + '\n  --- end host log tail ---\n' +
      '  ' + formatCaptureSection(opts.capturePath || captureFilePath(), 40).replace(/\n/g, '\n  '));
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

/* ================= TIER-(B) FIX 8 — daemon voice dump ====
 * CI run 14 (46577456286): leg (vii) failed with the bare
 * sentence 'the management channel never opened' and NONE of
 * the real openvpn daemon's own log lines — the daemon had
 * died on a config fatal (see the leg's fixture comment:
 * check_ca_required, options.c) whose words the manager's
 * tailer HAD streamed into the host log, but the leg never
 * read the host log, and the daemon log file itself is
 * deleted by the manager's teardown before the failure state
 * publishes. daemonVoiceSection is the leg-side capture:
 * the host log scoped to content written since the leg
 * started (the lantern W-f offset discipline), filtered to
 * the session's needle (the tailer writes daemon lines as
 * 'ember-service: ovpn-<name> stdout: <line>'; proc-manager
 * writes the same proc name for start/exit lines). An empty
 * result is stated explicitly, never a blank section. */
function daemonVoiceSection(opts) {
  opts = opts || {};
  const logPath = opts.logPath || hostLogPath();
  const needle = opts.needle || '';
  let body = '';
  try {
    const text = fs.readFileSync(logPath, 'utf8');
    const since = (opts.offset && text.length >= opts.offset) ? text.slice(opts.offset) : text;
    const lines = since.split(/\r?\n/).filter((l) => !needle || l.includes(needle));
    body = lines.join('\n');
    if (!body) {
      body = '(no lines matching ' + JSON.stringify(needle) + ' in the host log since this leg started — ' +
        'the manager tailer streamed nothing for this session; the daemon log file itself is deleted ' +
        'by the manager teardown before the failure state publishes, so this log is the only surviving copy)';
    }
  } catch (e) {
    body = '(host log unreadable: ' + String((e && e.message) || e) + ')';
  }
  return '--- daemon voice (host log ' + logPath + ', lines matching ' + JSON.stringify(needle) +
    ' since this leg started) ---\n' + body + '\n--- end daemon voice ---';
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
  /* TIER-(B) FIX 5: the host is spawned through
   * spawnCaptured — stdout+stderr land in the per-leg
   * capture file instead of stdio:'ignore' (nobody's). */
  const t0 = Date.now();
  const { child, hostState, capturePath } = spawnCaptured(exe, HOST_LAUNCH_ARGS, {
    env: { ...process.env, EMBER2050_TEST: '1', ...(extraEnv || {}) },
    capturePath: captureFilePath(),
  });
  const hostPid = child.pid;
  const client = await waitForSurface({ tokenFile: tf, hostPid, hostState, logPath: hostLogPath(), capturePath, timeoutMs: 60000 });
  /* BUILD 2053 (checkpoint 8c optimisation gate): the packaged
   * cold start, spawn → the host's control surface answering
   * (boot + converge + first state are all behind that surface),
   * printed as a MEASURE line for the gate's record. */
  const coldStartMs = Date.now() - t0;
  console.log('MEASURE host cold-start spawn→surface: ' + coldStartMs + ' ms (pid ' + hostPid + ')');
  return {
    coldStartMs,
    /* hostState is exposed (TIER-(B) FIX 3) so a leg's
     * failure dump can state the host's exit state at
     * failure time instead of guessing from a bare
     * transport error. capturePath/captureTail (FIX 5) give
     * every leg the host's stderr/stdout tail for its dumps. */
    client, hostPid, tokenFile: tf, hostState, capturePath,
    captureTail: (lines) => captureTail(capturePath, lines),
    async kill() {
      await new Promise((resolve) => execFile('taskkill.exe', ['/F', '/PID', String(hostPid)],
        { windowsHide: true }, () => resolve()));
    },
  };
}
/* BUILD 2061 (FIX-LEG-SURVIVAL) — launchDetachedPackagedHost:
 * launchPackagedHost's twin for the ONE leg that leaves the
 * host running (the 2061 uninstall-running leg). Identical
 * launch + verified-unlink + waitForSurface discipline, but
 * the host is spawned through spawnDetached (detached +
 * file-backed stdio + unref) instead of spawnCaptured, so
 * the leg's process.exit(0) leaves the host alive on
 * Windows. The returned kill() is unchanged (the failure
 * path still taskkills the host; the success path never
 * calls it — the uninstaller closes the host, and the
 * smoke finally force-stops 'Ralysnd Ember' if it does
 * not). */
async function launchDetachedPackagedHost(installRoot, extraEnv) {
  const exe = path.join(installRoot, 'Ralysnd Ember.exe');
  if (!fs.existsSync(exe)) throw new Error('packaged host exe not found: ' + exe);
  const tf = tokenFilePath();
  try { fs.unlinkSync(tf); } catch {}
  if (fs.existsSync(tf)) {
    throw new Error('packaged host launch refused: the stale test-control token file could not be removed: ' + tf +
      ' — an earlier host may still hold it; refusing to dial a port this launch did not publish\n' +
      '  --- host log tail (' + hostLogPath() + ') ---\n' + logTail(hostLogPath(), 40) + '\n  --- end host log tail ---');
  }
  const t0 = Date.now();
  const { child, hostState, capturePath } = spawnDetached(exe, HOST_LAUNCH_ARGS, {
    env: { ...process.env, EMBER2050_TEST: '1', ...(extraEnv || {}) },
    capturePath: captureFilePath(),
  });
  const hostPid = child.pid;
  const client = await waitForSurface({ tokenFile: tf, hostPid, hostState, logPath: hostLogPath(), capturePath, timeoutMs: 60000 });
  const coldStartMs = Date.now() - t0;
  console.log('MEASURE host cold-start spawn→surface: ' + coldStartMs + ' ms (pid ' + hostPid + ')');
  return {
    coldStartMs,
    client, hostPid, tokenFile: tf, hostState, capturePath,
    captureTail: (lines) => captureTail(capturePath, lines),
    async kill() {
      await new Promise((resolve) => execFile('taskkill.exe', ['/F', '/PID', String(hostPid)],
        { windowsHide: true }, () => resolve()));
    },
  };
}
module.exports = { launchPackagedHost, launchDetachedPackagedHost, tokenFilePath, hostLogPath, pidAlive, waitFor, waitForSurface, logTail,
  captureFilePath, captureTail, formatCaptureSection, spawnCaptured, spawnDetached, HOST_LAUNCH_ARGS, daemonVoiceSection };
