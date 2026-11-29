(function(){
'use strict';
/* Engine controllers — renderer side. Engine semantics mirror the Dart
 * backends in win-work/app/lib (xray/psiphon/openvpn/warp/lantern platform
 * _windows.dart); process + TUN ownership belongs to the Go service, reached
 * only through window.ember.call (named-pipe IPC, protocol v=1).
 * The service is the single source of truth: no fake connected states.
 *
 * Repair 2042 changes:
 *  - B-1: config-fed processes use the service's real flow —
 *    proc.start{stdin:true} → proc.write{name,line} per line →
 *    proc.close-stdin{name}. Config text is never sent as `stdin`.
 *  - H-6: 'Connected' is earned, never assumed from a spawn. After the
 *    stdin close, proc.state must show the child running AND, for
 *    SOCKS-serving engines, window.ember.tcpPing(127.0.0.1, socksPort)
 *    must answer within ~15 s. Mozilla is verified by proc.state only.
 *  - WireGuard + WARP run on the service's wg.* driver
 *    (wg.start{name, confText} / wg.stop{name} / wg.state{name}); a
 *    wg.state error (e.g. unknown method) is surfaced, never faked.
 *  - EmberWarp's core pick is read at CONNECT time from
 *    window.__emberSettings, not at construction.
 * Adversarial fix round (2042 review):
 *  - C4: 'Disconnected' never reads as connected — parseStage checks
 *    it first, and liveness is exact-word equality (isConnectedWord)
 *    everywhere; Lantern connect has no Connected-on-error fallback.
 *  - W2: a tun.start must be followed by tun.state reporting 'up'
 *    (waitTunUp) before 'Connected' is earned.
 *  - W3: reconcile() adopts service-held engines at boot, with the
 *    same proofs as a fresh connect.
 *  - W5: WireGuard tunnels carry the selected profile's sanitised
 *    name; wg.stop errors surface instead of being swallowed. */

// Engine folder layout (packaging contract): in the packaged build the
// engine folders sit BESIDE the app exe under appRoot (core\, xray\, …);
// in dev appRoot is the win-work repo root. window.__appRoot is set from
// app:meta at boot; exe paths are resolved lazily at call time. Before
// boot completes, fall back to the appRoot-relative folder path.
function exePath(folder, exe) {
  const root = window.__appRoot;
  if (!root) return folder + '\\' + exe;
  const sep = root.includes('\\') ? '\\' : '/';
  return root.replace(/[\\/]+$/, '') + sep + folder + sep + exe;
}
function dirPath(folder) {
  const root = window.__appRoot;
  if (!root) return folder;
  const sep = root.includes('\\') ? '\\' : '/';
  return root.replace(/[\\/]+$/, '') + sep + folder;
}
let __metaCache = null;
async function appMeta() { if (!__metaCache) __metaCache = await window.ember.meta(); return __metaCache; }
// Engine-private data (daemon state, usque's config.json with
// its device key) lives under the app's userData, never beside
// the binaries.
async function userDataJoin() {
  const m = await appMeta();
  const base = String(m.userData || '').replace(/[\\/]+$/, '');
  const sep = base.includes('\\') ? '\\' : '/';
  return [base, ...Array.from(arguments)].join(sep);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Exact flags live in this one config object (engine-build doc contract).
// folder = the engine folder beside the app exe; exe = the binary inside it.
// verifySocks: the engine serves SOCKS on socksPort, so 'Connected'
// requires a real TCP answer there. Mozilla serves no SOCKS we may
// claim — it is verified by proc.state only.
const ENGINE_CFG = {
  v2ray:    { proc: 'xray',       folder: 'xray',      exe: 'xray.exe',             args: ['run', '-config', 'stdin:'], socksPort: 10808, verifySocks: true },
  mozilla:  { proc: 'mozilla',    folder: 'core',      exe: 'firefox-vpn-core.exe', args: [],                          socksPort: 10810, verifySocks: false }, // args are built at start: ['-app','-data-dir',<mozillaDataDir>] (MozillaController.start)
  psiphon:  { proc: 'psiphon',    folder: 'psiphon',   exe: 'psiphon-core.exe',     args: [],                          socksPort: 10811, verifySocks: true },
  openvpn:  { proc: 'openvpn',    folder: 'openvpn',   exe: 'openvpn.exe',          args: [],                          socksPort: 0, verifySocks: false },
  singbox:  { proc: 'singbox',    folder: 'singbox',   exe: 'sing-box.exe',         argsFn: SingboxArgs,              socksPort: 20862, verifySocks: true },
  usque:    { proc: 'usque',      folder: 'usque',     exe: 'usque.exe',            args: [],                          socksPort: 10812, verifySocks: true }, // args built in WarpEngine.start (register + -c + socks)
  aether:   { proc: 'aether',     folder: 'aether',    exe: 'aether.exe',           args: [],                          socksPort: 20810, verifySocks: true }, // masque slot: the binary listens where AETHER_SOCKS says (aether_platform.dart masqueSocksPort) — WarpEngine.startAether passes the full env
  lantern:  { proc: 'lanternd',   folder: 'lantern',   exe: 'lanternd.exe',         args: [],                          socksPort: 0, verifySocks: false },
};
/* sing-box takes its config from a FILE (no stdin mode): the args
 * are built at start time from the absolute path main.js wrote the
 * generated config to (ember:writeEngineConfig — see SingboxEngine). */
function SingboxArgs(opts) {
  const p = opts && opts.configPath;
  if (!p) throw new Error('sing-box start needs a config file path (SingboxEngine writes the config first).');
  return ['run', '-c', String(p)];
}
const TUN_EXE = 'ember-tun-bridge.exe'; // lives in core\ beside firefox-vpn-core.exe
const STAGES = ['starting', 'registering', 'connecting', 'connected', 'reconnecting', 'disconnected', 'failed'];
const VERIFY_TIMEOUT_MS = 15000;
const TUN_VERIFY_TIMEOUT_MS = 10000;

/* The ONLY test for "this engine is live": the state word must be
 * exactly 'Connected' (case-insensitive equality). A substring or
 * regex test is forbidden here — 'Disconnected' contains
 * 'connected' and must never read as live (audit C4). */
function isConnectedWord(word) {
  return String(word || '').trim().toLowerCase() === 'connected';
}

// Stage vocabulary parser for usque/aether stdout (our own parser).
function parseStage(line) {
  const l = String(line || '').toLowerCase();
  // 'disconnected' is checked BEFORE 'connected': it contains the
  // substring, and a down line must map to a DOWN stage (audit C4).
  if (/disconnect|tunnel down|session (ended|closed|terminated)/.test(l)) return 'disconnected';
  if (/regist|identity|account/.test(l)) return 'registering';
  if (/connected|tunnel up|session established/.test(l)) return 'connected';
  if (/reconnect|retry|restarting/.test(l)) return 'reconnecting';
  if (/error|fail|fatal|panic/.test(l)) return 'failed';
  if (/connect|handshake|dial/.test(l)) return 'connecting';
  return null;
}

class EngineState {
  constructor() { this.map = {}; this.listeners = []; }
  set(engine, word) {
    const w = String(word || 'Idle');
    if (this.map[engine] === w) return;
    this.map[engine] = w; this.listeners.forEach(f => f(engine, w));
  }
  get(engine) { return this.map[engine] || 'Idle'; }
  on(fn) { this.listeners.push(fn); }
  anyLive() { return Object.values(this.map).some(isConnectedWord); }
}
const engineState = new EngineState();

async function svc(method, params) { return window.ember.call(method, params); }

/* Capture mode (FIX-ROUND4): the single source is the canonical
 * settings object app.js publishes as window.__emberSettings —
 * the same accessor WarpEngine.pickCfg, ByeDpiController and
 * RegionHopController already read. settings.tunMode defaults
 * TRUE (app.js SETTING_DEFAULTS), so Proxy mode is exactly
 * tunMode === false. An explicit opts.proxyMode (a boolean)
 * overrides the setting for that one call — app.js's
 * toggleConnect passes it from settingGet('tunMode'), and the
 * stub test drives it directly; when it is absent every path
 * (fresh connect, WarpEngine's internal start, boot adoption)
 * resolves the mode from the setting, so no call site can drift
 * from the setting the user picked. */
function captureProxyMode(opts) {
  if (opts && opts.proxyMode !== undefined) return !!opts.proxyMode;
  const s = window.__emberSettings || {};
  return s.tunMode === false;
}

/* Feed a config text to a just-started proc, line by line, then close
 * its stdin — the service's config-fed flow (B-1). */
async function feedConfig(name, configText) {
  const lines = String(configText).replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) await svc('proc.write', { name, line });
  await svc('proc.close-stdin', { name });
}

/* Poll proc.state until the child reports running — AND STAYS
 * running across a dwell (BUILD 2044, coordinator finding): the
 * service creates the record Running:true at spawn, so the first
 * running poll proves nothing about a child that dies within
 * milliseconds (the bare-spawned Psiphon ConsoleClient did exactly
 * that, and the connect then died later at waitTunUp with a
 * misleading TUN error). 'Running' is earned only when two polls
 * spanning >= PROC_RUNNING_DWELL_MS both report running; a child
 * that exits inside the dwell fails HERE, with its exit code. */
const PROC_RUNNING_DWELL_MS = 1500;
async function waitProcRunning(name, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  let firstRunningAt = 0;
  while (Date.now() < deadline) {
    last = await svc('proc.state', { name });
    if (last && last.running) {
      if (!firstRunningAt) firstRunningAt = Date.now();
      else if (Date.now() - firstRunningAt >= PROC_RUNNING_DWELL_MS) return last;
    } else {
      firstRunningAt = 0;
      if (last && last.running === false && (last.exitCode !== undefined && last.exitCode !== null)) {
        throw new Error('process exited during start (code ' + last.exitCode + ')');
      }
    }
    await sleep(400);
  }
  throw new Error('process did not report running within ' + Math.round(timeoutMs / 1000) + ' s');
}

/* Poll the loopback SOCKS port until something accepts a TCP
 * connection there. Uses the main-process bridge
 * window.ember.tcpPing(host, port, timeoutMs) → {ok, ms|error}. */
async function waitSocksAnswer(port, timeoutMs) {
  if (!window.ember || typeof window.ember.tcpPing !== 'function') {
    throw new Error('tcpPing bridge unavailable — cannot verify the SOCKS port');
  }
  const deadline = Date.now() + timeoutMs;
  let lastErr = 'no answer';
  let firstOkAt = 0;
  while (Date.now() < deadline) {
    const r = await window.ember.tcpPing('127.0.0.1', port, 1500).catch(e => ({ ok: false, error: String(e.message || e) }));
    if (r && r.ok) {
      // BUILD 2044 dwell (same shape as waitProcRunning): one
      // answered ping can come from a child that is already dying;
      // the port must still answer ~750 ms later.
      if (!firstOkAt) firstOkAt = Date.now();
      else if (Date.now() - firstOkAt >= 750) return r;
    } else {
      firstOkAt = 0;
      if (r && r.error) lastErr = r.error;
    }
    await sleep(400);
  }
  throw new Error('SOCKS port ' + port + ' did not answer within ' + Math.round(timeoutMs / 1000) + ' s (' + lastErr + ')');
}

/* Poll tun.state until the bridge session reports 'up' (audit W2):
 * tun.start returning is not proof — the service reports the session
 * 'starting' first, and a bridge that fails to raise the adapter
 * never reaches 'up'. A 'down'/'failed' reading fails fast. */
async function waitTunUp(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await svc('tun.state', {});
    const st = String((last && last.state) || '').toLowerCase();
    if (st === 'up') return last;
    if (st === 'down' || st === 'failed') {
      throw new Error('TUN bridge failed to come up: ' + ((last && last.message) || st));
    }
    await sleep(400);
  }
  throw new Error('TUN bridge did not report up within ' + Math.round(timeoutMs / 1000) +
    ' s (last state: ' + (last ? String(last.state || 'unknown') : 'no answer') + ')');
}

/* Poll wg.state until the tunnel service reports running. Any error
 * from wg.state itself (unknown method included) propagates — the
 * WireGuard state is never invented here. */
async function waitWgRunning(name, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  let firstRunningAt = 0;
  while (Date.now() < deadline) {
    last = await svc('wg.state', { name });
    if (last && (last.running === true || /^running$/i.test(String(last.state || '')))) {
      // BUILD 2044 dwell: 'running' must persist across two polls
      // spanning >= 1 s, like waitProcRunning — a tunnel service
      // that flaps up and dies inside the first second has not
      // earned the word.
      if (!firstRunningAt) firstRunningAt = Date.now();
      else if (Date.now() - firstRunningAt >= 1000) return last;
    } else {
      firstRunningAt = 0;
      if (last && /^(stopped|absent|failed|error)$/i.test(String(last.state || '')) && Date.now() > deadline - timeoutMs + 3000) {
        // Give a fresh start a few seconds before treating a stopped
        // reading as final; start_pending etc. keep polling.
        throw new Error('WireGuard tunnel service state: ' + last.state);
      }
    }
    await sleep(500);
  }
  throw new Error('WireGuard tunnel did not reach running within ' + Math.round(timeoutMs / 1000) +
    ' s (last state: ' + (last ? String(last.state || 'unknown') : 'no answer') + ')');
}

class ProcEngine {
  constructor(engine, cfg) { this.engine = engine; this.cfg = cfg; this.running = false; this.tunRaised = false; }
  /* start(extraArgs, configText, opts): when configText is given the proc is
   * started with stdin:true and the text is fed via proc.write +
   * proc.close-stdin; without it, no stdin key is sent at all.
   * Capture mode (FIX-ROUND4): in Proxy mode (captureProxyMode —
   * opts.proxyMode, else settings.tunMode === false) the TUN
   * bridge is NOT raised: no tun.start, no waitTunUp; 'Connected'
   * is earned by proc.state running plus, when verifySocks, the
   * SOCKS proof alone. The TUN path below is otherwise unchanged. */
  async start(extraArgs, configText, opts) {
    engineState.set(this.engine, 'Starting');
    const proxyMode = captureProxyMode(opts);
    this.tunRaised = false;
    const baseArgs = typeof this.cfg.argsFn === 'function' ? this.cfg.argsFn(opts || {}) : (this.cfg.args || []);
    const params = { name: this.cfg.proc, exe: exePath(this.cfg.folder, this.cfg.exe),
      args: [...baseArgs, ...(extraArgs || [])] };
    // BUILD 2044: opts.env / opts.workDir pass through to the
    // service's procSpec (manager.go Env, merged over the service
    // environment by exec_launcher.go) — Aether's whole contract
    // is env-carried; no other engine sets them.
    if (opts && opts.env) params.env = opts.env;
    if (opts && opts.workDir) params.workDir = opts.workDir;
    if (configText !== undefined && configText !== null) params.stdin = true;
    await svc('proc.start', params);
    if (params.stdin) await feedConfig(this.cfg.proc, configText);
    try {
      await waitProcRunning(this.cfg.proc, 8000);
      if (this.cfg.socksPort) {
        if (!proxyMode) {
          this.tunRaised = true;
          await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
            socksPort: this.cfg.socksPort, skip: [this.cfg.exe] });
          // The TUN session must prove itself up before 'Connected'
          // is earned (audit W2) — for every TUN user, Mozilla
          // included (its only other proof is proc.state).
          await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
        }
        if (this.cfg.verifySocks) await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
        // BUILD 2047 (item 8): an engine-specific extra proof,
        // run INSIDE the same try (its failure tears down exactly
        // like any other proof failure). Psiphon uses it for its
        // tunnel-count + real-fetch honesty gate: TUN-up + SOCKS
        // answers were never sufficient proof for Psiphon.
        if (opts && typeof opts.extraProof === 'function') await opts.extraProof();
      }
    } catch (e) {
      // Verification failed: tear down what we started so a failed
      // connect never leaves a half-up engine behind, then report.
      // tun.stop only when this start actually raised (or tried to
      // raise) the bridge — stop mirrors start exactly.
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false; engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.running = true; engineState.set(this.engine, 'Connected');
  }
  async stop() {
    engineState.set(this.engine, 'Stopping');
    // tun.stop only for a session this engine actually raised
    // (this.tunRaised, set by start): in Proxy mode there is no
    // TUN session to stop.
    if (this.tunRaised) { try { await svc('tun.stop', { name: this.cfg.proc }); } catch {} this.tunRaised = false; }
    try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
    this.running = false; engineState.set(this.engine, 'Idle');
  }
  async toggle(extraArgs, configText, opts) { return this.running ? this.stop() : this.start(extraArgs, configText, opts); }
}

/* ---------- Psiphon (BUILD 2044): the config the core requires ----------
 * psiphon-core.exe is the official Psiphon ConsoleClient
 * (psiphon-tunnel-core v2.0.43). It REQUIRES '-config <file>' plus
 * a server list; spawned bare it exits immediately — which is what
 * the shell did until 2044 (ENGINE_CFG.psiphon args:[] and no
 * configText), so every Psiphon connect died at the TUN proof
 * with a misleading error.
 * The proven in-house shape (app/lib/psiphon/
 * psiphon_platform_windows.dart _startAttempt): write
 * psiphon.config (JSON from buildPsiphonConfig +
 * PsiphonStrategy) and the embedded server-entries file into a
 * data dir, then spawn
 *   psiphon-core.exe -config <path> -serverList <path>
 * with the data dir as working directory.
 * buildPsiphonConfig below is the BASE attempt of
 * buildPsiphonSessionConfig (psiphon_platform_windows.dart) with
 * the MLM identity set from psiphon_bootstrap.dart (itself a
 * verbatim port of PsiphonConstants.kt): same keys, same URL
 * lists, same DNS trio, LocalSocksProxyPort = ENGINE_CFG.psiphon
 * .socksPort (10811), LocalHttpProxyPort = 11811.
 * NAMED DIVERGENCES from the Dart host (deliberate, minimal-but-
 * real): no strategy ladder (A/E/D/C/P/X rungs — the base config
 * carries EstablishTunnelTimeoutSeconds 120, the pre-rung budget);
 * no Shiro bootstrap set; no preferred-country region phase;
 * no clean-IP CIDRs; no server-quality gate or watchdog. */
const PSIPHON_HTTP_PORT = 11811;
const PSIPHON_MLM = {
  clientVersion: '1',
  propagationChannelId: 'FFFFFFFFFFFFFFFF',
  sponsorId: '1111111111111111',
  remoteServerListSignaturePublicKey: 'MIICIDANBgkqhkiG9w0BAQEFAAOCAg0AMIICCAKCAgEAt7Ls+/39r+T6zNW7GiVpJfzq/xvL9SBH5rIFnk0RXYEYavax3WS6HOD35eTAqn8AniOwiH+DOkvgSKF2caqk/y1dfq47Pdymtwzp9ikpB1C5OfAysXzBiwVJlCdajBKvBZDerV1cMvRzCKvKwRmvDmHgphQQ7WfXIGbRbmmk6opMBh3roE42KcotLFtqp0RRwLtcBRNtCdsrVsjiI1Lqz/lH+T61sGjSjQ3CHMuZYSQJZo/KrvzgQXpkaCTdbObxHqb6/+i1qaVOfEsvjoiyzTxJADvSytVtcTjijhPEV6XskJVHE1Zgl+7rATr/pDQkw6DPCNBS1+Y6fy7GstZALQXwEDN/qhQI9kWkHijT8ns+i1vGg00Mk/6J75arLhqcodWsdeG/M/moWgqQAnlZAGVtJI1OgeF5fsPpXu4kctOfuZlGjVZXQNW34aOzm8r8S0eVZitPlbhcPiR4gT/aSMz/wd8lZlzZYsje/Jr8u/YtlwjjreZrGRmG8KMOzukV3lLmMppXFMvl4bxv6YFEmIuTsOhbLTwFgh7KYNjodLj/LsqRVfwz31PgWQFTEPICV7GCvgVlPRxnofqKSjgTWI4mxDhBpVcATvaoBl1L/6WLbFvBsoAUBItWwctO2xalKxF5szhGm8lccoc5MZr8kfE0uxMgsxz4er68iCID+rsCAQM=',
  serverEntrySignaturePublicKey: 'sHuUVTWaRyh5pZwy4UguSgkwmBe0EHtJJkoF5WrxmvA=',
  exchangeObfuscationKey: 'DpXzloJk1Hw6aSzmKKky0xcahsEHubch81Mi6K0XMlU=',
  remoteServerListUrls: [
    { url: 'https://s3.amazonaws.com/psiphon/web/iohq-waa4-q4dt/server_list_compressed', onlyAfterAttempts: 0, skipVerify: false },
    { url: 'https://www.gpallthingsnumberweather.com/web/iohq-waa4-q4dt/server_list_compressed', onlyAfterAttempts: 2, skipVerify: true },
    { url: 'https://www.storagejsstrategiesfabulous.com/web/iohq-waa4-q4dt/server_list_compressed', onlyAfterAttempts: 2, skipVerify: true },
    { url: 'https://www.diamondberlingamerplanet.com/web/iohq-waa4-q4dt/server_list_compressed', onlyAfterAttempts: 2, skipVerify: true },
  ],
  obfuscatedServerListRootUrls: [
    { url: 'https://s3.amazonaws.com/psiphon/web/iohq-waa4-q4dt/osl', onlyAfterAttempts: 0, skipVerify: false },
    { url: 'https://www.gpallthingsnumberweather.com/web/iohq-waa4-q4dt/osl', onlyAfterAttempts: 2, skipVerify: true },
    { url: 'https://www.storagejsstrategiesfabulous.com/web/iohq-waa4-q4dt/osl', onlyAfterAttempts: 2, skipVerify: true },
    { url: 'https://www.diamondberlingamerplanet.com/web/iohq-waa4-q4dt/osl', onlyAfterAttempts: 2, skipVerify: true },
  ],
  dnsPreferredAlternateServers: ['208.67.222.222:5353', '9.9.9.9:9953', '208.67.220.220:5353'],
};
function psiphonUrlList(entries) {
  // The core's expected shape: {URL: base64(url), OnlyAfterAttempts, SkipVerify}.
  return entries.map(e => ({ URL: btoa(e.url), OnlyAfterAttempts: e.onlyAfterAttempts, SkipVerify: e.skipVerify }));
}
function buildPsiphonConfig(dataRootPath, socksPort) {
  const sep = dataRootPath.includes('\\') ? '\\' : '/';
  return {
    PropagationChannelId: PSIPHON_MLM.propagationChannelId,
    SponsorId: PSIPHON_MLM.sponsorId,
    EgressRegion: '',
    EstablishTunnelTimeoutSeconds: 120,
    DataDirectory: dataRootPath,
    DataRootDirectory: dataRootPath,
    ClientVersion: PSIPHON_MLM.clientVersion,
    TunnelProtocol: '',
    RemoteServerListURLs: psiphonUrlList(PSIPHON_MLM.remoteServerListUrls),
    RemoteServerListDownloadFilename: dataRootPath + sep + 'psiphon_remote_server_list',
    ObfuscatedServerListRootURLs: psiphonUrlList(PSIPHON_MLM.obfuscatedServerListRootUrls),
    ObfuscatedServerListDownloadDirectory: dataRootPath + sep + 'psiphon_osl',
    LocalSocksProxyPort: socksPort,
    LocalHttpProxyPort: PSIPHON_HTTP_PORT,
    RemoteServerListSignaturePublicKey: PSIPHON_MLM.remoteServerListSignaturePublicKey,
    ServerEntrySignaturePublicKey: PSIPHON_MLM.serverEntrySignaturePublicKey,
    ExchangeObfuscationKey: PSIPHON_MLM.exchangeObfuscationKey,
    EmitBytesTransferred: true,
    // BUILD 2047 (item 8): the proven Iran-tuned profile carries
    // the fronted-meek CDN scan; Ember's config had no CDN-scan
    // keys at all (LML study, Psiphon delta #1 companion).
    FrontedMeekCDNScanUseBuiltInSpec: true,
    DeviceRegion: 'IR',
    ConnectionWorkerPoolSize: 12,
    EmitDiagnosticNotices: true,
    EmitDiagnosticNetworkParameters: true,
    EmitServerAlerts: true,
    DNSResolverPreferredAlternateServers: PSIPHON_MLM.dnsPreferredAlternateServers,
    DNSResolverPreferAlternateServerProbability: 1.0,
    DNSResolverAttemptsPerPreferredServer: 2,
  };
}
/* BUILD 2047 (item 8) — Psiphon notice parsing: the core emits
 * JSON notice lines on stdout (EmitDiagnosticNotices stays ON —
 * deliberate divergence kept for observability: the honesty gate
 * below READS these notices). Two shapes carry the tunnel count:
 *   {"noticeType":"Tunnels","data":{"count":N},…}
 *   {"noticeType":"ConnectingServer","data":{…,"establishedTunnelsCount":N},…}
 * Returns the count, or null for any other / non-JSON line. */
function parsePsiphonNotice(line) {
  let j = null;
  try { j = JSON.parse(String(line || '')); } catch { return null; }
  if (!j || typeof j !== 'object') return null;
  const d = j.data || {};
  if (j.noticeType === 'Tunnels' && typeof d.count === 'number') return d.count;
  if (typeof d.establishedTunnelsCount === 'number') return d.establishedTunnelsCount;
  return null;
}
const PSIPHON_TUNNEL_BUDGET_MS = 90000;
const PSIPHON_PROOF_URL = 'https://speed.cloudflare.com/__down?bytes=1000';
class PsiphonEngine extends ProcEngine {
  constructor() { super('psiphon', ENGINE_CFG.psiphon); this.tunnelCount = 0; this.tunnelLost = false; }
  /* Notice stream → tunnel count (routed by wireServiceEvents
   * for proc name 'psiphon'). A drop to 0 AFTER Connected flips
   * the state back to 'Connecting' (tunnel lost — the proven
   * notice-driven shape); a later count >= 1 while in that
   * tunnel-lost state restores 'Connected'. */
  onOutput(line) {
    const n = parsePsiphonNotice(line);
    if (n === null) return;
    // Adversarial fix (2047 review), corrected: a late notice
    // after stop/failure must not re-arm the count (boot
    // adoption reads it) — but the gate window itself runs
    // BEFORE ProcEngine sets running=true, so the guard is
    // the engine STATE, not the running flag: notices count
    // while Starting/Connecting/Connected, never while
    // Idle/Failed/Stopping.
    const st = engineState.get(this.engine);
    if (st === 'Idle' || st === 'Failed' || st === 'Stopping') return;
    this.tunnelCount = n;
    if (n === 0 && isConnectedWord(engineState.get(this.engine))) {
      this.tunnelLost = true;
      engineState.set(this.engine, 'Connecting');
    } else if (n >= 1 && this.tunnelLost && engineState.get(this.engine) === 'Connecting') {
      this.tunnelLost = false;
      engineState.set(this.engine, 'Connected');
    }
  }
  /* The honesty gate (BUILD 2047, item 8): 'Connected' requires
   * tunnelCount >= 1 (from the core's own notices) AND a real
   * fetch through the Psiphon SOCKS. Until both hold the state
   * stays 'Connecting'; a budget expiry fails honestly — with 0
   * tunnels the error NAMES that the core established no tunnel
   * (the owner's 2046 core sat at RequestingTactics with
   * establishedTunnelsCount 0 while the old UI said "up"). */
  async waitTunnelProof() {
    engineState.set(this.engine, 'Connecting');
    if (!window.ember || typeof window.ember.speedTest !== 'function') {
      throw new Error('speedTest bridge unavailable — cannot prove the Psiphon tunnel with a real fetch.');
    }
    const deadline = Date.now() + PSIPHON_TUNNEL_BUDGET_MS;
    let lastFetchErr = '';
    // Adversarial fix (2047 review H3): never START a fetch
    // with <5 s of budget left, and re-check the deadline the
    // moment a fetch returns — one in-flight fetch (the
    // bridge's own abort is 60 s) is the only overshoot the
    // 90 s budget can ever take, and the loop must not sleep
    // or retry past it.
    while (Date.now() < deadline) {
      if (this.tunnelCount >= 1 && deadline - Date.now() > 5000) {
        const r = await window.ember.speedTest({ socksPort: this.cfg.socksPort, url: PSIPHON_PROOF_URL })
          .catch(e => ({ ok: false, error: String(e.message || e) }));
        if (r && r.ok) return r;
        lastFetchErr = (r && r.error) || 'unknown error';
        if (Date.now() >= deadline) break;
      }
      await sleep(750);
    }
    if (this.tunnelCount >= 1) {
      throw new Error('Psiphon reported a tunnel but a real fetch through its SOCKS (127.0.0.1:' +
        this.cfg.socksPort + ') never succeeded within ' + Math.round(PSIPHON_TUNNEL_BUDGET_MS / 1000) + ' s: ' + lastFetchErr);
    }
    throw new Error('Psiphon core established no tunnel within ' + Math.round(PSIPHON_TUNNEL_BUDGET_MS / 1000) +
      ' s — establishedTunnelsCount stayed 0 (the core kept requesting tactics / connecting and no tunnel ever came up).');
  }
  async stop() {
    this.tunnelCount = 0; this.tunnelLost = false;
    return super.stop();
  }
  /* Stage the config + embedded server list through main
   * (ember:stagePsiphon writes userData/psiphon/psiphon.config,
   * copies the bundled server_entries.txt beside it and creates
   * the psiphon_osl dir), then start with the ConsoleClient's
   * required args. Any staging failure is the connect's error —
   * the core is never spawned bare. */
  async start(extraArgs, configText, opts) {
    if (!window.ember || typeof window.ember.stagePsiphon !== 'function') {
      throw new Error('stagePsiphon bridge unavailable — cannot write the Psiphon config.');
    }
    const dataDir = await userDataJoin('psiphon');
    const cfg = buildPsiphonConfig(dataDir, this.cfg.socksPort);
    const staged = await window.ember.stagePsiphon(JSON.stringify(cfg, null, 1));
    if (!staged || !staged.ok) {
      throw new Error('Psiphon config could not be staged: ' + ((staged && staged.error) || 'unknown error'));
    }
    // BUILD 2047 (item 8): a fresh attempt starts from zero
    // tunnels; the gate runs as ProcEngine's extraProof, after
    // the TUN + SOCKS proofs, before 'Connected' is earned.
    this.tunnelCount = 0; this.tunnelLost = false;
    return super.start(['-config', staged.configPath, '-serverList', staged.serverListPath],
      null, { ...(opts || {}), workDir: staged.dataDir, extraProof: () => this.waitTunnelProof() });
  }
}

/* sing-box second core (repair 2042, SINGBOX): serves the profiles
 * Xray cannot speak (hysteria2 / tuic / naive / snell / anytls —
 * profiles.js buildSingboxConfig). sing-box reads a config FILE, so
 * startWithConfig writes the generated JSON through main's
 * ember:writeEngineConfig IPC (userData/engine-configs/) and starts
 * the proc with args ['run','-c',<path>] (ENGINE_CFG.singbox.argsFn).
 * The engine word is 'v2ray': a sing-box session IS the V2Ray page's
 * session (its connect pill, rail word and TUN/SOCKS proofs are the
 * ProcEngine ones). Traffic accounting is NOT available: the Xray
 * metrics poller reads 127.0.0.1:49201/debug/vars, which sing-box
 * does not serve — the session simply reports no counters. */
class SingboxEngine extends ProcEngine {
  constructor() { super('v2ray', ENGINE_CFG.singbox); }
  async startWithConfig(configText, opts) {
    if (!window.ember || typeof window.ember.writeEngineConfig !== 'function') {
      throw new Error('writeEngineConfig bridge unavailable — cannot deliver the sing-box config file.');
    }
    const configPath = await window.ember.writeEngineConfig('singbox-config.json', String(configText));
    if (!configPath) throw new Error('The sing-box config file was not written.');
    // Forward the caller's opts (proxyMode included) alongside the
    // config path ProcEngine's argsFn needs (FIX-ROUND4).
    return super.start([], null, { ...(opts || {}), configPath });
  }
}

/* Mirror of the service's awgTunnelNameFor (wg.go): the tunnel
 * service is AmneziaWGTunnel$<name> and the stored config
 * <name>.conf, so the name is kept to letters, digits and `_-.=+`,
 * anything else folds to `_`, capped at 40 chars, leading/trailing
 * `.`/`_` trimmed; an empty result reads 'ember'. The service
 * applies the same fold, so the name we send is the name it uses. */
function sanitizeWgName(name) {
  const folded = String(name || '').replace(/[^A-Za-z0-9_\-.=+]/g, '_').slice(0, 40);
  const trimmed = folded.replace(/^[._]+/, '').replace(/[._]+$/, '');
  return trimmed || 'ember';
}

/* WireGuard engine on the service's wg.* driver: wg.start takes the
 * whole .conf text; state comes only from wg.state. The tunnel's
 * identity is the SELECTED PROFILE's name (audit W5) — a fixed-name
 * engine (WARP) keeps its own name; the profile engine remembers
 * the name it started under (activeName) so stop/state target the
 * same tunnel, never a constant shared by every profile. */
class WgEngine {
  constructor(engine, fixedName) {
    this.engine = engine; this.fixedName = fixedName || null;
    this.activeName = null; this.running = false;
  }
  nameFor(profileName) { return this.fixedName || sanitizeWgName(profileName); }
  currentName() { return this.activeName || this.fixedName || 'ember'; }
  async start(confText, profileName) {
    if (!confText) throw new Error('No WireGuard config selected — import a .conf profile first.');
    const name = this.nameFor(profileName);
    engineState.set(this.engine, 'Connecting');
    try {
      await svc('wg.start', { name, confText });
      await waitWgRunning(name, VERIFY_TIMEOUT_MS);
    } catch (e) {
      this.running = false; engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.activeName = name;
    this.running = true; engineState.set(this.engine, 'Connected');
  }
  async stop() {
    engineState.set(this.engine, 'Stopping');
    // Errors SURFACE (audit W5): a stop the service refused must not
    // be painted as Idle while the tunnel is still up. On failure
    // the engine stays marked running and the caller shows the error.
    await svc('wg.stop', { name: this.currentName() });
    this.activeName = null;
    this.running = false; engineState.set(this.engine, 'Idle');
  }
  async state() { return svc('wg.state', { name: this.currentName() }); }
  async toggle(confText, profileName) { return this.running ? this.stop() : this.start(confText, profileName); }
}

// MASQUE / EmberWarp: usque primary, aether fallback (settings pick).
class WarpEngine extends ProcEngine {
  constructor(engine) {
    // Construction-time pick is only a placeholder: the real core is
    // chosen at CONNECT time in start(), because __emberSettings is
    // not populated until boot() runs (H-6).
    super(engine, ENGINE_CFG.usque); this.stage = 'starting';
  }
  pickCfg() {
    const pick = (window.__emberSettings && window.__emberSettings.emberwarpEngine) || 'usque';
    return ENGINE_CFG[pick] || ENGINE_CFG.usque;
  }
  onOutput(line) { const s = parseStage(line); if (s) { this.stage = s; engineState.set(this.engine, s[0].toUpperCase() + s.slice(1)); } }
  // usque's real CLI shape (v4.2.1): a one-time `register`
  // mints config.json (it carries the device private key —
  // kept under userData, never beside the binary); `socks`
  // then serves loopback SOCKS5 (TCP+UDP) for the TUN bridge.
  /* start(extraArgs, configText, opts): the ProcEngine signature —
   * toggle() forwards opts here; the first two are unused (usque
   * builds its own args, aether goes through super.start). Capture
   * mode resolves via captureProxyMode(opts) (FIX-ROUND4). */
  async start(extraArgs, configText, opts) {
    const proxyMode = captureProxyMode(opts);
    this.cfg = this.pickCfg(); // connect-time core pick (H-6)
    if (this.cfg.proc === 'aether') return this.startAether(proxyMode);
    if (this.cfg.proc !== 'usque') return super.start([], null, { proxyMode });
    const dir = await userDataJoin('usque');
    const sep = dir.includes('\\') ? '\\' : '/';
    const cfgFile = dir + sep + 'config.json';
    if (!(await window.ember.store.get('usqueRegistered'))) {
      engineState.set(this.engine, 'Registering');
      await svc('proc.start', { name: 'usque-register', exe: exePath('usque', 'usque.exe'),
        args: ['-c', cfgFile, 'register', '--accept-tos'], workDir: dir });
      let code = null;
      for (let i = 0; i < 120; i++) {
        await sleep(500);
        const s = await svc('proc.state', { name: 'usque-register' });
        if (s && !s.running) { code = (s.exitCode === undefined ? null : s.exitCode); break; }
      }
      if (code !== 0) { engineState.set(this.engine, 'Failed'); throw new Error('usque registration did not complete'); }
      await window.ember.store.set('usqueRegistered', true);
    }
    engineState.set(this.engine, 'Starting');
    this.tunRaised = false;
    await svc('proc.start', { name: this.cfg.proc, exe: exePath('usque', 'usque.exe'),
      args: ['-c', cfgFile, 'socks', '-b', '127.0.0.1', '-p', String(this.cfg.socksPort)], workDir: dir });
    try {
      await waitProcRunning(this.cfg.proc, 8000);
      if (!proxyMode) {
        this.tunRaised = true;
        await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
          socksPort: this.cfg.socksPort, skip: [this.cfg.exe] });
        await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
      }
      await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
    } catch (e) {
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false; engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.running = true; engineState.set(this.engine, 'Connected');
  }
  /* Aether fallback core (BUILD 2044) — the proven contract
   * (app/lib/aether/aether_platform_windows.dart + aether_platform
   * .dart, masque slot): identity dir 'aether-ralysnd' under the
   * data dir, SOCKS 20810, and the whole configuration carried in
   * env (AETHER_SOCKS / _PROTOCOL / _SCAN / _IP /
   * _QUICK_RECONNECT / _CONFIG / _NOIZE / _MASQUE_HTTP2 + HOME /
   * TMPDIR pinned to the identity dir). Registration is the
   * binary's own ladder: --register masque with the ECH rungs
   * udp -> doh -> tcp -> plain (each run gets the Dart host's
   * per-run shape; one TOTAL deadline across all rungs here —
   * 240 s, FIX ROUND 1 M1 — first exit-0 wins, mirroring usque's
   * register pattern above). The shell previously spawned aether.exe BARE
   * with a wrong SOCKS port (10813) and no env: it could never
   * work. The cfwarp slot (SOCKS 20870, dir 'cfwarp') belongs to
   * the WARP page family and is NOT wired here — named divergence.
   * Protocol/scan/ip are the Dart defaults (masque/turbo/v4);
   * per-engine option pickers are not part of this build. */
  async startAether(proxyMode) {
    const dir = await userDataJoin('aether-ralysnd');
    const sep = dir.includes('\\') ? '\\' : '/';
    const exe = exePath('aether', 'aether.exe');
    const env = {
      RUST_BACKTRACE: '1',
      RUST_LOG: 'info,aether::prober=trace',
      AETHER_SOCKS: '127.0.0.1:' + ENGINE_CFG.aether.socksPort,
      AETHER_PROTOCOL: 'masque',
      AETHER_SCAN: 'turbo',
      AETHER_IP: 'v4',
      AETHER_QUICK_RECONNECT: '1',
      AETHER_CONFIG: dir + sep + 'aether.toml',
      AETHER_NOIZE: 'firewall',
      AETHER_MASQUE_HTTP2: '0',
      HOME: dir,
      TMPDIR: dir,
    };
    // FIX ROUND 1 (M1b): the aetherRegistered store flag is only
    // a hint — if the identity file it stands for is gone
    // (profile cleanup, manual reset, partial uninstall), the
    // flag must not brick the engine forever: verify
    // userData/aether-ralysnd/aether.toml exists via main, and
    // fall through to re-registration when it does not.
    let registeredFlag = !!(await window.ember.store.get('aetherRegistered'));
    if (registeredFlag && window.ember && typeof window.ember.aetherIdentityExists === 'function') {
      const hasIdentity = await window.ember.aetherIdentityExists().catch(() => false);
      if (!hasIdentity) {
        await window.ember.store.set('aetherRegistered', false);
        registeredFlag = false;
      }
    }
    if (!registeredFlag) {
      engineState.set(this.engine, 'Registering');
      const rungs = [['ech-udp', 'udp://1.1.1.1'], ['ech-doh', 'https://1.1.1.1/dns-query'],
        ['ech-tcp', 'tcp://8.8.8.8'], ['plain', null]];
      // FIX ROUND 1 (M1a): ONE total deadline across ALL rungs
      // (240 s, the Dart host's 180 s total-budget shape plus
      // headroom) — never 120 s per rung (~8 min of un-cancellable
      // "Registering"). When the budget expires the in-flight
      // rung is stopped and the connect fails honestly.
      const deadline = Date.now() + 240000;
      let registered = false;
      for (const [, echDns] of rungs) {
        if (Date.now() >= deadline) break;
        const regArgs = ['--register', 'masque',
          '--config', dir + sep + 'tunnel.toml',
          '--wg-config', dir + sep + 'tunnel.toml',
          '--masque-config', dir + sep + 'tunnel-masque.toml',
          ...(echDns ? ['--ech', 'auto', '--ech-dns', echDns] : []),
          '--log-level', 'info'];
        await svc('proc.start', { name: 'aether-register', exe, args: regArgs, workDir: dir, env });
        let code = null;
        while (Date.now() < deadline) {
          await sleep(500);
          const s = await svc('proc.state', { name: 'aether-register' }).catch(() => null);
          if (s && !s.running) { code = (s.exitCode === undefined ? null : s.exitCode); break; }
        }
        if (code === 0) { registered = true; break; }
        try { await svc('proc.stop', { name: 'aether-register' }); } catch {}
      }
      if (!registered) {
        engineState.set(this.engine, 'Failed');
        throw new Error(Date.now() >= deadline
          ? 'Aether identity registration did not complete within the 240 s budget.'
          : 'Aether identity registration did not complete on any ECH rung.');
      }
      await window.ember.store.set('aetherRegistered', true);
    }
    engineState.set(this.engine, 'Starting');
    this.tunRaised = false;
    await svc('proc.start', { name: this.cfg.proc, exe, args: [], workDir: dir, env });
    try {
      await waitProcRunning(this.cfg.proc, 8000);
      if (!proxyMode) {
        this.tunRaised = true;
        await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
          socksPort: this.cfg.socksPort, skip: [this.cfg.exe] });
        await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
      }
      await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
    } catch (e) {
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false; engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.running = true; engineState.set(this.engine, 'Connected');
  }
}

// WARP page: identity minted by the service driver — warp.register {force}
// creates/reuses the WARP WireGuard identity, warp.profile returns the
// canonical profile fields; the profile then runs as a WireGuard tunnel
// through the service's wg.* driver. warp-plus is retired.
function warpConfigFromProfile(p) {
  const addr = [p.addressV4 ? p.addressV4 + '/32' : null, p.addressV6 ? p.addressV6 + '/128' : null]
    .filter(Boolean).join(', ');
  return ['[Interface]', 'PrivateKey = ' + (p.privateKey || ''), 'Address = ' + addr,
    'DNS = 1.1.1.1', '', '[Peer]', 'PublicKey = ' + (p.peerPublicKey || ''),
    'Endpoint = ' + (p.endpoint || ''), 'AllowedIPs = 0.0.0.0/0, ::/0', ''].join('\n');
}
class WarpProfileEngine {
  constructor() { this.engine = 'warp'; this.wg = new WgEngine('warp', 'warp'); this.profile = null; }
  get running() { return this.wg.running; }
  async register(force) {
    const reg = await svc('warp.register', { force: !!force });
    let profile = null;
    try { profile = await svc('warp.profile', {}); } catch { profile = null; }
    this.profile = profile || reg;
    await window.ember.store.set('warpProfile', this.profile);
    return this.profile;
  }
  async connect() {
    engineState.set('warp', 'Registering');
    const profile = this.profile || await this.register(false);
    engineState.set('warp', 'Connecting');
    await this.wg.start(warpConfigFromProfile(profile));
  }
  async disconnect() { await this.wg.stop(); }
  async toggle() { return this.wg.running ? this.disconnect() : this.connect(); }
}

// OpenVPN: the service's management-interface driver owns the process —
// ovpn.start/state/stop + ovpn.auth for credentials; state arrives as
// unsolicited ovpn.state events (see wireServiceEvents). No raw proc.*.
// The selected profile's configPath is what ovpn.start receives (H-6).
class OpenVpnEngine {
  constructor() { this.engine = 'openvpn'; this.name = 'openvpn'; this.running = false; this.last = null; }
  async start(profile) {
    if (!profile) {
      throw new Error('No OpenVPN profile selected — import a .ovpn profile first.');
    }
    /* BUILD 2047 (item 5): profiles imported by pasting an
     * ovpn:// link (or any import that could not supply a file
     * path) carry configText but configPath='' — the old code
     * threw here, in the shell, so the connect never reached the
     * service at all (zero ovpn lines in the owner's 2046 log).
     * Materialise the text to a file through the same
     * main-process engine-config writer the sing-box engine
     * uses, cache the path on the profile, and start with it.
     * The honest error remains only when the profile carries
     * NEITHER a path NOR any config content. */
    let configPath = profile.configPath || '';
    if (!configPath) {
      const text = profile.configText || profile.confText || '';
      if (!text) {
        throw new Error('The selected OpenVPN profile has no config file path and no config content — re-import it as a .ovpn file or paste its full profile text.');
      }
      if (!window.ember || typeof window.ember.writeEngineConfig !== 'function') {
        throw new Error('writeEngineConfig bridge unavailable — cannot write the OpenVPN config to a file.');
      }
      const safeId = String(profile.id || 'profile').replace(/[^A-Za-z0-9._-]/g, '_');
      configPath = await window.ember.writeEngineConfig('openvpn-' + safeId + '.ovpn', String(text));
      if (!configPath) throw new Error('The OpenVPN config file was not written.');
      profile.configPath = configPath;
    }
    engineState.set('openvpn', 'Connecting');
    const r = await svc('ovpn.start', { name: this.name,
      exe: exePath(ENGINE_CFG.openvpn.folder, ENGINE_CFG.openvpn.exe),
      configPath,
      workDir: dirPath(ENGINE_CFG.openvpn.folder) });
    this.running = true; return r;
  }
  async stop() {
    try { await svc('ovpn.stop', { name: this.name }); } catch {}
    this.running = false; engineState.set('openvpn', 'Idle');
  }
  async state() { return svc('ovpn.state', { name: this.name }); }
  async auth(username, password) { return svc('ovpn.auth', { name: this.name, username, password }); }
  async toggle(profile) { return this.running ? this.stop() : this.start(profile); }
  onStateEvent(d) {
    this.last = d;
    // Exact word only (audit C4): the service's vocabulary is
    // idle|starting|connecting|connected|auth|failed|exited, and
    // its `connected` bool is authoritative — never a substring test.
    if (d.connected === true || isConnectedWord(d.state)) { this.running = true; engineState.set('openvpn', 'Connected'); }
    else if (/auth/i.test(d.state || '')) engineState.set('openvpn', 'Needs auth');
    else if (d.state) engineState.set('openvpn', String(d.state));
  }
}

// Lantern: radiance full-VPN owns its TUN — the service daemon driver
// (lantern.start/stop/state) + allow-listed lantern.call endpoints only:
// GET /vpn/status, POST /vpn/connect, POST /vpn/disconnect,
// GET /server/selected, POST /server/selected, GET /servers.
// lantern.call resolves to {status, body}; we surface the daemon's body.
class LanternEngine {
  constructor() { this.engine = 'lantern'; this.daemonRunning = false; }
  async call(method, path, body) {
    const r = await svc('lantern.call', { method, path, body: body || null });
    if (r && typeof r === 'object' && 'status' in r && 'body' in r) {
      if (r.status >= 400) throw new Error('Lantern daemon HTTP ' + r.status);
      return typeof r.body === 'string' ? safeJson(r.body) : r.body;
    }
    return r;
  }
  async startDaemon() {
    if (this.daemonRunning) return;
    // Full-VPN radiance: it owns its TUN (no SOCKS env, no
    // bridge). The service adds _LANTERND_CHILD=1 and owns the
    // lifecycle. BUILD 2047 (item 7): the data dir is radiance's
    // OWN default, %ProgramData%\Lantern, prepared by main
    // (ember:prepareLanternData) — no longer userData\lantern in
    // the user-writable install tree, whose base name 'lantern'
    // triggers radiance's managed-name secured-dir protocol on
    // first start. A bridge failure surfaces honestly — the
    // daemon is never spawned against an unprepared dir.
    if (!window.ember || typeof window.ember.prepareLanternData !== 'function') {
      throw new Error('prepareLanternData bridge unavailable — cannot prepare the Lantern data dir.');
    }
    const prep = await window.ember.prepareLanternData();
    if (!prep || !prep.ok || !prep.dataDir) {
      throw new Error('Lantern data dir could not be prepared: ' + ((prep && prep.error) || 'unknown error'));
    }
    const dataDir = prep.dataDir;
    const sep = dataDir.includes('\\') ? '\\' : '/';
    await svc('lantern.start', { exe: exePath(ENGINE_CFG.lantern.folder, ENGINE_CFG.lantern.exe),
      args: ['run', '--data-path', dataDir, '--log-path', dataDir + sep + 'logs'],
      env: {}, workDir: dirPath(ENGINE_CFG.lantern.folder) });
    this.daemonRunning = true;
  }
  async stopDaemon() { try { await svc('lantern.stop', {}); } catch {} this.daemonRunning = false; }
  async daemonState() { return svc('lantern.state', {}); }
  async status() { await this.startDaemon(); return this.call('GET', '/vpn/status'); }
  async servers() { await this.startDaemon(); return this.call('GET', '/servers'); }
  async selected() { return this.call('GET', '/server/selected'); }
  async connect(serverId) {
    engineState.set('lantern', 'Connecting');
    try {
      await this.startDaemon();
      if (serverId) await this.call('POST', '/server/selected', { id: serverId });
      const r = await this.call('POST', '/vpn/connect', {});
      // The daemon accepted the connect call; its own status endpoint
      // is the authority for the resulting state word. NO fallback:
      // if the status call fails or carries no word, the connect has
      // no proof — the state is 'Failed' and the error surfaces
      // (audit C4). 'Connected' is set only from the daemon's word,
      // verbatim — including when that word is 'Disconnected'.
      const st = await this.call('GET', '/vpn/status');
      const word = st && (st.state || st.status);
      if (!word) throw new Error('Lantern daemon returned no VPN status after connect — connection unproven.');
      engineState.set('lantern', String(word));
      return r;
    } catch (e) {
      engineState.set('lantern', 'Failed');
      throw e;
    }
  }
  async disconnect() { await this.call('POST', '/vpn/disconnect', {}); engineState.set('lantern', 'Idle'); }
  async addPrivateServer() { throw new Error('Private servers are not in the service Lantern API allow-list yet.'); }
  async setSmartRouting() { throw new Error('Smart routing is not in the service Lantern API allow-list yet.'); }
}
function safeJson(s) { try { return JSON.parse(s); } catch { return s; } }

/* ---------- Logs (2042 Phase 3) ----------
 * The shell's ONLY log source is the service event stream the main
 * process forwards (window.ember.onEvent): the service emits
 * proc.output {name, line} for every child it spawns (manager.go),
 * proc.exit, ovpn.state and service.state. There is no other log
 * plumbing — no engine writes a log file the shell can read, and
 * Lantern's daemon logs live under userData\lantern on disk, which
 * the sandboxed renderer cannot read. LogsController is a ring
 * buffer (500 lines per source) fed by wireServiceEvents below;
 * it contains exactly what the shell has actually received since
 * wireServiceEvents() ran — nothing is backfilled or invented.
 * Keys are proc names ('xray', 'ciadpi', …) plus 'service' and
 * 'openvpn'; lines(engineId) also accepts an engine id and maps it
 * through the controllers' proc names. */
const LOG_MAX_LINES = 500;
class LogsController {
  constructor() { this.buffers = new Map(); }
  push(key, line) {
    if (!key) return;
    let b = this.buffers.get(key);
    if (!b) { b = []; this.buffers.set(key, b); }
    b.push({ ts: Date.now(), line: String(line == null ? '' : line) });
    if (b.length > LOG_MAX_LINES) b.splice(0, b.length - LOG_MAX_LINES);
  }
  keys() { return Array.from(this.buffers.keys()); }
  lines(key) {
    if (!key) {
      return Array.from(this.buffers.entries())
        .flatMap(([k, b]) => b.map(e => ({ key: k, ts: e.ts, line: e.line })))
        .sort((a, b) => a.ts - b.ts);
    }
    const direct = this.buffers.get(key);
    if (direct) return direct.slice();
    const c = controllers[key];
    if (c && c.cfg && c.cfg.proc) return (this.buffers.get(c.cfg.proc) || []).slice();
    return [];
  }
  clear(key) { if (key) this.buffers.delete(key); else this.buffers.clear(); }
}
const logs = new LogsController();

/* ---------- DPI Lab: ByeDPI / ciadpi (2042 Phase 3) ----------
 * The one DPI sidecar that actually ships is ciadpi.exe (ByeDPI,
 * pinned in scripts/fetch-windows-sidecars.ps1, copied into the
 * zapret\ folder by scripts/build-windows.ps1). It is a userspace
 * SOCKS5 desync proxy: it serves loopback SOCKS on 20864 and needs
 * NO TUN session, so this controller is ProcEngine-shaped (service
 * proc.start/stop/state + SOCKS readiness proof) but deliberately
 * does not start the TUN bridge. Strategy ids/labels/flags are
 * Android's own, verbatim from src2/app/lib/xray/zapret_args.dart
 * (build 2127/2157) — the same six candidates the phone ships.
 * Gated on the canonical settings.dpiLabEnabled (DEFAULT OFF):
 * start() refuses while the Lab is off.
 * ciadpi.exe IS in the service's allowedExes
 * (core/cmd/ember-service/manager.go) and the entry is locked by
 * the service's allowlist reconciliation test
 * (allowlist_reconcile_test.go) — proc.start for it is a working
 * path, not a gap.
 * sudokubox.exe also ships, but it is a sing-box fork that runs
 * Sudoku PROTOCOL profiles from a config — it has no standalone
 * DPI-Lab mode, so it gets no controller here. */
const ZAPRET_PORT = 20864;
const ZAPRET_STRATEGIES = [
  { id: 'zap-split',    label: 'SNI split',        flags: ['--split', '2+s', '--split', '5+s'] },
  { id: 'zap-tlsrec',   label: 'TLS record split', flags: ['--tlsrec', '3+s'] },
  { id: 'zap-fake',     label: 'Fake first packet', flags: ['--fake', '-1', '--fake-sni', 'www.google.com', '--ttl', '4'] },
  { id: 'zap-disorder', label: 'Disorder',         flags: ['--disorder', '2+s'] },
  { id: 'zap-oob',      label: 'OOB byte',         flags: ['--oob', '2+s'] },
  { id: 'zap-disoob',   label: 'Disorder + OOB',   flags: ['--disoob', '2+s'] },
];
class ByeDpiController {
  constructor() { this.engine = 'byedpi'; this.proc = 'ciadpi'; this.socksPort = ZAPRET_PORT; this.running = false; this.strategy = null; this.hopOwned = false; }
  strategies() { return ZAPRET_STRATEGIES.map(s => ({ id: s.id, label: s.label })); }
  /* UI-S-B2 task 8: startForHop()/stopForHop() run ciadpi as the
   * Xray hop (settings.byedpiHop) — they bypass ONLY the DPI Lab
   * gate, never the honesty checks (unknown strategy, proc/SOCKS
   * proofs below still apply). The hop uses the Lab's currently
   * chosen strategy when one is set, else the first strategy. */
  async startForHop() {
    if (this.running) return;
    this.hopOwned = true;
    try { await this._start(this.strategy || ZAPRET_STRATEGIES[0].id, true); }
    catch (e) { this.hopOwned = false; throw e; }
  }
  async stopForHop() {
    if (!this.hopOwned) return;
    this.hopOwned = false;
    await this.stop();
  }
  async start(strategyId) { return this._start(strategyId, false); }
  async _start(strategyId, viaHop) {
    if (!viaHop && (!window.__emberSettings || window.__emberSettings.dpiLabEnabled !== true)) {
      throw new Error('The DPI Lab is off — enable it in Settings first (settings.dpiLabEnabled).');
    }
    const s = ZAPRET_STRATEGIES.find(x => x.id === strategyId);
    if (!s) throw new Error('Unknown DPI strategy: ' + strategyId + ' (known: ' + ZAPRET_STRATEGIES.map(x => x.id).join(', ') + ')');
    engineState.set(this.engine, 'Starting');
    try {
      await svc('proc.start', { name: this.proc, exe: exePath('zapret', 'ciadpi.exe'),
        args: ['-i', '127.0.0.1', '-p', String(ZAPRET_PORT), ...s.flags] });
      await waitProcRunning(this.proc, 8000);
      await waitSocksAnswer(ZAPRET_PORT, VERIFY_TIMEOUT_MS);
    } catch (e) {
      try { await svc('proc.stop', { name: this.proc }); } catch {}
      this.running = false; engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.strategy = s.id; this.running = true; engineState.set(this.engine, 'Connected');
  }
  async stop() {
    engineState.set(this.engine, 'Stopping');
    try { await svc('proc.stop', { name: this.proc }); } catch {}
    this.running = false; this.strategy = null; engineState.set(this.engine, 'Idle');
  }
  /* Adversarial fix (2047 review H2): stop() swallows the
   * service's answer, so a surviving ciadpi would poison the
   * next strategy in the DPI scan (its SOCKS still answers on
   * the shared port — a false pass — or proc.start refuses
   * "already running" — a false fail). stopVerified polls the
   * service's own proc.state until the process is really gone
   * and reports whether that was proven. */
  async stopVerified(timeoutMs = 6000) {
    await this.stop();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const st = await this.state();
        if (!st || !st.running) { this.running = false; return true; }
      } catch { /* a state error mid-stop is not proof either way */ }
      await sleep(400);
    }
    try {
      const st = await this.state();
      return !(st && st.running);
    } catch { return false; }
  }
  async state() { return svc('proc.state', { name: this.proc }); }
  async toggle(strategyId) { return this.running ? this.stop() : this.start(strategyId); }
}

/* ---------- RegionHop (2042 Phase 3) ----------
 * RegionHop locations are GOST relays on the panel host; a relay
 * becomes a REAL store profile ({protocol:'socks', params:
 * {username, password}}) that connects through the existing V2Ray
 * path (profiles.js builds the socks outbound). The panel defaults
 * (panelUrl + bridgeCredentials, lines of `name port user
 * password`) reach the shell only via the main process's
 * ember:regionhopDefaults IPC (packaged builds: converted from the
 * CI secret; this dev tree carries PLACEHOLDER defaults —
 * example.invalid — and no converted JSON). status() reports that
 * honestly: available:false + reason, never fake locations. Live
 * panel status (login, tunnels-status, exit probes) is NOT exposed:
 * it needs the panel password + certificate pinning over HTTPS,
 * which the sandboxed renderer cannot do — remainder.
 * Gated on the canonical settings.regionHopEnabled (DEFAULT OFF)
 * for makeProfiles(); status() always answers so the UI can say
 * why. Preload wiring needed: window.ember.regionhopDefaults()
 * (see the phase report's wiring note). */
class RegionHopController {
  constructor() { this.engine = 'regionhop'; }
  async defaults() {
    if (!window.ember || typeof window.ember.regionhopDefaults !== 'function') return null;
    try { return await window.ember.regionhopDefaults(); } catch { return null; }
  }
  parseRelays(defaults) {
    const relays = [];
    for (const line of String((defaults && defaults.bridgeCredentials) || '').split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 4) continue;
      const port = Number(parts[1]);
      if (!parts[0] || !Number.isInteger(port) || port < 1 || port > 65535) continue;
      relays.push({ name: parts[0], port, user: parts[2], password: parts.slice(3).join(' ') });
    }
    return relays;
  }
  async status() {
    const enabled = !!(window.__emberSettings && window.__emberSettings.regionHopEnabled === true);
    const d = await this.defaults();
    if (!d) return { enabled, available: false, locations: [],
      reason: 'No RegionHop defaults in this build — the panel defaults ship via the CI secret as regionhop-defaults.json and none is present (or the preload bridge is not wired yet).' };
    if (/example\.invalid/i.test(String(d.panelUrl || '')) ||
        d.panelPassword === 'placeholder' || d.bridgeCredentials === 'placeholder') {
      return { enabled, available: false, locations: [],
        reason: 'RegionHop defaults in this tree are placeholders — the real defaults are injected at build time from the CI secret.' };
    }
    // BUILD 2045 (scan F-1): a defaults file that is present
    // and real but INCOMPLETE — the 2044 package shipped one
    // with bridgeCredentials and panelCertificatePem silently
    // dropped by the build-time converter — must say so, not
    // blame placeholders. The build now gates completeness
    // (check-regionhop-defaults.mjs), so this state should be
    // unreachable; if it ever appears, it names the missing
    // fields and itself as a build defect.
    const missingFields = ['panelUrl', 'legacyPanelUrl', 'panelCertificatePem', 'panelPassword', 'bridgeCredentials']
      .filter(f => typeof d[f] !== 'string' || d[f] === '');
    if (missingFields.length) {
      return { enabled, available: false, locations: [],
        reason: 'RegionHop defaults in this build are INCOMPLETE — the packaged defaults file is missing ' +
          missingFields.join(', ') + ' (a build defect in the defaults conversion). RegionHop cannot build its relays from it.' };
    }
    const relays = this.parseRelays(d);
    if (!relays.length) return { enabled, available: false, locations: [],
      reason: 'The RegionHop bridge credentials carry no usable location lines.' };
    return { enabled, available: true, locations: relays.map(r => ({ name: r.name, port: r.port })) };
  }
  /* Build (do not persist — app.js owns the store) one socks
   * profile per relay location. Throws with the status reason
   * when unavailable, and refuses while the feature is off. */
  async makeProfiles() {
    const st = await this.status();
    if (!st.available) throw new Error(st.reason);
    if (!st.enabled) throw new Error('RegionHop is off — enable it in Settings first (settings.regionHopEnabled).');
    const d = await this.defaults();
    let host = '';
    try { host = new URL(d.panelUrl).hostname; } catch { /* status() already validated panelUrl presence */ }
    if (!host) throw new Error('RegionHop panel URL has no host to point the relays at.');
    return this.parseRelays(d).map(r => ({
      id: 'regionhop-' + r.name, name: 'RegionHop · ' + r.name.toUpperCase(),
      protocol: 'socks', engine: 'v2ray', address: host, port: r.port, security: 'none',
      group: 'RegionHop', upBytes: 0, downBytes: 0,
      params: { username: r.user, password: r.password },
    }));
  }
}

/* Mozilla Guardian / Prepare (UI-S-B2 task 1) — LIVE via the
 * core's OWN dashboard API: the running firefox-vpn-core serves
 * http://127.0.0.1:10820 (core/internal/service/dashboard.go +
 * bootstrap_api.go, coordinator-verified in tree):
 *   POST /api/bootstrap/prepare  → {ok, pass_expires_at}
 *   GET  /api/status             → {state, proxy, active_account,
 *                                   pass_expires_at, …}
 *   POST /api/proxy/restart, POST /api/location {country}
 * Reached only through main's loopback-only net:httpLocal bridge
 * (hard-coded base). Honesty rules: a 401 means the dashboard
 * login is set — surfaced verbatim, never faked; prepare without
 * a bootstrap egress answers 400 ("choose a bootstrap egress") —
 * when V2Ray is connected we retry once with its live SOCKS as
 * the donor egress, exactly the core's intended flow; any other
 * error surfaces as-is. When the core is not running the bridge
 * answers status:0 and callers show 'core not running'. */
const MOZILLA_DASHBOARD_BASE = 'http://127.0.0.1:10820';
class MozillaController extends ProcEngine {
  constructor() { super('mozilla', ENGINE_CFG.mozilla); }
  /* The proven spawn shape (BUILD 2044; app/lib/core/
   * core_process.dart): firefox-vpn-core.exe -app -data-dir
   * <dataDir>, where <dataDir> is the SAME <exeDir>\user-data the
   * 2040 app used — in this shell that is the packaged userData
   * beside the exe (main.js sets it so when packaged; dev runs
   * use Electron's userData), with config.json carrying
   * dashboard.listen (default 127.0.0.1:10820 — main's
   * ember:prepareMozillaData ensures it before every start).
   * The shell previously spawned the core BARE (args: []): no
   * -app, no data dir, no dashboard listen config. */
  async start(extraArgs, configText, opts) {
    if (!window.ember || typeof window.ember.prepareMozillaData !== 'function') {
      throw new Error('prepareMozillaData bridge unavailable — cannot prepare the Mozilla core data dir.');
    }
    const prep = await window.ember.prepareMozillaData();
    if (!prep || !prep.ok || !prep.dataDir) {
      throw new Error('Mozilla core data dir could not be prepared: ' + ((prep && prep.error) || 'unknown error'));
    }
    this.cfg = { ...ENGINE_CFG.mozilla, args: ['-app', '-data-dir', prep.dataDir] };
    return super.start([], null, opts);
  }
  async api(method, path, body) {
    if (!window.ember || typeof window.ember.httpLocal !== 'function') {
      throw new Error('httpLocal bridge unavailable — cannot reach the Mozilla core dashboard.');
    }
    const r = await window.ember.httpLocal(method, path, body);
    if (!r || r.status === 0) throw new Error('Mozilla core not running (dashboard unreachable).');
    if (r.status === 401) {
      throw new Error('Core dashboard login is set — Prepare unavailable from Ember until you sign in on the core panel.');
    }
    if (r.status >= 400) {
      const msg = (r.json && (r.json.error || r.json.message)) || r.text || ('HTTP ' + r.status);
      const e = new Error('Mozilla core dashboard: ' + msg);
      e.status = r.status;
      throw e;
    }
    return r.json;
  }
  async guardianStatus() { return this.api('GET', '/api/status'); }
  /* prepare(donorSocks?): a bare prepare answers 400 ("choose a
   * bootstrap egress") on this core build; when the caller passes
   * a donor SOCKS (the connected V2Ray session's), retry once
   * with it — the core's intended bootstrap flow. Without a donor
   * the 400 surfaces verbatim. */
  async prepare(donorSocks) {
    try { return await this.api('POST', '/api/bootstrap/prepare', {}); }
    catch (e) {
      if (e.status === 400 && donorSocks) {
        return await this.api('POST', '/api/bootstrap/prepare', { socks: donorSocks });
      }
      throw e;
    }
  }
  async restartProxy() { return this.api('POST', '/api/proxy/restart', {}); }
  async setLocation(country) { return this.api('POST', '/api/location', { country }); }
  /* Sign-in link (dashboard.go handleLoginLink; core_api.dart
   * loginLink): POST /api/session/link is local-token only —
   * main's net:httpLocal attaches X-Local-Token from the data
   * dir's local-api.token — and answers {path: '/app/login/<code>',
   * expires_in}; the app opens base + path in the browser, which
   * is then signed in, once, within the link lifetime. */
  async sessionLink() {
    // The dashboard binds a moment after the process reports
    // running — retry the not-running answer for up to ~12 s.
    // FIX ROUND 1 (M2): the same cold-start window also covers
    // the token race — handleLoginLink rejects a missing/stale
    // local-api.token with HTTP 403 ("only the app on this
    // device…") while main has not yet read/written the token;
    // that 403 is transient in this window and must ride the
    // retry loop too, not fail the sign-in instantly.
    let lastErr = null;
    for (let i = 0; i < 12; i++) {
      try {
        const r = await this.api('POST', '/api/session/link', {});
        const p = r && r.path;
        if (!p || typeof p !== 'string') throw new Error('The core did not return a sign-in link.');
        return MOZILLA_DASHBOARD_BASE + (p.startsWith('/') ? p : '/' + p);
      } catch (e) {
        lastErr = e;
        const retryable = /not running|unreachable/i.test(String(e.message || e)) || e.status === 403;
        if (!retryable) throw e;
        await sleep(1000);
      }
    }
    throw lastErr || new Error('The core did not answer.');
  }
  /* Start ONLY the core process (for the dashboard / sign-in),
   * without the connect flow's TUN + SOCKS proofs: sign-in must
   * stay reachable while the tunnel path is broken. Idempotent —
   * a core the service already holds is left alone. The full
   * connect (start()) remains the only path that earns
   * 'Connected'. */
  async ensureCoreRunning() {
    const st = await svc('proc.state', { name: ENGINE_CFG.mozilla.proc }).catch(() => null);
    if (st && st.running) return;
    if (!window.ember || typeof window.ember.prepareMozillaData !== 'function') {
      throw new Error('prepareMozillaData bridge unavailable — cannot prepare the Mozilla core data dir.');
    }
    const prep = await window.ember.prepareMozillaData();
    if (!prep || !prep.ok || !prep.dataDir) {
      throw new Error('Mozilla core data dir could not be prepared: ' + ((prep && prep.error) || 'unknown error'));
    }
    this.cfg = { ...ENGINE_CFG.mozilla, args: ['-app', '-data-dir', prep.dataDir] };
    await svc('proc.start', { name: this.cfg.proc, exe: exePath(this.cfg.folder, this.cfg.exe), args: this.cfg.args });
    await waitProcRunning(this.cfg.proc, 15000);
  }
}

/* URnetwork REAL SDK engine (UI-S-B2 task 10) — the service's
 * ur.* contract (core/cmd/ember-service/ur.go, present in tree):
 *   ur.status {} → {available, reason?, connected, country?,
 *     tunneled, state, lastError?} — state is the connect state
 *     machine: idle | connecting | connected | failed.
 *   ur.connect {apiKey, country?} → urStatus (apiKey = the vault
 *     `urn_` key, handed per connect, never stored by the
 *     service). ASYNCHRONOUS (FIX-ADV B1): the call validates,
 *     kicks the attempt off and returns the current state word
 *     at once ('connecting'); the outcome arrives via ur.status
 *     polling — never treat this call's return as the result.
 *   ur.disconnect {} → urStatus (cancels an in-flight attempt
 *     and wins over it)
 *   ur.countries {apiKey?} → [{id, name}]
 * available:false (SDK not compiled into the service build) is
 * surfaced verbatim — the page keeps managed profiles as the
 * fallback. tunneled:false is reported honestly: the SDK session
 * can be up while the Wintun packet pump is not running (see
 * ur.go's header). */
class UrEngineController {
  constructor() { this.engine = 'urnetwork-sdk'; }
  async status() { return svc('ur.status', {}); }
  async connect(apiKey, country) {
    const params = { apiKey };
    if (country) params.country = country;
    return svc('ur.connect', params);
  }
  async disconnect() { return svc('ur.disconnect', {}); }
  async countries(apiKey) { return svc('ur.countries', apiKey ? { apiKey } : {}); }
}

/* ---------- V2Ray traffic accounting poller (UI-S-B2 task 2) ----
 * While v2ray (or the urnetwork managed-profile Xray) is
 * Connected, poll the core's metrics endpoint
 * http://127.0.0.1:49201/debug/vars every 5 s — bounded to the
 * connected session only, stopped on disconnect. Parses BOTH
 * stats shapes the core emits: the nested
 * stats.outbound.<tag>.{uplink,downlink} (verified live against
 * the decoy core) and the flat expvar keys
 * "outbound>>><tag>>>>traffic>>>uplink". Totals exclude the
 * 'metrics' outbound itself (it carries these very polls).
 * Deltas go to window.EmberControllers.onTraffic({up, down}),
 * which app.js registers; a totals reset (core restart) REBASES
 * — the delta for that sample is 0 and the new totals become
 * the baseline (FIX-ADV M5: counting the full new totals would
 * double-count bytes already persisted and could trip the
 * session data budget on phantom traffic). */
const trafficPoller = {
  timer: null, last: null,
  parseTotals(text) {
    let up = 0, down = 0, found = false;
    let j = null;
    try { j = JSON.parse(text); } catch { /* fall through to regex */ }
    if (j && j.stats && j.stats.outbound) {
      for (const [tag, v] of Object.entries(j.stats.outbound)) {
        if (tag === 'metrics' || !v) continue;
        up += Number(v.uplink) || 0; down += Number(v.downlink) || 0; found = true;
      }
      return found ? { up, down } : null;
    }
    const re = /"outbound>>>(?!metrics>>>)([^"]+)>>>traffic>>>(uplink|downlink)":\s*(\d+)/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      found = true;
      if (m[2] === 'uplink') up += Number(m[3]); else down += Number(m[3]);
    }
    return found ? { up, down } : null;
  },
  async tick() {
    if (!window.ember || typeof window.ember.fetchText !== 'function') return;
    const r = await window.ember.fetchText('http://127.0.0.1:49201/debug/vars').catch(() => null);
    if (!r || !r.ok) return;
    const totals = this.parseTotals(r.text);
    if (!totals) return;
    if (!this.last) { this.last = totals; return; } // first sample = baseline
    // Totals decrease = the core restarted and its counters
    // reset: rebase (delta 0 for this sample), never count the
    // full new totals (FIX-ADV M5).
    const up = totals.up >= this.last.up ? totals.up - this.last.up : 0;
    const down = totals.down >= this.last.down ? totals.down - this.last.down : 0;
    this.last = totals;
    if ((up || down) && typeof window.EmberControllers.onTraffic === 'function') {
      window.EmberControllers.onTraffic({ up, down });
    }
  },
  sync() {
    const live = isConnectedWord(engineState.get('v2ray')) || isConnectedWord(engineState.get('urnetwork'));
    if (live && !this.timer) {
      this.last = null;
      this.timer = setInterval(() => { this.tick().catch(() => {}); }, 5000);
      this.tick().catch(() => {});
    } else if (!live && this.timer) {
      clearInterval(this.timer); this.timer = null; this.last = null;
    }
  },
};
engineState.on(() => trafficPoller.sync());

const controllers = {
  v2ray: new ProcEngine('v2ray', ENGINE_CFG.v2ray),
  mozilla: new MozillaController(),
  psiphon: new PsiphonEngine(),
  openvpn: new OpenVpnEngine(),
  // No fixed name (FIX-ADV W5): the profile engine must name
  // each tunnel after the SELECTED PROFILE (sanitised by
  // WgEngine.nameFor/sanitizeWgName, mirroring the service's
  // own rule) — a fixed 'wireguard' name here silently
  // discarded app.js's start(confText, profileName) argument
  // and shared one tunnel identity across every profile. Only
  // WARP's engine (WarpProfileEngine) keeps a fixed name.
  wireguard: new WgEngine('wireguard'),
  emberwarp: new WarpEngine('emberwarp'),
  masque: new WarpEngine('masque'),
  warp: new WarpProfileEngine(),
  lantern: new LanternEngine(),
  urnetwork: new ProcEngine('urnetwork', ENGINE_CFG.v2ray), // managed profiles run via Xray
  singbox: new SingboxEngine(), // second core for hy2/tuic/naive/snell/anytls profiles (state word: 'v2ray')
};

/* Boot reconciliation (audit W3): the service and its children
 * survive an app restart, so at boot the shell adopts what the
 * service actually holds instead of assuming every engine is down.
 * Adoption requires the SAME proofs as a fresh connect — a running
 * proc alone never earns 'Connected'. A child whose proof fails is
 * left running and untouched; its engine simply stays 'Idle' here.
 * opts.wgProfileNames: raw names of the stored WireGuard profiles
 * (app.js owns the profile list; names are sanitised here). */
async function proveProcLive(c, opts) {
  const st = await svc('proc.state', { name: c.cfg.proc });
  if (!st || !st.running) return false;
  // BUILD 2047 (item 8): Psiphon adoption obeys the same honesty
  // gate as a fresh connect — TUN/SOCKS proofs alone never adopt
  // it; the core's notices must have reported a tunnel since the
  // event stream was wired. Otherwise it stays 'Idle' (the child
  // is left running and untouched, as with any failed proof).
  if (c.engine === 'psiphon' && !(c.tunnelCount >= 1)) return false;
  if (c.cfg.socksPort) {
    // Capture mode (FIX-ROUND4): in Proxy mode a session was
    // started WITHOUT the TUN bridge, so adoption must not demand
    // a TUN session either — the SOCKS proof alone adopts it, and
    // the adopted engine records that no TUN was raised so its
    // stop() mirrors its start.
    if (!captureProxyMode(opts)) {
      const tun = await svc('tun.state', {});
      if (!tun || String(tun.state || '').toLowerCase() !== 'up') return false;
      c.tunRaised = true;
    }
    if (c.cfg.verifySocks) await waitSocksAnswer(c.cfg.socksPort, 5000);
  }
  return true;
}
async function reconcile(opts) {
  const o = opts || {};
  for (const c of Object.values(controllers)) {
    if (!(c instanceof ProcEngine) || c.running) continue;
    try {
      if (typeof c.pickCfg === 'function') c.cfg = c.pickCfg(); // WarpEngine: connect-time pick
      if (await proveProcLive(c, o)) { c.running = true; engineState.set(c.engine, 'Connected'); }
    } catch { /* proof failed — leave 'Idle', do not touch the child */ }
  }
  // Lantern: adopt an already-running daemon instead of throwing
  // 'already running' at the user on the first startDaemon call.
  try {
    const lantern = controllers.lantern;
    const st = await lantern.daemonState();
    if (st && st.running) {
      lantern.daemonRunning = true;
      try {
        const vs = await lantern.call('GET', '/vpn/status');
        const word = vs && (vs.state || vs.status);
        if (word) engineState.set('lantern', String(word));
      } catch { /* daemon up, VPN word unknown — engine stays 'Idle' */ }
    }
  } catch { /* no daemon state — nothing to adopt */ }
  // WireGuard tunnels, per name: SCM 'running' IS the proof.
  const wgTargets = [{ engine: controllers.wireguard, names: (o.wgProfileNames || []).map(sanitizeWgName) },
                     { engine: controllers.warp.wg, names: ['warp'] }];
  for (const t of wgTargets) {
    if (!t.engine || t.engine.running) continue;
    for (const name of t.names) {
      try {
        const st = await svc('wg.state', { name });
        if (st && (st.running === true || /^running$/i.test(String(st.state || '')))) {
          t.engine.activeName = name; t.engine.running = true;
          engineState.set(t.engine.engine, 'Connected');
          break;
        }
      } catch { /* unknown name / driver error — not adopted */ }
    }
  }
}

// Service event stream → engine state words + stage parsing + the
// LogsController ring buffer (the buffer is fed HERE, by this one
// existing subscription — see the LogsController comment).
function wireServiceEvents() {
  window.ember.onEvent(ev => {
    if (!ev || !ev.event) return;
    if (ev.event === 'proc.output') {
      if (ev.data) logs.push(ev.data.name || 'proc', ev.data.line);
      for (const c of Object.values(controllers)) if (c && c.onOutput && ev.data && ev.data.name === (c.cfg || {}).proc) c.onOutput(ev.data.line);
    }
    if (ev.event === 'proc.exit') {
      if (ev.data) logs.push(ev.data.name || 'proc', '[exit code ' + ev.data.code + ']');
      for (const [name, c] of Object.entries(controllers)) {
        if (c && c.cfg && ev.data && ev.data.name === c.cfg.proc && c.running) {
          c.running = false; engineState.set(name, ev.data.code === 0 ? 'Idle' : 'Failed');
        }
      }
    }
    if (ev.event === 'ovpn.state' && ev.data) {
      logs.push('openvpn', JSON.stringify(ev.data));
      controllers.openvpn.onStateEvent(ev.data);
    }
    if (ev.event === 'service.state') {
      logs.push('service', JSON.stringify(ev.data || {}));
      if (window.__onServiceState) window.__onServiceState(ev.data);
    }
  });
}
window.EmberControllers = { controllers, engineState, wireServiceEvents, ENGINE_CFG, parseStage, isConnectedWord, sanitizeWgName, reconcile, captureProxyMode, exePath, dirPath, warpConfigFromProfile, feedConfig, waitProcRunning, waitSocksAnswer, waitWgRunning, waitTunUp, buildPsiphonConfig, parsePsiphonNotice, PSIPHON_MLM,
  /* 2042 Phase 3 foundations (app.js wiring lands later):
   * logs — LogsController over the real service event stream;
   * byedpi — DPI Lab ciadpi controller (ZAPRET_STRATEGIES lists
   * the six strategies); regionhop — RegionHopController
   * (status() / makeProfiles()). */
  logs, byedpi: new ByeDpiController(), regionhop: new RegionHopController(), ZAPRET_STRATEGIES, ZAPRET_PORT,
  /* UI-S-B2: ur — the service ur.* SDK-engine contract (task 10);
   * onTraffic — callback slot app.js registers for traffic deltas
   * (task 2); trafficPoller exposed for the stub tests. */
  ur: new UrEngineController(), onTraffic: null, trafficPoller };

})();
