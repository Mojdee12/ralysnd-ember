'use strict';
/* BUILD 2050 tier-(b) legs (ii)+(iii) — Lantern, REWORKED in
 * FIX ROUND 1 (B-6) to drive the PACKAGED ELEVATED HOST through
 * the test-control surface (EMBER2050_TEST=1) instead of
 * require()ing the manager modules under plain Node — the
 * proof now covers main.js's wiring and the shipped binary:
 *   node harness2050-lantern-leg.cjs prepare <installRoot>
 *     The tier-b PowerShell has fabricated an untrusted owner
 *     SID on the REAL %ProgramData%\Lantern (lanternd-poison
 *     precedent). The packaged host is launched and
 *     lantern.start is driven through the surface; the
 *     manager's prepare must REPAIR the dir (the
 *     `ownership REPAIRED` line must land in the host log) with
 *     the seeded contents untouched (hash checked by the .ps1).
 *     FIX ROUND 2 (W-f): the REPAIRED search is scoped to log
 *     content written AFTER this leg starts (offset recorded
 *     before the host launches) — the log is append-only and a
 *     stale line must never false-pass.
 *   node harness2050-lantern-leg.cjs call <installRoot>
 *     Through the packaged host: lantern.start the real
 *     lanternd, then an authenticated GET /vpn/status via
 *     lantern.call. Answers WS-C's identification-level
 *     question for the SHIPPED host. A failure is a REAL
 *     finding — this leg throws, it does not route around it.
 * Runner-only (win32, elevated). Exit 0 = proof, 1 = finding.
 *
 * TIER-(B) FIX 2 — the contents fence, re-scoped to the study's
 * wording (CI run 8 tripped it with no diff). Classification:
 * the old fence compared TOP-LEVEL ENTRY NAMES across the
 * WHOLE lantern.start call — prepare/repair PLUS the daemon
 * spawn. The repair itself writes nothing (the dir adapter
 * has no contents surface; the stub suite locks seeded state
 * byte-for-byte across a repair). But the window contained
 * two legitimate writers: (1) the host's generic
 * ensureSpawnDirs created <Lantern>\logs — isLanternDataPath
 * exact-matched only the data dir itself, against the R-07
 * exception's "every Lantern path" (product-fixed in
 * lantern-manager: subpaths now skip too); (2) the daemon's
 * own first run — radiance's setupDirectories MkdirAll's the
 * data + logs dirs and the daemon writes its logger/settings
 * state inside its OWN data dir. On the runner's fresh dir
 * (only the .ps1's seed marker present) `logs` appearing was
 * deterministic: the fence as scoped could never pass.
 * The study's fence (R-24) binds the REPAIR: pre-existing
 * contents must survive byte-for-byte. So the fence now is:
 *   - every entry present BEFORE the leg must still be
 *     present AFTER, unaltered (files: same size; the leg's
 *     fixture files: same SHA-256 across the FULL leg,
 *     including the daemon start);
 *   - entries ADDED across the leg are daemon/host first-run
 *     effects — printed, never a violation;
 *   - on ANY violation the leg prints the full diff (added /
 *     removed / changed with size deltas; fixture hashes) so
 *     a future trip names its footprint in one run. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/* Fixture files are the leg's own fabricated material (the
 * tier-b .ps1's seed marker today): byte-for-byte asserted by
 * hash. Everything else pre-existing is asserted by presence
 * + size (names + sizes only — real files are never hashed
 * or read beyond stat by this leg). */
const FIXTURE_RE = /^harness2050-/;

function snapshotDir(root) {
  const map = new Map();
  if (!fs.existsSync(root)) return map;
  const walk = (dir, rel) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const r = rel ? rel + '/' + name : name;
      let st;
      try { st = fs.lstatSync(full); } catch { continue; }
      if (st.isDirectory()) { map.set(r, { type: 'dir', size: 0 }); walk(full, r); }
      else {
        const e = { type: 'file', size: st.size };
        if (FIXTURE_RE.test(name)) e.sha256 = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        map.set(r, e);
      }
    }
  };
  walk(root, '');
  return map;
}

/* diffSnapshots(before, after) → { added, removed, changed }
 * added:   [{path, type, size}]
 * removed: [{path, type, size}]            (size = before)
 * changed: [{path, sizeBefore, sizeAfter, shaBefore?, shaAfter?}] */
function diffSnapshots(before, after) {
  const added = [], removed = [], changed = [];
  for (const [p, a] of after) if (!before.has(p)) added.push({ path: p, type: a.type, size: a.size });
  for (const [p, b] of before) {
    const a = after.get(p);
    if (!a) { removed.push({ path: p, type: b.type, size: b.size }); continue; }
    if (a.type !== b.type || a.size !== b.size || (b.sha256 && a.sha256 !== b.sha256)) {
      const c = { path: p, sizeBefore: b.size, sizeAfter: a.size };
      if (b.sha256 || a.sha256) { c.shaBefore = b.sha256 || null; c.shaAfter = a.sha256 || null; }
      changed.push(c);
    }
  }
  const byPath = (x, y) => x.path < y.path ? -1 : 1;
  return { added: added.sort(byPath), removed: removed.sort(byPath), changed: changed.sort(byPath) };
}

function formatDiff(diff) {
  const lines = [];
  for (const e of diff.added) lines.push('  added:   ' + e.path + ' (' + e.type + ', ' + e.size + ' bytes)');
  for (const e of diff.removed) lines.push('  removed: ' + e.path + ' (' + e.type + ', was ' + e.size + ' bytes)');
  for (const e of diff.changed) {
    let s = '  changed: ' + e.path + ' (size ' + e.sizeBefore + ' -> ' + e.sizeAfter + ')';
    if (e.shaBefore || e.shaAfter) s += ' sha256 ' + String(e.shaBefore).slice(0, 12) + '… -> ' + String(e.shaAfter).slice(0, 12) + '…';
    lines.push(s);
  }
  return lines.length ? lines.join('\n') : '  (no differences)';
}

/* fenceViolation(diff) — the R-24 fence over PRE-EXISTING
 * contents: a removed or changed pre-existing entry violates
 * it; additions are first-run effects, reported separately. */
function fenceViolation(diff) { return diff.removed.length > 0 || diff.changed.length > 0; }

async function main() {
  const { launchPackagedHost } = require('./harness2050-host-leg.cjs');
  const [mode, installRoot] = process.argv.slice(2);
  if (!mode || !installRoot) { console.error('usage: harness2050-lantern-leg.cjs <prepare|call> <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('lantern leg: Windows-only (real dir security + named pipe) — runner proof, not run here'); process.exit(1); }
  const dataDir = path.join(process.env.ProgramData, 'Lantern');
  const logPath = path.join(process.env.ProgramData, 'Ralysnd Ember', 'service.log');
  const args = ['run', '--data-path', dataDir, '--log-path', path.join(dataDir, 'logs')];
  /* FIX ROUND 2 (W-f): the host log is APPEND-ONLY across runs —
   * record its size BEFORE this leg starts and scope the
   * REPAIRED-line search to content written after that offset,
   * so a stale line from an earlier run can never false-pass. */
  const logOffset = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;
  const host = await launchPackagedHost(installRoot);
  try {
    if (mode === 'prepare') {
      const before = snapshotDir(dataDir);
      try { await host.client.callOk('lantern.start', { exe: 'lanternd', args }); } catch (e) {
        /* A start failure AFTER prepare (e.g. daemon spawn) does
         * not erase the repair proof — the log line decides. */
        console.log('lantern leg(ii): lantern.start through the packaged host reported: ' + String((e && e.message) || e));
      }
      const after = snapshotDir(dataDir);
      const diff = diffSnapshots(before, after);
      if (diff.added.length) {
        console.log('lantern leg(ii): entries added across lantern.start (daemon/host first-run effects — not fence violations):\n' +
          diff.added.map((e) => '  added:   ' + e.path + ' (' + e.type + ', ' + e.size + ' bytes)').join('\n'));
      }
      if (fenceViolation(diff)) {
        throw new Error('contents fence violated: pre-existing dir contents changed across prepare — diff:\n' + formatDiff(diff));
      }
      const raw = fs.existsSync(logPath) ? fs.readFileSync(logPath) : Buffer.alloc(0);
      const text = raw.subarray(logOffset).toString('utf8');
      if (!text.includes('ownership REPAIRED')) throw new Error('no ownership REPAIRED line in the host log SINCE this leg started (offset ' + logOffset + ') — the packaged host did not repair the fabricated-owner dir');
      console.log('lantern leg(ii): PASS — packaged host repaired the fabricated-owner dir at the real path, pre-existing contents untouched (byte-for-byte for fixture files)');
      return;
    }
    if (mode === 'call') {
      await host.client.callOk('lantern.start', { exe: 'lanternd', args });
      try {
        const resp = await host.client.callOk('lantern.call', { method: 'GET', path: '/vpn/status' });
        console.log('lantern leg(iii): authenticated /vpn/status via the packaged host answered ' + JSON.stringify(resp).slice(0, 200));
        console.log('lantern leg(iii): PASS — h2c transport completed an authenticated call against the real lanternd through the shipped host');
      } finally {
        try { await host.client.call('lantern.stop', {}); } catch {}
      }
      return;
    }
    console.error('unknown mode ' + mode);
    process.exit(2);
  } finally { await host.kill(); }
}
if (require.main === module) {
  main().catch((e) => { console.error('lantern leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
}
module.exports = { snapshotDir, diffSnapshots, formatDiff, fenceViolation, FIXTURE_RE };
