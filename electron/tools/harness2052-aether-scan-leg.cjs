'use strict';
/* BUILD 2052 (W1b) tier-(b) leg (xiii): the Aether endpoint
 * SCAN, exercised end-to-end with the shipped face + binary.
 *
 * The owner's defect: the Windows face surfaced only a static
 * pair of endpoints — src2's endpoint scan never took effect.
 * The port (controllers.js) makes the shell drive the core's
 * prober exactly as src2 does: persisted scan mode, candidate
 * readback, lastScan persistence, pin. This leg proves the
 * scan PATH runs with the shipped code and binary:
 *   - loads the shell's real controllers.js;
 *   - the bridge stubs are REAL transports: proc.start really
 *     spawns the shipped aether.exe (register ladder first if
 *     no identity — exactly the production path), output lines
 *     feed the real controller's onOutput, tcpPing is a real
 *     TCP connect, aetherProbe is a real SOCKS5-carried HTTP
 *     probe (the main.js net:aetherProbe contract);
 *   - calls CTRLS.emberwarp.scanEndpoints() and asserts:
 *       * the prober actually RAN (candidate-ok lines and/or
 *         probe-failure lines observed — pool evidence);
 *       * a lastScan record persisted naming the endpoint the
 *         face would dial (server), with its reachable set;
 *       * on a scan failure, the failure is the scan's own
 *         (named candidates/probes), never a silent static
 *         fallback.
 *   The leg PRINTS the scanned pool size, the reachable set
 *   and the chosen endpoint for the delivery report.
 * Runner-only (win32). Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const tls = require('tls');
const { spawn } = require('child_process');

const installRoot = process.argv[2];
if (!installRoot) { console.error('usage: harness2052-aether-scan-leg.cjs <installRoot>'); process.exit(2); }
const aetherExe = path.join(installRoot, 'aether', 'aether.exe');
if (!fs.existsSync(aetherExe)) { console.error('aether scan leg: shipped aether.exe not found'); process.exit(1); }

let fails = 0;
const ok = (cond, name, extra) => {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- real transports behind the bridge ---------- */
const procs = new Map(); // name -> {child, running, exitCode}
let lineSink = null;     // (name, line) => void
function procStart(params) {
  const { name, exe, args, workDir, env } = params;
  /* Production fidelity (CI run 46701778733 conviction): the
   * real transport (host/proc-manager.js) runs ensureSpawnDirs
   * before EVERY launch — the workDir exists when the binary
   * starts. The first version of this bridge did not, so every
   * register spawn died instantly on a nonexistent cwd and the
   * ladder "exhausted" in ~2.5 s without the binary ever
   * running. Mirror the guarantee here. */
  if (workDir) { try { fs.mkdirSync(workDir, { recursive: true }); } catch {} }
  const child = spawn(exe, args || [], {
    cwd: workDir || undefined,
    env: { ...process.env, ...(env || {}) },
    windowsHide: true,
  });
  const rec = { child, running: true, exitCode: null };
  procs.set(name, rec);
  const feed = (buf) => {
    for (const line of String(buf).split(/\r?\n/)) {
      if (line && lineSink) lineSink(name, line);
    }
  };
  child.stdout.on('data', feed);
  child.stderr.on('data', feed);
  child.on('exit', (code) => { rec.running = false; rec.exitCode = code; });
  child.on('error', (e) => { rec.running = false; rec.exitCode = -1; console.log('  [proc] spawn error (' + name + '): ' + (e && e.message)); });
  return { ok: true };
}
async function svcCall(method, params) {
  if (method === 'proc.start') return procStart(params);
  if (method === 'proc.state') {
    const r = procs.get(params.name);
    return r ? { running: r.running, exitCode: r.exitCode } : { running: false, exitCode: null };
  }
  if (method === 'proc.stop') {
    const r = procs.get(params.name);
    if (r && r.running) { try { r.child.kill(); } catch {} }
    return { ok: true };
  }
  if (method === 'shell.log') { console.log('  [svc] ' + params.line); return { ok: true }; }
  return { ok: true };
}
function tcpPing(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const t = setTimeout(() => { s.destroy(); resolve({ ok: false, error: 'timeout' }); }, timeoutMs || 1500);
    s.on('connect', () => { clearTimeout(t); s.end(); resolve({ ok: true, ms: 1 }); });
    s.on('error', (e) => { clearTimeout(t); resolve({ ok: false, error: String(e.message || e) }); });
  });
}
/* SOCKS5-carried HTTP(S) request — the net:aetherProbe shape:
 * {socksPort, url, method, body, wantBody} -> {ok, status, bytes, text}. */
function aetherProbe(opts) {
  const { socksPort, url, method, body, wantBody } = opts || {};
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch { resolve({ ok: false, error: 'bad url' }); return; }
    const isTls = u.protocol === 'https:';
    const port = Number(u.port) || (isTls ? 443 : 80);
    const sock = net.connect({ host: '127.0.0.1', port: socksPort });
    let done = false;
    const fail = (e) => { if (!done) { done = true; try { sock.destroy(); } catch {} resolve({ ok: false, error: String(e && e.message || e) }); } };
    sock.setTimeout(20000, () => fail(new Error('probe timeout')));
    sock.on('error', fail);
    let stage = 0; let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[1] !== 0) return fail(new Error('socks auth refused'));
        stage = 1; buf = buf.slice(2);
        const hostBuf = Buffer.from(u.hostname);
        const req = Buffer.concat([
          Buffer.from([5, 1, 0, 3, hostBuf.length]), hostBuf,
          Buffer.from([(port >> 8) & 255, port & 255]),
        ]);
        sock.write(req);
      } else if (stage === 1) {
        if (buf.length < 10) return;
        if (buf[1] !== 0) return fail(new Error('socks connect refused ' + buf[1]));
        stage = 2;
        const headLen = 4 + (buf[3] === 3 ? 1 + buf[4] + 2 : buf[3] === 1 ? 4 + 2 : 16 + 2);
        buf = buf.slice(headLen);
        const startHttp = (stream) => {
          let resp = Buffer.alloc(0);
          stream.on('data', (c) => { resp = Buffer.concat([resp, c]); });
          stream.on('error', fail);
          stream.on('end', () => {
            if (done) return; done = true;
            const headEnd = resp.indexOf('\r\n\r\n');
            const head = resp.slice(0, headEnd < 0 ? resp.length : headEnd).toString('latin1');
            const m = /HTTP\/\d\.\d (\d+)/.exec(head);
            const bodyBuf = headEnd < 0 ? Buffer.alloc(0) : resp.slice(headEnd + 4);
            resolve({ ok: true, status: m ? Number(m[1]) : 0, bytes: bodyBuf.length, text: wantBody ? bodyBuf.toString('utf8') : undefined });
          });
          const reqHead = (method || 'GET') + ' ' + (u.pathname + u.search) + ' HTTP/1.1\r\nHost: ' + u.hostname + '\r\nConnection: close\r\n' +
            (body ? 'Content-Type: text/plain\r\nContent-Length: ' + Buffer.byteLength(body) + '\r\n' : '') + '\r\n';
          stream.write(body ? reqHead + body : reqHead);
        };
        if (isTls) {
          const t = tls.connect({ socket: sock, servername: u.hostname }, () => startHttp(t));
          t.on('error', fail);
        } else startHttp(sock);
      }
    });
    sock.on('connect', () => { sock.write(Buffer.from([5, 1, 0])); });
  });
}

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2052-scan-'));
  const storeMap = new Map();
  const seen = { candidates: new Set(), probeLines: 0, scanLines: 0, selected: '' };
  global.window = {
    __appRoot: installRoot,
    __emberSettings: {},
    ember: {
      call: svcCall,
      meta: async () => ({ userData }),
      store: {
        get: async (k) => (storeMap.has(k) ? storeMap.get(k) : null),
        set: async (k, v) => { storeMap.set(k, v); },
      },
      tcpPing,
      aetherProbe,
      fetchText: async () => ({ ok: false, error: 'leg: direct fetch not used by the scan path' }),
      aetherReadIdentity: async () => {
        try { return fs.readFileSync(path.join(userData, 'aether-ralysnd', 'tunnel-masque.toml'), 'utf8'); }
        catch { return null; }
      },
      onEvent: () => {},
    },
  };
  eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'controllers.js'), 'utf8').replace(/\r\n/g, '\n'));
  const EC = global.window.EmberControllers;
  const face = EC.controllers.emberwarp;
  ok(!!face && typeof face.scanEndpoints === 'function', 'shipped face exposes scanEndpoints() (the W1b port)');
  lineSink = (name, line) => {
    const cand = EC.aetherCandidateFromLine(line);
    if (cand) seen.candidates.add(cand);
    if (EC.aetherProbeFailureReason && EC.aetherProbeFailureReason(line)) seen.probeLines++;
    if (/hunting for a working|scanning fresh|rescanning/i.test(line)) seen.scanLines++;
    const sel = /selected (?:MASQUE gateway|WireGuard endpoint) (\S+)/i.exec(line);
    if (sel) seen.selected = sel[1];
    if (name === 'aether' || name === 'aether-register') face.onOutput(line);
  };

  let rec = null; let scanErr = null;
  try { rec = await face.scanEndpoints(); } catch (e) { scanErr = e; }
  const persisted = storeMap.get('aetherLastScan');
  console.log('aether scan leg: pool evidence — candidate-ok lines: ' + seen.candidates.size +
    ' distinct, probe-failure lines: ' + seen.probeLines + ', scan-hunt lines: ' + seen.scanLines);
  console.log('aether scan leg: reachable set: ' + JSON.stringify([...seen.candidates]));
  ok(seen.candidates.size + seen.probeLines > 0, 'the prober actually RAN (candidates probed and/or probe failures observed)',
    'no candidate or probe-failure lines from the shipped binary');
  ok(!!persisted && typeof persisted === 'object', 'a lastScan record persisted', JSON.stringify(persisted));
  if (rec) {
    console.log('aether scan leg: the face would dial: ' + rec.server + (rec.rtt ? ' (rtt ' + rec.rtt + ')' : ''));
    ok(!!rec.server, 'scan chose an endpoint (server named)', JSON.stringify(rec).slice(0, 200));
    ok(!!persisted && persisted.server === rec.server, 'persisted lastScan names the same endpoint the face would dial');
    ok(Array.isArray(rec.candidates) && rec.candidates.length > 0, 'the reachable set is recorded with the winner',
      'candidates=' + JSON.stringify(rec.candidates));
  } else {
    console.log('aether scan leg: scan failed on this runner: ' + (scanErr && scanErr.message));
    ok(!!persisted && !!persisted.failed, 'a failed scan still records its outcome (never a silent static fallback)',
      'persisted=' + JSON.stringify(persisted));
  }
  for (const [, r] of procs) { if (r.running) { try { r.child.kill(); } catch {} } }
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  console.log(fails === 0 ? 'aether scan leg: PASS' : 'aether scan leg: ' + fails + ' FAILURES');
  process.exit(fails === 0 ? 0 : 1);
})();
