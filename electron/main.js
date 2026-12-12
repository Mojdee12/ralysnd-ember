'use strict';
/* Ralysnd Ember — Electron main process.
 * BUILD 2050 (D10): the elevated host IS the app — main-process
 * manager modules (electron/host/) own engine state and every
 * engine child, and the renderer's svc:call verbs are answered
 * by direct in-process calls to them (R-01/R-02/R-04: the
 * named pipe, its hello/service.status verbs and the
 * svc:install flow are retired; there is no second process).
 * Also here: the persistent store, the safeStorage secret
 * vault and the updater guard. */
const { app, BrowserWindow, Tray, Menu, safeStorage, shell, nativeImage, screen, dialog, session, globalShortcut } = require('electron');
const net = require('net');
const os = require('os');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const https = require('https');
if (process.env.EMBER_NO_SANDBOX === '1') app.commandLine.appendSwitch('no-sandbox');

const SHOOT = process.argv.includes('--shoot') || process.env.EMBER_SHOOT === '1';

/* ---------- BUILD 2050 host foundation (Workstream A) ----------
 * The elevated host: main-process manager modules own engine
 * state and every engine child (delta2050-architecture §2.1).
 * The host log opens FIRST (diary-first, R-31) at the old
 * service.log path; core-paths (R-03) is the only source of
 * engine binary paths; proc-manager (R-05…R-11) is the single
 * spawn owner; every manager entry point and child-event
 * callback runs inside a per-manager exception boundary and
 * the last-resort policy is log → sync settle → exit (R-01). */
const { HostLog, readServiceLogTail, clearServiceLog: clearServiceLogImpl } = require('./host/host-log');
/* BUILD 2062 (O-6): thin local binding for the dep-wiring lock (T18/H3
 * only recognises a `function <name>` / `const <name>` binding in this
 * file — a destructured import does not count). Behaviour is the
 * host-log implementation, unchanged. */
function clearServiceLog(opts) { return clearServiceLogImpl(opts); }
const { createCorePaths } = require('./host/core-paths');
const { createJobBackend } = require('./host/job-object');
const { createReaper, createProcessSeam } = require('./host/reap');
const { createTestControl, isTestMode } = require('./host/test-control');
const { createHttpApi } = require('./host/http-api');
const { createBoundary, installUncaughtPolicy } = require('./host/manager-boundary');
const { ProcManager } = require('./host/proc-manager');
/* BUILD 2064 (L-1): geo user-asset update (pinned zip, hash-
 * verified, atomic activate under userData/geo-assets). The
 * userData dir is read lazily — the packaged setPath below runs
 * after this construction. */
const { createGeoAssets } = require('./host/geo-assets');
const { TunManager } = require('./host/tun-manager');
const { LanternManager, isLanternDataPath } = require('./host/lantern-manager');
/* BUILD 2060 (engine phase): the Mozilla tailer is DELETED —
 * the core's log API replaces file tailing (driver logs()
 * polling, mozillaStartViaDriver below). The host constructs
 * the arman driver here: MozillaCoreProcess owns the core's
 * spawn/adopt/move/stop, MozillaCoreApi is the typed client
 * the HTTP API exposes (see mozillaDriverApi). */
const { MozillaCoreProcess, MozillaCoreApi, MozillaCoreLocator } = require('./host/mozilla-arman-driver');
const { Converge } = require('./host/converge');
const { QuitSettle } = require('./host/quit-settle');
const { createSvcRouter, buildConvergeDeps, logAbsentConvergeSeams,
  withExeKey } = require('./host/integration');
/* BUILD 2055 (WS3 re-scope): the host's seam to the one-shot
 * Go kill switch helper (core/cmd/ember-killswitch) — the
 * router hands it each killswitch verb; the helper installs
 * the static WFP rules per verb and exits. */
const { createKillswitchRun, killswitchExePath, killswitchDisarmSync } = require('./host/killswitch-helper');
/* BUILD 2062 (H-7): the host's seam to the one-shot Go
 * system-proxy helper (core/cmd/ember-sysproxy) — the router
 * hands it each sysproxy verb; the helper writes the user's
 * Internet Settings (backup/restore + WinINET announce) and
 * exits. */
const { createSysproxyRun, sysproxyExePath, sysproxyRestoreSync } = require('./host/sysproxy');
/* BUILD 2059 Phase 4 (D-02/D-29): the host's seam to the
 * Service Control Manager (sc.exe) — the FirefoxVPNTun
 * on-demand start/stop and the vendor-tunnel sweep. */
const { createWinService } = require('./host/win-service');
/* BUILD 2053 (Mozilla, M1): the sign-in view gate + success
 * intercept live in a pure module (no Electron imports) so the
 * CI contract leg pins the SAME predicate main enforces. */
const { isMozillaSignInUrl, mozillaSignInSuccessResult } = require('./signin-view-gate.cjs');

/* R-36 tier (a): under EMBER2050_NO_SYSTEM=1 the host performs
 * no system-touching startup/shutdown work — converge-on-start
 * is not run and the quit settle wiring is skipped. */
const NO_SYSTEM = process.env.EMBER2050_NO_SYSTEM === '1';

const hostLog = new HostLog({});
/* SCAN 2050 F-02: whenever EMBER2050_NO_SYSTEM=1 takes effect,
 * the host log SAYS SO, naming the duty it disabled — a launch
 * whose converge/settle silently never ran is indistinguishable
 * from a healthy one in the log the owner reads. Called at each
 * point the flag actually bites (converge gate, before-quit,
 * session-end). */
function logNoSystem(effect) {
  try {
    hostLog.log('ember-host: EMBER2050_NO_SYSTEM=1 — ' + effect +
      ' DISABLED by the test-mode flag (R-36 tier a); this launch performs no such system work');
  } catch {}
}
const hostBoundary = createBoundary(hostLog);
const corePaths = createCorePaths(appRoot());
const geoAssets = createGeoAssets({ corePaths, userDataDir: () => app.getPath('userData') }); // BUILD 2064 (L-1)
const jobBackend = createJobBackend({ log: hostLog });
/* FIX ROUND 1 (W-1): the backend's availability is proven, not
 * announced — probe() loads koffi, creates/configures the job
 * and assigns a real disposable sleeper before any log line
 * claims the kill-on-host-death guarantee.
 * FIX ROUND 2 (W-a wart): the probe SPAWNS that sleeper, so it
 * is launch-only work — it runs via runMainEntry's
 * beforeLaunch hook (below), never at module top level, so
 * --uninstall-cleanup mode spawns nothing. The function is
 * only DEFINED here; engines spawn solely inside the launch
 * path, which beforeLaunch precedes, so the proof still lands
 * before any engine can start. */
function probeJobBackend() {
  try {
    const { spawn: _spawnProbe } = require('child_process');
    const proven = typeof jobBackend.probe === 'function'
      ? jobBackend.probe(() => _spawnProbe(process.execPath, ['-e', 'setTimeout(()=>{},5000)'], { windowsHide: true, stdio: 'ignore' }))
      : jobBackend.available;
    hostLog.log('ember-host: kill-on-host-death backend: ' + jobBackend.name + ' (' + jobBackend.detail + ')' +
      (proven ? '' : ' — NOT PROVEN on this host; assignment failures will be logged per spawn'));
  } catch (e) {
    hostLog.log('ember-host: kill-on-host-death backend probe FAILED: ' + String((e && e.message) || e));
  }
}
/* BUILD 2059 Phase 2: the ONE svc:event sink is now the HTTP
 * API server's WS broadcast (host/http-api.js) — manager/proc
 * events reach the renderer over the single /ws push channel
 * as the same {v:1, event, data} envelopes (R-33). The emit
 * call sites in the managers do NOT change; only this sink
 * does. wsBroadcast is set once the server starts in
 * whenReady; events emitted before then have no client and
 * are dropped. */
let wsBroadcast = null;
let httpApiPort = 0;
const emitSvcEvent = (ev) => { try { if (typeof wsBroadcast === 'function') wsBroadcast(ev); } catch {} };
/* BUILD 2050 (WS-B §5 item 3): RETIRED in BUILD 2060 — the
 * Mozilla drain-before-exit gate died with the tailer (the
 * driver polls the core's log API instead; see
 * mozillaStartViaDriver). proc-manager's emit sink is the
 * plain R-33 sink now. */
const procManager = new ProcManager({
  corePaths, log: hostLog, boundary: hostBoundary, geoAssets, // BUILD 2064 (L-1)
  job: jobBackend, reaper: createReaper({ log: hostLog }),
  emit: emitSvcEvent,
  /* R-07 exception + WS-B §5 item 1: Lantern paths are NEVER
   * created by the generic ensureSpawnDirs — lantern-manager's
   * R-24 prepare/repair owns %ProgramData%\Lantern and its
   * logs subdir. The skip is lantern-manager's own
   * isLanternDataPath, so the generic duty can never create a
   * Lantern path even where prepare was bypassed. */
  skipSpawnDir: isLanternDataPath,
});

/* ---------- BUILD 2050 managers (Workstreams B + C) ----------
 * One instance per family, constructed once here; the
 * transport edge below routes the pipe-era verbs to them
 * in-process with the verbs' exact names/params/result
 * shapes. */
/* WS-F (R-40 step 3): the real reap/proc seam converge was
 * missing — enumerate processes by image+PID, enable
 * SeDebugPrivilege, kill by PID (host/reap.js). */
const processSeam = createProcessSeam({ log: hostLog });
/* BUILD 2054 (F3): the TUN manager exempts the app's own
 * executable from the Mozilla session's tunnel (the sign-in
 * view must load while that tunnel is up) — the name is the
 * packaged exe's basename, resolved here where the process
 * identity is known. */
/* BUILD 2059 Phase 4 (D-02/D-29): the one SCM seam for the
 * TUN service + vendor-tunnel sweep — win32 only; on any
 * other platform the managers run without it (skip-and-log),
 * so sc.exe is never spawned off Windows. */
const winService = process.platform === 'win32' ? createWinService({ log: hostLog }) : null;
const tunManager = new TunManager({ proc: procManager, log: hostLog, emit: emitSvcEvent,
  appExeName: path.basename(process.execPath), tunService: winService });
const lanternManager = new LanternManager({ corePaths, log: hostLog, procManager });
/* R-39 quit settle: Lantern disconnect-then-stop, then
 * proc-manager's serial stopAll, bounded; syncSettle is the
 * session-end / last-resort path. */
/* BUILD 2062 (H-3): one shared kill-switch run function — the
 * svcRouter's killswitch verbs AND the quit settle's disarm use
 * the same helper, so a quit always disarms through the shipped
 * path (never a parallel one). */
const killswitchExe = killswitchExePath(corePaths);
const killswitchRun = createKillswitchRun({ exePath: killswitchExe });
/* BUILD 2062 (H-7): one shared system-proxy run function —
 * the svcRouter's sysproxy verbs AND the quit settle's
 * restore use the same helper, so a quit always restores
 * through the shipped path (never a parallel one). The
 * wrapper tracks the server this session set: the settle's
 * restore needs it (the helper restores only while the
 * current setting is still this program's), and a restore /
 * clear clears it. A null server means nothing was set this
 * session and the settle's restore is a no-op. */
const sysproxyExe = sysproxyExePath(corePaths);
const sysproxyRunRaw = createSysproxyRun({ exePath: sysproxyExe });
let sysproxyServer = null;
/* BUILD 2067 fix ADV7-1 (adversarial round-7 Medium), host
 * half: the renderer now serializes its set/restore observer
 * (app.js sysproxyCall), but the quit settle's restore enters
 * HERE, outside that chain — a set helper still in flight at
 * quit had not assigned the tracker yet (it was assigned only
 * after the helper resolved), so the settle took its null
 * branch and the held set then landed after quit, leaving
 * the system proxy on a dead local SOCKS. Every helper verb
 * now runs on one serialized chain (the killSwitchCall
 * shape) and the tracker is assigned at set ISSUE: the quit
 * restore queues behind a held set and removes what it
 * lands. A set that then fails keeps the tracker — the
 * settle's restore is an ours:false no-op if nothing was
 * set, and cleans up if the helper set partially before
 * failing. The renderer is still alive while before-quit
 * holds the settle, so a set queued on the RENDERER chain
 * could issue during the settle, after the quit restore
 * queued here, and land after it — the quit restore
 * therefore SEALS the verbs: a set issued after the seal is
 * refused as an ours:false no-op and never reaches the
 * helper (a set issued before the seal is already queued
 * ahead of the quit restore and is removed by it). Leaves
 * behind after quit: no system proxy on the held-settle
 * path; the deadline sync path is sealed the same way
 * (ADV8-3, at the settle wiring below) and the
 * converge-on-start stranded release remains the
 * last-resort backstop. */
let sysproxyChain = Promise.resolve();
let sysproxySetSeq = 0;
let sysproxySealed = false;
async function sysproxyRun(verb, target) {
  if (verb === 'set' && sysproxySealed) {
    return { enabled: false, server: '', ours: false, taken: false, takenBy: '' };
  }
  if (verb === 'set' && target && target.server) {
    sysproxyServer = String(target.server);
    sysproxySetSeq++;
  }
  /* A restore issued before a newer set must not clear the
   * newer set's tracker when it settles (same server string):
   * the quit restore reads the tracker, and a cleared tracker
   * would no-op while the queued set lands after quit. */
  const setSeqAtIssue = sysproxySetSeq;
  /* BUILD 2067 fix ADV8-3: the seal is rechecked at chain
   * EXECUTION time, in the same synchronous block that
   * spawns the helper — a set queued before the seal but
   * not yet spawned (held behind an earlier verb) must
   * never spawn after the quit restore, or it would land
   * the proxy after quit exactly like the held-helper
   * race. Restore/clear/state links still run (idempotent
   * or read-only). */
  let sealedAtExecution = false;
  const run = sysproxyChain.then(() => {
    if (verb === 'set' && sysproxySealed) {
      sealedAtExecution = true;
      return { enabled: false, server: '', ours: false, taken: false, takenBy: '' };
    }
    return sysproxyRunRaw(verb, target);
  });
  sysproxyChain = run.then(() => {}, () => {});
  const r = await run;
  /* A set refused at execution never landed — do not
   * resurrect the tracker the sync restore just cleared. */
  if (verb === 'set' && target && target.server && !sealedAtExecution) {
    sysproxyServer = String(target.server);
  }
  /* BUILD 2062 FIX (review R2-W1): a restore/clear that RESOLVES
   * with ours:true (the system proxy still points at our server)
   * is a FAILED restore — the tracker must be KEPT so the quit
   * settle (and any later attempt) can still retry the helper.
   * Clearing it here made the settle take its null branch and
   * report restored:true without ever running the helper. Only
   * ours === false (our setting is gone) clears the tracker. A
   * throw keeps it too (the clear lines never run). What this
   * leaves behind after quit/reboot: nothing new — the tracker
   * is in-memory only; the settle still runs the helper restore
   * (and its sync fallback) at quit as before. */
  if ((verb === 'restore' || verb === 'clear') && r && r.ours === false &&
      sysproxySetSeq === setSeqAtIssue) sysproxyServer = null;
  return r;
}
const quitSettle = new QuitSettle({ proc: procManager, lantern: lanternManager, log: hostLog,
  /* H-R3: quit/session-end cancels ping batches + throwaway
   * cores through the same svc verb the Stop button uses.
   * svcRouter is constructed below; the closure runs at quit,
   * after construction. Leaves behind: nothing. */
  /* RR-4: cancelPingRunSync's body (kill + synchronous
   * credential-temp unlink) executes synchronously through
   * the async svc wrappers; engine-configs (sing-box connect
   * + renderer fallback ping configs) clear in the same sync
   * breath, so no credential file survives quit/session-end. */
  ping: { cancel: () => svcRouter('v2ray.cancelPingRun', {}).catch(() => {})
      .then(() => { try { clearStaleEngineConfigs(); } catch {} }),
    cancelSync: () => { try { svcRouter('v2ray.cancelPingRunSync', {}); } catch {}
      try { clearStaleEngineConfigs(); } catch {} } },
  killswitch: { disarm: () => killswitchRun('disarm'), disarmSync: () => killswitchDisarmSync(killswitchExe) },
  sysproxy: { restore: () => { sysproxySealed = true; return sysproxyServer ? sysproxyRun('restore', { server: sysproxyServer }) : Promise.resolve({ restored: true, ours: false }); },
    /* BUILD 2067 fix ADV8-3 (adversarial round-8 Low): the
     * deadline/session-end sync path was unsealed against
     * an in-flight helper — set helper held past the 10 s
     * settle deadline, async restore queued behind it,
     * sync restore no-oped (nothing landed yet), quit
     * proceeded, and the held set could land the system
     * proxy after quit. The sync path now seals first
     * (queued sets never spawn — execution-time check
     * above), terminates every in-flight helper and waits
     * bounded (1 s, OS liveness) for death, and only then
     * runs the sync restore: a write made before death is
     * removed by that restore, a dead helper writes
     * nothing after it. Leaves behind: no system proxy
     * after quit on either settle path; the sole residue
     * is a helper that survives kill+wait (unkillable) or
     * a sync restore that itself fails — both bounded,
     * both cleaned by the converge-on-start stranded
     * release at next launch. Nothing resident is added:
     * the seal/tracker are in-memory only. */
    restoreSync: () => {
      sysproxySealed = true;
      try { sysproxyRunRaw.terminateInFlightSync(); } catch {}
      if (!sysproxyServer) return true;
      const ok = sysproxyRestoreSync(sysproxyExe, sysproxyServer);
      if (ok) sysproxyServer = null;
      return ok;
    } } });
installUncaughtPolicy({ log: hostLog, settle: () => { try { quitSettle.syncSettle(); } catch {} } });

/* ---------- BUILD 2060: Mozilla core, driver-owned ----------
 * The arman driver (host/mozilla-arman-driver.js) owns the
 * core's lifecycle: MozillaCoreProcess.connect() adopts a
 * running core or spawns it (stdin-pipe leash, failedFast
 * <15 s, port-move budget 3), stop() asks it to exit then
 * closes stdin. proc-manager no longer spawns mozilla — the
 * tailer + its gate died with the old shape (D-I1).
 * Construction is LAZY: mozillaDataDir() reads app userData,
 * which is only settled after the packaged setPath below, so
 * the instance is built on first use (after app ready), never
 * at module scope. */
let _mozillaCoreProcess = null;
function mozillaCoreProcess() {
  if (!_mozillaCoreProcess) {
    _mozillaCoreProcess = new MozillaCoreProcess({
      executable: path.join(coreDir(), 'firefox-vpn-core.exe'),
      dataDir: mozillaDataDir(),
    });
  }
  return _mozillaCoreProcess;
}
/* The typed client, located per call: reads local-api.token +
 * config.json listen fresh each time, so token rotation and a
 * driver port-move are picked up without a restart. Throws
 * MozillaCoreUnavailable ('notAnswering' when no core/token)
 * when nothing answers — the typed routes shape that into the
 * old {status:0, error} answer. */
async function mozillaDriverApi() {
  return MozillaCoreApi.locate(mozillaDataDir());
}
/* The proc.state shape for the driver-owned core (proc-manager
 * no longer holds a 'mozilla' record). */
function mozillaDriverState() {
  const proc = mozillaCoreProcess();
  const owned = proc.owned;
  return { name: 'mozilla', running: owned, pid: owned ? proc.pid : null, exitCode: -1, exited: !owned };
}
/* Ensure the core is up, via the driver (the renderer's
 * deps.ensureCoreRunning calls this through POST
 * /api/mozilla/ensure-core). prepareMozillaData runs first:
 * it still owns the corrupt-config honesty (backup + fail)
 * and the live-core adoption the driver's connect() does not
 * do. connect() then adopts or spawns; a 'starting' problem
 * means "come back in a moment" — the renderer polls this
 * route until ok or a terminal problem. On success the
 * host's currentMozillaListen is re-aimed at the listen the
 * driver actually settled on (a _moveApi port move writes
 * config.json under us), and the logs() poller starts. */
async function mozillaEnsureCore(opts) {
  const prep = await prepareMozillaData();
  if (!prep || !prep.ok) {
    return { ok: false, problem: 'prepare', error: (prep && prep.error) || 'Mozilla core data dir could not be prepared.' };
  }
  const proc = mozillaCoreProcess();
  if (opts && opts.retry) proc.retryNow();
  try {
    const api = await proc.connect();
    try {
      currentMozillaListen = await MozillaCoreLocator.dashboardListen(mozillaDataDir());
    } catch { /* the base stays as prepared */ }
    startMozillaLogPoll(api);
    return { ok: true, base: api.endpoint.baseUri, owned: proc.owned };
  } catch (e) {
    if (e && e.name === 'MozillaCoreUnavailable') {
      return { ok: false, problem: e.problem || 'notAnswering', error: e.message || String(e) };
    }
    throw e;
  }
}
/* Polite driver stop (proc.stop mozilla + before-quit): ask
 * the core to exit, then close stdin; the driver waits ≤3 s
 * for the proxy to restore. The log poller stops with it. */
async function mozillaStopDriverCore() {
  const proc = mozillaCoreProcess();
  stopMozillaLogPoll();
  let api = null;
  try { api = await mozillaDriverApi(); } catch { api = null; }
  await proc.stop(api);
  return mozillaDriverState();
}
/* BUILD 2060: the tailer's replacement — the core's log API,
 * polled. GET /api/logs?after=<last entry id> returns the
 * ring buffer's entries above it (core logx.Hub.Since); each
 * entry rides the same proc.output event the tailer's lines
 * used to, so the Logs page + service log see the core's
 * lines unchanged. Polls every 2 s while the core is owned;
 * a failed poll stops the poller (the next ensure-core
 * restarts it) — a dead core never spins the timer. */
let mozillaLogPollTimer = null;
let mozillaLogAfter = 0;
function startMozillaLogPoll(api) {
  if (mozillaLogPollTimer) return;
  mozillaLogAfter = 0;
  const tick = async () => {
    try {
      const entries = await api.logs(mozillaLogAfter);
      for (const e of entries || []) {
        if (e && typeof e.id === 'number' && e.id > mozillaLogAfter) mozillaLogAfter = e.id;
        if (e && typeof e.message === 'string') {
          emitSvcEvent({ event: 'proc.output', data: { name: 'mozilla', line: e.message } });
        }
      }
    } catch {
      stopMozillaLogPoll();
    }
  };
  mozillaLogPollTimer = setInterval(() => { tick().catch(() => {}); }, 2000);
  tick().catch(() => {});
}
function stopMozillaLogPoll() {
  if (mozillaLogPollTimer) { clearInterval(mozillaLogPollTimer); mozillaLogPollTimer = null; }
}

/* The transport edge (R-33, completed by WS-E): svc:call
 * routes proc.* to proc-manager and every other family to its
 * manager, in-process; shell.log (R-32) is a direct host-log
 * write with the service verb's sanitisation. There is no
 * pipe fallback: an unknown method rejects honestly.
 * BUILD 2060: 'mozilla' procs are driver-owned (above) — the
 * proc-manager verbs answer from the driver instead. */
function mozillaStart(p) {
  return mozillaEnsureCore({}).then((r) => {
    if (!r.ok) throw new Error('Mozilla core could not be started: ' + (r.error || r.problem));
    return mozillaDriverState();
  });
}
const procCall = hostBoundary.entry('proc-manager', 'svc:call', async (method, params) => {
  const p = params || {};
  switch (method) {
    case 'proc.start': return p.name === 'mozilla' ? mozillaStart(p) : procManager.start(withExeKey(p, corePaths));
    case 'proc.stop': {
      if (p.name === 'mozilla') return mozillaStopDriverCore();
      return procManager.stop(p.name);
    }
    case 'proc.state': return p.name === 'mozilla' ? mozillaDriverState() : procManager.state(p.name);
    case 'proc.states': {
      const all = procManager.states();
      all.push(mozillaDriverState());
      return all;
    }
    case 'proc.write': await procManager.write(p.name, p.line); return null;
    case 'proc.close-stdin': await procManager.closeStdin(p.name); return null;
    default: throw new Error('unknown proc method ' + String(method));
  }
});
const svcRouter = createSvcRouter({
  corePaths, boundary: hostBoundary, job: jobBackend, geoAssets, // BUILD 2064 (L-1)
  managers: { tun: tunManager, lantern: lanternManager },
  killswitchRun, sysproxyRun,
});

/* WS-F (R-36): the ONE call surface svc:call and the test
 * control both dispatch through — identical routing, so a
 * harness call proves the shipped path, not a parallel one. */
async function hostCall(method, params) {
  if (typeof method === 'string' && method.startsWith('proc.')) return procCall(method, params);
  if (method === 'shell.log') { hostLog.shell(params && params.line); return { logged: true }; }
  /* BUILD 2056 (WS-C, C2): the problem report's service-log
   * tail — read-only, returns log text only, logs nothing. */
  if (method === 'shell.logTail') return readServiceLogTail(hostLog.filePath);
  return svcRouter(method, params);
}
/* FIX ROUND 1 (B-5): converge step 2's real seam — the
 * current user's WinINET proxy (HKCU Internet Settings) read
 * and released via reg.exe, ASYNC only. Wired only on win32;
 * Converge releases ONLY the Ember-shaped stranded shape
 * (known local SOCKS ports) and journals before changing. */
const { execFile: _execFileCb } = require('child_process');
function _regQueryValue(name) {
  return new Promise((resolve) => {
    _execFileCb('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', name],
      { windowsHide: true, timeout: 5000 }, (err, stdout) => {
        if (err) return resolve(null);
        const m = new RegExp(name + '\\s+REG_\\w+\\s+(.+)$', 'm').exec(String(stdout || ''));
        resolve(m ? m[1].trim() : null);
      });
  });
}
const wininetProxySeam = process.platform === 'win32' ? {
  async readSystemProxy() {
    const enable = await _regQueryValue('ProxyEnable');
    const server = await _regQueryValue('ProxyServer');
    if (!server) return { enabled: enable === '0x1', server: '', port: null };
    const m = /:(\d+)\s*$/.exec(server.replace(/^https?=|^socks=/i, ''));
    return { enabled: enable === '0x1', server, port: m ? parseInt(m[1], 10) : null };
  },
  /* FIX ROUND 2 (B-5): the release is HONEST — a failed
   * reg.exe write REJECTS, so Converge leaves its journal
   * entry pending and reports the failure instead of
   * settling 'applied' over a proxy that is still set. */
  releaseSystemProxy() {
    return new Promise((resolve, reject) => {
      _execFileCb('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
        '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f'], { windowsHide: true, timeout: 5000 },
        (err) => (err ? reject(err) : resolve()));
    });
  },
  isListening(port) {
    return new Promise((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port, timeout: 800 });
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => resolve(false));
      s.once('timeout', () => { s.destroy(); resolve(false); });
    });
  },
} : null;

/* R-36 test-control surface: created ONLY when
 * EMBER2050_TEST=1 (isTestMode gate inside createTestControl);
 * in the shipped configuration this handle is disabled, start()
 * is never called, and no listener or token file exists. The
 * start itself happens in whenReady (below). */
const testControl = createTestControl({
  log: hostLog, hostLogPath: hostLog.filePath, env: process.env,
  call: hostCall,
  /* FIX ROUND 2 (W-e): the observable state read behind
   * test.stateValue — the host's own loadState() (the same
   * store the store:get IPC serves), so a harness leg can
   * prove a launch READ its persisted store. SCAN 2050 F-02:
   * test-control REQUIRES a key before dispatch reaches this
   * wiring — there is no whole-store return anymore. */
  stateValue: (key) => loadState()[key],
});

/* BUILD 2059 Phase 2: the shipped HTTP API server (host/
 * http-api.js) — the transport edge that replaces the preload
 * bridge. It is a SEPARATE listener from the test-control
 * surface (D-10): separate port, separate token, and its
 * route table is closed — it never dispatches arbitrary
 * method strings. Created here (no listener yet); started
 * in whenReady, before createWindow. Every route dispatches
 * to the SAME hostCall / manager / inline-handler code the
 * IPC handlers used — transport swap only. */
const httpApi = createHttpApi({
  log: hostLog,
  rendererDir: path.join(__dirname, 'renderer'),
  portFilePath: path.join(path.dirname(hostLog.filePath), 'ember2059-api.json'),
  hostCall,
  tcpPing: tcpPingProbe, fetchText: fetchTextNet, webdav: webdavNet,
  mozillaDashboard, mozillaDashboardStream,
  mozillaValidate: httpLocalValidate,
  speedTest: speedTestNet, fetchTextViaSocks: fetchTextViaSocksNet, dnsProbe: dnsProbeNet,
  saveTextFile, saveDailyReport,
  applyShortcutRoute, storeGet, storeSet,
  secretGet, secretSet, secretHas, secretDelete, secretSetMany, secretDeleteMany, secretKeys,
  checkUpdates, shellOpen, meta: appMeta, setProtection,
  backupExport, backupImport, writeEngineConfig, deleteEngineConfig, clearServiceLog,
  prepareMozillaData, mozillaRecordedListen, mozillaAdoptRecordedListen,
  mozillaCurrentBase: mozillaApiBase, mozillaClearSignInStorage, prepareLanternData, lanternLogs,
  /* BUILD 2060: the arman driver, exposed through the HTTP API —
   * mozillaEnsureCore (POST /api/mozilla/ensure-core) owns the
   * core lifecycle; mozillaDriverApi locates the typed client
   * the /api/mozilla/* routes call. */
  mozillaEnsureCore, mozillaDriverApi,
  startSignInView: startMozillaSignInView,
  closeSignInViewById: closeMozillaSignInViewById,
  currentSignInViewId: () => mozillaSignInViewId,
  waitSignInResult: waitMozillaSignInResult,
  windowMinimize, windowMaximizeToggle, windowClose, windowIsMaximized,
  windowStateSnapshot: () => (win && !win.isDestroyed() ? { maximized: win.isMaximized() } : null),
});

/* ---------- paths ----------
 * Packaged layout (Inno installer): the app exe ("Ralysnd Ember.exe") sits
 * in the install folder and the engine folders live BESIDE it, exactly as
 * the 2040 package, minus the engines deleted in the 2059 cut:
 * core\ xray\ lantern\ singbox\ sudokubox\ zapret\ mieru\ dnscrypt\ dnstt\ wstunnel\
 * (BUILD 2045, M-8: no olcrtc folder — the sidecar shipped with no
 * shell surface and was removed from the package.)
 * So appRoot = the folder containing the app exe.
 * Dev layout: appRoot = the win-work repo root (electron/'s parent), where
 * core\ is built by the Go toolchain. */
function appRoot() {
  return app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');
}
const ENGINE_FOLDERS = ['core', 'xray', 'lantern', 'singbox', 'sudokubox', 'zapret', 'mieru', 'dnscrypt',
  'dnstt', 'wstunnel'];
function engineDir(folder) { return path.join(appRoot(), folder); }
function coreDir() { return engineDir('core'); }

/* User data location (installer contract): the packaged build keeps its
 * data in a `user-data` folder BESIDE the installed app (Inno offers to
 * keep it on uninstall). Must be set before app ready, before any
 * getPath('userData') call — the store and the secret vault both live
 * under userData. Dev runs keep Electron's default userData. */
if (app.isPackaged) {
  try { app.setPath('userData', path.join(appRoot(), 'user-data')); } catch {}
}

/* ---------- persistent store (atomic write) ---------- */
const DEFAULT_STATE = {
  version: 1,
  selectedEngine: 'mozilla',
  profiles: [],            // {id,name,protocol,address,port,security,engine,group}
  subscriptions: [],       // {id,name,url,updatedAt}
  selectedProfileId: null,
  settings: {
    // Every Ember-added feature ships DEFAULT OFF (owner law).
    killSwitch: false, autoConnect: false, // BUILD 2063 (H-4): smartRouting dead key removed
    byedpiHop: false, dailyProblemReport: false, appLock: false,
    connectedButBlocked: true, // consumer: app.js blockedWatcher (owner's 2151 exception — DEFAULT ON)
    // BUILD 2048 (scan F-17/F-15e): the dead keys sessionBudget /
    // batteryReport / leakTestOnConnect (zero readers — the live
    // budget is sessionBudgetMb below) and the write-only
    // system-proxy key (written by the capture-mode chips and the
    // emergency walk, consumed by NOTHING — no code ever set the
    // Windows system proxy) are removed from the defaults.
    tunMode: true,
    startOnBoot: false, closeToTray: false,   // side effects applied in main (see applySettingsSideEffects)
    // Renderer-consumed keys (2042 settings data layer): sniffing follows
    // v2rayNG's default (on, http/tls), the rest are Ember features and
    // therefore DEFAULT OFF / neutral per the owner's law.
    sniffing: true, fakeDns: false,
    routingPreset: 'global', domainStrategy: 'AsIs', // BUILD 2063 (C-1): v2rayNG/PattNG default
    // DNS defaults = v2rayNG's own, verbatim.
    remoteDns: 'https://8.8.8.8/dns-query', // BUILD 2063 (C-2): v2rayNG verbatim (AppConfig DNS_PROXY)
    dnsSplit: false, dnsHijack53: false, // BUILD 2063 (C-3): opt-in DNS structure, DEFAULT OFF; consumer: app.js connect opts -> profiles.js buildXrayConfig
    customRules: [],         // BUILD 2063 (F-1): user routing rules [{id,name,enabled,domain,ip,port,network,protocol,inboundTag,outboundTag,balancerTag}]; consumer: app.js connect opts -> profiles.js compileRoutingRules/compileSingboxRules; empty = preset only, default config unchanged
    localDns: '8.8.8.8',
    socksPort: 10808,
    tunnelMtu: 0,            // BUILD 2062 (B-1): Tunnel MTU — 0 = Automatic (service default 1400), else 1280/1400/1500; consumer: app.js Tunnel MTU row + controllers.js tun.start opts.mtu → tun-manager → bridge -mtu → tunservice sessionMTU
    mozillaBootstrap: 'off',    // BUILD 2049 (Item 1): the persisted Mozilla bootstrap donor choice — 'off'|'v2ray'|'relay' (mobile AppSettings.mozillaBootstrap, default 'off'); consumer: controllers.js MozillaController.bootstrapDonor
    // 2042 Phase 3 (UI-S-A foundations). Every key below names its
    // real consumer; a key with no consumer is not added (see the
    // phase report's remainder list). Ember-added features stay
    // DEFAULT OFF; DNS/LAN defaults stay v2rayNG's.
    perAppEnabled: false,     // BUILD 2063 (W-E, O-2): per-app routing — DEFAULT OFF; consumer: app.js perAppOpts -> controllers tun.start perApp -> tun-manager normalizePerApp
    perAppMode: 'exclude',    // BUILD 2063 (O-2): 'exclude' = listed apps bypass the tunnel; 'include' = only listed apps use it
    perAppApps: [],           // BUILD 2063 (O-2): executable file names, e.g. ['telegram.exe']
    dnsHosts: [],             // BUILD 2062 (O-4): custom DNS hosts [{host, addresses}] — consumer: profiles.js resolveDnsHosts → buildXrayConfig dns.hosts; empty by default (no pinning)
    autoReconnect: false,     // BUILD 2062 (appearance/H-4): re-dial after an unexpected drop — consumer: app.js auto-reconnect watcher; DEFAULT OFF
    reconnectDelaySec: 10,    // BUILD 2062: seconds before a reconnect attempt
    reconnectAttempts: 3,     // BUILD 2062: reconnect attempts before giving up
    inTunnelDnsOnly: false,   // BUILD 2062 (appearance/H-4): explicit port-53 → proxy rule — consumer: profiles.js buildXrayConfig
    clearLogOnExit: false,    // BUILD 2062 (appearance/H-4): truncate service.log on quit — consumer: main.js before-quit / session-end
    updateCheckOnLaunch: false, // BUILD 2062 (appearance/H-4, H-8): check GitHub releases on launch — consumer: main.js whenReady (result via 'update.available' push)
    notifications: false,     // BUILD 2062 (appearance/H-4): connect / drop / update notices — consumer: app.js notifyIfEnabled
    fragmentRandomGeometry: false, // BUILD 2062 (appearance/H-4, M-1): vary fragment sizes per connection — consumer: app.js connect sites' fragment option
    dnsPreset: 'google',        // 'google' | 'cloudflare' | 'custom' — consumer: profiles.js resolveDnsServers (preset 'google' + transport 'doh' resolves to the remoteDns default above, so the default config is unchanged)
    dnsTransport: 'doh',        // 'doh' | 'udp' | 'tcp' — consumer: profiles.js resolveDnsServers
    listenAddress: '127.0.0.1', // consumer: profiles.js buildXrayConfig (SOCKS inbound listen when lanSharing is off)
    lanSharing: false,          // consumer: profiles.js buildXrayConfig (inbound listen 0.0.0.0 + optional auth)
    lanAuthUser: '',            // consumer: profiles.js buildXrayConfig (SOCKS accounts when lanSharing). The LAN PASSWORD is a credential: it lives ONLY in the safeStorage vault under the secret key 'lanAuthPass' (secret:set/get bridge) and is deliberately NOT a settings key.
    dpiLabEnabled: false,       // consumer: controllers.js ByeDpiController (gates ciadpi start)
    // 2042 Phase 3 UI-S-B2 keys. Ember-added features stay DEFAULT
    // OFF; the one exception is trafficAccounting, which defaults
    // TRUE because it matches v2rayNG/Android behaviour (the
    // Android builder always emits stats + policy) — ruling
    // documented again at its consumer in profiles.js.
    trafficAccounting: true,    // consumer: profiles.js buildXrayConfig (stats/policy/metrics inbound)
    sessionBudgetMb: 0,         // consumer: app.js traffic loop (0 = no budget; >0 disconnects past the budget)
    subscriptionAutoUpdate: false, // consumer: app.js boot (refetch stale subscriptions on launch)
    subRefreshHours: 24,        // consumer: app.js boot subscription refresh interval
    hwid: '',                   // consumer: app.js importSubscription (default x-hwid for new subscriptions; per-subscription hwid wins)
    globalShortcut: false,      // consumer: main applyShortcut (Ctrl+Alt+E toggles connect) + app.js onShortcutToggle
    // BUILD 2063 (W-F, H-4/F-5/lows): mirror of app.js SETTING_DEFAULTS.
    udpRelay: true,             // consumer: profiles.js buildXrayConfig socksSettings.udp (ON = v2rayNG + pre-2063 shape)
    sniffHttp: true, sniffTls: true, sniffQuic: false, // consumer: buildXrayConfig sniffing destOverride (QUIC OFF per owner ruling)
    sniffRouteOnly: false,      // consumer: buildXrayConfig sniffing.routeOnly; DEFAULT OFF
    blockQuic: false,           // consumer: buildXrayConfig UDP/443 -> block rule; DEFAULT OFF
    httpInbound: false, httpPort: 10811, // consumer: buildXrayConfig HTTP inbound; DEFAULT OFF
    muxXudpConcurrency: 0, muxXudpProxyUdp443: 'reject', // consumer: buildXrayConfig mux/multiplex xudp fields (mux itself DEFAULT OFF)
    poolEnabled: false, poolStrategy: 'leastPing', poolCount: 8, poolSubId: '', poolCatchAll: true, // consumer: app.js poolProfilesForConnect -> buildXrayConfig opts.pool; DEFAULT OFF
    chainEnabled: false, chainProfileId: '', // consumer: app.js chainProfileForConnect -> opts.chainProfile; DEFAULT OFF
    serversSort: 'group',       // consumer: app.js renderServersPage ('group' | 'fastest'), persisted sort choice
    webdavUrl: '', webdavUser: '', // consumer: app.js WebDAV backup (password is vault-only 'webdavPass', never a settings key)
  },
  engineSettings: {},      // per-engine bags, all feature flags default OFF
  lantern: { privateServers: [], selectedServer: null },
  lanternSessions: [], // BUILD 2062 (H-6): recorded Lantern sessions (newest first, capped at 30) — {startedAt, endedAt, exit, latencyMs, downBytes, upBytes, interrupted?}; bytes stay null (the daemon exposes no counters)
  lastDailyReportDate: '', // UI-S-B2 task 6: date (YYYY-MM-DD) of the last daily problem report written by main (ember:saveDailyReport); renderer-owned bookkeeping, no secret content
};
let stateCache = null;
function stateFile() { return path.join(app.getPath('userData'), 'ember-state.json'); }
function loadState() {
  if (stateCache) return stateCache;
  try { stateCache = Object.assign({}, DEFAULT_STATE, JSON.parse(fs.readFileSync(stateFile(), 'utf8'))); }
  catch { stateCache = JSON.parse(JSON.stringify(DEFAULT_STATE)); }
  stateCache.settings = Object.assign({}, DEFAULT_STATE.settings, stateCache.settings || {});
  /* BUILD 2062 (M-7): sweepAutoCut/sweepThreshold are dead — their
   * only consumer (pingAllProfiles) was deleted in 2060 by owner
   * order, and the keys were retained "so stored settings still
   * parse". The merge above never validates keys (unknown stored
   * keys are carried harmlessly), so the retention bought nothing;
   * the keys are removed from the defaults and shed from stored
   * state here, so no stale dead key survives a load+save. */
  delete stateCache.settings.sweepAutoCut;
  delete stateCache.settings.sweepThreshold;
  delete stateCache.settings.smartRouting; // BUILD 2063 (H-4): dead key, no consumer
  /* BUILD 2063 (C-2): migrate the pre-2063 DNS default literal to
   * the v2rayNG-verbatim one — ONLY when it is held as the default
   * pairing (dnsPreset 'google'/absent). An explicit custom choice
   * (dnsPreset 'custom', incl. the Global chip) is never touched,
   * and any other remoteDns value is left exactly as stored. */
  if (stateCache.settings.remoteDns === 'https://dns.google/dns-query' &&
      (stateCache.settings.dnsPreset === 'google' || stateCache.settings.dnsPreset === undefined)) {
    stateCache.settings.remoteDns = 'https://8.8.8.8/dns-query';
  }
  /* BUILD 2064 (L-4): one-time domainStrategy migration.
   * Pre-2063 builds defaulted domainStrategy to IPIfNonMatch
   * and persisted it, so a stored IPIfNonMatch is usually the
   * old default, not a choice — but 2063 also let the user
   * pick IPIfNonMatch explicitly in Settings, and the two
   * are indistinguishable in the store. Deliberate rule:
   * on the FIRST load of a store without the migration
   * flag, a stored IPIfNonMatch migrates to AsIs (the
   * v2rayNG default, BUILD 2063 C-1) and the flag is set;
   * any IPIfNonMatch picked after that (Settings cycle,
   * encrypted restore) is a genuine explicit choice and is
   * never touched again. IPOnDemand was never a default,
   * so it is always explicit and never migrated. The flag
   * persists on the next saveState; until then the
   * migration simply re-runs idempotently. */
  if (stateCache.domainStrategy2064MigrationApplied !== true) {
    if (stateCache.settings.domainStrategy === 'IPIfNonMatch') {
      stateCache.settings.domainStrategy = 'AsIs';
    }
    stateCache.domainStrategy2064MigrationApplied = true;
  }
  return stateCache;
}
function saveState() {
  const f = stateFile(), tmp = f + '.tmp';
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(stateCache, null, 1));
  fs.renameSync(tmp, f);
}

/* ---------- secrets (safeStorage) ---------- */
function secretsFile() { return path.join(app.getPath('userData'), 'ember-secrets.json'); }
/* SCAN 2050 F-09 (§2.5 sync-IO audit): the vault file used to be
 * re-read + re-parsed on EVERY secret:get / secret:has — calls
 * the renderer makes per page wiring and per UR connect. The
 * parsed vault is now cached, keyed on the file's mtime+size:
 * an unchanged file costs one statSync; any write (ours via
 * secretSet/secretDelete, whose tmp+rename changes mtime, or an
 * external one) re-reads. Writers mutate the object readSecrets
 * returns and persist it whole, so the cache can never serve a
 * value a completed write did not intend. */
let secretsCache = null; // { mtimeMs, size, all }
/* BUILD 2062 FIX (W-9): a corrupt vault file used to read as an
 * EMPTY vault, so the next secretSet overwrote the whole vault
 * with a single key — every V2Ray credential and subscription
 * URL lost at once. readSecrets now distinguishes "no file"
 * (empty vault, safe) from "file exists but is unreadable or
 * unparseable" (secretsCorrupt = true): writers refuse to touch
 * a corrupt vault, and secretKeys reports the flag so callers
 * (e.g. the orphan sweep) never act on a bogus empty key list. */
let secretsCorrupt = false;
function readSecrets() {
  const f = secretsFile();
  let st;
  try { st = fs.statSync(f); }
  catch { secretsCache = null; secretsCorrupt = false; return {}; } // no vault file yet: genuinely empty (FIX2-C1: a deleted corrupt file is an empty vault, not a corrupt one — the flag must not stick)
  try {
    if (secretsCache && secretsCache.mtimeMs === st.mtimeMs && secretsCache.size === st.size) return secretsCache.all;
    const all = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error('vault is not an object');
    secretsCache = { mtimeMs: st.mtimeMs, size: st.size, all };
    secretsCorrupt = false;
    return all;
  } catch { secretsCache = null; secretsCorrupt = true; return {}; }
}
/* BUILD 2062 FIX (review R2-C1): refresh the corrupt flag from
 * disk — bypassing the mtime cache — before any write asserts on
 * it. assertVaultWritable() alone checks a module-level boolean
 * that only readSecrets() sets, so a vault corrupted mid-session
 * (disk error, AV quarantine, external edit) passed the stale
 * false flag and the write overwrote the whole vault with only
 * the new keys. Every writer below refreshes first, so the flag
 * can never be stale at write time. */
function refreshVaultCorruptFlag() {
  secretsCache = null;
  readSecrets();
}
function assertVaultWritable() {
  if (secretsCorrupt) throw new Error('The encrypted vault file (ember-secrets.json) is unreadable or corrupt — refusing to overwrite it, so no stored credential is lost. Delete or restore the vault file, then try again.');
}
/* Best-effort backup of the last good vault before any write, so a
 * later corruption never destroys the only copy (W-9). BUILD 2062
 * FIX (review R2-C1): never back up a corrupt vault over the good
 * .bak — the file is parsed first, and only a file that parses as
 * an object is copied. A corrupt file is not a backup.
 * BUILD 2062 FIX (review R3-W1): JSON shape alone is not enough —
 * a vault whose values are undecryptable garbage (bit-rot flipping
 * a base64 character; DPAPI integrity then fails the decrypt)
 * still parses as an object, and copying it over the good .bak
 * destroys the only recovery copy while the writers keep merging
 * the garbage values back on every write. Decrypt-validate every
 * value; any failure keeps the existing .bak untouched. (If ALL
 * values fail decrypt — e.g. DPAPI rotation on another machine —
 * the .bak is equally undecryptable there, so skipping loses
 * nothing.) */
function backupVaultFile() {
  try {
    const f = secretsFile();
    if (!fs.existsSync(f)) return;
    const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    for (const v of Object.values(parsed)) {
      if (typeof v !== 'string') return;
      try { safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { return; }
    }
    fs.copyFileSync(f, f + '.bak');
  } catch {}
}
function writeSecrets(all) {
  const f = secretsFile(), tmp = f + '.tmp';
  backupVaultFile();
  fs.writeFileSync(tmp, JSON.stringify(all)); fs.renameSync(tmp, f);
  secretsCache = null;
}
/* Verify-back: re-read the vault from disk after a write and confirm
 * every key the caller asked to store is present AND decrypts to
 * the expected plaintext, and every key asked to be deleted is
 * absent. `expected` maps key -> plaintext (must be present and
 * equal) or key -> null (must be absent). Returns the list of keys
 * that did NOT verify (empty = all good). BUILD 2062 FIX (review
 * R2-W3): presence alone is not proof — a present-but-wrong value
 * (torn value, bit-rot, wrong-key write) used to pass, and the
 * caller then stripped the only good copy. The host holds
 * safeStorage, so decrypt-compare is the cheap airtight check. */
function verifySecretsOnDisk(expected) {
  secretsCache = null;
  const back = readSecrets();
  const bad = [];
  for (const [k, v] of Object.entries(expected || {})) {
    if (v == null) { if (k in back) bad.push(k); continue; }
    if (!(k in back)) { bad.push(k); continue; }
    let dec = null, okDec = false;
    try { dec = safeStorage.decryptString(Buffer.from(back[k], 'base64')); okDec = true; } catch {}
    if (!okDec || dec !== String(v)) bad.push(k);
  }
  return bad;
}
function secretGet(key) {
  const all = readSecrets(); if (!all[key]) return null;
  try { return safeStorage.decryptString(Buffer.from(all[key], 'base64')); } catch { return null; }
}
function secretSet(key, value) {
  refreshVaultCorruptFlag();
  assertVaultWritable();
  const all = readSecrets();
  if (value == null || value === '') delete all[key];
  else all[key] = safeStorage.encryptString(String(value)).toString('base64');
  writeSecrets(all);
  const missing = verifySecretsOnDisk(value == null || value === '' ? { [key]: null } : { [key]: value });
  if (missing.length) throw new Error('The vault write did not verify on disk for key ' + key + ' — the value may not be stored.');
}
/* BUILD 2062 FIX (C-3): ONE read/modify/write for a whole batch of
 * vault entries, instead of one full-vault rewrite per key. The
 * renderer sends all changed profile secrets / subscription URLs
 * in a single call; unchanged keys are never rewritten. Returns
 * { written: [keys confirmed on disk] }; a verify-back failure
 * throws, so the caller keeps the inline credentials (C-1). */
function secretSetMany(entries) {
  refreshVaultCorruptFlag();
  assertVaultWritable();
  if (!entries || typeof entries !== 'object') throw new Error('secretSetMany needs {entries}');
  const all = readSecrets();
  const wanted = {};
  const deleted = [];
  let changed = false;
  for (const [key, value] of Object.entries(entries)) {
    if (value == null || value === '') {
      if (key in all) { delete all[key]; deleted.push(key); changed = true; }
    } else {
      /* BUILD 2062 FIX (review R2-W4): decrypt-compare dedup.
       * Production DPAPI encryption (safeStorage.encryptString /
       * CryptProtectData) is non-deterministic — a fresh encryption
       * of the same plaintext never equals the stored bytes — so
       * comparing ciphertexts could never dedup and every bulk
       * call rewrote the whole vault. Compare the stored
       * PLAINTEXT instead; an undecryptable stored value counts
       * as changed and is overwritten. */
      let cur = null, haveCur = false;
      if (key in all) {
        try { cur = safeStorage.decryptString(Buffer.from(all[key], 'base64')); haveCur = true; } catch { haveCur = false; }
      }
      if (!haveCur || cur !== String(value)) {
        all[key] = safeStorage.encryptString(String(value)).toString('base64');
        wanted[key] = String(value);
        changed = true;
      }
    }
  }
  if (!changed) return { written: [] };
  writeSecrets(all);
  const expected = Object.assign({}, wanted);
  for (const k of deleted) expected[k] = null;
  const missing = verifySecretsOnDisk(expected);
  if (missing.length) throw new Error('The vault write did not verify on disk for ' + missing.length + ' key(s) — the values may not be stored.');
  return { written: Object.keys(wanted) };
}
/* BUILD 2062 FIX (C-2): bulk delete for dropped profiles' vault
 * entries — one read/modify/write, not one rewrite per profile.
 * Returns { deleted: [keys removed] }. */
function secretDeleteMany(keys) {
  refreshVaultCorruptFlag();
  assertVaultWritable();
  if (!Array.isArray(keys)) throw new Error('secretDeleteMany needs {keys}');
  const all = readSecrets();
  const deleted = [];
  for (const key of keys) {
    if (typeof key !== 'string') continue;
    if (key in all) { delete all[key]; deleted.push(key); }
  }
  if (!deleted.length) return { deleted: [] };
  writeSecrets(all);
  /* BUILD 2062 FIX (review R2-W5): verify-back on delete — a
   * write that silently fails to remove a key (or a concurrent
   * modification between read and write) used to be reported as
   * deleted. Re-read and confirm every key is absent. */
  const missing = verifySecretsOnDisk(Object.fromEntries(deleted.map(k => [k, null])));
  if (missing.length) throw new Error('The vault delete did not verify on disk for ' + missing.length + ' key(s) — the entries may still be stored.');
  return { deleted };
}
/* Vault key inventory for the orphan sweep (C-2). The corrupt flag
 * rides along: a corrupt vault reports corrupt:true and the caller
 * must NOT sweep (an empty key list from a corrupt file is not
 * evidence that anything is orphaned). */
function secretKeys() {
  const all = readSecrets();
  /* BUILD 2062 FIX (review R3-W4): the renderer change-cache needs
   * a fingerprint of the vault FILE, not just the key list — a
   * same-key-set value swap is otherwise invisible to it. mtimeMs
   * + size ride the inventory (the same pair readSecrets already
   * keys its cache on); a missing file reports nulls. */
  let mtimeMs = null, size = null;
  try { const st = fs.statSync(secretsFile()); mtimeMs = st.mtimeMs; size = st.size; } catch {}
  return { keys: Object.keys(all), corrupt: secretsCorrupt, mtimeMs, size };
}
/* BUILD 2048K: outright vault deletion (secret:delete). Same
 * tmp+rename discipline as secretSet; deleting an absent key is
 * a clean no-op (no write, no throw) — callers removing an
 * account must be able to prove its key is GONE, not merely
 * overwritten with an empty value. */
function secretDelete(key) {
  refreshVaultCorruptFlag();
  assertVaultWritable();
  const all = readSecrets();
  if (!(key in all)) return;
  delete all[key];
  writeSecrets(all);
  /* BUILD 2062 FIX (review R2-W5 / R2-N4): verify-back on delete —
   * a silently-failed delete used to leave the credential in the
   * vault with the caller believing it gone. */
  const missing = verifySecretsOnDisk({ [key]: null });
  if (missing.length) throw new Error('The vault delete did not verify on disk for key ' + key + ' — the entry may still be stored.');
}

/* ---------- updater (pinned guard from build 2040) ---------- */
// parseSemver extracts a plain dotted version (optional
// leading v) from a release tag: "v2.2.0" → [2,2,0]. Anything
// that is not a plain version tag — Android build tags like
// "v2158", Windows channel tags like "v2045-windows" — yields
// null and can never be an update for this app.
function parseSemver(tag) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(tag || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
// parseCurrentVersion is the lenient twin for the RUNNING
// version: a build suffix ("2.2.0+2045") must not deaden the
// updater (adversarial fix round, L-4) — the leading plain
// version is what compares. Tags stay strict (parseSemver):
// a suffixed TAG is a channel tag, not a version.
function parseCurrentVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
// isNewerVersion: the tag is an update only when it parses
// as a plain version AND is strictly greater than the
// running one (BUILD 2045, analysis L-4 — the old check was
// string inequality, so a LOWER tag, or any differently
// spelled tag, was offered as an "update").
function isNewerVersion(tag, current) {
  const a = parseSemver(tag);
  const b = parseCurrentVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}
/* The app version a Windows release carries lives in its Setup
 * asset's name — scripts/build-windows.ps1 names it
 * Ralysnd-Ember-<version>-Windows-Setup-x64.exe — NOT in the
 * release tag: the standing Windows route publishes channel tags
 * (v<build>-windows) that parseSemver deliberately refuses (see
 * the updater lock). Returns the version string or null. */
function windowsAssetVersion(assetName) {
  const m = /^Ralysnd-Ember-(\d+\.\d+\.\d+)-Windows-Setup/.exec(String(assetName || ''));
  return m ? m[1] : null;
}
function checkUpdates() {
  return new Promise((resolve) => {
    /* BUILD 2048 (scan F-17): discovery must NOT depend on
     * the latest-release endpoint being a Windows release — the
     * standing route publishes v<build>-windows as a NON-latest
     * release (and the latest release is usually Android's), so
     * the old latest-only check made every Windows update
     * invisible whenever Android shipped last. Read the releases LIST
     * (newest first) and let the first release carrying a
     * Windows Setup installer decide. A plain version tag is
     * judged by the pinned guard (isNewerVersion on the tag);
     * a windows channel tag is judged by the version its Setup
     * asset carries — the tag itself is never treated as a
     * version (the 2045 L-4 lock). */
    const req = https.get('https://api.github.com/repos/Mojdee12/ralysnd-ember/releases?per_page=30',
      { headers: { 'User-Agent': 'RalysndEmber/2.2.0', Accept: 'application/vnd.github+json' } }, res => {
        let body = ''; res.on('data', c => body += c);
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            const list = Array.isArray(parsed) ? parsed : [parsed];
            for (const rel of list) {
              if (!rel || !Array.isArray(rel.assets)) continue;
              const asset = rel.assets.find(a => a.name.includes('Setup') && a.name.endsWith('.exe'));
              if (!asset) continue;
              const assetVer = windowsAssetVersion(asset.name);
              const newer = isNewerVersion(rel.tag_name, app.getVersion()) ||
                (assetVer ? isNewerVersion('v' + assetVer, app.getVersion()) : false);
              if (!newer) {
                return resolve({ available: false,
                  reason: 'You are up to date — the newest Windows release is ' + rel.tag_name + '.' });
              }
              return resolve({ available: true, version: assetVer ? 'v' + assetVer : rel.tag_name,
                        url: asset.browser_download_url, name: asset.name });
            }
            resolve({ available: false, reason: 'No Windows installer found in the recent releases.' });
          } catch (e) { resolve({ available: false, reason: 'Update check failed: ' + e.message }); }
        });
      });
    req.on('error', e => resolve({ available: false, reason: 'Update check failed: ' + e.message }));
    req.setTimeout(15000, () => { req.destroy(); resolve({ available: false, reason: 'Update check timed out.' }); });
  });
}

/* ---------- settings side effects (audit H-4) ----------
 * Only the side effects that genuinely exist in the main process are
 * applied; every other canonical settings key is data for the renderer /
 * controllers and gets NO fake behaviour here.
 *   settings.startOnBoot → app.setLoginItemSettings({openAtLogin})
 *   settings.closeToTray → honoured by the window 'close' handler below. */
function applySettingsSideEffects() {
  const st = (loadState().settings) || {};
  try { app.setLoginItemSettings({ openAtLogin: !!st.startOnBoot }); } catch {}
  applyShortcut(); // settings.globalShortcut (UI-S-B2 task 9)
}

/* ---------- BUILD 2059 Phase 4 (P2/P3): one-time settings migration ----------
 * The owner's PC problems P2 (unwanted auto-start) and P3 (unwanted
 * auto-connect) were both fed by PERSISTED startOnBoot/autoConnect
 * values written by older builds (the defaults were always OFF, but
 * a once-true value persists forever). On the first launch after
 * the fix, force both false in the persisted store — unless the
 * user has explicitly toggled them since the fix, which the
 * pcFix2059MigrationApplied flag records. A toggle AFTER the
 * migration writes normally and is never reset again; a backup
 * import of a pre-fix store re-runs the migration once (the flag
 * travels with the imported store). The login item itself is
 * removed by the applySettingsSideEffects call that follows this
 * migration at ready (openAtLogin:false). Runs once per store,
 * at app-ready, before the HTTP API server starts (so the
 * renderer only ever reads the migrated store). */
const PC_FIX_2059_MIGRATION_FLAG = 'pcFix2059MigrationApplied';
function migratePcFix2059Settings() {
  const st = loadState();
  if (st[PC_FIX_2059_MIGRATION_FLAG] === true) return false;
  const settings = st.settings || {};
  const reset = [];
  if (settings.startOnBoot) { settings.startOnBoot = false; reset.push('startOnBoot'); }
  if (settings.autoConnect) { settings.autoConnect = false; reset.push('autoConnect'); }
  st[PC_FIX_2059_MIGRATION_FLAG] = true;
  // BUILD 2059 Phase 4 scan F8: saveState() throws on a disk
  // failure, and this runs inside the app-ready .then(...) chain
  // whose .catch exits the process — an unconditional write here
  // would kill the app at first launch. Guard it: the in-memory
  // flag stays set only until the process exits (it was never
  // persisted), so the migration retries next launch instead of
  // dying now.
  try {
    saveState();
  } catch (e) {
    hostLog.log('ember-host: settings migration (BUILD 2059 Phase 4): state write FAILED (' +
      String((e && e.message) || e) + ') — migration NOT marked applied, will retry next launch');
    return false;
  }
  if (reset.length) {
    hostLog.log('ember-host: settings migration (BUILD 2059 Phase 4): reset persisted ' +
      reset.join(' + ') + ' to false (pre-fix values from an older build); the user can re-enable them in Settings');
  } else {
    hostLog.log('ember-host: settings migration (BUILD 2059 Phase 4): nothing to reset; migration marked applied');
  }
  return true;
}

/* ---------- window / tray ---------- */
let win = null, tray = null, protectionWord = 'Not protected', quitting = false;
/* BUILD 2059 Phase 5 (icon, installer spec §2): ONE icon
 * everywhere — the mobile shield mark. The tray uses the
 * sharpened 16px tray PNG (ember-icon-shield-16-tray.png);
 * electron/assets/** is packaged (package.json files list),
 * so the __dirname path resolves in the dev tree and in the
 * packaged asar alike. */
function trayIcon() {
  const candidates = [
    path.join(__dirname, 'assets', 'ember-icon-shield-16-tray.png'),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) {
        const img = nativeImage.createFromPath(c);
        if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
      }
    } catch {}
  }
  return nativeImage.createEmpty();
}
/* BUILD 2044 (F0): keep the window inside the work area of the
 * display it is actually on. createWindow previously clamped only
 * against the PRIMARY display at creation time — a window opened
 * or moved on a smaller/scaled secondary display (the owner's
 * scaled 1080p class) could exceed that display. The clamp now
 * targets the display nearest the cursor at creation and is
 * re-applied whenever display metrics change (scaling flips,
 * monitor (un)plug) for the display the window currently sits on. */
function clampWindowToItsDisplay() {
  if (!win || win.isDestroyed() || win.isMaximized()) return;
  try {
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    const width = Math.min(b.width, wa.width);
    const height = Math.min(b.height, wa.height);
    const x = Math.max(wa.x, Math.min(b.x, wa.x + wa.width - width));
    const y = Math.max(wa.y, Math.min(b.y, wa.y + wa.height - height));
    if (width !== b.width || height !== b.height || x !== b.x || y !== b.y) {
      win.setBounds({ x, y, width, height });
    }
  } catch { /* headless — no display to clamp against */ }
}
function createWindow() {
  /* Clamp to the work area of the display the window opens on
   * (audit B-4 + BUILD 2044 F0): never create a window larger
   * than the usable screen, and never let the minimum size
   * exceed it either. Centred in the work area. The renderer's
   * fitStage scales to the window, so a clamped window fits. */
  let wa;
  try { wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize; }
  catch { wa = screen.getPrimaryDisplay().workAreaSize; }
  const width = Math.min(1440, wa.width);
  const height = Math.min(900, wa.height);
  win = new BrowserWindow({
    width, height, useContentSize: true,
    minWidth: Math.min(1100, width), minHeight: Math.min(700, height),
    // Frameless (owner requirement C — unified custom top bar): the
    // renderer draws the titlebar; window control goes through the
    // /api/window/* HTTP routes (host/http-api.js).
    frame: false,
    backgroundColor: '#050607', title: 'Ralysnd Ember', autoHideMenuBar: true,
    /* BUILD 2059 Phase 5 (icon): the mobile shield mark — the
     * same .ico the installer and the tray use. */
    icon: path.join(__dirname, 'assets', 'ember-icon-shield.ico'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.center();
  /* Maximized-state changes for the renderer's maximize/restore
   * glyph swap: 'win:maximized' carries the new boolean state. */
  const sendMaximized = () => {
    if (win && !win.isDestroyed()) {
      emitSvcEvent({ v: 1, event: 'win.maximized', data: { maximized: win.isMaximized() } });
    }
  };
  win.on('maximize', sendMaximized);
  win.on('unmaximize', sendMaximized);
  // FIX-ADV L5: the renderer's maximize glyph is written ONLY
  // from this event push (single writer) — so push the initial
  // state once the renderer is up, or a window that starts
  // maximized would show the wrong glyph until the first toggle.
  win.webContents.once('did-finish-load', sendMaximized);
  /* settings.closeToTray: hide to the tray instead of quitting — only
   * when a tray actually exists to bring the window back from. */
  win.on('close', (e) => {
    const st = (loadState().settings) || {};
    if (!quitting && tray && st.closeToTray) { e.preventDefault(); win.hide(); }
  });
  /* BUILD 2059 Phase 2: the renderer loads over loopback from
   * the HTTP API server (MLM main.js:162 shape) — 127.0.0.1,
   * never localhost — after the server's listen resolves
   * (whenReady starts the server before createWindow). The
   * shoot hash rides as the URL fragment, as loadFile's hash
   * did. A failed main-frame load retries, bounded at 10
   * attempts (MLM main.js:180-196 shape); the failure is
   * host-logged on every attempt, and converge-on-start is
   * not gated on the renderer either way. */
  const apiUrl = 'http://127.0.0.1:' + httpApiPort + '/' + (SHOOT ? '#/home' : '');
  let loadAttempts = 0;
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (isMainFrame === false) return;
    loadAttempts += 1;
    if (loadAttempts < 10) {
      hostLog.log('ember-host: renderer main-frame load FAILED (' + code + ' ' + desc + ') — retry ' + loadAttempts + '/10 (converge-on-start is not gated on the renderer and runs on the app-ready trigger regardless)');
      setTimeout(() => { if (win && !win.isDestroyed()) win.loadURL(apiUrl).catch(() => {}); }, 500);
    } else {
      hostLog.log('ember-host: renderer main-frame load FAILED after 10 attempts (' + code + ' ' + desc + ') — the window stays blank; the HTTP API server is on 127.0.0.1:' + httpApiPort);
    }
  });
  win.loadURL(apiUrl).catch(() => {});
  win.on('closed', () => { win = null; });
}
function refreshTray() {
  if (!tray) return;
  tray.setToolTip(`Ralysnd Ember — ${protectionWord}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Ralysnd Ember — ${protectionWord}`, enabled: false },
    { type: 'separator' },
    { label: 'Show', click: () => { if (!win) createWindow(); win.show(); win.focus(); } },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

/* ---------- HTTP route handlers (BUILD 2059 Phase 2) ----------
 * The ipcMain edge is DELETED: these are plain functions now,
 * called by the HTTP API server (host/http-api.js) — the same
 * code the IPC handlers ran, reached over fetch() instead of
 * ipcRenderer.invoke(). Their names are the http-api deps. */
/* TCP reachability probe for the renderer's Servers test buttons and
 * SOCKS readiness checks: {host, port, timeoutMs} →
 * {ok:true, ms} | {ok:false, error}. */
function tcpPingProbe(opts) { return new Promise((resolve) => {
  const host = String((opts && opts.host) || '');
  const port = Number(opts && opts.port);
  const timeoutMs = Math.min(Math.max(Number(opts && opts.timeoutMs) || 5000, 100), 30000);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    return resolve({ ok: false, error: 'net:tcpPing needs a valid host and port.' });
  }
  const started = Date.now();
  let sock, done = false;
  const finish = (r) => { if (done) return; done = true; try { sock.destroy(); } catch {} resolve(r); };
  try { sock = net.connect({ host, port }); }
  catch (e) { return resolve({ ok: false, error: String(e.message || e) }); }
  sock.setTimeout(timeoutMs, () => finish({ ok: false, error: `TCP connect to ${host}:${port} timed out after ${timeoutMs} ms.` }));
  sock.once('connect', () => finish({ ok: true, ms: Date.now() - started }));
  sock.once('error', e => finish({ ok: false, error: String(e.message || e) }));
});
}
/* Subscription fetch for the renderer (2042): renderer fetch() is bound
 * by CORS, which subscription hosts do not grant; the main process is
 * not. GET only, bounded size and time. {url} → {ok:true, text} |
 * {ok:false, error}. */
/* BUILD 2063 fix (M-R11): read a response body with the cap
 * enforced DURING the read (streaming, abort on overflow) —
 * never res.text() first and measure after. The caller's
 * abort timer stays armed across the body read. */
async function readBodyCapped(res, capBytes, ctl) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (text.length > capBytes) throw new Error('body exceeds the ' + Math.round(capBytes / 1048576) + ' MiB cap');
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > capBytes) {
      try { ctl.abort(); } catch {}
      try { await reader.cancel(); } catch {}
      throw new Error('body exceeds the ' + Math.round(capBytes / 1048576) + ' MiB cap');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}
async function fetchTextNet(opts) {
  const url = String((opts && opts.url) || '');
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'net:fetchText needs an http(s) URL.' };
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    // UI-S-B2: optional caller headers (e.g. x-hwid for subscription
    // panels, mirroring Android sub_fetcher.dart). FIX-ADV L4:
    // caller headers are ALLOWLISTED — only 'x-hwid'
    // (case-insensitive) passes; everything else is dropped, so
    // the fixed User-Agent below can never be overridden and no
    // renderer code can attach arbitrary headers to a fetch.
    // BUILD 2062 (M-3): one carve-out — 'authorization' passes
    // ONLY to a loopback URL (127.0.0.1/localhost/::1). The
    // traffic poller needs it for the sing-box clash API
    // (Authorization: Bearer <per-session secret> to
    // 127.0.0.1:49202/connections). External fetches never see
    // an Authorization header from this function, so the L4
    // guarantee stands for every URL that leaves the machine.
    const isLoopback = /^(https?:\/\/)(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//i.test(url);
    const headers = { 'user-agent': 'RalysndEmber/2.2' };
    if (opts && opts.headers && typeof opts.headers === 'object') {
      for (const [k, v] of Object.entries(opts.headers)) {
        const lk = String(k).toLowerCase();
        if (lk === 'x-hwid') { if (v != null && String(v) !== '') headers['x-hwid'] = String(v); continue; }
        if (lk === 'authorization' && isLoopback) { if (v != null && String(v) !== '') headers['authorization'] = String(v); continue; }
      }
    }
    const res = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers });
    if (!res.ok) { clearTimeout(timer); return { ok: false, error: 'HTTP ' + res.status }; }
    try {
      const text = await readBodyCapped(res, 8 * 1024 * 1024, ctl); // M-R11: timer covers body
      /* BUILD 2064 (L-2): surface ONLY the subscription quota
       * header to the renderer (its own subscription fetch);
       * no other response header is exposed. */
      const userinfo = res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('subscription-userinfo') : null;
      return { ok: true, text,
        headers: userinfo ? { 'subscription-userinfo': userinfo } : {} };
    } catch (e) {
      return { ok: false, error: /cap/.test(String(e.message || e)) ? 'Subscription body too large.' : String(e.message || e) };
    } finally { clearTimeout(timer); }
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
/* BUILD 2063 (PattNG low): WebDAV backup transport. PUT/GET
 * of ONE file (the encrypted backup envelope — the renderer
 * never uploads a plain backup). HTTPS only: the Basic-auth
 * password and the backup must never travel unencrypted.
 * Redirects are refused rather than followed to another
 * origin with credentials attached. Size cap 8 MiB. */
async function webdavNet(opts) {
  const url = String((opts && opts.url) || '');
  const method = String((opts && opts.method) || 'GET').toUpperCase();
  if (!/^https:\/\//i.test(url)) return { ok: false, error: 'WebDAV URL must start with https:// — plain http would send your password and backup unencrypted.' };
  if (method !== 'GET' && method !== 'PUT') return { ok: false, error: 'WebDAV method must be GET or PUT.' };
  const body = method === 'PUT' ? String((opts && opts.body) || '') : undefined;
  if (method === 'PUT' && !body) return { ok: false, error: 'WebDAV upload needs a backup body.' };
  if (body && body.length > 8 * 1024 * 1024) return { ok: false, error: 'Backup exceeds the 8 MiB WebDAV cap.' };
  const headers = { 'user-agent': 'RalysndEmber/2.2' };
  const user = String((opts && opts.user) || '');
  const pass = String((opts && opts.pass) || '');
  if (user) headers.authorization = 'Basic ' + Buffer.from(user + ':' + pass, 'utf8').toString('base64');
  if (method === 'PUT') headers['content-type'] = 'application/json';
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30000);
    const res = await fetch(url, { method, headers, body, signal: ctl.signal, redirect: 'manual' });
    try {
      if (res.status >= 300 && res.status < 400) {
        return { ok: false, error: 'WebDAV server redirected (' + res.status + ') — use the final https URL directly.' };
      }
      if (method === 'PUT') {
        if (res.status === 200 || res.status === 201 || res.status === 204) return { ok: true, status: res.status };
        return { ok: false, error: 'WebDAV upload failed: HTTP ' + res.status };
      }
      if (!res.ok) return { ok: false, error: 'WebDAV download failed: HTTP ' + res.status };
      /* M-R11: cap during read, timer armed across body. */
      try {
        const text = await readBodyCapped(res, 8 * 1024 * 1024, ctl);
        return { ok: true, text };
      } catch (e) {
        return { ok: false, error: /cap/.test(String(e.message || e))
          ? 'WebDAV backup exceeds the 8 MiB cap.' : String(e.message || e) };
      }
    } finally { clearTimeout(timer); }
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
/* ---------- UI-S-B2 loopback + diagnostics ---------- */
/* Mozilla core dashboard API (UI-S-B2 task 1): the running
 * firefox-vpn-core serves http://127.0.0.1:10820 (core/internal/
 * service/dashboard.go; BUILD 2048 fix-round F: the port may be
 * the prepared/moved one — mozillaApiBase()). This helper is
 * confined to that loopback base — method + path only, no
 * host/port/url input is accepted, so the renderer can never
 * aim it anywhere else. Returns {status, json}
 * (json null when the body is not JSON); a refused connection is
 * {status:0, error} so the UI can say "core not running". */
const MOZILLA_API_BASE = 'http://127.0.0.1:10820';
/* BUILD 2048 fix-round F: the dashboard may MOVE — prepare-
 * MozillaData bind-tests the configured port and rewrites
 * dashboard.listen when it is taken (the old host's _moveApi
 * behaviour), so the base above is only the default. The
 * prepared listen is remembered here and every dashboard
 * consumer in this process (net:httpLocal, shell:open) aims
 * at the ACTUAL port via the helpers below. */
let currentMozillaListen = '127.0.0.1:10820';
function mozillaApiBase() { return 'http://' + currentMozillaListen; }
function mozillaDashboardPort() {
  const p = mozillaPortOf(currentMozillaListen);
  return p === null ? 10820 : p;
}
/* Mozilla core data dir (BUILD 2044, F2): the core is spawned
 * with -data-dir <this dir> (controllers.js MozillaController).
 * DATA-DIR DECISION: the dir is the shell's own userData. When
 * packaged, main.js sets userData to <appRoot>\user-data and
 * appRoot() is the folder containing the app exe — i.e. exactly
 * the <exeDir>\user-data the 2040 Flutter app used
 * (core_api.dart dataDirFor), so an owner upgrading from 2040
 * keeps the same Mozilla account location. Dev runs use
 * Electron's default userData; the core follows the shell either
 * way — one location, never two. */
function mozillaDataDir() { return app.getPath('userData'); }
/* The dashboard's local token (dashboard.go guard): API calls
 * authenticate with X-Local-Token, read from <dataDir>/
 * local-api.token — in -app mode tokenOnly is on, so without it
 * every call 401s. The value is NEVER logged or returned to the
 * renderer. SCAN 2050 F-09 (§2.5 sync-IO audit): this used to
 * re-read the file on EVERY call — and calls are per dashboard
 * request, including the Mozilla page's 2 s status poll. The
 * token is now cached, keyed on the file's mtime+size: the file
 * appears when the core first runs and is rewritten when the
 * core rotates it, and either event changes the key and forces
 * exactly one re-read. */
let mozillaTokenCache = { mtimeMs: -1, size: -1, value: null };
function mozillaLocalToken() {
  const p = path.join(mozillaDataDir(), 'local-api.token');
  try {
    const st = fs.statSync(p);
    if (mozillaTokenCache.mtimeMs === st.mtimeMs && mozillaTokenCache.size === st.size) {
      return mozillaTokenCache.value;
    }
    const t = fs.readFileSync(p, 'utf8').trim();
    mozillaTokenCache = { mtimeMs: st.mtimeMs, size: st.size, value: t || null };
    return mozillaTokenCache.value;
  } catch { mozillaTokenCache = { mtimeMs: -1, size: -1, value: null }; return null; }
}
/* BUILD 2055 (WS1): the confinement + transport discipline
 * shared by net:httpLocal and net:httpLocalStream, factored
 * into ONE place so the two handlers cannot drift. Returns
 * either { refusal } (a {status:0, error} result) or the
 * validated { method, path }. allowDelete is httpLocal-only:
 * the stream bridge is GET/POST only. */
function httpLocalValidate(opts, label, allowDelete) {
  const method = String((opts && opts.method) || 'GET').toUpperCase();
  const p = String((opts && opts.path) || '');
  /* BUILD 2048J (M1): DELETE is allowed for TWO routes only —
   * the sign-in session route (DELETE /api/signin/{id}, the
   * contract's cancel) and the account route (DELETE
   * /api/accounts/{id}, the core's own removeAccount that the
   * shell's Sign out drives — added when G4's review caught
   * signOut being refused by this very gate) — and is re-checked
   * against the PARSED pathname below before any fetch. Every
   * other method beyond GET/POST stays refused. */
  const methods = allowDelete ? ['GET', 'POST', 'DELETE'] : ['GET', 'POST'];
  if (!methods.includes(method)) {
    return { refusal: { status: 0, error: allowDelete
      ? 'net:httpLocal allows GET/POST, plus DELETE for the sign-in session and account routes only.'
      : label + ' allows GET/POST only.' } };
  }
  if (!p.startsWith('/api/') || p.includes('://') || p.includes('..')) {
    return { refusal: { status: 0, error: label + ' path must be a core /api/* path.' } };
  }
  // FIX-ADV H3: the literal checks above are not a confinement
  // proof — WHATWG URL parsing normalises percent-encoded dot
  // segments (/api/%2e%2e/x arrives as /x). Reject any raw '%'
  // outright, then re-check the PARSED pathname against the
  // /api/ prefix before the URL is ever fetched.
  if (p.includes('%')) {
    return { refusal: { status: 0, error: label + ' path must be a core /api/* path.' } };
  }
  let parsedPath = '';
  try { parsedPath = new URL(p, mozillaApiBase()).pathname; } catch { parsedPath = ''; }
  if (!parsedPath.startsWith('/api/')) {
    return { refusal: { status: 0, error: label + ' path must be a core /api/* path.' } };
  }
  if (method === 'DELETE' && !/^\/api\/(signin|accounts)\/[^/]+$/.test(parsedPath)) {
    return { refusal: { status: 0, error: 'net:httpLocal allows DELETE only for the sign-in session route (/api/signin/{id}) and the account route (/api/accounts/{id}).' } };
  }
  return { method, path: p };
}
/* BUILD 2048J (L1): the timeout classes are the contract's
 * (mozilla-flow-contract §1: 10 s normal / 60 s slow /
 * 150 s ping), chosen by the RENDERER per call (controllers'
 * api() applies the 10 s normal class when a caller names
 * none). A renderer-asked value is honoured as asked,
 * bounded only by a 50 ms sanity floor and the 150 s
 * slowest class — the pre-fix global clamp (30 s default,
 * 1 s floor) pretended to be per-call design and was not. */
function httpLocalTimeoutMs(opts) {
  const askedTimeout = Number(opts && opts.timeoutMs);
  return Number.isFinite(askedTimeout) && askedTimeout > 0
    ? Math.min(Math.max(askedTimeout, 50), 150000)
    : 10000;
}
/* The fetch init both handlers send: JSON body rules + the
 * local token header. BUILD 2053 (Mozilla, M2): the
 * transport-side half of the old host's CoreApi._json
 * invariant — a non-GET with no body goes out as {} with
 * Content-Type: application/json. The core refuses every
 * non-GET without a JSON body with 415 before any handler
 * runs; the bodiless sign-in DELETE 415'd in 2052 and the
 * cancel never landed. */
function httpLocalFetchInit(opts, method, signal) {
  const sendBody = (opts && opts.body !== undefined) ? opts.body
    : (method !== 'GET' ? {} : undefined);
  const headers = {};
  if (sendBody !== undefined) headers['content-type'] = 'application/json';
  const token = mozillaLocalToken();
  if (token) headers['x-local-token'] = token;
  return {
    method, signal, redirect: 'manual',
    headers,
    body: sendBody !== undefined ? JSON.stringify(sendBody) : undefined,
  };
}
async function mozillaDashboard(opts) {
  const v = httpLocalValidate(opts, 'net:httpLocal', true);
  if (v.refusal) return v.refusal;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), httpLocalTimeoutMs(opts));
    const res = await fetch(mozillaApiBase() + v.path, httpLocalFetchInit(opts, v.method, ctl.signal));
    clearTimeout(timer);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON body — json stays null */ }
    return { status: res.status, json, text: json === null ? text.slice(0, 500) : undefined };
  } catch (e) { return { status: 0, error: String(e.message || e) }; }
}
/* BUILD 2055 (WS1): the STREAMING sibling of net:httpLocal —
 * the Mozilla ping's NDJSON answer (one line per location as
 * it completes) cannot ride httpLocal, which buffers the
 * whole body before the renderer sees a byte. Same
 * confinement/token discipline (httpLocalValidate above).
 * Non-200 resolves whole ({status, json, text}, exactly the
 * httpLocal shape) with NO lines emitted — the ping's 409
 * pass-state refusal is a whole answer, not a stream. On 200
 * the body is read incrementally and each complete line is
 * handed to the caller's onLine callback (the HTTP route
 * turns each line into one SSE data: event); the call
 * resolves {status:200, streamed:true} when the body ends.
 * On fetch/abort error it resolves {status:0, error}; lines
 * already sent stay sent. */
async function mozillaDashboardStream(opts, onLine) {
  const v = httpLocalValidate(opts, 'net:httpLocalStream', false);
  if (v.refusal) return v.refusal;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), httpLocalTimeoutMs(opts));
  try {
    const res = await fetch(mozillaApiBase() + v.path, httpLocalFetchInit(opts, v.method, ctl.signal));
    if (res.status !== 200) {
      clearTimeout(timer);
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* non-JSON body — json stays null */ }
      return { status: res.status, json, text: json === null ? text.slice(0, 500) : undefined };
    }
    const sendLine = line => {
      if (!line) return;
      try { onLine(line); } catch { /* no consumer — the read continues to its end */ }
    };
    if (!res.body || typeof res.body.getReader !== 'function') {
      /* No incremental body (should not happen on this
       * runtime): fall back to whole-text split so the
       * contract still holds. */
      const text = await res.text();
      clearTimeout(timer);
      text.split('\n').forEach(l => sendLine(l.replace(/\r$/, '')));
      return { status: 200, streamed: true };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        sendLine(buf.slice(0, nl).replace(/\r$/, ''));
        buf = buf.slice(nl + 1);
        nl = buf.indexOf('\n');
      }
    }
    buf += decoder.decode();
    sendLine(buf.replace(/\r$/, ''));
    clearTimeout(timer);
    return { status: 200, streamed: true };
  } catch (e) {
    clearTimeout(timer);
    return { status: 0, error: String(e.message || e) };
  }
}
/* Speed test through a live SOCKS port (UI-S-B2 task 3a): download
 * the URL through socks5://127.0.0.1:<socksPort> counting bytes +
 * elapsed. FIX-ADV H1: the measurement runs on a THROWAWAY
 * session (a dedicated partition, cache off) whose proxy is set
 * to the test SOCKS — session.defaultSession, which renders the
 * app itself, is NEVER mutated, so there is no capture/restore
 * of its proxy at all (the old code "restored" resolveProxy's
 * per-URL result as if it were the configured rules, freezing
 * one PAC decision as a global static rule) and overlapping
 * tests cannot corrupt anything shared. */
async function speedTestNet(opts) {
  const port = Number(opts && opts.socksPort);
  const url = String((opts && opts.url) || '');
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'net:speedTest needs a valid socksPort.' };
  if (!/^https:\/\//i.test(url)) return { ok: false, error: 'net:speedTest needs an https URL.' };
  /* BUILD 2062 FIX (review W-8): the caller may bound the fetch —
   * the B-2 proof passes 10 s (a 1 KB fetch through a live tunnel
   * answers in far less); the default 60 s stays for real speed
   * tests, which need it. */
  const timeoutMs = (opts && Number.isInteger(opts.timeoutMs) && opts.timeoutMs > 0) ? opts.timeoutMs : 60000;
  const ses = session.fromPartition('ember-speedtest', { cache: false });
  const started = Date.now();
  try {
    await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:' + port });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await ses.fetch(url, { signal: ctl.signal });
    if (!res.ok) { clearTimeout(timer); return { ok: false, error: 'Speed test HTTP ' + res.status }; }
    let bytes = 0;
    const reader = res.body.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; }
    clearTimeout(timer);
    const ms = Date.now() - started;
    return { ok: true, bytes, ms, mbps: ms > 0 ? (bytes * 8 / (ms / 1000) / 1e6) : 0 };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
/* BUILD 2062 (appearance, B-2): fetch a small text body through a
 * live SOCKS port — the exit-IP probe (cdn-cgi/trace) for the
 * through-tunnel proof. Same ember-speedtest partition + setProxy
 * shape as speedTestNet; 15 s bound, 4 KB cap, text only. A failure
 * is an honest {ok:false} — the proof never depends on this call. */
async function fetchTextViaSocksNet(opts) {
  const port = Number(opts && opts.socksPort);
  const url = String((opts && opts.url) || '');
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'net:fetchTextViaSocks needs a valid socksPort.' };
  if (!/^https:\/\//i.test(url)) return { ok: false, error: 'net:fetchTextViaSocks needs an https URL.' };
  const ses = session.fromPartition('ember-speedtest', { cache: false });
  try {
    await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:' + port });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    const res = await ses.fetch(url, { signal: ctl.signal });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: 'Fetch HTTP ' + res.status };
    const text = await res.text();
    if (text.length > 4096) return { ok: false, error: 'Fetch body exceeds the 4 KB cap.' };
    return { ok: true, text };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
/* Through-proxy DNS probe (UI-S-B2 task 3c): manual SOCKS5 TCP
 * connect through the live proxy to <dnsServer>:53, then a minimal
 * DNS-over-TCP A query for example.com. Resolves {ok:true, ms}
 * with ms = time to the first response byte, after validating the
 * response transaction id; anything else is an honest error. */
function dnsProbeNet(opts) { return new Promise((resolve) => {
  const socksHost = String((opts && opts.socksHost) || '127.0.0.1');
  const socksPort = Number(opts && opts.socksPort);
  const dnsServer = String((opts && opts.dnsServer) || '');
  if (!Number.isInteger(socksPort) || socksPort < 1 || socksPort > 65535 || !/^\d{1,3}(\.\d{1,3}){3}$/.test(dnsServer)) {
    return resolve({ ok: false, error: 'net:dnsProbe needs a SOCKS port and an IPv4 DNS server.' });
  }
  const id = Math.floor(Math.random() * 65536);
  const qname = Buffer.concat([Buffer.from([7]), Buffer.from('example'), Buffer.from([3]), Buffer.from('com'), Buffer.from([0])]);
  const query = Buffer.alloc(12 + qname.length + 4);
  query.writeUInt16BE(id, 0); query.writeUInt16BE(0x0100, 2); query.writeUInt16BE(1, 4);
  qname.copy(query, 12); query.writeUInt16BE(1, 12 + qname.length); query.writeUInt16BE(1, 14 + qname.length);
  const framed = Buffer.alloc(2 + query.length);
  framed.writeUInt16BE(query.length, 0); query.copy(framed, 2);
  const started = Date.now();
  let sock, stage = 0, buf = Buffer.alloc(0), done = false;
  const finish = r => { if (done) return; done = true; try { sock.destroy(); } catch {} resolve(r); };
  try { sock = net.connect({ host: socksHost, port: socksPort }); }
  catch (e) { return resolve({ ok: false, error: String(e.message || e) }); }
  sock.setTimeout(10000, () => finish({ ok: false, error: 'DNS probe timed out.' }));
  sock.once('error', e => finish({ ok: false, error: String(e.message || e) }));
  sock.once('connect', () => sock.write(Buffer.from([5, 1, 0])));
  sock.on('data', d => {
    buf = Buffer.concat([buf, d]);
    if (stage === 0) {
      if (buf.length < 2) return;
      if (buf[0] !== 5 || buf[1] !== 0) return finish({ ok: false, error: 'SOCKS proxy refused no-auth.' });
      buf = buf.slice(2); stage = 1;
      const ip = dnsServer.split('.').map(Number);
      sock.write(Buffer.concat([Buffer.from([5, 1, 0, 1]), Buffer.from(ip), Buffer.from([0, 53])]));
    }
    if (stage === 1) {
      if (buf.length < 10) return;
      if (buf[1] !== 0) return finish({ ok: false, error: 'SOCKS connect to the DNS server failed (reply ' + buf[1] + ').' });
      buf = buf.slice(10); stage = 2;
      sock.write(framed);
    }
    if (stage === 2) {
      if (buf.length < 4) return; // 2-byte length + at least the id
      const rid = buf.readUInt16BE(2);
      if (rid !== id) return finish({ ok: false, error: 'DNS response id mismatch.' });
      return finish({ ok: true, ms: Date.now() - started });
    }
  });
});
}
/* Problem-report files (UI-S-B2 task 6): saveTextFile asks where;
 * saveDailyReport writes userData/reports/<date>.txt silently and
 * returns the path. Content is renderer-built and secret-free by
 * construction (see app.js buildProblemReport). */
async function saveTextFile(opts) {
  const name = String((opts && opts.suggestedName) || 'ember-report.txt').replace(/[\\/:*?"<>|]/g, '_');
  const r = await dialog.showSaveDialog(win, { title: 'Save problem report', defaultPath: name,
    filters: [{ name: 'Text', extensions: ['txt'] }] });
  if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
  try { fs.writeFileSync(r.filePath, String((opts && opts.text) || '')); return { ok: true, path: r.filePath }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
}
function saveDailyReport(opts) {
  const date = String((opts && opts.date) || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'ember:saveDailyReport needs a YYYY-MM-DD date.' };
  try {
    const dir = path.join(app.getPath('userData'), 'reports');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, date + '.txt');
    fs.writeFileSync(f, String((opts && opts.text) || ''));
    return { ok: true, path: f };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
/* Global shortcut (UI-S-B2 task 9, the QS-tile substitute):
 * settings.globalShortcut (DEFAULT OFF) registers Ctrl+Alt+E,
 * which asks the renderer to toggle-connect the selected engine.
 * Applied from applySettingsSideEffects (every store:set) and from
 * the explicit ember:applyShortcut IPC; unregistered on quit. */
let shortcutRegistered = false;
function applyShortcut() {
  const on = !!((loadState().settings || {}).globalShortcut);
  try {
    if (on && !shortcutRegistered) {
      shortcutRegistered = globalShortcut.register('CommandOrControl+Alt+E', () => {
        if (win && !win.isDestroyed()) {
          if (!win.isVisible()) win.show();
          emitSvcEvent({ v: 1, event: 'app.shortcutToggle', data: {} });
        }
      });
    } else if (!on && shortcutRegistered) {
      globalShortcut.unregister('CommandOrControl+Alt+E');
      shortcutRegistered = false;
    }
  } catch { /* headless CI — the shortcut is optional */ }
}
function applyShortcutRoute(opts) {
  const s = loadState();
  s.settings = Object.assign({}, s.settings, { globalShortcut: !!(opts && opts.on) });
  saveState(); applyShortcut();
  return shortcutRegistered;
}
function storeGet(key) { const s = loadState(); return key ? s[key] : s; }
function storeSet(key, value) {
  // BUILD 2045 (scan F-5): shoot mode's demo seeding is
  // in-memory only in the renderer; this is the hard backstop —
  // in shoot mode the profile list and the selected profile
  // are NEVER persisted, so a diagnostic launch cannot write
  // demo profiles into a real store through any code path.
  if (SHOOT && (key === 'profiles' || key === 'selectedProfileId' || key === 'selectedEngine')) return true;
  const s = loadState(); s[key] = value; saveState();
  applySettingsSideEffects();   // startOnBoot / closeToTray take effect on save
  return true;
}
function secretHas(key) { return secretGet(key) != null; }
/* ---------- window controls (owner requirement C) ----------
 * The frameless window's minimize / maximize / close, driven by the
 * renderer's custom top bar. 'win:maximizeToggle' still returns
 * the NEW isMaximized state for any caller that wants it, but the
 * renderer's maximize GLYPH is written ONLY from the
 * 'win:maximized' event push (FIX-ADV L5, single writer — an
 * invoke result landing after the event could otherwise paint a
 * stale glyph). NOTE: 'win:close' goes
 * through the normal window 'close' path, so settings.closeToTray
 * still hides to the tray instead of quitting when enabled. */
function windowMinimize() { if (win && !win.isDestroyed()) win.minimize(); return true; }
function windowMaximizeToggle() {
  if (!win || win.isDestroyed()) return false;
  if (win.isMaximized()) win.unmaximize(); else win.maximize();
  return win.isMaximized();
}
function windowClose() { if (win && !win.isDestroyed()) win.close(); return true; }
function windowIsMaximized() { return !!(win && !win.isDestroyed() && win.isMaximized()); }
/* ---------- backup / restore (2042 Phase 3) ----------
 * Export writes the FULL store JSON (the same document the store
 * persists) to a user-chosen file. Import reads + parses a chosen
 * file and returns the parsed object — validation and application
 * are the renderer's job (it owns the store shape). App lock needs
 * NO main-process support: the PIN hash is renderer data, storable
 * through the existing store:set / secret:set bridges. */
async function backupExport(opts) {
  /* BUILD 2063 (NEW-3): the renderer builds the payload — plain
   * (credential-stripped) or encrypted-complete — and hands the
   * exact text here; main only asks where and writes it. The
   * loadState() fallback keeps older renderer/host pairings
   * working. A text payload is size-capped like engine configs. */
  const text = opts && typeof opts.text === 'string' ? opts.text : null;
  if (text !== null && text.length > 64 * 1024 * 1024) {
    return { ok: false, error: 'Backup payload exceeds the 64 MiB cap.' };
  }
  const r = await dialog.showSaveDialog(win, {
    title: opts && opts.encrypted ? 'Export Ember encrypted backup' : 'Export Ember backup',
    defaultPath: opts && opts.encrypted ? 'ember-backup-encrypted.json' : 'ember-backup.json',
    filters: [{ name: 'Ember backup', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
  try {
    fs.writeFileSync(r.filePath, text !== null ? text : JSON.stringify(loadState(), null, 1));
    return { ok: true, path: r.filePath };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
async function backupImport() {
  const r = await dialog.showOpenDialog(win, {
    title: 'Import Ember backup', properties: ['openFile'],
    filters: [{ name: 'Ember backup', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, cancelled: true };
  try {
    const data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    return { ok: true, data };
  } catch (e) { return { ok: false, error: 'Backup file is not valid JSON: ' + String(e.message || e) }; }
}
/* Engine config delivery (repair 2042, SINGBOX): sing-box reads its
 * config from a file (no stdin mode), so the renderer hands the
 * generated JSON here; it is written under
 * userData/engine-configs/<name> and the ABSOLUTE PATH is returned
 * for the proc's args. Validation is strict: `name` must be a bare
 * filename (no separators, no traversal), `text` a string under a
 * 1 MiB cap. Invalid input throws — the renderer's invoke rejects
 * with the reason, never a silent partial write. */
function writeEngineConfig(opts) {
  const name = String((opts && opts.name) || '');
  const text = opts && opts.text;
  if (!name || name !== path.basename(name) || name === '.' || name === '..' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.length > 128) {
    throw new Error('ember:writeEngineConfig needs a bare filename (letters, digits, dot, dash, underscore).');
  }
  if (typeof text !== 'string') throw new Error('ember:writeEngineConfig needs the config text as a string.');
  if (text.length > 1024 * 1024) throw new Error('ember:writeEngineConfig config text exceeds the 1 MiB cap.');
  const dir = path.join(app.getPath('userData'), 'engine-configs');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 }); // RR-4: credential config, owner-only
  fs.renameSync(tmp, file);
  return file;
}
/* BUILD 2062 (B-3): delete a generated engine config. The sing-box
 * config carries the profile's credentials in plaintext, so it must
 * not outlive its session: SingboxEngine.stop() deletes it (best
 * effort — a missing file is already deleted, never an error). Same
 * bare-filename validation as writeEngineConfig; nothing outside
 * userData/engine-configs/ is ever touched. */
function deleteEngineConfig(opts) {
  const name = String((opts && opts.name) || (typeof opts === 'string' ? opts : ''));
  if (!name || name !== path.basename(name) || name === '.' || name === '..' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.length > 128) {
    throw new Error('ember:deleteEngineConfig needs a bare filename (letters, digits, dot, dash, underscore).');
  }
  const file = path.join(app.getPath('userData'), 'engine-configs', name);
  try { fs.unlinkSync(file); return { deleted: true }; }
  catch (e) { if (e && e.code === 'ENOENT') return { deleted: false }; throw e; }
}
/* BUILD 2062 FIX (review W-5): a sing-box crash leaves the
 * plaintext config (profile credentials + the per-session clash
 * secret) in userData/engine-configs/ — SingboxEngine.stop()
 * deletes it only on a CLEAN stop. Boot deletes every file in
 * that directory: configs are ephemeral per-session artefacts
 * (written by writeEngineConfig, read once by the core at
 * start), so nothing in there is ever needed after a restart.
 * Best effort, never throws, never delays boot (a tiny dir,
 * one readdir); only regular files inside that one directory
 * are removed — subdirectories are left alone. */
function clearStaleEngineConfigs() {
  let removed = 0;
  try {
    const dir = path.join(app.getPath('userData'), 'engine-configs');
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        try {
          const file = path.join(dir, name);
          if (fs.statSync(file).isFile()) { fs.unlinkSync(file); removed++; }
        } catch { /* one unreadable entry never blocks the sweep */ }
      }
    }
  } catch { /* best effort */ }
  /* RR-4: crash leftovers of the manager's credential temp
   * files in os.tmpdir() — boot sweep (single-instance app,
   * so no live peer owns them) + quit clear share this. */
  try {
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (!/^ember-(singbox-ping|v2ray-test)-.+\.json$/.test(name)) continue;
      try { fs.unlinkSync(path.join(os.tmpdir(), name)); removed++; } catch {}
    }
  } catch { /* best effort */ }
  if (removed) hostLog.log('ember-host: removed ' + removed + ' stale engine config(s) left by a previous run');
  return { removed };
}
/* Mozilla dashboard port helpers (BUILD 2048 fix-round F) —
 * ports.dart / core_process.dart's _moveApi, ported: the old
 * host bind-tested the dashboard port before starting the
 * core and MOVED dashboard.listen in config.json when the
 * port was taken (up to 3 moves), because a core that cannot
 * bind its dashboard answers nothing at all. Pure helpers
 * (the chooser takes its bind tester) so the stub suite can
 * drive them without Electron. */
function mozillaPortOf(listen) {
  const s = String(listen || '');
  const colon = s.lastIndexOf(':');
  if (colon < 0) return null;
  const p = Number(s.slice(colon + 1));
  return Number.isInteger(p) && p >= 1 && p <= 65535 ? p : null;
}
function mozillaWithPort(listen, port) {
  const s = String(listen || '');
  const colon = s.lastIndexOf(':');
  const host = colon < 0 ? '127.0.0.1' : (s.slice(0, colon) || '127.0.0.1');
  return host + ':' + port;
}
function mozillaPortIsFree(port) {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => { srv.close(() => resolve(true)); });
  });
}
/* The listen to use: the configured one when its port binds
 * free on 127.0.0.1, else the first free port above it within
 * 3 moves (the old host's _apiMoves cap); null when the port
 * and all 3 moves are taken. A listen whose port cannot be
 * parsed is returned untouched — never mangled. */
async function mozillaChooseListen(listen, isFree) {
  const start = mozillaPortOf(listen);
  if (start === null) return listen;
  for (let move = 0; move <= 3; move++) {
    const port = start + move;
    if (port > 65535) break;
    if (await isFree(port)) return mozillaWithPort(listen, port);
  }
  return null;
}
/* The listen RECORDED in config.json (BUILD 2048 mini fix round,
 * S-2 residual) — READ-ONLY, and (BUILD 2048 G5, N2) PURE: no
 * side effect of any kind. Scenario: a previous session's
 * prepare moved the dashboard port (e.g. to 127.0.0.1:10821) and
 * the service-owned core is STILL running on it after an app
 * restart, while this session's dashboard base reset to the
 * 10820 default. Adoption must be able to probe the recorded
 * listen before anyone re-prepares: prepare's bind test would
 * see the recorded port taken BY OUR OWN CORE and move the
 * config away from the live core. This reader therefore does
 * NOT bind-test, does NOT move anything, writes NOTHING to
 * disk and — since G5 — does NOT re-aim this process's
 * dashboard base either: the pre-G5 version set
 * currentMozillaListen unconditionally on read, so a recorded
 * listen where NOTHING answered silently stranded every
 * dashboard call on a dead port and nothing ever restored the
 * base. Re-aiming is now the ADOPT verb's job
 * (mozillaAdoptRecordedListen below): probe first, re-aim
 * only on success. This reader returns dashboard.listen
 * verbatim (null when the file or the listen is
 * absent/unparseable). */
function mozillaRecordedListen() {
  try {
    const raw = fs.readFileSync(path.join(mozillaDataDir(), 'config.json'), 'utf8');
    const cfg = JSON.parse(raw);
    const listen = cfg && cfg.dashboard && typeof cfg.dashboard.listen === 'string'
      ? cfg.dashboard.listen : null;
    if (!listen || mozillaPortOf(listen) === null) return null;
    return listen;
  } catch { return null; }
}
/* Does a Mozilla dashboard ANSWER at the given listen? The
 * probe carries the core's local token; a dashboard answers
 * 200 with it, or 401/403 without a valid one — any of those
 * proves a dashboard is live at that listen (the same rule
 * prepareMozillaData's live-core check uses). */
async function mozillaProbeListen(listen) {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 1500);
    const headers = {};
    const token = mozillaLocalToken();
    if (token) headers['x-local-token'] = token;
    const res = await fetch('http://' + listen + '/api/status', { signal: ctl.signal, headers });
    clearTimeout(timer);
    return !!res && (res.status === 200 || res.status === 401 || res.status === 403);
  } catch { return false; }
}
/* Mozilla data-dir preparation (BUILD 2044, F2): before the core
 * is spawned with -app -data-dir, ensure <dataDir>/config.json
 * carries dashboard.listen (CoreLocator.setDashboardListen's
 * shape; the default 127.0.0.1:10820 is written ONLY when no
 * listen is configured — a moved listen is never overridden).
 * Atomic write (tmp + rename), other config fields preserved.
 * BUILD 2048 fix-round F: the configured listen is now also
 * bind-tested (mozillaChooseListen above); when its port is
 * taken the listen MOVES (up to 3) and the moved value is
 * written + returned as `listen`, so the renderer and this
 * process's own dashboard calls use the ACTUAL port. When
 * every candidate is taken the prepare fails honestly rather
 * than spawning a core whose dashboard can never bind. */
async function prepareMozillaData() {
  try {
    const dir = mozillaDataDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'config.json');
    let cfg = {};
    let raw = null;
    try { raw = fs.readFileSync(file, 'utf8'); } catch { raw = null; /* absent: fresh {} below */ }
    if (raw !== null) {
      // FIX ROUND 1 (M4): a config that exists but does not parse
      // (or parses to a non-object) is NEVER overwritten blind —
      // it may hold recoverable settings this build's parser
      // rejects. Back the original up and fail honestly.
      let parsed = null, parseErr = null;
      try { parsed = JSON.parse(raw); } catch (e) { parseErr = e; }
      if (parseErr || !parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        const bad = file + '.bad-' + Date.now();
        try { fs.copyFileSync(file, bad); } catch { /* backup best-effort; still refuse */ }
        return { ok: false, error: 'Mozilla core config.json ' +
          (parseErr ? 'is not valid JSON (' + String(parseErr.message || parseErr) + ')' : 'is not a JSON object') +
          ' — the original was preserved as ' + path.basename(bad) + '; fix or remove config.json and retry.' };
      }
      cfg = parsed;
    }
    if (!cfg.dashboard || typeof cfg.dashboard !== 'object') cfg.dashboard = {};
    const configured = cfg.dashboard.listen || '127.0.0.1:10820';
    /* BUILD 2048J (M3): prepare during a LIVE core follows the
     * adoption rule — when a dashboard already ANSWERS at the
     * configured listen, a core is running there and the listen
     * is NEVER bind-tested or moved under it (the bind test
     * would see our own core's port taken and rewrite the
     * config away from the live core). The probe carries the
     * core's local token; a dashboard answers 200 with it, or
     * 401/403 without a valid one — any of those proves a
     * dashboard is live at that listen. */
    const liveThere = await mozillaProbeListen(configured);
    if (liveThere) {
      currentMozillaListen = configured;
      return { ok: true, dataDir: dir, listen: configured };
    }
    const chosen = await mozillaChooseListen(configured, mozillaPortIsFree);
    if (chosen === null) {
      return { ok: false, error: 'Mozilla dashboard port ' + mozillaPortOf(configured) +
        ' and the next 3 ports are all in use — close the program holding them and retry.' };
    }
    if (chosen !== cfg.dashboard.listen) {
      cfg.dashboard.listen = chosen;
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
      fs.renameSync(tmp, file);
    }
    currentMozillaListen = chosen;
    return { ok: true, dataDir: dir, listen: chosen };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
/* Read-only recorded-listen bridge (S-2 residual, above):
 * returns config.json's dashboard.listen or null. PURE since
 * G5 (N2) — reading it changes nothing in this process. */
/* BUILD 2048 G5 (N2): recorded-listen ADOPTION, in main —
 * where the state it settles actually lives. Reads the
 * recorded listen, probes it with the core's local token
 * (mozillaProbeListen), and ONLY on success re-aims this
 * process's dashboard base (currentMozillaListen) at it.
 * Returns {ok, listen?, base} where base is the base main
 * settled on: the recorded listen on success, the UNCHANGED
 * current base on any failure (no recorded listen, unparseable,
 * or nothing answering there). The renderer's
 * _adoptableRunningCore drives adoption through this verb;
 * its own dashboardBase follows the returned base. */
async function mozillaAdoptRecordedListen() {
  const recorded = mozillaRecordedListen();
  if (!recorded) return { ok: false, base: mozillaApiBase() };
  if (!await mozillaProbeListen(recorded)) return { ok: false, base: mozillaApiBase() };
  currentMozillaListen = recorded;
  return { ok: true, listen: recorded, base: mozillaApiBase() };
}
/* BUILD 2048 G5 (M3): main's ACTUAL current dashboard base —
 * the base net:httpLocal will use for the next call. The
 * sign-in flow pins against this at pin-check time, not
 * against a renderer-side variable that routes nothing. */
/* BUILD 2048 G5 (L5): Mozilla sign-out clears the sign-in
 * view's dedicated session partition from main (FxA cookies
 * must not outlive the account they signed in). Fixed
 * partition name, no renderer input. */
async function mozillaClearSignInStorage() {
  try {
    const ses = session.fromPartition('ember-mozilla-signin');
    if (!ses || typeof ses.clearStorageData !== 'function') return false;
    await ses.clearStorageData();
    return true;
  } catch { return false; }
}
/* Lantern data-dir path (BUILD 2047, item 7; BUILD 2048, item 1):
 * radiance's own default data location is %ProgramData%\Lantern —
 * NOT the user-writable install tree's user-data\lantern, whose
 * base name triggers radiance's managed-name secured-dir protocol
 * on first start. BUILD 2048: this handler is a PURE path
 * computation — it performs NO filesystem operations at all.
 * The 2047 version mkdirSync'd the dir from this (user-context)
 * process, so the dir was owned by the user's SID, and radiance's
 * dirsecurity (running as SYSTEM, trusting only SYSTEM /
 * Administrators owners) rejected it and the daemon exited
 * before its pipe appeared. Preparation and ownership of the
 * data dir now belong to the SYSTEM service, which creates /
 * repairs it inside lantern.start; the renderer passes the path
 * returned here to lanternd as --data-path / --log-path. */
function prepareLanternData() {
  const base = process.env.ProgramData || 'C:\\ProgramData';
  const dir = path.join(base, 'Lantern');
  return { ok: true, dataDir: dir };
}
/* Lantern daemon log tail (BUILD 2059 Phase 3, GET
 * /api/lantern/logs): read-only tail of the NEWEST *.log
 * file in %ProgramData%\Lantern\logs — the daemon's own
 * diagnostics, written there by lanternd itself
 * (--log-path <data>\logs). Last 200 lines, capped at
 * 64 KiB. A missing dir / no log file yet is an honest
 * empty answer, never an error: a daemon that never ran
 * has no logs. Async throughout (fix2050 §2.5 sync-IO
 * gate: a diagnostic route never blocks the host thread
 * on disk). This reads log files only — it never
 * enumerates, moves or rewrites the data dir, so the
 * prepare/repair contents fence (F-6, lantern-manager.js)
 * is untouched. */
async function lanternLogs() {
  const base = process.env.ProgramData || 'C:\\ProgramData';
  const dir = path.join(base, 'Lantern', 'logs');
  let names;
  try { names = (await fs.promises.readdir(dir)).filter((f) => /\.log$/i.test(f)); }
  catch { return { logs: '', file: null, lines: 0, note: 'no Lantern log directory yet' }; }
  if (!names.length) return { logs: '', file: null, lines: 0, note: 'no Lantern log file yet' };
  let best = null;
  let bestMtime = -1;
  for (const n of names) {
    try {
      const st = await fs.promises.stat(path.join(dir, n));
      if (st.mtimeMs > bestMtime) { bestMtime = st.mtimeMs; best = n; }
    } catch { /* an unreadable entry loses to a readable one */ }
  }
  if (!best) return { logs: '', file: null, lines: 0, note: 'no readable Lantern log file' };
  let text;
  try { text = await fs.promises.readFile(path.join(dir, best), 'utf8'); }
  catch (e) { return { logs: '', file: best, lines: 0, note: 'Lantern log file unreadable: ' + String((e && e.message) || e) }; }
  const lines = text.split(/\r?\n/).filter((l) => l.length);
  const tail = lines.slice(-200);
  const tailJoined = tail.join('\n');
  /* BUILD 2059 (L1): lines counts the lines actually returned
   * and truncated covers BOTH cuts — the 200-line tail and the
   * 64 KiB slice (the old code reported the tail's count and
   * ignored the byte slice, so a caller saw lines: 200 with a
   * log cut mid-line and truncated: false). */
  const joined = tailJoined.length > 65536 ? tailJoined.slice(-65536) : tailJoined;
  return { logs: joined, file: best, lines: joined.length ? joined.split('\n').length : 0, truncated: lines.length > 200 || joined.length < tailJoined.length };
}
/* BUILD 2048E (Mozilla in-app sign-in view — arman contract,
 * mozilla-flow-contract-2026-11-30.md §2 Step 2 + G6): the FxA
 * authorize URL is opened in an APP-CONTROLLED window, because
 * the OAuth redirect target is Mozilla's registered success
 * PAGE (…/oauth/success/<client_id>), not anything the app
 * owns — a pure system-browser flow can never hand the code
 * back. The window's navigations are watched for a main-frame
 * URL under the success prefix; that navigation is CANCELLED
 * and its {code, state, error} resolves the invoke — the old
 * hosts' WebView intercept (browser_signin_page.dart), in
 * Electron shape. The login itself happens entirely on
 * Mozilla's own pages inside the view; the shell never sees a
 * password. The initial URL is gated by the shared predicate
 * in signin-view-gate.cjs (BUILD 2053, M1): https on
 * accounts.firefox.com, NO path condition — the core issues
 * https://accounts.firefox.com/authorization?… (core/internal/
 * fxa/oauth.go browserAuthorizeURL) and the old host loaded
 * that authUrl verbatim. (The pre-2053 gate demanded
 * /oauth/authorize, a path the core never issues, so no window
 * ever opened.) The view has no preload, no Node, and cannot
 * navigate the app window.
 * Resolves null when the user closes the window first, and
 * {superseded:true} when a newer invoke replaces it (G5, N1 —
 * see closeMozillaSignInView below). */
let mozillaSignInWin = null;
/* BUILD 2048J (B1/H1) + BUILD 2053 (M1): the success-prefix
 * test and its {code, state, error} parse live in
 * signin-view-gate.cjs (mozillaSignInSuccessResult, required
 * at the top of this file) so the CI contract leg pins the
 * intercept against the real core alongside the URL gate. */
/* BUILD 2048 G5 (N1): the sign-in view's lifecycle belongs to
 * the FLOW, not to whichever invoke happens to be pending.
 * mozillaSignInSettle is the pending invoke's resolver for the
 * CURRENT window; closeMozillaSignInView(outcome) settles it
 * with the given outcome and closes the window. Outcomes:
 *   {code, state, error}  the intercepted success (settleWith)
 *   null                  user-close semantics (the window was
 *                         closed, by the user or by the flow's
 *                         own settle via ember:mozillaSignInViewClose)
 *   {superseded: true}    a NEWER invoke replaced this window —
 *                         distinct from null so the superseded
 *                         flow treats it as neither success nor
 *                         user-close (it hands its core session
 *                         back via DELETE and reports the
 *                         supersede, never a false "window
 *                         closed" and never a false success). */
let mozillaSignInSettle = null;
/* BUILD 2048 (A-6): every sign-in window carries a per-window
 * ID, registered here when the invoke creates it. The flow
 * learns its own window's id (ember:mozillaSignInViewId, and
 * attached to the invoke's settle result) and names it when it
 * asks for the close — a close whose id is not the CURRENT
 * window's id is a no-op, so a superseded flow's late settle
 * can never close the newer flow's window. */
let mozillaSignInViewSeq = 0;
let mozillaSignInViewId = null;
/* BUILD 2059 Phase 2 (P-3): settled sign-in results, kept
 * for the long-poll fallback route (GET
 * /api/mozilla/signin-view/:viewId/result) — a flow whose WS
 * is down can still learn its result. recordMozillaSignInResult
 * is the single settle point: it records, wakes long-poll
 * waiters, and broadcasts the WS event. The map keeps only
 * the most recent 8 settled views. */
const mozillaSignInSettled = new Map(); // viewId -> result (null | {code,state,error} | {superseded:true})
const mozillaSignInWaiters = new Map(); // viewId -> Set<resolve>
function recordMozillaSignInResult(viewId, result) {
  mozillaSignInSettled.set(viewId, result);
  while (mozillaSignInSettled.size > 8) {
    mozillaSignInSettled.delete(mozillaSignInSettled.keys().next().value);
  }
  const waiters = mozillaSignInWaiters.get(viewId);
  if (waiters) {
    mozillaSignInWaiters.delete(viewId);
    for (const resolve of waiters) { try { resolve({ settled: true, result }); } catch {} }
  }
  emitSvcEvent({ v: 1, event: 'mozilla.signinView', data: { viewId, result } });
}
/* Long-poll waiter: resolves {settled:true, result} when the
 * view settles, {settled:false} after the timeout (the caller
 * re-polls), or {settled:false, unknown:true} when no live
 * view and no settled result carry this id. */
function waitMozillaSignInResult(viewId, timeoutMs) {
  if (mozillaSignInSettled.has(viewId)) {
    return Promise.resolve({ settled: true, result: mozillaSignInSettled.get(viewId) });
  }
  if (mozillaSignInViewId !== viewId) return Promise.resolve({ settled: false, unknown: true });
  const timeout = Math.min(Math.max(Number(timeoutMs) || 120000, 1000), 300000);
  return new Promise((resolve) => {
    const remove = () => {
      const set = mozillaSignInWaiters.get(viewId);
      if (set) { set.delete(wrapped); if (!set.size) mozillaSignInWaiters.delete(viewId); }
    };
    const timer = setTimeout(() => { remove(); resolve({ settled: false }); }, timeout);
    const wrapped = (v) => { clearTimeout(timer); remove(); resolve(v); };
    if (!mozillaSignInWaiters.has(viewId)) mozillaSignInWaiters.set(viewId, new Set());
    mozillaSignInWaiters.get(viewId).add(wrapped);
  });
}
function closeMozillaSignInView(outcome) {
  const w = mozillaSignInWin;
  mozillaSignInWin = null;
  mozillaSignInViewId = null;
  const settle = mozillaSignInSettle;
  mozillaSignInSettle = null;
  if (settle) settle(outcome === undefined ? null : outcome);
  if (w && !w.isDestroyed()) { try { w.close(); } catch { /* already gone */ } }
}
/* The flow's close verb (G5, N1): every flow settle path in
 * the renderer (deadline, cancel, page-leave, poll-success,
 * terminal failure) calls this so the view never outlives the
 * flow that opened it. Settles the pending invoke as a
 * user-close (null); a no-op when no view is open.
 * BUILD 2048 (A-6): the verb takes the caller's view id — when
 * an id is given and it is NOT the current window's id, the
 * close is a no-op (returns false): that caller is a stale,
 * superseded flow and the window now belongs to a newer one.
 * A close with no id keeps the legacy behaviour (the direct
 * main-side callers and older bridges). */
function closeMozillaSignInViewById(viewId) {
  /* BUILD 2059 Phase 2 (T13 lock): a numbered id that is not
   * the CURRENT view's id is a no-op returning false — including
   * when NO view is open (mozillaSignInViewId null). The old
   * guard required the current id to be non-null first, so a
   * stale close after the view had already closed reported
   * closed:true for a window that no longer existed. The
   * renderer ignores the return (best-effort close), so this
   * changes no flow behaviour — only the honesty of the answer. */
  if (typeof viewId === 'number' && viewId !== mozillaSignInViewId) return false;
  closeMozillaSignInView(null);
  return true;
}
/* BUILD 2048 (A-6): the current sign-in window's id (null when
 * no window is open) — the renderer reads it right after it
 * starts its view invoke and stores it as its flow identity. */
/* BUILD 2059 Phase 2 (P-3): the sign-in view over HTTP.
 * startMozillaSignInView(url) opens the app-controlled FxA
 * window and returns {viewId} IMMEDIATELY — the result
 * ({code, state, error} / null / {superseded:true}) is NOT
 * the return value anymore: it settles through
 * recordMozillaSignInResult (recorded for the long-poll
 * route, broadcast over the WS push channel). A gate
 * refusal now THROWS (the HTTP route turns it into an
 * {ok:false} envelope) instead of returning null. The gate,
 * the dedicated-partition window, the success intercept and
 * the supersede semantics are unchanged — only the settle
 * transport moved (the old ipcMain.handle resolved a
 * long-lived promise). */
function startMozillaSignInView(url) {
  /* BUILD 2053 (M1): the gate is the shared predicate —
   * https + accounts.firefox.com, no path condition (the core
   * issues /authorization?…; the pre-2053 /oauth/authorize
   * regex rejected it and no window ever opened). */
  if (!isMozillaSignInUrl(url)) {
    hostLog.log('ember-host: mozilla sign-in view refused a non-FxA URL: ' +
      String(url || '').slice(0, 120));
    throw new Error('mozilla sign-in view refused a non-FxA URL');
  }
  /* G5 (N1): a second call while a window exists SUPERSEDES
   * it — the existing window is closed first (its pending
   * flow settles {superseded:true}, NEVER null-as-cancel:
   * the pre-G5 shape focused the old window and returned null,
   * which the new flow read as "user closed the view" and
   * cancelled a sign-in the user never touched) — and a FRESH
   * window opens for the new call below. */
  if (mozillaSignInWin) closeMozillaSignInView({ superseded: true });
  let settled = false;
  /* BUILD 2048 (A-6): this window's identity — the settle
   * result carries it (WS data + long-poll both return
   * {viewId, result}) so the flow can name its own window
   * on close. */
  const viewId = ++mozillaSignInViewSeq;
  const settleResult = (outcome) => {
    if (settled) return;
    settled = true;
    recordMozillaSignInResult(viewId, outcome === undefined ? null : outcome);
  };
  const w = new BrowserWindow({
    width: 520, height: 720, title: 'Sign in with Mozilla',
    autoHideMenuBar: true, parent: win || undefined, modal: false,
    /* BUILD 2059 Phase 5 (icon): the mobile shield mark, as on
     * the main window. */
    icon: path.join(__dirname, 'assets', 'ember-icon-shield.ico'),
    /* L5: a dedicated session partition — FxA cookies never
     * mix with the app window's default session. The verified
     * properties are unchanged: sandboxed, isolated, no Node,
     * nothing injected. */
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition: 'ember-mozilla-signin' },
  });
  mozillaSignInWin = w;
  mozillaSignInSettle = settleResult;
  mozillaSignInViewId = viewId;
  const settleWith = out => {
    if (mozillaSignInWin === w) mozillaSignInWin = null;
    if (mozillaSignInSettle === settleResult) mozillaSignInSettle = null;
    if (mozillaSignInViewId === viewId) mozillaSignInViewId = null;
    settleResult(out);
    try { w.close(); } catch { /* already gone */ }
  };
  /* BUILD 2053 (M3): old-host guard shape — navigation is
   * ALLOWED; the guard intercepts ONLY the success prefix
   * (cancel that navigation, hand {code, state, error} to
   * the flow). The pre-2053 origin-confinement preventDefault
   * (any non-FxA-origin main-frame navigation denied) was
   * stricter than the old WebView2 ever was and could kill a
   * real FxA redirect chain mid-flow; it is removed. */
  const guard = (e, navUrl) => {
    const hit = mozillaSignInSuccessResult(navUrl);
    if (hit) {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      settleWith(hit);
      return;
    }
  };
  w.webContents.on('will-navigate', guard);
  w.webContents.on('will-redirect', guard);
  /* B1: an SPA transition to the success URL fires no
   * will-navigate/will-redirect — watch in-page navigations
   * too, or that transition hangs the flow forever. */
  w.webContents.on('did-navigate-in-page', (_e, navUrl) => {
    const hit = mozillaSignInSuccessResult(navUrl);
    if (hit) settleWith(hit);
  });
  /* H1: the view opens no new windows, ever. BUILD 2053
   * (M3): the denial is LOGGED through the host log — a
   * silent denial is a diagnosability gap. */
  if (typeof w.webContents.setWindowOpenHandler === 'function') {
    w.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
      hostLog.log('ember-host: mozilla sign-in view denied a new-window request: ' +
        String(popupUrl || '').slice(0, 120));
      return { action: 'deny' };
    });
  }
  w.on('closed', () => {
    if (mozillaSignInWin === w) mozillaSignInWin = null;
    if (mozillaSignInSettle === settleResult) mozillaSignInSettle = null;
    if (mozillaSignInViewId === viewId) mozillaSignInViewId = null;
    settleResult(null);
  });
  /* BUILD 2054 (F3): a main-frame load failure is logged
   * with its Chromium error code the moment it happens —
   * code + description only, never the URL (the URL
   * carries OAuth state; the gate already proved its host
   * is accounts.firefox.com). The loadURL catch below
   * remains the settle path; this line is the evidence
   * that distinguishes a routing failure (ERR_FAILED
   * while the tunnel is up) from a user close. */
  w.webContents.on('did-fail-load', (_e, errorCode, errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    hostLog.log('ember-host: mozilla sign-in view did-fail-load: ' +
      String(errorDescription || '') + ' (' + String(errorCode) + ')');
  });
  /* BUILD 2053 (M3): a loadURL rejection still settles the
   * view as a user-close (null) — but it is LOGGED first;
   * pre-2053 it was silent, so a failed load was
   * indistinguishable from a user close in the log. */
  w.loadURL(url).catch((e) => {
    hostLog.log('ember-host: mozilla sign-in view loadURL failed: ' + String((e && e.message) || e));
    settleWith(null);
  });
  return { viewId };
}
/* FIX ROUND 1 (M3): resolves a BOOLEAN — true = the URL was
 * handed to the OS browser, false = refused/failed — so callers
 * (mozillaSignIn) can surface an honest error instead of
 * claiming success on a silent no-op. */
async function shellOpen(url) {
  try {
    if (typeof url === 'string' && /^https:\/\//.test(url)) { await shell.openExternal(url); return true; }
    /* BUILD 2044 (F2): the Mozilla sign-in link is the ONE http URL
     * the shell may open — the core dashboard's own loopback base,
     * exact origin, /app/login/<code> path shape only (dashboard.go
     * handleLoginLink). Everything else http is refused. */
    /* BUILD 2048 fix-round F: the port is the PREPARED one
     * (mozillaDashboardPort()) — the dashboard may have moved
     * off 10820 when that port was taken. */
    if (typeof url === 'string' && new RegExp('^http://127\\.0\\.0\\.1:' + mozillaDashboardPort() + '/app/login/[A-Za-z0-9_-]+$').test(url)) {
      await shell.openExternal(url);
      return true;
    }
  } catch { /* fall through to refusal */ }
  return false;
}
function appMeta() {
  return { version: app.getVersion(), shoot: SHOOT, platform: process.platform,
    appRoot: appRoot(), userData: app.getPath('userData'),
    engineDirs: Object.fromEntries(ENGINE_FOLDERS.map(f => [f, engineDir(f)])) };
}
function setProtection(word) { protectionWord = String(word || 'Not protected'); refreshTray(); return true; }

/* ---------- lifecycle ---------- */
/* BUILD 2050 (R-42, spec §2.2 edge iv) + FIX ROUND 1 (B-2):
 * --uninstall-cleanup is a HARD BRANCH (host/main-entry.js):
 * when the arg is present this process runs ONLY the cleanup
 * (awaited), exits with its honest code for Inno to read, and
 * can never reach the single-instance lock, a window, converge
 * or any engine code. The launch path exists solely inside
 * launch()'s body below. Behavioural lock: fix2050 suite §A
 * drives runMainEntry in a subprocess and asserts by EFFECTS. */
const { runMainEntry } = require('./host/main-entry');
runMainEntry({
  argv: process.argv,
  runCleanup: ({ deleteData }) => {
    const { runUninstallCleanup } = require('./host/uninstall-cleanup');
    return runUninstallCleanup({ deleteData });
  },
  exit: (code) => process.exit(code),
  /* FIX ROUND 2 (W-a): the W-1 job probe is launch-only work
   * (it spawns a disposable sleeper) — wired as beforeLaunch
   * so cleanup mode runs nothing but the cleanup. */
  beforeLaunch: () => probeJobBackend(),
  launch: () => {
if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  /* BUILD 2050 (R-39, WS-B §5 item 5): before-quit is HELD
   * while settleForQuit() runs (bounded — its internal
   * deadline hands over to the sync path); only then does the
   * quit proceed. Close-to-tray is unchanged: the window
   * 'close' handler hides instead of quitting, so this fires
   * only on a real quit. */
  let quitSettled = false;
  app.on('before-quit', async (e) => {
    quitting = true;
    try { globalShortcut.unregisterAll(); } catch {}
    /* BUILD 2059 Phase 2 scan-to-zero F3: the HTTP API server is
     * never otherwise stopped in main (process exit closes its
     * listener) — remove its port file here so a stale
     * ember2059-api.json never points diagnostics at a dead port
     * after a clean quit. Best-effort; the file is rewritten on
     * the next launch either way. */
    try { fs.unlinkSync(httpApi.portFile); } catch {}
    if (quitSettled) return;
    if (NO_SYSTEM) { logNoSystem('the quit settle (before-quit held settle)'); return; }
    e.preventDefault();
    await quitSettle.settleForQuit();
    /* BUILD 2060: the driver-owned Mozilla core is stopped
     * politely here (exit POST + close stdin, ≤3 s) — the
     * proc-manager stopAll above never sees it. A session-end
     * quit never reaches this handler; there the stdin-pipe
     * leash ends the core when this process dies. */
    try { await mozillaStopDriverCore(); } catch {}
    /* BUILD 2062 (appearance/H-4): Clear connection log on exit —
     * the setting's consumer. Best-effort, sync, last: the log is
     * truncated only after the settle + driver stop above. */
    try { if (stateCache.settings && stateCache.settings.clearLogOnExit) clearServiceLog({}); } catch {}
    quitSettled = true;
    app.quit();
  });
  /* Session-end (Windows shutdown / logoff): before-quit
   * never fires, so the synchronous settle runs here. */
  app.on('session-end', () => {
    /* BUILD 2059 Phase 2 scan-to-zero F3: same port-file removal
     * as before-quit (sync here — the session-end settle is
     * synchronous and the process dies right after). */
    try { fs.unlinkSync(httpApi.portFile); } catch {}
    if (NO_SYSTEM) { logNoSystem('the quit settle (session-end sync settle)'); return; }
    quitSettle.syncSettle();
    /* BUILD 2062 (appearance/H-4): same clear-on-exit consumer as
     * before-quit — session-end never fires before-quit. */
    try { if (stateCache.settings && stateCache.settings.clearLogOnExit) clearServiceLog({}); } catch {}
  });
  app.whenReady().then(async () => {
    loadState(); migratePcFix2059Settings(); applySettingsSideEffects();
    clearStaleEngineConfigs(); // BUILD 2062 FIX (review W-5): a crashed run's plaintext engine configs never survive a restart
    try { screen.on('display-metrics-changed', clampWindowToItsDisplay); } catch {}
    /* BUILD 2059 Phase 2: the HTTP API server starts on the
     * app-ready lifecycle (same trigger as converge), never
     * gated on renderer load and never on the
     * --uninstall-cleanup path (that path never reaches
     * launch()). A listen failure fails LOUDLY — a window
     * with no API server would be blank with no error. */
    try {
      const started = await httpApi.start();
      httpApiPort = started.port;
      wsBroadcast = httpApi.broadcast;
    } catch (e) {
      hostLog.log('ember-host: FATAL: HTTP API server failed to start: ' +
        String((e && e.message) || e) + ' — quitting (a window with no API server would load nothing)');
      app.quit();
      return;
    }
    createWindow();
    /* BUILD 2062 (appearance/H-4, H-8): update check on launch —
     * only when the setting is on (DEFAULT OFF). The result reaches
     * the renderer as an 'update.available' push; no update means
     * silence, exactly like the manual check's up-to-date path. */
    try {
      if (stateCache.settings && stateCache.settings.updateCheckOnLaunch) {
        checkUpdates().then(r => {
          if (r && r.available) emitSvcEvent({ v: 1, event: 'update.available', data: { version: r.version, url: r.url, name: r.name } });
        }).catch(() => {});
      }
    } catch {}
    /* BUILD 2050 (R-40, WS-B §5 item 4): converge-on-start
     * repairs what a previous run left behind. Skipped entirely
     * under EMBER2050_NO_SYSTEM=1 (R-36 tier a).
     * SCAN 2050 ROUND 2 (R2-03): the pass is DE-GATED from the
     * renderer. It originally fired on did-finish-load ("after
     * first paint"), so a renderer load failure silenced the
     * whole pass — no announcement, no repair, no log line. It
     * now fires on the app-ready lifecycle, immediately after
     * window creation: that is BEFORE first paint, and it stays
     * async and NOT awaited, so it can never delay the window.
     * The pass writes its own start line first, so every launch
     * leaves a host-log trace; a renderer load failure is
     * host-logged separately below and changes nothing here. */
    if (NO_SYSTEM) logNoSystem('converge-on-start');
    if (win && !NO_SYSTEM) {
      hostLog.log('ember-host: converge-on-start: starting (app-ready trigger — not gated on the renderer loading; runs before first paint, not awaited)');
      logAbsentConvergeSeams(hostLog);
      new Converge(buildConvergeDeps({
        log: hostLog, lanternManager,
        processSeam, corePaths, procManager, proxySeam: wininetProxySeam,
        tunManager, winService,
      })).runConverge();
    }
    /* R-36: the test-control surface opens only under
     * EMBER2050_TEST=1 — in the shipped configuration
     * testControl.enabled is false and nothing happens here. */
    if (testControl.enabled) {
      testControl.start().catch((e) => hostLog.log('ember-host: test-control start FAILED: ' + String((e && e.message) || e)));
    }
    try {
      tray = new Tray(trayIcon());
      refreshTray();
    } catch { tray = null; /* headless (xvfb CI) — tray is optional */ }
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
  },
}).catch(() => process.exit(1));

