'use strict';
/* BUILD 2064 worker A regression locks: M-1 verbatim
 * custom-config + custom-outbound profiles (PattNG CUSTOM /
 * CUSTOM_OUTBOUND shape). Import detection on every surface,
 * verbatim build + proof SOCKS inbound, privacy/conflict
 * named refusals, incompatible-feature refusals, pool/chain
 * exclusion, editor/share model, ping probe shape, vault
 * split. Real-binary leg: EMBER_XRAY_BIN names an xray
 * executable and the built configs must pass `run -test`.
 * BUILD 2065 R-2: in CI the leg is REQUIRED against the
 * shipped sidecar core (tools/sidecars/xray/xray.exe, built
 * by Fetch sidecars from the SHA-256-pinned source archive)
 * — CI=true or EMBER_REQUIRE_XRAY_BIN=1 with the binary
 * unset/missing FAILS here, never an UNTESTED skip. Locally
 * unset may still print UNTESTED.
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
  appSrc.includes('<span class="badge-custom">Verbatim JSON</span>') &&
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


/* ---------- BUILD 2064 fix F1: adversarial B-1/H-1/M-2/L-d ---------- */
/* B-1: the adversarial failing shape VERBATIM must refuse
 * through the builder (Go JSON case-insensitive matching). */
const advB1Text = JSON.stringify({
  Log: { Access: '/tmp/adv/access3.log', Loglevel: 'debug', DnsLog: true },
  API: { Tag: 'api', Services: ['StatsService'] },
  Metrics: { Listen: '0.0.0.0:18099' }, Stats: {},
  inbounds: [
    { tag: 'api', listen: '127.0.0.1', port: 18097,
      protocol: 'dokodemo-door', settings: { address: '127.0.0.1' } },
    { tag: 'socks-in', listen: '127.0.0.1', Listen: '0.0.0.0',
      port: 10808, protocol: 'socks',
      settings: { auth: 'noauth', udp: true } }],
  outbounds: [{ tag: 'direct', protocol: 'freedom' }],
  routing: { rules: [{ type: 'field', inboundTag: ['api'], outboundTag: 'api' }] },
});
check('F1 B-1 adversarial case-variant shape refused by name through builder',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(advB1Text),
    { socksPort: 10808 }), /case variant of the Xray key|same Xray key spelled two ways/));
check('F1 B-1 each gated section case variant refused by name',
  throws(() => P.buildCustomXrayConfig(withCfg({ Log: { access: '/tmp/a.log' } }), {}), /"log" and "Log"|"Log".*case variant.*"log"/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ log: { Access: '/tmp/a.log' } }), {}), /"Access".*case variant.*"access"/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ log: { DnsLog: true } }), {}), /"DnsLog".*case variant.*"dnsLog"/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ log: { Loglevel: 'debug' } }), {}), /"Loglevel".*case variant.*"loglevel"/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ API: { tag: 'api', services: ['StatsService'] } }), {}), /"API".*case variant.*"api"/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ Metrics: { Listen: '0.0.0.0:18099' }, Stats: {} }), {}), /case variant/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ Reverse: { bridges: [] } }), {}), /"Reverse".*case variant.*"reverse"/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 's', Listen: '0.0.0.0', port: 18080, protocol: 'socks' }] }), {}), /"Listen".*case variant.*"listen"/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 's', listen: '127.0.0.1', Listen: '0.0.0.0', port: 18080, protocol: 'socks' }] }), {}),
    /same Xray key spelled two ways/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 's', listen: '127.0.0.1', port: 18080, protocol: 'socks',
      settings: { Ip: '0.0.0.0' } }] }), {}), /"Ip".*case variant.*"ip"/) &&
  throws(() => P.buildCustomXrayConfig(Object.assign({}, pFull,
    { configText: JSON.stringify({ Outbounds: fullCfg.outbounds }) }), {}),
    /"Outbounds".*case variant.*"outbounds"/));
check('F1 B-1 protocol VALUES case-insensitive in gate (TUN/API refused, SOCKS reused)',
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 'tun', listen: '127.0.0.1', port: 18080, protocol: 'TUN', settings: {} }] }), {}),
    /Ember provides the TUN/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 'a', listen: '127.0.0.1', port: 18080, protocol: 'API' }] }), {}), /"api" inbound/) &&
  (() => { const c = withCfg({ inbounds: [
      { tag: 'socks-in', listen: '127.0.0.1', port: 10808, protocol: 'SOCKS',
        settings: { auth: 'noauth', udp: true } }] });
    const b = P.buildCustomXrayConfig(c, { socksPort: 10808, proofUdp: true });
    return b.proofInbound.injected === false && b.proofInbound.tag === 'socks-in'; })() &&
  (() => { const c = withCfg({ stats: {}, metrics: { tag: 'metrics-in' }, inbounds: [
      { tag: 'metrics-in', listen: '127.0.0.1', port: 19091, protocol: 'Dokodemo-Door',
        settings: { address: '127.0.0.1' } }] });
    return P.buildCustomXrayConfig(c, { socksPort: 10808 }).metricsPort === 19091; })());
check('F1 B-1 custom outbound case variants refused; exact-case + free-form headers build',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    { protocol: 'trojan', Settings: { address: 'tr.example.net', port: 443, password: 'x' },
      settings: { address: 'tr.example.net', port: 443, password: 'x' } })), {}),
    /case variant|same Xray key/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    { protocol: 'trojan', settings: { address: 'tr.example.net', port: 443, password: 'x' },
      StreamSettings: { Sockopt: { DialerProxy: 'direct' } } })), {}), /case variant/) &&
  (() => { const c = JSON.parse(JSON.stringify(fullCfg));
    c.outbounds[0].streamSettings.wsSettings.headers =
      { Host: 'cdn.example.net', 'User-Agent': 'probe' };
    const b = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(c)),
      { socksPort: 10808 });
    return b.config.outbounds[0].streamSettings.wsSettings.headers.Host === 'cdn.example.net' &&
      b.config.unknownTopSection.keep === 'me'; })());

/* H-1: proof-targeting direct-all refused; legit split builds. */
const advH1 = {
  inbounds: [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808,
    protocol: 'socks', settings: { auth: 'noauth', udp: true },
    sniffing: { enabled: true, destOverride: ['http', 'tls'] } }],
  outbounds: [
    { tag: 'proxy', protocol: 'vless',
      settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' } },
    { tag: 'direct', protocol: 'freedom' }],
  routing: { rules: [
    { type: 'field', domain: ['domain:speed.cloudflare.com',
      'domain:www.google.com', 'domain:cloudflare.com',
      'domain:api.ipify.org'], outboundTag: 'proxy' },
    { type: 'field', network: 'tcp,udp', outboundTag: 'direct' }] },
};
check('F1 H-1 adversarial proof-targeting direct-all shape refused by name',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advH1)),
    { socksPort: 10808, proofUdp: true }), /matches all traffic and routes it direct/));
check('F1 H-1 universal direct variants refused (port/domain/ip/no-matcher/balancer)',
  ['port', 'domain', 'ip', 'none', 'balancer'].every(kind => {
    const c = JSON.parse(JSON.stringify(advH1));
    c.inbounds = [];
    if (kind === 'port') c.routing.rules = [{ type: 'field', port: '0-65535', outboundTag: 'direct' }];
    if (kind === 'domain') c.routing.rules = [{ type: 'field', domain: ['regexp:.*'], outboundTag: 'direct' }];
    if (kind === 'ip') c.routing.rules = [{ type: 'field', ip: ['0.0.0.0/0'], outboundTag: 'direct' }];
    if (kind === 'none') c.routing.rules = [{ type: 'field', outboundTag: 'direct' }];
    if (kind === 'balancer') {
      c.routing.rules = [{ type: 'field', network: 'tcp,udp', balancerTag: 'bal' }];
      c.routing.balancers = [{ tag: 'bal', selector: ['direct'] }];
    }
    return throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(c)),
      { socksPort: 10808 }), /matches all traffic and routes it direct/);
  }) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(Object.assign({},
    advH1, { inbounds: [], routing: { rules: [
      { type: 'field', domain: ['keyword:'], outboundTag: 'direct' }] } }))),
    { socksPort: 10808 }), /matches all traffic and routes it direct/));
check('F1 H-1 proof-inbound direct rules refused (injected + reused tag)',
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [], routing: { rules: [
    { type: 'field', inboundTag: ['ember-proof-socks'], ip: ['geoip:ir'],
      outboundTag: 'direct' },
    { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] } }),
    { socksPort: 10808 }), /names the proof inbound "ember-proof-socks" and routes it direct/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(Object.assign({},
    advH1, { routing: { rules: [
      { type: 'field', inboundTag: ['socks-in'], ip: ['geoip:ir'], outboundTag: 'direct' },
      { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] } }))),
    { socksPort: 10808, proofUdp: true }),
    /names the proof inbound "socks-in" and routes it direct/));
check('F1 H-1 default-freedom with proxy beside it refused; universal proxy saves it',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify({
    outbounds: [
      { tag: 'direct', protocol: 'freedom' },
      { tag: 'proxy', protocol: 'vless',
        settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' } }],
    routing: { rules: [
      { type: 'field', domain: ['domain:speed.cloudflare.com'], outboundTag: 'proxy' }] },
  })), { socksPort: 10808 }), /first outbound "direct" is freedom/) &&
  (() => { const b = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify({
      outbounds: [
        { tag: 'direct', protocol: 'freedom' },
        { tag: 'proxy', protocol: 'vless',
          settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' } }],
      routing: { rules: [
        { type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' },
        { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] },
    })), { socksPort: 10808 });
    return b.proofInbound.injected === true; })());
check('F1 H-1 legit geoip:ir direct + proxy default builds; other-inbound direct builds',
  (() => { const b = P.buildCustomXrayConfig(withCfg({ routing: { rules: [
      { type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' },
      { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] } }),
      { socksPort: 10808 });
    return b.config.routing.rules[0].outboundTag === 'direct'; })() &&
  (() => { const b = P.buildCustomXrayConfig(withCfg({ routing: { rules: [
      { type: 'field', domain: ['domain:ir'], outboundTag: 'direct' }] } }),
      { socksPort: 10808 });
    return b.proofInbound.injected === true; })() &&
  (() => { const b = P.buildCustomXrayConfig(withCfg({ routing: { rules: [
      { type: 'field', inboundTag: ['my-socks'], network: 'tcp,udp', outboundTag: 'direct' },
      { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] } }),
      { socksPort: 10808 });
    return b.proofInbound.injected === true; })() &&
  (() => { const c = JSON.parse(JSON.stringify(fullCfg));
    c.outbounds[1].streamSettings = { sockopt: { dialerProxy: 'proxy' } };
    c.routing.rules = [{ type: 'field', network: 'tcp,udp', outboundTag: 'direct' }];
    return P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(c)),
      { socksPort: 10808 }).proofInbound.injected === true; })());

/* L-d honesty edges. */
check('F1 L-d log.access/error "none" (explicit disable) builds',
  P.buildCustomXrayConfig(withCfg({ log: { access: 'none', error: 'none',
    loglevel: 'warning' } }), { socksPort: 10808 }).proofInbound.injected === true);
check('F1 L-d editor preview uses real socksPort setting; connect note states LAN/HTTP',
  /buildCustomXrayConfig\(original,\s*\n\s*\{ socksPort: Number\(settingGet\('socksPort'\)\)/.test(appSrc) &&
  appSrc.includes('LAN sharing and the HTTP inbound do not apply to a full custom config'));
check('F1 L-d custom outbound dialerProxy internal tags refused by name',
  ['direct', 'metrics', 'dns-out', 'byedpi-hop', 'proxy', 'pool-1', 'chain-hop']
    .every(t => throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      { protocol: 'trojan', settings: { address: 'tr.example.net', port: 443, password: 'x' },
        streamSettings: { sockopt: { dialerProxy: t } } })), {}),
      new RegExp('dialerProxy names "' + t + '"'))) &&
  (() => { const b = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      { protocol: 'trojan', settings: { address: 'tr.example.net', port: 443, password: 'x' },
        streamSettings: { sockopt: { dialerProxy: 'my-hop' } } })), { socksPort: 10808 });
    return b.config.outbounds[0].streamSettings.sockopt.dialerProxy === 'my-hop'; })());
check('F1 L-d derived display address through safeDisplayName',
  (() => { const p = P.parseCustomJson(JSON.stringify(
      { protocol: 'trojan', settings: { address: 'token: SENTINEL', port: 443, password: 'x' } }));
    const q = P.parseCustomJson(JSON.stringify({ outbounds: [
      { tag: 'proxy', protocol: 'trojan',
        settings: { address: 'token: SENTINEL', port: 443, password: 'x' } }] }));
    return !p.address.includes('SENTINEL') && !q.address.includes('SENTINEL') &&
      !p.name.includes('SENTINEL') && !q.name.includes('SENTINEL'); })());


/* ---------- BUILD 2064 fix F4: adversarial B-1R/H-1R/M-1R ---------- */
/* B-1R: Go fold characters (long s U+017F, Kelvin U+212A)
 * and any non-ASCII key refuse by name; legit header maps
 * (incl. a header literally named Path) build. */
check('F4 B-1R long-s gated keys refused by name (acceſs/liſten/ſettings/metricſ)',
  throws(() => P.buildCustomXrayConfig(withCfg({
    log: { 'acceſs': '/tmp/adv-access.log', loglevel: 'warning' } }),
    { socksPort: 10808 }), /non-ASCII/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ inbounds: [
    { tag: 'socks-in', listen: '127.0.0.1', 'liſten': '0.0.0.0', port: 10808,
      protocol: 'socks', settings: { auth: 'noauth', udp: true } }] }),
    { socksPort: 10808 }), /non-ASCII/) &&
  (() => { const c = JSON.parse(JSON.stringify(fullCfg));
    c.outbounds[0]['ſettings'] = c.outbounds[0].settings;
    delete c.outbounds[0].settings;
    return throws(() => P.buildCustomXrayConfig(
      P.parseCustomJson(JSON.stringify(c)), { socksPort: 10808 }), /non-ASCII/); })() &&
  throws(() => P.buildCustomXrayConfig(withCfg({
    'metricſ': { listen: '0.0.0.0:18099' }, 'ſtats': {} }),
    { socksPort: 10808 }), /non-ASCII/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({
    log: { 'acceſs': '/tmp/a.log', access: 'none' } }),
    { socksPort: 10808 }), /non-ASCII/));
check('F4 B-1R Kelvin-sign + unknown unicode keys refused; outbound too',
  (() => { const c = JSON.parse(JSON.stringify(fullCfg));
    c.outbounds[1].streamSettings = { 'socKopt': { dialerProxy: 'proxy' } };
    return throws(() => P.buildCustomXrayConfig(
      P.parseCustomJson(JSON.stringify(c)), { socksPort: 10808 }), /non-ASCII/); })() &&
  throws(() => P.buildCustomXrayConfig(withCfg({ 'caf\u00e9': 1 }),
    { socksPort: 10808 }), /non-ASCII/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    { protocol: 'trojan', settings: { address: 'tr.example.net', port: 443,
      password: 'x' }, 'ſtreamSettings': {} })), {}), /non-ASCII/));
check('F4 Low free-form header maps build (Path/Host/User-Agent/Cookie/Origin)',
  (() => { const c = JSON.parse(JSON.stringify(fullCfg));
    c.outbounds[0].streamSettings.wsSettings.headers =
      { Path: '/y', Host: 'cdn.example.net', 'User-Agent': 'probe',
        Cookie: 'a=b', Origin: 'https://example.net', masterKeyLog: 'just-a-header' };
    const b = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(c)),
      { socksPort: 10808 });
    return b.config.outbounds[0].streamSettings.wsSettings.headers.Path === '/y'; })());
check('F4 Low duplicate-variant + unicode header names still refused inside headers',
  ['dup', 'unicode'].every(kind => {
    const c = JSON.parse(JSON.stringify(fullCfg));
    c.outbounds[0].streamSettings.wsSettings.headers =
      kind === 'dup' ? { Host: 'a.example.net', HOST: 'b.example.net' }
        : { 'X-Caf\u00e9': 'v' };
    return throws(() => P.buildCustomXrayConfig(
      P.parseCustomJson(JSON.stringify(c)), { socksPort: 10808 }),
      kind === 'dup' ? /same Xray key spelled two ways/ : /non-ASCII/);
  }));
/* M-1R: masterKeyLog non-empty anywhere refuses; empty builds. */
check('F4 M-1R masterKeyLog refused (full + outbound + nested); empty builds',
  (() => { const c = JSON.parse(JSON.stringify(fullCfg));
    c.outbounds[0].streamSettings.tlsSettings.masterKeyLog = '/tmp/keys.log';
    return throws(() => P.buildCustomXrayConfig(
      P.parseCustomJson(JSON.stringify(c)), { socksPort: 10808 }),
      /masterKeyLog is set/); })() &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    { protocol: 'trojan', settings: { address: 'tr.example.net', port: 443,
      password: 'x' },
      streamSettings: { security: 'tls',
        tlsSettings: { serverName: 'tr.example.net',
          masterKeyLog: '/tmp/keys.log' } } })), {}), /masterKeyLog is set/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({
    unknownTopSection: { deep: [{ masterKeyLog: '/tmp/keys.log' }] } }),
    { socksPort: 10808 }), /masterKeyLog is set/) &&
  (() => { const c = JSON.parse(JSON.stringify(fullCfg));
    c.outbounds[0].streamSettings.tlsSettings.masterKeyLog = '';
    return P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(c)),
      { socksPort: 10808 }).proofInbound.injected === true; })());
/* H-1R: loopback re-injection + own-inbound dial loops. */
const advLoopback = {
  inbounds: [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808,
    protocol: 'socks', settings: { auth: 'noauth', udp: true },
    sniffing: { enabled: true, destOverride: ['http', 'tls'] } }],
  outbounds: [
    { tag: 'proxy', protocol: 'vless',
      settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' } },
    { tag: 'loop', protocol: 'loopback', settings: { inboundTag: 'x' } },
    { tag: 'direct', protocol: 'freedom' }],
  routing: { rules: [
    { type: 'field', domain: ['domain:speed.cloudflare.com',
      'domain:www.google.com', 'domain:cloudflare.com',
      'domain:api.ipify.org'], outboundTag: 'proxy' },
    { type: 'field', inboundTag: ['x'], outboundTag: 'direct' },
    { type: 'field', network: 'tcp,udp', outboundTag: 'loop' }] },
};
check('F4 H-1R loopback re-injection shape refused by name (any case, unused too)',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advLoopback)),
    { socksPort: 10808, proofUdp: true }), /"loopback" outbound/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ outbounds: [
    ...fullCfg.outbounds,
    { tag: 'loop', protocol: 'Loopback', settings: { inboundTag: 'x' } }] }),
    { socksPort: 10808 }), /"loopback" outbound/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    { protocol: 'loopback', settings: { inboundTag: 'socks-in' } })), {}),
    /"loopback" outbound/));
check('F4 H-1R socks/http/freedom-redirect to own inbound port refused by name',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify({
    inbounds: [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808,
      protocol: 'socks', settings: { auth: 'noauth', udp: true } }],
    outbounds: [
      { tag: 'proxy', protocol: 'vless',
        settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' } },
      { tag: 'again', protocol: 'socks',
        settings: { address: '127.0.0.1', port: 10808 } },
      { tag: 'direct', protocol: 'freedom' }],
    routing: { rules: [
      { type: 'field', domain: ['domain:speed.cloudflare.com'], outboundTag: 'proxy' },
      { type: 'field', inboundTag: ['socks-in'], outboundTag: 'direct' },
      { type: 'field', network: 'tcp,udp', outboundTag: 'again' }] },
  })), { socksPort: 10808, proofUdp: true }), /own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ outbounds: [
    { tag: 'proxy', protocol: 'http',
      settings: { address: 'localhost', port: 18080 } },
    { tag: 'direct', protocol: 'freedom' }] }),
    { socksPort: 10808 }), /own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ outbounds: [
    { tag: 'proxy', protocol: 'socks',
      settings: { servers: [{ address: '0.0.0.0', port: 10808 }] } },
    { tag: 'direct', protocol: 'freedom' }] }),
    { socksPort: 10808 }), /own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ outbounds: [
    fullCfg.outbounds[0],
    { tag: 'direct', protocol: 'freedom',
      settings: { redirect: '[::1]:18080' } }] }),
    { socksPort: 10808 }), /own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    { protocol: 'socks', settings: { address: '127.0.0.1', port: 10808 } })),
    { socksPort: 10808 }), /own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ outbounds: [
    { tag: 'proxy', protocol: 'socks',
      settings: { address: '127.1', port: 18080 } },
    { tag: 'direct', protocol: 'freedom' }] }),
    { socksPort: 10808 }), /own inbound ports/));
check('F4 H-1R legit local-chain + remote proxy configs still build',
  (() => { const b = P.buildCustomXrayConfig(withCfg({ outbounds: [
      { tag: 'proxy', protocol: 'socks',
        settings: { address: '127.0.0.1', port: 7890 } },
      { tag: 'direct', protocol: 'freedom' }],
      routing: { rules: [
        { type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' },
        { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] } }),
      { socksPort: 10808 });
    return b.config.outbounds[0].settings.port === 7890; })() &&
  (() => { const b = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      { protocol: 'socks', settings: { address: 'proxy.example.net', port: 1080 } })),
      { socksPort: 10808 });
    return b.proofInbound.tag === 'socks-in'; })());
/* ---------- BUILD 2064 fix F5: adversarial round-3 H-1R2 + Low ---------- */
/* H-1R2(1): matched proxy-protocol inbound+outbound pairs —
 * dial targets are collected by shape from EVERY outbound
 * (servers[] / flat / vnext[] / peers[].endpoint / nested),
 * balancer-selected or not. */
const advPairCfg = (pairIn, pairOut) => ({
  inbounds: [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808,
    protocol: 'socks', settings: { auth: 'noauth', udp: true },
    sniffing: { enabled: true, destOverride: ['http', 'tls'] } }, pairIn],
  outbounds: [
    { tag: 'proxy', protocol: 'vless',
      settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' } },
    pairOut,
    { tag: 'direct', protocol: 'freedom' }],
  routing: { rules: [
    { type: 'field', domain: ['domain:speed.cloudflare.com',
      'domain:www.google.com'], outboundTag: 'proxy' },
    { type: 'field', inboundTag: [pairIn.tag], outboundTag: 'direct' },
    { type: 'field', network: 'tcp,udp', outboundTag: pairOut.tag }] },
});
const advSsPair = advPairCfg(
  { tag: 'ss-in', listen: '127.0.0.1', port: 11080, protocol: 'shadowsocks',
    settings: { method: 'aes-256-gcm', password: 'pw', network: 'tcp,udp' } },
  { tag: 'ss-out', protocol: 'shadowsocks',
    settings: { address: '127.0.0.1', port: 11080,
      method: 'aes-256-gcm', password: 'pw' } });
check('F5 H-1R2 shadowsocks pair (flat + servers[]) refused by name',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advSsPair)),
    { socksPort: 10808, proofUdp: true }), /"ss-out" \(shadowsocks\) dials loopback port 11080.*own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advPairCfg(
    { tag: 'ss-in', listen: '127.0.0.1', port: 11080, protocol: 'shadowsocks',
      settings: { method: 'aes-256-gcm', password: 'pw' } },
    { tag: 'ss-out', protocol: 'shadowsocks',
      settings: { servers: [{ address: '127.0.0.1', port: 11080,
        method: 'aes-256-gcm', password: 'pw' }] } }))),
    { socksPort: 10808, proofUdp: true }), /own inbound ports/));
check('F5 H-1R2 vless + trojan flat pairs refused by name',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advPairCfg(
    { tag: 'vl-in', listen: '127.0.0.1', port: 11081, protocol: 'vless',
      settings: { clients: [{ id: UUID }], decryption: 'none' } },
    { tag: 'vl-out', protocol: 'vless',
      settings: { address: '127.0.0.1', port: 11081, id: UUID, encryption: 'none' } }))),
    { socksPort: 10808, proofUdp: true }), /own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advPairCfg(
    { tag: 'tr-in', listen: '127.0.0.1', port: 11082, protocol: 'trojan',
      settings: { clients: [{ password: 'pw' }] } },
    { tag: 'tr-out', protocol: 'trojan',
      settings: { address: '127.0.0.1', port: 11082, password: 'pw' } }))),
    { socksPort: 10808, proofUdp: true }), /own inbound ports/));
check('F5 H-1R2 vmess vnext[] + wireguard peers[].endpoint + nested pair refused',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advPairCfg(
    { tag: 'vm-in', listen: '127.0.0.1', port: 11083, protocol: 'vmess',
      settings: { clients: [{ id: UUID }] } },
    { tag: 'vm-out', protocol: 'vmess',
      settings: { vnext: [{ address: '127.0.0.1', port: 11083,
        users: [{ id: UUID }] }] } }))),
    { socksPort: 10808, proofUdp: true }), /own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advPairCfg(
    { tag: 'wg-in', listen: '127.0.0.1', port: 11084, protocol: 'wireguard',
      settings: { secretKey: 'x' } },
    { tag: 'wg-out', protocol: 'wireguard',
      settings: { secretKey: 'x',
        peers: [{ publicKey: 'y', endpoint: '127.0.0.1:11084' }] } }))),
    { socksPort: 10808, proofUdp: true }), /own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advPairCfg(
    { tag: 'n-in', listen: '127.0.0.1', port: 11085, protocol: 'socks',
      settings: { auth: 'noauth' } },
    { tag: 'n-out', protocol: 'somefuture',
      settings: { deep: { list: [{ address: '127.0.0.1', port: 11085 }] } } }))),
    { socksPort: 10808, proofUdp: true }), /own inbound ports/));
check('F5 H-1R2 balancer selecting the SS loop refused (all outbounds checked)',
  (() => { const c = JSON.parse(JSON.stringify(advSsPair));
    c.outbounds[1].tag = 'ss-loop';
    c.routing = { balancers: [{ tag: 'bal', selector: ['ss-'] }], rules: [
      { type: 'field', domain: ['domain:speed.cloudflare.com'], outboundTag: 'proxy' },
      { type: 'field', inboundTag: ['ss-in'], outboundTag: 'direct' },
      { type: 'field', network: 'tcp,udp', balancerTag: 'bal' }] };
    return throws(() => P.buildCustomXrayConfig(
      P.parseCustomJson(JSON.stringify(c)), { socksPort: 10808, proofUdp: true }),
      /own inbound ports/); })() &&
  /* Unused (unrouted) re-entry outbound refuses too. */
  throws(() => P.buildCustomXrayConfig(withCfg({ outbounds: [
    ...fullCfg.outbounds,
    { tag: 'ss-idle', protocol: 'shadowsocks',
      settings: { servers: [{ address: '127.0.0.1', port: 18080,
        method: 'aes-256-gcm', password: 'pw' }] } }] }),
    { socksPort: 10808 }), /own inbound ports/));
/* H-1R2(2): loopback spellings normalized before the test. */
check('F5 H-1R2 loopback spellings refused (octal/hex/decimal/trailing-dot/mapped)',
  ['0177.0.0.1', '127.0.0.1.', '::ffff:127.0.0.1', '::ffff:7f00:1',
   '0x7f.0.0.1', '017700000001', '2130706433', '0x7f000001',
   '127.1', '0x7f.1', '0177.1', '[::ffff:7f00:0001]',
   '0:0:0:0:0:ffff:127.0.0.1', '::127.0.0.1', '0.0.0.1']
    .every(addr => throws(() => P.buildCustomXrayConfig(
      P.parseCustomJson(JSON.stringify(advPairCfg(
        { tag: 'x-in', listen: '127.0.0.1', port: 11083, protocol: 'socks',
          settings: { auth: 'noauth' } },
        { tag: 'again', protocol: 'socks',
          settings: { address: addr, port: 11083 } }))),
      { socksPort: 10808, proofUdp: true }), /own inbound ports/)));
/* H-1R2(3): inbound port ranges expand into the own-ports set. */
check('F5 H-1R2 inbound port range re-entry refused; range covering proof refused',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advPairCfg(
    { tag: 'r-in', listen: '127.0.0.1', port: '11084-11086', protocol: 'socks',
      settings: { auth: 'noauth' } },
    { tag: 'again', protocol: 'socks',
      settings: { address: '127.0.0.1', port: 11085 } }))),
    { socksPort: 10808, proofUdp: true }), /dials loopback port 11085.*own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(advPairCfg(
    { tag: 'r-in', listen: '127.0.0.1', port: '10800-10810', protocol: 'socks',
      settings: { auth: 'noauth' } },
    { tag: 'again', protocol: 'socks',
      settings: { address: 'proxy.example.net', port: 1080 } }))),
    { socksPort: 10808, proofUdp: true }), /port range "10800-10810" covers/));
check('F5 H-1R2 legit remote proxy + local chain to non-inbound port still build',
  (() => { const b = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      advPairCfg(
        { tag: 'ss-in', listen: '127.0.0.1', port: 11080, protocol: 'shadowsocks',
          settings: { method: 'aes-256-gcm', password: 'pw' } },
        { tag: 'ss-out', protocol: 'shadowsocks',
          settings: { address: 'ss.example.net', port: 8388,
            method: 'aes-256-gcm', password: 'pw' } }))),
      { socksPort: 10808, proofUdp: true });
    return b.proofInbound.tag === 'socks-in'; })() &&
  (() => { const b = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      advPairCfg(
        { tag: 'r-in', listen: '127.0.0.1', port: '11084-11086', protocol: 'socks',
          settings: { auth: 'noauth' } },
        { tag: 'again', protocol: 'socks',
          settings: { address: '127.0.0.1', port: 7890 } }))),
      { socksPort: 10808, proofUdp: true });
    return b.config.inbounds[1].port === '11084-11086'; })() &&
  /* Non-loopback numeric spellings are not loopback:
   * 0300.0250.0.1 is octal 192.168.0.1, 134744072 is 8.8.8.8. */
  ['0300.0250.0.1', '192.168.0.1', '134744072', '::ffff:808:808']
    .every(addr => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      advPairCfg(
        { tag: 'x-in', listen: '127.0.0.1', port: 11083, protocol: 'socks',
          settings: { auth: 'noauth' } },
        { tag: 'again', protocol: 'socks',
          settings: { address: addr, port: 11083 } }))),
      { socksPort: 10808, proofUdp: true }).proofInbound.tag === 'socks-in') &&
  /* Custom outbound: SS to the proof port refuses (any
   * spelling), remote SS and local non-inbound SS build. */
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    { protocol: 'shadowsocks',
      settings: { servers: [{ address: '0177.0.0.1', port: 10808,
        method: 'aes-256-gcm', password: 'pw' }] } })),
    { socksPort: 10808 }), /own inbound ports/) &&
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    { protocol: 'shadowsocks',
      settings: { servers: [{ address: 'ss.example.net', port: 8388,
        method: 'aes-256-gcm', password: 'pw' }] } })),
    { socksPort: 10808 }).proofInbound.tag === 'socks-in' &&
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    { protocol: 'shadowsocks',
      settings: { servers: [{ address: '127.0.0.1', port: 7890,
        method: 'aes-256-gcm', password: 'pw' }] } })),
    { socksPort: 10808 }).proofInbound.tag === 'socks-in');
/* F5 Low: only exact "none" disables a log file. */
check('F5 Low log.access/error NONE / padded none refused by name; exact none builds',
  ['NONE', ' none ', 'none\t', ' '].every(v =>
    throws(() => P.buildCustomXrayConfig(withCfg({
      log: { access: v, error: 'none', loglevel: 'warning' } }),
      { socksPort: 10808 }), /log\.access is set.*exactly "none"/) &&
    throws(() => P.buildCustomXrayConfig(withCfg({
      log: { access: 'none', error: v, loglevel: 'warning' } }),
      { socksPort: 10808 }), /log\.error names a log file path.*exactly "none"/)) &&
  P.buildCustomXrayConfig(withCfg({
    log: { access: 'none', error: 'none', loglevel: 'warning' } }),
    { socksPort: 10808 }).proofInbound.injected === true &&
  P.buildCustomXrayConfig(withCfg({
    log: { access: '', error: '', loglevel: 'warning' } }),
    { socksPort: 10808 }).proofInbound.injected === true);

/* ---------- BUILD 2064 fix F6: adversarial round-4 H-1R3/H-1R4 + Lows ---------- */
/* H-1R3: dns.hosts in-config resolution re-enters an own
 * inbound (round-4 shape verbatim). Dial-target hostnames
 * resolve through cfg.dns.hosts — exact / full: / domain:
 * / keyword: / regexp: keys, array values, chained
 * hostname values, spelling-normalized IP values — and a
 * loopback result at an own inbound port refuses by name. */
const advHostsCfg = (hosts, address, port) => ({
  inbounds: [
    { tag: 'socks-in', listen: '127.0.0.1', port: 10808, protocol: 'socks',
      settings: { auth: 'noauth', udp: true },
      sniffing: { enabled: true, destOverride: ['http', 'tls'] } },
    { tag: 's2', listen: '127.0.0.1', port: 11083, protocol: 'socks',
      settings: { auth: 'noauth' } }],
  outbounds: [
    { tag: 'proxy', protocol: 'blackhole' },
    { tag: 'loop', protocol: 'socks',
      settings: { address: address || 'node.example.net', port: port || 11083 },
      streamSettings: { sockopt: { domainStrategy: 'UseIP' } } },
    { tag: 'direct', protocol: 'freedom' }],
  dns: { hosts, servers: ['1.1.1.1'] },
  routing: { rules: [
    { type: 'field', domain: ['domain:speed.cloudflare.com',
      'domain:www.google.com', 'domain:cloudflare.com',
      'domain:api.ipify.org'], outboundTag: 'proxy' },
    { type: 'field', inboundTag: ['s2'], outboundTag: 'direct' },
    { type: 'field', network: 'tcp,udp', outboundTag: 'loop' }] },
});
const hostsRefused = (hosts, address, port) =>
  throws(() => P.buildCustomXrayConfig(
    P.parseCustomJson(JSON.stringify(advHostsCfg(hosts, address, port))),
    { socksPort: 10808, proofUdp: true }), /dns\.hosts entry/);
check('F6 H-1R3 dns.hosts loopback re-entry refused by name (round-4 shape)',
  hostsRefused({ 'node.example.net': '127.0.0.1' }) &&
  hostsRefused({ 'node.example.net': ['203.0.113.9', '127.0.0.1'] }) &&
  hostsRefused({ 'node.example.net': '127.0.0.1' }, 'node.example.net.') &&
  hostsRefused({ 'NODE.EXAMPLE.NET': '127.0.0.1' }) &&
  hostsRefused({ 'node.example.net': '127.0.0.1' }, 'NODE.EXAMPLE.NET') &&
  hostsRefused({ 'domain:example.net': '127.0.0.1' }) &&
  hostsRefused({ 'full:node.example.net': '127.0.0.1' }) &&
  hostsRefused({ 'keyword:example': '127.0.0.1' }) &&
  hostsRefused({ 'regexp:^node\\.example\\.net$': '127.0.0.1' }) &&
  /* Unevaluable key + loopback value + own-port hostname
   * dial refuses fail-closed (geosite:google really does
   * contain www.google.com, binary-verified). */
  hostsRefused({ 'geosite:google': '127.0.0.1' }, 'www.google.com') &&
  hostsRefused({ 'node.example.net': 'alias.example.net',
    'alias.example.net': '127.0.0.1' }) &&
  hostsRefused({ 'node.example.net': ['alias.example.net'],
    'domain:example.net': '127.0.0.1' }) &&
  /* Unevaluable entry first must not mask the exact chain. */
  hostsRefused({ 'geosite:google': 'alias.example.net',
    'node.example.net': 'alias.example.net',
    'alias.example.net': '127.0.0.1' }) &&
  ['::ffff:127.0.0.1', '::1', ' 127.0.0.1 ', '0177.0.0.1', '127.0.0.1.',
   'localhost'].every(v => hostsRefused({ 'node.example.net': v })) &&
  /* VLESS pair form: hostname address at the own vl-in port. */
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    Object.assign(advHostsCfg({ 'node.example.net': '127.0.0.1' }), {
      outbounds: [
        { tag: 'proxy', protocol: 'blackhole' },
        { tag: 'loop', protocol: 'vless',
          settings: { address: 'node.example.net', port: 11083, id: UUID,
            encryption: 'none' },
          streamSettings: { sockopt: { domainStrategy: 'UseIP' } } },
        { tag: 'direct', protocol: 'freedom' }] }))),
    { socksPort: 10808, proofUdp: true }), /dns\.hosts entry/));
check('F6 H-1R3 legit dns.hosts mappings still build (remote / local non-inbound / no-match keys)',
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'node.example.net': '203.0.113.9' }))),
    { socksPort: 10808, proofUdp: true }).proofInbound.tag === 'socks-in' &&
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'node.example.net': '127.0.0.1' }, 'node.example.net', 7890))),
    { socksPort: 10808, proofUdp: true }).proofInbound.tag === 'socks-in' &&
  /* Plain suffix key and trailing-dot key match nothing
   * in the core (binary-verified) — they build. */
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'example.net': '127.0.0.1' }))),
    { socksPort: 10808, proofUdp: true }).proofInbound.tag === 'socks-in' &&
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'node.example.net.': '127.0.0.1' }))),
    { socksPort: 10808, proofUdp: true }).proofInbound.tag === 'socks-in' &&
  /* geosite block entry with no own-port hostname dial. */
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'geosite:category-ads-all': '127.0.0.1',
      'node.example.net': '203.0.113.9' }, 'node.example.net', 443))),
    { socksPort: 10808, proofUdp: true }).proofInbound.tag === 'socks-in');
check('F6 H-1R3 dns.hosts proof-host loopback refused; public pin builds',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'speed.cloudflare.com': '127.0.0.1',
      'node.example.net': '203.0.113.9' }))),
    { socksPort: 10808, proofUdp: true }), /proof host "speed\.cloudflare\.com" to loopback/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'domain:cloudflare.com': '127.0.0.1',
      'node.example.net': '203.0.113.9' }))),
    { socksPort: 10808, proofUdp: true }), /proof host/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'keyword:google': '127.0.0.1',
      'node.example.net': '203.0.113.9' }))),
    { socksPort: 10808, proofUdp: true }), /proof host "www\.google\.com"/) &&
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'speed.cloudflare.com': '104.16.0.1',
      'node.example.net': '203.0.113.9' }))),
    { socksPort: 10808, proofUdp: true }).proofInbound.tag === 'socks-in');
/* F7 H-1R5: matcher spellings round 5 binary-proved
 * (fetch 200) — dot-prefixed domain: value is a
 * dot-suffix (subdomains, not apex), and regexp: keys
 * are always unknown (RE2 POSIX/Unicode classes compile
 * in JS with different meaning, so a JS no-match proved
 * nothing). Proof-host loopback refuses in the same
 * spellings (positive-only translated regexp check). */
const hostsBuild = (hosts, address, port) =>
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg(hosts, address, port))),
    { socksPort: 10808, proofUdp: true }).proofInbound.tag === 'socks-in';
check('F7 H-1R5 dot-suffix domain: and regexp: hosts re-entry refused by name',
  hostsRefused({ 'domain:.example.net': '127.0.0.1' }) &&
  hostsRefused({ 'domain:.EXAMPLE.NET': '127.0.0.1' }) &&
  hostsRefused({ 'domain:.example.net': ['203.0.113.9', '127.0.0.1'] }) &&
  hostsRefused({ 'regexp:^[[:alpha:]]+\\.example\\.net$': '127.0.0.1' }) &&
  hostsRefused({ 'regexp:^\\p{L}+\\.example\\.net$': '127.0.0.1' }) &&
  hostsRefused({ 'regexp:^[[:alpha:]]+\\.example\\.net$': 'alias.example.net',
    'alias.example.net': '127.0.0.1' }));
check('F7 H-1R5 legit neighbours still build (double-dot / plain suffix / apex / geosite+regexp alone / remote)',
  /* Core does not honour these keys (binary fetch 000). */
  hostsBuild({ 'domain:..example.net': '127.0.0.1' }) &&
  hostsBuild({ 'example.net': '127.0.0.1' }) &&
  /* Dot-suffix excludes the apex: dialling node.example.net
   * itself is not mapped by domain:.node.example.net. */
  hostsBuild({ 'domain:.node.example.net': '127.0.0.1' }) &&
  /* Unknown keys alone (no own-port hostname dial) build. */
  hostsBuild({ 'geosite:category-ads-all': '127.0.0.1' },
    'node.example.net', 443) &&
  hostsBuild({ 'regexp:^ads\\.example\\.com$': '127.0.0.1' },
    'node.example.net', 443) &&
  hostsBuild({ 'regexp:^[[:alpha:]]+\\.example\\.net$': '127.0.0.1' },
    'node.example.net', 443) &&
  /* Remote (non-loopback) mappings build, regexp included. */
  hostsBuild({ 'node.example.net': '203.0.113.9' }) &&
  hostsBuild({ 'regexp:^[[:alpha:]]+\\.example\\.net$': '203.0.113.9' }) &&
  hostsBuild({ 'domain:.example.net': '203.0.113.9' }));
check('F7 H-1R5 proof-host loopback refused in dot-suffix/POSIX/Unicode spellings; neighbours build',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'domain:.cloudflare.com': '127.0.0.1' },
      'node.example.net', 443))),
    { socksPort: 10808, proofUdp: true }), /proof host/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'regexp:^[[:alpha:]]+\\.cloudflare\\.com$': '127.0.0.1' },
      'node.example.net', 443))),
    { socksPort: 10808, proofUdp: true }), /proof host/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'regexp:^\\p{L}+\\.cloudflare\\.com$': '127.0.0.1' },
      'node.example.net', 443))),
    { socksPort: 10808, proofUdp: true }), /proof host/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'regexp:^speed\\.cloudflare\\.com$': '127.0.0.1' },
      'node.example.net', 443))),
    { socksPort: 10808, proofUdp: true }), /proof host "speed\.cloudflare\.com"/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'regexp:^[[:alpha:]]+\\.cloudflare\\.com$': 'alias.example.net',
      'alias.example.net': '127.0.0.1' }, 'node.example.net', 443))),
    { socksPort: 10808, proofUdp: true }), /proof host/) &&
  /* Public-IP pinning and unevaluable geosite: still build. */
  hostsBuild({ 'domain:.cloudflare.com': '104.16.0.1' },
    'node.example.net', 443) &&
  hostsBuild({ 'geosite:google': '127.0.0.1' }, 'node.example.net', 443));
check('F6 H-1R3 malformed dns/hosts shapes refuse by name (core rejects/panics)',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
    advHostsCfg({ 'node.example.net': null }))),
    { socksPort: 10808 }), /non-string value/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ dns: 'nope' }),
    { socksPort: 10808 }), /"dns" is not an object/) &&
  throws(() => P.buildCustomXrayConfig(withCfg({ dns: { hosts: 'nope' } }),
    { socksPort: 10808 }), /"dns\.hosts" is not an object/));
/* H-1R4: empty-string balancer selector selects freedom. */
const advBalCfg = selector => ({
  inbounds: [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808,
    protocol: 'socks', settings: { auth: 'noauth', udp: true } }],
  outbounds: [{ tag: 'proxy', protocol: 'blackhole' },
    { tag: 'direct', protocol: 'freedom' }],
  routing: { balancers: [{ tag: 'bal', selector }], rules: [
    { type: 'field', domain: ['domain:speed.cloudflare.com',
      'domain:www.google.com', 'domain:cloudflare.com',
      'domain:api.ipify.org'], outboundTag: 'proxy' },
    { type: 'field', network: 'tcp,udp', balancerTag: 'bal' }] },
});
const balBuild = selector => P.buildCustomXrayConfig(
  P.parseCustomJson(JSON.stringify(advBalCfg(selector))),
  { socksPort: 10808, proofUdp: true });
check('F6 H-1R4 empty/whitespace/null selector entries refused by name',
  [[''], ['proxy', ''], [' '], [null], '', 'proxy,,direct'].every(sel =>
    throws(() => balBuild(sel), /empty "selector" entry/)) &&
  throws(() => balBuild([]), /empty "selector" list/) &&
  throws(() => { const c = advBalCfg(['proxy']);
      delete c.routing.balancers[0].selector;
      return P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(c)),
        { socksPort: 10808 }); }, /empty "selector" list/) &&
  throws(() => balBuild([123]), /non-string "selector" entry/) &&
  /* Unused balancer with an empty entry refuses too. */
  throws(() => { const c = advBalCfg(['']);
      c.routing.rules = [{ type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }];
      return P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(c)),
        { socksPort: 10808 }); }, /empty "selector" entry/));
check('F6 H-1R4 selector prefixes of a freedom tag can select direct (d/dir/string forms)',
  [['d'], ['dir'], ['direct'], 'direct', 'proxy,direct', ['proxy', 'd']]
    .every(sel => throws(() => balBuild(sel),
      /matches all traffic and routes it direct/)));
check('F6 H-1R4 legit selectors still build (proxy prefix / raw-space prefixes match nothing)',
  balBuild(['proxy']).proofInbound.tag === 'socks-in' &&
  balBuild(['prox']).proofInbound.tag === 'socks-in' &&
  balBuild('proxy').proofInbound.tag === 'socks-in' &&
  /* F5 Low: "direct " is a raw prefix matching no tag in
   * the core (binary-verified fetch 000) — it builds. */
  balBuild(['direct ']).proofInbound.tag === 'socks-in' &&
  balBuild(' direct').proofInbound.tag === 'socks-in');
/* F6 Lows: proxySettings (core-removed) named refusal;
 * streamSettings downloadSettings dial targets walked. */
check('F6 Low proxySettings refuses by name (core removed it); null builds',
  throws(() => P.buildCustomXrayConfig(withCfg({ outbounds: [
      fullCfg.outbounds[0],
      { tag: 'direct', protocol: 'freedom', proxySettings: { tag: 'proxy' } }] }),
    { socksPort: 10808 }), /"proxySettings", which the shipped Xray core removed/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      { protocol: 'socks', settings: { address: 'proxy.example.net', port: 1080 },
        proxySettings: { tag: 'x' } })), { socksPort: 10808 }),
    /"proxySettings"/) &&
  P.buildCustomXrayConfig(withCfg({ outbounds: [
      fullCfg.outbounds[0],
      { tag: 'direct', protocol: 'freedom', proxySettings: null }] }),
    { socksPort: 10808 }).proofInbound.injected === true);
check('F6 downloadSettings dial target at own/proof port refused; remote builds',
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      { protocol: 'vless',
        settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' },
        streamSettings: { network: 'xhttp', xhttpSettings: {
          downloadSettings: { address: '127.0.0.1', port: 10808 } } } })),
    { socksPort: 10808 }), /own inbound ports/) &&
  throws(() => P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      Object.assign(advHostsCfg({ 'node.example.net': '203.0.113.9' }), {
        outbounds: [
          { tag: 'proxy', protocol: 'blackhole' },
          { tag: 'loop', protocol: 'vless',
            settings: { address: 'de.example.net', port: 443, id: UUID,
              encryption: 'none' },
            streamSettings: { network: 'xhttp', xhttpSettings: { extra: {
              downloadSettings: { address: '127.0.0.1', port: 11083 } } } } },
          { tag: 'direct', protocol: 'freedom' }] }))),
    { socksPort: 10808, proofUdp: true }), /own inbound ports/) &&
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      { protocol: 'vless',
        settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' },
        streamSettings: { network: 'xhttp', xhttpSettings: {
          downloadSettings: { address: 'dl.example.net', port: 443 } } } })),
    { socksPort: 10808 }).proofInbound.tag === 'socks-in' &&
  P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      { protocol: 'vless',
        settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' },
        streamSettings: { network: 'xhttp', xhttpSettings: {
          downloadSettings: { address: '127.0.0.1', port: 7890 } } } })),
    { socksPort: 10808 }).proofInbound.tag === 'socks-in');

/* Tiling pooling: network/port/IP/sourcePort/protocol unions. */
check('F4 tiling network-split + port-halves + mixes refused by name',
  [
    [{ network: 'tcp', outboundTag: 'direct' },
     { network: 'udp', outboundTag: 'direct' }],
    [{ port: '1-32767', outboundTag: 'direct' },
     { port: '32768-65535', outboundTag: 'direct' }],
    [{ network: 'tcp', port: '1-32767', outboundTag: 'direct' },
     { network: 'tcp', port: '32768-65535', outboundTag: 'direct' },
     { network: 'udp', outboundTag: 'direct' }],
    [{ ip: ['0.0.0.0/1'], outboundTag: 'direct' },
     { ip: ['128.0.0.0/1'], outboundTag: 'direct' }],
    [{ ip: ['0.0.0.0/1'], attrs: { k: 'v' }, outboundTag: 'direct' },
     { ip: ['128.0.0.0/1'], attrs: { k: 'v' }, outboundTag: 'direct' }],
    [{ sourcePort: '1-32767', outboundTag: 'direct' },
     { sourcePort: '32768-65535', outboundTag: 'direct' }],
    [{ protocol: ['http', 'tls'], outboundTag: 'direct' },
     { protocol: ['quic', 'bittorrent'], outboundTag: 'direct' }],
  ].every(rules => throws(() => P.buildCustomXrayConfig(withCfg({
      routing: { rules: rules.map(r => ({ type: 'field', ...r })) } }),
      { socksPort: 10808 }), /together match all traffic/)));
check('F4 tiling legit partial direct sets still build',
  [
    [{ network: 'tcp', outboundTag: 'direct' },
     { network: 'tcp,udp', outboundTag: 'proxy' }],
    [{ port: '80,443', outboundTag: 'direct' },
     { network: 'tcp,udp', outboundTag: 'proxy' }],
    [{ ip: ['geoip:ir'], outboundTag: 'direct' },
     { ip: ['geoip:cn'], outboundTag: 'direct' },
     { network: 'tcp,udp', outboundTag: 'proxy' }],
    [{ network: 'tcp', port: '1-32767', outboundTag: 'direct' },
     { network: 'udp', port: '32768-65535', outboundTag: 'direct' },
     { network: 'tcp,udp', outboundTag: 'proxy' }],
  ].every(rules => P.buildCustomXrayConfig(withCfg({
      routing: { rules: rules.map(r => ({ type: 'field', ...r })) } }),
      { socksPort: 10808 }).proofInbound.injected === true));

/* ---------- BUILD 2064 fix F8: adversarial round-6 H-1R6 ---------- */
/* The first-freedom credit over-approximated: a narrowed
 * proxy rule (process/attrs/localPort/localIP/sourceIP/
 * vlessRoute, domain/protocol/single-family-IP heuristics)
 * satisfied the check while general traffic defaulted to
 * the freedom first outbound (binary-proven 200 general /
 * 000 proof per shape). Credit is exact-only now. */
const advCreditCfg = (credit, opts) => {
  opts = opts || {};
  const proxy = { tag: 'proxy', protocol: 'vless',
    settings: { address: 'de.example.net', port: 443, id: UUID, encryption: 'none' } };
  const direct = { tag: 'direct', protocol: 'freedom' };
  return {
    inbounds: [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808,
      protocol: 'socks', settings: { auth: 'noauth', udp: true },
      sniffing: { enabled: opts.sniffing !== false,
        destOverride: ['http', 'tls'] } }],
    outbounds: opts.proxyFirst ? [proxy, direct] : [direct, proxy],
    routing: Object.assign({ rules: [
      { type: 'field', domain: ['domain:speed.cloudflare.com',
        'domain:www.google.com', 'domain:cloudflare.com',
        'domain:www.cloudflare.com', 'domain:api.ipify.org'],
        outboundTag: 'proxy' },
      credit] }, opts.routing || {}),
  };
};
const creditRule = o => Object.assign(
  { type: 'field', outboundTag: 'proxy' }, o);
const creditBuild = (credit, opts) => P.buildCustomXrayConfig(
  P.parseCustomJson(JSON.stringify(advCreditCfg(credit, opts))),
  { socksPort: 10808, proofUdp: true });
const creditRefused = (credit, opts) => throws(
  () => creditBuild(credit, opts), /first outbound "direct" is freedom/);
check('F8 H-1R6 narrowed credit rules refuse (process/attrs/local*/sourceIP/vlessRoute)',
  [
    { process: ['nope.exe'] }, { process: ['curl'] },
    { attrs: { method: 'POST' } }, { attrs: { method: 'GET' } },
    { attrs: { ':method': 'POST' } }, { attrs: { host: 'nope' } },
    { localPort: '1-2' }, { localIP: ['10.0.0.0/8'] },
    { sourceIP: ['10.0.0.0/8'] }, { vlessRoute: 443 }, { vlessRoute: 0 },
    /* Full-range spellings of the same fields earn no
     * credit either — the fields are narrowing for credit
     * as a class, however wide the value. */
    { localPort: '1-65535' }, { localIP: ['0.0.0.0/0', '::/0'] },
    { sourceIP: ['0.0.0.0/0', '::/0'] },
  ].every(o => creditRefused(creditRule(o))));
check('F8 H-1R6 partial-coverage credit refuses (domain/protocol/single-family/TLD)',
  creditRefused(creditRule({ domain: ['regexp:.*'] }), { sniffing: false }) &&
  creditRefused(creditRule({ domain: ['regexp:.*'] })) &&
  creditRefused(creditRule(
    { protocol: ['http', 'tls', 'quic', 'bittorrent'] }), { sniffing: false }) &&
  creditRefused(creditRule({ ip: ['0.0.0.0/0'] })) &&
  creditRefused(creditRule({ ip: ['::/0'] })) &&
  creditRefused(creditRule({ source: ['0.0.0.0/0'] })) &&
  creditRefused(creditRule({ domain: ['regexp:\\.[a-z]{2,5}$'] })) &&
  creditRefused(creditRule({ domain: ['keyword:'] })) &&
  creditRefused(creditRule({ ip: ['geoip:!cn'] })) &&
  creditRefused(creditRule({ ip: ['0.0.0.0/0', '::/0', 'geoip:ir'] })) &&
  /* Malformed CIDR bits refuse by name, never crash. */
  creditRefused(creditRule({ ip: ['0.0.0.0/abc', '::/0'] })) &&
  creditRefused(creditRule({ ip: ['0.0.0.0/33', '::/0'] })) &&
  /* Dest-IP earns no credit even both-family: AsIs it
   * cannot match a domain destination, IPIfNonMatch a
   * core-unresolvable name still falls through (both
   * binary-proven 200 general / 000 proof). */
  creditRefused(creditRule({ ip: ['0.0.0.0/0', '::/0'] })) &&
  creditRefused(creditRule(
    { ip: ['0.0.0.0/1', '128.0.0.0/1', '::/1', '8000::/1'] })) &&
  creditRefused(creditRule({ ip: ['0.0.0.0/0', '::/0'] }),
    { routing: { domainStrategy: 'IPIfNonMatch' } }) &&
  creditRefused(creditRule(
    { network: 'tcp,udp', ip: ['0.0.0.0/0', '::/0'] })));
check('F8 H-1R6 unknown/empty/user/inboundTag credit keys refuse; dangling target refuses',
  creditRefused(creditRule({ network: 'tcp,udp', zzzUnknown: 1 })) &&
  creditRefused(creditRule({ network: 'tcp,udp', name: 'all' })) &&
  creditRefused(creditRule({ network: 'tcp,udp', domain: [] })) &&
  creditRefused(creditRule({ network: 'tcp,udp', process: [] })) &&
  creditRefused(creditRule({ network: 'tcp,udp', attrs: {} })) &&
  creditRefused(creditRule({ user: ['someone'] })) &&
  creditRefused(creditRule({ inboundTag: ['socks-in'] })) &&
  creditRefused(creditRule({ inboundTag: [''] })) &&
  creditRefused({ type: 'field', network: 'tcp,udp', outboundTag: 'nope' }) &&
  creditRefused({ type: 'field', network: 'tcp,udp' }) &&
  creditRefused({ type: 'field', network: 'tcp,udp',
    outboundTag: 'proxy', balancerTag: 'bal' },
    { routing: { balancers: [{ tag: 'bal', selector: ['proxy'] }] } }) &&
  creditRefused({ type: 'field', network: 'tcp,udp', outboundTag: ' proxy' }) &&
  creditRefused({ type: 'field', network: 'tcp,udp', balancerTag: 'nope' }));
check('F8 H-1R6 inexact exact-field spellings refuse (network/port partial or core-inert)',
  [
    { network: 'tcp' }, { network: ' tcp,udp ' }, { network: ['tcp,udp'] },
    { network: ['tcp ', 'udp'] }, { network: 'tcp,udp,foo' },
    { network: 'tcp;udp' }, { network: '' },
    { port: '443' }, { port: '1-65534' }, { port: '2-65535' },
    { port: ['1-65535'] }, { port: '1-99999' }, { port: '' },
    { sourcePort: '1024-65535' },
    { network: 'tcp,udp', port: '443' },
    { network: 'tcp,udp', ip: ['0.0.0.0/0'] },
  ].every(o => creditRefused(creditRule(o))));
check('F8 H-1R6 case variants of the honoured matcher fields refuse by name',
  ['Process', 'LOCALPORT', 'LocalIp', 'SOURCEIP', 'VlessRoute', 'ATTRS']
    .every(k => {
      const o = {}; o[k] = k === 'ATTRS' ? { method: 'POST' } : ['nope.exe'];
      return throws(() => creditBuild(creditRule(o)),
        /is a case variant of the Xray key/);
    }) &&
  /* The walk bites proxy-first too — the key is gated
   * wherever it sits, not only in the credit position. */
  throws(() => creditBuild(creditRule({ Process: ['nope.exe'] }),
    { proxyFirst: true }), /is a case variant of the Xray key "process"/));
check('F8 H-1R6 genuine universal proxy credit builds (freedom-first)',
  [
    { network: 'tcp,udp' }, { network: 'TCP,UDP' }, { network: 'udp,tcp' },
    { network: ['tcp', 'udp'] }, { network: 'tcp, udp' },
    { port: '1-65535' }, { port: '0-65535' }, { sourcePort: '1-65535' },
    { source: ['0.0.0.0/0', '::/0'] },
    { source: ['0.0.0.0/1', '128.0.0.0/1', '::/1', '8000::/1'] },
    { domainMatcher: 'hybrid', network: 'tcp,udp' },
    {},
  ].every(o => creditBuild(creditRule(o)).proofInbound.tag === 'socks-in') &&
  creditBuild({ type: 'field', network: 'tcp,udp', balancerTag: 'bal' },
    { routing: { balancers: [{ tag: 'bal', selector: ['proxy'] }] } })
    .proofInbound.tag === 'socks-in');
check('F8 H-1R6 legit neighbours build (proxy-first narrowed; narrowed + real catch-all)',
  creditBuild(creditRule({ process: ['nope.exe'] }), { proxyFirst: true })
    .proofInbound.tag === 'socks-in' &&
  creditBuild(creditRule({ attrs: { method: 'POST' } }), { proxyFirst: true })
    .proofInbound.tag === 'socks-in' &&
  (() => { const c = advCreditCfg(creditRule({ process: ['nope.exe'] }));
    c.routing.rules.push(creditRule({ network: 'tcp,udp' }));
    return P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(c)),
      { socksPort: 10808, proofUdp: true }).proofInbound.tag === 'socks-in'; })());
check('F8 H-1R6 direct-side over-approximation stays fail-closed (process/attrs/localPort -> direct)',
  [
    { process: ['nope.exe'] }, { attrs: { method: 'POST' } },
    { localPort: '1-2' }, { domain: ['regexp:\\.[a-z]{2,5}$'] },
  ].every(o => throws(() => creditBuild(
      Object.assign({ type: 'field', outboundTag: 'direct' }, o),
      { proxyFirst: true }), /matches all traffic and routes it direct/)));
/* F8 Low: a canonical IP-literal dial at an own-inbound
 * port is never remapped by dns.hosts (binary-verified),
 * so an unknown loopback hosts entry no longer refuses
 * it; hostname dials keep the refusal. */
check('F8 Low public/private/v6 IP-literal dial at own port + unknown hosts builds; hostname refuses',
  hostsBuild({ 'regexp:^node\\.example\\.net$': '127.0.0.1' },
    '203.0.113.9', 11083) &&
  hostsBuild({ 'geosite:category-ads-all': '127.0.0.1' }, '203.0.113.9', 11083) &&
  hostsBuild({ '203.0.113.9': '127.0.0.1' }, '203.0.113.9', 11083) &&
  hostsBuild({ 'regexp:^node\\.example\\.net$': '127.0.0.1' },
    '192.168.1.1', 11083) &&
  hostsBuild({ 'regexp:^node\\.example\\.net$': '127.0.0.1' },
    '2606:4700:4700::1111', 11083) &&
  hostsRefused({ 'regexp:^node\\.example\\.net$': '127.0.0.1' },
    'node.example.net', 11083));

/* ---------- F1 M-2: host batch rewrites the PROOF inbound ---------- */
async function hostBatchLocks() {
  const M = require(path.join(ROOT, 'host', 'v2ray-manager.js'));
  async function runBatch(mgr, runId, items, concurrency) {
    await mgr.pingBatch({ runId, concurrency: concurrency || 2, items, final: true });
    let state;
    // BUILD 2064 sweep flake: 2.5 s poll raced batch finish under
    // VM load; 10 s deadline, same assertions.
    for (let i = 0; i < 400; i++) {
      state = await mgr.pingBatchState({ runId, since: 0 });
      if (state.finished) break;
      await new Promise(r => setTimeout(r, 25));
    }
    return state;
  }
  /* Custom shape: user socks FIRST, ember-proof-socks second
   * on the placeholder. The proof inbound — never the user's
   * — moves to each slot port. */
  const captures = [];
  const mgr = M.createV2rayManager({
    corePaths: { path: () => 'xray.exe' },
    measureImpl: async ({ configText, socksPort }) => {
      captures.push({ cfg: JSON.parse(configText), socksPort });
      await new Promise(r => setTimeout(r, 5));
      return { ms: 42 };
    },
  });
  const customPingCfg = JSON.stringify({ inbounds: [
    { tag: 'my-socks', listen: '127.0.0.1', port: 18080, protocol: 'socks',
      settings: { auth: 'password', accounts: [{ user: 'u', pass: 'p' }] } },
    { tag: 'ember-proof-socks', listen: '127.0.0.1', port: 10950, protocol: 'socks',
      settings: { auth: 'noauth', udp: true } }],
    outbounds: [{ tag: 'direct', protocol: 'freedom' }] });
  const st1 = await runBatch(mgr, 'f1-m2-custom', [
    { key: 0, configText: customPingCfg, prefilter: false },
    { key: 1, configText: customPingCfg, prefilter: false },
  ]);
  check('F1 M-2 batch rewrites ember-proof-socks, user socks untouched',
    st1.finished && st1.measured === 2 && captures.length === 2 &&
    captures.every(c => {
      const user = c.cfg.inbounds.find(i => i.tag === 'my-socks');
      const proof = c.cfg.inbounds.find(i => i.tag === 'ember-proof-socks');
      return user.port === 18080 && proof.port === c.socksPort;
    }) && captures.some(c => c.socksPort === 10951),
    JSON.stringify(captures.map(c => [c.socksPort,
      c.cfg.inbounds.map(i => i.tag + ':' + i.port)])));
  /* Placeholder shapes: regular socks-in and sing-box. */
  const captures2 = [];
  const mgr2 = M.createV2rayManager({
    corePaths: { path: () => 'xray.exe' },
    measureImpl: async ({ configText, socksPort }) => {
      captures2.push({ cfg: JSON.parse(configText), socksPort });
      return { ms: 1 };
    },
  });
  const st2 = await runBatch(mgr2, 'f1-m2-placeholder', [
    { key: 0, prefilter: false, configText: JSON.stringify({ inbounds: [
      { tag: 'socks-in', listen: '127.0.0.1', port: 10950, protocol: 'socks' }],
      outbounds: [{ protocol: 'freedom' }] }) },
    { key: 1, prefilter: false, engine: 'singbox', configText: JSON.stringify({
      inbounds: [{ type: 'socks', tag: 'in', listen: '127.0.0.1', listen_port: 10950 }],
      outbounds: [{ type: 'direct' }] }) },
  ]);
  check('F1 M-2 placeholder socks-in / sing-box listen_port rewritten to slot',
    st2.measured === 2 && captures2.every(c =>
      (c.cfg.inbounds[0].port === c.socksPort ||
       c.cfg.inbounds[0].listen_port === c.socksPort)));
  /* No proof/placeholder inbound: refuse by name, never
   * rewrite the user's only socks inbound. */
  let measured3 = 0;
  const mgr3 = M.createV2rayManager({
    corePaths: { path: () => 'xray.exe' },
    measureImpl: async () => { measured3++; return { ms: 1 }; },
  });
  const st3 = await runBatch(mgr3, 'f1-m2-refuse', [
    { key: 0, prefilter: false, configText: JSON.stringify({ inbounds: [
      { tag: 'my-socks', listen: '127.0.0.1', port: 10808, protocol: 'socks' }],
      outbounds: [{ protocol: 'freedom' }] }) },
  ], 1);
  check('F1 M-2 no proof/placeholder inbound refuses by name, unmeasured',
    measured3 === 0 && st3.failed === 1 &&
    /no Ember proof SOCKS inbound/.test(st3.results[0].error),
    JSON.stringify(st3.results));
}

/* ---------- BUILD 2065 R-2: CI wiring locks ----------
 * The binary legs below are only a CI gate if the workflow
 * actually hands this suite the shipped core. Pin every leg
 * of that wiring: Fetch sidecars (which builds the sidecar
 * from the hash-pinned source archive) runs BEFORE Locks;
 * the Locks step sets EMBER_XRAY_BIN to the sidecar's
 * absolute path under github.workspace and demands it via
 * EMBER_REQUIRE_XRAY_BIN=1; build-windows.ps1's Locks stage
 * resolves/validates/logs it before the stub loop and
 * throws in CI instead of skipping. Removing or drifting
 * any of these fails this suite in the same Locks run. */
{
  const repoFile = rel => fs.readFileSync(path.join(ROOT, '..', rel), 'utf8')
    .replace(/\r\n/g, '\n');
  const wf = repoFile('.github/workflows/windows.yml');
  const buildPs1 = repoFile('scripts/build-windows.ps1');
  const fetchPs1 = repoFile('scripts/fetch-windows-sidecars.ps1');
  const fetchIdx = wf.indexOf('- name: Fetch sidecars');
  const locksIdx = wf.indexOf('- name: Locks');
  const buildIdx = wf.indexOf('- name: Build');
  check('R-2 CI runs Fetch sidecars before Locks (shipped core exists when Locks starts)',
    fetchIdx >= 0 && locksIdx > fetchIdx &&
    wf.includes('run: ./scripts/fetch-windows-sidecars.ps1'));
  const locksStep = (locksIdx >= 0 && buildIdx > locksIdx)
    ? wf.slice(locksIdx, buildIdx) : '';
  check('R-2 CI Locks step sets EMBER_XRAY_BIN to the shipped sidecar under github.workspace',
    locksStep.includes(
      'EMBER_XRAY_BIN: ${{ github.workspace }}\\tools\\sidecars\\xray\\xray.exe'),
    locksStep.slice(0, 400));
  check('R-2 CI Locks step demands the binary (EMBER_REQUIRE_XRAY_BIN=1, no UNTESTED skip)',
    locksStep.includes("EMBER_REQUIRE_XRAY_BIN: '1'") &&
    locksStep.includes('run: ./scripts/build-windows.ps1 -Stage Locks'));
  check('R-2 fetch script builds xray.exe into tools\\sidecars\\xray from the pinned source archive',
    fetchPs1.includes("$dest = Join-Path $root 'tools\\sidecars\\xray'") &&
    fetchPs1.includes(
      "'https://github.com/patterniha/Xray-core/archive/6de03d0.zip'") &&
    fetchPs1.includes(
      "'eb299e4237c393d7a643de088d120b4ed6fd0c1341889403399207b1977b552e'") &&
    fetchPs1.includes("-o (Join-Path $dest 'xray.exe')"));
  const locksStageIdx = buildPs1.indexOf("if ($Stage -in 'Full', 'Locks')");
  const r2Idx = buildPs1.indexOf('$shippedXrayBin = "$root\\tools\\sidecars\\xray\\xray.exe"');
  const stubLoopIdx = buildPs1.indexOf('foreach ($suite in $stubSuites)');
  check('R-2 build-windows.ps1 Locks stage resolves the shipped sidecar before the stub loop',
    locksStageIdx >= 0 && r2Idx > locksStageIdx &&
    stubLoopIdx > r2Idx &&
    buildPs1.includes('$env:EMBER_XRAY_BIN = $shippedXrayBin'));
  check('R-2 build-windows.ps1 throws in CI on unset/missing/non-shipped binary and logs its SHA-256',
    buildPs1.includes("$requireXrayBin = ($env:CI -eq 'true')") &&
    buildPs1.includes('EMBER_XRAY_BIN is unset in CI') &&
    buildPs1.includes('EMBER_XRAY_BIN points at a missing binary') &&
    buildPs1.includes('is not the shipped sidecar core') &&
    buildPs1.includes(
      'Get-FileHash -Path $env:EMBER_XRAY_BIN -Algorithm SHA256'));
}

/* ---------- real-binary leg (required in CI, R-2) ---------- */
const bin = process.env.EMBER_XRAY_BIN;
const requireBin = process.env.CI === 'true' ||
  (!!process.env.EMBER_REQUIRE_XRAY_BIN &&
    !['0', 'false'].includes(
      String(process.env.EMBER_REQUIRE_XRAY_BIN).toLowerCase()));
/* Run the core from its own folder: the shipped sidecar
 * layout keeps geoip.dat/geosite.dat beside xray.exe, and
 * the geoip:ir leg must resolve them exactly as the shipped
 * app does, whatever cwd Locks was invoked from. */
const binDir = bin ? path.dirname(path.resolve(bin)) : null;
(async () => {
  await hostBatchLocks();
  if (bin && fs.existsSync(bin)) {
    const geoipBuilt = P.buildCustomXrayConfig(withCfg({ routing: { rules: [
      { type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' },
      { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] } }),
      { socksPort: 10808 });
    const accessNoneBuilt = P.buildCustomXrayConfig(withCfg({
      log: { access: 'none', error: 'none', loglevel: 'warning' } }),
      { socksPort: 10808 });
    const headersBuilt = (() => { const c = JSON.parse(JSON.stringify(fullCfg));
      c.outbounds[0].streamSettings.wsSettings.headers =
        { Path: '/y', Host: 'cdn.example.net', 'User-Agent': 'probe' };
      return P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(c)),
        { socksPort: 10808 }); })();
    const rangeBuilt = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      advPairCfg(
        { tag: 'r-in', listen: '127.0.0.1', port: '11084-11086', protocol: 'socks',
          settings: { auth: 'noauth' } },
        { tag: 'again', protocol: 'socks',
          settings: { address: '127.0.0.1', port: 7890 } }))),
      { socksPort: 10808, proofUdp: true });
    const remoteSsBuilt = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      advPairCfg(
        { tag: 'ss-in', listen: '127.0.0.1', port: 11080, protocol: 'shadowsocks',
          settings: { method: 'aes-256-gcm', password: 'pw', network: 'tcp,udp' } },
        { tag: 'ss-out', protocol: 'shadowsocks',
          settings: { address: 'ss.example.net', port: 8388,
            method: 'aes-256-gcm', password: 'pw' } }))),
      { socksPort: 10808, proofUdp: true });
    const chainBuilt = P.buildCustomXrayConfig(withCfg({ outbounds: [
      { tag: 'proxy', protocol: 'socks',
        settings: { address: '127.0.0.1', port: 7890 } },
      { tag: 'direct', protocol: 'freedom' }],
      routing: { rules: [{ type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] } }),
      { socksPort: 10808 });
    const hostsRemoteBuilt = P.buildCustomXrayConfig(P.parseCustomJson(JSON.stringify(
      advHostsCfg({ 'node.example.net': '203.0.113.9',
        'speed.cloudflare.com': '104.16.0.1' }))),
      { socksPort: 10808, proofUdp: true });
    const selectorSpaceBuilt = balBuild(['direct ']);
    const creditBuilt = creditBuild(creditRule({ network: 'tcp,udp' }));
    for (const [label, cfg] of [
      ['full custom verbatim + proof inbound', built.config],
      ['custom outbound generated', obBuilt.config],
      ['reuse user SOCKS', reuseBuilt.config],
      ['F1 legit geoip:ir direct + universal proxy', geoipBuilt.config],
      ['F1 log.access/error none', accessNoneBuilt.config],
      ['F4 ws header Path/Host/User-Agent', headersBuilt.config],
      ['F4 legit local-chain socks outbound', chainBuilt.config],
      ['F5 legit inbound port range + local chain', rangeBuilt.config],
      ['F5 legit remote shadowsocks pair shape', remoteSsBuilt.config],
      ['F6 legit dns.hosts remote mapping + proof-host public pin', hostsRemoteBuilt.config],
      ['F6 legit selector ["direct "] raw prefix', selectorSpaceBuilt.config],
      ['F8 legit freedom-first + universal proxy credit', creditBuilt.config],
    ]) {
      const r = spawnSync(bin, ['run', '-test', '-config', 'stdin:'],
        { input: JSON.stringify(cfg), encoding: 'utf8', timeout: 20000, cwd: binDir });
      check('M-1 real binary run -test: ' + label, r.status === 0,
        'exit=' + r.status + ' ' + String(r.stderr || r.stdout || '').slice(0, 300));
    }
    /* F1 B-1: the core itself ACCEPTS the adversarial
     * case-variant shape (run -test only, nothing listens) —
     * the builder refusal above is the only thing between it
     * and a LAN SOCKS + access log. */
    /* BUILD 2065 CI repair: forward slashes — a raw Windows
     * tmpdir path spliced into JSON text carries unescaped
     * backslashes and the core rejects the JSON itself
     * (exit 23 in CI Locks, first shipped-core run). */
    const rawText = advB1Text.replace('/tmp/adv/access3.log',
      path.join(require('os').tmpdir(), 'ember-f1-adv-access.log')
        .replace(/\\/g, '/'));
    const raw = spawnSync(bin, ['run', '-test', '-config', 'stdin:'],
      { input: rawText, encoding: 'utf8', timeout: 20000, cwd: binDir });
    try { fs.unlinkSync(path.join(require('os').tmpdir(),
      'ember-f1-adv-access.log')); } catch {}
    check('F1 B-1 real binary accepts raw case-variant shape (gate must refuse it)',
      raw.status === 0, 'exit=' + raw.status + ' ' +
      String(raw.stderr || raw.stdout || '').slice(0, 300));
    /* F4 B-1R: the core likewise ACCEPTS the raw long-s
     * shape (run -test only) — the builder refusal above is
     * the only thing between it and an access log. */
    const rawLongS = JSON.stringify({
      log: { 'acceſs': path.join(require('os').tmpdir(), 'ember-f4-adv-access.log'),
        loglevel: 'warning' },
      inbounds: [{ tag: 'socks-in', listen: '127.0.0.1', port: 10808,
        protocol: 'socks', settings: { auth: 'noauth', udp: true } }],
      outbounds: [{ tag: 'direct', protocol: 'freedom' }] });
    const rawS = spawnSync(bin, ['run', '-test', '-config', 'stdin:'],
      { input: rawLongS, encoding: 'utf8', timeout: 20000, cwd: binDir });
    try { fs.unlinkSync(path.join(require('os').tmpdir(),
      'ember-f4-adv-access.log')); } catch {}
    check('F4 B-1R real binary accepts raw long-s shape (gate must refuse it)',
      rawS.status === 0, 'exit=' + rawS.status + ' ' +
      String(rawS.stderr || rawS.stdout || '').slice(0, 300));
    /* F5 H-1R2: the core likewise ACCEPTS the raw
     * shadowsocks-pair re-entry shape (run -test only) —
     * the builder refusal above is the only thing between
     * it and proof-passing direct traffic. */
    const rawPair = spawnSync(bin, ['run', '-test', '-config', 'stdin:'],
      { input: JSON.stringify(advSsPair), encoding: 'utf8', timeout: 20000, cwd: binDir });
    check('F5 H-1R2 real binary accepts raw SS-pair shape (gate must refuse it)',
      rawPair.status === 0, 'exit=' + rawPair.status + ' ' +
      String(rawPair.stderr || rawPair.stdout || '').slice(0, 300));
    /* F6 H-1R3/H-1R4: the core likewise ACCEPTS the raw
     * dns.hosts re-entry shape and the empty-selector
     * balancer (run -test only) — the builder refusals
     * above are the only thing between them and
     * proof-passing direct traffic. */
    for (const [label, rawCfg] of [
      ['F6 H-1R3 real binary accepts raw dns.hosts re-entry shape (gate must refuse it)',
        advHostsCfg({ 'node.example.net': '127.0.0.1' })],
      ['F6 H-1R4 real binary accepts raw empty-selector balancer (gate must refuse it)',
        advBalCfg([''])],
      /* F7 H-1R5: the three round-5 spellings likewise load
       * in the core (live fetch 200/200 each, rig-verified) —
       * the builder refusals above are the only barrier. */
      ['F7 H-1R5 real binary accepts raw domain:.example.net hosts shape (gate must refuse it)',
        advHostsCfg({ 'domain:.example.net': '127.0.0.1' })],
      ['F7 H-1R5 real binary accepts raw POSIX regexp hosts shape (gate must refuse it)',
        advHostsCfg({ 'regexp:^[[:alpha:]]+\\.example\\.net$': '127.0.0.1' })],
      ['F7 H-1R5 real binary accepts raw Unicode regexp hosts shape (gate must refuse it)',
        advHostsCfg({ 'regexp:^\\p{L}+\\.example\\.net$': '127.0.0.1' })],
      /* F8 H-1R6: the narrowed-credit shapes likewise load
       * in the core (live fetch 200 general / 000 proof
       * each, rig-verified) — the builder first-freedom
       * refusal above is the only barrier. */
      ['F8 H-1R6 real binary accepts raw process-credit shape (gate must refuse it)',
        advCreditCfg(creditRule({ process: ['nope.exe'] }))],
      ['F8 H-1R6 real binary accepts raw attrs-credit shape (gate must refuse it)',
        advCreditCfg(creditRule({ attrs: { method: 'POST' } }))],
      ['F8 H-1R6 real binary accepts raw Process case-variant shape (gate must refuse it)',
        advCreditCfg(creditRule({ Process: ['nope.exe'] }))],
    ]) {
      const rawF6 = spawnSync(bin, ['run', '-test', '-config', 'stdin:'],
        { input: JSON.stringify(rawCfg), encoding: 'utf8', timeout: 20000, cwd: binDir });
      check(label, rawF6.status === 0, 'exit=' + rawF6.status + ' ' +
        String(rawF6.stderr || rawF6.stdout || '').slice(0, 300));
    }
  } else if (bin) {
    /* Set but missing is never a skip, anywhere: the caller
     * named a core and it is not there. */
    check('R-2 real-binary leg: EMBER_XRAY_BIN points at an existing binary',
      false, bin + ' does not exist — refusing to skip the shipped-core legs');
  } else if (requireBin) {
    check('R-2 real-binary leg required in CI (EMBER_XRAY_BIN = shipped sidecar)',
      false, 'EMBER_XRAY_BIN unset while CI/EMBER_REQUIRE_XRAY_BIN demands ' +
        'the shipped-core legs — refusing an UNTESTED skip in CI');
  } else {
    console.log('UNTESTED real-binary leg (EMBER_XRAY_BIN unset, local only)');
  }
  console.log('\nbuild2064-wa: ' + pass + ' pass, ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAIL harness: ' + (e && e.stack || e)); process.exit(1); });
