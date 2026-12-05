'use strict';
/* BUILD 2057 (W-LANT) — regression locks for the bansos
 * analysis findings L-5…L-9 (lantern-manager.js) and L-14
 * (uninstall-cleanup.js). One lock per finding.
 *
 * Seams: the SAME ones the tree already uses —
 *   - lantern-manager's win32 paths run through the
 *     validating fake-koffi (ffi2050's harness) injected as
 *     deps.koffi into a platform:'win32' LanternManager;
 *     per-API behaviour overrides wrap the fake's func()
 *     factory BY FUNCTION NAME inside this file (the fake
 *     itself is untouched — it belongs to another
 *     workstream).
 *   - the manager-level locks (L-8, L-9c) use lantern2050's
 *     injected dirAdapter / currentPrincipal / proc /
 *     transport seams.
 *   - L-14 uses uninstall-cleanup's createCleanup deps
 *     ({ run, fsx, log }) exactly as installer2050 does.
 * No new product seam was needed: deps.koffi injection and
 * createCleanup's deps already reach every convicted path.
 * Exit code is the gate. */
const path = require('path');

const hostDir = path.join(__dirname, '..', 'host');
const { createFakeKoffi, PRINCIPAL_SID } = require(path.join(__dirname, 'fake-koffi.cjs'));
const { LanternManager, directorySecurity, lanternPrincipalsFor } =
  require(path.join(hostDir, 'lantern-manager'));
const UC = require(path.join(hostDir, 'uninstall-cleanup'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
const captureLog = () => {
  const lines = [];
  return { lines, log: (l) => lines.push(String(l)), text: () => lines.join('\n') };
};

/* Wrap a fake-koffi so selected native functions (by name)
 * are replaced: overrides[name] receives the fake's real
 * implementation and returns the replacement. Everything
 * else (load/decode/array/address/alloc…) passes through. */
function wrapFake(fake, overrides) {
  const koffi = Object.assign({}, fake);
  koffi.load = (dll) => {
    const lib = fake.load(dll);
    return {
      func(sig) {
        const fn = lib.func(sig);
        const m = /([A-Za-z_]\w*)\s*\(/.exec(sig);
        const name = m && m[1];
        if (name && overrides[name]) return overrides[name](fn);
        return fn;
      },
    };
  };
  return koffi;
}
const winMgr = (fake, overrides, log) => new LanternManager({
  platform: 'win32', koffi: wrapFake(fake, overrides || {}), log: log || captureLog(),
});

/* ================= L-5: sdParts frees the descriptor on failure ================= */
async function sectionL5() {
  console.log('L-5. sdParts LocalFree discipline (lantern-manager)');
  const sddl = directorySecurity(lanternPrincipalsFor(PRINCIPAL_SID, true));
  const dir = 'C:\\ProgramData\\Lantern';
  // GetOwner fails after ConvertSD built the descriptor.
  {
    const fake = createFakeKoffi();
    const mgr = winMgr(fake, { GetSecurityDescriptorOwner: () => () => false });
    let err = '';
    try { mgr.dirAdapter.create(dir, sddl); } catch (e) { err = e.message; }
    ok(/carries no owner/.test(err), 'L-5: create fails when the converted descriptor has no readable owner', err);
    ok(fake.__fake.leaks().length === 0,
      'L-5: the descriptor is LocalFree\'d when GetOwner fails inside sdParts (no native leak)',
      fake.__fake.leaks().join(' | '));
  }
  // GetDacl fails after GetOwner succeeded.
  {
    const fake = createFakeKoffi();
    const mgr = winMgr(fake, { GetSecurityDescriptorDacl: () => () => false });
    let err = '';
    try { mgr.dirAdapter.create(dir, sddl); } catch (e) { err = e.message; }
    ok(/carries no DACL/.test(err), 'L-5: create fails when the converted descriptor has no readable DACL', err);
    ok(fake.__fake.leaks().length === 0,
      'L-5: the descriptor is LocalFree\'d when GetDacl fails inside sdParts (no native leak)',
      fake.__fake.leaks().join(' | '));
  }
}

/* ================= L-6: inspect — only NOT_FOUND means missing ================= */
async function sectionL6() {
  console.log('L-6. inspect GetFileAttributes error classes (lantern-manager)');
  const dir = 'C:\\ProgramData\\Lantern';
  // Access denied (5): surfaces, and prepareDataDir never
  // falls into the create path.
  {
    const fake = createFakeKoffi();
    fake.__fake.state.dirExists = false;
    const mgr = winMgr(fake, {
      GetFileAttributesW: () => () => 0xFFFFFFFF,
      GetLastError: () => () => 5, // ERROR_ACCESS_DENIED
    });
    let err = '';
    try { mgr.dirAdapter.inspect(dir); } catch (e) { err = e.message; }
    ok(/GetFileAttributes failed \(5\)/.test(err),
      'L-6: access-denied on inspect surfaces as an error, not "missing"', err);
    let perr = '';
    try { await mgr.prepareDataDir(dir); } catch (e) { perr = e.message; }
    ok(/GetFileAttributes failed \(5\)/.test(perr) && fake.__fake.state.dirExists === false,
      'L-6: prepareDataDir does NOT take the create path on access-denied', perr);
  }
  // Not found (2): still means missing.
  {
    const fake = createFakeKoffi();
    fake.__fake.state.dirExists = false;
    const mgr = winMgr(fake, {
      GetFileAttributesW: () => () => 0xFFFFFFFF,
      GetLastError: () => () => 2, // ERROR_FILE_NOT_FOUND
    });
    const info = mgr.dirAdapter.inspect(dir);
    ok(info.exists === false, 'L-6: ERROR_FILE_NOT_FOUND still reads as missing');
  }
}

/* ================= L-7: exe-path buffer grows on INSUFFICIENT_BUFFER ================= */
async function sectionL7() {
  console.log('L-7. QueryFullProcessImageNameW grow-and-retry (lantern-manager)');
  {
    const fake = createFakeKoffi();
    const longImage = 'C:\\ember\\' + 'x'.repeat(1400) + '\\lanternd.exe'; // > 1024 chars
    fake.__fake.state.pipeImage = longImage;
    const mgr = winMgr(fake, {});
    const auth = await mgr.authenticate(4242, longImage);
    const drives = fake.__fake.state.queryImage;
    ok(auth === null && drives.length >= 2 && drives[0].offered === 1024 && drives[1].offered > 1024,
      'L-7: a genuine daemon image longer than 1024 chars authenticates after grow-and-retry',
      JSON.stringify(drives));
    ok(fake.__fake.faults.length === 0, 'L-7: no native faults on the grown retry', fake.__fake.faults.join(' | '));
    ok(fake.__fake.leaks().length === 0, 'L-7: no leaks on the grown retry', fake.__fake.leaks().join(' | '));
  }
  {
    // Beyond the sane cap: still the not-the-daemon verdict,
    // never an unbounded allocation or a native fault.
    const fake = createFakeKoffi();
    const hugeImage = 'C:\\ember\\' + 'y'.repeat(40000) + '\\lanternd.exe';
    fake.__fake.state.pipeImage = hugeImage;
    const mgr = winMgr(fake, {});
    let err = '';
    try { await mgr.authenticate(4242, hugeImage); } catch (e) { err = e.message; }
    ok(/not the daemon this service started/.test(err),
      'L-7: an image beyond the cap keeps the not-the-daemon verdict', err);
    ok(fake.__fake.faults.length === 0, 'L-7: no native faults past the cap', fake.__fake.faults.join(' | '));
  }
}

/* ================= L-8: call() ceiling timer is cleared ================= */
/* The lock is behavioural: a CHILD process (this same file
 * with REPAIR2057_LANT_CHILD=1) makes one successful call
 * under a 30 s ceiling and then reaches the end of its
 * script WITHOUT process.exit. If the ceiling timer leaks
 * (the pre-fix shape), the timer holds the child's event
 * loop alive for the full 30 s and the parent's 8 s spawn
 * budget kills it; with the timer cleared, the child exits
 * immediately on its own. */
const CHILD_CAP_MS = 30000;
function fakeProcRunning() {
  return { state: () => ({ name: 'lanternd', running: true, pid: 4242, exitCode: -1, exited: false }) };
}
async function childMain() {
  const mgr = new LanternManager({
    platform: 'linux', log: captureLog(), procManager: fakeProcRunning(),
    authenticate: async () => null,
    dialPipe: async () => ({ destroy() {} }),
    transportFactory: { send: async () => ({ status: 200, body: Buffer.from('"connected"') }) },
    budgets: { pipeWait: 1000, call: 20000, connect: 300000, cap: CHILD_CAP_MS, capConnect: CHILD_CAP_MS },
  });
  mgr.exePath = 'C:\\ember\\lanternd.exe';
  const r = await mgr.call({ method: 'GET', path: '/vpn/status' });
  console.log('child call ok status=' + r.status + ' body=' + r.body);
  // Deliberately NO process.exit: natural exit is the proof.
}
async function sectionL8() {
  console.log('L-8. manager ceiling timer lifecycle (lantern-manager)');
  const proc = fakeProcRunning();
  const mgr = new LanternManager({
    platform: 'linux', log: captureLog(), procManager: proc,
    authenticate: async () => null,
    dialPipe: async () => ({ destroy() {} }),
    transportFactory: { send: async () => ({ status: 200, body: Buffer.from('"connected"') }) },
    budgets: { pipeWait: 1000, call: 20000, connect: 300000, cap: 5000, capConnect: 5000 },
  });
  mgr.exePath = 'C:\\ember\\lanternd.exe';
  const r = await mgr.call({ method: 'GET', path: '/vpn/status' });
  ok(r.status === 200 && r.body === 'connected', 'L-8: the call itself still succeeds');
  {
    const { spawnSync } = require('child_process');
    const res = spawnSync(process.execPath, [__filename], {
      env: Object.assign({}, process.env, { REPAIR2057_LANT_CHILD: '1' }),
      timeout: 8000, encoding: 'utf8',
    });
    ok(!res.error && res.status === 0 && String(res.stdout || '').includes('child call ok'),
      'L-8: after a settled call the process exits on its own (no leaked ' + (CHILD_CAP_MS / 1000) + ' s ceiling timer holding the loop)',
      'error=' + (res.error && res.error.code) + ' status=' + res.status + ' stdout=' + String(res.stdout || ''));
  }
  // And the ceiling still fires against a hung transport.
  const hangMgr = new LanternManager({
    platform: 'linux', log: captureLog(), procManager: proc,
    authenticate: async () => null,
    dialPipe: async () => ({ destroy() {} }),
    transportFactory: { send: () => new Promise(() => {}) },
    budgets: { pipeWait: 1000, call: 20000, connect: 300000, cap: 120, capConnect: 120 },
  });
  hangMgr.exePath = 'C:\\ember\\lanternd.exe';
  let err = '';
  try { await hangMgr.call({ method: 'GET', path: '/vpn/status' }); } catch (e) { err = e.message; }
  ok(/exceeded the manager budget/.test(err), 'L-8: the ceiling still bounds a hung call', err);
}

/* ================= L-9: elevatedAdmin probe fails closed ================= */
async function sectionL9() {
  console.log('L-9. elevatedAdmin probe failure is loud + fail-closed (lantern-manager)');
  {
    const fake = createFakeKoffi();
    const log = captureLog();
    const mgr = winMgr(fake, { CreateWellKnownSid: () => () => false }, log);
    let err = '';
    try { mgr.currentPrincipal(); } catch (e) { err = e.message; }
    ok(/CreateWellKnownSid failed/.test(err) && /could not be performed/.test(err),
      'L-9: a CreateWellKnownSid failure throws instead of returning elevatedAdmin=false', err);
    ok(log.text().includes('lantern-principal: probe FAILED'),
      'L-9: the CreateWellKnownSid failure is logged loudly', log.text());
  }
  {
    const fake = createFakeKoffi();
    const log = captureLog();
    const mgr = winMgr(fake, { CheckTokenMembership: () => () => false }, log);
    let err = '';
    try { mgr.currentPrincipal(); } catch (e) { err = e.message; }
    ok(/CheckTokenMembership failed/.test(err),
      'L-9: a CheckTokenMembership failure throws instead of returning elevatedAdmin=false', err);
    ok(log.text().includes('lantern-principal: probe FAILED'),
      'L-9: the CheckTokenMembership failure is logged loudly', log.text());
  }
  {
    // Manager level: a throwing principal probe stops
    // prepareDataDir before inspect/create/repair — the
    // principal set is never built on a failed probe.
    const touched = [];
    const adapter = {
      enablePrivileges() { return null; },
      inspect() { touched.push('inspect'); return { exists: false }; },
      create() { touched.push('create'); return true; },
      repair() { touched.push('repair'); return null; },
      owner() { return null; },
    };
    const mgr = new LanternManager({
      platform: 'linux', log: captureLog(), dirAdapter: adapter,
      currentPrincipal: () => { throw new Error('probe exploded'); },
    });
    let err = '';
    try { await mgr.prepareDataDir('C:\\ProgramData\\Lantern'); } catch (e) { err = e.message; }
    ok(err === 'probe exploded' && touched.length === 0,
      'L-9: prepareDataDir does not proceed (no inspect/create/repair) on a failed probe',
      err + ' touched=' + touched.join(','));
  }
}

/* ================= L-14: uninstall stat errors are not "missing" ================= */
function codedError(code) {
  const e = new Error(code + ': fake stat failure');
  e.code = code;
  return e;
}
const KS_EXE = path.join(path.sep, 'fake', 'core', 'ember-killswitch.exe');
const TAP_EXE = path.join(path.sep, 'fake', 'tapctl.exe');
async function sectionL14() {
  console.log('L-14. uninstall-cleanup stat-error classes');
  // Builds with explicit killswitchPath/tapctlPath:
  async function build(statImpl, runImpl, extra) {
    const calls = [];
    const lines = [];
    const cleanup = UC.createCleanup(Object.assign({
      run: async (file, args) => {
        calls.push([String(file), (args || []).slice()]);
        if (runImpl) return runImpl(file, args);
        return { code: 0, stdout: '', stderr: '' };
      },
      log: (l) => lines.push(String(l)),
      scExe: 'sc.exe',
      fsx: { statSync: statImpl },
      killswitchPath: KS_EXE, tapctlPath: TAP_EXE,
      pollMs: 1, stopTimeoutMs: 20, goneTimeoutMs: 20,
    }, extra || {}));
    return { cleanup, calls, lines };
  }
  {
    const { cleanup, calls, lines } = await build((p) => {
      if (String(p) === KS_EXE) throw codedError('EPERM');
      throw codedError('ENOENT');
    });
    const r = await cleanup.runCleanup({ deleteData: false });
    const disarm = calls.filter(([f, a]) => f === KS_EXE && a[0] === 'disarm');
    ok(disarm.length === 1 && r.ok,
      'L-14: an EPERM stat error on the kill-switch helper does NOT skip the disarm — it is attempted',
      JSON.stringify(calls));
    ok(lines.some((l) => l.includes('WARNING') && l.includes('ember-killswitch') && l.includes('attempting')),
      'L-14: the EPERM stat failure on the helper is logged loudly', lines.join(' | '));
  }
  {
    // EPERM + the attempted disarm fails → honestly reported.
    const { cleanup } = await build(
      (p) => { if (String(p) === KS_EXE) throw codedError('EPERM'); throw codedError('ENOENT'); },
      async (file) => (String(file) === KS_EXE
        ? { code: 1, stdout: '', stderr: 'wfp boom' }
        : { code: 0, stdout: '', stderr: '' }));
    const r = await cleanup.runCleanup({ deleteData: false });
    ok(!r.ok && r.failures.some((f) => f.includes('disarm the kill switch')),
      'L-14: a failed disarm after an EPERM stat aggregates a named failure (no silent success)',
      JSON.stringify(r.failures));
  }
  {
    // ENOENT → the pre-2055 shape is untouched: logged skip,
    // helper never run, cleanup ok.
    const { cleanup, calls, lines } = await build(() => { throw codedError('ENOENT'); });
    const r = await cleanup.runCleanup({ deleteData: false });
    ok(r.ok && calls.filter(([f]) => f === KS_EXE).length === 0 &&
       lines.some((l) => l.includes('ember-killswitch') && l.includes('skipped')),
      'L-14: ENOENT still means missing — logged skip, helper never run', lines.join(' | '));
  }
  {
    // tapctl: EPERM on stat → delete ATTEMPTED + logged
    // (duty stays log-but-continue: cleanup still ok).
    const { cleanup, calls, lines } = await build((p) => {
      if (String(p) === TAP_EXE) throw codedError('EPERM');
      throw codedError('ENOENT');
    });
    const r = await cleanup.runCleanup({ deleteData: false });
    const del = calls.filter(([f, a]) => f === TAP_EXE && a[0] === 'delete');
    ok(del.length === 1 && r.ok,
      'L-14: an EPERM stat error on tapctl does NOT skip the adapter delete — it is attempted',
      JSON.stringify(calls));
    ok(lines.some((l) => l.includes('WARNING') && l.includes('tapctl') && l.includes('attempting')),
      'L-14: the EPERM stat failure on tapctl is logged loudly', lines.join(' | '));
  }
  {
    // tapctl ENOENT → left-in-place skip, never run.
    const { cleanup, calls, lines } = await build(() => { throw codedError('ENOENT'); });
    const r = await cleanup.runCleanup({ deleteData: false });
    ok(r.ok && calls.filter(([f]) => f === TAP_EXE).length === 0 &&
       lines.some((l) => l.includes('tapctl') && l.includes('left in place')),
      'L-14: tapctl ENOENT still means missing — logged skip, tapctl never run', lines.join(' | '));
  }
}

if (process.env.REPAIR2057_LANT_CHILD === '1') {
  childMain().catch((e) => { console.error('child failed', e); process.exit(1); });
} else (async () => {
  try {
    await sectionL5();
    await sectionL6();
    await sectionL7();
    await sectionL8();
    await sectionL9();
    await sectionL14();
  } catch (e) {
    fails++;
    console.log('FAIL suite crashed :: ' + ((e && e.stack) || e));
  }
  console.log('--- repair2057-lantern: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
