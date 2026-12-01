'use strict';
/* BUILD 2050 (B-UR, R-28) — the URnetwork vendor-CLI face lock.
 *
 * Drives electron/host/ur-manager.js with fake proc / exchange /
 * fetch seams and proves the migration maps §2.9a cannot-break
 * checklist item by item:
 *   A. the status shape (2049's fields, verbatim) + the honest
 *      unavailable shape when the CLI binary is absent — and
 *      connect/countries refuse rather than fake anything;
 *   B. connect is ASYNCHRONOUS (returns 'connecting' at once)
 *      and Connected is painted ONLY after a through-SOCKS
 *      fetch passes — never on spawn, never on `listening`;
 *   C. the spawn argv is MLM's exact client shape with
 *      PROVIDING pinned off by construction (no provide flag
 *      exists in the argv) and the account key appears in NO
 *      argv and NO log line;
 *   D. the JWT lifecycle: exchanged once, cached in memory,
 *      the account file written once per JWT under the
 *      protected store, invalidated on a logged-out exit;
 *   E. failure honesty: proof timeout fails (tile stopped),
 *      a tile exit classifies (refused / logged out / no
 *      account), a mid-session death is reconciled by status,
 *      and a disconnect's generation bump wins over an
 *      in-flight attempt;
 *   F. countries: the one-shot runs in the api dir under the
 *      account lock, the payload is filtered to countries
 *      with providers and sorted, the -out file is consumed
 *      and deleted, and the no-key/no-account refusal is
 *      2049's wording;
 *   G. unit pins: jwtExpiryMs / readableError / keyHash.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

let checks = 0, failures = 0;
function ok(cond, label, extra) {
  checks++;
  if (cond) console.log('  ok ' + checks + ' - ' + label);
  else { failures++; console.log('  NOT OK ' + checks + ' - ' + label + (extra ? ' :: ' + extra : '')); }
}

const electronDir = path.join(__dirname, '..');
const { UrManager, SOCKS_PORT, HTTP_PORT, keyHash, jwtExpiryMs, readableError } =
  require(path.join(electronDir, 'host', 'ur-manager'));

const API_KEY = 'urn_fixture_key_0123456789abcdef';
function fakeJwt(expSec) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ exp: expSec, sub: 'client-fixture' }) + '.sig';
}
const JWT = fakeJwt(Math.floor(Date.now() / 1000) + 3600);

class FakeProc {
  constructor() { this.starts = []; this.states = new Map(); this.hook = null; this.onStart = null; this.stops = []; }
  addLineHook(fn) { this.hook = fn; }
  async start(opts) {
    this.starts.push(opts);
    const st = { name: opts.name, running: true, pid: 5000 + this.starts.length, exitCode: null, exited: false, startedAtMs: Date.now() };
    this.states.set(opts.name, st);
    if (this.onStart) this.onStart(opts, st);
    return { name: st.name, running: true, pid: st.pid, exitCode: null, exited: false, startedAtMs: st.startedAtMs };
  }
  state(name) {
    return this.states.get(name) || { name, running: false, pid: null, exitCode: null, exited: false, startedAtMs: 0 };
  }
  async stop(name) {
    this.stops.push(name);
    const st = this.states.get(name);
    if (st && st.running) { st.running = false; st.exited = true; st.exitCode = 0; }
    return this.state(name);
  }
  async write() { return null; }
  async closeStdin() { return null; }
  exit(name, code) { const st = this.states.get(name); if (st) { st.running = false; st.exited = true; st.exitCode = code; } }
  line(name, text) { if (this.hook) this.hook(name, 'stdout', text); }
}

function makeMgr(over) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-ur2050-'));
  const install = path.join(tmp, 'install');
  fs.mkdirSync(path.join(install, 'urnetwork'), { recursive: true });
  const exePath = path.join(install, 'urnetwork', 'urnetwork.exe');
  if (!over || !over.noBinary) fs.writeFileSync(exePath, 'MZ-fixture');
  const logLines = [];
  const protectorCalls = [];
  const proc = new FakeProc();
  const deps = {
    corePaths: { path: (k) => (k === 'urnetwork' ? exePath : null), exeName: () => 'urnetwork.exe' },
    log: { log: (l) => logLines.push(String(l)) },
    proc,
    protector: {
      secureDir: (d) => { protectorCalls.push(['dir', d]); return null; },
      secureFile: (f) => { protectorCalls.push(['file', f]); return null; },
      verifyProtected: () => ({ known: true, protected: true }),
    },
    stateRoot: path.join(tmp, 'state'),
    exchange: (over && over.exchange) || (async () => JWT),
    fetch: (over && over.fetch) || (async () => true),
    connectTimeoutMs: (over && over.connectTimeoutMs) || 4000,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 10))),
    osImpl: { release: () => '10.0.22631' },
  };
  const mgr = new UrManager(deps);
  return { mgr, proc, tmp, logLines, protectorCalls, exePath, stateRoot: deps.stateRoot };
}

async function waitFor(fn, label, budgetMs) {
  const end = Date.now() + (budgetMs || 8000);
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('waitFor timed out: ' + label);
    await new Promise((r) => setTimeout(r, 15));
  }
}

/* The CLI prints `listening` only after it is spawned (and the
 * manager resets the flag inside the spawn section), so the
 * line is fed once the tile start has actually landed. */
async function waitSpawned(proc) {
  await waitFor(() => (proc.starts.some((s) => s.name === 'ur-tile') ? true : null), 'tile spawned');
}
async function feedListening(proc) {
  await waitSpawned(proc);
  proc.line('ur-tile', '[ur] listening on 127.0.0.1:20890');
}

async function main() {
  console.log('A. status shape + the unavailable honesty path');
  {
    const { mgr } = makeMgr();
    const st = mgr.status();
    ok(st.available === true && st.connected === false && st.tunneled === false && st.state === 'idle' && !('reason' in st),
      'A: binary present + idle → available, the 2049 field set, no reason');
    ok(SOCKS_PORT === 20890 && HTTP_PORT === 20891, 'A: the fronts are exactly 127.0.0.1:20890 / 20891 (the only UR ports)');
  }
  {
    const { mgr, proc } = makeMgr({ noBinary: true });
    const st = mgr.status();
    ok(st.available === false && /urnetwork\.exe/.test(st.reason || '') && st.connected === false && st.state === 'idle',
      'A: binary absent → available:false with the reason naming the missing core');
    let threw = null;
    try { await mgr.connect({ apiKey: API_KEY }); } catch (e) { threw = e; }
    ok(!!threw && threw.message === 'ur: ' + st.reason, 'A: connect refuses with the same reason — never a fake success');
    ok(proc.starts.length === 0, 'A: no spawn was attempted while unavailable');
    threw = null;
    try { await mgr.countries({ apiKey: API_KEY }); } catch (e) { threw = e; }
    ok(!!threw && /urnetwork\.exe/.test(threw.message), 'A: countries refuses with the reason instead of faking an empty list');
    threw = null;
    try { await mgr.connect({}); } catch (e) { threw = e; }
    ok(!!threw && /needs the account API key/.test(threw.message), 'A: connect without a key refuses by name');
  }

  console.log('B/C/D. connect: async word, proof gating, argv shape, JWT lifecycle');
  {
    let exchanges = 0;
    const { mgr, proc, logLines, protectorCalls, stateRoot } = makeMgr({
      exchange: async () => { exchanges++; return JWT; },
      fetch: async () => true,
    });
    const word = await mgr.connect({ apiKey: API_KEY });
    ok(word.state === 'connecting' && word.connected === false,
      'B: connect returns the CONNECTING word at once (asynchronous, FIX-ADV B1) — the outcome arrives via status');
    /* The fronts are not up yet: even with the spawn done, no
     * Connected exists before `listening` + a proven fetch. */
    await feedListening(proc);
    const st = await waitFor(() => { const s = mgr.status(); return s.state === 'connected' ? s : null; }, 'connected after proof');
    ok(st.connected === true && st.tunneled === true,
      'B: after listening + a passing through-SOCKS fetch, status is Connected with tunneled:true (the §2.9a definition)');
    const spawn = proc.starts.find((s) => s.name === 'ur-tile');
    ok(!!spawn, 'C: the tile was spawned through proc-manager');
    const tileDir = path.join(stateRoot, 'tile');
    const accountFile = path.join(stateRoot, 'account', 'jwt');
    const wantArgs = ['-state', tileDir, '-account', accountFile,
      '-socks', '127.0.0.1:20890', '-http', '127.0.0.1:20891',
      '-memory', '64', '-desc', 'Ralysnd Ember · Windows 11', '-control'];
    ok(JSON.stringify(spawn.args) === JSON.stringify(wantArgs),
      'C: the tile argv is the exact client shape (-state/-account/-socks 20890/-http 20891/-memory 64/-desc/-control)', JSON.stringify(spawn.args));
    ok(!spawn.args.some((a) => /provide/i.test(a)) && spawn.stdin === true && spawn.workDir === tileDir,
      'C: PROVIDING is pinned off by construction — no provide flag exists in the argv; stdin is the control channel; cwd is the tile dir');
    ok(!spawn.args.join(' ').includes(API_KEY) && !logLines.join('\n').includes(API_KEY)
      && !spawn.args.join(' ').includes(JWT) && !logLines.join('\n').includes(JWT),
      'C: neither the API key nor the JWT appears in any argv or any log line');
    ok(fs.readFileSync(accountFile, 'utf8') === JWT, 'D: the account file holds exactly the exchanged JWT');
    ok(protectorCalls.some(([k, p]) => k === 'file' && p === accountFile + '.tmp')
      && protectorCalls.some(([k, p]) => k === 'dir' && p === path.join(stateRoot, 'account')),
      'D: the account file is written via a protected tmp + atomic rename, and its dir is protected (DACL discipline)');
    ok(exchanges === 1, 'D: exactly one exchange for the first connect');
    await mgr.disconnect();
    const word2 = await mgr.connect({ apiKey: API_KEY });
    ok(word2.state === 'connecting' && exchanges === 1,
      'D: a second connect reuses the in-memory JWT — no re-exchange (each exchange mints a new client)');
    await feedListening(proc);
    await waitFor(() => (mgr.status().state === 'connected' ? true : null), 'second connect proven');
    ok(protectorCalls.filter(([k, p]) => k === 'file' && p === accountFile + '.tmp').length === 1,
      'D: the account file is rewritten only when the JWT changes');
    await mgr.disconnect();
    const after = mgr.status();
    ok(after.state === 'idle' && after.connected === false, 'E: disconnect returns to idle at once');
  }

  console.log('E. failure honesty');
  {
    /* Proof never passes → timeout failure, tile stopped. */
    const { mgr, proc } = makeMgr({ fetch: async () => false, connectTimeoutMs: 1200 });
    await mgr.connect({ apiKey: API_KEY });
    await feedListening(proc);
    const st = await waitFor(() => { const s = mgr.status(); return s.state === 'failed' ? s : null; }, 'proof timeout failure', 10000);
    ok(/timed out/.test(st.lastError || '') && st.connected === false,
      'E: listening alone NEVER paints Connected — with no proven fetch the attempt fails as a timeout');
    ok(proc.stops.includes('ur-tile'), 'E: the timed-out tile is stopped');
  }
  {
    /* Refused exit classifies with the core's own reason.
     * (Wide proof window: the exit lands in milliseconds and
     * classifies at once — the window only needs to never be
     * the thing that fires, even on a loaded runner.) */
    const { mgr, proc } = makeMgr({ connectTimeoutMs: 30000 });
    await mgr.connect({ apiKey: API_KEY });
    await waitSpawned(proc);
    proc.line('ur-tile', '[ur] ev {"t":"refused","why":"client_limit_reached"}');
    proc.exit('ur-tile', 3);
    const st = await waitFor(() => { const s = mgr.status(); return s.state === 'failed' ? s : null; }, 'refused classification');
    ok(/refused the session/.test(st.lastError || ''), 'E: exit 3 paints failed with the refusal classification', st.lastError);
  }
  {
    /* Logged-out exit invalidates the cached JWT. */
    let exchanges = 0;
    const { mgr, proc } = makeMgr({ exchange: async () => { exchanges++; return JWT; }, connectTimeoutMs: 30000 });
    await mgr.connect({ apiKey: API_KEY });
    await waitSpawned(proc);
    proc.exit('ur-tile', 4);
    await waitFor(() => (mgr.status().state === 'failed' ? true : null), 'logged-out failure');
    await mgr.connect({ apiKey: API_KEY });
    ok(exchanges === 2, 'E: a logged-out exit (4) invalidates the JWT cache — the next connect re-exchanges');
    await mgr.disconnect();
  }
  {
    /* Mid-session death is reconciled by status polling. */
    const { mgr, proc } = makeMgr({});
    await mgr.connect({ apiKey: API_KEY });
    await feedListening(proc);
    await waitFor(() => (mgr.status().state === 'connected' ? true : null), 'connected before death');
    proc.line('ur-tile', '[ur] error network unreachable');
    proc.exit('ur-tile', 1);
    const st = mgr.status();
    ok(st.state === 'failed' && st.connected === false && /network unreachable/.test(st.lastError || ''),
      'E: a tile that dies mid-session is painted failed with its last error — never left Connected');
  }
  {
    /* Disconnect wins over an in-flight attempt. */
    const { mgr, proc } = makeMgr({ fetch: async () => false, connectTimeoutMs: 1500 });
    await mgr.connect({ apiKey: API_KEY });
    await feedListening(proc);
    await mgr.disconnect();
    await new Promise((r) => setTimeout(r, 2200)); // outlive the attempt's own timeout
    const st = mgr.status();
    ok(st.state === 'idle' && st.connected === false,
      'E: the disconnect generation bump wins — the superseded attempt publishes neither failure nor Connected');
  }

  console.log('F. countries — the one-shot discipline');
  {
    const { mgr, proc, stateRoot } = makeMgr({});
    const fixture = { locations: [
      { location_type: 'city', location_id: 'city-1', country_code: 'de', name: 'Berlin', provider_count: 99 },
      { location_type: 'country', location_id: 'loc-nl', country_code: 'nl', name: 'Netherlands', provider_count: 5 },
      { location_type: 'country', location_id: 'loc-de', country_code: 'de', name: 'Germany', provider_count: 40 },
      { location_type: 'country', location_id: 'loc-xx', country_code: 'xx', name: 'Nowhere', provider_count: 0 },
    ] };
    proc.onStart = (opts) => {
      if (opts.name !== 'ur-api') return;
      const out = opts.args[opts.args.indexOf('-out') + 1];
      fs.writeFileSync(out, JSON.stringify(fixture));
      proc.exit('ur-api', 0);
    };
    const list = await mgr.countries({ apiKey: API_KEY });
    ok(JSON.stringify(list) === JSON.stringify([{ id: 'loc-de', name: 'Germany' }, { id: 'loc-nl', name: 'Netherlands' }]),
      'F: countries are filtered to country rows with providers and sorted most-providers-first, in the [{id, name}] shape', JSON.stringify(list));
    const apiSpawn = proc.starts.find((s) => s.name === 'ur-api');
    ok(!!apiSpawn && apiSpawn.args[1] === path.join(stateRoot, 'api') && apiSpawn.workDir === path.join(stateRoot, 'api')
      && apiSpawn.args.includes('-api') && apiSpawn.args.includes('locations'),
      'F: the one-shot runs in the SEPARATE api state dir (never two cores on the tile folder)');
    ok(!fs.existsSync(path.join(stateRoot, 'api', 'answer-locations.json')), 'F: the -out answer file is consumed and deleted');
    ok(!apiSpawn.args.join(' ').includes(API_KEY), 'F: the API key is not in the one-shot argv either');
  }
  {
    const { mgr } = makeMgr({});
    let threw = null;
    try { await mgr.countries({}); } catch (e) { threw = e; }
    ok(!!threw && threw.message === 'ur.countries needs an API key before the first connect (the location list comes from the account API)',
      'F: no key + no account file → 2049\'s refusal wording, verbatim');
  }

  console.log('G. unit pins');
  {
    ok(jwtExpiryMs(JWT) === JSON.parse(Buffer.from(JWT.split('.')[1], 'base64url').toString('utf8')).exp * 1000,
      'G: jwtExpiryMs reads the exp claim');
    ok(jwtExpiryMs('not-a-jwt') === 0 && jwtExpiryMs('') === 0, 'G: an unparseable token yields 0 (the conservative-TTL path)');
    ok(/device limit/.test(readableError('client_limit_reached')), 'G: readableError maps the vendor client_limit vocabulary');
    ok(readableError('some plain core sentence') === 'some plain core sentence', 'G: readableError passes plain sentences through verbatim');
    ok(keyHash(API_KEY) !== keyHash(API_KEY + 'x') && !keyHash(API_KEY).includes(API_KEY),
      'G: keyHash is a one-way hash — the cache key never carries the key');
    ok(new UrManager({}).status().available === false, 'G: a manager with no deps at all still answers the honest unavailable shape');
  }

  console.log('--- ur2050: ' + checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
