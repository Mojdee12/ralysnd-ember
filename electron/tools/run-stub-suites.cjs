'use strict';
/* BUILD 2062 FIX (matrix MATRIX3-2): the sequential stub-suite
 * runner. The round-3 matrix sweep died part-way because /tmp on
 * this VM is a 512M tmpfs and the suites leave temp dirs behind
 * (harness2050 copies a ~122M node binary per run and never
 * cleaned up; four accumulated harness2050-* dirs ≈ 488M filled
 * the disk mid-sweep, 14 suite logs came out 0 bytes, the runner
 * died silently, foundation2050 failed with ENOSPC).
 *
 * This runner makes a sweep self-protecting:
 *   - before EVERY suite it df-checks the temp dir and requires
 *     MIN_FREE_MB free (default 256M — one harness2050 run plus
 *     margin); if short, it first removes stale dirs matching
 *     the suites' own temp prefixes, then re-checks, and aborts
 *     with a clear message instead of running suites into a
 *     full disk (a full disk silently zeroes logs — the worst
 *     failure mode, because green-looking output is a lie).
 *   - between suites it removes the same stale temp dirs, so a
 *     55-suite sweep cannot accumulate them.
 *   - every suite's full stdout+stderr is captured to a log file
 *     under .suite-runs/<stamp>/ (inside the repo, git-ignored
 *     — never in /tmp, so logs cannot eat the tmpfs they guard).
 *   - the run ends with a per-suite table and a non-zero exit
 *     when any suite fails or is skipped by the disk guard.
 *
 * The suite list mirrors scripts/build-windows.ps1 $stubSuites
 * (52, same order) plus the current build's own suite and the
 * two HTTP contract suites the matrix runs. If the ps1 list
 * grows, add the suite here too — the runner asserts every
 * listed file exists before starting.
 *
 * Usage:
 *   node electron/tools/run-stub-suites.cjs [--suites a.cjs,b.cjs]
 *       [--log-dir <dir>] [--min-free-mb N] [--tmp-dir <dir>]
 * Defaults: all 55 suites, .suite-runs/<stamp> beside this
 * file, 256 MB free, os.tmpdir().
 *
 * Test-only code: it spawns `node` on the suite files and
 * `df` on the temp dir, and deletes only directories under
 * the temp dir whose names start with one of TEMP_PREFIXES
 * (the suites' own mkdtemp prefixes) AND whose mtime is older
 * than STALE_MINUTES (FIX5 L-NEW-5: a concurrent sweep's live
 * dir is never old enough to sweep). Nothing else is read,
 * written, or deleted. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');

const TOOLS = __dirname;
const SUITES = [
  'capture-mode-stub-test.cjs',
  'coherence-stub-test.cjs',
  'probe2044-stub-test.cjs',
  'repair2047-stub-test.cjs',
  'repair2048-stub-test.cjs',
  'repair2048b-stub-test.cjs',
  'repair2048c-stub-test.cjs',
  'repair2048d-stub-test.cjs',
  'repair2048e-stub-test.cjs',
  'repair2048f-stub-test.cjs',
  'repair2048g-stub-test.cjs',
  'repair2048h-stub-test.cjs',
  'repair2048i-stub-test.cjs',
  'repair2048j-stub-test.cjs',
  'repair2048l-stub-test.cjs',
  'repair2048m-stub-test.cjs',
  'repair2049-stub-test.cjs',
  'repair2049d-stub-test.cjs',
  'repair2049e-stub-test.cjs',
  'foundation2050-stub-test.cjs',
  'installer2050-stub-test.cjs',
  'tun2050-stub-test.cjs',
  'converge2050-stub-test.cjs',
  'quitsettle2050-stub-test.cjs',
  'lantern2050-stub-test.cjs',
  'lantern2060-stub-test.cjs',
  'integration2050-stub-test.cjs',
  'harness2050-stub-test.cjs',
  'fix2050-stub-test.cjs',
  'ffi2050-stub-test.cjs',
  'winfresh2060-stub-test.cjs',
  'repair2052-stub-test.cjs',
  'repair2053-m5-stub-test.cjs',
  'repair2056-report-stub-test.cjs',
  'repair2056-exitcause-stub-test.cjs',
  'repair2057-converge-stub-test.cjs',
  'repair2057-tun-stub-test.cjs',
  'repair2057-lantern-stub-test.cjs',
  'repair2058-stub-test.cjs',
  'repair2055-killswitch-stub-test.cjs',
  'repair2055-killswitch-host-stub-test.cjs',
  'repair2055-servicelog-stub-test.cjs',
  'namegate2055-stub-test.cjs',
  'rowclick-stub-test.cjs',
  'singbox-stub-test.cjs',
  'updater-stub-test.cjs',
  'watcher-stub-test.cjs',
  'repair2059-teardown-stub-test.cjs',
  'mozilla2060-contract-test.cjs',
  'v2ray2060-stub-test.cjs',
  'repair2059-phase4-stub-test.cjs',
  'repair2059-wizard-stub-test.cjs',
  // Current build's own suite (not in the ps1 list — the ps1
  // list is the CI gate; this suite is the 2062 round's lock
  // suite and runs wherever the build is verified).
  'build2062-stub-test.cjs',
  'build2063-wa-stub-test.cjs',
  'build2063-wb-stub-test.cjs', // BUILD 2063 (W-B STRICTC-1/P-1; registration added W-F, suite already green)
  'build2063-wd-stub-test.cjs', // BUILD 2063 (W-D C-1..C-5/K-1/K-2; registration added W-F)
  'build2063-we-stub-test.cjs',
  'build2063-wc-stub-test.cjs', // BUILD 2063 (W-C F-1/F-2/F-3 editors + share/QR)
  'build2063-wf-stub-test.cjs', // BUILD 2063 (W-F F-4/F-5/NEW-2/NEW-5/H-4/lows/bump)
  'build2064-wa-stub-test.cjs', // BUILD 2064 (W-A M-1 verbatim custom profiles)
  'build2064-wb-stub-test.cjs', // BUILD 2064 (W-B M-2/L-4/L-6/L-7/L-8 FV-1..FV-4)
  'build2064-wc-stub-test.cjs', // BUILD 2064 (W-C L-1 geo / L-2 quota / L-3 Hysteria v1)
  'build2064-wd-stub-test.cjs', // BUILD 2064 (W-D L-5 restore-omits-sections, L-10 Lantern proof, L-9 Mozilla delta)
  'build2065-lan-stub-test.cjs', // BUILD 2065 Lantern proof false-fail modes A/B/C + counter lane
  'mozilla2065-pingflow-test.cjs', // BUILD 2065 Mozilla arman ping flow
  'mozilla2066-repaint-race-test.cjs', // BUILD 2066 A-M2 repaint/sign-out epoch + A-M3 honest counting

  // HTTP contract suites (the ps1 runs http-api-contract
  // separately, deliberately outside the 52-count; the matrix
  // runs both — keep them here so one command is the sweep).
  'http-api-contract-suite.cjs',
  'contract-suite.cjs',
];
/* The suites' own mkdtemp prefixes (see the grep over
 * electron/tools/*.cjs for mkdtempSync). Only directories under
 * the temp dir with one of these prefixes are ever removed, and
 * only between suites or when the disk guard fires. */
const TEMP_PREFIXES = [
  'harness2050-', 'conv2050-', 'ember2050-', 'ember2062-', 'ember-w5-',
  'ember2061-', 'ember2048i-', 'ember2048j-', 'ember-int2050-',
  'ember-http-contract-', 'ember-stub-host-', 'ffi2050-', 'lan2050-',
  'lan2060-', 'mozilla2060-', 'ember-moz-rec-', 'uc-pd-', 'uc-report-',
  'uc-trunc-', 'ember2055-', 'dep2052-',
];

function parseArgs(argv) {
  const o = { suites: null, logDir: null, minFreeMb: 256, tmpDir: os.tmpdir() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--suites') o.suites = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--log-dir') o.logDir = argv[++i];
    else if (a === '--min-free-mb') o.minFreeMb = Number(argv[++i]);
    else if (a === '--tmp-dir') o.tmpDir = argv[++i];
    else throw new Error('run-stub-suites: unknown argument ' + a);
  }
  if (!Number.isFinite(o.minFreeMb) || o.minFreeMb <= 0) throw new Error('run-stub-suites: --min-free-mb needs a positive number');
  return o;
}
/* Free megabytes on the filesystem holding dir (df -P, the
 * portable spelling; falls back to statfsSync where present). */
function freeMb(dir) {
  try {
    const st = fs.statfsSync(dir);
    if (st && typeof st.bavail === 'number' && typeof st.bsize === 'number') {
      return Math.floor((st.bavail * st.bsize) / (1024 * 1024));
    }
  } catch {}
  const out = execSync('df -P -k ' + JSON.stringify(dir), { encoding: 'utf8' });
  const lines = out.trim().split('\n');
  const fields = lines[lines.length - 1].trim().split(/\s+/);
  return Math.floor(Number(fields[3]) / 1024);
}
/* BUILD 2062 FIX (FIX5 L-NEW-5): only sweep dirs OLDER than
 * STALE_MINUTES. The original sweep removed every prefix-matching
 * dir, so a concurrent sweep's LIVE harness2050-* dir (a ~122M
 * node binary in use for the whole suite run) could be rm -rf'd
 * mid-suite. N = 30 minutes: the longest single suite runs ~1 minute
 * (62 s measured) and a full 55-suite sweep takes ~7 minutes, so
 * no live dir is ever 30 minutes old; dirs left behind by a dead
 * sweep are hours old and still get swept. Within one healthy
 * sweep nothing accumulates that matters (one ~122M harness dir
 * per sweep; the 256M min-free disk guard + abort covers the
 * residual), and each suite's own finally removes its dirs
 * anyway — this sweep is a backstop for dead sweeps, not a
 * live-dir reaper. mtime is the guard: a dir's mtime is set at
 * creation and moves whenever entries are added inside it, so a
 * dir in active use stays fresh. */
const STALE_MINUTES = 30;
/* Remove stale suite temp dirs under dir (our prefixes only, and
 * only dirs older than STALE_MINUTES — see above). Returns the
 * number of dirs removed. */
function cleanTempDirs(dir) {
  let removed = 0;
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  for (const name of names) {
    if (!TEMP_PREFIXES.some((p) => name.startsWith(p))) continue;
    const full = path.join(dir, name);
    try {
      const st = fs.lstatSync(full);
      if (!st.isDirectory()) continue;
      if (Date.now() - st.mtimeMs < STALE_MINUTES * 60 * 1000) continue;
      fs.rmSync(full, { recursive: true, force: true });
      removed++;
    } catch {}
  }
  return removed;
}
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
}

async function runOne(suite, logFile) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(TOOLS, suite)], { cwd: path.join(TOOLS, '..', '..') });
    const log = fs.createWriteStream(logFile);
    child.stdout.pipe(log);
    child.stderr.pipe(log);
    child.on('error', (e) => { log.end(); resolve({ code: -1, error: String((e && e.message) || e) }); });
    child.on('close', (code) => { log.end(); resolve({ code: code === null ? -1 : code }); });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const suites = opts.suites || SUITES;
  for (const s of suites) {
    if (!fs.existsSync(path.join(TOOLS, s))) throw new Error('run-stub-suites: listed suite missing on disk: ' + s);
  }
  const logDir = opts.logDir || path.join(TOOLS, '.suite-runs', stamp());
  fs.mkdirSync(logDir, { recursive: true });
  console.log('run-stub-suites: ' + suites.length + ' suites, tmp=' + opts.tmpDir +
    ', min-free=' + opts.minFreeMb + ' MB, logs=' + logDir);
  const results = [];
  for (const suite of suites) {
    // Disk guard before every suite (not just at the start — a
    // suite can leave 100M+ behind even when it passes).
    let free = -1;
    try { free = freeMb(opts.tmpDir); } catch (e) { console.log('  WARN cannot df ' + opts.tmpDir + ': ' + (e && e.message)); }
    if (free >= 0 && free < opts.minFreeMb) {
      const cleaned = cleanTempDirs(opts.tmpDir);
      try { free = freeMb(opts.tmpDir); } catch {}
      console.log('  disk guard: free was ' + free + ' MB after cleaning ' + cleaned + ' stale temp dir(s)');
    }
    if (free >= 0 && free < opts.minFreeMb) {
      console.log('  ABORT: ' + opts.tmpDir + ' still has only ' + free + ' MB free (need ' + opts.minFreeMb + ') — refusing to run ' + suite + ' into a full disk');
      results.push({ suite, code: null, skipped: true });
      break;
    }
    const base = suite.replace(/\.cjs$/, '');
    const logFile = path.join(logDir, base + '.log');
    process.stdout.write('  ' + suite + ' ... ');
    const t0 = Date.now();
    const r = await runOne(suite, logFile);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const bytes = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
    console.log((r.code === 0 ? 'PASS' : 'FAIL') + ' (' + secs + ' s, ' + bytes + ' bytes) exit=' + r.code + (r.error ? ' ' + r.error : ''));
    results.push({ suite, code: r.code, log: logFile });
    // Between-suite sweep: the just-finished suite's temp dirs
    // are stale now — remove them before the next suite starts.
    cleanTempDirs(opts.tmpDir);
  }
  const passed = results.filter((r) => r.code === 0).length;
  const failed = results.filter((r) => r.code !== 0 && !r.skipped);
  const skipped = results.filter((r) => r.skipped);
  console.log('run-stub-suites: ' + passed + ' passed, ' + failed.length + ' failed, ' + skipped.length + ' skipped (disk guard), ' + results.length + ' run');
  for (const f of failed) console.log('  FAILED: ' + f.suite + ' (log ' + (f.log || '(none)') + ')');
  for (const s of skipped) console.log('  SKIPPED: ' + s.suite + ' (disk guard)');
  let freeEnd = -1;
  try { freeEnd = freeMb(opts.tmpDir); } catch {}
  console.log('run-stub-suites: tmp free at end: ' + (freeEnd >= 0 ? freeEnd + ' MB' : 'unknown'));
  process.exit(failed.length || skipped.length ? 1 : 0);
}

/* Only run the sweep when executed directly — the build2062
 * suite requires this module to lock cleanTempDirs (FIX5
 * L-NEW-5), and requiring it must not start a sweep. */
if (require.main === module) {
  main().catch((e) => { console.error('run-stub-suites CRASH: ' + ((e && e.stack) || e)); process.exit(1); });
}
module.exports = { cleanTempDirs, TEMP_PREFIXES, STALE_MINUTES };
