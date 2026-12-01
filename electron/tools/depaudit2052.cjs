'use strict';
/* BUILD 2052 (W1) — the PERMANENT exe-dependency gate.
 *
 * Why this exists: the shipped aether.exe imported
 * libstdc++-6.dll (the mingw C++ runtime), which was never
 * shipped beside it. The CI runner carries mingw, so the
 * binary loaded there; on the owner's clean PC every spawn
 * died in ~25 ms with 0xC0000135 STATUS_DLL_NOT_FOUND and the
 * shell blamed the network. No test that merely SPAWNS a
 * binary on the runner can catch this class — the audit can:
 * it reads every shipped binary's PE import table and proves
 * each imported DLL is either a Windows system DLL or a file
 * present in the SAME directory as the importing binary
 * (the directory Windows' loader searches first).
 *
 * Usage: node depaudit2052.cjs <packageRoot>
 * Exit 0 = clean; 1 = violations (printed); 2 = usage error.
 * The module also exports auditTree() for the stub lock. */
const fs = require('fs');
const path = require('path');

/* Windows system DLLs: shipped with the OS in System32 and
 * always resolvable on a clean machine. api-ms-win-* are the
 * API-set forwarders (OS components by definition). Anything
 * NOT in this set and not beside the exe is a violation —
 * notably libstdc++-6.dll, libgcc_s_seh-1.dll,
 * libwinpthread-1.dll, vcruntime*.dll, msvcp*.dll and
 * concrt140.dll are NOT system DLLs for this purpose: an app
 * that imports them must bundle them. */
const SYSTEM_DLLS = new Set([
  'kernel32.dll', 'kernelbase.dll', 'ntdll.dll', 'user32.dll', 'gdi32.dll',
  'advapi32.dll', 'msvcrt.dll', 'ucrtbase.dll', 'ws2_32.dll', 'wsock32.dll',
  'bcrypt.dll', 'bcryptprimitives.dll', 'ncrypt.dll', 'crypt32.dll',
  'secur32.dll', 'sspicli.dll', 'iphlpapi.dll', 'dnsapi.dll', 'winhttp.dll',
  'wininet.dll', 'ole32.dll', 'oleaut32.dll', 'shell32.dll', 'shlwapi.dll',
  'setupapi.dll', 'cfgmgr32.dll', 'powrprof.dll', 'psapi.dll', 'dbghelp.dll',
  'version.dll', 'winmm.dll', 'comdlg32.dll', 'comctl32.dll', 'rpcrt4.dll',
  'mswsock.dll', 'nsi.dll', 'dhcpcsvc.dll', 'dhcpcsvc6.dll', 'fwpuclnt.dll',
  'rasapi32.dll', 'sensapi.dll', 'wtsapi32.dll', 'userenv.dll', 'netapi32.dll',
  'cabinet.dll', 'msi.dll', 'opengl32.dll', 'dwmapi.dll', 'uxtheme.dll',
  'propsys.dll', 'ntmarta.dll', 'wevtapi.dll', 'tdh.dll', 'pdh.dll',
  'secur32.dll', 'authz.dll', 'clusapi.dll', 'fltlib.dll', 'virtdisk.dll',
  'bluetoothapis.dll', 'bthprops.cpl', 'hid.dll', 'winusb.dll', 'avrt.dll',
  'mmdevapi.dll', 'audioses.dll', 'xinput1_4.dll', 'd3d11.dll', 'dxgi.dll',
  'dwrite.dll', 'd2d1.dll', 'windows.storage.dll', 'wldp.dll', 'sfc_os.dll',
  'normaliz.dll', 'idndl.dll', 'urlmon.dll', 'iertutil.dll', 'cryptsp.dll',
  'rsaenh.dll', 'dpapi.dll', 'lsasrv.dll', 'msasn1.dll', 'cryptbase.dll',
  'devobj.dll', 'drvstore.dll', 'wintrust.dll', 'imagehlp.dll', 'gpapi.dll',
  'cryptnet.dll', 'wldap32.dll', 'ntdsapi.dll', 'kerberos.dll', 'msv1_0.dll',
  'schannel.dll', 'ncryptsslp.dll', 'ntasn1.dll', 'dpapisrv.dll',
  'cryptui.dll', 'wininet.dll', 'winspool.drv', 'oledlg.dll', 'gdiplus.dll',
  'msimg32.dll', 'usp10.dll', 'combase.dll', 'win32u.dll', 'gdi32full.dll',
  'msvcp_win.dll', 'textinputframework.dll', 'coremessaging.dll',
  'ninput.dll', 'twinapi.appcore.dll', 'rmclient.dll', 'profapi.dll',
  'uiautomationcore.dll', 'mf.dll', 'mfplat.dll', 'mfreadwrite.dll',
  'oleacc.dll', 'tbs.dll', 'd3d12.dll', 'dcomp.dll', 'nci.dll',
  'dxcore.dll', 'directxdatabasehelper.dll', 'msdmo.dll', 'evr.dll',
  'mfcore.dll', 'ksuser.dll', 'avicap32.dll', 'winmmbase.dll',
]);
function isSystemDll(name) {
  const n = String(name || '').toLowerCase();
  if (!n) return false;
  if (n.startsWith('api-ms-win-') || n.startsWith('ext-ms-win-')) return true;
  return SYSTEM_DLLS.has(n);
}

/* Minimal PE import-directory parser (headers + import
 * descriptors; delay-load imports included — a delay-loaded
 * DLL that is absent kills the process the same way when the
 * code path runs, and aether's class was a plain import). */
function peImports(buf) {
  if (buf.length < 0x40 || buf.toString('ascii', 0, 2) !== 'MZ') throw new Error('not an MZ binary');
  const peOff = buf.readUInt32LE(0x3C);
  if (buf.toString('ascii', peOff, peOff + 4) !== 'PE\0\0') throw new Error('not a PE binary');
  const numSections = buf.readUInt16LE(peOff + 6);
  const optSize = buf.readUInt16LE(peOff + 20);
  const optOff = peOff + 24;
  const magic = buf.readUInt16LE(optOff);
  const is64 = magic === 0x20B;
  if (!is64 && magic !== 0x10B) throw new Error('unknown PE optional-header magic');
  const ddOff = optOff + (is64 ? 112 : 96);
  const sections = [];
  const secOff = optOff + optSize;
  for (let i = 0; i < numSections; i++) {
    const s = secOff + i * 40;
    sections.push({
      va: buf.readUInt32LE(s + 12),
      virtSize: buf.readUInt32LE(s + 8),
      rawSize: buf.readUInt32LE(s + 16),
      rawPtr: buf.readUInt32LE(s + 20),
    });
  }
  const rvaToOff = (rva) => {
    for (const s of sections) {
      const span = Math.max(s.virtSize, s.rawSize);
      if (rva >= s.va && rva < s.va + span) {
        const off = s.rawPtr + (rva - s.va);
        return off < buf.length ? off : -1;
      }
    }
    return -1;
  };
  const readName = (rva) => {
    const off = rvaToOff(rva);
    if (off < 0) return '';
    let end = off;
    while (end < buf.length && buf[end] !== 0) end++;
    return buf.toString('ascii', off, end);
  };
  const imports = [];
  /* Regular import descriptors: 20 bytes, DLL name RVA at +12.
   * Delay-import descriptors: 32 bytes, name RVA at +4. */
  const dirs = [
    { idx: 1, stride: 20, nameOff: 12 },
    { idx: 13, stride: 32, nameOff: 4 },
  ];
  for (const dir of dirs) {
    const rva = buf.readUInt32LE(ddOff + dir.idx * 8);
    if (!rva) continue;
    let desc = rvaToOff(rva);
    if (desc < 0) continue;
    for (let guard = 0; guard < 4096; guard++) {
      const nameRva = buf.readUInt32LE(desc + dir.nameOff);
      if (nameRva === 0) break;
      const name = readName(nameRva);
      if (name) imports.push(name);
      desc += dir.stride;
    }
  }
  return imports;
}

function auditTree(root) {
  const violations = [];
  const checked = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const filesHere = new Set(entries.filter(e => e.isFile()).map(e => e.name.toLowerCase()));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!/\.(exe|dll)$/i.test(e.name)) continue;
      let imports = [];
      try { imports = peImports(fs.readFileSync(full)); }
      catch (err) { violations.push({ file: full, dll: null, error: 'unparseable PE: ' + err.message }); continue; }
      checked.push(full);
      for (const dll of imports) {
        const n = dll.toLowerCase();
        if (isSystemDll(n)) continue;
        if (filesHere.has(n)) continue;
        violations.push({ file: full, dll, error: 'imports ' + dll + ' — not a Windows system DLL and not present beside the binary' });
      }
    }
  };
  walk(root);
  return { violations, checked };
}

if (require.main === module) {
  const root = process.argv[2];
  if (!root) { console.error('usage: depaudit2052.cjs <packageRoot>'); process.exit(2); }
  const { violations, checked } = auditTree(root);
  console.log('depaudit2052: audited ' + checked.length + ' binaries under ' + root);
  if (violations.length) {
    for (const v of violations) {
      console.error('DEP-AUDIT VIOLATION: ' + v.file + (v.dll ? ' -> ' + v.dll : '') + ': ' + v.error);
    }
    process.exit(1);
  }
  console.log('depaudit2052: CLEAN — every import is a Windows system DLL or ships beside its binary');
}

module.exports = { auditTree, peImports, isSystemDll, SYSTEM_DLLS };
