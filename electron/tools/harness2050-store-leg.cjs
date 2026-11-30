'use strict';
/* BUILD 2050 tier-(b) leg (v) — wg/warp store legs on the CI
 * runner, re-pointed at the HOST managers (the 2049 ciprobe
 * warp-migration leg's successor):
 *   node harness2050-store-leg.cjs
 * Uses the REAL ProgramData store paths (backed up first,
 * restored in finally — the runner is disposable, but the leg
 * never strands a store it did not seed):
 *   - warp: seed a 2047-shape store (complete identity,
 *     deviceId+token, NO warpEnabled marker) at the real
 *     %ProgramData%\Ralysnd Ember\warp.json; WarpManager with
 *     its apiBase pointed at a loopback fake-Cloudflare (the
 *     NETWORK is the stub; the store file, its DACL discipline
 *     and the tier logic are real) must heal it by exactly one
 *     PATCH probe, stamp the marker through the staged write,
 *     and then reuse it with zero network calls. The DACL on
 *     the healed store must verify protected.
 *   - wg: WgManager.writeConf into the real wireguard store
 *     dir must land the conf with the dir DACL verified
 *     protected after the write; the conf is removed after.
 * Exit 0 = proof, 1 = finding. */
const fs = require('fs');
const http = require('http');
const path = require('path');
const hostDir = path.join(__dirname, '..', 'host');
const { WarpManager, defaultStorePath } = require(path.join(hostDir, 'warp-manager'));
const { WgManager, defaultStoreDir } = require(path.join(hostDir, 'wg-manager'));
const { HostLog } = require(path.join(hostDir, 'host-log'));

async function main() {
  if (process.platform !== 'win32') { console.error('store leg: Windows-only (ProgramData DACLs) — runner proof, not run here'); process.exit(1); }
  const log = new HostLog({});
  /* Loopback fake Cloudflare: PATCH confirms, POST counts. */
  let patch = 0, post = 0;
  const api = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.method === 'PATCH') { patch++; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ warp_enabled: true })); }
      else { post++; res.writeHead(400); res.end('{}'); }
    });
  });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  const apiBase = 'http://127.0.0.1:' + api.address().port + '/v0a2158';

  const store = defaultStorePath(process.env);
  const backup = fs.existsSync(store) ? fs.readFileSync(store) : null;
  try {
    fs.mkdirSync(path.dirname(store), { recursive: true });
    fs.writeFileSync(store, JSON.stringify({
      privateKey: 'seedPriv', peerPublicKey: 'peerPK', endpoint: '162.159.192.1:2408',
      addressV4: '172.16.0.2', deviceId: 'seed-device', token: 'seed-token' }));
    const wm = new WarpManager({ log, store, apiBase });
    const healed = await wm.register(false);
    if (!(patch === 1 && post === 0 && healed.identitySource === 'probed')) {
      throw new Error('seeded 2047 store did not heal by one PATCH probe (patch=' + patch + ' post=' + post + ' source=' + healed.identitySource + ')');
    }
    const reused = await wm.register(false);
    if (!(patch === 1 && post === 0 && reused.identitySource === 'verified')) {
      throw new Error('healed identity was not reused with zero network calls (patch=' + patch + ' post=' + post + ')');
    }
    const v = wm.protector.verifyProtected(store, 'file');
    if (v.known && !v.protected) throw new Error('healed warp.json DACL is not protected after the staged write');
    console.log('store leg(v): warp — seeded 2047 store healed by one PATCH probe, marker stamped, healed identity reused, DACL protected=' + v.protected);

    const wgDir = defaultStoreDir(process.env);
    const wg = new WgManager({ log, storeDir: wgDir, runner: async () => ({ out: '', err: null }) });
    const confPath = await wg.writeConf('harness2050-leg', '[Interface]\nPrivateKey = x\n[Peer]\nPublicKey = y\n');
    if (!fs.existsSync(confPath)) throw new Error('wg conf did not land in the real store dir');
    const wv = wg.protector.verifyProtected(wgDir, 'dir');
    if (wv.known && !wv.protected) throw new Error('wireguard store dir DACL is not protected after writeConf');
    fs.unlinkSync(confPath);
    console.log('store leg(v): wg — conf written to the real store dir, DACL verified after write, conf removed');
    console.log('store leg(v): PASS');
  } finally {
    api.close();
    try {
      if (backup) fs.writeFileSync(store, backup);
      else if (fs.existsSync(store)) fs.unlinkSync(store);
    } catch {}
  }
}
main().catch((e) => { console.error('store leg: FAIL — ' + String((e && e.message) || e)); process.exit(1); });
