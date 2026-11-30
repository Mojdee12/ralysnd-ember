'use strict';
/* Contract suite (2042, audit M-1/F1 — the gate 2041 never had).
 *
 * Drives the REAL shell payload shapes against the REAL Go service:
 *   L1 — raw protocol frames over the service's loopback console
 *        listener, including the negative cases (the 2041 string-stdin
 *        payload, allowlist refusal, path traversal, foreign roots).
 *   L2 — the actual renderer code (profiles.js + controllers.js loaded
 *        unmodified) with window.ember.call bridged to the same live
 *        socket: import a link, build the Xray config, connect, and
 *        prove the fake xray.exe received the config verbatim over
 *        stdin, saw EOF, and opened its SOCKS port.
 *
 * Run via run-contract-suite.sh, which builds the fixture. Exit code
 * is the gate: 0 = all green, 1 = any failure. No warn-only paths. */
const net = require('net');
const fs = require('fs');
const path = require('path');

/* Transport: the service's console mode serves the SAME protocol
 * on a loopback TCP port off Windows (serve_other.go's devAddr)
 * and on the real named pipe on Windows (serve_windows.go) —
 * connect to whichever this platform's service is actually on.
 * (2048 final CI run 5: the TCP-only client could never reach
 * the Windows console service; the fixtures were portable, the
 * transport was not.) */
const ADDR = { host: '127.0.0.1', port: 47832 };
const PIPE_PATH = '\\\\.\\pipe\\RalysndEmberService.v1';
const ROOT = process.env.CONTRACT_FIXTURE_ROOT;
const RECEIVED = process.env.CONTRACT_RECEIVED_FILE;
if (!ROOT || !RECEIVED) { console.error('CONTRACT_FIXTURE_ROOT / CONTRACT_RECEIVED_FILE unset'); process.exit(2); }

let failures = 0, count = 0;
function check(name, cond, extra) {
  count++;
  if (cond) console.log('ok ' + count + ' - ' + name);
  else { failures++; console.log('NOT OK ' + count + ' - ' + name + (extra ? ' :: ' + extra : '')); }
}

/* --- pipe client: JSON lines, id-matched, events skipped --- */
class Pipe {
  constructor() { this.buf = ''; this.nextId = 1; this.pending = new Map(); }
  async connect(deadlineMs = 15000) {
    // Bounded connect retry: the runner script starts the
    // console service and immediately runs this suite, so the
    // transport may need a moment to exist. Retry the connect
    // itself (200 ms cadence) until the deadline, then fail
    // with the last error — never a silent fall-through.
    const until = Date.now() + deadlineMs;
    let lastErr = null;
    for (;;) {
      try {
        await new Promise((resolve, reject) => {
          const sock = process.platform === 'win32'
            ? net.connect(PIPE_PATH, resolve)
            : net.connect(ADDR, resolve);
          sock.once('error', reject);
          this.sock = sock;
        });
        break;
      } catch (e) {
        lastErr = e;
        try { this.sock.destroy(); } catch {}
        if (Date.now() >= until) throw lastErr;
        await new Promise(r => setTimeout(r, 200));
      }
    }
    this.sock.setEncoding('utf8');
    this.sock.on('data', d => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
        if (!line.trim()) continue;
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg.event) continue;                       // event frame
        const p = this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); p(msg); }
      }
    });
    // Post-connect socket errors surface through call()'s own
    // timeouts (the pre-retry client rejected an already-settled
    // promise here, i.e. they were ignored); keep a handler so
    // an error event can never crash the suite runner itself.
    this.sock.on('error', () => {});
  }
  call(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('timeout: ' + method)); }, 20000);
      this.pending.set(id, msg => { clearTimeout(timer); resolve(msg); });
      this.sock.write(JSON.stringify({ v: 1, id, method, params: params || {} }) + '\n');
    });
  }
  async callOk(method, params) {
    const r = await this.call(method, params);
    if (!r.ok) throw new Error(method + ' failed: ' + (r.error || 'unknown'));
    return r.result;
  }
}

function tcpPing(port) {
  return new Promise(resolve => {
    const s = net.connect({ host: '127.0.0.1', port });
    const done = ok => { try { s.destroy(); } catch {} resolve(ok); };
    s.setTimeout(2000, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* SCAN 2048 F-6: fetch a known body THROUGH a SOCKS5 server
 * (greeting + CONNECT + relayed HTTP response), not a bare
 * TCP connect. Resolves with the full response text; rejects
 * on any protocol failure. The target is the fake xray's own
 * local HTTP server (127.0.0.1:18099, body
 * "ember-contract-ok") — the relay must really relay. */
function socksFetchBody(socksPort, targetPort) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host: '127.0.0.1', port: socksPort });
    let buf = Buffer.alloc(0);
    let stage = 0;
    const chunks = [];
    const fail = e => { try { s.destroy(); } catch {} reject(e); };
    s.setTimeout(5000, () => fail(new Error('socks fetch timeout')));
    s.on('error', fail);
    s.on('connect', () => s.write(Buffer.from([5, 1, 0])));
    s.on('data', d => {
      if (stage === 2) { chunks.push(d); return; }
      buf = Buffer.concat([buf, d]);
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[0] !== 5 || buf[1] !== 0) return fail(new Error('socks greeting refused: ' + buf[1]));
        buf = buf.slice(2);
        stage = 1;
        s.write(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, (targetPort >> 8) & 255, targetPort & 255]));
      }
      if (stage === 1) {
        if (buf.length < 4) return;
        if (buf[1] !== 0) return fail(new Error('socks CONNECT refused (rep ' + buf[1] + ')'));
        const atyp = buf[3];
        const need = atyp === 1 ? 10 : atyp === 3 ? (buf.length >= 5 ? 5 + buf[4] + 2 : -1) : atyp === 4 ? 22 : -1;
        if (need < 0 || buf.length < need) return;
        const rest = buf.slice(need);
        if (rest.length) chunks.push(rest);
        buf = Buffer.alloc(0);
        stage = 2;
        s.write('GET / HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n');
      }
    });
    s.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    s.on('close', () => { if (stage === 2) resolve(Buffer.concat(chunks).toString('utf8')); });
  });
}

async function main() {
  const pipe = new Pipe();
  await pipe.connect();
  const exe = path.join(ROOT, 'xray', 'xray.exe');

  /* ---------- L1: raw protocol ---------- */
  const hello = await pipe.call('hello', { appRoot: ROOT });
  check('L1 hello answers ok', hello.ok === true, JSON.stringify(hello));

  const status = await pipe.call('service.status', {});
  check('L1 service.status answers ok', status.ok === true && status.result && typeof status.result === 'object');

  const legacy = await pipe.call('proc.start', { name: 'legacy', exe, args: [], stdin: '{"inbounds":[]}' });
  check('L1 the 2041 string-stdin payload is refused with a clean error frame',
    legacy.ok === false && /unmarshal|stdin/i.test(String(legacy.error || '')), JSON.stringify(legacy));
  const alive = await pipe.call('service.status', {});
  check('L1 service survives the malformed payload', alive.ok === true);

  const notEngine = await pipe.call('proc.start', { name: 'nope', exe: path.join(ROOT, 'xray', 'notanengine.exe'), args: [] });
  check('L1 non-allowlisted exe refused', notEngine.ok === false && /not an Ember engine|not allowed|allowlist/i.test(String(notEngine.error || '')), JSON.stringify(notEngine));

  // W6: the traversal check must isolate CONFINEMENT — an allowlisted name
  // (xray.exe) that canonicalises OUTSIDE the root. A non-allowlisted name
  // would be refused by the allowlist and prove nothing about confinement.
  fs.mkdirSync(path.join(ROOT, '..', 'contract-outside'), { recursive: true });
  const travExe = path.join(ROOT, 'xray', '..', '..', 'contract-outside', 'xray.exe');
  const traversal = await pipe.call('proc.start', { name: 'trav', exe: travExe, args: [] });
  check('L1 traversal (allowlisted name, outside root) refused', traversal.ok === false, JSON.stringify(traversal));
  check('L1 traversal refusal cites confinement, not the allowlist',
    /outside (the app root|every registered app folder)/i.test(String(traversal.error || '')), String(traversal.error || ''));

  const foreign = path.join('/tmp', 'contract-foreign-root');
  await pipe.call('hello', { appRoot: foreign });
  const foreignStart = await pipe.call('proc.start', { name: 'frn', exe: path.join(foreign, 'xray.exe'), args: [] });
  check('L1 hello cannot register a foreign root (B-S1 lock)', foreignStart.ok === false, JSON.stringify(foreignStart));

  const closeGhost = await pipe.call('proc.close-stdin', { name: 'never-started' });
  check('L1 proc.close-stdin on unknown name errors cleanly', closeGhost.ok === false, JSON.stringify(closeGhost));

  const wgGhost = await pipe.call('wg.state', { name: 'ghost' });
  check('L1 wg.state answers for an absent tunnel (no fake state, no crash)',
    wgGhost.ok === true && wgGhost.result && typeof wgGhost.result.state === 'string', JSON.stringify(wgGhost));

  const unknown = await pipe.call('nope.nope', {});
  check('L1 unknown method refused', unknown.ok === false && /unknown method/i.test(String(unknown.error || '')), JSON.stringify(unknown));

  /* FIX-ADV B1/L2: the UR state machine is on the wire — ur.status
   * always carries the state word; in this untagged fixture build
   * (no ur_sdk) ur.connect refuses honestly and synchronously
   * rather than faking an async success; malformed ur.countries
   * params surface the params error, not a misleading key error. */
  const urStatus = await pipe.call('ur.status', {});
  check('L1 ur.status carries the B1 state machine word',
    urStatus.ok === true && urStatus.result && urStatus.result.state === 'idle' &&
    urStatus.result.available === false, JSON.stringify(urStatus));
  const urConnect = await pipe.call('ur.connect', { apiKey: 'urn_fixture' });
  check('L1 ur.connect without the SDK refuses honestly (no fake connection)',
    urConnect.ok === false && /not compiled into this service build/i.test(String(urConnect.error || '')), JSON.stringify(urConnect));
  const urCountriesBad = await pipe.call('ur.countries', { apiKey: 123 });
  check('L1 ur.countries malformed params surface the params error (L2)',
    urCountriesBad.ok === false && !/needs an API key/i.test(String(urCountriesBad.error || '')), JSON.stringify(urCountriesBad));

  /* ---------- L2: the real renderer code ---------- */
  const calls = [];
  const rawCall = pipe.callOk.bind(pipe);
  global.window = {
    __appRoot: ROOT,
    __emberSettings: { emberwarpEngine: 'usque' },
    ember: {
      call: async (method, params) => { calls.push({ method, params }); return rawCall(method, params); },
      tcpPing: async (host, port) => ({ ok: await tcpPing(port) }),
      onEvent: () => {},
      meta: async () => ({ version: '2.2.0' }),
    },
  };
  const rendererDir = path.join(__dirname, '..', 'renderer');
  // Cross-file lexical collision lock: the renderer scripts share ONE
  // global lexical scope in the browser, so a top-level const/let
  // declared in two files is a load-time SyntaxError that per-file
  // node --check cannot see (this exact defect — DNS_PRESETS declared
  // in both profiles.js and app.js — blanked the whole UI in the
  // Phase-3 fidelity run). Compile-only over the concatenation.
  try {
    new (require('vm').Script)(['controllers.js', 'profiles.js', 'app.js']
      .map(f => fs.readFileSync(path.join(rendererDir, f), 'utf8')).join('\n'));
    check('L2 renderer scripts compile together (no cross-file identifier collisions)', true);
  } catch (e) {
    check('L2 renderer scripts compile together (no cross-file identifier collisions)', false, String(e.message || e));
  }
  eval(fs.readFileSync(path.join(rendererDir, 'profiles.js'), 'utf8').replace(/\r\n/g, '\n'));
  eval(fs.readFileSync(path.join(rendererDir, 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
  const EP = global.window.EmberProfiles;
  const EC = global.window.EmberControllers;
  check('L2 renderer modules load', !!EP && !!EC && !!EC.controllers.v2ray);

  const link = 'vless://11111111-2222-3333-4444-555555555555@example.invalid:443' +
    '?encryption=none&security=tls&sni=example.invalid#ContractTest';
  const profile = EP.parseLink(link);
  check('L2 parseLink(vless) yields a profile', !!profile && profile.protocol === 'vless', JSON.stringify(profile));
  const config = EP.buildXrayConfig(profile, { socksPort: 10808 });
  const configText = JSON.stringify(config, null, 1);
  check('L2 buildXrayConfig yields SOCKS 10808 + vless outbound',
    config.inbounds.some(i => i.port === 10808 && i.protocol === 'socks') &&
    config.outbounds.some(o => o.protocol === 'vless'));

  calls.length = 0;
  await EC.controllers.v2ray.start([], configText);
  check('L2 real ProcEngine.start reaches Connected against the real service',
    EC.engineState.get('v2ray') === 'Connected', 'state=' + EC.engineState.get('v2ray'));

  const startCall = calls.find(c => c.method === 'proc.start');
  check('L2 proc.start carried stdin as boolean true (never config text)',
    !!startCall && startCall.params.stdin === true, JSON.stringify(startCall && startCall.params));
  const writeCalls = calls.filter(c => c.method === 'proc.write');
  const closeCalls = calls.filter(c => c.method === 'proc.close-stdin');
  check('L2 config fed via proc.write lines then proc.close-stdin exactly once',
    writeCalls.length === configText.split('\n').length && closeCalls.length === 1,
    'writes=' + writeCalls.length + ' closes=' + closeCalls.length);

  await sleep(300);
  const received = fs.existsSync(RECEIVED) ? fs.readFileSync(RECEIVED, 'utf8') : '';
  check('L2 fake xray received the config verbatim over stdin (EOF reached)',
    received.replace(/\r\n/g, '\n').replace(/\n$/, '') === configText.replace(/\n$/, ''), 'received ' + received.length + ' bytes');

  /* F-6: the SOCKS evidence is a real relayed fetch of the
   * target's known body THROUGH the fake xray's SOCKS5 —
   * a connect-only ping against an accept-and-close fake
   * was the pre-fix fiction. */
  let socksBody = '', socksErr = null;
  try { socksBody = await socksFetchBody(10808, 18099); } catch (e) { socksErr = e; }
  check('L2 SOCKS port 10808 relays a fetch of the known body (ember-contract-ok) from the local target',
    !socksErr && socksBody.includes('ember-contract-ok'),
    socksErr ? String(socksErr.message || socksErr) : 'body=' + JSON.stringify(socksBody.slice(0, 120)));

  const tunState = await pipe.callOk('tun.state', {}).catch(() => null);
  check('L2 tun.state reports the bridge session up after connect',
    !!tunState && (tunState.up === true || tunState.state === 'up' || (Array.isArray(tunState.sessions) && tunState.sessions.some(s => s.up || s.state === 'up'))),
    JSON.stringify(tunState));

  await EC.controllers.v2ray.stop();
  let stopped = false;
  for (let i = 0; i < 15 && !stopped; i++) {
    const st = await pipe.callOk('proc.state', { name: 'xray' }).catch(() => null);
    if (st && st.running === false) stopped = true; else await sleep(400);
  }
  check('L2 stop() leaves the child not running', stopped);

  // C4 locks: the word 'Disconnected' must never satisfy a liveness test.
  check('L2 isConnectedWord uses exact equality (Disconnected is not Connected)',
    typeof EC.isConnectedWord === 'function' &&
    EC.isConnectedWord('Disconnected') === false && EC.isConnectedWord('Connected') === true &&
    EC.isConnectedWord(' disconnected ') === false);
  EC.engineState.set('warp', 'Disconnected');
  check('L2 EngineState.anyLive is false when the only live-ish word is Disconnected',
    EC.engineState.anyLive() === false);
  EC.engineState.set('warp', 'Idle');

  const wgConf = '[Interface]\nPrivateKey = AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\nAddress = 10.0.0.2/32\n' +
    '[Peer]\nPublicKey = BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=\nEndpoint = 127.0.0.1:51820\nAllowedIPs = 0.0.0.0/0\n';
  let wgError = null;
  try { await EC.controllers.wireguard.start(wgConf); } catch (e) { wgError = e; }
  check('L2 WireGuard start on a host without the tunnel tooling fails honestly (never Connected)',
    !!wgError && EC.engineState.get('wireguard') !== 'Connected',
    wgError ? String(wgError.message || wgError) : 'no error thrown');

  /* ---------- G-2 (BUILD 2049, delta2049-lantern.md): the Lantern leg ----------
   * The radiance daemon's GET /vpn/status answers a BARE JSON
   * STRING ("connected") — the shape the pre-2049 shell parser
   * could not read, which painted Failed over a live tunnel on
   * the owner's PC. The service side of this boundary is locked
   * by the service's own Go tests (the h2c transport + body
   * passthrough); here the leg locks (a) the real service's
   * honest refusal when no daemon is running — it never
   * fabricates a status — and (b) the REAL shell parser
   * (LanternEngine) driven through the service's exact result
   * shape ({status, body} with body the already-decoded JSON
   * value, as json.RawMessage delivers it) against a fake
   * daemon answering the radiance-true bare string. A full
   * pipe-level leg would need a fake lanternd.exe inside the
   * service's own module (the service authenticates the pipe
   * server's PID + image against the daemon it spawned, and
   * go-winio is unavailable to this runner's stdlib fakes) —
   * that fixture belongs to the service workstream. */
  const lanNoDaemon = await pipe.call('lantern.call', { method: 'GET', path: '/vpn/status' });
  check('G-2 L1 lantern.call with no daemon running refuses honestly (no fabricated status)',
    lanNoDaemon.ok === false && /not running|only on Windows|did not appear|not.*running/i.test(String(lanNoDaemon.error || '')),
    JSON.stringify(lanNoDaemon));

  let daemonWord = 'disconnected';
  const origCall = global.window.ember.call;
  global.window.ember.prepareLanternData = async () => ({ ok: true, dataDir: ROOT });
  global.window.ember.call = async (method, params) => {
    if (method === 'lantern.state') return { running: true };
    if (method === 'lantern.call') {
      if (params.path === '/vpn/status') return { status: 200, body: daemonWord };
      if (params.path === '/vpn/connect') { daemonWord = 'connected'; return { status: 200, body: {} }; }
      if (params.path === '/vpn/disconnect') { daemonWord = 'disconnected'; return { status: 200, body: {} }; }
      return { status: 200, body: {} };
    }
    return origCall(method, params);
  };
  const lan = EC.controllers.lantern;
  lan.pollPauseMs = 25;
  await lan.connect();
  check('G-2 L2 the real LanternEngine resolves Connected from the bare-string status (radiance-true shape)',
    EC.engineState.get('lantern') === 'Connected' && lan.running === true,
    'state=' + EC.engineState.get('lantern'));
  await lan.disconnect();
  check('G-2 L2 disconnect resolves Idle when the daemon reports the bare string "disconnected"',
    EC.engineState.get('lantern') === 'Idle' && lan.running === false,
    'state=' + EC.engineState.get('lantern'));
  global.window.ember.call = origCall;

  console.log('---');
  console.log(count + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
}

main().catch(e => { console.error('SUITE ERROR:', e); process.exit(1); });
