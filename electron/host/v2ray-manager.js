'use strict';
/* BUILD 2060 (engine-2060-v2ray) — host-side V2Ray manager.
 *
 * What this is: the host half of the rewritten V2Ray integration. The
 * renderer half (renderer/v2ray-subs.js) owns subscriptions and the
 * per-subscription ping UI; this module owns the things only the host
 * can do honestly:
 *   - fetchSubscription: fetch a subscription URL (timeout, redirect
 *     cap, size cap, plain-language failure) — the built-in DarkPX /
 *     Ermao lists come through here at runtime.
 *   - pingProfile: REAL through-tunnel delay. A throwaway xray.exe
 *     instance runs the profile's ready-built config on a scratch
 *     SOCKS port (the src2 xray_platform.dart measureDelayEx shape:
 *     one throwaway core per profile, a real HTTP request through its
 *     SOCKS, ms or the real error — never a faked number). The child
 *     is killed in a finally; nothing survives the call.
 *   - speedTest: real through-tunnel download rate over the same
 *     throwaway-core shape.
 *   - validateConfig: `xray run -test` over the ready-built config
 *     (temp file, deleted in a finally).
 *   - readStats: the live up/down counters from the running core's
 *     metrics endpoint (127.0.0.1:<per-session port>/debug/vars; 49201
 *     is only the pre-allocation fallback), for per-config
 *     traffic accounting.
 *
 * The ready-built config TEXT comes from the caller (the renderer
 * builds it with EmberProfiles.buildXrayConfig — the one config
 * builder). This module never builds Xray JSON itself, so the two
 * halves cannot drift apart.
 *
 * Seams (deps) are injectable so the stub test drives the pure logic
 * without spawning anything: { corePaths, spawnImpl, httpsImpl,
 * httpImpl, netImpl, tlsImpl, fsImpl, osImpl }. Defaults are the real
 * Node modules. The integration router (host/integration.js, v2ray
 * family) constructs this manager lazily with the shipped corePaths.
 *
 * Leaves-behind (security constraint): every verb is one-shot. A ping
 * or speed test spawns one xray.exe that is killed before the verb
 * resolves or rejects; validateConfig spawns one xray.exe that exits
 * on its own. No firewall/WFP rule, no resident service, no live
 * tunnel, no auto-connect, no traffic leak — after quit/reboot nothing
 * of this module remains (the temp config file is deleted in a
 * finally; the subscription fetch keeps no state). */

const nodeHttps = require('https');
const nodeHttp = require('http');
const nodeNet = require('net');
const nodeTls = require('tls');
const nodeFs = require('fs');
const nodeOs = require('os');
const nodePath = require('path');
const { spawn: nodeSpawn } = require('child_process');
const nodeCrypto = require('crypto');

const DELAY_TEST_URL = 'https://www.google.com/generate_204';
const FETCH_TIMEOUT_MS = 20000;
const PING_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 3;
const MAX_SUB_BODY_BYTES = 5 * 1024 * 1024;
const METRICS_PORT = 49201; // fallback only; connects allocate per-session
/* BUILD 2063 fix (owner order): per-sub ping is 16-concurrent,
 * the PattNG shape. This default is LOCKED by the wb suite. */
const PING_CONCURRENCY_DEFAULT = 16;

/* parseMetricsVars(text) → { upBytes, downBytes } | null.
 * Xray's /debug/vars serves JSON whose "stats" object carries keys of
 * the form "outbound>>>proxy>>>traffic>>>uplink" / "...>>>downlink".
 * Sum every matching key (a config may carry more than one proxy
 * outbound). Returns null when the text is not that shape — the caller
 * reports "stats unavailable", never a guessed zero. */
function parseMetricsVars(text) {
  let j;
  try { j = JSON.parse(String(text || '')); } catch { return null; }
  const stats = (j && j.stats) || null;
  if (!stats || typeof stats !== 'object') return null;
  let up = 0, down = 0, found = false;
  for (const k of Object.keys(stats)) {
    if (/>>>traffic>>>uplink$/.test(k) && typeof stats[k] === 'number') { up += stats[k]; found = true; }
    if (/>>>traffic>>>downlink$/.test(k) && typeof stats[k] === 'number') { down += stats[k]; found = true; }
  }
  return found ? { upBytes: up, downBytes: down } : null;
}

/* SOCKS5 CONNECT over a plain Node socket: greeting → CONNECT to
 * destHost:destPort → the raw socket, ready for TLS. Throws with a
 * plain-language reason on any protocol failure. */
function socks5Connect(netImpl, tlsImpl, socksHost, socksPort, destHost, destPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = netImpl.connect({ host: socksHost, port: socksPort });
    let settled = false;
    const fail = (err) => {
      if (settled) return; settled = true;
      try { socket.destroy(); } catch { /* already gone */ }
      reject(err);
    };
    const timer = setTimeout(() => fail(new Error('SOCKS connect timed out after ' + Math.round(timeoutMs / 1000) + ' s')), timeoutMs);
    socket.once('error', (e) => fail(new Error('SOCKS connect failed: ' + (e && e.message ? e.message : String(e)))));
    socket.once('timeout', () => fail(new Error('SOCKS connect timed out')));
    /* BUILD 2063 (P-1): the probe core being killed mid-connect
     * (cancel) closes this socket without an error event on some
     * platforms — settle at once instead of riding the timeout. */
    socket.once('close', () => fail(new Error('SOCKS connect closed before the tunnel opened')));
    socket.setTimeout(timeoutMs);
    const hostBuf = Buffer.from(destHost, 'utf8');
    const req = Buffer.concat([
      Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
      hostBuf,
      Buffer.from([(destPort >> 8) & 0xff, destPort & 0xff]),
    ]);
    const buf = [];
    let stage = 0; // 0 = greeting reply (2 bytes), 1 = connect reply (10 bytes)
    socket.on('data', (chunk) => {
      buf.push(chunk);
      const all = Buffer.concat(buf);
      if (stage === 0 && all.length >= 2) {
        if (all[0] !== 0x05 || all[1] !== 0x00) return fail(new Error('SOCKS proxy refused the connection (no-auth method not accepted)'));
        buf.length = 0;
        stage = 1;
        socket.write(req);
        return;
      }
      if (stage === 1 && all.length >= 10) {
        if (all[0] !== 0x05 || all[1] !== 0x00) return fail(new Error('SOCKS proxy refused the tunnel (reply ' + all[1] + ')'));
        clearTimeout(timer);
        if (settled) return; settled = true;
        socket.removeAllListeners('data');
        resolve(socket);
      }
    });
    socket.write(Buffer.from([0x05, 0x01, 0x00]));
  });
}

/* One HTTPS GET through a SOCKS tunnel: returns { status, ms, bytes }.
 * ms is measured from the first byte written to the first byte of the
 * response — a real through-tunnel round trip, not a TCP handshake. */
function httpsViaSocks(deps, socksHost, socksPort, url, timeoutMs) {
  const u = new URL(url);
  const destPort = Number(u.port) || 443;
  const started = Date.now();
  return socks5Connect(deps.netImpl, deps.tlsImpl, socksHost, socksPort, u.hostname, destPort, timeoutMs)
    .then((socket) => new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return; settled = true;
        try { socket.destroy(); } catch { /* gone */ }
        reject(new Error('Request through the tunnel timed out after ' + Math.round(timeoutMs / 1000) + ' s'));
      }, timeoutMs);
      let tlsSocket;
      try {
        tlsSocket = deps.tlsImpl.connect({ socket, servername: u.hostname, rejectUnauthorized: true });
      } catch (e) { clearTimeout(timer); return reject(new Error('TLS through the tunnel failed: ' + (e && e.message ? e.message : String(e)))); }
      tlsSocket.once('error', (e) => {
        if (settled) return; settled = true; clearTimeout(timer);
        reject(new Error('TLS through the tunnel failed: ' + (e && e.message ? e.message : String(e))));
      });
      let firstByteAt = 0;
      let bytes = 0;
      let status = 0;
      let head = Buffer.alloc(0);
      tlsSocket.on('data', (chunk) => {
        if (!firstByteAt) firstByteAt = Date.now();
        bytes += chunk.length;
        if (!status) {
          head = Buffer.concat([head, chunk]);
          const m = /^HTTP\/\S+\s+(\d{3})/.exec(head.toString('latin1'));
          if (m) status = Number(m[1]);
        }
      });
      tlsSocket.once('end', () => {
        if (settled) return; settled = true; clearTimeout(timer);
        resolve({ status, ms: (firstByteAt || Date.now()) - started, bytes });
      });
      tlsSocket.once('close', () => {
        if (settled) return; settled = true; clearTimeout(timer);
        resolve({ status, ms: (firstByteAt || Date.now()) - started, bytes });
      });
      const path = (u.pathname || '/') + (u.search || '');
      tlsSocket.write('GET ' + path + ' HTTP/1.1\r\nHost: ' + u.hostname + '\r\nConnection: close\r\n\r\n');
    }));
}

function createV2rayManager(deps) {
  deps = deps || {};
  const corePaths = deps.corePaths || null;
  const spawnImpl = deps.spawnImpl || nodeSpawn;
  const httpsImpl = deps.httpsImpl || nodeHttps;
  const httpImpl = deps.httpImpl || nodeHttp;
  const netImpl = deps.netImpl || nodeNet;
  const tlsImpl = deps.tlsImpl || nodeTls;
  const fsImpl = deps.fsImpl || nodeFs;
  const osImpl = deps.osImpl || nodeOs;
  const pathImpl = deps.pathImpl || nodePath;
  const hostDeps = { netImpl, tlsImpl };
  /* BUILD 2063 fix (H-R3): every throwaway core this manager
   * spawns (ping/speed/validate) joins the kill-on-host-death
   * job, exactly like proc-manager children — quit/crash can
   * no longer orphan up to 16 credential-holding cores. */
  const job = deps.job || null;
  /* BUILD 2064 (L-1): geo user-asset env (host/geo-assets.js).
   * Throwaway xray spawns (ping/speed/validate) must read the
   * same asset dir as the connect spawn in proc-manager. */
  const geoAssets = deps.geoAssets || null;
  function xraySpawnEnv(engine) {
    if (engine === 'singbox') return undefined;
    if (geoAssets && typeof geoAssets.xrayEnv === 'function') return geoAssets.xrayEnv(process.env);
    const env = Object.assign({}, process.env);
    /* BUILD 2064 fix F2 (adversarial M-3): strip every case
     * variant — Windows env names are case-insensitive, so a
     * lowercase xray_location_asset would survive an exact-case
     * delete and redirect the core. Bundled default; never
     * inherit a stray override. */
    for (const k of Object.keys(env)) {
      if (k.toUpperCase() === 'XRAY_LOCATION_ASSET') delete env[k];
    }
    return env;
  }
  const allChildren = new Set();
  /* BUILD 2063 fix2 (RR-4): credential temp files are TRACKED.
   * sing-box ping/validate configs carry profile credentials;
   * deletion used to live only in an async finally after
   * awaitChildExit, so quit-sync (session-end / crash settle)
   * exited with the file on disk. Now: random name, mode 0600,
   * synchronous unlink in cancelPingRunSync (the quit path),
   * and a boot sweep for crash leftovers. A failed unlink
   * (Windows: core still holds the file) stays tracked so the
   * finally/boot sweep retries — never silently forgotten. */
  const tempFiles = new Set();
  const childTemp = new Map(); // child -> temp path
  function writeTempConfig(prefix, configText) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const tmp = pathImpl.join(osImpl.tmpdir(),
        prefix + process.pid + '-' + nodeCrypto.randomBytes(12).toString('hex') + '.json');
      try {
        fsImpl.writeFileSync(tmp, configText, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        tempFiles.add(tmp);
        return tmp;
      } catch (e) {
        if (e && e.code === 'EEXIST') continue;
        throw e;
      }
    }
    throw new Error('could not create a private temp config file');
  }
  function unlinkTemp(tmp) {
    if (!tmp) return true;
    try { fsImpl.unlinkSync(tmp); tempFiles.delete(tmp); return true; }
    catch (e) {
      if (e && e.code === 'ENOENT') { tempFiles.delete(tmp); return true; }
      return false; // stays tracked; finally/boot sweep retries
    }
  }
  function sweepStaleTempConfigs() {
    let removed = 0;
    try {
      if (typeof fsImpl.readdirSync !== 'function') return { removed };
      for (const name of fsImpl.readdirSync(osImpl.tmpdir())) {
        if (!/^ember-(singbox-ping|v2ray-test)-.+\.json$/.test(name)) continue;
        const file = pathImpl.join(osImpl.tmpdir(), name);
        if (tempFiles.has(file)) continue; // live this session
        if (unlinkTemp(file)) removed++;
      }
    } catch { /* sweep never blocks construction */ }
    return { removed };
  }
  sweepStaleTempConfigs(); // RR-4: crash leftovers die at manager birth (single-instance app)
  function assignToJob(child) {
    allChildren.add(child);
    if (child && typeof child.once === 'function') {
      child.once('exit', () => allChildren.delete(child));
    }
    if (job && typeof job.assign === 'function') {
      try { job.assign(child); } catch { /* logged by job backend; quit cancel is the backstop */ }
    }
  }

  function xrayPath() {
    if (!corePaths || typeof corePaths.path !== 'function') {
      throw new Error('v2ray: the Xray core path is not wired in this build');
    }
    return corePaths.path('xray');
  }
  function corePathFor(engine) {
    if (!corePaths || typeof corePaths.path !== 'function') {
      throw new Error('v2ray: the core path is not wired in this build');
    }
    return corePaths.path(engine === 'singbox' ? 'singbox' : 'xray');
  }

  /* Wait until something accepts TCP on 127.0.0.1:port (the scratch
   * SOCKS inbound), or throw. The child being gone is reported with
   * its exit code when known. */
  /* A signal-killed child has exitCode === null and
   * signalCode set — both mean exited. Missing signalCode
   * made Stop wait out the 10 s port deadline (proof-caught). */
  function childExited(child) {
    return !!child && ((child.exitCode !== null && child.exitCode !== undefined) ||
      (child.signalCode !== null && child.signalCode !== undefined));
  }
  function waitForPort(port, child, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve, reject) => {
      const attempt = () => {
        if (childExited(child)) {
          return reject(new Error('core exited during start (code ' +
            (child.exitCode != null ? child.exitCode : child.signalCode) + ')'));
        }
        if (Date.now() > deadline) return reject(new Error('xray SOCKS port ' + port + ' did not open within ' + Math.round(timeoutMs / 1000) + ' s'));
        const s = netImpl.connect({ host: '127.0.0.1', port });
        s.once('connect', () => { s.destroy(); resolve(); });
        s.once('error', () => setTimeout(attempt, 150));
        s.setTimeout(800);
        s.once('timeout', () => { s.destroy(); setTimeout(attempt, 150); });
      };
      attempt();
    });
  }

  /* M-R8 slot identity: the scratch port must be FREE before
   * spawn — if something already accepts there (a dying slot
   * core, a user port colliding with the pool range), measuring
   * would attribute another core's tunnel to this profile. */
  function assertPortFree(port) {
    return new Promise((resolve, reject) => {
      const sock = netImpl.connect({ host: '127.0.0.1', port });
      let settled = false;
      const done = (err) => { if (!settled) { settled = true; try { sock.destroy(); } catch {} err ? reject(err) : resolve(); } };
      sock.once('connect', () => done(new Error('scratch SOCKS port ' + port +
        ' is already in use — refusing to measure through a core this run did not start')));
      sock.once('error', () => done(null));
      /* RR-8: silence is not proof of free — a localhost
       * connect to a closed port refuses at once; a timeout
       * means something is filtering/holding the port, and
       * measuring could attribute another core's tunnel. */
      sock.setTimeout(1000, () => done(new Error('scratch SOCKS port ' + port +
        ' did not answer or refuse within 1 s — refusing to measure through a port that cannot be proven free')));
    });
  }
  function awaitChildExit(child, timeoutMs) {
    if (!child || childExited(child)) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const done = () => { if (!settled) { settled = true; clearTimeout(t); resolve(); } };
      const t = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* gone */ }
        setTimeout(done, 500);
      }, timeoutMs);
      if (typeof child.once === 'function') { child.once('exit', done); child.once('close', done); }
      else done();
    });
  }
  /* BUILD 2063 fix (H-R2): the exe follows the profile's
   * engine. sing-box configs fed to xray.exe failed every
   * hy2/tuic/snell/naive/anytls ping and poisoned failStreak.
   * sing-box takes `run -c <file>` (no stdin: shape), so its
   * config rides an ephemeral temp file deleted after the
   * child exits — the same pattern as validateConfig and the
   * sing-box connect config. Xray keeps stdin:. */
  function spawnThrowaway(configText, socksPort, engine) {
    const exe = corePathFor(engine);
    let tmp = null;
    let args;
    if (engine === 'singbox') {
      tmp = writeTempConfig('ember-singbox-ping-', configText); // RR-4 tracked/random/0600
      args = ['run', '-c', tmp];
    } else {
      args = ['run', '-config', 'stdin:'];
    }
    let child;
    try {
      child = spawnImpl(exe, args, { windowsHide: true, env: xraySpawnEnv(engine) });
    } catch (e) {
      if (tmp) unlinkTemp(tmp);
      throw e;
    }
    if (tmp) childTemp.set(child, tmp);
    assignToJob(child);
    let stderr = '';
    if (child.stderr) child.stderr.on('data', (d) => { stderr += String(d).slice(-2000); });
    const coreName = engine === 'singbox' ? 'sing-box' : 'xray';
    const ready = waitForPort(socksPort, child, 10000).catch((e) => {
      if (stderr.trim()) e.message += ' — ' + coreName + ' said: ' + stderr.trim().slice(0, 300);
      throw e;
    });
    if (engine !== 'singbox') {
      try {
        child.stdin.write(configText);
        child.stdin.end();
      } catch (e) { try { child.kill(); } catch { /* gone */ } throw new Error('could not feed the config to xray: ' + e.message); }
    }
    const cleanup = () => { if (tmp) { unlinkTemp(tmp); childTemp.delete(child); tmp = null; } };
    return { child, ready, stderr: () => stderr, cleanup };
  }

  function killChild(child) {
    try { if (child && !child.killed) child.kill(); } catch { /* already gone */ }
    /* BUILD 2063 (P-1 orphan safety): a child that ignores the
     * polite kill is force-killed 2 s later, so a cancel/crash can
     * never leave a stray xray.exe behind. The timer is unref'd —
     * it never keeps the host alive on its own. */
    if (child && typeof child.once === 'function') {
      const t = setTimeout(() => {
        try { if (!childExited(child)) child.kill('SIGKILL'); } catch { /* gone */ }
      }, 2000);
      if (t && typeof t.unref === 'function') t.unref();
      child.once('exit', () => clearTimeout(t));
    }
  }

  /* BUILD 2063 (P-1): ping runs are batch-scoped, the PattNG shape
   * (RealPingWorkerService batch + CancelOutboundDelays) adapted to
   * subprocess cores. Every pingProfile child spawned for a run is
   * registered under its runId; cancelPingRun kills them all at
   * once (instant cancel, not between-profiles) and remembers the
   * run as cancelled so a measurement that starts late — the
   * renderer pool may already have dispatched it — refuses at once
   * instead of spawning. Cancelled runs are forgotten once no
   * child of theirs remains AND a grace window passes, so the set
   * cannot grow without bound; runIds are unique per run. */
  const pingRuns = new Map(); // runId -> Set(child)
  const cancelledRuns = new Map(); // runId -> cancelledAt ms
  function pingRunCancelled(runId) {
    return !!runId && cancelledRuns.has(runId);
  }
  function registerPingChild(runId, child) {
    if (!runId) return () => {};
    let set = pingRuns.get(runId);
    if (!set) { set = new Set(); pingRuns.set(runId, set); }
    set.add(child);
    return () => {
      set.delete(child);
      if (!set.size) pingRuns.delete(runId);
    };
  }
  function pruneCancelledRuns() {
    const cutoff = Date.now() - 5 * 60 * 1000;
    for (const [id, at] of cancelledRuns) {
      if (at < cutoff && !pingRuns.has(id)) cancelledRuns.delete(id);
    }
  }
  /* RR-4: the cancel body is SYNCHRONOUS — quit-sync
   * (session-end/crash settle) runs it through the async svc
   * wrappers, whose bodies execute synchronously up to this
   * call, so children are killed AND credential temp files
   * unlinked before the process can exit. cancelPingRun is
   * the async verb shape over the same body. */
  function cancelPingRunSync(p) {
    const runId = String((p && p.runId) || '');
    pruneCancelledRuns();
    let killed = 0;
    if (runId) {
      cancelledRuns.set(runId, Date.now());
      const batch = pingBatches.get(runId);
      if (batch) batch.cancelled = true;
      const set = pingRuns.get(runId);
      if (set) for (const child of [...set]) {
        killChild(child); killed++;
        unlinkTemp(childTemp.get(child)); // RR-4 sync
      }
    } else {
      /* No run named (quit/session-end): cancel every batch
       * and kill EVERY throwaway child this manager holds —
       * ping, speed and validate alike (H-R3). A connected
       * session's core is never spawned here. */
      for (const batch of pingBatches.values()) batch.cancelled = true;
      for (const id of pingRuns.keys()) cancelledRuns.set(id, Date.now());
      for (const child of [...allChildren]) { killChild(child); killed++; }
      for (const tmp of [...tempFiles]) unlinkTemp(tmp); // RR-4: every tracked credential file, now
    }
    return { cancelled: killed };
  }
  async function cancelPingRun(p) { return cancelPingRunSync(p); }
  function activePingChildren() {
    let n = 0;
    for (const set of pingRuns.values()) n += set.size;
    return n;
  }

  /* BUILD 2062 (O-3): per-subscription certificate pin + fallback URL.
   * pin is a SHA-256 fingerprint (64 hex chars, colons/spaces ignored);
   * checkPin reads the peer certificate off the live TLS socket and
   * compares fingerprint256 — a mismatch, or a pin that cannot be
   * checked (no certificate readable), FAILS the fetch, never falls
   * back to an unpinned fetch. fallbackUrl is tried once, with the
   * same pin, when the primary fails for any reason. */
  function normalizePin(pin) {
    return String(pin || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  }
  function checkPin(res, pin, host) {
    if (!pin) return;
    const fp = normalizePin(pin);
    if (!/^[0-9a-f]{64}$/.test(fp)) throw new Error('subscription certificate pin is not a SHA-256 fingerprint (64 hex chars)');
    let cert = null;
    try { cert = res.socket && res.socket.getPeerCertificate ? res.socket.getPeerCertificate() : null; } catch { cert = null; }
    const got = cert && cert.fingerprint256 ? normalizePin(cert.fingerprint256) : '';
    if (!got) throw new Error('subscription fetch from ' + host + ': the server certificate could not be read, so the pin cannot be checked — fetch refused');
    if (got !== fp) throw new Error('subscription fetch from ' + host + ': the server certificate does not match the pinned fingerprint — fetch refused');
  }
  async function fetchSubscription(p) {
    const url = String((p && p.url) || '');
    if (!/^https?:\/\//i.test(url)) throw new Error('subscription URL must be http(s): ' + JSON.stringify(url.slice(0, 80)));
    const pin = normalizePin(p && p.pin);
    if (p && p.pin && !/^[0-9a-f]{64}$/.test(pin)) throw new Error('subscription certificate pin is not a SHA-256 fingerprint (64 hex chars)');
    const fallbackUrl = String((p && p.fallbackUrl) || '');
    if (fallbackUrl && !/^https?:\/\//i.test(fallbackUrl)) throw new Error('subscription fallback URL must be http(s)');
    const fallbackPin = normalizePin(p && p.fallbackPin);
    if (p && p.fallbackPin && !/^[0-9a-f]{64}$/.test(fallbackPin)) throw new Error('subscription fallback certificate pin is not a SHA-256 fingerprint (64 hex chars)');
    const hwid = String((p && p.hwid) || '');
    const headers = { 'User-Agent': 'Ralysnd-Ember/2064' }; // BUILD 2064: build stamp
    if (hwid) headers['x-hwid'] = hwid;
    /* BUILD 2062 FIX (review W-3): one pin for BOTH URLs was
     * wrong — the fallback is a different host with a different
     * certificate, so the primary's pin always refused it (or,
     * had it matched, would have pinned the wrong host). Each
     * URL is checked against ITS OWN pin. Safety invariant kept:
     * when the primary is pinned but the fallback has no pin of
     * its own, the fallback is REFUSED with a plain sentence
     * (set a fallback pin, or clear the primary pin) — never
     * fetched unpinned, never checked against the primary pin. */
    /* The primary is always attempted first (it may be healthy
     * even when the fallback is misconfigured); the fallback is
     * refused, not fetched unpinned, when the primary is pinned
     * but the fallback has no pin of its own. */
    const attempts = [{ url, pin, needsPin: false }];
    if (fallbackUrl) attempts.push({ url: fallbackUrl, pin: fallbackPin, needsPin: !!pin });
    let lastErr = null;
    for (const a of attempts) {
      if (a.needsPin && !a.pin) throw new Error('subscription fallback URL has no certificate pin — the primary URL is pinned, so the fallback cannot be fetched unpinned (set a fallback pin for ' + new URL(a.url).hostname + ')');
      try { return await fetchSubscriptionOnce(a.url, a.pin, headers); }
      catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('subscription fetch failed');
  }
  async function fetchSubscriptionOnce(url, pin, headers) {
    /* BUILD 2063 (NEW-5): validation accepted http(s) but the
     * fetch always used the HTTPS impl, so an http primary/
     * fallback died with a protocol mismatch. Now the impl is
     * selected by scheme, with the privacy rules stated:
     * a certificate pin over plain http is REFUSED (there is
     * no certificate to pin, and the URL may carry a token);
     * an https -> http redirect downgrade is REFUSED. Plain
     * http without a pin still fetches (the renderer warns
     * at add time that the URL travels unencrypted). */
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const isHttps = /^https:\/\//i.test(current);
      if (!isHttps && !/^http:\/\//i.test(current)) {
        throw new Error('subscription fetch refused: only http(s) URLs are fetched');
      }
      if (!isHttps && pin) {
        throw new Error('subscription fetch refused: a certificate pin cannot be checked over plain http (' +
          new URL(current).hostname + ') — use the https URL or clear the pin');
      }
      const impl = isHttps ? httpsImpl : httpImpl;
      const res = await new Promise((resolve, reject) => {
        const req = impl.get(current, { timeout: FETCH_TIMEOUT_MS, headers }, resolve);
        req.once('timeout', () => { req.destroy(new Error('subscription fetch timed out after ' + Math.round(FETCH_TIMEOUT_MS / 1000) + ' s')); });
        req.once('error', reject);
      });
      checkPin(res, pin, new URL(current).hostname);
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers && res.headers.location) {
        const next = new URL(res.headers.location, current).toString();
        if (/^https:\/\//i.test(current) && /^http:\/\//i.test(next)) {
          res.resume();
          throw new Error('subscription fetch refused: ' + new URL(current).hostname +
            ' redirected https to plain http — the subscription URL would travel unencrypted');
        }
        current = next;
        res.resume();
        continue;
      }
      if (res.statusCode !== 200) {
        res.resume();
        throw new Error('subscription fetch failed: HTTP ' + res.statusCode + ' from ' + new URL(current).hostname);
      }
      const chunks = [];
      let size = 0;
      await new Promise((resolve, reject) => {
        res.on('data', (d) => { size += d.length; if (size > MAX_SUB_BODY_BYTES) { res.destroy(); reject(new Error('subscription body exceeds the 5 MB cap')); } else chunks.push(d); });
        res.once('end', resolve);
        res.once('error', reject);
      });
      /* BUILD 2064 (L-2): surface the panel's quota header (the
       * user's own subscription fetch — no new telemetry). Only
       * this one header rides back; absent = null. */
      const userinfo = res.headers && res.headers['subscription-userinfo'];
      return { url: current, text: Buffer.concat(chunks).toString('utf8'), status: 200,
        subscriptionUserinfo: typeof userinfo === 'string' && userinfo ? userinfo : null };
    }
    throw new Error('subscription fetch failed: too many redirects (over ' + MAX_REDIRECTS + ')');
  }

  async function pingProfile(p) {
    const configText = String((p && p.configText) || '');
    const socksPort = Number((p && p.socksPort) || 0);
    if (!configText) throw new Error('v2ray ping: no config text supplied');
    if (!Number.isInteger(socksPort) || socksPort < 1 || socksPort > 65535) throw new Error('v2ray ping: no valid scratch SOCKS port supplied');
    const url = String((p && p.url) || DELAY_TEST_URL);
    /* BUILD 2063 (P-1): run-scoped cancel. A late measurement of a
     * cancelled run refuses before spawning; one cancelled
     * mid-flight has its child killed by cancelPingRun and reports
     * 'ping cancelled' (the renderer does not mark the profile
     * failed for a user stop), never a tunnel failure. */
    const runId = String((p && p.runId) || '');
    if (pingRunCancelled(runId)) throw new Error('ping cancelled');
    await assertPortFree(socksPort);
    if (pingRunCancelled(runId)) throw new Error('ping cancelled');
    const { child, ready, cleanup } = spawnThrowaway(configText, socksPort, p && p.engine);
    const unregister = registerPingChild(runId, child);
    try {
      if (pingRunCancelled(runId)) throw new Error('ping cancelled');
      await ready;
      const r = await httpsViaSocks(hostDeps, '127.0.0.1', socksPort, url, PING_TIMEOUT_MS);
      if (pingRunCancelled(runId)) throw new Error('ping cancelled');
      if (!r.status) throw new Error('no HTTP response through the tunnel');
      return { ms: r.ms, status: r.status };
    } catch (e) {
      if (pingRunCancelled(runId)) throw new Error('ping cancelled');
      throw e;
    } finally {
      killChild(child);
      /* M-R8: slot reuse waits for the actual exit (bounded,
       * SIGKILL escalation) — the next core on this port can
       * never be answered by the dying previous one.
       * RR-8: unregister AFTER exit+cleanup — dropping the
       * registration first let activePingChildren() read 0
       * while the core was still dying, admitting a new batch
       * onto its slot ports early. */
      await awaitChildExit(child, 2500);
      if (cleanup) cleanup();
      unregister();
    }
  }


  /* BUILD 2063 (P-1): host-side batch pool — PattNG's
   * RealPingWorkerService shape (fixed pool + batch cancel) where it
   * belongs on Windows: in the host. A renderer-side pool cannot
   * exceed Chromium's 6-connections-per-host cap, and its cancel
   * fetch queues behind in-flight ping fetches, so Stop would not
   * be instant (probe-proven). Here the renderer dispatches the
   * subscription's ready-built configs in chunks, polls state, and
   * cancels over a free connection; the host runs `concurrency`
   * slots (default 16, clamp 1..32), each slot reusing one scratch
   * SOCKS port and at most one throwaway core at a time. The 1 s
   * TCP pre-filter also runs here (PattNG socketConnectTime). */
  const pingBatches = new Map(); // runId -> batch
  const POOL_PORT_BASE = 10950;
  const measureImpl = deps.measureImpl || null; // test seam, like spawnImpl

  function clampConcurrency(n) {
    const v = Number(n);
    if (!Number.isFinite(v) || v <= 0) return PING_CONCURRENCY_DEFAULT;
    return Math.max(1, Math.min(32, Math.floor(v)));
  }
  /* The renderer builds each config with a placeholder SOCKS port
   * (POOL_PORT_BASE); the slot that measures it owns the real
   * port, so the inbound port is rewritten here (mechanical,
   * both core shapes).
   * BUILD 2064 fix F1 (M-2): rewrite ONLY Ember's proof inbound
   * — the one tagged 'ember-proof-socks' (full custom config),
   * else the SOCKS inbound on the placeholder port (regular /
   * custom-outbound / sing-box shapes, and a reused user SOCKS
   * the builder placed on the placeholder). The old first-socks
   * rewrite moved a custom config's OWN socks inbound when it
   * preceded the proof inbound, leaving every concurrent slot
   * bound to the placeholder. Anything else refuses by name
   * instead of rewriting the wrong inbound. */
  function rewriteSocksPort(configText, port) {
    let cfg;
    try { cfg = JSON.parse(configText); } catch (e) { throw new Error('ping config is not valid JSON (' + e.message + ')'); }
    const inbounds = Array.isArray(cfg.inbounds) ? cfg.inbounds : [];
    const isSocks = (i) => i && (String(i.protocol || '').toLowerCase() === 'socks' ||
      String(i.type || '').toLowerCase() === 'socks');
    const socksPortOf = (i) => Number(i.protocol !== undefined ? i.port : i.listen_port);
    let socks = inbounds.find((i) => isSocks(i) && i.tag === 'ember-proof-socks');
    if (!socks) {
      const atPlaceholder = inbounds.filter((i) => isSocks(i) &&
        socksPortOf(i) === POOL_PORT_BASE);
      if (atPlaceholder.length > 1) {
        throw new Error('ping config has ' + atPlaceholder.length +
          ' SOCKS inbounds on the placeholder port ' + POOL_PORT_BASE +
          ' — refusing to guess which one to measure through');
      }
      socks = atPlaceholder[0] || null;
    }
    if (!socks) {
      throw new Error('ping config has no Ember proof SOCKS inbound ' +
        '(ember-proof-socks) or placeholder SOCKS inbound on port ' +
        POOL_PORT_BASE + ' to measure through — refusing to rewrite ' +
        'another inbound');
    }
    if (socks.protocol !== undefined) socks.port = port; else socks.listen_port = port;
    return JSON.stringify(cfg);
  }
  function tcpPrefilter(address, port) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (err) => { if (!done) { done = true; try { sock.destroy(); } catch { /* gone */ } resolve(err); } };
      let sock;
      try { sock = netImpl.connect({ host: address, port }); }
      catch (e) { return resolve(String(e.message || e)); }
      sock.setTimeout(1000, () => finish('TCP connect to ' + address + ':' + port + ' timed out after 1000 ms'));
      sock.once('connect', () => finish(null));
      sock.once('error', (e) => finish('TCP connect to ' + address + ':' + port + ' failed \u2014 ' + String(e.message || e)));
    });
  }
  async function batchWorker(batch, slot) {
    batch.workersAlive++;
    try {
      for (;;) {
        if (batch.cancelled) return;
        const item = batch.queue.shift();
        if (!item) {
          if (batch.dispatchClosed) return;
          await new Promise((r) => setTimeout(r, 25));
          continue;
        }
        let result;
        if (item.prefilter && item.address && item.port) {
          const err = await tcpPrefilter(item.address, item.port);
          if (batch.cancelled) return;
          if (err) result = { key: item.key, ms: null, error: err, viaTunnel: false, prefiltered: true };
        }
        if (!result) {
          try {
            const socksPort = POOL_PORT_BASE + slot;
            const configText = rewriteSocksPort(item.configText, socksPort);
            const r = measureImpl
              ? await measureImpl({ configText, socksPort, runId: batch.runId, key: item.key, engine: item.engine })
              : await pingProfile({ configText, socksPort, runId: batch.runId, engine: item.engine });
            if (batch.cancelled) return; // landed after Stop: not counted, profile untouched
            result = { key: item.key, ms: Number(r.ms), error: null, viaTunnel: true };
          } catch (e) {
            if (batch.cancelled || /ping cancelled/i.test(String(e.message || e))) return;
            result = { key: item.key, ms: null, error: String(e.message || e), viaTunnel: true };
          }
        }
        batch.done++;
        if (typeof result.ms === 'number') batch.measured++; else batch.failed++;
        batch.results.push(result);
      }
    } finally {
      batch.workersAlive--;
      if (batch.workersAlive === 0) { batch.finished = true; batch.finishedAt = Date.now(); }
    }
  }
  function pruneBatches() {
    const now = Date.now();
    for (const [id, b] of pingBatches) {
      /* M-R9: finished batches prune after 5 min; a batch
       * nobody dispatches to or polls for 5 min (renderer
       * died mid-run) is cancelled and pruned instead of
       * polling its workers forever. A live DarkPX pass
       * polls state every ~200 ms, so it never expires. */
      if (b.finished && (b.finishedAt || b.createdAt) < now - 5 * 60 * 1000) pingBatches.delete(id);
      else if (!b.finished && (b.lastSeenAt || b.createdAt) < now - 5 * 60 * 1000) {
        /* RR-8: unseen-expiry cancels for real — children
         * killed, run marked cancelled (late measurements
         * refuse), temp files unlinked — not just a flag on a
         * deleted batch while cores run to ping timeout. */
        cancelPingRunSync({ runId: id });
        pingBatches.delete(id);
      }
    }
  }
  /* Dispatch one chunk of a run. First chunk creates the batch and
   * starts the pool; `final:true` closes dispatch. Returns the
   * accepted/total counts so the renderer can prove nothing was
   * dropped between chunks. */
  async function pingBatch(p) {
    const runId = String((p && p.runId) || '');
    if (!runId) throw new Error('v2ray ping batch: no runId supplied');
    const items = Array.isArray(p && p.items) ? p.items : [];
    pruneBatches();
    let batch = pingBatches.get(runId);
    if (!batch) {
      if (pingRunCancelled(runId)) throw new Error('ping cancelled');
      /* H-R3: ONE batch at a time. A reloaded renderer that
       * lost its runId cannot start a second pool on the same
       * slot ports while the first still measures. */
      for (const other of pingBatches.values()) {
        if (!other.finished && (!other.cancelled || activePingChildren() > 0)) {
          throw new Error('another ping run is already running — stop it or wait for it to finish before starting a new one');
        }
      }
      batch = {
        runId, queue: [], results: [], done: 0, total: 0, measured: 0, failed: 0,
        cancelled: false, dispatchClosed: false, finished: false, workersAlive: 0,
        concurrency: clampConcurrency(p && p.concurrency), createdAt: Date.now(),
        lastSeenAt: Date.now(), finishedAt: 0,
      };
      pingBatches.set(runId, batch);
      for (let slot = 0; slot < batch.concurrency; slot++) {
        batchWorker(batch, slot).catch(() => { /* worker settles its own items */ });
      }
    }
    if (batch.cancelled) throw new Error('ping cancelled');
    /* M-R9: dispatching into a finished/closed batch used to
     * queue items that never ran while state said finished. */
    if (batch.finished) throw new Error('ping batch already finished — start a new ping run');
    if (batch.dispatchClosed) throw new Error('ping batch dispatch is already closed — start a new ping run');
    batch.lastSeenAt = Date.now();
    let accepted = 0;
    for (const it of items) {
      if (!it || typeof it.configText !== 'string' || !it.configText) continue;
      accepted++;
      batch.queue.push({
        key: it.key, configText: it.configText,
        address: String(it.address || ''), port: Number(it.port) || 0,
        prefilter: it.prefilter === true,
        engine: it.engine === 'singbox' ? 'singbox' : 'xray', // H-R2
      });
      batch.total++;
    }
    if (p && p.final === true) batch.dispatchClosed = true;
    return { accepted, total: batch.total, concurrency: batch.concurrency };
  }
  async function pingBatchState(p) {
    const runId = String((p && p.runId) || '');
    const batch = pingBatches.get(runId);
    if (!batch) throw new Error('v2ray ping batch: unknown run ' + JSON.stringify(runId.slice(0, 40)));
    batch.lastSeenAt = Date.now();
    const since = Math.max(0, Math.floor(Number(p && p.since) || 0));
    return {
      done: batch.done, total: batch.total, measured: batch.measured, failed: batch.failed,
      cancelled: batch.cancelled, finished: batch.finished,
      results: batch.results.slice(since), next: batch.results.length,
    };
  }

  async function speedTest(p) {
    const configText = String((p && p.configText) || '');
    const socksPort = Number((p && p.socksPort) || 0);
    const url = String((p && p.url) || '');
    if (!configText) throw new Error('v2ray speed test: no config text supplied');
    if (!Number.isInteger(socksPort) || socksPort < 1 || socksPort > 65535) throw new Error('v2ray speed test: no valid scratch SOCKS port supplied');
    if (!/^https?:\/\//i.test(url)) throw new Error('v2ray speed test: no valid test URL supplied');
    await assertPortFree(socksPort);
    const { child, ready, cleanup } = spawnThrowaway(configText, socksPort, p && p.engine);
    try {
      await ready;
      const started = Date.now();
      const r = await httpsViaSocks(hostDeps, '127.0.0.1', socksPort, url, 60000);
      const secs = Math.max(0.001, (Date.now() - started) / 1000);
      if (!r.status) throw new Error('no HTTP response through the tunnel');
      return { bytesPerSecond: Math.round(r.bytes / secs), bytes: r.bytes, ms: Date.now() - started, status: r.status };
    } finally {
      killChild(child);
      await awaitChildExit(child, 2500);
      if (cleanup) cleanup();
    }
  }

  async function validateConfig(p) {
    const configText = String((p && p.configText) || '');
    if (!configText) throw new Error('v2ray validate: no config text supplied');
    let cfg;
    try { cfg = JSON.parse(configText); } catch (e) { throw new Error('v2ray validate: config is not valid JSON (' + e.message + ')'); }
    if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.outbounds)) throw new Error('v2ray validate: config has no outbounds list');
    /* H-R2 sibling: sing-box configs validate with sing-box
     * (`check -c`), never xray run -test. */
    const engine = p && p.engine === 'singbox' ? 'singbox' : 'xray';
    const exe = corePathFor(engine);
    const tmp = writeTempConfig('ember-v2ray-test-', configText); // RR-4 tracked/random/0600
    try {
      const out = await new Promise((resolve, reject) => {
        const child = spawnImpl(exe, engine === 'singbox' ? ['check', '-c', tmp] : ['run', '-test', '-config', tmp], { windowsHide: true, env: xraySpawnEnv(engine) });
        childTemp.set(child, tmp);
        assignToJob(child); // H-R3
        let stderr = '';
        if (child.stderr) child.stderr.on('data', (d) => { stderr += String(d); });
        const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } reject(new Error('xray config test timed out')); }, 15000);
        child.once('error', (e) => { clearTimeout(timer); reject(new Error('could not start xray: ' + e.message)); });
        child.once('close', (code) => {
          clearTimeout(timer);
          resolve({ code, stderr: stderr.slice(-2000) });
        });
      });
      if (out.code !== 0) throw new Error((engine === 'singbox' ? 'sing-box' : 'xray') + ' rejected the config (exit ' + out.code + '): ' + (out.stderr.trim().slice(0, 500) || 'no detail'));
      return { valid: true };
    } finally {
      unlinkTemp(tmp);
    }
  }

  async function readStats(p) {
    const port = Number((p && p.port) || METRICS_PORT);
    const text = await new Promise((resolve, reject) => {
      const req = httpImpl.get({ host: '127.0.0.1', port, path: '/debug/vars', timeout: 3000 }, (res) => {
        if (res.statusCode !== 200) { res.resume(); return reject(new Error('metrics endpoint answered HTTP ' + res.statusCode)); }
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        res.once('error', reject);
      });
      req.once('timeout', () => { req.destroy(new Error('metrics endpoint timed out')); });
      req.once('error', reject);
    });
    const parsed = parseMetricsVars(text);
    if (!parsed) throw new Error('metrics endpoint did not return Xray stats');
    return parsed;
  }

  return { fetchSubscription, pingProfile, pingBatch, pingBatchState, cancelPingRun, cancelPingRunSync, activePingChildren, speedTest, validateConfig, readStats, sweepStaleTempConfigs, tempFileCount: () => tempFiles.size };
}

module.exports = { createV2rayManager, parseMetricsVars, DELAY_TEST_URL, METRICS_PORT, FETCH_TIMEOUT_MS, PING_TIMEOUT_MS, PING_CONCURRENCY_DEFAULT };
