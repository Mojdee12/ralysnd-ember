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
      const ENTRY = koffi.struct('PROCESSENTRY32W', {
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
        OpenProcess: k32.func('void* __stdcall OpenProcess(uint32 dwDesiredAccess, bool bInheritHandle, uint32 dwProcessId)'),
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
      const buf = L.koffi.alloc(L.ENTRY, entry);
      if (!L.Process32FirstW(snap, buf)) return out;
      for (;;) {
        const e = L.koffi.decode(buf, L.ENTRY);
        const h = L.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, e.th32ProcessID);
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
    if (!L) return;
    const h = L.OpenProcess(PROCESS_TERMINATE_W, false, pid);
    if (!h) return;
    try { L.TerminateProcess(h, 1); } finally { try { L.CloseHandle(h); } catch {} }
  }
  return { images, kill };
}

module.exports = { createReaper };
