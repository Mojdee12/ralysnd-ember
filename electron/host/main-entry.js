'use strict';
/* BUILD 2050 FIX ROUND 1 (adversarial B-2) — the host entry
 * branch. The --uninstall-cleanup mode is a HARD branch: when
 * the arg is present the process runs ONLY the cleanup
 * (awaited), exits with its honest code, and can NEVER reach
 * the single-instance lock, window creation, converge, or any
 * engine code. The previous shape started the async cleanup
 * and then fell through into the full launch, racing it.
 *
 * runMainEntry({ argv, runCleanup, launch, exit }) →
 *   'cleanup' | 'launch'
 * All three effects are injected so the behavioural suite can
 * drive the REAL entry logic in a subprocess with a faked
 * cleanup body and observe effects (files written / not
 * written, exit code), not source text. */
async function runMainEntry(opts) {
  opts = opts || {};
  const argv = opts.argv || [];
  const exit = opts.exit || ((c) => process.exit(c));
  if (argv.includes('--uninstall-cleanup')) {
    let code = 1;
    try {
      const r = await opts.runCleanup({ deleteData: argv.includes('--delete-data') });
      code = r && r.ok ? 0 : 1;
    } catch { code = 1; }
    exit(code);
    return 'cleanup';
  }
  opts.launch();
  return 'launch';
}
module.exports = { runMainEntry };
