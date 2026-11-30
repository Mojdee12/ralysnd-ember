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

/* ---------- BUILD 2048: the Android EmberWarp contract ----------
 * AetherStageParser's STAGE_RULES, ported rule for rule from the
 * Dart host (win-work/app/lib/aether/aether_platform_windows.dart,
 * itself a port of AetherCore.kt): first match wins, and there is
 * deliberately NO generic "connected" rule — the core earns the
 * connected stage only from its own SOCKS-listen line, exactly as
 * on Android. Progress ranks + regression stages mirror the Dart
 * _Stage extension (a later stage may not drag the machine
 * backwards; regression stages always apply). */
const AETHER_STAGE_RULES = [
  [/no (warp|masque) identity found|provisioning dedicated/i, 'identity'],
  [/enrolling masque key/i, 'identity'],
  [/loaded existing (warp|masque) identity/i, 'identity'],
  [/identity ready: device=(\S+)/i, 'identity'],
  [/verifying cached gateway|verifying cached wireguard endpoint/i, 'quickcheck'],
  [/cached (gateway|endpoint) .* still works/i, 'quickcheck'],
  [/cached (gateway|endpoint) .* no longer works/i, 'scan'],
  [/candidate ok (\S+):(\d+)/i, 'scan'],
  [/hunting for a working masque gateway/i, 'scan'],
  [/hunting for a working wireguard endpoint/i, 'scan'],
  [/selected masque gateway (\S+):(\d+)/i, 'selected'],
  [/selected wireguard endpoint (\S+):(\d+)/i, 'selected'],
  [/using forced peer/i, 'selected'],
  [/using cloudflare edge/i, 'selected'],
  [/confirming wireguard handshake/i, 'handshake'],
  [/handshake successful/i, 'handshake'],
  [/establishing outer warp tunnel/i, 'handshake'],
  [/establishing inner warp tunnel/i, 'handshake'],
  [/masque transport: http\/3/i, 'tunnel'],
  [/masque transport: http\/2/i, 'tunnel'],
  [/validating masque data-plane/i, 'validate'],
  [/masque tunnel validated/i, 'validate'],
  [/inner endpoint tunneled through outer warp/i, 'handshake'],
  [/socks5 (server )?listening on/i, 'connected'],
  [/tunnel (closed|ended|exited).*(reconnect)/i, 'reconnecting'],
  [/no usable masque gateway found/i, 'scan'],
  [/found no data-plane endpoint.*trying next profile/i, 'scan'],
  [/prober: no clean endpoint found|no clean endpoint found/i, 'failed'],
  [/handshake failed/i, 'failed'],
  [/no valid data from peer|tunnel considered dead|wireguard tunnel stale/i, 'reconnecting'],
  [/no usable.*endpoint found/i, 'scan'],
  [/last known-good .* no longer responds|rescanning|scanning fresh/i, 'scan'],
  [/tunnel (closed|ended|exited)/i, 'reconnecting'],
];
const AETHER_STAGE_RANK = { starting: 0, identity: 1, quickcheck: 2, scan: 3,
  selected: 4, handshake: 5, tunnel: 6, validate: 7, connected: 8 };
function aetherStageRank(stage) {
  return Object.prototype.hasOwnProperty.call(AETHER_STAGE_RANK, stage) ? AETHER_STAGE_RANK[stage] : -1;
}
function isAetherRegression(stage) {
  return stage === 'reconnecting' || stage === 'failed' || stage === 'crashed' || stage === 'stopped';
}
function parseAetherStage(line) {
  const l = String(line || '');
  for (const [re, stage] of AETHER_STAGE_RULES) if (re.test(l)) return stage;
  if (/panicked at|stack backtrace|RUST_BACKTRACE/i.test(l)) return 'crashed';
  return null;
}
/* The Dart backstop arithmetic (aether_platform.dart, build
 * 2083), verbatim: per-mode scan deadlines and the identity /
 * handshake headroom. The Windows shell drives ONE aether run
 * (no native ladder — the service owns the process), so its
 * stage wait is ONE rung's budget: masqueScanDeadlineMs(scan)
 * + MASQUE_RUNG_HEADROOM_MS.
 * BUILD 2048 (A-10): masqueAutoConnectTimeout() and the two
 * constants only it consumed (MASQUE_LADDER_RUNG_COUNT,
 * MASQUE_PROOF_ALLOWANCE_MS) are DELETED — zero production
 * callers; they were the Dart 5-rung ladder's total-timeout
 * arithmetic, kept as "internal reference numbers" (2048
 * review N-2) but presenting as live shell behaviour. The
 * live invariant they carried — the single-rung budget is
 * scan deadline + headroom — is bound at the aether stage
 * wait itself and locked there (repair2048m, A-10). */
function masqueScanDeadlineMs(scan) {
  switch (scan) {
    case 'turbo': return 45000;
    case 'balanced': return 120000;
    case 'thorough': return 300000;
    case 'stealth': return 180000;
    case 'ironclad': return 180000;
    default: return 180000;
  }
}
const MASQUE_RUNG_HEADROOM_MS = 45000;
/* The Dart registration ladder's TOTAL budget (aether_platform
 * _windows.dart ensureIdentity: 180 s across all ECH rungs). */
const AETHER_REGISTER_BUDGET_MS = 180000;
/* usque has no scan and no stage machine; its tunnel gate is
 * bounded at 45 s — after that the failure is surfaced honestly
 * instead of the old infinite silent loop (BUILD 2048, item 3). */
const USQUE_TUNNEL_BUDGET_MS = 45000;
/* The honesty-gate fetch: the SAME URL the Psiphon gate proves
 * with (PSIPHON_PROOF_URL), through the SAME speedTest bridge —
 * a real HTTPS fetch through the engine's own SOCKS. */
const EMBERWARP_PROOF_URL = 'https://speed.cloudflare.com/__down?bytes=1000';
async function fetchThroughSocksProof(socksPort, label) {
  if (!window.ember || typeof window.ember.speedTest !== 'function') {
    throw new Error('speedTest bridge unavailable — cannot prove the ' + label + ' tunnel with a real fetch.');
  }
  const r = await window.ember.speedTest({ socksPort, url: EMBERWARP_PROOF_URL })
    .catch(e => ({ ok: false, error: String(e.message || e) }));
  if (!r || !r.ok) {
    throw new Error(label + ' reported its tunnel up, but a real HTTPS fetch through its SOCKS (127.0.0.1:' +
      socksPort + ') failed: ' + ((r && r.error) || 'unknown error'));
  }
  return r;
}
/* The WireGuard honesty gate's fetch (BUILD 2048, item 4): the
 * tunnel is OS-routed, so the proof is a plain DIRECT HTTPS
 * fetch from the main process — its egress IS the tunnel.
 * Bridge check (main.js net:fetchText): it accepts any http(s)
 * URL with NO host allowlist (only the scheme is gated), returns
 * {ok:true,text} | {ok:false,error} on a 20 s abort — exactly the
 * contract this gate needs, so no new bridge was added. */
const WG_PROOF_URL = 'https://speed.cloudflare.com/__down?bytes=1000';
async function directFetchProof(label) {
  if (!window.ember || typeof window.ember.fetchText !== 'function') {
    throw new Error('fetchText bridge unavailable — cannot prove the ' + label + ' tunnel with a real fetch.');
  }
  const r = await window.ember.fetchText(WG_PROOF_URL)
    .catch(e => ({ ok: false, error: String(e.message || e) }));
  if (!r || !r.ok) {
    throw new Error(label + ' tunnel reported running, but a real HTTPS fetch through it failed: ' +
      ((r && r.error) || 'unknown error'));
  }
  return r;
}
/* shell.log from the controllers (app.js's shellLog is the same
 * verb): fire-and-forget instrumentation into service.log. */
function shellLogSvc(line) {
  try {
    const p = svc('shell.log', { line: String(line) });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* instrumentation only */ }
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
    // BUILD 2048 fix-round F: opts.stdin asks for a real stdin
    // pipe WITHOUT a config text to feed — Mozilla's core only
    // engages its parent-death watch + polite stop when its
    // stdin is a pipe (core/internal/desktop/app.go watchParent,
    // active when stdinIsPipe; the service's procSpec field is
    // the boolean `stdin`, manager.go — the 2041 mismatch was
    // sending this field in the wrong shape).
    if (opts && opts.stdin) params.stdin = true;
    await svc('proc.start', params);
    if (params.stdin && configText !== undefined && configText !== null) await feedConfig(this.cfg.proc, configText);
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
    // BUILD 2048 (scan F-15d): stop() honesty, the WgEngine
    // pattern — a stop the service REFUSES must not paint Idle
    // while the child/TUN may still be up. On error the engine
    // stays marked running, the word is 'Failed', and the error
    // RETHROWS to the caller. tun.stop only for a session this
    // engine actually raised (this.tunRaised, set by start): in
    // Proxy mode there is no TUN session to stop.
    try {
      if (this.tunRaised) { await svc('tun.stop', { name: this.cfg.proc }); this.tunRaised = false; }
      await svc('proc.stop', { name: this.cfg.proc });
    } catch (e) {
      this.running = true; engineState.set(this.engine, 'Failed');
      throw e;
    }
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
 * real): no Shiro bootstrap set; no preferred-country region
 * phase; no clean-IP CIDRs; no server-quality gate or watchdog.
 * BUILD 2048 fix-round F closed the two 2047-era divergences the
 * MLMVPN study (§2.1/§2.3) proved load-bearing: the config now
 * carries EstablishTunnelTimeoutSeconds 0 (the core never
 * self-terminates under a live session — this shell owns the
 * deadlines) and the connect runs a BOUNDED protocol ladder
 * (PSIPHON_RUNGS: per-rung LimitTunnelProtocols config variants,
 * staged + spawned sequentially under the Tunnels>=1 + fetch
 * gate — the tunnel-core config schema's own rung mechanism,
 * psiphon/config.go LimitTunnelProtocols; the Dart host's full
 * A/E/D/C/P ladder with clean-IP/conduit feeds remains a named
 * non-mirror). */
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
function buildPsiphonConfig(dataRootPath, socksPort, limitProtocols) {
  const sep = dataRootPath.includes('\\') ? '\\' : '/';
  const cfg = {
    PropagationChannelId: PSIPHON_MLM.propagationChannelId,
    SponsorId: PSIPHON_MLM.sponsorId,
    EgressRegion: '',
    // BUILD 2048 fix-round F (MLMVPN study §2.1): 0 = the core
    // NEVER gives up on its own — with 120 it exited when a
    // dropped tunnel could not be rebuilt inside two minutes,
    // which under a full tunnel is a machine with no internet.
    // Deadlines belong to this shell (the ladder's per-rung
    // budgets below), enforced by stopping the process.
    EstablishTunnelTimeoutSeconds: 0,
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
  // BUILD 2048 fix-round F: one ladder rung's protocol limit
  // (tunnel-core config.go: LimitTunnelProtocols []string —
  // the core restricts candidate selection to these protocols;
  // absent/empty = every protocol the server entries offer,
  // which is the final rung's shape).
  if (Array.isArray(limitProtocols) && limitProtocols.length) {
    cfg.LimitTunnelProtocols = limitProtocols.slice();
  }
  return cfg;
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
/* BUILD 2048 fix-round F — the bounded protocol ladder (MLMVPN
 * study §2.1: "connect runs a sequence of protocol rungs, each
 * a config variant with its own time budget"; the rung resolves
 * only on a Tunnels notice with count >= 1 — here, plus this
 * shell's real-fetch proof, inside waitTunnelProof). Schema
 * evidence: the shipped tunnel-core's config supports per-rung
 * variants cleanly — psiphon/config.go `LimitTunnelProtocols
 * []string` restricts candidate selection to the listed
 * protocols (protocol names from psiphon/common/protocol/
 * protocol.go), and the Dart host's own ladder rewrites the
 * SAME psiphon.config file per attempt (psiphon_platform_
 * windows.dart _startAttempt) — so each rung here is staged
 * (ember:stagePsiphon rewrites psiphon.config) and spawned in
 * sequence, exactly that shape. Order mirrors the study's
 * ladder (fronted-meek variants, OSSH, unfronted, …) and ends
 * with the unrestricted config — the pre-ladder behaviour — as
 * the final rung. Bounded: 45+45+45+90 = 225 s worst case. */
const PSIPHON_RUNGS = [
  { name: 'fronted-meek', protocols: ['FRONTED-MEEK-OSSH', 'FRONTED-MEEK-CDN-OSSH', 'FRONTED-MEEK-QUIC-OSSH', 'FRONTED-MEEK-CDN-QUIC-OSSH'], budgetMs: 45000 },
  { name: 'ossh-direct', protocols: ['OSSH', 'TLS-OSSH', 'QUIC-OSSH', 'SHADOWSOCKS-OSSH'], budgetMs: 45000 },
  { name: 'unfronted-meek', protocols: ['UNFRONTED-MEEK-OSSH', 'UNFRONTED-MEEK-HTTPS-OSSH', 'UNFRONTED-MEEK-SESSION-TICKET-OSSH'], budgetMs: 45000 },
  { name: 'all-protocols', protocols: null, budgetMs: PSIPHON_TUNNEL_BUDGET_MS },
];
class PsiphonEngine extends ProcEngine {
  constructor() { super('psiphon', ENGINE_CFG.psiphon); this.tunnelCount = 0; this.tunnelLost = false;
    this.ladderRungs = null;   // null = PSIPHON_RUNGS (test seam, same pattern as WarpEngine budgets)
    /* ADVERSARIAL FIX (2048 review S-3): the connect generation.
     * start() and stop() BOTH increment it; the ladder captures
     * its generation at entry and the gate receives it too — a
     * Disconnect mid-ladder invalidates every in-flight rung, so
     * no rung may spawn after it. The rung budget is NOT shared
     * state any more (the old this.tunnelBudgetMs, which stop()
     * zeroed under in-flight waits): waitTunnelProof takes it as
     * a parameter, per rung, from start(). */
    this.connectGen = 0;
    this.rungStopWaitMs = 0;   // 0 = 3000 ms between-rungs death poll (test seam)
    this._restoreProof = null; // in-flight tunnel-lost re-proof (scan F-15b)
    this.restoreProofBudgetMs = 0;   // 0 = PSIPHON_TUNNEL_BUDGET_MS (test seam)
  }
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
      // BUILD 2048 (scan F-15b): a returning tunnel count is NOT
      // proof — the old code re-stamped 'Connected' on the count
      // alone, the 2047 "core says up, no traffic" class. The
      // restore must re-run the SAME honesty gate as the initial
      // connect (waitTunnelProof: tunnels >= 1 AND a real fetch
      // through the SOCKS) before 'Connected' is re-earned; a
      // failed proof leaves the word at 'Connecting'.
      this.reproveTunnelRestore();
    }
  }
  /* The tunnel-lost restore gate (scan F-15b): re-runs
   * waitTunnelProof with a bounded restore budget. Single-flight
   * (this._restoreProof); a stop() during the proof bumps
   * connectGen and clears tunnelLost, and the post-proof guard
   * re-checks both, so a torn-down session can never be
   * re-stamped. Proof failure is silent here by design: the word
   * simply stays 'Connecting' and a later count >= 1 notice may
   * retry — the engine never claims Connected unproven. */
  async reproveTunnelRestore() {
    if (this._restoreProof) return this._restoreProof;
    const gen = this.connectGen;
    const p = (async () => {
      try {
        await this.waitTunnelProof(this.restoreProofBudgetMs || PSIPHON_TUNNEL_BUDGET_MS, gen);
        if (gen === this.connectGen && this.tunnelLost && this.running &&
            engineState.get(this.engine) === 'Connecting') {
          this.tunnelLost = false;
          engineState.set(this.engine, 'Connected');
        }
      } catch { /* unproven — stay 'Connecting', never 'Connected' */ }
      finally { if (this._restoreProof === p) this._restoreProof = null; }
    })();
    this._restoreProof = p;
    return p;
  }
  /* The honesty gate (BUILD 2047, item 8): 'Connected' requires
   * tunnelCount >= 1 (from the core's own notices) AND a real
   * fetch through the Psiphon SOCKS. Until both hold the state
   * stays 'Connecting'; a budget expiry fails honestly — with 0
   * tunnels the error NAMES that the core established no tunnel
   * (the owner's 2046 core sat at RequestingTactics with
   * establishedTunnelsCount 0 while the old UI said "up"). */
  /* budgetMs is a PARAMETER (the calling rung's budget — S-3:
   * never shared mutable state, so stop() cannot truncate an
   * in-flight wait); gen, when given, is the connect generation
   * the wait belongs to — a generation change (a stop() or a
   * newer start()) aborts the wait as cancelled instead of
   * letting it run to its budget against a dead connect. */
  async waitTunnelProof(budgetMs, gen) {
    engineState.set(this.engine, 'Connecting');
    if (!window.ember || typeof window.ember.speedTest !== 'function') {
      throw new Error('speedTest bridge unavailable — cannot prove the Psiphon tunnel with a real fetch.');
    }
    budgetMs = budgetMs || PSIPHON_TUNNEL_BUDGET_MS;
    const deadline = Date.now() + budgetMs;
    let lastFetchErr = '';
    // Adversarial fix (2047 review H3): never START a fetch
    // with <5 s of budget left, and re-check the deadline the
    // moment a fetch returns — one in-flight fetch (the
    // bridge's own abort is 60 s) is the only overshoot the
    // 90 s budget can ever take, and the loop must not sleep
    // or retry past it.
    while (Date.now() < deadline) {
      if (gen !== undefined && gen !== this.connectGen) {
        throw new Error('Psiphon connect cancelled (a newer start or a stop superseded this rung).');
      }
      if (this.tunnelCount >= 1 && deadline - Date.now() > 5000) {
        const r = await window.ember.speedTest({ socksPort: this.cfg.socksPort, url: PSIPHON_PROOF_URL })
          .catch(e => ({ ok: false, error: String(e.message || e) }));
        // MINI FIX ROUND (2048 review, Psiphon connectGen race):
        // re-check the generation AFTER the fetch await — the
        // loop-top check alone let a fetch that returned ok
        // AFTER stop() bumped the generation prove a tunnel for
        // a torn-down connect (ProcEngine.start then set
        // running=true on the dead engine). A stale generation
        // is NOT proven: abort as cancelled, exactly like the
        // loop-top check.
        if (gen !== undefined && gen !== this.connectGen) {
          throw new Error('Psiphon connect cancelled (a newer start or a stop superseded this rung).');
        }
        if (r && r.ok) return r;
        lastFetchErr = (r && r.error) || 'unknown error';
        if (Date.now() >= deadline) break;
      }
      await sleep(750);
    }
    if (this.tunnelCount >= 1) {
      throw new Error('Psiphon reported a tunnel but a real fetch through its SOCKS (127.0.0.1:' +
        this.cfg.socksPort + ') never succeeded within ' + Math.round(budgetMs / 1000) + ' s: ' + lastFetchErr);
    }
    throw new Error('Psiphon core established no tunnel within ' + Math.round(budgetMs / 1000) +
      ' s — establishedTunnelsCount stayed 0 (the core kept requesting tactics / connecting and no tunnel ever came up).');
  }
  async stop() {
    // S-3: bump the generation FIRST — any in-flight ladder or
    // gate wait belonging to the old generation aborts at its
    // next check, and no further rung spawns. No budget state is
    // touched here: in-flight waits hold their budget as a
    // parameter and end by their own deadline or the gen check.
    this.connectGen++;
    this.tunnelCount = 0; this.tunnelLost = false;
    return super.stop();
  }
  /* S-3 (c): between rungs, the previous rung's proc must be
   * SEEN not-running before the next spawn — ProcEngine.start's
   * teardown issues proc.stop, but a slow-dying core would make
   * the next proc.start refuse "already running" and burn the
   * rung on our own race. Poll proc.state (bounded); false =
   * it would not die in the window. */
  async waitPrevRungDead() {
    const budget = this.rungStopWaitMs || 3000;
    const deadline = Date.now() + budget;
    while (Date.now() < deadline) {
      const st = await svc('proc.state', { name: this.cfg.proc }).catch(() => null);
      if (st && !st.running) return true;
      if (!st) return true; // no record at all — nothing to collide with
      await sleep(150);
    }
    const st = await svc('proc.state', { name: this.cfg.proc }).catch(() => null);
    return !!(st && !st.running);
  }
  /* Stage the config + embedded server list through main
   * (ember:stagePsiphon writes userData/psiphon/psiphon.config,
   * copies the bundled server_entries.txt beside it and creates
   * the psiphon_osl dir), then start with the ConsoleClient's
   * required args. Any staging failure is the connect's error —
   * the core is never spawned bare.
   * BUILD 2048 fix-round F: the staging + spawn runs once per
   * ladder rung (PSIPHON_RUNGS), each rung with its own
   * LimitTunnelProtocols config variant and its own gate
   * budget. A rung whose gate fails is torn down by
   * ProcEngine.start itself (proc + TUN), so the next rung
   * starts from a clean slate; the connect fails only when
   * EVERY rung failed, with the last rung's reason named. */
  async start(extraArgs, configText, opts) {
    if (!window.ember || typeof window.ember.stagePsiphon !== 'function') {
      throw new Error('stagePsiphon bridge unavailable — cannot write the Psiphon config.');
    }
    // S-3 (a): this connect's generation. stop() (or a newer
    // start()) bumps connectGen; every rung boundary and the
    // gate check it — a Disconnect mid-ladder is terminal for
    // THIS connect, never a pause before the next rung.
    const gen = ++this.connectGen;
    const rungs = (Array.isArray(this.ladderRungs) && this.ladderRungs.length) ? this.ladderRungs : PSIPHON_RUNGS;
    let lastErr = null;
    for (let i = 0; i < rungs.length; i++) {
      const rung = rungs[i];
      if (gen !== this.connectGen) { this.running = false; engineState.set(this.engine, 'Idle'); return; } // cancelled between rungs
      if (i > 0) {
        // S-3 (c): the previous rung's proc must read not-running
        // before this rung spawns; if it will not die, fail the
        // connect honestly instead of burning the remaining
        // rungs on "already running" refusals.
        const dead = await this.waitPrevRungDead();
        if (gen !== this.connectGen) { this.running = false; engineState.set(this.engine, 'Idle'); return; }
        if (!dead) {
          throw new Error('Psiphon rung ' + rungs[i - 1].name + '\'s core process is still running ' +
            Math.round((this.rungStopWaitMs || 3000) / 1000) + ' s after its stop — refusing to spawn rung ' +
            rung.name + ' against it (it did not stop).');
        }
      }
      const dataDir = await userDataJoin('psiphon');
      const cfg = buildPsiphonConfig(dataDir, this.cfg.socksPort, rung.protocols);
      const staged = await window.ember.stagePsiphon(JSON.stringify(cfg, null, 1));
      if (!staged || !staged.ok) {
        throw new Error('Psiphon config could not be staged: ' + ((staged && staged.error) || 'unknown error'));
      }
      if (gen !== this.connectGen) { this.running = false; engineState.set(this.engine, 'Idle'); return; } // cancelled while staging
      // BUILD 2047 (item 8): a fresh attempt starts from zero
      // tunnels; the gate runs as ProcEngine's extraProof, after
      // the TUN + SOCKS proofs, before 'Connected' is earned.
      // S-3 (b): the rung's budget travels as a PARAMETER.
      this.tunnelCount = 0; this.tunnelLost = false;
      const rungBudgetMs = rung.budgetMs || PSIPHON_TUNNEL_BUDGET_MS;
      shellLogSvc('shell psiphon rung ' + (i + 1) + '/' + rungs.length + ': ' + rung.name +
        ' protocols=' + (rung.protocols ? rung.protocols.join(',') : 'all') +
        ' budget=' + Math.round(rungBudgetMs / 1000) + 's');
      try {
        const r = await super.start(['-config', staged.configPath, '-serverList', staged.serverListPath],
          null, { ...(opts || {}), workDir: staged.dataDir, extraProof: () => this.waitTunnelProof(rungBudgetMs, gen) });
        if (gen !== this.connectGen) { this.running = false; engineState.set(this.engine, 'Idle'); return; } // stop won the race at the gate's edge — clear running too: super.start may already have set it
        return r;
      } catch (e) {
        if (gen !== this.connectGen) { this.running = false; engineState.set(this.engine, 'Idle'); return; } // cancelled — not a rung failure
        lastErr = e;
        shellLogSvc('shell psiphon rung ' + rung.name + ' failed: ' + String(e.message || e));
      }
    }
    throw new Error('Psiphon could not establish a tunnel on any protocol rung (' +
      rungs.map(r => r.name).join(', ') + '). Last failure: ' +
      String((lastErr && lastErr.message) || lastErr || 'unknown error'));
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
      // BUILD 2048 (item 4): the honesty gate — SCM 'running' is
      // the service's word, not traffic proof (the owner's 2047
      // WARP session stamped Connected with zero bytes proven).
      // A real HTTPS fetch must egress through the tunnel (the
      // tunnel is OS-routed, so a direct main-process fetch IS
      // the through-tunnel fetch) before 'Connected' is earned;
      // any failure tears the tunnel down and ends 'Failed'.
      await directFetchProof(this.engine);
    } catch (e) {
      try { await svc('wg.stop', { name }); } catch {}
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

// MASQUE / EmberWarp (BUILD 2048): the Android contract — the
// DEFAULT core is Aether (src2's masque slot, driven by the Dart
// host's env/stage discipline); usque survives ONLY as the
// explicit alternate pick, with a bounded, honestly-surfaced
// tunnel gate instead of the old silent Connected stamp.
class WarpEngine extends ProcEngine {
  constructor(engine) {
    // Construction-time pick is only a placeholder: the real core is
    // chosen at CONNECT time in start(), because __emberSettings is
    // not populated until boot() runs (H-6). The placeholder is the
    // DEFAULT pick (aether) so proc.output routing matches it.
    super(engine, ENGINE_CFG.aether);
    /* BUILD 2048 (scan F-9): emberwarp and masque are TWO FACES OF
     * ONE core — the controllers map holds ONE WarpEngine instance
     * under both keys, so there is exactly one running flag, one
     * cfg pick and one stage machine; the two faces can no longer
     * diverge (the old pair of instances left the idle face stuck
     * at 'Connecting' forever). faceEngines names every engineState
     * word this instance owns: setWord() paints them all, so both
     * pages always show the same word. */
    this.faceEngines = ['emberwarp', 'masque'];
    this.stage = 'starting';
    this.aetherStage = 'idle'; this.aetherServer = ''; this.aetherRtt = '';
    this.aetherStageBudgetMs = 0;   // 0 = Dart rung budget (scan deadline + headroom)
    this.usqueTunnelOk = false; this.usqueTunnelFailure = null;
    this.usqueTunnelBudgetMs = 0;   // 0 = USQUE_TUNNEL_BUDGET_MS
  }
  pickCfg() {
    const pick = (window.__emberSettings && window.__emberSettings.emberwarpEngine) || 'aether';
    return ENGINE_CFG[pick] || ENGINE_CFG.aether;
  }
  /* Scan F-9: paint a state word on EVERY face this one instance
   * serves (emberwarp + masque) — the faces share the core, so
   * they share the word, always. */
  setWord(word) {
    for (const f of this.faceEngines) engineState.set(f, word);
  }
  /* Stop mirrors too: ProcEngine.stop paints only this.engine's
   * word, so the sibling face is re-painted from it afterwards —
   * on success ('Idle') and on a refused stop ('Failed') alike. */
  async stop() {
    try { return await super.stop(); }
    finally { for (const f of this.faceEngines) if (f !== this.engine) engineState.set(f, engineState.get(this.engine)); }
  }
  /* Output discipline (BUILD 2048): a core's output line NEVER
   * stamps 'Connected' — that word is set only by start() after
   * the stage + fetch proofs. Lines feed the stage machines:
   * aether → the Dart stage parser (rank discipline included);
   * usque → its tunnel vocabulary (success: "Connected to MASQUE
   * server"; failure: "Failed to connect tunnel: …" /
   * "Tunnel connection failed: …", usque api/tunnel.go). */
  onOutput(line) {
    const text = String(line || '');
    if (this.cfg && this.cfg.proc === 'aether') {
      const sel = /selected (?:MASQUE gateway|WireGuard endpoint) (\S+?):(\d+)(?:.*rtt ([^)]+))?/i.exec(text);
      if (sel) { this.aetherServer = sel[1] + ':' + sel[2]; if (sel[3]) this.aetherRtt = sel[3]; }
      const edge = /using cloudflare edge (\S+)/i.exec(text);
      if (edge) this.aetherServer = edge[1];
      const st = parseAetherStage(text);
      if (st) {
        const cur = this.aetherStage;
        if (isAetherRegression(st) || aetherStageRank(st) >= aetherStageRank(cur) || aetherStageRank(cur) < 0) {
          this.aetherStage = st;
        }
        if (st !== 'connected' && st !== 'failed' && st !== 'crashed') {
          this.setWord(st[0].toUpperCase() + st.slice(1));
        } else if (st === 'connected') {
          this.setWord('Connecting'); // proven by the gate in start(), not by the line
        }
      }
      return;
    }
    if (/failed to connect tunnel/i.test(text) || /tunnel connection failed/i.test(text)) {
      this.usqueTunnelFailure = text.trim();
    }
    if (/connected to masque server/i.test(text)) this.usqueTunnelOk = true;
    const s = parseStage(text);
    if (s) {
      this.stage = s;
      this.setWord(s === 'connected' ? 'Connecting' : s[0].toUpperCase() + s.slice(1));
    }
  }
  /* start(extraArgs, configText, opts): the ProcEngine signature —
   * toggle() forwards opts here; the first two are unused (each
   * core builds its own spawn). Capture mode resolves via
   * captureProxyMode(opts) (FIX-ROUND4). Sequencing (BUILD 2048,
   * the Android discipline): the core's tunnel is PROVEN on direct
   * egress first (aether stage / usque tunnel line + a real fetch
   * through the core's SOCKS) and the TUN bridge rises ONLY after
   * that proof — the core's own probes can never be captured by
   * its own tunnel. In proxy mode the same proofs apply, minus
   * the bridge. */
  async start(extraArgs, configText, opts) {
    const proxyMode = captureProxyMode(opts);
    this.cfg = this.pickCfg(); // connect-time core pick (H-6)
    shellLogSvc('shell emberwarp pick=' + this.cfg.proc + ' engine=' + this.engine + ' proxyMode=' + proxyMode);
    if (this.cfg.proc === 'aether') return this.startAether(proxyMode);
    if (this.cfg.proc !== 'usque') {
      // Unreachable with today's picks (aether/usque only) — kept
      // face-consistent anyway: ProcEngine paints this.engine's
      // word, so mirror it onto the sibling face on the way out.
      try { return await super.start([], null, { proxyMode }); }
      finally { for (const f of this.faceEngines) if (f !== this.engine) engineState.set(f, engineState.get(this.engine)); }
    }
    const dir = await userDataJoin('usque');
    const sep = dir.includes('\\') ? '\\' : '/';
    const cfgFile = dir + sep + 'config.json';
    if (!(await window.ember.store.get('usqueRegistered'))) {
      this.setWord('Registering');
      await svc('proc.start', { name: 'usque-register', exe: exePath('usque', 'usque.exe'),
        args: ['-c', cfgFile, 'register', '--accept-tos'], workDir: dir });
      let code = null;
      for (let i = 0; i < 120; i++) {
        await sleep(500);
        const s = await svc('proc.state', { name: 'usque-register' });
        if (s && !s.running) { code = (s.exitCode === undefined ? null : s.exitCode); break; }
      }
      if (code !== 0) { this.setWord('Failed'); throw new Error('usque registration did not complete'); }
      await window.ember.store.set('usqueRegistered', true);
    }
    this.setWord('Starting');
    this.tunRaised = false;
    this.usqueTunnelOk = false; this.usqueTunnelFailure = null;
    await svc('proc.start', { name: this.cfg.proc, exe: exePath('usque', 'usque.exe'),
      args: ['-c', cfgFile, 'socks', '-b', '127.0.0.1', '-p', String(this.cfg.socksPort)], workDir: dir });
    try {
      await waitProcRunning(this.cfg.proc, 8000);
      await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
      // The honesty gate (BUILD 2048): the tunnel itself must be
      // proven BEFORE the bridge rises and before 'Connected'.
      await this.waitUsqueTunnelProof();
      if (!proxyMode) {
        this.tunRaised = true;
        await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
          socksPort: this.cfg.socksPort, skip: [this.cfg.exe] });
        await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
        // ADVERSARIAL FIX (2048 review S-4): waitTunUp is the
        // bridge's SELF-REPORT — the assembled path (core →
        // SOCKS → bridge → OS routing) is proven only by a
        // direct OS-routed HTTPS fetch, whose egress IS the
        // raised TUN (the same fetchText path the WG gate
        // uses). Failure tears down like any other proof.
        await directFetchProof('EmberWarp (usque, through the raised TUN)');
      }
    } catch (e) {
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false; this.setWord('Failed');
      shellLogSvc('shell emberwarp gate usque result=failed error=' + (e && e.message ? e.message : String(e)));
      throw e;
    }
    shellLogSvc('shell emberwarp gate usque result=proven');
    this.running = true; this.setWord('Connected');
  }
  /* usque's tunnel gate: bounded polling of the core's own
   * output + real fetches through its SOCKS (the fetch is also
   * the outbound activity that makes usque dial at all — its
   * MaintainTunnel idles until traffic arrives). A "Failed to
   * connect tunnel" line ends the gate AT ONCE with the core's
   * own words; budget expiry fails honestly. There is no path
   * here that returns without BOTH the success line and a
   * proven fetch. */
  async waitUsqueTunnelProof() {
    if (!window.ember || typeof window.ember.speedTest !== 'function') {
      throw new Error('speedTest bridge unavailable — cannot prove the usque tunnel with a real fetch.');
    }
    const budget = this.usqueTunnelBudgetMs || USQUE_TUNNEL_BUDGET_MS;
    const deadline = Date.now() + budget;
    let lastFetchErr = '';
    while (Date.now() < deadline) {
      if (this.usqueTunnelFailure) throw new Error('usque MASQUE tunnel failed — ' + this.usqueTunnelFailure);
      const r = await window.ember.speedTest({ socksPort: this.cfg.socksPort, url: EMBERWARP_PROOF_URL })
        .catch(e => ({ ok: false, error: String(e.message || e) }));
      if (r && r.ok) {
        // The fetch answered; give the core's own success line a
        // short window to land before calling the tunnel proven.
        const lineDeadline = Math.min(Date.now() + 3000, deadline);
        while (Date.now() < lineDeadline) {
          if (this.usqueTunnelFailure) throw new Error('usque MASQUE tunnel failed — ' + this.usqueTunnelFailure);
          if (this.usqueTunnelOk) return r;
          await sleep(200);
        }
        if (this.usqueTunnelOk) return r;
      } else {
        lastFetchErr = (r && r.error) || 'unknown error';
      }
      if (this.usqueTunnelFailure) throw new Error('usque MASQUE tunnel failed — ' + this.usqueTunnelFailure);
      await sleep(500);
    }
    if (this.usqueTunnelFailure) throw new Error('usque MASQUE tunnel failed — ' + this.usqueTunnelFailure);
    throw new Error('usque never established its MASQUE tunnel within ' + Math.round(budget / 1000) +
      ' s — no "Connected to MASQUE server" line and no proven fetch through its SOCKS (127.0.0.1:' +
      this.cfg.socksPort + ')' + (lastFetchErr ? ' (last fetch: ' + lastFetchErr + ')' : ''));
  }
  /* Aether (BUILD 2048) — the Android contract, field by field
   * against the Dart host (aether_platform_windows.dart +
   * aether_platform.dart, masque slot): identity dir
   * 'aether-ralysnd' under the data dir, SOCKS 20810, the whole
   * configuration carried in env (AETHER_SOCKS / _PROTOCOL /
   * _SCAN 'turbo' / _IP / _QUICK_RECONNECT / _CONFIG / _NOIZE /
   * _MASQUE_HTTP2 + HOME / TMPDIR pinned to the identity dir —
   * for protocol 'masque' the Dart host sets NO WG keepalive /
   * stale keys and NO H2-fragment key at the defaults, and this
   * env matches it key for key). Registration is the binary's
   * own ladder: --register masque with the ECH rungs
   * udp -> doh -> tcp -> plain, ONE total budget of 180 s (the
   * Dart host's ensureIdentity budget), and a rung counts only
   * when the identity file it minted actually exists afterwards
   * (the Dart host's identityValid check, via the M1b bridge).
   * The cfwarp slot (SOCKS 20870, dir 'cfwarp') belongs to the
   * WARP page family and is NOT wired here — named divergence,
   * unchanged from 2044. */
  async startAether(proxyMode) {
    const dir = await userDataJoin('aether-ralysnd');
    const sep = dir.includes('\\') ? '\\' : '/';
    const exe = exePath('aether', 'aether.exe');
    const scan = 'turbo'; // AetherOptions default (aether_platform.dart)
    const env = {
      RUST_BACKTRACE: '1',
      RUST_LOG: 'info,aether::prober=trace',
      AETHER_SOCKS: '127.0.0.1:' + ENGINE_CFG.aether.socksPort,
      AETHER_PROTOCOL: 'masque',
      AETHER_SCAN: scan,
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
      this.setWord('Registering');
      const rungs = [['ech-udp', 'udp://1.1.1.1'], ['ech-doh', 'https://1.1.1.1/dns-query'],
        ['ech-tcp', 'tcp://8.8.8.8'], ['plain', null]];
      // The Dart host's ladder budget: 180 s TOTAL across all
      // rungs (ensureIdentity), never per-rung. When the budget
      // expires the in-flight rung is stopped and the connect
      // fails honestly.
      const deadline = Date.now() + AETHER_REGISTER_BUDGET_MS;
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
        if (code === 0) {
          // The Dart host validates the minted identity before
          // accepting a rung (identityValid); the shell's form
          // of that check is the M1b existence bridge.
          let ok = true;
          if (window.ember && typeof window.ember.aetherIdentityExists === 'function') {
            ok = await window.ember.aetherIdentityExists().catch(() => false);
          }
          if (ok) { registered = true; break; }
        }
        try { await svc('proc.stop', { name: 'aether-register' }); } catch {}
      }
      if (!registered) {
        this.setWord('Failed');
        throw new Error(Date.now() >= deadline
          ? 'Aether identity registration did not complete within the 180 s budget.'
          : 'Aether identity registration did not complete on any ECH rung.');
      }
      await window.ember.store.set('aetherRegistered', true);
    }
    this.setWord('Starting');
    this.tunRaised = false;
    this.aetherStage = 'starting'; this.aetherServer = ''; this.aetherRtt = '';
    await svc('proc.start', { name: this.cfg.proc, exe, args: [], workDir: dir, env });
    try {
      await waitProcRunning(this.cfg.proc, 8000);
      // Sequencing (the Android discipline): the core scans and
      // connects on DIRECT egress — its 'connected' stage must
      // land BEFORE the TUN bridge rises, then a real fetch
      // through its SOCKS proves the tunnel carries data.
      await this.waitAetherStage(scan);
      await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
      await fetchThroughSocksProof(this.cfg.socksPort, 'Aether');
      if (!proxyMode) {
        this.tunRaised = true;
        await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
          socksPort: this.cfg.socksPort, skip: [this.cfg.exe] });
        await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
        // ADVERSARIAL FIX (2048 review S-4): same post-bridge
        // proof as the usque face — a direct OS-routed HTTPS
        // fetch through the raised TUN must pass before
        // 'Connected'; the bridge's 'up' self-report alone
        // never earns the word.
        await directFetchProof('EmberWarp (aether, through the raised TUN)');
      }
    } catch (e) {
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false; this.setWord('Failed');
      shellLogSvc('shell emberwarp gate aether result=failed error=' + (e && e.message ? e.message : String(e)));
      throw e;
    }
    shellLogSvc('shell emberwarp gate aether result=proven server=' + (this.aetherServer || 'unknown') +
      (this.aetherRtt ? ' rtt=' + this.aetherRtt : '') + ' scan=' + scan);
    this.running = true; this.setWord('Connected');
  }
  /* Wait for the core's own 'connected' stage (the Dart stage
   * machine, fed by onOutput). Budget: ONE ladder rung's worth —
   * masqueScanDeadlineMs(scan) + the identity/handshake headroom
   * (the Dart native ladder runs 5 rungs; the Windows shell
   * drives a single run, so a single rung's budget is the
   * honest bound — the ladder's total-timeout helper was dead
   * code here and is deleted, A-10). A failed/crashed stage
   * fails at once with the stage named. */
  async waitAetherStage(scan) {
    const budget = this.aetherStageBudgetMs ||
      (masqueScanDeadlineMs(scan) + MASQUE_RUNG_HEADROOM_MS);
    const deadline = Date.now() + budget;
    while (Date.now() < deadline) {
      if (this.aetherStage === 'connected') return;
      if (this.aetherStage === 'failed' || this.aetherStage === 'crashed') {
        throw new Error('Aether core failed during its scan/connect stages (stage: ' +
          this.aetherStage + ') — see the engine log for its own words.');
      }
      await sleep(200);
    }
    throw new Error('Aether core did not reach its connected stage within ' + Math.round(budget / 1000) +
      ' s (last stage: ' + this.aetherStage + ', scan mode ' + scan +
      ') — the endpoint scan found no proven gateway.');
  }
}

// WARP page: identity minted by the service driver — warp.register {force}
// creates/reuses the WARP WireGuard identity, warp.profile returns the
// canonical profile fields; the profile then runs as a WireGuard tunnel
// through the service's wg.* driver. warp-plus is retired.
function warpConfigFromProfile(p) {
  const addr = [p.addressV4 ? p.addressV4 + '/32' : null, p.addressV6 ? p.addressV6 + '/128' : null]
    .filter(Boolean).join(', ');
  const lines = ['[Interface]', 'PrivateKey = ' + (p.privateKey || ''), 'Address = ' + addr,
    'DNS = 1.1.1.1'];
  // BUILD 2048 fix-round F (from fix-round E): the service
  // stamps AmneziaWG junk-noise fields on the minted WARP
  // profile (warp.go warpProfile: awgJc/awgJmin/awgJmax =
  // 5/40/70) — emit them inside [Interface], in the service's
  // canonical confText() order (after DNS, before [Peer]).
  // Junk-only, deliberately NO S/H params: src2's build-2110
  // diagnosis proves S/H breaks vanilla servers incl.
  // Cloudflare WARP. Only THIS mint (the service-minted WARP
  // profile) gains the lines — a user-imported WG config
  // never passes through here and is never rewritten.
  if (p.awgJc !== undefined && p.awgJc !== null) lines.push('Jc = ' + p.awgJc);
  if (p.awgJmin !== undefined && p.awgJmin !== null) lines.push('Jmin = ' + p.awgJmin);
  if (p.awgJmax !== undefined && p.awgJmax !== null) lines.push('Jmax = ' + p.awgJmax);
  lines.push('', '[Peer]', 'PublicKey = ' + (p.peerPublicKey || ''),
    'Endpoint = ' + (p.endpoint || ''), 'AllowedIPs = 0.0.0.0/0, ::/0', '');
  return lines.join('\n');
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
    // BUILD 2048 (item 4): reuse before register — a persisted
    // profile (this instance's, or the store's warpProfile from
    // an earlier session) is used WITHOUT any warp.register
    // call; registration happens only when no profile exists
    // anywhere. (The 2047 session re-registered against a live
    // profile and the needless POST died on a transient DNS
    // failure, breaking an otherwise-working connect.)
    let profile = this.profile;
    if (!profile && window.ember && window.ember.store && typeof window.ember.store.get === 'function') {
      try { profile = await window.ember.store.get('warpProfile'); } catch { profile = null; }
      if (profile) this.profile = profile;
    }
    if (!profile) profile = await this.register(false);
    engineState.set('warp', 'Connecting');
    await this.wg.start(warpConfigFromProfile(profile));
  }
  async disconnect() { await this.wg.stop(); }
  async toggle() { return this.wg.running ? this.disconnect() : this.connect(); }
}

// OpenVPN: the service's management-interface driver owns the process —
// ovpn.start/state/stop; state arrives as unsolicited ovpn.state
// events (see wireServiceEvents). No raw proc.*.
// The selected profile's configPath is what ovpn.start receives (H-6).
class OpenVpnEngine {
  constructor() { this.engine = 'openvpn'; this.name = 'openvpn'; this.running = false; this.last = null;
    this.stateBudgetMs = 0;   // 0 = 60 s state-tracking budget (test seam)
    this.statePollMs = 0;     // 0 = 250 ms (test seam)
  }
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
    /* BUILD 2048 (scan F-15c): service ACCEPTANCE is not a
     * session. The old code set running=true the moment
     * ovpn.start returned, which suppressed toggleConnect's
     * emergency walk for sessions that never came up and let a
     * second tap race a phantom. start() now TRACKS the service
     * session state (ovpn.state — the service always answers the
     * full ovpnState shape: idle|starting|connecting|connected|
     * auth|failed|exited + the authoritative connected bool):
     *   connected      -> running=true, 'Connected', return.
     *   auth           -> the session is held and awaits
     *                     credentials: running=true, 'Needs auth'.
     *   failed/exited  -> honest failure with the service's own
     *                     message; running stays false.
     *   starting/connecting keep polling until the budget
     *   (stateBudgetMs, test seam) expires; on expiry — or when
     *   the state channel carries no session state at all — the
     *   start RESOLVES WITHOUT claiming running: the service's
     *   ovpn.state event stream (onStateEvent) owns the word
     *   from there, and boot reconcile() adopts the session if
     *   it comes up. running is only ever set from state. */
    const budget = this.stateBudgetMs || 60000; // 60 s state-tracking budget (scan F-15c)
    const deadline = Date.now() + budget;
    let blind = 0;
    for (;;) {
      const st = await this.state().catch(() => null);
      const word = st && typeof st.state === 'string' ? st.state : '';
      if (st && (st.connected === true || isConnectedWord(word))) {
        this.running = true; engineState.set('openvpn', 'Connected');
        return r;
      }
      if (word === 'auth') {
        this.running = true; engineState.set('openvpn', 'Needs auth');
        return r;
      }
      if (word === 'failed' || word === 'exited') {
        this.running = false; engineState.set('openvpn', 'Failed');
        throw new Error('OpenVPN session ' + word + (st.message ? ': ' + st.message : '') + ' — see the engine log for the daemon\'s own words.');
      }
      if (!word) { if (++blind >= 3) break; } else blind = 0;
      if (Date.now() >= deadline) break;
      await new Promise(res => setTimeout(res, this.statePollMs || 250));
    }
    return r;
  }
  async stop() {
    // BUILD 2048 (scan F-15d): the WgEngine pattern — a refused
    // stop keeps running=true, paints 'Failed', and rethrows
    // instead of painting Idle over a live session.
    engineState.set('openvpn', 'Stopping');
    try { await svc('ovpn.stop', { name: this.name }); }
    catch (e) { this.running = true; engineState.set('openvpn', 'Failed'); throw e; }
    this.running = false; engineState.set('openvpn', 'Idle');
  }
  async state() { return svc('ovpn.state', { name: this.name }); }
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
  constructor() { this.engine = 'lantern'; this.daemonRunning = false; this._daemonStartPromise = null; }
  async call(method, path, body) {
    const r = await svc('lantern.call', { method, path, body: body || null });
    if (r && typeof r === 'object' && 'status' in r && 'body' in r) {
      if (r.status >= 400) throw new Error('Lantern daemon HTTP ' + r.status);
      return typeof r.body === 'string' ? safeJson(r.body) : r.body;
    }
    return r;
  }
  /* ADVERSARIAL FIX (2048 review S-6): single-flight — the
   * connect tap and the status/servers refresh can call
   * startDaemon concurrently; without a memo both see
   * not-running and both issue lantern.start, and the second
   * call's refusal paints a spurious Failed on a healthy
   * daemon. Concurrent callers share ONE in-flight attempt;
   * the memo clears when it settles, so a later call verifies
   * (and may spawn) afresh. */
  async startDaemon() {
    // The memo is assigned synchronously in this body (before
    // any await), so concurrent callers in the same tick still
    // share the one attempt.
    if (this._daemonStartPromise) return this._daemonStartPromise;
    const p = this._startDaemonOnce();
    this._daemonStartPromise = p;
    const clear = () => { if (this._daemonStartPromise === p) this._daemonStartPromise = null; };
    p.then(clear, clear);
    return p;
  }
  async _startDaemonOnce() {
    // BUILD 2048 (item 2): ensure-spawn — the SERVICE is the only
    // authority on whether the daemon runs, so verify with
    // lantern.state EVERY time. The 2047 shell short-circuited on
    // this renderer-local daemonRunning flag: the daemon died on
    // its own (dirsecurity exit), nothing cleared the flag, and
    // every later connect went straight to lantern.call →
    // "daemon is not running", even across a service restart.
    // Running per the service → adopt and return; not running →
    // spawn, regardless of the local flag or the engine's state
    // word (Failed included).
    let st = null;
    try { st = await this.daemonState(); } catch { st = null; }
    if (st && st.running) { this.daemonRunning = true; return; }
    this.daemonRunning = false;
    // Full-VPN radiance: it owns its TUN (no SOCKS env, no
    // bridge). The service adds _LANTERND_CHILD=1 and owns the
    // lifecycle. BUILD 2047 (item 7) + BUILD 2048 (item 1): the
    // data dir is radiance's OWN default, %ProgramData%\Lantern,
    // whose path the main bridge now merely COMPUTES
    // (ember:prepareLanternData performs no filesystem writes —
    // a user-owned dir there is exactly what radiance's
    // dirsecurity rejects); preparation/ownership belongs to
    // the SYSTEM service inside lantern.start. A bridge failure
    // surfaces honestly — the daemon is never spawned against
    // an unprepared dir.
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
    // BUILD 2048 (scan F-15d): the WgEngine pattern — a refused
    // stop keeps running=true (and the strategy), paints
    // 'Failed', and rethrows instead of painting Idle over a
    // ciadpi that may still be serving the shared SOCKS port.
    try { await svc('proc.stop', { name: this.proc }); }
    catch (e) { this.running = true; engineState.set(this.engine, 'Failed'); throw e; }
    this.running = false; this.strategy = null; engineState.set(this.engine, 'Idle');
  }
  /* Adversarial fix (2047 review H2): a surviving ciadpi would
   * poison the next strategy in the DPI scan (its SOCKS still
   * answers on the shared port — a false pass — or proc.start
   * refuses "already running" — a false fail). stopVerified
   * polls the service's own proc.state until the process is
   * really gone and reports whether that was proven. */
  async stopVerified(timeoutMs = 6000) {
    // BUILD 2048 (scan F-15d): stop() itself now RETHROWS a
    // service refusal (honesty for direct callers); this
    // verifier's contract is a boolean verdict, so a refusal is
    // folded into the poll below — proc.state will still read
    // running and the verdict comes back false, as designed.
    try { await this.stop(); } catch { /* refused — the poll decides */ }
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
    // BUILD 2048 (scan F-15f): a present, non-placeholder panelUrl
    // was never actually PARSED here — status() could report
    // available:true for a URL no relay can be built from, and
    // makeProfiles() was the first parse (throwing there instead
    // of reporting here). Validate it now: unparseable, or no
    // hostname, is available:false with the reason.
    let panelHost = '';
    try { panelHost = new URL(d.panelUrl).hostname; } catch { panelHost = ''; }
    if (!panelHost) {
      return { enabled, available: false, locations: [],
        reason: 'RegionHop panel URL is not a usable URL (' + String(d.panelUrl) + ') — the relays cannot be addressed from it.' };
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
/* BUILD 2048E: the old host's sign-in polling cadence
 * (app/lib/ui/signin_dialog.dart: Timer.periodic 1 s) and the
 * core's own whole-sign-in bound (core/internal/service/
 * signin_flow.go: signInTimeout = 15 min), mirrored locally so
 * a poll timeout fails with the core's last words at the same
 * moment the core itself gives up. */
const MOZILLA_SIGNIN_POLL_MS = 1000;
const MOZILLA_SIGNIN_TIMEOUT_MS = 15 * 60 * 1000;
/* BUILD 2048J (L1): the contract's timeout classes (arman shell;
 * mozilla-flow-contract §1) — 10 s normal, 60 s slow, 150 s for
 * ping. api() applies the normal class when a caller names none;
 * prepare names the slow class; pingLocations the slowest. */
const MOZILLA_API_TIMEOUT_MS = 10000;
const MOZILLA_API_SLOW_TIMEOUT_MS = 60000;
const MOZILLA_PING_TIMEOUT_MS = 150000;
/* The registered success page of the Firefox for Android OAuth
 * client (core/internal/fxa/oauth.go browserRedirectURI;
 * app/lib/ui/browser_signin_page.dart _successPrefix): a
 * navigation/address under it carries code+state (or error).
 * BUILD 2048J (H1): the prefix carries the FULL client id — a
 * different client's success address is not our sign-in answer. */
const MOZILLA_SIGNIN_SUCCESS_PREFIX = 'https://accounts.firefox.com/oauth/success/a2270f727f45f648';
/* Parses a pasted Mozilla sign-in success address into the
 * {code, state, error} hand-back for POST /api/signin/{id}/
 * browser — the old host's WebView intercept, by hand. Anything
 * that is not that success address, or carries neither a code
 * nor an error, is null (refused). */
function parseMozillaSignInRedirect(text) {
  const s = String(text || '').trim();
  if (!s.startsWith(MOZILLA_SIGNIN_SUCCESS_PREFIX)) return null;
  let q;
  try { q = new URL(s).searchParams; } catch { return null; }
  const code = q.get('code') || '';
  const state = q.get('state') || '';
  const error = q.get('error') || '';
  if (!code && !error) return null;
  return { code, state, error };
}
/* One location's measured ping, normalised across the two API
 * shapes: GET /api/locations names the failure ping_error, the
 * ping answer names it error (app/lib/core/models_more.dart
 * Location). {ms:0, error:''} = not measured yet. */
function mozillaLocationPing(loc) {
  if (!loc) return { ms: 0, error: '' };
  return { ms: Number(loc.ping_ms) || 0, error: String(loc.ping_error || loc.error || '') };
}
/* The old host's display sort after a ping run (models_more.dart
 * sortedLocationsByPing): measured fastest-first, then
 * unmeasured, failed last; stable; display only. */
function sortMozillaLocationsByPing(locations) {
  const rank = l => { const p = mozillaLocationPing(l); return p.ms > 0 ? 0 : (p.error ? 2 : 1); };
  return (locations || []).map((l, i) => [l, i]).sort((a, b) => {
    const ra = rank(a[0]), rb = rank(b[0]);
    if (ra !== rb) return ra - rb;
    if (ra === 0) {
      const byPing = mozillaLocationPing(a[0]).ms - mozillaLocationPing(b[0]).ms;
      if (byPing !== 0) return byPing;
    }
    return a[1] - b[1];
  }).map(d => d[0]);
}
class MozillaController extends ProcEngine {
  constructor() { super('mozilla', ENGINE_CFG.mozilla);
    /* BUILD 2048 fix-round F: the dashboard base follows the
     * listen main's prepareMozillaData ACTUALLY settled on
     * (it bind-tests the configured port and moves it when
     * taken, like the old host's _moveApi) — the hard-coded
     * 10820 above is only the pre-prepare default. Set by
     * start() / ensureCoreRunning() from prep.listen. */
    this.dashboardBase = MOZILLA_DASHBOARD_BASE;
    /* ADVERSARIAL FIX (2048 review S-2): set once this session
     * has prepared a core (start() or ensureCoreRunning()) —
     * the marker that a running core's dashboard listen and
     * data dir are OURS and known, so start() may adopt it
     * instead of re-preparing under it. */
    this._corePreparedSession = false;
    /* BUILD 2048J (H3): sign-in single-flight + per-flow session
     * state. _signInFlow is the ONE in-flight mozillaSignInFlow
     * promise (a second tap joins it); _signInCtx is that flow's
     * own {id, cancelled, deleteSent} — the session id lives
     * here, never in a shared global a paste box can cross-answer
     * after the flow has settled. */
    this._signInFlow = null;
    this._signInCtx = null;
  }
  /* Record the prepared listen ('127.0.0.1:<port>') as the
   * dashboard base; a listen in any other shape leaves the
   * current base alone. */
  notePreparedListen(prep) {
    this._corePreparedSession = true;
    const listen = prep && prep.listen;
    if (typeof listen === 'string' && /^127\.0\.0\.1:\d+$/.test(listen)) {
      this.dashboardBase = 'http://' + listen;
    }
    return prep;
  }
  /* S-2 adoption: is the service-held core OUR already-prepared
   * core? True when this session prepared it (the sign-in flow
   * ran ensureCoreRunning, which prepared + spawned it), or
   * when its dashboard answers on the base we would use — a
   * core we can talk to on its prepared listen. A bare
   * proc.state 'running' with neither is not adopted: its
   * listen/data-dir are unknown to us, and the normal
   * prepare+spawn path (which surfaces the service's real
   * answer) owns that case. */
  async _adoptableRunningCore() {
    if (this._corePreparedSession) return true;
    try { await this.guardianStatus(); return true; } catch { /* session base silent — try the recorded listen below */ }
    /* MINI FIX ROUND (2048 review, S-2 residual): the session
     * base is only the DEFAULT listen. If a PREVIOUS session's
     * prepare moved the dashboard port, config.json records the
     * moved listen and the still-running (service-owned) core
     * answers THERE, while this session's dashboardBase reset
     * to 10820 and no prepare has run — the probe above can
     * never succeed, and falling through to prepare would make
     * its bind test see the recorded port taken BY OUR OWN CORE
     * and move the config to yet another port, desyncing every
     * dashboard call from the live core.
     * BUILD 2048 G5 (N2): adoption itself now lives in MAIN —
     * the renderer's dashboardBase routes nothing; main's
     * currentMozillaListen decides where net:httpLocal goes.
     * The adopt verb (ember:mozillaAdoptRecordedListen) reads
     * the recorded listen, probes it WITH the core's local
     * token in main, and re-aims main's base ONLY on success;
     * on failure main's base is unchanged. This side follows
     * the base main settled on, then confirms with its own
     * guardianStatus before calling the core ours. */
    if (window.ember && typeof window.ember.mozillaAdoptRecordedListen === 'function') {
      let res = null;
      try { res = await window.ember.mozillaAdoptRecordedListen(); } catch { res = null; }
      if (!res || !res.ok || typeof res.base !== 'string') return false;
      if (res.base === this.dashboardBase) return false; // already probed above
      this.dashboardBase = res.base;
      try { await this.guardianStatus(); return true; }
      catch { return false; }
    }
    /* Legacy fallback (no adopt verb in the bridge): the
     * pre-G5 read-and-probe path over ember:mozillaRecordedListen. */
    let recorded = null;
    try {
      if (window.ember && typeof window.ember.mozillaRecordedListen === 'function') {
        recorded = await window.ember.mozillaRecordedListen();
      }
    } catch { recorded = null; }
    if (typeof recorded !== 'string' || !/^127\.0\.0\.1:\d+$/.test(recorded)) return false;
    if ('http://' + recorded === this.dashboardBase) return false; // already probed above
    const prevBase = this.dashboardBase;
    this.dashboardBase = 'http://' + recorded;
    try { await this.guardianStatus(); return true; }
    catch { this.dashboardBase = prevBase; return false; }
  }
  /* The old host's spawn/stop shape (BUILD 2048 fix-round F;
   * app/lib/core/core_process.dart): the core is spawned with
   * a REAL stdin pipe — detachedWithStdio there, proc.start
   * stdin:true here — because the core's parent-death watch +
   * polite stop engage only when its stdin is a pipe
   * (core/internal/desktop/app.go watchParent / stdinIsPipe);
   * spawned with the null device (the pre-F shape) the watch
   * never armed. Stop mirrors the old host's stop(): close
   * stdin FIRST (the core exits politely and restores the
   * system proxy), then the service's grace/kill path runs. */
  mozillaSpawnOpts(opts) {
    return { ...(opts || {}), stdin: true, workDir: dirPath(this.cfg.folder) };
  }
  async stop() {
    /* BUILD 2048J (M4): stopping the engine cancels an in-flight
     * sign-in first (core session DELETE, poll stops) — a sign-in
     * must never outlive the core it is polling. */
    await this.cancelSignInFlow().catch(() => {});
    try { await svc('proc.close-stdin', { name: this.cfg.proc }); } catch { /* not running / no stdin — proc.stop below is the path */ }
    return super.stop();
  }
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
    /* ADVERSARIAL FIX (2048 review S-2): check proc.state FIRST
     * (mirroring ensureCoreRunning's guard). The reported flow:
     * sign-in starts the core via ensureCoreRunning; the user
     * then taps Connect, and the old start() re-prepared
     * unconditionally — the bind test saw the dashboard port
     * taken BY OUR OWN CORE, "moved" the config port, and every
     * dashboard call then aimed at a dead port while proc.start
     * refused "already running": a Failed paint with a healthy
     * core. A running, adoptable core is ADOPTED instead: no
     * prepare, no port move, no re-spawn — dashboardBase stays
     * the running core's prepared listen, and 'Connected' is
     * earned by the same proofs a fresh start runs (proc alive;
     * in TUN mode the bridge raised + up — Mozilla's only
     * proofs, per ENGINE_CFG). */
    const runningSt = await svc('proc.state', { name: ENGINE_CFG.mozilla.proc }).catch(() => null);
    if (runningSt && runningSt.running && await this._adoptableRunningCore()) {
      const proxyMode = captureProxyMode(opts);
      engineState.set(this.engine, 'Starting');
      this.tunRaised = false;
      try {
        if (!proxyMode) {
          this.tunRaised = true;
          await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
            socksPort: ENGINE_CFG.mozilla.socksPort, skip: [ENGINE_CFG.mozilla.exe] });
          await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
        }
      } catch (e) {
        try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
        this.tunRaised = false;
        this.running = false; engineState.set(this.engine, 'Failed');
        throw e;
      }
      this.running = true; engineState.set(this.engine, 'Connected');
      return;
    }
    if (!window.ember || typeof window.ember.prepareMozillaData !== 'function') {
      throw new Error('prepareMozillaData bridge unavailable — cannot prepare the Mozilla core data dir.');
    }
    const prep = await window.ember.prepareMozillaData();
    if (!prep || !prep.ok || !prep.dataDir) {
      throw new Error('Mozilla core data dir could not be prepared: ' + ((prep && prep.error) || 'unknown error'));
    }
    this.notePreparedListen(prep);
    this.cfg = { ...ENGINE_CFG.mozilla, args: ['-app', '-data-dir', prep.dataDir] };
    return super.start([], null, this.mozillaSpawnOpts(opts));
  }
  async api(method, path, body, timeoutMs, label) {
    if (!window.ember || typeof window.ember.httpLocal !== 'function') {
      throw new Error('httpLocal bridge unavailable — cannot reach the Mozilla core dashboard.');
    }
    /* L1: an unnamed timeout is the contract's normal class,
     * applied HERE per call — not a bridge-side global clamp. */
    const r = await window.ember.httpLocal(method, path, body,
      timeoutMs != null ? timeoutMs : MOZILLA_API_TIMEOUT_MS);
    if (!r || r.status === 0) throw new Error('Mozilla core dashboard unreachable (the core may not be running).');
    if (r.status === 401) {
      /* L3: the wording is per-call and the core's own words
       * lead — never a fixed "Prepare unavailable" for a
       * sign-in / ping / location failure. */
      const words = (r.json && (r.json.error || r.json.message)) || r.text || '';
      const e = new Error(words
        ? 'Mozilla core dashboard: ' + words
        : 'Mozilla core dashboard: dashboard login is set (401) — ' +
          (label || 'this core call') + ' is unavailable until you sign in on the core panel.');
      e.status = 401;
      throw e;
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
    try { return await this.api('POST', '/api/bootstrap/prepare', {}, MOZILLA_API_SLOW_TIMEOUT_MS, 'Prepare'); }
    catch (e) {
      if (e.status === 400 && donorSocks) {
        return await this.api('POST', '/api/bootstrap/prepare', { socks: donorSocks }, MOZILLA_API_SLOW_TIMEOUT_MS, 'Prepare');
      }
      throw e;
    }
  }
  async restartProxy() { return this.api('POST', '/api/proxy/restart', {}); }
  /* Pick a location (POST /api/location {country}). BUILD 2048J
   * (M5): the core restarts its proxy on a pick — when the engine
   * word is Connected that word was earned by the OLD location's
   * proofs, so it drops to Connecting and Connected must be
   * RE-EARNED by a fresh proof (proc alive + the dashboard
   * answering, Mozilla's proofs per ENGINE_CFG); a failed
   * re-proof paints Failed and surfaces, never a stale Connected
   * over an unproven proxy. When not Connected the pick is the
   * plain API call, exactly as before. */
  async setLocation(country) {
    const wasConnected = isConnectedWord(engineState.get(this.engine));
    const r = await this.api('POST', '/api/location', { country });
    if (!wasConnected) return r;
    engineState.set(this.engine, 'Connecting');
    try {
      const st = await svc('proc.state', { name: ENGINE_CFG.mozilla.proc }).catch(() => null);
      if (!st || !st.running) throw new Error('The Mozilla core stopped during the location change.');
      const status = await this.guardianStatus();
      /* BUILD 2048 G5 (M5+): the re-proof ALSO fails when the
       * status the core returns carries a failure word — both
       * fields are in the core's real StatusView
       * (core/internal/service/dashboard_api.go: top-level
       * connect_failure, proxy.wake_error; both omitempty, so
       * non-empty means the last connect/wake attempt failed).
       * A dashboard that merely ANSWERS while reporting its
       * proxy dead has not re-earned Connected. */
      const cf = (status && status.connect_failure) || '';
      const we = (status && status.proxy && status.proxy.wake_error) || '';
      if (cf || we) throw new Error('The Mozilla core reports the new location is not carrying traffic: ' + (cf || we));
    } catch (e) {
      engineState.set(this.engine, 'Failed');
      throw e;
    }
    engineState.set(this.engine, 'Connected');
    return r;
  }
  /* Accounts on the core (mozilla-flow-contract §5): GET
   * /api/accounts -> {accounts:[AccountView]}; signed-in <=>
   * at least one account exists. */
  async accounts() {
    const r = await this.api('GET', '/api/accounts');
    return (r && Array.isArray(r.accounts)) ? r.accounts : [];
  }
  /* Sign out (BUILD 2048G): the contract's account-delete IS
   * the sign-out surface — DELETE /api/accounts/{id} removes
   * the account (and its device registration) from the core.
   * Every signed-in account is removed; the count removed is
   * returned so the page can say what happened. With no
   * account on the core there is nothing to sign out of and
   * the call fails honestly instead of painting success. */
  async signOut() {
    const accts = await this.accounts();
    if (!accts.length) throw new Error('No Mozilla account is signed in on the core — nothing to sign out of.');
    let removed = 0;
    for (const a of accts) {
      if (!a || !a.id) continue;
      await this.api('DELETE', '/api/accounts/' + encodeURIComponent(a.id));
      removed++;
    }
    if (!removed) throw new Error('The core reported accounts without ids — sign-out could not target any of them.');
    /* BUILD 2048 G5 (L5): sign-out also clears the sign-in
     * view's session partition in main — the FxA cookies that
     * signed this account in must not outlive it. Best-effort:
     * the accounts are already removed core-side. */
    try {
      if (window.ember && typeof window.ember.mozillaClearSignInStorage === 'function') {
        await window.ember.mozillaClearSignInStorage();
      }
    } catch { /* best-effort */ }
    return removed;
  }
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
        return this.dashboardBase + (p.startsWith('/') ? p : '/' + p);
      } catch (e) {
        lastErr = e;
        const retryable = /not running|unreachable/i.test(String(e.message || e)) || e.status === 403;
        if (!retryable) throw e;
        await sleep(1000);
      }
    }
    throw lastErr || new Error('The core did not answer.');
  }
  /* ---------- BUILD 2048E: the in-app Mozilla flow (owner spec
   * 2026-11-30) — the old Flutter host's contract, NOT the core's
   * dashboard web panel. Sign-in: POST /api/signin {browser:true}
   * starts a browser sign-in (core/internal/service/dashboard_
   * api.go handleSignInStart -> signin_flow.go startBrowser); the
   * session waits at step need_browser with the FxA authorize URL
   * in auth_url (fxa.BrowserAuthURL — Mozilla's OWN site). The
   * user signs in there in the system browser; the APP verifies
   * by polling GET /api/signin/{id} at the old host's cadence
   * (signin_dialog.dart: Timer.periodic 1 s) until the core
   * reports a finished step; the core bounds the whole sign-in
   * at 15 min (signin_flow.go signInTimeout), which the poll
   * mirrors. A system browser cannot hand the OAuth code back
   * by itself — the old host's WebView intercepted the success
   * redirect (browser_signin_page.dart) and answered through
   * POST /api/signin/{id}/browser {code, state, error}; here the
   * same route is fed by parseMozillaSignInRedirect over the
   * success address the user pastes back into the app. Servers:
   * GET /api/locations; ping: POST /api/locations/ping {codes}
   * (the old host's core-API mechanism — core_api.dart
   * pingLocations, its slowest 150 s window); pick: POST
   * /api/location {country} (setLocation). ---------- */
  async signInStartBrowser() { return this.api('POST', '/api/signin', { browser: true }, undefined, 'Sign-in'); }
  async signInState(id) { return this.api('GET', '/api/signin/' + encodeURIComponent(id), undefined, undefined, 'Sign-in'); }
  async signInAnswerBrowser(id, result) {
    const body = { code: (result && result.code) || '', state: (result && result.state) || '' };
    if (result && result.error) body.error = result.error;
    return this.api('POST', '/api/signin/' + encodeURIComponent(id) + '/browser', body, undefined, 'Sign-in');
  }
  /* Answers a need_* step (email code / TOTP / unblock code /
   * CAPTCHA) with the value the user typed in-app:
   * POST /api/signin/{id} {value} (handleSignInAnswer; 409 when
   * the session is not waiting for an answer). */
  async signInAnswer(id, value) {
    return this.api('POST', '/api/signin/' + encodeURIComponent(id), { value }, undefined, 'Sign-in');
  }
  /* Cancels a sign-in session core-side (mozilla-flow-contract
   * §4: DELETE /api/signin/{id} -> {"cancelled": true}). BUILD
   * 2048J (M1): the contract's cancel, wired — main's
   * net:httpLocal allows DELETE for the sign-in session and
   * account routes only; this call uses the session route. */
  async signInCancel(id) {
    return this.api('DELETE', '/api/signin/' + encodeURIComponent(id), undefined, undefined, 'Sign-in');
  }
  /* The in-flight flow's core session id (H3) — per-flow state
   * for the page's paste hand-back; '' when no flow is running,
   * so a settled session can never be cross-answered. */
  activeSignInId() { return (this._signInCtx && this._signInCtx.id) || ''; }
  /* Best-effort core-side cancel of a flow context: exactly one
   * DELETE per flow (deleteSent), failures swallowed — the local
   * settle never depends on the core answering. */
  async _deleteSignInSession(ctx) {
    if (!ctx || !ctx.id || ctx.deleteSent) return;
    ctx.deleteSent = true;
    try { await this.signInCancel(ctx.id); } catch { /* best-effort */ }
  }
  /* BUILD 2048 G5 (N1): closes the sign-in VIEW in main —
   * the view's lifecycle belongs to the flow. Best-effort and
   * synchronous-safe: the bridge verb settles the view's
   * pending invoke as a user-close and closes the window.
   * Called on EVERY flow settle path (the _runSignInFlow
   * finally) and by cancelSignInFlow, so no outcome — success,
   * deadline, cancel, terminal failure — leaves a live
   * sign-in window behind. */
  /* BUILD 2048 (A-6): the close carries the FLOW's view id —
   * main no-ops a close whose id is not the current window's,
   * so a superseded flow's late settle can never close the
   * newer flow's window. With no id known (legacy bridge /
   * injected view stub) the close is sent without one and main
   * applies its legacy behaviour. */
  _closeSignInView(viewId) {
    try {
      if (window.ember && typeof window.ember.mozillaSignInViewClose === 'function') {
        const r = window.ember.mozillaSignInViewClose(viewId);
        if (r && typeof r.catch === 'function') r.catch(() => {});
      }
    } catch { /* best-effort */ }
  }
  /* Cancels the in-flight sign-in, if any (M1/M4): flags the
   * flow (its poll loop / prompt race settles it as cancelled
   * within a tick), closes the sign-in view (G5, N1) and
   * DELETEs the core session. Called by stop() and by the
   * page when it navigates away. */
  async cancelSignInFlow() {
    const ctx = this._signInCtx;
    this._closeSignInView(ctx ? ctx.viewId : undefined);
    if (!ctx) return;
    ctx.cancelled = true;
    await this._deleteSignInSession(ctx);
  }
  /* Races an answer prompt against the flow deadline and the
   * cancel flag (M2): an unanswered prompt at the deadline ends
   * the flow instead of overrunning it. */
  async _raceSignInPrompt(answerPrompt, state, remainingMs, ctx) {
    return await new Promise(resolve => {
      let done = false;
      const finish = v => {
        if (done) return;
        done = true;
        clearTimeout(timer); clearInterval(watch);
        resolve(v);
      };
      const timer = setTimeout(() => finish({ kind: 'timeout' }), Math.max(0, remainingMs));
      const watch = setInterval(() => { if (ctx.cancelled) finish({ kind: 'cancelled' }); }, 25);
      Promise.resolve().then(() => answerPrompt(state)).then(
        v => finish({ kind: 'value', value: v }),
        () => finish({ kind: 'value', value: null }));
    });
  }
  /* BUILD 2048 G5 (N5): the standalone pollSignIn() helper is
   * DELETED — it had zero callers and a divergent contract
   * (its own deadline/return shape, no view phase, no cancel,
   * no session DELETE). _runSignInFlow's poll loop below is
   * the one sign-in poll; do not re-add a second one. */
  /* The whole sign-in (mozilla-flow-contract-2026-11-30.md §2):
   * start the core if needed, ask it for the sign-in link, open
   * Mozilla's page in the APP-CONTROLLED sign-in view (G6: a
   * pure system browser can never hand the OAuth code back —
   * main's ember:mozillaSignInView intercepts the success
   * navigation), hand the intercepted {code, state, error} to
   * the core via signInAnswerBrowser, then verify in-app by
   * polling GET /api/signin/{id} at 1 s until a terminal step.
   * Intermediate need_* steps are answered in-app through
   * opts.answerPrompt(state) -> signInAnswer {value};
   * need_email_link is wait-only (keep polling). When no view
   * bridge exists, the fallback opens the page externally and
   * the paste hand-back (signInAnswerBrowser) remains available
   * to the page. Resolves with the core's finished view (step
   * done, account_id set); any other outcome throws the core's
   * own error/message verbatim. */
  /* Single-flight entry (H3): a second call while a flow is in
   * flight JOINS that flow — it never starts a second
   * POST /api/signin, never paints a false failure from a
   * shared session id, and never orphans a core session. */
  async mozillaSignInFlow(opts) {
    if (this._signInFlow) return this._signInFlow;
    const p = this._runSignInFlow(opts || {});
    this._signInFlow = p;
    try { return await p; }
    finally { if (this._signInFlow === p) this._signInFlow = null; }
  }
  async _runSignInFlow(o) {
    const intervalMs = o.intervalMs != null ? o.intervalMs : MOZILLA_SIGNIN_POLL_MS;
    const timeoutMs = o.timeoutMs != null ? o.timeoutMs : MOZILLA_SIGNIN_TIMEOUT_MS;
    /* B1: ONE shell-side deadline — the core's own 15-min bound
     * — starts NOW and covers BOTH the view phase and the poll
     * phase. The pre-fix flow awaited the view before its poll
     * loop (and its deadline) even existed, so a view that never
     * answered hung forever. */
    const deadline = Date.now() + timeoutMs;
    await this.ensureCoreRunning();
    /* M3 (G5): the flow pins the dashboard base it started
     * with; a listen change under a live flow fails it honestly
     * (below) instead of silently polling a dead port. The pin
     * is MAIN's actual current base — the renderer's
     * dashboardBase routes nothing (net:httpLocal goes where
     * main's currentMozillaListen points), so the pin is read
     * through the ember:mozillaCurrentBase getter and re-read
     * at every pin check. Without the getter (legacy bridge)
     * the renderer variable is the fallback.
     * BUILD 2048 (A-7): a getter FAILURE is not a fallback —
     * the pre-fix catch silently returned dashboardBase (a
     * value that routes nothing), so the pin compared against
     * a dead value and the honest-failure protection was
     * silently disabled for that iteration. Now a failed or
     * empty getter read fails the pin check itself with a
     * listen-unverifiable error; the flow's error paths DELETE
     * the core session exactly like a proven listen change. */
    const mainBaseGetter = (window.ember && typeof window.ember.mozillaCurrentBase === 'function')
      ? () => window.ember.mozillaCurrentBase() : null;
    const mainBaseNow = async () => {
      if (mainBaseGetter) {
        let b = null;
        try { b = await mainBaseGetter(); } catch { b = null; }
        if (typeof b === 'string' && b) return b;
        throw new Error('The Mozilla core dashboard listen could not be verified — main did not report its current base, so the sign-in was cancelled rather than polling an unverified port.');
      }
      return this.dashboardBase;
    };
    const pinnedBase = await mainBaseNow();
    const start = await this.signInStartBrowser();
    if (!start || !start.id) throw new Error('The core did not start a sign-in.');
    const ctx = { id: start.id, cancelled: false, deleteSent: false, viewId: null };
    this._signInCtx = ctx;
    const emit = s => { if (typeof o.onState === 'function') { try { o.onState(s); } catch { /* painter only */ } } };
    try {
      emit(start);
      let current = start;
      let last = current;
      const timeoutError = () => new Error('Mozilla sign-in was not verified in time — the core last said: ' +
        ((last && (last.error || last.message)) || (last && last.step) || 'no answer from the core'));
      /* B1: the view phase runs CONCURRENTLY with the poll — the
       * core session exists from POST /api/signin and the old
       * Flutter host polled from the start. The view's outcome
       * is consumed by the poll loop when it settles; the poll
       * reaching a terminal step first (e.g. the paste
       * hand-back answered the session) also ends the flow. */
      let viewSettled = false, viewResult = null, viewError = null, viewHandled = false;
      if (current.step === 'need_browser') {
        const url = current.auth_url;
        /* G5 (N4): a hand-off failure deletes the session —
         * a session the flow abandons must not linger core-side. */
        if (!url) { await this._deleteSignInSession(ctx); throw new Error(current.message || 'The core returned no sign-in link.'); }
        const openSignInView = o.openSignInView ||
          (window.ember && typeof window.ember.mozillaSignInView === 'function'
            ? u => window.ember.mozillaSignInView(u) : null);
        if (openSignInView) {
          Promise.resolve().then(() => openSignInView(url)).then(
            r => { viewSettled = true; viewResult = r; },
            e => { viewSettled = true; viewError = e; });
          /* BUILD 2048 (A-6): learn THIS flow's view id from
           * main while the view is open, so the flow's settle
           * close (finally, below) names its own window and can
           * never close a successor's. The settle result also
           * carries the id (adopted in the poll loop) as a
           * second source. A missing getter (legacy bridge /
           * injected stub) leaves the id unknown and the close
           * falls back to main's legacy no-id behaviour. */
          if (window.ember && typeof window.ember.mozillaSignInViewId === 'function') {
            try {
              const vid = await window.ember.mozillaSignInViewId();
              if (typeof vid === 'number') ctx.viewId = vid;
            } catch { /* id unknown — legacy close */ }
          }
        } else {
          const openExternal = o.openExternal ||
            (window.ember && typeof window.ember.openExternal === 'function'
              ? u => window.ember.openExternal(u) : null);
          /* G5-1 (confirmation re-review): the external-fallback open
           * failures DELETE the session before throwing, like every
           * other exit path — N4's leak class, fallback branch. */
          if (!openExternal) { await this._deleteSignInSession(ctx); throw new Error('No sign-in view or browser bridge available — cannot open Mozilla\'s sign-in page.'); }
          const opened = await openExternal(url);
          if (opened === false) { await this._deleteSignInSession(ctx); throw new Error('Mozilla\'s sign-in page could not be opened in your browser.'); }
          viewHandled = true; // external browser: the paste hand-back + poll own the wait
        }
      } else {
        viewHandled = true;
      }
      const ANSWER_STEPS = ['need_email_code', 'need_totp', 'need_unblock_code', 'need_captcha'];
      let promptedKey = null;
      /* G5 (M2 variant): the step instance an answer was
       * submitted for, and the one that already spent its
       * single wrong-code re-prompt. */
      let answeredKey = null;
      let repromptUsedKey = null;
      if (!(current.step === 'done' || current.step === 'failed' || current.step === 'cancelled')) {
        for (;;) {
          if (ctx.cancelled) {
            await this._deleteSignInSession(ctx);
            throw new Error('Mozilla sign-in cancelled.');
          }
          /* BUILD 2048 (A-7): an unverifiable pin fails the
           * flow with the getter's error AND deletes the core
           * session, exactly like a proven listen change. */
          let baseNow;
          try { baseNow = await mainBaseNow(); }
          catch (e) { await this._deleteSignInSession(ctx); throw e; }
          if (baseNow !== pinnedBase) {
            await this._deleteSignInSession(ctx);
            throw new Error('The Mozilla core dashboard listen changed during sign-in (was ' + pinnedBase +
              ', now ' + baseNow + ') — the sign-in was cancelled rather than polling a dead port.');
          }
          if (!viewHandled && viewSettled) {
            viewHandled = true;
            if (viewResult && typeof viewResult.viewId === 'number') ctx.viewId = viewResult.viewId;
            if (viewError) { await this._deleteSignInSession(ctx); throw viewError; }
            if (viewResult && viewResult.superseded) {
              /* G5 (N1): a NEWER sign-in invoke replaced this
               * flow's window. Neither a success nor a
               * user-close: hand the core session back (DELETE)
               * and say exactly what happened — never the false
               * "window was closed" cancel, never a success. */
              await this._deleteSignInSession(ctx);
              throw new Error('This sign-in was replaced by a newer sign-in window — the newer one owns the sign-in now.');
            }
            if (!viewResult) {
              /* The user closed the view with no success: the
               * contract's cancel path (M1) — DELETE the core
               * session and settle honestly. */
              await this._deleteSignInSession(ctx);
              throw new Error('The sign-in window was closed before Mozilla verified the sign-in.');
            }
            /* G5 (N4): a failed hand-off deletes the session
             * once before the flow fails. */
            try { await this.signInAnswerBrowser(ctx.id, viewResult); }
            catch (e) { await this._deleteSignInSession(ctx); throw e; }
          }
          if (Date.now() >= deadline) { await this._deleteSignInSession(ctx); throw timeoutError(); }
          try {
            last = await this.signInState(ctx.id);
            emit(last);
            if (last && (last.step === 'done' || last.step === 'failed' || last.step === 'cancelled')) { current = last; break; }
          } catch (e) {
            if (Date.now() >= deadline) { await this._deleteSignInSession(ctx); throw e; }
          }
          if (last && ANSWER_STEPS.includes(last.step)) {
            /* M2: prompt ONCE per step instance (step + the
             * core's updated stamp); a dismissal cancels the
             * flow honestly instead of re-asking every tick,
             * and the deadline races the open prompt.
             * G5 (M2 variant): a WRONG answer leaves the core
             * re-waiting on the SAME step — sometimes with the
             * stamp bumped (a fresh instance: the key changes
             * and the normal path re-prompts), sometimes with
             * the stamp UNCHANGED (the key never changes, and
             * prompt-once would strand the user with no way to
             * retry). So after an answer was submitted for a
             * step instance, exactly ONE re-prompt for that
             * persisting instance is allowed (repromptUsedKey);
             * a second wrong answer ends the prompts and the
             * deadline owns the flow from there. */
            const key = last.step + '|' + (last.updated || '');
            const askStep = async () => {
              const outcome = await this._raceSignInPrompt(o.answerPrompt, last, deadline - Date.now(), ctx);
              if (outcome.kind === 'timeout') { await this._deleteSignInSession(ctx); throw timeoutError(); }
              if (outcome.kind === 'cancelled') {
                await this._deleteSignInSession(ctx);
                throw new Error('Mozilla sign-in cancelled.');
              }
              const value = outcome.value;
              if (value == null || String(value).trim() === '') {
                await this._deleteSignInSession(ctx);
                throw new Error('Mozilla sign-in cancelled — the code prompt was dismissed.');
              }
              /* G5 (N4): a failed answer hand-off deletes the
               * session once before the flow fails. */
              try { await this.signInAnswer(ctx.id, value); }
              catch (e) { await this._deleteSignInSession(ctx); throw e; }
              answeredKey = key;
            };
            if (typeof o.answerPrompt === 'function' && key !== promptedKey) {
              promptedKey = key;
              repromptUsedKey = null;
              await askStep();
            } else if (typeof o.answerPrompt === 'function' && answeredKey === key && repromptUsedKey !== key) {
              repromptUsedKey = key;
              await askStep();
            }
          } else if (last) {
            promptedKey = null;
            answeredKey = null;
            repromptUsedKey = null;
          }
          if (Date.now() >= deadline) { await this._deleteSignInSession(ctx); throw timeoutError(); }
          await sleep(Math.max(0, Math.min(intervalMs, deadline - Date.now())));
        }
      }
      if (current.step !== 'done') {
        throw new Error(current.error || current.message ||
          (current.step === 'cancelled' ? 'Sign-in cancelled' : 'Mozilla sign-in did not complete (' + current.step + ').'));
      }
      return current;
    } finally {
      /* G5 (N1): EVERY settle path out of this flow — poll
       * success (incl. a need_email_link completed elsewhere),
       * deadline, cancel, terminal failure — closes the
       * sign-in view; the view never outlives its flow.
       * BUILD 2048 (A-6): the close names THIS flow's view id —
       * if a newer flow's window has replaced it, main no-ops
       * the close instead of killing the successor's window. */
      this._closeSignInView(ctx.viewId);
      if (this._signInCtx === ctx) this._signInCtx = null;
    }
  }
  /* The server/country list, in-app (core_api.dart locations):
   * {locations:[{code,name,city,server,recommended,ping_ms?,
   * ping_error?}], pinged_at}. */
  async locations() { return this.api('GET', '/api/locations'); }
  /* In-app ping via the core API (core_api.dart pingLocations —
   * the core measures the real delay through each location; the
   * answer can take up to two minutes, so the bridge is given
   * the old host's 150 s-class window, not its 30 s default). A
   * core refusal (e.g. 409) surfaces its own words via api(). */
  async pingLocations(codes) {
    return this.api('POST', '/api/locations/ping', { codes: codes || [] }, MOZILLA_PING_TIMEOUT_MS, 'Ping');
  }
  /* Start ONLY the core process (for the dashboard / sign-in),
   * without the connect flow's TUN + SOCKS proofs: sign-in must
   * stay reachable while the tunnel path is broken. Idempotent —
   * a core the service already holds is left alone. The full
   * connect (start()) remains the only path that earns
   * 'Connected'. */
  async ensureCoreRunning() {
    const st = await svc('proc.state', { name: ENGINE_CFG.mozilla.proc }).catch(() => null);
    if (st && st.running) {
      /* BUILD 2048J (H2): a running core is ADOPTED through the
       * same path start() uses (session base, then the recorded
       * listen) before any dashboard call — the pre-fix early
       * return left the base aimed at the session default, so
       * after an app restart with the core on a moved port the
       * sign-in called a dead 10820 and reported the FALSE
       * "core not running". A running core whose dashboard
       * answers nowhere is reported as exactly that — never as
       * "not running", and prepare is never run under it (its
       * bind test would move the live core's port, M3). */
      if (await this._adoptableRunningCore()) return;
      throw new Error('The Mozilla core is running, but its dashboard did not answer on the session or recorded listen — stop the Mozilla engine and try again.');
    }
    if (!window.ember || typeof window.ember.prepareMozillaData !== 'function') {
      throw new Error('prepareMozillaData bridge unavailable — cannot prepare the Mozilla core data dir.');
    }
    const prep = await window.ember.prepareMozillaData();
    if (!prep || !prep.ok || !prep.dataDir) {
      throw new Error('Mozilla core data dir could not be prepared: ' + ((prep && prep.error) || 'unknown error'));
    }
    this.notePreparedListen(prep);
    this.cfg = { ...ENGINE_CFG.mozilla, args: ['-app', '-data-dir', prep.dataDir] };
    const spawnOpts = this.mozillaSpawnOpts(null);
    await svc('proc.start', { name: this.cfg.proc, exe: exePath(this.cfg.folder, this.cfg.exe), args: this.cfg.args,
      stdin: spawnOpts.stdin, workDir: spawnOpts.workDir });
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

/* The one shared EmberWarp/MASQUE engine instance (scan F-9). */
const warpShared = new WarpEngine('emberwarp');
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
  // BUILD 2048 (scan F-9): ONE WarpEngine instance under BOTH
  // keys — emberwarp and masque are two faces of the same core
  // (the stored pick chooses aether/usque at connect time), and
  // two instances diverged: the idle face stuck at 'Connecting'
  // and could attempt a second proc.start against the live core.
  emberwarp: warpShared,
  masque: warpShared,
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
    /* ADVERSARIAL FIX (2048 review S-1): EmberWarp adoption was
     * stamping 'Connected' on TUN-up + SOCKS-answer alone — the
     * pre-2048 proofs, weaker than start()'s gate. Adoption now
     * earns the word with the SAME class of proof as start: a
     * real HTTPS fetch THROUGH the core's SOCKS must pass. A
     * failure throws → reconcile leaves the engine 'Idle' (the
     * Psiphon-adoption precedent: child left running, untouched;
     * the normal reconnect path owns recovery). WarpEngine is
     * the only controller family with pickCfg. */
    if (typeof c.pickCfg === 'function') {
      await fetchThroughSocksProof(c.cfg.socksPort, 'EmberWarp (adopted session)');
      /* MINI FIX ROUND (2048 review, EmberWarp adoption S-4
       * parity): the SOCKS fetch alone was enough here, but
       * start() in TUN mode additionally requires the direct
       * OS-routed fetch AFTER the bridge rises (the assembled
       * path proof). Adoption must hold the same bar: in TUN
       * mode the direct fetch must also pass before 'Connected'
       * (a failure throws → reconcile leaves the engine 'Idle',
       * as the other adoption proofs do). Proxy mode raised no
       * bridge, so it demands no direct fetch — the SOCKS proof
       * alone adopts, exactly as start()'s proxy path. */
      if (!captureProxyMode(opts)) {
        await directFetchProof('EmberWarp (adopted session, through the TUN)');
      }
    }
  }
  return true;
}
async function reconcile(opts) {
  const o = opts || {};
  /* BUILD 2048 (scan F-15a): several engines can be ProcEngines
   * over ONE service proc — v2ray and urnetwork are both
   * ProcEngine over ENGINE_CFG.v2ray (proc 'xray', SOCKS 10808),
   * so proveProcLive's proofs (proc + TUN + SOCKS) cannot tell
   * the faces apart: one live Xray session stamped BOTH pages
   * Connected, and the engineState listener then rewrote the
   * persisted selectedEngine to whichever face painted last.
   * Adoption now keys to the engine the session BELONGS to:
   * opts.sessionEngine (app.js passes the persisted/selected
   * engine — the one whose connect started the session) when it
   * is one of the proc's faces, else the proc's first face. The
   * unselected face is skipped entirely and stays 'Idle'. */
  const procFaces = {};
  for (const c of Object.values(controllers)) {
    if (c instanceof ProcEngine && c.cfg && c.cfg.proc) {
      const arr = procFaces[c.cfg.proc] = procFaces[c.cfg.proc] || [];
      if (!arr.includes(c.engine)) arr.push(c.engine);
    }
  }
  const procOwner = {};
  for (const [proc, faces] of Object.entries(procFaces)) {
    if (faces.length > 1) procOwner[proc] = faces.includes(o.sessionEngine) ? o.sessionEngine : faces[0];
  }
  const seen = new Set();
  for (const c of Object.values(controllers)) {
    if (!(c instanceof ProcEngine) || c.running) continue;
    if (seen.has(c)) continue; // scan F-9: the shared WarpEngine sits under two keys — prove it once
    seen.add(c);
    try {
      if (typeof c.pickCfg === 'function') c.cfg = c.pickCfg(); // WarpEngine: connect-time pick
      if (c.cfg && procOwner[c.cfg.proc] && procOwner[c.cfg.proc] !== c.engine) continue; // F-15a: not this session's face
      if (await proveProcLive(c, o)) {
        c.running = true; engineState.set(c.engine, 'Connected');
        if (Array.isArray(c.faceEngines)) for (const f of c.faceEngines) if (f !== c.engine) engineState.set(f, 'Connected');
      }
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
  // OpenVPN (BUILD 2048, scan F-15c): adopt a service-held
  // session on app restart. The service owns the daemon across
  // shell restarts; without adoption the engine read 'Idle'
  // while a session was live, and a connect tap issued a second
  // ovpn.start against it (the service refuses those as "already
  // active"). Adoption mirrors the session's own state; only a
  // proven connected state earns 'Connected'.
  try {
    const ovpn = controllers.openvpn;
    if (ovpn && !ovpn.running) {
      const st = await ovpn.state();
      const word = st && typeof st.state === 'string' ? st.state : '';
      if (st && (st.connected === true || isConnectedWord(word))) {
        ovpn.running = true; engineState.set('openvpn', 'Connected');
      } else if (word === 'auth') {
        ovpn.running = true; engineState.set('openvpn', 'Needs auth');
      } else if (word === 'starting' || word === 'connecting') {
        ovpn.running = true; engineState.set('openvpn', 'Connecting');
      }
    }
  } catch { /* no state answer — nothing to adopt */ }
  // WireGuard tunnels, per name. ADVERSARIAL FIX (2048 review
  // S-1): a 'running' wg.state is NOT proof — it is the same
  // service word WgEngine.start's gate already distrusts.
  // Adoption earns 'Connected' with the SAME proof as start:
  // a real direct HTTPS fetch (OS-routed, so its egress is the
  // tunnel) must pass first. On failure the tunnel is left
  // running and untouched, the engine stays 'Idle', and the
  // normal reconnect path owns recovery.
  const wgTargets = [{ engine: controllers.wireguard, names: (o.wgProfileNames || []).map(sanitizeWgName) },
                     { engine: controllers.warp.wg, names: ['warp'] }];
  for (const t of wgTargets) {
    if (!t.engine || t.engine.running) continue;
    for (const name of t.names) {
      try {
        const st = await svc('wg.state', { name });
        if (st && (st.running === true || /^running$/i.test(String(st.state || '')))) {
          await directFetchProof(t.engine.engine + ' (adopted session)');
          t.engine.activeName = name; t.engine.running = true;
          engineState.set(t.engine.engine, 'Connected');
          break;
        }
      } catch { /* unknown name / driver error / fetch unproven — not adopted */ }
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
      // BUILD 2048 (item 2): LanternEngine is not a ProcEngine
      // (no cfg.proc), so the loop below never sees lanternd's
      // exit — handle it explicitly: the local daemonRunning
      // flag clears, and a daemon that died mid-session paints
      // the engine Failed instead of leaving a stale Connected.
      if (ev.data && ev.data.name === 'lanternd' && controllers.lantern) {
        const word = String(engineState.get('lantern') || '').trim().toLowerCase();
        controllers.lantern.daemonRunning = false;
        if (word === 'connected' || word === 'connecting') engineState.set('lantern', 'Failed');
      }
      const seenExit = new Set();
      for (const [name, c] of Object.entries(controllers)) {
        if (!c || seenExit.has(c)) continue; // scan F-9: the shared WarpEngine sits under two keys — handle it once
        seenExit.add(c);
        if (c.cfg && ev.data && ev.data.name === c.cfg.proc && c.running) {
          c.running = false;
          const word = ev.data.code === 0 ? 'Idle' : 'Failed';
          engineState.set(name, word);
          if (Array.isArray(c.faceEngines)) for (const f of c.faceEngines) if (f !== name) engineState.set(f, word);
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
window.EmberControllers = { controllers, engineState, wireServiceEvents, ENGINE_CFG, parseStage, parseAetherStage, masqueScanDeadlineMs, isConnectedWord, sanitizeWgName, reconcile, captureProxyMode, exePath, dirPath, warpConfigFromProfile, feedConfig, waitProcRunning, waitSocksAnswer, waitWgRunning, waitTunUp, buildPsiphonConfig, parsePsiphonNotice, PSIPHON_MLM,
  /* BUILD 2048E: the in-app Mozilla flow's pure helpers +
   * contract constants (see MozillaController's 2048E block). */
  MOZILLA_SIGNIN_POLL_MS, MOZILLA_SIGNIN_TIMEOUT_MS, MOZILLA_API_TIMEOUT_MS, MOZILLA_API_SLOW_TIMEOUT_MS, MOZILLA_PING_TIMEOUT_MS, parseMozillaSignInRedirect, mozillaLocationPing, sortMozillaLocationsByPing,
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
