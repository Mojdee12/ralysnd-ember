'use strict';
/* BUILD 2059 Phase 2 defense — teardown regression locks
 * (CI run 48367580715: the runner died twice with "the hosted
 * runner lost communication", Build step ~48 min, 0 artifacts).
 * Six locks, all provable on Linux:
 *  L1 — T5's arm-window finally disarms when an assertion
 *        throws mid-window (CONTRACT_T5_THROW_AFTER_ARM=1 makes
 *        the suite throw after a successful v2ray arm against
 *        the fake killswitch fixture, which arms for real on
 *        Linux — KS state file). Asserts T5 fails AND the
 *        suite-teardown disarm finds the state already
 *        disarmed (was armed: false). SKIPS on Windows (run
 *        48405040596): the inner suite runs on node-shebang
 *        fixtures, which cannot spawn there (B1) — the Windows
 *        venue for T5's finally is the real T5 in the
 *        ContractSuite stage.
 *  L2 — httpApi.stop() resolves promptly with a connection
 *        mid-request (partial headers) open, and destroys an
 *        idle keep-alive socket. Pre-fix probes (Node v24.22.1):
 *        partial-headers stop() hung >=30 s; idle keep-alive
 *        stop() resolved in 1 ms but LEAKED the socket
 *        (destroyed=false). Post-fix both must resolve in ms
 *        with the sockets destroyed. The stop() call is raced
 *        against a 10 s watchdog so a pre-fix hang FAILS the
 *        lock fast instead of hanging the lock run.
 *  L4 — T1 feed routes the loopback relay target to direct
 *        (CI run 48414202703: the real xray reached Connected
 *        but the relay never answered — the fed config's
 *        default 'global' preset sent 127.0.0.1:18099 through
 *        the VLESS proxy outbound). Two pins: (a) a source pin
 *        — T1's buildXrayConfig call carries routingPreset
 *        'bypass-lan'; (b) a config pin — the preset is READ
 *        OUT OF the T1 call site (never hardcoded, so a
 *        reverted feed fails the config checks too) and the
 *        builder output for it has a geoip:private → direct
 *        rule BEFORE the proxy catch-all, and a first-match
 *        walk over the emitted rules sends a private
 *        destination (127.0.0.1) to 'direct'. HONEST LIMIT: this proves the
 *        CONFIG, not that a real xray honors it at runtime —
 *        the fake xray serves the relay itself and bypasses
 *        routing, so no Linux leg can prove the runtime path;
 *        the runtime proof is the relay itself on Windows CI.
 *        The lock's discriminating power is shown by the
 *        default-preset control: the same builder WITHOUT the
 *        preset emits no private → direct rule (the old feed),
 *        and the revert-prove (feed restored to the old call)
 *        must fail L4.
 *  L5 — Package stage staging-dir variable is $stageDir,
 *        never $stage (CI run 48422824527: ContractSuite 20/20
 *        but Package died in 1 s — the round-1 split's -Stage
 *        parameter ValidateSet collides case-insensitively
 *        with the pre-existing $stage staging-dir variable,
 *        so the path assignment was re-validated and failed).
 *        Source pin: exactly four $stageDir uses (assign +
 *        $app + two Remove-Item), no bare $stage assignment,
 *        every remaining $stage-prefixed token is the $Stage
 *        parameter itself, and the ValidateSet is intact.
 *        HONEST LIMIT: PowerShell validation is Windows-only
 *        (no pwsh on the Linux VM) — this lock proves the
 *        source shape; the runtime proof is the Package stage
 *        on Windows CI.
 *  L6 — Phase 3 micro-fix locks (re-scan round 2: M2 + N1 + N2
 *        + N3, all Low). M2: scripts/build-android.ps1 is GONE
 *        (deleted, not re-pointed — the Flutter app/ host it
 *        built died in the Phase 3 fix round, so no live path
 *        exists to point it at; core/mobile survives but
 *        nothing in this tree consumes its AAR) and no live
 *        code references "build-android" (scripts/, .github/,
 *        core/ — docs/history deliberately out of scope, they
 *        record the deletion). N1: the Lantern template in
 *        electron/renderer/templates.json carries no "Private"
 *        server copy (no "private" at all — B-LAN killed the
 *        mode; the settings template's unrelated "private repo"
 *        line is NOT in scope here). N2 (Phase 3 backup-buttons
 *        fix): the web dashboard's backup Save/Import code is
 *        GONE with the /api/backup* routes it called — the old
 *        pin on the "Firefox-VPN-backup.zip" fallback name died
 *        with saveBackup(), so N2 now pins the removal itself.
 *        N3: the web dashboard's loopback help names the real binary
 *        "firefox-vpn-core" (was "arman-vpn-core"); no
 *        "arman-vpn-core" remains under core/internal/service/web/.
 * Run: node electron/tools/repair2059-teardown-stub-test.cjs
 * (wired into scripts/build-windows.ps1 $stubSuites, 51 total). */
const { spawnSync } = require('child_process');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHttpApi } = require('../host/http-api');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(cond, label) {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + label);
  if (!cond) failures++;
}

async function lockL1() {
  console.log('--- L1 T5 arm-window finally disarms on mid-window throw ---');
  /* Windows SKIP (run 48405040596, firsthand): the inner suite
   * runs on node-shebang fixtures, which cannot spawn on
   * Windows (B1: CreateProcess ERROR_BAD_EXE_FORMAT 193) — the
   * inner run failed T1/T2/T4/T5/T7/T10/T15 for fixture reasons,
   * T5 failed before ever reaching the arm, the injected throw
   * never fired, and the failure count was not 1. So L1's
   * assertions are Linux-only by construction. SKIP here; the
   * Windows venue for T5's finally is the real T5 in the
   * ContractSuite stage (real binaries), and the teardown
   * disarm line appears in that run too. */
  if (process.platform === 'win32') {
    console.log('SKIP L1 on Windows — fixture suite cannot run here (B1); Linux-proven, Windows arm path covered by real T5 in the ContractSuite stage');
    return;
  }
  const before = failures;
  const r = spawnSync(process.execPath,
    [path.join(__dirname, 'http-api-contract-suite.cjs')],
    { env: { ...process.env, CONTRACT_T5_THROW_AFTER_ARM: '1' }, encoding: 'utf8', timeout: 420000 });
  const out = (r.stdout || '') + (r.stderr || '');
  check(r.status === 1, 'suite exits 1 with the injected T5 throw (got ' + r.status + ')');
  check(/FAIL T5 killswitch/.test(out), 'T5 records FAIL');
  check(/CONTRACT_T5_THROW_AFTER_ARM/.test(out), 'T5 failure names the injected throw');
  check(/teardown killswitch disarm — state disarmed \(was armed: false\)/.test(out),
    'teardown disarm finds the state already disarmed — T5 finally did its job (was armed: false)');
  check(/1 failed/.test(out), 'exactly one failure in the run');
  if (failures > before) {
    /* Dump the inner suite's evidence so a future failure is
     * diagnosable from the CI log: run 48405040596 hid it
     * because the spawn output was captured but never printed. */
    console.log('--- inner suite evidence (FAIL lines + summary) ---');
    const lines = out.split(/\r?\n/).filter((l) => /FAIL |failed,|passed,/.test(l));
    console.log(lines.slice(-15).join('\n') || '(no FAIL/summary lines in inner output)');
  }
}

async function lockL2() {
  console.log('--- L2 httpApi.stop() with a mid-request connection ---');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'repair2059-teardown-'));
  const api = createHttpApi({
    log: { log: () => {} },
    rendererDir: path.join(__dirname, '..', 'renderer'),
    portFilePath: path.join(tmp, 'ember2059-api.json'),
  });
  const { port } = await api.start();
  /* Idle keep-alive socket: completes one request, stays open. */
  const idle = net.connect(port, '127.0.0.1');
  await new Promise((res, rej) => { idle.once('connect', res); idle.once('error', rej); });
  idle.write('GET / HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nConnection: keep-alive\r\n\r\n');
  await new Promise((res) => { idle.once('data', () => setTimeout(res, 200)); });
  /* Mid-request socket: partial headers, never completed. */
  const stalled = net.connect(port, '127.0.0.1');
  await new Promise((res, rej) => { stalled.once('connect', res); stalled.once('error', rej); });
  stalled.write('GET / HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\n');
  await sleep(200);
  const t0 = Date.now();
  /* Watchdog: on pre-fix code stop() hangs on the stalled socket,
   * so race it — a hang must FAIL the lock fast, not hang the
   * lock run until the outer CI timeout. */
  const outcome = await Promise.race([
    api.stop().then(() => 'resolved'),
    sleep(10000).then(() => 'TIMEOUT'),
  ]);
  const ms = Date.now() - t0;
  check(outcome === 'resolved', 'stop() resolves at all with a stalled mid-request connection open (outcome: ' + outcome + ')');
  check(ms < 3000, 'stop() resolves promptly with a stalled mid-request connection open (took ' + ms + ' ms; pre-fix: hung >=30 s)');
  /* Client-side `destroyed` flips only once the FIN/RST from the
   * server's destroy is processed by this event loop, so settle
   * briefly before asserting — without the settle the check reads
   * the pre-FIN state and fails even on fixed code. */
  await sleep(500);
  check(stalled.destroyed, 'stalled mid-request socket is destroyed by stop()');
  check(idle.destroyed, 'idle keep-alive socket is destroyed by stop() (pre-fix: leaked)');
  try { idle.destroy(); } catch {}
  try { stalled.destroy(); } catch {}
}

function lockL3() {
  console.log('--- L3 T1 relay timeout 15000 ms + one retry on timeout only ---');
  const src = fs.readFileSync(path.join(__dirname, 'http-api-contract-suite.cjs'), 'utf8');
  check(/const SOCKS5_RELAY_TIMEOUT_MS = 15000;/.test(src), 'relay timeout constant is 15000 ms (pre-fix: hardcoded 5000)');
  check(/const SOCKS5_RELAY_MAX_ATTEMPTS = 2;/.test(src), 'max attempts is 2 — exactly one retry');
  check(/SOCKS5 relay timed out after ' \+ SOCKS5_RELAY_TIMEOUT_MS \+ ' ms/.test(src),
    'timeout error message names the 15000 ms constant (stays accurate if the constant moves)');
  check(!/SOCKS5 relay timed out after 5000 ms/.test(src), 'no stale 5000 ms timeout message remains');
  check(/isTimeout = e && typeof e\.message === 'string' && e\.message\.indexOf\('SOCKS5 relay timed out'\) === 0/.test(src),
    'retry decision keys on the timeout error only');
  check(/if \(!isTimeout \|\| attempt === SOCKS5_RELAY_MAX_ATTEMPTS\) throw e;/.test(src),
    'non-timeout errors (greeting/CONNECT refusal) propagate immediately, unretried');
  check(/function socks5GetVia\(socksHost, socksPort, targetHost, targetPort, reqPath\)/.test(src),
    'T1 call-site signature unchanged (socks5GetVia wrapper keeps the old name/args)');
}

function lockL4() {
  console.log('--- L4 T1 feed routes the loopback relay target to direct (bypass-lan) ---');
  const suiteSrc = fs.readFileSync(path.join(__dirname, 'http-api-contract-suite.cjs'), 'utf8');
  /* Anchor every pin to the T1 test block: the suite has a
   * SECOND buildXrayConfig call in startRealXray (direct-all)
   * — an unanchored search would read that one instead. */
  const t1Start = suiteSrc.indexOf("test('T1 proc");
  check(t1Start !== -1, 'lockL4: T1 test block found in the suite');
  const t1Src = t1Start === -1 ? '' : suiteSrc.slice(t1Start);
  /* (a) Source pin: T1's fed-config call carries the preset.
   * A later edit that drops the preset (or "simplifies" the
   * feed back to the default) fails this pin even though the
   * builder itself is untouched. */
  check(/const config = EP\.buildXrayConfig\(profile, \{ socksPort: XRAY_SOCKS_PORT, routingPreset: 'bypass-lan' \}\);/.test(t1Src),
    "T1 feed carries routingPreset 'bypass-lan' (pre-fix: no preset — default 'global')");
  check(/geoip:private → direct/.test(t1Src) && /bypass-lan/.test(t1Src),
    'T1 comment records why the preset is there (geoip:private → direct before the proxy catch-all)');
  /* (b) Config pin: read the preset T1 ACTUALLY feeds out of
   * the suite source (never a hardcoded preset — a hardcoded
   * value would keep passing after the feed was reverted),
   * build the config exactly as T1 does, and walk the emitted
   * routing rules in order, Xray first-match semantics, for
   * a SOCKS-inbound flow to a private destination
   * (127.0.0.1). Assumption, documented: 127.0.0.1 is a
   * member of Xray's published geoip:private set
   * (127.0.0.0/8 is in the private list, same set v2rayNG's
   * bypass-lan uses) — the lock asserts the RULE exists and
   * wins first-match; the runtime proof that a real xray
   * resolves the set is the relay on Windows CI. */
  global.window = {};
  eval(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'profiles.js'), 'utf8'));
  const EP = global.window.EmberProfiles;
  const link = 'vless://11111111-2222-3333-4444-555555555555@example.invalid:443' +
    '?encryption=none&security=tls&sni=example.invalid#ContractTest';
  const profile = EP.parseLink(link);
  check(profile && profile.protocol === 'vless', 'lockL4: parseLink(vless) yields a vless profile');
  const feedMatch = t1Src.match(/const config = EP\.buildXrayConfig\(profile, \{ socksPort: XRAY_SOCKS_PORT(?:, routingPreset: '([a-z-]+)')? \}\);/);
  check(feedMatch !== null, 'lockL4: T1 feed call site has the expected shape (preset read from the call, never hardcoded)');
  const fedPreset = feedMatch && feedMatch[1];
  check(fedPreset === 'bypass-lan', "lockL4: T1 feed preset reads as 'bypass-lan' (got '" + fedPreset + "')");
  const config = EP.buildXrayConfig(profile, { socksPort: 10808, ...(fedPreset ? { routingPreset: fedPreset } : {}) });
  const rules = (config.routing && config.routing.rules) || [];
  const privateIdx = rules.findIndex((r) => r.outboundTag === 'direct' &&
    Array.isArray(r.ip) && r.ip.indexOf('geoip:private') !== -1);
  check(privateIdx !== -1, 'fed config has a geoip:private → direct rule');
  const catchAllIdx = rules.findIndex((r) => r.outboundTag === 'proxy' && r.network === 'tcp,udp');
  check(catchAllIdx !== -1, 'fed config keeps the proxy catch-all (non-private traffic still takes the proxy path)');
  check(privateIdx !== -1 && catchAllIdx !== -1 && privateIdx < catchAllIdx,
    'private → direct rule precedes the proxy catch-all (first-match wins for 127.0.0.1)');
  check(!rules.some((r) => Array.isArray(r.ip) && r.ip.indexOf('geoip:private') !== -1 && r.outboundTag !== 'direct'),
    'no rule sends geoip:private anywhere but direct');
  /* First-match walk for the relay flow: inboundTag
   * socks-in, destination 127.0.0.1 (private), TCP. A rule
   * matches the flow when every constraint it carries is
   * satisfied (no constraint = matches); domain rules never
   * match an IP destination. The metrics rule is
   * inboundTag-gated (never matches a SOCKS flow); the
   * geoip:private rule is the first rule that can match. */
  let firstMatch = null;
  for (const r of rules) {
    if (Array.isArray(r.inboundTag) && r.inboundTag.indexOf('socks-in') === -1) continue;
    if (Array.isArray(r.domain)) continue;
    if (Array.isArray(r.ip) && r.ip.indexOf('geoip:private') === -1) continue;
    if (typeof r.network === 'string' && r.network.indexOf('tcp') === -1) continue;
    firstMatch = r.outboundTag;
    break;
  }
  check(firstMatch === 'direct', 'first-match walk sends the 127.0.0.1 relay flow to direct (got ' + firstMatch + ')');
  /* Control: the OLD feed (no preset — default 'global')
   * emits no private → direct rule, which is exactly why
   * the relay could never answer on run 48414202703. */
  const oldConfig = EP.buildXrayConfig(profile, { socksPort: 10808 });
  const oldRules = (oldConfig.routing && oldConfig.routing.rules) || [];
  check(!oldRules.some((r) => Array.isArray(r.ip) && r.ip.indexOf('geoip:private') !== -1),
    'control: default-preset config has NO geoip:private rule (the old feed — relay went to the proxy)');
}

function lockL5() {
  console.log('--- L5 Package staging-dir is $stageDir, never $stage (ValidateSet collision) ---');
  const ps = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'build-windows.ps1'), 'utf8');
  /* (a) Exactly four $stageDir uses: the assignment, the $app
   * path, and the two Remove-Item cleanups (before + finally). */
  const dirUses = ps.match(/\$stageDir/g) || [];
  check(dirUses.length === 4, '$stageDir occurs exactly 4 times (assign + $app + 2 cleanups; got ' + dirUses.length + ')');
  check(/^\$stageDir = "\$root\\dist\\\.stage-\$version"$/m.test(ps),
    '$stageDir assignment is the staging path ($root\\dist\\.stage-$version)');
  /* (b) No bare $stage assignment anywhere — PowerShell
   * variables are case-insensitive, so a lowercase $stage
   * assignment would be re-validated against the -Stage
   * ValidateSet and fail exactly like run 48422824527. */
  const bareAssign = ps.split(/\r?\n/).some((l) => /^\s*\$stage\s*=/i.test(l));
  check(!bareAssign, 'no bare $stage assignment remains in the script');
  /* (c) Every remaining $stage-prefixed token is the $Stage
   * parameter itself (capital S): the declaration plus the
   * stage-gate reads. Any other $stage* token (e.g. a
   * re-introduced $stage variable, or $stageFoo) fails. */
  const rest = ps.replace(/\$stageDir/g, '');
  const others = rest.match(/\$stage/gi) || [];
  const nonParam = others.filter((m) => m !== '$Stage');
  check(others.length >= 1 && nonParam.length === 0,
    'every remaining $stage token is the $Stage parameter (' + others.length + ' uses, ' + nonParam.length + ' non-parameter)');
  check(/\[ValidateSet\('Full', 'Locks', 'Build', 'ContractSuite', 'TierB', 'Package', 'Smoke'\)\]\[string\]\$Stage = 'Full'/.test(ps),
    'the -Stage parameter with its ValidateSet is intact (the fix renamed the variable, not the parameter)');
}

function lockL6() {
  console.log('--- L6 Phase 3 micro-fix locks (M2 + N1 + N2 + N3) ---');
  const winWork = path.join(__dirname, '..', '..');
  /* M2: the Android build script is gone, not re-pointed — the
   * Flutter app/ host it built died in the Phase 3 fix round
   * (only app/windows survives), so no live path exists to
   * point it at; core/mobile survives but nothing in this
   * tree consumes its AAR. */
  check(!fs.existsSync(path.join(winWork, 'scripts', 'build-android.ps1')),
    'M2: scripts/build-android.ps1 is deleted (not a half-dead script)');
  /* No live code references it anywhere (docs/history out of
   * scope — they record the deletion, they do not invoke it). */
  const liveDirs = ['scripts', path.join('.github'), 'core'];
  const refs = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of entries) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (ent.name !== '.git' && ent.name !== 'node_modules') walk(p); }
      else if (ent.isFile()) {
        let text;
        try { text = fs.readFileSync(p, 'utf8'); } catch (e) { continue; }
        if (text.includes('build-android')) refs.push(path.relative(winWork, p));
      }
    }
  };
  for (const d of liveDirs) walk(path.join(winWork, d));
  check(refs.length === 0, 'M2: no "build-android" reference in scripts/ + .github/ + core/ (got ' + refs.join(', ') + ')');
  check(!fs.readFileSync(path.join(winWork, 'core', 'mobile', 'diagnostic.go'), 'utf8').includes('build-android'),
    'M2: core/mobile/diagnostic.go no longer cites the deleted script');
  /* N1: the Lantern template carries no "Private" server copy. */
  const templates = JSON.parse(fs.readFileSync(path.join(winWork, 'electron', 'renderer', 'templates.json'), 'utf8'));
  const lantern = templates.lantern || '';
  check(!/private/i.test(lantern), 'N1: Lantern template has no "private" copy at all');
  /* BUILD 2060 win-fresh: the hero strip (which carried "its exit, its
   * rules") and the server-selection row (which carried "Automatic picks
   * the fastest public exit.") were removed in the reskin — the sample
   * has neither. The automatic-only statement now lives in the
   * How-connects panel, and the automatic exit in the Server panel. */
  check(lantern.includes('No server picking needed'), 'N1: Lantern is automatic-only ("No server picking needed" in How-connects)');
  check(lantern.includes('Auto &middot; fastest available'),
    'N1: Lantern exit is automatic-only (Server panel)');
  check(!lantern.includes('Private always uses your server'),
    'N1: "Private always uses your server" is gone from the Lantern template');
  /* N2 (Phase 3 backup-buttons fix): the backup Save/Import code is
   * gone with the /api/backup* routes it called — no backup calls,
   * no fallback name, no backup controls in the web UI. (The old pin
   * on the "Firefox-VPN-backup.zip" fallback name died with
   * saveBackup(); T23 in the contract suite pins the full sweep.) */
  const appJs = fs.readFileSync(path.join(winWork, 'core', 'internal', 'service', 'web', 'app.js'), 'utf8');
  check(!appJs.includes('/api/backup'), 'N2: no /api/backup call remains in web/app.js');
  check(!appJs.includes('Firefox-VPN-backup.zip'), 'N2: backup fallback name is gone with saveBackup()');
  check(!appJs.includes('saveBackup') && !appJs.includes('importBackup'),
    'N2: saveBackup/importBackup are gone from web/app.js');
  const indexHtmlN2 = fs.readFileSync(path.join(winWork, 'core', 'internal', 'service', 'web', 'index.html'), 'utf8');
  check(!indexHtmlN2.includes('backup-save') && !indexHtmlN2.includes('backup-import') && !indexHtmlN2.includes('backup-menu'),
    'N2: no backup controls remain in web/index.html');
  /* N3: the loopback help names the real binary. */
  const webDir = path.join(winWork, 'core', 'internal', 'service', 'web');
  const webFiles = fs.readdirSync(webDir).filter((f) => f.endsWith('.html') || f.endsWith('.js') || f.endsWith('.css'));
  const webHits = webFiles.filter((f) => fs.readFileSync(path.join(webDir, f), 'utf8').includes('arman-vpn-core'));
  check(webHits.length === 0, 'N3: no "arman-vpn-core" in web/ (got ' + webHits.join(', ') + ')');
  const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  check(indexHtml.includes('let firefox-vpn-core connect directly, with a process rule'),
    'N3: loopback help names "firefox-vpn-core"');
}

(async () => {
  await lockL1();
  await lockL2();
  lockL3();
  lockL4();
  lockL5();
  lockL6();
  console.log(failures === 0 ? 'repair2059-teardown: all locks PASS' : 'repair2059-teardown: ' + failures + ' lock(s) FAILED');
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
