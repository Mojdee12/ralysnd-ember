'use strict';
/* BUILD 2063 (W-D: config/DNS/core pin) — regression locks.
 * C-5 field carries (parse -> build config -> field present, and
 * share-link round-trip), C-4 KCP mkcp-legacy shape, C-3 DNS
 * opt-in structure (default OFF), C-1 AsIs, C-2 8.8.8.8 literal +
 * migration heuristic, K-1 flat settings + core pin literals,
 * K-2 through-TUN proof wiring (source-level; live bridge is a
 * real-PC check). Run: node electron/tools/build2063-wd-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function throws(fn, re) { try { fn(); return false; } catch (e) { return re.test(String(e && e.message || e)); } }
const src = fs.readFileSync(path.join(ROOT, 'renderer', 'profiles.js'), 'utf8');
const sandbox = { console, URL, URLSearchParams, TextDecoder, TextEncoder,
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  btoa: (s) => Buffer.from(s, 'binary').toString('base64') };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'profiles.js' });
const P = sandbox.EmberProfiles;
const out = (link, opts) => P.buildXrayConfig(P.parseLink(link), opts || {}).outbounds
  .find(o => o.tag === 'proxy');
const UUID = '11111111-2222-3333-4444-555555555555';
const enc = encodeURIComponent;

/* C-5 transports */
let o = out(`vless://${UUID}@h.example.net:443?security=tls&type=httpupgrade&host=cdn.example.net&path=%2Fup&sni=h.example.net#x`);
check('C-5 httpupgrade settings', eq(o.streamSettings.httpupgradeSettings, { path: '/up', host: 'cdn.example.net' }));
o = out(`vless://${UUID}@h.example.net:443?security=tls&type=http&host=a.example.net,b.example.net&path=%2Fh2#x`);
check('C-5 h2 settings (host list)', o.streamSettings.network === 'h2' &&
  eq(o.streamSettings.httpSettings, { host: ['a.example.net', 'b.example.net'], path: '/h2' }));
const extra = { xmux: { maxConcurrency: 4 } };
o = out(`vless://${UUID}@h.example.net:443?security=tls&type=xhttp&host=cdn.example.net&path=%2Fx&mode=packet-up&extra=${enc(JSON.stringify(extra))}#x`);
check('C-5 xhttp mode+extra', o.streamSettings.xhttpSettings.mode === 'packet-up' &&
  eq(o.streamSettings.xhttpSettings.extra, extra));
o = out(`vless://${UUID}@h.example.net:443?security=tls&type=grpc&serviceName=svc&mode=multi&authority=auth.example.net#x`);
check('C-5 grpc authority/multiMode', o.streamSettings.grpcSettings.authority === 'auth.example.net' &&
  o.streamSettings.grpcSettings.multiMode === true && o.streamSettings.grpcSettings.serviceName === 'svc');
o = out(`vless://${UUID}@h.example.net:443?security=tls&type=tcp&headerType=http&host=front.example.net&path=%2Fget#x`);
check('C-5 tcp http header request host/path',
  o.streamSettings.tcpSettings.header.request.headers.Host[0] === 'front.example.net' &&
  o.streamSettings.tcpSettings.header.request.path[0] === '/get');

/* C-5 TLS/security fields */
const pin = 'ab'.repeat(32);
o = out(`vless://${UUID}@h.example.net:443?security=tls&type=ws&path=%2Fws&ech=ECHLIST&vcn=verify.example.net&pcs=${pin}&cs=TLS_AES_128_GCM_SHA256&cp=X25519&esr=1&dialMode=ForceIPv4&tut=5000#x`);
const tls = o.streamSettings.tlsSettings;
check('C-5 ECH/vcn/pcs/cs/cp/esr', tls.echConfigList === 'ECHLIST' &&
  tls.verifyPeerCertByName === 'verify.example.net' && tls.pinnedPeerCertSha256 === pin &&
  tls.cipherSuites === 'TLS_AES_128_GCM_SHA256' && eq(tls.curvePreferences, ['X25519']) &&
  tls.enableSessionResumption === true);
check('C-5 dialMode+tut sockopt', o.streamSettings.sockopt.dialMode === 'ForceIPv4' &&
  o.streamSettings.sockopt.tcpUserTimeout === 5000);
o = out(`vless://${UUID}@h.example.net:443?security=reality&type=tcp&pbk=PK&sid=SID&pqv=MLDSA#x`);
check('C-5 mldsa65Verify', o.streamSettings.realitySettings.mldsa65Verify === 'MLDSA');
const fm = { tcp: [{ type: 'fragment', settings: { packets: 'tlshello', lengths: '100', delays: '10' } }] };
o = out(`trojan://pw@h.example.net:443?security=tls&type=tcp&fm=${enc(JSON.stringify(fm))}#x`);
check('C-5 per-profile finalmask', eq(o.streamSettings.finalmask, fm));
check('C-5 invalid fm fails loudly', throws(() =>
  out(`trojan://pw@h.example.net:443?security=tls&fm=notjson#x`), /finalMask/));
const echOut = { tag: 'ech-out', protocol: 'freedom' };
const cfgEch = P.buildXrayConfig(P.parseLink(
  `vless://${UUID}@h.example.net:443?security=tls&ech=LIST&echOutbound=${enc(JSON.stringify(echOut))}#x`), {});
check('C-5 echOutbound dialerProxy + appended',
  cfgEch.outbounds[0].streamSettings.tlsSettings.echSockopt.dialerProxy === 'ech-out' &&
  cfgEch.outbounds[cfgEch.outbounds.length - 1].tag === 'ech-out');
check('C-5 echOutbound without ech fails', throws(() =>
  out(`vless://${UUID}@h.example.net:443?security=tls&echOutbound=${enc(JSON.stringify(echOut))}#x`),
  /echConfigList/));

/* C-4 KCP */
o = out(`vless://${UUID}@h.example.net:443?type=kcp&headerType=srtp&seed=myseed&mtu=1200&tti=40#x`);
check('C-4 kcp mkcp-legacy seed+header, no old fields',
  eq(o.streamSettings.finalmask.udp, [
    { type: 'mkcp-legacy', settings: { value: 'myseed' } },
    { type: 'mkcp-legacy', settings: { header: 'srtp' } }]) &&
  !('seed' in o.streamSettings.kcpSettings) && !('header' in o.streamSettings.kcpSettings) &&
  o.streamSettings.kcpSettings.mtu === 1200 && o.streamSettings.kcpSettings.tti === 40 &&
  o.streamSettings.kcpSettings.readBufferSize === 1);
o = out(`vless://${UUID}@h.example.net:443?type=kcp&headerType=wechat-video#x`);
check('C-4 kcp wechat-video->wechat, empty seed mask',
  eq(o.streamSettings.finalmask.udp, [{ type: 'mkcp-legacy' },
    { type: 'mkcp-legacy', settings: { header: 'wechat' } }]));

/* C-5 SS stream + socks/http/wg/masque */
const ssUi = Buffer.from('aes-256-gcm:pw').toString('base64');
o = out(`ss://${ssUi}@h.example.net:8388?security=tls&type=ws&host=cdn.example.net&path=%2Fss&sni=h.example.net#x`);
check('C-5 ss streamSettings ws+tls', o.protocol === 'shadowsocks' &&
  o.streamSettings.wsSettings.path === '/ss' && o.streamSettings.security === 'tls' &&
  o.settings.method === 'aes-256-gcm' && !('servers' in o.settings));
o = out(`ss://${ssUi}@h.example.net:8388?plugin=${enc('obfs-local;obfs=http;obfs-host=front.example.net;path=/obfs')}#x`);
check('C-5 ss obfs=http -> tcp http header',
  o.streamSettings.tcpSettings.header.request.headers.Host[0] === 'front.example.net');
o = out('socks://user:pass@h.example.net:1080#x');
check('C-5 socks:// parser+flat', o.protocol === 'socks' && o.settings.user === 'user' &&
  o.settings.pass === 'pass' && o.settings.address === 'h.example.net');
o = out('socks://' + Buffer.from('u2:p2').toString('base64') + '@h.example.net:1080#x');
check('C-5 socks base64 userinfo', o.settings.user === 'u2' && o.settings.pass === 'p2');
o = out('http://user:pass@h.example.net:8080#x');
check('C-5 http outbound', o.protocol === 'http' && o.settings.port === 8080 && o.settings.user === 'user');
o = out('wireguard://SECRETKEY@h.example.net:51820?publickey=PUBKEY&address=172.16.0.2/32&mtu=1280&reserved=1,2,3&dns=1.1.1.1,not-an-ip#x');
check('C-5 wireguard outbound', o.protocol === 'wireguard' && o.settings.secretKey === 'SECRETKEY' &&
  o.settings.peers[0].publicKey === 'PUBKEY' && o.settings.peers[0].endpoint === 'h.example.net:51820' &&
  o.settings.mtu === 1280 && eq(o.settings.reserved, [1, 2, 3]) &&
  eq(o.settings.remoteDNS, ['1.1.1.1']));
o = out('masque://SECRET@h.example.net:443?publickey=PUB&address=172.16.0.2/32&alpn=h3&sni=h.example.net#x');
check('C-5 masque outbound', o.protocol === 'masque' && o.streamSettings.network === 'masque' &&
  o.streamSettings.masqueSettings.warp.privateKey === 'SECRET' &&
  o.streamSettings.tlsSettings.alpn[0] === 'h3');

/* K-1 flat settings everywhere */
for (const [name, link] of [
  ['vless', `vless://${UUID}@h.example.net:443#x`],
  ['trojan', 'trojan://pw@h.example.net:443#x'],
  ['ss', `ss://${ssUi}@h.example.net:8388#x`],
  ['socks', 'socks://h.example.net:1080#x']]) {
  const oo = out(link);
  check('K-1 flat settings ' + name, oo.settings.address === 'h.example.net' &&
    !('vnext' in oo.settings) && !('servers' in oo.settings));
}
check('K-1 allowInsecure=true fails loudly (removed in core)', throws(() =>
  out(`vless://${UUID}@h.example.net:443?security=tls&allowInsecure=1#x`), /allowInsecure/));
o = out(`vless://${UUID}@h.example.net:443?security=tls&allowInsecure=1&pcs=${pin}#x`);
check('K-1 allowInsecure with pin -> off (PattNG rule)', o.streamSettings.tlsSettings.allowInsecure === false);

/* Share round-trips */
for (const [name, link] of [
  ['vless-xhttp', `vless://${UUID}@h.example.net:443?security=tls&type=xhttp&host=cdn.example.net&path=%2Fx&mode=stream-up&extra=${enc(JSON.stringify(extra))}&dialMode=ForceIPv4#x`],
  ['vless-grpc', `vless://${UUID}@h.example.net:443?security=tls&type=grpc&serviceName=svc&mode=multi&authority=auth.example.net#x`],
  ['socks', 'socks://user:pass@h.example.net:1080#x'],
  ['http', 'http://user:pass@h.example.net:8080#x'],
  ['wireguard', 'wireguard://SECRETKEY@h.example.net:51820?publickey=PUBKEY&address=172.16.0.2/32&reserved=1,2,3#x'],
  ['masque', 'masque://SECRET@h.example.net:443?publickey=PUB&address=172.16.0.2/32&alpn=h2#x'],
  ['ss-ws', `ss://${ssUi}@h.example.net:8388?security=tls&type=ws&host=cdn.example.net&path=%2Fss#x`]]) {
  const p1 = P.parseLink(link);
  const p2 = P.parseLink(P.buildShareLink(p1));
  check('round-trip ' + name, p2.protocol === p1.protocol && p2.address === p1.address &&
    p2.port === p1.port &&
    JSON.stringify(out(P.buildShareLink(p1)).streamSettings || {}) ===
    JSON.stringify(out(link).streamSettings || {}));
}

/* parseConfigJson flat + legacy + readback */
const flatCfg = JSON.stringify({ outbounds: [{ protocol: 'vless', tag: 'proxy',
  settings: { address: 'h.example.net', port: 443, id: UUID, encryption: 'none' },
  streamSettings: { network: 'kcp', kcpSettings: { mtu: 1350 },
    finalmask: { udp: [{ type: 'mkcp-legacy', settings: { value: 'seed1' } }] },
    sockopt: { dialMode: 'ForceIPv4' } } }] });
const pf = P.parseConfigJson(flatCfg);
/* BUILD 2064 (M-1): verbatim — flat settings, kcp seed and
 * dialMode survive in the built config as written. */
check('parseConfigJson flat config verbatim', pf.protocol === 'custom' &&
  JSON.stringify(P.buildCustomXrayConfig(pf, { socksPort: 10808 }).config.outbounds[0]) ===
  JSON.stringify(JSON.parse(flatCfg).outbounds[0]));
const legacyCfg = JSON.stringify({ outbounds: [{ protocol: 'trojan', tag: 'proxy',
  settings: { servers: [{ address: 'h.example.net', port: 443, password: 'pw' }] },
  streamSettings: { network: 'tcp', security: 'tls', tlsSettings: { serverName: 'h.example.net' } } }] });
check('parseConfigJson legacy nested config verbatim', P.parseConfigJson(legacyCfg).protocol === 'custom' && P.parseConfigJson(legacyCfg).configText === legacyCfg);

/* C-1/C-2 defaults */
const cfgDef = P.buildXrayConfig(P.parseLink(`vless://${UUID}@h.example.net:443#x`), {});
check('C-1 domainStrategy default AsIs', cfgDef.routing.domainStrategy === 'AsIs');
check('C-2 DNS default 8.8.8.8 literal', eq(cfgDef.dns.servers, ['https://8.8.8.8/dns-query']));
check('C-3 default OFF: no dns-out/tag/disableFallback/pins',
  !cfgDef.outbounds.some(x => x.tag === 'dns-out') && !('tag' in cfgDef.dns) &&
  !('disableFallbackIfMatch' in cfgDef.dns) && !cfgDef.dns.hosts);

/* C-3 opt-in structure */
const cfgSplit = P.buildXrayConfig(P.parseLink(`vless://${UUID}@h.example.net:443#x`),
  { dnsSplit: true, routingPreset: 'bypass-iran', localDns: '8.8.8.8' });
check('C-3 split domestic server object', eq(cfgSplit.dns.servers[0],
  { address: '8.8.8.8', domains: ['domain:ir', 'geosite:category-ir'], skipFallback: true, tag: 'domestic-dns' }));
check('C-3 split tag+disableFallbackIfMatch+pins',
  cfgSplit.dns.tag === 'dns' && cfgSplit.dns.disableFallbackIfMatch === true &&
  eq(cfgSplit.dns.hosts['dns.google'], P.DOH_HOST_PINS['dns.google']));
check('C-3 dns routing rules + hijack + dns-out + policy12',
  cfgSplit.routing.rules.some(r => eq(r.inboundTag, ['domestic-dns']) && r.outboundTag === 'direct') &&
  cfgSplit.routing.rules.some(r => eq(r.inboundTag, ['dns']) && r.outboundTag === 'proxy') &&
  cfgSplit.routing.rules.some(r => r.port === '53' && r.outboundTag === 'dns-out') &&
  cfgSplit.outbounds.some(x => x.protocol === 'dns' && x.tag === 'dns-out' && x.settings.userLevel === 12) &&
  cfgSplit.policy.levels['12'].connIdle === 12);
const cfgHijack = P.buildXrayConfig(P.parseLink(`vless://${UUID}@h.example.net:443#x`),
  { dnsHijack53: true, trafficAccounting: false });
check('C-3 hijack alone (no split, no accounting)',
  cfgHijack.outbounds.some(x => x.tag === 'dns-out') &&
  !cfgHijack.dns.servers.some(x => typeof x === 'object') &&
  cfgHijack.policy.levels['12'].connIdle === 12 && !cfgHijack.stats);

/* Source-level locks: defaults, migration, pin, K-2 */
const appSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const ctrlSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'controllers.js'), 'utf8');
const ps1 = fs.readFileSync(path.join(ROOT, '..', 'scripts', 'fetch-windows-sidecars.ps1'), 'utf8');
check('C-2 app/main defaults 8.8.8.8, no dns.google default',
  appSrc.includes("remoteDns: 'https://8.8.8.8/dns-query'") &&
  mainSrc.includes("remoteDns: 'https://8.8.8.8/dns-query'") &&
  !appSrc.includes("remoteDns: 'https://dns.google"));
check('C-1 app/main domainStrategy AsIs',
  appSrc.includes("domainStrategy: 'AsIs'") && mainSrc.includes("domainStrategy: 'AsIs'"));
check('C-2 migration guarded by dnsPreset google/absent',
  mainSrc.includes("stateCache.settings.remoteDns === 'https://dns.google/dns-query'") &&
  mainSrc.includes("stateCache.settings.dnsPreset === 'google'"));
check('K-1 pin v26.12.8 commit+hashes in ps1',
  ps1.includes('6de03d0cd7fd487ba9744d0e6cb8ead686a0e7ca') &&
  ps1.includes('eb299e4237c393d7a643de088d120b4ed6fd0c1341889403399207b1977b552e') &&
  ps1.includes('c0d2d605b91e4b1ce0c88416303e8725e7bc36caf7309ca23a5ab8ced4e5f639') &&
  !ps1.includes('archive/12fd84e.zip'));
check('K-2 tunProof wired after waitTunUp + exported',
  ctrlSrc.includes('fetchThroughTunProof') && ctrlSrc.includes('opts.tunProof') &&
  appSrc.includes('tunProof:'));
check('C-3 settings default OFF in app+main',
  appSrc.includes('dnsSplit: false, dnsHijack53: false') &&
  mainSrc.includes('dnsSplit: false, dnsHijack53: false'));


/* ---------- BUILD 2063 fix round locks (H-R6/M-R6/labels) ---------- */
{
  const ctrl = fs.readFileSync(path.join(ROOT, 'renderer', 'controllers.js'), 'utf8');
  check('H-R6 TUN proof compares exit IPs + shell-direct replacement',
    ctrl.includes('tunProofVerdict') && ctrl.includes('systemIp === o.socksIp') &&
    ctrl.includes("via: 'socks+bridge'") && appSrc.includes('perAppShellDirect()'));
  const tpl2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'renderer', 'templates.json'), 'utf8'));
  check('M-R6 DNS split/hijack toggles exist in Settings (default OFF) + bound',
    tpl2.settings.includes('DNS split (domestic / remote)') &&
    tpl2.settings.includes('Hijack port 53 DNS') &&
    appSrc.includes("return { key: 'dnsSplit' }") &&
    appSrc.includes("return { key: 'dnsHijack53' }") &&
    appSrc.includes('dnsSplit: false, dnsHijack53: false'));
  check('matrix labels: V2Ray eyebrow v26.12.8, Guardian relay baked',
    tpl2.v2ray.includes('v26.12.8') && !tpl2.v2ray.includes('v26.11.9') &&
    tpl2.mozilla.includes('Guardian relay') && !tpl2.mozilla.includes('451 relay'));
}

console.log(`\nbuild2063-wd: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
