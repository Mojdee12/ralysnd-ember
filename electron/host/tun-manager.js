'use strict';
/* BUILD 2050 (R-13/R-14) — tun-manager: the host successor of
 * the Go service's TUN session manager (core/cmd/ember-service/
 * tun.go). It owns the system's capture session for whichever
 * engine is up. A session is the bundled ember-tun-bridge
 * helper (UNCHANGED binary, R-14 — it holds a session with the
 * FirefoxVPNTun service and forwards the system to the
 * engine's SOCKS proxy; its own ensureService/hello-update
 * duties stay inside it per R-14's named exception); the
 * helper's stdout line protocol — "UP <adapter> index=<i> ...",
 * "DOWN <reason>", "ERROR <code> <message>" — is the session's
 * own confirmation, and this manager turns it into plain state
 * plus the adapter's real byte counters.
 *
 * Carried verbatim from tun.go:
 *   - spawn through proc-manager as proc `tun-<name>` with
 *     `-proxy 127.0.0.1:<port>` + one `-skip <exe>` per skip,
 *     stdin held (the bridge holds its session while stdin
 *     stays open);
 *   - the UP/DOWN/ERROR state machine; stderr lines are stage
 *     chatter tracked SEPARATELY (lastStderrLine) and never
 *     overwrite the recorded ERROR line (lastErrorLine) — the
 *     L3 discipline;
 *   - state reconciliation against the bridge's exit record
 *     (a bridge that died on its own never leaves a stale "up");
 *   - generation+PID-guarded stop (H-3 + re-review N-3): a stop
 *     acts on the session it captured, never on a newer session
 *     installed under the same proc name during the stop;
 *   - byte counters as DELTAS from the UP baseline, read via
 *     adapterBytes(ifIndex) — GetIfEntry2's successor (below);
 *   - `tun.state` event payloads unchanged (R-33).
 *
 * adapterBytes seam: deps.adapterBytes(ifIndex) →
 * {up, down, ok} | null. The shipped default on Windows reads
 * the adapter's InOctets/OutOctets through GetIfEntry2
 * (iphlpapi, via koffi — the stats_windows.go shape: up =
 * OutOctets, down = InOctets). That live Windows read cannot
 * execute in a Linux dev/test host; it is a §2.9 tier-(b)
 * proof, named in the workstream record — the suite drives
 * the seam with fixtures in the GetIfEntry2 result shape. */
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;   // manager.go nameRe (tun.go uses it too)
const { TUN_SERVICE_NAME } = require('./win-service');

function bridgeFailureMessage(ps, lastErrorLine) {
  const detail = lastErrorLine || ps.lastErrorLine || ps.lastError || '';
  if (detail) return 'the TUN bridge exited (code ' + ps.exitCode + '): ' + detail;
  return 'the TUN bridge exited (code ' + ps.exitCode + ')';
}

/* The Windows adapter-counter read (stats_windows.go's
 * successor). MIB_IF_ROW2 offsets, pinned authoritatively by
 * a Go offsetof print against the core's pinned
 * golang.org/x/sys v0.49.0 windows.MibIfRow2 (BUILD 2057,
 * M-1): InterfaceIndex at 8 (after InterfaceLuid 8 bytes),
 * InOctets at 1208, OutOctets at 1280. (The pre-2057 reads at
 * 56/88 landed inside the Alias string at 28 — the counters
 * were alias bytes, not octets.) Fails soft ({ok:false})
 * whenever the FFI leg is unavailable — counters are
 * additive evidence, never a state input. */
const IF_ROW2_IN_OCTETS_OFF = 1208;
const IF_ROW2_OUT_OCTETS_OFF = 1280;
function win32AdapterBytes(opts) {
  opts = opts || {};
  let lib = null, loadError = null;
  function load() {
    if (lib || loadError) return lib;
    try {
      const koffi = opts.koffi || require('koffi');
      const iphlp = koffi.load('iphlpapi.dll');
      lib = { koffi,
        GetIfEntry2: iphlp.func('uint32 __stdcall GetIfEntry2(void *Row)'),
      };
    } catch (e) { loadError = e; }
    return lib;
  }
  return function adapterBytes(ifIndex) {
    if (!ifIndex) return { up: 0, down: 0, ok: false };
    const L = load();
    if (!L) return { up: 0, down: 0, ok: false };
    try {
      // MIB_IF_ROW2 is 1368 bytes on x64; zero-filled, index set.
      const row = Buffer.alloc(1368);
      row.writeUInt32LE(ifIndex >>> 0, 8);
      const rc = L.GetIfEntry2(row);
      if (rc !== 0) return { up: 0, down: 0, ok: false };
      const inOctets = row.readBigUInt64LE(IF_ROW2_IN_OCTETS_OFF);
      const outOctets = row.readBigUInt64LE(IF_ROW2_OUT_OCTETS_OFF);
      return { up: Number(outOctets), down: Number(inOctets), ok: true };
    } catch { return { up: 0, down: 0, ok: false }; }
  };
}
function defaultAdapterBytes() {
  if (process.platform === 'win32') return win32AdapterBytes();
  return () => ({ up: 0, down: 0, ok: false });
}

/* BUILD 2055 (WS3, P-1) — the adapter TABLE: the kill switch's
 * host half must resolve a tunnel adapter's interface index
 * from its NAME ("Firefox VPN" for the Mozilla core), which
 * adapterBytes cannot do. The read reuses win32AdapterBytes' exact FFI
 * shape — GetIfEntry2 over a caller-owned MIB_IF_ROW2 buffer —
 * swept over the bounded index range: an index that does not
 * exist answers a non-zero code and is skipped. (GetIfTable2
 * would return the table in one call, but it hands back a
 * BFE-allocated pointer chain; the buffer-owning GetIfEntry2
 * shape is the one this tree already proves, so the sweep
 * extends it instead of introducing a new pointer idiom.)
 *
 * MIB_IF_ROW2 fields read here (x64 layout, iphlpapi.h):
 * InterfaceIndex uint32 at 8, Alias WCHAR[257] at 28,
 * Description WCHAR[257] at 542; the row is 1368 bytes — the
 * same size win32AdapterBytes relies on. */
const IF_ROW2_SIZE = 1368;
const IF_ROW2_INDEX_OFF = 8;
const IF_ROW2_ALIAS_OFF = 28;
const IF_ROW2_DESC_OFF = 542;
const IF_NAME_CHARS = 257;
/* BUILD 2057 (L-15): the sweep cap was 512 — an adapter whose
 * index sat above it could never be found and read as absent.
 * Raised to 4096, and a sweep that ends early (an FFI throw
 * mid-sweep, or the cap reached while adapters still answer)
 * MARKS its result incomplete (rows.incomplete) and logs it,
 * so a partial table is never silently a complete one. The
 * fail-closed direction is kept: a missing adapter still
 * resolves to "not found", never a guess. */
const IF_SWEEP_MAX = 4096;

function readIfRowName(row, off) {
  let out = '';
  for (let i = 0; i < IF_NAME_CHARS; i++) {
    const c = row.readUInt16LE(off + i * 2);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

/* parseIfRow(row) → { index, alias, description } | null: one
 * MIB_IF_ROW2 buffer in the shape GetIfEntry2 fills. Pure, so
 * the stub suite can drive it with fixture buffers. */
function parseIfRow(row) {
  if (!row || row.length < IF_ROW2_SIZE) return null;
  const index = row.readUInt32LE(IF_ROW2_INDEX_OFF);
  if (!(index > 0)) return null;
  return {
    index,
    alias: readIfRowName(row, IF_ROW2_ALIAS_OFF),
    description: readIfRowName(row, IF_ROW2_DESC_OFF),
  };
}

/* findAdapterIndex(rows, name) → the interface index of the
 * adapter whose alias OR description is exactly `name`
 * (case-insensitive), or 0 when no row matches. Pure. The
 * alias is the adapter's shown name (what the Mozilla core's
 * AdapterName sets); the description is checked too because a
 * driver may surface the name there instead. */
function findAdapterIndex(rows, name) {
  const want = String(name || '').toLowerCase();
  if (!want || !Array.isArray(rows)) return 0;
  for (const r of rows) {
    if (!r || !(r.index > 0)) continue;
    if (String(r.alias || '').toLowerCase() === want ||
        String(r.description || '').toLowerCase() === want) {
      return r.index;
    }
  }
  return 0;
}

/* win32AdapterTable(opts) → adapterTable() → [{ index, alias,
 * description }]: the GetIfEntry2 sweep. Fails soft ([]) when
 * the FFI leg is unavailable — the kill-switch resolver turns
 * an empty table into a named refusal, never a guess. */
function win32AdapterTable(opts) {
  opts = opts || {};
  let lib = null, loadError = null;
  function load() {
    if (lib || loadError) return lib;
    try {
      const koffi = opts.koffi || require('koffi');
      const iphlp = koffi.load('iphlpapi.dll');
      lib = { koffi,
        GetIfEntry2: iphlp.func('uint32 __stdcall GetIfEntry2(void *Row)'),
      };
    } catch (e) { loadError = e; }
    return lib;
  }
  const sweepMax = Number.isInteger(opts.sweepMax) && opts.sweepMax > 0 ? opts.sweepMax : IF_SWEEP_MAX;
  const slog = opts.log && typeof opts.log.log === 'function' ? opts.log : null;
  return function adapterTable() {
    const L = load();
    if (!L) return [];
    const rows = [];
    let lastAnswered = false;
    try {
      for (let idx = 1; idx <= sweepMax; idx++) {
        const row = Buffer.alloc(IF_ROW2_SIZE);
        row.writeUInt32LE(idx >>> 0, IF_ROW2_INDEX_OFF);
        if (L.GetIfEntry2(row) !== 0) { lastAnswered = false; continue; }
        const parsed = parseIfRow(row);
        lastAnswered = !!parsed;
        if (parsed) rows.push(parsed);
      }
    } catch (e) {
      /* BUILD 2057 (L-15): a mid-sweep failure returns the
       * partial table MARKED incomplete (+ logged), never as
       * if it were the whole table. */
      rows.incomplete = true;
      if (slog) {
        try { slog.log('ember-service: tun adapterTable sweep INCOMPLETE after ' +
          rows.length + ' rows: ' + String((e && e.message) || e)); } catch {}
      }
      return rows;
    }
    if (lastAnswered) {
      /* The cap was reached while adapters still answer —
       * more may exist above it; say so on the result. */
      rows.incomplete = true;
      if (slog) {
        try { slog.log('ember-service: tun adapterTable sweep hit the index cap (' +
          sweepMax + ') with adapters still answering — table may be incomplete'); } catch {}
      }
    }
    return rows;
  };
}
function defaultAdapterTable() {
  if (process.platform === 'win32') return win32AdapterTable();
  return () => [];
}

/* BUILD 2063 (W-E, O-2 per-app): the per-app rule the renderer
 * may send with tun.start — { mode: 'exclude'|'include', apps:
 * ['telegram.exe', ...] } — validated HERE, at the host edge,
 * so a renderer bug can never hand the TUN service a path, a
 * wildcard, or an empty include list (which would tunnel
 * nothing while painting Connected). Apps are executable FILE
 * NAMES only (the TUN service matches socket-owner file names,
 * armanlife's programs shape); paths are refused by name.
 * exclude = listed apps bypass the tunnel (skip list);
 * include = ONLY listed apps use the tunnel (bridge -only).
 * Returns null for no per-app rule (absent/disabled), else
 * { mode, apps } deduped case-insensitively. Throws named. */
const PER_APP_EXE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._+\-]{0,127}\.exe$/i;
function normalizePerApp(perApp) {
  if (perApp === undefined || perApp === null) return null;
  if (typeof perApp !== 'object') throw new Error('per-app: rule must be an object {mode, apps}');
  const mode = String(perApp.mode || '');
  if (mode !== 'exclude' && mode !== 'include') {
    throw new Error('per-app: mode must be "exclude" or "include", not ' + JSON.stringify(mode));
  }
  if (!Array.isArray(perApp.apps)) throw new Error('per-app: apps must be a list of executable file names');
  const seen = new Set(); const apps = [];
  for (const raw of perApp.apps) {
    const name = String(raw || '').trim();
    if (!name) continue;
    if (/[\\/:*?"<>|]/.test(name) || !PER_APP_EXE_RE.test(name)) {
      throw new Error('per-app: ' + JSON.stringify(name) + ' is not an executable file name (name only, ending .exe, no path)');
    }
    const key = name.toLowerCase();
    if (!seen.has(key)) { seen.add(key); apps.push(name); }
  }
  if (apps.length > 200) throw new Error('per-app: at most 200 apps per rule');
  if (mode === 'include' && apps.length === 0) {
    throw new Error('per-app: include mode needs at least one app — an empty list would tunnel nothing');
  }
  if (apps.length === 0) return null; // exclude with no apps = no rule
  return { mode, apps };
}

class TunManager {
  /* deps: { proc, log, emit, adapterBytes, now, appExeName,
   * tunService } —
   * proc is the host proc-manager (R-05); emit is the R-33
   * event sink with payloads {v:1, event, data}; now() →
   * epoch ms; appExeName is the client app's own executable
   * file name (BUILD 2054, F3 — see start()); tunService is
   * the BUILD 2059 Phase 4 (D-02) on-demand FirefoxVPNTun
   * seam (win-service.js: { startService, stopService }) —
   * null on hosts without one (non-win32, the contract
   * suite), where start() skips the ensure-and-logs and
   * stop() skips the service stop. */
  constructor(deps) {
    deps = deps || {};
    this.proc = deps.proc || null;
    this.log = deps.log || { log: () => {} };
    this.emit = deps.emit || (() => {});
    this.appExeName = typeof deps.appExeName === 'string' ? deps.appExeName : '';
    this.tunService = deps.tunService || null;
    this.adapterBytes = deps.adapterBytes || defaultAdapterBytes();
    this.now = deps.now || Date.now;
    this.cur = { name: '', state: 'idle', exitCode: -1, up: 0, down: 0, counters: false };
    this.procName = '';
    this.ifIndex = 0;
    this.baseUp = 0; this.baseDown = 0; this.haveBase = false;
    this.lastErrorLine = '';
    this.lastStderrLine = '';
    this.gen = 0;
    /* BUILD 2057 (M-12): the in-flight start guard — claimed
     * synchronously before the first await of start(), so
     * two concurrent starts can never both pass the held
     * check and spawn two bridges on one adapter. */
    this.startInFlight = false;
    if (this.proc && typeof this.proc.addLineHook === 'function') {
      this.proc.addLineHook((name, stream, line) => this.onLine(name, stream, line));
    }
  }
  _log(line) { try { this.log.log(line); } catch {} }
  procLabel(session) { return 'tun-' + session; }

  /* start(params{name, exe?, socksPort, skip?}) → tunState.
   * The bridge exe resolves through core-paths: params.exe may
   * carry the 2049 shape (the exact resolved path of the
   * tunBridge entry, which proc-manager accepts at its edge)
   * or be omitted, in which case the 'tunBridge' KEY is used. */
  async start(params) {
    /* BUILD 2057 (M-12): claim the in-flight guard FIRST,
     * synchronously — an async function body runs
     * synchronously until its first await, so a second
     * start() issued in the same tick (any name) sees the
     * claim and is refused by name, instead of both starts
     * passing the held check below and the first bridge
     * going untracked. Released in the finally. */
    if (this.startInFlight) {
      const attempted = params && params.name;
      this._log('ember-service: tun.start name=' + attempted + ' REFUSED: tun start already in progress');
      throw new Error('tun start already in progress');
    }
    this.startInFlight = true;
    try {
      return await this._startClaimed(params);
    } finally { this.startInFlight = false; }
  }

  async _startClaimed(params) {
    const p = params || {};
    const exe = p.exe || 'tunBridge';
    const skip = Array.isArray(p.skip) ? p.skip.slice() : [];
    /* BUILD 2054 (F3): the client app's OWN executable is
     * exempt from the Mozilla session's tunnel. The TUN
     * captures the whole system's traffic and the skip list
     * is the only bypass (matched by socket-owning-process
     * name in the TUN service); the pre-2054 Mozilla skip
     * named only firefox-vpn-core.exe, so the Electron
     * process's own traffic — the sign-in view's FxA load —
     * was routed INTO the core's proxy and died with the
     * tunnel it was trying to sign into (ERR_FAILED in the
     * owner's 2053 session, 2026-12-03T00:59:56Z). A VPN
     * client never routes its own process through the
     * tunnel it manages; the exemption is scoped to the
     * mozilla session, whose sign-in view is the load that
     * must survive the tunnel being up. */
    if (p.name === 'mozilla' && this.appExeName &&
        !skip.some(s => String(s).toLowerCase() === this.appExeName.toLowerCase())) {
      skip.push(this.appExeName);
    }
    this._log('ember-service: tun.start request name=' + p.name + ' socksPort=' + p.socksPort +
      ' exe=' + exe + ' skip=' + JSON.stringify(skip));
    if (!NAME_RE.test(String(p.name || ''))) {
      this._log('ember-service: tun.start name=' + p.name + ' REFUSED: bad session name');
      throw new Error('bad session name ' + JSON.stringify(String(p.name || '')));
    }
    /* BUILD 2057 (L-16): the port must be an INTEGER — a
     * fractional 1080.5 used to pass `> 0 && <= 65535` and
     * reach the bridge as 127.0.0.1:1080.5. */
    if (!Number.isInteger(p.socksPort) || p.socksPort <= 0 || p.socksPort > 65535) {
      this._log('ember-service: tun.start name=' + p.name + ' REFUSED: bad socks port ' + p.socksPort);
      throw new Error('bad socks port ' + p.socksPort);
    }
    /* BUILD 2062 (B-1): the session MTU. 0 (or absent) is automatic
     * — the bridge asks 0 and the TUN service applies its default
     * (1400). An explicit ask must be an integer in 1280..9000;
     * anything else is a named refusal, never a silent 9000. */
    const mtu = (p.mtu === undefined || p.mtu === null) ? 0 : p.mtu;
    if (!Number.isInteger(mtu) || (mtu !== 0 && (mtu < 1280 || mtu > 9000))) {
      this._log('ember-service: tun.start name=' + p.name + ' REFUSED: bad MTU ' + p.mtu);
      throw new Error('bad TUN MTU ' + p.mtu + ' (0 for automatic, or 1280..9000)');
    }
    /* BUILD 2063 (W-E, O-2): per-app rule, validated at this
     * edge (normalizePerApp throws named). exclude apps join
     * the skip list; include apps REPLACE it as the only-list
     * (the engine exe and the app exe are unlisted, so they go
     * direct by the mode's own contract — no self-tunnel). */
    const perApp = normalizePerApp(p.perApp);
    if (perApp && perApp.mode === 'exclude') {
      for (const app of perApp.apps) {
        if (!skip.some(s => String(s).toLowerCase() === app.toLowerCase())) skip.push(app);
      }
    }
    if (this.cur.state === 'starting' || this.cur.state === 'up') {
      const owner = this.cur.name;
      this._log('ember-service: tun.start name=' + p.name + ' REFUSED: TUN already held by ' + owner);
      throw new Error('the TUN is already held by ' + owner);
    }
    /* BUILD 2059 Phase 4 (D-02): demand-start — the bridge
     * holds its session with the FirefoxVPNTun service, and
     * the bridge's own ensureService only INSTALLS a missing
     * service (it never starts a stopped one: tunapi.Installed
     * is a registration check). With the service demand-start,
     * a cold boot leaves it STOPPED, so the host starts it
     * here — before the bridge spawns — and waits for RUNNING.
     * A service that will not start is a NAMED refusal: no
     * bridge is spawned to fail its hello against a stopped
     * service. A missing service is NOT a refusal: the bridge
     * installs it from the copy beside the helper (and Install
     * starts it once). No seam wired (non-win32 hosts, the
     * contract suite) = skip-and-log, as before. */
    if (this.tunService) {
      const ensured = await this._ensureTunServiceRunning();
      if (ensured.error) {
        this._log('ember-service: tun.start name=' + p.name + ' REFUSED: ' + ensured.error);
        throw new Error(ensured.error);
      }
    } else {
      this._log('ember-service: tun.start name=' + p.name + ': no TUN service seam is wired in this build — the bridge must find the service running (skip-and-log)');
    }
    const args = ['-proxy', '127.0.0.1:' + p.socksPort];
    if (mtu !== 0) args.push('-mtu', String(mtu));
    if (perApp && perApp.mode === 'include') {
      args.push('-only');
      for (const app of perApp.apps) args.push('-skip', app);
    } else {
      for (const s of skip) args.push('-skip', String(s));
    }
    const procName = this.procLabel(p.name);
    try {
      await this.proc.start({ name: procName, exe, args, stdin: true });
    } catch (e) {
      this._log('ember-service: tun.start name=' + p.name + ' FAILED at bridge spawn: ' +
        String((e && e.message) || e));
      // BUILD 2059 Phase 4 scan F4: the service was just
      // started on demand above and no session exists, so stop
      // it again — otherwise FirefoxVPNTun is left RUNNING with
      // no session (converge step 4 would only observe it at
      // the next launch). Best effort, never masks the spawn
      // error: _stopTunServiceBestEffort never throws.
      await this._stopTunServiceBestEffort();
      throw e;
    }
    // tun.go installs the session state AFTER the spawn returns
    // (its hook checks the proc name, so lines from a previous
    // session's proc can never land in the new one).
    this.cur = { name: String(p.name), state: 'starting', sinceMs: this.now(), exitCode: -1,
      up: 0, down: 0, counters: false };
    this.procName = procName;
    this.gen++;
    this.haveBase = false;
    this.ifIndex = 0;
    this.lastErrorLine = '';
    this.lastStderrLine = '';
    const st = Object.assign({}, this.cur);
    this._log('ember-service: tun.state ' + p.name + ' -> starting (bridge proc ' + procName + ' spawned)');
    this.publish();
    return st;
  }

  /* stop() → tunState. Generation+PID-guarded (tun.go stop):
   * acts on ANY recorded session (a bridge that reported DOWN
   * or ERROR may still be alive holding its session on stdin —
   * 2045 L-1); refuses to touch a session installed after the
   * capture, at BOTH the pre-stop re-verify (N-3) and the
   * post-stop reset. */
  async stop() {
    const procName = this.procName;
    const active = procName !== '' && this.cur.state !== 'idle';
    const name = this.cur.name;
    const gen = this.gen;
    this._log('ember-service: tun.stop request name=' + name + ' active=' + active);
    if (!active || !procName) return this.state();
    const pid = this.proc.state(procName).pid;
    if (this.gen !== gen || this.procName !== procName) {
      this._log('ember-service: tun.stop name=' + name +
        ': session superseded before the stop — leaving the new session alone');
      return this.state();
    }
    const res = await this.proc.stopPID(procName, pid);
    if (!res.stopped) {
      this._log('ember-service: tun.stop name=' + name +
        ': session superseded (pid changed) — leaving the new session alone');
      return this.state();
    }
    if (this.gen !== gen || this.procName !== procName) {
      this._log('ember-service: tun.stop name=' + name +
        ': a new session was installed during the stop — its state is left untouched');
      return this.state();
    }
    /* BUILD 2059 Phase 4 (D-02): demand-start counterpart —
     * after the bridge session ends, stop the service again
     * so a Mozilla disconnect leaves no resident running
     * SYSTEM service behind. Best effort, never fails the
     * stop (see _stopTunServiceBestEffort). This runs BEFORE
     * the reset below so a concurrent start cannot observe
     * idle while the service is still stopping. */
    await this._stopTunServiceBestEffort();
    this.cur = { name: '', state: 'idle', exitCode: -1, up: 0, down: 0, counters: false };
    this.procName = '';
    this._log('ember-service: tun.state ' + name + ' -> idle (stopped)');
    this.publish();
    return this.state();
  }

  /* _ensureTunServiceRunning() → {} | { error } — the D-02
   * on-demand start. {} when the service is already RUNNING,
   * was started here, or is ABSENT (the bridge installs a
   * missing service from the copy beside the helper); a
   * NAMED { error } when the service is present but will not
   * start. Never throws — the caller turns an error into the
   * refusal. */
  async _ensureTunServiceRunning() {
    let r;
    try {
      r = await this.tunService.startService(TUN_SERVICE_NAME);
    } catch (e) {
      return { error: 'the TUN service (FirefoxVPNTun) could not be started: ' + String((e && e.message) || e) };
    }
    if (!r) return { error: 'the TUN service (FirefoxVPNTun) start returned no result' };
    if (r.absent) {
      this._log('ember-service: tun: FirefoxVPNTun is not installed — the bridge will install it from the copy beside the helper');
      return {};
    }
    if (r.error) {
      return { error: 'the TUN service (FirefoxVPNTun) did not start: ' + r.error };
    }
    if (r.started) this._log('ember-service: tun: FirefoxVPNTun started on demand (was stopped)');
    return {};
  }

  /* _stopTunServiceBestEffort() — the D-02 counterpart: stop
   * the service again once the bridge session is gone. Best
   * effort, never throws: the service is idle once the bridge
   * is gone, and a stop that fails is logged for converge
   * step 4 to observe at the next launch. */
  async _stopTunServiceBestEffort() {
    if (!this.tunService) return;
    try {
      const r = await this.tunService.stopService(TUN_SERVICE_NAME);
      if (r && r.error) {
        this._log('ember-service: tun.stop: FirefoxVPNTun did not stop (' + r.error + ') — left running; converge step 4 will observe it at the next launch');
      } else if (r && r.stopped && !r.alreadyStopped) {
        this._log('ember-service: tun.stop: FirefoxVPNTun stopped (demand-start — no resident service left behind)');
      }
    } catch (e) {
      this._log('ember-service: tun.stop: FirefoxVPNTun stop attempt failed (' + String((e && e.message) || e) + ') — left running; converge step 4 will observe it at the next launch');
    }
  }

  /* state() → tunState, reconciled with the bridge's own exit
   * record first (tun.go state()): a dead bridge never leaves
   * a stale "up"; byte counters are deltas from the UP
   * baseline, present only while up with a baseline. */
  state() {
    if (this.procName !== '' && this.cur.exitCode === -1 &&
        (this.cur.state === 'starting' || this.cur.state === 'up' || this.cur.state === 'failed')) {
      const ps = this.proc.state(this.procName);
      if (!ps.running && ps.exited) {
        const old = this.cur.state;
        this.cur.exitCode = ps.exitCode;
        if (this.lastErrorLine) this.cur.lastError = this.lastErrorLine;
        else if (this.lastStderrLine) this.cur.lastError = this.lastStderrLine;
        else if (ps.lastErrorLine) this.cur.lastError = ps.lastErrorLine;
        else if (ps.lastError) this.cur.lastError = ps.lastError;
        if (old === 'failed') {
          const detail = this.cur.message || this.lastErrorLine || this.lastStderrLine || '';
          this.cur.message = bridgeFailureMessage(ps, detail);
          this._log('ember-service: tun.state ' + this.cur.name +
            ' failed (bridge exit recorded): ' + this.cur.message);
        } else {
          this.cur.state = 'down';
          const prefer = this.lastErrorLine || this.lastStderrLine;
          this.cur.message = bridgeFailureMessage(ps, prefer);
          this._log('ember-service: tun.state ' + this.cur.name + ' ' + old +
            ' -> down: ' + this.cur.message);
        }
      }
    }
    const st = Object.assign({}, this.cur);
    if (st.state === 'up' && this.haveBase) {
      const r = this._readCounters(this.ifIndex);
      if (r && r.ok) {
        st.up = r.up - this.baseUp;
        st.down = r.down - this.baseDown;
        st.counters = true;
      }
    }
    return st;
  }
  _readCounters(idx) {
    try { return this.adapterBytes(idx); } catch { return null; }
  }

  /* onLine — the bridge's line protocol (tun.go onLine).
   * Stderr carries no state: the last stderr line is kept as a
   * fallback for the failure message and must NOT overwrite
   * the recorded ERROR line (L3). */
  onLine(name, stream, line) {
    if (name !== this.procName) return;
    if (stream === 'stderr') { this.lastStderrLine = line; return; }
    if (stream !== 'stdout') return;
    const oldState = this.cur.state;
    let changed = false;
    if (line.startsWith('UP ')) {
      const fields = line.split(/\s+/).filter(Boolean);
      if (fields.length >= 2) this.cur.adapter = fields[1];
      for (const f of fields.slice(2)) {
        if (f.startsWith('index=')) {
          const n = Number.parseInt(f.slice('index='.length), 10);
          if (Number.isFinite(n) && n >= 0) this.ifIndex = n;
        }
      }
      this.cur.state = 'up';
      this.cur.message = '';
      this.cur.sinceMs = this.now();
      const r = this._readCounters(this.ifIndex);
      if (r && r.ok) { this.baseUp = r.up; this.baseDown = r.down; this.haveBase = true; }
      changed = true;
    } else if (line.startsWith('DOWN')) {
      this.cur.state = 'down';
      this.cur.message = line.slice('DOWN'.length).trim();
      if (this.cur.message) {
        this.lastErrorLine = line;
        this.cur.lastError = this.cur.message;
      }
      changed = true;
    } else if (line.startsWith('ERROR')) {
      this.cur.state = 'failed';
      this.cur.message = line.slice('ERROR'.length).trim();
      this.lastErrorLine = line;
      this.cur.lastError = this.cur.message;
      changed = true;
    }
    if (changed) {
      this._log('ember-service: tun.state ' + this.cur.name + ' ' + oldState + ' -> ' +
        this.cur.state + ' adapter=' + JSON.stringify(this.cur.adapter || '') +
        ' message=' + JSON.stringify(this.cur.message || ''));
      this.publish();
    }
  }

  publish() {
    const st = this.state();
    try {
      this.emit({ v: 1, event: 'tun.state', data: {
        name: st.name || '', state: st.state, adapter: st.adapter || '',
        message: st.message || '', sinceMs: st.sinceMs || 0,
        up: st.up || 0, down: st.down || 0, counters: !!st.counters,
        exitCode: st.exitCode, lastError: st.lastError || '',
      } });
    } catch {}
  }
}

module.exports = { TunManager, bridgeFailureMessage, win32AdapterBytes, NAME_RE, normalizePerApp,
  win32AdapterTable, defaultAdapterTable, defaultAdapterBytes, parseIfRow, findAdapterIndex, IF_SWEEP_MAX,
  IF_ROW2_IN_OCTETS_OFF, IF_ROW2_OUT_OCTETS_OFF };
