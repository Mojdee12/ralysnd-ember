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
 *        disarmed (was armed: false).
 *  L2 — httpApi.stop() resolves promptly with a connection
 *        mid-request (partial headers) open, and destroys an
 *        idle keep-alive socket. Pre-fix probes (Node v24.22.1):
 *        partial-headers stop() hung >=30 s; idle keep-alive
 *        stop() resolved in 1 ms but LEAKED the socket
 *        (destroyed=false). Post-fix both must resolve in ms
 *        with the sockets destroyed. The stop() call is raced
 *        against a 10 s watchdog so a pre-fix hang FAILS the
 *        lock fast instead of hanging the lock run.
 * Run: node electron/tools/repair2059-teardown-stub-test.cjs
 * (NOT yet in scripts/build-windows.ps1 $stubSuites — the
 * coordinator wires it in and bumps the 51-count assertion.) */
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

(async () => {
  await lockL1();
  await lockL2();
  console.log(failures === 0 ? 'repair2059-teardown: all locks PASS' : 'repair2059-teardown: ' + failures + ' lock(s) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
