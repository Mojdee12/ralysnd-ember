'use strict';
/* BUILD 2050 (R-08) — reapExePath: the successor of the Go
 * service's same-image reap (core/cmd/ember-service/
 * reap_windows.go). Before a launch, kill every process whose
 * image is EXACTLY the exe being launched and which this host
 * did not start (a crashed earlier host left it holding the
 * engine's ports or identity). The host's own children and the
 * host itself are never touched. MLM's discipline is per-role
 * surgical kills; Ember keeps the blanket same-image reap
 * because 2049's ladder engines depend on it (DEV, R-08).
 *
 * Windows: Toolhelp32 snapshot + QueryFullProcessImageName via
 * koffi/kernel32 (the reap_windows.go shape). Linux (dev/test):
 * /proc scan with readlink'd image paths. Any enumeration
 * failure yields an empty snapshot — nothing is killed on a
 * guess (Go parity: processImages returns an empty map). */
const fs = require('fs');
const { canonical } = require('./core-paths');
const { namedStruct } = require('./koffi-types');

function createReaper(opts) {
  opts = opts || {};
  const platform = opts.platform || process.platform;
  const log = opts.log || (() => {});
  if (opts.processImages && opts.killPID) {   // test seam
    return makeReaper(opts.processImages, opts.killPID, opts.selfPid || process.pid);
  }
  if (platform === 'win32') {
    const w = win32Images(opts, log);
    return makeReaper(w.images, w.kill, process.pid);
  }
  if (platform === 'linux') {
    return makeReaper(linuxImages, linuxKill, process.pid);
  }
  return makeReaper(() => new Map(), () => {}, process.pid);
}

function makeReaper(processImages, killPID, selfPid) {
  return {
    /* reapExePath(exe, owned:Set<int>) — synchronous, best-effort. */
    reapExePath(exe, owned) {
      const want = canonical(String(exe || ''));
      if (!want) return;
      let images;
      try { images = processImages(); } catch { return; }
      for (const [pid, image] of images) {
        if (pid === selfPid || (owned && owned.has(pid))) continue;
        if (canonical(String(image)) === want) {
          try { killPID(pid); } catch {}
        }
      }
    },
  };
}

/* ---------------- Linux: /proc ---------------- */
function linuxImages() {
  const out = new Map();
  let dirs = [];
  try { dirs = fs.readdirSync('/proc'); } catch { return out; }
  for (const d of dirs) {
    if (!/^\d+$/.test(d)) continue;
    try { out.set(Number(d), fs.readlinkSync('/proc/' + d + '/exe').replace(/ \(deleted\)$/, '')); }
    catch { /* exited mid-scan, or not ours to see */ }
  }
  return out;
}
function linuxKill(pid) { try { process.kill(pid, 'SIGKILL'); } catch {} }

/* ---------------- Windows: Toolhelp32 via koffi ---------------- */
const TH32CS_SNAPPROCESS = 0x00000002;
const PROCESS_TERMINATE_W = 0x00000001;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x00001000;

function win32Images(opts, log) {
  let lib = null, loadError = null;
  function load() {
    if (lib || loadError) return lib;
    try {
      const koffi = opts.koffi || require('koffi');
      const k32 = koffi.load('kernel32.dll');
      /* FIX ROUND 3b: register through namedStruct — the
       * named-type registry is process-global, and main.js
       * builds a reaper AND a process seam (which builds a
       * second win32Images internally), so a per-instance
       * koffi.struct('PROCESSENTRY32W') threw "Duplicate type
       * name" on the second instance's load. */
      const ENTRY = namedStruct(koffi, 'PROCESSENTRY32W', {
        dwSize: 'uint32', cntUsage: 'uint32', th32ProcessID: 'uint32',
        th32DefaultHeapID: 'uintptr', th32ModuleID: 'uint32',
        cntThreads: 'uint32', th32ParentProcessID: 'uint32',
        pcPriClassBase: 'int32', dwFlags: 'uint32',
        szExeFile: koffi.array('char16', 260),
      });
      lib = { koffi, ENTRY,
        CreateToolhelp32Snapshot: k32.func('void* __stdcall CreateToolhelp32Snapshot(uint32 dwFlags, uint32 th32ProcessID)'),
        Process32FirstW: k32.func('bool __stdcall Process32FirstW(void *hSnapshot, _Inout_ PROCESSENTRY32W *lppe)'),
        Process32NextW: k32.func('bool __stdcall Process32NextW(void *hSnapshot, _Inout_ PROCESSENTRY32W *lppe)'),
        /* bInheritHandle is a Windows BOOL (4-byte int), not
         * koffi's 1-byte C99 bool — int32 (FIX ROUND 3). */
        OpenProcess: k32.func('void* __stdcall OpenProcess(uint32 dwDesiredAccess, int32 bInheritHandle, uint32 dwProcessId)'),
        QueryFullProcessImageNameW: k32.func('bool __stdcall QueryFullProcessImageNameW(void *hProcess, uint32 dwFlags, _Out_ char16 *lpExeName, _Inout_ uint32 *lpdwSize)'),
        TerminateProcess: k32.func('bool __stdcall TerminateProcess(void *hProcess, uint32 uExitCode)'),
        CloseHandle: k32.func('bool __stdcall CloseHandle(void *hObject)'),
      };
    } catch (e) { loadError = e; }
    return lib;
  }
  function images() {
    const out = new Map();
    const L = load();
    if (!L) { log('ember-service: reap snapshot FAILED: ' + String((loadError && loadError.message) || loadError)); return out; }
    const snap = L.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (!snap) return out;
    try {
      const entry = { dwSize: L.koffi.sizeof(L.ENTRY) };
      /* FIX ROUND 3: koffi.alloc(type, length) takes a NUMERIC
       * element count and returns a raw pointer — passing the
       * entry OBJECT as the length threw "Unexpected Object
       * value for length, expected number" on first Windows
       * execution. Allocate one element, then encode into it
       * (the documented koffi 3.3.8 idiom). */
      const buf = L.koffi.alloc(L.ENTRY, 1);
      L.koffi.encode(buf, L.ENTRY, entry);
      if (!L.Process32FirstW(snap, buf)) return out;
      for (;;) {
        const e = L.koffi.decode(buf, L.ENTRY);
        const h = L.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0 /* BOOL FALSE */, e.th32ProcessID);
        if (h) {
          try {
            const nameBuf = Buffer.alloc(260 * 2);
            const size = [130];
            if (L.QueryFullProcessImageNameW(h, 0, nameBuf, size)) {
              // size[0] is in characters; decode the UTF-16LE slice.
              out.set(e.th32ProcessID, nameBuf.subarray(0, size[0] * 2).toString('utf16le'));
            }
          } finally { try { L.CloseHandle(h); } catch {} }
        }
        if (!L.Process32NextW(snap, buf)) break;
      }
    } finally { try { L.CloseHandle(snap); } catch {} }
    return out;
  }
  function kill(pid) {
    const L = load();
    if (!L) return false;
    const h = L.OpenProcess(PROCESS_TERMINATE_W, 0 /* BOOL FALSE */, pid);
    if (!h) return false;
    try { return !!L.TerminateProcess(h, 1); } finally { try { L.CloseHandle(h); } catch {} }
  }
  return { images, kill };
}

/* ---------------- BUILD 2050 WS-F: the converge step-3 seam (R-40) ----------------
 * createProcessSeam(opts) — the REAL process seam converge-on-start
 * step 3 was missing (WS-E named the gap: reap exported only
 * reapExePath, so step 3 was skip-and-log). It provides exactly
 * the three operations converge's _stepOrphans consumes:
 *   listProcesses()       → [{pid, image}] — every process the OS
 *                           will show us, image = full path where
 *                           the OS gives one (Toolhelp32 +
 *                           QueryFullProcessImageNameW on win32,
 *                           /proc/<pid>/exe on Linux);
 *   enableDebugPrivilege()→ bool — SeDebugPrivilege enabled on
 *                           THIS process's token BEFORE any kill
 *                           attempt (win32: OpenProcessToken +
 *                           LookupPrivilegeValueW('SeDebugPrivilege')
 *                           + AdjustTokenPrivileges, honouring
 *                           ERROR_NOT_ALL_ASSIGNED; Linux: there is
 *                           no token privilege to enable — true
 *                           only when already root, else false,
 *                           honestly);
 *   killProcess(pid)      → bool — TerminateProcess on win32,
 *                           SIGKILL on Linux; false when the OS
 *                           refuses (an unkillable orphan is
 *                           converge's occupied evidence).
 * Test seams: opts.listProcesses / opts.enableDebugPrivilege /
 * opts.killProcess / opts.processImages+opts.killPID override the
 * platform legs, exactly as createReaper's seam does. */
function createProcessSeam(opts) {
  opts = opts || {};
  const platform = opts.platform || process.platform;
  const log = opts.log || (() => {});
  const reaper = createReaper(opts);
  if (opts.listProcesses && opts.enableDebugPrivilege && opts.killProcess) {
    return { reapExePath: reaper.reapExePath,
      listProcesses: opts.listProcesses,
      enableDebugPrivilege: opts.enableDebugPrivilege,
      killProcess: opts.killProcess };
  }
  if (platform === 'win32') {
    const w = win32Images(opts, log);
    return { reapExePath: reaper.reapExePath,
      listProcesses: async () => [...w.images().entries()].map(([pid, image]) => ({ pid, image })),
      enableDebugPrivilege: async () => win32EnableDebugPrivilege(opts),
      killProcess: async (pid) => { try { return !!w.kill(pid); } catch { return false; } } };
  }
  if (platform === 'linux') {
    return { reapExePath: reaper.reapExePath,
      listProcesses: async () => [...linuxImages().entries()].map(([pid, image]) => ({ pid, image })),
      enableDebugPrivilege: async () => (typeof process.getuid === 'function' ? process.getuid() === 0 : false),
      killProcess: async (pid) => { try { process.kill(pid, 'SIGKILL'); return true; } catch { return false; } } };
  }
  return { reapExePath: reaper.reapExePath,
    listProcesses: async () => [],
    enableDebugPrivilege: async () => false,
    killProcess: async () => false };
}

/* win32EnableDebugPrivilege — enable SeDebugPrivilege on the
 * current process token (advapi32 via koffi). Returns true only
 * when AdjustTokenPrivileges succeeded AND GetLastError is not
 * ERROR_NOT_ALL_ASSIGNED (1300) — the privilege must actually be
 * held, not merely requested. Fails soft to false when FFI is
 * unavailable (converge then still attempts the kill and records
 * the outcome honestly). */
function win32EnableDebugPrivilege(opts) {
  try {
    const koffi = (opts && opts.koffi) || require('koffi');
    const adv = koffi.load('advapi32.dll');
    const k32 = koffi.load('kernel32.dll');
    /* FIX ROUND 3: TokenHandle is _Out_ — without the qualifier
     * koffi never copies the handle back, tokOut[0] stayed null
     * and AdjustTokenPrivileges ran on a NULL token (the
     * privilege could never be enabled on Windows).
     * DisableAllPrivileges is a Windows BOOL — int32, not
     * koffi's 1-byte bool. */
    const OpenProcessToken = adv.func('bool __stdcall OpenProcessToken(void *ProcessHandle, uint32 DesiredAccess, _Out_ void **TokenHandle)');
    const LookupPrivilegeValue = adv.func('bool __stdcall LookupPrivilegeValueW(const char16 *lpSystemName, const char16 *lpName, void *lpLuid)');
    const AdjustTokenPrivileges = adv.func('bool __stdcall AdjustTokenPrivileges(void *TokenHandle, int32 DisableAllPrivileges, void *NewState, uint32 BufferLength, void *PreviousState, uint32 *ReturnLength)');
    const GetCurrentProcess = k32.func('void* __stdcall GetCurrentProcess()');
    const CloseHandle = k32.func('bool __stdcall CloseHandle(void *hObject)');
    const GetLastError = k32.func('uint32 __stdcall GetLastError()');
    const tokOut = [null];
    // TOKEN_ADJUST_PRIVILEGES (0x20) | TOKEN_QUERY (0x08)
    if (!OpenProcessToken(GetCurrentProcess(), 0x0020 | 0x0008, tokOut)) return false;
    const token = tokOut[0];
    try {
      const luid = Buffer.alloc(8);
      if (!LookupPrivilegeValue(null, 'SeDebugPrivilege', luid)) return false;
      const privs = Buffer.alloc(16);
      privs.writeUInt32LE(1, 0);
      luid.copy(privs, 4);
      privs.writeUInt32LE(0x00000002 /* SE_PRIVILEGE_ENABLED */, 12);
      if (!AdjustTokenPrivileges(token, 0 /* BOOL FALSE */, privs, 0, null, null)) return false;
      if (GetLastError() === 1300 /* ERROR_NOT_ALL_ASSIGNED */) return false;
      return true;
    } finally { try { CloseHandle(token); } catch {} }
  } catch { return false; }
}

module.exports = { createReaper, createProcessSeam, win32EnableDebugPrivilege };
