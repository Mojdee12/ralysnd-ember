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
 *     import (v2rayNG completeness items 8.3/8.5). BUILD 2064 (M-1):
 *     raw JSON imports VERBATIM as custom / custom-outbound profiles
 *     (PattNG CUSTOM shape) — never reduced to a first outbound.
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


/* BUILD 2063 (C-5): the PattNG FmtBase.getItemFormQuery field set —
 * every transport/security field a share link can carry, read once
 * for every protocol instead of per-parser subsets that dropped
 * them. Query names are PattNG's verbatim: mode (grpc multi /
 * xhttp mode), extra (xhttp), authority, fm (per-profile
 * finalmask JSON), dialMode, tut (tcpUserTimeout), ech
 * (echConfigList), echOutbound, vcn (verifyPeerCertByName), pcs
 * (pinnedPeerCertSha256), pqv (mldsa65Verify), cs (cipherSuites),
 * cp (curvePreferences), esr (enableSessionResumption), mtu/tti
 * (KCP). fm/extra/echOutbound are stored as parsed OBJECTS when
 * they are valid JSON objects (the builder emits objects; a raw
 * string is kept verbatim and the builder parses or fails loudly
 * — never silently dropped). */
function parseJsonObjectField(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'object') return v;
  try { const j = JSON.parse(String(v)); return (j && typeof j === 'object') ? j : String(v); }
  catch { return String(v); }
}
function streamParamsFromQuery(q) {
  q = q || {};
  return {
    mode: q.mode || '', authority: q.authority || '',
    xhttpMode: q.mode || '', xhttpExtra: parseJsonObjectField(q.extra || ''),
    finalMask: parseJsonObjectField(q.fm || q.finalmask || q.finalMask || ''),
    dialMode: q.dialMode || '',
    tcpUserTimeout: Number(q.tut) > 0 ? Number(q.tut) : 0,
    echConfigList: q.ech || '', echOutbound: parseJsonObjectField(q.echOutbound || ''),
    verifyPeerCertByName: q.vcn || '', pinnedPeerCertSha256: q.pcs || '',
    mldsa65Verify: q.pqv || '', cipherSuites: q.cs || '',
    curvePreferences: q.cp || '', enableSessionResumption: q.esr === '1',
    kcpMtu: Number(q.mtu) > 0 ? Number(q.mtu) : 0,
    kcpTti: Number(q.tti) > 0 ? Number(q.tti) : 0,
  };
}
/* The inverse: write the C-5 fields back into a share-link query
 * (PattNG FmtBase.getQueryDic names), only when set. */
function streamParamsToQuery(pr, q) {
  const put = (k, v) => { if (v !== '' && v != null && v !== false && v !== 0) q.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v)); };
  put('authority', pr.authority); put('ech', pr.echConfigList);
  put('echOutbound', pr.echOutbound); put('vcn', pr.verifyPeerCertByName);
  put('pcs', pr.pinnedPeerCertSha256); put('pqv', pr.mldsa65Verify);
  put('cs', pr.cipherSuites); put('cp', pr.curvePreferences);
  if (pr.enableSessionResumption) q.set('esr', '1');
  put('fm', pr.finalMask); put('dialMode', pr.dialMode);
  put('tut', pr.tcpUserTimeout); put('mtu', pr.kcpMtu); put('tti', pr.kcpTti);
  if (pr.network === 'grpc') put('mode', pr.mode);
  if (pr.network === 'xhttp' || pr.network === 'splithttp') { put('mode', pr.xhttpMode || pr.mode); put('extra', pr.xhttpExtra); }
}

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
      ...streamParamsFromQuery(q), // BUILD 2063 (C-5)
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
      /* BUILD 2063 (C-5): PattNG VmessFmt field set — grpc carries
       * mode in type, serviceName in path, authority in host; KCP
       * seed in path; cs/cp/esr/vcn/pcs/dialMode/tut verbatim. */
      serviceName: (j.net === 'grpc') ? (j.path || '') : (j.serviceName || ''),
      mode: (j.net === 'grpc') ? (j.type || '') : (j.mode || ''),
      authority: (j.net === 'grpc') ? (j.host || '') : (j.authority || ''),
      seed: (j.net === 'kcp') ? (j.path || '') : (j.seed || ''),
      cipherSuites: j.cs || '', curvePreferences: j.cp || '',
      enableSessionResumption: j.esr === '1',
      verifyPeerCertByName: j.vcn || '', pinnedPeerCertSha256: j.pcs || '',
      echConfigList: j.ech || '', mldsa65Verify: j.pqv || '',
      dialMode: j.dialMode || '', tcpUserTimeout: Number(j.tut) > 0 ? Number(j.tut) : 0,
      xhttpMode: j.mode || '', xhttpExtra: parseJsonObjectField(j.extra || ''),
      finalMask: parseJsonObjectField(j.fm || ''),
      allowInsecure: j.insecure === '1',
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
      serviceName: q.serviceName || '', flow: q.flow || '', headerType: q.headerType || '',
      seed: q.seed || '',
      allowInsecure: q.allowInsecure === '1' || q.insecure === '1',
      ...streamParamsFromQuery(q), // BUILD 2063 (C-5)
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
/* BUILD 2064 (L-3): Hysteria v1 (hysteria://) via sing-box.
 * Link shape (v2rayN/Hiddify): auth as userinfo or ?auth=,
 * peer/sni, insecure, upmbps/downmbps (up/down aliases), obfs
 * (the obfuscation string itself — a credential, vault-split),
 * protocol udp|wechat-video|faketcp, alpn. Auth may be empty
 * (a server without auth); everything else validates by name. */
const HYSTERIA_PROTOCOLS = ['udp', 'wechat-video', 'faketcp'];
function hysteriaMbps(v, label) {
  if (v == null || v === '') return 0;
  const n = Number(String(v).replace(/\s*mbps$/i, ''));
  if (!Number.isFinite(n) || n < 0) throw new Error('Hysteria link has an invalid ' + label + ' value');
  /* BUILD 2064 fix F2 (adversarial L-c): upmbps=0.5 used to
   * floor to 0 and the builder then refused "needs up/down"
   * though the link carried a value. The core's up_mbps is an
   * integer, so a sub-1 value refuses HERE, by name, at parse
   * instead of vanishing. */
  if (n > 0 && n < 1) {
    throw new Error('Hysteria link ' + label + ' must be at least 1 Mbps (got ' + n + ')');
  }
  return Math.floor(n);
}
/* BUILD 2064 fix F2 (adversarial L-c): recv_window=-5 was
 * stored and re-shared though the builder ignores it and the
 * editor rejects it. Negative / non-integer / non-numeric
 * windows refuse at parse, by name. */
function hysteriaWindow(v, label) {
  if (v == null || v === '') return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error('Hysteria link has an invalid ' + label + ' value (must be a non-negative integer)');
  }
  return n;
}
function parseHysteria(u) {
  const q = Object.fromEntries(u.searchParams.entries());
  const p = singboxBase(u, 'hysteria', 443);
  const hyProtocol = String(q.protocol || 'udp').toLowerCase();
  if (!HYSTERIA_PROTOCOLS.includes(hyProtocol)) {
    throw new Error('Hysteria link protocol must be udp, wechat-video or faketcp (got "' + hyProtocol + '")');
  }
  p.security = 'tls';
  p.params = {
    auth: credOf(u) || q.auth || q['auth-str'] || '',
    sni: q.peer || q.sni || '', alpn: (q.alpn || '').replace(/\\,/g, ','),
    upMbps: hysteriaMbps(q.upmbps != null ? q.upmbps : q.up, 'upmbps'),
    downMbps: hysteriaMbps(q.downmbps != null ? q.downmbps : q.down, 'downmbps'),
    obfs: q.obfs || '', hyProtocol,
    recvWindowConn: hysteriaWindow(q.recv_window_conn != null ? q.recv_window_conn : q['recv-window-conn'], 'recv_window_conn'),
    recvWindow: hysteriaWindow(q.recv_window != null ? q.recv_window : q['recv-window'], 'recv_window'),
    disableMtuDiscovery: truthyQ(q.disable_mtu_discovery ?? q['disable-mtu-discovery']),
    allowInsecure: truthyQ(q.insecure) || truthyQ(q.allowInsecure) || truthyQ(q['skip-cert-verify']),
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
  let ssQuery = {};
  if (qIdx >= 0) {
    try {
      const qp = new URLSearchParams(rest.slice(qIdx + 1));
      ssQuery = Object.fromEntries(qp.entries()); // BUILD 2063 (C-5)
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
  /* BUILD 2063 (C-5): Shadowsocks carries its stream settings like
   * every other protocol (PattNG toOutboundShadowsocks runs
   * populateTransportSettings + populateTlsSettings). Transport /
   * security come from the link query (type/security/sni/host/
   * path/...); the SIP002 obfs=http plugin maps to tcp+http header
   * (PattNG ShadowsocksFmt.parseSip002). */
  let ssNet = ssQuery.type || 'tcp', ssHeader = ssQuery.headerType || '';
  let ssHost = ssQuery.host || '', ssPath = ssQuery.path || '';
  if (ssQuery.plugin && ssQuery.plugin.includes('obfs=http')) {
    const pairs = {};
    for (const pair of ssQuery.plugin.split(';')) {
      const i = pair.indexOf('=');
      if (i > 0) pairs[pair.slice(0, i)] = pair.slice(i + 1);
    }
    ssNet = 'tcp'; ssHeader = 'http';
    ssHost = pairs['obfs-host'] || ssHost; ssPath = pairs.path || ssPath;
  }
  return {
    protocol: 'ss', engine: shadowTls ? 'singbox' : 'v2ray', address: host, port,
    security: ssQuery.security || 'none',
    name: name || ('Shadowsocks ' + host),
    params: { method, password, shadowTls, network: ssNet, headerType: ssHeader,
      host: ssHost, path: ssPath, sni: ssQuery.sni || '', fp: ssQuery.fp || '',
      alpn: ssQuery.alpn || '', serviceName: ssQuery.serviceName || '',
      seed: ssQuery.seed || '', publicKey: ssQuery.pbk || '', shortId: ssQuery.sid || '',
      spiderX: ssQuery.spx || '',
      allowInsecure: ssQuery.allowInsecure === '1' || ssQuery.insecure === '1',
      ...streamParamsFromQuery(ssQuery) },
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
 * preshared/obfs-password/*key except publicKey/auth/credential,
 * plus BUILD 2064 L-6 passphrase/pwd/pin/otp/username/user/
 * login/clientid/sid/spx and FV-4 counter/variant spellings)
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
/* BUILD 2064 (L-3): 'auth' is Hysteria v1's credential; its
 * 'obfs' string is credential-segment generic (collectExtra-
 * Secrets) — both vault-split, proven by sentinel. (Hysteria2's
 * obfs type name vaults+restores losslessly by the same rule.) */
const CREDENTIAL_PARAM_KEYS = ['uuid', 'password', 'psk', 'obfsPassword', 'quicKey', 'auth',
  'seed', 'username', 'path', 'serviceName', 'shortId', 'spiderX'];
const CREDENTIAL_TOP_KEYS = ['link', 'configText', 'confText'];
/* BUILD 2063 fix (H-R1/L-R1): credential-class is decided by
 * name SEGMENTS (camelCase / snake_case split), not a suffix
 * regex — `session`, `bearer`, `cookie`, `signature`,
 * `authValue`, `passwordHash`, `private_key_id` are credential
 * names wherever the segment sits, while `monkey`/`authority`
 * are not. Nested `path`/`serviceName` count too (a secret
 * path inside xhttpExtra is the same secret as top-level).
 * `publicKey` stays public; `enableSessionResumption` is a
 * boolean feature flag, not a session credential. */
const CREDENTIAL_SEGMENTS = new Set(['password', 'passwd', 'psk', 'uuid',
  'secret', 'token', 'seed', 'private', 'preshared', 'credential',
  'credentials', 'auth', 'authorization', 'apikey', 'obfs', 'plugin',
  'session', 'bearer', 'cookie', 'signature', 'key', 'path', 'servicename',
  /* BUILD 2064 (L-6): residuals a future parser field could use —
   * passphrase/pwd/pin/otp/username/user/login/clientid/sid/spx
   * persisted in the public half. Over-vaulting is lossless
   * (merge restores byte-for-byte); segment matching keeps
   * pinnedPeerCertSha256 (pinned != pin), publicKey and
   * enableSessionResumption public. `id` alone stays public
   * (the profile id is a public identifier, not a credential). */
  'passphrase', 'pwd', 'pin', 'otp', 'username', 'user', 'login',
  'clientid', 'sid', 'spx']);
function isCredentialKeyName(k) {
  const name = String(k || '');
  if (name === 'publicKey' || name === 'enableSessionResumption') return false;
  /* BUILD 2063 fix3 (RR2-4): digit-suffixed credential names
   * (password1, apikey2, token2, session2) are the same
   * credential with a counter — strip trailing digits per
   * segment before matching (monkey1/authority2 stay public:
   * their stripped forms are still not credential segments). */
  const segs = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/).filter(Boolean)
    /* BUILD 2064 (FV-4): digit+letter suffixes too — password1a
     * is the same credential with a counter+variant; stripping
     * \d+[a-z]?$ leaves monkey1a/authority2a public. */
    .map(x => x.toLowerCase().replace(/\d+[a-z]*$/, '')); // F2 L-a: token2fa/password1ab/auth2fa
  /* preSharedKey segments to pre/shared/key — `key` catches it;
   * apiKey -> api/key likewise. */
  if (segs.some(seg => CREDENTIAL_SEGMENTS.has(seg))) return true;
  /* BUILD 2063 fix2 (RR-6): lowercase CONCATENATED credential
   * names carry no segment boundary — accesstoken / authvalue /
   * sessionid / bearertoken / clientsecret persisted verbatim.
   * Match the concatenated forms (and token/secret/password
   * suffixes) on the separator-stripped lowercase name, without
   * substring-matching `key`/`auth` alone (monkey/authority
   * stay public, L-R1). */
  const flat = name.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/\d+[a-z]*$/, ''); // RR2-4/FV-4/F2 L-a: apikey2/password1ab -> apikey/password
  if (['accesstoken', 'refreshtoken', 'idtoken', 'authtoken',
    'bearertoken', 'sessionid', 'sessiontoken', 'sessionkey',
    'clientsecret', 'appsecret', 'authvalue', 'authcode',
    'authkey', 'privatekey', 'presharedkey', 'secretkey',
    'apikey', 'accesskey', 'sharedsecret',
    /* BUILD 2064 (L-6): client_id/client-id segment to
     * client+id, so the flat form is the match. */
    'clientid'].includes(flat)) return true;
  /* BUILD 2064 fix F2 (adversarial L-a): serviceNameValue — the
   * credential field with a Value suffix. Narrow on purpose:
   * serviceNameLabel and friends stay public. */
  if (/^servicename(value|secret|token)$/.test(flat)) return true;
  return /(token|secret|password|passwd|passphrase)$/.test(flat) && flat.length > 6;
}
/* BUILD 2063 fix2 (RR-6): a display name/group must never carry
 * a credential token, schemed or not. `vless:SENT@host`,
 * `token=SENT`, `user:pass@host`, a bare JWT — all are the
 * L-R2 leak without `://`. Returns the host when one is
 * recoverable, else the fallback; clean names pass through. */
function safeDisplayName(value, fallback) {
  const n = String(value == null ? '' : value).trim();
  if (!n) return fallback;
  /* BUILD 2063 fix3 (RR2-4): colon form and the Bearer scheme
   * are the same leak as token=… — `token: SENTINEL`,
   * `Authorization: Bearer SENTINEL` and a bare
   * `Bearer SENTINEL` name/group persisted verbatim. */
  /* BUILD 2064 (FV-4/L-6): parenthesised/bracketed and
   * hyphen-prefixed assignments are the same leak —
   * `DE (token: X)`, `x-token: X` persisted verbatim; the
   * L-6 names (passphrase/pwd/pin/otp/username/user/login/
   * client-id/sid/spx) count in display names too. Clean
   * names (`DE Frankfurt 1`, `tokenizer node`) still pass:
   * the name must be followed by [:=]. */
  /* BUILD 2064 fix F2 (adversarial L-a): glued prefixes
   * (mytoken: X), digit suffixes (password123: X) and quoted
   * names ('token': X) are the same leak. The optional glued
   * prefix is lowercase letters only and the credential word
   * must still be followed by digits/quote + [:=], so
   * `tokenizer node` and `authentic node: DE` stay clean. */
  const credAssign = /(?:^|[\s?&;,(\['"-])[a-z]*?(?:access[_-]?token|refresh[_-]?token|id[_-]?token|authorization|auth|token|password|passwd|passphrase|pwd|pin|otp|username|user|login|client[_-]?id|sid|spx|secret|uuid|psk|api[_-]?key|credential|session|bearer)\d*[a-z]{0,2}['"]?\s*[:=]/i;
  const bearerScheme = /\bbearer\s+\S{4,}/i;
  const jwt = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/;
  if (/:\/\//.test(n)) {
    try { return new URL(n).hostname || fallback; } catch { return fallback; }
  }
  if (credAssign.test(n) || bearerScheme.test(n) || jwt.test(n)) return fallback;
  /* scheme:secret@host or user:pass@host (no //): keep host. */
  const at = n.lastIndexOf('@');
  if (at > 0 && n.slice(0, at).includes(':')) {
    const host = n.slice(at + 1).split(/[\s/?#]/)[0].replace(/:\d+$/, '');
    return /^[A-Za-z0-9.-]+$/.test(host) ? host : fallback;
  }
  return n;
}
/* BUILD 2063 fix (H-R1/S-2): opaque fields are vaulted
 * WHOLESALE — string or object, any nesting. A raw-string
 * finalMask/headers (invalid JSON kept verbatim by the link
 * parser), a nested xhttpExtra.path, and headers nested in
 * objects/arrays all leaked under key-by-key scrubbing; the
 * whole value is credential-bearing, so the whole value goes
 * to the vault and merge restores it byte-for-byte. */
const OPAQUE_PARAM_KEYS = ['finalMask', 'xhttpExtra', 'echOutbound', 'headers'];
/* BUILD 2063 fix3 (RR2-4): a header BAG is opaque whatever
 * the parser called it — params.httpHeaders:{'X-Custom':…}
 * persisted in the public half because only the exact name
 * 'headers' was wholesale-vaulted. Any key whose flattened
 * name ends in header/headers (httpHeaders, requestHeaders,
 * wsHeaders, extra_headers) vaults wholesale at any depth;
 * merge restores it byte-for-byte, so nothing is lost. */
function isOpaqueParamKey(k) {
  if (OPAQUE_PARAM_KEYS.includes(k)) return true;
  /* BUILD 2064 (FV-4): counter/variant spellings of a header
   * bag — headers2, httpHeaderz — vault wholesale like
   * headers; a single trailing counter/variant char only, so
   * headerCount/headersList stay public. */
  const flat = String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    .replace(/\d+[a-z]*$/, ''); // F2 L-a: headers12ab -> headers
  /* F2 L-a: headerBag/headerMap — a header bag under a bag/map
   * name. headerCount/headersList stay public (count/list of
   * names, not values). */
  if (/headers?(bag|map)$/.test(flat)) return true;
  return /headers?[a-z]?$/.test(flat) && /headers?/.test(flat);
}
function isOpaqueValue(v) {
  if (typeof v === 'string') return v !== '';
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === 'object') return Object.keys(v).length > 0;
  return v != null && typeof v !== 'undefined';
}
/* BUILD 2063 fix (M-R1): prototype-pollution segments never
 * collect, scrub-persist, or merge. */
const DANGEROUS_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
function isDangerousSegment(k) { return DANGEROUS_SEGMENTS.has(String(k)); }
function isSecretValue(v) {
  return (typeof v === 'string' && v !== '') || typeof v === 'number' || typeof v === 'boolean';
}
/* Collect generic credential-class fields from a params object
 * (recursing into nested maps like shadowTls / future opts maps),
 * skipping the explicit keys already handled flat. Returns a
 * dotted-path → value map. */
/* Path encoding is a JSON array of segments (M-R3): a dotted
 * header/param name ('X.Custom') round-trips as ONE segment
 * instead of corrupting into nested objects. Merge still
 * reads the legacy dotted form from old vault entries. */
function collectExtraSecrets(obj, prefix, out) {
  if (!obj || typeof obj !== 'object') return out;
  for (const k of Object.keys(obj)) {
    if (isDangerousSegment(k)) continue;
    const v = obj[k];
    const segPath = prefix.concat([Array.isArray(obj) ? Number(k) : k]);
    /* BUILD 2063 fix2 (RR-6): opaque keys are wholesale at ANY
     * depth — params.opts.headers:[{name,value}] persisted
     * because only top-level params.headers was vaulted. The
     * whole subtree rides extra at its path; merge restores it. */
    if (isOpaqueParamKey(k) && isOpaqueValue(v)) {
      out[JSON.stringify(segPath)] = v;
      continue;
    }
    if (v && typeof v === 'object') { collectExtraSecrets(v, segPath, out); continue; }
    if (isCredentialKeyName(k) && isSecretValue(v)) out[JSON.stringify(segPath)] = v;
  }
  return out;
}
function scrubExtraSecrets(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? obj.slice() : {};
  for (const k of Object.keys(obj)) {
    if (isDangerousSegment(k)) continue;
    const v = obj[k];
    if (isOpaqueParamKey(k) && isOpaqueValue(v)) continue; // RR-6/RR2-4: any depth, any header-bag name
    if (v && typeof v === 'object') { out[k] = scrubExtraSecrets(v); continue; }
    if (isCredentialKeyName(k)) continue;
    out[k] = v;
  }
  return out;
}
function profileSecretsOf(p) {
  if (!p || typeof p !== 'object') return {};
  const pr = (p.params && typeof p.params === 'object') ? p.params : {};
  const secrets = {};
  /* M-R2: numeric/boolean credentials (raw-JSON import) are
   * captured too — scrubbing without capturing destroyed them. */
  for (const k of CREDENTIAL_PARAM_KEYS) {
    if (isSecretValue(pr[k])) secrets[k] = pr[k];
  }
  if (pr.shadowTls && typeof pr.shadowTls === 'object' && isSecretValue(pr.shadowTls.password)) {
    secrets.shadowTlsPassword = pr.shadowTls.password;
  }
  for (const k of CREDENTIAL_TOP_KEYS) {
    if (isSecretValue(p[k])) secrets[k] = p[k];
  }
  for (const k of OPAQUE_PARAM_KEYS) {
    if (isOpaqueValue(pr[k])) secrets[k] = pr[k];
  }
  /* Generic remainder: credential-named fields the explicit list
   * does not name (future parsers, nested opts maps). Explicit
   * flat keys and shadowTls.password are already captured above,
   * so they are not duplicated into extra. */
  const extraParams = collectExtraSecrets(pr, [], {});
  for (const k of CREDENTIAL_PARAM_KEYS.concat(OPAQUE_PARAM_KEYS)) {
    delete extraParams[JSON.stringify([k])];
  }
  delete extraParams[JSON.stringify(['shadowTls', 'password'])];
  /* Opaque subtrees are vaulted wholesale above; their nested
   * credential leaves must not duplicate into extra. */
  for (const key of Object.keys(extraParams)) {
    try {
      const segs = JSON.parse(key);
      if (Array.isArray(segs) && OPAQUE_PARAM_KEYS.includes(segs[0])) delete extraParams[key];
    } catch { /* legacy shape cannot occur from collect */ }
  }
  const extraTop = {};
  for (const k of Object.keys(p)) {
    if (k === 'params' || k === 'credRef' || CREDENTIAL_TOP_KEYS.includes(k)) continue;
    if (isDangerousSegment(k)) continue;
    if (isOpaqueParamKey(k) && isOpaqueValue(p[k])) {
      extraTop[JSON.stringify([k])] = p[k]; // RR-6: opaque at top level too
    } else if (p[k] && typeof p[k] === 'object') {
      /* RR-6 sibling: a nested top-level bag (opts.headers,
       * meta.accesstoken) collects by path like params does. */
      collectExtraSecrets(p[k], [k], extraTop);
    } else if (isCredentialKeyName(k) && isSecretValue(p[k])) extraTop[k] = p[k];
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
    for (const k of OPAQUE_PARAM_KEYS) delete pr[k]; // H-R1: wholesale vault
    if (pr.shadowTls && typeof pr.shadowTls === 'object') {
      const st = Object.assign({}, pr.shadowTls);
      delete st.password;
      pr.shadowTls = st;
    }
    pub.params = scrubExtraSecrets(pr);
  }
  for (const k of CREDENTIAL_TOP_KEYS) delete pub[k];
  pub = scrubExtraSecrets(pub);
  /* L-R2: a name/group embedding a link or sub-URL token is a
   * credential in a display field — persist only the host (or
   * a plain fallback), never the token. */
  for (const k of ['name', 'group']) {
    if (typeof pub[k] === 'string') {
      /* RR-6: schemeless tokens (vless:SENT@host, token=SENT)
       * scrub exactly like the :// form (L-R2). */
      pub[k] = safeDisplayName(pub[k], k === 'name' ? 'Profile' : '');
    }
  }
  if (Object.keys(secrets).length) pub.credRef = 'cred:' + String(p.id || '');
  else delete pub.credRef;
  return { pub, secrets };
}
function mergeProfileSecrets(pub, secrets) {
  if (!pub || typeof pub !== 'object') return pub;
  const out = Object.assign({}, pub);
  const s = (secrets && typeof secrets === 'object') ? secrets : {};
  /* Deep clone: merging into shallow-copied nested objects
   * would mutate the persisted pub form in place. */
  const pr = (out.params && typeof out.params === 'object')
    ? JSON.parse(JSON.stringify(out.params)) : null;
  if (pr) {
    for (const k of CREDENTIAL_PARAM_KEYS) if (isSecretValue(s[k])) pr[k] = s[k];
    for (const k of OPAQUE_PARAM_KEYS) if (isOpaqueValue(s[k])) pr[k] = JSON.parse(JSON.stringify(s[k]));
    if (isSecretValue(s.shadowTlsPassword) && pr.shadowTls && typeof pr.shadowTls === 'object') {
      pr.shadowTls = Object.assign({}, pr.shadowTls, { password: s.shadowTlsPassword });
    }
  }
  const extra = (s.extra && typeof s.extra === 'object') ? s.extra : {};
  if (pr && extra.params && typeof extra.params === 'object') {
    for (const dotted of Object.keys(extra.params)) {
      let parts = null;
      if (dotted.startsWith('[')) {
        try { const parsed = JSON.parse(dotted); if (Array.isArray(parsed)) parts = parsed; } catch { parts = null; }
      }
      if (!parts) parts = dotted.split('.'); // legacy dotted vault entries
      if (!parts.length || parts.some(isDangerousSegment)) continue; // M-R1
      let node = pr;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!node[parts[i]] || typeof node[parts[i]] !== 'object') {
          node[parts[i]] = (typeof parts[i + 1] === 'number' || /^\d+$/.test(String(parts[i + 1]))) ? [] : {};
        }
        node = node[parts[i]];
      }
      node[parts[parts.length - 1]] = extra.params[dotted];
    }
  }
  if (pr) out.params = pr;
  for (const k of CREDENTIAL_TOP_KEYS) if (isSecretValue(s[k])) out[k] = s[k];
  if (extra.top && typeof extra.top === 'object') {
    for (const k of Object.keys(extra.top)) {
      if (k.startsWith('[')) {
        /* RR-6: path-encoded nested top-level secrets. */
        let parts = null;
        try { const parsed = JSON.parse(k); if (Array.isArray(parsed)) parts = parsed; } catch { parts = null; }
        if (!parts || !parts.length || parts.some(isDangerousSegment)) continue;
        let node = out;
        for (let i = 0; i < parts.length - 1; i++) {
          if (!node[parts[i]] || typeof node[parts[i]] !== 'object') {
            node[parts[i]] = (typeof parts[i + 1] === 'number' || /^\d+$/.test(String(parts[i + 1]))) ? [] : {};
          }
          node = node[parts[i]];
        }
        node[parts[parts.length - 1]] = extra.top[k];
      } else if (!isDangerousSegment(k)) out[k] = extra.top[k]; // M-R1
    }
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


/* BUILD 2063 (C-5): socks:// (PattNG SocksFmt: userinfo plain
 * user:pass or base64(user:pass)), http:// proxy, wireguard://
 * (WireguardFmt) and masque:// (MasqueFmt) link parsers. All run
 * on the shipped Xray core (flat settings, see outboundFor). */
function parseSocksHttp(u, protocol) {
  if (!u.hostname) throw new Error(protocol + ' link has no server host');
  const q = Object.fromEntries(u.searchParams.entries());
  let username = decodeURIComponent(u.username || '');
  let password = decodeURIComponent(u.password || '');
  if (username && !password && !u.password) {
    /* PattNG SocksFmt: a lone userinfo without ':' is base64. */
    try {
      const dec = b64DecodeText(username);
      const c = dec.indexOf(':');
      if (c > 0) { password = dec.slice(c + 1); username = dec.slice(0, c); }
    } catch { /* plain username, no password */ }
  }
  return {
    protocol, engine: 'v2ray', address: u.hostname,
    port: validPort(Number(u.port) || (protocol === 'http' ? 8080 : 1080), protocol),
    security: 'none',
    name: safeName(decodeURIComponent(u.hash.replace(/^#/, '')), protocol + ' ' + u.hostname),
    params: { username, password, network: 'tcp', ...streamParamsFromQuery(q) },
  };
}
function parseWireguard(u) {
  const q = Object.fromEntries(u.searchParams.entries());
  if (!u.hostname) throw new Error('WireGuard link has no server host');
  const secretKey = decodeURIComponent(u.username || '');
  if (!secretKey) throw new Error('WireGuard link has no secret key');
  return {
    protocol: 'wireguard', engine: 'v2ray', address: u.hostname,
    port: validPort(Number(u.port) || 51820, 'WireGuard'), security: 'none',
    name: safeName(decodeURIComponent(u.hash.replace(/^#/, '')), 'WireGuard ' + u.hostname),
    params: { secretKey, publicKey: q.publickey || '',
      preSharedKey: q.presharedkey || '', localAddress: q.address || '',
      mtu: Number(q.mtu) > 0 ? Number(q.mtu) : 1420,
      remoteDNS: q.dns || '', reserved: q.reserved || '0,0,0',
      network: 'tcp', ...streamParamsFromQuery(q) },
  };
}
function parseMasque(u) {
  const q = Object.fromEntries(u.searchParams.entries());
  if (!u.hostname) throw new Error('MASQUE link has no server host');
  const alpn = (q.alpn || 'h3').trim() || 'h3';
  if (alpn !== 'h2' && alpn !== 'h3') throw new Error('MASQUE link alpn must be h2 or h3');
  return {
    protocol: 'masque', engine: 'v2ray', address: u.hostname,
    port: validPort(Number(u.port) || 443, 'MASQUE'), security: 'tls',
    name: safeName(decodeURIComponent(u.hash.replace(/^#/, '')), 'MASQUE ' + u.hostname),
    params: { secretKey: decodeURIComponent(u.username || ''),
      publicKey: q.publickey || '', localAddress: q.address || '',
      remoteDNS: q.dns || '', headers: parseJsonObjectField(q.headers || ''),
      network: 'masque', sni: q.sni || '', host: q.host || '', path: q.path || '',
      fp: q.fp || '', alpn, allowInsecure: false,
      ...streamParamsFromQuery(q) },
  };
}

function parseLink(raw) {
  const link = String(raw || '').trim();
  if (!link) throw new Error('Empty link');
  if (link.startsWith('vmess://')) return normalizeProfile(Object.assign(parseVmess(link), { id: newId(), link }));
  if (link.startsWith('vless://') || link.startsWith('trojan://') || link.startsWith('ss://') ||
      link.startsWith('hy2://') || link.startsWith('hysteria2://') || link.startsWith('hysteria://') || link.startsWith('tuic://') ||
      link.startsWith('naive+https://') || link.startsWith('naive://') ||
      link.startsWith('snell://') || link.startsWith('anytls://') ||
      link.startsWith('socks://') || link.startsWith('socks5://') || link.startsWith('socks4://') ||
      link.startsWith('http://') || link.startsWith('wireguard://') || link.startsWith('masque://')) {
    let u;
    try { u = new URL(link); } catch { throw new Error('Link is not a valid URL'); }
    const p = link.startsWith('vless://') ? parseVless(u)
      : link.startsWith('trojan://') ? parseTrojan(u)
      : link.startsWith('ss://') ? parseSs(link)
      : (link.startsWith('hy2://') || link.startsWith('hysteria2://')) ? parseHysteria2(u)
      : link.startsWith('hysteria://') ? parseHysteria(u)
      : link.startsWith('tuic://') ? parseTuic(u)
      : (link.startsWith('naive+https://') || link.startsWith('naive://')) ? parseNaive(u)
      : link.startsWith('snell://') ? parseSnell(u)
      : link.startsWith('anytls://') ? parseAnytls(u)
      : (link.startsWith('socks://') || link.startsWith('socks5://') || link.startsWith('socks4://')) ? parseSocksHttp(u, 'socks')
      : link.startsWith('http://') ? parseSocksHttp(u, 'http')
      : link.startsWith('wireguard://') ? parseWireguard(u)
      : parseMasque(u);
    return normalizeProfile(Object.assign(p, { id: newId(), link }));
  }
  throw new Error('Unsupported link scheme (vless://, vmess://, trojan://, ss://, socks://, http://, wireguard://, masque://, hy2://, hysteria2://, hysteria://, tuic://, naive+https://, snell://, anytls:// only)');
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
    /* BUILD 2064 (M-1): custom profiles dedupe on their raw
     * JSON identity — two verbatim configs to the same first
     * server with different routing/credentials are not
     * duplicates. L-3: pr.auth (Hysteria v1) in the key. */
    const key = isCustomProfile(p)
      ? [p.protocol, customConfigHash(p.configText)].join('|')
      : [p.protocol || '', p.address || '', p.port || '', pr.uuid || pr.password || pr.psk || pr.auth || pr.username || '',
        /* BUILD 2064 fix F2 (adversarial L-c): two Hysteria v1
         * profiles differing only in obfs/bandwidth are NOT
         * duplicates — collapsing them silently changed the
         * connection shape. (Key is in-memory only.) */
        ...(p.protocol === 'hysteria'
          ? [pr.obfs || '', pr.upMbps || 0, pr.downMbps || 0] : [])].join('|');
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
  /* BUILD 2064 (M-1): a subscription body that IS JSON — one
   * full custom config / single outbound, or an array of
   * them — imports as verbatim custom profiles, never as
   * failed link lines. */
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = parseCustomJsonList(trimmed);
    /* A JSON-lines body also starts with '{' but is not one
     * JSON value: a whole-body syntax failure falls through
     * to per-line parsing (compact JSON lines + links). */
    if (parsed.profiles.length || !/valid JSON/.test(parsed.errors[0] || '')) {
      const dedupedJson = dedupeProfiles(parsed.profiles);
      return { profiles: dedupedJson.profiles, errors: parsed.errors,
        duplicates: dedupedJson.duplicates };
    }
  }
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    /* JSON-lines subscriptions: one compact custom config /
     * outbound per line. The error label never echoes the
     * line — it carries credentials. */
    if (t.startsWith('{')) {
      try { profiles.push(parseCustomJson(t)); }
      catch (e) { errors.push('JSON config: ' + e.message); }
      continue;
    }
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
  /* BUILD 2064 (L-3): Clash type:hysteria is Hysteria v1 — it
   * used to be silently built as Hysteria2 (wrong wire protocol).
   * Fields: auth/auth-str, up/down, obfs, protocol, sni,
   * skip-cert-verify, alpn, recv-window*. */
  if (type === 'hysteria') {
    const q = new URLSearchParams();
    const auth = String(e.auth || e['auth-str'] || e.password || '');
    if (sni) q.set('peer', sni);
    if (e.alpn) q.set('alpn', Array.isArray(e.alpn) ? e.alpn.join(',') : String(e.alpn));
    if (e.up != null && e.up !== '') q.set('upmbps', String(e.up));
    if (e.down != null && e.down !== '') q.set('downmbps', String(e.down));
    if (e.obfs) q.set('obfs', String(e.obfs));
    if (e.protocol) q.set('protocol', String(e.protocol));
    if (e['recv-window-conn']) q.set('recv_window_conn', String(e['recv-window-conn']));
    if (e['recv-window']) q.set('recv_window', String(e['recv-window']));
    if (e['disable-mtu-discovery']) q.set('disable_mtu_discovery', '1');
    if (e['skip-cert-verify']) q.set('insecure', '1');
    const qs = q.toString();
    return parseLink('hysteria://' + (auth ? enc(auth) + '@' : '') + server + ':' + port + (qs ? '?' + qs : '') + (name ? '#' + enc(name) : ''));
  }
  if (type === 'hysteria2') {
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

/* BUILD 2063 (C-5/C-4): streamSettings carries every field PattNG
 * populateTransportSettings + populateTlsSettings carry, in the
 * PattNG shapes. C-4 PROVEN against the shipped-family binary
 * (patterniha v26.12.8, run -test + core source KCPConfig.Build):
 * kcpSettings.header/seed are parsed and then IGNORED — the old
 * Ember shape silently lost seed/header. The live shape is
 * finalmask.udp mkcp-legacy masks (seed mask first, header mask
 * second, wechat-video→wechat, dns header value = host), exactly
 * PattNG's. A per-profile finalMask (fm) replaces the generated
 * finalmask wholesale, PattNG's rule; an invalid fm string fails
 * the build loudly instead of PattNG's log-and-keep (a dropped
 * mask would silently change the wire shape). */
function finalMaskObject(pr) {
  const fm = pr.finalMask;
  if (fm === '' || fm == null) return null;
  const obj = parseJsonObjectField(fm);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('Profile finalMask is not a valid JSON object');
  }
  return obj;
}
/* BUILD 2063 fix (H-R4): an ECH outbound tag must never
 * collide with Ember's own tags — a `pool-9` freedom outbound
 * joined the balancer selector and balanced catch-all traffic
 * straight out; `chain-hop`/`metrics`/`dns-out` duplicated
 * internal outbounds. Reserved: every internal tag + the
 * pool-/proxy prefixes. */
const RESERVED_OUTBOUND_TAGS = new Set(['direct', 'block', 'metrics',
  'dns-out', 'dns', 'domestic-dns', 'chain-hop', 'byedpi-hop',
  'ember-pool', 'socks-in', 'http-in', 'fragment']);
function validateEchOutboundTag(tag) {
  /* BUILD 2063 fix2 (RR-7): compare the NORMALIZED tag — trim,
   * casefold, underscore→dash — so ` pool-9` / `POOL-9` /
   * `pool_9` / `chain-hop ` cannot slip past the reserved check
   * and reopen H-R4 if a future selector ever normalizes. The
   * tag itself is returned trimmed (dialerProxy must name the
   * appended outbound exactly). */
  const raw = typeof tag === 'string' ? tag.trim() : '';
  const norm = raw.toLowerCase().replace(/_/g, '-');
  if (!raw || RESERVED_OUTBOUND_TAGS.has(norm) ||
      norm.startsWith('proxy') || norm.startsWith('pool-') || norm === 'pool') {
    throw new Error('Profile echOutbound tag must be non-empty and not an Ember internal tag (direct/block/metrics/dns-out/chain-hop/byedpi-hop/ember-pool/proxy*/pool-*)');
  }
  return raw;
}
function echOutboundObject(pr) {
  const eo = parseJsonObjectField(pr.echOutbound);
  if (!eo || typeof eo !== 'object' || Array.isArray(eo)) {
    throw new Error('Profile echOutbound is not a valid JSON object');
  }
  eo.tag = validateEchOutboundTag(typeof eo.tag === 'string' ? eo.tag : '');
  return eo;
}
function streamSettings(p) {
  const pr = p.params || {};
  let net = pr.network || 'tcp';
  if (p.protocol === 'masque') net = 'masque';
  const ss = { network: net };
  const security = p.security || 'none';
  if (security === 'tls' || security === 'reality') {
    ss.security = security;
    const tls = {
      serverName: pr.sni || (security === 'tls' ? p.address : ''),
      /* BUILD 2063 (PattNG low): the uTLS fingerprint is emitted
       * ONLY when the profile carries one (PattNG
       * fingerPrint.nullIfBlank()) — forcing 'chrome' on every
       * profile changed the wire shape of links that never asked
       * for it. Absent = the core's own default. */
      ...(pr.fp ? { fingerprint: pr.fp } : {}),
      /* K-1: allowInsecure=true is REMOVED in the v26.12.8 core
       * (error by name; pcs/vcn are the replacement). PattNG rule:
       * a pin present forces it off. Without a pin, fail the build
       * loudly here rather than emit a config the core rejects —
       * and never silently turn verification back on. */
      allowInsecure: false,
    };
    if (security === 'tls' && pr.allowInsecure && !pr.pinnedPeerCertSha256 && !pr.verifyPeerCertByName) { // L-R3: vcn is the replacement the error names
      throw new Error('This profile sets allowInsecure, which the shipped Xray core removed — add a peer cert pin (pcs) or verify name (vcn) to the profile, or remove allowInsecure from its link');
    }
    if (pr.alpn) tls.alpn = pr.alpn.split(',').map(x => x.trim()).filter(Boolean);
    if (pr.cipherSuites) tls.cipherSuites = pr.cipherSuites;
    if (pr.curvePreferences) tls.curvePreferences = pr.curvePreferences.split(',').map(x => x.trim()).filter(Boolean);
    if (pr.enableSessionResumption) tls.enableSessionResumption = true;
    if (pr.echConfigList) tls.echConfigList = pr.echConfigList;
    if (pr.verifyPeerCertByName) tls.verifyPeerCertByName = pr.verifyPeerCertByName;
    if (pr.pinnedPeerCertSha256) tls.pinnedPeerCertSha256 = pr.pinnedPeerCertSha256;
    if (security === 'reality') {
      tls.publicKey = pr.publicKey || ''; tls.shortId = pr.shortId || '';
      tls.spiderX = pr.spiderX || '/';
      if (pr.mldsa65Verify) tls.mldsa65Verify = pr.mldsa65Verify;
      ss.realitySettings = tls;
    } else {
      /* ECH outbound: PattNG serializes the profile's echOutbound
       * JSON into tlsSettings.echSockopt.dialerProxy + an appended
       * outbound. Ember carries the object verbatim as echOutbound
       * when the core accepts it — proven by run -test in the
       * 2063 log; a string that is not a JSON object fails loudly. */
      if (pr.echOutbound) {
        /* PattNG EchOutbound.serialize: the echOutbound is a whole
         * Xray outbound; tlsSettings.echSockopt.dialerProxy names
         * its tag and buildXrayConfig appends it after every other
         * outbound. Tag rules are PattNG's validate(). */
        const eo = parseJsonObjectField(pr.echOutbound);
        if (!eo || typeof eo !== 'object' || Array.isArray(eo)) {
          throw new Error('Profile echOutbound is not a valid JSON object');
        }
        if (!pr.echConfigList) throw new Error('Profile echOutbound needs an echConfigList (ech) beside it');
        const tag = validateEchOutboundTag(typeof eo.tag === 'string' ? eo.tag : '');
        tls.echSockopt = { dialerProxy: tag };
      }
      ss.tlsSettings = tls;
    }
  }
  if (net === 'ws') ss.wsSettings = { path: pr.path || '/', host: pr.host || '',
    headers: pr.host ? { Host: pr.host } : {} };
  else if (net === 'httpupgrade') ss.httpupgradeSettings = { path: pr.path || '/', host: pr.host || '' };
  else if (net === 'grpc') ss.grpcSettings = { serviceName: pr.serviceName || '',
    multiMode: pr.mode === 'multi', authority: pr.authority || '',
    idle_timeout: 60, health_check_timeout: 20 };
  else if (net === 'xhttp' || net === 'splithttp') {
    ss.network = 'xhttp';
    ss.xhttpSettings = { path: pr.path || '/', host: pr.host || '' };
    const xm = pr.xhttpMode || pr.mode || '';
    if (xm) ss.xhttpSettings.mode = xm;
    if (pr.xhttpExtra) {
      const ex = parseJsonObjectField(pr.xhttpExtra);
      if (!ex || typeof ex !== 'object' || Array.isArray(ex)) {
        throw new Error('Profile xhttp extra is not a valid JSON object');
      }
      ss.xhttpSettings.extra = ex;
    }
  }
  else if (net === 'h2' || net === 'http') {
    /* PattNG shape verbatim. NOTE (K-1): the v26.12.8 core REMOVED
     * the h2/http transport — such a profile now fails at core
     * start with the core's own removed-feature error instead of
     * silently dropping host/path. Fields are carried, not lost. */
    ss.network = 'h2';
    ss.httpSettings = { host: String(pr.host || '').split(',').map(x => x.trim()).filter(Boolean),
      path: pr.path || '/' };
  }
  else if (net === 'quic') {
    ss.quicSettings = {
      security: pr.quicSecurity || pr.host || 'none',
      key: pr.quicKey || pr.path || '',
      header: { type: pr.headerType || 'none' },
    };
  }
  else if (net === 'kcp') {
    ss.kcpSettings = {
      mtu: pr.kcpMtu > 0 ? pr.kcpMtu : 1350, tti: pr.kcpTti > 0 ? pr.kcpTti : 50,
      uplinkCapacity: 12, downlinkCapacity: 100,
      congestion: false, readBufferSize: 1, writeBufferSize: 1,
    };
    const seed = pr.seed || pr.path || '';
    const udp = [];
    udp.push(seed ? { type: 'mkcp-legacy', settings: { value: seed } }
                  : { type: 'mkcp-legacy' });
    const ht = pr.headerType || '';
    if (ht && ht !== 'none') {
      const settings = { header: ht === 'wechat-video' ? 'wechat' : ht };
      if (ht === 'dns' && pr.host) settings.value = pr.host;
      udp.push({ type: 'mkcp-legacy', settings });
    }
    ss.finalmask = { udp };
  }
  else if (net === 'masque') {
    ss.masqueSettings = {};
    if (pr.host) ss.masqueSettings.host = pr.host;
    if (pr.path) ss.masqueSettings.path = pr.path;
    if (pr.headers) {
      const h = parseJsonObjectField(pr.headers);
      if (!h || typeof h !== 'object' || Array.isArray(h)) {
        throw new Error('MASQUE headers is not a valid JSON object');
      }
      ss.masqueSettings.headers = h;
    }
    if (pr.secretKey || pr.publicKey) {
      ss.masqueSettings.warp = { privateKey: pr.secretKey || '',
        publicKey: pr.publicKey || '',
        address: splitAddressList(pr.localAddress,
          ['172.16.0.2/32', '2606:4700:110:8a36::2/128']) };
    }
  }
  else if (net === 'tcp' && pr.headerType === 'http') {
    /* PattNG createTcpHttpRequest: full request object with
     * host/path, not header type alone. */
    const req = { version: '1.1', method: 'GET',
      path: [pr.path || '/'],
      headers: { Host: pr.host ? [pr.host] : [],
        'User-Agent': ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.122 Mobile Safari/537.36'],
        'Accept-Encoding': ['gzip, deflate'], Connection: ['keep-alive'], Pragma: 'no-cache' } };
    ss.tcpSettings = { header: { type: 'http', request: req } };
  }
  /* Per-profile finalmask replaces the generated one (PattNG). */
  const fm = finalMaskObject(pr);
  if (fm) ss.finalmask = fm;
  /* dialMode + tcpUserTimeout ride sockopt (PattNG applyDialMode). */
  if (pr.dialMode || pr.tcpUserTimeout > 0) {
    ss.sockopt = Object.assign({}, ss.sockopt || {});
    if (pr.dialMode) ss.sockopt.dialMode = pr.dialMode;
    if (pr.tcpUserTimeout > 0) ss.sockopt.tcpUserTimeout = pr.tcpUserTimeout;
  }
  return ss;
}
function splitAddressList(v, fallback) {
  const list = String(v || '').split(',').map(x => x.trim()).filter(Boolean);
  return list.length ? list : fallback.slice();
}
/* WireGuard/MASQUE remoteDNS: only IP literals reach the core
 * (PattNG wireguardRemoteDns — the core netip-parses each entry
 * and dies on anything else); default Cloudflare pair set. */
function remoteDnsList(v) {
  const isIp = a => {
    const bare = (a.startsWith('[') && a.endsWith(']')) ? a.slice(1, -1) : a;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(bare)) return bare.split('.').every(o => Number(o) <= 255 && !(o.length > 1 && o[0] === '0'));
    return bare.includes(':') && /^[0-9a-fA-F:]+$/.test(bare);
  };
  const list = String(v || '').split(',').map(x => x.trim()).filter(Boolean)
    .map(a => (a.startsWith('[') && a.endsWith(']')) ? a.slice(1, -1) : a)
    .filter(isIp);
  return list.length ? list : ['1.1.1.1', '1.0.0.1', '2606:4700:4700::1111', '2606:4700:4700::1001'];
}

/* BUILD 2063 (K-1): FLAT outbound settings. The v26.12.8 core
 * REMOVED nested settings.vnext / settings.servers (proven:
 * run -test rejects them by name; PattNG already emits flat).
 * Every protocol below is the PattNG OutSettingsBean shape. */
function outboundFor(p) {
  const pr = p.params || {};
  /* BUILD 2064 (M-1): a custom outbound clones verbatim
   * (unknown keys preserved, tag already 'proxy'); a full
   * custom config has no single outbound and can never be a
   * pool/chain/routing member (PattNG exclusion shape). */
  if (p.protocol === CUSTOM_OUTBOUND_PROTOCOL) {
    assertCustomJsonCaseKeys(p); // B-1 (pool/chain member path too)
    validateCustomProfile(p);
    const raw = JSON.parse(p.configText);
    assertCustomOutboundDialerProxy(raw); // L-d
    raw.tag = 'proxy';
    return raw;
  }
  if (p.protocol === CUSTOM_PROTOCOL) {
    throw new Error('"' + (p.name || 'Custom config') +
      '" is a verbatim custom config — it runs as a whole and cannot be a pool member, chain hop or routing target');
  }
  const stream = streamSettings(p);
  if (p.protocol === 'vless') {
    const settings = { address: p.address, port: p.port, id: pr.uuid,
      encryption: pr.encryption || 'none' };
    if (pr.flow) settings.flow = pr.flow;
    return { protocol: 'vless', tag: 'proxy', settings, streamSettings: stream };
  }
  if (p.protocol === 'vmess') {
    return { protocol: 'vmess', tag: 'proxy',
      settings: { address: p.address, port: p.port, id: pr.uuid,
        security: pr.cipher || 'auto' },
      streamSettings: stream };
  }
  if (p.protocol === 'trojan') {
    const settings = { address: p.address, port: p.port, password: pr.password };
    if (pr.flow) settings.flow = pr.flow;
    return { protocol: 'trojan', tag: 'proxy', settings, streamSettings: stream };
  }
  if (p.protocol === 'ss') {
    /* C-5: streamSettings included — SS over ws/tls/grpc etc. is
     * no longer silently built as plain SS. */
    return { protocol: 'shadowsocks', tag: 'proxy',
      settings: { address: p.address, port: p.port, method: pr.method, password: pr.password },
      streamSettings: stream };
  }
  if (p.protocol === 'socks' || p.protocol === 'http') {
    const settings = { address: p.address, port: p.port };
    if (pr.username) { settings.user = pr.username; settings.pass = pr.password || ''; }
    const out = { protocol: p.protocol, tag: 'proxy', settings };
    /* PattNG: finalMask/dialMode on socks/http streamSettings. */
    if (stream.finalmask || stream.sockopt) {
      out.streamSettings = {};
      if (stream.finalmask) out.streamSettings.finalmask = stream.finalmask;
      if (stream.sockopt) out.streamSettings.sockopt = stream.sockopt;
    }
    return out;
  }
  if (p.protocol === 'wireguard') {
    const peer = { publicKey: pr.publicKey || '',
      endpoint: (String(p.address).includes(':') && !String(p.address).startsWith('[')
        ? '[' + p.address + ']' : p.address) + ':' + p.port };
    if (pr.preSharedKey) peer.preSharedKey = pr.preSharedKey;
    const settings = { secretKey: pr.secretKey || '',
      address: splitAddressList(pr.localAddress,
        ['172.16.0.2/32', '2606:4700:110:8f81:d551:a0:532e:a2b3/128']),
      peers: [peer], mtu: pr.mtu > 0 ? pr.mtu : 1420,
      remoteDNS: remoteDnsList(pr.remoteDNS) };
    const reserved = String(pr.reserved || '').split(',').map(x => x.trim())
      .filter(Boolean).map(Number);
    if (reserved.length && reserved.every(n => Number.isInteger(n))) settings.reserved = reserved;
    const out = { protocol: 'wireguard', tag: 'proxy', settings };
    if (stream.finalmask || stream.sockopt) {
      out.streamSettings = {};
      if (stream.finalmask) out.streamSettings.finalmask = stream.finalmask;
      if (stream.sockopt) out.streamSettings.sockopt = stream.sockopt;
    }
    return out;
  }
  if (p.protocol === 'masque') {
    return { protocol: 'masque', tag: 'proxy',
      settings: { address: p.address, port: p.port, remoteDNS: remoteDnsList(pr.remoteDNS) },
      streamSettings: stream };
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
  google:     { doh: 'https://8.8.8.8/dns-query',          udp: '8.8.8.8', tcp: '8.8.8.8' }, // BUILD 2063 (C-2): v2rayNG verbatim literal (AppConfig DNS_PROXY)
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
/* BUILD 2063 (C-3): DoH/private-DNS host pins (PattNG
 * buildDnsHostsFromRoutingRules + AppConfig address lists) — the
 * resolver hostnames resolve without a bootstrap lookup. Applied
 * only with the opt-in DNS structure (dnsSplit/dohHostPins);
 * user dnsHosts always win over a pin. */
const DOH_HOST_PINS = {
  'dns.google': ['8.8.8.8', '8.8.4.4', '2001:4860:4860::8888', '2001:4860:4860::8844'],
  'cloudflare-dns.com': ['104.16.248.249', '104.16.249.249', '2606:4700::6810:f8f9', '2606:4700::6810:f9f9'],
  'one.one.one.one': ['1.1.1.1', '1.0.0.1', '2606:4700:4700::1111', '2606:4700:4700::1001'],
  '1dot1dot1dot1.cloudflare-dns.com': ['1.1.1.1', '1.0.0.1', '2606:4700:4700::1111', '2606:4700:4700::1001'],
  'dns.cloudflare.com': ['162.159.61.8', '172.64.41.8', '2a06:98c1:52::8', '2803:f800:53::8'],
  'engage.cloudflareclient.com': ['162.159.192.1', '2606:4700:d0::a29f:c001'],
  'dns.alidns.com': ['223.5.5.5', '223.6.6.6', '2400:3200::1', '2400:3200:baba::1'],
  'doh.pub': ['1.12.12.12', '120.53.53.53'],
  'dot.pub': ['1.12.12.12', '120.53.53.53'],
  'dns.quad9.net': ['9.9.9.9', '149.112.112.112', '2620:fe::fe', '2620:fe::9'],
  'dns.sb': ['45.11.45.11', '185.222.222.222', '2a09::', '2a11::'],
  'common.dot.dns.yandex.net': ['77.88.8.8', '77.88.8.1', '2a02:6b8::feed:0ff', '2a02:6b8:0:1::feed:0ff'],
  'domain:googleapis.cn': 'googleapis.com',
};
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

/* ---------- BUILD 2063 (F-1): custom routing rules ----------
 * The user-rule shape the Settings editor persists in
 * settings.customRules (PattNG RoutingEditActivity field set,
 * src2 rule_builder_model.dart matcher kinds):
 *   { id, name, enabled, domain[], ip[], port, network[],
 *     protocol[], inboundTag[], outboundTag, balancerTag }
 * A field rule is an AND across fields, OR inside each list;
 * first match wins; user rules run after the internal
 * metrics/DNS-module rules and before the preset rules.
 * Bare domain tokens compile to domain: (suffix match, the
 * src2 semantics — Xray's bare-string keyword match would
 * surprise); full:/keyword:/regexp:/geosite: pass verbatim.
 * Legacy raw Xray field rules ({type:'field', ...}, the 2060
 * builder shape) compile after validation, normalized
 * (BUILD 2064 L-7: bare domains -> domain: suffix, tags trimmed).
 * Validation is total and named: an invalid ENABLED rule
 * fails the config build with the rule's name — never
 * silently dropped (a dropped rule routes traffic the user
 * meant to steer) and never silently applied. Disabled rules
 * are skipped at compile (the editor validates on save and
 * on enable, so a disabled invalid rule cannot sneak in).
 * Balancer tags compile to routing.balancers. BUILD 2063
 * (F-5): when a real pool is supplied (compileRoutingRules'
 * second argument, from buildXrayConfig opts.pool) every
 * balancer tag resolves to that pool — member-prefix
 * selector, chosen strategy, fallbackTag = first member
 * (PattNG handlePolicyGroupResolvedOutbound shape). With no
 * pool enabled the selector stays the single selected
 * outbound (['proxy']) and the editor says to enable the
 * pool — never a silent claim of balancing. */
const ROUTING_OUTBOUND_TAGS = ['proxy', 'direct', 'block'];
const ROUTING_PROTOCOLS = ['http', 'tls', 'quic', 'bittorrent'];
const ROUTING_INBOUND_TAGS = ['socks-in', 'http-in']; // BUILD 2063 (F-5/low): http-in exists only when the HTTP inbound is enabled
const BALANCER_STRATEGIES = ['leastPing', 'leastLoad', 'random', 'roundRobin'];
const POOL_MEMBER_PREFIX = 'pool-';
const POOL_TAG = 'ember-pool';
const POOL_MAX_MEMBERS = 32;
function routingRuleLabel(r, i) {
  const n = r && typeof r.name === 'string' ? r.name.trim() : '';
  return n ? 'Routing rule "' + n + '"' : 'Custom routing rule ' + (i + 1);
}
function ruleList(v) {
  const raw = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[\n,]+/) : []);
  const out = [];
  for (const x of raw) {
    const s = String(x == null ? '' : x).trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}
function isIpv4Literal(a) {
  return /^\d+\.\d+\.\d+\.\d+$/.test(a) &&
    a.split('.').every(o => Number(o) <= 255 && !(o.length > 1 && o[0] === '0'));
}
function isIpv6Literal(a) {
  if (!a.includes(':') || !/^[0-9a-fA-F:.]+$/.test(a)) return false;
  if ((a.match(/::/g) || []).length > 1) return false;
  const halves = a.split('::');
  let groups = 0;
  for (const half of halves) {
    if (!half) continue;
    for (const g of half.split(':')) {
      if (g.includes('.')) { if (!isIpv4Literal(g)) return false; groups += 2; }
      else if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return false;
      else groups++;
    }
  }
  return halves.length === 2 ? groups <= 7 : groups === 8;
}
function validateDomainToken(tok, label) {
  const hostOk = h => /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(h);
  if (tok.startsWith('geosite:')) {
    /* BUILD 2067 (B-1): code and every '@' attribute
     * segment must carry a letter/digit — geosite:@ads,
     * geosite:@, geosite:cn@ and geosite:cn@@ads saved
     * here and core-errored at load; geosite:cn@ads and
     * geosite:cn@!cn (attr '!' narrows) still build. */
    if (!/^geosite:[A-Za-z0-9!._-]*[A-Za-z0-9][A-Za-z0-9!._-]*(@[A-Za-z0-9!._-]*[A-Za-z0-9][A-Za-z0-9!._-]*)*$/.test(tok)) throw new Error(label + ': bad geosite token "' + tok + '"');
    return tok;
  }
  if (tok.startsWith('regexp:')) {
    if (tok.length === 7) throw new Error(label + ': empty regexp domain');
    /* BUILD 2065 F1 (B-1): the core compiles RE2, not JS.
     * Validate against RE2 syntax via the translator below:
     * RE2-only spellings ((?-i), [[:lower:]], \p{L}, \Q…\E,
     * \z, \x{2e}) are valid tokens, JS-only spellings the
     * core rejects (lookahead, backreference, (?x), \C, \u…)
     * refuse by name here instead of failing at core load.
     * A RE2-valid pattern the translator cannot render in JS
     * (e.g. \p{Greek}) is accepted as a token; the direct-
     * rule universality gate then fails closed on it. */
    const tr = translateRe2Regexp(tok.slice(7));
    if (tr.error === 'invalid') {
      throw new Error(label + ': regexp domain "' + tok +
        '" does not compile in the core\'s RE2 regexp engine (' +
        tr.construct + ')');
    }
    if (!tr.error) {
      try { new RegExp(tr.source, tr.flags); } catch {
        throw new Error(label + ': regexp domain "' + tok + '" does not compile');
      }
    }
    return tok;
  }
  if (tok.startsWith('keyword:')) {
    if (tok.length === 8 || /\s/.test(tok)) throw new Error(label + ': bad keyword domain "' + tok + '"');
    return tok;
  }
  for (const p of ['full:', 'domain:']) {
    if (tok.startsWith(p)) {
      if (!hostOk(tok.slice(p.length))) throw new Error(label + ': bad domain "' + tok + '"');
      return tok;
    }
  }
  if (!hostOk(tok)) {
    throw new Error(label + ': bad domain "' + tok + '" — use a domain, or full:/keyword:/regexp:/geosite: prefixes');
  }
  return 'domain:' + tok;
}
function validateIpToken(tok, label) {
  if (tok.startsWith('geoip:')) {
    /* BUILD 2067 (B-1): same empty-segment bar as the
     * geosite validator above (geoip:@ads, geoip:cn@). */
    if (!/^geoip:[A-Za-z0-9!._-]*[A-Za-z0-9][A-Za-z0-9!._-]*(@[A-Za-z0-9!._-]*[A-Za-z0-9][A-Za-z0-9!._-]*)*$/.test(tok)) throw new Error(label + ': bad geoip token "' + tok + '"');
    return tok;
  }
  const slash = tok.lastIndexOf('/');
  if (slash > 0) {
    const addr = tok.slice(0, slash), bits = tok.slice(slash + 1);
    const v4 = isIpv4Literal(addr), v6 = !v4 && isIpv6Literal(addr);
    if (!v4 && !v6) throw new Error(label + ': bad IP/CIDR "' + tok + '"');
    if (!/^\d+$/.test(bits) || Number(bits) > (v4 ? 32 : 128)) {
      throw new Error(label + ': bad CIDR prefix in "' + tok + '"');
    }
    return tok;
  }
  if (!isIpv4Literal(tok) && !isIpv6Literal(tok)) {
    throw new Error(label + ': bad IP "' + tok + '" — use an IP, a CIDR, or geoip:');
  }
  return tok;
}
function parsePortSpec(spec, label) {
  const out = [];
  for (const tok of String(spec || '').split(',').map(s => s.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(tok);
    if (!m) throw new Error(label + ': bad port "' + tok + '" — use 443, 80,443 or 1000-2000');
    const lo = Number(m[1]), hi = m[2] ? Number(m[2]) : lo;
    if (lo < 1 || hi > 65535 || lo > hi) throw new Error(label + ': port range "' + tok + '" is outside 1-65535 or reversed');
    out.push({ lo, hi });
  }
  return out;
}
/* Validate + normalize one user rule. Throws a named error.
 * Returns the persistable shape (editor save + compile share
 * this, so what saves is exactly what compiles). */
/* BUILD 2063 fix2 (RR-2): universality is SEMANTIC, not a
 * spelling list. The old exact-token checks accepted split-IP
 * catch-alls (0.0.0.0/1 + 128.0.0.0/1, ::/1 + 8000::/1) and
 * regexp encodings (.{0,}, [^]*, (.*), \S*, [a-z0-9.-]*) —
 * binary-proven to compile and route everything direct.
 * IP: interval-union coverage of a whole address family.
 * Domain: a probe set of representative valid hostnames —
 * the token SET is universal when every probe (or every
 * dotted FQDN probe) is matched by some token, which also
 * catches keyword/regexp unions that tile the space.
 * geoip:/geosite: named categories stay narrowing (their
 * contents are the core's data), but an inverse geoip:!/…
 * complement matches nearly everything and is universal. */
function ipTokenInterval(tok) {
  if (tok.startsWith('geoip:')) return null;
  const slash = tok.lastIndexOf('/');
  const addr = slash > 0 ? tok.slice(0, slash) : tok;
  if (isIpv4Literal(addr)) {
    let v = 0n;
    for (const o of addr.split('.')) v = (v << 8n) | BigInt(Number(o));
    const bits = slash > 0 ? Number(tok.slice(slash + 1)) : 32;
    /* F8: malformed bits ("/abc", "/33") are no interval —
     * the core rejects them at load; never crash the gate. */
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return null;
    const host = 32 - bits;
    const start = host === 32 ? 0n : (v >> BigInt(host)) << BigInt(host);
    return { family: 4, start, end: start + (1n << BigInt(host)) - 1n };
  }
  if (isIpv6Literal(addr)) {
    const halves = addr.split('::');
    const expand = (half) => {
      if (!half) return [];
      const out = [];
      for (const g of half.split(':')) {
        if (g.includes('.')) {
          const o = g.split('.').map(Number);
          out.push((o[0] << 8) | o[1], (o[2] << 8) | o[3]);
        } else out.push(parseInt(g, 16));
      }
      return out;
    };
    const left = expand(halves[0]);
    const right = halves.length === 2 ? expand(halves[1]) : [];
    const groups = halves.length === 2
      ? left.concat(new Array(8 - left.length - right.length).fill(0), right)
      : left;
    let v = 0n;
    for (const g of groups) v = (v << 16n) | BigInt(g);
    const bits = slash > 0 ? Number(tok.slice(slash + 1)) : 128;
    if (!Number.isInteger(bits) || bits < 0 || bits > 128) return null;
    const host = 128 - bits;
    const start = host === 128 ? 0n : (v >> BigInt(host)) << BigInt(host);
    return { family: 6, start, end: start + (1n << BigInt(host)) - 1n };
  }
  return null;
}
/* BUILD 2066 FA (adversarial H-1/H-2/L-1): prefix-kind
 * spoofing judged by the kind NAMED. The core's prefix
 * parse is exact HasPrefix (geodata rule_parser.go), so
 * 'reg\u200bexp:…', 'geo site:…', 'regexp：…' (fullwidth
 * colon) and 'regexp::…' are dead suffix rules — but a
 * catch-all in intent, exactly like the case-variant
 * prefixes 2066 already judges. Normalizing for JUDGING
 * ONLY (compiled tokens verbatim): fullwidth ASCII folds
 * to ASCII (：-> :, ！-> !, ｒｅｇｅｘｐ -> regexp), colon
 * lookalikes fold to ':', kind letters may be split by
 * space/zero-width, the hyphen in ext-domain/ext-site/
 * ext-ip may be a variant or absent, and repeated colon
 * separators (': :', '::', '：:') are consumed whole.
 * A narrow token in the same spelling still builds.
 * BUILD 2066 GB (round-2 L-1R): the FA invisible set was
 * finite — 'reg\u2063exp:…', 'geo\u180esite:…',
 * 'r\u0435gexp:…' (Cyrillic е), 'regexp\ufe55…' /
 * 'regexp\u02f8…' (small/raised colon) and
 * 'ext\u2212domain:…' (minus sign) still built
 * sole-direct. The gap is now the whole invisible class:
 * whitespace, every Unicode format char (Cf — U+2063,
 * U+180E, bidi controls, tags, soft hyphen…), every
 * nonspacing/enclosing combining mark (Mn/Me — U+034F
 * grapheme joiner, U+FE0F variation selector, accents
 * splitting a kind letter…), and the explicit blank
 * fillers (Hangul U+115F/U+1160/U+3164/U+FFA0, braille
 * blank U+2800, Mongolian/Khmer marks). Kind letters
 * also fold their Cyrillic/Greek homoglyphs (е->e,
 * о->o, р->p, с->c, х->x, у->y, і->i, ѕ->s, к->k,
 * м->m, н->h, т->t, в->b, ј->j, һ->h, ԁ->d, ш->w,
 * г->r; α ε ι κ ν ο ρ τ υ χ ω δ ς ϝ likewise) — in
 * the kind and literal rests, never the regexp rest,
 * where folding a negated class would narrow a live
 * pattern. Colon
 * lookalikes widen to the two-dot set (U+FE55, U+02F8,
 * U+0589, U+0703/U+0704, U+1804, U+205A, U+2982 beside
 * FA's U+02D0/U+2236/U+A789/U+FE30), the small bang
 * U+FE57 / U+01C3 and small at-sign U+FE6B fold like
 * their fullwidth forms, and the ext-* hyphen slot
 * takes every minus/hyphen lookalike (U+2212, U+FE63,
 * U+2043, U+02D7, U+2796, U+058A, U+1806, U+2E17
 * beside U+2010-2015).
 * BUILD 2066 HB (round-3 L-1R2): that residual bound
 * under-stated the fail-safe accept set — kind splits
 * by Cc controls (U+0001, DEL U+007F, NEL U+0085),
 * middle dot U+00B7 and private-use U+E000, Latin
 * script-g U+0261 in regexp/geosite/geoip, circled
 * and modifier-letter kinds, colon U+02D1/U+16EC/
 * U+00F7, ext dash U+FE58/U+2E3A, inverted/double
 * bang U+00A1/U+203C before geoip, and lazy/
 * possessive quantifier pad ('reg\u2063+?exp:',
 * 'reg\u2063{1,2}?exp:', 'reg\u2063++exp:') all
 * still built sole-direct. The gap now takes every
 * Cc control, every private-use (Co), unassigned
 * (Cn) and lone-surrogate (Cs) codepoint and U+00B7
 * beside the GB class, the pad quantifier takes its
 * lazy/possessive suffix, kind letters fold script-g
 * and every circled/modifier/small-capital/
 * mathematical/letterlike form whose NFKC is the
 * single ASCII letter (generated below, kind and
 * literal rests only — never the regexp rest), the
 * colon set adds U+02D1/U+16EC/U+00F7/U+FE13, the
 * bang fold adds U+00A1/U+FE15 as one '!' and
 * U+203C as '!!' (parity cancels where the core
 * toggles, an inverse geosite code still carries
 * '!'), and the ext-* hyphen slot takes every dash
 * punctuation (Pd — U+FE58/U+2E3A included) beside
 * the minus lookalikes. Mandatory dead regexp atoms
 * widen over the same gap class (widenDeadWhitespace-
 * Atoms), possessive quantifier included.
 * BUILD 2066 IA (round-4 L-1R3): that bound still did
 * not name two fail-safe accept classes — the
 * parenthesized-capital kind block U+1F110-U+1F129
 * (NFKC '(R)'-shaped, so the by-construction fold
 * missed it beside parenthesized-small U+249C) and
 * modifier-letter (Lm) splits (U+02BC/U+02B9/U+02C8/
 * U+A71B in a kind, a literal rest or a mandatory
 * regexp atom). The enclosed sets now take the
 * U+1F110 block, and the gap takes every Lm beside
 * the HB class, dead atoms included. Lm partitions
 * by the fold: a modifier form whose NFKC is one
 * ASCII letter (ʰ ᴰ ᵉ ˣ, plus ᶜ/ᶠ/ᶻ/꟱ and the
 * outlined capitals U+1CCD6-U+1CCEF, whose ranges
 * join the by-construction fold) spells that letter,
 * so literal rests fold homoglyphs BEFORE stripping
 * the gap — keyword:ᵉˣᵃᵐᵖˡᵉ, domain:ᴰᴱ and
 * geoip:/geosite:ᶜⁿ keep building narrow, pooled
 * modifier ccTLDs refuse like circled ones — while
 * an Lm with no letter fold is padding wherever the
 * gap strips/widens. In a kind, the gap takes only
 * the non-foldable Lm: a foldable form there spells
 * its letter (regʰexp = reghexp, bound below), and
 * excluding it keeps gap and kind-letter alphabets
 * disjoint — whole-Lm kind gap backtracks
 * exponentially on a repeated modifier kind with a
 * failing suffix (probe-proven, 8 s at 120 chars).
 * Residual bound, precisely: a catch-all spelled
 * ONLY with one of these stays fail-safe dead in the
 * core and is not folded — spacing marks (Mc, visible
 * literal content in Indic rests); letters of other
 * scripts beyond the Cyrillic/Greek table (Armenian,
 * Cherokee, Coptic, Georgian…) and Latin/IPA
 * lookalikes with no single-letter NFKC (ɑ ɛ ɔ ʃ…);
 * visible letter/punctuation/symbol/digit splits
 * other than U+00B7 and the folded colon/bang/dash
 * sets (regxexp, reg/exp, reg.exp, reg-exp, reg2exp;
 * a foldable enclosed/modifier form spells its
 * letter in a kind and in a literal rest, so
 * regʰexp:, domain:dʰe pooled and keyword:.ʰ judge
 * as reghexp/dhe/.h, never as padding);
 * homoglyph letters (Cyrillic/Greek/enclosed/
 * mathematical) as mandatory regexp atoms or
 * classes, the regexp rest never being folded
 * (regexp:ⓔ…/е… accept, [^ⓐ-ⓩ] stays live and
 * refuses); colon lookalikes beyond the folded set
 * (script colons U+0705-0709/U+1365/U+1366…,
 * tricolon U+205D, U+05C3, U+20A1); bang lookalikes
 * beyond the folded set (ornaments U+2757/U+2762,
 * script bangs, U+2048/U+2049, modifier U+A71D —
 * as a bang; as kind/rest padding it now strips
 * with the Lm gap); dash lookalikes beyond Pd and
 * the minus list (symbol dashes U+2296/U+207B/
 * U+208B, box-drawing U+2500…).
 * BUILD 2067 (2066 strict Low B-1): empty rests are
 * NOT in that bound — they refuse by name in judging
 * (assertGuardRestNotEmpty, thrown from
 * domainTokensCoverAll/ipTokensCoverAll, so editor,
 * raw and custom paths all name the token, narrowed
 * or not: a load-error/dead rest is malformed, not
 * coverage, unlike the valid inverse/untranslatable
 * tokens a port-443 group still narrows) and in the
 * editor geosite/geoip validators. BUILD 2067 FB
 * (adversarial Low ADV-3): a ':' inside a code/attr
 * segment joins that class (ext:geosite.dat::cn,
 * ext:geosite.dat:cn:extra, geosite:cn@:ads,
 * geosite:cn@ads:extra, geoip:cn@:ads,
 * ext-ip:geoip.dat::cn built in custom while the
 * editor refused the geosite/geoip spellings) — the
 * editor validators already refuse a colon there
 * and the ext family as bad domain/IP, so editor
 * and custom now agree refuse, named. The closed
 * class, exactly, after the same fullwidth/
 * homoglyph fold + gap strip the judge already
 * applies (folded kind spellings included, and a
 * folded colon lookalike — fullwidth, U+2236,
 * U+02D0 and the rest of the folded set — reaches
 * the segment check as ':' and refuses likewise;
 * colon lookalikes beyond the folded set stay in
 * the residual bound above): domain:/full: rest
 * with no letter/digit (empty, gap-only — space/
 * ZWSP/non-foldable modifier — or dots/punct-only);
 * geosite: code or any '@' attribute segment with
 * no letter/digit or carrying a ':' (geosite:,
 * geosite:@ads, geosite:@, geosite:cn@,
 * geosite:cn@@ads, geosite:cn@:ads);
 * ext:/ext-domain:/ext-site: rest with no file:code
 * split, a file with no letter/digit (ext::cn), or
 * a code/attr segment as geosite (ext:geosite.dat:,
 * ext:geosite.dat::cn); geoip: code segment as
 * geosite after bang toggles (geoip:, geoip:!!,
 * geoip:cn@:ads), ext-ip:/ext: ip rest as ext. The
 * file:code separator itself and repeated kind
 * separators (geosite::cn, ext:geosite.dat:cn) are
 * not segment colons.
 * Untouched: dotless: / dotless:<substr> (empty is
 * the legit single-label rule), keyword:/regexp:
 * (empty already universal; gap-only regexp is the
 * dead-atom class above), and every narrow neighbour
 * (domain:example.com, geosite:cn, geosite:cn@ads,
 * geosite:cn@!cn, ext:geosite.dat:cn, geoip:cn,
 * ext-ip:geoip.dat:cn) builds, tokens verbatim. */
const GUARD_GAP_CLASS = '[\\s\\p{Cc}\\p{Cf}\\p{Co}\\p{Cn}\\p{Cs}' +
  '\\p{Lm}\\p{Mn}\\p{Me}\\u00b7' +
  '\\u034f\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180e' +
  '\\u2800\\u3164\\uffa0\\ufe00-\\ufe0f\\u{e0100}-\\u{e01ef}]';
/* A gap char may carry a regexp quantifier as padding
 * ('reg\u2063+exp:', 'keyword:.\u2063+'), lazy or
 * possessive suffix included ('reg\u2063+?exp:',
 * 'reg\u2063{1,2}+exp:') — judged as the pad it is,
 * quantifier included. Gap and quantifier alphabets
 * are disjoint, so the pad partitions one way. */
const GUARD_GAP_QUANT = '(?:(?:[+*?]|\\{\\d+(?:,\\d*)?\\})[?+]?)?';
/* GUARD_GAP (the kind/bang gap) is built after the
 * homoglyph fold below: IA L-1R3 excludes foldable Lm
 * from it, which needs the finished fold set. The
 * strip/dead-atom gap keeps the whole class above. */
const GUARD_KIND_HOMOGLYPHS = {
  a: '\u0430\u03b1', b: '\u0432', c: '\u0441\u03c2',
  d: '\u0501\u03b4', e: '\u0435\u03b5', f: '\u03dd',
  g: '\u0261\u0262\u1da2',
  h: '\u043d\u04bb', i: '\u0456\u03b9\u0131', j: '\u0458',
  k: '\u043a\u03ba', l: '\u0456', m: '\u043c',
  n: '\u03bd', o: '\u043e\u03bf', p: '\u0440\u03c1',
  r: '\u0433\u03b3', s: '\u0455\u03c2', t: '\u0442\u03c4',
  u: '\u0443\u03c5', v: '\u03bd', w: '\u0448\u03c9',
  x: '\u0445\u03c7', y: '\u0443\u03c5\u03b3',
};
/* BUILD 2066 HB (L-1R2): circled/modifier kinds by
 * construction, not by spelling list — every form in
 * the enclosed/modifier/letterlike/mathematical
 * ranges whose NFKC is exactly one ASCII letter folds
 * to that letter (circled Ⓐ/ⓐ, squared, modifier
 * ᴬ/ᵃ/ₐ/ʰ, small-capital and letterlike forms,
 * mathematical alphanumerics, Roman numerals), plus
 * the enclosed forms NFKC leaves alone (parenthesized
 * ⒜ and, BUILD 2066 IA L-1R3, parenthesized-capital
 * U+1F110-U+1F129, negative circled/squared, regional
 * indicators) and the small-capital set. One-to-one
 * only: a fold that changed length would move the
 * colon boundary.
 * Kind and literal rests only (guardKindPattern /
 * guardFoldHomoglyphs); the regexp rest is never
 * folded, where [^ⓐ-ⓩ] would narrow a live pattern. */
(() => {
  const add = (latin, ch) => {
    const cur = GUARD_KIND_HOMOGLYPHS[latin] || '';
    if (!cur.includes(ch)) GUARD_KIND_HOMOGLYPHS[latin] = cur + ch;
  };
  /* IA (L-1R3): ranges complete over every form whose
   * NFKC is one ASCII letter outside fullwidth (folded
   * in guardFoldFullwidth) — phonetic modifier ᶜ/ᶠ/ᶻ
   * (U+1D9B-U+1DBF), ꟱ (U+A7F1) and outlined capitals
   * U+1CCD6-U+1CCEF join beside the HB ranges. */
  const ranges = [[0x00aa, 0x00ba], [0x017f, 0x017f],
    [0x02b0, 0x02e3], [0x1d00, 0x1d7f], [0x1d9b, 0x1dbf],
    [0x2071, 0x207f], [0x2090, 0x209c], [0x2100, 0x214f],
    [0x2160, 0x2188], [0x2460, 0x24ff], [0x2c7c, 0x2c7d],
    [0xa7f1, 0xa7f4], [0x107a5, 0x107a5],
    [0x1ccd6, 0x1ccef], [0x1d400, 0x1d7cb],
    [0x1f110, 0x1f189]];
  for (const [lo, hi] of ranges) {
    for (let cp = lo; cp <= hi; cp++) {
      const ch = String.fromCodePoint(cp);
      const n = ch.normalize('NFKC');
      if (/^[A-Za-z]$/.test(n)) add(n.toLowerCase(), ch);
    }
  }
  /* Enclosed A-Z/a-z blocks with no single-letter NFKC:
   * parenthesized-small U+249C, parenthesized-capital
   * U+1F110 (IA L-1R3 — NFKC '(A)'-shaped), negative
   * circled/squared, regional indicators. */
  for (const [lo, base] of [[0x249c, 0x61], [0x1f110, 0x41],
      [0x1f150, 0x41], [0x1f170, 0x41], [0x1f1e6, 0x41]]) {
    for (let i = 0; i < 26; i++) {
      add(String.fromCharCode(base + i).toLowerCase(),
        String.fromCodePoint(lo + i));
    }
  }
  const smallCaps = { a: '\u1d00', b: '\u0299', c: '\u1d04',
    d: '\u1d05', e: '\u1d07', f: '\ua730', h: '\u029c',
    i: '\u026a', j: '\u1d0a', k: '\u1d0b', l: '\u029f',
    m: '\u1d0d', n: '\u0274', o: '\u1d0f', p: '\u1d18',
    q: '\ua7af', r: '\u0280', s: '\ua731', t: '\u1d1b',
    u: '\u1d1c', v: '\u1d20', w: '\u1d21', y: '\u028f',
    z: '\u1d22' };
  for (const [latin, ch] of Object.entries(smallCaps)) add(latin, ch);
})();
/* BUILD 2066 IA (L-1R3): the kind/bang gap. The strip
 * class above takes every Lm, but in a kind a foldable
 * modifier form (ʰ ᴰ ᵉ ˣ ᶢ…) is a kind letter, not
 * padding: taking it as gap too makes the two
 * alphabets overlap and a repeated modifier kind with
 * a failing suffix backtracks exponentially. Excluding
 * every Lm that sits in the fold set keeps them
 * disjoint (no other fold char is in the gap class);
 * a non-foldable Lm (ʼ ʹ ˈ ꜛ) still splits a kind,
 * and regʰexp: spells reghexp (bound at GUARD_GAP). */
const GUARD_GAP = (() => {
  const foldableLm = [...new Set(
    Object.values(GUARD_KIND_HOMOGLYPHS).join(''))]
    .filter(ch => /\p{Lm}/u.test(ch))
    .map(ch => '\\u{' + ch.codePointAt(0).toString(16) + '}')
    .join('');
  return '(?:(?![' + foldableLm + '])' +
    GUARD_GAP_CLASS + GUARD_GAP_QUANT + ')*';
})();
function guardFoldFullwidth(s) {
  return String(s).replace(
    /[\uff01-\uff5e\u3000\u00a1\u00f7\u01c3\u02d0\u02d1\u02f8\u0589\u0703\u0704\u16ec\u1804\u203c\u205a\u2236\u2982\ua789\ufe13\ufe15\ufe30\ufe55\ufe57\ufe6b]/g,
    ch => {
      const cp = ch.codePointAt(0);
      if (cp >= 0xff01 && cp <= 0xff5e) {
        return String.fromCodePoint(cp - 0xfee0);
      }
      if (cp === 0x3000) return ' ';
      /* BUILD 2066 HB (L-1R2): inverted/vertical bang
       * is one toggle, double bang is two — parity
       * cancels where the core toggles (geoip), and an
       * inverse geosite code still carries '!'. Colon
       * U+02D1/U+16EC/U+00F7/U+FE13 fold like the
       * two-dot set. */
      if (cp === 0x203c) return '!!';
      if (cp === 0x00a1 || cp === 0x01c3 || cp === 0xfe15 ||
          cp === 0xfe57) return '!';
      if (cp === 0xfe6b) return '@';
      return ':';
    });
}
function guardKindPattern(kind) {
  return [...kind].map(ch => {
    if (ch === '-') {
      /* BUILD 2066 HB (L-1R2): every dash punctuation
       * (Pd — small em dash U+FE58, two-em dash
       * U+2E3A, wave dash…) beside the minus
       * lookalikes and hyphenation point/swung dash/
       * prolonged sound mark. */
      return GUARD_GAP +
        '[-_\\p{Pd}\\u02d7\\u058a\\u1806\\u2010-\\u2015\\u2027\\u2043\\u2053\\u2212\\u2796\\u2e17\\u30fc\\ufe63]?' +
        GUARD_GAP;
    }
    const homo = GUARD_KIND_HOMOGLYPHS[ch];
    return homo ? '[' + ch + homo + ']' : ch;
  }).join(GUARD_GAP);
}
/* Match a named prefix kind at the start of an already
 * fullwidth-folded token. kinds are tried in order
 * (longest first at the call site). Returns {kind, rest}
 * or null. BUILD 2066 GB: the gap after the FINAL colon
 * is not consumed here — it belongs to the rest, where
 * each caller judges it (literal rests strip it, a
 * regexp rest widens it as a dead atom, quantifier
 * included: 'regexp:\u2063*example\.com$' is the
 * narrow optional-atom rule it spells). Repeated
 * separators still
 * consume whole (': :', '::', '：:'). */
function matchGuardKind(s, kinds) {
  for (const kind of kinds) {
    const m = new RegExp('^' + GUARD_GAP + guardKindPattern(kind) +
      GUARD_GAP + '(?::' + GUARD_GAP + ')*:([\\s\\S]*)$', 'iu').exec(s);
    if (m) return { kind, rest: m[1] };
  }
  return null;
}
function guardStripGap(s) {
  return String(s).replace(new RegExp(
    '(?:' + GUARD_GAP_CLASS + GUARD_GAP_QUANT + ')+',
    'gu'), '');
}
/* BUILD 2066 GB (L-1R): homoglyph fold for a domain/
 * full/keyword rest or a bare suffix token, where the
 * rest is a literal host/substring — 'domain:d\u0435'
 * pooled twelve-deep is the ccTLD enumeration spelled
 * with a Cyrillic е, 'keyword:\u0435xample' is the
 * narrow keyword example. First mapping wins for the
 * ambiguous letters (і->i, ν->n, υ/у->u, γ->r, ς->c);
 * a two-letter label counts as TLD-like under either
 * reading. Never applied to a regexp rest (above). */
const GUARD_HOMOGLYPH_FOLD = (() => {
  const map = new Map();
  for (const [latin, homos] of Object.entries(GUARD_KIND_HOMOGLYPHS)) {
    for (const h of homos) {
      if (!map.has(h)) map.set(h, latin);
      const up = h.toUpperCase();
      if (up.length === 1 && !map.has(up)) map.set(up, latin.toUpperCase());
    }
  }
  return map;
})();
function guardFoldHomoglyphs(s) {
  return [...String(s)].map(ch => GUARD_HOMOGLYPH_FOLD.get(ch) || ch).join('');
}
/* BUILD 2066 IA (L-1R3): a literal rest folds homoglyphs
 * BEFORE the gap strips, because the gap now takes every
 * Lm and a foldable modifier form (ᵉ ᴰ ʰ) spells its
 * letter — strip-first would empty keyword:ᵉˣᵃᵐᵖˡᵉ /
 * domain:ᴰᴱ / geoip:ᶜⁿ, fold-first judges them as
 * example/de/cn while an Lm with no letter fold (ʼ ʹ ˈ)
 * still strips as padding (keyword:.ʼ = keyword:.). */
function guardFoldStripGap(s) {
  return guardStripGap(guardFoldHomoglyphs(s));
}
/* BUILD 2067 (2066 strict Low B-1): empty/malformed
 * rests refuse by name in judging. A segment (host
 * rest, geosite/geoip code, '@' attribute, ext file)
 * is empty when, after the judge's fold+strip, it
 * carries no letter/digit in any script — empty,
 * gap-only (space/ZWSP/non-foldable modifier), or
 * dots/punct-only (domain:.., geosite:cn@!). A real
 * IDN/custom-file code keeps its letters and builds.
 * BUILD 2067 FB (ADV-3): a code/attr segment is also
 * malformed when it carries a ':' after the fold —
 * the folded colon lookalikes arrive here as ':'
 * (guardFoldFullwidth ran first), so geosite:cn@:ads
 * and its fullwidth/U+2236 spellings refuse alike.
 * Host rests and the ext file segment keep the
 * empty-only bar (the file:code cut is the first
 * ':', so a file segment cannot carry one). The
 * checks are plain scans over the already-folded
 * rest (no new quantified pattern), so repeated gap
 * chars stay linear. Class bound at GUARD_GAP. */
function guardSegmentIsEmpty(seg) {
  return !/[\p{L}\p{N}]/u.test(seg);
}
function guardCodeAttrsMalformed(codeAttrs) {
  return codeAttrs.split('@').some(seg =>
    guardSegmentIsEmpty(seg) || seg.includes(':'));
}
function assertGuardRestNotEmpty(tok, empty) {
  if (!empty) return;
  throw new Error('Routing token "' + tok + '" has an empty or ' +
    'malformed rest (empty code, attribute or file, or a \':\' ' +
    'inside a code/attribute segment) — name a real ' +
    'host/code, for example domain:example.com, geosite:cn, ' +
    'geosite:cn@ads, ext:geosite.dat:cn or geoip:cn');
}
/* One domain token's rest, judged in the folded
 * spelling matchGuardKind already accepts, so
 * DOMAIN:, fullwidth and gap-split kinds refuse
 * exactly like the plain spelling. keyword:/regexp:/
 * dotless: and bare tokens are not this class. */
function assertGuardDomainRestNotEmpty(tok) {
  const folded = guardFoldFullwidth(String(tok));
  const m = matchGuardKind(folded,
    ['ext-domain', 'ext-site', 'regexp', 'keyword', 'geosite',
     'dotless', 'domain', 'full', 'ext']);
  if (!m) return;
  if (m.kind === 'domain' || m.kind === 'full') {
    assertGuardRestNotEmpty(tok,
      guardSegmentIsEmpty(guardFoldStripGap(m.rest)));
  } else if (m.kind === 'geosite') {
    assertGuardRestNotEmpty(tok,
      guardCodeAttrsMalformed(guardFoldStripGap(m.rest)));
  } else if (m.kind.startsWith('ext')) {
    const cut = m.rest.indexOf(':');
    assertGuardRestNotEmpty(tok, cut < 0 ||
      guardSegmentIsEmpty(guardFoldStripGap(m.rest.slice(0, cut))) ||
      guardCodeAttrsMalformed(guardFoldStripGap(m.rest.slice(cut + 1))));
  }
}
/* BUILD 2066 FA (adversarial H-2): one IP token judged by
 * core semantics (rule_parser.go ParseIPRules):
 * cutReversePrefix toggles on EACH leading '!' (!!x is x
 * again), geoip: is ext:geoip.dat:<code>, ext:/ext-ip:
 * are file:code with the code's own leading '!'s toggling
 * reverse again, and an inverse category name
 * (geolocation-!cn) is itself a complement set. Spoofed
 * kinds/gaps/fullwidth fold via matchGuardKind above, so
 * 'geo\u200bip：!cn' judges like geoip:!cn while a narrow
 * 'geoip：cn' still builds. Returns
 * {geo, reverse, inverse, key} for a category token,
 * {cidr, reverse, interval} for a CIDR/IP token, or
 * {unknown} for a token the core cannot load as either
 * (dead; never universal on its own). */
function parseIpTokenForGuard(tok) {
  let s = guardFoldFullwidth(String(tok));
  let reverse = false;
  for (;;) {
    const m = new RegExp('^' + GUARD_GAP + '!' + GUARD_GAP, 'u').exec(s);
    if (!m) break;
    reverse = !reverse;
    s = s.slice(m[0].length);
  }
  const km = matchGuardKind(s, ['ext-ip', 'geoip', 'ext']);
  if (km) {
    let file = 'geoip.dat', codeRaw = km.rest, malformed = false;
    if (km.kind !== 'geoip') {
      const cut = km.rest.indexOf(':');
      /* BUILD 2067 (B-1): ext-ip:/ext: need a real
       * file:code split — ext-ip::cn (empty file, the
       * double colon is consumed as kind separator),
       * ext-ip:geoip.dat: (empty code) and a bare
       * ext-ip:geoip.dat refuse by name in the judge. */
      if (cut < 0) malformed = true;
      else {
        file = guardFoldStripGap(km.rest.slice(0, cut)).toLowerCase();
        codeRaw = km.rest.slice(cut + 1);
        if (guardSegmentIsEmpty(file)) malformed = true;
      }
    }
    let codeReverse = false;
    let code = codeRaw;
    for (;;) {
      const m = new RegExp('^' + GUARD_GAP + '!' + GUARD_GAP, 'u').exec(code);
      if (!m) break;
      codeReverse = !codeReverse;
      code = code.slice(m[0].length);
    }
    code = guardFoldStripGap(code).toUpperCase();
    /* BUILD 2067 (B-1) + FB (ADV-3): geoip: / gap-only /
     * bang-only (geoip:!!) / empty '@' segment code, or a
     * ':' inside a code/attr segment (geoip:cn@:ads,
     * ext-ip:geoip.dat::cn; folded colon lookalikes are
     * ':' by now), is malformed whatever the bang parity
     * — ipTokensCoverAll throws the named refusal. */
    if (guardCodeAttrsMalformed(code)) malformed = true;
    return { geo: true, malformed, tok: String(tok),
      reverse: reverse !== codeReverse,
      inverse: code.includes('!'), key: file + ':' + code };
  }
  const interval = ipTokenInterval(guardStripGap(s));
  if (interval) return { cidr: true, reverse, interval };
  return { unknown: true, reverse };
}
/* Interval-union helpers over {start,end} BigInt ranges. */
function guardMergeIntervals(ivs) {
  const sorted = ivs.slice()
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  const out = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    if (last && iv.start <= last.end + 1n) {
      if (iv.end > last.end) last.end = iv.end;
    } else out.push({ start: iv.start, end: iv.end });
  }
  return out;
}
function guardIntervalSize(ivs) {
  return guardMergeIntervals(ivs)
    .reduce((n, iv) => n + (iv.end - iv.start + 1n), 0n);
}
/* BUILD 2063 fix3 (RR2-1) + BUILD 2066 FA (H-2): IP
 * universality by core matcher semantics. One rule's ip
 * list is OR of sub-matchers (ip_matcher.go
 * buildOptimizedIPMatcher): positive CIDRs union,
 * reverse CIDRs complement-of-union (family-scoped),
 * positive categories union, reverse categories
 * complement-of-union. A complement of a named/narrow
 * set is a near-catch-all: !geoip:cn, geoip:!cn,
 * ext-ip:geoip.dat:!cn, !0.0.0.0/1 and !192.168.0.0/16
 * all refuse sole-direct. Genuinely narrow complements
 * still build: !!geoip:cn / !geoip:!cn (parity cancels),
 * !geoip:geolocation-!cn (reverse of an inverse category
 * is the named subset), ext-ip:geoip.dat:cn, !0.0.0.0/0
 * (empty), [!0.0.0.0/1, !128.0.0.0/1] in ONE rule
 * (complement of the union is empty), three negated /2s
 * (complement is the remaining quarter). Reverse-CIDR
 * bar: complement covering >= half its family refuses
 * (a single reverse CIDR always does, /0 aside); a
 * positive half (0.0.0.0/1) stays a deliberate split
 * rule, and positive coverage of a whole family refuses
 * as before. pooled=true takes an array of per-rule
 * token lists pooled ACROSS rules: each rule's matcher
 * set is computed with its own reverse grouping, then
 * the sets union — [!0/1, !128/1] in one rule is empty
 * and pools as empty, while the same pair split across
 * two direct rules is two half-family complements and
 * refuses. */
function ipTokensCoverAll(tokens, pooled) {
  const groups = (pooled ? tokens : [tokens])
    .map(list => (Array.isArray(list) ? list : [])
      .map(parseIpTokenForGuard));
  /* BUILD 2067 (B-1): empty/malformed geo rests refuse
   * by name before coverage is judged (bound at
   * GUARD_GAP). */
  for (const parsed of groups) {
    for (const p of parsed) {
      if (p.malformed) assertGuardRestNotEmpty(p.tok, true);
    }
  }
  for (const parsed of groups) {
    const geo = parsed.filter(p => p.geo);
    /* Positive inverse category = complement set. */
    if (geo.some(p => !p.reverse && p.inverse)) return true;
    /* Reverse categories complement their union: narrow
     * only when the union already contains an inverse
     * category (complement of a near-all set). */
    const negGeo = geo.filter(p => p.reverse);
    if (negGeo.length && !negGeo.some(p => p.inverse)) return true;
  }
  for (const family of [4, 6]) {
    const bits = family === 4 ? 32n : 128n;
    const familySize = 1n << bits;
    const setIvs = [];
    for (const parsed of groups) {
      const cidr = parsed.filter(p => p.cidr);
      const pos = cidr.filter(p => !p.reverse &&
        p.interval.family === family).map(p => p.interval);
      setIvs.push(...pos);
      const neg = cidr.filter(p => p.reverse &&
        p.interval.family === family).map(p => p.interval);
      if (!neg.length) continue;
      const complement = familySize - guardIntervalSize(neg);
      if (complement * 2n >= familySize) return true;
      /* This rule's complement intervals join its set:
       * positive + complement covering the family
       * (0.0.0.0/1 beside [!0/2, !64/2, !128/2]) and
       * pooled sets tiling the family both refuse via
       * the union size below. */
      let next = 0n;
      for (const iv of guardMergeIntervals(neg)) {
        if (iv.start > next) setIvs.push({ start: next, end: iv.start - 1n });
        if (iv.end >= next) next = iv.end + 1n;
      }
      if (next < familySize) {
        setIvs.push({ start: next, end: familySize - 1n });
      }
    }
    if (guardIntervalSize(setIvs) >= familySize) return true;
  }
  return false;
}
/* BUILD 2063 fix3 (RR2-1): every DOTTED probe is a realistic
 * FQDN (labels + a >=2-char TLD, the shape every real internet
 * hostname has). The old set carried 'x.y' — a 1-char TLD no
 * real hostname has — so a sole direct rule
 * regexp:\.[a-z]{2,}$ matched every real FQDN yet missed that
 * one probe and was accepted + compiled. Dotted probes span
 * short/long labels, digits, hyphens, punycode, subdomains and
 * 2..6-char TLDs so a TLD-shape regexp cannot slip between
 * them. Single-label probes stay for the all-hosts check. */
const DOMAIN_PROBE_HOSTS = ['a', 'ab', 'localhost',
  'x.yy', 'a1.bc', 'example.com', 'www.example.org', 'a-b.example.net',
  'gmail.com', 'qq.com', 'microsoft.com',
  '123.example.io', 'xn--nxasmq5b.example.ir', 'z9.q7.example.de',
  'host123.sub.domain.example.xyz', 'mail-server-01.example.top',
  'a1b2c3.example.site', 'node42.example.online',
  'kxmprtvz.example.info', 'q.example.biz', 'w8.example.me',
  'cdn7.assets.example.museum', 'r2-d2.example.travel',
  /* BUILD 2064 (FV-3): non-example SLDs across ccTLD/gTLD
   * space, so the dotted-probe fraction below measures TLD
   * coverage rather than the word "example". */
  'wikipedia.org', 'github.io', 'amazon.de', 'yandex.ru', 'baidu.cn',
  'aparat.ir', 'digikala.com', 'zoom.us', 'bbc.co.uk', 'lemonde.fr',
  'elpais.es', 'corriere.it', 'uol.com.br', 'smh.com.au', 'cbc.ca',
  'nhk.or.jp', 'naver.com', 'kakao.com', 'twitch.tv', 'spotify.com',
  'netflix.com', 'adobe.com', 'oracle.com', 'salesforce.com'];
/* BUILD 2065 F1 (adversarial B-1): RE2 -> JS regexp
 * translation for the probe matcher. The core compiles
 * Go RE2; probing with raw JS RegExp misread every RE2-only
 * spelling as matching nothing, so the all-ccTLD shape
 * spelled [[:lower:]]{2} / \p{L}{2} / \Q.\E[a-z]{2} /
 * \.[a-z]{2}\z / \x{2e}[a-z]{2} / (?-i)\.[a-z]{2} was
 * ACCEPTED on the editor, raw and custom paths while the
 * core compiled it (binary-proven in the review).
 * translateRe2Regexp renders the RE2 constructs JS parses
 * differently, and reports the rest honestly:
 *  - error 'invalid': JS-only / non-RE2 syntax the core
 *    rejects at load (lookahead, lookbehind, backreference,
 *    (?x), \C, \u, \k, unknown letter escapes, bad POSIX
 *    class name, trailing backslash);
 *  - error 'untranslatable': RE2-valid syntax with no exact
 *    JS rendering here (negated POSIX class [:^lower:],
 *    class intersection &&, nested classes, \P… or an
 *    unmapped \p{…} category/script inside a class, an
 *    unmapped \p{…} anywhere).
 * The probe matcher fails CLOSED on either error (matches
 * every probe), so a sole direct rule carrying one refuses
 * as a catch-all; narrowed by a genuinely narrowing group
 * (port 443) it still builds, and the editor validator
 * names 'invalid' patterns instead of letting the core
 * reject them at load. Flag groups are approximated
 * fail-closed: a positive i/m/s anywhere applies to the
 * whole pattern (over-matches probes), a negative-only
 * group ((?-i)…) adds nothing, U (ungreedy) cannot change
 * whether a match exists. \p categories map to their ASCII
 * ranges — probes/templates are ASCII hostnames, and a
 * category with no ASCII range is untranslatable, never
 * silently narrowed. Hex/octal escapes render as the
 * literal character, so \x{2e} / \056 become \. exactly
 * like the plain spelling. */
const RE2_POSIX_CLASSES = {
  alnum: 'A-Za-z0-9', alpha: 'A-Za-z', ascii: '\\x00-\\x7f',
  blank: ' \\t', cntrl: '\\x00-\\x1f\\x7f', digit: '0-9',
  graph: '!-~', lower: 'a-z', print: ' -~',
  punct: '!-/:-@\\[-`{-~', space: '\\t\\n\\v\\f\\r ',
  upper: 'A-Z', word: 'A-Za-z0-9_', xdigit: 'A-Fa-f0-9',
};
const RE2_UNICODE_CLASSES = {
  L: 'A-Za-z', Letter: 'A-Za-z', Lu: 'A-Z', Uppercase_Letter: 'A-Z',
  Ll: 'a-z', Lowercase_Letter: 'a-z', Alphabetic: 'A-Za-z',
  Lowercase: 'a-z', Uppercase: 'A-Z',
  N: '0-9', Number: '0-9', Nd: '0-9', Decimal_Number: '0-9',
  ASCII_Hex_Digit: '0-9A-Fa-f', Hex_Digit: '0-9A-Fa-f',
  White_Space: '\\t\\n\\v\\f\\r ',
};
function re2LiteralChar(ch, inClass) {
  if (inClass) return /[\\\]\[^-]/.test(ch) ? '\\' + ch : ch;
  return /[.*+?^${}()|[\]\\]/.test(ch) ? '\\' + ch : ch;
}
function translateRe2Regexp(pat) {
  const src = String(pat);
  let out = '', flags = '', i = 0, inClass = false, classFresh = false;
  const bad = construct => ({ error: 'invalid', construct });
  const untr = construct => ({ error: 'untranslatable', construct });
  /* One escape at src[i] === '\\'. Returns {text, next} or
   * an error object. */
  const escape = (inCls) => {
    const c = src[i + 1];
    if (c === undefined) return bad('trailing backslash');
    if (!inCls && c === 'Q') {
      const end = src.indexOf('\\E', i + 2);
      const lit = end < 0 ? src.slice(i + 2) : src.slice(i + 2, end);
      return { text: [...lit].map(ch => re2LiteralChar(ch, false)).join(''),
        next: end < 0 ? src.length : end + 2 };
    }
    if (c === 'p' || c === 'P') {
      let name, next;
      if (src[i + 2] === '{') {
        const close = src.indexOf('}', i + 3);
        if (close < 0) return bad('\\' + c + '{…} without closing brace');
        name = src.slice(i + 3, close); next = close + 1;
      } else if (/[A-Za-z]/.test(src[i + 2] || '')) {
        name = src[i + 2]; next = i + 3;
      } else return bad('\\' + c + ' without a category');
      const ranges = RE2_UNICODE_CLASSES[name];
      if (!ranges) return untr('\\' + c + '{' + name + '}');
      if (c === 'P') {
        if (inCls) return untr('\\P{' + name + '} inside a character class');
        return { text: '[^' + ranges + ']', next };
      }
      return { text: inCls ? ranges : '[' + ranges + ']', next };
    }
    if (c === 'x') {
      let cp, next;
      if (src[i + 2] === '{') {
        const close = src.indexOf('}', i + 3);
        const hex = close < 0 ? '' : src.slice(i + 3, close);
        if (!/^[0-9A-Fa-f]+$/.test(hex)) return bad('\\x{…} without hex digits');
        cp = parseInt(hex, 16); next = close + 1;
        if (cp > 0x10ffff) return bad('\\x{' + hex + '} is out of range');
      } else if (/^[0-9A-Fa-f]{2}$/.test(src.slice(i + 2, i + 4))) {
        cp = parseInt(src.slice(i + 2, i + 4), 16); next = i + 4;
      } else return bad('\\x without two hex digits or {…}');
      return { text: re2LiteralChar(String.fromCodePoint(cp), inCls), next };
    }
    if (/[0-9]/.test(c)) {
      /* RE2 octal is exactly three octal digits; \1 is a
       * backreference, which RE2 does not have. */
      const oct = src.slice(i + 1, i + 4);
      if (!/^[0-7]{3}$/.test(oct)) {
        return bad('\\' + c + ' (backreferences do not exist in RE2)');
      }
      return { text: re2LiteralChar(
        String.fromCodePoint(parseInt(oct, 8)), inCls), next: i + 4 };
    }
    if (c === 'a') return { text: '\\x07', next: i + 2 };
    if ('ftnrv'.includes(c)) return { text: '\\' + c, next: i + 2 };
    if ('dDsSwW'.includes(c)) return { text: '\\' + c, next: i + 2 };
    if (c === 'b') return { text: '\\b', next: i + 2 };
    if (!inCls && c === 'B') return { text: '\\B', next: i + 2 };
    if (!inCls && c === 'A') return { text: '^', next: i + 2 };
    if (!inCls && c === 'z') return { text: '$', next: i + 2 };
    if (!/[A-Za-z0-9]/.test(c)) {
      return { text: re2LiteralChar(c, inCls), next: i + 2 };
    }
    return bad('\\' + c + ' is not an RE2 escape');
  };
  while (i < src.length) {
    const c = src[i];
    if (inClass) {
      if (c === ']' && !classFresh) { inClass = false; out += c; i++; continue; }
      /* BUILD 2065 F5: a class-fresh ']' (first member, after
       * an optional '^') is a LITERAL in RE2, but JS parses
       * [^] as the empty negated class (any char) — passing
       * [^]]+ through verbatim made the probe matcher read
       * it as any-char + literal ']'s, so a sole-direct rule
       * matching every hostname was ACCEPTED. Render the
       * literal escaped; the class still needs a later ']'
       * to close, so [^] / [] stay RE2-invalid (unterminated),
       * never synthesized shut. */
      if (c === ']' && classFresh) { classFresh = false; out += '\\]'; i++; continue; }
      classFresh = false;
      if (c === '[' && src[i + 1] === ':') {
        const m = /^\[:(\^?)([a-z]+):\]/.exec(src.slice(i));
        if (!m) return bad('malformed POSIX character class');
        if (!Object.prototype.hasOwnProperty.call(RE2_POSIX_CLASSES, m[2])) {
          return bad('[[:' + m[2] + ':]] is not a POSIX class');
        }
        if (m[1]) return untr('[[:^' + m[2] + ':]]');
        out += RE2_POSIX_CLASSES[m[2]]; i += m[0].length; continue;
      }
      if (c === '[') return untr('nested character class');
      if (c === '&' && src[i + 1] === '&') return untr('character class intersection &&');
      if (c === '\\') {
        const e = escape(true);
        if (e.error) return e;
        out += e.text; i = e.next; continue;
      }
      out += c; i++; continue;
    }
    if (c === '[') {
      inClass = true; classFresh = true; out += c; i++;
      if (src[i] === '^') { out += '^'; i++; }
      continue;
    }
    if (c === '\\') {
      const e = escape(false);
      if (e.error) return e;
      out += e.text; i = e.next; continue;
    }
    if (c === '(' && src[i + 1] === '?') {
      const rest = src.slice(i);
      let m;
      if ((m = /^\(\?P<[A-Za-z0-9_]+>/.exec(rest))) {
        out += '(?:'; i += m[0].length; continue;
      }
      if (/^\(\?P=/.test(rest)) return bad('(?P=name) backreference');
      if (/^\(\?[=!]/.test(rest)) return bad('lookahead (?= / (?!');
      if (/^\(\?<[=!]/.test(rest)) return bad('lookbehind (?<= / (?<!');
      if ((m = /^\(\?<[A-Za-z0-9_]+>/.exec(rest))) {
        out += '(?:'; i += m[0].length; continue;
      }
      if (rest.startsWith('(?:')) { out += '(?:'; i += 3; continue; }
      if ((m = /^\(\?([A-Za-z]*)(?:-([A-Za-z]*))?([:)])/.exec(rest))) {
        const add = m[1] || '', remove = m[2] || '';
        if (!add && !remove) return bad('(?…) group');
        for (const f of add + remove) {
          if (!'imsU'.includes(f)) {
            return bad('flag "' + f + '" (RE2 flags are i, m, s, U)');
          }
        }
        for (const f of add) {
          if ('ims'.includes(f) && !flags.includes(f)) flags += f;
        }
        out += m[3] === ':' ? '(?:' : '';
        i += m[0].length; continue;
      }
      return bad('(?…) group');
    }
    out += c; i++;
  }
  if (inClass) return bad('unterminated character class');
  return { source: out, flags };
}
const RE2_COMPILED_CACHE = new Map();
const RE2_MATCH_CACHE = new Map();
/* BUILD 2066 (2065 strict Low, H-1R3-L class): the FV-3
 * guard judges a regexp by its INTENT, widening the two
 * spellings that are dead in the core only by accident of
 * its matcher, so a sole-direct catch-all spelled that way
 * refuses like the plain spelling. Compiled output is
 * never touched — this is guard-side judging only.
 *  (1) Case: the core lowercases the DOMAIN before the
 *      regex match (router condition.go MatchAny(
 *      strings.ToLower(domain))) and compiles the pattern
 *      verbatim, so \.[A-Z]{2}$ / [[:upper:]] / \p{Lu}
 *      match nothing. Fold positive uppercase literals
 *      and class members to lowercase for judging
 *      (example\.DE$ stays narrow). NOT a blanket i flag:
 *      that would NARROW [^A-Z] (which matches the
 *      lowercased domain in the core and must keep
 *      matching probes), so negated classes and escapes
 *      (\S, \W, \B…) pass through verbatim.
 *  (2) Dead whitespace: a mandatory literal-whitespace /
 *      \s / zero-width atom (leading 'regexp: \.[a-z]{2}$',
 *      internal '\. [a-z]{2}$', '[\s]\.…') can never match
 *      a hostname. Widen such an atom (quantifier included)
 *      to optional for judging; a genuinely narrow pattern
 *      carrying one (foo bar\.example\.com) stays narrow,
 *      and one narrowed by another group (port 443) still
 *      builds. Mixed classes ([a-z ], [^ ]) are untouched:
 *      their other members already face the probes.
 * Enumeration judging strips the same atoms instead
 * (regexpEnumerationLabels), so '\. (de|fr|…12)$' counts.
 * BUILD 2066 FA (adversarial LM-2): the whitespace ESCAPES
 * are the same dead atom spelled \t \n \r \v \f \a (the
 * translator renders \a as \x07, hex/octal spellings as
 * the literal control char), and [^\S] is a whitespace-
 * only class (negation of non-whitespace; any negated
 * class carrying \S is a subset of whitespace, possibly
 * empty). All widen/strip identically, pooled halves
 * included. A group of only dead atoms ((?:\t), (\t|\n))
 * widens whole. [^\s] / [^ ] stay live and untouched:
 * they match hostname characters and face the probes.
 * BUILD 2066 GB (round-2 L-1R): a mandatory INVISIBLE
 * atom is the same dead atom — '\u180e\.[a-z]{2}$',
 * '\u2063…', '\u034f…', '\ufe0f…' built sole-direct on
 * the editor path because deadCp knew only FA's finite
 * zero-width set. deadCp now takes the whole invisible
 * class the kind gap takes (Cf format chars, Mn/Me
 * combining marks incl. variation selectors, blank
 * fillers), so literal, class ([<U+2063><U+180E>],
 * [<U+FE00>-<U+FE0F>] ranges), group/alternation,
 * quantified, hex-escape (\x{2063} renders literal in
 * the translator), pooled-half and enumeration-strip
 * spellings all widen/strip exactly like whitespace.
 * A narrow pattern carrying one (example<U+2063>\.com$,
 * cafe<U+0301>\.example\.com$) stays narrow, a mixed
 * class ([a<U+2063>]\.…) and a negated class
 * ([^<U+2063>]\.…) stay live and face the probes, and
 * \p{Cf} / \p{Mn} class spellings stay untranslatable
 * in the translator, failing closed as before.
 * BUILD 2066 HB (round-3 L-1R2): deadCp takes the
 * widened gap class whole (Cc incl. NEL, Co private
 * use, Cn unassigned, Cs lone surrogate, U+00B7), so
 * a mandatory '\u0085\.[a-z]{2}$' / '\ue000…' /
 * '·…' atom widens/strips like the GB invisibles,
 * and the atom quantifier takes its possessive
 * suffix ('\u2063++…' — RE2-valid, JS-invalid, so it
 * failed closed even when narrow before). Mc stays
 * live literal content, per the bound at GUARD_GAP.
 * BUILD 2066 IA (round-4 L-1R3): deadCp takes every
 * Lm with the gap class, so a mandatory 'ʼ\.[a-z]{2}$'
 * atom/class widens/strips like the HB class while a
 * specific 'hawaiʼ\.example\.com$' stays narrow and a
 * negated [^ʼ] class stays live. */
function widenDeadWhitespaceAtoms(source, strip) {
  const src = String(source);
  const quantifierAt = (s, j) => {
    const m = /^(\+|\*|\?|\{\d+(?:,\d*)?\})[?+]?/.exec(s.slice(j));
    return m ? m[0].length : 0;
  };
  const DEAD_INVISIBLE_RE =
    /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Lm}\p{Mn}\p{Me}\u00b7]/u;
  const deadCp = cp => {
    if (cp <= 0x20 || cp === 0x7f || cp === 0x115f ||
        cp === 0x1160 || cp === 0x2800 || cp === 0x3164 ||
        cp === 0xffa0 || (cp >= 0x180b && cp <= 0x180e)) {
      return true;
    }
    const ch = String.fromCodePoint(cp);
    return /\s/.test(ch) || DEAD_INVISIBLE_RE.test(ch);
  };
  const ESC_CP = { a: 7, t: 9, n: 10, v: 11, f: 12, r: 13 };
  /* Index of the ']' closing the class at s[i] === '[',
   * respecting escapes and a class-fresh literal ']'
   * (the translator renders it escaped). -1 if none. */
  const classEnd = (s, i) => {
    let j = i + 1;
    if (s[j] === '^') j++;
    if (s[j] === ']') j++;
    while (j < s.length && s[j] !== ']') {
      if (s[j] === '\\') j++;
      j++;
    }
    return j < s.length ? j : -1;
  };
  /* One class member at s[j]: {len, esc, cp}. esc is the
   * escape letter (or 'x' with cp from \xHH); cp is the
   * codepoint for literal/escape-char members, else -1. */
  const classAtom = (s, j) => {
    if (s[j] === '\\') {
      const e = s[j + 1];
      if (e === 'x' && /^[0-9A-Fa-f]{2}$/.test(s.slice(j + 2, j + 4))) {
        return { len: 4, esc: 'x', cp: parseInt(s.slice(j + 2, j + 4), 16) };
      }
      return { len: 2, esc: e,
        cp: Object.prototype.hasOwnProperty.call(ESC_CP, e) ? ESC_CP[e] : -1 };
    }
    const cp = s.codePointAt(j);
    return { len: String.fromCodePoint(cp).length, esc: '', cp };
  };
  const classIsDead = inner => {
    const negated = inner.startsWith('^');
    const body = negated ? inner.slice(1) : inner;
    if (!body) return false;
    const members = [];
    let j = 0;
    while (j < body.length) {
      const a = classAtom(body, j);
      j += a.len;
      if (body[j] === '-' && j + 1 < body.length) {
        const b = classAtom(body, j + 1);
        members.push({ range: [a, b] });
        j += 1 + b.len;
      } else members.push({ atom: a });
    }
    if (negated) {
      /* [^\S…] matches whitespace only (or nothing);
       * [^\s\S] / [^\d\D] / [^\w\W] match nothing. */
      const escs = new Set(members.filter(m => m.atom && m.atom.esc)
        .map(m => m.atom.esc));
      return escs.has('S') ||
        (escs.has('s') && escs.has('S')) ||
        (escs.has('d') && escs.has('D')) ||
        (escs.has('w') && escs.has('W'));
    }
    return members.every(m => {
      if (m.atom) {
        return m.atom.esc === 's' ||
          (m.atom.cp >= 0 && deadCp(m.atom.cp));
      }
      const [a, b] = m.range;
      if (a.cp < 0 || b.cp < 0 || b.cp < a.cp) return false;
      for (let cp = a.cp; cp <= b.cp; cp++) {
        if (!deadCp(cp)) return false;
      }
      return true;
    });
  };
  /* A pattern fragment made only of dead atoms / dead
   * classes / dead groups (alternation branches each
   * dead-only), quantifiers allowed. */
  const fragmentIsDead = s => {
    if (!s) return false;
    let i = 0, saw = false;
    while (i < s.length) {
      const c = s[i];
      if (c === '|') { i++; continue; }
      if (c === '[') {
        const j = classEnd(s, i);
        if (j < 0 || !classIsDead(s.slice(i + 1, j))) return false;
        i = j + 1 + quantifierAt(s, j + 1);
        saw = true;
        continue;
      }
      if (c === '(') {
        const g = groupSpan(s, i);
        if (!g || !fragmentIsDead(g.inner)) return false;
        i = g.end + quantifierAt(s, g.end);
        saw = true;
        continue;
      }
      if (c === '\\') {
        const e = escapeAtom(s, i);
        if (!e.dead) return false;
        i += e.len + quantifierAt(s, i + e.len);
        saw = true;
        continue;
      }
      const cp = s.codePointAt(i);
      if (!deadCp(cp)) return false;
      i += String.fromCodePoint(cp).length;
      i += quantifierAt(s, i);
      saw = true;
    }
    return saw;
  };
  /* Group at s[i] === '(': {end (past ')'), inner} with
   * the (?: prefix unwrapped; null if unbalanced. */
  const groupSpan = (s, i) => {
    let depth = 0, j = i;
    while (j < s.length) {
      const c = s[j];
      if (c === '\\') { j += 2; continue; }
      if (c === '[') {
        const e = classEnd(s, j);
        if (e < 0) return null;
        j = e + 1;
        continue;
      }
      if (c === '(') depth++;
      else if (c === ')') {
        depth--;
        if (!depth) {
          let inner = s.slice(i + 1, j);
          if (inner.startsWith('?:')) inner = inner.slice(2);
          return { end: j + 1, inner };
        }
      }
      j++;
    }
    return null;
  };
  /* Escape at s[i] === '\\': {len, dead}. The translator
   * renders \a as \x07 and hex/octal whitespace as the
   * literal char, so \t\n\r\v\f\s (+ a raw \a) and \x07
   * are the dead escape spellings here. */
  const escapeAtom = (s, i) => {
    if (s.startsWith('\\x07', i)) return { len: 4, dead: true };
    const e = s[i + 1];
    return { len: 2, dead: 'stnrvfa'.includes(e || '') };
  };
  let out = '', i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '[') {
      const j = classEnd(src, i);
      if (j >= 0 && classIsDead(src.slice(i + 1, j))) {
        const q = quantifierAt(src, j + 1);
        out += strip ? '' : (q ? '(?:\\s)*' : '(?:\\s)?');
        i = j + 1 + q;
      } else {
        const end = j >= 0 ? j + 1 : src.length;
        out += src.slice(i, end);
        i = end;
      }
      continue;
    }
    if (c === '(') {
      const g = groupSpan(src, i);
      if (g && fragmentIsDead(g.inner)) {
        const q = quantifierAt(src, g.end);
        out += strip ? '' : (q ? '(?:\\s)*' : '(?:\\s)?');
        i = g.end + q;
        continue;
      }
      out += c;
      i++;
      continue;
    }
    if (c === '\\') {
      const e = escapeAtom(src, i);
      if (e.dead) {
        const q = quantifierAt(src, i + e.len);
        out += strip ? '' : (q ? '(?:\\s)*' : '(?:\\s)?');
        i += e.len + q;
      } else {
        out += src.slice(i, i + e.len);
        i += e.len;
      }
      continue;
    }
    const cp = src.codePointAt(i);
    if (deadCp(cp)) {
      /* Literal whitespace / zero-width / control char. */
      const len = String.fromCodePoint(cp).length;
      const q = quantifierAt(src, i + len);
      out += strip ? '' : (q ? '(?:\\s)*' : '(?:\\s)?');
      i += len + q;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}
function foldRegexpCaseForGuard(source) {
  const src = String(source);
  const fold = ch => {
    const lo = ch.toLowerCase();
    return lo.length === 1 ? lo : ch;
  };
  let out = '', i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      out += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === '[') {
      let j = i + 1;
      const negated = src[j] === '^';
      if (negated) j++;
      if (src[j] === ']') j++;
      while (j < src.length && src[j] !== ']') {
        if (src[j] === '\\') j++;
        j++;
      }
      const cls = src.slice(i, Math.min(j + 1, src.length));
      out += negated ? cls : cls.replace(/\\[\s\S]|[^\\]/g,
        m => m.length === 2 ? m : fold(m));
      i = j + 1;
      continue;
    }
    out += fold(c);
    i++;
  }
  return out;
}
function compiledRe2Regexp(pat) {
  if (RE2_COMPILED_CACHE.has(pat)) return RE2_COMPILED_CACHE.get(pat);
  const tr = translateRe2Regexp(pat);
  let re = null;
  if (!tr.error) {
    try {
      re = new RegExp(
        foldRegexpCaseForGuard(widenDeadWhitespaceAtoms(tr.source)),
        tr.flags);
    } catch { re = null; }
  }
  if (RE2_COMPILED_CACHE.size > 512) RE2_COMPILED_CACHE.clear();
  RE2_COMPILED_CACHE.set(pat, re);
  return re;
}
function domainTokenMatchesHost(tok, host) {
  /* RR2-1: geosite:geolocation-!cn (inverse category, also
   * with an @attr suffix) matches nearly every non-CN domain —
   * a '!' in the CODE makes it a complement/universal.
   * BUILD 2066 FA: an attr '!' (geosite:cn@!cn) is a
   * required-attr key in the core (parseGeoSiteRule splits
   * code@attrs; the loader filters domains carrying every
   * named attr) — it narrows, never widens, so a narrow
   * category with an @!attr subset still builds. Plain
   * categories (geosite:category-ads-all, geosite:cn)
   * stay narrowing. Tokens here are guard-normalized
   * (ext family canonicalized to geosite: by
   * normalizeDomainTokenForGuard). */
  if (tok.startsWith('geosite:')) {
    return tok.slice(8).split('@')[0].includes('!');
  }
  if (tok.startsWith('keyword:')) return host.includes(tok.slice(8).toLowerCase());
  if (tok.startsWith('full:')) return host === tok.slice(5).toLowerCase();
  if (tok.startsWith('domain:')) {
    const d = tok.slice(7).toLowerCase();
    return host === d || host.endsWith('.' + d);
  }
  if (tok.startsWith('regexp:')) {
    /* BUILD 2065 F1 (B-1): probe through the RE2 translator
     * above. An untranslatable or non-RE2 pattern matches
     * EVERY probe (fail closed): the gate cannot prove it
     * narrow, so a sole direct rule refuses rather than
     * compiling blind in the core. */
    const pat = tok.slice(7);
    const key = pat + '\n' + host;
    if (RE2_MATCH_CACHE.has(key)) return RE2_MATCH_CACHE.get(key);
    const re = compiledRe2Regexp(pat);
    const hit = re ? re.test(host) : true;
    if (RE2_MATCH_CACHE.size > 20000) RE2_MATCH_CACHE.clear();
    RE2_MATCH_CACHE.set(key, hit);
    return hit;
  }
  return host.includes(tok.toLowerCase()); // raw bare token = Xray keyword semantics
}
/* BUILD 2065 F1 (M-2): enumeration counting only counts
 * TLD-like labels — a 2-letter label (ccTLD shape) or a
 * common gTLD below. >=12 arbitrary keywords / intranet
 * labels (keyword:alpha…lima, domain:<intranet-label>,
 * keyword:.<word>) are narrow rules, not a TLD
 * enumeration, and no longer refuse. The list is the
 * major delegated gTLDs; enumerating >=12 obscure gTLDs
 * outside it stays a documented residual (it directs
 * obscure-TLD traffic only). ccTLD and major-gTLD labels
 * count under the alternation grammar expanded in
 * regexpEnumerationLabels below (F1 + F2a + F3 H-1R3
 * bounded exact branch expansion + F4 H-1R4
 * quantifier-aware pre-strips / sound pruning); branch cores
 * outside that grammar stay a residual (precise bound
 * at domainTokensCoverAll). Reserved/
 * intranet labels (local, internal, corp, home, lan,
 * example, test,
 * invalid) are deliberately absent. */
const COMMON_GTLDS = new Set(('com net org io co me tv cc biz info xyz top ' +
  'site online store shop app dev page blog news tech pro mobi name asia tel ' +
  'travel museum jobs aero coop edu gov mil int arpa onion moe cam ' +
  'academy agency apartments associates audio autos band bar bargains beauty ' +
  'beer berlin best bet bid bike bingo bio black blue boats bond boutique ' +
  'builders business buzz cafe camera camp capital cards care careers cars ' +
  'casa cash casino catering center ceo charity chat cheap christmas church ' +
  'city claims cleaning clinic clothing cloud club codes coffee college ' +
  'community company computer condos construction consulting contact ' +
  'contractors cooking cool country coupons courses credit cricket cruises ' +
  'dad dance date dating day deals degree delivery democrat dental dentist ' +
  'design diamonds digital direct directory discount doctor dog domains ' +
  'download earth education email energy engineer engineering enterprises ' +
  'equipment estate events exchange expert exposed express fail faith family ' +
  'fans farm fashion feedback finance financial fish fishing fitness flights ' +
  'florist flowers fly foo football forsale forum foundation fun fund ' +
  'furniture futbol fyi gallery game games garden gay gifts gives glass ' +
  'global gmbh gold golf graphics gratis green gripe group guide guitars ' +
  'guru hair haus health healthcare help hiphop hockey holdings holiday ' +
  'homes horse hospital host hosting house how icu immo immobilien ' +
  'industries ink institute insure international investments jewelry kaufen ' +
  'kim kitchen land lawyer lease legal life lighting limited limo live ' +
  'living llc loan loans lol love ltd luxe luxury maison management market ' +
  'marketing markets mba media memorial men menu mint moda mom money ' +
  'monster mortgage motorcycles movie nagoya navy network ninja now ' +
  'observer okinawa one ong organic paris partners parts party pet pharmacy ' +
  'photo photography photos pics pictures pink pizza place plumbing plus ' +
  'poker porn press productions promo properties property protection pub ' +
  'qpon quebec racing radio realty recipes red rehab reisen rentals repair ' +
  'report republican restaurant review reviews rip rocks rodeo rugby run ' +
  'sale salon sarl school schule science security select services sex sexy ' +
  'shoes shopping show singles ski soccer social software solar solutions ' +
  'soy space storage stream studio style sucks supplies supply support surf ' +
  'surgery systems tattoo tax taxi team technology tennis theater theatre ' +
  'tickets tienda tips tires today tokyo tools tours town toys trade ' +
  'training tube university uno vacations vegas ventures versicherung vet ' +
  'viajes video villas vin vip vision vodka vote voting voyage watch web ' +
  'webcam website wedding wiki win wine work works world wow wtf yoga zone ' +
  'cat xxx post geo kids adult airforce army lawyer navy vet').split(' '));
function isTldLikeLabel(label) {
  return /^[a-z]{2}$/.test(label) || COMMON_GTLDS.has(label);
}
/* BUILD 2065 F1+F2a+F3 (H-1/H-1R3): TLD-enumeration
 * labels inside
 * a regexp, under the alternation spellings the reviews
 * proved: [.](de|fr|…)$, \.(de|fr|…)\.?$, \.(de|fr|…)(?:$),
 * per-TLD alternatives \.de$|\.fr$|…, nested groups
 * \.((de)|(fr)|…)$, dot-inside branches (\.de|\.fr)$,
 * bare alternation (de|fr|…)$, \b endings, optional
 * second-level suffixes, [d][e] single-char classes,
 * trailing end-anchor alternation groups
 * \.(de|…)(\.|$) / ($|\.) / (\b|$) (any trailing group
 * with a bare-end branch — $, \b, empty, trailing dot —
 * comes off, since the enumeration then matches the bare
 * host), an OPTIONAL named prefix before a generic SLD
 * ^(www\.)?[^.]+\.(de|…)$ and its empty-branch form
 * ^(www\.|)[^.]+\.(de|…)$ (groups that may match empty
 * are absent for prefix genericity, nested ones too,
 * and a factored prefix alternation is generic when
 * any alternative is; a mandatory www\./mail\. stays
 * specific), and branch cores under the F3 bounded
 * exact expansion (regexpBranchLabels): per-char and
 * single-char groups (d)e / ((d))e, exact factored
 * alternation d(e|k|z)|f(r|i)|… and cross products,
 * duplicate-char classes [dd][ee], bounded quantifiers
 * d{0,1}e, optional separators d-?e / d\.?e,
 * duplicate-branch groups (d|d)e, and under F4
 * H-1R4 quantifier-aware pre-strips: optional/
 * quantified leading dot \.?(de|…) / [.]?(…) /
 * \.{0,1}(…) / \.*(…) / \.+(…), optional group
 * suffix \.(de|…)(com)? / (com)* / (com){0,1} /
 * (com|net)? / ([a-z])? (mandatory (com)+ stays
 * accepted), and exact factored common-gTLD
 * enumeration \.(c(om|o)|n(et|ews)|…) under sound
 * substring pruning.
 * RE2 spellings of the dot/labels normalise too (the
 * pattern is read through the translator first, so
 * \Q.\E / \x{2e} / \144 spellings normalise, and the
 * source is lowercased, so case variants count once).
 * A trailing alternation group only counts when what
 * precedes it is generic (empty, ^, .*, [^.]+, \.co —
 * no literal label of 3+ letters outside optional
 * groups): a specific-SLD enumeration
 * ^example\.(de|uk|…12)$ (also with a trailing
 * (\.|$)), ^(www\.)?example\.(de|…)$, and a subdomain
 * alternation (www|mail|…)\.example\.com stay narrow
 * and accepted. Only TLD-like branch labels count
 * (M-2 above). Branch cores outside the exact
 * expansion grammar (class shapes with >2 distinct
 * chars, wildcard-dot cores, expansion over budget)
 * are a residual, bounded at domainTokensCoverAll —
 * not "every spelling counts". A complete expansion
 * is exact-or-false (F4): unmodelled atoms, orphaned
 * quantifiers and off-edge anchors yield
 * complete:false, never empty-but-complete. */
function splitTopLevelAlternation(s) {
  const parts = [];
  let depth = 0, inClass = false, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') inClass = true;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '|' && depth === 0) {
      parts.push(s.slice(start, i)); start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}
function matchingParenOpen(s, closeIdx) {
  let depth = 0, inClass = false;
  for (let i = closeIdx; i >= 0; i--) {
    const c = s[i];
    if (i > 0 && s[i - 1] === '\\' && s[i - 2] !== '\\') continue;
    if (inClass) { if (c === '[') inClass = false; continue; }
    if (c === ']') inClass = true;
    else if (c === ')') depth++;
    else if (c === '(') { depth--; if (depth === 0) return i; }
  }
  return -1;
}
function unwrapRegexpGroup(s) {
  let t = s.trim();
  for (;;) {
    const m = /^\(\?(?::|[a-z]*-[a-z]*:|[a-z]+:|p<[a-z0-9_]+>|<[a-z0-9_]+>)/.exec(t) ||
      (/^\(/.test(t) ? { 0: '(' } : null);
    if (!m) return t;
    /* F3 H-1R3: only a string ENDING in ) can be a
     * whole group — (d)e is a group plus a char, and
     * matchingParenOpen on its last char wrongly
     * reported the (d) open, slicing it to "d)". */
    if (!t.endsWith(')') ||
        matchingParenOpen(t, t.length - 1) !== 0) return t;
    t = t.slice(m[0].length, -1).trim();
  }
}
/* F2a H-1: a branch that matches the bare end of the
 * host — $, \b, empty, or an optional/mandatory trailing
 * dot (FQDN spelling). A trailing group carrying such a
 * branch lets whatever precedes it match the bare host,
 * so stripEnd removes the whole group whatever its other
 * branches are ((\.|$), ($|\.), (\b|$), ($|\..+), …). */
function regexpBranchIsBareEnd(branch) {
  const t = unwrapRegexpGroup(branch.trim());
  return /^(\$|\\b|\\z)?$/.test(t) ||
    /^(?:\\\.|\[\.\])\??\$?$/.test(t) ||
    /^(?:\\\.|\[\.\])\$?$/.test(t);
}
function regexpGroupHasBareEndBranch(inner) {
  return splitTopLevelAlternation(inner)
    .some(b => regexpBranchIsBareEnd(b));
}
/* BUILD 2065 F3 (H-1R3): grammar-complete branch
 * expansion. Instead of normalising spellings one by
 * one (rounds 1-3 each closed the named rows and left
 * the next spelling open), a branch core is parsed as
 * a small regex AST — alternation, concatenation,
 * groups, quantifiers, small classes, literals,
 * escapes — and its exact language is expanded to a
 * set of candidate label strings; only TLD-like
 * labels count. This closes by construction: group
 * on one char (d)e / (?:d)e / ((d))e, exact factored
 * alternation d(e|k|z)|f(r|i)|…, cross products
 * (d|f)(e|r), duplicate-char classes [dd][ee],
 * bounded quantifiers d{0,1}e / d{1,2}e / d{0,2}e,
 * optional separators d-?e / d\.?e, duplicate-branch
 * groups (d|d)e / d(e|e), empty branches (d|)e.
 * F4 H-1R4: pre-strips are quantifier-aware (a leading
 * dot atom is stripped only unquantified — \.?(de|…),
 * [.]?(…), \.{0,1}(…), \.*(…), \.+(…) expand as the
 * quantified atom they are, never an orphaned quantifier
 * parsed as a literal), and pruning is sound for
 * factored long labels (below).
 * Partial strings that can never become a TLD-like
 * label are pruned: a partial survives iff it is a
 * substring of .L. for a TLD-like label L (any
 * 2-letter ccTLD shape, or a common gTLD), so every
 * fragment of a counted final string (L, .L, L., .L.)
 * survives — factored suffixes ews/nline/nfo/ech/ite/
 * hop in n(et|ews) / o(rg|nline) / … count exactly
 * like the plain enumeration, and per-branch trailing
 * dots (de\.|fr\.|…) count as the FQDN form. The
 * fragment universe is bounded (~7k common-gTLD
 * substrings + ccTLD-shape fragments). Constructs outside
 * the exact grammar BAIL that atom — a character
 * class with >2 distinct chars ([a-z], [a-m], [^.]),
 * the wildcard dot, \d\w\s classes, interior anchors
 * — with definite-subset semantics: a bailed
 * alternation branch contributes nothing, an optional
 * bailed atom contributes its empty path, a mandatory
 * bailed atom makes the concatenation contribute
 * nothing. Every counted label is therefore really
 * matched by the branch, and the class-shape residual
 * (\.[a-m]{2}$, per-branch d[a-z] — governed by the
 * 18/26 template bar, not enumeration) is preserved.
 * `complete` means the expansion is exact for label
 * purposes; callers then skip the legacy nested-group
 * recursion, which false-counted x(de|fr|…) as de/fr
 * and co\.uk as uk. Incomplete branches still get
 * the legacy recursion (generic-prefix shapes like
 * [^.]+\.(de|fr)). A mandatory d\.e stays a
 * second-level label and never collapses to de.
 * F4 H-1R4 exact-or-false: any atom the parser cannot
 * model exactly yields complete:false, never an
 * empty-but-complete expansion — bailed classes /
 * wildcard / alphanumeric escapes, a quantifier char
 * at atom position (orphaned or doubled quantifier),
 * anchors away from the outer edge of their concat
 * (anchor-adjacent derivations may over-count, the
 * fail-safe direction, so they are never claimed
 * exact), depth/budget overflow. */
const COMMON_GTLD_FRAGMENTS = (() => {
  const out = new Set();
  for (const g of COMMON_GTLDS) {
    const w = '.' + g + '.';
    for (let i = 0; i < w.length; i++) {
      for (let j = i + 1; j <= w.length; j++) out.add(w.slice(i, j));
    }
  }
  return out;
})();
function regexpLabelPartialKeep(s) {
  /* Sound pruning (F4 H-1R4): keep s iff it can be a
   * contiguous fragment of a counted final string
   * L / .L / L. / .L. — a substring of .L. for a
   * common gTLD, or a ccTLD-shape fragment (1-2
   * letters with at most the edge dots of .cc.).
   * Every intermediate partial in a derivation of a
   * counted string is such a fragment (concat prefixes
   * and alternation/quantifier sub-strings alike), so
   * no counted label is ever pruned; a dot after
   * letters inside a label (co\.uk, d\.e) still
   * prunes — second-level, never a bare TLD label. */
  return s === '' || COMMON_GTLD_FRAGMENTS.has(s) ||
    /^[a-z]{1,2}$/.test(s) || /^\.[a-z]{1,2}$/.test(s) ||
    /^[a-z]{1,2}\.$/.test(s) || /^\.[a-z]{2}\.$/.test(s);
}
function regexpBranchLabels(branch) {
  let t = unwrapRegexpGroup(branch);
  let forceIncomplete = false;
  /* Trailing end-anchor alternation group on the branch
   * itself: \.de(\.|$) as a per-TLD alternative. Only
   * stripped when it carries no TLD label of its own:
   * \.(de|…|$) IS the enumeration, and de($|uk)
   * carries uk beside the bare end — expansion alone
   * would miss it, so those stay and force the legacy
   * recursion that counts both sides. */
  for (;;) {
    const qm = /([+*?][?+]?|\{\d+(?:,\d*)?\}[?+]?)$/.exec(t);
    const core = qm ? t.slice(0, -qm[0].length) : t;
    if (!core.endsWith(')')) break;
    const open = matchingParenOpen(core, core.length - 1);
    if (open <= 0) break;
    const inner = unwrapRegexpGroup(core.slice(open));
    if (!regexpGroupHasBareEndBranch(inner)) break;
    if (splitTopLevelAlternation(inner)
        .some(b => regexpBranchLabels(b).labels.size > 0)) {
      forceIncomplete = true;
      break;
    }
    t = core.slice(0, open);
  }
  t = t.replace(/\$$/, '').replace(/\\b$/, '')
    .replace(/(?:\\\.|\[\.\])\?$/, '').replace(/(?:\\\.|\[\.\])$/, '');
  t = unwrapRegexpGroup(t);
  /* F4 H-1R4 quantifier-aware leading-dot strip: the
   * dot atom comes off only when UNquantified (\.de,
   * [.]de, wildcard .de — the separator spelling).
   * A quantified leading dot (\.?(de|…), [.]?(…),
   * \.{0,1}(…), \.*(…), \.+(…), lazy forms) stays
   * and expands as the quantified atom it is; the
   * old unconditional strip orphaned the quantifier,
   * which then parsed as a literal and pruned the
   * whole enumeration to empty-but-complete. */
  t = t.replace(/^\^/, '')
    .replace(/^(?:\\\.|\[\.\]|\.)(?![?*+]|\{\d+(?:,\d*)?\})/, '');
  /* Expansion state: {set:Set<string>|null, complete}.
   * set null = bailed atom (unknown language, no
   * definite strings). Budget bounds total cross
   * products; exceeding it bails the whole branch to
   * the legacy recursion (recorded residual). */
  let pos = 0, budget = 200000;
  const bail = () => ({ set: null, complete: false });
  const exact = set => ({ set, complete: true });
  const concatSets = (a, b) => {
    const out = new Set();
    for (const x of a) for (const y of b) {
      if (--budget < 0) throw new Error('expansion budget');
      const s = x + y;
      if (regexpLabelPartialKeep(s)) out.add(s);
    }
    return out;
  };
  const parseClass = () => {
    /* pos at '['; returns exact small set or bail. */
    let i = pos + 1;
    if (t[i] === '^') { /* negated: skip to close, bail */
      const close = classClose(i);
      pos = close < 0 ? t.length : close + 1;
      return bail();
    }
    const close = classClose(i);
    if (close < 0) { pos = t.length; return bail(); }
    const body = t.slice(i, close);
    pos = close + 1;
    const chars = [];
    for (let j = 0; j < body.length; j++) {
      let c = body[j];
      if (c === '\\') {
        const e = body[j + 1];
        if (e === undefined || /[A-Za-z0-9]/.test(e)) return bail();
        c = e; j++;
      }
      if (body[j + 1] === '-' && j + 2 < body.length &&
          body[j + 2] !== ']') {
        let hi = body[j + 2], adv = 2;
        if (hi === '\\') {
          hi = body[j + 3]; adv = 3;
          if (hi === undefined || /[A-Za-z0-9]/.test(hi)) return bail();
        }
        const lo = c.charCodeAt(0), up = hi.charCodeAt(0);
        if (up < lo || up - lo > 2) return bail();
        for (let k = lo; k <= up; k++) chars.push(String.fromCharCode(k));
        j += adv;
      } else chars.push(c);
    }
    const distinct = [...new Set(chars)];
    /* >2 distinct chars is a class SHAPE ([a-z],
     * [a-m]), not an exact enumeration spelling:
     * bail so the 18/26 template bar governs it. */
    if (!distinct.length || distinct.length > 2) return bail();
    return exact(new Set(distinct));
  };
  const classClose = (from) => {
    let i = from;
    if (t[i] === ']') i++; /* literal ] first */
    for (; i < t.length; i++) {
      if (t[i] === '\\') { i++; continue; }
      if (t[i] === ']') return i;
    }
    return -1;
  };
  const parseAtom = (depth) => {
    const c = t[pos];
    if (c === '(') {
      if (depth > 32) { pos = t.length; return bail(); }
      if (t.startsWith('(?:', pos)) pos += 3;
      else if (t[pos + 1] === '?') {
        /* Flag/named groups are normalised away by the
         * RE2 translator before counting; anything else
         * here is unmodelled — bail the whole group. */
        const close = matchingParenClose(t, pos);
        pos = close < 0 ? t.length : close + 1;
        return bail();
      } else pos += 1;
      const inner = parseAlternation(depth + 1);
      if (t[pos] === ')') pos++; else return bail();
      return inner;
    }
    if (c === '[') return parseClass();
    if (c === '\\') {
      const e = t[pos + 1];
      pos += 2;
      if (e === 'b') return { set: new Set(['']), complete: true,
        anchor: true, aStart: true, aEnd: true };
      if (e === undefined || /[A-Za-z0-9]/.test(e)) return bail();
      return exact(new Set([e])); /* \. \- \\ \/ … literal */
    }
    if (c === '^' || c === '$') {
      pos++;
      return { set: new Set(['']), complete: true,
        anchor: true, aStart: true, aEnd: true };
    }
    if (c === '.') { pos++; return bail(); } /* wildcard shape */
    /* F4 H-1R4 exact-or-false: a quantifier char at
     * atom position is an orphaned/doubled quantifier
     * (or possessive suffix), never a literal — bail
     * incomplete instead of expanding a wrong language
     * as complete. A { that is not a quantifier stays
     * the literal RE2 reads it as. */
    if (c === '?' || c === '*' || c === '+' ||
        (c === '{' && /^\{\d+(?:,\d*)?\}/.test(t.slice(pos)))) {
      pos++;
      return bail();
    }
    pos++;
    return exact(new Set([c]));
  };
  const applyQuantifier = (atom) => {
    let min = 1, max = 1;
    const c = t[pos];
    if (c === '?' || c === '*' || c === '+') {
      min = c === '+' ? 1 : 0;
      max = c === '?' ? 1 : Infinity;
      pos++;
    } else if (c === '{') {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(t.slice(pos));
      if (!m) return atom; /* literal { — next atom */
      min = Number(m[1]);
      max = m[2] === undefined ? min
        : m[2] === '' ? Infinity : Number(m[2]);
      pos += m[0].length;
    } else return { ...atom, min: 1 };
    /* Lazy/possessive suffix: same language (HB). */
    if (t[pos] === '?' || t[pos] === '+') pos++;
    if (atom.anchor || max < min) return { ...bail(), min: 1 };
    if (max === 0) {
      return { set: new Set(['']), complete: atom.complete, min: 0 };
    }
    /* Repetition of an anchor-carrying atom puts the
     * anchor between repetitions — inexact (complete
     * false, definite set kept, fail-safe direction). */
    const quantInexact = !!atom.inexactAnchor ||
      (max > 1 && (atom.aStart || atom.aEnd) && !!atom.set &&
        [...atom.set].some(s => s !== ''));
    if (!atom.set) {
      /* Optional bailed atom: empty path is definite. */
      return min === 0
        ? { set: new Set(['']), complete: false, min: 0 }
        : { set: null, complete: false, min };
    }
    /* Repetitions min..max, pruned. Powers stabilise:
     * with '' in the atom set they grow monotonically
     * inside the bounded pruned universe; without it
     * minimum length grows past every label. */
    let power = new Set(['']);
    const out = new Set();
    for (let r = 0; ; r++) {
      if (r >= min) for (const s of power) out.add(s);
      if (r >= max || !power.size) break;
      if (r >= 40) return { set: out, complete: false, min,
        aStart: atom.aStart, aEnd: atom.aEnd, inexactAnchor: true };
      const next = concatSets(power, atom.set);
      if (next.size === power.size &&
          [...next].every(s => power.has(s)) && r >= min) {
        for (const s of next) out.add(s);
        break;
      }
      power = next;
    }
    return { set: out, complete: atom.complete && !quantInexact, min,
      aStart: atom.aStart, aEnd: atom.aEnd,
      inexactAnchor: quantInexact };
  };
  const parseConcat = (depth) => {
    const elems = [];
    while (pos < t.length && t[pos] !== '|' && t[pos] !== ')') {
      elems.push(applyQuantifier(parseAtom(depth)));
    }
    let complete = elems.every(e => e.complete);
    /* Anchors are exact only at a concat edge (de$,
     * ^de, \bde); interior anchors (d$e, d\be) never
     * match a label — bail the definite subset. F4:
     * an anchor carried by a group (d(\b)e, (de\b)e,
     * x(\bde)) is likewise never claimed exact —
     * complete:false with the definite set kept
     * (over-counting is the fail-safe direction; the
     * legacy recursion then also runs). */
    let inexactAnchor = elems.some(e => e.inexactAnchor);
    elems.forEach((e, i) => {
      if (e.anchor && i > 0 && i < elems.length - 1) {
        e.set = null; e.min = 1; complete = false;
      }
      if ((e.aStart && i > 0) ||
          (e.aEnd && i < elems.length - 1)) inexactAnchor = true;
    });
    if (inexactAnchor) complete = false;
    const canEmpty = e => !e.set ? e.min === 0 : e.set.has('');
    let aStart = false, aEnd = false;
    for (const e of elems) {
      if (e.aStart) aStart = true;
      if (!canEmpty(e)) break;
    }
    for (let i = elems.length - 1; i >= 0; i--) {
      if (elems[i].aEnd) aEnd = true;
      if (!canEmpty(elems[i])) break;
    }
    if (elems.some(e => !e.set && e.min > 0)) {
      return { set: new Set(), complete: false,
        aStart, aEnd, inexactAnchor };
    }
    let acc = new Set(['']);
    for (const e of elems) {
      acc = concatSets(acc, e.set || new Set(['']));
      if (!acc.size) break;
    }
    return { set: acc, complete, aStart, aEnd, inexactAnchor };
  };
  const parseAlternation = (depth) => {
    let acc = parseConcat(depth);
    while (t[pos] === '|') {
      pos++;
      const next = parseConcat(depth);
      acc = {
        set: new Set([...(acc.set || []), ...(next.set || [])]),
        complete: acc.complete && next.complete,
        aStart: acc.aStart || next.aStart,
        aEnd: acc.aEnd || next.aEnd,
        inexactAnchor: acc.inexactAnchor || next.inexactAnchor,
      };
    }
    return acc;
  };
  let result;
  try {
    result = parseAlternation(0);
    if (pos < t.length) result = { set: result.set || new Set(), complete: false };
  } catch {
    result = { set: new Set(), complete: false };
  }
  const labels = new Set();
  for (const s of result.set || []) {
    /* Counted final forms L / .L / L. / .L. (FQDN
     * trailing dot included, F4 per-branch de\. form). */
    let label = s.startsWith('.') ? s.slice(1) : s;
    if (label.endsWith('.')) label = label.slice(0, -1);
    if (isTldLikeLabel(label)) labels.add(label);
  }
  return { labels, complete: result.complete && !forceIncomplete };
}
function regexpBranchLabel(branch) {
  const { labels } = regexpBranchLabels(branch);
  return labels.size ? [...labels][0] : null;
}
function matchingParenClose(s, openIdx) {
  let depth = 0, inClass = false;
  for (let i = openIdx; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') inClass = true;
    else if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return i; }
  }
  return -1;
}
function stripOptionalRegexpGroups(s) {
  /* F2a H-1 + F3 H-1R3: a group that may match empty
   * cannot make a prefix specific: quantifier-optional
   * ^(www\.)?[^.]+ and empty-branch ^(www\.|)[^.]+ /
   * ^(|www\.)[^.]+ / ^(www\.|mail\.|)[^.]+ are
   * generic (they match bare sld.<cc>), while
   * mandatory ^www\.[^.]+, ^(www\.|mail\.)[^.]+ and
   * ^(www\.|)example\. stay specific. Optional/empty
   * groups nested inside mandatory groups strip too
   * (^((www\.)?[^.]+), ^((www\.|))[^.]+), so the scan
   * descends into groups instead of skipping them. */
  let t = s;
  for (;;) {
    let changed = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === '\\') { i++; continue; }
      if (c === '[') {
        const end = t.indexOf(']', i);
        if (end < 0) return t;
        i = end; continue;
      }
      if (c !== '(') continue;
      const close = matchingParenClose(t, i);
      if (close < 0) return t;
      const rest = t.slice(close + 1);
      const qm = /^([?*][?+]?|\{0(?:,\d*)?\}[?+]?)/.exec(rest);
      const inner = unwrapRegexpGroup(t.slice(i, close + 1));
      const emptyBranch = splitTopLevelAlternation(inner)
        .some(b => b.trim() === '');
      if (qm || emptyBranch) {
        const anyQ = /^([+*?]\??|\{\d+(?:,\d*)?\}\??)/.exec(rest);
        t = t.slice(0, i) +
          rest.slice(qm ? qm[0].length : anyQ ? anyQ[0].length : 0);
        changed = true;
        break;
      }
      /* Descend: an optional/empty group may nest
       * inside this mandatory one. */
    }
    if (!changed) return t;
  }
}
function regexpPrefixIsGeneric(prefix) {
  /* Literal letter runs outside classes/escapes and
   * outside optional/empty-branch groups: a run of 3+
   * letters is a named label (example, www, mail) and
   * makes the rule specific; 2-letter runs (co, xn)
   * and class/escape machinery stay generic. F3: a
   * factored prefix alternation is generic when ANY
   * alternative is — ^(www\.[^.]+|[^.]+)\.(de|…)
   * matches bare sld.<cc> through its second branch —
   * while ^(www|mail)\.[^.]+\.(de|…) and
   * ^(www|mail)\.example\.(de|…) stay specific. */
  const p = stripOptionalRegexpGroups(prefix).replace(/^\^/, '');
  const branches = splitTopLevelAlternation(p);
  if (branches.length > 1) {
    return branches.some(b => regexpPrefixIsGeneric(b));
  }
  if (p.startsWith('(')) {
    const close = matchingParenClose(p, 0);
    if (close > 0) {
      const inner = unwrapRegexpGroup(p.slice(0, close + 1));
      const rest = p.slice(close + 1);
      return splitTopLevelAlternation(inner)
        .some(b => regexpPrefixIsGeneric(b + rest));
    }
  }
  let run = 0, inClass = false;
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\') { run = 0; i++; continue; }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') { inClass = true; run = 0; continue; }
    if (/[a-z]/.test(c)) { run++; if (run >= 3) return false; }
    else run = 0;
  }
  return true;
}
const RE2_ENUM_CACHE = new Map();
function regexpEnumerationLabels(pat) {
  if (RE2_ENUM_CACHE.has(pat)) return RE2_ENUM_CACHE.get(pat);
  const labels = new Set();
  const tr = translateRe2Regexp(pat);
  if (tr.error) { RE2_ENUM_CACHE.set(pat, labels); return labels; } // matcher fails closed instead
  const stripEnd = (s) => {
    let t = s;
    for (;;) {
      const before = t;
      t = t.replace(/\$$/, '').replace(/\\b$/, '');
      /* Trailing group: end-anchor / optional-dot /
       * optional second-level suffix groups come off
       * whole, quantifier included. F2a H-1: so does a
       * trailing alternation group with a bare-end
       * branch — (\.|$), ($|\.), (\b|$), ($|\..+) —
       * because the enumeration before it then matches
       * the bare host. A group with no bare-end branch
       * (mandatory second-level suffix (\.uk|\.de))
       * stays. F4 H-1R4: a quantifier is NEVER stripped
       * off a group that stays — the old strip turned
       * an optional suffix (com)? / (com)* / (com){0,1}
       * mandatory, the expansion then concatenated
       * de+com, pruned, and claimed empty-but-complete.
       * Optional/mandatory quantified trailing atoms are
       * handled structurally in process() below. */
      const qm = /([+*?][?+]?|\{\d+(?:,\d*)?\}[?+]?)$/.exec(t);
      const core = qm ? t.slice(0, -qm[0].length) : t;
      if (core.endsWith(')')) {
        const open = matchingParenOpen(core, core.length - 1);
        if (open >= 0) {
          const inner = unwrapRegexpGroup(core.slice(open));
          if (/^(\$|\\b|(\\\.|\[\.\])\??\$?)$/.test(inner) ||
              /* Bare-end alternation suffix comes off
               * here only when it carries no TLD label
               * of its own; \.($|de|fr|…) is the
               * enumeration itself and process() below
               * counts both sides instead. */
              (regexpGroupHasBareEndBranch(inner) &&
                !splitTopLevelAlternation(inner)
                  .some(b => regexpBranchLabels(b).labels.size > 0)) ||
              (qm && /^(\\\.|\[\.\])/.test(inner))) {
            t = core.slice(0, open);
          }
          /* else: group + quantifier stay verbatim. */
        }
      } else if (qm && core.endsWith(']')) {
        /* [.]? / \.? optional trailing dot */
        t = t.replace(/(?:\\\.|\[\.\])\?$/, '');
      }
      t = t.replace(/(?:\\\.|\[\.\])\?$/, '');
      if (t === before) return t;
    }
  };
  /* Start index of the final atom of core (group,
   * class, escape, or single char) — for quantifier-
   * aware trailing-atom handling in process(). */
  const trailingAtomStart = (core) => {
    if (core.endsWith(')')) {
      return matchingParenOpen(core, core.length - 1);
    }
    if (core.endsWith(']')) {
      for (let i = core.length - 2; i >= 0; i--) {
        if (core[i] === '[' &&
            (i === 0 || core[i - 1] !== '\\' ||
             core[i - 2] === '\\')) return i;
      }
      return -1;
    }
    if (core.length >= 2 && core[core.length - 2] === '\\' &&
        core[core.length - 3] !== '\\') return core.length - 2;
    return core.length - 1;
  };
  const process = (raw, depth, target = labels) => {
    if (depth > 6) return;
    const s = stripEnd(raw.trim());
    if (!s) return;
    /* F3 H-1R3: bounded exact expansion of a branch
     * (factored alternation, per-char groups, duplicate
     * classes/branches, bounded quantifiers, optional
     * separators). Complete expansion is authoritative
     * — no legacy recursion, so x(de|fr|…) and co\.uk
     * never false-count. Incomplete branches (class
     * shapes, generic-prefix machinery) still recurse. */
    const addBranch = (b, into = target) => {
      const r = regexpBranchLabels(b);
      for (const x of r.labels) into.add(x);
      if (!r.complete) process(b, depth + 1, into);
    };
    const branches = splitTopLevelAlternation(s);
    if (branches.length > 1) {
      for (const b of branches) addBranch(b);
      return;
    }
    {
      const r = regexpBranchLabels(s);
      for (const x of r.labels) target.add(x);
      if (r.complete) return;
    }
    /* F4 H-1R4 quantified trailing atom, expansion
     * incomplete (generic-prefix machinery): the
     * quantifier is part of the atom, never stripped
     * off it. Optional atom/group (min 0 — (com)?,
     * (com)*, (com){0,1}, (com|net)?, ([a-z])?, x?,
     * [a-z]?) may match empty, so the prefix alone is
     * a definite pattern and its labels count; an
     * optional enumeration group after a generic
     * prefix ([^.]+\.(de|…)?) counts its inner labels
     * instead. The larger candidate wins, so an
     * 11-label enumeration + optional (com|net)? suffix
     * stays 11 (suffix labels are not bare labels) and
     * a generic prefix + 12-label optional group stays
     * 12. Mandatory quantified group (min >= 1 —
     * (de|…)+ enumeration, (com)+ suffix) counts only
     * its inner labels under a generic prefix: the
     * prefix alone never matches bare. */
    {
      const qm = /([?*+][?+]?|\{\d+(?:,\d*)?\}[?+]?)$/.exec(s);
      if (qm) {
        const q = qm[1];
        const min = q[0] === '+' ? 1
          : q[0] === '{' ? Number(/^\{(\d+)/.exec(q)[1]) : 0;
        const core = s.slice(0, -qm[0].length);
        const atomStart = trailingAtomStart(core);
        if (atomStart > 0) {
          const prefix = core.slice(0, atomStart);
          const atom = core.slice(atomStart);
          const innerLabels = () => {
            const into = new Set();
            if (!atom.startsWith('(')) return into;
            const prefixCore = prefix
              .replace(/(?:\\\.|\[\.\]|\.|\?)$/, '')
              .replace(/\(\?:(?:\\\.|\[\.\])\)\?$/, '');
            if (!regexpPrefixIsGeneric(prefixCore)) return into;
            const inner = unwrapRegexpGroup(atom);
            for (const b of splitTopLevelAlternation(inner)) {
              addBranch(b, into);
            }
            return into;
          };
          if (min === 0) {
            /* Both definite sub-patterns: atom absent
             * (prefix alone) and atom present once
             * (prefix + atom). Larger label set wins —
             * never their union, which would count an
             * optional suffix's labels as bare labels. */
            const prefixSet = new Set();
            process(prefix, depth + 1, prefixSet);
            const presentSet = new Set();
            process(prefix + atom, depth + 1, presentSet);
            const best = presentSet.size > prefixSet.size
              ? presentSet : prefixSet;
            for (const x of best) target.add(x);
          } else if (atom.startsWith('(')) {
            for (const x of innerLabels()) target.add(x);
          }
          /* Mandatory quantified non-group atom (x+,
           * [a-z]+, \.+): suffix is mandatory, no bare
           * label counts — fall through to no count. */
          return;
        }
      }
    }
    if (s.endsWith(')')) {
      const open = matchingParenOpen(s, s.length - 1);
      if (open < 0) return;
      const prefix = s.slice(0, open);
      const inner = unwrapRegexpGroup(s.slice(open));
      const innerBranches = splitTopLevelAlternation(inner);
      /* F2a H-1: trailing bare-end alternation group
       * that carries labels — \.(de|…)($|uk),
       * \.($|de|fr|…) — count the enumeration before
       * it (under its own prefix) as well as its own
       * label branches below. */
      if (innerBranches.length > 1 &&
          regexpGroupHasBareEndBranch(inner) && prefix) {
        process(prefix, depth + 1, target);
      }
      if (innerBranches.length > 1) {
        const prefixCore = prefix
          .replace(/(?:\\\.|\[\.\]|\.|\?)$/, '')
          .replace(/\(\?:(?:\\\.|\[\.\])\)\?$/, '');
        if (regexpPrefixIsGeneric(prefixCore)) {
          for (const b of innerBranches) addBranch(b);
        }
        return;
      }
      if (regexpPrefixIsGeneric(prefix)) process(inner, depth + 1, target);
      return;
    }
    /* Expansion above was incomplete (generic-prefix
     * machinery): generic prefix + dot + final label:
     * [^.]*\.de, ^[a-z]+\.de, \b.de (wildcard dot) —
     * but not ^example\.de, and not a literal dotted
     * prefix (co.uk second-level stays second-level). */
    const m = /^(.*)(?:\\\.|\[\.\]|\.)([a-z]{2,})$/.exec(s);
    if (m && isTldLikeLabel(m[2]) && regexpPrefixIsGeneric(m[1]) &&
        !/^\^?[a-z]+(?:\\?\.[a-z]+)*$/.test(m[1])) {
      target.add(m[2]);
    }
  };
  process(widenDeadWhitespaceAtoms(tr.source, true).toLowerCase(), 0);
  if (RE2_ENUM_CACHE.size > 512) RE2_ENUM_CACHE.clear();
  RE2_ENUM_CACHE.set(pat, labels);
  return labels;
}
const DOMAIN_SLD_TEMPLATES = (() => {
  const alphaBase = 'kxmprtvzqxjwg';
  const out = [];
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20, 32]) {
    out.push(alphaBase.repeat(3).slice(0, n));
  }
  out.push('1', '123', '1234567', '1234567890',
    'k-m', 'kxm-prtv', 'kxmprtv-zqx', 'zqx7jkv', '7zqxjkv',
    'www.kxmprtv', 'zqx7.kxmprtv', 'kxm.co');
  return out;
})();
const DOMAIN_SLD_CORE_TEMPLATES =
  ['kxmprtv', 'www.kxmprtv', 'kxm.co', '1234567', 'kxm-prtv'];
/* BUILD 2066 (2065 strict Low, H-1R3-L class): judge a
 * domain token by the kind it NAMES, not only the exact
 * lowercase prefix the core honours. Core prefix parsing
 * is case-sensitive (geodata rule_parser.go HasPrefix), so
 * a custom-config REGEXP:\.[a-z]{2}$ / KEYWORD:. / 'regexp :…'
 * / 'domain: de' falls to the default suffix type and
 * matches nothing — dead, but a catch-all in intent that
 * the guard accepted. Normalizing case-variant prefixes
 * and whitespace around the colon for JUDGING ONLY (the
 * compiled token is verbatim) closes them; a narrow
 * REGEXP:example\.com$ still accepts.
 * dotless: is the core's own expansion, judged exactly:
 * dotless: -> ^[^.]*$ and dotless:<substr> ->
 * ^[^.]*<substr>[^.]*$ with substr inserted RAW into the
 * regex (rule_parser.go) — so dotless: / dotless:foo stay
 * legit single-label narrow rules, while the alternation
 * injection dotless:x|[\s\S]* (universal in the core, not
 * merely fail-safe) refuses like regexp:.* does.
 * BUILD 2066 FA extends the same judging to the ext
 * geosite family (live in the core, H-1) and to
 * zero-width/space inside the kind word, fullwidth
 * colon/letters and double colon (L-1).
 * BUILD 2066 GB (round-2 L-1R) widens the invisible/
 * homoglyph set (at GUARD_GAP) and strips/folds the
 * same padding in a literal rest: 'keyword:.\u2063',
 * 'keyword:\u2063a', pooled 'domain:d\u0435' x12 and
 * bare 'de\u2063' x12 judge as keyword:. / keyword:a /
 * the ccTLD enumeration, while 'keyword:exam\u2063ple',
 * 'domain:example\u2063.com' and 'domain:d\u0435' alone
 * stay narrow. A regexp/dotless rest is never stripped
 * or folded here — its invisible atoms widen in
 * widenDeadWhitespaceAtoms instead.
 * BUILD 2068 (2067 strict High B2067-1): the core strips
 * a single leading dot from a domain/full/bare rest
 * (domain:.de routes www.example.de AND example.de
 * direct, rig-proven on Xray 26.12.8), so pooled
 * domain:.de x12 was the refused ccTLD enumeration
 * spelled with dots and built sole-direct in the custom
 * path (editor/raw refuse the dotted rest as bad domain
 * in validateDomainToken). Judging strips one leading
 * and one trailing dot from domain/bare rests, so .de /
 * de. / .de. count and probe exactly like de; a narrow
 * domain:.example.com judges as domain:example.com and
 * keeps building, token compiled verbatim. A double dot
 * (domain:..de) strips once to .de — core-dead, still
 * not counted. keyword: rests keep their dots here
 * (substring semantics; the enumeration counter strips
 * a keyword leading dot only), geosite/ext codes are
 * not host rests (geosite:.cn is core-dead, never
 * counted).
 * BUILD 2068 round 2 (adversarial Low ADV2068-1): a
 * plain full: rest is EXACT in the core (full:de routes
 * the single label de only, rig-proven), so counting
 * it refused 12 exact intranet names as "all traffic".
 * Only the dotted spelling is a suffix: full:.de
 * routes example.de + www.example.de (bare de no;
 * full:.example.com routes subdomains, not the apex),
 * so it judges as domain:de / domain:example.com —
 * over-approximating only the bare/apex host, which
 * keeps probe, template and enumeration judging
 * fail-closed. full:de. / full:.de. route FQDN-dot
 * hosts only (de. / www.example.de.) and stay exact
 * full: rests, uncounted, like plain full:. */
function guardStripEdgeDots(rest) {
  let s = rest;
  if (s.startsWith('.')) s = s.slice(1);
  if (s.endsWith('.')) s = s.slice(0, -1);
  return s;
}
function normalizeDomainTokenForGuard(tok) {
  /* BUILD 2066 FA (adversarial H-1/L-1): ext:/ext-domain:/
   * ext-site: are the core's geosite prefixes
   * (rule_parser.go ParseDomainRules: geosite: itself is
   * rewritten to ext:geosite.dat:<code>), so an inverse
   * category spelled ext:geosite.dat:geolocation-!cn is
   * LIVE in the core and judges exactly like
   * geosite:geolocation-!cn; a narrow ext:geosite.dat:cn
   * subset still builds. Kind spoofing (zero-width/space
   * inside the kind, fullwidth colon/letters, double
   * colon) folds via matchGuardKind for every kind. */
  const folded = guardFoldFullwidth(String(tok));
  const m = matchGuardKind(folded,
    ['ext-domain', 'ext-site', 'regexp', 'keyword', 'geosite',
     'dotless', 'domain', 'full', 'ext']);
  if (!m) return guardStripEdgeDots(guardFoldStripGap(folded));
  const rest = m.rest;
  if (m.kind === 'dotless') {
    return 'regexp:' + (rest ? '^[^.]*' + rest + '[^.]*$' : '^[^.]*$');
  }
  if (m.kind === 'geosite' || m.kind.startsWith('ext')) {
    /* Canonical geosite:<code@attrs>: for the ext family
     * the file part drops (any file's inverse category
     * judges the same); gap inside code/attrs is spoof
     * padding and strips. The '@' attr part is kept so
     * the matcher can tell code '!' (inverse category)
     * from attr '!' (a required-attr key, narrowing). */
    let codeAttrs = rest;
    if (m.kind.startsWith('ext')) {
      const cut = rest.indexOf(':');
      if (cut >= 0) codeAttrs = rest.slice(cut + 1);
    }
    return 'geosite:' + guardFoldStripGap(codeAttrs);
  }
  if (m.kind === 'keyword') {
    return m.kind + ':' + guardFoldStripGap(rest);
  }
  if (m.kind === 'domain') {
    return 'domain:' +
      guardStripEdgeDots(guardFoldStripGap(rest));
  }
  if (m.kind === 'full') {
    /* ADV2068-1: exactly one leading dot and no trailing
     * dot is the core's suffix spelling — judge it as
     * domain: so it probes/counts as a suffix. Every
     * other full: rest (plain, trailing-dot, both-dots,
     * double-dot) is exact/FQDN-dot/core-dead and keeps
     * its exact full: judging, uncounted below. */
    const r = guardFoldStripGap(rest);
    if (/^\.[^.]/.test(r) && !r.endsWith('.')) {
      return 'domain:' + r.slice(1);
    }
    return 'full:' + r;
  }
  return m.kind + ':' + rest;
}
function domainTokensCoverAll(tokens) {
  if (!tokens.length) return false;
  /* BUILD 2067 (B-1): empty/malformed rests refuse by
   * name before coverage is judged (bound at GUARD_GAP). */
  tokens.forEach(assertGuardDomainRestNotEmpty);
  tokens = tokens.map(normalizeDomainTokenForGuard);
  /* A <=1-char keyword matches nearly every host (the old
   * bar) even if a probe happens to lack that character. */
  if (tokens.some(t => t.startsWith('keyword:') && t.length <= 9)) return true;
  const matches = (host) => tokens.some(t => domainTokenMatchesHost(t, host));
  if (DOMAIN_PROBE_HOSTS.every(matches)) return true;
  const dotted = DOMAIN_PROBE_HOSTS.filter(h => h.includes('.'));
  /* Every dotted FQDN probe matched = every real internet
   * hostname matched (single-label intranet names aside) —
   * the same near-catch-all bar keyword:<1 char> already had. */
  if (dotted.every(matches)) return true;
  /* BUILD 2064 (FV-3) + BUILD 2065 (R-1) + F1 (H-1/M-1/M-2):
   * semantic bars beyond the probe fractions above, any
   * one is near-catch-all:
   *  (a) >= 3/4 of dotted probes matched;
   *  (b) TLD-shape template bar: for some SLD template and
   *      some TLD length 2..24, >= 18 of the 26
   *      repeated-letter spellings (aa…zz, aaa…zzz, …)
   *      matched. 2065 required ALL 5 spellings, so
   *      excluding one letter (\.[b-z]{2}$, \.[a-pr-z]{2}$)
   *      accepted while directing most of ccTLD space
   *      (M-1); the fraction bar refuses every
   *      single-letter exclusion (25/26) and every class
   *      covering >= 18 letters at that length, while a
   *      named-TLD set (domain:ir+cn, com/org/net/io,
   *      \.(moe|cam|app|dev)$) matches ~0 spellings.
   *      Templates are nonsense SLDs spanning alpha
   *      lengths 1..16/20/32, digit, hyphenated,
   *      alpha-digit, www-subdomain and co.<cc>
   *      second-level shapes, so ^[0-9]+\.[a-z]{2}$,
   *      ^[a-z]+-[a-z]+\.[a-z]{2}$, ^[a-z]{10,}\.[a-z]{2}$
   *      refuse too. keyword:/bare tokens are EXCLUDED
   *      from the template matcher (M-2): keyword:www /
   *      keyword:co / keyword:node7 naming a template
   *      label is a deliberate narrow rule, not TLD-shape
   *      evidence — keyword unions still face the probe
   *      fraction, the <=1-char bar and enumeration (c).
   *  (c) TLD enumeration: >= 12 distinct TLD-like
   *      single-label suffixes (domain:<tld> — including
   *      full:.<tld>, judged domain:<tld> in
   *      normalizeDomainTokenForGuard — keyword:.<tld> /
   *      keyword:<tld>, bare <tld> on the raw custom
   *      path; domain/bare rests lose one leading/
   *      trailing dot before counting, BUILD 2068
   *      B2067-1, while plain full:<tld> is exact-only
   *      and a trailing-dot keyword:<tld>. matches
   *      middle-label/FQDN-dot hosts only, so neither
   *      counts, ADV2068-1 — or regexp alternation
   *      branches under the grammar expanded in
   *      regexpEnumerationLabels:
   *      F1 alternation shapes, F2a trailing bare-end
   *      alternation groups (\.|$)/($|\.)/(\b|$) and
   *      optional named prefix ^(www\.)?[^.]+, and F3
   *      bounded exact branch expansion — factored
   *      alternation d(e|k|z)|…, (d)e, [dd][ee],
   *      d{0,1}e, d-?e, (d|d)e — plus empty-branch
   *      optional prefixes ^(www\.|)[^.]+ and factored
   *      generic prefix alternations, and F4
   *      quantifier-aware pre-strips — optional leading
   *      dot \.?(de|…), optional group suffix
   *      \.(de|…)(com)?, exact factored common-gTLD
   *      enumeration under sound substring pruning,
   *      complete exact-or-false). Arbitrary
   *      keywords/intranet labels do not count (M-2).
   * What remains inherent, precisely: enumerations below
   * 12 TLD-like labels; >=12 obscure gTLDs outside the
   * common list; 12 two-letter intranet labels (spelled
   * exactly like ccTLDs, indistinguishable); a TLD-shape
   * class covering < 18/26 repeated spellings at every
   * length (e.g. \.[a-m]{2}$ — half of ccTLD space, and
   * vowel-start shapes); a single TLD length > 24;
   * second-level enumerations (domain:co.uk + …); regexp
   * branch cores outside the exact expansion grammar
   * above (exact small-class shapes with >2 distinct
   * chars inside a branch such as d[a-z] or [def][ghi]
   * spelled per ccTLD, wildcard-dot cores d.e,
   * mandatory-dot branch cores d\.e, a branch
   * expansion over its bounded budget); regexp shapes anchored on SLD
   * forms no template carries (alpha SLD > 32 chars, a
   * mandatory named subdomain word like
   * ^mail\..*\.[a-z]{2}$ or ^www\.[^.]+\.(de|…)$,
   * second levels other than co).
   * They are editor-visible, plain restore resets
   * customRules wholesale, and the legit direct-all
   * preset sits beside them, so none is a silent crafted-
   * backup vector; no finite probe set distinguishes
   * them from a deliberate split-routing rule. An
   * untranslatable RE2 regexp fails closed instead
   * (sole direct refuses; narrowed by port it builds). */
  if (dotted.filter(matches).length * 4 >= dotted.length * 3) return true;
  const tldSuffixes = new Set();
  for (const t of tokens) {
    const tok = String(t).toLowerCase();
    let label = null;
    /* BUILD 2068 (B2067-1 + ADV2068-1): the live suffix
     * spelling full:.de already judged as domain:de in
     * normalizeDomainTokenForGuard, so it counts here
     * with domain: and a mixed dotted-full/domain pool
     * cannot halve its count. Plain full:de is exact
     * single-label only and never counts. keyword:
     * strips a leading dot only (keyword:.de is a live
     * suffix substring and counts); a trailing dot
     * stays on the label (keyword:de. / keyword:.de.
     * match middle-label/FQDN-dot hosts only, rig-
     * proven, so "de." is not TLD-like and uncounted).
     * domain:/bare rests already lost their edge dots
     * in normalizeDomainTokenForGuard — domain:de.
     * counting is the directed 2067 keep. */
    if (tok.startsWith('domain:')) label = tok.slice(7);
    else if (tok.startsWith('keyword:')) {
      label = tok.slice(8).replace(/^\./, '');
    }
    else if (!tok.includes(':')) label = tok; // raw bare = suffix after L-7 normalization
    if (label && isTldLikeLabel(label)) tldSuffixes.add(label);
    if (tok.startsWith('regexp:')) {
      for (const x of regexpEnumerationLabels(String(t).slice(7))) {
        tldSuffixes.add(x);
      }
    }
  }
  if (tldSuffixes.size >= 12) return true;
  const templateMatches = (host) => tokens.some(t =>
    t.includes(':') && !t.startsWith('keyword:') &&
    domainTokenMatchesHost(t, host));
  /* Full SLD-template grid for TLD lengths 2..8; lengths
   * 9..24 on the core templates only (an SLD-form x
   * long-TLD combination is part of the residual above),
   * which keeps a narrow-rule check in single-digit ms. */
  for (let len = 2; len <= 24; len++) {
    const sldTemplates = len <= 8 ? DOMAIN_SLD_TEMPLATES
      : DOMAIN_SLD_CORE_TEMPLATES;
    for (const sld of sldTemplates) {
      let matched = 0, missed = 0;
      for (let c = 97; c <= 122; c++) {
        const host = sld + '.' + String.fromCharCode(c).repeat(len);
        if (templateMatches(host)) matched++; else missed++;
        if (matched >= 18) return true;
        if (missed > 8) break;
      }
    }
  }
  return false;
}
function isUniversalDomainToken(tok) { return domainTokensCoverAll([tok]); }
function isUniversalIpToken(tok) { return ipTokensCoverAll([tok]); }
/* BUILD 2063 fix2 (RR-3): a user balancer tag must never
 * duplicate Ember's pool balancer (ember-pool) or any internal
 * outbound/inbound tag — normalized like the ECH tag check. */
function validateBalancerTag(tag, label) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(tag)) {
    throw new Error(label + ': bad balancer tag "' + tag + '"');
  }
  const norm = tag.toLowerCase().replace(/_/g, '-');
  /* Exact internal tags only: a user balancer named pool-1 /
   * proxy2 is a distinct balancer, not the pool (ember-pool)
   * or the proxy outbound. */
  if (RESERVED_OUTBOUND_TAGS.has(norm) || norm === 'proxy' || norm === 'pool') {
    throw new Error(label + ': balancer tag "' + tag + '" is reserved for Ember\'s own pool/internal outbounds — pick another name');
  }
}
function portRangesCoverAll(ranges) {
  if (!ranges.length) return false;
  const sorted = ranges.slice().sort((a, b) => a.lo - b.lo);
  let next = 1;
  for (const r of sorted) {
    if (r.lo > next) return false;
    next = Math.max(next, r.hi + 1);
    if (next > 65535) return true;
  }
  return next > 65535;
}
function validateRoutingRule(r, i) {
  const label = routingRuleLabel(r, i || 0);
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error(label + ' is not an object');
  const domain = ruleList(r.domain).map(t => validateDomainToken(t, label));
  const ip = ruleList(r.ip).map(t => validateIpToken(t, label));
  const portRanges = parsePortSpec(r.port || '', label);
  const port = portRanges.map(x => x.lo === x.hi ? String(x.lo) : x.lo + '-' + x.hi).join(',');
  const network = ruleList(r.network).map(s => s.toLowerCase());
  for (const n of network) {
    if (n !== 'tcp' && n !== 'udp') throw new Error(label + ': bad network "' + n + '" — tcp and/or udp');
  }
  const protocol = ruleList(r.protocol).map(s => s.toLowerCase());
  for (const p of protocol) {
    if (!ROUTING_PROTOCOLS.includes(p)) {
      throw new Error(label + ': bad protocol "' + p + '" — ' + ROUTING_PROTOCOLS.join(', ') + ' (sniffed)');
    }
  }
  const inboundTag = ruleList(r.inboundTag);
  for (const t of inboundTag) {
    if (!ROUTING_INBOUND_TAGS.includes(t)) {
      throw new Error(label + ': unknown inbound tag "' + t + '" — this build has one user inbound: socks-in');
    }
  }
  const outboundTag = typeof r.outboundTag === 'string' ? r.outboundTag.trim() : '';
  const balancerTag = typeof r.balancerTag === 'string' ? r.balancerTag.trim() : '';
  if (outboundTag && balancerTag) throw new Error(label + ' has both an outbound and a balancer tag — pick one');
  if (!outboundTag && !balancerTag) throw new Error(label + ' has no outboundTag (proxy, direct, block, or a balancer tag)');
  if (outboundTag && !ROUTING_OUTBOUND_TAGS.includes(outboundTag)) {
    throw new Error(label + ': unknown outboundTag "' + outboundTag + '" — proxy, direct or block');
  }
  if (balancerTag) validateBalancerTag(balancerTag, label); // RR-3: ember-pool/internal reserved
  const groups = [
    { present: domain.length > 0, universal: domainTokensCoverAll(domain), what: 'every domain (near-catch-all regexp/keyword/TLD rule)' },
    { present: ip.length > 0, universal: ipTokensCoverAll(ip), what: 'every IP (full-range CIDR set)' },
    { present: portRanges.length > 0, universal: portRangesCoverAll(portRanges), what: 'every port (1-65535)' },
    { present: network.length > 0, universal: network.length === 2, what: 'tcp+udp' },
    { present: protocol.length > 0, universal: ROUTING_PROTOCOLS.every(x => protocol.includes(x)), what: 'every sniffed protocol' },
    { present: inboundTag.length > 0, universal: true, what: 'the whole inbound' },
  ].filter(g => g.present);
  if (!groups.length) {
    throw new Error(label + ' has no matcher — it would catch all traffic. Add a domain, IP, port, network, protocol or inbound, or use a routing preset');
  }
  /* BUILD 2063 fix (H-R5): near-catch-alls are catch-alls. A
   * rule whose EVERY matcher group covers everything (sole
   * regexp:.*, sole 0.0.0.0/0, port 1-65535, tcp+udp, whole
   * inbound — or several universals ANDed together) shadows
   * the preset and can route everything direct. One genuinely
   * narrowing group makes it a real rule. */
  if (groups.every(g => g.universal)) {
    throw new Error(label + ' matches ' + groups.map(g => g.what).join(' + ') +
      ' — that is a catch-all. Narrow it, or use a routing preset');
  }
  return {
    id: typeof r.id === 'string' ? r.id : '',
    name: typeof r.name === 'string' ? r.name.trim().slice(0, 80) : '',
    enabled: r.enabled !== false,
    domain, ip, port, network, protocol, inboundTag, outboundTag, balancerTag,
  };
}
/* BUILD 2063 fix (H-R5): raw {type:'field'} rules go through
 * the SAME matcher validation as editor rules. Before, they
 * passed verbatim: attrs:{} / port 1-65535 / network tcp,udp /
 * ip 0.0.0.0/0 / inboundTag socks-in alone were each a direct
 * catch-all placed before the preset, reachable silently via
 * a crafted backup's settings transplant. Unknown keys,
 * internal outbound tags (metrics/dns-out), empty attrs, and
 * all-universal matcher sets are rejected by name. */
const RAW_RULE_KEYS = new Set(['type', 'domain', 'ip', 'port', 'sourcePort',
  'network', 'source', 'user', 'inboundTag', 'protocol', 'attrs',
  'outboundTag', 'balancerTag', 'domainMatcher', 'name', 'enabled']);
function validateRawFieldRule(r, i) {
  const label = routingRuleLabel(r, i || 0);
  for (const k of Object.keys(r)) {
    if (!RAW_RULE_KEYS.has(k)) throw new Error(label + ': unknown raw rule field "' + k + '" — raw rules may only carry the known matcher fields');
  }
  /* BUILD 2064 (FV-2): tags are trimmed before every check,
   * exactly as the editor validator trims them — an
   * untrimmed ' direct ' is the direct tag, pooled by the
   * cross-rule union and compiled trimmed, never a distinct
   * tag that slips past either check. */
  const outboundTag = typeof r.outboundTag === 'string' ? r.outboundTag.trim() : '';
  const balancerTag = typeof r.balancerTag === 'string' ? r.balancerTag.trim() : '';
  const hasOut = !!outboundTag;
  const hasBal = !!balancerTag;
  if (!hasOut && !hasBal) throw new Error(label + ' has no outboundTag');
  if (hasOut && hasBal) throw new Error(label + ' has both an outbound and a balancer tag — pick one');
  if (hasOut && !ROUTING_OUTBOUND_TAGS.concat(['byedpi-hop']).includes(outboundTag)) {
    throw new Error(label + ': unknown outboundTag "' + r.outboundTag + '"');
  }
  if (hasBal) validateBalancerTag(balancerTag, label); // RR-3
  if (r.domainMatcher != null && !['hybrid', 'linear', 'mphash'].includes(r.domainMatcher)) {
    throw new Error(label + ': bad domainMatcher "' + r.domainMatcher + '"');
  }
  const domain = ruleList(r.domain).map(t => validateDomainToken(t, label));
  const ip = ruleList(r.ip).map(t => validateIpToken(t, label));
  const source = ruleList(r.source).map(t => validateIpToken(t, label));
  const portRanges = parsePortSpec(r.port == null ? '' : String(r.port), label);
  const sourcePortRanges = parsePortSpec(r.sourcePort == null ? '' : String(r.sourcePort), label);
  const network = ruleList(r.network).map(x => x.toLowerCase());
  for (const n of network) {
    if (n !== 'tcp' && n !== 'udp') throw new Error(label + ': bad network "' + n + '" — tcp and/or udp');
  }
  const protocol = ruleList(r.protocol).map(x => x.toLowerCase());
  for (const pr of protocol) {
    if (!ROUTING_PROTOCOLS.includes(pr)) throw new Error(label + ': bad protocol "' + pr + '"');
  }
  const inboundTag = ruleList(r.inboundTag);
  for (const t of inboundTag) {
    if (!ROUTING_INBOUND_TAGS.includes(t)) throw new Error(label + ': unknown inbound tag "' + t + '"');
  }
  const user = ruleList(r.user);
  let attrsPresent = false;
  if (r.attrs != null) {
    if (typeof r.attrs !== 'object' || Array.isArray(r.attrs) || !Object.keys(r.attrs).length) {
      throw new Error(label + ': attrs must be a non-empty object — empty attrs match everything');
    }
    attrsPresent = true;
  }
  const groups = [
    { present: domain.length > 0, universal: domainTokensCoverAll(domain), what: 'every domain (near-catch-all regexp/keyword/TLD rule)' },
    { present: ip.length > 0, universal: ipTokensCoverAll(ip), what: 'every IP (full-range CIDR set)' },
    { present: source.length > 0, universal: ipTokensCoverAll(source), what: 'every source IP' },
    { present: portRanges.length > 0, universal: portRangesCoverAll(portRanges), what: 'every port (1-65535)' },
    { present: sourcePortRanges.length > 0, universal: portRangesCoverAll(sourcePortRanges), what: 'every source port' },
    { present: network.length > 0, universal: network.length === 2, what: 'tcp+udp' },
    { present: protocol.length > 0, universal: ROUTING_PROTOCOLS.every(x => protocol.includes(x)), what: 'every sniffed protocol' },
    { present: user.length > 0, universal: false, what: '' },
    { present: inboundTag.length > 0, universal: true, what: 'the whole inbound' },
    /* attrs semantics cannot be proven narrowing here, so an
     * attrs-only rule is treated as universal. */
    { present: attrsPresent, universal: true, what: 'attrs alone' },
  ].filter(g => g.present);
  if (!groups.length) throw new Error(label + ' has no matcher — it would catch all traffic');
  if (groups.every(g => g.universal)) {
    throw new Error(label + ' matches ' + groups.map(g => g.what).join(' + ') +
      ' — that is a catch-all. Narrow it, or use a routing preset');
  }
  /* BUILD 2064 (L-7): return the NORMALIZED rule, not r
   * verbatim. A raw bare domain token ('com', 'e') kept
   * Xray keyword semantics (substring match over most
   * hostnames) while the editor compiles bare tokens to
   * domain: suffix matches; raw tokens now go through
   * validateDomainToken's return value like editor rules,
   * so 'com' compiles to domain:com and 'e' to domain:e.
   * Tags ride trimmed (FV-2). Every other field passes
   * through exactly as written. */
  const out = Object.assign({}, r);
  if (domain.length) out.domain = domain;
  if (hasOut) out.outboundTag = outboundTag; else delete out.outboundTag;
  if (hasBal) out.balancerTag = balancerTag; else delete out.balancerTag;
  return out;
}
/* BUILD 2063 fix3 (RR2-3): cross-rule union for DIRECT rules.
 * Per-rule validation cannot see two sole-matcher direct rules
 * tiling the whole space between them (ip 0.0.0.0/1 in one,
 * 128.0.0.0/1 in the next; protocol http+tls then
 * quic+bittorrent; port halves; tcp then udp; domain tokens
 * whose union matches every probe). Enabled direct rules are
 * pooled by group kind and the union must not be universal —
 * the same bar a single rule already faces. Block/proxy
 * tiling is not a leak direction. Disabled rules never pool.
 * BUILD 2064 (FV-1): a rule is pooled by its ONE
 * non-universal group when every other group is universal —
 * two rules each carrying a tiling half plus port 1-65535
 * (or tcp+udp, or the whole inbound) tile exactly like the
 * sole-matcher pair and compiled before. A second genuinely
 * narrowing group (incl. user/attrs, whose narrowing cannot
 * be pooled) still keeps the rule out of the pool: its
 * traffic is genuinely narrowed.
 * BUILD 2064 (FV-2): the direct test uses the TRIMMED tag,
 * matching both validators' normalization, so an untrimmed
 * ' direct ' editor/raw rule pools like 'direct'. */
function validateDirectRuleUnion(rules) {
  const byKind = { domain: [], ip: [], source: [], port: [],
    sourcePort: [], network: [], protocol: [] };
  (Array.isArray(rules) ? rules : []).forEach((r, i) => {
    if (!r || typeof r !== 'object' || Array.isArray(r) || r.enabled === false) return;
    if (typeof r.outboundTag !== 'string' || r.outboundTag.trim() !== 'direct') return;
    const label = routingRuleLabel(r, i);
    /* [kind, values, universal, poolable] */
    const groups = [];
    const domain = ruleList(r.domain);
    if (domain.length) {
      const toks = domain.map(t => validateDomainToken(t, label));
      groups.push(['domain', toks, domainTokensCoverAll(toks), true]);
    }
    const ip = ruleList(r.ip);
    if (ip.length) {
      const toks = ip.map(t => validateIpToken(t, label));
      groups.push(['ip', toks, ipTokensCoverAll(toks), true]);
    }
    const source = ruleList(r.source);
    if (source.length) {
      const toks = source.map(t => validateIpToken(t, label));
      groups.push(['source', toks, ipTokensCoverAll(toks), true]);
    }
    const portRanges = parsePortSpec(r.port == null ? '' : String(r.port), label);
    if (portRanges.length) groups.push(['port', portRanges, portRangesCoverAll(portRanges), true]);
    const sourcePortRanges = parsePortSpec(r.sourcePort == null ? '' : String(r.sourcePort), label);
    if (sourcePortRanges.length) groups.push(['sourcePort', sourcePortRanges, portRangesCoverAll(sourcePortRanges), true]);
    const network = ruleList(r.network).map(x => x.toLowerCase());
    if (network.length) groups.push(['network', network,
      network.includes('tcp') && network.includes('udp'), true]);
    const protocol = ruleList(r.protocol).map(x => x.toLowerCase());
    if (protocol.length) groups.push(['protocol', protocol,
      ROUTING_PROTOCOLS.every(x => protocol.includes(x)), true]);
    if (ruleList(r.inboundTag).length) groups.push(['inboundTag', [], true, false]);
    if (ruleList(r.user).length) groups.push(['user', [], false, false]);
    if (r.attrs != null) groups.push(['attrs', [], false, false]);
    const narrowing = groups.filter(g => !g[2]);
    if (narrowing.length !== 1) return; // 0 = per-rule catch-all; >=2 = genuinely narrowed
    const [kind, values, , poolable] = narrowing[0];
    /* BUILD 2066 FA: ip/source pool as per-rule token
     * lists — reverse grouping is per rule in the core,
     * so the pooled check unions per-rule matcher sets,
     * never a flat token list. */
    if (poolable && byKind[kind]) {
      if (kind === 'ip' || kind === 'source') byKind[kind].push(values);
      else byKind[kind].push(...values);
    }
  });
  const checks = [
    [domainTokensCoverAll(byKind.domain), 'every domain'],
    [ipTokensCoverAll(byKind.ip, true), 'every IP'],
    [ipTokensCoverAll(byKind.source, true), 'every source IP'],
    [portRangesCoverAll(byKind.port), 'every port (1-65535)'],
    [portRangesCoverAll(byKind.sourcePort), 'every source port'],
    [byKind.network.includes('tcp') && byKind.network.includes('udp'), 'tcp+udp'],
    [ROUTING_PROTOCOLS.every(x => byKind.protocol.includes(x)), 'every sniffed protocol'],
  ];
  for (const [covered, what] of checks) {
    if (covered) {
      throw new Error('Custom routing rules together match ' + what +
        ' and route it direct — that is a catch-all across rules. Narrow them, or use a routing preset');
    }
  }
}
function validateRoutingRules(rules) {
  if (!Array.isArray(rules)) throw new Error('Custom routing rules must be a list');
  const out = rules.map((r, i) => (r && r.type === 'field') ? validateRawFieldRule(r, i) : validateRoutingRule(r, i));
  validateDirectRuleUnion(out); // RR2-3/FV-2: pool the NORMALIZED rules
  return out;
}
/* Compile persisted rules to Xray field rules + balancers.
 * Disabled user rules are skipped; enabled invalid rules
 * throw. Raw {type:'field'} rules (2060 shape) compile
 * normalized (L-7/FV-2) after the same checks. */
function compileRoutingRules(rules, poolInfo) {
  validateDirectRuleUnion(rules); // RR2-3: built config gets the same cross-rule bar
  const out = [], balancers = [];
  const addBalancer = tag => {
    if (!balancers.some(b => b.tag === tag)) {
      if (poolInfo && poolInfo.selector && poolInfo.selector.length) {
        const b = { tag, selector: poolInfo.selector.slice(),
          strategy: { type: BALANCER_STRATEGIES.includes(poolInfo.strategy) ? poolInfo.strategy : 'leastPing' } };
        if (poolInfo.fallbackTag) b.fallbackTag = poolInfo.fallbackTag;
        balancers.push(b);
      } else {
        balancers.push({ tag, selector: ['proxy'], strategy: { type: 'random' } });
      }
    }
  };
  (Array.isArray(rules) ? rules : []).forEach((r, i) => {
    const label = routingRuleLabel(r, i);
    /* BUILD 2063 fix2 (RR-3): disabled means disabled for raw
     * rules too — the raw branch used to return before this
     * skip, so a rule marked enabled:false still routed
     * traffic (Xray ignores the unknown field). Enabling goes
     * through validateRoutingRules in the editor, so a disabled
     * invalid/catch-all raw rule cannot sneak in on enable. */
    if (r && r.enabled === false) return;
    if (r && r.type === 'field') {
      /* BUILD 2064 (L-7/FV-2): compile the NORMALIZED raw
       * rule (bare domains -> domain: suffix, tags trimmed),
       * never the verbatim input. */
      const raw = validateRawFieldRule(r, i); // H-R5: same checks as editor rules
      if (raw.balancerTag) addBalancer(raw.balancerTag);
      out.push(raw);
      return;
    }
    const n = validateRoutingRule(r, i);
    const rule = { type: 'field' };
    if (n.domain.length) rule.domain = n.domain;
    if (n.ip.length) rule.ip = n.ip;
    if (n.port) rule.port = n.port;
    if (n.network.length) rule.network = n.network.join(',');
    if (n.protocol.length) rule.protocol = n.protocol;
    if (n.inboundTag.length) rule.inboundTag = n.inboundTag;
    if (n.balancerTag) { rule.balancerTag = n.balancerTag; addBalancer(n.balancerTag); }
    else rule.outboundTag = n.outboundTag;
    out.push(rule);
  });
  return { rules: out, balancers };
}
/* Translate compiled field rules to sing-box route rules
 * (1.14 shape, binary-proven: sniff action first so domain /
 * protocol matchers see the sniffed destination, block is
 * action:'reject', direct needs a direct outbound). Anything
 * sing-box cannot express fails by rule name — a rule is
 * never silently dropped on the sing-box path either. */
function compileSingboxRules(rules) {
  const compiled = compileRoutingRules(rules);
  if (!compiled.rules.length) return { rules: [], needsDirect: false };
  const out = [{ action: 'sniff' }];
  let needsDirect = false;
  compiled.rules.forEach((r, i) => {
    const label = 'Custom routing rule ' + (i + 1);
    if (r.balancerTag) throw new Error(label + ' uses balancer "' + r.balancerTag + '", which sing-box profiles cannot run — disable it or connect an Xray profile');
    const sb = {};
    for (const tok of ruleList(r.domain)) {
      if (tok.startsWith('geosite:')) throw new Error(label + ' uses ' + tok + ', which sing-box profiles cannot run — disable it or connect an Xray profile');
      if (tok.startsWith('full:')) (sb.domain = sb.domain || []).push(tok.slice(5));
      else if (tok.startsWith('domain:')) (sb.domain_suffix = sb.domain_suffix || []).push(tok.slice(7));
      else if (tok.startsWith('keyword:')) (sb.domain_keyword = sb.domain_keyword || []).push(tok.slice(8));
      else if (tok.startsWith('regexp:')) (sb.domain_regex = sb.domain_regex || []).push(tok.slice(7));
      else (sb.domain_keyword = sb.domain_keyword || []).push(tok); // raw bare = Xray keyword semantics
    }
    for (const tok of ruleList(r.ip)) {
      if (tok.startsWith('geoip:')) throw new Error(label + ' uses ' + tok + ', which sing-box profiles cannot run — disable it or connect an Xray profile');
      const cidr = tok.includes('/') ? tok : tok + (isIpv6Literal(tok) ? '/128' : '/32');
      (sb.ip_cidr = sb.ip_cidr || []).push(cidr);
    }
    if (r.port) {
      for (const x of parsePortSpec(String(r.port), label)) {
        if (x.lo === x.hi) (sb.port = sb.port || []).push(x.lo);
        else (sb.port_range = sb.port_range || []).push(x.lo + ':' + x.hi);
      }
    }
    if (r.network) sb.network = ruleList(r.network);
    if (r.protocol) {
      const protos = ruleList(r.protocol);
      for (const p of protos) {
        if (p === 'bittorrent') throw new Error(label + ' matches protocol bittorrent, which sing-box cannot sniff — disable it or connect an Xray profile');
      }
      sb.protocol = protos;
    }
    if (r.inboundTag) {
      const tags = ruleList(r.inboundTag);
      if (tags.some(t => t !== 'socks-in')) throw new Error(label + ' matches an inbound sing-box profiles do not have — disable it or connect an Xray profile');
      sb.inbound = ['in'];
    }
    if (r.outboundTag === 'block') sb.action = 'reject';
    else if (r.outboundTag === 'direct') { sb.outbound = 'direct'; needsDirect = true; }
    else if (r.outboundTag === 'proxy') sb.outbound = 'proxy';
    else throw new Error(label + ' routes to "' + r.outboundTag + '", which sing-box profiles cannot run');
    out.push(sb);
  });
  return { rules: out, needsDirect };
}

function buildXrayConfig(profile, opts) {
  const o = opts || {};
  /* BUILD 2064 (M-1): a full custom config runs verbatim
   * (+ at most the named proof SOCKS inbound); Ember
   * DNS/routing/settings do not apply to it and the connect
   * note says so. A custom outbound rides the generated
   * config below, with incompatible features refused. */
  if (profile && profile.protocol === CUSTOM_PROTOCOL) {
    return buildCustomXrayConfig(profile, o).config;
  }
  if (profile && profile.protocol === CUSTOM_OUTBOUND_PROTOCOL) {
    assertCustomCompatible(profile, o);
  }
  const socksPort = o.socksPort || 10808;
  const lanSharing = o.lanSharing === true;
  const listen = lanSharing ? '0.0.0.0' : (o.listenAddress || '127.0.0.1');
  /* BUILD 2063 (H-4): UDP relay is a real switch now (Settings
   * Engine section). Default ON = the pre-2063 behaviour and
   * v2rayNG's; opts.udpRelay === false turns SOCKS UDP off. */
  const socksSettings = { udp: o.udpRelay !== false, auth: 'noauth' };
  /* BUILD 2063 (F-5): balancer pool + proxy chain inputs.
   * opts.pool {profiles, strategy, tag} — member profiles are
   * full Xray profiles; sing-box-engine profiles cannot run in
   * this core and fail by name. opts.chainProfile — one hop
   * profile the selected outbound (and pool members) dial
   * through via sockopt.dialerProxy (PattNG chain shape).
   * Both default OFF: absent opts = byte-identical config. */
  const poolProfiles = (o.pool && Array.isArray(o.pool.profiles)) ? o.pool.profiles : [];
  const poolOn = poolProfiles.length > 0;
  const poolStrategy = BALANCER_STRATEGIES.includes(o.pool && o.pool.strategy)
    ? o.pool.strategy : 'leastPing';
  const poolTag = (o.pool && typeof o.pool.tag === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(o.pool.tag))
    ? o.pool.tag : POOL_TAG;
  if (poolOn && poolProfiles.length < 2) {
    throw new Error('Balancer pool needs at least 2 profiles to balance between — add another measured profile or turn the pool off');
  }
  if (poolProfiles.length > POOL_MAX_MEMBERS) {
    throw new Error('Balancer pool has ' + poolProfiles.length + ' profiles — the limit is ' + POOL_MAX_MEMBERS + ' (each member is probed by the observatory)');
  }
  for (const mp of poolProfiles) {
    if (!mp || mp.engine === 'singbox') {
      throw new Error('Balancer pool member "' + ((mp && mp.name) || '?') + '" runs on the sing-box core and cannot join an Xray pool — pick Xray profiles for the pool');
    }
    /* BUILD 2064 (M-1): custom profiles never join the pool
     * (PattNG routing-target/chain exclusion shape). */
    if (isCustomProfile(mp)) {
      throw new Error('Balancer pool member "' + (mp.name || '?') + '" is a custom profile and cannot join the pool — pick regular Xray profiles for the pool');
    }
  }
  const chainProfile = o.chainProfile || null;
  if (chainProfile && chainProfile.engine === 'singbox') {
    throw new Error('Chain hop "' + (chainProfile.name || '?') + '" runs on the sing-box core and cannot be an Xray chain hop — pick an Xray profile');
  }
  if (chainProfile && isCustomProfile(chainProfile)) {
    throw new Error('Chain hop "' + (chainProfile.name || '?') + '" is a custom profile and cannot be a chain hop — pick a regular Xray profile');
  }
  const poolInfo = poolOn
    ? { selector: [POOL_MEMBER_PREFIX], strategy: poolStrategy, fallbackTag: POOL_MEMBER_PREFIX + '1' }
    : null;
  if (lanSharing && o.lanAuth && o.lanAuth.user && o.lanAuth.pass) {
    socksSettings.auth = 'password';
    socksSettings.accounts = [{ user: String(o.lanAuth.user), pass: String(o.lanAuth.pass) }];
  }
  const rules = [];
  /* BUILD 2060 + BUILD 2063 (F-1) — custom routing rules: the
   * editor's user rules (settings.customRules) compile via
   * compileRoutingRules and run in the user's order BEFORE
   * the preset rules, so they always win over the preset —
   * but AFTER the internal metrics / DNS-module / in-tunnel
   * DNS rules below, which a user rule must never hijack
   * (the 2060 shape prepended raw rules ahead of metrics).
   * A malformed enabled rule fails the build loudly with its
   * name — never silently dropped. No rules (or all
   * disabled) compiles to nothing: the default config is
   * byte-identical to the pre-editor shape. */
  const customRules = Array.isArray(o.customRules) ? o.customRules : [];
  const compiledCustom = compileRoutingRules(customRules, poolInfo); // BUILD 2063 (F-5): balancer tags resolve to the real pool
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
   * 127.0.0.1:<per-session metrics port>, tag 'metrics', routed to the freedom outbound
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
  /* BUILD 2063 (C-3): opt-in DNS structure, DEFAULT OFF (the
   * v2rayNG-verbatim default config is unchanged without it):
   *   opts.dnsSplit    domestic/remote split (PattNG
   *     buildDnsFromRoutingRules): domestic server object tagged
   *     'domestic-dns' for direct domains, skipFallback, DNS-module
   *     routing rules (domestic→direct, dns→proxy) prepended,
   *     dns.tag 'dns', disableFallbackIfMatch true, DoH host pins.
   *   opts.dnsHijack53 dns-out outbound (userLevel 12 + policy
   *     level 12, PattNG configureLocalDns) + port-53 → dns-out
   *     rule on the SOCKS inbound. Implied by dnsSplit.
   *   opts.domesticDns domestic resolver (default PattNG
   *     DNS_DIRECT 'localhost'); opts.dohHostPins pins alone. */
  const dnsSplit = o.dnsSplit === true;
  const dnsHijack = dnsSplit || o.dnsHijack53 === true;
  if (o.inTunnelDnsOnly && !dnsHijack) rules.push({ type: 'field', port: '53', outboundTag: 'proxy' });
  /* BUILD 2063 (H-4): Block QUIC is a real switch now —
   * UDP/443 to the blackhole so apps fall back to TCP.
   * Default OFF; placed ahead of user rules (the explicit
   * block toggle wins; turn it off to exempt). */
  if (o.blockQuic === true) rules.push({ type: 'field', network: 'udp', port: '443', outboundTag: 'block' });
  /* BUILD 2063 (F-1): user rules after the internal rules
   * above (the DNS-module rules splice in after metrics
   * below, still ahead of these), before the preset. */
  for (const r of compiledCustom.rules) rules.push(r);
  const preset = o.routingPreset || 'global';
  if (preset === 'direct-all') {
    rules.push({ type: 'field', network: 'tcp,udp', outboundTag: 'direct' });
  } else {
    if (preset === 'bypass-lan' || preset === 'bypass-iran') {
      rules.push({ type: 'field', ip: ['geoip:private'], outboundTag: 'direct' });
    }
    if (preset === 'bypass-iran') {
      rules.push({ type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' });
      /* BUILD 2063 (C-3, binary-proven): 'geosite:ir' does not
       * exist in the shipped geosite.dat (core: illegal domain
       * rule, EOF) — the bypass-iran preset could never start.
       * PattNG's Iran whitelist uses domain:ir +
       * geosite:category-ir; same shape here. */
      rules.push({ type: 'field', domain: ['domain:ir', 'geosite:category-ir'], outboundTag: 'direct' });
    }
    /* BUILD 2063 (F-5): with the pool enabled the preset
     * catch-all rides the balancer (PattNG policy-group main:
     * catch-all balancer rule), unless the caller keeps the
     * pool for rules only (opts.poolCatchAll === false). */
    if (poolOn && o.poolCatchAll !== false) {
      rules.push({ type: 'field', network: 'tcp,udp', balancerTag: poolTag });
    } else {
      rules.push({ type: 'field', network: 'tcp,udp', outboundTag: 'proxy' });
    }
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
    const muxCfg = { enabled: true, concurrency: Math.min(32, Math.max(1, Math.floor(cc))) };
    /* BUILD 2063 (PattNG low, binary-proven on v26.12.8): mux
     * xudp fields ride only when set. The legacy outbound
     * "mux" object is IGNORED by the shipped core for
     * vless/vmess ("use settings.multiplex" — core warning,
     * verified firsthand), so those two protocols emit
     * settings.multiplex; trojan/ss keep the legacy object
     * (no warning, still honoured). VLESS Vision flow cannot
     * combine with multiplex in the new shape (concurrency
     * must be non-negative; PattNG's legacy -1 is rejected),
     * so a Vision profile gets NO multiplex rather than a
     * silently-ignored one. */
    const xcc = Number(o.muxXudpConcurrency);
    if (Number.isFinite(xcc) && xcc > 0) {
      muxCfg.xudpConcurrency = Math.min(1024, Math.floor(xcc));
    }
    if (['reject', 'allow', 'skip'].includes(o.muxXudpProxyUdp443)) {
      muxCfg.xudpProxyUDP443 = o.muxXudpProxyUdp443;
    }
    const flow = String((profile.params || {}).flow || '');
    const vision = profile.protocol === 'vless' && flow.includes('xtls-rprx-vision');
    if (!vision) {
      if (profile.protocol === 'vless' || profile.protocol === 'vmess') {
        proxyOutbound.settings = Object.assign({}, proxyOutbound.settings, { multiplex: muxCfg });
      } else {
        proxyOutbound.mux = muxCfg;
      }
    }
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
  /* BUILD 2064 (M-2): ECH outbounds are appended per profile
   * (main + pool members + chain hop), and same-template
   * profiles carry the SAME echOutbound tag — the build
   * emitted 3 outbounds sharing one tag, each profile's
   * echSockopt.dialerProxy naming it (core behaviour for
   * duplicate tags unproven: reject vs first-wins).
   * appendEchOutbound dedupes IDENTICAL ECH objects by tag
   * (canonical-JSON equality, key order aside): one outbound
   * is appended and every owner's dialerProxy names it.
   * DISTINCT objects colliding on one tag are renamed
   * uniquely (tag-2, tag-3, … — never an existing outbound
   * tag, re-validated against the reserved set) and that
   * owner's echSockopt.dialerProxy is rewritten to match. */
  const echRegistry = []; // { canonical, finalTag }
  const canonicalJson = (v) => {
    if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort()
        .map(k => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
    }
    return JSON.stringify(v);
  };
  function appendEchOutbound(ownerOutbound, ownerProfile) {
    if (!((ownerProfile.params || {}).echOutbound &&
        (ownerProfile.security || 'none') === 'tls')) return;
    const eo = echOutboundObject(ownerProfile.params);
    const canonical = canonicalJson(eo);
    const setDialer = (tag) => {
      const ss = ownerOutbound.streamSettings || {};
      const tls = ss.tlsSettings || {};
      tls.echSockopt = Object.assign({}, tls.echSockopt || {}, { dialerProxy: tag });
      ss.tlsSettings = tls;
      ownerOutbound.streamSettings = ss;
    };
    const identical = echRegistry.find(e => e.canonical === canonical);
    if (identical) { setDialer(identical.finalTag); return; }
    if (outbounds.some(ob => ob.tag === eo.tag)) {
      let n = 2;
      let candidate = eo.tag + '-' + n;
      while (outbounds.some(ob => ob.tag === candidate)) {
        n++; candidate = eo.tag + '-' + n;
      }
      eo.tag = validateEchOutboundTag(candidate);
    }
    echRegistry.push({ canonical, finalTag: eo.tag });
    outbounds.push(eo);
    setDialer(eo.tag);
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
    /* BUILD 2063 (K-1, binary-proven): the v26.12.8 core reads
     * lengths/delays as []Int32Range — the old string form is
     * rejected by name. Emit one-element arrays. */
    tcpMasks.push({ type: 'fragment',
      settings: { packets: frag.packets || 'tlshello', lengths: [lengths], delays: [delays] } });
    fm.tcp = tcpMasks;
    proxyOutbound.streamSettings = Object.assign({}, proxyOutbound.streamSettings || {}, { finalmask: fm });
  }
  if (o.hop && o.hop.host && o.hop.port) {
    ensureDialerProxy(proxyOutbound, 'byedpi-hop');
    outbounds.unshift({ tag: 'byedpi-hop', protocol: 'socks',
      settings: { address: String(o.hop.host), port: Number(o.hop.port) } }); // BUILD 2063 (K-1): flat
  }
  /* BUILD 2063 (F-5): proxy chain — the selected outbound
   * dials THROUGH the chain-hop profile's outbound
   * (sockopt.dialerProxy, PattNG handleProxyChain shape).
   * With the ByeDPI underlay also on, the order is
   * proxy -> chain-hop -> byedpi-hop. Pool members dial
   * through the same hop so the chain covers the pool. */
  let memberDialer = null;
  if (chainProfile) {
    const chainOutbound = outboundFor(chainProfile);
    chainOutbound.tag = 'chain-hop';
    if (o.hop && o.hop.host && o.hop.port) ensureDialerProxy(chainOutbound, 'byedpi-hop');
    ensureDialerProxy(proxyOutbound, 'chain-hop');
    outbounds.push(chainOutbound);
    appendEchOutbound(chainOutbound, chainProfile); // BUILD 2064 (M-2)
    memberDialer = 'chain-hop';
  } else if (o.hop && o.hop.host && o.hop.port) {
    memberDialer = 'byedpi-hop';
  }
  /* BUILD 2063 (F-5): pool member outbounds, tagged pool-1..
   * (member-prefix selector, PattNG shape). The balancer
   * itself is added to routing below; observatory /
   * burstObservatory health checks follow the strategy
   * (PattNG buildBalancerStrategy: leastPing -> observatory
   * 3m, leastLoad -> burstObservatory 5m HEAD sampling 2
   * timeout 30s, random/roundRobin -> observatory because a
   * fallbackTag is set, so dead candidates are excluded). */
  if (poolOn) {
    poolProfiles.forEach((mp, i) => {
      const ob = outboundFor(mp);
      ob.tag = POOL_MEMBER_PREFIX + (i + 1);
      if (memberDialer) ensureDialerProxy(ob, memberDialer);
      outbounds.push(ob);
      appendEchOutbound(ob, mp); // BUILD 2064 (M-2)
    });
  }
  if (accounting) outbounds.push({ protocol: 'freedom', tag: 'metrics' });
  if (dnsHijack) outbounds.push({ protocol: 'dns', tag: 'dns-out', settings: { userLevel: 12 } });
  /* BUILD 2063 (C-5): ECH outbound appended after every other
   * outbound, exactly as written (PattNG EchOutbound.serialize);
   * streamSettings already pointed echSockopt.dialerProxy at it.
   * BUILD 2064 (M-2): identical main/pool/chain ECH objects
   * dedupe to the first appended copy; distinct same-tag
   * objects rename + rewrite dialerProxy (appendEchOutbound). */
  appendEchOutbound(proxyOutbound, profile); // BUILD 2064 (M-2)
  const logLevel = ['debug', 'info', 'warning', 'error', 'none'].includes(o.logLevel) ? o.logLevel : 'warning';
  /* BUILD 2063 (H-4 + PattNG lows): per-protocol sniffing
   * switches (Sniff HTTP/TLS default ON = current shape and
   * v2rayNG's; Sniff QUIC default OFF per owner ruling) and
   * sniffing routeOnly (PattNG option, default OFF). With
   * every switch at its default the emitted object is
   * byte-identical to the pre-2063 shape. */
  const destOverride = [];
  if (o.sniffHttp !== false) destOverride.push('http');
  if (o.sniffTls !== false) destOverride.push('tls');
  if (o.sniffQuic === true) destOverride.push('quic');
  if (o.fakeDns) destOverride.push('fakedns');
  const sniffingCfg = o.sniffing === false
    ? { enabled: false }
    : { enabled: true, destOverride,
        ...(o.sniffRouteOnly === true ? { routeOnly: true } : {}) };
  /* BUILD 2063 (F-5): routing balancers = user-rule balancers
   * (already pool-resolved) + the pool balancer itself when
   * the catch-all or a rule needs it and no rule declared
   * that tag. */
  const balancers = compiledCustom.balancers.slice();
  if (poolOn && !balancers.some(b => b.tag === poolTag)) {
    balancers.push({ tag: poolTag, selector: [POOL_MEMBER_PREFIX],
      fallbackTag: POOL_MEMBER_PREFIX + '1', strategy: { type: poolStrategy } });
  }
  const cfg = {
    log: { loglevel: logLevel },
    inbounds: [{
      tag: 'socks-in', listen, port: socksPort, protocol: 'socks',
      settings: socksSettings,
      sniffing: sniffingCfg,
    }],
    outbounds,
    routing: { domainStrategy: o.domainStrategy || 'AsIs', rules,
      ...(balancers.length ? { balancers } : {}) }, // BUILD 2063 (C-1/F-1/F-5)
  };
  /* BUILD 2063 (PattNG low): optional HTTP inbound (some
   * Windows tools expect an HTTP proxy port), DEFAULT OFF.
   * Same listen/sniffing as SOCKS; LAN auth rides the same
   * accounts when LAN sharing is on. */
  if (o.httpInbound === true) {
    const httpPort = Number(o.httpPort) || 10809;
    if (!Number.isInteger(httpPort) || httpPort < 1 || httpPort > 65535 || httpPort === socksPort) {
      throw new Error('HTTP inbound port must be 1-65535 and different from the SOCKS port');
    }
    const httpSettings = {};
    if (lanSharing && o.lanAuth && o.lanAuth.user && o.lanAuth.pass) {
      httpSettings.accounts = [{ user: String(o.lanAuth.user), pass: String(o.lanAuth.pass) }];
    }
    cfg.inbounds.push({ tag: 'http-in', listen, port: httpPort, protocol: 'http',
      settings: httpSettings, sniffing: sniffingCfg });
  }
  /* BUILD 2063 (F-5): observatory health checks for the pool
   * (PattNG buildBalancerStrategy constants: probe URL =
   * delay-test URL, leastPing interval 3m, leastLoad burst
   * 5m HEAD sampling 2 timeout 30s). Probes ride each member
   * outbound — the user enabled the pool, and the panel
   * states the probing. */
  if (poolOn) {
    const probeUrl = typeof o.poolProbeUrl === 'string' && /^https:\/\//.test(o.poolProbeUrl)
      ? o.poolProbeUrl : 'https://www.gstatic.com/generate_204';
    if (poolStrategy === 'leastLoad') {
      cfg.burstObservatory = { subjectSelector: [POOL_MEMBER_PREFIX],
        pingConfig: { destination: probeUrl, httpMethod: 'HEAD',
          interval: '5m', sampling: 2, timeout: '30s' } };
    } else {
      cfg.observatory = { subjectSelector: [POOL_MEMBER_PREFIX],
        probeUrl, probeInterval: '3m', enableConcurrency: true };
    }
  }
  if (accounting || dnsHijack) {
    if (accounting) cfg.stats = {};
    cfg.policy = {
      levels: { '0': { statsUserUplink: false, statsUserDownlink: false, uplinkOnly: 0, downlinkOnly: 0 },
        ...(dnsHijack ? { '12': { connIdle: 12, uplinkOnly: 0, downlinkOnly: 0 } } : {}) },
      system: { statsInboundUplink: false, statsInboundDownlink: false,
        statsOutboundUplink: true, statsOutboundDownlink: true },
    };
    if (accounting) {
      cfg.metrics = { tag: 'metrics' };
      /* BUILD 2063 (PattNG low): the metrics port is no longer
       * hard-fixed at 49201 — the caller allocates a free
       * loopback port per session (opts.metricsPort) so a
       * second Ember/xray instance cannot collide; 49201
       * remains the fallback when no allocation was made. */
      const metricsPort = (Number.isInteger(o.metricsPort) && o.metricsPort >= 1024 && o.metricsPort <= 65535)
        ? o.metricsPort : 49201;
      cfg.inbounds.push({ tag: 'metrics', listen: '127.0.0.1', port: metricsPort,
        protocol: 'dokodemo-door', settings: { address: '127.0.0.1' } });
    }
  }
  // FakeDNS shape aligned to src2's config_builder.dart (the proven
  // host; scan-2048 G2 lane-block): poolSize 65535, 'fakedns' first in
  // the DNS servers, and 'fakedns' in the sniffing destOverride above.
  if (o.fakeDns) cfg.fakedns = [{ ipPool: '198.18.0.0/15', poolSize: 65535 }];
  const dnsServers = resolveDnsServers(o);
  if (o.fakeDns) dnsServers.unshift('fakedns');
  const dnsHosts = resolveDnsHosts(o); // BUILD 2062 (O-4)
  if (dnsSplit || dnsHijack || o.dohHostPins === true) {
    /* C-3 opt-in structure (see dnsSplit note above). Remote
     * servers stay the resolved list minus the local fallback
     * entry, which becomes the domestic server instead. */
    const domestic = String(o.domesticDns || o.localDns || 'localhost').trim() || 'localhost';
    const remote = dnsServers.filter(x => x !== domestic);
    const servers = [];
    if (dnsSplit) {
      const directDomains = [];
      for (const r of compiledCustom.rules) { // BUILD 2063 (F-1): compiled domains (bare -> domain:)
        if (r.outboundTag === 'direct' && Array.isArray(r.domain)) directDomains.push(...r.domain);
      }
      if (preset === 'bypass-iran') directDomains.push('domain:ir', 'geosite:category-ir');
      if (!directDomains.length) directDomains.push('domain:ir', 'geosite:category-ir');
      servers.push({ address: domestic, domains: [...new Set(directDomains)],
        skipFallback: true, tag: 'domestic-dns' });
    }
    servers.push(...remote);
    cfg.dns = { servers, tag: 'dns', disableFallbackIfMatch: true };
    const hosts = Object.assign({}, DOH_HOST_PINS, dnsHosts || {});
    cfg.dns.hosts = hosts;
    /* DNS-module routing first, so user rules cannot hijack DNS
     * queries (PattNG configureDns); port-53 hijack ahead of the
     * preset catch-alls but after metrics. */
    const dnsRules = [];
    if (dnsSplit) dnsRules.push({ type: 'field', inboundTag: ['domestic-dns'], outboundTag: 'direct' });
    dnsRules.push({ type: 'field', inboundTag: ['dns'],
      outboundTag: preset === 'direct-all' ? 'direct' : 'proxy' });
    if (dnsHijack) dnsRules.push({ type: 'field', inboundTag: ['socks-in'], port: '53', outboundTag: 'dns-out' });
    const metricsAt = rules.findIndex(r => Array.isArray(r.inboundTag) && r.inboundTag.includes('metrics'));
    rules.splice(metricsAt >= 0 ? metricsAt + 1 : 0, 0, ...dnsRules);
  } else if (dnsServers.length || dnsHosts) {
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
  if (p.protocol === 'hysteria') {
    /* BUILD 2064 (L-3): sing-box outbound type hysteria (v1).
     * auth_str only when set (auth-less servers exist); obfs is
     * the plain obfuscation string in v1, not an object. */
    const hyProtocol = String(pr.hyProtocol || 'udp').toLowerCase();
    if (!HYSTERIA_PROTOCOLS.includes(hyProtocol)) {
      throw new Error('This Hysteria config protocol must be udp, wechat-video or faketcp.');
    }
    /* sing-box's hysteria outbound has no wechat-video/faketcp
     * transport (its network field is tcp/udp only) — refuse by
     * name instead of silently dialling plain UDP to a server
     * expecting the disguised transport. The field still parses
     * and round-trips in share links for other clients. */
    if (hyProtocol !== 'udp') {
      throw new Error('This Hysteria config uses protocol "' + hyProtocol + '", which the sing-box core cannot run (udp only) — it cannot connect in Ember.');
    }
    /* sing-box marks up/down REQUIRED for hysteria; inventing a
     * bandwidth would mis-shape congestion control, so a link
     * without upmbps/downmbps fails here by name. */
    if (!(pr.upMbps > 0) || !(pr.downMbps > 0)) {
      throw new Error('This Hysteria config needs up/down bandwidth (upmbps/downmbps) — the sing-box core requires it.');
    }
    const o = Object.assign({ type: 'hysteria' }, base);
    o.up_mbps = pr.upMbps;
    o.down_mbps = pr.downMbps;
    if (pr.obfs) o.obfs = pr.obfs;
    if (pr.auth) o.auth_str = pr.auth;
    if (pr.recvWindowConn > 0) o.recv_window_conn = pr.recvWindowConn;
    if (pr.recvWindow > 0) o.recv_window = pr.recvWindow;
    if (pr.disableMtuDiscovery) o.disable_mtu_discovery = true;
    /* Hysteria v1's ALPN is 'hysteria' (Clash's default) when
     * the link carries none. */
    o.tls = singboxTlsBlock(pr, p.address, ['hysteria']);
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
  /* BUILD 2063 (F-1): custom routing rules on the sing-box
   * path — translated by compileSingboxRules (sniff first,
   * block = reject action, direct outbound added only when
   * a rule routes direct). Untranslatable rules (geosite /
   * geoip / balancer / bittorrent) throw by name here, at
   * connect, never silently dropped. No rules = the exact
   * pre-editor shape (no route.rules key). */
  const sbRules = compileSingboxRules(Array.isArray(o.customRules) ? o.customRules : []);
  if (sbRules.rules.length) {
    cfg.route.rules = sbRules.rules;
    if (sbRules.needsDirect) outbounds.push({ type: 'direct', tag: 'direct' });
  }
  /* BUILD 2062 (M-3): sing-box traffic accounting. The Xray
   * metrics poller reads 127.0.0.1:<per-session port>/debug/vars, which
   * sing-box does not serve — sing-box sessions reported no
   * counters ("0 MB" for a live session). sing-box's clash API
   * (experimental.clash_api, official releases are built with
   * the with_clash_api tag) serves a one-shot JSON snapshot on
   * GET /connections — { downloadTotal, uploadTotal, ... } —
   * which the traffic poller reads instead. The API is bound to
   * loopback on 127.0.0.1:49202 (beside the per-session Xray metrics port) with a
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

/* ---------- subscription quota/expiry (BUILD 2064, L-2) ----------
 * Panels (3x-ui / Marzban / Remnawave / Clash shape, PattNG
 * SubscriptionInfoParser) report account state in the
 * `subscription-userinfo` response header:
 *   upload=<bytes>; download=<bytes>; total=<bytes>; expire=<unix s>
 * parseSubscriptionUserinfo returns null when the header is absent
 * or carries no recognised numeric field — the UI then shows NO
 * quota, never an invented one. Malformed fields are ignored,
 * negatives clamp to 0, an expire at/above 1e11 is epoch
 * milliseconds and normalises to seconds (PattNG's threshold). */
function parseSubscriptionUserinfo(header) {
  const raw = String(header || '').trim();
  if (!raw) return null;
  const fields = {};
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const key = part.slice(0, i).trim().toLowerCase();
    if (!['upload', 'download', 'total', 'expire'].includes(key)) continue;
    const n = Number(part.slice(i + 1).trim());
    if (!Number.isFinite(n)) continue;
    fields[key] = Math.max(0, Math.floor(n));
  }
  if (!Object.keys(fields).length) return null;
  let expire = fields.expire || 0;
  if (expire >= 100000000000) expire = Math.floor(expire / 1000);
  /* BUILD 2064 fix F2 (adversarial L-b): expire=999... used to
   * render "expires NaN-NaN-NaN". An expiry past the last
   * representable 4-digit date is not a date the panel can
   * mean — drop it to 0 (no expiry shown), never NaN. */
  if (!Number.isFinite(expire) || expire > 253402300799) expire = 0;
  return {
    upload: fields.upload || 0, download: fields.download || 0,
    total: fields.total || 0, expire,
  };
}
function quotaBytesText(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v < 1024) return v + ' B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
  if (v < 1024 * 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + ' MB';
  return (v / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}
/* subscriptionQuotaText(quota, nowMs) -> '' when there is no quota
 * to show; otherwise the honest card line: used/total (total 0 in
 * a real header = the panel's unlimited), expiry date, EXPIRED. */
function subscriptionQuotaText(quota, nowMs) {
  if (!quota || typeof quota !== 'object') return '';
  const used = (Number(quota.upload) || 0) + (Number(quota.download) || 0);
  const total = Number(quota.total) || 0;
  const expire = Number(quota.expire) || 0;
  const parts = [];
  parts.push('Used ' + quotaBytesText(used) + ' / ' + (total > 0 ? quotaBytesText(total) : 'unlimited'));
  if (expire > 0) {
    const d = new Date(expire * 1000);
    /* F2 L-b: restored/hand-edited quotas bypass the parser —
     * an invalid or >9999 date shows no expiry, never NaN. */
    if (Number.isFinite(d.getTime()) && d.getUTCFullYear() <= 9999) {
      const date = d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') +
        '-' + String(d.getUTCDate()).padStart(2, '0');
      parts.push(expire * 1000 <= (Number(nowMs) || Date.now()) ? 'EXPIRED ' + date : 'expires ' + date);
    }
  }
  return parts.join(' · ');
}
/* BUILD 2064 fix F2 (adversarial L-b): the card's quota source
 * is whichever of the live group / persisted record was
 * fetched LATER (quotaAt, falling back to updatedAt/
 * lastFetchedAt) — a store-only sub refreshed through
 * importSubscription updates the record while the group stays
 * stale, and the old `g.quota || rec.quota` showed the stale
 * one. Freshness decides even when the fresher quota is null
 * (a fetch with no header clears, it does not resurrect).
 * Returns { quota, at, source: 'group'|'record'|null }. */
function pickSubscriptionQuota(group, record) {
  const at = (x) => {
    if (!x || typeof x !== 'object') return null;
    return Number(x.quotaAt) || Number(x.updatedAt) || Number(x.lastFetchedAt) || 0;
  };
  const gAt = at(group), rAt = at(record);
  if (gAt == null && rAt == null) return { quota: null, at: 0, source: null };
  if (rAt != null && (gAt == null || rAt > gAt)) {
    return { quota: (record.quota && typeof record.quota === 'object') ? record.quota : null,
      at: rAt, source: 'record' };
  }
  return { quota: (group.quota && typeof group.quota === 'object') ? group.quota : null,
    at: gAt || 0, source: 'group' };
}
/* BUILD 2064 fix F2 (adversarial L-g): quota shape for the
 * restore allowlist — numbers only, clamped, unknown keys
 * dropped, expiry validity-clamped like the parser. Returns
 * null for anything that is not a quota object. */
function sanitizeSubscriptionQuota(q) {
  if (!q || typeof q !== 'object' || Array.isArray(q)) return null;
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  let expire = num(q.expire);
  if (expire > 253402300799) expire = 0;
  return { upload: num(q.upload), download: num(q.download),
    total: num(q.total), expire };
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
  /* BUILD 2064 (M-1): a custom profile shares as its raw
   * JSON text — there is no link form that could carry it
   * without discarding sections. */
  if (isCustomProfile(p)) {
    validateCustomProfile(p);
    return p.configText;
  }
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
    streamParamsToQuery(pr, q); // BUILD 2063 (C-5)
    return withQ('vless://' + encodeURIComponent(pr.uuid || '') + '@' + p.address + ':' + p.port);
  }
  if (p.protocol === 'vmess') {
    const j = { v: '2', ps: p.name || '', add: p.address, port: String(p.port),
      id: pr.uuid || '', aid: String(pr.alterId || 0), scy: pr.cipher || 'auto',
      net: pr.network || 'tcp', type: pr.headerType || 'none', host: pr.host || '',
      path: pr.path || '', tls: p.security || 'none', sni: pr.sni || '',
      fp: pr.fp || '', alpn: pr.alpn || '',
      cs: pr.cipherSuites || '', cp: pr.curvePreferences || '',
      esr: pr.enableSessionResumption ? '1' : '',
      vcn: pr.verifyPeerCertByName || '', pcs: pr.pinnedPeerCertSha256 || '',
      ech: pr.echConfigList || '', pqv: pr.mldsa65Verify || '',
      dialMode: pr.dialMode || '', tut: pr.tcpUserTimeout ? String(pr.tcpUserTimeout) : '',
      insecure: pr.allowInsecure ? '1' : '0' };
    if (pr.network === 'grpc') { j.type = pr.mode || ''; j.path = pr.serviceName || ''; j.host = pr.authority || ''; }
    if (pr.network === 'kcp' && pr.seed) j.path = pr.seed;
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
    if (pr.headerType) q.set('headerType', pr.headerType);
    if (pr.seed) q.set('seed', pr.seed);
    if (pr.allowInsecure) q.set('allowInsecure', '1');
    streamParamsToQuery(pr, q); // BUILD 2063 (C-5)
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
    /* BUILD 2063 (C-5): SS stream fields ride the query. */
    if (p.security && p.security !== 'none') q.set('security', p.security);
    if (pr.network && pr.network !== 'tcp') q.set('type', pr.network);
    if (pr.sni) q.set('sni', pr.sni);
    if (pr.fp) q.set('fp', pr.fp);
    if (pr.alpn) q.set('alpn', pr.alpn);
    if (pr.path) q.set('path', pr.path);
    if (pr.host) q.set('host', pr.host);
    if (pr.serviceName) q.set('serviceName', pr.serviceName);
    if (pr.headerType) q.set('headerType', pr.headerType);
    if (pr.seed) q.set('seed', pr.seed);
    if (pr.publicKey) q.set('pbk', pr.publicKey);
    if (pr.shortId) q.set('sid', pr.shortId);
    if (pr.spiderX) q.set('spx', pr.spiderX);
    if (pr.allowInsecure) q.set('allowInsecure', '1');
    streamParamsToQuery(pr, q);
    const qs = q.toString();
    return base + (qs ? '?' + qs : '') + '#' + encName(p);
  }
  if (p.protocol === 'socks' || p.protocol === 'http') {
    streamParamsToQuery(pr, q);
    const user = pr.username
      ? encodeURIComponent(pr.username) + (pr.password ? ':' + encodeURIComponent(pr.password) : '') + '@' : '';
    return withQ(p.protocol + '://' + user + p.address + ':' + p.port);
  }
  if (p.protocol === 'wireguard') {
    q.set('publickey', pr.publicKey || '');
    if (pr.reserved) q.set('reserved', String(pr.reserved).replace(/\s+/g, ''));
    q.set('address', String(pr.localAddress || '').replace(/\s+/g, ''));
    if (pr.mtu) q.set('mtu', String(pr.mtu));
    if (pr.preSharedKey) q.set('presharedkey', pr.preSharedKey);
    if (pr.remoteDNS) q.set('dns', String(pr.remoteDNS).replace(/\s+/g, ''));
    streamParamsToQuery(pr, q);
    return withQ('wireguard://' + encodeURIComponent(pr.secretKey || '') + '@' + p.address + ':' + p.port);
  }
  if (p.protocol === 'masque') {
    q.set('security', 'tls'); q.set('type', 'masque');
    if (pr.sni) q.set('sni', pr.sni);
    if (pr.fp) q.set('fp', pr.fp);
    q.set('alpn', pr.alpn || 'h3');
    if (pr.host) q.set('host', pr.host);
    if (pr.path) q.set('path', pr.path);
    if (pr.publicKey) q.set('publickey', pr.publicKey);
    q.set('address', pr.localAddress || '');
    q.set('dns', pr.remoteDNS || '');
    if (pr.headers) q.set('headers', typeof pr.headers === 'object' ? JSON.stringify(pr.headers) : String(pr.headers));
    streamParamsToQuery(pr, q);
    return withQ('masque://' + encodeURIComponent(pr.secretKey || '') + '@' + p.address + ':' + p.port);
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
  if (p.protocol === 'hysteria') {
    if (pr.sni) q.set('peer', pr.sni);
    if (pr.alpn) q.set('alpn', pr.alpn);
    if (pr.upMbps) q.set('upmbps', String(pr.upMbps));
    if (pr.downMbps) q.set('downmbps', String(pr.downMbps));
    if (pr.obfs) q.set('obfs', pr.obfs);
    if (pr.hyProtocol && pr.hyProtocol !== 'udp') q.set('protocol', pr.hyProtocol);
    if (pr.recvWindowConn) q.set('recv_window_conn', String(pr.recvWindowConn));
    if (pr.recvWindow) q.set('recv_window', String(pr.recvWindow));
    if (pr.disableMtuDiscovery) q.set('disable_mtu_discovery', '1');
    if (pr.allowInsecure) q.set('insecure', '1');
    return withQ('hysteria://' + (pr.auth ? encodeURIComponent(pr.auth) + '@' : '') + p.address + ':' + p.port);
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

/* ---------- BUILD 2064 (M-1): verbatim custom profiles ----------
 * PattNG CUSTOM / CUSTOM_OUTBOUND (fmt/CustomFmt.kt,
 * fmt/CustomOutboundFmt.kt, CoreConfigManager
 * buildV2rayCustomConfig), adapted to Ember's proof-before-
 * Connected architecture. The 2060 parseConfigJson reduced a
 * raw Xray JSON config to its first usable outbound and
 * silently discarded every other outbound/routing/DNS
 * section — that reduction is REMOVED. Now:
 *   - protocol 'custom': a full Xray config, stored raw on
 *     configText (a credential top key — vault-split, never
 *     plaintext state) and run as written. The only Ember
 *     addition is the proof SOCKS inbound Ember's TUN bridge
 *     and through-tunnel proof need: an exact compatible
 *     user SOCKS inbound on the controller port is reused,
 *     otherwise ONE named 'ember-proof-socks' loopback
 *     no-auth SOCKS inbound is injected. Conflicting
 *     tag/port/auth/listen shapes refuse by name, never a
 *     silent rewrite. No stats/metrics injection (PattNG
 *     injects per preference; Ember does not): absent
 *     stats/metrics = traffic counters honestly unavailable.
 *   - protocol 'custom-outbound': one raw outbound object,
 *     stored raw retagged 'proxy' (PattNG taggedAsProxy),
 *     unknown keys preserved, cloned verbatim into Ember's
 *     generated config. Ember DNS/routing apply around it;
 *     features that would rewrite the outbound (mux,
 *     fragment, chain/hop dialerProxy, pool catch-all)
 *     refuse by name.
 * Privacy law refusals (full custom, at build/connect):
 * access log, log file paths, dnsLog, debug/info loglevel,
 * api section/inbound, reverse, non-loopback listeners
 * (absent listen = wildcard), a user tun inbound (Ember
 * owns the TUN), metrics listener conflicts, duplicate
 * tags. Loopback dokodemo/freedom as written is allowed;
 * the proof still gates Connected. */
const CUSTOM_PROTOCOL = 'custom';
const CUSTOM_OUTBOUND_PROTOCOL = 'custom-outbound';
const EMBER_PROOF_INBOUND_TAG = 'ember-proof-socks';
function isCustomProtocol(protocol) {
  return protocol === CUSTOM_PROTOCOL || protocol === CUSTOM_OUTBOUND_PROTOCOL;
}
function isCustomProfile(p) { return !!p && isCustomProtocol(p.protocol); }
/* Stable identity hash for dedup/traffic-carry: two custom
 * configs to the same first server are NOT duplicates. */
function customConfigHash(text) {
  const s = String(text || '');
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + s.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return s.length + '-' + h1.toString(16) + h2.toString(16);
}
function isPlainJsonObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
/* Classify one parsed JSON value. Returns 'custom' or
 * 'custom-outbound'; anything else throws a NAMED reason —
 * nothing is silently discarded or half-imported. */
function classifyCustomJson(obj) {
  if (!isPlainJsonObject(obj)) {
    throw new Error('Custom JSON must be an object: a full Xray config with an "outbounds" array, or a single outbound with "protocol" and "settings"');
  }
  if ('outbounds' in obj) {
    if (!Array.isArray(obj.outbounds)) {
      throw new Error('Custom config "outbounds" is not an array — a full Xray config needs "outbounds": [ … ]');
    }
    if (!obj.outbounds.length) {
      throw new Error('Custom config has an empty "outbounds" array — there is no outbound to run');
    }
    obj.outbounds.forEach((o, i) => {
      if (!isPlainJsonObject(o) || typeof o.protocol !== 'string' || !o.protocol) {
        throw new Error('Custom config outbound ' + (i + 1) + ' has no "protocol" — every outbound needs one');
      }
    });
    return CUSTOM_PROTOCOL;
  }
  if (typeof obj.protocol === 'string' && obj.protocol) {
    if (!isPlainJsonObject(obj.settings)) {
      throw new Error('Custom outbound "' + obj.protocol + '" has no "settings" object — a single outbound needs "protocol" and "settings" (for a full config, wrap it in "outbounds": [ … ])');
    }
    return CUSTOM_OUTBOUND_PROTOCOL;
  }
  if ('inbounds' in obj || 'routing' in obj || 'dns' in obj) {
    throw new Error('This JSON looks like a full Xray config but has no "outbounds" array — nothing to run');
  }
  throw new Error('Unrecognised JSON: expected a full Xray config with an "outbounds" array, or a single outbound with "protocol" and "settings"');
}
/* Display identity from one outbound (flat or legacy nested
 * settings) — name/address/port/security for the Servers
 * row only; the config itself is never reduced to this. */
function outboundDisplayOf(o) {
  const st = (o && isPlainJsonObject(o.settings)) ? o.settings : {};
  const vnext = Array.isArray(st.vnext) ? (st.vnext[0] || {}) : {};
  const server = Array.isArray(st.servers) ? (st.servers[0] || {}) : {};
  let address = st.address || vnext.address || server.address || '';
  let port = Number(st.port || vnext.port || server.port) || 0;
  if (!address && Array.isArray(st.peers) && st.peers[0]) {
    const m = /^\[(.+)\]:(\d+)$/.exec(String(st.peers[0].endpoint || '')) ||
      /^(.+):(\d+)$/.exec(String(st.peers[0].endpoint || ''));
    if (m) { address = m[1]; port = Number(m[2]) || 0; }
  }
  const security = (o && o.streamSettings && o.streamSettings.security) || '';
  /* L-d: the derived display address persists in the public
   * half — a crafted settings.address "token: X" must not
   * land in state verbatim. */
  return { address: safeDisplayName(String(address || ''), ''), port,
    security: String(security || ''),
    protocol: String((o && o.protocol) || '') };
}
function firstProxyOutbound(outbounds) {
  return (outbounds || []).find(o => o &&
    !['freedom', 'blackhole', 'dns'].includes(String(o.protocol || '').toLowerCase())) ||
    (outbounds || [])[0] || null;
}
/* Build a custom profile from a parsed object + its source
 * text. Full config: text stored verbatim (outer whitespace
 * trimmed). Custom outbound: retagged 'proxy' first key,
 * every other key as written (PattNG taggedAsProxy). */
function makeCustomProfile(obj, text) {
  const kind = classifyCustomJson(obj);
  if (kind === CUSTOM_PROTOCOL) {
    const first = firstProxyOutbound(obj.outbounds);
    const disp = outboundDisplayOf(first);
    const fallback = 'Custom config' + (disp.protocol ? ' · ' + disp.protocol : '') +
      (disp.address ? ' ' + disp.address : '');
    const name = safeDisplayName(
      safeName(obj.remarks || (first && first.tag) || '', fallback), fallback);
    return normalizeProfile({
      id: newId(), name, protocol: CUSTOM_PROTOCOL, engine: 'v2ray',
      address: disp.address, port: disp.port, security: disp.security || 'none',
      group: '', params: { outboundProtocol: disp.protocol },
      configText: String(text || '').trim(),
    });
  }
  const retagged = { tag: 'proxy' };
  for (const k of Object.keys(obj)) if (k !== 'tag') retagged[k] = obj[k];
  const disp = outboundDisplayOf(obj);
  const fallback = 'Custom outbound · ' + disp.protocol +
    (disp.address ? ' ' + disp.address : '');
  const name = safeDisplayName(
    safeName(obj.tag && obj.tag !== 'proxy' ? obj.tag : '', fallback), fallback);
  return normalizeProfile({
    id: newId(), name, protocol: CUSTOM_OUTBOUND_PROTOCOL, engine: 'v2ray',
    address: disp.address, port: disp.port, security: disp.security || 'none',
    group: '', params: { outboundProtocol: disp.protocol },
    configText: JSON.stringify(retagged, null, 2),
  });
}
function parseCustomJson(text) {
  let j;
  try { j = JSON.parse(String(text || '')); }
  catch { throw new Error('Not a valid JSON config — check the JSON syntax'); }
  if (Array.isArray(j)) {
    throw new Error('This JSON is an array of ' + j.length + ' config(s) — import it as a list (paste import handles arrays), nothing was imported from it here');
  }
  return makeCustomProfile(j, text);
}
/* Import-surface list form: one object, or a JSON array of
 * full configs / single outbounds (PattNG array shape).
 * Returns { profiles, errors } — a bad entry is reported by
 * position with its named reason, never silently dropped,
 * and its content is never echoed into the error. */
function parseCustomJsonList(text) {
  let j;
  try { j = JSON.parse(String(text || '')); }
  catch { return { profiles: [], errors: ['Not a valid JSON config — check the JSON syntax'] }; }
  const entries = Array.isArray(j) ? j : [j];
  if (!entries.length) return { profiles: [], errors: ['This JSON array is empty — no configs in it'] };
  const profiles = [], errors = [];
  entries.forEach((entry, i) => {
    try {
      profiles.push(makeCustomProfile(entry,
        Array.isArray(j) ? JSON.stringify(entry, null, 2) : text));
    } catch (e) {
      errors.push((Array.isArray(j) ? 'Entry ' + (i + 1) + ': ' : '') + e.message);
    }
  });
  return { profiles, errors };
}
/* Back-compat name: raw Xray JSON import. Since 2064 this
 * returns a verbatim custom profile, never a reduced
 * first-outbound profile. */
function parseConfigJson(text) { return parseCustomJson(text); }
/* Structural validation of a stored custom profile (editor
 * save / validateProfile). Connect-time privacy/conflict
 * refusals live in buildCustomXrayConfig. */
function validateCustomProfile(p) {
  if (!isCustomProfile(p)) throw new Error('Not a custom profile');
  if (typeof p.configText !== 'string' || !p.configText.trim()) {
    throw new Error('This ' + (p.protocol === CUSTOM_PROTOCOL ? 'custom config' : 'custom outbound') +
      ' has no JSON stored — re-import it (its vault entry may be missing)');
  }
  let j;
  try { j = JSON.parse(p.configText); }
  catch { throw new Error('The stored custom JSON is not valid JSON — edit it or re-import the profile'); }
  const kind = classifyCustomJson(j);
  if (kind !== p.protocol) {
    throw new Error('This profile is a ' +
      (p.protocol === CUSTOM_PROTOCOL ? 'full custom config' : 'custom outbound') +
      ' but the JSON is a ' + (kind === CUSTOM_PROTOCOL ? 'full config with "outbounds"' : 'single outbound') +
      ' — import that JSON as a new profile instead of changing this profile\'s type');
  }
  return p;
}
/* Editor save for custom profiles: name/group + raw JSON.
 * Identity, subscription membership, traffic and ping
 * survive; display fields re-derive from the new JSON. */
function applyCustomProfileEdits(original, values) {
  const v = values || {};
  const protocol = (original && original.protocol) || CUSTOM_PROTOCOL;
  const text = typeof v.configText === 'string' ? v.configText : '';
  if (!text.trim()) throw new Error('The custom JSON is empty — paste a full Xray config or a single outbound');
  const made = parseCustomJson(text); // named structural errors
  if (made.protocol !== protocol) {
    throw new Error('This profile is a ' +
      (protocol === CUSTOM_PROTOCOL ? 'full custom config' : 'custom outbound') +
      ' but the pasted JSON is a ' +
      (made.protocol === CUSTOM_PROTOCOL ? 'full config with "outbounds"' : 'single outbound') +
      ' — import that JSON as a new profile instead');
  }
  const p = Object.assign({}, original || {}, made);
  p.id = (original && original.id) || made.id;
  p.name = safeDisplayName(safeName(v.name || '', made.name), made.name);
  if (typeof v.group === 'string') p.group = v.group.trim();
  else if (original && typeof original.group === 'string') p.group = original.group;
  for (const k of ['subId', 'upBytes', 'downBytes', 'ping', 'lastPingMs',
    'failStreak', 'quarantined', 'lastPingError', 'viaTunnel']) {
    if (original && original[k] !== undefined) p[k] = original[k];
  }
  delete p.link; // a custom profile's share text is its JSON, never a stale link
  return normalizeProfile(p);
}
function isLoopbackListen(listen) {
  const s = String(listen == null ? '' : listen).trim().toLowerCase()
    .replace(/^\[(.*)\]$/, '$1');
  return s === 'localhost' || s === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(s);
}
/* Ember features that cannot ride a custom profile. Returns
 * human labels; the builder and the connect sites refuse by
 * name when the list is non-empty. */
function customIncompatibleFeatures(profile, opts) {
  const o = opts || {};
  const bad = [];
  if (o.pool && Array.isArray(o.pool.profiles) && o.pool.profiles.length) bad.push('the balancer pool');
  if (o.chainProfile) bad.push('the proxy chain');
  if (o.hop && o.hop.host && o.hop.port) bad.push('the ByeDPI hop');
  if (profile && profile.protocol === CUSTOM_PROTOCOL) {
    const rules = Array.isArray(o.customRules) ? o.customRules : [];
    if (rules.some(r => r && r.enabled !== false)) bad.push('custom routing rules');
  }
  if (profile && profile.protocol === CUSTOM_OUTBOUND_PROTOCOL) {
    if (o.fragment && o.fragment.enabled === true) bad.push('fragment');
    if (o.mux === true) bad.push('mux');
  }
  return bad;
}
function assertCustomCompatible(profile, opts) {
  const bad = customIncompatibleFeatures(profile, opts);
  if (bad.length) {
    throw new Error('"' + (profile.name || 'Custom profile') + '" is a ' +
      (profile.protocol === CUSTOM_PROTOCOL ? 'verbatim custom config' : 'custom outbound') +
      ' — ' + bad.join(', ') + ' cannot apply to it. Turn ' +
      (bad.length === 1 ? 'it' : 'them') + ' off in Settings, or pick a regular profile.');
  }
}
/* BUILD 2064 fix F1 (B-1): Xray's Go encoding/json loader
 * matches struct fields CASE-INSENSITIVELY and duplicate
 * variant keys resolve last-wins, while every gate below
 * matches exact spellings. A config carrying "Log"/"Access",
 * "API", "Metrics"/"Listen", a second "Listen" beside
 * "listen", or protocol:"TUN" therefore sailed past the
 * privacy gate and ran with an access log, debug log,
 * unauthenticated API and LAN listeners (adversarial B-1,
 * proven on a real core). The walk refuses, by name, before
 * any gate/build reads the config:
 *   (a) any object holding two keys that are equal
 *       case-insensitively but spelled differently;
 *   (b) any key whose lowercase form is a known Xray config
 *       key but whose spelling is not the exact canonical
 *       one (the core would honour it; the gate would not
 *       see it).
 * Unknown keys pass untouched (verbatim means verbatim);
 * exact-case configs are unaffected. Applied to the full
 * custom config AND the custom outbound.
 * BUILD 2064 fix F4 (adversarial B-1R/M-1R + header Low):
 * Go's fold also equates long s (U+017F) with s and the
 * Kelvin sign (U+212A) with k — JS toLowerCase catches only
 * the Kelvin sign, so "acceſs"/"liſten"/"ſettings" sailed
 * past F1 and the core honoured them (access log + LAN
 * SOCKS, binary-proven). No Xray key is non-ASCII, so ANY
 * non-ASCII key anywhere in a custom config/outbound now
 * refuses by name (free-form header maps included: a
 * unicode header name is not a real shape). The duplicate
 * and known-key comparisons additionally fold ſ->s and
 * Kelvin->k, so the refusal names the folded key even if
 * the non-ASCII check is ever relaxed. The same walk
 * refuses a non-empty masterKeyLog anywhere (M-1R: TLS
 * traffic secrets to an arbitrary path, the log.access
 * privacy class; empty string is the core's disable and
 * builds). One exemption: the immediate keys of a
 * "headers" object are free-form HTTP header names, not
 * Xray keys — a header literally named "Path" builds; the
 * duplicate-variant and non-ASCII refusals still apply
 * inside header maps, and nested objects under a header
 * value are walked normally. */
const CUSTOM_KNOWN_KEYS = (() => {
  const exact = ['log', 'access', 'error', 'loglevel', 'dnsLog', 'api',
    'reverse', 'metrics', 'stats', 'listen', 'protocol', 'tag', 'settings',
    'address', 'port', 'inbounds', 'outbounds', 'routing', 'rules',
    'inboundTag', 'outboundTag', 'domain', 'ip', 'network', 'streamSettings',
    'sockopt', 'dialerProxy', 'auth', 'udp', 'sniffing', 'destOverride',
    'services', 'servers', 'users', 'id', 'password',
    /* extended structural vocabulary (same Go-matching class) */
    'remarks', 'dns', 'policy', 'observatory', 'burstObservatory',
    'balancers', 'balancerTag', 'selector', 'strategy', 'fallbackTag',
    'domainStrategy', 'domainMatcher', 'type', 'enabled', 'routeOnly',
    'metadataOnly', 'allocate', 'refresh', 'concurrency', 'accounts',
    'user', 'pass', 'username', 'method', 'encryption', 'flow', 'security',
    'wsSettings', 'grpcSettings', 'tlsSettings', 'realitySettings',
    'tcpSettings', 'kcpSettings', 'quicSettings', 'httpSettings',
    'splithttpSettings', 'xhttpSettings', 'finalmask', 'headers', 'path',
    'serviceName', 'serverName', 'fingerprint', 'alpn', 'allowInsecure',
    'publicKey', 'shortId', 'spiderX', 'vnext', 'peers', 'endpoint',
    'secretKey', 'preSharedKey', 'mtu', 'reserved', 'levels', 'system',
    'source', 'sourcePort', 'attrs', 'redirect', 'userLevel', 'mux',
    /* F8 H-1R6: honoured routing-rule matcher fields —
     * a case variant (Process/LOCALPORT/…) must refuse
     * by name, the core's Go fold honours it. */
    'process', 'localPort', 'localIP', 'sourceIP', 'vlessRoute',
    'xudpConcurrency', 'xudpProxyUDP443', 'packetEncoding', 'fragment',
    'packets', 'length', 'interval', 'maxSplit', 'tcpFastOpen', 'tproxy',
    'mark', 'tcpMptcp', 'tcpKeepAliveInterval', 'tcpKeepAliveIdle',
    'tcpUserTimeout', 'tcpCongestion', 'interface', 'v6only',
    'tcpWindowClamp', 'penetrate', 'happyEyeballs', 'tryDelayMs',
    'prioritizeIPv6', 'maxConcurrentTry', 'echConfigList', 'echSockopt',
    'proxySettings', 'downloadSettings',
    'verifyPeerCertByName', 'pinnedPeerCertSha256', 'cipherSuites',
    'curvePreferences', 'masterKeyLog', 'enableSessionResumption',
    'minVersion', 'maxVersion', 'rejectUnknownSni', 'disableSystemRoot',
    'authority', 'mode', 'extra', 'seed', 'header', 'tti', 'uplinkCapacity',
    'downlinkCapacity', 'congestion', 'readBufferSize', 'writeBufferSize',
    'acceptProxyProtocol', 'followRedirect', 'timeout', 'handshake',
    'connIdle', 'uplinkOnly', 'downlinkOnly', 'bufferSize',
    'statsUserUplink', 'statsUserDownlink', 'statsInboundUplink',
    'statsInboundDownlink', 'statsOutboundUplink', 'statsOutboundDownlink',
    'bridges', 'portals', 'hosts', 'queryStrategy', 'disableCache',
    'disableFallback', 'disableFallbackIfMatch', 'clientIp', 'serveStale',
    'serveExpiredTTL', 'enableParallelQuery', 'useSystemHosts',
    'subjectSelector', 'pingConfig', 'destination', 'sampling',
    'healthCheck', 'checkInterval', 'checkFrequency'];
  const map = new Map();
  for (const k of exact) map.set(k.toLowerCase(), k);
  return map;
})();
/* F4 B-1R: fold exactly the characters Go encoding/json
 * folds — ASCII case, long s U+017F -> s, Kelvin U+212A
 * -> k (JS toLowerCase already maps the Kelvin sign; the
 * explicit replace keeps the fold independent of that). */
function foldCustomKey(k) {
  return k.replace(/ſ/g, 's').replace(/K/g, 'k').toLowerCase();
}
function assertNoCaseVariantKeys(value, pathLabel, depth, inHeaderMap) {
  if ((depth || 0) > 200) {
    throw new Error('Custom config refused: JSON nested deeper than 200 levels at ' +
      (pathLabel || 'the top level') + ' — Ember cannot gate it safely.');
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) =>
      assertNoCaseVariantKeys(v, pathLabel + '[' + i + ']', (depth || 0) + 1));
    return;
  }
  if (!isPlainJsonObject(value)) return;
  const seen = new Map(); // folded -> first spelling
  for (const k of Object.keys(value)) {
    /* F4 B-1R: no Xray key is non-ASCII; a unicode key can
     * only be a Go-fold disguise (ſ/Kelvin) or meaningless.
     * Refuse by name everywhere, header maps included. */
    if (/[^\x00-\x7F]/.test(k)) {
      throw new Error('Custom config refused: key "' + k.slice(0, 80) + '" at ' +
        (pathLabel || 'the top level') + ' contains non-ASCII characters — ' +
        'the core folds some of them onto real Xray keys (long s onto "s", ' +
        'the Kelvin sign onto "k"), so Ember cannot gate it safely. ' +
        'Spell keys in plain ASCII, exactly as Xray documents them.');
    }
    const lower = foldCustomKey(k);
    const first = seen.get(lower);
    if (first !== undefined && first !== k) {
      throw new Error('Custom config refused: "' + first.slice(0, 80) + '" and "' +
        k.slice(0, 80) + '" at ' + (pathLabel || 'the top level') +
        ' are the same Xray key spelled two ways — the core honours the last one ' +
        'case-insensitively, so Ember cannot gate it safely. Keep one exact spelling.');
    }
    seen.set(lower, k);
    /* F4 Low: immediate "headers" keys are free-form HTTP
     * header names ("Path", "Host", …), exempt from the
     * known-key walk; duplicates/non-ASCII above still bite. */
    if (!inHeaderMap) {
      const canonical = CUSTOM_KNOWN_KEYS.get(lower);
      if (canonical && canonical !== k) {
        throw new Error('Custom config refused: key "' + k.slice(0, 80) + '" at ' +
          (pathLabel || 'the top level') + ' is a case variant of the Xray key "' +
          canonical + '" — the core matches keys case-insensitively, so Ember ' +
          'cannot gate it safely. Spell it exactly "' + canonical + '".');
      }
      /* F4 M-1R: masterKeyLog writes TLS traffic secrets to
       * an arbitrary path — refuse non-empty anywhere, like
       * log.access. (A case/ſ variant already refused above;
       * a header named masterKeyLog is just a header.) */
      if (k === 'masterKeyLog') {
        const v = value[k];
        const nonEmpty = typeof v === 'string' ? !!v.trim() : !!v;
        if (nonEmpty) {
          throw new Error('Custom config refused: masterKeyLog is set at ' +
            (pathLabel || 'the top level') + ' — it writes TLS traffic ' +
            'secrets to a file. Remove "masterKeyLog" or set it to "" (privacy).');
        }
      }
    }
  }
  for (const k of Object.keys(value)) {
    assertNoCaseVariantKeys(value[k], pathLabel ? pathLabel + '.' + k : k,
      (depth || 0) + 1, k === 'headers' && isPlainJsonObject(value[k]));
  }
}
/* BUILD 2064 fix F1 (L-d): a custom outbound rides Ember's
 * generated config, where Ember's own internal tags exist
 * (direct/metrics/dns-out/…) or are reserved. A verbatim
 * dialerProxy naming one would dial through Ember's freedom
 * inbound-side plumbing or dangle — refuse by name. The
 * outbound's own tag is retagged 'proxy', so 'proxy' is a
 * self-reference and refuses too. */
function assertCustomOutboundDialerProxy(raw) {
  const internal = t => RESERVED_OUTBOUND_TAGS.has(t) || t === 'proxy' ||
    t === 'pool' || t.startsWith(POOL_MEMBER_PREFIX) || t === 'chain-hop';
  const walk = v => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!isPlainJsonObject(v)) return;
    for (const k of Object.keys(v)) {
      if (k === 'dialerProxy' && typeof v[k] === 'string') {
        const t = v[k].trim();
        if (t && internal(t)) {
          throw new Error('Custom outbound refused: sockopt.dialerProxy names "' + t +
            '", an Ember internal tag — a custom outbound cannot dial through ' +
            'Ember\'s own direct/metrics/dns plumbing. Remove dialerProxy or ' +
            'use a full custom config with its own outbounds.');
        }
      }
      walk(v[k]);
    }
  };
  walk(raw);
}
/* BUILD 2064 fix F1 (H-1): a full custom config must not earn
 * Connected while general traffic goes direct. Refused by
 * name: (1) a UNIVERSAL routing rule (no matcher, or every
 * matcher group universal — network tcp,udp, port 0-65535,
 * domain regexp:.* / keyword:'' class, full-range IP, …,
 * reusing the FV universality helpers) whose outboundTag
 * resolves to a freedom/direct outbound (or a balancer that
 * can select one); (2) any rule whose inboundTag names the
 * proof inbound (ember-proof-socks, or the reused user SOCKS
 * tag) and routes to freedom/direct — the proof/TUN inbound
 * may not be singled out for direct; (3) a freedom FIRST
 * outbound (the default route for unmatched traffic) while a
 * proxy outbound exists and no universal rule routes to a
 * non-direct outbound — proof-hosts-to-proxy plus
 * everything-else-default-direct is the same lie without a
 * universal rule. Legit split routing (geoip:ir -> direct
 * with a proxy default / universal proxy rule) builds.
 * BUILD 2064 fix F4 (adversarial H-1R + tiling residual):
 * (4) RE-ENTRY outbounds refuse by name before routing is
 * even read: a "loopback" outbound (re-injects into the
 * dispatcher under a chosen inboundTag, where a narrowed
 * rule sends it freedom — binary-proven direct), and a
 * socks/http outbound (flat settings.address/port, the
 * 26.12.8 shape, or the removed servers[] shape) or a
 * freedom settings.redirect addressed to loopback at one
 * of this config's own inbound ports (proof inbound
 * included) — dialling your own inbound is the same loop
 * with a socket. A socks/http outbound to loopback at any
 * OTHER port (a local proxy chain) and to any remote host
 * builds. (5) TILING POOLING: direct rules that are
 * universal in every dimension except the pooled one(s)
 * are unioned — network x port as a grid (tcp-direct +
 * udp-direct, port halves, and their mixes), sourcePort
 * ranges, sniffed-protocol sets, destination-IP tokens
 * and source-IP tokens (IP halves, attrs-narrowed or not:
 * attrs count universal, as in ruleIsUniversal). A pooled
 * union covering everything refuses by name.
 * Residual (documented precisely, editor-visible): what
 * pooling still cannot see — (i) DOMAIN tiling below the
 * FV-3/R-1/F1 bars (below-12 TLD enumerations like
 * domain:com/org/net/io sets, TLD-shape classes covering
 * < 18/26 template spellings, obscure-gTLD enumerations):
 * BUILD 2065 F1 (H-2) pools custom direct domain tokens
 * through domainTokensCoverAll like the editor union, so
 * tiling halves and 11-per-rule enumerations refuse; the
 * pooled bar itself is the probe/template/enumeration
 * heuristic whose precise bounds are recorded at
 * domainTokensCoverAll; (ii) CROSS-
 * dimension tilings outside the network x port grid
 * (IP-half x network, domain-rule + IP-rule covering
 * sniffed vs unsniffed traffic, protocol x port mixes);
 * (iii) user-split rules (a "user" matcher cannot cover
 * the no-auth proof/TUN inbound, so it cannot earn the
 * proof by itself); (iv) inbound-split rules (covering
 * every inbound means naming the proof inbound, refused
 * by (2); an untagged proof inbound is matched by no
 * inboundTag rule, and inboundTag:[""] collapses to
 * universal, refused by (1)). Freedom-only configs still
 * build — documented, editor-visible, direct-all preset
 * parity. Same recorded class as FV-1..3/L-f.
 * BUILD 2064 fix F8 (adversarial H-1R6): (6) the
 * first-freedom CREDIT in (3) is exact-only — the
 * over-approximating universality that is fail-closed
 * for direct rules was fail-open as credit (a narrowed
 * process/attrs/localPort/localIP/sourceIP/vlessRoute/
 * domain/protocol/single-family-IP proxy rule satisfied
 * (3) while general traffic defaulted to freedom). Only
 * provably-exact universals earn credit now; see
 * ruleEarnsUniversalCredit. */
function customRulePortRanges(spec) {
  const out = [];
  const toks = Array.isArray(spec) ? spec : [spec];
  for (const tok of toks) {
    for (const part of String(tok == null ? '' : tok).split(',')) {
      const m = /^\s*(\d+)(?:-(\d+))?\s*$/.exec(part);
      if (!m) return null; // unparsable: core rejects it; not universal here
      out.push({ lo: Number(m[1]), hi: m[2] ? Number(m[2]) : Number(m[1]) });
    }
  }
  return out;
}
/* F4 H-1R + F5 H-1R2: loopback-dial test for outbound
 * addresses. A resolver honours far more spellings than
 * dotted decimal (round-3 binary-proven: 0177.0.0.1 octal,
 * 127.0.0.1. trailing dot, ::ffff:127.0.0.1 and
 * ::ffff:7f00:1 v4-mapped, 0x7f.0.0.1 hex part,
 * 017700000001 octal integer), so numeric forms are
 * NORMALIZED to a 32-bit value before the loopback test:
 * inet_aton shapes (1-4 parts, each decimal / 0x hex /
 * leading-0 octal; the last part fills the remaining
 * bytes), trailing dot, zone suffix, v4-mapped and
 * v4-compatible v6. Overflow wraps (masked) — a resolver
 * that wraps lands on loopback, one that rejects never
 * dials; either way refusing at an own inbound port is
 * fail-closed and no legit public proxy is spelled so.
 * 127/8 and 0/8 (this-host) count, plus the wildcard
 * forms a dial turns into loopback (0.0.0.0 / ::) and
 * localhost spellings. */
function numericIpPartValues(tok) {
  if (/^0x[0-9a-f]+$/.test(tok)) return [BigInt(tok)];
  if (!/^\d+$/.test(tok)) return null;
  const values = [BigInt(tok)]; // decimal reading
  if (tok.length > 1 && tok[0] === '0' && /^[0-7]+$/.test(tok)) {
    values.push(BigInt('0o' + tok)); // octal reading (inet_aton)
  }
  return values;
}
/* All 32-bit readings of a numeric IPv4 spelling, or null
 * when it is not numeric-IP-shaped at all (a hostname). */
function numericIpv4Values(s) {
  const parts = s.split('.');
  if (parts.length > 4) return null;
  const options = parts.map(numericIpPartValues);
  if (options.some(o => !o)) return null;
  let combos = [[]];
  for (const opts of options) {
    combos = combos.flatMap(c => opts.map(v => c.concat(v)));
  }
  return combos.map(vals => {
    let value = 0n;
    vals.forEach((v, i) => {
      const width = i < vals.length - 1 ? 8n : BigInt(8 * (5 - vals.length));
      const shift = i < vals.length - 1
        ? BigInt(24 - 8 * i) : 0n;
      value |= (v & ((1n << width) - 1n)) << shift;
    });
    return Number(value & 0xffffffffn);
  });
}
function ipv4ValueIsLoopback(value) {
  const first = Math.floor(value / 16777216);
  return first === 127 || first === 0;
}
function isLoopbackDialAddress(address) {
  let s = String(address == null ? '' : address).trim().toLowerCase()
    .replace(/^\[(.*)\]$/, '$1');
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  s = s.replace(/\.+$/, ''); // trailing-dot FQDN spelling of an IP
  if (!s) return false;
  if (/^([a-z0-9-]+\.)*localhost$/.test(s)) return true;
  if (s.includes(':')) {
    /* IPv6: expand, then ::1 / :: / v4-mapped
     * (::ffff:a.b.c.d, ::ffff:7f00:1) / v4-compatible. */
    let tail = [];
    if (s.includes('.')) {
      const cut = s.lastIndexOf(':');
      const v4 = numericIpv4Values(s.slice(cut + 1));
      if (!v4) return false;
      if (v4.some(ipv4ValueIsLoopback) &&
          /^0*:?0*:?0*:?0*:?0*:(ffff)?:?$/.test(s.slice(0, cut + 1))) {
        return true;
      }
      const v = v4[0];
      tail = [Math.floor(v / 65536), v % 65536];
      s = s.slice(0, cut);
      if (s.endsWith(':')) s += ':';
      if (!s) s = '::';
    }
    const halves = s.split('::');
    if (halves.length > 2) return false;
    const groupsOf = part => part === '' ? [] : part.split(':');
    let groups;
    if (halves.length === 2) {
      const left = groupsOf(halves[0]);
      const right = groupsOf(halves[1]);
      const missing = 8 - tail.length - left.length - right.length;
      if (missing < 1) return false;
      groups = left.concat(Array(missing).fill('0'), right);
    } else {
      groups = groupsOf(s);
      if (groups.length + tail.length !== 8) return false;
    }
    const values = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return false;
      values.push(parseInt(g, 16));
    }
    const all = values.concat(tail);
    if (all.every(v => v === 0)) return true; // :: wildcard dial
    if (all.slice(0, 7).every(v => v === 0) && all[7] === 1) return true;
    if (all.slice(0, 5).every(v => v === 0) &&
        (all[5] === 0xffff || all[5] === 0)) {
      return ipv4ValueIsLoopback(all[6] * 65536 + all[7]);
    }
    return false;
  }
  const v4 = numericIpv4Values(s);
  return !!v4 && v4.some(ipv4ValueIsLoopback);
}
/* F5 H-1R2: an inbound (or dial-target) port spec — a
 * number, a numeric string, Xray's "11084-11086" range
 * form, or a comma list of those — expanded into a set.
 * Clamped to 1-65535, so even "1-65535" is a bounded
 * 65535 entries; a reversed range expands swapped
 * (core rejects it, refusing is fail-closed). */
function expandPortSpec(spec, into) {
  const out = into || new Set();
  const toks = Array.isArray(spec) ? spec : [spec];
  for (const tok of toks) {
    if (typeof tok === 'number') {
      if (Number.isInteger(tok) && tok >= 1 && tok <= 65535) out.add(tok);
      continue;
    }
    for (const part of String(tok == null ? '' : tok).split(',')) {
      const m = /^\s*(\d+)(?:-(\d+))?\s*$/.exec(part);
      if (!m) continue;
      let lo = Number(m[1]);
      let hi = m[2] ? Number(m[2]) : lo;
      if (lo > hi) { const t = lo; lo = hi; hi = t; }
      lo = Math.max(1, lo); hi = Math.min(65535, hi);
      for (let port = lo; port <= hi; port++) out.add(port);
    }
  }
  return out;
}
/* F5 H-1R2: EVERY dial target an outbound's settings
 * carry, whatever the protocol — a matched proxy-protocol
 * inbound+outbound pair (shadowsocks servers[], vless /
 * trojan flat address+port, vmess vnext[], wireguard
 * peers[].endpoint, freedom redirect, socks/http) re-enters
 * exactly like the F4 socks shape, so collection is by
 * SHAPE, not protocol name: any nested address+port pair
 * anywhere in settings, plus endpoint/redirect host:port
 * strings. F6 defence-in-depth: the same walk runs over
 * streamSettings too — xhttp downloadSettings (and its
 * extra.downloadSettings twin) carry a literal
 * address+port dial target; round 4 found no working
 * re-entry through it (the download connection is
 * session-bound to the upload server), but a loopback
 * download target at an own inbound / proof port is the
 * same shape class and refuses, while remote and
 * local-non-inbound download targets build. */
function collectOutboundDialTargets(settings) {
  const targets = [];
  const seen = new Set();
  const walk = node => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (!Array.isArray(node)) {
      if (node.address !== undefined && node.port !== undefined) {
        targets.push({ address: node.address, port: node.port });
      }
      for (const key of ['endpoint', 'redirect']) {
        const raw = node[key];
        if (typeof raw !== 'string' || !raw.trim()) continue;
        const m = /^(?:\[(.+)\]|(.+)):(\d+(?:-\d+)?)$/.exec(raw.trim());
        if (m) targets.push({ address: m[1] || m[2], port: m[3] });
      }
    }
    for (const v of Object.values(node)) walk(v);
  };
  walk(settings);
  return targets;
}
/* F6 H-1R3: in-config dns.hosts resolution. A hostname
 * dial target is not safe just because it is not a
 * loopback literal: with sockopt/freedom domainStrategy
 * UseIP the core resolves it through its internal DNS,
 * where the config's own dns.hosts can map it to
 * loopback at an own inbound port (round-4 binary-proven
 * fetch 200 with proof hosts blackholed). The hosts map
 * is in the config text, so it is statically checkable —
 * unlike attacker/wildcard external DNS, which stays the
 * documented residual. Core semantics, binary-verified
 * on 26.12.8 (controls: no-xray fetch 000, direct 200):
 * keys are domain-rule matchers — plain exact, full:
 * exact, domain: suffix (apex + subdomains, dot
 * boundary; a dot-prefixed value domain:.example.net
 * is a dot-suffix — subdomains only, apex excluded,
 * F7 H-1R5 binary-verified), keyword: substring,
 * regexp: pattern, geosite: list — with the domain
 * part case-insensitive and the prefix case-sensitive;
 * a trailing-dot or
 * space-padded plain key matches nothing, while a
 * trailing-dot / upper-case / space-padded dial address
 * still matches the exact key. Values are a string or an
 * array (the core picks randomly, so ANY loopback entry
 * counts), whitespace-trimmed, and a hostname value
 * chains through the same map (alias -> loopback
 * honoured). Value spellings the core does not honour as
 * IPs (0177.0.0.1, 127.0.0.1., localhost) still refuse
 * through isLoopbackDialAddress normalization —
 * fail-closed, and no working config maps so. A
 * geosite: key cannot be evaluated from the config
 * text; it counts as "unknown" and only refuses in the
 * narrow re-entry combination (loopback value +
 * hostname dial target at an own inbound port), never
 * on its own — a geosite:ads -> 127.0.0.1 block entry
 * with no such dial target builds. F7 H-1R5: regexp:
 * keys are ALWAYS unknown, even when JS compiles them —
 * the core's RE2 and JS diverge on constructs both
 * accept (POSIX classes [[:alpha:]], Unicode classes
 * \p{L}, \A/\z/\a, \Q..\E, possessives, …), so a JS
 * no-match proves nothing about the core (binary-
 * verified fetch 200 for the POSIX and \p{L} spellings
 * the old JS evaluation missed). A regexp: entry
 * therefore refuses only in the same narrow re-entry
 * combination as geosite:; standalone it builds. */
function customDnsHostsEntries(cfg) {
  if (!cfg || cfg.dns === undefined || cfg.dns === null) return [];
  if (!isPlainJsonObject(cfg.dns)) {
    throw new Error('Custom config "dns" is not an object — fix it or remove the section');
  }
  const hosts = cfg.dns.hosts;
  if (hosts === undefined || hosts === null) return [];
  if (!isPlainJsonObject(hosts)) {
    throw new Error('Custom config "dns.hosts" is not an object — fix it or remove it');
  }
  return Object.keys(hosts).map(key => {
    const raw = hosts[key];
    const values = Array.isArray(raw) ? raw : [raw];
    for (const v of values) {
      if (typeof v !== 'string') {
        /* The core rejects non-string hosts values at load
         * (a null value panics it) — name it here instead. */
        throw new Error('Custom config refused: dns.hosts entry "' +
          key.slice(0, 80) + '" has a non-string value — hosts values must ' +
          'be an IP/hostname string or an array of them.');
      }
    }
    return { key, values };
  });
}
function normalizeDialHostname(address) {
  return String(address == null ? '' : address).trim().toLowerCase()
    .replace(/\.+$/, '');
}
/* true / false / 'unknown' (geosite: and friends, and
 * every regexp: key — RE2-vs-JS divergence, F7 H-1R5). */
function dnsHostsKeyMatches(key, hostname) {
  const host = normalizeDialHostname(hostname);
  if (key.startsWith('full:')) {
    return key.slice(5).toLowerCase() === host;
  }
  if (key.startsWith('domain:')) {
    const d = key.slice(7).toLowerCase();
    /* F7 H-1R5: a dot-prefixed value is a dot-suffix in
     * the core — subdomains match, the apex does not
     * (host.endsWith('.example.net') is false for the
     * apex 'example.net' itself). domain:..example.net
     * stays a non-match for real hostnames, as in the
     * core (binary-verified fetch 000). */
    if (d.startsWith('.')) return host.endsWith(d);
    return host === d || host.endsWith('.' + d);
  }
  if (key.startsWith('keyword:')) {
    return host.includes(key.slice(8).toLowerCase());
  }
  if (key.startsWith('regexp:')) return 'unknown';
  if (key.includes(':')) return 'unknown'; // geosite: etc.
  return key.toLowerCase() === host;
}
/* F7 H-1R5 (proof hosts only): positive-only regexp
 * evaluation. regexp: keys are unknown for re-entry
 * (above), but a pattern that provably matches a proof
 * host and maps it to loopback still refuses by name,
 * closing the round-5 Low spellings
 * (regexp:^[[:alpha:]]+\.cloudflare\.com$ and friends)
 * and preserving the F6 evaluable-regexp proof refusal.
 * The known RE2 constructs are translated to JS first
 * (POSIX classes, \p/\P via the u flag, \A/\z, \a,
 * \Q..\E, (?P<name>, (?P=name), leading (?flags),
 * possessive quantifiers, \C). This is deliberately
 * NOT an equivalence proof: a translated match refuses
 * (over-approximation can only refuse a loopback proof
 * mapping, which has no legit use), while a no-match
 * or an untranslatable/uncompilable pattern builds
 * under the cert argument, exactly like geosite:. */
function regexpHostsKeyMatchesProofHost(pattern, hostname) {
  let p = String(pattern);
  const posix = {
    alnum: 'A-Za-z0-9', alpha: 'A-Za-z', ascii: '\\x00-\\x7f',
    blank: ' \\t', cntrl: '\\x00-\\x1f\\x7f', digit: '0-9',
    graph: '!-~', lower: 'a-z', print: ' -~',
    punct: '!-/:-@\\[-`{-~', space: '\\s', upper: 'A-Z',
    word: 'A-Za-z0-9_', xdigit: 'A-Fa-f0-9',
  };
  p = p.replace(/\[:(\^?)([a-z]+):\]/g, (m, neg, name) =>
    Object.prototype.hasOwnProperty.call(posix, name)
      ? (neg ? '^' + posix[name] : posix[name]) : m);
  p = p.replace(/\\Q([\s\S]*?)(?:\\E|$)/g, (m, lit) =>
    lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  p = p.replace(/\(\?P<([A-Za-z_][A-Za-z0-9_]*)>/g, '(?<$1>')
    .replace(/\(\?P=([A-Za-z_][A-Za-z0-9_]*)\)/g, '\\k<$1>')
    .replace(/\\A/g, '^').replace(/\\z/g, '$')
    .replace(/\\a/g, '\\x07').replace(/\\C/g, '.')
    .replace(/([*+?]|\{\d+(?:,\d*)?\})\+/g, '$1');
  let flags = '';
  let m;
  while ((m = /^\(\?([A-Za-z-]*)(?::|\))/.exec(p)) && !p.startsWith('(?:') &&
      !p.startsWith('(?=') && !p.startsWith('(?!') &&
      !p.startsWith('(?<')) {
    if (!m[0].endsWith(')')) break; // (?flags:...) — JS handles it
    const [add, remove] = m[1].split('-');
    if (/x/.test(m[1])) return false; // extended mode: not translated
    for (const f of add || '') {
      if ('ims'.includes(f) && !flags.includes(f)) flags += f;
      else if (f !== 'U') return false;
    }
    for (const f of remove || '') flags = flags.replace(f, '');
    p = p.slice(m[0].length);
  }
  const host = normalizeDialHostname(hostname);
  try { return new RegExp(p, flags + 'u').test(host); } catch { /* fall through */ }
  if (/\\[pP]/.test(p)) return false;
  try { return new RegExp(p, flags).test(host); } catch { return false; }
}
/* Does dns.hosts resolve this hostname to a loopback
 * spelling (directly, in an array, or through a chained
 * hostname value)? Returns { loopback, unknown, key } —
 * unknown = an unevaluable key (geosite:/regexp) carries
 * a loopback(-chained) value and MIGHT match. */
function dnsHostsResolvesLoopback(entries, hostname, seen) {
  const host = normalizeDialHostname(hostname);
  if (!host) return { loopback: false, unknown: false, key: '' };
  const visited = seen || new Set();
  if (visited.has(host) || visited.size > 16) {
    return { loopback: false, unknown: false, key: '' }; // chain cycle: core dial fails
  }
  visited.add(host);
  let unknownKey = '';
  for (const entry of entries || []) {
    const match = dnsHostsKeyMatches(entry.key, host);
    if (match === false) continue;
    for (const raw of entry.values) {
      if (dnsHostsValueResolvesLoopback(entries, raw, visited)) {
        if (match === true) return { loopback: true, unknown: false, key: entry.key };
        unknownKey = entry.key;
      }
    }
  }
  return { loopback: false, unknown: !!unknownKey, key: unknownKey };
}
/* One hosts value: a loopback spelling, or a hostname
 * chaining through the same map to one. */
function dnsHostsValueResolvesLoopback(entries, raw, visited) {
  const value = String(raw == null ? '' : raw).trim();
  if (!value) return false;
  if (isLoopbackDialAddress(value)) return true;
  if (value.includes(':') ||
      numericIpv4Values(value.replace(/\.+$/, ''))) return false;
  /* Hostname value: chain through the same map
   * (branch-local visited copy, so an earlier
   * unevaluable entry cannot mask a later exact
   * chain through the same alias). */
  return dnsHostsResolvesLoopback(entries, value,
    new Set(visited || [])).loopback;
}
/* F6 H-1R3 (proof hosts): dns.hosts mapping an Ember
 * proof host itself to loopback refuses by name. The
 * proof fetches are HTTPS with certificate verification
 * for the proof hostname, so a loopback (or public-IP)
 * mapping cannot fake a proof pass — binary-verified: a
 * local self-signed server for speed.cloudflare.com
 * reached via hosts->127.0.0.1 answers --insecure (200)
 * and fails system-CA verification (000). Public-IP
 * pinning of a proof host therefore builds (cert
 * protects it, DNS pinning is legit); a loopback mapping
 * can only break the proof or attempt to poison the
 * exit-IP/ping reads, has no legit use, and refuses.
 * Unevaluable keys (geosite:google -> loopback) build
 * under the same cert argument — documented residual.
 * F7 H-1R5: regexp: keys are unknown in the matcher, so
 * they get the positive-only translated check
 * (regexpHostsKeyMatchesProofHost) here — a pattern that
 * provably matches a proof host and maps it to loopback
 * (directly or through a chained hostname value) refuses
 * in the dot-suffix/POSIX/Unicode spellings too. */
const CUSTOM_PROOF_HOSTS = ['speed.cloudflare.com', 'www.google.com',
  'www.cloudflare.com', 'api.ipify.org'];
function assertDnsHostsNotProofLoopback(entries) {
  const refuse = (key, host) => {
    throw new Error('Custom config refused: dns.hosts entry "' +
      key.slice(0, 80) + '" maps Ember\'s proof host "' + host +
      '" to loopback — the tunnel proof fetches that host over HTTPS, ' +
      'so the mapping can only break the proof or poison its exit-IP ' +
      'read. Remove the mapping (pinning the host to a public IP is ' +
      'allowed).');
  };
  for (const host of CUSTOM_PROOF_HOSTS) {
    const r = dnsHostsResolvesLoopback(entries, host);
    if (r.loopback) refuse(r.key, host);
    for (const entry of entries || []) {
      if (!entry.key.startsWith('regexp:')) continue;
      if (!regexpHostsKeyMatchesProofHost(entry.key.slice(7), host)) continue;
      if (entry.values.some(v => dnsHostsValueResolvesLoopback(entries, v))) {
        refuse(entry.key, host);
      }
    }
  }
}
/* F4 H-1R + F5 H-1R2 + F6 H-1R3: refuse re-entry
 * outbounds — any outbound (routed, balancer-selected,
 * or unused: ALL are checked) dialing a loopback
 * spelling at one of this config's own inbound ports,
 * whatever its protocol, whether the loopback is literal
 * or reached through the config's own dns.hosts.
 * inboundPorts = own inbound port specs (ranges expanded;
 * proof inbound included for a full config, Ember's proof
 * port for a custom outbound). hostsEntries = the full
 * config's dns.hosts (empty for a custom outbound, which
 * carries no dns section). */
function assertNoReentryOutbounds(outbounds, inboundPorts, hostsEntries) {
  const ownPorts = new Set();
  for (const spec of inboundPorts || []) expandPortSpec(spec, ownPorts);
  for (const o of outbounds || []) {
    if (!o || typeof o !== 'object') continue;
    const proto = String(o.protocol || '').trim().toLowerCase();
    const label = 'outbound "' + (o.tag || proto || '?') + '"';
    if (proto === 'loopback') {
      throw new Error('Custom config refused: ' + label + ' is a "loopback" ' +
        'outbound — it re-injects traffic into the dispatcher under a chosen ' +
        'inboundTag, where a narrowed rule can send it direct (freedom) while ' +
        'the proof hosts ride the proxy. Remove the loopback outbound.');
    }
    /* F6 Low (proxySettings): the shipped core REMOVED
     * outbound proxySettings — any non-null value fails
     * config load (binary-verified 26.12.8), so the old
     * freedom+proxySettings->proxy direct refusal was not
     * an over-refusal in effect; name the real reason and
     * the migration instead, for every outbound. */
    if (o.proxySettings !== undefined && o.proxySettings !== null) {
      throw new Error('Custom config refused: ' + label + ' carries ' +
        '"proxySettings", which the shipped Xray core removed — it fails ' +
        'to load. Migrate it to streamSettings.sockopt.dialerProxy ' +
        'naming the outbound to dial through, or remove it.');
    }
    const targets = collectOutboundDialTargets(o.settings)
      .concat(collectOutboundDialTargets(o.streamSettings));
    for (const t of targets) {
      const hit = [...expandPortSpec(t.port)].find(port => ownPorts.has(port));
      if (hit === undefined) continue;
      if (isLoopbackDialAddress(t.address)) {
        throw new Error('Custom config refused: ' + label +
          (proto ? ' (' + proto + ')' : '') +
          ' dials loopback port ' + hit + ', one of this config\'s ' +
          'own inbound ports — traffic re-enters through that inbound, where ' +
          'a narrowed rule can send it direct (freedom) while the proof hosts ' +
          'ride the proxy. Point it at the real proxy, or remove it.');
      }
      /* F8 Low: a canonical IP-literal dial (non-loopback —
       * loopback refused just above) is never resolved
       * through dns.hosts, so an unknown (regexp/geosite)
       * loopback hosts entry cannot remap it into an own
       * inbound — binary-verified: public-IP dial fetch 000
       * under regexp:.* -> 127.0.0.1, hostname dial 200.
       * Non-canonical numeric spellings (octal/hex/trailing
       * dot) keep the refusal — only the exact literal
       * forms skip the hosts check. */
      const dialLiteral = String(t.address == null ? '' : t.address).trim()
        .replace(/^\[(.*)\]$/, '$1');
      if (isIpv4Literal(dialLiteral) || isIpv6Literal(dialLiteral)) continue;
      const resolved = dnsHostsResolvesLoopback(hostsEntries, t.address);
      if (resolved.loopback || resolved.unknown) {
        throw new Error('Custom config refused: ' + label +
          (proto ? ' (' + proto + ')' : '') + ' dials "' +
          String(t.address).trim().slice(0, 80) + '" at port ' + hit +
          ', and this config\'s dns.hosts entry "' +
          resolved.key.slice(0, 80) + '" ' +
          (resolved.loopback ? 'maps that hostname to loopback'
            : 'may map that hostname to loopback (Ember cannot evaluate ' +
              'that hosts key from the config text)') +
          ' — with domainStrategy UseIP the core resolves it through ' +
          'dns.hosts, so traffic re-enters through the own inbound on ' +
          'port ' + hit + ', where a narrowed rule can send it direct ' +
          '(freedom) while the proof hosts ride the proxy. Point the ' +
          'outbound at the real proxy, or remove the dns.hosts mapping.');
      }
    }
  }
}
function assertCustomRoutingNotDirectAll(cfg, proofTag) {
  const outbounds = Array.isArray(cfg.outbounds) ? cfg.outbounds : [];
  /* F4 H-1R + F6 H-1R3: re-entry outbounds refuse
   * outright (the proof inbound is already in
   * cfg.inbounds at this point), including hostname dial
   * targets this config's dns.hosts maps to loopback;
   * dns.hosts mapping a proof host to loopback refuses
   * by name too. */
  const hostsEntries = customDnsHostsEntries(cfg);
  assertNoReentryOutbounds(outbounds,
    (Array.isArray(cfg.inbounds) ? cfg.inbounds : []).map(ib => ib && ib.port),
    hostsEntries);
  assertDnsHostsNotProofLoopback(hostsEntries);
  const byTag = new Map();
  for (const o of outbounds) if (o && o.tag) byTag.set(String(o.tag), o);
  const isDirectOutbound = (o, seen) => {
    if (!o || String(o.protocol || '').toLowerCase() !== 'freedom') return false;
    const dp = o.streamSettings && o.streamSettings.sockopt &&
      o.streamSettings.sockopt.dialerProxy;
    if (typeof dp !== 'string' || !dp.trim()) return true;
    const target = byTag.get(dp.trim());
    if (!target || (seen && seen.has(dp.trim()))) return true; // dangling/cycle: freedom dial
    const next = new Set(seen || []); next.add(dp.trim());
    return isDirectOutbound(target, next);
  };
  const routing = cfg.routing;
  if (routing !== undefined && !isPlainJsonObject(routing)) {
    throw new Error('Custom config "routing" is not an object — fix it or remove the section');
  }
  const rules = routing && routing.rules !== undefined ? routing.rules : [];
  if (!Array.isArray(rules)) {
    throw new Error('Custom config "routing.rules" is not an array — fix it or remove it');
  }
  const balancers = routing && Array.isArray(routing.balancers) ? routing.balancers : [];
  /* F6 H-1R4: balancer selectors are RAW tag prefixes in
   * the core — "" (and a null entry, which the core reads
   * as "") is a prefix of every tag, so selector [""]
   * selects freedom among everything else (round-4
   * binary-proven intermittent direct). ruleList trimmed
   * and dropped empties, blinding the gate. Entries are
   * now read exactly as the core reads them (binary-
   * verified 26.12.8): an array of strings, or one
   * comma-split string ("proxy,direct" = two entries);
   * matching is the raw prefix, untrimmed — "direct "
   * and " direct" match nothing and build (the F5
   * over-refusal Low), while any prefix of a freedom tag
   * ("d", "dir", "direct") can select direct. Empty /
   * whitespace-only / null entries, a missing or empty
   * selector list (the core rejects it at load, used or
   * not), and non-string entries refuse by name for
   * EVERY balancer, routed or not. */
  const selectorEntries = b => {
    const label = 'balancer "' + (b && b.tag ? b.tag : '?') + '"';
    const raw = b ? b.selector : undefined;
    let entries;
    if (typeof raw === 'string') entries = raw.split(',');
    else if (Array.isArray(raw)) entries = raw;
    else if (raw === undefined || raw === null) entries = [];
    else {
      throw new Error('Custom config refused: ' + label + ' has a ' +
        '"selector" that is not a string or an array of strings — the ' +
        'core cannot load it. List the outbound tag prefixes it may ' +
        'select, for example "selector": ["proxy"].');
    }
    if (!entries.length) {
      throw new Error('Custom config refused: ' + label + ' has an empty ' +
        '"selector" list — the core rejects it at load. List the ' +
        'outbound tag prefixes it may select, for example ' +
        '"selector": ["proxy"], or remove the balancer.');
    }
    for (const entry of entries) {
      if (entry === null || entry === undefined ||
          (typeof entry === 'string' && entry.trim() === '')) {
        throw new Error('Custom config refused: ' + label + ' has an ' +
          'empty "selector" entry — an empty prefix matches every ' +
          'outbound tag in the core, freedom (direct) included, so ' +
          'Connected could be earned while the balancer sends general ' +
          'traffic direct. Name the tag prefixes it may select, for ' +
          'example "selector": ["proxy"].');
      }
      if (typeof entry !== 'string') {
        throw new Error('Custom config refused: ' + label + ' has a ' +
          'non-string "selector" entry — the core cannot load it. ' +
          'Selector entries are outbound tag prefixes, for example ' +
          '"selector": ["proxy"].');
      }
    }
    return entries;
  };
  for (const b of balancers) if (b && typeof b === 'object') selectorEntries(b);
  const balancerCanSelectDirect = tag => {
    const b = balancers.find(x => x && String(x.tag || '') === tag);
    if (!b) return false;
    const selectors = selectorEntries(b);
    if (typeof b.fallbackTag === 'string' &&
        isDirectOutbound(byTag.get(b.fallbackTag.trim()))) return true;
    return outbounds.some(o => o && o.tag && isDirectOutbound(o) &&
      selectors.some(s => String(o.tag).startsWith(s)));
  };
  const routesDirect = r => {
    const ot = typeof r.outboundTag === 'string' ? r.outboundTag.trim() : '';
    if (ot) return isDirectOutbound(byTag.get(ot));
    const bt = typeof r.balancerTag === 'string' ? r.balancerTag.trim() : '';
    if (bt) return balancerCanSelectDirect(bt);
    return false;
  };
  const ruleIsUniversal = r => {
    const groups = [];
    const domain = ruleList(r.domain);
    if (domain.length) groups.push(domainTokensCoverAll(domain));
    const ip = ruleList(r.ip);
    if (ip.length) groups.push(ipTokensCoverAll(ip));
    const source = ruleList(r.source);
    if (source.length) groups.push(ipTokensCoverAll(source));
    if (r.port !== undefined && r.port !== null && String(r.port) !== '') {
      const ranges = customRulePortRanges(r.port);
      groups.push(!!ranges && portRangesCoverAll(ranges));
    }
    if (r.sourcePort !== undefined && r.sourcePort !== null && String(r.sourcePort) !== '') {
      const ranges = customRulePortRanges(r.sourcePort);
      groups.push(!!ranges && portRangesCoverAll(ranges));
    }
    const network = ruleList(r.network).map(s => s.toLowerCase());
    if (network.length) groups.push(network.includes('tcp') && network.includes('udp'));
    const protocol = ruleList(r.protocol).map(s => s.toLowerCase());
    if (protocol.length) groups.push(ROUTING_PROTOCOLS.every(x => protocol.includes(x)));
    /* inboundTag narrows to one inbound — except the proof
     * inbound, which check (2) refuses outright for direct. */
    if (ruleList(r.inboundTag).length) groups.push(false);
    if (ruleList(r.user).length) groups.push(false);
    /* attrs semantics cannot be proven narrowing (FV class):
     * treated as universal, like validateRawFieldRule. */
    if (r.attrs !== undefined && r.attrs !== null) groups.push(true);
    return groups.every(g => g); // no matcher at all = catch-all
  };
  /* BUILD 2064 fix F8 (adversarial H-1R6): ruleIsUniversal
   * above OVER-approximates — it ignores matcher fields it
   * does not read (process/localPort/localIP/sourceIP/
   * vlessRoute), counts attrs universal, and its domain/
   * protocol/IP bars are probe/single-family heuristics.
   * For a DIRECT rule that is fail-closed (refuse). Reused
   * as the first-freedom CREDIT it was fail-open: a
   * process:["nope.exe"] -> proxy rule earned "universal
   * non-direct" credit while matching nothing in the core,
   * so proof hosts rode the proxy and everything else fell
   * through to the freedom default (binary-proven fetch
   * 200 general / 000 proof, every spelling in the round-6
   * report). Credit is therefore EXACT-only: a rule earns
   * it only when every key it carries is in the exact set
   * below and every matcher present is provably universal
   * in the core — no matcher at all (the core rejects a
   * matcher-less field rule at load, so crediting it can
   * never run direct), network tcp+udp in a spelling the
   * core honours exactly, a full 1-65535 port/sourcePort
   * range, source covering BOTH families with plain CIDR
   * tokens only (the source is always an IP). A dest-IP
   * matcher earns NO credit even covering both families:
   * under the default AsIs strategy it does not match a
   * domain destination at all, and under IPIfNonMatch a
   * name the core DNS will not resolve (localhost class)
   * still falls through to freedom — both binary-proven
   * fetch 200 general / 000 proof. domain/protocol/
   * attrs/process/
   * localPort/localIP/sourceIP/vlessRoute/user/inboundTag
   * — present at all, empty or not — and any unknown rule
   * key are narrowing for credit: no credit, the
   * first-freedom refusal fires. The outbound/balancer
   * named must exist exactly as spelled and not be (or
   * select) direct; a dangling/space-padded tag earns
   * nothing. The direct side keeps the over-approximation
   * untouched. */
  const exactNetworkFull = spec => {
    let toks;
    if (typeof spec === 'string') {
      /* Core-honoured spellings only (binary-verified):
       * "tcp,udp" / "TCP,UDP" / "tcp, udp" / trailing comma
       * match all; " tcp,udp " and "tcp;udp" match nothing. */
      if (!/^(tcp|udp)(,\s*(tcp|udp))*,?$/i.test(spec)) return false;
      toks = spec.split(',').filter(Boolean).map(s => s.trim().toLowerCase());
    } else if (Array.isArray(spec)) {
      /* ["tcp","udp"] matches all; ["tcp,udp"] / ["tcp "]
       * match nothing in the core. */
      if (!spec.length ||
          spec.some(t => typeof t !== 'string' || !/^(tcp|udp)$/i.test(t))) {
        return false;
      }
      toks = spec.map(t => t.toLowerCase());
    } else return false;
    return toks.includes('tcp') && toks.includes('udp');
  };
  const exactPortFull = spec => {
    /* String form only: an array port is core-rejected and
     * a bare number cannot span the range. Lead/trail
     * spaces are honoured by the core; spaces around the
     * hyphen are core-rejected, so they earn no credit. */
    if (typeof spec !== 'string') return false;
    const ranges = [];
    for (const part of spec.split(',')) {
      const m = /^\s*(\d+)(?:-(\d+))?\s*$/.exec(part);
      if (!m) return false;
      const lo = Number(m[1]), hi = m[2] ? Number(m[2]) : lo;
      if (lo > hi || hi > 65535) return false;
      ranges.push({ lo, hi });
    }
    return portRangesCoverAll(ranges);
  };
  const exactIpBothFamilies = spec => {
    let toks;
    if (typeof spec === 'string') toks = spec.split(',');
    else if (Array.isArray(spec)) toks = spec;
    else return false;
    if (!toks.length) return false;
    const clean = [];
    for (const t of toks) {
      /* Plain CIDR/IP tokens only — geoip: categories
       * (inverse included) are the core's data, never
       * provably exact here. A trailing space is
       * core-rejected; a leading one is honoured. */
      if (typeof t !== 'string' || !/^\s*\S+$/.test(t)) return false;
      const tok = t.trim();
      const slash = tok.lastIndexOf('/');
      if (slash > 0) {
        const addr = tok.slice(0, slash), bits = tok.slice(slash + 1);
        const max = isIpv4Literal(addr) ? 32 : isIpv6Literal(addr) ? 128 : -1;
        if (max < 0 || !/^\d+$/.test(bits) || Number(bits) > max) return false;
      }
      if (!ipTokenInterval(tok)) return false;
      clean.push(tok);
    }
    return [4, 6].every(family => {
      const ivs = clean.map(ipTokenInterval)
        .filter(x => x.family === family)
        .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
      if (!ivs.length) return false;
      const max = family === 4 ? (1n << 32n) - 1n : (1n << 128n) - 1n;
      let next = 0n;
      for (const iv of ivs) {
        if (iv.start > next) return false;
        if (iv.end >= next) next = iv.end + 1n;
        if (next > max) return true;
      }
      return next > max;
    });
  };
  const CREDIT_RULE_KEYS = new Set(['type', 'outboundTag', 'balancerTag',
    'domainMatcher', 'network', 'port', 'sourcePort', 'ip', 'source']);
  const ruleEarnsUniversalCredit = r => {
    for (const k of Object.keys(r)) {
      if (!CREDIT_RULE_KEYS.has(k)) return false;
    }
    const ot = typeof r.outboundTag === 'string' ? r.outboundTag : '';
    const bt = typeof r.balancerTag === 'string' ? r.balancerTag : '';
    if (!!ot === !!bt) return false; // exactly one target, exact spelling
    if (ot) {
      const target = byTag.get(ot);
      if (!target || isDirectOutbound(target)) return false;
    } else {
      if (!balancers.some(b => b && String(b.tag || '') === bt)) return false;
      if (balancerCanSelectDirect(bt)) return false;
    }
    if ('network' in r && !exactNetworkFull(r.network)) return false;
    if ('port' in r && !exactPortFull(r.port)) return false;
    if ('sourcePort' in r && !exactPortFull(r.sourcePort)) return false;
    /* Dest-IP present at all poisons credit (see above):
     * it cannot match an unresolved domain destination. */
    if ('ip' in r) return false;
    if ('source' in r && !exactIpBothFamilies(r.source)) return false;
    return true;
  };
  let hasUniversalNonDirect = false;
  rules.forEach((r, i) => {
    if (!isPlainJsonObject(r)) {
      throw new Error('Custom config routing rule ' + (i + 1) + ' is not an object — fix it or remove it');
    }
    const direct = routesDirect(r);
    const universal = ruleIsUniversal(r);
    if (ruleEarnsUniversalCredit(r)) hasUniversalNonDirect = true;
    if (!direct) return;
    const inboundTags = ruleList(r.inboundTag);
    if (proofTag && inboundTags.includes(proofTag)) {
      throw new Error('Custom config refused: routing rule ' + (i + 1) +
        ' names the proof inbound "' + proofTag + '" and routes it direct ' +
        '(freedom) — Ember\'s tunnel proof rides that inbound, so Connected ' +
        'could be earned while general traffic goes direct. Route the proof ' +
        'inbound through the proxy, or narrow the direct rule by domain/IP ' +
        'without naming the proof inbound.');
    }
    if (universal) {
      throw new Error('Custom config refused: routing rule ' + (i + 1) +
        ' matches all traffic and routes it direct (freedom) — Ember will ' +
        'not stamp Connected on a direct-all config. Narrow the rule (for ' +
        'example geoip:ir) with the proxy as the default, or use a regular ' +
        'profile with Ember\'s direct-all routing preset.');
    }
  });
  /* F4 tiling pooling: union direct rules that are
   * universal in every dimension except the pooled one(s).
   * A rule narrowed in any other dimension (domain/IP/port/
   * network/protocol/source/sourcePort, inboundTag, user)
   * is ineligible — cross-dimension tilings outside the
   * network x port grid stay the documented residual. */
  const dimState = r => {
    const portRanges = (r.port !== undefined && r.port !== null && String(r.port) !== '')
      ? customRulePortRanges(r.port) : null;
    const sourcePortRanges = (r.sourcePort !== undefined && r.sourcePort !== null &&
      String(r.sourcePort) !== '') ? customRulePortRanges(r.sourcePort) : null;
    return {
      domain: ruleList(r.domain), ip: ruleList(r.ip), source: ruleList(r.source),
      portRanges, portPresent: portRanges !== null,
      sourcePortRanges, sourcePortPresent: sourcePortRanges !== null,
      network: ruleList(r.network).map(s => s.toLowerCase()),
      protocol: ruleList(r.protocol).map(s => s.toLowerCase()),
      inboundTag: ruleList(r.inboundTag), user: ruleList(r.user),
    };
  };
  const universalExcept = (d, except) => {
    const ok = (name, present, universal) =>
      except.includes(name) || !present || universal;
    return ok('domain', d.domain.length > 0, domainTokensCoverAll(d.domain)) &&
      ok('ip', d.ip.length > 0, ipTokensCoverAll(d.ip)) &&
      ok('source', d.source.length > 0, ipTokensCoverAll(d.source)) &&
      ok('port', d.portPresent, !!d.portRanges && portRangesCoverAll(d.portRanges)) &&
      ok('sourcePort', d.sourcePortPresent,
        !!d.sourcePortRanges && portRangesCoverAll(d.sourcePortRanges)) &&
      ok('network', d.network.length > 0,
        d.network.includes('tcp') && d.network.includes('udp')) &&
      ok('protocol', d.protocol.length > 0,
        ROUTING_PROTOCOLS.every(x => d.protocol.includes(x))) &&
      d.inboundTag.length === 0 && d.user.length === 0;
    /* attrs: treated universal, exactly as ruleIsUniversal. */
  };
  const directDims = [];
  rules.forEach((r, i) => {
    if (isPlainJsonObject(r) && routesDirect(r)) {
      directDims.push({ i: i + 1, d: dimState(r) });
    }
  });
  const tilingRefusal = (what, members) => {
    throw new Error('Custom config refused: routing rules ' +
      members.map(m => m.i).join(', ') + ' together match all traffic (' +
      what + ') and route it direct (freedom) — a tiled direct-all is still ' +
      'direct-all, and Ember will not stamp Connected on it. Narrow the ' +
      'rules (for example geoip:ir) with the proxy as the default, or use ' +
      'a regular profile with Ember\'s direct-all routing preset.');
  };
  /* network x port grid: for each network, the port ranges
   * of eligible rules covering it must tile 1-65535. */
  {
    const eligible = directDims.filter(m =>
      universalExcept(m.d, ['network', 'port']) &&
      m.d.network.every(n => n === 'tcp' || n === 'udp') &&
      (!m.d.portPresent || m.d.portRanges));
    const covered = net => {
      const ranges = [];
      for (const m of eligible) {
        if (m.d.network.length && !m.d.network.includes(net)) continue;
        if (m.d.portPresent) ranges.push(...m.d.portRanges);
        else ranges.push({ lo: 1, hi: 65535 });
      }
      return portRangesCoverAll(ranges);
    };
    if (eligible.length > 1 && covered('tcp') && covered('udp')) {
      tilingRefusal('network/port tiling', eligible);
    }
  }
  /* Single-dimension unions: domain, sourcePort, protocol,
   * ip, source. BUILD 2065 F1 (H-2): domain tokens pool
   * through domainTokensCoverAll exactly like the editor
   * cross-rule union — two direct halves
   * regexp:\.[a-m]{2}$ + regexp:\.[n-z]{2}$ and five rules
   * of 11 domain:<cc> each (53 ccTLDs tiled under the >=12
   * bar) built in custom while the editor refused them.
   * Eligibility is the same universalExcept rule as ip:
   * a rule narrowed in another dimension (port 443) is
   * genuinely narrowed and never pools. */
  {
    const dm = directDims.filter(m => universalExcept(m.d, ['domain']) &&
      m.d.domain.length > 0);
    if (dm.length > 1 &&
        domainTokensCoverAll(dm.flatMap(m => m.d.domain))) {
      tilingRefusal('domain tiling', dm);
    }
    const sp = directDims.filter(m => universalExcept(m.d, ['sourcePort']) &&
      m.d.sourcePortPresent && m.d.sourcePortRanges);
    if (sp.length > 1 &&
        portRangesCoverAll(sp.flatMap(m => m.d.sourcePortRanges))) {
      tilingRefusal('source-port tiling', sp);
    }
    const pr = directDims.filter(m => universalExcept(m.d, ['protocol']) &&
      m.d.protocol.length > 0);
    if (pr.length > 1 && ROUTING_PROTOCOLS.every(x =>
        pr.some(m => m.d.protocol.includes(x)))) {
      tilingRefusal('sniffed-protocol tiling', pr);
    }
    for (const dim of ['ip', 'source']) {
      const members = directDims.filter(m =>
        universalExcept(m.d, [dim]) && m.d[dim].length > 0);
      if (members.length > 1 &&
          ipTokensCoverAll(members.map(m => m.d[dim]), true)) {
        tilingRefusal(dim === 'ip' ? 'destination-IP tiling' : 'source-IP tiling',
          members);
      }
    }
  }
  const first = outbounds[0];
  const hasProxyOutbound = outbounds.some(o => o &&
    !['freedom', 'blackhole', 'dns'].includes(String(o.protocol || '').toLowerCase()));
  if (isDirectOutbound(first) && hasProxyOutbound && !hasUniversalNonDirect) {
    throw new Error('Custom config refused: its first outbound "' +
      (first.tag || 'freedom') + '" is freedom (direct), so all traffic no ' +
      'rule matches goes direct while a proxy outbound sits beside it — ' +
      'Connected could be earned on direct traffic. Put the proxy outbound ' +
      'first, or add a catch-all rule routing to the proxy (network ' +
      '"tcp,udp" or port "1-65535" — a domain/IP/protocol/process/' +
      'attrs-narrowed rule does not count).');
  }
}
/* Privacy/conflict gate for a full custom config. Throws
 * named refusals; returns nothing when the config may run. */
/* B-1: walk BEFORE classify/validate read exact keys, so a
 * case-variant section ("Outbounds", "Settings") refuses by
 * name instead of a generic unrecognised-JSON error. A JSON
 * syntax error is left for validateCustomProfile to name. */
function assertCustomJsonCaseKeys(profile) {
  if (!profile || typeof profile.configText !== 'string' ||
      !profile.configText.trim()) return;
  let parsed;
  try { parsed = JSON.parse(profile.configText); } catch { return; }
  assertNoCaseVariantKeys(parsed, '');
}
function assertCustomConfigRunnable(cfg) {
  assertNoCaseVariantKeys(cfg, ''); // B-1: before any exact-case read below
  const log = isPlainJsonObject(cfg.log) ? cfg.log : null;
  if (log) {
    /* L-d + F5 Low: exact "none" is Xray's only explicit
     * log-file disable — the core treats "NONE" / " none "
     * as a literal file path in its working directory
     * (round-3 binary-proven), so only the exact spelling
     * (or empty/absent) builds; every other value is a
     * file path and refuses by name. */
    if (log.access !== undefined && log.access !== null &&
        log.access !== '' && log.access !== 'none') {
      throw new Error('Custom config refused: log.access is set — an access log records every destination. Remove "access" from the log section, or set it to exactly "none" (privacy).');
    }
    if (log.error !== undefined && log.error !== null &&
        log.error !== '' && log.error !== 'none') {
      throw new Error('Custom config refused: log.error names a log file path. Remove "error" from the log section, or set it to exactly "none" — Ember keeps core logs in its own log view only.');
    }
    if (log.dnsLog === true) {
      throw new Error('Custom config refused: log.dnsLog records DNS queries. Set it to false or remove it (privacy).');
    }
    const level = String(log.loglevel || '').toLowerCase();
    if (level === 'debug' || level === 'info') {
      throw new Error('Custom config refused: loglevel "' + level + '" records accepted destinations in the core log. Use "warning", "error" or "none" (privacy).');
    }
  }
  if ('api' in cfg) {
    throw new Error('Custom config refused: the "api" section opens an unauthenticated control API. Remove it.');
  }
  if ('reverse' in cfg) {
    throw new Error('Custom config refused: the "reverse" section is not supported in Ember. Remove it.');
  }
  const inbounds = cfg.inbounds === undefined ? [] : cfg.inbounds;
  if (!Array.isArray(inbounds)) {
    throw new Error('Custom config "inbounds" is not an array — fix it or remove the section');
  }
  const seenInboundTags = new Set();
  inbounds.forEach((ib, i) => {
    if (!isPlainJsonObject(ib) || typeof ib.protocol !== 'string' || !ib.protocol) {
      throw new Error('Custom config inbound ' + (i + 1) + ' has no "protocol"');
    }
    /* B-1: protocol VALUES compare case-insensitively —
     * the core accepts "TUN"/"API"/"SOCKS" spellings. */
    const ibProtocol = ib.protocol.trim().toLowerCase();
    if (ibProtocol === 'api') {
      throw new Error('Custom config refused: an "api" inbound opens an unauthenticated control API. Remove it.');
    }
    if (ibProtocol === 'tun') {
      throw new Error('Custom config refused: it carries its own "tun" inbound, but Ember provides the TUN bridge itself. Remove the tun inbound — Ember feeds the tunnel through its proof SOCKS inbound.');
    }
    if (ib.tag) {
      if (seenInboundTags.has(ib.tag)) {
        throw new Error('Custom config has two inbounds tagged "' + ib.tag + '" — tags must be unique');
      }
      seenInboundTags.add(ib.tag);
    }
    if (!isLoopbackListen(ib.listen)) {
      throw new Error('Custom config refused: inbound "' + (ib.tag || ib.protocol) + '" listens on ' +
        (ib.listen ? '"' + ib.listen + '"' : 'all interfaces (no "listen")') +
        ' — Ember only runs loopback listeners. Set "listen": "127.0.0.1" on it.');
    }
    const st = isPlainJsonObject(ib.settings) ? ib.settings : {};
    if (st.ip && !isLoopbackListen(st.ip)) {
      throw new Error('Custom config refused: inbound "' + (ib.tag || ib.protocol) +
        '" binds its UDP relay to "' + st.ip + '" — loopback only.');
    }
  });
  const seenOutboundTags = new Set();
  (cfg.outbounds || []).forEach(o => {
    if (o && o.tag) {
      if (seenOutboundTags.has(o.tag)) {
        throw new Error('Custom config has two outbounds tagged "' + o.tag + '" — tags must be unique');
      }
      seenOutboundTags.add(o.tag);
    }
  });
  if (cfg.metrics !== undefined && !isPlainJsonObject(cfg.metrics)) {
    throw new Error('Custom config "metrics" is not an object — fix it or remove the section');
  }
  if (cfg.stats !== undefined && !isPlainJsonObject(cfg.stats)) {
    throw new Error('Custom config "stats" is not an object — fix it or remove the section');
  }
  /* F6 H-1R3: dns / dns.hosts shapes the core rejects at
   * load (a null hosts value panics it) refuse by name. */
  customDnsHostsEntries(cfg);
}
/* The user metrics port, when the config carries one Ember
 * may poll: metrics.listen (loopback) or a loopback
 * dokodemo-door inbound named by metrics.tag. Conflicting
 * or non-loopback metrics listeners refuse by name. */
function customMetricsPort(cfg, proofPort) {
  const metrics = isPlainJsonObject(cfg.metrics) ? cfg.metrics : null;
  if (!metrics) return 0;
  let port = 0;
  if (typeof metrics.listen === 'string' && metrics.listen.trim()) {
    const m = /^(?:\[(.+)\]|([^:]+)):(\d+)$/.exec(metrics.listen.trim());
    if (!m) {
      throw new Error('Custom config metrics.listen "' + metrics.listen + '" is not in host:port form');
    }
    const host = m[1] || m[2];
    port = Number(m[3]);
    if (!isLoopbackListen(host)) {
      throw new Error('Custom config refused: metrics.listen "' + metrics.listen + '" is not loopback — traffic stats must stay on this machine.');
    }
  } else if (metrics.tag) {
    const ib = (cfg.inbounds || []).find(x => x && x.tag === metrics.tag &&
      String(x.protocol || '').trim().toLowerCase() === 'dokodemo-door');
    if (ib) port = Number(ib.port) || 0;
  }
  if (port) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Custom config metrics port ' + port + ' is not a valid port');
    }
    if (port === proofPort) {
      throw new Error('Custom config refused: its metrics port ' + port +
        ' collides with Ember\'s proof SOCKS port. Move the metrics listener to another loopback port.');
    }
    const clash = (cfg.inbounds || []).find(x => x &&
      expandPortSpec(x.port).has(port) &&
      !(metrics.tag && x.tag === metrics.tag &&
        String(x.protocol || '').trim().toLowerCase() === 'dokodemo-door'));
    if (clash) {
      throw new Error('Custom config refused: its metrics port ' + port +
        ' collides with inbound "' + (clash.tag || clash.protocol) + '". Move one of them.');
    }
  }
  return port;
}
/* Build the runnable config for a custom profile.
 * Returns { config, proofInbound: {tag, port, injected},
 * metricsPort, trafficAvailable }. Full custom: the user
 * config as written plus at most the one named proof SOCKS
 * inbound. Custom outbound: Ember's generated config around
 * the verbatim outbound. */
function buildCustomXrayConfig(profile, opts) {
  const o = opts || {};
  assertCustomJsonCaseKeys(profile); // B-1 named refusal first
  validateCustomProfile(profile);
  assertCustomCompatible(profile, o);
  const proofPort = Number(o.socksPort) || 10808;
  if (!Number.isInteger(proofPort) || proofPort < 1 || proofPort > 65535) {
    throw new Error('Proof SOCKS port must be an integer in 1-65535');
  }
  if (profile.protocol === CUSTOM_OUTBOUND_PROTOCOL) {
    /* B-1/L-d: case-variant keys + internal dialerProxy
     * refuse before the generated config is built. */
    const rawOutbound = JSON.parse(profile.configText);
    assertNoCaseVariantKeys(rawOutbound, '');
    assertCustomOutboundDialerProxy(rawOutbound);
    /* F4 H-1R + F5 H-1R2 + F6: same re-entry class
     * against Ember's own proof SOCKS inbound (loopback
     * outbound, or ANY protocol dialing a loopback
     * spelling at the proof port — settings or
     * streamSettings downloadSettings — re-enters the
     * generated config; a custom outbound carries no
     * dns.hosts, so no hosts resolution applies). */
    assertNoReentryOutbounds([rawOutbound], [proofPort], []);
    const config = buildXrayConfig(profile, o);
    const accounting = o.trafficAccounting !== false;
    return { config,
      proofInbound: { tag: 'socks-in', port: proofPort, injected: false },
      metricsPort: accounting ? ((Number.isInteger(o.metricsPort) &&
        o.metricsPort >= 1024 && o.metricsPort <= 65535) ? o.metricsPort : 49201) : 0,
      trafficAvailable: accounting };
  }
  const cfg = JSON.parse(profile.configText);
  assertNoCaseVariantKeys(cfg, ''); // B-1, before classify/gate read exact keys
  classifyCustomJson(cfg);
  assertCustomConfigRunnable(cfg);
  const metricsPort = customMetricsPort(cfg, proofPort);
  const inbounds = Array.isArray(cfg.inbounds) ? cfg.inbounds : [];
  /* F5 H-1R2: a port RANGE covering the proof port occupies
   * it too — injecting the proof inbound would bind-conflict. */
  const atProofPort = inbounds.filter(ib => ib &&
    expandPortSpec(ib.port).has(proofPort));
  const namedProof = inbounds.find(ib => ib.tag === EMBER_PROOF_INBOUND_TAG);
  const exactSocks = ib => {
    if (!ib || String(ib.protocol || '').trim().toLowerCase() !== 'socks' ||
        Number(ib.port) !== proofPort) return false;
    if (!isLoopbackListen(ib.listen)) return false;
    const st = isPlainJsonObject(ib.settings) ? ib.settings : {};
    if (st.auth && st.auth !== 'noauth') return false;
    if (Array.isArray(st.accounts) && st.accounts.length) return false;
    if (o.proofUdp === true && st.udp === false) return false;
    const ss = ib.streamSettings;
    if (ss && ((ss.security && ss.security !== 'none') ||
        (ss.network && ss.network !== 'tcp'))) return false;
    return true;
  };
  let proofInbound;
  const reusable = atProofPort.find(exactSocks);
  /* F5 H-1R2: reuse only when the exact SOCKS is the SOLE
   * occupant — a second inbound (or a range) also covering
   * the proof port bind-conflicts with it core-side. */
  if (reusable && atProofPort.length === 1) {
    proofInbound = { tag: reusable.tag || '', port: proofPort, injected: false };
  } else if (atProofPort.length) {
    const ib = atProofPort.find(x => x !== reusable) || atProofPort[0];
    const st = isPlainJsonObject(ib.settings) ? ib.settings : {};
    const why = String(ib.protocol || '').trim().toLowerCase() !== 'socks'
      ? 'it is a "' + ib.protocol + '" inbound, not SOCKS'
      : (st.auth && st.auth !== 'noauth') || (Array.isArray(st.accounts) && st.accounts.length)
        ? 'it requires SOCKS authentication Ember cannot present'
        : (o.proofUdp === true && st.udp === false)
          ? 'it has UDP relay off, which the TUN bridge needs'
          : typeof ib.port === 'string' && ib.port.includes('-')
            ? 'its port range "' + ib.port + '" covers that port'
            : 'it is not a plain loopback no-auth SOCKS inbound';
    throw new Error('Custom config refused: inbound "' + (ib.tag || ib.protocol) +
      '" already uses port ' + proofPort + ', Ember\'s proof/TUN SOCKS port, and ' + why +
      '. Move that inbound to another port or make it a plain loopback no-auth SOCKS inbound — Ember never rewrites it silently.');
  } else if (namedProof) {
    throw new Error('Custom config refused: it already has an inbound tagged "' +
      EMBER_PROOF_INBOUND_TAG + '" on port ' + (namedProof.port || '?') +
      ' — that tag is Ember\'s proof SOCKS inbound. Rename that inbound.');
  } else {
    if (!Array.isArray(cfg.inbounds)) cfg.inbounds = [];
    cfg.inbounds.push({ tag: EMBER_PROOF_INBOUND_TAG, listen: '127.0.0.1',
      port: proofPort, protocol: 'socks',
      settings: { auth: 'noauth', udp: true } });
    proofInbound = { tag: EMBER_PROOF_INBOUND_TAG, port: proofPort, injected: true };
  }
  /* H-1: direct-all / proof-inbound-direct refusals, now
   * that the proof inbound tag is known (injected or the
   * reused user SOCKS tag). */
  assertCustomRoutingNotDirectAll(cfg, proofInbound.tag);
  return { config: cfg, proofInbound, metricsPort,
    trafficAvailable: !!(isPlainJsonObject(cfg.stats) && metricsPort) };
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


/* ---------- BUILD 2063 (F-2): profile editor model ----------
 * Schema-driven full-field editor (PattNG ServerActivity
 * field set = every field the parsers above carry after
 * C-5). Pure model here; app.js renders it. Rules:
 *  - profileEditorFields(protocol) -> descriptors
 *    {key,label,section,type,options?,secret?,hint?}; key is
 *    a params key, or a top-level key (name/address/port/
 *    security/group/protocol), or a shadowTls pseudo-key.
 *  - profileEditorValues(p) -> flat string/bool values.
 *  - applyProfileEdits(original, values) -> NEW profile:
 *    unknown params/top fields preserved verbatim, engine
 *    recomputed, link regenerated via buildShareLink (the
 *    credential-bearing link stays a vault field through
 *    splitProfileSecrets on persist — never plaintext).
 *  - validateProfile(p) throws named errors, never echoing
 *    a credential value; it also builds the core config so
 *    builder-level rejections (allowInsecure, bad
 *    finalMask, missing sing-box fields) surface at save,
 *    not at connect. Building is not connecting: a profile
 *    can still fail on the wire, and the editor says so.
 *  - blankProfile(protocol) for manual add. */
const PROFILE_PROTOCOLS = ['vless', 'vmess', 'trojan', 'ss', 'socks', 'http',
  'wireguard', 'masque', 'hysteria', 'hysteria2', 'tuic', 'naive', 'snell', 'anytls']; // BUILD 2064 (L-3)
const PROFILE_PROTOCOL_LABELS = { vless: 'VLESS', vmess: 'VMess', trojan: 'Trojan',
  ss: 'Shadowsocks', socks: 'SOCKS', http: 'HTTP', wireguard: 'WireGuard',
  masque: 'MASQUE', hysteria: 'Hysteria', hysteria2: 'Hysteria2', tuic: 'TUIC', naive: 'NaiveProxy',
  snell: 'Snell', anytls: 'AnyTLS',
  /* BUILD 2064 (M-1): custom types are not in
   * PROFILE_PROTOCOLS (the manual-add protocol picker) —
   * they are created by JSON import / the custom editor. */
  custom: 'Custom config', 'custom-outbound': 'Custom outbound' };
const SINGBOX_PROTOCOLS = ['hysteria', 'hysteria2', 'tuic', 'naive', 'snell', 'anytls']; // BUILD 2064 (L-3)
function editorField(key, label, section, type, extra) {
  return Object.assign({ key, label, section, type: type || 'text' }, extra || {});
}
function profileEditorFields(protocol) {
  /* BUILD 2064 (M-1): the custom editor is name/group + the
   * raw JSON (masked like other secret JSON until Show
   * secrets). Type is fixed — no protocol picker. */
  if (isCustomProtocol(protocol)) {
    return [
      editorField('name', 'Name', 'Server'),
      editorField('group', 'Group', 'Server'),
      editorField('configText',
        protocol === CUSTOM_PROTOCOL
          ? 'Custom Xray config (JSON, runs verbatim)'
          : 'Custom outbound (JSON, unknown keys kept)',
        'Custom JSON', 'json', { secret: true, required: true, rows: 16 }),
    ];
  }
  const F = [];
  const server = (secOptions) => {
    F.push(editorField('name', 'Name', 'Server'));
    F.push(editorField('protocol', 'Protocol', 'Server', 'select',
      { options: PROFILE_PROTOCOLS.map(p => [p, PROFILE_PROTOCOL_LABELS[p]]) }));
    F.push(editorField('address', 'Server address', 'Server'));
    F.push(editorField('port', 'Port', 'Server', 'number'));
    if (secOptions) F.push(editorField('security', 'Security', 'Server', 'select',
      { options: secOptions.map(s => [s, s === 'tls' ? 'TLS' : s === 'reality' ? 'Reality' : 'None']) }));
    F.push(editorField('group', 'Group', 'Server'));
  };
  const stream = () => {
    F.push(editorField('network', 'Transport', 'Transport', 'select',
      { options: ['tcp', 'ws', 'httpupgrade', 'grpc', 'xhttp', 'splithttp', 'h2', 'http', 'quic', 'kcp'].map(n => [n, n]) }));
    F.push(editorField('host', 'Host', 'Transport'));
    F.push(editorField('path', 'Path', 'Transport', 'text', { secret: true }));
    F.push(editorField('serviceName', 'gRPC service name', 'Transport', 'text', { secret: true }));
    F.push(editorField('headerType', 'Header type', 'Transport'));
    F.push(editorField('mode', 'Mode (gRPC multi / XHTTP)', 'Transport'));
    F.push(editorField('authority', 'gRPC authority', 'Transport'));
    F.push(editorField('xhttpMode', 'XHTTP mode', 'Transport'));
    F.push(editorField('xhttpExtra', 'XHTTP extra (JSON)', 'Transport', 'json', { secret: true }));
    F.push(editorField('seed', 'KCP seed', 'Transport', 'password', { secret: true }));
    F.push(editorField('kcpMtu', 'KCP MTU (0 = default)', 'Transport', 'number'));
    F.push(editorField('kcpTti', 'KCP TTI (0 = default)', 'Transport', 'number'));
    F.push(editorField('quicSecurity', 'QUIC security', 'Transport'));
    F.push(editorField('quicKey', 'QUIC key', 'Transport', 'password', { secret: true }));
  };
  const tls = () => {
    F.push(editorField('sni', 'SNI', 'TLS'));
    F.push(editorField('fp', 'Fingerprint (uTLS)', 'TLS'));
    F.push(editorField('alpn', 'ALPN', 'TLS'));
    F.push(editorField('allowInsecure', 'Allow insecure (removed by the core — needs a pin)', 'TLS', 'bool'));
    F.push(editorField('publicKey', 'Reality public key', 'TLS'));
    F.push(editorField('shortId', 'Reality short ID', 'TLS', 'password', { secret: true }));
    F.push(editorField('spiderX', 'Reality spiderX', 'TLS', 'password', { secret: true }));
    F.push(editorField('mldsa65Verify', 'ML-DSA-65 verify (pqv)', 'TLS'));
    F.push(editorField('echConfigList', 'ECH config list', 'TLS'));
    F.push(editorField('echOutbound', 'ECH outbound (JSON)', 'TLS', 'json', { secret: true }));
    F.push(editorField('verifyPeerCertByName', 'Verify peer cert by name (vcn)', 'TLS'));
    F.push(editorField('pinnedPeerCertSha256', 'Pinned peer cert SHA-256 (pcs)', 'TLS'));
    F.push(editorField('cipherSuites', 'Cipher suites (cs)', 'TLS'));
    F.push(editorField('curvePreferences', 'Curve preferences (cp)', 'TLS'));
    F.push(editorField('enableSessionResumption', 'Enable session resumption (esr)', 'TLS', 'bool'));
  };
  /* socks/http/wireguard/masque parsers also carry the C-5
   * streamParamsFromQuery set — the editor must show every
   * field the parser carries, even where the builder only
   * consumes finalmask/sockopt for these protocols. */
  const streamAdvanced = () => {
    F.push(editorField('network', 'Transport', 'Transport'));
    F.push(editorField('mode', 'Mode', 'Transport'));
    F.push(editorField('authority', 'Authority', 'Transport'));
    F.push(editorField('xhttpMode', 'XHTTP mode', 'Transport'));
    F.push(editorField('xhttpExtra', 'XHTTP extra (JSON)', 'Transport', 'json', { secret: true }));
    F.push(editorField('kcpMtu', 'KCP MTU (0 = default)', 'Transport', 'number'));
    F.push(editorField('kcpTti', 'KCP TTI (0 = default)', 'Transport', 'number'));
    F.push(editorField('echConfigList', 'ECH config list', 'TLS'));
    F.push(editorField('echOutbound', 'ECH outbound (JSON)', 'TLS', 'json', { secret: true }));
    F.push(editorField('verifyPeerCertByName', 'Verify peer cert by name (vcn)', 'TLS'));
    F.push(editorField('pinnedPeerCertSha256', 'Pinned peer cert SHA-256 (pcs)', 'TLS'));
    F.push(editorField('mldsa65Verify', 'ML-DSA-65 verify (pqv)', 'TLS'));
    F.push(editorField('cipherSuites', 'Cipher suites (cs)', 'TLS'));
    F.push(editorField('curvePreferences', 'Curve preferences (cp)', 'TLS'));
    F.push(editorField('enableSessionResumption', 'Enable session resumption (esr)', 'TLS', 'bool'));
  };
  const advanced = () => {
    F.push(editorField('finalMask', 'FinalMask (JSON)', 'Advanced', 'json', { secret: true }));
    F.push(editorField('dialMode', 'Dial mode', 'Advanced'));
    F.push(editorField('tcpUserTimeout', 'TCP user timeout (tut, 0 = default)', 'Advanced', 'number'));
    F.push(editorField('muxOverride', 'Mux override', 'Advanced', 'select',
      { options: [['', 'Inherit global'], ['on', 'On'], ['off', 'Off']] }));
  };
  switch (protocol) {
    case 'vless':
      server(['none', 'tls', 'reality']);
      F.push(editorField('uuid', 'UUID', 'Credentials', 'password', { secret: true, required: true }));
      F.push(editorField('encryption', 'Encryption', 'Credentials'));
      F.push(editorField('flow', 'Flow', 'Credentials'));
      stream(); tls(); advanced(); break;
    case 'vmess':
      server(['none', 'tls']);
      F.push(editorField('uuid', 'UUID', 'Credentials', 'password', { secret: true, required: true }));
      F.push(editorField('alterId', 'Alter ID', 'Credentials', 'number'));
      F.push(editorField('cipher', 'Cipher', 'Credentials'));
      stream(); tls(); advanced(); break;
    case 'trojan':
      server(['tls', 'none', 'reality']);
      F.push(editorField('password', 'Password', 'Credentials', 'password', { secret: true, required: true }));
      F.push(editorField('flow', 'Flow', 'Credentials'));
      stream(); tls(); advanced(); break;
    case 'ss':
      server(['none', 'tls', 'reality']);
      F.push(editorField('method', 'Method', 'Credentials', 'text', { required: true }));
      F.push(editorField('password', 'Password', 'Credentials', 'password', { secret: true, required: true }));
      F.push(editorField('shadowTlsHost', 'ShadowTLS host (empty = no ShadowTLS)', 'Credentials'));
      F.push(editorField('shadowTlsPassword', 'ShadowTLS password', 'Credentials', 'password', { secret: true }));
      F.push(editorField('shadowTlsVersion', 'ShadowTLS version', 'Credentials', 'number'));
      stream(); tls(); advanced(); break;
    case 'socks': case 'http':
      server(null);
      F.push(editorField('username', 'Username', 'Credentials', 'password', { secret: true }));
      F.push(editorField('password', 'Password', 'Credentials', 'password', { secret: true }));
      streamAdvanced(); advanced(); break;
    case 'wireguard':
      server(null);
      F.push(editorField('secretKey', 'Secret key', 'Credentials', 'password', { secret: true, required: true }));
      F.push(editorField('publicKey', 'Peer public key', 'Credentials'));
      F.push(editorField('preSharedKey', 'Pre-shared key', 'Credentials', 'password', { secret: true }));
      F.push(editorField('localAddress', 'Local addresses', 'Transport'));
      F.push(editorField('mtu', 'MTU', 'Transport', 'number'));
      F.push(editorField('remoteDNS', 'Remote DNS (IPs)', 'Transport'));
      F.push(editorField('reserved', 'Reserved (a,b,c)', 'Transport'));
      streamAdvanced(); advanced(); break;
    case 'masque':
      server(null);
      F.push(editorField('secretKey', 'Secret key (WARP)', 'Credentials', 'password', { secret: true }));
      F.push(editorField('publicKey', 'Public key', 'Credentials'));
      F.push(editorField('localAddress', 'Local addresses', 'Transport'));
      F.push(editorField('remoteDNS', 'Remote DNS (IPs)', 'Transport'));
      F.push(editorField('headers', 'Headers (JSON)', 'Transport', 'json', { secret: true }));
      F.push(editorField('host', 'Host', 'Transport'));
      F.push(editorField('path', 'Path', 'Transport', 'text', { secret: true }));
      F.push(editorField('sni', 'SNI', 'TLS'));
      F.push(editorField('fp', 'Fingerprint (uTLS)', 'TLS'));
      F.push(editorField('alpn', 'ALPN', 'TLS', 'select', { options: [['h3', 'h3'], ['h2', 'h2']] }));
      F.push(editorField('allowInsecure', 'Allow insecure', 'TLS', 'bool'));
      streamAdvanced(); advanced(); break;
    case 'hysteria': // BUILD 2064 (L-3)
      server(null);
      F.push(editorField('auth', 'Auth string (empty = no auth)', 'Credentials', 'password', { secret: true }));
      F.push(editorField('sni', 'SNI / peer', 'TLS'));
      F.push(editorField('alpn', 'ALPN', 'TLS'));
      F.push(editorField('allowInsecure', 'Allow insecure', 'TLS', 'bool'));
      F.push(editorField('hyProtocol', 'Protocol', 'Transport', 'select',
        { options: [['udp', 'udp'], ['wechat-video', 'wechat-video'], ['faketcp', 'faketcp']] }));
      F.push(editorField('obfs', 'Obfuscation string', 'Transport', 'password', { secret: true }));
      F.push(editorField('upMbps', 'Up Mbps (0 = unset)', 'Transport', 'number'));
      F.push(editorField('downMbps', 'Down Mbps (0 = unset)', 'Transport', 'number'));
      F.push(editorField('recvWindowConn', 'Recv window conn (0 = unset)', 'Transport', 'number'));
      F.push(editorField('recvWindow', 'Recv window (0 = unset)', 'Transport', 'number'));
      F.push(editorField('disableMtuDiscovery', 'Disable MTU discovery', 'Transport', 'bool'));
      break;
    case 'hysteria2':
      server(null);
      F.push(editorField('password', 'Password', 'Credentials', 'password', { secret: true, required: true }));
      F.push(editorField('sni', 'SNI', 'TLS'));
      F.push(editorField('alpn', 'ALPN', 'TLS'));
      F.push(editorField('fp', 'Fingerprint (uTLS)', 'TLS'));
      F.push(editorField('allowInsecure', 'Allow insecure', 'TLS', 'bool'));
      F.push(editorField('obfs', 'Obfuscation', 'Transport'));
      F.push(editorField('obfsPassword', 'Obfuscation password', 'Transport', 'password', { secret: true }));
      F.push(editorField('mport', 'Port hopping (mport)', 'Transport'));
      F.push(editorField('upMbps', 'Up Mbps (0 = unset)', 'Transport', 'number'));
      F.push(editorField('downMbps', 'Down Mbps (0 = unset)', 'Transport', 'number'));
      break;
    case 'tuic':
      server(null);
      F.push(editorField('uuid', 'UUID', 'Credentials', 'password', { secret: true, required: true }));
      F.push(editorField('password', 'Password', 'Credentials', 'password', { secret: true }));
      F.push(editorField('congestionControl', 'Congestion control', 'Transport'));
      F.push(editorField('udpRelayMode', 'UDP relay mode', 'Transport'));
      F.push(editorField('heartbeat', 'Heartbeat', 'Transport'));
      F.push(editorField('zeroRttHandshake', '0-RTT handshake', 'Transport', 'bool'));
      F.push(editorField('udpOverStream', 'UDP over stream', 'Transport', 'bool'));
      F.push(editorField('sni', 'SNI', 'TLS'));
      F.push(editorField('alpn', 'ALPN', 'TLS'));
      F.push(editorField('disableSni', 'Disable SNI', 'TLS', 'bool'));
      F.push(editorField('allowInsecure', 'Allow insecure', 'TLS', 'bool'));
      break;
    case 'naive':
      server(null);
      F.push(editorField('username', 'Username', 'Credentials', 'password', { secret: true }));
      F.push(editorField('password', 'Password', 'Credentials', 'password', { secret: true }));
      F.push(editorField('sni', 'SNI', 'TLS'));
      F.push(editorField('insecureConcurrency', 'Insecure concurrency (0 = unset)', 'Transport', 'number'));
      F.push(editorField('quic', 'QUIC', 'Transport', 'bool'));
      break;
    case 'snell':
      server(null);
      F.push(editorField('psk', 'PSK', 'Credentials', 'password', { secret: true, required: true }));
      F.push(editorField('version', 'Version', 'Transport', 'number'));
      F.push(editorField('obfs', 'Obfuscation', 'Transport'));
      F.push(editorField('obfsHost', 'Obfuscation host', 'Transport'));
      break;
    case 'anytls':
      server(null);
      F.push(editorField('password', 'Password', 'Credentials', 'password', { secret: true, required: true }));
      F.push(editorField('sni', 'SNI', 'TLS'));
      F.push(editorField('alpn', 'ALPN', 'TLS'));
      F.push(editorField('fp', 'Fingerprint (uTLS)', 'TLS'));
      F.push(editorField('allowInsecure', 'Allow insecure', 'TLS', 'bool'));
      break;
    default:
      throw new Error('No editor for protocol ' + protocol);
  }
  return F;
}
const EDITOR_TOP_KEYS = ['name', 'protocol', 'address', 'port', 'security', 'group'];
function profileEditorValues(p) {
  const pr = (p && p.params) || {};
  /* BUILD 2064 (M-1): custom values are name/group/raw JSON. */
  if (p && isCustomProtocol(p.protocol)) {
    return { protocol: p.protocol, name: p.name || '', group: p.group || '',
      configText: p.configText || '' };
  }
  const values = {};
  for (const f of profileEditorFields(p.protocol)) {
    if (f.key === 'shadowTlsHost') values[f.key] = (pr.shadowTls && pr.shadowTls.host) || '';
    else if (f.key === 'shadowTlsPassword') values[f.key] = (pr.shadowTls && pr.shadowTls.password) || '';
    else if (f.key === 'shadowTlsVersion') values[f.key] = (pr.shadowTls && pr.shadowTls.version) || 3;
    else if (EDITOR_TOP_KEYS.includes(f.key)) values[f.key] = p[f.key] == null ? '' : p[f.key];
    else {
      const v = pr[f.key];
      values[f.key] = v == null ? (f.type === 'bool' ? false : '') : v;
    }
    if (f.type === 'json' && values[f.key] && typeof values[f.key] === 'object') {
      values[f.key] = JSON.stringify(values[f.key], null, 1);
    }
  }
  return values;
}
function blankProfile(protocol) {
  /* BUILD 2064 (M-1): blank custom profile for the editor's
   * Add-custom flow. id '' marks it new to the editor. */
  if (isCustomProtocol(protocol)) {
    return normalizeProfile({
      id: '', name: protocol === CUSTOM_PROTOCOL ? 'Custom config' : 'Custom outbound',
      protocol, engine: 'v2ray', address: '', port: 0, security: 'none',
      group: '', params: { outboundProtocol: '' },
      configText: protocol === CUSTOM_PROTOCOL
        ? '{\n  "outbounds": [\n    {\n      "tag": "proxy",\n      "protocol": "vless",\n      "settings": { "address": "", "port": 443, "id": "" }\n    },\n    { "tag": "direct", "protocol": "freedom" }\n  ]\n}'
        : '{\n  "tag": "proxy",\n  "protocol": "vless",\n  "settings": { "address": "", "port": 443, "id": "" }\n}',
    });
  }
  const proto = PROFILE_PROTOCOLS.includes(protocol) ? protocol : 'vless';
  const ports = { vless: 443, vmess: 443, trojan: 443, ss: 8388, socks: 1080,
    http: 8080, wireguard: 51820, masque: 443, hysteria: 443, hysteria2: 443, tuic: 443,
    naive: 443, snell: 443, anytls: 443 };
  const p = normalizeProfile({
    id: newId(), name: '', protocol: proto, address: '', port: ports[proto],
    security: ['trojan', 'masque', 'hysteria', 'hysteria2', 'tuic', 'naive', 'anytls'].includes(proto) ? 'tls' : 'none',
    engine: SINGBOX_PROTOCOLS.includes(proto) ? 'singbox' : 'v2ray', group: '', params: {},
  });
  if (proto === 'vless') p.params = { uuid: '', encryption: 'none', flow: '', network: 'tcp' };
  if (proto === 'vmess') p.params = { uuid: '', alterId: 0, cipher: 'auto', network: 'tcp' };
  if (proto === 'ss') p.params = { method: 'aes-256-gcm', password: '', network: 'tcp' };
  if (proto === 'wireguard') p.params = { secretKey: '', publicKey: '', mtu: 1420, reserved: '0,0,0' };
  if (proto === 'masque') p.params = { alpn: 'h3', network: 'masque' };
  if (proto === 'snell') p.params = { psk: '', version: 4 };
  if (proto === 'hysteria') p.params = { auth: '', hyProtocol: 'udp' }; // BUILD 2064 (L-3)
  return p;
}
/* Merge editor values into a profile. Unknown params and
 * top-level bookkeeping (id, subId, traffic, ping) survive;
 * the link is regenerated from the edited fields so share /
 * QR always carry what the editor shows. Throws named
 * validation errors (validateProfile) — the caller keeps
 * the editor open on error. */
function applyProfileEdits(original, values) {
  const v = values || {};
  /* BUILD 2064 (M-1): custom edits go through the raw-JSON
   * path; the type cannot change in the editor. */
  if (original && isCustomProtocol(original.protocol)) {
    return applyCustomProfileEdits(original, v);
  }
  if (isCustomProtocol(v.protocol)) {
    return applyCustomProfileEdits(blankProfile(v.protocol), v);
  }
  const protocol = PROFILE_PROTOCOLS.includes(v.protocol) ? v.protocol
    : (original && original.protocol);
  if (!protocol) throw new Error('Pick a protocol');
  const p = Object.assign({}, original || blankProfile(protocol));
  const pr = Object.assign({}, (original && original.params) || {});
  p.protocol = protocol;
  for (const f of profileEditorFields(protocol)) {
    if (!(f.key in v)) continue;
    let val = v[f.key];
    if (f.type === 'bool') val = val === true || val === 'true' || val === '1';
    else if (f.type === 'number') {
      val = val === '' || val == null ? 0 : Number(val);
      if (!Number.isFinite(val)) throw new Error(f.label + ' must be a number');
      val = Math.floor(val);
    } else if (f.type === 'json') {
      const t = typeof val === 'string' ? val.trim() : val;
      if (!t) val = '';
      else {
        const parsed = parseJsonObjectField(t);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error(f.label + ' is not a valid JSON object');
        }
        val = parsed;
      }
    } else val = (typeof val === 'string' && !f.secret) ? val.trim() : val; // secrets verbatim
    if (f.key === 'shadowTlsHost' || f.key === 'shadowTlsPassword' || f.key === 'shadowTlsVersion') continue;
    if (EDITOR_TOP_KEYS.includes(f.key)) p[f.key] = val;
    else pr[f.key] = val;
  }
  if (protocol === 'ss') {
    const host = typeof v.shadowTlsHost === 'string' ? v.shadowTlsHost.trim() : '';
    if (host) {
      pr.shadowTls = { host,
        password: typeof v.shadowTlsPassword === 'string' ? v.shadowTlsPassword : '',
        version: Number(v.shadowTlsVersion) || 3 };
    } else pr.shadowTls = null;
  }
  p.params = pr;
  p.engine = (SINGBOX_PROTOCOLS.includes(protocol) || (protocol === 'ss' && pr.shadowTls))
    ? 'singbox' : 'v2ray';
  if (!p.security) p.security = 'none';
  if (!p.name) p.name = (PROFILE_PROTOCOL_LABELS[protocol] || protocol) + ' ' + (p.address || '');
  validateProfile(p);
  p.link = buildShareLink(p);
  return normalizeProfile(p);
}
function validateProfile(p) {
  if (!p || typeof p !== 'object') throw new Error('No profile');
  /* BUILD 2064 (M-1): custom profiles validate structurally;
   * privacy/conflict refusals surface at build/connect. */
  if (isCustomProtocol(p.protocol)) return validateCustomProfile(p);
  if (!PROFILE_PROTOCOLS.includes(p.protocol)) throw new Error('Unknown protocol "' + p.protocol + '"');
  const pr = p.params || {};
  const label = PROFILE_PROTOCOL_LABELS[p.protocol] || p.protocol;
  if (!p.address || /\s/.test(String(p.address))) throw new Error(label + ' profile needs a server address (no spaces)');
  if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) {
    throw new Error(label + ' profile port must be an integer in 1-65535');
  }
  for (const f of profileEditorFields(p.protocol)) {
    if (f.required && !String(pr[f.key] || '').trim()) {
      throw new Error(label + ' profile needs ' + f.label.toLowerCase());
    }
  }
  if (p.protocol === 'naive' && !pr.username && !pr.password) {
    throw new Error('NaiveProxy profile needs a username or password');
  }
  if (['vless', 'vmess', 'trojan', 'ss'].includes(p.protocol)) {
    if (!['none', 'tls', 'reality'].includes(p.security || 'none')) {
      throw new Error(label + ' security must be none, tls or reality');
    }
    const nets = ['tcp', 'ws', 'httpupgrade', 'grpc', 'xhttp', 'splithttp', 'h2', 'http', 'quic', 'kcp'];
    if (pr.network && !nets.includes(pr.network)) throw new Error(label + ' transport "' + pr.network + '" is not supported');
  }
  if (p.protocol === 'masque' && pr.alpn && !['h2', 'h3'].includes(pr.alpn)) {
    throw new Error('MASQUE ALPN must be h2 or h3');
  }
  if (p.protocol === 'snell' && pr.version && (!Number.isInteger(pr.version) || pr.version < 1 || pr.version > 6)) {
    throw new Error('Snell version must be an integer in 1-6');
  }
  if (p.protocol === 'hysteria' && pr.hyProtocol && !HYSTERIA_PROTOCOLS.includes(String(pr.hyProtocol).toLowerCase())) {
    throw new Error('Hysteria protocol must be udp, wechat-video or faketcp');
  }
  if (p.protocol === 'hysteria2' && pr.mport && !singboxServerPorts(pr.mport).length) {
    throw new Error('Hysteria2 port hopping (mport) is not a valid port list/range');
  }
  for (const k of ['alterId', 'kcpMtu', 'kcpTti', 'tcpUserTimeout', 'upMbps', 'downMbps', 'insecureConcurrency', 'recvWindowConn', 'recvWindow']) {
    if (pr[k] != null && pr[k] !== '' && (!Number.isInteger(pr[k]) || pr[k] < 0)) {
      throw new Error(label + ' field ' + k + ' must be a non-negative integer');
    }
  }
  if (p.protocol === 'wireguard' && pr.mtu && (pr.mtu < 576 || pr.mtu > 9000)) {
    throw new Error('WireGuard MTU must be in 576-9000');
  }
  /* Build the real core config: builder rejections surface
   * here with their own named errors. */
  if (p.engine === 'singbox' || SINGBOX_PROTOCOLS.includes(p.protocol) ||
      (p.protocol === 'ss' && pr.shadowTls)) buildSingboxConfig(p, {});
  else buildXrayConfig(p, {});
  return p;
}

window.EmberProfiles = { parseLink, parseSubscriptionBody, parseClashYaml, dedupeProfiles, buildXrayConfig, buildSingboxConfig, b64DecodeText, normalizeProfile, resolveDnsServers, resolveDnsHosts, parseDnsHostsText, DNS_PRESETS, DOH_HOST_PINS, BUILTIN_SUBSCRIPTIONS, getBuiltinSubscriptions, isBuiltinSubscription, buildShareLink, parseConfigJson, parseShadowTlsPlugin, parseMetricsVars, splitProfileSecrets, mergeProfileSecrets, profileSecretsOf, CREDENTIAL_PARAM_KEYS, CREDENTIAL_TOP_KEYS,
  validateRoutingRule, validateRoutingRules, compileRoutingRules, compileSingboxRules, ROUTING_OUTBOUND_TAGS, safeDisplayName,
  BALANCER_STRATEGIES, POOL_TAG, POOL_MEMBER_PREFIX, POOL_MAX_MEMBERS,
  profileEditorFields, profileEditorValues, applyProfileEdits, validateProfile, blankProfile,
  PROFILE_PROTOCOLS, PROFILE_PROTOCOL_LABELS,
  /* BUILD 2064 (M-1): verbatim custom profiles. */
  CUSTOM_PROTOCOL, CUSTOM_OUTBOUND_PROTOCOL, EMBER_PROOF_INBOUND_TAG,
  isCustomProtocol, isCustomProfile, customConfigHash,
  parseCustomJson, parseCustomJsonList, validateCustomProfile,
  applyCustomProfileEdits, buildCustomXrayConfig,
  customIncompatibleFeatures, assertCustomCompatible,
  /* BUILD 2064 (L-2): subscription quota. */
  parseSubscriptionUserinfo, subscriptionQuotaText, pickSubscriptionQuota, sanitizeSubscriptionQuota };
