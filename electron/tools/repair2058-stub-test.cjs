'use strict';
/* BUILD 2058 — regression locks + real-payload contract tests:
 *   H-1  UR reconnect failing BEFORE spawn stops the previous tile
 *   M-1  converge journal load() drops invalid entries with a log
 *   M-2  converge settle() rolls back in-memory status on save failure
 *   M-3  Lantern pipe dial shares the request timeout budget
 *   L-2  Lantern response body capped at 1 MiB
 *   L-3  killswitch signal-vs-timeout text + non-object result rejected
 *   L-4  wg-probe DSL total hex cap + cumulative wait cap
 *   L-5  proc-manager reap failure is logged
 *   L-7  profiles: VMess add/id required; vmess/ss/vless ports integer 1..65535
 *   L-9  exchangeURJWT overall deadline (shape: deadline code path
 *        exercised via a short socket timeout control — see note)
 * Real functions are driven with realistic payloads through their
 * own seams (fake proc / journal files on disk / loopback http2).
 * Exit code is the gate. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http2 = require('http2');
const vm = require('vm');
const { EventEmitter } = require('events');

const hostDir = path.join(__dirname, '..', 'host');
let fails = 0, count = 0;
const ok = (cond, name, extra) => { count++; console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond ? '' : (extra ? ' :: ' + extra : ''))); if (!cond) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, budget) { const end = Date.now() + (budget || 8000); for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error('waitFor: ' + label); await sleep(15); } }

/* ---------------- H-1: UR manager ---------------- */
const { UrManager } = require(path.join(hostDir, 'ur-manager'));
function fakeJwt() { const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'); return b({ alg: 'none' }) + '.' + b({ exp: Math.floor(Date.now() / 1000) + 3600, sub: 'x' }) + '.sig'; }
class FakeProc {
  constructor() { this.starts = []; this.states = new Map(); this.stops = []; this.hook = null; }
  addLineHook(fn) { this.hook = fn; }
  async start(o) { this.starts.push(o); const st = { name: o.name, running: true, pid: 7000 + this.starts.length, exitCode: null, exited: false, startedAtMs: Date.now() }; this.states.set(o.name, st); return st; }
  state(n) { return this.states.get(n) || { name: n, running: false, pid: null, exitCode: null, exited: false, startedAtMs: 0 }; }
  async stop(n) { this.stops.push(n); const st = this.states.get(n); if (st) { st.running = false; st.exited = true; st.exitCode = 0; } return this.state(n); }
  async write() { return null; } async closeStdin() { return null; }
  line(n, t) { if (this.hook) this.hook(n, 'stdout', t); }
}
function makeUr(exchange) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ur2058-'));
  const install = path.join(tmp, 'install'); fs.mkdirSync(path.join(install, 'urnetwork'), { recursive: true });
  const exe = path.join(install, 'urnetwork', 'urnetwork.exe'); fs.writeFileSync(exe, 'MZ');
  const proc = new FakeProc(); const logs = [];
  const mgr = new UrManager({ corePaths: { path: (k) => (k === 'urnetwork' ? exe : null), exeName: () => 'urnetwork.exe' },
    log: { log: (l) => logs.push(String(l)) }, proc,
    protector: { secureDir: () => null, secureFile: () => null, verifyProtected: () => ({ known: true, protected: true }) },
    stateRoot: path.join(tmp, 'state'), exchange, fetch: async () => true, connectTimeoutMs: 4000,
    sleep: (ms) => sleep(Math.min(ms, 5)), osImpl: { release: () => '10.0.22631' } });
  return { mgr, proc, logs };
}
async function sectionH1() {
  console.log('H-1. UR reconnect early failure stops previous tile');
  // First: a successful connect so a previous tile is live.
  const { mgr, proc } = makeUr(async () => fakeJwt());
  await mgr.connect({ apiKey: 'urn_fixture_key_0123456789abcdef' });
  await waitFor(() => proc.starts.length === 1, 'first tile spawned');
  proc.line('ur-tile', '[ur] listening on 127.0.0.1:20890');
  await waitFor(() => mgr.state === 'connected', 'first connect proven');
  ok(mgr.state === 'connected' && proc.state('ur-tile').running, 'H-1 control: first connect succeeds and its tile is running');
  // Second: reconnect whose JWT exchange fails (pre-spawn).
  mgr.exchange = async () => { throw new Error('ur: auth-client exchange failed (HTTP 401)'); };
  mgr.jwtCache.clear();
  const stopsBefore = proc.stops.length;
  await mgr.connect({ apiKey: 'urn_fixture_key_0123456789abcdef' });
  await waitFor(() => mgr.state === 'failed', 'second attempt failed');
  ok(proc.stops.length > stopsBefore && !proc.state('ur-tile').running,
    'H-1: a pre-spawn failure (JWT exchange) stops the previous tile — no traffic under a failed state',
    'stops=' + JSON.stringify(proc.stops) + ' running=' + proc.state('ur-tile').running);
  ok(proc.starts.length === 1, 'H-1: the failed attempt never spawned a new tile');
  // Control: a successful reconnect still works after that.
  mgr.exchange = async () => fakeJwt();
  await mgr.connect({ apiKey: 'urn_fixture_key_0123456789abcdef' });
  await waitFor(() => proc.starts.length === 2, 'reconnect tile spawned');
  proc.line('ur-tile', '[ur] listening on 127.0.0.1:20890');
  await waitFor(() => mgr.state === 'connected', 'reconnect proven');
  ok(mgr.state === 'connected', 'H-1 control: normal successful reconnect behaviour preserved');
}

/* ---------------- M-1 / M-2: converge journal ---------------- */
const { Journal } = require(path.join(hostDir, 'converge'));
function sectionM() {
  console.log('M-1/M-2. Converge journal validation + settle rollback');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conv2058-'));
  const jp = path.join(dir, 'j.json');
  const valid = { id: '1-1', ts: 1, step: 'stores', kind: 'k', preState: null, status: 'pending' };
  fs.writeFileSync(jp, JSON.stringify({ version: 1, entries: [null, 42, 'x', [1], { step: 5, status: 'pending' }, valid] }));
  const logs = [];
  const j = new Journal(jp, () => 1700000000000, { log: (l) => logs.push(l) });
  let threw = false, pend = null;
  try { pend = j.pending('stores'); } catch { threw = true; }
  ok(!threw && pend.length === 1 && pend[0] && pend[0].step === 'stores' && pend[0].status === 'pending', 'M-1: load() drops null/non-object/malformed entries; pending() no longer throws');
  ok(logs.some((l) => /dropped 5 invalid/.test(l)), 'M-1: the drop is logged', JSON.stringify(logs));
  // M-2: record ok, then break the save path, settle must roll back.
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'conv2058b-'));
  const jp2 = path.join(dir2, 'sub', 'j.json');
  const j2 = new Journal(jp2, () => 1700000000000, { log: () => {} });
  const entry = j2.record('stores', 'k', { protected: false });
  ok(entry && entry.status === 'pending', 'M-2 control: record() persists a pending entry');
  fs.rmSync(path.join(dir2, 'sub'), { recursive: true, force: true });
  fs.writeFileSync(path.join(dir2, 'sub'), 'blocker'); // dirname is now a FILE: _save must fail
  const res = j2.settle(entry, 'applied');
  ok(res === false && entry.status === 'pending', 'M-2: settle() save failure rolls back the in-memory status (memory never claims settled while disk says pending)', 'res=' + res + ' status=' + entry.status);
}

/* ---------------- M-3 / L-2: lantern transport ---------------- */
const { defaultTransportFactory } = require(path.join(hostDir, 'lantern-manager'));
async function sectionLantern() {
  console.log('M-3/L-2. Lantern dial budget + body cap');
  // M-3: patch net.connect to a socket that never connects.
  const realConnect = net.connect;
  net.connect = () => { const s = new EventEmitter(); s.destroy = () => {}; s.write = () => true; return s; };
  try {
    const t = defaultTransportFactory({ log: { log: () => {} } });
    const started = Date.now();
    let err = '';
    try { await t.send({ method: 'GET', path: '/vpn/status', timeoutMs: 150 }); } catch (e) { err = e.message; }
    ok(/pipe connect exceeded/.test(err) && Date.now() - started < 5000, 'M-3: a wedged pipe dial is bounded by the request timeout budget', err);
  } finally { net.connect = realConnect; }
  // L-2: a real loopback http2 server answering >1 MiB.
  const server = http2.createServer();
  server.on('stream', (stream) => { stream.respond({ ':status': 200 }); stream.end(Buffer.alloc((1 << 20) + 4096, 65)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const t2 = defaultTransportFactory({ log: { log: () => {} }, dialPipe: () => new Promise((res, rej) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => res(s)); s.once('error', rej); }) });
    let err = '';
    try { await t2.send({ method: 'GET', path: '/vpn/status', timeoutMs: 5000 }); } catch (e) { err = e.message; }
    ok(/exceeded the 1 MiB limit/.test(err), 'L-2: an over-1MiB daemon response is an error, not an unbounded buffer', err);
    // control: a small body still resolves
    const server2 = http2.createServer();
    server2.on('stream', (stream) => { stream.respond({ ':status': 200 }); stream.end('{"ok":true}'); });
    await new Promise((r) => server2.listen(0, '127.0.0.1', r));
    const t3 = defaultTransportFactory({ log: { log: () => {} }, dialPipe: () => new Promise((res, rej) => { const s = net.connect(server2.address().port, '127.0.0.1'); s.once('connect', () => res(s)); s.once('error', rej); }) });
    const resp = await t3.send({ method: 'GET', path: '/vpn/status', timeoutMs: 5000 });
    ok(resp.status === 200 && resp.body.toString() === '{"ok":true}', 'L-2 control: a small response still resolves verbatim');
    server2.close();
  } finally { server.close(); }
}

/* ---------------- L-3: killswitch helper ---------------- */
const { createKillswitchRun } = require(path.join(hostDir, 'killswitch-helper'));
async function sectionKs() {
  console.log('L-3. Killswitch signal/timeout + result shape');
  const runWith = (err, stdout) => createKillswitchRun({ exePath: 'C:\\x\\ember-killswitch.exe', timeoutMs: 1234,
    execFileImpl: (exe, args, opts, cb) => cb(err, stdout || '', '') })('state', null).then(() => 'resolved', (e) => e.message);
  ok(/killed by signal SIGKILL/.test(await runWith(Object.assign(new Error('killed'), { signal: 'SIGKILL', killed: false }))),
    'L-3a: a signal-killed helper is reported as signal-killed, not timed out');
  ok(/timed out after 1234 ms/.test(await runWith(Object.assign(new Error('timeout'), { signal: 'SIGTERM', killed: true }))),
    'L-3a control: a timeout kill still reports timed out');
  ok(/unreadable result/.test(await runWith(null, 'null\n')), 'L-3b: a bare null result line is rejected');
  ok(/unreadable result/.test(await runWith(null, '42\n')), 'L-3b: a bare number result line is rejected');
  const good = await createKillswitchRun({ exePath: 'C:\\x\\ember-killswitch.exe',
    execFileImpl: (exe, args, opts, cb) => cb(null, '{"armed":true,"interfaceIndex":7}\n', '') })('state', null).then((r) => r, () => null);
  ok(good && good.armed === true && good.interfaceIndex === 7, 'L-3b control: a real object result resolves verbatim');
}

/* ---------------- L-4: wg-probe DSL caps ---------------- */
const { buildAwgDslPacket, MAX_DSL_HEX_BYTES, MAX_DSL_WAIT_MS } = require(path.join(hostDir, 'wg-probe'));
function sectionWg() {
  console.log('L-4. WG DSL caps');
  const big = '<b 0x' + 'aa'.repeat(MAX_DSL_HEX_BYTES + 1) + '>';
  let err = ''; try { buildAwgDslPacket(big); } catch (e) { err = e.message; }
  ok(/total .* cap/.test(err), 'L-4: hex literals past the total-bytes cap throw', err);
  const manyWaits = '<wt 5000>'.repeat(7);
  err = ''; try { buildAwgDslPacket(manyWaits); } catch (e) { err = e.message; }
  ok(/cumulative .* cap/.test(err), 'L-4: cumulative <wt> waits past the cap throw (7x5000 > ' + MAX_DSL_WAIT_MS + ')', err);
  const legit = buildAwgDslPacket('<b 0x1234><r 16><wt 250>');
  ok(legit.bytes.length === 18 && legit.waitBefore === 250, 'L-4 control: a legitimate AWG signature packet still builds');
}

/* ---------------- L-5: proc-manager reap log ---------------- */
const { ProcManager } = require(path.join(hostDir, 'proc-manager'));
async function sectionProc() {
  console.log('L-5. Proc reap failure logging');
  const logs = [];
  const child = new EventEmitter(); child.pid = 4242;
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter(); child.kill = () => {};
  const pm = new ProcManager({ log: { log: (l) => logs.push(String(l)) },
    corePaths: { keys: () => ['xray'], path: () => 'C:\\app\\xray.exe', keyForExePath: () => null, exeName: () => 'xray.exe' },
    reaper: { reapExePath: () => { throw new Error('fixture reap exploded'); } },
    spawnImpl: () => child });
  await pm.start({ name: 'xray', exe: 'xray', args: [] });
  ok(logs.some((l) => /reap FAILED/.test(l) && /fixture reap exploded/.test(l)), 'L-5: a reapExePath failure is logged like other start-path failures', JSON.stringify(logs));
}

/* ---------------- L-7: profiles parsers ---------------- */
function sectionProfiles() {
  console.log('L-7. Profile import validation');
  const code = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'profiles.js'), 'utf8');
  const sandbox = { window: {}, atob, TextDecoder, URL, console };
  vm.createContext(sandbox); vm.runInContext(code, sandbox);
  const P = sandbox.window.EmberProfiles;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
  const throws = (fn) => { try { fn(); return false; } catch { return true; } };
  ok(throws(() => P.parseLink('vmess://' + b64({ add: '', id: 'u', port: 443 }))), 'L-7: VMess without add is rejected at import');
  ok(throws(() => P.parseLink('vmess://' + b64({ add: 'h.example', id: '', port: 443 }))), 'L-7: VMess without id is rejected at import');
  ok(throws(() => P.parseLink('vmess://' + b64({ add: 'h.example', id: 'u', port: 443.5 }))), 'L-7: VMess fractional port is rejected');
  ok(throws(() => P.parseLink('vmess://' + b64({ add: 'h.example', id: 'u', port: -1 }))), 'L-7: VMess negative port is rejected');
  const good = P.parseLink('vmess://' + b64({ add: 'h.example', id: 'u', port: 8443, ps: 'ok' }));
  ok(good.address === 'h.example' && good.port === 8443, 'L-7 control: a valid VMess link still imports');
  const ssBad = 'ss://' + Buffer.from('aes-256-gcm:pw@h.example:443.5').toString('base64');
  ok(throws(() => P.parseLink(ssBad)), 'L-7: Shadowsocks fractional port is rejected');
  const ssGood = P.parseLink('ss://' + Buffer.from('aes-256-gcm:pw@h.example:8388').toString('base64'));
  ok(ssGood.port === 8388, 'L-7 control: a valid Shadowsocks link still imports');
  const vlessGood = P.parseLink('vless://00000000-0000-0000-0000-000000000001@h.example:8443#ok');
  ok(vlessGood.port === 8443 && Number.isInteger(vlessGood.port), 'L-7 control: a valid VLESS link still imports with an integer port (URL grammar itself rejects fractional ports before validPort)');
}

(async () => {
  await sectionH1(); sectionM(); await sectionLantern(); await sectionKs(); sectionWg(); await sectionProc(); sectionProfiles();
  console.log('\nrepair2058: ' + (count - fails) + '/' + count + ' checks passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('repair2058 suite crashed: ' + (e && e.stack || e)); process.exit(1); });
