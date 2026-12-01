'use strict';
/* BUILD 2050 (R-03) — core-paths: the successor of the Go
 * service's exe allowlist + registered-root confinement
 * (manager.go allowedExes, config.go rootSet).
 *
 * MLM's shape (core-paths.js): every engine binary the host
 * spawns is a HARD-CODED install-relative path resolved from
 * this one module, from the install root (the folder containing
 * the app exe — main.js appRoot()). There is no general
 * spawn-anything API: proc-manager accepts only a core-paths
 * KEY, never a renderer-supplied path, so a renderer bug cannot
 * name an arbitrary exe (the bug-guard side-effect of the old
 * pipe gate, preserved per R-02/R-03).
 *
 * The table is in lockstep with three sources, all pinned by
 * the foundation stub suite:
 *   - the Go allowlist (core/cmd/ember-service/manager.go) —
 *     every `spawn`-kind basename below is in allowedExes;
 *   - the renderer's ENGINE_CFG (renderer/controllers.js) —
 *     every engine's folder/exe resolves identically here;
 *   - the packaging scripts (scripts/build-windows.ps1,
 *     scripts/fetch-windows-sidecars.ps1) — every basename is
 *     named there, i.e. exists in the shipped tree (the
 *     allowlist_reconcile_test.go lockstep idea, R-03). */
const path = require('path');

/* key → { folder, exe, kind }
 * kind 'spawn': a proc-manager-spawnable engine binary (Go
 *   allowlist member).
 * kind 'tool': a bundled tool the host runs for a named duty
 *   (tapctl — OpenVPN adapter provisioning/removal, R-16/R-43);
 *   never a proc-manager engine spawn. */
const BINARIES = {
  xray:            { folder: 'xray',      exe: 'xray.exe',             kind: 'spawn' },
  mozillaCore:     { folder: 'core',      exe: 'firefox-vpn-core.exe', kind: 'spawn' },
  tunBridge:       { folder: 'core',      exe: 'ember-tun-bridge.exe', kind: 'spawn' },
  psiphon:         { folder: 'psiphon',   exe: 'psiphon-core.exe',     kind: 'spawn' },
  openvpn:         { folder: 'openvpn',   exe: 'openvpn.exe',          kind: 'spawn' },
  tapctl:          { folder: 'openvpn',   exe: 'tapctl.exe',           kind: 'tool' },
  singbox:         { folder: 'singbox',   exe: 'sing-box.exe',         kind: 'spawn' },
  usque:           { folder: 'usque',     exe: 'usque.exe',            kind: 'spawn' },
  aether:          { folder: 'aether',    exe: 'aether.exe',           kind: 'spawn' },
  lanternd:        { folder: 'lantern',   exe: 'lanternd.exe',         kind: 'spawn' },
  /* BUILD 2050 (B-UR, R-28): the URnetwork vendor CLI — the
   * ONE spawn entry with no Go-allowlist counterpart: the
   * retired service never spawned this exe (it linked the
   * SDK in-process), and the owner's B-UR decision (MLM's
   * vendor-CLI shape) makes it a host child instead. The
   * foundation suite carries this as a named exception, not
   * a silent gap. */
  urnetwork:       { folder: 'urnetwork', exe: 'urnetwork.exe',        kind: 'spawn' },
  amneziawg:       { folder: 'wireguard', exe: 'amneziawg.exe',        kind: 'spawn' },
  ciadpi:          { folder: 'zapret',    exe: 'ciadpi.exe',           kind: 'spawn' },
};

/* createCorePaths(appRoot) — appRoot is the install root (the
 * folder containing the app exe; main.js appRoot()). Every
 * resolution is confined under it by construction: folder and
 * exe come only from the table above. */
function createCorePaths(appRoot) {
  if (!appRoot) throw new Error('core-paths: an install root is required');
  const root = path.resolve(String(appRoot));
  function entry(key) {
    const e = BINARIES[key];
    if (!e) throw new Error('core-paths: unknown binary key ' + JSON.stringify(String(key)));
    return e;
  }
  return {
    root,
    /* Absolute path for a table key — the ONLY way any manager
     * learns where a binary lives. */
    path(key) {
      const e = entry(key);
      return path.join(root, e.folder, e.exe);
    },
    folder(key) { return path.join(root, entry(key).folder); },
    exeName(key) { return entry(key).exe; },
    kind(key) { return entry(key).kind; },
    keys() { return Object.keys(BINARIES); },
    /* Reverse lookup for proc-manager's spawn discipline: a
     * renderer-supplied exe path (the 2049 proc.start shape,
     * kept at the transport edge) is accepted ONLY when it is
     * exactly one of this table's resolved spawn paths under
     * this root (canonicalised like paths.go: separators and
     * case folded, dot segments resolved). Returns the key or
     * null. This is R-03's confinement, kept at the edge until
     * the per-engine managers (other workstreams) pass keys
     * directly. */
    keyForExePath(exePath) {
      const want = canonical(String(exePath || ''));
      if (!want) return null;
      for (const key of Object.keys(BINARIES)) {
        if (BINARIES[key].kind !== 'spawn') continue;
        if (canonical(this.path(key)) === want) return key;
      }
      return null;
    },
  };
}

/* paths.go canonicalPath, lexical half: separators normalised,
 * "." / ".." resolved (a ".." never pops above the anchor),
 * case folded. (The symlink half is dropped deliberately: the
 * comparison targets are this module's own resolved paths.) */
function canonical(p) {
  const s = String(p).replace(/\\/g, '/');
  const rooted = s.startsWith('/');
  const out = [];
  for (const seg of s.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length && !out[out.length - 1].endsWith(':')) out.pop();
      continue;
    }
    out.push(seg);
  }
  return ((rooted ? '/' : '') + out.join('/')).toLowerCase();
}

module.exports = { createCorePaths, BINARIES, canonical };
