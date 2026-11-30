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

const STARTUP_ROLL_BYTES = 1 << 20;   // serviceLogMaxBytes (logfile.go)
const MIDLIFE_ROLL_BYTES = 4 << 20;   // serviceLogRotateBytes (logfile.go)
const SHELL_LINE_CAP = 500;           // shell.log verb cap (server.go)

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
  constructor(filePath, maxBytes) {
    this.path = filePath;
    this.max = maxBytes;
    this.fd = null;
    this.written = 0;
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

class HostLog {
  /* opts: { filePath, stderr } — stderr is any {write(str)}
   * (defaults to process.stderr); injectable for tests. */
  constructor(opts) {
    opts = opts || {};
    this.filePath = opts.filePath || defaultLogPath(process.env);
    this.stderr = opts.stderr || process.stderr;
    this.writer = null;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      // Startup roll (Go: at initServiceLog, before the writer opens).
      try {
        const st = fs.statSync(this.filePath);
        if (st.size >= STARTUP_ROLL_BYTES) fs.renameSync(this.filePath, this.filePath + '.old');
      } catch {}
      this.writer = new RotatingLogWriter(this.filePath, MIDLIFE_ROLL_BYTES);
      if (this.writer.fd === null) this.writer = null;
    } catch { this.writer = null; }
    if (this.writer) this.log('ember-host: logging to ' + this.filePath);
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

module.exports = { HostLog, RotatingLogWriter, sanitizeShellLine, defaultLogPath,
  STARTUP_ROLL_BYTES, MIDLIFE_ROLL_BYTES, SHELL_LINE_CAP };
