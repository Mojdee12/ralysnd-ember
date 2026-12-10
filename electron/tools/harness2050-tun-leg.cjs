'use strict';
/* BUILD 2050 tier-(b) legs (iv)+(vi) — TUN session + GetIfEntry2,
 * on the CI runner ONLY (real bridge + real FirefoxVPNTun):
 *   node harness2050-tun-leg.cjs <installRoot> <socksPort>
 * Starts a loopback SOCKS5 stub on <socksPort> (the session's
 * proxy target — the bridge only needs a listening proxy to
 * route to), opens a TUN session through the REAL
 * tun-manager + ember-tun-bridge.exe + FirefoxVPNTun service,
 * requires state UP, reads adapter counters through the REAL
 * GetIfEntry2 seam (leg vi: counters must be numbers, and the
 * delta counters on tun.state must be present), generates a
 * fetch through the system route is NOT attempted (the stub
 * proxy carries no egress — counters are read from the
 * adapter itself, which is what leg vi pins), then stops the
 * session and requires a clean DOWN/idle.
 * Exit 0 = proof, 1 = finding. */
const net = require('net');
const path = require('path');
const hostDir = path.join(__dirname, '..', 'host');
const { createCorePaths } = require(path.join(hostDir, 'core-paths'));
const { HostLog } = require(path.join(hostDir, 'host-log'));
const { createJobBackend } = require(path.join(hostDir, 'job-object'));
const { createReaper } = require(path.join(hostDir, 'reap'));
const { ProcManager } = require(path.join(hostDir, 'proc-manager'));
const { TunManager, win32AdapterBytes } = require(path.join(hostDir, 'tun-manager'));
const { createWinService } = require(path.join(hostDir, 'win-service'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Minimal SOCKS5 no-auth listener: accepts and holds connects
 * (the bridge's session target; no egress is claimed). */
function socksStub(port) {
  return new Promise((resolve) => {
    const srv = net.createServer((sock) => {
      sock.on('data', (d) => {
        if (d[0] === 5 && d.length >= 3) sock.write(Buffer.from([5, 0]));
        else if (d[0] === 5) sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
      });
      sock.on('error', () => {});
    });
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });
}

async function main() {
  const [installRoot, socksPortRaw] = process.argv.slice(2);
  const socksPort = Number(socksPortRaw) || 10808;
  if (!installRoot) { console.error('usage: harness2050-tun-leg.cjs <installRoot> [socksPort]'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('tun leg: Windows-only (FirefoxVPNTun) — runner proof, not run here'); process.exit(1); }
  const log = new HostLog({});
  const corePaths = createCorePaths(installRoot);
  const stub = await socksStub(socksPort);
  const proc = new ProcManager({ corePaths, log, job: createJobBackend({ log }),
    reaper: createReaper({ log }), emit: () => {} });
  /* BUILD 2059 Phase 4 fix round (run 48486618392): this leg
   * bypasses the production host, so it must mirror what the
   * host does — main.js wires the REAL win-service seam into
   * its TunManager (createWinService + tunService). Without
   * it the leg's manager takes the skip-and-log branch and the
   * bridge's ensureService (installed-but-STOPPED → return
   * nil, never start) meets the service converge step 4 left
   * STOPPED after T2 installed+started it (legs (ii)/(iii)
   * launch the packaged host, whose converge stops a RUNNING
   * service with no live session) — hello then fails with
   * ErrNoService and the session never reaches UP. With the
   * seam the manager starts the stopped service on demand
   * before the bridge spawns and stops it again at tun.stop(),
   * leaving the runner STOPPED (D-02) exactly as found. */
  const tun = new TunManager({ proc, log, emit: () => {}, tunService: createWinService({ log }) });
  try {
    await tun.start({ name: 'xray', socksPort, skip: ['xray.exe'] });
    let st = tun.state();
    for (let i = 0; i < 50 && st.state !== 'up'; i++) { await sleep(200); st = tun.state(); }
    if (st.state !== 'up') throw new Error('TUN session did not reach UP (state=' + st.state + ', message=' + (st.message || '') + ')');
    console.log('tun leg(iv): session UP adapter=' + (st.adapter || ''));

    /* Leg (vi): GetIfEntry2 live read for the session adapter. */
    const ifIndex = tun.ifIndex;
    if (!(ifIndex > 0)) throw new Error('no adapter index was captured from the bridge UP line');
    const read = win32AdapterBytes()(ifIndex);
    if (!read.ok || typeof read.up !== 'number' || typeof read.down !== 'number'
        || !Number.isFinite(read.up) || !Number.isFinite(read.down)) {
      throw new Error('GetIfEntry2 did not return numeric counters for adapter index ' + ifIndex + ': ' + JSON.stringify(read));
    }
    console.log('tun leg(vi): GetIfEntry2 counters for index ' + ifIndex + ': up=' + read.up + ' down=' + read.down + ' (numbers, live read)');
    const st2 = tun.state();
    if (st2.state !== 'up' || typeof st2.up !== 'number' || typeof st2.down !== 'number') {
      throw new Error('tun.state counters are not numeric deltas while UP: ' + JSON.stringify({ up: st2.up, down: st2.down, counters: st2.counters }));
    }
    console.log('tun leg(iv): tun.state counters present as numeric deltas (up=' + st2.up + ' down=' + st2.down + ' counters=' + st2.counters + ')');

    const stopped = await tun.stop();
    if (stopped.state !== 'idle') throw new Error('TUN session did not stop cleanly (state=' + stopped.state + ')');
    console.log('tun leg(iv): PASS — session UP, counters live, DOWN clean');
  } finally {
    try { await tun.stop(); } catch {}
    stub.close();
  }
}
main().catch((e) => { console.error('tun leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
