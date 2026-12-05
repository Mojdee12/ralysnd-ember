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
const { app, BrowserWindow, Tray, Menu, ipcMain, safeStorage, shell, nativeImage, screen, dialog, session, globalShortcut } = require('electron');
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
const { HostLog, readServiceLogTail } = require('./host/host-log');
const { createCorePaths } = require('./host/core-paths');
const { createJobBackend } = require('./host/job-object');
const { createReaper, createProcessSeam } = require('./host/reap');
const { createTestControl, isTestMode } = require('./host/test-control');
const { createBoundary, installUncaughtPolicy } = require('./host/manager-boundary');
const { ProcManager } = require('./host/proc-manager');
const { TunManager } = require('./host/tun-manager');
const { OpenvpnManager, sweepOvpnResidue } = require('./host/openvpn-manager');
const { WgManager } = require('./host/wg-manager');
const { WarpManager } = require('./host/warp-manager');
const { LanternManager, isLanternDataPath } = require('./host/lantern-manager');
const { UrManager } = require('./host/ur-manager');
const { MozillaTailGate, attachMozillaTailer, captureMozillaOffset,
  mozillaLogDir, mozillaDataDirFromArgs } = require('./host/mozilla-tailer');
const { Converge } = require('./host/converge');
const { QuitSettle } = require('./host/quit-settle');
const { createSvcRouter, buildConvergeDeps, logAbsentConvergeSeams,
  withExeKey } = require('./host/integration');
/* BUILD 2055 (WS3 re-scope): the host's seam to the one-shot
 * Go kill switch helper (core/cmd/ember-killswitch) — the
 * router hands it each killswitch verb; the helper installs
 * the persistent WFP rules per verb and exits. */
const { createKillswitchRun, killswitchExePath } = require('./host/killswitch-helper');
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
/* The ONE svc:event sink: manager/proc events reach the
 * renderer over the same forwarding the pipe era used, minus
 * the pipe (R-33). */
const emitSvcEvent = (ev) => { if (win && !win.isDestroyed()) win.webContents.send('svc:event', ev); };
/* BUILD 2050 (WS-B §5 item 3): the Mozilla drain-before-exit
 * gate sits at proc-manager's emit sink — a mozilla proc.exit
 * is delivered only after the log tailer's final drain, so
 * tailed lines always land first in the real host. */
const mozillaGate = new MozillaTailGate({});
const procManager = new ProcManager({
  corePaths, log: hostLog, boundary: hostBoundary,
  job: jobBackend, reaper: createReaper({ log: hostLog }),
  emit: mozillaGate.wrapEmit(emitSvcEvent),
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
/* WS-F (R-36 tier a): fixture stores ONLY under the test flag —
 * a harness launch may point the wg/warp stores at a fixture
 * dir (EMBER2050_TEST_FIXTURE_DIR) so store legs touch no
 * machine state. In the shipped configuration (no flag) the
 * managers keep their real ProgramData stores, unchanged. */
const TEST_FIXTURE_DIR = isTestMode(process.env) && process.env.EMBER2050_TEST_FIXTURE_DIR
  ? process.env.EMBER2050_TEST_FIXTURE_DIR : null;
/* SCAN 2050 F-02: the re-point is never silent — when the
 * fixture dir takes effect, the host log names it and what it
 * moved, so a launch against fixture stores is visible in the
 * one artefact the owner reads. */
if (TEST_FIXTURE_DIR) {
  try {
    hostLog.log('ember-host: EMBER2050_TEST_FIXTURE_DIR=' + TEST_FIXTURE_DIR +
      ' — the WG store dir, the WARP store path and the URnetwork state root are RE-POINTED at this fixture directory' +
      ' (EMBER2050_TEST=1 only; the real ProgramData stores are untouched by this launch)');
  } catch {}
}
/* BUILD 2054 (F3): the TUN manager exempts the app's own
 * executable from the Mozilla session's tunnel (the sign-in
 * view must load while that tunnel is up) — the name is the
 * packaged exe's basename, resolved here where the process
 * identity is known. */
const tunManager = new TunManager({ proc: procManager, log: hostLog, emit: emitSvcEvent,
  appExeName: path.basename(process.execPath) });
const openvpnManager = new OpenvpnManager({ corePaths, log: hostLog, emit: emitSvcEvent, procManager });
const wgManager = new WgManager({ corePaths, log: hostLog, emit: emitSvcEvent,
  ...(TEST_FIXTURE_DIR ? { storeDir: path.join(TEST_FIXTURE_DIR, 'wireguard') } : {}) });
const warpManager = new WarpManager({ log: hostLog,
  ...(TEST_FIXTURE_DIR ? { store: path.join(TEST_FIXTURE_DIR, 'warp.json') } : {}) });
const lanternManager = new LanternManager({ corePaths, log: hostLog, procManager });
/* BUILD 2050 (B-UR, R-28): the URnetwork vendor-CLI face —
 * ur-manager drives bringyour's connect-core CLI through
 * proc-manager; its state root resolves LAZILY (stateRootFn)
 * because app.setPath('userData', …) runs further below, and
 * the fixture override points it at the harness dir like the
 * wg/warp stores above. */
const urManager = new UrManager({ corePaths, log: hostLog, proc: procManager,
  stateRootFn: () => TEST_FIXTURE_DIR
    ? path.join(TEST_FIXTURE_DIR, 'urnetwork')
    : path.join(app.getPath('userData'), 'urnetwork') });
/* R-39 quit settle: Lantern disconnect-then-stop, then
 * proc-manager's serial stopAll, bounded; syncSettle is the
 * session-end / last-resort path. DEV-10: it holds no wg/warp
 * reference — vendor tunnels are never stopped by either
 * path. */
const quitSettle = new QuitSettle({ proc: procManager, lantern: lanternManager, log: hostLog });
installUncaughtPolicy({ log: hostLog, settle: () => { try { quitSettle.syncSettle(); } catch {} } });

/* The transport edge (R-33, completed by WS-E): svc:call
 * routes proc.* to proc-manager and every other family to its
 * manager, in-process; shell.log (R-32) is a direct host-log
 * write with the service verb's sanitisation. There is no
 * pipe fallback: an unknown method rejects honestly. */
function mozillaStart(p) {
  /* WS-B §5 item 3 (R-30): the S-8 offset capture happens
   * BEFORE the spawn (the day file's size at the moment the
   * start is requested); the tailer attaches after the spawn
   * returns, primed at that offset, and its lines enter
   * through proc-manager's ONE handleLine path. A spawn
   * without -data-dir gets no tailer (logged, as Go does). */
  const dataDir = mozillaDataDirFromArgs(p.args);
  let logDir = null, off = 0;
  if (dataDir) { logDir = mozillaLogDir(dataDir); off = captureMozillaOffset(logDir, () => new Date()); }
  else hostLog.log('ember-host: mozilla spawn carries no -data-dir — no log tailer attached');
  return procManager.start(withExeKey(p, corePaths)).then((st) => {
    if (logDir) {
      const rec = procManager.procs.get(String(p.name));
      const tailer = attachMozillaTailer({ logDir, primeOffset: off, log: hostLog,
        emitLine: (stream, line) => { if (rec) procManager.handleLine(rec, stream, line); } });
      mozillaGate.attach(tailer);
    }
    return st;
  });
}
const procCall = hostBoundary.entry('proc-manager', 'svc:call', async (method, params) => {
  const p = params || {};
  switch (method) {
    case 'proc.start': try { aetherNet.reset(); } catch {} return p.name === 'mozilla' ? mozillaStart(p) : procManager.start(withExeKey(p, corePaths));
    case 'proc.stop': return procManager.stop(p.name);
    case 'proc.state': return procManager.state(p.name);
    case 'proc.states': return procManager.states();
    case 'proc.write': await procManager.write(p.name, p.line); return null;
    case 'proc.close-stdin': await procManager.closeStdin(p.name); return null;
    default: throw new Error('unknown proc method ' + String(method));
  }
});
const svcRouter = createSvcRouter({
  corePaths, boundary: hostBoundary,
  managers: { tun: tunManager, ovpn: openvpnManager, wg: wgManager, warp: warpManager, lantern: lanternManager, ur: urManager },
  killswitchRun: createKillswitchRun({ exePath: killswitchExePath(corePaths) }),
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
/* The Mozilla dashboard leg for the test control: the same
 * loopback base + local-api.token discipline as net:httpLocal
 * (the token is attached here, never returned). */
async function mozillaDashboardForTest(opts) {
  const method = String((opts && opts.method) || 'GET').toUpperCase();
  const p = String((opts && opts.path) || '');
  if (!p.startsWith('/api/') || p.includes('%') || p.includes('..')) {
    return { status: 0, error: 'mozilla.dashboard path must be a core /api/* path.' };
  }
  try {
    const headers = {};
    const token = mozillaLocalToken();
    if (token) headers['x-local-token'] = token;
    if (opts && opts.body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(mozillaApiBase() + p, { method, headers,
      body: opts && opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON — json stays null */ }
    return { status: res.status, json };
  } catch (e) { return { status: 0, error: String((e && e.message) || e) }; }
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
  call: hostCall, mozillaCall: mozillaDashboardForTest,
  mozillaTokenPresent: () => mozillaLocalToken() != null,
  /* FIX ROUND 2 (W-e): the observable state read behind
   * test.stateValue — the host's own loadState() (the same
   * store the store:get IPC serves), so a harness leg can
   * prove a launch READ its persisted store. SCAN 2050 F-02:
   * test-control REQUIRES a key before dispatch reaches this
   * wiring — there is no whole-store return anymore. */
  stateValue: (key) => loadState()[key],
});

/* ---------- paths ----------
 * Packaged layout (Inno installer): the app exe ("Ralysnd Ember.exe") sits
 * in the install folder and the engine folders live BESIDE it, exactly as
 * the 2040 package: core\ xray\ psiphon\ aether\ usque\ openvpn\ wireguard\
 * lantern\ singbox\ sudokubox\ zapret\ mieru\ dnscrypt\ dnstt\ wstunnel\
 * (BUILD 2045, M-8: no olcrtc folder — the sidecar shipped with no
 * shell surface and was removed from the package.)
 * So appRoot = the folder containing the app exe.
 * Dev layout: appRoot = the win-work repo root (electron/'s parent), where
 * core\ is built by the Go toolchain. */
function appRoot() {
  return app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');
}
const ENGINE_FOLDERS = ['core', 'xray', 'psiphon', 'aether', 'usque', 'openvpn',
  'wireguard', 'lantern', 'singbox', 'sudokubox', 'zapret', 'mieru', 'dnscrypt',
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
    smartRouting: false, killSwitch: false, autoConnect: false,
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
    emberwarpEngine: 'aether',          // BUILD 2048: 'aether' (default — the Android contract core) | 'usque' (explicit alternate pick only)
    // Renderer-consumed keys (2042 settings data layer): sniffing follows
    // v2rayNG's default (on, http/tls), the rest are Ember features and
    // therefore DEFAULT OFF / neutral per the owner's law.
    sniffing: true, fakeDns: false,
    routingPreset: 'global', domainStrategy: 'IPIfNonMatch',
    // DNS defaults = v2rayNG's own, verbatim.
    remoteDns: 'https://dns.google/dns-query',
    localDns: '8.8.8.8',
    socksPort: 10808,
    mozillaBootstrap: 'off',    // BUILD 2049 (Item 1): the persisted Mozilla bootstrap donor choice — 'off'|'psiphon'|'v2ray'|'warp'|'relay' (mobile AppSettings.mozillaBootstrap, default 'off'); consumer: controllers.js MozillaController.bootstrapDonor
    // 2042 Phase 3 (UI-S-A foundations). Every key below names its
    // real consumer; a key with no consumer is not added (see the
    // phase report's remainder list). Ember-added features stay
    // DEFAULT OFF; DNS/LAN defaults stay v2rayNG's.
    dnsPreset: 'google',        // 'google' | 'cloudflare' | 'custom' — consumer: profiles.js resolveDnsServers (preset 'google' + transport 'doh' resolves to the remoteDns default above, so the default config is unchanged)
    dnsTransport: 'doh',        // 'doh' | 'udp' | 'tcp' — consumer: profiles.js resolveDnsServers
    listenAddress: '127.0.0.1', // consumer: profiles.js buildXrayConfig (SOCKS inbound listen when lanSharing is off)
    lanSharing: false,          // consumer: profiles.js buildXrayConfig (inbound listen 0.0.0.0 + optional auth)
    lanAuthUser: '',            // consumer: profiles.js buildXrayConfig (SOCKS accounts when lanSharing). The LAN PASSWORD is a credential: it lives ONLY in the safeStorage vault under the secret key 'lanAuthPass' (secret:set/get bridge) and is deliberately NOT a settings key.
    regionHopEnabled: false,    // consumer: controllers.js RegionHopController (gates profile creation)
    dpiLabEnabled: false,       // consumer: controllers.js ByeDpiController (gates ciadpi start)
    // 2042 Phase 3 UI-S-B2 keys. Ember-added features stay DEFAULT
    // OFF; the one exception is trafficAccounting, which defaults
    // TRUE because it matches v2rayNG/Android behaviour (the
    // Android builder always emits stats + policy) — ruling
    // documented again at its consumer in profiles.js.
    trafficAccounting: true,    // consumer: profiles.js buildXrayConfig (stats/policy/metrics inbound)
    sessionBudgetMb: 0,         // consumer: app.js traffic loop (0 = no budget; >0 disconnects past the budget)
    sweepAutoCut: false,        // consumer: app.js pingAllProfiles (quarantine after failStreak >= sweepThreshold)
    sweepThreshold: 3,          // consumer: app.js pingAllProfiles
    subscriptionAutoUpdate: false, // consumer: app.js boot (refetch stale subscriptions on launch)
    subRefreshHours: 24,        // consumer: app.js boot subscription refresh interval
    hwid: '',                   // consumer: app.js importSubscription (default x-hwid for new subscriptions; per-subscription hwid wins)
    globalShortcut: false,      // consumer: main applyShortcut (Ctrl+Alt+E toggles connect) + app.js onShortcutToggle
  },
  engineSettings: {},      // per-engine bags, all feature flags default OFF
  urnetworkAccounts: [],   // {id,label} — API keys live ONLY in the secret vault
  lantern: { privateServers: [], selectedServer: null },
  warpProfile: null,       // filled by warp.register via the service
  lastDailyReportDate: '', // UI-S-B2 task 6: date (YYYY-MM-DD) of the last daily problem report written by main (ember:saveDailyReport); renderer-owned bookkeeping, no secret content
};
let stateCache = null;
function stateFile() { return path.join(app.getPath('userData'), 'ember-state.json'); }
function loadState() {
  if (stateCache) return stateCache;
  try { stateCache = Object.assign({}, DEFAULT_STATE, JSON.parse(fs.readFileSync(stateFile(), 'utf8'))); }
  catch { stateCache = JSON.parse(JSON.stringify(DEFAULT_STATE)); }
  stateCache.settings = Object.assign({}, DEFAULT_STATE.settings, stateCache.settings || {});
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
function readSecrets() {
  const f = secretsFile();
  try {
    const st = fs.statSync(f);
    if (secretsCache && secretsCache.mtimeMs === st.mtimeMs && secretsCache.size === st.size) return secretsCache.all;
    const all = JSON.parse(fs.readFileSync(f, 'utf8'));
    secretsCache = { mtimeMs: st.mtimeMs, size: st.size, all };
    return all;
  } catch { secretsCache = null; return {}; }
}
function secretGet(key) {
  const all = readSecrets(); if (!all[key]) return null;
  try { return safeStorage.decryptString(Buffer.from(all[key], 'base64')); } catch { return null; }
}
function secretSet(key, value) {
  const all = readSecrets();
  if (value == null || value === '') delete all[key];
  else all[key] = safeStorage.encryptString(String(value)).toString('base64');
  const f = secretsFile(), tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all)); fs.renameSync(tmp, f);
}
/* BUILD 2048K: outright vault deletion (secret:delete). Same
 * tmp+rename discipline as secretSet; deleting an absent key is
 * a clean no-op (no write, no throw) — callers removing an
 * account must be able to prove its key is GONE, not merely
 * overwritten with an empty value. */
function secretDelete(key) {
  const all = readSecrets();
  if (!(key in all)) return;
  delete all[key];
  const f = secretsFile(), tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(all)); fs.renameSync(tmp, f);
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

/* ---------- window / tray ---------- */
let win = null, tray = null, protectionWord = 'Not protected', quitting = false;
function trayIcon() {
  const candidates = [
    path.join(__dirname, '..', 'app', 'assets', 'logo.png'),   // dev tree
    path.join(appRoot(), 'app', 'assets', 'logo.png'),          // beside the app, if shipped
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
    // win:* IPC handlers below.
    frame: false,
    backgroundColor: '#050607', title: 'Ralysnd Ember', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.center();
  /* Maximized-state changes for the renderer's maximize/restore
   * glyph swap: 'win:maximized' carries the new boolean state. */
  const sendMaximized = () => {
    if (win && !win.isDestroyed()) win.webContents.send('win:maximized', win.isMaximized());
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
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'),
    { hash: SHOOT ? '/home' : '' });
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

/* ---------- IPC ---------- */
ipcMain.handle('svc:call', (_e, method, params) => {
  if (typeof method === 'string' && method.startsWith('proc.')) return procCall(method, params);
  if (method === 'shell.log') { hostLog.shell(params && params.line); return { logged: true }; }
  /* BUILD 2056 (WS-C, C2): same shell.logTail routing as hostCall. */
  if (method === 'shell.logTail') return readServiceLogTail(hostLog.filePath);
  return svcRouter(method, params);
});
/* TCP reachability probe for the renderer's Servers test buttons and
 * SOCKS readiness checks: {host, port, timeoutMs} →
 * {ok:true, ms} | {ok:false, error}. */
ipcMain.handle('net:tcpPing', (_e, opts) => new Promise((resolve) => {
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
}));
/* Subscription fetch for the renderer (2042): renderer fetch() is bound
 * by CORS, which subscription hosts do not grant; the main process is
 * not. GET only, bounded size and time. {url} → {ok:true, text} |
 * {ok:false, error}. */
ipcMain.handle('net:fetchText', async (_e, opts) => {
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
    const headers = { 'user-agent': 'RalysndEmber/2.2' };
    if (opts && opts.headers && typeof opts.headers === 'object') {
      for (const [k, v] of Object.entries(opts.headers)) {
        if (String(k).toLowerCase() !== 'x-hwid') continue;
        if (v != null && String(v) !== '') headers['x-hwid'] = String(v);
      }
    }
    const res = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    const text = await res.text();
    if (text.length > 8 * 1024 * 1024) return { ok: false, error: 'Subscription body too large.' };
    return { ok: true, text };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});
/* ---------- UI-S-B2 loopback + diagnostics IPC ---------- */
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
ipcMain.handle('net:httpLocal', async (_e, opts) => {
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
});
/* BUILD 2055 (WS1): the STREAMING sibling of net:httpLocal —
 * the Mozilla ping's NDJSON answer (one line per location as
 * it completes) cannot ride httpLocal, which buffers the
 * whole body before the renderer sees a byte. Same
 * confinement/token discipline (httpLocalValidate above).
 * Non-200 resolves whole ({status, json, text}, exactly the
 * httpLocal shape) with NO lines emitted — the ping's 409
 * pass-state refusal is a whole answer, not a stream. On 200
 * the body is read incrementally and each complete line is
 * pushed to the requesting renderer on
 * 'net:httpLocalStream:line' as {id, line}; the invoke
 * resolves {status:200, streamed:true} when the body ends.
 * On fetch/abort error it resolves {status:0, error}; lines
 * already sent stay sent. */
ipcMain.handle('net:httpLocalStream', async (event, opts) => {
  const v = httpLocalValidate(opts, 'net:httpLocalStream', false);
  if (v.refusal) return v.refusal;
  const id = String((opts && opts.id) || '');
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
      try { event.sender.send('net:httpLocalStream:line', { id, line }); } catch { /* renderer gone — the read continues to its end */ }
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
});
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
ipcMain.handle('net:speedTest', async (_e, opts) => {
  const port = Number(opts && opts.socksPort);
  const url = String((opts && opts.url) || '');
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'net:speedTest needs a valid socksPort.' };
  if (!/^https:\/\//i.test(url)) return { ok: false, error: 'net:speedTest needs an https URL.' };
  const ses = session.fromPartition('ember-speedtest', { cache: false });
  const started = Date.now();
  try {
    await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:' + port });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 60000);
    const res = await ses.fetch(url, { signal: ctl.signal });
    if (!res.ok) { clearTimeout(timer); return { ok: false, error: 'Speed test HTTP ' + res.status }; }
    let bytes = 0;
    const reader = res.body.getReader();
    for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; }
    clearTimeout(timer);
    const ms = Date.now() - started;
    return { ok: true, bytes, ms, mbps: ms > 0 ? (bytes * 8 / (ms / 1000) / 1e6) : 0 };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});
/* BUILD 2049 (Item 3, D6): the Aether data probe's transfer
 * bridge — a SEPARATE handler from net:speedTest, whose
 * contract ({ok} only for 2xx, https-only, byte counting) the
 * existing callers rely on. The probe needs what speedTest
 * cannot say: plain-HTTP endpoints, the exact status (204 vs
 * 200), a POST body, and the response text (the echo check and
 * the Cloudflare trace). Same throwaway-session discipline
 * (FIX-ADV H1): a dedicated partition pinned to the test SOCKS,
 * the app's own session never mutated. The URL is confined to
 * the probe's own endpoint families (generate_204 hosts,
 * httpbin / nghttp2 mirrors, speed.cloudflare.com,
 * postman-echo, the Cloudflare trace) — this is not a general
 * fetch proxy. Returns {ok, status, bytes, text?, ms} where ok
 * means the transfer COMPLETED (any status); the probe judges
 * the status itself. */
const AETHER_PROBE_URL_RE = /^https?:\/\/(www\.gstatic\.com|connectivitycheck\.gstatic\.com|www\.google\.com|httpbin\.org|nghttp2\.org|speed\.cloudflare\.com|postman-echo\.com|www\.cloudflare\.com)\//i;
ipcMain.handle('net:aetherProbe', async (_e, opts) => {
  const port = Number(opts && opts.socksPort);
  const url = String((opts && opts.url) || '');
  const method = String((opts && opts.method) || 'GET').toUpperCase();
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'net:aetherProbe needs a valid socksPort.' };
  if (!AETHER_PROBE_URL_RE.test(url)) return { ok: false, error: 'net:aetherProbe is confined to the Aether probe endpoint families.' };
  if (method !== 'GET' && method !== 'POST') return { ok: false, error: 'net:aetherProbe allows GET/POST only.' };
  const body = (opts && typeof opts.body === 'string') ? opts.body : undefined;
  if (body !== undefined && body.length > 1024 * 1024) return { ok: false, error: 'net:aetherProbe body too large.' };
  const ses = session.fromPartition('ember-speedtest', { cache: false });
  const started = Date.now();
  try {
    await ses.setProxy({ proxyRules: 'socks5://127.0.0.1:' + port });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 60000);
    const res = await ses.fetch(url, { signal: ctl.signal, method,
      body, headers: body !== undefined ? { 'content-type': 'text/plain' } : undefined });
    let bytes = 0;
    let text = '';
    const wantBody = !!(opts && opts.wantBody);
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (wantBody && text.length < 1024 * 1024) text += Buffer.from(value).toString('utf8');
    }
    clearTimeout(timer);
    const out = { ok: true, status: res.status, bytes, ms: Date.now() - started };
    if (wantBody) out.text = text.slice(0, 1024 * 1024);
    return out;
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});
/* Through-proxy DNS probe (UI-S-B2 task 3c): manual SOCKS5 TCP
 * connect through the live proxy to <dnsServer>:53, then a minimal
 * DNS-over-TCP A query for example.com. Resolves {ok:true, ms}
 * with ms = time to the first response byte, after validating the
 * response transaction id; anything else is an honest error. */
ipcMain.handle('net:dnsProbe', (_e, opts) => new Promise((resolve) => {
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
}));
/* Problem-report files (UI-S-B2 task 6): saveTextFile asks where;
 * saveDailyReport writes userData/reports/<date>.txt silently and
 * returns the path. Content is renderer-built and secret-free by
 * construction (see app.js buildProblemReport). */
ipcMain.handle('ember:saveTextFile', async (_e, opts) => {
  const name = String((opts && opts.suggestedName) || 'ember-report.txt').replace(/[\\/:*?"<>|]/g, '_');
  const r = await dialog.showSaveDialog(win, { title: 'Save problem report', defaultPath: name,
    filters: [{ name: 'Text', extensions: ['txt'] }] });
  if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
  try { fs.writeFileSync(r.filePath, String((opts && opts.text) || '')); return { ok: true, path: r.filePath }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; }
});
ipcMain.handle('ember:saveDailyReport', (_e, opts) => {
  const date = String((opts && opts.date) || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'ember:saveDailyReport needs a YYYY-MM-DD date.' };
  try {
    const dir = path.join(app.getPath('userData'), 'reports');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, date + '.txt');
    fs.writeFileSync(f, String((opts && opts.text) || ''));
    return { ok: true, path: f };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});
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
          win.webContents.send('app:shortcutToggle');
        }
      });
    } else if (!on && shortcutRegistered) {
      globalShortcut.unregister('CommandOrControl+Alt+E');
      shortcutRegistered = false;
    }
  } catch { /* headless CI — the shortcut is optional */ }
}
ipcMain.handle('ember:applyShortcut', (_e, opts) => {
  const s = loadState();
  s.settings = Object.assign({}, s.settings, { globalShortcut: !!(opts && opts.on) });
  saveState(); applyShortcut();
  return shortcutRegistered;
});
ipcMain.handle('store:get', (_e, key) => { const s = loadState(); return key ? s[key] : s; });
ipcMain.handle('store:set', (_e, key, value) => {
  // BUILD 2045 (scan F-5): shoot mode's demo seeding is
  // in-memory only in the renderer; this is the hard backstop —
  // in shoot mode the profile list and the selected profile
  // are NEVER persisted, so a diagnostic launch cannot write
  // demo profiles into a real store through any code path.
  if (SHOOT && (key === 'profiles' || key === 'selectedProfileId' || key === 'selectedEngine')) return true;
  const s = loadState(); s[key] = value; saveState();
  applySettingsSideEffects();   // startOnBoot / closeToTray take effect on save
  return true;
});
ipcMain.handle('secret:get', (_e, key) => secretGet(key));
ipcMain.handle('secret:set', (_e, key, value) => { secretSet(key, value); return true; });
ipcMain.handle('secret:has', (_e, key) => secretGet(key) != null);
ipcMain.handle('secret:delete', (_e, key) => { secretDelete(key); return true; });
ipcMain.handle('updater:check', () => checkUpdates());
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
ipcMain.handle('win:minimize', () => { if (win && !win.isDestroyed()) win.minimize(); return true; });
ipcMain.handle('win:maximizeToggle', () => {
  if (!win || win.isDestroyed()) return false;
  if (win.isMaximized()) win.unmaximize(); else win.maximize();
  return win.isMaximized();
});
ipcMain.handle('win:close', () => { if (win && !win.isDestroyed()) win.close(); return true; });
ipcMain.handle('win:isMaximized', () => !!(win && !win.isDestroyed() && win.isMaximized()));
/* ---------- backup / restore (2042 Phase 3) ----------
 * Export writes the FULL store JSON (the same document the store
 * persists) to a user-chosen file. Import reads + parses a chosen
 * file and returns the parsed object — validation and application
 * are the renderer's job (it owns the store shape). App lock needs
 * NO main-process support: the PIN hash is renderer data, storable
 * through the existing store:set / secret:set bridges. */
ipcMain.handle('ember:backupExport', async () => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Export Ember backup', defaultPath: 'ember-backup.json',
    filters: [{ name: 'Ember backup', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
  try {
    fs.writeFileSync(r.filePath, JSON.stringify(loadState(), null, 1));
    return { ok: true, path: r.filePath };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});
ipcMain.handle('ember:backupImport', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Import Ember backup', properties: ['openFile'],
    filters: [{ name: 'Ember backup', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, cancelled: true };
  try {
    const data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    return { ok: true, data };
  } catch (e) { return { ok: false, error: 'Backup file is not valid JSON: ' + String(e.message || e) }; }
});
/* ---------- RegionHop defaults (2042 Phase 3) ----------
 * The real panel defaults reach a packaged build ONLY as
 * resources/regionhop-defaults.json, converted from the CI secret by
 * scripts/build-windows.ps1 (see electron/tools/
 * extract-regionhop-defaults.mjs). Returns the parsed object, or
 * null when no defaults file exists in this build — the renderer
 * (RegionHopController) reports that honestly. Values are never
 * logged here. */
ipcMain.handle('ember:regionhopDefaults', () => {
  const candidates = [
    path.join(appRoot(), 'resources', 'regionhop-defaults.json'),
    process.resourcesPath ? path.join(process.resourcesPath, 'regionhop-defaults.json') : null,
    path.join(appRoot(), 'regionhop-defaults.json'),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      const d = JSON.parse(fs.readFileSync(c, 'utf8'));
      if (d && typeof d.panelUrl === 'string') return d;
    } catch { /* try the next candidate */ }
  }
  return null;
});
/* Engine config delivery (repair 2042, SINGBOX): sing-box reads its
 * config from a file (no stdin mode), so the renderer hands the
 * generated JSON here; it is written under
 * userData/engine-configs/<name> and the ABSOLUTE PATH is returned
 * for the proc's args. Validation is strict: `name` must be a bare
 * filename (no separators, no traversal), `text` a string under a
 * 1 MiB cap. Invalid input throws — the renderer's invoke rejects
 * with the reason, never a silent partial write. */
ipcMain.handle('ember:writeEngineConfig', (_e, opts) => {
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
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return file;
});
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
ipcMain.handle('ember:prepareMozillaData', async () => {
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
});
/* Read-only recorded-listen bridge (S-2 residual, above):
 * returns config.json's dashboard.listen or null. PURE since
 * G5 (N2) — reading it changes nothing in this process. */
ipcMain.handle('ember:mozillaRecordedListen', () => mozillaRecordedListen());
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
ipcMain.handle('ember:mozillaAdoptRecordedListen', async () => {
  const recorded = mozillaRecordedListen();
  if (!recorded) return { ok: false, base: mozillaApiBase() };
  if (!await mozillaProbeListen(recorded)) return { ok: false, base: mozillaApiBase() };
  currentMozillaListen = recorded;
  return { ok: true, listen: recorded, base: mozillaApiBase() };
});
/* BUILD 2048 G5 (M3): main's ACTUAL current dashboard base —
 * the base net:httpLocal will use for the next call. The
 * sign-in flow pins against this at pin-check time, not
 * against a renderer-side variable that routes nothing. */
ipcMain.handle('ember:mozillaCurrentBase', () => mozillaApiBase());
/* BUILD 2048 G5 (L5): Mozilla sign-out clears the sign-in
 * view's dedicated session partition from main (FxA cookies
 * must not outlive the account they signed in). Fixed
 * partition name, no renderer input. */
ipcMain.handle('ember:mozillaClearSignInStorage', async () => {
  try {
    const ses = session.fromPartition('ember-mozilla-signin');
    if (!ses || typeof ses.clearStorageData !== 'function') return false;
    await ses.clearStorageData();
    return true;
  } catch { return false; }
});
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
ipcMain.handle('ember:prepareLanternData', () => {
  const base = process.env.ProgramData || 'C:\\ProgramData';
  const dir = path.join(base, 'Lantern');
  return { ok: true, dataDir: dir };
});
/* Psiphon staging (BUILD 2044): the ConsoleClient needs its
 * config and the embedded server list as FILES in its data dir
 * (userData/psiphon — the Dart host's shape). The renderer builds
 * the config JSON (controllers.js buildPsiphonConfig); main
 * writes it to psiphon.config, copies the bundled
 * server_entries.txt (electron/assets/psiphon-server-entries.txt,
 * shipped via package.json "assets/**") to server_entries.txt,
 * and creates the psiphon_osl download dir. A missing bundled
 * list is an honest error — the core is never spawned bare. */
ipcMain.handle('ember:stagePsiphon', (_e, opts) => {
  const text = opts && opts.configText;
  if (typeof text !== 'string' || !text) return { ok: false, error: 'ember:stagePsiphon needs the config text.' };
  if (text.length > 1024 * 1024) return { ok: false, error: 'ember:stagePsiphon config text exceeds the 1 MiB cap.' };
  try {
    const dir = path.join(app.getPath('userData'), 'psiphon');
    fs.mkdirSync(path.join(dir, 'psiphon_osl'), { recursive: true });
    const candidates = [
      path.join(__dirname, 'assets', 'psiphon-server-entries.txt'),
      process.resourcesPath ? path.join(process.resourcesPath, 'app', 'assets', 'psiphon-server-entries.txt') : null,
    ].filter(Boolean);
    let entries = null;
    for (const c of candidates) { try { entries = fs.readFileSync(c); break; } catch { /* next */ } }
    if (!entries || !entries.length) return { ok: false, error: 'The bundled Psiphon server list is missing from this build.' };
    const listPath = path.join(dir, 'server_entries.txt');
    // FIX ROUND 1 (L1): freshness is a sha256 comparison, not a
    // size comparison (a same-length but different/corrupt staged
    // list was never refreshed), and the staged copy lands via
    // tmp+rename like the config — never a torn direct write.
    const sha256 = b => require('crypto').createHash('sha256').update(b).digest('hex');
    let needCopy = true;
    try { needCopy = sha256(fs.readFileSync(listPath)) !== sha256(entries); } catch { /* absent */ }
    if (needCopy) {
      const listTmp = listPath + '.tmp';
      fs.writeFileSync(listTmp, entries); fs.renameSync(listTmp, listPath);
    }
    const configPath = path.join(dir, 'psiphon.config');
    const tmp = configPath + '.tmp';
    fs.writeFileSync(tmp, text); fs.renameSync(tmp, configPath);
    return { ok: true, dataDir: dir, configPath, serverListPath: listPath };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
});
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
ipcMain.handle('ember:mozillaSignInViewClose', (_e, viewId) => {
  if (typeof viewId === 'number' && mozillaSignInViewId !== null && viewId !== mozillaSignInViewId) return false;
  closeMozillaSignInView(null);
  return true;
});
/* BUILD 2048 (A-6): the current sign-in window's id (null when
 * no window is open) — the renderer reads it right after it
 * starts its view invoke and stores it as its flow identity. */
ipcMain.handle('ember:mozillaSignInViewId', () => mozillaSignInViewId);
ipcMain.handle('ember:mozillaSignInView', async (_e, url) => {
  /* BUILD 2053 (M1): the gate is the shared predicate —
   * https + accounts.firefox.com, no path condition (the core
   * issues /authorization?…; the pre-2053 /oauth/authorize
   * regex rejected it and no window ever opened). */
  if (!isMozillaSignInUrl(url)) {
    hostLog.log('ember-host: mozilla sign-in view refused a non-FxA URL: ' +
      String(url || '').slice(0, 120));
    return null;
  }
  /* G5 (N1): a second invoke while a window exists SUPERSEDES
   * it — the existing window is closed first (its pending
   * invoke resolves {superseded:true}, NEVER null-as-cancel:
   * the pre-G5 shape focused the old window and returned null,
   * which the new flow read as "user closed the view" and
   * cancelled a sign-in the user never touched) — and a FRESH
   * window opens for the new invoke below. */
  if (mozillaSignInWin) closeMozillaSignInView({ superseded: true });
  return await new Promise(resolve => {
    let settled = false;
    /* BUILD 2048 (A-6): this window's identity — object settle
     * results carry it back to the invoker ({...result, viewId})
     * so the flow can name its own window on close. */
    const viewId = ++mozillaSignInViewSeq;
    const done = v => {
      if (settled) return;
      settled = true;
      resolve(v && typeof v === 'object' ? { ...v, viewId } : v);
    };
    const w = new BrowserWindow({
      width: 520, height: 720, title: 'Sign in with Mozilla',
      autoHideMenuBar: true, parent: win || undefined, modal: false,
      /* L5: a dedicated session partition — FxA cookies never
       * mix with the app window's default session. The verified
       * properties are unchanged: sandboxed, isolated, no Node,
       * nothing injected. */
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition: 'ember-mozilla-signin' },
    });
    mozillaSignInWin = w;
    mozillaSignInSettle = done;
    mozillaSignInViewId = viewId;
    const settleWith = out => {
      if (mozillaSignInWin === w) mozillaSignInWin = null;
      if (mozillaSignInSettle === done) mozillaSignInSettle = null;
      if (mozillaSignInViewId === viewId) mozillaSignInViewId = null;
      done(out);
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
      if (mozillaSignInSettle === done) mozillaSignInSettle = null;
      if (mozillaSignInViewId === viewId) mozillaSignInViewId = null;
      done(null);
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
  });
});
/* FIX ROUND 1 (M3): resolves a BOOLEAN — true = the URL was
 * handed to the OS browser, false = refused/failed — so callers
 * (mozillaSignIn) can surface an honest error instead of
 * claiming success on a silent no-op. */
ipcMain.handle('shell:open', async (_e, url) => {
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
});
/* Aether identity existence — the renderer's aetherRegistered
 * store flag is trusted only when the identity file it stands
 * for actually exists; otherwise the renderer clears the flag
 * and re-registers. Fixed path, no renderer input. */
/* FIX ROUND 1 (B-3 wart resolution): the existence bridge is
 * re-pointed at tunnel-masque.toml — the contents bridge
 * (ember:aetherReadIdentity, 2049 D4) is authoritative, so
 * "the identity" names exactly ONE file in this host. The old
 * aether.toml meaning is deleted. Suite-pinned in fix2050. */
ipcMain.handle('ember:aetherIdentityExists', () => {
  try {
    return fs.existsSync(path.join(app.getPath('userData'), 'aether-ralysnd', 'tunnel-masque.toml'));
  } catch { return false; }
});
/* BUILD 2049 (Item 3, D4): the MASQUE identity file's CONTENTS
 * (userData/aether-ralysnd/tunnel-masque.toml — the register
 * ladder's --masque-config path) for the renderer's strict
 * contents validation. Fixed path, no renderer input; null
 * when the file does not exist. */
ipcMain.handle('ember:aetherReadIdentity', () => {
  try {
    return fs.readFileSync(path.join(app.getPath('userData'), 'aether-ralysnd', 'tunnel-masque.toml'), 'utf8');
  } catch { return null; }
});
/* BUILD 2049 (Item 3, D1/D3/D5): the per-network facts the
 * Aether ladders key on, computed in main (the renderer has no
 * os access): `key` is a SHA-256 HASH of the active network's
 * identity (default gateway + interface + SSID where Windows
 * reports one) — the raw value never leaves main, mirroring
 * AetherNetworkKey; `hasIpv6Route` is AetherFamily's route
 * check in its address form: a global (non-link-local,
 * non-unique-local) IPv6 address on an up, non-internal
 * interface. The reachability-socket half of Android's check
 * has no equivalent here — named in delta2049c's locks. */
/* BUILD 2049 WS-C (review M-7): the winner-memory key's
 * interface material EXCLUDES Ember's own tunnel adapters
 * (the Wintun/OpenVPN adapters the app itself creates —
 * "Ralysnd Ember…", "Ember TUN", any Wintun adapter): while a
 * session is up, Ember's own TUN adapter APPEARS in
 * os.networkInterfaces(), and keying the network on it made
 * the per-network winner memory change the moment Ember's
 * own tunnel rose — the app destabilised its own key. */
/* FIX ROUND 1 (DEV-11, B-3): the computation now lives in
 * host/aether-network.js and is ASYNC (execFile, never a sync
 * spawn on the main thread), cached once per connect
 * sequence — the cache resets when a new proc.start begins a
 * connect sequence (procCall below). */
const { createAetherNetworkInfo } = require('./host/aether-network');
const aetherNet = createAetherNetworkInfo({});
ipcMain.handle('ember:aetherNetworkInfo', async () => aetherNet.get());
ipcMain.handle('app:meta', () => ({ version: app.getVersion(), shoot: SHOOT, platform: process.platform,
  appRoot: appRoot(), userData: app.getPath('userData'),
  engineDirs: Object.fromEntries(ENGINE_FOLDERS.map(f => [f, engineDir(f)])) }));
ipcMain.on('app:protection', (_e, word) => { protectionWord = String(word || 'Not protected'); refreshTray(); });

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
    if (quitSettled) return;
    if (NO_SYSTEM) { logNoSystem('the quit settle (before-quit held settle)'); return; }
    e.preventDefault();
    await quitSettle.settleForQuit();
    quitSettled = true;
    app.quit();
  });
  /* Session-end (Windows shutdown / logoff): before-quit
   * never fires, so the synchronous settle runs here. */
  app.on('session-end', () => {
    if (NO_SYSTEM) { logNoSystem('the quit settle (session-end sync settle)'); return; }
    quitSettle.syncSettle();
  });
  app.whenReady().then(() => {
    loadState(); applySettingsSideEffects();
    try { screen.on('display-metrics-changed', clampWindowToItsDisplay); } catch {}
    createWindow();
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
        log: hostLog, sweepOvpnResidue, openvpnManager, warpManager, wgManager, lanternManager,
        processSeam, corePaths, procManager, proxySeam: wininetProxySeam,
      })).runConverge();
    }
    if (win) {
      /* Logging-only handler: registration is defensive (a
       * failure here must never take the launch down with it)
       * but never silent — a failed registration is itself
       * host-logged. */
      try {
        win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
          if (isMainFrame === false) return;
          hostLog.log('ember-host: renderer main-frame load FAILED (' + code + ' ' + desc + ') — converge-on-start is not gated on the renderer and runs on the app-ready trigger regardless');
        });
      } catch (e) {
        hostLog.log('ember-host: did-fail-load handler registration FAILED: ' + String((e && e.message) || e));
      }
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

