'use strict';
/* BUILD 2063 (W-C: F-1 routing-rules editor, F-2 profile
 * editor/manual add, F-3 share/QR UI) — regression locks.
 * Run: node electron/tools/build2063-wc-stub-test.cjs */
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
const sandbox = { console, URL, URLSearchParams, TextDecoder, TextEncoder,
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  btoa: s => Buffer.from(s, 'binary').toString('base64') };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'profiles.js'), 'utf8'), sandbox, { filename: 'profiles.js' });
const P = sandbox.EmberProfiles;
const appSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'app.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const qrSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'qr.js'), 'utf8');
const httpApiSrc = fs.readFileSync(path.join(ROOT, 'host', 'http-api.js'), 'utf8');
const UUID = '11111111-2222-3333-4444-555555555555';
const prof = P.parseLink(`vless://${UUID}@de1.example.net:443?security=tls&sni=de1.example.net#x`);

/* ---- F-1: defaults byte-identical ---- */
const baseCfg = JSON.stringify(P.buildXrayConfig(prof, {}));
check('F-1 default config identical with no/empty/disabled rules',
  baseCfg === JSON.stringify(P.buildXrayConfig(prof, { customRules: [] })) &&
  baseCfg === JSON.stringify(P.buildXrayConfig(prof, { customRules: [
    { name: 'off', enabled: false, domain: ['example.com'], outboundTag: 'block' }] })));
const hy = P.parseLink('hysteria2://pw@h.example.net:443?sni=h.example.net#x');
check('F-1 sing-box default identical with no rules',
  JSON.stringify(P.buildSingboxConfig(hy, {})) ===
  JSON.stringify(P.buildSingboxConfig(hy, { customRules: [] })) &&
  !('rules' in P.buildSingboxConfig(hy, {}).route));
check('F-1 settings default customRules [] in app + main',
  /customRules: \[\]/.test(appSrc) && /customRules: \[\]/.test(mainSrc));

/* ---- F-1: compile shape + order ---- */
const rules = [
  { id: 'r1', name: 'Ads', enabled: true, domain: ['ads.example.com', 'geosite:category-ads-all'], outboundTag: 'block' },
  { id: 'r2', name: 'Iran direct', enabled: true, domain: ['domain:ir'], ip: ['geoip:ir', '10.0.0.0/8'], outboundTag: 'direct' },
  { id: 'r3', name: 'Bal', enabled: true, port: '8443', network: ['tcp'], protocol: ['tls'], inboundTag: ['socks-in'], balancerTag: 'pool-1' },
];
const cfg = P.buildXrayConfig(prof, { customRules: rules, routingPreset: 'bypass-iran' });
const rr = cfg.routing.rules;
check('F-1 order metrics -> user rules -> preset',
  rr[0].outboundTag === 'metrics' && rr[1].outboundTag === 'block' &&
  rr[2].outboundTag === 'direct' && rr[3].balancerTag === 'pool-1' &&
  rr[rr.length - 1].outboundTag === 'proxy' && rr[4].ip.includes('geoip:private'));
check('F-1 bare domain compiles to domain: suffix, geosite verbatim',
  eq(rr[1].domain, ['domain:ads.example.com', 'geosite:category-ads-all']));
check('F-1 balancer emitted with single-outbound selector',
  eq(cfg.routing.balancers, [{ tag: 'pool-1', selector: ['proxy'], strategy: { type: 'random' } }]));
const cfgDns = P.buildXrayConfig(prof, { customRules: rules, dnsSplit: true });
const dnsAt = cfgDns.routing.rules.findIndex(r => (r.inboundTag || []).includes('dns'));
const userAt = cfgDns.routing.rules.findIndex(r => r.outboundTag === 'block');
check('F-1 DNS-module rules stay ahead of user rules (no DNS hijack)', dnsAt >= 0 && userAt > dnsAt);
check('F-1 raw 2060 field rule still compiles verbatim',
  P.buildXrayConfig(prof, { customRules: [{ type: 'field', domain: ['geosite:category-ads-all'], outboundTag: 'block' }] })
    .routing.rules[1].domain[0] === 'geosite:category-ads-all');
check('F-1 validateRoutingRules normalizes (bare domain, port spec)',
  eq(P.validateRoutingRules([{ name: 'x', domain: 'example.com', port: '443, 1000-2000', outboundTag: 'direct' }])[0].domain, ['domain:example.com']));

/* ---- F-1: validation rejects, named ---- */
const bad = [
  [{ name: 'x', enabled: true, outboundTag: 'block' }, /no matcher/],
  [{ name: 'x', enabled: true, domain: ['bad domain!'], outboundTag: 'block' }, /bad domain/],
  [{ name: 'x', enabled: true, domain: ['regexp:['], outboundTag: 'block' }, /does not compile/],
  [{ name: 'x', enabled: true, ip: ['999.1.1.1'], outboundTag: 'direct' }, /bad IP/],
  [{ name: 'x', enabled: true, ip: ['10.0.0.0/33'], outboundTag: 'direct' }, /CIDR/],
  [{ name: 'x', enabled: true, port: '70000', outboundTag: 'direct' }, /outside 1-65535/],
  [{ name: 'x', enabled: true, port: '2000-1000', outboundTag: 'direct' }, /reversed|outside/],
  [{ name: 'x', enabled: true, port: '1-65535', outboundTag: 'direct' }, /catch-all/],
  [{ name: 'x', enabled: true, ip: ['0.0.0.0/0', '::/0'], outboundTag: 'direct' }, /catch-all/],
  [{ name: 'x', enabled: true, network: ['tcp', 'udp'], outboundTag: 'direct' }, /catch-all/],
  [{ name: 'x', enabled: true, inboundTag: ['socks-in'], outboundTag: 'direct' }, /catch-all/],
  [{ name: 'x', enabled: true, inboundTag: ['metrics'], domain: ['a.com'], outboundTag: 'direct' }, /unknown inbound/],
  [{ name: 'x', enabled: true, domain: ['a.com'], outboundTag: 'nope' }, /unknown outboundTag/],
  [{ name: 'x', enabled: true, domain: ['a.com'] }, /no outboundTag/],
  [{ name: 'x', enabled: true, domain: ['a.com'], outboundTag: 'direct', balancerTag: 'p' }, /both/],
  [{ name: 'x', enabled: true, protocol: ['smtp'], outboundTag: 'block' }, /bad protocol/],
  [{ type: 'field' }, /outboundTag/],
  [{ type: 'field', domain: ['a.com'], outboundTag: 'direct', balancerTag: 'p' }, /both/],
];
bad.forEach(([rule, re], i) =>
  check('F-1 invalid rule ' + (i + 1) + ' rejected named', throws(() => P.compileRoutingRules([rule]), re)));
check('F-1 disabled invalid rule does not break connect compile',
  P.compileRoutingRules([{ name: 'x', enabled: false, domain: ['bad domain!'], outboundTag: 'block' }]).rules.length === 0);

/* ---- F-1: sing-box translation ---- */
const sbCfg = P.buildSingboxConfig(hy, { customRules: [
  { name: 'd', enabled: true, domain: ['example.com', 'full:exact.example.com', 'keyword:ads', 'regexp:^x'],
    ip: ['10.0.0.0/8', '1.2.3.4', '2001:db8::1'], port: '443,1000-2000',
    network: ['tcp'], protocol: ['tls'], outboundTag: 'direct' },
  { name: 'b', enabled: true, domain: ['blocked.example.com'], outboundTag: 'block' },
] });
check('F-1 sing-box sniff first, translated matchers, direct outbound added',
  sbCfg.route.rules[0].action === 'sniff' &&
  eq(sbCfg.route.rules[1].domain_suffix, ['example.com']) &&
  eq(sbCfg.route.rules[1].domain, ['exact.example.com']) &&
  eq(sbCfg.route.rules[1].ip_cidr, ['10.0.0.0/8', '1.2.3.4/32', '2001:db8::1/128']) &&
  eq(sbCfg.route.rules[1].port, [443]) && eq(sbCfg.route.rules[1].port_range, ['1000:2000']) &&
  sbCfg.route.rules[1].outbound === 'direct' &&
  sbCfg.outbounds.some(o => o.type === 'direct' && o.tag === 'direct'));
check('F-1 sing-box block = reject action', sbCfg.route.rules[2].action === 'reject' && !sbCfg.route.rules[2].outbound);
for (const [name, rule, re] of [
  ['geosite', { enabled: true, domain: ['geosite:cn'], outboundTag: 'direct' }, /geosite:cn.*sing-box/],
  ['geoip', { enabled: true, ip: ['geoip:ir'], outboundTag: 'direct' }, /geoip:ir.*sing-box/],
  ['balancer', { enabled: true, domain: ['a.com'], balancerTag: 'mypool' }, /balancer.*sing-box/],
  ['bittorrent', { enabled: true, protocol: ['bittorrent'], outboundTag: 'block' }, /bittorrent.*sing-box/],
]) {
  check('F-1 sing-box ' + name + ' fails by name, never dropped',
    throws(() => P.buildSingboxConfig(hy, { customRules: [rule] }), re));
}

/* ---- F-1: UI + connect wiring pins ---- */
check('F-1 editor UI exists, no not-yet copy',
  appSrc.includes('injectRoutingRulesRow') && appSrc.includes('renderRoutingPanel') &&
  !appSrc.includes('No custom-rules editor') && !appSrc.includes('No rules editor on Windows yet'));
check('F-1 both connect sites carry customRules via shared opts',
  (appSrc.match(/const connectOpts = xrayConnectOpts\(/g) || []).length === 2 && (appSrc.match(/EP\.buildXrayConfig\(p, connectOpts\)/g) || []).length === 2 &&
  (appSrc.match(/EP\.buildSingboxConfig\(p, singboxConnectOpts\(/g) || []).length === 2 &&
  /customRules: customRulesList\(\)/.test(appSrc));

/* ---- F-2: editor schema covers every parser field ---- */
const ssUi = Buffer.from('aes-256-gcm:pw').toString('base64');
const vmessLink = 'vmess://' + Buffer.from(JSON.stringify({ v: '2', ps: 'x', add: 'h.example.net',
  port: '443', id: UUID, aid: '0', scy: 'auto', net: 'ws', type: 'none', host: 'cdn.example.net',
  path: '/ws', tls: 'tls', sni: 'h.example.net' })).toString('base64');
const LINKS = {
  vless: `vless://${UUID}@h.example.net:443?security=reality&type=grpc&serviceName=svc&mode=multi&authority=a.example.net&pbk=PK&sid=01&spx=%2Fsp&fp=chrome&flow=xtls-rprx-vision&sni=h.example.net#x`,
  vmess: vmessLink,
  trojan: 'trojan://pw@h.example.net:443?security=tls&type=ws&host=cdn.example.net&path=%2Fws&sni=h.example.net#x',
  ss: `ss://${ssUi}@h.example.net:8388?security=tls&type=ws&host=cdn.example.net&path=%2Fss&sni=h.example.net#x`,
  socks: 'socks://user:pass@h.example.net:1080#x',
  http: 'http://user:pass@h.example.net:8080#x',
  wireguard: 'wireguard://SECRETKEY@h.example.net:51820?publickey=PUBKEY&presharedkey=PSK&address=172.16.0.2/32&mtu=1280&reserved=1,2,3&dns=1.1.1.1#x',
  masque: 'masque://SECRET@h.example.net:443?publickey=PUB&address=172.16.0.2/32&alpn=h3&sni=h.example.net#x',
  hysteria2: 'hysteria2://pw@h.example.net:443?sni=h.example.net&obfs=salamander&obfs-password=op&mport=20000-30000&up=10&down=20#x',
  tuic: `tuic://${UUID}:pw@h.example.net:443?sni=h.example.net&congestion_control=bbr&udp_relay_mode=native#x`,
  naive: 'naive+https://user:pass@h.example.net:443#x',
  snell: 'snell://psk@h.example.net:443?version=4&obfs=http&obfs-host=front.example.net#x',
  anytls: 'anytls://pw@h.example.net:443?sni=h.example.net#x',
};
for (const [proto, link] of Object.entries(LINKS)) {
  const p = P.parseLink(link);
  const keys = new Set(P.profileEditorFields(proto).map(f => f.key));
  const missing = Object.keys(p.params || {}).filter(k => k !== 'shadowTls' && !keys.has(k));
  check('F-2 editor covers ' + proto + ' parser fields', missing.length === 0, 'missing ' + missing.join(','));
  const vals = P.profileEditorValues(p);
  vals.address = 'edited.example.net';
  const edited = P.applyProfileEdits(p, vals);
  check('F-2 edit round-trip ' + proto + ' (address + link + engine)',
    edited.address === 'edited.example.net' &&
    P.parseLink(edited.link).address === 'edited.example.net' &&
    edited.id === p.id && edited.engine === p.engine);
}
/* C-5 stream fields are in the schema too */
const streamKeys = new Set(P.profileEditorFields('vless').map(f => f.key));
check('F-2 C-5 fields in schema (xhttpExtra/finalMask/ech/pcs/vcn/dialMode/tut/mldsa)',
  ['xhttpExtra', 'xhttpMode', 'finalMask', 'echConfigList', 'echOutbound',
   'pinnedPeerCertSha256', 'verifyPeerCertByName', 'dialMode', 'tcpUserTimeout',
   'mldsa65Verify', 'cipherSuites', 'curvePreferences', 'authority', 'mode']
    .every(k => streamKeys.has(k)));

/* ---- F-2: manual add per protocol ---- */
const REQUIRED = { vless: { uuid: UUID }, vmess: { uuid: UUID }, trojan: { password: 'pw' },
  ss: { password: 'pw' }, socks: {}, http: {}, wireguard: { secretKey: 'SK', publicKey: 'PK' },
  masque: {}, hysteria: { upMbps: 10, downMbps: 50 }, hysteria2: { password: 'pw' }, tuic: { uuid: UUID }, // BUILD 2064 (L-3): hysteria v1 manual add; sing-box requires up/down
  naive: { username: 'u', password: 'pw' }, snell: { psk: 'psk' }, anytls: { password: 'pw' } };
for (const proto of P.PROFILE_PROTOCOLS) {
  const vals = P.profileEditorValues(P.blankProfile(proto));
  Object.assign(vals, { name: 'Manual ' + proto, address: 'm.example.net' }, REQUIRED[proto]);
  const made = P.applyProfileEdits(null, vals);
  check('F-2 manual add ' + proto + ' validates + share link parses',
    made.protocol === proto && P.parseLink(made.link).protocol === proto);
}

/* ---- F-2: validation + vault + preservation ---- */
check('F-2 save rejects missing address/uuid/port named',
  throws(() => { const v = P.profileEditorValues(P.blankProfile('vless')); P.applyProfileEdits(null, v); }, /address/) &&
  throws(() => { const v = P.profileEditorValues(P.blankProfile('vless'));
    v.address = 'h.example.net'; P.applyProfileEdits(null, v); }, /uuid/i) &&
  throws(() => { const v = P.profileEditorValues(P.blankProfile('trojan'));
    Object.assign(v, { address: 'h.example.net', password: 'pw', port: 70000 }); P.applyProfileEdits(null, v); }, /port/));
check('F-2 save rejects bad JSON field named',
  throws(() => { const v = P.profileEditorValues(prof); v.finalMask = 'notjson'; P.applyProfileEdits(prof, v); }, /FinalMask/));
let secretEcho = '';
try {
  const v = P.profileEditorValues(P.blankProfile('trojan'));
  Object.assign(v, { address: '', password: 'TOPSECRETVALUE' });
  P.applyProfileEdits(null, v);
} catch (e) { secretEcho = String(e.message || e); }
check('F-2 validation error never echoes the credential', !secretEcho.includes('TOPSECRETVALUE'));
const withUnknown = P.parseLink(LINKS.trojan);
withUnknown.params.futureField = 'keepme';
withUnknown.subId = 'sub-1'; withUnknown.upBytes = 123;
const keptVals = P.profileEditorValues(withUnknown);
keptVals.name = 'Renamed In Editor';
const kept = P.applyProfileEdits(withUnknown, keptVals);
check('F-2 unknown params + bookkeeping preserved on edit',
  kept.params.futureField === 'keepme' && kept.subId === 'sub-1' && kept.upBytes === 123);
const manual = (() => {
  const v = P.profileEditorValues(P.blankProfile('trojan'));
  Object.assign(v, { name: 'M', address: 'm.example.net', password: 'vaultpw' });
  return P.applyProfileEdits(null, v);
})();
const split = P.splitProfileSecrets(manual);
check('F-2 edited credentials vault-split, never plaintext in pub',
  !JSON.stringify(split.pub).includes('vaultpw') &&
  P.mergeProfileSecrets(split.pub, split.secrets).params.password === 'vaultpw');
check('F-2 editor UI reachable (kebab Edit + Import Add manually), rename kept',
  appSrc.includes("label: 'Edit…'") && appSrc.includes("label: 'Add manually…'") &&
  appSrc.includes("label: 'Rename'") && appSrc.includes('openProfileEditor'));
check('F-2 editor masks secrets, autocomplete off, sub-overwrite warned',
  appSrc.includes('Show secrets') && appSrc.includes('autocomplete="off"') &&
  appSrc.includes('next subscription update overwrites'));

/* ---- F-3: share + QR ---- */
check('F-3 share/QR reachable from profile menu',
  appSrc.includes("'Copy config JSON' : 'Copy share link'") && appSrc.includes("label: 'Show QR code'") &&
  appSrc.includes('copyProfileLink') && appSrc.includes('encodeToCanvas'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
check('F-3 qrcode-generator pinned + shipped in files',
  pkg.dependencies['qrcode-generator'] === '1.4.4' &&
  pkg.build.files.includes('node_modules/qrcode-generator/qrcode.js') &&
  qrSrc.includes('../node_modules/qrcode-generator/qrcode.js'));
const qrcode = require(path.join(ROOT, 'node_modules', 'qrcode-generator'));
const jsQR = require(path.join(ROOT, 'node_modules', 'jsqr'));
qrcode.stringToBytes = s => Array.from(new TextEncoder().encode(String(s)));
function qrRoundTrip(text) {
  for (const ecc of ['M', 'L']) {
    try {
      const qr = qrcode(0, ecc);
      qr.addData(text, 'Byte'); qr.make();
      const n = qr.getModuleCount(), scale = 4, qz = 4, size = (n + qz * 2) * scale;
      const data = new Uint8ClampedArray(size * size * 4).fill(255);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) {
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
          const i = (((y + qz) * scale + dy) * size + (x + qz) * scale + dx) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
      const dec = jsQR(data, size, size);
      return dec && dec.data === text;
    } catch (e) { /* try L */ }
  }
  return false;
}
const shareLink = P.buildShareLink(prof);
check('F-3 QR encodes the real share link (jsQR decode round-trip)', qrRoundTrip(shareLink));
const longLink = P.buildShareLink(P.parseLink(
  `vless://${UUID}@very-long-hostname.example.net:443?security=reality&type=xhttp&host=cdn.example.net&path=%2Fsome%2Flong%2Fpath&mode=packet-up&pbk=${'A'.repeat(43)}&sid=0123456789abcdef&spx=%2Fspider&fp=chrome&sni=very-long-hostname.example.net&flow=xtls-rprx-vision#Long`));
check('F-3 QR round-trip at long-link length (' + longLink.length + ' chars)', qrRoundTrip(longLink));
check('F-3 vendored QR libs served over HTTP (exact allowlist, traversal still closed)',
  httpApiSrc.includes("'/node_modules/jsqr/dist/jsQR.js'") &&
  httpApiSrc.includes("'/node_modules/qrcode-generator/qrcode.js'") &&
  httpApiSrc.includes('!isIndex && !vendored'));
check('F-3 QR round-trip with UTF-8 name in vmess payload',
  qrRoundTrip(P.buildShareLink(P.parseLink(vmessLink))));


/* ---------- BUILD 2063 fix round locks (H-R4/H-R5/M-R4/L-R3) ---------- */
{
  const echProf = (tag) => P.parseLink(`vless://${UUID}@h.example.net:443?security=tls&sni=h.example.net&ech=ECHLIST&echOutbound=${encodeURIComponent(JSON.stringify({ tag, protocol: 'freedom' }))}#x`);
  for (const tag of ['pool-9', 'chain-hop', 'byedpi-hop', 'metrics', 'dns-out', 'ember-pool', 'direct', 'proxy2']) {
    check('H-R4 ECH tag "' + tag + '" rejected (no balancer/internal collision)',
      throws(() => P.buildXrayConfig(echProf(tag), {}), /echOutbound tag/));
  }
  const poolCfg2 = P.buildXrayConfig(prof, { pool: { profiles: [prof, prof], strategy: 'leastPing' } });
  check('H-R4 pool selector members are only pool-* proxy outbounds',
    poolCfg2.outbounds.filter(o => o.tag.startsWith('pool-')).every(o => o.protocol !== 'freedom'));
  const rawBad = [
    [{ type: 'field', attrs: {}, outboundTag: 'direct' }, /attrs/],
    [{ type: 'field', port: '1-65535', outboundTag: 'direct' }, /catch-all/],
    [{ type: 'field', network: 'tcp,udp', outboundTag: 'direct' }, /catch-all/],
    [{ type: 'field', ip: ['0.0.0.0/0', '::/0'], outboundTag: 'direct' }, /catch-all/],
    [{ type: 'field', ip: ['0.0.0.0/0'], outboundTag: 'direct' }, /catch-all/],
    [{ type: 'field', inboundTag: ['socks-in'], outboundTag: 'direct' }, /catch-all/],
    [{ type: 'field', domain: ['regexp:.*'], outboundTag: 'direct' }, /catch-all/],
    [{ type: 'field', domain: ['example.com'], outboundTag: 'metrics' }, /unknown outboundTag/],
    [{ type: 'field', domain: ['example.com'], outboundTag: 'dns-out' }, /unknown outboundTag/],
    [{ domain: ['regexp:.*'], outboundTag: 'direct' }, /catch-all/],
    [{ domain: ['keyword:a'], outboundTag: 'direct' }, /catch-all/],
    [{ port: '1-1000,1001-65535', outboundTag: 'direct' }, /catch-all/],
    [{ network: ['tcp', 'udp'], port: '1-65535', outboundTag: 'direct' }, /catch-all/],
  ];
  rawBad.forEach(([rule, re], i) => {
    check('H-R5 catch-all rule ' + (i + 1) + ' rejected', throws(() => P.compileRoutingRules([rule]), re));
  });
  check('H-R5 narrowing raw rule still compiles',
    P.compileRoutingRules([{ type: 'field', domain: ['domain:ir'], network: 'tcp', outboundTag: 'direct' }]).rules.length === 1);
  /* L-R3 allowInsecure + vcn accepted, without either refused */
  const vcnProf = P.parseLink(`vless://${UUID}@h.example.net:443?security=tls&sni=h.example.net&allowInsecure=1&vcn=verify.example.net#x`);
  check('L-R3 allowInsecure+vcn builds (error text truth)',
    !!P.buildXrayConfig(vcnProf, {}));
  const aiProf = P.parseLink(`vless://${UUID}@h.example.net:443?security=tls&sni=h.example.net&allowInsecure=1#x`);
  check('L-R3 allowInsecure alone refused naming pcs/vcn',
    throws(() => P.buildXrayConfig(aiProf, {}), /pcs.*vcn|pin \(pcs\) or verify name \(vcn\)/));
  /* M-R4 editor masking source locks */
  check('M-R4 editor masks by secret flag + secret JSON behind Show secrets',
    appSrc.includes("(f.type === 'password' || f.secret) && !showSecrets") &&
    appSrc.includes('data-pe-masked') &&
    /editorField\('headers'.*secret: true/.test(fs.readFileSync(path.join(ROOT, 'renderer', 'profiles.js'), 'utf8')) &&
    /editorField\('finalMask'.*secret: true/.test(fs.readFileSync(path.join(ROOT, 'renderer', 'profiles.js'), 'utf8')));
}

/* ---------- BUILD 2063 fix2 locks (RR-2/RR-3/RR-7) ---------- */
{
  const rr2Bad = [
    { ip: ['0.0.0.0/1', '128.0.0.0/1', '::/1', '8000::/1'], outboundTag: 'direct' },
    { ip: ['0.0.0.0/1', '128.0.0.0/1'], outboundTag: 'direct' },
    { ip: ['::/1', '8000::/1'], outboundTag: 'direct' },
    { ip: ['0.0.0.0/2', '64.0.0.0/2', '128.0.0.0/1'], outboundTag: 'direct' },
    { type: 'field', ip: ['0.0.0.0/1', '128.0.0.0/1'], outboundTag: 'direct' },
    { domain: ['regexp:.{0,}'], outboundTag: 'direct' },
    { domain: ['regexp:[^]*'], outboundTag: 'direct' },
    { domain: ['regexp:(.*)'], outboundTag: 'direct' },
    { domain: ['regexp:\\S*'], outboundTag: 'direct' },
    { domain: ['regexp:[a-z0-9.-]*'], outboundTag: 'direct' },
    { domain: ['keyword:.'], outboundTag: 'direct' },
    { protocol: ['http', 'tls', 'quic', 'bittorrent'], outboundTag: 'direct' },
  ];
  /* BUILD 2065 F5 re-pin: #7 regexp:[^]* is NOT a catch-all
   * in the core's RE2 — ']' right after '[^' is a literal
   * member, so the class is unterminated and F1's RE2
   * validator refuses it by name before the universality
   * gate (JS's empty-negated-class reading never reaches
   * the core). It must still REFUSE; the other 11 (incl.
   * #11 keyword:. — every dotted host) refuse as catch-all. */
  rr2Bad.forEach((rule, i) =>
    check('RR-2 semantic catch-all ' + (i + 1) + ' rejected',
      throws(() => P.compileRoutingRules([rule]),
        i === 6 ? /does not compile in the core's RE2/ : /catch-all/)));
  /* BUILD 2065 F5 (real hole found beside #7): [^]]+ IS
   * RE2-valid (one-or-more non-']') and matches every
   * hostname, but the RE2->JS translator passed it through
   * verbatim and JS read [^] as any-char + literal ']'s, so
   * the probe gate accepted it sole-direct. The translator
   * now escapes a class-fresh ']'. Narrow uses of a
   * leading-']' class stay accepted. */
  check('RR-2 F5 [^]]+ / ^[^]]+$ sole-direct refused as catch-all',
    throws(() => P.compileRoutingRules([{ domain: ['regexp:[^]]+'], outboundTag: 'direct' }]), /catch-all/) &&
    throws(() => P.compileRoutingRules([{ domain: ['regexp:^[^]]+$'], outboundTag: 'direct' }]), /catch-all/));
  check('RR-2 F5 narrow leading-] classes still accepted',
    P.compileRoutingRules([{ domain: ['regexp:[^]]+\\.example\\.com'], outboundTag: 'direct' }]).rules.length === 1 &&
    P.compileRoutingRules([{ domain: ['regexp:[]a]+\\.example\\.com'], outboundTag: 'direct' }]).rules.length === 1 &&
    P.compileRoutingRules([{ domain: ['regexp:[]]'], outboundTag: 'direct' }]).rules.length === 1);
  const rr2Good = [
    { ip: ['0.0.0.0/1'], outboundTag: 'direct' },
    { ip: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'], outboundTag: 'direct' },
    { ip: ['geoip:private'], outboundTag: 'direct' },
    { domain: ['regexp:^.*\\.example\\.com$'], outboundTag: 'direct' },
    { domain: ['regexp:^[a-z]+\\.example\\.(com|org)$'], outboundTag: 'block' },
    { domain: ['keyword:ads', 'domain:example.com'], outboundTag: 'block' },
    { domain: ['geosite:cn'], outboundTag: 'direct' },
    { protocol: ['bittorrent'], outboundTag: 'direct' },
    { ip: ['0.0.0.0/1', '128.0.0.0/1'], port: '443', outboundTag: 'direct' },
  ];
  rr2Good.forEach((rule, i) =>
    check('RR-2 near-miss legit rule ' + (i + 1) + ' still accepted',
      P.compileRoutingRules([rule]).rules.length === 1));
  /* RR-3 disabled raw + reserved balancer */
  check('RR-3 disabled raw rule does not compile',
    P.compileRoutingRules([{ type: 'field', enabled: false, domain: ['example.com'], outboundTag: 'direct' }]).rules.length === 0 &&
    P.compileRoutingRules([{ type: 'field', enabled: true, domain: ['example.com'], outboundTag: 'direct' }]).rules.length === 1);
  check('RR-3 balancerTag ember-pool/internal reserved (editor + raw + variants)',
    throws(() => P.compileRoutingRules([{ domain: ['example.com'], balancerTag: 'ember-pool' }]), /reserved/) &&
    throws(() => P.compileRoutingRules([{ type: 'field', domain: ['example.com'], balancerTag: 'ember-pool' }]), /reserved/) &&
    throws(() => P.compileRoutingRules([{ domain: ['example.com'], balancerTag: 'EMBER_POOL' }]), /reserved/) &&
    P.compileRoutingRules([{ domain: ['example.com'], balancerTag: 'my-pool' }]).balancers.length === 1);
  /* RR-7 ECH tag whitespace/case/separator variants */
  const echProf2 = (tag) => P.parseLink(`vless://${UUID}@h.example.net:443?security=tls&sni=h.example.net&ech=ECHLIST&echOutbound=${encodeURIComponent(JSON.stringify({ tag, protocol: 'freedom' }))}#x`);
  for (const tag of [' pool-9', 'POOL-9', 'pool_9', 'chain-hop ', 'Chain_Hop', ' Proxy-2']) {
    check('RR-7 ECH tag variant ' + JSON.stringify(tag) + ' refused',
      throws(() => P.buildXrayConfig(echProf2(tag), {}), /echOutbound tag/));
  }
}

/* ---------- BUILD 2063 fix3 locks (RR2-1/RR2-3) ---------- */
{
  /* RR2-1: realistic-FQDN probe set + geosite inverse anywhere.
   * These sole-matcher direct rules were ACCEPTED and compiled
   * into the built config before fix3. */
  const rr21Bad = [
    { domain: ['regexp:\\.[a-z]{2,}$'], outboundTag: 'direct' },
    { domain: ['regexp:^[a-z0-9-]+(\\.[a-z0-9-]+)*\\.[a-z]{2,}$'], outboundTag: 'direct' },
    { domain: ['geosite:geolocation-!cn'], outboundTag: 'direct' },
    { domain: ['geosite:geolocation-!cn@ads'], outboundTag: 'direct' },
    { type: 'field', domain: ['geosite:geolocation-!cn'], outboundTag: 'direct' },
    { type: 'field', domain: ['regexp:\\.[a-z]{2,}$'], outboundTag: 'direct' },
    { ip: ['geoip:geolocation-!cn'], outboundTag: 'direct' },
  ];
  rr21Bad.forEach((rule, i) =>
    check('RR2-1 catch-all ' + (i + 1) + ' rejected', throws(() => P.compileRoutingRules([rule]), /catch-all/)));
  check('RR2-1 built config refuses the FQDN-regexp + geosite-inverse direct rules (re-probe)',
    throws(() => P.buildXrayConfig(prof, { customRules: [rr21Bad[0]] }), /catch-all/) &&
    throws(() => P.buildXrayConfig(prof, { customRules: [rr21Bad[2]] }), /catch-all/));
  const rr21Good = [
    { domain: ['geosite:category-ads-all'], outboundTag: 'direct' },
    { domain: ['geosite:geolocation-cn'], outboundTag: 'direct' },
    { domain: ['regexp:^.*\\.example\\.com$'], outboundTag: 'direct' },
    { domain: ['domain:ir', 'domain:cn'], outboundTag: 'direct' },
  ];
  rr21Good.forEach((rule, i) =>
    check('RR2-1 near-miss legit rule ' + (i + 1) + ' still accepted',
      P.compileRoutingRules([rule]).rules.length === 1));
  /* RR2-3: two sole-matcher direct rules tiling the space. */
  const rr23Bad = [
    [{ ip: ['0.0.0.0/1'], outboundTag: 'direct' }, { ip: ['128.0.0.0/1'], outboundTag: 'direct' }],
    [{ protocol: ['http', 'tls'], outboundTag: 'direct' }, { protocol: ['quic', 'bittorrent'], outboundTag: 'direct' }],
    [{ port: '1-1000', outboundTag: 'direct' }, { port: '1001-65535', outboundTag: 'direct' }],
    [{ network: ['tcp'], outboundTag: 'direct' }, { network: ['udp'], outboundTag: 'direct' }],
    [{ domain: ['regexp:\\.[a-z]{2,}$'], port: '443', outboundTag: 'direct' },
     { domain: ['regexp:\\.[a-z]{2,}$'], port: '80', outboundTag: 'direct' }], // narrowed: must NOT throw (checked below)
  ];
  rr23Bad.slice(0, 4).forEach((rules, i) =>
    check('RR2-3 two-rule direct tiling ' + (i + 1) + ' rejected (compile + validate + built config)',
      throws(() => P.compileRoutingRules(rules), /catch-all across rules/) &&
      throws(() => P.validateRoutingRules(rules), /catch-all across rules/) &&
      throws(() => P.buildXrayConfig(prof, { customRules: rules }), /catch-all across rules/)));
  check('RR2-3 narrowed/port-split + disabled-half + block tiling still accepted',
    P.compileRoutingRules(rr23Bad[4]).rules.length === 2 &&
    P.compileRoutingRules([{ ip: ['0.0.0.0/1'], outboundTag: 'direct' },
      { ip: ['128.0.0.0/1'], outboundTag: 'direct', enabled: false }]).rules.length === 1 &&
    P.compileRoutingRules([{ ip: ['0.0.0.0/1'], outboundTag: 'block' },
      { ip: ['128.0.0.0/1'], outboundTag: 'block' }]).rules.length === 2 &&
    P.compileRoutingRules([{ domain: ['domain:ir'], outboundTag: 'direct' },
      { domain: ['domain:cn'], outboundTag: 'direct' },
      { ip: ['10.0.0.0/8'], outboundTag: 'direct' },
      { port: '80', outboundTag: 'direct' }, { port: '443', outboundTag: 'direct' }]).rules.length === 5);
}

console.log('\nbuild2063-wc: ' + pass + ' pass, ' + fail + ' fail');
process.exit(fail ? 1 : 0);
