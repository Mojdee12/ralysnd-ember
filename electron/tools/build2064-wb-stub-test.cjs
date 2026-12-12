'use strict';
/* BUILD 2064 (W-B: M-2 duplicate ECH tags + L-4 domainStrategy
 * migration + L-6/FV-4 credential-name residuals + L-7 raw bare
 * domain + L-8 FV-1/FV-2/FV-3) — sentinel locks.
 * Run: node electron/tools/build2064-wb-stub-test.cjs */
const fs = require('fs');
const os = require('os');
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
const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const UUID = '11111111-2222-3333-4444-555555555555';

/* ---------- M-2: duplicate ECH outbound tags ---------- */
const echProf = (host, echObj) => P.parseLink(
  `vless://${UUID}@${host}:443?security=tls&sni=${host}&ech=ECHLIST` +
  `&echOutbound=${encodeURIComponent(JSON.stringify(echObj))}#x`);
const echDialer = (cfg, tag) => {
  const ob = cfg.outbounds.find(o => o.tag === tag);
  return ob && ob.streamSettings && ob.streamSettings.tlsSettings &&
    ob.streamSettings.tlsSettings.echSockopt &&
    ob.streamSettings.tlsSettings.echSockopt.dialerProxy;
};
{
  /* Identical same-template ECH on main + 2 pool + chain. */
  const tmpl = { tag: 'ech-out', protocol: 'freedom', settings: { domainStrategy: 'AsIs' } };
  const cfg = P.buildXrayConfig(echProf('main.example.net', tmpl), {
    pool: { profiles: [echProf('p1.example.net', tmpl), echProf('p2.example.net', tmpl)] },
    chainProfile: echProf('hop.example.net', tmpl),
  });
  const echObs = cfg.outbounds.filter(o => o.tag.startsWith('ech-out'));
  const tags = cfg.outbounds.map(o => o.tag);
  check('M-2 identical main+pool+chain ECH dedupes to one outbound',
    echObs.length === 1 && echObs[0].tag === 'ech-out', JSON.stringify(tags));
  check('M-2 every owner dialerProxy names the single ECH outbound',
    ['proxy', 'pool-1', 'pool-2', 'chain-hop'].every(t => echDialer(cfg, t) === 'ech-out'));
  check('M-2 no duplicate outbound tags in the whole config',
    new Set(tags).size === tags.length, JSON.stringify(tags));
  /* Key-order-only difference is still identical. */
  const reordered = { settings: { domainStrategy: 'AsIs' }, protocol: 'freedom', tag: 'ech-out' };
  const cfg2 = P.buildXrayConfig(echProf('main.example.net', reordered), {
    pool: { profiles: [echProf('p1.example.net', tmpl), echProf('p2.example.net', tmpl)] },
  });
  check('M-2 key-order-only ECH difference dedupes',
    cfg2.outbounds.filter(o => o.tag.startsWith('ech-out')).length === 1);
}
{
  /* Distinct objects, one tag: rename + rewrite each owner. */
  const mk = (addr) => ({ tag: 'ech-out', protocol: 'socks',
    settings: { address: addr, port: 1080 } });
  const cfg = P.buildXrayConfig(echProf('main.example.net', mk('10.0.0.1')), {
    pool: { profiles: [echProf('p1.example.net', mk('10.0.0.2')),
      echProf('p2.example.net', mk('10.0.0.3'))] },
    chainProfile: echProf('hop.example.net', mk('10.0.0.4')),
  });
  const tags = cfg.outbounds.map(o => o.tag);
  const byAddr = {};
  for (const o of cfg.outbounds) {
    if (o.settings && o.settings.address) byAddr[o.settings.address] = o.tag;
  }
  check('M-2 distinct same-tag ECH objects all appended, tags unique',
    new Set(tags).size === tags.length &&
    ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4'].every(a => byAddr[a]),
    JSON.stringify(tags));
  check('M-2 each owner dialerProxy rewritten to its own ECH object',
    echDialer(cfg, 'proxy') === byAddr['10.0.0.1'] &&
    echDialer(cfg, 'pool-1') === byAddr['10.0.0.2'] &&
    echDialer(cfg, 'pool-2') === byAddr['10.0.0.3'] &&
    echDialer(cfg, 'chain-hop') === byAddr['10.0.0.4'],
    JSON.stringify({ proxy: echDialer(cfg, 'proxy'), byAddr }));
  /* Rename skips a tag another ECH object already owns. */
  const cfg3 = P.buildXrayConfig(echProf('main.example.net', mk('10.0.0.1')), {
    pool: { profiles: [
      echProf('p1.example.net', mk('10.0.0.2')),
      echProf('p2.example.net', { tag: 'ech-out-2', protocol: 'socks',
        settings: { address: '10.0.0.3', port: 1080 } }),
    ] },
  });
  const tags3 = cfg3.outbounds.map(o => o.tag);
  check('M-2 rename skips an existing ech-out-2 tag',
    new Set(tags3).size === tags3.length &&
    echDialer(cfg3, 'proxy') === 'ech-out-3' &&
    echDialer(cfg3, 'pool-2') === 'ech-out-2', JSON.stringify(tags3));
  /* Single profile: shape unchanged. */
  const single = P.buildXrayConfig(echProf('main.example.net', mk('10.0.0.9')), {});
  check('M-2 single-profile ECH shape unchanged',
    single.outbounds.filter(o => o.tag === 'ech-out').length === 1 &&
    echDialer(single, 'proxy') === 'ech-out');
}

/* ---------- L-6 / FV-4: credential-name residuals ---------- */
{
  const SENT = 'SENTINEL-2064-WB';
  const names = ['passphrase', 'pwd', 'pin', 'otp', 'username2', 'user',
    'login', 'clientId', 'client_id', 'sid', 'spx', 'password1a'];
  const prof = { id: 'p1', name: 'DE Frankfurt 1', protocol: 'vless',
    address: 'de.example.net', port: 443, security: 'tls', engine: 'v2ray',
    group: 'tokenizer node',
    params: { network: 'tcp', sni: 'de.example.net', flow: 'xtls-rprx-vision',
      publicKey: 'PUBKEY', pinnedPeerCertSha256: 'PINHASH',
      enableSessionResumption: true, headerCount: 3, headersList: 'x',
      monkey: 'banana', authority: 'example.net',
      opts: {}, headers2: { 'X-Custom': SENT }, httpHeaderz: { 'X-Z': SENT } } };
  for (const n of names) prof.params.opts[n] = SENT + '-' + n;
  const { pub, secrets } = P.splitProfileSecrets(prof);
  const pubJson = JSON.stringify(pub);
  check('L-6/FV-4 residual names absent from public half',
    !pubJson.includes(SENT), pubJson);
  const merged = P.mergeProfileSecrets(pub, secrets);
  check('L-6/FV-4 merge restores every residual byte-for-byte',
    names.every(n => merged.params.opts[n] === SENT + '-' + n) &&
    eq(merged.params.headers2, { 'X-Custom': SENT }) &&
    eq(merged.params.httpHeaderz, { 'X-Z': SENT }));
  check('L-6 legitimate public fields stay public (no overbroad match)',
    pub.id === 'p1' && pub.address === 'de.example.net' &&
    pub.params.publicKey === 'PUBKEY' &&
    pub.params.pinnedPeerCertSha256 === 'PINHASH' &&
    pub.params.enableSessionResumption === true &&
    pub.params.headerCount === 3 && pub.params.headersList === 'x' &&
    pub.params.monkey === 'banana' && pub.params.authority === 'example.net' &&
    pub.params.sni === 'de.example.net' && pub.params.flow === 'xtls-rprx-vision');
  check('L-6 clean display names kept verbatim',
    pub.name === 'DE Frankfurt 1' && pub.group === 'tokenizer node');
  for (const bad of ['DE (token: ' + SENT + ')', 'x-token: ' + SENT,
      'DE [passphrase: ' + SENT + ']', 'node pin=' + SENT]) {
    const r = P.splitProfileSecrets(Object.assign({}, prof,
      { name: bad, params: { network: 'tcp' } }));
    check('FV-4 credential name token scrubbed: ' + bad.split(':')[0],
      !JSON.stringify(r.pub).includes(SENT) && r.pub.name === 'Profile');
  }
}

/* ---------- F2 adversarial L-a: credential residuals, round 2 ---------- */
{
  const SENT = 'SENTINEL-2064-F2';
  const prof = { id: 'p2', name: 'DE Frankfurt 1', protocol: 'vless',
    address: 'de.example.net', port: 443, security: 'tls', engine: 'v2ray',
    params: { network: 'tcp', token2fa: SENT, password1ab: SENT, auth2fa: SENT,
      headers12ab: { 'X-A': SENT }, headerBag: { 'X-B': SENT },
      serviceNameValue: SENT,
      /* legit public fields must stay public (both directions) */
      serviceNameLabel: 'grpc-label', headerCount: 3, headersList: 'x',
      monkey1ab: 'banana', authority2ab: 'example.net', publicKey: 'PUB' } };
  const { pub, secrets } = P.splitProfileSecrets(prof);
  check('F2 L-a token2fa/password1ab/auth2fa/headers12ab/headerBag/serviceNameValue vaulted',
    !JSON.stringify(pub).includes(SENT), JSON.stringify(pub));
  const merged = P.mergeProfileSecrets(pub, secrets);
  check('F2 L-a merge restores residuals byte-for-byte',
    merged.params.token2fa === SENT && merged.params.password1ab === SENT &&
    merged.params.auth2fa === SENT && merged.params.serviceNameValue === SENT &&
    eq(merged.params.headers12ab, { 'X-A': SENT }) &&
    eq(merged.params.headerBag, { 'X-B': SENT }));
  check('F2 L-a legit public fields stay public',
    pub.params.serviceNameLabel === 'grpc-label' && pub.params.headerCount === 3 &&
    pub.params.headersList === 'x' && pub.params.monkey1ab === 'banana' &&
    pub.params.authority2ab === 'example.net' && pub.params.publicKey === 'PUB');
  for (const bad of ['mytoken: ' + SENT, 'password123: ' + SENT, "'token': " + SENT]) {
    check('F2 L-a display name scrubbed: ' + bad.split(':')[0],
      P.safeDisplayName(bad, 'Profile') === 'Profile');
  }
  check('F2 L-a clean display names kept (tokenizer/authentic/Node)',
    P.safeDisplayName('tokenizer node', 'Profile') === 'tokenizer node' &&
    P.safeDisplayName('authentic node: DE', 'Profile') === 'authentic node: DE' &&
    P.safeDisplayName('Node: DE', 'Profile') === 'Node: DE' &&
    P.safeDisplayName('DE Frankfurt 1', 'Profile') === 'DE Frankfurt 1');
}

/* ---------- L-7: raw bare domain normalization ---------- */
{
  const compiled = P.compileRoutingRules([
    { type: 'field', domain: ['com'], outboundTag: 'direct' },
    { type: 'field', domain: ['e'], outboundTag: 'block' },
    { type: 'field', domain: ['keyword:com', 'full:a.example.net'], outboundTag: 'proxy' },
  ]).rules;
  check('L-7 raw bare com/e compile to domain: suffix, not keyword',
    eq(compiled[0].domain, ['domain:com']) && eq(compiled[1].domain, ['domain:e']),
    JSON.stringify(compiled));
  check('L-7 raw prefixed tokens pass verbatim',
    eq(compiled[2].domain, ['keyword:com', 'full:a.example.net']));
  const validated = P.validateRoutingRules([
    { type: 'field', domain: 'example.com, example.org', outboundTag: 'direct' }]);
  check('L-7 validateRoutingRules returns normalized raw rule',
    eq(validated[0].domain, ['domain:example.com', 'domain:example.org']));
  const sb = P.compileSingboxRules([
    { type: 'field', domain: ['com'], outboundTag: 'direct' }]);
  check('L-7 sing-box translation sees suffix, not keyword',
    eq(sb.rules[1].domain_suffix, ['com']) && !sb.rules[1].domain_keyword,
    JSON.stringify(sb.rules));
}

/* ---------- L-8 FV-1: universal-second-group tiling ---------- */
{
  const bad = [
    [{ ip: ['0.0.0.0/1'], port: '1-65535', outboundTag: 'direct' },
     { ip: ['128.0.0.0/1'], port: '1-65535', outboundTag: 'direct' }],
    [{ domain: ['regexp:\\.[a-z]{2}$'], network: ['tcp', 'udp'], outboundTag: 'direct' },
     { domain: ['regexp:\\.[a-z]{3,}$'], network: ['tcp', 'udp'], outboundTag: 'direct' }],
    [{ type: 'field', ip: ['0.0.0.0/1'], inboundTag: ['socks-in'], outboundTag: 'direct' },
     { type: 'field', ip: ['128.0.0.0/1'], inboundTag: ['socks-in'], outboundTag: 'direct' }],
    [{ domain: ['regexp:\\.[a-z]{2,}$'], port: '1-1000', outboundTag: 'direct' },
     { domain: ['regexp:\\.[a-z]{2,}$'], port: '1001-65535', outboundTag: 'direct' }],
  ];
  bad.forEach((rules, i) =>
    check('FV-1 universal-second-group tiling ' + (i + 1) + ' rejected',
      throws(() => P.compileRoutingRules(rules), /catch-all/) &&
      throws(() => P.validateRoutingRules(rules), /catch-all/)));
  const good = [
    [{ ip: ['0.0.0.0/1'], port: '1-65535', outboundTag: 'direct' }],
    [{ ip: ['0.0.0.0/1'], domain: ['domain:ir'], outboundTag: 'direct' },
     { ip: ['128.0.0.0/1'], domain: ['domain:ir'], outboundTag: 'direct' }],
    [{ ip: ['0.0.0.0/1'], port: '443', outboundTag: 'direct' },
     { ip: ['128.0.0.0/1'], port: '443', outboundTag: 'direct' }],
  ];
  good.forEach((rules, i) =>
    check('FV-1 narrowed near-miss ' + (i + 1) + ' still accepted',
      P.compileRoutingRules(rules).rules.length === rules.length));
}

/* ---------- L-8 FV-2: untrimmed direct tag pools ---------- */
{
  const tilingEditor = [
    { ip: ['0.0.0.0/1'], outboundTag: ' direct ' },
    { ip: ['128.0.0.0/1'], outboundTag: 'direct' }];
  const tilingRaw = [
    { type: 'field', ip: ['0.0.0.0/1'], outboundTag: ' direct ' },
    { type: 'field', ip: ['128.0.0.0/1'], outboundTag: ' direct ' }];
  check('FV-2 untrimmed editor direct tiling rejected (compile+validate)',
    throws(() => P.compileRoutingRules(tilingEditor), /catch-all/) &&
    throws(() => P.validateRoutingRules(tilingEditor), /catch-all/));
  check('FV-2 untrimmed raw direct tiling rejected (compile+validate)',
    throws(() => P.compileRoutingRules(tilingRaw), /catch-all/) &&
    throws(() => P.validateRoutingRules(tilingRaw), /catch-all/));
  const single = P.compileRoutingRules([
    { type: 'field', domain: ['example.com'], outboundTag: ' direct ' }]).rules;
  check('FV-2 single narrowed untrimmed direct compiles trimmed',
    single.length === 1 && single[0].outboundTag === 'direct');
}

/* ---------- L-8 FV-3: TLD-shape / enumeration tightening ---------- */
{
  for (const q of ['{2,5}', '{2,3}', '{3,5}', '{4,6}']) {
    check('FV-3 sole direct regexp TLD ' + q + ' rejected',
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:\\.[a-z]' + q + '$'], outboundTag: 'direct' }]), /catch-all/));
  }
  const wideEnum = 'com org net io ir de me xyz top site online info biz ' +
    'ru cn us uk fr es it br au ca jp tv';
  check('FV-3 wide TLD enumeration rejected',
    throws(() => P.compileRoutingRules([{ domain: wideEnum.split(' ')
      .map(x => 'domain:' + x), outboundTag: 'direct' }]), /catch-all/));
  /* BUILD 2065 (R-1) superseded the 2064 threshold lock:
   * regexp {2}$ / {3}$ moved to the refused set below.
   * What stays accepted here is the assessed legit set —
   * 4 named TLDs (domain and keyword forms), multi-country,
   * geosite category, specific-domain regexp. */
  const threshold = [
    { domain: ['domain:com', 'domain:org', 'domain:net', 'domain:io'], outboundTag: 'direct' },
    { domain: ['keyword:.com', 'keyword:.org', 'keyword:.net', 'keyword:.io'], outboundTag: 'direct' },
    { domain: ['domain:ir', 'domain:cn'], outboundTag: 'direct' },
    { domain: ['geosite:cn'], outboundTag: 'direct' },
    { domain: ['regexp:^.*\\.example\\.com$'], outboundTag: 'direct' },
  ];
  threshold.forEach((rule, i) =>
    check('FV-3 threshold/legit rule ' + (i + 1) + ' still accepted',
      P.compileRoutingRules([rule]).rules.length === 1));
}

/* ---------- BUILD 2065 R-1: all-ccTLD / TLD-shape / enumeration ----------
 * Regression lock: a sole direct regexp:\.[a-z]{2}$ (every
 * ccTLD) compiled under the 2064 >=3-length bar. One whole
 * TLD length 2..8 covered, or >=12 enumerated single-label
 * TLD suffix tokens, is now refused by name on the editor,
 * raw-rule, cross-rule-union and custom-config paths. */
{
  const NAMED = /matches every domain \(near-catch-all regexp\/keyword\/TLD rule\)/;
  for (const q of ['{2}', '{3}', '{6}']) {
    check('R-1 sole direct regexp TLD ' + q + ' rejected named (compile+validate)',
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:\\.[a-z]' + q + '$'], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.validateRoutingRules(
        [{ domain: ['regexp:\\.[a-z]' + q + '$'], outboundTag: 'direct' }]), NAMED));
  }
  for (const [name, rx] of [['alpha-SLD', '^[a-z]+\\.[a-z]{2}$'],
      ['www-subdomain', '^www\\..*\\.[a-z]{2}$'],
      ['co.<cc>', '\\.co\\.[a-z]{2}$']]) {
    check('R-1 sole direct regexp ' + name + ' ccTLD shape rejected',
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:' + rx], outboundTag: 'direct' }]), NAMED));
  }
  check('R-1 raw field sole direct regexp {2} rejected named',
    throws(() => P.compileRoutingRules(
      [{ type: 'field', domain: ['regexp:\\.[a-z]{2}$'], outboundTag: 'direct' }]), NAMED));
  const cc = n => 'de uk nl cn ru br au fr it ca jp es'.split(' ').slice(0, n)
    .map(x => 'domain:' + x);
  check('R-1 12-ccTLD enumeration rejected named',
    throws(() => P.compileRoutingRules([{ domain: cc(12), outboundTag: 'direct' }]), NAMED));
  check('R-1 50-ccTLD enumeration rejected named',
    throws(() => P.compileRoutingRules([{ domain: Array.from({ length: 50 },
      (_, i) => 'domain:' + String.fromCharCode(97 + (i / 26 | 0)) +
        String.fromCharCode(97 + i % 26)), outboundTag: 'direct' }]), NAMED));
  check('R-1 12 keyword TLD enumeration rejected named',
    throws(() => P.compileRoutingRules([{ domain:
      'com org net io co me tv cc biz info xyz top'.split(' ')
        .map(x => 'keyword:.' + x), outboundTag: 'direct' }]), NAMED));
  check('R-1 12-TLD regexp alternation enumeration rejected named',
    throws(() => P.compileRoutingRules([{ domain:
      ['regexp:\\.(de|uk|nl|cn|ru|br|au|fr|it|ca|jp|es)$'],
      outboundTag: 'direct' }]), NAMED));
  check('R-1 enumeration tiled across two direct rules rejected (union)',
    throws(() => P.compileRoutingRules([
      { domain: cc(6), outboundTag: 'direct' },
      { domain: cc(12).slice(6), outboundTag: 'direct' }]), /catch-all across rules/));
  /* Custom-config gate rides the same bar. */
  const custom = dom => ({ inbounds: [], outbounds: [
      { tag: 'proxy', protocol: 'vless', settings: { address: 'de.example.net',
        port: 443, id: UUID, encryption: 'none' } },
      { tag: 'direct', protocol: 'freedom' }],
    routing: { rules: [
      { type: 'field', domain: dom, outboundTag: 'direct' },
      { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] } });
  const buildCustom = dom => P.buildCustomXrayConfig(
    P.parseCustomJson(JSON.stringify(custom(dom))), { socksPort: 10808 });
  check('R-1 custom config sole direct regexp {2} refused by name',
    throws(() => buildCustom(['regexp:\\.[a-z]{2}$']),
      /matches all traffic and routes it direct/));
  check('R-1 custom config 12 bare ccTLD enumeration refused by name',
    throws(() => buildCustom('de uk nl cn ru br au fr it ca jp es'.split(' ')),
      /matches all traffic and routes it direct/));
  check('R-1 custom config RE2 (?i) all-ccTLD regexp refused by name',
    throws(() => buildCustom(['regexp:(?i)\\.[a-z]{2}$']),
      /matches all traffic and routes it direct/) &&
    throws(() => buildCustom(['regexp:^(?i)[a-z]+\\.[a-z]{2}$']),
      /matches all traffic and routes it direct/));
  /* Negative controls: legit narrow shapes still build. */
  const legit = [
    ['domain:ir+cn', ['domain:ir', 'domain:cn']],
    ['geosite:cn', ['geosite:cn']],
    ['specific regexp', ['regexp:^.*\\.example\\.com$']],
    ['specific SLD any ccTLD', ['regexp:^.*\\.example\\.[a-z]{2}$']],
    ['keyword:example', ['keyword:example']],
    ['com/org/net/io assessed keep', ['domain:com', 'domain:org', 'domain:net', 'domain:io']],
    ['keyword union assessed keep', ['keyword:.com', 'keyword:.org', 'keyword:.net', 'keyword:.io']],
    ['regexp enumeration com/org/net/io', ['regexp:\\.(com|org|net|io)$']],
    ['subdomain alternation regexp', ['regexp:^(www|mail|api|cdn|ftp|ssh|vpn|dev|test|stage|prod|admin)\\.example\\.com$']],
    ['11 ccTLD below enumeration bar', cc(11)],
    ['11 ccTLD + case duplicate not inflated', cc(11).concat(['domain:DE'])],
    ['second-level co/com enumeration', ['domain:co.uk', 'domain:co.jp', 'domain:com.br', 'domain:com.au']],
    /* F1 superseded: long-TLD shape {9} moved to the refused set below. */
  ];
  for (const [name, dom] of legit) {
    check('R-1 legit narrow still accepted: ' + name,
      P.compileRoutingRules([{ domain: dom, outboundTag: 'direct' }]).rules.length === 1);
  }
  check('R-1 {2} narrowed by port 443 still accepted',
    P.compileRoutingRules([{ domain: ['regexp:\\.[a-z]{2}$'], port: '443',
      outboundTag: 'direct' }]).rules.length === 1);
  check('R-1 union 6+5 ccTLD below bar still accepted',
    P.compileRoutingRules([
      { domain: cc(6), outboundTag: 'direct' },
      { domain: cc(11).slice(6), outboundTag: 'direct' }]).rules.length === 2);
  check('R-1 custom config domain:ir direct + universal proxy still builds',
    buildCustom(['domain:ir']).config.routing.rules.length === 2);
  check('R-1 custom config specific (?i) regexp still builds',
    buildCustom(['regexp:(?i)^.*\\.example\\.com$']).config.routing.rules.length === 2);
}


/* ---------- BUILD 2065 F1: adversarial NO-GO R-1 (B-1/H-1/H-2/M-1/M-2) ----------
 * Regression locks for every shape in build2065-adversarial.md,
 * each with a legit-narrow negative control beside it. */
{
  const NAMED = /matches every domain \(near-catch-all regexp\/keyword\/TLD rule\)/;
  const CUSTOM_NAMED = /matches all traffic and routes it direct/;
  const cc58 = ('de fr it es nl be ch at pl se no dk fi ie pt gr cz hu ro bg ' +
    'hr sk si lt lv ee mt cy lu is al ba me mk rs ua by md ge am az kz uz pk ' +
    'in bd lk np mm kh vn th id my ph sg hk tw').split(' ');
  const customCfg = rules => ({ inbounds: [], outbounds: [
      { tag: 'proxy', protocol: 'vless', settings: { address: 'de.example.net',
        port: 443, id: UUID, encryption: 'none' } },
      { tag: 'direct', protocol: 'freedom' }],
    routing: { rules: rules.concat(
      [{ type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }]) } });
  const buildCustomRules = rules => P.buildCustomXrayConfig(
    P.parseCustomJson(JSON.stringify(customCfg(rules))), { socksPort: 10808 });
  const buildCustom = dom => buildCustomRules(
    [{ type: 'field', domain: dom, outboundTag: 'direct' }]);
  const editorOk = dom => P.compileRoutingRules(
    [{ domain: dom, outboundTag: 'direct' }]).rules.length === 1;

  /* B-1: RE2-only syntax, all-ccTLD shape, editor+raw+custom. */
  for (const rx of ['\\.[[:lower:]]{2}$', '\\.[[:alpha:]]{2}$',
      '\\.\\p{L}{2}$', '\\.\\pL{2}$', '\\Q.\\E[a-z]{2}$',
      '\\.[a-z]{2}\\z', '\\A[^.]+\\.[a-z]{2}\\z', '\\x{2e}[a-z]{2}$',
      '(?-i)\\.[a-z]{2}$', '\\056[a-z]{2}$', '\\.[[:^digit:]]{2}$',
      '\\.\\p{Greek}{2}$', '\\.[a-z&&[^e]]{2}$', '\\.[a-z]{2}\\b']) {
    check('F1 B-1 RE2 all-ccTLD refused editor+raw+custom: ' + rx,
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:' + rx], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: ['regexp:' + rx], outboundTag: 'direct' }]), NAMED) &&
      throws(() => buildCustom(['regexp:' + rx]), CUSTOM_NAMED));
  }
  /* B-1 mirror: JS-only syntax the core rejects refuses by
   * name in the editor (not "does not compile" for RE2-valid
   * (?-i) above, which now reaches the catch-all bar). */
  for (const rx of ['(?x)\\.[a-z]{2}$', '(\\.[a-z])\\1$', '(?=.*\\.)[a-z.]+$']) {
    check('F1 B-1 non-RE2 syntax refused named editor+custom: ' + rx,
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:' + rx], outboundTag: 'direct' }]),
        /does not compile in the core's RE2 regexp engine/) &&
      throws(() => buildCustom(['regexp:' + rx]), CUSTOM_NAMED));
  }
  /* B-1 negative controls: narrow RE2 spellings still build. */
  for (const rx of ['(?-i)^.*\\.example\\.com$',
      '^[[:alpha:]]+\\.example\\.net$', '^\\p{L}+\\.example\\.net$',
      '\\Q.example.com\\E$', '^www\\.example\\.[a-z]{2}\\z',
      '\\x{2e}example\\x{2e}com$', '(?i)^.*\\.example\\.com$',
      '^example\\.(de|uk|nl|cn|ru|br|au|fr|it|ca|jp|es)$']) {
    check('F1 B-1 narrow RE2 still accepted editor+custom: ' + rx,
      editorOk(['regexp:' + rx]) &&
      buildCustom(['regexp:' + rx]).config.routing.rules.length === 2);
  }
  check('F1 B-1 untranslatable RE2 narrowed by port 443 still accepted',
    P.compileRoutingRules([{ domain: ['regexp:\\.\\p{Greek}{2}$'],
      port: '443', outboundTag: 'direct' }]).rules.length === 1);

  /* H-1: enumeration alternation spellings (58 ccTLDs). */
  const alt = cc58.join('|');
  for (const [name, rx] of [
      ['[.] dot', '[.](' + alt + ')$'],
      ['optional trailing dot', '\\.(' + alt + ')\\.?$'],
      ['(?:$) ending', '\\.(' + alt + ')(?:$)'],
      ['per-TLD alternatives', '\\.' + cc58.join('$|\\.') + '$'],
      ['nested groups', '\\.((' + cc58.join(')|(') + '))$'],
      ['non-capturing', '\\.(?:' + alt + ')$'],
      ['dot-inside branches', '(\\.' + cc58.join('|\\.') + ')$'],
      ['bare alternation', '(' + alt + ')$'],
      ['word-boundary ending', '\\.(' + alt + ')\\b'],
      ['no end anchor', '[^.]*\\.(' + alt + ')'],
      ['optional second level', '\\.(' + alt + ')(?:\\.[a-z]{2})?$'],
      ['RE2 quoted dot', '\\Q.\\E(' + alt + ')$'],
      ['RE2 hex dot', '\\x{2e}(' + alt + ')$']]) {
    check('F1 H-1 enumeration spelling refused editor+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:' + rx], outboundTag: 'direct' }]), NAMED) &&
      throws(() => buildCustom(['regexp:' + rx]), CUSTOM_NAMED));
  }
  check('F1 H-1 11-branch alternation below bar still accepted',
    editorOk(['regexp:\\.(' + cc58.slice(0, 11).join('|') + ')$']));
  check('F1 H-1 moe/cam/app/dev alternation still accepted',
    editorOk(['regexp:\\.(moe|cam|app|dev)$']));
  check('F1 H-1 12-branch subdomain alternation still accepted',
    editorOk(['regexp:^(www|mail|api|cdn|ftp|ssh|vpn|dev|test|stage|prod|admin)\\.example\\.com$']));

  /* H-2: custom gate pools domain tilings like the editor. */
  check('F1 H-2 custom tiling halves refused named',
    throws(() => buildCustomRules([
      { type: 'field', domain: ['regexp:\\.[a-m]{2}$'], outboundTag: 'direct' },
      { type: 'field', domain: ['regexp:\\.[n-z]{2}$'], outboundTag: 'direct' }]),
      /together match all traffic \(domain tiling\)/));
  check('F1 H-2 custom 5 rules x 11 domain:cc refused named',
    throws(() => buildCustomRules([0, 1, 2, 3, 4].map(i => ({
      type: 'field',
      domain: cc58.slice(i * 11, i * 11 + 11).map(x => 'domain:' + x),
      outboundTag: 'direct' }))),
      /together match all traffic \(domain tiling\)/));
  check('F1 H-2 custom enumeration tiled 6+6 refused named',
    throws(() => buildCustomRules([
      { type: 'field', domain: cc58.slice(0, 6).map(x => 'domain:' + x),
        outboundTag: 'direct' },
      { type: 'field', domain: cc58.slice(6, 12).map(x => 'domain:' + x),
        outboundTag: 'direct' }]),
      /together match all traffic \(domain tiling\)/));
  check('F1 H-2 custom alternation tiled 6+6 refused named',
    throws(() => buildCustomRules([
      { type: 'field', domain: ['regexp:\\.(' + cc58.slice(0, 6).join('|') + ')$'],
        outboundTag: 'direct' },
      { type: 'field', domain: ['regexp:[.](' + cc58.slice(6, 12).join('|') + ')$'],
        outboundTag: 'direct' }]),
      /together match all traffic \(domain tiling\)/));
  check('F1 H-2 custom legit split domain:ir + domain:cn still builds',
    buildCustomRules([
      { type: 'field', domain: ['domain:ir'], outboundTag: 'direct' },
      { type: 'field', domain: ['domain:cn'], outboundTag: 'direct' }])
      .config.routing.rules.length === 3);
  check('F1 H-2 custom tiling halves narrowed by port 443 still build',
    buildCustomRules([
      { type: 'field', domain: ['regexp:\\.[a-m]{2}$'], port: '443',
        outboundTag: 'direct' },
      { type: 'field', domain: ['regexp:\\.[n-z]{2}$'], port: '443',
        outboundTag: 'direct' }]).config.routing.rules.length === 3);
  check('F1 H-2 custom union 6+5 ccTLD below bar still builds',
    buildCustomRules([
      { type: 'field', domain: cc58.slice(0, 6).map(x => 'domain:' + x),
        outboundTag: 'direct' },
      { type: 'field', domain: cc58.slice(6, 11).map(x => 'domain:' + x),
        outboundTag: 'direct' }]).config.routing.rules.length === 3);

  /* M-1: single-letter exclusion + SLD-anchored TLD shapes. */
  for (const rx of ['\\.[b-z]{2}$', '\\.[a-pr-z]{2}$', '\\.[a-df-z]{2}$',
      '^[0-9]+\\.[a-z]{2}$', '^[a-z]+-[a-z]+\\.[a-z]{2}$',
      '^[a-z]{10,}\\.[a-z]{2}$', '^[a-z]{9}\\.[a-z]{2}$',
      '\\.[b-z]{3}$', '\\.[a-z]{9}$', '\\.[a-r]{2}$']) {
    check('F1 M-1 TLD shape refused editor+custom: ' + rx,
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:' + rx], outboundTag: 'direct' }]), NAMED) &&
      throws(() => buildCustom(['regexp:' + rx]), CUSTOM_NAMED));
  }
  check('F1 M-1 residual half-space [a-m]{2} accepted (documented bound)',
    editorOk(['regexp:\\.[a-m]{2}$']));
  check('F1 M-1 specific SLD any ccTLD still accepted',
    editorOk(['regexp:^.*\\.example\\.[a-z]{2}$']));

  /* M-2: false refusals — arbitrary labels + template keywords. */
  const nato = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima'
    .split(' ');
  check('F1 M-2 12 arbitrary keywords accepted editor+custom',
    editorOk(nato.map(x => 'keyword:' + x)) &&
    buildCustom(nato.map(x => 'keyword:' + x)).config.routing.rules.length === 2);
  check('F1 M-2 12 intranet domain labels accepted',
    editorOk(nato.map(x => 'domain:' + x)));
  check('F1 M-2 12 keyword:.<word> accepted',
    editorOk(nato.map(x => 'keyword:.' + x)));
  for (const kw of ['www', 'co', 'node7', 'node']) {
    check('F1 M-2 template keyword accepted editor+custom: keyword:' + kw,
      editorOk(['keyword:' + kw]) &&
      buildCustom(['keyword:' + kw]).config.routing.rules.length === 2);
  }
  check('F1 M-2 12 major-gTLD enumeration still refused',
    throws(() => P.compileRoutingRules([{ domain:
      'com org net io xyz top site online info biz store shop'.split(' ')
        .map(x => 'domain:' + x), outboundTag: 'direct' }]), NAMED));
  check('F1 M-2 legit controls still accepted (ir+cn, geosite, 11 ccTLD, ' +
      'com/org/net/io, second-level, full hosts)',
    editorOk(['domain:ir', 'domain:cn']) &&
    editorOk(['geosite:cn', 'geosite:ir']) &&
    editorOk(cc58.slice(0, 11).map(x => 'domain:' + x)) &&
    editorOk(['domain:com', 'domain:org', 'domain:net', 'domain:io']) &&
    editorOk('co.uk co.jp com.br com.au co.nz co.za com.mx com.ar co.kr com.tr com.pl co.id'
      .split(' ').map(x => 'domain:' + x)) &&
    editorOk(Array.from({ length: 12 },
      (_, i) => 'full:host' + i + '.example.com')));

  /* BUILD 2065 F2a (H-1 round 2): enumeration spellings
   * that still evaded the >=12 count — trailing bare-end
   * alternation groups, optional named prefix + generic
   * SLD, per-char-group / internal-optional-dot /
   * degenerate-range branch cores. Per-row locks on
   * editor + raw + custom, legit narrow / subdomain /
   * specific negative controls beside them. */
  const perChar = cc58.map(c => '(' + c[0] + ')(' + c[1] + ')').join('|');
  const optDot = cc58.map(c => c[0] + '\\.?' + c[1]).join('|');
  const rangeCls = cc58.map(c => c[0] + '[' + c[1] + '-' + c[1] + ']').join('|');
  for (const [name, rx] of [
      ['trailing (\\.|$)', '\\.(' + alt + ')(\\.|$)'],
      ['trailing ($|\\.)', '\\.(' + alt + ')($|\\.)'],
      ['trailing (\\b|$)', '\\.(' + alt + ')(\\b|$)'],
      ['trailing (?:\\.|$)', '\\.(' + alt + ')(?:\\.|$)'],
      ['trailing (\\.|$)?', '\\.(' + alt + ')(\\.|$)?'],
      ['trailing ($|\\..+)', '\\.(' + alt + ')($|\\..+)'],
      ['enumeration with bare branch', '\\.(' + alt + '|$)$'],
      ['bare branch before enumeration', '\\.($|' + alt + ')$'],
      ['per-TLD trailing alternation',
        '\\.' + cc58.join('(\\.|$)|\\.') + '(\\.|$)'],
      ['optional www prefix generic SLD',
        '^(www\\.)?[^.]+\\.(' + alt + ')$'],
      ['optional mail prefix generic SLD',
        '^(mail\\.)?[^.]+\\.(' + alt + ')$'],
      ['optional www|mail prefix generic SLD',
        '^((www|mail)\\.)?[^.]+\\.(' + alt + ')$'],
      ['per-char groups', '\\.(' + perChar + ')$'],
      ['per-char non-capturing groups',
        '\\.(' + cc58.map(c => '(?:' + c[0] + ')(?:' + c[1] + ')').join('|') + ')$'],
      ['internal optional dot', '\\.(' + optDot + ')$'],
      ['internal optional dot class',
        '\\.(' + cc58.map(c => c[0] + '[.]?' + c[1]).join('|') + ')$'],
      ['degenerate range class', '\\.(' + rangeCls + ')$'],
      ['degenerate range both chars',
        '\\.(' + cc58.map(c => '[' + c[0] + '-' + c[0] + '][' +
          c[1] + '-' + c[1] + ']').join('|') + ')$'],
      ['mixed optional-prefix per-char trailing',
        '^(www\\.)?[^.]+\\.(' + perChar + ')(\\.|$)'],
      ['12-branch trailing alternation at bar',
        '\\.(' + cc58.slice(0, 12).join('|') + ')(\\.|$)']]) {
    check('F2a H-1 enumeration spelling refused editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:' + rx], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: ['regexp:' + rx], outboundTag: 'direct' }]),
        NAMED) &&
      throws(() => buildCustom(['regexp:' + rx]), CUSTOM_NAMED));
  }
  /* F2a negative controls: legit narrow / subdomain /
   * specific rules in the same spellings stay accepted
   * editor+raw+custom. */
  for (const [name, rx] of [
      ['specific SLD 58cc trailing alternation',
        '^example\\.(' + alt + ')(\\.|$)$'],
      ['optional www specific SLD',
        '^(www\\.)?example\\.(' + alt + ')$'],
      ['optional www generic SLD specific TLD label',
        '^(www\\.)?[^.]+\\.example\\.(' + alt + ')$'],
      ['mandatory www generic SLD (named subdomain)',
        '^www\\.[^.]+\\.(' + alt + ')$'],
      ['mandatory mail generic SLD (named subdomain)',
        '^mail\\.[^.]+\\.(' + alt + ')$'],
      ['subdomain alternation trailing',
        '^(www|mail|api|cdn|ftp|ssh|vpn|dev|test|stage|prod|admin)' +
        '\\.example\\.com(\\.|$)$'],
      ['specific SLD per-char 12',
        '^example\\.(' + cc58.slice(0, 12)
          .map(c => '(' + c[0] + ')(' + c[1] + ')').join('|') + ')$'],
      ['11-branch trailing alternation below bar',
        '\\.(' + cc58.slice(0, 11).join('|') + ')(\\.|$)'],
      ['11-branch per-char below bar',
        '\\.(' + cc58.slice(0, 11)
          .map(c => '(' + c[0] + ')(' + c[1] + ')').join('|') + ')$'],
      ['11-branch optional-dot below bar',
        '\\.(' + cc58.slice(0, 11)
          .map(c => c[0] + '\\.?' + c[1]).join('|') + ')$'],
      ['11-branch range class below bar',
        '\\.(' + cc58.slice(0, 11)
          .map(c => c[0] + '[' + c[1] + '-' + c[1] + ']').join('|') + ')$'],
      ['mandatory-dot branch cores (second-level)',
        '\\.(' + cc58.slice(0, 12)
          .map(c => c[0] + '\\.' + c[1]).join('|') + ')$'],
      ['narrow gTLD trailing alternation',
        '\\.(com|org|net|io)(\\.|$)'],
      ['narrow specific host', '^.*\\.example\\.com$']]) {
    check('F2a H-1 legit narrow still accepted editor+raw+custom: ' + name,
      editorOk(['regexp:' + rx]) &&
      P.compileRoutingRules([{ type: 'field',
        domain: ['regexp:' + rx], outboundTag: 'direct' }]).rules.length === 1 &&
      buildCustom(['regexp:' + rx]).config.routing.rules.length === 2);
  }
  /* BUILD 2065 F3 (H-1R3, adversarial round 3): exact
   * enumeration spellings one step sideways from F2a —
   * group on first char only, exact factored
   * alternation, empty-branch optional prefix,
   * duplicate-char classes, bounded quantifiers,
   * optional hyphen separator, duplicate-branch groups.
   * Closed by bounded exact branch expansion
   * (regexpBranchLabels), not a spelling list. Per-row
   * locks editor + raw + custom, legit narrow /
   * specific / subdomain controls beside them. */
  const factored = list => {
    const m = {};
    for (const c of list) (m[c[0]] = m[c[0]] || []).push(c[1]);
    return Object.entries(m)
      .map(([a, bs]) => a + '(' + bs.join('|') + ')').join('|');
  };
  for (const [name, rx] of [
      ['group on first char (d)e',
        '\\.(' + cc58.map(c => '(' + c[0] + ')' + c[1]).join('|') + ')$'],
      ['non-capturing first char (?:d)e',
        '\\.(' + cc58.map(c => '(?:' + c[0] + ')' + c[1]).join('|') + ')$'],
      ['double group ((d))e',
        '\\.(' + cc58.map(c => '((' + c[0] + '))' + c[1]).join('|') + ')$'],
      ['mixed plain + (d)e 12',
        '\\.(' + cc58.slice(0, 6).join('|') + '|' +
          cc58.slice(6, 12).map(c => '(' + c[0] + ')' + c[1]).join('|') + ')$'],
      ['12-at-bar (d)e',
        '\\.(' + cc58.slice(0, 12).map(c => '(' + c[0] + ')' + c[1]).join('|') + ')$'],
      ['factored alternation 12 exact',
        '\\.(' + factored(cc58.slice(0, 12)) + ')$'],
      ['factored alternation 58',
        '\\.(' + factored(cc58) + ')$'],
      ['nested factored alternation',
        '\\.((d(e|k))|(f(r|i))|(i(t|e|s))|(n(l|o))|(b(e|g|a|d)))$'],
      ['cross product (d|f|i|n)(e|r|t) 12',
        '\\.((d|f|i|n)(e|r|t))$'],
      ['single factored branch 12',
        '\\.(d(e|k|z|a|b|c|f|g|h|i|j|l))$'],
      ['empty-branch optional prefix (www\\.|)',
        '^(www\\.|)[^.]+\\.(' + alt + ')$'],
      ['empty-branch optional prefix (|www\\.)',
        '^(|www\\.)[^.]+\\.(' + alt + ')$'],
      ['empty-branch multi prefix (www\\.|mail\\.|)',
        '^(www\\.|mail\\.|)[^.]+\\.(' + alt + ')$'],
      ['empty-branch prefix without dot (www|)',
        '^(www|)[^.]+\\.(' + alt + ')$'],
      ['nested empty-branch prefix ((www\\.|))',
        '^((www\\.|))[^.]+\\.(' + alt + ')$'],
      ['factored generic prefix alternation',
        '^(www\\.[^.]+|[^.]+)\\.(' + alt + ')$'],
      ['duplicate-char class [dd][ee]',
        '\\.(' + cc58.map(c => '[' + c[0] + c[0] + '][' + c[1] + c[1] + ']').join('|') + ')$'],
      ['duplicate-char class [dd]e',
        '\\.(' + cc58.map(c => '[' + c[0] + c[0] + ']' + c[1]).join('|') + ')$'],
      ['duplicate-char class d[ee]',
        '\\.(' + cc58.map(c => c[0] + '[' + c[1] + c[1] + ']').join('|') + ')$'],
      ['small-class cross [df][er]… 12',
        '\\.([df][er]|[in][lt]|[bs][eg])$'],
      ['bounded quantifier d{0,1}e',
        '\\.(' + cc58.map(c => c[0] + '{0,1}' + c[1]).join('|') + ')$'],
      ['bounded quantifier d{1,2}e',
        '\\.(' + cc58.map(c => c[0] + '{1,2}' + c[1]).join('|') + ')$'],
      ['bounded quantifier d{0,2}e',
        '\\.(' + cc58.map(c => c[0] + '{0,2}' + c[1]).join('|') + ')$'],
      ['optional hyphen separator d-?e',
        '\\.(' + cc58.map(c => c[0] + '-?' + c[1]).join('|') + ')$'],
      ['duplicate-branch group (d|d)e',
        '\\.(' + cc58.map(c => '(' + c[0] + '|' + c[0] + ')' + c[1]).join('|') + ')$'],
      ['duplicate-branch group d(e|e)',
        '\\.(' + cc58.map(c => c[0] + '(' + c[1] + '|' + c[1] + ')').join('|') + ')$'],
      ['empty-branch char (d|)e',
        '\\.(' + cc58.map(c => '(' + c[0] + '|)' + c[1]).join('|') + ')$'],
      ['factored + trailing bare-end group',
        '\\.(' + factored(cc58) + ')(\\.|$)'],
      ['empty-branch prefix + factored',
        '^(www\\.|)[^.]+\\.(' + factored(cc58) + ')$']]) {
    check('F3 H-1R3 enumeration spelling refused editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:' + rx], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: ['regexp:' + rx], outboundTag: 'direct' }]),
        NAMED) &&
      throws(() => buildCustom(['regexp:' + rx]), CUSTOM_NAMED));
  }
  /* F3 negative controls: legit narrow / specific /
   * subdomain / second-level / residual-shape rules in
   * the same spellings stay accepted editor+raw+custom. */
  for (const [name, rx] of [
      ['specific SLD factored 58',
        '^example\\.(' + factored(cc58) + ')$'],
      ['mandatory www generic SLD factored',
        '^www\\.[^.]+\\.(' + factored(cc58) + ')$'],
      ['mandatory www|mail prefix generic SLD',
        '^(www\\.|mail\\.)[^.]+\\.(' + alt + ')$'],
      ['empty-branch prefix specific SLD',
        '^(www\\.|)example\\.(' + alt + ')$'],
      ['empty-branch prefix specific factored',
        '^(www\\.|)example\\.(' + factored(cc58) + ')$'],
      ['11 factored below bar',
        '\\.(' + factored(cc58.slice(0, 11)) + ')$'],
      ['11 (d)e below bar',
        '\\.(' + cc58.slice(0, 11).map(c => '(' + c[0] + ')' + c[1]).join('|') + ')$'],
      ['11 [dd][ee] below bar',
        '\\.(' + cc58.slice(0, 11)
          .map(c => '[' + c[0] + c[0] + '][' + c[1] + c[1] + ']').join('|') + ')$'],
      ['11 d{0,1}e below bar',
        '\\.(' + cc58.slice(0, 11).map(c => c[0] + '{0,1}' + c[1]).join('|') + ')$'],
      ['11 d-?e below bar',
        '\\.(' + cc58.slice(0, 11).map(c => c[0] + '-?' + c[1]).join('|') + ')$'],
      ['subdomain word alternation 12',
        '^(www|mail|api|cdn|ftp|ssh|vpn|dev|test|stage|prod|admin)' +
        '\\.example\\.com$'],
      ['two-letter subdomain alternation 12',
        '^(' + cc58.slice(0, 12).join('|') + ')\\.example\\.com$'],
      ['second-level regexp enumeration 12',
        '\\.(' + ('co\\.uk co\\.jp com\\.br com\\.au co\\.nz co\\.za ' +
          'com\\.mx com\\.ar co\\.kr com\\.tr com\\.pl co\\.id')
          .split(' ').join('|') + ')$'],
      ['narrow gTLD factored',
        '\\.(c(om|o)|org|net)$'],
      ['intranet word alternation 12',
        '\\.(alpha|bravo|charlie|delta|echo|foxtrot|golf|hotel|' +
        'india|juliet|kilo|lima)$'],
      ['x-prefixed branch labels x(de|…12)',
        '\\.(x(de|fr|it|es|nl|be|ch|at|pl|se|no|dk))$'],
      ['class-shape residual d[a-z] x12',
        '\\.(' + cc58.slice(0, 12).map(c => c[0] + '[a-z]').join('|') + ')$'],
      ['specific SLD cross product',
        '^example\\.((d|f|i|n)(e|r|t))$']]) {
    check('F3 H-1R3 legit narrow still accepted editor+raw+custom: ' + name,
      editorOk(['regexp:' + rx]) &&
      P.compileRoutingRules([{ type: 'field',
        domain: ['regexp:' + rx], outboundTag: 'direct' }]).rules.length === 1 &&
      buildCustom(['regexp:' + rx]).config.routing.rules.length === 2);
  }
  /* BUILD 2065 F4 (H-1R4, adversarial round 4): three
   * enumeration spellings one step sideways from F3 —
   * optional/quantified leading dot, optional group
   * suffix, exact factored common-gTLD enumeration.
   * Closed structurally: quantifier-aware pre-strips
   * (no atom stripped without its quantifier, no
   * quantifier stripped off a staying group), sound
   * substring pruning for factored long labels, and
   * complete exact-or-false. Per-row locks editor +
   * raw + custom, legit controls beside them. */
  const alt12 = cc58.slice(0, 12).join('|');
  const alt11 = cc58.slice(0, 11).join('|');
  const gtldFactored =
    'c(om|o)|n(et|ews)|o(rg|nline)|i(o|nfo)|x(yz)|t(op|ech)|s(ite|hop)';
  for (const [name, rx] of [
      ['optional leading dot 58', '\\.?(' + alt + ')$'],
      ['optional leading dot 12 at bar', '\\.?(' + alt12 + ')$'],
      ['optional leading dot caret', '^\\.?(' + alt + ')$'],
      ['optional leading dot factored',
        '\\.?(' + factored(cc58) + ')$'],
      ['optional leading dot (d)e branches',
        '\\.?(' + cc58.map(c => '(' + c[0] + ')' + c[1]).join('|') + ')$'],
      ['optional leading dot + trailing bare-end',
        '\\.?(' + alt + ')(\\.|$)'],
      ['optional leading dot (?i)', '(?i)\\.?(' + alt + ')$'],
      ['optional leading dot lazy', '\\.??(' + alt12 + ')$'],
      ['optional leading [.] class', '[.]?(' + alt12 + ')$'],
      ['leading dot {0,1}', '\\.{0,1}(' + alt12 + ')$'],
      ['leading dot {0,2}', '\\.{0,2}(' + alt12 + ')$'],
      ['leading dot *', '\\.*(' + alt12 + ')$'],
      ['leading dot +', '\\.+(' + alt12 + ')$'],
      ['leading dot group (\\.)?', '(\\.)?(' + alt12 + ')$'],
      ['optional group suffix (com)?',
        '\\.(' + alt12 + ')(com)?$'],
      ['optional group suffix (x)?', '\\.(' + alt12 + ')(x)?$'],
      ['optional group suffix (com)*',
        '\\.(' + alt12 + ')(com)*$'],
      ['optional group suffix (com){0,1}',
        '\\.(' + alt12 + ')(com){0,1}$'],
      ['optional group suffix (com|net)?',
        '\\.(' + alt12 + ')(com|net)?$'],
      ['optional group suffix ([a-z])?',
        '\\.(' + alt12 + ')([a-z])?$'],
      ['optional group suffix generic prefix',
        '^[^.]+\\.(' + alt12 + ')(com)?$'],
      ['optional group suffix {0,2}',
        '\\.(' + alt12 + ')(com){0,2}$'],
      ['optional group suffix lazy',
        '\\.(' + alt12 + ')(com)??$'],
      ['optional group suffix (?:com)?',
        '\\.(' + alt12 + ')(?:com)?$'],
      ['optional suffix double (com)?(net)?',
        '\\.(' + alt12 + ')(com)?(net)?$'],
      ['generic prefix optional atom x?',
        '^[^.]+\\.(' + alt12 + ')x?$'],
      ['generic prefix optional class [a-z]?',
        '^[^.]+\\.(' + alt12 + ')[a-z]?$'],
      ['factored gTLD 13 exact', '\\.(' + gtldFactored + ')$'],
      ['mixed cc-factored + gTLD-factored exact 12',
        '\\.(d(e|k)|f(r|i)|i(t|e)|n(l|o)|c(om|o)|n(et|ews))$'],
      ['factored gTLD nested',
        '\\.(c(o(m|)|)|n(e(t|ws)|)|o(r(g|)|nline)|i(o|nfo)|' +
        'x(yz)|t(op|ech)|s(ite|hop))$'],
      ['factored cross suffix-first',
        '\\.(c|n|o|i|x|t|s)(om|o|et|ews|rg|nline|nfo|yz|op|ech|ite|hop)$'],
      ['per-branch trailing dot',
        '\\.(' + cc58.slice(0, 12).map(c => c + '\\.').join('|') + ')$'],
      ['generic mandatory enumeration group +',
        '^[^.]+\\.(' + alt12 + ')+$'],
      ['two generic optional factored gTLD group',
        '^[^.]+\\.[^.]+\\.(' + gtldFactored + ')?$'],
      ['optional dot + optional suffix combo',
        '\\.?(' + alt12 + ')(com)?$']]) {
    check('F4 H-1R4 enumeration spelling refused editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: ['regexp:' + rx], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: ['regexp:' + rx], outboundTag: 'direct' }]),
        NAMED) &&
      throws(() => buildCustom(['regexp:' + rx]), CUSTOM_NAMED));
  }
  /* F4 negative controls: legit narrow / specific /
   * mandatory-suffix / below-bar rules in the same
   * spellings stay accepted editor+raw+custom. */
  for (const [name, rx] of [
      ['specific SLD optional leading dot 58',
        '^example\\.?(' + alt + ')$'],
      ['11 optional leading dot below bar', '\\.?(' + alt11 + ')$'],
      ['mandatory group suffix (com)+',
        '\\.(' + alt12 + ')(com)+$'],
      ['mandatory group suffix (com){1,2}',
        '\\.(' + alt12 + ')(com){1,2}$'],
      ['11 optional group suffix below bar',
        '\\.(' + alt11 + ')(com)?$'],
      ['specific SLD optional group suffix',
        '^example\\.(' + alt12 + ')(com)?$'],
      ['generic 11 optional (com|net)? suffix',
        '^[^.]+\\.(' + alt11 + ')(com|net)?$'],
      ['generic mandatory group suffix',
        '^[^.]+\\.(' + alt12 + ')(com)+$'],
      ['narrow factored gTLD',
        '\\.(c(om|o)|n(et|ews))$'],
      ['11 factored gTLD below bar',
        '\\.(c(om|o)|n(et|ews)|o(rg|nline)|i(o|nfo)|x(yz)|t(op|ech))$'],
      ['specific SLD factored gTLD 13',
        '^example\\.(' + gtldFactored + ')$'],
      ['mandatory www factored gTLD 13',
        '^www\\.[^.]+\\.(' + gtldFactored + ')$'],
      ['mandatory www optional-dot enumeration',
        '^www\\.[^.]+\\.?(' + alt + ')$'],
      ['narrow optional-dot gTLD', '\\.?(com|org|net|io)$'],
      ['specific SLD double optional suffix',
        '^example\\.(' + alt12 + ')(com)?(net)?$'],
      ['second-level wildcard-dot enumeration 12',
        '\\.(' + ('co.uk co.jp com.br com.au co.nz co.za ' +
          'com.mx com.ar co.kr com.tr com.pl co.id')
          .split(' ').join('|') + ')$']]) {
    check('F4 H-1R4 legit narrow still accepted editor+raw+custom: ' + name,
      editorOk(['regexp:' + rx]) &&
      P.compileRoutingRules([{ type: 'field',
        domain: ['regexp:' + rx], outboundTag: 'direct' }]).rules.length === 1 &&
      buildCustom(['regexp:' + rx]).config.routing.rules.length === 2);
  }

  /* BUILD 2066 (2065 strict Low, H-1R3-L class): the three
   * record-only fail-safe accepts CLOSE in the FV-3 guard.
   * (a) uppercase-only regexp (core lowercases the domain,
   * pattern verbatim — dead), (b) leading/internal dead
   * whitespace atoms, (c) custom-only case-variant prefixes
   * and dotless: (core prefix parse case-sensitive; dotless
   * substr inserted RAW into ^[^.]*<substr>[^.]*$, so the
   * alternation injection is universal in the core, not
   * merely fail-safe). Judging-only normalization: compiled
   * tokens stay verbatim (locked below), legit narrow and
   * port-narrowed forms still build. */
  for (const [name, tok] of [
      ['uppercase class', 'regexp:\\.[A-Z]{2}$'],
      ['uppercase POSIX', 'regexp:\\.[[:upper:]]{2}$'],
      ['uppercase unicode', 'regexp:\\.\\p{Lu}{2}$'],
      ['leading space', 'regexp: \\.[a-z]{2}$'],
      ['leading tab', 'regexp:\t\\.[a-z]{2}$'],
      ['internal space', 'regexp:\\. [a-z]{2}$'],
      ['backslash-s atom', 'regexp:\\s\\.[a-z]{2}$'],
      ['bracket-s atom', 'regexp:[\\s]\\.[a-z]{2}$'],
      ['space class atom', 'regexp:[ ]\\.[a-z]{2}$'],
      ['enumeration internal space',
        'regexp:\\. (' + alt12 + ')$'],
      ['enumeration uppercase',
        'regexp:\\.(' + alt12.toUpperCase() + ')$'],
      ['negated uppercase stays universal (no i-flag narrowing)',
        'regexp:^[^A-Z]+\\.[a-z]{2}$']]) {
    check('2066 H-1R3-L fail-safe spelling refused editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: [tok], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: [tok], outboundTag: 'direct' }]),
        NAMED) &&
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  for (const [name, dom] of [
      ['REGEXP: prefix', ['REGEXP:\\.[a-z]{2}$']],
      ['ReGeXp: prefix', ['ReGeXp:\\.[a-z]{2}$']],
      ['space before colon', ['regexp :\\.[a-z]{2}$']],
      ['KEYWORD:. prefix', ['KEYWORD:.']],
      ['dotless alternation injection', ['dotless:x|[\\s\\S]*']],
      ['dotless ccTLD injection',
        ['dotless:a$|^[a-z]+\\x2e[a-z]{2}$']],
      ['DOTLESS: injection', ['DOTLESS:x|[\\s\\S]*']],
      ['12x domain: cc with space',
        cc58.slice(0, 12).map(c => 'domain: ' + c)],
      ['12x DOMAIN:CC',
        cc58.slice(0, 12).map(c => 'DOMAIN:' + c.toUpperCase())]]) {
    check('2066 H-1R3-L custom-only spelling refused custom: ' + name,
      throws(() => buildCustom(dom), CUSTOM_NAMED));
  }
  check('2066 H-1R3-L editor still refuses REGEXP:/dotless: by name',
    throws(() => P.compileRoutingRules(
      [{ domain: ['REGEXP:\\.[a-z]{2}$'], outboundTag: 'direct' }]),
      /bad domain/) &&
    throws(() => P.compileRoutingRules(
      [{ domain: ['dotless:foo'], outboundTag: 'direct' }]),
      /bad domain/));
  check('2066 H-1R3-L uppercase halves pooled across rules refused',
    throws(() => P.compileRoutingRules([
      { domain: ['regexp:\\.[A-M]{2}$'], outboundTag: 'direct' },
      { domain: ['regexp:\\.[N-Z]{2}$'], outboundTag: 'direct' }]),
      /catch-all across rules/));
  /* Negative controls: legit narrow in the same spellings,
   * single-label dotless, and port-narrowed universals. */
  for (const [name, tok] of [
      ['specific uppercase TLD', 'regexp:example\\.DE$'],
      ['specific uppercase host', 'regexp:^EXAMPLE\\.com$'],
      ['narrow dead-space pattern', 'regexp:foo bar\\.example\\.com$'],
      ['negated space class narrow', 'regexp:^[^ ]+\\.example\\.com$'],
      ['optional whitespace narrow', 'regexp:\\s*example\\.com$'],
      ['specific SLD uppercase enumeration',
        'regexp:^example\\.(' + alt12.toUpperCase() + ')$']]) {
    check('2066 H-1R3-L legit narrow still accepted editor+custom: ' + name,
      editorOk([tok]) &&
      buildCustom([tok]).config.routing.rules.length === 2);
  }
  for (const [name, tok] of [
      ['REGEXP: specific', 'REGEXP:example\\.com$'],
      ['FULL: specific', 'FULL:example.com'],
      ['Keyword: specific', 'Keyword:example'],
      ['dotless: single-label', 'dotless:'],
      ['dotless:foo single-label', 'dotless:foo'],
      ['dotless:localhost', 'dotless:localhost']]) {
    check('2066 H-1R3-L legit narrow still accepted custom: ' + name,
      buildCustom([tok]).config.routing.rules.length === 2);
  }
  check('2066 H-1R3-L port-443-narrowed spellings still build',
    P.compileRoutingRules([{ domain: ['regexp:\\.[A-Z]{2}$'],
      port: '443', outboundTag: 'direct' }]).rules.length === 1 &&
    buildCustomRules([{ type: 'field', domain: ['REGEXP:\\.[a-z]{2}$'],
      port: '443', outboundTag: 'direct' }])
      .config.routing.rules.length === 2 &&
    buildCustomRules([{ type: 'field', domain: ['dotless:x|[\\s\\S]*'],
      port: '443', outboundTag: 'direct' }])
      .config.routing.rules.length === 2);
  /* Judging-only: the compiled token is verbatim, never
   * rewritten to the normalized judging form. */
  check('2066 H-1R3-L compiled tokens verbatim (judging only)',
    P.compileRoutingRules([{ domain: ['regexp:\\.[A-Z]{2}$'],
      port: '443', outboundTag: 'direct' }])
      .rules[0].domain[0] === 'regexp:\\.[A-Z]{2}$' &&
    buildCustomRules([{ type: 'field', domain: ['REGEXP:example\\.com$'],
      outboundTag: 'direct' }])
      .config.routing.rules[0].domain[0] === 'REGEXP:example\\.com$');

  /* BUILD 2066 FA (adversarial H-1/H-2/LM-2/L-1): the
   * live ext geosite family and reverse-IP family, the
   * whitespace-escape/[^\S] dead atoms, and prefix-kind
   * spoofing (zero-width/space inside the kind, fullwidth
   * colon, double colon). Judged by core semantics
   * (rule_parser.go / ip_matcher.go): '!' parity toggles,
   * reverse-of-inverse is the named subset, one rule's
   * reverse list complements its UNION while pooled
   * cross-rule complements union, and an attr '!'
   * (cn@!cn) narrows. Legit narrow ext/geosite/geoip
   * subsets build beside every refusal. */
  const buildCustomIp = ip => buildCustomRules(
    [{ type: 'field', ip, outboundTag: 'direct' }]);
  for (const [name, tok] of [
      ['ext inverse', 'ext:geosite.dat:geolocation-!cn'],
      ['ext-domain inverse', 'ext-domain:geosite.dat:geolocation-!cn'],
      ['ext-site inverse', 'ext-site:geosite.dat:geolocation-!cn'],
      ['ext inverse @ads', 'ext:geosite.dat:geolocation-!cn@ads'],
      ['ext inverse uppercase', 'EXT:geosite.dat:GEOLOCATION-!CN'],
      ['ext inverse custom file', 'ext:custom.dat:geolocation-!cn'],
      ['ext double colon', 'ext::geosite.dat:geolocation-!cn'],
      ['ext fullwidth colons', 'ext：geosite.dat：geolocation-!cn'],
      ['ext zero-width kind', 'e\u200bxt:geosite.dat:geolocation-!cn'],
      ['ext-domain spaced hyphen',
        'ext - domain:geosite.dat:geolocation-!cn'],
      ['extdomain no hyphen', 'extdomain:geosite.dat:geolocation-!cn'],
      ['ext spaced file/code', 'ext: geosite.dat : geolocation-!cn'],
      ['geosite fullwidth bang', 'geosite:geolocation-！cn']]) {
    check('2066 FA H-1 ext geosite sole-direct refused custom: ' + name,
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  for (const [name, tok] of [
      ['ext cn', 'ext:geosite.dat:cn'],
      ['ext-domain cn', 'ext-domain:geosite.dat:cn'],
      ['ext-site ir', 'ext-site:geosite.dat:ir'],
      ['ext cn@ads', 'ext:geosite.dat:cn@ads'],
      ['ext cn@!cn attr narrows', 'ext:geosite.dat:cn@!cn'],
      ['geosite cn@!cn attr narrows', 'geosite:cn@!cn'],
      ['geosite cn@ads', 'geosite:cn@ads'],
      ['ext geolocation-cn', 'ext:geosite.dat:geolocation-cn'],
      ['ext category-ads-all', 'ext:geosite.dat:category-ads-all']]) {
    check('2066 FA H-1 legit narrow ext/geosite still builds custom: ' +
      name, buildCustom([tok]).config.routing.rules.length === 2);
  }
  check('2066 FA H-1 pooled narrow ext+geosite subsets build, ' +
    'port-443 inverse builds, editor refuses ext by name',
    buildCustom(['ext:geosite.dat:cn', 'ext-site:geosite.dat:ir',
      'geosite:cn']).config.routing.rules.length === 2 &&
    buildCustomRules([{ type: 'field',
      domain: ['ext:geosite.dat:geolocation-!cn'], port: '443',
      outboundTag: 'direct' }]).config.routing.rules.length === 2 &&
    throws(() => P.compileRoutingRules(
      [{ domain: ['ext:geosite.dat:cn'], outboundTag: 'direct' }]),
      /bad domain/));
  for (const [name, tok] of [
      ['!geoip:cn', '!geoip:cn'],
      ['!0.0.0.0/1', '!0.0.0.0/1'],
      ['ext-ip inverse code', 'ext-ip:geoip.dat:!cn'],
      ['ext inverse code', 'ext:geoip.dat:!cn'],
      ['triple bang geoip', '!!!geoip:cn'],
      ['reverse LAN CIDR', '!192.168.0.0/16'],
      ['reverse v6 half', '!::/1'],
      ['geoip inverse category', 'geoip:geolocation-!cn'],
      ['reverse private', '!geoip:private'],
      ['zero-width geoip kind', 'geo\u200bip:!cn'],
      ['fullwidth colon geoip', 'geoip：!cn'],
      ['double colon geoip', 'geoip::!cn'],
      ['fullwidth bang', '！geoip:cn'],
      ['spaced bang', '! geoip:cn'],
      ['ext-ip triple bang code', 'ext-ip:geoip.dat:!!!cn'],
      ['reverse single IP', '!8.8.8.8'],
      ['double bang inverse code', '!!geoip:!cn']]) {
    check('2066 FA H-2 reverse-IP sole-direct refused custom: ' + name,
      throws(() => buildCustomIp([tok]), CUSTOM_NAMED));
  }
  for (const [name, tok] of [
      ['geoip cn', 'geoip:cn'],
      ['!!geoip parity', '!!geoip:cn'],
      ['!geoip:!cn parity', '!geoip:!cn'],
      ['geoip:!!cn parity', 'geoip:!!cn'],
      ['ext-ip cn', 'ext-ip:geoip.dat:cn'],
      ['ext ir', 'ext:geoip.dat:ir'],
      ['reverse of inverse category', '!geoip:geolocation-!cn'],
      ['code reverse of inverse', 'geoip:!geolocation-!cn'],
      ['reverse /0 empty', '!0.0.0.0/0'],
      ['!!CIDR parity half', '!!0.0.0.0/1'],
      ['positive half split', '0.0.0.0/1'],
      ['positive LAN', '192.168.0.0/16'],
      ['fullwidth colon narrow', 'geoip：cn'],
      ['spaced kind narrow', 'geo ip:cn']]) {
    check('2066 FA H-2 legit narrow geoip/CIDR still builds custom: ' +
      name, buildCustomIp([tok]).config.routing.rules.length === 2);
  }
  check('2066 FA H-2 one-rule reverse union complements whole ' +
    '(empty/quarter builds, pooled pair refuses)',
    buildCustomIp(['!0.0.0.0/1', '!128.0.0.0/1'])
      .config.routing.rules.length === 2 &&
    buildCustomIp(['!0.0.0.0/2', '!64.0.0.0/2', '!128.0.0.0/2'])
      .config.routing.rules.length === 2 &&
    buildCustomIp(['!geoip:geolocation-!cn', '!geoip:ir'])
      .config.routing.rules.length === 2 &&
    buildCustomRules([
      { type: 'field', ip: ['!0.0.0.0/1', '!128.0.0.0/1'],
        outboundTag: 'direct' },
      { type: 'field', ip: ['geoip:cn'], outboundTag: 'direct' }])
      .config.routing.rules.length === 3 &&
    throws(() => buildCustomRules([
      { type: 'field', ip: ['!0.0.0.0/1'], outboundTag: 'direct' },
      { type: 'field', ip: ['!128.0.0.0/1'], outboundTag: 'direct' }]),
      CUSTOM_NAMED) &&
    /* Four rules, each complementing three /2s (sole
     * quarter, builds alone): pooled per-rule sets tile
     * the family; a flat token pool would complement the
     * union of all negated sets (empty) and build. */
    throws(() => buildCustomRules(
      [['!64.0.0.0/2', '!128.0.0.0/2', '!192.0.0.0/2'],
       ['!0.0.0.0/2', '!128.0.0.0/2', '!192.0.0.0/2'],
       ['!0.0.0.0/2', '!64.0.0.0/2', '!192.0.0.0/2'],
       ['!0.0.0.0/2', '!64.0.0.0/2', '!128.0.0.0/2']]
        .map(ip => ({ type: 'field', ip, outboundTag: 'direct' }))),
      /together match all traffic/) &&
    throws(() => buildCustomIp(['geoip:cn', '!geoip:cn']),
      CUSTOM_NAMED));
  check('2066 FA H-2 pooled narrow geoip subsets build, ' +
    'port-443 reverse builds, editor refuses reverse by name',
    buildCustomRules([
      { type: 'field', ip: ['geoip:cn'], outboundTag: 'direct' },
      { type: 'field', ip: ['ext-ip:geoip.dat:ir'],
        outboundTag: 'direct' }]).config.routing.rules.length === 3 &&
    buildCustomRules([{ type: 'field', ip: ['!geoip:cn'],
      port: '443', outboundTag: 'direct' }])
      .config.routing.rules.length === 2 &&
    throws(() => P.compileRoutingRules(
      [{ ip: ['!geoip:cn'], outboundTag: 'direct' }]), /bad IP/));
  for (const [name, tok] of [
      ['tab escape', 'regexp:\\t\\.[a-z]{2}$'],
      ['newline escape', 'regexp:\\n\\.[a-z]{2}$'],
      ['CR escape', 'regexp:\\r\\.[a-z]{2}$'],
      ['VT escape', 'regexp:\\v\\.[a-z]{2}$'],
      ['FF escape', 'regexp:\\f\\.[a-z]{2}$'],
      ['bell escape', 'regexp:\\a\\.[a-z]{2}$'],
      ['negated-S class', 'regexp:[^\\S]\\.[a-z]{2}$'],
      ['tab class', 'regexp:[\\t]\\.[a-z]{2}$'],
      ['tab-newline class', 'regexp:[\\t\\n]\\.[a-z]{2}$'],
      ['tab plus', 'regexp:\\t+\\.[a-z]{2}$'],
      ['negated-S plus', 'regexp:[^\\S]+\\.[a-z]{2}$'],
      ['grouped tab', 'regexp:(?:\\t)\\.[a-z]{2}$'],
      ['tab-CR range class', 'regexp:[\\t-\\r]\\.[a-z]{2}$'],
      ['hex tab', 'regexp:\\x09\\.[a-z]{2}$'],
      ['octal tab', 'regexp:\\011\\.[a-z]{2}$']]) {
    check('2066 FA LM-2 whitespace-escape sole-direct refused ' +
      'editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: [tok], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: [tok], outboundTag: 'direct' }]),
        NAMED) &&
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  check('2066 FA LM-2 pooled whitespace halves refused editor+custom',
    throws(() => P.compileRoutingRules([
      { domain: ['regexp:\\t\\.[a-m]{2}$'], outboundTag: 'direct' },
      { domain: ['regexp:\\t\\.[n-z]{2}$'], outboundTag: 'direct' }]),
      /catch-all across rules/) &&
    throws(() => buildCustomRules([
      { type: 'field', domain: ['regexp:\\t\\.[a-m]{2}$'],
        outboundTag: 'direct' },
      { type: 'field', domain: ['regexp:[^\\S]\\.[n-z]{2}$'],
        outboundTag: 'direct' }]), /together match all traffic/));
  check('2066 FA LM-2 enumeration with tab atom refused',
    throws(() => P.compileRoutingRules([{ domain: ['regexp:\\t\\.(' +
      alt12 + ')$'], outboundTag: 'direct' }]), NAMED));
  for (const [name, tok] of [
      ['tab specific', 'regexp:\\texample\\.com$'],
      ['negated-S specific', 'regexp:[^\\S]example\\.com$'],
      ['negated-s live class', 'regexp:^[^\\s]+\\.example\\.com$'],
      ['mixed class', 'regexp:[a-z\\t]+\\.example\\.com$'],
      ['optional whitespace', 'regexp:\\s*example\\.com$'],
      ['internal tab specific', 'regexp:foo\\tbar\\.example\\.com$']]) {
    check('2066 FA LM-2 legit narrow still builds editor+custom: ' +
      name, editorOk([tok]) &&
      buildCustom([tok]).config.routing.rules.length === 2);
  }
  check('2066 FA LM-2 port-443 whitespace ccTLD still builds',
    P.compileRoutingRules([{ domain: ['regexp:\\t\\.[a-z]{2}$'],
      port: '443', outboundTag: 'direct' }]).rules.length === 1);
  for (const [name, tok] of [
      ['zero-width in regexp', 'reg\u200bexp:\\.[a-z]{2}$'],
      ['space in regexp', 'reg exp:\\.[a-z]{2}$'],
      ['zero-width in dotless', 'dot\u200bless:x|[\\s\\S]*'],
      ['zero-width in geosite', 'geo\u200bsite:geolocation-!cn'],
      ['fullwidth colon', 'regexp：\\.[a-z]{2}$'],
      ['double colon', 'regexp::\\.[a-z]{2}$'],
      ['triple colon universal', 'regexp:::.*'],
      ['double colon keyword dot', 'keyword::.'],
      ['fullwidth kind+colon', 'ｒｅｇｅｘｐ：\\.[a-z]{2}$'],
      ['space in keyword', 'KEY WORD:.']]) {
    check('2066 FA L-1 prefix-kind spoof refused custom: ' + name,
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  for (const [name, tok] of [
      ['zero-width regexp specific', 'reg\u200bexp:example\\.com$'],
      ['fullwidth colon specific', 'regexp：example\\.com$'],
      ['double colon specific', 'regexp::example\\.com$'],
      ['zero-width geosite cn', 'geo\u200bsite:cn'],
      ['zero-width dotless foo', 'dot\u200bless:foo'],
      ['double colon domain specific', 'domain::example.com'],
      ['double colon keyword specific', 'keyword::example'],
      ['double colon full specific', 'full::example.com'],
      ['double colon single TLD', 'domain::de']]) {
    check('2066 FA L-1 legit narrow spoof spelling builds custom: ' +
      name, buildCustom([tok]).config.routing.rules.length === 2);
  }
  check('2066 FA L-1 pooled double-colon ccTLD enumeration refused',
    throws(() => buildCustom(
      cc58.slice(0, 12).map(c => 'domain::' + c)), CUSTOM_NAMED));
  /* Judging-only: ext/reverse/spoof tokens compile verbatim. */
  check('2066 FA compiled tokens verbatim (judging only)',
    buildCustom(['ext:geosite.dat:cn'])
      .config.routing.rules[0].domain[0] === 'ext:geosite.dat:cn' &&
    buildCustomIp(['!!geoip:cn'])
      .config.routing.rules[0].ip[0] === '!!geoip:cn' &&
    buildCustom(['regexp::example\\.com$'])
      .config.routing.rules[0].domain[0] === 'regexp::example\\.com$');

  /* BUILD 2066 GB (round-2 L-1R): the FA invisible/
   * homoglyph set was finite. Kind split by any Cf
   * format char / Mn-Me combining mark / blank filler,
   * Cyrillic/Greek homoglyph kind letters, colon
   * lookalikes U+FE55/U+02F8, ext-* minus variants and
   * mandatory invisible regexp atoms all judge like
   * their plain spellings; narrow same-spelling builds
   * beside every refusal, tokens verbatim. */
  for (const [name, tok] of [
      ['U+2063 in regexp', 'reg\u2063exp:\\.[a-z]{2}$'],
      ['U+180E in geosite', 'geo\u180esite:geolocation-!cn'],
      ['U+2063 in keyword', 'key\u2063word:.'],
      ['U+034F in regexp', 'reg\u034fexp:\\.[a-z]{2}$'],
      ['U+FE0F in regexp', 'reg\ufe0fexp:\\.[a-z]{2}$'],
      ['Cf tag in regexp', 'reg\u{e0061}exp:\\.[a-z]{2}$'],
      ['bidi control in regexp', 'reg\u202eexp:\\.[a-z]{2}$'],
      ['combining accent in regexp', 'reg\u0301exp:\\.[a-z]{2}$'],
      ['enclosing mark in regexp', 'reg\u20ddexp:\\.[a-z]{2}$'],
      ['Hangul filler in regexp', 'reg\u3164exp:\\.[a-z]{2}$'],
      ['braille blank in regexp', 'reg\u2800exp:\\.[a-z]{2}$'],
      ['Cyrillic e in regexp', 'r\u0435gexp:\\.[a-z]{2}$'],
      ['Cyrillic e in geosite', 'g\u0435osit\u0435:geolocation-!cn'],
      ['Cyrillic e in keyword', 'k\u0435yword:.'],
      ['Greek epsilon in regexp', 'r\u03b5gexp:\\.[a-z]{2}$'],
      ['small colon U+FE55', 'regexp\ufe55\\.[a-z]{2}$'],
      ['raised colon U+02F8', 'regexp\u02f8\\.[a-z]{2}$'],
      ['Armenian colon U+0589', 'regexp\u0589\\.[a-z]{2}$'],
      ['two-dot U+205A', 'regexp\u205a\\.[a-z]{2}$'],
      ['mixed small+plain colon', 'regexp\ufe55:\\.[a-z]{2}$'],
      ['ext U+2212 domain inverse',
        'ext\u2212domain:geosite.dat:geolocation-!cn'],
      ['ext U+FE63 domain inverse',
        'ext\ufe63domain:geosite.dat:geolocation-!cn'],
      ['ext U+2043 site inverse',
        'ext\u2043site:geosite.dat:geolocation-!cn'],
      ['small bang inverse geosite', 'geosite:geolocation\ufe57cn'],
      ['keyword dot invisible pad', 'keyword:.\u2063'],
      ['keyword invisible pad single', 'keyword:\u2063a'],
      ['quantified pad in regexp kind', 'reg\u2063+exp:\\.[a-z]{2}$'],
      ['keyword dot quantified pad', 'keyword:.\u2063+']]) {
    check('2066 GB L-1R invisible/homoglyph sole-direct refused ' +
      'custom: ' + name,
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  for (const [name, tok] of [
      ['ext U+2212 ip inverse code', 'ext\u2212ip:geoip.dat:!cn'],
      ['ext U+FE63 ip inverse code', 'ext\ufe63ip:geoip.dat:!cn'],
      ['Cyrillic e in geoip', 'g\u0435oip:!cn'],
      ['U+2063 in geoip', 'geo\u2063ip:!cn'],
      ['small colon geoip', 'geoip\ufe55!cn'],
      ['invisible pad after bang', '!\u2063geoip:cn']]) {
    check('2066 GB L-1R invisible/homoglyph reverse-IP refused ' +
      'custom: ' + name,
      throws(() => buildCustomIp([tok]), CUSTOM_NAMED));
  }
  for (const [name, tok] of [
      ['U+2063 regexp specific', 'reg\u2063exp:example\\.com$'],
      ['U+180E geosite cn', 'geo\u180esite:cn'],
      ['U+FE0F regexp specific', 'reg\ufe0fexp:example\\.com$'],
      ['Cf tag regexp specific', 'reg\u{e0061}exp:example\\.com$'],
      ['Cyrillic regexp specific', 'r\u0435gexp:example\\.com$'],
      ['Greek regexp specific', 'r\u03b5gexp:example\\.com$'],
      ['Cyrillic geosite cn', 'g\u0435osite:cn'],
      ['small colon specific', 'regexp\ufe55example\\.com$'],
      ['raised colon specific', 'regexp\u02f8example\\.com$'],
      ['ext minus cn', 'ext\u2212domain:geosite.dat:cn'],
      ['ext minus cn@ads', 'ext\u2212domain:geosite.dat:cn@ads'],
      ['small-at attr narrows', 'geosite:cn\ufe6b!cn'],
      ['keyword invisible pad specific', 'keyword:exam\u2063ple'],
      ['domain invisible pad specific', 'domain:example\u2063.com'],
      ['domain Cyrillic single TLD', 'domain:d\u0435'],
      ['quantified pad regexp specific', 'reg\u2063+exp:example\\.com$']]) {
    check('2066 GB L-1R legit narrow same spelling builds custom: ' +
      name, buildCustom([tok]).config.routing.rules.length === 2);
  }
  for (const [name, tok] of [
      ['ext minus ip cn', 'ext\u2212ip:geoip.dat:cn'],
      ['Cyrillic geoip cn', 'g\u0435oip:cn'],
      ['small colon geoip cn', 'geoip\ufe55cn'],
      ['bang parity invisible pad', '!\u2063!geoip:cn']]) {
    check('2066 GB L-1R legit narrow IP same spelling builds ' +
      'custom: ' + name,
      buildCustomIp([tok]).config.routing.rules.length === 2);
  }
  check('2066 GB L-1R pooled Cyrillic/padded ccTLD enumeration ' +
    'refused, 11 narrow build',
    throws(() => buildCustom(cc58.slice(0, 12).map(c =>
      'domain:' + c[0] + (c[1] === 'e' ? '\u0435' : c[1]))),
      CUSTOM_NAMED) &&
    throws(() => buildCustom(
      cc58.slice(0, 12).map(c => c + '\u2063')), CUSTOM_NAMED) &&
    buildCustom(cc58.slice(0, 11).map(c => 'domain:' + c))
      .config.routing.rules.length === 2);
  for (const [name, tok] of [
      ['U+180E atom', 'regexp:\u180e\\.[a-z]{2}$'],
      ['U+2063 atom', 'regexp:\u2063\\.[a-z]{2}$'],
      ['U+034F atom', 'regexp:\u034f\\.[a-z]{2}$'],
      ['U+FE0F atom', 'regexp:\ufe0f\\.[a-z]{2}$'],
      ['invisible class', 'regexp:[\u2063\u180e]\\.[a-z]{2}$'],
      ['variation-selector range', 'regexp:[\ufe00-\ufe0f]\\.[a-z]{2}$'],
      ['invisible alternation group',
        'regexp:(?:\u2063|\ufe0f)\\.[a-z]{2}$'],
      ['invisible plus', 'regexp:\u2063+\\.[a-z]{2}$'],
      ['invisible exact count', 'regexp:\u2063{2}\\.[a-z]{2}$'],
      ['hex invisible', 'regexp:\\x{2063}\\.[a-z]{2}$'],
      ['hex invisible class', 'regexp:[\\x{2063}]\\.[a-z]{2}$'],
      ['internal invisible class', 'regexp:\\.[\u2063][a-z]{2}$'],
      ['trailing invisible', 'regexp:\\.[a-z]{2}\u2063$']]) {
    check('2066 GB L-1R mandatory invisible atom refused ' +
      'editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: [tok], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: [tok], outboundTag: 'direct' }]),
        NAMED) &&
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  check('2066 GB L-1R pooled invisible halves + enumeration ' +
    'refused editor+custom',
    throws(() => P.compileRoutingRules([
      { domain: ['regexp:\u2063\\.[a-m]{2}$'], outboundTag: 'direct' },
      { domain: ['regexp:\ufe0f\\.[n-z]{2}$'], outboundTag: 'direct' }]),
      /catch-all across rules/) &&
    throws(() => buildCustomRules([
      { type: 'field', domain: ['regexp:\u2063\\.[a-m]{2}$'],
        outboundTag: 'direct' },
      { type: 'field', domain: ['regexp:\u034f\\.[n-z]{2}$'],
        outboundTag: 'direct' }]), /together match all traffic/) &&
    throws(() => P.compileRoutingRules([{ domain: ['regexp:\u2063\\.(' +
      alt12 + ')$'], outboundTag: 'direct' }]), NAMED));
  for (const [name, tok] of [
      ['invisible specific', 'regexp:\u2063example\\.com$'],
      ['combining cafe specific', 'regexp:cafe\u0301\\.example\\.com$'],
      ['combining e ccTLD narrow', 'regexp:e\u0301\\.[a-z]{2}$'],
      ['mixed invisible class', 'regexp:[a\u2063]\\.[a-z]{2}$'],
      ['optional invisible specific', 'regexp:\u2063*example\\.com$']]) {
    check('2066 GB L-1R legit narrow invisible atom builds ' +
      'editor+custom: ' + name, editorOk([tok]) &&
      buildCustom([tok]).config.routing.rules.length === 2);
  }
  check('2066 GB L-1R negated invisible class stays live (refused), ' +
    'port-443 invisible ccTLD builds',
    throws(() => P.compileRoutingRules(
      [{ domain: ['regexp:[^\u2063]\\.[a-z]{2}$'],
        outboundTag: 'direct' }]), NAMED) &&
    P.compileRoutingRules([{ domain: ['regexp:\u2063\\.[a-z]{2}$'],
      port: '443', outboundTag: 'direct' }]).rules.length === 1);
  /* Judging-only: invisible/homoglyph tokens verbatim. */
  check('2066 GB compiled tokens verbatim (judging only)',
    buildCustom(['reg\u2063exp:example\\.com$'])
      .config.routing.rules[0].domain[0] ===
        'reg\u2063exp:example\\.com$' &&
    buildCustom(['r\u0435gexp:example\\.com$'])
      .config.routing.rules[0].domain[0] ===
        'r\u0435gexp:example\\.com$' &&
    buildCustom(['regexp\ufe55example\\.com$'])
      .config.routing.rules[0].domain[0] ===
        'regexp\ufe55example\\.com$' &&
    buildCustom(['ext\u2212domain:geosite.dat:cn'])
      .config.routing.rules[0].domain[0] ===
        'ext\u2212domain:geosite.dat:cn' &&
    P.compileRoutingRules(
      [{ domain: ['regexp:\u2063example\\.com$'],
        outboundTag: 'direct' }]).rules[0].domain[0] ===
        'regexp:\u2063example\\.com$');

  /* BUILD 2066 HB (round-3 L-1R2): the GB bound
   * under-stated the fail-safe accept set. Cc/DEL/
   * NEL/U+00B7/private-use kind splits, script-g,
   * circled/modifier kinds, colon U+02D1/U+16EC/
   * U+00F7, ext dash U+FE58/U+2E3A, inverted/double
   * bang and lazy/possessive quantifier pad judge
   * like their plain spellings; narrow same-spelling
   * builds beside every refusal, tokens verbatim,
   * double-bang parity cancels. */
  for (const [name, tok] of [
      ['Cc U+0001 in regexp', 'reg\u0001exp:\\.[a-z]{2}$'],
      ['DEL U+007F in regexp', 'reg\u007fexp:\\.[a-z]{2}$'],
      ['NEL U+0085 in regexp', 'reg\u0085exp:\\.[a-z]{2}$'],
      ['middle dot U+00B7 in regexp', 'reg\u00b7exp:\\.[a-z]{2}$'],
      ['private-use U+E000 in regexp', 'reg\ue000exp:\\.[a-z]{2}$'],
      ['astral private-use in regexp',
        'reg\u{f0000}exp:\\.[a-z]{2}$'],
      ['unassigned U+0378 in regexp', 'reg\u0378exp:\\.[a-z]{2}$'],
      ['script-g regexp', 're\u0261exp:\\.[a-z]{2}$'],
      ['script-g geosite', '\u0261eosite:geolocation-!cn'],
      ['circled kind',
        '\u24e1\u24d4\u24d6\u24d4\u24e7\u24df:\\.[a-z]{2}$'],
      ['circled capital kind',
        '\u24c7\u24ba\u24bc\u24ba\u24cd\u24c5:\\.[a-z]{2}$'],
      ['modifier kind',
        '\u02b3\u1d49\u1d4d\u1d49\u02e3\u1d56:\\.[a-z]{2}$'],
      ['modifier capital kind',
        '\u1d3f\u1d31\u1d33\u1d31\u02e3\u1d3e:\\.[a-z]{2}$'],
      ['small-capital kind',
        '\u0280\u1d07\u0262\u1d07x\u1d18:\\.[a-z]{2}$'],
      ['parenthesized kind',
        '\u24ad\u24a0\u24a2\u24a0\u24b3\u24ab:\\.[a-z]{2}$'],
      ['colon U+02D1', 'regexp\u02d1\\.[a-z]{2}$'],
      ['colon U+16EC', 'regexp\u16ec\\.[a-z]{2}$'],
      ['colon U+00F7', 'regexp\u00f7\\.[a-z]{2}$'],
      ['ext U+FE58 domain inverse',
        'ext\ufe58domain:geosite.dat:geolocation-!cn'],
      ['ext U+2E3A domain inverse',
        'ext\u2e3adomain:geosite.dat:geolocation-!cn'],
      ['ext U+FE58 site inverse',
        'ext\ufe58site:geosite.dat:geolocation-!cn'],
      ['inverted bang geosite', 'geosite:geolocation\u00a1cn'],
      ['double bang geosite', 'geosite:geolocation\u203ccn'],
      ['lazy pad in regexp kind', 'reg\u2063+?exp:\\.[a-z]{2}$'],
      ['lazy brace pad in regexp kind',
        'reg\u2063{1,2}?exp:\\.[a-z]{2}$'],
      ['possessive pad in regexp kind',
        'reg\u2063++exp:\\.[a-z]{2}$'],
      ['possessive brace pad in regexp kind',
        'reg\u2063{1,2}+exp:\\.[a-z]{2}$'],
      ['keyword dot lazy pad', 'keyword:.\u2063+?'],
      ['keyword dot possessive pad', 'keyword:.\u2063++'],
      ['keyword dot Cc pad', 'keyword:.\u0001'],
      ['keyword dot private-use pad', 'keyword:.\ue000'],
      ['keyword dot middle-dot pad', 'keyword:.\u00b7'],
      ['keyword circled single', 'keyword:\u24d4'],
      ['long lazy pad (no ReDoS)',
        'reg' + '\u2063+?'.repeat(60) + 'exp:\\.[a-z]{2}$']]) {
    check('2066 HB L-1R2 widened fold sole-direct refused ' +
      'custom: ' + name,
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  for (const [name, tok] of [
      ['script-g geoip', '\u0261eoip:!cn'],
      ['circled geoip', '\u24d6\u24d4\u24de\u24d8\u24df:!cn'],
      ['modifier geoip', '\u1d4d\u1d49\u1d52\u2071\u1d56:!cn'],
      ['colon U+02D1 geoip', 'geoip\u02d1!cn'],
      ['colon U+00F7 geoip', 'geoip\u00f7!cn'],
      ['ext U+FE58 ip inverse', 'ext\ufe58ip:geoip.dat:!cn'],
      ['ext U+2E3A ip inverse', 'ext\u2e3aip:geoip.dat:!cn'],
      ['inverted bang geoip', '\u00a1geoip:cn'],
      ['inverted bang code', 'geoip:\u00a1cn'],
      ['Cc in geoip', 'geo\u0001ip:!cn'],
      ['private-use in geoip', 'geo\ue000ip:!cn'],
      ['lazy pad in geoip', 'geo\u2063+?ip:!cn']]) {
    check('2066 HB L-1R2 widened fold reverse-IP refused ' +
      'custom: ' + name,
      throws(() => buildCustomIp([tok]), CUSTOM_NAMED));
  }
  for (const [name, tok] of [
      ['Cc regexp specific', 'reg\u0001exp:example\\.com$'],
      ['private-use regexp specific', 'reg\ue000exp:example\\.com$'],
      ['script-g regexp specific', 're\u0261exp:example\\.com$'],
      ['circled regexp specific',
        '\u24e1\u24d4\u24d6\u24d4\u24e7\u24df:example\\.com$'],
      ['modifier regexp specific',
        '\u02b3\u1d49\u1d4d\u1d49\u02e3\u1d56:example\\.com$'],
      ['colon U+02D1 specific', 'regexp\u02d1example\\.com$'],
      ['ext U+FE58 cn', 'ext\ufe58domain:geosite.dat:cn'],
      ['ext U+2E3A cn', 'ext\u2e3adomain:geosite.dat:cn'],
      ['lazy pad regexp specific', 'reg\u2063+?exp:example\\.com$'],
      ['possessive pad regexp specific',
        'reg\u2063++exp:example\\.com$'],
      ['keyword middle-dot specific', 'keyword:exam\u00b7ple'],
      ['keyword private-use specific', 'keyword:exam\ue000ple'],
      ['keyword modifier specific', 'keyword:\u1d49xample'],
      ['inverted-bang attr narrows', 'geosite:cn@\u00a1cn'],
      ['Mc keyword specific (bound residual)',
        'keyword:\u0915\u093e\u092e']]) {
    check('2066 HB L-1R2 legit narrow same spelling builds ' +
      'custom: ' + name,
      buildCustom([tok]).config.routing.rules.length === 2);
  }
  for (const [name, tok] of [
      ['script-g geoip cn', '\u0261eoip:cn'],
      ['double bang parity', '\u203cgeoip:cn'],
      ['double bang code parity', 'geoip:\u203ccn'],
      ['inverted bang parity', '\u00a1\u00a1geoip:cn'],
      ['ext U+FE58 ip cn', 'ext\ufe58ip:geoip.dat:cn']]) {
    check('2066 HB L-1R2 legit narrow IP same spelling builds ' +
      'custom: ' + name,
      buildCustomIp([tok]).config.routing.rules.length === 2);
  }
  check('2066 HB L-1R2 pooled circled/padded ccTLD ' +
    'enumeration refused, 11 narrow build',
    throws(() => buildCustom(cc58.slice(0, 12).map(c =>
      'domain:' + String.fromCodePoint(0x24d0 + c.charCodeAt(0) - 97) +
      String.fromCodePoint(0x24d0 + c.charCodeAt(1) - 97))),
      CUSTOM_NAMED) &&
    throws(() => buildCustom(
      cc58.slice(0, 12).map(c => 'domain:' + c + '\ue000')),
      CUSTOM_NAMED) &&
    throws(() => buildCustom(
      cc58.slice(0, 12).map(c => 'domain:' + c + '\u00b7')),
      CUSTOM_NAMED) &&
    buildCustom(cc58.slice(0, 11).map(c => 'domain:' + c))
      .config.routing.rules.length === 2);
  for (const [name, tok] of [
      ['NEL atom', 'regexp:\u0085\\.[a-z]{2}$'],
      ['private-use atom', 'regexp:\ue000\\.[a-z]{2}$'],
      ['middle-dot atom', 'regexp:\u00b7\\.[a-z]{2}$'],
      ['unassigned atom', 'regexp:\u0378\\.[a-z]{2}$'],
      ['private-use class', 'regexp:[\ue000\u00b7]\\.[a-z]{2}$']]) {
    check('2066 HB L-1R2 mandatory widened atom refused ' +
      'editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: [tok], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: [tok], outboundTag: 'direct' }]),
        NAMED) &&
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  check('2066 HB L-1R2 pooled widened halves refused, ' +
    'negated circled/private-use class stays live (refused), ' +
    'possessive narrow atom builds',
    throws(() => P.compileRoutingRules([
      { domain: ['regexp:\ue000\\.[a-m]{2}$'],
        outboundTag: 'direct' },
      { domain: ['regexp:\u00b7\\.[n-z]{2}$'],
        outboundTag: 'direct' }]), /catch-all across rules/) &&
    throws(() => buildCustom(
      ['regexp:[^\u24d0-\u24e9]\\.[a-z]{2}$']), CUSTOM_NAMED) &&
    throws(() => buildCustom(
      ['regexp:[^\ue000]\\.[a-z]{2}$']), CUSTOM_NAMED) &&
    buildCustom(['regexp:\u2063++example\\.com$'])
      .config.routing.rules.length === 2);
  /* Possessive atoms: RE2-valid, JS-invalid — the
   * editor validator refuses the spelling outright
   * (fail-safe, pre-existing); the custom guard
   * judges it, refusing the catch-all and building
   * the narrow rule above. */
  check('2066 HB L-1R2 possessive atom/enumeration refused ' +
    'custom, editor refuses spelling',
    throws(() => buildCustom(
      ['regexp:\u2063++\\.[a-z]{2}$']), CUSTOM_NAMED) &&
    throws(() => buildCustom(
      ['regexp:\\.(d++e|f++r|i++t|e++s|n++l|b++e|c++h|a++t|' +
       'p++l|s++e|n++o|d++k)$']), CUSTOM_NAMED) &&
    throws(() => P.compileRoutingRules(
      [{ domain: ['regexp:\u2063++\\.[a-z]{2}$'],
        outboundTag: 'direct' }]), /does not compile/));
  /* Judging-only: widened-fold tokens verbatim. */
  check('2066 HB compiled tokens verbatim (judging only)',
    buildCustom(['\u24e1\u24d4\u24d6\u24d4\u24e7\u24df:example\\.com$'])
      .config.routing.rules[0].domain[0] ===
        '\u24e1\u24d4\u24d6\u24d4\u24e7\u24df:example\\.com$' &&
    buildCustom(['re\u0261exp:example\\.com$'])
      .config.routing.rules[0].domain[0] ===
        're\u0261exp:example\\.com$' &&
    buildCustom(['ext\ufe58domain:geosite.dat:cn'])
      .config.routing.rules[0].domain[0] ===
        'ext\ufe58domain:geosite.dat:cn' &&
    buildCustomIp(['\u203cgeoip:cn'])
      .config.routing.rules[0].ip[0] === '\u203cgeoip:cn');

  /* BUILD 2066 IA (round-4 L-1R3): parenthesized-
   * capital kind block U+1F110-U+1F129 joins the
   * enclosed sets and modifier letters (Lm) fold into
   * the gap — non-foldable Lm (U+02BC/U+02B9/U+02C8/
   * U+A71B/U+02BB) is padding in kind, literal rest
   * and mandatory atom; foldable Lm (ʰ ᴰ ᵉ ᶜ ᶠ ᶻ ꟱,
   * outlined capitals) spells its letter, literal
   * rests folding before the strip so modifier-
   * spelled narrows keep building. Narrow same-
   * spelling builds beside every refusal, tokens
   * verbatim, bound residuals build as named. */
  const parenCap = s => [...s].map(c =>
    String.fromCodePoint(0x1f110 + c.charCodeAt(0) - 65)).join('');
  const outlined = s => [...s].map(c =>
    String.fromCodePoint(0x1ccd6 + c.charCodeAt(0) - 65)).join('');
  for (const [name, tok] of [
      ['paren-cap regexp', parenCap('REGEXP') + ':\\.[a-z]{2}$'],
      ['paren-cap geosite inverse',
        parenCap('GEOSITE') + ':geolocation-!cn'],
      ['paren-cap keyword dot', parenCap('KEYWORD') + ':.'],
      ['paren-cap ext inverse',
        parenCap('EXT') + ':geosite.dat:geolocation-!cn'],
      ['outlined regexp', outlined('REGEXP') + ':\\.[a-z]{2}$'],
      ['Lm U+02BC in regexp', 'reg\u02bcexp:\\.[a-z]{2}$'],
      ['Lm U+02B9 in regexp', 'reg\u02b9exp:\\.[a-z]{2}$'],
      ['Lm U+02C8 in regexp', 'reg\u02c8exp:\\.[a-z]{2}$'],
      ['Lm U+A71B in regexp', 'reg\ua71bexp:\\.[a-z]{2}$'],
      ['Lm U+02BB in geosite', 'geo\u02bbsite:geolocation-!cn'],
      ['Lm in ext-domain', 'ext\u02bcdomain:geosite.dat:geolocation-!cn'],
      ['Lm in geosite inverse code', 'geosite:geolocation\u02bc!cn'],
      ['Lm before kind', '\u02bcregexp:\\.[a-z]{2}$'],
      ['Lm before colon', 'regexp\u02bc:\\.[a-z]{2}$'],
      ['keyword dot Lm pad', 'keyword:.\u02bc'],
      ['keyword dot Lm lazy pad', 'keyword:.\u02bc+?'],
      ['keyword dot Lm possessive pad', 'keyword:.\ua71b++'],
      ['keyword Lm only', 'keyword:\u02bc\u02b9'],
      ['long Lm pad (no ReDoS)',
        'reg' + '\u02bc+?'.repeat(60) + 'exp:\\.[a-z]{2}$']]) {
    check('2066 IA L-1R3 paren-cap/Lm sole-direct refused ' +
      'custom: ' + name,
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  for (const [name, tok] of [
      ['paren-cap geoip inverse', parenCap('GEOIP') + ':!cn'],
      ['Lm in geoip', 'geo\u02bcip:!cn'],
      ['Lm before bang geoip', '\u02bc!geoip:cn'],
      ['Lm after bang geoip', '!\u02bcgeoip:cn'],
      ['Lm code bang geoip', 'geoip:\u02bc!cn'],
      ['Lm in geoip inverse code', 'geoip:!c\u02bcn']]) {
    check('2066 IA L-1R3 paren-cap/Lm reverse-IP refused ' +
      'custom: ' + name,
      throws(() => buildCustomIp([tok]), CUSTOM_NAMED));
  }
  for (const [name, tok] of [
      ['paren-cap regexp specific',
        parenCap('REGEXP') + ':example\\.com$'],
      ['paren-cap geosite cn', parenCap('GEOSITE') + ':cn'],
      ['paren-cap keyword specific', parenCap('KEYWORD') + ':example'],
      ['outlined regexp specific',
        outlined('REGEXP') + ':example\\.com$'],
      ['Lm split regexp specific', 'reg\u02bcexp:example\\.com$'],
      ['modifier kind specific',
        '\u02b3\u1d49\u1d4d\u1d49\u02e3\u1d56:example\\.com$'],
      ['modifier keyword example',
        'keyword:\u1d49\u02e3\u1d43\u1d50\u1d43\u02e1\u1d49'],
      ['modifier domain DE single', 'domain:\u1d30\u1d31'],
      ['bare modifier DE single', '\u1d30\u1d31'],
      ['geosite modifier cn', 'geosite:\u1d9c\u207f'],
      ['full modifier-f specific', '\u1da0ull:example.com'],
      ['keyword modifier-s specific', 'keyword:\ua7f1pecific'],
      ['keyword okina word', 'keyword:hawai\u02bbi'],
      ['keyword Lm specific', 'keyword:exam\u02bcple'],
      ['domain okina specific', 'domain:hawai\u02bbi.example.com'],
      ['regexp okina specific',
        'regexp:^hawai\u02bbi\\.example\\.com$'],
      ['foldable Lm kind split (bound residual)',
        'reg\u02b0exp:\\.[a-z]{2}$'],
      ['foldable Lm keyword dot (bound residual)',
        'keyword:.\u02b0'],
      ['repeated modifier kind fail (bound, no ReDoS)',
        '\u02b3\u1d49\u1d4d\u1d49\u02e3\u1d56'.repeat(20) +
        '!:\\.[a-z]{2}$']]) {
    check('2066 IA L-1R3 legit narrow same spelling builds ' +
      'custom: ' + name,
      buildCustom([tok]).config.routing.rules.length === 2);
  }
  for (const [name, tok] of [
      ['paren-cap geoip cn', parenCap('GEOIP') + ':cn'],
      ['Lm geoip cn', 'geo\u02bcip:cn'],
      ['geoip modifier cn', 'geoip:\u1d9c\u207f']]) {
    check('2066 IA L-1R3 legit narrow IP same spelling builds ' +
      'custom: ' + name,
      buildCustomIp([tok]).config.routing.rules.length === 2);
  }
  const modLetter = { a: '\u1d43', b: '\u1d47', c: '\u1d9c',
    d: '\u1d48', e: '\u1d49', f: '\u1da0', g: '\u1d4d',
    h: '\u02b0', i: '\u2071', j: '\u02b2', k: '\u1d4f',
    l: '\u02e1', m: '\u1d50', n: '\u207f', o: '\u1d52',
    p: '\u1d56', r: '\u02b3', s: '\u02e2', t: '\u1d57',
    u: '\u1d58', v: '\u1d5b', w: '\u02b7', x: '\u02e3',
    y: '\u02b8', z: '\u1dbb' };
  const modCc = c => [...c].map(x => modLetter[x]).join('');
  check('2066 IA L-1R3 pooled Lm/modifier ccTLD enumeration ' +
    'refused, 11 narrow build',
    throws(() => buildCustom(cc58.slice(0, 12).map(c =>
      'domain:' + c[0] + '\u02bc' + c[1])), CUSTOM_NAMED) &&
    throws(() => buildCustom(cc58.slice(0, 12).map(c =>
      'domain:' + modCc(c))), CUSTOM_NAMED) &&
    throws(() => buildCustom(cc58.slice(0, 12).map(modCc)),
      CUSTOM_NAMED) &&
    throws(() => buildCustom(cc58.slice(0, 12).map(c =>
      c === 'se' ? 'domain:\ua7f1e' : 'domain:' + c)),
      CUSTOM_NAMED) &&
    buildCustom(cc58.slice(0, 11).map(c => 'domain:' + modCc(c)))
      .config.routing.rules.length === 2);
  for (const [name, tok] of [
      ['Lm atom', 'regexp:\u02bc\\.[a-z]{2}$'],
      ['Lm class', 'regexp:[\u02bc\u02b9]\\.[a-z]{2}$'],
      ['Lm hex atom', 'regexp:\\x{2bc}\\.[a-z]{2}$'],
      ['foldable Lm atom', 'regexp:\u1d49\\.[a-z]{2}$']]) {
    check('2066 IA L-1R3 mandatory Lm atom refused ' +
      'editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: [tok], outboundTag: 'direct' }]), NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: [tok], outboundTag: 'direct' }]),
        NAMED) &&
      throws(() => buildCustom([tok]), CUSTOM_NAMED));
  }
  check('2066 IA L-1R3 pooled Lm halves + enumeration refused, ' +
    'negated Lm class stays live (refused)',
    throws(() => P.compileRoutingRules([
      { domain: ['regexp:\u02bc\\.[a-m]{2}$'],
        outboundTag: 'direct' },
      { domain: ['regexp:\ua71b\\.[n-z]{2}$'],
        outboundTag: 'direct' }]), /catch-all across rules/) &&
    throws(() => buildCustom(
      ['regexp:\\.(d\u02bce|f\u02bcr|i\u02bct|e\u02bcs|n\u02bcl|' +
       'b\u02bce|c\u02bch|a\u02bct|p\u02bcl|s\u02bce|n\u02bco|' +
       'd\u02bck)$']), CUSTOM_NAMED) &&
    throws(() => buildCustom(
      ['regexp:[^\u02bc]\\.[a-z]{2}$']), CUSTOM_NAMED));
  /* Judging-only: paren-cap/Lm tokens verbatim. */
  check('2066 IA compiled tokens verbatim (judging only)',
    buildCustom([parenCap('REGEXP') + ':example\\.com$'])
      .config.routing.rules[0].domain[0] ===
        parenCap('REGEXP') + ':example\\.com$' &&
    buildCustom(['reg\u02bcexp:example\\.com$'])
      .config.routing.rules[0].domain[0] ===
        'reg\u02bcexp:example\\.com$' &&
    buildCustom(['keyword:\u1d49xample'])
      .config.routing.rules[0].domain[0] ===
        'keyword:\u1d49xample' &&
    buildCustomIp([parenCap('GEOIP') + ':cn'])
      .config.routing.rules[0].ip[0] === parenCap('GEOIP') + ':cn');

  /* BUILD 2067 (2066 strict Low B-1): empty/malformed
   * rests refuse by name in judging + editor geosite/
   * geoip validators; narrow neighbours build beside
   * every refusal, tokens verbatim. Malformed is not
   * coverage: port-narrowed/proxy/beside-narrow also
   * refuse (unlike valid inverse/untranslatable). */
  const EMPTY_NAMED =
    /empty or malformed rest \(empty code, attribute or file, or a ':' inside a code\/attribute segment\)/;
  const EDITOR_NAMED =
    /bad (domain|geosite token|geoip token|IP)|empty or malformed rest/;
  for (const [name, tok] of [
      ['domain empty', 'domain:'], ['full empty', 'full:'],
      ['domain dot', 'domain:.'], ['full dot', 'full:.'],
      ['domain dots', 'domain:..'], ['full dots', 'full:..'],
      ['domain space rest', 'domain: '],
      ['domain ZWSP rest', 'domain:\u200b'],
      ['domain modifier rest', 'domain:\u02bc'],
      ['full ZWSP rest', 'full:\u200b'],
      ['domain gap dots', 'domain:.\u200b.'],
      ['geosite empty', 'geosite:'],
      ['geosite empty code @ads', 'geosite:@ads'],
      ['geosite bare @', 'geosite:@'],
      ['geosite empty attr', 'geosite:cn@'],
      ['geosite double @', 'geosite:cn@@ads'],
      ['geosite trailing @', 'geosite:cn@ads@'],
      ['geosite gap attr', 'geosite:cn@\u200b'],
      ['geosite gap rest', 'geosite:\u200b'],
      ['geosite space @ads', 'geosite: @ads'],
      ['ext empty code', 'ext:geosite.dat:'],
      ['ext empty file', 'ext::cn'],
      ['ext space file', 'ext: :cn'],
      ['ext ZWSP file', 'ext:\u200b:cn'],
      ['ext empty code @ads', 'ext:geosite.dat:@ads'],
      ['ext empty attr', 'ext:geosite.dat:cn@'],
      ['ext no file:code split', 'ext:geosite.dat'],
      ['ext-domain empty code', 'ext-domain:geosite.dat:'],
      ['ext-site empty file', 'ext-site::cn'],
      ['uppercase DOMAIN empty', 'DOMAIN:'],
      ['fullwidth domain empty', '\uff44\uff4f\uff4d\uff41\uff49\uff4e\uff1a'],
      ['gap-split domain empty', 'dom\u200bain:'],
      ['fullwidth colon gap rest', 'domain\uff1a\u200b'],
      ['gap-split geosite @ads', 'geo\u200bsite:@ads'],
      ['fullwidth geosite @ads', 'geosite\uff1a\uff20ads'],
      ['fullwidth empty attr', 'geosite:cn\uff20'],
      ['small-at empty attr', 'geosite:cn\ufe6b'],
      ['long ZWSP rest (no ReDoS)',
        'domain:' + '\u200b'.repeat(2000)]]) {
    check('2067 B-1 empty/malformed domain rest refused ' +
      'editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: [tok], outboundTag: 'direct' }]), EDITOR_NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: [tok], outboundTag: 'direct' }]),
        EDITOR_NAMED) &&
      throws(() => buildCustom([tok]), EMPTY_NAMED));
  }
  for (const [name, tok] of [
      ['geoip empty', 'geoip:'], ['geoip space rest', 'geoip: '],
      ['geoip ZWSP rest', 'geoip:\u200b'],
      ['geoip modifier rest', 'geoip:\u02bc'],
      ['geoip empty code @ads', 'geoip:@ads'],
      ['geoip empty attr', 'geoip:cn@'],
      ['geoip bang only', 'geoip:!'],
      ['geoip bang parity empty', 'geoip:!!'],
      ['reverse geoip empty', '!geoip:'],
      ['ext-ip empty code', 'ext-ip:geoip.dat:'],
      ['ext-ip empty file', 'ext-ip::cn'],
      ['ext-ip space file', 'ext-ip: :cn'],
      ['ext ip empty code', 'ext:geoip.dat:'],
      ['ext ip empty file', 'ext::cn'],
      ['uppercase GEOIP empty', 'GEOIP:'],
      ['gap-split geoip empty', 'geo\u200bip:'],
      ['fullwidth colon geoip gap', 'geoip\uff1a\u200b']]) {
    check('2067 B-1 empty/malformed ip rest refused ' +
      'editor+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ ip: [tok], outboundTag: 'direct' }]), EDITOR_NAMED) &&
      throws(() => buildCustomIp([tok]), EMPTY_NAMED));
  }
  for (const [name, tok] of [
      ['domain example', 'domain:example.com'],
      ['full example', 'full:example.com'],
      ['geosite cn', 'geosite:cn'],
      ['geosite cn@ads', 'geosite:cn@ads'],
      ['geosite cn@!cn attr narrows', 'geosite:cn@!cn'],
      ['geosite multi attr', 'geosite:cn@ads@tracking'],
      ['geosite geolocation-cn', 'geosite:geolocation-cn']]) {
    check('2067 B-1 narrow neighbour builds editor+custom: ' + name,
      editorOk([tok]) &&
      buildCustom([tok]).config.routing.rules.length === 2);
  }
  for (const [name, tok] of [
      ['ext cn', 'ext:geosite.dat:cn'],
      ['ext cn@ads', 'ext:geosite.dat:cn@ads'],
      ['ext-domain cn', 'ext-domain:geosite.dat:cn'],
      ['dotless empty legit', 'dotless:'],
      ['dotless localhost', 'dotless:localhost'],
      ['small-at attr narrow', 'geosite:cn\ufe6bads'],
      ['IDN domain', 'domain:\u4e2d\u6587.example.com']]) {
    check('2067 B-1 narrow neighbour builds custom: ' + name,
      buildCustom([tok]).config.routing.rules.length === 2);
  }
  for (const [name, tok] of [
      ['geoip cn', 'geoip:cn'], ['geoip private', 'geoip:private'],
      ['geoip cn@ads', 'geoip:cn@ads']]) {
    check('2067 B-1 narrow ip neighbour builds editor+custom: ' +
      name,
      P.compileRoutingRules([{ ip: [tok], outboundTag: 'direct' }])
        .rules.length === 1 &&
      buildCustomIp([tok]).config.routing.rules.length === 2);
  }
  check('2067 B-1 narrow ext-ip builds custom, tokens verbatim',
    buildCustomIp(['ext-ip:geoip.dat:cn'])
      .config.routing.rules[0].ip[0] === 'ext-ip:geoip.dat:cn' &&
    buildCustom(['ext:geosite.dat:cn@ads'])
      .config.routing.rules[0].domain[0] ===
        'ext:geosite.dat:cn@ads' &&
    buildCustom(['dotless:'])
      .config.routing.rules[0].domain[0] === 'dotless:');
  /* Editor validator itself names the token (not the
   * judge): mutation-reverting either validator regex
   * must fail here even though judging also refuses. */
  check('2067 B-1 editor geosite/geoip validators name token',
    ['geosite:@ads', 'geosite:@', 'geosite:cn@',
     'geosite:cn@@ads', 'geosite:cn@ads@'].every(tok =>
      throws(() => P.compileRoutingRules(
        [{ domain: [tok], outboundTag: 'direct' }]),
        /bad geosite token/)) &&
    ['geoip:@ads', 'geoip:cn@', 'geoip:cn@@ads'].every(tok =>
      throws(() => P.compileRoutingRules(
        [{ ip: [tok], outboundTag: 'direct' }]),
        /bad geoip token/)));
  /* BUILD 2067 FB (adversarial Low ADV-3): a ':' inside
   * a code/attr segment refuses by name in judging —
   * every shape built in custom before, editor already
   * refused the geosite/geoip spellings (ext family is
   * editor-refused as bad domain/IP, narrow ext stays
   * custom-only as before). Folded colon lookalikes
   * reach the segment check as ':' and refuse alike;
   * the file:code separator and repeated kind
   * separators are not segment colons and build. */
  for (const [name, tok] of [
      ['ext double-colon code', 'ext:geosite.dat::cn'],
      ['ext colon extra', 'ext:geosite.dat:cn:extra'],
      ['ext-domain double-colon code',
        'ext-domain:geosite.dat::cn'],
      ['ext-site colon extra', 'ext-site:geosite.dat:cn:extra'],
      ['geosite colon attr', 'geosite:cn@:ads'],
      ['geosite attr colon extra', 'geosite:cn@ads:extra'],
      ['geosite code colon extra', 'geosite:cn:extra'],
      ['geosite fullwidth colon attr', 'geosite:cn@\uff1aads'],
      ['geosite ratio colon code', 'geosite:cn\u2236extra'],
      ['geosite modifier colon attr',
        'geosite:cn@ads\u02d0extra'],
      ['ext folded double-colon code',
        'ext:geosite.dat\uff1a\uff1acn']]) {
    check('2067 FB ADV-3 colon segment refused ' +
      'editor+raw+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ domain: [tok], outboundTag: 'direct' }]), EDITOR_NAMED) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: [tok], outboundTag: 'direct' }]),
        EDITOR_NAMED) &&
      throws(() => buildCustom([tok]), EMPTY_NAMED));
  }
  for (const [name, tok] of [
      ['geoip colon attr', 'geoip:cn@:ads'],
      ['geoip code colon extra', 'geoip:cn:extra'],
      ['ext-ip double-colon code', 'ext-ip:geoip.dat::cn'],
      ['ext-ip colon extra', 'ext-ip:geoip.dat:cn:extra'],
      ['ext ip double-colon code', 'ext:geoip.dat::cn'],
      ['geoip modifier colon attr', 'geoip:cn@\u02d0ads']]) {
    check('2067 FB ADV-3 colon segment refused ' +
      'editor+custom: ' + name,
      throws(() => P.compileRoutingRules(
        [{ ip: [tok], outboundTag: 'direct' }]), EDITOR_NAMED) &&
      throws(() => buildCustomIp([tok]), EMPTY_NAMED));
  }
  check('2067 FB ADV-3 colon segment refuses port-narrowed/' +
    'beside-narrow custom (not coverage)',
    throws(() => buildCustomRules([{ type: 'field',
      domain: ['geosite:cn@:ads'], port: '443',
      outboundTag: 'direct' }]), EMPTY_NAMED) &&
    throws(() => buildCustom(['geosite:cn@ads:extra',
      'domain:example.com']), EMPTY_NAMED) &&
    throws(() => buildCustomRules([{ type: 'field',
      ip: ['ext-ip:geoip.dat::cn'], port: '443',
      outboundTag: 'direct' }]), EMPTY_NAMED));
  for (const [name, tok] of [
      ['geosite cn@ads', 'geosite:cn@ads'],
      ['geosite cn@!cn attr narrows', 'geosite:cn@!cn'],
      ['ext cn', 'ext:geosite.dat:cn'],
      ['ext folded file:code separator',
        'ext:geosite.dat\uff1acn'],
      ['geosite repeated kind separator', 'geosite::cn'],
      ['geosite folded kind separator', 'geosite\uff1acn@ads'],
      ['IDN domain', 'domain:\u4e2d\u6587.example.com'],
      ['dotless empty legit', 'dotless:']]) {
    check('2067 FB ADV-3 narrow neighbour builds custom: ' + name,
      buildCustom([tok]).config.routing.rules.length === 2);
  }
  check('2067 FB ADV-3 narrow neighbours build editor+custom',
    editorOk(['geosite:cn@ads']) &&
    buildCustom(['geosite:cn@ads']).config.routing.rules.length === 2 &&
    P.compileRoutingRules([{ ip: ['geoip:cn'], outboundTag: 'direct' }])
      .rules.length === 1 &&
    buildCustomIp(['geoip:cn']).config.routing.rules.length === 2 &&
    buildCustomIp(['geoip::cn']).config.routing.rules.length === 2 &&
    buildCustomIp(['ext-ip:geoip.dat:cn'])
      .config.routing.rules.length === 2 &&
    buildCustomIp(['ext-ip:geoip.dat\uff1acn'])
      .config.routing.rules.length === 2);
  check('2067 B-1 malformed refuses port-narrowed/proxy/' +
    'beside-narrow custom (not coverage)',
    throws(() => buildCustomRules([{ type: 'field',
      domain: ['geosite:cn@'], port: '443',
      outboundTag: 'direct' }]), EMPTY_NAMED) &&
    throws(() => buildCustomRules([{ type: 'field',
      domain: ['geosite:cn@'], outboundTag: 'proxy' }]),
      EMPTY_NAMED) &&
    throws(() => buildCustom(['domain:', 'domain:example.com']),
      EMPTY_NAMED) &&
    throws(() => buildCustomRules([{ type: 'field',
      ip: ['geoip:'], port: '443', outboundTag: 'direct' }]),
      EMPTY_NAMED));

  /* BUILD 2068 (2067 strict High B2067-1): pooled
   * leading/trailing-dot TLD enumeration. The core
   * strips a single leading dot (domain:.de / full:.de
   * route www.example.de + example.de direct, rig-proven
   * Xray 26.12.8), so every dotted spelling of the
   * refused plain enumeration must refuse named in the
   * custom path; editor/raw already refuse the dotted
   * rest as bad domain. Narrow dotted rules keep
   * building, tokens verbatim.
   * Round 2 (adversarial Low ADV2068-1): plain full:cc
   * is exact single-label only and keyword:cc. /
   * keyword:.cc. match middle-label/FQDN-dot hosts only
   * (rig-proven), so those pools build; only the live
   * suffix spellings (domain:/bare/full:./keyword:.)
   * count toward the bar. */
  const cc12 = 'de uk nl cn ru br au fr it ca jp es'.split(' ');
  const gt12 = 'com net org io co me tv cc biz info xyz top'
    .split(' ');
  for (const [name, dom] of [
      ['leading-dot domain:', cc12.map(x => 'domain:.' + x)],
      ['bare leading-dot', cc12.map(x => '.' + x)],
      ['leading-dot full:', cc12.map(x => 'full:.' + x)],
      ['leading-dot full: gTLD',
        gt12.map(x => 'full:.' + x)],
      ['mixed plain+leading 6+6',
        cc12.slice(0, 6).map(x => 'domain:' + x).concat(
          cc12.slice(6).map(x => 'domain:.' + x))],
      ['mixed full:. + domain: 6+6 distinct',
        cc12.slice(0, 6).map(x => 'full:.' + x).concat(
          cc12.slice(6).map(x => 'domain:' + x))],
      ['11 dotted + dotted-full 12th',
        cc12.slice(0, 11).map(x => 'domain:.' + x).concat(
          ['full:.' + cc12[11]])],
      ['uppercase leading-dot full:',
        cc12.map(x => 'full:.' + x.toUpperCase())],
      ['keyword leading-dot', cc12.map(x => 'keyword:.' + x)],
      ['mixed kinds domain/bare/full/keyword 3x4',
        cc12.slice(0, 3).map(x => 'domain:.' + x).concat(
          cc12.slice(3, 6).map(x => '.' + x),
          cc12.slice(6, 9).map(x => 'full:.' + x),
          cc12.slice(9).map(x => 'keyword:.' + x))],
      ['leading-dot gTLD', gt12.map(x => 'domain:.' + x)],
      ['trailing-dot domain:', cc12.map(x => 'domain:' + x + '.')],
      ['both-dots domain:', cc12.map(x => 'domain:.' + x + '.')],
      ['uppercase leading-dot',
        cc12.map(x => 'domain:.' + x.toUpperCase())],
      ['fullwidth-dot domain:',
        cc12.map(x => 'domain:\uff0e' + x)],
      ['gap-padded leading-dot',
        cc12.map(x => 'domain: .\u200b' + x)],
      ['homoglyph leading-dot', cc12.map(x =>
        'domain:.' + x.replace('e', '\u0435'))]]) {
    check('2068 B2067-1 dotted enumeration refused named ' +
      'custom: ' + name,
      throws(() => buildCustom(dom), CUSTOM_NAMED));
  }
  check('2068 B2067-1 cross-rule union 6+6 leading-dot ' +
    'refused named custom',
    throws(() => buildCustomRules([
      { type: 'field',
        domain: cc12.slice(0, 6).map(x => 'domain:.' + x),
        outboundTag: 'direct' },
      { type: 'field',
        domain: cc12.slice(6).map(x => 'domain:.' + x),
        outboundTag: 'direct' }]),
      /together match all traffic/));
  check('2068 B2067-1 editor+raw refuse dotted rests ' +
    '(bad domain, unchanged)',
    cc12.map(x => 'domain:.' + x).concat(
      ['full:.de', 'domain:de.', '.de']).every(tok =>
      throws(() => P.compileRoutingRules(
        [{ domain: [tok], outboundTag: 'direct' }]),
        /bad domain/) &&
      throws(() => P.compileRoutingRules(
        [{ type: 'field', domain: [tok],
          outboundTag: 'direct' }]), /bad domain/)));
  check('2068 B2067-1 refusal echoes no token value',
    (() => {
      try {
        buildCustom(cc12.map(x => 'domain:.' + x));
        return false;
      } catch (e) {
        return CUSTOM_NAMED.test(e.message) &&
          !e.message.includes('.de') &&
          !e.message.includes('domain:');
      }
    })());
  for (const [name, dom] of [
      ['domain:.example.com', ['domain:.example.com']],
      ['full:.example.com', ['full:.example.com']],
      ['bare .example.com', ['.example.com']],
      ['domain:example.com.', ['domain:example.com.']],
      ['keyword:.example.', ['keyword:.example.']],
      ['11 leading-dot ccTLD below bar',
        cc12.slice(0, 11).map(x => 'domain:.' + x)],
      ['11 leading-dot full: below bar',
        cc12.slice(0, 11).map(x => 'full:.' + x)],
      ['ADV2068-1 plain full: x12 exact-only',
        cc12.map(x => 'full:' + x)],
      ['ADV2068-1 mixed full:. + plain full: 6+6 ' +
        '(6 live suffixes)',
        cc12.slice(0, 6).map(x => 'full:.' + x).concat(
          cc12.slice(6).map(x => 'full:' + x))],
      ['ADV2068-1 11 dotted domain: + 1 exact full:',
        cc12.slice(0, 11).map(x => 'domain:.' + x).concat(
          ['full:' + cc12[11]])],
      ['ADV2068-1 11 dotted full: + 1 exact full:',
        cc12.slice(0, 11).map(x => 'full:.' + x).concat(
          ['full:' + cc12[11]])],
      ['ADV2068-1 keyword trailing-dot x12',
        cc12.map(x => 'keyword:' + x + '.')],
      ['ADV2068-1 keyword both-dots x12',
        cc12.map(x => 'keyword:.' + x + '.')],
      ['ADV2068-1 full: trailing-dot x12 FQDN-only',
        cc12.map(x => 'full:' + x + '.')],
      ['ADV2068-1 full: both-dots x12 FQDN-only',
        cc12.map(x => 'full:.' + x + '.')],
      ['ADV2068-1 6 domain: + 6 keyword trailing-dot ' +
        'distinct (6 live suffixes)',
        cc12.slice(0, 6).map(x => 'domain:' + x).concat(
          cc12.slice(6).map(x => 'keyword:' + x + '.'))],
      ['few dotted TLDs',
        ['domain:.de', 'domain:.uk', 'domain:.nl']],
      ['dotted com/org/net/io assessed keep',
        ['domain:.com', 'domain:.org', 'domain:.net',
         'domain:.io']],
      ['second-level dotted',
        ['domain:.co.uk', 'domain:.co.jp',
         'domain:.com.br', 'domain:.com.au']],
      ['double-dot core-dead keep',
        cc12.map(x => 'domain:..' + x)],
      ['geosite:.cn core-dead keep', ['geosite:.cn']]]) {
    check('2068 B2067-1 narrow dotted neighbour builds ' +
      'custom: ' + name,
      (() => { try {
        return buildCustom(dom).config.routing.rules
          .length === 2;
      } catch (e) { return false; } })());
  }
  check('2068 B2067-1 narrow dotted token compiled verbatim',
    buildCustom(['domain:.example.com'])
      .config.routing.rules[0].domain[0] ===
        'domain:.example.com' &&
    buildCustom(['full:.example.com'])
      .config.routing.rules[0].domain[0] ===
        'full:.example.com');
  check('2068 B2067-1 dotted enumeration narrowed by ' +
    'port/proxy still builds (coverage, not malformed)',
    buildCustomRules([{ type: 'field',
      domain: cc12.map(x => 'domain:.' + x), port: '443',
      outboundTag: 'direct' }]).config.routing.rules.length ===
        2 &&
    buildCustomRules([{ type: 'field',
      domain: cc12.map(x => 'domain:.' + x),
      outboundTag: 'proxy' }]).config.routing.rules.length ===
        2);
  check('2068 B2067-1 narrow editor neighbours unchanged',
    editorOk(['domain:example.com']) &&
    editorOk(['full:example.com']) &&
    editorOk(['full:de']));
  check('2068 ADV2068-1 editor plain full: x12 and ' +
    '11 domain: + 1 exact full: build',
    (() => { try {
      return editorOk(cc12.map(x => 'full:' + x)) &&
        editorOk(cc12.slice(0, 11).map(x => 'domain:' + x)
          .concat(['full:' + cc12[11]]));
    } catch (e) { return false; } })());

  /* BUILD 2068 B2067-1 real-binary leg (wa pattern):
   * refused shapes never reach the core (builder throws
   * above, no config exists to feed); narrow dotted
   * configs compile Configuration OK on the shipped
   * core; the raw dotted enumeration loads in the core
   * itself, proving the builder refusal is the barrier. */
  const xrayBin = process.env.EMBER_XRAY_BIN;
  const requireBin = process.env.CI === 'true' ||
    (!!process.env.EMBER_REQUIRE_XRAY_BIN &&
      !['0', 'false'].includes(
        String(process.env.EMBER_REQUIRE_XRAY_BIN)
          .toLowerCase()));
  if (xrayBin && fs.existsSync(xrayBin)) {
    const { spawnSync } = require('child_process');
    const binDir = path.dirname(path.resolve(xrayBin));
    const runTest = cfg => spawnSync(xrayBin,
      ['run', '-test', '-config', 'stdin:'],
      { input: JSON.stringify(cfg), encoding: 'utf8',
        timeout: 20000, cwd: binDir });
    for (const [name, dom] of [
        ['domain:.example.com', ['domain:.example.com']],
        ['full:.example.com', ['full:.example.com']],
        ['domain:example.com.', ['domain:example.com.']],
        ['11 leading-dot ccTLD',
          cc12.slice(0, 11).map(x => 'domain:.' + x)],
        ['ADV2068-1 plain full: x12',
          cc12.map(x => 'full:' + x)],
        ['ADV2068-1 mixed full:. + plain full: 6+6',
          cc12.slice(0, 6).map(x => 'full:.' + x).concat(
            cc12.slice(6).map(x => 'full:' + x))],
        ['ADV2068-1 11 dotted + 1 exact full:',
          cc12.slice(0, 11).map(x => 'domain:.' + x)
            .concat(['full:' + cc12[11]])],
        ['ADV2068-1 keyword trailing-dot x12',
          cc12.map(x => 'keyword:' + x + '.')]]) {
      let r = { status: -1, stdout: '', stderr: '' };
      try { r = runTest(buildCustom(dom).config); }
      catch (e) { r.stderr = String(e && e.message || e); }
      check('2068 B2067-1 real binary Configuration OK ' +
        'narrow: ' + name,
        r.status === 0 &&
          /Configuration OK/.test(String(r.stdout) +
            String(r.stderr)),
        'exit=' + r.status + ' ' +
          String(r.stderr || r.stdout || '').slice(0, 300));
    }
    for (const [name, dom] of [
        ['domain:.cc x12', cc12.map(x => 'domain:.' + x)],
        ['full:.cc x12', cc12.map(x => 'full:.' + x)]]) {
      const rawCfg = customCfg([{ type: 'field', domain: dom,
        outboundTag: 'direct' }]);
      const r = runTest(rawCfg);
      check('2068 B2067-1 real binary accepts raw ' + name +
        ' (gate must refuse it, and does)',
        r.status === 0 &&
          throws(() => buildCustom(dom), CUSTOM_NAMED),
        'exit=' + r.status + ' ' +
          String(r.stderr || r.stdout || '').slice(0, 300));
    }
  } else if (xrayBin) {
    check('2068 B2067-1 real-binary leg: EMBER_XRAY_BIN ' +
      'points at an existing binary', false,
      xrayBin + ' does not exist — refusing to skip');
  } else if (requireBin) {
    check('2068 B2067-1 real-binary leg required in CI',
      false, 'EMBER_XRAY_BIN unset while CI/' +
        'EMBER_REQUIRE_XRAY_BIN demands it');
  } else {
    console.log('UNTESTED 2068 B2067-1 real-binary leg ' +
      '(EMBER_XRAY_BIN unset, local only)');
  }
}

/* ---------- L-4: domainStrategy migration (effect, real loadState) ---------- */
{
  check('L-4 migration present in main loadState with applied flag',
    mainSrc.includes('domainStrategy2064MigrationApplied') &&
    mainSrc.includes("stateCache.settings.domainStrategy === 'IPIfNonMatch'"));
  const { loadMainHandlers } = require('./main-blocks.cjs');
  const loadWith = (stored) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2064wb-'));
    try {
      if (stored) fs.writeFileSync(path.join(dir, 'ember-state.json'),
        JSON.stringify(stored));
      const h = loadMainHandlers(mainSrc, {
        app: { isPackaged: false, getPath: () => dir },
        fs, path,
        dialog: {}, safeStorage: {}, session: {}, shell: {},
        globalShortcut: {}, fetch: async () => { throw new Error('no'); },
        net: {}, https: {}, emitSvcEvent: () => {}, refreshTray: () => {},
        win: null, SHOOT: false, mozillaDashboardPort: 0,
      });
      return h.loadState();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  const migrated = loadWith({ settings: { domainStrategy: 'IPIfNonMatch' } });
  check('L-4 stored IPIfNonMatch (old default) migrates to AsIs once',
    migrated.settings.domainStrategy === 'AsIs' &&
    migrated.domainStrategy2064MigrationApplied === true);
  const explicit = loadWith({ domainStrategy2064MigrationApplied: true,
    settings: { domainStrategy: 'IPIfNonMatch' } });
  check('L-4 explicit IPIfNonMatch after migration is preserved',
    explicit.settings.domainStrategy === 'IPIfNonMatch');
  const onDemand = loadWith({ settings: { domainStrategy: 'IPOnDemand' } });
  check('L-4 IPOnDemand (never a default) is never migrated',
    onDemand.settings.domainStrategy === 'IPOnDemand' &&
    onDemand.domainStrategy2064MigrationApplied === true);
  const fresh = loadWith(null);
  check('L-4 fresh store defaults AsIs + v2rayNG DNS verbatim',
    fresh.settings.domainStrategy === 'AsIs' &&
    fresh.settings.remoteDns === 'https://8.8.8.8/dns-query' &&
    fresh.settings.localDns === '8.8.8.8');
}

console.log('\nbuild2064-wb: ' + pass + ' pass, ' + fail + ' fail');
process.exit(fail ? 1 : 0);
