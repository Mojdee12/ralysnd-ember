'use strict';
/* BUILD 2059 Phase 4 (D-02 / D-29) — the Windows service seam:
 * the host's ONLY way to talk to the Service Control Manager
 * for the two Phase 4 jobs that need it:
 *
 *   - D-02: FirefoxVPNTun demand-start — tun-manager starts
 *     the service on demand before a Mozilla TUN session and
 *     stops it again when the session ends (sc.exe start/stop
 *     + poll until the STATE proves it, never the exit code
 *     alone — the wireguard-windows per-tunnel lifecycle
 *     shape: services exist but start on demand).
 *   - D-29: converge steps 4/5 — the read-only enumerator
 *     (list every AmneziaWGTunnel$* service with its STATE)
 *     and the stop-proved delete of a RUNNING vendor tunnel
 *     whose owning app is not running, plus the FirefoxVPNTun
 *     session observer (query the TUN service state).
 *
 * Every machine touch goes through injectable deps
 * ({ run, scExe, log, pollMs, timeouts }) so the stub suite
 * drives faked sc.exe outputs on any platform. run(file, args)
 * resolves { code, stdout, stderr } and never rejects for a
 * non-zero exit (sc query of an absent service exits 1060 —
 * that is data, not an exception) — the uninstall-cleanup
 * module's exact contract, reused here. The service-name
 * parsers are imported from uninstall-cleanup (the one place
 * they already live); the (name, state) entry parser below is
 * new — `sc query state= all` carries the STATE per service
 * and step 5 needs it without a second SCM round-trip per
 * tunnel.
 *
 * Ownership (step 5): a vendor tunnel is Ember's only when
 * its BINARY_PATH_NAME (`sc.exe qc`) sits under the Ember
 * install root — the 2058 wg-manager installed tunnels from
 * the amneziawg.exe staged in the Ember tree, so an Ember
 * tunnel's binary path starts with the install root and a
 * separately-installed AmneziaWG client's does not. An
 * unparseable/absent binary path is FOREIGN (fail closed —
 * left alone, logged). For Ember-owned tunnels the "owning
 * app is not running" condition holds by construction in
 * this build: the only driver that ever created them
 * (wg-manager.js) was deleted in the Phase 1 cut, so no
 * live Ember code can own one.
 *
 * No new service is ever CREATED here and no start type is
 * ever changed here — this module only starts/stops/deletes
 * services that already exist. */

const path = require('path');
const { execFile } = require('child_process');
const { parseServiceState, isAWGTunnelService, SC_ABSENT } = require('./uninstall-cleanup');

const TUN_SERVICE_NAME = 'FirefoxVPNTun';
const SERVICE_STATE = { STOPPED: 1, START_PENDING: 2, STOP_PENDING: 3, RUNNING: 4 };
const POLL_MS = 500;                // 2049 StopServiceAndWait shape
const START_TIMEOUT_MS = 15 * 1000; // tunservice waitForService budget
const STOP_TIMEOUT_MS = 30 * 1000;  // uninstall-cleanup stopProve budget
const GONE_TIMEOUT_MS = 15 * 1000;  // Go waitNamedServiceGone budget

function defaultScExe(env) {
  const root = (env && env.SystemRoot) || 'C:\\Windows';
  return path.join(root, 'System32', 'sc.exe');
}

function defaultRun(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, maxBuffer: 4 << 20 },
      (err, stdout, stderr) => {
        if (err && typeof err.code !== 'number') {
          // Spawn failure (binary missing/unlaunchable): surface
          // as a non-zero code with the message in stderr.
          resolve({ code: -1, stdout: String(stdout || ''), stderr: String(stderr || '') + String(err.message || err) });
          return;
        }
        resolve({ code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
      });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* parseServiceEntries(queryAllStdout) → [{ name, state }] —
 * one entry per SERVICE_NAME block, state from the STATE line
 * that follows it (numeric, or null when the block carries
 * none). Pure, pinned by the stub suite. */
function parseServiceEntries(queryAllStdout) {
  const entries = [];
  let cur = null;
  for (const line of String(queryAllStdout || '').split(/\r?\n/)) {
    const nameM = /^\s*SERVICE_NAME:\s*(.+?)\s*$/.exec(line);
    if (nameM) {
      cur = { name: nameM[1], state: null };
      entries.push(cur);
      continue;
    }
    if (cur) {
      const stateM = /^\s*STATE\s*:\s*(\d+)\s/.exec(line);
      if (stateM) cur.state = parseInt(stateM[1], 10);
    }
  }
  return entries;
}

/* parseServiceBinaryPath(queryConfigStdout) → the
 * BINARY_PATH_NAME value, or null when no such line is
 * present. Pure, pinned by the stub suite. */
function parseServiceBinaryPath(queryConfigStdout) {
  const m = /^\s*BINARY_PATH_NAME\s*:\s*(.+?)\s*$/m.exec(String(queryConfigStdout || ''));
  return m ? m[1] : null;
}

/* stripBinaryPathQuotes(p) → the executable path without
 * surrounding quotes, for the prefix comparison. */
function stripBinaryPathQuotes(p) {
  let s = String(p || '').trim();
  if (s.length >= 2 && s.startsWith('"')) {
    const close = s.indexOf('"', 1);
    if (close > 0) s = s.slice(1, close);
  }
  return s;
}

function createWinService(deps) {
  deps = deps || {};
  const run = deps.run || defaultRun;
  const logger = deps.log || null;
  const logLine = (line) => {
    if (!logger) return;
    try { if (typeof logger === 'function') logger(line); else logger.log(line); } catch {}
  };
  const scExe = deps.scExe || defaultScExe(process.env);
  const pollMs = deps.pollMs != null ? deps.pollMs : POLL_MS;
  const startTimeoutMs = deps.startTimeoutMs != null ? deps.startTimeoutMs : START_TIMEOUT_MS;
  const stopTimeoutMs = deps.stopTimeoutMs != null ? deps.stopTimeoutMs : STOP_TIMEOUT_MS;
  const goneTimeoutMs = deps.goneTimeoutMs != null ? deps.goneTimeoutMs : GONE_TIMEOUT_MS;
  const sleepFn = deps.sleep || sleep;

  /* query(name) → { absent, state, error? } — the STATE
   * number (1 STOPPED, 4 RUNNING, …) or null when the query
   * answered but carried no STATE line. 1060 = absent. */
  async function query(name) {
    const r = await run(scExe, ['query', name]);
    if (r.code === SC_ABSENT) return { absent: true, state: null };
    if (r.code !== 0) return { absent: false, state: null, error: 'sc query exited ' + r.code };
    return { absent: false, state: parseServiceState(r.stdout) };
  }

  /* listServiceEntries() → [{ name, state }] for EVERY
   * service — the read-only enumerator. Throws on an sc
   * failure: a caller that cannot list must fail loudly,
   * never silently report "no tunnels". */
  async function listServiceEntries() {
    const r = await run(scExe, ['query', 'state=', 'all']);
    if (r.code !== 0) throw new Error('list services: sc query exited ' + r.code);
    return parseServiceEntries(r.stdout);
  }

  /* listAmneziaWGTunnels() → [{ name, state }] — the
   * read-only vendor-tunnel enumerator (D-29 step 5). */
  async function listAmneziaWGTunnels() {
    const all = await listServiceEntries();
    return all.filter((e) => isAWGTunnelService(e.name));
  }

  /* serviceBinaryPath(name) → { absent, path, error? } —
   * the BINARY_PATH_NAME from `sc.exe qc`. */
  async function serviceBinaryPath(name) {
    const r = await run(scExe, ['qc', name]);
    if (r.code === SC_ABSENT) return { absent: true, path: null };
    if (r.code !== 0) return { absent: false, path: null, error: 'sc qc exited ' + r.code };
    return { absent: false, path: parseServiceBinaryPath(r.stdout) };
  }

  /* isEmberOwnedService(name, installRoot) → bool — true
   * only when the service's binary path sits under the Ember
   * install root. False on every doubt (absent service,
   * unreadable config, unparseable path) — fail closed. */
  async function isEmberOwnedService(name, installRoot) {
    if (!installRoot) return false;
    const qc = await serviceBinaryPath(name);
    if (qc.absent || qc.error || !qc.path) {
      logLine('service ownership: ' + name + ' is NOT treated as Ember-owned (' +
        (qc.absent ? 'absent' : qc.error || 'no binary path in sc qc output') + ') — left alone');
      return false;
    }
    const bin = stripBinaryPathQuotes(qc.path).replace(/\//g, '\\').toLowerCase();
    const root = String(installRoot).replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
    return bin === root || bin.startsWith(root + '\\');
  }

  /* startService(name) → { started, alreadyRunning, absent,
   * state, error? } — sc start + poll until RUNNING. The
   * exit code is NOT proof (start returns once the start is
   * accepted); the poll is. */
  async function startService(name) {
    let q = await query(name);
    if (q.absent) return { started: false, alreadyRunning: false, absent: true, state: null };
    if (q.error) return { started: false, alreadyRunning: false, absent: false, state: null, error: q.error };
    if (q.state === SERVICE_STATE.RUNNING) return { started: false, alreadyRunning: true, absent: false, state: q.state };
    await run(scExe, ['start', name]); // exit code is not proof; the poll is
    const deadline = Date.now() + startTimeoutMs;
    for (;;) {
      q = await query(name);
      if (q.absent) return { started: false, alreadyRunning: false, absent: true, state: null };
      if (q.error) return { started: false, alreadyRunning: false, absent: false, state: null, error: q.error };
      if (q.state === SERVICE_STATE.RUNNING) return { started: true, alreadyRunning: false, absent: false, state: q.state };
      if (Date.now() >= deadline) {
        return { started: false, alreadyRunning: false, absent: false, state: q.state,
          error: 'did not reach RUNNING within ' + Math.round(startTimeoutMs / 1000) + 's (state ' + q.state + ')' };
      }
      await sleepFn(pollMs);
    }
  }

  /* stopService(name) → { stopped, alreadyStopped, absent,
   * error? } — the stop-prove: already STOPPED/absent is
   * proven; otherwise sc stop, then poll until STOPPED. */
  async function stopService(name) {
    let q = await query(name);
    if (q.absent) return { stopped: true, alreadyStopped: false, absent: true };
    if (q.error) return { stopped: false, alreadyStopped: false, absent: false, error: q.error };
    if (q.state === SERVICE_STATE.STOPPED) return { stopped: true, alreadyStopped: true, absent: false };
    await run(scExe, ['stop', name]); // exit code is not proof; the poll is
    const deadline = Date.now() + stopTimeoutMs;
    for (;;) {
      q = await query(name);
      if (q.absent) return { stopped: true, alreadyStopped: false, absent: true };
      if (q.error) return { stopped: false, alreadyStopped: false, absent: false, error: q.error };
      if (q.state === SERVICE_STATE.STOPPED) return { stopped: true, alreadyStopped: false, absent: false };
      if (Date.now() >= deadline) {
        return { stopped: false, alreadyStopped: false, absent: false,
          error: 'did not stop within ' + Math.round(stopTimeoutMs / 1000) + 's (state ' + q.state + ')' };
      }
      await sleepFn(pollMs);
    }
  }

  async function waitGone(name) {
    const deadline = Date.now() + goneTimeoutMs;
    for (;;) {
      const q = await query(name);
      if (q.absent) return true;
      if (Date.now() >= deadline) return false;
      await sleepFn(pollMs);
    }
  }

  /* removeService(name) → { removed, error? } — stop-prove,
   * then sc delete, then wait until the SCM agrees it is
   * gone. */
  async function removeService(name) {
    const stop = await stopService(name);
    if (!stop.stopped) return { removed: false, error: 'stop ' + name + ': ' + (stop.error || 'unknown') };
    const del = await run(scExe, ['delete', name]);
    // 1060 on delete = raced away between listing and deleting:
    // the wait-gone poll below is the real verdict either way.
    if (del.code !== 0 && del.code !== SC_ABSENT) {
      return { removed: false, error: 'delete ' + name + ': sc delete exited ' + del.code };
    }
    if (!(await waitGone(name))) return { removed: false, error: name + ' is still pending deletion' };
    return { removed: true };
  }

  return { query, listServiceEntries, listAmneziaWGTunnels, serviceBinaryPath,
    isEmberOwnedService, startService, stopService, removeService,
    scExe };
}

module.exports = { createWinService, parseServiceEntries, parseServiceBinaryPath,
  stripBinaryPathQuotes, TUN_SERVICE_NAME, SERVICE_STATE,
  POLL_MS, START_TIMEOUT_MS, STOP_TIMEOUT_MS, GONE_TIMEOUT_MS };
