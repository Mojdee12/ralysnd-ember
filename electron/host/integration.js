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
 *   killswitch.* → the one-shot Go helper ember-killswitch
 *                  via deps.killswitchRun, with host-side
 *                  adapter-index resolution (BUILD 2055,
 *                  WS3 re-scope — see the killswitch section
 *                  below)
 *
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
 * PERSISTENT WFP ruleset in core/internal/wfp per verb.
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
 *             in the host's adapter table.
 * NOT covered: every other engine name, which refuses by name. */
const { findAdapterIndex, defaultAdapterTable } = require('./tun-manager');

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
    default:
      throw new Error('killswitch: unknown engine ' + JSON.stringify(e) +
        ' — no tunnel adapter can be identified for it');
  }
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
  const lanternCall = wrap('lantern-manager', async (method, params) => {
    const p = params || {};
    switch (method) {
      case 'lantern.start': return m.lantern.start(withExeKey(p, corePaths));
      case 'lantern.stop': return m.lantern.stop();
      case 'lantern.state': return m.lantern.state();
      case 'lantern.call': return m.lantern.call(p);
      default: throw new Error('unknown lantern method ' + String(method));
    }
  });
  /* deps.killswitchRun(verb, target) → Promise<result>: the
   * host's seam to the one-shot Go helper ember-killswitch
   * (the killswitch verbs live there — persistent WFP rules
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
          tunManager: m.tun, ifTable, corePaths,
        });
        return run('arm', target);
      }
      case 'killswitch.disarm': return run('disarm');
      case 'killswitch.state': return run('state');
      default: throw new Error('unknown killswitch method ' + String(method));
    }
  });
  return async function svcRouter(method, params) {
    if (typeof method !== 'string') throw new Error('unknown method ' + String(method));
    const family = method.split('.')[0];
    switch (family) {
      case 'tun': return tunCall(method, params);
      case 'lantern': return lanternCall(method, params);
      case 'killswitch': return killswitchCall(method, params);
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
 *          step 8 lanternState (LanternManager.state)
 *   ABSENT (skip-and-log — the Converge module skips a step
 *   whose seam is missing and the wiring logs the absence at
 *   startup; NEVER faked):
 *          step 4 stranded-TUN observation — no host-side
 *                 FirefoxVPNTun session observer exists
 *          step 5 AWG/OpenVPN residue enumeration — no service
 *                 enumeration seam exists in the managers
 *   DELETED with the 2059 engine cut: step 1 aether-guard,
 *   step 6 OpenVPN mgmt pw/log sweep, step 7 warp/wg stores.
 * deps: { log, lanternManager, processSeam, corePaths,
 *         procManager, stateDir? , fsImpl? } */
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
  return out;
}

/* The skip-and-log lines for the genuinely-absent converge
 * seams: emitted ONCE at wiring time so the host log states,
 * on every launch, exactly which R-40 steps have no real
 * implementation in this build (never silently, never faked). */
const CONVERGE_ABSENT_SEAMS = [
  ['stranded-TUN residue (step 4)', 'no host-side FirefoxVPNTun session observer exists in this build'],
  ['AWG/OpenVPN residue (step 5)', 'no AmneziaWG-service / adapter residue enumeration seam exists in the managers'],
];
function logAbsentConvergeSeams(log) {
  const l = log || { log: () => {} };
  for (const [name, why] of CONVERGE_ABSENT_SEAMS) {
    try { l.log('ember-host: converge seam ABSENT (skip-and-log): ' + name + ' — ' + why); } catch {}
  }
}

module.exports = {
  createSvcRouter, buildConvergeDeps, logAbsentConvergeSeams,
  withExeKey, CONVERGE_ABSENT_SEAMS,
  resolveKillSwitchTarget,
  MOZILLA_ADAPTER_NAME, KILLSWITCH_NO_HELPER_REASON,
};
