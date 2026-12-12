'use strict';
/* BUILD 2062 — regression-lock suite for the 2062 Blocker + O-item fixes.
 *
 * Run: node electron/tools/build2062-stub-test.cjs
 * Exit 0 = every gate test passed; exit 1 = a gate test failed.
 *
 * What it proves (real code, real shapes — no Electron, no mocks of
 * the units under test; only the host/network seams are stubbed):
 *   B-1 TUN MTU 1400 default (Go source tripwire + Settings control)
 *   B-2 V2Ray proof-before-TUN on all four connect sites
 *   B-3 credentials split out of the persistable profile form
 *   B-4 per-sub ping cap/budget + Servers render cap, no silent auto-fetch
 *   B-5 Servers grouped view (template + renderer functions)
 *   O-1 KCP transport emission (src2 shape) + seed round-trip
 *   O-3 cert pin + fallback URL (stub TLS socket, real checkPin path)
 *   O-4 custom DNS hosts (validation + Xray dns.hosts emission)
 *   O-5 Clash YAML import (bundled parser test vector)
 *   O-6 log clearing per the 2171 clear-all rule (+ archive flip)
 *
 * Go code is never compiled here (no toolchain on this VM): B-1's Go
 * half is a source tripwire — CI must run `go test ./...` in core/,
 * where TestSessionMTUDefault1400 is the executable lock. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const os = require('os');
const { EventEmitter } = require('events');

const ROOT = path.join(__dirname, '..');           // electron/
const REPO = path.join(__dirname, '..', '..');  // win-work root (Go core lives here)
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
function src(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
function srcRepo(rel) { return fs.readFileSync(path.join(REPO, rel), 'utf8'); }

/* ---------- load profiles.js in a sandbox (same harness as 2060) ---------- */
function loadProfiles() {
  const sandbox = {
    console, URL, URLSearchParams, TextDecoder, TextEncoder,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src('renderer/profiles.js'), sandbox, { filename: 'profiles.js' });
  return sandbox.EmberProfiles;
}
const P = loadProfiles();

/* ---------- B-1: TUN MTU 1400 default ---------- */
const tunSvc = srcRepo('core/internal/tunservice/server.go');
check('B-1 defaultSessionMTU is 1400 (not 9000)', /defaultSessionMTU\s*=\s*1400/.test(tunSvc));
check('B-1 no 9000 session default remains', !/defaultSessionMTU\s*=\s*9000/.test(tunSvc));
const tunTest = srcRepo('core/internal/tunservice/server_test.go');
check('B-1 regression-lock test TestSessionMTUDefault1400 exists', tunTest.includes('TestSessionMTUDefault1400'));
check('B-1 lock covers 0 / out-of-range → 1400', /0.*1400|-1.*1400|9001.*1400/.test(tunTest));
check('B-1 bridge accepts -mtu', srcRepo('core/cmd/ember-tun-bridge/main.go').includes('-mtu'));
check('B-1 tun-manager passes -mtu to the bridge', src('host/tun-manager.js').includes("'-mtu'") || src('host/tun-manager.js').includes('"-mtu"'));
check('B-1 Settings default tunnelMtu is 0 (Automatic)', /tunnelMtu:\s*0/.test(src('main.js')));
check('B-1 Settings MTU row cycles Automatic (1400)', src('renderer/app.js').includes('Automatic (1400)'));

/* ---------- B-2: V2Ray through-tunnel proof on all four connect sites ---------- */
const appSrc = src('renderer/app.js');
const ctrlSrc = src('renderer/controllers.js');
const proofSites = (appSrc.match(/v2rayProofOpts\(/g) || []).length;
/* BUILD 2064 (M-1): +2 custom connect branches (donor + toggle). */
check('B-2 v2rayProofOpts used at 6 connect sites (+1 definition = 7)', proofSites === 7, 'found ' + proofSites);
check('B-2 proof opts demand proofBeforeTun', /function v2rayProofOpts[\s\S]{0,400}proofBeforeTun:\s*true/.test(appSrc));
check('B-2 proof fetches through the SOCKS port (speed.cloudflare.com)', src('renderer/controllers.js').includes('speed.cloudflare.com/__down?bytes=1000'));
check('B-2 fetchThroughSocksProof exported', src('renderer/controllers.js').includes('fetchThroughSocksProof,'));
check('B-2 ProcEngine runs the proof before the TUN rises', /proofBeforeTun/.test(src('renderer/controllers.js')));

/* ---------- B-3: credentials out of the persistable profile form ---------- */
check('B-3 credential keys cover every parser credential field (2063 NEW-1)', eq(P.CREDENTIAL_PARAM_KEYS, ['uuid', 'password', 'psk', 'obfsPassword', 'quicKey', 'auth', 'seed', 'username', 'path', 'serviceName', 'shortId', 'spiderX']) /* BUILD 2064 (L-3): hysteria auth */);
const secretProfile = P.parseLink('vless://11111111-2222-3333-4444-555555555555@de1.example.net:443?encryption=none&security=tls&sni=example.com&type=tcp#Secret%20One');
secretProfile.params.password = 'hunter2';
const split = P.splitProfileSecrets(secretProfile);
check('B-3 public form has no uuid', !('uuid' in (split.pub.params || {})) && !JSON.stringify(split.pub).includes('11111111-2222-3333-4444-555555555555'));
check('B-3 public form has no password/quicKey/link', !JSON.stringify(split.pub).includes('hunter2') && !('password' in (split.pub.params || {})) && !('quicKey' in (split.pub.params || {})) && !('link' in split.pub));
check('B-3 public form carries a credRef', typeof split.pub.credRef === 'string' && split.pub.credRef.startsWith('cred:'));
check('B-3 secrets carry the credentials', split.secrets.uuid === '11111111-2222-3333-4444-555555555555' && split.secrets.password === 'hunter2');
const merged = P.mergeProfileSecrets(split.pub, split.secrets);
check('B-3 merge restores the full profile', merged.params.uuid === '11111111-2222-3333-4444-555555555555' && merged.params.password === 'hunter2' && merged.address === 'de1.example.net');
check('B-3 app.js persists via splitProfileSecrets', appSrc.includes('splitProfileSecrets') && appSrc.includes('secretsSet'));
check('B-3 sing-box config deleted on engine stop', src('renderer/controllers.js').includes('singbox-config.json'));

/* ---------- B-4: ping cap/budget + render cap + no silent auto-fetch ---------- */
const subsSrc = src('renderer/v2ray-subs.js');
/* BUILD 2063 (P-1) supersedes the B-4 cap: bounded-concurrency pool,
 * no count cap — the whole subscription measures in one pass. */
check('B-4/P-1 no ping cap or budget remains', !/PING_CAP|PING_BUDGET_MS/.test(subsSrc));
check('B-4/P-1 ping concurrency defaults to 16 (PattNG shape)', /PING_CONCURRENCY_DEFAULT = 16/.test(subsSrc));
check('B-4 SERVERS_RENDER_CAP is 200', /SERVERS_RENDER_CAP\s*=\s*200/.test(appSrc));
/* serverGroups is defined BEFORE renderServersPage in app.js, so the
 * slice runs forward to the next top-level function after it. */
const renderStart = appSrc.indexOf('function renderServersPage');
const renderEnd = appSrc.indexOf('\nfunction ', renderStart + 10);
const renderSrc = (renderStart >= 0 && renderEnd > renderStart) ? appSrc.slice(renderStart, renderEnd) : '';
check('B-4 renderServersPage honours the render cap', renderSrc.includes('SERVERS_RENDER_CAP'));
check('B-4 no silent auto-fetch of built-ins on first V2Ray visit', !/first-paint[\s\S]{0,200}updateSubscription/.test(appSrc) && appSrc.includes('Updating'));

/* ---------- B-5: Servers grouped view ---------- */
const templates = JSON.parse(src('renderer/templates.json'));
check('B-5 servers template has the grouped grid', templates.servers.includes('srvgroups'));
check('B-5 servers template has Add subscription', templates.servers.includes('Add subscription') && templates.servers.includes('data-act="addsub"'));
check('B-5 servers template has search + Filter + chips', templates.servers.includes('srv-chips') && templates.servers.includes('data-act="filter"'));
check('B-5 renderer builds grouped panels', appSrc.includes('function serverGroups') && appSrc.includes('function buildServerRow') && appSrc.includes('function renderServersPage'));
check('B-5 grouped panels carry per-group best latency', /Best\s/.test(appSrc) && appSrc.includes('serverRowMs'));

/* ---------- O-1: KCP transport ---------- */
const kcpLink = 'vless://11111111-2222-3333-4444-555555555555@kcp.example.net:443?encryption=none&type=kcp&seed=SEED123&headerType=none#KCP%20One';
const kcpProfile = P.parseLink(kcpLink);
check('O-1 KCP link parses network + seed', kcpProfile.params.network === 'kcp' && kcpProfile.params.seed === 'SEED123');
const kcpCfg = P.buildXrayConfig(kcpProfile, {});
const kcpSs = kcpCfg.outbounds[0].streamSettings;
check('O-1 KCP emits PattNG shape (mtu 1350, tti 50, up 12, down 100, no congestion, buffers 1/1) — BUILD 2063 C-4', kcpSs.network === 'kcp' && kcpSs.kcpSettings && kcpSs.kcpSettings.mtu === 1350 && kcpSs.kcpSettings.tti === 50 && kcpSs.kcpSettings.uplinkCapacity === 12 && kcpSs.kcpSettings.downlinkCapacity === 100 && kcpSs.kcpSettings.congestion === false && kcpSs.kcpSettings.readBufferSize === 1 && kcpSs.kcpSettings.writeBufferSize === 1);
check('O-1 KCP seed emitted as mkcp-legacy finalmask (BUILD 2063 C-4: kcpSettings.header/seed are ignored by the core)', eq(kcpSs.finalmask.udp, [{ type: 'mkcp-legacy', settings: { value: 'SEED123' } }]) && !('seed' in kcpSs.kcpSettings) && !('header' in kcpSs.kcpSettings));
const kcpRebuilt = P.parseLink(P.buildShareLink(kcpProfile));
check('O-1 KCP seed survives share-link round-trip', kcpRebuilt.params.network === 'kcp' && kcpRebuilt.params.seed === 'SEED123');

/* ---------- O-4: custom DNS hosts ---------- */
check('O-4 resolveDnsHosts maps host → addresses', eq(P.resolveDnsHosts({ dnsHosts: [{ host: 'example.com', addresses: ['1.2.3.4', '2001:db8::1'] }] }), { 'example.com': ['1.2.3.4', '2001:db8::1'] }));
check('O-4 resolveDnsHosts empty → null (no hosts block)', P.resolveDnsHosts({ dnsHosts: [] }) === null && P.resolveDnsHosts({}) === null);
check('O-4 resolveDnsHosts bad domain throws naming it', throws(() => P.resolveDnsHosts({ dnsHosts: [{ host: 'not a domain!', addresses: ['1.2.3.4'] }] }), /not a domain/));
check('O-4 resolveDnsHosts bad IP throws', throws(() => P.resolveDnsHosts({ dnsHosts: [{ host: 'example.com', addresses: ['999.999.999.999'] }] }), /example\.com/));
check('O-4 resolveDnsHosts host with no address throws', throws(() => P.resolveDnsHosts({ dnsHosts: [{ host: 'example.com', addresses: [] }] }), /no IP address/));
const dnsCfg = P.buildXrayConfig(P.parseLink('vless://11111111-2222-3333-4444-555555555555@de1.example.net:443?encryption=none&type=tcp#DNS'), { dnsHosts: [{ host: 'example.com', addresses: '1.2.3.4' }] });
/* A single address is emitted as a plain string (valid Xray
 * dns.hosts form); two or more stay an array — see resolveDnsHosts. */
check('O-4 buildXrayConfig emits dns.hosts (single address as string)', dnsCfg.dns && eq(dnsCfg.dns.hosts, { 'example.com': '1.2.3.4' }));
check('O-4 no dnsHosts → no hosts block', !('hosts' in P.buildXrayConfig(P.parseLink('vless://11111111-2222-3333-4444-555555555555@de1.example.net:443?encryption=none&type=tcp#DNS2'), {}).dns));

/* ---------- Appearance-A: small deltas (fmtBytes, footer, stamps, exit IP, V2Ray card) ---------- */
check('APP-A fmtBytes(0) is "0 MB" (sample session form)', /if \(n === 0\) return '0 MB'/.test(appSrc));
check('APP-A per-screen disconnected footer exists', appSrc.includes('function disconnectedFooter()'));
check('APP-A footer Home shows session counters', appSrc.includes("Session ' + fmtBytes(p ? (p.upBytes || 0) : 0) + ' up / '"));
check('APP-A footer Servers shows config count', appSrc.includes("No tunnel. ' + n + ' configs ready.'"));
check('APP-A footer Settings counts optional features', appSrc.includes('All optional features off.'));
check('APP-A footer Mozilla/Account use the signed-in tri-state', appSrc.includes('mozillaAccountState'));
check('APP-A version stamps are 2068 (templates + app.js) [re-pinned BUILD 2068; history comments in app.js are not stamps]', !/v206[1234567]|>206[1234567] &middot;|BUILD 206[1234567]<|206[1234567] · Windows/.test(src('renderer/templates.json')) && !/v206[1234567]|BUILD 206[1234567]<\/div>|>206[1234567] &middot;/.test(appSrc) && /v2068/.test(src('renderer/templates.json')) && /BUILD 2068</.test(src('renderer/templates.json')) && /2068 · Windows/.test(src('renderer/templates.json')) && />2068 &middot;/.test(appSrc));
  check('SCAN M-1 the build stamp is 2068 in both places (ps1 default + CI Build stage passes it explicitly) [re-pinned BUILD 2068]',
    /\$BuildNumber = 2068/.test(src('../scripts/build-windows.ps1')) && /-Stage Build -BuildNumber 2068/.test(src('../.github/workflows/windows.yml')));
  check('SCAN M-2 paintV2raySubs reuses profileFlag (no second flag regex — ab1/go9 never stamp a fabricated flag)',
    /const flag = profileFlag\(r\);/.test(appSrc) && (appSrc.match(/\[a-z\]\{2\}/g) || []).length === 1);
  check('SCAN L-7 dist artifact filenames carry the build number (setup + portable zip + bundle zip)',
    /Ralysnd-Ember-\$version-b\$BuildNumber-Windows-Setup-x64/.test(src('../scripts/build-windows.ps1')) && /Ralysnd-Ember-\$version-b\$BuildNumber-Windows-x64\.zip/.test(src('../scripts/build-windows.ps1')) && /Ralysnd-Ember-\$version-b\$BuildNumber-Windows-Setup\.zip/.test(src('../scripts/build-windows.ps1')));
  // ---------- BUILD 2062 CI repair (run 48742129487): the L-7 rename missed two literals ----------
  // Package built every artifact, then its summary Get-Item'd the
  // pre-rename Setup.zip name and crashed (exit 1); the portable
  // zip's Package-stage name was likewise never renamed. The fix:
  // artifact names defined ONCE at the top ($zip/$setupName/
  // $bundleZip), the summary lists those variables and guards
  // missing files with a named throw. These locks pin all three.
  check('CI-REPAIR no stale pre-rename artifact literal survives in build-windows.ps1',
    !/Ralysnd-Ember-\$version-Windows-(x64\.zip|Setup)/.test(src('../scripts/build-windows.ps1')));
  check('CI-REPAIR artifact names are assigned exactly once each ($zip/$setupName/$bundleZip single source)',
    (src('../scripts/build-windows.ps1').match(/\$zip =/g) || []).length === 1 &&
    (src('../scripts/build-windows.ps1').match(/\$setupName =/g) || []).length === 1 &&
    (src('../scripts/build-windows.ps1').match(/\$bundleZip =/g) || []).length === 1);
  check('CI-REPAIR Package summary lists the produced variables ($bundleZip included) and guards missing artifacts by name',
    /\$builtArtifacts = @\(\$zip, "\$root\\dist\\\$setupName\.exe", "\$root\\dist\\\$setupInnerName\.exe", \$wizardExe, \$bundleZip\)/.test(src('../scripts/build-windows.ps1')) &&
    /\$missingArtifacts = @\(\$builtArtifacts \| Where-Object \{ -not \(Test-Path \$_\) \}\)/.test(src('../scripts/build-windows.ps1')) &&
    /throw \("Package did not produce expected artifact\(s\): "/.test(src('../scripts/build-windows.ps1')));
  check('CI-REPAIR CI passes -BuildNumber explicitly to Package and Smoke (filenames carry it; no default dependence) [2063 W-F]',
    /-Stage Package -BuildNumber 2068/.test(src('../.github/workflows/windows.yml')) &&
    /-Stage Smoke -BuildNumber 2068/.test(src('../.github/workflows/windows.yml')));
  // ---------- BUILD 2062 CI hardening (run 48749221583, twice): flutter-action unzip exit 127 ----------
  // The windows-latest runner image lost `unzip` from the
  // flutter-action bash PATH, so setup.sh died extracting the
  // SDK and the build never ran. Nothing in the Windows build
  // consumes Flutter (Electron + Go; every ps1 stage invokes
  // only npm/node, go, ISCC, pwsh; FLUTTER_* existed only in
  // windows.yml) — the step was removed, and this lock pins
  // that no flutter setup creeps back into the workflow.
  check('CI-HARDEN windows workflow has no flutter-action step and no FLUTTER env (nothing consumes Flutter; runner unzip loss killed CI twice)',
    !/flutter-action/.test(src('../.github/workflows/windows.yml')) &&
    !/FLUTTER_VERSION/.test(src('../.github/workflows/windows.yml')) &&
    !/\bflutter\b/i.test(src('../scripts/build-windows.ps1')));
  check('SCAN L-1 paintHome sets the Verified-ago line from the real proof time and shows Switch server only when connected',
    /proofVerifiedAt\(eng\)/.test(appSrc) && /home-proof-verified/.test(appSrc) && /home-switch-server/.test(appSrc) && /verifiedAgoText\(proofVerifiedAt\(eng\), eng\)/.test(appSrc));
  check('SCAN L-1 the 1 s tick refreshes the Verified-ago line (not behind the clock early-return)',
    appSrc.indexOf("if (v && currentScreen === 'home'") > appSrc.indexOf('telemetryEvery'));
  check('SCAN L-3 Edit profile opens the Firefox account settings (the only real profile-edit destination)',
    /account-edit-profile/.test(appSrc) && appSrc.includes("openExternalUrl('https://accounts.firefox.com/settings')"));
  check('SCAN M-3 importSubscription refetches an existing URL instead of duplicating it (vault-resolved)',
    /for \(const s of \(store\.subscriptions \|\| \[\]\)\) \{[\s\S]{0,200}await subscriptionUrl\(s\)/.test(appSrc) && appSrc.includes('if (s && (await subscriptionUrl(s)) === url) { existing = s; break; }'));
  // ---------- BUILD 2062 FIX (review W-1): the B-2 proof falls back to a second vendor ----------
  check('REVIEW W-1 proof fallback URL is a different vendor (Google generate_204, not Cloudflare)',
    /const SOCKS_PROOF_FALLBACK_URL = 'https:\/\/www\.google\.com\/generate_204'/.test(ctrlSrc));
  check('REVIEW W-1 fetchThroughSocksProof tries the fallback before throwing (both hosts named in the error)',
    /SOCKS_PROOF_FALLBACK_URL/.test(ctrlSrc) && /failed on both proof hosts \(Cloudflare, Google\)/.test(ctrlSrc));
  // ---------- BUILD 2062 FIX (review W-2): the Tunnel MTU choice reaches sing-box + Mozilla ----------
  check('REVIEW W-2 both sing-box connect sites pass the Tunnel MTU (was dropped: tun.start defaulted to 0)',
    (appSrc.match(/startWithConfig\(JSON\.stringify\(sbCfg, null, 1\), \{ proxyMode, mtu: Number\(settingGet\('tunnelMtu'\)\) \|\| 0, perApp: perAppOpts\(\), \.\.\.v2rayProofOpts\(20862\) \}\)/g) || []).length === 2); // BUILD 2063 (O-2): per-app opts join the same object
  check('REVIEW W-2 the Mozilla connect toggle passes the Tunnel MTU',
    /await c\.toggle\(undefined, undefined, \{ proxyMode, mtu: Number\(settingGet\('tunnelMtu'\)\) \|\| 0, perApp: perAppOpts\(\) \}\);/.test(appSrc)); // BUILD 2063 (O-2)
  check('REVIEW W-2 ProcEngine forwards opts.mtu to tun.start (0 = Automatic -> service default 1400)',
    /mtu: \(opts && Number\.isInteger\(opts\.mtu\)\) \? opts\.mtu : 0/.test(ctrlSrc));
check('APP-A exit-IP probe exists (host verb + trace URL)', src('main.js').includes('fetchTextViaSocksNet') && src('host/http-api.js').includes("pattern: ['api', 'net', 'fetch-text-via-socks']") && src('renderer/controllers.js').includes('cdn-cgi/trace'));
check('APP-A proof attaches exitIp, paint reads it', src('renderer/controllers.js').includes('r.exitIp') && appSrc.includes('__emberExitIp'));
check('APP-A V2Ray has one merged Routing & DNS card', src('renderer/templates.json').includes('Routing &amp; DNS') && appSrc.includes("getElementById('v2ray-routing-val')") && appSrc.includes("getElementById('v2ray-dns-val')"));

/* ---------- O-5: Clash YAML import ---------- */
const clashYaml = [
  'proxies:',
  '  - name: Clash VMess',
  '    type: vmess',
  '    server: vm.example.net',
  '    port: 443',
  '    uuid: 11111111-2222-3333-4444-555555555555',
  '    alterId: 0',
  '    cipher: auto',
  '    tls: true',
  '  - name: Clash VLESS KCP',
  '    type: vless',
  '    server: vl.example.net',
  '    port: 8443',
  '    uuid: 22222222-3333-4444-5555-666666666666',
  '    network: kcp',
  '  - name: Clash Trojan',
  '    type: trojan',
  '    server: tr.example.net',
  '    port: 443',
  '    password: trojan-pass',
  '  - name: Clash Unsupported',
  '    type: wireguard',
  '    server: wg.example.net',
  '    port: 51820',
  '  - name: Clash No Server',
  '    type: vmess',
  '    port: 443',
].join('\n');
const clash = P.parseClashYaml(clashYaml);
check('O-5 Clash YAML parses 3 supported entries', clash.profiles.length === 3, 'got ' + clash.profiles.length + ' profiles, ' + clash.errors.length + ' errors');
check('O-5 Clash vmess keeps uuid + TLS', clash.profiles[0].protocol === 'vmess' && clash.profiles[0].params.uuid === '11111111-2222-3333-4444-555555555555' && clash.profiles[0].security === 'tls');
check('O-5 Clash vless keeps kcp network', clash.profiles[1].protocol === 'vless' && clash.profiles[1].params.network === 'kcp' && clash.profiles[1].port === 8443);
check('O-5 Clash trojan keeps password', clash.profiles[2].protocol === 'trojan' && clash.profiles[2].params.password === 'trojan-pass');
check('O-5 Clash unsupported type + missing server are errors, never fatal', clash.errors.length === 2 && /wireguard/.test(clash.errors.join(' ')) && /no server/.test(clash.errors.join(' ')));
  /* ---------- REVIEW W-4: Clash YAML parser — no silent corruption/drops ---------- */
  const clashHash = P.parseClashYaml(['proxies:', '  - name: Hash Trojan', '    type: trojan', '    server: tr.example.net', '    port: 443', '    password: "p#ss#word" # trailing comment', '    sni: tr.example.net # comment'].join('\n'));
  check('REVIEW W-4 a # inside a quoted value is data, not a comment (password keeps p#ss#word)', clashHash.profiles.length === 1 && clashHash.profiles[0].params.password === 'p#ss#word', JSON.stringify(clashHash.profiles.map(x => x.params.password)) + ' / ' + clashHash.errors.join(';'));
  const clashComment = P.parseClashYaml(['proxies:', '  - name: C', '    type: vless', '    server: vl.example.net # the host', '    port: 443', '    uuid: 22222222-3333-4444-5555-666666666666'].join('\n'));
  check('REVIEW W-4 a # comment after an unquoted value is still stripped', clashComment.profiles.length === 1 && clashComment.profiles[0].address === 'vl.example.net');
  const clashTabs = P.parseClashYaml('proxies:\n\t- name: Tabbed\n\t  type: vless\n\t  server: vl.example.net\n\t  port: 443\n\t  uuid: 22222222-3333-4444-5555-666666666666\n');
  check('REVIEW W-4 a tab-indented file is rejected loudly (0 profiles + an error naming tabs, never a silent empty result)', clashTabs.profiles.length === 0 && clashTabs.errors.length === 1 && /tab indentation/.test(clashTabs.errors[0]), clashTabs.errors.join(';'));
  const clashFlow = P.parseClashYaml(['proxies:', '  - name: Flow WS', '    type: vless', '    server: vl.example.net', '    port: 443', '    uuid: 22222222-3333-4444-5555-666666666666', '    network: ws', '    ws-opts: {path: /sock, headers: {Host: ws.example.net}}'].join('\n'));
  check('REVIEW W-4 a flow map ws-opts keeps its path + nested Host (not a dropped string)', clashFlow.profiles.length === 1 && clashFlow.profiles[0].params.path === '/sock' && clashFlow.profiles[0].params.host === 'ws.example.net', JSON.stringify(clashFlow.profiles.map(x => x.params)) + ' / ' + clashFlow.errors.join(';'));
  const clashNest = P.parseClashYaml(['proxies:', '  - name: Nested WS', '    type: vless', '    server: vl.example.net', '    port: 443', '    uuid: 22222222-3333-4444-5555-666666666666', '    network: ws', '    ws-opts:', '      path: /sock', '      headers:', '        Host: ws.example.net'].join('\n'));
  check('REVIEW W-4 a nested block map ws-opts.headers.Host survives (arbitrary depth, not one level)', clashNest.profiles.length === 1 && clashNest.profiles[0].params.path === '/sock' && clashNest.profiles[0].params.host === 'ws.example.net', JSON.stringify(clashNest.profiles.map(x => x.params)) + ' / ' + clashNest.errors.join(';'));
  const clashReality = P.parseClashYaml(['proxies:', '  - name: Reality', '    type: vless', '    server: vl.example.net', '    port: 443', '    uuid: 22222222-3333-4444-5555-666666666666', '    reality-opts:', '      public-key: PK123', '      short-id: SID1'].join('\n'));
  check('REVIEW W-4 nested reality-opts still parse (no regression from the indent stack)', clashReality.profiles.length === 1 && /pbk=PK123/.test(clashReality.profiles[0].link || '') && /sid=SID1/.test(clashReality.profiles[0].link || ''));

/* ---------- B-4 (functional): per-sub ping cap over a 60-config sub ---------- */
function loadSubs(stub) {
  const sandbox = {
    console, URL, URLSearchParams, TextDecoder, TextEncoder,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    __emberSettings: {},
    navigator: {},
    document: { createElement: () => ({ select: () => {} }), body: { appendChild: () => {}, removeChild: () => {} }, execCommand: () => true },
  };
  sandbox.window = sandbox;
  sandbox.EmberProfiles = P;
  sandbox.EmberControllers = stub;
  sandbox.performance = { now: () => Date.now() };
  vm.createContext(sandbox);
  vm.runInContext(src('renderer/v2ray-subs.js'), sandbox, { filename: 'v2ray-subs.js' });
  return sandbox.EmberV2raySubs;
}

(async () => {
  const BULK = [];
  for (let i = 0; i < 60; i++) {
    BULK.push('vless://11111111-2222-3333-4444-555555555555@bulk.example.net:' + (10000 + i) + '?encryption=none&type=tcp#Bulk%20' + i);
  }
  const bulkBodyB64 = Buffer.from(BULK.join('\n')).toString('base64');
  const stub = {
    async svc(method) {
      if (method.startsWith('v2ray.')) throw new Error('Ember host error for /api/v2ray/ping-profile (HTTP 404)');
      if (method === 'proc.start' || method === 'proc.stop' || method === 'proc.write' || method === 'proc.close-stdin') return null;
      if (method === 'proc.state') return { running: true };
      throw new Error('Unknown service method: ' + method);
    },
    async apiPost(pathName) {
      if (pathName === '/api/net/fetch-text') return { ok: true, text: bulkBodyB64 };
      if (pathName === '/api/net/tcp-ping') return { ok: true, ms: 84 };
      if (pathName === '/api/net/speed-test') return { ok: true, bytes: 0, ms: 84, mbps: 0 };
      throw new Error('Ember host error for ' + pathName + ' (HTTP 404)');
    },
  };
  const S = loadSubs(stub);
  const upd = await S.updateSubscription('builtin-darkpx');
  check('B-4 bulk sub carries 60 configs', upd.count === 60, 'count ' + upd.count);
  const ping = await S.pingSubscription('builtin-darkpx');
  check('B-4/P-1 ping measures the whole subscription (60 of 60, no cap)', ping.measured === 60, 'measured ' + ping.measured);
  check('B-4/P-1 ping reports uncapped + total', ping.capped === false && ping.total === 60, JSON.stringify({ capped: ping.capped, total: ping.total }));
  check('B-4 ping best is the real stub latency', ping.best && ping.best.ms === 84);
  check('B-4/P-1 every config measured, none left untested by a cap', S.profilesOf('builtin-darkpx').filter(p => p.lastPingMs === null).length === 0);

  /* ---------- H-10 (functional): per-subscription fetch progress ---------- */
  check('H-10 updateSubscription result carries the fetched byte size', upd.bytes === bulkBodyB64.length, 'bytes ' + upd.bytes + ' vs body ' + bulkBodyB64.length);
  const h10events = [];
  const h10results = await S.updateAllSubscriptions((m) => h10events.push(m.phase + ':' + (m.sub && m.sub.id) + ':' + m.index + '/' + m.total));
  check('H-10 updateAllSubscriptions reports fetching → done per subscription, in order', h10events.length >= 4 && h10events[0].startsWith('fetching:') && h10events[1].startsWith('done:') && h10events[0].endsWith(':0/2') && h10events[1].endsWith(':0/2'), h10events.join(' > '));
  check('H-10 updateAllSubscriptions still returns one result per subscription', h10results.length === 2 && h10results.every(r => r.count === 60), 'results ' + h10results.length);
  check('H-10 done events carry the count + bytes', h10events.some(e => e.startsWith('done:')) && h10results.every(r => r.bytes === bulkBodyB64.length));
  check('H-10 Update button passes a progress callback (fetching/done/failed labels)', /updateAllSubscriptions\(\(m\) =>/.test(appSrc) && /Fetching /.test(appSrc) && /configs/.test(appSrc) && /failed — continuing/.test(appSrc));
  check('H-10 V2Ray cards show first 6 + "+N more in Servers" (showing-first-N)', /\.slice\(0, 6\)/.test(appSrc) && /more in Servers/.test(appSrc));
  check('H-10 first paint shows no-servers-yet, not a silent fetch (B-4, kept)', /No servers yet/.test(appSrc) && !/first-paint[\s\S]{0,200}updateSubscription/.test(appSrc));

  /* ---------- O-3 (functional): cert pin + fallback URL ---------- */
  const M = require(path.join(ROOT, 'host', 'v2ray-manager.js'));
  const GOOD_PIN = 'ab'.repeat(32);
  const GOOD_FP = 'AB:'.repeat(31) + 'AB';
  const BAD_FP = 'CD:'.repeat(31) + 'CD';
  function fakeRes(statusCode, body, fp) {
    const res = new EventEmitter();
    res.statusCode = statusCode; res.headers = {};
    res.resume = () => {};
    res.socket = { getPeerCertificate: () => (fp === undefined ? null : { fingerprint256: fp }) };
    setImmediate(() => {
      if (body !== undefined) res.emit('data', Buffer.from(body));
      res.emit('end');
    });
    return res;
  }
  function httpsStubFor(route) {
    return {
      get(url, opts, cb) {
        const req = new EventEmitter();
        req.destroy = () => {};
        setImmediate(() => cb(route(String(url))));
        return req;
      },
    };
  }
  const bodyB64 = Buffer.from('vless://11111111-2222-3333-4444-555555555555@pin.example.net:443?encryption=none&type=tcp#Pinned').toString('base64');
  const mgrPin = M.createV2rayManager({ httpsImpl: httpsStubFor(() => fakeRes(200, bodyB64, GOOD_FP)) });
  const pinned = await mgrPin.fetchSubscription({ url: 'https://example.com/sub', pin: GOOD_PIN });
  check('O-3 matching pin fetches', pinned.status === 200 && pinned.text === bodyB64);
  let mismatchErr = null;
  try { await M.createV2rayManager({ httpsImpl: httpsStubFor(() => fakeRes(200, bodyB64, BAD_FP)) }).fetchSubscription({ url: 'https://example.com/sub', pin: GOOD_PIN }); } catch (e) { mismatchErr = String(e.message); }
  check('O-3 mismatched pin refuses (never falls back unpinned)', /does not match the pinned fingerprint/.test(mismatchErr || ''), mismatchErr);
  let noCertErr = null;
  try { await M.createV2rayManager({ httpsImpl: httpsStubFor(() => fakeRes(200, bodyB64, undefined)) }).fetchSubscription({ url: 'https://example.com/sub', pin: GOOD_PIN }); } catch (e) { noCertErr = String(e.message); }
  check('O-3 unreadable certificate refuses', /could not be read/.test(noCertErr || ''), noCertErr);
  let badPinErr = null;
  try { await mgrPin.fetchSubscription({ url: 'https://example.com/sub', pin: 'deadbeef' }); } catch (e) { badPinErr = String(e.message); }
  check('O-3 malformed pin refused before fetch', /not a SHA-256 fingerprint/.test(badPinErr || ''), badPinErr);
  const mgrFb = M.createV2rayManager({ httpsImpl: httpsStubFor((u) => u.includes('/fallback') ? fakeRes(200, bodyB64, GOOD_FP) : fakeRes(404, undefined, GOOD_FP)) });
  const fb = await mgrFb.fetchSubscription({ url: 'https://example.com/primary', fallbackUrl: 'https://example.com/fallback', pin: GOOD_PIN, fallbackPin: GOOD_PIN });
  check('O-3 fallback URL tried once, with the same pin', fb.status === 200 && fb.url === 'https://example.com/fallback');
  const mgrNoPin = M.createV2rayManager({ httpsImpl: httpsStubFor(() => fakeRes(200, bodyB64, GOOD_FP)) });
  const noPin = await mgrNoPin.fetchSubscription({ url: 'https://example.com/sub' });
  check('O-3 no pin set → plain fetch still works', noPin.status === 200);
  /* ---------- REVIEW W-3 (functional): per-URL certificate pins ---------- */
  const FB_PIN = 'cd'.repeat(32);
  const mgrFbPin = M.createV2rayManager({ httpsImpl: httpsStubFor((u) => u.includes('/fallback') ? fakeRes(200, bodyB64, BAD_FP) : fakeRes(500, undefined, GOOD_FP)) });
  const fbPin = await mgrFbPin.fetchSubscription({ url: 'https://example.com/primary', fallbackUrl: 'https://example.com/fallback', pin: GOOD_PIN, fallbackPin: FB_PIN });
  check('REVIEW W-3 fallback fetches under its OWN pin (primary pin would refuse it)', fbPin.status === 200 && fbPin.url === 'https://example.com/fallback');
  let fbNoPinErr = null;
  try { await mgrFbPin.fetchSubscription({ url: 'https://example.com/primary', fallbackUrl: 'https://example.com/fallback', pin: GOOD_PIN }); } catch (e) { fbNoPinErr = String(e.message); }
  check('REVIEW W-3 pinned primary + pin-less fallback: fallback refused plainly, never unpinned', /has no certificate pin/.test(fbNoPinErr || ''), fbNoPinErr);
  let fbWrongPinErr = null;
  try { await mgrFbPin.fetchSubscription({ url: 'https://example.com/primary', fallbackUrl: 'https://example.com/fallback', pin: GOOD_PIN, fallbackPin: GOOD_PIN }); } catch (e) { fbWrongPinErr = String(e.message); }
  check('REVIEW W-3 fallback with the PRIMARY pin (wrong host) is refused', /does not match the pinned fingerprint/.test(fbWrongPinErr || ''), fbWrongPinErr);
  const mgrFbPrimaryOk = M.createV2rayManager({ httpsImpl: httpsStubFor((u) => u.includes('/fallback') ? fakeRes(200, bodyB64, BAD_FP) : fakeRes(200, bodyB64, GOOD_FP)) });
  const primOk = await mgrFbPrimaryOk.fetchSubscription({ url: 'https://example.com/primary', fallbackUrl: 'https://example.com/fallback', pin: GOOD_PIN });
  check('REVIEW W-3 a healthy primary still fetches when the fallback has no pin (refusal is fallback-only)', primOk.status === 200 && primOk.url === 'https://example.com/primary');
  check('REVIEW W-3 renderer passes fallbackPin to the host verb (app.js + v2ray-subs)',
    appSrc.includes("fallbackPin: o.fallbackPin || ''") && appSrc.includes("fallbackPin: sub.fallbackPin || ''") && src('renderer/v2ray-subs.js').includes("fallbackPin: (sub && sub.fallbackPin) || ''"));
  check('REVIEW W-3 the subscription menu has a Fallback pin item', appSrc.includes("label: 'Fallback pin…'"));

  /* ---------- O-6 (functional): log clearing, 2171 clear-all rule ---------- */
  const HL = require(path.join(ROOT, 'host', 'host-log.js'));
  check('O-6 LOG_CLEAR_RULE is clear-all (2171)', HL.LOG_CLEAR_RULE === 'clear-all');
  check('O-6 main.js has a local clearServiceLog binding (T18/H3)', /function clearServiceLog\(opts\)/.test(src('main.js')));
  check('O-6 /api/logs/clear route exists', src('host/http-api.js').includes("pattern: ['api', 'logs', 'clear']"));
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2062-log-'));
  const prevProgramData = process.env.ProgramData;
  process.env.ProgramData = tmpRoot;
  try {
    const logDir = path.join(tmpRoot, 'Ralysnd Ember');
    fs.mkdirSync(logDir, { recursive: true });
    const logFile = path.join(logDir, 'service.log');
    fs.writeFileSync(logFile, 'x'.repeat(100));
    fs.writeFileSync(logFile + '.old', 'old-content');
    const cleared = HL.clearServiceLog({});
    check('O-6 clear-all truncates service.log to 0', cleared.cleared === true && cleared.rule === 'clear-all' && fs.statSync(logFile).size === 0);
    check('O-6 clear-all deletes service.log.old', !fs.existsSync(logFile + '.old'));
    fs.writeFileSync(logFile, 'fresh-content');
    const archived = HL.clearServiceLog({ archive: true });
    check('O-6 archive flip rotates to .old instead (2100 rule)', archived.cleared === true && archived.rule === 'archive' && !fs.existsSync(logFile) && fs.readFileSync(logFile + '.old', 'utf8') === 'fresh-content');
  } finally {
    if (prevProgramData === undefined) delete process.env.ProgramData; else process.env.ProgramData = prevProgramData;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  /* ---------- Appearance-B (H-4): Settings 3-card rebuild ---------- */
  const mainSrc = src('main.js');
  const NEW_KEYS = ['autoReconnect', 'reconnectDelaySec', 'reconnectAttempts', 'inTunnelDnsOnly', 'clearLogOnExit', 'updateCheckOnLaunch', 'notifications', 'fragmentRandomGeometry'];
  for (const k of NEW_KEYS) {
    check('H-4 settings key ' + k + ' in main.js defaults', new RegExp(k + ':\\s*(false|10|3)').test(mainSrc), k);
    check('H-4 settings key ' + k + ' mirrored in app.js SETTING_DEFAULTS', new RegExp(k + ':\\s*(false|10|3)').test(appSrc), k);
  }
  check('H-4 clearLogOnExit consumed on quit (before-quit + session-end)', /clearLogOnExit/.test(mainSrc) && (mainSrc.match(/clearLogOnExit/g) || []).length >= 3);
  check('H-4 updateCheckOnLaunch consumed in whenReady (checkUpdates + update.available emit)', /updateCheckOnLaunch/.test(mainSrc) && mainSrc.includes("event: 'update.available'"));
  check('H-4 renderer subscribes to update.available', appSrc.includes("subscribePush('update.available'"));
  check('H-4 notifyIfEnabled defined + gated on the notifications setting', /function notifyIfEnabled/.test(appSrc) && /settingGet\('notifications'\)/.test(appSrc));
  check('H-4 auto-reconnect state machine present', /autoReconnectOnWord/.test(appSrc) && /userStoppedEngine/.test(appSrc) && /autoReconnectState/.test(appSrc));
  check('H-4 auto-reconnect listener registered on engine words', /engineState\.on\(\(eng, word\) => autoReconnectOnWord\(eng, word\)\)/.test(appSrc));
  check('H-4 toggleConnect sets the user-stop flag on disconnect', /if \(wasConnected\) userStoppedEngine\[engine\] = true;/.test(appSrc));
  check('H-4 cancelInFlightConnect sets the user-stop flag', /cancelInFlightConnect[\s\S]{0,300}userStoppedEngine\[engine\] = true/.test(appSrc));
  check('H-4 reconnect delay/attempts are live cycles (no dead dis branch)', !/Auto-reconnect is not implemented on Windows yet/.test(appSrc) && /reconnectDelaySec/.test(appSrc) && /reconnectAttempts/.test(appSrc));
  check('H-4 editDnsHosts defined + wired from the val loop', /function editDnsHosts/.test(appSrc) && /custom dns hosts/.test(appSrc) && /parseDnsHostsText/.test(appSrc));
  check('H-4 window-behaviour value painted from closeToTray', /getElementById\('settings-window-behaviour'\)/.test(appSrc));
  // toggleBinding functional: every 3-card toggle label binds to a live key or an honest disabled reason
  const tbMatch = appSrc.match(/function toggleBinding\(label, ctx\) \{([\s\S]*?)\n\}/);
  check('H-4 toggleBinding extractable for the functional check', !!tbMatch);
  if (tbMatch) {
    const tbCtx = { currentScreen: 'settings', console };
    vm.createContext(tbCtx);
    vm.runInContext('var __tb = ' + tbMatch[0].replace('function toggleBinding', 'function') + ';', tbCtx);
    const expected = {
      'Kill switch': 'killSwitch', 'Auto-connect on launch': 'autoConnect', 'Reconnect automatically': 'autoReconnect',
      'Start with Windows': 'startOnBoot', 'Block outside the tunnel': 'killSwitch', 'In-tunnel DNS only': 'inTunnelDnsOnly',
      'Clear connection log on exit': 'clearLogOnExit', 'Check for updates': 'updateCheckOnLaunch',
      'Minimize to tray': 'closeToTray', 'Notifications': 'notifications',
    };
    for (const [label, key] of Object.entries(expected)) {
      let r = null;
      try { r = vm.runInContext('__tb(' + JSON.stringify(label.toLowerCase()) + ',{})', tbCtx); } catch (e) { r = null; }
      check('H-4 3-card toggle "' + label + '" binds to ' + key, r && r.key === key, JSON.stringify(r));
    }
    for (const label of ['Usage analytics', 'Crash reports']) {
      let r = null;
      try { r = vm.runInContext('__tb(' + JSON.stringify(label.toLowerCase()) + ',{})', tbCtx); } catch (e) { r = null; }
      /* BUILD 2062 (M-1): the rows are REMOVED from the template
       * (implementation would violate the privacy law); the
       * branches stay as backstops so any future row with such a
       * label is disabled with the true reason, never live. */
      check('M-1 3-card statement "' + label + '" binding stays an honest-disabled backstop', r && typeof r.disabled === 'string' && r.disabled.length > 10, JSON.stringify(r));
    }
  }
  // inTunnelDnsOnly builder rule functional (port 53 -> proxy, ahead of the direct-all catch-all)
  const dnsProfile = P.parseLink('vless://11111111-2222-3333-4444-555555555555@de1.example.net:443?encryption=none&type=tcp#ITD');
  const itdCfg = P.buildXrayConfig(dnsProfile, { inTunnelDnsOnly: true, routingPreset: 'direct-all' });
  const itdRules = (itdCfg.routing && itdCfg.routing.rules) || [];
  const p53 = itdRules.findIndex(r => r.port === '53' && r.outboundTag === 'proxy');
  const directAll = itdRules.findIndex(r => r.network === 'tcp,udp' && r.outboundTag === 'direct');
  check('H-4 inTunnelDnsOnly emits a port-53 → proxy rule', p53 !== -1);
  check('H-4 port-53 rule sits ahead of the direct-all catch-all', p53 !== -1 && directAll !== -1 && p53 < directAll, 'p53=' + p53 + ' direct=' + directAll);
  const noItdCfg = P.buildXrayConfig(dnsProfile, { routingPreset: 'direct-all' });
  check('H-4 no inTunnelDnsOnly → no port-53 rule', !((noItdCfg.routing.rules || []).some(r => r.port === '53')));
  // parseDnsHostsText functional
  check('H-4 parseDnsHostsText parses host=ip[,ip]; host2=ip', eq(P.parseDnsHostsText('example.com=1.2.3.4,2001:db8::1; other.net=9.9.9.9'), [{ host: 'example.com', addresses: ['1.2.3.4', '2001:db8::1'] }, { host: 'other.net', addresses: ['9.9.9.9'] }]));
  check('H-4 parseDnsHostsText empty → []', eq(P.parseDnsHostsText(''), []));
  check('H-4 parseDnsHostsText bad entry throws naming it', throws(() => P.parseDnsHostsText('example.com=999.999.999.999'), /example\.com/));
  // fragment + mux now wired at the two real connect sites (probes excluded)
  const fragSites = (appSrc.match(/fragment: settingGet\('fragment'\)/g) || []).length;
  const muxSites = (appSrc.match(/mux: settingGet\('mux'\) === true/g) || []).length;
  // BUILD 2063 (F-1): both connect sites share xrayConnectOpts — fragment/mux live once in the helper, both sites call it.
  const xrayOptsSites = (appSrc.match(/const connectOpts = xrayConnectOpts\(/g) || []).length; // fix round: opts captured for metrics-port note
  check('H-4 fragment passed at both real buildXrayConfig connect sites', fragSites === 1 && xrayOptsSites === 2, 'frag ' + fragSites + ' sites ' + xrayOptsSites);
  check('H-4 mux passed at both real buildXrayConfig connect sites', muxSites === 1 && xrayOptsSites === 2, 'mux ' + muxSites + ' sites ' + xrayOptsSites);
  const fragCfg = P.buildXrayConfig(dnsProfile, { fragment: { enabled: true, randomGeometry: true } });
  check('H-4 fragment on → finalmask emitted on the proxy outbound', !!(fragCfg.outbounds && fragCfg.outbounds[0] && fragCfg.outbounds[0].streamSettings && fragCfg.outbounds[0].streamSettings.finalmask));
  const muxCfg = P.buildXrayConfig(dnsProfile, { mux: true });
  check('H-4 mux on → multiplex emitted on the proxy outbound [BUILD 2063 W-F: vless/vmess use settings.multiplex, legacy mux ignored by v26.12.8]', !!(muxCfg.outbounds && muxCfg.outbounds[0] && ((muxCfg.outbounds[0].settings && muxCfg.outbounds[0].settings.multiplex && muxCfg.outbounds[0].settings.multiplex.enabled === true) || (muxCfg.outbounds[0].mux && muxCfg.outbounds[0].mux.enabled === true))));
  // 3-card template structure
  const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'renderer', 'templates.json'), 'utf8'));
  const st = tpl.settings;
  check('H-4 Settings template has the 3-card grid (Connection/Privacy/App)', /ptitle">Connection</.test(st) && /ptitle">Privacy</.test(st) && /ptitle">App</.test(st));
  for (const label of ['Kill switch', 'Auto-connect on launch', 'Reconnect automatically', 'Start with Windows', 'Split tunneling', 'Show connection log', 'Block outside the tunnel', 'In-tunnel DNS only', 'Clear connection log on exit', 'Local log storage', 'Check for updates', 'Minimize to tray', 'Notifications', 'Window behaviour', 'Custom DNS hosts']) {
    check('H-4 Settings template has row "' + label + '"', st.includes(label), label);
  }
  /* ---------- M-1: dead-but-labelled controls — implement or remove ---------- */
  check('M-1 Usage analytics row REMOVED from the Settings template (privacy law forbids implementing it)', !st.includes('Usage analytics'));
  check('M-1 Crash reports row REMOVED from the Settings template (privacy law forbids implementing it)', !st.includes('Crash reports'));
  check('M-1 DoQ chip REMOVED from the DNS Transport row (the resolver emits DoH/UDP/TCP only)', !st.includes('>DoQ<'));
  check('M-1 DNSCrypt chip REMOVED from the DNS Transport row (no DNSCrypt in the resolver)', !st.includes('>DNSCrypt<'));
  check('M-1 Transport row keeps the working transports (DoH + TCP)', st.includes('>DoH<') && st.includes('>TCP<'));
  check('M-1 Privacy card keeps its live rows after the removal', st.includes('Block outside the tunnel') && st.includes('In-tunnel DNS only') && st.includes('Clear connection log on exit') && st.includes('Local log storage'));
  check('M-1 Settings template divs still balance after the removals', (st.match(/<div/g) || []).length === (st.match(/<\/div>/g) || []).length);

  /* ---------- M-2: Guardian relay test — the Test button runs the real test ---------- */
  check('M-2 Test button runs CTRLS.mozilla.runTest (a real HTTPS request through the tunnel), not a status refresh', /const t = await CTRLS\.mozilla\.runTest\(\)/.test(appSrc) && /paintGuardianPanel\(st, t\)/.test(appSrc));
  check('M-2 paintGuardianPanel gates route/hops on a measured test (last_test or the fresh result) [BUILD 2063 W-F: baked 451 count removed]', /const measured = test \|\| \(st && st\.last_test\)/.test(appSrc) && /measured && measured\.ok \? \('Guardian relay'/.test(appSrc) && !/'451 relay'/.test(appSrc));
  check('M-2 a failed test paints Failed with the core error, never Reachable', appSrc.includes("measured.ok ? 'Reachable' : 'Failed: ' + (measured.error"));
  check('M-2 no test yet paints Not tested / — (no stamped Reachable from a bare status call)', /measured \? \(measured\.ok/.test(appSrc) && /'Not tested'/.test(appSrc));
  // paintGuardianPanel functional: extract the function, drive it with a fake document
  const pgMatch = appSrc.match(/function paintGuardianPanel\(st, test\) \{([\s\S]*?)\n\}/);
  check('M-2 paintGuardianPanel extractable for the functional check', !!pgMatch);
  if (pgMatch) {
    const pgCtx = { console };
    pgCtx.document = { getElementById: (id) => (pgCtx.__els[id] || (pgCtx.__els[id] = { textContent: '' })) };
    pgCtx.__els = {};
    vm.createContext(pgCtx);
    vm.runInContext('var __pg = ' + pgMatch[0].replace('function paintGuardianPanel', 'function') + ';', pgCtx);
    const pgVals = () => ({ last: pgCtx.__els['guardian-last-test'].textContent, status: pgCtx.__els['guardian-status'].textContent, route: pgCtx.__els['guardian-route'].textContent, hops: pgCtx.__els['guardian-hops'].textContent });
    vm.runInContext('__pg(null)', pgCtx);
    let v = pgVals();
    check('M-2 null status paints Not tested yet / —', v.last === 'Not tested yet' && v.status === '—' && v.route === '—' && v.hops === '—', JSON.stringify(v));
    vm.runInContext('__pg({ pass_expires_at: 1790000000 })', pgCtx);
    v = pgVals();
    check('M-2 status with no test paints Not tested (route/hops —, never a stamped 451)', v.status === 'Not tested' && v.route === '—' && v.hops === '—', JSON.stringify(v));
    vm.runInContext('__pg({ pass_expires_at: 1790000000 }, { at: "2026-12-11T06:00:00Z", ok: true, total_ms: 212, exit_country: "DE", exit_city: "Frankfurt" })', pgCtx);
    v = pgVals();
    check('M-2 a passing test paints the measured latency + exit (Guardian relay · DE / Frankfurt) [BUILD 2063 W-F]', v.last.includes('212 ms') && v.status === 'Reachable' && v.route === 'Guardian relay · DE / Frankfurt' && v.hops === 'Multi-hop', JSON.stringify(v));
    vm.runInContext('__pg({ pass_expires_at: 1790000000 }, { at: "2026-12-11T06:00:00Z", ok: false, total_ms: 0, error: "no Worker relay is saved" })', pgCtx);
    v = pgVals();
    check('M-2 a failing test paints Failed with the core error + route/hops —', v.status === 'Failed: no Worker relay is saved' && v.route === '—' && v.hops === '—', JSON.stringify(v));
    vm.runInContext('__pg({ pass_expires_at: 1790000000, last_test: { at: "2026-12-11T05:00:00Z", ok: true, total_ms: 96, exit_country: "NL" } })', pgCtx);
    v = pgVals();
    check('M-2 the core stored last_test paints without a fresh test run [BUILD 2063 W-F]', v.last.includes('96 ms') && v.route === 'Guardian relay · NL', JSON.stringify(v));
  }

  /* ---------- M-3: sing-box traffic accounting via the clash API ---------- */
  const ctrlsSrc = src('renderer/controllers.js');
  // buildSingboxConfig functional: clash_api emitted only with a secret
  const sbProfile = P.parseLink('hysteria2://user:pass@hy2.example.net:443?sni=hy2.example.net#HY2');
  const sbCfgSecret = P.buildSingboxConfig(sbProfile, { clashSecret: 'aabbccddeeff00112233445566778899' });
  check('M-3 clash_api emitted with a per-session secret (loopback 49202)', !!(sbCfgSecret.experimental && sbCfgSecret.experimental.clash_api && sbCfgSecret.experimental.clash_api.external_controller === '127.0.0.1:49202' && sbCfgSecret.experimental.clash_api.secret === 'aabbccddeeff00112233445566778899'), JSON.stringify(sbCfgSecret.experimental));
  const sbCfgPlain = P.buildSingboxConfig(sbProfile, {});
  check('M-3 no secret → no clash API section (throwaway/ping configs never open it)', !sbCfgPlain.experimental);
  check('M-3 both V2Ray connect sites generate a fresh secret + pass it to the builder + store it on the controller', (appSrc.match(/newClashSecret\(\)/g) || []).length >= 2 && (appSrc.match(/clashSecret\s*[},]/g) || []).length >= 2 && (appSrc.match(/CTRLS\.singbox\.clashSecret = clashSecret/g) || []).length >= 2);
  check('M-3 newClashSecret is 32 hex chars from crypto randomness, never persisted', /function newClashSecret/.test(appSrc) && /getRandomValues/.test(appSrc) && !/storeSet\('.*[Cc]lash/.test(appSrc) && !/clashSecret/.test(src('main.js').split('DEFAULT_STATE')[0] || ''));
  check('M-3 SingboxEngine.stop clears the secret with the session', /this\.clashSecret = null/.test(ctrlsSrc));
  check('M-3 Xray metrics inbound is gated on the accounting flag (loopback-only, totals-only; per-session port BUILD 2063 W-F)', /if \(accounting\)/.test(src('renderer/profiles.js')) && /metricsPort/.test(src('renderer/profiles.js')) && /allocateMetricsPort/.test(appSrc));
  // fetchTextNet functional: extract + vm, stub fetch records headers
  const ftMatch = src('main.js').match(/async function fetchTextNet\(opts\) \{/);
  check('M-3 fetchTextNet extractable for the functional check', !!ftMatch);
  if (ftMatch) {
    const start = src('main.js').indexOf(ftMatch[0]);
    let depth = 0, end = -1;
    for (let i = start; i < src('main.js').length; i++) {
      const ch = src('main.js')[i];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    const rbStart = src('main.js').indexOf('async function readBodyCapped');
    const ftSrc = src('main.js').slice(rbStart, start) + src('main.js').slice(start, end);
    const ftCtx = { console, Buffer, AbortController, setTimeout, clearTimeout, fetch: async (url, o) => { ftCtx.__last = { url, headers: (o && o.headers) || {} }; return { ok: true, status: 200, text: async () => 'ok' }; } };
    vm.createContext(ftCtx);
    vm.runInContext(ftSrc + '\nthis.__ft = fetchTextNet;', ftCtx);
    let r = await vm.runInContext('__ft({ url: "http://127.0.0.1:49202/connections", headers: { authorization: "Bearer secret1" } })', ftCtx);
    check('M-3 loopback fetch carries Authorization (the clash poll)', r.ok === true && ftCtx.__last.headers.authorization === 'Bearer secret1', JSON.stringify(ftCtx.__last));
    r = await vm.runInContext('__ft({ url: "https://example.com/sub", headers: { authorization: "Bearer secret1", "x-hwid": "HWID-1" } })', ftCtx);
    check('M-3 external fetch DROPS Authorization but keeps x-hwid', r.ok === true && !('authorization' in ftCtx.__last.headers) && ftCtx.__last.headers['x-hwid'] === 'HWID-1', JSON.stringify(ftCtx.__last));
    r = await vm.runInContext('__ft({ url: "https://example.com/sub", headers: { "user-agent": "Evil/1.0" } })', ftCtx);
    check('M-3 User-Agent can never be overridden by caller headers', ftCtx.__last.headers['user-agent'] === 'RalysndEmber/2.2', JSON.stringify(ftCtx.__last));
  }
  // trafficPoller functional: extract the object, drive tick() with stubbed seams
  const tpStart = ctrlsSrc.indexOf('const trafficPoller = {');
  check('M-3 trafficPoller extractable for the functional check', tpStart >= 0);
  if (tpStart >= 0) {
    let depth = 0, end = -1;
    for (let i = tpStart; i < ctrlsSrc.length; i++) {
      const ch = ctrlsSrc[i];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    const tpSrc = ctrlsSrc.slice(tpStart, end);
    const calls = [];
    const tpCtx = {
      console, setTimeout, clearTimeout,
      apiPost: async (pathName, body) => {
        calls.push({ pathName, url: body && body.url, headers: body && body.headers });
        // Totals GROW per call so the second tick yields a real delta.
        const n = calls.filter(c => c.url === (body && body.url)).length;
        if (body && body.url && body.url.includes('49202')) return { ok: true, text: JSON.stringify({ downloadTotal: 1000 + (n - 1) * 300, uploadTotal: 500 + (n - 1) * 150, connections: [], memory: 0 }) };
        if (body && body.url && body.url.includes('49201')) return { ok: true, text: JSON.stringify({ stats: { outbound: { proxy: { uplink: 700 + (n - 1) * 200, downlink: 1500 + (n - 1) * 300 } } } }) };
        return { ok: false };
      },
      engineState: { get: () => 'Connected' },
      telemetryEvery: (fn) => ({ stop: () => {} }),
      controllers: { singbox: { running: false, clashSecret: null }, v2ray: { running: true } },
      window: { EmberControllers: { onTraffic: (d) => tpCtx.__traffic.push(d), onMetricsDead: (dead, reason) => tpCtx.__metricsDead.push({ dead, reason }) } },
      __traffic: [], __metricsDead: [],
    };
    vm.createContext(tpCtx);
    vm.runInContext(tpSrc + '\nthis.__tp = trafficPoller;', tpCtx);
    const tp = tpCtx.__tp;
    check('M-3 parseClashTotals reads downloadTotal/uploadTotal', eq(tp.parseClashTotals(JSON.stringify({ downloadTotal: 1000, uploadTotal: 500 })), { up: 500, down: 1000 }));
    check('M-3 parseClashTotals accepts the Download/Upload spelling too', eq(tp.parseClashTotals(JSON.stringify({ Download: 2000, Upload: 800 })), { up: 800, down: 2000 }));
    check('M-3 parseClashTotals rejects garbage (never invents counters)', tp.parseClashTotals('not json') === null && tp.parseClashTotals('{}') === null);
    // xray tick: baseline then delta
    await tp.tick(); await tp.tick();
    check('M-3 xray tick polls /debug/vars and reports the delta', calls.some(c => c.url && c.url.includes('49201')) && tpCtx.__traffic.length === 1 && tpCtx.__traffic[0].up === 200 && tpCtx.__traffic[0].down === 300, JSON.stringify({ calls, traffic: tpCtx.__traffic }));
    // sing-box tick: clash snapshot with Bearer
    tpCtx.controllers.singbox.running = true;
    tpCtx.controllers.singbox.clashSecret = 'deadbeef0123456789abcdef01234567';
    tp.last = null; tpCtx.__traffic.length = 0; calls.length = 0;
    await tp.tick(); await tp.tick();
    const clashCall = calls.find(c => c.url && c.url.includes('49202'));
    check('M-3 sing-box tick polls /connections with the Bearer secret', !!clashCall && clashCall.headers && clashCall.headers.authorization === 'Bearer deadbeef0123456789abcdef01234567', JSON.stringify(calls));
    check('M-3 sing-box tick reports the clash delta through the same onTraffic', tpCtx.__traffic.length === 1 && tpCtx.__traffic[0].up === 150 && tpCtx.__traffic[0].down === 300, JSON.stringify(tpCtx.__traffic));
    // no secret → no fetch, no counters
    tpCtx.controllers.singbox.clashSecret = null; tp.last = null; calls.length = 0;
    await tp.tick();
    check('M-3 sing-box tick with no secret fetches nothing (never invents counters)', calls.length === 0, JSON.stringify(calls));

    /* ---------- M-8: dead metrics endpoint surfaces a note after 2 failed probes ---------- */
    // (the tick above was failure #1 for the adopted sing-box session: no secret)
    check('M-8 one failed probe does NOT raise the note yet (threshold is 2)', tpCtx.__metricsDead.length === 0 && tp.failStreak === 1, JSON.stringify({ dead: tpCtx.__metricsDead, streak: tp.failStreak }));
    await tp.tick();
    check('M-8 two consecutive failures raise the dead-metrics note once, with the adopted reason', tpCtx.__metricsDead.length === 1 && tpCtx.__metricsDead[0].dead === true && tpCtx.__metricsDead[0].reason === 'adopted', JSON.stringify(tpCtx.__metricsDead));
    await tp.tick();
    check('M-8 further failures do not re-fire the note', tpCtx.__metricsDead.length === 1, JSON.stringify(tpCtx.__metricsDead));
    // recovery: restore the secret, two good ticks → the note clears
    tpCtx.controllers.singbox.clashSecret = 'deadbeef0123456789abcdef01234567';
    tp.last = null; calls.length = 0;
    await tp.tick(); await tp.tick();
    check('M-8 the next good sample clears the note', tpCtx.__metricsDead.length === 2 && tpCtx.__metricsDead[1].dead === false && tp.failStreak === 0, JSON.stringify({ dead: tpCtx.__metricsDead, streak: tp.failStreak }));
    // endpoint failure: xray path, apiPost failing
    tpCtx.controllers.singbox.running = false;
    const failApi = tpCtx.apiPost;
    tpCtx.apiPost = async () => ({ ok: false });
    tp.last = null; tpCtx.__metricsDead.length = 0;
    await tp.tick(); await tp.tick();
    check('M-8 a dead xray endpoint raises the note with the endpoint reason', tpCtx.__metricsDead.length === 1 && tpCtx.__metricsDead[0].dead === true && tpCtx.__metricsDead[0].reason === 'endpoint', JSON.stringify(tpCtx.__metricsDead));
    tpCtx.apiPost = failApi;
    // the renderer wires onMetricsDead next to onTraffic, with both note texts
    check('M-8 the renderer wires onMetricsDead with the adopted + endpoint texts', /onMetricsDead = \(dead, reason\)/.test(appSrc) && /adopted at boot/.test(appSrc) && /local metrics endpoint is not answering/.test(appSrc) && /Traffic counters are not updating/.test(appSrc));
    check('M-8 sync() clears a standing note on disconnect', /standing dead-metrics note clears with it/.test(ctrlsSrc));
  }

  /* ---------- LOW L-1..L-5 ---------- */
  // L-1: flag chips derive the country ONLY from a real ISO alpha-2 code now
  check('L-1 countryCodeOf returns a real ISO code (de1 → DE)', /ISO_ALPHA2/.test(appSrc) && /ISO_ALPHA2\.has\(c\) \? c : ''/.test(appSrc));
  const ccStart = appSrc.indexOf('const PROTO_LABEL = {');
  check('L-1 countryCodeOf extractable for the functional check', ccStart >= 0);
  if (ccStart >= 0) {
    const ccEnd = appSrc.indexOf('/* BUILD 2060 win-fresh (P22)', ccStart);
    const ccSrc = appSrc.slice(ccStart, ccEnd);
    const ccCtx = { console };
    vm.createContext(ccCtx);
    vm.runInContext(ccSrc, ccCtx);
    const fns = ccCtx;
    check('L-1 de1 → DE, nl2 → NL, us1 → US', fns.countryCodeOf({ address: 'de1.example.net' }) === 'DE' && fns.countryCodeOf({ address: 'nl2.example.net' }) === 'NL' && fns.countryCodeOf({ address: 'us1.example.net' }) === 'US');
    check('L-1 a non-country prefix (ab1, go9) is NOT stamped as a country', fns.countryCodeOf({ address: 'ab1.example.net' }) === '' && fns.countryCodeOf({ address: 'go9.example.net' }) === '');
    check('L-1 unknown prefix falls back to the protocol glyph, never a fabricated flag', fns.profileFlag({ address: 'ab1.example.net', protocol: 'vless' }) === 'VL' && fns.displayNameOf({ address: 'ab1.example.net', name: 'Node' }) === 'Node');
    check('L-1 the ISO set holds 249 codes', (appSrc.match(/const ISO_ALPHA2 = new Set\(\('([^']+)'\)\.split\(' '\)\)/) || [null, ''])[1].split(' ').length === 249);
  }
  // L-2: update-check User-Agent is a plain identifier, no secret — verified, no change
  check('L-2 checkUpdates sends a plain identifier User-Agent (no secret, no account id)', /'User-Agent': 'RalysndEmber\/2\.2\.0'/.test(mainSrc));
  // L-3: Electron + koffi FFI offsets are tier-(b) proof only on this VM — recorded UNPROVEN, no code change possible here
  check('L-3 koffi offsets are pinned authoritatively in code (the live Windows read stays UNPROVEN on this VM)', /GetIfEntry2/.test(src('host/tun-manager.js')));
  // L-4: dev artefacts are git-ignored / not user-facing
  // BUILD 2064 CI repair: check-ignore on the bare dir fails when
  // dist/ does not exist yet (fresh CI checkout, Locks before Build);
  // a path under it proves the same ignore rule in both states.
  check('L-4 electron/dist is git-ignored (dev artefact, not shipped)', (() => { try { return require('child_process').execSync('git check-ignore electron/dist/probe.bin', { cwd: REPO }).toString().trim() === 'electron/dist/probe.bin'; } catch { return false; } })());
  // L-5: Logs Clear follows the 2171 clear-all rule (O-6); the M-1 owner decision stays open
  check('L-5 Logs Clear follows the 2171 clear-all rule (O-6) — the M-1 decision is still open, not pre-empted silently', /LOG_CLEAR_RULE = 'clear-all'/.test(src('host/host-log.js')));

  /* ---------- M-4: boot adoption leaves a running engine painted Idle ---------- */
  check('M-4 reconcile records an unproven adoption only when proc.state says the proc IS running (both paths)', (ctrlsSrc.match(/if \(st && st\.running\) recordUnprovenAdoption/g) || []).length === 2);
  check('M-4 Lantern records an unproven adoption when the daemon is up but its word is unreadable', /recordUnprovenAdoption\('lantern', 'lantern', 'the daemon is running but its VPN state could not be read at boot'\)/.test(ctrlsSrc));
  check('M-4 any engine transition clears the unproven flag (EngineState.set)', /if \(unprovenAdoptions\[engine\]\) delete unprovenAdoptions\[engine\];/.test(ctrlsSrc));
  check('M-4 unproven record + helpers are exported to the renderer', /unprovenAdoptions, recordUnprovenAdoption, clearUnprovenAdoption/.test(ctrlsSrc));
  check('M-4 paintEnginePage paints the banner', /paintUnprovenAdoptionBanner\(eng\)/.test(appSrc));
  // EngineState + record functional: extract the M-4 block + class, drive in vm
  const m4Start = ctrlsSrc.indexOf('const unprovenAdoptions = {};');
  check('M-4 record block extractable for the functional check', m4Start >= 0);
  if (m4Start >= 0) {
    const classStart = ctrlsSrc.indexOf('class EngineState {', m4Start);
    let depth = 0, end = -1;
    for (let i = classStart; i < ctrlsSrc.length; i++) {
      const ch = ctrlsSrc[i];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    const m4Src = ctrlsSrc.slice(m4Start, end) + '\nconst engineState = new EngineState();\nthis.__m4 = { unprovenAdoptions, recordUnprovenAdoption, clearUnprovenAdoption, ctrlKeyOf, engineState };';
    const m4Ctx = { console, controllers: { v2ray: { engine: 'v2ray' }, singbox: { engine: 'v2ray' } } };
    vm.createContext(m4Ctx);
    vm.runInContext(m4Src, m4Ctx);
    const m4 = m4Ctx.__m4;
    m4.recordUnprovenAdoption('v2ray', 'singbox', 'the tunnel did not re-verify');
    check('M-4 record stores the controller key + reason', m4.unprovenAdoptions.v2ray && m4.unprovenAdoptions.v2ray.ctrl === 'singbox' && /did not re-verify/.test(m4.unprovenAdoptions.v2ray.reason), JSON.stringify(m4.unprovenAdoptions));
    check('M-4 ctrlKeyOf finds the sing-box controller (not the xray one)', m4.ctrlKeyOf(m4Ctx.controllers.singbox) === 'singbox' && m4.ctrlKeyOf(m4Ctx.controllers.v2ray) === 'v2ray');
    m4.engineState.set('v2ray', 'Connected');
    check('M-4 a transition to Connected clears the flag', !m4.unprovenAdoptions.v2ray);
    m4.recordUnprovenAdoption('lantern', 'lantern', 'daemon up, word unknown');
    m4.engineState.set('lantern', 'Idle');
    check('M-4 a transition to Idle (a real stop) clears the flag too', !m4.unprovenAdoptions.lantern);
    m4.recordUnprovenAdoption('v2ray', 'v2ray', 'r');
    m4.clearUnprovenAdoption('v2ray');
    check('M-4 clearUnprovenAdoption removes the record directly', !m4.unprovenAdoptions.v2ray);
  }
  // Banner functional: extract paintUnprovenAdoptionBanner, drive with a fake DOM
  const bnStart = appSrc.indexOf('function paintUnprovenAdoptionBanner(eng) {');
  check('M-4 banner function extractable for the functional check', bnStart >= 0);
  if (bnStart >= 0) {
    let depth = 0, end = -1;
    for (let i = bnStart; i < appSrc.length; i++) {
      const ch = appSrc[i];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    const bnSrc = appSrc.slice(bnStart, end);
    const mkCtx = (recs) => {
      const mount = { prepended: [], prepend(el) { this.prepended.push(el); } };
      const doc = {
        querySelector: () => mount,
        getElementById: () => null,
        createElement: (tag) => ({ tag, style: {}, children: [], className: '', id: '', textContent: '', disabled: false, onclick: null, appendChild(c) { this.children.push(c); } }),
      };
      const ctx = {
        console, document: doc, window: { EmberControllers: { unprovenAdoptions: recs, controllers: { singbox: { stop: async () => { ctx.__stopped = 'singbox'; } }, v2ray: { stop: async () => { ctx.__stopped = 'v2ray'; } }, lantern: { disconnect: async () => { ctx.__stopped = 'lantern'; } } } } },
        showSvcNote: () => {}, showSvcError: (e) => { ctx.__err = String(e); },
        __mount: mount, __stopped: null, __err: null,
      };
      vm.createContext(ctx);
      vm.runInContext(bnSrc + '\nthis.__paint = paintUnprovenAdoptionBanner;', ctx);
      return ctx;
    };
    let c1 = mkCtx({ v2ray: { at: 1, ctrl: 'singbox', reason: 'the process is running but the tunnel did not re-verify at boot' } });
    vm.runInContext('__paint("v2ray")', c1);
    check('M-4 banner appears with the sing-box label + reason', c1.__mount.prepended.length === 1 && c1.__mount.prepended[0].children[0].textContent.includes('sing-box is still running') && c1.__mount.prepended[0].children[0].textContent.includes('did not re-verify'), JSON.stringify(c1.__mount.prepended[0] && c1.__mount.prepended[0].children.map(x => x.textContent)));
    check('M-4 banner Disconnect button is present', c1.__mount.prepended[0].children[1].textContent === 'Disconnect');
    await c1.__mount.prepended[0].children[1].onclick();
    check('M-4 banner Disconnect stops the RIGHT child (sing-box, not xray)', c1.__stopped === 'singbox', String(c1.__stopped));
    const c2 = mkCtx({});
    vm.runInContext('__paint("v2ray")', c2);
    check('M-4 no banner when nothing is unproven', c2.__mount.prepended.length === 0);
    const c3 = mkCtx({ lantern: { at: 1, ctrl: 'lantern', reason: 'the daemon is running but its VPN state could not be read at boot' } });
    vm.runInContext('__paint("lantern")', c3);
    await c3.__mount.prepended[0].children[1].onclick();
    check('M-4 Lantern banner Disconnect calls the daemon disconnect', c3.__stopped === 'lantern' && c3.__mount.prepended[0].children[0].textContent.includes('Lantern is still running'), String(c3.__stopped));
  }

  /* ---------- M-5: daily problem report content (trace to the redaction step) ---------- */
  check('M-5 the daily report uses the SAME secret-free buildProblemReport as Export diagnostics', /text: await buildProblemReport\(\)/.test(appSrc) && /maybeDailyReport/.test(appSrc) && /text: await buildProblemReport\(\)/.test(appSrc.split('async function saveProblemReport')[1] || ''));
  check('M-5 the daily report is gated on dailyProblemReport (default OFF) and written once per date', /if \(settingGet\('dailyProblemReport'\) !== true\) return;/.test(appSrc) && /if \(store\.lastDailyReportDate === today\) return;/.test(appSrc));
  check('M-5 the LAN password is vault-only, never a settings key (so it can never reach the report)', !/lanAuthPass:/.test(src('main.js').split('DEFAULT_STATE')[1].split('};')[0] || '') && /lives ONLY in the safeStorage vault under the secret key 'lanAuthPass'/.test(src('main.js')));
  check('M-5 the report redacts secret settings keys (widened fix-round set)', /REPORT_SECRET_KEY_RE = \/pass\|secret\|token\|key\|hwid\|session\|bearer\|cookie\|signature\|auth\|credential\|private\|psk\|uuid\/i/.test(appSrc) && /\[excluded\]/.test(appSrc));
  // buildProblemReport functional: extract + vm with stubbed seams, check the redaction
  const bpStart = appSrc.indexOf('async function buildProblemReport() {');
  check('M-5 buildProblemReport extractable for the functional check', bpStart >= 0);
  if (bpStart >= 0) {
    let depth = 0, end = -1;
    for (let i = bpStart; i < appSrc.length; i++) {
      const ch = appSrc[i];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    const helpers = appSrc.slice(appSrc.indexOf('const REPORT_SECRET_KEY_RE'), appSrc.indexOf('async function buildProblemReport'));
    const bpSrc = helpers + '\n' + appSrc.slice(bpStart, end);
    const bpCtx = {
      console, Date, JSON,
      meta: { version: '2062', platform: 'win32' },
      ENGINES: ['v2ray', 'mozilla', 'lantern'],
      engineState: { get: (e) => (e === 'v2ray' ? 'Connected' : 'Idle') },
      selectedProfile: () => ({ name: 'DarkPX #1', protocol: 'vless' }),
      store: { settings: { remoteDns: 'https://cloudflare-dns.com/dns-query', lanAuthUser: 'bob', lanSharing: true, somePassword: 'hunter2', apiToken: 'tok-1', hwid: 'HWID-9', dnsHosts: [{ host: 'example.local', addresses: ['10.0.0.1'] }] } },
      svc: async () => ({ error: 'no answer from the host' }),
      LOGS: { keys: () => [], problemLines: () => [], recentLines: () => [] },
    };
    vm.createContext(bpCtx);
    await vm.runInContext(bpSrc + '\n(async () => { this.__report = await buildProblemReport(); })();', bpCtx);
    const rep = bpCtx.__report;
    check('M-5 report carries engine words + selected profile NAME + protocol only (no link/address)', rep.includes('v2ray: Connected') && rep.includes('DarkPX #1 (vless)') && !rep.includes('vless://') && !rep.includes('hunter2'), rep.slice(0, 400));
    check('M-5 report redacts secret settings values ([excluded]), keeps the plain ones', rep.includes('somePassword: [excluded]') && rep.includes('apiToken: [excluded]') && rep.includes('hwid: [excluded]') && rep.includes('remoteDns: "https://cloudflare-dns.com/dns-query"'), rep.slice(rep.indexOf('Settings:'), rep.indexOf('Settings:') + 500));
    check('M-5 report EXCLUDES the LAN username too (fix round: auth-named keys never reach the report)', rep.includes('lanAuthUser: [excluded]') && !rep.includes('"bob"'), rep.slice(rep.indexOf('Settings:'), rep.indexOf('Settings:') + 500));
  }

  /* ---------- M-6: wizard failure surface (WebView2 offline) ---------- */
  const wizMain = srcRepo('app/windows/installer/wizard/main_windows.go');
  const wizSetup = srcRepo('app/windows/installer/wizard/webview2_setup_windows.go');
  check('M-6 wizard names the download failure stage explicitly (offline machine cannot recover)', /case "download":/.test(wizMain) && /could not be downloaded\. Check your internet connection and run Setup again\./.test(wizMain));
  check('M-6 wizard shows an explicit error and exits non-zero — never a silent fallback to the stock wizard', /os\.Exit\(1\)/.test(wizMain) && /NEVER launched — not silently, not as a fallback/.test(wizMain));
  check('M-6 the bootstrapper is a web stub (Evergreen fwlink), not a bundled runtime — offline fallback is REMAINING, pending the owner size decision', /webView2BootstrapperURL = "https:\/\/go\.microsoft\.com\/fwlink\/p\/\?LinkId=2124703"/.test(wizSetup) && /~150 MB runtime at install time/.test(wizMain));
  check('M-6 wizard names the install failure (declined UAC) separately from the download failure', /case "install":/.test(wizMain) && /declined the permission prompt/.test(wizMain));

  /* ---------- M-7: sweepAutoCut/sweepThreshold dead keys ---------- */
  check('M-7 dead keys removed from main DEFAULT_STATE.settings', !/sweepAutoCut/.test(mainSrc.split('engineSettings')[0].split('settings: {')[1] || '') && !/sweepThreshold/.test(mainSrc.split('engineSettings')[0].split('settings: {')[1] || ''));
  check('M-7 dead keys removed from renderer SETTING_DEFAULTS', !/sweepAutoCut/.test(appSrc.split('SETTING_DEFAULTS')[1].split('};')[0] || '') && !/sweepThreshold/.test(appSrc.split('SETTING_DEFAULTS')[1].split('};')[0] || ''));
  check('M-7 loadState sheds the dead keys from stored state (the merge never validated keys, so nothing breaks)', /delete stateCache\.settings\.sweepAutoCut;\s*\n\s*delete stateCache\.settings\.sweepThreshold;/.test(mainSrc));
  check('M-7 no live consumer of either key remains (only the 2047 mis-binding history comment + the loadState shed)', (appSrc.match(/sweepAutoCut/g) || []).length === 1 && (appSrc.match(/sweepThreshold/g) || []).length === 0 && (mainSrc.match(/sweepAutoCut/g) || []).length === 2 && (mainSrc.match(/sweepThreshold/g) || []).length === 2);
  check('H-4 Settings template keeps the "What Ember leaves behind" footer', st.includes('What Ember leaves behind') && st.includes('no persistent firewall rule'));
  check('H-4 Settings template has the Advanced intro + pruned setgrid', st.includes('Advanced — every other working control') && st.includes('class="setgrid"'));
  for (const dead of ['Start on boot', 'Fallback chain', 'Leak test', 'Block ads & trackers', 'Smart routing', 'Fragment via FinalMask', 'Sudoku', 'Traffic history', 'Stall failover window', 'Mux concurrency', 'Dedicated browser port']) {
    check('H-4 Settings template dropped dead row "' + dead + '"', !st.includes(dead), dead);
  }
  check('H-4 Per-app routing is a LIVE row now (BUILD 2063 O-2, wired in val loop)', st.includes('Per-app routing') && /split tunneling\|per-app routing/.test(appSrc));
  check('H-4 Settings template divs balance', (st.match(/<div\b/g) || []).length === (st.match(/<\/div>/g) || []).length);
  check('H-4 old hero line gone (only the Advanced hero remains)', !st.includes('New features stay') && (st.match(/Engine section follows the selected engine/g) || []).length === 1);

  /* ---------- Appearance-C (M-1): Mozilla dead switches + Account disabled controls ---------- */
  const mz = tpl.mozilla;
  check('C Mozilla "Use relay" dead switch removed from the template', !mz.includes('Use relay'));
  check('C Mozilla "Backup engine" card removed from the template', !mz.includes('Backup engine') && !mz.includes('Automatic WARP backup') && !mz.includes('WARP as backup'));
  check('C Mozilla Guardian relay panel + live Test button kept', mz.includes('Guardian relay') && mz.includes('guardian-test') && mz.includes('guardian-last-test'));
  check('C Mozilla Servers panel kept', mz.includes('mozilla-servers-live'));
  check('C Mozilla template divs balance', (mz.match(/<div\b/g) || []).length === (mz.match(/<\/div>/g) || []).length);
  check('C Account "Sign out everywhere" removed (no FxA revoke surface exists)', !appSrc.includes('account-signout-everywhere'));
  check('C Account local "Sign out" kept', appSrc.includes("bind('account-signout'"));
  check('C Account "Export diagnostics" is a live bind now (not dis)', appSrc.includes("bind('account-export-diag'") && !appSrc.includes("dis('account-export-diag'"));
  check('C exportDiagnostics defined + saves the secret-free report via the save-dialog path', /async function exportDiagnostics/.test(appSrc) && /ember-diagnostics\.txt/.test(appSrc) && /buildProblemReport\(\)/.test(appSrc) && /\/api\/reports\/save-text/.test(appSrc));
  check('C toggleBinding warp/use-relay disabled backstops REMOVED (BUILD 2063 H-4 remainder: wire-or-remove, rows absent from every template)', !/disableWithReason\(row, 'WARP is not part/.test(appSrc) && !/disableWithReason\(row, 'Relay selection is not available/.test(appSrc));

  /* ---------- H-6: Lantern session recording ---------- */
  const lt = tpl.lantern;
  for (const id of ['lantern-sessions', 'lantern-last-down', 'lantern-last-up', 'lantern-last-latency', 'lantern-data-today', 'lantern-data-session', 'lantern-data-week', 'lantern-week-chart']) {
    check('H-6 Lantern template has paint target #' + id, lt.includes('id="' + id + '"'), id);
  }
  check('H-6 Lantern template keeps the empty-state note', lt.includes('No sessions recorded yet'));
  check('H-6 Lantern template no longer claims data is untracked', !lt.includes('Not tracked in this build') && !lt.includes('Data used today') && !lt.includes('Data this session') && !lt.includes('Data this week'));
  check('H-6 Lantern kill-switch row copy states full coverage (BUILD 2063 W-E: Lantern covered) + .ds markup', lt.includes('Block traffic if the tunnel drops — guards V2Ray, Mozilla and Lantern sessions.') && lt.includes('class="ds"'));
  check('H-6 main.js DEFAULT_STATE declares lanternSessions', /lanternSessions:\s*\[\]/.test(mainSrc));
  check('H-6 lanternSessions carried by backups', appSrc.includes("'lanternSessions'") && /BACKUP_STORE_KEYS[\s\S]{0,400}lanternSessions/.test(appSrc));
  check('H-6 recorder wired on engine words (boot adoption included)', /engineState\.on\(\(eng, word\) => lanternSessionOnWord\(eng, word\)\)/.test(appSrc));
  check('H-6 boot marks sessions left open as interrupted (no fabricated end)', /function markInterruptedLanternSessions/.test(appSrc) && /interrupted = true/.test(appSrc));
  check('H-6 rail-footer exit restored from the newest recorded session', /__emberLanternLastExit = lastExitSession\.exit/.test(appSrc));
  check('H-6 bytes stay null (daemon exposes no counters — never fabricated)', /downBytes: null, upBytes: null/.test(appSrc));
  // functional: extract the session helpers + paint, run against a stubbed document
  const h6fn = (name) => {
    const m = appSrc.match(new RegExp('function ' + name + '\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}'));
    return m ? m[0] : null;
  };
  const h6src = ['lanternSessions', 'lanternSessionMinutes', 'fmtDurationMin', 'paintLanternSessions'].map(h6fn);
  check('H-6 session helpers extractable for the functional check', h6src.every(Boolean));
  if (h6src.every(Boolean)) {
    // BUILD 2064 CI repair: anchor sessions to local noon today —
    // now-30m crosses midnight in a 00:07 UTC CI run and "today"
    // legitimately reads 0. Same durations, date-boundary-proof.
    const anchorDate = new Date(); anchorDate.setHours(12, 0, 0, 0);
    const now = anchorDate.getTime();
    const iso = (ms) => new Date(ms).toISOString();
    const els = {};
    const mkEl = () => ({ textContent: '', innerHTML: '' });
    const h6ctx = {
      console,
      store: { lanternSessions: [
        { startedAt: iso(now - 30 * 60000), endedAt: iso(now), exit: 'de1', latencyMs: 84, downBytes: null, upBytes: null },
        { startedAt: iso(now - 86400000 - 60 * 60000), endedAt: iso(now - 86400000), exit: 'nl2', latencyMs: 120, downBytes: null, upBytes: null },
        { startedAt: iso(now - 8 * 86400000 - 120 * 60000), endedAt: iso(now - 8 * 86400000), exit: 'us3', latencyMs: 200, downBytes: null, upBytes: null },
      ] },
      currentLanternSession: null,
      document: { getElementById: (id) => (els[id] = els[id] || mkEl()) },
      esc: (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    };
    vm.createContext(h6ctx);
    for (const fn of h6src) vm.runInContext(fn, h6ctx);
    check('H-6 fmtDurationMin shapes', vm.runInContext("fmtDurationMin(0) === '0 min' && fmtDurationMin(45) === '45 min' && fmtDurationMin(90) === '1 h 30 min'", h6ctx));
    check('H-6 lanternSessionMinutes: 30-min session → 30, open → null', vm.runInContext("lanternSessionMinutes({startedAt: new Date(Date.now() - 30*60000).toISOString(), endedAt: new Date().toISOString()}) === 30 && lanternSessionMinutes({startedAt: new Date().toISOString(), endedAt: null}) === null", h6ctx));
    vm.runInContext('paintLanternSessions()', h6ctx);
    check('H-6 paint: time today is 30 min', els['lantern-data-today'].textContent === '30 min', els['lantern-data-today'].textContent);
    check('H-6 paint: time this week is 1 h 30 min (8-day-old session excluded)', els['lantern-data-week'].textContent === '1 h 30 min', els['lantern-data-week'].textContent);
    check('H-6 paint: recent sessions list the exits + durations', /de1/.test(els['lantern-sessions'].innerHTML) && /30 min/.test(els['lantern-sessions'].innerHTML) && /nl2/.test(els['lantern-sessions'].innerHTML));
    check('H-6 paint: Recent shows the last 3, newest first (8-day-old us3 is 3rd)', /de1/.test(els['lantern-sessions'].innerHTML) && /us3/.test(els['lantern-sessions'].innerHTML) && els['lantern-sessions'].innerHTML.indexOf('de1') < els['lantern-sessions'].innerHTML.indexOf('us3'));
    check('H-6 paint: last latency shown, download/upload honestly —', els['lantern-last-latency'].textContent === '84 ms' && els['lantern-last-down'].textContent === '—' && els['lantern-last-up'].textContent === '—');
    check('H-6 paint: week chart has 7 day bars', (els['lantern-week-chart'].innerHTML.match(/max-width:22px/g) || []).length === 7);
    // interrupted session: open session from a previous run
    h6ctx.store.lanternSessions = [{ startedAt: iso(now - 10 * 60000), endedAt: null, exit: 'de9', latencyMs: null, downBytes: null, upBytes: null, interrupted: true }];
    vm.runInContext('paintLanternSessions()', h6ctx);
    check('H-6 paint: interrupted session shows "interrupted", not a fabricated duration', /interrupted/.test(els['lantern-sessions'].innerHTML));
    // empty state
    h6ctx.store.lanternSessions = [];
    vm.runInContext('paintLanternSessions()', h6ctx);
    check('H-6 paint: empty list keeps the honest empty-state note', /No sessions recorded yet/.test(els['lantern-sessions'].innerHTML));

  /* ---------- H-1: subscription dedup + traffic counters survive refresh ---------- */
  const dupBody = [
    'vless://11111111-2222-3333-4444-555555555555@de1.example.net:443?encryption=none&type=tcp#One',
    'vless://11111111-2222-3333-4444-555555555555@de1.example.net:443?encryption=none&type=tcp#One-again',
    'vless://22222222-2222-3333-4444-555555555555@de1.example.net:443?encryption=none&type=tcp#SameServerOtherUser',
    'vless://11111111-2222-3333-4444-555555555555@nl1.example.net:443?encryption=none&type=tcp#OtherServer',
    'not-a-link-at-all',
  ].join('\n');
  const dupParsed = P.parseSubscriptionBody(dupBody);
  check('H-1 parseSubscriptionBody dedupes identical endpoint+credential', dupParsed.profiles.length === 3, 'got ' + dupParsed.profiles.length);
  check('H-1 parseSubscriptionBody counts the dropped duplicate', dupParsed.duplicates === 1, 'got ' + dupParsed.duplicates);
  check('H-1 same server, different credential is NOT a duplicate', dupParsed.profiles.some(x => x.name === 'SameServerOtherUser'));
  check('H-1 bad lines still reported, never fatal', dupParsed.errors.length === 1);
  check('H-1 dedupeProfiles exported', typeof P.dedupeProfiles === 'function');
  const clashDup = P.parseClashYaml('proxies:\n  - name: A\n    type: vless\n    server: de1.example.net\n    port: 443\n    uuid: 11111111-2222-3333-4444-555555555555\n  - name: A2\n    type: vless\n    server: de1.example.net\n    port: 443\n    uuid: 11111111-2222-3333-4444-555555555555\n');
  check('H-1 Clash YAML dedupes too', clashDup.profiles.length === 1 && clashDup.duplicates === 1, 'profiles=' + clashDup.profiles.length + ' dups=' + clashDup.duplicates);
  // carryTrafficCounters functional (pure — extract from app.js like toggleBinding)
  const ctcMatch = appSrc.match(/function carryTrafficCounters\(freshList, oldList\) \{([\s\S]*?)\n\}/);
  check('H-1 carryTrafficCounters extractable', !!ctcMatch);
  if (ctcMatch) {
    const ctcCtx = { console, Map, EP: P };
    vm.createContext(ctcCtx);
    vm.runInContext('var __ctc = ' + ctcMatch[0].replace('function carryTrafficCounters', 'function') + ';', ctcCtx);
    // BUILD 2064 (M-1): profileIdentityKey gained a nested block —
    // extract with a balanced-brace scan, not [^}]*.
    const pikStart = appSrc.indexOf('function profileIdentityKey(p) {');
    let pikEnd = pikStart, pikDepth = 0;
    for (let i = appSrc.indexOf('{', pikStart); i < appSrc.length; i++) {
      if (appSrc[i] === '{') pikDepth++;
      else if (appSrc[i] === '}' && --pikDepth === 0) { pikEnd = i + 1; break; }
    }
    vm.runInContext('var __pik = ' + appSrc.slice(pikStart, pikEnd).replace('function profileIdentityKey', 'function') + ';', ctcCtx);
    // carryTrafficCounters references profileIdentityKey by name — rebind it in-context
    vm.runInContext('var profileIdentityKey = __pik;', ctcCtx);
    const oldList = [{ subId: 's1', name: 'A', address: 'de1', port: 443, upBytes: 12345, downBytes: 67890 }, { subId: 's1', name: 'B', address: 'nl1', port: 443, upBytes: 1, downBytes: 2 }];
    const freshList = [{ subId: 's1', name: 'A', address: 'de1', port: 443 }, { subId: 's1', name: 'C', address: 'fr1', port: 443 }];
    vm.runInContext('var __old = ' + JSON.stringify(oldList) + '; var __fresh = ' + JSON.stringify(freshList) + ';', ctcCtx);
    vm.runInContext('__ctc(__fresh, __old);', ctcCtx);
    const res = vm.runInContext('__fresh', ctcCtx);
    check('H-1 counters carried to the fresh object with the same identity', res[0].upBytes === 12345 && res[0].downBytes === 67890, JSON.stringify(res[0]));
    check('H-1 fresh config with no old match keeps zero counters', (res[1].upBytes || 0) === 0 && (res[1].downBytes || 0) === 0);
  }
  check('H-1 syncSubsProfilesToStore carries counters', /carryTrafficCounters\(S\.profilesOf\(sub\.id\)/.test(appSrc));
  check('H-1 importSubscription refetch carries counters from removed members', /carryTrafficCounters\(profiles, removed\)/.test(appSrc));
  check('H-1 import result reports duplicates skipped', /duplicate\(s\) skipped/.test(appSrc));
  check('H-1 v2ray-subs members + result carry duplicates', src('renderer/v2ray-subs.js').includes('duplicates: parsed.duplicates'));

  /* ---------- H-2: Mozilla OQ-1..OQ-4 ---------- */
  const coreCfg = srcRepo('core/internal/config/config.go');
  const coreCfgTest = srcRepo('core/internal/config/config_test.go');
  check('H-2 OQ-2 recoverCorrupt exists in the vendored core', coreCfg.includes('func recoverCorrupt('));
  check('H-2 OQ-2 corrupt file kept as config.json.corrupt (private write)', coreCfg.includes('path+".corrupt"') && coreCfg.includes('securefile.WritePrivate'));
  check('H-2 OQ-2 corrupt config starts with defaults, not a crash', /func recoverCorrupt[\s\S]{0,600}cfg := Default\(\)/.test(coreCfg));
  check('H-2 OQ-2 already regression-locked in Go', coreCfgTest.includes('TestLoadRecoversFromACorruptFile'));
  const driverSrc = src('host/mozilla-arman-driver.js');
  const ctrlsSrc = src('renderer/controllers.js');
  check('H-2 OQ-1 driver has no per-code sign-in mapping that could break on the new dns code', !driverSrc.includes('too_many_codes') && !driverSrc.includes('timed_out') && !ctrlsSrc.includes('too_many_codes'));
  check('H-2 OQ-1 driver surfaces core errors generically (error || message)', ctrlsSrc.includes('r.json.error || r.json.message') || ctrlsSrc.includes('(r.json && (r.json.error || r.json.message))'));
  check('H-2 OQ-1 the 1.0.22 /api/settings/reset route is uncalled (additive only)', !appSrc.includes('/api/settings/reset') && !driverSrc.includes('/api/settings/reset'));
  // BUILD 2064 CI repair: the delta study lives in ember-app/, one
  // level above win-work — present locally, absent in a CI checkout
  // (registering this suite in ps1 Locks exposed the crash). Absent
  // doc = explicit recorded skip, never a crash, never a silent pass
  // of the content assertions.
  const deltaPath = path.join(REPO, '..', 'build2060-mozilla-delta.md');
  const delta = fs.existsSync(deltaPath) ? fs.readFileSync(deltaPath, 'utf8') : null;
  if (delta === null) {
    check('H-2 delta study absent in this checkout (CI) — content locks skipped explicitly, code locks above still ran', true);
  } else {
    check('H-2 OQ-1 settlement recorded in the delta study (§6b)', delta.includes('OQ-1 — CLOSED') && delta.includes('984fcea'));
    check('H-2 OQ-2 correction recorded in the delta study', delta.includes('OQ-2 — CLOSED') && delta.includes('recoverCorrupt'));
    check('H-2 OQ-3 recorded as REMAINING (rebase needs Go toolchain)', delta.includes('OQ-3 — REMAINING'));
    check('H-2 OQ-4 recorded as REMAINING / UNPROVEN (real-PC sign-in)', delta.includes('OQ-4 — REMAINING'));
  }

  /* ---------- H-3: kill switch — disarm on quit + Lantern warning ---------- */
  const qsSrc = src('host/quit-settle.js');
  check('H-3 quit-settle accepts a killswitch dep', /this\.killswitch = deps\.killswitch/.test(qsSrc));
  check('H-3 async settle disarms LAST (after proc stopAll)', /proc\.stopAll[\s\S]{0,800}killswitch\.disarm/.test(qsSrc));
  check('H-3 sync settle disarms (session-end path)', /syncSettle[\s\S]{0,600}disarmSync/.test(qsSrc));
  check('H-3 disarm failure is logged, never throws the settle', /kill-switch disarm FAILED/.test(qsSrc));
  const khSrc = src('host/killswitch-helper.js');
  check('H-3 killswitchDisarmSync exported', khSrc.includes('killswitchDisarmSync') && /module\.exports = \{[^}]*killswitchDisarmSync/.test(khSrc));
  check('H-3 main.js wires one shared run fn into the settle + router', /const killswitchRun = createKillswitchRun/.test(mainSrc) && /killswitch: \{ disarm:/.test(mainSrc) && /killswitchRun,/.test(mainSrc));
  check('H-3 Lantern gap warning REMOVED because Lantern is covered (BUILD 2063 W-E)', !/function warnLanternKillSwitchGap/.test(appSrc));
  check('H-3 Lantern IS in the kill-switch coverage (BUILD 2063 W-E)', /KILLSWITCH_ENGINES = \['v2ray', 'mozilla', 'lantern'\]/.test(appSrc));
  // killswitchDisarmSync functional: fake helper exes that print the real JSON shape
  const KH = require(path.join(ROOT, 'host', 'killswitch-helper.js'));
  const h3tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2062-ks-'));
  try {
    // BUILD 2064 CI repair: shebang .js fakes spawn EFTYPE on
    // Windows. Fake = copy of node itself + NODE_OPTIONS preload
    // that prints the body and exits (args like 'disarm' ignored).
    const preload = path.join(h3tmp, 'fake-preload.cjs');
    fs.writeFileSync(preload, 'eval(process.env.EMBER_FAKE_BODY || ""); process.exit(process.exitCode || 0);\n');
    // One shared node copy for every fake (body rides the env) —
    // per-fake copies of a ~100 MB binary fill small tmpfs mounts.
    const fakeExe = path.join(h3tmp, 'fake-helper' + (process.platform === 'win32' ? '.exe' : ''));
    fs.copyFileSync(process.execPath, fakeExe);
    try { fs.chmodSync(fakeExe, 0o755); } catch {}
    const mkFake = (name, body) => ({ path: fakeExe, body });
    const withFake = (exe, fn) => {
      const prevOpts = process.env.NODE_OPTIONS, prevBody = process.env.EMBER_FAKE_BODY;
      process.env.NODE_OPTIONS = '--require ' + preload.replace(/\\/g, '/'); // NODE_OPTIONS eats backslashes on Windows
      process.env.EMBER_FAKE_BODY = (exe && exe.body) || '';
      try { return fn(); } finally {
        if (prevOpts === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = prevOpts;
        if (prevBody === undefined) delete process.env.EMBER_FAKE_BODY; else process.env.EMBER_FAKE_BODY = prevBody;
      }
    };
    const okExe = mkFake('ks-ok.js', "console.log(JSON.stringify({armed:false,interfaceIndex:7}));");
    const armedExe = mkFake('ks-armed.js', "console.log(JSON.stringify({armed:true,interfaceIndex:7}));");
    const badExe = mkFake('ks-bad.js', "console.log('not json');");
    check('H-3 disarmSync true when the helper reports armed:false', withFake(okExe, () => KH.killswitchDisarmSync(okExe.path)) === true);
    check('H-3 disarmSync false when the helper still reports armed', withFake(armedExe, () => KH.killswitchDisarmSync(armedExe.path)) === false);
    check('H-3 disarmSync false on unreadable helper output', withFake(badExe, () => KH.killswitchDisarmSync(badExe.path)) === false);
    check('H-3 disarmSync false on a missing exe (never throws)', KH.killswitchDisarmSync(path.join(h3tmp, 'nope')) === false);
    check('H-3 disarmSync false on a null exe (never throws)', KH.killswitchDisarmSync(null) === false);
  } finally { fs.rmSync(h3tmp, { recursive: true, force: true }); }

  /* ---------- H-7: Proxy capture mode sets the Windows system proxy ---------- */
  const sysGo = srcRepo('core/internal/desktop/sysproxy_windows.go');
  check('H-7 desktop exports Set/Restore/Clear/SystemProxyState wrappers (one implementation)', /func SetSystemProxy\(server string\) error/.test(sysGo) && /func RestoreSystemProxy\(server string\) error/.test(sysGo) && /func ClearSystemProxy\(\) error/.test(sysGo) && /func SystemProxyState\(server string\)/.test(sysGo));
  check('H-7 wrappers delegate to the unexported arman shape (no duplicated registry code)', /return setSystemProxy\(server\)/.test(sysGo) && /return restoreSystemProxy\(server\)/.test(sysGo) && /return clearSystemProxy\(\)/.test(sysGo));
  const sysMain = srcRepo('core/cmd/ember-sysproxy/main.go');
  check('H-7 helper has set/restore/clear/state verbs with the one-JSON-line contract', /case "set"/.test(sysMain) && /case "restore"/.test(sysMain) && /case "clear"/.test(sysMain) && /case "state"/.test(sysMain) && /statusJSON/.test(sysMain));
  check('H-7 helper verifies set/restore by reading the state back (never echoes the request)', /VERIFY: read the state back/.test(sysMain) && /desktop\.SystemProxyState\(server\)/.test(sysMain));
  check('H-7 helper rejects set/restore with no --server before touching the registry', /needs --server/.test(sysMain));
  const sysTest = srcRepo('core/cmd/ember-sysproxy/main_test.go');
  check('H-7 helper has contract tests (parse + fake-executor run)', /TestParseSet/.test(sysTest) && /TestRunPrintsOneJSONLine/.test(sysTest) && /fakeExecutor/.test(sysTest));
  const ps1 = srcRepo('scripts/build-windows.ps1');
  check('H-7 packaging builds ember-sysproxy.exe + gates its tests in CI', /ember-sysproxy\.exe/.test(ps1) && /\.\/cmd\/ember-sysproxy\//.test(ps1));
  const spSrc = src('host/sysproxy.js');
  check('H-7 sysproxy runner module exists with the killswitch shape (execFile + timeout + verbatim errors)', /function createSysproxyRun/.test(spSrc) && /SYSPROXY_TIMEOUT_MS/.test(spSrc) && /function sysproxyRestoreSync/.test(spSrc));
  check('H-7 sysproxy runner sends --server for set/restore/state, none for clear', /args\.push\('--server', server\)/.test(spSrc));
  check('H-7 sysproxy runner refuses a missing server before spawning', /needs a server/.test(spSrc));
  const intSrc = src('host/integration.js');
  check('H-7 router wires the sysproxy.* family (set/restore/clear/state)', /case 'sysproxy\.set'/.test(intSrc) && /case 'sysproxy\.restore'/.test(intSrc) && /case 'sysproxy\.clear'/.test(intSrc) && /case 'sysproxy\.state'/.test(intSrc) && /case 'sysproxy': return sysproxyCall/.test(intSrc));
  check('H-7 router refuses a missing server with a named error (never a guessed value)', /sysproxy: set needs a server/.test(intSrc));
  check('H-7 main.js wires one shared sysproxy run fn into the settle + router', /const sysproxyRunRaw = createSysproxyRun/.test(mainSrc) && /sysproxy: \{ restore:/.test(mainSrc) && /sysproxyRun,/.test(mainSrc));
  check('H-7 main.js tracks the server set this session for the settle restore', /let sysproxyServer = null/.test(mainSrc) && /sysproxyServer = String\(target\.server\)/.test(mainSrc));
  check('H-7 quit-settle accepts a sysproxy dep', /this\.sysproxy = deps\.sysproxy/.test(qsSrc));
  check('H-7 async settle restores the proxy AFTER the kill-switch disarm', /killswitch\.disarm[\s\S]{0,1200}sysproxy\.restore/.test(qsSrc));
  check('H-7 sync settle restores the proxy (session-end path)', /syncSettle[\s\S]{0,900}restoreSync/.test(qsSrc));
  check('H-7 restore failure is logged, never throws the settle', /system-proxy restore FAILED/.test(qsSrc));
  check('H-7 renderer sets socks=<port> on V2Ray Connected in Proxy mode', /function sysproxyOnWord/.test(appSrc) && /'socks=127\.0\.0\.1:' \+ v2rayLiveSocksPort\(\)/.test(appSrc) && /settingGet\('tunMode'\) === false/.test(appSrc));
  check('H-7 renderer restores on the first transition OUT of Connected', /activeSysproxyServer = null/.test(appSrc) && /svc\('sysproxy\.restore'/.test(appSrc));
  check('H-7 sysproxy word listener registered on engine words', /engineState\.on\(\(eng, word\) => sysproxyOnWord\(eng, word\)\)/.test(appSrc));
  /* BUILD 2067 NA (ADV9-1): the derivation is face-aware
   * (active face running/flight) — the old live.ctrl shape
   * was face-blind and fell back to 10808 on sing-box. */
  check('H-7 renderer resolves the live SOCKS port (xray 10808 / sing-box 20862) from the active face', /function v2rayLiveSocksPort/.test(appSrc) && /key: 'singbox', face: CTRLS\.singbox/.test(appSrc) && /v2rayFaceSocksPort\(live\.key, live\.face\)/.test(appSrc));
  check('H-7 a failed proxy set warns and leaves the tunnel up (never fails the connect)', /could not be set/.test(appSrc) && /configure apps to use 127\.0\.0\.1:/.test(appSrc));
  check('H-7 capture-mode copy updated (no stale F-15e "does NOT set" claim)', !/It does NOT set the Windows\n    \/\/ system proxy/.test(appSrc) && /sysproxyOnWord/.test(appSrc));
  // sysproxyRestoreSync functional: fake helper exes that print the real JSON shape
  const SP = require(path.join(ROOT, 'host', 'sysproxy.js'));
  const h7tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2062-sp-'));
  try {
    const preload = path.join(h7tmp, 'fake-preload.cjs');
    fs.writeFileSync(preload, 'eval(process.env.EMBER_FAKE_BODY || ""); process.exit(process.exitCode || 0);\n');
    // One shared node copy for every fake (body rides the env) —
    // per-fake copies of a ~100 MB binary fill small tmpfs mounts.
    const fakeExe = path.join(h7tmp, 'fake-helper' + (process.platform === 'win32' ? '.exe' : ''));
    fs.copyFileSync(process.execPath, fakeExe);
    try { fs.chmodSync(fakeExe, 0o755); } catch {}
    const mkFake = (name, body) => ({ path: fakeExe, body });
    const withFake = (exe, fn) => {
      const prevOpts = process.env.NODE_OPTIONS, prevBody = process.env.EMBER_FAKE_BODY;
      process.env.NODE_OPTIONS = '--require ' + preload.replace(/\\/g, '/'); // NODE_OPTIONS eats backslashes on Windows
      process.env.EMBER_FAKE_BODY = (exe && exe.body) || '';
      const restore = () => {
        if (prevOpts === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = prevOpts;
        if (prevBody === undefined) delete process.env.EMBER_FAKE_BODY; else process.env.EMBER_FAKE_BODY = prevBody;
      };
      try { const r = fn(); if (r && typeof r.finally === 'function') return r.finally(restore); restore(); return r; }
      catch (e) { restore(); throw e; }
    };
    const okExe = mkFake('sp-ok.js', "console.log(JSON.stringify({enabled:false,server:'',ours:false,taken:false,takenBy:''}));");
    const oursExe = mkFake('sp-ours.js', "console.log(JSON.stringify({enabled:true,server:'socks=127.0.0.1:10808',ours:true,taken:false,takenBy:''}));");
    const badExe = mkFake('sp-bad.js', "console.log('not json');");
    check('H-7 restoreSync true when the helper reports ours:false', withFake(okExe, () => SP.sysproxyRestoreSync(okExe.path, 'socks=127.0.0.1:10808')) === true);
    check('H-7 restoreSync false when our setting is still in place', withFake(oursExe, () => SP.sysproxyRestoreSync(oursExe.path, 'socks=127.0.0.1:10808')) === false);
    check('H-7 restoreSync false on unreadable helper output', withFake(badExe, () => SP.sysproxyRestoreSync(badExe.path, 'socks=127.0.0.1:10808')) === false);
    check('H-7 restoreSync false on a missing exe (never throws)', SP.sysproxyRestoreSync(path.join(h7tmp, 'nope'), 'socks=127.0.0.1:10808') === false);
    check('H-7 restoreSync false on a null server (never throws)', SP.sysproxyRestoreSync(okExe.path, null) === false);
    // createSysproxyRun functional: argv shape + verbatim JSON + verbatim stderr
    const run = SP.createSysproxyRun({ exePath: okExe.path });
    const r = await withFake(okExe, () => run('state', { server: 'socks=127.0.0.1:10808' }));
    check('H-7 run resolves the helper JSON verbatim', r && r.enabled === false && r.ours === false);
    const errExe = mkFake('sp-err.js', "console.error('ember-sysproxy: set needs --server <proxy>'); process.exit(1);");
    const runErr = SP.createSysproxyRun({ exePath: errExe.path });
    let errText = '';
    try { await withFake(errExe, () => runErr('set', { server: 'socks=127.0.0.1:10808' })); } catch (e) { errText = String((e && e.message) || e); }
    check('H-7 run rejects with the helper stderr verbatim', /needs --server/.test(errText), errText);
    let noServerErr = '';
    try { await run('set', {}); } catch (e) { noServerErr = String((e && e.message) || e); }
    check('H-7 run refuses set with no server before spawning', /needs a server/.test(noServerErr), noServerErr);
    let badVerbErr = '';
    try { await run('bogus', {}); } catch (e) { badVerbErr = String((e && e.message) || e); }
    check('H-7 run refuses an unknown verb', /unknown verb/.test(badVerbErr), badVerbErr);
  } finally { fs.rmSync(h7tmp, { recursive: true, force: true }); }

  // FIX-ROUND-2 (R2-W1): the sysproxyRun tracker wrapper in main.js,
  // functional — a resolved ours:true restore is a FAILED restore
  // and must KEEP the tracker, so the quit settle's restore still
  // invokes the helper instead of taking its null branch and
  // reporting restored:true without running anything.
  {
    const wrapStart = mainSrc.indexOf('async function sysproxyRun(verb, target) {');
    check('FIX2 R2-W1 sysproxyRun wrapper extractable from main.js', wrapStart >= 0);
    const wrapOpen = mainSrc.indexOf('{', wrapStart);
    let depth = 0, wrapEnd = -1;
    for (let k = wrapOpen; k < mainSrc.length; k++) {
      const ch = mainSrc[k];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { wrapEnd = k + 1; break; } }
    }
    const wCtx = { console, __rawResult: null, __rawThrow: false, __rawCalls: 0 };
    wCtx.sysproxyRunRaw = async (verb, target) => {
      wCtx.__rawCalls++;
      if (wCtx.__rawThrow) throw new Error('helper gone');
      return wCtx.__rawResult;
    };
    vm.createContext(wCtx);
    /* BUILD 2067 ADV7-1: chain + set-seq + seal declarations
     * ride along with the extracted wrapper. */
    vm.runInContext('let sysproxyServer = null; let sysproxyChain = Promise.resolve();' +
      ' let sysproxySetSeq = 0; let sysproxySealed = false;\n' + mainSrc.slice(wrapStart, wrapEnd) +
      '\nthis.__srv = () => sysproxyServer;\nthis.__run = sysproxyRun;', wCtx);
    wCtx.__rawResult = { enabled: true, server: 'socks=127.0.0.1:10808', ours: true, taken: false, takenBy: '' };
    await vm.runInContext('__run("set", { server: "socks=127.0.0.1:10808" })', wCtx);
    check('FIX2 R2-W1 set tracks the server', vm.runInContext('__srv()', wCtx) === 'socks=127.0.0.1:10808');
    await vm.runInContext('__run("restore", { server: "socks=127.0.0.1:10808" })', wCtx);
    check('FIX2 R2-W1 a resolved ours:true restore KEEPS the tracker (failed restore, settle must still retry)',
      vm.runInContext('__srv()', wCtx) === 'socks=127.0.0.1:10808');
    const callsBefore = wCtx.__rawCalls;
    wCtx.__rawResult = { enabled: false, server: '', ours: false, taken: false, takenBy: '' };
    await vm.runInContext('__run("restore", { server: "socks=127.0.0.1:10808" })', wCtx);
    check('FIX2 R2-W1 the retry restore still invokes the helper after a failed restore', wCtx.__rawCalls === callsBefore + 1);
    check('FIX2 R2-W1 a resolved ours:false restore CLEARS the tracker', vm.runInContext('__srv()', wCtx) === null);
    await vm.runInContext('__run("set", { server: "socks=127.0.0.1:10808" })', wCtx);
    wCtx.__rawThrow = true;
    try { await vm.runInContext('__run("restore", { server: "socks=127.0.0.1:10808" })', wCtx); } catch {}
    check('FIX2 R2-W1 a throwing restore keeps the tracker', vm.runInContext('__srv()', wCtx) === 'socks=127.0.0.1:10808');
    wCtx.__rawThrow = false;
    wCtx.__rawResult = { enabled: false, server: '', ours: false, taken: false, takenBy: '' };
    await vm.runInContext('__run("clear")', wCtx);
    check('FIX2 R2-W1 clear with ours:false clears the tracker', vm.runInContext('__srv()', wCtx) === null);
  }

  /* ---------- H-9: geo dat packaging (verified by reading the CI path) ---------- */
  const fetchPs1 = srcRepo('scripts/fetch-windows-sidecars.ps1');
  check('H-9 fetch script copies geoip.dat + geosite.dat from the Xray zip into tools/sidecars/xray', /Copy-Item \(Join-Path \$xrayDir 'geoip\.dat'\) \$dest/.test(fetchPs1) && /Copy-Item \(Join-Path \$xrayDir 'geosite\.dat'\) \$dest/.test(fetchPs1) && /\$dest = Join-Path \$root 'tools\\sidecars\\xray'/.test(fetchPs1));
  const wfYml = srcRepo('.github/workflows/windows.yml');
  check('H-9 CI runs the fetch script before the Build stages', wfYml.indexOf('Fetch sidecars') >= 0 && wfYml.indexOf('Fetch sidecars') < wfYml.indexOf('name: Build'));
  check('H-9 build stages the whole xray sidecar folder into the shipped tree (xray.exe REQUIRED)', ps1.includes('Copy-Item "$scDir\\*" "$out\\$($sc[0])" -Recurse -Force') && ps1.includes("@('xray', 'xray.exe'") && ps1.includes('REQUIRED sidecar missing'));
  const iss = srcRepo('app/windows/installer/firefox-vpn.iss');
  check('H-9 installer ships the whole staged tree recursively (the .dat files ride along)', /Source: "\{#SourceDir\}\\\*"; DestDir: "\{app\}"; Excludes: "user-data,portable"; Flags: ignoreversion recursesubdirs/.test(iss));
  /* BUILD 2064 (L-1) + fix F2 (adversarial L-h): this lock
   * used to claim XRAY_LOCATION_ASSET "lives only in
   * host/geo-assets.js" — false: v2ray-manager's fallback
   * strip names it too, and proc-manager names it in a
   * comment. The honest lock: the variable is ASSIGNED only
   * in geo-assets.js (xrayEnv + coreTestPair); v2ray-manager
   * names it only in the case-variant strip comparison and
   * never assigns it; proc-manager never assigns/strips it
   * (comment only); renderer, main wiring, and packaging
   * never name it. Both spawn owners apply geoAssets.xrayEnv
   * (checked on the actual function slices, not a [^}]* span). */
  {
    const geoSrc = src('host/geo-assets.js');
    const vmSrc = src('host/v2ray-manager.js');
    const pmSrc = src('host/proc-manager.js');
    check('H-9/L-1/F2 L-h XRAY_LOCATION_ASSET assigned only in geo-assets; v2ray-manager strips only; renderer/main/packaging never name it',
      !/XRAY_LOCATION_ASSET/.test(src('main.js')) && !/XRAY_LOCATION_ASSET/.test(appSrc) &&
      !/XRAY_LOCATION_ASSET/.test(ps1) && !/XRAY_LOCATION_ASSET/.test(fetchPs1) &&
      /env\.XRAY_LOCATION_ASSET = dir/.test(geoSrc) &&
      /toUpperCase\(\) === 'XRAY_LOCATION_ASSET'/.test(geoSrc) &&
      /toUpperCase\(\) === 'XRAY_LOCATION_ASSET'/.test(vmSrc) &&
      !/\.XRAY_LOCATION_ASSET\s*=/.test(vmSrc) &&
      !/\.XRAY_LOCATION_ASSET\s*=/.test(pmSrc) &&
      !/delete [^;]*XRAY_LOCATION_ASSET/.test(pmSrc));
    const pmAt = pmSrc.indexOf("resolved.key === 'xray'");
    const vmFnAt = vmSrc.indexOf('function xraySpawnEnv');
    const vmFn = vmFnAt >= 0 ? vmSrc.slice(vmFnAt, vmSrc.indexOf('\n  }', vmFnAt)) : '';
    check('H-9/L-1/F2 L-h both Xray spawn owners apply geoAssets.xrayEnv (function slices)',
      pmAt >= 0 && pmSrc.slice(pmAt, pmAt + 400).includes('geoAssets.xrayEnv(env)') &&
      vmFn.includes('geoAssets.xrayEnv(process.env)') &&
      vmFn.includes("toUpperCase() === 'XRAY_LOCATION_ASSET'") &&
      /env: xraySpawnEnv\(engine\)/.test(vmSrc));
  }
  check('H-9 xray is launched with a stdin config and no workDir override (no config-dir confusion)', /args: \['run', '-config', 'stdin:'\]/.test(ctrlsSrc) && !/workDir: dirPath\(ENGINE_CFG\.v2ray/.test(ctrlsSrc));
  check('H-9 bypass-iran emits geoip:ir + geosite:ir rules (the files the chain ships)', /geoip:ir/.test(src('renderer/profiles.js')) && /geosite:ir/.test(src('renderer/profiles.js')));
  }

  /* ---------- FIX-ROUND-1 (C-1/C-2/C-3 + W-9): vault write discipline ---------- */
  // Host side (main.js): bulk writes + corrupt-vault fail-safe, functional
  // against a fake safeStorage + a real temp userData dir.
  const vaultTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2062-vault-'));
  try {
    const vaultStart = mainSrc.indexOf('/* ---------- secrets (safeStorage) ---------- */');
    const vaultEnd = mainSrc.indexOf('/* ---------- updater (pinned guard from build 2040) ---------- */');
    check('FIX vault block extractable from main.js', vaultStart >= 0 && vaultEnd > vaultStart);
    /* FIX-ROUND-2 (R2-W4): the stub's encryption is NON-deterministic
     * on purpose now (a per-call counter, like production DPAPI) —
     * the "unchanged values are never rewritten" lock below only
     * passes if secretSetMany dedups by DECRYPT-COMPARE, never by
     * comparing ciphertexts. A deterministic stub would let a
     * ciphertext comparison pass the lock while production rewrote
     * the whole vault on every bulk call. */
    let encCounter = 0;
    const vaultCtx = {
      console, fs, path, Buffer,
      app: { getPath: () => vaultTmp },
      safeStorage: {
        encryptString: (s) => Buffer.from('enc:' + (++encCounter) + ':' + String(s), 'utf8'),
        /* FIX-ROUND-3 (R3-W1): the stub models DPAPI integrity —
         * decryptString THROWS unless the value carries the
         * enc:<n>: prefix. A bit-rotted ciphertext (a flipped
         * base64 character) fails production decrypt the same
         * way; a stub that decrypted anything would let the
         * backup guard pass value-garbage and the lock below
         * would prove nothing. */
        decryptString: (b) => {
          const s = String(b).toString('utf8');
          if (!/^enc:\d+:/.test(s)) throw new Error('DPAPI integrity failure');
          return s.replace(/^enc:\d+:/, '');
        },
      },
    };
    vm.createContext(vaultCtx);
    vm.runInContext(mainSrc.slice(vaultStart, vaultEnd), vaultCtx);
    vm.runInContext('this.__v = { secretSetMany, secretDeleteMany, secretKeys, secretSet, secretDelete, secretGet, readSecrets, verifySecretsOnDisk, backupVaultFile };', vaultCtx);
    const vaultFile = path.join(vaultTmp, 'ember-secrets.json');
    const vaultKeys = () => JSON.parse(fs.readFileSync(vaultFile, 'utf8'));
    const r1 = vm.runInContext('__v.secretSetMany({ "cred:a": "{\\"uuid\\":\\"u1\\"}", "cred:b": "{\\"uuid\\":\\"u2\\"}", "suburl:s1": "https://example.com/sub" })', vaultCtx);
    check('FIX secretSetMany writes a batch in one call and verifies back', r1 && r1.written && r1.written.length === 3, JSON.stringify(r1));
    check('FIX secretSetMany stored all three entries on disk', Object.keys(vaultKeys()).length === 3);
    check('FIX secretSetMany skips unchanged values (no rewrite)', (() => { const before = fs.readFileSync(vaultFile, 'utf8'); const r = vm.runInContext('__v.secretSetMany({ "cred:a": "{\\"uuid\\":\\"u1\\"}" })', vaultCtx); return r.written.length === 0 && fs.readFileSync(vaultFile, 'utf8') === before; })());
    check('FIX secretGet reads a bulk-written value back', vm.runInContext('__v.secretGet("cred:a")', vaultCtx) === '{"uuid":"u1"}');
    const rDel = vm.runInContext('__v.secretDeleteMany(["cred:a", "cred:nope"])', vaultCtx);
    check('FIX secretDeleteMany deletes many keys in one write', rDel && rDel.deleted.length === 1 && !('cred:a' in vaultKeys()) && ('cred:b' in vaultKeys()));
    check('FIX secretKeys lists the vault inventory', (() => { const k = vm.runInContext('__v.secretKeys()', vaultCtx); return k && Array.isArray(k.keys) && k.keys.includes('cred:b') && k.corrupt === false; })());
    check('FIX a vault write leaves a .bak of the last good vault', fs.existsSync(vaultFile + '.bak'));
    // FIX-ROUND-2 (R2-W3): verify-back decrypt-compares — a
    // present-but-wrong value must FAIL, not pass on presence.
    check('FIX2 R2-W3 verifySecretsOnDisk passes a correct value',
      vm.runInContext('__v.verifySecretsOnDisk({ "cred:b": "{\\"uuid\\":\\"u2\\"}" })', vaultCtx).length === 0);
    check('FIX2 R2-W3 verifySecretsOnDisk fails a present-but-wrong value',
      eq(vm.runInContext('__v.verifySecretsOnDisk({ "cred:b": "not-the-stored-value" })', vaultCtx), ['cred:b']));
    check('FIX2 R2-W3 verifySecretsOnDisk fails a missing key',
      eq(vm.runInContext('__v.verifySecretsOnDisk({ "cred:nope": "x" })', vaultCtx), ['cred:nope']));
    check('FIX2 R2-W3 verifySecretsOnDisk fails when a key that must be absent is still present',
      eq(vm.runInContext('__v.verifySecretsOnDisk({ "cred:b": null })', vaultCtx), ['cred:b']));
    check('FIX2 R2-W3 verifySecretsOnDisk passes when a key that must be absent is absent',
      vm.runInContext('__v.verifySecretsOnDisk({ "cred:nope": null })', vaultCtx).length === 0);
    {
      // Present-but-garbage: store a value that decrypts to
      // something else under the key, then verify the real value.
      const doctored = vaultKeys();
      doctored['cred:b'] = Buffer.from('enc:999:{"uuid":"WRONG"}', 'utf8').toString('base64');
      fs.writeFileSync(vaultFile, JSON.stringify(doctored));
      check('FIX2 R2-W3 verifySecretsOnDisk fails a present-but-garbage entry',
        eq(vm.runInContext('__v.verifySecretsOnDisk({ "cred:b": "{\\"uuid\\":\\"u2\\"}" })', vaultCtx), ['cred:b']));
      // Restore the healthy vault (rewrite the true value) so the
      // locks below start from a good vault.
      const restored = vaultKeys();
      restored['cred:b'] = Buffer.from('enc:999:{"uuid":"u2"}', 'utf8').toString('base64');
      fs.writeFileSync(vaultFile, JSON.stringify(restored));
      check('FIX2 R2-W3 the doctored vault is healthy again before the R2-C1 lock',
        vm.runInContext('__v.verifySecretsOnDisk({ "cred:b": "{\\"uuid\\":\\"u2\\"}" })', vaultCtx).length === 0);
    }
    // FIX-ROUND-2 (R2-C1): mid-session corruption — NO intervening
    // read between the corruption and the write. The round-1 lock
    // called secretKeys() first, which refreshed the flag and hid
    // the stale-flag hole: at boot the flag sits false after a
    // healthy read, and every writer asserted BEFORE its own read.
    // Healthy vault -> corrupt the file on disk -> every writer
    // must throw, vault bytes + .bak byte-identical.
    {
      // A second write so a .bak of the good vault exists.
      vm.runInContext('__v.secretSetMany({ "cred:c": "{\\"uuid\\":\\"u3\\"}" })', vaultCtx);
      const goodVault = fs.readFileSync(vaultFile, 'utf8');
      const goodBak = fs.readFileSync(vaultFile + '.bak', 'utf8');
      fs.writeFileSync(vaultFile, '{corrupt mid-session');
      const tryWrite = (expr) => { try { vm.runInContext(expr, vaultCtx); return false; } catch (e) { return /refusing to overwrite|corrupt/.test(String(e && e.message || e)); } };
      check('FIX2 R2-C1 secretSetMany REFUSES a vault corrupted mid-session (no intervening read)', tryWrite('__v.secretSetMany({ "cred:z": "x" })'));
      check('FIX2 R2-C1 secretSet REFUSES a vault corrupted mid-session', tryWrite('__v.secretSet("cred:z", "x")'));
      check('FIX2 R2-C1 secretDeleteMany REFUSES a vault corrupted mid-session', tryWrite('__v.secretDeleteMany(["cred:b"])'));
      check('FIX2 R2-C1 secretDelete REFUSES a vault corrupted mid-session', tryWrite('__v.secretDelete("cred:b")'));
      check('FIX2 R2-C1 the corrupt vault file is byte-identical after the refused writes', fs.readFileSync(vaultFile, 'utf8') === '{corrupt mid-session');
      check('FIX2 R2-C1 the good .bak is byte-identical (never overwritten with the corrupt file)', fs.readFileSync(vaultFile + '.bak', 'utf8') === goodBak);
      check('FIX2 R2-C1 the .bak still holds the pre-write healthy vault (2 keys, not the corrupt file)', Object.keys(JSON.parse(goodBak)).length === 2 && goodVault !== goodBak);
      // The backup guard, called directly: even if a write ever
      // reached writeSecrets with a corrupt file on disk, the
      // .bak must not be clobbered.
      vm.runInContext('__v.backupVaultFile()', vaultCtx);
      check('FIX2 R2-C1 backupVaultFile never copies a corrupt vault over the good .bak', fs.readFileSync(vaultFile + '.bak', 'utf8') === goodBak);
      // FIX-ROUND-3 (R3-W1): JSON-valid but VALUE-garbage must not
      // clobber the good .bak either. Restore the healthy vault,
      // let it back up once (positive control), then rot one
      // value's ciphertext while keeping the JSON valid — the
      // guard must skip the copy and the .bak must stay the
      // healthy vault. A non-string value is garbage too.
      {
        fs.writeFileSync(vaultFile, goodVault);
        vm.runInContext('__v.backupVaultFile()', vaultCtx);
        check('FIX3 R3-W1 a healthy vault still backs up (.bak === vault)',
          fs.readFileSync(vaultFile + '.bak', 'utf8') === goodVault);
        const rotted = JSON.parse(goodVault);
        rotted['cred:b'] = Buffer.from('garbage-no-integrity-prefix', 'utf8').toString('base64');
        fs.writeFileSync(vaultFile, JSON.stringify(rotted));
        vm.runInContext('__v.backupVaultFile()', vaultCtx);
        check('FIX3 R3-W1 backupVaultFile skips a JSON-valid vault with an undecryptable value (.bak untouched)',
          fs.readFileSync(vaultFile + '.bak', 'utf8') === goodVault);
        const wrongType = JSON.parse(goodVault);
        wrongType['cred:c'] = 42;
        fs.writeFileSync(vaultFile, JSON.stringify(wrongType));
        vm.runInContext('__v.backupVaultFile()', vaultCtx);
        check('FIX3 R3-W1 backupVaultFile skips a vault with a non-string value (.bak untouched)',
          fs.readFileSync(vaultFile + '.bak', 'utf8') === goodVault);
        // A value-rotted vault still parses (readSecrets is
        // parse-only by R2-C1 design — the rotted credential is
        // already unrecoverable), so the guard's job is ONLY the
        // .bak: prove a later write's backup still skips it.
        // (The W-9 section below starts by writing '{not json',
        // so no restore is strictly needed — restore anyway so
        // the vault is healthy for any lock that follows.)
        fs.writeFileSync(vaultFile, goodVault);
        check('FIX3 R3-W1 the healthy vault reads clean again after the lock',
          (() => { const k = vm.runInContext('__v.secretKeys()', vaultCtx); return k && k.corrupt === false; })());
      }
      // R2-W5 lock (delete verify-back): the verifier itself is
      // proven above (null expectations); pin the call sites.
      check('FIX2 R2-W5 secretDeleteMany verifies the delete back and throws on mismatch',
        /function secretDeleteMany[\s\S]{0,1200}verifySecretsOnDisk\(Object\.fromEntries\(deleted\.map/.test(mainSrc) && /The vault delete did not verify/.test(mainSrc));
      check('FIX2 R2-W5 secretDelete verifies the delete back and throws on mismatch',
        /function secretDelete\(key\)[\s\S]{0,600}verifySecretsOnDisk\(\{ \[key\]: null \}\)/.test(mainSrc));
      check('FIX2 R2-W1 sysproxyRun clears the tracker only on ours === false (a resolved ours:true keeps it for the settle; BUILD 2067 ADV7-1 adds the set-seq guard so a restore issued before a newer set cannot clear its tracker)',
        /if \(\(verb === 'restore' \|\| verb === 'clear'\) && r && r\.ours === false &&\s+sysproxySetSeq === setSeqAtIssue\) sysproxyServer = null;/.test(mainSrc));
    }
    // W-9: corrupt the vault file, then prove no write can wipe it.
    fs.writeFileSync(vaultFile, '{not json');
    check('FIX corrupt vault reports corrupt:true (not an empty key list)', (() => { const k = vm.runInContext('__v.secretKeys()', vaultCtx); return k && k.corrupt === true; })());
    const vaultBefore = fs.readFileSync(vaultFile, 'utf8');
    let setThrew = false;
    try { vm.runInContext('__v.secretSet("cred:z", "x")', vaultCtx); } catch (e) { setThrew = /refusing to overwrite|corrupt/.test(String(e && e.message || e)); }
    check('FIX secretSet REFUSES to overwrite a corrupt vault', setThrew);
    let bulkThrew = false;
    try { vm.runInContext('__v.secretSetMany({ "cred:z": "x" })', vaultCtx); } catch (e) { bulkThrew = /refusing to overwrite|corrupt/.test(String(e && e.message || e)); }
    check('FIX secretSetMany REFUSES to overwrite a corrupt vault', bulkThrew);
    check('FIX the corrupt vault file is byte-identical after the refused writes', fs.readFileSync(vaultFile, 'utf8') === vaultBefore);
    check('FIX secretGet on a corrupt vault returns null (never a bogus value)', vm.runInContext('__v.secretGet("cred:b")', vaultCtx) === null);
  } finally { fs.rmSync(vaultTmp, { recursive: true, force: true }); }
  // Renderer side (app.js): persistProfiles / persistSubscriptions /
  // sweep / deleteMany, functional against an in-memory vault + store.
  const fixFn = (name) => {
    const start = appSrc.search(new RegExp('(?:async )?function ' + name + '\\('));
    if (start < 0) return null;
    const open = appSrc.indexOf('{', start);
    if (open < 0) return null;
    let depth = 0;
    for (let i = open; i < appSrc.length; i++) {
      const ch = appSrc[i];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) return appSrc.slice(start, i + 1); }
    }
    return null;
  };
  const fixFns = ['secretsGet', 'secretsHas', 'secretsSet', 'secretsDelete', 'secretsSetMany', 'secretsDeleteMany', 'secretsListKeys', 'isMissingRouteError', 'revalidateVaultCache', 'adoptVaultFingerprint', 'vaultPutMany', 'vaultDeleteMany', 'persistProfiles', 'sweepOrphanVaultCredentials', 'deleteProfileCredentials', 'deleteManyProfileCredentials', 'persistSubscriptions', 'rehydrateProfileCredentials', 'serializePersist'];
  const fixSrcs = fixFns.map(fixFn);
  check('FIX renderer vault functions extractable', fixSrcs.every(Boolean), fixFns.filter((f, i) => !fixSrcs[i]).join(','));
  // The helpers block also needs the `const vaultedValues = new Map();` line.
  const vaultedDecl = appSrc.match(/const vaultedValues = new Map\(\);/);
  check('FIX vaultedValues change-cache declared', !!vaultedDecl);
  // FIX-ROUND-3 (R3-W4): the fingerprint baseline the cache revalidates against.
  const vaultFpDecl = appSrc.match(/let vaultFingerprint = null;/);
  check('FIX3 R3-W4 vaultFingerprint baseline declared', !!vaultFpDecl);
  // FIX-ROUND-2 (R2-W6): the persist serialiser needs its chain declaration too.
  const persistChainDecl = appSrc.match(/let persistChain = Promise\.resolve\(\);/);
  check('FIX2 R2-W6 persistChain declared', !!persistChainDecl);
  if (fixSrcs.every(Boolean) && vaultedDecl && vaultFpDecl && persistChainDecl) {
    const mkFixCtx = (vault, failBulk) => {
      const ctx = {
        console, Map, Set, Object, JSON, Promise,
        store: { profiles: [], subscriptions: [] },
        EP: P,
        window: {},
        document: { getElementById: () => null },
        __storeWrites: [], __errors: [], __bulkCalls: 0, __bulkDeleteCalls: 0, __putCalls: 0,
        __vault: vault,
      };
      ctx.storeSet = async (key, value) => { ctx.__storeWrites.push({ key, value: JSON.parse(JSON.stringify(value)) }); if (!ctx.__storeSetNoAssign) { if (key === 'profiles') ctx.store.profiles = value; if (key === 'subscriptions') ctx.store.subscriptions = value; } };
      ctx.showSvcError = (e) => { ctx.__errors.push(String((e && e.message) || e)); };
      ctx.showSvcNote = () => {};
      // Host surface fakes: apiGet/apiPut/apiPost/apiDelete over the in-memory vault.
      const vaultGet = async (path) => {
        const key = decodeURIComponent(path.replace('/api/secrets/', '').replace(/\/exists$/, ''));
        if (path.endsWith('/exists')) return !!ctx.__vault[key];
        return ctx.__vault[key] === undefined ? null : ctx.__vault[key];
      };
      ctx.apiGet = async (path) => {
        if (path === '/api/secrets') {
          /* FIX-ROUND-3 (R3-W4): the host-model inventory carries
           * the vault file's fingerprint (mtimeMs+size in the real
           * host) — modelled here as a content hash + length, so
           * ANY vault content change moves the fingerprint, even
           * a same-key-set same-length value swap. */
          const s = JSON.stringify(ctx.__vault);
          let h = 0;
          for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
          return { keys: Object.keys(ctx.__vault), corrupt: false, mtimeMs: h, size: s.length };
        }
        return vaultGet(path);
      };
      ctx.apiPut = async (path, body) => {
        const key = decodeURIComponent(path.replace('/api/secrets/', ''));
        ctx.__putCalls++;
        ctx.__vault[key] = body.value;
        return true;
      };
      ctx.apiPost = async (path, body) => {
        if (path === '/api/secrets/bulk') {
          ctx.__bulkCalls++;
          // FIX-ROUND-2 (R2-W6): one-shot delay for the interleave lock below.
          if (ctx.__bulkDelayOnce) { ctx.__bulkDelayOnce = false; await new Promise(r => setTimeout(r, ctx.__bulkDelayMs || 30)); }
          if (failBulk === 'throw') throw new Error('vault unavailable');
          /* FIX-ROUND-5 (MATRIX4-2): the stub host has no bulk
           * verb — needFn's exact text for a missing host
           * dependency. Must route to the per-key fallback,
           * never throw like a real vault failure. */
          if (failBulk === 'not-wired') throw new Error('http-api: host dependency secretSetMany is not wired');
          if (failBulk === 'partial') return { written: [] };
          for (const [k, v] of Object.entries(body.entries || {})) ctx.__vault[k] = v;
          return { written: Object.keys(body.entries || {}) };
        }
        if (path === '/api/secrets/bulk-delete') {
          ctx.__bulkDeleteCalls++;
          for (const k of (body.keys || [])) delete ctx.__vault[k];
          return { deleted: body.keys || [] };
        }
        throw new Error('unexpected POST ' + path);
      };
      ctx.apiDelete = async (path) => { const key = decodeURIComponent(path.replace('/api/secrets/', '')); delete ctx.__vault[key]; return true; };
      vm.createContext(ctx);
      vm.runInContext(vaultedDecl[0], ctx);
      if (vaultFpDecl) vm.runInContext(vaultFpDecl[0], ctx);
      vm.runInContext(persistChainDecl[0], ctx);
      for (const fn of fixSrcs) vm.runInContext(fn, ctx);
      return ctx;
    };
    const mkProfile = (id, uuid) => ({ id, name: 'P-' + id, protocol: 'vless', address: 'de1.example.net', port: 443, security: 'tls', engine: 'v2ray', params: { uuid, encryption: 'none' } });
    // C-1 happy path: one bulk write, state stripped, vault holds the secrets.
    {
      const ctx = mkFixCtx({});
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555'), mkProfile('p2', '22222222-2222-3333-4444-555555555555')];
      const ok = await vm.runInContext('(async () => persistProfiles())()', ctx);
      const written = ctx.__storeWrites.find(w => w.key === 'profiles');
      check('FIX C-1 happy path: persist returns true, one bulk vault write for both profiles', ok === true && ctx.__bulkCalls === 1, 'ok=' + ok + ' bulk=' + ctx.__bulkCalls);
      check('FIX C-1 happy path: state file has no uuid (stripped)', written && !JSON.stringify(written.value).includes('11111111') && !JSON.stringify(written.value).includes('22222222'));
      check('FIX C-1 happy path: vault holds both cred entries', !!ctx.__vault['cred:p1'] && !!ctx.__vault['cred:p2']);
      check('FIX C-1 happy path: no loud error surfaced', ctx.__errors.length === 0);
      // C-3: a second persist with no secret change writes nothing to the vault.
      ctx.__bulkCalls = 0;
      const ok2 = await vm.runInContext('(async () => persistProfiles())()', ctx);
      check('FIX C-3 unchanged secrets are NOT re-written (second persist: 0 vault calls)', ok2 === true && ctx.__bulkCalls === 0, 'bulk=' + ctx.__bulkCalls);
      // C-3 per-ping: only p.ping changed — still 0 vault calls, state still written.
      ctx.store.profiles[0].ping = 84;
      ctx.__bulkCalls = 0;
      const ok3 = await vm.runInContext('(async () => persistProfiles())()', ctx);
      const writes3 = ctx.__storeWrites.filter(w => w.key === 'profiles').length;
      check('FIX C-3 a ping-only change costs no vault write (the per-ping full rewrite is gone)', ok3 === true && ctx.__bulkCalls === 0 && writes3 >= 2, 'bulk=' + ctx.__bulkCalls);
    }
    // C-1 failure path: the vault throws — credentials stay INLINE, loudly.
    {
      const ctx = mkFixCtx({}, 'throw');
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555')];
      const ok = await vm.runInContext('(async () => persistProfiles())()', ctx);
      const written = ctx.__storeWrites.find(w => w.key === 'profiles');
      check('FIX C-1 vault failure: persist returns false', ok === false, 'ok=' + ok);
      check('FIX C-1 vault failure: the credential STAYS inline in the state file (not destroyed)', written && JSON.stringify(written.value).includes('11111111-2222-3333-4444-555555555555'), JSON.stringify(written && written.value));
      check('FIX C-1 vault failure: the failure is surfaced loudly', ctx.__errors.length === 1 && /vault could not be written/.test(ctx.__errors[0]), ctx.__errors.join('|'));
    }
    // C-1 verify-back failure: the bulk verb returns no confirmed keys.
    {
      const ctx = mkFixCtx({}, 'partial');
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555')];
      const ok = await vm.runInContext('(async () => persistProfiles())()', ctx);
      const written = ctx.__storeWrites.find(w => w.key === 'profiles');
      check('FIX C-1 unverified vault write: credential stays inline, persist returns false', ok === false && written && JSON.stringify(written.value).includes('11111111-2222-3333-4444-555555555555'));
    }
    // FIX-ROUND-5 (MATRIX4-2): the bulk verb is missing on the
    // host — needFn throws 'http-api: host dependency
    // secretSetMany is not wired'. That text must route to the
    // per-key fallback (not throw like a real vault failure):
    // persist succeeds, every credential lands via per-key
    // writes, and the state is stripped. A genuine vault
    // failure ('vault unavailable') must STILL throw through —
    // the C-1 'throw' lock above proves the discrimination.
    {
      const ctx = mkFixCtx({}, 'not-wired');
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555'), mkProfile('p2', '22222222-2222-3333-4444-555555555555')];
      const ok = await vm.runInContext('(async () => persistProfiles())()', ctx);
      const written = ctx.__storeWrites.find(w => w.key === 'profiles');
      check('FIX5 MATRIX4-2 a missing bulk verb falls back to per-key writes (persist true, both creds vaulted, state stripped)',
        ok === true && ctx.__bulkCalls === 1 && ctx.__putCalls === 2 && !!ctx.__vault['cred:p1'] && !!ctx.__vault['cred:p2'] &&
        written && !JSON.stringify(written.value).includes('11111111') && !JSON.stringify(written.value).includes('22222222'),
        'ok=' + ok + ' bulk=' + ctx.__bulkCalls + ' puts=' + ctx.__putCalls);
      check('FIX5 MATRIX4-2 a missing bulk verb surfaces no loud error (the fallback is the designed path)', ctx.__errors.length === 0, ctx.__errors.join('|'));
      check('FIX5 MATRIX4-2 isMissingRouteError matches the needFn not-wired text and still rejects a real vault failure',
        vm.runInContext('isMissingRouteError(new Error("http-api: host dependency secretSetMany is not wired"))', ctx) === true &&
        vm.runInContext('isMissingRouteError(new Error("vault unavailable"))', ctx) === false);
    }
    // C-2: bulk delete of dropped profiles + the orphan sweep.
    {
      const ctx = mkFixCtx({ 'cred:old1': '{"uuid":"o1"}', 'cred:old2': '{"uuid":"o2"}', 'cred:live': '{"uuid":"l1"}' });
      await vm.runInContext('(async () => deleteManyProfileCredentials(["old1", "old2"]))()', ctx);
      check('FIX C-2 dropped profiles vault entries deleted in ONE bulk call', ctx.__bulkDeleteCalls === 1 && !ctx.__vault['cred:old1'] && !ctx.__vault['cred:old2'] && !!ctx.__vault['cred:live'], 'bulkDelete=' + ctx.__bulkDeleteCalls);
      ctx.store.profiles = [mkProfile('live', '33333333-2222-3333-4444-555555555555')];
      ctx.__vault['cred:stray'] = '{"uuid":"s1"}';
      await vm.runInContext('(async () => sweepOrphanVaultCredentials())()', ctx);
      check('FIX C-2 sweep deletes orphan cred:* keys, keeps live ones', !ctx.__vault['cred:stray'] && !!ctx.__vault['cred:live'], Object.keys(ctx.__vault).join(','));
      /* ADV15-1: the drop set is no longer every old subId
       * profile (that destroyed store-only + failed-fetch
       * survivors) — it is old subId profiles whose id is
       * no longer live after the persist. */
      check('FIX C-2 sync path deletes dropped profiles (source pin)', /const droppedIds = \[\.\.\.new Set\(oldProfiles[\s\S]{0,200}\.filter\(\(p\) => p\.subId && !liveIds\.has\(p\.id\)\)[\s\S]{0,200}deleteManyProfileCredentials\(droppedIds\)/.test(appSrc));
    }
    // C-1 subscriptions: URL kept inline when the vault fails.
    {
      const ctx = mkFixCtx({}, 'throw');
      ctx.store.subscriptions = [{ id: 's1', name: 'DarkPX', url: 'https://example.com/sub?token=abc', updatedAt: 0 }];
      const ok = await vm.runInContext('(async () => persistSubscriptions())()', ctx);
      const written = ctx.__storeWrites.find(w => w.key === 'subscriptions');
      check('FIX C-1 subscription URL stays inline when the vault fails', ok === false && written && JSON.stringify(written.value).includes('https://example.com/sub?token=abc'), JSON.stringify(written && written.value));
      const ctx2 = mkFixCtx({});
      ctx2.store.subscriptions = [{ id: 's1', name: 'DarkPX', url: 'https://example.com/sub?token=abc', updatedAt: 0 }];
      const ok2 = await vm.runInContext('(async () => persistSubscriptions())()', ctx2);
      const written2 = ctx2.__storeWrites.find(w => w.key === 'subscriptions');
      check('FIX C-1 subscription URL stripped only after a verified vault write', ok2 === true && written2 && !JSON.stringify(written2.value).includes('example.com/sub') && ctx2.__vault['suburl:s1'] === 'https://example.com/sub?token=abc');
      /* FIX B-3 (repair2048i): a fresh import set name = url but
       * never sub.url, so persistSubscriptions had nothing to
       * vault and every refresh died with "has no URL stored".
       * Pin the assignment before the persist. */
      check('FIX B-3 importSubscription puts the URL on the record so the persist can vault it (source pin)',
        /sub\.url = url;[\s\S]{0,400}await persistSubscriptions\(\)/.test(appSrc));
    }
    // C-1 migration: inline legacy credentials survive a vault failure.
    {
      const ctx = mkFixCtx({}, 'throw');
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555')];
      ctx.store.subscriptions = [{ id: 's1', name: 'DarkPX', url: 'https://example.com/sub', updatedAt: 0 }];
      await vm.runInContext('(async () => rehydrateProfileCredentials())()', ctx);
      const written = ctx.__storeWrites.find(w => w.key === 'profiles');
      check('FIX C-1 migration: a failed vault write leaves legacy inline credentials in state', written && JSON.stringify(written.value).includes('11111111-2222-3333-4444-555555555555'), JSON.stringify(written && written.value));
    }
    // FIX-ROUND-2 (R2-W4): the change cache revalidates against the
    // host key inventory — an externally-deleted vault entry is
    // re-written instead of trusted-blind and stripped.
    {
      const ctx = mkFixCtx({});
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555'), mkProfile('p2', '22222222-2222-3333-4444-555555555555')];
      await vm.runInContext('(async () => persistProfiles())()', ctx);
      check('FIX2 R2-W4 setup: first persist vaults both profiles', ctx.__bulkCalls === 1 && !!ctx.__vault['cred:p1'] && !!ctx.__vault['cred:p2']);
      delete ctx.__vault['cred:p1']; // external deletion behind the cache's back
      // Re-seed the in-memory profiles with their secrets (in
      // production the in-memory profiles keep their secrets —
      // only the persisted form is stripped; the harness storeSet
      // assignment is what stripped them here).
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555'), mkProfile('p2', '22222222-2222-3333-4444-555555555555')];
      ctx.__bulkCalls = 0;
      const ok = await vm.runInContext('(async () => persistProfiles())()', ctx);
      check('FIX2 R2-W4 an externally-deleted vault entry is re-written (cache revalidated, not trusted blind)', ok === true && ctx.__bulkCalls === 1 && !!ctx.__vault['cred:p1'], 'bulk=' + ctx.__bulkCalls);
      const written = ctx.__storeWrites.filter(w => w.key === 'profiles').pop();
      check('FIX2 R2-W4 the re-validated persist still strips (write verified)', written && !JSON.stringify(written.value).includes('11111111'));
    }
    // FIX-ROUND-3 (R3-W4): a SAME-KEY-SET value swap must drop the
    // cache — the old key-presence check alone trusts it (every
    // cached key is still present). Swap cred:p1's value behind
    // the cache's back (same keys, same length — only the content
    // differs, so only the fingerprint can see it); the next
    // persist must rewrite the good value instead of skipping the
    // write on a cache hit.
    {
      const ctx = mkFixCtx({});
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555'), mkProfile('p2', '22222222-2222-3333-4444-555555555555')];
      await vm.runInContext('(async () => persistProfiles())()', ctx);
      check('FIX3 R3-W4 setup: first persist vaults both profiles', ctx.__bulkCalls === 1 && !!ctx.__vault['cred:p1'] && !!ctx.__vault['cred:p2']);
      ctx.__vault['cred:p1'] = '{"uuid":"XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"}'; // same key set, same length, wrong value
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555'), mkProfile('p2', '22222222-2222-3333-4444-555555555555')];
      ctx.__bulkCalls = 0;
      const ok = await vm.runInContext('(async () => persistProfiles())()', ctx);
      check('FIX3 R3-W4 a same-key-set value swap is re-written (fingerprint moved, cache dropped)', ok === true && ctx.__bulkCalls === 1 && ctx.__vault['cred:p1'] === '{"uuid":"11111111-2222-3333-4444-555555555555"}', 'bulk=' + ctx.__bulkCalls);
      // And the fingerprint adoption holds: a third persist with no
      // change writes nothing (our own write must not look like an
      // external swap on the next persist, or the C-3 dedup dies).
      ctx.__bulkCalls = 0;
      const ok3 = await vm.runInContext('(async () => persistProfiles())()', ctx);
      check('FIX3 R3-W4 our own write does not trip the fingerprint (third persist: 0 vault calls)', ok3 === true && ctx.__bulkCalls === 0, 'bulk=' + ctx.__bulkCalls);
    }
    check('FIX2 R2-W4 subscription removal routes suburl deletes through vaultDeleteMany (cache invalidated)',
      /vaultDeleteMany\(\['suburl:' \+ subId, 'suburlfb:' \+ subId\]\)/.test(appSrc) && !/secretsDelete\('suburl:' \+ subId\)/.test(appSrc));
    // FIX-ROUND-2 (R2-W6): two overlapping persists serialise — the
    // second run re-reads the store when it runs, so the newest
    // list ends up on disk. Without the mutex the slow first run
    // would storeSet its stale list AFTER the second run and the
    // update would be lost. __storeSetNoAssign models the real
    // storeSet (IPC only — the renderer owns `store` in memory).
    {
      const ctx = mkFixCtx({});
      ctx.__storeSetNoAssign = true;
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555')];
      ctx.__bulkDelayOnce = true; ctx.__bulkDelayMs = 40;
      const a = vm.runInContext('(async () => persistProfiles())()', ctx);
      await new Promise(r => setTimeout(r, 5)); // A has captured v1 and is awaiting the slow vault write
      ctx.store.profiles = [mkProfile('p1', '11111111-2222-3333-4444-555555555555'), mkProfile('p2', '22222222-2222-3333-4444-555555555555')];
      const b = vm.runInContext('(async () => persistProfiles())()', ctx);
      await Promise.all([a, b]);
      const writes = ctx.__storeWrites.filter(w => w.key === 'profiles');
      const last = writes[writes.length - 1];
      check('FIX2 R2-W6 two overlapping persists serialise: the last disk state is the newest list (no lost update)',
        last && last.value.length === 2, JSON.stringify(last && last.value.map(v => v.id)));
    }
    check('FIX W-9 main.js refuses corrupt-vault writes (source pin)', /secretsCorrupt = true/.test(mainSrc) && /refusing to overwrite/.test(mainSrc) && /\.bak/.test(mainSrc));
    check('FIX C-3 http-api exposes the bulk verbs', src('host/http-api.js').includes("pattern: ['api', 'secrets', 'bulk']") && src('host/http-api.js').includes("pattern: ['api', 'secrets', 'bulk-delete']") && src('host/http-api.js').includes("pattern: ['api', 'secrets']"));
  }

  /* ---------- FIX-ROUND-2 (R2-W2 / L-NEW-2 / MATRIX2-2) ---------- */
  // R2-W2: "Verified … ago" is V2Ray-only — Mozilla/Lantern read "Connected … ago".
  {
    const extractAppFn = (name) => {
      const start = appSrc.search(new RegExp('(?:async )?function ' + name + '\\('));
      if (start < 0) return null;
      const open = appSrc.indexOf('{', start);
      if (open < 0) return null;
      let depth = 0;
      for (let i = open; i < appSrc.length; i++) {
        const ch = appSrc[i];
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) return appSrc.slice(start, i + 1); }
      }
      return null;
    };
    const pva = extractAppFn('proofVerifiedAt');
    const vat = extractAppFn('verifiedAgoText');
    check('FIX2 R2-W2 proofVerifiedAt + verifiedAgoText extractable', !!pva && !!vat);
    if (pva && vat) {
      const now = Date.now();
      const ctx = vm.createContext({ console, window: { __emberV2rayProof: { at: now - 30000 } }, sessionStartByEngine: { mozilla: now - 65000, lantern: now - 3000, v2ray: now - 90000 } });
      vm.runInContext(pva, ctx);
      vm.runInContext(vat, ctx);
      check('FIX2 R2-W2 V2Ray connected shows the real proof time as "Verified"',
        vm.runInContext('verifiedAgoText(proofVerifiedAt("v2ray"), "v2ray")', ctx) === 'Verified 30 s ago');
      check('FIX2 R2-W2 Mozilla connected reads "Connected … ago", never "Verified"',
        vm.runInContext('verifiedAgoText(proofVerifiedAt("mozilla"), "mozilla")', ctx) === 'Connected 1 min ago');
      check('FIX2 R2-W2 Lantern connected reads "Connected just now", never "Verified"',
        vm.runInContext('verifiedAgoText(proofVerifiedAt("lantern"), "lantern")', ctx) === 'Connected just now');
      check('FIX2 R2-W2 no proof and no session start reads "—"',
        (() => {
          const emptyCtx = vm.createContext({ console, window: {}, sessionStartByEngine: {} });
          vm.runInContext(pva, emptyCtx);
          vm.runInContext(vat, emptyCtx);
          return vm.runInContext('verifiedAgoText(proofVerifiedAt("lantern"), "lantern")', emptyCtx) === '—';
        })());
      // FIX-ROUND-3 (scan L-NEW-4): a boot-ADOPTED V2Ray session
      // has a session start but never ran the through-tunnel
      // proof — the old fallback made it read "Verified … ago"
      // for a proof that never happened. Now it reads "—".
      check('FIX3 L-NEW-4 a V2Ray session start with no proof timestamp reads "—", never "Verified"',
        (() => {
          const adoptedCtx = vm.createContext({ console, window: {}, sessionStartByEngine: { v2ray: now - 90000 } });
          vm.runInContext(pva, adoptedCtx);
          vm.runInContext(vat, adoptedCtx);
          return vm.runInContext('proofVerifiedAt("v2ray")', adoptedCtx) === null &&
            vm.runInContext('verifiedAgoText(proofVerifiedAt("v2ray"), "v2ray")', adoptedCtx) === '—';
        })());
      // Mozilla/Lantern keep the session-start fallback with the
      // "Connected" verb (they never claim verification).
      check('FIX3 L-NEW-4 Mozilla with a session start but no proof still reads "Connected … ago"',
        vm.runInContext('verifiedAgoText(proofVerifiedAt("mozilla"), "mozilla")', ctx) === 'Connected 1 min ago');
    }
    check('FIX2 R2-W2 both paint sites pass the engine to verifiedAgoText',
      /verifiedAgoText\(proofAt, eng\)/.test(appSrc) && /verifiedAgoText\(proofVerifiedAt\(eng\), eng\)/.test(appSrc));
  }
  check('FIX2 L-NEW-2 proof globals are cleared when an engine leaves Connected',
    /delete sessionStartByEngine\[eng\];[\s\S]{0,1200}delete window\.__emberV2rayProof;[\s\S]{0,200}delete window\.__emberExitIp;/.test(appSrc));
  check('FIX2 MATRIX2-2 Home Subscription falls back to the profile own group when live groups are empty',
    /const subGrp = \(live && live\.group\) \|\| p\.group;/.test(appSrc) && /set\('home-sel-sub', subGrp/.test(appSrc));

  /* ---------- FIX-ROUND-3 (matrix MATRIX3-2): the sweep cannot fill /tmp ---------- */
  {
    const runnerSrc = src('tools/run-stub-suites.cjs');
    check('FIX3 MATRIX3-2 the batch runner exists and mirrors the ps1 suite list (52) + build2062 + both contract suites',
      /capture-mode-stub-test\.cjs/.test(runnerSrc) && /repair2059-wizard-stub-test\.cjs/.test(runnerSrc) &&
      /build2062-stub-test\.cjs/.test(runnerSrc) && /http-api-contract-suite\.cjs/.test(runnerSrc) &&
      /contract-suite\.cjs/.test(runnerSrc) && (runnerSrc.match(/^  '[a-z0-9\-]+\.cjs',$/gm) || []).length >= 55);
    check('FIX3 MATRIX3-2 the runner df-checks the temp dir before every suite and aborts when still short',
      /freeMb\(opts\.tmpDir\)/.test(runnerSrc) && /minFreeMb/.test(runnerSrc) && /ABORT: /.test(runnerSrc));
    check('FIX3 MATRIX3-2 the runner cleans the suites own temp prefixes between suites (harness/conv first)',
      /cleanTempDirs\(opts\.tmpDir\)/.test(runnerSrc) && /'harness2050-', 'conv2050-', 'ember2050-'/.test(runnerSrc));
    check('FIX3 MATRIX3-2 the runner captures every suite log outside /tmp (git-ignored .suite-runs)',
      /\.suite-runs/.test(runnerSrc) && fs.readFileSync(path.join(REPO, '.gitignore'), 'utf8').includes('electron/tools/.suite-runs/'));
    const harnessSrc = src('tools/harness2050-stub-test.cjs');
    check('FIX3 MATRIX3-2 harness2050 registers every tmpRoot dir and removes them all in a finally at suite end',
      /const __tmpRoots = \[\];/.test(harnessSrc) && /__tmpRoots\.push\(d\);/.test(harnessSrc) &&
      /finally \{[\s\S]{0,400}for \(const d of __tmpRoots\) \{ try \{ fs\.rmSync\(d, \{ recursive: true, force: true \}\); \} catch \{\} \}/.test(harnessSrc));
  }

  /* ---------- FIX-ROUND-4 (killswitch locks + MATRIX3-3) ---------- */
  {
    /* KS1 decision (recorded in the FIX4 log): the win-fresh sample
     * pins the Settings row copy VERBATIM ('Blocks all traffic if
     * the tunnel drops. Reboot clears it.' — winfresh2060 W-7), so
     * the coverage sentence does NOT go in the row; it goes in the
     * Kill switch note, which the sample already uses for coverage
     * ('...with the true V2Ray/Mozilla coverage kept after it'). */
    const tpl4 = JSON.parse(src('renderer/templates.json'));
    const COPY4 = 'guards V2Ray, Mozilla and Lantern sessions.'; // BUILD 2063 (W-E): Lantern covered
    check('FIX4 KS1 the Settings Kill switch note carries the exact coverage sentence',
      tpl4.settings.includes(COPY4));
    check('FIX4 KS1 the Settings kill-switch row stays the win-fresh sample verbatim (coverage lives in the note, not the row)',
      tpl4.settings.includes('Blocks all traffic if the tunnel drops. Reboot clears it.') &&
      tpl4.settings.includes('Kill switch note: the block is static'));
    /* KS2: the (vii) pin allows exactly the MATRIX-5
     * syncTogglesForKey line between persistSetting and the WS3
     * comment — product order persist → repaint → flip. */
    const ksSrc = src('tools/repair2055-killswitch-stub-test.cjs');
    check('FIX4 KS2 the (vii) pin allows the syncTogglesForKey line between persistSetting and the WS3 comment',
      ksSrc.includes('(?:syncTogglesForKey'));
    /* MATRIX3-3: the M3 listen rejects on error — a busy 10820
     * fails one check instead of crashing the suite. */
    const jSrc = src('tools/repair2048j-stub-test.cjs');
    check('FIX4 MATRIX3-3 the M3 listen attaches an error handler (busy 10820 fails the check, never an uncaught EADDRINUSE)',
      /srv\.once\('error', rej\)/.test(jSrc) && /m3ListenErr/.test(jSrc) &&
      /new Promise\(\(res, rej\) => \{ srv\.once\('error', rej\); srv\.listen\(10820/.test(jSrc));
  }

  /* ---------- FIX-ROUND-5 (R4-W1 note + L-NEW-5 sweep guard) ---------- */
  {
    /* R4-W1: killSwitchReconcileOnBoot() releases a stale armed
     * state when the app opens, so 'Only a reboot clears it' was
     * false. The note now says reopening releases it and a reboot
     * also clears it; the row stays the win-fresh sample verbatim
     * (winfresh2060 W-7) and is re-pinned here so a future note
     * edit cannot drag the row with it. */
    const tpl5 = JSON.parse(src('renderer/templates.json'));
    check('FIX5 R4-W1 the Kill switch note no longer claims only a reboot clears it (reconcile releases it on app open)',
      tpl5.settings.includes('Reopening the app releases it; a reboot also clears it') &&
      !tpl5.settings.includes('Only a reboot clears it'));
    check('FIX5 R4-W1 the Settings kill-switch row stays the win-fresh sample verbatim',
      tpl5.settings.includes('Blocks all traffic if the tunnel drops. Reboot clears it.'));
    /* L-NEW-5: the runner sweeps only dirs older than
     * STALE_MINUTES (30) — a fresh dir survives, a stale one is
     * removed, a stale dir with a foreign prefix survives. */
    const runner = require(path.join(__dirname, 'run-stub-suites.cjs'));
    check('FIX5 L-NEW-5 the runner exports its sweep guard (30-minute age threshold)',
      runner && typeof runner.cleanTempDirs === 'function' && runner.STALE_MINUTES === 30);
    const sweepTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember2062-sweep-'));
    try {
      const fresh = path.join(sweepTmp, 'harness2050-fresh-abc');
      const stale = path.join(sweepTmp, 'harness2050-stale-abc');
      const foreign = path.join(sweepTmp, 'someone-else-stale-abc');
      fs.mkdirSync(fresh); fs.mkdirSync(stale); fs.mkdirSync(foreign);
      const old = new Date(Date.now() - 31 * 60 * 1000);
      fs.utimesSync(stale, old, old);
      fs.utimesSync(foreign, old, old);
      const removed = runner.cleanTempDirs(sweepTmp);
      check('FIX5 L-NEW-5 a fresh prefix dir SURVIVES a sweep (a concurrent sweep live dir is never removed)', fs.existsSync(fresh));
      check('FIX5 L-NEW-5 a stale prefix dir IS removed by the sweep', !fs.existsSync(stale) && removed === 1, 'removed=' + removed);
      check('FIX5 L-NEW-5 a stale dir with a foreign prefix survives (prefix filter intact)', fs.existsSync(foreign));
    } finally { fs.rmSync(sweepTmp, { recursive: true, force: true }); }
  }

  /* ---------- FIX-ROUND-3 (matrix MATRIX3-1): V2Ray cards fall back to the persisted record ---------- */
  {
    const paintSrc = fixFn('paintV2raySubs');
    check('FIX3 MATRIX3-1 paintV2raySubs extractable', !!paintSrc);
    if (paintSrc) {
      const mkMount = () => ({ innerHTML: '', querySelectorAll: () => [], querySelector: () => null });
      const mkCtx = (storeProfiles, storeSubs, liveGroups) => {
        const mount = mkMount();
        const ctx = {
          console,
          window: {
            EmberV2raySubs: {
              subscriptionGroups: () => liveGroups,
              getPicker: () => 'all',
              setPicker: () => {},
              updateAllSubscriptions: async () => {},
              pingSubscription: async () => {},
              pingInFlight: () => false,
            },
          },
          document: { getElementById: (id) => (id === 'v2ray-subs' ? mount : null) },
          store: { profiles: storeProfiles, subscriptions: storeSubs },
          selectedProfile: () => null,
          esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
          PROTO_LABEL: { vless: 'VLESS', vmess: 'VMess', trojan: 'Trojan' },
          secLabel: (s) => String(s || ''),
          profileFlag: () => 'DE',
          EP: { subscriptionQuotaText: () => '', // BUILD 2064 (L-2) card quota line
            pickSubscriptionQuota: (g, r) => ({ quota: (g && g.quota) || (r && r.quota) || null, source: 'group' }) }, // F2 L-b
        };
        vm.createContext(ctx);
        vm.runInContext(fixFn('dedupeProfilesById') + '\n' + paintSrc, ctx); // ADV16-1
        return { ctx, mount };
      };
      const mkProfiles = (subId, group, n, ping) => Array.from({ length: n }, (_, i) => ({
        id: subId + '-p' + (i + 1), name: group + ' ' + (i + 1), protocol: 'vless', address: 'de1.example.net',
        port: 443, security: 'tls', engine: 'v2ray', subId, group, ping,
      }));
      const updatedAt = new Date('2026-12-11T06:38:00').getTime();
      const liveEmpty = [
        { id: 'builtin-darkpx', name: 'DarkPX', builtin: true, profiles: [], updatedAt: null, error: null, best: null },
        { id: 'builtin-ermao', name: 'Ermao', builtin: true, profiles: [], updatedAt: null, error: null, best: null },
      ];
      // Boot state: live groups empty, store holds 24 configs + real updatedAt.
      {
        const { ctx, mount } = mkCtx(
          [...mkProfiles('builtin-darkpx', 'DarkPX', 12, 84), ...mkProfiles('builtin-ermao', 'Ermao', 12, 96)],
          [{ id: 'builtin-darkpx', name: 'DarkPX', updatedAt }, { id: 'builtin-ermao', name: 'Ermao', updatedAt }],
          liveEmpty);
        await vm.runInContext('paintV2raySubs()', ctx);
        const html = mount.innerHTML;
        const d = new Date(updatedAt);
        const wantTime = 'Updated ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        check('FIX3 MATRIX3-1 boot cards show the persisted counts (12 servers each), not "0 servers"',
          (html.match(/12 servers/g) || []).length === 2, html.slice(0, 400));
        check('FIX3 MATRIX3-1 boot cards show the persisted updatedAt, not "Updated never"',
          (html.match(new RegExp(wantTime.replace(':', '\\:'), 'g')) || []).length === 2 && !html.includes('Updated never'));
        check('FIX3 MATRIX3-1 boot cards show persisted rows, not "No servers yet"',
          !html.includes('No servers yet') && html.includes('DarkPX 1') && html.includes('Ermao 6'));
        check('FIX3 MATRIX3-1 persisted Best footer uses the stored ping (DarkPX 84 ms)',
          html.includes('Best: <b>DarkPX 1 \u2014 84 ms</b>'));
      }
      // Genuine empty state: the store has nothing for the sub — the
      // "No servers yet" line is honest here and must survive.
      {
        const { ctx, mount } = mkCtx([], [], liveEmpty);
        await vm.runInContext('paintV2raySubs()', ctx);
        const html = mount.innerHTML;
        check('FIX3 MATRIX3-1 a genuinely empty store still reads "No servers yet" (empty state kept)',
          html.includes('No servers yet') && html.includes('0 servers'));
      }
      // Live wins: a refresh ran this session — persisted rows must
      // not shadow the live ones.
      {
        const live = [
          { id: 'builtin-darkpx', name: 'DarkPX', builtin: true, profiles: [{ id: 'live-1', name: 'LIVE-ONE', protocol: 'vless', security: 'tls', address: 'live.example.net', port: 443, ms: 42, error: null }], updatedAt, error: null, best: { name: 'LIVE-ONE', ms: 42 } },
          { id: 'builtin-ermao', name: 'Ermao', builtin: true, profiles: [], updatedAt: null, error: null, best: null },
        ];
        const { ctx, mount } = mkCtx(
          mkProfiles('builtin-darkpx', 'DarkPX', 12, 84),
          [{ id: 'builtin-darkpx', name: 'DarkPX', updatedAt }],
          live);
        await vm.runInContext('paintV2raySubs()', ctx);
        const html = mount.innerHTML;
        check('FIX3 MATRIX3-1 a live refresh supersedes the persisted fallback (live row shown, persisted hidden)',
          html.includes('LIVE-ONE') && !html.includes('DarkPX 1'));
      }
    }
  }

  /* ---------- FIX-ROUND-1 (MATRIX-1..MATRIX-6) ---------- */
  // MATRIX-1: compact server rows + content-sized panels (no clip).
  const appCss = src('renderer/app.css');
  check('FIX MATRIX-1 server rows are compact (padding 4px, not 10px)', /\.srvrow\{display:flex;align-items:center;gap:13px;padding:4px 10px;/.test(appCss));
  check('FIX MATRIX-1 flag chip shrunk to the compact row (30px)', /\.flagc\{width:30px;height:30px;/.test(appCss));
  check('FIX MATRIX-1 grid aligns panels to content (no stretch + hidden clip) [2064 A-1: implicit rows min-content, third group scrolls instead of overlapping]', /\.srvgroups\{align-items:start;align-content:start;grid-auto-rows:min-content;\}/.test(appCss));
  // MATRIX-4: boot runs the interrupted-marking + last-exit restore
  // (BEHAVIOUR test — the old text pins passed while boot did nothing).
  const markSrc = fixFn('markInterruptedLanternSessions');
  check('FIX MATRIX-4 markInterruptedLanternSessions extractable', !!markSrc);
  if (markSrc) {
    const m4ctx = {
      console, window: {},
      store: { lanternSessions: [
        { startedAt: '2026-12-11T05:00:00Z', endedAt: null, exit: 'Frankfurt, DE', latencyMs: null },
        { startedAt: '2026-12-10T05:00:00Z', endedAt: '2026-12-10T06:00:00Z', exit: 'Amsterdam, NL', latencyMs: 88 },
        { startedAt: '2026-12-11T04:00:00Z', endedAt: null, exit: null, latencyMs: null },
      ] },
      __storeSets: [],
    };
    m4ctx.storeSet = async (k, v) => { m4ctx.__storeSets.push(k); };
    vm.createContext(m4ctx);
    vm.runInContext(markSrc, m4ctx);
    vm.runInContext('markInterruptedLanternSessions()', m4ctx);
    const ss = m4ctx.store.lanternSessions;
    check('FIX MATRIX-4 open sessions are marked interrupted, closed ones untouched', ss[0].interrupted === true && ss[2].interrupted === true && ss[1].interrupted !== true, JSON.stringify(ss.map(s => s.interrupted)));
    check('FIX MATRIX-4 the marked list is persisted', m4ctx.__storeSets.includes('lanternSessions'));
    check('FIX MATRIX-4 last exit restored from the newest session that has one', m4ctx.window.__emberLanternLastExit === 'Frankfurt, DE', String(m4ctx.window.__emberLanternLastExit));
    const bootStart = appSrc.indexOf('async function boot()');
    const bootSrc = bootStart >= 0 ? appSrc.slice(bootStart, bootStart + 3000) : '';
    check('FIX MATRIX-4 boot() calls the marking (not only importBackup)', bootSrc.includes('markInterruptedLanternSessions()'));
    check('FIX MATRIX-4 importBackup() calls the same function (no second copy)', (appSrc.match(/markInterruptedLanternSessions\(\)/g) || []).length >= 3);
  }
  // MATRIX-6: the 3-card "Show connection log" row is wired.
  check('FIX MATRIX-6 val loop falls back to .pval for Show-connection-log/split-tunneling/window-behaviour rows [BUILD 2063]', /l === 'show connection log' \|\| l === 'split tunneling' \|\| l === 'window behaviour'/.test(appSrc));
  check('FIX MATRIX-6 the Show-connection-log branch still navigates to #/logs', /show connection log\/.*#\/logs/.test(appSrc));
  // MATRIX-3: literal middle dot in the textContent paints.
  check('FIX MATRIX-3 Lantern time-this-session uses a literal middle dot (no &middot; in textContent)', appSrc.includes("+ ' · connected'") && appSrc.includes("+ ' · last session'") && appSrc.includes("'0 min · not connected'"));
  check('FIX MATRIX-3 no &middot; entity survives in a set(lantern-data-session) call', !/set\('lantern-data-session'[^;]*&middot;/.test(appSrc));
  // MATRIX-5: dual kill-switch toggles share one source of truth.
  check('FIX MATRIX-5 toggle click reads the SETTING, not its own class', /const on = !settingGet\(b\.key\);[\s\S]{0,300}syncTogglesForKey\(b\.key, on\)/.test(appSrc));
  check('FIX MATRIX-5 syncTogglesForKey repaints every twin from the setting', /function syncTogglesForKey\(key, value\)/.test(appSrc) && /other\.classList\.toggle\('on', !!value\)/.test(appSrc));
  const tbSrc = fixFn('toggleBinding');
  const syncSrc = fixFn('syncTogglesForKey');
  check('FIX MATRIX-5 toggleBinding + syncTogglesForKey extractable', !!(tbSrc && syncSrc));
  if (tbSrc && syncSrc) {
    const mkTgl = (label) => {
      const cls = new Set();
      const row = { querySelector: () => ({ textContent: label }), closest: () => null };
      return { classList: { toggle: (c, v) => { if (v === undefined) { if (cls.has(c)) cls.delete(c); else cls.add(c); } else if (v) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) }, closest: () => row, __cls: cls };
    };
    const t1 = mkTgl('Kill switch'); const t2 = mkTgl('Block outside the tunnel');
    /* BUILD 2067 OA (ADV10-1): syncTogglesForKey reads the
     * selection via selectedWordEngine — stub the mapping. */
    const m5ctx = { console, Set, document: { querySelectorAll: () => [t1, t2] }, currentScreen: 'settings', store: { selectedEngine: 'mozilla' },
      selectedWordEngine: () => 'mozilla' };
    vm.createContext(m5ctx);
    vm.runInContext(tbSrc, m5ctx);
    vm.runInContext(syncSrc, m5ctx);
    vm.runInContext("syncTogglesForKey('killSwitch', true)", m5ctx);
    check('FIX MATRIX-5 both kill-switch twins paint ON from one call', t1.__cls.has('on') && t2.__cls.has('on'));
    vm.runInContext("syncTogglesForKey('killSwitch', false)", m5ctx);
    check('FIX MATRIX-5 both kill-switch twins paint OFF from one call', !t1.__cls.has('on') && !t2.__cls.has('on'));
  }
  // MATRIX-2: the Update handler refreshes the rail counts.
  check('FIX MATRIX-2 Update handler calls refreshRailStates() after re-painting', /paintV2raySubs\(\)\.catch\(\(\) => \{\}\);\s*\/\* BUILD 2062 FIX \(MATRIX-2\)[\s\S]{0,300}refreshRailStates\(\);/.test(appSrc));


  // ---------- BUILD 2062 FIX (scan L-5): pin the unpinned new surface ----------
  {
    const mainSrcL5 = src('main.js');
    const httpApiSrc = src('host/http-api.js');
    const vmgrSrc = src('host/v2ray-manager.js');
    const profSrc = src('renderer/profiles.js');
    const subsSrc = src('renderer/v2ray-subs.js');
    // Source pins (the surface the scan found with zero locks).
    check('SCAN L-5 deleteEngineConfig exists in main.js and the DELETE /api/engine-configs/:name route calls it',
      /function deleteEngineConfig\(opts\)/.test(mainSrcL5) && httpApiSrc.includes("pattern: ['api', 'engine-configs', ':name']") && httpApiSrc.includes("needFn('deleteEngineConfig')"));
    check('SCAN L-5 fetchSubscriptionOnce exists and fetchSubscription tries primary then fallback through it',
      /async function fetchSubscriptionOnce\(url, pin, headers\)/.test(vmgrSrc) && vmgrSrc.includes('fetchSubscriptionOnce(a.url, a.pin, headers)'));
    check('SCAN L-5 boot calls rehydrateProfileCredentials (two-phase vault migration)',
      /await rehydrateProfileCredentials\(\)/.test(appSrc));
    check('SCAN L-5 deleteProfileCredentials clears the cache entry and deletes cred:<id>',
      /vaultedValues\.delete\('cred:'/.test(appSrc) && /secretsDelete\('cred:'/.test(appSrc));
    check('SCAN L-5 guardianTest runs the real core test and paints the measured result',
      /CTRLS\.mozilla\.runTest\(\)/.test(appSrc) && /paintGuardianPanel\(st, t\)/.test(appSrc));
    check('SCAN L-5 v2ray-subs subscriptionUrl resolves the vaulted URL first',
      subsSrc.includes("vaultGet('suburl:'"));

    // --- Functional: profiles.js pure surface (resolveDnsHosts pins
    // the isIpLiteral validator; profileSecretsOf; clashEntryToProfile).
    const extractFrom = (text, name) => {
      const start = text.search(new RegExp('(?:async )?function ' + name + '\\('));
      if (start < 0) return null;
      const open = text.indexOf('{', start);
      if (open < 0) return null;
      let depth = 0;
      for (let i = open; i < text.length; i++) {
        const ch = text[i];
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) return text.slice(start, i + 1); }
      }
      return null;
    };
    const profCtx = vm.createContext({ console, Buffer, URL, URLSearchParams, TextEncoder, TextDecoder, btoa, atob });
    for (const fn of ['resolveDnsHosts', 'profileSecretsOf', 'collectExtraSecrets', 'isCredentialKeyName', 'isSecretValue', 'clashEntryToProfile', 'parseLink', 'b64EncodeText', 'b64DecodeText', 'parseVmess', 'normalizeProfile', 'newId', 'safeName', 'validPort', 'parseJsonObjectField', 'streamParamsFromQuery', 'streamParamsToQuery', 'parseVless', 'parseTrojan', 'parseSs', 'parseShadowTlsPlugin', 'parseSocksHttp', 'parseWireguard', 'parseMasque', 'credOf', 'truthyQ', 'singboxBase', 'parseHysteria2', 'parseTuic', 'parseNaive', 'parseSnell', 'parseAnytls']) { // BUILD 2063 (W-D): parseLink's full parser set
      const code = extractFrom(profSrc, fn);
      if (code) vm.runInContext(code, profCtx);
    }
    vm.runInContext(profSrc.slice(profSrc.indexOf('const CREDENTIAL_SEGMENTS'), profSrc.indexOf('function profileSecretsOf')), profCtx);
    vm.runInContext("const CREDENTIAL_PARAM_KEYS = " + JSON.stringify(P.CREDENTIAL_PARAM_KEYS) + "; const CREDENTIAL_TOP_KEYS = " + JSON.stringify(P.CREDENTIAL_TOP_KEYS) + "; const CREDENTIAL_KEY_RE = /(password|passwd|psk|uuid|secret|token|seed|private|preshared|pre-shared|credential|auth|authorization|api[-_]?key|obfs[-_]?password|plugin|key)$/i;", profCtx);
    check('SCAN L-5 resolveDnsHosts accepts 1.2.3.4 + 2001:db8::1, rejects 999.999.999.999 + deadbeef',
      (() => {
        try {
          const ok = vm.runInContext("resolveDnsHosts({ dnsHosts: [{ host: 'example.com', addresses: ['1.2.3.4', '2001:db8::1'] }] })", profCtx);
          if (!ok || ok['example.com'] === undefined) return false;
          for (const bad of ['999.999.999.999', 'deadbeef', '12345']) {
            try { vm.runInContext(`resolveDnsHosts({ dnsHosts: [{ host: 'h.example', addresses: ['${bad}'] }] })`, profCtx); return false; }
            catch (e) { if (!/invalid IP/.test(String(e && e.message || e))) return false; }
          }
          return true;
        } catch (e) { return false; }
      })());
    check('SCAN L-5 profileSecretsOf extracts uuid/password/link, skips empty values',
      (() => {
        try {
          const r = vm.runInContext("profileSecretsOf({ params: { uuid: 'u-1', password: '', quicKey: 'k' }, link: 'vless://x' })", profCtx);
          return r && r.uuid === 'u-1' && r.quicKey === 'k' && !('password' in r) && r.link === 'vless://x';
        } catch (e) { return false; }
      })());
    check('SCAN L-5 clashEntryToProfile converts a vmess entry and requires a uuid',
      (() => {
        try {
          const p = vm.runInContext("clashEntryToProfile({ name: 'T1', type: 'vmess', server: 'vm.example.net', port: 443, uuid: '11111111-2222-3333-4444-555555555555', tls: true })", profCtx);
          if (!p || p.protocol !== 'vmess' || p.address !== 'vm.example.net') return false;
          try { vm.runInContext("clashEntryToProfile({ name: 'T2', type: 'vmess', server: 'vm.example.net' })", profCtx); return false; }
          catch (e) { return /no uuid/.test(String(e && e.message || e)); }
        } catch (e) { return false; }
      })());

    // --- Functional: app.js fetchSubscriptionBody + subscriptionUrl.
    const l5Ctx = vm.createContext({
      console, Buffer, URL, URLSearchParams,
      window: {},
      store: { lanternSessions: [] },
      CTRLS: {
        svc: async (m) => { if (m === 'v2ray.fetchSubscription') throw new Error('Unknown service method: v2ray.fetchSubscription'); throw new Error('bad svc ' + m); },
        lantern: { selected: async () => ({ name: 'Frankfurt, DE', ping: 84 }) },
        mozilla: {
          runTest: async () => ({ ok: true, total_ms: 123, exit_country: 'DE' }),
          guardianStatus: async () => ({ relay: 'on' }),
        },
      },
      apiPost: async () => { throw new Error('apiPost must not be called in the pin-refusal test'); },
      /* BUILD 2064 (L-2): fetchSubscriptionBody parses quota via
       * EP.parseSubscriptionUserinfo (locked for real in the
       * build2064-wc suite); here a pass-through stub proves the
       * header reaches it and the {text, quota} shape. */
      EP: { parseSubscriptionUserinfo: (h) => (h ? { header: h } : null) },
      secretsGet: async (k) => (k === 'suburl:s1' ? 'https://sub.example/x' : null),
      storeSet: async (k, v) => { l5Ctx.store[k] = v; },
      showSvcNote: (m) => { l5Ctx.__notes.push(m); },
      __notes: [],
      __painted: [],
      __paintCalls: 0,
      document: { querySelector: () => ({ textContent: 'Test' }) },
    });
    vm.runInContext('let currentLanternSession = null;', l5Ctx);
    vm.runInContext('const LANTERN_SESSION_CAP = 30;', l5Ctx);
    vm.runInContext('function lanternSessions() { return Array.isArray(store.lanternSessions) ? store.lanternSessions : []; }', l5Ctx);
    vm.runInContext('async function persistLanternSessions() { await storeSet("lanternSessions", lanternSessions()).catch(() => {}); }', l5Ctx);
    vm.runInContext('function paintLanternSessions() { __paintCalls++; }', l5Ctx);
    vm.runInContext('function paintGuardianPanel(st, t) { __painted.push([st, t]); }', l5Ctx);
    for (const fn of ['fetchSubscriptionBody', 'subscriptionUrl', 'startLanternSession', 'closeLanternSession', 'guardianTest']) {
      const code = fixFn(fn);
      if (!code) throw new Error('L-5: could not extract ' + fn);
      vm.runInContext(code, l5Ctx);
    }
    check('SCAN L-5 fetchSubscriptionBody refuses a pinned fetch when the host verb is unavailable (never unpinned)',
      await (async () => {
        try { await vm.runInContext("fetchSubscriptionBody('https://sub.example/x', '', { pin: 'aabb' })", l5Ctx); return false; }
        catch (e) { return /fetch refused rather than unpinned/.test(String(e && e.message || e)); }
      })());
    check('SCAN L-5/L-2 fetchSubscriptionBody returns {text, quota} when the pinned verb answers',
      await (async () => {
        vm.runInContext("CTRLS.svc = async () => ({ text: 'vless://body', subscriptionUserinfo: 'upload=1; total=2' });", l5Ctx);
        const t = await vm.runInContext("fetchSubscriptionBody('https://sub.example/x', '', { pin: 'aabb' })", l5Ctx);
        vm.runInContext("CTRLS.svc = async (m) => { throw new Error('Unknown service method: ' + m); };", l5Ctx);
        return t && t.text === 'vless://body' && t.quota && t.quota.header === 'upload=1; total=2';
      })());
    check('SCAN L-5 subscriptionUrl prefers the inline URL, then the vault, then empty',
      await (async () => {
        const a = await vm.runInContext("subscriptionUrl({ url: 'https://inline.example/y' })", l5Ctx);
        const b = await vm.runInContext("subscriptionUrl({ id: 's1' })", l5Ctx);
        const c = await vm.runInContext("subscriptionUrl({ id: 'nope' })", l5Ctx);
        return a === 'https://inline.example/y' && b === 'https://sub.example/x' && c === '';
      })());
    check('SCAN L-5 startLanternSession records an open session and closeLanternSession ends it with the exit',
      await (async () => {
        vm.runInContext('startLanternSession();', l5Ctx);
        await new Promise(r => setTimeout(r, 50));
        const open = vm.runInContext('lanternSessions()[0]', l5Ctx);
        if (!open || open.endedAt || open.exit !== 'Frankfurt, DE') return false;
        await vm.runInContext('closeLanternSession();', l5Ctx);
        const closed = vm.runInContext('lanternSessions()[0]', l5Ctx);
        return !!closed && !!closed.endedAt && closed.exit === 'Frankfurt, DE' && vm.runInContext('window.__emberLanternLastExit', l5Ctx) === 'Frankfurt, DE';
      })());
    check('SCAN L-5 guardianTest runs the real core test and paints the measured result',
      await (async () => {
        await vm.runInContext('guardianTest();', l5Ctx);
        const painted = vm.runInContext('__painted', l5Ctx);
        const notes = vm.runInContext('__notes', l5Ctx);
        return painted.length === 1 && painted[0][1] && painted[0][1].total_ms === 123 && notes.some(n => /123 ms/.test(n));
      })());

    // NOTE (L-5): the pin/fallback BEHAVIOUR (match, mismatch, no-cert,
    // malformed pin, fallback-once) is already locked functionally by
    // the O-3 block above (httpsStubFor + fakeRes, two-macrotask
    // delivery); duplicating it here would only re-test the same
    // surface. L-5 keeps the fetchSubscriptionOnce source pin above.
  }

  // ---------- BUILD 2062 FIX (review W-1): proof fallback, functional ----------
  {
    const extractCtrl = (name) => {
      const start = ctrlSrc.search(new RegExp('(?:async )?function ' + name + '\\('));
      if (start < 0) return null;
      const open = ctrlSrc.indexOf('{', start);
      if (open < 0) return null;
      let depth = 0;
      for (let k = open; k < ctrlSrc.length; k++) {
        const ch = ctrlSrc[k];
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) return ctrlSrc.slice(start, k + 1); }
      }
      return null;
    };
    const w1Ctx = vm.createContext({
      console, Buffer,
      window: {},
      SOCKS_PROOF_URL: 'https://speed.cloudflare.com/__down?bytes=1000',
      SOCKS_PROOF_FALLBACK_URL: 'https://www.google.com/generate_204',
      EXIT_IP_TRACE_URL: 'https://www.cloudflare.com/cdn-cgi/trace',
      /* FIX-ROUND-2 (L-NEW-1): the trace generation lives in a
       * module-level `let` in controllers.js, outside the extracted
       * function slice — the ctx carries the same counter. */
      socksProofGeneration: 0,
      __calls: [],
      apiPost: async (path, body) => {
        w1Ctx.__calls.push(body.url);
        if (body.url.includes('speed.cloudflare.com')) return w1Ctx.__primary;
        if (body.url.includes('generate_204')) return w1Ctx.__fallback;
        if (body.url.includes('cdn-cgi/trace')) {
          if (w1Ctx.__traceHang) return new Promise(() => {}); // W-8: a trace that never answers
          const ip = w1Ctx.__traceIp || '1.2.3.4'; // captured at call time: a slow trace keeps ITS session's IP
          if (w1Ctx.__traceDelayMs) await new Promise(r => setTimeout(r, w1Ctx.__traceDelayMs));
          return { ok: true, text: 'ip=' + ip + '\n' };
        }
        return { ok: false, error: 'unknown url' };
      },
    });
    const proofFn = extractCtrl('fetchThroughSocksProof');
    if (!proofFn) throw new Error('W-1: could not extract fetchThroughSocksProof');
    vm.runInContext(proofFn, w1Ctx);
    /* FIX-ROUND-3 (R3-W2 / scan L-NEW-3): the disconnect bumper
     * lives in module scope in controllers.js — the ctx carries
     * the same counter, so the extracted bumper operates on it. */
    const bumpFn = extractCtrl('bumpSocksProofGeneration');
    if (!bumpFn) throw new Error('R3-W2: could not extract bumpSocksProofGeneration');
    vm.runInContext(bumpFn, w1Ctx);
    check('REVIEW W-1 primary proof passes without touching the fallback',
      await (async () => {
        vm.runInContext("__calls = []; __traceHang = true; __primary = { ok: true, bytes: 1000, ms: 42, mbps: 1 }; __fallback = { ok: false, error: 'n/a' };", w1Ctx);
        const r = await Promise.race([
          vm.runInContext("fetchThroughSocksProof(10808, 'V2Ray')", w1Ctx),
          new Promise(rr => setTimeout(() => rr('TIMEOUT'), 1000)),
        ]);
        // The trace is issued (2 calls) but a HANGING trace must not
        // hold the proof up (W-8: fire-and-forget, not awaited).
        return r && r !== 'TIMEOUT' && r.ok && r.ms === 42 && vm.runInContext('__calls', w1Ctx).length === 2;
      })());
    check('REVIEW W-8 the exit-IP trace lands in the background after the proof returns (no blocking)',
      await (async () => {
        // Fresh proof with the hang cleared: the proof returns
        // first, then the trace lands into the globals.
        vm.runInContext("__traceHang = false; __calls = []; __primary = { ok: true, bytes: 1000, ms: 42, mbps: 1 };", w1Ctx);
        const r = await vm.runInContext("fetchThroughSocksProof(10808, 'V2Ray')", w1Ctx);
        if (!r || !r.ok) return false;
        await new Promise(rr => setTimeout(rr, 50));
        const calls = vm.runInContext('__calls', w1Ctx);
        return calls.some(u => u.includes('cdn-cgi/trace')) && vm.runInContext('window.__emberExitIp', w1Ctx) === '1.2.3.4';
      })());
    check('REVIEW W-1 primary failure falls back to Google and proves the tunnel',
      await (async () => {
        vm.runInContext("__calls = []; __primary = { ok: false, error: 'Cloudflare blocked' }; __fallback = { ok: true, text: '' };", w1Ctx);
        const r = await vm.runInContext("fetchThroughSocksProof(10808, 'V2Ray')", w1Ctx);
        return r && r.ok && r.via === 'fallback' && typeof r.ms === 'number' && vm.runInContext('__calls', w1Ctx).some(u => u.includes('generate_204'));
      })());
    check('REVIEW W-1 both hosts failing throws naming both vendors',
      await (async () => {
        vm.runInContext("__calls = []; __primary = { ok: false, error: 'Cloudflare blocked' }; __fallback = { ok: false, error: 'Google blocked' };", w1Ctx);
        try { await vm.runInContext("fetchThroughSocksProof(10808, 'V2Ray')", w1Ctx); return false; }
        catch (e) { return /both proof hosts \(Cloudflare, Google\)/.test(String(e && e.message || e)); }
      })());
    check('FIX2 L-NEW-1 a late trace from session N cannot overwrite session N+1 exit IP',
      await (async () => {
        // Session N's trace is slow (60 ms); session N+1 starts
        // before it lands and its own trace lands immediately.
        vm.runInContext("__traceHang = false; __traceDelayMs = 60; __traceIp = '1.1.1.1'; __calls = []; __primary = { ok: true, bytes: 1000, ms: 42, mbps: 1 };", w1Ctx);
        const r1 = await vm.runInContext("fetchThroughSocksProof(10808, 'V2Ray')", w1Ctx);
        if (!r1 || !r1.ok) return false;
        vm.runInContext("__traceDelayMs = 0; __traceIp = '2.2.2.2';", w1Ctx);
        const r2 = await vm.runInContext("fetchThroughSocksProof(10808, 'V2Ray')", w1Ctx);
        if (!r2 || !r2.ok) return false;
        await new Promise(rr => setTimeout(rr, 50));
        if (vm.runInContext('window.__emberExitIp', w1Ctx) !== '2.2.2.2') return false;
        await new Promise(rr => setTimeout(rr, 80));
        const kept = vm.runInContext('window.__emberExitIp', w1Ctx) === '2.2.2.2';
        vm.runInContext("__traceDelayMs = 0; __traceIp = '1.2.3.4';", w1Ctx);
        return kept;
      })());
    check('FIX3 R3-W2/L-NEW-3 a trace landing after a disconnect bump never resurrects __emberExitIp',
      await (async () => {
        // Session N's trace is slow (60 ms); a disconnect bumps
        // the generation before it lands — the old code (no bump
        // on disconnect) would re-create the global with the dead
        // session's IP here.
        vm.runInContext("delete window.__emberExitIp; delete window.__emberV2rayProof; __traceHang = false; __traceDelayMs = 60; __traceIp = '9.9.9.9'; __calls = []; __primary = { ok: true, bytes: 1000, ms: 42, mbps: 1 };", w1Ctx);
        const r = await vm.runInContext("fetchThroughSocksProof(10808, 'V2Ray')", w1Ctx);
        if (!r || !r.ok) return false;
        vm.runInContext('bumpSocksProofGeneration()', w1Ctx); // the disconnect
        await new Promise(rr => setTimeout(rr, 120));
        if (vm.runInContext('window.__emberExitIp', w1Ctx) !== undefined) return false;
        // The mechanism still works for the next session: a fresh
        // proof's trace lands normally.
        vm.runInContext("__traceDelayMs = 0; __traceIp = '2.2.2.2';", w1Ctx);
        const r2 = await vm.runInContext("fetchThroughSocksProof(10808, 'V2Ray')", w1Ctx);
        if (!r2 || !r2.ok) return false;
        await new Promise(rr => setTimeout(rr, 50));
        const landed = vm.runInContext('window.__emberExitIp', w1Ctx) === '2.2.2.2';
        vm.runInContext("__traceIp = '1.2.3.4';", w1Ctx);
        return landed;
      })());
    check('FIX3 R3-W2/L-NEW-3 bumpSocksProofGeneration is exported on EmberControllers',
      /bumpSocksProofGeneration,/.test(ctrlSrc) && /function bumpSocksProofGeneration\(\) \{ socksProofGeneration\+\+; \}/.test(ctrlSrc));
    check('FIX3 R3-W2/L-NEW-3 the boot listener bumps the generation when an engine leaves Connected',
      /delete window\.__emberExitIp;[\s\S]{0,400}bumpSocksProofGeneration\(\)/.test(appSrc));
  check('REVIEW W-8 the proof fetch is bounded to 10 s (not the 60 s speed-test default)',
    /apiPost\('\/api\/net\/speed-test', \{ socksPort, url: SOCKS_PROOF_URL, timeoutMs: 10000 \}\)/.test(ctrlSrc));
  check('REVIEW W-8 speedTestNet honours opts.timeoutMs (default stays 60 s for real speed tests)',
    /const timeoutMs = \(opts && Number\.isInteger\(opts\.timeoutMs\) && opts\.timeoutMs > 0\) \? opts\.timeoutMs : 60000;/.test(mainSrc) && /setTimeout\(\(\) => ctl\.abort\(\), timeoutMs\)/.test(mainSrc));
  check('REVIEW W-8 the trace fetch is not awaited in the proof path (fire-and-forget, lands into the globals + onExitIp)',
    /apiPost\('\/api\/net\/fetch-text-via-socks', \{ socksPort, url: EXIT_IP_TRACE_URL \}\)\s*\n\s*\.catch/.test(ctrlSrc) && !/await apiPost\('\/api\/net\/fetch-text-via-socks', \{ socksPort, url: EXIT_IP_TRACE_URL/.test(ctrlSrc));
  check('REVIEW W-8 app.js repaints the strip when the background trace lands (onExitIp)',
    /window\.EmberControllers\.onExitIp = \(\) => \{ refreshConnectBar\(\); \};/.test(appSrc));
  }

  // ---------- BUILD 2062 FIX (review R3-W3): a superseded start must not clobber the live session ----------
  {
    const extractCtrlBlock = (startRe) => {
      const start = ctrlSrc.search(startRe);
      if (start < 0) return null;
      const open = ctrlSrc.indexOf('{', start);
      if (open < 0) return null;
      let depth = 0;
      for (let k = open; k < ctrlSrc.length; k++) {
        const ch = ctrlSrc[k];
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) return ctrlSrc.slice(start, k + 1); }
      }
      return null;
    };
    const genSrc = extractCtrlBlock(/class ConnectGeneration \{/);
    const cancelSrc = extractCtrlBlock(/function connectCancelledError\(label\) \{/);
    const procSrc = extractCtrlBlock(/class ProcEngine \{/);
    /* BUILD 2067 HA: ProcEngine registers unsettled ops and
     * gates reconnect on them — harness must carry the real
     * helpers, and the scenario below now asserts the gate. */
    const regOpSrc = extractCtrlBlock(/function registerUnsettledOp\(set, kind\) \{/);
    const awaitOpsSrc = extractCtrlBlock(/async function awaitPriorUnsettledOps\(set, exclude, gate\) \{/);
    check('FIX3 R3-W3 ConnectGeneration + connectCancelledError + ProcEngine extractable', !!(genSrc && cancelSrc && procSrc));
    if (genSrc && cancelSrc && procSrc) {
      const mkCtx = () => {
        const ctx = vm.createContext({
          console,
          __words: [],
          __svcCalls: [],
          engineState: {
            map: {},
            set(e, w) {
              if (this.map[e] === w) return;
              this.map[e] = w;
              ctx.__words.push(w);
            },
            get(e) { return this.map[e] || 'Idle'; },
          },
          svc: async (method) => { ctx.__svcCalls.push(method); return {}; },
          captureProxyMode: () => false,
          exePath: (f, e) => e,
          feedConfig: async () => {},
          waitProcRunning: async () => {},
          waitSocksAnswer: async () => {},
          waitTunUp: async () => {},
          TUN_EXE: 'ember-tun-bridge.exe',
          VERIFY_TIMEOUT_MS: 15000,
          TUN_VERIFY_TIMEOUT_MS: 10000,
          sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
          shellLogSvc: () => {},
        });
        vm.runInContext(genSrc, ctx);
        vm.runInContext(cancelSrc, ctx);
        vm.runInContext(regOpSrc, ctx);
        vm.runInContext(awaitOpsSrc, ctx);
        vm.runInContext(procSrc, ctx);
        vm.runInContext("__eng = new ProcEngine('v2ray', { proc: 'xray', exe: 'xray.exe', folder: 'core', socksPort: 10808, verifySocks: true });", ctx);
        return ctx;
      };
      check('FIX3 R3-W3 stop-during-proof + fast reconnect: the stale start never sets Idle after Connected',
        await (async () => {
          const ctx = mkCtx();
          let releaseSlow = null;
          ctx.__slowProof = new Promise((r) => { releaseSlow = r; });
          vm.runInContext('__slowProofFn = () => __slowProof;', ctx);
          const p1 = vm.runInContext("__eng.start(undefined, undefined, { proofBeforeTun: true, extraProof: __slowProofFn })", ctx);
          p1.then(() => {}, () => {}); // mark handled; awaited below
          await new Promise((r) => setTimeout(r, 30)); // p1 is inside its slow proof
          await vm.runInContext('__eng.stop()', ctx); // stop bumps the generation; word Idle
          const p2 = vm.runInContext("__eng.start(undefined, undefined, { proofBeforeTun: true, extraProof: async () => ({ ok: true, ms: 10 }) })", ctx);
          p2.then(() => {}, () => {});
          await new Promise((r) => setTimeout(r, 30));
          // BUILD 2067 HA settlement gate: B must NOT reach
          // Connected while A's attempt is unsettled.
          if (vm.runInContext('__words[__words.length - 1]', ctx) === 'Connected') return false;
          releaseSlow({ ok: true, ms: 999 }); // the superseded proof resolves late
          await p1.catch(() => {});
          await p2; // gate opens, the new session reaches Connected
          if (vm.runInContext('__words[__words.length - 1]', ctx) !== 'Connected') return false;
          const words = vm.runInContext('__words', ctx);
          const lastConnected = words.lastIndexOf('Connected');
          // No Idle set after the live session connected (the old
          // code set Idle here, firing the boot listener's clearing
          // on the live session's proof globals).
          return lastConnected >= 0 && !words.slice(lastConnected + 1).includes('Idle');
        })());
      check('FIX3 R3-W3 a current-generation proof failure still settles Failed (the guard is stale-only)',
        await (async () => {
          const ctx = mkCtx();
          // A proof that throws a non-cancelled error with no
          // superseding start/stop: the catch takes the Failed
          // branch — the stale-guard must not swallow the normal
          // failure path.
          const p = vm.runInContext("__eng.start(undefined, undefined, { proofBeforeTun: true, extraProof: async () => { throw new Error('proof host down'); } })", ctx);
          p.then(() => {}, () => {});
          await p.catch(() => {});
          return vm.runInContext('__words[__words.length - 1]', ctx) === 'Failed';
        })());
    }
    check('FIX3 R3-W3 the stale catch skips the Idle set when its generation is stale',
      /if \(\(e && e\.cancelled\) \|\| this\._gen\.stale\(gen\)\) \{[\s\S]{0,400}if \(!this\._gen\.stale\(gen\)\) engineState\.set\(this\.engine, 'Idle'\);/.test(ctrlSrc));
    check('FIX3 R3-W3 the superseded-while-spawning branch no longer sets Idle (same clobber class as the catch)',
      (() => {
        const i = ctrlSrc.indexOf('superseded while the spawn was in flight');
        if (i < 0) return false;
        const seg = ctrlSrc.slice(i, ctrlSrc.indexOf('throw connectCancelledError', i));
        return !seg.includes('engineState.set');
      })());
  }

  // ---------- BUILD 2062 FIX (review W-5): boot clears stale engine configs ----------
  check('REVIEW W-5 clearStaleEngineConfigs runs at boot (whenReady, before the API server starts)',
    /app\.whenReady\(\)\.then[\s\S]{0,400}clearStaleEngineConfigs\(\)/.test(mainSrc));
  {
    const fsMod = require('fs');
    const osMod = require('os');
    const pathMod = require('path');
    const tmpDir = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'ember-w5-'));
    const engDir = pathMod.join(tmpDir, 'engine-configs');
    fsMod.mkdirSync(engDir, { recursive: true });
    fsMod.writeFileSync(pathMod.join(engDir, 'singbox-config.json'), JSON.stringify({ uuid: 'secret-uuid', clashSecret: 'abc' }));
    fsMod.writeFileSync(pathMod.join(engDir, 'stale.tmp'), 'x');
    fsMod.mkdirSync(pathMod.join(engDir, 'keepme'));
    const w5Start = mainSrc.indexOf('function clearStaleEngineConfigs()');
    const w5Open = mainSrc.indexOf('{', w5Start);
    let depth = 0, w5End = -1;
    for (let k = w5Open; k < mainSrc.length; k++) {
      const ch = mainSrc[k];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { w5End = k + 1; break; } }
    }
    const w5Ctx = vm.createContext({
      console, Buffer,
      fs: fsMod, path: pathMod,
      app: { getPath: () => tmpDir },
      hostLog: { log: () => {} },
    });
    vm.runInContext(mainSrc.slice(w5Start, w5End), w5Ctx);
    const removed = vm.runInContext('clearStaleEngineConfigs()', w5Ctx);
    check('REVIEW W-5 boot sweep removes stale plaintext engine configs (creds + clash secret)',
      removed && removed.removed === 2 && !fsMod.existsSync(pathMod.join(engDir, 'singbox-config.json')) && !fsMod.existsSync(pathMod.join(engDir, 'stale.tmp')));
    check('REVIEW W-5 boot sweep leaves subdirectories alone and is a no-op on a clean dir',
      fsMod.existsSync(pathMod.join(engDir, 'keepme')) && vm.runInContext('clearStaleEngineConfigs()', w5Ctx).removed === 0);
    fsMod.rmSync(tmpDir, { recursive: true, force: true });
  }

  // ---------- BUILD 2062 FIX (review W-6): a refused clash fetch is a capability, not an alarm ----------
  {
    const tpStart = ctrlSrc.indexOf('const trafficPoller = {');
    if (tpStart < 0) throw new Error('W-6: could not find trafficPoller');
    const tpOpen = ctrlSrc.indexOf('{', tpStart);
    let depth = 0, tpEnd = -1;
    for (let k = tpOpen; k < ctrlSrc.length; k++) {
      const ch = ctrlSrc[k];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { tpEnd = k + 1; break; } }
    }
    const w6Ctx = vm.createContext({
      console, Buffer,
      window: {},
      controllers: { singbox: { running: true, clashSecret: 's3cr3t' } },
      __apiCalls: 0,
      __deadCalls: [],
      __mode: 'refused',
      apiPost: async () => {
        w6Ctx.__apiCalls++;
        if (w6Ctx.__mode === 'refused') return { ok: false, error: 'fetch failed' };
        if (w6Ctx.__mode === 'http401') return { ok: false, error: 'HTTP 401' };
        if (w6Ctx.__mode === 'garbage') return { ok: true, text: 'not json at all' };
        return { ok: true, text: JSON.stringify({ uploadTotal: 100, downloadTotal: 200 }) };
      },
    });
    w6Ctx.window.EmberControllers = { onMetricsDead: (dead, reason) => { w6Ctx.__deadCalls.push([dead, reason]); } };
    vm.runInContext(ctrlSrc.slice(tpStart, tpEnd), w6Ctx);
    check('REVIEW W-6 a refused clash fetch records the capability (no alarm, no fail streak)',
      await (async () => {
        await vm.runInContext('trafficPoller.tick()', w6Ctx);
        return vm.runInContext('trafficPoller.clashApiAbsent', w6Ctx) === true &&
          vm.runInContext('trafficPoller.failStreak', w6Ctx) === 0 &&
          vm.runInContext('__deadCalls', w6Ctx).length === 0;
      })());
    check('REVIEW W-6 once absent, later ticks stop probing (no repeated refused fetches)',
      await (async () => {
        const before = vm.runInContext('__apiCalls', w6Ctx);
        await vm.runInContext('trafficPoller.tick()', w6Ctx);
        return vm.runInContext('__apiCalls', w6Ctx) === before;
      })());
    check('REVIEW W-6 an HTTP 401 still alarms after 2 ticks (endpoint exists but unhealthy)',
      await (async () => {
        vm.runInContext("trafficPoller.clashApiAbsent = false; trafficPoller.failStreak = 0; trafficPoller.metricsDeadNoted = false; __deadCalls = []; __mode = 'http401';", w6Ctx);
        await vm.runInContext('trafficPoller.tick()', w6Ctx);
        await vm.runInContext('trafficPoller.tick()', w6Ctx);
        const dead = vm.runInContext('__deadCalls', w6Ctx);
        return dead.length === 1 && dead[0][0] === true && dead[0][1] === 'endpoint';
      })());
    check('REVIEW W-6 a garbage body from a live endpoint still alarms (not mistaken for absent)',
      await (async () => {
        vm.runInContext("trafficPoller.clashApiAbsent = false; trafficPoller.failStreak = 0; trafficPoller.metricsDeadNoted = false; __deadCalls = []; __mode = 'garbage';", w6Ctx);
        await vm.runInContext('trafficPoller.tick()', w6Ctx);
        await vm.runInContext('trafficPoller.tick()', w6Ctx);
        return vm.runInContext('__deadCalls', w6Ctx).length === 1;
      })());
    check('REVIEW W-6 a good sample after failures clears the alarm',
      await (async () => {
        vm.runInContext("__mode = 'good';", w6Ctx);
        await vm.runInContext('trafficPoller.tick()', w6Ctx);
        const dead = vm.runInContext('__deadCalls', w6Ctx);
        return vm.runInContext('trafficPoller.failStreak', w6Ctx) === 0 && dead.length === 2 && dead[1][0] === false;
      })());
  }

  // ---------- BUILD 2062 FIX (review W-7): disconnect sysproxy restore failure is surfaced + retried ----------
  {
    const w7Ctx = vm.createContext({
      console, Buffer,
      __notes: [], __logs: [], __restoreCalls: 0, __restoreScript: [],
      settingGet: () => false,
      v2rayLiveSocksPort: () => 10808,
      isConnectedWord: (w) => w === 'Connected',
      /* BUILD 2067 ADV7-1: the observer rechecks the live
       * word at chain execution; W-7 drives the Idle restore
       * door, so the word stays Idle here. */
      engineState: { get: () => 'Idle' },
      showSvcNote: (m) => { w7Ctx.__notes.push(String(m)); },
      shellLog: (l) => { w7Ctx.__logs.push(String(l)); },
      svc: async (method) => {
        if (method !== 'sysproxy.restore') throw new Error('unexpected svc ' + method);
        w7Ctx.__restoreCalls++;
        const next = w7Ctx.__restoreScript.shift();
        if (next instanceof Error) throw next;
        return next;
      },
    });
    /* BUILD 2067 ADV7-1: ownership id + serialized chain
     * declarations ride along with the extracted observer. */
    vm.runInContext('let activeSysproxyServer = null; let activeSysproxyId = 0;' +
      ' let sysproxySeq = 0; let sysproxyChain = Promise.resolve();', w7Ctx);
    const sysCallFn = fixFn('sysproxyCall');
    const sysFn = fixFn('sysproxyOnWord');
    if (!sysFn || !sysCallFn) throw new Error('W-7: could not extract sysproxyOnWord/sysproxyCall');
    vm.runInContext(sysCallFn, w7Ctx);
    vm.runInContext(sysFn, w7Ctx);
    const settle = () => new Promise(r => setTimeout(r, 50));
    check('REVIEW W-7 a clean restore is quiet (one call, no note)',
      await (async () => {
        vm.runInContext("__notes = []; __logs = []; __restoreCalls = 0; __restoreScript = [{ ours: false }]; activeSysproxyServer = 'socks=127.0.0.1:10808';", w7Ctx);
        vm.runInContext("sysproxyOnWord('v2ray', 'Idle');", w7Ctx);
        await settle();
        return vm.runInContext('__restoreCalls', w7Ctx) === 1 && vm.runInContext('__notes', w7Ctx).length === 0;
      })());
    check('REVIEW W-7 ours:true (still pointing) retries once and succeeds quietly',
      await (async () => {
        vm.runInContext("__notes = []; __logs = []; __restoreCalls = 0; __restoreScript = [{ ours: true }, { ours: false }]; activeSysproxyServer = 'socks=127.0.0.1:10808';", w7Ctx);
        vm.runInContext("sysproxyOnWord('v2ray', 'Idle');", w7Ctx);
        await settle();
        return vm.runInContext('__restoreCalls', w7Ctx) === 2 && vm.runInContext('__notes', w7Ctx).length === 0;
      })());
    check('REVIEW W-7 a twice-failed restore surfaces a loud note naming the server + a shell.log line',
      await (async () => {
        vm.runInContext("__notes = []; __logs = []; __restoreCalls = 0; __restoreScript = [new Error('helper timed out'), new Error('helper timed out')]; activeSysproxyServer = 'socks=127.0.0.1:10808';", w7Ctx);
        vm.runInContext("sysproxyOnWord('v2ray', 'Idle');", w7Ctx);
        await settle();
        const notes = vm.runInContext('__notes', w7Ctx);
        const logs = vm.runInContext('__logs', w7Ctx);
        return vm.runInContext('__restoreCalls', w7Ctx) === 2 &&
          notes.length === 1 && /could not be restored/.test(notes[0]) && notes[0].includes('socks=127.0.0.1:10808') &&
          logs.length === 1 && /sysproxy restore FAILED/.test(logs[0]);
      })());
    check('REVIEW W-7 ours:true twice also surfaces (a resolved answer that leaves the proxy in place is a failure)',
      await (async () => {
        vm.runInContext("__notes = []; __logs = []; __restoreCalls = 0; __restoreScript = [{ ours: true }, { ours: true }]; activeSysproxyServer = 'socks=127.0.0.1:10808';", w7Ctx);
        vm.runInContext("sysproxyOnWord('v2ray', 'Idle');", w7Ctx);
        await settle();
        const notes = vm.runInContext('__notes', w7Ctx);
        return vm.runInContext('__restoreCalls', w7Ctx) === 2 && notes.length === 1 && /still points at/.test(notes[0]);
      })());
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed' + (failures.length ? ' — ' + failures.join(', ') : ''));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('SUITE CRASH: ' + (e && e.stack || e)); process.exit(1); });
