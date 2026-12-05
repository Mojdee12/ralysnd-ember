'use strict';
/* BUILD 2050 (R-20/R-21) — wg-manager: the WireGuard /
 * AmneziaWG tunnel driver, ported from the Go service's wg.go
 * wire behaviours. The elevated host drives AmneziaWG's own
 * vendor tunnel services exactly as the service did:
 *
 *   - install+start: amneziawg.exe /installtunnelservice <conf>
 *     (service AmneziaWGTunnel$<tunnelName>); an already
 *     registered non-running tunnel starts via sc.exe start;
 *   - state: parsed from real `sc.exe query` output, never
 *     assumed — absent (no STATE line / error 1060) is a state,
 *     not an error;
 *   - stop: /uninstalltunnelservice <tunnelName>, or the SCM
 *     fallback (sc stop + sc delete) when the tool cannot be
 *     resolved; both end with the service absent AND the
 *     stored conf deleted;
 *   - the conf store stays at %ProgramData%\Ralysnd Ember\
 *     wireguard\<name>.conf (R-21): temp+rename write, mode
 *     0600, the directory's protected DACL verified after
 *     every write.
 *
 * Exe authority (2042 review C1, carried): amneziawg.exe is
 * resolved ONLY through core-paths (the install root's
 * wireguard\ folder). A param-supplied exe confers NO
 * authority — it is ignored on start AND on stop.
 *
 * The 75 s budget: the shell's old 75 s wg.start call timeout
 * compensated for sc.exe slowness (Recon B §5); that slowness
 * moves with the driver, so the budget lives here now as the
 * start operation's internal deadline (START_BUDGET_MS). */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { createProtector } = require('./protected-store');
const wgProbe = require('./wg-probe');

const START_BUDGET_MS = 75000;    // the wg.start slowness budget, internalised
const MAX_PROBE_CANDIDATES = 512; // 2053 fix round (W2): wg.probe candidate cap (real set: 209)
const RUNNER_TIMEOUT_MS = 30000;  // execWGRunner's default per-call bound
const POLL_ATTEMPTS = 50;         // 50 × 200 ms to reach RUNNING (wg.go)
const POLL_DELAY_MS = 200;

/* awgTunnelNameFor — a character-identical port of wg.go's
 * fold (itself a verbatim port of the Dart helper): fold to
 * [A-Za-z0-9_\-.=+], anything else → '_', cap 40, trim
 * leading/trailing '.'/'_', empty → 'ember'. (After folding
 * every char is ASCII, so Go's byte cap and this char cap
 * agree.) */
function awgTunnelNameFor(profileName) {
  let out = '';
  for (const ch of String(profileName == null ? '' : profileName).trim()) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') ||
        ch === '_' || ch === '-' || ch === '.' || ch === '=' || ch === '+') out += ch;
    else out += '_';
  }
  if (out.length > 40) out = out.slice(0, 40);
  out = out.replace(/^[._]+/, '').replace(/[._]+$/, '');
  return out === '' ? 'ember' : out;
}

function wgServiceName(tunnelName) { return 'AmneziaWGTunnel$' + tunnelName; }

const SC_STATE_RE = /STATE\s*:\s*\d+\s+([A-Za-z_]+)/;
/* parseSCQueryState — the SCM state word from `sc.exe query`
 * output; ok=false when no STATE line is present (the 1060
 * "service does not exist" shape). */
function parseSCQueryState(out) {
  const m = SC_STATE_RE.exec(String(out || ''));
  if (!m) return { state: '', ok: false };
  return { state: m[1].toLowerCase(), ok: true };
}

/* lastLine — wg.go's reduction of a failed command's output
 * to its last meaningful line, falling back to the error. */
function lastLine(out, err) {
  const lines = String(out || '').split(/[\r\n]+/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = lines[i].trim();
    if (s) return s;
  }
  if (err) return String((err && err.message) || err);
  return 'unknown error';
}

/* The default command runner: execFile with a bounded
 * timeout, combined stdout+stderr (execWGRunner's
 * CombinedOutput shape). Resolves { out, err } — a non-zero
 * exit is data, not a rejection, exactly as in Go. */
function defaultRunner(timeoutMs) {
  return (name, args) => new Promise((resolve) => {
    execFile(name, args, { timeout: timeoutMs || RUNNER_TIMEOUT_MS, windowsHide: true },
      (err, stdout, stderr) => {
        resolve({ out: String(stdout || '') + String(stderr || ''), err: err || null });
      });
  });
}

function defaultStoreDir(env) {
  const pd = (env && env.ProgramData) || (process.platform === 'win32' ? 'C:\\ProgramData'
    : path.join(require('os').tmpdir(), 'ProgramData'));
  return path.join(pd, 'Ralysnd Ember', 'wireguard');
}

class WgManager {
  /* deps: { corePaths, log, runner, storeDir, protector,
   *         pollAttempts, pollDelayMs, sleep } — injectable. */
  constructor(deps) {
    deps = deps || {};
    this.corePaths = deps.corePaths || null;
    this.log = deps.log || { log: () => {} };
    this.runner = deps.runner || defaultRunner(deps.runnerTimeoutMs);
    this.storeDir = deps.storeDir || defaultStoreDir(process.env);
    this.protector = deps.protector || createProtector();
    this.pollAttempts = deps.pollAttempts || POLL_ATTEMPTS;
    this.pollDelayMs = deps.pollDelayMs != null ? deps.pollDelayMs : POLL_DELAY_MS;
    this.sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.depsProbe = deps.probe || null;   // BUILD 2053: wg.probe test seam
    /* BUILD 2056 (WS-B, B3): the host→renderer event sink
     * (main.js's emitSvcEvent, the same seam tun-manager and
     * openvpn-manager emit on) — wg.probeProgress events ride
     * it. Optional: a manager built without it simply reports
     * no progress.
     * BUILD 2056 (adversarial round 2, M1): probe state is
     * PER-CALL — every probe() builds its own cancel context
     * ({cancelled, sockets}); _pageScanCtx points at the ONE
     * in-flight PAGE SCAN's context only (the panel is
     * probeCancel's only caller, and the verb means "cancel
     * the in-flight page scan"). A connect-path probe gets
     * its own unregistered context: probeCancel can never
     * touch it, its progress never reaches the panel sink,
     * and its cancelled outcome rides its own result. */
    this.emit = deps.emit || (() => {});
    this._pageScanCtx = null;
    this.exeByTunnel = new Map();
    this._chain = Promise.resolve();   // wg.go's wg.mu, as a promise chain
  }
  _log(line) { try { this.log.log(line); } catch {} }
  _serial(fn) {
    const run = this._chain.then(fn, fn);
    this._chain = run.then(() => {}, () => {});
    return run;
  }

  /* findExe — the ONLY resolution: core-paths' amneziawg
   * entry under the install root. params.exe is never read. */
  findExe() {
    if (!this.corePaths) {
      throw new Error('amneziawg.exe not found under any registered app folder\'s wireguard folder — the WireGuard sidecar is missing from this install');
    }
    const cand = this.corePaths.path('amneziawg');
    if (!fs.existsSync(cand)) {
      throw new Error('amneziawg.exe not found under any registered app folder\'s wireguard folder — the WireGuard sidecar is missing from this install');
    }
    return cand;
  }
  /* exeForStop — the copy the matching start used when known
   * (re-validated through findExe), else the same lookup. */
  exeForStop(tunnel) {
    const remembered = this.exeByTunnel.get(tunnel);
    if (remembered) {
      const resolved = this.findExe();
      if (resolved === remembered) return resolved;
    }
    return this.findExe();
  }

  async queryState(serviceName) {
    const { out, err } = await this.runner('sc.exe', ['query', serviceName]);
    const st = { name: '', tunnelName: '', serviceName, state: 'absent', running: false };
    const parsed = parseSCQueryState(out);
    if (parsed.ok) { st.state = parsed.state; st.running = parsed.state === 'running'; return st; }
    if (!err) st.state = 'unknown';   // sc answered with no STATE line: say so
    return st;
  }
  /* state(name) → wgState { name, tunnelName, serviceName,
   * state, running } — the wg.state verb's shape. */
  async state(name) {
    const tunnel = awgTunnelNameFor(name);
    const st = await this.queryState(wgServiceName(tunnel));
    st.name = String(name);
    st.tunnelName = tunnel;
    return st;
  }

  /* writeConf — temp+rename into the protected store; the
   * directory DACL is applied on creation and VERIFIED after
   * every write (R-21: the drift Recon A §10.2 #8 warns about
   * is writing without re-applying). */
  async writeConf(tunnelName, confText) {
    try { fs.mkdirSync(this.storeDir, { recursive: true, mode: 0o700 }); }
    catch (e) { throw new Error('create the WireGuard config store: ' + String((e && e.message) || e)); }
    const serr = this.protector.secureDir(this.storeDir);
    if (serr) throw new Error('secure the WireGuard config store: ' + String((serr && serr.message) || serr));
    const confPath = path.join(this.storeDir, tunnelName + '.conf');
    const tmp = confPath + '.tmp';
    try {
      fs.writeFileSync(tmp, String(confText), { mode: 0o600 });
      fs.renameSync(tmp, confPath);
    } catch (e) { throw new Error('write the WireGuard config: ' + String((e && e.message) || e)); }
    const v = this.protector.verifyProtected(this.storeDir, 'dir');
    if (v.known && !v.protected) {
      throw new Error('secure the WireGuard config store: the directory DACL is not protected after the write');
    }
    return confPath;
  }

  /* probe(params) → { results: [{endpoint, handshakeMs}] }
   * — BUILD 2053 (WARP W1): the wg.probe verb. Delegates to
   * wg-probe.js (the port of src2's wg_probe.dart): a REAL
   * WireGuard handshake initiation from the profile's keys
   * (+ its AmneziaWG junk pre-packets) per candidate, the
   * response cryptographically verified, 1500 ms per probe,
   * 24-way bounded parallel, winners sorted by RTT. Params:
   * { privateKey, peerPublicKey, preSharedKey?, junk |
   * null, candidates: ['host:port', …] } — the renderer
   * builds the candidate list with the shared
   * electron/wg-scan-candidates.cjs module. Hostname
   * candidates resolve inside the probe. A bad key throws
   * before any packet is sent (the scanner validates with
   * one up-front initiation build). deps.probe is the test
   * seam. params.pageScan (round-2 M1) marks the panel's
   * page scan — the only call probeCancel can cancel and
   * the only call whose progress is emitted. */
  async probe(params) {
    params = params || {};
    if (!params.privateKey || !params.peerPublicKey) {
      throw new Error('wg.probe needs the profile private key and peer public key');
    }
    const candidates = Array.isArray(params.candidates) ? params.candidates : [];
    if (!candidates.length) throw new Error('wg.probe needs at least one candidate endpoint');
    /* 2053 fix round (W2): cap the renderer-supplied
     * candidate list — the real scan set is 209; 512 is the
     * sane bound. Above it the verb refuses, so a crafted
     * list cannot fan out unbounded probe sockets. */
    if (candidates.length > MAX_PROBE_CANDIDATES) {
      throw new Error('wg.probe candidate list too large (' + candidates.length +
        ' > ' + MAX_PROBE_CANDIDATES + ')');
    }
    const scan = (this.depsProbe || wgProbe.scanEndpoints);
    /* BUILD 2056 (WS-B, B3) + round 2 (M1): progress +
     * cancel, PER CALL. Every probe() call builds its own
     * cancel context; only a call the renderer marks as the
     * page scan (params.pageScan — _probeWarp sets it solely
     * for scanWarpEndpoints) registers its context in
     * _pageScanCtx and wires the scan's onProgress seam to
     * the host→renderer event stream as wg.probeProgress
     * {done, total}. The wg.probeCancel verb settles THAT
     * scan: it flips the flag (workers stop taking
     * candidates) and closes the in-flight probe sockets
     * (each probe settles at once). A connect-path probe is
     * never registered, never emits progress, and can never
     * be cancelled by the panel's verb. A cancelled call
     * resolves {results, cancelled:true} on its OWN result —
     * the renderer treats it as a STATUS, never an error,
     * and does not let the partial results overwrite the
     * record. */
    const pageScan = !!(params && params.pageScan);
    const ctx = { cancelled: false, sockets: new Set() };
    if (pageScan) this._pageScanCtx = ctx;
    let results;
    try {
      results = await scan(params, candidates, {
        cancelCtx: ctx,
        onProgress: pageScan ? (done, total) => {
          try { this.emit({ v: 1, event: 'wg.probeProgress', data: { done, total } }); } catch {}
        } : undefined,
      });
    } finally {
      if (this._pageScanCtx === ctx) this._pageScanCtx = null;
    }
    this._log('ember-service: wg.probe: ' + results.length + ' verified handshake(s) of ' +
      candidates.length + ' candidates' +
      (results.length ? ' — fastest ' + results[0].endpoint + ' ' + results[0].handshakeMs + ' ms' : '') +
      (ctx.cancelled ? ' (cancelled)' : ''));
    return ctx.cancelled ? { results, cancelled: true } : { results };
  }

  /* probeCancel() → {cancelled} — BUILD 2056 (WS-B, B3): the
   * wg.probeCancel verb. Its only caller is the WARP panel's
   * Cancel control, and its meaning is exactly "cancel the
   * in-flight PAGE SCAN": it cancels the context probe()
   * registered for the page scan (see above) — the flag
   * stops new candidates and closing the registered sockets
   * settles the in-flight probes promptly. A connect-path
   * probe in flight at the same time is untouched. No page
   * scan in flight is a clean {cancelled:false}, never an
   * error. */
  probeCancel() {
    const ctx = this._pageScanCtx;
    if (!ctx || ctx.cancelled) return { cancelled: false };
    ctx.cancelled = true;
    for (const s of [...ctx.sockets]) { try { s.close(); } catch {} }
    this._log('ember-service: wg.probe: page-scan cancel requested — in-flight probe sockets closed');
    return { cancelled: true };
  }

  /* start({ name, confText, exe? }) → wgState. Validation
   * runs BEFORE any file write or SCM call; a running
   * tunnel's conf is never silently overwritten. */
  async start(params) {
    params = params || {};
    if (!String(params.name || '').trim()) throw new Error('wg.start needs a profile name');
    const conf = String(params.confText || '').trim();
    if (!conf.includes('[Interface]') || !conf.includes('[Peer]')) {
      throw new Error('wg.start: the config text carries no [Interface]/[Peer] sections — not a WireGuard config');
    }
    return this._serial(async () => {
      const deadline = Date.now() + START_BUDGET_MS;
      const tunnel = awgTunnelNameFor(params.name);
      const svcName = wgServiceName(tunnel);
      if ((await this.queryState(svcName)).running) {
        let stored = null;
        try { stored = fs.readFileSync(path.join(this.storeDir, tunnel + '.conf'), 'utf8'); } catch {}
        if (stored !== null && stored === String(params.confText)) return this.state(params.name);
        throw new Error('tunnel is running — stop it before changing its config (' + params.name + ')');
      }
      const exe = this.findExe();   // params.exe ignored by design (C1)
      this.exeByTunnel.set(tunnel, exe);
      const confPath = await this.writeConf(tunnel, params.confText);
      const existing = await this.queryState(svcName);
      let failure = '';
      if (existing.state !== 'absent' && existing.state !== 'running') {
        const r = await this.runner('sc.exe', ['start', svcName]);
        if (r.err) failure = lastLine(r.out, r.err);
      }
      if (existing.state === 'absent' || failure !== '') {
        const r = await this.runner(exe, ['/installtunnelservice', confPath]);
        if (r.err) {
          throw new Error('amneziawg could not install the tunnel service for ' + params.name + ': ' + lastLine(r.out, r.err));
        }
      }
      for (let i = 0; i < this.pollAttempts; i++) {
        const st = await this.state(params.name);
        if (st.running) return st;
        if (Date.now() > deadline) break;
        if (i + 1 < this.pollAttempts) await this.sleep(this.pollDelayMs);
      }
      const st = await this.state(params.name);
      throw Object.assign(
        new Error('the tunnel service for ' + params.name + ' did not reach RUNNING (SCM state: ' + st.state + ')'),
        { state: st });
    });
  }

  /* stop({ name } | name) → wgState. Ends with the tunnel
   * service absent and the stored conf deleted; a tunnel
   * that was never installed is a successful no-op. */
  async stop(params) {
    const name = typeof params === 'string' ? params : (params || {}).name;
    if (!String(name || '').trim()) throw new Error('wg.stop needs a profile name');
    return this._serial(async () => {
      const tunnel = awgTunnelNameFor(name);
      const svcName = wgServiceName(tunnel);
      const confPath = path.join(this.storeDir, tunnel + '.conf');
      const before = await this.queryState(svcName);
      if (before.state === 'absent') {
        try { fs.unlinkSync(confPath); } catch {}
        return this.state(name);
      }
      if (before.running) await this.runner('sc.exe', ['stop', svcName]);
      let exe = null, exeErr = null;
      try { exe = this.exeForStop(tunnel); } catch (e) { exeErr = e; }
      if (!exe) {
        const r = await this.runner('sc.exe', ['delete', svcName]);
        if (r.err) {
          throw new Error('remove the tunnel service for ' + name + ': ' + lastLine(r.out, r.err) +
            ' (and ' + String((exeErr && exeErr.message) || exeErr) + ')');
        }
      } else {
        const r = await this.runner(exe, ['/uninstalltunnelservice', tunnel]);
        if (r.err) {
          throw new Error('amneziawg could not uninstall the tunnel service for ' + name + ': ' + lastLine(r.out, r.err));
        }
      }
      const after = await this.state(name);
      if (after.state !== 'absent' && after.running) {
        throw Object.assign(
          new Error('the tunnel service for ' + name + ' is still running after uninstall'), { state: after });
      }
      try { fs.unlinkSync(confPath); } catch {}
      this.exeByTunnel.delete(tunnel);
      return after;
    });
  }
}

module.exports = { WgManager, awgTunnelNameFor, wgServiceName, parseSCQueryState,
  lastLine, defaultStoreDir, START_BUDGET_MS, POLL_ATTEMPTS, POLL_DELAY_MS,
  MAX_PROBE_CANDIDATES };
