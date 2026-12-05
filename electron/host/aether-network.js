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
function parseV6NextHop(out) {
  const s = String(out || '').trim().toLowerCase();
  /* A Get-NetRoute NextHop for ::/0 is a plain IPv6 address
   * (possibly zone-suffixed); anything else is no route. */
  return /^[0-9a-f:]+\.[0-9a-f]+$|^[0-9a-f:]+(%\S+)?$/.test(s) && s.includes(':') ? s : '';
}
/* compute(ifaces, gateway, ssid, v6NextHop) — BUILD 2057
 * (M-9): the IPv6 verdict requires an actual ::/0 DEFAULT
 * ROUTE, evidenced by the route table's NextHop for ::/0
 * (the fourth argument, probed by createAetherNetworkInfo
 * with the same PowerShell Get-NetRoute shape as the IPv4
 * gateway probe). The pre-2057 code inferred a "route" from
 * the mere presence of a global IPv6 ADDRESS on any
 * interface — a machine can hold such an address with no
 * working v6 route at all. When the fourth argument is
 * omitted (the fix2050 suite's sync oracle drives compute
 * directly with three arguments), the legacy address
 * heuristic is kept so that oracle's shape is unchanged;
 * the shipped async path ALWAYS passes the probed value. */
function compute(ifaces, gateway, ssid, v6NextHop) {
  let hasIpv6Route;
  if (v6NextHop !== undefined) {
    hasIpv6Route = !!parseV6NextHop(v6NextHop);
  } else {
    hasIpv6Route = false;
    const names = Object.keys(ifaces || {}).sort();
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
  }
  const raw = aetherNetworkKeyRaw(gateway, aetherKeyInterfaceNames(ifaces), ssid);
  const key = crypto.createHash('sha256').update(raw).digest('hex');
  return { key, hasIpv6Route };
}
const PS_ARGS = ['-NoProfile', '-Command', '(Get-NetRoute -DestinationPrefix "0.0.0.0/0" | Sort-Object RouteMetric | Select-Object -First 1).NextHop'];
const PS_V6_ARGS = ['-NoProfile', '-Command', '(Get-NetRoute -DestinationPrefix "::/0" | Sort-Object RouteMetric | Select-Object -First 1).NextHop'];
const NETSH_ARGS = ['wlan', 'show', 'interfaces'];

/* BUILD 2057 (L-17): a probe FAILURE (spawn error, non-zero
 * exit surfaced as err, timeout) resolves null — NOT ''.
 * '' is reserved for a probe that SUCCEEDED and genuinely
 * found nothing, so fetchOnce can tell "this network has no
 * gateway" apart from "we could not look" and take the
 * 'unknown' path for the latter, as its own outer catch
 * always intended. */
function execFileP(run, file, args, opts) {
  return new Promise((resolve) => {
    try {
      run(file, args, opts, (err, stdout) => resolve(err ? null : String(stdout || '')));
    } catch { resolve(null); }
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
      const [gwOut, ssidOut, v6Out] = await Promise.all([
        execFileP(run, 'powershell.exe', PS_ARGS, { timeout: 3000, windowsHide: true }),
        execFileP(run, 'netsh.exe', NETSH_ARGS, { timeout: 3000, windowsHide: true }),
        execFileP(run, 'powershell.exe', PS_V6_ARGS, { timeout: 3000, windowsHide: true }),
      ]);
      /* BUILD 2057 (L-17): ANY probe failure takes the
       * 'unknown' path — building a key from empty
       * gateway/SSID would alias a failed lookup onto a
       * genuinely gateway-less network's key. */
      if (gwOut === null || ssidOut === null || v6Out === null) {
        return { key: 'unknown', hasIpv6Route: false };
      }
      return compute(ifaces, parseGateway(gwOut), parseSsid(ssidOut), parseV6NextHop(v6Out));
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
  computeAetherNetworkInfo: compute, parseGateway, parseSsid, parseV6NextHop, PS_ARGS, NETSH_ARGS, PS_V6_ARGS };
