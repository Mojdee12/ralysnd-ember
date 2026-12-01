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
 *
 * TIER-(B) FIX 8 (CI run 14, 46577456286) — TWO convictions:
 *
 * (1) THE FIXTURE KILLED THE DAEMON BEFORE MANAGEMENT
 * EXISTED. The old fixture carried `client` with NO TLS
 * material at all (no <ca>, no cert/key, no auth method).
 * `client` sets tls_client + pull, and options_postprocess
 * (openvpn.c: options_postprocess runs BEFORE
 * open_management) fatals on exactly that shape, twice over:
 * check_ca_required (options.c) — "You must define CA file
 * (--ca) or CA path (--capath) and/or peer fingerprint
 * verification (--peer-fingerprint)" — and, behind it, the
 * pull-branch "No client-side authentication method is
 * specified. You must use either --cert/--key, --pkcs12, or
 * --auth-user-pass". M_USAGE is fatal: the daemon exited
 * during option postprocessing, so the management listener
 * was never created, the manager dialled a corpse for its
 * full 30 s attach budget, and the leg reported the generic
 * sentence. The fixture below is the minimal REAL config
 * that reaches mgmt-open (the leg proves ATTACH, not a
 * tunnel): no `client` (no TLS mode, so neither fatal can
 * fire), and `ifconfig` present because Windows
 * postprocess refuses `dev tun` with neither pull nor
 * ifconfig ("On Windows, --ifconfig is required when --dev
 * tun is used", options.c). persist-key/persist-tun are
 * gone with the TLS mode they served.
 *
 * (2) THE LEG COULD NOT SEE THE DAEMON. Its failure output
 * contained none of the daemon's own log lines: the words
 * existed (the manager's tailer streams the daemon log
 * into the host log) but the leg never read them, and the
 * daemon log file itself is deleted by the manager's
 * teardown before the failure state publishes. Every leg
 * failure now appends the daemon voice (host log scoped to
 * this leg, via daemonVoiceSection) plus the host stderr
 * capture — a future daemon fatal names itself here.
 *
 * TIER-(B) FIX 10 (CI run 16, 46588606800): the leg failed
 * instantly at `tapctl list` on a runner where run 15's
 * identical leg had passed — tapctl's enumeration is
 * environment-sensitive (in tap.c, tap_list_adapters hard-
 * fails only on SetupAPI enumeration failure; per-driver
 * errors are skipped), and neither installer (2049 or 2050)
 * ever installed a TAP driver: the product's adapter is
 * wintun, whose driver travels inside the shipped
 * wintun.dll. The tier-(b) script now probes/provisions
 * the adapter from the SHIPPED bundle before this leg runs
 * and hands the branch over in EMBER2050_OVPN_BRANCH
 * ('pre-existing adapter' / 'created adapter'); this leg
 * reports it in its PASS line, so a green run states which
 * environment it actually proved against. A runner where
 * no adapter can be provisioned fails in the tier-(b)
 * script with the named CI limitation (fix 10), never here
 * as an opaque tapctl refusal.
 * Runner-only (win32, elevated). Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchPackagedHost, waitFor, hostLogPath, daemonVoiceSection, formatCaptureSection } =
  require('./harness2050-host-leg.cjs');

/* States that prove the full handshake + hold-release path,
 * not any post-dial state. */
const PROOF_STATES = new Set(['connecting', 'connected', 'auth']);

async function main() {
  const [installRoot] = process.argv.slice(2);
  if (!installRoot) { console.error('usage: harness2050-openvpn-leg.cjs <installRoot>'); process.exit(2); }
  if (process.platform !== 'win32') { console.error('openvpn leg: Windows-only — runner proof, not run here'); process.exit(1); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2050-ovpn-leg-'));
  const cfg = path.join(dir, 'leg.ovpn');
  /* FIX 8 fixture (see header): minimal real config that
   * reaches mgmt-open — no `client`/TLS mode (the CA +
   * auth-method postprocess fatals), `ifconfig` for the
   * Windows dev-tun rule, dead loopback remote (attach is
   * the claim, not egress). */
  fs.writeFileSync(cfg, ['dev tun', 'proto udp', 'remote 127.0.0.1 9',
    'nobind', 'ifconfig 10.8.0.2 10.8.0.1', 'verb 3', ''].join('\r\n'));
  /* FIX 8: scope the host log to this leg (character offset,
   * the lantern W-f discipline) BEFORE the host launches, so
   * a failure dump carries only this leg's daemon voice. */
  let logOffset = 0;
  try { logOffset = fs.readFileSync(hostLogPath(), 'utf8').length; } catch {}
  const host = await launchPackagedHost(installRoot);
  const dump = () => '\n' + daemonVoiceSection({ logPath: hostLogPath(), offset: logOffset, needle: 'ovpn-leg' }) +
    '\n' + formatCaptureSection(host.capturePath, 40);
  try {
    /* FIX 10: which adapter environment this run proves
     * against, as probed/provisioned by the tier-(b) script
     * from the shipped bundle (absent = the leg was invoked
     * outside the tier-(b) pipeline, which is itself said). */
    const branch = process.env.EMBER2050_OVPN_BRANCH || 'not probed (tier-(b) fix-10 probe absent)';
    console.log('openvpn leg(vii): adapter branch: ' + branch);
    const started = await host.client.callOk('ovpn.start',
      { name: 'leg', exe: 'openvpn', configPath: cfg, workDir: dir });
    console.log('openvpn leg(vii): ovpn.start → ' + JSON.stringify(started));
    let attached = null, proofErr = null;
    try {
      attached = await waitFor(async () => {
        const st = await host.client.callOk('ovpn.state', { name: 'leg' });
        if (st && st.state === 'failed' && /management channel never opened/.test(st.message || '')) {
          throw new Error('REAL FINDING: the management channel never opened against the real daemon — ovpn state: ' + (st.message || ''));
        }
        if (st && st.state === 'failed') {
          throw new Error('REAL FINDING: the management handshake FAILED against the real daemon: ' + (st.message || ''));
        }
        if (st && st.state === 'exited') {
          throw new Error('REAL FINDING: the real daemon exited before proving the handshake: ' + (st.message || ''));
        }
        return st && PROOF_STATES.has(st.state) ? st : null;
      }, 45000, 'a post-handshake management state (connecting/connected/auth)');
    } catch (e) { proofErr = e; }
    if (proofErr) throw new Error(String((proofErr && proofErr.message) || proofErr) + dump());
    console.log('openvpn leg(vii): PASS — management handshake + hold release proven against the real bundled ' +
      'openvpn.exe; state=' + attached.state + ' (a non-error state beyond mere attach; no egress asserted); ' +
      'adapter branch: ' + branch);
  } finally {
    try { await host.client.call('ovpn.stop', { name: 'leg' }); } catch {}
    await host.kill();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}
main().catch((e) => { console.error('openvpn leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
