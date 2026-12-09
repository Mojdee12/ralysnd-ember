'use strict';
/* BUILD 2059 Phase 2 defense — teardown regression locks
 * (CI run 48367580715: the runner died twice with "the hosted
 * runner lost communication", Build step ~48 min, 0 artifacts).
 * Two locks, both provable on Linux:
 *  L1 — T5's arm-window finally disarms when an assertion
 *        throws mid-window (CONTRACT_T5_THROW_AFTER_ARM=1 makes
 *        the suite throw after a successful v2ray arm against
 *        the fake killswitch fixture, which arms for real on
 *        Linux — KS state file). Asserts T5 fails AND the
 *        suite-teardown disarm finds the state already
 *        disarmed (was armed: false). SKIPS on Windows (run
 *        48405040596): the inner suite runs on node-shebang
 *        fixtures, which cannot spawn there (B1) — the Windows
 *        venue for T5's finally is the real T5 in the
 *        ContractSuite stage.
 *  L2 — httpApi.stop() resolves promptly with a connection
 *        mid-request (partial headers) open, and destroys an
 *        idle keep-alive socket. Pre-fix probes (Node v24.22.1):
 *        partial-headers stop() hung >=30 s; idle keep-alive
 *        stop() resolved in 1 ms but LEAKED the socket
 *        (destroyed=false). Post-fix both must resolve in ms
 *        with the sockets destroyed. The stop() call is raced
 *        against a 10 s watchdog so a pre-fix hang FAILS the
 *        lock fast instead of hanging the lock run.
 *  L3 — T1 relay proof (CI run 48408445059: real xray reached
 *        Connected but the SOCKS CONNECT did not answer in 5 s
 *        on the cold runner). Source lock on
 *        http-api-contract-suite.cjs: the relay timeout is
 *        15000 ms, exactly one retry exists, and the retry fires
 *        on timeout ONLY (greeting/CONNECT refusals stay loud
 *        and immediate). Source-text only — the end-to-end
 *        proof is Windows-CI-only (cold runner) and not
 *        Linux-provable; the fake xray answers instantly.
 * Run: node electron/tools/repair2059-teardown-stub-test.cjs
 * (wired into scripts/build-windows.ps1 $stubSuites, 52 total). */
const { spawnSync } = require('child_process');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHttpApi } = require('../host/http-api');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(cond, label) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + label);
  if (!cond) failures++;
}

async function lockL1() {
  console.log('--- L1 T5 arm-window finally disarms on mid-window throw ---');
  /* Windows SKIP (run 48405040596, firsthand): the inner suite
   * runs on node-shebang fixtures, which cannot spawn on
   * Windows (B1: CreateProcess ERROR_BAD_EXE_FORMAT 193) — the
   * inner run failed T1/T2/T4/T5/T7/T10/T15 for fixture reasons,
   * T5 failed before ever reaching the arm, the injected throw
   * never fired, and the failure count was not 1. So L1's
   * assertions are Linux-only by construction. SKIP here; the
   * Windows venue for T5's finally is the real T5 in the
   * ContractSuite stage (real binaries), and the teardown
   * disarm line appears in that run too. */
  if (process.platform === 'win32') {
    console.log('SKIP L1 on Windows — fixture suite cannot run here (B1); Linux-proven, Windows arm path covered by real T5 in the ContractSuite stage');
    return;
  }
  const before = failures;
  const r = spawnSync(process.execPath,
    [path.join(__dirname, 'http-api-contract-suite.cjs')],
    { env: { ...process.env, CONTRACT_T5_THROW_AFTER_ARM: '1' }, encoding: 'utf8', timeout: 420000 });
  const out = (r.stdout || '') + (r.stderr || '');
  check(r.status === 1, 'suite exits 1 with the injected T5 throw (got ' + r.status + ')');
  check(/FAIL T5 killswitch/.test(out), 'T5 records FAIL');
  check(/CONTRACT_T5_THROW_AFTER_ARM/.test(out), 'T5 failure names the injected throw');
  check(/teardown killswitch disarm — state disarmed \(was armed: false\)/.test(out),
    'teardown disarm finds the state already disarmed — T5 finally did its job (was armed: false)');
  check(/1 failed/.test(out), 'exactly one failure in the run');
  if (failures > before) {
    /* Dump the inner suite's evidence so a future failure is
     * diagnosable from the CI log: run 48405040596 hid it
     * because the spawn output was captured but never printed. */
    console.log('--- inner suite evidence (FAIL lines + summary) ---');
    const lines = out.split(/\r?\n/).filter((l) => /FAIL |failed,|passed,/.test(l));
    console.log(lines.slice(-15).join('\n') || '(no FAIL/summary lines in inner output)');
  }
}

async function lockL2() {
  console.log('--- L2 httpApi.stop() with a mid-request connection ---');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'repair2059-teardown-'));
  const api = createHttpApi({
    log: { log: () => {} },
    rendererDir: path.join(__dirname, '..', 'renderer'),
    portFilePath: path.join(tmp, 'ember2059-api.json'),
  });
  const { port } = await api.start();
  /* Idle keep-alive socket: completes one request, stays open. */
  const idle = net.connect(port, '127.0.0.1');
  await new Promise((res, rej) => { idle.once('connect', res); idle.once('error', rej); });
  idle.write('GET / HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nConnection: keep-alive\r\n\r\n');
  await new Promise((res) => { idle.once('data', () => setTimeout(res, 200)); });
  /* Mid-request socket: partial headers, never completed. */
  const stalled = net.connect(port, '127.0.0.1');
  await new Promise((res, rej) => { stalled.once('connect', res); stalled.once('error', rej); });
  stalled.write('GET / HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\n');
  await sleep(200);
  const t0 = Date.now();
  /* Watchdog: on pre-fix code stop() hangs on the stalled socket,
   * so race it — a hang must FAIL the lock fast, not hang the
   * lock run until the outer CI timeout. */
  const outcome = await Promise.race([
    api.stop().then(() => 'resolved'),
    sleep(10000).then(() => 'TIMEOUT'),
  ]);
  const ms = Date.now() - t0;
  check(outcome === 'resolved', 'stop() resolves at all with a stalled mid-request connection open (outcome: ' + outcome + ')');
  check(ms < 3000, 'stop() resolves promptly with a stalled mid-request connection open (took ' + ms + ' ms; pre-fix: hung >=30 s)');
  /* Client-side `destroyed` flips only once the FIN/RST from the
   * server's destroy is processed by this event loop, so settle
   * briefly before asserting — without the settle the check reads
   * the pre-FIN state and fails even on fixed code. */
  await sleep(500);
  check(stalled.destroyed, 'stalled mid-request socket is destroyed by stop()');
  check(idle.destroyed, 'idle keep-alive socket is destroyed by stop() (pre-fix: leaked)');
  try { idle.destroy(); } catch {}
  try { stalled.destroy(); } catch {}
}

function lockL3() {
  console.log('--- L3 T1 relay timeout 15000 ms + one retry on timeout only ---');
  const src = fs.readFileSync(path.join(__dirname, 'http-api-contract-suite.cjs'), 'utf8');
  check(/const SOCKS5_RELAY_TIMEOUT_MS = 15000;/.test(src), 'relay timeout constant is 15000 ms (pre-fix: hardcoded 5000)');
  check(/const SOCKS5_RELAY_MAX_ATTEMPTS = 2;/.test(src), 'max attempts is 2 — exactly one retry');
  check(/SOCKS5 relay timed out after ' \+ SOCKS5_RELAY_TIMEOUT_MS \+ ' ms/.test(src),
    'timeout error message names the 15000 ms constant (stays accurate if the constant moves)');
  check(!/SOCKS5 relay timed out after 5000 ms/.test(src), 'no stale 5000 ms timeout message remains');
  check(/isTimeout = e && typeof e\.message === 'string' && e\.message\.indexOf\('SOCKS5 relay timed out'\) === 0/.test(src),
    'retry decision keys on the timeout error only');
  check(/if \(!isTimeout \|\| attempt === SOCKS5_RELAY_MAX_ATTEMPTS\) throw e;/.test(src),
    'non-timeout errors (greeting/CONNECT refusal) propagate immediately, unretried');
  check(/function socks5GetVia\(socksHost, socksPort, targetHost, targetPort, reqPath\)/.test(src),
    'T1 call-site signature unchanged (socks5GetVia wrapper keeps the old name/args)');
}

(async () => {
  await lockL1();
  await lockL2();
  lockL3();
  console.log(failures === 0 ? 'repair2059-teardown: all locks PASS' : 'repair2059-teardown: ' + failures + ' lock(s) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
