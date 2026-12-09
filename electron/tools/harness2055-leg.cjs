'use strict';
/* BUILD 2055 tier-(b) leg (xvii): the 2055 contracts against
 * the REAL shipped binaries on the real machine.
 *
 * BUILD 2059 Phase 2 — KEEP DECISION (recorded 2026-12-09):
 * this leg is kept AS-IS, no rewrite. It never used the
 * retired transport: it drives the core directly over raw
 * HTTP (Part 1, rawPing/rawStatus — the core's own API, not
 * a shell bridge), the kill-switch helper directly via
 * execFile (Part 2), and the packaged host's service.log file
 * directly (Part 3). There is no window.ember.call, no
 * window.ember.httpLocal re-implementation, no svcCall bridge
 * and no pipe client anywhere in it — nothing the HTTP-API
 * migration retires. The HTTP-API contract suite (T1–T18)
 * covers the shell<->host surface this leg never touched.
 * Rewriting it would only re-spell direct binary calls.
 *
 * Part 1 (WS1, real core): the shipped firefox-vpn-core.exe
 * with a FRESH data dir (no account) answers
 * POST /api/locations/ping with a whole-JSON HTTP 409 whose
 * error names the pass state ("no usable pass: …") — never an
 * NDJSON stream, never a bare failure. The streamed 200 path
 * needs a live Guardian pass and is UNTESTED off the owner's
 * PC by design (its shape is locked by the core's Go tests +
 * the tier-a stub suite against the same handler).
 *
 * Part 2 (WS3, real WFP): the staged ember-killswitch.exe
 * round-trips against the machine's real filtering engine:
 * state {armed:false} → arm with a REAL adapter index (read
 * through the host's own tun-manager adapter table — the
 * LOOPBACK adapter's index when present, so the interface
 * permit cannot cover this process's physical egress and
 * the blocked-egress proof below discriminates
 * deterministically; adversarial W8) → state {armed:true,
 * same index} → while armed, a TCP connect to a public
 * address from THIS (non-exempt) process must not complete
 * if it completed before arming → disarm (in a finally, and
 * the ps1 wrapper disarms again belt-and-braces) → state
 * {armed:false}. arm --ifindex 0 refuses with the sentinel
 * text on stderr, exit 1.
 *
 * Part 3 (WS4-live): the REAL %ProgramData% service.log the
 * packaged host wrote during this tier-(b) run carries the
 * scrubbed proc.start shape (argc=<n>) and NO host proc.start
 * line carries argument values (no ' args=' field). The DACL
 * assertions on the same files are the ps1 wrapper's (Get-Acl).
 * Runner-only (win32, elevated, post-install). Exit 0 = proof. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, execFile } = require('child_process');

const installRoot = process.argv[2];
if (!installRoot) { console.error('usage: harness2055-leg.cjs <installRoot>'); process.exit(2); }
const coreExe = path.join(installRoot, 'core', 'firefox-vpn-core.exe');
const ksExe = path.join(installRoot, 'core', 'ember-killswitch.exe');
if (!fs.existsSync(coreExe)) { console.error('2055 leg: shipped core not found at ' + coreExe); process.exit(1); }
if (!fs.existsSync(ksExe)) { console.error('2055 leg: killswitch helper not found at ' + ksExe); process.exit(1); }

let fails = 0;
const ok = (cond, name, extra) => {
  console.log((cond ? 'ok   ' : 'FAIL ') + name + (!cond && extra ? ' :: ' + extra : ''));
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tcpConnect(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    let done = false;
    const fin = (v) => { if (!done) { done = true; try { s.destroy(); } catch { /* gone */ } resolve(v); } };
    s.setTimeout(timeoutMs, () => fin(false));
    s.on('connect', () => fin(true));
    s.on('error', () => fin(false));
  });
}

function runKs(args) {
  return new Promise((resolve) => {
    execFile(ksExe, args, { timeout: 30000, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout || ''), stderr: String(stderr || ''),
      });
    });
  });
}
function ksJson(r) { try { return JSON.parse(r.stdout.trim()); } catch { return null; } }

/* ---------------- Part 1: real core, no account ---------------- */
let dataDir = '';
function localToken() {
  try { return fs.readFileSync(path.join(dataDir, 'local-api.token'), 'utf8').trim() || null; }
  catch { return null; }
}
function rawPing() {
  return new Promise((resolve) => {
    const headers = { 'content-type': 'application/json' };
    const t = localToken(); if (t) headers['x-local-token'] = t;
    const payload = JSON.stringify({ codes: ['DE'] });
    const req = http.request({
      hostname: '127.0.0.1', port: 10820, path: '/api/locations/ping', method: 'POST', headers, timeout: 20000,
    }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* non-JSON */ }
        resolve({ status: res.statusCode, contentType: String(res.headers['content-type'] || ''), json, text });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ status: 0, contentType: '', json: null, text: String(e.message || e) }));
    req.write(payload);
    req.end();
  });
}
function rawStatus() {
  return new Promise((resolve) => {
    const headers = {};
    const t = localToken(); if (t) headers['x-local-token'] = t;
    const req = http.request({
      hostname: '127.0.0.1', port: 10820, path: '/api/status', method: 'GET', headers, timeout: 5000,
    }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', () => resolve(0));
    req.end();
  });
}

(async () => {
  /* ---- Part 1 ---- */
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2055-ping-'));
  let core = spawn(coreExe, ['-app', '-data-dir', dataDir], { windowsHide: true });
  let coreOut = '';
  core.stdout.on('data', (d) => { coreOut += d; });
  core.stderr.on('data', (d) => { coreOut += d; });
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      await sleep(1000);
      if (!localToken()) continue;
      if ((await rawStatus()) === 200) up = true;
    }
    ok(up, 'P1.0: shipped core local API up (fresh data dir, no account)', 'core tail: ' + coreOut.slice(-300));
    if (up) {
      const r = await rawPing();
      ok(r.status === 409, 'P1.1: ping with no usable pass answers HTTP 409', 'status=' + r.status + ' body=' + r.text.slice(0, 200));
      ok(r.json && typeof r.json.error === 'string' && /no usable pass/.test(r.json.error),
        'P1.2: the 409 error names the pass state ("no usable pass: …")', r.text.slice(0, 200));
      ok(!/x-ndjson/.test(r.contentType), 'P1.3: the refusal is a whole JSON body, never a stream', r.contentType);
    }
  } finally {
    try { core.kill(); } catch { /* gone */ }
  }

  /* ---- Part 2 ---- */
  const st0 = await runKs(['state']);
  const st0j = ksJson(st0);
  ok(st0.code === 0 && st0j && st0j.armed === false, 'P2.0: killswitch state starts disarmed', st0.stdout + st0.stderr);

  const { defaultAdapterTable } = require(path.join(__dirname, '..', 'host', 'tun-manager.js'));
  let rows = [];
  try { rows = defaultAdapterTable()() || []; } catch (e) { ok(false, 'P2.1: adapter table readable', String(e)); }
  const isLoop = (r) => /loopback/i.test(String(r.alias || '') + ' ' + String(r.description || ''));
  const loopRow = rows.find((r) => r && r.index > 0 && isLoop(r));
  const row = loopRow || rows.find((r) => r && r.index > 0);
  if (row) console.log('  note: arming against adapter index ' + row.index +
    (loopRow ? ' (loopback — the egress proof discriminates deterministically)'
             : ' (no loopback row found — the egress proof discriminates only if this is not the egress adapter)'));
  ok(!!row, 'P2.1: a real adapter index is available for the arm', 'rows=' + rows.length);
  if (row) {
    const baseline = await tcpConnect('1.1.1.1', 443, 3000);
    console.log('  note: baseline egress connect before arming: ' + baseline);
    let armed = false;
    try {
      const arm = await runKs(['arm', '--ifindex', String(row.index), '--program', coreExe]);
      const armJ = ksJson(arm);
      ok(arm.code === 0 && armJ && armJ.armed === true && armJ.interfaceIndex === row.index,
        'P2.2: arm installs the persistent ruleset against real WFP', 'code=' + arm.code + ' out=' + arm.stdout.trim() + ' err=' + arm.stderr.trim());
      armed = !!(armJ && armJ.armed);
      const st1 = await runKs(['state']);
      const st1j = ksJson(st1);
      ok(st1.code === 0 && st1j && st1j.armed === true && st1j.interfaceIndex === row.index,
        'P2.3: state reads the armed ruleset back from WFP (no remembered flag)', st1.stdout + st1.stderr);
      if (baseline) {
        const blocked = await tcpConnect('1.1.1.1', 443, 3000);
        ok(blocked === false, 'P2.4: while armed, egress from a non-exempt process does not complete');
      } else {
        console.log('  note: P2.4 skipped — no baseline egress on this runner to discriminate against');
      }
    } finally {
      const dis = await runKs(['disarm']);
      const disJ = ksJson(dis);
      ok(dis.code === 0 && disJ && disJ.armed === false, 'P2.5: disarm removes the ruleset', 'code=' + dis.code + ' out=' + dis.stdout.trim() + ' err=' + dis.stderr.trim());
      if (armed) {
        const st2 = await runKs(['state']);
        const st2j = ksJson(st2);
        ok(st2.code === 0 && st2j && st2j.armed === false, 'P2.6: state confirms disarmed after disarm', st2.stdout + st2.stderr);
      }
    }
    const bad = await runKs(['arm', '--ifindex', '0', '--program', coreExe]);
    ok(bad.code === 1 && /interfaceIndex must be/.test(bad.stderr) && bad.stdout.trim() === '',
      'P2.7: arm --ifindex 0 refuses with the sentinel text on stderr, exit 1, empty stdout',
      'code=' + bad.code + ' err=' + bad.stderr.trim());
  }

  /* ---- Part 3 ---- */
  const logPath = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Ralysnd Ember', 'service.log');
  let logText = '';
  try { logText = fs.readFileSync(logPath, 'utf8'); } catch { /* asserted below */ }
  ok(logText.length > 0, 'P3.0: the packaged host wrote the real service.log during this run', logPath);
  if (logText) {
    const starts = logText.split(/\r?\n/).filter((l) => l.includes('ember-service: proc.start'));
    const withArgc = starts.filter((l) => /argc=\d+/.test(l));
    const withArgs = starts.filter((l) => / args=/.test(l));
    ok(withArgc.length >= 1, 'P3.1: host proc.start records carry the scrubbed argc shape', 'starts=' + starts.length + ' argc=' + withArgc.length);
    ok(withArgs.length === 0, 'P3.2: no host proc.start record carries argument values', withArgs[0] || '');
  }

  console.log(fails ? ('2055 leg: ' + fails + ' FAILURES') : '2055 leg: ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('2055 leg HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });
