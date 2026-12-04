'use strict';
/* BUILD 2055 (WS4, P-2/W-H2 — RE-SCOPED to the live host) —
 * the service-log stub suite.
 *
 * The original WS4 landed in core/cmd/ember-service, a package
 * retired since build 2050 (its main.go tombstone: not built,
 * shipped or gated; successors live in electron/host/). The
 * live counterparts proven here:
 *   A. proc-manager.js's proc.start record no longer logs
 *      argument VALUES (engine args can carry tokens) — it
 *      logs argc=<n>; every REFUSED outcome record still logs.
 *      Driven exactly as foundation2050 §C drives ProcManager:
 *      a real child (a copy of the node binary running a stub
 *      script) over a real createCorePaths install root.
 *   B. HostLog pins the WS4 DACL contract at init through
 *      protected-store's applySddl export: the directory gets
 *      the exact inheritable SDDL, service.log (and
 *      service.log.old when present) the exact file SDDL. The
 *      applier is stubbed at the constructor seam (the
 *      deps.protector injection every host manager uses), and
 *      the REAL protector is also driven through ffi2050's
 *      validating fake-koffi.
 *   C. An applier failure is logged loudly by name and init
 *      continues — logging works afterwards (host-log's
 *      best-effort discipline: failures never block startup).
 * Plain node; the exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const electronDir = path.join(__dirname, '..');
const hostDir = path.join(electronDir, 'host');

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { ProcManager } = require(path.join(hostDir, 'proc-manager'));
const { HostLog, RotatingLogWriter, SDDL_LOG_DIR, SDDL_LOG_FILE } = require(path.join(hostDir, 'host-log'));
const { createProtector } = require(path.join(hostDir, 'protected-store'));
const { createFakeKoffi } = require(path.join(__dirname, 'fake-koffi.cjs'));

function captureLog() {
  const lines = [];
  return { lines, log: (l) => lines.push(String(l)), text: () => lines.join('\n') };
}

const MARKER = 'SECRET-MARKER-2055-do-not-log';
const STUB_SRC = `'use strict';
process.stdin.on('end', () => process.exit(0));
setInterval(() => {}, 1000);
`;

/* ================= A. proc-manager argv scrub ================= */
async function sectionProc(tmp) {
  console.log('A. proc-manager: proc.start logs argc, never argument values');
  const root = path.join(tmp, 'install');
  const stubExe = path.join(root, 'xray', 'xray.exe');
  fs.mkdirSync(path.dirname(stubExe), { recursive: true });
  fs.copyFileSync(process.execPath, stubExe);
  try { fs.chmodSync(stubExe, 0o755); } catch {}
  const stubScript = path.join(tmp, 'xray-stub.cjs');
  fs.writeFileSync(stubScript, STUB_SRC);

  const log = captureLog();
  const pm = new ProcManager({ corePaths: createCorePaths(root), log });
  const args = [stubScript, '--token', MARKER, '--config', MARKER + '-2'];
  const st = await pm.start({ name: 'xray', exe: 'xray', args });
  ok(st.running && st.pid > 0, 'A: start with marker-bearing args runs');
  const startLine = log.lines.find((l) => l.includes('proc.start name=xray'));
  ok(!!startLine && startLine.includes('argc=' + args.length),
    'A: the proc.start record carries argc=' + args.length, startLine);
  ok(!!startLine && !startLine.includes('args='),
    'A: the proc.start record has no args= field', startLine);
  ok(!log.text().includes(MARKER),
    'A: NO log line contains the marker secret from the args');
  await pm.stop('xray');
  await sleep(100);
  ok(!log.text().includes(MARKER),
    'A: the marker is still absent after stop/exit records land');

  // A refused start still leaves its REFUSED record — and the
  // refusal path (which logs proc.start first) leaks nothing.
  let refused = '';
  try { await pm.start({ name: 'Bad Name!', exe: 'xray', args: [MARKER] }); }
  catch (e) { refused = e.message; }
  ok(/bad process name/.test(refused), 'A: the bad-name start is refused', refused);
  ok(log.lines.some((l) => l.includes('REFUSED: bad process name')),
    'A: the REFUSED record is still logged for a refused start');
  ok(!log.text().includes(MARKER),
    'A: the refused start\'s records contain no marker either');
}

/* ================= B. host-log DACL via the applier seam ================= */
function sectionAcl(tmp) {
  console.log('B. host-log DACL: exact SDDLs through the applySddl seam');
  ok(SDDL_LOG_DIR === 'D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;OW)',
    'B: the directory SDDL is the WS4 contract verbatim', SDDL_LOG_DIR);
  ok(SDDL_LOG_FILE === 'D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;OW)',
    'B: the file SDDL is the WS4 contract verbatim', SDDL_LOG_FILE);

  // Stub applier at the constructor seam; .old present.
  const dir = path.join(tmp, 'logacl');
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, 'service.log');
  fs.writeFileSync(filePath + '.old', 'previous generation\n');
  const calls = [];
  const stub = { applySddl(p, sddl) { calls.push([p, sddl]); return null; } };
  const hl = new HostLog({ filePath, stderr: { write: () => {} }, protector: stub });
  ok(calls.length === 3, 'B: the applier ran for dir + service.log + service.log.old', JSON.stringify(calls));
  ok(calls.length >= 1 && calls[0][0] === dir && calls[0][1] === SDDL_LOG_DIR,
    'B: the directory received the exact directory SDDL', JSON.stringify(calls[0]));
  ok(calls.some(([p, s]) => p === filePath && s === SDDL_LOG_FILE),
    'B: service.log received the exact file SDDL');
  ok(calls.some(([p, s]) => p === filePath + '.old' && s === SDDL_LOG_FILE),
    'B: service.log.old received the exact file SDDL');
  hl.close();

  // .old absent: only dir + the live log are pinned.
  const dir2 = path.join(tmp, 'logacl2');
  const filePath2 = path.join(dir2, 'service.log');
  const calls2 = [];
  const stub2 = { applySddl(p, sddl) { calls2.push([p, sddl]); return null; } };
  const hl2 = new HostLog({ filePath: filePath2, stderr: { write: () => {} }, protector: stub2 });
  ok(calls2.length === 2 && calls2[0][1] === SDDL_LOG_DIR && calls2[1][0] === filePath2 && calls2[1][1] === SDDL_LOG_FILE,
    'B: with no .old present, exactly dir + service.log are pinned', JSON.stringify(calls2));
  hl2.close();

  // The REAL protector through ffi2050's validating fake-koffi:
  // the full ConvertSD → GetDacl → SetNamed(PROTECTED_DACL)
  // chain executes for every target, with no native faults.
  const dir3 = path.join(tmp, 'logacl3');
  const filePath3 = path.join(dir3, 'service.log');
  const fake = createFakeKoffi();
  const prot = createProtector({ platform: 'win32', koffi: fake });
  const hl3 = new HostLog({ filePath: filePath3, stderr: { write: () => {} }, protector: prot });
  const named = fake.__fake.state.setNamed;
  ok(named.length === 2 && named.every((n) => n.daclPtr !== 0n &&
     (n.info & 0x00000004) !== 0 && (n.info & 0x80000000) !== 0),
    'B: the real protector pinned dir + log through SetNamedSecurityInfoW with DACL | PROTECTED_DACL and a real DACL pointer',
    JSON.stringify(named, (k, v) => (typeof v === 'bigint' ? '0x' + v.toString(16) : v)));
  ok(fake.__fake.faults.length === 0, 'B: zero native faults recorded by the fake', fake.__fake.faults.join(' | '));
  hl3.close();
}

/* ================= C. applier failure: logged, init continues ================= */
function sectionAclFailure(tmp) {
  console.log('C. host-log DACL: an applier failure is logged and never blocks');
  const dir = path.join(tmp, 'logfail');
  const filePath = path.join(dir, 'service.log');
  const errLines = [];
  const failing = { applySddl() { return new Error('pin refused (stub)'); } };
  let hl = null, threw = null;
  try {
    hl = new HostLog({ filePath, stderr: { write: (s) => errLines.push(s) }, protector: failing });
  } catch (e) { threw = e; }
  ok(!threw && !!hl, 'C: HostLog construction survives an applier failure', threw && threw.message);
  const errText = errLines.join('');
  ok(errText.includes('service.log DACL tightening FAILED') && errText.includes('pin refused (stub)'),
    'C: the failure is logged loudly, naming the failure', errText.trim().split('\n')[0]);
  hl.log('logging continues after the DACL failure');
  ok(fs.readFileSync(filePath, 'utf8').includes('logging continues after the DACL failure'),
    'C: init continued — records still land in service.log after the failure');
  hl.close();

  // A THROWING applier is the same shape: logged, swallowed.
  const errLines2 = [];
  const throwing = { applySddl() { throw new Error('applier exploded (stub)'); } };
  let hl2 = null, threw2 = null;
  try {
    hl2 = new HostLog({ filePath: path.join(tmp, 'logfail2', 'service.log'),
      stderr: { write: (s) => errLines2.push(s) }, protector: throwing });
  } catch (e) { threw2 = e; }
  ok(!threw2 && !!hl2 && errLines2.join('').includes('service.log DACL tightening FAILED'),
    'C: a throwing applier is also logged by name and swallowed');
  if (hl2) hl2.close();
}

/* ================= D. rotation re-tightens (W10) ================= */
function sectionRotate(tmp) {
  const dir = path.join(tmp, 'rot');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'service.log');
  let rotations = 0;
  const w = new RotatingLogWriter(file, 64, () => { rotations++; });
  w.write('x'.repeat(40) + '\n');
  w.write('y'.repeat(40) + '\n');   // crosses the 64-byte cap → rotate
  ok(rotations === 1 && fs.existsSync(file + '.old'),
    'D: a mid-life rotation fires onRotate exactly once (the fresh service.log gets its DACL re-tightened by HostLog)',
    'rotations=' + rotations);
  w.close();
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2055-servicelog-'));
  try {
    await sectionProc(tmp);
    sectionAcl(tmp);
    sectionAclFailure(tmp);
    sectionRotate(tmp);
  } catch (e) {
    fails++;
    console.log('FAIL suite crashed :: ' + ((e && e.stack) || e));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  console.log('repair2055-servicelog: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
