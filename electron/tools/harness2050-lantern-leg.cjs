'use strict';
/* BUILD 2050 tier-(b) legs (ii)+(iii) — Lantern, REWORKED in
 * FIX ROUND 1 (B-6) to drive the PACKAGED ELEVATED HOST through
 * the test-control surface (EMBER2050_TEST=1) instead of
 * require()ing the manager modules under plain Node — the
 * proof now covers main.js's wiring and the shipped binary:
 *   node harness2050-lantern-leg.cjs prepare <installRoot>
 *     The tier-b PowerShell has fabricated an untrusted owner
 *     SID on the REAL %ProgramData%\Lantern (lanternd-poison
 *     precedent). The packaged host is launched and
 *     lantern.start is driven through the surface; the
 *     manager's prepare must REPAIR the dir (the
 *     `ownership REPAIRED` line must land in the host log) with
 *     the seeded contents untouched (hash checked by the .ps1).
 *     FIX ROUND 2 (W-f): the REPAIRED search is scoped to log
 *     content written AFTER this leg starts (offset recorded
 *     before the host launches) — the log is append-only and a
 *     stale line must never false-pass.
 *   node harness2050-lantern-leg.cjs call <installRoot>
 *     Through the packaged host: lantern.start the real
 *     lanternd, then an authenticated GET /vpn/status via
 *     lantern.call. Answers WS-C's identification-level
 *     question for the SHIPPED host. A failure is a REAL
 *     finding — this leg throws, it does not route around it.
 * Runner-only (win32, elevated). Exit 0 = proof, 1 = finding.
 *
 * TIER-(B) FIX 2 — the contents fence, re-scoped to the study's
 * wording (CI run 8 tripped it with no diff). Classification:
 * the old fence compared TOP-LEVEL ENTRY NAMES across the
 * WHOLE lantern.start call — prepare/repair PLUS the daemon
 * spawn. The repair itself writes nothing (the dir adapter
 * has no contents surface; the stub suite locks seeded state
 * byte-for-byte across a repair). But the window contained
 * two legitimate writers: (1) the host's generic
 * ensureSpawnDirs created <Lantern>\logs — isLanternDataPath
 * exact-matched only the data dir itself, against the R-07
 * exception's "every Lantern path" (product-fixed in
 * lantern-manager: subpaths now skip too); (2) the daemon's
 * own first run — radiance's setupDirectories MkdirAll's the
 * data + logs dirs and the daemon writes its logger/settings
 * state inside its OWN data dir. On the runner's fresh dir
 * (only the .ps1's seed marker present) `logs` appearing was
 * deterministic: the fence as scoped could never pass.
 * The study's fence (R-24) binds the REPAIR: pre-existing
 * contents must survive byte-for-byte. So the fence now is:
 *   - every entry present BEFORE the leg must still be
 *     present AFTER, unaltered (files: same size; the leg's
 *     fixture files: same SHA-256 across the FULL leg,
 *     including the daemon start);
 *   - entries ADDED across the leg are daemon/host first-run
 *     effects — printed, never a violation;
 *   - on ANY violation the leg prints the full diff (added /
 *     removed / changed with size deltas; fixture hashes) so
 *     a future trip names its footprint in one run. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

/* Fixture files are the leg's own fabricated material (the
 * tier-b .ps1's seed marker today): byte-for-byte asserted by
 * hash. Everything else pre-existing is asserted by presence
 * + size (names + sizes only — real files are never hashed
 * or read beyond stat by this leg). */
const FIXTURE_RE = /^harness2050-/;

function snapshotDir(root) {
  const map = new Map();
  if (!fs.existsSync(root)) return map;
  const walk = (dir, rel) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const r = rel ? rel + '/' + name : name;
      let st;
      try { st = fs.lstatSync(full); } catch { continue; }
      if (st.isDirectory()) { map.set(r, { type: 'dir', size: 0 }); walk(full, r); }
      else {
        const e = { type: 'file', size: st.size };
        if (FIXTURE_RE.test(name)) e.sha256 = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        map.set(r, e);
      }
    }
  };
  walk(root, '');
  return map;
}

/* diffSnapshots(before, after) → { added, removed, changed }
 * added:   [{path, type, size}]
 * removed: [{path, type, size}]            (size = before)
 * changed: [{path, sizeBefore, sizeAfter, shaBefore?, shaAfter?}] */
function diffSnapshots(before, after) {
  const added = [], removed = [], changed = [];
  for (const [p, a] of after) if (!before.has(p)) added.push({ path: p, type: a.type, size: a.size });
  for (const [p, b] of before) {
    const a = after.get(p);
    if (!a) { removed.push({ path: p, type: b.type, size: b.size }); continue; }
    if (a.type !== b.type || a.size !== b.size || (b.sha256 && a.sha256 !== b.sha256)) {
      const c = { path: p, sizeBefore: b.size, sizeAfter: a.size };
      if (b.sha256 || a.sha256) { c.shaBefore = b.sha256 || null; c.shaAfter = a.sha256 || null; }
      changed.push(c);
    }
  }
  const byPath = (x, y) => x.path < y.path ? -1 : 1;
  return { added: added.sort(byPath), removed: removed.sort(byPath), changed: changed.sort(byPath) };
}

function formatDiff(diff) {
  const lines = [];
  for (const e of diff.added) lines.push('  added:   ' + e.path + ' (' + e.type + ', ' + e.size + ' bytes)');
  for (const e of diff.removed) lines.push('  removed: ' + e.path + ' (' + e.type + ', was ' + e.size + ' bytes)');
  for (const e of diff.changed) {
    let s = '  changed: ' + e.path + ' (size ' + e.sizeBefore + ' -> ' + e.sizeAfter + ')';
    if (e.shaBefore || e.shaAfter) s += ' sha256 ' + String(e.shaBefore).slice(0, 12) + '… -> ' + String(e.shaAfter).slice(0, 12) + '…';
    lines.push(s);
  }
  return lines.length ? lines.join('\n') : '  (no differences)';
}

/* fenceViolation(diff) — the R-24 fence over PRE-EXISTING
 * contents: a removed or changed pre-existing entry violates
 * it; additions are first-run effects, reported separately. */
function fenceViolation(diff) { return diff.removed.length > 0 || diff.changed.length > 0; }

/* ================= TIER-(B) FIX 3 (CI run 9, 46550904823) ====
 * Leg (iii) died with a BARE `read ECONNRESET` ~0.4 s after
 * the leg started, no daemon state captured. Classification
 * from the code (full per-candidate verdicts in
 * windows-parity/2050-fix-round-1.md):
 *  - The leg has NO h2c client of its own — it drives the
 *    shipped host through the test-control surface, and the
 *    host's lantern-manager WRAPS every h2c transport error
 *    ("the Lantern daemon did not answer: …"), which the
 *    driver wraps again ("lantern.call refused: …"). A bare
 *    `read ECONNRESET` therefore never passed through the
 *    h2c transport at all: it is an UNWRAPPED rejection from
 *    the harness driver's /call request — the leg↔host
 *    test-control channel was reset mid-call. The driver now
 *    wraps transport rejections naming the method in flight
 *    (harness2050-driver.cjs).
 *  - The leg also diverged from the shipped discipline: the
 *    renderer proves Lantern by POLLING /vpn/status every
 *    1.5 s under a 240 s budget, riding through transient
 *    failures while the daemon finishes starting (its
 *    rule-set fetch alone stalled ~10 s in the 2048 verdict);
 *    the leg made exactly ONE call immediately after start
 *    and treated any transient as the verdict.
 * Fix (leg layer; no assertion softened — PASS still
 * requires a real authenticated /vpn/status answer through
 * the shipped host): poll lantern.call GET /vpn/status at
 * the renderer's 1.5 s cadence under a bounded budget,
 * riding through transport-level failures (surface resets,
 * host-side "did not answer" transients); the first
 * DEFINITIVE daemon answer (an ok:true result) ends the
 * poll. ANY leg-(iii) failure — start or poll — dumps the
 * in-flight request, the per-attempt log, lanternd's log
 * tail, the host log tail since this leg started, lanternd
 * liveness and the host's exit state. Bare transport errors
 * are not acceptable leg output anymore. */
const STATUS_POLL_BUDGET_MS = 120000; // leg-scale: host pipe wait (15 s) + daemon rule-set stall (~10 s, 2048) + generous margin
const STATUS_POLL_PAUSE_MS = 1500;    // the renderer's poll cadence (controllers.js LANTERN poll, 2049 D-4)

/* pollLanternStatus(client, opts) → the lantern.call result
 * of the first definitive answer. opts: { budgetMs, pauseMs,
 * sleep, now, attempts } — attempts (optional array) records
 * { at, error } for every ridden-through failure, for the
 * dump. Throws a budget-expiry error listing the attempts
 * when no definitive answer arrives in the budget. */
/* ================= TIER-(B) FIX 4 (CI run 10, 46555971850) ====
 * Run 10's leg (iii) rode 81 ECONNREFUSED attempts over the
 * full 120 s while the host had in fact HARD-ABORTED
 * (0x80000003) at the very first call — the poll could not
 * tell a dead host from a slow daemon, so the run burned two
 * minutes and named nothing. Step isolation: EVERY surface
 * call the leg makes goes through guardingClient, which
 * checks the launcher's hostState after the call settles
 * (resolve OR reject). A dead host converts the outcome into
 * a HostDeathError naming the call that was in flight when
 * the death was observed; pollLanternStatus treats that
 * error as FATAL (never a ridden-through transient), so the
 * leg fails at once and the dump attributes the death to the
 * last call begun. The dump also names the last host-log
 * breadcrumb (fix 4's product instrumentation in
 * lantern-manager) and any Windows Application Error / WER
 * event for the window (faulting module + exception code). */
class HostDeathError extends Error {
  constructor(callName, st) {
    super('host EXITED (code ' + (st && st.exitCode) + ', signal ' + (st && st.exitSignal) +
      ') — death observed at surface call: ' + callName);
    this.name = 'HostDeathError';
    this.code = 'ERR_HOST_DIED';
    this.callName = callName;
  }
}
function hostDiedError(host, callName) {
  const st = host && host.hostState;
  if (!st) return null;
  if (st.spawnError) {
    const e = new HostDeathError(callName, st);
    e.message = 'host failed to spawn (' + String((st.spawnError && st.spawnError.message) || st.spawnError) +
      ') — observed at surface call: ' + callName;
    return e;
  }
  return st.exited ? new HostDeathError(callName, st) : null;
}
/* guardingClient(host) — wraps the driver's client: call and
 * callOk delegate, then the host's liveness is checked; a
 * dead host replaces ANY outcome (a refusal, a transport
 * error, even a late success) with the attribution error. */
function guardingClient(host) {
  const inner = host.client;
  const guard = async (callName, fn) => {
    let out, err;
    try { out = await fn(); } catch (e) { err = e; }
    const died = hostDiedError(host, callName);
    if (died) throw died;
    if (err) throw err;
    return out;
  };
  return {
    call: (method, params) => guard(method, () => inner.call(method, params)),
    callOk: (method, params) => guard(method, () => inner.callOk(method, params)),
  };
}

/* queryWindowsEvents(sinceMs) → the Application log's
 * Application Error / Windows Error Reporting entries since
 * the leg window opened (their message text carries the
 * faulting application, module and exception code — the
 * evidence that names WHICH native side aborted). Absence,
 * a non-Windows host, or a failed query all resolve to an
 * honest note; this probe never throws. */
function queryWindowsEvents(sinceMs) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve('(windows event log exists only on the runner)');
    const since = new Date(sinceMs).toISOString();
    const cmd = "$ErrorActionPreference='SilentlyContinue'; " +
      "$ev = Get-WinEvent -FilterHashtable @{LogName='Application'; StartTime=[datetime]::Parse('" + since + "')} -MaxEvents 300 | " +
      "Where-Object { $_.ProviderName -match 'Application Error|Windows Error Reporting' }; " +
      "if ($ev) { $ev | Select-Object -First 5 | ForEach-Object { $_.TimeCreated.ToString('o') + ' [' + $_.ProviderName + ' #' + $_.Id + '] ' + ((($_.Message -replace '\\s+',' ') -replace '^(.{600}).*','$1')) } } " +
      "else { '(no Application Error / WER events in the leg window)' }";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { windowsHide: true, timeout: 20000 }, (err, stdout) => {
        const out = String(stdout || '').trim();
        resolve(out || '(no Application Error / WER events captured' + (err ? '; the query failed: ' + String((err && err.message) || err) : '') + ')');
      });
  });
}

async function pollLanternStatus(client, opts) {
  opts = opts || {};
  const budgetMs = opts.budgetMs != null ? opts.budgetMs : STATUS_POLL_BUDGET_MS;
  const pauseMs = opts.pauseMs != null ? opts.pauseMs : STATUS_POLL_PAUSE_MS;
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = opts.now || Date.now;
  const attempts = opts.attempts || [];
  const t0 = now();
  for (;;) {
    try {
      const r = await client.call('lantern.call', { method: 'GET', path: '/vpn/status' });
      if (r && r.ok) return r.result;
      attempts.push({ at: now() - t0, error: 'lantern.call refused: ' + String((r && r.error) || '(no error text)') });
    } catch (e) {
      /* TIER-(B) FIX 4: host death is not a transient — the
       * attribution error escapes the poll at once. */
      if (e && e.code === 'ERR_HOST_DIED') throw e;
      attempts.push({ at: now() - t0, error: String((e && e.message) || e) });
    }
    if (now() - t0 >= budgetMs) {
      throw new Error('no definitive /vpn/status answer within ' + Math.round(budgetMs / 1000) + ' s — ' +
        attempts.length + ' attempt(s) ridden through, last: ' +
        (attempts.length ? attempts[attempts.length - 1].error : '(none)'));
    }
    await sleep(Math.min(pauseMs, Math.max(0, budgetMs - (now() - t0))));
  }
}

/* daemonLogTail(dataDir, linesEach) — the tails of the
 * daemon's own log files: radiance writes under
 * <dataDir>\logs (its --log-path) and the data dir itself.
 * Newest files first, at most 3; an honest note when there
 * is nothing to show. */
function daemonLogTail(dataDir, linesEach) {
  const n = linesEach || 40;
  const found = [];
  for (const dir of [path.join(dataDir, 'logs'), dataDir]) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!/\.log$/i.test(name)) continue;
      const full = path.join(dir, name);
      try { const st = fs.statSync(full); if (st.isFile()) found.push({ full, mtime: st.mtimeMs }); } catch {}
    }
  }
  if (!found.length) return '(no lanternd log files under ' + dataDir + ' or its logs subdir)';
  found.sort((a, b) => b.mtime - a.mtime);
  return found.slice(0, 3).map(({ full }) => {
    try {
      const all = fs.readFileSync(full, 'utf8').split(/\r?\n/);
      return '--- ' + full + ' (last ' + n + ' lines) ---\n' + all.slice(-n).join('\n');
    } catch (e) { return '--- ' + full + ' (unreadable: ' + String((e && e.message) || e) + ') ---'; }
  }).join('\n');
}

/* formatLanternDump(d) — the leg-(iii) failure dump. d:
 * { inFlight, attempts, hostAlive, hostExit, daemonState,
 *   daemonAlive, hostLogTail, daemonLogTail }. Every field
 * is stated plainly; unknowns say so instead of vanishing. */
function formatLanternDump(d) {
  const lines = [];
  lines.push('=== lantern leg(iii) failure dump ===');
  lines.push('in-flight request: ' + (d.inFlight || '(none recorded)'));
  if (d.lastCall) lines.push('last surface call begun: ' + d.lastCall);
  if (d.lastBreadcrumb) lines.push('last host breadcrumb: ' + d.lastBreadcrumb);
  lines.push('host: ' + (d.hostExit || (d.hostAlive ? 'still running' : 'liveness unknown')));
  lines.push('lanternd: ' + (d.daemonState != null ? 'host-reported state ' + JSON.stringify(d.daemonState)
    : d.daemonAlive != null ? (d.daemonAlive ? 'process present (tasklist)' : 'process NOT present (tasklist)')
    : 'liveness unknown'));
  if (d.attempts && d.attempts.length) {
    lines.push('status poll attempts (' + d.attempts.length + '):');
    for (const a of d.attempts.slice(-10)) lines.push('  +' + a.at + ' ms: ' + a.error);
  }
  lines.push('--- lanternd log tail ---');
  lines.push(d.daemonLogTail || '(unavailable)');
  lines.push('--- host log tail (service.log, since this leg started) ---');
  lines.push(d.hostLogTail || '(unavailable)');
  if (d.hostCapture != null) {
    lines.push('--- host stderr/stdout capture (tier-b fix 5, tail) ---');
    lines.push(d.hostCapture);
  }
  if (d.windowsEvents) {
    lines.push('--- windows application events (Application Error / WER, leg window) ---');
    lines.push(d.windowsEvents);
  }
  lines.push('=== end dump ===');
  return lines.join('\n');
}

/* lastBreadcrumbOf(hostLogText) — the last fix-4 breadcrumb
 * line (lantern-auth: / lantern-transport:) in the host log
 * text, or null. The breadcrumbs are written synchronously
 * BEFORE each native step, so the last one in the file names
 * the step the host died inside (or the last one it
 * completed, when its *-ok line is the final entry). */
function lastBreadcrumbOf(hostLogText) {
  if (!hostLogText) return null;
  let last = null;
  for (const line of String(hostLogText).split(/\r?\n/)) {
    /* TIER-(B) FIX 5: lantern-call: (call entry) joins the
     * fix-4 prefixes — the last breadcrumb now names the
     * dying step from the call's very entry onward. */
    if (line.includes('lantern-auth:') || line.includes('lantern-transport:') || line.includes('lantern-call:')) last = line.trim();
  }
  return last;
}

/* collectLanternDump(deps) — gathers the dump fields from
 * live sources, every probe individually guarded so the
 * dump itself can never throw the original failure away.
 * deps may override any probe (the stub suite does). */
async function collectLanternDump(deps) {
  deps = deps || {};
  const host = deps.host || null;
  const d = {
    inFlight: deps.inFlight || null,
    lastCall: deps.lastCall || null,
    attempts: deps.attempts || [],
    hostAlive: null, hostExit: null, daemonState: null, daemonAlive: null,
    hostLogTail: '(unavailable)', daemonLogTail: '(unavailable)',
    lastBreadcrumb: null, windowsEvents: null, hostCapture: null,
  };
  /* TIER-(B) FIX 5: the host's stderr/stdout capture tail —
   * injected by the stub suite, or read from the launcher's
   * per-leg capture file attached to the host handle. */
  try {
    if (deps.hostCapture !== undefined) d.hostCapture = deps.hostCapture;
    else if (host && typeof host.captureTail === 'function') d.hostCapture = host.captureTail(40);
  } catch {}
  try {
    if (host && host.hostState) {
      const st = host.hostState;
      if (st.spawnError) { d.hostExit = 'spawn failed: ' + String((st.spawnError && st.spawnError.message) || st.spawnError); d.hostAlive = false; }
      else if (st.exited) { d.hostExit = 'EXITED (code ' + st.exitCode + ', signal ' + st.exitSignal + ')'; d.hostAlive = false; }
      else d.hostAlive = true;
    }
  } catch {}
  try {
    d.daemonState = deps.daemonState !== undefined ? deps.daemonState
      : host && host.client ? await Promise.race([
          host.client.call('lantern.state', {}).then((r) => (r && r.ok ? r.result : null)),
          new Promise((r) => setTimeout(() => r(null), 3000)),
        ]) : null;
    if (d.daemonState && typeof d.daemonState.running === 'boolean') d.daemonAlive = d.daemonState.running;
  } catch {}
  if (d.daemonAlive === null && deps.daemonAliveProbe) {
    try { d.daemonAlive = await deps.daemonAliveProbe(); } catch {}
  }
  try {
    d.daemonLogTail = deps.daemonLogTail !== undefined ? deps.daemonLogTail
      : daemonLogTail(deps.dataDir || path.join(process.env.ProgramData || '', 'Lantern'), 40);
  } catch (e) { d.daemonLogTail = '(daemon log tail failed: ' + String((e && e.message) || e) + ')'; }
  try {
    if (deps.hostLogTail !== undefined) d.hostLogTail = deps.hostLogTail;
    else if (deps.logPath) {
      const raw = fs.existsSync(deps.logPath) ? fs.readFileSync(deps.logPath) : Buffer.alloc(0);
      const text = raw.subarray(deps.logOffset || 0).toString('utf8');
      d.hostLogTail = text.split(/\r?\n/).slice(-40).join('\n') || '(host log empty since this leg started)';
    }
  } catch (e) { d.hostLogTail = '(host log tail failed: ' + String((e && e.message) || e) + ')'; }
  /* TIER-(B) FIX 4: the last breadcrumb is scanned over the
   * leg's FULL host-log window when the file is the source
   * (the 40-line tail could in principle scroll it out); with
   * an injected tail, the tail is what there is. */
  try {
    if (deps.logPath && deps.hostLogTail === undefined && fs.existsSync(deps.logPath)) {
      const raw = fs.readFileSync(deps.logPath);
      d.lastBreadcrumb = lastBreadcrumbOf(raw.subarray(deps.logOffset || 0).toString('utf8'));
    } else {
      d.lastBreadcrumb = lastBreadcrumbOf(d.hostLogTail);
    }
  } catch {}
  try {
    d.windowsEvents = deps.windowsEvents !== undefined ? deps.windowsEvents
      : deps.werSince ? await queryWindowsEvents(deps.werSince) : null;
  } catch (e) { d.windowsEvents = '(windows event query failed: ' + String((e && e.message) || e) + ')'; }
  return formatLanternDump(d);
}

async function main() {
  const { launchPackagedHost } = require('./harness2050-host-leg.cjs');
  const [mode, installRoot] = process.argv.slice(2);
  if (!mode || !installRoot) { console.error('usage: harness2050-lantern-leg.cjs <prepare|call> <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('lantern leg: Windows-only (real dir security + named pipe) — runner proof, not run here'); process.exit(1); }
  const dataDir = path.join(process.env.ProgramData, 'Lantern');
  const logPath = path.join(process.env.ProgramData, 'Ralysnd Ember', 'service.log');
  const args = ['run', '--data-path', dataDir, '--log-path', path.join(dataDir, 'logs')];
  /* FIX ROUND 2 (W-f): the host log is APPEND-ONLY across runs —
   * record its size BEFORE this leg starts and scope the
   * REPAIRED-line search to content written after that offset,
   * so a stale line from an earlier run can never false-pass. */
  const logOffset = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;
  const host = await launchPackagedHost(installRoot);
  try {
    if (mode === 'prepare') {
      const before = snapshotDir(dataDir);
      try { await host.client.callOk('lantern.start', { exe: 'lanternd', args }); } catch (e) {
        /* A start failure AFTER prepare (e.g. daemon spawn) does
         * not erase the repair proof — the log line decides. */
        console.log('lantern leg(ii): lantern.start through the packaged host reported: ' + String((e && e.message) || e));
      }
      const after = snapshotDir(dataDir);
      const diff = diffSnapshots(before, after);
      if (diff.added.length) {
        console.log('lantern leg(ii): entries added across lantern.start (daemon/host first-run effects — not fence violations):\n' +
          diff.added.map((e) => '  added:   ' + e.path + ' (' + e.type + ', ' + e.size + ' bytes)').join('\n'));
      }
      if (fenceViolation(diff)) {
        throw new Error('contents fence violated: pre-existing dir contents changed across prepare — diff:\n' + formatDiff(diff));
      }
      const raw = fs.existsSync(logPath) ? fs.readFileSync(logPath) : Buffer.alloc(0);
      const text = raw.subarray(logOffset).toString('utf8');
      if (!text.includes('ownership REPAIRED')) throw new Error('no ownership REPAIRED line in the host log SINCE this leg started (offset ' + logOffset + ') — the packaged host did not repair the fabricated-owner dir');
      console.log('lantern leg(ii): PASS — packaged host repaired the fabricated-owner dir at the real path, pre-existing contents untouched (byte-for-byte for fixture files)');
      return;
    }
    if (mode === 'call') {
      /* TIER-(B) FIX 3: in-flight tracking + the poll
       * discipline + the mandatory failure dump.
       * TIER-(B) FIX 4: step isolation — every surface call
       * goes through the guarding client (host liveness
       * checked after EACH call; a dead host fails the leg
       * at once with the call named), and the dump carries
       * the last call begun, the last host breadcrumb and
       * the window's Application Error / WER events. */
      const legStart = Date.now();
      const attempts = [];
      let inFlight = 'lantern.start';
      let lastCall = 'lantern.start';
      const client = guardingClient(host);
      try {
        await client.callOk('lantern.start', { exe: 'lanternd', args });
        inFlight = 'lantern.call GET /vpn/status';
        lastCall = 'lantern.call';
        let resp;
        try {
          resp = await pollLanternStatus(client, { attempts });
        } finally {
          try { await host.client.call('lantern.stop', {}); } catch {}
        }
        if (attempts.length) {
          console.log('lantern leg(iii): status poll rode through ' + attempts.length + ' transient failure(s) before the definitive answer:');
          for (const a of attempts) console.log('  +' + a.at + ' ms: ' + a.error);
        }
        console.log('lantern leg(iii): authenticated /vpn/status via the packaged host answered ' + JSON.stringify(resp).slice(0, 200));
        console.log('lantern leg(iii): PASS — h2c transport completed an authenticated call against the real lanternd through the shipped host');
      } catch (e) {
        if (e && e.code === 'ERR_HOST_DIED' && e.callName) lastCall = e.callName;
        /* TIER-(B) FIX 5: let the dead host's redirected
         * stderr flush into the capture file before the dump
         * reads it — a native fatal's message races the pipe. */
        await new Promise((r) => setTimeout(r, 250));
        const dump = await collectLanternDump({
          host, inFlight, lastCall, attempts, dataDir, logPath, logOffset, werSince: legStart,
          daemonAliveProbe: () => new Promise((resolve) => {
            execFile('tasklist.exe', ['/FI', 'IMAGENAME eq lanternd.exe', '/NH'], { windowsHide: true },
              (err, stdout) => resolve(!err && /lanternd\.exe/i.test(String(stdout))));
          }),
        });
        throw new Error(String((e && e.message) || e) + '\n' + dump);
      }
      return;
    }
    console.error('unknown mode ' + mode);
    process.exit(2);
  } finally { await host.kill(); }
}
if (require.main === module) {
  main().catch((e) => { console.error('lantern leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
}
module.exports = { snapshotDir, diffSnapshots, formatDiff, fenceViolation, FIXTURE_RE,
  pollLanternStatus, daemonLogTail, formatLanternDump, collectLanternDump,
  HostDeathError, hostDiedError, guardingClient, queryWindowsEvents, lastBreadcrumbOf,
  STATUS_POLL_BUDGET_MS, STATUS_POLL_PAUSE_MS };
