'use strict';
/* BUILD 2050 — Workstream B stub locks: mozilla-tailer (R-30).
 * Real temp dirs and real day files; the tailer's clock is
 * injectable so the local day can be flipped for the rollover
 * proof. The emit path is a recording sink shaped like
 * proc-manager's handleLine feed (stream, line). Exit code is
 * the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const hostDir = path.join(__dirname, '..', 'host');
const { MozillaLogTailer, MozillaTailGate, attachMozillaTailer, captureMozillaOffset,
  mozillaDayFile, mozillaLogDir, mozillaDataDirFromArgs, mozillaDayFileSize,
  MOZILLA_LOG_POLL_MS } = require(path.join(hostDir, 'mozilla-tailer'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function tmpRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'moz2050-')); }
/* A controllable local-day clock: now() returns a Date whose
 * local day the test can flip. */
function fakeClock(y, m, d) {
  let cur = new Date(y, m - 1, d, 12, 0, 0);
  return { now: () => cur, setDay(y2, m2, d2) { cur = new Date(y2, m2 - 1, d2, 0, 0, 1); } };
}

async function main() {
  ok(MOZILLA_LOG_POLL_MS === 200, 'MOZ tailer poll interval is the Go 200 ms');

  /* ---- path helpers ---- */
  {
    const clock = fakeClock(2026, 11, 30);
    ok(mozillaDayFile('/data/logs', clock.now()) === path.join('/data/logs', 'firefox-vpn-2026-11-30.log'),
      'MOZ day file name mirrors logx.DayFile');
    ok(mozillaLogDir('/data') === path.join('/data', 'logs'), 'MOZ log dir is <data-dir>/logs');
    ok(mozillaDataDirFromArgs(['-app', '-data-dir', '/x/y']) === '/x/y', 'MOZ data-dir split form');
    ok(mozillaDataDirFromArgs(['-data-dir=/x/z']) === '/x/z', 'MOZ data-dir = form');
    ok(mozillaDataDirFromArgs(['-app']) === '', 'MOZ data-dir absent is empty');
    ok(mozillaDayFileSize(path.join(tmpRoot(), 'logs'), clock.now()) === 0, 'MOZ absent day file sizes 0');
  }

  /* ---- S-8: pre-spawn line + post-spawn line both appear;
   *      history from before the capture does NOT ---- */
  {
    const root = tmpRoot();
    const logDir = path.join(root, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const clock = fakeClock(2026, 11, 30);
    const file = mozillaDayFile(logDir, clock.now());
    fs.writeFileSync(file, 'history from an earlier run today\n');
    /* The start is REQUESTED: capture the offset BEFORE spawn. */
    const offset = captureMozillaOffset(logDir, clock.now);
    ok(offset === Buffer.byteLength('history from an earlier run today\n'), 'MOZ capture is the pre-spawn file size');
    /* The (fast-failing) core writes during the spawn window. */
    fs.appendFileSync(file, 'fetching server list failed: dial timeout\n');
    /* The spawn returns; the tailer attaches with the captured offset. */
    const lines = [];
    const tailer = attachMozillaTailer({ logDir, primeOffset: offset, now: clock.now,
      intervalMs: 10, emitLine: (s, l) => lines.push(l) });
    await sleep(60);
    ok(lines.includes('fetching server list failed: dial timeout'),
      'MOZ line written in the spawn window (after capture, before attach) is emitted');
    ok(!lines.includes('history from an earlier run today'), 'MOZ pre-capture history is NOT replayed');
    fs.appendFileSync(file, 'sign-in failed: invalid token\n');
    await sleep(60);
    ok(lines.includes('sign-in failed: invalid token'), 'MOZ post-spawn line is emitted');
    await tailer.stop();
  }

  /* ---- file created after spawn is picked up from offset 0 ---- */
  {
    const root = tmpRoot();
    const logDir = path.join(root, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const clock = fakeClock(2026, 11, 30);
    const offset = captureMozillaOffset(logDir, clock.now);
    ok(offset === 0, 'MOZ capture for a not-yet-created file is 0');
    const lines = [];
    const tailer = attachMozillaTailer({ logDir, primeOffset: offset, now: clock.now,
      intervalMs: 10, emitLine: (s, l) => lines.push(l) });
    fs.writeFileSync(mozillaDayFile(logDir, clock.now()), 'first line of a fresh core\n');
    await sleep(60);
    ok(lines.length === 1 && lines[0] === 'first line of a fresh core',
      'MOZ file appearing after spawn is followed from offset 0', JSON.stringify(lines));
    await tailer.stop();
  }

  /* ---- partial lines are held until the newline arrives ---- */
  {
    const root = tmpRoot();
    const logDir = path.join(root, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const clock = fakeClock(2026, 11, 30);
    const file = mozillaDayFile(logDir, clock.now());
    const lines = [];
    const tailer = attachMozillaTailer({ logDir, primeOffset: 0, now: clock.now,
      intervalMs: 10, emitLine: (s, l) => lines.push(l) });
    fs.writeFileSync(file, 'half a li');
    await sleep(50);
    ok(lines.length === 0, 'MOZ trailing partial line is held');
    fs.appendFileSync(file, 'ne completes\r\n');
    await sleep(50);
    ok(lines.length === 1 && lines[0] === 'half a line completes', 'MOZ partial completes on newline (CR stripped)');
    await tailer.stop();
  }

  /* ---- day rollover loses nothing ---- */
  {
    const root = tmpRoot();
    const logDir = path.join(root, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const clock = fakeClock(2026, 11, 30);
    const fileA = mozillaDayFile(logDir, clock.now());
    const lines = [];
    const tailer = attachMozillaTailer({ logDir, primeOffset: 0, now: clock.now,
      intervalMs: 10, emitLine: (s, l) => lines.push(l) });
    fs.writeFileSync(fileA, 'before midnight one\n');
    await sleep(50);
    /* A line lands in the old day's file just before the flip,
     * after the last pre-flip poll. */
    fs.appendFileSync(fileA, 'before midnight two (late)\n');
    clock.setDay(2026, 12, 1);
    const fileB = mozillaDayFile(logDir, clock.now());
    fs.writeFileSync(fileB, 'after midnight one\n');
    await sleep(80);
    ok(lines.includes('before midnight one'), 'MOZ rollover: pre-flip line present');
    ok(lines.includes('before midnight two (late)'), 'MOZ rollover: the old day\u2019s late tail is NOT lost');
    ok(lines.includes('after midnight one'), 'MOZ rollover: the new day\u2019s file is followed from 0');
    await tailer.stop();
  }

  /* ---- truncation/replacement restarts at 0 ---- */
  {
    const root = tmpRoot();
    const logDir = path.join(root, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const clock = fakeClock(2026, 11, 30);
    const file = mozillaDayFile(logDir, clock.now());
    const lines = [];
    const tailer = attachMozillaTailer({ logDir, primeOffset: 0, now: clock.now,
      intervalMs: 10, emitLine: (s, l) => lines.push(l) });
    fs.writeFileSync(file, 'a long first generation line that will vanish\n');
    await sleep(50);
    fs.writeFileSync(file, 'new file\n');
    await sleep(60);
    ok(lines.includes('new file'), 'MOZ replaced/truncated file restarts at offset 0', JSON.stringify(lines));
    await tailer.stop();
  }

  /* ---- final drain BEFORE proc.exit is delivered (the gate) ---- */
  {
    const root = tmpRoot();
    const logDir = path.join(root, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const clock = fakeClock(2026, 11, 30);
    const file = mozillaDayFile(logDir, clock.now());
    fs.writeFileSync(file, '');
    const delivered = [];
    const sink = (ev) => delivered.push(ev);
    const gate = new MozillaTailGate({});
    const emit = gate.wrapEmit(sink);
    const tailer = attachMozillaTailer({ logDir, primeOffset: 0, now: clock.now,
      intervalMs: 10, emitLine: (stream, line) => emit({ v: 1, event: 'proc.output', data: { name: 'mozilla', stream, line } }) });
    gate.attach(tailer);
    fs.appendFileSync(file, 'core starting\n');
    await sleep(50);
    /* The core writes its last, most diagnosable line and exits
     * immediately — no poll tick gets to run first. */
    fs.appendFileSync(file, 'server list fetch failed: giving up\n');
    emit({ v: 1, event: 'proc.exit', data: { name: 'mozilla', code: 1 } });
    await sleep(80);
    const exitIdx = delivered.findIndex((e) => e.event === 'proc.exit');
    const lastLineIdx = delivered.findIndex((e) => e.event === 'proc.output' &&
      e.data.line === 'server list fetch failed: giving up');
    ok(lastLineIdx >= 0, 'MOZ final line is drained at exit (not lost with the proc)');
    ok(exitIdx > lastLineIdx && lastLineIdx >= 0, 'MOZ drain completes BEFORE proc.exit is delivered',
      'line@' + lastLineIdx + ' exit@' + exitIdx);
    /* non-mozilla exit events pass through synchronously */
    const before = delivered.length;
    emit({ v: 1, event: 'proc.exit', data: { name: 'xray', code: 0 } });
    ok(delivered.length === before + 1, 'MOZ gate passes other procs\u2019 exits through untouched');
  }

  /* ---- a directly-constructed tailer primes at its start size ---- */
  {
    const root = tmpRoot();
    const logDir = path.join(root, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const clock = fakeClock(2026, 11, 30);
    const file = mozillaDayFile(logDir, clock.now());
    fs.writeFileSync(file, 'already here\n');
    const lines = [];
    const t = new MozillaLogTailer({ logDir, now: clock.now, intervalMs: 10, emit: (s, l) => lines.push(l) });
    t.start();
    await sleep(50);
    ok(lines.length === 0, 'MOZ direct tailer does not replay what predates its start');
    fs.appendFileSync(file, 'written after start\n');
    await sleep(50);
    ok(lines.includes('written after start'), 'MOZ direct tailer follows new lines');
    await t.stop();
    await t.stop();
    ok(true, 'MOZ tailer stop is idempotent');
  }

  console.log('--- mozilla2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
