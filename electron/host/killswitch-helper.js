'use strict';
/* BUILD 2055 (WS3 re-scope, P-1) — the host's seam to the
 * kill switch: a one-shot runner for the Go helper
 * core/cmd/ember-killswitch, spawned per verb by the
 * (elevated) Electron host — the host's proven one-shot-tool
 * idiom (wg-manager drives wg.exe the same way: execFile,
 * bounded timeout, the child's own words on failure). The
 * helper drives the STATIC WFP ruleset in
 * core/internal/wfp and exits; there is no daemon and no
 * pipe (the ember-service channel this replaces was retired
 * with that package — see build2055-progress.md, 5e). Static
 * rules survive the helper's exit (and a crash) but die when
 * BFE stops — a reboot clears them (BUILD 2059 Phase 4,
 * D-01). The uninstall-cleanup disarm duty still runs first
 * at uninstall: static rules survive an uninstall (BFE keeps
 * running) and must be disarmed, not left armed.
 *
 * Contract with the helper: argv is the verb plus, for arm,
 * --ifindex <n> and one --program <exe> per program; success
 * prints exactly one JSON line {"armed":bool,
 * "interfaceIndex":n} on stdout, which resolves verbatim;
 * any failure exits nonzero with the error's text on stderr,
 * which rejects as an Error carrying that text VERBATIM —
 * the wfp validation sentinels and WFP failures alike reach
 * the renderer in the helper's own words, never paraphrased,
 * never a silent success. */
const path = require('path');
const { execFile } = require('child_process');

const KILLSWITCH_TIMEOUT_MS = 30000;  // wg-manager's RUNNER_TIMEOUT_MS bound, same one-shot class

/* The helper's install path: core\ember-killswitch.exe
 * under the install root (the core-paths root) — the path
 * the packaging scripts stage it at. core-paths has no table
 * entry for it (it is not a proc-manager engine binary), so
 * it is resolved from the root here, at the one edge that
 * needs it — the exact construction integration.js
 * previously used for the retired service exe. */
function killswitchExePath(corePaths) {
  if (!corePaths || !corePaths.root) {
    throw new Error('killswitch: core paths are not wired — cannot resolve the kill switch helper');
  }
  return path.join(corePaths.root, 'core', 'ember-killswitch.exe');
}

/* createKillswitchRun({ exePath?, corePaths?, execFileImpl?,
 * timeoutMs? }) → async (verb, target) => result.
 * exePath wins; otherwise it is built from corePaths' root.
 * execFileImpl is the child_process.execFile seam (the stub
 * suite's fake); timeoutMs bounds the one-shot run. */
function createKillswitchRun(opts) {
  const o = opts || {};
  const exePath = o.exePath || (o.corePaths ? killswitchExePath(o.corePaths) : null);
  const execFileImpl = o.execFileImpl || execFile;
  const timeoutMs = o.timeoutMs || KILLSWITCH_TIMEOUT_MS;
  return function killswitchRun(verb, target) {
    return new Promise((resolve, reject) => {
      if (!exePath) {
        reject(new Error('killswitch: the kill switch helper path is not wired in this build'));
        return;
      }
      const args = [String(verb)];
      if (verb === 'arm') {
        const t = target || {};
        args.push('--ifindex', String(t.interfaceIndex));
        for (const p of t.programs || []) args.push('--program', String(p));
      } else if (verb !== 'disarm' && verb !== 'state') {
        reject(new Error('killswitch: unknown verb ' + JSON.stringify(String(verb)) +
          ' (want arm, disarm or state)'));
        return;
      }
      execFileImpl(exePath, args, { timeout: timeoutMs, windowsHide: true },
        (err, stdout, stderr) => {
          if (err) {
            const text = String(stderr || '').replace(/[\r\n]+$/, '');
            if (text) { reject(new Error(text)); return; }
            /* BUILD 2058 (L-3a): distinguish a signal kill
             * from an actual timeout. Node's execFile timeout
             * kill is exactly (err.killed===true, signal
             * 'SIGTERM'); any other signal death was not the
             * timeout and is reported as signal-killed. */
            if (err.signal && !(err.killed && err.signal === 'SIGTERM')) {
              reject(new Error('ember-killswitch: ' + verb + ' was killed by signal ' + err.signal));
              return;
            }
            if (err.killed || err.signal) {
              reject(new Error('ember-killswitch: ' + verb + ' timed out after ' + timeoutMs + ' ms'));
              return;
            }
            reject(new Error('ember-killswitch: ' + verb + ' failed: ' + ((err && err.message) || err)));
            return;
          }
          const line = String(stdout || '').split(/\r?\n/).find((l) => l.trim());
          if (!line) {
            reject(new Error('ember-killswitch: ' + verb + ' printed no result line'));
            return;
          }
          try {
            const parsed = JSON.parse(line);
            /* BUILD 2058 (L-3b): the result must be a
             * non-null object — a bare 'null'/number/string
             * line is not a helper result. */
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              reject(new Error('ember-killswitch: ' + verb + ' printed an unreadable result: ' + line.trim()));
              return;
            }
            resolve(parsed);
          } catch {
            reject(new Error('ember-killswitch: ' + verb + ' printed an unreadable result: ' + line.trim()));
          }
        });
    });
  };
}

/* BUILD 2062 (H-3): the synchronous disarm for the session-end
 * settle — spawnSync, same exe + ['disarm'], short timeout.
 * Returns true when the helper reported armed:false, false
 * otherwise (missing exe, timeout, non-zero exit, unreadable
 * output). Never throws. Disarming when not armed is a success
 * no-op in the helper, so this is safe to run twice. */
const { spawnSync } = require('child_process');
function killswitchDisarmSync(exePath, opts) {
  try {
    if (!exePath) return false;
    const timeoutMs = (opts && opts.timeoutMs) || 5000;
    const r = spawnSync(exePath, ['disarm'], { timeout: timeoutMs, windowsHide: true, encoding: 'utf8' });
    if (!r || r.error || r.status !== 0) return false;
    const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.trim());
    if (!line) return false;
    const parsed = JSON.parse(line);
    return !!(parsed && typeof parsed === 'object' && parsed.armed === false);
  } catch { return false; }
}
module.exports = { createKillswitchRun, killswitchExePath, killswitchDisarmSync, KILLSWITCH_TIMEOUT_MS };
