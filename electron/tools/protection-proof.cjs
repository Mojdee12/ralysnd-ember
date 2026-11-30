'use strict';
/* BUILD 2050 CI FIX 2 — the platform-honest protection proof
 * shared by the 2050 stub suites (wg / warp / fix token file).
 *
 * The defect this fixes: suites asserted
 *   (fs.statSync(f).mode & 0o777) === 0o600
 * on files the host writes with { mode: 0o600 }. That is the
 * operative proof ONLY on POSIX. On Windows Node does not
 * honour or report POSIX mode bits (stat reports ~0o666 for a
 * writable file), so the assertion is unpassable there even
 * when the product behaves exactly to contract — CI run
 * 46506576650 failed wg2050 on precisely this line. The
 * operative protection on Windows is the protected DACL that
 * protected-store.js pins via koffi→advapi32 (SDDL: SYSTEM +
 * BUILTIN\Administrators only, inheritance cut).
 *
 * fileProtectionProof(opts) therefore proves the SAME contract
 * through the platform's own mechanism, and it can FAIL on
 * both platforms — it is never a skip:
 *   - non-win32: the file's mode bits are exactly 0600;
 *   - win32:     verify() — the suite's protector
 *     verifyProtected over the file or its containing protected
 *     store dir — answers { known: true, protected: true },
 *     AND (when containerDir is given) the file really lives
 *     inside that verified container. An unknown answer, an
 *     unprotected DACL, or a file outside the container all
 *     fail the proof.
 *
 * opts: { platform, mode, verify, filePath, containerDir }
 *   mode   — number, statSync(file).mode (POSIX branch only)
 *   verify — () => ({ known, protected }) (win32 branch only)
 *
 * fixtureCases() returns synthetic cases for BOTH branches so
 * a suite running on Linux still EXECUTES the win32 branch
 * against fixtures (CI fix 2 requirement: the win32 branch is
 * exercised by construction, not merely compiled). */
const path = require('path');

function insideDir(filePath, containerDir) {
  if (!filePath || !containerDir) return false;
  const rel = path.relative(path.resolve(containerDir), path.resolve(filePath));
  return rel !== '' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function fileProtectionProof(opts) {
  opts = opts || {};
  if (opts.platform !== 'win32') {
    return typeof opts.mode === 'number' && (opts.mode & 0o777) === 0o600;
  }
  if (typeof opts.verify !== 'function') return false;
  let v;
  try { v = opts.verify(); } catch { return false; }
  if (!v || v.known !== true || v.protected !== true) return false;
  if (opts.containerDir) return insideDir(opts.filePath, opts.containerDir);
  return true;
}

/* Synthetic branch fixtures: [name, got, want]. The paths use
 * the host separator via path.join so the containment case is
 * meaningful on the host running the suite, while `platform`
 * is forced per case — that is what lets the Linux run execute
 * the win32 branch. */
function fixtureCases() {
  const dir = path.join(path.sep + 'store', 'protected');
  const inside = path.join(dir, 'secret.conf');
  const outside = path.join(path.sep + 'store', 'elsewhere', 'secret.conf');
  const prot = () => ({ known: true, protected: true });
  const unprot = () => ({ known: true, protected: false });
  const unknown = () => ({ known: false, protected: false });
  return [
    ['posix branch: mode 0600 passes', fileProtectionProof({ platform: 'linux', mode: 0o100600 }), true],
    ['posix branch: mode 0644 FAILS', fileProtectionProof({ platform: 'linux', mode: 0o100644 }), false],
    ['win32 branch: protected DACL verified passes', fileProtectionProof({ platform: 'win32', mode: 0o100666, verify: prot }), true],
    ['win32 branch: mode bits are ignored (0666 still passes on DACL proof)', fileProtectionProof({ platform: 'win32', mode: 0o100666, verify: prot, filePath: inside, containerDir: dir }), true],
    ['win32 branch: unprotected DACL FAILS', fileProtectionProof({ platform: 'win32', mode: 0o100600, verify: unprot }), false],
    ['win32 branch: unknown DACL answer FAILS (no unverified claim)', fileProtectionProof({ platform: 'win32', mode: 0o100600, verify: unknown }), false],
    ['win32 branch: missing verify FAILS', fileProtectionProof({ platform: 'win32', mode: 0o100600 }), false],
    ['win32 branch: file outside the verified container FAILS', fileProtectionProof({ platform: 'win32', verify: prot, filePath: outside, containerDir: dir }), false],
  ];
}

module.exports = { fileProtectionProof, fixtureCases, insideDir };
