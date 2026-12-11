'use strict';
/* BUILD 2064 worker A regression locks: M-1 verbatim
 * custom-config + custom-outbound profiles (PattNG CUSTOM /
 * CUSTOM_OUTBOUND shape). Import detection on every surface,
 * verbatim build + proof SOCKS inbound, privacy/conflict
 * named refusals, incompatible-feature refusals, pool/chain
 * exclusion, editor/share model, ping probe shape, vault
 * split. Optional real-binary leg: set EMBER_XRAY_BIN to an
 * xray executable and the built configs must pass `run -test`.
 * Run: node electron/tools/build2064-wa-stub-test.cjs */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function throws(fn, re) {
  try { fn(); return false; } catch (e) { return re.test(String(e.message || e)); }
}
function src(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
function deepEq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

const sandbox = { console, URL, URLSearchParams, TextDecoder, TextEncoder,
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  btoa: s => Buffer.from(s, 'binary').toString('base64'),
  localStorage: { getItem: () => null, setItem: () => {} },
  navigator: {} };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(src('renderer/profiles.js'), sandbox, { filename: 'profiles.js' });
const P = sandbox.EmberProfiles;
vm.runInContext(src('renderer/v2ray-subs.js'), sandbox, { filename: 'v2ray-subs.js' });
const S = sandbox.EmberV2raySubs;

const UUID = '11111111-2222-3333-4444-555555555555';
const fullCfg = {
  remarks: 'My verbatim',
  log: { loglevel: 'warning' },
  dns: { servers: ['https://dns.example.net/dns-query'], hosts: { 'a.example.net': '1.2.3.4' } },
  routing: { domainStrategy: 'IPIfNonMatch', rules: [
    { type: 'field', domain: ['domain:ir'], outboundTag: 'direct' },
    { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] },
  inbounds: [{ tag: 'my-socks', listen: '127.0.0.1', port: 18080, protocol: 'socks',
    settings: { auth: 'noauth', udp: true } }],
  outbounds: [
    { tag: 'proxy', protocol: 'vless',
      settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' },
      streamSettings: { network: 'ws', security: 'tls',
        wsSettings: { path: '/SENT-ws-path', host: 'cdn.example.net' },
        tlsSettings: { serverName: 'de.example.net' } },
      unknownOutboundKey: { keep: [1, 2, 3] } },
    { tag: 'direct', protocol: 'freedom' },
    { tag: 'block', protocol: 'blackhole' }],
  unknownTopSection: { keep: 'me' },
};
const fullText = JSON.stringify(fullCfg, null, 2);

/* ---------- import detection ---------- */
const pFull = P.parseConfigJson(fullText);
check('M-1 full JSON imports as custom, verbatim text kept',
  pFull.protocol === 'custom' && pFull.configText === fullText &&
  pFull.name === 'My verbatim' && pFull.address === 'de.example.net' && pFull.port === 443);
const obText = JSON.stringify({ tag: 'mine', protocol: 'trojan',
  settings: { address: 'tr.example.net', port: 8443, password: 'SENT-trojan-pw' },
  streamSettings: { security: 'tls', tlsSettings: { serverName: 'tr.example.net' } },
  unknownKey: 'keep-me' });
const pOb = P.parseCustomJson(obText);
check('M-1 single outbound imports as custom-outbound, retagged proxy, unknown keys kept',
  pOb.protocol === 'custom-outbound' && pOb.name === 'mine' &&
  JSON.parse(pOb.configText).tag === 'proxy' &&
  Object.keys(JSON.parse(pOb.configText))[0] === 'tag' &&
  JSON.parse(pOb.configText).unknownKey === 'keep-me' &&
  JSON.parse(pOb.configText).settings.password === 'SENT-trojan-pw');
check('M-1 array import: list of configs/outbounds, bad entry named not dropped',
  (() => { const r = P.parseCustomJsonList(JSON.stringify([fullCfg, JSON.parse(obText), { nope: 1 }]));
    return r.profiles.length === 2 && r.errors.length === 1 && /Entry 3/.test(r.errors[0]); })());
check('M-1 un-runnable shapes fail by name',
  throws(() => P.parseCustomJson('{nope'), /valid JSON/) &&
  throws(() => P.parseCustomJson('{"outbounds":[]}'), /empty "outbounds"/) &&
  throws(() => P.parseCustomJson('{"outbounds":"x"}'), /not an array/) &&
  throws(() => P.parseCustomJson('{"outbounds":[{"settings":{}}]}'), /no "protocol"/) &&
  throws(() => P.parseCustomJson('{"protocol":"vless"}'), /no "settings" object/) &&
  throws(() => P.parseCustomJson('{"inbounds":[],"routing":{}}'), /no "outbounds" array/) &&
  throws(() => P.parseCustomJson('{"hello":1}'), /Unrecognised JSON/) &&
  throws(() => P.parseConfigJson('[1,2]'), /array of 2 config/));
check('M-1 importFromText: full / outbound / array JSON',
  S.importFromText(fullText).profiles[0].protocol === 'custom' &&
  S.importFromText(obText).profiles[0].protocol === 'custom-outbound' &&
  S.importFromText(JSON.stringify([fullCfg, JSON.parse(obText)])).profiles.length === 2);
check('M-1 subscription body: JSON, base64 JSON, JSON-lines + links',
  P.parseSubscriptionBody(fullText).profiles[0].protocol === 'custom' &&
  P.parseSubscriptionBody(Buffer.from(fullText).toString('base64')).profiles[0].protocol === 'custom' &&
  (() => { const r = P.parseSubscriptionBody(
      JSON.stringify(fullCfg) + '\n' + JSON.stringify(JSON.parse(obText)) + '\n' +
      'trojan://pw@x.example.net:443#T\n{bad json');
    return r.profiles.length === 3 && r.errors.length === 1 &&
      /JSON config:/.test(r.errors[0]) && !r.errors[0].includes('SENT'); })());
check('M-1 dedupe: identical customs dedupe, different routing does not',
  (() => { const a = P.parseCustomJson(fullText);
    const b = P.parseCustomJson(fullText);
    const c = P.parseCustomJson(JSON.stringify(Object.assign({}, fullCfg,
      { routing: { rules: [{ type: 'field', network: 'tcp,udp', outboundTag: 'direct' }] } })));
    const d = P.dedupeProfiles([a, b, c]);
    return d.profiles.length === 2 && d.duplicates === 1; })());

/* ---------- verbatim build + proof inbound ---------- */
const built = P.buildCustomXrayConfig(pFull, { socksPort: 10808, proofUdp: true });
check('M-1 proof SOCKS injected once, named, loopback no-auth',
  built.proofInbound.injected === true && built.proofInbound.tag === 'ember-proof-socks' &&
  deepEq(built.config.inbounds[built.config.inbounds.length - 1],
    { tag: 'ember-proof-socks', listen: '127.0.0.1', port: 10808, protocol: 'socks',
      settings: { auth: 'noauth', udp: true } }));
check('M-1 user sections semantically identical (only proof inbound added)',
  (() => { const c = JSON.parse(JSON.stringify(built.config));
    c.inbounds = c.inbounds.filter(i => i.tag !== 'ember-proof-socks');
    return deepEq(c, fullCfg); })());
check('M-1 no stats/metrics injected; counters honestly unavailable',
  !('stats' in built.config) && !('metrics' in built.config) &&
  built.trafficAvailable === false && built.metricsPort === 0);
check('M-1 buildXrayConfig delegates verbatim for custom',
  deepEq(P.buildXrayConfig(pFull, { socksPort: 10808 }), built.config));
const reuseCfg = JSON.parse(JSON.stringify(fullCfg));
reuseCfg.inbounds = [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808, protocol: 'socks',
  settings: { auth: 'noauth', udp: true }, sniffing: { enabled: true, destOverride: ['http', 'tls'] } }];
const reuseBuilt = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(reuseCfg)),
  { socksPort: 10808, proofUdp: true });
check('M-1 exact compatible user SOCKS reused, nothing injected, config identical',
  reuseBuilt.proofInbound.injected === false && reuseBuilt.proofInbound.tag === 'socks-in' &&
  deepEq(reuseBuilt.config, reuseCfg));
check('M-1 proof-port conflicts refused by name (auth / udp-off / non-socks / tag)',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(Object.assign({},
    fullCfg, { inbounds: [{ tag: 's', listen: '127.0.0.1', port: 10808, protocol: 'socks',
      settings: { auth: 'password', accounts: [{ user: 'u', pass: 'p' }] } }] }))),
    { socksPort: 10808 }), /requires SOCKS authentication/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(Object.assign({},
    fullCfg, { inbounds: [{ tag: 's', listen: '127.0.0.1', port: 10808, protocol: 'socks',
      settings: { auth: 'noauth', udp: false } }] }))),
    { socksPort: 10808, proofUdp: true }), /UDP relay off/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(Object.assign({},
    fullCfg, { inbounds: [{ tag: 'h', listen: '127.0.0.1', port: 10808, protocol: 'http' }] }))),
    { socksPort: 10808 }), /not SOCKS/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(Object.assign({},
    fullCfg, { inbounds: [{ tag: 'ember-proof-socks', listen: '127.0.0.1', port: 18081,
      protocol: 'socks', settings: { auth: 'noauth' } }] }))),
    { socksPort: 10808 }), /Rename that inbound/));
check('M-1 udp-off user SOCKS reused when UDP not required (proxy/probe)',
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(Object.assign({}, fullCfg,
    { inbounds: [{ tag: 's', listen: '127.0.0.1', port: 10900, protocol: 'socks',
      settings: { auth: 'noauth', udp: false } }] }))),
    { socksPort: 10900, proofUdp: false }).proofInbound.injected === false);

/* ---------- privacy / security refusals ---------- */
function withCfg(patch) {
  return P.parseCustomJson(JSON.stringify(Object.assign({}, fullCfg, patch)));
}
check('M-1 privacy refusals: access log / error path / dnsLog / debug level',
  throws(() => P.buildCustomXrayConfig(withCfg({ log: { access: '/tmp/a.log' } }), {}), /log\.access/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ log: { error: '/tmp/e.log' } }), {}), /log\.error/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ log: { dnsLog: true } }), {}), /dnsLog/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ log: { loglevel: 'debug' } }), {}), /records accepted destinations/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ log: { loglevel: 'info' } }), {}), /records accepted destinations/));
check('M-1 privacy refusals: api / reverse / api inbound / tun inbound',
  throws(() => P.buildCustomXrayConfig(withCfg({ api: { tag: 'api', services: ['StatsService'] } }), {}), /"api" section/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ reverse: { bridges: [] } }), {}), /"reverse" section/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 'api', listen: '127.0.0.1', port: 10085, protocol: 'dokodemo-door',
      settings: { address: '127.0.0.1' } },
    { tag: 'api2', listen: '127.0.0.1', port: 10086, protocol: 'api' }] }), {}), /"api" inbound/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 'tun', protocol: 'tun', settings: {} }] }), {}), /Ember provides the TUN/));
check('M-1 privacy refusals: non-loopback / wildcard listeners',
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 's', listen: '0.0.0.0', port: 18080, protocol: 'socks' }] }), {}), /only runs loopback/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 's', port: 18080, protocol: 'socks' }] }), {}), /all interfaces/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 's', listen: '192.168.1.5', port: 18080, protocol: 'socks' }] }), {}), /only runs loopback/));
check('M-1 loopback dokodemo + freedom as written allowed',
  (() => { const c = withCfg({ inbounds: [
      { tag: 'doko', listen: '127.0.0.1', port: 18082, protocol: 'dokodemo-door',
        settings: { address: 'example.net', port: 443, network: 'tcp' } }] });
    const b = P.buildCustomXrayConfig(c, { socksPort: 10808 });
    return b.config.inbounds.some(i => i.tag === 'doko') && b.proofInbound.injected; })());
check('M-1 duplicate tags refused by name',
  throws(() => P.buildCustomXrayConfig(withCfg({ outbounds: [
    { tag: 'proxy', protocol: 'freedom' }, { tag: 'proxy', protocol: 'blackhole' }] }), {}),
    /two outbounds tagged "proxy"/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 's', listen: '127.0.0.1', port: 18080, protocol: 'socks' },
    { tag: 's', listen: '127.0.0.1', port: 18081, protocol: 'socks' }] }), {}),
    /two inbounds tagged "s"/));
check('M-1 metrics: user stats+metrics honoured, conflicts refused',
  (() => { const c = withCfg({ stats: {}, metrics: { listen: '127.0.0.1:19090' },
      policy: { system: { statsOutboundUplink: true, statsOutboundDownlink: true } } });
    const b = P.buildCustomXrayConfig(c, { socksPort: 10808 });
    return b.trafficAvailable === true && b.metricsPort === 19090 &&
      deepEq(b.config.stats, {}) && deepEq(b.config.metrics, { listen: '127.0.0.1:19090' }); })() &&
  throws(() => P.buildCustomXrayConfig(withCfg({ stats: {},
    metrics: { listen: '0.0.0.0:19090' } }), {}), /not loopback/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ stats: {},
    metrics: { listen: '127.0.0.1:10808' } }), { socksPort: 10808 }), /collides with Ember/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ stats: {},
    metrics: { listen: '127.0.0.1:18080' } }), { socksPort: 10808 }), /collides with inbound/));

/* ---------- custom outbound build ---------- */
const obBuilt = P.buildCustomXrayConfig(pOb, { socksPort: 10808, metricsPort: 21000 });
check('M-1 custom outbound verbatim inside generated config; Ember DNS/routing around it',
  deepEq(obBuilt.config.outbounds[0], JSON.parse(pOb.configText)) &&
  obBuilt.config.inbounds[0].tag === 'socks-in' &&
  obBuilt.config.dns.servers.includes('https://8.8.8.8/dns-query') &&
  obBuilt.trafficAvailable === true && obBuilt.metricsPort === 21000);
check('M-1 incompatible features refuse by name (both types)',
  throws(() => P.buildCustomXrayConfig(pFull,
    { pool: { profiles: [pOb, pOb] } }), /balancer pool/) &&
  throws(() => P.buildCustomXrayConfig(pFull,
    { chainProfile: pOb }), /proxy chain/) &&
  throws(() => P.buildCustomXrayConfig(pFull,
    { hop: { host: '127.0.0.1', port: 20864 } }), /ByeDPI hop/) &&
  throws(() => P.buildCustomXrayConfig(pFull,
    { customRules: [{ enabled: true, domain: ['x.example.net'], outboundTag: 'direct' }] }),
    /custom routing rules/) &&
  throws(() => P.buildCustomXrayConfig(pOb,
    { fragment: { enabled: true } }), /fragment/) &&
  throws(() => P.buildCustomXrayConfig(pOb, { mux: true }), /mux/) &&
  throws(() => P.buildXrayConfig(P.parseLink('vless://' + UUID + '@h.example.net:443#x'),
    { pool: { profiles: [pFull, pOb] } }), /cannot join the pool/) &&
  throws(() => P.buildXrayConfig(P.parseLink('vless://' + UUID + '@h.example.net:443#x'),
    { chainProfile: pOb }), /cannot be a chain hop/));

/* ---------- vault split / share / editor ---------- */
check('M-1 raw JSON vault-split: no sentinel or configText in public half, merge restores',
  [pFull, pOb].every(p => {
    const { pub, secrets } = P.splitProfileSecrets(p);
    const merged = P.mergeProfileSecrets(pub, secrets);
    return !('configText' in pub) && !JSON.stringify(pub).includes('SENT') &&
      !JSON.stringify(pub).includes(UUID) && merged.configText === p.configText;
  }));
check('M-1 share is the raw JSON; missing JSON refuses by name',
  P.buildShareLink(pFull) === fullText && P.buildShareLink(pOb) === pOb.configText &&
  throws(() => P.buildShareLink(Object.assign({}, pFull, { configText: '' })), /no JSON stored/));
check('M-1 export shape: compact JSON line re-imports verbatim',
  (() => { const line = JSON.stringify(JSON.parse(P.buildShareLink(pFull)));
    const back = P.parseSubscriptionBody(line);
    return !line.includes('\n') && back.profiles.length === 1 &&
      back.profiles[0].protocol === 'custom' &&
      deepEq(JSON.parse(back.profiles[0].configText), fullCfg); })());
check('M-1 editor model: fields/values/apply preserve identity, type fixed',
  (() => { const fields = P.profileEditorFields('custom');
    const vals = P.profileEditorValues(pFull);
    const edited = P.applyProfileEdits(
      Object.assign({}, pFull, { subId: 'sub-1', upBytes: 10, downBytes: 20 }),
      Object.assign({}, vals, { name: 'Renamed' }));
    return fields.some(f => f.key === 'configText' && f.secret && f.rows === 16) &&
      vals.configText === fullText && edited.name === 'Renamed' &&
      edited.id === pFull.id && edited.subId === 'sub-1' &&
      edited.upBytes === 10 && edited.configText === fullText &&
      throws(() => P.applyProfileEdits(pFull,
        { name: 'x', group: '', configText: obText }), /import that JSON as a new profile/) &&
      throws(() => P.applyProfileEdits(pOb,
        { name: 'x', group: '', configText: fullText }), /import that JSON as a new profile/); })());
check('M-1 blank custom + validateProfile structural',
  P.blankProfile('custom').protocol === 'custom' &&
  P.blankProfile('custom-outbound').protocol === 'custom-outbound' &&
  P.validateProfile(pFull) === pFull &&
  throws(() => P.validateProfile(Object.assign({}, pFull, { configText: obText })),
    /changing this profile's type/));

/* ---------- app wiring (source locks) ---------- */
const appSrc = src('renderer/app.js');
const subsSrc = src('renderer/v2ray-subs.js');
const ctrlSrc = src('renderer/controllers.js');
const qrSrc = src('renderer/qr.js');
check('M-1 both connect sites build custom via the shared plan + proof path',
  (appSrc.match(/customConnectPlan\(p, (donor|toggle)SocksPort/g) || []).length === 2 &&
  appSrc.includes('noteCustomConnected(p, customBuilt)') &&
  appSrc.includes('EP.CUSTOM_PROTOCOL, EP.CUSTOM_OUTBOUND_PROTOCOL'));
check('M-1 connect refusals named before hop/core start; override stated plainly',
  appSrc.includes("if (settingGet('poolEnabled') === true) bad.push('the balancer pool')") &&
  appSrc.includes('Custom config connected verbatim — Ember DNS, routing preset and sniffing settings do not apply') &&
  appSrc.includes('Traffic counters are unavailable: the config has no stats/metrics section'));
check('M-1 pool/chain pickers exclude custom profiles',
  appSrc.includes("!EP.isCustomProfile(x) && !x.quarantined") &&
  appSrc.includes('custom profiles are never hop candidates'));
check('M-1 Servers paste import + menu + row state the verbatim shape',
  appSrc.includes('EP.parseCustomJsonList(trimmedImport)') &&
  appSrc.includes("label: 'Add custom config…'") &&
  appSrc.includes("label: 'Add custom outbound…'") &&
  appSrc.includes('Verbatim JSON — Ember DNS/routing settings do not apply') &&
  appSrc.includes("'Copy config JSON' : 'Copy share link'"));
check('M-1 editor states override + refusal preview; QR too-large named',
  appSrc.includes('This config runs <b>verbatim</b>') &&
  appSrc.includes('Connect will refuse this config: ') &&
  qrSrc.includes('Too large for a QR code ('));
check('M-1 ping probe verbatim, no pre-filter, no TCP fallback number',
  subsSrc.includes("if (profile.protocol === 'custom')") &&
  subsSrc.includes("profile.protocol === 'custom' || profile.protocol === 'custom-outbound'") &&
  subsSrc.includes('no TCP fallback number for a'));
check('M-1 traffic poller quiet when counters unavailable (port 0)',
  ctrlSrc.includes('window.__emberMetricsPort === 0'));
check('M-1 defaults unchanged OFF, no Ping All, credit + name laws intact',
  appSrc.includes('poolEnabled: false') && appSrc.includes('chainEnabled: false') &&
  appSrc.includes('byedpiHop: false') &&
  !/Ping All|Test All/.test(appSrc.split('BUILD 2064')[1] || '') &&
  !appSrc.includes('Rayan Vakili') && !subsSrc.includes('Rayan Vakili'));

/* ---------- optional real-binary leg ---------- */
const bin = process.env.EMBER_XRAY_BIN;
if (bin) {
  for (const [label, cfg] of [
    ['full custom verbatim + proof inbound', built.config],
    ['custom outbound generated', obBuilt.config],
    ['reuse user SOCKS', reuseBuilt.config],
  ]) {
    const r = spawnSync(bin, ['run', '-test', '-config', 'stdin:'],
      { input: JSON.stringify(cfg), encoding: 'utf8', timeout: 20000 });
    check('M-1 real binary run -test: ' + label, r.status === 0,
      'exit=' + r.status + ' ' + String(r.stderr || r.stdout || '').slice(0, 300));
  }
} else {
  console.log('UNTESTED real-binary leg (EMBER_XRAY_BIN unset)');
}

console.log('\nbuild2064-wa: ' + pass + ' pass, ' + fail + ' fail');
process.exit(fail ? 1 : 0);
