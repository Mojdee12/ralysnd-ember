'use strict';
/* BUILD 2050 — Workstream B stub locks: converge-on-start
 * (R-40, study §2.6). Every machine seam is a fixture; the
 * journal is a REAL file in a temp state dir, so
 * journal-before-change is proven by reading the journal from
 * inside the change seam itself (at the moment of the change,
 * the pre-change entry must already be on disk, pending).
 * Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const hostDir = path.join(__dirname, '..', 'host');
const { Converge, Journal, AETHER_JOURNAL_FRESH_MS } = require(path.join(hostDir, 'converge'));
const { sweepOvpnResidue } = require(path.join(hostDir, 'openvpn-manager'));
const { WarpManager } = require(path.join(hostDir, 'warp-manager'));

let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : '')));
  if (!cond) fails++;
};
function tmpRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'conv2050-')); }
const ENGINE_IMAGES = ['xray.exe', 'aether.exe', 'lanternd.exe', 'ember-tun-bridge.exe'];

/* A full seam fixture with an order recorder. */
function fixture(opts) {
  opts = opts || {};
  const stateDir = tmpRoot();
  const journalPath = path.join(stateDir, 'converge-journal.json');
  const order = [];
  const logs = [];
  const procs = (opts.procs || []).slice();
  const killed = [];
  const journalAtChange = [];
  const readJournal = () => { try { return JSON.parse(fs.readFileSync(journalPath, 'utf8')); } catch { return null; } };
  const deps = {
    log: { log: (l) => logs.push(l) },
    journalPath,
    now: opts.now || (() => 1700000000000),
    restoreAetherGuard: async (pre) => { order.push('1:aether'); },
    readSystemProxy: async () => { order.push('2:read-proxy'); return opts.proxy || null; },
    proxyNotePort: async () => (opts.notePort != null ? opts.notePort : null),
    isListening: async () => !!opts.listening,
    releaseSystemProxy: async () => {
      order.push('2:release-proxy');
      const j = readJournal();
      journalAtChange.push(j && j.entries.some((e) => e.step === 'system-proxy' && e.status === 'pending' &&
        e.preState && e.preState.port === (opts.proxy || {}).port));
    },
    listProcesses: async () => { order.push('3:list'); return procs; },
    engineImages: ENGINE_IMAGES,
    ownedPids: async () => new Set(opts.owned || []),
    enableDebugPrivilege: async () => { order.push('3:sedebug'); return opts.priv !== false; },
    killProcess: async (pid) => {
      order.push('3:kill:' + pid);
      if ((opts.unkillable || []).includes(pid)) return false;
      killed.push(pid);
      const i = procs.findIndex((p) => p.pid === pid);
      if (i >= 0) procs.splice(i, 1);
      return true;
    },
    tunResidue: async () => { order.push('4:read'); return opts.tunResidue || []; },
    clearTunResidue: async (item) => {
      order.push('4:clear:' + item.id);
      const j = readJournal();
      journalAtChange.push(j && j.entries.some((e) => e.step === 'tun-residue' && e.status === 'pending'));
    },
    awgResidue: async () => { order.push('5:read-awg'); return opts.awgResidue || []; },
    clearAwgResidue: async (item) => { order.push('5:clear-awg:' + item.id); },
    ovpnAdapterResidue: async () => { order.push('5:read-ovpn'); return opts.ovpnResidue || []; },
    clearOvpnAdapterResidue: async (item) => { order.push('5:clear-ovpn:' + item.id); },
    sweepOvpnResidue: () => { order.push('6:sweep'); return opts.sweepCount || 0; },
    warpConverge: async () => { order.push('7:warp'); return opts.warpResult || { swept: 0, daclReapplied: false }; },
    wgStoreState: async () => { order.push('7:wg-read'); return opts.wgState || { exists: false, known: false, protected: false }; },
    wgStoreSecure: async () => {
      order.push('7:wg-secure');
      const j = readJournal();
      journalAtChange.push(j && j.entries.some((e) => e.step === 'stores' && e.status === 'pending'));
      return null;
    },
    lanternState: async () => { order.push('8:lantern'); return opts.lantern || { running: false, pid: 0 }; },
  };
  return { deps, order, logs, killed, journalAtChange, journalPath, stateDir, procs };
}

async function main() {
  ok(AETHER_JOURNAL_FRESH_MS > 0, 'CONV aether freshness window is a named constant');

  /* ---- ordering: the 8 steps run in the §2.6 order ---- */
  {
    const f = fixture({ proxy: { enabled: true, server: '127.0.0.1:10808', port: 10808 }, notePort: 10808,
      tunResidue: [{ id: 'tun-1' }], awgResidue: [{ id: 'awg-1' }], ovpnResidue: undefined,
      wgState: { exists: true, known: true, protected: false } });
    /* Seed a fresh pending aether-guard entry so step 1 fires. */
    new Journal(f.journalPath, () => 1700000000000).record('aether-guard', 'restore', { firewall: 'block' });
    const c = new Converge(f.deps);
    await c.runConverge();
    const firstAt = (prefix) => f.order.findIndex((o) => o.startsWith(prefix));
    const seq = ['1:', '2:release', '3:list', '4:clear', '5:clear-awg', '6:sweep', '7:warp', '8:lantern']
      .map(firstAt);
    ok(seq.every((v) => v >= 0), 'CONV every step ran', JSON.stringify(f.order));
    ok(seq.every((v, i) => i === 0 || v > seq[i - 1]), 'CONV steps ran in the enumerated 1→8 order',
      JSON.stringify(f.order));
  }

  /* ---- step 1: fresh journal entry restored; stale never replayed ---- */
  {
    const now = 1700000000000;
    const f = fixture({ now: () => now });
    const j = new Journal(f.journalPath, () => now);
    j.record('aether-guard', 'restore', { firewall: 'block', dns: ['127.0.0.1'] });
    let restored = null;
    f.deps.restoreAetherGuard = async (pre) => { restored = pre; };
    const c = new Converge(f.deps);
    const sum = await c.runConverge();
    ok(restored && restored.firewall === 'block', 'CONV fresh aether-guard journal is restored with its snapshot');
    ok(sum.steps[0].changed === 1, 'CONV aether step reports the restore');
    const after = JSON.parse(fs.readFileSync(f.journalPath, 'utf8'));
    ok(after.entries[0].status === 'restored', 'CONV restored entry is settled in the journal');
    /* stale: written 48 h before "now" */
    const f2 = fixture({ now: () => now });
    const j2 = new Journal(f2.journalPath, () => now - 48 * 3600 * 1000);
    j2.record('aether-guard', 'restore', { firewall: 'block' });
    let restored2 = false;
    f2.deps.restoreAetherGuard = async () => { restored2 = true; };
    const c2 = new Converge(f2.deps);
    await c2.runConverge();
    ok(!restored2, 'CONV stale aether-guard journal is NEVER replayed');
    const after2 = JSON.parse(fs.readFileSync(f2.journalPath, 'utf8'));
    ok(after2.entries[0].status === 'expired', 'CONV stale entry is settled as expired');
  }

  /* ---- step 2: our stranded proxy released (journal first); foreign left byte-identical ---- */
  {
    const f = fixture({ proxy: { enabled: true, server: '127.0.0.1:10808', port: 10808 }, notePort: 10808 });
    const c = new Converge(f.deps);
    const sum = await c.runConverge();
    ok(f.order.includes('2:release-proxy'), 'CONV stranded own proxy is released');
    ok(f.journalAtChange[0] === true, 'CONV proxy pre-change state was journalled BEFORE the release');
    ok(sum.steps[1].changed === 1, 'CONV proxy step reports the release');
    const j = JSON.parse(fs.readFileSync(f.journalPath, 'utf8'));
    const e = j.entries.find((x) => x.step === 'system-proxy');
    ok(e && e.status === 'applied' && e.preState.server === '127.0.0.1:10808',
      'CONV journal holds the released proxy\u2019s pre-change state');
    /* foreign proxy: no setter note → untouched */
    const f2 = fixture({ proxy: { enabled: true, server: 'proxy.corp.example:8080', port: 8080 }, notePort: 10808 });
    const c2 = new Converge(f2.deps);
    await c2.runConverge();
    ok(!f2.order.includes('2:release-proxy'), 'CONV foreign proxy (note port mismatch) is left exactly as found');
    ok(!fs.existsSync(f2.journalPath), 'CONV foreign-proxy run wrote no journal (nothing changed)');
    /* our port but still served → not stranded */
    const f3 = fixture({ proxy: { enabled: true, server: '127.0.0.1:10808', port: 10808 },
      notePort: 10808, listening: true });
    const c3 = new Converge(f3.deps);
    await c3.runConverge();
    ok(!f3.order.includes('2:release-proxy'), 'CONV own proxy with a live listener is not stranded — kept');
  }

  /* ---- step 3: orphans — SeDebugPrivilege BEFORE kill, named by image+PID ---- */
  {
    const f = fixture({ procs: [
      { pid: 111, image: 'C:\\app\\xray\\xray.exe' },
      { pid: 222, image: 'C:\\app\\aether\\aether.exe' },
      { pid: 333, image: 'C:\\Windows\\explorer.exe' },
      { pid: process.pid, image: 'C:\\app\\xray\\xray.exe' },
    ], owned: [222] });
    /* 222 is owned by THIS host (ownedPids) — wait: make it a survivor instead */
    f.deps.ownedPids = async () => new Set();
    const c = new Converge(f.deps);
    const sum = await c.runConverge();
    const sedebugAt = f.order.indexOf('3:sedebug');
    const firstKillAt = f.order.findIndex((o) => o.startsWith('3:kill:'));
    ok(sedebugAt >= 0 && firstKillAt > sedebugAt, 'CONV SeDebugPrivilege is enabled BEFORE any orphan kill attempt',
      JSON.stringify(f.order));
    ok(f.killed.includes(111) && f.killed.includes(222), 'CONV killable orphans are killed');
    ok(!f.killed.includes(333), 'CONV non-engine processes are never touched');
    ok(!f.killed.includes(process.pid), 'CONV the host itself is never an orphan');
    ok(f.logs.some((l) => l.includes('xray.exe') && l.includes('111')), 'CONV survivors are named by image + PID in the host log');
    ok(sum.occupied.length === 0, 'CONV no occupied evidence when every kill succeeds');
  }
  /* ---- step 3: an UNKILLABLE orphan is occupied evidence, never adopted ---- */
  {
    const f = fixture({ procs: [{ pid: 555, image: 'C:\\app\\lantern\\lanternd.exe' }], unkillable: [555] });
    const c = new Converge(f.deps);
    const sum = await c.runConverge();
    ok(sum.occupied.length === 1 && sum.occupied[0].pid === 555 && /lanternd/.test(sum.occupied[0].image),
      'CONV unkillable orphan is reported as occupied evidence by image + PID');
    ok(f.logs.some((l) => /could NOT be killed/.test(l) && l.includes('555')),
      'CONV unkillable orphan is named in the log as occupied, never adopted');
    ok(sum.steps[2].changed === 0, 'CONV an unkillable orphan counts as no change');
    /* owned pids are skipped entirely */
    const f2 = fixture({ procs: [{ pid: 777, image: 'xray.exe' }], owned: [777] });
    const c2 = new Converge(f2.deps);
    await c2.runConverge();
    ok(!f2.killed.includes(777) && !f2.order.some((o) => o === '3:kill:777'),
      'CONV this host\u2019s own live children are never orphan-killed');
  }

  /* ---- steps 4/5: residue cleared, journal-before-change ---- */
  {
    const f = fixture({ tunResidue: [{ id: 'tun-x' }], awgResidue: [{ id: 'awg-dead' }],
      ovpnResidue: undefined, ovpnAdapterResidue: undefined });
    f.deps.ovpnAdapterResidue = async () => { f.order.push('5:read-ovpn'); return [{ id: 'tap-leftover' }]; };
    f.deps.clearOvpnAdapterResidue = async (item) => { f.order.push('5:clear-ovpn:' + item.id); };
    const c = new Converge(f.deps);
    const sum = await c.runConverge();
    ok(f.order.includes('4:clear:tun-x'), 'CONV stranded TUN residue is cleared');
    ok(f.journalAtChange.includes(true), 'CONV residue clears are journal-before-change');
    ok(f.order.includes('5:clear-awg:awg-dead') && f.order.includes('5:clear-ovpn:tap-leftover'),
      'CONV AWG + OpenVPN adapter residue are cleared');
    ok(sum.steps[3].changed === 1 && sum.steps[4].changed === 2, 'CONV residue steps report their changes');
  }

  /* ---- step 6: the REAL sweepOvpnResidue hook over a real %TEMP% fixture ---- */
  {
    const dir = tmpRoot();
    fs.writeFileSync(path.join(dir, 'ember-ovpn-mgmt-abc.pw'), 'x');
    fs.writeFileSync(path.join(dir, 'ember-ovpn-session.log'), 'x');
    fs.writeFileSync(path.join(dir, 'unrelated.txt'), 'x');
    const n = sweepOvpnResidue(dir);
    ok(n === 2 && !fs.existsSync(path.join(dir, 'ember-ovpn-mgmt-abc.pw')) &&
       fs.existsSync(path.join(dir, 'unrelated.txt')),
      'CONV ovpn sweep removes only the mgmt pw/log residue family');
  }

  /* ---- step 7: the REAL WarpManager.converge + WG DACL re-apply ---- */
  {
    const dir = tmpRoot();
    const store = path.join(dir, 'warp.json');
    fs.writeFileSync(store, JSON.stringify({ id: 'x' }));
    fs.writeFileSync(store + '.tmp123', 'residue');
    const secured = [];
    const wm = new WarpManager({ store,
      protector: { secureFile(p) { secured.push(p); return null; }, secureDir() { return null; },
        verifyProtected() { return { known: true, protected: true }; } },
      log: { log: () => {} } });
    const r = wm.converge();
    ok(r.swept === 1 && r.daclReapplied === true && !fs.existsSync(store + '.tmp123'),
      'CONV warp converge sweeps tmp residue and re-applies the DACL');
    /* WG store: unprotected → journalled re-apply; protected → untouched */
    const f = fixture({ wgState: { exists: true, known: true, protected: false } });
    f.deps.warpConverge = async () => ({ swept: 0, daclReapplied: false });
    const c = new Converge(f.deps);
    await c.runConverge();
    ok(f.order.includes('7:wg-secure'), 'CONV unprotected WG store gets its DACL re-applied');
    ok(f.journalAtChange.includes(true), 'CONV WG DACL re-apply is journal-before-change');
    const f2 = fixture({ wgState: { exists: true, known: true, protected: true } });
    const c2 = new Converge(f2.deps);
    await c2.runConverge();
    ok(!f2.order.includes('7:wg-secure'), 'CONV protected WG store is left alone');
  }

  /* ---- step 8: Lantern — live daemon adopted (left running), dead one only named ---- */
  {
    const f = fixture({ lantern: { running: true, pid: 999 } });
    const c = new Converge(f.deps);
    const sum = await c.runConverge();
    ok(sum.adoptedLantern === true, 'CONV live lanternd is adopted per ensure-spawn (summary flags it)');
    ok(!f.order.some((o) => o.startsWith('3:kill')), 'CONV adopted lanternd is never killed by converge');
    ok(f.logs.some((l) => /lantern/.test(l) && l.includes('999')), 'CONV adopted lanternd is named by PID');
    const f2 = fixture({ lantern: { running: false, pid: 0 } });
    const c2 = new Converge(f2.deps);
    const sum2 = await c2.runConverge();
    ok(sum2.adoptedLantern === false && f2.logs.some((l) => /left untouched/.test(l)),
      'CONV dead lanternd: divergence logged, data dir untouched (never-delete)');
  }

  /* ---- idempotence: a second run over the converged machine changes nothing ---- */
  {
    const f = fixture({ proxy: { enabled: true, server: '127.0.0.1:10808', port: 10808 }, notePort: 10808,
      procs: [{ pid: 111, image: 'xray.exe' }], tunResidue: [{ id: 'tun-1' }] });
    let proxyReleased = false;
    f.deps.releaseSystemProxy = async () => { proxyReleased = true; f.deps.readSystemProxy = async () => null; };
    let tunCleared = false;
    f.deps.clearTunResidue = async () => { tunCleared = true; f.deps.tunResidue = async () => []; };
    const c = new Converge(f.deps);
    const sum1 = await c.runConverge();
    ok(sum1.steps.reduce((a, s) => a + s.changed, 0) >= 3, 'CONV first run makes its changes');
    const journalAfter1 = fs.readFileSync(f.journalPath, 'utf8');
    const orderAfter1 = f.order.length;
    const sum2 = await c.runConverge();
    ok(sum2.steps.every((s) => s.changed === 0), 'CONV second run is a no-op (zero changes)');
    ok(fs.readFileSync(f.journalPath, 'utf8') === journalAfter1, 'CONV second run does not touch the journal');
    ok(!f.order.slice(orderAfter1).some((o) => /release|kill:|clear:/.test(o)),
      'CONV second run issues no change calls');
    /* a fully clean machine: no journal file is even created */
    const f3 = fixture({});
    const c3 = new Converge(f3.deps);
    const sum3 = await c3.runConverge();
    ok(sum3.steps.every((s) => s.changed === 0) && !fs.existsSync(f3.journalPath),
      'CONV clean-journal run is a no-op and creates no journal file');
  }

  /* ---- a failing step never strands the chain ---- */
  {
    const f = fixture({ lantern: { running: true, pid: 5 } });
    f.deps.readSystemProxy = async () => { throw new Error('registry read exploded'); };
    const c = new Converge(f.deps);
    const sum = await c.runConverge();
    ok(sum.steps[1].error && /exploded/.test(sum.steps[1].error), 'CONV failing step is recorded, not thrown');
    ok(f.order.includes('8:lantern'), 'CONV later steps still run after a step failure');
  }

  /* ---- SCAN 2050 F-06: every skip writes its OWN host-log line ---- */
  {
    /* No seams at all: all 8 steps skip, each with its own line
     * at skip time — not only the summary's '=skipped' token. */
    const dir = tmpRoot();
    const logs = [];
    const c = new Converge({ log: { log: (l) => logs.push(l) }, journalPath: path.join(dir, 'j.json'), now: () => 1700000000000 });
    const sum = await c.runConverge();
    const skipped = sum.steps.filter((s) => s.skipped);
    ok(skipped.length === 8, 'CONV F-06: a seam-less pass skips all 8 steps in the summary');
    ok(skipped.every((s) => logs.some((l) => l.includes('converge ' + s.step + ': SKIPPED'))),
      'CONV F-06: every skipped step wrote its OWN host-log line naming the step (not only the summary token)');
    ok(logs.some((l) => l.includes('aether-guard: SKIPPED') && l.includes('nothing to restore')),
      'CONV F-06: step 1 with no pending journal says "nothing to restore" — distinct from a missing seam');
    /* A pending journal entry but NO seam: the other step-1 cause. */
    const dir2 = tmpRoot();
    const jp2 = path.join(dir2, 'j.json');
    new Journal(jp2, () => 1700000000000).record('aether-guard', 'restore', { firewall: 'block' });
    const logs2 = [];
    const c2 = new Converge({ log: { log: (l) => logs2.push(l) }, journalPath: jp2, now: () => 1700000000000 });
    await c2.runConverge();
    ok(logs2.some((l) => l.includes('aether-guard: SKIPPED') && l.includes('no restoreAetherGuard seam')),
      'CONV F-06: step 1 with a pending entry but no seam names the absent seam — the two causes are distinguishable in the log');
  }

  console.log('--- converge2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
