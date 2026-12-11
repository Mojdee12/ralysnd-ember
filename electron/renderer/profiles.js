'use strict';
/* BUILD 2060 (engine-2060-v2ray) — V2Ray/Xray integration REWRITTEN fresh.
 * What changed vs the v2059 integration that shipped zero subscriptions:
 *   - BUILTIN_SUBSCRIPTIONS below: DarkPX + Ermao are baked into the app
 *     (they were absent from the v2059 artifact — the regression-lock test
 *     in electron/tools/v2ray2060-stub-test.cjs fails if they ever go missing
 *     again). The per-subscription ping/picker/UPDATE UI lives in
 *     renderer/v2ray-subs.js; the host-side delay proof lives in
 *     host/v2ray-manager.js (throwaway core per profile, real HTTP through
 *     its SOCKS — the src2 xray_platform.dart measureDelayEx shape).
 *   - buildXrayConfig gains the v2rayNG-complete knobs the 2042 builder
 *     lacked: mux, fragment, QUIC transport, custom routing rules, logLevel.
 *     Every one defaults OFF (mux/fragment/custom-rules) or to the v2rayNG
 *     default (logLevel warning, routing global, DNS Google).
 *   - Shadowsocks links carrying a `shadow-tls` plugin are diverted to the
 *     sing-box second core (src2 singbox_config.dart: the shadowtls-out
 *     detour pair), never built for Xray.
 *   - buildShareLink / parseConfigJson: share/export and raw-Xray-JSON file
 *     import (v2rayNG completeness items 8.3/8.5).
 * Kept verbatim (proven shapes, not rewritten): the share-link parsers,
 * parseSubscriptionBody, the DNS preset catalogue, the sing-box builders,
 * the ByeDPI hop chain and the traffic-accounting block.
 *
 * Supported imports:
 *  - Share links: vless://, vmess:// (base64 JSON), trojan://, ss://
 *    (both the legacy base64(method:password@host:port) form and the
 *    SIP002 base64(method:password)@host:port form).
 *  - Files: none — WireGuard .conf and OpenVPN .ovpn file imports
 *    were removed with those engines in build 2059.
 *  - Subscription URLs: fetched by app.js, body base64-decoded when it
 *    looks like base64, then every line parsed as a share link.
 *
 * A profile is a plain object stored via store.profiles:
 *   { id, name, protocol, address, port, security, engine, group,
 *     upBytes, downBytes, link?, params?, confText?, configText?, ping? }
 * `group` is a plain string ('' = ungrouped); `upBytes`/`downBytes`
 * are per-profile traffic counters (numbers, default 0 — the store
 * shape carries them; what increments them is the connect path's
 * business, normalizeProfile backfills them on older profiles).
 * `params` carries everything the Xray outbound builder needs
 * (uuid/password/method/flow/network/stream settings…). Profiles are
 * never partially built: parseLink either returns a complete profile
 * or throws with a human-readable reason.
 */

function b64DecodeText(s) {
  const clean = String(s || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}
function looksLikeBase64(s) {
  const t = String(s || '').trim();
  return t.length >= 16 && /^[A-Za-z0-9+/=_-]+$/.test(t) && !/:\/\//.test(t);
}
function newId() { return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
function safeName(s, fallback) {
  const n = String(s || '').trim();
  return n ? n.slice(0, 80) : fallback;
}

/* ---------- share-link parsers ---------- */

function parseVless(u) {
  const uuid = decodeURIComponent(u.username || '');
  if (!uuid) throw new Error('VLESS link has no UUID');
  const q = Object.fromEntries(u.searchParams.entries());
  const name = safeName(decodeURIComponent(u.hash.replace(/^#/, '')), 'VLESS ' + u.hostname);
  const net = q.type || 'tcp';
  /* QUIC (src2 config_builder.dart:230-236): the parser reads the standard
   * link parameters `security`/`key` into host/path, so they land in
   * quicSettings as security/key. A profile stored before this fix reads
   * its legacy host/path values the same way. */
  const quicSecurity = net === 'quic' ? (q.security || q.host || '') : '';
  const quicKey = net === 'quic' ? (q.key || q.path || '') : '';
  return {
    protocol: 'vless', engine: 'v2ray', address: u.hostname, port: validPort(Number(u.port) || 443, 'VLESS'),
    security: q.security || 'none', name,
    params: {
      uuid, encryption: q.encryption || 'none', flow: q.flow || '',
      network: net, sni: q.sni || '', fp: q.fp || '',
      publicKey: q.pbk || '', shortId: q.sid || '', spiderX: q.spx || '',
      alpn: q.alpn || '', path: q.path || '', host: q.host || '',
      serviceName: q.serviceName || '', headerType: q.headerType || '',
      quicSecurity, quicKey,
      seed: q.seed || '', // BUILD 2062 (O-1): KCP seed link parameter
      allowInsecure: q.allowInsecure === '1' || q.insecure === '1',
    },
  };
}

function validPort(port, protocol) {
  /* BUILD 2058 (L-7): ports must be integers in 1..65535 at
   * parse time — negative/fractional ports used to save and
   * only fail at connect. */
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(protocol + ' link has an invalid port');
  return port;
}
function parseVmess(link) {
  const payload = link.slice('vmess://'.length).split('#')[0].split('?')[0];
  let j;
  try { j = JSON.parse(b64DecodeText(payload)); } catch { throw new Error('VMess link is not valid base64 JSON'); }
  /* BUILD 2058 (L-7): VMess requires non-empty add and id. */
  if (!j.add || !String(j.add).trim()) throw new Error('VMess link has no server address (add)');
  if (!j.id || !String(j.id).trim()) throw new Error('VMess link has no UUID (id)');
  const name = safeName(j.ps, 'VMess ' + (j.add || ''));
  return {
    protocol: 'vmess', engine: 'v2ray', address: j.add || '', port: validPort(Number(j.port) || 443, 'VMess'),
    security: j.tls || 'none', name,
    params: {
      uuid: j.id || '', alterId: Number(j.aid) || 0, cipher: j.scy || 'auto',
      network: j.net || 'tcp', sni: j.sni || '', fp: j.fp || '', alpn: j.alpn || '',
      path: j.path || '', host: j.host || '', headerType: j.type || '',
      allowInsecure: false,
    },
  };
}

function parseTrojan(u) {
  const password = decodeURIComponent(u.username || '');
  if (!password) throw new Error('Trojan link has no password');
  const q = Object.fromEntries(u.searchParams.entries());
  const name = safeName(decodeURIComponent(u.hash.replace(/^#/, '')), 'Trojan ' + u.hostname);
  return {
    protocol: 'trojan', engine: 'v2ray', address: u.hostname, port: validPort(Number(u.port) || 443, 'Trojan'),
    security: q.security || 'tls', name,
    params: {
      password, network: q.type || 'tcp', sni: q.sni || u.hostname, fp: q.fp || '',
      alpn: q.alpn || '', path: q.path || '', host: q.host || '',
      serviceName: q.serviceName || '', flow: q.flow || '',
      allowInsecure: q.allowInsecure === '1' || q.insecure === '1',
    },
  };
}

/* ---------- sing-box share-link parsers (repair 2042, SINGBOX) ----------
 * hy2:// / hysteria2://, tuic://, naive+https://, snell://, anytls:// —
 * field semantics mirror Android's src2 link_parser.dart (_hysteria2 /
 * _tuic / _naive / _snell / _anytls). These protocols cannot run on Xray;
 * profiles carry engine:'singbox' and run on the sing-box second core
 * (controllers.js SingboxEngine, buildSingboxConfig below). Like the
 * parsers above, each returns a complete profile or throws. */
function credOf(u) {
  const user = decodeURIComponent(u.username || '');
  const pass = decodeURIComponent(u.password || '');
  return pass ? user + ':' + pass : user;
}
function truthyQ(v) { return v === '1' || String(v || '').toLowerCase() === 'true' || String(v || '').toLowerCase() === 'yes'; }
function singboxBase(u, protocol, fallbackPort) {
  if (!u.hostname) throw new Error(protocol + ' link has no server host');
  const port = Number(u.port) || fallbackPort || 443;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(protocol + ' link has an invalid port');
  return { protocol, engine: 'singbox', address: u.hostname, port,
    name: safeName(decodeURIComponent(u.hash.replace(/^#/, '')), protocol + ' ' + u.hostname) };
}
function parseHysteria2(u) {
  const password = credOf(u);
  if (!password) throw new Error('Hysteria2 link has no password');
  const q = Object.fromEntries(u.searchParams.entries());
  const p = singboxBase(u, 'hysteria2', 443);
  p.security = 'tls';
  p.params = {
    password, sni: q.sni || q.peer || '', alpn: q.alpn || 'h3', fp: q.fp || '',
    obfs: q.obfs || '', obfsPassword: q['obfs-password'] || q.obfsPassword || '',
    mport: q.mport || '', upMbps: Number(q.up) || 0, downMbps: Number(q.down) || 0,
    allowInsecure: truthyQ(q.insecure) || truthyQ(q.allowInsecure),
  };
  return p;
}
function parseTuic(u) {
  const uuid = decodeURIComponent(u.username || '');
  const password = decodeURIComponent(u.password || '');
  if (!uuid) throw new Error('TUIC link has no UUID');
  const q = Object.fromEntries(u.searchParams.entries());
  const p = singboxBase(u, 'tuic', 443);
  p.security = 'tls';
  p.params = {
    uuid, password,
    congestionControl: q.congestion_control || '', udpRelayMode: q.udp_relay_mode || '',
    sni: q.sni || '', alpn: (q.alpn || '').replace(/\\,/g, ','),
    zeroRttHandshake: truthyQ(q.zero_rtt_handshake ?? q.zeroRttHandshake),
    heartbeat: q.heartbeat || '',
    udpOverStream: truthyQ(q.udp_over_stream ?? q.udpOverStream),
    disableSni: truthyQ(q.disable_sni ?? q.disableSni),
    allowInsecure: truthyQ(q.allow_insecure) || truthyQ(q.allowInsecure) || truthyQ(q.insecure),
  };
  return p;
}
function parseNaive(u) {
  const username = decodeURIComponent(u.username || '');
  const password = decodeURIComponent(u.password || '');
  if (!username && !password) throw new Error('NaiveProxy link has no credentials');
  const q = Object.fromEntries(u.searchParams.entries());
  const p = singboxBase(u, 'naive', 443);
  p.security = 'tls';
  const ic = Number(q.insecure_concurrency) || 0;
  p.params = { username, password, sni: q.sni || q.peer || '',
    insecureConcurrency: ic > 0 ? ic : 0, quic: truthyQ(q.quic) };
  return p;
}
function parseSnell(u) {
  const psk = credOf(u);
  if (!psk) throw new Error('Snell link has no PSK');
  const q = Object.fromEntries(u.searchParams.entries());
  const p = singboxBase(u, 'snell', 443);
  p.security = 'none';
  const version = Number(q.version) || 4;
  p.params = { psk, version, obfs: q.obfs || '', obfsHost: q['obfs-host'] || q.obfs_host || '' };
  return p;
}
function parseAnytls(u) {
  const password = credOf(u);
  if (!password) throw new Error('AnyTLS link has no password');
  const q = Object.fromEntries(u.searchParams.entries());
  const p = singboxBase(u, 'anytls', 443);
  p.security = 'tls';
  p.params = {
    password, sni: q.sni || q.peer || '', alpn: (q.alpn || '').replace(/\\,/g, ','), fp: q.fp || '',
    allowInsecure: truthyQ(q.insecure) || truthyQ(q.allowInsecure),
  };
  return p;
}

function parseSs(link) {
  let rest = link.slice('ss://'.length);
  const hashIdx = rest.indexOf('#');
  const name = hashIdx >= 0 ? safeName(decodeURIComponent(rest.slice(hashIdx + 1)), null) : null;
  if (hashIdx >= 0) rest = rest.slice(0, hashIdx);
  const qIdx = rest.indexOf('?');
  /* BUILD 2060: the plugin query is no longer dropped — a `shadow-tls`
   * plugin diverts the profile to the sing-box second core (the
   * shadowtls-out detour pair, src2 singbox_config.dart:30-56). Any
   * other plugin stays unapplied, exactly as before. */
  let shadowTls = null;
  if (qIdx >= 0) {
    try {
      const qp = new URLSearchParams(rest.slice(qIdx + 1));
      /* URLSearchParams already percent-decodes the value — no second
       * decode (a second decodeURIComponent would throw on a password
       * carrying '%' and drop a valid plugin). */
      const plugin = qp.get('plugin');
      if (plugin) shadowTls = parseShadowTlsPlugin(plugin);
    } catch { /* unparseable query: plugin stays unapplied */ }
    rest = rest.slice(0, qIdx);
  }
  let method, password, host, port;
  const parseHostPort = s => {
    const at = s.lastIndexOf('@');
    if (at < 0) throw new Error('Shadowsocks link has no @host part');
    const hp = s.slice(at + 1);
    const colon = hp.lastIndexOf(':');
    if (colon < 0) throw new Error('Shadowsocks link has no port');
    return { userinfo: s.slice(0, at), host: hp.slice(0, colon), port: Number(hp.slice(colon + 1)) };
  };
  if (rest.includes('@') && !/^[A-Za-z0-9+/=_-]+$/.test(rest.split('@')[0])) {
    // SIP002 plain userinfo: method:password@host:port (url-encoded)
    const hp = parseHostPort(rest);
    const ui = decodeURIComponent(hp.userinfo);
    const c = ui.indexOf(':');
    method = ui.slice(0, c); password = ui.slice(c + 1);
    host = hp.host; port = hp.port;
  } else if (rest.includes('@')) {
    // SIP002: base64(method:password)@host:port
    const hp = parseHostPort(rest);
    const ui = b64DecodeText(hp.userinfo);
    const c = ui.indexOf(':');
    method = ui.slice(0, c); password = ui.slice(c + 1);
    host = hp.host; port = hp.port;
  } else {
    // Legacy: base64(method:password@host:port)
    const decoded = b64DecodeText(rest);
    const hp = parseHostPort(decoded);
    const c = hp.userinfo.indexOf(':');
    method = hp.userinfo.slice(0, c); password = hp.userinfo.slice(c + 1);
    host = hp.host; port = hp.port;
  }
  if (!method || !host || !port) throw new Error('Shadowsocks link is incomplete');
  validPort(port, 'Shadowsocks');
  /* A shadow-tls plugin diverts the profile to the sing-box second core
   * (src2 singbox_config.dart: the SS outbound detours through the
   * shadowtls-out front; Xray has no shadowtls outbound, so the profile
   * must never be built for Xray). Without the plugin it stays Xray. */
  return {
    protocol: 'ss', engine: shadowTls ? 'singbox' : 'v2ray', address: host, port, security: 'none',
    name: name || ('Shadowsocks ' + host),
    params: { method, password, shadowTls },
  };
}

/* Parse the verbatim SIP002 `plugin` string as a shadow-tls plugin, or
 * null when it is not one the sing-box sidecar can front — src2
 * xray_models.dart parseShadowTlsPlugin, ported verbatim: a different
 * plugin name, or a version outside 1-3, stays on the unapplied-plugin
 * path rather than being fronted with a grammar this build cannot prove.
 * An absent version means 3 — the shadow-tls plugin's own current
 * default. Host/password completeness is NOT judged here; the sing-box
 * builder reports a missing piece in plain language at connect time. */
function parseShadowTlsPlugin(plugin) {
  const segments = String(plugin || '').split(';').map(s => s.trim()).filter(Boolean);
  if (!segments.length || segments[0].toLowerCase() !== 'shadow-tls') return null;
  const kv = {};
  for (const seg of segments.slice(1)) {
    const eq = seg.indexOf('=');
    if (eq > 0) kv[seg.slice(0, eq).trim().toLowerCase()] = seg.slice(eq + 1).trim();
  }
  const version = kv.version ? (Number(kv.version) || 3) : 3;
  if (version < 1 || version > 3) return null;
  return { host: kv.host || '', password: kv.password || '', version };
}

/* BUILD 2062 (B-3) + BUILD 2063 (NEW-1) — credentials live in the
 * DPAPI vault, NEVER in ember-state.json (the Android 2159 pattern).
 * NEW-1 audit (every parser in this file, field by field):
 *   vless   uuid, quicKey, seed, path, serviceName, shortId, spiderX
 *           (path carries the QUIC key / KCP seed in legacy links and
 *           is a secret path on ws/xhttp; serviceName is its gRPC
 *           equivalent; shortId/spiderX are Reality auth material.
 *           publicKey is a PUBLIC key and stays; sni/host/fp/alpn/
 *           flow/encryption/headerType are addressing/selectors.)
 *   vmess   uuid, path, serviceName (same path reasoning)
 *   trojan  password, path, serviceName
 *   ss      password, shadowTls.password (nested)
 *   hy2     password, obfsPassword
 *   tuic    uuid, password
 *   naive   username, password
 *   snell   psk
 *   anytls  password
 *   socks   username, password (raw-JSON import)
 *   top     link (a share link IS the credential), configText and
 *           confText (raw imported config text carries everything)
 * Future parsers: any params/top-level key whose NAME is
 * credential-class (password/psk/uuid/secret/token/seed/private/
 * preshared/obfs-password/*key except publicKey/auth/credential)
 * is scrubbed generically into secrets.extra and restored by
 * merge — a new protocol field cannot silently re-open NEW-1.
 *   splitProfileSecrets(p) → { pub, secrets }: pub is the persistable
 *     form — credential keys removed, raw texts removed, `credRef`
 *     ('cred:' + id) marking that a vault entry holds the secrets.
 *   mergeProfileSecrets(pub, secrets) → the full in-memory profile
 *     (used at boot rehydration and before any build/share call).
 *     Old vault entries ({uuid,password,quicKey,shadowTlsPassword,
 *     link}) merge unchanged; inline NEW-1 fields in an old store
 *     are picked up by profileSecretsOf and migrated losslessly.
 *   profileSecretsOf(p) → the secrets object for a full profile.
 * The split is pure and total: JSON.stringify(splitProfileSecrets(p).pub)
 * contains no credential value (locked per parser by
 * electron/tools/build2063-wa-stub-test.cjs). Callers must persist
 * ONLY pub and vault the secrets under the credRef key
 * (app.js persistProfiles). */
const CREDENTIAL_PARAM_KEYS = ['uuid', 'password', 'psk', 'obfsPassword', 'quicKey',
  'seed', 'username', 'path', 'serviceName', 'shortId', 'spiderX'];
const CREDENTIAL_TOP_KEYS = ['link', 'configText', 'confText'];
const CREDENTIAL_KEY_RE = /(password|passwd|psk|uuid|secret|token|seed|private|preshared|pre-shared|credential|auth|authorization|api[-_]?key|obfs[-_]?password|plugin|key)$/i;
function isCredentialKeyName(k) {
  return k !== 'publicKey' && CREDENTIAL_KEY_RE.test(String(k || ''));
}
function isSecretValue(v) {
  return (typeof v === 'string' && v !== '') || typeof v === 'number' || typeof v === 'boolean';
}
/* Collect generic credential-class fields from a params object
 * (recursing into nested maps like shadowTls / future opts maps),
 * skipping the explicit keys already handled flat. Returns a
 * dotted-path → value map. */
function collectExtraSecrets(obj, prefix, out) {
  if (!obj || typeof obj !== 'object') return out;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    const dotted = prefix ? prefix + '.' + k : k;
    /* Recurse into nested maps AND arrays (opaque objects like
     * finalMask/xhttpExtra nest settings inside arrays — a seed
     * in finalMask.udp[0].settings.seed is still a credential). */
    if (v && typeof v === 'object') { collectExtraSecrets(v, dotted, out); continue; }
    /* A headers map can carry an Authorization value under any
     * header name — every value in it is credential-class. */
    const inHeaders = /(^|\.)headers$/i.test(prefix);
    if ((inHeaders || isCredentialKeyName(k)) && isSecretValue(v)) out[dotted] = v;
  }
  return out;
}
function scrubExtraSecrets(obj, inHeaders) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? obj.slice() : Object.assign({}, obj);
  for (const k of Object.keys(out)) {
    const v = out[k];
    if (v && typeof v === 'object') { out[k] = scrubExtraSecrets(v, /^headers$/i.test(k)); continue; }
    if (inHeaders || isCredentialKeyName(k)) delete out[k];
  }
  return out;
}
function profileSecretsOf(p) {
  if (!p || typeof p !== 'object') return {};
  const pr = (p.params && typeof p.params === 'object') ? p.params : {};
  const secrets = {};
  for (const k of CREDENTIAL_PARAM_KEYS) {
    if (typeof pr[k] === 'string' && pr[k] !== '') secrets[k] = pr[k];
  }
  if (pr.shadowTls && typeof pr.shadowTls === 'object' &&
      typeof pr.shadowTls.password === 'string' && pr.shadowTls.password !== '') {
    secrets.shadowTlsPassword = pr.shadowTls.password;
  }
  for (const k of CREDENTIAL_TOP_KEYS) {
    if (typeof p[k] === 'string' && p[k] !== '') secrets[k] = p[k];
  }
  /* Generic remainder: credential-named fields the explicit list
   * does not name (future parsers, nested opts maps). Explicit
   * flat keys and shadowTls.password are already captured above,
   * so they are not duplicated into extra. */
  const extraParams = collectExtraSecrets(pr, '', {});
  for (const k of CREDENTIAL_PARAM_KEYS) delete extraParams[k];
  delete extraParams['shadowTls.password'];
  const extraTop = {};
  for (const k of Object.keys(p)) {
    if (k === 'params' || k === 'credRef' || CREDENTIAL_TOP_KEYS.includes(k)) continue;
    if (isCredentialKeyName(k) && isSecretValue(p[k])) extraTop[k] = p[k];
  }
  if (Object.keys(extraParams).length || Object.keys(extraTop).length) {
    secrets.extra = { params: extraParams, top: extraTop };
  }
  return secrets;
}
function splitProfileSecrets(p) {
  if (!p || typeof p !== 'object') return { pub: p, secrets: {} };
  const secrets = profileSecretsOf(p);
  let pub = Object.assign({}, p);
  if (pub.params && typeof pub.params === 'object') {
    const pr = Object.assign({}, pub.params);
    for (const k of CREDENTIAL_PARAM_KEYS) delete pr[k];
    if (pr.shadowTls && typeof pr.shadowTls === 'object') {
      const st = Object.assign({}, pr.shadowTls);
      delete st.password;
      pr.shadowTls = st;
    }
    pub.params = scrubExtraSecrets(pr);
  }
  for (const k of CREDENTIAL_TOP_KEYS) delete pub[k];
  pub = scrubExtraSecrets(pub);
  if (Object.keys(secrets).length) pub.credRef = 'cred:' + String(p.id || '');
  else delete pub.credRef;
  return { pub, secrets };
}
function mergeProfileSecrets(pub, secrets) {
  if (!pub || typeof pub !== 'object') return pub;
  const out = Object.assign({}, pub);
  const s = (secrets && typeof secrets === 'object') ? secrets : {};
  const pr = (out.params && typeof out.params === 'object') ? Object.assign({}, out.params) : null;
  if (pr) {
    for (const k of CREDENTIAL_PARAM_KEYS) if (typeof s[k] === 'string') pr[k] = s[k];
    if (typeof s.shadowTlsPassword === 'string' && pr.shadowTls && typeof pr.shadowTls === 'object') {
      pr.shadowTls = Object.assign({}, pr.shadowTls, { password: s.shadowTlsPassword });
    }
  }
  const extra = (s.extra && typeof s.extra === 'object') ? s.extra : {};
  if (pr && extra.params && typeof extra.params === 'object') {
    for (const dotted of Object.keys(extra.params)) {
      const parts = dotted.split('.');
      let node = pr;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!node[parts[i]] || typeof node[parts[i]] !== 'object') {
          node[parts[i]] = /^\d+$/.test(parts[i + 1]) ? [] : {};
        }
        node = node[parts[i]];
      }
      node[parts[parts.length - 1]] = extra.params[dotted];
    }
  }
  if (pr) out.params = pr;
  for (const k of CREDENTIAL_TOP_KEYS) if (typeof s[k] === 'string') out[k] = s[k];
  if (extra.top && typeof extra.top === 'object') {
    for (const k of Object.keys(extra.top)) out[k] = extra.top[k];
  }
  return out;
}

/* Backfill the store-shape fields added in 2042 Phase 3 (group +
 * traffic counters) on any profile that predates them. Additive
 * only: existing values are never overwritten, and every other
 * field passes through untouched (parseLink/store compat). */
function normalizeProfile(p) {
  if (!p || typeof p !== 'object') return p;
  // Per-profile delay bookkeeping: lastPingMs (ms, null = untested),
  // failStreak and quarantined are written by the per-subscription ping
  // pass (renderer/v2ray-subs.js) and read by the Servers list.
  return Object.assign({ group: '', upBytes: 0, downBytes: 0,
    lastPingMs: null, failStreak: 0, quarantined: false }, p);
}

function parseLink(raw) {
  const link = String(raw || '').trim();
  if (!link) throw new Error('Empty link');
  if (link.startsWith('vmess://')) return normalizeProfile(Object.assign(parseVmess(link), { id: newId(), link }));
  if (link.startsWith('vless://') || link.startsWith('trojan://') || link.startsWith('ss://') ||
      link.startsWith('hy2://') || link.startsWith('hysteria2://') || link.startsWith('tuic://') ||
      link.startsWith('naive+https://') || link.startsWith('naive://') ||
      link.startsWith('snell://') || link.startsWith('anytls://')) {
    let u;
    try { u = new URL(link); } catch { throw new Error('Link is not a valid URL'); }
    const p = link.startsWith('vless://') ? parseVless(u)
      : link.startsWith('trojan://') ? parseTrojan(u)
      : link.startsWith('ss://') ? parseSs(link)
      : (link.startsWith('hy2://') || link.startsWith('hysteria2://')) ? parseHysteria2(u)
      : link.startsWith('tuic://') ? parseTuic(u)
      : (link.startsWith('naive+https://') || link.startsWith('naive://')) ? parseNaive(u)
      : link.startsWith('snell://') ? parseSnell(u)
      : parseAnytls(u);
    return normalizeProfile(Object.assign(p, { id: newId(), link }));
  }
  throw new Error('Unsupported link scheme (vless://, vmess://, trojan://, ss://, hy2://, hysteria2://, tuic://, naive+https://, snell://, anytls:// only)');
}

/* BUILD 2062 (H-1): subscription dedup. A duplicate is the
 * SAME endpoint with the SAME credential (protocol + address +
 * port + uuid/password) — two accounts on one server are NOT
 * duplicates (different credentials), and the same config in two
 * DIFFERENT subscriptions is not deduped here (dedup is per body,
 * where the Android export's 231 duplicates lived). Returns
 * { profiles, duplicates } — duplicates is the count dropped. */
function dedupeProfiles(profiles) {
  const seen = new Set(), out = [];
  let duplicates = 0;
  for (const p of (profiles || [])) {
    const pr = (p && p.params) || {};
    const key = [p.protocol || '', p.address || '', p.port || '', pr.uuid || pr.password || pr.psk || pr.username || ''].join('|');
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    out.push(p);
  }
  return { profiles: out, duplicates };
}
/* Parse a whole subscription body (already fetched). Returns
 * { profiles, errors, duplicates } — bad lines are reported, never
 * fatal; duplicate lines are dropped and counted (H-1). */
function parseSubscriptionBody(body) {
  let text = String(body || '');
  if (looksLikeBase64(text)) { try { text = b64DecodeText(text); } catch { /* keep raw */ } }
  const profiles = [], errors = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    try { profiles.push(parseLink(t)); } catch (e) { errors.push(t.slice(0, 40) + '…: ' + e.message); }
  }
  const deduped = dedupeProfiles(profiles);
  return { profiles: deduped.profiles, errors, duplicates: deduped.duplicates };
}

/* ---------- Clash YAML import (BUILD 2062, O-5) ---------- */
/* A bundled YAML-subset parser — no runtime dependency, no network.
 * It understands exactly the Clash `proxies:` list shape (src2
 * clash_import.dart's input): top-level `proxies:`, `- ` items,
 * scalar `key: value` lines (quoted or plain, bool/number/string)
 * and one level of nested maps (ws-headers, reality-opts,
 * grpc-opts). Every other section is ignored. Each entry is
 * converted to a share link and fed through parseLink, so Clash
 * entries get exactly the same validation as pasted links.
 * Returns { profiles, errors } — bad entries are reported, never
 * fatal. Types: vmess, vless, trojan, ss, hysteria2, tuic.
 * Anything else is an error naming the type. */
/* Split a flow collection's top-level commas (commas inside
 * quotes or nested {} / [] do not split). */
function clashFlowSplit(inner) {
  const parts = [];
  let depth = 0, sq = false, dq = false, cur = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (sq) { cur += ch; if (ch === "'") sq = false; continue; }
    if (dq) { cur += ch; if (ch === '\\') { cur += inner[++i] || ''; continue; } if (ch === '"') dq = false; continue; }
    if (ch === "'") { sq = true; cur += ch; continue; }
    if (ch === '"') { dq = true; cur += ch; continue; }
    if (ch === '{' || ch === '[') depth++;
    if (ch === '}' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim() !== '' || parts.length) parts.push(cur);
  return parts;
}
function clashYamlScalar(raw) {
  let v = String(raw || '').trim();
  if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) || (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) {
    v = v.slice(1, -1);
    return v.replace(/\\"/g, '"');
  }
  /* BUILD 2062 FIX (review W-4): inline flow collections are
   * VALUES, not opaque strings — {path: /x, headers: {Host: h}}
   * parses to a real object (so ws-opts keeps its path/host),
   * and [h2, http/1.1] to an array. */
  if (v.startsWith('{') && v.endsWith('}')) {
    const obj = {};
    for (const part of clashFlowSplit(v.slice(1, -1))) {
      const i = part.indexOf(':');
      if (i < 0) continue;
      obj[part.slice(0, i).trim()] = clashYamlScalar(part.slice(i + 1));
    }
    return obj;
  }
  if (v.startsWith('[') && v.endsWith(']')) {
    return clashFlowSplit(v.slice(1, -1)).map(x => clashYamlScalar(x));
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  return v;
}
/* Strip a trailing # comment — but only a # OUTSIDE quotes and
 * preceded by whitespace (or at the start). A # inside a quoted
 * value ('p#ss', "abc#def") is data, never a comment: the old
 * line.replace(/#.*$/, '') corrupted it into a broken quote. */
function clashStripComment(line) {
  let sq = false, dq = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (sq) { if (ch === "'") sq = false; continue; }
    if (dq) { if (ch === '\\') { i++; continue; } if (ch === '"') dq = false; continue; }
    if (ch === "'") { sq = true; continue; }
    if (ch === '"') { dq = true; continue; }
    if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) return line.slice(0, i);
  }
  return line;
}
function parseClashYaml(text) {
  const lines = String(text || '').split(/\r?\n/);
  /* BUILD 2062 FIX (review W-4): a tab-indented file is REJECTED
   * loudly, never read as zero proxies. The old parser counted
   * only spaces for indent, so every tab-indented line looked
   * top-level and the file came back {profiles: [], errors: []}
   * — the import then threw the misleading 'Nothing importable'. */
  for (let i = 0; i < lines.length; i++) {
    if (/^[ \t]*\t/.test(lines[i]) && lines[i].trim()) {
      return { profiles: [], errors: ['Clash YAML uses tab indentation (line ' + (i + 1) + ') — YAML requires spaces; no proxies were read. Re-indent the file with spaces and import again.'], duplicates: 0 };
    }
  }
  let inProxies = false;
  const entries = [];
  let cur = null, curIndent = -1;
  /* Indent stack for nested maps: [{indent, obj}] — a key at a
   * deeper indent than the stack top nests under it, to ANY
   * depth. The old single subKey only nested one level, so
   * ws-opts.headers.Host landed as a sibling of headers and
   * was never read (the ws host was silently lost). */
  let stack = [];
  const flush = () => { if (cur) entries.push(cur); cur = null; stack = []; };
  for (const rawLine of lines) {
    const line = clashStripComment(rawLine);
    if (!line.trim()) continue;
    const indent = line.match(/^ */)[0].length;
    const t = line.trim();
    if (indent === 0) {
      if (/^proxies\s*:/.test(t)) { inProxies = true; flush(); continue; }
      if (inProxies) { inProxies = false; flush(); }
      continue;
    }
    if (!inProxies) continue;
    if (/^-\s/.test(t)) {
      flush();
      cur = {}; curIndent = indent; stack = [];
      const rest = t.slice(1).trim();
      if (rest) {
        const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(rest);
        if (m) {
          if (m[2] === '') { cur[m[1]] = {}; stack.push({ indent: indent + 2, obj: cur[m[1]] }); }
          else cur[m[1]] = clashYamlScalar(m[2]);
        }
      }
      continue;
    }
    if (!cur) continue;
    if (indent <= curIndent) { flush(); continue; }
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(t);
    if (!m) continue;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack.length ? stack[stack.length - 1].obj : cur;
    if (m[2] === '') { parent[m[1]] = {}; stack.push({ indent, obj: parent[m[1]] }); continue; }
    parent[m[1]] = clashYamlScalar(m[2]);
  }
  flush();
  const profiles = [], errors = [];
  for (const e of entries) {
    try { profiles.push(clashEntryToProfile(e)); }
    catch (err) { errors.push((e.name || 'unnamed entry') + ': ' + (err && err.message ? err.message : String(err))); }
  }
  const deduped = dedupeProfiles(profiles); // BUILD 2062 (H-1): same dedup as subscription bodies
  return { profiles: deduped.profiles, errors, duplicates: deduped.duplicates };
}
function clashEntryToProfile(e) {
  const name = String(e.name || '').trim();
  const type = String(e.type || '').trim().toLowerCase();
  const server = String(e.server || '').trim();
  const port = Number(e.port) || 443;
  if (!server) throw new Error('no server');
  const enc = encodeURIComponent;
  const tls = e.tls === true || String(e.tls || '').toLowerCase() === 'true';
  const net = String(e.network || 'tcp').toLowerCase();
  const sni = String(e.servername || e.sni || '');
  const wsPath = String(e['ws-path'] || e['ws-opts'] && e['ws-opts'].path || '');
  const wsHost = (e['ws-headers'] && e['ws-headers'].Host) || (e['ws-headers'] && e['ws-headers'].host) ||
    (e['ws-opts'] && e['ws-opts'].headers && (e['ws-opts'].headers.Host || e['ws-opts'].headers.host)) || '';
  if (type === 'vmess') {
    const j = { v: '2', ps: name, add: server, port: String(port), id: String(e.uuid || ''),
      aid: String(e.alterId != null ? e.alterId : 0), scy: String(e.cipher || 'auto'),
      net, type: String(e.headerType || 'none'), host: wsHost, path: wsPath,
      tls: tls ? 'tls' : '', sni, fp: String(e['client-fingerprint'] || ''), alpn: String(e.alpn || '') };
    if (!j.id) throw new Error('no uuid');
    return parseLink('vmess://' + b64EncodeText(JSON.stringify(j)) + (name ? '#' + enc(name) : ''));
  }
  if (type === 'vless') {
    if (!e.uuid) throw new Error('no uuid');
    const q = new URLSearchParams();
    if (tls) q.set('security', 'tls');
    if (net !== 'tcp') q.set('type', net);
    if (e.flow) q.set('flow', String(e.flow));
    if (sni) q.set('sni', sni);
    if (e['client-fingerprint']) q.set('fp', String(e['client-fingerprint']));
    const ro = e['reality-opts'] || {};
    if (ro['public-key']) q.set('pbk', String(ro['public-key']));
    if (ro['short-id']) q.set('sid', String(ro['short-id']));
    if (wsPath) q.set('path', wsPath);
    if (wsHost) q.set('host', wsHost);
    if (e.headerType) q.set('headerType', String(e.headerType));
    const qs = q.toString();
    return parseLink('vless://' + enc(String(e.uuid)) + '@' + server + ':' + port + (qs ? '?' + qs : '') + (name ? '#' + enc(name) : ''));
  }
  if (type === 'trojan') {
    if (!e.password) throw new Error('no password');
    const q = new URLSearchParams();
    if (tls) q.set('security', 'tls');
    if (net !== 'tcp') q.set('type', net);
    if (sni) q.set('sni', sni);
    if (e['client-fingerprint']) q.set('fp', String(e['client-fingerprint']));
    if (wsPath) q.set('path', wsPath);
    if (wsHost) q.set('host', wsHost);
    const qs = q.toString();
    return parseLink('trojan://' + enc(String(e.password)) + '@' + server + ':' + port + (qs ? '?' + qs : '') + (name ? '#' + enc(name) : ''));
  }
  if (type === 'ss' || type === 'shadowsocks') {
    if (!e.password || !e.cipher) throw new Error('no cipher/password');
    const ui = b64EncodeText(String(e.cipher) + ':' + String(e.password));
    return parseLink('ss://' + ui + '@' + server + ':' + port + (name ? '#' + enc(name) : ''));
  }
  if (type === 'hysteria2' || type === 'hysteria') {
    if (!e.password) throw new Error('no password');
    const q = new URLSearchParams();
    if (sni) q.set('sni', sni);
    if (e.alpn) q.set('alpn', String(e.alpn));
    if (e.obfs) q.set('obfs', String(e.obfs));
    if (e['obfs-password']) q.set('obfs-password', String(e['obfs-password']));
    if (e.up) q.set('up', String(e.up));
    if (e.down) q.set('down', String(e.down));
    if (e['skip-cert-verify']) q.set('insecure', '1');
    const qs = q.toString();
    return parseLink('hy2://' + enc(String(e.password)) + '@' + server + ':' + port + (qs ? '?' + qs : '') + (name ? '#' + enc(name) : ''));
  }
  if (type === 'tuic') {
    if (!e.uuid || !e.password) throw new Error('no uuid/password');
    const q = new URLSearchParams();
    if (sni) q.set('sni', sni);
    if (e.alpn) q.set('alpn', String(e.alpn));
    if (e['congestion-controller'] || e['congestion_control']) q.set('congestion_control', String(e['congestion-controller'] || e['congestion_control']));
    const qs = q.toString();
    return parseLink('tuic://' + enc(String(e.uuid)) + ':' + enc(String(e.password)) + '@' + server + ':' + port + (qs ? '?' + qs : '') + (name ? '#' + enc(name) : ''));
  }
  throw new Error('unsupported Clash type: ' + (type || '(none)'));
}

/* ---------- file imports ---------- */

/* ---------- profile → Xray config ---------- */

function streamSettings(p) {
  const pr = p.params || {};
  const net = pr.network || 'tcp';
  const ss = { network: net };
  const security = p.security || 'none';
  if (security === 'tls') {
    ss.security = 'tls';
    ss.tlsSettings = {
      serverName: pr.sni || p.address, fingerprint: pr.fp || 'chrome',
      allowInsecure: !!pr.allowInsecure,
    };
    if (pr.alpn) ss.tlsSettings.alpn = pr.alpn.split(',').map(s => s.trim()).filter(Boolean);
  } else if (security === 'reality') {
    ss.security = 'reality';
    ss.realitySettings = {
      serverName: pr.sni || '', fingerprint: pr.fp || 'chrome',
      publicKey: pr.publicKey || '', shortId: pr.shortId || '', spiderX: pr.spiderX || '/',
    };
  }
  if (net === 'ws') ss.wsSettings = { path: pr.path || '/', headers: pr.host ? { Host: pr.host } : {} };
  else if (net === 'grpc') ss.grpcSettings = { serviceName: pr.serviceName || '', multiMode: false };
  else if (net === 'xhttp' || net === 'splithttp') { ss.network = 'xhttp'; ss.xhttpSettings = { path: pr.path || '/', host: pr.host || '' }; }
  else if (net === 'quic') {
    /* QUIC (src2 config_builder.dart:230-236): security/key come from
     * the link's security/key parameters, which the parser reads into
     * host/path (parseVless quicSecurity/quicKey). */
    ss.quicSettings = {
      security: pr.quicSecurity || pr.host || 'none',
      key: pr.quicKey || pr.path || '',
      header: { type: pr.headerType || 'none' },
    };
  }
  else if (net === 'kcp') {
    /* BUILD 2062 (O-1): KCP transport (src2 config_builder.dart:219-231,
     * verbatim shape): mtu 1350, tti 50, uplink 12, downlink 100,
     * congestion off, buffers 2/2, header from headerType, seed from
     * the link's seed parameter (or the path, src2's seed carrier). */
    ss.kcpSettings = {
      mtu: 1350, tti: 50, uplinkCapacity: 12, downlinkCapacity: 100,
      congestion: false, readBufferSize: 2, writeBufferSize: 2,
      header: { type: pr.headerType || 'none' },
    };
    const seed = pr.seed || pr.path || '';
    if (seed) ss.kcpSettings.seed = seed;
  }
  else if (net === 'tcp' && pr.headerType === 'http') ss.tcpSettings = { header: { type: 'http' } };
  return ss;
}

function outboundFor(p) {
  const pr = p.params || {};
  const stream = streamSettings(p);
  if (p.protocol === 'vless') {
    return { protocol: 'vless', tag: 'proxy', settings: { vnext: [{
      address: p.address, port: p.port,
      users: [{ id: pr.uuid, encryption: pr.encryption || 'none', flow: pr.flow || '' }],
    }] }, streamSettings: stream };
  }
  if (p.protocol === 'vmess') {
    return { protocol: 'vmess', tag: 'proxy', settings: { vnext: [{
      address: p.address, port: p.port,
      users: [{ id: pr.uuid, alterId: pr.alterId || 0, security: pr.cipher || 'auto' }],
    }] }, streamSettings: stream };
  }
  if (p.protocol === 'trojan') {
    return { protocol: 'trojan', tag: 'proxy', settings: { servers: [{
      address: p.address, port: p.port, password: pr.password, flow: pr.flow || '',
    }] }, streamSettings: stream };
  }
  if (p.protocol === 'ss') {
    return { protocol: 'shadowsocks', tag: 'proxy', settings: { servers: [{
      address: p.address, port: p.port, method: pr.method, password: pr.password,
    }] } };
  }
  if (p.protocol === 'socks') {
    // Plain SOCKS5 server profile. params.username/password carry
    // the relay auth when the relay requires it.
    const server = { address: p.address, port: p.port };
    if (pr.username) server.users = [{ user: pr.username, pass: pr.password || '' }];
    return { protocol: 'socks', tag: 'proxy', settings: { servers: [server] } };
  }
  throw new Error('No Xray outbound for protocol ' + p.protocol);
}

/* DNS presets (canonical settings.dnsPreset / dnsTransport,
 * consumed here). Only resolvers whose endpoints are established
 * public knowledge are baked in: Google (the v2rayNG default) and
 * Cloudflare. The Iranian preset chips on Android (Shecan /
 * Electro / 403 / RadarGame / Begzar) are NOT baked in — their DoH
 * endpoints are not verified anywhere in this tree; use
 * dnsPreset:'custom' + settings.remoteDns for them. */
const DNS_PRESETS = {
  google:     { doh: 'https://dns.google/dns-query',          udp: '8.8.8.8', tcp: '8.8.8.8' },
  cloudflare: { doh: 'https://cloudflare-dns.com/dns-query',  udp: '1.1.1.1', tcp: '1.1.1.1' },
};
/* Resolve the Xray dns.servers list from the canonical settings:
 *   opts.dnsPreset    'google' | 'cloudflare' | 'custom'
 *                     (absent AND no remoteDns = 'google': the
 *                     v2rayNG default, verbatim — BUILD 2060. A
 *                     builder call that forgets the preset still
 *                     emits Google DNS instead of leaving the core
 *                     on the system resolver.)
 *   opts.dnsTransport 'doh' (default) | 'udp' | 'tcp' — for 'udp' /
 *                     'tcp' the server entry is the preset's plain
 *                     resolver IP; for a custom remoteDns URL the
 *                     URL's hostname is used (a DoH URL is not a
 *                     valid plain-DNS address).
 *   opts.localDns     appended as an additional resolver entry
 *                     when provided and different from the remote
 *                     entry (v2rayNG's local-DNS fallback role).
 * Returns the Google default when nothing is configured at all. */
function resolveDnsServers(o) {
  const transport = o.dnsTransport || 'doh';
  let remote = '';
  if (o.dnsPreset && o.dnsPreset !== 'custom' && DNS_PRESETS[o.dnsPreset]) {
    remote = DNS_PRESETS[o.dnsPreset][transport] || DNS_PRESETS[o.dnsPreset].doh;
  } else if (o.remoteDns) {
    remote = String(o.remoteDns);
    if (transport !== 'doh' && /^https?:\/\//i.test(remote)) {
      try { remote = new URL(remote).hostname; } catch { /* keep verbatim */ }
    }
  } else if (!o.dnsPreset) {
    /* BUILD 2060: no preset and no custom resolver — the v2rayNG
     * default (Google), not an empty list. An explicit 'custom'
     * preset with an empty remoteDns keeps the old empty result:
     * the user chose custom and typed nothing. */
    remote = DNS_PRESETS.google[transport] || DNS_PRESETS.google.doh;
  }
  const servers = String(remote || '').split(',').map(s => s.trim()).filter(Boolean);
  const local = String(o.localDns || '').trim();
  if (local && !servers.includes(local)) servers.push(local);
  return servers;
}

/* Complete Xray JSON for a profile: SOCKS inbound on socksPort,
 * the profile outbound tagged "proxy", direct + block. Remote DNS
 * comes from the canonical settings.remoteDns when provided;
 * routingPreset is one of global | bypass-lan | bypass-iran |
 * direct-all (canonical settings.routingPreset); domainStrategy is
 * the canonical settings.domainStrategy.
 *
 * Phase 3 settings consumption (all canonical settings keys; at
 * their defaults the emitted config is structurally identical to
 * the pre-Phase-3 output):
 *   dnsPreset / dnsTransport / localDns — see resolveDnsServers.
 *   listenAddress — SOCKS inbound listen (default '127.0.0.1').
 *   lanSharing    — true → inbound listen '0.0.0.0'.
 *   lanAuth       — {user, pass} (app.js reads the password from
 *                   the secret vault, key 'lanAuthPass'); only with
 *                   lanSharing, the inbound then requires SOCKS
 *                   username/password auth.
 * tunnelMtu is deliberately NOT consumed here: Xray's config has
 * no MTU knob (MTU belongs to the TUN layer). BUILD 2062 (B-1):
 * the TUN layer now HAS a knob — settings.tunnelMtu (0 = Automatic,
 * service default 1400) is forwarded at connect time through
 * controllers.js tun.start opts.mtu → tun-manager → bridge -mtu →
 * tunservice sessionMTU, so the Settings Tunnel MTU row is a
 * working control. See the Phase 3 remainder list. */
/* BUILD 2062 (O-4): custom DNS hosts (src2 dns_hosts.dart — per-host
 * pinning). opts.dnsHosts is an array of {host, addresses} (addresses
 * a string or array of IPs). resolveDnsHosts validates each entry
 * (host must look like a domain, every address a v4/v6 literal) and
 * returns the Xray dns.hosts map, or throws naming the bad entry —
 * a malformed hosts entry fails the build loudly, never silently
 * dropped. Empty/missing → null (no hosts block emitted). */
function resolveDnsHosts(o) {
  const list = (o && Array.isArray(o.dnsHosts)) ? o.dnsHosts : [];
  if (!list.length) return null;
  const hosts = {};
  /* BUILD 2062 (O-4, suite-found): a bare \d{1,3} shape check accepted
   * '999.999.999.999' and bare hex words ('deadbeef', '12345') as IP
   * literals. An IPv4 quad needs every octet 0-255; an IPv6 literal
   * needs a colon and hex/colons only. */
  const isIpLiteral = (a) => {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) return a.split('.').every(o => Number(o) <= 255);
    return a.includes(':') && /^[0-9a-fA-F:]+$/.test(a);
  };
  const hostRe = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
  for (const e of list) {
    const host = String((e && e.host) || '').trim().toLowerCase();
    if (!hostRe.test(host)) throw new Error('Custom DNS host is not a valid domain: ' + JSON.stringify(String((e && e.host) || '')));
    const addrs = Array.isArray(e.addresses) ? e.addresses : (typeof e.addresses === 'string' ? [e.addresses] : (typeof e.ip === 'string' ? [e.ip] : []));
    const clean = addrs.map(a => String(a).trim()).filter(Boolean);
    if (!clean.length) throw new Error('Custom DNS host ' + host + ' has no IP address');
    for (const a of clean) {
      if (!isIpLiteral(a)) throw new Error('Custom DNS host ' + host + ' has an invalid IP: ' + a);
    }
    hosts[host] = clean.length === 1 ? clean[0] : clean;
  }
  return hosts;
}
/* BUILD 2062 (appearance/H-4): the Settings DNS-hosts editor's
 * parser — "host=ip[,ip]; host2=ip" text into the [{host, addresses}]
 * shape resolveDnsHosts validates. Throws naming the bad entry. */
function parseDnsHostsText(text) {
  const entries = String(text || '').split(';').map(x => x.trim()).filter(Boolean);
  const list = [];
  for (const e of entries) {
    const eq = e.indexOf('=');
    if (eq <= 0) throw new Error('Custom DNS hosts: expected host=ip — bad entry: ' + JSON.stringify(e));
    const host = e.slice(0, eq).trim();
    const addrs = e.slice(eq + 1).split(',').map(a => a.trim()).filter(Boolean);
    list.push({ host, addresses: addrs });
  }
  resolveDnsHosts({ dnsHosts: list });
  return list;
}
function buildXrayConfig(profile, opts) {
  const o = opts || {};
  const socksPort = o.socksPort || 10808;
  const lanSharing = o.lanSharing === true;
  const listen = lanSharing ? '0.0.0.0' : (o.listenAddress || '127.0.0.1');
  const socksSettings = { udp: true, auth: 'noauth' };
  if (lanSharing && o.lanAuth && o.lanAuth.user && o.lanAuth.pass) {
    socksSettings.auth = 'password';
    socksSettings.accounts = [{ user: String(o.lanAuth.user), pass: String(o.lanAuth.pass) }];
  }
  const rules = [];
  /* BUILD 2060 — custom routing rules (v2rayNG completeness 3.2;
   * src2 rule_builder_model.dart): user rules are prepended BEFORE the
   * preset rules, in the user's order, so they always win. A malformed
   * rule fails the build loudly with its index — never silently dropped
   * (a dropped rule would route traffic the user meant to steer). */
  const customRules = Array.isArray(o.customRules) ? o.customRules : [];
  customRules.forEach((r, i) => {
    if (!r || typeof r !== 'object' || typeof r.outboundTag !== 'string' || !r.outboundTag) {
      throw new Error('Custom routing rule ' + (i + 1) + ' has no outboundTag');
    }
    rules.push(r);
  });
  /* BUILD 2060 — log level (v2rayNG completeness 9.1): 'warning' is the
   * v2rayNG default; anything outside the allowlist falls back to it
   * rather than emitting a level Xray rejects. */
  /* Traffic accounting (UI-S-B2 task 2). RULING: the canonical
   * settings.trafficAccounting defaults TRUE — it matches
   * v2rayNG/Android behaviour (the Android builder always emits
   * stats + policy system statsOutboundUplink/Downlink), so it is
   * not an Ember-added feature under the DEFAULT-OFF law. When
   * opts.trafficAccounting !== false the config gains stats:{},
   * the policy block, a metrics inbound (dokodemo-door on
   * 127.0.0.1:49201, tag 'metrics', routed to the freedom outbound
   * tagged 'metrics' that Xray's /debug/vars handler rides) and
   * its routing rule FIRST (before the preset rules, so preset
   * catch-alls never swallow it). When false, exactly the
   * pre-B2 shape is emitted. */
  const accounting = o.trafficAccounting !== false;
  if (accounting) rules.push({ type: 'field', inboundTag: ['metrics'], outboundTag: 'metrics' });
  /* BUILD 2062 (appearance/H-4): In-tunnel DNS only — an explicit
   * port-53 → proxy rule ahead of the preset rules, so DNS never
   * leaves the tunnel even on the direct-all preset. Under the
   * global preset the catch-all already proxies it; the rule is the
   * guarantee, not a behaviour change there. */
  if (o.inTunnelDnsOnly) rules.push({ type: 'field', port: '53', outboundTag: 'proxy' });
  const preset = o.routingPreset || 'global';
  if (preset === 'direct-all') {
    rules.push({ type: 'field', network: 'tcp,udp', outboundTag: 'direct' });
  } else {
    if (preset === 'bypass-lan' || preset === 'bypass-iran') {
      rules.push({ type: 'field', ip: ['geoip:private'], outboundTag: 'direct' });
    }
    if (preset === 'bypass-iran') {
      rules.push({ type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' });
      rules.push({ type: 'field', domain: ['geosite:ir'], outboundTag: 'direct' });
    }
    rules.push({ type: 'field', network: 'tcp,udp', outboundTag: 'proxy' });
  }
  /* ByeDPI hop (UI-S-B2 task 8): opts.hop {host, port} points at
   * the local ciadpi SOCKS listener. The profile outbound dials
   * THROUGH a new first outbound tagged 'byedpi-hop' — the exact
   * chaining shape Android's builder emits for its zapret
   * underlay (config_builder.dart _chainThroughUnderlay): the
   * proxy outbound's streamSettings.sockopt.dialerProxy names the
   * hop tag, and the hop is a plain socks outbound. Verified
   * against the decoy core with `run -test` (see the B2 stub
   * test). ss profiles carry no streamSettings today, so one is
   * created holding only the sockopt. */
  const proxyOutbound = outboundFor(profile);
  /* BUILD 2060 — mux (v2rayNG completeness 1.8; src2 config_builder.dart
   * muxPart, ported verbatim): eligible protocols only (vless/vmess/
   * trojan/shadowsocks); the profile's own muxOverride wins ('on' forces,
   * 'off' forbids, '' inherits the global switch). The global switch
   * defaults OFF (opts.mux must be explicitly true); concurrency
   * defaults 8 (src2 xray_models.dart:2552-2553). */
  const muxEligible = ['vless', 'vmess', 'trojan', 'ss'].includes(profile.protocol);
  const muxOverride = (profile.params || {}).muxOverride || '';
  const muxOn = muxEligible && (muxOverride === 'on' || (muxOverride !== 'off' && o.mux === true));
  if (muxOn) {
    const cc = Number(o.muxConcurrency) || 8;
    proxyOutbound.mux = { enabled: true, concurrency: Math.min(32, Math.max(1, Math.floor(cc))) };
  }
  /* BUILD 2060 — fragment (v2rayNG completeness 1.9; src2
   * config_builder.dart:1061-1124 + finalmask shape).
   * SOURCE-VERIFIED CORRECTION (2026-12-10, Qwen second opinion
   * checked against Xray-core docs + src2): stock Xray has NO
   * `fragment` outbound protocol — fragmentation is a mask in
   * `streamSettings.finalmask.tcp` (the freedom outbound's
   * `settings.fragment` field is deprecated in favour of exactly
   * this). The mask's settings keys ARE `lengths`/`delays`
   * (the Finalmask grammar src2 emits — its Android builds run
   * this shape against the same patterniha core family the
   * Windows build ships). The mask is merged into any existing
   * finalmask (dialMode etc.), never assigned over it. The
   * fragment shaping rides on the proxy outbound itself, so the
   * ByeDPI hop chain below is untouched: with a hop set the
   * proxy still dials through it (dialerProxy 'byedpi-hop').
   * Defaults OFF (opts.fragment.enabled must be true); packets
   * 'tlshello', length 100, interval 10 are src2's defaults
   * (xray_models.dart:3313-3315). */
  const frag = o.fragment || {};
  const fragmentOn = frag.enabled === true;
  const outbounds = [proxyOutbound,
    { protocol: 'freedom', tag: 'direct' },
    { protocol: 'blackhole', tag: 'block' }];
  function ensureDialerProxy(outbound, tag) {
    outbound.streamSettings = Object.assign({}, outbound.streamSettings || {},
      { sockopt: Object.assign({}, (outbound.streamSettings || {}).sockopt || {},
        { dialerProxy: tag }) });
  }
  if (fragmentOn) {
    const flen = Number(frag.length) || 100;
    const fint = Number(frag.interval) || 10;
    const lengths = frag.randomGeometry === true
      ? String(Math.max(10, Math.floor(flen / 2))) + '-' + String(flen * 2)
      : String(flen);
    const delays = frag.randomGeometry === true
      ? String(Math.max(1, Math.floor(fint / 2))) + '-' + String(fint * 2)
      : String(fint);
    const fm = Object.assign({}, (proxyOutbound.streamSettings || {}).finalmask || {});
    const tcpMasks = Array.isArray(fm.tcp) ? fm.tcp.slice() : [];
    tcpMasks.push({ type: 'fragment',
      settings: { packets: frag.packets || 'tlshello', lengths, delays } });
    fm.tcp = tcpMasks;
    proxyOutbound.streamSettings = Object.assign({}, proxyOutbound.streamSettings || {}, { finalmask: fm });
  }
  if (o.hop && o.hop.host && o.hop.port) {
    ensureDialerProxy(proxyOutbound, 'byedpi-hop');
    outbounds.unshift({ tag: 'byedpi-hop', protocol: 'socks',
      settings: { servers: [{ address: String(o.hop.host), port: Number(o.hop.port) }] } });
  }
  if (accounting) outbounds.push({ protocol: 'freedom', tag: 'metrics' });
  const logLevel = ['debug', 'info', 'warning', 'error', 'none'].includes(o.logLevel) ? o.logLevel : 'warning';
  const cfg = {
    log: { loglevel: logLevel },
    inbounds: [{
      tag: 'socks-in', listen, port: socksPort, protocol: 'socks',
      settings: socksSettings,
      sniffing: o.sniffing === false
        ? { enabled: false }
        : { enabled: true, destOverride: o.fakeDns ? ['http', 'tls', 'fakedns'] : ['http', 'tls'] },
    }],
    outbounds,
    routing: { domainStrategy: o.domainStrategy || 'IPIfNonMatch', rules },
  };
  if (accounting) {
    cfg.stats = {};
    cfg.policy = {
      levels: { '0': { statsUserUplink: false, statsUserDownlink: false, uplinkOnly: 0, downlinkOnly: 0 } },
      system: { statsInboundUplink: false, statsInboundDownlink: false,
        statsOutboundUplink: true, statsOutboundDownlink: true },
    };
    cfg.metrics = { tag: 'metrics' };
    cfg.inbounds.push({ tag: 'metrics', listen: '127.0.0.1', port: 49201,
      protocol: 'dokodemo-door', settings: { address: '127.0.0.1' } });
  }
  // FakeDNS shape aligned to src2's config_builder.dart (the proven
  // host; scan-2048 G2 lane-block): poolSize 65535, 'fakedns' first in
  // the DNS servers, and 'fakedns' in the sniffing destOverride above.
  if (o.fakeDns) cfg.fakedns = [{ ipPool: '198.18.0.0/15', poolSize: 65535 }];
  const dnsServers = resolveDnsServers(o);
  if (o.fakeDns) dnsServers.unshift('fakedns');
  const dnsHosts = resolveDnsHosts(o); // BUILD 2062 (O-4)
  if (dnsServers.length || dnsHosts) {
    cfg.dns = {};
    if (dnsServers.length) cfg.dns.servers = dnsServers;
    if (dnsHosts) cfg.dns.hosts = dnsHosts;
  }
  return cfg;
}

/* ---------- profile → sing-box config (repair 2042, SINGBOX) ----------
 * The sing-box second core serves the protocols Xray cannot speak:
 * hysteria2, tuic, naive, snell, anytls (Android: src2 singbox_config.dart,
 * whose shapes were validated against sing-box 1.14.4 — the pinned
 * Windows sidecar version, scripts/fetch-windows-sidecars.ps1).
 * Shape: log, one SOCKS inbound (127.0.0.1:20862 by default, or the
 * listenAddress/lanSharing settings exactly as buildXrayConfig
 * honours them), one outbound tagged 'proxy', route.final 'proxy'.
 * DNS mirrors the app's resolution (resolveDnsServers): a DoH URL
 * becomes a sing-box https DNS server, a plain IP a udp one.
 * Every generated shape is re-validated in this workstream against
 * the real 1.14.4 binary (`sing-box check`) — see the stub test. */
const SINGBOX_UTLS_FINGERPRINTS = new Set(['chrome', 'firefox', 'safari', 'ios', 'android', 'edge', '360', 'qq', 'random', 'randomized']);
function singboxTlsBlock(pr, address, defaultAlpn) {
  const tls = { enabled: true, server_name: pr.sni || address };
  const alpn = String(pr.alpn || '').split(',').map(s => s.trim()).filter(Boolean);
  if (alpn.length) tls.alpn = alpn;
  else if (defaultAlpn) tls.alpn = defaultAlpn;
  if (pr.allowInsecure) tls.insecure = true;
  if (pr.disableSni) tls.disable_sni = true;
  return tls;
}
function singboxServerPorts(mport) {
  const out = [];
  for (const raw of String(mport || '').split(',')) {
    const token = raw.trim(); if (!token) continue;
    const parts = token.split(/[-:]/);
    if (parts.length === 1) {
      const n = Number(parts[0]);
      if (Number.isInteger(n) && n >= 1 && n <= 65535) out.push(n + ':' + n);
    } else if (parts.length === 2) {
      const lo = Number(parts[0]), hi = Number(parts[1]);
      if (Number.isInteger(lo) && Number.isInteger(hi) && lo >= 1 && hi <= 65535 && lo <= hi) out.push(lo + ':' + hi);
    }
  }
  return out;
}
function singboxOutboundFor(p) {
  const pr = p.params || {};
  if (!p.address) throw new Error('This ' + p.protocol + ' config has no server.');
  if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) throw new Error('This ' + p.protocol + ' config has no valid server port.');
  const base = { tag: 'proxy', server: p.address, server_port: p.port };
  if (p.protocol === 'hysteria2') {
    if (!pr.password) throw new Error('This Hysteria2 config has no password.');
    const o = Object.assign({ type: 'hysteria2' }, base, { password: pr.password });
    const hops = singboxServerPorts(pr.mport);
    if (hops.length) { o.server_ports = hops; o.hop_interval = '30s'; }
    if (pr.upMbps > 0) o.up_mbps = pr.upMbps;
    if (pr.downMbps > 0) o.down_mbps = pr.downMbps;
    if (pr.obfs) o.obfs = { type: pr.obfs, password: pr.obfsPassword || '' };
    o.tls = singboxTlsBlock(pr, p.address, ['h3']);
    return o;
  }
  if (p.protocol === 'tuic') {
    if (!pr.uuid) throw new Error('This TUIC config has no UUID.');
    const o = Object.assign({ type: 'tuic' }, base, {
      uuid: pr.uuid, congestion_control: pr.congestionControl || 'bbr',
      udp_relay_mode: pr.udpRelayMode || 'native',
    });
    if (pr.password) o.password = pr.password;
    if (pr.zeroRttHandshake) o.zero_rtt_handshake = true;
    if (pr.heartbeat) o.heartbeat = pr.heartbeat;
    if (pr.udpOverStream) o.udp_over_stream = true;
    o.tls = singboxTlsBlock(pr, p.address, ['h3']);
    return o;
  }
  if (p.protocol === 'anytls') {
    if (!pr.password) throw new Error('This AnyTLS config has no password.');
    const o = Object.assign({ type: 'anytls' }, base, { password: pr.password });
    o.tls = singboxTlsBlock(pr, p.address, null);
    const fp = String(pr.fp || '').trim().toLowerCase();
    if (SINGBOX_UTLS_FINGERPRINTS.has(fp)) o.tls.utls = { enabled: true, fingerprint: fp };
    return o;
  }
  if (p.protocol === 'ss') {
    /* BUILD 2060 — ShadowTLS-fronted Shadowsocks (src2 singbox_config.dart
     * build 2126): only a profile whose stored plugin is `shadow-tls`
     * ever reaches this case; anything else is a routing bug, reported
     * like any unservable profile. The SS outbound detours through the
     * shadowtls-out front (built in buildSingboxConfig below). TLS is
     * REQUIRED on the shadowtls outbound, the version is always emitted,
     * and the shape is TCP-only in the core. */
    const st = pr.shadowTls;
    if (!st) throw new Error('This Shadowsocks config has no ShadowTLS plugin.');
    if (!pr.method) throw new Error('This Shadowsocks config has no method.');
    if (!st.host) throw new Error("This ShadowTLS config has no handshake host (the plugin's host= value).");
    if (st.version >= 2 && !st.password) throw new Error("This ShadowTLS config has no password (the plugin's password= value).");
    return Object.assign({ type: 'shadowsocks' }, base,
      { method: pr.method, password: pr.password || '', detour: 'shadowtls-out' });
  }
  if (p.protocol === 'snell') {
    if (!pr.psk) throw new Error('This Snell config has no key (PSK).');
    const o = Object.assign({ type: 'snell' }, base, { psk: pr.psk, version: pr.version || 4 });
    if (pr.obfs) { o.obfs_mode = pr.obfs; if (pr.obfsHost) o.obfs_host = pr.obfsHost; }
    return o;
  }
  if (p.protocol === 'naive') {
    const o = Object.assign({ type: 'naive' }, base);
    if (pr.username) o.username = pr.username;
    if (pr.password) o.password = pr.password;
    if (pr.insecureConcurrency > 0) o.insecure_concurrency = pr.insecureConcurrency;
    if (pr.quic) o.quic = true;
    if (pr.sni && pr.sni !== p.address) o.tls = singboxTlsBlock(pr, p.address, null);
    return o;
  }
  throw new Error(p.protocol + ' is not a sing-box protocol.');
}
/* buildSingboxConfig(profile, settings, opts): settings and opts are
 * both optional bags (opts wins); the recognised keys mirror
 * buildXrayConfig's: socksPort, listenAddress, lanSharing,
 * remoteDns / dnsPreset / dnsTransport / localDns. */
function buildSingboxConfig(profile, settings, opts) {
  const o = Object.assign({}, settings || {}, opts || {});
  const socksPort = o.socksPort || 20862;
  const listen = o.lanSharing === true ? '0.0.0.0' : (o.listenAddress || '127.0.0.1');
  const outbounds = [singboxOutboundFor(profile)];
  /* BUILD 2060 — the ShadowTLS front for a shadow-tls SS profile (src2
   * singbox_config.dart: shadowTlsOutboundTag 'shadowtls-out'; TLS
   * REQUIRED, version always emitted). The front dials the same server
   * the SS outbound names; the SS outbound reaches it via `detour`. */
  const st = (profile.params || {}).shadowTls;
  if (profile.protocol === 'ss' && st) {
    outbounds.push({ type: 'shadowtls', tag: 'shadowtls-out',
      server: profile.address, server_port: profile.port,
      version: st.version || 3, password: st.password || '',
      tls: { enabled: true, server_name: st.host } });
  }
  const cfg = {
    log: { level: 'warn', timestamp: true },
    inbounds: [{ type: 'socks', tag: 'in', listen, listen_port: socksPort }],
    outbounds,
    route: { final: 'proxy' },
  };
  /* BUILD 2062 (M-3): sing-box traffic accounting. The Xray
   * metrics poller reads 127.0.0.1:49201/debug/vars, which
   * sing-box does not serve — sing-box sessions reported no
   * counters ("0 MB" for a live session). sing-box's clash API
   * (experimental.clash_api, official releases are built with
   * the with_clash_api tag) serves a one-shot JSON snapshot on
   * GET /connections — { downloadTotal, uploadTotal, ... } —
   * which the traffic poller reads instead. The API is bound to
   * loopback on 127.0.0.1:49202 (next to Xray's 49201) with a
   * per-session random secret the shell generates at connect
   * (o.clashSecret) — the poller sends it as
   * Authorization: Bearer <secret>, and the loopback-only
   * carve-out in main.js fetchTextNet lets that header through.
   * No secret → no experimental section (throwaway/ping configs
   * never open the API). The secret lives only in the ephemeral
   * singbox-config.json (deleted on stop, B-3) and in renderer
   * memory — never in state.json, never persisted. */
  if (o.clashSecret && typeof o.clashSecret === 'string' && o.clashSecret) {
    cfg.experimental = { clash_api: { external_controller: '127.0.0.1:49202', secret: o.clashSecret } };
  }
  const dnsServers = resolveDnsServers(o);
  if (dnsServers.length) {
    const servers = dnsServers.map((s, i) => {
      if (/^https?:\/\//i.test(s)) {
        try {
          const u = new URL(s);
          return { type: 'https', tag: 'dns-' + i, server: u.hostname, path: u.pathname || '/dns-query' };
        } catch { /* fall through to udp form */ }
      }
      return { type: 'udp', tag: 'dns-' + i, server: s };
    });
    /* sing-box 1.14 refuses an https DNS server whose hostname has
     * no resolver ("missing domain resolver for domain server
     * address" — proven against the real binary): point each https
     * server's domain_resolver at the first plain-udp server (the
     * app's localDns entry, appended by resolveDnsServers), or at
     * a bootstrap udp server when the list carries none. */
    let bootstrap = servers.find(s => s.type === 'udp');
    if (servers.some(s => s.type === 'https') && !bootstrap) {
      bootstrap = { type: 'udp', tag: 'dns-bootstrap', server: '8.8.8.8' };
      servers.push(bootstrap);
    }
    if (bootstrap) for (const s of servers) if (s.type === 'https') s.domain_resolver = bootstrap.tag;
    cfg.dns = { servers };
    /* With a dns block present, 1.14 also requires the outbound's
     * domain server address to name a resolver: route's
     * default_domain_resolver points at the first DNS server. */
    cfg.route.default_domain_resolver = servers[0].tag;
  }
  return cfg;
}

/* ---------- built-in subscriptions (BUILD 2060) ----------
 * DarkPX + Ermao are BAKED INTO the app. The v2059 build shipped zero
 * subscriptions (zero occurrences of these URLs in the shipped artifact)
 * and V2Ray had nothing to connect to; the regression-lock test in
 * electron/tools/v2ray2060-stub-test.cjs fails the build if either entry
 * ever goes missing again, and scripts/check-v2ray-artifact.sh greps the
 * PACKAGED artifact for both URLs. These are the same two lists the
 * standing record updates daily; the approved subs2 sample shows them as
 * the "Built-in · DarkPX" and "Built-in · Ermao" groups. User lists are
 * stored separately (renderer/v2ray-subs.js registry) and can never
 * delete or rename a built-in. */
const BUILTIN_SUBSCRIPTIONS = [
  { id: 'builtin-darkpx', name: 'DarkPX', url: 'https://sub.darkpx.workers.dev/all', builtin: true },
  { id: 'builtin-ermao', name: 'Ermao', url: 'https://www.ermao.net/sub/v2ray/ermao.net', builtin: true },
];
function getBuiltinSubscriptions() {
  return BUILTIN_SUBSCRIPTIONS.map(s => Object.assign({}, s));
}
function isBuiltinSubscription(id) {
  return BUILTIN_SUBSCRIPTIONS.some(s => s.id === id);
}

/* ---------- share-link reconstruction (BUILD 2060, 8.5) ----------
 * Rebuild the exact share link a profile was imported from (or would be
 * shared as). Round-trip rule: buildShareLink(parseLink(link)) parses
 * back to an equal profile (modulo the generated id) — locked by the
 * stub test. Only fields the parsers read are emitted; nothing invented. */
function b64EncodeText(s) {
  const bytes = new TextEncoder().encode(String(s));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function encName(p) { return encodeURIComponent(p.name || (p.protocol + ' ' + p.address)); }
function buildShareLink(p) {
  const pr = p.params || {};
  const q = new URLSearchParams();
  const withQ = (base) => {
    const s = q.toString();
    return base + (s ? '?' + s : '') + '#' + encName(p);
  };
  if (p.protocol === 'vless') {
    if (pr.encryption && pr.encryption !== 'none') q.set('encryption', pr.encryption);
    if (p.security && p.security !== 'none') q.set('security', p.security);
    if (pr.network && pr.network !== 'tcp') q.set('type', pr.network);
    if (pr.flow) q.set('flow', pr.flow);
    if (pr.sni) q.set('sni', pr.sni);
    if (pr.fp) q.set('fp', pr.fp);
    if (pr.publicKey) q.set('pbk', pr.publicKey);
    if (pr.shortId) q.set('sid', pr.shortId);
    if (pr.spiderX) q.set('spx', pr.spiderX);
    if (pr.alpn) q.set('alpn', pr.alpn);
    if (pr.path) q.set('path', pr.path);
    if (pr.host) q.set('host', pr.host);
    if (pr.serviceName) q.set('serviceName', pr.serviceName);
    if (pr.headerType) q.set('headerType', pr.headerType);
    if (pr.allowInsecure) q.set('allowInsecure', '1');
    if (pr.network === 'quic') {
      if (pr.quicSecurity) q.set('security', pr.quicSecurity);
      if (pr.quicKey) q.set('key', pr.quicKey);
    }
    if (pr.network === 'kcp' && pr.seed) q.set('seed', pr.seed); // BUILD 2062 (O-1)
    return withQ('vless://' + encodeURIComponent(pr.uuid || '') + '@' + p.address + ':' + p.port);
  }
  if (p.protocol === 'vmess') {
    const j = { v: '2', ps: p.name || '', add: p.address, port: String(p.port),
      id: pr.uuid || '', aid: String(pr.alterId || 0), scy: pr.cipher || 'auto',
      net: pr.network || 'tcp', type: pr.headerType || 'none', host: pr.host || '',
      path: pr.path || '', tls: p.security || 'none', sni: pr.sni || '',
      fp: pr.fp || '', alpn: pr.alpn || '' };
    return 'vmess://' + b64EncodeText(JSON.stringify(j));
  }
  if (p.protocol === 'trojan') {
    if (p.security) q.set('security', p.security);
    if (pr.network && pr.network !== 'tcp') q.set('type', pr.network);
    if (pr.sni) q.set('sni', pr.sni);
    if (pr.fp) q.set('fp', pr.fp);
    if (pr.alpn) q.set('alpn', pr.alpn);
    if (pr.path) q.set('path', pr.path);
    if (pr.host) q.set('host', pr.host);
    if (pr.serviceName) q.set('serviceName', pr.serviceName);
    if (pr.flow) q.set('flow', pr.flow);
    if (pr.allowInsecure) q.set('allowInsecure', '1');
    return withQ('trojan://' + encodeURIComponent(pr.password || '') + '@' + p.address + ':' + p.port);
  }
  if (p.protocol === 'ss') {
    const base = 'ss://' + b64EncodeText((pr.method || '') + ':' + (pr.password || '')) + '@' + p.address + ':' + p.port;
    if (pr.shadowTls) {
      const st = pr.shadowTls;
      let plugin = 'shadow-tls;host=' + (st.host || '');
      if (st.password) plugin += ';password=' + st.password;
      if (st.version) plugin += ';version=' + st.version;
      q.set('plugin', plugin);
      const s = q.toString();
      return base + '?' + s + '#' + encName(p);
    }
    return base + '#' + encName(p);
  }
  if (p.protocol === 'hysteria2') {
    if (pr.sni) q.set('sni', pr.sni);
    if (pr.alpn) q.set('alpn', pr.alpn);
    if (pr.fp) q.set('fp', pr.fp);
    if (pr.obfs) q.set('obfs', pr.obfs);
    if (pr.obfsPassword) q.set('obfs-password', pr.obfsPassword);
    if (pr.mport) q.set('mport', pr.mport);
    if (pr.upMbps) q.set('up', String(pr.upMbps));
    if (pr.downMbps) q.set('down', String(pr.downMbps));
    if (pr.allowInsecure) q.set('insecure', '1');
    return withQ('hysteria2://' + encodeURIComponent(pr.password || '') + '@' + p.address + ':' + p.port);
  }
  if (p.protocol === 'tuic') {
    if (pr.congestionControl) q.set('congestion_control', pr.congestionControl);
    if (pr.udpRelayMode) q.set('udp_relay_mode', pr.udpRelayMode);
    if (pr.sni) q.set('sni', pr.sni);
    if (pr.alpn) q.set('alpn', pr.alpn);
    if (pr.zeroRttHandshake) q.set('zero_rtt_handshake', 'true');
    if (pr.heartbeat) q.set('heartbeat', pr.heartbeat);
    if (pr.udpOverStream) q.set('udp_over_stream', 'true');
    if (pr.disableSni) q.set('disable_sni', 'true');
    if (pr.allowInsecure) q.set('allow_insecure', 'true');
    const user = encodeURIComponent(pr.uuid || '') + (pr.password ? ':' + encodeURIComponent(pr.password) : '');
    return withQ('tuic://' + user + '@' + p.address + ':' + p.port);
  }
  if (p.protocol === 'naive') {
    const user = (pr.username ? encodeURIComponent(pr.username) : '') + (pr.password ? ':' + encodeURIComponent(pr.password) : '');
    return 'naive+https://' + user + '@' + p.address + ':' + p.port + '#' + encName(p);
  }
  if (p.protocol === 'snell') {
    q.set('version', String(pr.version || 4));
    if (pr.obfs) q.set('obfs', pr.obfs);
    if (pr.obfsHost) q.set('obfs-host', pr.obfsHost);
    return withQ('snell://' + encodeURIComponent(pr.psk || '') + '@' + p.address + ':' + p.port);
  }
  if (p.protocol === 'anytls') {
    if (pr.sni) q.set('sni', pr.sni);
    if (pr.alpn) q.set('alpn', pr.alpn);
    if (pr.fp) q.set('fp', pr.fp);
    if (pr.allowInsecure) q.set('insecure', '1');
    return withQ('anytls://' + encodeURIComponent(pr.password || '') + '@' + p.address + ':' + p.port);
  }
  throw new Error('No share link for protocol ' + p.protocol);
}

/* ---------- raw Xray JSON config import (BUILD 2060, 8.3) ----------
 * Import a raw Xray JSON config file: take the first usable outbound
 * (vless/vmess/trojan/shadowsocks/socks — anything else is not a
 * single-server profile) and return a profile for it, keeping the
 * original text on `configText` for inspection. Stream settings are
 * read the same way streamSettings() writes them, so an exported
 * buildXrayConfig round-trips. Anything unusable throws with the
 * reason — never a half profile. */
function parseConfigJson(text) {
  let j;
  try { j = JSON.parse(String(text || '')); } catch { throw new Error('Not a valid JSON config'); }
  const outbounds = Array.isArray(j.outbounds) ? j.outbounds : [];
  const usable = outbounds.find(o => o && ['vless', 'vmess', 'trojan', 'shadowsocks', 'socks'].includes(o.protocol) && o.settings);
  if (!usable) throw new Error('No usable server outbound in this config (vless/vmess/trojan/shadowsocks/socks)');
  const ss = usable.streamSettings || {};
  const stream = {
    network: ss.network || 'tcp',
    sni: (ss.tlsSettings || {}).serverName || (ss.realitySettings || {}).serverName || '',
    fp: (ss.tlsSettings || {}).fingerprint || (ss.realitySettings || {}).fingerprint || '',
    alpn: Array.isArray((ss.tlsSettings || {}).alpn) ? ss.tlsSettings.alpn.join(',') : '',
    path: (ss.wsSettings || {}).path || (ss.xhttpSettings || {}).path || (ss.quicSettings || {}).key || '',
    host: ((ss.wsSettings || {}).headers || {}).Host || (ss.xhttpSettings || {}).host || (ss.quicSettings || {}).security || '',
    serviceName: (ss.grpcSettings || {}).serviceName || '',
    headerType: (ss.tcpSettings || {}).header && ss.tcpSettings.header.type === 'http' ? 'http'
      : (ss.quicSettings || {}).header && ss.quicSettings.header.type
      || (ss.kcpSettings || {}).header && ss.kcpSettings.header.type || '',
    seed: (ss.kcpSettings || {}).seed || '', // BUILD 2062 (O-1): KCP readback
    allowInsecure: !!((ss.tlsSettings || {}).allowInsecure),
    publicKey: (ss.realitySettings || {}).publicKey || '',
    shortId: (ss.realitySettings || {}).shortId || '',
    spiderX: (ss.realitySettings || {}).spiderX || '',
    quicSecurity: (ss.quicSettings || {}).security || '',
    quicKey: (ss.quicSettings || {}).key || '',
  };
  const security = ss.security || 'none';
  const tag = usable.tag || '';
  const base = { engine: 'v2ray', name: tag || ('Imported ' + usable.protocol), security,
    params: Object.assign({ network: stream.network }, stream) };
  if (usable.protocol === 'vless') {
    const v = (usable.settings.vnext || [])[0] || {};
    const u = (v.users || [])[0] || {};
    if (!v.address || !u.id) throw new Error('VLESS outbound has no server or UUID');
    return normalizeProfile(Object.assign(base, { id: newId(), protocol: 'vless',
      address: v.address, port: v.port || 443,
      params: Object.assign(base.params, { uuid: u.id, encryption: u.encryption || 'none', flow: u.flow || '' }),
      configText: String(text || '') }));
  }
  if (usable.protocol === 'vmess') {
    const v = (usable.settings.vnext || [])[0] || {};
    const u = (v.users || [])[0] || {};
    if (!v.address || !u.id) throw new Error('VMess outbound has no server or UUID');
    return normalizeProfile(Object.assign(base, { id: newId(), protocol: 'vmess',
      address: v.address, port: v.port || 443,
      params: Object.assign(base.params, { uuid: u.id, alterId: u.alterId || 0, cipher: u.security || 'auto' }),
      configText: String(text || '') }));
  }
  if (usable.protocol === 'trojan') {
    const s = (usable.settings.servers || [])[0] || {};
    if (!s.address || !s.password) throw new Error('Trojan outbound has no server or password');
    return normalizeProfile(Object.assign(base, { id: newId(), protocol: 'trojan',
      address: s.address, port: s.port || 443,
      params: Object.assign(base.params, { password: s.password, flow: s.flow || '' }),
      configText: String(text || '') }));
  }
  if (usable.protocol === 'shadowsocks') {
    const s = (usable.settings.servers || [])[0] || {};
    if (!s.address || !s.method) throw new Error('Shadowsocks outbound has no server or method');
    return normalizeProfile(Object.assign(base, { id: newId(), protocol: 'ss',
      address: s.address, port: s.port || 443,
      params: Object.assign(base.params, { method: s.method, password: s.password || '' }),
      configText: String(text || '') }));
  }
  const s = (usable.settings.servers || [])[0] || {};
  if (!s.address) throw new Error('SOCKS outbound has no server');
  return normalizeProfile(Object.assign(base, { id: newId(), protocol: 'socks',
    address: s.address, port: s.port || 1080,
    params: Object.assign(base.params, {
      username: (s.users || [])[0] ? s.users[0].user : '', password: (s.users || [])[0] ? s.users[0].pass : '' }),
    configText: String(text || '') }));
}

/* parseMetricsVars(text) → { upBytes, downBytes } | null (BUILD 2060).
 * Xray's /debug/vars serves JSON whose "stats" object carries keys of
 * the form "outbound>>>proxy>>>traffic>>>uplink" / "...>>>downlink".
 * Sum every matching key. Returns null when the text is not that shape
 * — the caller reports "stats unavailable", never a guessed zero.
 * Mirrors host/v2ray-manager.js parseMetricsVars (same shape, both
 * sides); the stub test locks the two against the same fixture. */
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

window.EmberProfiles = { parseLink, parseSubscriptionBody, parseClashYaml, dedupeProfiles, buildXrayConfig, buildSingboxConfig, b64DecodeText, normalizeProfile, resolveDnsServers, resolveDnsHosts, parseDnsHostsText, DNS_PRESETS, BUILTIN_SUBSCRIPTIONS, getBuiltinSubscriptions, isBuiltinSubscription, buildShareLink, parseConfigJson, parseShadowTlsPlugin, parseMetricsVars, splitProfileSecrets, mergeProfileSecrets, profileSecretsOf, CREDENTIAL_PARAM_KEYS, CREDENTIAL_TOP_KEYS };
