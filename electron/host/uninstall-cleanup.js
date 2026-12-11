'use strict';
/* BUILD 2050 (R-42/R-43) — the headless uninstall cleanup body.
 *
 * This module is the successor of the Go service's
 * `ember-service uninstall` verb (core/cmd/ember-service/
 * install_windows.go: uninstallElevated + removeAWGTunnelServices
 * + removeOvpnAdapter + uninstall_plan.go). In 2050 there is no
 * service binary: Inno runs the installed app exe as
 *   "Ralysnd Ember.exe" --uninstall-cleanup [--delete-data]
 * before any file is deleted, and a non-zero exit aborts the
 * uninstall (R-41 — the RemoveBundledServices discipline).
 *
 * Duties, in order (R-42):
 *   0. (BUILD 2055, WS3/B1) Disarm the kill switch via the
 *      staged helper <installRoot>\core\ember-killswitch.exe
 *      with argv ['disarm']. The kill switch's WFP rules are
 *      STATIC since BUILD 2059 Phase 4 (D-01) — a reboot
 *      clears them, but they survive uninstall (BFE keeps
 *      running while the uninstaller deletes files) — and
 *      their only permitted egress programs are the engine
 *      exes the uninstaller is about to delete, so leaving
 *      them armed would brick the machine's networking with
 *      no Ember left to disarm them. This step runs FIRST,
 *      while the install tree (and the helper) still exists,
 *      and BEFORE any file-deletion duty below. A FAILED
 *      disarm is aggregated into failures exactly like duty 1
 *      (cleanup reports not-ok and the uninstall aborts); a
 *      MISSING helper is NOT a failure — pre-2055 installs
 *      never staged it and have no kill-switch rules — and is
 *      logged as skipped.
 *   1. Enumerate every `AmneziaWGTunnel$*` service, stop-prove
 *      each (sc stop + poll until STOPPED), delete it, and wait
 *      until the SCM agrees it is gone. Failures are AGGREGATED
 *      and returned — an orphaned auto-start tunnel pointing at
 *      a deleted conf is the hazard this exists to prevent
 *      (2048 F-16a), so one bad tunnel never hides another.
 *   2. Remove the `Ralysnd Ember OpenVPN` adapter via the
 *      bundled tapctl.exe — log-but-continue, as in 2049 (F-12):
 *      a missing tapctl or a failed delete never fails cleanup.
 *   3. Data: with deleteData, remove %ProgramData%\Ralysnd Ember
 *      and %ProgramData%\Lantern wholesale (2048 F-14/F-16b).
 *      On keep, remove NOTHING outside the install dir — and
 *      this module never touches the install dir at all (Inno
 *      owns it): warp.json, the wireguard confs, the host log
 *      and the Lantern data all survive a keep-uninstall (L-6).
 *   BUILD 2061 (W-UNINSTALL, b): when the run fails, the
 *   aggregated failure list is ALSO written to
 *   <installRoot>\uninstall-cleanup-failures.txt (one failure
 *   per line; a stale copy from an earlier run is removed at
 *   the start, and a clean run writes no file) so Inno can
 *   show the list in its abort message instead of only an
 *   exit code. The write is best-effort and never changes
 *   the verdict.
 *
 * There is deliberately NO RalysndEmberService handling here:
 * on a 2050 uninstall that registration is already gone (the
 * 2050 installer's §2.8 sequence deleted it at upgrade; a fresh
 * 2050 install never created it).
 *
 * INTEGRATOR WIRING (one line in main.js's early-arg gate,
 * which the foundation built before the single-instance lock):
 *   if (process.argv.includes('--uninstall-cleanup')) {
 *     const { runUninstallCleanup } = require('./host/uninstall-cleanup');
 *     runUninstallCleanup({ deleteData: process.argv.includes('--delete-data') })
 *       .then((r) => process.exit(r.ok ? 0 : 1))
 *       .catch(() => process.exit(1));
 *   }
 * (replacing the foundation's loud exit-1 placeholder body;
 * the gate's position — before the lock, windowless — is
 * already correct and must not move.)
 *
 * Testability: every machine touch goes through injectable
 * deps ({ run, fsx, log, programData, installRoot, pollMs,
 * stopTimeoutMs, goneTimeoutMs }) so the stub suite can drive
 * faked sc.exe/tapctl.exe outputs on any platform. `run(file,
 * args)` resolves { code, stdout, stderr } and never rejects
 * for a non-zero exit (sc query of an absent service exits
 * 1060 — that is data, not an exception). */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const AWG_TUNNEL_PREFIX = 'AmneziaWGTunnel$';
const OVPN_ADAPTER_NAME = 'Ralysnd Ember OpenVPN';
const FAILURE_REPORT_NAME = 'uninstall-cleanup-failures.txt';
// BUILD 2061 (GATE, M4): helper output folded into a failure
// line (or the log) is truncated to 500 chars — a chatty
// helper must not make the failure report megabytes or the
// Inno abort message box enormous. The exit code and the
// head of the output (the diagnosis) are what survive.
const FAILURE_OUTPUT_MAX = 500;
function truncHelperOutput(s) {
  const t = String(s == null ? '' : s).trim();
  return t.length > FAILURE_OUTPUT_MAX ? t.slice(0, FAILURE_OUTPUT_MAX) + '…' : t;
}
const SC_ABSENT = 1060;               // ERROR_SERVICE_DOES_NOT_EXIST
const STOP_POLL_MS = 500;             // 2049 StopServiceAndWait shape
const STOP_TIMEOUT_MS = 30 * 1000;
const GONE_POLL_MS = 500;
const GONE_TIMEOUT_MS = 15 * 1000;    // Go waitNamedServiceGone budget
/* BUILD 2061 (SMOKE-TIMEOUT): CI run 48670392879 hung 14m36s
 * inside unins000.exe's unbounded Exec wait on this module's
 * --uninstall-cleanup child — one of the timeout-less execFile
 * calls below never returned, and nothing in the chain had a
 * ceiling. Every child spawn now carries a 30 s timeout and
 * the whole cleanup a 120 s deadline (R-41: a timeout converts
 * the hang into a LOUD ABORT — exit 1, Inno deletes nothing —
 * never into a skipped gate). */
const DEFAULT_RUN_TIMEOUT_MS = 30 * 1000;
const CLEANUP_DEADLINE_MS = 120 * 1000;

function defaultScExe(env) {
  const root = (env && env.SystemRoot) || 'C:\\Windows';
  return path.join(root, 'System32', 'sc.exe');
}

/* BUILD 2061 (SMOKE-TIMEOUT): the execFile options carry
 * timeout (default 30 s, overridable via opts.timeoutMs for
 * the stub suite). A timeout kills the child; Node reports it
 * as an error with a null/non-numeric code and killed=true
 * (verified firsthand on Node v24.22.1: {code: null,
 * killed: true, signal: 'SIGTERM'} — NOT the string
 * 'ETIMEDOUT' a second opinion claimed), so the existing
 * non-number branch already resolves it as code -1 — and the
 * explicit 'timed out after Ns' note below makes the failure
 * line name the timeout instead of only 'Command failed'. A
 * timeout therefore aggregates as a failure exactly like a
 * non-zero exit: the uninstall aborts loudly (R-41). */
function defaultRun(file, args, opts) {
  const timeoutMs = (opts && opts.timeoutMs != null) ? opts.timeoutMs : DEFAULT_RUN_TIMEOUT_MS;
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, maxBuffer: 4 << 20, timeout: timeoutMs },
      (err, stdout, stderr) => {
        if (err && typeof err.code !== 'number') {
          // Spawn failure (binary missing/unlaunchable): surface
          // as a non-zero code with the message in stderr.
          const timedOut = err.killed === true || err.code === 'ETIMEDOUT';
          const note = timedOut ? ' (timed out after ' + Math.round(timeoutMs / 1000) + 's)' : '';
          resolve({ code: -1, stdout: String(stdout || ''), stderr: String(stderr || '') + String(err.message || err) + note });
          return;
        }
        resolve({ code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
  });
}

function defaultLog() {
  // Install-time logging (R-37): the helper's lines land in the
  // host log at the old service.log path, so an uninstall's
  // evidence survives even though no app start follows it.
  try {
    const { HostLog } = require('./host-log');
    const hl = new HostLog({});
    return {
      log: (line) => hl.log('ember-host: uninstall-cleanup: ' + line),
      close: () => hl.close(),
    };
  } catch {
    return { log: (line) => { try { process.stderr.write('uninstall-cleanup: ' + line + '\n'); } catch {} }, close: () => {} };
  }
}

/* sc.exe output parsing — pure, pinned by the stub suite. */
function parseServiceNames(queryAllStdout) {
  const names = [];
  for (const line of String(queryAllStdout || '').split(/\r?\n/)) {
    const m = /^\s*SERVICE_NAME:\s*(.+?)\s*$/.exec(line);
    if (m) names.push(m[1]);
  }
  return names;
}

/* Returns the numeric STATE from `sc query` output
 * (1 STOPPED, 2 START_PENDING, 3 STOP_PENDING, 4 RUNNING, …)
 * or null when no STATE line is present. */
function parseServiceState(queryStdout) {
  const m = /STATE\s*:\s*(\d+)\s/.exec(String(queryStdout || ''));
  return m ? parseInt(m[1], 10) : null;
}

function isAWGTunnelService(name) {
  return String(name).startsWith(AWG_TUNNEL_PREFIX);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* createCleanup(deps) — the testable core. runUninstallCleanup
 * below is the production entry the integrator wires. */
function createCleanup(deps) {
  deps = deps || {};
  const run = deps.run || defaultRun;
  const fsx = deps.fsx || fs;
  const logger = deps.log || null; // {log(line)} or fn(line)
  const logLine = (line) => {
    if (!logger) return;
    try { if (typeof logger === 'function') logger(line); else logger.log(line); } catch {}
  };
  const scExe = deps.scExe || defaultScExe(process.env);
  const programData = deps.programData ||
    (process.env.ProgramData || 'C:\\ProgramData');
  /* BUILD 2057 (L-14): a stat probe distinguishes "missing"
   * from "could not stat". Only a NOT_FOUND-class error
   * (ENOENT / ENOTDIR — the code on a real fs error, or the
   * bare message shape the stub suites throw) means the file
   * is absent. Every other error (EPERM above all) is
   * returned to the caller, which logs it and ACTS — the old
   * shape folded every stat error into "missing", so an
   * EPERM on the kill-switch helper silently skipped the
   * disarm while cleanup reported success, and static
   * WFP rules could survive the uninstall. */
  function statProbe(p) {
    try { fsx.statSync(p); return { exists: true, missing: false, error: null }; }
    catch (e) {
      const msg = String((e && e.message) || e);
      const missing = !!e && (e.code === 'ENOENT' || e.code === 'ENOTDIR' ||
        /(^|\b)ENOENT\b/.test(msg) || /(^|\b)ENOTDIR\b/.test(msg));
      return { exists: false, missing, error: e };
    }
  }
  const pollMs = deps.pollMs != null ? deps.pollMs : STOP_POLL_MS;
  const stopTimeoutMs = deps.stopTimeoutMs != null ? deps.stopTimeoutMs : STOP_TIMEOUT_MS;
  const goneTimeoutMs = deps.goneTimeoutMs != null ? deps.goneTimeoutMs : GONE_TIMEOUT_MS;

  /* BUILD 2061 (W-UNINSTALL, b): the aggregated failure list is
   * written to <installRoot>\uninstall-cleanup-failures.txt so
   * Inno can show it in the abort message instead of only an
   * exit code. The path is deps.failureReportPath when given,
   * else the install root's file; null when neither is known
   * (no report then — the exit code is still the verdict).
   * The file is best-effort and NEVER affects ok/failures: a
   * report write that cannot happen (read-only tree, a stub
   * fsx without writeFileSync) must not turn a good cleanup
   * bad, and a failed cleanup is still reported by exit 1
   * even if the report itself could not be written. */
  const failureReportPath = deps.failureReportPath ||
    (deps.installRoot ? path.join(deps.installRoot, FAILURE_REPORT_NAME) : null);
  function writeFailureReport(failures) {
    if (!failureReportPath || typeof fsx.writeFileSync !== 'function') return false;
    try {
      fsx.writeFileSync(failureReportPath, failures.join('\r\n') + '\r\n', 'utf8');
      return true;
    } catch (e) {
      logLine('WARNING: could not write the failure report at ' + failureReportPath +
        ' (' + String((e && e.message) || e) + ') — the exit code still reports the failure');
      return false;
    }
  }
  function removeStaleFailureReport() {
    if (!failureReportPath || typeof fsx.unlinkSync !== 'function') return;
    try { fsx.unlinkSync(failureReportPath); } catch {}
  }

  async function queryState(name) {
    const r = await run(scExe, ['query', name]);
    if (r.code === SC_ABSENT) return { absent: true, state: null };
    if (r.code !== 0) return { absent: false, state: null, error: 'sc query exited ' + r.code };
    return { absent: false, state: parseServiceState(r.stdout) };
  }

  /* Stop-prove one service: already STOPPED/absent is proven;
   * otherwise sc stop, then poll until STOPPED or absent.
   * Returns null on proof, an error string otherwise. */
  async function stopProve(name) {
    let q = await queryState(name);
    if (q.absent || q.state === 1) return null;
    if (q.error) return q.error;
    await run(scExe, ['stop', name]); // exit code is not proof; the poll is
    const deadline = Date.now() + stopTimeoutMs;
    for (;;) {
      q = await queryState(name);
      if (q.absent || q.state === 1) return null;
      if (q.error) return q.error;
      if (Date.now() >= deadline) {
        return 'did not stop within ' + Math.round(stopTimeoutMs / 1000) + 's (state ' + q.state + ')';
      }
      await sleep(pollMs);
    }
  }

  async function waitGone(name) {
    const deadline = Date.now() + goneTimeoutMs;
    for (;;) {
      const q = await queryState(name);
      if (q.absent) return true;
      if (Date.now() >= deadline) return false;
      await sleep(pollMs);
    }
  }

  async function removeAWGTunnels(failures) {
    const all = await run(scExe, ['query', 'state=', 'all']);
    if (all.code !== 0) {
      failures.push('list services to find AmneziaWG tunnels: sc query exited ' + all.code);
      return;
    }
    const names = parseServiceNames(all.stdout).filter(isAWGTunnelService);
    logLine('found ' + names.length + ' AmneziaWG tunnel service(s) to remove');
    for (const name of names) {
      const stopErr = await stopProve(name);
      if (stopErr) { failures.push('stop ' + name + ': ' + stopErr); continue; }
      const del = await run(scExe, ['delete', name]);
      // 1060 on delete = raced away between listing and deleting:
      // the wait-gone poll below is the real verdict either way.
      if (del.code !== 0 && del.code !== SC_ABSENT) {
        failures.push('delete ' + name + ': sc delete exited ' + del.code);
        continue;
      }
      if (!(await waitGone(name))) {
        failures.push(name + ' is still pending deletion');
        continue;
      }
      logLine('removed tunnel service ' + name);
    }
  }

  /* BUILD 2055 (WS3/B1): disarm the kill switch. The helper
   * path resolves the way this module resolves its other
   * install-tree paths (the tapctl step below): an explicit
   * deps.killswitchPath wins, otherwise <installRoot>\core\
   * ember-killswitch.exe — the staged path killswitch-helper.js
   * resolves for the live host — probed with fsx.statSync. A
   * missing helper (or no install root to resolve it from) is
   * a logged skip, never a failure: installs predating 2055
   * have no helper and no kill-switch rules. A helper that
   * runs and exits non-zero DOES aggregate a failure, exactly
   * as removeAWGTunnels does — the rules it failed to remove
   * are static (they survive the uninstall — BFE keeps running)
   * and would outlive the uninstall. */
  async function disarmKillSwitch(failures) {
    let helper = deps.killswitchPath || null;
    if (!helper && deps.installRoot) {
      helper = path.join(deps.installRoot, 'core', 'ember-killswitch.exe');
    }
    if (!helper) {
      logLine('no install root known — kill switch disarm skipped (no helper path to run)');
      return;
    }
    const probe = statProbe(helper);
    if (!probe.exists && probe.missing) {
      logLine('no staged ember-killswitch.exe at ' + helper + ' — kill switch disarm skipped (nothing to disarm)');
      return;
    }
    if (!probe.exists) {
      // L-14: stat failed for a reason OTHER than absence —
      // never a silent skip. Log it loudly and attempt the
      // disarm anyway: the run's own exit code is the real
      // verdict, and a failed run aggregates a failure below.
      logLine('WARNING: could not stat the staged ember-killswitch.exe at ' + helper + ' (' +
        String((probe.error && probe.error.message) || probe.error) +
        ') — attempting the kill switch disarm anyway (a silent skip could leave static WFP rules armed)');
    }
    const r = await run(helper, ['disarm']);
    if (r.code !== 0) {
      failures.push('disarm the kill switch: ember-killswitch disarm exited ' + r.code +
        ' (output: ' + truncHelperOutput(r.stdout + ' ' + r.stderr) + ')');
      return;
    }
    logLine('disarmed the kill switch via ' + helper);
  }

  /* R-43: log-but-continue — never pushes into failures. */
  async function removeOvpnAdapter() {
    /* BUILD 2059: tapctl is resolved directly, not through
     * core-paths — the tapctl table entry died with OpenVPN
     * in the 2059 cut, but this duty (D-18 residue removal,
     * one upgrade cycle) still needs the staged path. */
    let tapctl = deps.tapctlPath || null;
    if (!tapctl && deps.installRoot) {
      tapctl = path.join(deps.installRoot, 'openvpn', 'tapctl.exe');
    }
    if (!tapctl) {
      logLine('no install root known — the "' + OVPN_ADAPTER_NAME + '" adapter, if present, was left in place');
      return;
    }
    const probe = statProbe(tapctl);
    if (!probe.exists && probe.missing) {
      logLine('no staged tapctl.exe at ' + tapctl + ' — the "' + OVPN_ADAPTER_NAME + '" adapter, if present, was left in place');
      return;
    }
    if (!probe.exists) {
      // L-14 (same pattern as the disarm above): a non-absence
      // stat error is logged, never folded into "missing" —
      // attempt the delete; its outcome is logged either way
      // (this duty stays log-but-continue, R-43).
      logLine('WARNING: could not stat the staged tapctl.exe at ' + tapctl + ' (' +
        String((probe.error && probe.error.message) || probe.error) +
        ') — attempting the "' + OVPN_ADAPTER_NAME + '" adapter delete anyway');
    }
    const r = await run(tapctl, ['delete', '--name', OVPN_ADAPTER_NAME]);
    if (r.code !== 0) {
      logLine('tapctl delete of the "' + OVPN_ADAPTER_NAME + '" adapter failed (continuing): exit ' + r.code +
        ' (output: ' + truncHelperOutput(r.stdout + ' ' + r.stderr) + ')');
    } else {
      logLine('removed the "' + OVPN_ADAPTER_NAME + '" OpenVPN adapter via ' + tapctl);
    }
  }

  /* BUILD 2061 (SMOKE-TIMEOUT): the overall deadline. The
   * duties below are each bounded on paper (30 s stop-prove,
   * 15 s wait-gone, 30 s per child spawn) but the 48670392879
   * hang proves a bound on paper is not a bound in fact — a
   * duty that never returns must still end the run. The
   * deadline (default 120 s, deps.cleanupDeadlineMs for the
   * stub suite) races the body and returns {ok:false} with a
   * named timeout failure, so process.exit always fires and
   * the wiring's exit 1 aborts the uninstall loudly (R-41).
   * The race winner is the verdict: if the body is still
   * running when the deadline fires, the process exits on the
   * timeout verdict — no duty's late completion can flip it
   * back to success, and Inno deletes nothing on exit 1. */
  const cleanupDeadlineMs = deps.cleanupDeadlineMs != null ? deps.cleanupDeadlineMs : CLEANUP_DEADLINE_MS;

  async function runCleanup(opts) {
    let timer = null;
    const deadline = new Promise((resolve) => {
      timer = setTimeout(() => {
        const msg = 'uninstall cleanup timed out after ' + Math.round(cleanupDeadlineMs / 1000) +
          's — a duty never returned; the uninstall aborts (nothing was deleted)';
        logLine(msg);
        resolve({ ok: false, failures: [msg], reportPath: null, timedOut: true });
      }, cleanupDeadlineMs);
    });
    try {
      return await Promise.race([doRunCleanup(opts), deadline]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function doRunCleanup(opts) {
    const deleteData = !!(opts && opts.deleteData);
    const failures = [];
    // BUILD 2061 (b): a stale report from an earlier failed
    // uninstall is removed FIRST, so a list Inno shows for
    // this run is always this run's.
    removeStaleFailureReport();
    logLine('starting (deleteData=' + deleteData + ')');
    // BUILD 2061 (SMOKE-TIMEOUT): a 'running …' line before
    // each duty, so the host log names the stalled duty the
    // next time a run hangs instead of ending in silence.
    logLine('running kill-switch disarm …');
    await disarmKillSwitch(failures);
    logLine('running AmneziaWG tunnel removal …');
    await removeAWGTunnels(failures);
    logLine('running OpenVPN adapter removal …');
    await removeOvpnAdapter();
    if (deleteData) {
      logLine('running data-folder deletion …');
      for (const dir of [path.join(programData, 'Ralysnd Ember'), path.join(programData, 'Lantern')]) {
        try {
          fsx.rmSync(dir, { recursive: true, force: true });
          logLine('deleted data folder ' + dir);
        } catch (e) {
          failures.push('delete the data folder ' + dir + ': ' + (e && e.message ? e.message : String(e)));
        }
      }
    } else {
      logLine('keep-data: nothing outside the install dir was removed');
    }
    if (failures.length) {
      logLine('INCOMPLETE: ' + failures.join('; '));
      // BUILD 2061 (b): the aggregated list lands in the
      // report file for Inno's abort message.
      if (writeFailureReport(failures)) logLine('failure report written to ' + failureReportPath);
    } else logLine('complete');
    return { ok: failures.length === 0, failures, reportPath: failures.length ? failureReportPath : null };
  }

  return { runCleanup, stopProve, waitGone, queryState };
}

/* The single production entry (see the wiring note above).
 * opts: { deleteData, ...deps } — deps exist for the suite. */
async function runUninstallCleanup(opts) {
  opts = opts || {};
  const ownLog = !opts.log;
  const logger = opts.log || defaultLog();
  const cleanup = createCleanup({
    ...opts,
    log: logger,
    installRoot: opts.installRoot || path.dirname(process.execPath),
  });
  try {
    return await cleanup.runCleanup({ deleteData: !!opts.deleteData });
  } finally {
    if (ownLog && logger && typeof logger.close === 'function') {
      try { logger.close(); } catch {}
    }
  }
}

module.exports = {
  runUninstallCleanup, createCleanup, defaultRun,
  parseServiceNames, parseServiceState, isAWGTunnelService,
  AWG_TUNNEL_PREFIX, OVPN_ADAPTER_NAME, FAILURE_REPORT_NAME, SC_ABSENT,
  STOP_POLL_MS, STOP_TIMEOUT_MS, GONE_TIMEOUT_MS,
  DEFAULT_RUN_TIMEOUT_MS, CLEANUP_DEADLINE_MS,
};
