'use strict';
/* BUILD 2050 FIX ROUND 1 (DEV-11, adversarial B-3) — the async
 * Aether network-info computation. The 2049 handler ran two
 * synchronous child-process calls on the main thread (PowerShell Get-NetRoute
 * + netsh wlan, up to ~6 s of block on every Aether connect).
 * DEV-11 (migration §2.8): the bridge is ASYNC (execFile),
 * fetched once per connect sequence (the result is cached;
 * reset() starts a new sequence).
 *
 * The SYNC implementation survives ONLY as the ORACLE inside
 * the fix-round suite (fix2050-stub-test.cjs), which proves the
 * async outputs (hashed key + family verdict) byte-identical to
 * it on fixture networks — this module contains no sync spawn
 * at all. Pure helpers aetherKeyInterfaceNames /
 * aetherNetworkKeyRaw moved here verbatim from main.js
 * (2049 WS-C M-7). */
const crypto = require('crypto');
const os = require('os');
const { execFile } = require('child_process');

function aetherKeyInterfaceNames(ifaces) {
  return Object.keys(ifaces || {})
    .filter(name => !/ember|wintun/i.test(name))
    .sort();
}
function aetherNetworkKeyRaw(gateway, keyNames, ssid) {
  return 'gw|' + gateway + '|if|' + keyNames.join(',') + '|ssid|' + ssid;
}
function parseGateway(out) {
  const s = String(out || '').trim();
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(s) ? s : '';
}
function parseSsid(out) {
  const m = /^\s*SSID\s*:\s*(.+)$/m.exec(String(out || ''));
  return m ? m[1].trim() : '';
}
function compute(ifaces, gateway, ssid) {
  const names = Object.keys(ifaces || {}).sort();
  let hasIpv6Route = false;
  for (const name of names) {
    for (const a of (ifaces || {})[name] || []) {
      if (a.internal) continue;
      const fam = String(a.family || '');
      if (fam !== 'IPv6' && fam !== '6') continue;
      const addr = String(a.address || '').toLowerCase();
      if (!addr || addr.startsWith('fe80') || addr.startsWith('fc') || addr.startsWith('fd') || addr === '::1') continue;
      hasIpv6Route = true;
    }
  }
  const raw = aetherNetworkKeyRaw(gateway, aetherKeyInterfaceNames(ifaces), ssid);
  const key = crypto.createHash('sha256').update(raw).digest('hex');
  return { key, hasIpv6Route };
}
const PS_ARGS = ['-NoProfile', '-Command', '(Get-NetRoute -DestinationPrefix "0.0.0.0/0" | Sort-Object RouteMetric | Select-Object -First 1).NextHop'];
const NETSH_ARGS = ['wlan', 'show', 'interfaces'];

function execFileP(run, file, args, opts) {
  return new Promise((resolve) => {
    try {
      run(file, args, opts, (err, stdout) => resolve(err ? '' : String(stdout || '')));
    } catch { resolve(''); }
  });
}

/* createAetherNetworkInfo(deps) → { get(), reset() }.
 * get() is async, never spawns synchronously, and caches the
 * in-flight/settled promise until reset() — one fetch per
 * connect sequence. deps: { execFile, networkInterfaces }. */
function createAetherNetworkInfo(deps) {
  deps = deps || {};
  const run = deps.execFile || execFile;
  const ifacesFn = deps.networkInterfaces || os.networkInterfaces;
  let cached = null;
  async function fetchOnce() {
    try {
      const ifaces = ifacesFn();
      const [gwOut, ssidOut] = await Promise.all([
        execFileP(run, 'powershell.exe', PS_ARGS, { timeout: 3000, windowsHide: true }),
        execFileP(run, 'netsh.exe', NETSH_ARGS, { timeout: 3000, windowsHide: true }),
      ]);
      return compute(ifaces, parseGateway(gwOut), parseSsid(ssidOut));
    } catch { return { key: 'unknown', hasIpv6Route: false }; }
  }
  return {
    get() { if (!cached) cached = fetchOnce(); return cached; },
    reset() { cached = null; },
  };
}
module.exports = { createAetherNetworkInfo,
  aetherKeyInterfaceNames, aetherNetworkKeyRaw,
  /* exported for the suite's sync oracle (fixture proof) */
  computeAetherNetworkInfo: compute, parseGateway, parseSsid, PS_ARGS, NETSH_ARGS };
