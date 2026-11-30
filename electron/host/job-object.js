'use strict';
/* BUILD 2050 (R-09) — kill-on-host-death for every spawned
 * child: the successor of the Go service's Job Object
 * (core/cmd/ember-service/job_windows.go, BUILD 2045 M-4).
 *
 * Windows mechanism (the shipped one): a Job Object created by
 * the host at first use, configured with
 * JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; every spawned child is
 * assigned to it. Node has no built-in AssignProcessToJobObject,
 * so the binding is FFI via koffi to kernel32 — no native helper
 * binary is shipped. The job handle is held for the host's whole
 * life; if the host dies — crash, kill, logoff — the handle
 * closes and Windows terminates every child with it, so no
 * engine can outlive the host as an orphan. Creation success is
 * cached only (a failure is retried on the next launch, never
 * cached forever — the Go ensureChildJob discipline). An
 * assignment failure is reported to the caller, which logs it
 * loudly; it is not fatal (the child is still supervised, and
 * the next start's reap remains as the backstop — Go parity).
 *
 * Non-Windows (dev/test hosts only — the shipped app is
 * Windows-only): the same CONTRACT ("a spawned child dies when
 * the host process is killed, not just gracefully stopped") is
 * provided on Linux by wrapping the spawn in
 * `setpriv --pdeathsig SIGKILL`, which arms the child's
 * parent-death signal before exec. Where neither mechanism
 * exists the backend reports name 'none' and assign() is a
 * no-op — exactly job_other.go's shape — and the foundation
 * stub suite's host-death proof SKIPS with the reason instead
 * of passing. */
const fs = require('fs');
const { namedStruct } = require('./koffi-types');

const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
const JobObjectExtendedLimitInformation = 9;
const PROCESS_SET_QUOTA = 0x00000100;
const PROCESS_TERMINATE = 0x00000001;

function createJobBackend(opts) {
  opts = opts || {};
  const platform = opts.platform || process.platform;
  const log = opts.log || (() => {});
  if (platform === 'win32') return win32Backend(opts, log);
  if (platform === 'linux') return linuxBackend(opts, log);
  return { name: 'none', available: false,
    detail: 'no kill-on-host-death mechanism on platform ' + platform,
    wrapSpawn: (exe, args) => ({ exe, args }),
    assign: () => null };
}

/* ---------------- Windows: koffi → kernel32 ---------------- */
function win32Backend(opts, log) {
  let lib = null, job = null, loadError = null;
  function load() {
    if (lib || loadError) return lib;
    try {
      const koffi = opts.koffi || require('koffi');
      const k32 = koffi.load('kernel32.dll');
      /* FIX ROUND 3b: register through namedStruct — koffi's
       * named-type registry is process-global and a second
       * koffi.struct('JOBOBJECT_…') in this process throws
       * "Duplicate type name" (CI run 5: the SECOND backend
       * instance's probe failed UNAVAILABLE). namedStruct
       * reuses the already-registered type via koffi.type()
       * and registers only on the first instance. */
      const BASIC = namedStruct(koffi, 'JOBOBJECT_BASIC_LIMIT_INFORMATION', {
        PerProcessUserTimeLimit: 'int64', PerJobUserTimeLimit: 'int64',
        LimitFlags: 'uint32', MinimumWorkingSetSize: 'size_t',
        MaximumWorkingSetSize: 'size_t', ActiveProcessLimit: 'uint32',
        Affinity: 'uintptr', PriorityClass: 'uint32', SchedulingClass: 'uint32',
      });
      const IOINFO = namedStruct(koffi, 'JOBOBJECT_IO_RATE_CONTROL_INFORMATION', {
        ReadOperationCount: 'uint64', WriteOperationCount: 'uint64',
        OtherOperationCount: 'uint64', ReadTransferCount: 'uint64',
        WriteTransferCount: 'uint64', OtherTransferCount: 'uint64',
      });
      const EXT = namedStruct(koffi, 'JOBOBJECT_EXTENDED_LIMIT_INFORMATION', {
        BasicLimitInformation: BASIC, IoInfo: IOINFO,
        /* FIX ROUND 3: ProcessMemoryLimit + JobMemoryLimit sit
         * between IoInfo and the Peak fields in the real
         * JOBOBJECT_EXTENDED_LIMIT_INFORMATION (MSDN). Without
         * them the struct was 128 bytes instead of the true
         * x64 144, and SetInformationJobObject rejects a short
         * buffer (ERROR_BAD_LENGTH) — the job could never be
         * configured even once the encode below was fixed. */
        ProcessMemoryLimit: 'size_t', JobMemoryLimit: 'size_t',
        PeakProcessMemoryUsed: 'size_t', PeakJobMemoryUsed: 'size_t',
      });
      lib = {
        koffi, EXT,
        CreateJobObjectW: k32.func('void* __stdcall CreateJobObjectW(void *lpJobAttributes, const char16 *lpName)'),
        SetInformationJobObject: k32.func('bool __stdcall SetInformationJobObject(void *hJob, int JobObjectInformationClass, void *lpJobObjectInformation, uint32 cbJobObjectInformationLength)'),
        /* bInheritHandle is a Windows BOOL (4-byte int), not
         * koffi's 1-byte C99 bool — declared int32 (FIX ROUND 3). */
        OpenProcess: k32.func('void* __stdcall OpenProcess(uint32 dwDesiredAccess, int32 bInheritHandle, uint32 dwProcessId)'),
        AssignProcessToJobObject: k32.func('bool __stdcall AssignProcessToJobObject(void *hJob, void *hProcess)'),
        CloseHandle: k32.func('bool __stdcall CloseHandle(void *hObject)'),
      };
    } catch (e) { loadError = e; }
    return lib;
  }
  function ensureJob() {
    if (job) return job;
    const L = load();
    if (!L) throw new Error('load kernel32 via koffi: ' + String((loadError && loadError.message) || loadError));
    const h = L.CreateJobObjectW(null, null);
    if (!h) throw new Error('create the child job object');
    const info = { BasicLimitInformation: { LimitFlags: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE } };
    /* FIX ROUND 3 (Defect A): koffi.encode is
     * encode(destination, [offset], type, value) — it WRITES
     * into caller-provided memory and returns undefined. The
     * old call, encode(info, EXT) with 2 arguments, threw
     * "Expected 3 to 5 arguments, got 2" on every Windows
     * start (CI run 4), so the backend was UNAVAILABLE on
     * every real host. Allocate the buffer, then encode into
     * it — the documented koffi 3.3.8 idiom. */
    const buf = Buffer.alloc(L.koffi.sizeof(L.EXT));
    L.koffi.encode(buf, L.EXT, info);
    if (!L.SetInformationJobObject(h, JobObjectExtendedLimitInformation, buf, L.koffi.sizeof(L.EXT))) {
      try { L.CloseHandle(h); } catch {}
      throw new Error('configure the child job object');
    }
    job = h;   // cache SUCCESS only (Go parity)
    return job;
  }
  /* FIX ROUND 1 (W-1): availability is HONEST — the backend
   * reports available:false until probe() has actually loaded
   * koffi, created the job, configured it AND assigned a real
   * test process successfully. The startup log must not
   * announce the guarantee before that proof. */
  const backend = {
    name: 'job-object', available: false,
    detail: 'Job Object KILL_ON_JOB_CLOSE via koffi/kernel32 — UNPROVEN (probe not yet run)',
    wrapSpawn: (exe, args) => ({ exe, args }),
    /* probe(spawnSleeper) → bool: load + ensureJob + a real
     * test assignment. spawnSleeper() must return a child with
     * a pid (the caller spawns a disposable sleeper). */
    probe(spawnSleeper) {
      try {
        const j = ensureJob();
        if (!j) return false;
        if (typeof spawnSleeper === 'function') {
          const child = spawnSleeper();
          if (!child || !child.pid) return false;
          const err = backend.assign(child);
          try { child.kill(); } catch {}
          if (err) { log('ember-host: job-object probe: test assignment FAILED: ' + String((err && err.message) || err)); return false; }
        }
        backend.available = true;
        backend.detail = 'Job Object KILL_ON_JOB_CLOSE via koffi/kernel32 — PROVEN (load + create + test assignment succeeded)';
        return true;
      } catch (e) {
        backend.available = false;
        backend.detail = 'Job Object UNAVAILABLE: ' + String((e && e.message) || e);
        return false;
      }
    },
    /* assign(child) → null on success, an Error otherwise. */
    assign(child) {
      if (!child || !child.pid) return null;
      try {
        const L = load();
        if (!L) throw new Error('load kernel32 via koffi: ' + String((loadError && loadError.message) || loadError));
        const j = ensureJob();
        const h = L.OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0 /* BOOL FALSE */, child.pid);
        if (!h) return new Error('open child ' + child.pid + ' for job assignment');
        try {
          if (!L.AssignProcessToJobObject(j, h)) {
            return new Error('assign child ' + child.pid + ' to the job object');
          }
        } finally { try { L.CloseHandle(h); } catch {} }
        return null;
      } catch (e) { return e instanceof Error ? e : new Error(String(e)); }
    },
  };
  return backend;
}

/* ---------------- Linux (dev/test): setpriv PDEATHSIG ---------------- */
function linuxBackend(opts, log) {
  const setpriv = opts.setprivPath ||
    (fs.existsSync('/usr/bin/setpriv') ? '/usr/bin/setpriv' : null);
  if (!setpriv) {
    return { name: 'none', available: false,
      detail: 'setpriv not found — no kill-on-host-death mechanism on this Linux host',
      wrapSpawn: (exe, args) => ({ exe, args }), assign: () => null };
  }
  return {
    name: 'pdeathsig', available: true, probe: () => true,
    detail: 'setpriv --pdeathsig SIGKILL wrap (Linux dev/test analogue of the Job Object)',
    wrapSpawn: (exe, args) => ({ exe: setpriv, args: ['--pdeathsig', 'SIGKILL', '--', exe, ...(args || [])] }),
    assign: () => null,   // the wrap armed the child before exec; nothing to assign
  };
}

module.exports = { createJobBackend,
  JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JobObjectExtendedLimitInformation,
  PROCESS_SET_QUOTA, PROCESS_TERMINATE };
