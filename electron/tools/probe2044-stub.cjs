'use strict';
/* probe2044 stub service — a scripted stand-in for ember-service.exe
 * speaking the v1 JSON-lines protocol over TCP (the shell's
 * EMBER_SERVICE_ADDR dev route, main.js ServiceClient).
 *
 * Scripting (env):
 *   PROBE_TUN = 'up'   → tun.state always {state:'up'}
 *   PROBE_TUN = 'idle' → tun.state stuck at {state:'idle'} (the owner's
 *                        F1 failure: bridge never reports up)
 * Everything else answers the happiest plausible shape so the shell's
 * own behaviour — not the stub's — decides what the probe sees:
 * proc.state reports running, wg.state reports running, ur.status
 * reports the SDK unavailable (an honest service state). */
const net = require('net');

const TUN = (process.env.PROBE_TUN || 'up').toLowerCase();
/* PROBE_PROC = 'die300': after the first proc.start, proc.state
 * reports running for 300 ms and then an exited child (code 2) —
 * the bare-ConsoleClient shape (spawned without -config, dead
 * within milliseconds). Used to prove the waitProcRunning dwell:
 * the failure must surface at the proc step with its exit code,
 * never later at waitTunUp with a misleading TUN error. */
const PROC = (process.env.PROBE_PROC || 'ok').toLowerCase();
let procStartedAt = 0;

function resultFor(method) {
  switch (method) {
    case 'hello': return { protocol: 1, stub: true };
    case 'service.status': return { version: 'probe2044-stub', platform: 'stub' };
    case 'proc.start': if (PROC === 'die300' && !procStartedAt) procStartedAt = Date.now(); return {};
    case 'proc.state':
      if (PROC === 'die300' && procStartedAt && Date.now() - procStartedAt > 300) {
        return { running: false, state: 'exited', exitCode: 2 };
      }
      return { running: true, state: 'running' };
    case 'tun.state': return { state: TUN === 'idle' ? 'idle' : 'up' };
    case 'wg.state': return { running: true, state: 'running' };
    case 'ovpn.state': return { state: 'idle', connected: false };
    case 'lantern.state': return { running: false };
    case 'ur.status': return { available: false, reason: 'probe stub: SDK not present', connected: false, state: 'idle' };
    case 'ur.countries': return [];
    default: return {};
  }
}

const server = net.createServer(sock => {
  sock.setEncoding('utf8');
  let buf = '';
  sock.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id === undefined || !msg.method) continue;
      try {
        sock.write(JSON.stringify({ v: 1, id: msg.id, ok: true, result: resultFor(msg.method) }) + '\n');
      } catch { /* socket gone */ }
    }
  });
  sock.on('error', () => {});
});

const port = Number(process.env.PROBE_STUB_PORT || 47844);
server.listen(port, '127.0.0.1', () => {
  console.log('probe2044-stub listening on 127.0.0.1:' + port + ' tun=' + TUN);
});
