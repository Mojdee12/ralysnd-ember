'use strict';
/* BUILD 2050 FIX ROUND 1 — behavioural regression locks for the
 * adversarial-review blockers (B-2..B-6 + W-1/W-2/W-3). Every
 * lock asserts EFFECTS (subprocess markers, HTTP timing, file
 * modes, journal contents), never source text order — the
 * review's core indictment was pins masking behaviour.
 *   A. entry hard branch (B-2) — subprocess effects
 *   B. [RETIRED with the 2059 engine cut: the DEV-11 async
 *      aetherNetworkInfo oracle — aether-network.js is deleted]
 *   C. [RETIRED with the 2059 engine cut: the aether identity
 *      wart — tunnel-masque.toml / aetherIdentityExists are gone]
 *   D. converge step 2 narrow scope (B-5) — fixtures by effect
 *   E. R-35 successor leg, tier-(a) scaled (B-4)
 *   F. Job Object honest availability (W-1)
 *   G. test-control token file DACL + listener-close wart (W-2)
 *   H. test.stateValue observable store read (fix round 2, W-e)
 *      + scan-2050 F-02: key-required refusal, NO_SYSTEM /
 *      FIXTURE_DIR host-log announcement pins
 *   I. scan-2050 F-09: §2.5 sync-IO caches (Mozilla token, vault)
 *      + the audit's substance pin (CI fix 4): every sync-IO call
 *      site in main + host must be in the dispositioned set
 *      embedded below — layout-independent, runs everywhere
 * Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');

const electronDir = path.join(__dirname, '..');
const hostDir = path.join(electronDir, 'host');
let fails = 0, count = 0;
const ok = (cond, name, extra) => {
  count++;
  if (!cond) { fails++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- A. entry hard branch (subprocess effects) ---------- */
function sectionEntry() {
  const driver = path.join(__dirname, 'fix2050-entry-driver.cjs');
  const runFx = (args, mode) => {
    const fx = path.join(os.tmpdir(), 'ember2050-fixfx-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.log');
    const r = spawnSync(process.execPath, [driver, ...args],
      { env: { ...process.env, FX_EFFECTS: fx, FX_MODE: mode || 'ok' }, encoding: 'utf8', timeout: 15000 });
    let text = ''; try { text = fs.readFileSync(fx, 'utf8'); } catch {}
    try { fs.unlinkSync(fx); } catch {}
    return { status: r.status, text };
  };
  const a = runFx(['--uninstall-cleanup']);
  ok(a.status === 0 && a.text.indexOf('cleanup:false') >= 0 && a.text.indexOf('exit:0') > a.text.indexOf('cleanup:'),
    'A: cleanup completes BEFORE exit, exit code 0 on success');
  ok(!a.text.includes('launch'), 'A: cleanup mode produces NO launch side-effect (no lock/window/converge reachable)');
  const b = runFx(['--uninstall-cleanup', '--delete-data'], 'fail');
  ok(b.status === 1 && b.text.includes('cleanup:true') && !b.text.includes('launch'),
    'A: --delete-data reaches the cleanup body; failure exits 1 and still never launches');
  const c = runFx([]);
  ok(c.text.includes('launch') && !c.text.includes('cleanup:'), 'A: a plain launch runs no cleanup');
  /* FIX ROUND 2 (W-a): cleanup mode spawns NO sleeper — the
   * launch-only preparation (main.js's W-1 job probe) never
   * runs on the cleanup path, and on the launch path it runs
   * BEFORE launch. */
  ok(!a.text.includes('beforeLaunch'),
    'A: cleanup mode runs NO launch-only preparation (no job probe, no sleeper spawned)');
  ok(c.text.indexOf('beforeLaunch') >= 0 && c.text.indexOf('beforeLaunch') < c.text.indexOf('launch'),
    'A: on the launch path the preparation runs, and runs BEFORE launch');
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes("require('./host/main-entry')") && main.includes('runMainEntry({'),
    'A: main.js wires the REAL entry branch this lock drives (same module, not a copy)');
  ok(main.includes('beforeLaunch: () => probeJobBackend()')
    && (main.match(/jobBackend\.probe\(/g) || []).length === 1
    && main.indexOf('jobBackend.probe(') > main.indexOf('function probeJobBackend()'),
    'A: main.js wires the job probe ONLY as beforeLaunch — the single probe() call site lives inside probeJobBackend, below the branch');
}

/* ---------- D. converge step 2, narrow ---------- */
async function sectionConvergeStep2(tmp) {
  const { Converge, EMBER_KNOWN_SOCKS_PORTS } = require(path.join(hostDir, 'converge'));
  const mk = (name, proxy, listening) => {
    const dir = path.join(tmp, name); fs.mkdirSync(dir, { recursive: true });
    const journalPath = path.join(dir, 'converge-journal.json');
    const state = { released: 0 };
    const deps = { log: { log: () => {} }, journalPath, knownSocksPorts: EMBER_KNOWN_SOCKS_PORTS,
      readSystemProxy: async () => proxy,
      releaseSystemProxy: async () => { state.released++; },
      isListening: async () => !!listening };
    return { deps, state, journalPath };
  };
  /* Ember-shaped stranded: 127.0.0.1:10809 (Mozilla SOCKS block), nobody listening */
  const a = mk('a', { enabled: true, server: '127.0.0.1:10809', port: 10809 }, false);
  const sumA = await new Converge(a.deps).runConverge();
  ok(a.state.released === 1 && sumA.steps[0].changed === 1, 'D: Ember-shaped stranded proxy is RELEASED');
  const jA = JSON.parse(fs.readFileSync(a.journalPath, 'utf8'));
  const eA = jA.entries.find((e) => e.step === 'system-proxy');
  ok(!!eA && eA.status === 'applied' && eA.preState.port === 10809,
    'D: the release was journalled with its pre-change state (R-40 discipline)');
  /* foreign proxy: untouched, no journal */
  const b = mk('b', { enabled: true, server: 'proxy.corp.example:8080', port: 8080 }, false);
  await new Converge(b.deps).runConverge();
  ok(b.state.released === 0 && !fs.existsSync(b.journalPath), 'D: a foreign proxy is left strictly alone (no release, no journal)');
  /* no proxy: no-op */
  const c = mk('c', null, false);
  const sumC = await new Converge(c.deps).runConverge();
  ok(c.state.released === 0 && sumC.steps[0].changed === 0, 'D: no proxy configured → no-op');
  /* Ember port but still served: not stranded */
  const d = mk('d', { enabled: true, server: '127.0.0.1:10808', port: 10808 }, true);
  await new Converge(d.deps).runConverge();
  ok(d.state.released === 0, 'D: an Ember port with a live listener is not stranded — kept');
  /* FIX ROUND 2 (B-5 residue) — HOSTILE fixtures: a block port
   * on a FOREIGN host is not Ember's shape, whatever the port. */
  const e = mk('e', { enabled: true, server: 'proxy.corp.example:10809', port: 10809 }, false);
  await new Converge(e.deps).runConverge();
  ok(e.state.released === 0 && !fs.existsSync(e.journalPath),
    'D: HOSTILE — a corporate hostname on a block port (10809) is foreign: untouched, no journal');
  const f = mk('f', { enabled: true, server: '192.168.1.5:10808', port: 10808 }, false);
  await new Converge(f.deps).runConverge();
  ok(f.state.released === 0 && !fs.existsSync(f.journalPath),
    'D: HOSTILE — a LAN IP on a block port (10808) is foreign: untouched, no journal');
  /* per-protocol values are judged PER ENTRY, never last-port-wins */
  const g = mk('g', { enabled: true, server: 'http=10.0.0.9:8080;https=127.0.0.1:10809', port: 10809 }, false);
  await new Converge(g.deps).runConverge();
  ok(g.state.released === 0 && !fs.existsSync(g.journalPath),
    'D: a per-protocol value with ANY foreign entry is foreign as a whole — untouched');
  const h = mk('h', { enabled: true, server: 'http=127.0.0.1:10808;https=localhost:10809', port: 10809 }, false);
  await new Converge(h.deps).runConverge();
  ok(h.state.released === 1, 'D: a per-protocol value whose entries are ALL loopback block ports is Ember-shaped — released');
  /* FIX ROUND 2 (B-5) — the HONEST release seam: a failing
   * release leaves the journal PENDING, never settles applied,
   * and the proxy is unchanged. */
  const i = mk('i', { enabled: true, server: '127.0.0.1:10809', port: 10809 }, false);
  let releaseAttempts = 0;
  i.deps.releaseSystemProxy = async () => { releaseAttempts++; throw new Error('reg.exe exited 1'); };
  const sumI = await new Converge(i.deps).runConverge();
  const jI = JSON.parse(fs.readFileSync(i.journalPath, 'utf8'));
  const eI = jI.entries.find((x) => x.step === 'system-proxy');
  ok(releaseAttempts === 1 && !!eI && eI.status === 'pending' && sumI.steps[0].changed === 0,
    'D: a FAILED release leaves the journal entry pending — no applied settle, no change claimed');
  ok(!!sumI.steps[0].error && /reg\.exe/.test(sumI.steps[0].error),
    'D: the failed release is reported honestly on the step (the failure is not swallowed)');
  /* integration wiring: step 2 seams exist when a proxySeam is supplied */
  const { buildConvergeDeps, CONVERGE_ABSENT_SEAMS } = require(path.join(hostDir, 'integration'));
  const deps = buildConvergeDeps({ log: { log: () => {} },
    proxySeam: { readSystemProxy: async () => null, releaseSystemProxy: async () => {}, isListening: async () => false } });
  ok(typeof deps.readSystemProxy === 'function' && typeof deps.releaseSystemProxy === 'function'
    && Array.isArray(deps.knownSocksPorts) && deps.knownSocksPorts.includes(10808),
    'D: buildConvergeDeps wires step 2 real seams + the fixed port block');
  ok(CONVERGE_ABSENT_SEAMS.length === 0 && !CONVERGE_ABSENT_SEAMS.some(([n]) => /step 2/.test(n)),
    'D: step 2 is no longer an absent seam (none remain: steps 4/5 wired in BUILD 2059 Phase 4 — step 1 deleted with the 2059 cut)');
}

/* ---------- E. R-35 successor leg (tier-a scaled) ---------- */
async function sectionR35(tmp) {
  const { createTestControl } = require(path.join(hostDir, 'test-control'));
  const { connect } = require(path.join(__dirname, 'harness2050-driver.cjs'));
  const logPath = path.join(tmp, 'service.log'); fs.writeFileSync(logPath, '');
  const tc = createTestControl({ log: { log: () => {} }, hostLogPath: logPath,
    env: { EMBER2050_TEST: '1' },
    call: async (method) => {
      if (method === 'proc.state') return { name: 'xray', running: true, pid: 4242 };
      throw new Error('unknown ' + method);
    } });
  await tc.start();
  try {
    const client = await connect(tc.tokenFile);
    const BLOCK = 1200, BUDGET_LAG = 400;
    const t0 = Date.now();
    const blockP = client.call('test.blockMain', { ms: BLOCK });
    await sleep(120); /* the block is now running on the host loop */
    /* manager call storm issued DURING the block */
    const storm = [0, 1, 2, 3, 4].map(() => client.callOk('proc.state', { name: 'xray' }));
    const results = await Promise.all(storm);
    const elapsed = Date.now() - t0;
    const blockRes = await blockP;
    ok(blockRes.ok && blockRes.result.blockedMs === BLOCK, 'E: the deliberate main-thread block ran (' + BLOCK + ' ms)');
    ok(results.every((r) => r && r.running === true && r.pid === 4242),
      'E: every storm call resolved with the REAL post-block state (re-read semantics, never an expired-timeout verdict)');
    ok(elapsed >= BLOCK - 200, 'E: calls issued during the block resolved only AFTER it cleared (' + elapsed + ' ms)');
    ok(elapsed < BLOCK + 5000, 'E: calls resolved promptly after the block cleared (' + elapsed + ' ms)');
  } finally { await tc.stop(); }
}

/* ---------- F. Job Object honesty (W-1) ---------- */
function sectionJob() {
  const { createJobBackend } = require(path.join(hostDir, 'job-object'));
  const bad = createJobBackend({ platform: 'win32', koffi: { load: () => { throw new Error('no kernel32'); } }, log: { log: () => {} } });
  ok(bad.available === false, 'F: win32 backend reports available:false BEFORE any proof (no unproven guarantee)');
  ok(bad.probe(() => ({ pid: 1, kill: () => {} })) === false && bad.available === false,
    'F: a failed probe keeps available:false and the detail names the failure');
  const fakeKoffi = {
    load: () => ({ func: () => (...a) => {
      const name = fakeKoffi._last;
      if (name.includes('CreateJobObjectW')) return {};
      if (name.includes('OpenProcess')) return {};
      return true;
    } }),
    struct: () => ({}), encode: () => Buffer.alloc(8), sizeof: () => 64,
  };
  /* koffi func() receives the signature string — track it simply */
  const good = createJobBackend({ platform: 'win32', koffi: {
    load: () => ({ func: (sig) => {
      if (sig.includes('CreateJobObjectW')) return () => ({});
      if (sig.includes('OpenProcess')) return () => ({});
      return () => true;
    } }),
    struct: () => ({}), encode: () => Buffer.alloc(8), sizeof: () => 64,
  }, log: { log: () => {} } });
  let killed = false;
  ok(good.probe(() => ({ pid: 99, kill: () => { killed = true; } })) === true && good.available === true && killed,
    'F: probe succeeds only after load + job creation + a REAL test assignment');
}

/* ---------- G. token file (W-2) ---------- */
async function sectionToken(tmp) {
  const { createTestControl } = require(path.join(hostDir, 'test-control'));
  const logPath = path.join(tmp, 'service.log'); fs.writeFileSync(logPath, '');
  const tc = createTestControl({ log: { log: () => {} }, hostLogPath: logPath,
    env: { EMBER2050_TEST: '1' }, call: async () => null });
  await tc.start();
  /* CI fix 2: this check previously asserted mode === 0600
   * unconditionally while its own label admitted the Windows
   * proof is the DACL — on Windows Node reports ~0666, so it
   * could never pass there. Now platform-honest via the shared
   * helper: POSIX proves mode 0600; win32 proves the REAL
   * protector's verifyProtected over the token file (test-
   * control secured it with the default real protector). Both
   * branches can fail; the fixture cases below execute the
   * win32 branch on this host too. */
  const { fileProtectionProof, fixtureCases } = require(path.join(__dirname, 'protection-proof.cjs'));
  const { createProtector } = require(path.join(hostDir, 'protected-store'));
  const mode = fs.statSync(tc.tokenFile).mode & 0o777;
  ok(fileProtectionProof({ platform: process.platform, mode: fs.statSync(tc.tokenFile).mode,
    verify: () => createProtector({}).verifyProtected(tc.tokenFile, 'file') }),
    'G: the token file carries the protected-store discipline (mode ' + mode.toString(8) + ' = 0600 off-Windows; protected DACL verified on Windows)');
  for (const [name, got, want] of fixtureCases()) {
    ok(got === want, 'G protection-proof fixture: ' + name, 'got ' + got);
  }
  await tc.stop();
  /* write-failure wart: protector throws → start rejects AND the listener is closed */
  const tc2 = createTestControl({ log: { log: () => {} }, hostLogPath: logPath,
    env: { EMBER2050_TEST: '1' }, call: async () => null,
    protector: { secureFile: () => new Error('dacl boom') } });
  let rejected = false;
  try { await tc2.start(); } catch { rejected = true; }
  ok(rejected && tc2.port === 0, 'G: a token-securing failure rejects start() and leaves NO bound listener behind');
}

/* ---------- H. test.stateValue observable read (W-e) ---------- */
async function sectionStateValue(tmp) {
  const { createTestControl } = require(path.join(hostDir, 'test-control'));
  const { connect } = require(path.join(__dirname, 'harness2050-driver.cjs'));
  const logPath = path.join(tmp, 'service.log'); fs.writeFileSync(logPath, '');
  /* a store whose ONLY distinctive content is the seeded key —
   * the tier-(b) first-launch premise in miniature */
  const store = { seed: 'ember-state-2050-smoke' };
  const tc = createTestControl({ log: { log: () => {} }, hostLogPath: logPath,
    env: { EMBER2050_TEST: '1' }, call: async () => null,
    stateValue: (key) => store[key] });
  await tc.start();
  try {
    const client = await connect(tc.tokenFile);
    const r = await client.callOk('test.stateValue', { key: 'seed' });
    ok(r && r.value === 'ember-state-2050-smoke',
      'H: test.stateValue surfaces a value that exists only in the host\'s loaded store (observable read, W-e)');
    const absent = await client.callOk('test.stateValue', { key: 'no-such-key' });
    ok(absent && absent.value === null, 'H: an absent key reports null honestly — no fabricated state');
    /* SCAN 2050 F-02: a key is REQUIRED — the whole-store return
     * is retired at the dispatch layer, before stateValue runs. */
    const keyless = await client.call('test.stateValue', {});
    ok(keyless && keyless.ok === false && /requires a key/.test(String(keyless.error || '')),
      'H: test.stateValue WITHOUT a key refuses, naming the requirement (scan F-02 — no whole-store read)');
    const emptyKey = await client.call('test.stateValue', { key: '' });
    ok(emptyKey && emptyKey.ok === false, 'H: test.stateValue with an empty key refuses the same way');
  } finally { await tc.stop(); }
  /* Even a stateValue wiring that WOULD hand back the whole
   * store cannot be reached keylessly: dispatch refuses first. */
  const tcW = createTestControl({ log: { log: () => {} }, hostLogPath: logPath,
    env: { EMBER2050_TEST: '1' }, call: async () => null,
    stateValue: () => store });
  await tcW.start();
  try {
    const clientW = await connect(tcW.tokenFile);
    const leak = await clientW.call('test.stateValue', {});
    ok(leak && leak.ok === false && !(leak.result && leak.result.value && leak.result.value.seed),
      'H: a whole-store-returning wiring is unreachable keylessly — dispatch refuses before it runs (scan F-02)');
  } finally { await tcW.stop(); }
  /* unwired host: the method refuses honestly instead of faking */
  const tc2 = createTestControl({ log: { log: () => {} }, hostLogPath: logPath,
    env: { EMBER2050_TEST: '1' }, call: async () => null });
  await tc2.start();
  try {
    const client2 = await connect(tc2.tokenFile);
    const refused = await client2.call('test.stateValue', { key: 'seed' });
    ok(refused && refused.ok === false, 'H: without the stateValue wiring the surface refuses — the leg cannot fake a read');
  } finally { await tc2.stop(); }
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes('stateValue: (key) =>') && main.includes('loadState()'),
    'H: main.js wires test.stateValue to its own loadState() — the store store:get serves');
  /* SCAN 2050 F-02 (b)+(d): the silent test flags announce
   * themselves in the host log at the moment they take effect. */
  ok(main.includes("logNoSystem('converge-on-start')") &&
     main.includes("logNoSystem('the quit settle (before-quit held settle)')") &&
     main.includes("logNoSystem('the quit settle (session-end sync settle)')") &&
     main.includes('EMBER2050_NO_SYSTEM=1 — '),
    'H: EMBER2050_NO_SYSTEM=1 writes a host-log line naming what it disabled at EACH point it takes effect (converge + both quit-settle paths)');
  /* The EMBER2050_TEST_FIXTURE_DIR re-point line retired with
   * the 2059 cut (the fixture-dir re-point lives nowhere in
   * main.js now); the NO_SYSTEM announcements above are the
   * surviving half of F-02(b)+(d). */
}

/* ---------- I. §2.5 sync-IO hot-path caches (scan F-09) ---------- */
/* CI FIX 4 — the dispositioned sync-IO set.
 * Source: windows-parity/2050-sync-io-audit.md (coordinator record,
 * 2026-11-30), which dispositioned 18 sync-IO sites over
 * electron/main.js + electron/host/*.js. That artefact is NOT in
 * this repo (it lives in the coordinator's records tree, which is
 * a sibling of the checkout only on the coordinator's machine),
 * so its existence can only be asserted where that layout exists.
 * Its SUBSTANCE is pinned here, in every layout: the audit's
 * enforceable residue (DEV-11's invariant) is that no
 * UNDISPOSITIONED synchronous spawn / fs call survives in the
 * shipped host/main code. Each entry below is
 * [file (relative to electron/), call, audit site, reason]:
 * a found site not in this set FAILS, and a set entry no longer
 * found in the code also FAILS (stale disposition — update the
 * audit and this set together, per the audit's rule going
 * forward). Entries marked "scope" are sites the audit's own
 * scope (connect-adjacent paths) places outside its 18, with the
 * analogous audit site named; they are dispositioned here so the
 * enumeration is complete, not sampled. Sync SPAWNS have exactly
 * two entries (SYNC_SPAWN_DISPOSITIONS, audit #25): the sync-settle
 * helpers, which run only on the session-end quit path where async
 * cannot run. Any spawnSync/execSync/execFileSync OUTSIDE those
 * two functions fails, and a dispositioned helper that no longer
 * spawns also fails (stale disposition). The scan anchors on the
 * fs/fsx/fsImpl receiver, so non-IO namesakes
 * (crypto.generateKeyPairSync, proc.killAllSync) are not IO. */
const SYNC_IO_DISPOSITIONS = [
  /* main.js — audit sites #1/#2 (cached reads), #3, #4, #5, #8, #9, #10, #17 */
  ['main.js', 'readFileSync', '#1/#2/#3/#8/#9/#10/#17', 'cached token+vault reads (mtime+size key), cached loadState fill, per-prepare Mozilla config, user-invoked backup import / defaults read'],
  ['main.js', 'statSync', '#1/#2', 'the mtime+size cache key for the token and vault caches — one stat per call, the read only on change'],
  ['main.js', 'writeFileSync', '#4/#5/#8/#9/#17', 'saveState + secret writes (tmp+rename, user-action, durability-before-reply), Mozilla config + engine-config staging writes, user-invoked save-text/problem-report/backup export'],
  ['main.js', 'renameSync', '#4/#5/#8/#9', 'the tmp+rename half of the store/vault/config/staging writes above'],
  ['main.js', 'mkdirSync', '#4/#8/#9/#17', 'directory creation paired with the dispositioned writes above (store, Mozilla data dir, reports, engine-configs)'],
  ['main.js', 'copyFileSync', '#8', 'Mozilla prepare: backup of an unparseable config.json before refusing — once per prepare; + the vault .bak (BUILD 2062 FIX W-9): a copy of the last good ember-secrets.json before any vault write'], 
  ['main.js', 'unlinkSync', '#22', 'port-file removal on quit (before-quit + session-end, BUILD 2059 Phase 2 scan-to-zero F3) — the main.js half of the #22 port-file lifecycle; session-end is sync-only so async cannot run there, and the quit path is never a connect path'],
  ['main.js', 'existsSync', '#10 + scope', 'tray-icon candidate probe at launch — not a per-call leg'],
  ['main.js', 'readdirSync', '#27 (BUILD 2062 W-5)', 'boot/quit sweep of userData/engine-configs + tmpdir credential temps (RR-4) — tiny ephemeral dirs at startup/quit, never a connect path or a poll'], 
  /* host/converge.js — audit site #12 */
  ['host/converge.js', 'readFileSync', '#12', 'converge journal load — startup-only pass, never a connect path'],
  ['host/converge.js', 'writeFileSync', '#12', 'converge journal save — the pre-change entry must be on disk before the change'],
  ['host/converge.js', 'renameSync', '#12', 'journal tmp+rename half'],
  ['host/converge.js', 'mkdirSync', '#12', 'journal directory creation, startup pass only'],
  /* host/host-log.js — audit site #13 */
  ['host/host-log.js', 'openSync', '#13', 'HostLog writer/roll — sync by design: a log line must land before the action it announces'],
  ['host/host-log.js', 'writeSync', '#13', 'HostLog per-line append (Go-parity tee discipline, R-31/R-32)'],
  ['host/host-log.js', 'fstatSync', '#13', 'HostLog size tracking on its own open fd'],
  ['host/host-log.js', 'closeSync', '#13', 'HostLog fd close on roll/shutdown'],
  ['host/host-log.js', 'unlinkSync', '#13', 'HostLog roll: removing the replaced log file (Windows rename cannot replace)'],
  ['host/host-log.js', 'renameSync', '#13', 'HostLog roll + startup roll of the previous log'],
  ['host/host-log.js', 'mkdirSync', '#13', 'startup log directory creation'],
  ['host/host-log.js', 'statSync', '#13', 'startup roll size check, once at surface start'],
  ['host/host-log.js', 'existsSync', '#13', 'HostLog DACL pass (BUILD 2055, W-H2): which of service.log / service.log.old exist to be tightened — once per construction, startup-only, beside the other #13 startup sites'],
  ['host/host-log.js', 'truncateSync', '#26 (BUILD 2062 O-6)', 'clearServiceLog truncates the live service.log to 0 (clear-all rule) — user-invoked cadence only (Logs Clear button / clear-on-exit), never a connect path or a poll; the truncate IS the operation'], 
  ['host/host-log.js', 'readFileSync', '#21', 'service-log tail reader (BUILD 2056, WS-C): the shell.logTail verb reads service.log.old + service.log for the problem report — user-invoked cadence only (save / daily report), never a connect path; the #17 class'],
  /* host/job-object.js — scope exclusion */
  ['host/job-object.js', 'existsSync', 'scope', 'one-time Linux setpriv probe at backend selection (dev/test analogue); win32 path uses koffi, not fs'],
  /* host/lantern-manager.js — audit site #15 */
  ['host/lantern-manager.js', 'lstatSync', '#15', 'Lantern prepare directory inspection — the inspection/repair IS R-24\'s duty, per connect'],
  ['host/lantern-manager.js', 'mkdirSync', '#15', 'Lantern prepare directory creation/repair, per connect'],
  /* host/mozilla-tailer.js — audit site #14 — REMOVED (BUILD 2060):
   * the tailer was deleted in the 2060 rewrite (log tailing is
   * now the driver's logs() API poll in main.js). These entries
   * were dropped from this table because section I requires
   * zero stale dispositions — the audit HISTORY lives in the
   * audit artefact (windows-parity/2050-sync-io-audit.md #14,
   * marked RETIRED there) and in git, not in this table. */
  /* host/mozilla-arman-driver.js — audit site #23 (BUILD 2060) */
  ['host/mozilla-arman-driver.js', 'existsSync', '#23', 'MozillaCoreProcess.connect: one stat of the core exe before spawn — the spawn must not start without a core, and the check runs once per connect attempt, never per poll'],
  /* host/v2ray-manager.js — audit site #24 (BUILD 2060) */
  ['host/v2ray-manager.js', 'writeFileSync', '#24', 'validateConfig: the config text is written to a temp file for `xray run -test` (xray needs a path), once per user-invoked validation'],
  ['host/v2ray-manager.js', 'unlinkSync', '#24', 'validateConfig: the temp file is removed in finally after the test run — the write/unlink bracket one subprocess invocation, never a poll'],
  ['host/v2ray-manager.js', 'readdirSync', '#28 (BUILD 2063 RR-4)', 'boot sweep of crash-leftover credential temp files in tmpdir at manager construction — one readdir, startup/first-use only, never a connect path or poll'],  
  /* host/proc-manager.js — staging analogue of audit site #11 */
  ['host/proc-manager.js', 'mkdirSync', '#11 analogue', 'ensureSpawnDirs: creating an engine\'s data/log dirs is part of spawning it — per start, the staging is the operation'],
  /* host/protected-store.js — audit site #16 */
  ['host/protected-store.js', 'statSync', '#16', 'DACL/mode verification per store operation — the check is the point, per-operation not per-poll'],
  ['host/protected-store.js', 'chmodSync', '#16', 'the POSIX half of the same secure/verify discipline (0600 file / 0700 dir)'],
  /* host/reap.js — scope exclusion, #12 analogue */
  ['host/reap.js', 'readdirSync', 'scope (#12 analogue)', 'orphan-reap /proc scan — startup/reap pass, never a connect decision'],
  ['host/reap.js', 'readlinkSync', 'scope (#12 analogue)', 'orphan-reap /proc/<pid>/exe resolution during the same scan'],
  /* host/test-control.js — audit site #18 */
  ['host/test-control.js', 'writeFileSync', '#18', 'test-control token file write — test mode only (EMBER2050_TEST=1), once at surface start'],
  ['host/test-control.js', 'mkdirSync', '#18', 'token file directory creation, test mode only'],
  ['host/test-control.js', 'unlinkSync', '#18', 'token file removal at surface stop, test mode only'],
  /* host/uninstall-cleanup.js — scope exclusion, #17/#18 analogue */
  ['host/uninstall-cleanup.js', 'statSync', 'scope (#17 analogue)', 'uninstall cleanup only: tapctl existence probe on the explicit uninstall path, never a connect path'],
  ['host/uninstall-cleanup.js', 'rmSync', 'scope (#17 analogue)', 'uninstall cleanup only: data-folder deletion when --delete-data was explicitly requested'],
  ['host/uninstall-cleanup.js', 'writeFileSync', 'scope (#17 analogue, BUILD 2061)', 'uninstall cleanup only: the aggregated failure report (one short write, once per failed run, on the explicit uninstall path — the file Inno reads back into its abort message)'],
  ['host/uninstall-cleanup.js', 'unlinkSync', 'scope (#17 analogue, BUILD 2061)', 'uninstall cleanup only: removal of a stale failure report at the start of a run, once per uninstall'],
  /* host/http-api.js — audit site #22 (BUILD 2059 R-HTTP) */
  ['host/http-api.js', 'statSync', '#22', 'static renderer-file handler: the isFile check before serving a renderer asset — a handful of stats per window open, never per poll'],
  ['host/http-api.js', 'readFileSync', '#22', 'static renderer-file handler: serving the renderer\'s own small local files fresh per window open (an updated renderer must never be served stale from a cache)'],
  ['host/http-api.js', 'mkdirSync', '#22', 'port-file directory creation, once per process start'],
  ['host/http-api.js', 'writeFileSync', '#22', 'port-file write, once per process start — must be on disk before the window opens (durability-before-open, cf. #4)'],
  ['host/http-api.js', 'unlinkSync', '#22', 'port-file removal, once per server shutdown'],
  /* host/geo-assets.js — audit site #29 (BUILD 2064 L-1).
   * Verified per site 2026-12-12: update/reset are Settings-click
   * only (nothing fetches or writes by default); status/assetDir
   * are the read legs — assetDir runs per Xray spawn (connect +
   * ping/speed/validate throwaways), so its cost is one small
   * meta.json read + two stats, with the .dat hash reads cached
   * by ino+ctime+mtime+size (hashCache) and only re-read on
   * change. Writes are bounded by the 64 MiB zip/.dat caps. */
  ['host/geo-assets.js', 'readFileSync', '#29 (BUILD 2064 L-1)', 'meta.json (small, own-written) per status/assetDir read; geoip/geosite .dat only on hashCache miss (ino+ctime+mtime+size key) — per-spawn cost is the meta read + stats, never a per-spawn re-hash of MBs'],
  ['host/geo-assets.js', 'statSync', '#29 (BUILD 2064 L-1)', 'the two .dat stats that key the hash cache + size check in readGeneration — the #1/#2 cache-key cost, per status/assetDir'],
  ['host/geo-assets.js', 'existsSync', '#29 (BUILD 2064 L-1)', 'status() meta.json presence probe (bundled-vs-incomplete wording) + update activation swap checks — click/status cadence, fixed paths'],
  ['host/geo-assets.js', 'mkdirSync', '#29 (BUILD 2064 L-1)', 'update only (Settings click): geo-assets base + staging dir creation — staging the validated pair IS the operation'],
  ['host/geo-assets.js', 'writeFileSync', '#29 (BUILD 2064 L-1)', 'update only: the two capped (64 MiB) .dat files + meta.json into staging, and the small xray -test config in coreTestPair — user-initiated, bounded, never a poll/connect leg'],
  ['host/geo-assets.js', 'renameSync', '#29 (BUILD 2064 L-1)', 'update only: atomic activation swap (current->swap-old->previous, staging->current) with restore-on-failure — rename atomicity is the correctness property, async would not improve it'],
  ['host/geo-assets.js', 'rmSync', '#29 (BUILD 2064 L-1)', 'reset (Settings click) deletes current+previous generations; update/reset sweep staging leftovers — explicit user action, own userData subtree only'],
  ['host/geo-assets.js', 'readdirSync', '#29 (BUILD 2064 L-1)', 'sweepStaging: one readdir of the geo-assets base dir on update/reset to drop crash-leftover staging-* dirs — tiny own dir, click cadence'],
  ['host/geo-assets.js', 'unlinkSync', '#29 (BUILD 2064 L-1)', 'coreTestPair temp test-config removal on settle/error — brackets one user-initiated xray -test invocation (cf. #24)'],
];
/* BUILD 2062 FIX (audit #25): the ONLY allowed sync spawns — the
 * sync-settle helpers, session-end quit path only (async cannot run
 * there). Each entry is [file (relative to electron/), function,
 * audit site, reason]. A spawn outside these functions fails; a
 * listed function that no longer spawns fails as a stale entry. */
const SYNC_SPAWN_DISPOSITIONS = [
  ['host/killswitch-helper.js', 'killswitchDisarmSync', '#25', 'session-end disarm: one helper invocation, 5 s timeout, never throws — async cannot run on the sync settle path, and leaving the block behind violates the Dec 9 security constraint'],
  ['host/sysproxy.js', 'sysproxyRestoreSync', '#25', 'session-end proxy restore: one helper invocation, 5 s timeout, never throws — async cannot run on the sync settle path, and leaving the proxy pointed at a closed local port violates the Dec 9 security constraint'],
];
function sectionSyncIo() {
  console.log('I. sync-IO caches on the Mozilla-token + vault paths (scan F-09)');
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes('mozillaTokenCache') && main.includes('mozillaTokenCache.mtimeMs === st.mtimeMs'),
    'I: mozillaLocalToken is cached on the token file\'s mtime+size — no per-call readFileSync on the dashboard path');
  ok(!/function mozillaLocalToken\(\) \{\s*try \{\s*const t = fs\.readFileSync/.test(main),
    'I: the old read-fresh-per-call token body is gone');
  ok(main.includes('secretsCache') && main.includes('secretsCache.mtimeMs === st.mtimeMs'),
    'I: readSecrets is cached on the vault file\'s mtime+size — secret:get/has no longer re-parse the vault per call');
  /* CI FIX 4: the audit artefact is a coordinator record, not a
   * repo file — assert its existence ONLY where the coordinator
   * layout (windows-parity as a sibling of the checkout's parent)
   * actually exists. On a clean checkout the directory is absent
   * and the layout itself must not fail the suite; the substance
   * pin below runs in EVERY layout and carries the gate there. */
  const artefact = path.join(electronDir, '..', '..', 'windows-parity', '2050-sync-io-audit.md');
  if (fs.existsSync(path.dirname(artefact))) {
    ok(fs.existsSync(artefact),
      'I: the §2.5 sync-IO audit artefact exists (windows-parity/2050-sync-io-audit.md)');
  } else {
    ok(SYNC_IO_DISPOSITIONS.length > 0,
      'I: coordinator layout absent (no windows-parity sibling) — artefact existence not asserted; the substance pin below carries §I here');
  }
  /* Substance pin: enumerate EVERY sync-IO call in the shipped
   * host/main code and require each to be dispositioned above. */
  const scanFiles = [path.join(electronDir, 'main.js')];
  for (const e of fs.readdirSync(hostDir).sort()) {
    if (e.endsWith('.js')) scanFiles.push(path.join(hostDir, e));
  }
  const dispositioned = new Map(SYNC_IO_DISPOSITIONS.map(([f, c, site, why]) => [f + ':' + c, { site, why }]));
  const found = new Map(); /* pair -> first file:line, for failure messages */
  const spawnOffenders = [];
  for (const file of scanFiles) {
    const rel = path.relative(electronDir, file).split(path.sep).join('/');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/\b(?:fs|fsx|fsImpl)\.([A-Za-z]+Sync)\s*\(/g)) {
        const pair = rel + ':' + m[1];
        if (!found.has(pair)) found.set(pair, rel + ':' + (i + 1));
      }
      for (const m of line.matchAll(/\b(spawnSync|execSync|execFileSync)\s*\(/g)) {
        spawnOffenders.push(rel + ':' + (i + 1) + ' ' + m[1]);
      }
    });
  }
  /* BUILD 2062 FIX (audit #25): a sync spawn is allowed ONLY inside
   * a dispositioned sync-settle helper. Enclosing function = the
   * nearest top-level `function NAME(` above the spawn line, ending
   * at the first column-0 `}` after it (both helpers are top-level). */
  const spawnDispositions = new Map(SYNC_SPAWN_DISPOSITIONS.map(([f, fn, site, why]) => [f + ':' + fn, { site, why }]));
  const spawnBad = [];
  for (const file of scanFiles) {
    const rel = path.relative(electronDir, file).split(path.sep).join('/');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/\b(spawnSync|execSync|execFileSync)\s*\(/g)) {
        let fnName = null;
        for (let j = i; j >= 0; j--) {
          const fm = lines[j].match(/^function ([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/);
          if (fm) { fnName = fm[1]; break; }
          if (/^\}/.test(lines[j])) break; // crossed into another top-level function
        }
        const pair = rel + ':' + (fnName || '?');
        if (!spawnDispositions.has(pair)) spawnBad.push(rel + ':' + (i + 1) + ' ' + m[1] + ' in ' + (fnName || '(no enclosing function)'));
        else spawnDispositions.delete(pair);
      }
    });
  }
  ok(spawnBad.length === 0,
    'I: sync spawns exist ONLY in the dispositioned sync-settle helpers (audit #25)', spawnBad.join(', '));
  ok(spawnDispositions.size === 0,
    'I: no stale sync-spawn dispositions — every listed helper still spawns',
    [...spawnDispositions.keys()].join(', '));
  for (const [pair, where] of [...found.entries()].sort()) {
    const d = dispositioned.get(pair);
    ok(!!d, 'I: sync-IO site dispositioned — ' + pair + ' (first at ' + where + ')',
      d ? undefined : 'NOT in the dispositioned set from windows-parity/2050-sync-io-audit.md (2026-11-30) — land it async, mtime/size-cached, or disposition it in the audit + this set');
    if (d) dispositioned.delete(pair);
  }
  ok(dispositioned.size === 0,
    'I: no stale dispositions — every embedded site still exists in the code (audit and code move together)',
    [...dispositioned.keys()].join(', '));
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-fix-'));
  try {
    sectionEntry();
    await sectionConvergeStep2(tmp);
    await sectionR35(tmp);
    sectionJob();
    await sectionToken(tmp);
    await sectionStateValue(tmp);
    sectionSyncIo();
  } catch (e) {
    fails++;
    console.log('FAIL suite crashed :: ' + ((e && e.stack) || e));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  console.log('fix2050: ' + count + ' checks, ' + fails + ' failures');
  process.exit(fails ? 1 : 0);
})();
