'use strict';
/* BUILD 2050 (R-30) — the Mozilla core-log tailer, successor
 * of the Go service's mozilla_logtail.go (BUILD 2048). The
 * Mozilla core in -app mode writes NOTHING to stdout/stderr;
 * it logs to a daily file instead:
 *
 *     <data-dir>/logs/firefox-vpn-YYYY-MM-DD.log
 *
 * While the mozilla proc runs, this tailer follows the current
 * day's file and hands every NEW line to the proc emit path,
 * so the lines land in the host log and the Logs view as
 * mozilla proc output, exactly as if the core had printed
 * them. Without it Mozilla is mute (Recon A §10.2 #5).
 *
 * Contract (mozilla_logtail.go, verbatim):
 *   - the start offset is captured BEFORE the spawn (S-8):
 *     captureMozillaOffset(logDir, now) is called at the
 *     moment the start is requested; lines the core writes in
 *     the spawn→prime window — a fast-failing core's most
 *     diagnosable lines — are NOT skipped. A file absent at
 *     capture time is offset 0;
 *   - a file that does not exist yet is picked up when it
 *     appears, from offset 0;
 *   - day rollover: the tailer rolls to the new day's file at
 *     offset 0, mirroring logx's daily rotation, and first
 *     drains the old day's remainder so nothing is lost;
 *   - a trailing partial line is held until its newline
 *     arrives; a truncated/replaced file restarts at offset 0;
 *     a runaway partial past the pump's 8 KiB line cap is
 *     emitted truncated with '…' (proc-manager MAX_LINE);
 *   - stop() performs ONE final drain (the core's last lines
 *     are its most diagnosable) and the drain completes BEFORE
 *     the proc.exit event is delivered — see MozillaTailGate
 *     below for how the ordering is enforced at the emit sink,
 *     since proc-manager owns the exit event itself.
 *
 * The tailer is deliberately proc-agnostic: the future
 * mozilla-manager integration constructs it via
 * attachMozillaTailer() with an emitLine(stream, line) that
 * routes into proc-manager's handleLine for the mozilla
 * record (the Go shape: m.handleLine(rec, stream, line)). */
const fs = require('fs');
const path = require('path');

const MOZILLA_LOG_POLL_MS = 200;   // mozillaLogPollInterval
const MAX_LINE = 8192;             // proc-manager MAX_LINE (the pump's cap)

function pad2(n) { return String(n).padStart(2, '0'); }
function dayString(t) {
  const d = t instanceof Date ? t : new Date(t);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
/* mozillaDayFile mirrors logx.DayFile: the core's log file
 * for the local day of t inside its log folder. */
function mozillaDayFile(logDir, t) {
  return path.join(logDir, 'firefox-vpn-' + dayString(t) + '.log');
}
/* mozillaLogDir is the core's log folder under its data dir. */
function mozillaLogDir(dataDir) { return path.join(dataDir, 'logs'); }
/* mozillaDataDirFromArgs extracts the -data-dir value from a
 * mozilla spawn's argument list (split and = forms). */
function mozillaDataDirFromArgs(args) {
  const a = Array.isArray(args) ? args : [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '-data-dir' && i + 1 < a.length) return String(a[i + 1]);
    if (typeof a[i] === 'string' && a[i].startsWith('-data-dir=')) return a[i].slice('-data-dir='.length);
  }
  return '';
}
/* mozillaDayFileSize — the current size of the day file, 0
 * when it does not exist yet: exactly the offset a tailer for
 * a not-yet-created file must start from. */
function mozillaDayFileSize(logDir, t) {
  try { return fs.statSync(mozillaDayFile(logDir, t)).size; } catch { return 0; }
}
/* captureMozillaOffset(logDir, now) — THE S-8 capture: call
 * this BEFORE proc-manager spawns the mozilla proc (at the
 * moment the start is requested) and hand the result to
 * attachMozillaTailer after the spawn returns. */
function captureMozillaOffset(logDir, now) {
  return mozillaDayFileSize(logDir, now ? now() : new Date());
}

class MozillaLogTailer {
  /* opts: { logDir, emit(stream, line), now, intervalMs,
   *         primeOffset, primeSet, setIntervalImpl,
   *         clearIntervalImpl } — now() → Date (injectable so
   *         the suite can flip the local day). */
  constructor(opts) {
    opts = opts || {};
    if (!opts.logDir) throw new Error('mozilla-tailer: logDir is required');
    this.logDir = String(opts.logDir);
    this.emit = opts.emit || (() => {});
    this.now = opts.now || (() => new Date());
    this.intervalMs = opts.intervalMs != null ? opts.intervalMs : MOZILLA_LOG_POLL_MS;
    this._setInterval = opts.setIntervalImpl || setInterval;
    this._clearInterval = opts.clearIntervalImpl || clearInterval;
    this.primeOffset = opts.primeOffset || 0;
    this.primeSet = !!opts.primeSet;
    this.file = null;        // { path, fd } of the open day file
    this.day = '';           // day string of the open file
    this.offset = 0;
    this.partial = Buffer.alloc(0);
    this.primed = false;
    this.timer = null;
    this.stopped = false;
  }

  /* start() begins following. prime() runs NOW (not on the
   * first tick) so the "only new lines" boundary is the
   * tailer's start. */
  start() {
    this.prime();
    if (this.timer === null) {
      this.timer = this._setInterval(() => { try { this.drain(); } catch {} }, this.intervalMs);
      if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
    }
  }

  prime() {
    const now = this.now();
    const p = mozillaDayFile(this.logDir, now);
    if (this.primeSet) this.offset = this.primeOffset;
    let fd;
    try { fd = fs.openSync(p, 'r'); } catch {
      // Not created yet: the first drain that finds it opens
      // it at offset 0 — everything in it was written after
      // this tailer started.
      this.primed = true;
      return;
    }
    let size;
    try { size = fs.fstatSync(fd).size; } catch { try { fs.closeSync(fd); } catch {} this.primed = true; return; }
    this.file = { path: p, fd };
    this.day = dayString(now);
    if (this.primeSet) {
      if (this.primeOffset > size) {
        // The file shrank or was replaced between the
        // caller's capture and now: everything in it
        // postdates the capture — start at 0 rather than
        // seek past its end.
        this.offset = 0;
      }
    } else {
      this.offset = size;
    }
    this.primed = true;
  }

  /* stop() — one final drain, then the timer ends. The
   * returned promise resolves only after the drain has run,
   * so a caller that awaits stop() before delivering an exit
   * event gets the Go ordering. Idempotent. */
  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer !== null) { try { this._clearInterval(this.timer); } catch {} this.timer = null; }
    try { this.drain(); } catch {}
    this._closeFile();
  }

  _closeFile() {
    if (this.file) { try { fs.closeSync(this.file.fd); } catch {} this.file = null; }
  }
  _open(p, day) {
    let fd;
    try { fd = fs.openSync(p, 'r'); } catch { return false; }
    this.file = { path: p, fd };
    this.day = day;
    return true;
  }

  /* drain() reads whatever is newly available in the current
   * day's file and emits complete lines. Never throws: a
   * missing file is the normal pre-creation state, and any
   * read problem retries on the next tick. */
  drain() {
    const now = this.now();
    const day = dayString(now);
    const p = mozillaDayFile(this.logDir, now);

    if (this.file && this.day !== day) {
      // Day roll: drain the OLD day's remainder first (the
      // Go tailer switches files at the roll; lines written
      // to the old file before midnight must not be lost),
      // then roll to the new day's file at offset 0.
      this._drainOpen();
      this._closeFile();
      this.offset = 0;
      this.partial = Buffer.alloc(0);
    }
    if (!this.file) {
      if (!this._open(p, day)) return;   // not created yet
      if (!this.primed) {
        // Start raced us (prime found nothing, then the file
        // appeared before start returned): anything already
        // in it predates the tailer — skip it.
        try { this.offset = fs.fstatSync(this.file.fd).size; } catch {}
        this.primed = true;
      }
    }
    // A file replaced under us (deleted and recreated, or
    // truncated) shows as a different identity at the same
    // path or a size below our offset: restart at 0, because
    // everything in the new file is new.
    try {
      const st = fs.statSync(p);
      const cur = fs.fstatSync(this.file.fd);
      if (st.dev !== cur.dev || st.ino !== cur.ino) {
        this._closeFile();
        if (!this._open(p, day)) return;
        this.offset = 0;
        this.partial = Buffer.alloc(0);
      } else if (st.size < this.offset) {
        this.offset = 0;
        this.partial = Buffer.alloc(0);
      }
    } catch { /* stat race: retry next tick */ }
    this._drainOpen();
  }

  _drainOpen() {
    if (!this.file) return;
    let size;
    try { size = fs.fstatSync(this.file.fd).size; } catch { return; }
    if (size <= this.offset) return;
    const len = size - this.offset;
    const buf = Buffer.alloc(len);
    let read = 0;
    try { read = fs.readSync(this.file.fd, buf, 0, len, this.offset); } catch { return; }
    if (read <= 0) return;
    this.offset += read;
    this.partial = Buffer.concat([this.partial, buf.subarray(0, read)]);
    for (;;) {
      const i = this.partial.indexOf(0x0a);
      if (i < 0) break;
      let line = this.partial.subarray(0, i);
      this.partial = this.partial.subarray(i + 1);
      if (line.length && line[line.length - 1] === 0x0d) line = line.subarray(0, line.length - 1);
      this._emitLine(line.toString('utf8'));
    }
    // A runaway partial (a writer that never terminates a
    // line) must not grow memory without bound; past the
    // pump's own line cap it is dropped as one line.
    if (this.partial.length > MAX_LINE) {
      this._emitLine(this.partial.subarray(0, MAX_LINE).toString('utf8') + '…');
      this.partial = Buffer.alloc(0);
    }
  }
  _emitLine(line) { try { this.emit('stdout', line); } catch {} }
}

/* attachMozillaTailer({ logDir, emitLine, primeOffset, now,
 * intervalMs, log }) — construct + start a tailer primed at
 * the offset captured BEFORE the spawn (captureMozillaOffset).
 * emitLine(stream, line) is the proc emit path supplied by the
 * integration (proc-manager handleLine for the mozilla
 * record). Returns the tailer; call `await tailer.stop()`
 * for the final drain. */
function attachMozillaTailer(opts) {
  opts = opts || {};
  const t = new MozillaLogTailer({
    logDir: opts.logDir,
    emit: opts.emitLine,
    now: opts.now,
    intervalMs: opts.intervalMs,
    primeOffset: opts.primeOffset || 0,
    primeSet: true,
    setIntervalImpl: opts.setIntervalImpl,
    clearIntervalImpl: opts.clearIntervalImpl,
  });
  t.start();
  if (opts.log) { try { opts.log.log('ember-service: mozilla log tailer following ' + opts.logDir); } catch {} }
  return t;
}

/* MozillaTailGate — the drain-before-exit ordering at the
 * emit sink. proc-manager owns the proc.exit event (it fires
 * from the child's close handler), so the Go pump's ordering
 * (tailer.Stop() BEFORE the exit emit, manager.go) is
 * reproduced by gating the SINK: wrapEmit(emit) returns an
 * emit function that, for the mozilla proc's exit event,
 * first awaits the tailer's final drain and only then
 * delivers the event. Tailed lines flow through handleLine →
 * the same sink synchronously, so every drained line reaches
 * the sink before the exit event does. All other events pass
 * through untouched and synchronously. */
class MozillaTailGate {
  /* opts: { procName } — defaults to 'mozilla'. */
  constructor(opts) {
    opts = opts || {};
    this.procName = opts.procName || 'mozilla';
    this.tailer = null;
  }
  /* attach(tailer) — the tailer for the CURRENT mozilla
   * spawn; replaced on every spawn, cleared on exit. */
  attach(tailer) { this.tailer = tailer; }
  wrapEmit(emit) {
    const gate = this;
    return function gatedEmit(ev) {
      if (ev && ev.event === 'proc.exit' && ev.data && ev.data.name === gate.procName && gate.tailer) {
        const t = gate.tailer;
        gate.tailer = null;
        // Final drain first; the exit event is delivered only
        // after it completes (and even if the drain throws).
        Promise.resolve().then(() => t.stop()).then(
          () => emit(ev), () => emit(ev));
        return;
      }
      emit(ev);
    };
  }
}

module.exports = { MozillaLogTailer, MozillaTailGate, attachMozillaTailer,
  captureMozillaOffset, mozillaDayFile, mozillaLogDir, mozillaDataDirFromArgs,
  mozillaDayFileSize, dayString, MOZILLA_LOG_POLL_MS, MAX_LINE };
