'use strict';
/* BUILD 2057 — W-CONV regression locks for converge.js:
 *   H-3  empty wanted list matches NOTHING (never everything)
 *   M-10 journal degradation is logged; a failed save is
 *        caller-visible (record() → null) and the change the
 *        entry described is NOT made
 *   L-18 absent isListening / wgStoreSecure seams produce a
 *        loud, named log line; present seams behave as before
 *   L-20 a non-numeric ts makes an aether-guard entry stale —
 *        its preState is never replayed as fresh
 * Style follows converge2050-stub-test.cjs: every seam is a
 * fixture, the journal is a REAL file in a temp state dir.
 * Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const hostDir = path.join(__dirname, '..', 'host');
const { Converge, Journal } = require(path.join(hostDir, 'converge'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
function tmpRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'conv2057-')); }
const NOW = 1700000000000;

function baseDeps(journalPath, logs, extra) {
  return Object.assign({
    log: { log: (l) => logs.push(l) },
    journalPath,
    now: () => NOW,
  }, extra || {});
}

async function main() {
  /* ================= H-3: empty wanted = match NOTHING ===== */
  {
    const dir = tmpRoot();
    const logs = [];
    const killed = [];
    const deps = baseDeps(path.join(dir, 'j.json'), logs, {
      listProcesses: async () => [
        { pid: 111, image: 'C:\\app\\xray\\xray.exe' },   // a REAL engine image name
        { pid: 222, image: 'C:\\app\\aether\\aether.exe' },
        { pid: 333, image: 'C:\\Windows\\explorer.exe' },
      ],
      engineImages: [],                                    // EMPTY wanted list
      killProcess: async (pid) => { killed.push(pid); return true; },
    });
    const sum = await new Converge(deps).runConverge();
    ok(killed.length === 0, 'H-3 empty engineImages: the orphan filter matches NO process (incl. a real engine image)',
      'killed=' + JSON.stringify(killed));
    ok(sum.occupied.length === 0 && sum.steps[2].changed === 0,
      'H-3 empty engineImages: orphans step reports no kills and no occupied evidence');

    /* engineImages ABSENT entirely — same verdict */
    const logs2 = [];
    const killed2 = [];
    const deps2 = baseDeps(path.join(dir, 'j2.json'), logs2, {
      listProcesses: async () => [{ pid: 111, image: 'xray.exe' }],
      killProcess: async (pid) => { killed2.push(pid); return true; },
    });
    await new Converge(deps2).runConverge();
    ok(killed2.length === 0, 'H-3 absent engineImages: the orphan filter still matches NO process');

    /* control: a non-empty wanted list still kills its matches */
    const logs3 = [];
    const killed3 = [];
    const deps3 = baseDeps(path.join(dir, 'j3.json'), logs3, {
      listProcesses: async () => [
        { pid: 111, image: 'xray.exe' }, { pid: 333, image: 'explorer.exe' },
      ],
      engineImages: ['xray.exe'],
      killProcess: async (pid) => { killed3.push(pid); return true; },
    });
    await new Converge(deps3).runConverge();
    ok(killed3.length === 1 && killed3[0] === 111,
      'H-3 control: a non-empty engineImages list still kills exactly its matches',
      'killed=' + JSON.stringify(killed3));
  }

  /* ================= M-10: journal degradation ========== */
  {
    /* (a) save failure → record() returns null (caller-visible)
     *     AND a log line names the failure. The journal path
     *     sits under a regular FILE, so mkdir/write must fail. */
    const dir = tmpRoot();
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'not a directory');
    const badPath = path.join(blocker, 'converge-journal.json');
    const logs = [];
    const j = new Journal(badPath, () => NOW, { log: (l) => logs.push(l) });
    const entry = j.record('system-proxy', 'release-stranded-proxy', { port: 10808 });
    ok(entry === null, 'M-10 save failure: record() returns null — the failure is caller-visible');
    ok(logs.some((l) => /journal/.test(l) && /SAVE FAILED/.test(l)),
      'M-10 save failure: a log line names the journal save failure', JSON.stringify(logs));
    ok(j.load().entries.length === 0,
      'M-10 save failure: the un-persisted entry is rolled back — memory never claims a record the disk lacks');

    /* (b) save failure through Converge: the change the entry
     *     described is NOT made (journal-before-change). */
    const logsB = [];
    let cleared = 0;
    const depsB = baseDeps(badPath, logsB, {
      tunResidue: async () => [{ id: 'tun-1' }],
      clearTunResidue: async () => { cleared++; },
    });
    await new Converge(depsB).runConverge();
    ok(cleared === 0, 'M-10 save failure: converge does NOT make the change its journal entry failed to record');
    ok(logsB.some((l) => /journal record FAILED/.test(l) && /tun-residue/.test(l)),
      'M-10 save failure: the skipped change is named in the host log', JSON.stringify(logsB));

    /* (c) corrupt journal load → log line, treated as empty */
    const dirC = tmpRoot();
    const jpC = path.join(dirC, 'converge-journal.json');
    fs.writeFileSync(jpC, '{this is not json');
    const logsC = [];
    const jC = new Journal(jpC, () => NOW, { log: (l) => logsC.push(l) });
    const dataC = jC.load();
    ok(dataC && Array.isArray(dataC.entries) && dataC.entries.length === 0,
      'M-10 corrupt journal: load() still yields an empty journal (startup never crashes)');
    ok(logsC.some((l) => /journal/.test(l) && /CORRUPT/.test(l)),
      'M-10 corrupt journal: a log line names the corruption', JSON.stringify(logsC));

    /* (d) parseable but wrong shape → log line too */
    const dirD = tmpRoot();
    const jpD = path.join(dirD, 'converge-journal.json');
    fs.writeFileSync(jpD, JSON.stringify({ version: 1, entries: 42 }));
    const logsD = [];
    new Journal(jpD, () => NOW, { log: (l) => logsD.push(l) }).load();
    ok(logsD.some((l) => /journal/.test(l) && /unexpected shape/.test(l)),
      'M-10 malformed journal: a log line names the unexpected shape', JSON.stringify(logsD));

    /* (e) a MISSING journal is the normal first run — silent */
    const dirE = tmpRoot();
    const logsE = [];
    new Journal(path.join(dirE, 'converge-journal.json'), () => NOW, { log: (l) => logsE.push(l) }).load();
    ok(logsE.length === 0, 'M-10 missing journal (first run) stays silent — it is not a degradation');

    /* (f) success contract unchanged: record() returns the entry */
    const dirF = tmpRoot();
    const jF = new Journal(path.join(dirF, 'converge-journal.json'), () => NOW, { log: () => {} });
    const eF = jF.record('stores', 'wg-store-dacl-reapply', { protected: false });
    ok(eF && eF.status === 'pending' && eF.step === 'stores',
      'M-10 control: a successful record() still returns the persisted entry');
  }

  /* ================= L-18: absent seams are LOUD ========= */
  {
    /* (a) isListening absent → named log line; release still
     *     happens exactly as before (behaviour unchanged). */
    const dir = tmpRoot();
    const logs = [];
    let released = 0;
    const deps = baseDeps(path.join(dir, 'j.json'), logs, {
      readSystemProxy: async () => ({ enabled: true, server: '127.0.0.1:10808', port: 10808 }),
      proxyNotePort: async () => 10808,
      releaseSystemProxy: async () => { released++; },
      /* NO isListening seam */
    });
    await new Converge(deps).runConverge();
    ok(released === 1, 'L-18 isListening absent: the stranded-proxy release still happens (behaviour unchanged)');
    ok(logs.some((l) => /isListening seam ABSENT/.test(l) && /WITHOUT the liveness test/.test(l)),
      'L-18 isListening absent: a loud log line names the absent seam and the skipped liveness test',
      JSON.stringify(logs));

    /* (b) isListening present → behaviour unchanged, no ABSENT line */
    const dirB = tmpRoot();
    const logsB = [];
    let releasedB = 0;
    const depsB = baseDeps(path.join(dirB, 'j.json'), logsB, {
      readSystemProxy: async () => ({ enabled: true, server: '127.0.0.1:10808', port: 10808 }),
      proxyNotePort: async () => 10808,
      isListening: async () => true,   // port still served → not stranded
      releaseSystemProxy: async () => { releasedB++; },
    });
    await new Converge(depsB).runConverge();
    ok(releasedB === 0, 'L-18 isListening present (serving): proxy kept, exactly as before');
    ok(!logsB.some((l) => /isListening seam ABSENT/.test(l)),
      'L-18 isListening present: no ABSENT log line');

    /* (c) wgStoreSecure absent + unprotected store → named log line */
    const dirC = tmpRoot();
    const logsC = [];
    const depsC = baseDeps(path.join(dirC, 'j.json'), logsC, {
      wgStoreState: async () => ({ exists: true, known: true, protected: false }),
      /* NO wgStoreSecure seam */
    });
    await new Converge(depsC).runConverge();
    ok(logsC.some((l) => /wgStoreSecure seam ABSENT/.test(l) && /UNREPAIRED/.test(l)),
      'L-18 wgStoreSecure absent: a loud log line names the absent seam and the unrepaired store',
      JSON.stringify(logsC));

    /* (d) wgStoreSecure present → re-apply happens, no ABSENT line */
    const dirD = tmpRoot();
    const logsD = [];
    let secured = 0;
    const depsD = baseDeps(path.join(dirD, 'j.json'), logsD, {
      wgStoreState: async () => ({ exists: true, known: true, protected: false }),
      wgStoreSecure: async () => { secured++; return null; },
    });
    await new Converge(depsD).runConverge();
    ok(secured === 1, 'L-18 wgStoreSecure present: the DACL re-apply still happens (behaviour unchanged)');
    ok(!logsD.some((l) => /wgStoreSecure seam ABSENT/.test(l)),
      'L-18 wgStoreSecure present: no ABSENT log line');
  }

  /* ================= L-20: non-numeric ts is stale ======= */
  {
    const dir = tmpRoot();
    const jp = path.join(dir, 'converge-journal.json');
    fs.writeFileSync(jp, JSON.stringify({ version: 1, entries: [
      { id: 'x-1', ts: 'abc', step: 'aether-guard', kind: 'restore',
        preState: { firewall: 'block' }, status: 'pending' },
    ] }));
    const logs = [];
    let restored = 0;
    const deps = baseDeps(jp, logs, {
      restoreAetherGuard: async () => { restored++; },
    });
    await new Converge(deps).runConverge();
    ok(restored === 0, 'L-20 ts:"abc": the entry is treated as stale — its preState is NEVER replayed');
    const after = JSON.parse(fs.readFileSync(jp, 'utf8'));
    ok(after.entries[0].status === 'expired', 'L-20 ts:"abc": the entry is settled as expired');
    ok(logs.some((l) => /non-numeric ts/.test(l)),
      'L-20 ts:"abc": a log line names the non-numeric ts', JSON.stringify(logs));

    /* control: a numeric fresh ts still restores */
    const dirB = tmpRoot();
    const jpB = path.join(dirB, 'converge-journal.json');
    fs.writeFileSync(jpB, JSON.stringify({ version: 1, entries: [
      { id: 'x-1', ts: NOW, step: 'aether-guard', kind: 'restore',
        preState: { firewall: 'block' }, status: 'pending' },
    ] }));
    let restoredB = 0;
    const depsB = baseDeps(jpB, [], {
      restoreAetherGuard: async () => { restoredB++; },
    });
    await new Converge(depsB).runConverge();
    ok(restoredB === 1, 'L-20 control: a numeric fresh ts still restores its preState');
  }

  console.log('--- repair2057-converge: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
