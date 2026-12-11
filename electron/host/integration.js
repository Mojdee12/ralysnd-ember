'use strict';
/* BUILD 2050 — Phase 2 Workstream E: the integration wiring.
 *
 * This module is the transport edge's routing table (R-33's
 * successor shape after R-01/R-02/R-04 retired the pipe): the
 * renderer's svc:call verbs are answered by DIRECT in-process
 * calls to the main-process manager modules, keeping every
 * verb's exact name, params and result shape from the 2049
 * pipe contract (server.go). It is deliberately free of
 * Electron imports so the integration stub suite can drive the
 * real routing with managers stubbed at the module boundary.
 *
 * Families wired here (proc.* + shell.log stay in main.js —
 * WS-A landed them against proc-manager directly):
 *   tun.*     → tun-manager      (R-13)
 *   lantern.* → lantern-manager  (R-24…R-27)
 *   sysproxy.*   → the one-shot Go helper ember-sysproxy
 *                  via deps.sysproxyRun (BUILD 2062, H-7 —
 *                  see the sysproxy section below)
 * Exe discipline (R-03 + WS-A's note): the 2049 renderer sends
 * ABSOLUTE exe paths in start params. Managers accept
 * core-paths KEYS (or, for proc-manager, the exact resolved
 * path). The edge converts a renderer-supplied absolute path
 * to its core-paths key here — one conversion point — so no
 * manager ever receives a raw path it would treat as a key.
 * A path that is not a table entry is left untouched: the
 * manager's own confinement refuses it honestly.
 */

/* ---------- killswitch.* (BUILD 2055, WS3 / P-1, re-scoped) ----------
 * The host contract for the kill switch (scan finding
 * W-H1): the renderer sends killswitch.arm {engine} — an
 * engine NAME, never an index or a path. The host resolves
 * the tunnel adapter's interface index for that engine
 * (below), builds the program list (the engine's core exe
 * from core-paths — the ONE program that needs standing
 * egress, so the tunnel can re-establish while the switch is
 * armed), and hands {interfaceIndex, programs} to
 * deps.killswitchRun — the one seam to the one-shot Go
 * helper core/cmd/ember-killswitch (electron/host/
 * killswitch-helper.js), which installs/removes/reads the
 * STATIC WFP ruleset in core/internal/wfp per verb.
 * killswitch.disarm / killswitch.state carry no target. The
 * original design routed the verbs through the Go
 * ember-service over a named pipe; that package is RETIRED
 * (not built or shipped since build 2050), so the
 * service/pipe design is retired with it and the verbs live
 * in the helper instead (build2055-progress.md, 5e
 * RE-SCOPE). An engine the host cannot identify, or an index
 * it cannot resolve, is a NAMED refusal — never a silent
 * no-op, never an arm with a guessed index.
 *
 * Coverage (which engines resolveKillSwitchTarget covers —
 * recorded for the renderer's settings copy):
 *   v2ray   — the TunManager's current ifIndex (tracked from
 *             the bridge helper's "UP … index=<i>" line);
 *   mozilla — the adapter named "Firefox VPN" (the Mozilla
 *             core's AdapterName, tunservice/adapter_windows.go)
 *             in the host's adapter table;
 *   lantern — BUILD 2063 (H-3): the radiance daemon exposes no
 *             adapter identity over its IPC (allowlist is
 *             status/connect/disconnect/servers only), so the
 *             adapter is identified by EVIDENCE, never by a
 *             guessed name: the router snapshots the adapter
 *             table before lantern.start (and before a connect
 *             when no snapshot exists), and at arm time the
 *             Lantern adapter is the ONE adapter that appeared
 *             since the snapshot (Firefox VPN excluded). Zero
 *             or several new adapters is a NAMED refusal — the
 *             switch is never armed on a guessed ifIndex, and
 *             the renderer paints the session as NOT protected.
 * NOT covered: every other engine name, which refuses by name.
 *
 * Leaves behind (H-3, owner security constraint): arming for
 * Lantern installs the SAME static WFP ruleset as V2Ray/
 * Mozilla (core/internal/wfp, D-01): clean quit/user
 * disconnect/toggle-off disarms; a crash while armed leaves
 * the static block until relaunch (boot reconcile disarms)
 * or reboot (BFE stop clears static objects); no persistent
 * firewall rule, no resident service, no auto-connect is
 * added by this coverage. */
const { findAdapterIndex, defaultAdapterTable, defaultAdapterBytes } = require('./tun-manager');
const { TUN_SERVICE_NAME, SERVICE_STATE } = require('./win-service');

const MOZILLA_ADAPTER_NAME = 'Firefox VPN';   // tunservice.AdapterName (adapter_windows.go)
const KILLSWITCH_NO_HELPER_REASON =
  'killswitch: the kill switch helper is not wired in this build';

function killSwitchPrograms(corePaths, exeKey) {
  if (!corePaths || typeof corePaths.path !== 'function' || !corePaths.root) {
    throw new Error('killswitch: core paths are not wired — cannot build the egress program list');
  }
  /* The engine's core exe ONLY: it is the one program that
   * needs standing egress while the switch is armed. The
   * ember-killswitch helper itself is one-shot (spawned per
   * verb, done before any rule matters) and the retired
   * ember-service exe is gone from the list with its package. */
  return [corePaths.path(exeKey)];
}

/* resolveKillSwitchTarget(engine, seams) → { interfaceIndex,
 * programs } for the helper's arm verb, or throws a
 * NAMED Error. seams: { tunManager, ifTable, corePaths } —
 * ifTable() → [{ index, alias, description }] (the host
 * adapter table; tun-manager's defaultAdapterTable in the
 * shipped wiring). Pure apart from the seams, so the stub
 * suite drives it with fixtures. */
function resolveKillSwitchTarget(engine, seams) {
  const s = seams || {};
  const e = String(engine || '');
  const byAdapterName = (adapterName, exeKey) => {
    const table = typeof s.ifTable === 'function' ? s.ifTable() : [];
    const idx = findAdapterIndex(table, adapterName);
    if (!(idx > 0)) {
      throw new Error('killswitch: cannot arm for engine ' + JSON.stringify(e) +
        ': no adapter named ' + JSON.stringify(adapterName) + ' was found');
    }
    return { interfaceIndex: idx, programs: killSwitchPrograms(s.corePaths, exeKey) };
  };
  switch (e) {
    case 'v2ray': {
      const idx = s.tunManager && s.tunManager.ifIndex;
      if (!(idx > 0)) {
        throw new Error('killswitch: cannot arm for engine "v2ray": ' +
          'the TUN bridge has not reported a tunnel interface index');
      }
      return { interfaceIndex: idx, programs: killSwitchPrograms(s.corePaths, 'xray') };
    }
    case 'mozilla': return byAdapterName(MOZILLA_ADAPTER_NAME, 'mozillaCore');
    case 'lantern': {
      const table = typeof s.ifTable === 'function' ? s.ifTable() : [];
      const idx = identifyLanternAdapter(table, s.lanternBaseline, s.lanternPinnedIdentity || null);
      return { interfaceIndex: idx, programs: killSwitchPrograms(s.corePaths, 'lanternd') };
    }
    default:
      throw new Error('killswitch: unknown engine ' + JSON.stringify(e) +
        ' — no tunnel adapter can be identified for it');
  }
}

/* identifyLanternAdapter(table, baselineIndices) → ifIndex
 * (BUILD 2063, H-3). Pure. The Lantern adapter is the single
 * adapter present in `table` whose index was NOT in the
 * pre-daemon baseline and which is not Ember's own Firefox
 * VPN adapter. Anything else — no baseline (daemon adopted
 * already running), no new adapter, or more than one — is a
 * named refusal: arming WFP on a guessed interface could
 * permit the physical NIC and block the tunnel, the exact
 * opposite of a kill switch. */
function adapterIdentity(r) {
  return String((r && r.alias) || '') + '\u0000' + String((r && r.description) || '');
}
function identifyLanternAdapter(table, baseline, pinnedIdentity) {
  const rows = Array.isArray(table) ? table : [];
  /* L-R5: once identified, the adapter's alias+description
   * identity is pinned — later identification matches the
   * IDENTITY (even if Windows renumbered the index), and a
   * foreign adapter reusing the old index never matches. */
  if (pinnedIdentity) {
    const hit = rows.filter(r => r && r.index > 0 && adapterIdentity(r) === pinnedIdentity);
    if (hit.length === 1) return hit[0].index;
    throw new Error('killswitch: cannot arm for engine "lantern": the previously identified Lantern adapter is no longer present — restart Lantern from Ember so its adapter can be re-identified');
  }
  if (!baseline || typeof baseline.has !== 'function') {
    throw new Error('killswitch: cannot arm for engine "lantern": no pre-connect adapter baseline was recorded ' +
      '(the daemon was already running when Ember started) — restart Lantern from Ember so its adapter can be identified');
  }
  /* Baseline may be a Map index->identity (current) or a Set
   * of indices (legacy fixtures). With identities, an index
   * whose identity CHANGED since baseline is a different
   * adapter reusing the index — it counts as fresh only
   * alongside the identity check, never as the old adapter. */
  const isBaselineRow = (r) => {
    if (!baseline.has(r.index)) return false;
    if (typeof baseline.get === 'function') {
      const was = baseline.get(r.index);
      return was == null || was === adapterIdentity(r);
    }
    return true;
  };
  const fresh = rows.filter(r => r && r.index > 0 && !isBaselineRow(r) &&
    String(r.alias || '').toLowerCase() !== MOZILLA_ADAPTER_NAME.toLowerCase() &&
    String(r.description || '').toLowerCase() !== MOZILLA_ADAPTER_NAME.toLowerCase());
  if (fresh.length === 0) {
    throw new Error('killswitch: cannot arm for engine "lantern": no new tunnel adapter appeared since the pre-connect baseline — Lantern\'s adapter could not be identified');
  }
  if (fresh.length > 1) {
    throw new Error('killswitch: cannot arm for engine "lantern": ' + fresh.length +
      ' new adapters appeared since the pre-connect baseline (' +
      fresh.map(r => JSON.stringify(r.alias || r.description || r.index)).join(', ') +
      ') — refusing to guess which one is Lantern\'s');
  }
  return fresh[0].index;
}

/* withExeKey(params, corePaths) → params (a shallow copy when
 * a conversion happened, the original otherwise): params.exe
 * as an absolute path becomes its core-paths key; a value
 * that already IS a key, or names no table entry, passes
 * through unchanged. */
function withExeKey(params, corePaths) {
  const p = params || {};
  if (!corePaths || typeof p.exe !== 'string' || !p.exe) return p;
  if (corePaths.keys().includes(p.exe)) return p;   // already a key
  const key = corePaths.keyForExePath ? corePaths.keyForExePath(p.exe) : null;
  if (!key) return p;
  return Object.assign({}, p, { exe: key });
}

/* createSvcRouter(deps) — deps: { managers: { tun,
 * lantern }, corePaths, boundary? }.
 * boundary (main.js's per-manager exception boundary, R-01
 * layer 2) wraps every manager entry point when supplied:
 * boundary.entry(managerName, label, fn) → fn'.
 * Returns call(method, params) → Promise<result>, with the
 * pipe verbs' exact names/params/result shapes. An unknown
 * method rejects — there is no pipe fallback left to hide it. */
function createSvcRouter(deps) {
  deps = deps || {};
  const m = deps.managers || {};
  const corePaths = deps.corePaths || null;
  const boundary = deps.boundary || null;
  const wrap = (name, fn) => (boundary && typeof boundary.entry === 'function')
    ? boundary.entry(name, 'svc:call', fn) : fn;

  const tunCall = wrap('tun-manager', async (method, params) => {
    const p = params || {};
    switch (method) {
      case 'tun.start': return m.tun.start(withExeKey(p, corePaths));
      case 'tun.stop': return m.tun.stop();
      case 'tun.state': return m.tun.state();
      default: throw new Error('unknown tun method ' + String(method));
    }
  });
  /* BUILD 2063 (H-3): the pre-Lantern adapter baseline for
   * kill-switch identification (identifyLanternAdapter).
   * Snapshotted BEFORE lantern.start spawns the daemon, and
   * before a /vpn/connect when no snapshot exists yet (daemon
   * adopted but adapter not yet created). Kept across
   * disconnects (radiance may keep its adapter while the
   * daemon lives, so a fresh snapshot at reconnect would
   * include it and identify nothing) and cleared only on
   * lantern.stop, so a stale baseline from a previous daemon
   * life can never identify the wrong adapter. In-memory only: a crash loses it, and the boot
   * reconcile disarms any stale static block (app.js). */
  let lanternBaseline = null;
  let lanternPinnedIdentity = null; // L-R5
  const snapshotLanternBaseline = () => {
    try {
      const rows = ifTable();
      lanternBaseline = new Map((Array.isArray(rows) ? rows : [])
        .filter(r => r && r.index > 0)
        .map(r => [r.index, adapterIdentity(r)]));
    } catch { lanternBaseline = null; }
  };
  const identifyAndPinLantern = () => {
    const table = ifTable();
    const idx = identifyLanternAdapter(table, lanternBaseline, lanternPinnedIdentity);
    const row = (Array.isArray(table) ? table : []).find(r => r && r.index === idx);
    if (row) lanternPinnedIdentity = adapterIdentity(row);
    return idx;
  };
  const lanternCall = wrap('lantern-manager', async (method, params) => {
    const p = params || {};
    switch (method) {
      case 'lantern.start': {
        /* L-R5: re-snapshotting while the daemon already runs
         * would include its adapter in the baseline and make
         * arming refuse — only snapshot for a fresh daemon. */
        let running = false;
        try { running = !!(m.lantern.state && m.lantern.state().running); } catch { running = false; }
        if (!running || !lanternBaseline) snapshotLanternBaseline();
        return m.lantern.start(withExeKey(p, corePaths));
      }
      case 'lantern.stop': lanternBaseline = null; lanternPinnedIdentity = null; return m.lantern.stop();
      case 'lantern.state': return m.lantern.state();
      case 'lantern.adapterStats': {
        /* BUILD 2063 (H-6): real session bytes for Lantern.
         * The daemon exposes no counters, but its TUN adapter
         * does (GetIfEntry2 In/OutOctets, the tun-manager
         * counters shape). The adapter is the same
         * baseline-identified one the kill switch arms on;
         * unidentified = named refusal, never guessed bytes.
         * deps.adapterBytes is the test seam. */
        const idx = identifyAndPinLantern();
        const read = typeof deps.adapterBytes === 'function' ? deps.adapterBytes : defaultAdapterBytes();
        const r = read(idx);
        if (!r || !r.ok) throw new Error('lantern: adapter counters unavailable for interface ' + idx);
        return { interfaceIndex: idx, upBytes: r.up, downBytes: r.down };
      }
      case 'lantern.call': {
        const path = String(p.path || '');
        if (path === '/vpn/connect' && !lanternBaseline) snapshotLanternBaseline();
        return m.lantern.call(p);
      }
      default: throw new Error('unknown lantern method ' + String(method));
    }
  });
  /* BUILD 2060 (engine-2060-v2ray) — the v2ray family routes to the
   * host-side V2Ray manager (host/v2ray-manager.js), constructed lazily
   * with the shipped corePaths so no main.js edit is needed: the
   * manager resolves the xray.exe path from corePaths itself. Verbs:
   *   v2ray.fetchSubscription {url} → {url, text, status}
   *   v2ray.pingProfile {configText, socksPort, url?} → {ms, status}
   *   v2ray.speedTest {configText, socksPort, url} → {bytesPerSecond, bytes, ms, status}
   *   v2ray.validateConfig {configText} → {valid: true}
   *   v2ray.readStats {port?} → {upBytes, downBytes}
   * Every verb fails loudly with a plain-language reason; none of them
   * leaves anything behind (see the manager header). */
  let cachedV2ray = null;
  const v2rayCall = wrap('v2ray-manager', async (method, params) => {
    if (!cachedV2ray) {
      const { createV2rayManager } = require('./v2ray-manager');
      cachedV2ray = createV2rayManager({ corePaths, job: deps.job || null, geoAssets: deps.geoAssets || null }); // H-R3 job; BUILD 2064 (L-1) geo env
    }
    const p = params || {};
    switch (method) {
      case 'v2ray.fetchSubscription': return cachedV2ray.fetchSubscription(p);
      case 'v2ray.pingProfile': return cachedV2ray.pingProfile(p);
      case 'v2ray.cancelPingRun': return cachedV2ray.cancelPingRun(p);
      case 'v2ray.cancelPingRunSync': return cachedV2ray.cancelPingRunSync(p); // RR-4 quit-sync body
      case 'v2ray.pingBatch': return cachedV2ray.pingBatch(p);
      case 'v2ray.pingBatchState': return cachedV2ray.pingBatchState(p);
      case 'v2ray.speedTest': return cachedV2ray.speedTest(p);
      case 'v2ray.validateConfig': return cachedV2ray.validateConfig(p);
      case 'v2ray.readStats': return cachedV2ray.readStats(p);
      default: throw new Error('unknown v2ray method ' + String(method));
    }
  });
  /* deps.killswitchRun(verb, target) → Promise<result>: the
   * host's seam to the one-shot Go helper ember-killswitch
   * (the killswitch verbs live there — static WFP rules
   * are installed by the elevated helper per verb, not by a
   * daemon). deps.ifTable overrides the adapter table (the
   * stub suite's seam); the shipped default is tun-manager's
   * GetIfEntry2 sweep. */
  let cachedIfTable = null;
  const ifTable = () => {
    if (typeof deps.ifTable === 'function') return deps.ifTable();
    if (!cachedIfTable) cachedIfTable = defaultAdapterTable();
    return cachedIfTable();
  };
  const killswitchCall = wrap('killswitch-helper', async (method, params) => {
    const p = params || {};
    const run = deps.killswitchRun;
    if (typeof run !== 'function') throw new Error(KILLSWITCH_NO_HELPER_REASON);
    switch (method) {
      case 'killswitch.arm': {
        const target = resolveKillSwitchTarget(p.engine, {
          tunManager: m.tun, ifTable, corePaths, lanternBaseline, lanternPinnedIdentity,
        });
        if (p.engine === 'lantern') { // L-R5 pin identity on first identification
          const row = ifTable().find(r => r && r.index === target.interfaceIndex);
          if (row) lanternPinnedIdentity = adapterIdentity(row);
        }
        return run('arm', target);
      }
      case 'killswitch.disarm': return run('disarm');
      case 'killswitch.state': return run('state');
      default: throw new Error('unknown killswitch method ' + String(method));
    }
  });
  /* ---------- sysproxy.* (BUILD 2062, H-7) ----------
   * The host contract for the system proxy in V2Ray Proxy
   * capture mode: the renderer sends sysproxy.set {server} —
   * a ProxyServer VALUE, e.g. "socks=127.0.0.1:10808" (the
   * socks= form: Xray's inbound is SOCKS-only, so a bare
   * host:port would be read by WinINET as an HTTP proxy for
   * every protocol and fail against it) — and the host hands
   * it to deps.sysproxyRun — the one seam to the one-shot Go
   * helper core/cmd/ember-sysproxy (electron/host/
   * sysproxy.js), which writes the current user's Internet
   * Settings in core/internal/desktop (the arman shape:
   * the previous setting is backed up under
   * Software\FirefoxVPN\PreviousProxy and restored by
   * restore, WinINET is announced). sysproxy.restore
   * {server} restores the backed-up setting, but only while
   * the current setting is still this program's — a setting
   * another program replaced is left alone. sysproxy.clear
   * turns the system proxy off, whoever set it; sysproxy.
   * state {server} reads the current setting. A missing
   * server is a NAMED refusal — never a set with a guessed
   * value. */
  const SYSPROXY_NO_HELPER_REASON =
    'sysproxy: the system proxy helper is not wired in this build';
  const sysproxyCall = wrap('sysproxy-helper', async (method, params) => {
    const p = params || {};
    const run = deps.sysproxyRun;
    if (typeof run !== 'function') throw new Error(SYSPROXY_NO_HELPER_REASON);
    switch (method) {
      case 'sysproxy.set': {
        if (!p.server || typeof p.server !== 'string') {
          throw new Error('sysproxy: set needs a server (the ProxyServer value)');
        }
        return run('set', { server: p.server });
      }
      case 'sysproxy.restore': {
        if (!p.server || typeof p.server !== 'string') {
          throw new Error('sysproxy: restore needs a server (the ProxyServer value)');
        }
        return run('restore', { server: p.server });
      }
      case 'sysproxy.clear': return run('clear');
      case 'sysproxy.state': {
        if (!p.server || typeof p.server !== 'string') {
          throw new Error('sysproxy: state needs a server (the ProxyServer value)');
        }
        return run('state', { server: p.server });
      }
      default: throw new Error('unknown sysproxy method ' + String(method));
    }
  });
  /* BUILD 2064 (L-1): geo.* — user-initiated geoip/geosite
   * update (host/geo-assets.js). status is read-only; update
   * fetches the pinned release zip; reset returns to bundled.
   * No verb here runs on a timer or at boot. */
  const geoCall = wrap('geo-assets', async (method) => {
    const g = deps.geoAssets || null;
    if (!g) throw new Error('geo: geo data update is not wired in this build');
    switch (method) {
      case 'geo.status': return g.status();
      case 'geo.update': return g.update();
      case 'geo.reset': return g.reset();
      default: throw new Error('unknown geo method ' + String(method));
    }
  });
  return async function svcRouter(method, params) {
    if (typeof method !== 'string') throw new Error('unknown method ' + String(method));
    const family = method.split('.')[0];
    switch (family) {
      case 'tun': return tunCall(method, params);
      case 'lantern': return lanternCall(method, params);
      case 'v2ray': return v2rayCall(method, params);
      case 'killswitch': return killswitchCall(method, params);
      case 'sysproxy': return sysproxyCall(method, params);
      case 'geo': return geoCall(method, params);
      default: throw new Error('unknown method ' + String(method));
    }
  };
}

/* buildConvergeDeps(deps) — the R-40 converge-on-start seams
 * (WS-B §5 item 4), wired to the REAL implementations that
 * exist in this build and NOTHING else:
 *
 *   REAL:  step 2 system-proxy release (fix round 1, B-5 —
 *                 detect-and-release of OUR OWN stranded shape
 *                 only, over main.js's WinINET proxySeam; see
 *                 the step-2 wiring below)
 *          step 3 orphan list/kill (reap.js createProcessSeam —
 *                 WS-F closed WS-E's leftover: listProcesses /
 *                 enableDebugPrivilege / killProcess over the
 *                 real Toolhelp32/token FFI on win32, /proc on
 *                 Linux; engineImages = core-paths exe names,
 *                 ownedPids = proc-manager's live children)
 *          step 4 stranded-TUN observation (BUILD 2059 Phase 4,
 *                 D-29 — win-service.js queries FirefoxVPNTun
 *                 via SCM; a RUNNING service with no live TUN
 *                 session in this host is a stranded session,
 *                 stopped on clear with a live-session re-check)
 *          step 5 AWG residue enumeration (BUILD 2059 Phase 4,
 *                 D-29 — win-service.js lists every
 *                 AmneziaWGTunnel$* service; only Ember-owned
 *                 ones (binary path under the install root)
 *                 are reported and removed; a foreign
 *                 AmneziaWG client's tunnels are left alone)
 *          step 8 lanternState (LanternManager.state)
 *   ABSENT (skip-and-log — the Converge module skips a step
 *   whose seam is missing and the wiring logs the absence at
 *   startup; NEVER faked):
 *          (none — steps 4/5 were wired in Phase 4; the
 *          OpenVPN-adapter sub-leg of step 5 has NO host seam
 *          by design: the adapter is removed at uninstall by
 *          the tapctl duty (uninstall-cleanup.js duty 2, D-18
 *          one-cycle), not by converge — an orphaned adapter
 *          with no service driving it is inert, and converge
 *          never deletes devices.)
 *   DELETED with the 2059 engine cut: step 1 aether-guard,
 *   step 6 OpenVPN mgmt pw/log sweep, step 7 warp/wg stores.
 * deps: { log, lanternManager, processSeam, corePaths,
 *         procManager, tunManager, winService, stateDir? ,
 *         fsImpl? } */
function buildConvergeDeps(deps) {
  deps = deps || {};
  const log = deps.log || { log: () => {} };
  const fsImpl = deps.fsImpl || require('fs');
  const out = { log };
  if (deps.stateDir) out.stateDir = deps.stateDir;

  /* Step 3 — REAL (WS-F): the reap/proc process seam. Converge
   * enables SeDebugPrivilege BEFORE any kill attempt (its own
   * normative order); this wiring only supplies the operations. */
  if (deps.processSeam && typeof deps.processSeam.listProcesses === 'function'
      && typeof deps.processSeam.killProcess === 'function') {
    out.listProcesses = () => deps.processSeam.listProcesses();
    out.killProcess = (pid) => deps.processSeam.killProcess(pid);
    if (typeof deps.processSeam.enableDebugPrivilege === 'function') {
      out.enableDebugPrivilege = () => deps.processSeam.enableDebugPrivilege();
    }
    if (deps.corePaths && typeof deps.corePaths.keys === 'function') {
      out.engineImages = deps.corePaths.keys().map((k) => deps.corePaths.exeName(k));
    }
    if (deps.procManager && typeof deps.procManager.states === 'function') {
      const pm = deps.procManager;
      out.ownedPids = () => new Set(pm.states().filter((s) => s.running && s.pid > 0).map((s) => s.pid));
    }
  }
  /* Step 2 — REAL (FIX ROUND 1, B-5), narrowly: detect-and-
   * release of OUR OWN stranded shape only. The seam
   * (deps.proxySeam: { readSystemProxy, releaseSystemProxy,
   * isListening }) is wired by main.js on win32 over the
   * current user's WinINET registry values; knownSocksPorts is
   * the fixed port block (§2.7) — a proxy pointing anywhere
   * else is foreign and left strictly alone (Converge's own
   * rule). Journal-before-change is Converge's discipline. */
  const { EMBER_KNOWN_SOCKS_PORTS } = require('./converge');
  out.knownSocksPorts = EMBER_KNOWN_SOCKS_PORTS;
  if (deps.proxySeam && typeof deps.proxySeam.readSystemProxy === 'function'
      && typeof deps.proxySeam.releaseSystemProxy === 'function') {
    out.readSystemProxy = () => deps.proxySeam.readSystemProxy();
    out.releaseSystemProxy = () => deps.proxySeam.releaseSystemProxy();
    if (typeof deps.proxySeam.isListening === 'function') {
      out.isListening = (port) => deps.proxySeam.isListening(port);
    }
  }
  /* Step 8 — REAL. */
  if (deps.lanternManager && typeof deps.lanternManager.state === 'function') {
    out.lanternState = () => deps.lanternManager.state();
  }
  /* Step 4 — REAL (BUILD 2059 Phase 4, D-29): the stranded-TUN
   * observer. winService.query(TUN_SERVICE_NAME) is the SCM
   * observation; a RUNNING service with no live TUN session in
   * this host is a stranded session from a crashed run (the
   * bridge died with the host, the service stayed up). The
   * clear re-checks the live session immediately before
   * stopping, so a connect that started between the
   * observation and the clear is never torn down; a failed
   * stop THROWS, so the step reports FAILED and the journal
   * entry stays pending instead of settling 'applied' over a
   * service that is still running. Requires BOTH seams —
   * without the tunManager the live-session question cannot
   * be answered and the step stays absent (fail closed). */
  if (deps.winService && typeof deps.winService.query === 'function'
      && typeof deps.winService.stopService === 'function'
      && deps.tunManager && typeof deps.tunManager.state === 'function') {
    const winService = deps.winService;
    const tunManager = deps.tunManager;
    const liveTunSession = () => {
      try {
        const st = tunManager.state();
        return !!(st && (st.state === 'starting' || st.state === 'up'));
      } catch {
        /* A state read that throws is treated as LIVE — never
         * clear on doubt. */
        return true;
      }
    };
    out.tunResidue = async () => {
      const q = await winService.query(TUN_SERVICE_NAME);
      // BUILD 2059 Phase 4 scan F3: a `sc query` error is NOT
      // "no stranded service" — it THROWS, so the step reports
      // FAILED instead of settling a silent clean over a query
      // that never answered (step 5's enumerator throws the
      // same way — win-service.js listServiceEntries).
      if (q.error) throw new Error('FirefoxVPNTun query failed: ' + q.error);
      if (q.absent || q.state !== SERVICE_STATE.RUNNING) return [];
      if (liveTunSession()) return [];
      return [{ id: 'firefox-vpn-tun',
        detail: 'FirefoxVPNTun RUNNING with no live TUN session in this host (stranded session from a previous run)' }];
    };
    out.clearTunResidue = async () => {
      if (liveTunSession()) {
        throw new Error('a TUN session went live between the observation and the clear — the stranded service is left alone');
      }
      const r = await winService.stopService(TUN_SERVICE_NAME);
      if (!r || !r.stopped) throw new Error('FirefoxVPNTun did not stop: ' + ((r && r.error) || 'unknown'));
    };
  }
  /* Step 5 — REAL (BUILD 2059 Phase 4, D-29): the vendor-tunnel
   * residue enumerator. winService lists every
   * AmneziaWGTunnel$* service with its STATE (the read-only
   * enumerator, first); an item is reported only when the
   * tunnel is Ember-owned (its binary path sits under the
   * install root — win-service.js) — a foreign AmneziaWG
   * client's tunnels are left strictly alone. The clear
   * re-validates ownership at clear time and stop-proves +
   * deletes; a failure THROWS (same journal discipline as
   * step 4). The OpenVPN-adapter sub-leg stays unwired by
   * design (see the module doc above). */
  if (deps.winService && typeof deps.winService.listAmneziaWGTunnels === 'function'
      && typeof deps.winService.removeService === 'function'
      && typeof deps.winService.isEmberOwnedService === 'function'
      && deps.corePaths && deps.corePaths.root) {
    const winService = deps.winService;
    const installRoot = deps.corePaths.root;
    out.awgResidue = async () => {
      const tunnels = await winService.listAmneziaWGTunnels();
      const items = [];
      for (const t of tunnels) {
        if (!(await winService.isEmberOwnedService(t.name, installRoot))) continue;
        items.push({ id: t.name,
          detail: 'Ember-owned AmneziaWG tunnel service, state ' + t.state +
            ' (no WG driver survives in this build — residue from a pre-2059 install)' });
      }
      return items;
    };
    out.clearAwgResidue = async (item) => {
      const name = item && item.id;
      if (!name) throw new Error('AWG residue item carries no service name');
      if (!(await winService.isEmberOwnedService(name, installRoot))) {
        throw new Error(name + ' is not Ember-owned (binary path moved or unreadable) — left alone');
      }
      const r = await winService.removeService(name);
      if (!r || !r.removed) throw new Error('could not remove ' + name + ': ' + ((r && r.error) || 'unknown'));
    };
  }
  return out;
}

/* The skip-and-log lines for the genuinely-absent converge
 * seams: emitted ONCE at wiring time so the host log states,
 * on every launch, exactly which R-40 steps have no real
 * implementation in this build (never silently, never faked).
 * BUILD 2059 Phase 4 (D-29): EMPTY — steps 4 (stranded-TUN
 * observer) and 5 (AWG residue enumeration) were wired in
 * Phase 4, so no R-40 step is absent any more. The list stays
 * (and stays empty) as the record: a future step that loses
 * its seam re-appears here, and the stub suites lock the
 * length at 0. */
const CONVERGE_ABSENT_SEAMS = [];
function logAbsentConvergeSeams(log) {
  const l = log || { log: () => {} };
  for (const [name, why] of CONVERGE_ABSENT_SEAMS) {
    try { l.log('ember-host: converge seam ABSENT (skip-and-log): ' + name + ' — ' + why); } catch {}
  }
}

module.exports = {
  createSvcRouter, buildConvergeDeps, logAbsentConvergeSeams,
  withExeKey, CONVERGE_ABSENT_SEAMS,
  resolveKillSwitchTarget, identifyLanternAdapter,
  MOZILLA_ADAPTER_NAME, KILLSWITCH_NO_HELPER_REASON,
};
