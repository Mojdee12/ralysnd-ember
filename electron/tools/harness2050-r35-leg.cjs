'use strict';
/* BUILD 2050 FIX ROUND 1 (B-4) — tier-(b) leg (ix): the R-35
 * successor proof against the PACKAGED host (Part 2.11,
 * verbatim shape): with the host's main thread deliberately
 * blocked ≥6 s (test.blockMain through the test-control
 * surface), manager calls issued during the block resolve only
 * AFTER it clears, with the real post-block state. Tier-(a)
 * runs the scaled version (fix2050 §E); this leg runs the full
 * ≥6 s block on the runner. Exit 0 = proof, 1 = finding. */
const path = require('path');
const { launchPackagedHost } = require('./harness2050-host-leg.cjs');

async function main() {
  const [installRoot] = process.argv.slice(2);
  if (!installRoot) { console.error('usage: harness2050-r35-leg.cjs <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('r35 leg: Windows-only packaged host — runner proof, not run here'); process.exit(1); }
  const host = await launchPackagedHost(installRoot);
  try {
    const BLOCK = 6500;
    const t0 = Date.now();
    const blockP = host.client.call('test.blockMain', { ms: BLOCK });
    await new Promise((r) => setTimeout(r, 300));
    const storm = [0, 1, 2].map(() => host.client.callOk('proc.states', {}));
    const results = await Promise.all(storm);
    const elapsed = Date.now() - t0;
    const blockRes = await blockP;
    if (!blockRes.ok) throw new Error('test.blockMain refused: ' + blockRes.error);
    if (!Array.isArray(results[0])) throw new Error('proc.states during the block returned a non-state result');
    if (elapsed < BLOCK - 300) throw new Error('calls resolved DURING the block (' + elapsed + ' ms) — the R-35 failure shape');
    console.log('r35 leg(ix): PASS — manager calls issued during a ' + BLOCK +
      ' ms main-thread block resolved after it cleared (' + elapsed + ' ms) with real state');
  } finally { await host.kill(); }
}
main().catch((e) => { console.error('r35 leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
