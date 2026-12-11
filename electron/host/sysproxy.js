'use strict';
/* BUILD 2062 (H-7) — the host's seam to the system proxy: a
 * one-shot runner for the Go helper core/cmd/ember-sysproxy,
 * spawned per verb by the (elevated) Electron host — the
 * host's proven one-shot-tool idiom (ember-killswitch drives
 * its helper the same way: execFile, bounded timeout, the
 * child's own words on failure). The helper drives the
 * current user's Internet Settings in core/internal/desktop
 * (the arman shape — backup/restore + WinINET announce) and
 * exits; there is no daemon and no pipe. The registry values
 * survive the helper's exit (and a crash) but are restored by
 * the helper's restore verb, the quit settle, and the
 * converge-on-start stranded release — nothing is left
 * pointing at a closed port after quit/reboot.
 *
 * Contract with the helper: argv is the verb plus, for set /
 * restore / state, --server <ProxyServer value>; success
 * prints exactly one JSON line {"enabled":bool,
 * "server":string,"ours":bool,"taken":bool,"takenBy":string}
 * on stdout, which resolves verbatim; any failure exits
 * nonzero with the error's text on stderr, which rejects as
 * an Error carrying that text VERBATIM — the helper's own
 * words reach the renderer, never paraphrased, never a
 * silent success. */
const path = require('path');
const { execFile, spawnSync } = require('child_process');

const SYSPROXY_TIMEOUT_MS = 30000;  // same one-shot class as the kill switch

/* The helper's install path: core\ember-sysproxy.exe under
 * the install root (the core-paths root) — the path the
 * packaging scripts stage it at. core-paths has no table
 * entry for it (it is not a proc-manager engine binary), so
 * it is resolved from the root here, at the one edge that
 * needs it — the exact construction killswitch-helper.js
 * uses for ember-killswitch.exe. */
function sysproxyExePath(corePaths) {
  if (!corePaths || !corePaths.root) {
    throw new Error('sysproxy: core paths are not wired — cannot resolve the system proxy helper');
  }
  return path.join(corePaths.root, 'core', 'ember-sysproxy.exe');
}

/* createSysproxyRun({ exePath?, corePaths?, execFileImpl?,
 * timeoutMs? }) → async (verb, target) => result.
 * exePath wins; otherwise it is built from corePaths' root.
 * execFileImpl is the child_process.execFile seam (the stub
 * suite's fake); timeoutMs bounds the one-shot run. */
function createSysproxyRun(opts) {
  const o = opts || {};
  const exePath = o.exePath || (o.corePaths ? sysproxyExePath(o.corePaths) : null);
  const execFileImpl = o.execFileImpl || execFile;
  const timeoutMs = o.timeoutMs || SYSPROXY_TIMEOUT_MS;
  return function sysproxyRun(verb, target) {
    return new Promise((resolve, reject) => {
      if (!exePath) {
        reject(new Error('sysproxy: the system proxy helper path is not wired in this build'));
        return;
      }
      const args = [String(verb)];
      if (verb === 'set' || verb === 'restore' || verb === 'state') {
        const server = target && target.server != null ? String(target.server) : '';
        if (!server) {
          reject(new Error('sysproxy: ' + verb + ' needs a server (the ProxyServer value)'));
          return;
        }
        args.push('--server', server);
      } else if (verb !== 'clear') {
        reject(new Error('sysproxy: unknown verb ' + JSON.stringify(String(verb)) +
          ' (want set, restore, clear or state)'));
        return;
      }
      execFileImpl(exePath, args, { timeout: timeoutMs, windowsHide: true },
        (err, stdout, stderr) => {
          if (err) {
            const text = String(stderr || '').replace(/[\r\n]+$/, '');
            if (text) { reject(new Error(text)); return; }
            /* BUILD 2058 (L-3a) pattern, as in the kill
             * switch runner: distinguish a signal kill from
             * an actual timeout. */
            if (err.signal && !(err.killed && err.signal === 'SIGTERM')) {
              reject(new Error('ember-sysproxy: ' + verb + ' was killed by signal ' + err.signal));
              return;
            }
            if (err.killed || err.signal) {
              reject(new Error('ember-sysproxy: ' + verb + ' timed out after ' + timeoutMs + ' ms'));
              return;
            }
            reject(new Error('ember-sysproxy: ' + verb + ' failed: ' + ((err && err.message) || err)));
            return;
          }
          const line = String(stdout || '').split(/\r?\n/).find((l) => l.trim());
          if (!line) {
            reject(new Error('ember-sysproxy: ' + verb + ' printed no result line'));
            return;
          }
          try {
            const parsed = JSON.parse(line);
            /* BUILD 2058 (L-3b) pattern: the result must be
             * a non-null object — a bare 'null'/number/
             * string line is not a helper result. */
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              reject(new Error('ember-sysproxy: ' + verb + ' printed an unreadable result: ' + line.trim()));
              return;
            }
            resolve(parsed);
          } catch {
            reject(new Error('ember-sysproxy: ' + verb + ' printed an unreadable result: ' + line.trim()));
          }
        });
    });
  };
}

/* The synchronous restore for the session-end settle —
 * spawnSync, same exe + ['restore', '--server', server],
 * short timeout. Returns true when the helper reported
 * ours:false (our setting is gone), false otherwise
 * (missing exe, timeout, non-zero exit, unreadable output).
 * Never throws. Restoring when our setting is not in place
 * is a success no-op in the helper, so this is safe to run
 * twice. */
function sysproxyRestoreSync(exePath, server, opts) {
  try {
    if (!exePath || !server) return false;
    const timeoutMs = (opts && opts.timeoutMs) || 5000;
    const r = spawnSync(exePath, ['restore', '--server', String(server)], { timeout: timeoutMs, windowsHide: true, encoding: 'utf8' });
    if (!r || r.error || r.status !== 0) return false;
    const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.trim());
    if (!line) return false;
    const parsed = JSON.parse(line);
    return !!(parsed && typeof parsed === 'object' && parsed.ours === false);
  } catch { return false; }
}
module.exports = { createSysproxyRun, sysproxyExePath, sysproxyRestoreSync, SYSPROXY_TIMEOUT_MS };
