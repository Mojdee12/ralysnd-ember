(function(){
'use strict';
/* Engine controllers — renderer side. Engine semantics mirror the Dart
 * backends in win-work/app/lib (xray/psiphon/openvpn/warp/lantern platform
 * _windows.dart); process + TUN ownership belongs to the Ember host —
 * this app's own elevated main process (BUILD 2050: the Go service and
 * its named pipe are retired) — reached through window.ember.call
 * (in-process svc:call IPC, the pipe verbs' names/shapes unchanged).
 * The host is the single source of truth: no fake connected states.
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

/* BUILD 2050 (spec §2.4, D2): telemetry timers run through
 * mvEvery (renderer/mv-every.js — visibility-paused, with a
 * catch-up tick on return). The fallback keeps the plain
 * cadence when the helper was not loaded (stub harnesses load
 * this file standalone). Proof loops never use this — they are
 * deadline-bounded proof machinery, not telemetry. */
function telemetryEvery(fn, ms) {
  if (typeof window !== 'undefined' && typeof window.mvEvery === 'function') return window.mvEvery(fn, ms);
  const id = setInterval(fn, ms);
  return { stop() { clearInterval(id); } };
}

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
  [/wireguard tunnel validated/i, 'validate'],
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
/* BUILD 2049 (Item 3, delta2049-aether D7): the Kotlin parser's
 * auxiliaries (AetherCore.kt AetherStageParser), ported: the
 * data-plane retry lines (scan-cycle advance signal before
 * CONNECTED; readiness demotion after it), the data-plane proof
 * lines, the identity-refusal lines (build 2116 B5-3), the
 * probe-failure reason counter, and the foreign-SOCKS guard's
 * address extraction. */
const AETHER_DATA_PLANE_RETRY_RES = [
  /found no data-plane endpoint.*trying next profile/i,
  /no usable masque gateway found/i,
  /no usable.*endpoint found/i,
];
function isAetherDataPlaneRetry(line) {
  const l = String(line || '');
  return AETHER_DATA_PLANE_RETRY_RES.some(re => re.test(l));
}
const AETHER_DATA_PLANE_PROOF_RES = [
  /masque tunnel validated/i,
  /wireguard tunnel validated/i,
  /cached (gateway|endpoint) .* still works/i,
];
function isAetherDataPlaneProof(line) {
  const l = String(line || '');
  return AETHER_DATA_PLANE_PROOF_RES.some(re => re.test(l));
}
const AETHER_IDENTITY_REFUSAL_RES = [
  /CERTIFICATE_AND_PRIVATE_KEY_MISMATCH/,
  /refused identity/i,
  /identity needs a certificate/i,
];
function isAetherIdentityRefusal(line) {
  const l = String(line || '');
  return AETHER_IDENTITY_REFUSAL_RES.some(re => re.test(l));
}
function aetherProbeFailureReason(line) {
  const m = /\b(?:h2 )?probe \S+ -> (.+)$/i.exec(String(line || ''));
  return m ? m[1].trim() : null;
}
function aetherSocksAddress(line) {
  const m = /socks5 (?:server )?listening on (\S+)/i.exec(String(line || ''));
  return m ? m[1] : null;
}
/* BUILD 2049 (Item 4, D-7): the shared connect-generation token
 * (Psiphon's S-3 pattern, generalised). start/stop both bump;
 * a connect captures its generation and re-checks it at every
 * await checkpoint — a superseded connect aborts as CANCELLED
 * (word → Idle, no dialog), never as a failure and never by
 * stamping Connected over a newer user intent. */
function connectCancelledError(label) {
  const e = new Error(label + ' connect cancelled (a newer start or a stop superseded it).');
  e.cancelled = true;
  return e;
}
class ConnectGeneration {
  constructor() { this.gen = 0; }
  bump() { return ++this.gen; }
  capture() { return this.gen; }
  stale(gen) { return gen !== this.gen; }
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
/* BUILD 2052 (W1b): the scan modes src2 offers (AetherOptions
 * scan: turbo|balanced|thorough|stealth|ironclad, default
 * turbo) — the mode is the SHELL's choice to make and persist;
 * until now Windows hard-coded 'turbo' at connect and the
 * owner's standing input ("EmberWarp ground truth = src2
 * INCLUDING its endpoint scan") was unmet. */
const AETHER_SCAN_MODES = ['turbo', 'balanced', 'thorough', 'stealth', 'ironclad'];
/* One probed candidate from the core's own output
 * (AetherStageParser's "candidate ok" rule, with its capture):
 * the reachable set the scan actually found, as host:port. */
function aetherCandidateFromLine(line) {
  const m = /candidate ok (\S+):(\d+)/i.exec(String(line || ''));
  return m ? m[1] + ':' + m[2] : null;
}
/* BUILD 2053 (A3): the registration ladder's budgets, rebuilt
 * from the CORE's own retry envelope. One rung performs an ECH
 * fetch (when the rung has one) plus a devices-API
 * registration that the aether core retries INTERNALLY: each
 * core-side attempt waits up to 20 s for
 * api.devices.cloudflare.com and the core retries up to 4
 * times (the owner's 2052 log, service__6.log 21:24:52Z:
 * "registration retry 1/4 … did not answer within 20s"). The
 * old 35 s rung budget (Android's shell number, AetherCore.kt
 * runRegisterAttempt) could not contain even TWO core
 * attempts — on the owner's PC the ech-tcp rung was killed
 * mid-retry and the ladder advanced past a rung that was
 * still working. A rung must therefore hold ≥ 2 full API
 * attempts (2 × 20 s = 40 s) PLUS the ECH fetch (the owner's
 * ech-udp fetch took ~12 s to fail) plus spawn/poll slack:
 * 40 s + 20 s headroom = 60 s per rung. The TOTAL is the
 * honest sum of the ladder: 6 rungs × 60 s = 360 s — the old
 * 180 s total could never have held six honest rungs. */
const AETHER_REGISTER_RUNG_BUDGET_MS = 60000;
const AETHER_REGISTER_BUDGET_MS = 360000;
/* BUILD 2052 (W1): the cannot-start exit class. A child that
 * dies with one of these NTSTATUS codes never executed user
 * code — the loader refused it (a missing DLL, a bad image, a
 * missing entry point). On the owner's PC aether.exe exited
 * 0xC0000135 (STATUS_DLL_NOT_FOUND) in ~25 ms on EVERY ladder
 * rung because the packaged binary imports libstdc++-6.dll,
 * which was not shipped beside it; the shell then blamed the
 * network ("registration ladder exhausted"). The class is
 * detected ONCE, here: any ladder that sees it aborts
 * immediately and the error names the real cause. */
const CANNOT_START_EXITS = {
  0xC0000135: 'STATUS_DLL_NOT_FOUND — a DLL the binary needs is missing on this machine',
  0xC0000139: 'STATUS_ENTRYPOINT_NOT_FOUND — a DLL the binary needs is missing or too old on this machine',
  0xC0000142: 'STATUS_DLL_INIT_FAILED — a DLL the binary needs failed to initialise on this machine',
  0xC000007B: 'STATUS_INVALID_IMAGE_FORMAT — the binary or a DLL it needs does not match this machine',
};
function cannotStartVerdict(exitCode) {
  if (exitCode === null || exitCode === undefined) return null;
  const u = Number(exitCode) >>> 0;
  const why = CANNOT_START_EXITS[u];
  if (!why) return null;
  return { code: u, hex: '0x' + u.toString(16).toUpperCase().padStart(8, '0'), why };
}
function cannotStartError(label, exitCode) {
  const v = cannotStartVerdict(exitCode);
  const e = new Error(label + ' could not start on this machine (' + (v ? v.why : 'exit ' + exitCode) + '). ' +
    'This is an installation problem, not a network problem — reinstalling the app restores the missing file.');
  e.cannotStart = true;
  if (v) e.exitHex = v.hex;
  return e;
}
/* A cannot-start code buried in another wait's error message
 * ("process exited during start (code 3221225781)"). */
function cannotStartFromMessage(err) {
  const m = /code (\d{6,})/.exec(String((err && err.message) || err || ''));
  if (!m) return null;
  return cannotStartVerdict(Number(m[1]));
}
/* BUILD 2049 (Item 3, D8): the semi-python ClientHello env set
 * (AetherCore.kt AetherTls.SEMI_PYTHON, verbatim) — PattNG's
 * handshake for filters that pass Python's ClientHello and drop
 * Chrome's. CHROME (the default) sets nothing. */
const AETHER_TLS_SEMI_PYTHON_ENV = {
  AETHER_TLS_CIPHERS: 'ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:' +
    'ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:' +
    'ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305:' +
    'ECDHE-ECDSA-AES256-SHA:ECDHE-RSA-AES256-SHA:ECDHE-ECDSA-AES128-SHA256:ECDHE-RSA-AES128-SHA256',
  AETHER_TLS13_CIPHERS: 'TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256',
  AETHER_TLS_GROUPS: 'X25519MLKEM768:X25519:P-256:P-384:P-521',
  AETHER_TLS_SIGALGS: 'mldsa65:mldsa87:mldsa44:ecdsa_secp256r1_sha256:ecdsa_secp384r1_sha384:' +
    'ecdsa_secp521r1_sha512:ed25519:rsa_pss_rsae_sha256:rsa_pss_rsae_sha384:rsa_pss_rsae_sha512:' +
    'rsa_pkcs1_sha256:rsa_pkcs1_sha384:rsa_pkcs1_sha512',
  AETHER_DISABLE_GREASE: '1',
  AETHER_DISABLE_OCSP_STAPLING: '1',
  AETHER_DISABLE_SCT: '1',
  AETHER_DISABLE_EXTENSION_PERMUTATION: '1',
};
/* BUILD 2049 (Item 3, D1): the MASQUE carrier ladder
 * (AetherCore.kt MasqueRung, verbatim order + shape): H3 → H2 →
 * H2+fragment → H2+semi-python+fragment → H2+semi-python+
 * tlshello (through the local Xray exit, AETHER_UPSTREAM). The
 * remembered rung for this network goes first (ladder()). */
const MASQUE_RUNGS = [
  { key: 'h3', transport: 'h3', fragment: false, label: 'HTTP/3' },
  { key: 'h2', transport: 'h2', fragment: false, label: 'HTTP/2' },
  { key: 'h2frag', transport: 'h2', fragment: true, label: 'HTTP/2 + fragment' },
  { key: 'h2semipy', transport: 'h2', fragment: true, label: 'HTTP/2 + semi-python + fragment', tls: 'semi-python' },
  { key: 'h2tlshello', transport: 'h2', fragment: false, label: 'HTTP/2 + semi-python + tlshello', tls: 'semi-python', tlsHelloExit: true },
];
function masqueLadder(rememberedKey) {
  const first = MASQUE_RUNGS.find(r => r.key === rememberedKey) || null;
  return [first, ...MASQUE_RUNGS].filter((r, i, a) => r && a.indexOf(r) === i);
}
/* BUILD 2049 (Item 3, D3): the registration ladder
 * (AetherCore.kt rungs, verbatim): ech-udp → ech-doh → ech-tcp
 * → plain → semipy → tlshello, the remembered rung first. */
const AETHER_REGISTER_RUNGS = [
  { key: 'ech-udp', ech: 'udp://1.1.1.1' },
  { key: 'ech-doh', ech: 'https://1.1.1.1/dns-query' },
  { key: 'ech-tcp', ech: 'tcp://8.8.8.8' },
  { key: 'plain', ech: null },
  { key: 'semipy', ech: null, tls: 'semi-python', fragment: true },
  { key: 'tlshello', ech: null, tls: 'semi-python', tlsHello: true },
];
/* BUILD 2053 (A3): the per-network DEAD-rung memory's store
 * key — rungs that exhausted their budget (timeout class) on
 * this network, as { rungKey: epochMs }. Deprioritised, never
 * excluded: a dead rung is still tried, last, and a later
 * success removes it from the set. */
const AETHER_REGISTER_DEAD_KEY = 'aetherRegisterDead:';
/* BUILD 2053 fix round (W3): the dead-rung memory's TTL —
 * entries older than this are ignored and cleaned on read,
 * so deprioritisation is never permanent. 24 h: a rung dead
 * on this network stays deprioritised for the rest of the
 * day's connects, and is retried at full order tomorrow. */
const AETHER_REGISTER_DEAD_TTL_MS = 24 * 60 * 60 * 1000;
function aetherRegisterLadder(rememberedKey, deadKeys) {
  const dead = new Set(Array.isArray(deadKeys) ? deadKeys : []);
  const winner = AETHER_REGISTER_RUNGS.find(r => r.key === rememberedKey) || null;
  /* No dead memory on this network: the canonical order,
   * exactly as before (remembered winner first, then
   * AETHER_REGISTER_RUNGS order) — first-run behaviour on an
   * unknown network is unchanged. */
  if (!dead.size) {
    return [winner, ...AETHER_REGISTER_RUNGS].filter((r, i, a) => r && a.indexOf(r) === i);
  }
  /* BUILD 2053 (A3): with dead rungs remembered, the order is
   * [remembered winner, plain, …remaining live rungs in
   * canonical order, …dead rungs last in canonical order].
   * 'plain' rides second because it is the rung class that
   * needs no ECH fetch at all — on a network whose ECH paths
   * are being killed it is the most likely survivor, and it
   * is the rung that actually registered on the owner's PC.
   * A rung that is itself dead (plain included) goes to the
   * tail with the other dead rungs. */
  const head = [];
  if (winner) head.push(winner);
  const plain = AETHER_REGISTER_RUNGS.find(r => r.key === 'plain') || null;
  if (plain && plain !== winner && !dead.has(plain.key)) head.push(plain);
  const live = AETHER_REGISTER_RUNGS.filter(r => !head.includes(r) && !dead.has(r.key));
  const tail = AETHER_REGISTER_RUNGS.filter(r => !head.includes(r) && dead.has(r.key));
  return [...head, ...live, ...tail];
}
/* BUILD 2049 (Item 3, D4): Android's strict identity validation
 * (AetherCore.kt identityValid, build 2116 B5-3) as a PURE
 * function over the tunnel-masque.toml CONTENTS: a device_id
 * line, a COMPLETE certificate block and a COMPLETE private-key
 * block (the key_pem line plus its END marker). Anything less
 * is not an identity. */
function aetherIdentityValid(masqueText) {
  const text = String(masqueText || '');
  if (!text) return false;
  return /^device_id = "\S+"/m.test(text) &&
    text.includes('-----BEGIN CERTIFICATE-----') &&
    text.includes('-----END CERTIFICATE-----') &&
    /^key_pem = /m.test(text) &&
    text.includes('PRIVATE KEY-----') &&
    text.includes('-----END');
}
/* BUILD 2049 (Item 3, D6): the data probe's shape (AetherCore.kt
 * dataProbe / CfDataProbe numbers): four validated transfers
 * through the core's SOCKS — HTTP 204, HTTPS 204, a download of
 * EXACTLY 65 536 bytes (the length is the check), and a 16 384-
 * byte upload the far end echoes back — each with more than one
 * independent endpoint, one 45 s ceiling for all four. Runs over
 * the speedTest bridge (extended in main.js to carry method /
 * body / status / response text). Returns {ok, detail} and
 * never throws for a network failure. */
const AETHER_PROBE_DOWN_BYTES = 65536;
const AETHER_PROBE_UP_BYTES = 16384;
const AETHER_PROBE_TOTAL_MS = 45000;
const AETHER_PROBE_HTTP204_URLS = ['http://www.gstatic.com/generate_204', 'http://connectivitycheck.gstatic.com/generate_204'];
const AETHER_PROBE_HTTPS204_URLS = ['https://www.gstatic.com/generate_204', 'https://www.google.com/generate_204'];
const AETHER_PROBE_DOWNLOAD_URLS = ['https://httpbin.org/bytes/65536', 'https://nghttp2.org/httpbin/bytes/65536', 'https://speed.cloudflare.com/__down?bytes=65536'];
const AETHER_PROBE_ECHO_URLS = ['https://httpbin.org/post', 'https://postman-echo.com/post', 'https://nghttp2.org/httpbin/post'];
async function aetherProbeRequest(socksPort, opts) {
  if (!window.ember) return { ok: false, error: 'probe bridge unavailable' };
  // The dedicated probe bridge (main.js net:aetherProbe) carries
  // method/body/status/response-text; the speedTest bridge is
  // the fallback for an older main (its {ok, bytes} shape can
  // satisfy the byte checks but not the status/echo/trace
  // checks — those then honestly fail or stay silent).
  const bridge = typeof window.ember.aetherProbe === 'function' ? window.ember.aetherProbe
    : (typeof window.ember.speedTest === 'function' ? window.ember.speedTest : null);
  if (!bridge) return { ok: false, error: 'probe bridge unavailable' };
  return bridge({ socksPort, ...opts })
    .catch(e => ({ ok: false, error: String(e.message || e) }));
}
async function aetherDataProbe(socksPort) {
  const deadline = Date.now() + AETHER_PROBE_TOTAL_MS;
  let lastErr = '';
  const note = r => { if (r && r.error) lastErr = String(r.error); };
  const fail = reason => ({ ok: false, detail: lastErr ? reason + ' [' + lastErr + ']' : reason });
  const try204 = async urls => {
    for (const url of urls) {
      if (Date.now() > deadline) return false;
      const r = await aetherProbeRequest(socksPort, { url });
      note(r);
      if (r && r.ok && r.status === 204) return true;
    }
    return false;
  };
  if (!await try204(AETHER_PROBE_HTTP204_URLS)) return fail('http204=no');
  if (!await try204(AETHER_PROBE_HTTPS204_URLS)) return fail('https204=no');
  let down = 0;
  for (const url of AETHER_PROBE_DOWNLOAD_URLS) {
    if (Date.now() > deadline) break;
    const r = await aetherProbeRequest(socksPort, { url });
    note(r);
    if (r && r.ok && r.status === 200 && Number(r.bytes) === AETHER_PROBE_DOWN_BYTES) { down = Number(r.bytes); break; }
  }
  if (down !== AETHER_PROBE_DOWN_BYTES) return fail('down=' + down);
  const payload = 'ember-transfer-check:' + 'x'.repeat(AETHER_PROBE_UP_BYTES - 21);
  let echoed = false;
  for (const url of AETHER_PROBE_ECHO_URLS) {
    if (Date.now() > deadline) break;
    const r = await aetherProbeRequest(socksPort, { url, method: 'POST', body: payload, wantBody: true });
    note(r);
    if (r && r.ok && r.status === 200 && typeof r.text === 'string' && r.text.includes(payload)) { echoed = true; break; }
  }
  if (!echoed) return fail('up=0');
  return { ok: true, detail: 'http=204 https=204 down=' + down + ' up=' + AETHER_PROBE_UP_BYTES };
}
/* BUILD 2049 (Item 3, D6): the Cloudflare trace verdict
 * (AetherCore.kt warpProofOutcome): 'verified' when a trace
 * says warp=on/plus, 'off' when a trace ANSWERED warp=off (the
 * exit is proven not to be WARP — fatal), 'silent' when no
 * trace lands inside the budget (says nothing about the tunnel
 * the data probe just carried). Budget 30 s native; the
 * per-attempt cadence is bounded by opts for the stub tests. */
async function aetherTraceVerdict(socksPort, opts) {
  const o = opts || {};
  const budget = o.budgetMs != null ? o.budgetMs : 30000;
  const pause = o.pauseMs != null ? o.pauseMs : 2000;
  const deadline = Date.now() + budget;
  let sawOff = false;
  for (;;) {
    const r = await aetherProbeRequest(socksPort, { url: 'https://www.cloudflare.com/cdn-cgi/trace', wantBody: true });
    const text = (r && typeof r.text === 'string') ? r.text : '';
    const m = /(?:^|\n)warp=(on|plus|off)\b/.exec(text);
    if (m) {
      if (m[1] === 'on' || m[1] === 'plus') return 'verified';
      sawOff = true;
    }
    if (Date.now() >= deadline) break;
    await sleep(Math.min(pause, Math.max(0, deadline - Date.now())));
    if (Date.now() >= deadline) break;
  }
  return sawOff ? 'off' : 'silent';
}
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
    /* BUILD 2049 (Item 2, delta2049-warp D6): the proof error is
     * TAGGED at its throw site — a re-mint may key on a PROOF
     * failure only, never on a wg.start refusal or a state-wait
     * timeout (a tunnel that never came up proves nothing about
     * the identity). WgEngine.start propagates the tag. */
    const e = new Error(label + ' tunnel reported running, but a real HTTPS fetch through it failed: ' +
      ((r && r.error) || 'unknown error'));
    e.proofFailed = true;
    throw e;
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
  constructor(engine, cfg) { this.engine = engine; this.cfg = cfg; this.running = false; this.tunRaised = false;
    /* BUILD 2049 (Item 4, D-7/D-8): the shared connect
     * generation + single-flight connect entry. _connectFlight
     * is the ONE in-flight start attempt — a second start()
     * caller (funnel or page) JOINS it instead of issuing a
     * competing proc.start the service would refuse. */
    this._gen = new ConnectGeneration();
    this._connectFlight = null;
  }
  /* D-8: single-flight wrapper around start(). The flight is
   * registered synchronously (before the first await), so
   * same-tick callers share it; it clears when the attempt
   * settles, so a later call starts afresh. */
  start(extraArgs, configText, opts) {
    if (this._connectFlight) return this._connectFlight;
    const p = this._startImpl(extraArgs, configText, opts);
    this._connectFlight = p;
    const clear = () => { if (this._connectFlight === p) this._connectFlight = null; };
    p.then(clear, clear);
    return p;
  }
  /* start(extraArgs, configText, opts): when configText is given the proc is
   * started with stdin:true and the text is fed via proc.write +
   * proc.close-stdin; without it, no stdin key is sent at all.
   * Capture mode (FIX-ROUND4): in Proxy mode (captureProxyMode —
   * opts.proxyMode, else settings.tunMode === false) the TUN
   * bridge is NOT raised: no tun.start, no waitTunUp; 'Connected'
   * is earned by proc.state running plus, when verifySocks, the
   * SOCKS proof alone. The TUN path below is otherwise unchanged. */
  async _startImpl(extraArgs, configText, opts) {
    const gen = this._gen.bump();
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
    if (this._gen.stale(gen)) {
      // D-7: superseded while the spawn was in flight — tear
      // down what this attempt started and settle as cancelled.
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false; engineState.set(this.engine, 'Idle');
      throw connectCancelledError(this.engine);
    }
    if (params.stdin && configText !== undefined && configText !== null) await feedConfig(this.cfg.proc, configText);
    try {
      await waitProcRunning(this.cfg.proc, 8000);
      if (this.cfg.socksPort) {
        /* BUILD 2052 (W4): proof-before-TUN. The OLD (Flutter)
         * host raised Psiphon's TUN bridge ONLY after the tunnel
         * was proven ("only now is it CONNECTED" —
         * psiphon_platform_windows.dart _activateRouting). The
         * Electron order (bridge up, then proof) routed the whole
         * machine into a SOCKS with zero tunnels AND made the
         * core restart its own establishment under
         * networkType=VPN when the adapter appeared mid-dial
         * (owner's 2051 log, 15:09:03–15:09:06Z). An engine that
         * passes opts.proofBeforeTun runs its SOCKS + extra
         * proofs FIRST; the bridge rises only on a proven
         * tunnel. Every other engine keeps the original order. */
        const proofFirst = !!(opts && opts.proofBeforeTun && typeof opts.extraProof === 'function');
        if (proofFirst) {
          if (this.cfg.verifySocks) await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
          await opts.extraProof();
          if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
        }
        if (!proxyMode) {
          this.tunRaised = true;
          await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
            socksPort: this.cfg.socksPort, skip: [this.cfg.exe] });
          // The TUN session must prove itself up before 'Connected'
          // is earned (audit W2) — for every TUN user, Mozilla
          // included (its only other proof is proc.state).
          await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
        }
        if (!proofFirst) {
          if (this.cfg.verifySocks) await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
          // BUILD 2047 (item 8): an engine-specific extra proof,
          // run INSIDE the same try (its failure tears down exactly
          // like any other proof failure). Psiphon uses it for its
          // tunnel-count + real-fetch honesty gate: TUN-up + SOCKS
          // answers were never sufficient proof for Psiphon.
          if (opts && typeof opts.extraProof === 'function') await opts.extraProof();
        }
      }
      if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
    } catch (e) {
      // Verification failed: tear down what we started so a failed
      // connect never leaves a half-up engine behind, then report.
      // tun.stop only when this start actually raised (or tried to
      // raise) the bridge — stop mirrors start exactly.
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.running = false;
      // D-7: a cancelled connect settles Idle, never Failed —
      // including a stop() that landed while a proof was still
      // pending (the generation went stale mid-flight): the
      // late failure is normalised to the cancelled error so
      // the funnel paints the cancel, not a failure.
      if ((e && e.cancelled) || this._gen.stale(gen)) {
        engineState.set(this.engine, 'Idle');
        throw (e && e.cancelled) ? e : connectCancelledError(this.engine);
      }
      engineState.set(this.engine, 'Failed');
      throw e;
    }
    this.running = true; engineState.set(this.engine, 'Connected');
  }
  async stop() {
    // D-7: a stop supersedes any in-flight connect generation.
    this._gen.bump();
    /* BUILD 2049 WS-C (review Low): the stop clears the
     * single-flight connect entry — otherwise a stop during
     * the flight leaves the next tap JOINING the cancelled
     * attempt's promise (it would settle as that attempt did)
     * instead of starting a fresh connect. The in-flight
     * promise's own clear-guard (`=== p`) keeps it from
     * clobbering a newer flight when it settles. */
    this._connectFlight = null;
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
    // WS-C (review Low): clear the ladder's single-flight entry
    // as well (super.stop clears the ProcEngine flight slot;
    // Psiphon's ladder carries its own).
    this._ladderFlight = null;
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
  /* BUILD 2049 (Item 4, D-8): single-flight — Psiphon's start
   * is the ladder itself (not ProcEngine.start), so it carries
   * its own flight slot; a double-tap joins the running ladder
   * instead of racing a second one against the same core. */
  start(extraArgs, configText, opts) {
    if (this._ladderFlight) return this._ladderFlight;
    const p = this._ladderStart(extraArgs, configText, opts);
    this._ladderFlight = p;
    const clear = () => { if (this._ladderFlight === p) this._ladderFlight = null; };
    p.then(clear, clear);
    return p;
  }
  async _ladderStart(extraArgs, configText, opts) {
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
          null, { ...(opts || {}), workDir: staged.dataDir, proofBeforeTun: true, extraProof: () => this.waitTunnelProof(rungBudgetMs, gen) });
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
    /* BUILD 2049 (Item 4, D-7/D-8): generation + single-flight,
     * the shared pattern. proofRetryMs / proofRetryPauseMs are
     * test seams (0 = the D-9b defaults). */
    this._gen = new ConnectGeneration();
    this._connectFlight = null;
    this._stopFlight = null;          // BUILD 2053 fix round 2 (NC-1): stopping fence
    this.proofRetryMs = 0; this.proofRetryPauseMs = 0;
  }
  nameFor(profileName) { return this.fixedName || sanitizeWgName(profileName); }
  currentName() { return this.activeName || this.fixedName || 'ember'; }
  /* D-8: single-flight connect entry — concurrent callers join
   * the one in-flight start instead of competing wg.starts.
   * BUILD 2053 fix round 2 (NC-1): a start issued while a stop
   * teardown is in its window CHAINS after the stop settles —
   * its first wg.start cannot race the teardown's wg.stop.
   * The chained promise is registered as the connect flight,
   * so further callers join it and a stop signalled meanwhile
   * joins it in turn. Zero cost when no stop is in flight. */
  start(confText, profileName) {
    if (this._connectFlight) return this._connectFlight;
    const stopFlight = this._stopFlight;
    const p = stopFlight
      ? (async () => { try { await stopFlight; } catch { /* the stop's own settle stands */ }
          return this._startImpl(confText, profileName); })()
      : this._startImpl(confText, profileName);
    this._connectFlight = p;
    const clear = () => { if (this._connectFlight === p) this._connectFlight = null; };
    p.then(clear, clear);
    return p;
  }
  async _startImpl(confText, profileName) {
    if (!confText) throw new Error('No WireGuard config selected — import a .conf profile first.');
    const gen = this._gen.bump();
    const name = this.nameFor(profileName);
    engineState.set(this.engine, 'Connecting');
    try {
      await svc('wg.start', { name, confText });
      await waitWgRunning(name, VERIFY_TIMEOUT_MS);
      if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
      // BUILD 2048 (item 4): the honesty gate — SCM 'running' is
      // the service's word, not traffic proof (the owner's 2047
      // WARP session stamped Connected with zero bytes proven).
      // A real HTTPS fetch must egress through the tunnel (the
      // tunnel is OS-routed, so a direct main-process fetch IS
      // the through-tunnel fetch) before 'Connected' is earned;
      // any failure tears the tunnel down and ends 'Failed'.
      // BUILD 2049 (Item 4, D-9b): a proof-fetch failure first
      // RE-READS wg.state and retries the fetch within the
      // remaining budget — a tunnel merely slow to carry its
      // first fetch is not destroyed by its own gate. Teardown
      // happens only on a confirmed not-running state, a
      // cancellation, or budget expiry; the final error keeps
      // the proofFailed tag (Item 2's re-mint keys on it, and
      // its retry runs only after this one is exhausted).
      await this._proofWithRetry(name, gen);
    } catch (e) {
      try { await svc('wg.stop', { name }); } catch {}
      this.running = false;
      engineState.set(this.engine, (e && e.cancelled) || this._gen.stale(gen) ? 'Idle' : 'Failed');
      if (!(e && e.cancelled) && this._gen.stale(gen)) throw connectCancelledError(this.engine);
      throw e;
    }
    this.activeName = name;
    this.running = true; engineState.set(this.engine, 'Connected');
  }
  async _proofWithRetry(name, gen) {
    const budget = this.proofRetryMs || 20000;
    const pause = this.proofRetryPauseMs || 1000;
    const deadline = Date.now() + budget;
    let lastErr = null;
    for (;;) {
      try { return await directFetchProof(this.engine); }
      catch (e) {
        lastErr = e;
        if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
        let st = null;
        try { st = await svc('wg.state', { name }); } catch { st = null; }
        const running = !!(st && (st.running === true || /^running$/i.test(String(st.state || ''))));
        if (st && !running) throw lastErr; // confirmed not-running — teardown is honest now
        if (Date.now() >= deadline) throw lastErr;
        await sleep(Math.min(pause, Math.max(0, deadline - Date.now())));
        if (this._gen.stale(gen)) throw connectCancelledError(this.engine);
      }
    }
  }
  /* BUILD 2053 fix round 2 (NC-1): the stopping fence — the
   * in-flight stop promise is recorded at entry and cleared
   * in a finally-equivalent guard when it settles; start()
   * chains after it (see start). A second stop joins the
   * same teardown instead of issuing a competing one. */
  stop() {
    if (this._stopFlight) return this._stopFlight;
    const p = this._stopImpl();
    this._stopFlight = p;
    const clear = () => { if (this._stopFlight === p) this._stopFlight = null; };
    p.then(clear, clear);
    return p;
  }
  async _stopImpl() {
    // D-7: a stop supersedes any in-flight connect generation.
    this._gen.bump();
    /* BUILD 2053 fix round (C2): the teardown is sequenced
     * AFTER the in-flight start settles — the same settle
     * semantics WarpProfileEngine.disconnect() carries. A
     * proof passing inside the flight still wins there (W2),
     * but it can no longer stamp Connected over a tunnel this
     * stop already stopped: wg.stop executes only once the
     * flight has settled, so the stop is the last word and
     * the resting state is Idle with the tunnel down. */
    const flight = this._connectFlight;
    if (flight) { try { await flight; } catch { /* the start's own settle stands */ } }
    // WS-C (review Low): clear the single-flight connect entry
    // too — a stop during the flight frees the next tap.
    if (this._connectFlight === flight) this._connectFlight = null;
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
    /* BUILD 2049 (Item 3): the ladder's per-run parser state
     * (AetherCore.kt handleLine): scanCycleFailed (the rung
     * advance signal), dataPlaneStale (post-CONNECTED demotion),
     * identityRefused (the Reset-naming verdict), the probe-
     * reason counter, the engine-validation stamp, and the
     * per-network winner memory keys. Budget/timing seams are
     * 0 = the Android defaults. */
    this.scanCycleFailed = false; this.dataPlaneStale = false;
    this.identityRefused = false; this.probeReasons = {};
    this.engineValidatedAtMs = 0; this.reachedConnected = false;
    this.aetherNetworkKeyOverride = null;  // test seam: the hashed network key
    this.aetherFamilyOverride = null;      // test seam: 'v4' | 'both' | 'v6'
    this.probeRetryDelayMs = 0;            // 0 = 3000 (Android's settle retry)
    this.traceBudgetMs = 0;                // 0 = 30000 (native trace budget)
    this.tracePauseMs = 0;                 // 0 = 2000
    this.registerRungBudgetMs = 0;         // 0 = AETHER_REGISTER_RUNG_BUDGET_MS
    this.registerBudgetMs = 0;             // 0 = AETHER_REGISTER_BUDGET_MS (W3 test seam)
    this.exitPortBase = 0;                 // 0 = 21900 (tlshello Xray exit ports)
    this._exitSeq = 0;
    this._connectFlight = null;            // D-8 single-flight (start)
    this._stopFlight = null;               // BUILD 2053 fix round 2 (NC-1): stopping fence
    this._registerFlight = null;           // BUILD 2053 (A1): single-flight register ladder
    /* BUILD 2053 fix round (W4): the ladder flights are keyed
     * by networkKey — a join happens only for the SAME key —
     * and chained through _registerTail so a different key's
     * ladder runs only after the current one settles (the
     * host allows ONE 'aether-register' proc at a time). */
    this._registerFlights = null;          // Map<networkKey, Promise> (lazy)
    this._registerTail = null;             // last scheduled ladder, any key
    this._netInfoPromise = null;           // WS-C (M-7): per-connect network-info cache
  }
  /* D-8: single-flight connect entry for the WarpEngine faces —
   * a second caller joins the in-flight start; the Psiphon /
   * ProcEngine generation machinery underneath is untouched.
   * BUILD 2053 fix round 2 (NC-1): a start issued while a stop
   * teardown is in its window CHAINS after the stop settles —
   * its first proc.start cannot race the teardown, and the
   * stop's finally (register/exit proc stops) can therefore
   * never land on a NEW flight's procs: no new flight has
   * begun while the window is open. Zero cost otherwise. */
  start(extraArgs, configText, opts) {
    if (this._connectFlight) return this._connectFlight;
    const stopFlight = this._stopFlight;
    const p = stopFlight
      ? (async () => { try { await stopFlight; } catch { /* the stop's own settle stands */ }
          return this._startImpl(extraArgs, configText, opts); })()
      : this._startImpl(extraArgs, configText, opts);
    this._connectFlight = p;
    const clear = () => { if (this._connectFlight === p) this._connectFlight = null; };
    p.then(clear, clear);
    return p;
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
  /* BUILD 2053 fix round 2 (NC-1): the stopping fence — the
   * in-flight stop promise is recorded at entry and cleared
   * when it settles; start() chains after it (see start). A
   * second stop joins the same teardown. */
  stop() {
    if (this._stopFlight) return this._stopFlight;
    const p = this._stopImpl();
    this._stopFlight = p;
    const clear = () => { if (this._stopFlight === p) this._stopFlight = null; };
    p.then(clear, clear);
    return p;
  }
  async _stopImpl() {
    // BUILD 2049 (Item 4, D-7): a stop supersedes the in-flight
    // connect generation (the ladder checks it between rungs
    // and inside its stage wait) before the teardown runs.
    this._gen.bump();
    /* BUILD 2053 fix round (C2): the teardown is sequenced
     * AFTER the in-flight connect settles — the stop is the
     * LAST word on both faces this instance serves. The
     * pre-fix order bumped + tore down without joining
     * _connectFlight, so on the usque face a tunnel proof
     * passing afterwards proceeded to tun.start AFTER stop()
     * had completed (a tunnel raised over an executed
     * disconnect), and on the Aether face a proven carrier
     * rung did the same through startAether's post-winner TUN
     * gate. Inside the flight nothing changes: a cancel
     * signalled during a proof still loses to a passing proof
     * (W2/A4 overtake), and a stop signalled before the proof
     * still aborts the connect at its generation gates. But
     * once the flight settles — Connected included — THIS
     * stop's teardown runs last: super.stop() drops any TUN
     * the flight raised (this.tunRaised) and stops the core,
     * and the register/exit stops below clean the rest, so
     * the resting state is Idle with nothing raised. The
     * join is bounded only by the in-flight proof/ladder
     * budgets: a disconnect signalled during a long proof or
     * registration ladder waits out that budget BY DESIGN
     * (the W2/A4 trade — the proof must be allowed to win or
     * fail before teardown can be the last word), so a
     * disconnect can take tens of seconds to land while a
     * ladder is mid-flight; the budgets are the bound. */
    const flight = this._connectFlight;
    if (flight) { try { await flight; } catch { /* the connect's own settle stands */ } }
    /* NC-1: a start chained on this stop (registered as the
     * connect flight while the flight above was being joined)
     * must survive super.stop()'s unconditional flight clear —
     * restore its registration in the finally; its impl still
     * cannot begin until this stop's promise settles. */
    const pending = (this._connectFlight && this._connectFlight !== flight) ? this._connectFlight : null;
    try { return await super.stop(); }
    finally {
      if (pending && !this._connectFlight) this._connectFlight = pending;
      /* BUILD 2053 (A1): a stop/cancel must also stop a
       * running REGISTER proc. super.stop() stops only the
       * tunnel proc (this.cfg.proc — 'aether'); the register
       * ladder's proc is named 'aether-register', and in the
       * owner's 2052 session an orphaned register proc held
       * that name while the next connect's ladder collided
       * with it (host REFUSED: already running). Stopping a
       * proc that is not running is a no-op the helper
       * already swallows, so the usque face pays nothing. */
      await this._stopAetherRegister();
      /* BUILD 2049 WS-C (review H-3): the tlshello Xray exit
       * (aether-exit) is stopped on EVERY normal disconnect —
       * unconditionally, not only in the ladder's finally
       * blocks. A session won via the h2tlshello rung left the
       * exit running forever per disconnect (an orphaned
       * xray.exe holding a loopback SOCKS port, rotating so
       * the leaks never collided loudly). Stopping a proc that
       * is not running is a no-op the helper already swallows,
       * so the usque face pays nothing for this. */
      await this._stopAetherExit();
      for (const f of this.faceEngines) if (f !== this.engine) engineState.set(f, engineState.get(this.engine));
    }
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
    /* BUILD 2049 (Item 4, E-1): a late output line after
     * stop/failure must not move the word at all — the same
     * guard Psiphon's onOutput carries. Lines count only while
     * Starting/Connecting/Connected. */
    const wst = engineState.get(this.engine);
    if (wst === 'Idle' || wst === 'Failed' || wst === 'Stopping') return;
    if (this.cfg && this.cfg.proc === 'aether') {
      const sel = /selected (?:MASQUE gateway|WireGuard endpoint) (\S+?):(\d+)(?:.*rtt ([^)]+))?/i.exec(text);
      if (sel) { this.aetherServer = sel[1] + ':' + sel[2]; if (sel[3]) this.aetherRtt = sel[3]; }
      /* BUILD 2052 (W1b): the scan's reachable set — every
       * candidate the core's prober verified, collected for
       * the persisted lastScan and the page's endpoint list.
       * Until now these lines fed only the stage machine and
       * the scan's results were invisible. */
      const cand = aetherCandidateFromLine(text);
      if (cand) { if (!this.aetherCandidates) this.aetherCandidates = new Set(); this.aetherCandidates.add(cand); }
      const edge = /using cloudflare edge (\S+)/i.exec(text);
      if (edge) this.aetherServer = edge[1];
      /* BUILD 2049 (Item 3, D7 — AetherCore.kt handleLine): the
       * parser auxiliaries. A data-plane retry line BEFORE this
       * run connected is the ladder's scan-cycle advance
       * signal; AFTER the connected stage it demotes readiness
       * (dataPlaneStale) until a validation line re-proves it.
       * An identity-refusal line is a verdict about the stored
       * identity, recorded for the failure surface. Probe-
       * failure lines are counted into probeTopReason. */
      if (!this.reachedConnected && isAetherDataPlaneRetry(text)) this.scanCycleFailed = true;
      const reason = aetherProbeFailureReason(text);
      if (reason) { this.probeReasons[reason] = (this.probeReasons[reason] || 0) + 1; return; }
      if (isAetherIdentityRefusal(text)) this.identityRefused = true;
      if (this.aetherStage === 'connected' && isAetherDataPlaneRetry(text)) {
        this.engineValidatedAtMs = 0;
        this.dataPlaneStale = true;
      }
      if (isAetherDataPlaneProof(text)) {
        this.dataPlaneStale = false;
        this.engineValidatedAtMs = Date.now();
      }
      /* D7(a) foreign-SOCKS guard: since Aether 2.4.0 sibling
       * listeners log the same "socks5 listening" line on other
       * ports — only OUR slot's port may set the connected
       * stage. */
      const socksAddr = aetherSocksAddress(text);
      const foreignSocks = !!socksAddr && !socksAddr.endsWith(':' + ENGINE_CFG.aether.socksPort);
      const st = foreignSocks ? null : parseAetherStage(text);
      if (st) {
        const cur = this.aetherStage;
        if (isAetherRegression(st) || aetherStageRank(st) >= aetherStageRank(cur) || aetherStageRank(cur) < 0) {
          this.aetherStage = st;
        }
        if (st === 'connected') this.reachedConnected = true;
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
  async _startImpl(extraArgs, configText, opts) {
    const gen = this._gen.bump();
    this._aetherGen = gen;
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
      /* BUILD 2053 (W2): the tunnel proof PASSED — a cancel
       * that arrived during it is overtaken and the connect
       * completes, exactly as on the WG face (the 2052 WARP
       * conviction). A cancel from BEFORE the proof is
       * honoured by the generation checks earlier in start. */
      if (this._gen.stale(gen)) {
        shellLogSvc('shell warp cancel overtaken by a passing proof (usque face) — connect completes (BUILD 2053 W2)');
      }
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
      this.running = false; this.setWord(e && e.cancelled ? 'Idle' : 'Failed');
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
  /* Aether (BUILD 2049) — the Android contract (AetherCore.kt),
   * replacing the 2048 single-run port of the truncated Dart
   * Windows host (delta2049-aether D1/D2): the host now walks
   * the MASQUE CARRIER LADDER itself — five sequential core
   * runs (H3 → H2 → H2+fragment → H2+semi-python+fragment →
   * H2+semi-python+tlshello), each rung proven by the 4-transfer
   * data probe + the Cloudflare trace verdict BEFORE any TUN
   * exists, the winner remembered per network. Registration is
   * Android's six-rung ladder (D3) gated on the STRICT contents
   * validation of tunnel-masque.toml (D4), re-checked on every
   * connect. AETHER_IP is resolved per network (D5). The
   * tlshello rungs mount a local Xray exit (AetherXrayExit's
   * config shape, verbatim) whose SOCKS the core dials through
   * AETHER_UPSTREAM; a failed exit start fails the rung — never
   * a silent direct dial. The cfwarp slot (SOCKS 20870, dir
   * 'cfwarp') belongs to the WARP page family and is NOT wired
   * here (D10, KEEP-with-reason, unchanged). */
  /* BUILD 2049 WS-C (review M-7): the network info is computed
   * ONCE per connect sequence — the key read (startAether) and
   * every rung's family read (_aetherRungEnv) share ONE bridge
   * call, cached on the engine and invalidated when a connect
   * sequence starts (startAether's first act). Before WS-C the
   * bridge (two PowerShell/netsh probes in main) ran once for
   * the key plus once PER RUNG for the family, and each fresh
   * reading could disagree with the last mid-ladder. */
  _aetherNetworkInfo() {
    if (!this._netInfoPromise) {
      this._netInfoPromise = (async () => {
        try {
          if (window.ember && typeof window.ember.aetherNetworkInfo === 'function') {
            return await window.ember.aetherNetworkInfo();
          }
        } catch { /* no bridge answer — the defaults below stand */ }
        return null;
      })();
    }
    return this._netInfoPromise;
  }
  /* The per-network memory key: main's aetherNetworkInfo bridge
   * hashes the active network's identity (SSID / gateway /
   * interface) — the renderer never sees the raw value. Without
   * the bridge (older main / stub), one shared bucket. */
  async _aetherNetworkKey() {
    if (this.aetherNetworkKeyOverride) return this.aetherNetworkKeyOverride;
    const info = await this._aetherNetworkInfo();
    if (info && info.key) return String(info.key);
    return 'unknown';
  }
  async _aetherFamily() {
    // D5 (AetherFamily.resolve): an explicit v6/both stands (no
    // explicit setting exists in this shell — D9 keeps defaults);
    // the default v4 becomes 'both' whenever the network has a
    // global IPv6 route, per main's route check.
    if (this.aetherFamilyOverride) return this.aetherFamilyOverride;
    const info = await this._aetherNetworkInfo();
    if (info) return info.hasIpv6Route ? 'both' : 'v4';
    return 'v4';
  }
  /* The register env (AetherCore.kt runRegisterAttempt): the
   * service merges the spawn env OVER its own environment, so
   * "scrubbed" here means the rung env carries ONLY the base
   * keys + the rung's own TLS/fragment/upstream keys — no
   * connect keys (no AETHER_SOCKS / AETHER_SCAN / trace log). */
  _aetherRegisterEnv(dir, sep, rung, upstream) {
    const env = {
      RUST_LOG: 'info',
      HOME: dir,
      TMPDIR: dir,
    };
    if (rung.tls === 'semi-python') Object.assign(env, AETHER_TLS_SEMI_PYTHON_ENV);
    if (rung.fragment) env.AETHER_MASQUE_H2_FRAGMENT = '1';
    if (upstream) env.AETHER_UPSTREAM = upstream;
    return env;
  }
  /* The connect env for ONE ladder rung (AetherCore.kt
   * buildEnv): the base keys, the rung's carrier keys —
   * AETHER_MASQUE_HTTP2 per rung and AETHER_MASQUE_H2_FRAGMENT
   * ALWAYS written 1/0 — plus the rung's TLS env and upstream. */
  async _aetherRungEnv(dir, sep, scan, rung, upstream) {
    const env = {
      RUST_BACKTRACE: '1',
      RUST_LOG: 'info,aether::prober=debug',
      AETHER_SOCKS: '127.0.0.1:' + ENGINE_CFG.aether.socksPort,
      AETHER_PROTOCOL: 'masque',
      AETHER_SCAN: scan,
      AETHER_IP: await this._aetherFamily(),
      /* BUILD 2052 (W1b): src2's buildEnv rule — a pinned peer
       * disables the quick-reconnect cached-endpoint path and
       * is named to the core (below); unpinned, quick reconnect
       * stays on and the core's scan chooses. */
      AETHER_QUICK_RECONNECT: this._aetherPeer ? '0' : '1',
      AETHER_CONFIG: dir + sep + 'aether.toml',
      AETHER_NOIZE: 'firewall',
      AETHER_MASQUE_HTTP2: rung.transport === 'h2' ? '1' : '0',
      AETHER_MASQUE_H2_FRAGMENT: rung.fragment ? '1' : '0',
      HOME: dir,
      TMPDIR: dir,
    };
    if (rung.tls === 'semi-python') Object.assign(env, AETHER_TLS_SEMI_PYTHON_ENV);
    if (upstream) env.AETHER_UPSTREAM = upstream;
    /* BUILD 2052 (W1b): the pin, src2's buildEnv verbatim —
     * AETHER_PEER + AETHER_WG_PEER carry the pinned endpoint;
     * the core answers with its "using forced peer" line. */
    if (this._aetherPeer) {
      env.AETHER_PEER = this._aetherPeer;
      env.AETHER_WG_PEER = this._aetherPeer;
    }
    return env;
  }
  /* The tlshello exit (AetherXrayExit): a throwaway Xray with a
   * loopback SOCKS inbound and a freedom outbound whose
   * finalmask cuts the ClientHello into TLS records (the
   * tlshello-0-len shape, verbatim from AetherCore.kt). Started
   * before the rung, stopped with it; null when Xray did not
   * answer on the port within 12 s (the exit's own wait). */
  _aetherExitConfig(port) {
    return JSON.stringify({
      log: { loglevel: 'warning' },
      inbounds: [{ tag: 'aether-in', listen: '127.0.0.1', port, protocol: 'socks',
        settings: { auth: 'noauth', udp: true } }],
      outbounds: [{ tag: 'exit-node', protocol: 'freedom',
        streamSettings: { finalmask: { tcp: [
          { type: 'fragment', settings: { packets: 'tlshello', lengths: ['0', '104', '1'], delays: ['0'], maxSplit: '0' } },
          { type: 'fragment', settings: { packets: '1-1', lengths: ['114', '1'], delays: ['1'], maxSplit: '11' } },
        ] } } }],
    }, null, 1);
  }
  async _startAetherExit() {
    if (!window.ember || typeof window.ember.writeEngineConfig !== 'function') return null;
    const port = (this.exitPortBase || 21900) + (this._exitSeq++ % 200);
    const configPath = await window.ember.writeEngineConfig('aether-exit-' + port + '.json', this._aetherExitConfig(port))
      .catch(() => null);
    if (!configPath) return null;
    const sep = configPath.includes('\\') ? '\\' : '/';
    const workDir = configPath.slice(0, configPath.lastIndexOf(sep));
    await svc('proc.start', { name: 'aether-exit', exe: exePath(ENGINE_CFG.v2ray.folder, ENGINE_CFG.v2ray.exe),
      args: ['run', '-c', configPath], workDir }).catch(() => null);
    try {
      await waitSocksAnswer(port, 12000);
      return port;
    } catch {
      try { await svc('proc.stop', { name: 'aether-exit' }); } catch {}
      return null;
    }
  }
  async _stopAetherExit() {
    try { await svc('proc.stop', { name: 'aether-exit' }); } catch {}
  }
  /* BUILD 2053 (A1): stop the register ladder's proc by its
   * own name — see WarpEngine.stop(). */
  async _stopAetherRegister() {
    try { await svc('proc.stop', { name: 'aether-register' }); } catch {}
  }
  /* D4: read + strictly validate the MASQUE identity file's
   * CONTENTS through main's fixed-path bridge. Without the
   * bridge (older main), fall back to the pre-2049 existence
   * semantics so the engine is not bricked by a missing bridge
   * — the fallback is named, never silent in the log. */
  async _aetherIdentityValid() {
    if (window.ember && typeof window.ember.aetherReadIdentity === 'function') {
      const text = await window.ember.aetherReadIdentity().catch(() => null);
      return aetherIdentityValid(text);
    }
    if (window.ember && typeof window.ember.aetherIdentityExists === 'function') {
      shellLogSvc('shell aether identity: content bridge unavailable — existence fallback');
      return !!(await window.ember.aetherIdentityExists().catch(() => false));
    }
    return false;
  }
  /* BUILD 2053 (A1): the register ladder is SINGLE-FLIGHT
   * per engine instance. The owner's 2052 session (service__6
   * .log 21:24:44Z + 21:24:55Z) shows why: the EngineBase
   * _connectFlight joins connect() calls, but it is CLEARED
   * by stop() (ProcEngine.stop, WS-C Low) — so tap → cancel
   * (stop) → tap produced a SECOND connect whose ladder
   * spawned 'aether-register' while the first ladder's proc
   * (pid 3000, mid ech-tcp rung) still held the name, and the
   * host refused it: "aether-register is already running".
   * The first ladder survived its rung boundaries because
   * _aetherGen is a shared slot the newer connect overwrote
   * with its own generation, so the orphan read as current.
   * The flight therefore lives HERE, at the ladder level: a
   * concurrent entry JOINS the in-flight ladder promise (the
   * same result for every caller) and never spawns a second
   * register proc, so the host's REFUSED error can never
   * surface from a join. The first caller's (dir, sep, exe,
   * networkKey) govern the shared run — both entry paths
   * (startAether, scanEndpoints) compute the same values for
   * the same engine instance.
   * BUILD 2053 fix round (W4): the A1 join was keyed on
   * NOTHING — any concurrent entry joined whatever ladder
   * was running, so a caller could be registered under (and
   * have remembered/dead-rung state written to) a DIFFERENT
   * network than its own, because the two entry paths
   * compute networkKey at different moments. The flight is
   * now keyed BY networkKey: a join happens only for the
   * SAME key; a different key CHAINS — its ladder starts
   * only after the current flight settles (the host still
   * sees exactly one register proc at a time). The ladder
   * also captures the generation at ITS OWN start and the
   * impl reads THAT (passed in), never the shared
   * this._aetherGen slot a newer connect overwrites — a
   * newer caller's slot write can no longer keep an orphan
   * ladder reading as current, nor cancel a joined ladder
   * whose own generation was never superseded. The flight
   * entry is cleared in a finally, so even a synchronous
   * throw in the impl cannot wedge registration for the
   * session. (_registerFlight remains as the latest-flight
   * mirror for the A1-era readers.) */
  _aetherRegisterLadder(dir, sep, exe, networkKey) {
    if (!this._registerFlights) this._registerFlights = new Map();
    const existing = this._registerFlights.get(networkKey);
    if (existing) return existing;
    const gen = this._gen.capture();
    const prior = this._registerTail;
    const p = (async () => {
      try {
        if (prior) { try { await prior; } catch { /* a failed ladder never blocks the next key's */ } }
        return await this._aetherRegisterLadderImpl(dir, sep, exe, networkKey, gen);
      } finally {
        if (this._registerFlights && this._registerFlights.get(networkKey) === p) {
          this._registerFlights.delete(networkKey);
        }
        if (this._registerFlight === p) this._registerFlight = null;
        if (this._registerTail === p) this._registerTail = null;
      }
    })();
    this._registerFlights.set(networkKey, p);
    this._registerFlight = p;
    this._registerTail = p;
    return p;
  }
  /* D3: the six-rung registration ladder — per-rung and total
   * budgets per AETHER_REGISTER_RUNG_BUDGET_MS /
   * AETHER_REGISTER_BUDGET_MS (BUILD 2053 A3), the remembered
   * rung first (forgotten when it fails), remembered DEAD
   * rungs last (A3), the winner remembered per network. A
   * rung counts only when the identity it minted validates
   * STRICTLY (D4). */
  async _aetherRegisterLadderImpl(dir, sep, exe, networkKey, gen) {
    this.setWord('Registering');
    let remembered = null;
    try { remembered = await window.ember.store.get('aetherRegisterRung:' + networkKey); } catch { remembered = null; }
    /* BUILD 2053 (A3): this network's dead-rung memory —
     * { rungKey: epochMs } for rungs that exhausted their
     * budget here before. Read once per ladder; written back
     * when a rung times out (added) or wins (removed).
     * BUILD 2053 fix round (W3): the stored timestamps are
     * now actually READ — entries older than
     * AETHER_REGISTER_DEAD_TTL_MS are ignored AND cleaned
     * from the store, so a deprioritisation is never
     * permanent: networks change (the key is coarse — same
     * SSID, different city), and a rung convicted on one
     * bad day must earn its way back within a day. 24 h is
     * long enough to spare every connect on the day a rung
     * is genuinely dead here, short enough that a healed
     * network is retried at full order tomorrow. */
    let deadMap = {};
    try {
      const d = await window.ember.store.get(AETHER_REGISTER_DEAD_KEY + networkKey);
      if (d && typeof d === 'object') deadMap = { ...d };
    } catch { deadMap = {}; }
    {
      const now = Date.now();
      let dropped = false;
      for (const k of Object.keys(deadMap)) {
        const ts = Number(deadMap[k]) || 0;
        if (!ts || (now - ts) > AETHER_REGISTER_DEAD_TTL_MS) { delete deadMap[k]; dropped = true; }
      }
      if (dropped) {
        try { await window.ember.store.set(AETHER_REGISTER_DEAD_KEY + networkKey, deadMap); } catch {}
      }
    }
    const ladder = aetherRegisterLadder(remembered, Object.keys(deadMap));
    const deadline = Date.now() + (this.registerBudgetMs || AETHER_REGISTER_BUDGET_MS);
    const rungBudget = this.registerRungBudgetMs || AETHER_REGISTER_RUNG_BUDGET_MS;
    for (const rung of ladder) {
      if (Date.now() >= deadline) break;
      /* BUILD 2053 fix round (W4): the stale check reads the
       * generation captured at THIS ladder's own start (the
       * wrapper passed it in) — never the shared
       * this._aetherGen slot, which a newer connect/scan
       * overwrites with its own generation. */
      if (gen !== undefined && gen !== null && this._gen.stale(gen)) throw connectCancelledError(this.engine);
      let upstream = null;
      if (rung.tlsHello) {
        const port = await this._startAetherExit();
        if (!port) {
          shellLogSvc('shell aether register rung tlshello: the Xray exit did not start — rung failed');
          continue;
        }
        upstream = 'socks5://127.0.0.1:' + port;
      }
      try {
        const regArgs = ['--register', 'masque',
          '--config', dir + sep + 'tunnel.toml',
          '--wg-config', dir + sep + 'tunnel.toml',
          '--masque-config', dir + sep + 'tunnel-masque.toml',
          /* BUILD 2049 WS-C (review H-2): the reference argv
           * shape (AetherCore.kt runRegisterAttempt, and the
           * pre-2049 Windows code): --ech takes the MODE
           * ('auto'); the rung's DNS URI rides --ech-dns. The
           * 2049 ladder sent the URI in the mode slot and never
           * sent --ech-dns at all. */
          ...(rung.ech ? ['--ech', 'auto', '--ech-dns', rung.ech] : []),
          '--log-level', 'info'];
        await svc('proc.start', { name: 'aether-register', exe, args: regArgs, workDir: dir,
          env: this._aetherRegisterEnv(dir, sep, rung, upstream) });
        let code = null, exited = false;
        /* BUILD 2053 fix round (W3): WHY this rung's wait
         * ended matters for the dead-rung memory. Track (a)
         * whether the LADDER's total deadline truncated this
         * rung (its own budget never expired — the rung is
         * innocent), and (b) whether any proc.state poll
         * failed/errored (state unknown ≠ timeout: absence
         * of evidence is not a conviction). */
        let stateUnknown = false;
        const ownDeadline = Date.now() + rungBudget;
        const rungDeadline = Math.min(ownDeadline, deadline);
        const truncatedByTotal = ownDeadline > deadline;
        while (Date.now() < rungDeadline) {
          await sleep(500);
          const s = await svc('proc.state', { name: 'aether-register' })
            .catch(() => { stateUnknown = true; return null; });
          if (s === null || s === undefined) stateUnknown = true;
          if (s && !s.running) { exited = true; code = (s.exitCode === undefined ? null : s.exitCode); break; }
        }
        /* BUILD 2053 (A3) + fix round (W3): the timeout class
         * — the rung's OWN budget expired with the proc still
         * running. Only this class feeds the dead-rung memory:
         * a rung cut short by the ladder's TOTAL deadline, or
         * one whose state polls failed (unknown), is NOT
         * marked — it was never proven slow, only unobserved
         * or out of time. */
        const rungTimedOut = !exited && !truncatedByTotal && !stateUnknown;
        /* BUILD 2052 (W1): a cannot-start exit aborts the WHOLE
         * ladder on the first rung — the binary cannot run on
         * this machine, so every remaining rung would die the
         * same 25 ms death, and the old code then blamed the
         * network for it. The error names the loader cause. */
        if (code !== null && cannotStartVerdict(code)) {
          try { await svc('proc.stop', { name: 'aether-register' }); } catch {}
          shellLogSvc('shell aether register: the aether binary could not start (exit ' +
            (cannotStartVerdict(code) || {}).hex + ') — ladder aborted, this is not a network failure');
          this.setWord('Failed');
          throw cannotStartError('The Aether engine binary', code);
        }
        if (code !== 0) {
          // Hung past its rung budget (or died without a code):
          // stop it so the next rung starts from a clean slate.
          try { await svc('proc.stop', { name: 'aether-register' }); } catch {}
        }
        /* BUILD 2053 (A3): a budget-exhausted rung is
         * remembered DEAD on this network (timestamped) and
         * deprioritised on later connects here. Fast failures
         * — an ECH fetch the network kills in seconds, a
         * nonzero exit — are NOT marked: they cost little and
         * may be transient. The cannot-start abort throws
         * above and never reaches here; a strict-validation
         * failure (exit 0, identity invalid) is not a timeout
         * either. */
        if (rungTimedOut) {
          deadMap[rung.key] = Date.now();
          try { await window.ember.store.set(AETHER_REGISTER_DEAD_KEY + networkKey, deadMap); } catch {}
          shellLogSvc('shell aether register rung ' + rung.key +
            ' exhausted its budget on this network — remembered dead (deprioritised, not excluded)');
        }
        if (code === 0 && await this._aetherIdentityValid()) {
          /* A rung that WINS is by definition not dead on
           * this network — clear any stale dead entry. */
          if (deadMap[rung.key]) {
            delete deadMap[rung.key];
            try { await window.ember.store.set(AETHER_REGISTER_DEAD_KEY + networkKey, deadMap); } catch {}
          }
          try { await window.ember.store.set('aetherRegisterRung:' + networkKey, rung.key); } catch {}
          try { await window.ember.store.set('aetherRegistered', true); } catch {}
          shellLogSvc('shell aether register rung ' + rung.key + ' made a valid identity');
          return true;
        }
      } finally {
        if (upstream) await this._stopAetherExit();
      }
      if (rung.key === remembered) {
        try { await window.ember.store.set('aetherRegisterRung:' + networkKey, null); } catch {}
      }
    }
    return false;
  }
  /* One carrier rung (AetherCore.kt bringUp): a real core run
   * on the rung's carrier, awaited to its connected stage (per-
   * rung budget + scanCycleFailed early advance), then proven
   * by the data probe FIRST (one settle retry) and the trace
   * verdict second — warp=off is fatal, silence leaves the
   * rung standing with its exit unverified. On success the
   * engine is LEFT RUNNING; on failure it is stopped. */
  async _aetherBringUpRung(dir, sep, exe, scan, rung, proxyMode, gen) {
    let upstream = null;
    if (rung.tlsHelloExit) {
      const port = await this._startAetherExit();
      if (!port) return { error: 'the tlshello exit could not start' };
      upstream = 'socks5://127.0.0.1:' + port;
    }
    const env = await this._aetherRungEnv(dir, sep, scan, rung, upstream);
    this.aetherStage = 'starting'; this.aetherServer = ''; this.aetherRtt = '';
    this.aetherCandidates = new Set();
    this.scanCycleFailed = false; this.dataPlaneStale = false;
    this.identityRefused = false; this.probeReasons = {};
    this.engineValidatedAtMs = 0; this.reachedConnected = false;
    const stopRung = async () => {
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      if (upstream) await this._stopAetherExit();
    };
    try {
      await svc('proc.start', { name: this.cfg.proc, exe, args: [], workDir: dir, env });
      await waitProcRunning(this.cfg.proc, 8000);
      await this.waitAetherStage(scan, gen);
      await waitSocksAnswer(this.cfg.socksPort, VERIFY_TIMEOUT_MS);
      // The 2080 data proof, ralysnd's per-rung rule: real
      // transfers through the SOCKS, or the rung has not carried
      // anything. One retry — the core may still be settling.
      let verdict = await aetherDataProbe(this.cfg.socksPort);
      if (!verdict.ok) {
        await sleep(this.probeRetryDelayMs || 3000);
        /* BUILD 2053 (A4): the settle retry keys on the
         * REACHED stage alone. The old guard also required a
         * current generation, so a cancel landing during the
         * settle pause silently withheld the retry from a
         * core that HAD reached 'connected' — the rung then
         * failed on the first probe's word and the reached
         * success was discarded. A stage that reached
         * 'connected' earns its settle retry regardless of a
         * mid-wait cancel; if the retry passes, the rung's
         * success flows to startAether, whose proof-wins
         * handling decides the connect's settle. */
        if (this.aetherStage === 'connected') {
          verdict = await aetherDataProbe(this.cfg.socksPort);
        }
      }
      if (!verdict.ok) {
        await stopRung();
        return { error: 'data did not pass (' + (verdict.detail || 'no detail') + ')' };
      }
      const trace = await aetherTraceVerdict(this.cfg.socksPort, {
        budgetMs: this.traceBudgetMs || undefined, pauseMs: this.tracePauseMs || undefined });
      if (trace === 'off') {
        await stopRung();
        return { error: 'the exit answered, but not through WARP (warp=off)' };
      }
      return { error: null, exitUnverified: trace === 'silent' };
    } catch (e) {
      await stopRung();
      if (e && e.cancelled) throw e;
      if (this.identityRefused) {
        return { error: 'the engine refused the stored identity (certificate/private-key mismatch) — Reset the Aether identity and connect again to register a fresh one', identityRefused: true };
      }
      /* BUILD 2052 (W1): a cannot-start exit on the carrier rung
       * is the same loader verdict as the register ladder's —
       * name it, never let it read as a scan/network failure. */
      const cs = cannotStartFromMessage(e);
      if (cs) return { error: cannotStartError('The Aether engine binary', cs.code).message, cannotStart: true };
      const why = this.scanCycleFailed ? 'no gateway found in one scan' : (e && e.message ? e.message : String(e));
      return { error: why };
    }
  }
  async startAether(proxyMode) {
    /* WS-C (M-7): a new connect sequence invalidates the cached
     * network info — the next read recomputes it exactly once
     * for the whole sequence (register ladder + carrier rungs). */
    this._netInfoPromise = null;
    const gen = this._aetherGen != null ? this._aetherGen : this._gen.capture();
    const dir = await userDataJoin('aether-ralysnd');
    const sep = dir.includes('\\') ? '\\' : '/';
    const exe = exePath('aether', 'aether.exe');
    /* BUILD 2052 (W1b): the scan mode + pin are the user's
     * persisted choices (src2's options), not a hard-coded
     * 'turbo' — the endpoint scan is now in effect on Windows
     * exactly as on Android. */
    const scan = await this.aetherScanMode();
    this._aetherPeer = await this.aetherPinnedPeer();
    if (this._scanningEndpoints) throw new Error('an endpoint scan is already running');
    const networkKey = await this._aetherNetworkKey();
    // D4: identity validation on CONTENTS, re-checked on EVERY
    // connect — a truncated/corrupt/deregistered identity goes
    // back through the registration ladder instead of being
    // trusted forever on an existence flag.
    /* BUILD 2053 (A4): whether THIS connect banked a fresh
     * registration — the ladder made a valid identity and
     * persisted it ('aetherRegistered' + the identity file).
     * A banked registration is a REACHED success: if this
     * connect's generation was superseded while the ladder
     * ran, the success must not be reported as a failure
     * (the owner's 2052 session: rung 'plain' made a valid
     * identity at 21:25:13Z and the connect settled FAILED
     * 'cancelled' at 21:25:14Z). */
    let bankedRegistration = false;
    if (!(await this._aetherIdentityValid())) {
      const made = await this._aetherRegisterLadder(dir, sep, exe, networkKey);
      if (!made) {
        this.setWord('Failed');
        throw new Error('Aether identity could not be made on this network (registration ladder exhausted within the ' +
          Math.round(AETHER_REGISTER_BUDGET_MS / 1000) + ' s budget).');
      }
      bankedRegistration = true;
    }
    // D1: the carrier ladder — the remembered rung first, the
    // winner remembered per network, a remembered rung that
    // fails is forgotten. Total bound: 5 × (rung wait + proof
    // allowance) = 1125 s at turbo (AetherCore.kt ladderTotalMs).
    let remembered = null;
    try { remembered = await window.ember.store.get('aetherCarrierRung:' + networkKey); } catch { remembered = null; }
    const ladder = masqueLadder(remembered);
    const totalBudget = MASQUE_RUNGS.length *
      (masqueScanDeadlineMs(scan) + MASQUE_RUNG_HEADROOM_MS + 135000);
    const startedAll = Date.now();
    let lastDetail = '';
    let winner = null, outcome = null;
    for (const rung of ladder) {
      if (this._gen.stale(gen)) {
        this.running = false; this.setWord('Idle');
        /* BUILD 2053 (A4): the convicted discard, fixed. If
         * this connect BANKED a registration, a supersede
         * settles the connect from real state — word Idle,
         * NO error thrown — and the banked identity stands:
         * the newest connect intent proceeds and finds the
         * identity valid (registration is skipped for it).
         * Without a banked success this remains a plain
         * cancel: nothing was achieved, so nothing is
         * discarded by throwing. */
        if (bankedRegistration) {
          shellLogSvc('shell aether register: identity banked by a superseded connect — ' +
            'settling Idle, the registration stands (BUILD 2053 A4)');
          return;
        }
        throw connectCancelledError(this.engine);
      }
      if (Date.now() - startedAll > totalBudget) { lastDetail = "the ladder's time budget ran out"; break; }
      this.setWord('Starting');
      shellLogSvc('shell aether carrier ladder: trying ' + rung.label + ' (' + rung.key + ')' +
        (rung.key === remembered ? ' (remembered on this network)' : ''));
      outcome = await this._aetherBringUpRung(dir, sep, exe, scan, rung, proxyMode, gen);
      if (!outcome.error) { winner = rung; break; }
      lastDetail = rung.label + ': ' + outcome.error;
      shellLogSvc('shell aether carrier ladder: ' + rung.label + ' failed (' + outcome.error + ')');
      if (rung.key === remembered) {
        try { await window.ember.store.set('aetherCarrierRung:' + networkKey, null); } catch {}
      }
      if (outcome.identityRefused) break; // a refused identity fails every rung identically
      if (outcome.cannotStart) break; // BUILD 2052 (W1): the binary cannot run on this machine — every rung dies identically
    }
    if (!winner) {
      this.running = false; this.setWord('Failed');
      const reason = this.probeTopReason();
      throw new Error('no MASQUE route worked on this network' +
        (reason ? ' — most probes failed with: ' + reason : '') +
        (lastDetail ? ' (last: ' + lastDetail + ')' : ''));
    }
    try { await window.ember.store.set('aetherCarrierRung:' + networkKey, winner.key); } catch {}
    // The winning rung is proven and LEFT RUNNING (bringUp);
    // only now may the TUN bridge rise (sequencing, Q4), and
    // the assembled path is proven by the post-bridge direct
    // fetch (KEPT from 2048, S-4 — an addition Android lacks).
    this.tunRaised = false;
    try {
      /* BUILD 2053 (A4): the winning carrier rung is PROVEN
       * (stage connected + data probe + trace verdict, the
       * core left running on purpose) — a cancel that arrived
       * during that proof is overtaken and the connect
       * completes, exactly as W2 ruled on the usque face
       * above. The old check stopped the just-proven core
       * and threw 'cancelled', discarding a reached success. */
      if (this._gen.stale(gen)) {
        shellLogSvc('shell aether cancel overtaken by a proven carrier rung — connect completes (BUILD 2053 A4)');
      }
      if (!proxyMode) {
        this.tunRaised = true;
        await svc('tun.start', { name: this.cfg.proc, exe: exePath('core', TUN_EXE),
          socksPort: this.cfg.socksPort, skip: [this.cfg.exe] });
        await waitTunUp(TUN_VERIFY_TIMEOUT_MS);
        await directFetchProof('EmberWarp (aether, through the raised TUN)');
      }
    } catch (e) {
      try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
      this.tunRaised = false;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      await this._stopAetherExit();
      this.running = false; this.setWord(e && e.cancelled ? 'Idle' : 'Failed');
      shellLogSvc('shell emberwarp gate aether result=failed error=' + (e && e.message ? e.message : String(e)));
      throw e;
    }
    shellLogSvc('shell emberwarp gate aether result=proven carrier=' + winner.key +
      ' server=' + (this.aetherServer || 'unknown') +
      (this.aetherRtt ? ' rtt=' + this.aetherRtt : '') + ' scan=' + scan +
      (outcome.exitUnverified ? ' exitUnverified=1' : ''));
    /* BUILD 2052 (W1b): the scan's outcome persists (src2's
     * lastScan) — the page's endpoint list and the pin action
     * read it; a connect IS a scan, so its winner + reachable
     * set are recorded the same way. */
    await this._persistAetherScan({ scanned: false });
    this.running = true; this.setWord('Connected');
  }
  /* BUILD 2052 (W1b): the persisted scan mode (src2's
   * options.scan), default turbo, validated against the five
   * modes the core understands. */
  async aetherScanMode() {
    try {
      const v = await window.ember.store.get('aetherScanMode');
      return AETHER_SCAN_MODES.includes(v) ? v : 'turbo';
    } catch { return 'turbo'; }
  }
  /* The persisted endpoint pin (src2's options.peer), or null. */
  async aetherPinnedPeer() {
    try {
      const v = await window.ember.store.get('aetherPeer');
      return (typeof v === 'string' && v.trim()) ? v.trim() : null;
    } catch { return null; }
  }
  /* src2's lastScan record: the winner, its RTT, when, and the
   * reachable candidate set the prober verified this run. */
  async _persistAetherScan(extra) {
    const rec = {
      server: this.aetherServer || '',
      rtt: this.aetherRtt || '',
      at: Date.now(),
      candidates: this.aetherCandidates ? [...this.aetherCandidates] : [],
      probeTopReason: this.probeTopReason(),
      ...(extra || {}),
    };
    try { await window.ember.store.set('aetherLastScan', rec); } catch {}
    shellLogSvc('shell aether scan record: server=' + (rec.server || 'none') +
      ' candidates=' + rec.candidates.length +
      (rec.probeTopReason ? ' probeTopReason=' + rec.probeTopReason : ''));
    return rec;
  }
  /* BUILD 2052 (W1b): src2's scanEndpoints() — run the engine
   * proxy-only (no TUN) with the pin CLEARED (clearPeer) until
   * it has scanned, chosen and validated an endpoint, then
   * stop it; the outcome persists as lastScan for the page to
   * show and the user to pin. Refused while connected. */
  async scanEndpoints() {
    if (this.running) throw new Error('disconnect before scanning endpoints');
    /* The scan is definitionally the aether core's (the usque
     * face has no endpoint prober) — pin the cfg to the aether
     * face for the run; a later connect re-picks its own face
     * in start() as always. */
    if (!this.cfg || this.cfg.proc !== 'aether') this.cfg = { ...ENGINE_CFG.aether };
    if (this._scanningEndpoints) throw new Error('an endpoint scan is already running');
    this._scanningEndpoints = true;
    /* BUILD 2052 (W1b, CI leg xiii conviction): the scan must
     * own a generation exactly like _startImpl does — the
     * register ladder and the stage wait check
     * this._aetherGen, and a scan that never set it read as
     * "superseded" on its first rung and died cancelled in
     * milliseconds, persisting nothing. Bump + claim it; a
     * user stop/connect during the scan then cancels it for
     * real (stop() bumps). */
    const gen = this._gen.bump();
    this._aetherGen = gen;
    const savedPeer = this._aetherPeer;
    try {
      const dir = await userDataJoin('aether-ralysnd');
      const sep = dir.includes('\\') ? '\\' : '/';
      const exe = exePath('aether', 'aether.exe');
      const scan = await this.aetherScanMode();
      if (!(await this._aetherIdentityValid())) {
        const made = await this._aetherRegisterLadder(dir, sep, exe, await this._aetherNetworkKey());
        if (!made) throw new Error('Aether identity could not be made on this network (registration ladder exhausted within the ' +
          Math.round(AETHER_REGISTER_BUDGET_MS / 1000) + ' s budget).');
      }
      this._aetherPeer = null; // clearPeer: the scan must choose fresh
      /* The scan walks the SAME carrier ladder a connect walks
       * (remembered rung first) — a scan that tried only H3
       * would report "no endpoint" on networks where H2 works,
       * which is the connect path's whole reason for laddering. */
      let remembered = null;
      try { remembered = await window.ember.store.get('aetherCarrierRung:' + (await this._aetherNetworkKey())); } catch { remembered = null; }
      let lastOutcome = null;
      for (const rung of masqueLadder(remembered)) {
        const outcome = await this._aetherBringUpRung(dir, sep, exe, scan, rung, true, gen);
        if (!outcome.error) { lastOutcome = outcome; break; }
        lastOutcome = outcome;
        if (outcome.cannotStart) break;
        try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      }
      if (!lastOutcome || lastOutcome.error) {
        const why = lastOutcome ? lastOutcome.error : 'no carrier rung ran';
        await this._persistAetherScan({ scanned: true, failed: why });
        throw new Error('endpoint scan found no working endpoint (' + why + ')' +
          (this.probeTopReason() ? ' — most probes failed with: ' + this.probeTopReason() : ''));
      }
      return await this._persistAetherScan({ scanned: true });
    } catch (e) {
      /* A failed scan records its outcome too (leg xiii pin:
       * never a silent static fallback) — except a cancelled
       * scan, where a newer start owns the state. */
      if (!(e && e.cancelled)) {
        try { await this._persistAetherScan({ scanned: true, failed: e && e.message ? e.message : String(e) }); } catch {}
      }
      throw e;
    } finally {
      this._aetherPeer = savedPeer;
      try { await svc('proc.stop', { name: this.cfg.proc }); } catch {}
      this.aetherStage = 'idle';
      this._scanningEndpoints = false;
    }
  }
  /* The most common probe-failure reason this run, with its
   * count (AetherCore.kt topProbeReason). */
  probeTopReason() {
    let best = '', bestN = 0;
    for (const [k, n] of Object.entries(this.probeReasons || {})) {
      if (n > bestN) { best = k; bestN = n; }
    }
    return best ? best + ' ×' + bestN : '';
  }
  /* Wait for the core's own 'connected' stage (the Dart stage
   * machine, fed by onOutput). Budget: ONE ladder rung's worth —
   * masqueScanDeadlineMs(scan) + the identity/handshake headroom
   * (this.aetherStageBudgetMs remains the per-rung test seam).
   * BUILD 2049 (D2): the wait ALSO ends early on the rung's
   * death shapes — the proc exited, one full scan cycle found
   * no gateway (scanCycleFailed), or the connect generation was
   * superseded (cancelled) — and a stage-timeout error names
   * the top probe reason when one was counted. */
  async waitAetherStage(scan, gen) {
    const budget = this.aetherStageBudgetMs ||
      (masqueScanDeadlineMs(scan) + MASQUE_RUNG_HEADROOM_MS);
    const deadline = Date.now() + budget;
    while (Date.now() < deadline) {
      /* BUILD 2053 (A4): a stage that REACHED 'connected'
       * wins over a mid-wait cancel — the connected check
       * runs BEFORE the stale check. The old order threw
       * connectCancelledError at the loop top even when the
       * core had already connected, discarding a reached
       * success (the same discard family as the banked
       * registration in startAether). The stale check below
       * remains the guard for every stage short of connected:
       * a cancel before any success still aborts the wait. */
      if (this.aetherStage === 'connected') return;
      if (gen !== undefined && gen !== null && this._gen.stale(gen)) throw connectCancelledError(this.engine);
      if (this.aetherStage === 'failed' || this.aetherStage === 'crashed') {
        throw new Error('Aether core failed during its scan/connect stages (stage: ' +
          this.aetherStage + ') — see the engine log for its own words.');
      }
      /* BUILD 2049 WS-C (review M-2): the proc-exit early-end
       * this wait always claimed — a core that DIED mid-rung
       * (no stage line, no scan-cycle signal) ends the wait at
       * the next poll instead of burning the rung's full
       * budget in silence. A state read that does not answer
       * proves nothing and never ends the wait by itself. */
      const pst = await svc('proc.state', { name: this.cfg.proc }).catch(() => null);
      if (pst && !pst.running) {
        throw new Error('Aether core exited during its scan/connect stages (stage: ' +
          this.aetherStage + ', scan mode ' + scan + ')' +
          (pst.exitCode !== undefined && pst.exitCode !== null ? ' — exit code ' + pst.exitCode : '') +
          ' — advancing the carrier ladder.');
      }
      if (this.scanCycleFailed) {
        throw new Error('Aether core completed one full scan cycle with no proven gateway (stage: ' +
          this.aetherStage + ', scan mode ' + scan + ') — advancing the carrier ladder.');
      }
      await sleep(200);
    }
    const reason = this.probeTopReason();
    throw new Error('Aether core did not reach its connected stage within ' + Math.round(budget / 1000) +
      ' s (last stage: ' + this.aetherStage + ', scan mode ' + scan +
      ') — the endpoint scan found no proven gateway.' +
      (reason ? ' Most probes failed with: ' + reason + '.' : ''));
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
/* BUILD 2052 (W3): the WARP endpoint candidates, in dial
 * order after the registered endpoint. Diagnosis (progress
 * file W3): two identities failed the data-plane proof
 * identically while registration (TCP 443) succeeded — the
 * registered endpoint is dialled BLIND today, and on the
 * owner's network class the MLM study measured the registered
 * anycast edge (162.159.198.2) dead while 162.159.198.1:443
 * was the one reachable edge. Endpoints are perishable
 * (MLM): a proof failure rotates the ENDPOINT on the same
 * identity before any re-mint is spent. The list after the
 * registered endpoint: the MLM-evidenced :443 edge, then the
 * shell's existing cycle list (engage + the .192/.193 edges). */
const WARP_ENDPOINT_FALLBACKS = [
  '162.159.198.1:443',
  'engage.cloudflareclient.com:2408',
  '162.159.192.1:2408',
  '162.159.193.1:2408',
  '162.159.198.1:2408',
];
function warpEndpointCandidates(profile, pref) {
  const seen = new Set(); const out = [];
  /* Order: a persisted preference FIRST (it is either the
   * user's explicit pick or the recorded winner on this
   * network — both outrank a blind re-dial of the endpoint
   * that already failed), then the registered endpoint, then
   * the fallbacks. */
  for (const ep of [pref, profile && profile.endpoint, ...WARP_ENDPOINT_FALLBACKS]) {
    const s = String(ep || '').trim();
    if (s && !seen.has(s)) { seen.add(s); out.push(s); }
  }
  return out.slice(0, 5);
}
/* BUILD 2053 (WARP W1): the real handshake-probe scan. The
 * candidate construction is SHARED with the host tests in
 * electron/wg-scan-candidates.cjs — loaded as a classic
 * script before this file (index.html) and published as
 * window.WarpScanCandidates; the host runs the probe itself
 * (electron/host/wg-probe.js, the wg.probe verb), a faithful
 * port of src2's wg_probe.dart. When the shared script did
 * not load, the scan candidate set degrades to the old
 * rotation list and the KNOWN list to the fallbacks above —
 * degraded, never empty. */
const WARP_SCAN = (typeof window !== 'undefined' && window.WarpScanCandidates) || null;
const WARP_KNOWN_ENDPOINTS = (WARP_SCAN && WARP_SCAN.KNOWN_ENDPOINTS) || WARP_ENDPOINT_FALLBACKS.slice();
/* Probe-result freshness window: 10 minutes. A full sweep
 * is 208 candidates at 24-way × 1.5 s worst case (~15 s of
 * wall time); endpoint reachability on the owner's network
 * class changes more slowly than that, and re-probing on
 * every tap would tax the connect path for nothing. A
 * FRESH identity (minted/reminted during this connect)
 * always re-probes regardless of the window — its keys
 * never earned the stored results. */
const WARP_PROBE_FRESH_MS = 10 * 60 * 1000;
function warpScanCandidatesFor(profile) {
  if (WARP_SCAN) return WARP_SCAN.buildWarpScanCandidates(profile && profile.endpoint);
  return warpEndpointCandidates(profile, null);
}
/* The W1 dial order: [persisted warpEndpointPref IF it
 * answered the latest probe (or no probe ran), …probe
 * winners by RTT ascending, the registered endpoint,
 * …KNOWN_ENDPOINTS not already listed]. When a probe ran,
 * engage.cloudflareclient.com:2408 — dead on the owner's
 * network (2052 log) — is dialled ONLY if it answered the
 * probe, or when nothing else is available (it is the sole
 * remaining candidate). Callers attempt the set
 * warpAttemptSet builds from this order (BUILD 2055 WS2):
 * every probe-verified winner is attempted, in this order,
 * before any unverified fallback. */
function warpDialOrder(profile, pref, probeResults) {
  const probed = Array.isArray(probeResults) ? probeResults : null;
  const winners = probed
    ? probed.map(r => String((r && r.endpoint) || '')).filter(Boolean) : [];
  const seen = new Set(); const out = [];
  const push = (ep) => {
    const s = String(ep || '').trim();
    if (s && !seen.has(s)) { seen.add(s); out.push(s); }
  };
  if (pref && (!probed || winners.includes(pref))) push(pref);
  for (const w of winners) push(w);
  push(profile && profile.endpoint);
  for (const ep of WARP_KNOWN_ENDPOINTS) push(ep);
  if (probed && !winners.includes('engage.cloudflareclient.com:2408') && out.length > 1) {
    return out.filter(ep => ep !== 'engage.cloudflareclient.com:2408');
  }
  return out;
}
/* WARP_MAX_WINNER_ATTEMPTS (BUILD 2055, adversarial-review
 * fix B3): the cap on probe-verified WINNERS in one connect's
 * attempt set. Each attempt is a full tunnel start + traffic-
 * proof window, so an unbounded winner run can rotate for
 * many minutes on a network where handshakes complete but
 * the data plane drops — every "verified" endpoint still
 * costs a full proof timeout. Beyond the 10 best-RTT
 * verified winners the marginal value is nil (and the 2053
 * rotation contract's attempt set was inherently ≤5). */
const WARP_MAX_WINNER_ATTEMPTS = 10;
/* BUILD 2055 (WS2, reconciled at integration; bounded by
 * the B3 fix): the connect attempt set over warpDialOrder's
 * output. The pre-2055 cap — .slice(0, 5) over the whole
 * order — could cut probe-verified winners whenever more
 * than five entries outranked them, so a scan that earned
 * eight working endpoints still dialled only the first
 * five. The bounded rule now: when a probe ran, preserve
 * warpDialOrder's order EXACTLY and cap only the WINNER
 * run — at most WARP_MAX_WINNER_ATTEMPTS probe-verified
 * winners, in order — plus ALL unverified entries (the
 * registered/KNOWN tail is small by construction and always
 * attempted: the 2049b rotation contract, whose fixture has
 * zero winners and a 4-entry order, holds byte-for-byte).
 * No winner within the bound can be cut by the tail, and
 * the tail is never reordered or trimmed. When NO probe
 * ran there are no verified winners to protect and the
 * historical first-5 cap stands unchanged. */
function warpAttemptSet(order, probeResults) {
  const list = Array.isArray(order) ? order : [];
  if (!Array.isArray(probeResults)) return list.slice(0, 5);
  const winners = new Set(probeResults.map(r => String((r && r.endpoint) || '')).filter(Boolean));
  let keptWinners = 0;
  return list.filter((ep) => {
    if (!winners.has(ep)) return true;
    keptWinners++;
    return keptWinners <= WARP_MAX_WINNER_ATTEMPTS;
  });
}
/* BUILD 2056 (WS-B, B1/B2): the WARP page scan's plain-
 * language surface. The 2055 panel painted raw internal
 * e.message strings (2055-warp-scan-diagnosis catalogue
 * E1–E7) — including a COMPLETED zero-result scan re-styled
 * as an error (E4). Two helpers own the fix:
 *
 * warpScanPlainError(e) maps every catalogue class to a
 * plain sentence (Android wg_scan_page's shape: key problems
 * named as key problems, everything else one generic honest
 * sentence). It is IDEMPOTENT over its own outputs, so both
 * the controller (which throws mapped errors) and the panel
 * (which maps again at paint time) can apply it safely. The
 * RAW text never reaches the panel — scanWarpEndpoints logs
 * it to service.log via shellLogSvc before throwing the
 * mapped error.
 *
 * warpTunSessionLabel(procName) names the live session class
 * behind a 'tun-*' proc name for the B1 guard's reason. */
const WARP_TUN_SESSION_LABELS = {
  xray: 'V2Ray', singbox: 'sing-box', mozilla: 'Mozilla', openvpn: 'OpenVPN',
  wireguard: 'WireGuard', warp: 'WARP', emberwarp: 'EmberWarp',
};
function warpTunSessionLabel(procName) {
  const session = String(procName || '').replace(/^tun-/, '');
  if (!session) return 'tunnel';
  return WARP_TUN_SESSION_LABELS[session] ||
    (session.charAt(0).toUpperCase() + session.slice(1));
}
function warpScanPlainError(e) {
  const raw = String((e && e.message) || e || '');
  const text = raw.replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '');
  if (/^Disconnect the .+ session before scanning/.test(text)) return text;
  if (/^The scan could not check whether a connection is up/.test(text)) return text;
  if (/register first/.test(text)) return 'No WARP profile yet — register first, then scan endpoints.';
  if (/already running/i.test(text)) return 'A scan is already running — wait for it to finish.';
  if (/not valid WireGuard keys/.test(text)) return text;   // already plain (idempotent)
  if (/not a WireGuard key/i.test(text)) {
    return 'This profile\u2019s keys are not valid WireGuard keys — re-register the WARP identity, then scan again.';
  }
  return 'The scan could not run. Try again.';
}
class WarpProfileEngine {
  constructor() { this.engine = 'warp'; this.wg = new WgEngine('warp', 'warp'); this.profile = null;
    this.lastIdentitySource = null;   // provenance of the profile connect() last obtained
    this._connectFlight = null;       // D-8 single-flight
    this._stopFlight = null;          // BUILD 2053 fix round 2 (NC-1): stopping fence
    this._scanningEndpoints = false;  // BUILD 2055 (WS2): page-scan single-flight
    this._scanProgressCb = null;      // BUILD 2056 (WS-B, B3): the page scan's progress sink (host wg.probeProgress events)
    /* BUILD 2056 (adversarial round 2, M1): NO shared
     * last-probe-cancelled flag — _probeWarp returns each
     * call's own {results, cancelled}, so a connect-path
     * probe can never re-label a page scan's outcome (or
     * vice versa). */
    /* BUILD 2049 WS-C (review H-1): the shared connect
     * generation — this face was the ONLY connect controller
     * without one, so a deliberate cancel during Registering
     * (disconnect() → wg.stop(), which bumps the WG engine's
     * generation only) was arithmetically erased when the
     * in-flight connect proceeded to wg.start. connect()
     * captures it; disconnect() bumps it; _connectImpl
     * re-checks it after BOTH register calls and before
     * wg.start's result is believed. */
    this._gen = new ConnectGeneration();
  }
  get running() { return this.wg.running; }
  /* register(force, opts?): drives the service's warp.register
   * and returns {profile, source} — source is the service's
   * transient provenance (BUILD 2049, delta2049-warp D5:
   * 'verified' | 'probed' | 'minted' | 'reminted'; older
   * services answer without it → null). The persisted profile
   * is read back through warp.profile (the service's canonical
   * store shape); the register result is the fallback. The
   * electron-store warpProfile is overwritten from the service
   * on EVERY register — it is a display cache only (D3).
   * opts.replace passes the plumbed replace flag (D4). */
  async register(force, opts) {
    const params = { force: !!force };
    if (opts && opts.replace) params.replace = true;
    let reg = null;
    try {
      reg = await svc('warp.register', params);
    } catch (e) {
      /* BUILD 2049 (Item 4, D-9a): a timed-out register resolves
       * by RE-READ — warp.profile answers whether an identity
       * now exists. Present → proceed with it (its provenance
       * is unknown, so it is NOT 'minted' for the Item-2 loop
       * guard); absent → the original error stands, naming
       * registration. A non-timeout error never re-reads. */
      if (!/timed out/i.test(String((e && e.message) || e))) throw e;
      let existing = null;
      try { existing = await svc('warp.profile', {}); } catch { existing = null; }
      if (!existing || !existing.privateKey) {
        throw new Error('WARP registration did not complete and no identity is stored: ' +
          String((e && e.message) || e));
      }
      this.profile = existing;
      this.lastIdentitySource = null;
      await window.ember.store.set('warpProfile', existing);
      return { profile: existing, source: null };
    }
    let profile = null;
    try { profile = await svc('warp.profile', {}); } catch { profile = null; }
    this.profile = profile || reg;
    this.lastIdentitySource = (reg && reg.identitySource) || null;
    await window.ember.store.set('warpProfile', this.profile);
    return { profile: this.profile, source: this.lastIdentitySource };
  }
  /* The endpoint preference cycleWarpEndpoint persists: a dial
   * preference applied to the service-returned profile when
   * the tunnel conf is built — the identity itself always comes
   * from the service (D3 reconciles the old shell-side profile
   * mutation into this preference). */
  async _endpointPref() {
    try {
      if (window.ember && window.ember.store && typeof window.ember.store.get === 'function') {
        return await window.ember.store.get('warpEndpointPref');
      }
    } catch { /* no preference stored */ }
    return null;
  }
  async _confFor(profile) {
    const pref = await this._endpointPref();
    if (!pref || pref === profile.endpoint) return warpConfigFromProfile(profile);
    return warpConfigFromProfile({ ...profile, endpoint: pref });
  }
  /* BUILD 2053 (WARP W1): the persisted probe record
   * (store key warpProbeResults: {at, results}) when it is
   * still inside the freshness window; null otherwise. */
  async _storedProbeResults() {
    try {
      if (window.ember && window.ember.store && typeof window.ember.store.get === 'function') {
        const rec = await window.ember.store.get('warpProbeResults');
        if (rec && Array.isArray(rec.results) && rec.at &&
            (Date.now() - rec.at) <= WARP_PROBE_FRESH_MS) return rec.results;
      }
    } catch { /* no usable record */ }
    return null;
  }
  /* Runs the REAL handshake probe (host wg.probe over the
   * shared-module candidate set) for this identity and
   * persists the verified winners to the warpProbeResults
   * record ({at, results}) — the ONE record the connect path
   * and the WARP page both read (BUILD 2055 WS2). THROWS on
   * failure: the callers decide what a failure means.
   * BUILD 2056 (adversarial round 2, M1): resolves THIS
   * call's own {results, cancelled} — the cancelled flag
   * rides the call's own verb result, never a shared field,
   * so interleaved probes cannot re-label each other.
   * opts.pageScan marks the panel's page scan: it is the
   * only probe the host registers for wg.probeCancel and
   * the only one whose progress events reach the panel. */
  async _probeWarp(profile, opts) {
    const candidates = warpScanCandidatesFor(profile);
    const junk = (profile.awgJc !== undefined && profile.awgJc !== null)
      ? { jc: profile.awgJc, jmin: profile.awgJmin, jmax: profile.awgJmax } : null;
    shellLogSvc('shell warp probe scan candidates=' + candidates.length +
      ' junk=' + (junk ? 'jc' + junk.jc + '/' + junk.jmin + '/' + junk.jmax : 'no'));
    const r = await svc('wg.probe', {
      privateKey: profile.privateKey, peerPublicKey: profile.peerPublicKey,
      /* BUILD 2053 fix round (C2/W3/W4/W7, PSK passthrough):
       * a generic profile's pre-shared key belongs in the
       * probe's Noise IKpsk2 mix — WARP profiles carry none
       * (undefined → the host's zero-PSK path), but a profile
       * that has one must be probed WITH it or the responder
       * rejects the initiation. */
      preSharedKey: profile.preSharedKey || undefined,
      junk, candidates,
      /* BUILD 2056 (round 2, M1): the host's per-call
       * registration — only the page scan is cancellable via
       * wg.probeCancel and progress-reporting. */
      pageScan: !!(opts && opts.pageScan),
    });
    const results = (r && Array.isArray(r.results)) ? r.results : [];
    /* BUILD 2056 (WS-B, B3): the host marks a cancelled scan
     * on the verb result — the page scan reads the flag from
     * its OWN result here and treats the partial results as
     * a STATUS outcome, never as a record worth persisting
     * over the old one (scanWarpEndpoints restores the
     * previous record). */
    const cancelled = !!(r && r.cancelled);
    try { await window.ember.store.set('warpProbeResults', { at: Date.now(), results }); } catch { /* cache only */ }
    shellLogSvc('shell warp probe verified=' + results.length +
      (results.length ? ' fastest=' + results[0].endpoint + ' ' + results[0].handshakeMs + 'ms' : ''));
    return { results, cancelled };
  }
  /* The connect path's probe: a probe failure NEVER blocks
   * the connect — it logs and returns null, and the dial
   * order falls back to the unprobed shape (BUILD 2053).
   * Its result is unwrapped here so the connect path keeps
   * consuming the plain results array it always did. */
  async _runWarpProbe(profile) {
    try {
      const probe = await this._probeWarp(profile);
      return probe.results;
    } catch (e) {
      shellLogSvc('shell warp probe failed (connect continues on the unprobed order): ' +
        String((e && e.message) || e));
      return null;
    }
  }
  /* BUILD 2055 (WS2): the user-invokable page scan — src2's
   * wg_scan_page surfaced on the Windows WARP face, in the
   * Aether face's scanEndpoints shape: the SAME probe the
   * connect path runs (full sampled candidate pool, the
   * profile's own keys), but standalone — no tunnel is
   * started — and a failure is THROWN so the page can
   * surface it, never swallowed into the connect fallback.
   * The probe is keyed to the registered identity, so with
   * no WARP profile the honest answer is "register first".
   * Refused while the tunnel is up (the Aether rule, and
   * src2's: probes must travel directly, not through the
   * tunnel they measure around) and while a scan already
   * runs. Winners persist through the same warpProbeResults
   * record _runWarpProbe writes, so the page list, the
   * picker and the next connect share one truth. One
   * exception (W5): an empty page-scan result never
   * overwrites a stored record that has verified winners —
   * the stored record is kept and the scan says so. */
  /* BUILD 2056 (WS-B, B1): host truth for the scan guard —
   * the label of the live TUN session class ('V2Ray', …)
   * when ANY 'tun-*' proc is running, else null. The source
   * is the host's own proc states (svc proc.states — the
   * same states the problem report's session facts come
   * from), never a renderer guess.
   * BUILD 2056 (adversarial round 2, H1): the guard must
   * FAIL CLOSED. The first shape answered null on a failed
   * states read — indistinguishable from "no session" — so
   * a broken states read let the scan proceed, possibly
   * through the very live TUN the guard exists to keep
   * probes out of (the owner's 2055 failure). A failed read
   * now THROWS the plain refusal: the scan does not run,
   * and the panel paints this sentence (warpScanPlainError
   * passes it through), never a raw error. */
  async _liveTunSessionLabel() {
    let states;
    try {
      states = await svc('proc.states', {});
    } catch {
      throw new Error('The scan could not check whether a connection is up, so it did not run — try again.');
    }
    const live = (Array.isArray(states) ? states : [])
      .find(s => s && s.running && /^tun-/.test(String(s.name || '')));
    return live ? warpTunSessionLabel(live.name) : null;
  }
  /* BUILD 2056 (WS-B, B3): the host's wg.probeProgress
   * events land here (wireServiceEvents routes them); the
   * in-flight page scan's progress sink is the only consumer.
   * Events with no scan in flight are dropped. */
  noteScanProgress(data) {
    if (typeof this._scanProgressCb !== 'function' || !data) return;
    try { this._scanProgressCb(Number(data.done) || 0, Number(data.total) || 0); } catch { /* the panel's sink never breaks the event stream */ }
  }
  /* BUILD 2056 (WS-B, B3): the panel's Cancel control — the
   * host holds the per-scan cancel flag (wg.probeCancel);
   * the in-flight scan settles promptly as a cancelled
   * STATUS through scanWarpEndpoints' own return. */
  async cancelWarpEndpointScan() { return svc('wg.probeCancel', {}); }
  /* BUILD 2056 (WS-B): the page scan's contract changed from
   * 2055's throw-on-empty shape. It now RESOLVES an outcome
   * {results, status, cancelled} for every completed scan —
   * a zero-verified scan is a STATUS ("The scan finished —
   * no endpoint answered on this network."), never an error,
   * and the W5 keep-previous case is that same status plus
   * the kept note, with the stored record restored untouched.
   * A cancelled scan is likewise a STATUS with no record
   * overwrite. Only genuine failures THROW, and what they
   * throw is warpScanPlainError's plain sentence — the raw
   * internal text goes to service.log (shellLogSvc) first,
   * so WS-C's report can still capture it. opts.onProgress
   * receives (done, total) from the host's wg.probeProgress
   * events for the panel's progress line. */
  async scanWarpEndpoints(opts) {
    if (this._scanningEndpoints) throw new Error('A scan is already running — wait for it to finish.');
    /* BUILD 2056 (WS-B, B1): the guard matches Android's
     * wg_scan_page — refuse while ANY TUN session is up, not
     * only this face's own tunnel (the 2055 divergence: a
     * live V2Ray TUN session owned the default route during
     * the owner's test, so the "direct" probes travelled
     * through the tunnel they were meant to measure around).
     * The reason NAMES the live session class. The WARP
     * face's own-tunnel refusal (2055's E2) folds into this
     * same guard as the WARP class. */
    const tunLabel = await this._liveTunSessionLabel();
    if (tunLabel) {
      throw new Error('Disconnect the ' + tunLabel + ' session before scanning — ' +
        'scan probes must travel directly, not through a tunnel.');
    }
    if (this.wg.running) {
      throw new Error('Disconnect the WARP session before scanning — ' +
        'scan probes must travel directly, not through a tunnel.');
    }
    let profile = this.profile;
    if (!profile || !profile.privateKey || !profile.peerPublicKey) {
      try { profile = await window.ember.store.get('warpProfile'); } catch { profile = null; }
    }
    if (!profile || !profile.privateKey || !profile.peerPublicKey) {
      throw new Error('No WARP profile yet — register first, then scan endpoints.');
    }
    this._scanningEndpoints = true;
    this._scanProgressCb = (opts && typeof opts.onProgress === 'function') ? opts.onProgress : null;
    try {
      /* BUILD 2055 (adversarial-review fix W5), kept: a page
       * scan on a transiently bad network must not poison
       * the shared probe record — _probeWarp persists
       * whatever it returns, so an EMPTY (or cancelled
       * partial) fresh result would overwrite previously
       * verified winners. Page scan only (the connect path's
       * own probe keeps governing live connects): capture
       * the stored record first and restore it for the zero
       * and cancelled outcomes. A non-empty fresh result
       * persists as today. */
      let prev = null;
      try { prev = await window.ember.store.get('warpProbeResults'); } catch { prev = null; }
      const prevWinners = (prev && Array.isArray(prev.results))
        ? prev.results.filter(r => r && r.endpoint) : [];
      let probeOutcome;
      try {
        /* BUILD 2056 (round 2, M1): this call is the page
         * scan — the only probe the host registers for
         * wg.probeCancel / progress — and its cancelled flag
         * comes back on its OWN result. */
        probeOutcome = await this._probeWarp(profile, { pageScan: true });
      } catch (e) {
        /* BUILD 2056 (WS-B, B2): the raw internal text goes
         * to service.log for WS-C capture; the panel only
         * ever sees the plain-language mapping. */
        shellLogSvc('shell warp scan failed (raw): ' + String((e && e.message) || e));
        throw new Error(warpScanPlainError(e));
      }
      const results = probeOutcome.results;
      if (probeOutcome.cancelled) {
        /* No record overwrite: restore the captured record —
         * or, when there was none, clear the partial record
         * _probeWarp just wrote, so a cancelled scan leaves
         * the record exactly as it found it. */
        try { await window.ember.store.set('warpProbeResults', prev || null); } catch { /* cache only */ }
        return { results: prevWinners, cancelled: true,
          status: prevWinners.length > 0
            ? 'The scan was cancelled — the previous results were kept.'
            : 'The scan was cancelled.' };
      }
      if (Array.isArray(results) && results.length === 0) {
        if (prevWinners.length > 0) {
          try { await window.ember.store.set('warpProbeResults', prev); } catch { /* cache only */ }
          return { results: prevWinners, cancelled: false,
            status: 'The scan finished — no endpoint answered on this network. ' +
              'Your previous results were kept (' + prevWinners.length +
              ' verified endpoint' + (prevWinners.length === 1 ? '' : 's') + ' from the last scan).' };
        }
        return { results: [], cancelled: false,
          status: 'The scan finished — no endpoint answered on this network.' };
      }
      return { results, cancelled: false, status: null };
    } finally {
      this._scanningEndpoints = false;
      this._scanProgressCb = null;
    }
  }
  /* D-8: single-flight connect entry.
   * BUILD 2053 fix round 2 (NC-1): a connect issued while a
   * disconnect teardown is in its window CHAINS after the
   * disconnect settles — its first wg.start cannot race the
   * teardown's wg.stop. The chained promise is registered as
   * the connect flight, so further callers join it. Zero
   * cost when no disconnect is in flight. */
  connect() {
    if (this._connectFlight) return this._connectFlight;
    const stopFlight = this._stopFlight;
    const p = stopFlight
      ? (async () => { try { await stopFlight; } catch { /* the disconnect's own settle stands */ }
          return this._connectImpl(); })()
      : this._connectImpl();
    this._connectFlight = p;
    const clear = () => { if (this._connectFlight === p) this._connectFlight = null; };
    p.then(clear, clear);
    return p;
  }
  async _connectImpl() {
    const gen = this._gen.bump();
    engineState.set('warp', 'Registering');
    try {
      /* BUILD 2049 (Item 2, D3): EVERY connect goes through the
       * service — warp.register(false) heals/verifies the stored
       * identity service-side and is network-free for a verified
       * one, so the 2047 DNS-hiccup protection (the service-side
       * register-once invariant) is preserved where it actually
       * lives. The electron-store warpProfile is a display cache
       * only and never authorises a tunnel by itself. */
      const { profile, source } = await this.register(false);
      /* WS-C (H-1): a cancel that landed during Registering
       * supersedes this connect BEFORE any wg.start is issued —
       * the connect settles cancelled and the word stays Idle. */
      if (this._gen.stale(gen)) throw connectCancelledError('warp');
      engineState.set('warp', 'Connecting');
      /* BUILD 2053 (WARP W1): earn the dial order with a real
       * handshake probe when there are no fresh results (or
       * the identity is fresh — minted/reminted during THIS
       * connect — and never earned any). */
      let probeResults = await this._storedProbeResults();
      if (!probeResults || source === 'minted' || source === 'reminted') {
        probeResults = await this._runWarpProbe(profile);
      }
      try {
        await this._startWithEndpointRotation(profile, gen, probeResults);
      } catch (e) {
        /* BUILD 2049 (Item 2, D2/§4b): a TAGGED proof failure on
         * an identity that was NOT minted during this connect
         * triggers exactly ONE re-mint (warp.register
         * {replace:true}) and ONE full re-proof. A fresh mint's
         * proof failure is honest and terminal; a non-proof
         * failure never re-mints; the retry is not itself
         * wrapped, so nothing can loop. The check lives HERE,
         * in the warp face — never in the shared WgEngine — so a
         * user WireGuard profile's proof failure can never touch
         * warp.register (T13).
         * BUILD 2049 WS-C (review M-5): a NULL provenance — the
         * register-timeout re-read path (D-9a) — is NOT eligible
         * either: the service's tier classification already ran
         * during that register call, so an unverifiable identity
         * was already healed service-side; re-minting here would
         * second-guess it. Only a KNOWN reused identity
         * ('verified' / 'probed') earns the single replace; a
         * null-source proof failure surfaces honestly. (This
         * supersedes any earlier reading under which the re-read
         * path's null fell through to the replace.) */
        if (!e || !e.proofFailed || source === 'minted' || source === 'reminted' || source == null) throw e;
        shellLogSvc('shell warp proof failed on a ' + source +
          ' identity — re-minting once and re-proving');
        const again = await this.register(false, { replace: true });
        /* WS-C (H-1): the cancel check runs after the SECOND
         * register too — a cancel during the re-mint aborts
         * before the re-proof's wg.start. */
        if (this._gen.stale(gen)) throw connectCancelledError('warp');
        engineState.set('warp', 'Connecting');
        /* The re-minted identity never earned the first
         * probe's results — re-probe for ITS keys (W1). */
        const probeResults2 = await this._runWarpProbe(again.profile);
        await this._startWithEndpointRotation(again.profile, gen, probeResults2);
      }
      /* BUILD 2053 (W2 — a passing proof WINS): the rotation
       * returns only after a candidate's data-plane proof
       * PASSED, so a cancel that arrived during that proof
       * is overtaken and the connect COMPLETES. The 2049
       * WS-C (H-1) believe-check that stood here stopped the
       * just-proven tunnel and settled the connect cancelled
       * — convicted by the owner's 2052 log: the proof
       * passed at 21:23:55.527 and the connect settled
       * FAILED-cancelled 0.095 s later. A cancel that
       * arrived BEFORE the proof still applies: those checks
       * live at the register gates above and at the
       * rotation's candidate boundaries, before each
       * candidate's proof begins. */
      if (this._gen.stale(gen)) {
        shellLogSvc('shell warp cancel overtaken by a passing proof — connect completes (BUILD 2053 W2)');
      }
    } catch (e) {
      if (e && e.cancelled) engineState.set('warp', 'Idle');
      throw e;
    }
  }
  /* BUILD 2052 (W3): dial + prove across the endpoint
   * candidates on ONE identity. A tagged proof failure moves
   * to the NEXT endpoint (WgEngine.start tears its own tunnel
   * down on proof failure, so each attempt starts clean); a
   * non-proof failure is terminal immediately — it is not an
   * endpoint verdict. Every attempt is logged with its
   * endpoint + outcome, so a PC run convicts endpoint-vs-other
   * directly. Throws the LAST proof failure (still tagged) when
   * every candidate fails, which is what the caller's single
   * re-mint keys on. */
  async _startWithEndpointRotation(profile, gen, probeResults) {
    const pref = await this._endpointPref();
    /* BUILD 2053 (W1): the dial order is probe-earned (see
     * warpDialOrder). BUILD 2055 (WS2 + B3 bound): the
     * attempt set is warpAttemptSet's — with a probe record
     * the dial order dials in its exact order with only the
     * verified-winner run capped at WARP_MAX_WINNER_ATTEMPTS
     * (the unverified tail always dials in full); the old
     * flat .slice(0, 5) could cut verified winners. Each
     * attempt is still expensive, but the first dials are
     * handshake-verified now. */
    const candidates = warpAttemptSet(warpDialOrder(profile, pref, probeResults), probeResults);
    let lastErr = null;
    for (const ep of candidates) {
      if (gen !== undefined && this._gen.stale(gen)) throw connectCancelledError('warp');
      shellLogSvc('shell warp endpoint attempt endpoint=' + ep +
        ' identity=' + (profile && profile.deviceId ? String(profile.deviceId).slice(0, 8) : 'stored'));
      /* BUILD 2053 (W2): this candidate's proof epoch,
       * captured as its proof begins (wg.start runs the
       * data-plane fetch proof inside). A cancel arriving
       * DURING the proof is judged by the proof's outcome:
       * pass → the proof wins (below); fail → the cancel
       * applies (the catch). A cancel that arrived BEFORE
       * this point was already honoured by the boundary
       * check above. */
      const proofGen = this._gen.capture();
      try {
        await this.wg.start(warpConfigFromProfile({ ...profile, endpoint: ep }));
        if (this._gen.stale(proofGen)) {
          shellLogSvc('shell warp cancel overtaken by a passing proof endpoint=' + ep +
            ' (BUILD 2053 W2)');
        }
        shellLogSvc('shell warp endpoint proven endpoint=' + ep);
        try { await window.ember.store.set('warpEndpointPref', ep); } catch { /* preference cache only */ }
        return;
      } catch (e) {
        lastErr = e;
        shellLogSvc('shell warp endpoint attempt failed endpoint=' + ep +
          ' proof=' + (e && e.proofFailed ? 'yes' : 'no') + ' error=' + String((e && e.message) || e));
        if (!e || !e.proofFailed) throw e;
        /* The proof FAILED — a cancel that arrived before
         * or during it applies (W2): settle cancelled
         * instead of burning the next candidate on a
         * connect the owner already abandoned. */
        if (gen !== undefined && this._gen.stale(gen)) throw connectCancelledError('warp');
      }
    }
    throw lastErr || new Error('WARP connect failed on every endpoint candidate.');
  }
  /* BUILD 2053 fix round 2 (NC-1): the stopping fence — the
   * in-flight disconnect promise is recorded at entry and
   * cleared when it settles; connect() chains after it (see
   * connect). A second disconnect joins the same teardown. */
  disconnect() {
    if (this._stopFlight) return this._stopFlight;
    const p = this._disconnectImpl();
    this._stopFlight = p;
    const clear = () => { if (this._stopFlight === p) this._stopFlight = null; };
    p.then(clear, clear);
    return p;
  }
  async _disconnectImpl() {
    /* WS-C (H-1 + Low): a disconnect supersedes any in-flight
     * connect generation AND clears its single-flight entry, so
     * the next tap starts fresh instead of joining the corpse.
     * BUILD 2053 fix round (C2): the supersede is SIGNALLED
     * first (the generation bump — a connect still short of its
     * proof aborts at its gates), but the TEARDOWN is sequenced
     * AFTER the in-flight connect settles. The pre-fix order
     * bumped + tore down without joining the flight, so a proof
     * passing afterwards settled Connected over the tunnel this
     * disconnect had just stopped — the worst state lie a VPN
     * can tell. Now the disconnect is the LAST word: inside the
     * flight a passing proof still wins (W2 unchanged — the
     * connect settles Connected), and only then does wg.stop()
     * execute, leaving the face Idle with the tunnel down. A
     * connect that settles cancelled/failed needs no teardown
     * beyond what its own failure path already ran, and
     * wg.stop() on a stopped tunnel is the no-op it always was.
     * The join is bounded only by the in-flight proof budget:
     * a disconnect signalled during a long proof waits out
     * that budget BY DESIGN (the W2 trade — the proof must be
     * allowed to win or fail before teardown can be the last
     * word), so a disconnect can take tens of seconds to land
     * while a proof is mid-flight; the budget is the bound. */
    this._gen.bump();
    const flight = this._connectFlight;
    if (flight) { try { await flight; } catch { /* the connect's own settle stands */ } }
    if (this._connectFlight === flight) this._connectFlight = null;
    await this.wg.stop();
  }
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
    /* BUILD 2049 (Item 4, D-7): the shared generation token —
     * a cancel (stop) during the state poll supersedes the
     * start; its late 'connected' reading must not stamp
     * Connected over the cancel (the E-1/O-1 race class). */
    this._gen = new ConnectGeneration();
  }
  async start(profile) {
    const gen = this._gen.bump();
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
      // D-7: superseded by a stop/newer start — abort as
      // cancelled; the word is the canceller's to paint.
      if (this._gen.stale(gen)) throw connectCancelledError('OpenVPN');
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
    // D-7: a stop supersedes any in-flight connect generation.
    this._gen.bump();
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
/* BUILD 2049 (Item 4, D-1): radiance's GET /vpn/status answers
 * a BARE JSON STRING — the wire body is `"connected"`, not an
 * object (radiance ipc/server.go writeJSON over the string type
 * VPNStatus; its own client decodes a string). The word IS the
 * body. An object carrying the word is also accepted for
 * robustness, but the string is the contract. Returns the
 * lower-cased word, or '' when the body carries none. */
function lanternStatusWord(body) {
  if (typeof body === 'string') return body.trim().toLowerCase();
  if (body && typeof body === 'object') {
    const w = body.state || body.status;
    return typeof w === 'string' ? w.trim().toLowerCase() : '';
  }
  return '';
}
/* The daemon's status vocabulary painted in the shell's word
 * case (exact-word discipline, C4 — never substring). */
function lanternPaintWord(word) {
  switch (word) {
    case 'connected': return 'Connected';
    case 'connecting': return 'Connecting';
    case 'disconnecting': return 'Disconnecting';
    case 'disconnected': return 'Idle';
    case 'restarting': return 'Reconnecting';
    case 'error': return 'Failed';
    default: return '';
  }
}
const LANTERN_CONNECT_BUDGET_MS = 240000;
const LANTERN_DISCONNECT_BUDGET_MS = 30000;
class LanternEngine {
  constructor() { this.engine = 'lantern'; this.daemonRunning = false; this._daemonStartPromise = null;
    /* BUILD 2049 (Item 4): the truthful `running` accessor the
     * funnel's F-17 stop-honesty reads — derived from the LAST
     * DAEMON WORD (kept current by connect/disconnect/status
     * polls), never from a call's fate. daemonRunning stays the
     * daemon-PROCESS flag. Poll budgets are test seams (0 =
     * the D-4/D-6 defaults). */
    this._vpnWord = '';
    this._gen = new ConnectGeneration();
    this._connectFlight = null; this._disconnectFlight = null;
    this.connectBudgetMs = 0; this.disconnectBudgetMs = 0;
    this.pollPauseMs = 0;      // 0 = 1500 (inside the 1–2 s band)
  }
  get running() { return this._vpnWord === 'connected'; }
  /* The daemon's last known VPN word ('' = never read). */
  get vpnWord() { return this._vpnWord; }
  _noteStatusWord(word) {
    if (word) this._vpnWord = word;
    return word;
  }
  /* One status read through the REAL parser (D-1). */
  async _statusWord() {
    const st = await this.call('GET', '/vpn/status');
    return this._noteStatusWord(lanternStatusWord(st));
  }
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
  /* BUILD 2049 WS-C (review Low): a page/status read refreshes
   * the controller's cached _vpnWord — the truthful `running`
   * accessor the funnel's stop-honesty reads must follow the
   * daemon's word wherever the shell last READ it, not only
   * where connect/disconnect polled it. */
  async status() {
    await this.startDaemon();
    const r = await this.call('GET', '/vpn/status');
    this._noteStatusWord(lanternStatusWord(r));
    return r;
  }
  async servers() { await this.startDaemon(); return this.call('GET', '/servers'); }
  async selected() { return this.call('GET', '/server/selected'); }
  /* D-8: single-flight connect/disconnect entries — any caller
   * (funnel or page) joins the in-flight attempt. */
  connect(serverId) {
    if (this._connectFlight) return this._connectFlight;
    const p = this._connectImpl(serverId);
    this._connectFlight = p;
    const clear = () => { if (this._connectFlight === p) this._connectFlight = null; };
    p.then(clear, clear);
    return p;
  }
  disconnect() {
    if (this._disconnectFlight) return this._disconnectFlight;
    const p = this._disconnectImpl();
    this._disconnectFlight = p;
    const clear = () => { if (this._disconnectFlight === p) this._disconnectFlight = null; };
    p.then(clear, clear);
    return p;
  }
  /* BUILD 2049 (Item 4, D-4): connect resolves by POLLING the
   * daemon's real status surface every 1–2 s under a 240 s
   * budget (MLMVPN's proven Lantern patience on this network
   * class). The connect CALL is only the attempt's trigger:
   * its return, error, or timeout all mean "attempt in
   * progress" and the poll decides. Terminal words: connected
   * → Connected; disconnected/error → Failed with the daemon's
   * word; budget expiry still connecting → Failed naming the
   * budget and the last word. (WS-A: the service's /vpn/connect
   * ctx is 300 s, so the service cannot cancel a daemon connect
   * inside this budget.) */
  async _connectImpl(serverId) {
    const gen = this._gen.bump();
    engineState.set('lantern', 'Connecting');
    const budget = this.connectBudgetMs || LANTERN_CONNECT_BUDGET_MS;
    const pause = this.pollPauseMs || 1500;
    const deadline = Date.now() + budget;
    let lastWord = '';
    try {
      await this.startDaemon();
      if (serverId) await this.call('POST', '/server/selected', { id: serverId });
      if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
      /* BUILD 2049 WS-C (review M-3): the connect POST is
       * ISSUED, not awaited — main caps lantern.call at 90 s,
       * so awaiting it (even with the D-4 catch) held the
       * status poll hostage for up to 90 s while the daemon
       * typically connects in ~20 s: the poll starts NOW, and
       * the call's late settlement is only logged/reconciled,
       * never gating the poll. Its rejection is caught on the
       * floating promise, so nothing escapes unhandled. */
      const connectCall = this.call('POST', '/vpn/connect', {});
      /* BUILD 2052 (W2): the verdict gate the 2049 shape missed.
       * While the connect POST is IN FLIGHT, a status read of
       * "disconnected" (or "error") is the daemon's PRE-connect
       * state, not a verdict — on the owner's PC the first poll
       * answered "disconnected" at +0.27 s while the POST was
       * still running, the loop resolved FAILED at +0.37 s, and
       * the call then settled ok at +14 s behind a "failed"
       * label. Terminal words are honoured ONLY after the call
       * settles; before that they paint Connecting and the poll
       * continues for the full budget. */
      let connectSettled = false;
      connectCall.then(
        () => { connectSettled = true; shellLogSvc('shell lantern connect call settled ok (the status poll owns the verdict)'); },
        e => {
          connectSettled = true;
          shellLogSvc('shell lantern connect call settled with an error (polling decides): ' +
            String((e && e.message) || e));
        });
      void connectCall;
      for (;;) {
        if (this._gen.stale(gen)) throw connectCancelledError('Lantern');
        let word = '';
        try { word = await this._statusWord(); } catch { word = ''; }
        if (word) {
          lastWord = word;
          if (word === 'connected') {
            engineState.set('lantern', 'Connected');
            return { ok: true, word };
          }
          if ((word === 'disconnected' || word === 'error') && connectSettled) {
            engineState.set('lantern', 'Failed');
            throw new Error('Lantern daemon reported "' + word + '" — the connect did not come up.');
          }
          if (word === 'disconnected' || word === 'error') {
            // The connect call is still in flight: this word is
            // the pre-connect state — keep waiting (W2).
            engineState.set('lantern', 'Connecting');
            if (Date.now() >= deadline) break;
            await sleep(Math.min(pause, Math.max(0, deadline - Date.now())));
            continue;
          }
          const paint = lanternPaintWord(word);
          if (paint) engineState.set('lantern', paint);
        }
        if (Date.now() >= deadline) break;
        await sleep(Math.min(pause, Math.max(0, deadline - Date.now())));
      }
      engineState.set('lantern', 'Failed');
      throw new Error('Lantern did not connect within ' + Math.round(budget / 1000) +
        ' s (the daemon last reported "' + (lastWord || 'no status') + '").');
    } catch (e) {
      if (e && e.cancelled) { engineState.set('lantern', 'Idle'); throw e; }
      if (!isConnectedWord(engineState.get('lantern'))) engineState.set('lantern', 'Failed');
      throw e;
    }
  }
  /* BUILD 2049 (Item 4, D-6): disconnect resolves like connect —
   * issue the call, then poll status until 'disconnected' (or
   * the daemon reports not-running) within a bounded budget →
   * Idle. A call error does not settle it: the poll decides,
   * and a daemon still reporting 'connected' at budget expiry
   * keeps the word Connected with the stop failure surfaced —
   * never Failed-over-live. */
  async _disconnectImpl() {
    // A disconnect supersedes any in-flight connect (D-3/D-7).
    this._gen.bump();
    /* WS-C (review Low): the stop also clears the connect
     * single-flight entry — a stop during the flight frees the
     * next tap to start a NEW connect instead of joining the
     * cancelled attempt's promise. */
    this._connectFlight = null;
    engineState.set('lantern', 'Stopping');
    const budget = this.disconnectBudgetMs || LANTERN_DISCONNECT_BUDGET_MS;
    const pause = this.pollPauseMs || 1500;
    const deadline = Date.now() + budget;
    let callErr = null;
    await this.call('POST', '/vpn/disconnect', {}).catch(e => { callErr = e; return null; });
    for (;;) {
      let word = '';
      try { word = await this._statusWord(); } catch { word = ''; }
      if (word === 'disconnected') {
        this._vpnWord = 'disconnected';
        engineState.set('lantern', 'Idle');
        return { ok: true, word };
      }
      if (!word) {
        // No status answer: the daemon itself may be gone —
        // that IS disconnected, proven by its own state verb.
        const st = await this.daemonState().catch(() => null);
        if (st && !st.running) {
          this.daemonRunning = false; this._vpnWord = 'disconnected';
          engineState.set('lantern', 'Idle');
          return { ok: true, word: 'disconnected' };
        }
      }
      if (Date.now() >= deadline) break;
      await sleep(Math.min(pause, Math.max(0, deadline - Date.now())));
    }
    // Budget expired without a disconnected reading: re-read
    // once and paint the TRUTH — still connected stays
    // Connected (F-17 stop-honesty), anything else is Failed
    // with the daemon's word named.
    let word = '';
    try { word = await this._statusWord(); } catch { word = ''; }
    if (word === 'connected') {
      engineState.set('lantern', 'Connected');
      throw new Error('Lantern is still connected — the disconnect did not take effect' +
        (callErr ? ': ' + String((callErr && callErr.message) || callErr) : '.'));
    }
    if (word === 'disconnected') {
      this._vpnWord = 'disconnected';
      engineState.set('lantern', 'Idle');
      return { ok: true, word };
    }
    engineState.set('lantern', 'Failed');
    throw new Error('Lantern disconnect could not be confirmed (the daemon last reported "' +
      (word || 'no status') + '").');
  }
  async addPrivateServer() { throw new Error('Private servers are not in the host Lantern API allow-list yet.'); }
  async setSmartRouting() { throw new Error('Smart routing is not in the host Lantern API allow-list yet.'); }
}
function safeJson(s) { try { return JSON.parse(s); } catch { return s; } }

/* ---------- Logs (2042 Phase 3) ----------
 * The shell's ONLY log source is the host event stream the main
 * process forwards (window.ember.onEvent): the host emits
 * proc.output {name, line} for every child it spawns (proc-manager),
 * proc.exit and ovpn.state. There is no other log
 * plumbing — no engine writes a log file the shell can read, and
 * Lantern's daemon logs live under userData\lantern on disk, which
 * the sandboxed renderer cannot read. LogsController is a ring
 * buffer (500 lines per source) fed by wireServiceEvents below;
 * it contains exactly what the shell has actually received since
 * wireServiceEvents() ran — nothing is backfilled or invented.
 * Keys are proc names ('xray', 'ciadpi', …) plus 'openvpn';
 * lines(engineId) also accepts an engine id and maps it
 * through the controllers' proc names. */
const LOG_MAX_LINES = 500;
/* BUILD 2056 (WS-C, C3): problem-line retention — a second
 * per-source ring (cap LOG_PROBLEM_MAX_LINES) fed by the same
 * push() with the problem-class test, so a decisive line
 * survives the general ring's eviction by access spam (the
 * owner's 2055 report lost every decisive line that way). The
 * problem-class / access-class pair below is the renderer's ONE
 * shared definition; host-log.js carries the host side's mirror
 * for the service.log tail. proc.exit lines land here through
 * the 'exit' word of the class, as pushed by wireServiceEvents. */
const LOG_PROBLEM_MAX_LINES = 200;
const LOG_RECENT_CAP = 150;
const LOG_ACCESS_CAP = 10;
const LOG_PROBLEM_RE = /error|fail|exit|refused|timeout|timed out|panic|\b409\b|denied|fatal|crash/i;
const LOG_ACCESS_RE = /\baccepted\b.+\[[^\]]*->/;
/* BUILD 2056 (WS-E2): a proc.exit record the host itself
 * caused (cause=host-stop, the service.log line's form) is a
 * stop, not a problem — the class test carves it out so a
 * clean teardown never lands in a report Problems block. A
 * signal death (cause=signal) and numeric exits stay
 * problem-class via the 'exit' word, as before. Mirrored in
 * host-log.js, the host side's copy of this definition. */
const LOG_HOST_STOP_EXIT_RE = /proc\.exit\b.*\bcause=host-stop\b/;
function isProblemLogLine(line) {
  const text = String(line == null ? '' : line);
  if (LOG_HOST_STOP_EXIT_RE.test(text)) return false;
  return LOG_PROBLEM_RE.test(text);
}
function isAccessLogLine(line) { return LOG_ACCESS_RE.test(String(line == null ? '' : line)); }
class LogsController {
  constructor() { this.buffers = new Map(); this.problemBuffers = new Map(); }
  push(key, line) {
    if (!key) return;
    const text = String(line == null ? '' : line);
    const ts = Date.now();
    let b = this.buffers.get(key);
    if (!b) { b = []; this.buffers.set(key, b); }
    b.push({ ts, line: text });
    if (b.length > LOG_MAX_LINES) b.splice(0, b.length - LOG_MAX_LINES);
    if (isProblemLogLine(text)) {
      let pb = this.problemBuffers.get(key);
      if (!pb) { pb = []; this.problemBuffers.set(key, pb); }
      pb.push({ ts, line: text });
      if (pb.length > LOG_PROBLEM_MAX_LINES) pb.splice(0, pb.length - LOG_PROBLEM_MAX_LINES);
    }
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
  /* BUILD 2056 (WS-C, C1/C3): the problem report's per-source
   * reads — the retained problem lines, and the general tail
   * with the access class capped (walked backwards so the cap
   * cannot starve the non-access lines behind the spam). */
  problemLines(key) { return (this.problemBuffers.get(key) || []).slice(); }
  recentLines(key, cap, accessCap) {
    const b = this.buffers.get(key) || [];
    const limit = cap || LOG_RECENT_CAP;
    const aCap = accessCap == null ? LOG_ACCESS_CAP : accessCap;
    const out = [];
    let access = 0;
    for (let i = b.length - 1; i >= 0 && out.length < limit; i--) {
      const e = b[i];
      if (isAccessLogLine(e.line)) { if (access >= aCap) continue; access++; }
      out.push(e);
    }
    return out.reverse();
  }
  clear(key) {
    if (key) { this.buffers.delete(key); this.problemBuffers.delete(key); }
    else { this.buffers.clear(); this.problemBuffers.clear(); }
  }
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
/* BUILD 2049 (Item 1, D6): the connect-time freshness floor
 * (mobile freshPassMargin, build 2152: raised 60 s → 5 min
 * because core renewal fires at exp − 2 min). ONE predicate,
 * shared by the connect gate and the page copy. */
const MOZILLA_FRESH_PASS_MARGIN_MS = 5 * 60 * 1000;
function mozillaPassFreshEnough(passExpiresAt, nowMs) {
  const exp = Number(passExpiresAt) || 0;
  if (!exp) return false;
  return exp * 1000 >= (nowMs || Date.now()) + MOZILLA_FRESH_PASS_MARGIN_MS;
}
/* BUILD 2054 (F2): the traffic-proof window. After the TUN
 * rises, the core wakes on the first client connection and
 * establishes its session; the shell drives one real fetch
 * through the core's own proxy (the wake demand) and then
 * watches the core's OWN status counters for the session to
 * appear and carry bytes. 45 s is the bound — after it, the
 * failure is named from the core's status, never stamped
 * over (the owner's 2053 session sat at Connected with 0 B
 * up / 0 B down because nothing ever looked). */
const MOZILLA_TRAFFIC_PROOF_MS = 45000;
const MOZILLA_TRAFFIC_PROOF_POLL_MS = 1500;
/* The core's Mozilla-routed byte counters (StatusView
 * traffic: core/internal/proxy/traffic.go — `up`/`down` are
 * the Mozilla-routed bytes; direct_* are the client's own
 * direct routes and prove nothing about the session).
 * Returns null when the status carries no traffic block. */
function mozillaRoutedBytes(st) {
  if (!st || !st.traffic) return null;
  const up = Number(st.traffic.up) || 0;
  const down = Number(st.traffic.down) || 0;
  return up + down;
}
/* The core's affirmative session evidence in one status
 * read: a named upstream server AND a pass the core is
 * accepting tunnels on. A sleeping proxy (sleeping_since
 * set) is a live session at rest — it is NOT evidence of
 * absence, and callers must not demote on it. */
function mozillaSessionEvidence(st) {
  if (!st) return { upstream: '', accepting: false, sleeping: false };
  const proxy = st.proxy || {};
  const pass = st.pass || {};
  return {
    upstream: String(proxy.upstream || ''),
    accepting: pass.accepting !== false,
    sleeping: !!proxy.sleeping_since,
  };
}
/* The core's own failure words in one status read
 * (connect_failure / proxy.wake_error / pass.last_error —
 * all omitempty in the core's StatusView, so a non-empty
 * value is the core naming its last failed attempt). */
function mozillaStatusFailure(st) {
  if (!st) return '';
  return String(st.connect_failure || (st.proxy && st.proxy.wake_error) ||
    (st.pass && st.pass.last_error) || '');
}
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
  /* BUILD 2053 fix round 2 (NC-2): PARSE-based, mirroring the
   * sign-in view gate (signin-view-gate.cjs
   * mozillaSignInSuccessResult) exactly — the raw startsWith
   * test accepted PREFIX + '.evil.example/?code=…&state=…',
   * the C3 spoof surviving in this sibling parser. The URL
   * must parse, protocol https:, hostname exactly
   * accounts.firefox.com, pathname exactly the success path
   * (derived from the shared prefix literal, so the W7 drift
   * lock still governs it), and no non-default port. */
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  if (u.hostname !== 'accounts.firefox.com') return null;
  if (u.pathname !== new URL(MOZILLA_SIGNIN_SUCCESS_PREFIX).pathname) return null;
  if (u.port !== '') return null;
  const q = u.searchParams;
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
    /* BUILD 2049 (Item 1): the bootstrap handoff's generation
     * (mozilla_bootstrap.dart _generation) + the donor-start
     * window the self-cascade exemption keys on (D9). */
    this._bootstrapGen = 0;
    this._startingDonor = false;
    this._prepareFlight = null;
    /* BUILD 2049 WS-C (review H-6): the donor hooks app.js
     * wires (donorStartHook returns the controller it actually
     * started; donorStopHook performs that face's own stop
     * cleanup) + the face the CURRENT handoff started, so the
     * donor wait's reported-up check and the donor stop name
     * the SAME object the start started (the sing-box face
     * included — it is not CTRLS.v2ray). */
    this.donorStartHook = null;
    this.donorStopHook = null;
    this._activeDonorFace = null;
    /* Test seams (0/null = the mobile defaults): the donor
     * wait budget + poll cadence, and the settings reader. */
    this.donorWaitMs = 0; this.donorPollMs = 0;
    this.bootstrapSettings = null;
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
    const o = { ...(opts || {}), stdin: true, workDir: dirPath(this.cfg.folder) };
    /* BUILD 2054 (F2): the traffic proof rides ProcEngine's
     * extraProof seam — a fresh start earns Connected only
     * when the core's session demonstrably carries traffic.
     * A caller-supplied extraProof (none today) is chained
     * ahead of it, never replaced. */
    const prior = o.extraProof;
    o.extraProof = async () => {
      if (typeof prior === 'function') await prior();
      await this.mozillaTrafficProof();
    };
    return o;
  }
  async stop() {
    /* BUILD 2054 (F2): a stop supersedes an in-flight traffic
     * proof (D-7: it settles as a cancellation, not a proof
     * failure). */
    this._trafficProofFlight = (this._trafficProofFlight || 0) + 1;
    /* BUILD 2049 (Item 1, D9): a user stop cancels an in-flight
     * bootstrap handoff (its finally tears the donor down). */
    this.cancelPrepare();
    /* BUILD 2048J (M4) + BUILD 2053 (Mozilla, M4): stopping the
     * engine abandons an in-flight sign-in first (poll stops,
     * view closes) — a sign-in must never outlive the core it
     * is polling. Lifecycle teardown is NOT a deliberate user
     * cancel, so it settles LOCALLY without the core DELETE
     * (the reference cancels a session only on a deliberate
     * user act; the core's own 15-min bound ends abandoned
     * sessions). */
    await this.abandonSignInFlow().catch(() => {});
    /* BUILD 2056 (adversarial round 2, L2): NO renderer
     * proc.close-stdin before super.stop() any more. The
     * pre-close raced the host's exit-cause record: it closed
     * the core's stdin BEFORE proc.stop reached the host, so
     * a core that exited inside that window was recorded
     * before _stopRec could mark the record hostStopped —
     * and wireServiceEvents painted 'Failed' for a user stop
     * (WS-E2's marking race). The polite close is NOT lost:
     * proc.stop's own host path (_stopRec) closes stdin
     * FIRST, right after marking hostStopped, then waits the
     * grace — the core sees the same polite-stop sequence,
     * issued by the host in the order that records it
     * honestly. Marking hostStopped in the host's
     * close-stdin HANDLER instead was rejected on evidence:
     * the verb has a NON-stop caller — feedConfig closes a
     * just-started proc's stdin as the config-fed START flow
     * (ProcEngine._startImpl) — so a verb-level mark would
     * brand every config-fed proc's later genuine death a
     * host stop. (The 2048b/2048g "close-stdin precedes
     * proc.stop" locks are superseded by this paragraph;
     * the stdin:true spawn pipe they also lock is unmoved.) */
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
        /* BUILD 2054 (F2): adoption earns Connected with the
         * same traffic proof as a fresh start, in both capture
         * modes — in 2053 TUN-up alone stamped the owner's
         * session Connected while the core carried 0 bytes. */
        await this.mozillaTrafficProof();
      } catch (e) {
        try { if (this.tunRaised) await svc('tun.stop', { name: this.cfg.proc }); } catch {}
        this.tunRaised = false;
        this.running = false; engineState.set(this.engine, (e && e.cancelled) ? 'Idle' : 'Failed');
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
    /* BUILD 2053 (Mozilla, M2): the old host's CoreApi._json
     * invariant — every non-GET carries a JSON body, {} when
     * the caller has none; the core 415s a bodiless non-GET
     * before any handler runs (the 2052 sign-in DELETE went
     * out bare and never landed). GET stays bodiless.
     * BUILD 2053 fix round (M2 tightening): the {} default
     * applies only to methods that may carry a body
     * (POST/PUT/PATCH/DELETE) — a HEAD with a body is a
     * latent trap (undici throws on it); no current caller
     * issues HEAD, and now none can trip over the default. */
    const BODY_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
    const sendBody = body === undefined && BODY_METHODS.includes(String(method).toUpperCase()) ? {} : body;
    const r = await window.ember.httpLocal(method, path, sendBody,
      timeoutMs != null ? timeoutMs : MOZILLA_API_TIMEOUT_MS);
    /* BUILD 2052 (W5): the diagnosable trail — the 2043 lesson
     * is that SILENCE is the defect. Every Mozilla core API
     * call lands in service.log with method + path + status
     * (never the token, never bodies), so a sign-in attempt, a
     * locations fetch and a ping are provable from the log
     * alone — in the owner's 2051 log Mozilla vanished after
     * core start and nothing could be proven either way. */
    shellLogSvc('shell mozilla api ' + method + ' ' + path + ' -> ' + (r ? r.status : 'no-answer'));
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
  /* ---------- BUILD 2049 (Item 1): the bootstrap handoff —
   * the Android host's contract (mozilla_bootstrap.dart),
   * adopted per delta2049-mozilla D1–D9. Guardian refuses
   * Iranian egress with HTTP 451; while a donor route is
   * briefly up, the core fetches + persists a fresh pass, and
   * Mozilla then connects directly on the stored pass. One
   * successful prepare also persists the egress in the core
   * config, arming the core's own renewal ladder (D8). ------ */
  /* The persisted donor choice: the canonical settings object
   * app.js publishes (window.__emberSettings.mozillaBootstrap),
   * one of off|psiphon|v2ray|warp|relay, default 'off'. The
   * bootstrapSettings seam overrides it in the stub suites. */
  bootstrapDonor() {
    const s = this.bootstrapSettings || window.__emberSettings || {};
    const d = String(s.mozillaBootstrap || 'off');
    return ['off', 'psiphon', 'v2ray', 'warp', 'relay'].includes(d) ? d : 'off';
  }
  /* The donor's loopback SOCKS, derived LIVE (never a typed
   * address) from the engine _donorController actually starts,
   * on THIS platform: the ports are the Windows engines' own
   * ENGINE_CFG constants — Psiphon 10811 (its service-side
   * LocalSocksProxyPort), WARP = the emberwarp masque face
   * 20810 (mobile's cfwarp slot at 20870 has no Windows face
   * in 2049 — study D10 — so the warp donor rides the masque
   * face _startDonor starts; the Android constants 11808/20870
   * listen on nothing here and would strand every donor wait);
   * V2Ray's is the live xray.settings.socksPort (the canonical
   * settings' socksPort, default 10808). */
  donorSocksAddress(donor) {
    const s = this.bootstrapSettings || window.__emberSettings || {};
    switch (donor || this.bootstrapDonor()) {
      case 'psiphon': return '127.0.0.1:' + ENGINE_CFG.psiphon.socksPort;
      case 'v2ray': return '127.0.0.1:' + (Number(s.socksPort) || 10808);
      /* BUILD 2049 WS-C (review M-1): the warp donor's address
       * follows the LIVE emberwarp face pick — _startDonor
       * starts CTRLS.emberwarp, whose core is chosen at connect
       * time (pickCfg): usque listens on 10812, aether on
       * 20810. Hard-coding aether's port stranded every donor
       * wait whenever the pick was usque. */
      case 'warp': {
        const face = controllers.emberwarp;
        const cfg = face && typeof face.pickCfg === 'function' ? face.pickCfg() : ENGINE_CFG.aether;
        return '127.0.0.1:' + ((cfg && cfg.socksPort) || ENGINE_CFG.aether.socksPort);
      }
      default: return null;
    }
  }
  /* The ONE freshness predicate (mobile passFreshEnough): the
   * stored pass must have ≥ 5 minutes of life left. The
   * connect gate and the page copy both consult it, so they
   * can never disagree (D6). */
  passFreshEnough(passExpiresAt, nowMs) {
    return mozillaPassFreshEnough(passExpiresAt, nowMs);
  }
  async passReady() {
    try {
      const st = await this.guardianStatus();
      return mozillaPassFreshEnough(st && st.pass_expires_at, Date.now());
    } catch { return false; }
  }
  /* BUILD 2054 (F2): the traffic proof — the ONLY road to
   * the Connected word for Mozilla. The pre-2054 bar was
   * proc-alive + TUN-up (ENGINE_CFG verifySocks:false), so
   * the owner's 2053 session stamped Connected over a core
   * that never established a session (0 B up / 0 B down).
   * The proof: (1) drive ONE real HTTPS fetch through the
   * core's own proxy (127.0.0.1:10810) — the fetch is the
   * wake demand the lazy core establishes its session for,
   * and its success is itself traffic through the session;
   * (2) confirm on the core's OWN status: a named upstream,
   * a pass accepting tunnels, and the Mozilla-routed byte
   * counters past their baseline. A core failure word
   * (connect_failure / wake_error / pass.last_error) ends
   * the proof immediately, NAMED. The window is bounded
   * (MOZILLA_TRAFFIC_PROOF_MS); expiry throws a sentence
   * naming the last observed state. A user stop bumps
   * _trafficProofFlight (stop() below) and the proof exits
   * as a D-7 cancellation, never a failure. */
  async mozillaTrafficProof(opts) {
    const o = opts || {};
    const windowMs = o.windowMs || MOZILLA_TRAFFIC_PROOF_MS;
    const pollMs = o.pollMs || MOZILLA_TRAFFIC_PROOF_POLL_MS;
    const fetchProof = o.fetchProof || fetchThroughSocksProof;
    const flight = (this._trafficProofFlight || 0);
    const superseded = () => (this._trafficProofFlight || 0) !== flight;
    const cancelled = () => {
      const e = new Error('Mozilla traffic proof superseded by a stop.');
      e.cancelled = true;
      return e;
    };
    const t0 = Date.now();
    let base = null;
    try { base = mozillaRoutedBytes(await this.guardianStatus()); } catch { base = null; }
    let fetchOk = false, fetchErr = null;
    try { await fetchProof(ENGINE_CFG.mozilla.socksPort, 'Mozilla'); fetchOk = true; }
    catch (e) { fetchErr = e; }
    let lastStatus = null;
    for (;;) {
      if (superseded()) throw cancelled();
      let st = null;
      try { st = await this.guardianStatus(); } catch { st = null; }
      if (st) {
        lastStatus = st;
        const failure = mozillaStatusFailure(st);
        if (failure) {
          throw new Error('The Mozilla core reports its session is not carrying traffic: ' + failure);
        }
        const ev = mozillaSessionEvidence(st);
        const bytes = mozillaRoutedBytes(st);
        const moved = bytes !== null && (base === null ? bytes > 0 : bytes > base);
        if (ev.upstream && ev.accepting && (fetchOk || moved)) return st;
      } else if (fetchOk) {
        /* The fetch through the proxy passed — traffic is
         * proven even while the status API is unreachable. */
        return lastStatus;
      }
      if (Date.now() - t0 >= windowMs) break;
      await sleep(pollMs);
    }
    if (superseded()) throw cancelled();
    /* The fetch alone is a passed through-session proof
     * (the EmberWarp standard); the status confirmation may
     * simply lag the wake. */
    if (fetchOk) return lastStatus;
    const ev = mozillaSessionEvidence(lastStatus);
    let why;
    if (!lastStatus) why = 'the core did not answer its status API';
    else if (!ev.upstream) why = 'the core established no session (it names no upstream server)';
    else if (!ev.accepting) {
      why = 'the core is not accepting tunnels on its pass' +
        ((lastStatus.pass && lastStatus.pass.reason) ? ': ' + lastStatus.pass.reason : '');
    } else why = 'the core session carried no traffic';
    if (fetchErr) why += '; the proof fetch through the core proxy failed: ' + String((fetchErr && fetchErr.message) || fetchErr);
    throw new Error('Mozilla did not prove traffic within ' + Math.round(windowMs / 1000) + ' s — ' + why + '.');
  }
  /* Cancellation (D9): a direct user stop bumps the generation;
   * every await point in the handoff re-checks it. */
  cancelPrepare() { this._bootstrapGen++; }
  /* The self-cascade exemption (mobile cancelFromCascade, the
   * 2098 V-1 lesson): a stop cascade FROM THE DONOR ITSELF
   * during its own start (its connect stops "the other
   * engines", one of which is Mozilla) must not abort the
   * prepare; a cascade from any other engine, or a non-hook
   * caller (null), cancels. */
  cancelPrepareFromCascade(fromEngine) {
    if (this._startingDonor && fromEngine != null && fromEngine === this.bootstrapDonor()) return;
    this.cancelPrepare();
  }
  /* The donor lifecycle (D3): the shell starts the donor
   * engine itself, waits for it, and stops it in a finally.
   * Donor engines are the shell's own controllers: psiphon →
   * CTRLS.psiphon, v2ray → CTRLS.v2ray, warp → the cfwarp
   * face is not wired in this shell (D10), so the warp donor
   * drives CTRLS.emberwarp (the masque slot) and
   * donorSocksAddress reports THAT engine's SOCKS (20810) —
   * the address and the started engine are one pair; when a
   * cfwarp face lands, both change together. */
  _donorController(donor) {
    switch (donor) {
      case 'psiphon': return controllers.psiphon;
      case 'v2ray': return controllers.v2ray;
      case 'warp': return controllers.emberwarp;
      default: return null;
    }
  }
  /* The face the current handoff's donor runs on: the object
   * _startDonor actually started (the hook's return for v2ray —
   * CTRLS.v2ray or CTRLS.singbox), else the donor's nominal
   * controller. Wait and stop consult THIS, never a second
   * guess (review H-6). */
  _donorFace(donor) {
    return this._activeDonorFace || this._donorController(donor);
  }
  async _startDonor(donor) {
    const c = this._donorController(donor);
    if (!c) return 'Bootstrap via ' + donor + ' could not start.';
    this._startingDonor = true;
    this._activeDonorFace = null;
    /* BUILD 2054 (F2): OWNERSHIP, recorded before the start.
     * A donor face that is ALREADY RUNNING is the user's own
     * live session (startV2rayDonorFace returns it unchanged;
     * the other donors' start() is a no-op adoption) — the
     * handoff BORROWS it and _stopDonor must never stop it.
     * The pre-2054 finally killed the user's own V2Ray
     * connection after a Mozilla prepare (his 2053 session:
     * tun.stop + proc.stop on the xray he was using). Only a
     * face this handoff started itself is owned, and only an
     * owned face is ever stopped. */
    if (donor === 'v2ray') {
      const sb = controllers.singbox;
      this._donorBorrowed = !!((c && c.running) || (sb && sb.running));
    } else {
      this._donorBorrowed = !!(c && c.running);
    }
    try {
      if (donor === 'v2ray') {
        // The Xray donor needs a selected config — app.js hands
        // it through the controller seam before the handoff
        // (mozillaDonorStart hook) when it has one; the plain
        // start mirrors xray.connect() with the shell's current
        // selection prepared by the caller. WS-C (H-6): the hook
        // starts the v2ray FACE directly at controller level
        // (never the toggleConnect funnel) and RETURNS the
        // controller it started; its failure throws HERE, so
        // the handoff fails fast instead of burning the donor
        // wait on a failure the funnel already swallowed.
        if (typeof this.donorStartHook === 'function') {
          this._activeDonorFace = (await this.donorStartHook(donor)) || c;
        }
        else if (!c.running) throw new Error('no donor start hook');
      } else if (typeof c.start === 'function') {
        await c.start();
        this._activeDonorFace = c;
      } else if (typeof c.connect === 'function') {
        await c.connect();
        this._activeDonorFace = c;
      }
    } catch {
      return 'Bootstrap via ' + donor + ' could not start.';
    } finally {
      this._startingDonor = false;
    }
    return null;
  }
  async _stopDonor(donor) {
    /* BUILD 2054 (F2): a borrowed donor (the user's own live
     * session, see _startDonor) is left exactly as found —
     * the handoff never stops what it did not start. */
    if (this._donorBorrowed) {
      this._donorBorrowed = false;
      this._activeDonorFace = null;
      shellLogSvc('shell mozilla prepare: donor ' + donor +
        ' was already running before the handoff — borrowed, left running.');
      return;
    }
    const face = this._donorFace(donor);
    try {
      /* WS-C (H-6): the v2ray donor stops through app.js's
       * donorStopHook — the SAME cleanup the face's own funnel
       * stop performs (the started object, the ByeDPI hop, the
       * traffic session) — never a bare controller stop that
       * would leak the hop/session the direct start created. */
      if (donor === 'v2ray' && typeof this.donorStopHook === 'function') {
        await this.donorStopHook(donor, face);
        return;
      }
      if (!face) return;
      if (typeof face.stop === 'function') await face.stop();
      else if (typeof face.disconnect === 'function') await face.disconnect();
    } catch { /* cleanup only — a donor that will not stop must not mask the handoff's result */ }
    finally { this._activeDonorFace = null; }
  }
  /* Dual-proof donor wait (mobile _waitForDonor): up to 60 s,
   * polling every 600 ms, requiring BOTH the donor's own
   * reported-up state AND a successful TCP connect to its
   * SOCKS port. */
  async _waitForDonor(donor, gen) {
    const address = this.donorSocksAddress(donor);
    if (!address) return false;
    const port = Number(address.slice(address.lastIndexOf(':') + 1));
    /* WS-C (H-6): reported-up is read from the face that was
     * actually started (the sing-box face's running flag / the
     * shared 'v2ray' engineState word it paints), not from the
     * nominal donor controller — a sing-box donor leaves
     * CTRLS.v2ray.running false forever. */
    const c = this._donorFace(donor);
    const budget = this.donorWaitMs || 60000;
    const poll = this.donorPollMs || 600;
    const deadline = Date.now() + budget;
    while (Date.now() < deadline) {
      if (gen !== this._bootstrapGen) return false;
      const reportedUp = !!c && (c.running === true || isConnectedWord(engineState.get(c.engine)));
      if (reportedUp && window.ember && typeof window.ember.tcpPing === 'function') {
        const r = await window.ember.tcpPing('127.0.0.1', port, 2000)
          .catch(e => ({ ok: false, error: String(e.message || e) }));
        if (r && r.ok) return true;
      }
      await sleep(poll);
    }
    return false;
  }
  /* prepareIfNeeded({force}) — the mobile gate, verdict-
   * returning: {proceed} | {failed, message} | {cancelled}.
   * 'off' or a fresh pass (≥5 min) proceeds at once; force
   * re-fetches even while fresh (the manual Prepare). A bare
   * prepare is NEVER sent: the only sends carry the arranged
   * egress ({socks} from a donor this shell started, or
   * {relay:true} against a saved relay). */
  async prepareIfNeeded(opts) {
    const force = !!(opts && opts.force);
    const donor = this.bootstrapDonor();
    /* BUILD 2049 WS-C (review B-1): the core is ENSURED at
     * entry, before ANY dashboard call — passReady()'s
     * guardianStatus() does not start a stopped core (api()
     * throws status 0), so without this every donor/relay
     * prepare against a stopped core failed deterministically
     * ("Bootstrap via relay failed.") and aborted the connect.
     * Mirrors D7's paint-path adoption (paintMozillaAccount).
     * A core that cannot be started does not change the
     * verdict shape: the handoff below fails honestly at its
     * own step, so the ensure failure is logged, not thrown. */
    try { await this.ensureCoreRunning(); }
    catch (e) {
      shellLogSvc('shell mozilla prepare: ensureCoreRunning failed: ' +
        String((e && e.message) || e));
    }
    if (donor === 'off') {
      /* BUILD 2049 WS-C (review Low): a MANUAL Prepare with no
       * donor chosen can only honestly report the pass that
       * already exists — with a stale pass it must say a donor
       * must be chosen, never paint a false "prepared". The
       * connect gate (no force) proceeds as before. */
      if (!force) return { verdict: 'proceed' };
      if (await this.passReady()) return { verdict: 'proceed' };
      return { verdict: 'failed', message: 'No bootstrap donor is chosen and the stored pass is not fresh — choose a donor (or the relay) in the Bootstrap card first, or Prepare again once the pass is fresh.' };
    }
    if (!force && await this.passReady()) return { verdict: 'proceed' };
    if (this._prepareFlight) return this._prepareFlight;
    const p = this._prepareIfNeededImpl(donor, force);
    this._prepareFlight = p;
    const clear = () => { if (this._prepareFlight === p) this._prepareFlight = null; };
    p.then(clear, clear);
    return p;
  }
  async _prepareIfNeededImpl(donor, force) {
    const gen = ++this._bootstrapGen;
    try {
      if (donor === 'relay') {
        await this.prepareRelay();
        if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
        /* BUILD 2054 (F2): prepare CONFIRMS (see the donor
         * path below) — a relay prepare that landed no fresh
         * pass fails here, not at the owner's next connect. */
        if (!(await this.passReady())) {
          return { verdict: 'failed', message: 'Bootstrap via the relay finished, but the core still reports no fresh pass — the connect stops here instead of stamping a session that cannot exist.' };
        }
        return { verdict: 'proceed' };
      }
      try {
        const startError = await this._startDonor(donor);
        if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
        if (startError) return { verdict: 'failed', message: startError };
        const up = await this._waitForDonor(donor, gen);
        if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
        if (!up) {
          return { verdict: 'failed', message: 'Bootstrap via ' + donor + ' timed out — the donor did not come up.' };
        }
        await this.prepare(this.donorSocksAddress(donor));
        if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
        /* BUILD 2054 (F2): prepare CONFIRMS. A 200 from the
         * core's prepare is a claim, not a fact — the connect
         * proceeds only when the core's own status reports
         * the fresh pass (the ONE freshness predicate,
         * passReady). Without it, Mozilla would wake to no
         * usable pass and the session could never exist;
         * failing HERE names the real step instead of
         * stamping a dead connect downstream. */
        if (!(await this.passReady())) {
          return { verdict: 'failed', message: 'Bootstrap via ' + donor + ' finished, but the core still reports no fresh pass — the connect stops here instead of stamping a session that cannot exist.' };
        }
        return { verdict: 'proceed' };
      } finally {
        await this._stopDonor(donor);
      }
    } catch (e) {
      // Mobile build 2074: a plain sentence — the core's raw
      // message stays in the core's own diagnostics. ONE
      // exception: the relay precondition (the core's 400 "no
      // Worker relay is saved…") is the sentence the user must
      // act on, so it surfaces (delta2049-mozilla §5 test).
      if (gen !== this._bootstrapGen) return { verdict: 'cancelled' };
      if (donor === 'relay' && e && e.status === 400) {
        return { verdict: 'failed', message: String(e.message || e) };
      }
      return { verdict: 'failed', message: 'Bootstrap via ' + donor + ' failed.' };
    }
  }
  /* prepare(socks) — the ONLY donor send: {socks}. The bare-{}
   * first attempt of the old shape is DELETED (D2): a bare
   * prepare is contract-bound to the core's 400 egress demand
   * and is never sent. */
  async prepare(donorSocks) {
    if (!donorSocks) {
      throw new Error('Mozilla bootstrap prepare needs an arranged egress (a donor SOCKS or the saved relay) — a bare prepare is never sent.');
    }
    return this.api('POST', '/api/bootstrap/prepare', { socks: donorSocks }, MOZILLA_API_SLOW_TIMEOUT_MS, 'Prepare');
  }
  /* The relay path (D5): save the pair in the core (its
   * owner-only config; status reports only relay_url +
   * relay_key_set), then prepare with {relay:true}. The core's
   * precondition 400 ("no Worker relay is saved…") surfaces
   * verbatim — it is the sentence the user must act on. */
  async saveRelay(url, key) {
    return this.api('POST', '/api/bootstrap/relay', { url: String(url || ''), key: String(key || '') }, MOZILLA_API_TIMEOUT_MS, 'Prepare');
  }
  async prepareRelay() {
    return this.api('POST', '/api/bootstrap/prepare', { relay: true }, MOZILLA_API_SLOW_TIMEOUT_MS, 'Prepare');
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
      /* BUILD 2054 (F2): the re-proof is the traffic proof —
       * the restarted proxy must demonstrably carry traffic
       * on the new location before Connected stands again
       * (the pre-2054 re-proof accepted a merely-answering
       * dashboard). */
      await this.mozillaTrafficProof();
    } catch (e) {
      if (e && e.cancelled) {
        if (!this.running) engineState.set(this.engine, 'Idle');
        throw e;
      }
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
   * finally) and by abandonSignInFlow, so no outcome — success,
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
  /* BUILD 2053 (Mozilla, M4): the cancel semantics are SPLIT,
   * per the reference contract — a core sign-in session is
   * DELETE'd ONLY on a deliberate user act:
   *   (1) the user closes the sign-in view before completion
   *       (the flow's !viewResult branch),
   *   (2) a superseding newer sign-in (the flow's
   *       viewResult.superseded branch),
   *   plus an in-app answer-prompt DISMISSAL by the user.
   * EVERY other exit settles locally via abandonSignInFlow()
   * or by simply throwing out of the flow — no DELETE; the
   * core's own 15-min bound ends abandoned sessions.
   *
   * BUILD 2053 fix round (W7): the deliberate-cancel METHOD
   * that stood here (cancelSignInFlow) had zero callers —
   * the page has no user-facing sign-in cancel control; the
   * view's own close button IS the user cancel surface and
   * it lands in branch (1) inside the flow. The dead method
   * is REMOVED so no future maintainer can wire a control
   * to the wrong variant: the deliberate DELETE paths live
   * INSIDE _runSignInFlow (view close, supersede, prompt
   * dismissal — all via _deleteSignInSession directly), and
   * lifecycle teardown (engine stop / page-leave) uses
   * abandonSignInFlow below, which never DELETEs. */
  /* abandonSignInFlow() is LIFECYCLE TEARDOWN (page-leave in
   * app.js render(), engine stop() above): stop following the
   * flow — flag it so its poll loop / prompt race settles
   * locally within a tick, close the sign-in view — WITHOUT
   * the core DELETE. The core session is left for the core's
   * own 15-minute sign-in bound, exactly as the reference
   * client's dispose() leaves it. */
  async abandonSignInFlow() {
    const ctx = this._signInCtx;
    this._closeSignInView(ctx ? ctx.viewId : undefined);
    if (!ctx) return;
    ctx.cancelled = true;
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
     * listen-unverifiable error. (BUILD 2053, M4: that failure
     * settles the flow locally — no core DELETE; see the pin
     * check in the poll loop.) */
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
        /* BUILD 2053 (M4): no auth_url is NOT a deliberate user
         * act — settle locally, no DELETE (the core's 15-min
         * bound ends the abandoned session). Supersedes the
         * pre-2053 G5 (N4) delete-on-hand-off-failure shape. */
        if (!url) { throw new Error(current.message || 'The core returned no sign-in link.'); }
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
          /* BUILD 2053 (M4): a bridge/open failure is not a
           * deliberate user act — settle locally, no DELETE. */
          if (!openExternal) { throw new Error('No sign-in view or browser bridge available — cannot open Mozilla\'s sign-in page.'); }
          const opened = await openExternal(url);
          if (opened === false) { throw new Error('Mozilla\'s sign-in page could not be opened in your browser.'); }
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
            /* BUILD 2053 (M4) + fix round (W7): the flag's
             * only setter is abandonSignInFlow() (lifecycle
             * teardown), which never sends a DELETE — the
             * deliberate DELETE acts are the flow-internal
             * branches below (view close, supersede, prompt
             * dismissal). This branch only settles. */
            throw new Error('Mozilla sign-in cancelled.');
          }
          /* BUILD 2048 (A-7) + BUILD 2053 (M4): an unverifiable
           * pin fails the flow with the getter's error, exactly
           * like a proven listen change — but NEITHER deletes
           * the core session: a listen-pin failure is not a
           * deliberate user act, so the flow settles locally
           * and the core's 15-min bound ends the session. */
          let baseNow;
          try { baseNow = await mainBaseNow(); }
          catch (e) { throw e; }
          if (baseNow !== pinnedBase) {
            throw new Error('The Mozilla core dashboard listen changed during sign-in (was ' + pinnedBase +
              ', now ' + baseNow + ') — the sign-in was cancelled rather than polling a dead port.');
          }
          if (!viewHandled && viewSettled) {
            viewHandled = true;
            if (viewResult && typeof viewResult.viewId === 'number') ctx.viewId = viewResult.viewId;
            /* BUILD 2053 (M4): a view BRIDGE error is not a
             * deliberate user act — settle locally, no DELETE. */
            if (viewError) { throw viewError; }
            if (viewResult && viewResult.superseded) {
              /* G5 (N1) + BUILD 2053 (M4) rule (3): a NEWER
               * sign-in invoke replaced this flow's window — a
               * superseding sign-in IS one of the three
               * deliberate DELETE acts. Hand the core session
               * back (DELETE) and say exactly what happened —
               * never the false "window was closed" cancel,
               * never a success. */
              await this._deleteSignInSession(ctx);
              throw new Error('This sign-in was replaced by a newer sign-in window — the newer one owns the sign-in now.');
            }
            if (!viewResult) {
              /* BUILD 2053 (M4) rule (1): the user closed the
               * view with no success — a deliberate user act:
               * DELETE the core session and settle honestly. */
              await this._deleteSignInSession(ctx);
              throw new Error('The sign-in window was closed before Mozilla verified the sign-in.');
            }
            /* BUILD 2053 (M4): an answer hand-off failure is
             * not a deliberate user act — settle locally, no
             * DELETE. */
            try { await this.signInAnswerBrowser(ctx.id, viewResult); }
            catch (e) { throw e; }
          }
          /* BUILD 2053 (M4): the deadline is the core's own
           * 15-min bound mirrored — timing out is NOT a
           * deliberate user act: settle locally, no DELETE. */
          if (Date.now() >= deadline) { throw timeoutError(); }
          try {
            last = await this.signInState(ctx.id);
            emit(last);
            if (last && (last.step === 'done' || last.step === 'failed' || last.step === 'cancelled')) { current = last; break; }
          } catch (e) {
            /* BUILD 2053 (M4): a poll error never deletes; at
             * the deadline it settles the flow locally. */
            if (Date.now() >= deadline) { throw e; }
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
              /* BUILD 2053 (M4): a prompt TIMEOUT is not a
               * deliberate act — settle locally, no DELETE. */
              if (outcome.kind === 'timeout') { throw timeoutError(); }
              if (outcome.kind === 'cancelled') {
                /* The flag's only setter is abandonSignInFlow()
                 * (W7) — lifecycle teardown, no DELETE was or
                 * will be sent for this exit. This branch only
                 * settles. */
                throw new Error('Mozilla sign-in cancelled.');
              }
              const value = outcome.value;
              if (value == null || String(value).trim() === '') {
                /* BUILD 2053 (M4): an in-app answer-prompt
                 * DISMISSAL by the user IS a deliberate act —
                 * keep the DELETE here. */
                await this._deleteSignInSession(ctx);
                throw new Error('Mozilla sign-in cancelled — the code prompt was dismissed.');
              }
              /* BUILD 2053 (M4): a failed answer hand-off is
               * not a deliberate act — settle locally, no DELETE. */
              try { await this.signInAnswer(ctx.id, value); }
              catch (e) { throw e; }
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
          if (Date.now() >= deadline) { throw timeoutError(); }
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
   * the old host's 150 s-class window, not its 30 s default).
   * BUILD 2055 (WS1): the core now STREAMS the answer (NDJSON,
   * one LocationPing line per location as it completes, a
   * final {"done":true,...} line) and the shell renders each
   * row as its result lands via onPing(record) — the reference
   * client's shape, replacing the all-or-nothing blocking call
   * whose 409-or-2-minute silence was the 2054 defect. A pass
   * failure is a whole 409 JSON answer BEFORE any stream: it
   * throws with the core's own words (api()'s extraction) and
   * .status set, exactly as the batch path did. When the
   * stream bridge is unavailable (an older preload, the stub
   * suites), fall back to the batch api() call and feed its
   * locations through onPing in order. */
  async pingLocations(codes, onPing) {
    const body = { codes: codes || [] };
    if (!window.ember || typeof window.ember.httpLocalStream !== 'function') {
      const res = await this.api('POST', '/api/locations/ping', body, MOZILLA_PING_TIMEOUT_MS, 'Ping');
      if (typeof onPing === 'function') {
        const list = Array.isArray(res) ? res : ((res && res.locations) || []);
        for (const rec of list) { if (rec && rec.code) onPing(rec); }
      }
      return res;
    }
    let done = null;
    let measured = 0;
    const r = await window.ember.httpLocalStream('POST', '/api/locations/ping', body, MOZILLA_PING_TIMEOUT_MS, line => {
      let rec = null;
      try { rec = JSON.parse(line); } catch { return; /* a partial/garbled line is skipped, never fatal */ }
      if (!rec) return;
      if (rec.done) { done = rec; return; }
      if (rec.code) {
        measured++;
        if (typeof onPing === 'function') onPing(rec);
      }
    });
    /* The diagnosable trail, same as api() (2052 W5): the ping
     * call lands in service.log with its final status. */
    shellLogSvc('shell mozilla api POST /api/locations/ping -> ' + (r ? r.status : 'no-answer'));
    if (!r || r.status === 0) throw new Error('Mozilla core dashboard unreachable (the core may not be running).');
    if (r.status !== 200) {
      const msg = (r.json && (r.json.error || r.json.message)) || r.text || ('HTTP ' + r.status);
      const e = new Error('Mozilla core dashboard: ' + msg);
      e.status = r.status;
      throw e;
    }
    /* BUILD 2055 (adversarial-review fix W1): a stream that
     * ends WITHOUT its {"done":true} line is truncated — the
     * core never said the measurement completed, so the
     * partial rows already painted via onPing stand as
     * partial, but the run itself is an ERROR, never a
     * fabricated success. (The batch fallback above is
     * unaffected: it has no stream to truncate.) */
    if (!done) {
      throw new Error('Mozilla ping stream ended before completion: the core closed the stream without its done line after ' +
        measured + ' location(s) — the results shown are partial.');
    }
    return done;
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

/* URnetwork REAL SDK engine (UI-S-B2 task 10) — the ur.*
 * contract (its 2049 shape was the Go service's ur.go, retired
 * with the service in BUILD 2050; the shape below is unchanged):
 *   ur.status {} → {available, reason?, connected, country?,
 *     tunneled, state, lastError?} — state is the connect state
 *     machine: idle | connecting | connected | failed.
 *   ur.connect {apiKey, country?} → urStatus (apiKey = the vault
 *     `urn_` key, handed per connect, never stored by the
 *     host). ASYNCHRONOUS (FIX-ADV B1): the call validates,
 *     kicks the attempt off and returns the current state word
 *     at once ('connecting'); the outcome arrives via ur.status
 *     polling — never treat this call's return as the result.
 *   ur.disconnect {} → urStatus (cancels an in-flight attempt
 *     and wins over it)
 *   ur.countries {apiKey?} → [{id, name}]
 * BUILD 2050 (B-UR decided): the backend is the host's
 * ur-manager driving bringyour's vendor CLI; when the CLI is
 * absent the status resolves available:false with the honest
 * reason, which the page surfaces verbatim; managed profiles
 * remain the working path.
 * tunneled is reported honestly (migration maps §2.9a): it
 * means the CLI's SOCKS front answers AND a through-SOCKS
 * fetch has passed for this session — Connected is never
 * painted on a spawn alone. */
class UrEngineController {
  constructor() { this.engine = 'urnetwork-sdk'; }
  async status() { return svc('ur.status', {}); }
  /* BUILD 2052 (W5 observability): the renderer-side UR trail.
   * The host's ur-manager logs its own attempt lines, but the
   * SHELL's calls were silent — in the owner's 2051 log UR is
   * absent entirely, so "never attempted" and "attempted and
   * swallowed" were indistinguishable. Every ur.* call from
   * the shell now logs its verb + outcome state (never the
   * key), mirroring the Mozilla api() trail. */
  async connect(apiKey, country) {
    const params = { apiKey };
    if (country) params.country = country;
    shellLogSvc('shell ur connect requested (country: ' + (country || 'best available') + ')');
    try {
      const r = await svc('ur.connect', params);
      shellLogSvc('shell ur connect accepted state=' + (r && r.state ? r.state : 'unknown') +
        (r && r.lastError ? ' error=' + r.lastError : ''));
      return r;
    } catch (e) {
      shellLogSvc('shell ur connect refused: ' + String((e && e.message) || e));
      throw e;
    }
  }
  async disconnect() {
    shellLogSvc('shell ur disconnect requested');
    return svc('ur.disconnect', {});
  }
  async countries(apiKey) {
    try {
      const r = await svc('ur.countries', apiKey ? { apiKey } : {});
      shellLogSvc('shell ur countries -> ' + (Array.isArray(r) ? r.length + ' countr(ies)' : 'no list'));
      return r;
    } catch (e) {
      shellLogSvc('shell ur countries failed: ' + String((e && e.message) || e));
      throw e;
    }
  }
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
      this.timer = telemetryEvery(() => { this.tick().catch(() => {}); }, 5000);
      this.tick().catch(() => {});
    } else if (!live && this.timer) {
      this.timer.stop(); this.timer = null; this.last = null;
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
/* BUILD 2049 WS-C (review H-5): the F-15a session-owner
 * discipline as ONE helper, shared by reconcile() and the
 * funnel's re-read. Several engines can be ProcEngines over
 * ONE service proc (v2ray + urnetwork over 'xray'); the proc's
 * live session BELONGS to exactly one face — the one whose
 * connect started it. While a session is live that face is
 * the one marked running; with no live face (boot), the owner
 * is opts.sessionEngine when it is one of the proc's faces,
 * else the proc's first face — reconcile()'s exact rule. */
function procFaceInstances(proc) {
  const out = [];
  const seen = new Set();
  for (const c of Object.values(controllers)) {
    if (c instanceof ProcEngine && c.cfg && c.cfg.proc === proc && !seen.has(c)) {
      seen.add(c); out.push(c);
    }
  }
  return out;
}
function procSessionOwner(proc, opts) {
  const faces = procFaceInstances(proc);
  if (!faces.length) return null;
  if (faces.length === 1) return faces[0].engine;
  const running = faces.find(c => c.running);
  if (running) return running.engine;
  const want = opts && opts.sessionEngine;
  if (want && faces.some(c => c.engine === want)) return want;
  return faces[0].engine;
}
async function proveProcLive(c, opts) {
  /* WS-C (H-5): when the caller names a session context
   * (opts.sessionEngine — the funnel's re-read and reconcile
   * both do), a face that does not own the proc's session
   * proves NOTHING from it: the shared proc's TUN/SOCKS proofs
   * belong to the owner's session, never to a sibling face. */
  if (opts && opts.sessionEngine !== undefined) {
    const owner = procSessionOwner(c.cfg.proc, opts);
    if (owner && owner !== c.engine) return false;
  }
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
/* BUILD 2049 (Item 4, D-2): the per-engine REAL-STATE re-reads
 * — the same proof-grade functions reconcile() uses at boot,
 * factored so toggleConnect's post-failure resolution calls
 * the SAME code (one truth, two callers). Each returns
 * {word, running, detail?} painted from the engine's own state
 * surface, or null when no surface answered. 'Connected' is
 * returned only on the engine's own proof-grade reading. */
async function readProcRealState(c, opts) {
  const o = opts || {};
  try {
    if (typeof c.pickCfg === 'function') c.cfg = c.pickCfg();
    /* WS-C (H-5): a face that does not own the proc's session
     * reads NOT-connected outright — not 'Connecting' off the
     * sibling's live-but-unproven proc either (that misreading
     * is what suppressed the failure dialog in the review's
     * repro: the dialog never opened for the failed face). */
    if (o.sessionEngine !== undefined) {
      const owner = procSessionOwner(c.cfg.proc, o);
      if (owner && owner !== c.engine) {
        return { word: 'Idle', running: false, detail: 'the live ' + c.cfg.proc + ' session belongs to ' + owner };
      }
    }
    if (await proveProcLive(c, o)) return { word: 'Connected', running: true };
    const st = await svc('proc.state', { name: c.cfg.proc }).catch(() => null);
    if (st && st.running) return { word: 'Connecting', running: false, detail: 'the process is running but its proofs did not pass' };
    return { word: 'Idle', running: false };
  } catch {
    // A proof threw (e.g. the SOCKS fetch failed): the proc may
    // still be alive — report its process truth, never a
    // fabricated Connected.
    const st = await svc('proc.state', { name: c.cfg.proc }).catch(() => null);
    if (st && st.running) return { word: 'Connecting', running: false, detail: 'the process is running but unproven' };
    if (st) return { word: 'Idle', running: false };
    return null;
  }
}
async function readWgRealState(wg) {
  try {
    const st = await wg.state();
    const running = !!(st && (st.running === true || /^running$/i.test(String(st.state || ''))));
    if (!running) return { word: 'Idle', running: false };
    await directFetchProof(wg.engine + ' (re-read)');
    return { word: 'Connected', running: true };
  } catch (e) {
    const st = await wg.state().catch(() => null);
    const running = !!(st && (st.running === true || /^running$/i.test(String(st.state || ''))));
    if (running) return { word: 'Connecting', running: false, detail: 'the tunnel is running but the fetch proof did not pass' };
    if (st) return { word: 'Idle', running: false };
    return null;
  }
}
async function readLanternRealState() {
  const lantern = controllers.lantern;
  try {
    const word = await lantern._statusWord();
    if (word) {
      const paint = lanternPaintWord(word);
      return { word: paint || 'Connecting', running: word === 'connected', detail: 'daemon reported "' + word + '"' };
    }
  } catch { /* fall through to the daemon-process reading */ }
  const st = await lantern.daemonState().catch(() => null);
  if (st) return { word: st.running ? 'Connecting' : 'Idle', running: false, detail: 'daemon process ' + (st.running ? 'running, VPN word unknown' : 'not running') };
  return null;
}
async function readOpenVpnRealState() {
  const ovpn = controllers.openvpn;
  const st = await ovpn.state().catch(() => null);
  if (!st) return null;
  const word = typeof st.state === 'string' ? st.state : '';
  if (st.connected === true || isConnectedWord(word)) return { word: 'Connected', running: true };
  if (word === 'auth') return { word: 'Needs auth', running: true };
  if (word === 'starting' || word === 'connecting') return { word: 'Connecting', running: false };
  if (word === 'failed' || word === 'exited') return { word: 'Failed', running: false, detail: st.message || ('session ' + word) };
  return { word: 'Idle', running: false };
}
async function readMozillaRealState(opts) {
  const moz = controllers.mozilla;
  const base = await readProcRealState(moz, opts);
  // D-9d: the re-read includes the dashboard's own session
  // word when the core answers.
  try {
    const st = await moz.guardianStatus();
    if (st && (st.connect_failure || (st.proxy && st.proxy.wake_error))) {
      return { word: 'Failed', running: false, detail: String(st.connect_failure || st.proxy.wake_error) };
    }
    /* BUILD 2054 (F2): a Connected re-read must be backed
     * by the core's own session evidence. The pre-2054 read
     * consulted the status only for failure fields, so a
     * core that answered while holding NO session (no
     * upstream named) still re-stamped Connected over the
     * owner's dead tunnel. An answered status naming no
     * upstream — and not merely asleep (a sleeping proxy is
     * a live session at rest; it wakes on the next
     * connection and its wake failure, if any, arrives as
     * wake_error above) — means there is no session,
     * whatever the proc/TUN proofs say. */
    if (base && isConnectedWord(base.word) && st) {
      const ev = mozillaSessionEvidence(st);
      if (!ev.upstream && !ev.sleeping) {
        return { word: 'Failed', running: false, detail: 'the Mozilla core reports no live session (it names no upstream server) — the tunnel was up but no session was established' };
      }
    }
    if (base && st) base.detail = ((base.detail || '') + ' core status answered').trim();
  } catch { /* dashboard silent — the proc reading stands */ }
  return base;
}
/* The funnel's one re-read entry (app.js resolveFromRealState
 * calls this): dispatch by engine to its §3 surface. */
async function readRealState(engine, opts) {
  const c = controllers[engine];
  if (!c) return null;
  if (engine === 'lantern') return readLanternRealState();
  if (engine === 'openvpn') return readOpenVpnRealState();
  if (engine === 'warp') return readWgRealState(c.wg);
  if (engine === 'wireguard') return readWgRealState(c);
  if (engine === 'mozilla') return readMozillaRealState(opts);
  if (c instanceof ProcEngine) return readProcRealState(c, opts);
  return null;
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
  /* WS-C (H-5): the owner table comes from the shared
   * procSessionOwner helper — the same keying the funnel's
   * re-read applies, so boot adoption and post-failure
   * resolution can never disagree about whose session a proc
   * is. (At boot no face is marked running, so the helper
   * reduces to the F-15a rule: sessionEngine if it is a face,
   * else the first face.) */
  const procOwner = {};
  for (const c of Object.values(controllers)) {
    if (c instanceof ProcEngine && c.cfg && c.cfg.proc && procOwner[c.cfg.proc] === undefined) {
      if (procFaceInstances(c.cfg.proc).length > 1) procOwner[c.cfg.proc] = procSessionOwner(c.cfg.proc, o);
    }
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
        // BUILD 2049 (D-1): the REAL parser — the daemon's bare
        // string word, noted into the truthful running accessor.
        const word = lanternStatusWord(await lantern.call('GET', '/vpn/status'));
        lantern._noteStatusWord(word);
        const paint = lanternPaintWord(word);
        if (paint) engineState.set('lantern', paint);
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
      /* BUILD 2056 (WS-E2, E2b): the exit renders by CAUSE
       * (E2a), not by the bare code. A host stop is a stop: it
       * pushes the named stopped line — never "[exit code -1]"
       * — and NEVER paints 'Failed' below (a deliberate
       * teardown is not a failure; the stopped line also
       * carries no problem-class word, so it stays out of the
       * report's Problems blocks). A signal death names the
       * signal, stays problem-class via 'exit', and paints as
       * today. Numeric exits render "[exit code N]" exactly as
       * before, and an event with no cause (an older host)
       * takes that same numeric path unchanged. */
      const exitCause = ev.data ? ev.data.cause : null;
      if (ev.data && exitCause === 'host-stop') {
        logs.push(ev.data.name || 'proc', '[stopped by the host]');
      } else if (ev.data && exitCause === 'signal') {
        logs.push(ev.data.name || 'proc', '[exit: terminated by signal ' + (ev.data.signal || 'unknown') + ']');
      } else if (ev.data) {
        logs.push(ev.data.name || 'proc', '[exit code ' + ev.data.code + ']');
      }
      // BUILD 2048 (item 2): LanternEngine is not a ProcEngine
      // (no cfg.proc), so the loop below never sees lanternd's
      // exit — handle it explicitly: the local daemonRunning
      // flag clears, and a daemon that died mid-session paints
      // the engine Failed instead of leaving a stale Connected.
      // BUILD 2056 (WS-E2): a HOST stop of the daemon is a stop,
      // not a death — the flag clears, no Failed paint.
      if (ev.data && ev.data.name === 'lanternd' && controllers.lantern) {
        const word = String(engineState.get('lantern') || '').trim().toLowerCase();
        controllers.lantern.daemonRunning = false;
        if (exitCause !== 'host-stop' && (word === 'connected' || word === 'connecting')) engineState.set('lantern', 'Failed');
      }
      const seenExit = new Set();
      for (const [name, c] of Object.entries(controllers)) {
        if (!c || seenExit.has(c)) continue; // scan F-9: the shared WarpEngine sits under two keys — handle it once
        seenExit.add(c);
        if (c.cfg && ev.data && ev.data.name === c.cfg.proc && c.running) {
          c.running = false;
          const word = (exitCause === 'host-stop' || ev.data.code === 0) ? 'Idle' : 'Failed';
          engineState.set(name, word);
          if (Array.isArray(c.faceEngines)) for (const f of c.faceEngines) if (f !== name) engineState.set(f, word);
        }
      }
    }
    /* BUILD 2056 (WS-B, B3): WARP probe progress rides the
     * same host event stream — routed to the warp face's
     * in-flight page scan sink. */
    if (ev.event === 'wg.probeProgress' && ev.data) {
      if (controllers.warp && typeof controllers.warp.noteScanProgress === 'function') {
        controllers.warp.noteScanProgress(ev.data);
      }
    }
    if (ev.event === 'ovpn.state' && ev.data) {
      logs.push('openvpn', JSON.stringify(ev.data));
      controllers.openvpn.onStateEvent(ev.data);
    }
    /* BUILD 2050 SCAN R2-02: no 'service.state' branch — the
     * host emits no such event in 2050 (in 2049 it fed the
     * problem report's service snapshot and boot reconciliation;
     * both now take the host truth directly). A stray event of
     * that name lands nowhere, by design. */
  });
}
window.EmberControllers = { controllers, engineState, wireServiceEvents, ENGINE_CFG, parseStage, parseAetherStage, masqueScanDeadlineMs, isConnectedWord, sanitizeWgName, reconcile, captureProxyMode, exePath, dirPath, warpConfigFromProfile, feedConfig, waitProcRunning, waitSocksAnswer, waitWgRunning, waitTunUp, buildPsiphonConfig, parsePsiphonNotice, PSIPHON_MLM, ProcEngine,
  /* BUILD 2049: Item 1 (Mozilla bootstrap predicate), Item 3
   * (Aether ladder/parser/probe surface), Item 4 (the real-state
   * re-read + the Lantern wire-shape parser). */
  MOZILLA_FRESH_PASS_MARGIN_MS, mozillaPassFreshEnough, lanternStatusWord, lanternPaintWord, readRealState,
  /* BUILD 2052: W1 cannot-start class, W3 WARP endpoint rotation. */
  CANNOT_START_EXITS, cannotStartVerdict, cannotStartError, cannotStartFromMessage,
  WARP_ENDPOINT_FALLBACKS, warpEndpointCandidates,
  /* BUILD 2053: W1 probe scan surface + W2 dial order. */
  WARP_KNOWN_ENDPOINTS, WARP_PROBE_FRESH_MS, warpDialOrder, warpScanCandidatesFor,
  /* BUILD 2055: WS2 attempt set (verified winners before fallbacks, winner run bounded by B3). */
  warpAttemptSet, WARP_MAX_WINNER_ATTEMPTS,
  /* BUILD 2056: WS-B plain-language scan surface (B1/B2). */
  warpScanPlainError, warpTunSessionLabel,
  /* BUILD 2056: WS-C log-line classes (C3). */
  isProblemLogLine, isAccessLogLine,
  MASQUE_RUNGS, masqueLadder, AETHER_REGISTER_RUNGS, aetherRegisterLadder, aetherIdentityValid,
  /* BUILD 2053: A3 register budgets + dead-rung memory key. */
  AETHER_REGISTER_BUDGET_MS, AETHER_REGISTER_RUNG_BUDGET_MS, AETHER_REGISTER_DEAD_KEY,
  AETHER_REGISTER_DEAD_TTL_MS,
  AETHER_SCAN_MODES, aetherCandidateFromLine, aetherProbeFailureReason,
  isAetherDataPlaneRetry, isAetherDataPlaneProof, isAetherIdentityRefusal, aetherDataProbe, aetherTraceVerdict,
  AETHER_TLS_SEMI_PYTHON_ENV, LANTERN_CONNECT_BUDGET_MS, LANTERN_DISCONNECT_BUDGET_MS,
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
