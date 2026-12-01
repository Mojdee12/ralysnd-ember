'use strict';
/* BUILD 2053 (WARP W1) — wg-scan-candidates: the WARP
 * handshake-scan candidate construction, shared by the
 * renderer (loaded as a classic script before controllers.js;
 * it publishes window.WarpScanCandidates) and by Node (the
 * host probe tests / tier-(b) leg require it as CJS). Pure:
 * no Electron, no Node-only APIs.
 *
 * The construction reproduces src2's warpScanCandidates
 * (app/lib/xray/wg_probe.dart) EXACTLY: Cloudflare's
 * published WARP ranges, SAMPLED — a /22 contributes 24
 * evenly spaced addresses, each /24 contributes 8, each
 * crossed with ports [2408, 500] — 208 sampled candidates.
 * The profile's current endpoint goes first (209 entries
 * when it is not itself one of the samples), deduped.
 *
 * KNOWN_ENDPOINTS is the shell's proven fallback list (the
 * old controllers.js WARP_ENDPOINT_FALLBACKS), headed by
 * 162.159.198.1:443 — the one edge the owner's own 2052
 * session log proves reachable on his network. */
(function (root) {
  const RANGES = [
    ['188.114.96.0', 22, 24],
    ['162.159.192.0', 24, 8],
    ['162.159.195.0', 24, 8],
    ['8.6.112.0', 24, 8],
    ['8.34.70.0', 24, 8],
    ['8.34.146.0', 24, 8],
    ['8.35.211.0', 24, 8],
    ['8.39.125.0', 24, 8],
    ['8.39.204.0', 24, 8],
    ['8.39.214.0', 24, 8],
    ['8.47.69.0', 24, 8],
  ];
  const PORTS = [2408, 500];

  const KNOWN_ENDPOINTS = [
    '162.159.198.1:443',
    'engage.cloudflareclient.com:2408',
    '162.159.192.1:2408',
    '162.159.193.1:2408',
    '162.159.198.1:2408',
  ];

  /* buildWarpScanCandidates(profileEndpoint) → ['host:port', …]
   * profileEndpoint: the profile's current endpoint as a
   * 'host:port' string (or {address, port}); included first
   * when present, deduped against the samples. */
  function buildWarpScanCandidates(profileEndpoint) {
    const seen = new Set();
    const out = [];
    const add = (ip, port) => {
      const ep = ip + ':' + port;
      if (!seen.has(ep)) { seen.add(ep); out.push(ep); }
    };
    let first = '';
    if (typeof profileEndpoint === 'string') first = profileEndpoint.trim();
    else if (profileEndpoint && profileEndpoint.address && profileEndpoint.port > 0) {
      first = String(profileEndpoint.address) + ':' + Number(profileEndpoint.port);
    }
    if (first) {
      const i = first.lastIndexOf(':');
      if (i > 0 && i < first.length - 1) add(first.slice(0, i), first.slice(i + 1));
    }
    for (const [base, prefix, samples] of RANGES) {
      const parts = base.split('.').map((s) => parseInt(s, 10));
      const baseInt = ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
      const size = Math.pow(2, 32 - prefix);
      const stride = Math.floor(size / samples);
      for (let i = 0; i < samples; i++) {
        const v = (baseInt + i * stride + 1) >>> 0;
        const ip = ((v >>> 24) & 0xFF) + '.' + ((v >>> 16) & 0xFF) + '.' +
          ((v >>> 8) & 0xFF) + '.' + (v & 0xFF);
        for (const port of PORTS) add(ip, port);
      }
    }
    return out;
  }

  const api = { buildWarpScanCandidates, KNOWN_ENDPOINTS, WARP_SCAN_RANGES: RANGES, WARP_SCAN_PORTS: PORTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.WarpScanCandidates = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
