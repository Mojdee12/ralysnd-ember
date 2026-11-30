'use strict';
/* BUILD 2050 FIX ROUND 3 — the koffi FFI regression lock.
 *
 * CI run 4 (46519358770) was the first-ever Windows execution
 * of the host's koffi bindings, and both flagship bindings
 * were defective in PRODUCT code:
 *   A. job-object ensureJob called koffi.encode(info, EXT) —
 *      2 arguments, value-first. koffi 3.3.8's encode is
 *      encode(ptr, [offset], type, value): "Expected 3 to 5
 *      arguments, got 2" on every Windows start, so the Job
 *      Object backend was UNAVAILABLE on every real host.
 *   B. protected-store's advapi32 prototypes declared every
 *      out-parameter WITHOUT _Out_/_Inout_, so koffi never
 *      copied a single out value back (the converted security
 *      descriptor pointer above all); the chain then called
 *      GetSecurityDescriptorDacl on a NULL descriptor and the
 *      node process died natively inside test-control start()
 *      (harness2050 §B printed its last ok and vanished — no
 *      JS error, no summary). The same prototypes also used
 *      1-byte koffi `bool *` for Windows LPBOOL (4-byte BOOL)
 *      out-cells — a heap overflow in the same call.
 *
 * This suite drives BOTH win32 paths — plus the same-class
 * paths in reap.js, lantern-manager.js and tun-manager.js —
 * through the VALIDATING FAKE-KOFFI (fake-koffi.cjs), which
 * emulates koffi 3.3.8's arity, direction/copy-back, alloc
 * and bool-width semantics and records native faults. It
 * FAILS against the defective code (run pre-fix and captured
 * in 2050-fix-round-3.md) and passes after the fix — that
 * before/after is the regression lock. The real-Windows proof
 * remains the tier-(b) legs + foundation §D on the runner.
 */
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
const noFaults = (fake, name) => ok(fake.__fake.faults.length === 0,
  name + ': zero native faults recorded by the fake', fake.__fake.faults.join(' | '));
const noLeaks = (fake, name) => ok(fake.__fake.leaks().length === 0,
  name + ': every LocalAlloc-style block freed exactly once (LocalFree discipline)', fake.__fake.leaks().join(' | '));

const { createFakeKoffi, PRINCIPAL_SID } = require(path.join(__dirname, 'fake-koffi.cjs'));
const { createJobBackend } = require(path.join(hostDir, 'job-object'));
const { createProtector } = require(path.join(hostDir, 'protected-store'));
const { createReaper, createProcessSeam } = require(path.join(hostDir, 'reap'));
const { LanternManager } = require(path.join(hostDir, 'lantern-manager'));
const { win32AdapterBytes } = require(path.join(hostDir, 'tun-manager'));

const log = { log: () => {} };

/* ================= A. job-object win32 (Defect A) ================= */
function sectionJob() {
  console.log('A. job-object win32 through the validating fake-koffi');
  const fake = createFakeKoffi();
  const backend = createJobBackend({ platform: 'win32', koffi: fake, log });
  let killed = false;
  const proven = backend.probe(() => ({ pid: fake.__fake.state.pipePid, kill: () => { killed = true; } }));
  ok(proven === true && backend.available === true,
    'A: probe PROVES the win32 job backend (load + create + configure + test assignment)', backend.detail);
  ok(killed, 'A: the probe disposes of its test sleeper');
  const rec = fake.__fake.state.setInfoJob[0];
  ok(!!rec && rec.cls === 9, 'A: SetInformationJobObject used the ExtendedLimitInformation class (9)');
  ok(!!rec && rec.cb === 144,
    'A: the EXTENDED_LIMIT_INFORMATION buffer is the true x64 size (144 bytes — ProcessMemoryLimit/JobMemoryLimit present)',
    rec && ('cb=' + rec.cb));
  ok(!!rec && (rec.limitFlags & 0x2000) !== 0,
    'A: the encoded struct carries JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE into the native call');
  const err = backend.assign({ pid: 777 });
  ok(err === null, 'A: assign() of a real child succeeds through OpenProcess + AssignProcessToJobObject',
    err && err.message);
  noFaults(fake, 'A');
}

/* ================= B. protected-store win32 (Defect B) ================= */
function sectionStore() {
  console.log('B. protected-store win32 through the validating fake-koffi');
  const fake = createFakeKoffi();
  const prot = createProtector({ platform: 'win32', koffi: fake });
  const f = 'C:\\ProgramData\\Ralysnd Ember\\ember2050-test.json';
  const d = 'C:\\ProgramData\\Ralysnd Ember\\wireguard';
  const e1 = prot.secureFile(f);
  ok(e1 === null, 'B: secureFile completes the full ConvertSD → GetDacl → SetNamed chain', e1 && e1.message);
  const e2 = prot.secureDir(d);
  ok(e2 === null, 'B: secureDir completes the same chain with the inheritable SDDL', e2 && e2.message);
  const named = fake.__fake.state.setNamed;
  ok(named.length === 2 && named.every((n) => n.daclPtr !== 0n),
    'B: SetNamedSecurityInfoW received a REAL DACL pointer both times (never the NULL DACL that grants everyone access)');
  ok(named.length === 2 && named.every((n) => (n.info & 0x00000004) !== 0 && (n.info & 0x80000000) !== 0),
    'B: SetNamedSecurityInfoW carried DACL | PROTECTED_DACL both times');
  const v = prot.verifyProtected(f, 'file');
  ok(v.known === true && v.protected === true,
    'B: verifyProtected reads the SE_DACL_PROTECTED control bit back (known + protected)', JSON.stringify(v));
  noFaults(fake, 'B');
  noLeaks(fake, 'B');
}

/* ================= C. reap win32 (same-class audit) ================= */
async function sectionReap() {
  console.log('C. reap win32 (Toolhelp32 + debug privilege) through the fake');
  const fake = createFakeKoffi();
  const seam = createProcessSeam({ platform: 'win32', koffi: fake, log: () => {} });
  const list = await seam.listProcesses();
  ok(list.length === 2 && list.some((p) => p.pid === 111) && list.some((p) => p.pid === 222),
    'C: listProcesses enumerates the Toolhelp32 snapshot (alloc + encode dwSize + decode + image names)',
    JSON.stringify(list));
  ok(list.every((p) => typeof p.image === 'string' && p.image.endsWith('.exe')),
    'C: every enumerated process carries its full image path (QueryFullProcessImageNameW size copy-back)');
  const priv = await seam.enableDebugPrivilege();
  ok(priv === true, 'C: enableDebugPrivilege completes OpenProcessToken(_Out_) + Lookup + Adjust with a REAL token handle');
  const killed = await seam.killProcess(111);
  ok(killed === true && fake.__fake.state.terminated.includes(111),
    'C: killProcess terminates through OpenProcess + TerminateProcess');
  const reaper = createReaper({ platform: 'win32', koffi: fake, log: () => {} });
  reaper.reapExePath('C:\\ember\\xray.exe', new Set());
  ok(fake.__fake.state.terminated.filter((p) => p === 111).length >= 2 &&
     !fake.__fake.state.terminated.includes(222),
    'C: reapExePath kills exactly the same-image process and no other');
  noFaults(fake, 'C');
}

/* ================= D. lantern-manager win32 (same-class audit) ================= */
async function sectionLantern() {
  console.log('D. lantern-manager win32 (dir adapter + principal probe + pipe auth) through the fake');
  const fake = createFakeKoffi();
  const mgr = new LanternManager({ platform: 'win32', koffi: fake, log });
  const who = mgr.currentPrincipal();
  ok(who.sid === PRINCIPAL_SID && who.elevatedAdmin === true,
    'D: the principal probe reads the token user SID and the Administrators membership (all _Out_ copy-backs land)',
    JSON.stringify(who));
  const perr = await mgr.dirAdapter.enablePrivileges();
  ok(!perr, 'D: dir-adapter enablePrivileges completes against a REAL token handle', perr && perr.message);
  const dir = 'C:\\ProgramData\\Lantern';
  fake.__fake.state.dirExists = true;
  fake.__fake.state.ownerSid = PRINCIPAL_SID;
  const trusted = await mgr.prepareDataDir(dir);
  ok(trusted.action === 'trusted',
    'D: prepareDataDir trusts a dir whose owner the adapter actually read back (GetNamed + GetOwner + ConvertSid)',
    trusted.action);
  fake.__fake.state.ownerSid = 'S-1-5-21-9999-9999-9999';
  const repaired = await mgr.prepareDataDir(dir);
  ok(repaired.action === 'repaired',
    'D: prepareDataDir repairs a foreign-owned dir (SetNamed with the converted owner + DACL)', repaired.action);
  ok(fake.__fake.state.setNamed.some((n) => n.ownerPtr !== 0n && n.daclPtr !== 0n),
    'D: the repair SetNamedSecurityInfoW carried a real owner SID and a real DACL from the SDDL descriptor');
  fake.__fake.state.dirExists = false;
  const created = await mgr.prepareDataDir(dir);
  ok(created.action === 'created',
    'D: prepareDataDir creates a missing dir with a hand-built SECURITY_ATTRIBUTES over the SDDL descriptor',
    created.action);
  const auth = await mgr.authenticate(4242, 'C:\\ember\\lanternd.exe');
  ok(auth === null,
    'D: pipe authentication verifies the server pid (GetNamedPipeServerProcessId _Out_) and image (Query size _Inout_)',
    auth && auth.message);
  noFaults(fake, 'D');
  noLeaks(fake, 'D');
}

/* ================= E. tun-manager win32 (idiom clearance) ================= */
function sectionTun() {
  console.log('E. tun-manager win32 GetIfEntry2 (transient Buffer idiom)');
  const fake = createFakeKoffi();
  const adapterBytes = win32AdapterBytes({ koffi: fake });
  const r = adapterBytes(7);
  ok(r.ok === true && r.down === 123456 && r.up === 654321,
    'E: adapterBytes returns the counters the native call wrote into the caller-owned row buffer', JSON.stringify(r));
  noFaults(fake, 'E');
}

(async () => {
  try {
    sectionJob();
    sectionStore();
    await sectionReap();
    await sectionLantern();
    sectionTun();
  } catch (e) {
    fails++;
    console.log('FAIL suite crashed :: ' + ((e && e.stack) || e));
  }
  console.log('ffi2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
