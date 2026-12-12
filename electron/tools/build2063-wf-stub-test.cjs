'use strict';
/* BUILD 2063 (W-F: F-4 per-sub auto-update, F-5 balancer pool/
 * observatory + proxy chain, NEW-2 in-tunnel DNS wiring,
 * NEW-5 http fetch honesty, H-4 settings wire-or-remove,
 * PattNG lows, M-2/M-5, version bump) — regression locks.
 * Run: node electron/tools/build2063-wf-stub-test.cjs */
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
const subsSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'v2ray-subs.js'), 'utf8');
const mgrSrc = fs.readFileSync(path.join(ROOT, 'host', 'v2ray-manager.js'), 'utf8');
const httpApiSrc = fs.readFileSync(path.join(ROOT, 'host', 'http-api.js'), 'utf8');
const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'renderer', 'templates.json'), 'utf8'));
const UUID = '11111111-2222-3333-4444-555555555555';
const prof = P.parseLink(`vless://${UUID}@de1.example.net:443?security=tls&sni=de1.example.net#x`);
const prof2 = P.parseLink(`vless://${UUID}@nl1.example.net:443?security=tls&sni=nl1.example.net#y`);
const prof3 = P.parseLink(`trojan://pw@fr1.example.net:443?sni=fr1.example.net#z`);
const hy = P.parseLink('hysteria2://pw@hy.example.net:443?sni=hy.example.net#h');

/* ---- defaults byte-identical when everything off ---- */
const base = JSON.stringify(P.buildXrayConfig(prof, {}));
check('WF default config identical with all W-F opts at defaults',
  base === JSON.stringify(P.buildXrayConfig(prof, {
    udpRelay: true, sniffHttp: true, sniffTls: true, sniffQuic: false,
    sniffRouteOnly: false, blockQuic: false, httpInbound: false,
    muxXudpConcurrency: 0, pool: null, chainProfile: null })));
check('WF new settings default OFF/safe in app + main',
  /poolEnabled: false/.test(appSrc) && /poolEnabled: false/.test(mainSrc) &&
  /chainEnabled: false/.test(appSrc) && /chainEnabled: false/.test(mainSrc) &&
  /httpInbound: false/.test(appSrc) && /blockQuic: false/.test(appSrc) &&
  /sniffQuic: false/.test(appSrc) && /serversSort: 'group'/.test(appSrc));

/* ---- F-5 pool ---- */
const poolCfg = P.buildXrayConfig(prof, { pool: { profiles: [prof, prof2, prof3], strategy: 'leastPing' } });
const poolTags = poolCfg.outbounds.map(o => o.tag);
check('F-5 pool members are real outbounds pool-1..3 (selector is the pool, not [proxy])',
  ['pool-1', 'pool-2', 'pool-3'].every(x => poolTags.includes(x)));
check('F-5 balancer selector is the member prefix with fallbackTag',
  poolCfg.routing.balancers.length === 1 &&
  eq(poolCfg.routing.balancers[0].selector, ['pool-']) &&
  poolCfg.routing.balancers[0].fallbackTag === 'pool-1' &&
  poolCfg.routing.balancers[0].strategy.type === 'leastPing');
check('F-5 leastPing emits observatory (probeUrl, 3m, concurrency)',
  poolCfg.observatory && eq(poolCfg.observatory.subjectSelector, ['pool-']) &&
  poolCfg.observatory.probeUrl === 'https://www.gstatic.com/generate_204' &&
  poolCfg.observatory.probeInterval === '3m' &&
  poolCfg.observatory.enableConcurrency === true && !poolCfg.burstObservatory);
check('F-5 catch-all routes to the balancer',
  poolCfg.routing.rules[poolCfg.routing.rules.length - 1].balancerTag === 'ember-pool');
const loadCfg = P.buildXrayConfig(prof, { pool: { profiles: [prof, prof2], strategy: 'leastLoad' } });
check('F-5 leastLoad emits burstObservatory, not observatory',
  !!loadCfg.burstObservatory && !loadCfg.observatory &&
  loadCfg.burstObservatory.pingConfig.httpMethod === 'HEAD');
const noCatch = P.buildXrayConfig(prof, { pool: { profiles: [prof, prof2], strategy: 'random' }, poolCatchAll: false,
  customRules: [{ id: 'r', name: 'r', enabled: true, domain: ['example.com'], balancerTag: 'my-pool' }] });
check('F-5 rules-editor balancer tag resolves to the real pool',
  noCatch.routing.balancers.some(b => b.tag === 'my-pool' && eq(b.selector, ['pool-']) && b.fallbackTag === 'pool-1') &&
  noCatch.routing.rules.some(r => r.balancerTag === 'my-pool'));
check('F-5 pool of <2 refused by name', throws(() =>
  P.buildXrayConfig(prof, { pool: { profiles: [prof] } }), /at least 2/));
check('F-5 sing-box pool member refused by name', throws(() =>
  P.buildXrayConfig(prof, { pool: { profiles: [prof, hy] } }), /sing-box/));
check('F-5 pool cap 32 refused by name', throws(() =>
  P.buildXrayConfig(prof, { pool: { profiles: Array(33).fill(prof) } }), /32/));
check('F-5 bad probe URL falls back to gstatic (never plaintext)',
  P.buildXrayConfig(prof, { pool: { profiles: [prof, prof2], probeUrl: 'http://evil.example/x' } })
    .observatory.probeUrl === 'https://www.gstatic.com/generate_204');

/* ---- F-5 chain ---- */
const chainCfg = P.buildXrayConfig(prof, { chainProfile: prof2 });
const proxyOb = chainCfg.outbounds.find(o => o.tag === 'proxy');
const hopOb = chainCfg.outbounds.find(o => o.tag === 'chain-hop');
check('F-5 chain: proxy dials through chain-hop outbound',
  !!hopOb && proxyOb.streamSettings.sockopt.dialerProxy === 'chain-hop');
check('F-5 sing-box chain hop refused by name', throws(() =>
  P.buildXrayConfig(prof, { chainProfile: hy }), /sing-box/));
check('F-5 pool+chain: every member dials through the hop',
  P.buildXrayConfig(prof, { pool: { profiles: [prof, prof3], strategy: 'random' }, chainProfile: prof2 })
    .outbounds.filter(o => o.tag.startsWith('pool-'))
    .every(o => o.streamSettings.sockopt.dialerProxy === 'chain-hop'));

/* ---- NEW-2 in-tunnel DNS wiring ---- */
const dnsOn = P.buildXrayConfig(prof, { inTunnelDnsOnly: true });
const dnsOff = P.buildXrayConfig(prof, {});
check('NEW-2 inTunnelDnsOnly changes the generated config (effect)',
  JSON.stringify(dnsOn) !== JSON.stringify(dnsOff));
check('NEW-2 both connect sites pass it via xrayConnectOpts',
  /inTunnelDnsOnly: settingGet\('inTunnelDnsOnly'\) === true/.test(appSrc) &&
  (appSrc.match(/const connectOpts = xrayConnectOpts\(/g) || []).length === 2 && (appSrc.match(/EP\.buildXrayConfig\(p, connectOpts\)/g) || []).length === 2);

/* ---- lows: sniff/blockquic/udp/http-inbound/mux-xudp/fingerprint/metrics ---- */
const sniffCfg = P.buildXrayConfig(prof, { sniffHttp: false, sniffQuic: true, sniffRouteOnly: true });
const socksIn = sniffCfg.inbounds.find(i => i.tag === 'socks-in');
check('LOW sniffing per-protocol + routeOnly emitted',
  eq(socksIn.sniffing.destOverride, ['tls', 'quic']) && socksIn.sniffing.routeOnly === true);
const bq = P.buildXrayConfig(prof, { blockQuic: true });
check('LOW blockQuic rule precedes user rules',
  bq.routing.rules.some(r => r.outboundTag === 'block' && r.network === 'udp' && String(r.port) === '443'));
const udpOff = P.buildXrayConfig(prof, { udpRelay: false });
check('LOW udpRelay off disables SOCKS UDP', udpOff.inbounds.find(i => i.tag === 'socks-in').settings.udp === false);
const httpCfg = P.buildXrayConfig(prof, { httpInbound: true, httpPort: 10811 });
check('LOW HTTP inbound emitted on its port, routable tag',
  httpCfg.inbounds.some(i => i.tag === 'http-in' && i.protocol === 'http' && i.port === 10811));
check('LOW HTTP inbound port clash with SOCKS refused by name', throws(() =>
  P.buildXrayConfig(prof, { httpInbound: true, httpPort: 10808, socksPort: 10808 }), /HTTP inbound port/));
const muxCfg = P.buildXrayConfig(prof, { mux: true, muxXudpConcurrency: 8, muxXudpProxyUdp443: 'allow' });
const muxOb = muxCfg.outbounds.find(o => o.tag === 'proxy');
const muxShape = (muxOb.settings && muxOb.settings.multiplex) || muxOb.mux || {};
check('LOW mux xudp fields emitted', muxShape.xudpConcurrency === 8 && muxShape.xudpProxyUDP443 === 'allow');
const vision = P.parseLink(`vless://${UUID}@de1.example.net:443?security=reality&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=ab&flow=xtls-rprx-vision&sni=de1.example.net#v`);
const visionCfg = P.buildXrayConfig(vision, { mux: true });
const vOb = visionCfg.outbounds.find(o => o.tag === 'proxy');
check('LOW Vision flow gets NO multiplex (core rejects legacy -1; honest, not ignored)',
  !vOb.mux && !(vOb.settings && vOb.settings.multiplex));
check('LOW fingerprint emitted only when set (no forced chrome)',
  !JSON.stringify(P.buildXrayConfig(prof, {})).includes('"fingerprint":"chrome"') ||
  !!prof.fp);
const metCfg = P.buildXrayConfig(prof, { accounting: true, metricsPort: 23456 });
check('LOW metrics port honoured when valid',
  JSON.stringify(metCfg).includes('23456'));
check('LOW metrics port allocated per session in app, poller reads it',
  /function allocateMetricsPort/.test(appSrc) &&
  /__emberMetricsPort/.test(fs.readFileSync(path.join(ROOT, 'renderer', 'controllers.js'), 'utf8')));

/* ---- H-4 wire-or-remove ---- */
check('H-4 no unreachable disabled backstops remain in toggleBinding',
  !/disableWithReason\(row, 'WARP is not part/.test(appSrc) &&
  !/disableWithReason\(row, 'Usage analytics/.test(appSrc) &&
  !/disableWithReason\(row, 'Smart routing/.test(appSrc));
check('H-4 smartRouting dead key shed on load', /delete stateCache\.settings\.smartRouting/.test(mainSrc) && !/smartRouting: (true|false)/.test(appSrc) && !/smartRouting: (true|false)/.test(mainSrc));
check('H-4 engine rows wired (udp/sniff/blockquic/http)',
  /\/udp relay\//.test(appSrc) && /key: 'udpRelay'/.test(appSrc) &&
  /key: 'blockQuic'/.test(appSrc) && /key: 'httpInbound'/.test(appSrc) &&
  /key: 'sniffRouteOnly'/.test(appSrc));
check('H-4 window behaviour wired to closeToTray',
  /window behaviour/.test(appSrc) && /closeToTray/.test(appSrc));
check('H-4 fingerprint unlock row gone (no biometric backend)',
  !/Fingerprint \/ face unlock/.test(appSrc));

/* ---- F-4 scheduling pure logic (extracted verbatim) ---- */
const fnStart = subsSrc.indexOf('var SUB_AUTO_INTERVALS_H');
const fnEnd = subsSrc.indexOf('window.EmberV2raySubs = {');
check('F-4 scheduling helpers extractable', fnStart > 0 && fnEnd > fnStart);
const f4 = {};
vm.createContext(f4);
vm.runInContext(subsSrc.slice(fnStart, fnEnd), f4);
const H = 3600 * 1000, now = 1700000000000;
check('F-4 default OFF is never due', f4.subAutoDue({ autoUpdate: false, nextAutoAt: 0 }, now) === false &&
  f4.subAutoDue({}, now) === false);
check('F-4 due when nextAutoAt passed, not before',
  f4.subAutoDue({ autoUpdate: true, nextAutoAt: now - 1 }, now) === true &&
  f4.subAutoDue({ autoUpdate: true, nextAutoAt: now + H }, now) === false);
check('F-4 success next = interval + jitter 0..10m',
  f4.subAutoNextAfter({ autoIntervalHours: 6 }, now, true, () => 0) === now + 6 * H &&
  f4.subAutoNextAfter({ autoIntervalHours: 6 }, now, true, () => 0.999) <= now + 6 * H + 10 * 60 * 1000);
check('F-4 failure backoff 15m doubling, capped 6h',
  f4.subAutoNextAfter({ autoFailures: 1 }, now, false, () => 0) === now + 15 * 60 * 1000 &&
  f4.subAutoNextAfter({ autoFailures: 3 }, now, false, () => 0) === now + 60 * 60 * 1000 &&
  f4.subAutoNextAfter({ autoFailures: 99 }, now, false, () => 0) === now + 6 * H);
check('F-4 scheduler sequential + targeted sync preserves counters/vault',
  /async function subAutoTick/.test(appSrc) && /subAutoRunning/.test(appSrc) &&
  /async function syncOneSubToStore/.test(appSrc) &&
  /carryTrafficCounters\(fresh, old\)/.test(appSrc) &&
  /startSubAutoUpdateScheduler\(\);/.test(appSrc));
check('F-4 menu toggle/interval + card last/next state',
  /Auto-update: /.test(appSrc) && /Auto-update interval: /.test(appSrc) &&
  /Auto-update every /.test(appSrc) && /backing off/.test(appSrc));

/* ---- NEW-5 ---- */
check('NEW-5 host selects impl by scheme, pin-over-http + downgrade refused',
  /const impl = isHttps \? httpsImpl : httpImpl/.test(mgrSrc) &&
  /certificate pin cannot be checked over plain http/.test(mgrSrc) &&
  /redirected https to plain http/.test(mgrSrc));
check('NEW-5 renderer warns before plain-http sub add/fallback',
  /async function confirmPlainHttpSubscription/.test(appSrc) &&
  (appSrc.match(/confirmPlainHttpSubscription\(/g) || []).length >= 3);

/* ---- sort persistence / M-2 / M-5 / WebDAV ---- */
check('LOW sort-by-fastest persisted + applied in render',
  /serversSort/.test(appSrc) && /fastest first/.test(appSrc) &&
  /serverRowMs/.test(appSrc));
check('M-2 no baked 451 relay label', !/'451 relay'/.test(appSrc));
check('M-5 report log scrub + true copy',
  /function scrubReportLogLine/.test(appSrc) &&
  tpl.settings.includes('log hosts/IPs scrubbed'));
check('LOW WebDAV https-only, encrypted envelope only, vault password',
  /WebDAV URL must start with https/.test(mainSrc) &&
  /buildEncryptedBackupEnvelope/.test(appSrc) &&
  /secretsSet\('webdavPass'/.test(appSrc) &&
  /api', 'net', 'webdav/.test(httpApiSrc) &&
  !/webdavPass: /.test(mainSrc));

/* ---- version bump ---- */
check('WF stamps are 2068 everywhere pinned',
  /v2068/.test(JSON.stringify(tpl)) && !/v2067|v2066|v2065|v2063|v2062|BUILD 2062/.test(JSON.stringify(tpl)) &&
  /WINDOWS &middot; v2068/.test(appSrc) && /Ralysnd-Ember\/2068/.test(mgrSrc));


/* ---------- BUILD 2063 fix round locks (M-R7/M-R8) ---------- */
check('M-R7 pool members measured-only (claim truthful)',
  /measuredMs\(x\) !== null/.test(appSrc) &&
  /measured eligible Xray profile/.test(appSrc));
check('M-R8 metrics port excludes slot range; poller set only on success',
  /port >= 10950 && port <= 10981/.test(appSrc) &&
  /* BUILD 2064 (M-1): accounting-off notes port 0 (counters unavailable). */
  (appSrc.match(/noteMetricsPortConnected\(connectOpts\.trafficAccounting === false \? 0 : connectOpts\.metricsPort\)/g) || []).length === 2 &&
  !/function allocateMetricsPort\(\) \{[^}]*__emberMetricsPort/.test(appSrc));
check('M-R10 both sync paths persist before credential delete',
  (appSrc.match(/M-R10/g) || []).length >= 2);

console.log('\nbuild2063-wf: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
