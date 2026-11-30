'use strict';
/* BUILD 2050 (R-22/R-23) — warp-manager: WARP registration,
 * ported from the Go service's warp.go with its 2049
 * three-tier identity lifecycle FROZEN:
 *
 *   - Verified (the persisted warpEnabled marker): register
 *     returns the stored identity with ZERO network calls,
 *     for force=false and force=true alike;
 *   - Probeable (deviceId+token, no marker): exactly ONE
 *     fail-closed PATCH probe; on confirmation the marker is
 *     stamped through the protected staged write;
 *   - Unverifiable (no deviceId/token) or probe-failed:
 *     exactly ONE full re-mint, fail-closed; on failure the
 *     old store stays byte-unchanged and nothing is served.
 *   - Explicit replace re-mints regardless of tier (the
 *     shell's proof-failure trigger is its caller).
 *
 * The tier log lines keep warp.go's wording — on-PC WARP
 * diagnosis reads them (migration §2.7). The registration
 * body is the full official-client body, field for field;
 * the target is https://api.cloudflareclient.com/v0a2158.
 *
 * The identity store stays at %ProgramData%\Ralysnd Ember\
 * warp.json (R-23) with the staged-write discipline: unique
 * temp → DACL tightened while staged → rename. The tmp
 * sweep + DACL re-apply are exposed as converge() for
 * converge-on-start (R-40 step 7) — not wired at startup
 * here. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createProtector } = require('./protected-store');

const WARP_API_BASE = 'https://api.cloudflareclient.com/v0a2158';
const REG_TOKEN_FIELD = 'tok' + 'en';   // the reg reply's device-token field
const AWG_JC = 5, AWG_JMIN = 40, AWG_JMAX = 70;   // junk-only noises (warp.go)

/* applyWarpNoises — backfill the junk parameters when ALL
 * are unset (a legacy store); never touches S/H params. */
function applyWarpNoises(p) {
  if (!p.awgJc && !p.awgJmin && !p.awgJmax) { p.awgJc = AWG_JC; p.awgJmin = AWG_JMIN; p.awgJmax = AWG_JMAX; }
  return p;
}

/* confText — the manager-side canonical mint (warp.go),
 * field-identical to the renderer's warpConfigFromProfile,
 * including `DNS = 1.1.1.1` and the junk lines inside
 * [Interface]. */
function confText(p) {
  applyWarpNoises(p);
  let addr = p.addressV4 + '/32';
  if (p.addressV6) addr += ', ' + p.addressV6 + '/128';
  let b = '[Interface]\n';
  b += 'PrivateKey = ' + p.privateKey + '\n';
  b += 'Address = ' + addr + '\n';
  b += 'DNS = 1.1.1.1\n';
  b += 'Jc = ' + p.awgJc + '\nJmin = ' + p.awgJmin + '\nJmax = ' + p.awgJmax + '\n';
  b += '\n[Peer]\n';
  b += 'PublicKey = ' + p.peerPublicKey + '\n';
  b += 'Endpoint = ' + p.endpoint + '\n';
  b += 'AllowedIPs = 0.0.0.0/0, ::/0\n';
  return b;
}

/* formatTos — Go's "2006-01-02T15:04:05.000-07:00": LOCAL
 * time with a numeric offset (never "Z" — the load-bearing
 * 2048 fix-round E detail). */
function formatTos(d) {
  const pad = (n, w) => String(n).padStart(w || 2, '0');
  const offMin = -d.getTimezoneOffset();
  const sign = offMin < 0 ? '-' : '+';
  const abs = Math.abs(offMin);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) +
    '.' + pad(d.getMilliseconds(), 3) + sign + pad(Math.floor(abs / 60)) + ':' + pad(abs % 60);
}

/* The registration body — the FULL official-client body
 * (warp.go mint), field for field. */
function registrationBody(publicKeyB64, serialHex, now) {
  return {
    key: publicKeyB64,
    install_id: '',
    fcm_token: '',
    tos: formatTos(now),
    model: 'PC',
    serial_number: serialHex,
    os_version: '',
    key_type: 'curve25519',
    tunnel_type: 'wireguard',
    locale: 'en_US',
  };
}

/* Default key source: a fresh X25519 keypair (Node's crypto
 * is RFC 7748 — the same clamped-scalar semantics as Go's
 * curve25519.X25519 over random clamped bytes). Raw keys via
 * JWK export. */
function defaultKeygen() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const pub = publicKey.export({ format: 'jwk' });
  const priv = privateKey.export({ format: 'jwk' });
  return {
    privateKey: Buffer.from(priv.d, 'base64url').toString('base64'),
    publicKey: Buffer.from(pub.x, 'base64url').toString('base64'),
  };
}

/* Default HTTP: fetch with a 30 s bound (the Go client's
 * Timeout). Injectable in tests — every tier assertion counts
 * calls through this seam. */
async function defaultHttpDo(req) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  try {
    const resp = await fetch(req.url, {
      method: req.method, headers: req.headers,
      body: req.body != null ? req.body : undefined, signal: ctrl.signal,
    });
    return { status: resp.status, bodyText: await resp.text() };
  } finally { clearTimeout(t); }
}

function defaultStorePath(env) {
  const pd = (env && env.ProgramData) || (process.platform === 'win32' ? 'C:\\ProgramData'
    : path.join(require('os').tmpdir(), 'ProgramData'));
  return path.join(pd, 'Ralysnd Ember', 'warp.json');
}

class WarpManager {
  /* deps: { log, store, httpDo, keygen, randomBytes,
   *         protector, now, apiBase } — injectable. */
  constructor(deps) {
    deps = deps || {};
    this.log = deps.log || { log: () => {} };
    this.store = deps.store || defaultStorePath(process.env);
    this.httpDo = deps.httpDo || defaultHttpDo;
    this.keygen = deps.keygen || defaultKeygen;
    this.randomBytes = deps.randomBytes || ((n) => crypto.randomBytes(n));
    this.protector = deps.protector || createProtector();
    this.now = deps.now || (() => new Date());
    this.apiBase = deps.apiBase || WARP_API_BASE;
    this._chain = Promise.resolve();   // warp.go's warp.mu
  }
  _log(line) { try { this.log.log(line); } catch {} }
  _serial(fn) {
    const run = this._chain.then(fn, fn);
    this._chain = run.then(() => {}, () => {});
    return run;
  }

  /* stored() — the warp.profile shape: the stored identity,
   * completeness-validated (private key, peer key, endpoint
   * AND IPv4 — anything less is treated as absent), with the
   * legacy junk-noise backfill applied. Throws on a missing
   * or incomplete store, exactly as warp.go's stored(). */
  stored() {
    const b = fs.readFileSync(this.store, 'utf8');
    const p = JSON.parse(b);
    if (!p.privateKey || !p.peerPublicKey || !p.endpoint || !p.addressV4) {
      throw new Error('the stored WARP identity is incomplete');
    }
    return applyWarpNoises(p);
  }

  /* persist — the ONE write path for the store: unique temp
   * → DACL tightened while staged → rename. Provenance
   * (identitySource) is stripped before marshalling: it is a
   * property of the register RESULT, never of the store. */
  persist(p) {
    const cp = Object.assign({}, p);
    delete cp.identitySource;
    try { fs.mkdirSync(path.dirname(this.store), { recursive: true, mode: 0o755 }); }
    catch (e) { throw e; }
    const b = JSON.stringify(cp);
    const tmp = this.store + '.tmp-' + this.randomBytes(6).toString('hex');
    try { fs.writeFileSync(tmp, b, { mode: 0o600 }); }
    catch (e) { throw e; }
    const serr = this.protector.secureFile(tmp);
    if (serr) {
      try { fs.unlinkSync(tmp); } catch {}
      throw new Error('protect the warp identity store: ' + String((serr && serr.message) || serr));
    }
    try { fs.renameSync(tmp, this.store); }
    catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
  }

  /* converge() — the R-40 step-7 duties for this store,
   * exposed for converge-on-start: sweep `warp.json.tmp*`
   * residue, then re-apply the DACL to an existing store
   * (unconditionally — a protected-bit-only check would skip
   * a protected-but-wrong DACL, re-review N-6). */
  converge() {
    let swept = 0;
    const dir = path.dirname(this.store);
    const prefix = path.basename(this.store) + '.tmp';
    try {
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith(prefix)) { try { fs.unlinkSync(path.join(dir, name)); swept++; } catch {} }
      }
    } catch {}
    let daclReapplied = false;
    if (fs.existsSync(this.store)) {
      const err = this.protector.secureFile(this.store);
      if (err) this._log('ember-service: warp store ACL tightening FAILED: ' + String((err && err.message) || err));
      else daclReapplied = true;
    }
    return { swept, daclReapplied };
  }

  /* enableWarp — the official client's post-register PATCH:
   * PATCH {base}/reg/{deviceID}, Bearer token,
   * {"warp_enabled":true}; an error unless the reply
   * CONFIRMS warp_enabled=true (fail-closed). */
  async enableWarp(deviceId, token) {
    const resp = await this._request('PATCH', this.apiBase + '/reg/' + encodeURIComponent(deviceId), {
      headers: { Authorization: 'Bearer ' + token }, bodyObj: { warp_enabled: true },
    }, 'WARP post-register PATCH request');
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error('WARP post-register PATCH refused (HTTP ' + resp.status + ') — the device would handshake but carry no traffic');
    }
    let after;
    try { after = JSON.parse(resp.bodyText); }
    catch { throw new Error('WARP post-register PATCH reply unreadable: not JSON'); }
    if (!after.warp_enabled) {
      throw new Error('Cloudflare did not enable WARP for the new device — without it the tunnel carries no traffic');
    }
  }

  async _request(method, url, opts, wrapLabel) {
    opts = opts || {};
    const headers = Object.assign({ 'Content-Type': 'application/json', 'User-Agent': 'okhttp/3.12.1' }, opts.headers || {});
    let resp;
    try {
      resp = await this.httpDo({
        method, url, headers,
        body: opts.bodyObj != null ? JSON.stringify(opts.bodyObj) : null,
      });
    } catch (e) {
      throw new Error(wrapLabel + ': ' + String((e && e.message) || e));
    }
    return resp;
  }

  /* register(force, replace) — the three tiers, exactly.
   * Accepts the verb's params object or positional booleans. */
  async register(force, replace) {
    if (force && typeof force === 'object') { replace = !!force.replace; force = !!force.force; }
    force = !!force; replace = !!replace;
    return this._serial(async () => {
      let p = null;
      try { p = this.stored(); } catch { p = null; }
      if (p) {
        if (replace) {
          this._log('ember-service: warp.register: explicit replace requested — re-minting despite a valid stored identity');
          return this._mint('reminted');
        }
        if (p.warpEnabled) {
          this._log('ember-service: warp.register OK — stored identity reused, no network registration performed (force=' + force + ' ignored under the 2048 register-once invariant)');
          p.identitySource = 'verified';
          return p;
        }
        if (p.deviceId && p.token) {
          try {
            await this.enableWarp(p.deviceId, p.token);
          } catch (e) {
            this._log('ember-service: warp.register: PATCH probe of the stored identity failed (' + String((e && e.message) || e) + ') — re-minting once');
            return this._mint('reminted');
          }
          p.warpEnabled = true;
          try { this.persist(p); }
          catch (e) { throw new Error('stamp the probe-verified WARP identity: ' + String((e && e.message) || e)); }
          this._log('ember-service: warp.register OK — stored identity verified by PATCH probe, warp_enabled confirmed');
          p.identitySource = 'probed';
          return p;
        }
        this._log('ember-service: warp.register: stored identity predates the full registration shape (no device id/token to verify it with) — re-minting once');
        return this._mint('reminted');
      }
      return this._mint('minted');
    });
  }

  /* _mint — one full registration: the official-client body,
   * the fail-closed enabling PATCH, completeness
   * re-validation, the marker stamped, the identity stored
   * through persist(). Writes ONLY on success: a failed mint
   * leaves any previous store byte-identical. */
  async _mint(source) {
    const keys = this.keygen();
    const serialHex = this.randomBytes(8).toString('hex');
    const bodyObj = registrationBody(keys.publicKey, serialHex, this.now());
    const resp = await this._request('POST', this.apiBase + '/reg', { bodyObj }, 'WARP registration request');
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error('WARP registration refused (HTTP ' + resp.status + ')');
    }
    let reg;
    try { reg = JSON.parse(resp.bodyText); }
    catch { throw new Error('WARP registration reply unreadable: not JSON'); }
    const cfg = reg.config || {};
    const peers = cfg.peers || [];
    if (!peers.length) throw new Error('WARP registration reply carried no peer');
    // Fail-closed enablement: only an explicit
    // warp_enabled=true skips the PATCH; false AND absent
    // alike are treated as not-enabled.
    if (reg.warp_enabled !== true) {
      if (!reg.id || !reg.token) {
        throw new Error('WARP registration reply says warp_enabled=false but carries no device id/token to enable it with — refusing to store an identity that would handshake and carry no traffic');
      }
      await this.enableWarp(reg.id, reg.token);
      this._log('ember-service: warp.register: post-register PATCH enabled WARP for device ' + reg.id);
    }
    const peer = peers[0];
    const p = {
      privateKey: keys.privateKey,
      publicKey: keys.publicKey,
      clientId: cfg.client_id || '',
      addressV4: (cfg.interface && cfg.interface.addresses && cfg.interface.addresses.v4) || '',
      addressV6: (cfg.interface && cfg.interface.addresses && cfg.interface.addresses.v6) || '',
      peerPublicKey: peer.public_key || '',
      endpoint: (peer.endpoint && peer.endpoint.host) || '',
      accountId: (reg.account && reg.account.id) || '',
      license: (reg.account && reg.account.license) || '',
      registeredAt: this.now().toISOString(),
      deviceId: reg.id || '',
      token: reg[REG_TOKEN_FIELD] || '',
      warpEnabled: true,
    };
    // Optional fields stay ABSENT when empty (the Go struct's
    // omitempty), so the store's shape matches 2049's.
    for (const k of ['clientId', 'addressV6', 'accountId', 'license', 'deviceId', 'token']) {
      if (!p[k]) delete p[k];
    }
    if (p.peerPublicKey === '' || p.endpoint === '' || p.addressV4 === '') {
      throw new Error('WARP registration reply minted an incomplete profile (peer public key, endpoint and IPv4 address are all required) — refusing to store an identity that could never connect');
    }
    applyWarpNoises(p);
    this.persist(p);
    this._log('ember-service: warp.register OK — new identity registered (full official-client body + enabling PATCH) and stored');
    p.identitySource = source;
    return p;
  }

  /* profile() — the warp.profile verb: stored(), as a
   * method so the manager exposes the verb's full surface. */
  profile() { return this.stored(); }
  confText(p) { return confText(p || this.stored()); }
}

module.exports = { WarpManager, confText, applyWarpNoises, registrationBody, formatTos,
  defaultKeygen, defaultStorePath, WARP_API_BASE, AWG_JC, AWG_JMIN, AWG_JMAX };
