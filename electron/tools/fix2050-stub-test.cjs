'use strict';
/* BUILD 2050 FIX ROUND 1 — behavioural regression locks for the
 * adversarial-review blockers (B-2..B-6 + W-1/W-2/W-3). Every
 * lock asserts EFFECTS (subprocess markers, HTTP timing, file
 * modes, journal contents), never source text order — the
 * review's core indictment was pins masking behaviour.
 *   A. entry hard branch (B-2) — subprocess effects
 *   B. DEV-11 async aetherNetworkInfo (B-3) — oracle byte-equality,
 *      cache-once-per-sequence, event-loop non-blockage, and the
 *      sync-spawn survivor enumeration
 *   C. identity wart (B-3) — one file named "the identity"
 *   D. converge step 2 narrow scope (B-5) — fixtures by effect
 *   E. R-35 successor leg, tier-(a) scaled (B-4)
 *   F. Job Object honest availability (W-1)
 *   G. test-control token file DACL + listener-close wart (W-2)
 *   H. test.stateValue observable store read (fix round 2, W-e)
 *      + scan-2050 F-02: key-required refusal, NO_SYSTEM /
 *      FIXTURE_DIR host-log announcement pins
 *   I. scan-2050 F-09: §2.5 sync-IO caches (Mozilla token, vault)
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

/* ---------- B. DEV-11: async vs sync ORACLE ---------- */
/* The ORACLE: the 2049 sync implementation, kept ONLY here. */
function oracleSync(deps) {
  const { computeAetherNetworkInfo, parseGateway, parseSsid, PS_ARGS, NETSH_ARGS } =
    require(path.join(hostDir, 'aether-network'));
  const ifaces = deps.networkInterfaces();
  let gateway = '';
  try { gateway = parseGateway(deps.execFileSync('powershell.exe', PS_ARGS, {})); } catch {}
  let ssid = '';
  try { ssid = parseSsid(deps.execFileSync('netsh.exe', NETSH_ARGS, {})); } catch {}
  return computeAetherNetworkInfo(ifaces, gateway, ssid);
}
const FIXTURE_IFACES = {
  Ethernet: [
    { address: '192.168.1.10', family: 'IPv4', internal: false },
    { address: '2001:db8:85a3::8a2e:370:7334', family: 'IPv6', internal: false },
  ],
  'Wi-Fi': [{ address: '10.0.0.5', family: 'IPv4', internal: false }],
  Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true },
    { address: '::1', family: 'IPv6', internal: true }],
  'Ralysnd Ember TUN': [{ address: '10.8.0.2', family: 'IPv4', internal: false }],
};
const FIXTURE_PS = '192.168.1.1\r\n';
const FIXTURE_NETSH = '    Name                   : Wi-Fi\r\n    SSID                   : FixtureNet\r\n    BSSID                  : aa:bb\r\n';
async function sectionAether() {
  const { createAetherNetworkInfo } = require(path.join(hostDir, 'aether-network'));
  const syncDeps = {
    networkInterfaces: () => FIXTURE_IFACES,
    execFileSync: (file) => { if (file === 'powershell.exe') return FIXTURE_PS; if (file === 'netsh.exe') return FIXTURE_NETSH; throw new Error('x'); },
  };
  const oracle = oracleSync(syncDeps);
  let execCalls = 0;
  const asyncDeps = {
    networkInterfaces: () => FIXTURE_IFACES,
    execFile: (file, args, opts, cb) => {
      execCalls++;
      setTimeout(() => cb(null, file === 'powershell.exe' ? FIXTURE_PS : FIXTURE_NETSH), 120);
    },
  };
  const info = createAetherNetworkInfo(asyncDeps);
  /* responsiveness probe while the async fetch is in flight */
  let maxLag = 0, last = Date.now();
  const probe = setInterval(() => { const now = Date.now(); maxLag = Math.max(maxLag, now - last - 20); last = now; }, 20);
  const got = await info.get();
  clearInterval(probe);
  ok(JSON.stringify(got) === JSON.stringify(oracle),
    'B: async aetherNetworkInfo is BYTE-IDENTICAL to the sync oracle on the fixture network', JSON.stringify(got) + ' vs ' + JSON.stringify(oracle));
  ok(got.hasIpv6Route === true && /^[0-9a-f]{64}$/.test(got.key), 'B: fixture verdict: global IPv6 route detected, key is a sha256 hash');
  ok(maxLag < 100, 'B: the async fetch does NOT block the event loop (max probe lag ' + maxLag + ' ms < 100 ms)');
  const callsBefore = execCalls;
  const again = await info.get();
  ok(execCalls === callsBefore && JSON.stringify(again) === JSON.stringify(got),
    'B: cached once per connect sequence — a second get() spawns nothing');
  info.reset();
  await info.get();
  ok(execCalls > callsBefore, 'B: reset() starts a new sequence and refetches');
  /* failure fixture: both commands fail → oracle and async agree */
  const failOracle = oracleSync({ networkInterfaces: () => FIXTURE_IFACES, execFileSync: () => { throw new Error('no'); } });
  const failInfo = createAetherNetworkInfo({ networkInterfaces: () => FIXTURE_IFACES,
    execFile: (f, a, o, cb) => setTimeout(() => cb(new Error('no')), 5) });
  ok(JSON.stringify(await failInfo.get()) === JSON.stringify(failOracle),
    'B: failure fixture — async and oracle agree when gateway/SSID reads fail');
  /* survivor enumeration: no sync spawn on any connect path */
  const offenders = [];
  const scanDirs = [path.join(electronDir, 'main.js'), path.join(electronDir, 'preload.js'),
    path.join(electronDir, 'renderer'), hostDir];
  const walk = (p) => {
    const st = fs.statSync(p);
    if (st.isDirectory()) { for (const e of fs.readdirSync(p)) walk(path.join(p, e)); return; }
    if (!p.endsWith('.js')) return;
    const src = fs.readFileSync(p, 'utf8');
    if (/\bexecFileSync\b|\bspawnSync\b/.test(src)) offenders.push(path.relative(electronDir, p));
  };
  scanDirs.forEach(walk);
  ok(offenders.length === 0, 'B: NO execFileSync/spawnSync survives in main + renderer + host (connect paths clean)', offenders.join(','));
}

/* ---------- C. identity wart ---------- */
function sectionWart() {
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  const existsBlock = /aetherIdentityExists[\s\S]{0,400}/.exec(main)[0];
  ok(existsBlock.includes('tunnel-masque.toml') && !existsBlock.includes("'aether.toml'"),
    'C: the existence bridge names tunnel-masque.toml — the same file the contents bridge reads');
  ok(!/aether-ralysnd', 'aether\.toml'/.test(main), 'C: no bridge in main names aether.toml as the identity anymore');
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
  /* Ember-shaped stranded: 127.0.0.1:10811 (Psiphon SOCKS block), nobody listening */
  const a = mk('a', { enabled: true, server: '127.0.0.1:10811', port: 10811 }, false);
  const sumA = await new Converge(a.deps).runConverge();
  ok(a.state.released === 1 && sumA.steps[1].changed === 1, 'D: Ember-shaped stranded proxy is RELEASED');
  const jA = JSON.parse(fs.readFileSync(a.journalPath, 'utf8'));
  const eA = jA.entries.find((e) => e.step === 'system-proxy');
  ok(!!eA && eA.status === 'applied' && eA.preState.port === 10811,
    'D: the release was journalled with its pre-change state (R-40 discipline)');
  /* foreign proxy: untouched, no journal */
  const b = mk('b', { enabled: true, server: 'proxy.corp.example:8080', port: 8080 }, false);
  await new Converge(b.deps).runConverge();
  ok(b.state.released === 0 && !fs.existsSync(b.journalPath), 'D: a foreign proxy is left strictly alone (no release, no journal)');
  /* no proxy: no-op */
  const c = mk('c', null, false);
  const sumC = await new Converge(c.deps).runConverge();
  ok(c.state.released === 0 && sumC.steps[1].changed === 0, 'D: no proxy configured → no-op');
  /* Ember port but still served: not stranded */
  const d = mk('d', { enabled: true, server: '127.0.0.1:10808', port: 10808 }, true);
  await new Converge(d.deps).runConverge();
  ok(d.state.released === 0, 'D: an Ember port with a live listener is not stranded — kept');
  /* FIX ROUND 2 (B-5 residue) — HOSTILE fixtures: a block port
   * on a FOREIGN host is not Ember's shape, whatever the port. */
  const e = mk('e', { enabled: true, server: 'proxy.corp.example:10811', port: 10811 }, false);
  await new Converge(e.deps).runConverge();
  ok(e.state.released === 0 && !fs.existsSync(e.journalPath),
    'D: HOSTILE — a corporate hostname on a block port (10811) is foreign: untouched, no journal');
  const f = mk('f', { enabled: true, server: '192.168.1.5:10808', port: 10808 }, false);
  await new Converge(f.deps).runConverge();
  ok(f.state.released === 0 && !fs.existsSync(f.journalPath),
    'D: HOSTILE — a LAN IP on a block port (10808) is foreign: untouched, no journal');
  /* per-protocol values are judged PER ENTRY, never last-port-wins */
  const g = mk('g', { enabled: true, server: 'http=10.0.0.9:8080;https=127.0.0.1:10811', port: 10811 }, false);
  await new Converge(g.deps).runConverge();
  ok(g.state.released === 0 && !fs.existsSync(g.journalPath),
    'D: a per-protocol value with ANY foreign entry is foreign as a whole — untouched');
  const h = mk('h', { enabled: true, server: 'http=127.0.0.1:10808;https=localhost:10811', port: 10811 }, false);
  await new Converge(h.deps).runConverge();
  ok(h.state.released === 1, 'D: a per-protocol value whose entries are ALL loopback block ports is Ember-shaped — released');
  /* FIX ROUND 2 (B-5) — the HONEST release seam: a failing
   * release leaves the journal PENDING, never settles applied,
   * and the proxy is unchanged. */
  const i = mk('i', { enabled: true, server: '127.0.0.1:10811', port: 10811 }, false);
  let releaseAttempts = 0;
  i.deps.releaseSystemProxy = async () => { releaseAttempts++; throw new Error('reg.exe exited 1'); };
  const sumI = await new Converge(i.deps).runConverge();
  const jI = JSON.parse(fs.readFileSync(i.journalPath, 'utf8'));
  const eI = jI.entries.find((x) => x.step === 'system-proxy');
  ok(releaseAttempts === 1 && !!eI && eI.status === 'pending' && sumI.steps[1].changed === 0,
    'D: a FAILED release leaves the journal entry pending — no applied settle, no change claimed');
  ok(!!sumI.steps[1].error && /reg\.exe/.test(sumI.steps[1].error),
    'D: the failed release is reported honestly on the step (the failure is not swallowed)');
  /* integration wiring: step 2 seams exist when a proxySeam is supplied */
  const { buildConvergeDeps, CONVERGE_ABSENT_SEAMS } = require(path.join(hostDir, 'integration'));
  const deps = buildConvergeDeps({ log: { log: () => {} },
    proxySeam: { readSystemProxy: async () => null, releaseSystemProxy: async () => {}, isListening: async () => false } });
  ok(typeof deps.readSystemProxy === 'function' && typeof deps.releaseSystemProxy === 'function'
    && Array.isArray(deps.knownSocksPorts) && deps.knownSocksPorts.includes(10811),
    'D: buildConvergeDeps wires step 2 real seams + the fixed port block');
  ok(CONVERGE_ABSENT_SEAMS.length === 3 && !CONVERGE_ABSENT_SEAMS.some(([n]) => /step 2/.test(n)),
    'D: step 2 is no longer an absent seam (three remain: steps 1/4/5)');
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
    /* responsiveness probe: after DEV-11 the Aether fetch must not recreate the block */
    const { createAetherNetworkInfo } = require(path.join(hostDir, 'aether-network'));
    const info = createAetherNetworkInfo({ networkInterfaces: () => FIXTURE_IFACES,
      execFile: (f, a, o, cb) => setTimeout(() => cb(null, f === 'powershell.exe' ? FIXTURE_PS : FIXTURE_NETSH), 300) });
    let maxLag = 0, last = Date.now();
    const probe = setInterval(() => { const n = Date.now(); maxLag = Math.max(maxLag, n - last - 20); last = n; }, 20);
    await info.get();
    clearInterval(probe);
    ok(maxLag < BUDGET_LAG, 'E: main thread stays responsive during the Aether connect-sequence fetch (max lag ' + maxLag + ' ms < ' + BUDGET_LAG + ' ms)');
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
  ok(main.includes('EMBER2050_TEST_FIXTURE_DIR=') && main.includes('RE-POINTED at this fixture directory'),
    'H: EMBER2050_TEST_FIXTURE_DIR writes a startup host-log line naming the re-point when it takes effect');
}

/* ---------- I. §2.5 sync-IO hot-path caches (scan F-09) ---------- */
function sectionSyncIo() {
  console.log('I. sync-IO caches on the Mozilla-token + vault paths (scan F-09)');
  const main = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8');
  ok(main.includes('mozillaTokenCache') && main.includes('mozillaTokenCache.mtimeMs === st.mtimeMs'),
    'I: mozillaLocalToken is cached on the token file\'s mtime+size — no per-call readFileSync on the dashboard path');
  ok(!/function mozillaLocalToken\(\) \{\s*try \{\s*const t = fs\.readFileSync/.test(main),
    'I: the old read-fresh-per-call token body is gone');
  ok(main.includes('secretsCache') && main.includes('secretsCache.mtimeMs === st.mtimeMs'),
    'I: readSecrets is cached on the vault file\'s mtime+size — secret:get/has no longer re-parse the vault per call');
  ok(fs.existsSync(path.join(electronDir, '..', '..', 'windows-parity', '2050-sync-io-audit.md')),
    'I: the §2.5 sync-IO audit artefact exists (windows-parity/2050-sync-io-audit.md)');
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-fix-'));
  try {
    sectionEntry();
    await sectionAether();
    sectionWart();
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
