'use strict';
/* BUILD 2057 (W-UR) — regression locks for the bansos-analysis
 * findings in electron/host/ur-manager.js:
 *   H-2  JWT fail-open on DACL error → fail-CLOSED: a failing
 *        secureDir/secureFile seam makes connect refuse and
 *        no JWT lands at the final account path;
 *   M-5  the SOCKS5 proof consumed only 2 bytes of the
 *        CONNECT reply → the FULL reply is buffered/parsed
 *        before the TLS handoff (reply delivered in 1-byte
 *        chunks still proves; a fragmented refusal fails);
 *   M-6  account-file write error inside runConnect left the
 *        attempt in `connecting` forever → it routes to
 *        failAttempt with the error surfaced;
 *   M-7  race on the shared fixed account-alt.jwt → per-lookup
 *        unique alt paths: two concurrent lookups for
 *        different accounts each use their OWN JWT;
 *   M-8  disconnect swallowed a core-stop error and reported
 *        idle → a failed stop surfaces and the face does NOT
 *        report idle; a retry after the stop recovers;
 *   L-4  status could pair state:'connected' with
 *        connected:false when proc.state throws → the state
 *        word falls to the same fail-safe side as the boolean.
 * Same harness style as ur2050-stub-test.cjs (fake proc /
 * exchange / fetch seams; the M-5 leg uses a REAL loopback
 * SOCKS+TLS server because the defect lives on the wire). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const tls = require('tls');
const { execFileSync } = require('child_process');

let checks = 0, failures = 0;
function ok(cond, label, extra) {
  checks++;
  if (cond) console.log('  ok ' + checks + ' - ' + label);
  else { failures++; console.log('  NOT OK ' + checks + ' - ' + label + (extra ? ' :: ' + extra : '')); }
}

const electronDir = path.join(__dirname, '..');
const { UrManager, SOCKS_PORT, keyHash, fetchThroughSocks } =
  require(path.join(electronDir, 'host', 'ur-manager'));

const API_KEY = 'urn_fixture_key_0123456789abcdef';
function fakeJwt(sub) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return b64({ alg: 'none', typ: 'JWT' }) + '.' +
    b64({ exp: Math.floor(Date.now() / 1000) + 3600, sub: String(sub || 'client-fixture') }) + '.sig';
}
const JWT = fakeJwt();

class FakeProc {
  constructor() { this.starts = []; this.states = new Map(); this.hook = null; this.onStart = null; this.stops = []; this.stopThrows = false; }
  addLineHook(fn) { this.hook = fn; }
  async start(opts) {
    this.starts.push(opts);
    const st = { name: opts.name, running: true, pid: 6000 + this.starts.length, exitCode: null, exited: false, startedAtMs: Date.now() };
    this.states.set(opts.name, st);
    if (this.onStart) this.onStart(opts, st);
    return { name: st.name, running: true, pid: st.pid, exitCode: null, exited: false, startedAtMs: st.startedAtMs };
  }
  state(name) {
    return this.states.get(name) || { name, running: false, pid: null, exitCode: null, exited: false, startedAtMs: 0 };
  }
  async stop(name) {
    this.stops.push(name);
    if (this.stopThrows) throw new Error('fixture: proc stop exploded');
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
  over = over || {};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-ur2057-'));
  const install = path.join(tmp, 'install');
  fs.mkdirSync(path.join(install, 'urnetwork'), { recursive: true });
  const exePath = path.join(install, 'urnetwork', 'urnetwork.exe');
  fs.writeFileSync(exePath, 'MZ-fixture');
  const logLines = [];
  const proc = new FakeProc();
  const deps = {
    corePaths: { path: (k) => (k === 'urnetwork' ? exePath : null), exeName: () => 'urnetwork.exe' },
    log: { log: (l) => logLines.push(String(l)) },
    proc,
    protector: over.protector || {
      secureDir: () => null,
      secureFile: () => null,
      verifyProtected: () => ({ known: true, protected: true }),
    },
    stateRoot: path.join(tmp, 'state'),
    exchange: over.exchange || (async () => JWT),
    fetch: over.fetch || (async () => true),
    connectTimeoutMs: over.connectTimeoutMs || 4000,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    osImpl: { release: () => '10.0.22631' },
  };
  if (over.fsImpl) deps.fsImpl = over.fsImpl;
  const mgr = new UrManager(deps);
  return { mgr, proc, tmp, logLines, stateRoot: deps.stateRoot };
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
async function feedListening(proc) {
  await waitFor(() => (proc.starts.some((s) => s.name === 'ur-tile') ? true : null), 'tile spawned');
  proc.line('ur-tile', '[ur] listening on 127.0.0.1:20890');
}

/* ---------- M-5 wire fixture: a loopback SOCKS5 front that
 * answers with a byte-by-byte fragmented CONNECT reply and
 * then terminates TLS itself (test CA injected through the
 * tls.connect seam, because fetchThroughSocks pins
 * rejectUnauthorized:true — as it must). ---------- */
function makeCerts(dir) {
  const run = (args) => execFileSync('openssl', args, { stdio: 'pipe' });
  run(['req', '-x509', '-newkey', 'rsa:2048', '-keyout', path.join(dir, 'ca.key'),
    '-out', path.join(dir, 'ca.crt'), '-days', '2', '-nodes', '-subj', '/CN=ur2057-test-ca']);
  run(['req', '-newkey', 'rsa:2048', '-keyout', path.join(dir, 'srv.key'),
    '-out', path.join(dir, 'srv.csr'), '-nodes', '-subj', '/CN=proof.local']);
  fs.writeFileSync(path.join(dir, 'ext.cnf'), 'subjectAltName=DNS:proof.local\n');
  run(['x509', '-req', '-in', path.join(dir, 'srv.csr'), '-CA', path.join(dir, 'ca.crt'),
    '-CAkey', path.join(dir, 'ca.key'), '-CAcreateserial', '-out', path.join(dir, 'srv.crt'),
    '-days', '2', '-extfile', path.join(dir, 'ext.cnf')]);
  return {
    ca: fs.readFileSync(path.join(dir, 'ca.crt')),
    key: fs.readFileSync(path.join(dir, 'srv.key')),
    cert: fs.readFileSync(path.join(dir, 'srv.crt')),
  };
}

function startFragmentedSocks(certs, repCode) {
  return new Promise((resolveServer) => {
    const server = net.createServer((conn) => {
      let stage = 0;
      let buf = Buffer.alloc(0);
      conn.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (stage === 0) {
          if (buf.length < 3) return;
          buf = Buffer.alloc(0);
          stage = 1;
          /* the greeting reply, itself in 1-byte chunks */
          conn.write(Buffer.from([5]));
          setTimeout(() => conn.write(Buffer.from([0])), 10);
          return;
        }
        if (stage === 1) {
          /* CONNECT: VER CMD RSV ATYP LEN HOST PORT */
          if (buf.length < 5) return;
          const total = 5 + buf[4] + 2;
          if (buf.length < total) return;
          stage = 2;
          const reply = Buffer.from([5, repCode, 0, 1, 127, 0, 0, 1, 0x1f, 0x90]);
          let i = 0;
          const drip = () => {
            /* BUILD 2057 integration (coordinator): the TLS
             * wrap below must happen in the SAME tick as the
             * final reply byte's write — the earlier shape
             * wrapped one drip-tick (15 ms) later, and a fast
             * client could fire its ClientHello into that
             * window, where this fixture's own raw 'data'
             * handler ate it and the handshake deadlocked
             * (the lock then failed on quiet machines while
             * passing on busy ones). Fixture race only;
             * ur-manager.js is not involved. */
            if (i < reply.length) { conn.write(reply.slice(i, i + 1)); i++; if (i < reply.length) { setTimeout(drip, 15); return; } }
            if (repCode !== 0) return; // a refusal: no TLS follows
            const secure = new tls.TLSSocket(conn, {
              isServer: true,
              secureContext: tls.createSecureContext({ key: certs.key, cert: certs.cert }),
            });
            secure.on('data', (c) => {
              if (c.toString('latin1').includes('GET ')) {
                secure.end('HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
              }
            });
            secure.on('error', () => {});
          };
          drip();
        }
      });
      conn.on('error', () => {});
    });
    server.listen(SOCKS_PORT, '127.0.0.1', () => resolveServer(server));
  });
}

async function main() {
  console.log('H-2. DACL failure is fail-CLOSED');
  {
    const prot = {
      secureDir: () => new Error('fixture DACL dir failure'),
      secureFile: () => null,
      verifyProtected: () => ({ known: true, protected: true }),
    };
    const { mgr, proc, stateRoot } = makeMgr({ protector: prot });
    await mgr.connect({ apiKey: API_KEY });
    const st = await waitFor(() => { const s = mgr.status(); return s.state === 'failed' ? s : null; }, 'H-2 secureDir failure surfaces');
    ok(/fixture DACL dir failure/.test(st.lastError || ''), 'H-2: secureDir failure fails the connect attempt with the error surfaced', st.lastError);
    ok(mgr.dirsReady === false, 'H-2: dirsReady stays false when secureDir fails');
    ok(!fs.existsSync(path.join(stateRoot, 'account', 'jwt')), 'H-2: no JWT lands at the final account path');
    ok(proc.starts.length === 0, 'H-2: no core was spawned');
  }
  {
    const prot = {
      secureDir: () => null,
      secureFile: () => new Error('fixture DACL file failure'),
      verifyProtected: () => ({ known: true, protected: true }),
    };
    const { mgr, stateRoot } = makeMgr({ protector: prot });
    await mgr.connect({ apiKey: API_KEY });
    const st = await waitFor(() => { const s = mgr.status(); return s.state === 'failed' ? s : null; }, 'H-2 secureFile failure surfaces');
    ok(/fixture DACL file failure/.test(st.lastError || ''), 'H-2: secureFile failure fails the connect attempt with the error surfaced', st.lastError);
    ok(!fs.existsSync(path.join(stateRoot, 'account', 'jwt')), 'H-2: the unprotected staging file is never renamed into the account file');
    ok(!fs.existsSync(path.join(stateRoot, 'account', 'jwt.tmp')), 'H-2: the unprotected staging file is removed, not left behind');
  }

  console.log('M-5. fragmented CONNECT reply still proves');
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-ur2057-tls-'));
    const certs = makeCerts(dir);
    const origConnect = tls.connect;
    tls.connect = (opts, cb) => origConnect(Object.assign({}, opts, { ca: certs.ca }), cb);
    try {
      const server = await startFragmentedSocks(certs, 0);
      const proven = await fetchThroughSocks('proof.local', '/generate_204', 9000);
      ok(proven === true, 'M-5: CONNECT reply delivered in 1-byte chunks → the TLS handoff is clean and the proof succeeds');
      await new Promise((r) => server.close(r));
      const server2 = await startFragmentedSocks(certs, 5);
      const refused = await fetchThroughSocks('proof.local', '/generate_204', 9000);
      ok(refused === false, 'M-5: a fragmented REFUSAL reply (REP=5) is parsed as a refusal — the proof fails, no garbage reaches TLS');
      await new Promise((r) => server2.close(r));
    } finally {
      tls.connect = origConnect;
    }
  }

  console.log('M-6. account-file write failure fails the attempt');
  {
    const fsImpl = Object.assign({}, fs, {
      writeFileSync: (p, ...rest) => {
        if (String(p).endsWith('jwt.tmp')) throw new Error('fixture disk full');
        return fs.writeFileSync(p, ...rest);
      },
    });
    const { mgr } = makeMgr({ fsImpl });
    await mgr.connect({ apiKey: API_KEY });
    const st = await waitFor(() => { const s = mgr.status(); return s.state === 'failed' ? s : null; }, 'M-6 write failure fails the attempt');
    ok(/fixture disk full/.test(st.lastError || ''), 'M-6: the write error is surfaced as the attempt failure — never an eternal `connecting`', st.lastError);
    ok(st.connected === false, 'M-6: the failed attempt is not connected');
  }

  console.log('M-7. concurrent alt-account lookups never share a JWT file');
  {
    const KEY_A = 'urn_fixture_key_AAAAAAAAAAAAAAAA';
    const KEY_B = 'urn_fixture_key_BBBBBBBBBBBBBBBB';
    const jwtA = fakeJwt('account-a');
    const jwtB = fakeJwt('account-b');
    const { mgr, proc, stateRoot } = makeMgr({
      exchange: async (k) => (k === KEY_A ? jwtA : jwtB),
    });
    /* A live session belonging to a THIRD account forces both
     * lookups down the alt-file path. */
    mgr.state = 'connected';
    mgr.tileSpawned = true;
    mgr.sessionKeyHash = keyHash('urn_fixture_key_LIVESESSION');
    const fixture = { locations: [
      { location_type: 'country', location_id: 'loc-de', country_code: 'de', name: 'Germany', provider_count: 40 },
    ] };
    const used = [];
    proc.onStart = (opts) => {
      if (opts.name !== 'ur-api') return;
      const account = opts.args[opts.args.indexOf('-account') + 1];
      used.push({ account, jwt: fs.readFileSync(account, 'utf8') });
      const out = opts.args[opts.args.indexOf('-out') + 1];
      fs.writeFileSync(out, JSON.stringify(fixture));
      proc.exit('ur-api', 0);
    };
    const [listA, listB] = await Promise.all([mgr.countries({ apiKey: KEY_A }), mgr.countries({ apiKey: KEY_B })]);
    ok(listA.length === 1 && listB.length === 1, 'M-7: both concurrent lookups answered');
    ok(used.length === 2, 'M-7: both lookups ran the one-shot core');
    const jwts = used.map((u) => u.jwt).sort();
    ok(jwts[0] === [jwtA, jwtB].sort()[0] && jwts[1] === [jwtA, jwtB].sort()[1],
      'M-7: each lookup ran with its OWN account JWT — no cross-account use', JSON.stringify(jwts));
    ok(used[0].account !== used[1].account, 'M-7: the two lookups used DIFFERENT alt paths');
    ok(!used.some((u) => path.basename(u.account) === 'account-alt.jwt'), 'M-7: the old shared fixed alt path is gone');
    const leftovers = fs.readdirSync(path.join(stateRoot, 'api')).filter((f) => f.startsWith('account-alt'));
    ok(leftovers.length === 0, 'M-7: both alt files were cleaned up — neither lookup deleted the other\'s file mid-flight', leftovers.join(','));
  }

  console.log('M-8. disconnect honesty on core-stop failure');
  {
    const { mgr, proc } = makeMgr({});
    await mgr.connect({ apiKey: API_KEY });
    await feedListening(proc);
    await waitFor(() => (mgr.status().state === 'connected' ? true : null), 'M-8 setup: connected');
    proc.stopThrows = true;
    const st = await mgr.disconnect();
    ok(st.state !== 'idle', 'M-8: a failed core stop does NOT report idle/disconnected', st.state);
    ok(st.state === 'failed' && /could not stop/.test(st.lastError || '') && /proc stop exploded/.test(st.lastError || ''),
      'M-8: the stop failure is surfaced as the face state + error', st.lastError);
    ok(mgr.tileSpawned === true, 'M-8: tileSpawned stays set — the possibly-live core is still tracked for a retry');
    proc.stopThrows = false;
    const st2 = await mgr.disconnect();
    ok(st2.state === 'idle' && mgr.tileSpawned === false, 'M-8: a retry disconnect with a working stop returns to idle and clears the flag');
  }

  console.log('L-4. status self-consistency when proc.state throws');
  {
    const { mgr, proc } = makeMgr({});
    mgr.state = 'connected';
    mgr.proofPassed = true;
    mgr.tileSpawned = true;
    proc.state = () => { throw new Error('fixture proc state unavailable'); };
    const st = mgr.status();
    ok(st.connected === false, 'L-4: the boolean falls to the safe side (false) when the tile state cannot be read');
    ok(st.state !== 'connected', 'L-4: the state word falls to the SAME side — never state:connected beside connected:false', st.state);
    ok(st.state === 'failed' && st.tunneled === false, 'L-4: the reported shape is failed + untunneled, self-consistent');
  }

  console.log('--- repair2057-ur: ' + checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
