'use strict';
/* BUILD 2050 (R-24/R-25/R-26/R-27) — lantern-manager: the
 * radiance daemon's host driver, ported from the Go
 * service's lantern.go + lantern_dir_windows.go +
 * lantern_windows.go with the 2049 behaviours FROZEN:
 *
 *   R-24  data-dir prepare/repair runs BEFORE spawn and
 *         INSTEAD of the generic ensureSpawnDirs for the
 *         data path. The principal is derived from the
 *         HOST'S OWN token (the elevated user now, not
 *         SYSTEM). Contents fence (F-6): prepare/repair
 *         touches owner/DACL ONLY — it never enumerates,
 *         moves, rewrites or deletes anything inside the
 *         dir. A trusted dir (the running user, SYSTEM, or
 *         Administrators owns it — radiance's trusts()) is
 *         left alone, so a 2049 SYSTEM-owned dir converges
 *         with no repair.
 *   R-25  spawn via proc-manager: `run --data-path <dir>
 *         --log-path <dir>\logs`, env merged with
 *         _LANTERND_CHILD=1, stdin held (stdin close is the
 *         polite stop).
 *   R-26  the authenticated h2c pipe proxy: the pipe server
 *         is authenticated by PID + image before the first
 *         call of a daemon run; the allowlist is EXACTLY
 *         six endpoints; three timeout layers survive —
 *         the proxy's per-call context (20 s; 300 s for
 *         /vpn/connect), the manager cap (90 s; 300 s for
 *         /vpn/connect, so it still exceeds the renderer's
 *         240 s status-poll budget), and the renderer's own
 *         proof budgets (unmoved, renderer-side).
 *   R-27  stop rule: the daemon stops at host quit via the
 *         settle (settleForQuit — disconnect first, then
 *         stop), and SURVIVES disconnects. settleForQuit is
 *         exposed here; wiring it to quit is the integration
 *         pass's job.
 *
 * B-LAN containment: server selection is NOT touched — no
 * addPrivateServer / setSmartRouting exists here, and the
 * allowlist carries exactly 2049's six endpoints.
 *
 * Windows-only mechanics (token principal, dir owner/DACL,
 * pipe-server PID/image, the identification-level pipe dial)
 * ride koffi FFI, as in job-object.js; off Windows they fail
 * plainly (lantern_other.go's shape) and the stub suite
 * drives the logic through injected seams. */
const fs = require('fs');
const net = require('net');
const path = require('path');
const { canonical } = require('./core-paths');

const PIPE_PATH = '\\\\.\\pipe\\Lantern\\lantern';
const PROC_NAME = 'lanternd';
const SYSTEM_SID = 'S-1-5-18';
const ADMINISTRATORS_SID = 'S-1-5-32-544';

const ALLOWLIST = new Set([
  'GET /vpn/status',
  'POST /vpn/connect',
  'POST /vpn/disconnect',
  'GET /server/selected',
  'POST /server/selected',
  'GET /servers',
]);

const PIPE_WAIT_MS = 15000;        // waitForPipe budget (2047 H1)
const PIPE_BUSY_BUDGET_MS = 4000;  // auth retry on ERROR_PIPE_BUSY
const CALL_TIMEOUT_MS = 20000;     // proxy context, ordinary calls
const CONNECT_TIMEOUT_MS = 300000; // proxy context, /vpn/connect
const MANAGER_CAP_MS = 90000;      // manager-side cap, ordinary calls
const MANAGER_CONNECT_CAP_MS = 300000;

/* lanternPrincipalsFor — dirsecurity's currentPrincipals()
 * selection, verbatim: SYSTEM class for SYSTEM itself,
 * Administrators ownership with a SYSTEM grant for an
 * elevated administrator, the user itself otherwise. */
function lanternPrincipalsFor(user, elevatedAdmin) {
  if (user === SYSTEM_SID) return { owner: SYSTEM_SID, grantee: SYSTEM_SID, user };
  if (elevatedAdmin) return { owner: ADMINISTRATORS_SID, grantee: SYSTEM_SID, user };
  return { owner: user, grantee: user, user };
}
/* trusts — the running user itself, SYSTEM, Administrators. */
function principalsTrust(p, sid) {
  return sid === p.user || sid === SYSTEM_SID || sid === ADMINISTRATORS_SID;
}
/* directorySecurity — radiance's SDDL shape: the owner, a
 * protected DACL granting full access to the grantee and to
 * Administrators only. */
function directorySecurity(p) {
  return 'O:' + p.owner + 'D:P(A;OICI;FA;;;' + p.grantee + ')(A;OICI;FA;;;BA)';
}

function programDataRoot(env) {
  if (env && env.ProgramData) return env.ProgramData;
  return 'C:\\ProgramData';
}
/* validateLanternDataPath — the leaf pin (2048 A-2): the
 * canonical path must be EXACTLY <ProgramData>\Lantern. */
function validateLanternDataPath(p, env) {
  const root = canonical(programDataRoot(env));
  const clean = canonical(String(p || ''));
  if (clean !== root + '/lantern') {
    throw new Error('the Lantern data path ' + JSON.stringify(String(p || '')) + ' is not ' +
      programDataRoot(env) + '\\Lantern — refused');
  }
  return path.join(programDataRoot(env), 'Lantern');
}
/* dataPathFromArgs — both "--data-path X" and
 * "--data-path=X" forms. */
function dataPathFromArgs(args) {
  const a = args || [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--data-path') return i + 1 < a.length ? String(a[i + 1]) : '';
    if (String(a[i]).startsWith('--data-path=')) return String(a[i]).slice('--data-path='.length);
  }
  return '';
}
/* isLanternDataPath — for the host's ensureSpawnDirs skip
 * (R-07 exception): true when dir IS the Lantern data dir
 * OR a path INSIDE it (its logs subdir above all). FIX
 * ROUND (tier-b fix 2): the exact-match-only form let the
 * generic duty create <Lantern>\logs during lantern.start
 * — a Lantern path created by the generic duty, against
 * the R-07 exception's wording ("every Lantern path") and
 * main.js's own wiring comment. The daemon creates its
 * logs dir itself (radiance setupDirectories MkdirAll);
 * the generic duty must create NO Lantern path. */
function isLanternDataPath(dir, env) {
  try { validateLanternDataPath(dir, env); return true; } catch {}
  try {
    const root = canonical(programDataRoot(env)) + '/lantern';
    const clean = canonical(String(dir || ''));
    return clean.startsWith(root + '/');
  } catch { return false; }
}

const errPipeBusy = new Error('all pipe instances are busy');
errPipeBusy.code = 'ERR_LANTERN_PIPE_BUSY';
/* retryOnPipeBusy — retry open on ERROR_PIPE_BUSY only,
 * inside the budget (150 ms cadence). */
async function retryOnPipeBusy(open, budgetMs, sleep) {
  const until = Date.now() + budgetMs;
  for (;;) {
    try { return await open(); }
    catch (e) {
      if (!e || (e !== errPipeBusy && e.code !== 'ERR_LANTERN_PIPE_BUSY')) throw e;
      if (Date.now() >= until) throw e;
      await sleep(150);
    }
  }
}

/* ---------------- default dir adapter ----------------
 * The adapter is the ONLY surface prepare/repair touches:
 * inspect (owner + kind), create-with-SDDL, repair
 * (owner+DACL). It has NO list/read/write-contents
 * operation — the contents fence is structural. */
function createDirAdapter(deps) {
  if (deps.dirAdapter) return deps.dirAdapter;
  if ((deps.platform || process.platform) !== 'win32') {
    // Off Windows there is no owner for dirsecurity to
    // refuse (lantern_dir_other.go's no-op shape); the
    // principal is the injected current user.
    return {
      enablePrivileges() { return null; },
      inspect(dir, principal) {
        let st;
        try { st = fs.lstatSync(dir); } catch { return { exists: false }; }
        return { exists: true, isDir: st.isDirectory(), isReparse: st.isSymbolicLink(), owner: principal.user };
      },
      create(dir) {
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        try { fs.mkdirSync(dir); return true; }
        catch (e) { if (e && e.code === 'EEXIST') return false; throw e; }
      },
      repair() { return null; },
      owner() { return null; },
    };
  }
  return createWin32DirAdapter(deps);
}

/* Windows dir adapter via koffi (advapi32): owner read with
 * GetNamedSecurityInfoW + ConvertSidToStringSidW; create =
 * CreateDirectory with the SDDL descriptor, falling back to
 * mkdir + SetNamedSecurityInfoW; repair = SetSecurityInfo
 * shape via SetNamedSecurityInfoW with owner + DACL +
 * PROTECTED. Privileges (SeTakeOwnership / SeRestore /
 * SeBackup) are enabled on the host token first, with the
 * ERROR_NOT_ALL_ASSIGNED verdict honoured. */
function createWin32DirAdapter(deps) {
  let lib = null, loadError = null;
  function load() {
    if (lib || loadError) return lib;
    try {
      const koffi = deps.koffi || require('koffi');
      const adv = koffi.load('advapi32.dll');
      const k32 = koffi.load('kernel32.dll');
      lib = {
        koffi, k32,
        /* FIX ROUND 3 (same class as protected-store Defect B):
         * every out-parameter is _Out_/_Inout_ — without the
         * qualifier koffi 3.3.8 never copies the value back, so
         * this adapter could never read an owner, convert a
         * descriptor or open a token on Windows. The LPBOOL
         * parameters are int32 (Windows BOOL is 4 bytes; koffi
         * bool is 1 byte — a native write through the 1-byte
         * cell overflows the heap). DisableAllPrivileges is a
         * by-value BOOL — int32 for the same reason. */
        GetNamed: adv.func('uint32 __stdcall GetNamedSecurityInfoW(char16 *pObjectName, int ObjectType, uint32 SecurityInfo, _Out_ void **ppsidOwner, _Out_ void **ppsidGroup, _Out_ void **ppDacl, _Out_ void **ppSacl, _Out_ void **ppSecurityDescriptor)'),
        SetNamed: adv.func('uint32 __stdcall SetNamedSecurityInfoW(char16 *pObjectName, int ObjectType, uint32 SecurityInfo, void *psidOwner, void *psidGroup, void *pDacl, void *pSacl)'),
        /* ConvertSid's out is void **, not char16 **: with a
         * char16 ** declaration koffi copies the value back as
         * a JS STRING and the raw pointer is lost — the
         * caller's LocalFree then receives a string, throws
         * (silently caught) and the native string leaks on
         * every call. void ** returns the pointer itself;
         * decode it as a bounded char16 array and LocalFree
         * the pointer (FIX ROUND 3). */
        ConvertSid: adv.func('bool __stdcall ConvertSidToStringSidW(void *Sid, _Out_ void **StringSid)'),
        ConvertSD: adv.func('bool __stdcall ConvertStringSecurityDescriptorToSecurityDescriptorW(const char16 *StringSecurityDescriptor, uint32 StringSDRevision, _Out_ void **SecurityDescriptor, _Out_ uint32 *SecurityDescriptorSize)'),
        GetOwner: adv.func('bool __stdcall GetSecurityDescriptorOwner(void *pSecurityDescriptor, _Out_ void **pOwner, _Out_ int32 *lpbOwnerDefaulted)'),
        GetDacl: adv.func('bool __stdcall GetSecurityDescriptorDacl(void *pSecurityDescriptor, _Out_ int32 *lpbDaclPresent, _Out_ void **pDacl, _Out_ int32 *lpbDaclDefaulted)'),
        OpenProcessToken: adv.func('bool __stdcall OpenProcessToken(void *ProcessHandle, uint32 DesiredAccess, _Out_ void **TokenHandle)'),
        LookupPrivilegeValue: adv.func('bool __stdcall LookupPrivilegeValueW(const char16 *lpSystemName, const char16 *lpName, void *lpLuid)'),
        AdjustTokenPrivileges: adv.func('bool __stdcall AdjustTokenPrivileges(void *TokenHandle, int32 DisableAllPrivileges, void *NewState, uint32 BufferLength, void *PreviousState, uint32 *ReturnLength)'),
        GetCurrentProcess: k32.func('void* __stdcall GetCurrentProcess()'),
        CreateDirectory: k32.func('bool __stdcall CreateDirectoryW(const char16 *lpPathName, void *lpSecurityAttributes)'),
        GetFileAttributes: k32.func('uint32 __stdcall GetFileAttributesW(const char16 *lpFileName)'),
        LocalFree: k32.func('void* __stdcall LocalFree(void *hMem)'),
        CloseHandle: k32.func('bool __stdcall CloseHandle(void *hObject)'),
        GetLastError: k32.func('uint32 __stdcall GetLastError()'),
      };
    } catch (e) { loadError = e; }
    return lib;
  }
  function needLib() {
    const L = load();
    if (!L) throw new Error('lantern dir adapter: advapi32 unavailable: ' + String((loadError && loadError.message) || loadError));
    return L;
  }
  function ownerOf(L, dir) {
    const sdOut = [null];
    const rc = L.GetNamed(dir, 1, 0x00000001 /* OWNER_SECURITY_INFORMATION */, null, null, null, null, sdOut);
    if (rc !== 0 || !sdOut[0]) throw new Error('read the owner of the Lantern data directory ' + dir + ': GetNamedSecurityInfo failed (' + rc + ')');
    try {
      const ownerOut = [null]; const def = [0];
      if (!L.GetOwner(sdOut[0], ownerOut, def) || !ownerOut[0]) throw new Error('object has no owner');
      const strOut = [null];
      if (!L.ConvertSid(ownerOut[0], strOut) || !strOut[0]) throw new Error('owner SID is unreadable');
      try { return L.koffi.decode(strOut[0], L.koffi.array('char16', 256)); } finally { try { L.LocalFree(strOut[0]); } catch {} }
    } finally { try { L.LocalFree(sdOut[0]); } catch {} }
  }
  function sdParts(L, sddl) {
    const out = [null];
    if (!L.ConvertSD(sddl, 1, out, null)) throw new Error('ConvertStringSecurityDescriptor failed');
    const sd = out[0];
    if (!sd) throw new Error('ConvertStringSecurityDescriptor returned no descriptor');
    const ownerOut = [null]; const od = [0];
    const daclOut = [null]; const dd = [0]; const present = [0];
    /* BUILD 2057 (L-5): the descriptor is ours from here on —
     * if GetOwner/GetDacl fail, free it in a finally-shaped
     * catch before the error propagates, mirroring ownerOf
     * above (whose finally has always freed its descriptor).
     * Without this the converted descriptor leaked natively
     * on every failed sdParts. On success ownership passes
     * to the caller, whose own finally frees it. */
    try {
      if (!L.GetOwner(sd, ownerOut, od) || !ownerOut[0]) throw new Error('the converted descriptor carries no owner');
      if (!L.GetDacl(sd, present, daclOut, dd) || !present[0] || !daclOut[0]) throw new Error('the converted descriptor carries no DACL');
    } catch (e) {
      try { L.LocalFree(sd); } catch {}
      throw e;
    }
    return { sd, owner: ownerOut[0], dacl: daclOut[0] };
  }
  return {
    enablePrivileges() {
      const L = needLib();
      const tokOut = [null];
      if (!L.OpenProcessToken(L.GetCurrentProcess(), 0x0020 | 0x0008, tokOut)) {
        throw new Error('open the service process token');
      }
      const token = tokOut[0];
      try {
        for (const name of ['SeTakeOwnershipPrivilege', 'SeRestorePrivilege', 'SeBackupPrivilege']) {
          const luid = Buffer.alloc(8);
          if (!L.LookupPrivilegeValue(null, name, luid)) throw new Error('look up ' + name);
          // TOKEN_PRIVILEGES{ count=1, {luid, SE_PRIVILEGE_ENABLED} }
          const privs = Buffer.alloc(16);
          privs.writeUInt32LE(1, 0);
          luid.copy(privs, 4);
          privs.writeUInt32LE(0x00000002, 12);
          if (!L.AdjustTokenPrivileges(token, 0 /* BOOL FALSE */, privs, 0, null, null)) throw new Error('enable ' + name);
          if (L.GetLastError() === 1300 /* ERROR_NOT_ALL_ASSIGNED */) {
            throw new Error('enable ' + name + ': the privilege is not held by the service token');
          }
        }
      } finally { try { L.CloseHandle(token); } catch {} }
      return null;
    },
    inspect(dir) {
      const L = needLib();
      const attrs = L.GetFileAttributes(dir);
      if (attrs === 0xFFFFFFFF) {
        /* BUILD 2057 (L-6): INVALID_FILE_ATTRIBUTES alone does
         * not mean "missing" — GetLastError decides. Only the
         * NOT_FOUND class (2 ERROR_FILE_NOT_FOUND, 3
         * ERROR_PATH_NOT_FOUND — and 0, the no-code shape the
         * koffi stub drives for a missing dir) means absent.
         * Every other failure (5 ERROR_ACCESS_DENIED above
         * all) surfaces: conflating access-denied with absence
         * sent prepareDataDir down the create path against a
         * dir it could not see. (GetFileAttributesW takes no
         * caller buffer and can never itself produce 122
         * ERROR_INSUFFICIENT_BUFFER; the real API — and, since
         * BUILD 2057, the koffi fake — always writes the
         * last-error for THIS call, so no stale-code class is
         * needed here.) */
        const err = L.GetLastError();
        if (err === 0 || err === 2 || err === 3) return { exists: false };
        throw new Error('inspect the Lantern data directory ' + dir + ': GetFileAttributes failed (' + err + ')');
      }
      return {
        exists: true,
        isDir: (attrs & 0x10) !== 0,
        isReparse: (attrs & 0x400) !== 0,
        owner: ownerOf(L, dir),
      };
    },
    create(dir, sddl) {
      const L = needLib();
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      const { sd } = sdParts(L, sddl);
      try {
        // SECURITY_ATTRIBUTES marshalled by hand into a real
        // Buffer: nLength, the descriptor pointer,
        // bInheritHandle=FALSE (x64 layout, 24 bytes).
        // FIX ROUND 3: koffi.alloc returns a BigInt pointer,
        // NOT a Buffer — Buffer.from(alloc(...)) threw on
        // first Windows execution. A caller-owned Buffer is
        // the sound transient-pointer idiom here.
        const view = Buffer.alloc(24);
        view.writeUInt32LE(24, 0);
        // lpSecurityDescriptor at offset 8 (x64).
        view.writeBigUInt64LE(BigInt(L.koffi.address(sd)), 8);
        view.writeUInt32LE(0, 16); // bInheritHandle = FALSE
        const saBuf = view;
        if (L.CreateDirectory(dir, saBuf)) return true;
        const err = L.GetLastError();
        if (err === 183 /* ERROR_ALREADY_EXISTS */) return false;
        throw new Error('create the Lantern data directory ' + dir + ' with the daemon\'s security shape: CreateDirectory failed (' + err + ')');
      } finally { try { L.LocalFree(sd); } catch {} }
    },
    repair(dir, sddl) {
      const L = needLib();
      const { sd, owner, dacl } = sdParts(L, sddl);
      try {
        const rc = L.SetNamed(dir, 1,
          0x00000001 | 0x00000004 | 0x80000000, owner, null, dacl, null);
        if (rc !== 0) throw new Error('SetNamedSecurityInfo failed (' + rc + ')');
      } finally { try { L.LocalFree(sd); } catch {} }
      return null;
    },
    owner(dir) { return ownerOf(needLib(), dir); },
  };
}

/* ------------- default pipe authentication -------------
 * Port of authenticateRadiancePipe: open the pipe, ask
 * Windows for the server PID (GetNamedPipeServerProcessId),
 * require it to be the spawned lanternd, and require that
 * process's image (QueryFullProcessImageNameW) to be the exe
 * we launched. Busy answers retry inside the caller's
 * retryOnPipeBusy budget. */
/* TIER-(B) FIX 4 breadcrumb channel (CI run 10, 46555971850:
 * the packaged host hard-aborted 0x80000003 STATUS_BREAKPOINT
 * inside leg (iii)'s first real exercise of this path, and the
 * host log simply STOPPED — no JS error, no shutdown lines —
 * so the death step was unknowable). A breadcrumb is written
 * BEFORE and AFTER each discrete native step, step name +
 * outcome + Win32 error code only (no SIDs, no image paths).
 * Flush discipline is the point: the host log's file leg is
 * fs.writeSync per record (host-log.js RotatingLogWriter), so
 * a pre-step line is durable in service.log before the step
 * runs — a native abort mid-step leaves the last begun step
 * named in the file. These stay in the product at the log's
 * normal lifecycle verbosity: authenticate runs once per
 * daemon run, and the transport breadcrumbs fire on the
 * transport's FIRST send only (creation/first use). */
function makeBreadcrumb(log) {
  return (line) => { try { if (log && typeof log.log === 'function') log.log(line); } catch {} };
}

function createWin32Authenticator(deps) {
  const bc = makeBreadcrumb(deps.log);
  let lib = null, loadError = null;
  function load() {
    if (lib || loadError) return lib;
    try {
      const koffi = deps.koffi || require('koffi');
      const k32 = koffi.load('kernel32.dll');
      lib = {
        CreateFile: k32.func('void* __stdcall CreateFileW(const char16 *lpFileName, uint32 dwDesiredAccess, uint32 dwShareMode, void *lpSecurityAttributes, uint32 dwCreationDisposition, uint32 dwFlagsAndAttributes, void *hTemplateFile)'),
        /* FIX ROUND 3 (same class): ServerProcessId is _Out_
         * (without it the pid never came back and every pipe
         * authentication failed with "pid 0"); lpdwSize is
         * _Inout_ (the image length never came back);
         * bInheritHandle is a BOOL — int32. */
        GetPipePid: k32.func('bool __stdcall GetNamedPipeServerProcessId(void *Pipe, _Out_ uint32 *ServerProcessId)'),
        OpenProcess: k32.func('void* __stdcall OpenProcess(uint32 dwDesiredAccess, int32 bInheritHandle, uint32 dwProcessId)'),
        QueryImage: k32.func('bool __stdcall QueryFullProcessImageNameW(void *hProcess, uint32 dwFlags, _Out_ char16 *lpExeName, _Inout_ uint32 *lpdwSize)'),
        CloseHandle: k32.func('bool __stdcall CloseHandle(void *hObject)'),
        GetLastError: k32.func('uint32 __stdcall GetLastError()'),
      };
    } catch (e) { loadError = e; }
    return lib;
  }
  const INVALID = (p) => p === null || p === undefined || String(p) === '-1' ||
    (typeof p === 'bigint' && (p === -1n || p === 0xffffffffffffffffn));
  return async function authenticate(pid, exePath) {
    return retryOnPipeBusy(async () => {
      /* TIER-(B) FIX 5: the load itself is breadcrumb'd FIRST.
       * Fix 4's first line sat AFTER load() — run 11's host
       * died with zero auth lines in the file, so a native
       * death inside koffi.load / func registration (or in
       * the readiness dial upstream of authenticate) was
       * indistinguishable from a wiring failure. This line
       * is the authenticate path's true entry. */
      bc('ember-service: lantern-auth: load begin');
      const L = load();
      if (!L) {
        bc('ember-service: lantern-auth: load FAILED ' + String((loadError && loadError.message) || loadError));
        throw new Error('lantern pipe authentication: kernel32 unavailable: ' + String((loadError && loadError.message) || loadError));
      }
      bc('ember-service: lantern-auth: create-file begin');
      const h = L.CreateFile(PIPE_PATH, 0x80000000 | 0x40000000, 0, null, 3 /* OPEN_EXISTING */, 0, null);
      if (INVALID(h)) {
        const err = L.GetLastError();
        bc('ember-service: lantern-auth: create-file FAILED win32=' + err);
        if (err === 231 /* ERROR_PIPE_BUSY */) throw errPipeBusy;
        throw new Error('open the Lantern pipe: CreateFile failed (' + err + ')');
      }
      bc('ember-service: lantern-auth: create-file ok');
      try {
        bc('ember-service: lantern-auth: server-pid begin');
        const pidOut = [0];
        if (!L.GetPipePid(h, pidOut)) {
          bc('ember-service: lantern-auth: server-pid FAILED win32=' + L.GetLastError());
          throw new Error('identify the Lantern pipe server: GetNamedPipeServerProcessId failed');
        }
        const serverPID = pidOut[0];
        if (serverPID !== pid) {
          bc('ember-service: lantern-auth: server-pid MISMATCH server=' + serverPID + ' spawned=' + pid);
          throw new Error('the Lantern pipe is answered by an unexpected process (pid ' + serverPID + ')');
        }
        bc('ember-service: lantern-auth: server-pid ok');
        bc('ember-service: lantern-auth: open-process begin');
        const proc = L.OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, 0 /* BOOL FALSE */, serverPID);
        if (INVALID(proc)) {
          bc('ember-service: lantern-auth: open-process FAILED win32=' + L.GetLastError());
          throw new Error('the Lantern pipe server is not the daemon this service started');
        }
        bc('ember-service: lantern-auth: open-process ok');
        try {
          bc('ember-service: lantern-auth: query-image begin');
          /* BUILD 2057 (L-7): grow-and-retry on
           * ERROR_INSUFFICIENT_BUFFER. The old fixed 1024-char
           * buffer rejected the GENUINE daemon whenever the
           * install path ran longer than 1024 UTF-16 chars;
           * QueryFullProcessImageNameW writes the required
           * size back through the _Inout_ cell, so grow to it
           * (bounded by a sane cap) and ask again. Any other
           * failure — or a required size past the cap — keeps
           * the not-the-daemon verdict. */
          const MAX_IMAGE_CHARS = 32768;
          let capChars = 1024;
          let image = null;
          for (;;) {
            const buf = Buffer.alloc(capChars * 2);
            const sizeOut = [capChars];
            if (L.QueryImage(proc, 0, buf, sizeOut)) {
              image = buf.toString('utf16le', 0, sizeOut[0] * 2);
              break;
            }
            const qerr = L.GetLastError();
            const required = sizeOut[0];
            if (qerr !== 122 /* ERROR_INSUFFICIENT_BUFFER */ ||
                !required || required <= capChars || required > MAX_IMAGE_CHARS) {
              bc('ember-service: lantern-auth: query-image FAILED win32=' + qerr);
              throw new Error('the Lantern pipe server is not the daemon this service started');
            }
            capChars = Math.min(MAX_IMAGE_CHARS, Math.max(required + 1, capChars * 2));
          }
          const match = canonical(image) === canonical(exePath);
          bc('ember-service: lantern-auth: query-image ok match=' + match);
          if (!match) {
            throw new Error('the Lantern pipe server is not the daemon this service started');
          }
        } finally { try { L.CloseHandle(proc); } catch {} }
        bc('ember-service: lantern-auth: authenticated');
        return null;
      } finally { try { L.CloseHandle(h); } catch {} }
    }, PIPE_BUSY_BUDGET_MS, (ms) => new Promise((r) => setTimeout(r, ms)));
  };
}

/* ------------- default h2c pipe transport -------------
 * Node's http2 client over a named-pipe socket: the
 * createConnection seam dials the pipe (libuv opens Windows
 * named pipes at identification-compatible access for the
 * interactive user — the same client shape radiance's own
 * ipc client uses), and the session speaks h2c to the
 * "pipe" authority, mirroring the Go transport. */
function defaultTransportFactory(deps) {
  const bc = makeBreadcrumb(deps.log);
  /* TIER-(B) FIX 5: the transport's pipe-connect (net.connect
   * to \\.\pipe\Lantern\lantern — libuv, no koffi handle is
   * involved) is breadcrumb'd at FIRST use: connect, error
   * and close of the first dialed socket. Later dials are
   * silent (one socket per send; the renderer polls). */
  let dialLogged = false;
  const dialPipe = deps.dialPipe || ((timeoutMs) => new Promise((resolve, reject) => {
    const first = !dialLogged;
    dialLogged = true;
    if (first) bc('ember-service: lantern-transport: pipe-connect begin (transport dial, net.connect)');
    const sock = net.connect(PIPE_PATH);
    /* BUILD 2058 (M-3): the dial shares the request's timeout
     * budget — net.connect to a wedged daemon's pipe has no
     * deadline of its own and would hang every Lantern call. */
    let dialTimer = null;
    if (timeoutMs > 0) {
      dialTimer = setTimeout(() => {
        try { sock.destroy(); } catch {}
        reject(new Error('the Lantern daemon did not answer: the pipe connect exceeded its ' +
          Math.round(timeoutMs / 1000) + ' s budget'));
      }, timeoutMs);
    }
    const clearDial = () => { if (dialTimer) { clearTimeout(dialTimer); dialTimer = null; } };
    sock.once('connect', () => {
      clearDial();
      if (first) bc('ember-service: lantern-transport: pipe-connect ok (transport dial)');
      resolve(sock);
    });
    sock.once('error', (e) => {
      clearDial();
      if (first) bc('ember-service: lantern-transport: pipe-connect FAILED (transport dial) ' + String((e && e.message) || e));
      reject(e);
    });
    if (first) sock.once('close', () => bc('ember-service: lantern-transport: pipe-connect socket closed (first transport dial)'));
  }));
  /* TIER-(B) FIX 4: breadcrumbs cover transport CREATION and
   * FIRST USE only — the run-10 death window. Later sends are
   * silent: the renderer polls /vpn/status every 1.5 s and a
   * per-call breadcrumb set would flood the rotating log. */
  let firstSend = true;
  return {
    async send(req) {
      const bcFirst = firstSend;
      firstSend = false;
      const http2 = require('http2');
      if (bcFirst) bc('ember-service: lantern-transport: dial begin');
      let sock;
      try { sock = await dialPipe(req.timeoutMs); }
      catch (e) {
        if (bcFirst) bc('ember-service: lantern-transport: dial FAILED ' + String((e && e.message) || e));
        throw e;
      }
      if (bcFirst) bc('ember-service: lantern-transport: dial ok; h2c session begin');
      const session = http2.connect('http://pipe', { createConnection: () => sock });
      if (bcFirst) bc('ember-service: lantern-transport: session created; first request begin ' + req.method + ' ' + req.path);
      try {
        return await new Promise((resolve, reject) => {
          const headers = { ':method': req.method, ':path': req.path };
          if (req.body != null) headers['content-type'] = 'application/json';
          const stream = session.request(headers);
          let status = 0;
          const chunks = [];
          const timer = setTimeout(() => {
            try { stream.close(); } catch {}
            reject(new Error('the Lantern daemon did not answer: the call exceeded its ' +
              Math.round(req.timeoutMs / 1000) + ' s budget'));
          }, req.timeoutMs);
          stream.on('response', (h) => { status = h[':status'] || 0; });
          /* BUILD 2058 (L-2): cap the buffered response body
           * at 1 MiB (the app's existing 1<<20 pattern, cf.
           * ur-manager's exchange) — an unbounded Buffer.concat
           * from a wedged/malicious daemon is a memory risk. */
          let bodyBytes = 0;
          let overCap = false;
          stream.on('data', (c) => {
            if (overCap) return;   // already rejected: stop buffering entirely
            bodyBytes += c.length;
            if (bodyBytes > (1 << 20)) {
              overCap = true;
              chunks.length = 0;
              clearTimeout(timer);
              try { stream.close(); } catch {}
              reject(new Error('the Lantern daemon response exceeded the 1 MiB limit'));
              return;
            }
            chunks.push(c);
          });
          stream.on('end', () => { clearTimeout(timer); resolve({ status, body: Buffer.concat(chunks) }); });
          stream.on('error', (e) => { clearTimeout(timer); reject(e); });
          if (req.body != null) stream.end(req.body);
          else stream.end();
        }).then(
          (r) => { if (bcFirst) bc('ember-service: lantern-transport: first response status=' + r.status); return r; },
          (e) => { if (bcFirst) bc('ember-service: lantern-transport: first request FAILED ' + String((e && e.message) || e)); throw e; },
        );
      } finally { try { session.close(); } catch {} }
    },
  };
}

/* Default current-principal probe (Windows): token user SID
 * + elevated-administrator membership via koffi. */
function createWin32PrincipalProbe(deps) {
  let lib = null, loadError = null;
  function load() {
    if (lib || loadError) return lib;
    try {
      const koffi = deps.koffi || require('koffi');
      const adv = koffi.load('advapi32.dll');
      const k32 = koffi.load('kernel32.dll');
      lib = {
        /* FIX ROUND 3 (same class): TokenHandle, ReturnLength
         * and StringSid are _Out_, cbSid is _Inout_, and
         * IsMember is an LPBOOL — _Out_ int32, not a 1-byte
         * koffi bool cell. Without these the probe could never
         * read a SID or a membership answer on Windows. */
        OpenProcessToken: adv.func('bool __stdcall OpenProcessToken(void *ProcessHandle, uint32 DesiredAccess, _Out_ void **TokenHandle)'),
        GetTokenInformation: adv.func('bool __stdcall GetTokenInformation(void *TokenHandle, int TokenInformationClass, void *TokenInformation, uint32 TokenInformationLength, _Out_ uint32 *ReturnLength)'),
        /* void ** for StringSid — see the dir adapter's note:
         * the raw pointer must survive for LocalFree. */
        ConvertSid: adv.func('bool __stdcall ConvertSidToStringSidW(void *Sid, _Out_ void **StringSid)'),
        CreateWellKnownSid: adv.func('bool __stdcall CreateWellKnownSid(int WellKnownSidType, void *DomainSid, void *pSid, _Inout_ uint32 *cbSid)'),
        CheckTokenMembership: adv.func('bool __stdcall CheckTokenMembership(void *TokenHandle, void *SidToCheck, _Out_ int32 *IsMember)'),
        GetCurrentProcess: k32.func('void* __stdcall GetCurrentProcess()'),
        CloseHandle: k32.func('bool __stdcall CloseHandle(void *hObject)'),
        LocalFree: k32.func('void* __stdcall LocalFree(void *hMem)'),
      };
    } catch (e) { loadError = e; }
    return lib;
  }
  return function probe() {
    const L = load();
    if (!L) throw new Error('read the service process principal: advapi32 unavailable: ' + String((loadError && loadError.message) || loadError));
    const tokOut = [null];
    if (!L.OpenProcessToken(L.GetCurrentProcess(), 0x0008 /* TOKEN_QUERY */, tokOut)) {
      throw new Error('read the service process principal: OpenProcessToken failed');
    }
    const token = tokOut[0];
    try {
      const lenOut = [0];
      L.GetTokenInformation(token, 1 /* TokenUser */, null, 0, lenOut);
      const buf = Buffer.alloc(lenOut[0]);
      if (!L.GetTokenInformation(token, 1, buf, buf.length, lenOut)) {
        throw new Error('read the service process principal: GetTokenInformation failed');
      }
      // TOKEN_USER begins with the SID pointer; decode it
      // back out of the buffer through koffi.
      const strOut = [null];
      const ptr = (deps.koffi || require('koffi')).decode(buf, 0, 'void *');
      if (!L.ConvertSid(ptr, strOut) || !strOut[0]) throw new Error('read the service process principal: the token user SID is unreadable');
      let sid;
      try { const kf = deps.koffi || require('koffi'); sid = kf.decode(strOut[0], kf.array('char16', 256)); } finally { try { L.LocalFree(strOut[0]); } catch {} }
      const adminSid = Buffer.alloc(68);
      const cb = [68];
      /* BUILD 2057 (L-9): a FAILED probe is not a negative
       * result. The old shape folded CreateWellKnownSid /
       * CheckTokenMembership errors into elevated=false —
       * indistinguishable from "checked, not admin" — and
       * prepareDataDir then built its principal set (owner +
       * grantee) on that basis. Fail closed instead: log the
       * failure loudly and throw, so prepareDataDir never
       * proceeds on a probe that never ran. */
      const probeFail = (step) => {
        const msg = 'read the service process principal: ' + step + ' failed — the elevated-administrator check could not be performed';
        try { if (deps.log && typeof deps.log.log === 'function') deps.log.log('ember-service: lantern-principal: probe FAILED: ' + msg); } catch {}
        throw new Error(msg);
      };
      if (!L.CreateWellKnownSid(26 /* WinBuiltinAdministratorsSid */, null, adminSid, cb)) {
        probeFail('CreateWellKnownSid');
      }
      const member = [0];
      if (!L.CheckTokenMembership(null, adminSid, member)) {
        probeFail('CheckTokenMembership');
      }
      const elevated = member[0] !== 0;
      return { sid, elevatedAdmin: elevated };
    } finally { try { L.CloseHandle(token); } catch {} }
  };
}

class LanternManager {
  /* deps: { corePaths, log, procManager, env, platform,
   *         dirAdapter, currentPrincipal, authenticate,
   *         dialPipe, transportFactory, sleep,
   *         budgets {pipeWait, call, connect, cap, capConnect} } */
  constructor(deps) {
    deps = deps || {};
    this.corePaths = deps.corePaths || null;
    this.log = deps.log || { log: () => {} };
    this.proc = deps.procManager || null;
    this.env = deps.env || process.env;
    this.platform = deps.platform || process.platform;
    this.dirAdapter = createDirAdapter(deps);
    this.currentPrincipal = deps.currentPrincipal ||
      (this.platform === 'win32' ? createWin32PrincipalProbe(deps)
        : () => ({ sid: deps.devUserSid || 'S-1-5-21-2050-dev', elevatedAdmin: false }));
    this.authenticate = deps.authenticate ||
      (this.platform === 'win32' ? createWin32Authenticator(deps)
        : async () => { throw new Error('the Lantern pipe exists only on Windows'); });
    this.dialPipe = deps.dialPipe || null;   // readiness probe dial
    this.transportFactory = deps.transportFactory || null;
    this.sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const b = deps.budgets || {};
    this.pipeWaitMs = b.pipeWait != null ? b.pipeWait : PIPE_WAIT_MS;
    this.callTimeoutMs = b.call != null ? b.call : CALL_TIMEOUT_MS;
    this.connectTimeoutMs = b.connect != null ? b.connect : CONNECT_TIMEOUT_MS;
    this.capMs = b.cap != null ? b.cap : MANAGER_CAP_MS;
    this.capConnectMs = b.capConnect != null ? b.capConnect : MANAGER_CONNECT_CAP_MS;
    this.client = null;
    this.authedPID = 0;
    this.exePath = '';
    this._transport = null;
  }
  _log(line) { try { this.log.log(line); } catch {} }

  /* prepareDataDir — R-24: privileges first, principal from
   * the host's own token, then create-with-shape / trust /
   * seize-and-repair. Owner + DACL ONLY — the adapter has
   * no contents surface (F-6). */
  async prepareDataDir(dir) {
    const perr = await this.dirAdapter.enablePrivileges();
    if (perr) throw perr;
    const who = this.currentPrincipal();
    const p = lanternPrincipalsFor(who.sid, !!who.elevatedAdmin);
    const info = await this.dirAdapter.inspect(dir, p);
    if (!info.exists) {
      const created = await this.dirAdapter.create(dir, directorySecurity(p));
      if (created) {
        this._log('ember-service: lantern data dir CREATED path=' + dir + ' owner=' + p.owner);
        return { action: 'created', principals: p };
      }
      const again = await this.dirAdapter.inspect(dir, p);
      return this._checkAndRepair(dir, again, p);
    }
    return this._checkAndRepair(dir, info, p);
  }
  async _checkAndRepair(dir, info, p) {
    if (!info.isDir) throw new Error('the Lantern data path ' + dir + ' is not a directory; refusing to touch it');
    if (info.isReparse) throw new Error('the Lantern data path ' + dir + ' is a reparse point; refusing to secure it');
    if (principalsTrust(p, info.owner)) return { action: 'trusted', principals: p };
    const prevOwner = info.owner;
    try {
      const rerr = await this.dirAdapter.repair(dir, directorySecurity(p));
      if (rerr) throw rerr;
      const now = this.dirAdapter.owner ? await this.dirAdapter.owner(dir) : null;
      if (now !== null && now !== p.owner) {
        throw new Error('the repaired directory is still owned by ' + now + ', want the service principal ' + p.owner);
      }
    } catch (e) {
      throw new Error('repair the Lantern data directory ' + dir + ' (owned by ' + prevOwner + '): ' +
        String((e && e.message) || e));
    }
    this._log('ember-service: lantern data dir ownership REPAIRED path=' + dir + ' previous-owner=' + prevOwner);
    return { action: 'repaired', principals: p };
  }

  _resolveExe(exe) {
    if (!this.corePaths) return String(exe || '');
    const raw = String(exe || '');
    if (raw === 'lanternd') return this.corePaths.path('lanternd');
    const key = this.corePaths.keyForExePath ? this.corePaths.keyForExePath(raw) : null;
    if (key === 'lanternd') return this.corePaths.path('lanternd');
    return this.corePaths.path('lanternd');
  }

  /* start({ exe, args, env, workDir }) → procState. R-24
   * prepare/repair completes BEFORE the spawn (and instead
   * of the generic dir duty for the data path); a prepare
   * failure fails the start — the daemon is never spawned
   * against an unprepared dir. */
  async start(params) {
    params = params || {};
    const args = Array.isArray(params.args) ? params.args.map(String) : [];
    const dataPath = dataPathFromArgs(args);
    if (dataPath !== '') {
      validateLanternDataPath(dataPath, this.env);
      try { await this.prepareDataDir(dataPath); }
      catch (e) { throw new Error('prepare the Lantern data directory: ' + String((e && e.message) || e)); }
    }
    const env = Object.assign({ _LANTERND_CHILD: '1' }, params.env || {});
    if (!this.proc) throw new Error('lantern-manager: no proc-manager configured');
    const st = await this.proc.start({
      name: PROC_NAME, exe: 'lanternd', args, env,
      workDir: params.workDir, stdin: true,
    });
    this.authedPID = 0;
    this.client = null;
    this._transport = null;
    this.exePath = this._resolveExe(params.exe);
    return st;
  }

  /* state() → the daemon's procState (lantern.state). */
  state() {
    if (!this.proc) return { name: PROC_NAME, running: false, exitCode: -1, exited: false };
    return this.proc.state(PROC_NAME);
  }

  /* stop() → procState (lantern.stop's shape). */
  async stop() {
    this.authedPID = 0;
    this.client = null;
    this._transport = null;
    if (!this.proc) throw new Error('lanternd is not running');
    return this.proc.stop(PROC_NAME);
  }

  /* settleForQuit — the R-27 settle hook (NOT wired to
   * quit here): after a connected quit, issue disconnect
   * first, then stop the daemon; after a disconnected quit,
   * just stop it. Disconnects during normal use never call
   * this — the daemon survives them by design. */
  async settleForQuit() {
    const st = this.state();
    if (!st.running) return { stopped: false };
    try { await this.call({ method: 'POST', path: '/vpn/disconnect', body: {} }); } catch {}
    await this.stop();
    return { stopped: true };
  }

  /* _waitForPipe — poll the pipe's appearance (250 ms
   * cadence, per-dial 2 s bound) inside the 15 s budget; a
   * daemon that exits first fails the wait honestly. */
  async _waitForPipe() {
    const until = Date.now() + this.pipeWaitMs;
    let lastErr = null;
    const dial = this.dialPipe || (() => new Promise((resolve, reject) => {
      const sock = net.connect(PIPE_PATH);
      const timer = setTimeout(() => { try { sock.destroy(); } catch {} reject(new Error('pipe dial timed out')); }, 2000);
      sock.once('connect', () => { clearTimeout(timer); resolve(sock); });
      sock.once('error', (e) => { clearTimeout(timer); reject(e); });
    }));
    /* TIER-(B) FIX 5: the readiness dial is the FIRST pipe
     * connect of a call — upstream of every fix-4 breadcrumb
     * (authenticate runs only after the pipe appears). Run 11
     * died inside this un-breadcrumb'd span. First attempt
     * only: the poll cadence would flood the log. */
    let firstDial = true;
    for (;;) {
      const isFirst = firstDial;
      firstDial = false;
      if (isFirst) this._log('ember-service: lantern-transport: pipe-connect begin (readiness dial)');
      try {
        const conn = await dial();
        if (isFirst) this._log('ember-service: lantern-transport: pipe-connect ok (readiness dial)');
        if (conn && typeof conn.destroy === 'function') conn.destroy();
        else if (conn && typeof conn.end === 'function') conn.end();
        return null;
      } catch (e) {
        lastErr = e;
        if (isFirst) this._log('ember-service: lantern-transport: pipe-connect FAILED (readiness dial) ' + String((e && e.message) || e));
      }
      if (!this.state().running) throw new Error('the Lantern daemon exited before its pipe appeared');
      if (Date.now() > until) {
        throw new Error('the Lantern pipe did not appear within ' + Math.round(this.pipeWaitMs / 1000) +
          's: ' + String((lastErr && lastErr.message) || lastErr));
      }
      await this.sleep(250);
    }
  }

  /* _httpClient — the shared pipe transport, built only
   * after the pipe appears AND its server authenticates
   * (PID + image). The readiness wait does NOT block stop /
   * state (they never take this path). */
  async _getTransport() {
    /* TIER-(B) FIX 5: entry breadcrumb — the span between
     * call() and authenticate (state check, readiness dial,
     * koffi load) carried no lines at all before this fix. */
    this._log('ember-service: lantern-transport: get-transport begin');
    const st0 = this.state();
    if (!st0.running) throw new Error('the Lantern daemon is not running');
    if (this._transport && this.authedPID === st0.pid) return this._transport;
    const waitStart = Date.now();
    try { await this._waitForPipe(); }
    catch (e) {
      this._log('ember-service: lantern pipe readiness FAILED after ' +
        Math.round(Date.now() - waitStart) + 'ms: ' + String((e && e.message) || e));
      throw e;
    }
    const waited = Date.now() - waitStart;
    if (waited > 300) this._log('ember-service: lantern pipe ready after ' + waited + 'ms');
    const st = this.state();
    if (!st.running) throw new Error('the Lantern daemon is not running');
    if (this._transport && this.authedPID === st.pid) return this._transport;
    this._log('ember-service: lantern-auth: invoke begin');
    await this.authenticate(st.pid, this.exePath);
    this._log('ember-service: lantern-auth: invoke ok');
    const factory = this.transportFactory || defaultTransportFactory({ dialPipe: this.dialPipe || undefined, log: this.log });
    this._transport = factory;
    this.client = factory;
    this.authedPID = st.pid;
    return factory;
  }

  /* call({ method, path, body }) → { status, body? } — one
   * allow-listed request proxied verbatim. Timeout layers:
   * the proxy context (20 s / 300 s connect) bounds the
   * transport; the manager cap (90 s / 300 s connect) bounds
   * the whole call, so a hung pipe read fails THIS call and
   * never hangs the manager. */
  async call(params) {
    params = params || {};
    const method = String(params.method || '');
    const p = String(params.path || '');
    /* TIER-(B) FIX 5: call-entry breadcrumb — the very first
     * line of the path run 11 died on. Written through the
     * same writeSync host log as every breadcrumb, so it is
     * durable in service.log before any native step runs. */
    this._log('ember-service: lantern-call: begin ' + method + ' ' + p);
    if (!ALLOWLIST.has(method + ' ' + p)) {
      throw new Error(method + ' ' + p + ' is not an allowed Lantern call');
    }
    const transport = await this._getTransport();
    const isConnect = p === '/vpn/connect';
    const timeoutMs = isConnect ? this.connectTimeoutMs : this.callTimeoutMs;
    const capMs = isConnect ? this.capConnectMs : this.capMs;
    let bodyBuf = null;
    if (params.body !== undefined && params.body !== null) {
      bodyBuf = Buffer.isBuffer(params.body) ? params.body
        : Buffer.from(typeof params.body === 'string' ? params.body : JSON.stringify(params.body), 'utf8');
    }
    let resp;
    /* BUILD 2057 (L-8): the ceiling timer is CLEARED when the
     * race settles — the transport send's own timer in
     * defaultTransportFactory already follows this shape
     * (setTimeout + clearTimeout on end/error). The old shape
     * raced this.sleep(capMs), whose timer (up to 300 s on
     * /vpn/connect) kept running after every settled call,
     * accumulating timers that could keep the process alive. */
    let capTimer = null;
    const capPromise = new Promise((_, reject) => {
      capTimer = setTimeout(() => {
        reject(new Error('the Lantern daemon did not answer: the call exceeded the manager budget of ' +
          Math.round(capMs / 1000) + ' s'));
      }, capMs);
    });
    try {
      resp = await Promise.race([
        transport.send({ method, path: p, body: bodyBuf, timeoutMs }),
        capPromise,
      ]);
    } catch (e) {
      if (String((e && e.message) || e).startsWith('the Lantern daemon did not answer')) throw e;
      throw new Error('the Lantern daemon did not answer: ' + String((e && e.message) || e));
    } finally {
      if (capTimer !== null) clearTimeout(capTimer);
    }
    const out = { status: resp.status };
    if (resp.body && resp.body.length) {
      const text = Buffer.from(resp.body).toString('utf8');
      try { out.body = JSON.parse(text); } catch { out.body = text; }
    }
    return out;
  }
}

module.exports = { LanternManager, ALLOWLIST, PIPE_PATH, PROC_NAME,
  defaultTransportFactory,
  lanternPrincipalsFor, principalsTrust, directorySecurity,
  validateLanternDataPath, dataPathFromArgs, isLanternDataPath,
  retryOnPipeBusy, errPipeBusy,
  PIPE_WAIT_MS, CALL_TIMEOUT_MS, CONNECT_TIMEOUT_MS, MANAGER_CAP_MS, MANAGER_CONNECT_CAP_MS };
