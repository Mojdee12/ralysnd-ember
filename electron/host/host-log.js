'use strict';
/* BUILD 2050 (R-31/R-32) — the host log: successor of the Go
 * service's service.log (core/cmd/ember-service/logfile.go).
 *
 * Same path (%ProgramData%\Ralysnd Ember\service.log), same
 * rotation constants, same tee discipline:
 *   - startup roll: a file already >= 1 MiB at open is renamed
 *     to service.log.old (one generation kept) before writing;
 *   - mid-life roll: the rotating writer rolls to .old whenever
 *     the active file would pass 4 MiB;
 *   - tee: every record is attempted on BOTH stderr and the file,
 *     independently — a dead stderr must never starve the file
 *     (2043 adversarial H1, logfile.go logTee).
 * Best-effort by design (as in Go): any failure leaves stderr-only
 * logging and never blocks the host starting.
 *
 * Also home of the shell.log successor (R-32): sanitizeShellLine
 * flattens CR/LF and caps at 500 chars — the exact sanitisation
 * the service applied to the shell.log verb (server.go) — and
 * HostLog.shell(line) writes it with the `shell:` lineage. */
const fs = require('fs');
const path = require('path');
const { createProtector } = require('./protected-store');

const STARTUP_ROLL_BYTES = 1 << 20;   // serviceLogMaxBytes (logfile.go)
const MIDLIFE_ROLL_BYTES = 4 << 20;   // serviceLogRotateBytes (logfile.go)
const SHELL_LINE_CAP = 500;           // shell.log verb cap (server.go)

/* BUILD 2055 (WS4, P-2/W-H2) — the service-log DACL contract:
 * a PROTECTED DACL (inheritance cut) granting full control to
 * SYSTEM + BUILTIN\Administrators + the OWNER only, pinned on
 * the log directory (inheritable, so rotations inherit it) and
 * on the log files themselves. Applied through protected-
 * store.js's proven koffi/advapi32 mechanism (applySddl — the
 * same ConvertSD → SetNamedSecurityInfoW PROTECTED_DACL chain
 * the stores use). Best-effort exactly like the rest of this
 * module: a tightening failure is logged loudly and never
 * blocks startup or logging; off Windows the applier is a
 * safe no-op. */
const SDDL_LOG_DIR = 'D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;OW)';
const SDDL_LOG_FILE = 'D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;OW)';

function defaultLogPath(env) {
  if (env && env.ProgramData) return path.join(env.ProgramData, 'Ralysnd Ember', 'service.log');
  if (process.platform === 'win32') return path.join('C:\\ProgramData', 'Ralysnd Ember', 'service.log');
  // Dev/test hosts (the shipped app is Windows-only): a
  // 'C:\ProgramData' relative dir would be litter — use tmp.
  return path.join(require('os').tmpdir(), 'Ralysnd Ember', 'service.log');
}

/* Rotating append writer — a faithful port of rotatingLogWriter:
 * size tracked from the file's size at open (no per-record stat);
 * a rotation failure never blocks logging (the write falls
 * through to the current file); a lost handle is re-opened on
 * the next write instead of dropping records forever. */
class RotatingLogWriter {
  /* onRotate (BUILD 2055, adversarial W10) fires after a
   * successful mid-life rotation created a FRESH log file —
   * HostLog uses it to re-tighten the new file's DACL, which
   * otherwise would only carry the directory's inherited ACEs
   * (same trustees, but not the protected flag) until the
   * next host start re-ran the construction-time pass. */
  constructor(filePath, maxBytes, onRotate) {
    this.path = filePath;
    this.max = maxBytes;
    this.fd = null;
    this.written = 0;
    this.onRotate = typeof onRotate === 'function' ? onRotate : null;
    this._open();
  }
  _open() {
    try {
      this.fd = fs.openSync(this.path, 'a');
      try { this.written = fs.fstatSync(this.fd).size; } catch { this.written = 0; }
    } catch { this.fd = null; }
  }
  write(str) {
    if (this.fd === null) this._open();       // retry, as Go's Write does
    if (this.written > 0 && this.written + Buffer.byteLength(str) > this.max) {
      this._rotate();
    }
    if (this.fd === null) return;             // drop this record silently (Go parity)
    try {
      const buf = Buffer.from(str);
      fs.writeSync(this.fd, buf);
      this.written += buf.length;
    } catch { /* the log package ignores write errors; so do we */ }
  }
  _rotate() {
    const old = this.path + '.old';
    try { if (this.fd !== null) fs.closeSync(this.fd); } catch {}
    this.fd = null;
    try { fs.unlinkSync(old); } catch {}      // rename cannot replace on Windows
    try {
      fs.renameSync(this.path, old);
    } catch {
      this._open();                            // reopen the original, keep writing
      if (this.fd === null) {                  // fall back to the generation path
        try { this.fd = fs.openSync(old, 'a'); this.written = 0; } catch {}
      }
      return;
    }
    this._open();
    if (this.fd === null) {                    // fresh file unreachable: append to .old
      try { this.fd = fs.openSync(old, 'a'); this.written = 0; } catch {}
    } else {
      this.written = 0;
      if (this.onRotate) { try { this.onRotate(); } catch { /* best-effort, as all of this module */ } }
    }
  }
  close() {
    if (this.fd !== null) { try { fs.closeSync(this.fd); } catch {} this.fd = null; }
  }
}

/* The shell.log sanitisation (R-32): CR/LF flattened to spaces,
 * capped at 500 chars. Pure — the stub suite pins it directly. */
function sanitizeShellLine(line) {
  // server.go, verbatim: TrimSpace, then each CR/LF char mapped
  // to a space (runs are NOT collapsed), then a 500-BYTE cap.
  const flat = String(line == null ? '' : line).trim().replace(/[\r\n]/g, ' ');
  const buf = Buffer.from(flat, 'utf8');
  return buf.length > SHELL_LINE_CAP ? buf.subarray(0, SHELL_LINE_CAP).toString('utf8') : flat;
}

/* BUILD 2056 (WS-C, C2/C3) — the service-log tail reader behind
 * the read-only 'shell.logTail' svc verb: the problem report's
 * FIRST log section. It scans up to the last TAIL_SCAN_LINES
 * lines of service.log.old (the older generation, when present)
 * followed by service.log, and splits them with the host side's
 * ONE problem-class definition (the renderer's LogsController
 * carries the mirror definition — C3: one shared definition per
 * side):
 *   problems — every problem-class line in the scan window,
 *     capped at TAIL_PROBLEM_CAP (the newest kept), retained
 *     separately so access spam can never evict a decisive line;
 *   recent — the general tail, capped at TAIL_GENERAL_CAP, in
 *     which access-class records (xray 'accepted … [a -> b]' and
 *     kin) are capped at TAIL_ACCESS_CAP lines.
 * Read-only: it opens nothing for writing and logs nothing, and
 * it never throws — a read failure comes back as { error } so
 * the report degrades to a named line instead of failing (C2). */
const TAIL_SCAN_LINES = 4000;
const TAIL_PROBLEM_CAP = 300;
const TAIL_GENERAL_CAP = 200;
const TAIL_ACCESS_CAP = 10;
const LOG_PROBLEM_RE = /error|fail|exit|refused|timeout|timed out|panic|\b409\b|denied|fatal|crash/i;
const LOG_ACCESS_RE = /\baccepted\b.+\[[^\]]*->/;
/* BUILD 2056 (WS-E2): a proc.exit record the host itself
 * caused (cause=host-stop, proc-manager's service.log line)
 * is a stop, not a problem — the class test carves it out so
 * a clean teardown never lands in the report's Problems
 * block. A signal death (cause=signal) and numeric exits
 * stay problem-class via the 'exit' word, as before.
 * Mirrored in controllers.js, the renderer's copy. */
const LOG_HOST_STOP_EXIT_RE = /proc\.exit\b.*\bcause=host-stop\b/;
function isProblemLogLine(line) {
  const text = String(line == null ? '' : line);
  if (LOG_HOST_STOP_EXIT_RE.test(text)) return false;
  return LOG_PROBLEM_RE.test(text);
}
function isAccessLogLine(line) { return LOG_ACCESS_RE.test(String(line == null ? '' : line)); }
/* The C3 split: problems are collected over the WHOLE scan
 * window (not just the tail); the general tail walks backwards
 * so the access cap cannot starve the non-access lines behind
 * it. Both arrays come back chronological. */
function splitLogLines(lines, problemCap, generalCap, accessCap) {
  const problems = [];
  for (const line of lines) if (isProblemLogLine(line)) problems.push(line);
  const recentRev = [];
  let access = 0;
  for (let i = lines.length - 1; i >= 0 && recentRev.length < generalCap; i--) {
    const line = lines[i];
    if (isAccessLogLine(line)) { if (access >= accessCap) continue; access++; }
    recentRev.push(line);
  }
  return { problems: problems.slice(-problemCap), recent: recentRev.reverse() };
}
function readServiceLogTail(filePath, opts) {
  try {
    const scan = opts && opts.scanLines ? opts.scanLines : TAIL_SCAN_LINES;
    let all = [];
    let found = false;
    for (const p of [filePath + '.old', filePath]) {
      try {
        const text = fs.readFileSync(p, 'utf8');
        found = true;
        all = all.concat(text.split(/\r?\n/).filter((l) => l.length));
      } catch { /* a missing generation is not an error */ }
    }
    if (!found) {
      return { problems: [], recent: [], error: 'the service log file was not found at ' + filePath };
    }
    return splitLogLines(all.slice(-scan), TAIL_PROBLEM_CAP, TAIL_GENERAL_CAP, TAIL_ACCESS_CAP);
  } catch (e) {
    return { problems: [], recent: [], error: String((e && e.message) || e) };
  }
}

class HostLog {
  /* opts: { filePath, stderr, protector, platform, koffi } —
   * stderr is any {write(str)} (defaults to process.stderr);
   * protector is a protected-store createProtector() result
   * (the WS4 DACL applier seam — injectable for tests, exactly
   * as the managers take deps.protector); platform/koffi are
   * forwarded to createProtector when no protector is given. */
  constructor(opts) {
    opts = opts || {};
    this.filePath = opts.filePath || defaultLogPath(process.env);
    this.stderr = opts.stderr || process.stderr;
    this.protector = opts.protector || null;
    this._protectorOpts = { platform: opts.platform, koffi: opts.koffi };
    this.writer = null;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      // Startup roll (Go: at initServiceLog, before the writer opens).
      try {
        const st = fs.statSync(this.filePath);
        if (st.size >= STARTUP_ROLL_BYTES) fs.renameSync(this.filePath, this.filePath + '.old');
      } catch {}
      this.writer = new RotatingLogWriter(this.filePath, MIDLIFE_ROLL_BYTES,
        () => this._tightenLogAcl());
      if (this.writer.fd === null) this.writer = null;
    } catch { this.writer = null; }
    this._tightenLogAcl();
    if (this.writer) this.log('ember-host: logging to ' + this.filePath);
  }
  /* WS4: pin the log DACL once the directory and files exist
   * (after the startup roll + writer open above): the directory
   * with the inheritable SDDL, then service.log and — when
   * present — service.log.old with the file SDDL. Every failure
   * is logged by name and swallowed: logging continues exactly
   * as before (this module's best-effort discipline). */
  _tightenLogAcl() {
    try {
      const prot = this.protector ||
        (this.protector = createProtector(this._protectorOpts));
      const targets = [[path.dirname(this.filePath), SDDL_LOG_DIR]];
      if (fs.existsSync(this.filePath)) targets.push([this.filePath, SDDL_LOG_FILE]);
      if (fs.existsSync(this.filePath + '.old')) targets.push([this.filePath + '.old', SDDL_LOG_FILE]);
      for (const [p, sddl] of targets) {
        let err = null;
        try { err = prot.applySddl(p, sddl); } catch (e) { err = e; }
        if (err) {
          this.log('ember-host: service.log DACL tightening FAILED for ' + p + ': ' +
            String((err && err.message) || err));
        }
      }
    } catch (e) {
      try {
        this.log('ember-host: service.log DACL tightening FAILED: ' +
          String((e && e.message) || e));
      } catch {}
    }
  }
  /* One record, tee'd: stderr attempted AND file attempted,
   * independently — neither leg's failure skips the other. */
  write(line) {
    const rec = new Date().toISOString() + ' ' + line + '\n';
    try { this.stderr.write(rec); } catch {}
    if (this.writer) { try { this.writer.write(rec); } catch {} }
  }
  log(line) { this.write(String(line)); }
  /* R-32: the renderer's shell.log successor — a direct host-log
   * write with the service verb's sanitisation and prefix. */
  shell(line) { this.write('ember-service: shell: ' + sanitizeShellLine(line)); }
  close() { if (this.writer) this.writer.close(); }
}

/* BUILD 2062 (O-6): log clearing follows the CURRENT Android rule
 * (2171 clear-all) — Clear deletes the on-disk log, no archive kept.
 * LOG_CLEAR_RULE is the one-line flip: set it to 'archive' (the 2100
 * rule) and clearServiceLog rotates service.log to service.log.old
 * instead of truncating it. The M-1 owner decision is still open;
 * 2171 clear-all is the behaviour until he says otherwise. */
const LOG_CLEAR_RULE = 'clear-all'; // 'clear-all' (2171) | 'archive' (2100)
function clearServiceLog(opts) {
  const o = opts || {};
  const rule = o.archive === true ? 'archive' : (o.rule || LOG_CLEAR_RULE);
  const file = defaultLogPath(process.env);
  const old = file + '.old';
  const out = { cleared: false, rule, file };
  try {
    if (rule === 'archive') {
      try { fs.unlinkSync(old); } catch {}
      try { fs.renameSync(file, old); out.archived = true; } catch (e) { out.error = 'could not archive the log: ' + String(e.message || e); return out; }
    } else {
      try { fs.truncateSync(file, 0); } catch (e) {
        // The live writer may hold the file on Windows; a delete of
        // the (unlocked) .old generation still goes through.
        out.error = 'could not truncate the live log (it may be held open): ' + String(e.message || e);
      }
      try { fs.unlinkSync(old); out.deletedOld = true; } catch {}
    }
    out.cleared = !out.error;
    return out;
  } catch (e) { out.error = String(e.message || e); return out; }
}

module.exports = { HostLog, RotatingLogWriter, sanitizeShellLine, defaultLogPath, clearServiceLog, LOG_CLEAR_RULE,
  STARTUP_ROLL_BYTES, MIDLIFE_ROLL_BYTES, SHELL_LINE_CAP, SDDL_LOG_DIR, SDDL_LOG_FILE,
  /* BUILD 2056 (WS-C): the shell.logTail reader + its split. */
  readServiceLogTail, splitLogLines, isProblemLogLine, isAccessLogLine,
  TAIL_SCAN_LINES, TAIL_PROBLEM_CAP, TAIL_GENERAL_CAP, TAIL_ACCESS_CAP };
