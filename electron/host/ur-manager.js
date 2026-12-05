'use strict';
/* BUILD 2050 (R-28, B-UR) — ur-manager: the URnetwork SDK
 * face, re-homed from the retired Go service's ur.go onto
 * the vendor connect-core CLI (the owner's B-UR decision:
 * MLM's vendor-CLI shape, adopted 2026-12-01).
 *
 * The shell contract is 2049's, unchanged (integration.js):
 *   ur.status {}                  → {available, reason?,
 *     connected, country?, tunneled, state, lastError?}
 *     with state ∈ idle | connecting | connected | failed
 *   ur.connect {apiKey, country?} → urStatus — ASYNCHRONOUS:
 *     validates, kicks the attempt off, returns the current
 *     state word at once; the outcome arrives via ur.status.
 *   ur.disconnect {}              → urStatus (cancels an
 *     in-flight attempt and wins over it — generation guard)
 *   ur.countries {apiKey?}        → [{id, name}]
 *
 * The mechanics behind the contract are the CLI's (MLM study
 * §9.2, from the shipped package — behaviour, reimplemented
 * here, no code carried over):
 *   - the binary is bringyour's connect core compiled as a
 *     CLI (urnetwork.exe, MPL-2.0, vendored byte-exact under
 *     vendor/urnetwork and hash-pinned by the fetch script);
 *   - every invocation is `urnetwork.exe -state <dir>
 *     -account <jwt-file> <…>` with cwd = the state dir;
 *   - the long-running connect adds `-socks 127.0.0.1:20890
 *     -http 127.0.0.1:20891 -memory 64 -desc <desc> -control`
 *     and an optional `-location <ConnectLocation JSON>`;
 *     it speaks `[ur] `-prefixed stdout lines (`listening`,
 *     `error <msg>`, `ev {json}`) and takes stdin commands
 *     while `-control` is passed (closing stdin is its
 *     graceful-stop signal);
 *   - one-shot reads are `-api <what> -out <file>` (75 s
 *     budget) in a SEPARATE state dir — never two cores on
 *     one folder;
 *   - exit codes classify: 2 = no account, 3 = refused,
 *     4 = logged out.
 *
 * The account (2049's exchange, unchanged): the renderer
 * hands the vault `urn_` API key per call; the manager
 * exchanges it ONCE via POST /network/auth-client at
 * https://api.bringyour.com (Bearer <key>) for a client JWT
 * and caches the JWT IN MEMORY ONLY, keyed by a SHA-256 of
 * the key (each exchange mints a NEW client on the account,
 * so re-exchanging per connect would burn the client
 * limit). The JWT — never the key — is written to the one
 * account file every core invocation reads
 * (<stateRoot>/account/jwt), under the protected store's
 * DACL. The key itself never appears in argv, env, any log
 * line, or any file.
 *
 * PROVIDING IS PINNED OFF: the connect argv carries no
 * provide flag of any kind (the CLI's client run is the
 * only run this manager ever spawns), and the ur2050 suite
 * asserts the exact argv shape so a provide-enabling flag
 * can never slip in unnoticed.
 *
 * HONESTY (the pump's gate, re-implemented per R-29):
 * `connected` is painted ONLY after a real fetch has passed
 * through the CLI's SOCKS front for this session — SOCKS5
 * greeting + CONNECT + a full TLS handshake + an HTTP
 * response from a probe host, through 127.0.0.1:20890.
 * `tunneled` carries the map's redefinition (§2.9a): the
 * CLI's SOCKS answers AND that through-SOCKS fetch has
 * passed for this session. A spawn, a `listening` line, or
 * the CLI's own optimism never stamps Connected alone.
 * CLI death mid-session is reconciled in status(): the
 * state reads failed with the classified exit — never left
 * as Connected.
 *
 * State dirs are the host's own (R-07): <userData>/urnetwork
 * with account/ + api/ + tile/ under it, created by this
 * manager before any spawn. Boot adoption of a live CLI
 * session does not exist (recorded 2049 behaviour, §2.9a);
 * a stranded urnetwork.exe from a dead host is the Job
 * Object's kill and converge's orphan reap (its image name
 * enters both through core-paths). */
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const tls = require('tls');
const https = require('https');
const crypto = require('crypto');
const { createProtector } = require('./protected-store');

const SOCKS_PORT = 20890;
const HTTP_PORT = 20891;
const API_BASE = 'https://api.bringyour.com';
const TILE_PROC = 'ur-tile';
const API_PROC = 'ur-api';

/* Budgets (the vendor discipline): the one-shot API budget
 * is MLM's 75 s; the exchange is 2049's 30 s; the connect
 * proof window is the phone's provider window (150 s) with
 * the fronts expected inside the first 100 s of it. */
const EXCHANGE_TIMEOUT_MS = 30_000;
const API_TIMEOUT_MS = 75_000;
const CONNECT_TIMEOUT_MS = 150_000;
const PROOF_ATTEMPT_TIMEOUT_MS = 12_000;
const JWT_LEEWAY_MS = 5 * 60_000;
const JWT_UNPARSEABLE_TTL_MS = 10 * 60_000;

const EXIT_NO_ACCOUNT = 2;
const EXIT_REFUSED = 3;
const EXIT_LOGGED_OUT = 4;

/* Probe hosts: filtered names on purpose (the phone's own
 * check) — a handshake with them proves the bytes went
 * through the providers, not through a local answer. */
const PROBE_HOSTS = [
  { host: 'www.youtube.com', path: '/generate_204' },
  { host: 'www.instagram.com', path: '/' },
];

function keyHash(apiKey) {
  return crypto.createHash('sha256').update(String(apiKey)).digest('hex');
}

/* jwtExpiryMs reads the `exp` claim (cache hint only — the
 * token came straight from the vendor API over TLS). */
function jwtExpiryMs(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return 0;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload && payload.exp > 0 ? payload.exp * 1000 : 0;
  } catch { return 0; }
}

/* The core's own failure words, read honestly: known vendor
 * error vocabulary mapped to plain sentences; anything else
 * passes through verbatim (never swallowed, never dressed). */
function readableError(raw) {
  const e = String(raw || '');
  const low = e.toLowerCase();
  if (!e) return '';
  if (low.includes('client_limit')) return 'the URnetwork account has reached its device limit';
  if (low.includes('upgrade_required')) return 'the URnetwork free plan does not allow another device on this account';
  if (low.startsWith('auth') || low.includes(' 401') || low.includes(' 403') || low.includes('unauthorized')) {
    return 'URnetwork refused this device\'s sign-in — the account session was revoked or expired; reconnect to sign in again';
  }
  if (low.includes('no answer') || low.includes('timeout') || low.includes('deadline') || low.includes('no such host')) {
    return 'the URnetwork server did not answer from this network';
  }
  return e;
}

/* The production exchanger (2049's, unchanged): POST
 * /network/auth-client with the API key as the Bearer
 * credential → {by_client_jwt}. The key is used for this
 * request only and never logged. */
function exchangeURJWT(apiKey, opts) {
  opts = opts || {};
  const timeoutMs = opts.timeoutMs || EXCHANGE_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    /* BUILD 2058 (L-9): an overall wall-clock deadline in
     * addition to the https socket-inactivity timeout below
     * — a server that keeps the socket barely active could
     * otherwise stretch the exchange far past timeoutMs. */
    let settled = false;
    const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(deadline); fn(v); };
    const deadline = setTimeout(() => {
      try { req.destroy(new Error('ur: auth-client exchange timed out')); } catch {}
      finish(reject, new Error('ur: auth-client exchange timed out'));
    }, timeoutMs);
    const body = JSON.stringify({ description: 'Ralysnd Ember (Windows)', device_spec: 'windows' });
    const req = https.request(API_BASE + '/network/auth-client', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        Authorization: 'Bearer ' + apiKey,
      },
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size <= (1 << 20)) chunks.push(c); });
      res.on('end', () => {
        let out = null;
        try { out = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* handled below */ }
        if (!out) return finish(reject, new Error('ur: auth-client exchange returned an unreadable response (HTTP ' + res.statusCode + ')'));
        if (out.error && out.error.message) return finish(reject, new Error('ur: auth-client refused the API key: ' + out.error.message));
        if (res.statusCode !== 200 || !out.by_client_jwt) {
          return finish(reject, new Error('ur: auth-client exchange failed (HTTP ' + res.statusCode + ') — the API key was not accepted'));
        }
        finish(resolve, out.by_client_jwt);
      });
    });
    req.on('timeout', () => req.destroy(new Error('ur: auth-client exchange timed out')));
    req.on('error', (e) => finish(reject, new Error('ur: auth-client exchange failed: ' + String((e && e.message) || e))));
    req.end(body);
  });
}

/* One through-SOCKS fetch: SOCKS5 greeting + CONNECT to
 * host:443 + a full TLS handshake + one HTTP request; the
 * far server's response status line is the proof bytes
 * flowed both ways through the tunnel. */
function fetchThroughSocks(host, reqPath, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    let stage = 0;
    let secure = null;
    const sock = new net.Socket();
    const end = (ok) => {
      if (done) return;
      done = true;
      try { if (secure) secure.destroy(); } catch {}
      try { sock.destroy(); } catch {}
      resolve(ok);
    };
    sock.setTimeout(Math.max(1_000, timeoutMs), () => end(false));
    sock.on('error', () => end(false));
    /* Both SOCKS replies are BUFFERED and parsed whole
     * before anything else happens (2057 M-5): a reply can
     * arrive fragmented across TCP chunks, and handing the
     * socket to TLS with CONNECT-reply bytes still in
     * flight corrupts the handshake — a healthy session
     * then reads as "not proven". */
    let buf = Buffer.alloc(0);
    sock.connect(SOCKS_PORT, '127.0.0.1', () => sock.write(Buffer.from([5, 1, 0])));
    sock.on('data', (d) => {
      try {
        buf = Buffer.concat([buf, d]);
        if (stage === 0) {
          if (buf.length < 2) return;               // the greeting reply itself may fragment
          if (buf[0] !== 5 || buf[1] !== 0) return end(false);
          buf = buf.slice(2);
          stage = 1;
          const h = Buffer.from(host, 'ascii');
          sock.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([443 >> 8, 443 & 0xff])]));
          /* fall through: any bytes already buffered belong
           * to the CONNECT reply and are parsed below */
        }
        if (stage === 1) {
          /* The FULL CONNECT reply: VER/REP/RSV/ATYP + the
           * bound address (4 B for IPv4, a length-prefixed
           * name for ATYP 3, 16 B for IPv6) + the bound
           * port. Wait until every byte of it has arrived. */
          if (buf.length < 4) return;
          if (buf[0] !== 5 || buf[1] !== 0) return end(false);
          let need;
          if (buf[3] === 1) need = 4 + 4 + 2;
          else if (buf[3] === 4) need = 4 + 16 + 2;
          else if (buf[3] === 3) {
            if (buf.length < 5) return;
            need = 4 + 1 + buf[4] + 2;
          } else return end(false);
          if (buf.length < need) return;
          const rest = buf.slice(need);
          buf = Buffer.alloc(0);
          stage = 2;
          sock.removeAllListeners('data');
          /* Anything past the reply is the TLS stream's —
           * put it back so the handshake sees it in order. */
          if (rest.length) sock.unshift(rest);
          secure = tls.connect({ socket: sock, servername: host, rejectUnauthorized: true }, () => {
            secure.write('GET ' + reqPath + ' HTTP/1.1\r\nHost: ' + host + '\r\nConnection: close\r\n\r\n');
          });
          let head = '';
          secure.on('data', (c) => {
            head += c.toString('latin1');
            if (head.includes('\r\n')) end(/^HTTP\/1\.[01] \d{3}/.test(head));
          });
          secure.on('error', () => end(false));
          secure.on('close', () => end(/^HTTP\/1\.[01] \d{3}/.test(head)));
        }
      } catch { end(false); }
    });
  });
}

/* The proof driver: hosts in order, attempts until the
 * deadline — the first full fetch that passes proves the
 * session. Cancel-aware via opts.cancelled(). */
async function proveThroughSocks(opts) {
  const deadline = opts.now() + opts.budgetMs;
  while (opts.now() < deadline) {
    if (opts.cancelled && opts.cancelled()) return false;
    for (const probe of PROBE_HOSTS) {
      if (opts.now() >= deadline) break;
      const left = deadline - opts.now();
      const ok = await opts.fetch(probe.host, probe.path, Math.min(PROOF_ATTEMPT_TIMEOUT_MS, Math.max(1_000, left)));
      if (ok) return true;
      if (opts.cancelled && opts.cancelled()) return false;
    }
    if (opts.now() + 1_500 < deadline) await opts.sleep(1_500);
  }
  return false;
}

function deviceDescription(osImpl) {
  const build = Number(String((osImpl || os).release()).split('.')[2]) || 0;
  return 'Ralysnd Ember · Windows ' + (build >= 22000 ? '11' : '10');
}

class UrManager {
  /* deps: { corePaths, log, proc, protector?, stateRoot |
   * stateRootFn, exchange?, fetch?, now?, sleep?, fsImpl?,
   * osImpl? } — proc is the host proc-manager (R-05);
   * exchange/fetch are seams the suites drive; the shipped
   * defaults are the real network paths above. */
  constructor(deps) {
    deps = deps || {};
    this.corePaths = deps.corePaths || null;
    this.log = deps.log || { log: () => {} };
    this.proc = deps.proc || null;
    this.protector = deps.protector || createProtector();
    this.stateRootDep = deps.stateRoot || null;
    this.stateRootFn = deps.stateRootFn || null;
    this.exchange = deps.exchange || ((apiKey) => exchangeURJWT(apiKey));
    this.fetch = deps.fetch || ((host, p, t) => fetchThroughSocks(host, p, t));
    /* Suite seam: the proof window is injectable so the stub
     * lock can drive a full timeout in milliseconds; the
     * shipped default is CONNECT_TIMEOUT_MS. */
    this.connectTimeoutMs = deps.connectTimeoutMs > 0 ? deps.connectTimeoutMs : CONNECT_TIMEOUT_MS;
    this.now = deps.now || Date.now;
    this.sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.fs = deps.fsImpl || fs;
    this.osImpl = deps.osImpl || os;

    this.state = 'idle';           // idle | connecting | connected | failed
    this.lastError = '';
    this.countryName = '';         // the live session's pinned country name ('' = Best Available / none)
    this.requestCountry = '';      // the in-flight request's country (id or name as handed in)
    this.attempt = 0;              // generation counter — disconnect/supersede wins
    this.sessionKeyHash = '';      // hash of the key the live/in-flight session belongs to
    this.listening = false;        // the tile's `[ur] listening` line seen
    this.proofPassed = false;      // the through-SOCKS fetch passed for this session
    this.tileSpawned = false;      // a tile proc was started by this manager and not yet reconciled
    this.lastCliError = '';        // the tile's latest `[ur] error …` line
    this.loggedOut = false;        // an `ev {t:'logout'}` arrived for this session
    this.refusedWhy = '';          // an `ev {t:'refused'}` reason
    this.apiError = '';            // the current one-shot's `[ur] error …` line
    this.jwtCache = new Map();     // keyHash → {token, expMs}
    this.jwtWarnedUnparseable = false;
    this.writtenJwt = '';          // the JWT currently in the account file
    this.dirsReady = false;
    this.chain = Promise.resolve(); // the account lock: one-shots + spawn sections serialised

    if (this.proc && typeof this.proc.addLineHook === 'function') {
      this.proc.addLineHook((name, stream, line) => this.onLine(name, stream, line));
    }
  }

  _log(line) { try { this.log.log(line); } catch {} }

  /* ---------- paths & availability ---------- */

  stateRoot() {
    if (this.stateRootDep) return this.stateRootDep;
    if (this.stateRootFn) return this.stateRootFn();
    return path.join(this.osImpl.homedir(), '.ralysnd-ember', 'urnetwork');
  }
  accountDir() { return path.join(this.stateRoot(), 'account'); }
  accountFile() { return path.join(this.accountDir(), 'jwt'); }
  apiDir() { return path.join(this.stateRoot(), 'api'); }
  tileDir() { return path.join(this.stateRoot(), 'tile'); }

  binaryPath() {
    if (!this.corePaths) return '';
    try { return this.corePaths.path('urnetwork'); } catch { return ''; }
  }
  available() {
    const p = this.binaryPath();
    if (!p) return { ok: false, reason: 'the URnetwork core is not registered in this build' };
    let exists = false;
    try { exists = this.fs.existsSync(p); } catch { exists = false; }
    if (!exists) return { ok: false, reason: 'the URnetwork core binary (urnetwork.exe) is not present in this install' };
    return { ok: true, reason: '' };
  }

  /* The state dirs are created by the HOST (R-07), before
   * any spawn; the account dir is DACL-protected once. */
  ensureDirs() {
    if (this.dirsReady) return;
    for (const d of [this.stateRoot(), this.accountDir(), this.apiDir(), this.tileDir()]) {
      this.fs.mkdirSync(d, { recursive: true });
    }
    const serr = this.protector.secureDir(this.accountDir());
    if (serr) {
      /* FAIL-CLOSED (2057 H-2), mirroring openvpn-manager's
       * _stageSecretFile: a dir whose protective DACL could
       * not be applied must never hold a JWT under inherited
       * permissions. dirsReady stays false and the failure
       * surfaces to the caller instead of being logged away. */
      this._log('ember-host: ur: account dir protection failed: ' + String((serr && serr.message) || serr));
      throw serr;
    }
    this.dirsReady = true;
  }

  /* ---------- the account lock ---------- */

  withLock(fn) {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  /* ---------- JWT cache + account file ---------- */

  async jwtFor(apiKey) {
    const h = keyHash(apiKey);
    const e = this.jwtCache.get(h);
    if (e && this.now() < e.expMs - JWT_LEEWAY_MS) return e.token;
    if (e) this.jwtCache.delete(h);
    const token = await this.exchange(apiKey);
    let expMs = jwtExpiryMs(token);
    if (!expMs) {
      if (!this.jwtWarnedUnparseable) {
        this.jwtWarnedUnparseable = true;
        this._log('ember-host: ur: a client JWT\'s expiry could not be parsed; caching it for ' +
          Math.round(JWT_UNPARSEABLE_TTL_MS / 60000) + ' min only');
      }
      expMs = this.now() + JWT_UNPARSEABLE_TTL_MS;
    }
    this.jwtCache.set(h, { token, expMs });
    return token;
  }

  invalidateJwt(hash) { if (hash) this.jwtCache.delete(hash); }

  /* Write the JWT to the one account file (atomic replace +
   * protected DACL). Only the JWT lands on disk — never the
   * key. A no-op when the file already carries this JWT. */
  writeAccountFile(jwt) {
    this.ensureDirs();
    if (this.writtenJwt === jwt) {
      try { if (this.fs.readFileSync(this.accountFile(), 'utf8').trim() === jwt) return; } catch { /* rewrite below */ }
    }
    const tmp = this.accountFile() + '.tmp';
    this.fs.writeFileSync(tmp, jwt);
    const serr = this.protector.secureFile(tmp);
    if (serr) {
      /* FAIL-CLOSED (2057 H-2), mirroring _stageSecretFile:
       * never rename an unprotected staging file into the
       * account file — drop it and surface the failure. */
      try { this.fs.unlinkSync(tmp); } catch {}
      this._log('ember-host: ur: account file protection failed: ' + String((serr && serr.message) || serr));
      throw serr;
    }
    this.fs.renameSync(tmp, this.accountFile());
    this.writtenJwt = jwt;
  }

  /* ---------- CLI line protocol ---------- */

  onLine(name, stream, line) {
    if (stream !== 'stdout') return;
    if (!line.startsWith('[ur] ')) return;
    const ev = line.slice(5);
    if (name === TILE_PROC) {
      if (ev.startsWith('listening')) { this.listening = true; return; }
      if (ev.startsWith('error ')) { this.lastCliError = ev.slice(6); return; }
      if (ev.startsWith('ev ')) {
        let j = null;
        try { j = JSON.parse(ev.slice(3)); } catch { return; }
        if (j && j.t === 'logout') this.loggedOut = true;
        else if (j && j.t === 'refused') this.refusedWhy = String(j.why || 'refused');
        return;
      }
    } else if (name === API_PROC) {
      if (ev.startsWith('error ')) this.apiError = ev.slice(6);
    }
  }

  /* ---------- exit classification ---------- */

  classifyExit(exitCode) {
    if (this.loggedOut || exitCode === EXIT_LOGGED_OUT) {
      return 'URnetwork refused this device\'s sign-in — the account session was revoked or expired; reconnect to sign in again';
    }
    if (exitCode === EXIT_NO_ACCOUNT) return 'the URnetwork core found no account (the account file was missing or empty)';
    if (exitCode === EXIT_REFUSED) {
      const why = readableError(this.refusedWhy || this.lastCliError);
      return why ? 'the URnetwork core refused the session: ' + why : 'the URnetwork core refused the session';
    }
    const why = readableError(this.lastCliError);
    if (why) return why;
    return 'the URnetwork core exited (code ' + exitCode + ')';
  }

  tileRunning() {
    if (!this.proc) return false;
    try { return !!this.proc.state(TILE_PROC).running; } catch { return false; }
  }

  /* Death reconciliation (tun-manager's discipline): a tile
   * that died on its own never leaves a stale word behind.
   * Runs at the head of status() — the renderer's 4 s poll
   * is the detection cadence the checklist names. */
  reconcileDeath() {
    if (!this.tileSpawned) return;
    if (this.state !== 'connecting' && this.state !== 'connected') return;
    let ps = null;
    try { ps = this.proc.state(TILE_PROC); } catch { return; }
    if (!ps || ps.running || !ps.exited) return;
    this.tileSpawned = false;
    this.listening = false;
    this.proofPassed = false;
    const was = this.state;
    this.state = 'failed';
    this.lastError = this.classifyExit(ps.exitCode);
    if (this.loggedOut || ps.exitCode === EXIT_LOGGED_OUT) this.invalidateJwt(this.sessionKeyHash);
    this._log('ember-host: ur: tile exited during ' + was + ' (code ' + ps.exitCode + '): ' + this.lastError);
  }

  /* ---------- the status shape (2049, verbatim fields) ---------- */

  status() {
    this.reconcileDeath();
    const avail = this.available();
    const connected = this.state === 'connected' && this.proofPassed && this.tileRunning();
    /* Self-consistency (2057 L-4): when the tile cannot be
     * confirmed alive (proc.state threw, so reconcileDeath
     * bailed and tileRunning fell to false), the state word
     * falls to the SAME fail-safe side as the boolean —
     * never state:'connected' alongside connected:false. */
    const stateWord = (this.state === 'connected' && !connected) ? 'failed' : this.state;
    const st = {
      available: avail.ok,
      connected,
      tunneled: connected,
      state: stateWord,
    };
    if (!avail.ok) st.reason = avail.reason;
    if (connected && this.countryName) st.country = this.countryName;
    if (stateWord === 'failed' && this.lastError) st.lastError = this.lastError;
    return st;
  }

  /* ---------- one-shot API runs ---------- */

  /* runApi(what, accountFile) → parsed JSON from the -out
   * file. Serialised under the account lock; runs in the
   * api state dir (never the tile's folder). Throws an
   * Error whose message is the honest failure. */
  async runApi(what, accountFile) {
    return this.withLock(async () => {
      this.ensureDirs();
      const dir = this.apiDir();
      const out = path.join(dir, 'answer-' + what + '.json');
      try { this.fs.unlinkSync(out); } catch {}
      this.apiError = '';
      let st;
      try {
        st = await this.proc.start({
          name: API_PROC, exe: 'urnetwork',
          args: ['-state', dir, '-account', accountFile, '-api', what, '-out', out],
          stdin: false, workDir: dir,
        });
      } catch (e) {
        throw new Error('ur: the URnetwork core could not be started: ' + String((e && e.message) || e));
      }
      const deadline = this.now() + API_TIMEOUT_MS;
      for (;;) {
        const ps = this.proc.state(API_PROC);
        if (ps.exited) { st = ps; break; }
        if (this.now() >= deadline) {
          try { await this.proc.stop(API_PROC); } catch {}
          throw new Error('ur: the URnetwork core did not answer in time');
        }
        await this.sleep(200);
      }
      if (st.exitCode === EXIT_LOGGED_OUT) {
        throw new Error('ur: URnetwork refused this device\'s sign-in — the account session was revoked or expired; reconnect to sign in again');
      }
      if (st.exitCode !== 0) {
        const why = readableError(this.apiError);
        throw new Error('ur: the URnetwork ' + what + ' lookup failed' +
          (why ? ': ' + why : ' (core exit ' + st.exitCode + ')'));
      }
      let json = null;
      try { json = JSON.parse(this.fs.readFileSync(out, 'utf8')); } catch {}
      try { this.fs.unlinkSync(out); } catch {}
      if (!json) throw new Error('ur: the URnetwork ' + what + ' lookup returned an unreadable answer');
      return json;
    });
  }

  /* locationsFor(accountFile) → [{id, name}] in the 2049
   * shape: countries with providers right now, most
   * providers first (the vendor's /network/provider-
   * locations payload, filtered to country rows). */
  async locationsFor(accountFile) {
    const json = await this.runApi('locations', accountFile);
    const list = Array.isArray(json && json.locations) ? json.locations : [];
    return list
      .filter((o) => o && o.location_type === 'country' && o.location_id && o.country_code && (Number(o.provider_count) || 0) > 0)
      .map((o) => ({
        id: String(o.location_id),
        name: String(o.name || o.country_code).trim() || String(o.country_code).toUpperCase(),
        providers: Number(o.provider_count) || 0,
      }))
      .sort((a, b) => b.providers - a.providers)
      .map((o) => ({ id: o.id, name: o.name }));
  }

  /* The full locations rows (with country codes + provider
   * counts) for the connect path's -location resolution. */
  async locationRowsFor(accountFile) {
    const json = await this.runApi('locations', accountFile);
    const list = Array.isArray(json && json.locations) ? json.locations : [];
    return list
      .filter((o) => o && o.location_type === 'country' && o.location_id && o.country_code && (Number(o.provider_count) || 0) > 0)
      .map((o) => ({
        id: String(o.location_id),
        name: String(o.name || o.country_code).trim() || String(o.country_code).toUpperCase(),
        code: String(o.country_code).toLowerCase(),
        providers: Number(o.provider_count) || 0,
      }))
      .sort((a, b) => b.providers - a.providers);
  }

  /* The ConnectLocation JSON the core takes for -location
   * (the SDK's own serialisation of a country pick). */
  connectLocationJson(row) {
    return JSON.stringify({
      connect_location_id: { location_id: row.id },
      name: row.name,
      location_type: 'country',
      country_code: row.code,
      country_location_id: row.id,
      provider_count: row.providers,
    });
  }

  /* ---------- countries (ur.countries) ---------- */

  async countries(params) {
    const p = params || {};
    const avail = this.available();
    if (!avail.ok) throw new Error('ur: ' + avail.reason);
    const apiKey = typeof p.apiKey === 'string' ? p.apiKey : '';
    if (apiKey) {
      const jwt = await this.jwtFor(apiKey);
      const live = (this.state === 'connecting' || this.state === 'connected') && this.tileSpawned;
      if (live && this.sessionKeyHash && this.sessionKeyHash !== keyHash(apiKey)) {
        /* A different account than the live session's
         * (2049's L2 discipline): answer from a throwaway
         * account file in the api dir — the live session's
         * account file is never rewritten under it.
         * The alt path is UNIQUE PER LOOKUP (2057 M-7):
         * account-scoped + a random suffix. The old fixed
         * account-alt.jwt was written/used/deleted outside
         * the account lock, so two concurrent lookups for
         * different accounts overwrote and deleted each
         * other's file (cross-account JWT use + leak). A
         * unique path makes each lookup independent without
         * serialising the lookups themselves — the core
         * runs inside runApi are already lock-serialised. */
        this.ensureDirs();
        const tmpFile = path.join(this.apiDir(),
          'account-alt-' + keyHash(apiKey).slice(0, 12) + '-' + crypto.randomBytes(8).toString('hex') + '.jwt');
        this.fs.writeFileSync(tmpFile, jwt);
        const serr = this.protector.secureFile(tmpFile);
        if (serr) {
          /* Same fail-closed rule as the account file
           * (2057 H-2): no lookup runs on an unprotected JWT. */
          try { this.fs.unlinkSync(tmpFile); } catch {}
          this._log('ember-host: ur: alt account file protection failed: ' + String((serr && serr.message) || serr));
          throw serr;
        }
        try { return await this.locationsFor(tmpFile); }
        finally { try { this.fs.unlinkSync(tmpFile); } catch {} }
      }
      this.writeAccountFile(jwt);
      return this.locationsFor(this.accountFile());
    }
    /* No key: the account file from an earlier exchange in
     * this host run is the only honest source. */
    let hasFile = false;
    try { hasFile = this.fs.existsSync(this.accountFile()) && this.fs.readFileSync(this.accountFile(), 'utf8').trim().length > 0; } catch {}
    if (!hasFile) {
      throw new Error('ur.countries needs an API key before the first connect (the location list comes from the account API)');
    }
    return this.locationsFor(this.accountFile());
  }

  /* ---------- connect (ur.connect) — asynchronous ---------- */

  async connect(params) {
    const p = params || {};
    if (typeof p.apiKey !== 'string' || !p.apiKey.trim()) {
      throw new Error('ur.connect needs the account API key');
    }
    const avail = this.available();
    if (!avail.ok) throw new Error('ur: ' + avail.reason);
    this.attempt++;
    const gen = this.attempt;
    this.state = 'connecting';
    this.lastError = '';
    this.countryName = '';
    this.requestCountry = typeof p.country === 'string' ? p.country : '';
    this.sessionKeyHash = keyHash(p.apiKey);
    this.listening = false;
    this.proofPassed = false;
    this.lastCliError = '';
    this.loggedOut = false;
    this.refusedWhy = '';
    this._log('ember-host: ur: connect attempt ' + gen + ' started (country: ' +
      (this.requestCountry || 'best available') + ')');
    const run = this.runConnect(gen, p.apiKey, this.requestCountry);
    run.catch((e) => { /* runConnect publishes its own failures; this is a last-resort net */
      this._log('ember-host: ur: connect attempt ' + gen + ' died unexpectedly: ' + String((e && e.message) || e));
    });
    return this.status();
  }

  failAttempt(gen, err) {
    if (this.attempt !== gen) return;
    this.state = 'failed';
    this.lastError = String((err && err.message) || err);
    this._log('ember-host: ur: connect attempt ' + gen + ' failed: ' + this.lastError);
  }

  async runConnect(gen, apiKey, country) {
    const stale = () => this.attempt !== gen;
    /* BUILD 2058 (H-1): stop the PREVIOUS session's tile at
     * attempt start, inside the account lock, BEFORE the
     * early-failure steps below (JWT exchange, account-file
     * write, location resolution). Previously those steps
     * could fail via failAttempt while the old tile kept
     * carrying traffic under a state that read 'failed'.
     * A failed stop fails this attempt honestly instead of
     * leaving the old session running. */
    if (this.tileSpawned || this.tileRunning()) {
      let stopErr = null;
      try {
        await this.withLock(async () => { await this.proc.stop(TILE_PROC); });
      } catch (e) { stopErr = e; }
      if (stopErr) {
        if (!stale()) this.failAttempt(gen, new Error('ur: reconnect could not stop the previous URnetwork core: ' + String((stopErr && stopErr.message) || stopErr)));
        return;
      }
      this.tileSpawned = false;
      this.listening = false;
      this.proofPassed = false;
    }
    if (stale()) return;
    let jwt;
    try {
      jwt = await this.jwtFor(apiKey);
    } catch (e) {
      if (!stale()) this.failAttempt(gen, e);
      return;
    }
    if (stale()) return;
    /* Guarded (2057 M-6): a disk/permission/DACL failure
     * writing the account file fails the ATTEMPT with the
     * error surfaced — it must never kill runConnect
     * silently and leave the face in `connecting` forever. */
    try {
      this.writeAccountFile(jwt);
    } catch (e) {
      if (!stale()) this.failAttempt(gen, e);
      return;
    }

    /* Resolve the country pick to the core's ConnectLocation
     * JSON (needs the account's own location list). */
    let locationArg = null;
    let countryName = '';
    if (country) {
      let rows;
      try {
        rows = await this.locationRowsFor(this.accountFile());
      } catch (e) {
        if (!stale()) this.failAttempt(gen, e);
        return;
      }
      if (stale()) return;
      const want = country.toLowerCase();
      const row = rows.find((r) => r.id === country || r.name.toLowerCase() === want);
      if (!row) {
        this.failAttempt(gen, new Error('ur: the chosen country is not available on this account right now'));
        return;
      }
      locationArg = this.connectLocationJson(row);
      countryName = row.name;
    }

    /* Spawn the tile (serialised with the one-shots: the
     * account file is settled before the core reads it).
     * The section itself is guarded (2057 M-6): a throw out
     * of it (e.g. ensureDirs now failing closed on a DACL
     * error, H-2) fails the attempt instead of escaping to
     * connect()'s log-only catch. */
    let spawned;
    try {
      spawned = await this.withLock(async () => {
      if (stale()) return false;
      this.ensureDirs();
      if (this.tileSpawned && this.tileRunning()) {
        try { await this.proc.stop(TILE_PROC); } catch {}
      }
      this.listening = false;
      this.lastCliError = '';
      this.loggedOut = false;
      this.refusedWhy = '';
      const args = [
        '-state', this.tileDir(),
        '-account', this.accountFile(),
        '-socks', '127.0.0.1:' + SOCKS_PORT,
        '-http', '127.0.0.1:' + HTTP_PORT,
        '-memory', '64',
        '-desc', deviceDescription(this.osImpl),
        '-control',
      ];
      if (locationArg) args.push('-location', locationArg);
      /* PROVIDING PINNED OFF: no provide flag exists in
       * this argv — the client run is the only run. The
       * ur2050 suite pins this exact shape. */
      try {
        await this.proc.start({ name: TILE_PROC, exe: 'urnetwork', args, stdin: true, workDir: this.tileDir() });
      } catch (e) {
        if (!stale()) this.failAttempt(gen, new Error('ur: the URnetwork core could not be started: ' + String((e && e.message) || e)));
        return false;
      }
      this.tileSpawned = true;
      this._log('ember-host: ur: tile spawned (attempt ' + gen + ')');
      return true;
      });
    } catch (e) {
      if (!stale()) this.failAttempt(gen, e);
      return;
    }
    if (!spawned) return;   // the spawn section already published any failure
    if (stale()) {          // a disconnect/supersede landed during the spawn — leave nothing running
      try { await this.proc.stop(TILE_PROC); } catch {}
      this.tileSpawned = false;
      return;
    }

    /* The proof window: wait for the fronts, then prove a
     * real fetch through the SOCKS front. The tile's own
     * exit at any point classifies the failure. */
    const deadline = this.now() + this.connectTimeoutMs;
    while (this.now() < deadline) {
      if (stale()) return;
      const ps = this.proc.state(TILE_PROC);
      if (ps.exited) {
        this.tileSpawned = false;
        if (this.loggedOut || ps.exitCode === EXIT_LOGGED_OUT) this.invalidateJwt(this.sessionKeyHash);
        this.failAttempt(gen, new Error(this.classifyExit(ps.exitCode)));
        return;
      }
      if (this.listening) {
        const left = deadline - this.now();
        const ok = await proveThroughSocks({
          now: this.now, sleep: this.sleep, fetch: this.fetch,
          budgetMs: Math.min(left, this.connectTimeoutMs),
          cancelled: () => stale() || !this.tileRunning(),
        });
        if (stale()) return;
        if (ok) {
          this.proofPassed = true;
          this.state = 'connected';
          this.countryName = countryName;
          this.lastError = '';
          this._log('ember-host: ur: connect attempt ' + gen + ' PROVEN through SOCKS ' + SOCKS_PORT +
            (countryName ? ' (exit ' + countryName + ')' : ' (best available)'));
          return;
        }
        /* The proof ran out its budget. If the tile died
         * under the proof, the exit classifies the failure;
         * a live tile with no proven fetch is the timeout. */
        const after = this.proc.state(TILE_PROC);
        if (after.exited) {
          this.tileSpawned = false;
          if (this.loggedOut || after.exitCode === EXIT_LOGGED_OUT) this.invalidateJwt(this.sessionKeyHash);
          this.failAttempt(gen, new Error(this.classifyExit(after.exitCode)));
          return;
        }
        break;
      }
      await this.sleep(200);
    }
    if (stale()) return;
    try { await this.proc.stop(TILE_PROC); } catch {}
    this.tileSpawned = false;
    this.failAttempt(gen, new Error('ur: timed out waiting for the URnetwork core to carry traffic through its SOCKS front (no provider session proved)'));
  }

  /* ---------- disconnect (ur.disconnect) ---------- */

  async disconnect() {
    this.attempt++;           // the generation bump: an in-flight attempt can publish nothing after this
    const was = this.state;
    /* Stop FIRST, and only a successful stop earns the
     * idle word (2057 M-8, the M-4 honesty pattern): if the
     * core stop fails, the core may still be alive with its
     * fronts open — the face must NOT report idle, the
     * failure is surfaced, and tileSpawned stays set so a
     * later disconnect can retry the stop. Flags clear
     * only on success. */
    let stopErr = null;
    if (this.tileSpawned || this.tileRunning()) {
      try { await this.proc.stop(TILE_PROC); } catch (e) { stopErr = e; }
    }
    if (stopErr) {
      this.state = 'failed';
      this.lastError = 'ur: disconnect could not stop the URnetwork core: ' + String((stopErr && stopErr.message) || stopErr);
      this._log('ember-host: ur: disconnect FAILED to stop the tile (was ' + was + '): ' + this.lastError);
      return this.status();
    }
    this.state = 'idle';
    this.lastError = '';
    this.countryName = '';
    this.requestCountry = '';
    this.listening = false;
    this.proofPassed = false;
    this.tileSpawned = false;
    if (was !== 'idle') this._log('ember-host: ur: disconnected (was ' + was + ')');
    return this.status();
  }

  /* Host shutdown: drop the session (proc-manager's stopAll
   * is the backstop; this is the orderly path). */
  async close() {
    try { await this.disconnect(); } catch {}
  }
}

module.exports = {
  UrManager,
  SOCKS_PORT,
  HTTP_PORT,
  keyHash,
  jwtExpiryMs,
  readableError,
  exchangeURJWT,
  fetchThroughSocks,
  proveThroughSocks,
  deviceDescription,
};
