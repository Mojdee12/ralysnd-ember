'use strict';
/* BUILD 2050 FIX ROUND 1 (B-6) — tier-(b) leg (vii): OpenVPN
 * REAL-DAEMON management attach (§2.5 item 11), driven through
 * the PACKAGED host's test-control surface. The bundled
 * openvpn.exe is spawned by the shipped openvpn-manager; the
 * leg asserts the management channel ATTACHED to the real
 * daemon — the proof the byte-stream stub suite cannot give.
 * The remote is a dead loopback port: attach is the claim,
 * not egress.
 * FIX ROUND 2 (W-d tightening): mere attach is NOT enough.
 * The leg passes ONLY on a NON-ERROR state beyond the dial —
 * 'connecting' / 'connected' / 'auth' — which openvpn-manager
 * reaches solely after a SUCCESSFUL management handshake plus
 * the `state on` / `bytecount 1` / `hold release` writes
 * (_attach sets 'connecting' only on that path). A handshake
 * failure paints 'failed' and an early daemon death paints
 * 'exited'; both are REAL FINDINGS here, never a pass.
 * Runner-only (win32, elevated). Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchPackagedHost, waitFor } = require('./harness2050-host-leg.cjs');

/* States that prove the full handshake + hold-release path,
 * not any post-dial state. */
const PROOF_STATES = new Set(['connecting', 'connected', 'auth']);

async function main() {
  const [installRoot] = process.argv.slice(2);
  if (!installRoot) { console.error('usage: harness2050-openvpn-leg.cjs <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('openvpn leg: Windows-only — runner proof, not run here'); process.exit(1); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-ovpn-leg-'));
  const cfg = path.join(dir, 'leg.ovpn');
  fs.writeFileSync(cfg, ['client', 'dev tun', 'proto udp', 'remote 127.0.0.1 9',
    'nobind', 'persist-key', 'persist-tun', 'verb 3', ''].join('\r\n'));
  const host = await launchPackagedHost(installRoot);
  try {
    const started = await host.client.callOk('ovpn.start',
      { name: 'leg', exe: 'openvpn', configPath: cfg, workDir: dir });
    console.log('openvpn leg(vii): ovpn.start → ' + JSON.stringify(started));
    const attached = await waitFor(async () => {
      const st = await host.client.callOk('ovpn.state', { name: 'leg' });
      if (st && st.state === 'failed' && /management channel never opened/.test(st.message || '')) {
        throw new Error('REAL FINDING: the management channel never opened against the real daemon');
      }
      if (st && st.state === 'failed') {
        throw new Error('REAL FINDING: the management handshake FAILED against the real daemon: ' + (st.message || ''));
      }
      if (st && st.state === 'exited') {
        throw new Error('REAL FINDING: the real daemon exited before proving the handshake: ' + (st.message || ''));
      }
      return st && PROOF_STATES.has(st.state) ? st : null;
    }, 45000, 'a post-handshake management state (connecting/connected/auth)');
    console.log('openvpn leg(vii): PASS — management handshake + hold release proven against the real bundled ' +
      'openvpn.exe; state=' + attached.state + ' (a non-error state beyond mere attach; no egress asserted)');
  } finally {
    try { await host.client.call('ovpn.stop', { name: 'leg' }); } catch {}
    await host.kill();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}
main().catch((e) => { console.error('openvpn leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
