'use strict';
/* BUILD 2050 — Workstream A (host foundation) stub locks.
 * Covers R-03 (core-paths lockstep), R-05…R-11 (proc-manager
 * semantics ported from core/cmd/ember-service), R-09 (the Job
 * Object / kill-on-host-death proof), R-01 as amended (panic
 * containment: spawn-guard + per-manager boundaries + the
 * log/settle/exit last resort), R-31/R-32 (host log at the old
 * service.log path, rotation constants, shell.log sanitisation),
 * R-33 (the proc.* transport edge in main.js), §2.2 (elevation
 * config + --uninstall-cleanup before the single-instance lock),
 * and §2.4 (mvEvery telemetry timers; proof loops untouched).
 *
 * The proc-manager legs run REAL child processes: a stub
 * "xray.exe" — a byte copy of the running Node binary, so it is
 * a REAL executable on every platform (CI fix 1: a JS text file
 * named .exe spawns only via the POSIX shell fallback and is
 * rejected by Windows CreateProcess) — under a temp install
 * root, running a stub script passed as its first argument,
 * spawned through the real manager, real job backend and real
 * reaper. One fixture shape on both platforms.
 * Exit code is the gate: 0 = all green. A leg that cannot run
 * on this platform prints SKIP with its reason — never a pass. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const electronDir = path.join(__dirname, '..');
const winWork = path.join(electronDir, '..');
const hostDir = path.join(electronDir, 'host');

let fails = 0, count = 0, skips = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const skip = (name, reason) => { skips++; console.log('SKIP ' + name + ' :: ' + reason); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { createCorePaths, BINARIES } = require(path.join(hostDir, 'core-paths'));
const { HostLog, RotatingLogWriter, sanitizeShellLine,
  STARTUP_ROLL_BYTES, MIDLIFE_ROLL_BYTES } = require(path.join(hostDir, 'host-log'));
const { createJobBackend, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
  JobObjectExtendedLimitInformation } = require(path.join(hostDir, 'job-object'));
const { createBoundary, installUncaughtPolicy } = require(path.join(hostDir, 'manager-boundary'));
const { ProcManager, spawnDirs, MAX_LINE, STOP_GRACE_MS } = require(path.join(hostDir, 'proc-manager'));

function captureLog() {
  const lines = [];
  return { lines, log: (l) => lines.push(String(l)),
    text: () => lines.join('\n') };
}

/* ================= A. core-paths (R-03) ================= */
function sectionCorePaths() {
  const cp = createCorePaths('/install/root');
  /* Lockstep 1 (BUILD 2059, D-17): the Go allowlist source is
   * gone with core/cmd/ember-service/. The lockstep now reads
   * the renderer's ENGINE_CFG (the live source of truth for
   * engine binaries): every spawn-kind core-paths entry must
   * resolve through ENGINE_CFG — or be a documented host-only
   * spawn (tunBridge, ciadpi: host-spawned sidecars, not
   * renderer engines). */
  const ctrlsSrc = fs.readFileSync(path.join(electronDir, 'renderer/controllers.js'), 'utf8');
  const cfgBlock1 = /const ENGINE_CFG = \{([\s\S]*?)\};/.exec(ctrlsSrc)[1];
  const enginePairs = new Set([...cfgBlock1.matchAll(/folder: '([a-z]+)',\s+exe: '([a-z0-9.-]+)'/g)]
    .map((m) => m[1] + '/' + m[2]));
  const HOST_ONLY_SPAWNS = new Set(['tunBridge', 'ciadpi']);
  for (const key of cp.keys()) {
    if (cp.kind(key) === 'spawn') {
      const resolved = cp.path(key).replace(/\\/g, '/').toLowerCase();
      const viaEngine = [...enginePairs].some((pair) => resolved.endsWith('/' + pair));
      ok(viaEngine || HOST_ONLY_SPAWNS.has(key),
        'A: spawn binary ' + cp.exeName(key) + ' resolves through ENGINE_CFG or is a documented host-only spawn');
    }
  }
  // Lockstep 2: the renderer's ENGINE_CFG resolves identically here.
  const ctrls = fs.readFileSync(path.join(electronDir, 'renderer/controllers.js'), 'utf8');
  const cfgBlock = /const ENGINE_CFG = \{([\s\S]*?)\};/.exec(ctrls)[1];
  const pairs = [...cfgBlock.matchAll(/folder: '([a-z]+)',\s+exe: '([a-z0-9.-]+)'/g)];
  /* BUILD 2059: ENGINE_CFG holds 4 engines after the cut
   * (v2ray, mozilla, singbox, lantern) — the >= 8 pin was the
   * pre-cut 12-engine table. */
  ok(pairs.length >= 4, 'A: ENGINE_CFG pairs found in controllers.js', String(pairs.length));
  for (const [, folder, exe] of pairs) {
    const key = cp.keys().find((k) => {
      const p = cp.path(k).replace(/\\/g, '/').toLowerCase();
      return p.endsWith('/' + folder + '/' + exe);
    });
    ok(!!key, 'A: ENGINE_CFG ' + folder + '/' + exe + ' resolves through core-paths');
  }
  // Lockstep 3 (the allowlist_reconcile idea): every basename is
  // named by the packaging scripts — i.e. exists in the shipped tree.
  const pkg = fs.readFileSync(path.join(winWork, 'scripts/build-windows.ps1'), 'utf8') +
    fs.readFileSync(path.join(winWork, 'scripts/fetch-windows-sidecars.ps1'), 'utf8');
  for (const key of cp.keys()) {
    ok(pkg.includes(cp.exeName(key)), 'A: ' + cp.exeName(key) + ' is named by the packaging scripts (shipped tree)');
  }
  // Confinement: exact path accepted (any case/separator spelling),
  // traversal and foreign exes refused, tools are not spawnable.
  const xrayPath = cp.path('xray');
  ok(cp.keyForExePath(xrayPath) === 'xray', 'A: keyForExePath accepts the exact resolved path');
  ok(cp.keyForExePath(xrayPath.toUpperCase().replace(/\//g, '\\')) === 'xray',
    'A: keyForExePath folds case + separators (paths.go canonical form)');
  ok(cp.keyForExePath(path.join('/install/root', 'xray', '..', '..', 'Temp', 'xray.exe')) === null,
    'A: keyForExePath refuses a .. traversal out of the root');
  ok(cp.keyForExePath('/install/root/xray/notepad.exe') === null,
    'A: keyForExePath refuses a foreign exe under the root');
  /* BUILD 2059: the tapctl core-paths entry died with
   * OpenVPN — the key is now unknown (duty 2 resolves the
   * staged path directly; see uninstall-cleanup.js). */
  let tapctlThrew = false;
  try { cp.path('tapctl'); } catch { tapctlThrew = true; }
  ok(tapctlThrew, 'A: tapctl is no longer a core-paths key');
  let threw = false;
  try { cp.path('nope'); } catch { threw = true; }
  ok(threw, 'A: an unknown key throws — no general spawn-anything surface');
}

/* ================= B. host log (R-31/R-32) ================= */
function sectionHostLog(tmp) {
  ok(STARTUP_ROLL_BYTES === (1 << 20), 'B: startup roll constant is 1 MiB (logfile.go)');
  ok(MIDLIFE_ROLL_BYTES === (4 << 20), 'B: mid-life roll constant is 4 MiB (logfile.go)');
  // Startup roll: a file already >= 1 MiB becomes .old, fresh file starts.
  const dir = path.join(tmp, 'log1');
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, 'service.log');
  fs.writeFileSync(p, 'x'.repeat(STARTUP_ROLL_BYTES + 10));
  const hl = new HostLog({ filePath: p, stderr: { write: () => {} } });
  ok(fs.existsSync(p + '.old') && fs.statSync(p + '.old').size >= STARTUP_ROLL_BYTES,
    'B: startup roll renamed the >=1 MiB file to service.log.old');
  ok(fs.statSync(p).size < 4096, 'B: a fresh service.log starts after the startup roll');
  hl.log('hello host');
  ok(fs.readFileSync(p, 'utf8').includes('hello host'), 'B: records land in the file at the same path');
  hl.close();
  // Mid-life roll: the rotating writer rolls past its cap, one generation.
  const p2 = path.join(tmp, 'log2', 'service.log');
  fs.mkdirSync(path.dirname(p2), { recursive: true });
  const w = new RotatingLogWriter(p2, 100);
  for (let i = 0; i < 5; i++) w.write('line-' + i + ' ' + 'y'.repeat(40) + '\n');
  w.close();
  ok(fs.existsSync(p2 + '.old'), 'B: mid-life roll produced service.log.old');
  ok(fs.statSync(p2).size <= 200, 'B: the active file stays bounded after mid-life rolls');
  // Tee discipline: a dead file leg never starves stderr (2043 H1).
  const errLines = [];
  const blocker = path.join(tmp, 'blocker');
  fs.writeFileSync(blocker, 'not a dir');
  const hl2 = new HostLog({ filePath: path.join(blocker, 'service.log'),
    stderr: { write: (s) => errLines.push(s) } });
  hl2.log('tee survives a dead file leg');
  ok(errLines.join('').includes('tee survives a dead file leg'),
    'B: tee — stderr is attempted even when the file cannot open');
  // shell.log sanitisation (server.go, verbatim semantics).
  ok(sanitizeShellLine('  a\r\nb  ') === 'a  b',
    'B: shell sanitisation trims, then maps EACH CR/LF char to a space');
  ok(sanitizeShellLine('x'.repeat(600)).length === 500,
    'B: shell sanitisation caps at 500 (bytes for ASCII)');
  ok(!/[\r\n]/.test(sanitizeShellLine('a\rb\nc')), 'B: no CR/LF survives sanitisation');
  const hl3dir = path.join(tmp, 'log3');
  const hl3 = new HostLog({ filePath: path.join(hl3dir, 'service.log'), stderr: { write: () => {} } });
  hl3.shell('shell trace\r\nforged line');
  const body = fs.readFileSync(path.join(hl3dir, 'service.log'), 'utf8');
  ok(body.includes('ember-service: shell: shell trace  forged line'),
    'B: shell() writes the sanitised line with the shell: lineage');
  ok(!body.includes('\nforged'), 'B: a forged second log line is impossible');
  hl3.close();
}

/* ================= C. proc-manager semantics (R-05…R-11) ================= */
const STUB_SRC = `'use strict';
const mode = process.env.STUB_MODE || 'sleep';
if (mode === 'echo-env') {
  console.log('MERGED=' + (process.env.STUB_MERGED || ''));
  console.log('HOSTVAR=' + (process.env.STUB_HOSTVAR || ''));
  console.error('an error line');
  process.exit(3);
}
if (mode === 'stdin-echo') {
  let buf = '';
  process.stdin.on('data', (d) => { buf += d; });
  process.stdin.on('end', () => { console.log('GOT:' + buf.trim().replace(/\\n/g, ',')); console.log('EOF'); process.exit(0); });
}
if (mode === 'longline') { console.log('L'.repeat(9000)); process.exit(0); }
if (mode === 'lines') {
  console.log('a stdout line');
  console.error('a stderr line');
  console.log('ERROR a bridge failure');
  setTimeout(() => process.exit(0), 50);
}
if (mode === 'stubborn') { process.stdin.on('data', () => {}); setInterval(() => {}, 1000); }
else { process.stdin.on('end', () => process.exit(0)); setInterval(() => {}, 1000); }
`;

async function sectionProcManager(tmp) {
  const root = path.join(tmp, 'install');
  const stubExe = path.join(root, 'xray', 'xray.exe');
  fs.mkdirSync(path.dirname(stubExe), { recursive: true });
  fs.copyFileSync(process.execPath, stubExe);
  try { fs.chmodSync(stubExe, 0o755); } catch {}
  const stubScript = path.join(tmp, 'xray-stub.cjs');
  fs.writeFileSync(stubScript, STUB_SRC);
  process.env.STUB_HOSTVAR = 'from-host';
  const log = captureLog();
  const events = [];
  const boundary = createBoundary(log);
  const job = createJobBackend({ log });
  const pm = new ProcManager({ corePaths: createCorePaths(root), log, boundary, job,
    reaper: { reapExePath: (exe, owned) => { pm._reapCalls.push({ exe, owned: [...owned] }); } },
    emit: (ev) => events.push(ev) });
  pm._reapCalls = [];
  const outLines = (name) => events.filter((e) => e.event === 'proc.output' && e.data.name === name)
    .map((e) => e.data.line);

  // R-05 env merge-over + exit record + proc.exit payload.
  const st = await pm.start({ name: 'xray', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'echo-env', STUB_MERGED: 'spec-wins' } });
  ok(st.running && st.pid > 0, 'C: start returns a running state with a pid');
  // BUILD 2064 sweep flake: fixed 400 ms raced child exit under VM
  // load (concurrent Android suite). Poll for the exit event with a
  // deadline — same assertions, honest wait.
  for (let i = 0; i < 200 && !events.some((e) => e.event === 'proc.exit' && e.data.name === 'xray'); i++) await sleep(50);
  ok(outLines('xray').includes('MERGED=spec-wins'), 'C: spec env reaches the child (merge-over)');
  ok(outLines('xray').includes('HOSTVAR=from-host'), 'C: host env reaches the child (merge base)');
  const exitEv = events.find((e) => e.event === 'proc.exit' && e.data.name === 'xray');
  ok(exitEv && exitEv.data.code === 3, 'C: proc.exit payload is {name, code} with the real code');
  ok(pm.state('xray').exitCode === 3 && pm.state('xray').exited, 'C: exit is recorded on the state');

  // Line cap: a 9000-char line arrives truncated to 8192 + '…'.
  await pm.start({ name: 'xray', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'longline' } });
  await sleep(400);
  const ll = outLines('xray').find((l) => l.startsWith('LLL'));
  ok(ll && ll.length === MAX_LINE + 1 && ll.endsWith('…'),
    'C: the 8 KiB line cap truncates with … (exec_launcher.go)', ll ? 'len=' + ll.length : 'no line');

  // R-06 name-claim: duplicate start refused, never a second orphan.
  await pm.start({ name: 'xray', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'sleep' } });
  let dupErr = '';
  try { await pm.start({ name: 'xray', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'sleep' } }); } catch (e) { dupErr = e.message; }
  ok(/already running/.test(dupErr), 'C: a duplicate start for a running name is refused', dupErr);
  pm.starting.add('mozilla');
  let progErr = '';
  try { await pm.start({ name: 'mozilla', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'sleep' } }); } catch (e) { progErr = e.message; }
  ok(/start already in progress/.test(progErr), 'C: a start already in progress is refused (claim branch)', progErr);
  pm.starting.delete('mozilla');
  let badErr = '';
  try { await pm.start({ name: 'Bad Name!', exe: 'xray', args: [stubScript] }); } catch (e) { badErr = e.message; }
  ok(/bad process name/.test(badErr), 'C: a bad proc name is refused (nameRe)');
  let exeErr = '';
  try { await pm.start({ name: 'xray2', exe: '/tmp/evil.exe' }); } catch (e) { exeErr = e.message; }
  ok(/is not an Ember engine executable/.test(exeErr), 'C: a foreign exe is refused (checkExe)', exeErr);
  let rootErr = '';
  try { await pm.start({ name: 'xray2', exe: path.join(tmp, 'elsewhere', 'xray.exe') }); } catch (e) { rootErr = e.message; }
  ok(/outside every registered app folder/.test(rootErr), 'C: an exe outside the install root is refused', rootErr);

  // R-08: the reap ran before launch, sparing owned pids.
  ok(pm._reapCalls.length >= 3, 'C: same-image reap ran before launches');
  const sleepPid = pm.state('xray').pid;
  ok(pm._reapCalls.every((c) => !c.owned.includes(0)), 'C: reap receives the owned-pid set');

  // R-11 stopPID: a superseded pid stops nothing; the recorded pid stops.
  const wrong = await pm.stopPID('xray', sleepPid + 9999);
  ok(wrong.stopped === false && pm.state('xray').running,
    'C: stopPID with a superseded pid stops nothing and is not an error');
  const right = await pm.stopPID('xray', sleepPid);
  ok(right.stopped === true && !pm.state('xray').running, 'C: stopPID with the recorded pid stops it');

  // R-05 stdin flow + polite stop: stdin-echo ends on EOF.
  await pm.start({ name: 'xray', exe: 'xray', args: [stubScript], stdin: true, env: { STUB_MODE: 'stdin-echo' } });
  await pm.write('xray', 'line-one');
  await pm.write('xray', 'line-two');
  await pm.closeStdin('xray');
  await sleep(400);
  ok(outLines('xray').includes('GOT:line-one,line-two'), 'C: proc.write lines reach the child stdin');
  ok(outLines('xray').includes('EOF'), 'C: proc.close-stdin delivers EOF');
  let wErr = '';
  try { await pm.write('xray', 'late'); } catch (e) { wErr = e.message; }
  ok(/is not running/.test(wErr), 'C: write to a stopped proc fails honestly');

  // R-07 ensureSpawnDirs: the dir set (both flag forms) + creation.
  const dirs = spawnDirs({ workDir: '/w', args: ['--data-path', '/d1', '--log-path=/d2', '--other', '/no'] });
  ok(JSON.stringify(dirs) === JSON.stringify(['/w', '/d1', '/d2']),
    'C: ensureSpawnDirs set = workDir + --data-path v + --log-path=v (both forms)', JSON.stringify(dirs));
  const wd = path.join(tmp, 'wd'), dd = path.join(tmp, 'data');
  await pm.start({ name: 'tun-test', exe: 'xray', workDir: wd,
    args: [stubScript, '--data-path', dd], env: { STUB_MODE: 'sleep' } });
  ok(fs.existsSync(wd) && fs.existsSync(dd), 'C: spawn dirs are created before launch');
  await pm.stop('tun-test');

  // R-10 lifecycle discipline: TUN logs every line; a plain proc
  // logs stderr only; mozilla logs both; LastErrorLine recorded.
  log.lines.length = 0;
  await pm.start({ name: 'tun-x', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'lines' } });
  await pm.start({ name: 'plain', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'lines' } });
  await pm.start({ name: 'mozilla', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'lines' } });
  await sleep(600);
  const lt = log.text();
  ok(lt.includes('tun-x stdout: a stdout line') && lt.includes('tun-x stderr: a stderr line'),
    'C: TUN procs log EVERY line (2044 rule)');
  ok(lt.includes('plain stderr: a stderr line') && !lt.includes('plain stdout: a stdout line'),
    'C: other procs log stderr only');
  ok(lt.includes('mozilla stdout: a stdout line'), 'C: mozilla logs both streams');
  ok(pm.state('plain').lastErrorLine === 'ERROR a bridge failure' ||
     pm.state('plain').lastErrorLine === 'a stderr line',
    'C: LastErrorLine records stderr / ERROR lines', pm.state('plain').lastErrorLine);

  // R-01 layer 2 at the pump: a throwing line hook is contained.
  log.lines.length = 0;
  pm.addLineHook(() => { throw new Error('hook boom'); });
  await pm.start({ name: 'xray', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'echo-env', STUB_MERGED: 'x' } });
  await sleep(400);
  ok(log.text().includes('PANIC contained'), 'C: a throwing line hook is contained + logged, pump survives');
  ok(events.some((e) => e.event === 'proc.exit' && e.data.name === 'xray'),
    'C: the exit event still fires after a hook panic');

  // R-11 stop semantics: polite (stdin EOF) stop is fast and
  // never reaches the kill; a stubborn child is killed after
  // exactly the 1.5 s grace.
  await pm.start({ name: 'xray', exe: 'xray', args: [stubScript], stdin: true, env: { STUB_MODE: 'stdin-echo' } });
  const t0 = Date.now();
  await pm.stop('xray');
  ok(Date.now() - t0 < STOP_GRACE_MS, 'C: a stdin-polite child stops inside the grace, unkilled');
  ok(!log.text().includes('proc.stop name=xray: grace period elapsed'),
    'C: no kill line for the polite stop');
  await pm.start({ name: 'xray', exe: 'xray', args: [stubScript], stdin: true, env: { STUB_MODE: 'stubborn' } });
  const stubbornPid = pm.state('xray').pid;
  const t1 = Date.now();
  await pm.stop('xray');
  const elapsed = Date.now() - t1;
  ok(elapsed >= STOP_GRACE_MS && elapsed < STOP_GRACE_MS + 2500,
    'C: a stubborn child is killed after the 1.5 s grace', elapsed + ' ms');
  ok(log.text().includes('grace period elapsed, killing'), 'C: the grace→kill step is logged');
  let alive = true;
  try { process.kill(stubbornPid, 0); } catch { alive = false; }
  ok(!alive, 'C: the killed child is really gone');

  // stopAll: serial, everything ends.
  await pm.start({ name: 'one', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'sleep' } });
  await pm.start({ name: 'two', exe: 'xray', args: [stubScript], env: { STUB_MODE: 'sleep' } });
  await pm.stopAll();
  ok(!pm.state('one').running && !pm.state('two').running, 'C: stopAll ends every running child');
}

/* ================= D. kill-on-host-death (R-09) ================= */
async function sectionJobObject(tmp) {
  ok(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE === 0x2000, 'D: KILL_ON_JOB_CLOSE constant is 0x2000');
  ok(JobObjectExtendedLimitInformation === 9, 'D: JobObjectExtendedLimitInformation class is 9');
  const src = fs.readFileSync(path.join(hostDir, 'job-object.js'), 'utf8');
  for (const pin of ['CreateJobObjectW', 'SetInformationJobObject', 'AssignProcessToJobObject',
    'PROCESS_SET_QUOTA', 'koffi.load(\'kernel32.dll\')']) {
    ok(src.includes(pin), 'D: source pin — job-object.js uses ' + pin);
  }
  // The win32 backend fails SOFT (an Error return, never a throw)
  // when kernel32 cannot load — the Go "log loudly, not fatal" shape.
  const badKoffi = { load: () => { throw new Error('no kernel32 here'); } };
  const wb = createJobBackend({ platform: 'win32', koffi: badKoffi, log: captureLog() });
  const aerr = wb.assign({ pid: 1234 });
  ok(aerr instanceof Error, 'D: win32 assign returns an Error (does not throw) when FFI is unavailable');
  const backend = createJobBackend({ log: captureLog() });
  if (process.platform === 'win32') {
    /* FIX ROUND 3 (LOCK HOLE): on win32 an UNAVAILABLE job
     * backend must FAIL this suite, never skip it. The win32
     * backend reports available:false until probe() runs, so
     * the old `if (!backend.available) skip(...)` passed CI
     * run 4 while the backend was broken on the runner
     * (Defect A: koffi.encode arity) — the shipped platform's
     * host-death guarantee went entirely unproven. Here the
     * probe MUST run against a real sleeper (the CI-fix-1
     * fixture shape: the running Node binary + a script), and
     * the host-death proof below MUST execute. */
    const probeSleeper = path.join(tmp, 'probe-sleeper.cjs');
    fs.writeFileSync(probeSleeper, 'setInterval(() => {}, 1000);\n');
    const proven = backend.probe(() => spawn(process.execPath, [probeSleeper], { stdio: 'ignore' }));
    ok(proven && backend.available,
      'D: win32 job backend PROVEN by a real probe (load + create + configure + test assignment)',
      backend.detail);
    if (!(proven && backend.available)) return; // the FAIL above is the gate — the proof cannot run without a working backend
  } else if (!backend.available) {
    skip('D: host-death proof', 'no kill-on-host-death mechanism on this platform (' + backend.detail + ')');
    return;
  }
  ok(backend.name === 'job-object' || backend.name === 'pdeathsig',
    'D: a real kill-on-host-death backend is active: ' + backend.name);
  /* The executable proof: a host process spawns a long-lived
   * child through proc-manager; the host is then KILLED
   * (SIGKILL — no graceful stop, no quit settle); the child
   * must die with it. */
  const root = path.join(tmp, 'death-install');
  const stubExe = path.join(root, 'xray', 'xray.exe');
  fs.mkdirSync(path.dirname(stubExe), { recursive: true });
  fs.copyFileSync(process.execPath, stubExe);
  try { fs.chmodSync(stubExe, 0o755); } catch {}
  const stubScript = path.join(tmp, 'death-sleeper.cjs');
  fs.writeFileSync(stubScript, 'setInterval(() => {}, 1000);\n');
  const hostScript = path.join(tmp, 'death-host.cjs');
  fs.writeFileSync(hostScript, `'use strict';
const path = require('path');
const { createCorePaths } = require(${JSON.stringify(path.join(hostDir, 'core-paths'))});
const { createJobBackend } = require(${JSON.stringify(path.join(hostDir, 'job-object'))});
const { createReaper } = require(${JSON.stringify(path.join(hostDir, 'reap'))});
const { ProcManager } = require(${JSON.stringify(path.join(hostDir, 'proc-manager'))});
const log = { log: () => {} };
(async () => {
  const pm = new ProcManager({ corePaths: createCorePaths(${JSON.stringify(root)}),
    log, job: createJobBackend({ log }), reaper: createReaper({ log }), emit: () => {} });
  const st = await pm.start({ name: 'xray', exe: 'xray', args: [${JSON.stringify(stubScript)}] });
  console.log('CHILD_PID=' + st.pid);
  setInterval(() => {}, 1000);
})().catch((e) => { console.error(e); process.exit(2); });
`);
  const host = spawn(process.execPath, [hostScript], { stdio: ['ignore', 'pipe', 'pipe'] });
  const childPid = await new Promise((resolve, reject) => {
    let buf = '';
    host.stdout.on('data', (d) => {
      buf += d;
      const m = /CHILD_PID=(\d+)/.exec(buf);
      if (m) resolve(Number(m[1]));
    });
    host.on('exit', () => reject(new Error('host exited early: ' + buf)));
    setTimeout(() => reject(new Error('no CHILD_PID within 15 s')), 15000);
  });
  ok(childPid > 0, 'D: the proof host spawned its child (pid ' + childPid + ')');
  host.kill('SIGKILL');
  let childAlive = true;
  for (let i = 0; i < 50 && childAlive; i++) {
    await sleep(100);
    try { process.kill(childPid, 0); } catch { childAlive = false; }
  }
  ok(!childAlive, 'D: PROOF — the child DIED when the host was killed (SIGKILL, no graceful stop)');
}

/* ================= E. panic containment (R-01) ================= */
function sectionBoundary() {
  const log = captureLog();
  const b = createBoundary(log);
  const thrower = b.entry('mgr', 'start', () => { throw new Error('entry boom'); });
  let caught = '';
  try { thrower(); } catch (e) { caught = e.message; }
  ok(caught === 'entry boom', 'E: a boundary entry rethrows — the one call fails honestly');
  ok(log.text().includes('PANIC contained at mgr.start'), 'E: the entry panic is logged with its origin');
  const cb = b.callback('mgr', 'onLine', () => { throw new Error('cb boom'); });
  let cbThrew = false;
  try { cb(); } catch { cbThrew = true; }
  ok(!cbThrew && log.text().includes('PANIC contained at mgr.onLine'),
    'E: a throwing engine callback is contained — the host survives');
  // Last resort: log → settle → exit, never swallow-and-continue.
  const fakeProc = new (require('events').EventEmitter)();
  let settled = false, exitCode = null;
  installUncaughtPolicy({ log, proc: fakeProc,
    settle: () => { settled = true; }, exit: (c) => { exitCode = c; } });
  fakeProc.emit('uncaughtException', new Error('fatal boom'));
  ok(settled && exitCode === 1, 'E: uncaughtException runs the settle, then exits 1');
  ok(log.text().includes('uncaughtException (last-resort policy'), 'E: the last-resort path is logged');
}

/* ================= F. transport edge + elevation (R-33, §2.2, §2.4) ================= */
function sectionEdges() {
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  /* BUILD 2059 (R-HTTP): the ipcMain svc:call edge is deleted —
   * the same routing lives in main's hostCall (reached over the
   * HTTP /api/proc/* routes) and events forward over the WS
   * broadcast instead of win.webContents.send('svc:event'). */
  const hostCallFn = main.slice(main.indexOf('async function hostCall(method, params)'));
  ok(hostCallFn.includes("method.startsWith('proc.')") && hostCallFn.includes('procCall(method, params)'),
    'F: hostCall routes the proc.* family to the in-process proc-manager');
  ok(!main.includes('service.call') && !main.includes('class ServiceClient'),
    'F: no pipe fallback remains after WS-E — the host call path is fully in-process (R-01/R-04 retirement)');
  ok(main.includes("method === 'shell.log'") && main.includes('hostLog.shell'),
    'F: shell.log is a direct host-log write in main (R-32)');
  const httpApi = fs.readFileSync(path.join(electronDir, 'host', 'http-api.js'), 'utf8');
  ok(main.includes('wsBroadcast = httpApi.broadcast') && main.includes('emitSvcEvent') &&
     httpApi.includes('function broadcast(ev)'),
    'F: events still forward to the renderer — emitSvcEvent hands the envelope to the HTTP API broadcast over /ws (R-33)');
  /* FIX ROUND 1 (B-2): the text-order pins that masked the
   * fall-through are REPLACED by behavioural subprocess checks
   * against the real entry branch (host/main-entry.js via
   * tools/fix2050-entry-driver.cjs): effects, not text. */
  {
    const driver = path.join(__dirname, 'fix2050-entry-driver.cjs');
    const runFx = (args, mode) => {
      const fx = path.join(os.tmpdir(), 'ember2050-fx-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.log');
      const r = spawnSync(process.execPath, [driver, ...args],
        { env: { ...process.env, FX_EFFECTS: fx, FX_MODE: mode || 'ok' }, encoding: 'utf8', timeout: 15000 });
      let text = ''; try { text = fs.readFileSync(fx, 'utf8'); } catch {}
      try { fs.unlinkSync(fx); } catch {}
      return { status: r.status, text };
    };
    const okRun = runFx(['--uninstall-cleanup', '--delete-data']);
    ok(okRun.status === 0 && okRun.text.includes('cleanup:true') && okRun.text.includes('exit:0')
      && !okRun.text.includes('launch'),
      'F: BEHAVIOURAL — cleanup mode runs ONLY the awaited cleanup, exits 0, never reaches launch/lock/window (§2.2 iv, B-2)');
    const failRun = runFx(['--uninstall-cleanup'], 'fail');
    ok(failRun.status === 1 && failRun.text.includes('exit:1') && !failRun.text.includes('launch'),
      'F: BEHAVIOURAL — a failed cleanup exits 1 honestly and still never launches (B-2)');
    const plainRun = runFx([]);
    ok(plainRun.text.includes('launch') && !plainRun.text.includes('cleanup:'),
      'F: BEHAVIOURAL — without the arg the entry launches and runs no cleanup (B-2)');
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(electronDir, 'package.json'), 'utf8'));
  ok(pkg.build.win.requestedExecutionLevel === 'requireAdministrator',
    'F: elevation — requestedExecutionLevel: requireAdministrator (§2.2)');
  ok(pkg.devDependencies.electron === '45.5.0', 'F: Electron stays pinned at 45.5.0 (Δ-19)');
  ok(pkg.build.files.includes('host/**'), 'F: the host modules ship in the package');
  const html = fs.readFileSync(path.join(electronDir, 'renderer/index.html'), 'utf8');
  ok(html.indexOf('mv-every.js') > 0 && html.indexOf('mv-every.js') < html.indexOf('controllers.js'),
    'F: index.html loads mv-every.js before controllers.js');
  // §2.4 conversions: telemetry via mvEvery; proof loops untouched.
  const ctrls = fs.readFileSync(path.join(electronDir, 'renderer/controllers.js'), 'utf8');
  ok(ctrls.includes('this.timer = telemetryEvery(') && ctrls.includes('}, 5000);'),
    'F: the Xray traffic 5 s poll runs through mvEvery');
  const app = fs.readFileSync(path.join(electronDir, 'renderer/app.js'), 'utf8');
  /* BUILD 2060: the Mozilla status poll is no longer an app.js
   * telemetryEvery loop — app.js delegates to the controller's
   * own startStatusPolling, and the arman controller polls on a
   * plain 2 s setInterval (STATUS_POLL_MS), never through
   * mvEvery (proof/status machinery stays off the telemetry
   * timers, as §2.4 requires). */
  const arman = fs.readFileSync(path.join(electronDir, 'renderer/mozilla-arman-controller.js'), 'utf8');
  ok(app.includes('CTRLS.mozilla.startStatusPolling()') && app.includes('CTRLS.mozilla.stopStatusPolling()') && !app.includes('mozillaStatusTimer'),
    'F: BUILD 2060 — the Mozilla status poll delegates to the controller (no app.js telemetryEvery loop, no mozillaStatusTimer)');
  ok(arman.includes('setInterval(() => { this.refresh().catch(() => {}); }, STATUS_POLL_MS') && !arman.includes('telemetryEvery') && !arman.includes('mvEvery'),
    'F: BUILD 2060 — the controller status poll is a plain 2 s setInterval, never mvEvery');
  ok(app.includes('telemetryEvery(() => {') && app.includes('.cs-sess-time'),
    'F: the session clock runs through mvEvery');
  ok(!ctrls.includes('_raceSignInPrompt') && !ctrls.includes('setInterval(() => { if (ctx.cancelled)'),
    'F: BUILD 2060 — proof machinery is NOT converted: the old 25 ms cancel watch retired with the old sign-in flow (the arman controller owns the prompt race); no setInterval watch was routed through mvEvery');
}

/* ================= G. mvEvery behaviour ================= */
async function sectionMvEvery() {
  const listeners = {};
  const doc = { hidden: false,
    addEventListener: (n, f) => { listeners[n] = f; },
    removeEventListener: (n) => { delete listeners[n]; } };
  global.document = doc;
  global.window = {};
  delete require.cache[require.resolve(path.join(electronDir, 'renderer/mv-every.js'))];
  const { mvEvery } = require(path.join(electronDir, 'renderer/mv-every.js'));
  ok(typeof mvEvery === 'function' && typeof global.window.mvEvery === 'function',
    'G: mvEvery is exposed on window');
  let ticks = 0;
  const h = mvEvery(() => { ticks++; }, 30);
  await sleep(110);
  const visibleTicks = ticks;
  ok(visibleTicks >= 2, 'G: ticks run on cadence while visible', String(visibleTicks));
  doc.hidden = true; listeners['visibilitychange']();
  const atHide = ticks;
  await sleep(110);
  ok(ticks === atHide, 'G: ticks PAUSE while hidden');
  doc.hidden = false; listeners['visibilitychange']();
  ok(ticks === atHide + 1, 'G: a catch-up tick fires on return');
  await sleep(80);
  ok(ticks > atHide + 1, 'G: the cadence resumes after return');
  h.stop();
  const atStop = ticks;
  doc.hidden = true; if (listeners['visibilitychange']) listeners['visibilitychange']();
  doc.hidden = false; if (listeners['visibilitychange']) listeners['visibilitychange']();
  await sleep(80);
  ok(ticks === atStop, 'G: stop() is final — no resume, no catch-up');
  delete global.document; delete global.window;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-foundation-'));
  try {
    sectionCorePaths();
    sectionHostLog(tmp);
    await sectionProcManager(tmp);
    await sectionJobObject(tmp);
    sectionBoundary();
    sectionEdges();
    await sectionMvEvery();
  } catch (e) {
    fails++;
    console.log('FAIL suite crashed :: ' + ((e && e.stack) || e));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    delete process.env.STUB_HOSTVAR;
  }
  console.log('foundation2050: ' + count + ' checks, ' + fails + ' failures, ' + skips + ' skips');
  process.exit(fails ? 1 : 0);
})();
