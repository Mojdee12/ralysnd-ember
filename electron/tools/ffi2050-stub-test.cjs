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

/* ============ F. FIX ROUND 3b — the process-global type registry ============
 * CI run 5 (46527807958): foundation2050 §D's new win32 probe
 * hard-failed with "Job Object UNAVAILABLE: load kernel32 via
 * koffi: Duplicate type name 'JOBOBJECT_BASIC_LIMIT_INFORMATION'".
 * koffi's named-type registry is process-global (ffi.cc
 * InsertOrGet, verified live against the installed 3.3.8): a
 * NAMED struct may be registered ONCE per process. job-object's
 * load() registered its three JOBOBJECT_* structs per backend
 * INSTANCE, and reap's win32Images did the same for
 * PROCESSENTRY32W — main.js alone creates a reaper AND a
 * process seam (which itself builds a second win32Images), so
 * the second load in the one host process threw. This section
 * constructs TWO instances of every koffi backend/protector
 * against ONE fake (one registry) and drives both. */
async function sectionDuplicates() {
  console.log('F. round 3b: two instances per backend in ONE process (one koffi registry)');
  // F0: the fake models the real registry semantics.
  {
    const fake = createFakeKoffi();
    fake.struct('REGISTRY_PROBE_T', { x: 'int32' });
    let dupMsg = '';
    try { fake.struct('REGISTRY_PROBE_T', { x: 'int32' }); } catch (e) { dupMsg = e.message; }
    ok(dupMsg === "Duplicate type name 'REGISTRY_PROBE_T'",
      'F0: the fake throws the real koffi message on a second NAMED registration', dupMsg);
    ok(fake.sizeof(fake.type('REGISTRY_PROBE_T')) === 4,
      'F0: fake koffi.type(name) returns the already-registered type (the reuse idiom)');
  }
  // F1: job-object ×2 — foundation §D's win32 probe path, twice.
  {
    const fake = createFakeKoffi();
    const b1 = createJobBackend({ platform: 'win32', koffi: fake, log });
    const b2 = createJobBackend({ platform: 'win32', koffi: fake, log });
    const sleeper = () => ({ pid: fake.__fake.state.pipePid, kill: () => {} });
    const p1 = b1.probe(sleeper);
    ok(p1 === true && b1.available === true, 'F1: first job backend probe PROVEN', b1.detail);
    const p2 = b2.probe(sleeper);
    ok(p2 === true && b2.available === true,
      'F1: SECOND job backend probe PROVEN in the same process (no Duplicate type name)', b2.detail);
    ok(b1.assign({ pid: 777 }) === null && b2.assign({ pid: 888 }) === null,
      'F1: both job backends assign real children through the shared registry types');
    ok(fake.__fake.state.setInfoJob.length === 2 &&
       fake.__fake.state.setInfoJob.every((r) => r.cb === 144),
      'F1: both instances configured their job with the true 144-byte EXT struct');
    noFaults(fake, 'F1');
  }
  // F2: protected-store ×2 (no named types — clearance, driven).
  {
    const fake = createFakeKoffi();
    const p1 = createProtector({ platform: 'win32', koffi: fake });
    const p2 = createProtector({ platform: 'win32', koffi: fake });
    const f = 'C:\\ProgramData\\Ralysnd Ember\\dup.json';
    ok(p1.secureFile(f) === null && p2.secureFile(f) === null,
      'F2: two protectors in one process both complete the DACL chain');
    noFaults(fake, 'F2');
    noLeaks(fake, 'F2');
  }
  // F3: reap ×2 — two process seams (each internally builds TWO
  // win32Images instances, exactly main.js's shape).
  {
    const fake = createFakeKoffi();
    const s1 = createProcessSeam({ platform: 'win32', koffi: fake, log: () => {} });
    const s2 = createProcessSeam({ platform: 'win32', koffi: fake, log: () => {} });
    const l1 = await s1.listProcesses();
    const l2 = await s2.listProcesses();
    ok(l1.length === 2 && l2.length === 2,
      'F3: two process seams in one process both enumerate the snapshot (PROCESSENTRY32W registered once)',
      JSON.stringify(l1) + ' / ' + JSON.stringify(l2));
    ok((await s1.enableDebugPrivilege()) === true && (await s2.enableDebugPrivilege()) === true,
      'F3: both seams enable the debug privilege');
    s2.reapExePath('C:\\ember\\xray.exe', new Set());
    ok(fake.__fake.state.terminated.includes(111) && !fake.__fake.state.terminated.includes(222),
      'F3: the second seam\'s reaper kills exactly the same-image process');
    noFaults(fake, 'F3');
  }
  // F4: lantern-manager ×2 (no named types — clearance, driven).
  {
    const fake = createFakeKoffi();
    const m1 = new LanternManager({ platform: 'win32', koffi: fake, log });
    const m2 = new LanternManager({ platform: 'win32', koffi: fake, log });
    const w1 = m1.currentPrincipal();
    const w2 = m2.currentPrincipal();
    ok(w1.sid === PRINCIPAL_SID && w2.sid === PRINCIPAL_SID,
      'F4: two Lantern managers in one process both run the principal probe');
    ok((await m1.authenticate(4242, 'C:\\ember\\lanternd.exe')) === null &&
       (await m2.authenticate(4242, 'C:\\ember\\lanternd.exe')) === null,
      'F4: both managers authenticate the pipe server');
    noFaults(fake, 'F4');
    noLeaks(fake, 'F4');
  }
  // F5: tun-manager ×2 (no named types — clearance, driven).
  {
    const fake = createFakeKoffi();
    const a1 = win32AdapterBytes({ koffi: fake });
    const a2 = win32AdapterBytes({ koffi: fake });
    const r1 = a1(7); const r2 = a2(7);
    ok(r1.ok === true && r2.ok === true && r1.down === 123456 && r2.down === 123456,
      'F5: two tun adapters in one process both read the row counters');
    noFaults(fake, 'F5');
  }
}

/* ============ G. TIER-(B) FIX 4 — adversarial realism on the
 * authenticate path (CI run 10, 46555971850: the packaged host
 * hard-aborted 0x80000003 inside leg (iii)'s first real Lantern
 * exercise — the first real-Windows execution of this path).
 * The round-3 drive proved the _Out_/_Inout_ copy-backs land;
 * this section attacks the SIZES behind them, with the fake's
 * new real semantics (QueryFullProcessImageNameW _Inout_ in
 * CHARACTERS with ERROR_INSUFFICIENT_BUFFER; GetTokenInformation
 * variable-length with the SID inside the caller's buffer):
 *   G1  the fake CONVICTS the byte/character-confusion shape
 *       (offering the byte count as the character count lets
 *       the real API write past the buffer natively);
 *   G2  the product's offer is exactly the character capacity
 *       of its buffer, and an over-long image fails CLEANLY
 *       (insufficient-buffer → the not-the-daemon verdict),
 *       never a native write past the buffer;
 *   G3  the principal probe reads the token SID out of the
 *       real variable-length shape (required = header + SID,
 *       Sid pointer interior to the caller's buffer);
 *   G4  breadcrumb flush discipline: the authenticate steps
 *       land IN THE HOST LOG FILE synchronously (HostLog's
 *       fs.writeSync path) — read back immediately after the
 *       call, in order, so a native abort mid-path leaves the
 *       last begun step named in the file. ============ */
async function sectionAdversarial() {
  console.log('G. tier-(b) fix 4: adversarial sizes on the authenticate path + breadcrumb flush');
  // G1: the fake convicts the byte/character confusion directly.
  {
    const fake = createFakeKoffi();
    const k32 = fake.load('kernel32.dll');
    const CreateFile = k32.func('void* __stdcall CreateFileW(const char16 *lpFileName, uint32 dwDesiredAccess, uint32 dwShareMode, void *lpSecurityAttributes, uint32 dwCreationDisposition, uint32 dwFlagsAndAttributes, void *hTemplateFile)');
    const GetPipePid = k32.func('bool __stdcall GetNamedPipeServerProcessId(void *Pipe, _Out_ uint32 *ServerProcessId)');
    const OpenProcess = k32.func('void* __stdcall OpenProcess(uint32 dwDesiredAccess, int32 bInheritHandle, uint32 dwProcessId)');
    const QueryImage = k32.func('bool __stdcall QueryFullProcessImageNameW(void *hProcess, uint32 dwFlags, _Out_ char16 *lpExeName, _Inout_ uint32 *lpdwSize)');
    fake.__fake.state.pipeImage = 'C:\\' + 'x'.repeat(1497); // 1500 characters
    const h = CreateFile('\\\\.\\pipe\\Lantern\\lantern', 0xC0000000, 0, null, 3, 0, null);
    const pidOut = [0];
    GetPipePid(h, pidOut);
    const proc = OpenProcess(0x1000, 0, pidOut[0]);
    const buf = Buffer.alloc(1024 * 2);            // 1024 characters of room
    const confused = [2048];                       // the BYTE count offered as CHARACTERS
    const rc = QueryImage(proc, 0, buf, confused);
    ok(rc === false && fake.__fake.faults.some((f) => /byte\/character confusion/.test(f)),
      'G1: the fake records a FAULT for the byte/character-confused _Inout_ offer (2048 chars offered for a 1024-char buffer, 1500-char image)',
      fake.__fake.faults.join(' | '));
    const honest = [1024];                         // the product's shape
    const rc2 = QueryImage(proc, 0, buf, honest);
    ok(rc2 === false && fake.__fake.state.lastError === 122 && honest[0] === 1500 &&
       fake.__fake.faults.filter((f) => /byte\/character/.test(f)).length === 1,
      'G1: the honest offer against the same over-long image fails cleanly — ERROR_INSUFFICIENT_BUFFER, required size written back, no fault');
  }
  // G2: the product's own drive — offer size + over-long image.
  {
    const fake = createFakeKoffi();
    const mgr = new LanternManager({ platform: 'win32', koffi: fake, log });
    const good = await mgr.authenticate(4242, 'C:\\ember\\lanternd.exe');
    const drive = fake.__fake.state.queryImage[0];
    ok(good === null && !!drive && drive.offered === 1024 && drive.bufBytes === 2048,
      'G2: the product offers exactly 1024 characters for its 2048-byte (1024-char) image buffer — no byte/character confusion',
      JSON.stringify(drive));
    fake.__fake.state.pipeImage = 'C:\\' + 'y'.repeat(1497);
    let verdict = null;
    try { await mgr.authenticate(4242, 'C:\\ember\\lanternd.exe'); } catch (e) { verdict = e; }
    ok(!!verdict && /not the daemon this service started/.test(verdict.message),
      'G2: an over-long server image fails CLEANLY through the product (insufficient-buffer → not-the-daemon verdict, a JS error — not a native abort)',
      verdict && verdict.message);
    noFaults(fake, 'G2');
  }
  // G3: token information, real variable-length shape.
  {
    const fake = createFakeKoffi();
    const mgr = new LanternManager({ platform: 'win32', koffi: fake, log });
    const who = mgr.currentPrincipal();
    const ti = fake.__fake.state.tokenInfo;
    ok(who.sid === PRINCIPAL_SID && !!ti && ti.required === 16 + ti.sidBytes && ti.sidBytes > 0,
      'G3: the principal probe reads the token user SID from the variable-length TokenUser shape (required = 16-byte header + ' +
      (ti ? ti.sidBytes : '?') + '-byte SID living inside the caller buffer, Sid pointer interior)',
      JSON.stringify(ti));
    noFaults(fake, 'G3');
  }
  // G4: breadcrumbs reach the host log FILE synchronously.
  {
    const { HostLog } = require(path.join(hostDir, 'host-log'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffi2050-g4-'));
    const filePath = path.join(dir, 'service.log');
    const hostLog = new HostLog({ filePath, stderr: { write: () => {} } });
    const fake = createFakeKoffi();
    const mgr = new LanternManager({ platform: 'win32', koffi: fake, log: hostLog });
    const auth = await mgr.authenticate(4242, 'C:\\ember\\lanternd.exe');
    // NO await/flush between the call and the read: HostLog's
    // file leg is fs.writeSync per record, so every begun
    // step must already be in the file — the property a
    // native abort relies on (the pre-step line survives it).
    const text = fs.readFileSync(filePath, 'utf8');
    const steps = ['create-file begin', 'create-file ok', 'server-pid begin', 'server-pid ok',
      'open-process begin', 'open-process ok', 'query-image begin', 'query-image ok', 'authenticated'];
    const idx = steps.map((s) => text.indexOf('lantern-auth: ' + s));
    ok(auth === null && idx.every((i) => i >= 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]),
      'G4: every authenticate breadcrumb is in the host log FILE, in step order, with no flush step (synchronous writeSync discipline)',
      JSON.stringify(idx));
    hostLog.close();
    fs.rmSync(dir, { recursive: true, force: true });
    noFaults(fake, 'G4');
  }
}

/* ============ H. TIER-(B) FIX 5 — FFI shape audit of the
 * pipe-connect call specifically. The pipe is connected by
 * TWO mechanisms, audited separately:
 *   (1) authenticate: koffi CreateFileW → HANDLE. Consumers:
 *       GetNamedPipeServerProcessId(h), CloseHandle(h) — and
 *       OpenProcess's handle → QueryFullProcessImageNameW /
 *       CloseHandle. Every consumer is a koffi function of
 *       the SAME loaded kernel32; the handle never crosses
 *       into Node's net/fs APIs.
 *   (2) readiness + transport dials: net.connect(PIPE_PATH)
 *       → a Node Socket. Consumers: destroy() (readiness) and
 *       http2.connect's createConnection (transport). Pure
 *       Node/libuv; no koffi value is involved.
 * The assert-class hazard would be a koffi BigInt handle fed
 * into a Node API (or vice versa). H1 drives shape (1)
 * through the fake and pins the handle's provenance chain;
 * H2 proves the hazard shape is EXPRESSIBLE and loudly
 * rejected by Node (so it could never silently pass), and
 * pins the product source against it; H3/H4 drive shape (2)
 * including the real net.connect dial's fix-5 breadcrumbs. */
async function sectionPipeShape() {
  console.log('H. tier-(b) fix 5: pipe-connect FFI shape audit (koffi handle vs Node socket)');
  const lmSrc = fs.readFileSync(path.join(hostDir, 'lantern-manager.js'), 'utf8');
  // H1: the koffi handle's provenance chain, driven.
  {
    const fake = createFakeKoffi();
    const mgr = new LanternManager({ platform: 'win32', koffi: fake, log });
    const auth = await mgr.authenticate(4242, 'C:\\ember\\lanternd.exe');
    const st = fake.__fake.state;
    ok(auth === null && st.pipeHandles.length === 1 && typeof st.pipeHandles[0] === 'bigint',
      'H1: CreateFileW returns exactly one koffi handle, represented as a BigInt pointer', JSON.stringify(st.pipeHandles.map(String)));
    ok(st.pipePidHandle === st.pipeHandles[0],
      'H1: GetNamedPipeServerProcessId consumed THE SAME handle value CreateFileW returned (no re-encoding, no truncation)');
    ok(st.closedHandles.filter((h) => h === st.pipeHandles[0]).length === 1,
      'H1: the pipe handle is closed exactly once, by CloseHandle, with the identical value');
    noFaults(fake, 'H1');
    noLeaks(fake, 'H1');
  }
  // H2: the hazard shape is expressible — and Node rejects it
  // loudly; the product source never performs it.
  {
    const net = require('net');
    let threw = null;
    try { net.connect(0x200000n); } catch (e) { threw = e; }
    ok(!!threw, 'H2: feeding a koffi-style BigInt handle into net.connect is rejected by Node with a JS TypeError (an assert-class shape could never silently pass — it would surface as a JS error, not a native abort)', threw && threw.message);
    ok(!/net\.connect\(\s*h\b/.test(lmSrc) && !/fs\.\w+\(\s*h\b/.test(lmSrc) &&
       lmSrc.includes('L.GetPipePid(h, pidOut)') && lmSrc.includes('L.CloseHandle(h)'),
      'H2: product source pins — the CreateFile handle\'s only consumers are the koffi GetNamedPipeServerProcessId and CloseHandle; it never enters net/fs');
    ok(lmSrc.includes("net.connect(PIPE_PATH)") && lmSrc.includes('createConnection: () => sock'),
      'H2: the Node-socket shape is kept in its own world — net.connect(PIPE_PATH) dials by PATH and its socket feeds only http2\'s createConnection');
  }
  // H3: the default transport over an injected Node socket.
  {
    const { defaultTransportFactory } = require(path.join(hostDir, 'lantern-manager'));
    const { PassThrough } = require('stream');
    const lines = [];
    const factory = defaultTransportFactory({ log: { log: (l) => lines.push(l) },
      dialPipe: async () => new PassThrough() });
    let err = null;
    try { await factory.send({ method: 'GET', path: '/vpn/status', body: null, timeoutMs: 200 }); }
    catch (e) { err = e; }
    const text = lines.join('\n');
    ok(!!err && text.includes('lantern-transport: dial begin') && text.includes('dial ok; h2c session begin') &&
       text.includes('first request begin GET /vpn/status'),
      'H3: the transport drives a Node Duplex socket through http2 createConnection and its first-use breadcrumbs land (a silent peer fails the send honestly at its budget)',
      text + ' :: ' + (err && err.message));
  }
  // H4: the REAL default dial (net.connect) + its fix-5
  // pipe-connect breadcrumbs, against a pipe that does not
  // exist on this host — the dial must fail as a JS error
  // with the FAILED breadcrumb, never a native abort.
  {
    const { defaultTransportFactory } = require(path.join(hostDir, 'lantern-manager'));
    const lines = [];
    const factory = defaultTransportFactory({ log: { log: (l) => lines.push(l) } });
    let err = null;
    try { await factory.send({ method: 'GET', path: '/vpn/status', body: null, timeoutMs: 2000 }); }
    catch (e) { err = e; }
    const text = lines.join('\n');
    ok(!!err && text.includes('pipe-connect begin (transport dial, net.connect)') &&
       text.includes('pipe-connect FAILED (transport dial)'),
      'H4: the real net.connect pipe dial is breadcrumb\'d begin → FAILED and surfaces a JS error (libuv dial, no koffi handle involved)',
      text + ' :: ' + (err && err.message));
  }
}

(async () => {
  try {
    sectionJob();
    sectionStore();
    await sectionReap();
    await sectionLantern();
    sectionTun();
    await sectionDuplicates();
    await sectionAdversarial();
    await sectionPipeShape();
  } catch (e) {
    fails++;
    console.log('FAIL suite crashed :: ' + ((e && e.stack) || e));
  }
  console.log('ffi2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
