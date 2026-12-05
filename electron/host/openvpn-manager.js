'use strict';
/* BUILD 2050 (R-16/R-17/R-18; R-19) — openvpn-manager: the
 * OpenVPN driver, ported from the Go service's ovpn.go
 * (1,470 lines) with its wire behaviours FROZEN:
 *
 *   - the config sanitiser refuses blocked directives before
 *     any spawn or tapctl call;
 *   - the exe is validated through core-paths BEFORE any
 *     tapctl invocation (the 2048 A-1 ordering — tapctl runs
 *     from beside the exe, so an unvalidated exe would run a
 *     neighbour binary with privilege);
 *   - adapter provisioning order: reuse `Ralysnd Ember
 *     OpenVPN` → create --hwid wintun → adopt a foreign
 *     adapter only with a known driver; 15 s per tapctl call;
 *   - the management password is crypto-random, staged in
 *     %TEMP% under an unpredictable name, DACL-protected
 *     while staged (fail-closed), renamed into place, and
 *     deleted at session end; the daemon log file gets the
 *     same discipline;
 *   - the management attach loop (200 ms retry / 30 s
 *     budget) is PROMPT-AWARE: the real daemon's
 *     `ENTER PASSWORD:` is 15 bytes with NO trailing newline
 *     (the 2048 wire capture), so the byte pump emits it the
 *     moment the partial buffer equals it exactly;
 *   - the handshake reads until landmarks (prompt →
 *     password → SUCCESS), tolerating >INFO greetings;
 *     then `state on` + `bytecount 1` + hold release;
 *   - the daemon-log tailer (200 ms) lives inside the
 *     manager, and its FINAL DRAIN completes before the
 *     password/log files are deleted;
 *   - stop is idempotent and ordered: signal SIGTERM →
 *     daemon stop → mgmt close → tailer final drain → file
 *     deletion;
 *   - TIER-(B) FIX 8: the attach loop bails the moment the
 *     daemon process is seen exited, and the never-opened
 *     failure message carries the daemon's exit code plus
 *     its drained log tail (kept on the session, since the
 *     log file itself is deleted by teardown) — a daemon
 *     fatal surfaces in ovpn state, never just the generic
 *     sentence;
 *   - TIER-(B) FIX 10: a tapctl failure carries its EXIT
 *     CODE and stderr in Go's shape ("tapctl list: exit
 *     status 1 (output: …)") — CI run 16's refusal carried
 *     neither (Node's execFile message has no code, and the
 *     combined output arrived empty), so a SetupAPI
 *     enumeration failure on the runner was indistinguishable
 *     from a missing driver. The runner now captures code /
 *     stderr separately and decodes tapctl's wide (UTF-16LE)
 *     pipe output when that is what arrives. The REFUSAL
 *     itself is unchanged: Go refused on a list failure
 *     (ovpn.go provisionOvpnAdapter), and so does this port.
 *
 * R-19: there is NO auth method — the `ovpn.auth` verb is
 * dropped. The `auth` STATE detection (>PASSWORD:Need
 * 'Auth', >STATE AUTH) is kept: a profile reaching it paints
 * Needs auth and holds the session, exactly as in 2049.
 *
 * sweepOvpnResidue() is exported for converge-on-start
 * (R-40 step 6); it is not wired at startup here. */
const fs = require('fs');
const net = require('net');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { createProtector } = require('./protected-store');

const ADAPTER_NAME = 'Ralysnd Ember OpenVPN';
const TAPCTL_TIMEOUT_MS = 15000;
const ATTACH_BUDGET_MS = 30000;
const ATTACH_RETRY_MS = 200;
const GREET_TIMEOUT_MS = 15000;
/* KNOWN CARRIED BEHAVIOUR (fix round 1, W-4, registered):
 * PROMPT_GRACE_MS = 500 is the Go shape, frozen — a daemon
 * that emits ENTER PASSWORD: only AFTER this post-greeting
 * grace is treated as a no-prompt daemon. On a slow machine
 * the prompt can land late; the race is carried knowingly for
 * frozen-contract fidelity and is registered in
 * 2050-fix-round-1.md. The tier-(b) real-daemon leg
 * (harness2050-openvpn-leg.cjs) is the artefact that can catch
 * the genuine version on the runner. */
const PROMPT_GRACE_MS = 500;
const TAIL_POLL_MS = 200;
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/* ovpnBlockedDirectives — ovpn.go's set, verbatim: script
 * hooks and code execution, management hijack, daemon-state
 * redirection. */
const BLOCKED_DIRECTIVES = new Set([
  'plugin', 'up', 'down', 'client-connect', 'client-disconnect',
  'script-security', 'management', 'learn-address', 'ipchange',
  'route-up', 'route-pre-down', 'tls-verify', 'auth-user-pass-verify',
  'daemon', 'log', 'log-append', 'writepid', 'ifconfig-pool-persist', 'status',
  /* BUILD 2057 (H-1): `config` pulls in a nested profile whose
   * directives this scan never sees — the sanitizer's whole
   * point — so it is blocked like the rest. Parity with the Go
   * set is locked by the shared corpus
   * (tools/fixtures/ovpn-blocked-corpus.txt). */
  'config',
]);

function firstToken(line) {
  const t = String(line).trim();
  if (!t) return '';
  let tok = t.split(/\s+/)[0];
  const i = tok.indexOf('=');
  if (i >= 0) tok = tok.slice(0, i);
  return tok.toLowerCase();
}
function skippable(line) {
  const t = String(line).trim();
  return t === '' || t.startsWith('#') || t.startsWith(';');
}

/* checkOvpnConfigText — a blocked directive at any line
 * start (comments skipped; inline <block> payloads scanned
 * too — the safe direction) refuses the config, naming the
 * directive. */
function checkOvpnConfigText(text) {
  for (const line of String(text).split('\n')) {
    if (skippable(line)) continue;
    const tok = firstToken(line);
    if (BLOCKED_DIRECTIVES.has(tok)) {
      throw new Error('openvpn config refused: the "' + tok + '" directive is not allowed in a service-launched config');
    }
  }
  return null;
}
/* checkOvpnConfigFile — an unreadable file is not scanned
 * (the daemon will fail loudly on it); a readable one with a
 * blocked directive is refused before anything launches. */
function checkOvpnConfigFile(p) {
  let b;
  try { b = fs.readFileSync(p, 'utf8'); } catch { return null; }
  return checkOvpnConfigText(b);
}
/* configSetsVerb — whether the config sets its own `verb`
 * (ovpn.start injects --verb 3 only when it does not). */
function configSetsVerb(p) {
  let b;
  try { b = fs.readFileSync(p, 'utf8'); } catch { return false; }
  for (const line of b.split('\n')) {
    if (skippable(line)) continue;
    if (firstToken(line) === 'verb') return true;
  }
  return false;
}

/* parseTapctlList — BOTH listing shapes (ovpn.go): the
 * one-line "{GUID}\t{name}" form (driver unknown — except
 * Ember's own adapter, wintun by construction) and the block
 * form (driver derived from the adapter's own description;
 * blocks whose driver cannot be named are skipped). */
function parseTapctlList(out) {
  const adapters = [];
  const text = String(out || '').replace(/\r\n/g, '\n');
  for (const ln of text.split('\n')) {
    const t = ln.trim();
    const tab = t.indexOf('\t');
    if (tab < 0) continue;
    const guid = t.slice(0, tab).trim();
    const name = t.slice(tab + 1).trim();
    if (!guid.startsWith('{') || !name) continue;
    adapters.push({ name, driver: name === ADAPTER_NAME ? 'wintun' : '' });
  }
  for (const block of text.split('\n\n')) {
    const lines = block.split('\n').map((s) => s.trim()).filter(Boolean);
    if (lines.length < 3 || !lines[0].startsWith('{') || lines[0].includes('\t')) continue;
    const desc = lines[2].toLowerCase();
    let driver = '';
    if (desc.includes('wintun')) driver = 'wintun';
    else if (desc.includes('tap-windows')) driver = 'tap-windows6';
    else if (desc.includes('data channel offload') || desc.includes('ovpn-dco')) driver = 'ovpn-dco';
    else continue;
    adapters.push({ name: lines[1], driver });
  }
  return adapters;
}

/* decodeTapctlOutput — tapctl is a TCHAR (wide) tool: its
 * diagnostics are written with _ftprintf, and when its
 * stderr/stdout are PIPEs (not a console) the bytes can
 * arrive as UTF-16LE. Decoded as UTF-8 that reads as
 * NUL-interleaved garbage and trims away to nothing — one
 * way CI run 16's refusal ended up with "(output: )" and
 * no voice at all. If the buffer looks like UTF-16LE
 * (NUL in every odd byte of the first stretch), decode it
 * as such; otherwise UTF-8, as before. */
function decodeTapctlOutput(buf) {
  if (!buf || !buf.length) return '';
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8');
  if (b.length >= 4) {
    let odd = 0, pairs = 0;
    for (let i = 1; i < Math.min(b.length, 64); i += 2) { pairs++; if (b[i] === 0) odd++; }
    if (pairs >= 2 && odd === pairs) return b.toString('utf16le');
  }
  return b.toString('utf8');
}

/* The default tapctl runner: one bounded execFile call.
 * Returns Go's CombinedOutput shape PLUS the parts Go's
 * error carried implicitly and Node's drops (FIX 10):
 *   out    — stdout+stderr combined (tapctlRunner's shape,
 *            ovpn.go's CombinedOutput);
 *   stderr — stderr alone, decoded;
 *   code   — the numeric exit code (Go's "exit status N"),
 *            or null when the process died by signal /
 *            timeout, in which case `signal` names it. */
function defaultTapctlRunner(p, args) {
  return new Promise((resolve) => {
    execFile(p, args, { timeout: TAPCTL_TIMEOUT_MS, windowsHide: true, encoding: 'buffer' },
      (err, stdout, stderr) => {
        const errText = decodeTapctlOutput(stderr);
        resolve({
          out: decodeTapctlOutput(stdout) + errText,
          stderr: errText,
          code: err && typeof err.code === 'number' ? err.code : null,
          signal: err && err.signal ? String(err.signal) : null,
          err: err || null,
        });
      });
  });
}

/* tapctlFailureText — the refusal wording for a failed
 * tapctl call, in ovpn.go's shape: Go's runner returned
 * CombinedOutput and the wrapped exec error, whose text is
 * "exit status N", giving "tapctl list: exit status 1
 * (output: <combined trimmed>)". This port previously used
 * Node's err.message — "Command failed: <full path> list",
 * which carries NO exit code and (stderr being empty or
 * wide-encoded) no voice either: CI run 16's refusal could
 * not distinguish an enumeration failure from a missing
 * driver. Now: the Go prefix and "exit status N" lead,
 * the combined output follows, stderr is named separately
 * when it adds anything, and a wholly silent tapctl is
 * SAID to be silent instead of reading as a blank. */
function tapctlFailureText(label, r) {
  r = r || {};
  const err = r.err || null;
  let status;
  if (typeof r.code === 'number') status = 'exit status ' + r.code;
  else if (r.signal) status = 'signal ' + r.signal;
  else if (err) status = String((err && err.message) || err).split('\n')[0];
  else status = 'unknown error';
  const out = String(r.out || '').trim();
  const stderr = String(r.stderr || '').trim();
  let text = label + ': ' + status + ' (output: ' + out + ')';
  if (stderr && stderr !== out) text += ' (stderr: ' + stderr + ')';
  if (!out && !stderr) text += ' (stderr: <empty> — tapctl produced no readable output)';
  return text;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

const RESIDUE_PATTERNS = [/^ember-ovpn-mgmt-.*\.pw$/, /^ember-ovpn-mgmt-.*\.stage$/,
  /^ember-ovpn-.*\.log$/, /^ember-ovpn-log-.*\.stage$/];
/* sweepOvpnPwResidue — delete a dead run's mgmt pw/log
 * residue in %TEMP% (the M-4 crash case). Only ever touches
 * this prefix family. Exposed for converge-on-start.
 * BUILD 2056 CI FIX (run 47461244496): converge-on-start
 * runs ASYNC after host start, so it can land AFTER this
 * same run's OpenvpnManager has already staged a LIVE
 * session's pw/log files — the unguarded sweep deleted them
 * and the daemon died on start ("cannot stat file
 * '...ember-ovpn-mgmt-<hex>.pw'"). keepPaths is the set of
 * absolute paths a live session of the CURRENT run owns
 * (OpenvpnManager.liveStagedFiles(), evaluated by the
 * caller at sweep time): those are never deleted and never
 * counted as swept. Everything else in the family is still
 * collected exactly as before. */
function sweepOvpnResidue(tempDir, keepPaths) {
  const dir = tempDir || os.tmpdir();
  const keep = new Set();
  for (const p of keepPaths || []) { try { keep.add(path.resolve(String(p))); } catch {} }
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  let n = 0;
  for (const name of names) {
    if (RESIDUE_PATTERNS.some((re) => re.test(name))) {
      const full = path.join(dir, name);
      if (keep.has(path.resolve(full))) continue;
      try { fs.unlinkSync(full); n++; } catch {}
    }
  }
  return n;
}

class OpenvpnManager {
  /* deps: { corePaths, log, emit, procManager, protector,
   *         tapctlRunner, tapctlPath, dial, tempDir,
   *         randomBytes, budgets {attach, greet, retry,
   *         promptGrace, tailPoll} } — injectable. */
  constructor(deps) {
    deps = deps || {};
    this.corePaths = deps.corePaths || null;
    this.log = deps.log || { log: () => {} };
    this.emit = deps.emit || (() => {});
    this.proc = deps.procManager || null;
    this.protector = deps.protector || createProtector();
    this.tapctlRunner = deps.tapctlRunner || defaultTapctlRunner;
    this.tapctlPathOverride = deps.tapctlPath || null;
    this.dial = deps.dial || ((addr, port) => net.connect(port, addr));
    this.tempDir = deps.tempDir || os.tmpdir();
    this.randomBytes = deps.randomBytes || ((n) => crypto.randomBytes(n));
    this.platform = deps.platform || process.platform;
    const b = deps.budgets || {};
    this.attachBudgetMs = b.attach != null ? b.attach : ATTACH_BUDGET_MS;
    this.greetTimeoutMs = b.greet != null ? b.greet : GREET_TIMEOUT_MS;
    this.attachRetryMs = b.retry != null ? b.retry : ATTACH_RETRY_MS;
    this.promptGraceMs = b.promptGrace != null ? b.promptGrace : PROMPT_GRACE_MS;
    this.tailPollMs = b.tailPoll != null ? b.tailPoll : TAIL_POLL_MS;
    this.sessions = new Map();
    this.starting = new Set();
    /* Absolute paths of the pw/log files staged for THIS
     * run's sessions, from the moment they are written
     * (before the session record exists — _startClaimed
     * awaits proc.start in between) until _finishSessionFiles
     * removes them at session end. liveStagedFiles() exposes
     * the set so the converge-on-start residue sweep can
     * never delete a live session's files (2056 CI fix). */
    this.stagedFiles = new Set();
  }
  /* liveStagedFiles — the staged pw/log paths belonging to
   * sessions this manager currently holds (staged or
   * running). A snapshot: callers re-read it at sweep time. */
  liveStagedFiles() { return [...this.stagedFiles]; }
  _log(line) { try { this.log.log(line); } catch {} }
  _emit(ev) { try { this.emit(ev); } catch {} }

  /* _validateExe — the A-1 gate: the exe resolves ONLY
   * through core-paths (a key, or the exact resolved path of
   * the openvpn entry). Runs BEFORE any tapctl invocation.
   * Fail-closed: no core-paths → refusal. */
  _validateExe(exe) {
    if (!this.corePaths) {
      throw new Error('openvpn start refused: the service has no root set to validate ' + JSON.stringify(String(exe || '')) + ' against');
    }
    const raw = String(exe || '');
    if (raw === 'openvpn') return this.corePaths.path('openvpn');
    const key = this.corePaths.keyForExePath ? this.corePaths.keyForExePath(raw) : null;
    if (key === 'openvpn') return this.corePaths.path('openvpn');
    throw new Error('executable is outside every registered app folder');
  }
  /* tapctl sits beside the VALIDATED exe — a config or param
   * cannot redirect it (it comes from core-paths' own
   * folder, never from beside a caller-supplied path). */
  _tapctlPath() {
    if (this.tapctlPathOverride) return this.tapctlPathOverride;
    return this.corePaths.path('tapctl');
  }

  /* provisionAdapter — list → reuse ours → create ours as
   * wintun → adopt a foreign adapter ONLY with a known
   * driver, and only when creation fails. */
  async provisionAdapter() {
    const tapctl = this._tapctlPath();
    if (this.platform === 'win32' && !fs.existsSync(tapctl)) {
      throw new Error('tapctl.exe is not shipped beside openvpn.exe (' + tapctl + ') — the OpenVPN adapter cannot be provisioned');
    }
    if (this.platform !== 'win32' && !this.tapctlPathOverride) {
      return { name: '', driver: 'wintun' };   // ovpn.go: off Windows, the default wintun pin, unpinned
    }
    const listed = await this.tapctlRunner(tapctl, ['list']);
    if (listed.err) {
      /* Go parity (ovpn.go provisionOvpnAdapter): a list
       * failure REFUSES the start — no fall-through to
       * create. Only the wording is FIX 10's (exit code +
       * stderr, tapctlFailureText); the refusal is Go's. */
      throw new Error(tapctlFailureText('tapctl list', listed));
    }
    const adapters = parseTapctlList(listed.out);
    for (const a of adapters) if (a.name === ADAPTER_NAME) return a;
    const created = await this.tapctlRunner(tapctl, ['create', '--hwid', 'wintun', '--name', ADAPTER_NAME]);
    if (created.err) {
      for (const a of adapters) {
        if (!a.driver) continue;   // unknown-driver adapters are never adopted
        this._log('ember-service: ovpn adapter: tapctl create failed (' +
          tapctlFailureText('tapctl create', created) + ') — adopting foreign adapter "' +
          a.name + '" (' + a.driver + ') as the fallback');
        return a;
      }
      throw new Error(tapctlFailureText('tapctl create --hwid wintun --name "' + ADAPTER_NAME + '"', created));
    }
    const relisted = await this.tapctlRunner(tapctl, ['list']);
    if (!relisted.err) {
      for (const a of parseTapctlList(relisted.out)) if (a.name === ADAPTER_NAME) return a;
    }
    return { name: ADAPTER_NAME, driver: 'wintun' };
  }

  /* _stageSecretFile — the pw/log staging discipline:
   * create under an unpredictable sibling name, pin the
   * protected DACL on the STAGING file (fail-closed), then
   * rename to a fresh unpredictable final name. */
  _stageSecretFile(prefix, finalSuffix, contents) {
    const stage = path.join(this.tempDir, prefix + this.randomBytes(12).toString('hex') + '.stage');
    /* BUILD 2057 (L-19): create the staging file EMPTY, pin
     * the protected DACL, and only THEN write the contents —
     * no window may hold secret content under an inherited
     * DACL (mode 0o600 is a no-op on Windows). */
    fs.writeFileSync(stage, '', { mode: 0o600 });
    const serr = this.protector.secureFile(stage);
    if (serr) {
      try { fs.unlinkSync(stage); } catch {}
      throw serr;
    }
    fs.writeFileSync(stage, contents);
    for (let i = 0; i < 16; i++) {
      const final = path.join(this.tempDir, prefix + this.randomBytes(12).toString('hex') + finalSuffix);
      if (!fs.existsSync(final)) {
        fs.renameSync(stage, final);
        return final;
      }
    }
    try { fs.unlinkSync(stage); } catch {}
    throw new Error('no free management password file name');
  }
  _writeMgmtPwFile(pw) {
    try { return this._stageSecretFile('ember-ovpn-mgmt-', '.pw', pw + '\n'); }
    catch (e) {
      if (String((e && e.message) || e).includes('no free')) throw e;
      throw new Error('protect the management password file: ' + String((e && e.message) || e));
    }
  }
  _createLogFile() {
    try { return this._stageSecretFile('ember-ovpn-', '.log', ''); }
    catch (e) {
      if (String((e && e.message) || e).includes('no free')) throw e;
      throw new Error('protect the daemon log file: ' + String((e && e.message) || e));
    }
  }

  /* start({ name, exe, configPath, workDir }) → ovpnState
   * { name, state, message?, up, down, sinceMs?, connected }.
   * The order is contractual: name → duplicate guards → exe
   * validation → sanitiser → adapter → port → pw/log files →
   * spawn → tailer + attach. */
  async start(params) {
    params = params || {};
    const name = String(params.name || '');
    if (!NAME_RE.test(name)) throw new Error('bad session name ' + JSON.stringify(name));
    const existing = this.sessions.get(name);
    if (existing && existing.state.state !== 'exited' && existing.state.state !== 'failed') {
      throw new Error('openvpn session ' + name + ' is already active');
    }
    if (this.starting.has(name)) throw new Error('start already in progress for ' + name);
    this.starting.add(name);
    try {
      return await this._startClaimed(params, name);
    } finally { this.starting.delete(name); }
  }

  async _startClaimed(params, name) {
    const exePath = this._validateExe(params.exe);          // A-1: BEFORE tapctl
    checkOvpnConfigFile(params.configPath);                 // sanitiser before anything launches
    const adapter = await this.provisionAdapter();
    const port = await freePort();
    const mgmtPw = this.randomBytes(24).toString('hex');
    let pwFile, logFile;
    try { pwFile = this._writeMgmtPwFile(mgmtPw); }
    catch (e) { throw new Error('stage the management password file: ' + String((e && e.message) || e)); }
    this.stagedFiles.add(pwFile);
    try { logFile = this._createLogFile(); }
    catch (e) {
      try { fs.unlinkSync(pwFile); } catch {}
      this.stagedFiles.delete(pwFile);
      throw new Error('stage the daemon log file: ' + String((e && e.message) || e));
    }
    this.stagedFiles.add(logFile);
    const procName = 'ovpn-' + name;
    const args = this._daemonArgs(params.configPath, adapter, port, pwFile, logFile);
    try {
      /* BUILD 2057 (L-1): the no-proc-manager refusal lives
       * INSIDE this try, so its throw takes the same staged-
       * file cleanup as a proc.start failure — the pw/log
       * files staged above can no longer leak on that path. */
      if (!this.proc) throw new Error('openvpn-manager: no proc-manager configured');
      await this.proc.start({ name: procName, exe: 'openvpn', args, workDir: params.workDir, stdin: true });
    } catch (e) {
      try { fs.unlinkSync(pwFile); } catch {}
      try { fs.unlinkSync(logFile); } catch {}
      this.stagedFiles.delete(pwFile);
      this.stagedFiles.delete(logFile);
      throw e;
    }
    const s = {
      name, procName, conn: null, mgmtPw, pwFile, logFile, logTail: [],
      /* Kept for the M-11 port-collision retry, which must
       * re-spawn the daemon with the identical shape. */
      configPath: params.configPath, workDir: params.workDir, adapter,
      state: { name, state: 'starting', up: 0, down: 0, sinceMs: Date.now(), connected: false },
      done: false, _doneResolve: null, donePromise: null,
      tailDone: null, _stopped: false, _daemonStopped: false, _portRetry: false,
    };
    s.donePromise = new Promise((r) => { s._doneResolve = r; });
    this.sessions.set(name, s);
    this._publish(s);
    s.tailDone = this._tailLog(s);
    /* BUILD 2057 (M-3): the attach promise is never left
     * unhandled — an unexpected throw out of _attach tears
     * the session down and marks it failed instead of
     * surfacing as an unhandled rejection over a session
     * stuck in `starting` with the daemon on hold. */
    s.attachPromise = this._attach(s, port).catch(async (e) => {
      const msg = String((e && e.message) || e);
      this._log('ember-service: ovpn attach failed for ' + name + ': ' + msg);
      try { await this._teardown(s, null, ''); } catch {}
      if (!s._stopped && s.state.state !== 'failed' && s.state.state !== 'exited') {
        this._setState(s, 'failed', 'the management channel attach failed: ' + msg);
      }
    });
    return this._snapshot(s);
  }

  /* _daemonArgs — the frozen spawn argv shape, shared by
   * the first start and the M-11 port-collision retry. */
  _daemonArgs(configPath, adapter, port, pwFile, logFile) {
    const args = [
      '--config', String(configPath),
      '--management', '127.0.0.1', String(port), pwFile,
      '--management-hold',
      '--connect-retry-max', '1',
      '--log-append', logFile,
    ];
    if (!configSetsVerb(configPath)) args.push('--verb', '3');
    args.push('--windows-driver', adapter.driver);
    if (adapter.name) args.push('--dev-node', adapter.name);
    return args;
  }

  _snapshot(s) {
    const out = { name: s.state.name, state: s.state.state, up: s.state.up, down: s.state.down, connected: s.state.connected };
    if (s.state.message) out.message = s.state.message;
    if (s.state.sinceMs) out.sinceMs = s.state.sinceMs;
    return out;
  }
  _publish(s) {
    const st = this._snapshot(s);
    this._emit({ v: 1, event: 'ovpn.state', data: {
      name: st.name, state: st.state, message: st.message || '', up: st.up, down: st.down, connected: st.connected } });
  }
  _setState(s, state, msg) {
    s.state.state = state;
    /* BUILD 2057 (M-2): `connected` is a claim about NOW, not
     * a latch — ANY transition out of the connected state
     * (connecting/reconnecting, auth, failed, exited) clears
     * it. The CONNECTED branch of _onLine re-sets it right
     * after its own _setState('connected', …) call. */
    if (state !== 'connected') s.state.connected = false;
    if (msg !== '' || state !== 'connected') s.state.message = msg;
    if (state === 'connected' && !s.state.sinceMs) s.state.sinceMs = Date.now();
    this._publish(s);
  }
  state(name) {
    const s = this.sessions.get(String(name));
    if (!s) return { name: String(name), state: 'idle', up: 0, down: 0, connected: false };
    return this._snapshot(s);
  }
  states() { return [...this.sessions.values()].map((s) => this._snapshot(s)); }

  /* _tailLog — 200 ms poll of the daemon log; every line is
   * logged and emitted as proc.output under the proc name.
   * On done: ONE final drain, then resolve (finishSession
   * Files waits on this BEFORE deleting the files — S-5). */
  async _tailLog(s) {
    const logPath = s.logFile;
    if (!logPath) return;
    let offset = 0, partial = '';
    const drain = () => {
      let data;
      try {
        const fd = fs.openSync(logPath, 'r');
        try {
          const size = fs.fstatSync(fd).size;
          if (size <= offset) return;
          const buf = Buffer.alloc(size - offset);
          fs.readSync(fd, buf, 0, buf.length, offset);
          offset = size;
          data = buf.toString('utf8');
        } finally { fs.closeSync(fd); }
      } catch (e) { this._noteTailError(s, logPath, e); return; }
      const text = partial + data;
      const lines = text.split('\n');
      partial = lines[lines.length - 1];
      for (const raw of lines.slice(0, -1)) {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        /* TIER-(B) FIX 8: keep the daemon's last lines on the
         * session itself. The log FILE is deleted by the
         * session teardown (S-5), so a failure state built
         * after teardown can only quote the daemon from a
         * copy the manager kept — this ring is that copy. */
        s.logTail.push(line);
        if (s.logTail.length > 10) s.logTail.shift();
        this._log('ember-service: ' + s.procName + ' stdout: ' + line);
        this._emit({ v: 1, event: 'proc.output', data: { name: s.procName, stream: 'stdout', line } });
      }
    };
    for (;;) {
      const done = await Promise.race([
        s.donePromise.then(() => true),
        new Promise((r) => setTimeout(() => r(false), this.tailPollMs)),
      ]);
      drain();
      if (done) return;   // the drain above WAS the final pass
    }
  }

  /* BUILD 2057 (L-3): a persistent tail I/O error must not
   * silently cut the daemon's voice — log it, rate-limited
   * to one line per 5 s per session, and keep polling (a
   * transient error still recovers on its own). */
  _noteTailError(s, logPath, e) {
    s._tailErrs = (s._tailErrs || 0) + 1;
    const now = Date.now();
    if (!s._tailErrLoggedAt || now - s._tailErrLoggedAt >= 5000) {
      s._tailErrLoggedAt = now;
      this._log('ember-service: ' + s.procName + ' daemon log tail read failed (' +
        String((e && e.message) || e) + ') for ' + logPath + ' — still retrying');
    }
  }

  _closeDone(s) {
    if (s.done) return;
    s.done = true;
    if (s._doneResolve) s._doneResolve();
  }
  /* BUILD 2057 (M-4): the stopped flag is set ONLY after a
   * successful stop, and a stop failure is THROWN to the
   * caller (and logged) — never swallowed. stop() relies on
   * this to stay retryable and to not paint `exited` over a
   * daemon that is still running; _teardown catches it so a
   * failure-path teardown still completes its other steps. */
  async _stopDaemonOnce(s) {
    if (s._daemonStopped) return;
    if (!this.proc) { s._daemonStopped = true; return; }
    try { await this.proc.stop(s.procName); }
    catch (e) {
      this._log('ember-service: ovpn daemon stop failed for ' + s.procName + ': ' +
        String((e && e.message) || e));
      throw e;
    }
    s._daemonStopped = true;
  }
  /* finishSessionFiles — wait for the tailer's final drain,
   * THEN delete pw + log (S-5 order, everywhere). */
  async _finishSessionFiles(s) {
    if (s.tailDone) { try { await s.tailDone; } catch {} }
    /* BUILD 2057 (L-2): a path leaves the session record and
     * the staged set ONLY when its unlink actually happened
     * (or the file is already gone — ENOENT is the goal
     * state). A failed unlink (e.g. a locked file) keeps the
     * path tracked, so liveStagedFiles()/the residue sweep
     * still know about it, and the failure is logged. */
    for (const key of ['pwFile', 'logFile']) {
      const p = s[key];
      if (!p) continue;
      let gone = false;
      try { fs.unlinkSync(p); gone = true; }
      catch (e) {
        if (e && e.code === 'ENOENT') gone = true;
        else this._log('ember-service: ovpn could not delete staged file ' + p + ': ' +
          String((e && e.message) || e) + ' — keeping it tracked for the residue sweep');
      }
      if (gone) { this.stagedFiles.delete(p); s[key] = ''; }
    }
  }
  async _teardown(s, failState, failMsg) {
    /* M-4: a daemon-stop failure is logged inside
     * _stopDaemonOnce; teardown still completes its other
     * steps (socket close, final drain, file deletion). */
    try { await this._stopDaemonOnce(s); } catch {}
    if (s.conn) { try { s.conn.destroy(); } catch {} }
    this._closeDone(s);
    await this._finishSessionFiles(s);
    if (failState) this._setState(s, failState, failMsg);
  }

  /* _attach — dial the management channel (200 ms retry over
   * the attach budget), run the prompt-aware handshake, then
   * consume notifications until the channel closes. */
  /* _neverOpenedMessage — the Go wording stays the PREFIX
   * (frozen), but TIER-(B) FIX 8 (CI run 14, 46577456286):
   * a daemon that died on a config fatal (its log said why)
   * surfaced here as the bare generic sentence, and the
   * daemon's own words — drained into the host log by the
   * tailer, with the log file itself deleted by teardown —
   * reached nobody. When the daemon exited during start
   * and/or its drained log tail is non-empty, both now ride
   * in the state message. A silent, still-running daemon
   * keeps the exact Go sentence (the stub lock pins it). */
  _neverOpenedMessage(s, daemonExit) {
    let msg = 'the management channel never opened';
    if (daemonExit) msg += ' — the daemon exited during start (exit code ' + daemonExit.exitCode + ')';
    const tail = (s.logTail || []).slice(-5).filter(Boolean);
    if (tail.length) msg += ' — daemon log tail: ' + tail.join(' | ');
    return msg;
  }

  /* BUILD 2057 (M-11) — freePort() probes a port, closes it
   * and hands the number to the daemon, which binds it
   * later: a classic TOCTOU. When another process wins that
   * race, the daemon dies on its management bind ("Cannot
   * bind … / Address already in use" in its log) and the
   * attach loop would otherwise report only the generic
   * never-opened sentence after the full budget. Detection:
   * the daemon EXITED during attach AND its own log (the
   * drained tail, or the log file read directly — the tailer
   * may not have polled yet) names a bind failure. Response:
   * tear the dead attempt down, re-stage the files, re-pick
   * a fresh port and re-spawn ONCE (s._portRetry bounds it);
   * the recursive _attach then runs the normal flow, and a
   * second failure takes the ordinary failed path. */
  async _retryAfterPortCollision(s, daemonExit) {
    if (!daemonExit || s._portRetry || !this.proc) return false;
    let evidence = (s.logTail || []).join('\n');
    if (s.logFile) { try { evidence += '\n' + fs.readFileSync(s.logFile, 'utf8'); } catch {} }
    if (!/bind|address already in use/i.test(evidence)) return false;
    s._portRetry = true;
    this._log('ember-service: ovpn ' + s.name +
      ': management port collision at daemon bind — retrying once with a fresh port');
    await this._teardown(s, null, '');
    let pwFile = null, logFile = null;
    try {
      pwFile = this._writeMgmtPwFile(s.mgmtPw);
      this.stagedFiles.add(pwFile);
      logFile = this._createLogFile();
      this.stagedFiles.add(logFile);
    } catch {
      if (pwFile) { try { fs.unlinkSync(pwFile); } catch {} this.stagedFiles.delete(pwFile); }
      return false;
    }
    s.pwFile = pwFile;
    s.logFile = logFile;
    const port = await freePort();
    try {
      await this.proc.start({ name: s.procName, exe: 'openvpn',
        args: this._daemonArgs(s.configPath, s.adapter, port, pwFile, logFile),
        workDir: s.workDir, stdin: true });
    } catch {
      try { fs.unlinkSync(pwFile); } catch {}
      try { fs.unlinkSync(logFile); } catch {}
      this.stagedFiles.delete(pwFile);
      this.stagedFiles.delete(logFile);
      s.pwFile = '';
      s.logFile = '';
      return false;
    }
    /* The retry's daemon is a NEW process: the stopped flag
     * from the first attempt's teardown must not exempt it
     * from its own stop, and the tailer needs a fresh done
     * promise to drain against. */
    s._daemonStopped = false;
    s.done = false;
    s.donePromise = new Promise((r) => { s._doneResolve = r; });
    s.tailDone = this._tailLog(s);
    this._publish(s);
    await this._attach(s, port);
    return true;
  }

  async _attach(s, port) {
    const deadline = Date.now() + this.attachBudgetMs;
    let conn = null, lastErr = null, daemonExit = null;
    for (;;) {
      if (s.done) return;
      /* TIER-(B) FIX 8: a daemon that has already exited
       * will never open its channel — stop dialling a corpse
       * and fail with its words (below) instead of burning
       * the whole 30 s budget first. The snapshot is taken
       * BEFORE teardown, whose own stop would otherwise be
       * the exit this reports. */
      if (this.proc) {
        try {
          const ps = this.proc.state(s.procName);
          if (ps && ps.exited) { daemonExit = ps; break; }
        } catch {}
      }
      try {
        conn = await this._dialOnce(port);
        if (conn) break;
      } catch (e) { lastErr = e; }
      if (Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, this.attachRetryMs));
    }
    if (!conn) {
      /* BUILD 2057 (M-11): a management-port collision (the
       * probed port was taken before the daemon bound it)
       * retries ONCE on a fresh port instead of surfacing as
       * the silent attach timeout. */
      if (await this._retryAfterPortCollision(s, daemonExit)) return;
      await this._teardown(s, null, '');
      this._setState(s, 'failed', this._neverOpenedMessage(s, daemonExit));
      return;
    }
    s.conn = conn;
    const lines = [];
    const waiters = [];
    let closed = false;
    const pushLine = (line) => {
      if (waiters.length) waiters.shift()(line);
      else lines.push(line);
    };
    const nextLine = () => {
      if (lines.length) return Promise.resolve(lines.shift());
      if (closed) return Promise.resolve(null);
      return new Promise((r) => waiters.push(r));
    };
    // The prompt-aware byte pump: emit on '\n' (trailing '\r'
    // trimmed) AND the moment the partial buffer equals
    // exactly "ENTER PASSWORD:" — the daemon blocks after
    // the unterminated prompt, so nothing glues onto it. A
    // CRLF immediately following an emitted prompt is that
    // prompt's own terminator in older line-shaped fakes and
    // is swallowed.
    let partial = Buffer.alloc(0);
    let promptEOL = false;
    conn.on('data', (chunk) => {
      for (const b of chunk) {
        if (promptEOL) {
          if (b === 0x0d) continue;
          promptEOL = false;
          if (b === 0x0a) continue;
        }
        if (b === 0x0a) {
          let line = partial.toString('utf8');
          if (line.endsWith('\r')) line = line.slice(0, -1);
          partial = Buffer.alloc(0);
          pushLine(line);
          continue;
        }
        partial = Buffer.concat([partial, Buffer.from([b])]);
        if (partial.toString('utf8') === 'ENTER PASSWORD:') {
          partial = Buffer.alloc(0);
          promptEOL = true;
          pushLine('ENTER PASSWORD:');
        }
      }
    });
    const onClose = () => {
      closed = true;
      while (waiters.length) waiters.shift()(null);
    };
    conn.on('close', onClose);
    conn.on('error', onClose);

    const hs = await this._handshake(s, nextLine);
    if (!hs.ok) {
      await this._teardown(s, null, '');
      this._setState(s, 'failed', hs.msg);
      return;
    }
    /* BUILD 2057 (M-3): the post-handshake sends are guarded
     * — a socket write failure here tears the session down
     * and marks it failed, never an eternal `starting` with
     * the daemon left sitting on management-hold. */
    try {
      await this._send(s, 'state on');
      await this._send(s, 'bytecount 1');
      await this._send(s, 'hold release');
    } catch (e) {
      await this._teardown(s, null, '');
      this._setState(s, 'failed', 'the management channel broke during start: ' +
        String((e && e.message) || e));
      return;
    }
    this._setState(s, 'connecting', '');
    for (;;) {
      const line = await nextLine();
      if (line === null) break;
      this._onLine(s, line);
    }
    const ps = this.proc ? this.proc.state(s.procName) : { running: false };
    if (!ps.running) this._setState(s, 'exited', s.state.message || '');
    await this._teardown(s, null, '');
  }

  _dialOnce(port) {
    return new Promise((resolve, reject) => {
      let conn;
      try { conn = this.dial('127.0.0.1', port); }
      catch (e) { reject(e); return; }
      if (!conn || typeof conn.on !== 'function') { reject(new Error('dial produced no socket')); return; }
      // An injected fake may already be connected; a real
      // net.Socket emits 'connect'. Resolve on whichever
      // comes first: 'connect', or a short tick for fakes
      // that never emit it but accept writes.
      let settled = false;
      const ok = () => { if (!settled) { settled = true; resolve(conn); } };
      conn.once('connect', ok);
      conn.once('error', (e) => { if (!settled) { settled = true; reject(e); } });
      if (conn._fake || conn.connecting === false) setTimeout(ok, 0);
      else setTimeout(ok, 25);
    });
  }

  /* _handshake — read until landmarks (mgmtHandshake's
   * contract): greeting phase until "ENTER PASSWORD:"
   * (>-prefixed lines go to onLine; greeting lines followed
   * by promptGrace of silence mean this daemon has no
   * prompt — success), send the password, verdict phase
   * until "SUCCESS:" (>-lines to onLine; anything else is
   * the refusal). ONE timer bounds the whole exchange. */
  async _handshake(s, nextLine) {
    if (!s.mgmtPw) return { ok: true, msg: '' };
    const deadline = Date.now() + this.greetTimeoutMs;
    const timedLine = async (ms) => {
      const left = Math.min(ms, deadline - Date.now());
      if (left <= 0) return 'TIMEOUT';
      return Promise.race([
        nextLine(),
        new Promise((r) => setTimeout(() => r('TIMEOUT'), left)),
      ]);
    };
    let greeted = false;
    for (;;) {
      const line = await timedLine(greeted ? this.promptGraceMs : this.greetTimeoutMs);
      if (line === 'TIMEOUT') {
        if (greeted) return { ok: true, msg: '' };   // greeting arrived, no prompt follows: no-prompt daemon
        return { ok: false, msg: 'the management channel did not greet in time' };
      }
      if (line === null) return { ok: false, msg: 'the management channel closed before its greeting' };
      if (line.startsWith('ENTER PASSWORD:')) break;
      if (line.startsWith('>')) { this._onLine(s, line); greeted = true; continue; }
      this._onLine(s, line);
      return { ok: true, msg: '' };
    }
    try { await this._send(s, s.mgmtPw); }
    catch { return { ok: false, msg: 'the management channel password prompt could not be answered' }; }
    for (;;) {
      const resp = await timedLine(this.greetTimeoutMs);
      if (resp === 'TIMEOUT' || resp === null) {
        return { ok: false, msg: 'the management channel closed during its password handshake' };
      }
      if (resp.startsWith('SUCCESS:')) return { ok: true, msg: '' };
      if (resp.startsWith('>')) { this._onLine(s, resp); continue; }
      return { ok: false, msg: 'the management channel refused the session password' };
    }
  }

  _send(s, line) {
    return new Promise((resolve, reject) => {
      if (!s.conn) { reject(new Error('management channel is not open')); return; }
      s.conn.write(line + '\r\n', (e) => (e ? reject(e) : resolve()));
    });
  }

  /* _onLine — the >STATE / >BYTECOUNT / >PASSWORD / >FATAL
   * state machine (ovpn.go onLine), state vocabulary:
   * idle|starting|connecting|connected|auth|failed|exited. */
  _onLine(s, line) {
    if (line.startsWith('>STATE:')) {
      const parts = line.slice('>STATE:'.length).split(',');
      if (parts.length >= 2) {
        const word = parts[1];
        if (word === 'CONNECTED') {
          this._setState(s, 'connected', parts.length >= 3 ? parts[2] : '');
          s.state.connected = true;
          this._publish(s);
        } else if (word === 'AUTH') this._setState(s, 'auth', 'waiting for credentials');
        else if (word === 'RECONNECTING') this._setState(s, 'connecting', 'reconnecting');
        else if (word === 'EXITING') this._setState(s, 'exited', '');
        else this._setState(s, 'connecting', word.toLowerCase());
      }
    } else if (line.startsWith('>BYTECOUNT:')) {
      const parts = line.slice('>BYTECOUNT:'.length).split(',');
      if (parts.length === 2) {
        s.state.down = parseInt(parts[0].trim(), 10) || 0;
        s.state.up = parseInt(parts[1].trim(), 10) || 0;
        this._publish(s);
      }
    } else if (line.startsWith('>PASSWORD:')) {
      if (line.includes("Need 'Auth'")) this._setState(s, 'auth', 'the server asks for a username and password');
      else if (line.includes('Verification Failed')) this._setState(s, 'failed', 'the server refused the credentials');
    } else if (line.startsWith('>FATAL:')) {
      this._setState(s, 'failed', line.slice('>FATAL:'.length).trim());
    }
  }

  /* stop(name | {name}) → ovpnState. Idempotent: the first
   * caller runs the ordered sequence; repeats return the
   * current snapshot. A refused (unknown) session is an
   * error carrying an idle state, as in ovpn.go. */
  async stop(params) {
    const name = typeof params === 'string' ? params : (params || {}).name;
    const s = this.sessions.get(String(name));
    if (!s) {
      throw Object.assign(new Error('no openvpn session ' + String(name)),
        { state: { name: String(name), state: 'idle', up: 0, down: 0, connected: false } });
    }
    if (s._stopped) return this._snapshot(s);
    try { await this._send(s, 'signal SIGTERM'); } catch {}
    /* BUILD 2057 (M-4): a daemon-stop failure PROPAGATES —
     * _stopped is set only after the whole sequence succeeds
     * and the state is not painted `exited` over a daemon
     * that may still be running, so a later stop() retries
     * the stop for real. */
    await this._stopDaemonOnce(s);
    if (s.conn) { try { s.conn.destroy(); } catch {} }
    this._closeDone(s);
    await this._finishSessionFiles(s);
    s._stopped = true;
    this._setState(s, 'exited', '');
    return this._snapshot(s);
  }
}

module.exports = { OpenvpnManager, BLOCKED_DIRECTIVES, checkOvpnConfigText,
  checkOvpnConfigFile, configSetsVerb, parseTapctlList, sweepOvpnResidue, freePort,
  defaultTapctlRunner, decodeTapctlOutput, tapctlFailureText,
  ADAPTER_NAME, TAPCTL_TIMEOUT_MS, ATTACH_BUDGET_MS, GREET_TIMEOUT_MS };
