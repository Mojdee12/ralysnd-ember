'use strict';
/* BUILD 2052 (W1) tier-(b) leg (xi): aether.exe EXECUTES.
 *
 * The 2050 legs proved this class insufficient the hard way:
 * spawn-alone on the CI runner passes even for a binary that
 * cannot start on a clean machine, because the runner carries
 * the mingw runtime in its own PATH. This leg therefore runs
 * the SHIPPED aether.exe the way a clean machine would:
 *   - PATH scrubbed to C:\Windows\System32 ONLY (no mingw, no
 *     toolchain dirs — the loader can only find System32 DLLs
 *     and DLLs shipped beside the exe);
 *   - a temp HOME / work dir, the register-shaped argv the
 *     shell itself uses (controllers.js _aetherRegisterLadder);
 *   - the verdict is the LOADER's: an exit in the cannot-start
 *     class (0xC0000135 STATUS_DLL_NOT_FOUND and family) FAILS;
 *     any other exit, or the process still being alive after
 *     the load window (it loaded and is attempting the
 *     registration), PASSES.
 * Runner-only (win32). Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const CANNOT_START = new Set([0xC0000135, 0xC0000139, 0xC0000142, 0xC000007B]);
const installRoot = process.argv[2];
if (!installRoot) { console.error('usage: harness2052-aether-exec-leg.cjs <installRoot>'); process.exit(2); }
const exe = path.join(installRoot, 'aether', 'aether.exe');
if (!fs.existsSync(exe)) { console.error('aether leg: shipped aether.exe not found at ' + exe); process.exit(1); }
for (const dll of ['libstdc++-6.dll', 'libgcc_s_seh-1.dll', 'libwinpthread-1.dll']) {
  if (!fs.existsSync(path.join(installRoot, 'aether', dll))) {
    console.error('aether leg: runtime DLL missing beside aether.exe: ' + dll);
    process.exit(1);
  }
}

function runLoadProof(args, env, label) {
  return new Promise((resolve) => {
    const child = spawn(exe, args, { env, cwd: env.HOME, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    let settled = false;
    const aliveTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      console.log('aether leg [' + label + ']: process LOADED and still running after the load window — load proof PASS');
      resolve(true);
    }, 4000);
    child.on('error', (e) => {
      if (settled) return;
      settled = true; clearTimeout(aliveTimer);
      console.error('aether leg [' + label + ']: spawn error: ' + e.message);
      resolve(false);
    });
    child.on('exit', (code) => {
      if (settled) return;
      settled = true; clearTimeout(aliveTimer);
      const u = (code >>> 0);
      if (CANNOT_START.has(u)) {
        console.error('aether leg [' + label + ']: CANNOT-START exit 0x' + u.toString(16).toUpperCase() +
          ' — the binary does not load on a clean machine. Output: ' + out.slice(0, 400));
        resolve(false);
        return;
      }
      console.log('aether leg [' + label + ']: process loaded and exited with code ' + code + ' (not a loader failure) — load proof PASS');
      resolve(true);
    });
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2052-aether-'));
  const cleanEnv = {
    PATH: 'C:\\Windows\\System32',
    SystemRoot: 'C:\\Windows',
    HOME: tmp, TMPDIR: tmp, TEMP: tmp, TMP: tmp,
    RUST_LOG: 'info',
  };
  let okAll = true;
  okAll = (await runLoadProof(['--help'], cleanEnv, '--help')) && okAll;
  const regArgs = ['--register', 'masque',
    '--config', path.join(tmp, 'tunnel.toml'),
    '--wg-config', path.join(tmp, 'tunnel.toml'),
    '--masque-config', path.join(tmp, 'tunnel-masque.toml'),
    '--log-level', 'info'];
  okAll = (await runLoadProof(regArgs, cleanEnv, 'register-shaped')) && okAll;
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  if (!okAll) { console.error('aether leg: FAILED'); process.exit(1); }
  console.log('aether leg: PASS — the shipped aether.exe loads and runs with a System32-only PATH');
})();
