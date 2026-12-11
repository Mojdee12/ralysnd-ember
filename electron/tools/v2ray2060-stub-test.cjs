'use strict';
/* BUILD 2060 (engine-2060-v2ray) — contract + regression-lock suite.
 *
 * Run: node electron/tools/v2ray2060-stub-test.cjs [--live]
 * Exit 0 = every gate test passed; exit 1 = a gate test failed.
 *
 * What it proves (real code, real shapes — no Electron, no mocks of
 * the units under test; only the host/network seams are stubbed):
 *   T1  REGRESSION LOCK — the v2059 Blocker: built-in DarkPX + Ermao
 *       are present with their exact URLs. If either ever goes missing
 *       again this test fails the build. (Also locked by the artifact
 *       check script against the packaged app.)
 *   T2  share-link parsers (all Xray + sing-box schemes)
 *   T3  ShadowTLS plugin parse + sing-box diversion
 *   T4  buildXrayConfig: defaults, mux, fragment (+hop chain),
 *       custom rules, QUIC, Reality, log level
 *   T5  buildSingboxConfig: ShadowTLS detour pair
 *   T6  buildShareLink round-trip (parse → build → parse)
 *   T7  raw Xray JSON config import
 *   T8  subscription body parse (base64 + bad lines)
 *   T9  DNS resolution (v2rayNG default Google)
 *   T10 v2ray-subs: registry, update, picker, per-subscription ping
 *       (direct-verb-missing → throwaway-core path), failure recorded
 *       honestly, run continues past a failed config
 *   T11 v2ray-manager: subscription fetch (stub transport), config
 *       validation (stub spawn, temp file deleted), stats parse
 *       (host + renderer versions agree on the fixture)
 *   T12 integration router: the v2ray family routes (no 'unknown
 *       method'); an unknown v2ray verb is a named refusal
 *   T13 source-level artifact-content check (the coordinator runs the
 *       same checks against the packaged app): subs URLs present,
 *       zero sweep controls, zero forbidden name
 *   LIVE (with --live only, environment-dependent, NOT a gate): real
 *       HTTPS fetch of both built-in subscription URLs from this VM.
 *
 * No test in this file fakes a latency, a fetch, or a config
 * acceptance: stubbed seams return fixed transport answers and the
 * assertions check what the code under test DOES with them. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; failures.push(name); console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function throws(fn, re) {
  try { fn(); return false; }
  catch (e) { return re ? re.test(String(e && e.message || e)) : true; }
}
async function rejectsAsync(fn, re) {
  try { await fn(); return false; }
  catch (e) { return re ? re.test(String(e && e.message || e)) : true; }
}

/* ---------- load profiles.js in a sandbox ---------- */
function loadProfiles() {
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'profiles.js'), 'utf8');
  const sandbox = {
    console, URL, URLSearchParams, TextDecoder, TextEncoder,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'profiles.js' });
  return sandbox.EmberProfiles;
}
const P = loadProfiles();

/* ---------- T1: regression lock — built-in subscriptions ---------- */
check('T1 built-ins present (2, DarkPX + Ermao)', Array.isArray(P.BUILTIN_SUBSCRIPTIONS) && P.BUILTIN_SUBSCRIPTIONS.length === 2);
check('T1 DarkPX exact URL', P.BUILTIN_SUBSCRIPTIONS[0] && P.BUILTIN_SUBSCRIPTIONS[0].url === 'https://sub.darkpx.workers.dev/all' && P.BUILTIN_SUBSCRIPTIONS[0].name === 'DarkPX' && P.BUILTIN_SUBSCRIPTIONS[0].builtin === true);
check('T1 Ermao exact URL', P.BUILTIN_SUBSCRIPTIONS[1] && P.BUILTIN_SUBSCRIPTIONS[1].url === 'https://www.ermao.net/sub/v2ray/ermao.net' && P.BUILTIN_SUBSCRIPTIONS[1].name === 'Ermao' && P.BUILTIN_SUBSCRIPTIONS[1].builtin === true);
check('T1 getBuiltinSubscriptions returns copies', P.getBuiltinSubscriptions()[0] !== P.BUILTIN_SUBSCRIPTIONS[0]);
check('T1 isBuiltinSubscription', P.isBuiltinSubscription('builtin-darkpx') === true && P.isBuiltinSubscription('builtin-ermao') === true && P.isBuiltinSubscription('sub-x') === false);

/* ---------- T2: share-link parsers ---------- */
const VLESS_REALITY = 'vless://11111111-2222-3333-4444-555555555555@de1.example.net:443?encryption=none&security=reality&sni=example.com&fp=chrome&pbk=PUBLICKEY&sid=SHORTID&type=tcp&flow=xtls-rprx-vision#DE%20Frankfurt%20Reality%2001';
const VMESS = 'vmess://' + Buffer.from(JSON.stringify({ v: '2', ps: 'JP Tokyo VMess', add: 'jp1.example.net', port: '443', id: '22222222-3333-4444-5555-666666666666', aid: '0', scy: 'auto', net: 'ws', type: 'none', host: 'example.com', path: '/ws', tls: 'tls', sni: 'example.com', fp: 'chrome', alpn: '' })).toString('base64');
const TROJAN = 'trojan://secretpass@us1.example.net:443?security=tls&sni=us1.example.net&type=tcp#US%20Trojan';
const SS_LEGACY = 'ss://' + Buffer.from('aes-256-gcm:pass123@ss.example.net:8388').toString('base64') + '#SS%20Legacy';
const SS_SIP002 = 'ss://' + Buffer.from('chacha20-ietf-poly1305:pw2').toString('base64') + '@ss2.example.net:8389#SS%20SIP002';
const HY2 = 'hysteria2://hy2pass@hy.example.net:443?sni=hy.example.net&alpn=h3#HY2';
const TUIC = 'tuic://33333333-4444-5555-6666-777777777777:tuicpass@tu.example.net:443?congestion_control=bbr&sni=tu.example.net&alpn=h3#TUIC';
const ANYTLS = 'anytls://anypass@any.example.net:443?sni=any.example.net#AnyTLS';
const SNELL = 'snell://snellpsk@sn.example.net:443?version=4&obfs=http&obfs-host=example.com#Snell';
const NAIVE = 'naive+https://naiveuser:naivepass@nv.example.net:443#Naive';

const pv = P.parseLink(VLESS_REALITY);
check('T2 vless reality parses', pv.protocol === 'vless' && pv.address === 'de1.example.net' && pv.port === 443 && pv.security === 'reality' && pv.params.flow === 'xtls-rprx-vision' && pv.params.publicKey === 'PUBLICKEY' && pv.params.shortId === 'SHORTID' && pv.name === 'DE Frankfurt Reality 01');
const pm = P.parseLink(VMESS);
check('T2 vmess parses (ws/tls)', pm.protocol === 'vmess' && pm.params.network === 'ws' && pm.params.path === '/ws' && pm.security === 'tls');
check('T2 trojan parses', P.parseLink(TROJAN).params.password === 'secretpass');
check('T2 ss legacy parses', P.parseLink(SS_LEGACY).params.method === 'aes-256-gcm');
check('T2 ss SIP002 parses', P.parseLink(SS_SIP002).params.password === 'pw2');
check('T2 hy2 parses (singbox)', P.parseLink(HY2).engine === 'singbox' && P.parseLink(HY2).protocol === 'hysteria2');
check('T2 tuic parses', P.parseLink(TUIC).params.uuid === '33333333-4444-5555-6666-777777777777');
check('T2 anytls/snell/naive parse', P.parseLink(ANYTLS).protocol === 'anytls' && P.parseLink(SNELL).params.version === 4 && P.parseLink(NAIVE).protocol === 'naive');
check('T2 bad link throws', throws(() => P.parseLink('vless://'), /UUID/));
check('T2 unsupported scheme throws', throws(() => P.parseLink('ftp://x'), /Unsupported link scheme/));
check('T2 bad port throws', throws(() => P.parseLink('vless://11111111-2222-3333-4444-555555555555@h:99999'), /invalid port|not a valid URL/));

/* ---------- T3: ShadowTLS ---------- */
const st = P.parseShadowTlsPlugin('shadow-tls;host=front.example.com;password=stpass');
check('T3 shadow-tls plugin parses (version defaults 3)', st && st.host === 'front.example.com' && st.password === 'stpass' && st.version === 3);
check('T3 shadow-tls version 2 kept', P.parseShadowTlsPlugin('shadow-tls;host=h;password=p;version=2').version === 2);
check('T3 shadow-tls version 9 rejected', P.parseShadowTlsPlugin('shadow-tls;host=h;version=9') === null);
check('T3 other plugin rejected', P.parseShadowTlsPlugin('v2ray-plugin;tls;host=h') === null);
const SS_ST = 'ss://' + Buffer.from('aes-256-gcm:stpw').toString('base64') + '@st.example.net:8388?plugin=' + encodeURIComponent('shadow-tls;host=front.example.com;password=stpass') + '#SS%20ShadowTLS';
const SS_ST_PCT = 'ss://' + Buffer.from('aes-256-gcm:stpw').toString('base64') + '@st.example.net:8388?plugin=' + encodeURIComponent('shadow-tls;host=front.example.com;password=pa%ss;version=3') + '#SS%20ShadowTLS%20Pct';
check('T3 ss+shadow-tls password carrying % survives (no double-decode)', P.parseLink(SS_ST_PCT).params.shadowTls.password === 'pa%ss');
const pss = P.parseLink(SS_ST);
check('T3 ss+shadow-tls diverts to singbox', pss.engine === 'singbox' && pss.params.shadowTls && pss.params.shadowTls.host === 'front.example.com');
check('T3 plain ss stays xray', P.parseLink(SS_LEGACY).engine === 'v2ray');

/* ---------- T4: buildXrayConfig ---------- */
const cfgDefault = P.buildXrayConfig(pv, {});
check('T4 defaults: no mux, no fragment', !('mux' in cfgDefault.outbounds[0]) && !cfgDefault.outbounds.some(o => o.tag === 'fragment'));
check('T4 defaults: loglevel warning', cfgDefault.log.loglevel === 'warning');
check('T4 defaults: DNS google DoH', eq(cfgDefault.dns.servers, ['https://8.8.8.8/dns-query'])); // BUILD 2063 (C-2)
check('T4 defaults: routing global (proxy catch-all)', cfgDefault.routing.rules.some(r => r.outboundTag === 'proxy'));
check('T4 defaults: stats + metrics inbound 49201', cfgDefault.stats !== undefined && cfgDefault.inbounds.some(i => i.tag === 'metrics' && i.port === 49201));
check('T4 defaults: sniffing http/tls', cfgDefault.inbounds[0].sniffing.enabled === true && eq(cfgDefault.inbounds[0].sniffing.destOverride, ['http', 'tls']));
const cfgMux = P.buildXrayConfig(pv, { mux: true });
/* BUILD 2063 (W-F): the v26.12.8 core IGNORES legacy outbound mux for
 * vless/vmess (core warning, binary-verified) — settings.multiplex is
 * the live shape. Pin updated to the new truth, not weakened. */
check('T4 mux on a Vision profile emits NO multiplex (cannot combine in the new shape; legacy -1 rejected by core)', !('mux' in cfgMux.outbounds[0]) && !cfgMux.outbounds[0].settings.multiplex);
const pvNoVision = Object.assign({}, pv, { params: Object.assign({}, pv.params, { flow: '' }) });
const cfgMuxNv = P.buildXrayConfig(pvNoVision, { mux: true });
check('T4 mux on non-Vision vless emits settings.multiplex (concurrency 8), no legacy mux', cfgMuxNv.outbounds[0].settings.multiplex && cfgMuxNv.outbounds[0].settings.multiplex.enabled === true && cfgMuxNv.outbounds[0].settings.multiplex.concurrency === 8 && !('mux' in cfgMuxNv.outbounds[0]));
const cfgMuxOff = P.buildXrayConfig(pv, { mux: false });
check('T4 mux off emits nothing', !('mux' in cfgMuxOff.outbounds[0]) && !cfgMuxOff.outbounds[0].settings.multiplex);
const pvMuxOff = Object.assign({}, pv, { params: Object.assign({}, pv.params, { muxOverride: 'off' }) });
check('T4 per-profile muxOverride off beats global on', !('mux' in P.buildXrayConfig(pvMuxOff, { mux: true }).outbounds[0]) && !P.buildXrayConfig(pvMuxOff, { mux: true }).outbounds[0].settings.multiplex);
/* Fragment is a finalmask mask on the proxy outbound itself (no
 * 'fragment' outbound protocol exists in stock Xray — verified against
 * the Xray-core tutorial, freedom page, and src2's finalmask emission). */
const cfgFrag = P.buildXrayConfig(pv, { fragment: { enabled: true } });
const fragMask = cfgFrag.outbounds[0].streamSettings.finalmask.tcp[0];
check('T4 fragment emits a finalmask fragment mask (no fragment outbound)', !cfgFrag.outbounds.some(o => o.protocol === 'fragment') && fragMask.type === 'fragment' && fragMask.settings.packets === 'tlshello' && eq(fragMask.settings.lengths, ['100']) && eq(fragMask.settings.delays, ['10'])); // BUILD 2063 (K-1): []Int32Range
check('T4 fragment mask rides beside realitySettings', cfgFrag.outbounds[0].streamSettings.security === 'reality' && cfgFrag.outbounds[0].streamSettings.realitySettings.publicKey === 'PUBLICKEY');
check('T4 REGRESSION LOCK: no stock fragment outbound ever (Xray has no such protocol)', !P.buildXrayConfig(pv, { fragment: { enabled: true } }).outbounds.some(o => o.protocol === 'fragment') && !P.buildXrayConfig(pv, { fragment: { enabled: true }, hop: { host: '127.0.0.1', port: 20864 } }).outbounds.some(o => o.protocol === 'fragment'));
const cfgFragHop = P.buildXrayConfig(pv, { fragment: { enabled: true, length: 120, interval: 12, randomGeometry: true }, hop: { host: '127.0.0.1', port: 20864 } });
const proxyOut = cfgFragHop.outbounds.find(o => o.tag === 'proxy');
check('T4 fragment+hop: mask on proxy, proxy still dials through hop', proxyOut.streamSettings.finalmask.tcp[0].type === 'fragment' && proxyOut.streamSettings.sockopt.dialerProxy === 'byedpi-hop' && cfgFragHop.outbounds.some(o => o.tag === 'byedpi-hop'));
check('T4 fragment random geometry', eq(proxyOut.streamSettings.finalmask.tcp[0].settings.lengths, ['60-240']) && eq(proxyOut.streamSettings.finalmask.tcp[0].settings.delays, ['6-24']));
const cfgRules = P.buildXrayConfig(pv, { customRules: [{ type: 'field', domain: ['geosite:category-ads-all'], outboundTag: 'block' }] });
check('T4 custom rule before preset, after internal metrics (BUILD 2063 F-1)', cfgRules.routing.rules[0].outboundTag === 'metrics' && cfgRules.routing.rules[1].outboundTag === 'block' && cfgRules.routing.rules[1].domain[0] === 'geosite:category-ads-all' && cfgRules.routing.rules[cfgRules.routing.rules.length - 1].outboundTag === 'proxy');
check('T4 malformed custom rule throws (never silently dropped)', throws(() => P.buildXrayConfig(pv, { customRules: [{ type: 'field' }] }), /outboundTag/));
const pvQuic = P.parseLink('vless://11111111-2222-3333-4444-555555555555@q.example.net:443?security=aes-128-gcm&key=QUICKEY&type=quic#QUIC');
const cfgQuic = P.buildXrayConfig(pvQuic, {});
check('T4 QUIC transport emits quicSettings', cfgQuic.outbounds[0].streamSettings.network === 'quic' && cfgQuic.outbounds[0].streamSettings.quicSettings.security === 'aes-128-gcm' && cfgQuic.outbounds[0].streamSettings.quicSettings.key === 'QUICKEY');
const cfgReality = P.buildXrayConfig(pv, {});
check('T4 Reality settings', cfgReality.outbounds[0].streamSettings.security === 'reality' && cfgReality.outbounds[0].streamSettings.realitySettings.publicKey === 'PUBLICKEY');
check('T4 bad logLevel falls back to warning', P.buildXrayConfig(pv, { logLevel: 'verbose' }).log.loglevel === 'warning');
check('T4 logLevel debug honoured', P.buildXrayConfig(pv, { logLevel: 'debug' }).log.loglevel === 'debug');
check('T4 fakeDNS shape', P.buildXrayConfig(pv, { fakeDns: true }).fakedns[0].ipPool === '198.18.0.0/15' && P.buildXrayConfig(pv, { fakeDns: true }).dns.servers[0] === 'fakedns');
check('T4 routing bypass-iran', P.buildXrayConfig(pv, { routingPreset: 'bypass-iran' }).routing.rules.some(r => r.ip && r.ip.includes('geoip:ir')));
check('T4 routing direct-all (non-metrics rules)', P.buildXrayConfig(pv, { routingPreset: 'direct-all' }).routing.rules.filter(r => r.outboundTag !== 'metrics').every(r => r.outboundTag === 'direct'));

/* ---------- T5: sing-box ShadowTLS pair ---------- */
const cfgSb = P.buildSingboxConfig(pss, {}, {});
check('T5 singbox ss+shadowtls has two outbounds', cfgSb.outbounds.length === 2 && cfgSb.outbounds[0].type === 'shadowsocks' && cfgSb.outbounds[0].detour === 'shadowtls-out');
check('T5 shadowtls front: TLS required, version emitted', cfgSb.outbounds[1].type === 'shadowtls' && cfgSb.outbounds[1].tag === 'shadowtls-out' && cfgSb.outbounds[1].tls.enabled === true && cfgSb.outbounds[1].tls.server_name === 'front.example.com' && cfgSb.outbounds[1].version === 3);
check('T5 plain ss without plugin is refused by singbox builder', throws(() => P.buildSingboxConfig(P.parseLink(SS_LEGACY), {}, {}), /ShadowTLS plugin/));

/* ---------- T6: share-link round-trip ---------- */
function roundTrip(link) {
  const a = P.parseLink(link);
  const rebuilt = P.buildShareLink(a);
  const b = P.parseLink(rebuilt);
  return { a, b, rebuilt };
}
for (const [name, link] of [['vless', VLESS_REALITY], ['vmess', VMESS], ['trojan', TROJAN], ['ss-legacy', SS_LEGACY], ['ss-shadowtls', SS_ST], ['hy2', HY2], ['tuic', TUIC], ['anytls', ANYTLS], ['snell', SNELL], ['naive', NAIVE]]) {
  const { a, b } = roundTrip(link);
  check('T6 round-trip ' + name, a.protocol === b.protocol && a.address === b.address && a.port === b.port && a.engine === b.engine && eq(a.params, b.params), 'params differ: ' + JSON.stringify(a.params) + ' vs ' + JSON.stringify(b.params));
}

/* ---------- T7: raw Xray JSON import ---------- */
const rawJson = JSON.stringify({
  log: { loglevel: 'warning' },
  inbounds: [{ tag: 'socks-in', port: 10808, protocol: 'socks' }],
  outbounds: [
    { protocol: 'vless', tag: 'proxy', settings: { vnext: [{ address: 'imp.example.net', port: 443, users: [{ id: '44444444-5555-6666-7777-888888888888', encryption: 'none', flow: 'xtls-rprx-vision' }] }] }, streamSettings: { network: 'tcp', security: 'reality', realitySettings: { serverName: 'imp.example.net', fingerprint: 'chrome', publicKey: 'PK', shortId: 'SID', spiderX: '/' } } },
    { protocol: 'freedom', tag: 'direct' },
  ],
});
const imp = P.parseConfigJson(rawJson);
/* BUILD 2064 (M-1): raw JSON imports VERBATIM as a custom
 * profile — never reduced to its first outbound. */
check('T7 raw JSON import is a verbatim custom profile', imp.protocol === 'custom' && imp.address === 'imp.example.net' && imp.configText === rawJson &&
  JSON.parse(imp.configText).outbounds.length === 2);
/* The fixture inbound has no "listen" (= all interfaces):
 * connect-build refuses it by name (privacy law). */
check('T7 wildcard inbound refused by name at build', throws(() =>
  P.buildCustomXrayConfig(imp, { socksPort: 10808 }), /only runs loopback listeners/));
check('T7 invalid JSON throws', throws(() => P.parseConfigJson('{nope'), /valid JSON/));
check('T7 empty outbounds throws by name', throws(() => P.parseConfigJson(JSON.stringify({ outbounds: [] })), /empty "outbounds"/));
check('T7 freedom-only config imports verbatim (proof gates it)', P.parseConfigJson(JSON.stringify({ outbounds: [{ protocol: 'freedom', tag: 'direct' }] })).protocol === 'custom');

/* ---------- T8: subscription body ---------- */
const subBody = Buffer.from([VLESS_REALITY, VMESS, 'not-a-link', TROJAN].join('\n')).toString('base64');
const parsed = P.parseSubscriptionBody(subBody);
check('T8 base64 sub body parses (3 good, 1 bad, never fatal)', parsed.profiles.length === 3 && parsed.errors.length === 1);
check('T8 plain-text sub body parses', P.parseSubscriptionBody(VLESS_REALITY + '\n' + TROJAN).profiles.length === 2);

/* ---------- T9: DNS ---------- */
check('T9 DNS empty opts → v2rayNG default Google DoH (BUILD 2060)', eq(P.resolveDnsServers({}), ['https://8.8.8.8/dns-query']));
check('T9 DNS explicit custom + empty remoteDns → no servers', eq(P.resolveDnsServers({ dnsPreset: 'custom' }), []));
check('T9 DNS google preset', eq(P.resolveDnsServers({ dnsPreset: 'google' }), ['https://8.8.8.8/dns-query']));
check('T9 DNS cloudflare udp', eq(P.resolveDnsServers({ dnsPreset: 'cloudflare', dnsTransport: 'udp' }), ['1.1.1.1']));
check('T9 DNS custom + local fallback', eq(P.resolveDnsServers({ remoteDns: 'https://dns.google/dns-query', localDns: '8.8.8.8' }), ['https://dns.google/dns-query', '8.8.8.8']));

/* ---------- T10: v2ray-subs (stubbed host) ---------- */
function loadSubs(stub, sharedStore) {
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'v2ray-subs.js'), 'utf8');
  const store = sharedStore || {};
  const sandbox = {
    console, URL, URLSearchParams, TextDecoder, TextEncoder,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout, clearTimeout,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    __emberSettings: {},
    navigator: {},
    document: { createElement: () => ({ select: () => {}, }), body: { appendChild: () => {}, removeChild: () => {} }, execCommand: () => true },
  };
  sandbox.window = sandbox;
  sandbox.EmberProfiles = P;
  sandbox.EmberControllers = stub;
  sandbox.performance = { now: () => Date.now() };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'v2ray-subs.js' });
  return sandbox.EmberV2raySubs;
}

const subBodyB64 = Buffer.from([VLESS_REALITY, VMESS].join('\n')).toString('base64');
function makeStub(speedTestImpl) {
  const calls = [];
  const vault = {};
  return {
    calls, vault,
    async svc(method, params) {
      calls.push({ method, params });
      if (method.startsWith('v2ray.')) throw new Error('Ember host error for /api/v2ray/ping-profile (HTTP 404)');
      if (method === 'proc.start' || method === 'proc.stop' || method === 'proc.write' || method === 'proc.close-stdin') return null;
      if (method === 'proc.state') return { running: true };
      throw new Error('Unknown service method: ' + method);
    },
    async apiGet(pathName) {
      if (pathName.startsWith('/api/secrets/')) return vault[decodeURIComponent(pathName.slice('/api/secrets/'.length))] ?? null;
      throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
    },
    async apiPut(pathName, body) {
      if (pathName.startsWith('/api/secrets/')) { vault[decodeURIComponent(pathName.slice('/api/secrets/'.length))] = body.value; return true; }
      throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
    },
    async apiDelete(pathName) {
      if (pathName.startsWith('/api/secrets/')) { delete vault[decodeURIComponent(pathName.slice('/api/secrets/'.length))]; return true; }
      throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
    },
    async apiPost(pathName, body) {
      calls.push({ apiPost: pathName, body });
      if (pathName === '/api/net/fetch-text') return { ok: true, text: subBodyB64 };
      if (pathName === '/api/net/tcp-ping') {
        if (body && body.host === '127.0.0.1') return { ok: true, ms: 1 };
        return { ok: true, ms: 84 };
      }
      if (pathName === '/api/net/speed-test') return speedTestImpl ? speedTestImpl(body) : { ok: true, bytes: 0, ms: 84, mbps: 0 };
      throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
    },
  };
}

(async () => {
  const stub = makeStub();
  const sharedStore = {}; // one localStorage across the reload below
  const S = loadSubs(stub, sharedStore);
  check('T10 registry lists built-ins first', S.allSubscriptions()[0].id === 'builtin-darkpx' && S.allSubscriptions()[1].id === 'builtin-ermao');
  check('T10 built-in remove refused', throws(() => S.removeSubscription('builtin-darkpx'), /cannot be removed/));
  const user = await S.addSubscription('My List', 'https://example.com/sub.txt');
  check('T10 user sub added', S.allSubscriptions().length === 3 && S.findSubscription(user.id).name === 'My List');
  check('T10 duplicate URL refused', await rejectsAsync(() => S.addSubscription('Dup', 'https://example.com/sub.txt'), /already added/));
  check('T10 bad URL refused', await rejectsAsync(() => S.addSubscription('Bad', 'ftp://x'), /http\(s\)/));
  /* BUILD 2062 FIX (scan M-3): a VAULTED url is still a duplicate.
   * After the vault confirms, the registry holds {vaulted:true}
   * with no url; a fresh load (same localStorage + same vault)
   * must still refuse the same URL — the old in-memory-only
   * check let it be re-added after every reload. */
  await new Promise(r => setTimeout(r, 50)); // let the vaultPut confirm + strip the in-memory url
  const vaultedRow = S.allSubscriptions().find(x => x.id === user.id);
  check('T10 vaulted sub keeps its url out of the registry', vaultedRow && vaultedRow.vaulted === true && !vaultedRow.url);
  check('T10 M-3 setup: vault holds the url', stub.vault['suburl:' + user.id] === 'https://example.com/sub.txt');
  const SReload = loadSubs(stub, sharedStore); // reload: same registry, same vault
  check('T10 reloaded registry still shows the vaulted sub (no url)', SReload.allSubscriptions().some(x => x.id === user.id && x.vaulted === true && !x.url));
  check('T10 M-3 vaulted duplicate URL refused after reload', await rejectsAsync(() => SReload.addSubscription('Dup', 'https://example.com/sub.txt'), /already added/));
  const upd = await S.updateSubscription('builtin-darkpx');
  check('T10 update built-in (2 configs)', upd.count === 2 && upd.errors.length === 0);
  check('T10 members tagged with subId+group', S.profilesOf('builtin-darkpx').every(p => p.subId === 'builtin-darkpx' && p.group === 'DarkPX'));
  check('T10 picker set/get', S.setPicker('builtin-darkpx') === 'builtin-darkpx' && S.getPicker() === 'builtin-darkpx' && S.visibleProfiles().length === 2);
  S.setPicker('all');
  const ping = await S.pingSubscription('builtin-darkpx');
  check('T10 per-sub ping measures both configs', ping.measured === 2 && ping.failed === 0);
  check('T10 per-sub ping best is fastest', ping.best && ping.best.ms === 84);
  check('T10 per-sub ping used throwaway-core path (proc.start xray, per-slot name BUILD 2063 P-1)', stub.calls.some(c => c.method === 'proc.start' && c.params && c.params.exe === 'xray' && /^v2ray-ping-\d+$/.test(c.params.name || '')));
  check('T10 per-sub ping fed config over stdin', stub.calls.some(c => c.method === 'proc.write') && stub.calls.some(c => c.method === 'proc.close-stdin'));
  check('T10 per-sub ping stopped the probe core', stub.calls.filter(c => c.method === 'proc.stop').length >= 2);
  check('T10 per-sub ping results are via tunnel', S.profilesOf('builtin-darkpx').every(p => p.viaTunnel === true && p.lastPingMs === 84));
  check('T10 bestOf', S.bestOf('builtin-darkpx').ms === 84);
  const groups = S.subscriptionGroups();
  check('T10 subscriptionGroups shape (subs2 sample)', groups.length === 3 && groups[0].name === 'DarkPX' && groups[0].builtin === true && groups[0].count === 2 && groups[0].best.ms === 84 && groups[0].profiles.length === 2);
  check('T10 importFromText (JSON)', S.importFromText(rawJson).profiles[0].protocol === 'custom');
  check('T10 importFromText (links)', S.importFromText(VLESS_REALITY + '\nbad-link').profiles.length === 1);
  check('T10 shareProfile round-trips', P.parseLink(S.shareProfile(P.parseLink(VLESS_REALITY))).address === 'de1.example.net');
  check('T10 exportSubscriptionText', S.exportSubscriptionText('builtin-darkpx').split('\n').length === 2);
  check('T10 rename built-in refused', throws(() => S.renameSubscription('builtin-ermao', 'X'), /cannot be renamed/));
  S.removeSubscription(user.id);
  check('T10 user sub removed', S.allSubscriptions().length === 2);

  // Failure path: first config's tunnel fetch fails, second succeeds — the run continues.
  let n = 0;
  const stubFail = makeStub(() => { n++; return n === 1 ? { ok: false, error: 'Speed test HTTP 500' } : { ok: true, bytes: 0, ms: 91, mbps: 0 }; });
  const S2 = loadSubs(stubFail);
  await S2.updateSubscription('builtin-darkpx');
  const ping2 = await S2.pingSubscription('builtin-darkpx');
  check('T10 failed config recorded honestly, run continues', ping2.measured === 1 && ping2.failed === 1 && ping2.best.ms === 91);
  const failedProfile = S2.profilesOf('builtin-darkpx').find(p => p.lastPingMs === null);
  check('T10 failed profile carries the real error', failedProfile && /HTTP 500/.test(failedProfile.lastPingError || '') && failedProfile.failStreak === 1);
  // validateProfile via proc path (xray -test): stub proc.state returns running forever → timeout path is slow; use direct-verb-missing + immediate exit simulation instead:
  // (covered at host level in T11; here only check the function exists and rejects honestly when the core never exits is NOT run — see log.)
  check('T10 validateProfile exists', typeof S2.validateProfile === 'function');
  check('T10 readTraffic exists', typeof S2.readTraffic === 'function');

  /* ---------- T11: v2ray-manager (stub seams) ---------- */
  const M = require(path.join(ROOT, 'host', 'v2ray-manager.js'));
  const varsFixture = JSON.stringify({ stats: { 'outbound>>>proxy>>>traffic>>>uplink': 1234, 'outbound>>>proxy>>>traffic>>>downlink': 5678 } });
  check('T11 parseMetricsVars (host)', eq(M.parseMetricsVars(varsFixture), { upBytes: 1234, downBytes: 5678 }));
  check('T11 parseMetricsVars (renderer) agrees', eq(P.parseMetricsVars(varsFixture), { upBytes: 1234, downBytes: 5678 }));
  check('T11 parseMetricsVars garbage → null', M.parseMetricsVars('not json') === null && M.parseMetricsVars(JSON.stringify({ stats: {} })) === null);

  function fakeRes(statusCode, headers, body) {
    const res = new EventEmitter();
    res.statusCode = statusCode; res.headers = headers || {};
    res.resume = () => {};
    setImmediate(() => {
      if (body !== undefined) res.emit('data', Buffer.from(body));
      res.emit('end');
    });
    return res;
  }
  const httpsStub = {
    get(url, opts, cb) {
      const req = new EventEmitter();
      req.destroy = () => {};
      setImmediate(() => {
        if (String(url).includes('/redirect')) cb(fakeRes(302, { location: 'https://example.com/ok' }));
        else if (String(url).includes('/ok')) cb(fakeRes(200, {}, subBodyB64));
        else if (String(url).includes('/404')) cb(fakeRes(404, {}));
        else cb(fakeRes(200, {}, subBodyB64));
      });
      return req;
    },
  };
  const mgr = M.createV2rayManager({ corePaths: { path: () => 'C:\\fake\\xray.exe' }, httpsImpl: httpsStub });
  const fetched = await mgr.fetchSubscription({ url: 'https://example.com/ok' });
  check('T11 fetchSubscription 200', fetched.status === 200 && fetched.text === subBodyB64);
  const redir = await mgr.fetchSubscription({ url: 'https://example.com/redirect' });
  check('T11 fetchSubscription follows redirect', redir.status === 200 && redir.url === 'https://example.com/ok');
  let fetch404 = null;
  try { await mgr.fetchSubscription({ url: 'https://example.com/404' }); } catch (e) { fetch404 = String(e.message); }
  check('T11 fetchSubscription 404 is a plain error', /HTTP 404/.test(fetch404 || ''));
  let fetchBadUrl = null;
  try { await mgr.fetchSubscription({ url: 'ftp://x' }); } catch (e) { fetchBadUrl = String(e.message); }
  check('T11 fetchSubscription non-http(s) refused', /must be http\(s\)/.test(fetchBadUrl || ''));

  // validateConfig with a stub spawn: exit 0 = valid, exit 2 = rejected, temp file deleted.
  let written = {}, unlinked = [];
  const spawnStub = (exe, args) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { write: () => {}, end: () => {} };
    child.kill = () => {};
    setImmediate(() => {
      if (args.includes('-test')) child.emit('close', spawnStub.nextCode);
      else child.emit('close', 0);
    });
    return child;
  };
  spawnStub.nextCode = 0;
  const mgr2 = M.createV2rayManager({
    corePaths: { path: () => 'C:\\fake\\xray.exe' },
    spawnImpl: spawnStub,
    fsImpl: { writeFileSync: (p, c) => { written[p] = c; }, unlinkSync: (p) => { unlinked.push(p); } },
    osImpl: { tmpdir: () => '/tmp' },
    pathImpl: path,
  });
  const valid = await mgr2.validateConfig({ configText: rawJson });
  check('T11 validateConfig exit 0 → valid', valid.valid === true);
  check('T11 validateConfig temp file deleted', unlinked.length === 1 && written[unlinked[0]] === rawJson);
  spawnStub.nextCode = 2;
  let invalidErr = null;
  try { await mgr2.validateConfig({ configText: rawJson }); } catch (e) { invalidErr = String(e.message); }
  check('T11 validateConfig exit 2 → rejected with reason', /rejected the config/.test(invalidErr || ''));
  let badJsonErr = null;
  try { await mgr2.validateConfig({ configText: '{nope' }); } catch (e) { badJsonErr = String(e.message); }
  check('T11 validateConfig bad JSON refused before spawn', /not valid JSON/.test(badJsonErr || ''));

  // readStats with a stub http transport.
  const httpStub = {
    get(opts, cb) {
      const req = new EventEmitter();
      req.destroy = () => {};
      setImmediate(() => cb(fakeRes(200, {}, varsFixture)));
      return req;
    },
  };
  const mgr3 = M.createV2rayManager({ httpImpl: httpStub });
  const stats = await mgr3.readStats({ port: 49201 });
  check('T11 readStats parses metrics endpoint', eq(stats, { upBytes: 1234, downBytes: 5678 }));

  /* ---------- T12: integration router ---------- */
  const { createSvcRouter } = require(path.join(ROOT, 'host', 'integration.js'));
  const router = createSvcRouter({ corePaths: { path: (k) => 'C:\\fake\\' + k + '.exe', keys: () => ['xray', 'singbox'], keyForExePath: () => null }, managers: {} });
  let routerErr = null;
  try { await router('v2ray.fetchSubscription', { url: 'https://127.0.0.1:1/nope' }); } catch (e) { routerErr = String(e.message); }
  check('T12 v2ray family routes (no unknown-method)', routerErr !== null && !/unknown method/.test(routerErr), routerErr);
  let unknownVerb = null;
  try { await router('v2ray.nope', {}); } catch (e) { unknownVerb = String(e.message); }
  check('T12 unknown v2ray verb is a named refusal', /unknown v2ray method/.test(unknownVerb || ''));
  let unknownFamily = null;
  try { await router('nosuch.verb', {}); } catch (e) { unknownFamily = String(e.message); }
  check('T12 unknown family still refused', /unknown method/.test(unknownFamily || ''));

  /* ---------- T13: source-level artifact-content check ---------- */
  const owned = ['renderer/profiles.js', 'renderer/v2ray-subs.js', 'host/v2ray-manager.js', 'host/integration.js'];
  let srcAll = '';
  for (const f of owned) srcAll += fs.readFileSync(path.join(ROOT, f), 'utf8') + '\n';
  check('T13 subs URLs present in owned files', srcAll.includes('https://sub.darkpx.workers.dev/all') && srcAll.includes('https://www.ermao.net/sub/v2ray/ermao.net'));
  check('T13 zero sweep controls in owned files', !/ping all|test all/i.test(srcAll));
  /* BUILD 2060 (regression lock): the owner order is no Ping All /
   * Test All ANYWHERE in the shipped UI — the Servers Ping-all
   * button, the Mozilla Ping-all chip and the ping sweep were all
   * removed. Lock it on the shared surfaces, not just owned files. */
  const shared = ['renderer/templates.json', 'renderer/app.js', 'renderer/controllers.js', 'renderer/mozilla-arman-controller.js'];
  let sharedSrc = '';
  for (const f of shared) sharedSrc += fs.readFileSync(path.join(ROOT, f), 'utf8') + '\n';
  check('T13 zero ping-all/test-all in shared UI surfaces', !/ping all|test all/i.test(sharedSrc));
  check('T13 forbidden name absent from owned files', !/Rayan Vakili/.test(srcAll));
  const indexHtml = fs.readFileSync(path.join(ROOT, 'renderer', 'index.html'), 'utf8');
  check('T13 v2ray-subs.js loaded by index.html', indexHtml.includes('<script src="v2ray-subs.js"></script>'));
  check('T13 profiles.js loaded before v2ray-subs.js', indexHtml.indexOf('<script src="profiles.js"') < indexHtml.indexOf('<script src="v2ray-subs.js"') && indexHtml.indexOf('<script src="v2ray-subs.js"') < indexHtml.indexOf('<script src="app.js"'));

  /* ---------- T14: selection survives subscription re-parse ---------- */
  /* BUILD 2060 (coordinator fix): parseLink assigns a fresh random id
   * on every parse, so syncSubsProfilesToStore used to drop the user's
   * pick on every UPDATE (selection jumped to keep[0]). The sync now
   * re-points the selection by identity (subId + name + address +
   * port). Lock the shape here. */
  const appSrcT14 = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');
  /* BUILD 2062 (H-7 fix): the slice starts at profileIdentityKey,
   * not at syncSubsProfilesToStore — the key (subId + name +
   * address + port) is defined 13 lines above the sync function,
   * so the old slice missed the `p.subId || ''` leg and the
   * check failed on the committed tree although the behaviour
   * (selKey + keep.find + the identity key) is intact. */
  const syncStart = appSrcT14.indexOf('function profileIdentityKey');
  const syncEnd = appSrcT14.indexOf('function selectedProfileFor', syncStart);
  const syncSrc = (syncStart >= 0 && syncEnd > syncStart) ? appSrcT14.slice(syncStart, syncEnd) : '';
  check('T14 selection survives subscription re-parse by identity', syncSrc.includes('selKey') && syncSrc.includes('keep.find') && syncSrc.includes("p.subId || ''"));

  /* ---------- LIVE (opt-in, environment-dependent, NOT a gate) ---------- */
  if (process.argv.includes('--live')) {
    console.log('--- LIVE (environment-dependent, not a gate) ---');
    const live = M.createV2rayManager({});
    for (const sub of P.BUILTIN_SUBSCRIPTIONS) {
      try {
        const r = await live.fetchSubscription({ url: sub.url });
        const prs = P.parseSubscriptionBody(r.text);
        console.log('LIVE ' + sub.name + ': PASS — HTTP 200, ' + prs.profiles.length + ' configs, ' + prs.errors.length + ' bad lines');
      } catch (e) {
        console.log('LIVE ' + sub.name + ': FAIL — ' + String(e.message || e) + ' (this VM only; the PC fetches at runtime)');
      }
    }
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (failures.length ? ' — ' + failures.join(', ') : ''));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('SUITE CRASH: ' + (e && e.stack || e)); process.exit(1); });
