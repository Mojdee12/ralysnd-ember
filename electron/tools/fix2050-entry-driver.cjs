'use strict';
/* FIX ROUND 1 (B-2) — subprocess driver for the behavioural
 * entry lock. It runs the REAL entry branch (host/main-entry.js,
 * the module main.js wires) with a FAKED cleanup body via the
 * injection seam, recording EFFECTS (lines appended to
 * $FX_EFFECTS) instead of asserting source text:
 *   cleanup:<deleteData>  — the cleanup body ran (awaited)
 *   beforeLaunch          — launch-only preparation ran (fix
 *                             round 2: stands in for main.js's
 *                             W-1 job probe, which spawns a
 *                             disposable sleeper)
 *   launch                — the launch path was reached
 *   exit:<code>           — the exit the process used
 * FX_MODE=fail makes the fake cleanup resolve {ok:false}.
 * Usage: node fix2050-entry-driver.cjs [--uninstall-cleanup] [--delete-data] */
const fs = require('fs');
const path = require('path');
const { runMainEntry } = require(path.join(__dirname, '..', 'host', 'main-entry'));
const effects = process.env.FX_EFFECTS;
const mark = (line) => { if (effects) fs.appendFileSync(effects, line + '\n'); };
runMainEntry({
  argv: process.argv.slice(2),
  runCleanup: async ({ deleteData }) => {
    /* Async body: if the entry did not AWAIT it, the exit
     * marker would be written before this line lands. */
    await new Promise((r) => setTimeout(r, 60));
    mark('cleanup:' + deleteData);
    return { ok: process.env.FX_MODE !== 'fail' };
  },
  beforeLaunch: () => mark('beforeLaunch'),
  launch: () => mark('launch'),
  exit: (code) => { mark('exit:' + code); process.exit(code); },
}).catch(() => process.exit(1));
